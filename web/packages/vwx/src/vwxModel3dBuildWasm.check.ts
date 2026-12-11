// Checks vwx.wasm's model3d build pieces (rust/src/model3d_build.rs, ops 947 to 955) against model3d.ts, to the bit. Run
// from web/:
//   npx tsx packages/vwx/src/vwxModel3dBuildWasm.check.ts </dev/null
// Sections: (1) made-up numbers: minusOf, dotOf, crossOf, lowerCornerOf, upperCornerOf, opacityOf, creases on seeded
// meshes (shared and open edges, flat and turning ones), forRepeat on meshes over the budget (uvs or not, texture parts,
// clamps, raw), and the cache of forRepeat: a second mesh from the same owner and first corner is its own simpler mesh
// (the old TypeScript gave the first one's); (2) every public sample (VWX_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively): placementsOf of the drawing held in the module against the
// Model's, and on every object of every layer, its faces' corners and forRepeat at four repeats; (3) made-up records:
// a sample's records with their types rewritten to symbol instances and definitions, written back as a container, the
// placements of each against the TypeScript (a TypeScript RangeError must come back with the same message). A difference
// or a trap fails; a hand-off (HandedToTypeScript) is counted. Ends with timings: placementsOf on the largest sample, and
// forRepeat and creases on a 300,000-triangle mesh, the TypeScript against the module (warm).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { readContainer, writeContainer } from "./container.ts";
import {
  buildModel3d,
  creases,
  crossOf,
  currentTurnSteps,
  dotOf,
  emitOne,
  fillColour,
  forRepeat,
  lowerCornerOf,
  mappingBox,
  minusOf,
  objectTriangles,
  opacityOf,
  placementsOf,
  upperCornerOf,
  walkObject3d,
  walkResources,
} from "./model3d.ts";
import { csgLimit } from "./csg.ts";
import type { Model } from "./model.ts";
import { Rec, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";

const OPEN = 700;
const CLOSE = 701;
const PLACEMENTS = 955;
const DOC_INDEX = 956;
const ATTRS_OF = 957;
const COLOR_OF = 958;
const PLUGIN_NAME = 959;
const DLVP_SHOWS = 960;
const WALK_RESOURCES = 961;

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const t0 = performance.now();
let failures = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 20) shown.push(`${what}: ${detail}`);
};

/** A call's outcome: its value, the error's message, or "handed" when the module gave the call to the TypeScript. */
type Outcome = { value: unknown } | { error: string } | { handed: true };
function outcome(op: number, input: unknown[]): Outcome {
  try {
    return { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return { handed: true };
    }
    return { error: (e as Error).message };
  }
}

