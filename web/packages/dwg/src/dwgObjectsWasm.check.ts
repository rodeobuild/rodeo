// Checks dwg.wasm's readObjects (rust/src/objects.rs, tables.rs, entities.rs, records.rs) against read.ts's readObjects, to
// the bit, on the Db it fills. Run from web/:
//   npx tsx packages/dwg/src/dwgObjectsWasm.check.ts </dev/null
// On the public DWG samples (~/Desktop/openvwx-scratch/version-samples/dwg and dwg-r2007-extra, recursively): each whole,
// with bytes changed at several points of the objects section, and cut short. On made-up files: each DXF sample in
// version-samples/dxf written to DWG by write.ts's dwgFromDxf, whole and changed. The module hands a whole call to the
// TypeScript when it holds an object it does not decode yet (HandedToTypeScript): counted and printed, not a failure.
// A trap or any difference is a failure. Times readObjects on the largest public sample, module and TypeScript.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blockOrder, chainOf, classesOf, entityProbe, fileOf, inDrawOrder, objectMap, readObjects, sectionsOf, WINDOWS_1252, type Db, type DwgFile } from "./read.ts";
import { dwgFromDxf } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
let skipped = 0;
const handedWhy = new Map<string, number>();
const diffs: string[] = [];
function fail(what: string): void {
  failures++;
  if (diffs.length < 12) diffs.push(what);
}

const module = readFileSync(new URL("../dwg.wasm", import.meta.url));
await wasm.use(module);
console.log(`${wasm.inUse() ? "ok  " : "FAIL"} dwg.wasm starts (${module.length.toLocaleString("en")} bytes)`);
if (!wasm.inUse()) failures++;

// ---- the Db as plain values, in the form the module gives (records.rs's db_value) ------------------------------------

type Pr = { code: number; value: string };
const pl = (ps: readonly Pr[]): Pr[] => ps.map((p) => ({ code: p.code, value: p.value }));
const eeds = (es: readonly { app: number; pairs: readonly Pr[] }[]): unknown[] => es.map((e) => ({ app: e.app, pairs: pl(e.pairs) }));
const entries = <K, V>(m: ReadonlyMap<K, V>, f: (v: V) => unknown): unknown[] => [...m.entries()].map(([k, v]) => [k, f(v)]);
const xy = (p: { x: number; y: number }): unknown => ({ x: p.x, y: p.y });
const xyz = (p: readonly number[]): number[] => [...p];
const ident = (v: unknown): unknown => v;

// the record types the TypeScript reads, counted over the checked files (printed at the end, so a type no file reaches shows)
const typeTally = new Map<string, number>();

