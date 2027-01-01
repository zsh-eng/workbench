import { expect } from "@playwright/test";
import { addNote, editor, focus, key, run, test } from "./steps";

test("Vim previews the source under a diagram or table without committing a motion", async ({
  app,
}) => {
  await addNote(
    app,
    "Sketch",
    [
      "Above",
      "",
      "~~~mermaid",
      "flowchart LR",
      "  A[Source] --> B[Replica]",
      "~~~",
      "",
      "| Tier | Latency |",
      "| --- | --- |",
      "| Storage | 10ms |",
      "",
      "Below",
    ].join("\n"),
  );
  await run(app, "Turn Vim on");
  const ed = editor(app);
  const diagram = ed.locator(".dm-diagram-preview");
  const table = ed.locator(".dm-table-preview");
  const match = ed.locator(".cm-vimCurrent");
  const cursor = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await app.keyboard.type("gg0/");
  const query = app.getByRole("textbox", { name: "Search forward" });
  await query.fill("Replica");
  await expect(match).toHaveText("Replica");
  await expect(diagram).toHaveCount(0);
  await expect(table).toBeVisible();
  await query.fill("Storage");
  await expect(match).toHaveText("Storage");
  await expect(diagram).toBeVisible();
  await expect(table).toHaveCount(0);
  await key(app, "Escape");
  await expect(table).toBeVisible();
  await expect(cursor).toHaveText("A");

  await app.keyboard.type("/");
  await query.fill("Replica");
  await key(app, "Enter");
  await expect(cursor).toHaveText("R");
  await app.keyboard.type("iNew ");
  await key(app, "Escape");
  await expect(ed).toContainText("B[New Replica]");
  await app.keyboard.type("G");
  await expect(diagram).toBeVisible();
});
