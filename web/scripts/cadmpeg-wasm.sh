#!/bin/sh
# Rebuilds the cadmpeg WebAssembly modules Rodeo's import workers run, from cadmpeg
# (github.com/cadmpeg/cadmpeg, Apache-2.0) at the commit pinned below, with the bridge in
# web/scripts/cadmpeg-wasm/:
#   web/vendor/cadmpeg-xt/          Parasolid B-rep of a bare transmit stream, tessellated
#                                   (xt_mesh, xt_last_report); the Parasolid codec only. wire.rs
#                                   makes good what it can't decode from the body's wireframe
#   web/vendor/cadmpeg/shared/      reads a file and writes STEP in memory (to_step), for FreeCAD, NX
#                                   and the three whose bodies are Parasolid streams (x_t and x_b,
#                                   Shapr3D, Plasticity)
#   web/vendor/cadmpeg/f3d/         the same for Fusion
# and writes web/public/licences/cadmpeg.txt.
# The other formats have a module each in web/vendor/cadmpeg/<format>/, built from cadmpeg 98f2ce90
# by this script as it was at commit 239e787d9, and this script leaves them alone. Most of a module
# is code every format shares, and there is twice as much of it as at 98f2ce90. So the formats that
# read alike share one module (8 MB to download, against 6 or more for each alone), Fusion, whose
# reader is the biggest, has its own (11 MB; all together would be 14), and a format that gains
# nothing stays as it is: over the public files, SolidWorks, Inventor, Creo, CATIA, Alibre and
# IronCAD parts read the same with either (2026-12-27).
# cadmpeg-wasm.patch is three changes to cadmpeg's
# Parasolid kernel, all for general bodies (faces inside a solid, edges where three or more faces
# meet), which Vectorworks writes: a body its regions name is kept, a shell may list its faces on
# either side, and an edge's ring of faces may be longer than two. Without them such a body has no
# faces. Drop each once cadmpeg reads them itself.
# Needs rustup with the toolchain cadmpeg pins (rust-toolchain.toml, 1.97.1; RUSTUP_TOOLCHAIN=stable
# does when that is the same release) and its
# wasm32-unknown-unknown target, and wasm-bindgen-cli 0.2.118 (the version the bridge pins).
# The bridge's release profile favours size (see cadmpeg-wasm/Cargo.toml). The modules are built
# without their name and producers sections. If wasm-opt is on PATH, each module is also shrunk
# with -Oz, which is slow on the larger modules.
#   scripts/cadmpeg-wasm.sh
#   CADMPEG_SRC=<clone>      read the pinned commit from this clone instead of GitHub
#   CADMPEG_WORK=<dir>       keep the source tree and bridge there (default: a temporary directory)
#   CARGO_TARGET_DIR=<dir>   keep build outputs there (default: inside the work directory)
set -eu
PIN=4d75f541505ba9c9513cd14245b66c9a4966afcc
SHARED="fcstd nx parasolid"
HERE="$(cd "$(dirname "$0")" && pwd)"
WEB="$(cd "$HERE/.." && pwd)"
BRIDGE_SRC="$HERE/cadmpeg-wasm"
PATCH="$HERE/cadmpeg-wasm.patch"
export PATH="$HOME/.cargo/bin:$PATH"

started=$(date +%s)
command -v cargo >/dev/null || { echo "cargo not found; install rustup" >&2; exit 1; }
command -v wasm-bindgen >/dev/null || { echo "wasm-bindgen not found; cargo install wasm-bindgen-cli --version 0.2.118" >&2; exit 1; }
case "$(wasm-bindgen --version)" in
  "wasm-bindgen 0.2.118") ;;
  *) echo "wasm-bindgen must be 0.2.118, found: $(wasm-bindgen --version)" >&2; exit 1 ;;
esac
rustup target list --installed 2>/dev/null | grep -qx wasm32-unknown-unknown \
  || { echo "rustup target add wasm32-unknown-unknown first" >&2; exit 1; }

if [ -n "${CADMPEG_WORK:-}" ]; then
  WORK="$CADMPEG_WORK"
  mkdir -p "$WORK"
else
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
fi
SRC="$WORK/cadmpeg"
BRIDGE="$WORK/bridge"
rm -rf "$SRC" "$BRIDGE"
mkdir -p "$SRC"

# The source tree at the pinned commit, from a local clone or from GitHub.
if [ -n "${CADMPEG_SRC:-}" ]; then
  git -C "$CADMPEG_SRC" archive --format=tar "$PIN" | tar -x -C "$SRC"
else
  git -C "$SRC" init -q
  git -C "$SRC" fetch -q --depth 1 https://github.com/cadmpeg/cadmpeg.git "$PIN"
  git -C "$SRC" checkout -q FETCH_HEAD
  [ "$(git -C "$SRC" rev-parse HEAD)" = "$PIN" ] || { echo "fetched commit is not $PIN" >&2; exit 1; }
  rm -rf "$SRC/.git"
fi

patch -s -p1 -d "$SRC" < "$PATCH"

# The bridge sits beside the tree, so its path dependencies and cadmpeg's rust-toolchain.toml
# resolve; cadmpeg's Cargo.lock pins every crate the builds share.
mkdir -p "$BRIDGE/src"
cp "$BRIDGE_SRC/Cargo.toml" "$BRIDGE/"
cp "$BRIDGE_SRC"/src/*.rs "$BRIDGE/src/"
cp "$SRC/Cargo.lock" "$SRC/rust-toolchain.toml" "$BRIDGE/"

export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$WORK/target}"
WASM="$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/cadmpeg_wasm.wasm"

build() {
  # $1 cargo features, $2 output directory, $3 output name
  (cd "$BRIDGE" && cargo build --release --target wasm32-unknown-unknown --features "$1")
  rm -rf "$2"
  mkdir -p "$2"
  wasm-bindgen --target web --remove-name-section --remove-producers-section \
    --out-dir "$2" --out-name "$3" "$WASM"
  if command -v wasm-opt >/dev/null 2>&1; then
    wasm-opt -Oz --all-features -o "$2/$3""_bg.wasm" "$2/$3""_bg.wasm"
  fi
}

build xt "$WEB/vendor/cadmpeg-xt" cadmpeg_xt
build "$SHARED" "$WEB/vendor/cadmpeg/shared" cadmpeg
build f3d "$WEB/vendor/cadmpeg/f3d" cadmpeg

{
  cat "$SRC/LICENSE"
  echo
  echo "----"
  echo
  echo "The format documents in docs/ are licensed under CC BY 4.0 (LICENSE-docs)."
} > "$WEB/public/licences/cadmpeg.txt"

echo "cadmpeg $PIN built in $(( $(date +%s) - started )) s"
for module in "$WEB/vendor/cadmpeg-xt/cadmpeg_xt_bg.wasm" "$WEB/vendor/cadmpeg/shared/cadmpeg_bg.wasm" "$WEB/vendor/cadmpeg/f3d/cadmpeg_bg.wasm"; do
  echo "$module: $(wc -c < "$module") bytes, gzip -9 $(gzip -9 -c "$module" | wc -c) bytes"
done
