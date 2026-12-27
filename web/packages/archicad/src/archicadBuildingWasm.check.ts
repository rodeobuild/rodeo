// Checks archicad.wasm's building.ts stage helpers (slice G6a of the archicad port: cutBodies, operation 431, in
// ../rust/src/building_cut.rs; the setup stage, operation 432, in ../rust/src/building_setup.rs, against archicadSetup) against the TypeScript in building.ts, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadBuildingWasm.check.ts </dev/null
// The made-up inputs come from a seeded generator: upright and slanted boxes and lone triangles, bodies with extra keys
// (kept in their order), empty bodies, cuts that hit, miss, overlap, run past the wall, have reversed or NaN bounds, and
// frames with zero or NaN directions. A trap, a difference, or a hand-off to the TypeScript (counted and printed) is
// reported. Without the module (a missing archicad.wasm) the check fails.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, faceCount, facesOf, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { bodyOfFaces, type Body, type BuildingObject } from "@rodeo.build/vwx/building";
import { archicadSetup, archicadWalls, closedSolid, cutBodies, volumeOf } from "./building.ts";
import { dashesOfLineType } from "./lineTypes.ts";
import { readArchicad, type ArchicadRead } from "./read.ts";
import { symbolStyleOf } from "./symbolLines.ts";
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

// the module takes bodies with their faces one array a face, and answers them flat (xyz and starts), as the TypeScript does
const flatOf = (b: unknown): Body => bodyOfFaces(b as { faces: number[][] } & Record<string, unknown>);

