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

import { savedBefore2013 } from "./container.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { readContainer, writeContainer } from "./container.ts";
import {
  buildModel3d,
  keptFromWalk,
  newKeptModel,
  turnStepsGeneration,
  type KeptModel,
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
  xtAnswersOf,
  walkResources,
  model3dRouted,
} from "./model3d.ts";
import { blankDrawing } from "./blank.ts";
import { csgLimit } from "./csg.ts";
import { cancelXt, drainXt, waitingFor, type Box, type XtJob, type XtMesher } from "./parasolid.ts";
import type { Model } from "./model.ts";
import { Rec, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";
import { parasolidGeneration } from "./parasolid.ts";
import type { WalkAnswer } from "./model3d.ts";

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
/** Why the module handed calls to the TypeScript, by the reason it gave, with how many times. */
const handReasons = new Map<string, number>();
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 20) shown.push(`${what}: ${detail}`);
};

/** A call's outcome: its value, the error's message, or "handed" when the module gave the call to the TypeScript. */
type Outcome = { value: unknown } | { error: string } | { handed: true };
function outcome(op: number, input: unknown[]): Outcome {
  try {
    // 941's answer comes decoded (it is sent already encoded, format's `encoded`): the WalkAnswer the build check compares
    const value = wasm.strict(op, input);
    return { value };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      handReasons.set(e.message, (handReasons.get(e.message) ?? 0) + 1);
      return { handed: true };
    }
    return { error: (e as Error).message };
  }
}

/** A build outcome as the walk's result without the queue: the meshes (the queued bodies are compared on their own). */
function meshesOf(o: Outcome): Outcome {
  return "value" in o ? { value: (o.value as { meshes: unknown }).meshes } : o;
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
      if (r.hatch || r.tile || r.gradient) fillsMap.set(r.index, [r.index, r.hatch?.background ?? null, r.gradient ? r.gradient.map((g) => g.color) : null]);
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
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (/\.(vwx|sta)$/i.test(name) && !savedBefore2013(readFileSync(p))) out.push(p);
  }
  return out;
}

/** The TypeScript's placements as [definition record index, count] pairs, in the Map's order. */
function tsPlacements(doc: Model): number[][] {
  const index = new Map<Rec, number>(doc.recs.map((r, i) => [r, i]));
  return [...placementsOf(doc)].map(([def, n]) => [index.get(def)!, n]);
}

let handedSamples = 0;
let walksWithQueue = 0;
let queuedCompared = 0;
let keptCompared = 0;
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
const BUILD_KEPT = 941;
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
    const got = meshesOf(outcome(BUILD, [id, limit, steps]));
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
      const got = meshesOf(outcome(BUILD, [id, limit, steps]));
      if ("handed" in got) madeUpHanded++;
      compare(`buildModel3d made-up ${k} of ${f.path}`, got, tsOutcome(() => buildModel3d(doc)));
      compareKeptBuild(`buildModel3d kept made-up ${k} of ${f.path}`, doc, id);
      outcome(CLOSE, [id]);
    }
  }
  console.log(`made-up drawings: ${madeUp} built and compared, ${madeUpHanded} handed to the TypeScript`);
}

/**
 * A made-up drawing of 20,000 extrudes and sweeps for the timings: the records of the sample with the most of them (of the
 * samples under 20 MB), repeated whole until there are that many. Its ids repeat, which the walk reads the same way in both.
 */
function madeUpExtrudes(): { path: string; bytes: Uint8Array; size: number } | null {
  const TARGET = 20000;
  const isSolid = (d: Uint8Array): boolean => d[0x19] === 24 || d[0x19] === 34;
  let pick: { path: string; header: Uint8Array; recs: Uint8Array[]; n: number } | null = null;
  for (const f of files) {
    if (f.size >= 20_000_000) continue;
    const c = readContainer(f.bytes);
    if (!("raw" in c)) continue;
    const recs = splitRecords(c.raw).map((r) => r.data);
    const n = recs.filter(isSolid).length;
    if (n > 0 && (!pick || n > pick.n)) pick = { path: f.path, header: c.header, recs, n };
  }
  if (!pick) return null;
  const parts: Uint8Array[] = [];
  let made = 0;
  for (let k = 0; k < 64 && made < TARGET; k++) {
    for (const d of pick.recs) {
      parts.push(d);
      if (isSolid(d)) made++;
    }
  }
  const raw = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    raw.set(p, at);
    at += p.length;
  }
  const bytes = writeContainer(pick.header, raw);
  return { path: `made-up 20,000 extrudes and sweeps (of ${pick.path})`, bytes, size: bytes.length };
}


