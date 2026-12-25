import { afterEach, expect, test } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BranchStrip, BranchSwitch, useBranchTabs } from "../../src/web/components/BranchTabs";
import { BranchPicker } from "../../src/web/components/BranchPicker";
import { AppTooltip } from "../../src/web/components/ToolButton";
import type { RegisteredRepository } from "../../src/shared/protocol";
import { initializeTheme } from "../../src/web/themes";

let root: Root | undefined;
let mount: HTMLDivElement | undefined;
afterEach(() => {
  root?.unmount();
  mount?.remove();
  root = undefined;
  mount = undefined;
});
function repository(id: string, path: string, name = id): RegisteredRepository {
  return {
    id,
    name,
    path,
    branches: [
      { name: "main", head: "a".repeat(40), current: true, worktreePath: path },
      { name: "release", head: "b".repeat(40), current: false },
    ],
    worktrees: [
      { path, head: "a".repeat(40), branch: "main" },
      { path: `${path}-detached`, head: "c".repeat(40), branch: "Detached HEAD" },
    ],
  };
}
async function setup(
  initial = [repository("frontend", "/repos/frontend"), repository("backend", "/repos/backend")],
  { repositoriesFirst = false } = {},
) {
  const selections: string[] = [];
  function Harness() {
    const [repositories, setRepositories] = useState(initial);
    const [activeRepositoryId, setActiveRepository] = useState(initial[0]!.id);
    const [activeBranch, setActiveBranch] = useState<string | null>("main");
    const [repo, setRepo] = useState(initial[0]!.path);
    const [pickerOpen, setPickerOpen] = useState(false);
    // The same parts App places: the strip, the switcher, and the picker.
    const model = useBranchTabs({
      repositories,
      activeRepositoryId,
      activeBranch,
      repo,
      error: null,
      onBranch: (branch, id) => {
        selections.push(`${id}:${branch}`);
        setActiveRepository(id);
        setActiveBranch(branch);
        setRepo(repositories.find((entry) => entry.id === id)!.path);
      },
      onWorktree: (path, id) => {
        selections.push(`${id}:${path}`);
        setActiveRepository(id);
        setActiveBranch(null);
        setRepo(path);
      },
    });
    return (
      <>
        <AppTooltip />
        <BranchStrip model={model} />
        <BranchSwitch model={model} onOpen={() => setPickerOpen(true)} />
        <BranchPicker
          repositories={repositories}
          entries={model.entries}
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          onSelect={model.open}
          current={model.active}
          repositoriesFirst={repositoriesFirst}
          onRefresh={async () => {}}
          onAddRepository={async (path) => {
            if (path === "/missing") throw new Error("Repository does not exist.");
            setRepositories((current) => [...current, repository(path.split("/").at(-1)!, path)]);
          }}
          onRemoveRepository={async (id) => {
            setRepositories((current) => current.filter((entry) => entry.id !== id));
          }}
        />
      </>
    );
  }
  initializeTheme();
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
  root.render(<Harness />);
  await expect
    .element(page.getByRole("button", { name: "Open branch", exact: true }))
    .toBeVisible();
  return { selections };
}

