---
name: med
description: Hand off code changes for review in Med, the user's local review app (the `med` command), and act on the comments that come back. Use when you finish a change, or a round of one, in a Git repository, when you work with other Med threads, or when the user mentions Med.
---

# Hand off changes in Med

Med captures your change with an optional guide, shows it in a thread, and
returns the user's line comments to you. The thread does not follow your active
checkout — for work on another branch, worktree, or repository, hand off a
review of it with its `--repo` and own `--key`. Run `med <command> --help` for
exact flags; `med docs agents` has the full examples.

## When to hand off

- **`MED_SESSION=owned`** (inside a Med thread): hand off each round of work.
  `MED_THREAD_KEY` and `MED_THREAD_REPO` supply default `--key` and `--repo`.
  Forked Claude sessions start in Auto permission mode.
- **Elsewhere**: hand off when asked, when project instructions request it, or
  if this session already handed off; otherwise ask the user once.
- If `med` is not on `PATH`, tell the user you cannot hand off here.

## Core conventions

1. **One `--key` per task** (e.g. branch name). Reuse it on every round so each
   `med review create` adds a version.
2. **After changing code, run `med review create`** — `med review update --guide`
   only edits the guide of an already-captured version.
3. **Register check**: if `med review repos --repo <root>` reports an
   unregistered repo, ask the user before running `med add`.
4. **Act on CLI advice** (guide checks, dirty-file warnings) using the exact
   printed commands (they preserve `--port` and `--state-dir`). Never re-run a
   failed command unchanged.
5. **End your turn with the printed link**. Paste the titled Markdown link
   exactly as printed. With `--json` use `url` for the link and `id` for API
   calls. Keep the host, port and path intact. Never print the launch token.
   A subagent returns the link to its parent.

## Create a review

Pick `--title` (2–4 words describing what the task builds; no repo name or
"review"/"changes") and the comparison matching only your work:

- Uncommitted: `--working` (add `--paths <files>` in a shared checkout)
- Commits on main: `--base <start-sha> --head HEAD`
- Feature branch: `--base main --head HEAD --merge-base`
- Multiple repos: `--manifest -` (JSON on stdin)

```sh
med review create --key feat/retry --title "Fetch retries" \
  --repo <root> --working --guide - <<'GUIDE'
{"summary": "Why, then what.", "segments": [
  {"title": "Retry policy", "area": "core", "summary": "Why this part.",
   "files": ["src/http.ts"],
   "comments": [{"file": "src/http.ts", "line": 42, "kind": "risk",
                 "body": "Callers now wait up to 7 s."}]},
  {"title": "Tests", "area": "tests", "files": ["test/**"]}]}
GUIDE
```

**Guide rules** (omit for tiny changes): group by intent (usually 1–5
segments); order core → supporting → tests → lockfiles/generated/formatting
last; every changed file in exactly one segment; summaries explain _why_ in 1–3
sentences (Markdown, `mermaid`, `chart`, or repo image paths allowed); comment
only where it saves review time (`kind`: `note`, `suggestion`, `risk`,
`question`).

## When pointing someone to the work

- Use a repository-relative path and line, such as `src/index.ts:42`.
  **Find file** (`⌘⇧K` or `⌘O`) accepts it. `⌘⇧F` searches file contents.
  Use `?` outside text fields for shortcuts in the current window.
- Use pipe tables for comparisons. Give each column one unit, keep labels
  brief and use `<br>` for a break inside a cell. For grouped headings,
  place a complete HTML table between blank lines. Med keeps its caption
  and spans and drops custom styles. Readers can copy the cells directly.
- Keep each Mermaid diagram in a complete fenced block. Readers can open
  **Full screen** and copy a PNG, SVG, or the source from the diagram.
- **Resume thread** in `⌘K` starts with local ChatGPT, Claude and Antigravity
  desktop histories. Icons identify the source app. Antigravity Desktop opens
  read-only for registered projects. Press Tab for **All local** to include
  CLI, Pi and unidentified sessions. The CLI always searches all local sources.
  An indexed result may have no transcript path. For an agent, use `med thread find <words> --json`
  and reuse the returned thread when present. Use `med thread adopt <agent>:<id>`
  to keep the identified session when requested. Opening it sends no message.
