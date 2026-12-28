// Checks the writer's Rust helpers in ifc.wasm (rust/src/vwx_space.rs, guid.rs) against the TypeScript they port, to the bit.
// Run from web/:  npx tsx packages/ifc/src/ifcWriteWasm.check.ts </dev/null
// Probes: signedArea, cleanRing, prismFaces, volumeSpan (vwx's space.ts and spaceVolume.ts), ownUnits, measured and nameOf
// (on a Space built as spaceOf builds one: its parameters' last value of a name wins for text, the first for measured),
// and ifcGuidWith (write.ts) for UUIDs with 32 hex digits, other strings, and random bytes. Seeded made-up inputs with NaN,
// infinities, negative zero, tiny and huge numbers, duplicate and near-duplicate corners, and odd unit names.

import { savedBefore2013 } from "@rodeo.build/vwx/container";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM, facesOf } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import { cleanRing, measured, nameOf, ownUnits, signedArea, F, type Space } from "@rodeo.build/vwx/space";
import { prismFaces, volumeSpan } from "@rodeo.build/vwx/spaceVolume";
import type { Pt, RecordField, RecordValue } from "@rodeo.build/vwx/types";
import { flatTopOf, gatherIfc, gatherIfcSlim, guidPoolFor, writeIfc, ifcGuidWith, ifcValue, layersKey, pictureFormat, prismTriangles, probeIfc, real, unitReal, type IfcInput, type IfcProbeApi, type IfcVersion } from "./write.ts";
import type { BuildLayer, Mesh3D } from "@rodeo.build/vwx/types";
import type { Point } from "./ifcPolygons.ts";
import { wasm } from "./wasm.ts";
import { parseIfc, type IfcMeshFile, type IfcReader } from "./read.ts";

let failures = 0;
let total = 0;
let handed = 0;
const OP_WRITE = 100;
const OP = { signedArea: 40, prismFaces: 41, volumeSpan: 42, cleanRing: 43, ownUnits: 44, measured: 45, nameOf: 46, guid: 47 };

function same(op: number, input: unknown, ts: unknown, what: string): void {
  total++;
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    // a text with an unpaired surrogate cannot be passed in: the TypeScript reads that call (counted as handed)
    if (e instanceof HandedToTypeScript || (e instanceof Error && e.message.startsWith("a string with an unpaired surrogate"))) {
      handed++;
      return;
    }
    throw e;
  }
  if (got === NO_WASM) {
    failures++;
    console.log(`FAIL ${what}: NO_WASM`);
    return;
  }
  const d = differ(got, ts, what);
  if (d) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

/**
 * op 100 against writeIfc: the file's lines, to the bit, and on a mismatch the first differing line of each side. The
 * TypeScript throws on a made-up wall whose start and end are not points (its quantities read them): there the module
 * must hand the input over, which counts as a pass (tsThrew); a module that writes a file where the TypeScript throws fails.
 */
let tsThrew = 0;
let writeCompared = 0;
let writeHanded = 0;
function sameWrite(input: IfcInput, what: string): void {
  total++;
  let ts: string[] | null = null;
  let tsError = "";
  try {
    ts = writeIfc(input);
  } catch (e) {
    tsError = e instanceof Error ? e.message : String(e);
  }
  let got: unknown;
  let handedOver = false;
  try {
    got = wasm.strict(OP_WRITE, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript || (e instanceof Error && e.message.startsWith("a string with an unpaired surrogate"))) handedOver = true;
    else throw e;
  }
  if (ts === null) {
    if (handedOver) {
      tsThrew++;
      handed++;
      return;
    }
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: the TypeScript throws (${tsError.slice(0, 120)}) and the module writes a file`);
    return;
  }
  if (handedOver) {
    handed++;
    writeHanded++;
    return;
  }
  writeCompared++;
  if (got === NO_WASM) {
    failures++;
    console.log(`FAIL ${what}: NO_WASM`);
    return;
  }
  const a = (got as string[]).join("").split("\n");
  const b = ts.join("").split("\n");
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i < a.length || i < b.length) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: line ${i + 1}\n  module: ${(a[i] ?? "(none)").slice(0, 400)}\n  ts:     ${(b[i] ?? "(none)").slice(0, 400)}`);
  }
}

await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
console.log(wasm.inUse() ? "ok   ifc.wasm starts" : "FAIL ifc.wasm does not start");
if (!wasm.inUse()) failures++;

// ---- seeded made-up inputs ----------------------------------------------------------------------------------------
let seed = 4242;
const rnd = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

/** A coordinate in millimetres: mostly small values, sometimes NaN, an infinity, a negative zero or a tiny or huge number. */
function coord(): number {
  const r = rnd();
  if (r < 0.01) return NaN;
  if (r < 0.015) return pick([Infinity, -Infinity]);
  if (r < 0.03) return pick([0, -0, 1e-9, -1e-7, 1e21]);
  return pick([0, 1, 2, 3, -1, -2, 0.5, 1.25, 1000, 2000.5, 3.333333, 4500, -7200.25]) + (rnd() < 0.3 ? rnd() * 1e-3 : 0);
}

/** A ring of 0 to 9 corners: some repeated, some within a thousandth of a millimetre of the one before, sometimes closed. */
function ring(): Pt[] {
  const n = int(10);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (out.length && r < 0.15) out.push({ ...out[out.length - 1] });
    else if (out.length && r < 0.3) out.push({ x: out[out.length - 1].x + 5e-4, y: out[out.length - 1].y - 2e-4 });
    else out.push({ x: coord(), y: coord() });
  }
  if (out.length > 2 && rnd() < 0.3) out.push({ ...out[0] });
  return out;
}
const flat = (r: readonly Pt[]): number[] => r.flatMap((p) => [p.x, p.y]);

const TEXTS = ["", " ", "  Lobby  ", "Room 12", "12", "abc", "1e3", "12.5", "\tPlant\n", "Ünïcode ✓", "Custom"];
const NAME_FIELDS = [F.name, F.nameShown, F.number, "Name", "11_Name", "11_NameDisplay", "Other"];
const KINDS = [undefined, "area", "volume", "number", "choice", "text"];
/** A field value of the kinds a record holds. */
function recordValue(): RecordValue {
  const r = rnd();
  if (r < 0.4) return pick(TEXTS);
  if (r < 0.6) return pick([0, -0, 1, 12.5, NaN, Infinity, 1e21, 2e6, 0.25, -3]);
  return rnd() < 0.5;
}
/** A Space's parameters, some repeated names (the last of a name is what text reads, the first what measured reads). */
function fieldsOf(): RecordField[] {
  const n = 1 + int(8);
  const out: RecordField[] = [];
  for (let i = 0; i < n; i++) {
    const name = pick([...NAME_FIELDS, F.area, F.grossArea, F.volume, F.grossVolume, F.perimeter, F.height]);
    out.push({ name, value: recordValue(), kind: pick(KINDS) } as unknown as RecordField);
  }
  return out;
}

/** A Space as spaceOf makes one from a record's fields: text and numbers from the last of each name, measured from the first. */
function spaceOf(fields: readonly RecordField[]): Space {
  const byName = new Map(fields.map((f): [string, RecordValue] => [f.name, f.value]));
  const value = (field: string): RecordValue | undefined => byName.get(field);
  return {
    id: "probe",
    layerId: "probe",
    format: 0,
    fields,
    has: (field) => byName.has(field),
    value,
    num: (field) => Number(value(field)) || 0,
    text: (field) => String(value(field) ?? ""),
    flag: (field) => value(field) === true,
  } as Space;
}
/** The probe's view of the fields: `{name, value, kind}` each, with the value as the format keeps it. */
const probeFields = (fields: readonly RecordField[]) => fields.map((f) => ({ name: f.name, value: f.value, kind: (f as unknown as { kind?: string }).kind }));

const UNITS: (string | undefined)[] = [undefined, "", "Feet", "feet and inches", "Inches", "Meters", "mm", "Millimeters", "YARDS", "Miles", "m"];

