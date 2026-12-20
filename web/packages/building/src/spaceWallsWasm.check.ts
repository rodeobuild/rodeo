// Checks building.wasm (the Rust in ../rust, module 4: space_walls.rs, ops 401 to 403) against spaceWalls.ts's TypeScript
// bodies (spaceWallsTs, controlOffsetTs, meetLineTs): the same values to the bit, on seeded made-up spaces: rectangles
// that share walls, L and U rooms, walls meeting at odd angles, T joins, gaps, overlaps, zero-length edges, clockwise and
// counter-clockwise rings, and many rooms in a grid. Then times the TypeScript against the module on a 20-room grid.
// Run from web/:
//   npx tsx packages/building/src/spaceWallsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  controlOffsetTs,
  flatRings,
  meetLineTs,
  spaceWallsTs,
  type ExteriorAlign,
  type WallFaces,
  type WallLine,
} from "./spaceWalls.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
let meets = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** The outlines as building.wasm gets them: flat points, the counts, the faces, the alignment, the combine flag. */
function spaceArgs(outlines: Pt[][], exterior: WallFaces, interior: WallFaces, align: ExteriorAlign, combine: boolean): unknown[] {
  return [flatRings(outlines), outlines.map((o) => o.length), [exterior[0], exterior[1]], [interior[0], interior[1]], align, combine];
}

const ALIGNS: ExteriorAlign[] = ["outer", "inner", "centre", "control"];

/** A rectangle, counter-clockwise or (when `cw`) clockwise, at (x, y) with size w by h, rotated by `turn` radians. */
function rect(x: number, y: number, w: number, h: number, turn: number, cw: boolean): Pt[] {
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const pts: Pt[] = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ].map((p) => ({ x: x + p.x * c - p.y * s, y: y + p.x * s + p.y * c }));
  return cw ? pts.reverse() : pts;
}

/** Random spaces of one kind. */
function randomSpaces(rand: () => number): Pt[][] {
  const kind = Math.floor(rand() * 7);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const cw = rand() < 0.3;
  switch (kind) {
    case 0: {
      // two or three rectangles sharing walls, some a little apart (gaps), some overlapping
      const n = 2 + Math.floor(rand() * 2);
      const out: Pt[][] = [];
      let x = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.round(r(2000, 6000));
        const h = Math.round(r(2000, 5000));
        const gap = rand() < 0.2 ? 300 : rand() < 0.1 ? -200 : 0;
        out.push(rect(x, rand() < 0.2 ? 500 : 0, w, h, 0, cw));
        x += w + gap;
      }
      return out;
    }
    case 1:
      // an L room next to a rectangle
      return [
        [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
          { x: 5000, y: 2000 },
          { x: 2500, y: 2000 },
          { x: 2500, y: 4000 },
          { x: 0, y: 4000 },
        ],
        rect(5000, 0, 3000, 2000, 0, cw),
      ];
    case 2:
      // a U room round a court, with a closing room across its mouth
      return [
        [
          { x: 0, y: 0 },
          { x: 6000, y: 0 },
          { x: 6000, y: 4000 },
          { x: 4000, y: 4000 },
          { x: 4000, y: 1500 },
          { x: 2000, y: 1500 },
          { x: 2000, y: 4000 },
          { x: 0, y: 4000 },
        ],
        rect(2000, 4000, 2000, 1000, 0, cw),
      ];
    case 3: {
      // odd angles: rotated rooms meeting one another
      const t = r(0.05, 1.4);
      return [rect(0, 0, 4000, 3000, 0, cw), rect(4000, 0, 3500, 2600, t, cw), rect(-1500, 800, 2000, 2000, t * 0.7, false)];
    }
    case 4: {
      // a T join: a room's end meets the middle of another room's wall, with zero-length and duplicate points
      return [
        [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 4000 },
          { x: 0, y: 4000 },
        ],
        [
          { x: 4000, y: 1000 },
          { x: 4000, y: 1000 },
          { x: 7000, y: 1000 },
          { x: 7000, y: 3000 },
          { x: 4000, y: 3000 },
        ],
      ];
    }
    case 5: {
      // a grid of rooms, many of them (cells of one size, some missing)
      const cols = 2 + Math.floor(rand() * 4);
      const rows = 2 + Math.floor(rand() * 4);
      const out: Pt[][] = [];
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < rows; j++) if (rand() < 0.85) out.push(rect(i * 3000, j * 2500, 3000, 2500, 0, cw));
      return out.length ? out : [rect(0, 0, 3000, 2500, 0, cw)];
    }
    default: {
      // random convex-ish quads and a zero-length wall
      const out: Pt[][] = [];
      const n = 1 + Math.floor(rand() * 3);
      for (let i = 0; i < n; i++) {
        const x0 = r(-3000, 3000);
        const y0 = r(-3000, 3000);
        const q = [0, 1, 2, 3].map((k) => ({ x: x0 + r(1500, 4000) * (k % 2) + r(-400, 400), y: y0 + r(1500, 4000) * (k > 1 ? 1 : 0) }));
        out.push(rand() < 0.3 ? [q[0]!, q[0]!, ...q.slice(1)] : q);
      }
      return out;
    }
  }
}

