// Checks rvt.wasm (the Rust in ../rust) against the TypeScript readers of a Revit file's own bytes and of the IFC text
// rvt-rs writes for its model: the same values to the bit, or the same error. The routed functions are compared as the
// program calls them, with the module in use (a fallback to the TypeScript is a failure here); the probes are compared
// straight from the module. Run from web/:
//   npx tsx packages/rvt/src/rvtFileWasm.check.ts </dev/null
// On the public samples under RVT_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/rvt and rvt-flat, recursively),
// whole and with bytes changed and cut short, and on the IFC text rvt-rs writes for each sample read (readWith), and on
// made-up inputs for each helper (seeded). RVT_SAMPLE_STRIDE reads every nth sample, RVT_WASM_ROUNDS sets the made-up rounds.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { isCompoundFile, readCompoundFile } from "@rodeo.build/codecs";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { ifcGlobalIdsTs, globalIdHexTs } from "./rvtGlobalIds.ts";
import { findLevelFrames, findLevelFramesTs, placesOfTs, readLevelFrameTs } from "./rvtLevelFrames.ts";
import { extrusionBoxesOf, extrusionBoxesOfTs, familyExtrusionBoxesTs, familyExtrusionsOfJson } from "./rvtFamilySolids.ts";
import { inflatePartitionTs } from "./rvtRecordGrids.ts";
import { readWith, type RvtModule } from "./rvtModel.ts";
import { wasm } from "./wasm.ts";
import { readRevitTs, isRevitName, isRevitModelName } from "./rvt.ts";
import { boundsOf as boundsOfTs, classOfFamily, familyFile, familyFileOf, familyFileTs, familyPartition as familyPartitionTs, vecMm as vecMmTs } from "./rvtFormElem.ts";
import { boxTriangles, holeRays, ifcOpenings, ifcOpeningsTs, isClosed, openingBoxIn, outlineIn, parseStep, signedVolume, triangulate, wallFrameOf, type WallBox, type WallFrame } from "./rvtOpenings.ts";

let failures = 0;
let compared = 0;
let handed = 0;

function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../rvt.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `rvt.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

/** A result or an error as a plain value; a trap is its own kind. */
function run(f: () => unknown): { value?: unknown; error?: string; trap?: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) throw e;
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

/** A value with its typed arrays as plain arrays, so a module's Float64Array and a TypeScript array compare by their values. */
function plain(x: unknown): unknown {
  if (ArrayBuffer.isView(x)) return Array.from(x as unknown as ArrayLike<number>);
  if (Array.isArray(x)) return x.map(plain);
  if (x instanceof Map) return new Map([...x].map(([k, v]) => [k, plain(v)]));
  if (x !== null && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
  return x;
}

function record(label: string, got: unknown, want: unknown, loose = false): void {
  compared++;
  const d = loose ? differ(plain(got), plain(want)) : differ(got, want);
  if (d) {
    failures++;
    console.log(`FAIL ${label}: ${d}`);
  }
}

/**
 * A probe: the module's operation against the TypeScript function, from the module straight. A hand-over to the
 * TypeScript (the module's own choice for an input it does not take) is counted, not compared.
 * `loose` compares typed arrays and plain arrays by their values.
 */
function probe(label: string, ts: () => unknown, op: number, input: unknown[], loose = false): void {
  const want = run(ts);
  try {
    record(label, run(() => wasm.strict(op, input)), want, loose);
  } catch (e) {
    if (!(e instanceof HandedToTypeScript)) throw e;
    handed++;
  }
}

/** A routed function, as the program calls it (module in use), against the TypeScript function. NO_WASM is a failure. */
function routed(label: string, routedFn: () => unknown, tsFn: () => unknown, loose = false): void {
  const original = wasm.call;
  let fellBack = false;
  wasm.call = (op: number, input: unknown) => {
    const v = original.call(wasm, op, input);
    if (v === NO_WASM) fellBack = true;
    return v;
  };
  try {
    record(label, run(routedFn), run(tsFn), loose);
  } finally {
    wasm.call = original;
  }
  if (fellBack) {
    failures++;
    console.log(`FAIL ${label}: the module gave NO_WASM`);
  }
}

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
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const randInt = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

// ---- IFC text: the GlobalIds --------------------------------------------------------------------------------------------

const ALPHA = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
const JUNK = ["-", " ", "'", "\r", "é", "\u{1F600}", "$", "(", ")", ";"];

/** A made-up IFC line: entities with GlobalIds and tags, and the ways a line can be almost one. */
function ifcLine(r: () => number): string {
  const gid = Array.from({ length: pick(r, [22, 22, 22, 22, 21, 23]) }, () => (r() < 0.04 ? pick(r, JUNK) : pick(r, [...ALPHA]))).join("");
  const n = randInt(r, 0, 9_999_999);
  const tag = pick(r, [String(randInt(r, 0, 3_000_000)), String(n), "", "12a", "0", "0007", " 88 "]);
  const entity = pick(r, ["IFCWALL", "IFCWALLTYPE", "IFCDOOR", "IFC", "IFCX", "IFC1", "ifcwall", "IFCSLAB"]);
  const body = `#${n}=${entity}('${gid}',#5,'Basic Wall:x',$,'Basic Wall:x',#762,#769,'${tag}',.NOTDEFINED.)`;
  const tail = pick(r, [";", ");", "); ", ");\r", ")", "", ");\t ", "); ;", ");;"]);
  const broken = pick(r, [0, 0, 0, 0, 1, 2, 3, 4]);
  if (broken === 1) return body.slice(0, randInt(r, 0, body.length));
  if (broken === 2) return body.replace(/'/g, () => (r() < 0.2 ? '"' : "'"));
  if (broken === 3) return `#${pick(r, ["", "x", "12"])}=${body.slice(body.indexOf("="))}`;
  if (broken === 4) return `${body}${tail}${pick(r, ["", "'", "''", "'7'", "'8'x"])}`;
  return body.replace(/\);$/, tail);
}