function plainDb(db: Db): unknown {
  for (const r of db.recs) typeTally.set(r.type, (typeTally.get(r.type) ?? 0) + 1);
  for (const s of db.suns) if (s.kind !== "sun") throw new Error(`a light of kind ${s.kind}`);
  return {
    recs: db.recs.map((r) => ({
      handle: r.handle,
      type: r.type,
      pairs: pl(r.pairs),
      mode: r.mode,
      owner: r.owner,
      layer: r.layer,
      ref: r.ref,
      lineType: r.lineType,
      data: r.data ?? null,
      xdic: r.xdic,
      style: r.style ?? 0,
      eed: eeds(r.eed ?? []),
    })),
    blocks: entries(db.blocks, (b) => ({
      name: b.name,
      owned: [...b.owned],
      base: xy(b.base),
      baseZ: b.baseZ,
      xref: b.xref,
      overlay: b.overlay,
      path: b.path,
      first: b.first,
      last: b.last,
    })),
    layers: entries(db.layers, (l) => ({
      name: l.name,
      color: l.color,
      lineType: l.lineType,
      weight: l.weight,
      shown: l.shown,
      ...(l.index !== undefined ? { index: l.index } : {}),
      ...(l.material !== undefined ? { material: l.material } : {}),
    })),
    tableEed: entries(db.tableEed, (t) => ({ table: t.table, name: t.name, eed: eeds(t.eed) })),
    lineTypes: entries(db.lineTypes, (t) => ({ name: t.name, dashes: [...t.dashes] })),
    unreadable: Object.entries(db.unreadable),
    dicts: entries(db.dicts, (m) => entries(m, ident)),
    styles: entries(db.styles, (s) => ({ name: s.name, font: s.font, widthFactor: s.widthFactor, oblique: s.oblique, height: s.height })),
    filters: entries(db.filters, (f) => ({ pairs: pl(f.pairs), xdic: f.xdic })),
    inverted: [...db.inverted],
    sorts: entries(db.sorts, (m) => entries(m, ident)),
    views: entries(db.views, (v) => ({
      name: v.name,
      height: v.height,
      width: v.width,
      centre: xy(v.centre),
      direction: xyz(v.direction),
      target: xyz(v.target),
      lens: v.lens,
      twist: v.twist,
      perspective: v.perspective,
    })),
    links: entries(db.links, ident),
    ucs: entries(db.ucs, (u) => ({ name: u.name, origin: xyz(u.origin), xAxis: xyz(u.xAxis), yAxis: xyz(u.yAxis), elevation: u.elevation })),
    vports: entries(db.vports, (p) => ({
      name: p.name,
      height: p.height,
      aspect: p.aspect,
      centre: xy(p.centre),
      target: xyz(p.target),
      direction: xyz(p.direction),
      twist: p.twist,
      lens: p.lens,
      perspective: p.perspective,
    })),
    layouts: entries(db.layouts, (l) => ({
      name: l.name,
      tab: l.tab,
      width: l.width,
      height: l.height,
      paperUnits: l.paperUnits,
      rotation: l.rotation,
      block: l.block,
      viewports: [...l.viewports],
      limits: { min: xy(l.limits.min), max: xy(l.limits.max) },
    })),
    appids: entries(db.appids, ident),
    groups: entries(db.groups, (g) => ({ description: g.description, unnamed: g.unnamed, selectable: g.selectable, members: [...g.members] })),
    imageDefs: entries(db.imageDefs, ident),
    suns: db.suns.map((s) => ({
      kind: "sun",
      name: "",
      on: s.on,
      intensity: s.intensity,
      ...(s.color !== undefined ? { color: s.color } : {}),
      ...(s.index !== undefined ? { index: s.index } : {}),
      julianDay: s.julianDay,
      millisOfDay: s.millisOfDay,
    })),
    mlineStyles: entries(db.mlineStyles, (ps) => pl(ps)),
    underlayDefs: entries(db.underlayDefs, (d) => ({ file: d.file, page: d.page })),
    materials: entries(db.materials, (m) => ({
      name: m.name,
      ...(m.color !== undefined ? { color: m.color } : {}),
      ...(m.opacity !== undefined ? { opacity: m.opacity } : {}),
      ...(m.map !== undefined ? { map: m.map } : {}),
    })),
  };
}

/** entityProbe's Body as the module gives it (21): its type, pairs, and ref, data and style, null for what is missing. */
function probeOf(b: ReturnType<typeof entityProbe>): unknown {
  if (b === null) return null;
  return { type: b.type, pairs: pl(b.pairs), ref: b.ref ?? null, data: b.data ?? null, style: b.style ?? null };
}

// ---- running both sides ----------------------------------------------------------------------------------------------

type Outcome = { value: unknown } | { error: string };

function runTs(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) throw e;
    return { error: (e as Error).message };
  }
}

