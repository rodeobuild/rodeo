// Checks dwf.wasm (the Rust in ../rust) against read.ts, dwfW2d.ts and dwfXps.ts: the same pages, drawings, path data or
// error messages, to the bit. Run from web/:
//   npx tsx packages/dwf/src/dwfWasm.check.ts </dev/null
// On DWF and DWFx files made up here (every header, manifest and descriptor shape, W2D streams of every opcode in random
// order, damaged and cut files, XPS pages with path data of random tokens), on path data made of random tokens, on the
// DWF_SAMPLES folder (default: ~/Desktop/openvwx-scratch/version-samples/dwf; its files are counted, never named), on a
// 60,000-polyline sheet, timed, and on an XPS page nested 1,100 deep, which both read with the deep subtree skipped. Set DWF_WASM_ROUNDS for more made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure dwf.wasm
// was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { DxfDrawing } from "@rodeo.build/dxf/read";
import { parseDwf as parseDwfTs, readDwf as readDwfTs } from "./read.ts";
import { parsePathData, parsePathDataTs, WASM_MIN_PATH_CHARS } from "./dwfXps.ts";
import { pathDataOfFlat, type FlatPathData } from "./dwfFlat.ts";
import { parseDwf, parseDwfWasm, readDwf, readDwfWasm, withHidden, withPages, type Raw } from "./index.ts";

