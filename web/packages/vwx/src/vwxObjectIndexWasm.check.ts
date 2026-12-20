// Checks the object index's helpers (slice 13f, step 1: rust/src/index_helpers.rs, probes 1080 to 1087, see lib.rs)
// against the TypeScript, to the bit (differ: numbers by Object.is, keys in order). Run from web/:
//   npx tsx packages/vwx/src/vwxObjectIndexWasm.check.ts </dev/null
// Parts: (1) every record of each drawing in the public vwx samples (VWX_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively): readMarkers, readDropShadow and, on what they give,
// mirrorMarkers; (2) made-up records and markers, seeded: aux children of the types read, markers and shadows
// changed, cut short, and the flags, plan line lists, and type numbers the functions take; (3) the constants and
// TYPE_NAMES; (4) timings: the TypeScript against one module call per record on the largest sample.
// A trap or any difference fails; a module hand-off is counted.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { BY_CLASS_BITS, byClassGroups } from "./attrs.ts";
import { readContainer } from "./container.ts";
import { WORKSHEET_FILL, WORKSHEET_TEXT, guidOf, objectWalk, placedShape, shapeOf, type Model } from "./model.ts";
import { openVwx } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import type { Affine, ObjectInfo } from "./types.ts";
import { planLinesBox } from "./planLines.ts";
import { mirrorMarkers, readMarkers } from "./markers.ts";
import { buildTree, Rec, splitRecords, TYPE_NAMES } from "./records.ts";
import { readDropShadow } from "./shadow.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MAX_CASES = Number(process.env.VWX_INDEX_CASES ?? 3000);

let failures = 0;
let compared = 0;
let handed = 0;
let skipped = 0;
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 40) shown.push(`${what}: ${detail}`);
};

/** Compares one operation's result with the TypeScript's value. */
function compare(label: string, op: number, input: unknown[], ts: unknown): void {
  compared++;
  let rust: unknown;
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    fail(label, `module: ${(e as Error).message}`);
    return;
  }
  const d = differ(rust, ts);
  if (d) fail(label, d);
}

/** Compares a TypeScript function's outcome (a value, or its thrown message) with the module's. */
function compareOutcome(label: string, op: number, input: unknown[], f: () => unknown): void {
  let ts: unknown;
  try {
    ts = f();
  } catch (e) {
    ts = `threw: ${(e as Error).message}`;
  }
  if (typeof ts === "string" && ts.startsWith("threw: ")) {
    fail(label, `the TypeScript threw ${ts.slice(7)}`);
    return;
  }
  // how often each helper gives a value rather than null, so the made-up cases can be seen to reach it
  const kind = label.split(" ")[0]!;
  const t = (tally[kind] ??= { value: 0, none: 0 });
  if (ts === null || ts === undefined) t.none++;
  else t.value++;
  compare(label, op, input, ts);
}

/** A record as the module reads it: its type and its children (type, data, hasNext). */
function recValue(r: { type: number; children: readonly { type: number; data: Uint8Array; hasNext: boolean }[] }) {
  return { type: r.type, children: r.children.map((c) => ({ type: c.type, data: c.data, hasNext: c.hasNext })) };
}

/** Walks a folder's drawings. */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

