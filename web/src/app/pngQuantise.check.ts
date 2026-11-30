// Checks the palette PNG Compress Images writes for a picture with clear parts: run with `npx tsx src/app/pngQuantise.check.ts`.

import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { pngPalette, quantise, smallest } from "./pngQuantise.ts";

const W = 64;
const H = 48;
// a smooth gradient with a clear corner and a half-clear band, like a cut-out photo
const px = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    px[o] = x * 4;
    px[o + 1] = y * 5;
    px[o + 2] = (x + y) * 2;
    px[o + 3] = x < 10 && y < 10 ? 0 : y > 40 ? 128 : 255;
  }
}

const q = quantise(px, W, H);
assert.ok(q.palette.length / 4 <= 256, "at most 256 colours");
assert.equal([...q.palette.subarray(0, 4)].join(), "0,0,0,0", "clear pixels share the first, exact clear entry");
assert.equal(q.indices[0], 0);
assert.notEqual(q.indices[(H - 1) * W + 30], 0);
// every pixel lands near its own colour, and clear stays clear
let worst = 0;
for (let i = 0; i < W * H; i++) {
  const p = q.indices[i] * 4;
  if (px[i * 4 + 3] === 0) assert.equal(q.palette[p + 3], 0);
  else worst = Math.max(worst, Math.abs(q.palette[p] - px[i * 4]), Math.abs(q.palette[p + 3] - px[i * 4 + 3]));
}
assert.ok(worst <= 24, `colours stay close (worst ${worst})`);

const png = await pngPalette(px, W, H);
assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// read the chunks back: header says indexed 8-bit, a palette, a tRNS, and the data inflates to the rows
const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
const seen: string[] = [];
let idat: Uint8Array = new Uint8Array(0);
for (let at = 8; at < png.length; ) {
  const n = view.getUint32(at);
  const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
  seen.push(type);
  if (type === "IHDR") {
    assert.equal(view.getUint32(at + 8), W);
    assert.equal(view.getUint32(at + 12), H);
    assert.equal(png[at + 16], 8);
    assert.equal(png[at + 17], 3);
  }
  if (type === "IDAT") idat = png.subarray(at + 8, at + 8 + n);
  at += 12 + n;
}
assert.deepEqual(seen, ["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
const rows = inflateSync(idat);
assert.equal(rows.length, (W + 1) * H);
// undo each row's filter and compare with the indices
const back = new Uint8Array(W * H);
for (let y = 0; y < H; y++) {
  const f = rows[y * (W + 1)];
  assert.ok(f === 0 || f === 2);
  for (let x = 0; x < W; x++) back[y * W + x] = (rows[y * (W + 1) + 1 + x] + (f === 2 ? back[(y - 1) * W + x] : 0)) & 255;
}
assert.deepEqual(back, q.indices);
assert.ok(png.length < px.length / 2, `smaller than the raw pixels (${png.length} bytes)`);

// a picture with few colours keeps them exactly
const flat = new Uint8Array(16 * 16 * 4);
for (let i = 0; i < 256; i++) flat.set(i % 2 ? [255, 0, 0, 255] : [0, 0, 255, 0], i * 4);
const f = quantise(flat, 16, 16);
assert.equal(f.palette.length / 4, 2);
// smallest: an opaque picture with an alpha channel keeps whichever of the JPEG and PNG results is smaller, never a bigger one
const jp = { bytes: new Uint8Array(100) };
const pg = { bytes: new Uint8Array(40) };
assert.equal(smallest<typeof jp | string>(jp, pg), pg);
assert.equal(smallest<typeof jp | string>(pg, jp), pg);
assert.equal(smallest<typeof jp | string>("larger", pg), pg);
assert.equal(smallest<typeof jp | string>(jp, "larger"), jp);
assert.equal(smallest<typeof jp | string>("larger", "larger"), "larger");
console.log("pngQuantise: ok");
