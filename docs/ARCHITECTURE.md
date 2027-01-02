# Workbench architecture

Workbench keeps independent apps under `apps/` and reusable code under
`packages/`. App folders own their UI, domain data, tests, deployment settings,
and local development files. Shared packages must not import app code.

## Current boundaries

- **sync-server** owns production shared auth (web + Arctic native Google
  PKCE), namespaced sync, and files at `https://api.zsheng.app` (`reader`,
  `spaced`, `arctic`, `arctic-content`, `arctic-annotations`, `arctic-reading`).
  Run `bun run dev:shared` for isolated local development. See
  [apps/sync-server/README.md](../apps/sync-server/README.md).
- **Reader** owns the web EPUB app (`apps/reader`, static Cloudflare Worker at
  `reader.zsheng.app`). Read
  [Reader architecture](../apps/reader/docs/ARCHITECTURE.md) before changing
  data loading, storage, caches, or Reader lifecycle.
- **Papers** owns PDF and reflow reading, annotations, folders, Markdown
  notes with Loro histories over device-scoped record keys, and portable
  library preparation. The local integration uses the `papers` namespace,
  scoped file storage, and browser sign-in. The standalone build is device-only.
  See [Papers storage and sync](../apps/papers/README.md#storage-and-sync).
- **Damai** owns Markdown vaults, split panes, file import and export, full-text
  search and native companions. Its [vault adapters](../apps/damai/VAULTS.md)
  share one buffer per open note. A folder vault reads and saves Markdown
  directly through the Mac companion. Managed browser vaults keep Loro note
  histories and a replication queue in IndexedDB. They can pair with a SQLite
  hub for local agents, or use the optional [hosted pilot](../apps/sync-server/DAMAI.md)
  to replicate encrypted records under a Workbench account.
  The hub holds [agent positions](../apps/damai/HUB.md#live-selections)
  in memory with a short expiry. These positions use Loro character IDs.
  The hub is independent of hosted Workbench accounts and sync.
  See [Damai](../apps/damai/README.md) and [local hub](../apps/damai/HUB.md).
- **Spaced** owns flashcards, FSRS, review UI, and local operation storage
  (`apps/spaced2`, static Cloudflare Worker at `spaced2.zsheng.app`). Read
  [Spaced architecture](../apps/spaced2/ARCHITECTURE.md).
- **Arctic** owns the native iOS and Mac apps, share extension, SQLite sync
  store, and WebView extraction/annotation bundle (`apps/arctic`). Read
  [Arctic README](../apps/arctic/README.md),
  [performance evidence](../apps/arctic/PERFORMANCE.md), and
  [sync design](../apps/arctic/SYNC_DESIGN.md).
- **Arctic for the web** (`apps/arctic/Browser`, static Worker at
  `arctic.zsheng.app`) syncs `arctic`, `arctic-content`, `arctic-annotations`,
  and `arctic-reading` through `sync-server` into IndexedDB. See
  [Browser README](../apps/arctic/Browser/README.md).
- **med** owns the local Git review host, browser UI, review links, syntax
  rendering, and agent threads (`apps/med`). Read
  [Med architecture](../apps/med/ARCHITECTURE.md). It has no deployed service.
- **podcast-lab** owns Undertone: local RSS catalog, audio, transcription, and
  loopback player (`apps/podcast-lab`). No deployed service or sync. See
  [podcast-lab README](../apps/podcast-lab/README.md).
- **x-moodboard** owns Cuttings: local moodboard of saved X bookmarks
  (`apps/x-moodboard`). No deployed service or sync. See
  [x-moodboard README](../apps/x-moodboard/README.md).
- **local-sync** (`packages/local-sync`) owns the generic record protocol,
  HLC, sync engine, and IndexedDB/Hono adapters. See
  [local-sync README](../packages/local-sync/README.md).
- **markdown-live** provides Damai and Med’s editable Markdown presentation,
  including Vim-friendly inline decorations, block widgets and safe disclosures.
  Host apps own saving, navigation and media resolution.
- **markdown-editor** shares CodeMirror selection, cursor motion and Vim
  search across Damai, Papers and Med’s Classic editor. Damai and Papers
  also share list and heading marker alignment and task checkboxes. Med V2
  uses the same table sizing and styles as Damai and Papers. Both note
  editors map a click in a rendered cell back to its source column.
- **[markdown-reader](../packages/markdown-reader/README.md)** renders Markdown
  for Med, Papers and Damai. It uses Pierre Words for source-aware replies
  and Marked for documents and editor previews. Host apps own storage,
  asset permissions and navigation.
- **pdf-runtime** bundles the PDF.js parser, renderer, compatibility code
  and offline resources for Damai and Papers. The readers own page layout.
- **text-highlighter** (`packages/text-highlighter`) owns DOM selection,
  highlight restoration, and the highlighter pen (`/pen`).
- **activity-time** (`packages/activity-time`) owns the reading/study time
  rule, browser signals, session checkpoints, and app codecs. See
  [activity-time README](../packages/activity-time/README.md).
- **background-activity** (`packages/background-activity`) owns user-visible
  background job queues and safe service-worker updates. See
  [MODEL.md](../packages/background-activity/docs/MODEL.md).
- **file-batch** (`packages/file-batch`) owns streamed multi-file framing and
  download scheduling. See [Bulk file downloads](FILE_BATCH.md).
- **arctic-links** (`packages/arctic-links`) owns shared Arctic URL
  canonicalization and link record building across web, CLI, and sync-server.

## Dependency and storage rules

Use Bun workspaces and the root `bun.lock`. Declare dependencies in the
manifest of the app or package that imports them. Web apps select Vite+ through the root Bun catalog.
Keep its Vite and Vitest pins together. React stays app-local. Spaced uses
React 18 and deduplicates React imports from shared packages.

Keep metadata separate from large files. Local writes must not wait for the
network. Never put API keys (such as Jev keys) in synchronized records.
Preserve existing storage and migration boundaries during structural changes.
