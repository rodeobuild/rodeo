// Checks pdf.wasm's operations 165 and 166 (rust/src/picture_mask.rs: maskRgba and composeCut) against their TypeScript
// bodies, to the byte. Run from web/:
//   npx tsx packages/pdf/src/pictureComposeWasm.check.ts </dev/null
// Made-up masks of odd sizes (1 by 1 up to 37 by 23), exact and short and long alpha bytes; made-up pictures with cuts
// at every place (the first and last pixel, whole pictures, odd widths), masks stretched over them at scales from
// 1 by 1 to larger than the picture, masks shorter than their size (a read past the end), and pictures and masks of
// 1,000 seeded cases. Strict mode must never hand a well-formed call to the TypeScript. Then the timing of a 3000 by 4000
// mask and of a 3000 by 4000 picture under a 3000 by 4000 mask.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { composeCut, composeCutTs, maskRgba, maskRgbaTs, type PictureMask } from "./pictureCompose.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../pdf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `pdf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Rng = () => number;
function rng32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));

function randomBytes(rng: Rng, n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(rng() * 256);
  return b;
}

let handed = 0;
function firstDiffBytes(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Math.min(a.length, b.length);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

/** Runs `f` in strict mode: a hand-over counts and returns null. */
function strictly<T>(f: () => T): T | null {
  try {
    return f();
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    throw e;
  }
}

// maskRgba
{
  const rng = rng32(0x1651);
  let bad: string | null = null;
  for (let c = 0; c < 500 && !bad; c++) {
    const aw = int(rng, 1, 37);
    const ah = int(rng, 1, 23);
    const r = rng();
    const n = r < 0.8 ? aw * ah : r < 0.9 ? Math.max(0, aw * ah - int(rng, 1, 9)) : aw * ah + int(rng, 1, 9);
    const alpha = randomBytes(rng, n);
    const expected = maskRgbaTs(alpha, aw, ah);
    const got = strictly(() => wasm.strict(165, [alpha, aw, ah]) as Uint8Array);
    if (got === null) continue;
    const gotArr = new Uint8ClampedArray(got);
    const at = firstDiffBytes(gotArr, expected);
    if (at >= 0) bad = `case ${c} (${aw} by ${ah}, ${n} alpha bytes): byte ${at} is ${gotArr[at]}, the TypeScript ${expected[at]}`;
  }
  check(bad === null, `500 made-up masks through operation 165 (odd sizes, short and long alpha), the same bytes${bad ? `: ${bad}` : ""}`);
}

// composeCut
{
  const rng = rng32(0x1660);
  let bad: string | null = null;
  let cases = 0;
  let masked = 0;
  for (let c = 0; c < 1000 && !bad; c++) {
    const width = int(rng, 1, 41);
    const height = int(rng, 1, 29);
    const rgbaLen = rng() < 0.95 ? width * height * 4 : Math.max(0, width * height * 4 - int(rng, 1, 40));
    const rgba = randomBytes(rng, rgbaLen);
    const x0 = int(rng, 0, width - 1);
    const y0 = int(rng, 0, height - 1);
    const cw = int(rng, 1, width - x0);
    const ch = int(rng, 1, height - y0);
    let mask: PictureMask | undefined;
    if (rng() < 0.8) {
      const mw = int(rng, 1, 47);
      const mh = int(rng, 1, 31);
      const short = rng() < 0.05;
      mask = { width: mw, height: mh, bytes: randomBytes(rng, short ? Math.max(0, mw * mh - 3) : mw * mh) };
      masked++;
    }
    const expected = composeCutTs(rgba, width, height, x0, y0, cw, ch, mask);
    const got = strictly(() => wasm.strict(166, [rgba, width, height, x0, y0, cw, ch, mask ? 1 : 0, mask ? mask.bytes : new Uint8Array(0), mask ? mask.width : 0, mask ? mask.height : 0]) as Uint8Array);
    cases++;
    if (got === null) continue;
    const at = firstDiffBytes(got, expected);
    if (at >= 0) bad = `case ${c} (${width} by ${height} picture, cut ${cw} by ${ch} at ${x0}, ${y0}): byte ${at} is ${got[at]}, the TypeScript ${expected[at]}`;
  }
  check(bad === null, `${cases} made-up picture cuts through operation 166 (${masked} with a mask), the same bytes${bad ? `: ${bad}` : ""}`);
}

// The composed call, as the editor calls it, gives the same bytes (the module in use).
{
  const rng = rng32(0x1661);
  const width = 37;
  const height = 19;
  const rgba = randomBytes(rng, width * height * 4);
  const mask: PictureMask = { width: 11, height: 5, bytes: randomBytes(rng, 55) };
  const same = firstDiffBytes(composeCut(rgba, width, height, 3, 2, 30, 15, mask), composeCutTs(rgba, width, height, 3, 2, 30, 15, mask)) < 0;
  check(same, "composeCut as the editor calls it (with the module in use) gives the TypeScript's bytes");
}

check(handed === 0, `strict mode never handed a well-formed call to the TypeScript (${handed} handed)`);

// Timing: a 3000 by 4000 mask, and a 3000 by 4000 picture cut whole under a 3000 by 4000 mask.
{
  const rng = rng32(0x3000);
  const W = 3000;
  const H = 4000;
  const alpha = randomBytes(rng, W * H);
  const time = (f: () => unknown): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const maskTs = [0, 1, 2].map(() => time(() => maskRgbaTs(alpha, W, H)));
  const maskFirst = time(() => maskRgba(alpha, W, H));
  const maskMod = [0, 1, 2].map(() => time(() => maskRgba(alpha, W, H)));
  check(firstDiffBytes(maskRgba(alpha, W, H), maskRgbaTs(alpha, W, H)) < 0, "the 3000 by 4000 mask gives the same bytes");
  console.log(`timing, 3000 by 4000 mask expansion (ms): TypeScript best ${Math.min(...maskTs).toFixed(1)} (runs ${maskTs.map((x) => x.toFixed(1)).join(", ")}); module first call ${maskFirst.toFixed(1)}, best ${Math.min(...maskMod).toFixed(1)} (runs ${maskMod.map((x) => x.toFixed(1)).join(", ")})`);

  const rgba = randomBytes(rng, W * H * 4);
  const mask: PictureMask = { width: W, height: H, bytes: alpha };
  const cutTs = [0, 1].map(() => time(() => composeCutTs(rgba, W, H, 0, 0, W, H, mask)));
  const cutFirst = time(() => composeCut(rgba, W, H, 0, 0, W, H, mask));
  const cutMod = [0, 1, 2].map(() => time(() => composeCut(rgba, W, H, 0, 0, W, H, mask)));
  check(firstDiffBytes(composeCut(rgba, W, H, 0, 0, W, H, mask), composeCutTs(rgba, W, H, 0, 0, W, H, mask)) < 0, "the 3000 by 4000 composite gives the same bytes");
  console.log(`timing, 3000 by 4000 picture under a 3000 by 4000 mask, composite (ms): TypeScript best ${Math.min(...cutTs).toFixed(1)} (runs ${cutTs.map((x) => x.toFixed(1)).join(", ")}); module first call ${cutFirst.toFixed(1)}, best ${Math.min(...cutMod).toFixed(1)} (runs ${cutMod.map((x) => x.toFixed(1)).join(", ")})`);
}

console.log(failures === 0 ? "all picture transparency checks passed" : `${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