function ifcText(r: () => number, lines: number): string {
  return Array.from({ length: lines }, () => (r() < 0.05 ? pick(r, ["", "ISO", "#9=IFCPROJECT('x',$,'y',$);"]) : ifcLine(r))).join(pick(r, ["\n", "\n", "\r\n"]));
}

const rounds = Number(process.env.RVT_WASM_ROUNDS ?? 300);
{
  const r = rng(0x1fc91d);
  for (let round = 0; round < rounds; round++) {
    const text = ifcText(r, randInt(r, 1, 60));
    probe(`ifcGlobalIds made-up round ${round}`, () => ifcGlobalIdsTs(text), 30, [text]);
  }
  // the hex of made-up GlobalIds, and the ones it refuses
  for (let i = 0; i < rounds * 4; i++) {
    const id = Array.from({ length: pick(r, [22, 22, 22, 21]) }, () => (r() < 0.03 ? pick(r, JUNK) : pick(r, [...ALPHA]))).join("");
    probe(`globalIdHex ${id}`, () => globalIdHexTs(id), 31, [id]);
  }
  // the lone surrogate: the module hands it over, so the routed call gives NO_WASM and the TypeScript answers
  const lone = "#1=IFCWALL('0123456789012345678901',#5,'\uD800',$);\n";
  // a string with a lone surrogate can't be passed to the module (wasm.strict refuses it): the TypeScript reads it
  handed++;
  console.log(`ok   ifcGlobalIds lone surrogate: handed to the TypeScript (${ifcGlobalIdsTs(lone).size} entries)`);
}

// ---- the IFC text rvt-rs writes for each public sample ------------------------------------------------------------------

// rvt-rs is the editor's vendored build (web/vendor/rvt-rs), not part of the package: the check reads it from there, as it
// reads the samples, so the package imports nothing from outside its src/
const RVT_RS = new URL("../../../vendor/rvt-rs/", import.meta.url);
const rvtRs = (await import(new URL("rvt.js", RVT_RS).href)) as unknown as RvtModule & { initSync(a: { module: Uint8Array }): void };
rvtRs.initSync({ module: readFileSync(new URL("rvt_bg.wasm", RVT_RS)) });

const sampleRoots = process.env.RVT_SAMPLES ? [process.env.RVT_SAMPLES] : ["rvt", "rvt-flat"].map((d) => join(homedir(), "Desktop/openvwx-scratch/version-samples", d));
const stride = Math.max(1, Number(process.env.RVT_SAMPLE_STRIDE ?? 1));
const samples: string[] = [];
function walk(dir: string): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(rvt|rfa|rte|rft)$/i.test(name)) samples.push(p);
  }
}
for (const root of sampleRoots) walk(root);
samples.sort();
console.log(`samples: ${samples.length} Revit files, reading every ${stride}th`);

