// Checks emf.wasm's operation 4 (nonzeroRegion, emfClip.ts) against nonzeroRegionTs, region for region, on made-up figure
// lists: random rings (convex-ish, star-shaped, self-crossing, with repeated corners, two or one points, mixed turns, nested,
// overlapping), and the edge cases the module hands to the TypeScript (a NaN point, an infinite point, 1e300 and 1e10 points)
// which must come back as a hand-off and then agree with the TypeScript through the routed export. A trap fails.
//   npx tsx packages/emf/src/emfClipWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { nonzeroRegion, nonzeroRegionTs } from "./emfClip.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    if (failures < 20) console.log(`FAIL ${what}`);
  }
}

await wasm.use(readFileSync(new URL("../emf.wasm", import.meta.url)));
check(wasm.inUse(), "emf.wasm starts");

let seed = 0xc11b;
const rand = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 2 ** 32;
};
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
type Pt = { x: number; y: number };

/** A made-up figure: a ring of n points around a centre, jittered, sometimes star-shaped, sometimes a repeated corner. */
function figure(): Pt[] {
  const n = pick([0, 1, 2, 3, 3, 4, 4, 5, 6, 8, 12, 20]);
  const cx = Math.round(rand() * 200 - 100);
  const cy = Math.round(rand() * 200 - 100);
  const r = 1 + rand() * 80;
  const star = rand() < 0.3;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI + rand() * 0.3;
    const rr = star && i % 2 ? r * 0.3 : r;
    out.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
    if (rand() < 0.1) out.push({ ...out[out.length - 1]! });
  }
  if (rand() < 0.3) out.reverse();
  if (rand() < 0.2) out.push({ x: Math.round(out[0]?.x ?? 0), y: Math.round(out[0]?.y ?? 0) });
  return out;
}

/** The edge cases: one bad coordinate in a figure of a few points. */
const bad = [NaN, Infinity, -Infinity, 1e300, -1e300, 1e10, -1e9 - 1, 1e9];
let regions = 0;
let handedBad = 0;
let handedOther = 0;
const N = 3000;
for (let i = 0; i < N; i++) {
  const figs: Pt[][] = [];
  const k = Math.floor(rand() * 5);
  for (let j = 0; j < k; j++) figs.push(figure());
  if (i % 10 === 0 && figs.length > 0) {
    const f = pick(figs);
    f.push({ x: pick(bad), y: rand() * 10 });
  }
  const t = nonzeroRegionTs(figs);
  const r = wasm.call(4, [figs.map((f) => f.flatMap((p) => [p.x, p.y]))]);
  const hasBad = figs.some((f) => f.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || Math.abs(p.x) > 1e9 || Math.abs(p.y) > 1e9));
  if (r === NO_WASM) {
    if (hasBad) handedBad++;
    else handedOther++;
    check(hasBad, `case ${i} handed to TypeScript without a bad coordinate`);
    // the routed export still gives the TypeScript's region
    check(differ(nonzeroRegion(figs), t) === "", `case ${i} routed export (handed)`);
  } else {
    check(!hasBad, `case ${i}: a figure with a bad coordinate went through the module`);
    const d = differ(r, t);
    check(d === "", `case ${i}: ${d}`);
    check(differ(nonzeroRegion(figs), t) === "", `case ${i} routed export`);
    regions += t.length;
  }
}
console.log(`${N} figure lists; ${regions} polygons in the regions; handed to TypeScript: ${handedBad} bad coordinates, ${handedOther} other`);

// The edge cases named in the port: a NaN point beside a 1e300 point, each alone, and a 1e9-sized square.
for (const figs of [
  [[{ x: NaN, y: 0 }, { x: 1e300, y: 0 }, { x: 0, y: 1 }, { x: 5, y: 5 }]],
  [[{ x: 0, y: 0 }, { x: 1e300, y: 0 }, { x: 1e300, y: 1e300 }, { x: 0, y: 1e300 }]],
  [[{ x: 0, y: 0 }, { x: 1e9, y: 0 }, { x: 1e9, y: 1e9 }, { x: 0, y: 1e9 }]],
  [[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], [{ x: 1, y: 1 }, { x: 1, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 1 }]],
  [[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], [{ x: 1, y: 3 }, { x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }]],
  [],
]) {
  const t = nonzeroRegionTs(figs);
  const r = wasm.call(4, [figs.map((f) => f.flatMap((p) => [p.x, p.y]))]);
  check(r === NO_WASM ? differ(nonzeroRegion(figs), t) === "" : differ(r, t) === "", `edge case ${JSON.stringify(figs).slice(0, 60)}`);
}

// One big figure set, timed both ways (warm, best of three).
const big: Pt[][] = [];
for (let j = 0; j < 400; j++) big.push(figure());
const flat = big.map((f) => f.flatMap((p) => [p.x, p.y]));
const time = (f: () => unknown): number => {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let q = 0; q < 5; q++) f();
    best = Math.min(best, (performance.now() - t0) / 5);
  }
  return best;
};
const tsMs = time(() => nonzeroRegionTs(big));
const rustMs = time(() => wasm.call(4, [flat]));
console.log(`400 figures: TypeScript ${tsMs.toFixed(2)} ms, module ${rustMs.toFixed(2)} ms`);

console.log(failures === 0 ? "emfClipWasm check passed" : `emfClipWasm check: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
