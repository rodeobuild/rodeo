// Checks the reads with xref files and strictCrc in WebAssembly against the TypeScript, to the bit: dxf.wasm's operation 0
// (parseDxf with xref files, which it reads again from the files dxfSource remembered) and dwg.wasm's operation 1
// (parseDwg with xref files read by dwgSource or dxfSource, and with strictCrc), and its operation 3 (the same with the
// entities flat, made back into objects by dwgFlat.ts). On:
//   - every public DWG sample (~/Desktop/openvwx-scratch/version-samples/dwg, recursively) with strictCrc on and off,
//     cut and changed copies too, and the public samples that define xrefs given other public files as their sources;
//   - made-up sets of DXF files that reference each other: missing sources, sources keyed in their own case, cycles, an
//     xref to itself, overlays inside xrefs, a chain past the block depth, units on both sides, hidden layers, arrays;
//   - sources read from cut and changed text (those dxfSource still reads).
// Each read goes through the module strictly (a hand-off is counted, not compared) and through the routed parseDxf or
// parseDwg. Then it times the routed reads against the TypeScript. Run from web/:
//   npx tsx packages/dwg/src/xrefWasm.check.ts

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, type WasmSlot } from "@rodeo.build/format";
import { parseDxf, wasm as dxfWasm } from "@rodeo.build/dxf";
import { dxfSource, parseDxf as parseDxfTs, type XrefSource } from "@rodeo.build/dxf/read";
import { xrefFilesOf } from "@rodeo.build/dxf/xrefFiles";
import { dwgSource, parseDwg, parseDwgTs, parseDwgWasm } from "./read.ts";
import { drawingFromFlat } from "./dwgFlat.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../dwg.wasm", import.meta.url)));
await dxfWasm.use(readFileSync(new URL("../../dxf/dxf.wasm", import.meta.url)));

let failures = 0;
let compared = 0;
const handed = new Map<string, number>();
function fail(what: string): void {
  failures++;
  if (failures <= 30) console.log(`FAIL ${what}`);
}
function check(ok: boolean, what: string): void {
  if (!ok) fail(what);
}

/** A drawing with its Sets as arrays, as the module gives them. */
function plain(d: unknown): unknown {
  const o = d as { hiddenLayers: ReadonlySet<string>; layouts?: { paper: unknown }[] };
  return { ...o, hiddenLayers: [...o.hiddenLayers], ...(o.layouts ? { layouts: o.layouts.map((l) => ({ ...l, paper: plain(l.paper) })) } : {}) };
}

type Outcome = { value: unknown } | { error: string };
function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** One read three ways: the TypeScript, the module strictly (op), and the routed function; all must agree. */
function compare(label: string, ts: () => unknown, slot: WasmSlot, op: number, input: unknown, routed: () => unknown): void {
  compared++;
  const expected = run(() => plain(ts()));
  let strict: Outcome | null;
  try {
    strict = { value: slot.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      strict = null;
      handed.set(e.message, (handed.get(e.message) ?? 0) + 1);
    } else strict = { error: (e as Error).message };
  }
  if (strict) {
    const d = differ(strict, expected);
    if (d) fail(`${label} (module): ${d}`);
  }
  const r = run(() => plain(routed()));
  const dr = differ(r, expected);
  if (dr) fail(`${label} (routed): ${dr}`);
}

// ---- made-up DXF files that reference each other --------------------------------------------------------------------

