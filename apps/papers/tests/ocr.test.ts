import { createHash } from "node:crypto";
import {
  mkdir,
  rename,
  mkdtemp,
  readdir,
  rm,
  symlink,
  unlink,
  writeFile,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vite-plus/test";
import { fileId } from "../src/files";
import { assemble, repaired, repairPrompt } from "../scripts/ocr";
import { repairScan } from "../scripts/scan";
import { extract, publishArticle } from "../scripts/extract";
import { paperArgs } from "../scripts/options";

const lines = ["12", "ONFOOD", "The well-", "known commu-", "nity meets at", "the mar-"];
const sample = {
  page: 1,
  omit: [1],
  paragraphs: [2, 3],
  headings: [{ line: 2, level: 2 }],
  keepHyphen: [3],
  tight: [] as number[],
  edits: [{ line: 2, old: "ONFOOD", new: "On food" }],
};
function page(replace: Partial<typeof sample> = {}) {
  return repaired(1, lines, JSON.stringify({ ...sample, ...replace }));
}

it("keeps every body line in order, joining the split word on the next sheet", () => {
  const first = page();
  const warnings: string[] = [];
  const body = assemble([first, { blocks: ["ket every Monday."], edits: 0, omit: [] }], (line) =>
    warnings.push(line),
  );
  expect(body).toEqual([
    "## On food\n\nThe well-known community meets at the",
    "market every Monday.",
  ]);
  expect(first.blocks[1]).toMatch(/mar-$/);
  expect(warnings).toHaveLength(1);
});

it("retains sentence dashes and separates continued footnotes", () => {
  const result = repaired(
    2,
    ["It is -", "after all - useful."],
    JSON.stringify({
      ...sample,
      page: 2,
      omit: [],
      paragraphs: [1],
      headings: [],
      keepHyphen: [],
      edits: [],
    }),
  );
  expect(result.blocks).toEqual(["It is - after all - useful."]);
  const example = (blocks: string[]) => ({ blocks, edits: 0, omit: [] });
  const output = assemble(
    [
      example(["Text.", "<sup>1</sup> A note about"]),
      example(["Body.", "food.", "<sup>2</sup> More."]),
    ],
    () => {},
  );
  expect(output[1]).toBe("Body.\n\n---\n\nfood.\n\n<sup>2</sup> More.");
});

it("flags a repeated misread even when the marker and its footnote agree", () => {
  const example = (...blocks: string[]) => ({ blocks, edits: 0, omit: [] });
  const warnings: string[] = [];
  const pages = [
    example("First.<sup>6</sup> Next.<sup>7</sup>", "<sup>6</sup> One.", "<sup>7</sup> Two."),
    example("Intervening page with x<sup>2</sup>."),
    example("Last.<sup>4</sup>", "<sup>4</sup> Three."),
  ];
  const output = assemble(pages, (line) => warnings.push(line));
  expect(warnings).toEqual(["Check footnote on sheet 3. Note 4 follows note 7."]);
  expect(output[2]).toBe("Last.<sup>4</sup>\n\n---\n\n<sup>4</sup> Three.");
  pages[2] = example("Last.<sup>8</sup>", "<sup>8</sup> Three.");
  assemble(pages, (line) => warnings.push(line));
  expect(warnings).toHaveLength(1);
});

it("rejects refusals, mismatched markers, bad joins and dropped content", () => {
  expect(() => repaired(1, lines, "ERROR: Cannot read the image")).toThrow(/declined/);
  expect(() => page({ page: 3 })).toThrow();
  expect(() => page({ omit: [1, 4] })).toThrow();
  expect(() => page({ omit: [1, 6] })).toThrow();
  expect(() => page({ paragraphs: [3] })).toThrow();
  expect(() => page({ paragraphs: [2, 4, 3] })).toThrow();
  expect(() => page({ headings: [{ line: 4, level: 1 }] })).toThrow();
  expect(() => page({ tight: [3] })).toThrow();
  expect(() => page({ keepHyphen: [6] })).toThrow();
  expect(() => page({ keepHyphen: [5] })).toThrow();
});

it("requires original unique offsets, short changes and no injected page or link", () => {
  const change = (old: string, replacement: string) => ({ line: 2, old, new: replacement });
  for (const edits of [
    [change("O", "X")],
    [change("missing", "word")],
    [change("ON", "In"), change("NF", "ok")],
    [change("ON", "a".repeat(61))],
    [change("ON", "<!-- page 2 -->")],
    [change("ON", "[x](y)")],
    [change("ON", "a\nb")],
  ])
    expect(() => page({ edits })).toThrow();
  expect(page({ edits: [change("ON", "On "), change("FOOD", "food")] }).blocks[0]).toBe(
    "## On food",
  );
});

it("replays only exact recorded inputs, refuses changed evidence and retains a failed reply", async () => {
  const dir = await mkdtemp(join(tmpdir(), "papers-ocr-test-"));
  const write = (name: string, data: string) => writeFile(join(dir, name), data);
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const source = "xxh64:123456789abcdef0",
    text = lines.join("\n") + "\n\f",
    scan = hash("pixels");
  let asked = false;
  const ask = async () => {
    asked = true;
    return "";
  };
  try {
    await write("sheet-1.jpg", "pixels");
    await write("ocr.txt", text);
    await write(
      "scan.json",
      JSON.stringify({ format: "papers-ocr-1", source, ocr: hash(text), images: [scan] }),
    );
    await expect(repairScan(dir, source, 1)).rejects.toThrow(/sheet 1/);
    const fields = {
      model: "gemini-helium-low",
      source,
      page: 1,
      scan,
      prompt: repairPrompt(1, lines),
    };
    const valid = JSON.stringify({ ...fields, response: JSON.stringify(sample) });
    await write("reply-1.json", valid);
    expect(await repairScan(dir, source, 1)).toEqual([page().blocks.join("\n\n")]);
    await expect(repairScan(dir, "wrong", 1, ask)).rejects.toThrow(/does not match/);
    await write("sheet-1.jpg", "altered");
    await expect(repairScan(dir, source, 1, ask)).rejects.toThrow(/changed/);
    await write("sheet-1.jpg", "pixels");
    await write("ocr.txt", "something else");
    await expect(repairScan(dir, source, 1, ask)).rejects.toThrow(/does not match/);
    await write("ocr.txt", text);
    for (const bad of [
      { prompt: "different" },
      { page: 2 },
      { model: "manual" },
      { scan: "other" },
    ]) {
      await write(
        "reply-1.json",
        JSON.stringify({ ...fields, response: JSON.stringify(sample), ...bad }),
      );
      await expect(repairScan(dir, source, 1, ask)).rejects.toThrow(/sheet 1/);
    }
    const refusal = JSON.stringify({ ...fields, failure: "Declined" });
    await write("reply-1.json", refusal);
    await expect(repairScan(dir, source, 1, ask)).rejects.toThrow(/sheet 1/);
    expect(await readFile(join(dir, "reply-1.json"), "utf8")).toBe(refusal);
    expect(asked).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("rejects extra operands, duplicate switches and flags for another Papers command", () => {
  const base = ["extract", "paper.pdf", "--public", "--out", "article.md"];
  expect(paperArgs(base).folder).toBeUndefined();
  expect(paperArgs([...base, "--repair-ocr=checked"]).folder).toBe("checked");
  for (const extra of [
    ["repair-ocr", "checked"],
    ["--papers", "checked"],
    ["--width", "250"],
    ["--public"],
    ["--out=another.md"],
    ["--repair-ocr="],
    ["--repair-ocr", "checked", "--repair-ocr=other"],
    ["--metadata", "--repair-ocr", "checked"],
  ])
    expect(() => paperArgs([...base, ...extra])).toThrow();
  expect(() => paperArgs(["extract", "paper.pdf", "--out", "article.md"])).toThrow(/public/);
  expect(() => paperArgs(["replay", "paper.pdf", "--out", "article.md"])).toThrow();
  expect(() => paperArgs(["scan", "paper.pdf", "--out", "checked", "--public"])).toThrow();
  expect(() => paperArgs(["verify", "one", "two"])).toThrow();
  expect(() => paperArgs(["prepare", "one", "--papers", "dir", "--out", "two"])).toThrow();
});

// A single grey pixel, enough for the positive control to reach the mock provider.
const pixel = Buffer.from(
  "ffd8ffdb004300" +
    "01".repeat(64) +
    "ffc0000b080001000101011100" +
    "ffc400140001" +
    "00".repeat(16) +
    "ffc400141001" +
    "00".repeat(16) +
    "ffda0008010100003f003fffd9",
  "hex",
);

it.each([1, 2])(
  "checks the output directory before requesting and saving %i OCR sheets",
  async (count) => {
    const root = await mkdtemp(join(tmpdir(), "papers-parent-"));
    const pdf = await PDFDocument.create();
    for (let i = 0; i < count; i++) pdf.addPage();
    const bytes = new Uint8Array(await pdf.save());
    // Printed prose that would be a refusal if returned as a layout response.
    const sentence = "I cannot transcribe that.";
    const text = ([sentence, ...lines.slice(1)].join("\n") + "\n\f").repeat(count);
    const answer = (page: number) =>
      JSON.stringify({ ...sample, page, omit: [], paragraphs: [1, 2, 3] });
    const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
    const source = await fileId(new Blob([bytes]));
    const path = join(root, "test.pdf");
    const out = join(root, "private"),
      other = join(root, "unrelated");
    try {
      await writeFile(path, bytes);
      await mkdir(out);
      await mkdir(other);
      for (let i = 1; i <= count; i++) await writeFile(join(root, "sheet-" + i + ".jpg"), pixel);
      await writeFile(join(root, "ocr.txt"), text);
      await writeFile(
        join(root, "scan.json"),
        JSON.stringify({
          format: "papers-ocr-1",
          source,
          ocr: digest(text),
          images: Array.from({ length: count }, () => digest(pixel)),
        }),
      );
      let calls = 0;
      await expect(
        extract(path, join(out, "article.md"), false, { folder: root, replay: false }, async () => {
          calls++;
          await rename(out, out + "-old");
          await symlink(other, out, "dir");
          return answer(1);
        }),
      ).rejects.toThrow(count === 1 ? /directory changed/ : /sheet 2/);
      expect(calls).toBe(1);
      expect(await readdir(root)).not.toContain("request.pending");
      expect(await readdir(root)).not.toContain("reply-2.json");
      expect(await readdir(other)).toEqual([]);
      expect(await readdir(out + "-old")).toEqual([]);
      await extract(
        path,
        join(root, "recovered.md"),
        false,
        { folder: root, replay: false },
        async () => {
          calls++;
          return answer(2);
        },
      );
      expect(await readFile(join(root, "recovered.md"), "utf8")).toContain(sentence);
      expect(calls).toBe(count);
      expect(await repairScan(root, source, count)).toHaveLength(count);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

it("checks later recorded replies before sending a missing page", async () => {
  const dir = await mkdtemp(join(tmpdir(), "papers-ocr-gap-"));
  const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
  const source = "xxh64:123456789abcdef0";
  const text = (lines.join("\n") + "\n\f").repeat(2);
  const scan = digest(pixel);
  const later = join(dir, "reply-2.json");
  const earlier = join(dir, "reply-1.json");
  const valid = {
    source,
    page: 2,
    scan,
    model: "gemini-helium-low",
    prompt: repairPrompt(2, lines),
    response: JSON.stringify({ ...sample, page: 2 }),
  };
  let calls = 0;
  const ask = async () => {
    calls++;
    return JSON.stringify(sample);
  };
  try {
    await writeFile(join(dir, "ocr.txt"), text);
    await writeFile(join(dir, "sheet-1.jpg"), pixel);
    await writeFile(join(dir, "sheet-2.jpg"), pixel);
    await writeFile(
      join(dir, "scan.json"),
      JSON.stringify({ format: "papers-ocr-1", source, ocr: digest(text), images: [scan, scan] }),
    );
    for (const bad of [
      "{",
      JSON.stringify({ ...valid, prompt: "wrong" }),
      JSON.stringify({ ...valid, page: 1 }),
      JSON.stringify({ ...valid, failure: "Declined" }),
      JSON.stringify({ ...valid, response: "ERROR: Cannot read the scan." }),
      JSON.stringify({ ...valid, response: JSON.stringify({ ...sample, page: 2, omit: [3] }) }),
    ]) {
      await writeFile(later, bad);
      await expect(repairScan(dir, source, 2, ask)).rejects.toThrow(/sheet 2/);
      expect(await readFile(later, "utf8")).toBe(bad);
      expect(calls).toBe(0);
    }
    await unlink(later);
    await symlink(join(dir, "missing"), later);
    await expect(repairScan(dir, source, 2, ask)).rejects.toThrow(/sheet 2/);
    await expect(readFile(earlier)).rejects.toMatchObject({ code: "ENOENT" });
    expect(calls).toBe(0);
    await unlink(later);
    await writeFile(later, JSON.stringify(valid));
    const pending = join(dir, "request.pending");
    await writeFile(pending, "unknown prior outcome");
    await expect(repairScan(dir, source, 2, ask)).rejects.toThrow(/request.pending/);
    expect(calls).toBe(0);
    await unlink(pending);
    const temp = later + "." + crypto.randomUUID() + ".tmp";
    await rename(later, temp);
    await expect(repairScan(dir, source, 2, ask)).rejects.toThrow(/Unpublished reply/);
    expect(calls).toBe(0);
    await rename(temp, later);
    const checked = await repairScan(dir, source, 2, async () => {
      const claim = JSON.parse(await readFile(pending, "utf8"));
      expect(claim.file).toBe("reply-1.json");
      await expect(repairScan(dir, source, 2, ask)).rejects.toThrow(/request.pending/);
      return ask();
    });
    expect(checked).toHaveLength(2);
    expect(calls).toBe(1);
    await expect(readFile(pending)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await repairScan(dir, source, 2)).toEqual(checked);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("publishes one complete article exclusively and refuses dangling outputs before extraction", async () => {
  const dir = await mkdtemp(join(tmpdir(), "papers-publish-"));
  const dest = join(dir, "article.md");
  try {
    await symlink(join(dir, "missing"), dest);
    await expect(extract("unused.pdf", dest, false)).rejects.toThrow(/new output/);
    await expect(publishArticle(dest, "replacement")).rejects.toMatchObject({ code: "EEXIST" });
    await unlink(dest);
    const results = await Promise.allSettled([
      publishArticle(dest, "first"),
      publishArticle(dest, "second"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await readFile(dest, "utf8")).toBe(
      results[0].status === "fulfilled" ? "first" : "second",
    );
    expect(await readdir(dir)).toEqual(["article.md"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
