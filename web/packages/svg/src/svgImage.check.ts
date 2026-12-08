// Checks the picture helpers of the SVG reader (svgImage.ts) under Node. Run from web/:
//   npx tsx packages/svg/src/svgImage.check.ts
// Every picture header is built in the check, byte by byte, so the check needs no files.

import { dataUrlBytes, hrefFileName, pictureSize, sniffMime } from "./svgImage.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number): number[] => [n & 255, (n >>> 8) & 255];
const le24 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const bytesOf = (...parts: (number[] | string)[]): Uint8Array =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? ascii(p) : p)));

// PNG: the signature, then IHDR with its width and height (big-endian)
const png = (w: number, h: number): Uint8Array => bytesOf([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(w), be32(h), [8, 2, 0, 0, 0], [0, 0, 0, 0]);
// GIF89a: width and height little-endian at 6
const gif = (w: number, h: number): Uint8Array => bytesOf("GIF89a", le16(w), le16(h), [0x80, 0, 0]);
// JPEG: an APP0 segment, then a baseline frame (SOF0) with the height before the width
const jpeg = (w: number, h: number): Uint8Array => bytesOf([0xff, 0xd8], [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00], [0xff, 0xc0, 0x00, 0x11, 0x08, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255, 3]);
// WebP lossy (VP8X extended header): the canvas size minus one, 24 bits each
const webpX = (w: number, h: number): Uint8Array => bytesOf("RIFF", be32(0).reverse(), "WEBPVP8X", [10, 0, 0, 0], [0x10, 0, 0, 0], le24(w - 1), le24(h - 1));
// WebP lossless (VP8L): 0x2f, then 14 bits each of width minus one and height minus one
const webpL = (w: number, h: number): Uint8Array => {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return bytesOf("RIFF", [0, 0, 0, 0], "WEBPVP8L", [5, 0, 0, 0], [0x2f], le32(bits));
};
const le32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

check(pictureSize(png(640, 480))?.width === 640 && pictureSize(png(640, 480))?.height === 480, "a PNG's size is read from its IHDR (640 by 480)");
check(JSON.stringify(pictureSize(png(1, 4000))) === JSON.stringify({ width: 1, height: 4000 }), "a tall PNG reads both sides (1 by 4000)");
check(JSON.stringify(pictureSize(gif(300, 20))) === JSON.stringify({ width: 300, height: 20 }), "a GIF's size is read (300 by 20)");
check(JSON.stringify(pictureSize(jpeg(1024, 768))) === JSON.stringify({ width: 1024, height: 768 }), "a JPEG's frame size is read past its APP0 (1024 by 768)");
check(JSON.stringify(pictureSize(webpX(800, 600))) === JSON.stringify({ width: 800, height: 600 }), "a WebP extended header's size is read (800 by 600)");
check(JSON.stringify(pictureSize(webpL(120, 33))) === JSON.stringify({ width: 120, height: 33 }), "a lossless WebP's size is read (120 by 33)");
check(pictureSize(bytesOf("nope, not a picture")) === null, "bytes that are no picture give no size");
check(pictureSize(png(0, 10)) === null, "a zero-width PNG gives no size");
check(sniffMime(png(1, 1)) === "image/png" && sniffMime(jpeg(1, 1)) === "image/jpeg" && sniffMime(gif(1, 1)) === "image/gif" && sniffMime(webpX(1, 1)) === "image/webp", "the media type is sniffed from the first bytes");

// data URLs: base64 with white space inside (an SVG breaks its base64 over lines), a media type, and a sniffed one
const hello = dataUrlBytes("data:text/plain;base64,aGVs\n   bG8=");
check(hello !== null && new TextDecoder().decode(hello.bytes) === "hello" && hello.mime === "text/plain", "a base64 data URL with white space decodes to its bytes and media type");
const pngUrl = `data:;base64,${btoa(String.fromCharCode(...png(2, 3)))}`;
const sniffed = dataUrlBytes(pngUrl);
check(sniffed !== null && sniffed.mime === "image/png" && pictureSize(sniffed.bytes)?.height === 3, "a data URL with no media type is sniffed as PNG and its size read");
const pct = dataUrlBytes("data:image/svg+xml,%3Csvg%2F%3E");
check(pct !== null && new TextDecoder().decode(pct.bytes) === "<svg/>" && pct.mime === "image/svg+xml", "a percent-encoded data URL decodes");
check(dataUrlBytes("image.png") === null, "a file name is not a data URL");
check(dataUrlBytes("data:image/png;base64,@@@") === null, "base64 that does not decode gives null");

// the file a sibling reference names: its folders are dropped, and percent-escapes decoded
check(hrefFileName("../../../resources/image.png") === "image.png", "a relative href names its file");
check(hrefFileName("pics\\my%20photo.jpg") === "my photo.jpg", "a Windows path with an escaped space names its file");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all svgImage checks pass");