let seed = 20261212;
function rand(): number {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
const int = (n: number): number => Math.floor(rand() * n);

type Insert = [name: string, sx: number, sy: number, rot: number, cols: number, rows: number];
interface Spec {
  units: number;
  /** layers: name, colour (negative is off), flags (1 frozen) */
  layers: [string, number, number][];
  /** xref definitions: block name, path, flags (4 xref, 8 overlay) */
  xrefs: [string, string, number][];
  /** plain blocks, each holding inserts of the names given */
  blocks: [string, string[]][];
  inserts: Insert[];
  /** a line on each layer named */
  lines: string[];
}

function dxfText(s: Spec): string {
  const out: string[] = [];
  const p = (code: number, value: string | number): void => {
    out.push(String(code), String(value));
  };
  p(0, "SECTION"), p(2, "HEADER"), p(9, "$INSUNITS"), p(70, s.units), p(0, "ENDSEC");
  p(0, "SECTION"), p(2, "TABLES"), p(0, "TABLE"), p(2, "LAYER");
  for (const [name, colour, flags] of s.layers) p(0, "LAYER"), p(2, name), p(70, flags), p(62, colour), p(6, "CONTINUOUS");
  p(0, "ENDTAB"), p(0, "ENDSEC");
  p(0, "SECTION"), p(2, "BLOCKS");
  for (const [name, path, flags] of s.xrefs) p(0, "BLOCK"), p(8, "0"), p(2, name), p(70, flags), p(10, int(5)), p(20, int(5)), p(30, 0), p(1, path), p(0, "ENDBLK");
  for (const [name, refs] of s.blocks) {
    p(0, "BLOCK"), p(8, "0"), p(2, name), p(70, 0), p(10, 0), p(20, 0), p(30, 0);
    for (const r of refs) p(0, "INSERT"), p(8, "0"), p(2, r), p(10, int(9)), p(20, int(9)), p(30, 0);
    p(0, "LINE"), p(8, "0"), p(10, 0), p(20, 0), p(30, 0), p(11, 1), p(21, 1), p(31, 0);
    p(0, "ENDBLK");
  }
  p(0, "ENDSEC");
  p(0, "SECTION"), p(2, "ENTITIES");
  for (const layer of s.lines) p(0, "LINE"), p(8, layer), p(10, int(20)), p(20, int(20)), p(30, 0), p(11, int(20)), p(21, int(20)), p(31, 0);
  for (const [name, sx, sy, rot, cols, rows] of s.inserts) {
    p(0, "INSERT"), p(8, pick(["0", "A", "B"])), p(2, name), p(10, int(50)), p(20, int(50)), p(30, 0), p(41, sx), p(42, sy), p(50, rot);
    if (cols > 1 || rows > 1) p(70, cols), p(71, rows), p(44, 3), p(45, 4);
  }
  p(0, "ENDSEC"), p(0, "EOF");
  return out.join("\n") + "\n";
}

const NAMES = ["SITE", "Core", "F0", "F1", "F2", "F3", "MISSING", "plan"];

function madeUpSpec(self: string): Spec {
  const xrefs: [string, string, number][] = [];
  for (const n of NAMES) if (rand() < 0.6) xrefs.push([n, pick([`${n}.dxf`, `..\\x\\${n}.DXF`, "", `${n}.dwg`]), pick([4, 4, 8, 12, 4])]);
  if (rand() < 0.3) xrefs.push([self, `${self}.dxf`, 4]);
  const refs = xrefs.map((x) => x[0]);
  const blocks: [string, string[]][] = rand() < 0.5 && refs.length ? [["NEST", [pick(refs), pick(refs)]]] : [];
  const targets = [...refs, ...blocks.map((b) => b[0]), "NOSUCH"];
  return {
    units: pick([0, 1, 4, 4, 6, 2, 99]),
    layers: [["A", pick([1, -1, 3]), pick([0, 0, 1])], ["B", 5, 0], ["Off", -7, 0], ["Frozen", 2, 1]],
    xrefs,
    blocks,
    inserts: Array.from({ length: 1 + int(4) }, (): Insert => [pick(targets), pick([1, 2, -1, 0.5]), pick([1, 3]), pick([0, 90, 33]), pick([1, 1, 2]), pick([1, 1, 3])]),
    lines: Array.from({ length: int(4) }, () => pick(["A", "B", "Off", "Frozen", "0"])),
  };
}

/** A set of files by name, each a made-up drawing that may reference the others. */
function world(): Map<string, string> {
  const files = new Map<string, string>();
  for (const n of NAMES) if (n !== "MISSING") files.set(n, dxfText(madeUpSpec(n)));
  return files;
}

/** The files read as sources, some left out (a missing file), keyed as `key` gives; a file dxfSource refuses has none. */
function sourcesOf(files: ReadonlyMap<string, string>, key: (n: string) => string): Map<string, XrefSource> {
  const out = new Map<string, XrefSource>();
  for (const [n, text] of files) {
    if (rand() < 0.15) continue;
    try {
      out.set(key(n), dxfSource(text));
    } catch {
      // as the editor gives none for a file that does not read
    }
  }
  return out;
}

const upper = (n: string): string => n.toUpperCase();
function dxfCase(label: string, main: string, sources: ReadonlyMap<string, XrefSource>): void {
  const files = xrefFilesOf(sources, ["dxf"]);
  check(files !== null, `${label}: every source made by dxfSource from text has its file`);
  compare(label, () => parseDxfTs(main, sources), dxfWasm, 0, [main, new Map(), files], () => parseDxf(main, sources));
}

for (let i = 0; i < 300; i++) dxfCase(`made-up set ${i}`, dxfText(madeUpSpec("MAIN")), sourcesOf(world(), i % 10 === 9 ? (n) => n : upper));

// a chain past the block depth (each file inserts the next), and a ring of three, each inserting itself too
{
  const chain = new Map<string, XrefSource>();
  for (let k = 0; k < 14; k++) {
    const next = `C${k + 1}`;
    chain.set(`C${k}`, dxfSource(dxfText({ units: 4, layers: [["L", 1, 0]], xrefs: [[next, `${next}.dxf`, 4]], blocks: [], inserts: [[next, 1, 1, 10, 1, 1]], lines: ["L"] })));
  }
  dxfCase("a chain of 14 xrefs", dxfText({ units: 6, layers: [], xrefs: [["C0", "C0.dxf", 4]], blocks: [], inserts: [["C0", 1, 1, 0, 2, 2]], lines: [] }), chain);
  const ring = new Map<string, XrefSource>();
  for (const [a, b] of [["R0", "R1"], ["R1", "R2"], ["R2", "R0"]] as const) {
    ring.set(a, dxfSource(dxfText({ units: 1, layers: [["Off", -1, 0]], xrefs: [[b, `${b}.dxf`, 4], [a, `${a}.dxf`, 4]], blocks: [], inserts: [[b, 1, 1, 0, 1, 1], [a, 1, 1, 0, 1, 1]], lines: ["Off"] })));
  }
  dxfCase("a ring of three xrefs", dxfText({ units: 4, layers: [], xrefs: [["R0", "R0.dxf", 4]], blocks: [], inserts: [["R0", 1, 1, 0, 1, 1]], lines: [] }), ring);
}

// sources read from cut and changed text (those dxfSource still reads)
for (let i = 0; i < 120; i++) {
  const changed = new Map<string, string>();
  for (const [n, t] of world()) {
    const at = int(t.length);
    changed.set(n, rand() < 0.5 ? t.slice(0, at) : t.slice(0, at) + pick(["\n", "0\nEOF\n", "x", "-1e400", "\n  0\nINSERT\n"]) + t.slice(at + 1));
  }
  dxfCase(`cut sources ${i}`, dxfText(madeUpSpec("MAIN")), sourcesOf(changed, upper));
}

// ---- public DWG samples: strictCrc on and off, cut and changed copies, and as xref sources --------------------------

const root = process.env.DWG_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dwg");
const dwgFiles: string[] = [];
(function walk(dir: string): void {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.dwg$/i.test(n)) dwgFiles.push(p);
  }
})(root);
dwgFiles.sort();