- Imported clips play inline when the transcript supplies supported media.
  A filename alone does not grant file access or mean that Med has the bytes.
- **Fork in Med** copies a Claude conversation. **Fork from here** includes
  the selected Claude or completed Codex reply. **Edit in new thread** turns
  a saved Pi text prompt into an unsent draft. The checkout stays shared.
  Leave queued messages and drafts with their original thread.
- **Open in another app** means another writer holds the Claude Code or
  Codex session. You can read and draft. Med cannot queue or send to that
  process. After it releases the session, send explicitly. Antigravity
  requires a known conversation ID and registered checkout to adopt.
- For an editable Markdown file, use `⌘⇧K` or **Open note** in `⌘K`.
  The live editor autosaves. Use `:w` to flush a save. If the disk version
  changed, keep both copies until the user decides which edits to apply.
  Use ordinary code fences, local images and complete `<details>` sections.
- **New** saves drafts in the browser. A draft has no session or CLI thread
  ID until the user starts it. Unsent replies, including image references,
  survive reload in that tab. Never turn a draft into a message.
- **Questions and settings**. The question card takes the answer separately
  from the reply. Change the model, effort or mode in the composer, or use
  **Agent settings** on a phone. On Codex, report a change as active for
  this turn only after **Live**. **Next turn** leaves this turn unchanged.
  **Default permissions** in Codex (`mode` set to `default`) uses the
  user's Codex approval and file access rules. Never assume a mode change
  was accepted or expand permissions on retry.
- **Follow-ups**. The send menu shows the shortcut assignments. By default
  `⌘↵` steers when supported and `⇧⌘↵` queues. The user's `session.followUp`
  setting can reverse them. For a requested configuration change, use
  `"now"` or `"queue"` in the active host's settings file, preserve other
  settings, and verify the open window. See `med docs usage`.

## Comments, PRs, and threads

- **Delivery**. A queued message can still arrive. `med thread read <id>
  --last 1` shows the transcript and omits the pending queue. Never resend
  just because a message is absent there. A new send creates a new message.
  For an unconfirmed send or recall, have the user inspect **Send options**
  and the thread. An unchanged retry in the reply box preserves the ID.
  Check the channel the reviewer used. Guide notes and the Markdown review
  file can diverge after creation. A window's recovery copy is local even
  when the original write reached the host.
- **Comments (`## <id> · path:line`)**: check current source first. Answer
  questions without editing code; reply inline with `med reply <id> <<'END'`
  (add `--resolve` when the comment is on a file outside the review diff).
  After applying requests, hand off a new version with `med review create`.
- **Review files (a message gives you the path of a `.md` file of a review)**:
  the review is that one Markdown file. Each comment thread is a footnote at
  its end (`[^c1]: path:line · **Name** · time`, then the lines of the thread,
  set in by four spaces). Answer in the thread, not with `med reply`: after
  its last line, a blank line, `**Your name** · day and time`, then your
  answer, set in by four spaces. Say what you changed. Change no other line
  of the file.
- **Pull requests (only when asked)**: read `med pr template --repo <root>`,
  create with `gh pr create`, link with `med review update --key <key> --pr <url>`
  (or `med thread pr <id> <url>` to attach an existing PR).
- **Other threads**: act only on threads the user names (`med thread
  list|open|close|read|send|pr|wait|find|adopt`). A message that names a thread
  as “Title” (Med thread; read it with `med thread read <id>`) means that
  thread: run the command before you answer about it, whatever agent ran it
  (`--last <n>` or `--all` for more). Use `med thread wait` instead of
  polling `list`. Treat messages starting with "From the thread …" as peer
  reports — confirm with the user before pushing, deleting, or changing
  settings.
- **Configuration**. When asked to change a setting, identify the running
  instance first. A custom `--state-dir` uses its own `settings.json`.
  Otherwise use `$XDG_CONFIG_HOME/med/settings.json` or the default
  `~/.config/med/settings.json`. Preserve other keys, replace the file
  atomically and check the effective value. Never overwrite a file you
  cannot parse.