// ---- the probes ---------------------------------------------------------------------------------------------------
for (let i = 0; i < 1200; i++) {
  const r = ring();
  same(OP.signedArea, flat(r), signedArea(r), `signedArea #${i}`);
}
for (let i = 0; i < 800; i++) {
  const r = ring();
  const c = cleanRing(r);
  same(OP.cleanRing, flat(r), flat(c), `cleanRing #${i}`);
}
for (let i = 0; i < 1200; i++) {
  const r = ring();
  const z0 = pick([0, 0, 1000, -2500.5, coord(), NaN]);
  const z1 = pick([3000, 0, -1, 2600.25, coord(), Infinity, NaN]);
  same(OP.prismFaces, [flat(r), z0, z1], prismFaces(r, z0, z1), `prismFaces #${i}`);
}
for (let i = 0; i < 600; i++) {
  const floor = pick([0, -0, 1000, coord(), NaN]);
  const height = pick([0, -0, 2700, -1, coord(), Infinity, NaN, 1e-9]);
  same(OP.volumeSpan, [floor, height], volumeSpan(floor, height), `volumeSpan #${i}`);
}
for (const u of UNITS) same(OP.ownUnits, u, ownUnits(u), `ownUnits ${JSON.stringify(u)}`);
for (let i = 0; i < 1000; i++) {
  const fields = fieldsOf();
  const sp = spaceOf(fields);
  const units = pick(UNITS);
  const field = pick([F.area, F.grossArea, F.volume, F.grossVolume, F.perimeter, "Other", F.height]);
  same(OP.measured, { fields: probeFields(fields), field, units: units ?? null }, measured(sp, field, units), `measured ${field} #${i}`);
  same(OP.nameOf, { fields: probeFields(fields) }, nameOf(sp), `nameOf #${i}`);
}
// the GlobalId: a UUID's 32 hex digits (any case, dashed or not), other strings, and random bytes
const HEX = "0123456789abcdefABCDEF";
for (let i = 0; i < 400; i++) {
  let uuid: string | undefined;
  const r = rnd();
  if (r < 0.4) uuid = Array.from({ length: 32 }, () => HEX[int(HEX.length)]).join("");
  else if (r < 0.7) {
    const h = Array.from({ length: 32 }, () => HEX[int(16)]).join("");
    uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  } else if (r < 0.8) uuid = pick(["", "x", "room-1", "abc"]);
  else uuid = undefined;
  const bytes = new Uint8Array(16).map(() => int(256));
  same(OP.guid, { uuid: uuid ?? null, bytes }, ifcGuidWith(uuid, bytes), `ifcGuidWith #${i}`);
}

// ---- slice 6c: the writer's helpers and frame (ops 48 to 65), against write.ts ------------------------------------
const PICTURE_BYTES = [
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a],
  [0xff, 0xd8, 0xff, 0xe0],
  [0x00, 0x11, 0x22],
  [0x89, 0x50, 0x4e],
  [],
];
function bytesOf(): Uint8Array {
  const base = pick(PICTURE_BYTES);
  return new Uint8Array([...base, ...Array.from({ length: int(40) }, () => int(256))]);
}
function f32(n: number, nanish = false): Float32Array {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = nanish ? coord() : pick([0, 1, -1, 2.5, 1000, -3.25, 1e-3, 7777.7, 12345.678]) + (rnd() < 0.2 ? rnd() : 0);
  return a;
}
/** A mesh as the gathering gives one: typed triangles (sometimes not a multiple of 9, with NaN and infinities), uvs that
 * may or may not match them, the colours and opacities the writer keys styles by, and a texture with its clamps. */
function mesh3d(): Mesh3D {
  const n = int(5);
  const tris = f32(n * 9 + (rnd() < 0.1 ? int(4) : 0), rnd() < 0.2);
  const uvs = rnd() < 0.6 ? f32(n * 6 + (rnd() < 0.2 ? 2 : 0)) : rnd() < 0.5 ? undefined : f32(int(20));
  return {
    objectId: pick(["o1", "o2", "x"]),
    layerId: "L1",
    classIndex: 0,
    triangles: tris,
    edges: new Float32Array(0),
    color: pick(["#1a2b3c", "#FFFFFF", "#000000", "#ff8800", "#zz0000", "", "#", "#-1ab", "#12", "red", "#00ff00"]),
    opacity: pick([1, 0.5, 0, 0.25, NaN, 1.2, -0.3, 0.123456789]),
    texture: pick([0, 1, 2, -1, 3.5]),
    uvs,
    textureClamp: rnd() < 0.3 ? { u: rnd() < 0.5, v: rnd() < 0.5 } : undefined,
    partId: rnd() < 0.3 ? "p1" : undefined,
    insertId: rnd() < 0.2 ? "i1" : undefined,
  } as unknown as Mesh3D;
}
/** A gathered input for the frame: the version, a file name (dots, none, empty, non-ASCII), a time, a pool of GUID bytes,
 * textures with and without pictures, meshes, and no Spaces (their rings are checked with the Space probes). */
function ifcInput(version: IfcVersion): IfcInput {
  const resources = Array.from({ length: int(4) }, (_, i) => ({
    index: i + 1,
    kind: pick(["texture", "texture", "other"]),
    name: "t",
    folder: "",
    preview: null,
    previewMime: "",
    image: rnd() < 0.8 ? bytesOf() : undefined,
  }));
  return {
    version,
    fileName: pick(["plan.vwx", "Model", "house.v2.vwx", "", "x..y", "naïve ✓.ifc", ".hidden", "a.b.c.vwx", "very".repeat(40) + ".vwx"]),
    nowMs: pick([0, 1700000000123, -5000, 1e12 + 7]),
    layerIds: [],
    units: "Millimeters",
    layers: [],
    stories: [],
    resources: resources as unknown as IfcInput["resources"],
    meshes: Array.from({ length: int(3) }, () => mesh3d()),
    layerObjects: [],
    gridLines: [],
    spacesOn: [],
    entries: [],
    guidPool: Uint8Array.from({ length: 16 * 60 }, () => int(256)),
  };
}
const VERSIONS: IfcVersion[] = ["2x3", "4", "4x3"];
/** The probe's view of a TypeScript writer run: its lines written so far and what its step returned. */
const probeRun = (input: IfcInput, step: (api: IfcProbeApi) => unknown) => probeIfc(input, step);

// the helpers (ops 49 to 56, against the exports of write.ts)
for (let i = 0; i < 300; i++) {
  const b = bytesOf();
  same(49, { bytes: b }, pictureFormat(b), `pictureFormat #${i}`);
}
for (let i = 0; i < 300; i++) {
  const layers = Array.from({ length: int(4) }, () => ({ name: pick(["Wall", "Core", "", "a:b", "Ünï"]), start: coord(), thickness: pick([100, 12.5, 0, -0, 1e21, NaN]) }));
  same(50, { layers }, layersKey(layers as unknown as BuildLayer[]), `layersKey #${i}`);
}
for (let i = 0; i < 400; i++) {
  const pieces = Array.from({ length: int(3) }, () => mesh3d());
  const thickness = pick([0, 200, 100.005, 99.99, NaN, 12]);
  const elevation = pick([0, 3000, -1500.25, NaN]);
  same(51, { pieces: pieces.map((m) => ({ triangles: m.triangles })), thickness, elevation }, flatTopOf(pieces, thickness, elevation), `flatTopOf #${i}`);
}
for (let i = 0; i < 600; i++) {
  const v = pick([0, -0, 1e-13, 0.5, -0.99999999999999, 0.70710678118, 1e21, NaN, Infinity, -2.5e-7, 12.34565, 1.00005, 0.00005, 123456.78901234]);
  same(52, v, unitReal(v), `unitReal ${v}`);
  same(53, v, real(v), `real ${v}`);
  same(54, v, real(v, true), `real(v, true) ${v}`);
}
for (let i = 0; i < 300; i++) {
  const kind = pick([undefined, "other", "text"]);
  const value = pick<RecordValue>(["", "Lobby", "x'y\\z", "Ünïcode ✓", true, false, 0, -0, 12.5, NaN, Infinity, 1e21, 2e-9, 3]);
  same(55, { field: { name: "f", kind, value } }, ifcValue({ name: "f", kind, value } as unknown as RecordField), `ifcValue #${i}`);
}
for (let i = 0; i < 300; i++) {
  const ring = Array.from({ length: int(7) }, () => ({ x: coord(), y: coord() }));
  const z0 = pick([0, 0, 1000, -2500.5, coord()]);
  const z1 = pick([3000, 2600.25, 0, -1, coord()]);
  same(56, { ring, z0, z1 }, prismTriangles(ring, z0, z1), `prismTriangles #${i}`);
}

