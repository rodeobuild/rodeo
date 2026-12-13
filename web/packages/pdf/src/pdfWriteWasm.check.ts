// Checks the PDF writer's file layout in Rust (vwx/rust/src/pdf_write/write.rs, operation 202, writePdf) against write.ts's writePdfTs,
// to the bit, and exportPdf with the module against exportPdf without it. Run from web/:
//   npx tsx packages/pdf/src/pdfWriteWasm.check.ts
// Made-up pages, images, text fonts and layers (seeded): every version, empty and many pages, names of every kind,
// pictures with and without soft masks, titles with every kind of character, page sides past 14,400 units and the odd
// ones (zero, negative, NaN, infinite). Then exportPdf on a blank drawing with objects, and on the Vectorworks samples
// under ~/Desktop/openvwx-scratch/version-samples/vwx (every PDF_WRITE_STRIDE-th file, default 3), with the module and
// without it. A trap or a difference is a failure. The largest sample and a 100,000-object page are timed warm.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { drawPdf, PDF_VERSIONS, writePdfData, writePdfTs, type PdfParts, type PdfVersion } from "./write.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

let failures = 0;
let compared = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

// ---- made-up files ----------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failing case can be run again. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TITLES = ["", "Plan", "Café – é", "日本語", "emoji 😀", "ctrl\u0007x", "a(b)c\\d", "\tTab", "Ω≈ç√", "x".repeat(300), "\u{1F600}\u0001"];
const SIDES = [0, 0.5, 210, 297, 841, 14399.9, 14400, 14400.5, 28800, 1e6, -5, Number.NaN, Number.POSITIVE_INFINITY];
const NAMES = ["Im1", "Im2", "Im3", "Im9", "Imx", "Im", "I"];
const FONT_NAMES = ["F5", "F6", "F9"];
const TEXTS = ["q\n1 0 0 1 0 0 cm\nQ\n", "0 0 m 10 10 l S\n", "(é) Tj\n", "%%1%%", "%%%%12%%", "/L1 BDC EMC\n", "", "%%0%% %%2%%\n"];

interface Case {
  pages: unknown[];
  images: { dict: string; data: Uint8Array; smask?: { dict: string; data: Uint8Array } }[];
  title: string;
  version: PdfVersion;
  textFonts: { objects: unknown[]; roots: Map<string, number> };
  groups: { id: string; key: string; name: string; order: number }[];
}

