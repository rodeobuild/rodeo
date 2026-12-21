// Checks exportPdf made by vwx.wasm from its own copy of the drawing (vwx/rust/src/pdf_write/gather.rs, operation
// 1113, Model.exportPdfHeld) against exportPdf in TypeScript (drawPdf then writePdfTs), to the byte, notes included.
// Run from web/:
//   node --expose-gc --import tsx packages/pdf/src/pdfHeldExport.check.ts
// Made-up drawings (every shape kind addObject makes, attributes of every fill and pen, see-through, pictures drawn and
// left out, text in every script the writer sets and some it can't, Chinese and Japanese), each exported with every
// version and option (layers asked for, a repeat and an unknown one, hidden classes, paper, title, saved views with
// classes and ghosted layers), then edited (the copy kept in step) and exported again. Then the Vectorworks samples
// under ~/Desktop/openvwx-scratch/version-samples (vwx and vwx-rosetta, every PDF_HELD_STRIDE-th file, default 1).
// A difference is a failure; a hand-over is counted (the TypeScript answers it). Timed: the largest sample and a
// 100,000-object drawing, the TypeScript (its object index built, as the editor's is) against the module cold (its
// copy and index made on the call) and warm.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/vwx/wasm";
import type { Model } from "@rodeo.build/vwx/model";
import type { EditSession, ObjectInfo } from "@rodeo.build/vwx/types";
import { drawPdf, exportPdf, exportPdfHeld, PDF_VERSIONS, warmExportPdf, writePdfTs, type PdfOptions, type PdfView } from "./write.ts";


/** The warm-up runs in steps, each after a paint in the editor (warmWhileAsking); a check runs them all at once. */
function warmAll(first: () => unknown): void {
  let next = first();
  while (typeof next === "function") next = (next as () => unknown)();
}

await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));

// HELD_REASONS=1: each hand-over's reason (the module's to_typescript text), counted by reason and by drawing, printed
// at the end. The held export's operation (1113) runs strict here so the reason is kept; call's NO_WASM otherwise.
const REASONS = process.env.HELD_REASONS === "1";
const reasons = new Map<string, Map<string, number>>();
let lastReason: string | null = null;
if (REASONS) {
  const call = wasm.call.bind(wasm);
  (wasm as { call: typeof wasm.call }).call = (op, input, options) => {
    if (op !== 1113) return call(op, input, options);
    try {
      return wasm.strict(op, input, options);
    } catch (e) {
      if (!(e instanceof HandedToTypeScript)) throw e;
      lastReason = e.message;
      return NO_WASM;
    }
  };
}
function noteReason(what: string): void {
  if (!REASONS) return;
  const why = lastReason ?? "(no reason: handed before the module)";
  const drawing = what.split(" ").slice(0, what.startsWith("made-up") ? 2 : 1).join(" ");
  const m = reasons.get(why) ?? new Map<string, number>();
  m.set(drawing, (m.get(drawing) ?? 0) + 1);
  reasons.set(why, m);
}

let failures = 0;
let compared = 0;
let handed = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 40) console.log(`FAIL ${what}`);
};

