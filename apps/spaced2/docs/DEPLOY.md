# Deployment

`apps/spaced2` deploys a static-asset Cloudflare Worker (`spaced2`) serving
`spaced2.zsheng.app/*`. Production authentication, sync, images, and devices
are owned by `apps/sync-server` (`https://api.zsheng.app`, namespace `spaced`).

```sh
# From the Workbench root
bun run test:spaced2
bun run build:spaced2
bun run deploy:spaced2
```

`bun run build:spaced2` type-checks and builds the SPA (`dist/`) and static
Worker entrypoint. `bun run deploy:spaced2` publishes the Worker and assets
explicitly; never run it as a refactor side effect.
