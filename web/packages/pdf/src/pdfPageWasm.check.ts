// Checks openPdf and page(n) in Rust (rust/src/document.rs, operation 160 of pdf.wasm) against read.ts's openPdf and the
// page it returns, to the bit. Run from web/:
//   PDF_SAMPLE_STRIDE=10 npx tsx packages/pdf/src/pdfPageWasm.check.ts
// Public samples: every PDF_SAMPLE_STRIDE-th file under ~/Desktop/openvwx-scratch/version-samples/pdf (recursively), up to
// 40 pages each, with the predefined CMaps (web/public/cmaps) given to both sides. Made-up files: page trees that inherit
// (rotate, media and crop boxes, resources), contents that are arrays, user units, annotations, optional content,
// transparency groups, print boxes, document information in every encoding, XMP titles with references, embedded file
// names, outlines, page labels, forms with and without /NeedAppearances, a file with no catalogue (scanned pages), a file
// with no pages; each cut short and with bytes changed. A trap or a difference is a failure; an error must have the same
// message. Then the timing of operation 160 against openPdf and page(n) on the largest sample's pages.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { openPdf, type PdfFile } from "./read.ts";
import { setCMapSource } from "./pdfCMap.ts";
import { inflateSync } from "node:zlib";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

const STRIDE = Number(process.env.PDF_SAMPLE_STRIDE ?? 10);
const MAX_PAGES = 40;
const SAMPLES = `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/pdf`;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const CMAP_DIR = new URL("../../../public/cmaps/", import.meta.url);
const CMAPS = new Map<string, string>();
for (const f of readdirSync(CMAP_DIR)) if (!f.endsWith(".md")) CMAPS.set(f, readFileSync(join(CMAP_DIR.pathname, f), "utf8"));
setCMapSource(async (n) => CMAPS.get(n) ?? null);
const CMAP_TEXTS = new Map<string, string>(CMAPS);

let compared = 0;
let failures = 0;
let handed = 0;
let errors = 0;
let pagesCompared = 0;
const shown: Record<string, number> = {};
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

const tally: Record<string, number> = {};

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

type Def = { num: number; body: string } | { num: number; dict: string; data: Uint8Array };
function pdfFile(defs: Def[], trailer: string): Uint8Array {
  const parts: string[] = ["%PDF-1.4\n"];
  for (const d of defs) {
    if ("body" in d) parts.push(`${d.num} 0 obj\n${d.body}\nendobj\n`);
    else parts.push(`${d.num} 0 obj\n${d.dict.replace(/>>$/, `/Length ${d.data.length} >>`)}\nstream\n${latin1(d.data)}\nendstream\nendobj\n`);
  }
  parts.push(`trailer\n<< /Size ${defs.length + 1} ${trailer} >>\n%%EOF\n`);
  return bytesOf(parts.join(""));
}

/** A made-up file: a page tree of two or three pages with what each inherits, drawn from snippets of content. */
const SNIPPETS = [
  "0 0 1 rg 10 10 200 100 re f",
  "1 0 0 RG 5 w 0 0 m 300 300 l S",
  "BT /F1 14 Tf 20 20 Td (Hello, page) Tj ET",
  "/Im Do",
  "q 100 0 0 80 30 30 cm /Im Do Q",
  "/G1 gs 0 1 0 rg 50 50 60 60 re f",
  "/OC /MC0 BDC 0 0 1 rg 0 0 40 40 re f EMC",
  "/OC /MC1 BDC 0 0 1 rg 0 0 40 40 re f EMC",
  "/Fm Do",
  "BT /F1 9 Tf [(A) 300 (B)] TJ ET",
  "0 0 m 100 100 l 200 0 l h f",
  "q 0 0 300 300 re W n 1 0 1 rg 0 0 400 400 re f Q",
  "/Sh1 sh",
  "BI /W 2 /H 2 /BPC 8 /CS /RGB ID ÿ\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿÿÿ\u0000 EI",
];

