import { CompletionContext } from "@codemirror/autocomplete";
import { foldable } from "@codemirror/language";
import { Compartment, EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { markdownSupport as language } from "@workbench/markdown-live/markdown";
import { livePreview, type LiveApi } from "@workbench/markdown-live/live";
import { blockPreview } from "@workbench/markdown-live/rich/blocks";
import { formulas } from "@workbench/markdown-live/rich/inline";
import {
  atCaret,
  canFollow,
  localTarget,
  wikiCompletion,
  wikiTokens,
} from "@workbench/markdown-live/rich/links";
import { mountEmbed } from "@workbench/markdown-live/rich/media";
import { noteExcerpt, table } from "@workbench/markdown-live/rich/render";
import type { Preview } from "@workbench/markdown-live/rich/widgets";

const api: LiveApi = {
  follow: () => {},
  embed: async () => undefined,
  search: async () => [
    { path: "Maps/East", name: "East" },
    { path: "Bay.svg", name: "Bay" },
    { path: "Maps/Tide [1]#50%|Coast", name: "Tide" },
    { path: "Shadow.md", name: "Shadow" },
  ],
};
function editor(doc: string, anchor = 0) {
  return EditorState.create({
    doc,
    selection: { anchor },
    extensions: [language, livePreview(api)],
  });
}
afterEach(() => vi.unstubAllGlobals());

describe("Markdown sections", () => {
  it("folds through subheadings, fenced examples and tables up to the next peer", () => {
    const doc = [
      "# Tide",
      "## Maps",
      "~~~",
      "# low",
      "~~~",
      "",
      "| a | b |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "## Radio",
      "Broadcast",
      "",
      "# End",
    ].join("\n");
    const state = editor(doc);
    for (const [index, end] of [
      [1, "Broadcast"],
      [2, "| 1 | 2 |"],
      [11, "Broadcast"],
    ] as const) {
      const { from, to } = state.doc.line(index);
      expect(foldable(state, from, to)).toEqual({ from: to, to: doc.indexOf(end) + end.length });
    }
    const { from, to } = state.doc.line(14);
    expect(foldable(state, from, to)).toBeNull();
  });

  it("folds Setext headings and stops at the boundary of a quote", () => {
    const state = editor("Island\n======\n> # Bay\n> Shore\n\nSea\n\nNext\n====");
    for (const [row, through] of [
      [1, 6],
      [3, 4],
    ]) {
      const { from, to } = state.doc.line(row);
      expect(foldable(state, from, to)).toEqual({ from: to, to: state.doc.line(through).to });
    }
  });
});

describe("Markdown references", () => {
  it("keeps Unicode, spaces, fragments and raw encoded paths separate from aliases", () => {
    const text = 'A [[文 学/湖#🌕|moon]] by [the bay](<Log%20book.md#May> "info")';
    const wiki = atCaret(editor(text, text.indexOf("moon")));
    expect(wiki).toMatchObject({
      target: "文 学/湖#🌕",
      label: "moon",
      syntax: "wiki",
      image: false,
    });
    expect(text.slice(wiki!.labelFrom, wiki!.labelTo)).toBe("moon");
    expect(atCaret(editor(text, text.indexOf("bay")))).toMatchObject({
      target: "Log%20book.md#May",
      label: "the bay",
      syntax: "markdown",
    });
    expect([...wikiTokens("![[Local.svg|320x160]] ![[Second|Title]]")]).toMatchObject([
      { image: true, width: 320, height: 160, target: "Local.svg" },
      { image: true, target: "Second", label: "Title" },
    ]);
  });

  it("shortens only the directory in an unaliased local wiki label", () => {
    const text =
      "See [[ Jobs/Jobs#May/June ]] [[Coast/Book|One/two]] [[https://example.org/path]] [[#A/B]] ![[Art/sea.svg]]";
    const links = [...wikiTokens(text)];
    expect(links.map((r) => text.slice(r.labelFrom, r.labelTo))).toEqual([
      "Jobs#May/June",
      "One/two",
      "https://example.org/path",
      "#A/B",
      "Art/sea.svg",
    ]);
    expect(links[0]).toMatchObject({ target: "Jobs/Jobs#May/June", label: "Jobs#May/June" });
    expect(links[0].labelFrom).toEqual(text.lastIndexOf("Jobs"));
  });

  it("respects escapes and code, including an entire fenced example", () => {
    for (const text of ["\\[[Literal]]", "`[[Literal]]`", "```md\n[[Literal]]\n```"]) {
      expect(atCaret(editor(text, text.indexOf("Literal")))).toBeUndefined();
    }
    expect(atCaret(editor("![](figure.svg)", 8))).toMatchObject({
      image: true,
      target: "figure.svg",
    });
  });

  it("leaves HTML literal, including attribute values, and handles neighboring wiki links", () => {
    const text =
      'See <em title="[[Title]]">[[Prose]]</em>.\n\n<div>\n[[Example]]\n</div>\n\n![[Map.svg]]';
    for (const literal of ["Title", "Example"])
      expect(atCaret(editor(text, text.indexOf(literal)))).toBeUndefined();
    expect(atCaret(editor(text, text.indexOf("Prose")))).toMatchObject({ target: "Prose" });
    expect(atCaret(editor(text, text.indexOf("Map")))).toMatchObject({
      target: "Map.svg",
      image: true,
    });
  });

  it("allows explicit web navigation only for text links", () => {
    expect(canFollow("https://example.test/notes")).toBe(true);
    expect(canFollow("https://example.test/notes", true)).toBe(false);
    expect(canFollow("javascript:alert(1)")).toBe(false);
  });
  it("blocks protocol-shaped targets before resolving the vault", () => {
    for (const href of [
      "http://bad",
      "HTTPS://bad",
      "blob:foo",
      "data:xxx",
      "//example",
      "\\\\host",
      "%2F%2Fhost",
      "%6aavascript%3Aalert(1)",
      "%00foo",
      "",
    ]) {
      expect(localTarget(href)).toBe(false);
    }
    for (const path of ["#Heading", "../notes/Map.md#Path", "100% knowledge", "/Notes/Local.svg"]) {
      expect(localTarget(path)).toBe(true);
    }
  });

  it("completes a link in place without deleting a heading, alias or neighboring prose", async () => {
    async function complete(doc: string, index = 0) {
      const pos = doc.indexOf("[[Ea") + 4;
      let state = editor(doc, pos);
      const found = await wikiCompletion(api)(new CompletionContext(state, pos, false));
      if (!found) return;
      const option = found.options[index];
      const view = {
        state,
        dispatch: (spec: TransactionSpec) => {
          state = state.update(spec).state;
        },
      } as EditorView;
      if (typeof option.apply !== "function") throw Error("Missing completion");
      option.apply(view, option, found.from, pos);
      return state.sliceDoc();
    }
    expect(await complete("[[Ea")).toBe("[[Maps/East]]");
    expect(await complete("[[Ea", 3)).toBe("[[Shadow.md]]");
    expect(await complete("![[Ea]]", 1)).toBe("![[Bay.svg]]");
    expect(await complete("[[Ea#Rain|tide]]", 2)).toBe(
      "[[Maps/Tide %5B1%5D%2350%25%7CCoast#Rain|tide]]",
    );
    expect(await complete("The [[East#Wall|wall]] nearby")).toBe(
      "The [[Maps/East#Wall|wall]] nearby",
    );
    expect(await complete("`[[Ea`")).toBeUndefined();
    expect(await complete("\\[[Ea")).toBeUndefined();
  });
});

describe("Bounded block decorations", () => {
  it("keeps disclosures intact and respects code and incomplete examples", () => {
    const disclosure = "<details open>\n<summary>Notes</summary>\n\nA **tide**.\n\n</details>";
    const doc = [
      disclosure,
      "~~~html",
      disclosure,
      "~~~",
      "<details><summary>unfinished</summary>",
    ].join("\n\n");
    const { field, extension } = blockPreview(api);
    const state = EditorState.create({ doc, extensions: [language, extension] });
    const kinds: string[] = [];
    state.field(field).visible.between(0, doc.length, (from, to, deco) => {
      const { content } = deco.spec.widget as Preview;
      expect(content.source).toBe(doc.slice(from, to));
      kinds.push(content.kind);
    });
    expect(kinds).toEqual(["details", "code"]);
  });
  const fenced = "```mermaid\nflowchart LR\nA-->B\n```";
  const grid = "| Item | Total |\n|---|---:|\n| One | 2 |";
  const doc = [
    fenced,
    grid,
    "![[Local.svg]]",
    "![Map](maps/coast.svg)",
    "$$\nx^2\n$$",
    "```ts\nconst base=10\n```",
  ].join("\n\n");
  it("shows whole blocks until the caret enters their source and keeps Markdown intact", () => {
    const { field, extension } = blockPreview(api);
    const state = EditorState.create({ doc, extensions: [language, extension] });
    const blocks: string[] = [];
    state.field(field).visible.between(0, doc.length, (from, to, deco) => {
      const { content } = deco.spec.widget as Preview;
      expect(content.source).toBe(doc.slice(from, to));
      blocks.push(content.kind);
    });
    expect(blocks).toEqual(["diagram", "table", "embed", "embed", "math", "code"]);
    const focus = state.facet(EditorView.focusChangeEffect)[0](state, true)!;
    const selected = state.update({
      selection: { anchor: doc.indexOf("One") },
      effects: focus,
    }).state;
    expect(selected.field(field).all).toBe(state.field(field).all);
    expect(selected.field(field).visible.size).toBe(blocks.length - 1);
    expect(selected.sliceDoc()).toBe(doc);
    const restored = selected.update({ selection: { anchor: fenced.length + 1 } }).state;
    expect(restored.field(field).visible.size).toBe(blocks.length);
  });
  it("reveals a selected block only while editing, including after switching reading mode", () => {
    const { field, extension } = blockPreview(api);
    const mode = new Compartment();
    const state = EditorState.create({
      doc,
      extensions: [language, extension, mode.of(EditorState.readOnly.of(false))],
    });
    const focus = state.facet(EditorView.focusChangeEffect)[0](state, true)!;
    const selected = state.update({
      selection: { anchor: doc.indexOf("One") },
      effects: focus,
    }).state;
    const reading = selected.update({
      effects: mode.reconfigure(EditorState.readOnly.of(true)),
    }).state;
    expect(reading.field(field).visible.size).toBe(reading.field(field).all.size);
    const editing = reading.update({
      effects: mode.reconfigure(EditorState.readOnly.of(false)),
    }).state;
    expect(editing.field(field).visible.size).toBe(reading.field(field).all.size - 1);
  });
  it("never collapses a partial fence, inline image or literal formula", () => {
    const { field, extension } = blockPreview(api);
    const state = EditorState.create({
      doc: "A ![[local.svg]]\n\n```\n$$x$$\n![[literal]]",
      extensions: [language, extension],
    });
    expect(state.field(field).all.size).toBe(0);
    expect(
      [...formulas("Price $12 and $25, \\$30, then $x^2$ and \\(a+b\\)")].map((x) => x.tex),
    ).toEqual(["x^2", "a+b"]);
  });
  it("bounds work after pasting a large note and following it with an edit", () => {
    const { field, extension } = blockPreview(api);
    const state = EditorState.create({ doc: "", extensions: [language, extension] });
    const large = ("a".repeat(144) + "\n\n").repeat(6000) + doc;
    const pasted = state.update({ changes: { from: 0, insert: large } }).state;
    const edited = pasted.update({ changes: { from: 0, insert: "b" } }).state;
    expect(edited.field(field).to).toBeGreaterThan(4000);
    expect(edited.field(field).to).toBeLessThan(5000);
    expect(edited.field(field).all.size).toBe(0);
  });
});

describe("Safe local preview DOM", () => {
  function browser() {
    const { document } = parseHTML("<!doctype html><html><body></body></html>");
    vi.stubGlobal("document", document);
    vi.stubGlobal("window", document.defaultView);
    return document.createElement("div");
  }
  it("renders table links and aliases without mounting HTML, network images or event attributes", async () => {
    const host = browser(),
      follow = vi.fn();
    await table(
      host,
      "| Left | Right |\n|---|---:|\n| **Bold** | [[Journal\\|Open]] |\n| ![](https://remote.invalid/a) | <img src=x onerror=boom()> |",
      { ...api, follow },
    );
    expect(host.querySelector("strong")?.textContent).toBe("Bold");
    host.querySelector("button")!.click();
    expect(follow).toHaveBeenCalledWith("Journal", "wiki", false);
    const excerpt = await noteExcerpt(
      "# Title\n\n<script>evil()</script>\n\n![](https://remote.invalid)\n\n[raw](javascript:bad)",
      api,
    );
    expect(excerpt.querySelector("strong")?.textContent).toBe("Title");
    host.append(excerpt);
    expect(host.querySelector("img,script,[src],[href],[onerror]")).toBeNull();
  });
  it("renders exact inline marks without importing attributes or formatting code samples", async () => {
    const host = browser();
    await table(
      host,
      [
        "| Shortcut | Notes |",
        "| --- | --- |",
        "| <kbd>Esc</kbd> | O<sub>2</sub><br>x<sup>3</sup> |",
        "| `<kbd>Tax</kbd>` | <kbd onclick=run()>Text</kbd> |",
      ].join("\n"),
      api,
    );
    expect(host.querySelectorAll("kbd")).toHaveLength(1);
    expect(host.querySelector("kbd")?.textContent).toBe("Esc");
    expect(host.querySelector("sup")?.textContent).toBe("3");
    expect(host.querySelector("sub")?.textContent).toBe("2");
    expect(host.querySelector("br")).not.toBeNull();
    expect(host.querySelector("code")?.textContent).toBe("<kbd>Tax</kbd>");
    expect(host.querySelector("[onclick]")).toBeNull();
  });
  it("keeps a truncated formatting pair literal without losing a nested reference", async () => {
    browser();
    const excerpt = await noteExcerpt("Look at <kbd/> and <kbd>the [[Journal]]", api);
    expect(excerpt.querySelector("kbd")).toBeNull();
    expect(excerpt.textContent).toContain("Look at <kbd/> and <kbd>the Journal");
    expect(excerpt.querySelector("button")?.textContent).toBe("Journal");
  });
  it("reserves known sizes before loading and adopts a late hint without reloading the image", async () => {
    const host = browser(),
      controller = new AbortController();
    vi.stubGlobal("HTMLImageElement", window.HTMLImageElement);
    vi.useFakeTimers();
    try {
      const file = new Blob(["fixture"], { type: "image/png" });
      const load = vi.fn(async () => file),
        preview = vi.fn();
      let name = "A/Map.png";
      let frame: { width: number; height: number } | undefined = { width: 90, height: 60 };
      let refresh!: () => void;
      const local: LiveApi = {
        ...api,
        preview,
        embed: async () => ({ name, digest: "same", type: file.type, load }),
        imageFrame: () => frame,
        invalidate: (fn) => {
          refresh = fn;
          return () => {};
        },
      };
      const ref = [...wikiTokens("![[Map.png|180]]")][0];
      mountEmbed(host, local, ref, true, controller.signal, () => {});
      const ratio = () => host.querySelector<HTMLElement>(".dm-image-frame")?.style.aspectRatio;
      expect(ratio()).toBe("180 / 120");
      name = "Moved/Map.png";
      refresh();
      await Promise.resolve();
      expect(load).not.toHaveBeenCalled();
      await vi.runAllTimersAsync();
      const img = host.querySelector("img")!;
      expect(img).toBeTruthy();
      name = "B/Map.png";
      frame = undefined;
      refresh();
      await vi.runAllTimersAsync();
      expect(host.firstChild).toBe(img);
      frame = { width: 90, height: 60 };
      refresh();
      await vi.runAllTimersAsync();
      expect(ratio()).toBe("180 / 120");
      expect(host.querySelector("img")).toBe(img);
      expect(load).toHaveBeenCalledOnce();
      img.dispatchEvent(Object.assign(new window.Event("keydown"), { key: "Enter" }));
      expect(preview).toHaveBeenCalledWith(img, file, "B/Map.png");
    } finally {
      controller.abort();
      vi.useRealTimers();
    }
  });
  it("never resolves external embeds, and disposes a pending local mount on detach", async () => {
    const host = browser(),
      controller = new AbortController(),
      cleanup = vi.fn();
    const ref = [...wikiTokens("![[Note]]")][0];
    const embed = vi.fn(async () => ({ name: "Note", text: "Distant document" }));
    const local = { ...api, embed, invalidate: () => cleanup };
    mountEmbed(
      host,
      local,
      { ...ref, target: "https://remote.invalid" },
      true,
      controller.signal,
      () => {},
    );
    expect(embed).not.toHaveBeenCalled();
    mountEmbed(host, local, ref, true, controller.signal, () => {});
    controller.abort();
    await Promise.resolve();
    expect(host.querySelector(".dm-note-embed")).toBeNull();
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
