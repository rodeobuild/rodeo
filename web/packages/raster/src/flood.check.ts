// node check: npx tsx src/app/raster/flood.check.ts
import assert from "node:assert/strict";
import { floodMask } from "./flood.ts";
import { newRaster } from "./types.ts";

// a 6×4 picture: a red ring of 1 px round a white middle, and a white pixel outside the ring
const r = newRaster(6, 4);
const set = (x: number, y: number, c: [number, number, number, number]): void => r.data.set(c, (y * 6 + x) * 4);
for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) set(x, y, [255, 0, 0, 255]);
set(1, 1, [255, 255, 255, 255]);
set(2, 1, [250, 250, 250, 255]);
set(1, 2, [255, 255, 255, 255]);
set(5, 3, [255, 255, 255, 255]);

const c = floodMask(r, 1, 1, 10, true);
assert.equal([...c.data].filter((v) => v === 255).length, 3, "contiguous takes the joined whites");
assert.equal(c.data[3 * 6 + 5], 0, "not the lone white");
const all = floodMask(r, 1, 1, 10, false);
assert.equal([...all.data].filter((v) => v === 255).length, 4, "discontiguous takes every white");
const tight = floodMask(r, 1, 1, 0, true);
assert.equal([...tight.data].filter((v) => v === 255).length, 2, "tolerance 0 leaves out the near-white");
const red = floodMask(r, 0, 0, 0, true);
assert.equal([...red.data].filter((v) => v === 255).length, 20, "the red joined round the edge");
const aa = floodMask(r, 1, 1, 10, true, true);
assert.ok([...aa.data].some((v) => v === 128), "anti-alias softens the edge");
assert.equal(floodMask(r, 9, 9, 10, true).data.some((v) => v), false, "off the picture: nothing");
console.log("ok flood");