function same(label: string, bodies: Body[], f: ReturnType<typeof frame>, cuts: ReturnType<typeof cut>[]): void {
  compared++;
  let want: { value: unknown } | { error: string };
  try {
    want = { value: cutBodies(bodies.map(flatOf), f, cuts) };
  } catch (e) {
    want = { error: (e as Error).message };
  }
  if ("value" in want && want.value === null) nulls++;
  if ("value" in want && Array.isArray(want.value)) {
    const before = bodies.reduce((n, b) => n + (b as unknown as { faces: number[][] }).faces.length, 0);
    const after = (want.value as Body[]).reduce((n, b) => n + faceCount(b), 0);
    if (after !== before) cut_faces_changed++;
  }
  let got: { value: unknown } | { error: string };
  try {
    const answer = wasm.strict(431, [bodies, f, cuts]) as unknown;
    got = { value: answer };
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
// a door against the wall's end leaves no sheet standing there: what is left closes, and is the wall less the door
for (const [name, a0, a1] of [["end", 3000, 4000], ["begin", 0, 1000], ["end, but for rounding", 3000, 4000.0002]] as const) {
  const at = { start: { x: 0, y: 0 }, u: { x: 1, y: 0 } };
  same(`opening at the ${name}`, [{ faces: box } as unknown as Body], at, [{ a0, a1, z0: 0, z1: 2100 }]);
  const tris = cutBodies([flatOf({ faces: box })], at, [{ a0, a1, z0: 0, z1: 2100 }])!.flatMap((b) => facesOf(b).flatMap((f) => Array.from(f)));
  check(closedSolid(tris) && Math.abs(volumeOf(tris) / 1e9 - (4 * 3 - 2.1) * 0.2) < 1e-6, `a door against the wall's ${name} leaves the rest of the wall whole (${(volumeOf(tris) / 1e9).toFixed(4)} m³)`);
}
same("two openings", [{ faces: box, name: "w" } as unknown as Body], { start: { x: 0, y: 0 }, u: { x: 1, y: 0 } }, [{ a0: 500, a1: 900, z0: 300, z1: 1200 }, { a0: 2000, a1: 2600, z0: 0, z1: 2100 }]);

check(firstDiff === "", `cutBodies: ${compared} cases (${nulls} kept whole as null, ${handedOver} handed to the TypeScript)${firstDiff ? ` first difference ${firstDiff}` : ""}`);
check(compared > 0 && handedOver < compared / 4, `the module takes most cuts (${handedOver} of ${compared} handed over)`);
check(cut_faces_changed > 20, `cuts that change the faces agree too (${cut_faces_changed} of ${compared})`);

console.log(failures ? `${failures} FAILED` : "all checks passed");
// ---- archicadSetup (the setup stage of archicadBuilding, operation 432, ../rust/src/building_setup.rs) ----
// The module's state against archicadSetup's (the seam in building.ts), part by part: the storeys, categories, materials,
// the maps the later stages read (in insertion order), penOf for every pen and a made-up index, and each line type's dashes
// and symbol style. Made-up attributes: the six public projects' with their values changed (no stories, names empty, NaN
// levels, pens past 255 and duplicated, transparency 0 and NaN, layers hidden, modules with repeated stories), and minimal
// attributes with nothing in them. A trap or a difference is a failure; a hand-off to the TypeScript is counted.

const SETUP_CASES = Number(process.env.SETUP_CASES ?? 200);
const SETUP_PALETTE = (c: { r: number; g: number; b: number }): number => (Math.round(c.r) * 3 + Math.round(c.g) * 5 + Math.round(c.b) * 7) % 256;

/** The maps the setup builds, computed the way the TypeScript builds them (the seam does not return them). */
function setupMaps(a: ArchicadRead["attributes"]): Record<string, unknown> {
  const stories = a.stories.length ? a.stories : [{ guid: "", index: 0 }];
  return {
    byFloor: [...new Map(stories.map((s, i) => [s.guid, i] as const))],
    byIndex: [...new Map(stories.map((s, i) => [s.index, i] as const))],
    moduleFloors: [...new Set(a.modules.flatMap((m) => m.stories.map((s) => s.guid)))],
    byLayer: [...new Map(a.layers.map((l, i) => [l.index, i] as const))],
    bySurface: [...new Map(a.surfaces.map((s, i) => [s.index, i] as const))],
    buildingMaterials: [...new Map(a.buildingMaterials.map((b) => [b.index, b] as const))],
    composites: [...new Map(a.composites.map((c) => [c.index, c] as const))],
  };
}

const setupStats = { compared: 0, handed: 0, bothThrow: 0 };
/** Compares one read's setup with the module's; returns the first difference ("" when none). */
function setupSame(label: string, arch: ArchicadRead): string {
  const a = arch.attributes;
  const pens = a.pens.modelPens;
  const penIndexes = [...pens.map((p) => p.index), 9999, NaN];
  let ts: ReturnType<typeof archicadSetup> | null = null;
  try {
    ts = archicadSetup(arch, SETUP_PALETTE);
  } catch {
    ts = null;
  }
  const rs = wasm.call(432, { attributes: a, penColours: pens.map((p) => SETUP_PALETTE(p.color)), penIndexes }) as Record<string, any> | typeof NO_WASM;
  if (rs === NO_WASM) {
    setupStats.handed++;
    if (!ts) setupStats.bothThrow++;
    return "";
  }
  if (!ts) return `${label}: the TypeScript throws and the module did not hand over`;
  setupStats.compared++;
  const m = setupMaps(a);
  const parts: [string, unknown, unknown][] = [
    ["storeys", rs.storeys, ts.storeys],
    ["categories", rs.categories, ts.categories],
    ["materials", rs.materials, ts.materials],
    ["byFloor", [...rs.byFloor], m.byFloor],
    ["byIndex", [...rs.byIndex], m.byIndex],
    ["moduleFloors", rs.moduleFloors, m.moduleFloors],
    ["byLayer", [...rs.byLayer], m.byLayer],
    ["bySurface", [...rs.bySurface], m.bySurface],
    ["buildingMaterials", [...rs.buildingMaterials], m.buildingMaterials],
    ["composites", [...rs.composites], m.composites],
    ["approximated", [...rs.approximated], [...ts.approximated]],
    ["skipped", rs.skipped, ts.skipped],
    ["penAttrs", rs.penAttrs, penIndexes.map((i) => ts.penOf(i as number))],
    ["lineStyles", rs.lineStyles.map((x: { dashes: unknown; symbols: unknown }) => ({ dashes: x.dashes, symbols: x.symbols })), a.lineTypes.map((t) => ({ dashes: dashesOfLineType(t), symbols: symbolStyleOf(t) }))],
  ];
  for (const [name, got, want] of parts) {
    const d = differ(got, want);
    if (d) return `${label}: ${name}: ${d}`;
  }
  return "";
}

/** A made-up attribute set: a project's (or a minimal one) with the values changed. */
function madeUpAttributes(base: ArchicadRead["attributes"]): ArchicadRead["attributes"] {
  const b = structuredClone(base) as any;
  const weird = [NaN, 0, -0, 1e6, 300, -5, Infinity];
  if (rnd() < 0.2) b.stories = [];
  for (const s of b.stories) {
    if (rnd() < 0.2) s.name = rnd() < 0.5 ? "   " : "";
    if (rnd() < 0.2) s.level = pick(weird);
    if (rnd() < 0.1) s.index = pick([0, 1, 1, 2]);
    if (rnd() < 0.1) s.guid = pick(["", "g1", "g1"]);
  }
  for (const l of b.layers) {
    if (rnd() < 0.2) l.name = "";
    if (rnd() < 0.3) l.hidden = pick([true, false, 0, 1]);
  }
  if (rnd() < 0.2 && b.layers.length) b.layers.push({ ...b.layers[0], index: b.layers[0].index });
  for (const s of b.surfaces) {
    if (rnd() < 0.2) s.name = "";
    if (rnd() < 0.3) s.transparency = pick(weird);
  }
  for (const p of b.pens.modelPens) {
    if (rnd() < 0.2) p.weight = pick(weird);
    if (rnd() < 0.1) p.index = pick([300, 1, 1]);
  }
  if (rnd() < 0.3) b.modules = [{ stories: [...b.stories, ...b.stories] }];
  return b;
}

const setupProjects = (() => {
  const root = `${homedir()}/Desktop/openvwx-scratch/version-samples`;
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(pla|pln)$/i.test(name)) found.push(p);
    }
  };
  for (const d of [join(root, "pln"), join(root, "plan")]) if (existsSync(d)) walk(d);
  return found.sort();
})();

