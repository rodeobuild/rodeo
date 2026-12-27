// Captures the SketchUp 2025 writer's model.dat for a blank drawing (no objects), the bytes the Rust port of openskp's
// VFF writer must reproduce (op 7's round trip, then the whole model.dat). Run from web/ (inside a 120 s limit):
//   node --expose-gc --import tsx packages/skp/src/skpVff.check.ts
// The file is the normal 2025 export (exportSkp with version "2025", the path the editor takes), with the clock frozen and
// openskp's GUIDs drawn from a seeded source, as skpWriteWasm.check.ts does. model.dat is read back out of the zip the file
// ends with (its local header, inflated with node:zlib; the zip is built after model.dat is final), so it is the entry as openskp stores it. Two runs
// must give the same bytes. SKP_VFF_OUT=<folder> keeps model.dat and the whole file there.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateRawSync, crc32 as zlibCrc32 } from "node:zlib";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { flatOf } from "@rodeo.build/vwx/scene3d";
import { exportSkp, vffEdgeFlags, type SkpFile } from "./write.ts";
import type { Shadow } from "./vffRecord.ts";
import { wasm } from "./wasm.ts";
import { NotRouted } from "./classicRecord.ts";
import { VffRecorder, blankTemplate as blankVffTemplate } from "./vffRecord.ts";
import * as openskp from "openskp";

// openskp stamps the wall clock into each file: the clock is frozen for every export this check makes
const FIXED_NOW = 1767225600000;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a: any[]) {
    if (a.length === 0) super(FIXED_NOW);
    else super(...(a as [any]));
  }
  static now(): number {
    return FIXED_NOW;
  }
} as any;

// openskp's GUIDs come from crypto.getRandomValues: a seeded source, reset before each export, gives the same bytes each time
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let guidRandom = rng(1);
globalThis.crypto.getRandomValues = (<T extends ArrayBufferView>(a: T): T => {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(guidRandom() * 256);
  return a;
}) as Crypto["getRandomValues"];

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The blank drawing's 2025 export, as the editor's path writes it. */
function exportBlank(): SkpFile {
  guidRandom = rng(1);
  const s = openVwx(blankDrawing("mm"), "blank.vwx");
  const layers = new Set(s.doc.layers().map((l) => l.id));
  return exportSkp(s.doc, layers, flatOf(s.doc, layers), "2025");
}

/** model.dat as openskp stores it: the zip entry in the file's local headers (deflated, read with node:zlib). */
export function modelDatOf(bytes: Uint8Array): Uint8Array {
  let pos = -1;
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
      pos = i;
      break;
    }
  }
  if (pos < 0) throw new Error("no embedded zip");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (pos + 30 <= bytes.length && view.getUint32(pos, true) === 0x04034b50) {
    const method = view.getUint16(pos + 8, true);
    const size = view.getUint32(pos + 18, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
    const bodyStart = pos + 30 + nameLen + extraLen;
    const body = bytes.subarray(bodyStart, bodyStart + size);
    if (name === "model.dat") return method === 0 ? body.slice() : new Uint8Array(inflateRawSync(body));
    pos = bodyStart + size;
  }
  throw new Error("no model.dat entry");
}

const first = exportBlank();
const second = exportBlank();
const md1 = modelDatOf(first.bytes);
const md2 = modelDatOf(second.bytes);
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

console.log(`file bytes ${first.bytes.length}, model.dat bytes ${md1.length}`);
check(same(first.bytes, second.bytes), "two exports of the blank drawing give the same file bytes");
check(same(md1, md2), "two exports give the same model.dat bytes");

// ---- the record codec (op 7): parse model.dat with openskp's MODEL_CONTAINERS and encode it again --------------------------
// MODEL_CONTAINERS, as openskp's model reader names them (index.js, the set parseRecords gets for model.dat)
const MODEL_CONTAINERS = [500, 501, 1000, 502, 503, 12500, 12501, 13000, 1500, 504, 15000, 15001, 15500, 505, 6000, 6001, 5000, 506, 13500, 519, 28000, 28001, 29000, 28500, 5001, 5002, 5003, 5004, 5005, 5014, 5015, 5016, 5017, 5011, 5009, 5010, 5019];

// the module, compiled once, as skpWriteWasm.check.ts loads it
await wasm.use(new WebAssembly.Module(readFileSync(new URL("../skp.wasm", import.meta.url))));
check(wasm.inUse(), "skp.wasm is in use");

const back = wasm.strict(7, { bytes: md1, containers: MODEL_CONTAINERS }) as Uint8Array;
check(same(back, md1), `round trip of blank model.dat is byte-identical (${back.length} bytes)`);

// a cut-short stream does not decode: openskp's parseRecords throws there, and so must the module (a refusal)
let refused = false;
try {
  wasm.strict(7, { bytes: md1.subarray(0, md1.length - 3), containers: MODEL_CONTAINERS });
} catch {
  refused = true;
}
check(refused, "a cut-short model.dat is refused, as openskp throws");

// a stream whose container is kept as its bytes (no container tags given) still round-trips
const flatBack = wasm.strict(7, { bytes: md1, containers: [] }) as Uint8Array;
check(same(flatBack, md1), "round trip with no container tags is byte-identical");

// ---- the blank drawing (op 8): openskp's blank template, its root container finalized and the next id written, as the
// 2025 writer does for a drawing with no objects; it must give the model.dat the export gives, to the byte
const blankTemplate = (openskp as any).buildBlankVff();
check(blankTemplate.modelDat instanceof Uint8Array, `openskp's blank template has its model.dat (${blankTemplate.modelDat?.length} bytes)`);
const finished = wasm.strict(8, { modelDat: blankTemplate.modelDat, nextId: blankTemplate.initialNextId }) as Uint8Array;
check(same(finished, md1), `the blank drawing's model.dat from Rust is byte-identical to the export (${finished.length} bytes)`);

// ---- step 1 (operation 8): VffBuilder.addLayer and addMaterial (colour) recorded by vffRecord.ts and replayed in Rust. The
// handles the calls return and the model.dat must be openskp's, to the byte, for made-up drawings of 1, 3 and 10 layers and
// colour materials (with clashes, a default-layer hit, long and drive-letter names) and a seeded run of 300 calls.
type Call = { layer: string; hidden?: boolean } | { material: string; rgba: number[]; opacity?: number };

function runOpenskp(calls: Call[]): { ids: number[]; md: Uint8Array } {
  const b = openskp.createVff();
  const ids = calls.map((c) => ("layer" in c ? b.addLayer(c.layer, { hidden: c.hidden ?? false }) : b.addMaterial(c.material, c.rgba, c.opacity)));
  return { ids, md: modelDatOf(b.toBytes()) };
}

function runRecorder(calls: Call[]): { ids: number[]; md: Uint8Array } {
  const r = new VffRecorder();
  const ids = calls.map((c) => ("layer" in c ? r.addLayer(c.layer, { hidden: c.hidden ?? false }) : r.addMaterial(c.material, c.rgba, c.opacity)));
  return { ids, md: r.modelDat() };
}

