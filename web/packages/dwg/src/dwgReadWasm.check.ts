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
import { dwgAcisObjects, dwgAttdefs, dwgMlineStyles, dwgSource, fileOf, parseDwg, sectionsOf } from "./read.ts";
import { OLD_RELEASES } from "./dwgOld.ts";
import { dwgFromDxf } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
let skipped = 0;
let threw = 0;
let drawings = 0;
let wholes = 0;
let helpers = 0;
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
    [27, "dwgAcisObjects", () => dwgAcisObjects(bytes)],
    [28, "dwgAttdefs", () => dwgAttdefs(bytes)],
    [29, "dwgMlineStyles", () => [...dwgMlineStyles(bytes)]],
  ];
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
    expected = { value: plainDrawing(parseDwg(bytes)) };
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
    const { summary, preview, appInfo, info, ...drawing } = parseDwg(bytes);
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
const wholeTsMs = timeOf(() => parseDwg(largestBytes), 3);
const wholeWasmMs = timeOf(() => wasm.strict(1, [largestBytes, new Map()]), 3);
console.log(`parseDwg whole on the same file (warm, best of 3): TypeScript ${wholeTsMs.toFixed(1)} ms, module (op 1) ${wholeWasmMs.toFixed(1)} ms, ${(wholeTsMs / wholeWasmMs).toFixed(2)}x (parseDwg stays TypeScript: the module is not faster)`);

console.log(`${failures === 0 ? "ok  " : "FAIL"} ${compared} compared (${threw} threw the same way), ${handed} handed to the TypeScript, ${skipped} pre-R13 files left out, ${made} made from DXF`);
console.log(`${drawings} drawings compared (parseDwg without its info), op 26; ${wholes} whole parseDwg compared, op 1; ${helpers} helper results compared, ops 27 to 29`);
for (const [why, n] of handedWhy) console.log(`  handed to the TypeScript ${n}x: ${why}`);
for (const d of diffs) console.log(`  ${d}`);
if (failures > 0) {
  console.log(`${failures} failures`);
  process.exit(1);
}
