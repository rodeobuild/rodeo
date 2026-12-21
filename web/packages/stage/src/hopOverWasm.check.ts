// Checks stage.wasm (the Rust in ../rust, module 16: hop_over.rs, ops 1601 and 1602) against hopOver.ts's TypeScript bodies
// (straightPiecesTs, hopArcTs), on seeded made-up input: vertex lists of none, one, two and many vertices, every kind of
// vertex (corner, bezier, arc, through, cubic) in any mix, repeated and very short pieces; hops of every angle and bow, with
// steps from 1 to 40 and the default. Each call must reach the module (checked strictly), except the made-up non-finite,
// fractional and zero-step inputs at the end, which the module hands to the TypeScript (checked too). Then times the
// TypeScript against the module for a typical object: a line of 2 corners and a hop of 16 steps. Run from web/:
//   npx tsx packages/stage/src/hopOverWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt, VertexKind } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { distanceToPiece, distanceToPieceTs, hopArc, hopArcTs, hopPoints, hopPointsTs, straightPieces, straightPiecesTs, type HopVertex } from "./hopOver.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let pieces = 0;
const arcs = { n: 0, points: 0 };
const handed = { n: 0 };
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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(1601);
const KINDS: readonly VertexKind[] = ["corner", "corner", "corner", "bezier", "arc", "through", "cubic"];
function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}

// ---- straightPieces (1601)
for (let i = 0; i < 400; i++) {
  const n = [0, 1, 2, 2, 3, 5, 8, 30][Math.floor(r() * 8)]!;
  const verts: HopVertex[] = [];
  for (let k = 0; k < n; k++) {
    const grid = r() < 0.5;
    const p: Pt = grid ? { x: Math.round(num(-10, 10)) * 10, y: Math.round(num(-10, 10)) * 10 } : { x: num(-900, 900), y: num(-900, 900) };
    // some repeats and very short steps, so the length test is hit both ways
    const q = r() < 0.15 && verts.length ? { ...verts[verts.length - 1]!.p } : p;
    const kind = r() < 0.1 ? KINDS[Math.floor(r() * KINDS.length)]! : "corner";
    verts.push({ p: q, kind, radius: 0 });
  }
  const wire = verts.flatMap((v) => [v.p.x, v.p.y, ({ corner: 0, bezier: 1, arc: 2, through: 3, cubic: 4 } as Record<VertexKind, number>)[v.kind]]);
  cases++;
  check(!handedBy(1601, wire), `straightPieces ${i}: handed to TypeScript`);
  const got = straightPieces(verts);
  const want = straightPiecesTs(verts);
  pieces += want.length;
  if (want.length) nonEmpty++;
  check(same(got, want), `straightPieces ${i} (${n} vertices): module and TypeScript differ`);
}

// ---- hopArc (1602): every bow, steps from 1 to 40, and the default 16
for (let i = 0; i < 300; i++) {
  const hop: [Pt, Pt, Pt] = [
    { x: num(-500, 500), y: num(-500, 500) },
    { x: num(-500, 500), y: num(-500, 500) },
    { x: num(-500, 500), y: num(-500, 500) },
  ];
  const steps = r() < 0.2 ? 16 : 1 + Math.floor(r() * 40);
  cases++;
  check(!handedBy(1602, [hop.flatMap((p) => [p.x, p.y]), steps]), `hopArc ${i}: handed to TypeScript`);
  const got = hopArc(hop, steps);
  const want = hopArcTs(hop, steps);
  arcs.n++;
  arcs.points += want.length;
  if (want.length) nonEmpty++;
  check(same(got, want), `hopArc ${i} (${steps} steps): module and TypeScript differ`);
}
// the default step count
cases++;
{
  const hop: [Pt, Pt, Pt] = [
    { x: 0, y: 0 },
    { x: 5, y: 7 },
    { x: 10, y: 0 },
  ];
  check(same(hopArc(hop), hopArcTs(hop)), "hopArc with the default 16 steps: module and TypeScript differ");
}

// ---- made-up inputs the module hands to the TypeScript: zero steps, fractional steps, a NaN point, NaN steps
const hopBad: [Pt, Pt, Pt] = [
  { x: 0, y: 0 },
  { x: 5, y: 5 },
  { x: 10, y: 0 },
];
for (const steps of [0, 1.5, NaN, -3]) {
  cases++;
  check(same(hopArc(hopBad, steps), hopArcTs(hopBad, steps)), `hopArc with steps ${steps}: module path and TypeScript differ`);
}
cases++;
check(same(hopArc([{ x: NaN, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }], 8), hopArcTs([{ x: NaN, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }], 8)), "hopArc with a NaN point: module path and TypeScript differ");
cases++;
{
  const junk: HopVertex[] = [{ p: { x: 0, y: 0 }, kind: "corner", radius: 0 }, { p: { x: NaN, y: 2 }, kind: "corner", radius: 0 }];
  check(same(straightPieces(junk), straightPiecesTs(junk)), "straightPieces with a NaN vertex: module path and TypeScript differ");
}
// the module hands these to the TypeScript (strict throws)
handed.n += handedBy(1602, [[0, 0, 5, 5, 10, 0], 0]) ? 1 : 0;
handed.n += handedBy(1602, [[0, 0, 5, 5, 10, 0], 1.5]) ? 1 : 0;
handed.n += handedBy(1602, [[0, 0, 5, 5, NaN, 0], 4]) ? 1 : 0;
handed.n += handedBy(1601, [0, 0, 0, 1, 2, NaN]) ? 1 : 0;
cases++;
check(handed.n === 4, `the module hands zero steps, fractional steps, a NaN point and a bad vertex to the TypeScript (${handed.n} of 4)`);