// the frame (op 48) and the steps of the writer (ops 57 to 65), each against writeIfc's own lines before and after
for (let i = 0; i < 90; i++) {
  const version = VERSIONS[i % 3];
  const input = ifcInput(version);
  const ts = probeRun(input, () => null);
  same(48, { ifc: input }, { result: null, lines: ts.lines }, `frame ${version} #${i}`);
  const m = input.meshes[0] ?? mesh3d();
  const pic = { bytes: bytesOf(), format: pick(["PNG", "JPEG"] as const) };
  same(57, { ifc: input, mesh: m }, probeRun(input, (api) => api.styleOf(m)), `styleOf ${version} #${i}`);
  same(58, { ifc: input, mesh: m, picture: pic }, probeRun(input, (api) => api.texturedStyleOf(m, pic)), `texturedStyleOf ${version} #${i}`);
  const elevation = pick([0, 3000, -1500.25]);
  const dx = pick([0, 100, -2.5]);
  const dy = pick([0, -40, 1e-5]);
  const turn = pick([0, Math.PI / 2, 0.3, -1.1]);
  const blob = "#7";
  same(59, { ifc: input, mesh: m, elevation, dx, dy, turn, blob }, probeRun(input, (api) => api.texturedSet(m, elevation, dx, dy, turn, blob)), `texturedSet ${version} #${i}`);
  const t = Array.from({ length: int(4) * 9 + (rnd() < 0.2 ? int(5) : 0) }, () => (rnd() < 0.1 ? NaN : pick([0, 1, 1, 2.5, 100, -3.25, 1e-5, 4e3]) + (rnd() < 0.3 ? rnd() * 1e-3 : 0)));
  same(61, { ifc: input, t, elevation, dx, dy, turn }, probeRun(input, (api) => api.tessellate(t, elevation, dx, dy, turn)), `tessellate ${version} #${i}`);
  const npts = 1 + int(7);
  const pts: Point[] = Array.from({ length: npts }, () => [real(coord(), true), real(coord(), true), real(coord(), true)] as Point);
  const coords = pts.map((p) => `(${real(p[0])},${real(p[1])},${real(p[2])})`);
  const corners = Array.from({ length: int(5) }, () => [1 + int(npts), 1 + int(npts), 1 + int(npts)]);
  same(60, { ifc: input, coords, corners, pts }, probeRun(input, (api) => api.faceSet(coords, corners, pts)), `faceSet ${version} #${i}`);
  const uuid = pick<string | undefined>(["0123456789abcdef0123456789ABCDEF", "room-1", "", undefined]);
  same(62, { ifc: input, uuid: uuid ?? null }, probeRun(input, (api) => api.guidFor(uuid)), `guidFor ${version} #${i}`);
  const guid = "0Ab_$cdefghijklmnopqrstu";
  same(63, { ifc: input, guid }, probeRun(input, (api) => api.root(guid)), `root ${version} #${i}`);
  same(64, { ifc: input, entity: "IFCTEST(1)" }, probeRun(input, (api) => api.add("IFCTEST(1)")), `add ${version} #${i}`);
  same(65, { ifc: input }, probeRun(input, (api) => api.repType), `repType ${version} #${i}`);
}

// the public samples: every IfcInput gatherIfc makes from a document (openVwx on each sample, every STRIDE-th one, under
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively), each version, with a fixed GUID pool; the frame, and the
// steps on the first meshes (their styles, tessellations, and textured pieces where a picture is there)
const SAMPLE_STRIDE = Math.max(1, Number(process.env.IFC_SAMPLE_STRIDE ?? 3));
function vwxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return vwxFiles(p);
    // a file saved before 2013 is one Rodeo refuses: left out
    return e.name.toLowerCase().endsWith(".vwx") && !savedBefore2013(readFileSync(p)) ? [p] : [];
  });
}
const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
let sampleCount = 0;
let sampleInputs = 0;
let sampleMeshes = 0;
let sampleTextured = 0;
if (existsSync(SAMPLES)) {
  const files = vwxFiles(SAMPLES).sort();
  for (let f = 0; f < files.length; f += SAMPLE_STRIDE) {
    const path = files[f];
    sampleCount++;
    const name = basename(path);
    const doc = openVwx(new Uint8Array(readFileSync(path)), name).doc;
    const layerIds = new Set(doc.layers().filter((l) => l.kind === "design").map((l) => l.id));
    for (const version of VERSIONS) {
      const input = gatherIfc(doc, layerIds, name, new Date(1700000000000), version, Uint8Array.from({ length: 16 * 400 }, () => int(256)));
      sampleInputs++;
      same(48, { ifc: input }, probeRun(input, () => null), `frame ${version} ${name}`);
      for (const m of input.meshes.slice(0, 3)) {
        sampleMeshes++;
        same(57, { ifc: input, mesh: m }, probeRun(input, (api) => api.styleOf(m)), `styleOf ${version} ${name}`);
        same(61, { ifc: input, t: m.triangles, elevation: 0, dx: 0, dy: 0, turn: 0 }, probeRun(input, (api) => api.tessellate(m.triangles, 0, 0, 0, 0)), `tessellate ${version} ${name}`);
      }
      const textured = input.meshes.find((m) => m.uvs && m.texture > 0);
      const picRes = input.resources.find((r) => r.image && pictureFormat(r.image));
      if (textured && picRes?.image) {
        sampleTextured++;
        const pic = { bytes: picRes.image, format: pictureFormat(picRes.image) as "PNG" | "JPEG" };
        same(58, { ifc: input, mesh: textured, picture: pic }, probeRun(input, (api) => api.texturedStyleOf(textured, pic)), `texturedStyleOf ${version} ${name}`);
        same(59, { ifc: input, mesh: textured, elevation: 0, dx: 0, dy: 0, turn: 0, blob: "#7" }, probeRun(input, (api) => api.texturedSet(textured, 0, 0, 0, 0, "#7")), `texturedSet ${version} ${name}`);
      }
    }
  }
  console.log(`${sampleCount} public samples, ${sampleInputs} gathered inputs (stride ${SAMPLE_STRIDE}), ${sampleMeshes} meshes stepped, ${sampleTextured} textured pieces`);
} else {
  console.log("skip the public samples: no ~/Desktop/openvwx-scratch/version-samples/vwx here");
}

// ---- slice 6d: the identities and the Space API (ops 66 to 78), against write.ts -----------------------------------------
// made-up entries (objects, records with NNA_TIfc identities, "IFC" and "IFC whole" records with kept GlobalIds and
// classes, predefined types, texts with every kind of character), made-up meshes that file the pieces, and the public
// samples' own entries. Each probe asks the same ids in the same order from one writer, so the GUID pool carries on.
const ID_NAMES = ["NNA_TIfcSpace", "NNA_TIfcWall", "NNA_TIfcBeam", "NNA_TIfcStair", "NNA_TIfcRoof", "NNA_TIfcGrid", "NNA_TIfcDoor",
  "NNA_TIfcWindow", "NNA_TIfcSlab", "NNA_TIfcMember", "NNA_TIfcFlowSegment", "NNA_TIfcFurniture", "NNA_TIfc", "NNA_TIfc1", "nna_tifcwall", "NNA_TIfcSpace2"];
