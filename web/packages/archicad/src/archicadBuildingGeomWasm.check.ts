// Checks archicad.wasm's building.ts geometry helpers (the Rust in ../rust/src/building_geom.rs and the rest of slice G3)
// against the TypeScript in building.ts, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadBuildingGeomWasm.check.ts </dev/null
// Each helper's made-up inputs come from a seeded generator (degenerate rings, zero-length edges and directions, NaN and
// infinities, empty lists, arcs of zero, tiny and huge angles), and the helpers archicadBuilding calls on the public
// projects are replayed as recorded (the recording part of this file, below).

import { readFileSync } from "node:fs";
import { differ, flatFaces, HandedToTypeScript } from "@rodeo.build/format";
import { alongWall, arcPoints, arcShape, centroid, clipTo, cross, cutPrisms, draftRings, edgeChains, facesToTriangles, footprint, footprintOnWall, hasSize, hatchStrokes, lowestCorner, memberBody, openingCentre, panelBox, placer, revolvedFaces, rings, sectionName, sectionOutline, splinePoints, symbolStrokes, sweptRing, unionOf, unitAlong, wallOutline } from "./building.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

// ---- made-up inputs -----------------------------------------------------------------------------------------------------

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
const WEIRD = [0, -0, NaN, Infinity, -Infinity, 1e-12, -1e-12, 1e-9, 1e6, -1e6, 1e300, 2 * Math.PI, -2 * Math.PI, Math.PI, -Math.PI, 0.5, 3, 1, 4 * Math.PI];
/** A number that is usually ordinary, sometimes one of the awkward ones. */
const num = (scale = 10): number => (rnd() < 0.12 ? pick(WEIRD) : (rnd() * 2 - 1) * scale);
/** A plain array or a typed one, chosen at random (the TypeScript's callers pass both). */
const asArray = (list: number[]): number[] | Float64Array | Int32Array => {
  const r = rnd();
  return r < 0.6 ? list : r < 0.8 ? Float64Array.from(list) : Int32Array.from(list.map((x) => Math.trunc(x)));
};

let compared = 0;
let handedOver = 0;
let firstDiff = "";

