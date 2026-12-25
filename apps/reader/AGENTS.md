# Reader

Read [Reader architecture](docs/ARCHITECTURE.md) for loading, caching,
sync and performance. Changes to synced tables in `src/lib/sync-v2/` also
need the matching query prefixes in `src/lib/query-invalidation.ts`.

- Use the color variables in `src/index.css`. A list with a shared `layoutId`
  indicator needs one stacking context on the container. Row isolation,
  transforms or opacity break it. Keep Base UI triggers highlighted while
  their menu is open with `group-data-[popup-open]`.
- Follow the [Reader test commands](README.md#commands). Run
  `E2E_PORT=<port> bun run e2e:serve` in this app and reuse that port with
  `test:e2e`. Run one suite per worktree at a time because it clears
  `test-results/`. Reuse `test/e2e/helpers/fixtures.ts` and `test/e2e/kit/`.
- For phone review through the tunnel, serve on `localhost:5173` and verify
  the path from Library by touch at 390 × 844. Include the tap path.
  Put experiments behind Settings → Debug tools. The public `/design`
  page shows shipped features only. `dev:local-data` on port 5177 uses
  a read-only mirror of Workbench Backup.
