#!/bin/sh
# Run via bun run heavy from the workspace root. No Rust needed for normal app builds.
set -eu
cd "$(dirname "$0")"
here=$PWD
stage=$(mktemp -d)
stage=$(cd "$stage" && pwd -P)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/bridge"
cp -R Cargo.toml Cargo.lock src "$stage/bridge/"
cd "$stage"
git clone --quiet --depth=1 --branch oxfmt_v0.85.0 --filter=blob:none --sparse \
  https://github.com/oxc-project/oxc.git upstream
test "$(git -C upstream rev-parse HEAD)" = 986827e17eb0e6e16d42c7a26da177e85f7f8f6c
git -C upstream sparse-checkout set crates
cd bridge
export RUSTFLAGS="--remap-path-prefix=$stage=/damai-oxfmt --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/damai-oxfmt/cargo"
cargo +1.101.0 build --locked --target wasm32-unknown-unknown --release -j 3
install -m 644 target/wasm32-unknown-unknown/release/damai_oxfmt.wasm "$here/../src/editor/oxfmt.wasm"
