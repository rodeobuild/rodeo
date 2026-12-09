// Checks the Painter's draw in Rust (rust/src/painter_draw.rs, painter_draw_text.rs, probes 140 of painter_draw_probes.rs)
// against read.ts's Painter.draw, to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfDrawWasm.check.ts
// Made-up files: a Helvetica and a Times font, a Type 3 font with glyph procedures (d0 and d1), a form that calls itself
// (past the depth cap), an image, an extended graphics state, optional content groups and membership, an axial shading.
// Each case is a seeded random content stream of every operator group (paths, paint, clipping, colour in every space,
// graphics state, text in every render mode, TJ kerns, XObjects, inline images, marked content, shadings, unknown
// operators), drawn at several depths and CTMs; each one is also cut short and changed. A trap or a difference is a
// failure; an error must have the same message. A file the module hands over is counted.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { Painter, Ref, Reader, startState, type PdfPath, type PdfText } from "./read.ts";
import { setCMapSource } from "./pdfCMap.ts";
import { inflateSync } from "node:zlib";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

const CASES = Number(process.env.PDF_DRAW_CASES ?? 400);
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
let compared = 0;
let failures = 0;
let handed = 0;
let errors = 0;
const tally: Record<string, number> = {};
// A PNG's deflate bytes differ between engines (read.ts's zlib uses the browser's, the module's png_of uses codecs' Rust),
// so each PNG is compared by its header and its image data inflated: the pixels as the PNG holds them.
function pngPixels(png: Uint8Array): Uint8Array {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  const idat: Uint8Array[] = [];
  let ihdr = new Uint8Array(0);
  while (at + 8 <= png.length) {
    const len = dv.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === "IDAT") idat.push(png.subarray(at + 8, at + 8 + len));
    if (type === "IHDR") ihdr = png.slice(at + 8, at + 8 + len);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(ihdr.length + raw.length);
  out.set(ihdr, 0);
  out.set(raw, ihdr.length);
  return out;
}

/** The value with each picture's PNG replaced by its pixels (a PNG that will not inflate stays as it is). */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object" && !(v instanceof Uint8Array)) {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    // keys in sorted order: a picture's keys come out in its box's order, which the TypeScript and the module give differently
    for (const [k, x] of Object.entries(o).sort(([p1], [p2]) => (p1 < p2 ? -1 : p1 > p2 ? 1 : 0))) {
      if (k === "bytes" && o.mime === "image/png" && x instanceof Uint8Array) {
        try {
          out[k] = pngPixels(x);
        } catch {
          out[k] = x;
        }
      } else out[k] = canonical(x);
    }
    return out;
  }
  return v;
}

const shown: Record<string, number> = {};

const bytesOf = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const latin1 = (b: Uint8Array): string => Array.from(b, (c) => String.fromCharCode(c)).join("");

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
const num = (r: () => number, lo: number, hi: number): string => (lo + r() * (hi - lo)).toFixed(r() < 0.5 ? 0 : 2);

type Def = { num: number; body: string } | { num: number; dict: string; data: Uint8Array };

function pdfFile(defs: Def[]): Uint8Array {
  const parts: string[] = ["%PDF-1.4\n"];
  for (const d of defs) {
    if ("body" in d) parts.push(`${d.num} 0 obj\n${d.body}\nendobj\n`);
    else parts.push(`${d.num} 0 obj\n${d.dict.replace(/>>$/, `/Length ${d.data.length} >>`)}\nstream\n${latin1(d.data)}\nendstream\nendobj\n`);
  }
  parts.push(`trailer\n<< /Size ${defs.length + 1} >>\n%%EOF\n`);
  return bytesOf(parts.join(""));
}