/** The TypeScript's value (or its thrown message) and the module's, to the bit. A hand-off is counted, not compared. */
function same(label: string, ts: () => unknown, op: number, input: unknown[]): void {
  compared++;
  let want: { value: unknown } | { error: string };
  try {
    want = { value: ts() };
  } catch (e) {
    want = { error: (e as Error).message };
  }
  let got: { value: unknown } | { error: string };
  try {
    got = { value: wasm.strict(op, input) };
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

// ---- the operations -----------------------------------------------------------------------------------------------------

const CASES = Number(process.env.GEOM_CASES ?? 400);
/** The operations to run: all, or those named in ONLY (a comma list of op numbers), to find one that runs away. */
const selected = (op: number): boolean => !process.env.ONLY || process.env.ONLY.split(",").includes(String(op));

function run440(): void {
  for (let c = 0; c < CASES; c++) {
    const vertices = 1 + int(12);
    const edges: number[] = [];
    for (let e = 0, n = int(18); e < n; e++) {
      const a = int(vertices);
      edges.push(a, rnd() < 0.06 ? a : int(vertices));
    }
    if (rnd() < 0.1) edges.push(pick(WEIRD), int(4));
    if (rnd() < 0.05) edges.length = int(edges.length + 1);
    const input = asArray(edges);
    same(`edgeChains ${c}`, () => edgeChains(input as number[]), 440, [input]);
  }
}

function run441(): void {
  for (let c = 0; c < CASES; c++) {
    const from = [num(), num(), num()];
    const to = rnd() < 0.2 ? [...from] : [num(), num(), num()];
    const angle = rnd() < 0.5 ? pick(WEIRD) : (rnd() * 2 - 1) * 7;
    same(`arcPoints ${c}`, () => arcPoints(from as never, to as never, angle), 441, [from, to, angle]);
  }
}

function run442(): void {
  for (let c = 0; c < CASES; c++) {
    const ring: number[][] = [];
    for (let i = 0, n = int(7); i < n; i++) ring.push([num(), num(), num()]);
    if (rnd() < 0.5) {
      // a flat ring in one plane, most of the time
      const z = num();
      for (const p of ring) p[2] = z;
    }
    const dir = rnd() < 0.5 ? [0, 0, num(4)] : [num(3), num(3), num(3)];
    const lo = num(5);
    const hi = rnd() < 0.2 ? lo : num(5);
    same(`sweptRing ${c}`, () => sweptRing(ring as never, dir as never, lo, hi), 442, [ring, dir, lo, hi]);
  }
}

function run443(): void {
  for (let c = 0; c < CASES; c++) {
    const faces: number[][] = [];
    for (let f = 0, n = int(5); f < n; f++) {
      const corners = int(7);
      const face: number[] = [];
      for (let k = 0; k < corners * 3; k++) face.push(num(8));
      if (rnd() < 0.1) face.push(num());
      if (rnd() < 0.1) face.length = int(face.length + 1);
      faces.push(face);
    }
    same(`facesToTriangles ${c}`, () => facesToTriangles(faces), 443, [faces]);
  }
}

function run444(): void {
  for (let c = 0; c < CASES; c++) {
    const a = [num(), num(), num()];
    const b = rnd() < 0.2 ? [...a] : [num(), num(), num()];
    same(`cross ${c}`, () => cross(a as never, b as never), 444, [a, b]);
  }
}

function run445(): void {
  for (let c = 0; c < CASES; c++) {
    const ring: { x: number; y: number }[] = [];
    for (let i = 0, n = int(7); i < n; i++) ring.push({ x: num(), y: num() });
    if (rnd() < 0.2 && ring.length) for (const p of ring) (p.x = ring[0].x), (p.y = ring[0].y);
    same(`centroid ${c}`, () => centroid(ring), 445, [ring]);
  }
}

function run446(): void {
  for (let c = 0; c < CASES; c++) {
    const n = int(5);
    const points: number[] = [];
    const handles: number[] = [];
    for (let i = 0; i < n; i++) {
      points.push(num(), num());
      handles.push(num(3), num(3), num(4));
    }
    const pointsIn = asArray(points);
    const handlesIn = asArray(handles);
    same(`splinePoints ${c}`, () => splinePoints(Float64Array.from(pointsIn), Float64Array.from(handlesIn)), 446, [pointsIn, handlesIn]);
  }
}

function run447(): void {
  for (let c = 0; c < CASES; c++) {
    const begin = num(4);
    const arc = {
      center: { x: num(), y: num() },
      radius: rnd() < 0.1 ? pick(WEIRD) : rnd() * 5,
      axisAngle: rnd() < 0.5 ? 0 : num(2),
      ratio: rnd() < 0.5 ? 1 : pick([0.5, 2, 1 + 1e-7, 0, -1, NaN]),
      beginAngle: begin,
      endAngle: rnd() < 0.2 ? begin : num(8),
      reflected: rnd() < 0.5,
      whole: rnd() < 0.3,
    };
    same(`arcShape ${c}`, () => arcShape(arc), 447, [arc]);
  }
}

function run448(): void {
  for (let c = 0; c < CASES; c++) {
    const matrix = Array.from({ length: 12 }, () => (rnd() < 0.5 ? (rnd() < 0.5 ? 1 : 0) : num(3)));
    const profile = Array.from({ length: int(5) }, () => ({ x: num(3), y: rnd() < 0.3 ? 0 : num(3) }));
    const shell = {
      matrix,
      revolved: rnd() < 0.1 ? undefined : { profile, closed: rnd() < 0.5, angle: rnd() < 0.2 ? 2 * Math.PI : pick([Math.PI, 1, 0.01, 4]), segments: 1 + int(24) },
    };
    const z0 = num(2);
    same(`revolvedFaces ${c}`, () => revolvedFaces(shell as never, z0), 448, [shell, z0]);
  }
}

function run449(): void {
  for (let c = 0; c < CASES; c++) {
    const pts: { x: number; y: number; z: number }[] = [];
    const flat = rnd() < 0.5;
    for (let i = 0, n = int(7); i < n; i++) pts.push({ x: num(4), y: flat ? 0 : num(4), z: num(3) });
    same(`panelBox ${c}`, () => panelBox(pts), 449, [pts]);
  }
}

if (selected(440)) run440();
if (selected(441)) run441();
if (selected(442)) run442();
if (selected(443)) run443();
if (selected(444)) run444();
if (selected(445)) run445();
if (selected(446)) run446();
if (selected(447)) run447();
if (selected(448)) run448();
if (selected(449)) run449();

// ---- walls, openings, sections and members (building_walls.rs) ----------------------------------------------------------

/** A wall's arc, as the readers give it: a sweep, or a number that is not one. */
const arcs = (): number => (rnd() < 0.5 ? 0 : rnd() < 0.7 ? (rnd() * 2 - 1) * 4 : pick([1e-12, -1e-12, 2 * Math.PI, -Math.PI, 1e3, Infinity, -Infinity, NaN, 1e300]));

/** A made-up wall, as ArchicadWall's fields that the helpers read. */
function wall(): Record<string, unknown> {
  const curved = rnd() < 0.4;
  return {
    begin: { x: num(4), y: num(4) },
    end: rnd() < 0.1 ? { x: 0, y: 0 } : { x: num(4), y: num(4) },
    arcAngle: curved ? arcs() : 0,
    centre: curved && rnd() < 0.8 ? { x: num(4), y: num(4) } : null,
    thickness: num(0.5),
    endThickness: rnd() < 0.7 ? num(0.5) : num(0.5),
    referenceOffset: num(0.3),
    faces: { outside: num(0.4), insideBegin: num(0.4), insideEnd: num(0.4) },
  };
}

function run450(): void {
  for (let c = 0; c < CASES; c++) {
    const w = wall();
    const d = rnd() < 0.2 ? pick(WEIRD) : num(6);
    same(`alongWall ${c}`, () => alongWall(w as never)(d), 450, [w, d]);
  }
}

function run451(): void {
  for (let c = 0; c < CASES; c++) {
    const w = wall();
    const contours = Array.from({ length: int(3) }, () => Array.from({ length: int(5) }, () => ({ x: num(5), y: num(5) })));
    const fp = { contours, arcs: [], vertexIds: [] };
    same(`footprintOnWall ${c}`, () => footprintOnWall(w as never, fp as never), 451, [w, fp]);
  }
}

function run452(): void {
  for (let c = 0; c < CASES; c++) {
    const w = wall();
    if (rnd() < 0.3) w.arcAngle = arcs();
    same(`wallOutline ${c}`, () => wallOutline(w as never), 452, [w]);
  }
}

function run453(): void {
  for (let c = 0; c < CASES; c++) {
    const o = { along: num(10), width: num(3), anchor: rnd() < 0.5 ? int(3) - 1 : num(1) };
    same(`openingCentre ${c}`, () => openingCentre(o as never), 453, [o]);
  }
}

function run454(): void {
  for (let c = 0; c < CASES; c++) {
    const n = int(6);
    const ids = Array.from({ length: n }, () => (rnd() < 0.1 ? pick(WEIRD) : int(9)));
    const contour = Array.from({ length: int(7) }, () => ({ x: num(5), y: num(5) }));
    const poly = { vertexIds: rnd() < 0.1 ? [] : [ids], contours: rnd() < 0.1 ? [] : [contour] };
    same(`lowestCorner ${c}`, () => lowestCorner(poly as never), 454, [poly]);
  }
}

function run455(): void {
  for (let c = 0; c < CASES; c++) {
    const corner = [num(), num(), num()];
    const dir = { x: num(), y: num() };
    const n = rnd() < 0.2 ? { x: 0, y: 0 } : { x: num(), y: num() };
    const a = num(4);
    const b = num(4);
    same(`footprint ${c}`, () => footprint(corner as never, dir, n, a, b), 455, [corner, dir, n, a, b]);
  }
}

function run456(): void {
  for (let c = 0; c < CASES; c++) {
    const matrix = Array.from({ length: int(14) }, () => num(2));
    const pl = { origin: { x: num(4), y: num(4), z: num(4) }, matrix };
    const p = { x: num(3), y: num(3) };
    same(`placer ${c}`, () => placer(pl as never)(p), 456, [pl, p]);
  }
}

function run457(): void {
  for (let c = 0; c < CASES; c++) {
    const from = [num(), num(), num()];
    const to = [num(), num(), num()];
    const section = pick<Record<string, unknown> | null>([
      null,
      { kind: "rectangular", width: num(0.5), height: num(0.5) },
      { kind: "circular", diameter: num(0.5) },
      { kind: "profile", profileObject: null, profile: 1 },
    ]);
    const bounds = rnd() < 0.5 ? null : { minX: num(1), minY: num(1), maxX: num(1), maxY: num(1) };
    const turnBy = rnd() < 0.5 ? 0 : num(3);
    same(`memberBody ${c}`, () => memberBody(from as never, to as never, section as never, bounds as never, turnBy), 457, [from, to, section, bounds, turnBy]);
  }
}

function run458(): void {
  for (let c = 0; c < CASES; c++) {
    const section = pick<Record<string, unknown> | null>([
      null,
      { kind: "rectangular", width: num(0.5), height: num(0.5) },
      { kind: "circular", diameter: num(0.5) },
      { kind: "profile", profileObject: null, profile: 1 },
      { kind: "rectangular", width: 0.3, height: 0.5 },
    ]);
    same(`sectionName ${c}`, () => sectionName(section as never), 458, [section]);
  }
}

function run459(): void {
  for (let c = 0; c < CASES; c++) {
    const section = pick<Record<string, unknown> | null>([null, { kind: "rectangular", width: num(0.5), height: num(0.5) }, { kind: "circular", diameter: num(0.5) }, { kind: "profile" }]);
    const bounds = rnd() < 0.5 ? null : { minX: num(1), minY: num(1), maxX: num(1), maxY: num(1) };
    const o = { x: num(), y: num() };
    const rotation = rnd() < 0.5 ? 0 : num(4);
    same(`sectionOutline ${c}`, () => sectionOutline(section as never, bounds as never, o, rotation), 459, [section, bounds, o, rotation]);
  }
}

function run460(): void {
  for (let c = 0; c < CASES; c++) {
    const w = { start: { x: num(), y: num() }, end: { x: num(), y: num() } };
    if (rnd() < 0.2) w.end = { ...w.start };
    same(`unitAlong ${c}`, () => unitAlong(w as never), 460, [w]);
  }
}

if (selected(450)) run450();
if (selected(451)) run451();
if (selected(452)) run452();
if (selected(453)) run453();
if (selected(454)) run454();
if (selected(455)) run455();
if (selected(456)) run456();
if (selected(457)) run457();
if (selected(458)) run458();
if (selected(459)) run459();
if (selected(460)) run460();

// ---- clipping, rings, draft rings, bodies and cuts (building_draft.rs) -----------------------------------------------------

/** A polygon ring of a few points, sometimes awkward (a repeated point, a sliver, a NaN). */
function ring2(): number[][] {
  const n = 3 + int(4);
  const out: number[][] = [];
  for (let i = 0; i < n; i++) out.push([rnd() < 0.05 ? pick(WEIRD) : (rnd() * 2 - 1) * 5, (rnd() * 2 - 1) * 5]);
  if (rnd() < 0.2) out.push([...out[0]]);
  return out;
}

function run470(): void {
  for (let c = 0; c < CASES; c++) {
    const a = [ring2()];
    const b = [ring2()];
    if (rnd() < 0.2) a.push(ring2());
    same(`clipTo ${c}`, () => clipTo(a as never, b as never), 470, [a, b]);
  }
}

function run471(): void {
  for (let c = 0; c < CASES; c++) {
    const polys = Array.from({ length: int(4) }, () => [ring2()]);
    same(`unionOf ${c}`, () => unionOf(polys as never), 471, [polys]);
  }
}

function run472(): void {
  for (let c = 0; c < CASES; c++) {
    const contours = Array.from({ length: int(3) }, () => Array.from({ length: int(7) }, () => ({ x: num(4), y: num(4) })));
    const arcs = Array.from({ length: int(4) }, () => ({ contour: int(3), edge: int(7), angle: rnd() < 0.3 ? pick(WEIRD) : (rnd() - 0.5) * 3 }));
    const poly = { contours, arcs };
    same(`rings ${c}`, () => rings(poly as never), 472, [poly]);
  }
}

function run473(): void {
  for (let c = 0; c < CASES; c++) {
    const nPts = int(7);
    const points: number[] = [];
    for (let i = 0; i < nPts * 2; i++) points.push(num(4));
    const ends: number[] = [];
    let e = 0;
    for (let k = 0, n = int(3); k < n; k++) {
      e += int(nPts + 1);
      ends.push(e);
    }
    const arcs: number[] = [];
    for (let k = 0, n = int(4); k < n; k++) arcs.push(int(nPts + 1), 0, rnd() < 0.3 ? pick(WEIRD) : (rnd() - 0.5) * 4);
    const poly = { points, ends, arcs };
    const open = rnd() < 0.5;
    same(`draftRings ${c}`, () => draftRings(poly as never, open), 473, [poly, open]);
  }
}

function run474(): void {
  for (let c = 0; c < CASES; c++) {
    const bodies = Array.from({ length: int(3) }, () => ({
      faces: Array.from({ length: int(3) }, () => ({ pts: Array.from({ length: int(4) }, () => (rnd() < 0.3 ? [0, 0, 0] : [num(), num(), num()])) })),
    }));
    same(`hasSize ${c}`, () => hasSize(bodies as never), 474, [bodies]);
  }
}

function run475(): void {
  for (let c = 0; c < CASES; c++) {
    const bodies = Array.from({ length: 1 + int(2) }, () => ({
      name: "b",
      faces: Array.from({ length: 1 + int(4) }, () => [num(3), num(3), num(3), num(3), num(3), num(3), num(3), num(3), num(3)]),
      material: 2,
    }));
    const prisms: number[][] = [];
    for (let k = 0, n = 1 + int(2); k < n; k++) {
      const ring = [[num(3), num(3), 0], [num(3), num(3), 0], [num(3), num(3), 0]];
      const sw = sweptRing(ring as never, [0, 0, 1], num(2), num(3)) ?? [];
      if (sw.length) prisms.push(sw);
    }
    // both sides get the same flat bodies (xyz and starts, as flatFaces makes them), once
    const flat = bodies.map(({ faces, ...rest }) => ({ ...rest, ...flatFaces(faces) }));
    same(`cutPrisms ${c}`, () => cutPrisms(flat as never, prisms), 475, [flat, prisms]);
  }
}

if (selected(470)) run470();
if (selected(471)) run471();
if (selected(472)) run472();
if (selected(473)) run473();
if (selected(474)) run474();
if (selected(475)) run475();

// ---- hatch and symbol fills (building_hatch.rs) -----------------------------------------------------------------------
// The motif's cells are a few hundred millimetres (the spacing times the unit), so the cells over an outline of metres
// are few and the TypeScript's grid stays small. A fill's pattern unit can be degenerate (zero spacing, parallel axes).

/** A vectorial fill's or a symbol fill's definition, as the readers give it. */
function fillDef(symbol: boolean): Record<string, unknown> {
  const axis = (): { x: number; y: number } => pick([{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: Math.cos(num(3)), y: Math.sin(num(3)) }, { x: 0, y: 0 }]);
  const def: Record<string, unknown> = {
    angle: rnd() < 0.5 ? 0 : num(3),
    spacing: { x: rnd() < 0.05 ? 0 : 0.5 + rnd() * 1.5, y: rnd() < 0.05 ? pick(WEIRD) : 0.5 + rnd() * 1.5 },
    lines: Array.from({ length: int(3) }, () => ({
      spacing: rnd() < 0.1 ? 0 : 20 + rnd() * 200,
      angle: num(3),
      offset: rnd() < 0.3 ? 0 : num(40),
      origin: { x: num(2), y: num(2) },
      dashes: Array.from({ length: int(4) }, () => (rnd() < 0.3 ? 0 : (rnd() * 2 - 1) * 2)),
    })),
  };
  if (symbol) {
    const shapes = Array.from({ length: int(3) }, () => {
      const n = 3 + int(3);
      const points = Float64Array.from(Array.from({ length: n * 2 }, () => (rnd() * 2 - 1) * 0.4));
      return { points, ends: Uint32Array.from([n]), arcs: rnd() < 0.5 ? new Float64Array(0) : Float64Array.from([int(n), 0, (rnd() - 0.5) * 2]) };
    });
    def.symbol = {
      x: axis(),
      y: axis(),
      dots: Array.from({ length: int(3) }, () => ({ x: num(0.5), y: num(0.5) })),
      lines: Array.from({ length: int(4) }, () => [{ x: num(0.5), y: num(0.5) }, { x: num(0.5), y: num(0.5) }]),
      arcs: Array.from({ length: int(2) }, () => ({ from: { x: num(0.5), y: num(0.5) }, centre: { x: num(0.5), y: num(0.5) }, angle: rnd() < 0.2 ? pick(WEIRD) : (rnd() - 0.5) * 6 })),
      shapes,
    };
  }
  return def;
}

/** A plan outline of rings of a few points, in millimetres (the callers give at least one ring of 3 or more points). */
function outlineRings(): { x: number; y: number }[][] {
  return Array.from({ length: 1 + int(2) }, () => Array.from({ length: 3 + int(4) }, () => ({ x: num(4000), y: num(4000) })));
}

function run476(): void {
  for (let c = 0; c < CASES; c++) {
    const rings = outlineRings();
    const def = fillDef(false);
    const placed = { origin: { x: num(2), y: num(2) }, matrix: [rnd() < 0.5 ? 1 : -1, num(1), num(1), rnd() < 0.5 ? 1 : num(1)] };
    const unit = pick([1000, 0.5, 1e-3, 2e4]);
    same(`hatchStrokes ${c}`, () => hatchStrokes(rings as never, def as never, placed as never, unit), 476, [rings, def, placed, unit]);
  }
}

function run477(): void {
  for (let c = 0; c < CASES; c++) {
    const rings = outlineRings();
    const def = fillDef(true);
    const placed = { origin: { x: num(2), y: num(2) }, matrix: [rnd() < 0.5 ? 1 : -1, num(1), num(1), rnd() < 0.5 ? 1 : num(1)] };
    const unit = pick([1000, 500, 2000]);
    const dot = pick([0.25, 0.1, 1]);
    same(`symbolStrokes ${c}`, () => symbolStrokes(rings as never, def as never, placed as never, unit, dot), 477, [rings, def, placed, unit, dot]);
  }
}
if (selected(476)) run476();
if (selected(477)) run477();
check(firstDiff === "",`the made-up inputs agree with the TypeScript (${compared} compared, ${handedOver} handed to the TypeScript)${firstDiff ? `: ${firstDiff}` : ""}`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
