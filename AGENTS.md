# Workbench agent guidelines

Use concise ASD-STE100 technical English for software explanations. After
changes, give a brief summary and a suggested order to review changed files
(with line numbers when useful). Preserve unrelated edits.

## Boundaries and references

- `apps/*`: independent apps. `packages/*`: shared libraries — never import app code.
- Read [Architecture](docs/ARCHITECTURE.md) before data, caching, sync, or
  performance changes, [Dependencies](docs/DEPENDENCIES.md) before adding or
  replacing a package, and [Elements](docs/ELEMENTS.md) before editing an
  Elements page or demo.
- Keep deployment resource names and production data separate from repository
  names. Never deploy or run remote migrations as a side effect of a refactor.

## Tools and verification

- Use **bun** from this directory; keep one root `bun.lock` and declare
  dependencies in their owning manifest.
- Run `bun run check` before review. For quick fixes, use
  `bun run vp check --fix <changed paths>` at the root. For Med, run
  `bun run --cwd apps/med lint:fix` and `bun run format:med` so its local
  rules apply. Inspect fixes before committing.
- Type-check and build web apps with `bun run build` (or the app's build
  script); do not run `npx tsc`.
- Test interaction changes in a browser, simulator, or device. On iOS, use the
  latest iPhone simulator on the newest runtime (`xcrun simctl list devices
  available`), not older models/runtimes. Back performance claims with traces.
  Docs-only changes need a diff and link review, not a build.
- Reuse a warm e2e server per worktree on its own port (`E2E_PORT=<port> bun
  run e2e:serve`). Run heavy jobs (Playwright, full vitest, builds) through the
  machine lock (`bun run heavy <command>`). Use [agent kit](packages/agent-kit/README.md)
  (`bun run kit shot|clip|time`) instead of throwaway scripts or `zz-*` probes.
- Prefer integration and e2e tests over unit tests; exercise production wiring
  and do not mock the mechanism under test.
- Stop servers, watchers, and test browsers you started when the task ends
  (verify command, cwd, and parent before killing).

## Hand-offs and review

- End every hand-off with proof: commands run, results, screenshot/clip paths,
  and anything unchecked.
- Before handing off, review your diff with fresh context (`/code-review` or a
  fresh subagent) using [REVIEW.md](REVIEW.md) and fix Important findings.
