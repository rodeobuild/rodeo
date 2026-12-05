#!/bin/sh
# Rebuilds web/vendor/rvt-rs from rvt-rs's source (github.com/DrunkOnJava/rvt-rs, Apache-2.0):
# the Revit reader Rodeo's Revit import runs in a worker. Needs rustup's wasm32-unknown-unknown
# target and wasm-bindgen-cli of the version rvt-rs's Cargo.lock pins (0.2.118 at v0.27.0 and
# v0.15.0). rvt-wasm.patch lets the open limits ask for every boxed element's saved mesh
# (savedMeshes: "all") and for family extrusions (familyExtrusions), which rvt-rs's own binding
# doesn't offer, and carries Rodeo's admission rules and retry passes (vendor/rvt-rs/README.md).
# With "detail", it builds vendor/rvt-rs-detail from rvt-wasm-detail.patch instead, on v0.15.0:
# the slow last pass for the elements left as boxes, which the import's worker runs once the
# drawing is open (thirdPass: "only"). Only the main build writes public/licences/rvt-rs.txt.
#   scripts/rvt-wasm.sh [tag] [detail]   (default v0.27.0, or v0.15.0 with detail)
set -eu
SUFFIX="${2:+-$2}"
if [ -n "$SUFFIX" ]; then DEFAULT=v0.15.0; else DEFAULT=v0.27.0; fi
TAG="${1:-$DEFAULT}"
PATCH="$(cd "$(dirname "$0")" && pwd)/rvt-wasm$SUFFIX.patch"
OUT="$(cd "$(dirname "$0")/.." && pwd)/vendor/rvt-rs$SUFFIX"
SRC="$(mktemp -d)"
git clone --quiet --depth 1 --branch "$TAG" https://github.com/DrunkOnJava/rvt-rs.git "$SRC"
(cd "$SRC" && git apply "$PATCH" && cargo build -p rvt-wasm --release --target wasm32-unknown-unknown --locked)
wasm-bindgen --target web --out-dir "$OUT" --out-name rvt "$SRC/target/wasm32-unknown-unknown/release/rvt_wasm.wasm"
if [ -z "$SUFFIX" ]; then
  { cat "$SRC/NOTICE"; echo; echo "----"; echo; cat "$SRC/LICENSE"; } > "$OUT/../../public/licences/rvt-rs.txt"
fi
rm -rf "$SRC"
echo "rvt-rs $TAG built into $OUT"
