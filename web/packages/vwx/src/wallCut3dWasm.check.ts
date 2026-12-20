// Checks wallCut3d.rs (ops 140 to 144) against wallCut3d.ts's bodies (solidEdgesTs, solidVolumeTs, cutOpeningTs,
// fillOpeningTs), to the bit, and the refusal each leaves (lastRefusal) after every answer, null or not, since the
// TypeScript leaves a refusal set when a try inside it failed and was retried. Made-up walls from seeded numbers: boxes,
// an L plan, a curved band, a top that slopes, a box turned to any angle and moved, tiny and huge walls, empty input, and
// random triangle soups for solidEdges and solidVolume. Openings: doors and windows, at the edges, overhanging or outside
// the wall, zero or tiny or huge widths, through the height, with no height, reversed. The module's answers come from
// wasm.strict; a hand-off counts as handed over. Chains (fill then cut) go through the routed wrappers. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/wallCut3dWasm.check.ts </dev/null   (CUT_CASES, default 1,500)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import earcut from "earcut";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { outward } from "./csg.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import {
  cutOpening,
  cutOpeningTs,
  fillOpening,
  fillOpeningTs,
  lastRefusal,
  solidEdges,
  solidEdgesTs,
  solidVolume,
  solidVolumeTs,
  type WallFrame,
  type WallOpening,
} from "./wallCut3d.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const CASES = Number(process.env.CUT_CASES ?? 1500);

type Outcome = { value: unknown } | { error: string };
const counts = { cases: 0, compared: 0, handed: 0, cutSolid: 0, fillSolid: 0, refused: 0, chains: 0 };
let failures = 0;
const shown: string[] = [];
const fail = (what: string, detail: string): void => {
  failures++;
  if (shown.length < 20) shown.push(`${what}: ${detail}`);
};

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
function ts(fn: () => unknown): Outcome {
  try {
    return { value: fn() };
  } catch (e) {
    return { error: message(e) };
  }
}
/** The module's answer under wasm.strict: an Outcome, or null when the module handed the input to the TypeScript. */
function mod(op: number, input: unknown[]): Outcome | null {
  try {
    return { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return null;
    return { error: message(e) };
  }
}
function same(what: string, want: Outcome, got: Outcome): void {
  counts.compared++;
  if ("error" in want || "error" in got) {
    if (!("error" in want && "error" in got && want.error === got.error)) fail(what, `error ${JSON.stringify(want)} vs ${JSON.stringify(got)}`);
    return;
  }
  const d = differ(want.value, got.value);
  if (d) fail(what, d);
}

const rnd = rng(1142);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();

/** The solid as prisms and slabs in the wall's own frame: along x, across y, up z. */
function prismOf(plan: [number, number][], z0: number, z1: number): Float64Array {
  const flat = plan.flatMap((p) => p);
  const out: number[] = [];
  for (const t of earcut(flat, null, 2)) out.push(plan[t]![0], plan[t]![1], z0);
  for (const t of earcut(flat, null, 2)) out.push(plan[t]![0], plan[t]![1], z1);
  for (let i = 0; i < plan.length; i++) {
    const [p, q] = [plan[i]!, plan[(i + 1) % plan.length]!];
    out.push(p[0], p[1], z0, q[0], q[1], z0, q[0], q[1], z1, p[0], p[1], z0, q[0], q[1], z1, p[0], p[1], z1);
  }
  return outward(Float64Array.from(out), 0.01);
}

function slabOf(profile: [number, number][], c0: number, c1: number): Float64Array {
  const flat = profile.flatMap((p) => p);
  const out: number[] = [];
  for (const t of earcut(flat, null, 2)) out.push(profile[t]![0], c0, profile[t]![1]);
  for (const t of earcut(flat, null, 2)) out.push(profile[t]![0], c1, profile[t]![1]);
  for (let i = 0; i < profile.length; i++) {
    const [p, q] = [profile[i]!, profile[(i + 1) % profile.length]!];
    out.push(p[0], c0, p[1], q[0], c0, q[1], q[0], c1, q[1], p[0], c0, p[1], q[0], c1, q[1], p[0], c1, p[1]);
  }
  return outward(Float64Array.from(out), 0.01);
}

/** A wall solid in its own frame, by kind. */
function localWall(): { tris: Float64Array; L: number; H: number } {
  const kind = pick(["box", "box", "box", "L", "arc", "slope", "tiny", "huge", "empty", "box"]);
  if (kind === "empty") return { tris: new Float64Array(0), L: 1000, H: 2700 };
  if (kind === "tiny") {
    const L = between(0.5, 5);
    return { tris: prismOf([[0, -1], [L, -1], [L, 1], [0, 1]], 0, between(0.5, 5)), L, H: 2 };
  }
  if (kind === "huge") {
    const L = 1e5;
    return { tris: prismOf([[0, -100], [L, -100], [L, 100], [0, 100]], 0, 2700), L, H: 2700 };
  }
  const L = between(200, 12000);
  const t = pick([1, 12.7, 100, 200, between(1, 600)]);
  const H = between(300, 4000);
  if (kind === "box") return { tris: prismOf([[0, -t / 2], [L, -t / 2], [L, t / 2], [0, t / 2]], 0, H), L, H };
  if (kind === "L") {
    const L2 = between(200, 6000);
    return { tris: prismOf([[0, 0], [L, 0], [L, t], [t, t], [t, L2], [0, L2]], 0, H), L, H };
  }
  if (kind === "arc") {
    const R = between(1000, 8000);
    const span = between(0.05, 1.2);
    const n = 4 + Math.floor(rnd() * 24);
    const plan: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const a = -span + (2 * span * i) / n;
      plan.push([(R + t / 2) * Math.sin(a), -R + (R + t / 2) * Math.cos(a)]);
    }
    for (let i = n; i >= 0; i--) {
      const a = -span + (2 * span * i) / n;
      plan.push([(R - t / 2) * Math.sin(a), -R + (R - t / 2) * Math.cos(a)]);
    }
    return { tris: prismOf(plan, 0, H), L: R * 2 * span, H };
  }
  // slope: a top that runs from one height to another along the wall
  const [h1, h2] = [between(800, 4000), between(800, 4000)];
  return { tris: slabOf([[0, 0], [L, 0], [L, h1], [0, h2]], -t / 2, t / 2), L, H: Math.max(h1, h2) };
}