const RECORD_NAMES = [...ID_NAMES, "IFC", "IFC", "IFC", "IFC whole", "IFC whole", "Pset", "Dims", "", "Other"];
const IDS_GUIDS = ["0Ab_$cdefghijklmnopqrstu", "3xYz_$0123456789abcdefgh", "1234567890123456789012", "4bad", "0AB_$CDEFGHIJKLMNOPQRSTU", "0Ab_$cdefghijklmnopqrstuv"];
const UUIDS = ["0123456789abcdef0123456789ABCDEF", "room-1", "", "guid", "0123456789abcdef0123456789abcdeg", "0123456789ABCDEF0123456789abcdef"];
const CLASS_TEXTS = ["IFCWALL", "IFCWALLSTANDARDCASE", "ifcslabelementedcase", "IFCDOOR", "IFCFURNITURE", "IFCPUMP", "IFCBOILER", "IFCSTAIRFLIGHT", "IFCSPACE", "IFCBOGUS", "", "IFCROOF", "IFCRAMPFLIGHT", "IFCDUCTFITTINGSTANDARDCASE", "IFCSTAIR", "IFCCOVERINGXSTANDARDCASE"];
const PREDEFINED_TEXTS = ["NOTDEFINED", "USERDEFINED", "SOLIDWALL", "STANDARD", "SLAB_ON_GRADE", "ROOF", "FLIGHT", "DOOR", "", "SPACE", "STRAIGHT", "NOTKNOWN"];
const TEXTS_KEPT = ["", " ", "Lobby", "Wall \"A\"", "back\\slash", "Ünïcode ✓", "x".repeat(300), "tab\tnew\nline", "'quoted'", "IFCWALL", "STAIR"];
const FIELD_NAMES = ["GlobalId", "GlobalId", "Class", "Class", "Name", "Description", "ObjectType", "PredefinedType", "ShapeType", "Tag", "IFC_UUID", "Other", "Mass", "Area", "__proto__"];
const KIND_TEXTS = [undefined, "other", "area", "text"];

function identRecord(): { name: string; fields: { name: string; kind?: string; value: RecordValue }[] } {
  const name = pick(RECORD_NAMES);
  const fields = Array.from({ length: int(7) }, () => {
    const field = pick(FIELD_NAMES);
    const value: RecordValue =
      field === "GlobalId" ? pick([...IDS_GUIDS, pick(TEXTS_KEPT)]) :
      field === "Class" ? pick(CLASS_TEXTS) :
      field === "PredefinedType" || field === "ShapeType" ? pick(PREDEFINED_TEXTS) :
      field === "IFC_UUID" ? pick(UUIDS) :
      rnd() < 0.15 ? pick([NaN, 3, true, false, 0, -0, 12345.678912, -2.5e-7, 1e21, 0.00004, Infinity]) : pick(TEXTS_KEPT);
    const kind = pick(KIND_TEXTS);
    return kind === undefined ? { name: field, value } : { name: field, kind, value };
  });
  if (rnd() < 0.3) fields.push({ name: "GlobalId", value: pick(IDS_GUIDS) });
  return { name, fields };
}

/** Made-up entries and meshes for the identity probes: `count` objects with records, wall and slab information. */
function identityInput(version: IfcVersion, count: number): { input: IfcInput; ids: string[] } {
  const ids = Array.from({ length: count }, (_, i) => `o${i}`);
  const layers = ["L1", "L2"];
  const entries = ids.map((id) => {
    const parent = rnd() < 0.5 ? null : pick(ids);
    const object = rnd() < 0.1 ? null : { id, parentId: parent, type: pick([68, 1, 0, 68]), insertion: pick([null, undefined, false, true, ""]) };
    return {
      id,
      object,
      records: Array.from({ length: int(4) }, () => identRecord()),
      // a WallInfo always has its control line, top, bottom and style, and its layers only when they chain and add up to its
      // thickness (vwx types.ts): the made-up one is such a wall, of one layer
      wall: rnd() < 0.2 ? { start: { x: 0, y: 0 }, end: { x: 1000, y: 0 }, thickness: 100, top: 2500, bottom: 0, style: null, layers: [{ name: "", thickness: 100, start: 50, end: -50 }] } : null,
      slab: rnd() < 0.15 ? { thickness: 200 } : null,
    };
  });
  const meshes = Array.from({ length: int(6) }, () => {
    const triangles = Float32Array.from({ length: pick([0, 8, 9, 18, 27, 36]) }, () => coord());
    return {
      objectId: pick(ids),
      layerId: pick([...layers, "L9"]),
      triangles,
      uvs: undefined,
      color: pick(["#ff0000", "#00ff00", ""]),
      opacity: 1,
      texture: 0,
      textureClamp: { u: rnd() < 0.5, v: false },
      partId: pick([undefined, undefined, pick(ids)]),
      insertId: pick([undefined, undefined, "", pick(ids)]),
    };
  });
  const input = {
    version,
    fileName: "plan.vwx",
    nowMs: 1700000000123,
    layerIds: layers,
    units: "Millimeters",
    layers: [],
    stories: [],
    resources: [],
    meshes,
    layerObjects: layers.map((layerId) => ({ layerId, objects: [] })),
    gridLines: [],
    spacesOn: [],
    entries,
    guidPool: Uint8Array.from({ length: 16 * 400 }, () => int(256)),
  } as unknown as IfcInput;
  return { input, ids };
}

/** The identity probes on one input: each op asked for every id (and the kept records of each name), against the TypeScript. */
function identityProbes(input: IfcInput, ids: string[], tag: string): void {
  const place = pick(["$", "#7", ""]);
  same(66, { ifc: input, ids }, probeRun(input, (api) => ids.map((id) => [api.vwEntityOf(id), api.vwClassOf(id)])), `vwEntityOf+vwClassOf ${tag}`);
  same(67, { ifc: input, ids }, probeRun(input, (api) => ids.map((id) => api.vwGuidOf(id))), `vwGuidOf ${tag}`);
  same(68, { ifc: input, ids }, probeRun(input, (api) => ids.map((id) => api.keptGuid(id))), `keptGuid ${tag}`);
  for (const recordName of ["IFC", "IFC whole", "NNA_TIfcWall", "Pset"]) {
    same(69, { ifc: input, ids, recordName }, probeRun(input, (api) => ids.map((id) => api.keptFieldsOf(id, recordName))), `keptFieldsOf ${recordName} ${tag}`);
  }
  const values = [...CLASS_TEXTS, "IFCWALL", undefined, null, 3, true, "IFCWALLSTANDARDCASEX", "ifcdoor", "IFCSPACE"];
  same(70, { ifc: input, values }, probeRun(input, (api) => values.map((v) => api.keptClassOf(v))), `keptClassOf ${tag}`);
  same(71, { ifc: input, ids }, probeRun(input, (api) => ids.map((id) => api.keptClass(id))), `keptClass ${tag}`);
  const cases = Array.from({ length: 12 }, () => {
    const kept = rnd() < 0.2 ? null : Object.fromEntries(Array.from({ length: int(4) }, () => [pick(["PredefinedType", "ShapeType", "ObjectType", "Tag", "Name"]), pick(PREDEFINED_TEXTS)]));
    return { entity: pick([null, "IFCWALL", "IFCROOF", "IFCSTAIR", "IFCDOOR", "IFCBUILDINGELEMENTPROXY", "IFCSLAB", "IFCSPACE", "IFCFURNITURE", "IFCRAMPFLIGHT", ""]), tokens: pick([[], [".NOTDEFINED."], ["$", "$"], ["$", "$", "$", "$", "$", "$", "$", "$"], [".NOTDEFINED.", "$"]]), kept };
  });
  same(72, { ifc: input, cases }, probeRun(input, (api) => cases.map((c) => api.keptInTokens(c.entity, [...c.tokens], c.kept))), `keptInTokens ${tag}`);
  same(73, { ifc: input, ids }, probeRun(input, (api) => ids.map((id) => api.keptWholeOf(id))), `keptWholeOf ${tag}`);
  same(74, { ifc: input, ids }, probeRun(input, (api) => ids.map((id) => api.onceKeyOf(id))), `onceKeyOf ${tag}`);
  same(75, { ifc: input, ids, place }, probeRun(input, (api) => ids.map((id) => api.wholeElementOf(id, place))), `wholeElementOf ${tag}`);
  same(76, { ifc: input, ids }, probeRun(input, (api) => ids.map((id) => api.guidOf(id))), `guidOf ${tag}`);
  same(77, { ifc: input }, probeRun(input, (api) => api.pieceState()), `pieceState ${tag}`);
}

