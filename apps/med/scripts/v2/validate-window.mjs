// The native macOS window starts with extra room reserved for the origin.
// Exercise the actual geometry listener with both sets of insets, a Windows
// style inset, zoomed content and the fullscreen transition.
export async function windowChecks({ page, check }) {
  const toggle = page.locator('[data-slot="sidebar-toggle"]');
  const button = (name) => page.getByRole("button", { name, exact: true });
  const viewport = async (width, height = 680) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
  };
  async function frame(left, right, height) {
    await page.evaluate(
      ([left, right, height]) => {
        const root = document.documentElement;
        const overlay = navigator.windowControlsOverlay;
        Object.defineProperty(overlay, "visible", { value: !!(left || right), configurable: true });
        if (left || right) {
          root.style.setProperty("--med-titlebar-left", left + "px");
          root.style.setProperty("--med-titlebar-right", right + "px");
          root.style.setProperty("--med-titlebar-height", height + "px");
        } else {
          for (const key of ["left", "right", "height"])
            root.style.removeProperty("--med-titlebar-" + key);
        }
        overlay.dispatchEvent(new Event("geometrychange"));
      },
      [left, right, height],
    );
  }
  async function inspect(left, right, height) {
    return page.evaluate(
      ([left, right, height]) => {
        const rows = [...document.querySelectorAll("[data-med-title-row]")].filter(
          (x) => x.offsetHeight,
        );
        const errors = [];
        const controls = rows
          .flatMap((row) => [...row.querySelectorAll("button")])
          .filter((el) => el.offsetWidth && el.getBoundingClientRect().top < height);
        for (const el of controls) {
          const r = el.getBoundingClientRect();
          const centerX = r.x + r.width / 2,
            centerY = r.y + r.height / 2;
          if (
            r.left < left ||
            r.right > innerWidth - right ||
            r.top < 0 ||
            Math.abs(centerY - Math.max(32, height) / 2) > 0.5 ||
            !el.contains(document.elementFromPoint(centerX, centerY)) ||
            getComputedStyle(el).webkitAppRegion !== "no-drag"
          )
            errors.push([el.ariaLabel || el.textContent, r.left, r.right, centerY]);
        }
        const toggle = document.querySelector('[data-slot="sidebar-toggle"]');
        const r = toggle.getBoundingClientRect();
        if (r.x !== Math.max(8, left + 4) || r.width !== 28 || r.height !== 28)
          errors.push(["toggle", r.x, r.width, r.height]);
        if (
          !controls.some((el) => el === toggle) ||
          rows.some(
            (row) =>
              getComputedStyle(row).webkitAppRegion !== "drag" ||
              row.offsetHeight !== Math.max(32, height),
          )
        )
          errors.push("title row");
        return errors;
      },
      [left, right, height],
    );
  }
  const nativeColor = () =>
    page.evaluate(() => document.querySelector('meta[name="theme-color"]').content);
  check("dark native frame at startup", (await nativeColor()) === "#141414");
  check(
    "theme toggle leaves the toolbar",
    (await page.getByRole("button", { name: /Switch to (light|dark) theme/ }).count()) === 0,
  );
  const appearance = async (title) => {
    await page.keyboard.press("Meta+k");
    await page.getByRole("combobox").fill(title);
    await page.getByRole("option").filter({ hasText: title }).first().click();
  };
  await appearance("Follow system theme");
  await page.emulateMedia({ colorScheme: "light" });
  await page.locator('[data-slot="med-v2-app"][data-med-theme="light"]').waitFor();
  check("native color follows the window", (await nativeColor()) === "#f6f6f6");
  check(
    "overscroll background follows the window",
    await page.evaluate(
      () => document.documentElement.style.backgroundColor === "rgb(246, 246, 246)",
    ),
  );
  await page.reload();
  await page.locator('[data-slot="med-v2-app"][data-med-theme="light"]').waitFor();
  check(
    "system is the default after reload",
    await page.evaluate(() => localStorage.getItem("med:v2-theme") === null),
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await page.locator('[data-slot="med-v2-app"][data-med-theme="dark"]').waitFor();
  await appearance("Use Codex Dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForTimeout(100);
  check("explicit dark overrides system", (await nativeColor()) === "#141414");
  await page.emulateMedia({ colorScheme: "dark" });
  const saved = await page.request.put(new URL("/api/settings", page.url()).href, {
    data: { key: "appearance.theme", value: "light" },
  });
  await button("Settings").click();
  await page
    .getByRole("region", { name: "Settings file" })
    .getByText(/appearance.theme/)
    .waitFor({ timeout: 6000 });
  check(
    "Legacy settings cannot repaint the dark frame",
    saved.ok() &&
      (await nativeColor()) === "#141414" &&
      (await page.evaluate(() => document.documentElement.dataset.theme === "codex-dark")),
  );
  await button("Settings").click();

  // The page buttons share one tab stop and never replace the thread list.
  const pages = page.getByRole("toolbar", { name: "Workspace pages" });
  const link = (name) => pages.getByRole("button", { name, exact: true });
  const focused = (name) => link(name).evaluate((el) => el === document.activeElement);
  const geometry = async () =>
    pages.evaluate((el) => {
      const side = el.closest('[data-slot="v2-left-sidebar"]');
      const body = side.querySelector('[data-slot="thread-list"]').parentElement;
      const controls = [...el.querySelectorAll("button")];
      return {
        count: controls.length,
        stops: controls.filter((button) => button.tabIndex === 0).length,
        width: Math.min(...controls.map((button) => button.offsetWidth)),
        height: Math.min(...controls.map((button) => button.offsetHeight)),
        list: body.clientHeight,
        fits: side.scrollWidth <= side.clientWidth && side.scrollHeight <= side.clientHeight,
        named: controls.every(
          (button) => button.innerText.trim() && button.scrollWidth <= button.clientWidth,
        ),
      };
    });
  await viewport(1220, 720);
  if (!(await pages.isVisible())) await button("Show sidebar").click();
  const desktop = await geometry();
  check(
    "a single strip leaves at least 580px of a 720px sidebar for threads",
    desktop.count === 6 &&
      desktop.stops === 1 &&
      desktop.height >= 32 &&
      desktop.width >= 32 &&
      desktop.fits &&
      desktop.list >= 580,
    JSON.stringify(desktop),
  );
  const address = page.url();
  await link("Archived").focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("tooltip").filter({ hasText: "Pull requests" }).waitFor();
  check(
    "arrows name the destination without navigating",
    (await focused("Pull requests")) && page.url() === address,
  );
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  check("the page strip wraps", await focused("Archived"));
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.locator('main[aria-label="Settings"]').waitFor();
  check(
    "Enter marks the active page",
    (await link("Settings").getAttribute("aria-current")) === "page",
  );
  await link("Settings").click();
  await viewport(320, 568);
  if (!(await pages.isVisible())) await button("Show sidebar").click();
  const phone = await geometry();
  check(
    "a phone keeps the names, finger targets, and space for threads",
    phone.named &&
      phone.fits &&
      phone.count === 6 &&
      phone.width >= 44 &&
      phone.height >= 44 &&
      phone.stops === 1 &&
      phone.list >= 340,
    JSON.stringify(phone),
  );
  await link("Archived").focus();
  await page.keyboard.press("ArrowDown");
  check("Down follows the visual column on a phone", await focused("Usage"));
  await page.keyboard.press("ArrowUp");
  check("Up returns to the first row", await focused("Archived"));
  await button("Hide sidebar").click();
  for (const [width, left, right, height] of [
    [1440, 86, 78, 38],
    [900, 86, 184, 38],
    [900, 0, 140, 32],
    [500, 43, 59, 19],
    [800, 68, 94, 31],
    [500, 86, 78, 38],
    [500, 86, 184, 38],
    [460, 0, 140, 40],
    [390, 0, 0, 36],
    [320, 86, 78, 38],
    [320, 0, 0, 36],
    [1440, 0, 0, 36],
  ]) {
    await viewport(width);
    await frame(left, right, height);
    for (let i = 0; i < 2; i++) {
      const errors = await inspect(left, right, height);
      const open = await toggle.getAttribute("aria-pressed");
      check(
        width +
          "px (" +
          left +
          "/" +
          right +
          "), sidebar " +
          open +
          ": title controls keep their targets",
        !errors.length,
        errors.length ? JSON.stringify(errors) : "",
      );
      await toggle.click();
    }
  }
  await viewport(900);
  await frame(86, 184, 38);
  if ((await toggle.getAttribute("aria-pressed")) === "false") await toggle.click();
  await page.keyboard.press("Alt+2");
  // Stay in the disposable browser. Never write to the computer’s clipboard.
  await page.evaluate(() =>
    Object.defineProperty(navigator.clipboard, "writeText", { value: async () => {} }),
  );
  await page.locator('[data-slot="bar-repo"]').click();
  await page.getByRole("menuitem", { name: "Copy path" }).click();
  const notice = page.locator('[data-tooltip="Dismiss notice"]');
  await notice
    .locator("span")
    .first()
    .evaluate(
      (el) => (el.textContent = "This notice is long enough to crowd the window controls."),
    );
  const crowded = await inspect(86, 184, 38);
  check(
    "a notice leaves space for Changes and both checkout controls",
    !crowded.length && (await notice.boundingBox()).y >= 38,
    JSON.stringify(crowded),
  );
  await notice.click();
  await page.keyboard.press("Meta+Shift+b");
  await viewport(500, 300);
  await frame(86, 78, 38);
  await button("Show sidebar").click();
  await page
    .locator('[data-slot="v2-left-sidebar"]')
    .evaluate((el) => (el.scrollTop = el.scrollHeight));
  const errors = await inspect(86, 78, 38);
  check("a short list can scroll below the controls", !errors.length, JSON.stringify(errors));
  await button("Hide sidebar").click();
  await frame(0, 0, 36);
  check(
    "restoring chrome releases its insets",
    await page.evaluate(() => !document.documentElement.dataset.titlebar),
  );
}