// ---- distanceToPiece (module op 1603) and hopPoints (op 1604): seeded pieces and points, every angle, the upright and level
// pieces, points past the ends and on the piece, a zero-length piece and a NaN point (the module gives the TypeScript's
// numbers for those too, through its own maths)
{
  const q = prng(1603);
  const range = (lo: number, hi: number) => lo + q() * (hi - lo);
  for (let i = 0; i < 1000; i++) {
    const a = { x: range(-300, 300), y: range(-300, 300) };
    const b = i % 50 === 0 ? { ...a } : i % 7 === 0 ? { x: a.x, y: a.y + range(-200, 200) } : { x: range(-300, 300), y: range(-300, 300) };
    const at = i % 11 === 0 ? { x: NaN, y: 0 } : { x: range(-400, 400), y: range(-400, 400) };
    const want = distanceToPieceTs(at, a, b);
    const got = distanceToPiece(at, a, b);
    check(Object.is(got, want), `distanceToPiece ${i}: module ${got} against TypeScript ${want}`);
    // the fast lane, strict: the module must answer it (a hand-off would show here, not as a silent TypeScript answer)
    const fastGot = wasm.fastNumber(1603, Float64Array.of(at.x, at.y, a.x, a.y, b.x, b.y), true);
    check(Object.is(fastGot, want), `distanceToPiece fast lane ${i}: module ${String(fastGot)} against TypeScript ${want}`);
    cases++;
    nonEmpty += want === want ? 1 : 0;
  }
  for (let i = 0; i < 1000; i++) {
    const p0 = { x: range(-300, 300), y: range(-300, 300) };
    const pc = { i: 0, a: p0, b: i % 5 === 0 ? { x: p0.x, y: p0.y + 0.5 } : { x: range(-300, 300), y: range(-300, 300) } };
    const at = { x: range(-300, 300), y: range(-300, 300) };
    const radius = range(1, 40);
    const down = i % 2 === 0;
    const want = hopPointsTs(pc, at, radius, down);
    const got = hopPoints(pc, at, radius, down);
    check(got.every((p, k) => Object.is(p.x, want[k].x) && Object.is(p.y, want[k].y)), `hopPoints ${i}: module and TypeScript differ`);
    cases++;
    nonEmpty++;
  }
}

// ---- timing: a typical object (a line of 2 corners; a hop of 16 steps)
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 300; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const line: HopVertex[] = [
  { p: { x: 0, y: 0 }, kind: "corner", radius: 0 },
  { p: { x: 600, y: 200 }, kind: "corner", radius: 0 },
];
const typicalHop: [Pt, Pt, Pt] = [
  { x: 280, y: 90 },
  { x: 300, y: 110 },
  { x: 320, y: 130 },
];
const pieceTs = time(() => straightPiecesTs(line), 5000);
const pieceWasm = time(() => straightPieces(line), 5000);
const arcTs = time(() => hopArcTs(typicalHop, 16), 5000);
const arcWasm = time(() => hopArc(typicalHop, 16), 5000);
const distTs = time(() => distanceToPieceTs({ x: 310, y: 120 }, line[0].p, line[1].p), 20000);
const distWasm = time(() => distanceToPiece({ x: 310, y: 120 }, line[0].p, line[1].p), 20000);
const hopTs = time(() => hopPointsTs({ i: 0, a: line[0].p, b: line[1].p }, { x: 300, y: 110 }, 20, false), 20000);
const hopWasm = time(() => hopPoints({ i: 0, a: line[0].p, b: line[1].p }, { x: 300, y: 110 }, 20, false), 20000);

console.log(
  `hopOver: cases ${cases}, pieces ${pieces}, hop arcs ${arcs.n} (${arcs.points} points), non-empty ${nonEmpty}, handed as expected ${handed.n} of 4, failures ${failures}`,
);
console.log(
  `timing (ms per call): straightPieces 2 corners TypeScript ${pieceTs.toFixed(5)}, module ${pieceWasm.toFixed(5)}; hopArc 16 steps TypeScript ${arcTs.toFixed(5)}, module ${arcWasm.toFixed(5)}; distanceToPiece TypeScript ${distTs.toFixed(5)}, module ${distWasm.toFixed(5)}; hopPoints TypeScript ${hopTs.toFixed(5)}, module ${hopWasm.toFixed(5)}`,
);
if (failures > 0) process.exit(1);
console.log("hopOver: all checks passed");
