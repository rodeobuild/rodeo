// Checks texcoords.rs (ops 110 to 112: mapUvs, perimeterDistances, capOf) against texcoords.ts's bodies (mapUvsTs,
// perimeterDistancesTs, capOfTs), to the bit. Made-up walls from seeded numbers (boxes, a curved band, a sloped top, an
// L plan, turned and moved, tiny and huge, empty) and random triangle soups; mapping specs for all six map types with
// scales and aspects at zero, negative and tiny, radii absent and zero, optional boxMin and boxMax absent or given,
// flags both ways, and axes and origins at random. perimeterDistances with smoothOnly both ways; capOf at every triangle
// index and at out-of-range, fractional and NaN indices. The module's answers come from wasm.strict; a hand-off counts
// as handed over. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/texcoordsWasm.check.ts </dev/null   (TEX_CASES, default 1,200)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import earcut from "earcut";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { outward } from "./csg.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { capOf, capOfTs, mapUvs, mapUvsTs, perimeterDistances, perimeterDistancesTs, type MapSpec } from "./texcoords.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const CASES = Number(process.env.TEX_CASES ?? 1200);

type Outcome = { value: unknown } | { error: string };
const counts = { cases: 0, compared: 0, handed: 0, nonZero: 0 };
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
function same(what: string, want: Outcome, got: Outcome | null): void {
  if (got === null) {
    counts.handed++;
    return;
  }
  counts.compared++;
  if ("error" in want || "error" in got) {
    if (!("error" in want && "error" in got && want.error === got.error)) fail(what, `error ${JSON.stringify(want)} vs ${JSON.stringify(got)}`);
    return;
  }
  const d = differ(want.value, got.value);
  if (d) fail(what, d);
}

const rnd = rng(1110);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();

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

/** A made-up solid: a wall of some kind, turned and moved; or a soup of random triangles (finite). */
function solid(): Float64Array {
  const kind = pick(["box", "box", "L", "arc", "slope", "tiny", "soup", "soup", "empty"]);
  if (kind === "empty") return new Float64Array(0);
  if (kind === "soup") {
    const n = Math.floor(rnd() * 30);
    const out = new Float64Array(9 * n);
    for (let i = 0; i < out.length; i++) out[i] = between(-1000, 1000);
    return out;
  }
  const L = kind === "tiny" ? between(0.5, 5) : between(200, 9000);
  const t = pick([1, 12.7, 100, between(1, 600)]);
  const H = between(300, 4000);
  let tris: Float64Array;
  if (kind === "box" || kind === "tiny") tris = prismOf([[0, -t / 2], [L, -t / 2], [L, t / 2], [0, t / 2]], 0, kind === "tiny" ? 2 : H);
  else if (kind === "L") tris = prismOf([[0, 0], [L, 0], [L, t], [t, t], [t, between(200, 6000)], [0, between(200, 6000)]], 0, H);
  else if (kind === "arc") {
    const R = between(1000, 8000);
    const span = between(0.05, 1.2);
    const n = 4 + Math.floor(rnd() * 20);
    const plan: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const a = -span + (2 * span * i) / n;
      plan.push([(R + t / 2) * Math.sin(a), -R + (R + t / 2) * Math.cos(a)]);
    }
    for (let i = n; i >= 0; i--) {
      const a = -span + (2 * span * i) / n;
      plan.push([(R - t / 2) * Math.sin(a), -R + (R - t / 2) * Math.cos(a)]);
    }
    tris = prismOf(plan, 0, H);
  } else tris = slabOf([[0, 0], [L, 0], [L, between(800, 4000)], [0, between(800, 4000)]], -t / 2, t / 2);
  // turned and moved, as a wall in a drawing is
  const ang = rnd() < 0.3 ? 0 : between(-Math.PI, Math.PI);
  const [ux, uy] = [Math.cos(ang), Math.sin(ang)];
  const [sx, sy] = [between(-2e4, 2e4), between(-2e4, 2e4)];
  const out = new Float64Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) {
    const [x, y, z] = [tris[i]!, tris[i + 1]!, tris[i + 2]!];
    out[i] = sx + x * ux - y * uy;
    out[i + 1] = sy + x * uy + y * ux;
    out[i + 2] = z;
  }
  return out;
}

/** A mapping spec of any type, with the values a drawing gives and the odd ones it can hold. */
function spec(): MapSpec {
  const s: MapSpec = {
    mapType: pick(["plane", "autoPlane", "sphere", "cylinder", "perimeter", "surfaceUV"] as const),
    offsetU: pick([0, between(-500, 500)]),
    offsetV: pick([0, between(-500, 500)]),
    scale: pick([1, between(0.1, 5), 0, -1, between(0.001, 1e4)]),
    rotation: pick([0, Math.PI / 2, between(-7, 7)]),
    radius: pick([0, -1, between(10, 5000)]),
    flip: rnd() < 0.3,
    longestEdge: rnd() < 0.3,
    worldZ: rnd() < 0.5,
    axes: rnd() < 0.5 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : Array.from({ length: 9 }, () => between(-1, 1)),
    origin: rnd() < 0.5 ? [0, 0, 0] : [between(-1000, 1000), between(-1000, 1000), between(-1000, 1000)],
    imageSize: pick([1000, between(1, 5000), 0]),
    aspect: pick([1, between(0.2, 4), 0, -1]),
  } as MapSpec;
  if (rnd() < 0.5) s.boxMin = [between(-1000, 0), between(-1000, 0), between(-1000, 0)];
  if (rnd() < 0.5) s.boxMax = [between(0, 1000), between(0, 1000), between(0, 1000)];
  return s;
}

for (let c = 0; c < CASES; c++) {
  counts.cases++;
  const tris = solid();
  const sp = spec();

  // mapUvs under the spec
  const wantUv = ts(() => mapUvsTs(tris, sp));
  same(`mapUvs case ${c} ${sp.mapType}`, wantUv, mod(110, [tris, sp]));
  same(`mapUvs wrapper case ${c}`, wantUv, ts(() => mapUvs(tris, sp)));

  // perimeterDistances, both ways of smoothOnly
  for (const smooth of [false, true]) {
    const want = ts(() => perimeterDistancesTs(tris, smooth));
    same(`perimeterDistances case ${c} smooth ${smooth}`, want, mod(111, [tris, smooth]));
    same(`perimeterDistances wrapper case ${c}`, want, ts(() => perimeterDistances(tris, smooth)));
    if ("value" in want && want.value instanceof Float64Array && want.value.some((v) => !Number.isNaN(v))) counts.nonZero++;
  }

  // capOf at every triangle, plus out-of-range, fractional and NaN indices
  const n = Math.floor(tris.length / 9);
  const indices = [...Array.from({ length: n + 2 }, (_, i) => i), -1, 0.5, NaN, Infinity, n * 3 + 1];
  for (const t of indices) {
    const want = ts(() => capOfTs(tris, t));
    same(`capOf case ${c} t ${t}`, want, mod(112, [tris, t]));
    same(`capOf wrapper case ${c} t ${t}`, want, ts(() => capOf(tris, t)));
  }
}

for (const s of shown) console.log(s);
console.log(
  `texcoordsWasm ${failures === 0 ? "ok" : "FAILED"}: ${counts.cases} cases, ${counts.compared} compared, ${counts.handed} handed over, ` +
    `${counts.nonZero} perimeter answers with distances, ${failures} failures`,
);
if (failures) process.exitCode = 1;