/** The TypeScript's outcome of a call: its value or its error's message. */
function tsOutcome(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Compares a module outcome with the TypeScript's: values to the bit, errors by message. */
function compare(what: string, got: Outcome, ts: Outcome): void {
  if ("handed" in got) return;
  compared++;
  if ("error" in got || "error" in ts) {
    if (!("error" in got) || !("error" in ts) || got.error !== ts.error) {
      fail(what, `error ${"error" in got ? got.error : "none"} against ${"error" in ts ? ts.error : "a value"}`);
    }
    return;
  }
  const d = differ(got.value, (ts as { value: unknown }).value, what);
  if (d) fail(what, d);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(9);

// ---- (1) made-up numbers --------------------------------------------------------------------------------------------

const SPECIAL = [0, -0, 1, -1, 0.5, 1e300, -1e-300, NaN, Infinity, -Infinity];
const pick = (): number => (rand() < 0.1 ? SPECIAL[Math.floor(rand() * SPECIAL.length)] : (rand() - 0.5) * 2000);

for (let k = 0; k < 400; k++) {
  const p: [number, number, number] = [pick(), pick(), pick()];
  const q: [number, number, number] = [pick(), pick(), pick()];
  compare("minusOf", outcome(947, [p, q]), tsOutcome(() => minusOf(p, q)));
  compare("dotOf", outcome(948, [p, q]), tsOutcome(() => dotOf(p, q)));
  compare("crossOf", outcome(949, [p, q]), tsOutcome(() => crossOf(p, q)));
}

for (let k = 0; k < 200; k++) {
  const n = Math.floor(rand() * 40) * 9;
  const tris = new Float64Array(n);
  for (let i = 0; i < n; i++) tris[i] = rand() < 0.05 ? SPECIAL[Math.floor(rand() * SPECIAL.length)] : (rand() - 0.5) * 100;
  compare("lowerCornerOf", outcome(950, [tris]), tsOutcome(() => lowerCornerOf(tris)));
  compare("upperCornerOf", outcome(951, [tris]), tsOutcome(() => upperCornerOf(tris)));
}

for (let k = 0; k < 300; k++) {
  const fill = rand() < 0.2 ? null : [0, 50, 100, 150, -20, NaN, 33.3][Math.floor(rand() * 7)] ?? 1;
  const shade = rand() < 0.4 ? undefined : [0, 0.5, 1, 2, NaN][Math.floor(rand() * 5)];
  const attrs = fill === null ? null : { fillOpacity: fill };
  const shadeObj = shade === undefined ? undefined : { opacity: shade };
  compare("opacityOf", outcome(952, [fill, shade]), tsOutcome(() => opacityOf(attrs as never, shadeObj as never)));
}

/** A mesh of `n` triangles on a jittered grid of points, some turning, some open, some flat; points shared between them. */
function gridMesh(n: number, turn: number): { points: number[]; triangles: number[] } {
  const side = Math.ceil(Math.sqrt(n)) + 1;
  const points: number[] = [];
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) points.push(i * 10, j * 10, rand() < turn ? (rand() - 0.5) * 8 : 0);
  const triangles: number[] = [];
  for (let t = 0; t < n; t++) {
    const cell = t >> 1;
    const i = cell % (side - 1);
    const j = Math.floor(cell / (side - 1)) % (side - 1);
    const a = j * side + i;
    const b = a + 1;
    const c = a + side;
    const d = c + 1;
    if (t % 2 === 0) triangles.push(a, b, c);
    else triangles.push(b, d, c);
  }
  return { points, triangles };
}

for (const n of [1, 2, 5, 40, 120, 400]) {
  for (const turn of [0, 0.5, 1]) {
    const m = gridMesh(n, turn);
    compare("creases", outcome(953, [m.points, m.triangles]), tsOutcome(() => creases(m.points, m.triangles)));
  }
}

/** A BodyGeometry as the TypeScript and the module both take it: the same keys in the same order. */
function geoOf(triangles: Float64Array, options: { uvs?: boolean; texture?: number; texturePart?: number; clamp?: boolean; edges?: boolean }): never {
  const g: Record<string, unknown> = { triangles, edges: options.edges ? Float64Array.from(triangles.slice(0, 18)) : new Float64Array(0) };
  if (options.texture !== undefined) g.texture = options.texture;
  if (options.texturePart !== undefined) g.texturePart = options.texturePart;
  if (options.clamp) g.textureClamp = { u: true, v: false };
  if (options.uvs) g.uvs = Float64Array.from({ length: (triangles.length / 3) * 2 }, (_, i) => (i * 0.37) % 1);
  return g as never;
}

const meshOf = (m: { points: number[]; triangles: number[] }): Float64Array => {
  const t = new Float64Array(m.triangles.length * 3);
  m.triangles.forEach((v, i) => t.set(m.points.slice(3 * v, 3 * v + 3), 3 * i));
  return t;
};

const REPEATS = [1, 2, 50, 600, 5000, 100000];
for (const n of [30, 1500, 3000]) {
  const tris = meshOf(gridMesh(n, 0.5));
  for (const repeat of REPEATS) {
    for (const options of [{}, { uvs: true }, { texture: 4 }, { texturePart: 2, clamp: true }, { edges: true, texturePart: 1 }, { uvs: true, texture: 0, clamp: true }]) {
      const owner = new Rec(new Uint8Array(0x80), 0);
      const g = geoOf(tris, options);
      const raw = false;
      compare(`forRepeat ${n} x${repeat} ${JSON.stringify(options)}`, outcome(954, [g, repeat, raw]), tsOutcome(() => forRepeat({ repeat, raw: undefined } as never, g, owner)));
    }
  }
}

// the cache of forRepeat: two meshes of the same size, first corner and texture, from one owner, each its own simpler mesh
{
  const owner = new Rec(new Uint8Array(0x80), 0);
  const a = meshOf(gridMesh(1500, 0));
  const b = a.slice();
  for (let i = 9; i < b.length; i++) b[i] = (b[i] + 3.25) % 800;
  const ctx = { repeat: 5000, raw: undefined } as never;
  const first = forRepeat(ctx, geoOf(a, {}), owner);
  const second = forRepeat(ctx, geoOf(b, {}), owner);
  const fresh = forRepeat({ repeat: 5000, raw: undefined } as never, geoOf(b, {}), new Rec(new Uint8Array(0x80), 0));
  const d = differ(second.triangles, fresh.triangles, "cache: second mesh against a fresh computation");
  if (d) fail("forRepeat cache", d);
  if (differ(first.triangles, second.triangles, "cache")) compared++;
}

/** The Model's reads the walk needs (layers, names, classes, symbols, the colour table, attrsOf, color), against the module's. */
function compareModelReads(path: string, doc: Model, id: number): void {
  const at = new Map<Rec, number>(doc.recs.map((r, i) => [r, i]));
  const hidden = doc as unknown as { palette: string[]; colorTable: string[]; colorNames: string[] };
  const index = (r: Rec): number => at.get(r)!;
  compare(`docIndex ${path}`, outcome(DOC_INDEX, [id]), tsOutcome(() => ({
    roots: doc.roots.map(index),
    layerRecs: doc.layerRecs.map(index),
    names: [...doc.names].map(([k, v]) => [k, v]),
    classRecs: [...doc.classRecs].map(([k, r]) => [k, index(r)]),
    symbols: [...doc.symbols].map(([k, r]) => [k, index(r)]),
    palette: hidden.palette,
    colorTable: hidden.colorTable,
    colorNames: hidden.colorNames,
  })));
  compare(`attrsOf ${path}`, outcome(ATTRS_OF, [id]), tsOutcome(() => doc.recs.map((r) => doc.attrsOf(r))));
  compare(`pluginName ${path}`, outcome(PLUGIN_NAME, [id]), tsOutcome(() => doc.recs.map((r) => doc.pluginName(r))));
  // walkResources' maps (model_resources.rs, op 961), from the Model's resources() as walkResources reads them, by name index
  {
    const fillsMap = new Map<number, unknown[]>();
    const texturesMap = new Map<number, unknown[]>();
    const shadesMap = new Map<number, unknown[]>();
    for (const r of doc.resources()) {
      if (r.hatch || r.gradient) fillsMap.set(r.index, [r.index, r.hatch?.background ?? null, r.gradient ? r.gradient.map((g) => g.color) : null]);
      if (r.kind !== "texture") continue;
      if (r.image) texturesMap.set(r.index, [r.index, r.imageSize, r.imagePixels ? [r.imagePixels.width, r.imagePixels.height] : null, r.mask !== undefined]);
      const s = r.shaders;
      const color = s?.color?.kind === "Plain" && !r.image && s.color.rgb ? s.color.rgb : undefined;
      const t = s?.transparency;
      const opacity = t?.kind === "Plain" && typeof t.percent === "number" ? t.percent / 100 : undefined;
      if (color !== undefined || opacity !== undefined) shadesMap.set(r.index, [r.index, color ?? null, opacity ?? null]);
    }
    const byKey = (xs: unknown[][]) => [...xs].sort((a, b) => (a[0] as number) - (b[0] as number));
    const got = outcome(WALK_RESOURCES, [id]);
    if ("value" in got) {
      const v = got.value as { fills: unknown[][]; textures: unknown[][]; shades: unknown[][] };
      got.value = { fills: byKey(v.fills), textures: byKey(v.textures), shades: byKey(v.shades) };
    }
    compare(`walkResources ${path}`, got, tsOutcome(() => ({ fills: byKey([...fillsMap.values()]), textures: byKey([...texturesMap.values()]), shades: byKey([...shadesMap.values()]) })));
  }
  compare(`dlvpShows ${path}`, outcome(DLVP_SHOWS, [id]), tsOutcome(() =>
    doc.recs.map((r) => {
      const s = doc.dlvpShows(r);
      return s && { layers: s.layers.map((l) => ({ rec: index(l.rec), visibility: l.visibility })), classes: [...s.classes].map(([k, v]) => [k, v]) };
    }),
  ));
  const colours = [0, 1, 7, 255, 256, 257, 258, 300, 4000, 65535, ...Array.from({ length: 40 }, () => Math.floor(rand() * 70000))];
  compare(`colorOf ${path}`, outcome(COLOR_OF, [id, colours]), tsOutcome(() => colours.map((k) => doc.color(k))));
}

// ---- (2) the public samples ------------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

/** The TypeScript's placements as [definition record index, count] pairs, in the Map's order. */
function tsPlacements(doc: Model): number[][] {
  const index = new Map<Rec, number>(doc.recs.map((r, i) => [r, i]));
  return [...placementsOf(doc)].map(([def, n]) => [index.get(def)!, n]);
}

const dir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const files = walk(dir).map((p) => ({ path: p, bytes: readFileSync(p), size: statSync(p).size }));
files.sort((a, b) => a.size - b.size);
let objects = 0;
let walkRefused = 0;
let opened = 0;
let refused = 0;
let heldId = 500;
for (const f of files) {
  let doc: Model;
  try {
    doc = openVwx(f.bytes, f.path).doc as Model;
  } catch {
    refused++;
    continue;
  }
  opened++;
  const id = heldId++;
  const o = outcome(OPEN, [f.bytes, id]);
  if (!("value" in o)) {
    fail(`open ${f.path}`, JSON.stringify(o));
    continue;
  }
  compare(`placementsOf ${f.path}`, outcome(PLACEMENTS, [id]), tsOutcome(() => tsPlacements(doc)));
  // the Model's reads the 3D walk needs, on the held drawing (model_doc.rs, ops 956 to 958), each against the Model's
  compareModelReads(f.path, doc, id);
  for (const layer of doc.layerRecs) {
    for (const c of layer.children) {
      objects++;
      // an object the TypeScript's walk throws on (a sweep's profile that does not read) has no faces to compare
      let runs: ReturnType<typeof objectTriangles>;
      try {
        runs = objectTriangles(doc, c);
      } catch {
        walkRefused++;
        continue;
      }
      for (const run of runs) {
        const tris = run.triangles;
        compare(`lowerCornerOf ${f.path}`, outcome(950, [tris]), tsOutcome(() => lowerCornerOf(tris)));
        compare(`upperCornerOf ${f.path}`, outcome(951, [tris]), tsOutcome(() => upperCornerOf(tris)));
        for (const repeat of [1, 3, 500, 100000]) {
          const g = geoOf(tris, {});
          compare(`forRepeat ${f.path} x${repeat}`, outcome(954, [g, repeat, false]), tsOutcome(() => forRepeat({ repeat, raw: undefined } as never, g, c)));
        }
      }
    }
  }
  const closed = outcome(CLOSE, [id]);
  if (!("value" in closed) && !("handed" in closed)) fail(`close ${f.path}`, JSON.stringify(closed));
}
console.log(`samples: ${opened} opened, ${refused} refused by the TypeScript, ${objects} top-level objects, ${walkRefused} whose walk the TypeScript refuses`);

// ---- (3) made-up records: the types of a sample's records rewritten, written back as a container ----------------------

let variants = 0;
for (const f of files.filter((x) => x.size < 2_000_000).slice(0, 12)) {
  const c = readContainer(f.bytes);
  if (!("raw" in c)) continue;
  const recs = splitRecords(c.raw);
  for (let k = 0; k < 6; k++) {
    const parts = recs.map((r) => {
      const d = r.data.slice();
      if (rand() < 0.3) d[0x19] = rand() < 0.5 ? 15 : 16;
      if (rand() < 0.1) d[0x8e] = Math.floor(rand() * 12);
      if (rand() < 0.05) d[0x8f] = Math.floor(rand() * 3);
      return d;
    });
    const raw = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      raw.set(p, at);
      at += p.length;
    }
    const bytes = writeContainer(c.header, raw);
    let doc: Model;
    try {
      doc = openVwx(bytes, f.path).doc as Model;
    } catch {
      continue;
    }
    const id = heldId++;
    const o = outcome(OPEN, [bytes, id]);
    if (!("value" in o)) {
      if (!("error" in o)) continue;
      fail(`open made-up ${k} of ${f.path}`, o.error);
      continue;
    }
    variants++;
    compare(`placementsOf made-up ${k} of ${f.path}`, outcome(PLACEMENTS, [id]), tsOutcome(() => tsPlacements(doc)));
    outcome(CLOSE, [id]);
  }
}
console.log(`made-up: ${variants} files with placements compared`);

