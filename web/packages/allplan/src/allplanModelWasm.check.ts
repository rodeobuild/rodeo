// Checks allplan.wasm's ops 3 to 5 (allplanModel, categoryOf, elementType in ../rust/src/model.rs and input.rs) against
// read.ts, to the bit: the same MeshFile, category or type, or the same error. Run from web/:
//   npx tsx packages/allplan/src/allplanModelWasm.check.ts </dev/null
// On drawing objects made up here (as readAllplan returns them): bodies with and without elements, macros with bodies,
// placements of every outcome, lines of none to six points, closed and open, arcs, texts with and without a size or a
// lone surrogate, colour tables, empty drawings, and damaged ones (fields missing or of another type, indexes past their
// lists), which hand over to the TypeScript and are counted apart; on every (group, subtype) byte pair and on odd
// arguments for elementType; on the drawing files of the public template project (ALLPLAN_SAMPLES, or
// ~/Desktop/openvwx-scratch/version-samples/allplan, read as readAllplan reads them); and on timings: one drawing of
// 30,000 bodies built as objects, and the largest sample. A trap or a difference fails the check.
// `npx tsx scripts/rust.ts check` makes sure allplan.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import * as T from "./read.ts";
import { readColourTable as colourTs } from "./allplanColours.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../allplan.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `allplan.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// op numbers as rust/src/lib.rs lists them
const OP = { allplanModel: 3, categoryOf: 4, elementType: 5 } as const;

// ---- comparing -------------------------------------------------------------------------------------------------------

type Out = { ok: unknown } | { err: string } | { handed: string } | { trap: string };
function runTs(f: () => unknown): Out {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}
function runRust(op: number, input: unknown): Out {
  try {
    return { ok: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    // a string with a lone surrogate can't be encoded: wasm.strict throws for it (wasm.call gives NO_WASM), a hand-over
    if (e instanceof Error && e.message.startsWith("a string with an unpaired surrogate")) return { handed: e.message };
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { err: (e as Error).message };
  }
}

let compared = 0;
let handed = 0;
const handedBy: Record<number, number> = {};
const errorsBoth: Record<string, number> = Object.create(null);
let firstDiff = "";
function compare(label: string, op: number, input: unknown, ts: () => unknown): void {
  const t = runTs(ts);
  const r = runRust(op, input);
  if ("handed" in r) {
    handed++;
    handedBy[op] = (handedBy[op] ?? 0) + 1;
    return;
  }
  compared++;
  if ("err" in t && "err" in r) errorsBoth[t.err.split("\n")[0]!.slice(0, 60)] = (errorsBoth[t.err.split("\n")[0]!.slice(0, 60)] ?? 0) + 1;
  const d = differ(r, t);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
}

// ---- seeded made-up values -------------------------------------------------------------------------------------------

let seed = 20261212;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)]!;
const chance = (p: number): boolean => rand() < p;

const ODD: unknown[] = [-0, NaN, Infinity, -Infinity, 1e7, -3.5, 0.5, 2 ** 31, 2 ** 32 + 5, -1, 255, 256, 257, 0x0901];
function coord(): number {
  if (chance(0.02)) return pick(ODD) as number;
  return (int(200001) - 100000) / 10 + (chance(0.3) ? 0.25 : 0);
}

// the element type codes the table knows (read.ts's ELEMENT_TYPES), as [group, subtype]
const CODES = [0x0101, 0x0103, 0x0104, 0x0106, 0x0107, 0x010a, 0x010e, 0x013e, 0x0147, 0x0901, 0x093d, 0x095f, 0x5916, 0x5917, 0x5918, 0x5919, 0x591b, 0x5923, 0x5924, 0x592a, 0x592b, 0x592d];
function typeCode(): unknown {
  const r = rand();
  if (r < 0.7) {
    const c = pick(CODES);
    return [c >> 8, c & 0xff];
  }
  if (r < 0.8) return [int(256), int(256)];
  if (r < 0.84) return null;
  if (r < 0.87) return undefined;
  if (r < 0.92) return [int(600) - 100, int(600) - 100];
  if (r < 0.95) return [pick(ODD), pick(ODD)];
  return [int(256)];
}

function faces(): number[][] {
  return Array.from({ length: int(4) }, () => Array.from({ length: 3 * int(5) }, coord));
}

function body(linked: boolean, nEl: number): Record<string, unknown> {
  return {
    offset: 0,
    recordType: 0xc6,
    form: 0x0301,
    kind: chance(0.2) ? 4 : 0,
    open: chance(0.1),
    auxiliary: chance(0.2),
    key: [int(50), int(9)],
    element: linked && chance(0.6) ? int(nEl + (chance(0.05) ? 1 : 0)) : null,
    colorNumber: pick([0, 0, 7, 1, int(300), 65535]),
    faces: faces(),
    triangles: 0,
    box: null,
  };
}

