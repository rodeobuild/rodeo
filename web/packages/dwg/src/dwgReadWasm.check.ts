// Checks dwg.wasm's parts (rust/src/parts.rs: readDwg's objects, then partsOf) against read.ts's dwgSource, to the bit, as
// dwgSource's form { entities, blocks, tables, insunits, xrefs }. Run from web/:
//   npx tsx packages/dwg/src/dwgReadWasm.check.ts </dev/null
// On the public DWG samples (~/Desktop/openvwx-scratch/version-samples/dwg and dwg-r2007-extra, recursively): each whole,
// with bytes changed in its objects section at several points, and cut short. On made-up files: each DXF sample in
// version-samples/dxf written to DWG by write.ts's dwgFromDxf, whole and changed. The pre-R13 files (dwgOld.ts) are not
// in the module's reader and are left out. A trap or any difference is a failure; an error must match its message.
// Times dwgSource on the largest public sample, module and TypeScript.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { dwgAcisObjects, dwgAcisObjectsTs, dwgAttdefsTs, dwgMlineStylesTs, dwgAttdefs, dwgMlineStyles, dwgSource, fileOf, parseDwg, parseDwgTs, parseDwgWasm, sectionsOf } from "./read.ts";
import { OLD_RELEASES } from "./dwgOld.ts";
import { dwgFromDxf } from "./write.ts";
import { wasm } from "./wasm.ts";
import { drawingFromFlat } from "./dwgFlat.ts";

let failures = 0;
let compared = 0;
let handed = 0;
let skipped = 0;
let threw = 0;
let drawings = 0;
let wholes = 0;
let flats = 0;
let helpers = 0;
let routedN = 0;
let plainN = 0;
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

/** The ACIS data of the prototype section by handle, as [handle, bytes] pairs (the TypeScript's sections.acis). */
function acisOf(bytes: Uint8Array): [number, Uint8Array][] | null {
  const code = String.fromCharCode(...bytes.subarray(0, 6));
  if (OLD_RELEASES[code]) return null;
  try {
    return [...sectionsOf(fileOf(bytes, code)).acis.entries()];
  } catch {
    return [];
  }
}

function checkBytes(label: string, bytes: Uint8Array): void {
  const acis = acisOf(bytes);
  if (acis === null) {
    checkWhole(label, bytes);
    skipped++;
    return;
  }
  let expected: { value: unknown } | { error: string };
  try {
    expected = { value: dwgSource(bytes) };
  } catch (e) {
    expected = { error: (e as Error).message };
    threw++;
  }
  let got: unknown;
  try {
    got = { value: wasm.strict(25, [bytes, acis]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      const why = (e as Error).message;
      handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
      return;
    }
    got = { error: (e as Error).message };
  }
  compared++;
  const d = differ(got, expected);
  if (d) fail(`${label}: ${d}`);
  checkDrawing(label, bytes, acis);
  checkWhole(label, bytes);
  checkHelpers(label, bytes);
}

/** dwgAcisObjects, dwgAttdefs and dwgMlineStyles (ops 27 to 29) against the TypeScript's, to the bit. */
function checkHelpers(label: string, bytes: Uint8Array): void {
  const cases: [number, string, () => unknown][] = [
    [27, "dwgAcisObjects", () => dwgAcisObjectsTs(bytes)],
    [28, "dwgAttdefs", () => dwgAttdefsTs(bytes)],
    [29, "dwgMlineStyles", () => [...dwgMlineStylesTs(bytes)]],
  ];
  // and the routed ones give the TypeScript's answers
  for (const [name, routed, ts] of [
    ["dwgAcisObjects", () => dwgAcisObjects(bytes), () => dwgAcisObjectsTs(bytes)],
    ["dwgAttdefs", () => dwgAttdefs(bytes), () => dwgAttdefsTs(bytes)],
    ["dwgMlineStyles", () => [...dwgMlineStyles(bytes)], () => [...dwgMlineStylesTs(bytes)]],
  ] as const) {
    const run = (f: () => unknown): unknown => {
      try {
        return { value: f() };
      } catch (e) {
        return { error: (e as Error).message };
      }
    };
    const d = differ(run(routed), run(ts));
    if (d) fail(`${label} routed ${name}: ${d}`);
  }
  for (const [op, name, run] of cases) {
    let expected: { value: unknown } | { error: string };
    try {
      expected = { value: run() };
    } catch (e) {
      expected = { error: (e as Error).message };
    }
    let got: unknown;
    try {
      got = { value: wasm.strict(op, bytes) };
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        handed++;
        const why = (e as Error).message;
        handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
        continue;
      }
      got = { error: (e as Error).message };
    }
    helpers++;
    const d = differ(got, expected);
    if (d) fail(`${label} (${name}): ${d}`);
  }
}

