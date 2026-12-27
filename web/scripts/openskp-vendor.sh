#!/bin/sh
# Rebuilds web/vendor/openskp from openskp's TypeScript source (github.com/iamahsanmehmood/openskp, MIT) at the commit
# pinned below. Rodeo reads and writes SketchUp files through this build, by the "openskp" alias in tsconfig.json and
# vite.config.ts, because no release on npm has the fixes it needs: 1.9.0 to 1.11.0 stop reading a 2017 model's top-level
# list at its last guide line, with nothing said. When a release after 1.11.0 is out, go back to it: raise the version in
# package.json and packages/skp/package.json, drop the two aliases and this folder, and run packages/skp's checks.
#   scripts/openskp-vendor.sh
#   OPENSKP_SRC=<clone>   read the pinned commit from this clone instead of GitHub
set -eu
PIN=dbaf1b1aea0a63c32a79bb1e37902e4e3b2515ed
WEB="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$WEB/vendor/openskp"
SRC="$(mktemp -d)"
trap 'rm -rf "$SRC"' EXIT
if [ -n "${OPENSKP_SRC:-}" ]; then
  git -C "$OPENSKP_SRC" --work-tree="$SRC" checkout -q "$PIN" -- packages/typescript LICENSE
else
  git -C "$SRC" init -q
  git -C "$SRC" fetch -q --depth 1 https://github.com/iamahsanmehmood/openskp.git "$PIN"
  git -C "$SRC" checkout -q FETCH_HEAD
fi
TS="$SRC/packages/typescript"
ln -s "$WEB/node_modules" "$TS/node_modules"
rm -rf "$OUT"
mkdir -p "$OUT"
# earcut and flatbuffers go in (openskp wants a newer earcut than Rodeo's); fflate is shared with Rodeo. fs and path are
# asked for only by its functions that take a file name, which Rodeo doesn't call
"$WEB/node_modules/.bin/esbuild" "$TS/src/index.ts" --bundle --format=esm --target=es2022 --platform=neutral \
  --external:fflate --external:fs --external:path --alias:earcut="$WEB/node_modules/openskp/node_modules/earcut" --main-fields=module,main \
  --legal-comments=inline --outfile="$OUT/index.js"
"$WEB/node_modules/.bin/tsc" "$TS/src/index.ts" --ignoreConfig --declaration --emitDeclarationOnly --skipLibCheck --target es2022 \
  --module esnext --moduleResolution bundler --lib es2022,dom --types node --outDir "$SRC/types" || true
[ -f "$SRC/types/index.d.ts" ] || { echo "no declarations were written" >&2; exit 1; }
(cd "$SRC/types" && find . -name '*.d.ts' | while read -r f; do mkdir -p "$OUT/$(dirname "$f")"; cp "$f" "$OUT/$f"; done)
cp "$SRC/LICENSE" "$OUT/LICENSE"
echo "openskp $PIN: $(wc -c < "$OUT/index.js") bytes"
