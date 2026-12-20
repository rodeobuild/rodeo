// Checks stage.wasm (the Rust in ../rust/src/rig_shapes.rs, module 21, ops 2101 to 2104) against rigShapes.ts's
// TypeScript bodies (straightTrussTs, curvedTrussTs, junctionTs, towerTs), on seeded made-up inputs: mostly valid
// sections (the configuration rules pass), and a smaller set the rules refuse (both bodies answer the same message).
// Each module answer is compared as the flat list the Rust writes (the TypeScript's drawings flattened the same way),
// and the routed exports are compared with the TypeScript bodies. Then times the TypeScript against the module for a
// typical straight truss, curved truss, junction and tower.
// Run from web/:
//   npx tsx packages/stage/src/rigShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  curvedTruss,
  curvedTrussProblem,
  curvedTrussTs,
  junction,
  junctionProblem,
  junctionTs,
  straightTruss,
  straightTrussProblem,
  straightTrussTs,
  tower,
  towerTs,
  sectionProblem,
  type CurvedTruss,
  type JunctionKind,
  type StraightTruss,
  type TrussPlan,
  type TrussProfile,
  type TrussSection,
} from "./rigShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

type Pt = { x: number; y: number };
type Shapes = { outlines: Pt[][]; lines: Pt[][]; circles: { center: Pt; radius: number }[]; filled: Pt[][] };

/** The drawings flattened as rig_shapes.rs writes them: counts, lengths, points, then circles. */
function encodeShapes(drawings: Shapes[]): number[] {
  const out: number[] = [drawings.length];
  for (const d of drawings) {
    out.push(d.outlines.length, d.lines.length, d.circles.length, d.filled.length);
    const lists = [d.outlines, d.lines, d.filled];
    for (const list of lists) for (const s of list) out.push(s.length);
    for (const list of lists) for (const s of list) for (const p of s) out.push(p.x, p.y);
    for (const c of d.circles) out.push(c.center.x, c.center.y, c.radius);
  }
  return out;
}

/** A truss plan's two drawings: the main one, then the odd section (outlines and lines only). */
function trussDrawings(p: TrussPlan): Shapes[] {
  return [
    { outlines: p.outlines, lines: p.lines, circles: p.circles, filled: p.filled },
    { outlines: p.odd.outlines as Pt[][], lines: p.odd.lines as Pt[][], circles: [], filled: [] },
  ];
}