const LONG = "L".repeat(90) + "_long_layer_name";
const DEFAULT_LAYER = blankVffTemplate().defaultLayerName;
const layerCalls = (names: string[]): Call[] => names.map((layer, i) => ({ layer, hidden: i % 3 === 1 }));
const colourCalls = (names: string[]): Call[] => names.map((material, i) => ({ material, rgba: [(i * 37) % 256, (i * 91) % 256, (i * 53) % 256], opacity: i % 2 ? 0.5 : undefined }));

const one: Call[] = [{ layer: "Wall" }];
const three: Call[] = [
  { layer: "Walls" },
  { layer: "Doors", hidden: true },
  { layer: "Glass" },
  { material: "Red", rgba: [255, 0, 0] },
  { material: "Grey", rgba: [128, 128, 128], opacity: 0.5 },
  { material: "red", rgba: [200, 0, 0] },
  { layer: "walls" }, // a case clash: the layer it is already
  { material: "Red", rgba: [255, 0, 0] }, // the builder's own name: no new material
];
const ten: Call[] = [
  ...layerCalls(["Wall", "Door", "Window", "Roof", "Floor", "Stair", "Layer_Roof", "wall", LONG, 'a*b<c>d:e|f?g/h\\i"j']),
  { layer: DEFAULT_LAYER },
  { layer: DEFAULT_LAYER.toLowerCase() },
  { layer: "C:drive" },
  { layer: "drive" },
  ...colourCalls(["Brick", "brick", "Layer_Wall", "Layer_Door", "Cloth", "Cloth", LONG, "C:Gold", "Gold", "cloth1"]),
];
const seeded: Call[] = [];
{
  const next = rng(7);
  const pool = ["Wall", "wall", "WALL", "Door", "Layer_Wall", "Glass", "Red", "red", "Red1", "C:Red", "x", LONG, "Layer0"];
  for (let i = 0; i < 300; i++) {
    const pick = pool[Math.floor(next() * pool.length)];
    if (next() < 0.5) seeded.push({ layer: pick, hidden: next() < 0.5 });
    else seeded.push({ material: pick, rgba: [Math.floor(next() * 256), Math.floor(next() * 256), Math.floor(next() * 256)] });
  }
}

const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
for (const [what, calls] of [
  ["one layer", one],
  ["three layers and three colour materials, with case clashes", three],
  ["ten layers and ten colour materials, with folder, drive-letter and long names", ten],
  ["300 seeded calls over a name pool with clashes", seeded],
] as const) {
  const want = runOpenskp([...calls]);
  try {
    const got = runRecorder([...calls]);
    check(same(got.md, want.md) && sameIds(got.ids, want.ids), `${what}: model.dat is openskp's to the byte (${want.md.length} bytes) and the handles match`);
    // each side is built whole from the same seeded source (createVff and toBytes draw the model's GUIDs)
    guidRandom = rng(9);
    const wantFile = openskp.createVff();
    for (const c of calls) ("layer" in c ? wantFile.addLayer(c.layer, { hidden: c.hidden ?? false }) : wantFile.addMaterial(c.material, c.rgba, c.opacity));
    const wantBytes = wantFile.toBytes();
    guidRandom = rng(9);
    const rec = new VffRecorder(openskp.createVff() as unknown as Shadow);
    for (const c of calls) ("layer" in c ? rec.addLayer(c.layer, { hidden: c.hidden ?? false }) : rec.addMaterial(c.material, c.rgba, c.opacity));
    check(same(rec.toBytes(), wantBytes), `${what}: the whole .skp file is openskp's to the byte`);
  } catch (err) {
    check(false, `${what}: the recorder and the module gave ${err instanceof Error ? err.message : String(err)}`);
  }
}

// the recorder refuses what it does not give to the bit (NotRouted), so the export goes to openskp
let refusedCount = 0;
for (const call of [
  () => new VffRecorder().addLayer("Wa\uD800"), // an unpaired surrogate (non-ASCII names are routed now)
  () => new VffRecorder().addLayer("Wall", { attributes: [["d", []]] } as any),
  () => new VffRecorder().addMaterial("Red", [256, 0, 0]),
  () => new VffRecorder().addMaterial("Red", [1, 2, 3], Number.NaN),
]) {
  try {
    call();
  } catch (err) {
    if (err instanceof NotRouted) refusedCount++;
  }
}
check(refusedCount === 4, "the recorder refuses a name with an unpaired surrogate, attributes, a colour out of range and a NaN opacity (NotRouted)");

// ---- step 2 (operation 8): faces through the root editor (vertices, edges, loops and holes). The recorder's model.dat must be
// openskp's to the byte for a box, a box's faces with a hole (both hole orientations), and 1,000 quads sharing their edges.
type Step =
  | { kind: "layer"; name: string; hidden?: boolean }
  | { kind: "material"; name: string; rgba: number[] }
  | { kind: "face"; face: number[][]; holes?: number[][][]; material?: string; layer?: string; hidden?: boolean; hiddenEdges?: boolean; softEdges?: boolean; smoothEdges?: boolean };

function runStepsOpenskp(steps: Step[]): Uint8Array {
  const b = openskp.createVff();
  const mats = new Map<string, number>();
  const lays = new Map<string, number>();
  for (const s of steps) {
    if (s.kind === "layer") lays.set(s.name, b.addLayer(s.name, { hidden: s.hidden ?? false }));
    else if (s.kind === "material") mats.set(s.name, b.addMaterial(s.name, s.rgba));
    else
      b.addFace(s.face as any, {
        material: s.material === undefined ? undefined : mats.get(s.material),
        layer: s.layer === undefined ? undefined : lays.get(s.layer),
        holes: s.holes as any,
        hidden: s.hidden,
        hiddenEdges: s.hiddenEdges,
        softEdges: s.softEdges,
        smoothEdges: s.smoothEdges,
      });
  }
  return modelDatOf(b.toBytes());
}

function runStepsRecorder(steps: Step[]): Uint8Array {
  const r = new VffRecorder();
  const mats = new Map<string, number>();
  const lays = new Map<string, number>();
  for (const s of steps) {
    if (s.kind === "layer") lays.set(s.name, r.addLayer(s.name, { hidden: s.hidden ?? false }));
    else if (s.kind === "material") mats.set(s.name, r.addMaterial(s.name, s.rgba));
    else
      r.addFace(s.face, {
        material: s.material === undefined ? undefined : mats.get(s.material),
        layer: s.layer === undefined ? undefined : lays.get(s.layer),
        holes: s.holes,
        hidden: s.hidden,
        hiddenEdges: s.hiddenEdges,
        softEdges: s.softEdges,
        smoothEdges: s.smoothEdges,
      });
  }
  return r.modelDat();
}