/** Compares the module's readObjects with read.ts's for one file's sections; a hand-off is counted, a trap fails. */
function compare(label: string, f: DwgFile, objects: Uint8Array, map: readonly [number, number][], classes: ReadonlyMap<number, { name: string; entity: boolean }>, acis: ReadonlyMap<number, Uint8Array>): number {
  const input = [
    objects,
    map.map(([h, a]) => [h, a]),
    f.v,
    f.maint,
    f.decoder === WINDOWS_1252 ? 0 : 1,
    [...classes.entries()].map(([n, c]) => [n, c.name, c.entity]),
    [...acis.entries()].map(([h, b]) => [h, b]),
  ];
  const expected = runTs(() => plainDb(readObjects(f, objects, map, classes, acis)));
  let got: Outcome;
  try {
    got = { value: wasm.strict(20, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      const why = (e as Error).message;
      handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
      return 0;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      fail(`${label}: the module trapped (${e.message})`);
      return 0;
    }
    got = { error: (e as Error).message };
  }
  compared++;
  const d = differ(got, expected);
  if (d) fail(`${label}: ${d}${"error" in expected ? ` (read.ts threw: ${expected.error})` : ""}`);
  return 1;
}

/** Runs the check on one DWG's bytes: whole, with its objects section changed at several points, and cut short. */
function checkFile(label: string, bytes: Uint8Array, changes: number): void {
  let f: DwgFile;
  let s: ReturnType<typeof sectionsOf>;
  try {
    const code = String.fromCharCode(...bytes.subarray(0, 6));
    f = fileOf(bytes, code);
    s = sectionsOf(f);
  } catch {
    skipped++;
    return;
  }
  const classes = s.classes ? classesOf(f, s.classes) : new Map();
  const map = objectMap(s.handles);
  compare(`${label} whole`, f, s.objects, map, classes, s.acis);
  // bytes changed in the objects section: the reads past an object's end must give what the TypeScript gives
  let seed = (bytes.length * 2654435761) >>> 0;
  const rand = (n: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  for (let k = 0; k < changes && s.objects.length > 0; k++) {
    const o = new Uint8Array(s.objects);
    const at = rand(o.length);
    o[at] = rand(256);
    compare(`${label} changed at ${at}`, f, o, map, classes, s.acis);
  }
  if (s.objects.length > 16) {
    compare(`${label} cut at half`, f, s.objects.subarray(0, s.objects.length >> 1), map, classes, s.acis);
  }
}

// ---- the samples --------------------------------------------------------------------------------------------------------

function walk(dir: string, ext: RegExp, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, ext, out);
    else if (ext.test(name)) out.push(p);
  }
  return out;
}

