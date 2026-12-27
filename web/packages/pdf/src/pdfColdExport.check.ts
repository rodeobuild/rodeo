// Checks the cold one-shot routes (vwx/rust/src/pdf_write/gather.rs, operations 1096 export_once_op and 1097
// layers_page_once_op, through vwx's heldModel.ts callOnce) against the TypeScript, to the byte: exportPdf (drawPdf then
// writePdfTs, notes included) by exportPdfHeld, and layersPage by layersPageHeld. A cold drawing is one with no copy of
// it open in the module (Model.heldMirrorIfOpen() is null): its records go over for one call, the module builds the typed
// index for that call and frees it, so after each call the module keeps nothing (wasm.held() unchanged, no mirror).
// Run from web/:
//   node --expose-gc --import tsx packages/pdf/src/pdfColdExport.check.ts
// Made-up drawings (every shape kind addObject makes, pictures, text in many scripts), each cold and exported with the
// versions and options a drawing's exports take (layers asked for, an unknown one, hidden classes, paper, title, saved
// views, hidden objects), then layersPage with its layer lists and scales. Then the Vectorworks samples under
// ~/Desktop/openvwx-scratch/version-samples: a sample the TypeScript reader refuses (openVwx or drawPdf throws) is skipped,
// and so is one with viewport graphics (the TypeScript writes those, as the held routes do). The module must answer every
// other cold call: a null where it should answer is a failure. Timed: 100, 10,000 and 100,000 made-up objects and the
// public samples, the TypeScript (its object index built, as the editor's is) against the cold module (no copy open
// before each call; each call makes its own).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/vwx/wasm";
import type { Model } from "@rodeo.build/vwx/model";
import { isPlacedPdf } from "@rodeo.build/vwx/placedPdf";
import type { Rec } from "@rodeo.build/vwx/records";
import type { ObjectInfo, VwxDocument } from "@rodeo.build/vwx/types";
import { drawPdf, exportPdfHeld, layersPage, layersPageHeld, PDF_VERSIONS, writePdfTs, type DrawnPage, type PdfOptions, type PdfView } from "./write.ts";

await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));

let failures = 0;
let answered = 0;
let skipped = 0;
let handed = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 40) console.log(`FAIL ${what}`);
};

/** The module holds nothing of the drawing: no copy open, and the module's kept count as it was before the call. */
function keptNothing(doc: Model, keptBefore: number): boolean {
  return doc.heldMirrorIfOpen() === null && wasm.held() === keptBefore;
}

