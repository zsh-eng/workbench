# Reader agent guidelines

Read [Reader architecture](docs/ARCHITECTURE.md) before changing data loading,
caching, sync, or Reader performance.

## App gotchas

- **Colours**: use existing CSS variables from `src/index.css`; clarify before
  adding new colours.
- **Shared layout indicators**: a conditional `layoutId` marker in a list row
  requires one shared stacking context on the container — do not add `isolate`,
  `z-index`, `transform`, or opacity to individual rows.
- **Context menus**: keep a trigger's hover visual state while its Base UI menu
  is open via `group-data-[popup-open]`.
- **UI components**: keep only used components in `src/components/ui` (add via
  `bunx shadcn@latest add <component>`).
- **Synced tables**: when adding or changing a synchronized table in
  `src/lib/sync-v2/db.ts` and `tables.ts`, update dependent TanStack Query
  prefixes in `src/lib/query-invalidation.ts`.

## Verification and phone review

- Client tests: `bun run test:client --run` (or focused `bun run test --run <file>`).
- E2E: warm server on a per-worktree port (`E2E_PORT=<port> bun run e2e:serve`),
  then `E2E_PORT=<port> bun run test:e2e <spec>` (one run at a time per
  worktree; `test-results/` is cleared per run). Reuse `test/e2e/helpers/fixtures.ts`
  and `test/e2e/kit/`.
- Real-data design checks: `bun run dev:local-data` on port 5177 (read-only
  mirror of local Workbench Backup).
- **Phone PWA review**: serve on `bun run dev -- --port 5173 --strictPort`. The
  user reviews on a phone through a tunnel to `localhost:5173` and cannot type
  URLs. Make every change reachable by taps from the Library at 390 px (put
  comparisons and mockups behind Debug mode, linked from Settings → Debug
  tools; the Design page, `/design`, is public, so it takes only what ships).
  Verify every tap path at 390×844 on
  `http://localhost:5173` before reporting and include the exact tap path.