// ---- (5) Parasolid bodies without the hand-off (op 940 takes the answers, returns the queued bodies) -------------------------
// The TypeScript's walk asks xtFaces for each body with a Parasolid section and queues the undecoded ones (queueXt); the
// module takes the same answers and returns the queue calls it would make, which are compared with the jobs the TypeScript
// queued. Then (5b) a stand-in mesher decodes each queued body of a small sample (a cube of its own box, or nothing), the
// answers are faces or null, and the module's build on a fresh held drawing is compared with the TypeScript's second build.

/** The bodies a call queued, as the module reports them: record index, the bytes of the section, box and area. */
function queuedOf(doc: Model, jobs: XtJob[]): unknown[] {
  const index = new Map<Uint8Array, number>(doc.recs.map((r, i) => [r.data, i]));
  return jobs.map((j) => {
    const start = j.xt.byteOffset - j.data.byteOffset;
    return { index: index.get(j.data)!, start, end: start + j.xt.length, box: { min: [...j.box.min], max: [...j.box.max] }, area: j.area };
  });
}


/** One build on both sides: the TypeScript's (queueing its bodies) and the module's (op 940 with the answers). */
function compareWalkBuild(what: string, doc: Model, id: number): void {
  const before = waitingFor(doc).length;
  const ts = tsOutcome(() => buildModel3d(doc));
  const jobs = waitingFor(doc).slice(before);
  const got = outcome(BUILD, [id, csgLimit(), currentTurnSteps(), xtAnswersOf(doc)]);
  if ("handed" in got) {
    handedSamples++;
  } else if ("error" in got || "error" in ts) {
    compare(what, got, ts);
  } else {
    const m = got.value as { meshes: unknown; queued: unknown[] };
    compare(`${what} meshes`, { value: m.meshes }, { value: (ts as { value: unknown }).value });
    const want = queuedOf(doc, jobs);
    if (want.length) walksWithQueue++;
    queuedCompared += want.length;
    compare(`${what} queued`, { value: m.queued }, { value: want });
  }
  cancelXt(doc);
}

/** The kept model as plain values: each kept object (record, meshes, placed definitions) in the Map's order, and the placements. */
function keptView(k: KeptModel): unknown {
  return {
    objects: [...k.objects].map(([r, o]) => ({ index: r.index, meshes: o.meshes, placed: o.placed ? [...o.placed].map(([d, n]) => [d.index, n]) : null })),
    placements: [...(k.placements ?? [])].map(([d, n]) => [d.index, n]),
  };
}

/** One build on both sides with the kept model: the TypeScript's buildModel3d(doc, kept) and the module's op 941 filled into a KeptModel. */
function compareKeptBuild(what: string, doc: Model, id: number): void {
  const want = newKeptModel();
  const ts = tsOutcome(() => buildModel3d(doc, want));
  const got = outcome(BUILD_KEPT, [id, csgLimit(), currentTurnSteps(), xtAnswersOf(doc)]);
  if ("handed" in got) {
    handedSamples++;
  } else if ("error" in got || "error" in ts) {
    compare(what, got, ts);
  } else {
    const m = got.value as WalkAnswer;
    const filled = keptFromWalk(doc, m);
    compare(`${what} kept meshes`, { value: filled.meshes }, { value: (ts as { value: unknown }).value });
    compare(`${what} kept model`, { value: keptView(filled.kept) }, { value: keptView(want) });
    keptCompared++;
  }
  cancelXt(doc);
}

