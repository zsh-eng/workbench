# Workbench

Keep apps independent. Shared code belongs in `packages/` and cannot import
from `apps/`. Preserve unrelated edits, including work in progress on `main`.

- Use Bun from the root with the [pinned Node version](.node-version) and one
  `bun.lock`. Declare each dependency in the package that imports it.
- Read [Architecture](docs/ARCHITECTURE.md) for data, sync, caching or performance,
  [Dependencies](docs/DEPENDENCIES.md) for package choices, and
  [Elements](docs/ELEMENTS.md) for demos.
- Keep production resource names and data independent of repository names.
  Deploy or migrate remote data only when explicitly requested.

## Verification

For code changes, run `bun run check` and the affected app's tests and build
from the [command guide](README.md#checks). App builds include type checking.
For documentation alone, review the diff and check the links and commands.

- Run builds, full Vitest suites and Playwright through `bun run heavy <command>`.
  The lock is shared across worktrees. Use a separate port per worktree.
  Stop only the servers, watchers and browsers you started.
- Exercise the changed path through its real integrations. Check interactions
  in a browser, simulator or device. Use [agent kit](packages/agent-kit/README.md)
  for captures and timings. Support performance claims with traces.
- Review the diff in fresh context with `/code-review` or a fresh reviewer
  using [REVIEW.md](REVIEW.md). Fix Important findings. Report the evidence
  and any remaining gaps.