/** The Space API on made-up fields: has, value, num, text and flag, the last field of a repeated name, with every kind of value. */
function spaceApiProbe(): void {
  for (let i = 0; i < 300; i++) {
    const fields = Array.from({ length: int(6) }, () => ({ name: pick(["a", "a", "b", "Area", "11_Name", "__proto__", "constructor", "Ünï"]), kind: pick(KIND_TEXTS), value: pick<RecordValue>([NaN, Infinity, -0, 0, "", " 12.5 ", "abc", "1e3", true, false, 7, "Lobby ✓", "\tx\n", -2.5]) }));
    const calls = Array.from({ length: 8 }, () => ({ method: pick(["has", "value", "num", "text", "flag"]), name: pick(["a", "b", "Area", "11_Name", "missing", "__proto__", "constructor"]) }));
    const input = { fields: probeFields(fields as unknown as RecordField[]), calls };
    const ifc = { ifc: null };
    const ts = probeIfc({ version: "4", fileName: "", nowMs: 0, layerIds: [], units: undefined, layers: [], stories: [], resources: [], meshes: [], layerObjects: [], gridLines: [], spacesOn: [], entries: [], guidPool: null } as unknown as IfcInput, (api) => calls.map((c) => api.spaceCall(fields as unknown as RecordField[], c.method as "has", c.name))).result;
    same(78, input, ts, `spaceApi #${i}`);
    void ifc;
  }
}

// ---- slice 6d part 2: property sets, quantities, layer sets, types, fields and door and window parts (ops 79 to 90) ----
const PARAM_NAMES = ["JambDepth", "JambWidth", "DoorThickness", "Configuration", "SwingOperation", "SwingHingeSide", "SwingDirection", "SashOperation", "HingeDirection", "FireRating", "IsExternal", "IDPrefix", "IDLabel", "IDSuffix", "Other"];
const PARAM_TEXTS = ["Swing", "Single", "Left", "Right", "In", "Out", "Casement", "", " ", "F90", "Ünï ✓", "x'y\\z", "D", "01", " 12 ", "\uD800x"];
const PARAM_NUMS = [100, 0, -5, NaN, Infinity, -Infinity, 1e306, 2.5, 1e21, 50, 1000.00005];
const THICK = [100, 12.5, 0, -0, 1e21, NaN, Infinity, -Infinity, 1e-7, 2.5e-9, 1e306, 1e305, 0.5, -3];
const OFFSETS = [0, -1500.5, NaN, Infinity, 1e306, 2.5];
const SET_KEYS = ["Wall/100", "Wall/100", "Slab", "x'y\\z", "Wall/Component", "Ünï", "k".repeat(60)];
const SET_NAMES = ["Wall", "", "Ünï ✓", "a'b\\c", "Slab", "Core"];
const paramValue = (): RecordValue => {
  const r = rnd();
  return r < 0.45 ? pick(PARAM_TEXTS) : r < 0.85 ? pick(PARAM_NUMS) : pick([true, false]);
};
const paramFields = (n: number) => Array.from({ length: n }, () => ({ name: pick(PARAM_NAMES), kind: pick(KIND_TEXTS), value: paramValue() }));
function paramRecord(): { name: string; parametric: boolean; fields: { name: string; kind?: string; value: RecordValue }[] } {
  return { name: pick(["Door", "Window", "Wall", "Pset"]), parametric: rnd() < 0.85, fields: paramFields(int(12)) };
}
/** A door or window record with the settings the writer names (a swing door, or a casement), with fields of random values. */
function settingRecord(): { name: string; parametric: boolean; fields: { name: string; kind?: string; value: RecordValue }[] } {
  const door = rnd() < 0.5;
  const fields: { name: string; kind?: string; value: RecordValue }[] = [
    { name: "Configuration", value: door ? "Swing" : "Casement" },
    { name: door ? "SwingOperation" : "SashOperation", value: pick(["Single", "Casement", "Double"]) },
    { name: "SwingHingeSide", value: pick(["Left", "Right"]) },
    { name: "SwingDirection", value: pick(["In", "Out"]) },
    { name: "HingeDirection", value: pick([false, true]) },
    { name: "DoorThickness", value: pick([50, 0, -1, NaN]) },
    { name: "JambDepth", value: pick([100, 0, NaN, 2.5]) },
    { name: "JambWidth", value: pick([50, Infinity, -3, 12]) },
    { name: "FireRating", value: pick(["", " 60 ", "F90", "\uD800"]) },
    { name: "IsExternal", value: pick([true, false, "yes"]) },
    { name: "IDPrefix", value: "D" },
    { name: "IDLabel", value: pick(["01", "", " x "]) },
    ...paramFields(int(4)),
  ];
  return { name: door ? "Door" : "Window", parametric: true, fields: fields.filter(() => rnd() < 0.9) as { name: string; kind?: string; value: RecordValue }[] };
}
/** The made-up entries of the property-set probes: identity records, parametric records and the door and window settings. */
function setsInput(version: IfcVersion, count: number): { input: IfcInput; ids: string[] } {
  const { input, ids } = identityInput(version, count);
  for (const e of input.entries) {
    e.records = Array.from({ length: int(5) }, () => (rnd() < 0.4 ? identRecord() : rnd() < 0.5 ? paramRecord() : settingRecord())) as unknown as typeof e.records;
  }
  return { input, ids };
}
/** A probe's result with the lines the calls added after the frame's end (the seam's linesFrom). */
const withAdded = (api: IfcProbeApi, f: () => unknown) => {
  const base = api.lineCount();
  const result = f();
  return { result, added: api.linesFrom(base) };
};
const runSets = (input: IfcInput, f: (api: IfcProbeApi) => unknown) => probeRun(input, (api) => withAdded(api, () => f(api))).result;

/** Ops 79 to 90 on one input: each method for every id (or each case), in order, against the TypeScript. */
function setsProbes(input: IfcInput, ids: string[], tag: string): void {
  const cases79 = Array.from({ length: 1 + int(4) }, () => ({ objectId: pick(ids), element: pick(["#5", "#12", "", "$"]) }));
  same(79, { ifc: input, cases: cases79 }, runSets(input, (api) => cases79.map((c) => api.propertySets(c.objectId, c.element))), `propertySets ${tag}`);
  const cases80 = Array.from({ length: 1 + int(4) }, () => ({ entity: pick(["IFCQUANTITYAREA", "IFCQUANTITYLENGTH"]), name: pick(["NetArea", "Width"]), value: pick(["1.", "2.5", "0.", "-3.25", "1.E+21"]) }));
  same(80, { ifc: input, cases: cases80 }, runSets(input, (api) => cases80.map((c) => api.quantity(c.entity, c.name, c.value))), `quantity ${tag}`);
  const cases81 = Array.from({ length: 2 + int(6) }, () => ({ name: pick(SET_NAMES), thickness: pick(THICK) }));
  same(81, { ifc: input, cases: cases81 }, runSets(input, (api) => cases81.map((c) => api.layerSetOf(c.name, c.thickness))), `layerSetOf ${tag}`);
  const cases82 = Array.from({ length: 1 + int(3) }, () => ({
    name: pick(SET_NAMES),
    axis: pick(["AXIS2", "AXIS3"]),
    offset: pick(OFFSETS),
    layers: Array.from({ length: int(5) }, () => ({ name: pick(["", "Core", "Ünï", "x'y", "Component", "\uD800"]), start: coord(), thickness: pick(THICK) })),
  }));
  same(82, { ifc: input, cases: cases82 }, runSets(input, (api) => cases82.map((c) => api.componentSetOf(c.name, c.layers as never, c.axis as "AXIS2", c.offset))), `componentSetOf ${tag}`);
  const cases83 = Array.from({ length: 3 + int(5) }, () => ({ key: pick(SET_KEYS), withSet: rnd() < 0.5 }));
  same(83, { ifc: input, cases: cases83 }, runSets(input, (api) => cases83.map((c) => api.typeFor(c.key, c.withSet))), `typeFor ${tag}`);
  same(84, { ifc: input, ids }, runSets(input, (api) => ids.map((id) => api.fieldsOf(id))), `fieldsOf ${tag}`);
  const cases85 = Array.from({ length: 2 + int(6) }, () => ({ fields: probeFields(paramFields(int(6)) as unknown as RecordField[]), names: pick([["JambDepth"], ["JambWidth", "JambDepth"], ["DoorThickness"], ["Missing", "JambWidth"], []]) }));
  same(85, { ifc: input, cases: cases85 }, runSets(input, (api) => cases85.map((c) => api.parameterOf(c.fields as never, c.names))), `parameterOf ${tag}`);
  const cases86 = Array.from({ length: 1 + int(4) }, () => ({ objectId: pick(ids), element: pick(["#5", "#12"]), entity: pick(["IFCDOOR", "IFCWINDOW"]) }));
  same(86, { ifc: input, cases: cases86 }, runSets(input, (api) => cases86.map((c) => api.commonSetOf(c.objectId, c.element, c.entity))), `commonSetOf ${tag}`);
  same(87, { ifc: input, ids }, runSets(input, (api) => ids.map((id) => api.liningOf(id))), `liningOf ${tag}`);
  const cases88 = Array.from({ length: 2 + int(6) }, () => ({ fields: probeFields(paramFields(int(7)) as unknown as RecordField[]), name: pick([...PARAM_NAMES, "Missing"]) }));
  same(88, { ifc: input, cases: cases88 }, runSets(input, (api) => cases88.map((c) => api.textOf(c.fields as never, c.name))), `textOf ${tag}`);
  same(89, { ifc: input, ids }, runSets(input, (api) => ids.map((id) => api.doorPanelOf(id))), `doorPanelOf ${tag}`);
  same(90, { ifc: input, ids }, runSets(input, (api) => ids.map((id) => api.windowPartsOf(id))), `windowPartsOf ${tag}`);
}

