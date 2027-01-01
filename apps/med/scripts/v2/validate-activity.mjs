import { appendFile, mkdir, open } from "node:fs/promises";
import { join } from "node:path";

// A local Desktop transcript with an outside writer. No agent is invoked.
export async function activity({ page, world, check, dialog, out }) {
  const feet = world.sessions.feet;
  const folder = join(world.home, ".codex/thread-writer-locks");
  await mkdir(folder, { recursive: true });
  const lock = await open(join(folder, feet.id + ".lock"), "w");
  const key = (name) => page.keyboard.press(name);
  const append = async (...entries) =>
    appendFile(
      feet.path,
      "\n" +
        entries
          .map(([type, payload, age = 0]) =>
            JSON.stringify({ timestamp: new Date(Date.now() - age).toISOString(), type, payload }),
          )
          .join("\n") +
        "\n",
    );
  const event = (payload) => ["event_msg", payload];
  const response = (payload, age) => ["response_item", payload, age];
  const message = (text, phase) =>
    response({
      type: "message",
      role: "assistant",
      phase,
      content: [{ type: "output_text", text }],
    });
  const first = "I’ll check the three gauges against the tide tables.";
  const second = "The readings agree to one decimal place. I’m checking the rounding at low tide.";
  const entry = {
    text: "Heights are shown in metres by default. You can switch to feet for the entire station list.",
    annotation: "Keep metres as the default.",
    id: "tide-1",
  };
  const prompt = `## Response annotations:\nSelected text and comments\n<response-annotations>\n${JSON.stringify([entry])}\n</response-annotations>\n\n## My request:\n`;
  const run = (i) =>
    response({
      type: "custom_tool_call",
      name: "exec",
      input: "text(" + i + ")",
      call_id: "check" + i,
    });
  const done = (i) =>
    response({
      type: "custom_tool_call_output",
      call_id: "check" + i,
      output: "Gauge " + i + " verified",
    });
  const row = page.locator(`[data-sidebar-row="codex-${feet.id}"]`);
  const logo = row.locator('[data-slot="external-writer"]');
  const progress = row.getByRole("img", { name: "Agent working" });
  const card = page.locator('[data-slot="annotation-card"]').last();
  const detail = page.getByRole("dialog", { name: "Annotation 1" });
  const reference = page.locator('[data-slot="annotation-reference"]').last();
  const show = (locator) => locator.waitFor({ timeout: 10000 });
  const hide = (locator) => locator.waitFor({ state: "hidden", timeout: 10000 });
  const shot = (name) => page.screenshot({ path: join(out, name + ".png"), scale: "css" });
  try {
    await page.setViewportSize({ width: 1180, height: 800 });
    await append(
      event({ type: "task_started" }),
      response(
        { type: "message", role: "user", content: [{ type: "input_text", text: prompt }] },
        891000,
      ),
      event({ type: "agent_message", phase: "commentary", message: first }),
      message(first, "commentary"),
      run(1),
      done(1),
      run(2),
      done(2),
      run(3),
    );
    await key("Meta+k");
    await dialog.getByRole("combobox").fill("resume thread");
    await key("Tab");
    await dialog.getByRole("combobox", { name: "Resume thread" }).fill(feet.id);
    await dialog.getByRole("option").first().click({ timeout: 5000 });
    const panel = page.getByRole("button", { name: "Hide right panel" });
    if (await panel.isVisible()) await panel.click();
    await page.mouse.move(30, 635);
    await show(card);
    await show(progress);
    await show(logo);
    await show(page.getByText(first, { exact: true }));
    const group = page.locator('[data-slot="command-group"]').last();
    await show(group);
    check(
      "public commentary appears once and the prompt wrapper is absent",
      (await page.getByText(first, { exact: true }).count()) === 1 &&
        !(await page.getByText("Response annotations:", { exact: false }).count()),
    );
    check(
      "external mark and working indicator are independent",
      (await logo.evaluate((el) => el.naturalWidth > 0)) && (await progress.isVisible()),
    );
    const label = group.locator("span").nth(1);
    const animated = (node) => node.evaluate((el) => getComputedStyle(el).animationName !== "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    check("active command label gleams", await animated(label));
    check(
      "the command replaces generic activity",
      !(await page.locator('[data-slot="working-row"]').count()),
    );
    check(
      "the gleam travels from left to right",
      await label.evaluate((el) => {
        const animation = el.getAnimations()[0];
        if (!animation) return false;
        animation.pause();
        animation.currentTime = 0;
        const start = parseFloat(getComputedStyle(el).backgroundPositionX);
        animation.currentTime = 1200;
        const end = parseFloat(getComputedStyle(el).backgroundPositionX);
        animation.play();
        // A background wider than its text moves right as its percentage falls.
        return start > end && parseFloat(getComputedStyle(el).backgroundSize) > 100;
      }),
    );
    await shot("working");
    await page.emulateMedia({ reducedMotion: "reduce" });
    check(
      "reduced motion stills both the arc and gleam",
      !(await animated(label)) && !(await animated(progress)),
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await append(done(3), event({ type: "agent_message", message: second, phase: "commentary" }));
    await show(page.getByText(second, { exact: true }));
    check(
      "finished scripts stay still",
      !(await animated(label)) && (await group.innerText()).includes("Ran 3 scripts"),
    );
    check(
      "the generic line takes over when the commands end",
      await animated(page.locator('[data-slot="working-row"] span')),
    );
    await card.hover();
    await show(detail);
    check("hover reveals the whole selection", (await detail.innerText()).includes(entry.text));
    await shot("annotation");
    await page.mouse.move(30, 635);
    await key("Escape");
    await hide(detail);
    await append(
      message(
        'Metres remain the default. :codex-annotation{index="1" id="tide-1"} All three stations passed the rounding check.',
        "final_answer",
      ),
      event({ type: "task_complete", turn_id: "gauge-check" }),
    );
    await show(reference);
    await hide(progress);
    const fold = page.locator('[data-slot="turn-work"]').last();
    await show(fold);
    check(
      "completion folds the work and keeps the outside writer",
      !(await page.getByText(second, { exact: true }).isVisible()) &&
        (await logo.isVisible()) &&
        (await fold.getAttribute("aria-expanded")) === "false",
    );
    await shot("complete");
    await reference.focus();
    await key("Enter");
    await show(detail);
    await key("Escape");
    await hide(detail);
    check(
      "Escape restores keyboard focus",
      await reference.evaluate((el) => el === document.activeElement),
    );
    await fold.click();
    await show(page.getByText(second, { exact: true }));
    await fold.click();
    await page.setViewportSize({ width: 390, height: 780 });
    await card.click();
    await show(detail);
    check(
      "narrow annotation stays inside the viewport",
      await detail.evaluate((node) => {
        const r = node.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      }),
    );
    await shot("phone");
    await key("Escape");
    await hide(detail);

    // A different client can write the next turn in the same agent transcript.
    const citation =
      "[Assistant quote](t3-citation://v1/local/thread/message?text=Metres+remain+the+default.&start=0&end=26&prefix=&suffix=&comment=Include+feet%3F)";
    await append(
      response({
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: citation + "\nCompare both." }],
      }),
      message("Both units are supported.", "final_answer"),
    );
    const t3 = page.getByRole("button", { name: "Annotation 1, Include feet?", exact: true });
    await show(t3);
    await t3.click();
    await show(detail);
    check(
      "T3 quote and comment arrive through a saved transcript with the request intact",
      (await detail.innerText()).includes("Metres remain the default.") &&
        (await page.getByText("Compare both.", { exact: true }).isVisible()) &&
        !(await page.getByText("t3-citation://", { exact: false }).count()),
    );
    await shot("t3-annotation");
    await key("Escape");
  } finally {
    await lock.close();
    await page.setViewportSize({ width: 1180, height: 800 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
  // A phone has no sidebar. Wait for desktop to mount the actual row
  // before interpreting the absence of its logo as a released writer.
  await show(row);
  await logo.waitFor({ state: "detached", timeout: 10000 });
  check(
    "closing the other app removes the provider mark even when the lock file remains",
    await row.isVisible(),
  );
}
