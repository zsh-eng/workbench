# Keyboard shortcuts

Press `?` outside a text field for **Keyboard shortcuts**. While typing,
press `⌘K` and choose **Keyboard shortcuts**. Search by action or key, such
as `file` or `cmd shift k`. Enter runs a command. Shortcuts for editing,
sending, and starting a thread are reminders only.

In `⌘K`, use **Switch thread** for open threads and drafts. Choose
[Resume thread](threads.md#resume-a-local-conversation) for a local agent
conversation of any age. Tab opens the list, Enter opens a result and
Backspace with an empty query returns to commands.

On Windows and Linux read `⌘` as Ctrl and `⌥` as Alt. The browser may keep
some keys, including `⌘O` or `Ctrl+Tab`. Use the command palette in that case.

In a conversation, `⌘F` selects the current Find query again. Enter
steps to an older match and Shift+Enter to a newer one. With one match,
Enter brings it back into view after you scroll away. Escape
dismisses Find first, even if you moved back to the message box. With
the conversation focused, use brackets and braces to move between
messages and prompts. Use whichever keys produce those characters on
your layout. Scrolling cancels a pending jump into older messages.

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
| Thread            | Toggle the panel or expand it                         | `⌘⇧B` or `⌘E`                                       |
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
| Files             | Find within an open file, toggle Markdown source      | `⌘F`, `⌘⇧V`                                         |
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

## Classic window

Classic has its own tabs, editable files, Commit page, and pane commands.
Its `?` guide starts in the active context.

| Action                                 | Shortcut                     |
| -------------------------------------- | ---------------------------- |
| Command palette                        | `⌘K`                         |
| Find a file                            | `⌘O`                         |
| Search file contents                   | `⌘⇧F`                        |
| Find in diff, page, file, or thread    | `⌘F`                         |
| Find in a file, in Vim                 | `/` / `?`                    |
| Find's case / whole word / expression  | `⌥C` `⌥W` `⌥R`               |
| Open a repository                      | `⌘⌥O`                        |
| Symbols in this file                   | `⌘⇧O`                        |
| Open a branch or worktree              | `⌘⇧G`                        |
| Open tab 1–9                           | `⌘1`–`⌘9`                    |
| Next tab that needs you, or new        | `⌘0`                         |
| Close tab / reopen closed tab          | `⌘⌥W` / `⌘⌥T`                |
| Move the focused tab                   | `⌥↑` / `⌥↓`                  |
| Switch, or search archived threads     | `⌃Tab`                       |
| Toggle the sidebar / review            | `⌘B` / `⌘⇧B`                 |
| Toggle a page's sidebar / session rail | `⌘⌥B` / `⌘⌥⇧B`               |
| Next permission mode (message)         | `⇧Tab`                       |
| New thread (`⌘N` in the installed app) | `⌥N` or `⌘N`                 |
| Focus the next pane                    | `⌘⌥←`                        |
| Move the focused pane                  | `⌘⌥⇧←`                       |
| Expand the review (or session in use)  | `⌘E`                         |
| Balance the panes                      | `⌘⌃=`                        |
| Review / Changes / Commit / Files page | `⌥1` / `⌥2` / `⌥3` / `⌥4`    |
| Back / Forward                         | `⌃-` / `⌃⇧-`, or `⌘[` / `⌘]` |
| Comment on selected lines              | `c`                          |
| Comment on a file's lines, in Vim      | `gc`                         |
| A name's definition, in Vim            | `K`                          |
| Next / previous guide segment          | `j` / `k`                    |
| Next / previous excerpt or reply       | `]` / `[`                    |
| Next / previous prompt, in the thread  | `}` / `{`                    |
| Peek at a thread in the sidebar        | Hold `Space`                 |
| Resume search                          | `⌥R`                         |
| Show tab 1–4 under the file / the last | `⌥5`–`⌥8` / `⌥9`             |
| Previous / next tab                    | `⌘⇧[` / `⌘⇧]`                |
| Toggle gutter blame                    | `⌥B`                         |
| Close the file or Search               | `⌥W`                         |
| Close all files in the workspace       | `⌥⇧W`                        |
| Close other files                      | `⌥⇧O`                        |

In a thread, `⌘⌥O` and `⌘⇧G` show the repository, branch, or worktree inside
the thread; `⌘↵` in the picker opens a new workspace.

Close actions keep the Changes tab and other workspaces. `⌥1`–`⌥4` are always
the same pages; a pull request's page takes Commit's number. `⌥5`–`⌥8` count
the tabs under the file, Search first. A browser can take some
shortcuts first; the command palette has the same actions.

## Commit page

In Classic, press `q` to open or leave the Commit page
([Commit and push](edit-files.md#commit-and-push)). Its keys work while the
focus is not in a text field.

| Action                                     | Shortcut            |
| ------------------------------------------ | ------------------- |
| Next / previous file, or hunk in its hunks | `j` / `k`           |
| Stage or unstage the file or hunk          | `Space`             |
| Go into the file's hunks / back to files   | `Enter` / `Esc`     |
| Discard the file or hunk, after asking     | `d`, then `d` again |
| Discard only unstaged changes, after `d`   | `u`                 |
| Stage or unstage every file shown          | `a`                 |
| Open the file                              | `o`                 |
| Filter the files                           | `/`                 |
| Write the commit message / commit          | `c` / `⌘↵`          |
| Push the branch                            | `⇧P`                |
| The page's keys                            | `?`                 |
