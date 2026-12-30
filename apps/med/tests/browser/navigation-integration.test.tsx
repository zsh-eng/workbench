import { afterEach, expect, test } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { WorkerPoolContextProvider } from "@pierre/diffs/react";
import PierreWorker from "@pierre/diffs/worker/worker.js?worker";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../../src/web/App";
import { createReviewController } from "../../src/web/data/controller";
import { createBrowseApi } from "../../src/web/data/browse";
import { initializeTheme } from "../../src/web/themes";
import "../../src/web/reset.css";

let root: Root | undefined;
let mount: HTMLDivElement | undefined;
afterEach(() => {
  root?.unmount();
  mount?.remove();
  root = undefined;
  mount = undefined;
  localStorage.removeItem("med:vim");
});
async function mountFile(
  vim = false,
  beforeRead?: () => Promise<void>,
  syntaxSource?: () => string,
  onWrite?: (text: string, identity: string) => void,
  // Runs after the write lands and before the host answers.
  afterWrite?: () => Promise<void>,
) {
  localStorage.setItem("med:vim", vim ? "on" : "off");
  initializeTheme();
  await page.viewport(1200, 800);
  const head = "a".repeat(40);
  const text = Array.from(
    { length: 100 },
    (_, i) => `export const example${i + 1} = ${i + 1};`,
  ).join("\n");
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/session")
      return Response.json({
        protocol: 1,
        repository: {
          path: "/test/repo",
          name: "navigation-fixture",
          head,
          branch: "main",
          shallow: false,
          git: true,
        },
        worktrees: [{ path: "/test/repo", head, branch: "main" }],
      });
    if (url.pathname === "/api/branches") return Response.json([]);
    if (url.pathname === "/api/history")
      return Response.json({ commits: [], cursor: null, hasMore: false });
    if (url.pathname === "/api/review") {
      const { comparison } = JSON.parse(String(init?.body));
      return Response.json({
        id: "b".repeat(64),
        repo: "/test/repo",
        comparison,
        base: head,
        head: "working",
        label: "Working changes",
        files: [{ path: "main.ts", status: "M", additions: 1, deletions: 1, binary: false }],
        patch:
          "diff --git a/main.ts b/main.ts\nindex 1111111..2222222 100644\n--- a/main.ts\n+++ b/main.ts\n@@ -1 +1 @@\n-export const old = 1;\n+export const example1 = 1;\n",
        warnings: [],
        metrics: { gitMs: 1, totalMs: 2, patchBytes: 200, cacheHit: false },
      });
    }
    if (url.pathname === "/api/notes")
      return Response.json({ reviewId: url.searchParams.get("reviewId"), revision: 0, notes: [] });
    if (url.pathname === "/api/browse/write") {
      const { source, path, expectedIdentity, text } = JSON.parse(String(init?.body));
      try {
        onWrite?.(text, expectedIdentity);
      } catch {
        return Response.json(
          { error: { code: "file-changed", message: "File changed on disk. Your draft is kept." } },
          { status: 409 },
        );
      }
      await afterWrite?.();
      return Response.json({ source, path, identity: text, text, size: text.length, kind: "text" });
    }
    if (url.pathname === "/api/browse/read") {
      await beforeRead?.();
      const { source, path } = JSON.parse(String(init?.body));
      const contents = syntaxSource?.() ?? text;
      return Response.json({
        source,
        path,
        identity: contents,
        kind: "text",
        text: contents,
        size: contents.length,
        plain: !syntaxSource,
      });
    }
    if (url.pathname === "/api/browse/symbols") {
      const { source, path, identity, query } = JSON.parse(String(init?.body));
      return Response.json({
        source,
        path,
        identity,
        query,
        engine: "ctags",
        truncated: false,
        matches: [10, 80].map((line) => ({
          path: "main.ts",
          line,
          column: 14,
          name: `example${line}`,
          kind: "constant",
        })),
      });
    }
    if (url.pathname === "/api/browse/list") {
      const { source } = JSON.parse(String(init?.body));
      return Response.json({
        source,
        entries: [{ path: "main.ts", kind: "file" }],
        truncated: false,
      });
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  };
  const controller = createReviewController({ fetch: fetcher, events: false });
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
  const browse = createBrowseApi(fetcher, "fixture");
  const app = (
    <App
      controller={controller}
      browseApi={{ ...browse, write: onWrite ? browse.write : undefined }}
    />
  );
  root.render(
    syntaxSource ? (
      <WorkerPoolContextProvider
        highlighterOptions={{ theme: "github-dark", preferredHighlighter: "highlights" }}
        poolOptions={{ workerFactory: () => new PierreWorker(), poolSize: 1 }}
      >
        {app}
      </WorkerPoolContextProvider>
    ) : (
      app
    ),
  );
  await expect
    .poll(() => document.querySelector("[data-review-status]")?.getAttribute("data-review-status"))
    .toBe("ready");
  await page.getByRole("treeitem", { name: /main.ts/ }).dblClick();
  await expect
    .element(
      page.getByRole("textbox", {
        name: onWrite ? "Edit main.ts" : vim ? "File navigation" : "File content",
      }),
    )
    .toBeVisible();
  return controller;
}
function shortcut(key: string, shiftKey = false) {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key, metaKey: true, shiftKey, bubbles: true, cancelable: true }),
  );
}
function focusedKey(key: string) {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}
async function command(name: string) {
  shortcut("k");
  await page.getByRole("combobox", { name: "Search commands" }).fill(name);
  await page.getByRole("option", { name: new RegExp(`^${name} gg$`) }).click();
}

