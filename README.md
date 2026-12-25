# Workbench

A monorepo for personal apps and shared local-first software.

## Apps and packages

| Path                                                                   | Purpose                                                                     |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [apps/sync-server](apps/sync-server/README.md)                         | Shared auth, namespaced sync, and file API at `https://api.zsheng.app`.     |
| [apps/reader](apps/reader/README.md)                                   | Web EPUB Reader (React, IndexedDB, Cloudflare static Worker).               |
| [apps/spaced2](apps/spaced2/README.md)                                 | Spaced flashcards, FSRS scheduling, local review and sync.                  |
| [apps/arctic](apps/arctic/README.md)                                   | Arctic native iOS/Mac article reader, share extension, and web app.         |
| [apps/med](apps/med/README.md)                                         | Local Git review host, file navigation, and agent threads.                  |
| [apps/sync-backup](apps/sync-backup/README.md)                         | `wb` CLI for local Workbench backup mirror and Arctic/Spaced CLI saves.     |
| [apps/podcast-lab](apps/podcast-lab/README.md)                         | Undertone local podcast library, transcription, and loopback player.        |
| [apps/x-moodboard](apps/x-moodboard/README.md)                         | Cuttings local moodboard for saved X bookmarks.                             |
| [packages/local-sync](packages/local-sync/README.md)                   | Shared sync protocol, engine, and Dexie/Hono adapters.                      |
| [packages/text-highlighter](packages/text-highlighter/README.md)       | DOM text selection, highlight restoration, and highlighter pen.             |
| [packages/activity-time](packages/activity-time/README.md)             | Shared reading/study time accounting rule and session format.               |
| [packages/background-activity](packages/background-activity/README.md) | Background job queue and app-update coordination.                           |
| [packages/elements](packages/elements/README.md)                       | Shared Elements demo player, frames, motion, and size classes.              |
| [packages/file-batch](packages/file-batch/README.md)                   | Streamed multi-file batch framing and download scheduler.                   |
| [packages/arctic-links](packages/arctic-links/README.md)               | Shared Arctic URL canonicalization and link-record helpers.                 |
| [packages/agent-kit](packages/agent-kit/README.md)                     | Reproducible screenshots, clips, and frame traces against warm dev servers. |

## Start

Use Node 24 (see [.node-version](.node-version)) and Bun from this directory.
Install once from the root lockfile. The workspace supplies [Vite+](https://viteplus.dev/guide/)
as `bun run vp`.

```sh
bun install --frozen-lockfile
bun run dev:reader
bun run dev:shared    # local sync-server + Reader + Spaced
```

Use `bun run vp run <script>` to run a workspace task, for example
`bun run heavy bun run vp run build:reader`. The existing `bun run <script>`
commands also work. Use the scripts for app builds and tests so that shared
packages, launch screens, and test environments are ready. For a single tool,
run `bun run vp --version` or `bun run vp lint packages` from the root.
Run `bun run check` before review. It checks Reader, Arctic Web, the shared
packages, workspace scripts, and Med. The root uses Vite+ [type-aware checks](https://viteplus.dev/guide/check)
with React rules and [Oxfmt defaults](https://viteplus.dev/guide/fmt).
Med runs its own `vp fmt` and `vp lint` so that its StyleX, accessibility, and
V2 rules apply. Spaced keeps its own Vite 6, ESLint, and Prettier setup.

For Arctic, open `apps/arctic/ArticleReader.xcodeproj` (iOS) or
`apps/arctic/ArcticMac.xcodeproj` (Mac) in Xcode. See
[apps/arctic/README.md](apps/arctic/README.md) and
[apps/arctic/Mac/README.md](apps/arctic/Mac/README.md).

| Command, from this directory          | Action                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `bun run build`                       | Build shared libraries and the web Reader.                                               |
| `bun run test:client --run`           | Run Reader client tests.                                                                 |
| `bun run test:workspace`              | Build shared packages and run the Reader, local-sync, and text-highlighter Vite+ suites. |
| `bun run test:packages`               | Test shared packages.                                                                    |
| `bun run test:e2e`                    | Run Reader browser tests.                                                                |
| `bun run test:sync-server`            | Run shared sync-server tests with local D1/R2.                                           |
| `bun run build:sync-server`           | Type-check and dry-run build sync-server.                                                |
| `bun run test:spaced2`                | Run Spaced tests.                                                                        |
| `bun run build:spaced2`               | Type-check and build Spaced.                                                             |
| `bun run build:med`                   | Type-check and build Med’s browser UI and local host.                                    |
| `bun run med /path/to/repository`     | Start Med; pass more repository paths to review them together.                           |
| `bun run dev:med /path/to/repository` | Start Med’s development UI and local host.                                               |
| `bun run check:med`                   | Check Med’s formatting, lint, tests, and build.                                          |
| `bun run build:arctic-web`            | Bundle Arctic's WebView extraction and annotation code.                                  |
| `bun run test:arctic-web`             | Test Arctic's WebView code.                                                              |
| `bun run lint`                        | Check TypeScript and JavaScript sources.                                                 |

## Guides

- [Architecture](docs/ARCHITECTURE.md): workspace boundaries and app-specific designs.
- [Dependencies](docs/DEPENDENCIES.md): when to build vs take a dependency.
- [Elements](docs/ELEMENTS.md): Elements pages and interactive demo contract.
- [Bulk file downloads](docs/FILE_BATCH.md): streamed multi-file transfer format.