/** A seeded generator (mulberry32), so a failure's seed reproduces it. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const SPECIAL = [NaN, Infinity, -Infinity, 0, -0, 1e300, -1e-300, 2.5, -1, 360];
function num(r: () => number, scale = 100): number {
  if (r() < 0.05) return pick(r, SPECIAL);
  if (r() < 0.3) return Math.floor(r() * 13) - 6;
  return (r() * 2 - 1) * scale;
}

/** A made-up record's data: random bytes, with the fields the helpers read set to values they take. */
function madeData(r: () => number, type: number): Uint8Array {
  const len = pick(r, [0, 0x10, 0x2e, 0x4f, 0x50, 0x59, 0x5a, 0x63, 0x6e, 0x70, 0x71, 100, 112, 128]);
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) d[i] = r() < 0.5 ? Math.floor(r() * 256) : pick(r, [0, 1, 2, 3, 0xff, 0x6d]);
  const view = new DataView(d.buffer);
  if (type === 125) {
    for (const off of [0x50, 0x5a]) {
      if (off + 10 > len) continue;
      d[off] = pick(r, [0, 2, 3, 1, 0xff]);
      view.setUint16(off + 2, pick(r, [0, 1, 100, 0xffff, 16384, Math.floor(r() * 65536)]), true);
      d[off + 4] = pick(r, [0, 15, 45, 90, 91, 255, Math.floor(r() * 256)]);
      d[off + 7] = pick(r, [1, 1, 0, 0x6d, 0xff]);
      view.setUint16(off + 8, pick(r, [0, 2048, Math.floor(r() * 65536)]), true);
    }
  }
  if (type === 101 && len >= 0x70) {
    d[0x50] = pick(r, [1, 1, 0, 2]);
    view.setFloat64(0x54, pick(r, [0.1, 0, -0.5, 0.05, 2, NaN, Infinity]) ?? 0, true);
    view.setFloat64(0x5c, pick(r, [0.05, 0, -1, 0.2, 0.9]), true);
    view.setFloat64(0x64, pick(r, [135, 315, -90, 0, 360, NaN]), true);
    view.setUint16(0x6c, Math.floor(r() * 300), true);
    d[0x6e] = pick(r, [75, 0, 100, 255, Math.floor(r() * 256)]);
  }
  return d;
}

/** A made-up record: some children of the types the helpers look at, each with a `hasNext` flag, sometimes cut short. */
function madeRec(r: () => number): { type: number; children: { type: number; data: Uint8Array; hasNext: boolean }[] } {
  const type = pick(r, [2, 5, 6, 21, 2, 5, 6, 21, 3, 0, 40, 101]);
  const n = 1 + Math.floor(r() * 4);
  const children = [];
  for (let i = 0; i < n; i++) {
    const ct = pick(r, [125, 125, 101, 101, 76, 2]);
    children.push({ type: ct, data: madeData(r, ct), hasNext: r() < 0.6 });
  }
  return { type, children };
}

/** Markers as readMarkers gives them, made up: either end may be missing, and a style may be one not drawn. */
function madeMarkers(r: () => number): Record<string, unknown> {
  const one = () => ({ style: pick(r, ["arrow", "dot", "slash"]), size: Math.abs(num(r, 0.5)) + 0.001, angle: pick(r, [15, 30, 45, 90, -45, 0]), width: num(r, 0.1) });
  const out: Record<string, unknown> = {};
  const roll = r();
  if (roll < 0.4 || roll >= 0.8) out.start = r() < 0.1 ? null : one();
  if (roll >= 0.4) out.end = r() < 0.1 ? undefined : one();
  return out;
}

/** The lists (plan lines, typed or plain) and the placements planLinesBox takes. */
function madePlanned(r: () => number): Record<string, unknown> {
  const n = Math.floor(r() * 41);
  const xs = Array.from({ length: n }, () => num(r));
  const lines = r() < 0.5 ? new Float64Array(xs) : xs;
  const out: Record<string, unknown> = {};
  const roll = r();
  if (roll < 0.9) out.planLines = roll < 0.05 ? null : lines;
  if (r() < 0.5) out.planPlace = { a: num(r, 2), b: num(r, 2), c: num(r, 2), d: num(r, 2), e: num(r), f: num(r) };
  return out;
}

// ---- part 1: the drawings' records ---------------------------------------------------------------------------------

let samplesRead = 0;
let samplesSkipped = 0;
let largest: { path: string; recs: Rec[] } | null = null;
let recordsSeen = 0;
const tally: Record<string, { value: number; none: number }> = {};
for (const path of walk(sampleDir)) {
  let recs: Rec[];
  try {
    const c = readContainer(readFileSync(path));
    recs = splitRecords(c.raw);
    buildTree(recs);
  } catch {
    samplesSkipped++;
    continue;
  }
  samplesRead++;
  const label = path.slice(sampleDir.length + 1);
  const stride = Math.max(1, Math.ceil(recs.length / MAX_CASES));
  for (let i = 0; i < recs.length; i += stride) {
    const r = recs[i]!;
    recordsSeen++;
    const tag = `${label} record ${i}`;
    compareOutcome(`readMarkers ${tag}`, 1080, [recValue(r)], () => readMarkers(r));
    compareOutcome(`readDropShadow ${tag}`, 1082, [recValue(r)], () => readDropShadow(r));
    const marked = readMarkers(r);
    if (marked) compareOutcome(`mirrorMarkers ${tag}`, 1081, [marked], () => mirrorMarkers(marked));
  }
  if (!largest || recs.length > largest.recs.length) largest = { path, recs };
}
console.log(`samples: ${samplesRead} read, ${samplesSkipped} skipped; ${recordsSeen} records checked`);