/** op 1 (parseDwg whole: the drawing with its info) against the TypeScript's parseDwg, to the bit. */
function checkWhole(label: string, bytes: Uint8Array): void {
  let expected: { value: unknown } | { error: string };
  try {
    expected = { value: plainDrawing(parseDwgTs(bytes)) };
  } catch (e) {
    expected = { error: (e as Error).message };
  }
  let got: unknown;
  try {
    got = { value: wasm.strict(1, [bytes, new Map()]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      const why = (e as Error).message;
      handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
      return;
    }
    got = { error: (e as Error).message };
  }
  wholes++;
  const d = differ(got, expected);
  if (d) fail(`${label} (whole): ${d}`);
  // op 3 (the same read with its entities flat), made back into the drawing by dwgFlat.ts, and parseDwgWasm
  let flat: { value: unknown } | { error: string };
  try {
    flat = { value: plainDrawing(drawingFromFlat(wasm.strict(3, [bytes, new Map(), [], false]))) };
  } catch (e) {
    flat = { error: (e as Error).message };
  }
  flats++;
  const df = differ(flat, expected);
  if (df) fail(`${label} (flat, op 3): ${df}`);
  let viaWasm: { value: unknown } | { error: string };
  try {
    const w = parseDwgWasm(bytes);
    viaWasm = typeof w === "symbol" ? flat : { value: plainDrawing(w) };
  } catch (e) {
    viaWasm = { error: (e as Error).message };
  }
  const dw = differ(viaWasm, expected);
  if (dw) fail(`${label} (parseDwgWasm): ${dw}`);
  // the routed parseDwg (module in use: its result is the module's, with the hidden layers as Sets)
  let routed: { value: unknown } | { error: string };
  try {
    routed = { value: plainDrawing(parseDwg(bytes)) };
  } catch (e) {
    routed = { error: (e as Error).message };
  }
  const dr = differ(routed, expected);
  if (dr) fail(`${label} (routed parseDwg): ${dr}`);
  routedN++;
}

/** A drawing with its hiddenLayers (and each layout's) as arrays, the form the module gives. */
function plainDrawing(d: { readonly hiddenLayers: ReadonlySet<string>; readonly layouts?: readonly { readonly paper: { readonly hiddenLayers: ReadonlySet<string> } }[] }): unknown {
  return {
    ...d,
    hiddenLayers: [...d.hiddenLayers],
    ...(d.layouts ? { layouts: d.layouts.map((l) => ({ ...l, paper: plainDrawing(l.paper) })) } : {}),
  };
}

/** op 26 (the drawing before its info) against parseDwg without its summary, preview, app info and file info. */
function checkDrawing(label: string, bytes: Uint8Array, acis: [number, Uint8Array][]): void {
  let expected: { value: unknown } | { error: string };
  try {
    const { summary, preview, appInfo, info, ...drawing } = parseDwgTs(bytes);
    // the module hands hiddenLayers over as an array (dxf's index.ts makes the Set), so the TypeScript's is read the same way
    expected = { value: plainDrawing(drawing) };
  } catch (e) {
    expected = { error: (e as Error).message };
  }
  let got: unknown;
  try {
    got = { value: wasm.strict(26, [bytes, acis]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      const why = (e as Error).message;
      handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
      return;
    }
    got = { error: (e as Error).message };
  }
  drawings++;
  const d = differ(got, expected);
  if (d) fail(`${label} (drawing): ${d}`);
}

/** Changes bytes of the file's object section at several points, and cuts it short at several. */
function variants(bytes: Uint8Array, n: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  for (let i = 0; i < n; i++) {
    const b = new Uint8Array(bytes);
    const at = 0x100 + (rnd() % Math.max(1, b.length - 0x100));
    for (let k = 0; k < 3; k++) b[Math.min(b.length - 1, at + k * 7)] ^= 1 << (rnd() % 8);
    out.push(b);
  }
  for (let i = 1; i <= n; i++) out.push(bytes.subarray(0, Math.floor((bytes.length * i) / (n + 1))));
  return out;
}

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
  const label = p.replace(/^.*version-samples\//, "");
  const bytes = new Uint8Array(readFileSync(p));
  checkBytes(label, bytes);
  for (const v of variants(bytes, 4)) checkBytes(`${label} (changed or cut)`, v);
}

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
  const label = `made ${p.replace(/^.*version-samples\//, "")}`;
  checkBytes(label, bytes);
  for (const v of variants(bytes, 2)) checkBytes(`${label} (changed or cut)`, v);
}

// the largest public sample, read whole by dwgSource and by the module, each three times for the module (the first call runs unoptimised)
let largest = dwgPaths[0];
for (const p of dwgPaths) if (statSync(p).size > statSync(largest).size) largest = p;
const largestBytes = new Uint8Array(readFileSync(largest));
const largestAcis = acisOf(largestBytes) ?? [];
const timeOf = (f: () => unknown, reps: number): number => {
  let best = Infinity;
  for (let i = 0; i < reps; i++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
const tsMs = timeOf(() => dwgSource(largestBytes), 3);
const wasmMs = timeOf(() => wasm.strict(25, [largestBytes, largestAcis]), 3);
console.log(`largest ${largest.replace(/^.*version-samples\//, "")} (${statSync(largest).size.toLocaleString("en")} bytes): dwgSource TypeScript ${tsMs.toFixed(1)} ms, parts in the module ${wasmMs.toFixed(1)} ms`);
// pictures given to the whole read (op 1 takes them as a Map by upper-case name): the module and parseDwgTs agree on every public sample
const pictures = new Map([["SAMPLE.PNG", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])]]);
for (const p of dwgPaths) {
  const bytes = new Uint8Array(readFileSync(p));
  let expected: { value: unknown } | { error: string };
  try {
    expected = { value: plainDrawing(parseDwgTs(bytes, new Map(), pictures)) };
  } catch (e) {
    expected = { error: (e as Error).message };
  }
  let got: unknown;
  try {
    got = { value: plainDrawing(wasm.strict(1, [bytes, pictures]) as Parameters<typeof plainDrawing>[0]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      const why = (e as Error).message;
      handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
      continue;
    }
    got = { error: (e as Error).message };
  }
  wholes++;
  const d = differ(got, expected);
  if (d) fail(`${p.replace(/^.*version-samples\//, "")} (whole, pictures given): ${d}`);
  let flat: { value: unknown } | { error: string };
  try {
    flat = { value: plainDrawing(drawingFromFlat(wasm.strict(3, [bytes, pictures, [], false]))) };
  } catch (e) {
    flat = { error: (e as Error).message };
  }
  flats++;
  const df = differ(flat, expected);
  if (df) fail(`${p.replace(/^.*version-samples\//, "")} (flat, op 3, pictures given): ${df}`);
}

// without the module, parseDwg is parseDwgTs: the same values on every public sample, then the module is started again
await wasm.use(null);
for (const p of dwgPaths) {
  const bytes = new Uint8Array(readFileSync(p));
  let got: { value: unknown } | { error: string };
  let expected: { value: unknown } | { error: string };
  try {
    got = { value: plainDrawing(parseDwg(bytes)) };
  } catch (e) {
    got = { error: (e as Error).message };
  }
  try {
    expected = { value: plainDrawing(parseDwgTs(bytes)) };
  } catch (e) {
    expected = { error: (e as Error).message };
  }
  plainN++;
  const d = differ(got, expected);
  if (d) fail(`${p.replace(/^.*version-samples\//, "")} (parseDwg without the module): ${d}`);
}
await wasm.use(module);
if (!wasm.inUse()) {
  failures++;
  console.log("FAIL dwg.wasm did not start again");
}

// op 1 (parseDwg whole) and op 3 (flat, made back into objects) against parseDwgTs, warm: the largest public file of each release folder, best of 5 after two
// warm-up calls, the result's objects included; then the sum of those files. A file the TypeScript cannot read is left out.
const RELEASE_FOLDERS: readonly [string, string][] = [
  ["AC1.40", "R1.4"], ["AC1003", "R2.6"], ["AC1004", "R9"], ["AC1006", "R10"], ["AC1009", "R11/12"],
  ["AC1012", "R13"], ["AC1014", "R14"], ["AC1015", "2000"], ["AC1018", "2004"], ["AC1021", "2007"],
  ["AC1024", "2010"], ["AC1027", "2013"], ["AC1032", "2018"], ["AC2.10", "R2.10"],
];
// best of `reps` runs, each run repeated until it takes about 20 ms (a 1 KB file takes microseconds), per call
const warmBest = (f: () => unknown, reps: number): number => {
  f();
  f();
  let one = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    f();
    one = Math.min(one, performance.now() - t);
  }
  const k = Math.max(1, Math.ceil(20 / Math.max(one, 1e-3)));
  let best = Infinity;
  for (let i = 0; i < reps; i++) {
    const t = performance.now();
    for (let j = 0; j < k; j++) f();
    best = Math.min(best, (performance.now() - t) / k);
  }
  return best;
};
interface TimingRow { release: string; path: string; size: number; ts: number; mod: number; flat: number }
const timingRows: TimingRow[] = [];
for (const [folder, release] of RELEASE_FOLDERS) {
  const files = walk(join(ROOT, "dwg", folder), /\.dwg$/i, []);
  if (files.length === 0) continue;
  let big = files[0];
  for (const p of files) if (statSync(p).size > statSync(big).size) big = p;
  timingRows.push({ release, path: big, size: statSync(big).size, ts: NaN, mod: NaN, flat: NaN });
}
const found = join(ROOT, "dwg", "found-2026-12-08", "libredwg-2018-Dynblocks.dwg");
timingRows.push({ release: "2018 (found)", path: found, size: statSync(found).size, ts: NaN, mod: NaN, flat: NaN });
let sumTs = 0;
let sumMod = 0;
let sumFlat = 0;
let sumBytes = 0;
const timed: TimingRow[] = [];
for (const row of timingRows) {
  const bytes = new Uint8Array(readFileSync(row.path));
  try {
    parseDwgTs(bytes);
  } catch {
    console.log(`  ${row.release}: parseDwgTs throws on ${row.path.replace(/^.*version-samples\//, "")}, not timed`);
    continue;
  }
  row.ts = warmBest(() => parseDwgTs(bytes), 5);
  row.mod = warmBest(() => wasm.strict(1, [bytes, new Map()]), 5);
  row.flat = warmBest(() => drawingFromFlat(wasm.strict(3, [bytes, new Map(), [], false])), 5);
  sumTs += row.ts;
  sumMod += row.mod;
  sumFlat += row.flat;
  sumBytes += row.size;
  timed.push(row);
}
console.log("release        file bytes  TypeScript ms  op 1 ms  op 3 flat ms  flat/TS  file");
for (const r of timed) {
  console.log(`${r.release.padEnd(13)} ${r.size.toLocaleString("en").padStart(11)} ${r.ts.toFixed(3).padStart(14)} ${r.mod.toFixed(3).padStart(8)} ${r.flat.toFixed(3).padStart(13)} ${(r.flat / r.ts).toFixed(2).padStart(8)}  ${r.path.replace(/^.*version-samples\//, "")}`);
}
console.log(`${"sum".padEnd(13)} ${sumBytes.toLocaleString("en").padStart(11)} ${sumTs.toFixed(1).padStart(14)} ${sumMod.toFixed(1).padStart(8)} ${sumFlat.toFixed(1).padStart(13)} ${(sumFlat / sumTs).toFixed(2).padStart(8)}`);

console.log(`${failures === 0 ? "ok  " : "FAIL"} ${compared} compared (${threw} threw the same way), ${handed} handed to the TypeScript, ${skipped} pre-R13 files left out, ${made} made from DXF`);
console.log(`${drawings} drawings compared (parseDwg without its info), op 26; ${wholes} whole parseDwg compared, op 1; ${flats} flat, op 3; ${helpers} helper results compared, ops 27 to 29`);
console.log(`${routedN} routed parseDwg compared with the module in use; ${plainN} public samples compared without it`);
for (const [why, n] of handedWhy) console.log(`  handed to the TypeScript ${n}x: ${why}`);
for (const d of diffs) console.log(`  ${d}`);
if (failures > 0) {
  console.log(`${failures} failures`);
  process.exit(1);
}