const P = { A: [0, 0, 0], B: [20, 0, 0], C: [20, 30, 0], D: [0, 30, 0], E: [0, 0, 10], F: [20, 0, 10], G: [20, 30, 10], H: [0, 30, 10] };
const boxSteps: Step[] = [
  { kind: "layer", name: "Walls" },
  { kind: "layer", name: "Glass", hidden: true },
  { kind: "material", name: "Red", rgba: [255, 0, 0] },
  { kind: "face", face: [P.A, P.D, P.C, P.B] },
  { kind: "face", face: [P.E, P.F, P.G, P.H], layer: "Glass", material: "Red" },
  { kind: "face", face: [P.A, P.B, P.F, P.E], layer: "Walls", softEdges: true },
  { kind: "face", face: [P.D, P.H, P.G, P.C], layer: "Walls", hidden: true },
  { kind: "face", face: [P.A, P.E, P.H, P.D], hiddenEdges: true },
  { kind: "face", face: [P.B, P.C, P.G, P.F], smoothEdges: true, material: "Red" },
];
const outerSquare = [
  [0, 0, 0],
  [100, 0, 0],
  [100, 100, 0],
  [0, 100, 0],
];
const holeCcw = [
  [40, 40, 0],
  [60, 40, 0],
  [60, 60, 0],
  [40, 60, 0],
];
const holeCw = [
  [40, 40, 0],
  [40, 60, 0],
  [60, 60, 0],
  [60, 40, 0],
];
const holeSteps: Step[] = [
  { kind: "layer", name: "Floor" },
  { kind: "face", face: outerSquare, holes: [holeCcw], layer: "Floor" },
  { kind: "face", face: outerSquare.map(([x, y, z]) => [x + 200, y, z]), holes: [holeCw] },
  { kind: "face", face: outerSquare.map(([x, y, z]) => [x, y + 200, z]), holes: [holeCcw.map(([x, y, z]) => [x, y + 200, z]), holeCw.map(([x, y, z]) => [x, y + 200, z])] },
  { kind: "face", face: [[0, 0, 300], [100, 0, 300], [100, 100, 300]], holes: [] },
];
const gridSteps: Step[] = [{ kind: "layer", name: "L0" }, { kind: "layer", name: "L1" }, { kind: "layer", name: "L2" }, { kind: "material", name: "M0", rgba: [10, 20, 30] }, { kind: "material", name: "M1", rgba: [200, 100, 50], }];
for (let gx = 0; gx < 40; gx++) {
  for (let gy = 0; gy < 25; gy++) {
    const x0 = gx * 10;
    const y0 = gy * 10;
    const quad = [
      [x0, y0, 0.1 * x0 + 0.2 * y0],
      [x0 + 10, y0, 0.1 * (x0 + 10) + 0.2 * y0],
      [x0 + 10, y0 + 10, 0.1 * (x0 + 10) + 0.2 * (y0 + 10)],
      [x0, y0 + 10, 0.1 * x0 + 0.2 * (y0 + 10)],
    ];
    gridSteps.push({ kind: "face", face: quad, layer: `L${(gx + gy) % 3}`, material: (gx * gy) % 2 ? "M1" : undefined, hidden: (gx + gy) % 7 === 0, softEdges: gx % 5 === 0 });
  }
}

for (const [what, steps] of [
  ["a box of six faces, layers, a material, hidden and soft edges", boxSteps],
  ["a square with a hole (both orientations) and two holes", holeSteps],
  ["1,000 quads sharing their edges, on three layers and two materials", gridSteps],
] as const) {
  const want = runStepsOpenskp([...steps]);
  try {
    const got = runStepsRecorder([...steps]);
    check(same(got, want), `${what}: model.dat is openskp's to the byte (${want.length} bytes)`);
  } catch (err) {
    check(false, `${what}: the recorder and the module gave ${err instanceof Error ? err.message : String(err)}`);
  }
}

// faces the recorder refuses (NotRouted): a hole off the outer plane (openskp throws there too), UV, automatic triangulation
let refusedFaces = 0;
let openskpThrew = 0;
try {
  runStepsOpenskp([{ kind: "face", face: outerSquare, holes: [[[40, 40, 1], [60, 40, 0], [60, 60, 0]]] }]);
} catch {
  openskpThrew++;
}
for (const call of [
  () => new VffRecorder().addFace(outerSquare, { holes: [[[40, 40, 1], [60, 40, 0], [60, 60, 0]]] }),
  () => new VffRecorder().addFace(outerSquare, { frontUv: [[0, 0], [1, 0], [1, 1]] }),
  () => new VffRecorder().addFace(outerSquare, { autoTriangulate: true }),
  () => new VffRecorder().addFace([[0, 0, 0], [1, 0, 0], [2, 0, 0]]),
]) {
  try {
    call();
  } catch (err) {
    if (err instanceof NotRouted) refusedFaces++;
  }
}
check(refusedFaces === 4 && openskpThrew === 1, "the recorder refuses a hole off the plane, UV, automatic triangulation and a collinear face (NotRouted); openskp throws on the hole");

// ---- step 2a (operation 8): definitions, groups and instances. write.ts's shapes: a component (a symbol) defined at the root
// and placed three times, a group defined before the group that holds it (nested groups, placed with addGroupInstance), an
// empty group, a component flagged as a group, faces at the root after the definitions, and a seeded run of them. Every
// GUID is drawn from the seeded source in the order openskp draws it, reset before each run, so model.dat must be
// openskp's to the byte (both the definitions' GUIDs and the instances').
type DStep =
  | { k: "layer"; name: string; hidden?: boolean }
  | { k: "material"; name: string; rgba: number[] }
  | { k: "face"; face: number[][]; holes?: number[][][]; material?: string; layer?: string; hidden?: boolean; hiddenEdges?: boolean; softEdges?: boolean; smoothEdges?: boolean }
  | { k: "component"; name: string; steps: DStep[]; isGroup?: boolean; always?: boolean; shadows?: boolean }
  | { k: "group"; name?: string; steps: DStep[]; material?: string; layer?: string; hidden?: boolean; translation?: number[]; matrix3x3?: number[] }
  | { k: "instance"; def: string; name?: string; translation?: number[]; matrix3x3?: number[]; material?: string; layer?: string; hidden?: boolean }
  | { k: "groupInstance"; def: string; name?: string; translation?: number[]; matrix3x3?: number[]; material?: string; layer?: string; hidden?: boolean }
  // step 2b: a face whose new edges take write.ts's soft flags (the flagger, set for its addFace and done after), a polyline, an arc
  | { k: "faceSoft"; face: number[][]; soft: boolean[] }
  | { k: "polyline"; points: number[][]; closed?: boolean }
  | { k: "arc"; center: number[]; normal: number[]; radius: number; start: number; end: number; segments: number }
  // a circle: openskp's addCircle (its closed curve, and the face on it), with options as openskp takes them
  | { k: "circle"; center: number[]; normal: number[]; radius: number; opts?: number | Record<string, unknown> };

interface DEnv {
  mats: Map<string, number>;
  lays: Map<string, number>;
  defs: Map<string, any>;
  flagger: (target: any, fresh: readonly (readonly [number[], number[], boolean])[]) => () => boolean;
}