let largestIfc = "";
for (const path of samples.filter((_, i) => i % stride === 0)) {
  const bytes = new Uint8Array(readFileSync(path));
  if (!isCompoundFile(bytes)) continue;
  let ifc = "";
  try {
    ifc = rvtRs.modelToIfcStep(readWith(rvtRs, bytes).model);
  } catch {
    continue;
  }
  if (ifc.length > largestIfc.length) largestIfc = ifc;
  probe(`ifcGlobalIds ${path}`, () => ifcGlobalIdsTs(ifc), 30, [ifc]);
  routed(`ifcOpenings ${path}`, () => ifcOpenings(ifc), () => ifcOpeningsTs(ifc), true);
  probe(`parseStep ${path}`, () => parseStep(ifc), 53, [ifc], true);
  // the same text changed and cut short
  const r = rng(ifc.length);
  for (let k = 0; k < 2; k++) {
    const cut = ifc.slice(0, randInt(r, 0, ifc.length));
    const changed = ifc.replace(/'\d+'/g, (m) => (r() < 0.3 ? "'x'" : m));
    probe(`ifcGlobalIds cut ${path}`, () => ifcGlobalIdsTs(cut), 30, [cut]);
    probe(`ifcGlobalIds changed ${path}`, () => ifcGlobalIdsTs(changed), 30, [changed]);
    probe(`ifcOpenings cut ${path}`, () => ifcOpeningsTs(cut), 45, [cut], true);
    probe(`ifcOpenings changed ${path}`, () => ifcOpeningsTs(changed), 45, [changed], true);
  }
}

// ---- timing: the largest IFC text read, module against TypeScript ---------------------------------------------------
if (largestIfc) {
  const time = (f: () => unknown): number => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };
  const tsMs = time(() => ifcGlobalIdsTs(largestIfc));
  const wasmMs = time(() => wasm.strict(30, [largestIfc]));
  console.log(`timing ifcGlobalIds on ${largestIfc.length.toLocaleString("en")} characters: module ${wasmMs.toFixed(1)} ms, TypeScript ${tsMs.toFixed(1)} ms`);
}

// ---- partitions: the datum frames and the placed ids (rvtLevelFrames.ts) -----------------------------------------------

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Plants a counted name at `at` with its census id 68 bytes before, and a horizontal datum frame 300 to 600 bytes on, copied 160 bytes on. */
function plantLevel(r: () => number, b: Uint8Array, at: number, name: string, id: number, elevation: number): void {
  const v = view(b);
  v.setUint32(at - 4, name.length, true);
  for (let i = 0; i < name.length; i++) v.setUint16(at + 2 * i, name.charCodeAt(i), true);
  if (at - 68 >= 0) v.setUint32(at - 68, id, true);
  const q = at + randInt(r, 300, 600);
  const theta = r() * 2 * Math.PI;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const block = [r() * 1000, r() * 1000, elevation, c, s, 0, -s, c, 0];
  const shift = r() < 0.8 ? 160 : randInt(r, 250, 265);
  for (const start of [q - 24, q - 24 + shift]) {
    if (start < 0 || start + 72 > b.length) continue;
    block.forEach((x, i) => v.setFloat64(start + 8 * i, x, true));
  }
}

/** A made-up partition: noise, planted levels (with names, some broken), and the ids the planted levels carry. */
function madeUpPartition(r: () => number): { part: Uint8Array; ids: number[] } {
  const part = new Uint8Array(randInt(r, 1500, 5000));
  for (let i = 0; i < part.length; i++) if (r() < 0.5) part[i] = randInt(r, 0, 255);
  const ids = Array.from({ length: randInt(r, 1, 6) }, () => pick(r, [311, 245423, 2000, randInt(r, 1, 3_000_000)]));
  for (let k = 0; k < randInt(r, 0, 5); k++) {
    const name = pick(r, ["Level 1", "Level 2", "FOUNDATION-2700", "Roof <x>", "AB", "Top of Parapet", "Lével"]);
    const at = randInt(r, 100, part.length - 700);
    plantLevel(r, part, at, name, pick(r, ids), pick(r, [0, -2700, 3000, 9000, r() * 1e6 - 5e5, Number.NaN]));
  }
  // extrusion records: a 2020 head (id, body size, 0x4f8) and a body whose corners may be in order, out of order or broken
  for (let k = 0; k < randInt(r, 0, 4); k++) {
    const at = randInt(r, 0, part.length - 200);
    const v = view(part);
    v.setUint32(at, pick(r, ids), true);
    v.setUint32(at + 4, pick(r, [96, 100, 150, 40]), true);
    v.setUint32(at + 8, pick(r, [0x4f8, 0x4f8, 0x4f7]), true);
    const lo = [r() * 20 - 10, r() * 20 - 10, pick(r, [0, 1e-12, 9, 100_000, Number.NaN])];
    const hi = lo.map((c) => c + (r() < 0.8 ? r() * 10 : -1));
    lo.forEach((c, i) => v.setFloat64(at + 12 + 48 + 8 * i, c, true));
    hi.forEach((c, i) => v.setFloat64(at + 12 + 72 + 8 * i, c, true));
  }
  return { part, ids };
}