/** exportPdf in TypeScript: its bytes and notes, or the error it throws (null for a drawing the TypeScript can't write). */
function viaTs(doc: VwxDocument, opts: PdfOptions): { bytes: Uint8Array; notes: string[] } | { error: string } {
  const notes: string[] = [];
  try {
    return { bytes: writePdfTs(...drawPdf(doc, { ...opts, notes })), notes };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/**
 * One cold export on `make()`'s drawing (a fresh drawing each time, so no copy is open): the module's bytes and notes against
 * the TypeScript's. `expectAnswer` false (a drawing the module hands over by design) only counts it.
 */
function coldExport(what: string, make: () => VwxDocument, opts: PdfOptions, expectAnswer = true): void {
  const want = viaTs(make(), opts);
  if ("error" in want) {
    // the TypeScript's own refusal (an unknown layer id): the module must refuse the same way, so it is compared as an error
    const doc = make() as Model;
    const kept = wasm.held();
    const notes: string[] = [];
    let got: unknown;
    try {
      got = exportPdfHeld(doc, { ...opts, notes });
    } catch (e) {
      if ((e as Error).message === want.error && keptNothing(doc, kept)) skipped++;
      else fail(`${what}: the module threw ${(e as Error).message}, the TypeScript ${want.error}`);
      return;
    }
    if (got !== null) fail(`${what}: the TypeScript threw ${want.error}, the module answered`);
    else skipped++;
    return;
  }
  const doc = make() as Model;
  const kept = wasm.held();
  const notes: string[] = [];
  const got = exportPdfHeld(doc, { ...opts, notes });
  if (got === null) {
    if (expectAnswer) fail(`${what}: the module did not answer the cold export`);
    handed++;
    return;
  }
  if (!keptNothing(doc, kept)) fail(`${what}: the module kept a copy of the drawing after the cold export`);
  answered++;
  const diff = differ(want.bytes, got);
  if (diff) fail(`${what}: ${diff}`);
  if (JSON.stringify(notes) !== JSON.stringify(want.notes)) fail(`${what}: notes ${JSON.stringify(notes)} against ${JSON.stringify(want.notes)}`);
}

/** The document with its module's routes turned off: the TypeScript makes the page (layersPage then draws it). */
function tsOnly(doc: VwxDocument): VwxDocument {
  return new Proxy(doc, {
    get(target, prop) {
      if (prop === "layersPageHeld" || prop === "exportPdfHeld" || prop === "warmHeldExport") return undefined;
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** The first place two texts differ, shown with a little of each. */
function firstDiff(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `at ${i} of ${a.length}/${b.length}: ${JSON.stringify(a.slice(Math.max(0, i - 60), i + 60))} against ${JSON.stringify(b.slice(Math.max(0, i - 60), i + 60))}`;
}

/** The first difference between two pages (the TypeScript's first), or null when they are the same. */
function pageDiff(a: DrawnPage | null, b: DrawnPage | null): string | null {
  if (a === null || b === null) return a === b ? null : `${a === null ? "nothing" : "a page"} against ${b === null ? "nothing" : "a page"}`;
  if (!Object.is(a.width, b.width) || !Object.is(a.height, b.height)) return `size ${b.width}x${b.height} against ${a.width}x${a.height}`;
  if (a.content !== b.content) return `the content differs ${firstDiff(b.content, a.content)}`;
  if (!(b.states instanceof Map) || !(b.fonts instanceof Map) || !(b.pictures instanceof Map)) return "a page's maps are not Maps";
  if (!Object.is(a.images, b.images)) return `${b.images} images against ${a.images}`;
  return differ(a, b, "page") || null;
}

/** One cold layersPage: the module's page against the TypeScript's, the module having answered (undefined is a hand-over). */
function coldPage(what: string, make: () => VwxDocument, ids: string[], scale: number, expectAnswer = true): void {
  const want = layersPage(tsOnly(make()), ids, scale);
  const doc = make() as Model;
  const kept = wasm.held();
  let got: DrawnPage | null | undefined;
  try {
    got = layersPageHeld(doc, ids, scale);
  } catch (e) {
    fail(`${what}: the module threw ${(e as Error).message}`);
    return;
  }
  if (got === undefined) {
    if (expectAnswer) fail(`${what}: the module did not answer the cold page`);
    handed++;
    return;
  }
  if (!keptNothing(doc, kept)) fail(`${what}: the module kept a copy of the drawing after the cold page`);
  answered++;
  const d = pageDiff(want, got);
  if (d) fail(`${what}: ${d}`);
}

/** withoutHidden's view for the check: objects() leaves the hidden ones out, and the ids go with the module's calls. */
function withHidden(doc: VwxDocument, hidden: Set<string>): VwxDocument {
  const known = new Map<string, boolean>();
  const isHidden = (o: ObjectInfo): boolean => {
    let v = known.get(o.id);
    if (v === undefined) {
      const parent = o.parentId === null ? null : doc.object(o.parentId);
      v = hidden.has(o.id) || (parent !== null && isHidden(parent));
      known.set(o.id, v);
    }
    return v;
  };
  return new Proxy(doc, {
    get(target, prop) {
      if (prop === "objects") return (layerId: string) => target.objects(layerId).filter((o) => !isHidden(o));
      if (prop === "exportHiddenIds") return [...hidden];
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

// ---- made-up drawings ---------------------------------------------------------------------------------------------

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

const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
const TEXTS = ["Room 1", "Café façade & <b>", "Ωμέγα", "Лестница", "トイレ", "厕所 洗手间", "مطبخ", "👍 ok", "two\nlines\r\nthree", "", "  "];

/** The same drawing every time for a seed (the generator is seeded), so a fresh copy is a cold one. */
function madeUp(seed: number, n: number): EditSession {
  const r = rng(seed);
  const s = openVwx(blankDrawing(seed % 2 ? "mm" : "ftin"), `cold-${seed}.vwx`);
  const layer = s.doc.layers()[0]!.id;
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const p = () => ({ x: (r() - 0.5) * 2000, y: (r() - 0.5) * 2000 });
  for (let k = 0; k < n; k++) {
    const at = p();
    const kind = Math.floor(r() * 10);
    const attrs = {
      penFore: Math.floor(r() * 256),
      fillFore: Math.floor(r() * 256),
      fillBack: Math.floor(r() * 256),
      fillPattern: pick([0, 1, 2, 5, 9]),
      lineWeight: pick([0, 1, 7, 50, 200]),
      penOpacity: pick([100, 100, 50, 0]),
      fillOpacity: pick([100, 100, 30, 0]),
    };
    try {
      if (kind === 0) s.addObject(layer, { kind: "line", a: at, b: p() }, undefined, attrs);
      else if (kind === 1) s.addObject(layer, { kind: "rect", x0: at.x, y0: at.y, x1: at.x + r() * 300, y1: at.y + r() * 200 }, undefined, attrs);
      else if (kind === 2) s.addObject(layer, { kind: "roundrect", x0: at.x, y0: at.y, x1: at.x + 100, y1: at.y + 60, rx: 10, ry: 5 }, undefined, attrs);
      else if (kind === 3) s.addObject(layer, { kind: "polygon", points: [at, p(), p(), p()], closed: r() < 0.5 }, undefined, attrs);
      else if (kind === 4) s.addObject(layer, { kind: "polyline", points: [at, p(), p(), p(), p()], closed: r() < 0.5, smooth: r() < 0.3 }, undefined, attrs);
      else if (kind === 5) s.addObject(layer, { kind: "arc", center: at, radius: 1 + r() * 200, ...(r() < 0.3 ? { radiusY: 50 } : {}), startAngle: r() * 360, sweepAngle: pick([360, 90, -45, 270]) }, undefined, attrs);
      else if (kind === 6) s.addObject(layer, { kind: "text", at, text: pick(TEXTS), height: 1 + r() * 20, hAlign: pick([1, 2, 3]), angle: pick([0, 0, 30, 90]) }, undefined, attrs);
      else if (kind === 7) s.addObject(layer, { kind: "image", x0: at.x, y0: at.y, x1: at.x + 40, y1: at.y + 30, bytes: PNG, mime: "image/png", width: 1, height: 1 });
      else if (kind === 8) s.addObject(layer, { kind: "image", x0: at.x, y0: at.y, x1: at.x + 40, y1: at.y + 30, bytes: Uint8Array.of(0xff, 0xd8, 1, 2, 3), mime: "image/jpeg", width: 2, height: 2 });
      else s.addObject(layer, { kind: "locus", at });
    } catch {
      // a shape addObject refuses (an image it can't read): left out of the drawing
    }
  }
  return s;
}

/** The options a made-up drawing's exports are asked with: every version, layers, unknown layers, classes, paper, views. */
function optionsOf(doc: Model): [string, PdfOptions][] {
  const layers = doc.layers();
  const ids = layers.map((l) => l.id);
  const out: [string, PdfOptions][] = PDF_VERSIONS.map((version) => [version, { version }]);
  out.push(["default", {}]);
  out.push(["every layer, 1.4", { version: "1.4", layerIds: ids }]);
  out.push(["no layers", { layerIds: [] }]);
  out.push(["an unknown layer", { layerIds: [ids[0] ?? "x", "no such layer"] }]);
  out.push(["hidden classes", { includeHiddenClasses: true }]);
  out.push(["A4 paper, 1.5, a title", { version: "1.5", pageSize: { width: 210, height: 297 }, title: "Plan (é) \\ v2" }]);
  const classes = doc.classes();
  const shown = new Map<number, "visible" | "hidden" | "grayed">();
  if (classes[1]) shown.set(classes[1].index, "hidden");
  if (classes[2]) shown.set(classes[2].index, "grayed");
  const views: PdfView[] = [
    { layers: ids.map((id, k) => ({ id, ghosted: k % 2 === 1 })), classes: shown, box: { x0: -5000, y0: -5000, x1: 5000, y1: 5000 }, scale: 50 },
    { layers: ids.slice(0, 1).map((id) => ({ id, ghosted: false })), classes: new Map(), box: { x0: 0, y0: 0, x1: 0, y1: 10 }, scale: 1 },
  ];
  out.push(["views", { views }]);
  return out;
}

const SEEDS = Number(process.env.PDF_COLD_SEEDS ?? 30);
let before = failures;
for (let seed = 1; seed <= SEEDS; seed++) {
  const make = (): VwxDocument => madeUp(seed, 5 + (seed % 7) * 9).doc;
  const doc0 = make() as Model;
  for (const [name, opts] of optionsOf(doc0)) coldExport(`made-up ${seed} ${name}`, make, opts);
  // the layer hidden in the file: its objects are cut before the module packs them (Model.recordsForDrawn), and the export draws none
  if (seed % 4 === 0) {
    const hide = (): VwxDocument => {
      const s = madeUp(seed, 5 + (seed % 7) * 9);
      s.setLayerVisibility(s.doc.layers()[0]!.id, "hidden");
      return s.doc;
    };
    coldExport(`made-up ${seed} layer hidden`, hide, {});
    coldExport(`made-up ${seed} layer hidden, 1.4, drawn by id`, hide, { version: "1.4", layerIds: doc0.layers().map((l) => l.id) });
    coldPage(`made-up ${seed} layer hidden, page`, hide, doc0.layers().map((l) => l.id), 1);
  }
  // hidden objects: every 5th object, and every 3rd child (its parent's hiding follows the children), as withoutHidden hides them
  if (seed % 3 === 0) {
    const hidden = new Set(doc0.layers().flatMap((l) => doc0.objects(l.id)).filter((o, k) => k % 5 === 0 || (o.parentId !== null && k % 3 === 0)).map((o) => o.id));
    coldExport(`made-up ${seed} hidden`, () => withHidden(make(), hidden), { version: "1.6" });
    coldExport(`made-up ${seed} hidden, 1.4`, () => withHidden(make(), hidden), { version: "1.4" });
  }
  const ids = doc0.layers().map((l) => l.id);
  for (const [name, list] of [
    ["every layer", ids],
    ["reversed, one twice", [...ids].reverse().concat(ids.slice(0, 1))],
    ["no layers", []],
    ["an unknown layer", [ids[0] ?? "x", "no such layer"]],
  ] as const) {
    for (const scale of [1, 50]) coldPage(`made-up ${seed} page ${name} at 1:${scale}`, make, [...list], scale);
  }
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${SEEDS} made-up drawings, cold exports and pages`);

// the module not in use: the TypeScript writes it (no answer, nothing kept)
{
  before = failures;
  const doc = madeUp(3, 10).doc as Model;
  await wasm.use(null);
  if (exportPdfHeld(doc, {}) !== null) fail("the module not in use, and the cold export answered");
  if (layersPageHeld(doc, doc.layers().map((l) => l.id), 1) !== undefined) fail("the module not in use, and the cold page answered");
  await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));
  if (!wasm.inUse()) fail("the module did not come back after the swap");
  console.log(`${failures === before ? "ok  " : "FAIL"} the module not in use: the TypeScript writes the export and the page`);
}

// ---- the Vectorworks samples --------------------------------------------------------------------------------------

const ROOT = join(process.env.HOME ?? "/Users/cal", "Desktop/openvwx-scratch/version-samples");
const stride = Math.max(1, Number(process.env.PDF_COLD_STRIDE ?? 1));
function vwxFiles(dir: string, out: string[]): string[] {
  let names: string[] = [];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const name of names) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) vwxFiles(p, out);
    else if (name.endsWith(".vwx")) out.push(p);
  }
  return out;
}
const files = [...vwxFiles(join(ROOT, "vwx"), []), ...vwxFiles(join(ROOT, "vwx-rosetta/files"), [])];
before = failures;
let samples = 0;
for (let i = 0; i < files.length; i += stride) {
  const path = files[i]!;
  const name = path.split("/").slice(-2).join("/");
  const load = (): Model | null => {
    try {
      return openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop() ?? "sample.vwx").doc as Model;
    } catch {
      return null;
    }
  };
  const probe = load();
  // a file the TypeScript reader refuses (the local VW 2008 sample among them), or whose TypeScript export throws: skipped
  if (probe === null || "error" in viaTs(probe, {})) {
    skipped++;
    continue;
  }
  samples++;
  // a PDF page placed in it is drawn by the TypeScript, so the module hands over what it reaches one in
  const answers = !(probe as unknown as { recs: Rec[] }).recs.some((r) => r.type === 86 && isPlacedPdf(r));
  coldExport(`${name} default`, () => load()!, {}, answers);
  coldExport(`${name} 1.4`, () => load()!, { version: "1.4" }, answers);
  coldPage(`${name} page`, () => load()!, probe.layers().filter((l) => l.visibility !== "hidden").map((l) => l.id), 1, answers);
  // hidden layers and sheets: every layer drawn (nothing cut), one hidden layer alone, no layer, a view of a hidden layer; then each
  // sheet alone, which draws the design layers its viewports show (hidden or not) with it, so their objects must stay
  const info = probe.layers();
  const all = info.map((l) => l.id);
  const hidden = info.filter((l) => l.visibility === "hidden").map((l) => l.id);
  if (hidden.length > 0) {
    coldExport(`${name} every layer`, () => load()!, { layerIds: all }, answers);
    coldExport(`${name} hidden layer alone`, () => load()!, { layerIds: [hidden[0]!] }, answers);
    coldExport(`${name} no layer`, () => load()!, { layerIds: [] }, answers);
    coldPage(`${name} page every layer`, () => load()!, all, 1, answers);
    // each layer alone: a design layer drawn with a design-layer viewport onto a hidden one draws that one too
    for (const l of info) coldExport(`${name} layer ${l.name} alone`, () => load()!, { layerIds: [l.id] }, answers);
    const box = { x0: -1e7, y0: -1e7, x1: 1e7, y1: 1e7 };
    coldExport(`${name} a view of a hidden layer`, () => load()!, { views: [{ layers: [{ id: hidden[0]!, ghosted: false }], classes: new Map(), box, scale: 1 }] }, answers);
  }
  for (const sheet of info.filter((l) => l.kind === "sheet")) {
    coldExport(`${name} sheet ${sheet.name}`, () => load()!, { layerIds: [sheet.id] }, answers);
    coldPage(`${name} sheet ${sheet.name} page`, () => load()!, [sheet.id], 1, answers);
  }
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${samples} Vectorworks samples (${skipped} skipped: the TypeScript reader or writer refuses them)`);

// ---- timing and the kept count -------------------------------------------------------------------------------------

const gc = (globalThis as { gc?: () => void }).gc;
function best(n: number, f: () => void): number {
  let b = Infinity;
  for (let k = 0; k < n; k++) {
    gc?.();
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}

function timing(name: string, make: () => Model): void {
  // the TypeScript with its object index built (the editor has drawn the drawing), best of 3
  const a = make();
  for (const l of a.layers()) a.objects(l.id);
  const ts = best(3, () => writePdfTs(...drawPdf(a, {})));
  // the module cold: each call on a drawing with no copy open (the copy, and the index, made and freed by the call)
  const b = make();
  const bytesOf = (): number => wasm.held();
  const kept = bytesOf();
  let answered = true;
  const cold = best(3, () => {
    if (exportPdfHeld(b, {}) === null) answered = false;
  });
  const keptAfter = bytesOf();
  const objects = a.layers().reduce((n, l) => n + a.objects(l.id).length, 0);
  console.log(
    `| ${name} | ${objects.toLocaleString("en")} | ${ts.toFixed(2)} | ${answered ? cold.toFixed(2) : "handed"} | ${(ts / cold).toFixed(2)} | ${kept} -> ${keptAfter} |`,
  );
}
console.log("| drawing | objects | TypeScript export, index built, ms | module cold export, ms | TypeScript / module cold | module kept bytes before -> after |");
console.log("|---|---|---|---|---|---|");
for (const path of vwxFiles(join(ROOT, "vwx"), [])) {
  let ok = true;
  try {
    openVwx(new Uint8Array(readFileSync(path)), "t.vwx");
  } catch {
    ok = false;
  }
  if (ok) timing(path.split("/").slice(-1)[0]!, () => openVwx(new Uint8Array(readFileSync(path)), "t.vwx").doc as Model);
}
for (const n of [100, 10000, 100000]) {
  const make = (): Model => {
    const s = openVwx(blankDrawing("mm"), "big.vwx");
    const plan = s.doc.layers()[0]!.id;
    for (let k = 0; k < n; k++) {
      if (k % 10 === 0) s.addObject(plan, { kind: "text", text: "Room " + k, at: { x: k, y: 0 }, height: 4 });
      else if (k % 10 === 1) s.addObject(plan, { kind: "rect", x0: k, y0: 0, x1: k + 0.5, y1: 2 });
      else s.addObject(plan, { kind: "line", a: { x: k, y: 0 }, b: { x: k + 1, y: 1 } });
    }
    return s.doc as Model;
  };
  timing(`made-up, ${n.toLocaleString("en")} objects`, make);
}

console.log(`${failures === 0 ? "ok" : "FAIL"}: ${answered} cold answers compared, ${handed} handed to the TypeScript, ${skipped} skipped, ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
