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
import { join } from "node:path";
import { isCompoundFile, readCompoundFile } from "@rodeo.build/codecs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { ifcGlobalIdsTs, globalIdHexTs } from "./rvtGlobalIds.ts";
import { findLevelFrames, findLevelFramesTs, placesOfTs, readLevelFrameTs } from "./rvtLevelFrames.ts";
import { extrusionBoxesOf, extrusionBoxesOfTs } from "./rvtFamilySolids.ts";
import { inflatePartitionTs } from "./rvtRecordGrids.ts";
import { readWith, type RvtModule } from "./rvtModel.ts";
import { wasm } from "./wasm.ts";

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
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

function record(label: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d) {
    failures++;
    console.log(`FAIL ${label}: ${d}`);
  }
}

/** A probe: the module's operation against the TypeScript function, from the module straight. */
function probe(label: string, ts: () => unknown, op: number, input: unknown[]): void {
  const want = run(ts);
  const got = run(() => wasm.strict(op, input));
  record(label, got, want);
}

/** A routed function, as the program calls it (module in use), against the TypeScript function. NO_WASM is a failure. */
function routed(label: string, routedFn: () => unknown, tsFn: () => unknown): void {
  const original = wasm.call;
  let fellBack = false;
  wasm.call = (op: number, input: unknown) => {
    const v = original.call(wasm, op, input);
    if (v === NO_WASM) fellBack = true;
    return v;
  };
  try {
    record(label, run(routedFn), run(tsFn));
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
  // the same text changed and cut short
  const r = rng(ifc.length);
  for (let k = 0; k < 2; k++) {
    const cut = ifc.slice(0, randInt(r, 0, ifc.length));
    const changed = ifc.replace(/'\d+'/g, (m) => (r() < 0.3 ? "'x'" : m));
    probe(`ifcGlobalIds cut ${path}`, () => ifcGlobalIdsTs(cut), 30, [cut]);
    probe(`ifcGlobalIds changed ${path}`, () => ifcGlobalIdsTs(changed), 30, [changed]);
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

console.log(`${compared.toLocaleString("en")} comparisons, ${handed} handed to the TypeScript, ${failures} failures`);
if (failures) process.exitCode = 1;
