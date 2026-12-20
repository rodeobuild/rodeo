// Checks the GIF writer three ways, to the bit: gifenc 1.0.3 (the npm library the editor used until now, read from
// node_modules), gif.ts's TypeScript body (gifFrame and gifFile), and codecs.wasm's gif.rs (through index.ts's routed
// gifFrame and gifFile). Made-up frames: solid, gradients, noise (which fills the LZW table and clears it), few colours,
// more than 256 colours (quantize merges the bins), transparent pixels, 1 x 1, odd sizes, many frames in one file, every
// palette size from 1 to 256 written as a colour table, and the file options (delays, disposal, transparency, loop counts,
// a frame with no palette of its own). The timing of 100 frames of 800 x 600 is in RUST.md (it takes minutes).
// Run from web/:
//   npx tsx packages/codecs/src/gifWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure codecs.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gifFile as gifFileTs, gifFrame as gifFrameTs, type GifFrame, type GifPalette } from "./gif.ts";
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

// gifenc is read from node_modules: its package has no ESM export, so the default object carries its functions.
// The name is held in a variable so no types are needed for it.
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
// (read with require: gifenc is CommonJS, and require gives its exports object under Node and under tsx alike)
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

function paletteSame(a: number[][], b: number[][]): boolean {
  if (a.length !== b.length) return false;
  return a.every((c, i) => c.length === b[i]!.length && c.every((v, j) => Object.is(v, b[i]![j])));
}

type Rgba = Uint8ClampedArray;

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
      const o = (y * w + x) * 4;
      px.set([c[0]!, c[1]!, c[2]!, 255], o);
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

// The three ways of one frame and of one file. A frame is quantized by gifenc, by gif.ts and by the module.
interface Case {
  name: string;
  frames: { w: number; h: number; px: Rgba }[];
}

function gifencFile(frames: { w: number; h: number; px: Rgba }[], delay: number): Uint8Array {
  const enc = gifenc.GIFEncoder();
  for (const f of frames) {
    const palette = gifenc.quantize(f.px, 256);
    enc.writeFrame(gifenc.applyPalette(f.px, palette), f.w, f.h, { palette, delay, repeat: 0 });
  }
  enc.finish();
  return enc.bytes();
}

/** the file made from each frame's gifFrame: TypeScript (gif.ts) or routed (module when handed), with gifFile */
function fileOf(frames: { w: number; h: number; px: Rgba }[], delay: number, routed: boolean): Uint8Array {
  const made: GifFrame[] = frames.map((f) => {
    const img = routed ? gifFrame(f.px) : gifFrameTs(f.px);
    return { index: img.index, width: f.w, height: f.h, palette: img.palette, delay };
  });
  return routed ? gifFile(made, 0) : gifFileTs(made, 0);
}

function checkCase(c: Case): void {
  const delay = 1000 / 15;
  const ref = gifencFile(c.frames, delay);
  const ts = fileOf(c.frames, delay, false);
  const mod = fileOf(c.frames, delay, true);
  check(same(ref, ts), `${c.name}: gif.ts equals gifenc (${ref.length} bytes; ${firstDiff(ref, ts)})`);
  check(same(ref, mod), `${c.name}: codecs.wasm equals gifenc (${firstDiff(ref, mod)})`);
  // each frame's palette and index, as the quantizer and the mapping give them
  for (let i = 0; i < c.frames.length; i++) {
    const f = c.frames[i]!;
    const p = gifenc.quantize(f.px, 256);
    const idx = gifenc.applyPalette(f.px, p);
    const t = gifFrameTs(f.px);
    const m = gifFrame(f.px);
    const ok = paletteSame(p, t.palette) && same(idx, t.index) && paletteSame(p, m.palette) && same(idx, m.index);
    if (!ok) check(false, `${c.name}: frame ${i} palette ${p.length} against ts ${t.palette.length}, module ${m.palette.length}`);
  }
  check(true, `${c.name}: every frame's palette and indexes equal gifenc's (${c.frames.length} frame${c.frames.length === 1 ? "" : "s"})`);
}

// ---- frames ---------------------------------------------------------------------------------------------------------