{
  for (const f of files) {
    let doc: Model;
    try {
      doc = openVwx(f.bytes, f.path).doc as Model;
    } catch {
      continue;
    }
    const id = heldId++;
    if (!("value" in outcome(OPEN, [f.bytes, id]))) continue;
    compareWalkBuild(`buildModel3d answers ${f.path}`, doc, id);
    outcome(CLOSE, [id]);
    const kid = heldId++;
    if ("value" in outcome(OPEN, [f.bytes, kid])) {
      compareKeptBuild(`buildModel3d kept ${f.path}`, openVwx(f.bytes, f.path).doc as Model, kid);
      outcome(CLOSE, [kid]);
    }
  }
  console.log(`kept (step 1): ${keptCompared} first builds filled into a KeptModel and compared`);
  // step 2: seeded edits after the module's first build. The TypeScript's kept build (keptAfter, walkLayer) gives the meshes
  // the TypeScript gives from scratch after each edit, edit for edit (both drawings are edited alike, by their own ids)
  let keptEdits = 0;
  let keptRefused = 0;
  for (const f of files.filter((x) => x.size < 2_000_000).slice(0, 6)) {
    const seed = 41 + keptEdits;
    const sA = openVwx(f.bytes, f.path);
    const sB = openVwx(f.bytes, f.path);
    const dA = sA.doc as Model;
    const dB = sB.doc as Model;
    const id = heldId++;
    if (!("value" in outcome(OPEN, [f.bytes, id]))) continue;
    const first = outcome(BUILD_KEPT, [id, csgLimit(), currentTurnSteps(), xtAnswersOf(dA)]);
    outcome(CLOSE, [id]);
    if (!("value" in first)) {
      if ("handed" in first) handedSamples++;
      continue;
    }
    const m = first.value as WalkAnswer;
    const filled = keptFromWalk(dA, m);
    // the module's build is the drawing's meshes now, with the KeptModel it left (Model.model3d keeps them for the next build)
    const held = dA as unknown as { meshes: unknown; meshParts: unknown; withOpen: unknown; meshesAt: number; meshesXt: number };
    held.meshes = filled.meshes;
    held.meshParts = filled.kept;
    held.withOpen = null;
    held.meshesAt = turnStepsGeneration();
    held.meshesXt = parasolidGeneration();
    const rng = mulberry32(seed);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
    const layers = dA.layers().filter((l) => l.kind === "design").map((l) => l.id);
    const tops = (layer: string): string[] => dA.objects(layer).filter((o) => o.parentId === null).map((o) => o.id);
    const classes = dA.classes().map((c) => c.index);
    compare(`kept step 2 first ${f.path}`, { value: dA.model3d() }, { value: buildModel3d(dB) });
    for (let i = 0; i < 8; i++) {
      const layer = pick(layers);
      const ids = tops(layer);
      if (!ids.length) continue;
      const pickedIds = [pick(ids), pick(ids)];
      let what: string;
      let edit: (s: typeof sA) => void;
      switch (Math.floor(rng() * 4)) {
        case 0: {
          const dx = Math.floor(rng() * 101) - 50;
          const dy = Math.floor(rng() * 101) - 50;
          what = `move ${dx},${dy}`;
          edit = (s) => s.moveObjects(pickedIds, dx, dy);
          break;
        }
        case 1: {
          if (!classes.length) continue;
          const cls = pick(classes);
          what = `class ${cls}`;
          edit = (s) => s.setObjectClass(pickedIds, cls);
          break;
        }
        case 2: {
          const fillPattern = pick([0, 1]);
          what = `fill pattern ${fillPattern}`;
          edit = (s) => s.setAttributes(pickedIds, { fillPattern });
          break;
        }
        default:
          what = "delete";
          edit = (s) => s.deleteObjects([pickedIds[0]]);
      }
      let thrownA = false;
      let thrownB = false;
      try {
        edit(sA);
      } catch {
        thrownA = true;
      }
      try {
        edit(sB);
      } catch {
        thrownB = true;
      }
      if (thrownA !== thrownB) fail(`kept step 2 edit ${i} ${what} of ${f.path}`, `refused by one drawing only (${thrownA} / ${thrownB})`);
      if (thrownA) {
        keptRefused++;
        continue;
      }
      compare(`kept step 2 edit ${i} ${what} of ${f.path}`, { value: dA.model3d() }, { value: buildModel3d(dB) });
      keptEdits++;
    }
  }
  console.log(`kept edits (step 2): ${keptEdits} edits compared with a fresh TypeScript build, ${keptRefused} refused by both drawings`);
  console.log(`parasolid (undecoded): ${walksWithQueue} sample builds queued bodies, ${queuedCompared} queue calls compared, ${handedSamples} handed to the TypeScript`);
}