/**
 * Records with empty text fields, written as property sets (write.ts leaves an empty text out, and write_sets.rs must too):
 * one record with an empty text beside a value, one whose first of two same-named fields is empty (the second is written),
 * and one whose fields are all empty (no set at all).
 */
function emptyTextProbe(version: IfcVersion): void {
  const { input, ids } = identityInput(version, 3);
  const explicit = [
    [{ name: "Pset_Note", fields: [{ name: "Note", kind: "text", value: "" }, { name: "Mark", kind: "text", value: "A" }] }],
    [{ name: "Pset_Dup", fields: [{ name: "Dup", kind: "text", value: "" }, { name: "Dup", kind: "text", value: "second" }] }],
    [{ name: "Pset_Empty", fields: [{ name: "A", kind: "text", value: "" }, { name: "B", kind: "text", value: "" }] }],
  ];
  (input as unknown as { entries: { records: unknown }[] }).entries.forEach((e, i) => {
    e.records = explicit[i % explicit.length];
  });
  setsProbes(input, ids, `${version} empty text`);
}

for (let i = 0; i < 40; i++) {
  for (const version of VERSIONS) {
    const { input, ids } = identityInput(version, 2 + int(9));
    emptyTextProbe(version);
    identityProbes(input, ids, `${version} #${i}`);
    const sets = setsInput(version, 2 + int(9));
    setsProbes(sets.input, sets.ids, `${version} #${i}`);
  }
}
spaceApiProbe();

// a triangle with a NaN or infinite coordinate (or uv) is left out whole, so the file never writes NaN. or Infinity. (rule 8):
// the same triangles, good and bad, from the module and the TypeScript; no text it writes may hold either word
for (let i = 0; i < 200; i++) {
  const good = Array.from({ length: 9 * (1 + int(4)) }, () => coord());
  const bad = [...good];
  bad[int(bad.length)] = pick([NaN, Infinity, -Infinity, 1e306]);
  const t = Float32Array.from(bad);
  const input = ifcInput("4");
  const probe = probeRun(input, (api) => ({ tess: api.tessellate(t, 0, 0, 0, 0), good: api.tessellate(Float32Array.from(good), 0, 0, 0, 0) }));
  const text = probe.lines.join("\n");
  if (text.includes("NaN.") || text.includes("Infinity.")) {
    failures++;
    console.log(`FAIL a non-finite coordinate was written #${i}`);
  }
  same(61, { ifc: input, t, elevation: 0, dx: 0, dy: 0, turn: 0 }, probeRun(input, (api) => api.tessellate(t, 0, 0, 0, 0)), `tessellate non-finite #${i}`);
}

// the public samples' own entries: the identity steps on every object of every gathered input (every third sample)
if (existsSync(SAMPLES)) {
  const files = vwxFiles(SAMPLES).sort();
  let identityInputs = 0;
  for (let f = 0; f < files.length; f += SAMPLE_STRIDE) {
    const name = basename(files[f]);
    const doc = openVwx(new Uint8Array(readFileSync(files[f])), name).doc;
    const layerIds = new Set(doc.layers().filter((l) => l.kind === "design").map((l) => l.id));
    for (const version of VERSIONS) {
      const input = gatherIfc(doc, layerIds, name, new Date(1700000000000), version, Uint8Array.from({ length: 16 * 400 }, () => int(256)));
      identityInputs++;
      identityProbes(input, input.entries.map((e) => e.id).slice(0, 300), `${version} ${name}`);
      // a sample with no gathered objects has no ids to ask about (its probes would pick from an empty list)
      if (input.entries.length) setsProbes(input, input.entries.map((e) => e.id).slice(0, 150), `${version} ${name}`);
    }
  }
  console.log(`identity steps on the public samples: ${identityInputs} gathered inputs`);
}

// ---- slice 6d part 3: spaces, grids, sizes and openings' cut-outs (ops 91 to 99), against write.ts -----------------------
const SPACE_NAMES = ["Space", "Lobby Space", "Room", "Room 2", "Space 12"];
const DOOR_NAMES = ["Door", "Door Single", "Window", "Window 2", "Wall", "Doorway", "Pillar", "Beam", "Roof", "Curtain Wall"];
const NUMS_SIZE = [0, -1, 2100, 910, 1000.5, NaN, Infinity, 1e21, 2500, 3, 1200, 0.5];
const HEIGHT_SETS = [["Height"], ["DoorHeight", "Height"], ["Height", "DoorHeight"], [], ["Missing", "Height"]];
const WIDTH_SETS = [["Width"], ["DoorWidth", "Width"], ["Width", "DoorWidth"], [], ["Other", "Width"]];
const GRID_FIELDS = ["xSpace", "ySpace", "deltaR", "dTheta"];

/** A made-up entry object (ObjectInfo as the gathering gives it): its id, name, parent, insertion and turn. */
function objectInfo(id: string, name: string, parentId: string | null, kind: string, shape: unknown): Record<string, unknown> {
  return { id, name, parentId, kind, insertion: rnd() < 0.8 ? { x: coord(), y: coord() } : null, turned: pick([0, 90, 45, -30, undefined]), shape };
}

/**
 * Made-up spaces (on two layers, with fields, rings and records), doors and windows (with size parameters), and grids (lines
 * and groups, rectangular or polar), each with its entry and its layer's objects. The identities come from identityInput.
 */