const ROOT = "/Users/cal/Desktop/openvwx-scratch/version-samples";
const dwgPaths = [...walk(join(ROOT, "dwg"), /\.dwg$/i, []), ...walk(join(ROOT, "dwg-r2007-extra"), /\.dwg$/i, [])].sort();
console.log(`${dwgPaths.length} public DWG samples`);
for (const p of dwgPaths) {
  const bytes = new Uint8Array(readFileSync(p));
  checkFile(p.replace(/^.*version-samples\//, ""), bytes, 6);
}

// ---- the entity decoders on made-up streams (probe 21): every type and class the decoders read, in each release, with
// data and handle streams made up from a seeded generator whose bytes favour the small counts, flags and kinds that reach
// the decoders' branches (a dimension of each kind, every hatch edge, the multileader's text and block, the mesh's
// creases, the lights, sections, underlays and wipeouts with clips)
const probeKeys: [number, string, string][] = [];
for (let t = 1; t <= 78; t++) probeKeys.push([t, "", t === 31 ? "SOLID" : t === 32 ? "TRACE" : ""]);
for (const c of ["HATCH", "ARC_DIMENSION", "LARGE_RADIAL_DIMENSION", "MESH", "ACAD_TABLE", "MULTILEADER", "WIPEOUT", "IMAGE", "LIGHT", "HELIX", "SECTIONOBJECT", "PDFUNDERLAY", "DWFUNDERLAY", "DGNUNDERLAY", "SURFACE", "PLANESURFACE", "EXTRUDEDSURFACE", "NURBSURFACE", "LWPOLYLINE", "AEC_WALL", "UNKNOWN_CLASS"]) probeKeys.push([500, c, ""]);
for (const t of [37, 38, 39]) probeKeys.push([t, "", ["REGION", "3DSOLID", "BODY"][t - 37]]);
let probeSeed = 0x2545f491;
const probeRand = (n: number): number => {
  probeSeed = (Math.imul(probeSeed, 1664525) + 1013904223) >>> 0;
  return probeSeed % n;
};
const FAVOURED = [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x08, 0x10, 0x20, 0x40, 0x80, 0xc0, 0xff, 0x7f, 0x1f];
const madeUp = (n: number): Uint8Array => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = probeRand(10) < 6 ? FAVOURED[probeRand(FAVOURED.length)] : probeRand(256);
  return out;
};
const probeVersions = [1014, 1015, 1018, 1021, 1024, 1027, 1032];
let probeCases = 0;
for (const [typ, cls, name] of probeKeys) {
  for (const v of probeVersions) {
    for (let k = 0; k < 40; k++) {
      const data = madeUp(32 + probeRand(128));
      const handles = madeUp(8 + probeRand(48));
      const text = probeRand(4) === 0 ? 1 : 0;
      const input = [v, typ, cls, name, data, handles, text];
      // an engine code page (text 1) is handed over by the module wherever a text is read, so the TypeScript reads it as windows-1252
      const expected = runTs(() => probeOf(entityProbe(v, typ, cls, name, data, handles, WINDOWS_1252)));
      let got: Outcome;
      try {
        got = { value: wasm.strict(21, input) };
      } catch (e) {
        if (e instanceof HandedToTypeScript) {
          handed++;
          const why = (e as Error).message;
          handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
          continue;
        }
        if (e instanceof WebAssembly.RuntimeError) {
          fail(`probe ${typ} ${cls || name} v${v} #${k}: the module trapped (${e.message})`);
          continue;
        }
        got = { error: (e as Error).message };
      }
      probeCases++;
      const d = differ(got, expected);
      if (d) fail(`probe ${typ} ${cls || name} v${v} #${k}: ${d}`);
    }
  }
}
console.log(`${probeCases} made-up entity streams compared`);

// ---- the draw-order helpers (probes 22 to 24): blockOrder, chainOf and inDrawOrder on made-up handles, links and blocks
type OrderBlock = Parameters<typeof chainOf>[0];
type OrderRec = Parameters<typeof blockOrder>[0][number];
const orderHandle = (): number => (probeRand(12) === 0 ? probeRand(3) + 0.5 : probeRand(12));
let orderCases = 0;
for (let k = 0; k < 3000; k++) {
  const handles = Array.from({ length: probeRand(12) }, orderHandle);
  const links = new Map<number, number>();
  for (let j = probeRand(10); j > 0; j--) links.set(orderHandle(), orderHandle());
  const hasBlock = probeRand(5) !== 0;
  const blockArr = hasBlock ? [orderHandle(), orderHandle(), Array.from({ length: probeRand(6) }, orderHandle)] : null;
  const block = blockArr === null ? undefined : ({ name: "", owned: blockArr[2], base: { x: 0, y: 0 }, baseZ: 0, xref: false, overlay: false, path: "", first: blockArr[0], last: blockArr[1] } as unknown as OrderBlock);
  const linksArr = [...links.entries()];
  const recs = handles.map((h, index) => ({ handle: h, index }) as unknown as OrderRec);
  const table = probeRand(3) === 0 ? null : new Map<number, number>(Array.from({ length: probeRand(8) }, () => [orderHandle(), orderHandle()] as [number, number]));
  const tableArr = table === null ? null : [...table.entries()];
  const cases: [number, unknown, () => unknown][] = [
    [22, [handles, blockArr, linksArr], () => blockOrder(recs, block, links).map((r) => (r as unknown as { index: number }).index)],
    [23, [blockArr, linksArr], () => chainOf(block, links)],
    [24, [handles, tableArr], () => inDrawOrder(recs, table === null ? undefined : table).map((r) => (r as unknown as { index: number }).index)],
  ];
  for (const [op, input, ts] of cases) {
    const expected = runTs(() => ts());
    let got: Outcome;
    try {
      got = { value: wasm.strict(op, input) };
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        handed++;
        continue;
      }
      got = { error: (e as Error).message };
    }
    orderCases++;
    const d = differ(got, expected);
    if (d) fail(`order probe ${op} #${k}: ${d}`);
  }
}
console.log(`${orderCases} made-up draw-order cases compared`);

// made-up files: the DXF samples written to DWG by write.ts, whole and changed (entity kinds no public sample holds)
const dxfPaths = walk(join(ROOT, "dxf"), /\.dxf$/i, []).sort().slice(0, 40);
let made = 0;
for (const p of dxfPaths) {
  const text = readFileSync(p, "utf8");
  if (!/^\s*0\r?\n/.test(text)) continue;
  let bytes: Uint8Array;
  try {
    bytes = dwgFromDxf(text).bytes;
  } catch {
    continue;
  }
  made++;
  checkFile(`made ${p.replace(/^.*version-samples\//, "")}`, bytes, 2);
}
console.log(`${made} made-up DWG files from DXF samples`);

