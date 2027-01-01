import { clip, checkClip } from "./validate-video.mjs";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile, copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

// Desktop writes its own summary index and transcript, independently of agy acp.
export async function nativeQuotes({ page, check, world, dialog, out }) {
  const id = randomUUID();
  const root = join(world.home, ".gemini", "antigravity");
  const dir = join(root, "brain", id, ".system_generated", "logs");
  await mkdir(dir, { recursive: true });
  const uploadDir = join(root, "brain", id, ".user_uploaded");
  await mkdir(uploadDir, { recursive: true });
  const uri = join(uploadDir, "media_1_abcd.webm");
  await copyFile(clip, uri);
  const outside = join(uploadDir, "..", "outside.webm");
  await copyFile(clip, outside);
  const db = new DatabaseSync(join(root, "conversation_summaries.db"));
  try {
    db.exec(
      "CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, workspace_uris TEXT, last_modified_time TEXT, parent_conversation_id TEXT)",
    );
    const insert = db.prepare("INSERT INTO conversation_summaries VALUES (?,?,?,?,NULL)");
    insert.run(
      id,
      "Morning crossing",
      JSON.stringify([pathToFileURL(world.repo).href]),
      new Date().toISOString(),
    );
    insert.run(
      randomUUID(),
      "Morning crossing elsewhere",
      JSON.stringify(["file:///unregistered"]),
      new Date().toISOString(),
    );
  } finally {
    db.close();
  }
  const question = (s, ...quotes) =>
    `<USER_REQUEST>\n${s}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nLocal environment details\n\n${quotes.map((q) => "@[Quote] is a [Text Block]:\n" + q).join("\n")}\n</ADDITIONAL_METADATA>`;
  const conversation = [
    question("Where should I meet you?"),
    "Meet at the north pier near the old lighthouse before sunrise.",
    question(
      "@[Quote] What time is sunrise?",
      "Meet at the north pier near the old lighthouse before sunrise.",
    ),
    "The sun rises at 6:15. The first ferry leaves at 6:40.",
    question("@[Quote] is early @[Quote] works", "6:15", "6:40"),
    "Let's take the first ferry.",
  ];
  await writeFile(
    join(dir, "transcript.jsonl"),
    conversation
      .map((content, i) =>
        JSON.stringify({
          step_index: i,
          ...(i === 2
            ? {
                media: [
                  { mime_type: "application/octet-stream", uri },
                  { mime_type: "application/pdf", uri: join(uploadDir, "Ferry times.pdf") },
                ],
              }
            : {}),
          type: i % 2 ? "PLANNER_RESPONSE" : "USER_INPUT",
          content,
          created_at: new Date(Date.now() - (6 - i) * 60000).toISOString(),
        }),
      )
      .join("\n") + "\n",
  );
  await page.keyboard.press("Meta+k");
  await dialog.getByRole("combobox").fill("resume thread");
  await page.keyboard.press("Tab");
  const search = dialog.getByRole("combobox", { name: "Resume thread" });
  await search.waitFor();
  const optionFor = (name) => dialog.getByRole("option").filter({ hasText: name }).first();
  for (const app of ["ChatGPT", "Claude", "Antigravity"])
    await optionFor(app).waitFor({ timeout: 9000 });
  const logos = dialog.locator('[data-slot="session-origin"]');
  check(
    "three different desktop apps have loaded icons",
    await logos.evaluateAll(
      (nodes) =>
        nodes.every((n) => n.naturalWidth > 0) && new Set(nodes.map((n) => n.src)).size === 3,
    ),
  );
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(out, "apps.png"), scale: "css", animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 790 });
  await page.waitForTimeout(300);
  await page.screenshot({
    path: join(out, "apps-phone.png"),
    scale: "css",
    animations: "disabled",
  });
  await search.fill("ChatGPT");
  await optionFor("Claude").waitFor({ state: "hidden", timeout: 3000 });
  await optionFor("ChatGPT").waitFor({ timeout: 5000 });
  check(
    "application names filter with no extra actions",
    (await optionFor("ChatGPT").isVisible()) && !(await optionFor("Antigravity").count()),
  );
  await page.setViewportSize({ width: 1150, height: 770 });
  await search.fill("Morning crossing");
  const row = dialog.getByRole("option").filter({ hasText: "Morning crossing" });
  await row.first().waitFor({ timeout: 10000 });
  check(
    "Desktop history is labeled and limited to registered projects",
    (await row.count()) === 1 && (await row.first().innerText()).includes("Read only"),
  );
  await row.first().click();
  const quotes = page.locator('[data-slot="inline-quote"]');
  await quotes.nth(2).waitFor({ timeout: 9000 });
  check(
    "both quotes stay in the sentence",
    await quotes
      .nth(2)
      .evaluate((el) => el.parentElement.textContent === "“6:15” is early “6:40” works"),
  );
  check(
    "Desktop never offers a message composer",
    (await page.getByText("Antigravity Desktop · Read only", { exact: true }).isVisible()) &&
      !(await page.locator('[contenteditable="true"]:visible').count()),
  );
  await checkClip(page, page.locator("video"), check, "Antigravity", outside);
  check(
    "Antigravity documents keep a filename",
    await page.getByText("Ferry times.pdf").isVisible(),
  );
  await quotes.first().focus();
  await page.keyboard.press("Enter");
  const popup = page.getByRole("dialog", { name: "Quoted text" });
  await popup.waitFor({ timeout: 4000 });
  check(
    "keyboard reveals the complete selection",
    (await popup.innerText()).includes(conversation[1]),
  );
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(350);
  await page.screenshot({
    path: join(out, "native-quotes.png"),
    scale: "css",
    animations: "disabled",
  });
  await page.reload();
  await quotes.nth(2).waitFor({ timeout: 9000 });
  check("history survives reload on a phone", (await quotes.count()) === 3);

  const source = world.sessions.glossary;
  const content = `[Artifact comment sent to Claude]
Artifact: harbour map

=== BEGIN ARTIFACT COMMENT 0123456789abcdef ===
> Move this marker to the pier.
=== END ARTIFACT COMMENT 0123456789abcdef ===

<comment-anchor-context source="artifact content: map">
Location: Harbour › Station marker
Anchor detail: marker
</comment-anchor-context>`;
  const entry = {
    type: "user",
    uuid: randomUUID(),
    sessionId: source.id,
    timestamp: new Date().toISOString(),
    message: { role: "user", content },
  };
  const video = {
    ...entry,
    uuid: randomUUID(),
    message: {
      role: "user",
      content: [
        {
          type: "video",
          filename: "Sailing.webm",
          source: {
            type: "base64",
            media_type: "video/webm",
            data: (await readFile(clip)).toString("base64"),
          },
        },
        { type: "text", text: "Check the schedule." },
      ],
    },
  };
  const document = {
    type: "attachment",
    uuid: randomUUID(),
    parentUuid: video.uuid,
    attachment: {
      type: "file",
      filename: "/tmp/Schedule.pdf",
      content: { type: "pdf", file: "fixture" },
    },
  };
  await appendFile(
    source.path,
    `\n${JSON.stringify(entry)}\n${JSON.stringify(video)}\n${JSON.stringify(document)}\n`,
  );
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.keyboard.press("Meta+k");
  await dialog.getByRole("combobox").fill("resume thread");
  await page.keyboard.press("Tab");
  await dialog.getByRole("combobox", { name: "Resume thread" }).fill(source.id);
  await dialog.getByRole("option").first().click({ timeout: 5000 });
  const card = page.locator('[data-slot="annotation-card"]').last();
  await card.waitFor({ timeout: 8000 });
  check(
    "Claude pairs the comment with its artifact location",
    (await card.innerText()).includes("Harbour › Station marker") &&
      (await card.innerText()).includes("Move this marker to the pier."),
  );
  await card.click();
  const detail = page.getByRole("dialog", { name: "Annotation 1" });
  await detail.getByText("Original prompt").click({ timeout: 4000 });
  check(
    "the original Claude prompt is available on demand",
    (await detail.innerText()).includes("Anchor detail: marker"),
  );
  await page.keyboard.press("Escape");
  await checkClip(page, page.locator("video"), check, "Claude");
  check("Claude keeps the document label", await page.getByText("Schedule.pdf").isVisible());
  await page.screenshot({
    path: join(out, "claude-clip.png"),
    scale: "css",
    animations: "disabled",
  });
}