function spacesInput(version: IfcVersion, count: number): { input: IfcInput; spaceIds: string[]; objectIds: string[]; gridIds: string[]; doorIds: string[] } {
  const { input } = identityInput(version, count);
  const spaceIds: string[] = [];
  const gridIds: string[] = [];
  const doorIds: string[] = [];
  const spacesOn = ["L1", "L2"].map((layerId) => ({
    layerId,
    spaces: Array.from({ length: int(4) }, (_, i) => {
      const id = `sp${layerId}${i}`;
      spaceIds.push(id);
      input.entries.push({
        id,
        object: objectInfo(id, pick(SPACE_NAMES), null, "object", null),
        records: [{ name: pick(["Space", "Lobby Space", "Room"]), parametric: true, fields: [] }, identRecord()],
        wall: null,
        slab: null,
      } as never);
      return { id, layerId, format: pick([0, 1]), fields: fieldsOf(), ring: rnd() < 0.15 ? null : ring() };
    }),
  }));
  input.spacesOn = spacesOn as never;
  const layerObjects: { layerId: string; objects: unknown[] }[] = [{ layerId: "L1", objects: [] }, { layerId: "L2", objects: [] }];
  const l1 = layerObjects[0].objects;
  for (let g = 0; g < int(3); g++) {
    const gid = `gr${g}`;
    gridIds.push(gid);
    input.entries.push({
      id: gid,
      object: objectInfo(gid, pick(["Grid", "Grid 1", ""]), null, "object", null),
      records: [
        { name: "Grid", parametric: true, fields: GRID_FIELDS.map((name) => ({ name, value: pick([1000, 2000, 500.5, 0, -1, NaN, 3000]), kind: undefined })) },
        identRecord(),
      ],
      wall: null,
      slab: null,
    } as never);
    l1.push(objectInfo(gid, "Grid", null, "object", null));
    const polar = rnd() < 0.4;
    const shapes: { parent: string; shape: unknown; kind?: string }[] = [];
    for (let k = 0; k < 2 + int(4); k++) {
      const offset = k * pick([1000, 2000, 500.5, 0]);
      if (!polar) {
        shapes.push({ parent: gid, shape: { kind: "line", points: [{ x: -1000, y: offset }, { x: pick([3000, coord()]), y: offset }] } });
        shapes.push({ parent: gid, shape: { kind: "line", points: [{ x: offset, y: -1000 }, { x: offset, y: pick([3000, coord()]) }] } });
      } else {
        const a = (k * pick([15, 30, 45, 90, 17])) * (Math.PI / 180);
        shapes.push({ parent: gid, shape: { kind: "line", points: [{ x: 0, y: 0 }, { x: 1000 * Math.cos(a), y: 1000 * Math.sin(a) }] } });
        shapes.push({ parent: gid, shape: { kind: "arc", center: { x: 0, y: 0 }, rx: pick([1000, 2000, 500, coord()]), ry: pick([1000, 2000, 500]), sweepAngle: pick([360, 360, 180]) } });
      }
    }
    if (rnd() < 0.3) shapes.push({ parent: gid, shape: { kind: "text" } });
    if (rnd() < 0.2) shapes.push({ parent: gid, shape: { kind: "arc", center: null, rx: 5, ry: 5, sweepAngle: 360 } });
    for (const [i, s] of shapes.entries()) {
      if (rnd() < 0.15) {
        const groupId = `${gid}g${i}`;
        l1.push(objectInfo(groupId, "Group", gid, "group", null));
        l1.push(objectInfo(`${groupId}c`, "Part", groupId, "object", s.shape));
      } else l1.push(objectInfo(`${gid}s${i}`, "Part", gid, "object", s.shape));
    }
  }
  for (let d = 0; d < 2 + int(4); d++) {
    const id = `dr${d}`;
    doorIds.push(id);
    const fields = ["Height", "DoorHeight", "Width", "DoorWidth", "Other"].filter(() => rnd() < 0.7).map((name) => ({ name, value: pick(NUMS_SIZE), kind: undefined }));
    input.entries.push({
      id,
      object: objectInfo(id, pick(DOOR_NAMES), null, "object", null),
      records: [{ name: pick(["Door", "Window", "Wall", "Curtain"]), parametric: true, fields }, identRecord()],
      wall: null,
      slab: null,
    } as never);
    if (rnd() < 0.5) l1.push(objectInfo(id, "Door", null, "object", null));
  }
  for (const m of input.meshes) if (rnd() < 0.5) m.insertId = pick(doorIds) as never;
  input.layerObjects = layerObjects as never;
  // a layer's own grid lines: one to five, of two or three corners, with and without a label, all one way at times
  for (const layerId of ["L1", "L2"]) {
    if (rnd() < 0.5) continue;
    const oneWay = rnd() < 0.2;
    const lines = Array.from({ length: 1 + int(5) }, (_, i) => {
      const points = Array.from({ length: 2 + int(2) }, (_, k) => (oneWay ? { x: k * 1000, y: i * 500 } : { x: coord(), y: coord() })).map((p) => ({ x: Number.isFinite(p.x) ? p.x : 0, y: Number.isFinite(p.y) ? p.y : 0 }));
      return { id: `gl${layerId}${i}`, tag: pick(["", "A", "1", "it's", "Ünï"]), points };
    });
    input.gridLines.push({ layerId, lines });
  }
  return { input, spaceIds, objectIds: input.entries.filter((e) => e.object).map((e) => e.id), gridIds, doorIds };
}

/** Ops 91 to 99 on one input: each method for its cases, in order, against the TypeScript's seam. */
function spaceProbes(input: IfcInput, spaceIds: string[], objectIds: string[], gridIds: string[], doorIds: string[], tag: string): void {
  const cases91 = spaceIds.map((spaceId) => ({ spaceId, storeyPlace: pick(["#7", "#12", ""]), elevation: pick([0, 3000, -1500.25, NaN, Infinity]) }));
  same(91, { ifc: input, cases: cases91 }, runSets(input, (api) => cases91.map((c) => api.spaceElement(c.spaceId, c.storeyPlace, c.elevation))), `spaceElement ${tag}`);
  const cases92 = objectIds.map((objectId) => ({ objectId, storeyPlace: pick(["#7", "#12"]) }));
  same(92, { ifc: input, cases: cases92 }, runSets(input, (api) => cases92.map((c) => api.identifiedSpace(c.objectId, c.storeyPlace))), `identifiedSpace ${tag}`);
  const cases93 = objectIds.map((objectId) => ({ objectId, shape: pick(["$", "#9"]), place: pick(["#4", "$"]) }));
  same(93, { ifc: input, cases: cases93 }, runSets(input, (api) => cases93.map((c) => api.keptSpaceElement(c.objectId, c.shape, c.place))), `keptSpaceElement ${tag}`);
  const cases94 = gridIds.map((objectId) => ({ objectId, layerId: "L1", storeyPlace: pick(["#7", "#8"]) }));
  same(94, { ifc: input, cases: cases94 }, runSets(input, (api) => cases94.map((c) => api.gridElementOf(c.objectId, c.layerId, c.storeyPlace))), `gridElementOf ${tag}`);
  const cases95 = doorIds.map((objectId) => ({ objectId, heights: pick(HEIGHT_SETS), widths: pick(WIDTH_SETS) }));
  same(95, { ifc: input, cases: cases95 }, runSets(input, (api) => cases95.map((c) => api.dimsOf(c.objectId, c.heights, c.widths))), `dimsOf ${tag}`);
  same(96, { ifc: input, cases: cases95 }, runSets(input, (api) => cases95.map((c) => api.sizeOf(c.objectId, c.heights, c.widths))), `sizeOf ${tag}`);
  const cases97 = doorIds.map((objectId) => ({ objectId, entity: pick(["IFCDOOR", "IFCWINDOW", "IFCWALL"]) }));
  same(97, { ifc: input, cases: cases97 }, runSets(input, (api) => cases97.map((c) => [api.heightNames(c.objectId, c.entity), api.widthNames(c.objectId, c.entity)])), `heightNames+widthNames ${tag}`);
  same(98, { ifc: input, ids: doorIds }, runSets(input, (api) => doorIds.map((id) => [api.vwDoor(id), api.cutOf(id)])), `vwDoor+cutOf ${tag}`);
  same(99, { ifc: input }, runSets(input, (api) => api.cutsIn()), `cutsIn ${tag}`);
  // a Space's quantities that are not finite are left out, so the file never says Infinity. or NaN. (rule 8)
  const probe = probeRun(input, (api) => withAdded(api, () => cases91.map((c) => api.spaceElement(c.spaceId, c.storeyPlace, c.elevation))));
  for (const line of (probe.result as { added: string[] }).added) {
    if (/^#\d+=IFC(QUANTITY|AREAMEASURE|SPACE\(|PROPERTYSINGLE)/.test(line) && /(NaN|Infinity)\./.test(line)) {
      failures++;
      console.log(`FAIL a non-finite space quantity was written ${tag}: ${line.slice(0, 120)}`);
      break;
    }
  }
}

for (let i = 0; i < 40; i++) {
  for (const version of VERSIONS) {
    const sp = spacesInput(version, 2 + int(7));
    spaceProbes(sp.input, sp.spaceIds, sp.objectIds, sp.gridIds, sp.doorIds, `${version} #${i}`);
  }
}