const pidx = (ids: number[]): Set<number> => new Set(ids);
{
  const r = rng(0x9e3779b9);
  for (let round = 0; round < rounds / 3; round++) {
    const { part, ids } = madeUpPartition(r);
    const cut = part.slice(0, randInt(r, 0, part.length));
    const changed = part.slice();
    for (let k = 0; k < 20; k++) changed[randInt(r, 0, changed.length - 1)] = randInt(r, 0, 255);
    for (const p of [part, cut, changed]) {
      const set = pidx(ids);
      probe(`placesOf round ${round}`, () => placesOfTs(p, set), 20, [p, [...set]]);
      probe(`extrusionBoxesOf round ${round}`, () => extrusionBoxesOfTs(p, set), 40, [p, [...set]]);
      routed(`extrusionBoxesOf routed round ${round}`, () => extrusionBoxesOf(p, set), () => extrusionBoxesOfTs(p, set));
      probe(`findLevelFrames probe round ${round}`, () => findLevelFramesTs(p, set), 21, [p, [...set]]);
      routed(`findLevelFrames round ${round}`, () => findLevelFrames(p, set), () => findLevelFramesTs(p, set));
      for (let k = 0; k < 40; k++) {
        const at = randInt(r, 0, Math.max(0, p.length - 1));
        probe(`readLevelFrame round ${round} at ${at}`, () => readLevelFrameTs(p, at), 25, [p, at]);
      }
    }
  }
}

// the public samples' partitions: the census ids stood in for by the most repeated aligned values, as rvtWasm.check.ts does
function censusIds(part: Uint8Array): Set<number> {
  const counts = new Map<number, number>();
  const dv = view(part);
  for (let i = 0; i + 4 <= part.length; i += 4) {
    const v = dv.getUint32(i, true);
    if (v >= 1 && v <= 4_000_000) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return new Set(
    [...counts]
      .filter(([, c]) => c >= 3)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, 60)
      .map(([v]) => v),
  );
}

let samplePartitions = 0;
let largestPart: Uint8Array = new Uint8Array(0);
for (const path of samples.filter((_, i) => i % stride === 0)) {
  const bytes = new Uint8Array(readFileSync(path));
  if (!isCompoundFile(bytes)) continue;
  let streams;
  try {
    streams = readCompoundFile(bytes);
  } catch {
    continue;
  }
  for (const [name, read] of streams) {
    if (!/^Partitions\/\d+$/.test(name)) continue;
    let part: Uint8Array;
    try {
      part = inflatePartitionTs(read()).bytes;
    } catch {
      continue;
    }
    samplePartitions++;
    if (part.length > largestPart.length) largestPart = part;
    const ids = censusIds(part);
    const set = ids;
    // the ids that head a 2020 record (what an extrusion's box is read from), the most of them that the partition has
    const heads = new Set<number>();
    const dvp = view(part);
    for (let p = 0; p + 12 <= part.length && heads.size < 400; p++) if (dvp.getUint32(p + 8, true) === 0x4f8) heads.add(dvp.getUint32(p, true));
    probe(`extrusionBoxesOf ${path} ${name}`, () => extrusionBoxesOfTs(part, heads), 40, [part, [...heads]]);
    routed(`extrusionBoxesOf ${path} ${name}`, () => extrusionBoxesOf(part, heads), () => extrusionBoxesOfTs(part, heads));
    probe(`placesOf ${path} ${name}`, () => placesOfTs(part, set), 20, [part, [...set]]);
    routed(`findLevelFrames ${path} ${name}`, () => findLevelFrames(part, set), () => findLevelFramesTs(part, set));
    const places = placesOfTs(part, set);
    let k = 0;
    for (const at of [...places.values()].flat().slice(0, 4)) {
      for (let delta = 20; delta <= 150 && k < 600; delta += 3, k++) {
        probe(`readLevelFrame ${path} ${name} at ${at + delta}`, () => readLevelFrameTs(part, at + delta), 25, [part, at + delta]);
      }
    }
  }
}
console.log(`partitions: ${samplePartitions} of the public samples`);

