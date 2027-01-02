# Keyboard shortcuts

Press `?` outside a text field for **Keyboard shortcuts**. While typing,
press `⌘K` and choose **Keyboard shortcuts**. Search by action or key, such
as `file` or `cmd shift k`. Enter runs a command. Shortcuts for editing,
sending, and starting a thread are reminders only.

In `⌘K`, use **Switch thread** for open threads and drafts. Choose
[Resume thread](threads.md#resume-a-local-conversation) for a local agent
conversation of any age. Tab opens the list. Inside Resume, Tab switches
between **Desktop apps** and **All local** while keeping your search.
Enter opens a result. Backspace with an empty query returns to commands.

On Windows and Linux read `⌘` as Ctrl and `⌥` as Alt. The browser may keep
some keys, including `⌘O` or `Ctrl+Tab`. Use the command palette in that case.

In a conversation, `⌘F` selects the current Find query again. Enter
steps to an older match and Shift+Enter to a newer one. With one match,
Enter brings it back into view after you scroll away. Escape
dismisses Find first, even if you moved back to the message box. With
the conversation focused, use brackets and braces to move between
messages and prompts. Use whichever keys produce those characters on
your layout. Scrolling cancels a pending jump into older messages.

In a thread, choose **New tab** in the command palette to browse the
[workspace](layout.md#workspace-tabs). With a tab focused, Left and Right
switch tabs, Home and End select the first and last, and Delete closes the
selected tab. In split view, `⌘F` searches the pane you’re using.

## Current window

| Where             | Action                                                | Shortcut                                            |
| ----------------- | ----------------------------------------------------- | --------------------------------------------------- |
| Window            | Commands, thread titles and drafts                    | `⌘K`                                                |
| Window            | New thread                                            | `⌥N` outside text fields, `⌘N` in the installed app |
| Window            | Back or forward                                       | `⌘[` or `⌘]`, also `⌃-` or `⌃⇧-` on Mac             |
| Window            | Toggle the thread list                                | `⌘B`                                                |
| Thread list       | Filter, then open the first match                     | `/` then Enter                                      |
| Thread list       | Move, choose, open actions, pin or unpin              | `↑` `↓`, Enter, `⇧F10`, `P`                         |
| Sidebar pages     | Focus, move, jump to either end, open                 | Tab, arrows, Home or End, Enter or Space            |
| Focused divider   | Move left or right, reset                             | `←` or `→`, Enter                                   |
| New               | Start the thread or leave the draft                   | `⌘↵` or Escape in the task                          |
| Thread            | Find text, review the latest hand-off                 | `⌘F`, `⌥↵` when offered                             |
| Conversation      | Previous or next message                              | `[` or `]`                                          |
| Conversation      | Previous or next prompt                               | `{` or `}`                                          |
| Message           | Focus the conversation, return to writing             | Escape, then Enter                                  |
| Thread            | Show Review or Changes                                | `⌥1` or `⌥2` outside text fields                    |
| Thread            | Toggle the workspace or expand it                     | `⌘⇧B` or `⌘E`                                       |
| Message           | Insert a line break                                   | `⇧↵`                                                |
| Message           | Mention, choose a suggestion, send                    | `@`, Tab or Enter, Enter                            |
| Message           | Send even with suggestions open                       | `⌘↵`                                                |
| While working     | Send at the next step, queue for next turn            | `⌘↵`, `⇧⌘↵` by default                              |
| Empty message box | Recall the last editable item at the end of the queue | `↑`                                                 |
| Message           | Cycle available permission modes                      | `⇧Tab`                                              |
| Agent question    | Choose an answer from the card or empty box           | `1`–`9`                                             |
| Send options      | Move, choose, dismiss                                 | `↑` `↓`, Enter, Escape                              |
| Files             | Find a file by name, search its contents              | `⌘⇧K` or `⌘O`, `⌘⇧F`                                |
| Files             | Symbols in the file or project                        | `⌘⇧O`                                               |
| Files             | Find within an open file, save a Markdown note        | `⌘F`, `⌘S`                                          |
| Files             | Resume search, close file                             | `⌥R`, `⌥W` outside text fields                      |
| Diagram           | Copy as image, SVG or text from Copy                  | `I`, `S` or `T`                                     |
| Menus and pickers | Move, accept, dismiss                                 | `↑` `↓`, Enter, Escape                              |
| Commands          | Enter a list, return from its empty query             | Tab, Backspace                                      |

Escape closes the frontmost control first. For example, close Find, then
the file, then leave the draft. Use **Stop** to interrupt a running agent.
On Mac, Control keys such as `⌃B` and `⌃K` keep their text-editing behavior.

When the agent supports both [follow-up actions](threads.md#send-now-or-queue-a-follow-up),
search for “follow-ups” in `⌘K` or use [Settings](settings.md#files-and-sessions)
to swap them. The guide and send menu show the current assignments. Plain
Enter in a reply uses the primary action unless you are choosing a suggestion
or submitting a completed set of answers. On the New page it adds a line.

## Editing notes

Press `i` to insert, Escape to return to Normal mode, and `:w` or `⌘S`
to save. Use `:wq` to save and close. See [Markdown](markdown.md).
