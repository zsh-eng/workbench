# Threads

A thread brings an agent session and its reviews together.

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

A rotating ring on the right means the agent is working. A reply arrow
means it needs you. A blue dot marks an unread update. The ring stays
still when you prefer reduced motion.

A coloured icon on the left means Med detected an outside writer for
Codex, Claude Code or Antigravity. The icon can remain while the agent is
idle. Pi has no equivalent writer check in Med.

A thread with comments that you wrote and have not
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

Choose [Resume thread](#resume-a-local-conversation) to search local history.
**Open in another app** means Med detected a writer on this machine.
A Codex or Antigravity lock or a matching Claude process can trigger it. Med cannot
identify who is looking at a thread. You can read and draft. A message
requires an explicit send after the other app releases the session.

### Follow a Codex turn

While Codex works, its public progress messages appear between commands.
The active label brightens from left to right. When the answer arrives,
expand **Worked for** to read those steps again. Failed calls stay visible.

### Read a comment on an answer

Med shows a card above the request when the transcript contains a ChatGPT
Desktop response annotation or starts with T3 Code assistant quote links.
Hover, tap or press Enter on a card or a numbered Codex reference to read
the passage and comment. Escape closes it.

Antigravity quotes appear inline with the words around each selection.
Open a quote to see the full passage. Med only fills in a quote when it
can match the selection to an earlier reply in the loaded transcript.
Claude Desktop artifact comments show the comment and its location.
Expand **Original prompt** for the full context.

This works across agents when the original formatting survives. Plain text
stays plain, and comments stored only in another app stay there.

### Read imported messages and files

**Resume thread** searches local session history. One desktop app can
write to multiple agents’ histories. Med uses the saved records to match
attachments and reports, even if the model changed mid-conversation.

- Open a thumbnail for the full image. Use the player in a message to play,
  seek or view a supported video in full screen. Clips start paused.
- ChatGPT and Claude can supply a small embedded clip or a video in the
  session’s registered checkout. Antigravity Desktop can also keep a video
  in that conversation’s upload folder. Which clips play depends on the
  browser and the data saved by the app.
- Other attachments show their filenames when available. **Preview unavailable**
  can mean the file moved, the browser cannot play it or the original app kept
  it outside the allowed folders. Med does not fetch remote attachments.
- Expand a message group to see updates to or from the same agent.
  Some histories record only the recipient or an encrypted message.
  In those cases Med can show the delivery but has no readable text.
- A message does not guarantee that the other agent’s history is available.
  Med adds a tab only when it can associate a child transcript with the task.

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

Open `⌘K` and choose **Resume thread**. **Desktop apps** lists local agent
threads that Med can identify as coming from ChatGPT, Claude or Antigravity.
The icon shows the app that recorded the session. It does not say which app
can send messages now. Opening a result in Med does not open that app.

Press Tab or click **Desktop apps** to switch to **All local** without losing
the query. This includes terminal sessions, Pi and sessions with no known
app. Tab again returns to desktop results. The command line always searches
all local sources.

Search by app, agent, project, folder,
title, first prompt or session ID. The most recently changed sessions come
first. Type more to narrow the first 50 matches. Use the arrow keys and Enter
to open one. Backspace with an empty search returns to commands. Escape
dismisses the palette without keeping a session.

**Switch thread** lists open threads and drafts. When signed in,
Antigravity can list CLI conversations through ACP in **All local**. Register the original
project before resuming one. Use `med thread adopt agy:<id>` from the CLI. Recent matches appear while Med searches
older files. Med also asks
the local Codex app server for active and archived threads. This includes
Desktop history available through that server, even when Med cannot find
a transcript file. It does not sync your account. Open a result to restore
its tab or keep it in Med. Use **Load earlier messages** to read further back.

On this computer, **Resume thread** also finds Antigravity Desktop
history for a single registered project. These results say **Read only**.
They open a snapshot of the local transcript. Continue the conversation
in Antigravity Desktop and reload Med to see new messages.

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

Use the tabs above the transcript to switch between **Main** and a subagent.

**Sources**, **Archived**, and **Dashboards** open in the main area. Click the
same sidebar entry again to return to the thread. In **Archived**, filter by
title, repository, or branch and click **Restore** to reopen a thread.