/** The steps played on `t` (a VffBuilder, or a definition's builder inside one), the same calls for openskp and the recorder */
function playOn(t: any, steps: DStep[], env: DEnv): void {
  for (const s of steps) {
    if (s.k === "layer") env.lays.set(s.name, t.addLayer(s.name, { hidden: s.hidden ?? false }));
    else if (s.k === "material") env.mats.set(s.name, t.addMaterial(s.name, s.rgba));
    else if (s.k === "face")
      t.addFace(s.face, {
        material: s.material === undefined ? undefined : env.mats.get(s.material),
        layer: s.layer === undefined ? undefined : env.lays.get(s.layer),
        holes: s.holes,
        hidden: s.hidden,
        hiddenEdges: s.hiddenEdges,
        softEdges: s.softEdges,
        smoothEdges: s.smoothEdges,
      });
    else if (s.k === "faceSoft") {
      // write.ts's shape: the flagger sets the new edges' flags for this face's addFace, and done() ends its window
      const n = s.face.length;
      const fresh = s.face.map((p, i) => [p, s.face[(i + 1) % n], s.soft[i % s.soft.length]] as const);
      const done = env.flagger(t, fresh);
      t.addFace(s.face, {});
      done();
    } else if (s.k === "polyline") t.addPolyline(s.points, s.closed ? { closed: true } : undefined);
    else if (s.k === "arc") t.addArc(s.center, s.normal, s.radius, s.start, s.end, { numSegments: s.segments });
    else if (s.k === "circle") t.addCircle(s.center, s.normal, s.radius, s.opts ?? {});
    else if (s.k === "component")
      env.defs.set(s.name, t.addComponentDefinition(s.name, (d: any) => playOn(d, s.steps, env), { isGroup: s.isGroup ?? false, alwaysFacesCamera: s.always ?? false, shadowsFaceSun: s.shadows ?? false }));
    else if (s.k === "group")
      t.addGroup((d: any) => playOn(d, s.steps, env), {
        name: s.name,
        material: s.material === undefined ? undefined : env.mats.get(s.material),
        layer: s.layer === undefined ? undefined : env.lays.get(s.layer),
        hidden: s.hidden,
        translation: s.translation,
        matrix3x3: s.matrix3x3,
      });
    else {
      const opts = {
        name: s.name,
        translation: s.translation,
        matrix3x3: s.matrix3x3,
        material: s.material === undefined ? undefined : env.mats.get(s.material),
        layer: s.layer === undefined ? undefined : env.lays.get(s.layer),
        hidden: s.hidden,
      };
      if (s.k === "instance") t.addInstance(env.defs.get(s.def), opts);
      else t.addGroupInstance(env.defs.get(s.def), opts);
    }
  }
}

function newEnv(flagger: DEnv["flagger"]): DEnv {
  return { mats: new Map(), lays: new Map(), defs: new Map(), flagger };
}

/** openskp's model.dat for the steps, its GUIDs drawn from a source reset to `seed` (write.ts's own flag hook, as the 2025 writer has it) */
function runDefsOpenskp(steps: DStep[], seed: number): Uint8Array {
  guidRandom = rng(seed);
  const b = openskp.createVff();
  playOn(b, steps, newEnv(vffEdgeFlags() as DEnv["flagger"]));
  return modelDatOf(b.toBytes());
}

/** openskp's whole .skp file for the steps (createVff, the calls, toBytes), its GUIDs drawn from a source reset to `seed` */
function runFileOpenskp(steps: DStep[], seed: number): Uint8Array {
  guidRandom = rng(seed);
  const b = openskp.createVff();
  playOn(b, steps, newEnv(vffEdgeFlags() as DEnv["flagger"]));
  return b.toBytes();
}

/** the recorder's whole .skp file for the same steps: the module's model.dat in openskp's file (its shadow builder), same seed */
function runFileRecorder(steps: DStep[], seed: number): Uint8Array {
  guidRandom = rng(seed);
  const r = new VffRecorder(openskp.createVff() as unknown as Shadow);
  playOn(r, steps, newEnv(r.flagger() as DEnv["flagger"]));
  return r.toBytes();
}

/** the recorder's model.dat for the same steps, its GUIDs drawn from a source reset to `seed` */
function runDefsRecorder(steps: DStep[], seed: number): Uint8Array {
  guidRandom = rng(seed);
  const r = new VffRecorder(openskp.createVff() as unknown as Shadow);
  playOn(r, steps, newEnv(r.flagger() as DEnv["flagger"]));
  return r.modelDat();
}

const BOX = [
  { k: "face", face: [P.A, P.D, P.C, P.B] },
  { k: "face", face: [P.E, P.F, P.G, P.H] },
  { k: "face", face: [P.A, P.B, P.F, P.E] },
  { k: "face", face: [P.D, P.H, P.G, P.C] },
  { k: "face", face: [P.A, P.E, P.H, P.D] },
  { k: "face", face: [P.B, P.C, P.G, P.F], softEdges: true },
] as DStep[];
const shifted = (v: number[], dx: number, dy: number, dz: number) => [v[0] + dx, v[1] + dy, v[2] + dz];
const boxAt = (dx: number, dy: number, dz: number): DStep[] => BOX.map((s) => ({ ...s, face: (s as any).face.map((p: number[]) => shifted(p, dx, dy, dz)) }) as DStep);

