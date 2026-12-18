// Checks svg.wasm's path and dash functions (rust/src/path_text.rs, operations 41 to 43) against their TypeScript bodies, to
// the bit: pathData, visiblePathData and dashPattern (write.ts). Run from web/:
//   npx tsx packages/svg/src/svgPathWasm.check.ts </dev/null
// Made-up point lists (none, one, two, many; repeated points; negative, huge, tiny and NaN coordinates; -0), hidden
// index lists (in range, past the end, repeated, fractional), closed and open paths, and dash lists (odd and even lengths,
// zeros, negatives, NaN, empty) at scales of every kind. A trap or any difference fails. The routed exports are checked too.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { dashPattern, dashPatternTs, pathData, pathDataTs, visiblePathData, visiblePathDataTs } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../svg.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `svg.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const SPECIAL = [0, -0, 1e-7, -1e-7, 0.0005, 0.0015, 1e21, -1e21, 1e300, NaN, Infinity, -Infinity, 12.5, -3.25];
function coord(rng: Rng): number {
  const r = rng();
  if (r < 0.1) return pick(rng, SPECIAL);
  if (r < 0.4) return Math.round((rng() - 0.5) * 200);
  return (rng() - 0.5) * 2000;
}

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

// pathData
let pathCases = 0;
let pathStrings = 0;
{
  const rng = rng32(0x9a7d);
  for (let i = 0; i < 6000; i++) {
    const n = pick(rng, [0, 1, 2, 2, 3, 5, 9, 40]);
    const points: Pt[] = Array.from({ length: n }, () => ({ x: coord(rng), y: coord(rng) }));
    if (n > 2 && rng() < 0.2) points[1] = { ...points[0]! };
    const closed = rng() < 0.5;
    const ts = pathDataTs(points, closed);
    const flat = points.flatMap((p) => [p.x, p.y]);
    const rs = viaModule(() => wasm.strict(41, [closed ? 1 : 0, flat]));
    if (rs === "handed") continue;
    pathCases++;
    if (ts !== null) pathStrings++;
    const d = differ(ts, rs, `pathData ${i}`) || differ(ts, pathData(points, closed), `routed pathData ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(pathCases > 0, `pathData: ${pathCases} cases, ${pathStrings} paths, equal`);
}

// visiblePathData
let visCases = 0;
let visStrings = 0;
{
  const rng = rng32(0x7181);
  for (let i = 0; i < 6000; i++) {
    const n = pick(rng, [0, 1, 2, 3, 4, 7, 30]);
    const points: Pt[] = Array.from({ length: n }, () => ({ x: coord(rng), y: coord(rng) }));
    const closed = rng() < 0.5;
    const hidden: number[] = [];
    const h = Math.floor(rng() * 4);
    for (let k = 0; k < h; k++) hidden.push(pick(rng, [0, 1, 2, 3, n - 1, n, n + 5, 0.5, -1, NaN, 2, 2]));
    const ts = visiblePathDataTs(points, hidden, closed);
    const rs = viaModule(() => wasm.strict(42, [closed ? 1 : 0, [...hidden], points.flatMap((p) => [p.x, p.y])]));
    if (rs === "handed") continue;
    visCases++;
    if (ts !== null) visStrings++;
    const d = differ(ts, rs, `visiblePathData ${i}`) || differ(ts, visiblePathData(points, hidden, closed), `routed visiblePathData ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(visCases > 0, `visiblePathData: ${visCases} cases, ${visStrings} with segments, equal`);
}

// dashPattern
let dashCases = 0;
let dashPatterns = 0;
{
  const rng = rng32(0xda5b);
  const lists: number[][] = [[], [1], [2, 1], [3, 1, 2], [0], [0, 0], [-1, 2], [NaN, 1], [1e300, 1e300], [0.5, 0.25, 0.125], [4, 0, 4, 0]];
  for (let i = 0; i < 6000; i++) {
    const dashes = new Map<number, number[]>();
    for (let k = 0; k < 4; k++) dashes.set(k - 2, pick(rng, lists));
    const lineStyle = pick(rng, [undefined, -1, -2, -3, 0, 1, 2, -0.5, NaN]);
    const scale = pick(rng, [1, 0.5, 2.5, 100, 0, -1, NaN, Infinity]);
    const ts = dashPatternTs(lineStyle, dashes, scale);
    const needed = lineStyle !== undefined && !(lineStyle >= 0);
    const list0 = needed ? (dashes.get(lineStyle!) ?? []) : [];
    const rs = viaModule(() => wasm.strict(43, [needed ? 1 : 0, scale, [...list0]]));
    if (rs === "handed") continue;
    dashCases++;
    if (ts !== null) dashPatterns++;
    const d = differ(ts, rs, `dashPattern ${i}`) || differ(ts, dashPattern(lineStyle, dashes, scale), `routed dashPattern ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
  }
  check(dashCases > 0, `dashPattern: ${dashCases} cases, ${dashPatterns} with a pattern, equal`);
}

// timing: a long path, warm
{
  const rng = rng32(0x5e7);
  const points: Pt[] = Array.from({ length: 5000 }, () => ({ x: coord(rng), y: coord(rng) }));
  const flat = points.flatMap((p) => [p.x, p.y]);
  const t = (f: () => void): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  pathDataTs(points, true);
  wasm.strict(41, [1, flat]);
  const tsMs = t(() => {
    for (let k = 0; k < 20; k++) pathDataTs(points, true);
  });
  const rsMs = t(() => {
    for (let k = 0; k < 20; k++) wasm.strict(41, [1, flat]);
  });
  console.log(`time pathData, 5,000 points x 20: TypeScript ${tsMs.toFixed(1)} ms, module ${rsMs.toFixed(1)} ms`);
}

console.log(failures ? `FAILED: ${failures}` : `ok: all svg path checks pass (${handed} handed over to the TypeScript)`);
if (failures) process.exit(1);
