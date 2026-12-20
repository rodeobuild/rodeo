// Checks the GIF writer three ways, to the bit: gifenc 1.0.3 (the npm library the editor used until now, read from
// node_modules), gif.ts's TypeScript body and codecs.wasm's gif.rs (through index.ts's routed gifFrame and gifFile). The
// frames are streamed the way the editor writes them: each frame is one gifFrame call, which gives the bytes gifenc's
// writeFrame appends for it, and gifFile writes the header from the first frame's palette, the blocks and the trailer.
// Each block is held to the bytes gifenc appended for that frame, and the file to gifenc's file.
//
// Made-up frames: solid, gradients, noise (which fills the LZW table and clears it), few colours, more than 256 colours
// (quantize merges the bins), transparent pixels, 1 x 1, odd sizes, a 30-frame sequence, frames of two sizes; every palette
// size from 1 to 256 (frames of N distinct colours, so the colour table of each size is written); and the frame options
// (delays, disposal, transparency) with several loop counts. Run from web/:
//   npx tsx packages/codecs/src/gifWasm.check.ts </dev/null
// The timing of 100 frames of 800 x 600 is in RUST.md (it takes minutes). `npx tsx scripts/rust.ts check` makes sure
// codecs.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gifFile as gifFileTs, gifFrame as gifFrameTs, type GifHead } from "./gif.ts";
import { gifFile, gifFrame } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const WASM = new URL("../codecs.wasm", import.meta.url);
await wasm.use(readFileSync(WASM));
check(wasm.inUse(), `codecs.wasm starts (${readFileSync(WASM).length.toLocaleString("en")} bytes)`);

// gifenc is CommonJS: require gives its exports object under Node and under tsx alike.
interface GifencWriter {
  writeFrame(index: Uint8Array, width: number, height: number, opts: { palette?: number[][]; delay?: number; repeat?: number; dispose?: number; transparent?: boolean; transparentIndex?: number }): void;
  finish(): void;
  bytes(): Uint8Array;
}
interface Gifenc {
  GIFEncoder(): GifencWriter;
  quantize(rgba: Uint8Array | Uint8ClampedArray, maxColors: number, opts?: { format?: string }): number[][];
  applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: number[][], format?: string): Uint8Array;
}
const gifenc = createRequire(import.meta.url)("gifenc") as Gifenc;

// ---- helpers -----------------------------------------------------------------------------------------------------

/** a seeded generator (mulberry32), so every run checks the same frames */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = prng(4117);
const int = (n: number): number => Math.floor(rnd() * n);

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** the first byte where two arrays part, for a failure's message */
function firstDiff(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `lengths ${a.length} and ${b.length}`;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `first difference at byte ${i}`;
  return "none";
}

type Rgba = Uint8ClampedArray;

/** One frame to write: its pixels, its size and its options. */
interface Shot {
  w: number;
  h: number;
  px: Rgba;
  delay?: number;
  dispose?: number;
  transparent?: boolean;
  transparentIndex?: number;
}

function solid(w: number, h: number, r: number, g: number, b: number): Rgba {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([r, g, b, 255], i * 4);
  return px;
}

function gradient(w: number, h: number, shift: number): Rgba {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      px[o] = (x * 255) / Math.max(1, w - 1);
      px[o + 1] = (y * 255) / Math.max(1, h - 1);
      px[o + 2] = ((x + y + shift) * 3) & 255;
      px[o + 3] = 255;
    }
  return px;
}

function noise(w: number, h: number): Rgba {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = int(256);
    px[i * 4 + 1] = int(256);
    px[i * 4 + 2] = int(256);
    px[i * 4 + 3] = 255;
  }
  return px;
}

/** `colours` colours in blocks: a few colours, each block one of them */
function fewColours(w: number, h: number, colours: number): Rgba {
  const palette = Array.from({ length: colours }, () => [int(256), int(256), int(256)]);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = palette[((x >> 3) + (y >> 3) * 3) % colours]!;
      px.set([c[0]!, c[1]!, c[2]!, 255], (y * w + x) * 4);
    }
  return px;
}