type Wire = Parameters<typeof withPages>[0];
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../dwf.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `dwf.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ---------------------------------------------------------------------------------------------------

type Outcome = { model: unknown } | { error: string } | { trap: string };

/** read.ts's (or dwf.wasm's) value, or the message it throws; a trap is its own outcome, so it never matches a value. */
function run(f: () => unknown): Outcome {
  try {
    return { model: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

/** A drawing without its hiddenLayers Sets (dwf.wasm gives none; index.ts adds them), in every object that has one. */
function stripHidden(d: DxfDrawing): unknown {
  const { hiddenLayers: _hidden, layouts, ...rest } = d;
  return layouts ? { ...rest, layouts: layouts.map((l) => ({ ...l, paper: stripHidden(l.paper) })) } : rest;
}

let compared = 0;
let firstDiff = "";
function record(label: string, rust: Outcome, ts: Outcome): void {
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
}

/** readDwf and parseDwf (both modes) of one file, read.ts's against dwf.wasm's. */
function compareFile(file: Uint8Array, label: string): void {
  record(label, run(() => withPages(wasm.strict(1, [file]) as Wire)), run(() => readDwfTs(file)));
  for (const mode of ["sheets", "model"] as const) {
    record(`${label} (${mode})`, run(() => stripHidden(withHidden(wasm.strict(0, [file, mode]) as Raw))), run(() => stripHidden(parseDwfTs(file, mode))));
  }
}

/** How many entities a readDwf outcome holds, for the report. */
const entitiesOf = (o: Outcome): string => ("model" in o ? String((o.model as { pages: { entities: unknown[] }[] }).pages.reduce((n, p) => n + p.entities.length, 0)) : "0");

function comparePath(data: string): void {
  const label = `path data ${JSON.stringify(data.slice(0, 160))}`;
  const ts = run(() => parsePathDataTs(data));
  // a string with an unpaired surrogate can't be encoded for the module (wasm.strict throws, parsePathData gives NO_WASM)
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(data);
  if (!lone) {
    record(`${label} (operation 2)`, run(() => wasm.strict(2, [data])), ts);
    record(`${label} (operation 3, flat, rebuilt)`, run(() => pathDataOfFlat(wasm.strict(3, [data]) as FlatPathData)), ts);
  }
  // parsePathData itself: the module from WASM_MIN_PATH_CHARS characters, the TypeScript below
  record(`${label} (parsePathData)`, run(() => parsePathData(data)), ts);
}

// ---- the bytes the check makes up ------------------------------------------------------------------------------

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const ch = (s: string): number[] => [...enc(s)];
const i16 = (...v: number[]): number[] => v.flatMap((n) => [n & 0xff, (n >> 8) & 0xff]);
const i32 = (...v: number[]): number[] => v.flatMap((n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]);
const cat = (...parts: (number[] | Uint8Array)[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const u8 = (): number => int(256);
const s16 = (): number => int(65536) - 32768;

/** One W2D opcode's bytes (or junk): every opcode dwfW2d.ts reads, with operands that are sometimes wrong. */
function w2dChunk(): number[] {
  const n = int(5);
  switch (int(16)) {
    case 0:
      return [0x03, u8(), u8(), u8(), 255];
    case 1:
      return [0x10, n, ...i16(...Array.from({ length: 2 * n }, s16))];
    case 2:
      return [0x0c, ...i16(s16(), s16(), s16(), s16())];
    case 3:
      return [...ch("v"), 0x0c, ...i16(s16(), s16(), s16(), s16()), ...ch("V")];
    case 4:
      return ch("F");
    case 5:
      return ch("f");
    case 6:
      return [0x12, ...i16(s16(), s16()), ...i16(int(3000))];
    case 7:
      return [...ch("x"), ...i32(s16(), s16()), ...ch('"HI"')];
    case 8:
      return [0x92, ...i32(s16(), s16()), ...i32(int(5000)), ...i16(int(4), 0x4000 * int(4))];
    case 9:
      return [0x17, ...i32(int(2000))];
    case 10:
      return [0x02, n, ...i16(...Array.from({ length: 6 }, s16))];
    case 11:
      return Array.from({ length: int(6) }, u8);
    case 12:
      return ch(pick(["(", "{", "12 -3 4 ", "\n", "z", "Q", "-", "1e"]));
    case 13:
      return [0x99, u8(), u8()];
    case 14:
      return [0x10, 0, ...i16(3, ...Array.from({ length: 6 }, s16))];
    default:
      return [0x0c, ...i16(s16(), s16(), s16(), s16())];
  }
}

const W2D_HEADERS = ["(W2D V06.00)", "(W2D V06.00)", "(W2D V06.01)", "(W2D V07.10)", "(W2D)", "(W2D V0x)", "(W2X V06.00)"];
function w2dBytes(): Uint8Array {
  const parts: number[][] = [ch(pick(W2D_HEADERS))];
  for (let i = int(14); i > 0; i--) parts.push(w2dChunk());
  return cat(...parts);
}

const NUMS = ["0", "1", "-1", "0.00083333", "1e-3", "-0.5", "250", "NaN", "abc", "1000", "0.001", "2.5e2", ""];
const num = (): string => pick(NUMS);
function descriptorXml(href: string): string {
  const units = pick(["in", "mm", "", "px"]);
  const w = pick(["10", "8.5", "0", "-2", "abc", "1e2", "12.5", ""]);
  const h = pick(["8", "11", "0", "x", "210"]);
  const t = rand();
  const transform =
    t < 0.5
      ? Array.from({ length: 16 }, num).join(" ")
      : t < 0.7
        ? Array.from({ length: 15 }, num).join(" ")
        : t < 0.8
          ? ""
          : t < 0.9
            ? "0.00083 0 0 0 0 0.00083 0 0 0 0 1 0 1000 -2000 0 1"
            : "junk 1 2";
  const hrefAttr = pick([href, href.replace(/\//g, "\\"), href + "?x=1", "./" + href, href + " "]);
  const paper = rand() < 0.9 ? `<ePlot:Paper show="true" units="${units}" width="${w}" height="${h}" clip="0 0 10 8"/>` : "";
  const graphic = rand() < 0.9 ? `<ePlot:GraphicResource role="2d streaming graphics" href="${pick([hrefAttr, "other.w2d"])}" transform="${transform}"/>` : "";
  return `<?xml version="1.0"?><ePlot:Page xmlns:ePlot="DWF-ePlot:1.2" version="1.2" name="Test">${paper}<ePlot:Resources>${graphic}</ePlot:Resources></ePlot:Page>`;
}

function manifestXml(folder: string, href: string): string {
  const sheetType = pick(["com.autodesk.dwf.ePlot", "com.autodesk.dwf.ePlot", "ePlot", "com.autodesk.dwf.ePlotGlobal", "com.autodesk.dwf.eModel", "other"]);
  const role = pick(["2d streaming graphics", "2D Streaming Graphics", "graphics", "markup", "3d streaming graphics", "", "2d streaming graphics"]);
  const resources = [`<dwf:Resource dwf:role="${role}" dwf:mime="application/x-w2d" dwf:href="${href}"/>`];
  if (rand() < 0.3) resources.push(`<dwf:Resource dwf:role="markup" dwf:href="${folder}/markup.dwfmarkup"/>`);
  if (rand() < 0.1) resources.push(`<dwf:Resource dwf:role="2d streaming graphics" dwf:href="other.w2d"/>`);
  if (rand() < 0.1) resources.push(`<dwf:Resource dwf:role="2d streaming graphics" dwf:href=""/>`);
  const sections = [
    `<dwf:Section type="${sheetType}" name="${folder}" title="${pick(["Sheet", "", "Plan and Notes"])}"><dwf:Toc>${resources.join("")}</dwf:Toc></dwf:Section>`,
  ];
  if (rand() < 0.3) sections.push(`<dwf:Section type="com.autodesk.dwf.eModel" name="m" title="3D"><dwf:Toc><dwf:Resource dwf:role="3d streaming graphics" dwf:href="m.w3d"/></dwf:Toc></dwf:Section>`);
  if (rand() < 0.1) sections.push(`<dwf:Section type="com.autodesk.dwf.ePlot" name="empty" title="x"/>`);
  const toolkit = pick(["6.0.1.32", "", "6.1"]);
  return `<?xml version="1.0"?><dwf:Manifest xmlns:dwf="DWF-Manifest:6.0"><dwf:Properties><dwf:Property name="DwfToolkitVersion" value="${toolkit}"/></dwf:Properties><dwf:Sections>${sections.join("")}</dwf:Sections></dwf:Manifest>`;
}

/** A DWF 6 file: a header (or none), then a ZIP with a manifest, a descriptor and a W2D, each sometimes missing or misnamed. */
function dwfFile(): Uint8Array {
  const folder = pick(["com.autodesk.dwf.ePlot_a", "sheet", "a/b"]);
  const zipName = `${folder}/sheet.w2d`;
  const href = pick([zipName, zipName.replace(/\//g, "\\"), "./" + zipName, zipName + "?q", "/" + zipName]);
  const files: [string, Uint8Array][] = [];
  if (rand() < 0.95) files.push(["manifest.xml", enc(manifestXml(folder, href))]);
  if (rand() < 0.9) files.push([pick([`${folder}/descriptor.xml`, `${folder}\\descriptor.xml`, "descriptor.xml"]), enc(descriptorXml(href))]);
  if (rand() < 0.95) files.push([pick([zipName, zipName.replace(/\//g, "\\")]), w2dBytes()]);
  const header = pick(["(DWF V06.00)", "(DWF V06.00)", "(DWF V06.01)", "(DWF V05.50)", "(DWF V6.0)", "", "(DWF V06.20)"]);
  let bytes = cat(ch(header), zipFiles(files));
  const r = rand();
  if (r < 0.08) bytes = bytes.slice(0, int(bytes.length));
  else if (r < 0.12) {
    bytes = Uint8Array.from(bytes);
    bytes[int(bytes.length)] = u8();
  } else if (r < 0.14) bytes = cat(ch("junk"), bytes);
  return bytes;
}

const PATH_TOKENS = ["M", "L", "C", "Q", "S", "T", "A", "H", "V", "Z", "F0", "F1", "F", "z", "m", "c", "-", ".", "1", "0", "2.5", "1e2", "1e", "--3", "100000000000000000000000", "0.5", "x", "12", ",", " "];
const FIXED_PATHS = ["M " + "1".repeat(200) + ",0 L 5,5", "M 0,0 L 1." + "0".repeat(100) + "1,2", "M 0,0 C 1,2 3,4 " + "9".repeat(90) + ",6 Z", "M 0,0 L 96,0 L 96,96 Z", "M 0,0 A 50,50 0 0 1 100,0", "M 1,2 C 3,4 5,6 7,8 S 9,10 11,12", "M 0,0 Q 5,5 10,0 T 20,0", "F1 M 0,0 H 5 V 5 Z", "F0 M 0,0 L 1,1 L 2,0 Z", "M 0,0 L 1e2,-.5", "M 0,0 L 1,1 2,2 3,3"];
function pathString(): string {
  if (rand() < 0.5) return pick(FIXED_PATHS);
  return Array.from({ length: int(20) }, () => pick(PATH_TOKENS)).join(pick([" ", ",", "", "  "]));
}

function fpageXml(): string {
  const children: string[] = [];
  for (let i = int(4); i > 0; i--) {
    switch (int(4)) {
      case 0:
        children.push(`<Path Data="${pathString()}" Fill="${pick(["#FF00FF00", "#80112233", "bad", "", "#FF00FF00"])}"/>`);
        break;
      case 1:
        children.push(`<Path Data="${pathString()}" Stroke="#FF000000" StrokeThickness="${pick(["1", "0", "2.5", "x", "1.5"])}"/>`);
        break;
      case 2:
        children.push(`<Canvas Canvas.Left="${pick(["10", "0", "x"])}" Canvas.Top="${pick(["20", "0"])}" RenderTransform="${pick(["1,0,0,1,0,0", "2 0 0 2 1 1", "junk", "0,0,0,0,0,0"])}"><Path Data="${pathString()}" Fill="#FF112233"/></Canvas>`);
        break;
      default:
        children.push(`<Glyphs OriginX="${pick(["0", "5"])}" OriginY="0" FontRenderingEmSize="${pick(["96", "12", "0"])}" UnicodeString="${pick(["Hi", "", "A B"])}" Fill="#FF112233"/>`);
    }
  }
  const width = pick(["96", "816", "0", "-5", "abc"]);
  const height = pick(["96", "1056", "0"]);
  return `<?xml version="1.0" encoding="utf-8"?><FixedPage xmlns="http://schemas.microsoft.com/xps/2005/06" Width="${width}" Height="${height}"><Canvas>${children.join("")}</Canvas></FixedPage>`;
}