async function readWhole(path: string): Promise<ArchicadRead> {
  const size = statSync(path).size;
  const fd = openSync(path, "r");
  try {
    return await readArchicad(async (off: number, len: number) => {
      const b = Buffer.alloc(len);
      readSync(fd, b, 0, len, off);
      return new Uint8Array(b.buffer, b.byteOffset, len);
    }, size);
  } finally {
    closeSync(fd);
  }
}

/** The six public projects as read whole (filled by the setup block below, used by the helper block). */
const reads: { name: string; arch: ArchicadRead }[] = [];
{
  for (const path of setupProjects) reads.push({ name: path.split("/").pop() ?? path, arch: await readWhole(path) });
  let firstDiff = "";
  for (const { name, arch } of reads) {
    const d = setupSame(`project ${name}`, arch);
    if (d && !firstDiff) firstDiff = d;
  }
  check(firstDiff === "", `archicadSetup: ${reads.length} public projects agree (${firstDiff || "no difference"})`);
  const minimal = { stories: [], layers: [], layerCombinations: [], surfaces: [], buildingMaterials: [], composites: [], modules: [], lineTypes: [], pens: { modelPens: [] } } as unknown as ArchicadRead["attributes"];
  const bases = [...reads.map((r) => r.arch.attributes), minimal];
  let madeDiff = "";
  for (let c = 0; c < SETUP_CASES; c++) {
    const d = setupSame(`made-up ${c}`, { attributes: madeUpAttributes(pick(bases)) } as ArchicadRead);
    if (d && !madeDiff) madeDiff = d;
  }
  check(madeDiff === "", `archicadSetup: ${SETUP_CASES} made-up and corrupted attribute sets agree (${madeDiff || "no difference"})`);
  check(setupStats.compared > 0 && setupStats.handed < setupStats.compared / 4, `archicadSetup: the module takes most setups (${setupStats.handed} handed to the TypeScript, ${setupStats.compared} compared, ${setupStats.bothThrow} where the TypeScript throws too)`);
}

// ---- the setup's helpers (operation 433, building_setup.rs's probe): storeyOf, elevation, categoryOf, materialOfSurface,
// materialOfBuilding, paintOf, componentsOf, typeOf, penOf, colorOfPen, hexOfPen, lineOf, putLined, gradientOf, classified,
// skip and approx, as scripts of calls run in order against archicadSetup's closures, then the state the calls leave. Made-up
// calls mix the read's own storeys, layers, surfaces, materials, composites, pens and line types with the awkward values
// (NaN, -1, undefined, null, unknown indexes), and the attributes get symbol line types, dashed and solid ones. A script
// the TypeScript throws on must hand over to it; anything else must agree call for call.

