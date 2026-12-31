import { mkdtemp, readFile, rename, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { expect, it, onTestFinished } from "vite-plus/test";
import { extract, transcribed } from "../scripts/extract";
import { filtered, providerReply } from "../scripts/helium";
import { paperArgs } from "../scripts/options";

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "papers-layout-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (let n = 1; n <= 4; n++) pdf.addPage([300 + n, 500]);
  const input = join(dir, "sample.pdf");
  const dest = join(dir, "article.md");
  const replay = join(dir, "replay.md");
  const layout = dest + ".helium";
  await writeFile(input, await pdf.save());
  const calls: string[] = [];
  const send = async (folder: string, model: string, prompt: string) => {
    const part = await PDFDocument.load(await readFile(join(folder, "pages.pdf")));
    const pages = part.getPages().map((page) => page.getWidth() - 300);
    calls.push(model + " " + pages.join(","));
    expect(prompt).toContain("Use only the file-viewing tool");
    if (model === "gemini-helium-high")
      return JSON.stringify({
        title: "Sample",
        shortTitle: "Sample",
        authors: [],
        year: "",
        doi: "",
        venue: "",
      });
    return pages.map((n) => "<!-- page " + n + " -->\n\nSheet " + n).join("\n\n");
  };
  return { input, dest, replay, layout, pdf, calls, send };
}

it("selects exactly one offline recipe and rejects layout flags on extract", () => {
  const replay = ["replay", "paper.pdf", "--out", "new.md", "--layout", "saved"];
  expect(paperArgs(replay).v.layout).toBe("saved");
  for (const extra of [["--public"], ["--metadata"], ["--repair-ocr", "dir"], ["--layout", "dir"]])
    expect(() => paperArgs([...replay, ...extra])).toThrow();
  expect(() => paperArgs(["extract", ...replay.slice(1), "--public"])).toThrow();
});

it("resumes only missing calls in page order and replays the exact article offline", async () => {
  const { input, dest, layout, replay, calls, send } = await fixture();
  await extract(input, dest, true, undefined, send);
  const article = await readFile(dest, "utf8");
  expect(article).toContain('"title":"Sample"');
  expect(calls).toEqual([
    "gemini-helium-low 1,2,3",
    "gemini-helium-high 1,2,3",
    "gemini-helium-low 4",
  ]);
  expect((await stat(layout)).mode & 0o077).toBe(0);
  for (const name of ["layout.json", "reply-1.json", "metadata.json", "reply-4.json"])
    expect((await stat(join(layout, name))).mode & 0o077).toBe(0);
  calls.length = 0;
  await expect(extract(input, dest, true, undefined, send)).rejects.toThrow(
    /quota.*replay.*--layout/,
  );
  await unlink(dest);
  await unlink(join(layout, "reply-1.json"));
  for (const name of ["reply-4.json", "metadata.json"]) {
    const final = join(layout, name);
    const temp = final + "." + crypto.randomUUID() + ".tmp";
    await rename(final, temp);
    await expect(extract(input, dest, true, undefined, send)).rejects.toThrow(/Unpublished reply/);
    await rename(temp, final);
  }
  await expect(extract(input, replay, false, { layout }, send)).rejects.toThrow(/offline/);
  await expect(extract(input, dest, false, undefined, send)).rejects.toThrow(/metadata/);
  expect(calls).toEqual([]);
  await extract(input, dest, true, undefined, send);
  await extract(input, replay, false, { layout }, send);
  expect(calls).toEqual(["gemini-helium-low 1,2,3"]);
  expect(await readFile(dest, "utf8")).toBe(article);
  expect(await readFile(replay, "utf8")).toBe(article);
});

it("preflights source, prompts, models and later records before filling a gap", async () => {
  const { input, dest, layout, pdf, calls, send } = await fixture();
  const run = () => extract(input, dest, false, undefined, send);
  await run();
  calls.length = 0;
  await unlink(dest);
  await unlink(join(layout, "reply-1.json"));
  const manifest = join(layout, "layout.json");
  const plan = await readFile(manifest, "utf8");
  for (const field of ["Transcribe all", "gemini-helium-low"]) {
    await writeFile(manifest, plan.replace(field, "changed"));
    await expect(run()).rejects.toThrow(/does not match/);
  }
  await writeFile(manifest, plan);
  const last = join(layout, "reply-4.json");
  const valid = await readFile(last, "utf8");
  for (const broken of ["{", valid.replace("Sheet 4", "Sheet four")]) {
    await writeFile(last, broken);
    await expect(run()).rejects.toThrow(/reply-4/);
  }
  await unlink(last);
  await symlink(join(layout, "missing"), last);
  await expect(run()).rejects.toThrow(/reply-4/);
  await unlink(last);
  await writeFile(last, valid, { mode: 0o600 });
  pdf.setTitle("Different bytes, same page geometry");
  await writeFile(input, await pdf.save());
  await expect(run()).rejects.toThrow(/does not match/);
  expect(calls).toEqual([]);
  await expect(stat(dest)).rejects.toMatchObject({ code: "ENOENT" });
});

