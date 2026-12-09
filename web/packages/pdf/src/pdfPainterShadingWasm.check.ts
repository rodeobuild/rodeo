// Checks the Painter's shadings and patterns in Rust (rust/src/painter_shading.rs, probes 130 to 134 of
// painter_shading_probes.rs) against read.ts's class Painter, to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfPainterShadingWasm.check.ts
// Made-up input: files of shadings of types 1 to 7 (function-based, axial and radial with Extend on and off, concentric
// and moving circles, mesh streams of every type with random data and with and without a function), each colour space,
// function kinds that give the colour space's components, too few, or none; tiling patterns (with and without
// resources) and shading patterns; each probed with made-up regions and matrices, cut short and changed. Every shading
// and pattern of every PDF_SAMPLE_STRIDE-th public sample is probed too, and the largest sample's shadings are timed.
// The tiling pattern's cell runs through a stand-in draw on both sides (it records one filled path). A trap or a
// difference is a failure. Set PDF_SHADING_SEEDS to change the number of made-up files.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { colorSpaceOf, Name, Painter, Ref, Reader, Stream, type ColorSpace, type Dict, type Obj, type PdfColor, type PdfGradient, type PdfPath } from "./read.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

type M6 = [number, number, number, number, number, number];
type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

/** The methods this check reaches (private in read.ts). */
interface Priv {
  shadingColour(sh: Obj, res: Dict | null): Promise<PdfColor | null>;
  patternColour(pat: Obj, res: Dict | null, depth: number): Promise<PdfColor | null>;
  shadingPatternFor(space: ColorSpace, ops: unknown[], res: Dict | null, base: M6): Promise<{ shading: Obj; ctm: M6 } | null>;
  patternFor(space: ColorSpace, ops: unknown[], res: Dict | null, depth: number): Promise<PdfColor | null>;
  shadingGradient(dict: Dict, type: number, cs: ColorSpace, fo: Obj, ctm: M6, region: readonly (readonly Pt[])[]): Promise<{ gradient: PdfGradient; mid: PdfColor } | null>;
  shadingPaths(shObj: Obj, res: Dict | null, ctm: M6, rings: readonly (readonly Pt[])[]): Promise<PdfPath[] | null>;
  meshPieces(shObj: Obj, type: number, cs: ColorSpace, dict: Dict): Promise<{ pts: Pt[]; rgb: [number, number, number] }[] | null>;
  marks: { hidden: boolean; name?: string }[];
  gradientsFilled: number;
  bandedGradients: number;
}
const priv = (p: Painter): Priv => p as unknown as Priv;

