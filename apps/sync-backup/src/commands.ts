import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import type { Database } from "bun:sqlite";
import { getCredential } from "./auth";
import { writerLock } from "./lock";
import { cards, decks, existingDeck, readMirror } from "./queries";
import { spacedApplyCommand, spacedFetch } from "./spaced-command";
import { pull } from "./sync";
import {
  operation,
  spacedPusher,
  CHANGE_SET_VERSION,
  describePlan,
  parseChangeSet,
  planChangeSet,
  readSpaced,
  requireAiTopic,
  newAiId,
  type Plan,
} from "./spaced-apply";
import { imageType, MAX_IMAGE_BYTES, resolveImages } from "./spaced-images";
import { Store } from "./store";

type Options = {
  input: string;
  origin: string;
  directory: string;
  json: boolean;
  deck?: string;
  model?: string;
  effort?: string;
  apply?: boolean;
};
type Command = {
  description: string;
  flags: ("deck" | "apply" | "model" | "effort")[];
  run(options: Options): Promise<void> | void;
};

// Pass SVG via stdin with no base URI. Only raster images reach the card.
function image({ input, json }: Options) {
  const file = resolve(input);
  const svg = extname(file).toLowerCase() === ".svg";
  const path = svg ? file.slice(0, -4) + ".png" : file;
  const name = basename(path);
  if (/[()\r\n<>%#?\\]/.test(name)) throw Error("Choose a simple image filename.");
  const link = encodeURI(name);
  if (link !== name && existsSync(resolve(dirname(path), link)))
    throw Error("An encoded filename already exists. Rename the image.");
  const source = readFileSync(file);
  let bytes: Uint8Array = source;
  if (svg) {
    const renderer = Bun.which("rsvg-convert");
    if (!renderer)
      throw Error("SVG rendering needs rsvg-convert (librsvg). You can also use a PNG.");
    const result = Bun.spawnSync(
      [renderer, "--keep-aspect-ratio", "--width", "1200", "--height", "1200"],
      { stdin: source, stderr: "pipe" },
    );
    if (result.exitCode !== 0)
      throw Error("Could not render SVG. Check the source and dimensions.");
    bytes = result.stdout;
  }
  const type = imageType(bytes);
  if (!type || bytes.length > MAX_IMAGE_BYTES)
    throw Error("Use SVG, PNG, JPEG, GIF, WebP or AVIF. The final image must fit in 2 MiB.");
  if (svg) {
    if (!existsSync(path)) writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
    else if (!readFileSync(path).equals(bytes))
      throw Error("A different PNG already exists. Rename the SVG or move the old PNG.");
  }
  const markdown = `![diagram](./${link})`;
  console.log(json ? JSON.stringify({ path, type, bytes: bytes.length, markdown }) : markdown);
}

// The compact input deliberately cannot edit existing cards or create decks.
function draft(file: string, deck: string, origin: string) {
  const rows: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(rows) || !rows.length)
    throw Error("Expected a JSON array of {front, back} cards.");
  const changes = rows.map((row, i) => {
    if (
      !row ||
      typeof row !== "object" ||
      Object.keys(row).some((key) => !["front", "back", "note", "variant"].includes(key))
    )
      throw Error(`Card ${i + 1} accepts only front, back, note and variant.`);
    return { ...row, action: "create", deck };
  });
  const set = parseChangeSet(
    JSON.stringify({ version: CHANGE_SET_VERSION, title: basename(file), changes }),
  );
  const local = resolveImages(set, dirname(file), origin);
  if (local.problems.length) throw Error(local.problems.join("\n"));
  return { ...local, original: set.changes };
}

function checkAdd(db: Database, deck: string, plan: Plan) {
  const existing = plan.newDecks.length ? [] : cards(db, deck);
  const seen = new Set(existing.map((card) => JSON.stringify([card.front, card.back])));
  for (const item of plan.items) {
    const c = item.change;
    if (c.action !== "create" || c.deck !== deck)
      throw Error("Expected new cards in one existing deck.");
    const key = JSON.stringify([c.front, c.back]);
    if (seen.has(key)) item.skip = "duplicate in deck or batch";
    seen.add(key);
  }
}

async function add(options: Options) {
  const { deck, input, directory, origin } = options;
  const file = resolve(input);
  if (!deck?.trim()) throw Error("Choose --deck NAME from wb query spaced.decks.");
  requireAiTopic(deck);
  const local = draft(file, deck, origin);
  const target = readMirror(directory, origin, (db) => {
    if (options.apply) {
      const target = existingDeck(db, deck);
      if (!target.aiGenerated) throw Error("Choose a deck marked as AI-generated.");
      return target;
    }
    const target = decks(db).some((d) => d.name === deck) ? existingDeck(db, deck) : null;
    const plan = planChangeSet(local.set, readSpaced(db));
    checkAdd(db, deck, plan);
    const preview = {
      ...describePlan(plan),
      deck,
      aiGenerated: true,
      paused: !!target?.paused,
      applied: false,
      items: plan.items,
      images: local.images
        .filter((i) => i.changes.some((n) => !plan.items[n].skip))
        .map(({ path, id, bytes }) => ({ path, id, bytes: bytes.length })),
    };
    if (options.json) console.log(JSON.stringify(preview));
    else {
      const status = !target
        ? "new deck, create separately after approval"
        : target.paused
          ? "paused"
          : "active";
      console.log(`Draft for ${deck} (${status})`);
      plan.items.forEach(({ skip }, index) => {
        const change = local.original[index];
        if (change.action === "create")
          console.log(
            `\n${index + 1}. ${change.front}${skip ? " [skip: " + skip + "]" : ""}\n${change.back}`,
          );
      });
      console.log("\nLocal preview only. No upload or sync.");
    }
    return target;
  });
  if (!options.apply || !target) return;
  return withWriter(options, async (store, token) => {
    await spacedApplyCommand({
      ...options,
      file,
      store,
      token,
      apply: true,
      prepared: local,
      checkPlan(plan) {
        if (plan.newDecks.length || existingDeck(store.db, deck).id !== target.id)
          throw Error("Deck changed during sync. Preview again.");
        checkAdd(store.db, deck, plan);
      },
    });
  });
}

async function withWriter(
  { origin, directory }: Options,
  write: (store: Store, token: string) => Promise<void>,
) {
  const token = getCredential(origin, directory);
  if (!token) throw Error("Not signed in. Run wb auth login.");
  const unlock = writerLock(directory);
  let store: Store | undefined;
  try {
    store = new Store(directory);
    await write(store, token);
  } finally {
    store?.close();
    unlock();
  }
}

async function deckCommand(options: Options) {
  const { deck: name, input: action, origin, directory } = options;
  if (!name?.trim() || name.trim() !== name || !["create", "pause", "resume"].includes(action))
    throw Error("Use wb command spaced.deck create|pause|resume --deck NAME.");
  if (action === "create") requireAiTopic(name);
  const plan = (db: Database) => {
    const found = decks(db).some((d) => d.name === name);
    if (!found && action === "create")
      return { id: null, description: "", at: 0, change: true, aiGenerated: true };
    const current = existingDeck(db, name);
    if (action === "create" && !current.aiGenerated)
      throw Error("This name belongs to an unmarked deck. Choose a new AI topic.");
    return { ...current, change: action !== "create" && !!current.paused !== (action === "pause") };
  };
  const target = readMirror(directory, origin, plan);
  const report = (id: string | null, change: boolean) =>
    console.log(
      JSON.stringify(
        {
          action,
          deck: name,
          id,
          change,
          applied: !!options.apply && change,
        },
        null,
        options.json ? undefined : 2,
      ),
    );
  if (!options.apply) return report(target.id, target.change);
  await withWriter(options, async (store, token) => {
    await pull(store, origin, token, "spaced", []);
    const fresh = plan(store.db);
    if (fresh.id !== target.id) throw Error("Deck changed during sync. Preview again.");
    if (!fresh.change) return report(fresh.id, false);
    const id = fresh.id ?? newAiId();
    const paused = action === "pause";
    const record = operation(
      "deck",
      id,
      {
        id,
        name,
        description: fresh.description,
        deleted: false,
        paused,
      },
      Math.max(Date.now(), fresh.at + 1),
    );
    const push = await spacedPusher(origin, spacedFetch(origin, token), readSpaced(store.db).clock);
    const [accepted] = await push([record]);
    await pull(store, origin, token, "spaced", []);
    const saved = existingDeck(store.db, name);
    if (
      !accepted ||
      saved.id !== id ||
      !!saved.paused !== paused ||
      saved.aiGenerated !== fresh.aiGenerated
    )
      throw Error("Deck change not confirmed. Check wb query spaced.decks.");
    report(id, true);
  });
}

export const commands: Record<string, Command> = {
  "reader.history": {
    description: "FILE.json  Preview Reader history. --apply seeds an empty account and verifies the file.",
    flags: ["apply"],
    run: async options => (await import("./reader-history")).seedHistory(options),
  },
  "spaced.deck": {
    description: "create|pause|resume  Create AI / <topic> or change a deck’s review status.",
    flags: ["deck", "apply"],
    run: deckCommand,
  },
  "spaced.image": {
    description: "FILE.svg → sibling PNG and Markdown link, or validate a raster image locally",
    flags: [],
    run: image,
  },
  "spaced.add": {
    description:
      'CARDS.json  Preview [{"front":"…","back":"…"}] locally. --apply needs a marked AI / <topic> deck and saves undo.',
    flags: ["deck", "apply", "model", "effort"],
    run: add,
  },
};