/** The wall turned to any angle and moved, with its frame (start on its line, u along it). */
function placedWall(): { tris: Float64Array; frame: WallFrame; L: number; H: number } {
  const { tris, L, H } = localWall();
  const ang = rnd() < 0.3 ? 0 : rnd() < 0.2 ? Math.PI / 2 : between(-Math.PI, Math.PI);
  const [ux, uy] = [Math.cos(ang), Math.sin(ang)];
  const [sx, sy] = [between(-2e4, 2e4), between(-2e4, 2e4)];
  const out = new Float64Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) {
    const [x, y, z] = [tris[i]!, tris[i + 1]!, tris[i + 2]!];
    out[i] = sx + x * ux - y * uy;
    out[i + 1] = sy + x * uy + y * ux;
    out[i + 2] = z;
  }
  return { tris: out, frame: { start: { x: sx, y: sy }, u: { x: ux, y: uy } }, L, H };
}

/** An opening along and up the wall, by kind; `finish` gives its far edges. */
function opening(L: number, H: number): WallOpening {
  const kind = Math.floor(rnd() * 12);
  const width = between(600, 1500);
  switch (kind) {
    case 0:
      return { a0: between(0, Math.max(1, L * 0.8)), a1: 0, z0: 0, z1: between(2000, 2400) };
    case 1:
      return { a0: between(0, L), a1: 0, z0: between(600, 1200), z1: 0 };
    case 2:
      return { a0: rnd() < 0.5 ? 0 : L - width, a1: 0, z0: 0, z1: 2100 };
    case 3:
      return { a0: between(-500, L + 500), a1: 0, z0: between(0, H), z1: 0 };
    case 4:
      return { a0: rnd() < 0.5 ? L + 200 + rnd() * 2000 : -3000, a1: 0, z0: 0, z1: 2100 };
    case 5:
      return { a0: between(0, L), a1: 0, z0: 0, z1: 0 };
    case 6:
      return { a0: -5e4, a1: 1e5, z0: 0, z1: 2100 };
    case 7:
      return { a0: between(0, L), a1: 0, z0: -500, z1: H + 500 };
    case 8:
      return { a0: between(0, L), a1: 0, z0: 1000, z1: 1000 };
    case 9:
      return { a0: between(-100, L + 100), a1: 0, z0: between(-100, H + 100), z1: 0 };
    default:
      return { a0: between(0, L), a1: 0, z0: between(0, H), z1: 0 };
  }
}
function finish(o: WallOpening, i: number): WallOpening {
  const width = pick([between(600, 1500), between(0, 6), 0, between(20, 300)]);
  const z = o.z1 === 0 ? between(600, 2400) : o.z1;
  const a1 = o.a1 !== 0 ? o.a1 : rnd() < 0.05 ? o.a0 - width : o.a0 + width;
  return { a0: o.a0, a1, z0: o.z0, z1: i % 7 === 0 ? o.z0 - 1 : z };
}

