# Shared sync service

Read [README.md](README.md) before changes. This service owns production auth,
namespaced sync, and files at `https://api.zsheng.app` (`reader`, `spaced`,
`arctic`, `arctic-content`, `arctic-annotations`, `arctic-reading`).

- Keep synced values opaque; never import Reader, Spaced, or Arctic domain
  schemas. Scope all records, files, and devices by `(user_id, namespace)` and
  refuse unknown namespaces or stale epochs.
- Run `bun run test:sync-server` and `bun run build:sync-server` from root; run
  `bun run test:shared:e2e` for client wiring changes. Stop task-owned local
  servers after validation.
- Keep production deployments and remote migrations explicit.