// ---- (4) the walk and the build of a held drawing (model3d_walk.rs: ops 940, 962 to 966) ----------------------------------
// Probes on every top-level object of every sample: fillColour of every record, mappingBox, objectTriangles, the walk of the
// object (walkObject3d) and emit of each of its runs under two matrices (one mirrored); then buildModel3d whole (op 940) on
// every sample, and on made-up drawings (types rewritten, bytes changed or cut). Errors come back by message.

const BUILD = 940;
const FILL_COLOUR = 962;
const MAPPING_BOX = 963;
const OBJECT_TRIANGLES = 964;
const WALK_OBJECT = 965;
const EMIT_ONE = 966;
const MATRICES = [
  [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
  [-1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 2, 0],
];

{
  let probes = 0;
  let built = 0;
  let builtRefused = 0;
  for (const f of files) {
    let doc: Model;
    try {
      doc = openVwx(f.bytes, f.path).doc as Model;
    } catch {
      continue;
    }
    const id = heldId++;
    if (!("value" in outcome(OPEN, [f.bytes, id]))) {
      fail(`open ${f.path}`, "the module did not hold the drawing");
      continue;
    }
    const at = new Map<Rec, number>(doc.recs.map((r, i) => [r, i]));
    const index = (r: Rec): number => at.get(r)!;
    const limit = csgLimit();
    const steps = currentTurnSteps();
    // fillColour of every record, with the resources fillColour reads (walkResources' fills)
    {
      const ctx = { doc, ...walkResources(doc) } as never;
      compare(`fillColour ${f.path}`, outcome(FILL_COLOUR, [id]), tsOutcome(() => doc.recs.map((r) => fillColour(ctx, doc.attrsOf(r)))));
      probes++;
    }
    for (const layer of doc.layerRecs) {
      for (const c of layer.children) {
        probes++;
        compare(`mappingBox ${f.path}`, outcome(MAPPING_BOX, [id, index(c), limit, steps]), tsOutcome(() => mappingBox(doc, c)));
        const ts = tsOutcome(() => objectTriangles(doc, c));
        const runsTs = "value" in ts ? (ts.value as { owner: Rec; triangles: Float64Array }[]) : [];
        compare(`objectTriangles ${f.path}`, outcome(OBJECT_TRIANGLES, [id, index(c), limit, steps]), tsOutcome(() => objectTriangles(doc, c).map((o) => ({ owner: index(o.owner), triangles: o.triangles }))));
        compare(`walkObject ${f.path}`, outcome(WALK_OBJECT, [id, index(layer), index(c), limit, steps]), tsOutcome(() => walkObject3d(doc, layer, c)));
        for (const run of runsTs) {
          for (const m of MATRICES) {
            const g = { triangles: run.triangles, edges: new Float64Array(0) };
            compare(`emitOne ${f.path}`, outcome(EMIT_ONE, [id, index(run.owner), g, m]), tsOutcome(() => emitOne(doc, run.owner, g as never, Float64Array.from(m))));
          }
        }
      }
    }
    // buildModel3d whole: the module against the TypeScript, the module's copy out included
    const got = outcome(BUILD, [id, limit, steps]);
    if ("handed" in got) builtRefused++;
    compare(`buildModel3d ${f.path}`, got, tsOutcome(() => buildModel3d(doc)));
    if ("value" in got) built++;
    outcome(CLOSE, [id]);
  }
  console.log(`walk probes: ${probes} records and objects, buildModel3d compared on ${built} samples (${builtRefused} handed to the TypeScript)`);
}

// made-up drawings: the same record types rewritten as in section (3), and bytes changed or cut
{
  let madeUp = 0;
  let madeUpHanded = 0;
  for (const f of files.filter((x) => x.size < 2_000_000).slice(0, 12)) {
    const c = readContainer(f.bytes);
    if (!("raw" in c)) continue;
    const recs = splitRecords(c.raw);
    for (let k = 0; k < 8; k++) {
      let raw: Uint8Array;
      if (k < 4) {
        const parts = recs.map((r) => {
          const d = r.data.slice();
          if (rand() < 0.3) d[0x19] = rand() < 0.5 ? 15 : 16;
          if (rand() < 0.1) d[0x8e] = Math.floor(rand() * 12);
          if (rand() < 0.1) d[0x19] = [9, 11, 24, 25, 34, 38, 40, 68, 71, 84, 86, 114][Math.floor(rand() * 12)];
          return d;
        });
        raw = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
        let at = 0;
        for (const p of parts) {
          raw.set(p, at);
          at += p.length;
        }
      } else {
        // a changed byte or a cut: the walk meets a record it cannot read, or fewer records than the drawing gives
        const whole = c.raw.slice();
        const hits = 1 + Math.floor(rand() * 6);
        for (let h = 0; h < hits; h++) whole[Math.floor(rand() * whole.length)] = Math.floor(rand() * 256);
        raw = k === 7 ? whole.slice(0, Math.floor(whole.length * (0.6 + rand() * 0.39))) : whole;
      }
      const bytes = writeContainer(c.header, raw);
      let doc: Model;
      try {
        doc = openVwx(bytes, f.path).doc as Model;
      } catch {
        continue;
      }
      const id = heldId++;
      const o = outcome(OPEN, [bytes, id]);
      if (!("value" in o)) {
        if (!("error" in o)) continue;
        fail(`open made-up ${k} of ${f.path}`, o.error);
        continue;
      }
      madeUp++;
      const limit = csgLimit();
      const steps = currentTurnSteps();
      const got = outcome(BUILD, [id, limit, steps]);
      if ("handed" in got) madeUpHanded++;
      compare(`buildModel3d made-up ${k} of ${f.path}`, got, tsOutcome(() => buildModel3d(doc)));
      outcome(CLOSE, [id]);
    }
  }
  console.log(`made-up drawings: ${madeUp} built and compared, ${madeUpHanded} handed to the TypeScript`);
}

// timings: buildModel3d on every sample, the TypeScript against op 940 (warm, the drawing held, copy out included, best of 5)
{
  const best = (f: () => unknown): number => {
    f();
    let b = Infinity;
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      f();
      b = Math.min(b, performance.now() - t);
    }
    return b;
  };
  const rows: string[] = [];
  for (const f of [...files].sort((a, b) => a.size - b.size)) {
    let doc: Model;
    try {
      doc = openVwx(f.bytes, f.path).doc as Model;
    } catch {
      continue;
    }
    const id = heldId++;
    if (!("value" in outcome(OPEN, [f.bytes, id]))) continue;
    const limit = csgLimit();
    const steps = currentTurnSteps();
    let ts: number;
    try {
      ts = best(() => buildModel3d(doc));
    } catch {
      outcome(CLOSE, [id]);
      continue;
    }
    let handedNow = false;
    const mod = best(() => {
      const r = outcome(BUILD, [id, limit, steps]);
      if ("handed" in r) handedNow = true;
    });
    rows.push(`${(f.size / 1e3).toFixed(0).padStart(8)} KB  TypeScript ${ts.toFixed(1).padStart(8)} ms  module ${mod.toFixed(1).padStart(8)} ms${handedNow ? " (handed to the TypeScript)" : ""}  ${f.path.split("/").slice(-2).join("/")}`);
    outcome(CLOSE, [id]);
  }
  console.log("buildModel3d timings (best of 5, warm, drawing held):");
  for (const r of rows) console.log(r);
}

