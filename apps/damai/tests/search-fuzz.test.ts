import { expect, it } from "vite-plus/test";
import { VaultIndex, type SearchEntry } from "../src/search";

const samples = [
  ["e\u0301clair", "eclair"],
  ["ﬁle", "file"],
  ["ﬂow", "flow"],
  ["наука", "наука"],
  ["翻译", "翻译"],
  ["fo\u200bo", "foo"],
  ["Straße", "strasse"],
  ["ÅRE", "are"],
  ["👩‍💻", "👩💻"],
  ["a\n\tb", "a b"],
  ["ΟΣ", "οσ"],
  ["ΣΟΣ", "σοσ"],
  ["الفكر", "الفكر"],
  ["漢", "漢"],
  ["emoji😀", "emoji😀"],
  ["워커", "워커"],
  ["queue—asleep", "queue-asleep"],
  ["Hello", "hello"],
  ["never present", "never present"],
] as const;

// A deliberately simple scan also catches changes to the folding contract,
// including interactions between combining characters, ligatures and RTL.
function simple(s: string) {
  return s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}\u200b\u200d]/gu, "")
    .replaceAll("ς", "σ")
    .replaceAll("ß", "ss")
    .replaceAll("—", "-")
    .replace(/\s+/gu, " ");
}

for (const seed of [7, 511, 22023]) {
  it(
    "matches an independent full scan and recomputed backlinks through edits, seed " + seed,
    () => {
      let state = seed;
      function next(n: number) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return Math.floor((state / 4294967296) * n);
      }
      const index = new VaultIndex();
      const docs = new Map<string, SearchEntry>();
      const max = 72;
      for (let step = 0; step < 175; step++) {
        const id = String(next(max));
        if (next(5) === 0) {
          docs.delete(id);
          index.remove(id);
        } else {
          const path = "book-" + next(8) + "/note-" + next(max) + ".md";
          const text =
            Array.from({ length: 7 }, () => samples[next(samples.length - 1)]![0]).join(" / ") +
            " [[note-" +
            next(max) +
            "]] ![[note-" +
            next(max) +
            "]]";
          const doc = { id, path, text, updatedAt: step };
          docs.set(id, doc);
          index.update([doc]);
        }
        const [raw, expected] = samples[next(samples.length)]!;
        const q = simple(expected);
        const hits = index.search('body:"' + raw + '"', { limit: max });
        const all = [...docs.values()];
        const brute = all
          .filter((doc) => simple(doc.text).includes(q))
          .map((doc) => doc.id)
          .sort();
        expect(hits.map((h) => h.id).sort(), "step " + step + " " + raw).toEqual(brute);
        for (const hit of hits) {
          const source = docs.get(hit.id)!.text;
          expect(simple(source.slice(hit.from, hit.to))).toBe(q);
          expect(hit.line).toBe(source.slice(0, hit.from).split("\n").length);
        }
        const target = String(next(max));
        const keys = (links: { sourceId: string; from: number }[]) =>
          links.map((l) => l.sourceId + "-" + l.from).sort();
        const recomputed = all
          .flatMap((doc) => index.outgoing(doc.id))
          .filter((link) => link.targetId === target);
        expect(keys(index.backlinks(target))).toEqual(keys(recomputed));
      }
    },
  );
}
