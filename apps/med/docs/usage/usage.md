# Usage

**Usage**, at the foot of the sidebar (or `/usage`), shows what your agents
spent over a range of days: **Today**, **7 days**, **This month**, **Last
month**, or **Custom** with two dates. The address keeps the range, such as
`/usage?range=last-month` or `/usage?from=2026-10-01&to=2026-10-15`.

- The total, the requests, the tokens, and the share of prompt tokens that a
  cache served.
- Each day's spend as a column, split by agent. Hover or focus a column for
  its amounts. A range past three months shows months.
- The tokens by kind: input that no cache served, cache writes, cache reads,
  and output.
- **Agents** and **Models**: requests, tokens, and spend, largest first. A
  model that more than one agent ran names them, such as Opus 5.5 in Claude
  Code and in Pi.

## What it counts

- Claude Code's transcripts on this Mac (`~/.claude/projects`), with their
  subagents'. Claude Code copies requests into other files: a resumed or
  forked session starts with its original's, and a subagent's file can be in
  two sessions' folders. A request counts once, by its message ID.
- Codex's rollouts (`~/.codex/sessions`, and `archived_sessions`), each
  response by its usage record or its running total. The Mac app and Node
  22.15 or later can also read compressed rollouts (`.jsonl.zst`).
- Pi's sessions (`~/.pi/agent/sessions`, or under `PI_CODING_AGENT_DIR`),
  whether Med ran them or not, each assistant message a request. A forked
  session copies its original's messages, and each counts once.
- Antigravity Desktop conversations with local transcripts under
  `~/.gemini/antigravity/brain`, including subagents. Each conversation's
  step number counts once, even if Desktop keeps both a short and a full
  transcript. Checkpoints without a model contribute tokens only.
- ACP sessions run by Med, including the Antigravity CLI, from the
  `token_usage` updates in `<state>/sessions/<id>.jsonl`. Med skips the
  CLI's separate transcript store to avoid counting these sessions twice.

Days are the Mac's days. Each request pays the list prices of its day, as in
a thread's spend ([Spend and context](../SESSIONS.md#spend-and-context)). A
model without Med's price takes the agent's own where it gives one, as Pi
does, and the page names it; a model with neither counts its tokens, not its
cost.

Med prices each request before adding it to the local hour, agent and
model. The chart combines those hours into days. When the clock goes back,
both occurrences of the repeated hour count.

The first read of a large history can take a few seconds. Med saves hourly
totals in `usage-hours.json` in its state directory. Active files also have
a read position, running counters and hashes to spot duplicate requests.
No prompts, replies or transcript paths are saved there. Med rebuilds the
index once from transcripts when moving from the older daily cache.

Reopening Usage skips unchanged files, even after restarting Med. When a
conversation grows, Med reads the new lines. If the writer replaces a file
or corrects an earlier count, Med can reread that file. An incomplete report
shows a warning. Reopen Usage to retry. If a request times out, choose
**Try again**. While a range loads, the dates describe the visible totals.

After midnight, the next successful refresh closes the previous day. Later
changes to closed days are ignored. A change to the time zone, source
directories or price table version rebuilds the totals.
