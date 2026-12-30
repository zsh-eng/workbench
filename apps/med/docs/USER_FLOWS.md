# Med's user flows

The everyday paths through Med, each in a few steps. [Using Med](USAGE.md)
defines the words (thread, session, hand-off, review), and the pages under
`usage/` have the details.

- [An agent changes code, and you review it](#an-agent-changes-code-and-you-review-it)
- [Ask the agent for changes](#ask-the-agent-for-changes)
- [One session, several reviews](#one-session-several-reviews)
- [Ask about the code](#ask-about-the-code)
- [Review a pull request](#review-a-pull-request)
- [Look up a file or a note](#look-up-a-file-or-a-note)
- [Browse a repository](#browse-a-repository)
- [How agents use Med](#how-agents-use-med)

## An agent changes code, and you review it

1. Open **New** (`⌥N` outside text fields, `⌘N` in the installed app).
   Write your task and choose a repository, agent, and checkout. If you need
   another thread first, open it. Come back through **Drafts**. Press
   `⌘↵` when you want to start the agent.
2. The agent works, then runs `med review create`. The hand-off is a card in
   the conversation, and the review opens beside the session.
3. Open **Review** (`⌥1`) for the guide or **Changes** (`⌥2`) for the
   working diff. Expand the panel with `⌘E`. You can reply while reading
   an earlier message and use **Jump to latest** when you are ready.

![The session beside its review, with the hand-off card and a comment waiting to send](screenshots/flows/handoff.webp)

```mermaid
flowchart LR
  A["New thread: where to work, and the task"] --> B["The agent works"]
  B --> C["med review create"]
  C --> D["A card in the thread;<br/>the review beside it"]
  D --> E{"Good?"}
  E -- "Yes" --> F["Commit and push,<br/>or ask for a pull request"]
  E -- "No" --> G["Comment on lines"]
  G --> B
```

## Ask the agent for changes

1. In Review or Changes, drag the gutter's **+** across lines, or select line
   numbers and press `c`. Write the comment.
2. Comments wait above the message box as one line, **Send N comments**.
   Send them with a message, or alone.
3. The agent answers a comment in its thread with `med reply <id>`, and hands
   off again with the same key. The thread opens on **New since you looked**.

![The agent's answer under your comment, in its thread](screenshots/flows/reply.webp)

Med sends only to a session that it runs. For a session that another app
runs, **Copy comments** puts them on the clipboard as Markdown to paste there,
or **Fork in Med** forks the session into Med.

## One session, several reviews

A thread is an agent session, wherever it works. When a task grows into
several pull requests, or the agent moves to another branch or repository,
it stays one thread: each review that it hands off is listed in it.

```mermaid
flowchart LR
  S["Session (one sidebar row)"] --> R1["Review: the data model<br/>(key feat/model, PR #41)"]
  S --> R2["Review: the API<br/>(key feat/api, PR #42)"]
  S --> C["Changes: the branch<br/>that the thread shows"]
```

1. The agent hands off each part with its own `--key`, such as its branch.
   Each key is a review of the thread; the same key again is that review's
   next version.
2. The session rail's **Reviews** lists them, newest first, and opens one.
   Comments belong to the review and the version that you wrote them on.
3. **Changes** are the place of the review on screen. They do not follow the
   agent: when it moves to another branch, worktree, or repository, the row
   and the rail's **Agent** section show where it works now, and the thread
   shows what it showed. `⌘⇧G`, or the rail's **Thread** rows, shows another
   branch or worktree inside the thread.
4. When a part is ready, ask for its pull request. The agent opens it and
   links it with `med review update --pr <url>`; the band then shows the
   pull request's title and state, and the rail's **Pull requests** lists
   it. **Add a pull request…** in `⌘K` adds one by its link.

## Ask about the code

- **In the thread.** Type the question in the message box. The agent answers
  in the conversation, and its file references are links with the file's
  icon.
- **On lines.** Select line numbers in Review, Changes, or a guide segment,
  press `c`, and write the question as a comment (`gc` in a file). The agent
  answers in the comment's thread and changes nothing for a question; a
  request, it carries out.

```mermaid
flowchart LR
  S["Select lines"] --> C{"c: Comment"}
  C --> T["The thread gets it,<br/>with the lines"]
  T --> Q["A question:<br/>an answer in its thread"]
  T --> R["A request:<br/>the change, then resolved"]
```

## Review a pull request

1. Paste the pull request's link into **New workspace** (`⌘K`). Choose
   **Open pull request #333**, or **Open and review with** an agent. From a
   terminal: `med pr checkout 333`.
2. Med makes a worktree for it in its state folder, so your checkout does not
   change, and saves a review from the merge base to the head.
3. The **Pull request** page shows it as GitHub has it: state, checks with
   failures first, reviewers, and the conversation. Code threads show on
   their lines. What you write goes into your pending review on GitHub, which
   nobody sees until you submit it there.
4. A new push adds a version. When you are done, right-click the workspace
   and choose **Close and remove worktree**.

[Pull requests](usage/pull-requests.md) has the details.

## Look up a file or a note

1. From the thread or **New**, use `⌘⇧K` or `⌘O` and type a name. A note
   in a registered vault appears with the vault's name. For a line, type
   a path such as `src/tides.ts:17`. Use `⌘⇧F` for a phrase in the code.
2. Press Enter to read. `⌘⇧O` opens symbols in source code. Move the
   selection to preview a definition. Escape returns to your line and
   Enter stays at the declaration.
3. Use `⌥R` to resume a file search, or Back to return to the draft.
   For a Mermaid diagram, choose **Full screen** and then **Copy** →
   **Copy as image**. Escape dismisses one layer at a time.

### File tabs in Classic

- Each file opens in a tab of its own, with its language icon, and stays
  until you close it. The gutter marks lines that changed; `⌥B` shows blame.
- Right-click a file in a tree or a tab for **Open on GitHub**, **Open in
  Sourcegraph** (set its address in Settings › Open in), **Reveal in Finder**,
  and the paths.
- A vault of Markdown notes opens on its files, with backlinks and wiki
  links; a note reads rendered, and **Edit source** (`⌘⇧V`) opens it to
  edit.

| A file that the agent named                                   | A note in a vault                                          |
| ------------------------------------------------------------- | ---------------------------------------------------------- |
| ![A file tab beside the session](screenshots/flows/file.webp) | ![A note with its backlinks](screenshots/flows/notes.webp) |

## Browse a repository

In Classic, use the workspace commands below.

1. **Open a repository** (`⌘⌥O`) ranks your repositories by how often and how
   recently you opened them. `↵` opens the repository's own checkout; `Tab`
   searches its branches and worktrees first.
2. It opens on **Changes**: what the checkout's branch changed. The menu at
   the top of the files picks branch, working, staged, or unstaged changes;
   **Base branch…** picks the base, and **Compare revisions…** in **⋯** picks
   a range of commits.
3. **Files** (`⌥4`), or **Show files sidebar** in `⌘K`, walks the whole tree;
   any file opens in a tab of that page, as above.
4. In a review whose range has two or more commits, the rail's **All files**
   lists them; each opens alone, with its message, and **Whole range** goes
   back.

![The review alone: its header is one row in the title band, with the totals](screenshots/flows/changes.webp)

## How agents use Med

An agent learns Med from its skill (`med skills install`, then `med skills
update` after each release) and from `med docs agents`.

```mermaid
sequenceDiagram
  actor You
  participant Agent
  participant Med
  You->>Agent: A task (in a Med thread, or anywhere)
  Agent->>Agent: Edits, tests, commits
  Agent->>Med: med review create --key feat/filters --guide -
  Med-->>You: A card in the thread, and the review
  You->>Med: Comments on lines, then Send
  Med->>Agent: One message: each comment with its ID, file, and lines
  Agent->>Med: med reply 6f1c9e (answers in the comment's thread)
  Agent->>Med: med review create (the same key: the next version)
```

- **One review per task.** The same `--key`, usually the branch, adds a
  version to the same thread. The agent picks the comparison: `--working`,
  `--base <commit> --head HEAD`, `--base main --head HEAD --merge-base`, or
  `--manifest` for several repositories.
- **A guide when the change has parts.** The guide is JSON: a summary, then
  segments of files, each with why, and comments where they save time. A
  small change is just the diff.
- **The link ends the turn.** `med review create` prints a link; in the
  thread it shows as the review's card.
- **Comments come back as the next turn.** In a thread that Med runs, they
  arrive as a message; the agent answers each with `med reply <id>` and hands
  off again.
- **Pull requests when asked.** Asked for a pull request, the agent fills
  the template that `med pr template` prints, opens it with `gh pr create`,
  and links it with `med review update --pr <url>`.
- **Threads.** `med thread list | open | close`, `med thread pr` to add a
  pull request to a thread, and `find` / `adopt` to bring an earlier session
  into Med.
- **The thread does not follow the agent's checkout.** For work on another
  branch or in another worktree, the agent hands off a review of it, or
  names the branch.
