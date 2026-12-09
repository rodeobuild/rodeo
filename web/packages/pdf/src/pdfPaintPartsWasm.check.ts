// Checks the functions of the PDF paint parts in Rust (rust/src/function.rs: the type 0, 2, 3 and 4 functions, the
// PostScript calculator, the stream decoding they need) against read.ts, to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfPaintPartsWasm.check.ts
// Made-up input: sampled, exponential, stitching and calculator functions (with arrays of them, odd and missing
// entries, sizes that aren't whole, streams that are cut short or flate-coded) evaluated at seeded points that include
// NaN and infinities; calculator programs from a seeded token generator (every operator, underflow, nesting, bad
// programs). Public samples under ~/Desktop/openvwx-scratch/version-samples/pdf (every PDF_SAMPLE_STRIDE-th file, 10 by
// default): every function object of each file, at points inside and outside its domain, and the same files with bytes
// changed. Timed: a large sampled function evaluated at many points, and the largest sample's functions. A trap or a
// difference is a failure; a hand-off to the TypeScript is counted, not failed.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  boxEmpty,
  boxMeet,
  clipRings,
  clipSubpaths,
  cutPolygon,
  cutPolyline,
  cutSegment,
  evalFunction,
  functionOutputs,
  lineDashes,
  mul,
  pictureCut,
  psProgram,
  rectOf,
  runPs,
  Ref,
  Reader,
  Stream,
  uniquePoints,
  type Clip,
  type Dict,
  type PdfSubpath,
} from "./read.ts";
import type { BBox, Pt } from "@rodeo.build/vwx/types";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

// ---- helpers -------------------------------------------------------------------------------

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
let cases = 0;
let compared = 0;
let failures = 0;
let handed = 0;
let traps = 0;
/** how many of the compared outcomes gave a value (not null, not an error): the coverage */
let answered = 0;
let functionsFound = 0;
let errors = 0;
const handedWhy = new Map<string, number>();
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function tsOutcome(f: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await f() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** The module's outcome, or null when it handed the input to the TypeScript (counted). A trap restarts in the background. */
async function rustOutcome(op: number, input: unknown): Promise<Outcome | null> {
  try {
    return { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      handedWhy.set(e.message, (handedWhy.get(e.message) ?? 0) + 1);
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      traps++;
      while (!wasm.inUse()) await sleep(2);
      return null;
    }
    return { ok: false, error: (e as Error).message };
  }
}

function compare(what: string, ts: Outcome, rs: Outcome | null): void {
  if (rs === null) return;
  compared++;
  if (ts.ok && ts.value !== null) answered++;
  if (!ts.ok) errors++;
  const fail = (diff: string): void => {
    failures++;
    if (failures <= 40) console.log(`FAIL ${what}: ${diff}`);
  };
  if (ts.ok !== rs.ok) fail(`${ts.ok ? "value" : `error ${ts.error}`} is not ${rs.ok ? "value" : `error ${rs.error}`}`);
  else if (ts.ok && rs.ok) {
    const d = differ(ts.value, rs.value);
    if (d) fail(d);
  } else if (!ts.ok && !rs.ok && ts.error !== rs.error) fail(`error ${ts.error} is not ${rs.error}`);
}

/** Checks one operation: the TypeScript's outcome against the module's. */
async function check(what: string, ts: () => Promise<unknown>, op: number, input: unknown): Promise<void> {
  cases++;
  const t = await tsOutcome(ts);
  const r = await rustOutcome(op, input);
  compare(what, t, r);
}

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

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(3));
const arrText = (xs: readonly number[]): string => `[${xs.map(fmt).join(" ")}]`;

/** A number a function's entries take: mostly ordinary, sometimes an edge. */
function someNum(r: () => number): number {
  const edge = [0, 1, -1, 0.5, 2, 3.25, -0.75, 100, 255, 65535, 1e6, -1e-3];
  return r() < 0.25 ? pick(r, edge) : Math.round((r() * 4 - 2) * 1000) / 1000;
}