{
  // (5b): a stand-in mesher decodes the queued bodies of each small sample: a cube of the body's box, or nothing (every third)
  let decoded = 0;
  let decodedHanded = 0;
  const cube = (b: Box): Float64Array => {
    const [x0, y0, z0] = b.min;
    const [x1, y1, z1] = b.max;
    const c = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];
    const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    const out: number[] = [];
    for (const [a, b2, c2, d] of quads) {
      for (const k of [a, b2, c2, a, c2, d]) out.push(...c[k]);
    }
    return Float64Array.from(out);
  };
  for (const f of files.filter((x) => x.size < 2_000_000)) {
    let doc: Model;
    try {
      doc = openVwx(f.bytes, f.path).doc as Model;
    } catch {
      continue;
    }
    const first = heldId++;
    if (!("value" in outcome(OPEN, [f.bytes, first]))) continue;
    cancelXt();
    try {
      tsOutcome(() => buildModel3d(doc));
    } catch {
      outcome(CLOSE, [first]);
      continue;
    }
    const jobs = waitingFor(doc);
    if (!jobs.length) {
      outcome(CLOSE, [first]);
      continue;
    }
    const boxes = new Map<Uint8Array, Box>(jobs.map((j) => [j.xt, j.box]));
    let k = 0;
    const standIn: XtMesher = {
      mesh: (xt) => (k++ % 3 === 2 ? new Float64Array(0) : cube(boxes.get(xt)!)),
      report: () => "{}",
    };
    drainXt(standIn);
    const id = heldId++;
    if ("value" in outcome(OPEN, [f.bytes, id])) {
      decoded++;
      const before = handedSamples;
      compareWalkBuild(`buildModel3d after decoding ${f.path}`, doc, id);
      decodedHanded += handedSamples - before;
      outcome(CLOSE, [id]);
    }
    outcome(CLOSE, [first]);
  }
  console.log(`parasolid (decoded by a stand-in mesher): ${decoded} samples built after their answers arrived, ${decodedHanded} handed to the TypeScript`);
}

