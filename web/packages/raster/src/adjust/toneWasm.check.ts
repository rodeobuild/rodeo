// Checks raster.wasm (the Rust in ../../rust, module 4: tone.rs) against the TypeScript bodies of color.ts's lutRgb and
// tone.ts's threshold, desaturate and grayscale: the same bytes, dst's alpha kept, on seeded made-up pictures of many
// sizes, with identity, inverting and random tables, and with thresholds at the edges (0, 1, 127.5, 255, NaN, out of
// range). The routed exports (lutAll, invert, posterize, and the four above) are checked too. Run from web/:
//   npx tsx packages/raster/src/adjust/toneWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { cloneRaster, newRaster, type Raster } from "../types.ts";
import { identityLut, lutAll, lutRgb, lutRgbTs, makeLut, type Lut } from "./color.ts";
import { autoColor, autoColorTs, autoContrast, autoContrastTs, autoTone, autoToneTs, desaturate, desaturateTs, equalize, equalizeTs, gradientMap, gradientMapTs, gradientTable, grayscale, grayscaleTs, invert, posterize, threshold, thresholdTs } from "./tone.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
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
const rnd = prng(4242);
const int = (n: number): number => Math.floor(rnd() * n);

function randPicture(w: number, h: number): Raster {
  const r = newRaster(w, h);
  for (let i = 0; i < r.data.length; i += 4) {
    r.data[i] = int(256);
    r.data[i + 1] = rnd() < 0.2 ? 0 : int(256);
    r.data[i + 2] = int(256);
    r.data[i + 3] = rnd() < 0.3 ? int(256) : 255;
  }
  return r;
}

function randLut(): Lut {
  return makeLut(() => rnd() * 300 - 20);
}

function firstDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

const u8 = (a: Uint8ClampedArray): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.length);