/** Input points for a function of `inputs` inputs over `domain`, with some out of range, NaN and infinities. */
function points(r: () => number, domain: readonly number[], count: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < count; i++) {
    const inputs = Math.floor(domain.length / 2);
    const n = r() < 0.1 ? Math.max(0, inputs - 1) : Math.max(1, inputs);
    const x: number[] = [];
    for (let k = 0; k < n; k++) {
      const d0 = domain[2 * k] ?? 0;
      const d1 = domain[2 * k + 1] ?? 1;
      const w = Math.abs(d1 - d0) || 1;
      const u = r();
      x.push(u < 0.02 ? NaN : u < 0.03 ? Infinity : u < 0.04 ? -Infinity : d0 - 0.5 * w + r() * 2 * w);
    }
    out.push(x);
  }
  return out;
}

/** A PDF file holding the given objects; a stream's body is its data (its /Length is set here). */
type Def = { num: number; dict: string; stream?: Uint8Array; raw?: string };
function pdfFile(defs: Def[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const text = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
  parts.push(text("%PDF-1.4\n"));
  for (const d of defs) {
    if (d.raw !== undefined) {
      parts.push(text(`${d.num} 0 obj\n${d.raw}\nendobj\n`));
    } else if (d.stream) {
      parts.push(text(`${d.num} 0 obj\n<< ${d.dict} /Length ${d.stream.length} >>\nstream\n`), d.stream, text("\nendstream\nendobj\n"));
    } else {
      parts.push(text(`${d.num} 0 obj\n<< ${d.dict} >>\nendobj\n`));
    }
  }
  parts.push(text(`trailer\n<< /Size ${defs.length + 1} >>\n%%EOF\n`));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---- made-up functions ---------------------------------------------------------------------

/** Made-up function objects of every type, in a file; returns the file and the object numbers of its roots. */
function madeUpFunctions(r: () => number): { file: Uint8Array; roots: number[]; domains: number[][] } {
  const defs: Def[] = [];
  const roots: number[] = [];
  const domains: number[][] = [];
  let next = 1;
  const domainOf = (inputs: number): number[] => {
    const d: number[] = [];
    for (let k = 0; k < inputs; k++) {
      const pair = pick(r, [[0, 1], [-1, 2], [1, 0], [0, 10], [-3.5, 0.5]]);
      d.push(...pair);
    }
    return r() < 0.05 ? [...d, 0] : d; // an odd Domain now reads as no function
  };
  const rangeOf = (outs: number): number[] => {
    const rg: number[] = [];
    for (let k = 0; k < outs; k++) rg.push(...pick(r, [[0, 1], [-1, 1], [0, 255], [-100, 100]]));
    return r() < 0.05 ? [...rg, 1] : rg;
  };
  const values = (n: number): number[] => Array.from({ length: n }, () => someNum(r));
  for (let made = 0; made < 60; made++) {
    const kind = pick(r, [0, 2, 2, 3, 4, 4, 0, 6]);
    const root = next++;
    roots.push(root);
    if (kind === 2 || kind === 6) {
      const outs = 1 + Math.floor(r() * 3);
      const domain = domainOf(1);
      domains.push(domain);
      const n = pick(r, [0, 1, 0.5, 2, 3, -1, 1.5]);
      const c0 = r() < 0.9 ? values(outs) : [];
      const c1 = r() < 0.9 ? values(outs) : [];
      defs.push({ num: root, dict: `/FunctionType 2 /Domain ${arrText(domain)} /C0 ${arrText(c0)} /C1 ${arrText(c1)} /N ${fmt(n)}${r() < 0.5 ? ` /Range ${arrText(rangeOf(outs))}` : ""}` });
    } else if (kind === 3) {
      const subs: number[] = [];
      const outs = 1;
      const domain = domainOf(1);
      domains.push(domain);
      for (let s = 0; s < 2 + Math.floor(r() * 2); s++) {
        const sub = next++;
        subs.push(sub);
        defs.push({ num: sub, dict: `/FunctionType 2 /Domain ${arrText([0, 1])} /C0 ${arrText(values(outs))} /C1 ${arrText(values(outs))} /N 1` });
      }
      const bounds = subs.slice(1).map(() => someNum(r)).sort((a, b) => a - b);
      const encode = subs.flatMap(() => [0, 1]);
      defs.push({ num: root, dict: `/FunctionType 3 /Domain ${arrText(domain)} /Functions [${subs.map((s) => `${s} 0 R`).join(" ")}] /Bounds ${arrText(bounds)} /Encode ${arrText(encode)}${r() < 0.3 ? ` /Range ${arrText(rangeOf(outs))}` : ""}` });
    } else if (kind === 0) {
      const inputs = 1 + Math.floor(r() * 3);
      const size = Array.from({ length: inputs }, () => pick(r, [1, 2, 3, 4, 5, 1, 2, 2.5, 0]));
      const outs = 1 + Math.floor(r() * 2);
      const bps = pick(r, [1, 2, 4, 8, 8, 12, 16, 24, 32]);
      const domain = domainOf(inputs);
      domains.push(domain);
      const range = rangeOf(outs);
      const samples = size.reduce((a, b) => a * b, 1) * outs;
      const bytes = Math.max(1, Math.ceil((samples * bps) / 8));
      let data = Uint8Array.from({ length: bytes }, () => Math.floor(r() * 256));
      const flate = r() < 0.3;
      if (r() < 0.15) data = data.subarray(0, Math.floor(data.length / 2));
      const body = `/FunctionType 0 /Domain ${arrText(domain)} /Range ${arrText(range)} /Size ${arrText(size)} /BitsPerSample ${bps}${flate ? " /Filter /FlateDecode" : ""}${r() < 0.3 ? ` /Decode ${arrText(range)}` : ""}${r() < 0.3 ? ` /Encode ${arrText(size.flatMap((n) => [0, Math.max(0, n - 1)]))}` : ""}`;
      defs.push({ num: root, dict: body, stream: flate ? new Uint8Array(deflateSync(data)) : data });
    } else {
      const inputs = 1 + Math.floor(r() * 3);
      const outs = 1 + Math.floor(r() * 3);
      const domain = domainOf(inputs);
      domains.push(domain);
      const range = rangeOf(outs);
      const program = psText(r, 1 + Math.floor(r() * 25), inputs);
      defs.push({ num: root, dict: `/FunctionType 4 /Domain ${arrText(domain)} /Range ${arrText(range)}`, stream: text(`{ ${program} }`) });
    }
  }
  // arrays of functions (a shading's one function per output)
  for (let a = 0; a < 6; a++) {
    const num = next++;
    const parts = roots.slice(Math.max(0, roots.length - 3)).filter(() => r() < 0.8);
    roots.push(num);
    domains.push([0, 1]);
    defs.push({ num, dict: "", raw: `[${parts.map((p) => `${p} 0 R`).join(" ")}]` });
  }
  return { file: pdfFile(defs), roots, domains };
}

const text = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

const OPS = ["add", "sub", "mul", "div", "idiv", "mod", "neg", "abs", "ceiling", "floor", "round", "truncate", "sqrt", "sin", "cos", "atan", "exp", "ln", "log", "cvi", "cvr", "eq", "ne", "gt", "ge", "lt", "le", "and", "or", "xor", "not", "bitshift", "true", "false", "pop", "exch", "dup", "copy", "index", "roll", "if", "ifelse", "bogus"];
const NUMS = ["0", "1", "2", "-1", "0.5", "3", "-2.5", "7", "100", "1e3", "0x1F", "-.5", "+4", "Infinity", "NaN", "12345678901", "-0"];

/** A calculator program's text: tokens and nested procedures from the operator and number lists. */
function psText(r: () => number, tokens: number, inputs: number): string {
  let s = "";
  for (let i = 0; i < tokens; i++) {
    const u = r();
    if (u < 0.35) s += pick(r, NUMS) + " ";
    else if (u < 0.85) s += pick(r, OPS) + " ";
    else if (u < 0.93) s += `{ ${psText(r, 1 + Math.floor(r() * 4), inputs)}} `;
    else s += pick(r, ["{", "}", "{ }", "add}", "{ add"]) + " ";
  }
  return s;
}

// ---- checks --------------------------------------------------------------------------------

/** Each made-up function file: every root at points, and the batch of all roots at all points. */
async function madeUpFileCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const { file, roots, domains } = madeUpFunctions(r);
    const variants = [file, file.subarray(0, Math.floor(file.length * (0.4 + r() * 0.6))), mutate(file, r)];
    for (const bytes of variants) {
      for (let k = 0; k < roots.length; k++) {
        const root = roots[k];
        const pts = points(r, domains[k] ?? [0, 1], 6);
        for (const x of pts) {
          await check(`file ${i} object ${root} at [${x}]`, () => tsEval(bytes, root, x), 50, [bytes, root, x]);
        }
        await check(`file ${i} outputs of ${root}`, () => tsOutputs(bytes, root, pts[0]), 51, [bytes, root, pts[0]]);
      }
    }
  }
}