// the public samples' spaces, grids and openings (every gathered input, the first of each kind)
if (existsSync(SAMPLES)) {
  const files = vwxFiles(SAMPLES).sort();
  let spaceInputs = 0;
  for (let f = 0; f < files.length; f += SAMPLE_STRIDE) {
    const name = basename(files[f]);
    const doc = openVwx(new Uint8Array(readFileSync(files[f])), name).doc;
    const layerIds = new Set(doc.layers().filter((l) => l.kind === "design").map((l) => l.id));
    for (const version of VERSIONS) {
      const input = gatherIfc(doc, layerIds, name, new Date(1700000000000), version, Uint8Array.from({ length: 16 * 400 }, () => int(256)));
      spaceInputs++;
      const spaceIds = input.spacesOn.flatMap((e) => e.spaces.map((s) => s.id)).slice(0, 60);
      const objectIds = input.entries.filter((e) => e.object).map((e) => e.id).slice(0, 120);
      const gridIds = objectIds.slice(0, 40);
      const doorIds = objectIds.slice(0, 80);
      spaceProbes(input, spaceIds, objectIds, gridIds, doorIds, `${version} ${name}`);
    }
  }
  console.log(`space steps on the public samples: ${spaceInputs} gathered inputs`);
}

// ---- slice 6e: op 100, the whole writer (writeIfc: from an IfcInput to the file's parts) against the TypeScript --------
// the samples (design layers, and none), every version, with a pool that covers every GUID the file takes (so the
// TypeScript never draws from the engine); then the made-up models of the sections above, with the same pool
const WRITE_POOL = 16 * 20000;
const bigPool = (): Uint8Array => Uint8Array.from({ length: WRITE_POOL }, () => int(256));
let writeSamples = 0;
let writeInputs = 0;
if (existsSync(SAMPLES)) {
  const files = vwxFiles(SAMPLES).sort();
  for (let f = 0; f < files.length; f += SAMPLE_STRIDE) {
    const name = basename(files[f]);
    const doc = openVwx(new Uint8Array(readFileSync(files[f])), name).doc;
    const design = new Set(doc.layers().filter((l) => l.kind === "design").map((l) => l.id));
    writeSamples++;
    for (const layerIds of [design, new Set<string>()]) {
      for (const version of VERSIONS) {
        const input = gatherIfc(doc, layerIds, name, new Date(1700000000000), version, bigPool());
        writeInputs++;
        sameWrite(input, `writeIfc ${version} ${name} ${layerIds.size ? "design" : "no layers"}`);
      }
    }
  }
  console.log(`writeIfc on ${writeSamples} public samples (stride ${SAMPLE_STRIDE}), ${writeInputs} gathered inputs`);
}

// what Export IFC sends the module (exportIfcParts: gatherIfcSlim, only the fields and objects the writers read, with the
// pool guidPoolFor sizes): on every public sample, design layers and none, every version, the TypeScript writes the same
// text from it as from gatherIfc's input with the same pool, op 100 writes that text too, and the pool never runs short
let slimInputs = 0;
if (existsSync(SAMPLES)) {
  for (const path of vwxFiles(SAMPLES).sort()) {
    const name = basename(path);
    const doc = openVwx(new Uint8Array(readFileSync(path)), name).doc;
    const design = new Set(doc.layers().filter((l) => l.kind === "design").map((l) => l.id));
    for (const layerIds of [design, new Set<string>()]) {
      for (const version of VERSIONS) {
        const what = `gatherIfcSlim ${version} ${name} ${layerIds.size ? "design" : "no layers"}`;
        const slim = gatherIfcSlim(doc, layerIds, name, new Date(1700000000000), version);
        slim.guidPool = guidPoolFor(slim);
        const full = gatherIfc(doc, layerIds, name, new Date(1700000000000), version, slim.guidPool);
        slimInputs++;
        total++;
        if (writeIfc(slim).join("") !== writeIfc(full).join("")) {
          failures++;
          if (failures <= 20) console.log(`FAIL ${what}: the TypeScript's text on the slim input differs from its text on gatherIfc's`);
        }
        const before = writeHanded;
        sameWrite(slim, what);
        if (writeHanded > before) {
          failures++;
          if (failures <= 20) console.log(`FAIL ${what}: the module handed the slim input back (its GUID pool ran short?)`);
        }
      }
    }
  }
  console.log(`gatherIfcSlim on every public sample: ${slimInputs} inputs, the same text as gatherIfc's, op 100 to the bit`);
}
let writeMade = 0;
for (let i = 0; i < Number(process.env.IFC_WRITE_MADE ?? 12); i++) {
  for (const version of VERSIONS) {
    const made: IfcInput[] = [ifcInput(version), identityInput(version, 6 + int(20)).input, setsInput(version, 6 + int(20)).input, spacesInput(version, 6 + int(20)).input];
    for (const input of made) {
      input.guidPool = bigPool();
      writeMade++;
      sameWrite(input, `writeIfc made #${i} ${version}`);
    }
  }
}
console.log(`writeIfc on ${writeMade} made-up models`);
console.log(`op 100: ${writeCompared} files compared to the bit, ${writeHanded} handed over (the module asked for the TypeScript)`);

// the read-back: the module's file and the TypeScript's, read by the package's own reader (web-ifc through parseIfc), give
// the same parts, triangles, bounds and property sets. The samples' first few files (every version), and two made-up models.
{
  const lib = await import("web-ifc");
  const api = new lib.IfcAPI();
  await api.Init();
  const reader = { lib, api } as unknown as IfcReader;
  const summaryOf = (f: IfcMeshFile): string => {
    const parts = f.parts.map((p) => {
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      let tris = 0;
      for (const face of facesOf(p)) {
        for (let c = 0; c + 2 < face.length; c += 3) {
          tris++;
          for (let k = 0; k < 3; k++) {
            b[k] = Math.min(b[k], face[c + k]);
            b[k + 3] = Math.max(b[k + 3], face[c + k]);
          }
        }
      }
      return `${p.name ?? ""}|${tris}|${b.map((x) => (Number.isFinite(x) ? x : "inf")).join(",")}`;
    });
    return JSON.stringify({ parts, psets: f.parts.length });
  };
  let readBacks = 0;
  let readParts = 0;
  const readBack = (ts: string[], got: string[], what: string): void => {
    const a = new TextEncoder().encode(got.join(""));
    const b = new TextEncoder().encode(ts.join(""));
    const fa = parseIfc(a, reader);
    const ra = summaryOf(fa);
    const rb = summaryOf(parseIfc(b, reader));
    readBacks++;
    readParts += fa.parts.length;
    if (ra !== rb) {
      failures++;
      console.log(`FAIL read back ${what}: the module's file reads differently from the TypeScript's`);
    }
  };
  if (existsSync(SAMPLES)) {
    const files = vwxFiles(SAMPLES).sort();
    for (let f = 0; f < files.length && f < 3 * SAMPLE_STRIDE; f += SAMPLE_STRIDE) {
      const name = basename(files[f]);
      const doc = openVwx(new Uint8Array(readFileSync(files[f])), name).doc;
      const design = new Set(doc.layers().filter((l) => l.kind === "design").map((l) => l.id));
      for (const version of VERSIONS) {
        const input = gatherIfc(doc, design, name, new Date(1700000000000), version, bigPool());
        const ts = writeIfc(input);
        const got = wasm.strict(OP_WRITE, input);
        if (Array.isArray(got)) readBack(ts, got as string[], `${version} ${name}`);
      }
    }
  }
  for (const version of VERSIONS) {
    const input = identityInput(version, 8).input;
    input.guidPool = bigPool();
    const ts = writeIfc(input);
    const got = wasm.strict(OP_WRITE, input);
    if (Array.isArray(got)) readBack(ts, got as string[], `made-up ${version}`);
  }
  console.log(`read-back: ${readBacks} files read by web-ifc through the package's reader (${readParts} parts), module against TypeScript`);
}

console.log(`${total} probes, ${handed} handed to the TypeScript (NO_WASM-style; ${tsThrew} where the TypeScript throws too), ${failures} failures`);
console.log(failures === 0 ? "ok   the writer's helpers agree with the TypeScript to the bit" : "FAIL the writer's helpers differ from the TypeScript");
if (failures) process.exit(1);