function fileCase(seed: number): Uint8Array {
  const r = rng(seed);
  const n = () => 20 + Math.floor(r() * 500);
  const contentA = Array.from({ length: 3 + Math.floor(r() * 8) }, () => pick(r, SNIPPETS)).join("\n");
  const contentB = Array.from({ length: 1 + Math.floor(r() * 5) }, () => pick(r, SNIPPETS)).join("\n");
  const rotate = pick(r, ["", "/Rotate 90", "/Rotate 180", "/Rotate 270", "/Rotate -90", "/Rotate 45"]);
  const crop = r() < 0.5 ? "/CropBox [10 10 500 700]" : r() < 0.5 ? "/CropBox [700 700 100 100]" : "";
  const unit = r() < 0.3 ? "/UserUnit 2" : r() < 0.2 ? "/UserUnit -1" : "";
  const group = r() < 0.4 ? "/Group << /S /Transparency /CS /DeviceRGB /I true /K false >>" : r() < 0.2 ? "/Group << /S /Other >>" : "";
  const boxes = r() < 0.5 ? "/BleedBox [0 0 600 800] /TrimBox [5 5 595 795] /ArtBox [1 1 2 2]" : "";
  const content: Def[] = [
    { num: 1, body: `<< /Type /Catalog /Pages 2 0 R ${r() < 0.8 ? "/Metadata 9 0 R" : ""} ${r() < 0.7 ? "/Outlines 10 0 R" : ""} ${r() < 0.5 ? "/PageLabels 11 0 R" : ""} ${r() < 0.6 ? "/Names 12 0 R" : ""} ${r() < 0.7 ? "/AcroForm 13 0 R" : ""} >>` },
    { num: 2, body: `<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 600 800] ${rotate} >>` },
    { num: 3, body: `<< /Type /Page /Parent 2 0 R /Contents [5 0 R 6 0 R] /Resources 7 0 R ${crop} ${unit} ${group} ${boxes} /Annots [14 0 R] >>` },
    { num: 4, body: `<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Resources << /Font << /F1 8 0 R >> >> /MediaBox [0 0 ${n()} ${n()}] >>` },
    { num: 5, dict: "<< >>", data: bytesOf(contentA) },
    { num: 6, dict: "<< >>", data: bytesOf(contentB) },
    { num: 7, body: "<< /Font << /F1 8 0 R >> /XObject << /Im 15 0 R /Fm 21 0 R >> /ExtGState << /G1 16 0 R >> /Properties << /MC0 17 0 R /MC1 18 0 R >> /Shading << /Sh1 19 0 R >> >>" },
    { num: 8, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>" },
    { num: 9, dict: "<< /Type /Metadata /Subtype /XML >>", data: bytesOf("<?xpacket?><x:xmpmeta><rdf:RDF><rdf:Description><dc:title><rdf:Alt><rdf:li xml:lang=\"x-default\">A &amp; B &#233; &#x1F600; &#38;lt;</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>") },
    { num: 10, body: "<< /Type /Outlines /Count -3 >>" },
    { num: 11, body: "<< /Nums [0 << /S /D >>] >>" },
    { num: 12, body: "<< /EmbeddedFiles << /Names [(a.txt) 20 0 R (b.txt) 20 0 R] >> >>" },
    { num: 13, body: `<< /DR << /Font << /Helv 8 0 R >> >> ${r() < 0.6 ? "/NeedAppearances true" : ""} /Fields [] >>` },
    { num: 14, body: "<< /Type /Annot /Subtype /Widget /Rect [10 10 100 40] /AP << /N 21 0 R >> >>" },
    { num: 15, dict: "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB >>", data: bytesOf("ÿ\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿÿÿ\u0000") },
    { num: 16, body: "<< /LW 2 /ca 0.5 >>" },
    { num: 17, body: "<< /Type /OCG /Name (Layer é) >>" },
    { num: 18, body: "<< /Type /OCMD /OCGs [17 0 R] /P /AllOn >>" },
    { num: 19, body: "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 300 0] /Function 22 0 R >>" },
    { num: 20, body: "<< /Type /Filespec /F (a.txt) >>" },
    { num: 21, dict: "<< /Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources 7 0 R >>", data: bytesOf("0 0 1 rg 0 0 90 30 re f /Fm Do") },
    { num: 22, body: "<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>" },
    { num: 30, body: "<< /Title (Hello \\(x\\)) /Author <FEFF0041> /Subject (S) /Keywords <EFBBBF41> /Creator (c) /Producer (p) /CreationDate (D:2020) /ModDate (D:2021) >>" },
  ];
  // some cases drop the catalogue (the page objects are scanned) or the document information
  const drop = r();
  const kept = content.filter((d) => !(drop < 0.1 && d.num === 1) && !(drop > 0.9 && d.num === 30));
  const trailer = drop < 0.1 ? "" : "/Root 1 0 R /Info 30 0 R";
  return pdfFile(kept, trailer);
}

/** The ways a made-up file is made: as built, cut short, and with bytes changed. */
function variants(r: () => number, file: Uint8Array): Uint8Array[] {
  const cut = file.slice(0, Math.floor(r() * file.length));
  const changed = Uint8Array.from(file);
  for (let k = 0; k < 3; k++) changed[Math.floor(r() * changed.length)] = Math.floor(r() * 256);
  return [file, cut, changed];
}

// ---- the outputs, as the module's values have them ----------------------------------------------------------------
const colOut = (c: { r: number; g: number; b: number } | null | undefined) => (c ? { r: c.r, g: c.g, b: c.b } : null);
const ptOut = (p: { x: number; y: number }) => ({ x: p.x, y: p.y });
const pathOut = (p: any) => ({
  subpaths: p.subpaths.map((s: any) => ({ points: s.points.map(ptOut), closed: s.closed })),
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
const textOut = (t: any) => ({ at: ptOut(t.at), angle: t.angle, size: t.size, text: t.text, color: colOut(t.color), opacity: t.opacity ?? null, layer: t.layer ?? null });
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
const boxOut = (b: { x0: number; y0: number; x1: number; y1: number } | null) => (b ? { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 } : null);

function pageOut(pg: any): unknown {
  return {
    width: pg.width,
    height: pg.height,
    printBoxes: { bleed: boxOut(pg.printBoxes.bleed), trim: boxOut(pg.printBoxes.trim), art: boxOut(pg.printBoxes.art) },
    group: pg.group ? { colorSpace: pg.group.colorSpace, isolated: pg.group.isolated, knockout: pg.group.knockout } : null,
    paths: pg.paths.map(pathOut),
    texts: pg.texts.map(textOut),
    pictures: pg.pictures.map(pictureOut),
    skipped: Object.entries(pg.skipped),
    layers: pg.layers,
    notes: pg.notes,
    fields: pg.fields,
    needAppearances: pg.needAppearances,
    type3Glyphs: pg.type3Glyphs,
  };
}

function fileOut(f: PdfFile): unknown {
  return { pages: f.pages, info: f.info, catalogue: f.catalogue, encryption: f.encryption ?? null };
}

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

/** TypeScript: openPdf once, then page(n) for each page asked. */
async function tsPages(bytes: Uint8Array, ns: number[], gradients: boolean): Promise<Outcome[]> {
  let f: PdfFile;
  try {
    f = await openPdf(bytes);
  } catch (e) {
    return ns.map(() => ({ ok: false, error: (e as Error).message }));
  }
  const out: Outcome[] = [];
  for (const n of ns) {
    try {
      const pg = await f.page(n, { gradients });
      out.push({ ok: true, value: { file: fileOut(f), page: pageOut(pg) } });
    } catch (e) {
      out.push({ ok: false, error: (e as Error).message });
    }
  }
  return out;
}

/** The module's outcome for one page, or null when it handed the input to the TypeScript (counted). */
async function rustPage(bytes: Uint8Array, n: number, gradients: boolean): Promise<Outcome | null> {
  try {
    return { ok: true, value: wasm.strict(160, [bytes, n, { gradients }, CMAP_TEXTS]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      failures++;
      console.log(`FAIL trap in op 160: ${(e as Error).message}`);
      while (!wasm.inUse()) await sleep(2);
      return { ok: false, error: "trap" };
    }
    return { ok: false, error: (e as Error).message };
  }
}

/** Compares one file: the file summary and each of its first pages (up to MAX_PAGES) with openPdf and page(n). */
async function compareFile(bytes: Uint8Array, label: string, gradients = true): Promise<void> {
  // the page count the TypeScript finds decides which pages to compare; a file it can't open is compared at page 0
  let count = 1;
  try {
    const f = await openPdf(bytes);
    count = Math.min(f.pages, MAX_PAGES);
  } catch {
    count = 1;
  }
  const ns = Array.from({ length: Math.max(count, 1) }, (_, i) => i);
  const ts = await tsPages(bytes, ns, gradients);
  for (const n of ns) {
    const rust = await rustPage(bytes, n, gradients);
    if (rust === null) continue;
    const t = ts[n]!;
    compared++;
    pagesCompared++;
    const key = t.ok ? "page" : `error ${t.error}`;
    tally[key] = (tally[key] ?? 0) + 1;
    if (!t.ok) errors++;
    if (rust.ok && t.ok) {
      const rv = rust.value as { file: unknown; page: unknown };
      const tv = t.value as { file: unknown; page: unknown };
      const d = differ(canonical(rv), canonical(tv));
      if (d === "") {
        const pg = tv.page as { paths: unknown[]; texts: unknown[]; pictures: unknown[] };
        for (const [k, v] of Object.entries({ paths: pg.paths.length, texts: pg.texts.length, pictures: pg.pictures.length })) if (v > 0) shown[k] = (shown[k] ?? 0) + 1;
        continue;
      }
      failures++;
      if (failures <= 6) console.log(`FAIL ${label} page ${n}: ${d}`);
      continue;
    }
    if (!rust.ok && !t.ok && rust.error === t.error) continue;
    failures++;
    if (failures <= 6) console.log(`FAIL ${label} page ${n}: rust ${rust.ok ? "ok" : rust.error} ts ${t.ok ? "ok" : t.error}`);
  }
}

function samplesIn(dir: string, out: string[]): string[] {
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) samplesIn(p, out);
    else if (e.toLowerCase().endsWith(".pdf")) out.push(p);
  }
  return out;
}

const t0 = performance.now();
// the made-up files: each built, then cut and changed
for (let seed = 1; seed <= Number(process.env.PDF_PAGE_CASES ?? 60); seed++) {
  const file = fileCase(seed);
  const r = rng(seed * 7 + 3);
  for (const v of variants(r, file)) {
    await compareFile(v, `made-up ${seed}`, r() < 0.8);
  }
}
// the public samples, every STRIDE-th
const samples = samplesIn(SAMPLES, []).filter((_, i) => i % STRIDE === 0);
let largest = { path: "", size: 0 };
for (const path of samples) {
  const bytes = new Uint8Array(readFileSync(path));
  if (bytes.length > largest.size) largest = { path, size: bytes.length };
  await compareFile(bytes, `sample ${path.slice(SAMPLES.length + 1)}`);
}
const seconds = ((performance.now() - t0) / 1000).toFixed(1);
console.log(`${samples.length} samples and the made-up files: ${compared} pages compared (${pagesCompared} page calls), ${handed} handed to the TypeScript, ${errors} with a TypeScript error (${JSON.stringify(tally)})`);
console.log(`pages with something drawn: ${JSON.stringify(shown)}`);

// timing: operation 160 against openPdf and page(n) on the largest sample's pages, warm
if (largest.size > 0) {
  const bytes = new Uint8Array(readFileSync(largest.path));
  const f0 = await openPdf(bytes);
  const pages = Math.min(f0.pages, MAX_PAGES);
  const timeIt = async (f: () => Promise<unknown>) => {
    await f();
    const t = performance.now();
    await f();
    return performance.now() - t;
  };
  // each page's call is timed whole on both sides: openPdf and page(n), or operation 160 (which opens the file itself)
  const tsMs = await timeIt(async () => {
    for (let n = 0; n < pages; n++) {
      const f = await openPdf(bytes);
      await f.page(n, { gradients: true });
    }
  });
  const rustMs = await timeIt(async () => {
    for (let n = 0; n < pages; n++) wasm.strict(160, [bytes, n, { gradients: true }, CMAP_TEXTS]);
  });
  console.log(`timing on ${largest.path.slice(SAMPLES.length + 1)} (${(largest.size / 1024).toFixed(0)} KB, ${pages} pages): openPdf + page(n) ${tsMs.toFixed(0)} ms, operation 160 ${rustMs.toFixed(0)} ms`);
}
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${failures} differences in ${seconds} s`);
if (failures > 0) process.exitCode = 1;