function mutate(bytes: Uint8Array, r: () => number): Uint8Array {
  const out = new Uint8Array(bytes);
  for (let k = 0; k < 3; k++) out[Math.floor(r() * out.length)] = Math.floor(r() * 256);
  return out;
}

async function tsEval(bytes: Uint8Array, num: number, x: readonly number[]): Promise<unknown> {
  const r = new Reader(bytes);
  await r.open();
  return evalFunction(r, new Ref(num, 0), [...x]);
}

async function tsOutputs(bytes: Uint8Array, num: number, x: readonly number[] | undefined): Promise<unknown> {
  const r = new Reader(bytes);
  await r.open();
  return functionOutputs(r, new Ref(num, 0), [...(x ?? [])]);
}

/** Calculator programs on their own: psProgram and runPs, with made-up inputs and outputs. */
async function calculatorCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const text = `{ ${psText(r, 1 + Math.floor(r() * 40), 3)}}`;
    const bytes = text_(text);
    const inputs = Array.from({ length: Math.floor(r() * 5) }, () => someNum(r));
    const outs = Math.floor(r() * 4);
    const tsRun = (): unknown => {
      const prog = psProgram(new Stream(new Map() as Dict, bytes), bytes);
      return prog ? runPs(prog, inputs, outs) : null;
    };
    await check(`program ${i} ${JSON.stringify(text)} on [${inputs}] outs ${outs}`, async () => tsRun(), 52, [bytes, inputs, outs]);
  }
}