test("Vim focus owns question mark while the rest of the app keeps the command guide", async () => {
  await mountFile(true);
  const pane = page.getByRole("textbox", { name: "File navigation" }).element() as HTMLElement;
  pane.focus();
  focusedKey("?");
  await expect.element(page.getByRole("textbox", { name: "Search in file" })).toBeVisible();
  await expect
    .poll(() => document.activeElement)
    .toBe(page.getByRole("textbox", { name: "Search in file" }).element());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement).toBe(pane);
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true }),
  );
  await expect.element(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
});

test("Find works with Vim disabled and a palette command moves after the modal closes", async () => {
  await mountFile();
  shortcut("f");
  const search = page.getByRole("textbox", { name: "Search in file" });
  await expect.element(search).toBeVisible();
  await expect.poll(() => document.activeElement).toBe(search.element());
  await search.fill("example80");
  await userEvent.keyboard("{Enter}");
  const pane = page.getByRole("textbox", { name: "File content" });
  await expect.element(pane).toHaveAttribute("data-vim-line", "80");
  await command("Start of file");
  const vimPane = page.getByRole("textbox", { name: "File navigation" });
  await expect.element(vimPane).toHaveAttribute("data-vim-line", "1");
  await expect.poll(() => document.activeElement).toBe(vimPane.element());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(localStorage.getItem("med:vim")).toBe("on");
});