const opts = (strictCrc: boolean) => ({ strictCrc });
function dwgCase(label: string, bytes: Uint8Array, sources: ReadonlyMap<string, XrefSource>, strictCrc: boolean): void {
  const files = xrefFilesOf(sources, ["dwg", "dxf"]);
  check(files !== null, `${label}: every source made by dwgSource or dxfSource has its file`);
  compare(label, () => parseDwgTs(bytes, sources, new Map(), opts(strictCrc)), wasm, 1, [bytes, new Map(), files, strictCrc], () => parseDwg(bytes, sources, new Map(), opts(strictCrc)));
  // op 3, the same read with its entities flat (made back into objects by dwgFlat.ts), strictly and through parseDwgWasm
  compared++;
  const expected = run(() => plain(parseDwgTs(bytes, sources, new Map(), opts(strictCrc))));
  let flat: Outcome | null;
  try {
    flat = { value: plain(drawingFromFlat(wasm.strict(3, [bytes, new Map(), files, strictCrc]))) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      flat = null;
      handed.set(e.message, (handed.get(e.message) ?? 0) + 1);
    } else flat = { error: (e as Error).message };
  }
  if (flat) {
    const d = differ(flat, expected);
    if (d) fail(`${label} (op 3, flat): ${d}`);
  }
  const viaWasm = run(() => {
    const w = parseDwgWasm(bytes, sources, new Map(), opts(strictCrc));
    return typeof w === "symbol" ? parseDwgTs(bytes, sources, new Map(), opts(strictCrc)) : w;
  });
  const dw = differ("value" in viaWasm ? { value: plain(viaWasm.value) } : viaWasm, expected);
  if (dw) fail(`${label} (parseDwgWasm): ${dw}`);
}