// timings: buildModel3d on every sample and on a made-up drawing of 20,000 extrudes and sweeps, the TypeScript against op
// 940, best of five each, cold and warm. Cold: the TypeScript on a Model newly opened from the bytes (so its caches are
// empty) and the module on a drawing newly held, each run after an untimed open. Warm: the second build of the same
// drawing (the first is untimed), each side with its own caches. Copy out included on both sides.
{
  const once = (f: () => unknown): number => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };
  const rows: string[] = [];
  const cases: { path: string; bytes: Uint8Array; size: number }[] = [...files].sort((a, b) => a.size - b.size);
  const made = madeUpExtrudes();
  if (made) cases.push(made);
  for (const f of cases) {
    const coldTs: number[] = [];
    const coldMod: number[] = [];
    const warmTs: number[] = [];
    const warmMod: number[] = [];
    let handedNow = false;
    let skipped = false;
    try {
      for (let i = 0; i < 5 && !skipped; i++) {
        // cold, the TypeScript: a Model opened from the bytes just now
        const doc = openVwx(f.bytes, f.path).doc as Model;
        coldTs.push(once(() => buildModel3d(doc)));
        cancelXt(doc);
        // cold, the module: the drawing held just now
        const id = heldId++;
        if (!("value" in outcome(OPEN, [f.bytes, id]))) {
          skipped = true;
          break;
        }
        const limit = csgLimit();
        const steps = currentTurnSteps();
        coldMod.push(
          once(() => {
            if ("handed" in outcome(BUILD, [id, limit, steps, xtAnswersOf(doc)])) handedNow = true;
          }),
        );
        outcome(CLOSE, [id]);
      }
      // warm: the first build untimed, then the timed second ones on the same drawing
      if (!skipped) {
        const doc = openVwx(f.bytes, f.path).doc as Model;
        buildModel3d(doc);
        for (let i = 0; i < 5; i++) warmTs.push(once(() => buildModel3d(doc)));
        cancelXt(doc);
        const id = heldId++;
        if ("value" in outcome(OPEN, [f.bytes, id])) {
          const limit = csgLimit();
          const steps = currentTurnSteps();
          outcome(BUILD, [id, limit, steps, xtAnswersOf(doc)]);
          for (let i = 0; i < 5; i++) {
            warmMod.push(
              once(() => {
                if ("handed" in outcome(BUILD, [id, limit, steps, xtAnswersOf(doc)])) handedNow = true;
              }),
            );
          }
          outcome(CLOSE, [id]);
        }
      }
    } catch (e) {
      rows.push(`${f.path}: not timed (${(e as Error).message})`);
      continue;
    }
    if (skipped || coldTs.length < 5 || coldMod.length < 5 || warmTs.length < 5 || warmMod.length < 5) continue;
    const bestOf = (xs: number[]): number => Math.min(...xs);
    rows.push(
      `${(f.size / 1e3).toFixed(0).padStart(8)} KB  cold TypeScript ${bestOf(coldTs).toFixed(1).padStart(8)} ms  module ${bestOf(coldMod).toFixed(1).padStart(8)} ms  ` +
        `warm TypeScript ${bestOf(warmTs).toFixed(1).padStart(8)} ms  module ${bestOf(warmMod).toFixed(1).padStart(8)} ms` +
        `${handedNow ? " (handed to the TypeScript)" : ""}  ${f.path.split("/").slice(-2).join("/")}`,
    );
  }
  console.log("buildModel3d timings (best of 5; cold: newly opened or newly held; warm: the second build):");
  for (const r of rows) console.log(r);
}

// ---- (6) model3d()'s first build routed (model.ts model3dInModule, slice 9l7) ------------------------------------------
// On every public sample and on made-up drawings the gate sends both ways: Model.model3d() with the module in use against
// buildModel3d on the same drawing opened again (the meshes to the bit, the KeptModel, and the Parasolid bodies queued);
// then an edit (a rectangle added and extruded) and model3d() again, against a whole TypeScript build of the edited file;
// then a mirror the module no longer holds (closed under the Model): the build comes back here, the same, and is not
// asked of the module again while the records are the same. Both a routed and a not-routed drawing must be seen.

/** The Model's own fields the route sets (model.ts), read for the comparison. */
type RouteFields = { mirror: { id: number } | null; meshParts: KeptModel | null; model3dRefused: unknown };
let routedSeen = 0;
let notRoutedSeen = 0;

/** model3d() on a newly opened drawing against buildModel3d on another: meshes, kept model and queue. */
function compareRouted(what: string, bytes: Uint8Array, path: string): { routed: boolean; session: ReturnType<typeof openVwx> } | null {
  let a: ReturnType<typeof openVwx>;
  let b: Model;
  try {
    a = openVwx(bytes, path);
    b = openVwx(bytes, path).doc as Model;
  } catch {
    return null;
  }
  const doc = a.doc as Model;
  const routed = model3dRouted(doc);
  const before = waitingFor(doc).length;
  const got = tsOutcome(() => doc.model3d());
  const gotJobs = queuedOf(doc, waitingFor(doc).slice(before));
  const wantKept = newKeptModel();
  const want = tsOutcome(() => buildModel3d(b, wantKept));
  const wantJobs = queuedOf(b, waitingFor(b));
  compare(`${what} meshes`, got, want);
  const f = doc as unknown as RouteFields;
  if (routed && !f.mirror) fail(what, "the gate sent the build to the module, but no mirror was opened");
  if (!routed && f.mirror) fail(what, "the gate kept the build here, but a mirror was opened");
  if ("value" in got && "value" in want && f.meshParts) compare(`${what} kept model`, { value: keptView(f.meshParts) }, { value: keptView(wantKept) });
  compare(`${what} queued`, { value: gotJobs }, { value: wantJobs });
  cancelXt(doc);
  cancelXt(b);
  if (routed) routedSeen++;
  else notRoutedSeen++;
  return { routed, session: a };
}