const symbolSteps: DStep[] = [
  { k: "layer", name: "Furniture" },
  { k: "material", name: "Oak", rgba: [150, 100, 50] },
  { k: "component", name: "Chair", steps: [...boxAt(0, 0, 0), { k: "face", face: [P.A, P.B, P.C, P.D], material: "Oak", layer: "Furniture" }] },
  { k: "instance", def: "Chair", name: "Chair 1", translation: [0, 0, 0] },
  { k: "instance", def: "Chair", translation: [100, 0, 0], layer: "Furniture", hidden: true },
  { k: "instance", def: "Chair", translation: [200, 50, 0], matrix3x3: [0, -1, 0, 1, 0, 0, 0, 0, 1] },
];
const nestedSteps: DStep[] = [
  { k: "component", name: "Leg", steps: boxAt(0, 0, 0) },
  // the inner group defined before the group that holds it, placed in it with addGroupInstance, as write.ts does
  { k: "component", name: "Frame", steps: [{ k: "groupInstance", def: "Leg", name: "Leg A" }, { k: "groupInstance", def: "Leg", name: "Leg B", translation: [50, 0, 0] }] },
  { k: "group", name: "Table", steps: [{ k: "face", face: [P.A, P.B, P.C, P.D] }, { k: "groupInstance", def: "Frame", name: "", translation: [0, 0, 0] }], translation: [300, 0, 0] },
  { k: "group", name: "Table", steps: [{ k: "groupInstance", def: "Frame" }], hidden: true },
];
const emptySteps: DStep[] = [
  { k: "group", name: "Nothing", steps: [] },
  { k: "component", name: "Empty", steps: [] },
  { k: "instance", def: "Empty" },
  { k: "group", steps: [{ k: "groupInstance", def: "Empty", name: "" }] },
  { k: "face", face: [P.A, P.B, P.C, P.D] },
];
const groupAndComponent: DStep[] = [
  { k: "layer", name: "Walls" },
  { k: "component", name: "Wall", steps: boxAt(0, 0, 0), isGroup: true },
  { k: "component", name: "wall", steps: boxAt(5, 0, 0), always: true, shadows: true },
  { k: "instance", def: "Wall", name: "A" },
  { k: "instance", def: "wall", layer: "Walls" },
  { k: "group", name: "Wall", steps: [{ k: "face", face: [P.A, P.B, P.F, P.E], layer: "Walls" }] },
  { k: "face", face: [P.D, P.H, P.G, P.C] },
];
const seededDefs: DStep[] = [];
{
  const next = rng(11);
  const names = ["Post", "Beam", "Post", "Panel", "beam", "Panel", "Shelf"];
  for (let i = 0; i < 160; i++) {
    const pick = names[Math.floor(next() * names.length)];
    const at = () => [Math.floor(next() * 50) * 10, Math.floor(next() * 50) * 10, Math.floor(next() * 4) * 10];
    const roll = next();
    if (roll < 0.3) seededDefs.push({ k: "component", name: pick, steps: boxAt(Math.floor(next() * 3), 0, 0), isGroup: next() < 0.3 });
    else if (roll < 0.5) seededDefs.push({ k: "group", name: pick, steps: [{ k: "face", face: [P.A, P.B, P.C, P.D], layer: "L1" }], translation: at() });
    else if (roll < 0.8) seededDefs.push({ k: "instance", def: pick, translation: at(), hidden: next() < 0.2 });
    else {
      const o = at();
      seededDefs.push({ k: "face", face: [o, shifted(o, 10, 0, 0), shifted(o, 0, 10, 0)] });
    }
  }
  seededDefs.unshift({ k: "layer", name: "L1" }, { k: "component", name: "Post", steps: boxAt(0, 0, 0) }, { k: "component", name: "Beam", steps: boxAt(0, 0, 0) });
  // the seeded run's instances name a definition that exists: only the ones after the first definitions of each name are kept
  const defined = new Set<string>(["Post", "Beam"]);
  for (let i = 0; i < seededDefs.length; i++) {
    const s = seededDefs[i];
    if (s.k === "component") defined.add(s.name);
    if (s.k === "instance" && !defined.has(s.def)) seededDefs[i] = { k: "face", face: [P.A, P.B, P.C] };
  }
}

for (const [what, steps] of [
  ["a component placed three times, with a name, a layer, a hidden flag and a rotated copy", symbolSteps],
  ["nested groups (a group in a group, placed with addGroupInstance) and a group placed in the root", nestedSteps],
  ["an empty group, an empty component and instances of them", emptySteps],
  ["a component flagged as a group, one with the always-faces-camera and shadows flags, and a group of a clashing name", groupAndComponent],
  ["160 seeded definitions, groups, instances and faces with name clashes", seededDefs],
] as const) {
  const want = runDefsOpenskp([...steps], 5);
  try {
    const got = runDefsRecorder([...steps], 5);
    check(same(got, want), `${what}: model.dat is openskp's to the byte (${want.length} bytes)`);
    const wantFile = runFileOpenskp([...steps], 5);
    const gotFile = runFileRecorder([...steps], 5);
    check(same(gotFile, wantFile), `${what}: the whole .skp file is openskp's to the byte (${wantFile.length} bytes)`);
  } catch (err) {
    check(false, `${what}: the recorder and the module gave ${err instanceof Error ? err.message : String(err)}`);
  }
}

// step 2: soft faces (write.ts's flagger), polylines and arcs, root and in a definition, sharing edges with each other
// (write.ts's flag hook reads a definition's editor, so soft faces are in a definition; the root takes curves and plain faces)
const curveSteps: DStep[] = [
  { k: "polyline", points: [[10, 0, 0], [20, 0, 0], [20, 5, 0], [25, 9, 2]] },
  { k: "polyline", points: [[0, 10, 0], [0, 20, 0], [8, 24, 0]], closed: true },
  { k: "arc", center: [0, 0, 0], normal: [0, 0, 1], radius: 12, start: 0, end: 1.5707963267948966, segments: 24 },
  { k: "arc", center: [30, 30, 0], normal: [0, 1, 1], radius: 5, start: 0.3, end: 2.9, segments: 5 },
  { k: "component", name: "Curved", steps: [
    { k: "faceSoft", face: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], soft: [true, false, true, false] },
    { k: "faceSoft", face: [[10, 0, 0], [20, 0, 0], [20, 5, 0], [10, 10, 0]], soft: [false, true, true, false] },
    { k: "arc", center: [0, 0, 5], normal: [0, 0, 1], radius: 3, start: 0, end: 6.2, segments: 255 },
    { k: "polyline", points: [[0, 0, 9], [4, 0, 9], [0, 4, 9]], closed: true },
  ] },
  { k: "instance", def: "Curved", translation: [50, 0, 0] },
];
for (const [what, steps] of [["soft faces, polylines and arcs in the root and in a definition", curveSteps]] as const) {
  const want = runDefsOpenskp([...steps], 7);
  try {
    const got = runDefsRecorder([...steps], 7);
    check(same(got, want), `${what}: model.dat is openskp's to the byte (${want.length} bytes)`);
    check(same(runFileRecorder([...steps], 7), runFileOpenskp([...steps], 7)), `${what}: the whole .skp file is openskp's to the byte`);
  } catch (err) {
    check(false, `${what}: the recorder gave ${err instanceof Error ? err.message : String(err)}`);
  }
}

// step 3: circles (openskp's addCircle: a closed curve and the face on it). Root and definition, segments 3, 4, 24, 64 and 255,
// a number or an options object, hidden faces, a circle that shares its curve with one drawn before, a flat one on a tilted normal,
// and a seeded run of circles (centres, normals and radii drawn from the seed; the segment counts from the list)
const circleSteps: DStep[] = [
  { k: "circle", center: [0, 0, 0], normal: [0, 0, 1], radius: 12 },
  { k: "circle", center: [30, 0, 0], normal: [0, 0, 1], radius: 6, opts: { numSegments: 3 } },
  { k: "circle", center: [60, 0, 0], normal: [0, 1, 0], radius: 9, opts: { numSegments: 4, hidden: true } },
  { k: "circle", center: [0, 40, 0], normal: [1, 1, 1], radius: 7.5, opts: { numSegments: 64 } },
  { k: "circle", center: [0, 0, 60], normal: [0, 0, 1], radius: 3, opts: { numSegments: 255 } },
  { k: "circle", center: [0, 0, 0], normal: [0, 0, 1], radius: 12 },
  { k: "component", name: "Rounds", steps: [
    { k: "circle", center: [0, 0, 5], normal: [0, 0, 1], radius: 4, opts: { numSegments: 24 } },
    { k: "circle", center: [0, 0, 5], normal: [0, 0, -1], radius: 4, opts: { numSegments: 24, hidden: true } },
    { k: "circle", center: [3, 0, 5], normal: [0.3, 0.2, 0.9], radius: 2.5, opts: 7 },
  ] },
  { k: "instance", def: "Rounds", translation: [100, 0, 0] },
];
const seededCircles: DStep[] = [];
{
  const next = rng(41);
  const segs = [3, 4, 5, 24, 64, 255];
  for (let i = 0; i < 40; i++) {
    const at = [Math.round(next() * 200 - 100), Math.round(next() * 200 - 100), Math.round(next() * 40)];
    const normal = [next() * 2 - 1, next() * 2 - 1, next() * 2 - 1];
    const radius = 0.5 + Math.round(next() * 400) / 10;
    const segments = segs[Math.floor(next() * segs.length)];
    seededCircles.push({ k: "circle", center: at, normal, radius, opts: i % 3 === 0 ? segments : { numSegments: segments, hidden: i % 5 === 0 } });
  }
}
for (const [what, steps] of [
  ["circles in the root and in a definition", circleSteps],
  ["40 seeded circles", seededCircles],
] as const) {
  const want = runDefsOpenskp([...steps], 11);
  try {
    const got = runDefsRecorder([...steps], 11);
    check(same(got, want), `${what}: model.dat is openskp's to the byte (${want.length} bytes)`);
    check(same(runFileRecorder([...steps], 11), runFileOpenskp([...steps], 11)), `${what}: the whole .skp file is openskp's to the byte`);
  } catch (err) {
    check(false, `${what}: the recorder gave ${err instanceof Error ? err.message : String(err)}`);
  }
}