function randomDrawing(): Record<string, any> {
  if (chance(0.03)) return { name: "named", version: 3, pages: 1, bodies: [], elements: [], macros: [], placements: [], lines: [], arcs: [], texts: [], arcsUnreadable: 0, textsUnreadable: 0, arcsWith3d: 0, textsWith3d: 0, linesWith3d: 0, linesUnreadable: 0, macroCopies: 0, skippedClip: 0, skippedNoFaces: 0, skippedUnreadable: 0 };
  const nEl = int(5);
  const elements = Array.from({ length: nEl }, () => ({ offset: 0, class: 0x6f, name: pick(["", "Wall A", "Door\\", "Stütze ✓", "x".repeat(int(40))]), quantities: [1, 2, 3, 4, 5], typeCode: typeCode() }));
  const nMac = int(3);
  const macros = Array.from({ length: nMac }, () => ({
    number: chance(0.9) ? int(50) : pick([1.5, -0, 2 ** 33]),
    name: pick(["", "Sofa", "Chair ✓"]),
    bodies: Array.from({ length: int(3) }, () => body(false, 0)),
    triangles: 0,
  }));
  const placements = Array.from({ length: int(5) }, () => ({
    offset: 0,
    number: int(9),
    name: pick(["", "Sofa"]),
    matrix: Array.from({ length: 12 }, coord),
    placed: chance(0.02)
      ? null
      : chance(0.5) && nMac > 0
        ? { macro: int(nMac + (chance(0.05) ? 1 : 0)) }
        : pick(["without 3D", "unknown macro", "unreadable", "over the triangle limit", ...(chance(0.05) ? ["bogus"] : [])]),
  }));
  const lines = Array.from({ length: int(4) }, () => {
    const points = Array.from({ length: int(6) }, () => [coord(), coord()]);
    if (points.length >= 2 && chance(0.4)) points[points.length - 1] = [points[0]![0]!, points[0]![1]!];
    return { class: 0x82, key: [1, 2], points };
  });
  const arcs = Array.from({ length: int(3) }, () => ({ key: [0, 0], center: [coord(), coord()], radius: coord(), startAngle: pick([0, Math.PI / 2, coord()]) }));
  const texts = Array.from({ length: int(4) }, () => ({
    key: [0, 0],
    at: [coord(), coord()],
    frame: { x0: coord(), y0: coord(), x1: coord(), y1: coord() },
    text: pick(["Hello", "", "Ünï ✓", "a\uD800b", "2,50 m"]),
    size: pick([null, 3.5, 35, NaN, 0]),
    charWidth: 2,
    found: "field",
  }));
  const bodies = Array.from({ length: int(6) }, () => body(true, nEl));
  return {
    name: pick(["", "Ground floor", "Plan été"]),
    version: 3,
    pages: 4,
    bodies,
    elements,
    macros,
    placements,
    lines,
    arcs,
    texts,
    arcsUnreadable: int(3),
    textsUnreadable: int(3),
    arcsWith3d: int(3),
    textsWith3d: int(3),
    linesWith3d: int(3),
    linesUnreadable: int(3),
    macroCopies: int(3),
    skippedClip: int(3),
    skippedNoFaces: int(3),
    skippedUnreadable: int(2),
  };
}

// a damaged drawing: one field of the drawing, or of its first body, text or placement, removed or of another type
function damage(d: Record<string, any>): Record<string, any> {
  const where = pick<Record<string, any>>([d, d, d.bodies?.[0] ?? d, d.texts?.[0] ?? d, d.placements?.[0] ?? d]);
  const keys = Object.keys(where);
  if (keys.length === 0) return d;
  const key = pick(keys);
  if (chance(0.5)) delete where[key];
  else where[key] = pick<unknown>(["x", null, [], {}, true, 3, undefined]);
  return d;
}

function colourTable(): Map<number, [number, number, number]> | undefined {
  if (chance(0.5)) return undefined;
  const m = new Map<number, [number, number, number]>();
  for (let i = 0; i < 40; i++) m.set(pick([0, 1, 7, int(300), 65535]), [int(256), int(256), int(256)]);
  return m;
}

// ---- made-up drawings: whole, then damaged -------------------------------------------------------------------------

