import { test as base, expect, type Page } from "@playwright/test";

export const test = base.extend<{ app: Page }>({
  app: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/");
    await expect(editor(page)).toBeVisible();
    await use(page);
    expect(errors).toEqual([]);
  },
});

export const panes = (p: Page) => p.locator("[data-pane]");
export const focus = (p: Page) => p.locator("[data-pane][data-focused]");
export const editor = (p: Page) => focus(p).locator(".cm-content");
export const key = (p: Page, chord: string) =>
  p.keyboard.press(chord.replace("Mod+", "ControlOrMeta+"));
export const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
export const field = (p: Page) => p.getByRole("combobox");
export async function run(p: Page, name: string) {
  await key(p, "Mod+p");
  await field(p).fill(name);
  const row = p.getByRole("option").first();
  await expect(row).toContainText(name);
  await key(p, "Enter");
}
export async function open(p: Page, name: string, beside = false) {
  await key(p, "Mod+o");
  await field(p).fill(name);
  // Deliberately press through before worker results are necessarily ready.
  await key(p, beside ? "Mod+Enter" : "Enter");
  await expect(focus(p)).toHaveAttribute("aria-label", new RegExp(name + "\\.md$", "i"));
}
export async function addNote(p: Page, name: string, content: string) {
  await key(p, "Mod+n");
  await p.getByRole("textbox", { name: "New note" }).fill(name);
  await key(p, "Enter");
  await expect(focus(p)).toHaveAttribute("aria-label", name + ".md");
  await expect(editor(p)).toBeFocused();
  await p.keyboard.insertText(content);
  await key(p, "Mod+s");
}

// Leave normal rendering and real index writes live. A test can deliver a
// specific search response before or after the next published workspace frame.
export async function holdPublication(app: Page, text: string, query?: string) {
  const gate = await app.evaluateHandle(
    ({ query, text }) => {
      const post = Worker.prototype.postMessage;
      let publish: FrameRequestCallback | undefined;
      let search: (() => void) | undefined;
      Worker.prototype.postMessage = function (message, ...args) {
        const send = () => Reflect.apply(post, this, [message, ...args]);
        if (message.type === "search" && query && message.query === query) {
          Worker.prototype.postMessage = post;
          search = send;
          return;
        }
        send();
        // onItems posts the index write, then requests its publication frame
        // synchronously. Leave the worker, rendering and all other frames live.
        if (message.type !== "write" || message.entries[0]?.text !== text) return;
        const frame = window.requestAnimationFrame;
        window.requestAnimationFrame = (callback) => {
          window.requestAnimationFrame = frame;
          publish = callback;
          return -1;
        };
        queueMicrotask(() => {
          window.requestAnimationFrame = frame;
        });
      };
      return {
        saving: () => !!publish,
        searching: () => !!search,
        respond: () => search!(),
        resume: () => requestAnimationFrame(publish!),
      };
    },
    { query, text },
  );
  await editor(app).focus();
  await key(app, "Mod+a");
  await app.keyboard.insertText(text);
  await key(app, "Mod+s");
  await expect.poll(() => gate.evaluate((job) => job.saving())).toBe(true);
  return gate;
}