/** A DWFx file: an OPC package whose pages are found through a FixedDocumentSequence, a manifest, or by their names. */
function dwfxFile(): Uint8Array {
  const files: [string, Uint8Array][] = [];
  const pages = ["Documents/1/Pages/1.fpage", "Documents/1/Pages/2.fpage"];
  if (rand() < 0.2) files.push(["[Content_Types].xml", enc(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`)]);
  const mode = int(3);
  if (mode === 0) {
    const ref = pick(["Documents/1/FixedDocument.fdoc", "Documents/2/FixedDocument.fdoc", "missing.fdoc"]);
    files.push(["FixedDocumentSequence.fdseq", enc(`<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06"><DocumentReference Source="${ref}"/></FixedDocumentSequence>`)]);
    const src = pick(["Pages/1.fpage", "Pages/2.fpage", "../Pages/2.fpage", "Pages/none.fpage"]);
    files.push(["Documents/1/FixedDocument.fdoc", enc(`<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06"><PageContent Source="${src}"/><PageContent Source="Pages/2.fpage"/></FixedDocument>`)]);
  } else if (mode === 1) {
    files.push([
      "manifest.xml",
      enc(`<dwf:Manifest xmlns:dwf="DWF-Manifest:6.0"><dwf:Sections><dwf:Section type="com.autodesk.dwf.ePlot" name="p" title="${pick(["Page", ""])}"><dwf:Toc><dwf:Resource dwf:role="2d streaming graphics" dwf:href="${pick(pages)}"/></dwf:Toc></dwf:Section></dwf:Sections></dwf:Manifest>`),
    ]);
  }
  for (const p of pages) if (rand() < 0.8) files.push([p, enc(fpageXml())]);
  if (rand() < 0.1) files.push(["Documents/1/Pages/3.fpage", enc(fpageXml())]);
  return zipFiles(files);
}

// ---- the check's own cases: refusals and the shapes made up above -------------------------------------------------

const FIXED_FILES: Uint8Array[] = [
  enc("(DWF V05.50)"),
  enc("(DWF V00.34)\n(Author 'x')"),
  enc("(DWF V06.20)this is not a zip archive"),
  enc("just some text"),
  new Uint8Array(0),
  enc("(DWF V06.00)"),
  zipFiles([["a.txt", enc("x")]]),
  zipFiles([["descriptor.xml", enc("<x/>")]]),
  zipFiles([["[Content_Types].xml", enc("<Types/>")]]),
];
for (const [i, f] of FIXED_FILES.entries()) compareFile(f, `fixed ${i}`);
check(!firstDiff, `the check's own cases read the same (${FIXED_FILES.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (const data of FIXED_PATHS) comparePath(data);
check(!firstDiff, `the fixed path data reads the same (${FIXED_PATHS.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

const rounds = Number(process.env.DWF_WASM_ROUNDS ?? 1);
for (let k = 0; k < 600 * rounds; k++) {
  const file = rand() < 0.75 ? dwfFile() : dwfxFile();
  compareFile(file, `made-up file ${k} (${new TextDecoder("latin1").decode(file.subarray(0, 60))})`);
}
check(!firstDiff, `${(600 * rounds).toLocaleString("en")} made-up DWF and DWFx files, whole and damaged, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (let k = 0; k < 3000 * rounds; k++) comparePath(pathString());
check(!firstDiff, `${(3000 * rounds).toLocaleString("en")} made-up path data strings read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// long path data, past WASM_MIN_PATH_CHARS, so parsePathData takes the module: valid curves and arcs of every kind, and
// tokens that end a path early; plus unpaired and paired surrogates, which the module reads as code points
const LONG_TOKENS = ["M 1.5,2", "L 3,4", "C 1,2 3,4 5,6", "Q 1,1 2,2", "H 7", "V 8", "A 5 5 0 1 0 9 9", "Z", "F0", "F1", "l 1 1", "c 1,1 2,2 3,3", "h2", "z", "L 1e308,-1e-5", "A 0 0 0 0 0 1 1", "S 4 4 5 5", "T 9 9"];
for (let k = 0; k < 12 * rounds; k++) {
  const n = 900 + int(300);
  const long = Array.from({ length: n }, () => pick(LONG_TOKENS)).join(" ");
  comparePath(long);
  comparePath(`M 0,0 ${"L 1,1 ".repeat(n)}\u{1F600} L 2,2 Z`);
  comparePath(`${"L 3,4 ".repeat(n)}\uD800 L 5,5`);
}
check(!firstDiff, `${12 * rounds} long made-up path data strings (past ${WASM_MIN_PATH_CHARS.toLocaleString("en")} characters) read the same, with paired and lone surrogates${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

{
  // a long path of curves, timed: parsePathData's TypeScript against the module's flat answer, each a best of 5 warm
  const curves = Array.from({ length: 4000 }, (_, i) => `C ${i % 97},${i % 13} ${i % 31},${i % 7} ${(i * 3) % 101},${(i * 5) % 89}`).join(" ");
  const ts = parsePathDataTs(curves);
  const best = (f: () => unknown): number => {
    let m = Infinity;
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      f();
      m = Math.min(m, performance.now() - t0);
    }
    return m;
  };
  const tsMs = best(() => parsePathDataTs(curves));
  const rsMs = best(() => pathDataOfFlat(wasm.strict(3, [curves]) as FlatPathData));
  check(differ(pathDataOfFlat(wasm.strict(3, [curves]) as FlatPathData), ts) === "", `a path of 4,000 curves (${curves.length.toLocaleString("en")} characters) reads the same: TypeScript ${tsMs.toFixed(2)} ms, dwf.wasm ${rsMs.toFixed(2)} ms, warm`);
}

// ---- the public samples, counted by name's absence -----------------------------------------------------------------

const folder = process.env.DWF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/dwf`;
if (existsSync(folder)) {
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) out.push(...walk(path));
      else if (/\.dwfx?$/i.test(name)) out.push(path);
    }
    return out;
  };
  const files = walk(folder);
  for (const [i, f] of files.entries()) compareFile(new Uint8Array(readFileSync(f)), `sample ${i}`);
  check(!firstDiff, `${files.length} public DWF and DWFx samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no DWF sample folder; samples not compared");

// ---- big, timed ----------------------------------------------------------------------------------------------------

{
  const n = 60000;
  const parts: number[][] = [ch("(W2D V06.00)")];
  for (let i = 0; i < n; i++) parts.push([0x10, 2, ...i16((i % 7) - 3, (i % 5) - 2, 10, 10)]);
  const w2d = cat(...parts);
  const manifest = `<dwf:Manifest xmlns:dwf="DWF-Manifest:6.0"><dwf:Sections><dwf:Section type="com.autodesk.dwf.ePlot" name="big" title="Big"><dwf:Toc><dwf:Resource dwf:role="2d streaming graphics" dwf:href="big/sheet.w2d"/></dwf:Toc></dwf:Section></dwf:Sections></dwf:Manifest>`;
  const descriptor = `<ePlot:Page xmlns:ePlot="DWF-ePlot:1.2"><ePlot:Paper units="in" width="10" height="8"/><ePlot:Resources><ePlot:GraphicResource role="2d streaming graphics" href="big/sheet.w2d" transform="0.00083333 0 0 0 0 0.00083333 0 0 0 0 1 0 0 0 0 1"/></ePlot:Resources></ePlot:Page>`;
  const big = cat(ch("(DWF V06.00)"), zipFiles([["manifest.xml", enc(manifest)], ["big/descriptor.xml", enc(descriptor)], ["big/sheet.w2d", w2d]]));
  console.log(`     big sheet: ${big.length} bytes, TypeScript ${"model" in run(() => readDwfTs(big)) ? "reads it" : "refuses it"}`);
  // each side twice, the faster run reported: the first call pays for JIT and the module's memory
  const timed = (f: () => Outcome): [Outcome, number] => {
    let best = Infinity;
    let out: Outcome = { error: "not run" };
    for (let k = 0; k < 2; k++) {
      const t0 = performance.now();
      out = f();
      best = Math.min(best, performance.now() - t0);
    }
    return [out, best];
  };
  const [ts, tsMs] = timed(() => run(() => readDwfTs(big)));
  const [rust, rustMs] = timed(() => run(() => withPages(wasm.strict(1, [big]) as Wire)));
  record("big sheet", rust, ts);
  check(differ(rust, ts) === "" && "model" in ts, `a ${big.length.toLocaleString("en")} byte sheet of ${n.toLocaleString("en")} polylines reads the same (${entitiesOf(ts)} entities): TypeScript ${tsMs.toFixed(0)} ms, dwf.wasm ${rustMs.toFixed(0)} ms${"model" in ts ? "" : ` (both refused it: ${JSON.stringify(ts)})`}`);
}

// ---- deep nesting traps in Rust on purpose and reads in TypeScript --------------------------------------------------

{
  const deep = `<FixedPage xmlns="http://schemas.microsoft.com/xps/2005/06" Width="96" Height="96">${"<Canvas>".repeat(1100)}${"</Canvas>".repeat(1100)}</FixedPage>`;
  const file = zipFiles([["Pages/1.fpage", enc(deep)]]);
  const rust = run(() => withPages(wasm.strict(1, [file]) as Wire));
  const ts = run(() => readDwfTs(file));
  check(differ(rust, ts) === "", "an XPS page nested 1,100 deep reads the same in dwf.wasm and read.ts: the deep subtree is skipped in both");
  const viaIndex = run(() => readDwfWasm(file));
  check(differ(viaIndex, ts) === "", "the same page, read through the module, reads as read.ts reads it");
}

// ---- the module's readers (readDwfWasm, parseDwfWasm) against read.ts; index.ts's readers are read.ts's, module or not ----

{
  const probes = Array.from({ length: 60 }, (_, i) => (i % 2 ? dwfFile() : dwfxFile()));
  let orderOk = true;
  let hiddenOk = true;
  let valuesOk = true;
  for (const f of probes) {
    const ra = run(() => parseDwfWasm(f));
    const rb = run(() => parseDwfTs(f));
    if (!("model" in ra) || !("model" in rb)) {
      if (differ(ra, rb)) valuesOk = false;
      continue;
    }
    const a = ra.model as DxfDrawing;
    const b = rb.model as DxfDrawing;
    if (JSON.stringify(Object.keys(a)) !== JSON.stringify(Object.keys(b))) orderOk = false;
    if (a.layouts) for (const l of a.layouts) if (!(l.paper.hiddenLayers instanceof Set)) hiddenOk = false;
    if (!(a.hiddenLayers instanceof Set)) hiddenOk = false;
    if (differ(run(() => stripHidden(a)), run(() => stripHidden(b)))) valuesOk = false;
  }
  check(orderOk && hiddenOk && valuesOk, "parseDwfWasm through dwf.wasm gives read.ts's drawing: its keys in the same order, a hiddenLayers Set in each drawing, and the same values");
}
{
  const sample = dwfFile();
  const dwfx = dwfxFile();
  await wasm.use(null);
  check(wasm.call(1, [sample]) === NO_WASM && wasm.call(0, [sample, "sheets"]) === NO_WASM, "with no module, dwf.wasm gives no value and read.ts does the work");
  check(differ(run(() => readDwf(dwfx)), run(() => readDwfTs(dwfx))) === "" && differ(run(() => stripHidden(parseDwf(sample))), run(() => stripHidden(parseDwfTs(sample)))) === "", "with no module, readDwf and parseDwf are read.ts's");
}

console.log(`\n${compared.toLocaleString("en")} comparisons`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
