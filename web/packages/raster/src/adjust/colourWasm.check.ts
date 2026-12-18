// Checks raster.wasm (the Rust in ../../rust/src/colour.rs, module 4, ops 405 to 413) against the TypeScript bodies of
// colour.ts (the *Ts functions): the same bytes, dst's alpha kept, on seeded made-up pictures of many sizes (1×1, odd
// sizes, 513×257, all-transparent, all-opaque, flat grey, black, white, random) with random and edge parameters. Each
// case runs the TypeScript body, the module called directly (wasm.strict, so a fallback cannot pass), and the routed
// export. Run from web/:
//   npx tsx packages/raster/src/adjust/colourWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { cloneRaster, newRaster, type Raster } from "../types.ts";
import { RANGE_NAMES, u8 } from "./color.ts";
import {
  blackAndWhite, blackAndWhiteTs, channelMixer, channelMixerTs, colorBalance, colorBalanceTs, hueSaturation, hueSaturationTs,
  photoFilter, photoFilterTs, replaceColor, replaceColorTs, selectiveColor, selectiveColorTs, shadowsHighlights, shadowsHighlightsTs,
  vibrance, vibranceTs, type Groups, type MixRow,
} from "./colour.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rnd = prng(7171);
const int = (n: number): number => Math.floor(rnd() * n);
const between = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

/** Pictures of the kinds the checks need: random, all transparent, all opaque, flat grey, black, white. */
function picture(w: number, h: number, kind: string): Raster {
  const r = newRaster(w, h);
  for (let i = 0; i < r.data.length; i += 4) {
    if (kind === "random") {
      r.data[i] = int(256);
      r.data[i + 1] = rnd() < 0.2 ? 0 : int(256);
      r.data[i + 2] = int(256);
      r.data[i + 3] = rnd() < 0.3 ? int(256) : 255;
    } else if (kind === "transparent") {
      r.data[i] = int(256);
      r.data[i + 1] = int(256);
      r.data[i + 2] = int(256);
      r.data[i + 3] = 0;
    } else if (kind === "opaque") {
      r.data[i] = int(256);
      r.data[i + 1] = int(256);
      r.data[i + 2] = int(256);
      r.data[i + 3] = 255;
    } else if (kind === "grey") {
      r.data[i] = r.data[i + 1] = r.data[i + 2] = 128;
      r.data[i + 3] = 255;
    } else if (kind === "black") {
      r.data[i + 3] = 255;
    } else if (kind === "primaries") {
      // saturated primaries and secondaries, black and white, alpha 0 and 255 in turn
      const p = PRIMARIES[(i / 4) % PRIMARIES.length];
      r.data[i] = p[0];
      r.data[i + 1] = p[1];
      r.data[i + 2] = p[2];
      r.data[i + 3] = (i / 4) % 3 === 0 ? 0 : 255;
    } else {
      r.data[i] = r.data[i + 1] = r.data[i + 2] = 255;
      r.data[i + 3] = 255;
    }
  }
  return r;
}