test("symbol palette previews in the current file and Escape restores cursor and scroll", async () => {
  await mountFile(true);
  const pane = page.getByRole("textbox", {
    name: "File navigation",
    exact: true,
    includeHidden: true,
  });
  (pane.element() as HTMLElement).focus();
  focusedKey("7");
  focusedKey("2");
  focusedKey("G");
  await expect.element(pane).toHaveAttribute("data-vim-line", "72");
  const scroller = [...pane.element().querySelectorAll("div")].find(
    (node) => getComputedStyle(node).overflowY === "auto",
  )!;
  await expect.poll(() => scroller.scrollTop).toBeGreaterThan(0);
  const scrollTop = scroller.scrollTop;
  shortcut("o", true);
  await expect.element(page.getByRole("option", { name: /example80/ })).toBeVisible();
  await expect.element(pane).toHaveAttribute("data-vim-line", "80");
  expect(document.querySelector('[aria-label="Symbol preview"]')).toBeNull();
  expect(document.querySelectorAll('[data-file-pane="main"]')).toHaveLength(1);
  expect(
    [...CSS.highlights.values()]
      .flatMap((highlight) => [...highlight])
      .some((range) => range.toString() === "example80"),
  ).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog", { name: "Find symbol" })).not.toBeInTheDocument();
  await expect.element(pane).toHaveAttribute("data-vim-line", "72");
  await expect.poll(() => scroller.scrollTop).toBe(scrollTop);
  await expect.poll(() => document.activeElement).toBe(pane.element());
  await userEvent.keyboard("''");
  await expect.element(pane).toHaveAttribute("data-vim-line", "1");
  await userEvent.keyboard("72G");
  shortcut("o", true);
  await expect
    .element(page.getByRole("option", { name: /example80/ }))
    .toHaveAttribute("aria-selected", "true");
  await userEvent.keyboard("{Enter}''");
  await expect.element(pane).toHaveAttribute("data-vim-line", "72");
});

test("opening files focuses Vim and a diff filename opens the full file", async () => {
  await mountFile(true);
  const pane = page.getByRole("textbox", {
    name: "File navigation",
    exact: true,
    includeHidden: true,
  });
  await expect.poll(() => document.activeElement).toBe(pane.element());
  await userEvent.keyboard("j");
  await expect.element(pane).toHaveAttribute("data-vim-line", "2");
  await page.getByRole("radio", { name: "Changes", exact: true }).click();
  await page.getByRole("link", { name: "main.ts", exact: true }).click();
  await expect.poll(() => document.activeElement).toBe(pane.element());
  await userEvent.keyboard("j");
  await expect.element(pane).toHaveAttribute("data-vim-line", "2");
  shortcut("o");
  const input = page.getByRole("combobox", { name: "Find file" });
  await input.fill("main");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.activeElement).toBe(pane.element());
  shortcut("o");
  await expect.element(input).toHaveValue("main");
  await expect.poll(() => (input.element() as HTMLInputElement).selectionEnd).toBe(4);
  await expect.poll(() => (input.element() as HTMLInputElement).selectionStart).toBe(0);
  await userEvent.keyboard("{ArrowRight}.ts");
  await expect.element(input).toHaveValue("main.ts");
  await userEvent.keyboard("{Escape}");
  shortcut("o");
  await expect.element(input).toBeVisible();
  await expect.poll(() => document.activeElement).toBe(input.element());
  await userEvent.keyboard("x");
  await expect.element(input).toHaveValue("x");
});

test("file symbols retain a selected query and Enter accepts without reloading the file", async () => {
  await mountFile(true);
  const pane = page.getByRole("textbox", {
    name: "File navigation",
    exact: true,
    includeHidden: true,
  });
  shortcut("o", true);
  const input = page.getByRole("combobox", { name: "Find symbol in file" });
  await input.fill("example80");
  await expect.element(pane).toHaveAttribute("data-vim-line", "80");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.activeElement).toBe(pane.element());
  await userEvent.keyboard("j");
  await expect.element(pane).toHaveAttribute("data-vim-line", "81");
  shortcut("o", true);
  await expect.element(input).toHaveValue("example80");
  await expect.poll(() => (input.element() as HTMLInputElement).selectionEnd).toBe(9);
  await expect.poll(() => (input.element() as HTMLInputElement).selectionStart).toBe(0);
  await userEvent.keyboard("missing");
  await expect.element(input).toHaveValue("missing");
  await userEvent.keyboard("{Escape}");
  await expect.element(pane).toHaveAttribute("data-vim-line", "81");
});