let cases = 0;
let compared = 0;
let failures = 0;
let handed = 0;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function tsOutcome(f: () => unknown): Promise<Outcome> {
  try {
    return { ok: true, value: await f() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** The module's outcome, or null when it handed the input to the TypeScript (counted). */
async function rustOutcome(op: number, input: unknown): Promise<Outcome | null> {
  try {
    return { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      failures++;
      console.log(`FAIL trap in op ${op}: ${(e as Error).message}`);
      while (!wasm.inUse()) await sleep(2);
      return { ok: false, error: "trap" };
    }
    return { ok: false, error: (e as Error).message };
  }
}

/** What the TypeScript gave, by kind, so the run shows what was covered (not only that the two agree). */
const covered = new Map<string, number>();
function tally(kind: string): void {
  covered.set(kind, (covered.get(kind) ?? 0) + 1);
}

/** Counts what a TypeScript outcome holds for its operation. */
function coverage(op: number, value: unknown): void {
  const v = value as Record<string, unknown> | null;
  if (v === null || v === undefined) return tally(`op ${op} null`);
  if (op === 130) {
    if (v.shading) tally("130 shading colour");
    if (v.pattern) tally("130 pattern colour");
  } else if (op === 131) {
    if (v.shadingPattern) tally("131 shading pattern");
    if (v.patternFor) tally("131 pattern colour");
  } else if (op === 132) {
    tally("132 gradient");
  } else if (op === 133) {
    const paths = v.paths as PdfPathOut[] | null;
    if (paths === null) return tally("133 null");
    if (paths.length > 0) tally("133 paths");
    if (paths.some((x) => x.gradient !== null)) tally("133 gradient fill");
    if (v.bandedGradients as number > 0) tally("133 banded");
    if (paths.some((x) => x.layer !== null)) tally("133 layer");
  } else if (op === 134) {
    if ((v as unknown as unknown[]).length > 0) tally("134 mesh pieces");
  }
}
type PdfPathOut = { gradient: unknown; layer: unknown };

async function check(what: string, ts: () => unknown, op: number, input: unknown): Promise<void> {
  cases++;
  const t = await tsOutcome(ts);
  if (t.ok) coverage(op, t.value);
  const r = await rustOutcome(op, input);
  if (r === null) return;
  compared++;
  let diff: string | null = null;
  if (t.ok !== r.ok) diff = `${t.ok ? "value" : `error ${t.error}`} is not ${r.ok ? "value" : `error ${r.error}`}`;
  else if (t.ok && r.ok) diff = differ(t.value, r.value);
  else if (!t.ok && !r.ok && t.error !== r.error) diff = `error ${t.error} is not ${r.error}`;
  if (diff) {
    failures++;
    if (failures <= 40) console.log(`FAIL ${what}: ${diff}`);
  }
}

// ---- the stand-in for a tiling pattern's cell (the same on both sides) ---------------------------

const standIn = async function (this: Painter, data: Uint8Array, res: Dict | null, _gs: unknown, depth: number): Promise<void> {
  const w = data.length;
  const fill = { r: (data.length % 256) / 255, g: depth / 16, b: res ? 1 : 0 };
  this.paths.push({ subpaths: [{ points: [{ x: 0, y: 0 }, { x: w, y: 2 }, { x: w, y: 3 }], closed: true }], stroke: null, fill, width: 0, dashes: [], cap: 0, join: 0, miter: 10 });
};
(Painter.prototype as unknown as { draw: unknown }).draw = standIn;

// ---- output shapes (the same keys, in the same order, as the module's) ------------------------------

const colOut = (c: PdfColor | null | undefined): { r: number; g: number; b: number } | null => (c ? { r: c.r, g: c.g, b: c.b } : null);
const ptOut = (p: Pt): { x: number; y: number } => ({ x: p.x, y: p.y });
const gradOut = (g: PdfGradient) => ({ shape: g.shape, origin: ptOut(g.origin), u: ptOut(g.u), v: ptOut(g.v), stops: g.stops.map((s) => [s.at, colOut(s.color)]) });
const pathOut = (p: PdfPath) => ({
  subpaths: p.subpaths.map((s) => ({ points: s.points.map(ptOut), closed: s.closed })),
  stroke: colOut(p.stroke),
  fill: colOut(p.fill),
  width: p.width,
  dashes: p.dashes,
  cap: p.cap,
  join: p.join,
  miter: p.miter,
  layer: p.layer ?? null,
  gradient: p.gradient ? gradOut(p.gradient) : null,
});

// ---- made-up files -------------------------------------------------------------------------------

const text = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

/** A PDF file holding the given objects: each a dictionary or a raw object body (a stream's body carries its own data). */
function pdfFile(defs: { num: number; body: string }[]): Uint8Array {
  const parts: Uint8Array[] = [text("%PDF-1.4\n")];
  for (const d of defs) parts.push(text(`${d.num} 0 obj\n${d.body}\nendobj\n`));
  parts.push(text(`trailer\n<< /Size ${defs.length + 1} >>\n%%EOF\n`));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const between = (r: () => number, lo: number, hi: number): number => Math.round((lo + (hi - lo) * r()) * 8) / 8;
const numList = (xs: number[]): string => xs.join(" ");

/** The colour spaces made-up shadings name, with their component counts. */
const SPACES: [string, number][] = [
  ["/DeviceGray", 1],
  ["/DeviceRGB", 3],
  ["/DeviceCMYK", 4],
  ["/DeviceRGB", 3],
  ["/Pattern", 0],
];

/** A function object (the number `num`): exponential, PostScript, or missing, with `n` outputs (or a count it may not match). */
function functionDef(r: () => number, num: number, n: number): { num: number; body: string } {
  const kind = pick(r, ["exp", "exp", "exp", "ps", "ps", "none"]);
  if (kind === "exp") {
    const c0 = Array.from({ length: n }, () => between(r, 0, 1));
    const c1 = Array.from({ length: n }, () => between(r, 0, 1));
    return { num, body: `<< /FunctionType 2 /Domain [0 1] /C0 [${numList(c0)}] /C1 [${numList(c1)}] /N ${pick(r, [1, 1, 2])} >>` };
  }
  if (kind === "ps") {
    const prog = n === 0 ? "{ }" : `{ ${"dup ".repeat(Math.max(0, n - 1))}}`;
    const range = Array.from({ length: Math.max(1, n) }, () => "0 1").join(" ");
    return { num, body: `<< /FunctionType 4 /Domain [0 1] /Range [${range}] /Length ${prog.length} >>\nstream\n${prog}\nendstream` };
  }
  return { num, body: "<< >>" };
}

interface Made {
  file: Uint8Array;
  shadingType: number;
  space: number;
}

/** A made-up file: function 1, the shading as 2 (a stream for types 4 to 7), a second function 3, a tiling pattern 5, a shading pattern 6 and resources 40. */
function shadingFile(seed: number): Made {
  const r = rng(seed * 7919 + 13);
  const [csName, csN] = pick(r, SPACES);
  // most functions give the colour space's components; some give other counts (read as far as they go, or not at all)
  const fnN = r() < 0.85 ? csN : pick(r, [1, 2, 3, 4]);
  const shadingType = 1 + Math.floor(r() * 7);
  // both Extends on most of the time, so a similarity transform and a region near the origin make a gradient fit
  const extend = (): string => `/Extend [${r() < 0.85 ? "true" : "false"} ${r() < 0.85 ? "true" : "false"}]`;
  const bbox = r() < 0.2 ? ` /BBox [${numList([-20, -20, 150, 180].map((v) => between(r, v - 10, v + 10)))}]` : "";
  const fnRef = r() < 0.9 ? "1 0 R" : "99 0 R";
  const defs: { num: number; body: string }[] = [];
  const concentric = r() < 0.6;
  const x0 = between(r, -40, 200);
  const y0 = between(r, -40, 200);
  const x1 = concentric ? x0 : between(r, -40, 200);
  const y1 = concentric ? y0 : between(r, -40, 200);
  let shading: { num: number; body: string };
  if (shadingType === 1) {
    const dom = r() < 0.5 ? [0, 1, 0, 1] : [between(r, -60, 0), between(r, 0, 80), between(r, -60, 0), between(r, 0, 80)];
    const mx = r() < 0.5 ? ` /Matrix [${numList(Array.from({ length: 6 }, (_, i) => (i === 0 || i === 3 ? between(r, 0.2, 2) : between(r, -1, 1))))}]` : "";
    shading = { num: 2, body: `<< /ShadingType 1 /ColorSpace ${csName} /Domain [${numList(dom)}]${mx} /Function ${fnRef}${bbox} >>` };
  } else if (shadingType === 2) {
    const ext = r() < 0.9 ? ` ${extend()}` : "";
    // an axial shading's end is never its start (concentric circles are the radial type's)
    const ax1 = between(r, -40, 200);
    const ay1 = between(r, -40, 200);
    shading = { num: 2, body: `<< /ShadingType 2 /ColorSpace ${csName} /Coords [${numList([x0, y0, ax1, ay1])}] /Domain [${pick(r, ["0 1", "0 1", "1 0", "-1 2"])}] /Function ${fnRef}${ext}${bbox} >>` };
  } else if (shadingType === 3) {
    const r0 = pick(r, [0, 0, 5, 40]);
    const r1 = concentric ? pick(r, [60, 30, 0, -20]) : pick(r, [80, 10, 150]);
    const ext = r() < 0.9 ? ` ${extend()}` : "";
    shading = { num: 2, body: `<< /ShadingType 3 /ColorSpace ${csName} /Coords [${numList([x0, y0, r0, x1, y1, r1])}] /Domain [0 1] /Function ${fnRef}${ext}${bbox} >>` };
  } else {
    // a mesh: random data of its layout, with a function sometimes (then each vertex carries one parameter)
    const hasFn = r() < 0.4;
    const bc = pick(r, [8, 16, 32]);
    const bcomp = pick(r, [8, 8, 16]);
    const bf = pick(r, [2, 4, 8]);
    const comps = hasFn ? 1 : csN;
    const decode = [0, 200, 0, 200, ...Array.from({ length: comps }, () => [0, 1]).flat()];
    const extra = shadingType === 5 ? ` /VerticesPerRow ${2 + Math.floor(r() * 4)}` : "";
    const len = 60 + Math.floor(r() * 500);
    const data = Array.from({ length: len }, () => Math.floor(r() * 256));
    // flags in a small range, so triangles and patches of both kinds come up
    if (bf === 8) for (let i = 0; i < data.length; i += 1 + Math.floor(r() * 40)) data[i] = Math.floor(r() * 4);
    const dict = `<< /ShadingType ${shadingType} /ColorSpace ${csName} /BitsPerCoordinate ${bc} /BitsPerComponent ${bcomp} /BitsPerFlag ${bf} /Decode [${numList(decode)}]${extra}${hasFn ? ` /Function ${fnRef}` : ""} /Length ${len} >>`;
    shading = { num: 2, body: `${dict}\nstream\n${String.fromCharCode(...data)}\nendstream` };
  }
  const fn = functionDef(r, 1, fnN);
  const fn3 = functionDef(r, 3, csN);
  defs.push(shading, fn, fn3);
  // a tiling pattern with its cell's content, and a shading pattern over the shading
  const cell = `0 0 ${pick(r, ["1 0 0", "0 1 0", "0 0 1"])} rg 0 0 ${between(r, 1, 9)} ${between(r, 1, 9)} re f`;
  const cellRes = r() < 0.5 ? " /Resources 40 0 R" : "";
  defs.push({ num: 5, body: `<< /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10${cellRes} /Length ${cell.length} >>\nstream\n${cell}\nendstream` });
  defs.push({ num: 6, body: `<< /PatternType 2 /Shading 2 0 R /Matrix [${numList([between(r, 0.5, 2), 0, 0, between(r, 0.5, 2), between(r, -20, 20), between(r, -20, 20)])}] >> ` });
  defs.push({ num: 40, body: `<< /Pattern << /P1 5 0 R /P2 6 0 R >> /Shading << /S1 2 0 R >> >>` });
  let file = pdfFile(defs);
  // a third of the files are cut short or have a byte changed
  const variant = r();
  if (variant < 0.15) file = file.slice(0, Math.floor(file.length * (0.2 + 0.7 * r())));
  else if (variant < 0.3) {
    const at = Math.floor(r() * file.length);
    file = Uint8Array.from(file);
    file[at] = (file[at] + 1 + Math.floor(r() * 200)) & 255;
  }
  return { file, shadingType, space: csN };
}

// ---- probes ------------------------------------------------------------------------------------------

const NO = { names: new Map<number, string>(), off: new Set<number>() };

async function resOf(rd: Reader, n: number | null): Promise<Dict | null> {
  if (n === null) return null;
  const d = rd.get(new Ref(n, 0));
  return d instanceof Map ? d : null;
}

function dictOf(o: Obj): Dict | null {
  if (o instanceof Stream) return o.dict;
  return o instanceof Map ? o : null;
}

/** read.ts's num(o, dflt): a finite number or 0. */
const numOf = (o: Obj | undefined): number => (typeof o === "number" && Number.isFinite(o) ? o : 0);

function randomRings(r: () => number): number[][][] {
  const rings: number[][][] = [];
  const n = 1 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const cx = between(r, -40, 240);
    const cy = between(r, -40, 240);
    const size = between(r, 40, 300);
    if (r() < 0.5) rings.push([[cx, cy], [cx + size, cy], [cx + size, cy + size], [cx, cy + size]]);
    else rings.push(Array.from({ length: 3 + Math.floor(r() * 2) }, (_, k) => [cx + size * Math.cos(k * 1.9), cy + size * Math.sin(k * 1.9)]));
  }
  return rings;
}

const ringsPts = (rings: number[][][]): Pt[][] => rings.map((q) => q.map(([x, y]) => ({ x, y })));

/** A similarity: a rotation and a scale, sometimes mirrored (a gradient fits only under one). */
function similarCtm(r: () => number): M6 {
  const a = between(r, 0.2, 2) * (r() < 0.2 ? -1 : 1);
  const th = between(r, 0, 6.28);
  const cs = Math.cos(th) * a;
  const sn = Math.sin(th) * a;
  return [cs, sn, -sn, cs, between(r, -60, 60), between(r, -60, 60)];
}

function randomCtm(r: () => number): M6 {
  const kind = r();
  if (kind < 0.25) return [1, 0, 0, 1, 0, 0];
  if (kind < 0.7) return similarCtm(r);
  return [between(r, -2, 2), between(r, -1, 1), between(r, -1, 1), between(r, -2, 2), between(r, -60, 60), between(r, -60, 60)];
}

/** Probe 130: a shading's colour and a pattern's colour of object `n`. */
async function probe130(what: string, bytes: Uint8Array, n: number, res: number | null): Promise<void> {
  await check(`${what} shadingColour/patternColour`, async () => {
    const rd = new Reader(bytes);
    await rd.open();
    const p = new Painter(rd, NO, true);
    const r0 = await resOf(rd, res);
    const shading = await priv(p).shadingColour(new Ref(n, 0), r0);
    const pattern = await priv(p).patternColour(new Ref(n, 0), r0, 0);
    return { shading: colOut(shading), pattern: colOut(pattern) };
  }, 130, [bytes, n, res]);
}

/** The probes of one made-up or sample file's object `n` (a shading or a pattern). */
async function probeObject(what: string, bytes: Uint8Array, n: number, res: number | null, ctm: M6, rings: number[][][], asGradients: boolean, layer: string | null): Promise<void> {
  const open = async (): Promise<Reader> => {
    const rd = new Reader(bytes);
    await rd.open();
    return rd;
  };
  await probe130(`${what}`, bytes, n, res);
  await check(`${what} shadingPatternFor/patternFor`, async () => {
    const rd = await open();
    const p = new Painter(rd, NO, true);
    const r0 = await resOf(rd, res);
    const space = await colorSpaceOf(rd, new Name("Pattern"), null);
    const name = layer;
    const sp = await priv(p).shadingPatternFor(space, name === null ? [] : [new Name(name)], r0, ctm);
    const pf = await priv(p).patternFor(space, name === null ? [] : [new Name(name)], r0, 0);
    return {
      shadingPattern: sp === null ? null : { shading: sp.shading instanceof Ref ? sp.shading.num : "inline", ctm: sp.ctm },
      patternFor: colOut(pf),
    };
  }, 131, [bytes, res, layer, ctm, true, 0]);
  await check(`${what} shadingGradient`, async () => {
    const rd = await open();
    const p = new Painter(rd, NO, true);
    const sh = rd.get(new Ref(n, 0));
    const dict = dictOf(sh);
    if (dict === null) return null;
    const cs = await colorSpaceOf(rd, dict.get("ColorSpace") ?? null, null);
    const fo = rd.get(dict.get("Function"));
    const g = await priv(p).shadingGradient(dict, numOf(rd.get(dict.get("ShadingType"))), cs, fo, ctm, ringsPts(rings));
    return g === null ? null : { gradient: gradOut(g.gradient), mid: colOut(g.mid) };
  }, 132, [bytes, n, ctm, rings]);
  await check(`${what} shadingPaths`, async () => {
    const rd = await open();
    const p = new Painter(rd, NO, asGradients);
    if (layer !== null) priv(p).marks.push({ hidden: false, name: layer });
    const paths = await priv(p).shadingPaths(new Ref(n, 0), await resOf(rd, res), ctm, ringsPts(rings));
    return { paths: paths === null ? null : paths.map(pathOut), gradientsFilled: priv(p).gradientsFilled, bandedGradients: priv(p).bandedGradients };
  }, 133, [bytes, n, res, ctm, rings, asGradients, layer]);
  await check(`${what} meshPieces`, async () => {
    const rd = await open();
    const p = new Painter(rd, NO, true);
    const r0 = await resOf(rd, res);
    const dict = dictOf(rd.get(new Ref(n, 0)));
    if (dict === null) return null;
    const cs = await colorSpaceOf(rd, dict.get("ColorSpace") ?? null, r0);
    const pieces = await priv(p).meshPieces(new Ref(n, 0), numOf(rd.get(dict.get("ShadingType"))), cs, dict);
    return pieces === null ? null : pieces.map((m) => ({ pts: m.pts.map(ptOut), rgb: [m.rgb[0], m.rgb[1], m.rgb[2]] }));
  }, 134, [bytes, n, res]);
}

// ---- the made-up cases -----------------------------------------------------------------------------

const SEEDS = Number(process.env.PDF_SHADING_SEEDS ?? 900);
for (let seed = 1; seed <= SEEDS; seed++) {
  const made = shadingFile(seed);
  const r = rng(seed * 104729 + 7);
  const res = r() < 0.6 ? 40 : null;
  for (let k = 0; k < 2; k++) {
    const ctm = r() < 0.6 ? similarCtm(r) : randomCtm(r);
    const rings = randomRings(r);
    const asGradients = r() < 0.8;
    const layer = r() < 0.25 ? pick(r, ["A", "Café", ""]) : null;
    await probeObject(`seed ${seed}.${k} shading`, made.file, 2, res, ctm, rings, asGradients, layer);
  }
  // patterns: the tiling cell and the shading pattern, with their names
  const ctm = randomCtm(r);
  await probe130(`seed ${seed} tiling`, made.file, 5, res);
  await probe130(`seed ${seed} shading pattern`, made.file, 6, res);
  for (const name of ["P1", "P2", "S1", null]) {
    for (const isPattern of [true, false]) {
      const depth = r() < 0.2 ? 13 : 0;
      await check(`seed ${seed} named ${name} pattern ${isPattern}`, async () => {
        const rd = new Reader(made.file);
        await rd.open();
        const p = new Painter(rd, NO, true);
        const r0 = await resOf(rd, res);
        const space = await colorSpaceOf(rd, new Name(isPattern ? "Pattern" : "DeviceRGB"), null);
        const ops = name === null ? [] : [new Name(name)];
        const sp = await priv(p).shadingPatternFor(space, ops, r0, ctm);
        const pf = await priv(p).patternFor(space, ops, r0, depth);
        return { shadingPattern: sp === null ? null : { shading: sp.shading instanceof Ref ? sp.shading.num : "inline", ctm: sp.ctm }, patternFor: colOut(pf) };
      }, 131, [made.file, res, name, ctm, isPattern, depth]);
    }
  }
}

// ---- the public samples: every shading and pattern of every PDF_SAMPLE_STRIDE-th file ---------------

const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/pdf");
const STRIDE = Math.max(1, Number(process.env.PDF_SAMPLE_STRIDE ?? 10));
const pageRect = [[[0, 0], [612, 0], [612, 792], [0, 792]]];
let sampleFiles: string[] = [];
try {
  sampleFiles = readdirSync(SAMPLES, { recursive: true }).map(String).filter((f) => f.toLowerCase().endsWith(".pdf")).sort();
} catch {
  console.log(`no samples at ${SAMPLES}`);
}
let sampled = 0;
let largest: { path: string; bytes: Uint8Array; shadings: number[] } | null = null;
for (let i = 0; i < sampleFiles.length; i += STRIDE) {
  const path = join(SAMPLES, sampleFiles[i]);
  const bytes = new Uint8Array(readFileSync(path));
  let numbers: number[] = [];
  const shadings: number[] = [];
  const patterns: number[] = [];
  try {
    const rd = new Reader(bytes);
    await rd.open();
    numbers = rd.numbers();
    for (const n of numbers) {
      let o: Obj;
      try {
        o = rd.get(new Ref(n, 0));
      } catch {
        continue;
      }
      const d = dictOf(o);
      if (d === null) continue;
      if (d.has("ShadingType")) shadings.push(n);
      else if (d.has("PatternType")) patterns.push(n);
    }
  } catch {
    continue;
  }
  sampled++;
  for (const n of shadings) {
    await probeObject(`${sampleFiles[i]} shading ${n}`, bytes, n, null, [1, 0, 0, 1, 0, 0], pageRect, true, null);
  }
  for (const n of patterns) await probe130(sampleFiles[i], bytes, n, null);
  if (shadings.length > 0 && (largest === null || bytes.length > largest.bytes.length)) largest = { path: sampleFiles[i], bytes, shadings };
}

// ---- timing: the largest sample's shadings, the module against the TypeScript ----------------------

if (largest !== null) {
  const { bytes, shadings } = largest;
  const t0 = performance.now();
  for (const n of shadings) {
    const rd = new Reader(bytes);
    await rd.open();
    const p = new Painter(rd, NO, true);
    await priv(p).shadingPaths(new Ref(n, 0), null, [1, 0, 0, 1, 0, 0], pageRect.map((q) => q.map(([x, y]) => ({ x, y }))));
  }
  const tsMs = performance.now() - t0;
  const t1 = performance.now();
  for (const n of shadings) wasm.strict(133, [bytes, n, null, [1, 0, 0, 1, 0, 0], pageRect, true, null]);
  const rsMs = performance.now() - t1;
  // the fixed cost of a call: opening the file (both sides), and the file's bytes crossing into the module
  const t2 = performance.now();
  for (const _n of shadings) {
    const rd = new Reader(bytes);
    await rd.open();
  }
  const openTs = performance.now() - t2;
  const t3 = performance.now();
  for (const _n of shadings) wasm.strict(133, [bytes, 0, null, [1, 0, 0, 1, 0, 0], pageRect, true, null]);
  const openRs = performance.now() - t3;
  console.log(`fixed cost over those ${shadings.length} calls: TypeScript open ${openTs.toFixed(0)} ms, module call with no shading ${openRs.toFixed(0)} ms`);
  console.log(`timing ${largest.path} (${shadings.length} shadings, ${bytes.length} bytes): TypeScript ${tsMs.toFixed(0)} ms, module ${rsMs.toFixed(0)} ms (both include opening the file)`);
  console.log(`the shadings alone: TypeScript ${(tsMs - openTs).toFixed(0)} ms, module ${(rsMs - openRs).toFixed(0)} ms`);
}

console.log(`sampled ${sampled} of ${sampleFiles.length} public files (stride ${STRIDE})`);
console.log(`${cases} cases, ${compared} compared, ${handed} handed to the TypeScript, ${failures} failures`);
console.log(`covered: ${[...covered].map(([k, n]) => `${k} ${n}`).join("; ")}`);
if (failures > 0) process.exitCode = 1;
else console.log("ok");
