// Checks the colour a picture fill paints as: the average of its smaller preview, each pixel weighted by its
// alpha, so a fill whose picture is light or dark is not painted black. A picture fill is a top-level picture
// record a negative fill pattern names. Run from web/:
//   npx tsx packages/vwx/src/pictureFill.check.ts
// Synthetic pictures only, built in the check (a PNG of known pixels inside a picture record). Prints ok or
// FAIL per check and exits non-zero on failure.

import { deflateSync } from "node:zlib";
import { concat, crc32, setU32be } from "./bytes.ts";
import { Rec } from "./records.ts";
import { newPreview, pictureColour } from "./resources.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** An RGBA PNG of width by height pixels, each [r, g, b, a], rows top to bottom. */
function pngRgba(width: number, height: number, pixels: readonly number[][]): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    setU32be(out, 0, data.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    setU32be(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  setU32be(head, 0, width);
  setU32be(head, 4, height);
  head[8] = 8;
  head[9] = 6;
  const row = 1 + 4 * width;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) raw.set(pixels[y * width + x], y * row + 1 + 4 * x);
  }
  return concat([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

/** A picture record (type 119) holding one preview per given image. */
function picture(...images: { width: number; height: number; pixels: number[][] }[]): Rec {
  const record = new Rec(newPreview(pngRgba(1, 1, [[0, 0, 0, 255]]), 1, 1, "image/png"));
  record.children = images.map((im) => new Rec(newPreview(pngRgba(im.width, im.height, im.pixels), im.width, im.height, "image/png")));
  return record;
}

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const GREEN = [0, 255, 0, 255];
const CLEAR_WHITE = [255, 255, 255, 0];

check(pictureColour(picture({ width: 2, height: 1, pixels: [RED, BLUE] })) === "#800080", "two opaque pixels, red and blue, average to #800080");
check(pictureColour(picture({ width: 3, height: 1, pixels: [RED, RED, CLEAR_WHITE] })) === "#ff0000", "a transparent pixel does not pull the average grey");
check(pictureColour(picture({ width: 4, height: 4, pixels: Array.from({ length: 16 }, () => GREEN) }, { width: 1, height: 1, pixels: [BLUE] })) === "#0000ff", "the smaller preview is the one averaged");
check(pictureColour(picture({ width: 2, height: 1, pixels: [CLEAR_WHITE, CLEAR_WHITE] })) === null, "a picture with no visible pixel has no colour");
check(pictureColour(new Rec(newPreview(pngRgba(1, 1, [RED]), 1, 1, "image/png"))) === null, "a picture record with no preview has no colour");

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
