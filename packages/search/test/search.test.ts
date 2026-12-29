import { test, expect } from "bun:test";
import { SearchIndex, type SearchDocument, type SearchOptions } from "../src";
import { hash } from "../src/text";

function index(...parts: string[]) {
  return new SearchIndex([
    {
      id: "a",
      revision: "1",
      passages: parts.map((text, i) => ({ id: "p" + i, text, offset: 27 })),
    },
  ]);
}

test("AND constrains one passage; quotes preserve adjacency, order and common words", () => {
  const s = index("to be or not to be", "not to", "be", "to not be", "to be, or to be");
  expect(s.search('"to be" not').total).toBe(2);
  expect(s.search("“to be” not").total).toBe(2);
  expect(s.search('not "to be').total).toBe(1);
  expect(s.search("to be not").total).toBe(3);
  expect(s.search("to be", { mode: "literal" }).total).toBe(4);
  expect(s.search('"to be or"').total).toBe(1);
  expect(s.search("to be or", { mode: "substring" }).total).toBe(4);
  expect(s.search('""    ').groups).toEqual([]);
  expect(index("go go go").search('"go go"').total).toBe(2);
  expect(index('say "yes"').search('"say \\"yes\\""').total).toBe(1);
});

test("original coordinates survive folding, combining marks, whitespace, and supplementary characters", () => {
  const text = "🙂 naïve   Cafe\u0301 — co\u00adoperate, oﬃce \n ＵＳ! 中华人民 🇸🇬 𝔘";
  const s = index(text);
  for (const [q, raw] of [
    ['"naive cafe"', "naïve   Cafe\u0301"],
    ["cooperate", "co\u00adoperate"],
    ["office", "oﬃce"],
    ["US", "ＵＳ"],
    ["华人", "华人"],
    ["🙂", "🙂"],
    ["🇸🇬", "🇸🇬"],
    ["u", "𝔘"],
    ["-", "—"],
  ] as const) {
    const hit = s.search(q).groups[0]!.hits[0]!;
    expect(hit.start).toBe(text.indexOf(raw) + 27);
    expect(hit.end).toBe(hit.start + raw.length);
    expect(hit.snippet.slice(hit.start - hit.snippetStart, hit.end - hit.snippetStart)).toBe(raw);
    expect(hit.ranges).toEqual([{ start: hit.start, end: hit.end }]);
  }
  expect(index("日本語abc中国").search("abc").total).toBe(1);
});

test("case sensitivity stays independent of punctuation, accents and word boundaries", () => {
  const s = index("US us USA _US_ US-UK ＵＳ naïve Don’t DON’T");
  expect(s.search("US").total).toBe(4);
  expect(s.search("US", { caseSensitive: true }).total).toBe(3);
  expect(s.search("US", { mode: "substring", caseSensitive: true }).total).toBe(5);
  expect(s.search("Don't", { caseSensitive: true }).total).toBe(1);
  expect(s.search("naive", { caseSensitive: true }).total).toBe(1);
  expect(s.search("naive", { mode: "literal", caseSensitive: true }).total).toBe(1);
  expect(index("x + C++").search("C++").total).toBe(1);
  expect(index("bank bank account").search("bank account").groups[0]?.hits[0]?.ranges).toHaveLength(
    3,
  );
});

test("group limits, metadata, ranking, source order, replacement, validation, and removal", () => {
  const body = { id: "body", text: "a star star star" };
  const s = new SearchIndex([
    { id: "a", passages: [body] },
    { id: "b", title: "Star", passages: [{ id: "x", text: "A star" }] },
    { id: "c", author: "Star", passages: [] },
  ]);
  expect(s.search("star").groups.map((g) => g.id)).toEqual(["b", "c", "a"]);
  const r = s.search("star", { order: "source", limit: 1, perDocument: 2 });
  expect(r.total).toBe(6);
  expect(r.matchedDocuments).toBe(3);
  expect(r.groups[0]?.hits.map((h) => h.start)).toEqual([2, 7]);
  expect(s.search("star", { metadata: false }).total).toBe(4);
  expect(s.search("star", { documentId: "b", perDocument: 0 }).groups[0]?.hits).toEqual([]);
  expect(s.search("star", { documentId: "missing" }).total).toBe(0);
  expect(s.search("star", { limit: 0 }).total).toBe(6);
  expect(() => s.upsert({ id: "a", passages: [{ ...body, offset: -1 }] })).toThrow();
  body.text = "Edited";
  expect(s.search("star").total).toBe(6);
  s.upsert({ id: "a", revision: "v2", passages: [body] });
  expect(s.search("edited").groups[0]?.revision).toBe("v2");
  expect(s.search("star").total).toBe(3);
  expect(s.remove("b")).toBeTrue();
  expect(s.search("star").total).toBe(1);
  s.clear();
  expect(s.stats()).toEqual({ documents: 0, characters: 0, tokens: 0, passages: 0, indexBytes: 0 });
});

test("compressed gaps cross byte and passage boundaries", () => {
  const s = index(
    "token " + " ".repeat(200) + "token",
    "x".repeat(17000) + " token",
    "x".repeat(2200000) + " token",
  );
  const hits = s.search("token", { order: "source", perDocument: 8 }).groups[0]!.hits;
  expect(hits.map((h) => h.start)).toEqual([27, 233, 17028, 2200028]);
});

