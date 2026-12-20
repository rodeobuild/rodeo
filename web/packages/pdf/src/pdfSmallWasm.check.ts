// Checks pdf.wasm's small functions (rust/src/small.rs, operations 250 to 253) against their TypeScript bodies, to the bit:
// pictureKindOf (pdfImage.ts), faxRunCodes (pdfFax.ts), opacityPercent (read.ts) and paperScale (write.ts). Run from web/:
//   npx tsx packages/pdf/src/pdfSmallWasm.check.ts </dev/null
// Made-up picture headers (PNG with sizes either side of 20,000 pixels, JPEG, GIF, BMP, WebP, TIFF both orders, HEIF,
// random bytes, and every length from none up), every run from 0 to 6,000 in both colours with odd values (negative,
// fractional, NaN), opacities with undefined, out-of-range and NaN values, and paper scales of every kind. A trap or any
// difference fails. The routed exports are checked too (they must equal the TypeScript).

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { pictureKindOf, pictureKindOfTs } from "./pdfImage.ts";
import { faxCodeStrings, faxRunCodes, faxRunCodesTs, faxTableLengths } from "./pdfFax.ts";
import { opacityPercent, opacityPercentTs } from "./read.ts";
import { paperScale, paperScaleTs } from "./write.ts";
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
const pick = <T,>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

let handed = 0;
function viaModule<T>(f: () => T): T | "handed" {
  try {
    return f();
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return "handed";
    }
    throw e;
  }
}