// ---- part 2: made-up records, markers, flags, lists and type numbers -----------------------------------------------

const r = rng(0x13f);
const MADE = Number(process.env.VWX_INDEX_TREES ?? 2500);
for (let k = 0; k < MADE; k++) {
  const rec = madeRec(r);
  const asRec = rec as unknown as Rec;
  compareOutcome(`readMarkers made-up ${k}`, 1080, [rec], () => readMarkers(asRec));
  compareOutcome(`readDropShadow made-up ${k}`, 1082, [rec], () => readDropShadow(asRec));
  const mk = madeMarkers(r);
  compareOutcome(`mirrorMarkers made-up ${k}`, 1081, [mk], () => mirrorMarkers(mk as never));
  const flags = r() < 0.5 ? pick(r, [0x24, 0x3ff, 0, 0x200, 0xc0, 0x100000000 + Math.floor(r() * 1024), -1, 8.5, NaN, Infinity, -0]) : Math.floor(r() * 0xffff);
  compareOutcome(`byClassGroups ${flags}`, 1083, [flags], () => byClassGroups(flags));
  const planned = madePlanned(r);
  compareOutcome(`planLinesBox made-up ${k}`, 1084, [planned], () => planLinesBox(planned as never));
}
// the flags of every bit combination the groups can take, as BY_CLASS_BITS gives them
for (let bits = 0; bits < 1024; bits++) {
  compareOutcome(`byClassGroups bits ${bits}`, 1083, [bits], () => byClassGroups(bits));
}
// a flag word that sets every group's bits at once, and one that sets some of each group's bits only
for (const bits of Object.values(BY_CLASS_BITS)) compareOutcome(`byClassGroups group ${bits}`, 1083, [bits], () => byClassGroups(bits));

// ---- part 3: constants and TYPE_NAMES ------------------------------------------------------------------------------

compare("worksheetAttributes", 1085, [], { fill: WORKSHEET_FILL, text: WORKSHEET_TEXT });
compare("typeNames", 1086, [], TYPE_NAMES);
const typeCases: unknown[] = [];
for (let n = -2; n <= 130; n++) typeCases.push(n);
typeCases.push(-0, 0.5, 2.0000001, NaN, Infinity, -Infinity, 1e21, 2 ** 53, 101.0);
for (const n of typeCases) compare(`typeName ${n}`, 1087, [n], (TYPE_NAMES as Record<number, string>)[n as number]);

// ---- part 5: info_ on a held drawing's records (op 1091): the public samples, made-up and cut drawings ---------------

/** info_ is the Model's private method: the check calls it on the opened Model, and the module's op 1091 must agree with it. */
type InfoFn = (rec: Rec, id: string, layerId: string, parentId: string | null, shape: unknown, m: Affine) => ObjectInfo;
const LAYER_TAG = "L13g";
const IDENTITY_M: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/** An affine with the special values the numbers can take (a flipped, scaled or turned placement, and some that are not). */
function randomAffine(r: () => number): Affine {
  if (r() < 0.25) return { a: num(r, 1), b: num(r, 1), c: num(r, 1), d: num(r, 1), e: num(r, 4000), f: num(r, 4000) };
  return { a: num(r, 2), b: num(r, 2), c: num(r, 2), d: num(r, 2), e: num(r, 1000), f: num(r, 1000) };
}

let infoCases = 0;
/** info_ on each record, with the identity and seeded placements, and the shape the caller would give it (its own, a placed one, or none). */
function infoOf(model: Model, recs: readonly Rec[], r: () => number, tag: string, per: number): void {
  const mirror = model.heldMirror();
  if (!mirror) {
    skipped++;
    return;
  }
  const info = (model as unknown as { info_: InfoFn }).info_.bind(model);
  for (const rec of recs) {
    const id = guidOf(rec);
    const parentId = rec.parent ? guidOf(rec.parent) : null;
    for (let j = 0; j < per; j++) {
      const m = j === 0 ? IDENTITY_M : randomAffine(r);
      const shape = j % 3 === 0 ? shapeOf(rec) : j % 3 === 1 ? placedShape(rec, m) : null;
      infoCases++;
      compareOutcome(`info_ ${tag} rec ${rec.index}`, 1091, [mirror.id, rec.index, id, LAYER_TAG, parentId, shape, m], () => info(rec, id, LAYER_TAG, parentId, shape, m));
    }
  }
}