const HELPER_CASES = Number(process.env.HELPER_CASES ?? 150);
const HELPER_CALLS = Number(process.env.HELPER_CALLS ?? 40);
const helperStats: Record<string, number> = { cases: 0, calls: 0, handed: 0, bothThrow: 0, symbolShapes: 0 };
/** the call names the TypeScript threw on, counted (the scripts that throw hand over to it) */
const threwOn: Record<string, number> = {};
let helperFirst = "";

type HelperCall = { f: string; a: unknown[]; scale?: number };

/** Pools of arguments from one attribute set (the read's own values, and the awkward ones). */
function helperPools(attrs: any, arch: ArchicadRead) {
  const stories: any[] = attrs.stories ?? [];
  const modules: any[] = attrs.modules ?? [];
  const pool = <T,>(list: T[], extra: unknown[]): unknown[] => [...list, ...extra];
  return {
    guids: pool([...stories.map((s) => s.guid), ...modules.flatMap((m) => m.stories.map((s: any) => s.guid))], ["", "nope", null, undefined]),
    idx: pool([...stories.map((s) => s.index)], [0, 1, 2, 99, -1, NaN, null, undefined, 1.5]),
    layers: pool([...(attrs.layers ?? []).map((l: any) => l.index)], [0, -3, 77, NaN, null, undefined]),
    surfaces: pool([...(attrs.surfaces ?? []).map((s: any) => s.index)], [0, 1000, NaN, null, undefined]),
    bms: pool([...(attrs.buildingMaterials ?? []).map((b: any) => b.index)], [999, NaN, undefined]),
    composites: pool([...(attrs.composites ?? []).map((c: any) => c.index)], [999, undefined]),
    pens: pool([...(attrs.pens?.modelPens ?? []).map((p: any) => p.index)], [9999, NaN, undefined]),
    lines: pool([...(attrs.lineTypes ?? []).map((t: any) => t.index)], [12345, NaN, undefined]),
    classGuids: [...(arch.properties?.values?.keys?.() ?? []), ...(arch.classifications?.elements?.keys?.() ?? []), "x"] as unknown[],
    storeys: Math.max(1, stories.length),
    structures: ["composite", "basic", "profile", null, undefined, "other"] as unknown[],
  };
}
type HelperPools = ReturnType<typeof helperPools>;

function helperShape(): unknown {
  const p = () => ({ x: num(3000), y: num(3000) });
  const k = rnd();
  if (k < 0.4) return { kind: "line", a: p(), b: p() };
  if (k < 0.7) return { kind: "polygon", points: [p(), p(), p()], closed: rnd() < 0.5 };
  if (k < 0.85) return { kind: "arc", center: p(), radius: num(2000), startAngle: 0, sweepAngle: 360 };
  return { kind: pick(["text", "unknown"]), a: p() };
}

function helperDef(): unknown {
  return { kind: pick(["linear-gradient", "radial-gradient", "other"]), name: pick(["  Fade ", "", "Ramp"]) };
}
function helperFill(pens: unknown[]): unknown {
  const u = () => (rnd() * 2 - 1) * (rnd() < 0.1 ? 1e6 : 1);
  return {
    pen: pick(pens),
    backgroundPen: pick([-1, 0, 2, 9999, NaN, ...pens]),
    orientation: pick([0, 1, 2, 3]),
    origin: { x: u(), y: u() },
    matrix: rnd() < 0.2 ? [0, 0, 0, 0] : [u(), u(), u(), u()],
  };
}
function helperRings(): unknown {
  return Array.from({ length: int(3) }, () => Array.from({ length: int(5) }, () => ({ x: num(3000), y: num(3000) })));
}

