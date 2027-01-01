# Threads

A thread is a Claude Code or Codex session, with what it gives you to read.

- A **review** is the agent's hand-off: a change that it captured for you,
  with a guide that says how to read it. You read it, comment in its lines,
  and the comments go back to the agent. The agent answers with a new
  version of the same review. A review is for one thing: to agree on a
  change with the agent before it leaves your machine.
- A **pull request** is the same kind of change as GitHub has it, with its
  description, its checks, and other people's comments. It has its own page.
  A thread lists the pull requests of its reviews, and those that you added
  by link.
- **Changes** is the branch as it is now, live. It is not saved.

A thread can hold several reviews and several pull requests. Each review
has its own place: the checkout and branch of its change. The
thread shows one review at a time, and its Review, Changes, Commit, and
files are that review's place. A
session is not tied to a folder: it can move to another branch or
repository, and its row names the checkout where it works now. What the
thread shows does not move with it: you choose that
([A thread's pane](#a-threads-pane)). A review
that no session handed off is a thread of its own. The threads that you have
open are **tabs**. All other threads are **archived**.

The sidebar lists the tabs, one row each: **Pinned**, in the order you
pinned them, then **Recent**, newest activity first. There is no grouping by
repository. The sidebar lists sessions started or kept in Med and sessions
that handed off a review. A newly discovered session opens once if Med
sees it working. Look in **Archived** for other recent sessions.
A session that handed off several
reviews, such as one for each branch, is one row; its session rail's
**Reviews** lists them, newest first, and opens each one. The caret after
the review's name in the review's header lists them too, also while the
window is too narrow for the rail. The rail's **Pull requests** lists the
thread's pull requests, each with its number; a row opens that pull
request's own page. Its **Dashboards** lists the dashboards that the
thread's replies link to; a row opens one beside the thread
([Dashboards](dashboards.md#a-dashboard-beside-a-thread)). A row's name is the
name you gave it in Med, else the session's: the name you gave it in the agent,
else the title that Claude Code gives a session from its work, else its first
prompt. `⌘1`–`⌘9` open the thread at that
place in the list, with the Superagent first.
A row shows the session's name and at most one dot: blue
in a ring when the agent needs you, blue when its work finished since you
looked, amber when the work stopped. While the agent works, its name dims
under a passing light. A thread with comments that you wrote and have not
sent says how many before the dot, such as "2 comments", and one with a
message that you started says "Draft", so neither is forgotten in a thread
that you left. The thread on screen says neither: its message box does. The
count comes from the host (`unsent` in the thread list); a draft is in this
browser, and shows in each of its windows. Hold Space with the pointer on a
row, or with a row in focus, to peek at that thread without opening it: a
card beside the row says what its dot says, in words, with its age, the last
thing the agent said or what it does now, and the branch with the size of
its change. While Space is down, `↑` and `↓` go to the other rows and `↵`
opens the one shown; let go and the card is gone. A peek marks nothing read.
Space keeps its own use where it has one: in a message that you have started,
in any other field, and in a thread in focus, where it scrolls. In a
session's empty message box it peeks. **New**, the first row, above the Superagent, starts a
thread. The top row holds the sidebar's toggle and **Back** and **Forward**,
as in Claude's desktop app.
**Archived**, **Pull requests**, and **Settings** are at the foot.

Tabs stay loaded and Med follows their agents. Archived threads are cold: Med
does not load them or read their agents until you open one again.

## Return to a desktop session

On this Mac, Med can read local Codex and Claude Code transcripts. Register
the checkout under **Sources**. With discovery on, Med looks for recent
activity in registered repositories and worktrees over the last seven days.
Up to 40 recent matches are considered at a time. A session that was already
idle when Med found it can be in **Archived** even if you never archived it.
Choose **Restore** to open it. A custom state folder starts with discovery
off. Classic’s command palette can show or hide sessions not kept in Med.

Use `med thread find "part of the title"` to look beyond this window.
`med thread adopt <session-id> --open` keeps the session in Med without
sending anything. A new message can resume a local Codex session through
Codex when it is available. Check the notice above the composer if another
app still has the session open. Ordinary ChatGPT chats do not provide a
local Codex transcript.

### Read subagents and earlier messages

When a session has child transcripts, switch between **Main** and the
agent tabs above the conversation. A blue dot means working. A red dot
means failed. Child transcripts are read-only. **Main** keeps the draft
and the reading position. With a tab focused, use the left and right
arrows to switch, Home or End to reach the first or last tab, and Escape
to go up one level.

At the top of a long conversation, press anywhere on the **Load earlier
messages** row to load the preceding page in place.

## Start a thread or return to a draft

Open **New** in the sidebar or choose **New thread** in `⌘K`. Type the task
first, then check the repository, agent, and worktree choice below it.
Select a model and reasoning effort if the agent offers them. The available
levels follow the model. If an earlier choice is unavailable, choose a
replacement or **Use default**. Enter adds a line. **Start thread** (`⌘↵`)
starts work.

You can leave halfway through. Once you type, the page has its own address
and a **Drafts** row named after the task. Choose a different thread, press
Escape in the task, or use Back. Select the draft in the sidebar or search
for it in `⌘K` to continue. Opening **New** again gives you a separate page.

**Saved locally** means the text and choices survive reload in this browser
profile at the same Med address. A different port has separate storage.
The address contains a random ID. Sending someone that address will not
share the text. Clearing site data removes local drafts. If storage fails,
Med warns you to keep the window open.

A successful start clears that draft. A failed start leaves it editable.
To remove it yourself, choose **Discard draft**, then **Discard**.

## Resume a local conversation

Open `⌘K` and choose **Resume thread**. Search by agent, project, folder,
title, first prompt or session ID. The most recently changed sessions come
first. Type more to narrow the first 50 matches. Use the arrow keys and Enter
to open one. Backspace with an empty search returns to commands. Escape
dismisses the palette without keeping a session.

**Switch thread** lists open threads and drafts. **Resume thread** searches
local Claude Code, Codex and Pi conversations of any age. When signed in,
Antigravity can list conversations through ACP. Register the original
project before resuming one. Use `med thread adopt agy:<id>` from the CLI. Recent matches appear while Med searches
older files. Med also asks
the local Codex app server for active and archived threads. This includes
Desktop history available through that server, even when Med cannot find
a transcript file. It does not sync your account. Open a result to restore
its tab or keep it in Med. Use **Load earlier messages** to read further back.

## Start from an earlier point

- **Fork in Med** appears above the composer when Claude Code is open
  elsewhere. You can also choose it in `⌘K` in a Claude thread. The external
  session keeps running. Queued messages stay with the original.
- **Fork from here** under a saved Claude reply or a completed Codex answer
  includes that answer and leaves out everything after it.
- **Edit in new thread** beside a saved Pi text prompt keeps the conversation
  before the prompt and puts the prompt in the new composer. Edit it there.
  The draft survives a reload in that browser tab.

Each action opens a separate thread without sending a message. The original
stays available. Both threads use the same checkout and can edit the same files.

## Reply drafts and screenshots

Select a passage in a message and click **Quote**. The draft shows a short
preview. The agent receives the whole selection.

Paste, drop or attach up to ten PNG, JPEG, GIF or WebP images, up to 5 MB
each. Click a thumbnail to inspect it. Use its × to remove it. A missing
or unreadable image blocks sending until you replace or remove it. These
controls also work on [New](#start-a-thread-or-return-to-a-draft).

The reply box remembers unfinished text, references and screenshots for
each thread in this tab, including on reload. Another tab can have its own
reply. New thread drafts last across browser sessions. If browser storage
is full or unavailable, keep the window open and save a copy before
reloading. A local draft is private to that browser profile and address.

When a session can take images directly, Med sends them with the prompt.
Queued messages and agents that need files get paths to copies on the Med
host. A reply with no text can still send a screenshot.

## Send now or queue a follow-up

Press Enter to send or Shift+Enter to add a line. A paste keeps its
paragraphs. While the agent works, open **Send options** beside the send
button to choose when it gets the message.

| Default keys  | Action                  | When the agent reads it                                                               |
| ------------- | ----------------------- | ------------------------------------------------------------------------------------- |
| Enter or `⌘↵` | **Send now**            | At the next step of this turn, after Claude Code's running tools or by steering Codex |
| `⇧⌘↵`         | **Queue for next turn** | When this turn finishes                                                               |

To swap the actions, search for “follow-ups” in `⌘K` or use
[Files and sessions](settings.md#files-and-sessions). Some agents always
wait for the next turn. **Stop** interrupts the agent separately.

The clock by the send button lists the waiting messages, even while you
read earlier replies. **Send now** moves one to the next step. **Edit**
takes it out of the queue. In an empty box, `↑` recalls the last queued
message if it is editable. If you typed while waiting, **Return to
draft** switches between the two. **Remove** asks for confirmation.

For a message with pictures or references, Edit needs the original
attachments. Med keeps a limited copy in the sending window until delivery
or reload. If the copy is unavailable, you can leave the message queued or
remove it. Med never silently returns just its text.

If Med cannot confirm a send or a recall, check the queue and conversation
first. **Retry message** on the unchanged copy uses the same delivery ID and
timing. Editing the message creates a new submission. Reloading never
sends it. If another reply is in progress, choose **Review unsent reply**.

If the inbox accepts a follow-up but cannot deliver it later, the message
stays in the thread marked **Not sent**. Your current draft stays in place.

## Questions and agent settings

An agent's question appears above the message box. Pick a choice, press
its number with the box empty, or type your own answer. One single-choice
question goes through immediately. For several questions or a **Select
any** list, complete the set and choose **Answer**. You can also skip when
offered. Your reply draft stays separate. On an error, the answers remain
available to correct or retry.

Change permissions, model or effort below the reply. On a narrow screen,
open **Agent settings**. In Codex, **Default permissions** uses the approval
and file access rules from your Codex configuration. Shift+Tab in the reply
cycles through the modes the agent offers. Review any request for broader
access before confirming it. Sending waits while the change is pending.

In a running Codex turn, a supported effort change shows **Live** when
Codex accepts it. **Next turn** means the current turn continues at its
previous setting. This can happen when changing models, when live updates
are unavailable, or when they are disabled in Codex. A rejected change
leaves the previous choice in place.

## Reviewing in V2

When you scroll up to read, you can keep sending messages. Incoming replies
also leave that passage in view. Use **Jump to latest** or **New output below**
when you want to catch up.

Press Escape in the message box to focus the conversation. Use `[` and
`]` for the previous or next message, or `{` and `}` for prompts only.
A backward step at the start loads more history when available. Enter
focuses the message box again. Your draft stays as you left it.

`⌘F` searches the loaded messages, newest first. Each result is one
message. Med reveals a matching line even inside folded tool output.
Enter moves to an older result and Shift+Enter to a newer one. A new
reply can change the count without moving your result. Press Escape to
keep reading there.

Unsent document comments and replies also stay in this window while you
switch threads. If the quoted passage or a line of a patch goes away, copy
the draft or discard it and select a new place to comment.

Click **Review** to read the changes beside the conversation. With no messages,
the review opens expanded. Press `⌘E` or `Ctrl+E` to toggle the expanded view.
Press `Esc` to return to the split view. Use **File** or **Guide** to switch
views. **Copy review link** stays at the top right while you scroll. It
copies the link without sending the review to an agent.

Select a subagent to read its session. **Back to parent** returns one level.

**Sources**, **Archived**, and **Dashboards** open in the main area. Click the
same sidebar entry again to return to the thread. In **Archived**, filter by
title, repository, or branch and click **Restore** to reopen a thread.

The sections below describe Classic's tabs, session rail, and workspaces.
The current window uses the [page and draft flow](#start-a-thread-or-return-to-a-draft)
above.

## Tabs and their state

- A thread opens as a tab when you start it, when an agent hands off its work
  (`med review create`), when you keep a found session in Med, and when you
  open it from the archive. A found session opens as a tab once, when Med
  first sees its agent work. After you close it, it stays archived.
- A Med with another state folder than `~/.local/state/med` lists only its
  own threads: found sessions start hidden there. **Show sessions not kept in
  Med** in the palette shows them.
- A row's ringed dot shows while the agent waits for a permission answer, and
  after a turn that ended on a question, until you send a message from Med.
  Its plain blue dot shows when its work finished while you were elsewhere.
  Only what the thread shows counts: a restart of Med or the Mac does not,
  nor the bookkeeping that the Claude app writes to a session's transcript
  when it opens the session again. Med keeps what you saw of each tab, so every window and `med thread list`
  agree: open a tab in one window, and its dot goes in all of them. `⌘0`
  opens the next tab that needs you, else the next whose work finished since
  you looked, else the next whose agent works.
- When you look elsewhere, Med tells you only that a tab needs you. While the
  sidebar is hidden, **Show sidebar** has a dot, and its name gives the count,
  such as "Show sidebar · 1 needs you". The installed app's Dock icon shows
  the count as a badge. **Notify me when a tab needs you** in `⌘K` turns on OS
  notifications for this browser; the browser asks for permission the first
  time. When a tab starts to need you and no Med window shows, Med sends one
  notification with the thread's title and the first line of its question.
  Click it to open the tab. Work that starts or ends sends none. **Stop
  notifying me when a tab needs you** turns them off.
- A Claude Code session's subagents show in its conversation, not in the
  sidebar.

## Close, reopen, and delete

- **Archive a session** with **Archive** in its row's menu, **Close tab** in
  `⌘K`, or `⌘⌥W`. Archiving does not stop the agent: Med stops its streams and
  Git checks, and the thread is archived. No notice announces it; `⌘⌥T`
  (**Reopen closed tab**) opens it again, and `⌃Tab` finds it.
- Med archives a session on its own when its work has landed: you read it, it
  was off screen for 5 minutes, it does not need you, its agent does not work,
  and its branch has no commits ahead of its base and no uncommitted changes.
  The window that you used last does this. Med never archives a pinned
  session, one whose work it cannot check, or one with an unsaved draft.
- **Open an archived thread.** `⌃Tab` shows the tabs and other workspaces
  first. Type a word, also while you hold Control, to search the archived
  threads too: closed threads and found sessions that are not tabs, by title,
  branch, repository, and first prompt, newest first. An archived row has a
  hollow mark. `↵` opens it as a tab. **Open archived thread** in `⌘K` lists
  them at once. `⌘⌫` on an archived row, or its trash button, deletes the
  thread after you confirm. In `⌘K`, "history" finds both commands.
- **The Archived page.** **Archived** at the sidebar's foot, or **Archived**
  in `⌘K`, shows every archived thread as a page (`/archived`; `/history`
  opens it too): newest first, under a heading for each day, each thread
  with its repository and branch, its agent, and when it was last active. Type in its field (`/` or `⌘F` goes there, and a letter
  in the list starts a search) to search as `⌃Tab` does. `↑` and `↓` (or `j`
  and `k`) choose a thread, and `↵` or a click opens it as a tab. `⌘⌫` or a
  row's trash button deletes a thread after a second `↵`.
- **Delete…** in a row's menu deletes the thread after you confirm: its
  reviews, their versions, and their comments. The agent's session stays in
  Claude Code or Codex; Med does not show it as a found session again.
- The archive does not grow without limit. 180 days after you archive a
  thread, Med deletes it with its reviews and their comments; the session
  stays in Claude Code or Codex. Med prunes when it starts and once a day.

## New threads and the sidebar

- **New** (`⌥N`; `⌘N` in the installed app, or `⌘K` › **New thread**)
  asks one thing: **Where to work**. A browser tab keeps `⌘N` for a new
  window; the installed app's window gives Med every key, so `⌘N` opens New
  thread there. Your repositories are one list: those of your newest threads,
  tabs and archived ones first, newest first, up to 5, then the others. The chosen
  one has a check. The list scrolls when it is long. Type in its filter to
  narrow it; `↑` and `↓` move, and `↵` picks. A first `Esc` clears the
  filter. **Add a folder…** at its foot opens Sources, where you register
  another repository or vault.
- The task box sits right under the list, and the two keep to the page's
  middle. `↵` starts the agent on the task, and `⇧↵` adds a line; `⌘↵` starts
  from anywhere on the page. Under the box, one line of choices:
  - **Repository**, on the left, the same choice as the list. With only one
    repository, its name is plain text.
  - **Where the agent works**: **New worktree**, the default, makes a branch
    named for the task in a new linked worktree, so the work stays apart from
    your checkout; **Checkout** works on the checkout's current branch. A
    click switches between the two; the tooltip names the other, with its
    branch.
  - **Model**: the agent's mark, its model, and the model's effort, such as
    **Opus 5.5 High**, in one picker. The agents come first in it, when Med
    has more than one; then a search field, the models by name (Pi's in
    sections by provider), and the efforts as a row under them. Type to
    narrow the models, `↑` `↓` and `Enter` to pick one; with the field
    empty, `←` `→` step the effort. Claude Code starts on Opus 5.5 at medium
    effort and Codex on `gpt-6-astra`; Med keeps your last choice for each
    agent.

  **Model** sits at the line's end, so it opens from the trigger's right
  edge; **Repository**'s menu opens from its left edge. A chosen item's
  check is at its row's end.

  A choice with only two options, here or anywhere in Med, such as the pull
  requests page's **Where to look**, switches on a click. A menu opens only
  for three or more.

- **Superagent**, at the top of the sidebar, is one thread that sees the
  others ([The Superagent](#the-superagent)).
- `⌃Tab` steps through recent workspaces: hold Control, press Tab to step, and
  release to go.
- Rest the pointer on a row, and Med reads the thread before you click.
- A row's menu opens from its **⋯** button, which shows when the pointer
  rests on the row, or from a right-click, under the row and inside the
  sidebar. It has **Open pull request** (`G`, when the session has one),
  **Copy resume command** (`C`), **Pin** or **Unpin** (`P`), **Mark as
  unread** or **Mark as read** (`U`), **Rename** (`R`), **Move up** and
  **Move down** for a pin, **Archive** (`A`), and **Delete** (`D`). While the
  menu is open, a letter runs its item. Med keeps the pins, also across a
  restart and in the archive.
- **Drag a row into Pinned** to pin it at that place, within Pinned to move
  it, and out to Recent to unpin it. The row stays under the pointer, and the
  list shows where it would land: as the pointer passes a row's middle, that
  row slides aside once to make room, also in a quick flick, and Pinned shows
  even with no pins. On release the row settles into its place, and `Esc`
  sends it back to where it was. With reduced motion, rows move without
  sliding.
- **Rename a thread** with **Rename…** in its row's menu, a double-click on
  its row, or **Rename thread…** in the palette (`⌘K`). With the sidebar
  hidden, the field shows in the title band, where a double-click on the
  thread's name also renames it. `↵` keeps the new name, and `Esc` keeps the
  old one. The name shows in the sidebar, the title band, the window's title,
  the archive, and the palette. Med keeps it, not the agent: a new hand-off does
  not change it, and it stays after a restart. An empty name gives the thread
  its agent's title again.
- **Settings**, at the foot of the sidebar, opens the Sources page for now:
  the registered repositories and vaults.
- `⌘B`, or the toggle at the start of the top row, shows or hides the
  sidebar. The toggle and Back and Forward stay in the same place either way:
  in the sidebar's top row while it shows, in the title band while it hides.
  In a window narrower than 760 pixels, the
  sidebar opens over the workspace, and a choice closes it.

## The Superagent

The Superagent is a thread for the other threads: ask it where things stand,
which threads wait on you and why, or to pass a direction to one of them. The
first click on **Superagent** starts it. Med makes it a folder of its own in
its state folder, which no list of repositories shows, and starts Claude Code
there on Opus at high effort with its instructions: what the Superagent is
for, and how it works through `med`. After that it is a thread like any other: change its
model and effort under the message box, queue messages, or stop it. There is one
Superagent; the next click opens it. Its row at the top of the sidebar is its
only row: it is not among the pinned or recent threads, and its row shows its
dot and its work as theirs do.

It reads the threads with `med thread list --json` and their transcripts, and
sends a message to a thread with `med thread send <id> "<message>"`, which the
thread's agent gets as `From the Superagent (an agent in Med, not the
user):` and the message, at its next step, or after its turn with
`--after-turn`. The Med skill tells the agent to read it as a report from
another agent, and to ask you before anything you did not ask for. `med thread
wait <id>` waits until the thread needs you or finishes, so the Superagent does
not ask again and again. It answers no permission
request, approves, merges, pushes, and deletes nothing, and edits no thread's
files itself. Med schedules nothing; the Superagent uses Claude Code's own
scheduling when you ask for a check later.

## A thread's pane

- A thread's pane has the tabs **Review**, **Changes**, and **Commit**.
  **Changes** are the checkout's Git changes as they are now; Med saves
  nothing for them. Coming back to **Changes** shows the changes it showed
  last at once, while Med reads them again and updates them if anything
  changed. On a branch other than the base, they start at the base:
  the branch's commits and its uncommitted changes (**Branch changes**). The
  list of files also lists those commits, oldest first, when there are two or
  more: a commit shows on its own, and **All changes** goes back. When the
  thread's Review covers a range, as a pull request's does, **Changes** list
  the commits of that range instead, the same list as **Review**. On
  the base branch, they are the working changes. The comparison menu also has
  working, staged, and unstaged changes, and a commit that you open. In a
  checkout that other sessions share, such as the main checkout, **Only this
  session's files** keeps the files that the thread's Claude Code or Codex
  session edited.
- **You choose what the thread shows.** A thread with a review opens on its
  newest review; with none, at the checkout where the agent works. Then it
  stays. A review on screen leads: Changes are the
  checkout of that review. A review of the session's worktree shows that
  worktree's changes; a pull request's review shows its own worktree's. A
  branch, worktree, or repository that you pick (`⌘⇧G`, **Show another
  branch or worktree…** in the comparison menu, `⌘O`, or the session rail's
  **Thread** rows) shows inside the thread: its Changes, files, and search
  are that branch's. A branch that no worktree has shows from Git: its
  commits since its base and its files, with no working changes. Med reads the
  branch; it never switches the branch of a checkout. While Changes are a place that you picked, apart
  from the review's, the pane's row reads "Changes" in place of the
  review's name, and the rail marks no review. The pull request's page
  keeps its name. When you show a review again, the review's place
  leads again. Med does not keep the pick when the window reloads or when
  another review of the thread shows. With no
  review and no pick, or when the review's checkout is gone or no checkout
  has its branch, Changes are the checkout where the thread's view started.
- **The agent's moves do not move the thread.** When the agent moves to
  another branch, worktree, or repository, the thread's row names the
  checkout where it works now, and so does the session rail's **Agent**
  section. Changes, the files, and search stay where they are. While the
  thread shows another place, the branch's row in **Agent** shows the
  agent's branch in the thread. A session that works outside the
  registered repositories has no Changes until it works in one. The
  comparison menu's button names the branch and its base, such as
  "station-search since main". The base is the one that you chose, else the
  base branch that the review names for its checkout (the `main` of a review
  of `main..station-search`), else the repository's default branch: the one
  that `origin` names (`origin/develop` when only origin has `develop`),
  else `main`, `master`, `develop`, or `trunk`, whatever branch the main
  checkout is on. **Base branch…** chooses what the branch's changes start
  from: the commits since that branch, and the uncommitted changes. It
  lists every branch but the one on screen. The thread keeps the base that you choose in the
  checkout where its session works, and its row counts the changes since it.
  Choose the usual base to go back to it.
- **Review** is what the agent hands off with `med review create`: its
  Guide or its diff. A hand-off with the same `--key` adds a version to that
  review, which opens on what is new since you looked; Med shows no version
  numbers. A hand-off with another key is another review of the thread:
  **Reviews** in the session rail chooses which one shows, the newest at
  first. **Add a pull request…** in the palette (`⌘K`) takes a GitHub pull
  request link and adds the pull request to the thread; **Pull requests** in
  the session rail lists it
  ([Pull requests](pull-requests.md#a-pull-request-in-a-thread)). A hand-off of several checkouts has a
  menu of them above the diff. Git's comparisons are only in **Changes**. In a thread with a Review, the **Changes** tab has no file
  count, so that the tabs keep their places. A thread opens on **Review**
  after a hand-off and on **Changes** before one. A hand-off that arrives
  while you read adds **Review** and does not move you. In the
  conversation, each hand-off (`med review create`) is a card with Med's
  mark that opens the Review; while the agent writes it, the card is dashed
  and shimmers, and it stays in view when the turn's work folds. A reply's
  link to a review in Med, such as **Review · Fix navigation**, is
  the review's card too. A file that a reply names is a link with the file's
  language icon. When the checkout changes after a version, a bar offers
  **Refresh review**, which saves the checkout again as a new version, and
  **Show Changes**.
- Selecting a review moves the workspace to where its code is: the checkout
  that has it checked out, or else its branch, as a read-only snapshot when no
  checkout has the branch. Its files are then a click away, and **Changes**
  and **Commit** are that checkout's. From a snapshot, **Changes** go to
  the checkout where the thread's view started. A review whose repository Med no longer
  has offers **Add repository**, which adds it and opens the review.
- The band above the workspace names the checkout that it shows: the
  repository and the branch. A worktree goes by its branch; one on a detached
  HEAD, which has no branch, shows its folder. Click the branch to
  copy its name, or the repository to copy the checkout's path;
  the part turns to the accent for a moment. In a thread with a pull request, the pull request leads the
  band, and the checkout follows it. With the installed app's title bar hidden, the band is the
  title bar, beside the window controls; while the sidebar is hidden, the band
  starts with **Show sidebar**.

**Open a repository** (`⌘O`) is a small picker of your repositories, ranked
as zoxide ranks folders: by how often and how recently you opened them. One
word from the name is enough, and more words narrow it. A row shows the
repository's name and its current branch; the folder shows only when two
repositories share a name. `Tab` moves the repository into the box and
searches its branches, its worktrees first; `⇧Tab` goes back. `↵` opens the
repository's own checkout, or the branch; in a thread, the thread shows it.
`⌘↵` opens it as a new workspace.

Both pickers end their list with **Add repository…**, which asks for a path.
The **⋯** at the end of the search field has **Add repository…** too, and
**Remove** for each repository: its tabs close, and its files stay on disk.
**Refresh**, beside it, reads the branches again.

The branch switcher (`⌘⇧G`) searches the branches and worktrees of every
registered repository. The open branch is first and says **Current**; a branch
with no worktree shows its last commit. `↵` opens a branch in the current
workspace; `⌘↵` opens it as a new workspace, and the selected row shows both. In a thread, `↵` shows the branch inside the thread,
on its **Changes**: the Changes, the files, and search are that branch's. The
agent's checkout stays as it is (**You choose what the thread shows**,
above).

Tabs stay loaded, so a switch is immediate; with more than 16 tabs, the ones
shown least recently unload and stay in the sidebar. Of the other workspaces,
such as branches, the six most recent stay loaded. Only the workspace on screen
gets live updates; the others catch up when you return. A thread keeps its
`/review/…` address. Back and Forward, after the sidebar's toggle, move
between workspaces, and in a thread between its pages, files, and reviews.
Med opens on the workspace and the page that showed when the window
closed, not on an empty workspace. In a
browser tab, which keeps `⌘1`–`⌘9`, use `Ctrl+1`–`Ctrl+9` or the installed
app.

## Agent sessions

A session's thread has **Show agent session**: the review's **Restore**, at
its top right, while the session hides, and the palette. Both open the
Session pane:
prompts, replies, thoughts, tool calls with output and diffs, the plan, and
background shells and agents. It follows the session live.

- In a wide pane, the thread keeps to a column in the middle of the pane,
  with text 768 pixels wide as in Claude Desktop: the replies, the code
  blocks and tool output, the cards under the thread, and the message box.
  A narrower pane, or the session rail, narrows the column. The pane keeps the
  width that you give it; drag its edge to give the review the room beside
  the column. Markdown files and the Guide read at the same width.
- Type: Markdown files and the Guide read at 15 pixels. The thread's prompts and
  replies read at 14.5 (a little smaller in Paper, as its documents are), so
  a line holds about as many characters as Claude Desktop's. Code and tables
  in either read at 0.867 of the text; diffs stay at 12 pixel monospace.
- A table in a reply has **Copy** above its right end, and a diagram has
  **Copy**, **Turn**, and **Full screen** at its corner, as in a Markdown file
  ([Copy](markdown.md#copy)). A diagram that turns at the end of the thread
  stays where it was, and grows or shrinks below.
- A code block in a reply or a comment has **Copy** at the right end of its
  first line, while the pointer or the focus is on the block. It copies the
  code as the block holds it, without the fence. While a reply still arrives,
  its last block waits for the button.

- The thread has no header of its own: the title band names it, and the
  band's end holds the session's controls, the review's pages, and Display
  ([Layout](layout.md#the-title-band-and-the-reviews-header)). **New
  thread** (`⌥N`, or `⌘N` in the installed app) starts another session.
- The session is the workspace's main view; `⌘⇧B` shows or hides the review
  beside it. With the session hidden, `⌘⇧B` hides the review and the session
  comes back. **Hide agent session** in `⌘K` hides the session pane. It does
  not stop or close the session: the agent keeps working, and its row in the
  sidebar shows its state. The review's **Restore**, or `⌘K`, shows the pane.
- A long session opens on its latest work. Scroll up for earlier work, or
  step back through its prompts with `{`, which also loads the earlier pages.
- While the agent writes, the thread keeps its newest text in view. Scroll
  up by any amount, with the wheel, the trackpad, ↑, Page Up, Home, or the
  scroll bar, or select text in the thread, and it stays where you put it
  while text arrives below. **Latest** appears; click it, or scroll back
  down to the end, and the thread follows again. A message that you send
  also brings the thread to its end.
- Under a turn's final reply, as in Claude Desktop: **Copy**, which copies
  the whole reply as Markdown; **Fork from here**; and how long ago the reply
  came (hover it for the date and time). They show while the pointer or the
  focus is on the reply, and stay under the latest one. A prompt has **Copy**
  beside its bubble.
- **Fork from here**, on a Claude Code session's reply, starts a new thread on
  the same checkout. Its session starts from this one's history up to that
  reply, with the reply's model and effort, so it reads the session's prompt
  cache. It starts in **Auto** mode, as a new thread does. The new thread
  opens in front and shows that history until you send its first message; the
  thread that you forked stays as it is.
- A finished turn shows its prompt and final reply; its other work folds into
  one **Worked for** row. Click the row to open that turn.
- **Times** show only the digits that change as often as Med updates them. A
  running turn's status line has the one clock: from 1 s it counts whole
  seconds ("42s", "1m 05s"), from 10 minutes whole minutes ("12 min"), and
  from an hour "1h 05m". It changes at each whole second or minute from the
  turn's start. A running tool call spins and shows its time when it ends.
  Finished times use the same form and show from 1 s.
- **Background**, above the message box, lists the shells and agents that run
  in the background: the address that a dev server printed, and how long each
  has run, in minutes. A task that ends shows how it ended in its place:
  **Done** leaves after a few seconds, and **Failed** stays until you open it,
  hide the list, or send the next prompt. With nothing to show, the list is
  gone. × hides it until a new task starts.
- With focus in the thread, `[` and `]` step through prompts and replies, and
  `{` and `}` through the prompts alone. A task in **Background** goes to its
  call.
- While you scroll a thread with more than one request, a pill at its top
  names the request that you are in: the last one whose message has left the
  top of the view, with its place, such as "3 of 7". It fades a second after
  you stop. Click it for the list of the thread's requests; a choice goes to
  that request and marks it, and one on a page that has not loaded loads that
  page first. The pill does not show at the thread's end, which the view
  follows.
- A turn that ended while you did not see its session ends with a recap,
  under the last reply. The recap is one line of facts that Med knows, such as
  `2 files · +14 −3 · bun test 5 pass · tsc fail`, then **Review** and
  **Reply**. **Review** (`⌥↵`) opens the Review tab at what is new since you
  last looked, or at the Guide's overview; before the agent hands off a
  Review, it opens Changes at the first file. **Reply** puts the focus in the
  message box. ×, or `Esc` in the recap, hides it until the next turn. A turn
  that ends while you watch its session has no recap.
- A session with subagents shows tabs above its thread: **Main** and one per
  subagent, with a spinner while it works. Click a tab, or use `←` and `→` on
  the tabs, to read that subagent's thread; `Esc` goes back to **Main**.
- A prompt longer than 16 lines shows its first 12. **Show more** opens it,
  and **Show less** folds it again.
- A prompt's images are square thumbnails. Click one to see it at full size,
  and use `←` and `→` for the others.
- A reply, a prompt, or a Question answer that names a file of the thread's
  checkout shows it as a link with the file's name and lines, such as
  **filters.ts L8–17**. Med finds Markdown links, `file://` links, and paths in
  inline code or in a prompt: `src/a.ts:10`, `src/a.ts:10-20`, `a.ts#L12`, or an
  absolute path inside the checkout. Hover a link to see its path. Click it to
  open the file as a tab, at its first line, with its lines marked; `⌘`-click
  opens the tab behind the current one. Close the tab to go back to the tab
  that you read before it. Text that names no file of the checkout stays as
  it is.
- A reply's inline code that is the name of one of the repository's
  branches, such as `agent/tide-rates`, is a link with the branch's mark. A
  click shows that branch in the thread, as the branch picker does: its
  Changes, files, and search; `⌘`-click opens it in a workspace of its own.
  A file wins over a branch of the same name.
- Comments link files the same way: yours, the agent's (Guide comments and
  replies), and GitHub's (threads on lines, the conversation, review
  summaries, and pending comments). A comment's paths link also in its text,
  as in a prompt, and a GitHub link to a file at the pull request's head
  opens the file in Med. Paths in code blocks, and paths that name no file of
  the review's checkout, stay text.
- A web link shows as a pill with its
  site's icon. Med holds the icons of common developer sites, and of servers
  that a company runs itself, such as GitHub or Sourcegraph; other sites show a
  globe. Med fetches no icons.

A Session pane without a session lists the agents that Med found, and its **+**
menu starts one. Med starts Claude Code, Codex, Antigravity, Pi, OpenCode,
or Gemini CLI in the review's repository, with your own sign-in; it does not
install them. Antigravity needs `agy` 1.5 or later. It starts in its
accept-edits mode: it edits files without asking, and asks in Med before it
runs a command. Pi offers the models of each provider you signed in to in
Pi, and runs its tools without asking, as it does in its terminal; Pi keeps
the model and thinking level you chose last as its own default. To have a thread's agent hand off its work with a guide, add the
lines from `med skills instructions` to your CLAUDE.md or AGENTS.md. The agent
gets your messages from Med as new turns. The message box has `/` commands
and **Stop**; the model picker, with the effort, and the mode
picker are under it, with the context and spend, as in Claude Desktop. They
open from their right edge, as on the new thread page. When a
change takes effect depends on the provider. See [Questions and agent
settings](#questions-and-agent-settings) for Codex. Claude Code's max effort
or its default waits for the turn to end. A tool call that
needs an answer shows **Allow** and **Deny**. While the agent works, **Send now**
(`⌘↩`) sends a message at its next step: Claude Code reads it after the
tools that run, in the same turn, and Codex takes it in the turn that runs.
`⇧⌘↩` queues it for the turn's end instead, as the next prompt; the queued
message has **Send now**, which sends it at the next step. **While the agent
works, ⌘↩ queues for the turn's end** in `⌘K` swaps the two keys. Other
agents take messages only between turns, so for them the button is
**Queue**. Until a message goes, **Edit** or `↑` brings its text back into
the box (attachments stay out, and the box says so), and **Remove** drops it.
The pane's header
shows how full
the context is and what the thread has spent, subagents included; click it
for where autocompact starts and each model's tokens, and **Compact now** to
compact the context (the agent's `/compact`, after the turn that runs). A pane with room beside
its thread shows the session rail instead, a pane of plain sections:
**Thread** (the repository and the branch that the thread shows; the
repository's row opens the repositories, and the branch's row the branches
and worktrees), **Agent** (the agent with its model and what runs it, and
the branch where the agent works; that row shows the agent's branch in the
thread when the thread shows another place), **Reviews** (the agent's
hand-offs), **Pull requests** (a row opens that pull request's
page in Med, which links to GitHub), the background tasks, the subagents,
**Spend**, and **Context**. The rail shows no folder names: a worktree goes
by its repository's name and its branch. (A session that works outside the
registered repositories has only its folder's name.) Spend and Context are one line each until you
open them. There the subagents are a list, with each one's
state, in place of the tabs over the thread. Its list button in the header, `⌘⌥⇧B`, or `⌘K` hides or shows it.

- **Mode** shows the mode that Claude Code reports, also after an approved
  plan changes it: **Ask**, **Accept edits**, **Plan**, **Auto**, **Don't
  ask**, or **Bypass permissions**. Med starts a new Claude Code session in
  **Auto**, where a classifier allows safe actions and asks about risky ones.
  A thread's next session starts in the mode that the thread chose last,
  except Bypass. A fork (**Fork from here**, **Fork in Med**) starts in
  **Auto**. A session keeps its own mode when it resumes. `⇧Tab` in the message box steps through
  Ask, Accept edits, Plan, and Auto, as in the terminal; Bypass joins them once
  you chose it. **Bypass permissions** asks first. If Claude Code started
  without it, Med starts it again with the same session, between turns.
- When Claude Code asks a question, its choices show above the message box.
  Number keys pick one, from the card or from the empty message box, and the
  number after the last choice goes to **Other** for an answer of your own. A
  single question with one answer goes as soon as you pick; otherwise
  **Answer** sends them all. **Skip** declines.
- When Claude Code ends planning, its plan shows as Markdown. **Approve**
  continues in the mode you choose beside it (Accept edits at first), and
  **Keep planning** takes an optional note on what should change.

A Claude Code session that you kept in Med or adopted gets your messages when
Med can run it:

- When no process runs it, Med resumes it with your message as its next
  prompt. Med then runs the session, with the pickers and **Stop**, also
  after a restart. The session goes on with the model and effort of its last
  reply, which the pickers show, so it reads the prompt cache that it wrote.
- While Claude Code or Codex holds the session elsewhere, v2 lets you
  read and draft. Med cannot send into the other app and does not queue
  the draft. Release the session there, then press Send in Med. In classic Med,
  one line takes the message box's place: Claude's mark and "In a terminal"
  ("In the Claude app", "In another app"); its tooltip says Med can't type
  there. Copy the comments into that session, or fork it here.
- In v2, [Fork in Med](#start-from-an-earlier-point) opens a separate tab.
  In classic Med, **Fork in Med** at that line's end or in `⌘K` forks the session into one
  that Med runs, with the model and effort of its last reply, and the message
  box opens on the fork. The thread follows the fork; the terminal or app
  keeps its own session.

Type `@` in the message box, or in a new thread's task, to name a file in the
checkout, a note in a registered vault, or another thread. A query can have
spaces, as note names do. The best match comes first; `↵` or `Tab` adds it, and
`Esc` keeps the `@` as text. The list opens over the page above the box, so the
box keeps its size; the `/` commands do the same. The box shows a short name as
a chip. The agent gets a file's or a note's absolute path, which it reads
itself, and another thread as its title and the command that prints it,
`med thread read <id>`, which reads any agent's thread, Claude Code's, Codex's,
Pi's, or an ACP agent's.

A sent message shows the same chips: a quoted passage, a thread, and a file
by its absolute path. A click on one opens what it names: the reply or prompt
that the quote came from, the other thread, or the file beside the thread. A
file outside the thread's folder is a chip that opens nothing.

Paste or drop images into the message box, or use its image button. Claude
Code and ACP agents that take images get them with the message, up to ten of 5
MB each. Other agents get the paths of saved copies, which Claude Code and
Codex open themselves; Med keeps the copies for 30 days. Med stops its agents when the server stops. See
[agent sessions](../SESSIONS.md).

## Scheduled

Med shows what Claude Code scheduled and never runs a schedule
([details](../SCHEDULES.md)). A `CronCreate` or `ScheduleWakeup` call is a card
in the thread: "Every hour at :23", its prompt, recurring or one-shot, when it
expires, and Cancelled, Expired, Fired, or Missed. A `CronDelete` changes its
job's card to Cancelled and is a row of its turn's work, so one schedule is
one card. A job of a session ends with it, which the card says. The cards are
the only place Med shows schedules; the sidebar does not list them. The Claude
app's scheduled tasks are not shown: Med cannot read their schedules
([why](../SCHEDULES.md#desktop-scheduled-tasks-left-out)).
