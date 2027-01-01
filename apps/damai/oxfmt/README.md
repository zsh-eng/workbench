# Damai's Oxfmt worker

The worker calls the Rust printers from [Oxfmt 0.85.0](https://github.com/oxc-project/oxc/tree/986827e17eb0e6e16d42c7a26da177e85f7f8f6c) directly.
It doesn't load Node bindings, execute plugins or look for configuration files.
Damai supplies the tab width, uses a 100-column target, preserves opaque
examples, and handles embedded fences in TypeScript. The bridge accepts UTF-8
language, a zero byte and UTF-8 source, and returns a byte length or -1.
It has no host imports.

After a 150 ms pause in a supported top-level desktop fence, Damai starts
the local worker. For fences up to 2,048 UTF-16 units it also prepares
one CodeMirror change set. Larger blocks and whole notes are formatted on
demand. Only an explicit command can apply edits. It checks the immutable
document, fence and tab width before reusing a result. No note text goes
over the network for formatting.

Each request leases its own worker. At most one idle instance is kept
for up to 30 seconds. Timeouts, worker failures and inputs of 128,000
UTF-16 units or more discard the worker.

When only separators change, the worker walks the matching text once and
diffs mixed punctuation locally. It falls back to a bounded character diff
for other rewrites. Both paths return edits in the original UTF-16 coordinates
so unchanged text retains its Loro character IDs.

The web app ships the compiled module for offline use. Ordinary builds and
tests use those same bytes. To regenerate it with Git and rustup installed,
run from the Workbench root, then review the module diff and run the tests.

```sh
rustup toolchain install 1.101.0 --profile minimal --target wasm32-unknown-unknown
bun run heavy sh apps/damai/oxfmt/build.sh
bun run heavy bun run test:damai
bun run heavy bun run test:damai:e2e format.spec
```

The build stages a private copy of the bridge next to the pinned Oxc checkout
and uses the locked crates. When upgrading, update the tag and commit together,
check the allocator patch against Oxc's workspace, and refresh
[the bundled notices](../public/oxfmt-LICENSE.txt) for the locked dependencies.
