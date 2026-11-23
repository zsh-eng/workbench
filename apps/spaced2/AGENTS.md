# Spaced agent guidelines

Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing storage, sync, auth, or
review performance.

- Run `bun run test:spaced2` and `bun run build:spaced2` from the workspace
  root. Preserve React 18, Vite 6, Zod 3 domain validation, and the fitted
  FSRS-6 parameters during refactors (`packages/local-sync` owns its own Zod 4).
- Use named z-index layers from `src/index.css` (`z-sticky`, `z-tabbar`,
  `z-overlay`, `z-popover`, `z-toast`). After layout or layer changes, run
  `bun run test:browser` in this directory (`SPACED_BROWSER_PORT`, default 5249).
- Keep local writes independent of network requests and preserve the active
  review card during background sync. Never commit private backups, optimizer
  data, credentials, or local state.
- Do not rename production Worker, domain, or auth identities during cleanup.
  Deploy only when requested.