test("groups identical branches by repository and focuses existing cross-repository tabs", async () => {
  const { selections } = await setup();
  // One open branch needs no strip; the switcher names it.
  await expect
    .element(page.getByRole("button", { name: "Open branch", exact: true }))
    .toHaveTextContent("frontend/main");
  expect(document.querySelectorAll('[role="tab"]')).toHaveLength(0);
  await expect
    .element(page.getByRole("tab", { name: "backend / main", exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await expect.element(page.getByRole("group", { name: "frontend", exact: true })).toBeVisible();
  await expect.element(page.getByRole("group", { name: "backend", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Search branches" }).fill("backend main");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("tab", { name: "backend / main", exact: true }))
    .toHaveAttribute("aria-selected", "true");
  expect(selections.at(-1)).toBe("backend:main");
  await page.getByRole("tab", { name: "frontend / main", exact: true }).click();
  expect(selections.at(-1)).toBe("frontend:main");
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await page.getByRole("combobox", { name: "Search branches" }).fill("backend main");
  await userEvent.keyboard("{Enter}");
  expect(document.querySelectorAll('[role="tab"][aria-selected="true"]').length).toBe(1);
  expect(
    [...document.querySelectorAll('[role="tab"]')].filter(
      (node) => node.getAttribute("aria-label") === "backend / main",
    ),
  ).toHaveLength(1);
  await page.getByRole("button", { name: "Close backend / main", exact: true }).click();
  await expect
    .element(page.getByRole("tablist", { name: "Branches and worktrees" }))
    .not.toBeInTheDocument();
  expect(selections.at(-1)).toBe("frontend:main");
});

test("qualifies matching repo names and opens detached worktrees", async () => {
  const { selections } = await setup([
    repository("one", "/work/one/project", "project"),
    repository("two", "/work/two/project", "project"),
  ]);
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await expect.element(page.getByRole("group", { name: "one/project", exact: true })).toBeVisible();
  await expect.element(page.getByRole("group", { name: "two/project", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Search branches" }).fill("two/project detached");
  await userEvent.keyboard("{Enter}");
  expect(selections.at(-1)).toBe("two:/work/two/project-detached");
  await expect
    .element(page.getByRole("tab", { name: "two/project / Detached · ccccccc", exact: true }))
    .toHaveAttribute("aria-selected", "true");
});

test("shows and matches worktrees by repository-relative location but opens the absolute path", async () => {
  const home = "/Users/alice";
  const root = `${home}/workbench`;
  const keen = `${root}/.claude/worktrees/keen`;
  const { selections } = await setup([
    {
      id: "workbench",
      name: "workbench",
      path: root,
      branches: [{ name: "main", head: "a".repeat(40), current: true, worktreePath: root }],
      worktrees: [
        { path: root, head: "a".repeat(40), branch: "main" },
        { path: keen, head: "c".repeat(40), branch: "Detached HEAD" },
      ],
    },
  ]);
  // Text, tooltips, and accessible names all reach screenshots or screen readers.
  const shown = () =>
    [
      document.body.textContent,
      ...[...document.querySelectorAll("[title], [aria-label]")].flatMap((node) => [
        node.getAttribute("title"),
        node.getAttribute("aria-label"),
      ]),
    ].join("\n");
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  // The header's ⋯ menu manages the repositories.
  await page.getByRole("button", { name: "Manage repositories", exact: true }).click();
  await expect
    .element(page.getByRole("menuitem", { name: "Remove workbench", exact: true }))
    .toBeVisible();
  expect(shown()).not.toContain(home);
  await userEvent.keyboard("{Escape}");
  await expect
    .element(page.getByRole("menuitem", { name: "Remove workbench", exact: true }))
    .not.toBeInTheDocument();
  // The branch on screen says so; a branch's worktree needs no more.
  await expect
    .element(page.getByRole("option", { name: "main Current", exact: true }))
    .toBeVisible();
  expect(shown()).not.toContain(home);
  const search = page.getByRole("combobox", { name: "Search branches" });
  await search.fill("alice");
  await expect
    .element(page.getByText("No branches or worktrees match “alice”", { exact: true }))
    .toBeVisible();
  await search.fill("worktrees/keen");
  await expect
    .element(
      page.getByRole("option", {
        name: "Detached · ccccccc workbench · .claude/worktrees/keen",
        exact: true,
      }),
    )
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  expect(selections.at(-1)).toBe(`workbench:${keen}`);
  const tab = page.getByRole("tab", { name: "Detached · ccccccc", exact: true });
  await expect.element(tab).toHaveAttribute("aria-selected", "true");
  await tab.hover();
  await expect
    .poll(() => document.querySelector('[role="tooltip"]')?.textContent)
    .toContain("Worktree: workbench · .claude/worktrees/keen");
  expect(shown()).not.toContain(home);
});

test("adds repositories, reports failures, removes their tabs, and keeps committed-only sources explicit", async () => {
  await setup();
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await expect
    .element(page.getByRole("option", { name: "release committed · bbbbbbb" }).first())
    .toBeVisible();
  // Add repository… is the list's last row.
  await page.getByRole("option", { name: "Add repository…" }).click();
  await page.getByRole("textbox", { name: "Repository path" }).fill("/missing");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("Repository does not exist.");
  await page.getByRole("textbox", { name: "Repository path" }).fill("/repos/shared");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect.element(page.getByRole("group", { name: "shared", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Search branches" }).fill("shared main");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("tab", { name: "shared / main", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await page.getByRole("button", { name: "Manage repositories", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove shared", exact: true }).click();
  await expect
    .element(page.getByRole("tab", { name: "shared / main", exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByRole("group", { name: "shared", exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Manage repositories", exact: true }).click();
  await expect
    .element(page.getByRole("menuitem", { name: "Remove frontend", exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole("menuitem", { name: "Remove shared", exact: true }))
    .not.toBeInTheDocument();
});

test("Add repository… ends the list: ↓ reaches it and Enter asks for a path, as the ⋯ menu's item does", async () => {
  await setup([repository("frontend", "/repos/frontend")]);
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search branches" });
  await expect.element(search).toHaveFocus();
  // main, its detached worktree, and release, then Add repository….
  expect(
    document.querySelectorAll('[aria-label="Branches and worktrees"] [role="option"]'),
  ).toHaveLength(4);
  const add = page.getByRole("option", { name: "Add repository…" });
  for (let step = 0; step < 3; step++) await userEvent.keyboard("{ArrowDown}");
  await expect.element(add).toHaveAttribute("aria-selected", "true");
  await expect.element(search).toHaveAttribute("aria-activedescendant", add.element().id);
  // The pointer moves the same selection: one highlighted row.
  const release = page.getByRole("option", { name: /^release/ });
  await release.hover();
  await expect.element(release).toHaveAttribute("aria-selected", "true");
  await expect.element(add).toHaveAttribute("aria-selected", "false");
  // ↓ stops at the last row.
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
  await expect.element(add).toHaveAttribute("aria-selected", "true");
  await userEvent.keyboard("{Enter}");
  const path = page.getByRole("textbox", { name: "Repository path" });
  await expect.element(path).toHaveFocus();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(search).toHaveFocus();
  // The header's ⋯ menu has Add repository… too, and leaves the focus in the field.
  await page.getByRole("button", { name: "Manage repositories", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add repository…" }).click();
  await expect.element(path).toHaveFocus();
  await page.getByRole("button", { name: "Manage repositories", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add repository…" }).click();
  await expect.element(path).toHaveFocus();
});

test("shows a limit instead of silently closing tabs and frees capacity when a tab closes", async () => {
  const many = repository("frontend", "/repos/frontend");
  many.branches = Array.from({ length: 34 }, (_, index) => ({
    name: index ? `branch-${index}` : "main",
    head: "a".repeat(40),
    current: !index,
    worktreePath: `/repos/tree-${index}`,
  }));
  many.worktrees = [];
  await setup([many]);
  for (let index = 1; index <= 31; index++) {
    await page.getByRole("button", { name: "Open branch", exact: true }).click();
    await page.getByRole("combobox", { name: "Search branches" }).fill(`branch-${index}`);
    await userEvent.keyboard("{Enter}");
  }
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await page.getByRole("combobox", { name: "Search branches" }).fill("branch-32");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("You have 32 branch tabs open. Close a tab before opening another.");
  expect(document.querySelectorAll('[role="tab"]').length).toBe(32);
  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: "Close main", exact: true }).click();
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("tab", { name: "branch-32", exact: true })).toBeVisible();
});

test("bounds the result list while searching every branch", async () => {
  const many = repository("frontend", "/repos/frontend");
  many.branches = Array.from({ length: 250 }, (_, index) => ({
    name: index ? `branch-${index}` : "main",
    head: "a".repeat(40),
    current: !index,
  }));
  many.worktrees = [];
  await setup([many]);
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Showing the first 200 of 250 matches. Refine your search.");
  expect(document.querySelectorAll('[role="group"] [role="option"]').length).toBe(200);
  await page.getByRole("combobox", { name: "Search branches" }).fill("branch-249");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("tab", { name: "branch-249", exact: true }))
    .toHaveAttribute("aria-selected", "true");
});

test("removes the final repository and starts with fresh branch tabs when it is added again", async () => {
  await setup([repository("frontend", "/repos/frontend")]);
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await page.getByRole("combobox", { name: "Search branches" }).fill("release");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("tab", { name: "release", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await page.getByRole("button", { name: "Manage repositories", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove frontend", exact: true }).click();
  await expect.poll(() => document.querySelectorAll('[role="tab"]').length).toBe(0);
  // With nothing to list, Add repository… is the selected row.
  await expect
    .element(page.getByRole("option", { name: "Add repository…" }))
    .toHaveAttribute("aria-selected", "true");
  await page.getByRole("option", { name: "Add repository…" }).click();
  await page.getByRole("textbox", { name: "Repository path" }).fill("/repos/frontend");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect.element(page.getByRole("group", { name: "frontend", exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect
    .element(page.getByRole("button", { name: "Open branch", exact: true }))
    .toHaveTextContent("frontend/release");
  expect(document.querySelectorAll('[role="tab"]')).toHaveLength(0);
});

test("⌘⌥O's picker ranks repositories as zoxide does, and Tab searches one's branches", async () => {
  localStorage.setItem(
    "med:repository-opens",
    JSON.stringify({ backend: { count: 3, last: Date.now() - 60_000 } }),
  );
  const { selections } = await setup(
    [
      repository("frontend", "/repos/frontend"),
      repository("backend", "/repos/backend"),
      repository("api-a", "/team-a/api", "api"),
      repository("api-b", "/team-b/api", "api"),
    ],
    { repositoriesFirst: true },
  );
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await expect.element(page.getByRole("dialog", { name: "Open repository" })).toBeVisible();
  const search = page.getByRole("combobox", { name: "Search repositories" });
  await expect.element(search).toHaveFocus();
  // A row's text as a screen reader has it: the selected row's actions are
  // for the eye only.
  const rows = (name: string) =>
    [
      ...document.querySelectorAll(
        `[role="listbox"][aria-label="${name}"] [role="option"]:not([data-add-repository])`,
      ),
    ].map((option) => {
      const copy = option.cloneNode(true) as Element;
      for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      return `${copy.textContent}${option.getAttribute("aria-selected") === "true" ? " ✓" : ""}`;
    });
  // The one opened lately first, then the host's order. A row is the name and
  // its branch; the folder shows only where two names are the same.
  expect(rows("Repositories")).toEqual([
    "backendmain ✓",
    "frontendmain",
    "team-a/apimain",
    "team-b/apimain",
  ]);
  // Add repository… is the last row, after the repositories.
  expect(
    [...document.querySelectorAll('[aria-label="Repositories"] [role="option"]')].at(-1)
      ?.textContent,
  ).toBe("Add repository…");
  // One word of the name is enough.
  await userEvent.keyboard("front");
  expect(rows("Repositories")).toEqual(["frontendmain ✓"]);
  // Tab moves the repository into the box and searches its branches, its
  // worktrees first.
  await userEvent.keyboard("{Tab}");
  const branches = page.getByRole("combobox", { name: "Search branches" });
  await expect.element(branches).toHaveValue("");
  await expect.element(branches).toHaveFocus();
  expect(
    rows("Branches and worktrees").map((row) => row.split(/frontend|Current|committed/)[0]),
  ).toEqual(["main", "Detached · ccccccc", "release"]);
  // ⇧Tab goes back, to the same repository.
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await expect.element(search).toHaveValue("");
  expect(rows("Repositories")[1]).toBe("frontendmain ✓");
  await userEvent.keyboard("{Tab}rel{Enter}");
  expect(selections.at(-1)).toBe("frontend:release");
  // Each open counts toward the ranking.
  expect(JSON.parse(localStorage.getItem("med:repository-opens")!).frontend.count).toBe(1);
  // Enter on a repository opens its own checkout.
  await page.getByRole("button", { name: "Open branch", exact: true }).click();
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("backend{Enter}");
  expect(selections.at(-1)).toBe("backend:main");
  localStorage.removeItem("med:repository-opens");
});