function helperCall(p: HelperPools): HelperCall {
  switch (int(16)) {
    case 0:
      return { f: "storeyOf", a: [pick(p.guids), pick(p.idx)] };
    case 1:
      // a storey past the list throws in the TypeScript (and hands over), so most picks are storeys that exist
      return { f: "elevation", a: [rnd() < 0.05 ? -1 : int(p.storeys)] };
    case 2:
      return { f: "categoryOf", a: [pick(p.layers)] };
    case 3:
      return { f: "materialOfSurface", a: [pick(p.surfaces)] };
    case 4:
      return { f: "materialOfBuilding", a: [pick(p.bms)] };
    case 5:
      return { f: "paintOf", a: [pick(p.surfaces)] };
    case 6:
      return { f: "componentsOf", a: [pick(p.structures), pick(p.composites)] };
    case 7:
      return { f: "typeOf", a: [pick(p.structures), pick(p.bms), pick(p.composites)] };
    case 8:
      return { f: pick(["penOf", "colorOfPen", "hexOfPen"]), a: [pick(p.pens)] };
    case 9:
      return { f: "lineOf", a: [pick(p.lines)] };
    case 10:
    case 11:
      return { f: "putLined", scale: pick([1, 0.5, 100, 1000]), a: [pick(p.layers), helperShape(), pick([{ penFore: 3, lineWeight: 20 }, {}, { fillPattern: 5, penFore: 1 }]), pick(p.lines)] };
    case 12:
      return { f: "gradientOf", a: [helperDef(), helperFill(p.pens), helperRings()] };
    case 13:
      return { f: "classified", a: [pick(p.classGuids)] };
    case 14:
      return { f: "skip", a: rnd() < 0.5 ? [pick(["walls with no outline", "slabs with no outline"])] : [pick(["walls of no thickness", "x"]), pick([2, 0, NaN, -1])] };
    default:
      return { f: "approx", a: [pick(["symbol line types: symbols drawn beside each line, one per period from its start", "made up note"])] };
  }
}

/** The attributes with symbol, dashed and solid line types added (the symbol ones with runs, or none, and awkward periods). */
function withLineTypes(attrs: any): any {
  const b = structuredClone(attrs);
  const items: any[] = [
    { kind: "circle", centre: { x: 0, y: 0 }, radius: 40 },
    { kind: "segment", from: { x: -50, y: 0 }, to: { x: 50, y: 0 } },
    { kind: "arc", centre: { x: 0, y: 0 }, radius: 30, from: 0, to: pick([Math.PI, 2, NaN]) },
  ];
  if (rnd() < 0.5) items.unshift({ kind: "run", start: 0, length: 200 });
  b.lineTypes = [
    ...(b.lineTypes ?? []),
    { index: 900, name: "sym", kind: "symbol", scaled: rnd() < 0.3, defineScale: 1, period: pick([300, 500, NaN, 0, -5, 1200]), height: 0, segments: [], symbol: { items, unread: pick([0, 0, 1]) } },
    { index: 901, name: "dash", kind: "dashed", scaled: false, defineScale: 1, period: 600, height: 0, segments: [{ start: 0, length: 300 }, { start: 400, length: 0 }], symbol: null },
    { index: 902, name: "plain", kind: "solid", scaled: false, defineScale: 1, period: 0, height: 0, segments: [], symbol: null },
  ];
  return b;
}

/** A helper call on the TypeScript closures, its answer as the module gives it. */
function runHelperTs(ts: ReturnType<typeof archicadSetup>, c: HelperCall): unknown {
  const a = c.a as any[];
  const t = ts as any;
  switch (c.f) {
    case "putLined": {
      const out: unknown[] = [];
      const sink = { scale: c.scale as number, put: (category: unknown, shape: unknown, attrs: unknown, gradient: unknown, line: unknown, symbol: unknown) => void out.push({ category, shape, attrs, gradient, line, symbol }) };
      t.putLined(sink, a[0], a[1], a[2], a[3]);
      return out;
    }
    case "skip":
      return t.skip(a[0], a[1]);
    case "approx":
      return t.approx(a[0]);
    case "storeyOf":
      return t.storeyOf(a[0], a[1]);
    case "classified":
      return t.classified(a[0]);
    case "gradientOf":
      return t.gradientOf(a[0], a[1], a[2]);
    case "componentsOf":
      return t.componentsOf(a[0], a[1]);
    case "typeOf":
      return t.typeOf(a[0], a[1], a[2]);
    default:
      return t[c.f](...a);
  }
}

const helperBases: { attributes: any; classifications: any; properties: any }[] = [];
for (const r of reads) helperBases.push({ attributes: r.arch.attributes, classifications: r.arch.classifications, properties: r.arch.properties });
helperBases.push({ attributes: { stories: [], layers: [], layerCombinations: [], surfaces: [], buildingMaterials: [], composites: [], modules: [], lineTypes: [], pens: { modelPens: [] } }, classifications: undefined, properties: undefined });

