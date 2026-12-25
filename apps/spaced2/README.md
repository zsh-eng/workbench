# Spaced

Spaced is a local-first flashcard app. It schedules reviews with FSRS, keeps
your cards available offline and syncs changes across signed-in devices.

## Local development

Use the [Workbench setup](../../README.md#start) from the repository root.
Choose one server for port 5180.

- `bun run dev:spaced2` starts the Vite+ UI. Its local `/api` proxy uses port 8791.
- `bun run dev:shared` starts the apps and a [local account and sync service](../sync-server/README.md#local-development).
  Open [Spaced](http://localhost:5180) and use a test account for sync checks.

## Verification

Run these commands from the repository root. The production update test
uses the worker and assets from the most recent build.

```sh
bun run check
bun run test:spaced2
bun run heavy bun run build:spaced2
bun run heavy bun run --cwd apps/spaced2 test:browser
bun run heavy bun run --cwd apps/spaced2 test:update
```

The Bun suite covers scheduling, storage, import and component behavior.
Chromium checks the review controls, card rendering, restore progress and
layout. Set `SPACED_BROWSER_PORT` for the first of two consecutive ports
and `SPACED_UPDATE_PORT` for the update test if another worktree is active.

For changes to restore or sync, exercise a local account with a separate
API and browser origin.

```sh
SHARED_APPS=spaced2 SHARED_APP_PORT=5850 SHARED_API_PORT=8850 SHARED_INSPECTOR_PORT=9850 \
  bun run heavy bun run test:shared:e2e spaced-first-review.spec.ts
```

## Guides

- [App architecture and review state](ARCHITECTURE.md)
- [Write cards](skills/flashcard-v1.md) and [compile a Markdown bundle](docs/FLASHCARD_IMPORT_SPEC.md)
- [Deployment](docs/DEPLOY.md)

## Screenshots

### Screenshots

### Desktop Dark

![Desktop](public/screenshots/desktop.png)

### Desktop Light

![Desktop light](public/screenshots/desktop-light.png)

### Mobile

<p align="center" style="display: flex; justify-content: center; gap: 20px;">
  <img src="public/screenshots/mobile.png" alt="Mobile" width="320"/>
  <img src="public/screenshots/mobile-light.png" alt="Mobile light" width="320"/>
</p>

### Stats

![Stats](public/screenshots/stats.jpeg)

## Why I built this

See [MOTIVATION.md](docs/MOTIVATION.md)