// pictureKindOf
{
  const rng = rng32(0x91c7);
  const heads: number[][] = [
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    [0xff, 0xd8, 0xff, 0xe0],
    [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
    [0x42, 0x4d, 0x36, 0x00],
    [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
    [0x49, 0x49, 0x2a, 0x00],
    [0x4d, 0x4d, 0x00, 0x2a],
    [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70],
    [],
  ];
  let n = 0;
  const kinds = new Map<string, number>();
  for (let i = 0; i < 6000; i++) {
    const head = pick(rng, heads);
    const len = Math.floor(rng() * 40);
    const b = new Uint8Array(len);
    for (let k = 0; k < len; k++) b[k] = Math.floor(rng() * 256);
    head.forEach((v, k) => {
      if (k < len && rng() < 0.9) b[k] = v;
    });
    if (rng() < 0.4 && len >= 24) {
      const big = rng() < 0.5;
      const w = big ? 20001 + Math.floor(rng() * 1000) : Math.floor(rng() * 20000);
      const h = rng() < 0.5 ? 100 : w;
      new DataView(b.buffer).setUint32(16, w);
      new DataView(b.buffer).setUint32(20, h);
    }
    if (rng() < 0.3) {
      // a view in the middle of a larger buffer
      const big = new Uint8Array(len + 16);
      big.set(b, 8);
      const view = big.subarray(8, 8 + len);
      const ts = pictureKindOfTs(view);
      const rs = viaModule(() => wasm.strict(250, [view]));
      if (rs === "handed") continue;
      const d = differ(ts, rs, `pictureKindOf view ${i}`);
      if (d) {
        console.log(d);
        failures++;
        break;
      }
      kinds.set(ts, (kinds.get(ts) ?? 0) + 1);
      n++;
      continue;
    }
    const ts = pictureKindOfTs(b);
    const rs = viaModule(() => wasm.strict(250, [b]));
    if (rs === "handed") continue;
    kinds.set(ts, (kinds.get(ts) ?? 0) + 1);
    n++;
    const d = differ(ts, rs, `pictureKindOf ${i}`) || differ(ts, pictureKindOf(b), `routed pictureKindOf ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(n > 0, `pictureKindOf: ${n} cases, ${kinds.size} kinds (${[...kinds.keys()].join("; ")}), equal`);
}

// opacityPercent
{
  const values = [undefined, 0, 1, 0.5, 0.005, 0.015, 1.7, -0.3, 2, NaN, -0, 0.333, 0.999, 1e9, -1e9];
  let n = 0;
  for (let i = 0; i < 2000; i++) {
    const opacity = pick(rng32(i), values);
    const ts = opacityPercentTs(opacity);
    const rs = viaModule(() => wasm.strict(251, [opacity === undefined ? 0 : 1, opacity ?? 0]));
    if (rs === "handed") continue;
    n++;
    const d = differ(ts, rs, `opacityPercent ${i}`) || differ(ts, opacityPercent(opacity), `routed opacityPercent ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(n > 0, `opacityPercent: ${n} cases, equal`);
}

// paperScale
{
  const rng = rng32(0x9a9e);
  const scales = [0, -1, 1, 50, 2.5, NaN, Infinity, -Infinity, 1e-300, 1e300, 100];
  let n = 0;
  let scaled = 0;
  for (let i = 0; i < 2000; i++) {
    const layer = { kind: pick(rng, ["design", "sheet"] as const), scale: pick(rng, scales) } as never;
    const ts = paperScaleTs(layer);
    const rs = viaModule(() => wasm.strict(252, [(layer as { kind: string }).kind === "design" ? 1 : 0, (layer as { scale: number }).scale]));
    if (rs === "handed") continue;
    n++;
    if (ts !== 1) scaled++;
    const d = differ(ts, rs, `paperScale ${i}`) || differ(ts, paperScale(layer), `routed paperScale ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(n > 0, `paperScale: ${n} cases, ${scaled} with the layer's scale, equal`);
}

// faxRunCodes: every run from 0 to 6,000 both colours, then odd runs. The module's own answer (strict) is mapped through
// faxCodeStrings (terminating, then makeup, then extended makeup) and must equal the TypeScript's words.
{
  let n = 0;
  let words = 0;
  const runs: number[] = [];
  for (let r = 0; r <= 6000; r++) runs.push(r);
  runs.push(-1, -64, 0.5, 63.5, NaN, 2560, 2559, 1792, 1791, 1856, 12799, 1e6);
  for (const black of [false, true]) {
    const [termLen, makeupLen] = faxTableLengths(black);
    const all = faxCodeStrings(black);
    const makeupAt = termLen!;
    const extAt = termLen! + makeupLen!;
    for (const run of runs) {
      const ts = faxRunCodesTs(run, black);
      const rs = viaModule(() => wasm.strict(253, [run, black ? 1 : 0, ...faxTableLengths(black)]) as number[]);
      if (rs === "handed") continue;
      const mapped: string[] = [];
      for (let k = 0; k < rs.length; k += 2) {
        const kind = rs[k]!;
        const i = rs[k + 1]!;
        mapped.push(all[kind === 2 ? i : kind === 1 ? makeupAt + i : extAt + i]!);
      }
      const d = differ(ts, mapped, `faxRunCodes ${run} ${black}`) || differ(ts, faxRunCodes(run, black), `routed faxRunCodes ${run} ${black}`);
      if (d) {
        console.log(d);
        failures++;
        break;
      }
      n++;
      words += ts.length;
    }
  }
  check(n > 0, `faxRunCodes: ${n} runs in both colours, ${words} code words, the module's words equal the TypeScript's`);
}

// timing: the module against the TypeScript, warm, one process
{
  const t = (f: () => void): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const png = new Uint8Array(40);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const tsK = t(() => { for (let i = 0; i < 20000; i++) pictureKindOfTs(png); });
  const rsK = t(() => { for (let i = 0; i < 20000; i++) wasm.strict(250, [png]); });
  console.log(`time pictureKindOf, 20,000 calls: TypeScript ${tsK.toFixed(1)} ms, module ${rsK.toFixed(1)} ms`);
  const tsO = t(() => { for (let i = 0; i < 20000; i++) opacityPercentTs(i / 7); });
  const rsO = t(() => { for (let i = 0; i < 20000; i++) wasm.strict(251, [1, i / 7]); });
  console.log(`time opacityPercent, 20,000 calls: TypeScript ${tsO.toFixed(1)} ms, module ${rsO.toFixed(1)} ms`);
  const tsR = t(() => { for (let i = 0; i < 2000; i++) faxRunCodesTs(i, false); });
  const rsR = t(() => { for (let i = 0; i < 2000; i++) faxRunCodes(i, false); });
  console.log(`time faxRunCodes, 2,000 runs: TypeScript ${tsR.toFixed(1)} ms, routed ${rsR.toFixed(1)} ms`);
}

console.log(failures ? `FAILED: ${failures}` : `ok: all pdf small checks pass (${handed} handed over to the TypeScript)`);
if (failures) process.exit(1);
