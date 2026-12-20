// Checks the Painter's Type 3 glyph runs, annotations and field text in Rust (rust/src/painter_annotations.rs, probes
// 135 to 137 of painter_annotations_probes.rs) against read.ts's class Painter, to the bit. Run from web/:
//   PDF_SAMPLE_STRIDE=10 npx tsx packages/pdf/src/pdfPainterAnnotationsWasm.check.ts
// Both sides run the same draw stand-in (a subclass of Painter whose draw is replaced): it records each call (its bytes,
// its resources' keys, its state's ctm, base, uncoloured and fill, and its depth), then acts on the content's first byte
// ('P' a path, 'M' the soft mask flag, 'S' and 'T' a thing skipped, 'X' a failure, 'R<digit>' a nested glyph run of
// that font). Made-up input: Type 3 fonts (two a file, glyph procedures that paint, mask, skip, fail, nest and recurse,
// with and without resources and with encodings that miss a procedure), past the glyph cap, under every depth and with
// fonts already running; annotations of every kind (text fields with every default appearance and value, inherited
// fields, appearances with and without a /Matrix, /AS states, hidden, no-view and pop-up notes, links, rectangles
// reversed or flat, boxes that are flat) with and without NeedAppearances and /DR; field text on its own. Each is
// cut short and changed where the file is made. Public samples: every Type 3 font and every annotation of every
// PDF_SAMPLE_STRIDE-th file under ~/Desktop/openvwx-scratch/version-samples/pdf (recursively).
// A trap or a difference is a failure. Error wording must match exactly.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { Name, Painter, Ref, Reader } from "./read.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
let cases = 0;
let compared = 0;
let failures = 0;
let handed = 0;
const handedOps: Record<number, number> = {};
const tally: Record<string, number> = {};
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
      handedOps[op] = (handedOps[op] ?? 0) + 1;
      if (handedOps[op]! <= 2) console.log(`  handed op ${op}: ${(e as Error).message}`);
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

async function check(what: string, ts: () => unknown, op: number, input: unknown): Promise<void> {
  cases++;
  const t = await tsOutcome(ts);
  const r = await rustOutcome(op, input);
  if (r === null) {
    if (process.env.SHOW_HANDED) console.log(`  handed: ${what}`);
    return;
  }
  compared++;
  tally[what.split(" ")[0]!] = (tally[what.split(" ")[0]!] ?? 0) + 1;
  // what the cases reach, so a passing run is known to have covered the branches
  const seen = JSON.stringify(t.ok ? t.value : t.error);
  for (const k of ["past the page's cap", "stopped", "under a soft mask", "nesting limit", "unreadable", "no glyph procedure", "stand-in refused", "stand-in: no font", "annotations with no appearance", "stand-in type 3", "\"stand-in\""]) {
    if (seen.includes(k)) tally[`reaches ${k}`] = (tally[`reaches ${k}`] ?? 0) + 1;
  }
  if (t.ok && (t.value as any)?.fields?.some((f: any) => f.drawn)) tally["reaches drawn text field"] = (tally["reaches drawn text field"] ?? 0) + 1;
  if (t.ok && (t.value as any)?.drawn?.some((d: any) => d.bytes[0] === 0x4d)) tally["reaches a glyph that masks"] = (tally["reaches a glyph that masks"] ?? 0) + 1;
  let diff: string | null = null;
  if (t.ok !== r.ok) diff = `${t.ok ? "value" : `error ${t.error}`} is not ${r.ok ? "value" : `error ${r.error}`}`;
  else if (t.ok && r.ok) diff = differ(t.value, r.value);
  else if (!t.ok && !r.ok && t.error !== r.error) diff = `error ${t.error} is not ${r.error}`;
  if (diff) {
    failures++;
    if (failures <= 40) console.log(`FAIL ${what}: ${diff}`);
  }
}

// ---- the draw stand-in, the same on both sides --------------------------------------------------

/** The Painter with the stand-in draw: what it was asked to draw, and the fonts a nested glyph run may paint. */
class Probe extends Painter {
  drawn: unknown[] = [];
  /** the Type 3 fonts a nested glyph run of the stand-in may paint (the Painter's own fonts cache is not this) */
  glyphFonts: unknown[] = [];
  override async draw(data: Uint8Array, res: Map<string, unknown> | null, gs: any, depth: number): Promise<void> {
    await standIn(this, data, res, gs, depth);
  }
}