let strictRefused = 0;
const none = new Map<string, XrefSource>();
const publicSources = new Map<string, XrefSource>();
const withXrefs: [string, Uint8Array][] = [];
for (const path of dwgFiles) {
  const bytes = new Uint8Array(readFileSync(path));
  const label = path.slice(root.length + 1);
  dwgCase(`${label} strictCrc`, bytes, none, true);
  dwgCase(`${label}`, bytes, none, false);
  if ("error" in run(() => parseDwgTs(bytes, none, new Map(), opts(true))) && "value" in run(() => parseDwgTs(bytes))) strictRefused++;
  dwgCase(`${label} cut, strictCrc`, bytes.slice(0, int(bytes.length)), none, true);
  const changed = bytes.slice();
  for (let k = 0; k < 4; k++) changed[int(changed.length)] = int(256);
  dwgCase(`${label} changed, strictCrc`, changed, none, true);
  const read = run(() => dwgSource(bytes));
  if ("value" in read) {
    const source = read.value as XrefSource;
    if (publicSources.size < 12 && bytes.length < 400_000) publicSources.set(`P${publicSources.size}`, source);
    if (source.xrefs.length > 0) withXrefs.push([label, bytes]);
  }
}

// the public files that define xrefs, given public DWG files and made-up DXF files as their sources
const madeUp = [...world().values()];
const pub = [...publicSources.values()];
for (const [label, bytes] of withXrefs) {
  const defs = dwgSource(bytes).xrefs;
  for (let round = 0; round < 3; round++) {
    const sources = new Map<string, XrefSource>();
    for (const x of defs) {
      if (rand() < 0.15) continue;
      sources.set(x.name.toUpperCase(), rand() < 0.5 && pub.length ? pick(pub) : dxfSource(pick(madeUp)));
    }
    dwgCase(`${label} with ${sources.size} xref sources (round ${round})`, bytes, sources, round === 2);
  }
}

// a made-up DXF drawing whose xrefs are public DWG files: dxf.wasm reads no DWG, so the routed read stays in the TypeScript
{
  const names = [...publicSources.keys()];
  const main = dxfText({ units: 4, layers: [], xrefs: names.map((n): [string, string, number] => [n, `${n}.dwg`, 4]), blocks: [], inserts: names.map((n): Insert => [n, 1, 1, 0, 1, 1]), lines: [] });
  check(xrefFilesOf(publicSources, ["dxf"]) === null, "DWG xref sources keep a DXF read in the TypeScript");
  compared++;
  const d = differ(run(() => plain(parseDxf(main, publicSources))), run(() => plain(parseDxfTs(main, publicSources))));
  if (d) fail(`DXF with DWG xrefs (routed): ${d}`);
}
// a source made by hand (not by dxfSource or dwgSource) keeps the read in the TypeScript
check(xrefFilesOf(new Map([["X", { ...(pub[0] ?? dxfSource(madeUp[0] as string)) }]]), ["dwg", "dxf"]) === null, "a source made by hand has no file");