const cases: Case[] = [
  { name: "solid 64 x 48", frames: [{ w: 64, h: 48, px: solid(64, 48, 200, 30, 90) }] },
  { name: "gradient 100 x 75", frames: [{ w: 100, h: 75, px: gradient(100, 75, 0) }] },
  { name: "noise 120 x 90 (LZW table clears)", frames: [{ w: 120, h: 90, px: noise(120, 90) }] },
  { name: "noise 300 x 300 (many clears)", frames: [{ w: 300, h: 300, px: noise(300, 300) }] },
  { name: "four colours 80 x 60", frames: [{ w: 80, h: 60, px: fewColours(80, 60, 4) }] },
  { name: "exactly 256 colours 64 x 64", frames: [{ w: 64, h: 64, px: fewColours(64, 64, 256) }] },
  { name: "over 256 colours 96 x 96", frames: [{ w: 96, h: 96, px: fewColours(96, 96, 300) }] },
  { name: "transparent pixels 50 x 40", frames: [{ w: 50, h: 40, px: withAlpha(50, 40) }] },
  { name: "1 x 1", frames: [{ w: 1, h: 1, px: solid(1, 1, 7, 8, 9) }] },
  { name: "odd 37 x 23", frames: [{ w: 37, h: 23, px: gradient(37, 23, 5) }] },
  { name: "strip 1 x 97", frames: [{ w: 1, h: 97, px: noise(1, 97) }] },
  {
    name: "30 frames 40 x 30 (a sequence)",
    frames: Array.from({ length: 30 }, (_, i) => ({ w: 40, h: 30, px: i % 3 === 0 ? noise(40, 30) : gradient(40, 30, i * 7) })),
  },
];
for (const c of cases) checkCase(c);

// ---- palette sizes: the colour table of every size, with indexes over the whole byte range --------------------------

for (const n of [1, 2, 3, 4, 5, 7, 8, 9, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129, 200, 255, 256]) {
  const palette: GifPalette = Array.from({ length: n }, () => [int(256), int(256), int(256)]);
  const index = new Uint8Array(70 * 50);
  for (let i = 0; i < index.length; i++) index[i] = int(256);
  const frames = [
    { index, width: 70, height: 50, palette, delay: 40 },
    { index: new Uint8Array(index.map((v) => (v + 3) & 255)), width: 70, height: 50, palette: palette.slice(0, Math.max(1, n - 1)), delay: 40 },
  ];
  // gifenc writes the frames the same way with the same palettes
  const enc = gifenc.GIFEncoder();
  for (const f of frames) enc.writeFrame(f.index, f.width, f.height, { palette: f.palette, delay: f.delay, repeat: 0 });
  enc.finish();
  const ref = enc.bytes();
  const ts = gifFileTs(frames, 0);
  const mod = gifFile(frames, 0);
  if (!same(ref, ts) || !same(ref, mod)) check(false, `palette size ${n}: ${firstDiff(ref, ts)}, module ${firstDiff(ref, mod)}`);
}
check(true, "palette sizes 1 to 256, with a second frame on a smaller palette: gif.ts and codecs.wasm equal gifenc");

// ---- file options: delays, disposal, transparency, loop counts, and a frame with no palette of its own -------------

const optionFrames = (): { index: Uint8Array; width: number; height: number; palette?: number[][]; delay: number; dispose?: number; transparent?: boolean; transparentIndex?: number }[] => {
  const palette = Array.from({ length: 16 }, () => [int(256), int(256), int(256)]);
  const index = (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = int(16);
    return out;
  };
  return [
    { index: index(200), width: 20, height: 10, palette, delay: 1000 / 15, dispose: 2, transparent: true, transparentIndex: 5 },
    { index: index(200), width: 20, height: 10, delay: 0 },
    { index: index(200), width: 20, height: 10, palette: palette.slice(0, 4), delay: 123.4, dispose: 0 },
    { index: index(120), width: 12, height: 10, palette, delay: 99999, dispose: -1, transparent: false, transparentIndex: 15 },
    { index: index(90), width: 9, height: 10, palette, delay: NaN, dispose: 7, transparent: true },
  ];
};
for (const repeat of [0, -1, 3, 65535]) {
  const frames = optionFrames();
  const enc = gifenc.GIFEncoder();
  for (const f of frames) enc.writeFrame(f.index, f.width, f.height, { palette: f.palette, delay: f.delay, dispose: f.dispose, transparent: f.transparent, transparentIndex: f.transparentIndex, repeat });
  enc.finish();
  const ref = enc.bytes();
  const ts = gifFileTs(frames, repeat);
  const mod = gifFile(frames, repeat);
  check(same(ref, ts) && same(ref, mod), `options, loop ${repeat}: delays, disposal, transparency and a frame with no palette equal gifenc (${firstDiff(ref, ts)}; module ${firstDiff(ref, mod)})`);
}

console.log(failures === 0 ? "\nall gif checks pass" : `\n${failures} check${failures === 1 ? "" : "s"} failed`);
if (failures > 0) process.exit(1);