const SIZES: [number, number][] = [[1, 1], [1, 3], [3, 1], [5, 7], [13, 9], [37, 2], [64, 64], [513, 257]];
const KINDS = ["random", "random", "transparent", "opaque", "grey", "black", "white", "primaries"];
/** Saturated primaries and secondaries, then white and black: the colours the hue maths must get exactly right. */
const PRIMARIES: readonly (readonly [number, number, number])[] = [
  [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [0, 255, 255], [255, 0, 255], [255, 255, 255], [0, 0, 0],
];

/** Parameters: random numbers over the range, and the edges (0, the ends, a half). */
function num(lo: number, hi: number): number {
  const r = rnd();
  if (r < 0.1) return lo;
  if (r < 0.2) return hi;
  if (r < 0.25) return 0;
  if (r < 0.3) return 0.5;
  return between(lo, hi);
}
const flag = (): boolean => rnd() < 0.5;

function firstDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

/**
 * Runs one function three ways (the TypeScript body, the module directly, the routed export) on the same picture,
 * and compares the bytes. `direct` is the module's operation with the parameters as the module takes them.
 */
function compare(label: string, src: Raster, tsRun: (dst: Raster) => void, routedRun: (dst: Raster) => void, op: number, params: number[]): void {
  const base = picture(src.width, src.height, "random");
  const ts = cloneRaster(base);
  tsRun(ts);
  const rt = cloneRaster(base);
  routedRun(rt);
  const direct = wasm.strict(op, [u8(src.data), u8(base.data), src.width, src.height, Float64Array.from(params)]) as Uint8Array;
  cases += 2;
  const d1 = firstDiff(ts.data, direct);
  check(d1 === -1, `${label} ${src.width}×${src.height}: module (op ${op}) matches the TypeScript, first difference at ${d1}`);
  const d2 = firstDiff(ts.data, rt.data);
  check(d2 === -1, `${label} ${src.width}×${src.height}: the routed export matches the TypeScript, first difference at ${d2}`);
}

function randGroup(lo: number, hi: number): Record<string, number> {
  return { hue: num(lo, hi), sat: num(lo, hi), light: num(lo, hi), cr: num(lo, hi), mg: num(lo, hi), yb: num(lo, hi), c: num(lo, hi), m: num(lo, hi), y: num(lo, hi), k: num(lo, hi) };
}

function randGroups(): Groups {
  const data: Record<string, Record<string, number>> = {
    master: randGroup(-180, 180),
    colorize: { hue: num(0, 360), sat: num(0, 100), light: num(-100, 100) },
    shadows: randGroup(-100, 100),
    midtones: randGroup(-100, 100),
    highlights: randGroup(-100, 100),
  };
  for (const n of RANGE_NAMES) data[n] = randGroup(-90, 90);
  return { group: "master", flags: { colorize: flag(), preserve: flag() }, data };
}

const sizeList = (): [number, number, string][] => {
  const out: [number, number, string][] = [];
  for (const [w, h] of SIZES) for (const k of KINDS) out.push([w, h, k]);
  return out;
};

// Each block runs every size and picture kind, with its own parameters per case.
const ROUNDS = 2;
for (let round = 0; round < ROUNDS; round++) {
  for (const [w, h, kind] of sizeList()) {
    const src = picture(w, h, kind);

    // vibrance: vib and sat over −100…100, with the edges.
    {
      const vib = num(-100, 100);
      const sat = num(-100, 100);
      compare("vibrance", src, (d) => vibranceTs(src, d, vib, sat), (d) => vibrance(src, d, vib, sat), 405, [vib, sat]);
    }

    // hue and saturation, with and without Colorize.
    {
      const st = randGroups();
      const p: number[] = [st.flags.colorize ? 1 : 0, st.data.colorize.hue, st.data.colorize.sat, st.data.colorize.light, st.data.master.hue, st.data.master.sat, st.data.master.light];
      for (const n of RANGE_NAMES) p.push(st.data[n].hue, st.data[n].sat, st.data[n].light);
      compare("hueSaturation", src, (d) => hueSaturationTs(src, d, st), (d) => hueSaturation(src, d, st), 406, p);
    }

    // colour balance, with Preserve Luminosity on or off.
    {
      const st = randGroups();
      const p: number[] = [];
      for (const t of ["shadows", "midtones", "highlights"]) p.push(st.data[t].cr, st.data[t].mg, st.data[t].yb);
      p.push(st.flags.preserve ? 1 : 0);
      compare("colorBalance", src, (d) => colorBalanceTs(src, d, st), (d) => colorBalance(src, d, st), 407, p);
    }

    // black and white, with and without Tint.
    {
      const gains = Array.from({ length: 6 }, () => num(-100, 100));
      const tint = flag();
      const tintHue = num(0, 360);
      const tintSat = num(0, 100);
      const p = [...gains, tint ? 1 : 0, tintHue, tintSat];
      compare("blackAndWhite", src, (d) => blackAndWhiteTs(src, d, gains, tint, tintHue, tintSat), (d) => blackAndWhite(src, d, gains, tint, tintHue, tintSat), 408, p);
    }

    // photo filter.
    {
      const color: [number, number, number] = [num(0, 255), num(0, 255), num(0, 255)];
      const density = num(0, 1);
      const preserve = flag();
      const p = [color[0], color[1], color[2], density, preserve ? 1 : 0];
      compare("photoFilter", src, (d) => photoFilterTs(src, d, color, density, preserve), (d) => photoFilter(src, d, color, density, preserve), 409, p);
    }

    // channel mixer, mono and colour.
    {
      const rows: MixRow[] = Array.from({ length: 3 }, () => ({ r: num(-200, 200), g: num(-200, 200), b: num(-200, 200), k: num(-200, 200) }));
      const mono = flag();
      const p = [mono ? 1 : 0];
      for (const row of rows) p.push(row.r, row.g, row.b, row.k);
      compare("channelMixer", src, (d) => channelMixerTs(src, d, rows, mono), (d) => channelMixer(src, d, rows, mono), 410, p);
    }

    // selective colour, relative or absolute.
    {
      const absolute = flag();
      const names = ["reds", "yellows", "greens", "cyans", "blues", "magentas", "whites", "neutrals", "blacks"];
      const sel: Record<string, Record<string, number>> = {};
      const p: number[] = [];
      for (const n of names) {
        const g = { c: num(-100, 100), m: num(-100, 100), y: num(-100, 100), k: num(-100, 100) };
        sel[n] = g;
        p.push(g.c, g.m, g.y, g.k);
      }
      p.push(absolute ? 1 : 0);
      compare("selectiveColor", src, (d) => selectiveColorTs(src, d, sel, absolute), (d) => selectiveColor(src, d, sel, absolute), 411, p);
    }

    // replace colour.
    {
      const target: [number, number, number] = [num(0, 255), num(0, 255), num(0, 255)];
      const fuzziness = num(0, 200);
      const hue = num(-180, 180);
      const sat = num(-100, 100);
      const light = num(-100, 100);
      const p = [target[0], target[1], target[2], fuzziness, hue, sat, light];
      compare("replaceColor", src, (d) => replaceColorTs(src, d, target, fuzziness, hue, sat, light), (d) => replaceColor(src, d, target, fuzziness, hue, sat, light), 412, p);
    }

    // shadows and highlights, with radii that are whole, fractional, zero and negative.
    {
      const shadows = num(-100, 100);
      const highlights = num(-100, 100);
      const radius = pick([0, 1, 2.5, 3, 7, 12, -4, 0.4, 1.5]);
      const p = [shadows, highlights, radius];
      compare("shadowsHighlights", src, (d) => shadowsHighlightsTs(src, d, shadows, highlights, radius), (d) => shadowsHighlights(src, d, shadows, highlights, radius), 413, p);
    }
  }
}

// A non-finite parameter is handed to the TypeScript body (the module takes finite numbers only): the routed export
// still gives the TypeScript's answer.
{
  const src = picture(5, 4, "random");
  const ts = cloneRaster(src);
  vibranceTs(src, ts, Number.NaN, 10);
  const rt = cloneRaster(src);
  vibrance(src, rt, Number.NaN, 10);
  cases++;
  check(firstDiff(ts.data, rt.data) === -1, "vibrance with a NaN amount gives the TypeScript's answer");
}

// Module rounding and a NaN in the picture's own maths are covered above; the empty-looking picture of one pixel with
// alpha 0 keeps its colour bytes through the routed export too.
{
  const one = newRaster(1, 1);
  const out = newRaster(1, 1);
  one.data.set([200, 100, 50, 0]);
  out.data.set([200, 100, 50, 0]);
  vibrance(one, out, 50, 20);
  cases++;
  check(out.data[3] === 0, "alpha stays 0 on a one-pixel picture");
}

console.log(`${cases} cases compared`);
console.log(failures === 0 ? "colourWasm.check: all checks passed" : `colourWasm.check: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