/** the module's result against the TypeScript body's, both starting from the same dst */
function compare(what: string, rust: () => unknown, ts: () => Raster): void {
  cases++;
  let r: Uint8Array;
  try {
    r = rust() as Uint8Array;
  } catch (e) {
    check(false, `${what}: the module threw ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const t = ts().data;
  const i = firstDiff(r, t);
  if (i !== -1) check(false, `${what}: differs at ${i} (${r[i]} against ${t[i]})`);
  else check(true, what);
}

const SIZES: readonly (readonly [number, number])[] = [
  [1, 1],
  [3, 5],
  [17, 9],
  [64, 48],
  [513, 257],
];

for (const [w, h] of SIZES) {
  const src = randPicture(w, h);
  const dst = randPicture(w, h);
  const tables: readonly [string, Lut][] = [
    ["identity", identityLut()],
    ["invert", makeLut((x) => 255 - x)],
    ["random", randLut()],
  ];
  for (const [name, lut] of tables) {
    const lr = randLut();
    const lb = randLut();
    compare(`lutRgb ${w}×${h} ${name} tables`, () => wasm.strict(401, [u8(src.data), u8(dst.data), w, h, u8(lut), u8(lr), u8(lb)]), () => {
      const d = cloneRaster(dst);
      lutRgbTs(src, d, lut, lr, lb);
      return d;
    });
  }
  for (const level of [0, 1, 127.5, 128, 255, -5, 300, NaN]) {
    compare(`threshold ${w}×${h} at ${level}`, () => wasm.strict(402, [u8(src.data), u8(dst.data), w, h, level]), () => {
      const d = cloneRaster(dst);
      thresholdTs(src, d, level);
      return d;
    });
  }
  compare(`desaturate ${w}×${h}`, () => wasm.strict(403, [u8(src.data), u8(dst.data), w, h]), () => {
    const d = cloneRaster(dst);
    desaturateTs(src, d);
    return d;
  });
  compare(`grayscale ${w}×${h}`, () => wasm.strict(404, [u8(src.data), u8(dst.data), w, h]), () => {
    const d = cloneRaster(dst);
    grayscaleTs(src, d);
    return d;
  });
}

// the routed exports: lutAll, invert and posterize through lutRgb; threshold, desaturate and grayscale through their modules
{
  const src = randPicture(40, 30);
  const dst = randPicture(40, 30);
  const same = (what: string, f: (d: Raster) => void, g: (d: Raster) => void): void => {
    const a = cloneRaster(dst);
    const b = cloneRaster(dst);
    f(a);
    g(b);
    cases++;
    check(firstDiff(a.data, b.data) === -1, what);
  };
  const inv = makeLut((x) => 255 - x);
  same("lutAll (routed)", (d) => lutAll(src, d, inv), (d) => lutRgbTs(src, d, inv, inv, inv));
  same("invert (routed)", (d) => invert(src, d), (d) => lutRgbTs(src, d, inv, inv, inv));
  same("posterize (routed) 4 levels", (d) => posterize(src, d, 4), (d) => lutRgbTs(src, d, makeLut((x) => Math.round(Math.round((x / 255) * 3) * (255 / 3))), makeLut((x) => Math.round(Math.round((x / 255) * 3) * (255 / 3))), makeLut((x) => Math.round(Math.round((x / 255) * 3) * (255 / 3)))));
  same("lutRgb (routed) identity", (d) => lutRgb(src, d, identityLut(), identityLut(), identityLut()), (d) => lutRgbTs(src, d, identityLut(), identityLut(), identityLut()));
  same("threshold (routed) 100", (d) => threshold(src, d, 100), (d) => thresholdTs(src, d, 100));
  same("desaturate (routed)", (d) => desaturate(src, d), (d) => desaturateTs(src, d));
  same("grayscale (routed)", (d) => grayscale(src, d), (d) => grayscaleTs(src, d));
  // a picture of the wrong size (dst shorter than src) stays in the TypeScript, which writes what it can
  const short = newRaster(2, 2);
  const big = randPicture(4, 4);
  const a = cloneRaster(short);
  const b = cloneRaster(short);
  grayscale(big, a);
  grayscaleTs(big, b);
  cases++;
  check(firstDiff(a.data, b.data) === -1, "a picture of another size goes to the TypeScript");
}

// Equalize, Auto Contrast, Auto Tone, Auto Colour (ops 414 to 417) and Gradient Map (418), in rust/src/colour.rs: the module
// (called directly) and the routed exports against the TypeScript bodies, on pictures of several kinds, with random
// gradient stops, reversed and dithered in turn.
{
  const kinds = ["random", "transparent", "opaque", "grey", "black", "white", "primaries"] as const;
  // saturated primaries and secondaries, black and white, alpha 0 and 255 in turn
  const PRIMARIES: readonly (readonly [number, number, number])[] = [
    [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [0, 255, 255], [255, 0, 255], [255, 255, 255], [0, 0, 0],
  ];
  const picture = (w: number, h: number, kind: (typeof kinds)[number]): Raster => {
    const r = newRaster(w, h);
    const flat = kind === "black" ? 0 : kind === "white" ? 255 : kind === "grey" ? 128 : -1;
    for (let i = 0; i < r.data.length; i += 4) {
      if (kind === "primaries") {
        const p = PRIMARIES[(i / 4) % PRIMARIES.length];
        r.data[i] = p[0];
        r.data[i + 1] = p[1];
        r.data[i + 2] = p[2];
        r.data[i + 3] = (i / 4) % 3 === 0 ? 0 : 255;
        continue;
      }
      for (let c = 0; c < 3; c++) r.data[i + c] = flat >= 0 ? flat : int(256);
      r.data[i + 3] = kind === "transparent" ? 0 : kind === "random" && rnd() < 0.3 ? int(256) : 255;
    }
    return r;
  };
  const plain: [string, number, (s: Raster, d: Raster) => void, (s: Raster, d: Raster) => void][] = [
    ["equalize", 414, equalizeTs, equalize],
    ["autoContrast", 415, autoContrastTs, autoContrast],
    ["autoTone", 416, autoToneTs, autoTone],
    ["autoColor", 417, autoColorTs, autoColor],
  ];
  for (const [w, h] of SIZES) {
    for (const kind of kinds) {
      const src = picture(w, h, kind);
      const dst = picture(w, h, "random");
      for (const [name, op, tsFn, routedFn] of plain) {
        compare(`${name} ${w}×${h} ${kind} (module)`, () => wasm.strict(op, [u8(src.data), u8(dst.data), w, h]), () => {
          const d = cloneRaster(dst);
          tsFn(src, d);
          return d;
        });
        compare(`${name} ${w}×${h} ${kind} (routed)`, () => {
          const d = cloneRaster(dst);
          routedFn(src, d);
          return u8(d.data);
        }, () => {
          const d = cloneRaster(dst);
          tsFn(src, d);
          return d;
        });
      }
      const n = 2 + int(3);
      const stops = Array.from({ length: n }, (_, k) => ({ at: k === 0 ? 0 : k === n - 1 ? 1 : rnd(), r: int(256), g: int(256), b: int(256) })).sort((a, b) => a.at - b.at);
      const reverse = rnd() < 0.5;
      const dither = rnd() < 0.5;
      const table = gradientTable(stops, reverse);
      compare(`gradientMap ${w}×${h} ${kind} (module)`, () => wasm.strict(418, [u8(src.data), u8(dst.data), w, h, table, dither ? 1 : 0]), () => {
        const d = cloneRaster(dst);
        gradientMapTs(src, d, stops, reverse, dither);
        return d;
      });
      compare(`gradientMap ${w}×${h} ${kind} (routed)`, () => {
        const d = cloneRaster(dst);
        gradientMap(src, d, stops, reverse, dither);
        return u8(d.data);
      }, () => {
        const d = cloneRaster(dst);
        gradientMapTs(src, d, stops, reverse, dither);
        return d;
      });
    }
  }
}

// timing: 2048 × 2048
{
  const w = 2048;
  const h = 2048;
  const src = randPicture(w, h);
  const dst = randPicture(w, h);
  const time = (f: () => void): number => {
    f();
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const lut = randLut();
  const tsL = time(() => lutRgbTs(src, cloneRaster(dst), lut, lut, lut));
  const wasmL = time(() => wasm.strict(401, [u8(src.data), u8(dst.data), w, h, u8(lut), u8(lut), u8(lut)]));
  console.log(`lutRgb 2048×2048 (warm, one run): TypeScript ${tsL.toFixed(1)} ms, module ${wasmL.toFixed(1)} ms`);
  const tsD = time(() => desaturateTs(src, cloneRaster(dst)));
  const wasmD = time(() => wasm.strict(403, [u8(src.data), u8(dst.data), w, h]));
  console.log(`desaturate 2048×2048 (warm, one run): TypeScript ${tsD.toFixed(1)} ms, module ${wasmD.toFixed(1)} ms`);
  check(true, "timings printed");
}

console.log(`${cases} cases compared`);
console.log(failures === 0 ? "toneWasm.check: all checks passed" : `toneWasm.check: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