test("an accidental dictionary collision never yields an unverified hit", () => {
  const seen = new Map<number, string>();
  for (let i = 0; i < 200000; i++) {
    const word = (Math.imul(i, 2654435761) >>> 0).toString(36);
    const key = hash(word);
    const other = seen.get(key);
    if (other) {
      expect(index(other).search(word).total).toBe(0);
      expect(index(other + " " + word).search(word).total).toBe(1);
      return;
    }
    seen.set(key, word);
  }
  throw Error("Expected a collision in the fixed test corpus");
});

test("seeded updates and queries agree with an independent literal scan", () => {
  let seed = Number(process.env.SEARCH_SEED ?? 70);
  const rand = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const pick = () =>
    ["US", "the", "a", "aa", "go", "ab", "a_a", "us", "USA", "word", "two"][rand(11)]!;
  const words = (n: number) => Array.from({ length: n }, pick).join(" ");
  const documents = new Map<string, SearchDocument>();
  const index = new SearchIndex();
  for (let step = 0; step < 600; step++) {
    const id = String(rand(6));
    if (rand(7) === 0) {
      documents.delete(id);
      index.remove(id);
    } else {
      const doc = {
        id,
        passages: Array.from({ length: 1 + rand(5) }, (_, i) => ({
          id: String(i),
          text: words(20),
          offset: i * 200,
        })),
      };
      documents.set(id, doc);
      index.upsert(doc);
    }
    const mode = (["words", "substring", "literal"] as const)[rand(3)]!;
    const caseSensitive = !!rand(2);
    const clauses = [words(1 + rand(2))];
    if (mode !== "literal" && rand(2)) clauses.push(pick());
    const query = mode === "literal" ? clauses[0]! : clauses.map((c) => '"' + c + '"').join(" ");
    const opts: SearchOptions = { order: "source", perDocument: Infinity, mode, caseSensitive };
    const fold = (s: string) => (caseSensitive ? s : s.toLowerCase());
    const expected: string[] = [];
    for (const d of documents.values())
      for (const p of d.passages) {
        const t = fold(p.text);
        const matches = clauses.map((c) => {
          const hits: number[] = [];
          for (let i = 0; i <= t.length - c.length; i++) {
            if (!t.startsWith(fold(c), i)) continue;
            if (
              mode === "words" &&
              ((i > 0 && t[i - 1] !== " ") || (i + c.length < t.length && t[i + c.length] !== " "))
            )
              continue;
            hits.push(i);
          }
          return hits;
        });
        if (matches.every((a) => a.length))
          for (const pos of matches[0]!)
            expected.push(
              [d.id, p.id, pos + p.offset!, pos + p.offset! + clauses[0]!.length].join(":"),
            );
      }
    const result = index.search(query, opts);
    expect(result.total).toBe(expected.length);
    expect(
      result.groups.flatMap((g) =>
        g.hits.map((h) => [g.id, h.passageId, h.start, h.end].join(":")),
      ),
    ).toEqual(expected);
  }
});

test("expanded symbols cannot split a surrogate or duplicate a printed match", () => {
  const s = index("🄀 ﬀ ﬃ ff");
  expect(s.search(".", { mode: "literal" }).groups[0]!.hits[0]).toMatchObject({
    start: 27,
    end: 29,
  });
  const result = s.search("f", { mode: "substring", perDocument: 10 });
  expect(result.total).toBe(4);
  expect(result.groups[0]!.hits.map((h) => h.start)).toEqual([30, 32, 34, 35]);
});

test("case-sensitive phrases recheck typography, punctuation and repeated candidates", () => {
  const s = index("US    Policy US policy us Policy US\tPolicy");
  const query = '"US Policy"';
  expect(s.search(query, { caseSensitive: true }).total).toBe(2);
  expect(s.search(query).total).toBe(4);
});

test("a reading boundary precedes matching, snippets, ranking and result limits", () => {
  const s = index("Time before", "Time time", "À time here. Secret time", "time later");
  const window = { first: "p1", last: "p2", end: 12 };
  const opts = { documentId: "a", window, perDocument: 8 };
  for (const mode of ["words", "substring", "literal"] as const) {
    const hits = s.search("time", { ...opts, mode });
    expect(hits.total).toBe(3);
    expect(hits.groups[0]!.hits.map((h) => h.passageId)).toEqual(["p1", "p1", "p2"]);
    expect(hits.groups[0]!.hits[2]!.snippet).toBe("À time here.");
    expect(hits.groups[0]!.hits[2]!.start).toBe(29);
    expect(s.search("Time", { ...opts, mode, caseSensitive: true }).total).toBe(1);
    expect(s.search("time", { ...opts, mode, perDocument: 1 }).total).toBe(3);
  }
  expect(s.search("time secret", opts).total).toBe(0);
  expect(s.search('"here. Secret"', opts).total).toBe(0);
  expect(s.search("time", { window }).total).toBe(0);
  for (const invalid of [
    { last: "gone" },
    { first: "p3" },
    { end: -1 },
    { end: NaN },
    { end: 200 },
  ]) {
    expect(s.search("time", { ...opts, window: { ...window, ...invalid } }).total).toBe(0);
  }
});