// ---- timings ---------------------------------------------------------------------------------------------------------

const largest = files[files.length - 1];
if (largest) {
  const id = heldId++;
  const o = outcome(OPEN, [largest.bytes, id]);
  if ("value" in o) {
    const doc = openVwx(largest.bytes, largest.path).doc as Model;
    const time = (f: () => unknown): number => {
      f();
      const t = performance.now();
      f();
      return performance.now() - t;
    };
    const ts = time(() => tsPlacements(doc));
    const mod = time(() => wasm.strict(PLACEMENTS, [id]));
    console.log(`placementsOf on ${largest.path} (${(largest.size / 1e6).toFixed(1)} MB): TypeScript ${ts.toFixed(2)} ms, module ${mod.toFixed(2)} ms (warm, drawing held)`);
    outcome(CLOSE, [id]);
  }
}
{
  const m = gridMesh(100000, 0.3);
  const tris = meshOf(m);
  const owner = new Rec(new Uint8Array(0x80), 0);
  const g = geoOf(tris, {});
  const ctx = { repeat: 100, raw: undefined } as never;
  const timeTs = (f: () => unknown): number => {
    f();
    const t = performance.now();
    f();
    return performance.now() - t;
  };
  const ts = timeTs(() => forRepeat(ctx, g, new Rec(new Uint8Array(0x80), 0)));
  const mod = timeTs(() => wasm.strict(954, [g, 100, false]));
  console.log(`forRepeat on ${tris.length / 9} triangles x100: TypeScript ${ts.toFixed(2)} ms, module ${mod.toFixed(2)} ms (warm)`);
  const tsC = timeTs(() => creases(m.points, m.triangles));
  const modC = timeTs(() => wasm.strict(953, [m.points, m.triangles]));
  console.log(`creases of ${m.triangles.length / 3} triangles: TypeScript ${tsC.toFixed(2)} ms, module ${modC.toFixed(2)} ms (warm)`);
  void owner;
}

console.log(`${compared} comparisons, ${handed} handed to the TypeScript, ${variants} made-up files, ${(performance.now() - t0) / 1000 | 0} s`);
for (const s of shown) console.log("FAIL", s);
console.log(failures === 0 ? "ok" : `FAIL: ${failures} differences`);
if (failures) process.exit(1);