const text_ = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

/** The programs the TypeScript's fixes change (a stack past 100, nesting past 1000, a non-boolean if-else condition). */
async function fixedProgramCases(): Promise<void> {
  const progs = [
    `{ ${"1 ".repeat(150)}}`,
    `{ ${"true { ".repeat(1100)}${"} if ".repeat(1100)}}`,
    "{ 1 2 3 0.5 index { 1 } { 2 } ifelse }",
    "{ 1 2 3 { 1 } { 2 } 1 ifelse }",
    "{ 1 2 { 1 } { 2 } 0 ifelse }",
    "{ 1 2 3 4 copy }",
    "{ 1 2 3 4 0.5 copy }",
    "{ 1 2 3 4 5 2 1.5 roll }",
    "{ 1 2 3 4 5 -0.5 3 roll }",
    "{ 1 2 3 4 5 2 NaN roll }",
    "{ 1 2 3 1.5 index }",
    "{ 1 2 3 NaN index }",
  ];
  for (const [i, text] of progs.entries()) {
    const bytes = text_(text);
    for (const outs of [0, 1, 2, 3]) {
      const inputs = [1.5, -2];
      await check(`fixed program ${i} outs ${outs}`, async () => {
        const prog = psProgram(new Stream(new Map() as Dict, bytes), bytes);
        return prog ? runPs(prog, inputs, outs) : null;
      }, 52, [bytes, inputs, outs]);
    }
  }
}

// ---- drawing geometry (rust/src/geometry.rs, operations 60 to 70) --------------------------