console.log(`${compared} reads compared; ${dwgFiles.length} public DWG files (${strictRefused} refused by strictCrc alone), ${withXrefs.length} of them with xrefs`);
for (const [why, n] of handed) console.log(`  handed to the TypeScript ${n}x: ${why}`);

// ---- timing ---------------------------------------------------------------------------------------------------------

function best(f: () => unknown, n = 5): number {
  let b = Infinity;
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
{
  // a site of 20,000 lines in metres inserted 6 times into a drawing in millimetres, with a nested xref of 5,000 lines
  const many = (n: number, layer: string): string[] => Array.from({ length: n }, () => layer);
  const nested = dxfText({ units: 6, layers: [["N", 3, 0]], xrefs: [], blocks: [], inserts: [], lines: many(5000, "N") });
  const site = dxfText({ units: 6, layers: [["S", 1, 0], ["Hid", -2, 0]], xrefs: [["NEST", "nest.dxf", 4]], blocks: [], inserts: [["NEST", 1, 1, 0, 1, 1]], lines: many(20000, "S") });
  const main = dxfText({ units: 4, layers: [], xrefs: [["SITE", "site.dxf", 4]], blocks: [], inserts: Array.from({ length: 6 }, (): Insert => ["SITE", 1, 1, 0, 1, 1]), lines: many(2000, "0") });
  const sources = new Map([["SITE", dxfSource(site)], ["NEST", dxfSource(nested)]]);
  dxfCase("the timed DXF with xrefs", main, sources);
  const ts = best(() => parseDxfTs(main, sources));
  const files = xrefFilesOf(sources, ["dxf"]);
  const module = best(() => dxfWasm.call(0, [main, new Map(), files]));
  console.log(`time DXF with xrefs (${((main.length + site.length + nested.length) / 1e6).toFixed(1)} MB of text, 152,000 lines drawn): read.ts ${ts.toFixed(1)} ms, dxf.wasm op 0 (reading the xrefs again) ${module.toFixed(1)} ms; not routed (see dxf's index.ts)`);
}
{
  const big = dwgFiles.map((p) => [p, statSync(p).size] as const).sort((a, b) => b[1] - a[1])[0];
  if (big) {
    const bytes = new Uint8Array(readFileSync(big[0]));
    const ts = best(() => run(() => parseDwgTs(bytes, none, new Map(), opts(true))), 3);
    const routed = best(() => run(() => parseDwg(bytes, none, new Map(), opts(true))), 3);
    console.log(`time largest DWG with strictCrc (${(bytes.length / 1e6).toFixed(1)} MB): parseDwgTs ${ts.toFixed(1)} ms, routed ${routed.toFixed(1)} ms`);
  }
  if (withXrefs.length && pub.length) {
    const [label, bytes] = withXrefs.reduce((a, b) => (b[1].length > a[1].length ? b : a));
    const sources = new Map(dwgSource(bytes).xrefs.map((x, i) => [x.name.toUpperCase(), pub[i % pub.length] as XrefSource] as const));
    const ts = best(() => run(() => parseDwgTs(bytes, sources)), 3);
    const routed = best(() => run(() => parseDwg(bytes, sources)), 3);
    console.log(`time ${label} with ${sources.size} public DWG xref sources: parseDwgTs ${ts.toFixed(1)} ms, routed ${routed.toFixed(1)} ms`);
  }
}

if (failures > 0) {
  console.log(`FAIL ${failures} differences`);
  process.exit(1);
}
console.log("ok: the reads with xrefs and strictCrc agree with the TypeScript to the bit");