async function standIn(p: Probe, data: Uint8Array, res: Map<string, unknown> | null, gs: any, depth: number): Promise<void> {
  p.drawn.push({
    bytes: data,
    res: res === null ? null : [...res.keys()],
    ctm: gs.ctm,
    base: gs.base,
    // read.ts's startState leaves uncoloured out (undefined), which is no: the module's false
    uncoloured: !!gs.uncoloured,
    fill: gs.fill ? { r: gs.fill.r, g: gs.fill.g, b: gs.fill.b } : null,
    depth,
  });
  const first = data[0];
  if (first === 0x50) {
    p.paths.push({ subpaths: [], stroke: null, fill: null, width: 0 } as never);
  } else if (first === 0x4d) {
    (p as any).t3.masked = true;
  } else if (first === 0x53) {
    p.skip("stand-in", 1);
  } else if (first === 0x54) {
    (p as any).skipType3("stand-in type 3");
  } else if (first === 0x58) {
    throw new Error("stand-in refused");
  } else if (first === 0x52) {
    const d = data[1];
    if (d === undefined || d < 0x30 || d > 0x39) return;
    const font = p.glyphFonts[d - 0x30];
    if (font === undefined) throw new Error("stand-in: no font");
    await (p as any).paintType3([{ font, code: 0, ctm: gs.ctm }], gs, res, depth);
  }
}

/** The result both sides give: the Type 3 counters, the page's skipped record and what the stand-in drew. */
function paintResult(p: Probe, ran: number): unknown {
  const t3 = (p as any).t3;
  return {
    ran,
    type3Glyphs: p.type3Glyphs,
    type3Skipped: Object.entries(p.type3Skipped),
    skipped: Object.entries(p.skipped),
    paths: p.paths.length,
    pictures: p.pictures.length,
    masked: t3.masked,
    drawn: p.drawn,
  };
}

function annotationResult(p: Probe): unknown {
  const t3 = (p as any).t3;
  return {
    fields: p.fields,
    texts: p.texts.length,
    paths: p.paths.length,
    pictures: p.pictures.length,
    skipped: Object.entries(p.skipped),
    type3Glyphs: p.type3Glyphs,
    type3Skipped: Object.entries(p.type3Skipped),
    masked: t3.masked,
    drawn: p.drawn,
  };
}

// ---- made-up files ------------------------------------------------------------------------------

const bytesOf = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const latin1 = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};

type Obj = { num: number; body: string } | { num: number; dict: string; data: Uint8Array };

