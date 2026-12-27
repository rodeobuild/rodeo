// A sweep along a path that turns back on itself, or doubles a point, takes the direction of the nearest real segment at that
// point (solids3d.ts pathDirAt), so no ring collapses. Each ring keeps the section's area; a path with no such point gives the
// same bytes as the old formula; the module and the TypeScript agree to the bit. Run from web/:
//   npx tsx packages/geom/src/solids3dSweep.check.ts </dev/null

import { readFileSync } from "node:fs";
import { sweep, sweepTs } from "./solids3d.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) check(false, "geom.wasm is in use");

type P3 = [number, number, number];
const section = [
  { x: -50, y: -50 },
  { x: 50, y: -50 },
  { x: 50, y: 50 },
  { x: -50, y: 50 },
];
const sectionArea = 10000;

// the old formula: the chord between the neighbours, however short
function oldSweepTs(path: readonly P3[], closed: boolean): number[][] {
  const n = path.length;
  const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const unit = (a: P3): P3 => {
    const m = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / m, a[1] / m, a[2] / m];
  };
  const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const dirAt = (i: number): P3 => unit(closed ? sub(path[(i + 1) % n], path[(i + n - 1) % n]) : sub(path[Math.min(i + 1, n - 1)], path[Math.max(i - 1, 0)]));
  const first = dirAt(0);
  let side = unit(cross(first, Math.abs(first[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const rings = path.map((p, i) => {
    const d = dirAt(i);
    const k = dot(side, d);
    side = unit([side[0] - k * d[0], side[1] - k * d[1], side[2] - k * d[2]]);
    const across = cross(d, side);
    return section.map(({ x, y }): P3 => [p[0] + x * side[0] + y * across[0], p[1] + x * side[1] + y * across[1], p[2] + x * side[2] + y * across[2]]);
  });
  const faces: number[][] = [];
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const [r0, r1] = [rings[i], rings[(i + 1) % n]];
    for (let j = 0; j < section.length; j++) {
      const k = (j + 1) % section.length;
      faces.push([...r0[j], ...r0[k], ...r1[k], ...r1[j]]);
    }
  }
  return faces;
}

// the area of each ring of a sweep: a side face starts at ring i's point j; an open path's last ring is the end cap's points
function ringAreas(faces: readonly number[][], rings: number, sides: number, closed: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < rings; i++) {
    const pts: P3[] = [];
    for (let j = 0; j < sides; j++) {
      if (i * sides + j < faces.length && (closed || i < rings - 1 || true) && !(!closed && i === rings - 1)) {
        pts.push([faces[i * sides + j][0], faces[i * sides + j][1], faces[i * sides + j][2]]);
      } else {
        const cap = faces[faces.length - 1];
        pts.push([cap[3 * j], cap[3 * j + 1], cap[3 * j + 2]]);
      }
    }
    let N: P3 = [0, 0, 0];
    for (let j = 0; j < sides; j++) {
      const a = pts[j];
      const b = pts[(j + 1) % sides];
      N = [N[0] + a[1] * b[2] - a[2] * b[1], N[1] + a[2] * b[0] - a[0] * b[2], N[2] + a[0] * b[1] - a[1] * b[0]];
    }
    out.push(Math.hypot(N[0], N[1], N[2]) / 2);
  }
  return out;
}

const same = (a: readonly (readonly number[])[], b: readonly (readonly number[])[]): boolean =>
  a.length === b.length && a.every((f, i) => f.length === b[i].length && f.every((v, j) => Object.is(v, b[i][j])));

function cases(name: string, path: P3[], closed: boolean, up?: P3): void {
  const faces = sweepTs(path, section, closed, up);
  const areas = ringAreas(faces, path.length, section.length, closed);
  check(areas.every((a) => Math.abs(a - sectionArea) < 1e-6), `${name}: every ring keeps the section's area (${areas.map((a) => a.toFixed(1)).join(", ")})`);
  const viaModule = sweep(path, section, closed, up);
  check(same(viaModule, faces), `${name}: the module and the TypeScript agree to the bit`);
}

// an out-and-back: the tip turns round, the nearest segment gives the direction on each side of it
cases("out and back", [[0, 0, 0], [1000, 0, 0], [0, 0, 0]], false);
cases("out and back, up", [[0, 0, 0], [1000, 0, 0], [0, 0, 0]], false, [0, 0, 1]);
// a doubled first point: its chord is zero, so it takes the first segment that has a length
cases("first point doubled", [[0, 0, 0], [0, 0, 0], [1000, 0, 0], [1000, 1000, 0]], false);
// a doubled middle point: each of its two rings takes the direction of the segment on its side
cases("middle point doubled", [[0, 0, 0], [1000, 0, 0], [1000, 0, 0], [1000, 1000, 0]], false);
// a closed path with a doubled point, wrapping at its start
cases("closed, doubled point", [[0, 0, 0], [1000, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0]], true);

// an ordinary path: the same bytes as the old formula, which it still uses
const ordinary: P3[] = [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [2000, 1000, 500]];
const want = oldSweepTs(ordinary, false);
const got = sweepTs(ordinary, section, false);
check(same(got.slice(0, want.length), want) && got.length === want.length + 2, "an ordinary path gives the same bytes as before (its side faces; the two end caps follow)");
check(same(sweep(ordinary, section, false), got), "an ordinary path: the module and the TypeScript agree to the bit");
const pentagon: P3[] = [[0, 0, 0], [1000, 0, 0], [1300, 700, 0], [500, 1200, 0], [-300, 600, 0]];
check(same(sweepTs(pentagon, section, true), oldSweepTs(pentagon, true)), "an ordinary closed path (a pentagon) gives the same bytes as before");
// a closed square has no degenerate point, but the old frame carry collapsed every other ring of it (the side is carried into
// the next corner's direction): the frame now starts square again there, so every ring keeps its area
cases("closed square", [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0]], true);

// a path with no length at all keeps what it did (no throw, the same faces)
const still: P3[] = [[5, 5, 5], [5, 5, 5]];
let threw = false;
try {
  sweepTs(still, section, false);
} catch {
  threw = true;
}
check(!threw, "a path with no length does not throw");
check(same(sweep(still, section, false), sweepTs(still, section, false)), "a path with no length: the module and the TypeScript agree");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("solids3dSweep.check.ts: all checks passed");
