// Shared by the worker and the production build's offline coverage check.
export const runtimeAssets = /^\/assets\/.+\.(js|css|woff2|wasm)$/;
export const deviceArt = /^\/assets\/[a-z]+-(?:light|dark)-\d+-[\w-]+\.webp$/;
export const illustrations =
  /^\/assets\/(?:cover|miniature-(?:sessions|notes|highlights)|pride-and-prejudice|the-time-machine)-[\w-]+\.webp$/;
