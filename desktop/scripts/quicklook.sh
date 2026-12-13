#!/bin/sh
# Builds the two Quick Look extensions (Finder thumbnails and Space-bar previews) and the probe
# tool, as universal (arm64 and x86_64) binaries, into desktop/quicklook/build/.
#
#   sh desktop/scripts/quicklook.sh
#
# The extensions are signed with APPLE_SIGNING_IDENTITY when it is set (a Developer ID name, see
# SIGNING.md), else ad-hoc (-), which runs on the machine that built them. The Tauri build copies
# the .appex bundles into Rodeo.app/Contents/PlugIns (tauri.quicklook.conf.json, given with --config), and the
# app is signed after them. macOS only. Needs the Xcode command line tools (swiftc, codesign, lipo).
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
QL="$HERE/../quicklook"
OUT="$QL/build"
MIN="13.3"
IDENTITY="${APPLE_SIGNING_IDENTITY:--}"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "quicklook: macOS only" >&2
  exit 1
fi

rm -rf "$OUT"
mkdir -p "$OUT/tmp"

# build_arch <arch> <out> <module> <source files...>: one arm64 or x86_64 executable
build_arch() {
  arch=$1; out=$2; module=$3; shift 3
  swiftc -parse-as-library -O -module-name "$module" \
    -target "$arch-apple-macos$MIN" \
    -Xlinker -e -Xlinker _NSExtensionMain \
    -framework QuickLookThumbnailing -framework QuickLookUI -framework ImageIO \
    -o "$out" "$@"
}

# build_appex <name> <plist> <executable> <principal source> <module> ...: one universal .appex
build_appex() {
  name=$1; plist=$2; exe=$3; module=$4; src=$5
  bundle="$OUT/$name.appex"
  mkdir -p "$bundle/Contents/MacOS"
  cp "$QL/$plist" "$bundle/Contents/Info.plist"
  build_arch arm64 "$OUT/tmp/$exe-arm64" "$module" "$QL/$src" "$QL/EmbeddedPreview.swift" "$QL/Picture.swift"
  build_arch x86_64 "$OUT/tmp/$exe-x86_64" "$module" "$QL/$src" "$QL/EmbeddedPreview.swift" "$QL/Picture.swift"
  lipo -create "$OUT/tmp/$exe-arm64" "$OUT/tmp/$exe-x86_64" -output "$bundle/Contents/MacOS/$exe"
  codesign --force --sign "$IDENTITY" --entitlements "$QL/Extension.entitlements" \
    ${APPLE_SIGNING_IDENTITY:+--options runtime --timestamp} "$bundle"
}

build_appex RodeoQuickLookThumbnail Thumbnail-Info.plist RodeoQuickLookThumbnail RodeoQLThumbnail ThumbnailProvider.swift
build_appex RodeoQuickLookPreview Preview-Info.plist RodeoQuickLookPreview RodeoQLPreview PreviewProvider.swift

# the probe: the same extractor, as a command-line tool, to test it on files without an app
for arch in arm64 x86_64; do
  swiftc -O -module-name RodeoQLProbe -target "$arch-apple-macos$MIN" \
    -o "$OUT/tmp/probe-$arch" "$QL/probe.swift" "$QL/EmbeddedPreview.swift"
done
lipo -create "$OUT/tmp/probe-arm64" "$OUT/tmp/probe-x86_64" -output "$OUT/probe"
rm -rf "$OUT/tmp"
echo "quicklook: built $OUT"