/** The made-up file every case draws from: resources are object 10. */
const FILE = pdfFile([
  { num: 10, body: "<< /Font << /F1 11 0 R /F3 12 0 R /F4 13 0 R >> /XObject << /Im 14 0 R /Fm 15 0 R >> /ExtGState << /G1 16 0 R >> /Properties << /MC0 17 0 R /MC1 18 0 R >> /Shading << /Sh1 19 0 R >> >>" },
  { num: 11, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>" },
  { num: 12, body: "<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs 20 0 R /Encoding << /Differences [65 /a /b] >> /FirstChar 65 /LastChar 66 /Widths [600 600] >>" },
  { num: 13, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>" },
  { num: 14, dict: "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB >>", data: bytesOf("ÿ\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿÿÿ\u0000") },
  { num: 15, dict: "<< /Type /XObject /Subtype /Form /BBox [0 0 100 100] /Matrix [1 0 0 1 5 5] /Resources 10 0 R >>", data: bytesOf("q 0 0 10 10 re f Q /Im Do /Fm Do BT /F1 12 Tf 0 0 Td (Hi) Tj ET 0 0 m 5 5 l S") },
  { num: 16, body: "<< /LW 2 /LC 1 /LJ 2 /ML 5 /D [[3 2] 0] /ca 0.5 /CA 0.25 /SMask /None >>" },
  { num: 17, body: "<< /Type /OCG /Name (Layer A) >>" },
  { num: 18, body: "<< /Type /OCMD /OCGs [17 0 R] /P /AnyOn >>" },
  { num: 19, body: "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function 23 0 R >>" },
  { num: 20, body: "<< /a 21 0 R /b 22 0 R >>" },
  { num: 21, dict: "<< >>", data: bytesOf("600 0 0 0 600 600 d1 0 0 m 600 0 l 300 600 l f 1 0 0 rg") },
  { num: 22, dict: "<< >>", data: bytesOf("600 0 d0 0 0 500 500 re f 1 0 0 rg 0 0 m 10 10 l S /Im Do") },
  { num: 23, body: "<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>" },
]);

/** One random content operator (a group of them), in the operator groups of the draw. */
function operator(r: () => number): string {
  const n = () => num(r, -50, 300);
  const small = () => num(r, -3, 3);
  switch (Math.floor(r() * 22)) {
    case 0: return `${n()} ${n()} m ${n()} ${n()} l ${n()} ${n()} ${n()} ${n()} ${n()} ${n()} c h`;
    case 1: return `${n()} ${n()} ${n()} ${n()} re`;
    case 2: return pick(r, ["f", "f*", "F", "S", "s", "B", "B*", "b", "b*", "n"]);
    case 3: return `${n()} ${n()} ${n()} ${n()} ${n()} ${n()} c ${n()} ${n()} v ${n()} ${n()} y`;
    case 4: return pick(r, ["W n", "W* n", "W f", "W* S", "h W n"]);
    case 5: return pick(r, [`${small()} g`, `${small()} ${small()} ${small()} rg`, `${small()} ${small()} ${small()} ${small()} k`, `${small()} G`, `${small()} ${small()} ${small()} RG`, `${small()} ${small()} ${small()} ${small()} K`]);
    case 6: return pick(r, ["/DeviceRGB cs", "/DeviceGray CS", "/DeviceCMYK cs", "/Nope cs", "[/Indexed /DeviceRGB 1 <ff000000ff00>] cs", `${small()} ${small()} sc`, `${small()} ${small()} ${small()} scn`, `${small()} /Nope scn`]);
    case 7: return pick(r, ["q", "Q", `${small()} ${small()} ${small()} ${small()} ${n()} ${n()} cm`, `${n()} w`, "0 J", "1 j", "10 M", "[3 2] 1 d", "[] 0 d", "/G1 gs", "/Nope gs", "q q Q Q Q"]);
    case 8: return pick(r, ["BT /F1 12 Tf 10 20 Td (Hello) Tj ET", "BT /F3 10 Tf (AB) Tj ET", "BT /F4 9 Tf 3 4 TD (Times) Tj ET", "BT /F1 8 Tf [(A) -300 (B) 120 (C)] TJ ET", "BT /F1 8 Tf 12 TL (one) ' (two) \" ET", "BT /F1 8 Tf T* (x) Tj ET", "BT 1 0 0 1 5 5 Tm /F1 6 Tf (abc\\n) Tj ET"]);
    case 9: return pick(r, ["BT 2 Tr /F1 10 Tf 0 0 Td (Mode) Tj ET", "BT 3 Tr /F1 10 Tf (Invisible) Tj ET", "BT 7 Tr /F1 10 Tf (Clip) Tj ET", "BT 1 Tr 1 0 0 RG /F1 10 Tf (Stroke) Tj ET", "BT 5 Tr /F1 10 Tf (Stroke) Tj ET", "BT 4 Tr 2 Tz 3 Tc 4 Tw 2 Ts /F1 10 Tf (Spaced text) Tj ET"]);
    case 10: return pick(r, ["BT 0 0 Td (\\0\\1\\2 \\n) Tj ET", "BT /F1 9 Tf (\\377\\376) Tj ET", "BT /F4 9 Tf (\\000\\001) Tj ET", "BT /F1 9 Tf <41424344> Tj ET"]);
    case 11: return pick(r, [`/Im Do`, `/Fm Do`, `/Nope Do`, `/Im Do /Fm Do`, `q ${n()} 0 0 ${n()} 0 0 cm /Im Do Q`, `q 0 0 0 0 0 0 cm /Im Do Q`]);
    case 12: return pick(r, ["/OC /MC0 BDC 0 0 m 9 9 l S EMC", "/OC /MC1 BDC 0 0 1 rg 0 0 9 9 re f EMC", "/OC /Nope BDC EMC", "/OC << /Nope 1 >> BDC EMC", "/Span BMC 1 0 0 rg 2 2 3 3 re f EMC", "/OC 17 0 R BDC f EMC", "/OC 18 0 R BDC f EMC", "/OC 5 BDC f EMC", "/OC null BDC f EMC", "EMC"]);
    case 13: return pick(r, ["/Sh1 sh", "/Nope sh", "q 0 0 50 50 re W n /Sh1 sh Q", "q 0 0 50 50 re W n 10 10 100 10 re W n /Sh1 sh Q"]);
    case 14: return `BI /W 2 /H 2 /BPC 8 /CS /RGB ID ${latin1(bytesOf("ÿ\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿÿÿ\u0000"))} EI`;
    case 15: return pick(r, ["BI /W 2 /H 2 /IM true /D [1 0] ID \u0000\u0000\u0000\u0000 EI", "BI /W 1 /H 1 /BPC 1 /CS /G ID \u0080 EI", "BI /W 2 /H 2 /BPC 8 /CS /RGB /F /Fl ID garbage EI", "BI /W 2 /H 2 /BPC 8 /CS /Nope ID ab EI", "BI /W 2 BI ID"]);
    case 16: return pick(r, ["0 0 1 rg 0 0 20 20 re f", "q 1 0 0 1 3 3 cm 0 0 20 20 re f Q", "1 0 0 1 0 0 cm", "0 0 m 1 0 0 0 0 0 0 0 0 c"]);
    case 17: return pick(r, ["d0", "d1", "0 0 500 500 1000 1000 d1", "1 0 0 rg d1 1 0 0 RG 0 0 1 1 re f"]);
    case 18: return pick(r, ["foo", "1 2 3 zz", "/Name Foo", "[1 2] 0 Tj", "(text) Tj", "1 0 0 1 0 0 cm 1 0 0 1 0 0 cm"]);
    case 19: return pick(r, ["[ 1 2 3", "<< /A 1 >> BDC", "q", "(unterminated"]);
    case 20: return `${n()} ${n()} m ${n()} ${n()} l S /Im Do 10 10 Td (Ab) Tj`;
    default: return pick(r, ["BT /F1 12 Tf 0 0 Td (Word and more words) Tj ET", "BT /F1 12 Tf 0 0 Td (A) Tj 14 0 Td (B) Tj ET", "q 1 0 0 rg 0 0 40 40 re f Q"]);
  }
}

function content(r: () => number): string {
  const len = 5 + Math.floor(r() * 60);
  const out: string[] = [];
  for (let i = 0; i < len; i++) out.push(operator(r));
  return out.join("\n");
}

/** The ways a case is made: as drawn, cut short, or with a byte changed. */
function variants(r: () => number, text: string): string[] {
  const cut = text.slice(0, Math.floor(r() * text.length));
  const at = Math.floor(r() * text.length);
  const changed = text.slice(0, at) + String.fromCharCode(Math.floor(r() * 256)) + text.slice(at + 1);
  return [text, cut, changed];
}

type Case = { content: string; depth: number; ctm: number[]; asGradients: boolean; off: number[] };
const CTMS = [[1, 0, 0, 1, 0, 0], [0.5, 0, 0, -0.5, 300, 700], [0, 1, -1, 0, 40, 80]];

function caseOf(seed: number): Case[] {
  const r = rng(seed);
  const base = content(r);
  const depth = pick(r, [0, 0, 5, 11, 12, 13]);
  const ctm = pick(r, CTMS);
  const asGradients = r() < 0.7;
  const off = r() < 0.3 ? [18] : [];
  return variants(r, base).map((c) => ({ content: c, depth, ctm, asGradients, off }));
}

function rustInput(c: Case): unknown {
  return {
    file: FILE,
    content: bytesOf(c.content),
    res: 10,
    ctm: c.ctm,
    depth: c.depth,
    asGradients: c.asGradients,
    oc: { names: [[17, "Layer A"]], off: c.off },
    texts: [],
  };
}

const colOut = (c: { r: number; g: number; b: number } | null | undefined) => (c ? { r: c.r, g: c.g, b: c.b } : null);
const ptOut = (p: { x: number; y: number }) => ({ x: p.x, y: p.y });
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
  gradient: p.gradient
    ? { shape: p.gradient.shape, origin: ptOut(p.gradient.origin), u: ptOut(p.gradient.u), v: ptOut(p.gradient.v), stops: p.gradient.stops.map((s: any) => [s.at, colOut(s.color)]) }
    : null,
});
const textOut = (t: PdfText) => ({ at: ptOut(t.at), angle: t.angle, size: t.size, text: t.text, color: colOut(t.color), opacity: t.opacity ?? null, layer: t.layer ?? null });
const pictureOut = (p: any) => {
  const jpeg = p.mime === "image/jpeg";
  const cutBox = !jpeg && p.cut !== undefined;
  const o: Record<string, unknown> = cutBox ? { x0: p.x0, x1: p.x1, y1: p.y1, y0: p.y0 } : { x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1 };
  o.mime = p.mime;
  o.bytes = p.bytes;
  o.width = p.width;
  o.height = p.height;
  if (jpeg) o.alpha = p.alpha ? { width: p.alpha.width, height: p.alpha.height, bytes: p.alpha.bytes } : undefined;
  o.over = p.over;
  o.layer = p.layer ?? undefined;
  if (jpeg && p.cut) o.cut = { x: p.cut.x, y: p.cut.y, width: p.cut.width, height: p.cut.height, box: { x0: p.cut.box.x0, x1: p.cut.box.x1, y1: p.cut.box.y1, y0: p.cut.box.y0 } };
  if (p.corners) o.corners = p.corners.map(ptOut);
  if (p.clipOutline) o.clipOutline = p.clipOutline.map(ptOut);
  return o;
};