/** A soup of random triangles (finite), for solidEdges and solidVolume on a shape that closes or doesn't. */
function soup(): Float64Array {
  const n = Math.floor(rnd() * 40);
  const out = new Float64Array(9 * n);
  for (let i = 0; i < out.length; i++) out[i] = between(-1000, 1000);
  if (n && rnd() < 0.3) out.fill(0, 0, 9);
  return out;
}

const st = (x: Outcome): string => ("value" in x ? (x.value === null ? "null" : "solid") : `error ${x.error}`);

/** One cut or fill: the TypeScript body, the module's answer under strict, the module's refusal, and the wrapper. */
function openingCase(name: "cutOpening" | "fillOpening", op: number, tris: Float64Array, frame: WallFrame, o: WallOpening, c: number): Outcome | null {
  const tsBody = name === "cutOpening" ? cutOpeningTs : fillOpeningTs;
  const wrapper = name === "cutOpening" ? cutOpening : fillOpening;
  const before = Float64Array.from(tris);
  const want = ts(() => tsBody(tris, frame, o));
  const whyWant = lastRefusal();
  if (differ(before, tris)) fail(`${name} changed its input`, `case ${c}`);
  const got = mod(op, [tris, frame, o]);
  if (got === null) {
    counts.handed++;
    return want;
  }
  same(`${name} case ${c}`, want, got);
  const why = mod(144, []);
  if (why === null) counts.handed++;
  else if ("value" in why && why.value !== whyWant) fail(`${name} refusal case ${c}`, `${JSON.stringify(why.value)} vs ${JSON.stringify(whyWant)}`);
  const wrapped = ts(() => wrapper(tris, frame, o));
  same(`${name} wrapper case ${c}`, want, wrapped);
  if (lastRefusal() !== whyWant) fail(`${name} wrapper refusal case ${c}`, `${JSON.stringify(lastRefusal())} vs ${JSON.stringify(whyWant)} (${st(want)})`);
  if ("value" in want && want.value === null) counts.refused++;
  else if ("value" in want && want.value) {
    if (name === "cutOpening") counts.cutSolid++;
    else counts.fillSolid++;
  }
  return want;
}

for (let c = 0; c < CASES; c++) {
  counts.cases++;
  // solid measures on a soup
  const junk = soup();
  const sw = ts(() => solidEdgesTs(junk));
  const vw = ts(() => solidVolumeTs(junk));
  const sg = mod(140, [junk]);
  const vg = mod(141, [junk]);
  if (sg === null || vg === null) counts.handed++;
  else {
    same("solidEdges(soup)", sw, sg);
    same("solidVolume(soup)", vw, vg);
  }
  // and on a wall solid, the wrappers too
  const wall = placedWall();
  const tris = wall.tris;
  const edgesWant = ts(() => solidEdgesTs(tris));
  const volWant = ts(() => solidVolumeTs(tris));
  const edgesGot = mod(140, [tris]);
  const volGot = mod(141, [tris]);
  if (edgesGot === null || volGot === null) counts.handed++;
  else {
    same("solidEdges(wall)", edgesWant, edgesGot);
    same("solidVolume(wall)", volWant, volGot);
  }
  same("solidEdges wrapper", edgesWant, ts(() => solidEdges(tris)));
  same("solidVolume wrapper", volWant, ts(() => solidVolume(tris)));

  // one opening cut and one filled, each compared with the TypeScript, the module and the wrapper
  const o = finish(opening(wall.L, wall.H), c);
  openingCase("cutOpening", 142, tris, wall.frame, o, c);
  openingCase("fillOpening", 143, tris, wall.frame, o, c);

  // chains as a wall's edit makes them: a fill, then a cut of the result (wrappers against the TypeScript)
  if (rnd() < 0.25) {
    counts.chains++;
    const o2 = finish(opening(wall.L, wall.H), c + 1);
    const want1 = ts(() => fillOpeningTs(tris, wall.frame, o));
    const got1 = ts(() => fillOpening(tris, wall.frame, o));
    same("chain fill", want1, got1);
    if ("value" in want1 && want1.value && "value" in got1 && got1.value) {
      const want2 = ts(() => cutOpeningTs((want1.value as { triangles: Float64Array }).triangles, wall.frame, o2));
      const got2 = ts(() => cutOpening((got1.value as { triangles: Float64Array }).triangles, wall.frame, o2));
      same("chain cut", want2, got2);
    }
  }
}

for (const s of shown) console.log(s);
console.log(
  `wallCut3dWasm ${failures === 0 ? "ok" : "FAILED"}: ${counts.cases} cases, ${counts.compared} compared, ${counts.handed} handed over, ` +
    `${counts.cutSolid} cuts gave a solid, ${counts.fillSolid} fills gave one, ${counts.refused} refused, ` +
    `${counts.chains} chains, ${failures} failures`,
);
if (failures) process.exitCode = 1;