// the recorder refuses a definition opened inside another (openskp takes it) and an instance of a definition it did not close
let refusedDefs = 0;
try {
  const r = new VffRecorder();
  r.addComponentDefinition("Outer", (d) => {
    d.addComponentDefinition("Inner", () => {});
  });
} catch (err) {
  if (err instanceof NotRouted) refusedDefs++;
}
try {
  const r = new VffRecorder();
  r.addInstance({ id: 9999, name: "Ghost" } as any, {});
} catch (err) {
  if (err instanceof NotRouted) refusedDefs++;
}
check(refusedDefs === 2, "the recorder refuses a definition opened inside another and an instance of a definition it did not close (NotRouted)");

// ---- step 1 (operation 8): texture materials and faces positioned by three UV pins (write.ts's textured faces). A PNG made
// here (the image bytes the zip carries, the shadow's average colour read from it) and openskp's own UV placement: the
// recorder's model.dat and whole .skp must be openskp's to the byte, the handles too, for a texture on flat, vertical and
// oblique faces, at more than one applied size, with colour materials and layers beside it, and a seeded run.
function pngOf(w: number, h: number, rgb: number[]): Uint8Array {
  const rowLen = 1 + w * 3;
  const raw = Buffer.alloc(rowLen * h);
  for (let y = 0; y < h; y++) {
    raw[y * rowLen] = 0;
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) raw[y * rowLen + 1 + x * 3 + k] = (rgb[k] + x * 7 + y * 13 + k * 3) & 255;
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlibCrc32(Buffer.concat([Buffer.from(type, "latin1"), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

type TexCall =
  | { tex: string; w: number; h: number; path: string; height: number; width: number; opacity?: number; rgb: number[] }
  | { material: string; rgba: number[] }
  | { layer: string; hidden?: boolean }
  | { face: number[][]; pins: number[][][]; material: string; layer?: string; hidden?: boolean };

/** openskp's own writer over the calls (textures and colours by name, faces by the handles their names gave) */
function runTexOpenskp(calls: TexCall[]): { ids: number[]; md: Uint8Array; file: Uint8Array } {
  const b = openskp.createVff();
  const mats = new Map<string, number>();
  const lays = new Map<string, number>();
  const ids: number[] = [];
  for (const c of calls) {
    if ("tex" in c) {
      const id = b.addTextureMaterial(c.tex, pngOf(c.w, c.h, c.rgb), c.path, c.height, c.width, c.opacity) as number;
      mats.set(c.tex, id);
      ids.push(id);
    } else if ("rgba" in c) {
      const id = b.addMaterial(c.material, c.rgba) as number;
      mats.set(c.material, id);
      ids.push(id);
    } else if ("face" in c) {
      b.addFace(c.face as any, { material: mats.get(c.material), layer: c.layer === undefined ? undefined : lays.get(c.layer), hidden: c.hidden, frontUv: c.pins as any });
    } else if ("layer" in c) {
      const id = b.addLayer(c.layer, { hidden: c.hidden ?? false }) as number;
      lays.set(c.layer, id);
      ids.push(id);
    }
  }
  const file = b.toBytes();
  return { ids, md: modelDatOf(file), file };
}

/** the same calls through the recorder, with openskp's own builder as the shadow for the zip */
function runTexRecorder(calls: TexCall[]): { ids: number[]; md: Uint8Array; file: Uint8Array } {
  const rec = new VffRecorder(openskp.createVff() as unknown as Shadow);
  const mats = new Map<string, number>();
  const lays = new Map<string, number>();
  const ids: number[] = [];
  for (const c of calls) {
    if ("tex" in c) {
      const id = rec.addTextureMaterial(c.tex, pngOf(c.w, c.h, c.rgb), c.path, c.height, c.width, c.opacity);
      mats.set(c.tex, id);
      ids.push(id);
    } else if ("rgba" in c) {
      const id = rec.addMaterial(c.material, c.rgba);
      mats.set(c.material, id);
      ids.push(id);
    } else if ("face" in c) {
      rec.addFace(c.face, { material: mats.get(c.material), layer: c.layer === undefined ? undefined : lays.get(c.layer), hidden: c.hidden, frontUv: c.pins as any });
    } else if ("layer" in c) {
      const id = rec.addLayer(c.layer, { hidden: c.hidden ?? false });
      lays.set(c.layer, id);
      ids.push(id);
    }
  }
  const md = rec.modelDat();
  return { ids, md, file: rec.toBytes() };
}

const TEX_A: TexCall = { tex: "Brick", w: 4, h: 3, path: "brick.png", height: 12, width: 8, rgb: [200, 90, 40] };
const TEX_B: TexCall = { tex: "Tile", w: 2, h: 2, path: "tile.png", height: 1, width: 1, opacity: 0.5, rgb: [10, 200, 90] };
// pins: three corners, each (x, y, z) with (u, v): a floor (normal +z, and the same floor with its corners turned), a wall, a roof
const floorPins = [[[0, 0, 0], [0, 0]], [[100, 0, 0], [1, 0]], [[100, 100, 0], [1, 1]]];
const floorDown = [[[0, 0, 0], [0, 0]], [[0, 100, 0], [0, 1]], [[100, 100, 0], [1, 1]]];
const wallPins = [[[0, 0, 0], [0, 0]], [[100, 0, 0], [1, 0]], [[100, 0, 50], [1, 0.5]]];
const roofPins = [[[0, 0, 300], [0, 0]], [[100, 0, 330], [1, 0]], [[0, 100, 300], [0, 1]]];
const textureCalls: TexCall[] = [
  { layer: "Walls" },
  TEX_A,
  { material: "Red", rgba: [255, 0, 0] },
  TEX_B,
  { face: [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]], pins: floorPins, material: "Brick", layer: "Walls" },
  { face: [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]], pins: floorDown, material: "Tile" },
  { face: [[0, 0, 0], [100, 0, 0], [100, 0, 50], [0, 0, 50]], pins: wallPins, material: "Brick", hidden: true },
  { face: [[0, 0, 300], [100, 0, 330], [100, 100, 330], [0, 100, 300]], pins: roofPins, material: "Tile" },
];
// a made-up seeded run: quads with three of their corners pinned to random tile positions, over two textures and a layer
const seededTex: TexCall[] = [{ layer: "L" }, { tex: "T0", w: 3, h: 5, path: "t0.png", height: 4, width: 2, rgb: [1, 2, 3] }];
{
  const next = rng(11);
  seededTex.push({ tex: "T1", w: 6, h: 2, path: "t1.jpg", height: 0.5, width: 3.25, rgb: [250, 10, 90] });
  seededTex.push({ material: "C0", rgba: [9, 8, 7] });
  for (let i = 0; i < 120; i++) {
    const ox = Math.floor(next() * 40) * 10;
    const oy = Math.floor(next() * 40) * 10;
    const oz = Math.floor(next() * 5) * 10;
    // a triangle: always planar, and never collinear (its y runs from oy to oy + 9 at the third corner)
    const quad = [
      [ox, oy, oz],
      [ox + 10 + Math.floor(next() * 5), oy, oz + Math.floor(next() * 4)],
      [ox + 12, oy + 9, oz + 2],
    ];
    const pins = [0, 1, 2].map((k) => [quad[k], [next() * 4, next() * 4]]); // unquantised: equal u or v values would make the placement singular
    seededTex.push({ face: quad, pins, material: next() < 0.5 ? "T0" : "T1", layer: next() < 0.3 ? "L" : undefined });
  }
}

for (const [what, calls] of [
  ["two textures, a colour, a layer and faces on a floor (both windings), a wall and a roof", textureCalls],
  ["a seeded run of 120 textured faces over two textures and a colour", seededTex],
] as const) {
  // the guids of both sides come from the same seeded source, reset before each (the shadow draws the model's)
  guidRandom = rng(9);
  const want = runTexOpenskp([...calls]);
  try {
    guidRandom = rng(9);
    const got = runTexRecorder([...calls]);
    check(same(got.md, want.md) && sameIds(got.ids, want.ids), `${what}: model.dat is openskp's to the byte (${want.md.length} bytes) and the handles match`);
    check(same(got.file, want.file), `${what}: the whole .skp file is openskp's to the byte (${want.file.length} bytes)`);
  } catch (err) {
    check(false, `${what}: the recorder and the module gave ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ---- step 2 (operation 8): non-ASCII names. openskp keys its layer, material and definition names by toLowerCase for the clash
// checks and cuts a material's folder to 80 code points; the module folds with Rust's str::to_lowercase (the same strings for
// every code point and every final-sigma context, as the port's sweep showed). Every code point that toLowerCase changes gets a
// clash pair (the character, then its lowercase, as a layer and as a colour material), and named words test the rest: the dotted
// and dotless i, German sharp s and capital sharp s, Greek final sigma, CJK, a combining mark, emoji, a drive letter, and a
// folder cut from 90 code points with non-BMP ones. Model.dat, the handles and the whole file are openskp's to the byte.
const changedChars: string[] = [];
for (let cp = 0; cp <= 0x10ffff; cp++) {
  if (cp >= 0xd800 && cp <= 0xdfff) continue;
  const ch = String.fromCodePoint(cp);
  if (ch.toLowerCase() !== ch) changedChars.push(ch);
}
const namedWords = [
  "İstanbul",
  "istanbul",
  "I",
  "ı",
  "i",
  "ß",
  "ẞ",
  "SS",
  "ΟΔΟΣ",
  "οδος",
  "ΣΑΣ",
  "σας",
  "ΑΣ Β",
  "Straße",
  "STRASSE",
  "建筑",
  "建筑2",
  "é",
  "é",
  "🏠 House",
  "🏠 house",
  "C:Ωmega",
  "c:ωmega",
  "ＡＢＣ",
  "ａｂｃ",
  "é".repeat(90),
  "É".repeat(90),
  "😀".repeat(50) + "A",
  "😀".repeat(50) + "a",
  "Ωμέγα ".repeat(20),
];
const nameCalls: Call[] = [];
for (const ch of [...changedChars, ...namedWords]) {
  const low = ch.toLowerCase();
  nameCalls.push({ layer: ch }, { layer: low });
  nameCalls.push({ material: ch, rgba: [(ch.length * 37) % 256, 90, 200] }, { material: low, rgba: [10, 20, 30] });
}
for (const [what, list] of [["every code point toLowerCase changes, as a clash pair, and named words", nameCalls]] as const) {
  guidRandom = rng(9);
  const want = runOpenskp([...list]);
  try {
    const got = runRecorder([...list]);
    check(same(got.md, want.md) && sameIds(got.ids, want.ids), `${what}: model.dat is openskp's to the byte (${want.md.length} bytes, ${changedChars.length} code points) and the handles match`);
    guidRandom = rng(9);
    const wantFile = openskp.createVff();
    for (const c of list) ("layer" in c ? wantFile.addLayer(c.layer, { hidden: c.hidden ?? false }) : wantFile.addMaterial(c.material, c.rgba, c.opacity));
    const wantBytes = wantFile.toBytes();
    guidRandom = rng(9);
    const rec = new VffRecorder(openskp.createVff() as unknown as Shadow);
    for (const c of list) ("layer" in c ? rec.addLayer(c.layer, { hidden: c.hidden ?? false }) : rec.addMaterial(c.material, c.rgba, c.opacity));
    check(same(rec.toBytes(), wantBytes), `${what}: the whole .skp file is openskp's to the byte`);
  } catch (err) {
    check(false, `${what}: the recorder and the module gave ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ---- step 3 (operation 8): construction points on the root (write.ts's guide points: a 3D locus, a 2D locus at its layer's
// elevation). openskp's addConstructionPoint (addGuidePoint on the root's editor) writes each point's record in the guide points
// pool, its id in the order list, and grows the root's bounds. Made-up drawings: points alone, on a layer, hidden, beside faces
// and layers, and 800 seeded points (a few with -0 coordinates, repeats, and bounds growing both ways): model.dat and the whole
// file are openskp's to the byte, the handles too. A point inside a definition is refused (NotRouted).
type PtCall =
  | { layer: string; hidden?: boolean }
  | { point: number[]; layer?: string; hidden?: boolean }
  | { face: number[][]; layer?: string }
  | { material: string; rgba: number[] };

function runPtOpenskp(calls: PtCall[]): { ids: number[]; md: Uint8Array; file: Uint8Array } {
  const b = openskp.createVff();
  const lays = new Map<string, number>();
  const ids: number[] = [];
  for (const c of calls) {
    if ("point" in c) b.addConstructionPoint(c.point as any, { layer: c.layer === undefined ? undefined : lays.get(c.layer), hidden: c.hidden });
    else if ("face" in c) b.addFace(c.face as any, { layer: c.layer === undefined ? undefined : lays.get(c.layer) });
    else if ("rgba" in c) ids.push(b.addMaterial(c.material, c.rgba) as number);
    else {
      const id = b.addLayer(c.layer, { hidden: c.hidden ?? false }) as number;
      lays.set(c.layer, id);
      ids.push(id);
    }
  }
  const file = b.toBytes();
  return { ids, md: modelDatOf(file), file };
}

function runPtRecorder(calls: PtCall[]): { ids: number[]; md: Uint8Array; file: Uint8Array } {
  const rec = new VffRecorder(openskp.createVff() as unknown as Shadow);
  const lays = new Map<string, number>();
  const ids: number[] = [];
  for (const c of calls) {
    if ("point" in c) rec.addConstructionPoint(c.point, { layer: c.layer === undefined ? undefined : lays.get(c.layer), hidden: c.hidden });
    else if ("face" in c) rec.addFace(c.face, { layer: c.layer === undefined ? undefined : lays.get(c.layer) });
    else if ("rgba" in c) ids.push(rec.addMaterial(c.material, c.rgba));
    else {
      const id = rec.addLayer(c.layer, { hidden: c.hidden ?? false });
      lays.set(c.layer, id);
      ids.push(id);
    }
  }
  const md = rec.modelDat();
  return { ids, md, file: rec.toBytes() };
}

const pointCalls: PtCall[] = [
  { point: [0, 0, 0] },
  { layer: "Guides" },
  { layer: "Hidden guides", hidden: true },
  { point: [10, -5, 2.5], layer: "Guides" },
  { point: [-300, 40, 0], layer: "Hidden guides" },
  { point: [25.4, 25.4, 25.4] },
  { face: [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]], layer: "Guides" },
  { point: [50, 50, 0], layer: "Guides" },
  { point: [50, 50, 0] }, // a repeat: openskp keeps both
  { material: "Red", rgba: [255, 0, 0] },
  { point: [-0, 0, -0], layer: "Guides" },
];
const seededPoints: PtCall[] = [{ layer: "L0" }, { layer: "L1", hidden: true }];
{
  const next = rng(13);
  for (let i = 0; i < 800; i++) {
    const p = [next() * 1000 - 500, next() * 1000 - 500, next() * 40 - 20];
    if (i % 97 === 0) p[0] = -0;
    seededPoints.push({ point: p, layer: next() < 0.5 ? "L0" : next() < 0.5 ? "L1" : undefined, hidden: next() < 0.2 });
  }
}

for (const [what, calls] of [
  ["points alone, on a layer, hidden, beside a face and a colour, and a repeat", pointCalls],
  ["800 seeded points on two layers, some hidden, with -0 coordinates", seededPoints],
] as const) {
  guidRandom = rng(9);
  const want = runPtOpenskp([...calls]);
  try {
    guidRandom = rng(9);
    const got = runPtRecorder([...calls]);
    check(same(got.md, want.md) && sameIds(got.ids, want.ids), `${what}: model.dat is openskp's to the byte (${want.md.length} bytes) and the handles match`);
    check(same(got.file, want.file), `${what}: the whole .skp file is openskp's to the byte (${want.file.length} bytes)`);
  } catch (err) {
    check(false, `${what}: the recorder and the module gave ${err instanceof Error ? err.message : String(err)}`);
  }
}

// a point inside a definition is refused (openskp's definition builder takes it, the replay does not yet)
let refusedPoint = false;
try {
  new VffRecorder().addComponentDefinition("Def", (d) => d.addConstructionPoint([0, 0, 0]));
} catch (err) {
  refusedPoint = err instanceof NotRouted;
}
check(refusedPoint, "the recorder refuses a construction point inside a definition (NotRouted)");

// a textured face whose pins give no placement (all three uvs alike) throws SkpWriteError in openskp before it makes any entity,
// and write.ts leaves that face out: the recorder throws the same error and records nothing, so the file around it is openskp's
// to the byte (a good floor, the degenerate face, a good roof)
{
  const quad = [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]];
  const roof = [[0, 0, 300], [100, 0, 330], [100, 100, 330], [0, 100, 300]];
  const degenerate = [[[0, 0, 0], [0.5, 0.5]], [[100, 0, 0], [0.5, 0.5]], [[100, 100, 0], [0.5, 0.5]]];
  guidRandom = rng(9);
  const b = openskp.createVff();
  const brickOpen = b.addTextureMaterial("Brick", pngOf(4, 3, [200, 90, 40]), "brick.png", 12, 8) as number;
  b.addFace(quad as any, { material: brickOpen, frontUv: floorPins as any });
  let skippedOpen = 0;
  try {
    b.addFace(quad as any, { material: brickOpen, frontUv: degenerate as any });
  } catch (err) {
    if (err instanceof openskp.SkpWriteError) skippedOpen++;
    else throw err;
  }
  b.addFace(roof as any, { material: brickOpen, frontUv: roofPins as any });
  const wantFile = b.toBytes();

  guidRandom = rng(9);
  const rec = new VffRecorder(openskp.createVff() as unknown as Shadow);
  const brick = rec.addTextureMaterial("Brick", pngOf(4, 3, [200, 90, 40]), "brick.png", 12, 8);
  rec.addFace(quad, { material: brick, frontUv: floorPins as any });
  let skipped = 0;
  try {
    rec.addFace(quad, { material: brick, frontUv: degenerate as any });
  } catch (err) {
    if (err instanceof openskp.SkpWriteError) skipped++;
    else throw err;
  }
  rec.addFace(roof, { material: brick, frontUv: roofPins as any });
  const gotFile = rec.toBytes();
  check(skippedOpen === 1 && skipped === 1 && same(gotFile, wantFile), `a degenerate textured face is left out as openskp leaves it (SkpWriteError), and the file is openskp's to the byte (${gotFile.length} bytes)`);
}

// ---- a drawing whose numbers take more than one part of the stream (classicRecord.ts's Stream: 131,072 numbers a part), so the
// module reads faces across a part's end and gives back the parts it has passed: still openskp's model.dat, to the byte
{
  const grid = 90;
  const draw = (b: any): void => {
    const red = b.addMaterial("Red", [255, 0, 0]);
    const at = (i: number, j: number): number[] => [i, j, ((i * 7 + j * 13) % 5) / 10];
    for (let i = 0; i < grid; i++) {
      for (let j = 0; j < grid; j++) {
        b.addFace([at(i, j), at(i + 1, j), at(i + 1, j + 1)], { material: (i + j) % 2 ? red : undefined });
        b.addFace([at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
      }
    }
  };
  const want = openskp.createVff();
  draw(want);
  const rec = new VffRecorder();
  draw(rec);
  check(rec.nums.length > 2 * 131072, `a drawing of ${2 * grid * grid} faces takes ${Math.ceil(rec.nums.length / 131072)} parts of the stream`);
  check(same(rec.modelDat(), modelDatOf(want.toBytes())), "and its model.dat is openskp's, to the byte");
}

const out = process.env.SKP_VFF_OUT;
if (out) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "blank-model.dat"), md1);
  writeFileSync(join(out, "blank.skp"), first.bytes);
  console.log(`wrote ${join(out, "blank-model.dat")}`);
}
console.log(failures === 0 ? "ok: model.dat captured" : `FAIL: ${failures}`);
if (failures) process.exit(1);