for (let c = 0; c < HELPER_CASES; c++) {
  const base = pick(helperBases);
  const attrs = withLineTypes(rnd() < 0.5 ? base.attributes : madeUpAttributes(base.attributes));
  const arch = { attributes: attrs, classifications: base.classifications, properties: base.properties } as unknown as ArchicadRead;
  let ts: ReturnType<typeof archicadSetup>;
  try {
    ts = archicadSetup(arch, SETUP_PALETTE);
  } catch {
    continue;
  }
  const pools = helperPools(attrs, arch);
  const calls = Array.from({ length: HELPER_CALLS }, () => helperCall(pools));
  // the symbol shapes only reach the lay-out when a line type has symbols: count those calls for the summary
  helperStats.symbolShapes += calls.filter((x) => x.f === "putLined").length;
  helperStats.cases++;
  helperStats.calls += calls.length;
  const input = { attributes: attrs, penColours: (attrs.pens?.modelPens ?? []).map((p: any) => SETUP_PALETTE(p.color)), penIndexes: [], classifications: base.classifications, properties: base.properties, calls };
  let threw = false;
  const want: unknown[] = [];
  for (const call of calls) {
    try {
      want.push(runHelperTs(ts, call));
    } catch {
      threw = true;
      threwOn[call.f] = (threwOn[call.f] ?? 0) + 1;
      break;
    }
  }
  const rs = wasm.call(433, input) as unknown[] | typeof NO_WASM;
  if (rs === NO_WASM) {
    helperStats.handed++;
    if (threw) helperStats.bothThrow++;
    continue;
  }
  if (threw) {
    const d = `case ${c}: the TypeScript throws and the module gave an answer`;
    if (!helperFirst) helperFirst = d;
    continue;
  }
  const got = rs as any[];
  const st = got[got.length - 1];
  // what the scripts reach, so the agreement is not only over empty answers
  want.forEach((w: any, i) => {
    const f = calls[i].f;
    if (f === "gradientOf" && w !== undefined) helperStats.gradients = (helperStats.gradients ?? 0) + 1;
    if (f === "putLined" && w.length > 0) helperStats.pieces = (helperStats.pieces ?? 0) + w.length;
    if (f === "classified" && Object.keys(w).length > 0) helperStats.classified = (helperStats.classified ?? 0) + 1;
    if (f === "componentsOf" && w !== undefined) helperStats.components = (helperStats.components ?? 0) + 1;
  });
  if ([...st.approximated].length > 0) helperStats.approximatedCases = (helperStats.approximatedCases ?? 0) + 1;
  const parts: [string, unknown, unknown][] = [
    ...want.map((w, i): [string, unknown, unknown] => [`call ${i} ${calls[i].f}`, got[i], w]),
    ["categories", st.categories, ts.categories],
    ["skipped", st.skipped, ts.skipped],
    ["approximated", [...st.approximated], [...ts.approximated]],
    ["lineCounts", st.lineCounts, ts.lineCounts],
    ["symbolBudget", st.symbolBudget, { left: ts.symbolBudget.left }],
  ];
  for (const [name, g, w] of parts) {
    const d = differ(g, w);
    if (d) {
      if (!helperFirst) helperFirst = `case ${c} ${name}: ${d}`;
      break;
    }
  }
}

check(helperFirst === "", `setup helpers: ${helperStats.cases} scripts of ${HELPER_CALLS} calls (${helperStats.symbolShapes} putLined calls making ${helperStats.pieces ?? 0} pieces, ${helperStats.gradients ?? 0} gradients, ${helperStats.classified ?? 0} classified elements, ${helperStats.components ?? 0} component lists, ${helperStats.approximatedCases ?? 0} scripts with notes), ${helperStats.handed} handed to the TypeScript (${helperStats.bothThrow} where it throws too: ${JSON.stringify(threwOn)})${helperFirst ?` first difference ${helperFirst}` : ""}`);
check(helperStats.cases > 0 && helperStats.handed < helperStats.cases / 4, `the module takes most setup scripts (${helperStats.handed} of ${helperStats.cases} handed over)`);

// ---- the walls stage (operation 461, building_walls.rs's walls_stage; archicadWalls in building.ts) ----
// The six public projects' walls as they are, and made-up walls cut from them: zero length, NaN and huge coordinates,
// slanted and curved walls, polygonal walls, profile walls with parts, composites and their skins, walls on floors and
// stories the file does not list, overridden surfaces, zero thicknesses, two-thickness faces, and tops linked to floors.
// The answers: the straight walls, the bodies, the hosts (without their along closures), the module copies and the setup
// state the stage leaves. A stage the TypeScript throws on must hand over.