function randomFaces(rand: () => number): WallFaces {
  const pick = () => [0, 50, 100, 150, 200, 300, -50][Math.floor(rand() * 7)]!;
  return [pick(), pick()];
}

/** One space set: the TypeScript's walls against building.wasm's, and a few control offsets and tee meets. */
function checkSpaces(outlines: Pt[][], label: string, rand: () => number): void {
  for (const align of ALIGNS) {
    const exterior = randomFaces(rand);
    const interior = randomFaces(rand);
    const combine = rand() < 0.5;
    const want = spaceWallsTs(outlines, exterior, interior, align, combine);
    cases++;
    if (want.exterior.length || want.interior.length) nonEmpty++;
    const got = strictOr(401, spaceArgs(outlines, exterior, interior, align, combine));
    if (got === HANDED) {
      handed++;
      continue;
    }
    check(same(got, want), `spaceWalls ${label} ${align} combine ${combine}`);
    check(same(strictOr(402, [exterior[0], exterior[1], align]), controlOffsetTs(exterior, align)), `controlOffset ${label} ${align}`);
    cases++;
  }
  // tee meets: each wall's ends against the other walls, at short and long reach
  const walls: WallLine[] = outlines.flatMap((o) => o.map((p, i) => ({ a: p, b: o[(i + 1) % o.length]! })));
  for (let k = 0; k < Math.min(walls.length, 12); k++) {
    const other = walls[(k * 5 + 3) % walls.length]!;
    for (const end of ["a", "b"] as const) {
      const reach = [50, 500, 1e6][k % 3]!;
      const want = meetLineTs(walls[k]!, end, other, reach);
      const got = strictOr(403, [[walls[k]!.a.x, walls[k]!.a.y, walls[k]!.b.x, walls[k]!.b.y], end, [other.a.x, other.a.y, other.b.x, other.b.y], reach]);
      if (got === HANDED) {
        handed++;
        continue;
      }
      cases++;
      if (want) meets++;
      check(same(got, want), `meetLine ${label} ${k} ${end}`);
    }
  }
}

for (let seed = 1; seed <= 700; seed++) {
  const rand = prng(seed * 7919);
  checkSpaces(randomSpaces(rand), `seed ${seed}`, rand);
}

// Timing: a 20-room grid, the TypeScript against the module (spaceWallsTs and the strict call), 200 runs each
const grid: Pt[][] = [];
for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) grid.push(rect(i * 3000, j * 2500, 3000, 2500, 0, false));
const faces: WallFaces = [100, 100];
const time = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < 200; n++) f();
  return (performance.now() - t0) / 200;
};
const tsMs = time(() => spaceWallsTs(grid, faces, [100, 100], "outer", true));
const wasmMs = time(() => strictOr(401, spaceArgs(grid, faces, [100, 100], "outer", true)));
console.log(`timing, 20-room grid spaceWalls: ${(tsMs * 1000).toFixed(1)} µs TypeScript, ${(wasmMs * 1000).toFixed(1)} µs module`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, tee meets ${meets}, handed to TypeScript ${handed}, failures ${failures}`);
if (failures) process.exit(1);