// timing: each routed partition function, module against TypeScript, on the largest sample partition (the module's
// run is the routed call with the module in use; the TypeScript is the fallback)
if (largestPart.length) {
  const lp = largestPart;
  const lids = censusIds(lp);
  const time = (f: () => unknown): number => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };
  const row = (name: string, mod: () => unknown, ts: () => unknown): void => {
    const m = time(mod);
    const t = time(ts);
    console.log(`timing ${name} on ${lp.length.toLocaleString("en")} bytes: module ${m.toFixed(1)} ms, TypeScript ${t.toFixed(1)} ms`);
  };
  row("placesOf (probe op 20)", () => wasm.strict(20, [lp, [...lids]]), () => placesOfTs(lp, lids));
  row("findLevelFrames", () => findLevelFrames(lp, lids), () => findLevelFramesTs(lp, lids));
  row("extrusionBoxesOf", () => extrusionBoxesOf(lp, lids), () => extrusionBoxesOfTs(lp, lids));
}

// ---- Revit files: readRevit (op 41) on the samples, cut and changed, and on made-up bytes; the name tests (ops 62, 63) --

const REVIT_VARIANT_MAX = Number(process.env.RVT_VARIANT_MAX ?? 5_000_000);
let largestRevit = { path: "", bytes: new Uint8Array(0) };
for (const path of samples.filter((_, i) => i % stride === 0)) {
  const bytes = new Uint8Array(readFileSync(path));
  const name = basename(path);
  if (bytes.length > largestRevit.bytes.length) largestRevit = { path, bytes };
  probe(`readRevit ${path}`, () => readRevitTs(bytes, name), 41, [bytes, name], true);
  if (bytes.length > REVIT_VARIANT_MAX) continue;
  const r = rng(bytes.length ^ 0x2b);
  const cut = bytes.slice(0, randInt(r, 0, bytes.length));
  const changed = bytes.slice();
  for (let k = 0; k < 64; k++) changed[randInt(r, 0, changed.length - 1)] = randInt(r, 0, 255);
  probe(`readRevit cut ${path}`, () => readRevitTs(cut, name), 41, [cut, name], true);
  probe(`readRevit changed ${path}`, () => readRevitTs(changed, name), 41, [changed, name], true);
}
{
  const r = rng(0x4e5a11);
  const NAME_CHARS = [..."abcXYZ019 .-_é"];
  for (let i = 0; i < rounds; i++) {
    const s = Array.from({ length: randInt(r, 0, 12) }, () => pick(r, NAME_CHARS)).join("") + pick(r, [".rvt", ".RVT", ".rfa", ".rte", ".rft", "", ".rvtx", ".rvt "]);
    probe(`isRevitName ${JSON.stringify(s)}`, () => isRevitName(s), 62, [s]);
    probe(`isRevitModelName ${JSON.stringify(s)}`, () => isRevitModelName(s), 63, [s]);
  }
  for (let i = 0; i < rounds / 3; i++) {
    const b = new Uint8Array(randInt(r, 0, 3000));
    for (let k = 0; k < b.length; k++) b[k] = r() < 0.7 ? 0 : randInt(r, 0, 255);
    if (i % 3 === 0 && b.length >= 8) b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const name = pick(r, ["x.rvt", "x.rfa", "", "Project.RVT", "a.txt"]);
    probe(`readRevit made-up ${i}`, () => readRevitTs(b, name), 41, [b, name], true);
  }
}

// ---- Revit families: the family file (op 42), its extrusions (op 43) and their boxes (op 44) ------------------------

/** Every census id 0 to 3,000,000, as rvtFamilyExtrusions and classOfFamily ask rvt-rs for them. */
const allIds = new Float64Array(3_000_001);
for (let i = 0; i < allIds.length; i++) allIds[i] = i;
let largestFamily = { path: "", bytes: new Uint8Array(0) };
for (const path of samples.filter((p, i) => i % stride === 0 && /\.rfa$/i.test(p))) {
  const bytes = new Uint8Array(readFileSync(path));
  if (!isCompoundFile(bytes)) continue;
  let classOf: ReadonlyMap<number, string>;
  let json: string;
  try {
    classOf = classOfFamily(rvtRs, bytes);
    json = rvtRs.savedParameters(bytes, allIds, null);
  } catch {
    continue; // rvt-rs cannot read this family's census (its own error); other samples still run
  }
  if (bytes.length > largestFamily.bytes.length) largestFamily = { path, bytes };
  routed(`familyFile ${path}`, () => familyFile(rvtRs, bytes, readCompoundFile), () => familyFileTs(rvtRs, bytes, readCompoundFile), true);
  probe(`rvtFamilyExtrusions ${path}`, () => familyExtrusionsOfJson(json), 43, [json], true);
  const ids = new Set(familyExtrusionsOfJson(json).extrusions.map((e) => e.id));
  probe(`familyExtrusionBoxes ${path}`, () => familyExtrusionBoxesTs(bytes, readCompoundFile, ids), 44, [bytes, [...ids]], true);
  const r = rng(bytes.length ^ 0x77);
  const cut = bytes.slice(0, randInt(r, 0, bytes.length));
  probe(`familyFile cut ${path}`, () => familyFileOf(classOf, cut, readCompoundFile), 42, [cut, classOf], true);
  probe(`familyExtrusionBoxes cut ${path}`, () => familyExtrusionBoxesTs(cut, readCompoundFile, ids), 44, [cut, [...ids]], true);
}