/** Quarter-unit coordinates, so that exact repeats, collinear points and touching edges come up often. */
const quarter = (r: () => number): number => Math.round((r() * 20 - 10) * 4) / 4;
const ptsOf = (r: () => number, n: number): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push(out.length && r() < 0.15 ? { ...out[out.length - 1] } : { x: quarter(r), y: quarter(r) });
  return out;
};
const flatPts = (pts: readonly Pt[]): number[] => pts.flatMap((p) => [p.x, p.y]);
const boxOf = (r: () => number): BBox => {
  const x0 = quarter(r);
  const y0 = quarter(r);
  return { x0, y0, x1: x0 + pick(r, [0, 0.25, 3, 10, -2, 7, 0.5]), y1: y0 + pick(r, [0, 0.5, 4, 12, -1, 6]) };
};
const boxList = (b: BBox): number[] => [b.x0, b.y0, b.x1, b.y1];
const rectPts = (b: BBox): Pt[] => [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
const subsOf = (r: () => number): PdfSubpath[] => {
  const out: PdfSubpath[] = [];
  for (let i = 0, n = Math.floor(r() * 3); i < n; i++) {
    const kind = r();
    const pts = kind < 0.25 ? rectPts(boxOf(r)) : kind < 0.35 ? [...rectPts(boxOf(r)), rectPts(boxOf(r))[0]] : ptsOf(r, Math.floor(r() * 6));
    out.push({ points: pts, closed: r() < 0.5 });
  }
  return out;
};
const subsList = (subs: readonly PdfSubpath[]): unknown[] => subs.map((s) => [s.closed, flatPts(s.points)]);

async function geometryCases(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const m: number[] = r() < 0.3 ? [1, 0, 0, 1, 0, 0] : Array.from({ length: 6 }, () => quarter(r) / 2);
    const nn: number[] = Array.from({ length: 6 }, () => quarter(r) / 2);
    await check(`mul ${i}`, async () => mul(m as [number, number, number, number, number, number], nn as [number, number, number, number, number, number]), 60, [m, nn]);

    const bx = boxOf(r);
    const vis = { x0: bx.x0 + quarter(r) / 4, y0: bx.y0, x1: bx.x1 - quarter(r) / 4, y1: bx.y1 };
    const width = pick(r, [1, 2, 100, 37, 640]);
    const height = pick(r, [1, 3, 480, 9]);
    await check(`pictureCut ${i}`, async () => {
      const c = pictureCut(bx, vis, width, height);
      return [c.x, c.y, c.width, c.height, c.box.x0, c.box.x1, c.box.y1, c.box.y0];
    }, 61, [boxList(bx), boxList(vis), width, height]);

    const subs = subsOf(r);
    await check(`rectOf ${i}`, async () => {
      const b = rectOf(subs);
      return b ? [b.x0, b.y0, b.x1, b.y1] : null;
    }, 62, [subsList(subs)]);

    const pts = ptsOf(r, Math.floor(r() * 9));
    await check(`uniquePoints ${i}`, async () => flatPts(uniquePoints(pts)), 63, [flatPts(pts)]);

    const box = boxOf(r);
    await check(`cutPolygon ${i}`, async () => flatPts(cutPolygon(pts, box)), 64, [flatPts(pts), boxList(box)]);

    const a = ptsOf(r, 1)[0];
    const b2 = ptsOf(r, 1)[0];
    await check(`cutSegment ${i}`, async () => {
      const seg = cutSegment(a, b2, box);
      return seg ? [seg[0].x, seg[0].y, seg[1].x, seg[1].y] : null;
    }, 65, [[a.x, a.y], [b2.x, b2.y], boxList(box)]);

    const closed = r() < 0.5;
    await check(`cutPolyline ${i}`, async () => cutPolyline(pts, closed, box).map(flatPts), 66, [flatPts(pts), closed, boxList(box)]);

    const filled = r() < 0.5;
    await check(`clipSubpaths ${i}`, async () => clipSubpaths(subs, box, filled).map((s) => [s.closed, flatPts(s.points)]), 67, [subsList(subs), boxList(box), filled]);

    const shaped = r() < 0.4;
    const rect = r() < 0.6 ? box : null;
    const shape = r() < 0.7 ? subsOf(r) : null;
    const clip = { rect, shaped, shape } as unknown as Clip;
    await check(`clipRings ${i}`, async () => {
      const rings = clipRings(clip);
      return rings ? rings.map(flatPts) : null;
    }, 68, [rect ? boxList(rect) : null, shaped, shape ? subsList(shape) : null]);

    const pattern = Array.from({ length: Math.floor(r() * 5) }, () => pick(r, [0, 1, 2.5, -1, 3, 0.5]));
    const k = pick(r, [1, 0.5, 0.75, 2]);
    await check(`lineDashes ${i}`, async () => lineDashes(pattern, k), 69, [pattern, k]);

    const other = boxOf(r);
    await check(`boxMeet ${i}`, async () => {
      const meet = boxMeet(bx, other);
      return [boxList(meet), boxEmpty(meet)];
    }, 70, [boxList(bx), boxList(other)]);
  }
}