/** Every object of a drawing's layers (the layer records and what they hold). */
function objectRecs(model: Model): Rec[] {
  return model.layerRecs.flatMap((l) => [...objectWalk(l)]);
}

/** The bytes with `n` bytes changed at seeded places (a made-up drawing: most open, some are refused). */
function scrambled(bytes: Uint8Array, r: () => number, n: number): Uint8Array {
  const out = bytes.slice();
  for (let i = 0; i < n; i++) out[Math.floor(r() * out.length)] = Math.floor(r() * 256);
  return out;
}

const samplePaths = walk(sampleDir);
let sampleModels = 0;
let openFails = 0;
for (const p of samplePaths) {
  const bytes = new Uint8Array(readFileSync(p));
  let model: Model;
  try {
    model = openVwx(bytes, p.split("/").pop()!).doc as Model;
  } catch {
    openFails++;
    continue;
  }
  sampleModels++;
  infoOf(model, objectRecs(model), rng(0x13900 + sampleModels), p.split("/").pop()!, 4);
}
// made-up and cut drawings: changed bytes, and a cut copy, of each sample small enough to scramble quickly
let madeModels = 0;
for (const p of samplePaths.slice(0, 40)) {
  const bytes = new Uint8Array(readFileSync(p));
  if (bytes.length > 4_000_000) continue;
  const r = rng(0x13a00 + madeModels);
  for (const made of [scrambled(bytes, r, 12), scrambled(bytes, r, 200), bytes.slice(0, Math.floor(bytes.length * 0.6))]) {
    let model: Model;
    try {
      model = openVwx(made, "made.vwx").doc as Model;
    } catch {
      continue;
    }
    madeModels++;
    infoOf(model, objectRecs(model).slice(0, 400), r, `made-up ${madeModels}`, 3);
  }
}
console.log(`info_: ${sampleModels} sample drawing(s) (${openFails} refused to open), ${madeModels} made-up or cut drawing(s), ${infoCases} cases`);

// ---- part 6: the plain object list of each layer (op 1090) against Model.objects(), and seeded edits ------------------

/** The kinds the module may hand over in a layer's list, in place: a plug-in, a symbol instance or a worksheet image
 * whose drawing it hands to the TypeScript. */
const LEFT = new Set([15, 56, 86]);

/**
 * Splits Model.objects(layer) the way the module lists it, given the ids it handed over: those objects in order, and
 * the rest, with what is under a handed-over object dropped (by the parentId chain).
 */