const rnd = prng(21001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

const PROFILES: TrussProfile[] = ["box", "triangle", "ladder"];
const WIDTHS = [300, 400, 500, 600, 1200, 2000.5, 150, 40, 3000, Infinity];
const CHORDS = [20, 30, 50, 60.5, 100, 0, -5, NaN];
const BARS = [0, 5, 10, 12.5, 30, 60];
const LACINGS = [0, 3, 8, 20, 60];
const INTERVALS = [500, 1000, 2000, 2500.5, 3000];
const SPACINGS = [100, 250, 300.5, 500, 1000, 0, -10, NaN];
const LENGTHS = [1000, 3000, 6000.5, 4500, 12000, 0, -10, NaN];
const DIAMETERS = [1000, 2000, 4000, 6000.5, 800, 0, NaN];
const TOTAL_ARCS = [90, 180, 270, 360, 45.5, 0, 400, NaN];
const SEGMENT_ARCS = [5, 10, 15, 30, 45, 0.5, 90, 0];
const LADDER_ARCS = [2, 5, 7.5, 10, 0, 15];
const KINDS: JunctionKind[] = ["corner", "tee", "cross", "cube"];
const JUNCTION_WIDTHS = [0, 100, 300, 600, 1200, 2500.5, -50, NaN];
const JUNCTION_CHORDS = [0, 20, 50, 100, 150, NaN];

function section(): TrussSection {
  return {
    profile: pick(PROFILES),
    width: pick(WIDTHS),
    chord: pick(CHORDS),
    ladderBar: pick(BARS),
    lacing: pick(LACINGS),
    folding: rnd() < 0.1,
    highlight: rnd() < 0.3,
  };
}

let straightValid = 0;
let straightHanded = 0;
let straightNonEmpty = 0;
let straightRefused = 0;
let curvedValid = 0;
let curvedHanded = 0;
let curvedNonEmpty = 0;
let curvedRefused = 0;
let junctionValid = 0;
let junctionNonEmpty = 0;
let towerValid = 0;
let towerNonEmpty = 0;
let refusedChecked = 0;

const TARGET = 1200;

// straight trusses
for (let n = 0; n < 60000 && straightValid < TARGET; n++) {
  const base = section();
  const t: StraightTruss = {
    ...base,
    interval: pick(INTERVALS),
    ladderSpacing: pick(SPACINGS),
    direction: rnd() < 0.5,
  };
  const length = pick(LENGTHS);
  const problem = straightTrussProblem(t, length);
  if (problem) {
    if (rnd() > 0.05) continue;
    refusedChecked++;
    straightRefused++;
    check(straightTruss(t, length) === problem && straightTrussTs(t, length) === problem, `straight refused ${problem}`);
    continue;
  }
  straightValid++;
  const ts = straightTrussTs(t, length) as TrussPlan;
  const routed = straightTruss(t, length);
  check(same(routed, ts), `straightTruss routed ${JSON.stringify([t, length])}`);
  const row = [t.profile, t.width, t.chord, t.ladderBar, t.lacing, t.highlight ? 1 : 0, t.interval, t.ladderSpacing, t.direction ? 1 : 0, length];
  const own = strictOr(2101, row);
  if (own === HANDED) {
    straightHanded++;
  } else {
    check(same(Array.from(own as Float64Array), encodeShapes(trussDrawings(ts))), `module answers straightTruss ${JSON.stringify(row)}`);
  }
  if (ts.outlines.length + ts.lines.length + ts.filled.length > 0) straightNonEmpty++;
}

// curved trusses
for (let n = 0; n < 60000 && curvedValid < TARGET; n++) {
  const base = section();
  const t: CurvedTruss = {
    ...base,
    diameter: pick(DIAMETERS),
    totalArc: pick(TOTAL_ARCS),
    segmentArc: pick(SEGMENT_ARCS),
    ladderArc: pick(LADDER_ARCS),
  };
  const problem = curvedTrussProblem(t);
  if (problem) {
    if (rnd() > 0.05) continue;
    refusedChecked++;
    curvedRefused++;
    check(curvedTruss(t) === problem && curvedTrussTs(t) === problem, `curved refused ${problem}`);
    continue;
  }
  curvedValid++;
  const ts = curvedTrussTs(t) as TrussPlan;
  const routed = curvedTruss(t);
  check(same(routed, ts), `curvedTruss routed ${JSON.stringify(t)}`);
  const row = [t.profile, t.width, t.chord, t.ladderBar, t.lacing, t.highlight ? 1 : 0, t.diameter, t.totalArc, t.segmentArc, t.ladderArc];
  const own = strictOr(2102, row);
  if (own === HANDED) {
    curvedHanded++;
  } else {
    check(same(Array.from(own as Float64Array), encodeShapes(trussDrawings(ts))), `module answers curvedTruss ${JSON.stringify(row)}`);
  }
  if (ts.outlines.length + ts.lines.length + ts.filled.length > 0) curvedNonEmpty++;
}

// junctions and towers
for (let n = 0; n < 40000 && junctionValid < TARGET; n++) {
  const kind = pick(KINDS);
  const width = pick(JUNCTION_WIDTHS);
  const chord = pick(JUNCTION_CHORDS);
  const problem = junctionProblem(width, chord);
  if (problem) {
    if (rnd() > 0.05) continue;
    refusedChecked++;
    check(junction(kind, width, chord) === problem && junctionTs(kind, width, chord) === problem, `junction refused ${problem}`);
    continue;
  }
  junctionValid++;
  const ts = junctionTs(kind, width, chord) as Exclude<ReturnType<typeof junctionTs>, string>;
  check(same(junction(kind, width, chord), ts), `junction routed ${kind} ${width} ${chord}`);
  const own = strictOr(2103, [kind, width, chord]);
  if (own !== HANDED) check(same(Array.from(own as Float64Array), encodeShapes([ts])), `module answers junction ${kind} ${width} ${chord}`);
  if (ts.outlines.length + ts.lines.length + ts.circles.length > 0) junctionNonEmpty++;
}

for (let n = 0; n < 40000 && towerValid < TARGET; n++) {
  const t = section();
  const problem = sectionProblem(t) ?? junctionProblem(t.width, t.chord);
  if (problem) {
    if (rnd() > 0.05) continue;
    refusedChecked++;
    check(tower(t) === problem && towerTs(t) === problem, `tower refused ${problem}`);
    continue;
  }
  towerValid++;
  const ts = towerTs(t) as Exclude<ReturnType<typeof towerTs>, string>;
  check(same(tower(t), ts), `tower routed ${JSON.stringify(t)}`);
  const own = strictOr(2104, [t.width, t.chord]);
  if (own !== HANDED) check(same(Array.from(own as Float64Array), encodeShapes([ts])), `module answers tower ${JSON.stringify([t.width, t.chord])}`);
  if (ts.outlines.length > 0) towerNonEmpty++;
}

// the typical objects, timed: a straight truss of three sections, a curved truss of four, a junction and a tower
const typicalStraight: StraightTruss = { profile: "box", width: 500, chord: 50, ladderBar: 10, lacing: 8, folding: false, highlight: false, interval: 3000, ladderSpacing: 500, direction: true };
const typicalCurved: CurvedTruss = { profile: "box", width: 500, chord: 50, ladderBar: 10, lacing: 8, folding: false, highlight: false, diameter: 4000, totalArc: 180, segmentArc: 30, ladderArc: 5 };
const typicalTower: TrussSection = { profile: "box", width: 500, chord: 50, ladderBar: 10, lacing: 8, folding: false, highlight: false };
const reps = 300;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const timed: [string, () => unknown, () => unknown][] = [
  ["straightTruss, 6000 mm in 3 sections, box", () => straightTrussTs(typicalStraight, 6000), () => straightTruss(typicalStraight, 6000)],
  ["curvedTruss, 180 degrees in 6 sections, box", () => curvedTrussTs(typicalCurved), () => curvedTruss(typicalCurved)],
  ["junction, cross, 500 mm", () => junctionTs("cross", 500, 50), () => junction("cross", 500, 50)],
  ["tower, 500 mm", () => towerTs(typicalTower), () => tower(typicalTower)],
];
for (const [name, ts, routed] of timed) {
  const a = timeOf(ts);
  const b = timeOf(routed);
  check(same(ts(), routed()), `typical ${name} agrees`);
  console.log(`timing, ${name}: ${(a * 1000).toFixed(2)} µs TypeScript, ${(b * 1000).toFixed(2)} µs module (routed)`);
}

console.log(`straightTruss: ${straightValid} valid compared, ${straightNonEmpty} non-empty, ${straightHanded} handed to TypeScript, ${straightRefused} refused`);
console.log(`curvedTruss: ${curvedValid} valid compared, ${curvedNonEmpty} non-empty, ${curvedHanded} handed to TypeScript, ${curvedRefused} refused`);
console.log(`junction: ${junctionValid} valid compared, ${junctionNonEmpty} non-empty; tower: ${towerValid} valid compared, ${towerNonEmpty} non-empty`);
console.log(`refused inputs checked ${refusedChecked}, failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
