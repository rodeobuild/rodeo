// Checks archicad.wasm's building.ts stage helpers (slice G6a of the archicad port: cutBodies, operation 431, in
// ../rust/src/building_cut.rs) against the TypeScript in building.ts, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadBuildingWasm.check.ts </dev/null
// The made-up inputs come from a seeded generator: upright and slanted boxes and lone triangles, bodies with extra keys
// (kept in their order), empty bodies, cuts that hit, miss, overlap, run past the wall, have reversed or NaN bounds, and
// frames with zero or NaN directions. A trap, a difference, or a hand-off to the TypeScript (counted and printed) is
// reported. Without the module (a missing archicad.wasm) the check fails.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Body } from "@rodeo.build/vwx/building";
import { cutBodies } from "./building.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

let seed = 20261211;
/** A seeded generator in [0, 1) (mulberry32). */
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
const int = (n: number): number => Math.floor(rnd() * n);
const WEIRD = [0, -0, NaN, Infinity, -Infinity, 1e-9, -1e-9, 1e6, -1e6, 1e12, 2e12, 3e3, -7.5e3];
/** A number that is usually ordinary (mm), sometimes one of the awkward ones. */
const num = (scale = 8000): number => (rnd() < 0.08 ? pick(WEIRD) : (rnd() * 2 - 1) * scale);

type Pt3 = [number, number, number];
/** A box's twelve triangles (9 numbers each), from a corner and three edge vectors. */
function boxFaces(o: Pt3, ex: Pt3, ey: Pt3, ez: Pt3): number[][] {
  const p = (a: number, b: number, c: number): Pt3 => [o[0] + a * ex[0] + b * ey[0] + c * ez[0], o[1] + a * ex[1] + b * ey[1] + c * ez[1], o[2] + a * ex[2] + b * ey[2] + c * ez[2]];
  const quads = [
    [p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
  ];
  const faces: number[][] = [];
  for (const q of quads) {
    faces.push([...q[0], ...q[1], ...q[2]]);
    faces.push([...q[0], ...q[2], ...q[3]]);
  }
  return faces;
}

/** One made-up body: a box, a lone triangle or nothing, sometimes with extra keys the cut must keep in order. */
function body(): Body {
  const kind = rnd();
  let faces: number[][];
  if (kind < 0.7) {
    const ext = (): Pt3 => [num(3000), num(3000), num(3000)];
    faces = boxFaces([num(), num(), num()], [1000 + num(2000), 0, 0], [0, 800 + num(500), 0], [0, 0, 2400 + num(900)]);
    if (rnd() < 0.25) faces = boxFaces([num(), num(), num()], ext(), ext(), ext());
  } else if (kind < 0.9) {
    faces = [[num(), num(), num(), num(), num(), num(), num(), num(), num()]];
  } else {
    faces = [];
  }
  const b: Record<string, unknown> = { faces };
  if (rnd() < 0.5) b.color = { r: 0.5, g: 0.25, b: 0.1 };
  if (rnd() < 0.3) b.material = int(4);
  if (rnd() < 0.2) b.name = "wall";
  return b as unknown as Body;
}

/** A cut in a wall's frame: the openings across the wall and up it, with the awkward cases mixed in. */
function cut(): { a0: number; a1: number; z0: number; z1: number } {
  const a0 = rnd() < 0.8 ? num(1500) : num();
  const a1 = a0 + (rnd() < 0.9 ? 300 + rnd() * 1500 : num(500));
  const z0 = rnd() < 0.85 ? rnd() * 800 : num(800);
  const z1 = z0 + (rnd() < 0.9 ? 900 + rnd() * 1500 : num(500));
  return { a0, a1, z0, z1 };
}

function frame(): { start: { x: number; y: number }; u: { x: number; y: number } } {
  if (rnd() < 0.1) return { start: { x: num(), y: num() }, u: { x: 0, y: 0 } };
  if (rnd() < 0.05) return { start: { x: num(), y: num() }, u: { x: pick(WEIRD), y: 1 } };
  const a = rnd() < 0.7 ? 0 : rnd() * Math.PI * 2;
  return { start: { x: num(), y: num() }, u: { x: Math.cos(a), y: Math.sin(a) } };
}

let compared = 0;
let handedOver = 0;
let firstDiff = "";
let nulls = 0;
let cut_faces_changed = 0;

function same(label: string, bodies: Body[], f: ReturnType<typeof frame>, cuts: ReturnType<typeof cut>[]): void {
  compared++;
  let want: { value: unknown } | { error: string };
  try {
    want = { value: cutBodies(bodies, f, cuts) };
  } catch (e) {
    want = { error: (e as Error).message };
  }
  if ("value" in want && want.value === null) nulls++;
  if ("value" in want && Array.isArray(want.value)) {
    const before = bodies.reduce((n, b) => n + b.faces.length, 0);
    const after = (want.value as Body[]).reduce((n, b) => n + b.faces.length, 0);
    if (after !== before) cut_faces_changed++;
  }
  let got: { value: unknown } | { error: string };
  try {
    got = { value: wasm.strict(431, [bodies, f, cuts]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    got = { error: (e as Error).message };
  }
  const d = differ(got, want);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

const CASES = Number(process.env.CUT_CASES ?? 300);
for (let c = 0; c < CASES; c++) {
  const bodies: Body[] = Array.from({ length: 1 + int(3) }, body);
  const f = frame();
  const cuts = Array.from({ length: int(4) }, cut);
  same(`case ${c}`, bodies, f, cuts);
}
// the awkward ends: no bodies, no cuts, an empty body, a cut that misses the whole wall
const box = boxFaces([0, 0, 0], [4000, 0, 0], [0, 200, 0], [0, 0, 3000]);
same("no bodies", [], frame(), [cut()]);
same("no cuts", [{ faces: box } as unknown as Body], { start: { x: 0, y: 0 }, u: { x: 1, y: 0 } }, []);
same("empty body", [{ faces: [] } as unknown as Body], { start: { x: 0, y: 0 }, u: { x: 1, y: 0 } }, [{ a0: 500, a1: 900, z0: 300, z1: 1200 }]);
same("missing opening", [{ faces: box } as unknown as Body], { start: { x: 0, y: 0 }, u: { x: 1, y: 0 } }, [{ a0: 9000, a1: 9500, z0: 300, z1: 1200 }]);
same("opening in the wall", [{ faces: box, color: 1 } as unknown as Body], { start: { x: 0, y: 0 }, u: { x: 1, y: 0 } }, [{ a0: 1000, a1: 1800, z0: 800, z1: 2000 }]);
same("two openings", [{ faces: box, name: "w" } as unknown as Body], { start: { x: 0, y: 0 }, u: { x: 1, y: 0 } }, [{ a0: 500, a1: 900, z0: 300, z1: 1200 }, { a0: 2000, a1: 2600, z0: 0, z1: 2100 }]);

check(firstDiff === "", `cutBodies: ${compared} cases (${nulls} kept whole as null, ${handedOver} handed to the TypeScript)${firstDiff ? ` first difference ${firstDiff}` : ""}`);
check(compared > 0 && handedOver < compared / 4, `the module takes most cuts (${handedOver} of ${compared} handed over)`);
check(cut_faces_changed > 20, `cuts that change the faces agree too (${cut_faces_changed} of ${compared})`);

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