function splitLeftOut(list: readonly ObjectInfo[], handed: ReadonlySet<string>): { kept: ObjectInfo[]; leftIds: string[]; leftTypes: Record<number, number>; under: number } {
  const byId = new Map<string, ObjectInfo>();
  for (const o of list) if (!byId.has(o.id)) byId.set(o.id, o);
  const underLeft = (o: ObjectInfo): boolean => {
    let cur = o.parentId ? byId.get(o.parentId) : undefined;
    for (let depth = 0; cur && depth < 10_000; depth++) {
      if (handed.has(cur.id)) return true;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return false;
  };
  const kept: ObjectInfo[] = [];
  const leftIds: string[] = [];
  const leftTypes: Record<number, number> = {};
  let under = 0;
  for (const o of list) {
    if (underLeft(o)) {
      under++;
      continue;
    }
    if (handed.has(o.id)) {
      leftIds.push(o.id);
      leftTypes[o.type] = (leftTypes[o.type] ?? 0) + 1;
      continue;
    }
    kept.push(o);
  }
  return { kept, leftIds, leftTypes, under };
}

let layerLists = 0;
let layerObjects = 0;
const leftTotal: Record<number, number> = {};
let underTotal = 0;
let handed6 = 0;
let expandedSymbols = 0;
let listedPlugins = 0;
const handedPlugins = new Map<string, number>();
const pluginNames = new Map<string, number>();
let expandedSymbolParts = 0;
let expandedSheets = 0;
let expandedSheetParts = 0;
/** The module's list of each layer against Model.objects(): the kept objects equal, the left-out ones in their places. */
function compareLayers(model: Model, tag: string): void {
  const mirror = model.heldMirror();
  if (!mirror) {
    skipped++;
    return;
  }
  model.layerRecs.forEach((layer, k) => {
    const list = model.objects(guidOf(layer));
    let got: unknown[];
    try {
      got = wasm.strict(1090, [mirror.id, k, model.info.units]) as unknown[];
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        handed6++;
        return;
      }
      fail(`objects ${tag} layer ${k}`, `module: ${(e as Error).message}`);
      return;
    }
    const isMarker = (x: unknown): x is { id: string; type: number; handOver: boolean } =>
      typeof x === "object" && x !== null && (x as { handOver?: boolean }).handOver === true;
    const markers = got.filter(isMarker);
    const rest = got.filter((x) => !isMarker(x));
    const split = splitLeftOut(list, new Set(markers.map((m) => m.id)));
    // what the module may not hand over: anything but a plug-in, a symbol instance or a worksheet image
    for (const m of markers) if (!LEFT.has(m.type)) fail(`objects ${tag} layer ${k}`, `handed over a ${m.type}`);
    // the plug-ins it hands over, by name
    const named = model as unknown as { rec(id: string): unknown; pluginName(r: unknown): string | null };
    for (const m of markers) {
      if (m.type !== 86) continue;
      const name = named.pluginName(named.rec(m.id)) ?? "(none)";
      handedPlugins.set(name, (handedPlugins.get(name) ?? 0) + 1);
    }
    for (const o of split.kept) {
      if (o.type !== 86) continue;
      listedPlugins++;
      const name = named.pluginName(named.rec(o.id)) ?? "(none)";
      pluginNames.set(name, (pluginNames.get(name) ?? 0) + 1);
    }
    for (const o of split.kept) {
      if (o.parentId && /\/\d+$/.test(o.id)) {
        const parent = list.find((x) => x.id === o.parentId);
        if (parent?.type === 15) expandedSymbolParts++;
        else if (parent?.type === 56) expandedSheetParts++;
      }
      if (o.type === 15) expandedSymbols++;
      if (o.type === 56 && !o.id.includes("/")) expandedSheets++;
    }
    layerLists++;
    layerObjects += list.length;
    underTotal += split.under;
    for (const [t, n] of Object.entries(split.leftTypes)) leftTotal[Number(t)] = (leftTotal[Number(t)] ?? 0) + n;
    compared++;
    const dm = differ(markers.map((m) => m.id), split.leftIds);
    if (dm) fail(`objects ${tag} layer ${k} hand-over ids`, dm);
    const dk = differ(rest, split.kept);
    if (dk) fail(`objects ${tag} layer ${k}`, dk);
  });
}