function madeUp(seed: number): Case {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
  const nGroups = Math.floor(r() * 4);
  const groups = Array.from({ length: nGroups }, (_, k) => ({
    id: pick(["L0", "L1", "L2", "L1", "layer é", ""]),
    key: `L${k + 1}`,
    order: k,
    name: pick(["Walls", "Dims", "Café", "日本語", "A-101", "", "q(x)", "\u0007", "emoji 😀"]),
  }));
  const nImages = Math.floor(r() * 4);
  const images = Array.from({ length: nImages }, () => {
    const data = Uint8Array.from({ length: Math.floor(r() * 40) }, () => Math.floor(r() * 256));
    const image: Case["images"][number] = { dict: "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8", data };
    if (r() < 0.4) image.smask = { dict: "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8", data: Uint8Array.from([1, 2, 3, 4]) };
    return image;
  });
  const nPages = Math.floor(r() * 5);
  const pages = Array.from({ length: nPages }, () => {
    const states = new Map<string, string>();
    if (r() < 0.5) states.set("GS1", "<< /CA 0.3 /ca 0.3 >>");
    if (r() < 0.3) states.set("GS2", "<< /CA 1 /ca 1 >>");
    const shadings = new Map<string, string>();
    if (r() < 0.3) shadings.set("Sh1", "<< /ShadingType 2 /ColorSpace /DeviceRGB >>");
    const imageNames = NAMES.filter(() => r() < 0.3);
    const fontNames = FONT_NAMES.filter(() => r() < 0.4);
    const groupIds = new Set<string>();
    for (const g of groups) if (r() < 0.5) groupIds.add(g.id);
    if (r() < 0.2) groupIds.add("missing");
    let content = "";
    const nLines = Math.floor(r() * 6);
    for (let k = 0; k < nLines; k++) content += pick(TEXTS);
    return {
      width: pick(SIDES) * (r() < 0.8 ? 1 : 0.5),
      height: pick(SIDES),
      content,
      states,
      shadings,
      images: imageNames,
      fonts: new Set(fontNames),
      groups: groupIds,
    };
  });
  const objects: unknown[] = [
    "<< /Type /Font /Subtype /Type1 /BaseFont /Symbol /ToUnicode %%1%% 0 R >>",
    { data: "/CIDInit /ProcSet findresource begin\n" },
    "<< /Type /Font /Subtype /Type0 /DescendantFonts [%%2%% 0 R] >>",
    { data: "end\n" },
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const roots = new Map<string, number>([
    ["F5", 0],
    ["F6", 2],
  ]);
  return {
    pages,
    images,
    title: pick(TITLES),
    version: pick(PDF_VERSIONS),
    textFonts: { objects: objects.slice(0, Math.floor(r() * 6)), roots },
    groups,
  };
}

function writeBoth(c: Case): { ts: Uint8Array; wasmBytes: unknown } {
  // gather the pages' fields the way write.ts does, then the TypeScript and the module write the same data
  const pages = c.pages as Parameters<typeof writePdfTs>[0];
  const images = c.images as unknown as Parameters<typeof writePdfTs>[1];
  const ts = writePdfTs(pages, images, c.title, c.version, c.textFonts as Parameters<typeof writePdfTs>[4], c.groups as Parameters<typeof writePdfTs>[5]);
  const wasmBytes = wasm.strict(202, writePdfData(pages, images, c.title, c.version, c.textFonts as Parameters<typeof writePdfTs>[4], c.groups as Parameters<typeof writePdfTs>[5]));
  return { ts, wasmBytes };
}

// ---- 1. writePdf on made-up files ---------------------------------------------------------------------

const CASES = Number(process.env.PDF_WRITE_CASES ?? 300);
let sample = 0;
for (let seed = 1; seed <= CASES; seed++) {
  const c = madeUp(seed);
  const { ts, wasmBytes } = writeBoth(c);
  compared++;
  const d = differ(ts, wasmBytes);
  if (d) {
    fail(`made-up file ${seed}: ${d}`);
    if (++sample > 5) break;
  }
}
console.log(`${failures === 0 ? "ok  " : "FAIL"} writePdf: ${CASES} made-up files, module and TypeScript the same to the byte`);

// a string with a lone surrogate is handed to the TypeScript (no module call)
{
  const c = madeUp(7);
  const handed = wasm.call(202, writePdfData(c.pages as never, c.images as never, "\uD800", c.version, c.textFonts as never, c.groups as never));
  console.log(`${handed === NO_WASM ? "ok  " : "FAIL"} a lone surrogate in the title is handed to the TypeScript`);
  if (handed !== NO_WASM) failures++;
}

// ---- 2. the drawn parts of real documents: writePdf with the module and without it -------------------

function blankWithObjects() {
  const s = openVwx(blankDrawing("mm"), "pages.vwx");
  const plan = s.doc.layers()[0].id;
  s.renameLayer(plan, "Plan");
  s.addObject(plan, { kind: "line", a: { x: 0, y: 0 }, b: { x: 2000, y: 0 } });
  s.addObject(plan, { kind: "text", at: { x: 5, y: 5 }, text: "Café 日本語 😀", height: 4 });
  const dims = s.createLayer("Dims", "design", 50);
  s.addObject(dims, { kind: "line", a: { x: 0, y: 500 }, b: { x: 2000, y: 500 } });
  return s.doc;
}

/** The file from the drawn parts, through the module and through the TypeScript: the same bytes or a failure. */
function sameFile(parts: PdfParts, label: string): boolean {
  const [pages, images, title, version, textFonts, groups] = parts;
  const ts = writePdfTs(pages, images, title, version, textFonts, groups);
  const out = wasm.strict(202, writePdfData(pages, images, title, version, textFonts, groups));
  compared++;
  const d = differ(ts, out);
  if (d) fail(`${label}: ${d}`);
  return !d;
}

for (const version of PDF_VERSIONS) {
  const parts = drawPdf(blankWithObjects(), { version, title: "Plan é" });
  const ok = sameFile(parts, `blank drawing ${version}`);
  console.log(`${ok ? "ok  " : "FAIL"} blank drawing with objects, PDF ${version}`);
}

// the Vectorworks samples: every stride-th .vwx file under version-samples/vwx
const SAMPLES = join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.PDF_WRITE_STRIDE ?? 3));
function vwxFiles(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) vwxFiles(p, out);
    else if (name.endsWith(".vwx")) out.push(p);
  }
  return out;
}
const openSample = (path: string) => openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop() ?? "sample.vwx").doc;
let largest: { path: string; size: number } | null = null;
const files = vwxFiles(SAMPLES, []);
let samples = 0;
const failuresBefore = failures;
for (let i = 0; i < files.length; i += stride) {
  const path = files[i];
  let doc: ReturnType<typeof openSample>;
  try {
    doc = openSample(path);
  } catch {
    continue; // a file this reader does not open is not a writer case
  }
  const size = statSync(path).size;
  if (!largest || size > largest.size) largest = { path, size };
  samples++;
  for (const version of ["1.4", "1.6"] as const) sameFile(drawPdf(doc, { version }), `${path} PDF ${version}`);
}
console.log(`${failures === failuresBefore ? "ok  " : "FAIL"} ${samples} Vectorworks samples (stride ${stride}), writePdf the same with the module and the TypeScript`);

// ---- 3. timing: the writer alone, warm, the gathering and the copy in and out included ---------------

function time(fn: () => unknown, runs: number): number {
  fn();
  let best = Infinity;
  for (let k = 0; k < runs; k++) {
    const t = performance.now();
    fn();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}
const timeOn = (parts: PdfParts): { module: number; ts: number } => {
  const [pages, images, title, version, textFonts, groups] = parts;
  return {
    module: time(() => wasm.strict(202, writePdfData(pages, images, title, version, textFonts, groups)), 5),
    ts: time(() => writePdfTs(pages, images, title, version, textFonts, groups), 5),
  };
};
if (largest) {
  const t = timeOn(drawPdf(openSample(largest.path), { version: "1.6" }));
  console.log(`time largest sample (${largest.size} bytes): writePdf module ${t.module.toFixed(2)} ms, TypeScript ${t.ts.toFixed(2)} ms`);
}
// a made-up page of 100,000 objects
{
  const s = openVwx(blankDrawing("mm"), "big.vwx");
  const plan = s.doc.layers()[0].id;
  for (let k = 0; k < 100000; k++) s.addObject(plan, { kind: "line", a: { x: k, y: 0 }, b: { x: k + 1, y: 1 } });
  const t = timeOn(drawPdf(s.doc, { version: "1.6" }));
  console.log(`time page of 100,000 objects: writePdf module ${t.module.toFixed(2)} ms, TypeScript ${t.ts.toFixed(2)} ms`);
}

console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} comparisons, ${failures} failure${failures === 1 ? "" : "s"}`);
if (failures > 0) process.exit(1);
