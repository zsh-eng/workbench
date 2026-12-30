# Med for agents

Run `med <command> --help` for full flags and `med docs reference` for the
complete contract.

## Hand off a change

```sh
med review repos [--repo <root>] [--json]

# Uncommitted work (add --paths <files> in a shared checkout)
med review create --key <task> --title "Fetch retries" --repo <root> --working --guide -
# Commits on main
med review create --key <task> --title "Fetch retries" --repo <root> --base <start> --head HEAD --guide -
# Feature branch
med review create --key <branch> --title "Fetch retries" --repo <root> --base main --head HEAD --merge-base --guide -
```

- Reuse `--key` across rounds so each `med review create` adds a version (it
  defaults to the branch name). Use `med review update --key <task> --guide -`
  only to fix the guide of an already-captured version.
- `--title`: 2–4 words naming what the task builds (no repo name or
  "review"/"changes").
- Ask the user before running `med add` for an unregistered repo.
- Follow any CLI advice as printed (it preserves `--port` and `--state-dir`).
- Paste the printed Markdown link in your final message; never invent a link or
  print Med's token.

## Guide format (`--guide -`)

Optional for tiny diffs; one segment with one sentence is a valid guide.

```json
{
  "summary": "Why the change exists, then what it does (Markdown).",
  "segments": [
    {
      "title": "Retry policy",
      "area": "core",
      "summary": "Why this part exists, and what to check.",
      "files": ["src/http.ts", "src/retry/"],
      "comments": [
        {
          "file": "src/http.ts",
          "line": 42,
          "endLine": 58,
          "kind": "risk",
          "body": "Callers now wait up to 7 s before an error."
        }
      ]
    },
    { "title": "Tests", "area": "tests", "files": ["test/**"] }
  ]
}
```

- Group by intent (usually 1–5 segments), ordered core → supporting → tests →
  generated/lockfiles/formatting last. Every changed file belongs in exactly
  one segment (`files` accepts paths, `dir/`, and globs).
- Titles ≤ 4 words; summaries 1–3 sentences (Markdown, `mermaid`, `chart`, or
  repo-relative image paths).
- `kind`: `note`, `suggestion`, `risk`, `question` (omit `line` for file-level;
  `side: "old"` for removed lines). `"critical": true` marks high-risk segments.
- `area`: `ui`, `api`, `core`, `data`, `cli`, `security`, `tests`, `docs`,
  `examples`, `deps`, `build`, `scripts`, `config`, `i18n`, `assets`, `other`.
- Pass `--generated <path|glob>...` for custom generated files.

## Make the hand-off easy to follow

Write file references as inline code relative to the checkout. For example,
`src/index.ts:42-46` opens the file with that range selected. Escape brings
the reader back to the citation. Include the folders to distinguish files
with the same name. **Find file** (`⌘⇧K` or `⌘O`) also accepts `src/index.ts:42`. `⌘⇧F` searches working files, including local edits.
A review can show an older snapshot. Identify the revision when it matters.

Use a complete `mermaid` fence for a diagram and give its main takeaway
in text. Med waits for a complete block while a reply streams. Its **Copy**
menu offers PNG, SVG, and Mermaid source. **Full screen** opens a lightbox.

A **New** draft belongs to this browser profile and Med address. The CLI
cannot list it or resume it. `med thread list` shows threads that already
exist. An unfinished comment or reply is private to the current window.
If the inbox rejects a reply or doesn't confirm it while the reader starts
another, **Review unsent reply** shows the earlier message. An unconfirmed
reply may already be in the inbox. Leave retry to the reader. If delivery
fails after acceptance, the message stays in the thread marked **Not sent**.

## Several repositories (`--manifest -`)

```sh
med review create --key <task> --manifest - <<'MANIFEST'
{
  "title": "Profile endpoint",
  "targets": [
    { "repo": "/abs/path/app", "comparison": { "kind": "working" } },
    { "repo": "/abs/path/server",
      "comparison": { "kind": "range", "base": "main", "head": "HEAD", "mergeBase": true } }
  ]
}
MANIFEST
```

Comparison kinds: `commit`, `range`, `working`, `staged`, `unstaged`. Optional
`"guide"` field holds the guide JSON.

## Comments, PRs, and threads

- **In a Med thread (`MED_SESSION=owned`)**: `MED_THREAD_KEY` and
  `MED_THREAD_REPO` supply defaults; replies arrive as new turns. Forked
  sessions start in Auto permission mode.
- **Outside Med**: end your turn with the link; Med resumes closed sessions
  with the user's comments. Subagents return the link to their parent.
- **Replying**: check current source first, answer questions inline with
  `med reply <id> <<'END'` (`--resolve` for comments on files outside the
  review diff), apply requests, and hand off a new version with
  `med review create`.
- **PRs (only when asked)**: `med pr template --repo <root>`, `gh pr create`,
  then `med review update --key <task> --pr <url>` (or `med thread pr <id> <url>`).
- **Threads**: `med thread list|open|close|send|pr|wait|find|adopt` and
  `med open <file> --line N`. Act only on threads the user names; use
  `med thread wait` rather than polling `list`.