// the public samples' layers, as opened
let sampleLists = 0;
for (const p of samplePaths) {
  const bytes = new Uint8Array(readFileSync(p));
  let model: Model;
  try {
    model = openVwx(bytes, p.split("/").pop()!).doc as Model;
  } catch {
    continue;
  }
  sampleLists++;
  compareLayers(model, p.split("/").pop()!);
}
// blank drawings in mm and feet and inches, and seeded edits through the session on a blank drawing (the mirror follows)
for (const units of ["mm", "ftin"] as const) {
  compareLayers(openVwx(blankDrawing(units), `blank-${units}.vwx`).doc as Model, `blank ${units}`);
}
const EDIT_RUNS = Number(process.env.VWX_EDIT_RUNS ?? 6);
const EDIT_STEPS = Number(process.env.VWX_EDIT_STEPS ?? 40);
let edits = 0;
for (let run = 0; run < EDIT_RUNS; run++) {
  const r = rng(0x13b00 + run);
  const s = openVwx(blankDrawing("mm"), `edit-${run}.vwx`);
  const model = s.doc as Model;
  for (let step = 0; step < EDIT_STEPS; step++) {
    const designs = model.layers().filter((l) => l.kind === "design");
    if (designs.length === 0) break;
    const layer = designs[Math.floor(r() * designs.length)]!.id;
    const ids = model.objects(layer).map((o) => o.id);
    const x = Math.floor(r() * 20000);
    const y = Math.floor(r() * 20000);
    const k = Math.floor(r() * 8);
    // top-level objects only (an expansion's part has no record to edit)
    const own = ids.filter((id) => !id.includes("/"));
    const defs = model.symbolDefs();
    try {
      if (k <= 1 || own.length === 0) s.addObject(layer, { kind: "rect", x0: x, y0: y, x1: x + 800 + Math.floor(r() * 3000), y1: y + 500 + Math.floor(r() * 2000) }, undefined, { penFore: Math.floor(r() * 8) });
      else if (k === 2) s.deleteObjects([own[Math.floor(r() * own.length)]!]);
      else if (k === 3) s.moveObjects([own[Math.floor(r() * own.length)]!], Math.floor(r() * 400) - 200, Math.floor(r() * 400) - 200);
      else if (k === 4) s.setAttributes([own[Math.floor(r() * own.length)]!], { penFore: Math.floor(r() * 8) });
      // a symbol made of one to three objects (an instance among them nests one definition in another)
      else if (k === 5) s.createSymbol([...new Set([0, 1, 2].slice(0, 1 + Math.floor(r() * 3)).map(() => own[Math.floor(r() * own.length)]!))], `S${run}.${step}`);
      else if (defs.length > 0) s.insertSymbol(layer, defs[Math.floor(r() * defs.length)]!.index, { x, y });
      else s.addObject(layer, { kind: "line", a: { x, y }, b: { x: x + 900, y: y + 300 } });
      edits++;
    } catch {
      // a refused edit: the lists must still agree
    }
    compareLayers(model, `edit ${run}.${step}`);
  }
}
let sampleEdits = 0;
for (const p of samplePaths) {
  const bytes = new Uint8Array(readFileSync(p));
  let s: ReturnType<typeof openVwx>;
  try {
    s = openVwx(bytes, p.split("/").pop()!);
  } catch {
    continue;
  }
  const model = s.doc as Model;
  const layerOf = new Map<string, string>();
  const instances: string[] = [];
  for (const l of model.layers()) {
    for (const o of model.objects(l.id)) {
      if ((o.type === 15 || o.type === 86) && !o.id.includes("/") && !o.parentId) {
        instances.push(o.id);
        layerOf.set(o.id, l.id);
      }
    }
  }
  if (instances.length === 0) continue;
  const r = rng(0x13c00 + sampleEdits);
  const defs = model.symbolDefs();
  for (let step = 0; step < 16; step++) {
    const live = instances.filter((id) => model.object(id));
    if (live.length === 0) break;
    const id = live[Math.floor(r() * live.length)]!;
    const k = Math.floor(r() * 4);
    try {
      if (k === 0) s.moveObjects([id], Math.floor(r() * 400) - 200, Math.floor(r() * 400) - 200);
      else if (k === 1) s.setAttributes([id], { penFore: Math.floor(r() * 8) });
      else if (k === 2) s.deleteObjects([id]);
      else if (defs.length > 0) instances.push(s.insertSymbol(layerOf.get(id)!, defs[Math.floor(r() * defs.length)]!.index, { x: Math.floor(r() * 5000), y: Math.floor(r() * 5000) }));
      sampleEdits++;
    } catch {
      // a refused edit: the lists must still agree
    }
    compareLayers(model, `${p.split("/").pop()} edit ${step}`);
  }
}
console.log(`symbol and plug-in edits on the samples that place them: ${sampleEdits}`);

