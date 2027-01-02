# Workbench

A monorepo for personal apps and shared local-first software.

## Apps and packages

| Path                                                                   | Purpose                                                                     |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [apps/sync-server](apps/sync-server/README.md)                         | Shared auth, namespaced sync, and file API at `https://api.zsheng.app`.     |
| [apps/papers](apps/papers/README.md)                                   | Offline library for papers, annotations and saved articles.                 |
| [apps/damai](apps/damai/README.md)                                     | Offline Markdown vault, local agent CLI and native companions.              |
| [apps/reader](apps/reader/README.md)                                   | Web EPUB Reader (React, IndexedDB, Cloudflare static Worker).               |
| [apps/spaced2](apps/spaced2/README.md)                                 | Spaced flashcards, FSRS scheduling, local review and sync.                  |
| [apps/arctic](apps/arctic/README.md)                                   | Arctic native iOS/Mac article reader, share extension, and web app.         |
| [apps/keeps](apps/keeps/README.md)                                     | Keeps native iPhone and Mac photo browser for Fujifilm cameras.             |
| [apps/med](apps/med/README.md)                                         | Local Git review host, file navigation, and agent threads.                  |
| [apps/sync-backup](apps/sync-backup/README.md)                         | `wb` CLI for local Workbench backup mirror and Arctic/Spaced CLI saves.     |
| [apps/podcast-lab](apps/podcast-lab/README.md)                         | Undertone local podcast library, transcription, and loopback player.        |
| [apps/x-moodboard](apps/x-moodboard/README.md)                         | Cuttings local moodboard for saved X bookmarks.                             |
| [packages/local-sync](packages/local-sync/README.md)                   | Shared sync protocol, engine, and IndexedDB/Hono adapters.                  |
| [packages/markdown-editor](packages/markdown-editor/cursor.ts)         | Shared CodeMirror caret and Vim selection feedback.                         |
| [packages/pdf-runtime](packages/pdf-runtime/index.ts)                  | PDF.js workers and offline resources for Papers and Damai.                  |
| [packages/text-highlighter](packages/text-highlighter/README.md)       | DOM text selection, highlight restoration, and highlighter pen.             |
| [packages/activity-time](packages/activity-time/README.md)             | Shared reading/study time accounting rule and session format.               |
| [packages/background-activity](packages/background-activity/README.md) | Background job queue and app-update coordination.                           |
| [packages/elements](packages/elements/README.md)                       | Shared Elements demo player, frames, motion, and size classes.              |
| [packages/file-batch](packages/file-batch/README.md)                   | Streamed multi-file batch framing and download scheduler.                   |
| [packages/arctic-links](packages/arctic-links/README.md)               | Shared Arctic URL canonicalization and link-record helpers.                 |
| [packages/agent-kit](packages/agent-kit/README.md)                     | Reproducible screenshots, clips, and frame traces against warm dev servers. |

## Start

Use the Node release in [.node-version](.node-version) and Bun at the repository
root. The workspace supplies [Vite+](https://viteplus.dev/guide/).

```sh
bun install --frozen-lockfile
bun run dev:shared
```

The [local stack](apps/sync-server/README.md#local-development) starts Reader,
Spaced, Arctic Browser, Papers and their API. Use it for work with test accounts.
App scripts prepare the shared libraries and other build inputs.

## Cloudflare tooling

Use `bunx --no-install cf` from the app directory to run the pinned
[Cloudflare CLI](https://developers.cloudflare.com/cf/). App scripts resolve
the same version. Each app owns its Worker name, routes and compatibility
date in `cloudflare.config.ts`. Tool upgrades do not change runtime dates.

From the root, run `bun run heavy bun run --cwd apps/reader build`, substituting
the app directory. Then run the matching dry run from that directory.

| App                                        | Deployment check                                                                                           |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Reader and Spaced                          | `bunx --no-install cf deploy --prebuilt --dry-run`                                                         |
| Arctic Browser, Damai, Papers and Med site | `bunx --no-install cf deploy dist --dry-run`                                                               |
| Sync server                                | Included in its build. Local D1 migrations, dev and labs use the pinned Wrangler and existing local state. |

Reader and Spaced use the Cloudflare Vite plugin. Their offline tests and
update reports read the same packaged assets as `cf deploy --prebuilt`.
Upgrade the CLI, Vite plugin and build-output utility together in the root
Bun catalog, then repeat
the dry runs and both offline suites.

## Checks

`bun run check` checks formatting, React rules and TypeScript for Reader,
Spaced, Arctic Web, Papers, Damai, shared packages and workspace scripts. It also runs
Med's own checks for StyleX, accessibility and V2. Use
[vp check](https://viteplus.dev/guide/check) on individual files when iterating.

```sh
bun run vp check --fix apps/spaced2/src/lib/utils.ts
bun run --cwd apps/med lint:fix
bun run format:med
```

Review automatic fixes. For builds, full test suites and browser runs, prefix
the command below with `bun run heavy`, for example
`bun run heavy bun run build:spaced2`.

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
| `bun run dev:damai`                   | Start the Markdown workspace on port 5277.                                               |
| `bun run build:damai`                 | Type-check and build the Damai app and service worker.                                   |
| `bun run preview:damai`               | Serve the last Damai build on port 4277.                                                 |
| `bun run test:damai`                  | Test vault storage, sync, writing, layout and search.                                    |
| `bun run test:damai:e2e`              | Build and exercise the Damai workspace in Chromium and WebKit.                           |
| `bun run damai --help`                | Show the [optional local hub and CLI](apps/damai/HUB.md) commands.                       |
| `bun run dev:papers`                  | Start the device-only Papers library on localhost port 5291.                             |
| `bun run dev:papers:shared`           | Start Papers and the local sync service with test accounts.                              |
| `bun run build:papers`                | Type-check and build the Papers PWA and service worker.                                  |
| `bun run test:papers`                 | Test Papers storage, migrations and selection anchors.                                   |
| `bun run test:papers:e2e`             | Build and exercise the installed assets in Chromium and WebKit.                          |
| `bun run test:sync-server`            | Run shared sync-server tests with local D1/R2.                                           |
| `bun run build:sync-server`           | Type-check and dry-run build sync-server.                                                |
| `bun run test:spaced2`                | Run Spaced’s Bun tests. See the [browser checks](apps/spaced2/README.md#verification).   |
| `bun run build:spaced2`               | Type-check and build Spaced.                                                             |
| `bun run build:med`                   | Type-check and build Med’s browser UI and local host.                                    |
| `bun run med /path/to/repository`     | Start Med; pass more repository paths to review them together.                           |
| `bun run dev:med /path/to/repository` | Start Med’s development UI and local host.                                               |
| `bun run check:med`                   | Run Med’s formatting, lint, Node, browser and end-to-end checks.                         |
| `bun run build:arctic-web`            | Bundle Arctic's WebView extraction and annotation code.                                  |
| `bun run test:arctic-web`             | Test Arctic's WebView code.                                                              |
| `bun run lint`                        | Check TypeScript and JavaScript sources.                                                 |

## Guides

- [Architecture](docs/ARCHITECTURE.md): workspace boundaries and app-specific designs.
- [Dependencies](docs/DEPENDENCIES.md): when to build vs take a dependency.
- [Elements](docs/ELEMENTS.md): Elements pages and interactive demo contract.
- [Bulk file downloads](docs/FILE_BATCH.md): streamed multi-file transfer format.