/** A made-up saved-parameters JSON as rvt-rs gives it: elements keyed by id, extrusion parameters among others. */
function madeUpSaved(r: () => number): string {
  const elements: Record<string, unknown[]> = {};
  for (let i = 0, n = randInt(r, 0, 8); i < n; i++) {
    const cls = pick(r, ["ExtrusionElem", "ExtrusionElem", "ExtrusionElem", "Wall", "ExtrusionElem "]);
    const id = randInt(r, 1, 60);
    const params = Array.from({ length: randInt(r, 0, 5) }, () => ({
      parameter_id: pick(r, [-1001800, -1001801, -1001801, -1001802, 7]),
      source_class: r() < 0.9 ? cls : null,
      source_element_id: id,
      storage_type: pick(r, ["Double", "Double", "Integer", "String"]),
      value: pick(r, [r() * 10, -r() * 5, 0, 1e-12, 9, "x", null, 3.5e8]),
    }));
    elements[String(pick(r, [id, id + 100]))] = params;
  }
  return JSON.stringify({ elements });
}
{
  const r = rng(0xe57);
  for (let i = 0; i < rounds / 3; i++) {
    const json = madeUpSaved(r);
    probe(`familyExtrusions made-up ${i}`, () => familyExtrusionsOfJson(json), 43, [json], true);
  }
}

/** A made-up family partition with 2020 records and 2027 FormElem heads (rvtFormElem.ts), and a class for some ids. */
function madeUpFamily(r: () => number): { part: Uint8Array; classOf: Map<number, string> } {
  const { part, ids } = madeUpPartition(r);
  const v = view(part);
  for (let k = 0, n = randInt(r, 0, 4); k < n; k++) {
    const at = randInt(r, 0, Math.max(0, part.length - 300));
    const size = pick(r, [120, 200, 300, 1000, 40]);
    v.setUint32(at, pick(r, ids), true);
    v.setUint32(at + 4, 0, true);
    v.setUint32(at + 8, size, true);
    v.setUint16(at + 12, 0x0604, true);
    v.setUint16(at + 14, 0, true);
    for (let i = at + 16; i + 8 <= Math.min(part.length, at + 16 + size); i += 8) {
      if (r() < 0.6) v.setFloat64(i, pick(r, [0, 1e-12, 1, -3.5, r() * 100 - 50, Number.NaN]), true);
    }
  }
  const classOf = new Map<number, string>();
  for (const id of ids) if (r() < 0.8) classOf.set(id, pick(r, ["FormElem", "ExtrusionElem", "ReferencePoint", "CurveElem", "Wall", ""]));
  return { part, classOf };
}
{
  const r = rng(0xf00d27);
  for (let i = 0; i < rounds / 3; i++) {
    const { part, classOf } = madeUpFamily(r);
    const cut = part.slice(0, randInt(r, 0, part.length));
    for (const p of [part, cut]) probe(`familyPartition made-up ${i}`, () => familyPartitionTs(p, classOf), 50, [p, classOf], true);
  }
}

// ---- vecMm, boundsOf, and the openings' frames, boxes and triangles (ops 51 to 61) ------------------------------------

const NUMS = [0, -0, 1, -1, 0.5, 1e-9, 2.5e6, -3.3, Number.NaN, 1e300, Number.POSITIVE_INFINITY];
const num = (r: () => number): number => (r() < 0.1 ? pick(r, NUMS) : r() * 40 - 20);
const triple = (r: () => number): [number, number, number] => [num(r), num(r), num(r)];
const pair = (x: number, y: number): [number, number] => [x, y];