it("distinguishes first-person sources from requests Helium declined", () => {
  const page = (line: string) => transcribed("<!-- page 1 -->\n" + line, [1]);
  expect(page("I cannot explain the discrepancy.")).toHaveLength(1);
  expect(page("I'm unable to reproduce those results.")).toHaveLength(1);
  for (const refusal of [
    "I’m unable to reproduce this copyrighted text.",
    "I cannot provide a full transcript of the supplied PDF.",
    "I cannot provide a complete transcription of this document.",
  ])
    expect(() => page(refusal)).toThrow(/No usable/);
  expect(() => page("I'm sorry, but I can't provide a verbatim transcription.")).toThrow(
    /No usable/,
  );
});

it("classifies failed provider output on either stream without leaking diagnostics", async () => {
  const reason = "Filtered because it may contain material from copyrighted works. Private detail.";
  expect(() => providerReply(1, reason, "")).toThrow(new Error(filtered));
  expect(() => providerReply(0, '{"status":"ERROR"}', reason)).toThrow(new Error(filtered));
  const response = "The article discusses copyrighted works.";
  expect(providerReply(0, JSON.stringify({ status: "SUCCESS", response }), "")).toBe(response);
  const { input, dest, layout } = await fixture();
  await expect(
    extract(input, dest, false, undefined, async () => providerReply(1, "", reason)),
  ).rejects.toThrow(/Helium declined/);
  const saved = JSON.parse(await readFile(join(layout, "reply-1.json"), "utf8"));
  expect(saved).toEqual({ failure: filtered });
});

it("retains private failures and declined replies after a gap without retrying", async () => {
  for (const declined of [false, true]) {
    const { input, dest, layout, calls, send } = await fixture();
    const run = () =>
      extract(input, dest, false, undefined, async (dir, model, prompt) => {
        const result = await send(dir, model, prompt);
        if (calls.length === 1) return result;
        if (declined) return "ERROR: Private refusal";
        throw Error("Private diagnostic");
      });
    await expect(run()).rejects.toThrow(/Inspect .*reply-4/);
    await unlink(join(layout, "reply-1.json"));
    const last = join(layout, "reply-4.json");
    const evidence = await readFile(last, "utf8");
    expect(evidence).toContain(declined ? "Private refusal" : "Private diagnostic");
    await expect(run()).rejects.toThrow(/Inspect .*reply-4/);
    expect(await readFile(last, "utf8")).toEqual(evidence);
    await expect(stat(dest)).rejects.toMatchObject({ code: "ENOENT" });
    expect(calls).toHaveLength(2);
  }
});

it("rejects a linked sidecar, a competing request and an unknown interrupted outcome", async () => {
  const { input, dest, layout, calls, send } = await fixture();
  const run = () => extract(input, dest, false, undefined, send);
  await symlink(layout + "-missing", layout);
  await expect(run()).rejects.toThrow(/private layout/);
  await unlink(layout);
  await extract(input, dest, false, undefined, async (dir, model, prompt) => {
    await expect(run()).rejects.toThrow(/request.pending/);
    return send(dir, model, prompt);
  });
  await unlink(dest);
  await unlink(join(layout, "reply-4.json"));
  await writeFile(join(layout, "request.pending"), "unknown", { mode: 0o600 });
  await expect(run()).rejects.toThrow(/request.pending/);
  expect(calls).toHaveLength(2);
});

it("keeps a competing output and checkpoints the completed batch before stopping", async () => {
  const { input, dest, calls, send } = await fixture();
  await expect(
    extract(input, dest, false, undefined, async (...args) => {
      await writeFile(dest, "Existing work", { flag: "wx" });
      return send(...args);
    }),
  ).rejects.toThrow(/changed/);
  expect(calls).toEqual(["gemini-helium-low 1,2,3"]);
  expect(await readFile(dest, "utf8")).toBe("Existing work");
  await unlink(dest);
  await extract(input, dest, false, undefined, send);
  expect(calls).toEqual(["gemini-helium-low 1,2,3", "gemini-helium-low 4"]);
});