const WALLS_CASES = Number(process.env.WALLS_CASES ?? 80);
const wallsStats: Record<string, number> = { compared: 0, handed: 0, both: 0, straight: 0, objects: 0, hosts: 0, moduleCopies: 0 };
const wallsThrew: Record<string, number> = {};
let wallsFirst = "";

function stripAlong(h: any): any {
  const { along: _along, ...rest } = h;
  return rest;
}

/** A square of metres, as a construction polygon's contour (corners at x0, y0 with side s). */
function squareContour(x0: number, y0: number, s: number): { x: number; y: number }[] {
  return [
    { x: x0, y: y0 },
    { x: x0 + s, y: y0 },
    { x: x0 + s, y: y0 + s },
    { x: x0, y: y0 + s },
  ];
}

/** A variant of one construction wall, with the awkward cases mixed in (each change on its own chance). */
function wallVariant(base: any, attrs: any): any {
  const x = structuredClone(base);
  const p = (q: number): boolean => rnd() < q;
  // the floors: the project's stories, a hotlinked module's own stories (their copies are not drawn), and a floor not listed
  const moduleGuids: unknown[] = (attrs.modules ?? []).flatMap((m: any) => (m.stories ?? []).map((s: any) => s.guid));
  const storyIds: unknown[] = [...(attrs.stories ?? []).map((s: any) => s.guid), ...moduleGuids, "module-floor", "missing-floor", null];
  const surfaceIdx: unknown[] = [...(attrs.surfaces ?? []).map((s: any) => s.index), 999, undefined];
  const bmIdx: unknown[] = [...(attrs.buildingMaterials ?? []).map((b: any) => b.index), 999, undefined];
  const compIdx: unknown[] = [...(attrs.composites ?? []).map((c: any) => c.index), 999, undefined];
  if (p(0.08)) x.end = { ...x.begin };
  if (p(0.04)) x.begin = { x: NaN, y: num(3000) };
  if (p(0.04)) {
    x.begin = { x: 1e12, y: -1e12 };
    x.end = { x: 1e12 + 4, y: -1e12 + 1 };
  }
  if (p(0.12)) {
    x.profileType = pick([0, 1, 2]);
    x.slantAlpha = pick([Math.PI / 2, 1.9, 1.5, NaN]);
    x.slantBeta = pick([Math.PI / 2, 1.2, NaN]);
  }
  if (p(0.1)) x.arcAngle = pick([0, 0.5, -1.2, NaN, Math.PI]);
  if (p(0.08)) x.polygon = { contours: [squareContour(0, 0, 4)], arcs: rnd() < 0.5 ? [] : [{ contour: 0, edge: 1, angle: 0.4 }] };
  if (p(0.05)) x.footprint = { contours: [squareContour(0, 0, 3), squareContour(1, 1, 0.5)], arcs: [] };
  if (p(0.08)) x.structure = pick(["basic", "composite", "profile", "other", null]);
  if (p(0.1)) x.faces = { ...x.faces, insideBegin: x.faces.outside + pick([0, 0.2, -0.2, NaN]), insideEnd: x.faces.outside + pick([0.2, 0.2, NaN]) };
  if (p(0.05)) {
    x.thickness = 0;
    x.endThickness = 0;
  }
  if (p(0.05)) x.height = pick([0, -1, NaN, 3]);
  if (p(0.05)) x.topFloor = pick([null, "missing-floor", ...(attrs.stories ?? []).map((s: any) => s.guid)]);
  if (p(0.06)) x.floor = pick(storyIds);
  if (p(0.06)) x.story = pick([99, null, undefined, 0]);
  if (p(0.08) && Array.isArray(x.surfaces)) x.surfaces = x.surfaces.map((s: any) => ({ ...s, overridden: rnd() < 0.5, index: pick(surfaceIdx) }));
  if (p(0.06)) x.profileParts = [{ contours: [{ points: squareContour(0, 0, 0.2), arcs: [] }], buildingMaterial: pick(bmIdx) }];
  if (p(0.04)) x.profileParts = [];
  if (p(0.05)) x.flipped = true;
  if (p(0.05)) x.composite = pick(compIdx);
  if (p(0.05)) x.buildingMaterial = pick(bmIdx);
  return x;
}