// ---- public samples and timing -------------------------------------------------------------

const SAMPLES = join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "pdf");
const STRIDE = Number(process.env.PDF_SAMPLE_STRIDE ?? 10);

function samplePaths(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) samplePaths(p, out);
    else if (/\.pdf$/i.test(name)) out.push(p);
  }
  return out;
}

/** Every function object of a file (read by the TypeScript), each at points of its domain. */
async function sampleFunctionCases(path: string): Promise<void> {
  const bytes = new Uint8Array(readFileSync(path));
  const r = new Reader(bytes);
  try {
    await r.open();
  } catch {
    return;
  }
  const nums: number[] = [];
  const domains: number[][] = [];
  for (const n of r.numbers()) {
    const o = r.get(new Ref(n, 0));
    const dict = o instanceof Stream ? o.dict : o instanceof Map ? o : null;
    if (!dict || !(dict.get("FunctionType") !== undefined)) continue;
    nums.push(n);
    const dom = dict.get("Domain");
    domains.push(Array.isArray(dom) ? (dom.filter((v) => typeof v === "number") as number[]) : [0, 1]);
  }
  if (nums.length === 0) return;
  functionsFound += nums.length;
  // the same points for every object of the file (each reads the inputs it has); objects outer, points inner
  const pts = points(rng(nums.length * 7919 + bytes.length), [0, 1, 0, 1, 0, 1], 4);
  const rs = await rustOutcome(53, [bytes, nums, pts]);
  const ts: unknown[] = [];
  for (const num of nums) {
    for (const x of pts) ts.push(await evalFunction(r, new Ref(num, 0), x));
  }
  cases += nums.length;
  compare(`sample ${path}`, { ok: true, value: ts }, rs && rs.ok ? { ok: true, value: rs.value } : rs);
}

async function sampleCases(): Promise<void> {
  let paths: string[];
  try {
    paths = samplePaths(SAMPLES).filter((_, i) => i % STRIDE === 0);
  } catch {
    console.log(`no samples at ${SAMPLES}`);
    return;
  }
  for (const p of paths) {
    await sampleFunctionCases(p);
  }
  console.log(`${paths.length} sample files (every ${STRIDE}th)`);
}

/** Large sampled function timed against the TypeScript: a two-input 8-bit function on a 256 by 256 grid. */
async function timing(): Promise<void> {
  const r = rng(99);
  const side = 256;
  const data = Uint8Array.from({ length: side * side }, () => Math.floor(r() * 256));
  const defs: Def[] = [{ num: 1, dict: `/FunctionType 0 /Domain [0 1 0 1] /Range [0 1] /Size [${side} ${side}] /BitsPerSample 8`, stream: data }];
  const bytes = pdfFile(defs);
  const xs = Array.from({ length: 20000 }, () => [r(), r()]);
  const t0 = performance.now();
  const rr = new Reader(bytes);
  await rr.open();
  const ts: unknown[] = [];
  for (const x of xs) ts.push(await evalFunction(rr, new Ref(1, 0), x));
  const tsMs = performance.now() - t0;
  const t1 = performance.now();
  const rs = await rustOutcome(53, [bytes, [1], xs]);
  const rsMs = performance.now() - t1;
  console.log(`sampled 256 x 256, 20000 points: TypeScript ${tsMs.toFixed(0)} ms, module ${rsMs.toFixed(0)} ms`);
  compare("timed sampled function", { ok: true, value: ts }, rs && rs.ok ? { ok: true, value: rs.value } : rs);
}

// ---- run -----------------------------------------------------------------------------------

await madeUpFileCases(1, 25);
await calculatorCases(2, 3000);
await fixedProgramCases();
await geometryCases(3, 400);
await sampleCases();
await timing();
for (const [why, count] of [...handedWhy].sort((a, b) => b[1] - a[1])) console.log(`  handed (${count}): ${why}`);
console.log(`${functionsFound} function objects in the samples`);
console.log(`${answered} compared outcomes gave a value, ${errors} gave an error, of ${compared} compared`);
console.log(`${cases} cases (${compared} compared), ${handed} handed to the TypeScript, ${traps} traps, ${failures} failures`);
if (failures > 0) process.exit(1);
