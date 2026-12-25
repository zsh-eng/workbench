# Arctic agent guidelines

Read [README.md](README.md), [PERFORMANCE.md](PERFORMANCE.md), and
[OPENING.md](OPENING.md) before changing the native app or launch path.

- Keep UIKit/SwiftUI UI, share extension, and local SQLite persistence in this
  app; build WebView JS in `Web/` from root with `bun run build:arctic-web` and
  test with `bun run test:arctic-web`.
- Build `ArticleReader.xcodeproj` (scheme `ArticleReader`) on the latest iPhone
  simulator and newest runtime after Swift or project changes. Check
  `xcrun simctl list devices available`. Run focused `Tests/`, `Checks/`, and
  `Sync/` tests. Simulator runs do not prove device FPS, signing, or share
  extension behavior.
- Never synchronize Jev keys. Keep HTML and images separate from metadata.
  Never modify or remove `links.json` (first-copy backup).
- Sync uses `apps/sync-server` (`arctic`, `arctic-content`, `arctic-annotations`,
  `arctic-reading`). Keep `../../packages/arctic-links` aligned with
  `ArticleSyncCodec` (`canonicalURL`, `identity`, `values`) and keep phone/web
  annotation and reading-session encodings identical
  (`Checks/AnnotationStoreChecks.swift`).