// ---- timing: readObjects on the largest public sample -----------------------------------------------------------------

let largest = dwgPaths[0];
let size = 0;
for (const p of dwgPaths) {
  const n = statSync(p).size;
  if (n > size) {
    size = n;
    largest = p;
  }
}
{
  const bytes = new Uint8Array(readFileSync(largest));
  const f = fileOf(bytes, String.fromCharCode(...bytes.subarray(0, 6)));
  const s = sectionsOf(f);
  const classes = s.classes ? classesOf(f, s.classes) : new Map();
  const map = objectMap(s.handles);
  const inputBytes = s.objects;
  const timeOf = (fn: () => unknown, n: number): number => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) fn();
    return (performance.now() - t0) / n;
  };
  const tsMs = timeOf(() => readObjects(f, inputBytes, map, classes, s.acis), 3);
  const input = [inputBytes, map.map(([h, a]) => [h, a]), f.v, f.maint, f.decoder === WINDOWS_1252 ? 0 : 1, [...classes.entries()].map(([n, c]) => [n, c.name, c.entity]), [...s.acis.entries()].map(([h, b]) => [h, b])];
  let wasmMs = Number.NaN;
  try {
    wasmMs = timeOf(() => wasm.strict(20, input), 3);
  } catch (e) {
    if (!(e instanceof HandedToTypeScript)) throw e;
    wasmMs = Number.NaN;
  }
  console.log(`largest ${largest.replace(/^.*version-samples\//, "")} (${size.toLocaleString("en")} bytes): readObjects TypeScript ${tsMs.toFixed(1)} ms, module ${Number.isNaN(wasmMs) ? "handed to the TypeScript" : `${wasmMs.toFixed(1)} ms`}`);
}

// the largest public sample the module reads without a hand-off, timed both ways
for (const p of [...dwgPaths].sort((a, b) => statSync(b).size - statSync(a).size)) {
  const bytes = new Uint8Array(readFileSync(p));
  let f: DwgFile;
  let s: ReturnType<typeof sectionsOf>;
  try {
    f = fileOf(bytes, String.fromCharCode(...bytes.subarray(0, 6)));
    s = sectionsOf(f);
  } catch {
    continue;
  }
  const classes = s.classes ? classesOf(f, s.classes) : new Map();
  const map = objectMap(s.handles);
  const input = [s.objects, map.map(([h, a]) => [h, a]), f.v, f.maint, f.decoder === WINDOWS_1252 ? 0 : 1, [...classes.entries()].map(([n, c]) => [n, c.name, c.entity]), [...s.acis.entries()].map(([h, b]) => [h, b])];
  try {
    wasm.strict(20, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) continue;
    throw e;
  }
  const t0 = performance.now();
  for (let i = 0; i < 3; i++) readObjects(f, s.objects, map, classes, s.acis);
  const tsMs = (performance.now() - t0) / 3;
  const t1 = performance.now();
  for (let i = 0; i < 3; i++) wasm.strict(20, input);
  const wasmMs = (performance.now() - t1) / 3;
  console.log(`fully read ${p.replace(/^.*version-samples\//, "")} (${statSync(p).size.toLocaleString("en")} bytes): readObjects TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
  break;
}

// ---- summary ---------------------------------------------------------------------------------------------------------

console.log(`${compared} comparisons, ${handed} handed to the TypeScript, ${skipped} files whose sections the file layer refuses (skipped, as read.ts refuses them too)`);
for (const [why, n] of [...handedWhy.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${n} handed: ${why}`);
console.log(`record types read: ${[...typeTally.entries()].map(([t, n]) => `${t} ${n}`).join(", ")}`);
for (const d of diffs) console.log(`  FAIL ${d}`);
console.log(failures === 0 ? "ok   dwgObjectsWasm: every comparison agrees" : `FAIL dwgObjectsWasm: ${failures} failures`);
if (failures > 0) process.exitCode = 1;
