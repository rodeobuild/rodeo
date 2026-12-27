#!/bin/sh
# Rebuilds web/vendor/rvt-rs from rvt-rs's source (github.com/DrunkOnJava/rvt-rs, Apache-2.0):
# the Revit reader Rodeo's Revit import runs in a worker. Needs rustup's stable toolchain (1.97.1
# made the build in vendor/rvt-rs) with its wasm32-unknown-unknown target, and wasm-bindgen-cli of
# the version rvt-rs's Cargo.lock pins (0.2.118 at both versions below).
# rvt-wasm.patch lets the open limits ask for doors and windows alone or for every boxed element
# (savedMeshes: "doors" or "all") and for family extrusions (familyExtrusions), which rvt-rs's own
# binding doesn't offer, and carries Rodeo's admission rules and retry passes
# (vendor/rvt-rs/README.md).
# With "detail", it builds vendor/rvt-rs-detail from rvt-wasm-detail.patch instead, on v0.15.0:
# the slow last pass for the elements left as boxes, which the import's worker runs once the
# drawing is open (thirdPass: "only"). Only the main build writes public/licences/rvt-rs.txt.
#   scripts/rvt-wasm.sh [tag or commit] [detail]   (default the commit below, or v0.15.0 with detail)
# A new patch, from a clone with the change committed on top of the commit: git diff <commit> HEAD
#   RVT_WORK=<dir>           keep the source tree in its rvt-rs/ (default: a temporary directory)
#   CARGO_TARGET_DIR=<dir>   keep build outputs there (default: inside the source tree)
set -eu
# main on 2026-12-25, 74 commits after v0.31.0
PIN=eb968d76b9783f2d5960b40751aa65dfee9ca034
SUFFIX="${2:+-$2}"
if [ -n "$SUFFIX" ]; then DEFAULT=v0.15.0; else DEFAULT="$PIN"; fi
REF="${1:-$DEFAULT}"
PATCH="$(cd "$(dirname "$0")" && pwd)/rvt-wasm$SUFFIX.patch"
OUT="$(cd "$(dirname "$0")/.." && pwd)/vendor/rvt-rs$SUFFIX"
# rustup's cargo first: another one earlier on PATH may have no wasm32 target
export PATH="$HOME/.cargo/bin:$PATH"
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-stable}"
if [ -n "${RVT_WORK:-}" ]; then
  SRC="$RVT_WORK/rvt-rs"
  rm -rf "$SRC"
  mkdir -p "$SRC"
else
  SRC="$(mktemp -d)"
  trap 'rm -rf "$SRC"' EXIT
fi
# a clone's --branch takes no commit; a fetch takes a tag or a commit (its whole 40 digits)
git -C "$SRC" init -q
git -C "$SRC" fetch -q --depth 1 https://github.com/DrunkOnJava/rvt-rs.git "$REF"
git -C "$SRC" checkout -q FETCH_HEAD
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$SRC/target}"
(cd "$SRC" && git apply "$PATCH" && cargo build -p rvt-wasm --release --target wasm32-unknown-unknown --locked)
wasm-bindgen --target web --out-dir "$OUT" --out-name rvt "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/rvt_wasm.wasm"
if [ -z "$SUFFIX" ]; then
  { cat "$SRC/NOTICE"; echo; echo "----"; echo; cat "$SRC/LICENSE"; } > "$OUT/../../public/licences/rvt-rs.txt"
fi
echo "rvt-rs $REF built into $OUT"