function checkWalls(label: string, attrs: any, walls: readonly any[], classes: unknown, props: unknown): void {
  const arch = { attributes: attrs, classifications: classes, properties: props } as unknown as ArchicadRead;
  let setup: ReturnType<typeof archicadSetup>;
  try {
    setup = archicadSetup(arch, SETUP_PALETTE);
  } catch {
    return;
  }
  const penColours = (attrs.pens?.modelPens ?? []).map((p: any) => SETUP_PALETTE(p.color));
  const input = { attributes: attrs, penColours, penIndexes: [], classifications: classes, properties: props, walls };
  const objects: BuildingObject[] = [];
  let stage!: ReturnType<typeof archicadWalls>;
  try {
    stage = archicadWalls({ ...arch, construction: { walls } } as unknown as ArchicadRead, setup, objects);
  } catch (e) {
    const name = (e as Error).constructor.name;
    wallsThrew[name] = (wallsThrew[name] ?? 0) + 1;
    const rs = wasm.call(461, input);
    if (rs === NO_WASM) wallsStats.both++;
    else if (!wallsFirst) wallsFirst = `${label}: the TypeScript throws (${(e as Error).message}) and the module gave an answer`;
    return;
  }
  wallsStats.compared++;
  const rs = wasm.call(461, input) as any;
  if (rs === NO_WASM) {
    wallsStats.handed++;
    return;
  }
  wallsStats.straight += stage.walls.length;
  wallsStats.objects += objects.length;
  wallsStats.hosts += stage.hosts.size;
  wallsStats.moduleCopies += stage.moduleCopyWalls.size;
  const parts: [string, unknown, unknown][] = [
    ["walls", rs.walls, stage.walls],
    ["objects", rs.objects, objects],
    ["hosts", [...rs.hosts], [...stage.hosts].map(([g, h]) => [g, stripAlong(h)])],
    ["moduleCopyWalls", rs.moduleCopyWalls, [...stage.moduleCopyWalls]],
    ["categories", rs.state.categories, setup.categories],
    ["skipped", rs.state.skipped, setup.skipped],
    ["approximated", [...rs.state.approximated], [...setup.approximated]],
    ["lineCounts", rs.state.lineCounts, setup.lineCounts],
    ["symbolBudget", rs.state.symbolBudget, { left: setup.symbolBudget.left }],
  ];
  for (const [name, got, want] of parts) {
    const d = differ(got, want);
    if (d) {
      if (!wallsFirst) wallsFirst = `${label} ${name}: ${d}`;
      return;
    }
  }
}

for (const r of reads) checkWalls(`project ${r.name}`, r.arch.attributes, r.arch.construction.walls, r.arch.classifications, r.arch.properties);
const wallBases = reads.filter((r) => r.arch.construction.walls.length > 0);
for (let c = 0; c < WALLS_CASES && wallBases.length; c++) {
  const base = pick(wallBases);
  let attrs: any = rnd() < 0.7 ? base.arch.attributes : madeUpAttributes(base.arch.attributes);
  // a hotlinked module's story, so some walls on it are the module's own copies
  if (rnd() < 0.4) attrs = { ...attrs, modules: [{ stories: [{ guid: "module-floor", index: 5, level: 2, name: "M", height: 3, showOnSections: true }] }] };
  const count = 1 + int(6);
  const walls = Array.from({ length: count }, () => wallVariant(pick(base.arch.construction.walls), attrs));
  checkWalls(`made-up ${c}`, attrs, walls, base.arch.classifications, base.arch.properties);
}
check(wallsFirst === "", `archicadWalls: ${reads.length} public projects and ${WALLS_CASES} made-up wall sets agree (${wallsStats.compared} compared; ${wallsStats.straight} straight walls, ${wallsStats.objects} bodies, ${wallsStats.hosts} hosts, ${wallsStats.moduleCopies} module copies; ${wallsStats.handed} handed over, ${wallsStats.both} where the TypeScript throws too: ${JSON.stringify(wallsThrew)})${wallsFirst ? ` first difference ${wallsFirst}` : ""}`);
check(wallsStats.compared > 0 && wallsStats.handed < wallsStats.compared / 4, `the module takes most wall stages (${wallsStats.handed} of ${wallsStats.compared} handed over)`);

process.exit(failures ? 1 : 0);