// Landmark plants and Spaces: no public sample holds one, so each plug-in kind a sample holds is named Plant, then
// Space, through the session (its name table written as an edit, undone after): the module then reads its path group
// by the plant's Poly Display (a field the others don't have, so hidden) and a Space's kept data as unlisted
let renamed = 0;
let renamedTook = 0;
let renamedChanged = 0;
for (const p of samplePaths) {
  let s: ReturnType<typeof openVwx>;
  try {
    s = openVwx(new Uint8Array(readFileSync(p)), p.split("/").pop()!);
  } catch {
    continue;
  }
  const model = s.doc as Model;
  const x = model as unknown as { names: Map<number, string>; recs: Rec[]; pluginName(r: Rec): string | null };
  const kinds = new Set<string>();
  for (const r of x.recs) {
    const n = r.type === 86 ? x.pluginName(r) : null;
    if (n) kinds.add(n);
  }
  const internals = s as unknown as { plan(): unknown; writeNames(p: unknown, names: Map<number, string>): void; commit(p: unknown, kind: string, ids: string[]): void };
  for (const kind of [...kinds].slice(0, 6)) {
    const index = [...x.names].find(([, n]) => n === kind)?.[0];
    if (index === undefined) continue;
    const before = model.layers().reduce((n, l) => n + model.objects(l.id).length, 0);
    for (const as of ["Plant", "Space"]) {
      const names = new Map(x.names);
      names.set(index, as);
      const plan = internals.plan();
      internals.writeNames(plan, names);
      internals.commit(plan, "all", []);
      renamed++;
      if (x.recs.some((r) => r.type === 86 && x.pluginName(r) === as)) renamedTook++;
      const total = model.layers().reduce((n, l) => n + model.objects(l.id).length, 0);
      if (total !== before) renamedChanged++;
      compareLayers(model, `${p.split("/").pop()} ${kind} as ${as}`);
      s.undo();
    }
  }
}
console.log(`plug-in kinds compared as Landmark plants and as Spaces: ${renamed} (${renamedTook} took the name, ${renamedChanged} changed what is listed)`);
console.log(`layers: ${sampleLists} sample drawing(s) and ${EDIT_RUNS} edited run(s) (${edits} edits) compared; ${layerLists} layer lists, ${layerObjects} objects in the TypeScript's lists`);
console.log(`listed by the module: ${expandedSymbols} symbol instances with ${expandedSymbolParts} parts, ${expandedSheets} worksheet images with ${expandedSheetParts} cells`);
console.log(`plug-ins listed by the module: ${listedPlugins}; handed over in place (by type): ${JSON.stringify(leftTotal)}, ${underTotal} objects under them; plug-ins handed over by name: ${JSON.stringify([...handedPlugins])}; layers handed to the TypeScript whole: ${handed6}`);

// timing of the object lists (op 1090 over every layer, against Model.objects over every layer, both on a newly opened Model)
if (largest) {
  const bytes = new Uint8Array(readFileSync(largest.path));
  const cold = openVwx(bytes, "big.vwx").doc as Model;
  let t0 = performance.now();
  for (const l of cold.layerRecs) cold.objects(guidOf(l));
  const tsObjects = performance.now() - t0;
  const warm = openVwx(bytes, "big.vwx").doc as Model;
  t0 = performance.now();
  const mirror = warm.heldMirror();
  const openMs = performance.now() - t0;
  if (!mirror) throw new Error("no held mirror for the timing");
  t0 = performance.now();
  for (let k = 0; k < warm.layerRecs.length; k++) wasm.strict(1090, [mirror.id, k, warm.info.units]);
  const rustObjects = performance.now() - t0;
  console.log(`timing op 1090, largest sample (${warm.layerRecs.length} layers): Model.objects ${tsObjects.toFixed(1)} ms cold; module ${rustObjects.toFixed(1)} ms (the mirror opened before it: ${openMs.toFixed(1)} ms)`);
}

// ---- part 4: timings----------------------------------------------------------------------------------------------

if (largest) {
  const recs = largest.recs;
  const values = recs.map((x) => recValue(x));
  let t0 = performance.now();
  for (const x of recs) {
    readMarkers(x);
    readDropShadow(x);
  }
  const tsMs = performance.now() - t0;
  t0 = performance.now();
  for (const v of values) {
    wasm.strict(1080, [v]);
    wasm.strict(1082, [v]);
  }
  const rustMs = performance.now() - t0;
  console.log(`timing, largest sample (${recs.length} records): TypeScript ${tsMs.toFixed(1)} ms, module ${rustMs.toFixed(1)} ms (one call per record and helper)`);
}

for (const [k, t] of Object.entries(tally)) console.log(`  ${k}: ${t.value} gave a value, ${t.none} gave none`);
console.log(`compared ${compared} results, ${handed} handed to the TypeScript, ${failures} failure(s)`);
for (const s of shown) console.log(`  FAIL ${s}`);
if (failures > 0) {
  console.log("vwxObjectIndexWasm: FAIL");
  process.exit(1);
}
console.log("vwxObjectIndexWasm: ok");
console.log(`plug-ins listed, by name (over every comparison): ${JSON.stringify([...pluginNames].sort((a, b) => b[1] - a[1]))}`);