/** A wall as wallFrameOf takes one: an extrusion's box, a location, a rotation and a Thickness parameter, some missing. */
function madeUpWall(r: () => number): Record<string, unknown> {
  return {
    extrusion: r() < 0.9 ? { width_feet: num(r), depth_feet: num(r) } : null,
    location_feet: r() < 0.9 ? triple(r) : null,
    rotation_radians: r() < 0.8 ? num(r) : null,
    property_set: r() < 0.5 ? null : { properties: [{ name: pick(r, ["Thickness", "Width"]), value: { value: pick(r, [num(r), null, "x", 0, 300]) } }] },
  };
}
function madeUpFrame(r: () => number): WallFrame {
  const a = r() * 6.28;
  return { start: pair(num(r), num(r)), u: pair(Math.cos(a), Math.sin(a)), n: pair(-Math.sin(a), Math.cos(a)), len: 500 + r() * 5000, thickness: 100 + r() * 400 };
}
function madeUpBox(r: () => number): WallBox {
  const a0 = num(r) * 100;
  const z0 = r() * 100;
  return { a0, a1: r() < 0.1 ? a0 - 1 : a0 + r() * 3000, n0: -r() * 300, n1: r() * 300, z0, z1: z0 + r() * 2500 };
}
{
  const r = rng(0xbeef51);
  for (let i = 0; i < rounds; i++) {
    const v = triple(r);
    probe(`vecMm ${i}`, () => vecMmTs(v), 51, [v], true);
    const boxes = Array.from({ length: randInt(r, 0, 4) }, () => ({ min: triple(r), max: triple(r) }));
    probe(`boundsOf ${i}`, () => boundsOfTs(boxes as never), 52, [boxes], true);
  }
}
{
  const r = rng(0x0a11ce);
  for (let i = 0; i < rounds; i++) {
    const e = madeUpWall(r);
    probe(`wallFrameOf ${i}`, () => wallFrameOf(e as never), 54, [e], true);
    const frame = madeUpFrame(r);
    const faces = Array.from({ length: randInt(r, 0, 6) }, () => Array.from({ length: randInt(r, 0, 12) }, () => num(r)));
    probe(`openingBoxIn ${i}`, () => openingBoxIn(frame, faces), 55, [frame, faces], true);
    const box = madeUpBox(r);
    probe(`boxTriangles ${i}`, () => boxTriangles(frame, box), 60, [frame, box], true);
    const tris = r() < 0.5 ? boxTriangles(frame, box) : Array.from({ length: 9 * randInt(r, 0, 8) }, () => num(r));
    probe(`signedVolume ${i}`, () => signedVolume(tris), 58, [tris], true);
    probe(`isClosed ${i}`, () => isClosed(tris), 59, [tris], true);
    probe(`holeRays ${i}`, () => holeRays(tris, frame, box), 61, [tris, frame, box], true);
    const faces2 = Array.from({ length: randInt(r, 0, 5) }, () => Array.from({ length: randInt(r, 0, 9) }, () => randInt(r, 0, 20)));
    probe(`triangulate ${i}`, () => triangulate(faces2), 57, [faces2], true);
  }
}

// ---- made-up IFC for the openings: the entities ifcOpeningsTs reads, some lines dropped, and noise (ops 45, 53, 56) ----