{
  const t0 = performance.now();
  const before = compared;
  let made = 0;
  for (let k = 0; k < 400; k++) {
    const d = randomDrawing();
    const colours = colourTable();
    compare(`made-up drawing ${k}`, OP.allplanModel, [d, colours ?? null], () => T.allplanModel(d as T.AllplanDrawing, colours));
    made++;
    for (const b of (d.bodies as unknown[]).slice(0, 3)) {
      compare(`made-up drawing ${k} body category`, OP.categoryOf, [d, b], () => T.categoryOf(d as T.AllplanDrawing, b as T.AllplanBody));
    }
    const dd = damage(randomDrawing());
    compare(`made-up drawing ${k} damaged`, OP.allplanModel, [dd, null], () => T.allplanModel(dd as T.AllplanDrawing));
  }
  // categoryOf with odd bodies: no element, an element past the list, a fraction, text, a missing field
  for (let k = 0; k < 200; k++) {
    const d = randomDrawing();
    const b = { element: pick<unknown>([null, 0, 1, -1, 1.5, "0", undefined, int(4), 2 ** 40]) };
    compare(`odd body ${k}`, OP.categoryOf, [d, b], () => T.categoryOf(d as T.AllplanDrawing, b as T.AllplanBody));
  }
  console.log(`     made-up drawings: ${made} whole and their damaged twins, bodies and odd bodies by categoryOf: ${compared - before} compared`);
  check(made > 0, `made-up drawings: ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

// ---- elementType: every byte pair, the known codes, and odd arguments -----------------------------------------------

{
  const t0 = performance.now();
  const before = compared;
  const elementType = T.elementType as (g: unknown, s: unknown) => unknown;
  for (let g = 0; g < 256; g++) {
    for (let s = 0; s < 256; s++) compare(`elementType(${g}, ${s})`, OP.elementType, [g, s], () => elementType(g, s));
  }
  for (let k = 0; k < 4000; k++) {
    const gs = [pick<unknown>([int(70000) - 2000, int(600) - 100, ...ODD, "257", "1", " 1 ", "abc", "", true, null, undefined, [257], {}, "0x101", -(2 ** 31)]), pick<unknown>([int(600) - 100, ...ODD, "1", "0", "", false, undefined, null, [1], {}])];
    compare(`elementType odd ${k}`, OP.elementType, gs, () => elementType(gs[0], gs[1]));
  }
  // every known code, and what each gives back as a whole
  for (const c of CODES) {
    const got = runRust(OP.elementType, [c >> 8, c & 0xff]);
    check("ok" in got && !differ(got, { ok: elementType(c >> 8, c & 0xff) }), `elementType(0x${c.toString(16)}) gives read.ts's label and category`);
  }
  console.log(`     elementType: ${compared - before} compared in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

// ---- the public template project's drawing files -------------------------------------------------------------------

const SAMPLES = process.env.ALLPLAN_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/allplan");
function listNdw(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listNdw(p, out);
    else if (/\.ndw$/i.test(e.name)) out.push(p);
  }
  return out;
}
const sampleFiles = listNdw(SAMPLES, []).sort();
console.log(`     ${sampleFiles.length} drawing files in the sample folder`);
let largestDrawing: { d: T.AllplanDrawing; path: string; items: number } | undefined;
{
  const before = compared;
  let withColours = 0;
  let read = 0;
  for (const p of sampleFiles) {
    const f = new Uint8Array(readFileSync(p));
    let d: T.AllplanDrawing;
    try {
      d = T.readAllplan(f);
    } catch {
      continue;
    }
    read++;
    const items = d.bodies.length + d.lines.length + d.arcs.length + d.texts.length + d.placements.length;
    if (!largestDrawing || items > largestDrawing.items) largestDrawing = { d, path: p, items };
    const cfg = join(dirname(p), "animation.cfg");
    const colours = existsSync(cfg) ? colourTs(new Uint8Array(readFileSync(cfg))) : undefined;
    if (colours) withColours++;
    compare(basename(p), OP.allplanModel, [d, colours ?? null], () => T.allplanModel(d, colours));
    for (const b of d.bodies.slice(0, 20)) compare(`${basename(p)} body`, OP.categoryOf, [d, b], () => T.categoryOf(d, b));
  }
  console.log(`     ${read} drawing files read; ${withColours} with a project's colour table; ${compared - before} comparisons`);
  check(read > 0 || sampleFiles.length === 0, "the sample drawings that read are compared");
}

// ---- timings: one drawing of 30,000 bodies built as objects, then the largest sample --------------------------------

function bestOf(runs: number, f: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

const N = 30000;
const hexPrism = (i: number): Record<string, unknown> => {
  const cx = (i % 100) * 1000;
  const cy = Math.floor(i / 100) * 1000;
  const ring = Array.from({ length: 6 }, (_, k) => [cx + 400 * Math.cos((k * Math.PI) / 3), cy + 400 * Math.sin((k * Math.PI) / 3)]);
  const bottom = ring.flatMap(([x, y]) => [x!, y!, 0]);
  const top = ring.flatMap(([x, y]) => [x!, y!, 3000]);
  const sides = Array.from({ length: 6 }, (_, k) => {
    const a = ring[k]!;
    const b = ring[(k + 1) % 6]!;
    return [a[0], a[1], 0, b[0], b[1], 0, b[0], b[1], 3000, a[0], a[1], 3000];
  });
  return { offset: 0, recordType: 0xc6, form: 0x0301, kind: 0, open: false, auxiliary: false, key: [1 + (i % 50), 1 + (i % 7)], element: 0, colorNumber: i % 3 === 0 ? 7 : 0, faces: [bottom, top, ...sides], triangles: 12, box: null };
};
const big = {
  name: "Big drawing",
  version: 3,
  pages: 1,
  bodies: Array.from({ length: N }, (_, i) => hexPrism(i)),
  elements: [{ offset: 0, class: 0x6f, name: "", quantities: [3, 0, 0, 0, 0], typeCode: [1, 3] }],
  macros: [],
  placements: [],
  lines: [],
  arcs: [],
  texts: [],
  arcsUnreadable: 0,
  textsUnreadable: 0,
  arcsWith3d: 0,
  textsWith3d: 0,
  linesWith3d: 0,
  linesUnreadable: 0,
  macroCopies: 0,
  skippedClip: 0,
  skippedNoFaces: 0,
  skippedUnreadable: 0,
} as unknown as T.AllplanDrawing;

{
  const tsOut = T.allplanModel(big);
  const rustOut = wasm.strict(OP.allplanModel, [big, null]);
  check(!differ(rustOut, tsOut), `big drawing (${N.toLocaleString("en")} bodies as objects): the same model`);
  const tsMs = bestOf(3, () => T.allplanModel(big));
  const rsMs = bestOf(3, () => wasm.strict(OP.allplanModel, [big, null]));
  console.log(`     allplanModel, ${N.toLocaleString("en")} bodies, best of 3: TS ${tsMs.toFixed(1)} ms, wasm ${rsMs.toFixed(1)} ms (wasm includes encoding the drawing object and decoding the model)`);

  const cat = (f: () => unknown, n: number): number => bestOf(3, () => {
    for (let i = 0; i < n; i++) f();
  }) / n;
  const bodyB = big.bodies[0] as unknown as T.AllplanBody;
  const tsCat = cat(() => T.categoryOf(big, bodyB), 20000);
  const rsCat = cat(() => wasm.strict(OP.categoryOf, [big, bodyB]), 3);
  console.log(`     categoryOf, per call: TS ${(tsCat * 1000).toFixed(2)} µs, wasm ${(rsCat * 1000).toFixed(1)} µs (wasm encodes the whole drawing each call)`);

  const elementType = T.elementType as (g: unknown, s: unknown) => unknown;
  const tsEt = cat(() => elementType(0x01, 0x01), 200000);
  const rsEt = cat(() => wasm.strict(OP.elementType, [0x01, 0x01]), 3000);
  console.log(`     elementType, per call: TS ${(tsEt * 1000).toFixed(3)} µs, wasm ${(rsEt * 1000).toFixed(2)} µs`);
}

if (largestDrawing) {
  // the sample drawing with the most bodies, lines, arcs, texts and placements (named only by its size here)
  const { d, path } = largestDrawing;
  const size = statSync(path).size;
  const tsMs = bestOf(3, () => T.allplanModel(d));
  const rsMs = bestOf(3, () => wasm.strict(OP.allplanModel, [d, null]));
  check(!differ(wasm.strict(OP.allplanModel, [d, null]), T.allplanModel(d)), "largest sample drawing: the same model");
  console.log(`     largest sample drawing (${(size / 1048576).toFixed(1)} MB file, ${d.bodies.length} bodies, ${d.lines.length} lines, ${d.texts.length} texts): allplanModel best of 3: TS ${tsMs.toFixed(1)} ms, wasm ${rsMs.toFixed(1)} ms`);
}

// ---- the result --------------------------------------------------------------------------------------------------------

console.log(`     compared ${compared.toLocaleString("en")}; handed to the TypeScript ${handed.toLocaleString("en")} (${Object.entries(handedBy).map(([op, n]) => `op ${op}: ${n}`).join(", ") || "none"})`);
console.log(`     both sides gave the same error for ${Object.values(errorsBoth).reduce((a, b) => a + b, 0).toLocaleString("en")} comparisons`);
check(compared > 0, `${compared.toLocaleString("en")} comparisons in all`);
check(!firstDiff, `every comparison to the bit${firstDiff ? `: first difference ${firstDiff}` : ""}`);
if (failures) {
  console.log(`${failures} check(s) FAILED`);
  process.exit(1);
}
console.log("all allplanModelWasm checks passed");