/** pixels with alpha: some fully transparent, some half */
function withAlpha(w: number, h: number): Rgba {
  const px = noise(w, h);
  for (let i = 0; i < w * h; i++) {
    const a = int(3);
    px[i * 4 + 3] = a === 0 ? 0 : a === 1 ? 128 : 255;
  }
  return px;
}

/** `n` pixels of `n` distinct colours, each colour a 5-5-5 value so that its rgb565 bin holds that one colour only */
function distinctColours(w: number, h: number, n: number): Rgba {
  const seen = new Set<number>();
  const colours: number[][] = [];
  while (colours.length < n) {
    const r5 = int(32);
    const g5 = int(32);
    const b5 = int(32);
    const key = (r5 << 10) | (g5 << 5) | b5;
    if (seen.has(key)) continue;
    seen.add(key);
    colours.push([r5 << 3, g5 << 3, b5 << 3]);
  }
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const c = colours[int(n)]!;
    px.set([c[0]!, c[1]!, c[2]!, 255], i * 4);
  }
  // make sure every colour is in the picture, so the palette has n entries
  for (let k = 0; k < n && k < w * h; k++) px.set([colours[k]![0]!, colours[k]![1]!, colours[k]![2]!, 255], k * 4);
  return px;
}

/**
 * gifenc's file for the shots, and the bytes its writeFrame appends for each shot (the first includes the header, so
 * the blocks to compare are from the second on).
 */
function gifencRun(shots: readonly Shot[], repeat: number): { file: Uint8Array; appended: Uint8Array[] } {
  const enc = gifenc.GIFEncoder();
  const appended: Uint8Array[] = [];
  let before = 0;
  for (const s of shots) {
    const palette = gifenc.quantize(s.px, 256, { format: "rgb565" });
    const index = gifenc.applyPalette(s.px, palette, "rgb565");
    enc.writeFrame(index, s.w, s.h, { palette, delay: s.delay, dispose: s.dispose, transparent: s.transparent, transparentIndex: s.transparentIndex, repeat });
    const now = enc.bytes();
    appended.push(now.slice(before));
    before = now.length;
  }
  enc.finish();
  return { file: enc.bytes(), appended };
}

/** the file as the editor streams it: a gifFrame per shot (the first one's palette is the header's), then gifFile */
function streamedRun(shots: readonly Shot[], repeat: number, routed: boolean): { file: Uint8Array; blocks: Uint8Array[] } {
  const frame = routed ? gifFrame : gifFrameTs;
  const blocks: Uint8Array[] = [];
  let head: GifHead | null = null;
  shots.forEach((s, i) => {
    const f = frame(s.px, s.w, s.h, { first: i === 0, delay: s.delay, dispose: s.dispose, transparent: s.transparent, transparentIndex: s.transparentIndex });
    if (i === 0) head = { width: s.w, height: s.h, palette: f.palette, repeat };
    blocks.push(f.block);
  });
  const file = routed ? gifFile(head!, blocks) : gifFileTs(head!, blocks);
  return { file, blocks };
}

/** the streamed file, its blocks and gifenc's, held equal: the file and each block after the first */
function checkShots(name: string, shots: readonly Shot[], repeat = 0): void {
  const ref = gifencRun(shots, repeat);
  const ts = streamedRun(shots, repeat, false);
  const mod = streamedRun(shots, repeat, true);
  check(same(ref.file, ts.file), `${name}: gif.ts file equals gifenc (${ref.file.length} bytes; ${firstDiff(ref.file, ts.file)})`);
  check(same(ref.file, mod.file), `${name}: codecs.wasm file equals gifenc (${firstDiff(ref.file, mod.file)})`);
  let blocksOk = true;
  for (let i = 1; i < shots.length; i++) {
    if (!same(ref.appended[i]!, ts.blocks[i]!) || !same(ref.appended[i]!, mod.blocks[i]!)) {
      blocksOk = false;
      check(false, `${name}: block ${i} differs from gifenc's writeFrame bytes (ts ${firstDiff(ref.appended[i]!, ts.blocks[i]!)}, module ${firstDiff(ref.appended[i]!, mod.blocks[i]!)})`);
    }
  }
  if (blocksOk) check(true, `${name}: each block equals the bytes gifenc's writeFrame appends (${Math.max(0, shots.length - 1)} after the first)`);
}