function ifcChain(r: () => number, base: number): string[] {
  const id = (k: number): string => `#${base + k}`;
  const f = (x: number): string => x.toFixed(3);
  const gid = "0YvCtAzvr0sfNpnxk9xGO5";
  const lines = [
    `${id(1)}=IFCCARTESIANPOINT((${f(r() * 20 - 10)},${f(r() * 20 - 10)},${f(r() * 20 - 10)}));`,
    `${id(2)}=IFCDIRECTION((0.,0.,1.));`,
    `${id(3)}=IFCDIRECTION((1.,0.,0.));`,
    `${id(4)}=IFCAXIS2PLACEMENT3D(${id(1)},${id(2)},${id(3)});`,
    `${id(5)}=IFCLOCALPLACEMENT($,${id(4)});`,
    `${id(6)}=IFCCARTESIANPOINT((${f(r())},${f(r())}));`,
    `${id(7)}=IFCAXIS2PLACEMENT2D(${id(6)},$);`,
    `${id(8)}=IFCRECTANGLEPROFILEDEF(.AREA.,'x',${id(7)},${f(r() * 2000)},${f(r() * 2000)});`,
    `${id(9)}=IFCEXTRUDEDAREASOLID(${id(8)},${id(4)},${id(2)},${f(r() * 300)});`,
    `${id(10)}=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(${id(9)}));`,
    `${id(11)}=IFCPRODUCTDEFINITIONSHAPE($,$,(${id(10)}));`,
    `${id(12)}=IFCOPENINGELEMENT('${gid}',$,'Opening <x> ${randInt(r, 1, 9999)}',$,$,${id(5)},${id(11)},$);`,
    `${id(13)}=IFCRELVOIDSELEMENT('${gid}',$,$,$,${id(20)},${id(12)});`,
    `${id(14)}=IFCRELFILLSELEMENT('${gid}',$,$,$,${id(12)},${id(21)});`,
    `${id(20)}=IFCWALL('${gid}',$,'Basic Wall:Ext ${randInt(r, 1, 9999)}',$,$,${id(5)},$,$);`,
    `${id(21)}=IFCDOOR('${gid}',$,'Door:Single ${randInt(r, 1, 9999)}',$,$,${id(5)},$,$,$);`,
  ];
  return lines.filter(() => r() > 0.04);
}
function ifcSoup(r: () => number): string {
  const chains = Array.from({ length: randInt(r, 0, 3) }, (_, c) => ifcChain(r, 100 * (c + 1)).join(pick(r, ["\n", "\r\n"])));
  const noise = Array.from({ length: randInt(r, 0, 8) }, () => ifcLine(r));
  return [...chains, ...noise].join("\n");
}
{
  const r = rng(0x1f0c5);
  for (let i = 0; i < rounds / 3; i++) {
    const text = ifcSoup(r);
    probe(`ifcOpenings made-up ${i}`, () => ifcOpeningsTs(text), 45, [text], true);
    probe(`parseStep made-up ${i}`, () => parseStep(text), 53, [text], true);
    const cut = text.slice(0, randInt(r, 0, text.length));
    probe(`ifcOpenings made-up cut ${i}`, () => ifcOpeningsTs(cut), 45, [cut], true);
    for (const o of ifcOpeningsTs(text).openings.slice(0, 3)) {
      const frame = madeUpFrame(r);
      probe(`outlineIn made-up ${i}`, () => outlineIn(frame, o), 56, [frame, o], true);
    }
  }
}

// ---- timing: the Revit functions, module against TypeScript, on the largest sample of each kind -------------------------

const clock = (f: () => unknown): number => {
  const t = performance.now();
  f();
  return performance.now() - t;
};
if (largestRevit.bytes.length) {
  const { path, bytes } = largestRevit;
  const name = basename(path);
  const m = clock(() => wasm.strict(41, [bytes, name]));
  const t = clock(() => readRevitTs(bytes, name));
  console.log(`timing readRevit on ${path} (${bytes.length.toLocaleString("en")} bytes): module ${m.toFixed(1)} ms, TypeScript ${t.toFixed(1)} ms`);
}
if (largestFamily.bytes.length) {
  const { path, bytes } = largestFamily;
  const classOf = classOfFamily(rvtRs, bytes);
  const json = rvtRs.savedParameters(bytes, allIds, null);
  const ids = new Set(familyExtrusionsOfJson(json).extrusions.map((e) => e.id));
  const m = clock(() => wasm.strict(42, [bytes, classOf]));
  const t = clock(() => familyFileOf(classOf, bytes, readCompoundFile));
  console.log(`timing familyFile on ${path} (${bytes.length.toLocaleString("en")} bytes, census left out): module ${m.toFixed(1)} ms, TypeScript ${t.toFixed(1)} ms`);
  const me = clock(() => wasm.strict(43, [json]));
  const te = clock(() => familyExtrusionsOfJson(json));
  console.log(`timing rvtFamilyExtrusions on its census JSON (${json.length.toLocaleString("en")} characters): module ${me.toFixed(1)} ms, TypeScript ${te.toFixed(1)} ms`);
  const mb = clock(() => wasm.strict(44, [bytes, [...ids]]));
  const tb = clock(() => familyExtrusionBoxesTs(bytes, readCompoundFile, ids));
  console.log(`timing familyExtrusionBoxes on ${path} (${ids.size} extrusions): module ${mb.toFixed(1)} ms, TypeScript ${tb.toFixed(1)} ms`);
}
if (largestIfc) {
  const m = clock(() => wasm.strict(45, [largestIfc]));
  const t = clock(() => ifcOpeningsTs(largestIfc));
  console.log(`timing ifcOpenings on ${largestIfc.length.toLocaleString("en")} characters: module ${m.toFixed(1)} ms, TypeScript ${t.toFixed(1)} ms`);
}

console.log(`${compared.toLocaleString("en")} comparisons, ${handed} handed to the TypeScript, ${failures} failures`);
if (failures) process.exitCode = 1;
