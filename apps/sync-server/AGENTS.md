# Shared sync service

[Service guide](README.md) covers local development and production bindings.
Keep app payloads opaque. Scope records, files and devices by
`(user_id, namespace)` and reject stale epochs. Domain schemas belong to clients.

From the root, run `bun run heavy bun run test:sync-server` and
`bun run heavy bun run build:sync-server` (local dry run). For client wiring,
exercise the affected path with `bun run heavy bun run test:shared:e2e`.