// ---- frames ---------------------------------------------------------------------------------------------------------

const delay = 1000 / 15;
const cases: { name: string; shots: Shot[] }[] = [
  { name: "solid 64 x 48", shots: [{ w: 64, h: 48, px: solid(64, 48, 200, 30, 90), delay }] },
  { name: "gradient 100 x 75", shots: [{ w: 100, h: 75, px: gradient(100, 75, 0), delay }] },
  { name: "noise 120 x 90 (LZW table clears)", shots: [{ w: 120, h: 90, px: noise(120, 90), delay }] },
  { name: "noise 300 x 300 (many clears)", shots: [{ w: 300, h: 300, px: noise(300, 300), delay }] },
  { name: "four colours 80 x 60", shots: [{ w: 80, h: 60, px: fewColours(80, 60, 4), delay }] },
  { name: "exactly 256 colours 64 x 64", shots: [{ w: 64, h: 64, px: fewColours(64, 64, 256), delay }] },
  { name: "over 256 colours 96 x 96", shots: [{ w: 96, h: 96, px: fewColours(96, 96, 300), delay }] },
  { name: "transparent pixels 50 x 40", shots: [{ w: 50, h: 40, px: withAlpha(50, 40), delay }] },
  { name: "1 x 1", shots: [{ w: 1, h: 1, px: solid(1, 1, 7, 8, 9), delay }] },
  { name: "odd 37 x 23", shots: [{ w: 37, h: 23, px: gradient(37, 23, 5), delay }] },
  { name: "strip 1 x 97", shots: [{ w: 1, h: 97, px: noise(1, 97), delay }] },
  {
    name: "30 frames 40 x 30 (a sequence)",
    shots: Array.from({ length: 30 }, (_, i) => ({ w: 40, h: 30, px: i % 3 === 0 ? noise(40, 30) : gradient(40, 30, i * 7), delay })),
  },
  {
    name: "two sizes (the header takes the first frame's)",
    shots: [
      { w: 20, h: 10, px: fewColours(20, 10, 5), delay },
      { w: 12, h: 8, px: fewColours(12, 8, 3), delay: 0 },
      { w: 20, h: 10, px: fewColours(20, 10, 5), delay: 250 },
    ],
  },
];
for (const c of cases) checkShots(c.name, c.shots);

// ---- palette sizes: frames of N distinct colours, so the palette is N entries and its colour table is written -----

for (const n of [1, 2, 3, 4, 5, 7, 8, 9, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129, 200, 255, 256]) {
  checkShots(`palette of ${n} colours`, [
    { w: 70, h: 50, px: distinctColours(70, 50, n), delay },
    { w: 70, h: 50, px: distinctColours(70, 50, Math.max(1, n - 1)), delay },
  ]);
}

// ---- frame options: delays, disposal, transparency, loop counts -----------------------------------------------------

const optionShots: Shot[] = [
  { w: 20, h: 10, px: fewColours(20, 10, 16), delay, dispose: 2, transparent: true, transparentIndex: 5 },
  { w: 20, h: 10, px: fewColours(20, 10, 16), delay: 0 },
  { w: 20, h: 10, px: fewColours(20, 10, 4), delay: 123.4, dispose: 0 },
  { w: 12, h: 10, px: fewColours(12, 10, 16), delay: 99999, dispose: -1, transparent: false, transparentIndex: 15 },
  { w: 9, h: 10, px: fewColours(9, 10, 16), delay: NaN, dispose: 7, transparent: true },
];
for (const repeat of [0, -1, 3, 65535]) checkShots(`options, loop ${repeat}`, optionShots, repeat);

console.log(failures === 0 ? "\nall gif checks pass" : `\n${failures} check${failures === 1 ? "" : "s"} failed`);
if (failures > 0) process.exit(1);