function tsOutcome(p: Painter): unknown {
  const priv = p as unknown as { marks: unknown[]; t3: { glyphs: number; skipped: Record<string, number>; masked: boolean } };
  return {
    paths: p.paths.map(pathOut),
    texts: p.texts.map(textOut),
    pictures: p.pictures.map(pictureOut),
    fields: p.fields,
    skipped: Object.entries(p.skipped),
    type3: { glyphs: priv.t3.glyphs, skipped: Object.entries(priv.t3.skipped), masked: priv.t3.masked },
    marks: priv.marks.length,
    shapedClip: p.shapedClip,
    flatGradients: p.flatGradients,
    bandedGradients: p.bandedGradients,
    gradientsFilled: p.gradientsFilled,
  };
}

async function tsRun(c: Case): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  try {
    const rd = new Reader(FILE);
    await rd.open();
    const res = await rd.get(new Ref(10, 0));
    const oc = { names: new Map<number, string>([[17, "Layer A"]]), off: new Set<number>(c.off) };
    const p = new Painter(rd, oc, c.asGradients);
    await p.draw(bytesOf(c.content), res as never, startState(c.ctm as [number, number, number, number, number, number]), c.depth);
    return { ok: true, value: tsOutcome(p) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

async function rustRun(input: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: string } | null> {
  try {
    return { ok: true, value: wasm.strict(140, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      failures++;
      console.log(`FAIL trap: ${(e as Error).message}`);
      while (!wasm.inUse()) await sleep(2);
      return { ok: false, error: "trap" };
    }
    return { ok: false, error: (e as Error).message };
  }
}

async function compareCase(c: Case): Promise<void> {
  const rust = await rustRun(rustInput(c));
  if (rust === null) return;
  const ts = await tsRun(c);
  compared++;
  if (!ts.ok) errors++;
  if (ts.ok) {
    const o = ts.value as { paths: unknown[]; texts: unknown[]; pictures: unknown[]; skipped: unknown[]; type3: { glyphs: number } };
    for (const [k, v] of Object.entries({ paths: o.paths.length, texts: o.texts.length, pictures: o.pictures.length, skipped: o.skipped.length, type3: o.type3.glyphs })) {
      if (v > 0) shown[k] = (shown[k] ?? 0) + 1;
    }
  }
  tally[ts.ok ? "ok" : `error: ${ts.error}`] = (tally[ts.ok ? "ok" : `error: ${ts.error}`] ?? 0) + 1;
  if (!rust.ok || !ts.ok) {
    const same = !rust.ok && !ts.ok && rust.error === ts.error;
    if (same) return;
    if (rust.ok && ts.ok) {
      const d = differ(canonical(rust.value), canonical(ts.value));
      if (d === "") return;
      failures++;
      if (failures <= 5) console.log(`FAIL draw seed content ${JSON.stringify(c.content).slice(0, 120)}: ${d}`);
      return;
    }
    failures++;
    if (failures <= 5) console.log(`FAIL outcome: rust ${rust.ok ? "ok" : rust.error} ts ${ts.ok ? "ok" : ts.error}`);
  }
}

// The public CMaps are the source the predefined fonts read; this check's made-up fonts name none, so none is given.
setCMapSource(async () => null);

const t0 = performance.now();
for (let seed = 1; seed <= CASES; seed++) {
  for (const c of caseOf(seed)) await compareCase(c);
}
const seconds = ((performance.now() - t0) / 1000).toFixed(1);
console.log(`draw: ${compared} cases compared, ${handed} handed to the TypeScript, ${errors} with a TypeScript error (${JSON.stringify(tally)})`);
console.log(`cases with something drawn: ${JSON.stringify(shown)}`);
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${failures} differences in ${seconds} s`);
if (failures > 0) process.exitCode = 1;

// Keep the imports the checks share in use.
void readdirSync;
void statSync;
void join;