/** After a first build: a rectangle added on the first design layer and extruded, model3d() against a whole TypeScript build. */
function compareAfterEdit(what: string, s: ReturnType<typeof openVwx>): void {
  const doc = s.doc as Model;
  const layer = doc.layers().find((l) => l.kind === "design");
  if (!layer) return;
  const ids = s.addObjects(layer.id, [{ kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 700 }]);
  s.extrudeObjects(ids, 1500);
  const got = tsOutcome(() => doc.model3d());
  const fresh = openVwx(s.doc.toBytes(), "edited.vwx").doc as Model;
  compare(`${what} after an edit`, got, tsOutcome(() => buildModel3d(fresh, newKeptModel())));
  cancelXt(doc);
  cancelXt(fresh);
}

{
  const made: [string, Uint8Array][] = [];
  // made-up drawings the gate sends to the module: 2,000 rectangles, every 50th extruded, and a sweep among them
  {
    const s = openVwx(blankDrawing("mm"), "made-up.vwx");
    const layer = s.createLayer("Made-up design", "design", 50);
    const ids = s.addObjects(layer, Array.from({ length: 2000 }, (_, i) => ({ kind: "rect" as const, x0: (i % 50) * 1500, y0: Math.floor(i / 50) * 1500, x1: (i % 50) * 1500 + 1000, y1: Math.floor(i / 50) * 1500 + 700 })));
    s.extrudeObjects(ids.filter((_, i) => i % 50 === 0), 2000);
    s.sweepObjects([ids[7]], 360, 15);
    made.push(["made-up mix of 2,000", s.doc.toBytes()]);
  }
  let edited = 0;
  for (const [name, bytes] of [...files.map((f) => [f.path, f.bytes] as [string, Uint8Array]), ...made]) {
    const r = compareRouted(`model3d() routed ${name}`, bytes, name);
    if (!r) continue;
    if (r.routed && (edited < 3 || name.startsWith("made-up"))) {
      compareAfterEdit(`model3d() routed ${name}`, r.session);
      edited++;
    }
  }
  // a mirror the module no longer holds: closed under the Model, the build is made here and not asked again
  const sample = made[0][1];
  const s = openVwx(sample, "made-up.vwx");
  const doc = s.doc as Model;
  const f = doc as unknown as RouteFields;
  const mirror = doc.heldMirror();
  if (!mirror) fail("model3d() hand-back", "no mirror for the made-up drawing");
  else {
    outcome(CLOSE, [mirror.id]);
    const got = tsOutcome(() => doc.model3d());
    const b = openVwx(sample, "made-up.vwx").doc as Model;
    compare("model3d() hand-back meshes", got, tsOutcome(() => buildModel3d(b, newKeptModel())));
    // the key the Model keeps is its record list (dataList, a Chunked list), the list model3dInModule tests before it asks again
    if (f.model3dRefused !== doc.dataList) fail("model3d() hand-back", "the module's hand-back was not kept: the next first build would ask it again");
    cancelXt(doc);
    cancelXt(b);
  }
  if (!routedSeen || !notRoutedSeen) fail("model3d() route", `${routedSeen} routed and ${notRoutedSeen} not routed: both must be seen`);
  console.log(`model3d() routed: ${routedSeen} drawings sent to the module, ${notRoutedSeen} built here, ${edited} edited after`);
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
for (const [why, n] of handReasons) console.log(`handed ${n}x: ${why}`);
for (const s of shown) console.log("FAIL", s);
console.log(failures === 0 ? "ok" : `FAIL: ${failures} differences`);
if (failures) process.exit(1);