test("opening a file shows the selected path before the read completes", async () => {
  let complete = () => {};
  const pending = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const opened = mountFile(true, () => pending);
  const region = page.getByRole("region", { name: "Full file", exact: true });
  await expect.element(region).toHaveAttribute("aria-busy", "true");
  await expect.element(page.getByTitle("main.ts", { exact: true })).toBeVisible();
  expect(region.element().textContent).not.toContain("File preview");
  const status = page.getByText("NORMAL · Read-only navigation", { exact: true });
  const before = status.element().getBoundingClientRect().top;
  complete();
  await opened;
  await expect.element(region).toHaveAttribute("aria-busy", "false");
  // Quiet chrome has no status bar; the path's tooltip gives the file's size.
  await expect.element(page.getByTitle(/^main\.ts · [\d,]+ bytes$/)).toBeVisible();
  expect(Math.abs(status.element().getBoundingClientRect().top - before)).toBeLessThan(1);
  await expect.poll(() => document.activeElement?.getAttribute("data-file-pane")).toBe("main");
});

test("Go to line is available from the command palette and focuses its prompt", async () => {
  await mountFile();
  shortcut("k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("Go to line in file");
  await page.getByRole("option", { name: "Go to line in file :", exact: true }).click();
  const input = page.getByRole("textbox", { name: "Go to line", exact: true });
  await expect.element(input).toBeVisible();
  await expect.poll(() => document.activeElement).toBe(input.element());
  await input.fill("80");
  await userEvent.keyboard("{Enter}");
  const pane = page.getByRole("textbox", { name: "File navigation", exact: true });
  await expect.element(pane).toHaveAttribute("data-vim-line", "80");
  await expect.poll(() => document.activeElement).toBe(pane.element());
});

test("reopening a highlighted working file shows its current contents", async () => {
  let source = "export const original = 42;";
  await mountFile(false, undefined, () => source);
  const tokens = () =>
    Array.from(
      document.querySelector('[data-file-pane="main"]')?.querySelectorAll("diffs-container") ?? [],
    ).flatMap((node) =>
      Array.from(node.shadowRoot?.querySelectorAll("[data-line] span[style]") ?? []),
    );
  await expect
    .poll(() =>
      tokens()
        .map((token) => token.textContent)
        .join(""),
    )
    .toBe(source);
  await expect
    .poll(() => new Set(tokens().map((token) => getComputedStyle(token).color)).size)
    .toBeGreaterThan(2);
  await page.getByRole("radio", { name: "Changes", exact: true }).click();
  source = 'export const revised = "fresh";';
  // Files shows the file that showed last.
  await page.getByRole("radio", { name: "Files", exact: true }).click();
  await expect.element(page.getByRole("tab", { name: "main.ts", exact: true })).toBeVisible();
  await expect
    .poll(() =>
      tokens()
        .map((token) => token.textContent)
        .join(""),
    )
    .toBe(source);
  await expect
    .poll(() => new Set(tokens().map((token) => getComputedStyle(token).color)).size)
    .toBeGreaterThan(2);
});

test("Vim edits, undo, retained drafts, and :w use the production file API", async () => {
  let source = "const count = 1;\r\n";
  await mountFile(
    true,
    undefined,
    () => source,
    (text, identity) => {
      expect(identity).toBe(source);
      source = text;
    },
  );
  const editor = page.getByRole("textbox", { name: "Edit main.ts", exact: true });
  await expect.element(editor).toBeVisible();
  await userEvent.keyboard("wciwtotal{Escape}");
  await expect.element(editor).toHaveTextContent("const total = 1;");
  await expect
    .element(page.getByRole("img", { name: "Unsaved changes", exact: true }))
    .toBeVisible();
  await page.getByRole("radio", { name: "Changes", exact: true }).click();
  await page.getByRole("radio", { name: "Files", exact: true }).click();
  await expect.element(page.getByRole("tab", { name: /main.ts/ })).toBeVisible();
  await expect.element(editor).toHaveTextContent("const total = 1;");
  await userEvent.keyboard("u");
  await expect.element(editor).toHaveTextContent("const count = 1;");
  await expect.element(page.getByRole("img", { name: "Saved", exact: true })).toBeVisible();
  await userEvent.keyboard("{Control>}r{/Control}");
  await expect.element(editor).toHaveTextContent("const total = 1;");
  await userEvent.keyboard(":w{Enter}");
  await expect.poll(() => source).toBe("const total = 1;\r\n");
  await expect.element(page.getByRole("img", { name: "Saved", exact: true })).toBeVisible();
  await userEvent.keyboard(":q{Enter}");
  await expect.element(editor).not.toBeInTheDocument();
  await page.getByRole("treeitem", { name: /main.ts/ }).dblClick();
  await expect.element(editor).toHaveTextContent("const total = 1;");
});

test("a conflicting save keeps the draft until explicit discard", async () => {
  let source = "const count = 1;";
  await mountFile(
    false,
    undefined,
    () => source,
    (text, identity) => {
      if (identity !== source) throw new Error("conflict");
      source = text;
    },
  );
  const editor = page.getByRole("textbox", { name: "Edit main.ts", exact: true });
  await expect.element(editor).toBeVisible();
  await userEvent.keyboard("wciwdraft{Escape}");
  source = "const agent = 2;";
  await userEvent.keyboard(":w{Enter}");
  await expect
    .element(page.getByRole("region", { name: "Changes on disk" }).getByRole("status"))
    .toMatchTextContent(
      /^The file changed on disk after your draft started\. Your draft is kept\./,
    );
  await expect.element(editor).toHaveTextContent("const draft = 1;");
  expect(source).toBe("const agent = 2;");
  await userEvent.keyboard(":q{Enter}");
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect.element(editor).toHaveTextContent("const draft = 1;");
  await editor.click();
  await userEvent.keyboard(":q{Enter}");
  await page.getByRole("button", { name: "Discard draft", exact: true }).click();
  await expect.element(editor).not.toBeInTheDocument();
  await page.getByRole("treeitem", { name: /main.ts/ }).dblClick();
  await expect.element(editor).toHaveTextContent("const agent = 2;");
});

test("the editor says when another program changes its file", async () => {
  let source = "const count = 1;";
  const controller = await mountFile(
    false,
    undefined,
    () => source,
    (text, identity) => {
      if (identity !== source) throw new Error("conflict");
      source = text;
    },
  );
  const editor = page.getByRole("textbox", { name: "Edit main.ts", exact: true });
  const notice = page.getByRole("status").filter({ hasText: "The file changed on disk" });
  await expect.element(editor).toHaveTextContent("const count = 1;");
  // A saved draft: Refresh reads the new contents.
  source = "const agent = 2;";
  await controller.refresh();
  await expect.element(notice).toBeVisible();
  await expect.element(editor).toHaveTextContent("const count = 1;");
  await page.getByRole("button", { name: "Refresh contents", exact: true }).click();
  await expect.element(editor).toHaveTextContent("const agent = 2;");
  await expect.element(notice).not.toBeInTheDocument();
  // An unsaved draft stays, and the editor still says that the file changed.
  await editor.click();
  await userEvent.keyboard("0wciwdraft{Escape}");
  await expect.element(editor).toHaveTextContent("const draft = 2;");
  source = "const other = 3;";
  await controller.refresh();
  await expect.element(notice).toBeVisible();
  await expect.element(editor).toHaveTextContent("const draft = 2;");
});

test("a draft whose file changed on disk shows the change, then keeps your version or takes the file", async () => {
  let source = "const count = 1;";
  const controller = await mountFile(
    false,
    undefined,
    () => source,
    (text, identity) => {
      if (identity !== source) throw new Error("conflict");
      source = text;
    },
  );
  const editor = page.getByRole("textbox", { name: "Edit main.ts", exact: true });
  const changes = page.getByRole("region", { name: "Changes on disk" });
  await expect.element(editor).toBeVisible();
  await userEvent.keyboard("wciwdraft{Escape}");
  // An agent writes the file. The save stops, and the editor shows what the
  // agent changed, next to the draft.
  source = "const agent = 2;";
  await userEvent.keyboard(":w{Enter}");
  await expect.element(changes.getByText("const agent = 2;")).toBeInTheDocument();
  await expect.element(changes.getByText("const count = 1;")).toBeInTheDocument();
  await expect.element(editor).toHaveTextContent("const draft = 1;");
  expect(source).toBe("const agent = 2;");
  // Keep my version saves the draft over the agent's text.
  await page.getByRole("button", { name: "Keep my version", exact: true }).click();
  await expect.element(page.getByRole("img", { name: "Saved", exact: true })).toBeVisible();
  expect(source).toBe("const draft = 1;");
  await expect.element(changes).not.toBeInTheDocument();

  // Another draft, and the agent writes again; a watch event finds it.
  await editor.click();
  await userEvent.keyboard("0wciwmine{Escape}");
  await expect.element(editor).toHaveTextContent("const mine = 1;");
  source = "const other = 3;";
  await controller.refresh();
  await expect.element(changes.getByText("const other = 3;")).toBeInTheDocument();
  // Use the file on disk drops the draft and shows the agent's text.
  await page.getByRole("button", { name: "Use the file on disk", exact: true }).click();
  await expect.element(editor).toHaveTextContent("const other = 3;");
  await expect.element(page.getByRole("img", { name: "Saved", exact: true })).toBeVisible();
  await expect.element(changes).not.toBeInTheDocument();
  expect(source).toBe("const other = 3;");
});

test("a change on disk while a save is on its way still shows after the save", async () => {
  let source = "const count = 1;";
  let reads = 0;
  const controller = await mountFile(
    false,
    async () => {
      reads++;
    },
    () => source,
    (text, identity) => {
      if (identity !== source) throw new Error("conflict");
      source = text;
    },
    async () => {
      // After the host's rename and before its answer: another program
      // writes, and Med reads the file for the watch event.
      source = "const agent = 2;";
      const before = reads;
      void controller.refresh();
      await expect.poll(() => reads).toBeGreaterThan(before);
      await new Promise((resolve) => setTimeout(resolve, 100));
    },
  );
  const editor = page.getByRole("textbox", { name: "Edit main.ts", exact: true });
  await expect.element(editor).toBeVisible();
  await userEvent.keyboard("wciwdraft{Escape}");
  await userEvent.keyboard(":w{Enter}");
  await expect.element(page.getByRole("img", { name: "Saved", exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("status").filter({ hasText: "The file changed on disk" }))
    .toBeVisible();
  expect(source).toBe("const agent = 2;");
});

test("files start in Normal mode and a clean reopen uses fresh contents", async () => {
  let source = "const count = 1;";
  await mountFile(
    true,
    undefined,
    () => source,
    () => {},
  );
  await userEvent.keyboard("wi");
  const editor = page.getByRole("textbox", { name: "Edit main.ts", exact: true });
  await expect.element(editor).toBeVisible();
  await userEvent.keyboard("fresh{Escape}");
  await expect.element(editor).toHaveTextContent("const freshcount = 1;");
  await userEvent.keyboard("u");
  await expect.element(editor).toHaveTextContent("const count = 1;");
  await page.getByRole("radio", { name: "Changes", exact: true }).click();
  source = "const external = 2;";
  await page.getByRole("radio", { name: "Files", exact: true }).click();
  await expect.element(page.getByRole("tab", { name: "main.ts", exact: true })).toBeVisible();
  await expect.element(editor).toHaveTextContent(source);
});

test("the writable file's Find bar and Vim operators use the same accepted query", async () => {
  const line = "alpha old new one new two New three";
  await mountFile(
    true,
    undefined,
    () => line,
    () => {},
  );
  const editor = page.getByRole("textbox", { name: "Edit main.ts", exact: true });
  const bar = page.getByRole("textbox", { name: "Find in file", exact: true });
  const source = () => editor.element().textContent;
  // Save an operator search, then accept a newer bar query. The next
  // operator must not silently use the earlier search.
  await userEvent.keyboard("gg0d/old{Enter}");
  await expect.poll(source).toBe("old new one new two New three");
  await userEvent.keyboard("ugg0/");
  await expect.element(bar).toBeVisible();
  await bar.fill("New");
  const matchCase = page.getByRole("button", { name: "Match case", exact: true });
  await expect.element(matchCase).toHaveAttribute("aria-pressed", "true");
  await bar.fill("new");
  await expect.element(matchCase).toHaveAttribute("aria-pressed", "false");
  await userEvent.keyboard("{Enter}");
  await expect.element(bar).not.toBeInTheDocument();
  await userEvent.keyboard("gg0dn");
  await expect.poll(source).toBe("new one new two New three");
  await userEvent.keyboard("ugg0?old{Escape}");
  await expect.element(bar).not.toBeInTheDocument();
  await userEvent.keyboard("dn");
  await expect.poll(source).toBe("new one new two New three");
  await userEvent.keyboard("u");
  await expect.poll(source).toBe(line);
  await userEvent.keyboard("gg0c/new{Enter}");
  await new Promise((resolve) => setTimeout(resolve, 600));
  await userEvent.keyboard("X{Escape}");
  await expect.poll(source).toBe("Xnew one new two New three");
  await userEvent.keyboard("u");
  await expect.poll(source).toBe(line);
});

test("Find keeps going past the displayed match count", async () => {
  let text = "hit ".repeat(1200) + "finish";
  await mountFile(
    true,
    undefined,
    () => text,
    (next) => {
      text = next;
    },
  );
  await userEvent.keyboard("gg0/finish{Enter}?hit{Enter}D:w{Enter}");
  await expect.poll(() => text.length).toBe("hit ".repeat(1199).length);
  expect(text).toBe("hit ".repeat(1199));
});

test("Find and counted Vim deletes agree on Unicode words and normalized literals", async () => {
  const line = "start αfoo end foo then foo cafe\u0301 next café";
  await mountFile(
    true,
    undefined,
    () => line,
    () => {},
  );
  const bar = page.getByRole("textbox", { name: "Find in file", exact: true });
  const whole = page.getByRole("button", { name: "Whole word", exact: true });
  const source = () => page.getByRole("textbox", { name: "Edit main.ts" }).element().textContent;
  await userEvent.keyboard("gg0/");
  await bar.fill("foo");
  await whole.click();
  await userEvent.keyboard("{Enter}gg0dn");
  await expect.poll(source).toBe("foo then foo cafe\u0301 next café");
  await userEvent.keyboard("ugg02dn");
  await expect.poll(source).toBe("foo cafe\u0301 next café");
  await userEvent.keyboard("ugg0/");
  await whole.click();
  await bar.fill("café");
  await userEvent.keyboard("{Enter}gg0dn");
  await expect.poll(source).toBe("cafe\u0301 next café");
  await userEvent.keyboard("ugg0dN");
  await expect.poll(source).toBe("café");
});

test("Vim gn and gN include the match under the cursor without changing ordinary N", async () => {
  const line = "start foo A foo B foo C";
  await mountFile(
    true,
    undefined,
    () => line,
    () => {},
  );
  const source = () => page.getByRole("textbox", { name: "Edit main.ts" }).element().textContent;
  const first = "start  A foo B foo C";
  const middle = "start foo A  B foo C";
  const last = "start foo A foo B  C";
  // Neovim includes the containing match in either direction, even when
  // there is no previous or following result to probe before selecting it.
  for (const [motion, expected] of [
    ["nldgn", middle],
    ["nldgN", middle],
    ["nlgngnd", "start foo A  C"],
    ["nlgNgNd", "start  B foo C"],
    ["ldgn", first],
    ["nnldgN", last],
    ["nndgN", last],
    ["nl2dgn", last],
    ["nl2dgN", first],
    ["gg0dgN", last],
    ["$dgn", first],
    ["nldN", "start foo A oo B foo C"],
  ] as const) {
    await userEvent.keyboard("gg0/foo{Enter}" + motion);
    await expect.poll(source, { message: motion }).toBe(expected);
    await userEvent.keyboard("u");
    await expect.poll(source).toBe(line);
  }
});

test("Unicode property patterns work in Find, Vim repeat and operator prompts", async () => {
  const line = "prefix αβ tail δ";
  await mountFile(
    true,
    undefined,
    () => line,
    () => {},
  );
  const bar = page.getByRole("textbox", { name: "Find in file", exact: true });
  const source = () => page.getByRole("textbox", { name: "Edit main.ts" }).element().textContent;
  const pattern = "\\p{Script=Greek}+";
  await userEvent.keyboard("gg0/");
  await page.getByRole("button", { name: "Regular expression", exact: true }).click();
  await bar.fill(pattern);
  await userEvent.keyboard("{Enter}gg0dn");
  await expect.poll(source).toBe("αβ tail δ");
  await userEvent.keyboard("ugg0d/");
  await page.getByRole("textbox", { name: "Search forward" }).fill(pattern);
  await userEvent.keyboard("{Enter}");
  await expect.poll(source).toBe("αβ tail δ");
});

test("Cmd-F cancels an operator prompt and remembers a selection without retyping", async () => {
  const line = "start new middle new old";
  await mountFile(
    true,
    undefined,
    () => line,
    () => {},
  );
  const bar = page.getByRole("textbox", { name: "Find in file", exact: true });
  const editor = page.getByRole("textbox", { name: "Edit main.ts", exact: true });
  const source = () => editor.element().textContent;
  await userEvent.keyboard("gg0/old{Enter}gg0d/new");
  const prompt = page.getByRole("textbox", { name: "Search forward" });
  await expect.element(prompt).toHaveFocus();
  shortcut("f");
  await expect.element(bar).toHaveFocus();
  await expect.element(prompt).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}w");
  await expect.poll(source).toBe(line);
  await userEvent.keyboard("gg0wviw");
  shortcut("f");
  await expect.element(bar).toHaveValue("new");
  await userEvent.keyboard("{Enter}{Escape}gg0dn");
  await expect.poll(source).toBe("new middle new old");
  await userEvent.keyboard("ugg0");
  shortcut("f");
  await bar.fill("middle");
  await editor.click();
  await userEvent.keyboard("gg0dn");
  await expect.poll(source).toBe("middle new old");
});

test("independent insert sessions have separate undo groups before a delayed change", async () => {
  const line = "alpha beta";
  await mountFile(
    true,
    undefined,
    () => line,
    () => {},
  );
  const source = () => page.getByRole("textbox", { name: "Edit main.ts" }).element().textContent;
  await userEvent.keyboard("gg0iX{Escape}A!{Escape}u");
  await expect.poll(source).toBe("Xalpha beta");
  await userEvent.keyboard("gg0c/beta{Enter}");
  await new Promise((resolve) => setTimeout(resolve, 600));
  await userEvent.keyboard("Y{Escape}");
  await expect.poll(source).toBe("Ybeta");
  await userEvent.keyboard("u");
  await expect.poll(source).toBe("Xalpha beta");
  await userEvent.keyboard("u");
  await expect.poll(source).toBe(line);
});

test("visual replacement preserves CRLF separators on save and undo", async () => {
  const original = "ab\r\ncd\r\nef\r\n";
  let source = original;
  await mountFile(
    true,
    undefined,
    () => source,
    (text) => {
      source = text;
    },
  );
  await userEvent.keyboard("gg0VjrX:w{Enter}");
  await expect.poll(() => source).toBe("XX\r\nXX\r\nef\r\n");
  await userEvent.keyboard("u:w{Enter}");
  await expect.poll(() => source).toBe(original);
});
