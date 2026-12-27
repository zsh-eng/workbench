# Spaced deployment

The [Spaced Worker](../cloudflare.config.ts) serves the packaged client at `spaced2.zsheng.app`.
The [shared API](../../sync-server/README.md) owns auth, sync and image storage
for the `spaced` namespace at `api.zsheng.app`.

Run the [verification suite](../README.md#verification) before release.
From the Workbench root, `bun run --cwd apps/spaced2 update:report` compares
the local build with the published precache. Check which assets an installed
app will need to download.

For an authorized production release, run `bun run heavy bun run deploy:spaced2`.
This rebuilds Spaced, reports the update and publishes the Worker and static
assets with `cf deploy --prebuilt`. [Dry-run instructions](../../../README.md#cloudflare-tooling).