/** A PDF file holding the given objects: a body, or a stream's dictionary and its data. */
function pdfFile(defs: Obj[]): Uint8Array {
  const parts: string[] = ["%PDF-1.4\n"];
  for (const d of defs) {
    if ("body" in d) parts.push(`${d.num} 0 obj\n${d.body}\nendobj\n`);
    else parts.push(`${d.num} 0 obj\n${d.dict.replace(/>>$/, `/Length ${d.data.length} >>`)}\nstream\n${latin1(d.data)}\nendstream\nendobj\n`);
  }
  parts.push(`trailer\n<< /Size ${defs.length + 1} >>\n%%EOF\n`);
  return bytesOf(parts.join(""));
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
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

/** A PDF literal string for a JavaScript string of Latin-1 characters. */
const lit = (s: string): string => `(${s.replace(/[()\\]/g, (c) => `\\${c}`)})`;

// ---- Type 3 cases ------------------------------------------------------------------------------

const BODIES = ["P", "M", "S", "T", "X", "R0", "R1", "R2", "PM", "R0S", "", "P", "R9", "SP", "RX", "P R0", "T", "R1P", "R01"];

type T3Case = {
  file: Uint8Array;
  fonts: number[];
  glyphs: { font: number; code: number; ctm: number[] }[];
  state: { ctm: number[]; fill: number[] | null; uncoloured: boolean };
  res: number | null;
  depth: number;
  pre: { glyphs: number; active: number[]; masked: boolean };
  desc: string;
};

/** Two Type 3 fonts, each with four glyph procedures (some missing, some with resources), and a glyph run over them. */
function type3Case(seed: number): T3Case {
  const r = rng(seed * 7919 + 3);
  const defs: Obj[] = [];
  defs.push({ num: 5, body: "<< /Font << /F0 10 0 R >> >>" });
  const fonts = [10, 12];
  const charProcs = [20, 22];
  const procs = [
    [30, 31, 32, 33],
    [40, 41, 42, 43],
  ];
  const names = ["/g0", "/g1", "/g2", "/g3"];
  for (let f = 0; f < 2; f++) {
    const own = r() < 0.6 ? " /Resources 5 0 R" : "";
    const diffs = r() < 0.8 ? names : names.slice(0, 2 + Math.floor(r() * 3));
    defs.push({
      num: fonts[f]!,
      body: `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs ${charProcs[f]} 0 R /Encoding << /Type /Encoding /Differences [0 ${diffs.join(" ")}] >> /FirstChar 0 /LastChar 3 /Widths [1000 1000 1000 1000]${own} >>`,
    });
    const procDict = names
      .map((n, i) => (r() < 0.85 || i < 2 ? `${n} ${procs[f]![i]} 0 R` : ""))
      .filter((x) => x !== "")
      .join(" ");
    defs.push({ num: charProcs[f]!, body: `<< ${procDict} >>` });
    for (let i = 0; i < 4; i++) {
      defs.push({ num: procs[f]![i]!, dict: "<< >>", data: bytesOf(pick(r, BODIES)) });
    }
  }
  const glyphs: T3Case["glyphs"] = [];
  const gcount = 1 + Math.floor(r() * 6);
  for (let i = 0; i < gcount; i++) {
    const k = pick(r, [1, 10, -1, 0.5]);
    const ctm = [0.001 * k, 0, 0, 0.001 * k, pick(r, [0, 5, 20]), pick(r, [0, 7])];
    glyphs.push({ font: Math.floor(r() * 2), code: pick(r, [0, 1, 2, 3, 3, 32, 200]), ctm });
  }
  const pre = {
    glyphs: pick(r, [0, 0, 49999, 50000, 60000]),
    active: r() < 0.25 ? [Math.floor(r() * 2)] : [],
    masked: r() < 0.15,
  };
  const fill = r() < 0.5 ? null : [pick(r, [0, 0.5, 1]), r(), pick(r, [0, 1])];
  const state = { ctm: pick(r, [[1, 0, 0, 1, 0, 0], [2, 0, 0, 2, 10, 10]]), fill, uncoloured: r() < 0.3 };
  const res = r() < 0.5 ? 5 : null;
  const depth = pick(r, [0, 0, 3, 11, 12, 13]);
  return { file: pdfFile(defs), fonts, glyphs, state, res, depth, pre, desc: `seed ${seed} glyphs ${gcount} depth ${depth} pre ${pre.glyphs}` };
}

async function type3Ts(c: T3Case, pdf: Uint8Array): Promise<unknown> {
  const rd = new Reader(pdf);
  await rd.open();
  const p = new Probe(rd, { names: new Map(), off: new Set() }, true);
  const fonts: unknown[] = [];
  for (const n of c.fonts) fonts.push(await (p as any).font(rd.get(new Ref(n, 0))));
  p.glyphFonts = fonts;
  const t3 = (p as any).t3;
  t3.glyphs = c.pre.glyphs;
  t3.masked = c.pre.masked;
  // a font with no Type 3 space is never a glyph's, so it is not kept (the module keeps its address; no glyph matches it)
  for (const i of c.pre.active) if ((fonts[i] as any).type3) t3.active.add((fonts[i] as any).type3.dict);
  const glyphs = c.glyphs.map((g) => ({ font: fonts[g.font], code: g.code, ctm: g.ctm }));
  const gs = {
    ctm: c.state.ctm,
    base: c.state.ctm,
    fill: c.state.fill === null ? null : { r: c.state.fill[0], g: c.state.fill[1], b: c.state.fill[2] },
    uncoloured: c.state.uncoloured,
  };
  const res = c.res === null ? null : rd.get(new Ref(c.res, 0));
  const ran = await (p as any).paintType3(glyphs, gs, res, c.depth);
  return paintResult(p, ran);
}

function type3Input(c: T3Case): unknown {
  return [
    c.file,
    null,
    c.fonts,
    c.glyphs.flatMap((g) => [g.font, g.code, ...g.ctm]),
    { ctm: c.state.ctm, fill: c.state.fill, uncoloured: c.state.uncoloured },
    c.res,
    c.depth,
    { glyphs: c.pre.glyphs, active: c.pre.active, masked: c.pre.masked },
  ];
}

// ---- annotation cases --------------------------------------------------------------------------

const DAS = ["/Helv 12 Tf 0 g", "/Helv 0 Tf 1 0 0 rg", "/Cour 9.5 Tf", "0 g", "/F1 12.3.4 Tf", "/Helv .5 Tf", "/Helv 12 Tf", "/ 12 Tf", "/Helv 12 Tf /F2 9 Tf", "/Helv\t10 Tf", "", "/Helv 1e3 Tf 1 g", "(bad) Tf", "/F1 12 Tf 0 0 1 rg", "/Helv 7 Tf é", "/Zzz 20 Tf"];
const VALUES = ["Hello", "", "a(b)\\c", "line\nbreak", "tab\there", "café", "☺", "x😀y", "Tail (end)"];
const RECTS = ["[10 10 100 40]", "[100 40 10 10]", "[10 10 10 40]", "[-5 -5 200 200]", "[0 0 0 0]"];
const MATRICES = ["", " /Matrix [1 0 0 1 0 0]", " /Matrix [0 1 -1 0 0 0]", " /Matrix [0 0 0 0 0 0]", " /Matrix [1 0 0 1]", " /Matrix [2 0 0 2 5 5]"];
const BBOXES = ["[0 0 50 20]", "[0 0 0 20]", "[5 5 -5 -5]", "[0 0 50]"];

type AnnotCase = {
  file: Uint8Array;
  list: number | number[];
  base: number[];
  res: number | null;
  form: { dr: number | null; needAppearances: boolean };
  desc: string;
};

/** A page's annotations: a list of widgets, links, notes and hidden ones, with appearances, and a form's defaults. */
function annotCase(seed: number): AnnotCase {
  const r = rng(seed * 104729 + 11);
  const defs: Obj[] = [];
  const count = 1 + Math.floor(r() * 6);
  const refs: number[] = [];
  defs.push({ num: 60, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>" });
  defs.push({ num: 61, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>" });
  defs.push({ num: 70, body: "<< /Font << /F1 60 0 R /F2 61 0 R >> >>" });
  defs.push({ num: 5, body: "<< /Font << /F0 60 0 R >> >>" });
  defs.push({ num: 90, body: `<< /T ${lit("grp")} /FT /Tx /DA ${lit(pick(r, ["/Cour 8 Tf 0 g", "/Helv 11 Tf"]))} /V ${lit("parent")} >>` });
  const flags = ["0", "2", "32", "34", "4", "6"];
  for (let i = 0; i < count; i++) {
    const n = 41 + i;
    refs.push(n);
    const kind = pick(r, ["text", "text", "text", "link", "popup", "unknown", "hidden", "text-as"]);
    const rect = pick(r, RECTS);
    let dict = "<< /Type /Annot";
    if (kind === "link") dict += " /Subtype /Link";
    else if (kind === "popup") dict += " /Subtype /Popup";
    else if (kind === "unknown") dict += "";
    else dict += " /Subtype /Widget /FT /Tx";
    if (kind !== "unknown" && kind !== "link" && kind !== "popup" && r() < 0.5) dict += ` /Parent 90 0 R`;
    if (kind.startsWith("text") || kind === "hidden") {
      if (r() < 0.8) dict += ` /T ${lit(pick(r, ["name", "a.b", ""]))}`;
      if (r() < 0.85) dict += ` /V ${pick(r, [lit(pick(r, VALUES)), "<FEFF263A0041>", "<FEFFD83DDE00>", "/Yes"])}`;
      if (r() < 0.85) dict += ` /DA ${lit(pick(r, DAS))}`;
    }
    dict += ` /Rect ${rect}`;
    if (r() < 0.3) dict += ` /F ${pick(r, flags)}`;
    if (kind === "hidden") dict += " /F 2";
    if (kind === "text-as" || kind === "text" || kind === "hidden") {
      const usesStates = r() < 0.25;
      const apStream = 50 + i;
      const bbox = pick(r, BBOXES);
      const matrix = pick(r, MATRICES);
      if (usesStates && r() < 0.6) {
        dict += ` /AP << /N << /On ${apStream} 0 R /Off ${apStream + 100} 0 R >> >> /AS /On`;
        defs.push({ num: apStream + 100, dict: `<< /Type /XObject /Subtype /Form /BBox [0 0 40 40]${matrix} >>`, data: bytesOf(pick(r, BODIES)) });
      } else if (r() < 0.6) {
        dict += ` /AP << /N ${apStream} 0 R >>`;
      }
      if (!(usesStates && r() < 0.6)) {
        const resources = r() < 0.5 ? " /Resources 5 0 R" : "";
        defs.push({ num: apStream, dict: `<< /Type /XObject /Subtype /Form /BBox ${bbox}${matrix}${resources} >>`, data: bytesOf(pick(r, BODIES)) });
      }
    }
    defs.push({ num: n, body: `${dict} >>` });
  }
  defs.push({ num: 40, body: `[${refs.map((x) => `${x} 0 R`).join(" ")}]` });
  for (let i = 0; i < 6; i++) defs.push({ num: 80 + i, body: `<< /Type /Annot /Subtype /Link /Rect [0 0 1 1] >>` });
  // a list of references (the page's array), the number of the array, or a list of annotation numbers
  const list = r() < 0.5 ? 40 : refs;
  const base = pick(r, [[1, 0, 0, 1, 0, 0], [1, 0, 0, -1, 0, 800], [0, 1, 1, 0, 0, 0]]);
  const res = r() < 0.5 ? 5 : null;
  const form = { dr: r() < 0.6 ? 70 : null, needAppearances: r() < 0.4 };
  return { file: pdfFile(defs), list, base, res, form, desc: `seed ${seed} count ${count}` };
}

function formOf(rd: Reader, dr: number | null, needAppearances: boolean): { dr: unknown; needAppearances: boolean } {
  return { dr: dr === null ? null : rd.get(new Ref(dr, 0)), needAppearances };
}

async function annotTs(c: AnnotCase, pdf: Uint8Array): Promise<unknown> {
  const rd = new Reader(pdf);
  await rd.open();
  const p = new Probe(rd, { names: new Map(), off: new Set() }, true);
  const list = typeof c.list === "number" ? new Ref(c.list, 0) : c.list.map((n) => new Ref(n, 0));
  const res = c.res === null ? null : rd.get(new Ref(c.res, 0));
  const form = formOf(rd, c.form.dr, c.form.needAppearances);
  await (p as any).annotations(list, c.base, res, form);
  return annotationResult(p);
}

function annotInput(c: AnnotCase): unknown {
  return [c.file, c.list, c.base, c.res, { dr: c.form.dr, needAppearances: c.form.needAppearances }];
}

// ---- field text cases -------------------------------------------------------------------------

type FieldCase = {
  file: Uint8Array;
  value: string;
  da: string | null;
  x0: number;
  y0: number;
  h: number;
  form: { dr: number | null; needAppearances: boolean };
  base: number[];
};

function fieldCase(seed: number): FieldCase {
  const r = rng(seed * 31337 + 5);
  const defs: Obj[] = [
    { num: 60, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>" },
    { num: 70, body: "<< /Font << /Helv 60 0 R /F1 60 0 R >> >>" },
  ];
  const fieldValues = ["", "Hello", "a(b)\\c", "line\nbreak", "tab\tx", "été", "☺😀", "\r\n", "(", "\\"];
  const das = [...DAS, "/Helv 12 Tf 0 g ", " /Helv 12 Tf", "/Helv 12 Tf "];
  return {
    file: pdfFile(defs),
    value: pick(r, fieldValues),
    da: r() < 0.1 ? null : pick(r, das),
    x0: pick(r, [0, 10, -4.5, 123.456]),
    y0: pick(r, [0, 10, -3, 0.001]),
    h: pick(r, [0, 12, 30.5, -2, 1e-9]),
    form: { dr: r() < 0.6 ? 70 : null, needAppearances: r() < 0.3 },
    base: pick(r, [[1, 0, 0, 1, 0, 0], [0.5, 0, 0, 0.5, 3, 4]]),
  };
}

async function fieldTs(c: FieldCase, pdf: Uint8Array): Promise<unknown> {
  const rd = new Reader(pdf);
  await rd.open();
  const p = new Probe(rd, { names: new Map(), off: new Set() }, true);
  const form = formOf(rd, c.form.dr, c.form.needAppearances);
  await (p as any).fieldText(c.value, c.da, c.x0, c.y0, c.h, form, c.base);
  return annotationResult(p);
}

function fieldInput(c: FieldCase): unknown {
  return [c.file, c.value, c.da, c.x0, c.y0, c.h, { dr: c.form.dr, needAppearances: c.form.needAppearances }, c.base];
}

// ---- public samples -----------------------------------------------------------------------------

const SAMPLES = join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/pdf");
const STRIDE = Math.max(1, Number(process.env.PDF_SAMPLE_STRIDE ?? 10));

function samplesIn(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) samplesIn(path, out);
    else if (name.toLowerCase().endsWith(".pdf")) out.push(path);
  }
  return out;
}

/** The object numbers a file names with `n g obj`, in order. */
function objectNumbers(file: Uint8Array): number[] {
  const text = latin1(file);
  const nums = new Set<number>();
  for (const m of text.matchAll(/(\d+)\s+(\d+)\s+obj\b/g)) nums.add(Number(m[1]));
  return [...nums].sort((a, b) => a - b);
}

async function sampleCases(): Promise<{ files: number; type3: number; annots: number }> {
  let files = 0;
  let type3 = 0;
  let annots = 0;
  const picked = samplesIn(SAMPLES, []).filter((_, i) => i % STRIDE === 0);
  for (const path of picked) {
    const file = new Uint8Array(readFileSync(path));
    const rd = new Reader(file);
    // a password-protected file is not read by either side
    if (await rd.open().then(() => false, () => true)) continue;
    files++;
    const fontNums: number[] = [];
    const annotNums: number[] = [];
    for (const n of objectNumbers(file)) {
      let o: unknown;
      try {
        o = rd.get(new Ref(n, 0));
      } catch {
        continue;
      }
      if (!(o instanceof Map)) continue;
      const subtype = o.get("Subtype");
      if (subtype instanceof Name && subtype.v === "Type3") fontNums.push(n);
      if (o.has("Rect") && o.has("Subtype")) annotNums.push(n);
    }
    if (fontNums.length > 0) {
      const fonts = fontNums.slice(0, 4);
      const glyphs = fonts.flatMap((_, fi) => Array.from({ length: 12 }, (_, code) => ({ font: fi, code, ctm: [0.001, 0, 0, 0.001, 0, 0] })));
      const t3: T3Case = { file, fonts, glyphs, state: { ctm: [1, 0, 0, 1, 0, 0], fill: [0, 0, 0], uncoloured: false }, res: null, depth: 0, pre: { glyphs: 0, active: [], masked: false }, desc: `sample ${path}` };
      await check(`sample-type3 ${path}`, () => type3Ts(t3, file), 135, type3Input(t3));
      type3++;
    }
    if (annotNums.length > 0) {
      for (const needAppearances of [false, true]) {
        const c: AnnotCase = { file, list: annotNums, base: [1, 0, 0, 1, 0, 0], res: null, form: { dr: null, needAppearances }, desc: `sample ${path}` };
        await check(`sample-annot ${path}`, () => annotTs(c, file), 136, annotInput(c));
      }
      annots++;
    }
  }
  return { files, type3, annots };
}

// ---- run ------------------------------------------------------------------------------------------

const t0 = performance.now();
for (let seed = 1; seed <= 500; seed++) {
  const c = type3Case(seed);
  await check(`type3 ${c.desc}`, () => type3Ts(c, c.file), 135, type3Input(c));
  // the same glyph run cut short and changed
  const cut = { ...c, file: c.file.subarray(0, Math.max(0, c.file.length - (seed % 40))) };
  await check(`type3-cut ${c.desc}`, () => type3Ts(cut, cut.file), 135, type3Input(cut));
  const changed = { ...c, file: Uint8Array.from(c.file, (b, i) => (i % 97 === seed % 97 ? (b + 1) & 255 : b)) };
  await check(`type3-changed ${c.desc}`, () => type3Ts(changed, changed.file), 135, type3Input(changed));
}
for (let seed = 1; seed <= 500; seed++) {
  const c = annotCase(seed);
  await check(`annot ${c.desc}`, () => annotTs(c, c.file), 136, annotInput(c));
  const cut = { ...c, file: c.file.subarray(0, Math.max(0, c.file.length - (seed % 60))) };
  await check(`annot-cut ${c.desc}`, () => annotTs(cut, cut.file), 136, annotInput(cut));
  const changed = { ...c, file: Uint8Array.from(c.file, (b, i) => (i % 89 === seed % 89 ? (b ^ 0x20) & 255 : b)) };
  await check(`annot-changed ${c.desc}`, () => annotTs(changed, changed.file), 136, annotInput(changed));
}
for (let seed = 1; seed <= 600; seed++) {
  const c = fieldCase(seed);
  await check(`field seed ${seed}`, () => fieldTs(c, c.file), 137, fieldInput(c));
}
const sample = await sampleCases();
const seconds = ((performance.now() - t0) / 1000).toFixed(1);

console.log(`sample files: ${sample.files} (Type 3 fonts in ${sample.type3}, annotations in ${sample.annots})`);
console.log(`compared by kind: ${JSON.stringify(tally)}`);
console.log(`handed to the TypeScript by operation: ${JSON.stringify(handedOps)}`);
console.log(`${cases} cases, ${compared} compared, ${handed} handed to the TypeScript, ${failures} failures, ${seconds} s`);
if (failures > 0) process.exit(1);