/** exportPdf in TypeScript: its bytes and notes, or the error it throws. */
function viaTs(doc: Model, opts: PdfOptions): { bytes: Uint8Array; notes: string[] } | { error: string } {
  const notes: string[] = [];
  try {
    const bytes = writePdfTs(...drawPdf(doc, { ...opts, notes }));
    return { bytes, notes };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Both ways on one drawing and options. */
function same(what: string, doc: Model, opts: PdfOptions, ref: Model = doc): void {
  const want = viaTs(ref, opts);
  const notes: string[] = [];
  lastReason = null;
  let got: Uint8Array | null;
  try {
    got = exportPdfHeld(doc, { ...opts, notes }, true);
  } catch (e) {
    // the TypeScript's own error, in its words (an unknown layer id): answered the same
    if ("error" in want && e instanceof Error && !(e instanceof WebAssembly.RuntimeError) && e.message === want.error) {
      compared++;
      return;
    }
    fail(`${what}: the module threw ${(e as Error).message}${"error" in want ? ` (the TypeScript: ${want.error})` : ""}`);
    return;
  }
  if (got === null) {
    handed++;
    noteReason(what);
    return;
  }
  if ("error" in want) {
    fail(`${what}: the TypeScript threw ${want.error}, the module answered`);
    return;
  }
  compared++;
  const diff = differ(want.bytes, got);
  if (diff) fail(`${what}: ${diff}`);
  if (JSON.stringify(notes) !== JSON.stringify(want.notes)) fail(`${what}: notes ${JSON.stringify(notes)} against ${JSON.stringify(want.notes)}`);
}

/** Every version, and the options a drawing's layers and classes give. */
function variants(doc: Model): [string, PdfOptions][] {
  const layers = doc.layers();
  const ids = layers.map((l) => l.id);
  const design = layers.filter((l) => l.kind === "design").map((l) => l.id);
  const out: [string, PdfOptions][] = PDF_VERSIONS.map((version) => [version, { version }]);
  out.push(["default", {}]);
  out.push(["every layer", { version: "1.7", layerIds: ids }]);
  out.push(["every layer, 1.4", { version: "1.4", layerIds: ids }]);
  if (design.length > 0) out.push(["design layers reversed, one twice", { layerIds: [...design].reverse().concat(design[0]!) }]);
  out.push(["no layers", { layerIds: [] }]);
  out.push(["an unknown layer", { layerIds: [ids[0] ?? "x", "no such layer"] }]);
  out.push(["hidden classes", { includeHiddenClasses: true }]);
  out.push(["A3 paper", { pageSize: { width: 420, height: 297 } }]);
  out.push(["A4 paper, 1.5, a title", { version: "1.5", pageSize: { width: 210, height: 297 }, title: "Plan (é) \\ v2" }]);
  // saved views: the whole of each layer's drawing, its classes as drawn, one class hidden and one grayed, a layer ghosted
  const classes = doc.classes();
  const shown = new Map<number, "visible" | "hidden" | "grayed">();
  if (classes[1]) shown.set(classes[1].index, "hidden");
  if (classes[2]) shown.set(classes[2].index, "grayed");
  shown.set(99999, "hidden");
  const views: PdfView[] = [
    { layers: ids.map((id, k) => ({ id, ghosted: k % 2 === 1 })), classes: shown, box: { x0: -5000, y0: -5000, x1: 5000, y1: 5000 }, scale: 50 },
    { layers: ids.slice(0, 1).map((id) => ({ id, ghosted: false })), classes: new Map(), box: { x0: 0, y0: 0, x1: 0, y1: 10 }, scale: 1 },
    { layers: [{ id: "no such layer", ghosted: false }], classes: new Map(), box: { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 }, scale: Number.NaN },
  ];
  out.push(["views", { views }]);
  out.push(["layers and views, 1.4", { version: "1.4", layerIds: ids.slice(0, 2), views }]);
  return out;
}

function sameAll(what: string, doc: Model): void {
  for (const [name, opts] of variants(doc)) same(`${what} ${name}`, doc, opts);
}

/**
 * withoutHidden (web/src/app/hiddenObjects.ts) for the check: an object hidden by its own id or a parent's is out of
 * objects(), and the module's exports are given the ids (the editor's proxy does both). `held` false leaves the module's
 * exports out, so the TypeScript answers the same drawing.
 */
function withHidden(doc: Model, hidden: Set<string>, held: boolean): Model {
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
      if (prop === "exportPdfHeld" || prop === "layersPageHeld") {
        if (!held) return undefined;
        const f = Reflect.get(target, prop, target) as ((...a: unknown[]) => unknown) | undefined;
        if (typeof f !== "function") return undefined;
        if (prop === "exportPdfHeld") return (opts: object) => f.call(target, { ...opts, hidden: [...hidden] });
        return (ids: readonly string[], scale: number, warmOnly: boolean) => f.call(target, ids, scale, warmOnly, [...hidden]);
      }
      if (prop === "warmHeldExport") return undefined;
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** The exports of a drawing with `hidden` objects left out: the module's against the TypeScript's, every variant or the few named. */
function sameHidden(what: string, doc: Model, hidden: Set<string>, only: readonly string[] | null = null): void {
  const held = withHidden(doc, hidden, true);
  const ts = withHidden(doc, hidden, false);
  for (const [name, opts] of variants(doc)) {
    if (only !== null && !only.includes(name)) continue;
    same(`${what} hidden ${name}`, held, opts, ts);
  }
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
const TEXTS = ["Room 1", "Café façade", "Ωμέγα", "Лестница", "トイレ", "厕所 洗手间", "مطبخ", "👍 ok", "two\nlines\r\nthree", "", "  "];

function madeUp(seed: number, n: number): EditSession {
  const r = rng(seed);
  const s = openVwx(blankDrawing(seed % 2 ? "mm" : "ftin"), `made-up-${seed}.vwx`);
  const layer = s.doc.layers()[0]!.id;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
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

const SEEDS = Number(process.env.PDF_HELD_SEEDS ?? 40);
let before = failures;
for (let seed = 1; seed <= SEEDS; seed++) {
  const s = madeUp(seed, 5 + (seed % 7) * 9);
  const doc = s.doc as Model;
  sameAll(`made-up ${seed}`, doc);
  // edited: the module's copy follows the records
  const ids = doc.objects(doc.layers()[0]!.id).map((o) => o.id);
  if (ids.length > 2) s.moveObjects(ids.slice(0, 2), 12.5, -3);
  s.addObject(doc.layers()[0]!.id, { kind: "text", at: { x: 1, y: 2 }, text: "after the edit 厕所", height: 5 });
  same(`made-up ${seed} edited`, doc, {});
  same(`made-up ${seed} edited, 1.4`, doc, { version: "1.4" });
  // hidden objects: every 5th object hidden, and every 3rd child of a parent (its parent's hiding follows the children)
  if (seed % 3 === 0) {
    const all = doc.layers().flatMap((l) => doc.objects(l.id));
    const hidden = new Set(all.filter((o, k) => k % 5 === 0 || (o.parentId !== null && k % 3 === 0)).map((o) => o.id));
    sameHidden(`made-up ${seed}`, doc, hidden);
  }
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${SEEDS} made-up drawings, edited too`);

// the module not in use: the TypeScript makes it
{
  const doc = madeUp(3, 10).doc as Model;
  await wasm.use(null);
  if (exportPdfHeld(doc, {}, true) !== null) fail("the module not in use, and the held export answered");
  await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));
}

// the route: to the module only once its object index is built and with HELD_MIN_OBJECTS objects, and exportPdf's
// bytes and notes the TypeScript's whichever way it goes
{
  before = failures;
  const s = madeUp(11, 400);
  const doc = s.doc as Model;
  // no copy open: the one-shot route answers (pdfColdExport.check.ts compares it to the byte); the held copy's own gate is checked below
  if (exportPdfHeld(doc, {}) === null) fail("the route: a drawing with no copy open has no route to the module");
  exportPdfHeld(doc, {}, true);
  const notes: string[] = [];
  const routed = exportPdfHeld(doc, { notes });
  if (routed === null) fail("the route: a drawing of 400 objects with its index built stayed in TypeScript");
  const want = viaTs(doc, {});
  const viaExport: string[] = [];
  const got = exportPdf(doc, { notes: viaExport });
  if ("error" in want || differ(want.bytes, got) || JSON.stringify(viaExport) !== JSON.stringify(want.notes)) fail("the route: exportPdf differs from the TypeScript's");
  // an edit to objects: the module's index is patched, and the export goes there
  s.moveObjects([doc.objects(doc.layers()[0]!.id)[0]!.id], 1, 1);
  const edited: string[] = [];
  const afterEdit = exportPdfHeld(doc, { notes: edited });
  const wantEdited = viaTs(doc, {});
  if (afterEdit === null) fail("the route: a drawing edited after its index was built stayed in TypeScript");
  else if ("error" in wantEdited || differ(wantEdited.bytes, afterEdit) || JSON.stringify(edited) !== JSON.stringify(wantEdited.notes)) fail("the route: the export after an edit differs");
  // an edit the patch refuses (a class's visibility): the index isn't patchable, and the export stays in TypeScript
  const cls = doc.classes()[0];
  if (cls) {
    s.setClassVisibility(cls.index, "grayed");
    // the held copy refuses (its index can't be patched), and the one-shot route answers instead
    if (exportPdfHeld(doc, {}) === null) fail("the route: a drawing whose index the patch can't follow has no route to the module");
  }
  // a small drawing goes to the module too once its index is built (no size gate), the TypeScript's bytes
  const small = madeUp(12, 20).doc as Model;
  exportPdfHeld(small, {}, true);
  const smallHeld = exportPdfHeld(small, {});
  const smallWant = viaTs(small, {});
  if (smallHeld === null) fail("the route: a drawing of 20 objects with its index built stayed in TypeScript");
  else if ("error" in smallWant || differ(smallWant.bytes, smallHeld)) fail("the route: a small drawing's export differs");
  // an unknown layer id: the module answers findLayer's error itself (exportPdfHeld throws it), as exportPdf does
  const unknown = { layerIds: [small.layers()[0]!.id, "no such layer"] };
  for (const [name, f] of [["exportPdfHeld", () => exportPdfHeld(small, unknown)], ["exportPdf", () => exportPdf(small, unknown)]] as const) {
    let thrown = "";
    try {
      f();
    } catch (e) {
      thrown = (e as Error).message;
    }
    if (thrown !== "unknown layer id: no such layer") fail(`the route: ${name} with an unknown layer id threw ${JSON.stringify(thrown)}`);
  }
  console.log(`${failures === before ? "ok  " : "FAIL"} the route: cold, warm, edited and small drawings, an unknown layer id`);
}

// warmExportPdf (the Export PDF and Print dialogs): a drawing it readies goes to the module from its first export, the
// TypeScript's bytes; one it leaves alone (under HELD_MIN_OBJECTS) stays in TypeScript
{
  before = failures;
  const doc = madeUp(13, 400).doc as Model;
  warmAll(() => warmExportPdf(doc));
  const notes: string[] = [];
  const first = exportPdfHeld(doc, { notes });
  const want = viaTs(doc, {});
  if (first === null) fail("warmExportPdf: the first export after it stayed in TypeScript");
  else if ("error" in want || differ(want.bytes, first) || JSON.stringify(notes) !== JSON.stringify(want.notes)) fail("warmExportPdf: the first export after it differs from the TypeScript's");
  const small = madeUp(14, 20).doc as Model;
  warmAll(() => warmExportPdf(small));
  const smallFirst = exportPdfHeld(small, {});
  const smallWant = viaTs(small, {});
  if (smallFirst === null) fail("warmExportPdf: a readied drawing of 20 objects stayed in TypeScript");
  else if ("error" in smallWant || differ(smallWant.bytes, smallFirst)) fail("warmExportPdf: a small drawing's first export differs");
  console.log(`${failures === before ? "ok  " : "FAIL"} warmExportPdf: readied and small drawings`);
}

// ---- the Vectorworks samples --------------------------------------------------------------------------------------

const ROOT = join(process.env.HOME ?? "/Users/cal", "Desktop/openvwx-scratch/version-samples");
const stride = Math.max(1, Number(process.env.PDF_HELD_STRIDE ?? 1));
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
let largest: { path: string; size: number } | null = null;
for (let i = 0; i < files.length; i += stride) {
  const path = files[i]!;
  let doc: Model;
  try {
    doc = openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop() ?? "sample.vwx").doc as Model;
  } catch {
    continue;
  }
  samples++;
  sameAll(path.split("/").slice(-2).join("/"), doc);
  // every 6th object hidden (the children of the ones with children along with them), the four variants the editor's
  // exports go through most
  const hiddenIds = new Set(doc.layers().flatMap((l) => doc.objects(l.id)).filter((_, k) => k % 6 === 0).map((o) => o.id));
  if (hiddenIds.size > 0) sameHidden(path.split("/").slice(-2).join("/"), doc, hiddenIds, ["default", "every layer", "views", "no layers"]);
  const size = statSync(path).size;
  if (!largest || size > largest.size) largest = { path, size };
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${samples} Vectorworks samples, ${variants(madeUp(1, 1).doc as Model).length} exports each`);

// ---- timing -------------------------------------------------------------------------------------------------------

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
function timing(name: string, bytes: Uint8Array, edits = false): void {
  // the TypeScript with its object index built (the editor has drawn the drawing), each export its own
  const a = openVwx(bytes, "a.vwx").doc as Model;
  for (const l of a.layers()) a.objects(l.id);
  const ts = best(3, () => writePdfTs(...drawPdf(a, {})));
  // the module cold: a drawing just opened or edited, its copy and index made on the call
  let cold = Infinity;
  for (let k = 0; k < 3; k++) {
    const b = openVwx(bytes, "b.vwx").doc as Model;
    gc?.();
    const t = performance.now();
    exportPdfHeld(b, {}, true);
    cold = Math.min(cold, performance.now() - t);
  }
  const c = openVwx(bytes, "c.vwx").doc as Model;
  exportPdfHeld(c, {}, true);
  const warm = best(3, () => exportPdfHeld(c, {}, true));
  // right after an edit (two objects moved): the TypeScript with its index patched, the module with its own patched
  let tsEdit = NaN;
  let rsEdit = NaN;
  if (edits) {
    const sa = openVwx(bytes, "a.vwx");
    const da = sa.doc as Model;
    const sc = openVwx(bytes, "c.vwx");
    const dc = sc.doc as Model;
    exportPdfHeld(dc, {}, true);
    tsEdit = rsEdit = Infinity;
    for (let k = 0; k < 3; k++) {
      for (const [s, d, f] of [[sa, da, (x: Model) => writePdfTs(...drawPdf(x, {}))], [sc, dc, (x: Model) => exportPdfHeld(x, {})]] as const) {
        const l = d.layers()[0]!.id;
        s.moveObjects(d.objects(l).slice(500 + k, 502 + k).map((o) => o.id), 1, 1);
        d.objects(l);
        gc?.();
        const t = performance.now();
        const out = f(d);
        const ms = performance.now() - t;
        if (d === dc && out === null) fail(`${name}: the export after an edit stayed in TypeScript`);
        if (d === da) tsEdit = Math.min(tsEdit, ms);
        else rsEdit = Math.min(rsEdit, ms);
      }
    }
  }
  console.log(`| ${name} | ${ts.toFixed(1)} | ${cold.toFixed(1)} | ${warm.toFixed(1)} | ${tsEdit.toFixed(1)} | ${rsEdit.toFixed(1)} |`);
}
console.log("| drawing | exportPdf in TypeScript, index built, ms | module, copy and index made on the call | module, warm | after an edit: TypeScript | after an edit: module |");
console.log("|---|---|---|---|---|---|");
if (largest) timing("the largest sample", new Uint8Array(readFileSync(largest.path)));
{
  const s = openVwx(blankDrawing("mm"), "big.vwx");
  const plan = s.doc.layers()[0]!.id;
  for (let k = 0; k < 100000; k++) {
    if (k % 10 === 0) s.addObject(plan, { kind: "text", text: "Room " + k, at: { x: k, y: 0 }, height: 4 });
    else s.addObject(plan, { kind: "line", a: { x: k, y: 0 }, b: { x: k + 1, y: 1 } });
  }
  timing("made-up, 100,000 objects", s.doc.toBytes(), true);
}

if (REASONS) {
  for (const [why, m] of [...reasons].sort((a, b) => [...b[1].values()].reduce((x, y) => x + y, 0) - [...a[1].values()].reduce((x, y) => x + y, 0))) {
    console.log(`hand-over ${[...m.values()].reduce((x, y) => x + y, 0)}: ${why}`);
    for (const [d, n] of m) console.log(`    ${n} ${d}`);
  }
}
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} exports compared, ${handed} handed to the TypeScript, ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
