# Agent sessions

Med shows the agent session that made a saved review beside the review. The
Session sidebar shows the user's prompts, the agent's replies and thoughts, its
tool calls, its plan, and its background work. It follows the session while the
agent works.

## Overview

```text
 Claude Code / Codex            Med host                         Browser
┌──────────────────────┐   ┌────────────────────────┐   ┌──────────────────────────┐
│ transcript (.jsonl)  │──►│ reader: line → updates │──►│ store: updates → items   │
│ one line per block   │   │ tail, poll, subagents  │SSE│ thread, docks, Markdown  │
└──────────────────────┘   └────────────────────────┘   └──────────────────────────┘
                                      ▲
              or Med starts the agent (stream-json, or ACP over stdio)
```

Med has one data model for a session: the `session/update` notifications of
the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). The
readers, the host stream, the store, and the thread know only this model. A new
source needs a new reader, not a new renderer.

## The model

`src/shared/agent-session.ts` defines the updates. ACP fields keep their names.

| Update                          | Thread                                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| `user_message_chunk`            | The user's message, at the right                                                             |
| `agent_message_chunk`           | A Markdown reply; chunks with one ID join                                                    |
| `agent_thought_chunk`           | "Thought for 4s", open for its text                                                          |
| `tool_call`, `tool_call_update` | A row by kind: command, edit diff, read, search                                              |
| `plan`                          | The Tasks dock; each update replaces the plan                                                |
| `session_info_update`           | The sidebar title                                                                            |
| `usage_update`                  | Kept in the store; the header reads the transcript ([spend and context](#spend-and-context)) |
| `notice` (Med)                  | A warning or error line                                                                      |
| `compaction_update` (Med)       | A "Context compacted" divider with the summary                                               |
| `token_usage` (Med)             | Nothing: an ACP agent's tokens and agent, for the [spend](#spend-and-context) and Usage      |

ACP has no field for some things that a transcript records. Med adds them
under ACP's reserved `_meta` key, as `_meta.med`:

- `parentToolCallId`: the update belongs to the subagent that this call started.
- `background`: the call runs a background shell or agent; it reports later.
- `durationMs`: how long a thought took, when the transcript keeps no text.
- `tool`: the agent's own tool name, such as `Bash` or `apply_patch`.
- `queued`: a user message waited in the queue while the agent worked.
- `endsTurn`: the reply ended the agent's turn (Claude Code's `end_turn`).
- On a diff: `excerpt`, when the texts are part of the file and have no line numbers.

Each update also has a time (`SessionEvent.at`), for replays and elapsed times.

## Readers

A reader converts one transcript line at a time, so the same code loads a file
and follows a live one. It keeps the calls it has seen, because a result
arrives on a later line than its call.

**Claude Code** (`agent-session-claude.ts`) reads
`~/.claude/projects/<project>/<session>.jsonl`. Each line holds one finished
block: text, thought, tool call, or tool result. Thought text is often empty;
the line then keeps `thinkingDurationMs`. The reader:

- turns Edit and Write calls into diffs, with line numbers when it knows the
  file's text from Claude Code's `originalFile` or an earlier Write;
- turns TodoWrite and TaskCreate/TaskUpdate into the plan;
- links background shells and agents to their calls, and their
  `<task-notification>` messages to the same calls. A notification that comes
  during a turn is a `queued_command` attachment. When the call is on an
  earlier page, the update names the call (`<tool-use-id>`) or its task
  (`task:<id>`), and the thread gives it to the call when the page arrives;
- reports subagents, whose transcripts are `<session>/subagents/agent-<id>.jsonl`;
- turns compactions, API errors, and interruptions into dividers and notices;
- skips other attachments, system reminders, and meta messages;
- tracks the turn: a reply with `stop_reason: "end_turn"` or a subagent's
  report ends it, and a typed prompt starts the next one.

**Codex** (`agent-session-codex.ts`) reads
`~/.codex/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl`. It takes content from
`response_item` lines and only token counts and interruptions from `event_msg`
lines, because Codex writes most messages twice. Shell calls whose first
program is `rg`, `grep`, `ls`, or `find` are searches; `cat`, `sed`, and
`head` are reads, so they join an "Explored" group as in Codex. `apply_patch`
becomes one diff per file. `task_complete` ends the turn.

### Codex subagents

Codex records automatic threads in rollouts of their own, with
`session_meta.source.subagent`. A guardian review (`{ other: "guardian" }`)
never lists, in found sessions or session search; `med thread adopt` with its
ID still reaches it. A subagent (`thread_spawn`, with `parent_thread_id`)
shows in its parent's thread, as Claude Code's do: `spawn_agent` is a call
named after the task, `wait_agent` and `close_agent` are calls of their own,
and the child's rollout nests in the spawn call. Its `SubAgentActivity` event
links the call to the child's thread, and its `FINAL_ANSWER` message is the
call's result. A child's rollout starts with a copy of the parent's history,
which the reader skips. The thread follows a child's rollout while it works,
and spend counts it.

Codex Desktop runs its tools from short JavaScript programs (an `exec` call)
that call `tools.exec_command`, `tools.apply_patch`, and MCP tools. The reader
takes the commands and patches from the program's string literals. A program
with a patch is an edit row, and its commands show in the details. The output
is a list of parts: a status, then one JSON result per tool call, which the
reader turns back into text and exit codes. The tests use small rollouts
written to both formats.

**Edited files** (`session-edits.ts`) is a smaller reader for a thread's
Changes in a shared checkout (**Only this session's files**). It reads a
transcript from where it stopped, in 4 MiB pieces, and keeps only the paths:
Claude Code's Edit, Write, MultiEdit, and NotebookEdit calls, also in its
subagents' transcripts, and Codex's `apply_patch` (as a custom call, a
function call, a shell command, a `local_shell_call`, or a patch in an `exec`
program). A relative path is read against the session's folder. Edits that a
shell command makes, such as `sed -i` or a formatter, do not count.

## Host stream

`review create` records the sessions that worked on a review
([agent integration](AGENT_INTEGRATION.md#link-your-session)). The sidebar reads
`GET /api/reviews/:id/sessions/:session/events`, a server-sent event stream:

1. The host accepts only a session that the review records, and finds its
   transcript (`src/host/agent-transcripts.ts`). No transcript gives a 404.
2. It reads the newest 256 KiB, from the first complete line, and reads
   further back (at most 8 MiB) until the thread has about 150 lines to show:
   each prompt, up to 16 lines, and each turn's last reply. That is about three
   screens, so the first view is small and the thread does not load an earlier
   page at once. Transcripts of long sessions reach hundreds of megabytes; one
   of 294 MB opened with 186 kB of updates, not 1.9 MB. The thread loads
   earlier pages of 4 MiB when you scroll to its top, and `{` goes to the
   prompt before the first loaded one
   ([long sessions](AGENT_WORKSPACES.md#long-sessions-load-earlier-work)).
3. It sends a `reset` event with the updates, `idle`, and the file's
   modification time, in parts of up to 1 MiB. The `reset` gives the number
   of parts, and the browser applies them in one step, so the thread does not
   grow after each part.
4. Every 400 ms it reads new complete lines from the transcript and from each
   subagent transcript it found, and sends `updates` events.

Updates keep a command but no other raw tool input or output. Text longer than
64 KiB and diffs over 512 KiB are cut or replaced. Images from tools stay on
this computer, because the thread does not show them; tool screenshots were
most of a first view's bytes. A prompt's images go with the prompt. At most 8
session streams are open. A reconnect starts with a new `reset`. A `reset`
names its follower (`feed`). A thread that the browser keeps unchanged since
its last stream asks for `?feed=<id>&count=<n>`, and the `reset` then has only
the later updates (`resumed`): a click after a read ahead, or a revisit, does
not take and build the first view again. A pane waits for a read ahead of its
session that runs, then asks.

Streams of one transcript share one follower (`createTranscriptFeeds`). A new
stream gets the first view and the updates since from memory, so a click after
a read ahead, a revisit, or a reconnect reads and parses nothing again. A
follower stays 10 minutes after its last stream closes, and at most 16 stay
without a stream: one for each tab that stays loaded. Without a stream, a
follower does not read; the next stream wakes it, and it reads what is new at
once. The browser keeps the threads of 16 sessions, so a revisit asks for
`?feed&count` and gets only the updates since. One that has read 8 MiB more since its first view starts
anew for the next stream, so that a first view stays small.
The host finds lines in the bytes it reads and decodes them once.

In the app, this stream and the page's other event streams are channels of
one `GET /api/live` stream (`src/web/data/live.ts`, `src/host/live-streams.ts`).
A browser opens at most six connections to one host, and each open stream
keeps one: with a separate stream for each view, a review with a session left
no connection for its requests.

The browser shows **Working** until the agent ends its turn, or until the
transcript has not changed for 5 minutes, because a stopped process writes
nothing. For a session that Med runs, Med's runner tells instead. While the
runner waits, a transcript that changed after the runner's last state change
holds another process's turn, such as Claude Code's in a terminal on an
adopted session, and the transcript tells, in the thread and in the thread list.

## Found sessions

Med also finds the Claude Code and Codex sessions that no agent handed off
(`src/host/session-index.ts`). Med finds a session when its transcript
changed in the last 7 days (`FOUND_DAYS`, one window for both agents) and the
folder where it works now, its transcript's last `cwd`, is in a registered
repository or one of its worktrees. Claude Code files a transcript under the
folder where the session started, which can be outside them, such as a notes
folder, so Med reads every project folder. Its thread ID is the session's
key, `<agent>-<session>`, as for every session thread. A server of
another state folder than `~/.local/state/med` starts with found sessions
hidden (`startHost({ foundSessions: false })`), so a second Med lists only its
own threads until the reader shows the others.

A found session opens as a tab once, when Med first sees its agent work
(`src/host/thread-service.ts`). The others, and the ones that the user
closed, are archived, where `⌃Tab`, the Archived page (`/archived`), and
`med thread list --archived` find them. A found tab keeps a short record
(title, checkout, branch, session), so it stays a tab after its session
leaves the 7-day window.

- Claude Code: the project folders of the registered checkouts.
- Codex files a rollout under the day that its session started. Each scan
  reads the day folders of the window. Every 60 seconds, Med lists all day
  folders, so a session that started earlier and runs again shows within a
  minute. Codex's archived sessions do not show.
- A session's reviews are listed in its thread. Codex threads that Med runs
  have Codex's thread ID, so their rollouts are that thread's. Med keeps an agy conversation's ID with its session
  (`owned-sessions.json`) in the same way.
- Codex's guardian reviews and subagents do not show
  ([Codex subagents](#codex-subagents)).

**Keep in Med** keeps a found session in the list however old it gets
(`POST /api/sessions/adopt`). It captures nothing: the thread shows the live
Changes of the checkout where the session works, and its reviews once the
agent hands them off with `med review create`. A row counts the Changes (the branch's changes since the base,
or the working changes on the base) until the first hand-off
(`src/host/checkout-changes.ts`), and marks a checkout that is shared: the
main checkout, or one where another tab's session works too. Keep in Med
opens the thread as a tab. For older sessions, an agent runs `med thread find` and
`med thread adopt`
([agent integration](AGENT_INTEGRATION.md#find-and-adopt-sessions)). These
reach every session on the computer, of any age, also Codex's archived ones
(`src/host/session-search.ts`). A search reads the first 64 KB of each
transcript once per change, and for Claude Code also the last 64 KB, where a
title that the user sets later goes. On a scratch home with 1,770 synthetic
transcripts (the size of a real history), the first search took 86 ms and
later ones 15 ms.

## Messages to adopted sessions

A thread that Keep in Med, `med thread adopt`, or a hand-off made names a
Claude Code session that Med did not start. A message to it
(`POST /api/reviews/:id/agent/messages`) goes one of two ways:

- **No process runs the session.** Med resumes it as a session that Med runs
  (`OwnedSessions.resume`: `claude -p --resume <id>` with `stream-json`) and
  sends the message as its next prompt. It resumes with the model and effort
  of the session's last reply ([model and effort](#model-and-effort-of-a-session-med-did-not-start)). Med keeps its record in
  `owned-sessions.json`, so it resumes after a restart too, and the thread
  shows the turn live.
- **Another process runs it**, such as Claude Code in a terminal or in the
  Claude app. Med cannot type there, and two writers would mix one
  transcript, so Med sends nothing: the host answers `409 session-elsewhere`.
  In place of the message box, one line has the agent's mark and where the
  session is open, by the process record's `entrypoint`, with the full
  sentence in its tooltip:

  | `entrypoint`                          | Line                | Tooltip                                                                 |
  | ------------------------------------- | ------------------- | ----------------------------------------------------------------------- |
  | `cli` (a terminal)                    | "In a terminal"     | "Claude has this session open in a terminal. Med can't type there."     |
  | `claude-desktop`, `claude-desktop-3p` | "In the Claude app" | "Claude has this session open in the Claude app. Med can't type there." |
  | any other, none, or no record         | "In another app"    | "Claude has this session open in another app. Med can't type there."    |

  The reader copies the comments into that session, or forks it in Med.

**Fork in Med** (at that line's end, and in `⌘K`) forks the session:
`claude -p --resume <id> --fork-session --session-id <new ID>`, with an ID
that Med chooses (`POST /api/reviews/:id/owned` with `fork`). The fork is a
session of the thread that Med runs, after the original in the thread's
sessions, so the thread follows it, and the message box opens on it. The
terminal or app keeps its session as it is. Unlike a question's fork, this
fork is not left out of the found sessions or session search.

**Fork from here**, under a Claude Code session's reply, makes a new thread on
the session's checkout (`POST /api/reviews/:id/sessions/:session/fork` with
`at`, the reply's message ID in the transcript). Its session is a fork as
above, with `--resume-session-at <at>`, so its history ends at that reply;
Claude Code keeps the lines up to the message with that ID. The thread is
named for the one it forks, with "(fork)", and opens as a tab in front. The
thread that it forks keeps its session. Only Claude Code forks at a message,
so only its sessions have Fork from here.

A fork has no transcript until its first prompt. Until then, its thread's
stream shows the transcript of the session that it forks, up to the fork's
message (its line's end), and earlier pages read that transcript too; the
fork's own transcript, which starts with the same lines, replaces it when the
first prompt writes it. Med keeps the fork's origin in `owned-sessions.json`
(`forkOf`, `forkAt`) until then, also across a restart.

### Changing effort during a Codex turn

The composer uses the settings reported by the running session. When the
app server offers the experimental `step_model_switching` feature and the
user has not configured it, Med can enable it for that thread. An explicit
opt-out stays off. This path does not write Codex's global configuration.

For a working session, `src/host/codex-runner.ts` sends
`turn/settings/update` with the active thread, turn and concrete effort.
Only a successful response for that active turn can mark it **Live**. If
the turn is unavailable, the selected model is for a later turn, or the
server cannot change effort here, the composer can show **Next turn**.
A rejected change surfaces the error. The holder checkpoint and replay
keep the selected model, effort and permission policy across reconnects.

Use `tests/host/owned-codex.test.ts` to exercise these transitions with the
simulated app server. The [composer guide](usage/threads.md#questions-and-agent-settings)
describes the controls and `Shift+Tab`.

### Model and effort of a session Med did not start

A session that Med resumes or forks goes on with the model and effort of its
last reply up to the point where it goes on. Med reads them from the
transcript, from the end back (`transcriptPoint` in
`src/host/agent-transcripts.ts`): each assistant line of Claude Code 2.1
holds `requestedModel`, Claude Code's name for the model with its context
window, and `effort`. Subagent lines and API errors do not count. Med starts
the agent with `--model` and `--effort`, and the message box's pickers show
them. A model's ID shows as the model of Claude Code's list that names it,
such as `opus` for `claude-opus-5-5` (Opus 5.5); an ID that the list does not
name stays as it is, as an extra choice.

A fork (Fork in Med, or Fork from here) is a new session, so it starts in
Med's mode for a new Claude Code session: Auto (`--permission-mode auto`, from
`AGENT_DEFAULTS` in `src/shared/owned-session.ts`), whatever the mode of the
session that it forks. Med's record of the fork holds the model, effort, and
mode from the start, so the fork has them after a restart too. The fork
measured below read its whole history from the cache in Auto and in Default
mode.

The prompt cache is the reason. A cache entry belongs to one model, and the
same system prompt and tools; a request on another model reads none of the
session's history from the cache. Claude Code 2.1.295 keeps the session's
model on `--resume` and `--fork-session` itself, but the pickers said
**Default**, and a change of setting could start the agent on another
model. Measured with Claude Haiku 5.5 on a two-turn session: a fork of the
whole session on its own model read 23,815 tokens from the cache and wrote
about 680; at another effort it read the same, so the effort does not change
the cache; on Sonnet 5.5 it read 10,481 (the shared system prompt and tools)
and wrote 13,874.

Med sets no system prompt: it passes the model, effort, and mode, and Claude
Code builds the rest. A session from the terminal keeps its whole cache. A
two-turn `claude` session in a terminal, forked as Med forks it (`-p` with
stream-json, Auto or Default mode), read all 39,867 tokens of its history from
the cache and wrote only the new message. A session that the Claude app runs
has the app's own instructions and tools, which only the app has, so its first
turn in Med writes the cache again.

**Detection** (`src/host/session-processes.ts`). Claude Code keeps a record
for each running process in `~/.claude/sessions/<pid>.json`. Med reads only
three fields: `sessionId`; `procStart`, which is the output of
`ps -o lstart= -p <pid>` with `LC_ALL=C` and `TZ=UTC` when the process
started, such as `Thu Oct 15 09:12:03 2026`; and `entrypoint`, the
process's `CLAUDE_CODE_ENTRYPOINT`. Claude Code 2.1 sets `cli` for `claude`
in a terminal, and the Claude app sets `claude-desktop`, or
`claude-desktop-3p` with another model provider. The other values that
Claude Code knows name an IDE (`claude-vscode`), the SDK (`sdk-cli`,
`sdk-ts`, `sdk-py`), Cowork (`local-agent`), an integration, or a remote
session; Med says "another app" for them. A record counts when its
`sessionId` matches, its process is alive (`kill(pid, 0)`), and `ps` gives
the same start time now, so a pid that the system gave to a newer process
does not count. Med's own agents and `--fork-session` processes (questions)
do not count. A process that starts the session by its arguments
(`--resume <id>`, `-r <id>` or `--session-id <id>`) also counts, in another
app; one that only mentions the ID, as `med thread wait claude-<id>` does,
does not. When Med cannot tell, as
for a record that it cannot read, the session counts as running in another
app: a shut message box is safe, and Fork in Med is still there; two
writers on one transcript are not safe. Med does not use Claude Code's messaging socket: Claude treats
those messages as another session's, not as the user's.

## Browser

- `data/session-store.ts` turns updates into thread items. An update replaces
  only the items that it changes, so memoized rows do not render again.
  Subagent updates go into the thread of their call.
- `components/session/SessionThread.tsx` renders the thread. Reads and
  searches in a row form one "Explored" group. An edit is a row with its file
  and its added and removed lines; its Pierre diff renders when the reader
  opens the row, as in Claude Desktop. A finished turn's work (the units
  between its prompt and its final reply, except errors) folds into one
  "Worked for" unit (`fold` in `thread-model.ts`). The unit opens its turn in
  place. The turn that
  runs does not fold. A turn can have more than one final reply
  (`finalReplies`): the last reply before the next prompt, the reply before
  the agent runs `med review wait` (in older sessions), and each reply that ended the agent's
  turn, because a background task's report starts more work without a
  prompt. A prompt longer than 16 lines shows its first 12 until **Show
  more**, and the height estimates fold it by the same rule. A prompt shows
  each run of quoted lines as a quote,
  as Claude does, and hides HTML comments such as reply markers
  (`prompt-blocks.ts`). Its images are 64 px square thumbnails; a click opens
  a viewer (`ImageThumbs.tsx`). A reply's web links are pills with their site's icon,
  as in Codex. Med fetches no icons: `site-icons.ts` holds the icons of common
  developer sites and matches a link by its host, or a self-hosted server by a
  word in its name, such as `github` or `sourcegraph`. Other sites show a
  globe. The thread opens at
  its end, in one step: it stays pending until its newest replies have their
  Markdown and their heights. Meanwhile a new workspace stays out of sight and
  the last one stays on screen (`WorkspaceViews`, at most 600 ms); a thread in
  the workspace on screen stays hidden. When the Session pane is open, the
  workspace shows when its thread is ready, and its diff fills in after: the
  review's diff and Git state wait for the painted thread (`lead`), so a large
  diff does not hold the thread on the main thread. The 12 most recent sessions keep
  their threads (`keptSessionStore`), and Med reads a session's first view
  ahead while the pointer rests on its thread, at the `⌘1`–`⌘9` key that
  opens it, and for the open workspaces that load in the background. Every
  thread in view in the sidebar that is not open yet, and the thread under
  the pointer, also loads out of sight under its workspace's id. While the
  browser is idle, each shows out of sight once, until nothing in it is
  pending and its DOM is quiet for two frames, and hides again with its
  state. Its first visit then shows that slot at once, as a revisit does
  (35 to 65 ms from the key to the painted thread on an M1 Pro, with real
  threads). The swap commits in the frame's `requestAnimationFrame`, so it
  paints in that frame. The title band swaps in that frame too: until then
  it keeps the pages and session controls of the workspace on screen, which
  keeps its own layout, rather than those of the one out of sight
  (`useInTitleBand`). A workspace out of sight runs its effects but takes
  no keys (`useWorkspaceShown`). The stream's own first view replaces the
  thread in one step. The
  view follows new items while the reader is at the end, through a resize
  observer on the thread (`thread-follow.ts`, after shadcn's MessageScroller
  and use-stick-to-bottom). The reader's first sign of a move up lets go at
  once, at the input, not at a later scroll event: a wheel up, a touch that
  drags the content down, an up key in the focused thread (↑, Page Up, Home,
  ⇧Space), a selection that the reader drags, or any move up while a pointer
  is down in the thread, as on its scroll bar. Text that streams in then
  cannot undo a small move or cancel a smooth scroll. A move up without such
  an input, such as the browser's clamp when the thread gets shorter, does not
  let go. The view follows again only when the reader moves down to the end
  (within 32 px of it), clicks **Latest**, or sends a message from Med; a view
  that rests a few pixels above the end stays there. A view that the thread
  lets go itself, as when a turn's work opens, follows again whenever it is
  at the end. A wheel or a key that
  goes to the end or past it follows at the input: the browser scrolls a
  wheel before it sends the event, and stops at the end as it was, which
  streamed text has moved on. The subagent view follows its thread by the
  same rules.
  The Background and Tasks docks sit under the thread. The Background dock
  lists only the tasks that run. A task that the dock saw run ends in its
  row: "Done" leaves after 3 seconds, and "Failed" stays until the reader
  opens it, hides the dock, or sends the next prompt (`med:background-seen`).
  With no row left, the dock is gone. A running task's time counts minutes
  (`Elapsed.tsx`); the turn's status line is the thread's one clock. The
  `med review wait` that older sessions ran is not a task: its row reads
  "Waiting for your message in Med" and does not spin. The dock stays closed as the reader left
  it; **Hide** keeps it hidden until a new task starts or a task fails.
- The turn recap (`TurnRecap.tsx`, `data/turn-recap.ts`) ends the thread of
  the latest session when its turn ended unseen. A turn is seen when it ends
  while the reader watches the session (the pane on screen, the workspace
  shown, the window visible), or when the reader presses **Review**, ×, or
  `Esc`. The browser keeps the end of the last seen turn by thread; turns from
  before its first visit count as seen. The facts come from the thread list:
  `changes`, and `turn.checks`, which `src/host/session-checks.ts` reads from
  the turn's tool calls (the last run of each check). A seen recap keeps its
  height out of sight until the next turn, so the thread does not move, and
  the Tasks dock stays hidden for that turn. Seen does not change the tab's
  unread mark or **Needs you**; a reply does.
- A subagent is part of its parent's session, not a session of its own: the
  host reads its transcript into the call that started it. When a session has
  subagents, a row of tabs above the thread holds **Main** and one tab per
  subagent, with a spinner while it works. A tab, **Open** on a subagent's
  row, or its task in the Background dock shows its whole thread over the
  session's. **Main** or Escape returns to the session where the reader left
  it; the arrow keys, Home, and End move between the tabs.
- A message from the composer shows in the thread at once, with "Sending…".
  The host keeps the browser's ID for it, so a retry after a lost answer does
  not send it twice, and two sends of one ID at the same time go once. While
  Med does not answer, as during a restart, the message stays "Sending…" and
  goes again for about 20 seconds; then it fails with "Med is not running". A
  failed send keeps the text with Retry and Discard. The browser keeps each
  session's unsent messages and its composer draft, with the paths of its @
  mentions, in `localStorage` (`data/outbox.ts`). After a reload, a message
  that was on its way goes again with its ID, and a failed one comes back with
  its reason. A message with more than 1 MB of images comes back without them,
  and says so. A message that waits says for what: "Queued for Claude's next
  step" while the agent works, or "Waiting for Claude to take it".
  When the agent takes the message, it replaces the agent's own copy in the
  transcript, so the turn before keeps its reply and its "Worked for" row.
- The message box, with the docks above it, floats over the thread's foot on
  a fade (`SessionThread`'s `footer`). The thread scrolls under it, so its
  scroll bar runs the pane's height; the box leaves the bar's 12 px column
  clear, and the thread ends with a spacer as tall as the box, so its last
  line clears it. The scroll bar is slim: a 4 px thumb on a clear track, 4 px
  in from the edge (`.med-slim-scroll`).
- The thread is a virtual list. Only the units within 1,200 px of the view
  render; spacers hold the height of the others. When less than 800 px stays
  rendered past an edge, the range moves in a task after the frame, so the
  frame does not wait for it. Only with less than 400 px does it move in the
  scroll event. A unit's height is its own from when it last rendered, or an
  estimate (`thread-heights.ts`). Browser scroll anchoring is off, because it
  would count the spacers. The list keeps the first unit that starts in view
  at its place when heights above it change or an earlier page arrives. A
  render that comes between the reader's scroll and its scroll event keeps the
  reader's place. Open rows keep their state when they leave the view and come
  back.
- `thread-heights.ts` estimates a unit from its text. Pretext measures the
  text with canvas and counts its lines; the file models the CSS around the
  lines (collapsing margins, list gaps, code blocks, tables, whose long words
  break where the renderer lets them, `markdown/breaks.ts`). A hidden sample
  of each part in the thread gives the fonts and sizes of the current theme,
  so a theme change moves the estimates. Inline code and bold use Pretext's
  rich-inline layout. Estimates for 930 units of a synthetic thread take about
  25 ms with no prepared text, and 2 to 5 ms at a new width. Prompts, prose
  replies, rows, and tables are exact or within 1 px for 93 to 100% of units
  in four themes; the sum is within 0.4%. Open edits are the weak part: 66%
  are exact, because the estimate does not know Pierre's hunks and
  separators. Edits are closed until the reader opens one, so this error
  stays small. A thread opens at its end, where nothing above the view
  needs an exact height: it renders the newest units that fill 1.25 window
  heights, with a quick estimate from the font size for every unit and the
  metrics of the last thread in the same theme. Once it has shown, idle
  time measures text, newest first, and the rendered range grows around
  the view. A prompt with more source lines than the fold renders only its
  first 17 lines until it opens, so its hidden text does not lay out. On a
  cold open of a long session this took Pretext from 17 ms to none.
- Replies render their Markdown in one worker, which takes several replies
  in one message and answers each, so the replies in view do not wait for
  the page between them (`brief-render.ts`). The theme goes to the worker
  once. A read ahead sends the newest replies when its first view arrives,
  before the thread renders. Two batches can be in flight: the page takes a
  batch's answers only when it is free, so replies read ahead while a
  workspace mounts do not wait for an earlier batch.
- Items without an ID take one from their kind and time, so they keep it
  when an earlier page builds the thread again.
- Once the review is idle, the Session pane mounts hidden: the thread
  streams, and its newest units and their Markdown render before the pane
  opens. A hidden thread does not load earlier pages.
- `data/sse.ts` parses the event streams. It finds line ends with `indexOf`,
  because the first event of a long session holds megabytes.
- `SessionMarkdown.tsx` renders replies in the brief's Markdown worker, with a
  separate cache of 200 results. A streaming reply has one render in flight;
  partial text is not cached. Replies, Question answers, guide summaries, and
  comments use this cache, and in them a single dollar is text, as in `$HOME`
  or `$3`; only `$$` starts math. Markdown files keep `$…$` math.
- `SessionPanel.tsx` is the sidebar: the stream, the status, and links. A link
  such as `src/summary.ts:5` opens the file in the review.
- `data/file-refs.ts` turns file references into links. `App.tsx` builds one
  index of the checkout's file list (the list that `⌘P` uses); a reference
  resolves against it, from the session's folder, by exact path or a unique
  suffix. Rendered replies get their links after the worker returns their
  HTML, once for each reply and index (`useFileRefBlocks` in `FileRefs.tsx`),
  so a long thread does no work again when it scrolls. Prompts and Question
  answers use the same index. Until the list loads, references stay as text;
  a link never waits for a request. The height estimates count a link as its
  name and lines (`refEstimate`). A link opens an ordinary file tab
  (`fileWorkspace.open` with `endLine`), so closing it shows the tab before
  it. The link marks its range
  (`.med-cited-line` in `FileEditor.tsx`, or the selected lines in a
  read-only view); the mark goes when you edit or leave the range.

## Replays and fixtures

The Elements page's **Agent session** section replays a real Claude Code
transcript (`components/elements/session-fixture.jsonl`). A transcript keeps
finished blocks, so `data/session-replay.ts` streams each reply in token-sized
chunks that end at the recorded time, at about 4 ms per character, and shows
each thought from its start. Waits over 4 seconds play shorter. A replay proves
the model and the renderer; it does not prove a transport.

`scripts/session-fixture.ts` makes a fixture from a transcript. It drops
attachments, system prompts, and signatures, moves the repository to
`/work/<name>`, and stops if the result still holds the user name, the home
directory, or an email address.

## Transcripts and ACP

ACP is not a file format. A client, such as an editor, starts the agent as a
child process and talks JSON-RPC over its stdin and stdout: `initialize`,
`session/new`, then `session/prompt`. The agent answers with `session/update`
notifications while it works, and asks `session/request_permission` before a
tool runs. Med runs Claude Code through `stream-json` and Codex through its
app-server, not through ACP adapters.

Med reads the transcripts of agents that Claude Desktop, a terminal, or Codex
runs. For those, two things differ from a real ACP connection:

- **Streaming.** A transcript gets a line for each complete block. Claude
  Code 2.1 writes the lines of a response together, when the response ends:
  while a response streams, its thinking included, the thread shows
  **Working** and no new text. Med shows replies as whole blocks; only the
  process that owns the agent sees token deltas (Claude Desktop runs Claude
  Code with `--include-partial-messages`).
- **Control.** A reader cannot prompt the agent, answer a permission request,
  or stop it. Med can resume a Claude session that no process runs, and then
  owns it ([messages to adopted sessions](#messages-to-adopted-sessions)).

To get both, Med can start the agent itself: Claude Code with
`stream-json`, or an ACP agent such as `opencode acp`
([owned sessions](AGENT_WORKSPACES.md#owned-sessions)). A Claude
session still feeds the thread from its transcript; Med adds the streaming
reply on top. Med logs an ACP session's updates and streams them from
`/sessions/:session/events` as for a transcript. The thread, the docks, and
the replay do not change.

## Spend and context

Under the message box, at its end as in Claude Desktop, a chip has the context
in use and the thread's spend; a click shows the gist: a bar, the tokens in
use and where compaction starts, and each model's cost. The session rail's
Context and Spend cards have the rest, and while the rail shows, the chip
does not: one window says the figures once. `GET /api/thread-usage` reads them
from the transcripts (`src/host/session-usage.ts`) and keeps its place in each
file, so the next call reads only the new lines.

- **Spend** adds up every request in the thread: each session's transcript and,
  for Claude Code, its subagents' (`<session>/subagents/agent-*.jsonl`).
  Claude Code writes each block of a response as its own line with the
  response's `usage`, so a response counts once by its message ID, as it does
  across a fork and its original. Each request is priced at list price from
  `src/shared/model-prices.json` (source URL and read date inside): input,
  output, 5-minute and 1-hour cache writes, cache reads, web searches, fast
  mode, US-only inference, and Haiku 5.5's long-context rate. GPT models have
  OpenAI's standard prices from the same file (URL and read date in its
  `openai` entry), with the long-context rate above 272K input tokens. Codex
  writes a `token_usage_record` for each response, priced on its own, and
  older rollouts a running total (`token_count`), priced by its growth; a
  subagent's rollout counts too. Codex's cache writes are priced at the
  30-minute rate. Gemini models have Google's prices (its `google` entry),
  with each price's date where it changes, such as Gemini 4 Carbon's on 1
  December 2026: a request pays the prices of its day.
  Antigravity Desktop records input, cached reads and output separately.
  Its conversation ID and step number identify each request. The thread's
  spend includes descendants linked in the Desktop index. The Usage page
  reads each conversation once independently of its place in the tree.
  For ACP sessions it runs, Med logs the counts as
  `token_usage` updates in the session's file (`owned-sessions.ts`): an ACP
  prompt result's `usage`, such as Antigravity's, is one turn at the
  session's model, which pays no long-context price; Med's bridge to Pi
  sends each request, with Pi's own price, which counts where Med's table
  has no price for the model ("Pi's own price for …"). Pi counts cache reads
  for every provider, and cache writes for Anthropic's models only; for
  OpenAI's, which charge for a cache write, it counts those tokens as input
  (Pi 0.73 too), so their cost is a little under the list price.
  A model that the table lacks, and that its agent prices not, shows its
  tokens and no price. An ACP agent that counts no tokens is listed as not in
  the total; a thread with no counted session shows no spend, since "$0.00"
  would say that it was free. The figure is an estimate: Claude Code also makes small requests
  that the transcript leaves out (titles, suggestions), so `/usage` reads a
  few percent higher. The note under the figures says only that it is an
  estimate at list prices, with the read date and a link to each price page.
- **Context** is the prompt of the session's last main request: its input,
  cache reads, and cache writes. The window is what Med's runner reports
  (`get_context_usage`), else the model's window in Claude Code (1M for the
  models with a native 1M window, else 200K). Where autocompact starts comes
  from the settings Claude Code reads, read only: `DISABLE_AUTO_COMPACT` and
  `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (from the environment of an agent that Med
  starts, or a settings file's `env`), `autoCompactEnabled`, and
  `autoCompactWindow`, where a window saved for the model under
  `modelSettings` wins over the top-level key in the same file. The local,
  project, and user files count in that order. With none, Claude Code's
  default shows as "about 967k" on a native 1M window, else the window's end.
  Med does not read managed settings, `--autocompact`, or a terminal's
  environment, so a session started with those can differ. Med's own
  setting (`claude.autoCompact`, [Settings › Agents](usage/settings.md#agents))
  is the variable for the sessions that Med starts, and the chip says so. A
  session whose process started before the setting changed runs without it,
  so after a turn that ends past it Med writes Claude Code's `/compact`; Codex
  likewise gets `thread/compact/start` (auto-compact.ts). **Compact now**, in
  the chip and the rail's Context, sends the agent's `/compact` as the
  thread's next message, after the turn that runs; Claude Code's and Codex's
  slash menus list it, as Pi's and Antigravity's own lists do.
  Codex's context is its last `token_count`; an ACP agent's is its last
  `usage_update` in Med's file, and a compaction after it waits for the next
  request. Pi compacts at its window less `compaction.reserveTokens` from its
  settings (16,384 unless they say otherwise), shown as "about"; Med's
  setting shows where it comes first.

## Session rail

A session pane at least 900 pixels wide shows the session rail at its right,
as Claude Desktop does (`SessionSidePanel.tsx`). It is a pane of plain
sections with a line between each: no cards. The sections, in order:

- **Thread**: the repository and the branch that the thread shows. A
  worktree goes by its repository's name and its branch; the rail shows no
  folder name, except for a session that works outside the registered
  repositories. While another place loads, the section keeps the last one. The repository's row opens the repositories (`⌘O`), and the
  branch's row the branches and worktrees (`⌘⇧G`). A choice shows inside the
  thread: its Changes, files, and search are that branch's (a branch that
  no worktree has shows its newest commit, from Git). Med reads the
  branch; it does not switch the branch of any checkout.
- **Agent**: the agent with its model and what runs it. The branch where the
  agent works has a row here only while it is not the branch that the thread
  shows, with its repository when that is not the thread's either: the rail
  names one branch once. While the thread shows another place, the branch's
  row shows the agent's branch in the thread.
- **Reviews**: what the session handed off to read, newest first, with the
  one on screen marked. A row shows that review. A dot marks a review whose
  latest version you have not opened; it goes once the review shows. A review
  that loads behind the session, out of sight, stays unread (`readVersions`).
- **Pull requests**: each pull request of the thread, with its number; its
  mark has the colour of its state, and the tooltip says the state. A row
  opens that pull request's own page. A review that Med captured from a pull
  request's link is listed here, not under Reviews (`fromPull`).
- **Background**: the dock moves here from under the thread, through a
  portal from the thread, so a task still scrolls the thread to its call.
- **Subagents**: the tabs over the thread move here the same way, as a list
  of rows with each subagent's state; the arrow keys go down and up the list.
- **Spend** and **Context** ([above](#spend-and-context)).

The thread's column has Claude Desktop's 768 pixel text measure
(`session-styles.ts`). 900 pixels is a 540 pixel column, 30 pixels at each of
its sides, and the rail's 300: beside the rail the column narrows to the room
that is left, as Claude Desktop's transcript narrows beside its session rail.
In a narrower pane, the rail and its button are gone, the subagents are tabs
over the thread again, and a chip under the message box shows the context
and spend. Beside the rail there is no chip: the rail's Spend and Context say
both. The
header's list button, `⌘⌥⇧B`, or **Hide session rail** in `⌘K` closes it, and
Med keeps that choice (`med:session-panel`).

What the thread shows is apart from where the agent works (`origin`, `view`,
and `follow` in `src/web/data/controller.ts`). The view starts at the
agent's checkout. After that, the agent's moves to another branch, worktree,
or repository do not move it; only the first place of an agent that had none
opens. The reader's pick (`selectBranch`, `selectWorktree`) is the view
until a review shows again: then the review's place leads. The pick is in
the page's memory only, so a reload of the window drops it.

Spend, Context, and Subagents fold and unfold from their titles, as Claude
Desktop's sections do, and Med keeps each one's choice for every thread
(`med:session-panel-cards`). Each starts folded, on one line: Spend with its
total, Context with the share in use and a small meter, Subagents with how
many there are and how many work. Open, Spend has each model's cost with its
tokens under it; Context has a bar of what fills the window, and under it
the details.

For a Claude session that Med runs, Context shows what Claude Code's
`/context` shows, from its `get_context_usage` reply, which Med asks for when
the session starts and at each turn's end (`contextBreakdown` in
`owned-session.ts`): each part in use, largest first, with its tokens and its
share of the window, then the autocompact buffer and the free space; the
deferred tools, which load only when the agent uses them, apart and without
a share; and lists that open in place, of the MCP tools by server, the memory
files, the custom agents, and the skills. Med keeps none of the reply's
account usage. For a session that Med finds, Context shows the transcript's
reading, with where the window and the compaction point come from.

## Limits and next steps

[Agent workspaces](AGENT_WORKSPACES.md) records the design and the remaining
work.

- The sidebar shows the tabs: sessions recorded with saved reviews, and the
  [found sessions](#found-sessions) that are open. Branch workspaces have no
  session.
- Subagent threads render whole, inside their call and in the subagent view;
  they are not virtual lists.
- Estimates of open edits miss Pierre's hunk separators. A wrong estimate
  costs only a move of the units below it when the edit renders.
- Not shown yet for attached sessions: permission requests (owned sessions
  show them), questions that the agent asked the user, and the
  dev servers that Claude Desktop starts from
  `.claude/launch.json` (the Background dock shows servers that the agent
  started in a shell).
