# Agent sessions in Med v2

Checked on January 1, 2027 against the Mac installations and published
releases below. The release checks ran in temporary homes. No account,
personal transcript or live model request was used. The checks cover protocol support. Authenticated provider
round trips remain unverified.

## What the reader can do

[Resume thread](usage/threads.md#resume-a-local-conversation) searches local
Claude Code, Codex and Pi transcripts beyond the seven-day Recent window.
It opens a known tab or keeps the selected session. Merely opening the
palette leaves thread membership unchanged. **Switch thread** stays local to
open tabs and drafts. **Archived** remains the place to manage closed tabs.

### Claude Code

Installed 2.1.321 and [published 2.1.358](https://www.npmjs.com/package/@anthropic-ai/claude-code/v/2.1.358).
Both accepted the message boundary flag with an intentionally nonexistent
session and rejected an unknown control flag. The
[CLI reference](https://code.claude.com/docs/en/cli-reference) documents
whole-session forks. Treat the message boundary flag as version sensitive.

- The [reply action](../src/v2/primitives/thread/TurnItem.tsx) sends a saved
  assistant message ID. [Med](../src/host/owned-sessions.ts) keeps the
  original and creates a new session on the same checkout. The new transcript
  materializes on the first prompt. The two conversations can edit the same files.
- Classic also offered **Fork in Med** when another process was writing.
  V2 lacks that whole-thread action. Restore it in the external-session
  notice and in the command palette for eligible Claude sessions. Keep it
  distinct from choosing an earlier reply.

### Codex

Desktop CLI 0.180.0-alpha.5.1 and [published 0.180.0](https://www.npmjs.com/package/@openai/codex/v/0.180.0).
Both app servers initialized and answered an empty-home `thread/list`.
Both generated schemas have [thread/fork](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/schema/json/v2/ThreadForkParams.json).
The stable experimental schema includes `turn/settings/update`.

- [Med’s runner](../src/host/codex-runner.ts) starts and resumes threads,
  steers, interrupts, compacts, handles questions and approvals, and requests
  live reasoning changes. Keep the existing next-turn fallback for servers
  that reject live changes.
- [Discovery](../src/host/session-search.ts) depends on rollout files in the
  host's local session and archive folders. An indexed or paginated Desktop
  thread without a readable rollout can be invisible. This is not account sync.
  Prioritize a read-only `thread/list` adapter that follows cursors, deduplicates
  by provider and ID, and reads turns and items on demand. Verify the history
  can be displayed before offering Resume. Keep the writer-lock check.
- Add a fork on a **completed** turn. Use the provider turn ID, never a
  rendered message ID. The boundary is inclusive. Check the original still
  opens and that the fork has no turns beyond that boundary.

### Pi

Installed 0.67.68 and [published 1.12.0](https://www.npmjs.com/package/@earendil-works/pi-coding-agent/v/1.12.0).
Both answered offline RPC state, model and fork-message queries. Only
1.12.0 answered `get_tree`. The older installation returned unknown command.

- The [bridge](../src/host/pi-bridge.ts) resumes session files, changes model
  and thinking level, handles extension questions, cancels and compacts.
  An extension question is distinct from tool authorization. Verify a
  single-writer policy before attaching to sessions active in another Pi.
- [Pi RPC](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc-commands.md)
  forks from a user entry and returns editable text. Offer **Edit in new
  thread** on that prompt. Put the text in the composer and wait for Send.
  The newer `clone` operation copies the active branch at its tip. Keep tree
  navigation conditional on the running version.

### Antigravity

Installed 1.6.7 matched [Google’s macOS arm64 manifest](https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_arm64.json).
An isolated `agy acp` initialization advertised list, load, resume, close,
fork and additional directories. This was a capability check only.

- Med uses ACP for interactive approvals and can continue a known ID with a
  registered checkout via the host API. It reads an externally held
  conversation using a [version-sensitive transcript parser](../src/host/agy-transcript.ts).
  The new palette does not discover Antigravity conversations.
- Prototype ACP listing and loading before relying on more transcript formats.
  Preserve the conversation's [original project](https://antigravity.google/docs/projects/?app=cli).
  Verify fork boundaries, history replay and permission prompts against
  synthetic conversations before enabling a visible fork action.

## One interaction rule

The action belongs at the history boundary it copies. [OpenCode](https://opencode.ai/docs/build/api/)
can copy the history before a message or copy the whole session. Codex can
include a completed answer. Pi can return an editable question. Show the
action at that exact point and use wording that identifies what the new
thread contains. A fork of the conversation alone does not isolate files.
