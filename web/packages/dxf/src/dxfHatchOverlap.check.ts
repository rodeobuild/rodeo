// Checks a solid HATCH whose loops overlap (fillRings.ts's fillShapesTs and dxf.wasm's operation 180, fill.rs): the fill is
// the even-odd rule over every loop, as AutoCAD fills it, so a point inside the square and inside all three circles
// (four loops) is not filled, a point inside the square and two circles (three loops) is. Nested loops, which every
// hatch with a hole has, keep their answer. Made-up loops; the lens where two holes meet is an island again. Run from web/:
//   node --expose-gc --import tsx packages/dxf/src/dxfHatchOverlap.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx/types";
import { fillRingGroups, fillShapesTs } from "./fillRings.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../dxf.wasm", import.meta.url))));
check(wasm.inUse(), "dxf.wasm starts");

const square = (x: number, y: number, s: number): Pt[] => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
];

/** A circle as 64 corners, counter-clockwise, or clockwise when `cw`. */
function circle(cx: number, cy: number, r: number, cw = false): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < 64; i++) {
    const a = ((cw ? -1 : 1) * 2 * Math.PI * i) / 64;
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return out;
}

/** The even-odd test of a point against one ring. */
function inRing(p: Pt, ring: readonly Pt[]): boolean {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
}

/** Whether two edges of one outline cross (not at a corner): the editor triangulates a fill's outline as it stands, so
 *  holes that overlap leave a fill whose outline crosses itself, which its triangles do not follow. */
function crosses(ring: readonly Pt[]): boolean {
  const n = ring.length;
  const side = (a: Pt, b: Pt, p: Pt): number => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const a = ring[i]!, b = ring[(i + 1) % n]!, c = ring[j]!, d = ring[(j + 1) % n]!;
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  return false;
}

/** Whether a point is filled by a result: inside some fill's outline (its holes joined in, so that a bridge cancels). */
function filled(p: Pt, fills: { points: Pt[] }[]): boolean {
  return fills.some((f) => inRing(p, f.points));
}

/** The even-odd oracle: a point is filled when an odd number of the loops hold it. */
function parity(p: Pt, rings: readonly Pt[][]): boolean {
  return rings.filter((r) => inRing(p, r)).length % 2 === 1;
}

/** Sample points on a grid across the square (off the circles' corners, so no point sits on an outline). */
function grid(): Pt[] {
  const out: Pt[] = [];
  for (let x = 0.31; x < 10; x += 0.73) for (let y = 0.27; y < 10; y += 0.69) out.push({ x, y });
  return out;
}

const threeHoles = [square(0, 0, 10), circle(3.5, 5, 2.5), circle(6.5, 5, 2.5, true), circle(5, 7.5, 2.5)];
const twoHoles = [square(0, 0, 10), circle(3.5, 5, 2.5), circle(6.5, 5, 2.5, true)];

for (const [name, rings] of [
  ["two overlapping holes", twoHoles],
  ["three overlapping holes", threeHoles],
] as const) {
  const fills = fillShapesTs(rings);
  const groupOut = fillRingGroups([rings])[0];
  let bad = 0;
  let badWasm = 0;
  check(!fills.some((f) => crosses(f.points)), `${name} (TS): no fill's outline crosses itself`);
  check(!groupOut || !groupOut.some((f) => crosses(f.points)), `${name} (wasm): no fill's outline crosses itself`);
  for (const p of grid()) {
    if (filled(p, fills) !== parity(p, rings)) bad++;
    if (groupOut && filled(p, groupOut) !== parity(p, rings)) badWasm++;
  }
  check(bad === 0, `${name} (TS): every sampled point is filled by the even-odd rule (${bad} wrong)`);
  check(!groupOut || badWasm === 0, `${name} (wasm): every sampled point is filled by the even-odd rule (${badWasm} wrong)`);
}
check(!filled({ x: 5, y: 5.5 }, fillShapesTs(threeHoles)), "three holes: the point inside all three circles is not filled");

// usual case: a square with a hole inside it and an island inside the hole, nested (no crossing): one fill, its hole joined
const nested = fillShapesTs([square(0, 0, 10), square(2, 2, 6), square(4, 4, 2)]);
check(nested.length === 2 && nested[0]!.holes && !nested[1]!.holes, "nested loops keep their fills (outer with hole, island)");
check(filled({ x: 1, y: 1 }, nested) && !filled({ x: 3, y: 3 }, nested) && filled({ x: 5, y: 5 }, nested), "nested loops fill the ring and the island only");

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
