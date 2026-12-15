// Checks layersPage made by vwx.wasm from its own copy of the drawing (vwx/rust/src/pdf_write/gather.rs, operation 1116,
// Model.layersPageHeld) against layersPage in TypeScript, page for page: the content string, the states, the image and
// font counts, the pictures' bytes and the fonts' specs, and then the EPS and EMF files written from each page, byte for
// byte. Run from web/:
//   node --expose-gc --import tsx packages/pdf/src/layersPageHeld.check.ts
// Made-up drawings (every shape kind addObject makes, attributes of every fill and pen, see-through, pictures, text in
// many scripts), each with several layer lists (the layers shown, every layer, reversed with a repeat, none, an unknown
// one) and two scales, then edited (the copy kept in step) and drawn again. Then the Vectorworks samples under
// ~/Desktop/openvwx-scratch/version-samples (vwx and vwx-rosetta; every LAYERS_HELD_STRIDE-th file, default 1). A
// difference is a failure; a hand-over is counted (the TypeScript answers it). The route: a drawing goes to the module
// only once its object index is built (warmExportPdf, or an export) and with 300 objects or more. Timed: each public
// sample and made-up drawings of 300 to 100,000 objects, the TypeScript against the module first after warmExportPdf
// and the module warm.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/vwx/wasm";
import type { Model } from "@rodeo.build/vwx/model";
import type { ObjectInfo, VwxDocument } from "@rodeo.build/vwx/types";
import { wasm as epsWasm } from "@rodeo.build/eps/wasm";
import { pageEps } from "@rodeo.build/eps/write";
import { wasm as emfWasm } from "@rodeo.build/emf/wasm";
import { pageEmf } from "@rodeo.build/emf/write";
import { layersPage, layersPageHeld, warmExportPdf, warmLayersPage, type DrawnPage } from "./write.ts";


/** The warm-up runs in steps, each after a paint in the editor (warmWhileAsking); a check runs them all at once. */
function warmAll(first: () => unknown): void {
  let next = first();
  while (typeof next === "function") next = (next as () => unknown)();
}

await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));
await epsWasm.use(readFileSync(new URL("../../eps/eps.wasm", import.meta.url)));
await emfWasm.use(readFileSync(new URL("../../emf/emf.wasm", import.meta.url)));

/** The fewest objects a drawing has for layersPage to go to the module (write.ts's HELD_MIN_OBJECTS). */
const HELD_MIN_OBJECTS = 300;

let failures = 0;
let compared = 0;
let handed = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 40) console.log(`FAIL ${what}`);
};

/** The first place two texts differ, shown with a little of each. */
function firstDiff(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `at ${i} of ${a.length}/${b.length}: ${JSON.stringify(a.slice(Math.max(0, i - 60), i + 60))} against ${JSON.stringify(b.slice(Math.max(0, i - 60), i + 60))}`;
}

function bytesSame(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0;
}

/** The document with its module's page turned off: layersPage then makes the page in TypeScript. */
function tsOnly(doc: VwxDocument): VwxDocument {
  return new Proxy(doc, {
    get(target, prop) {
      if (prop === "layersPageHeld" || prop === "exportPdfHeld" || prop === "warmHeldExport") return undefined;
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** The first difference between two pages (the TypeScript's first), or null when they are the same. */
function pageDiff(a: DrawnPage | null, b: DrawnPage | null): string | null {
  if (a === null || b === null) return a === b ? null : `${a === null ? "nothing" : "a page"} against ${b === null ? "nothing" : "a page"}`;
  if (!Object.is(a.width, b.width) || !Object.is(a.height, b.height)) return `size ${b.width}x${b.height} against ${a.width}x${a.height}`;
  if (a.content !== b.content) return `the content differs ${firstDiff(b.content, a.content)}`;
  if (!(b.states instanceof Map) || !(b.fonts instanceof Map) || !(b.pictures instanceof Map)) return "a page's maps are not Maps";
  if (JSON.stringify([...a.states]) !== JSON.stringify([...b.states])) return "the states differ";
  if (!Object.is(a.images, b.images)) return `${b.images} images against ${a.images}`;
  if (!Object.is(a.unwritten ?? 0, b.unwritten ?? 0)) return `${b.unwritten} unwritten characters against ${a.unwritten}`;
  if (JSON.stringify([...(a.fonts ?? new Map())]) !== JSON.stringify([...b.fonts])) return "the fonts differ";
  const pa = [...(a.pictures ?? new Map<string, Uint8Array>())];
  const pb = [...b.pictures];
  if (pa.length !== pb.length) return `${pb.length} pictures against ${pa.length}`;
  for (let i = 0; i < pa.length; i++) {
    if (pa[i]![0] !== pb[i]![0]) return `picture ${pb[i]![0]} against ${pa[i]![0]}`;
    if (!bytesSame(pa[i]![1], pb[i]![1])) return `picture ${pa[i]![0]} differs`;
  }
  return null;
}

/** The EPS and the EMF written from each page, which must be the same bytes. */
function writesDiff(a: DrawnPage | null, b: DrawnPage | null): string | null {
  if (a === null || b === null) return null;
  if (pageEps(a, "check").text !== pageEps(b, "check").text) return "the EPS differs";
  if (!bytesSame(pageEmf(a, "check").bytes, pageEmf(b, "check").bytes)) return "the EMF differs";
  return null;
}

/** Both ways on one drawing, layer list and scale. The module's page is asked for whatever the gate says (always). */
function same(what: string, doc: Model, ids: string[], scale: number, withWrites: boolean): void {
  const want = layersPage(tsOnly(doc), ids, scale);
  let got: DrawnPage | null | undefined;
  try {
    got = layersPageHeld(doc, ids, scale, true);
  } catch (e) {
    fail(`${what}: the module threw ${(e as Error).message}`);
    return;
  }
  if (got === undefined) {
    handed++;
    return;
  }
  compared++;
  const d = pageDiff(want, got);
  if (d) fail(`${what}: ${d}`);
  else if (withWrites) {
    const w = writesDiff(want, got);
    if (w) fail(`${what}: ${w}`);
  }
}

/** The layer lists a page is asked for. */
function variants(doc: Model): [string, string[]][] {
  const ids = doc.layers().map((l) => l.id);
  const shown = doc.layers().filter((l) => l.visibility !== "hidden").map((l) => l.id);
  return [
    ["the layers shown", shown],
    ["every layer", ids],
    ["every layer reversed, one twice", [...ids].reverse().concat(ids.slice(0, 1))],
    ["no layers", []],
    ["an unknown layer", [ids[0] ?? "x", "no such layer"]],
  ];
}

function sameAll(what: string, doc: Model, scales: number[], withWrites: boolean): void {
  for (const [name, ids] of variants(doc)) for (const scale of scales) same(`${what} ${name} at 1:${scale}`, doc, ids, scale, withWrites);
}

/**
 * withoutHidden (web/src/app/hiddenObjects.ts) for the check: an object hidden by its own id or a parent's is out of
 * objects(), and the module's exports are given the ids (the editor's proxy does both). `held` false leaves the module's
 * exports out, so the TypeScript answers the same drawing.
 */
function withHidden(doc: VwxDocument, hidden: Set<string>, held: boolean): VwxDocument {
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

/** The page of hidden objects left out: the module's against the TypeScript's, for each layer list and scale. */
function sameHidden(what: string, doc: Model, hidden: Set<string>, scales: number[] = [1, 50]): void {
  const held = withHidden(doc, hidden, true) as Model;
  const ts = withHidden(doc, hidden, false) as Model;
  for (const [name, ids] of variants(doc)) {
    for (const scale of scales) {
      const want = layersPage(ts, ids, scale);
      let got: DrawnPage | null | undefined;
      try {
        got = layersPageHeld(held, ids, scale, true);
      } catch (e) {
        fail(`${what} hidden ${name} at 1:${scale}: the module threw ${(e as Error).message}`);
        continue;
      }
      if (got === undefined) {
        handed++;
        continue;
      }
      compared++;
      const d = pageDiff(want, got);
      if (d) fail(`${what} hidden ${name} at 1:${scale}: ${d}`);
      else {
        const w = writesDiff(want, got);
        if (w) fail(`${what} hidden ${name} at 1:${scale}: ${w}`);
      }
    }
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
const TEXTS = ["Room 1", "Café façade & <b>", "Ωμέγα", "Лестница", "トイレ", "厕所 洗手间", "مطبخ", "👍 ok", "two\nlines\r\nthree", "", "  "];

function madeUpSession(seed: number, n: number): EditSession {
  const r = rng(seed);
  const s = openVwx(blankDrawing(seed % 2 ? "mm" : "ftin"), `made-up-${seed}.vwx`);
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

const SEEDS = Number(process.env.LAYERS_HELD_SEEDS ?? 40);
const SCALES = [1, 50];
let before = failures;
for (let seed = 1; seed <= SEEDS; seed++) {
  const s = madeUpSession(seed, 5 + (seed % 7) * 9);
  const doc = s.doc as Model;
  sameAll(`made-up ${seed}`, doc, SCALES, seed <= 6);
  // hidden objects: every 5th object, and every 3rd child (its parent's hiding follows the children): the page without them
  if (seed % 3 === 0) {
    const all = doc.layers().flatMap((l) => doc.objects(l.id));
    sameHidden(`made-up ${seed}`, doc, new Set(all.filter((o, k) => k % 5 === 0 || (o.parentId !== null && k % 3 === 0)).map((o) => o.id)));
  }
  // edited: the module's copy follows the records
  const layer = doc.layers()[0]!.id;
  const ids = doc.objects(layer).map((o) => o.id);
  if (ids.length > 2) s.moveObjects(ids.slice(0, 2), 12.5, -3);
  s.addObject(layer, { kind: "text", at: { x: 1, y: 2 }, text: "after the edit 厕所", height: 5 });
  sameAll(`made-up ${seed} edited`, doc, [1], false);
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${SEEDS} made-up drawings, edited too`);

// the module not in use: the TypeScript makes the page
{
  const doc = madeUpSession(3, 10).doc as Model;
  await wasm.use(null);
  if (layersPageHeld(doc, doc.layers().map((l) => l.id), 1, true) !== undefined) fail("the module not in use, and the held page answered");
  await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));
}

// the route: to the module only once its object index is built and with HELD_MIN_OBJECTS objects, and the page the same
// either way
{
  before = failures;
  const s = madeUpSession(11, HELD_MIN_OBJECTS + 100);
  const doc = s.doc as Model;
  const ids = doc.layers().map((l) => l.id);
  if (layersPageHeld(doc, ids, 1) !== undefined) fail("the route: a drawing whose index the module hasn't built went to the module");
  warmAll(() => warmExportPdf(doc));
  if (layersPageHeld(doc, ids, 1) === undefined) fail("the route: a drawing warmExportPdf readied stayed in TypeScript");
  if (pageDiff(layersPage(tsOnly(doc), ids, 1), layersPage(doc, ids, 1)) !== null) fail("the route: layersPage after warmExportPdf differs");
  // an edit: the index is patched, and the page goes there
  s.moveObjects([doc.objects(ids[0]!)[0]!.id], 1, 1);
  if (layersPageHeld(doc, ids, 1) === undefined) fail("the route: a drawing edited after its index was built stayed in TypeScript");
  else if (pageDiff(layersPage(tsOnly(doc), ids, 1), layersPage(doc, ids, 1)) !== null) fail("the route: the page after an edit differs");
  // an edit the patch refuses (a class's visibility): the index isn't patchable, and the page stays in TypeScript
  const cls = doc.classes()[0];
  if (cls) {
    s.setClassVisibility(cls.index, "grayed");
    if (layersPageHeld(doc, ids, 1) !== undefined) fail("the route: a drawing whose index the patch can't follow went to the module");
  }
  // a small drawing goes to the module too once warmed (no size gate), the TypeScript's page
  const small = madeUpSession(12, 20);
  const smallIds = small.doc.layers().map((l) => l.id);
  warmAll(() => warmLayersPage(small.doc as Model));
  if (layersPageHeld(small.doc as Model, smallIds, 1) === undefined) fail("the route: a warmed drawing of 20 objects stayed in TypeScript");
  else if (pageDiff(layersPage(tsOnly(small.doc as Model), smallIds, 1), layersPage(small.doc as Model, smallIds, 1)) !== null) fail("the route: a small drawing's page differs");
  console.log(`${failures === before ? "ok  " : "FAIL"} the route: cold, warmed, edited and small drawings`);
}

// ---- the Vectorworks samples --------------------------------------------------------------------------------------

const ROOT = join(process.env.HOME ?? "/Users/cal", "Desktop/openvwx-scratch/version-samples");
const stride = Math.max(1, Number(process.env.LAYERS_HELD_STRIDE ?? 1));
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
const publicFiles = vwxFiles(join(ROOT, "vwx"), []);
const files = [...publicFiles, ...vwxFiles(join(ROOT, "vwx-rosetta/files"), [])];
before = failures;
let samples = 0;
for (let i = 0; i < files.length; i += stride) {
  const path = files[i]!;
  let doc: Model;
  try {
    doc = openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop() ?? "sample.vwx").doc as Model;
  } catch {
    continue;
  }
  samples++;
  // the module's copy is built as an export's would have it (warmExportPdf: the object index), then every layer list
  warmAll(() => warmExportPdf(doc));
  sameAll(path.split("/").slice(-2).join("/"), doc, [1], samples <= 40);
  // every 6th object hidden, at 1:1 (the page the editor's Export EPSF makes)
  const hiddenIds = new Set(doc.layers().flatMap((l) => doc.objects(l.id)).filter((_, k) => k % 6 === 0).map((o) => o.id));
  if (hiddenIds.size > 0) sameHidden(path.split("/").slice(-2).join("/"), doc, hiddenIds, [1]);
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${samples} Vectorworks samples, ${variants(madeUpSession(1, 1).doc as Model).length} layer lists each`);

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
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const shownIds = (doc: Model): string[] => doc.layers().filter((l) => l.visibility !== "hidden").map((l) => l.id);

async function timing(name: string, bytes: Uint8Array): Promise<void> {
  // the TypeScript with its object index built (the editor has drawn the drawing), each page its own
  const a = openVwx(bytes, "a.vwx").doc as Model;
  for (const l of a.layers()) a.objects(l.id);
  const ids = shownIds(a);
  const ts = best(5, () => layersPage(tsOnly(a), ids, 1));
  // the module: readied as the Export EPSF dialog readies it (warmLayersPage), then the first page, then warm
  const b = openVwx(bytes, "b.vwx").doc as Model;
  for (const l of b.layers()) b.objects(l.id);
  gc?.();
  warmAll(() => warmLayersPage(b));
  await sleep(300);
  const t = performance.now();
  const first = layersPageHeld(b, ids, 1, true);
  const firstMs = performance.now() - t;
  const warm = best(5, () => layersPageHeld(b, ids, 1, true));
  const objects = a.layers().reduce((n, l) => n + a.objects(l.id).length, 0);
  console.log(`| ${name} | ${objects.toLocaleString("en")} | ${ts.toFixed(2)} | ${first === undefined ? "TypeScript" : firstMs.toFixed(2)} | ${warm.toFixed(2)} | ${(ts / warm).toFixed(2)} |`);
}
console.log("| drawing | objects | layersPage in TypeScript, index built, ms | module, first after warmLayersPage, ms | module, warm, ms | TypeScript / module warm |");
console.log("|---|---|---|---|---|---|");
for (const path of publicFiles) await timing(path.split("/").slice(-1)[0]!, new Uint8Array(readFileSync(path)));
for (const n of [300, 1000, 10000, 100000]) {
  const s = openVwx(blankDrawing("mm"), "big.vwx");
  const plan = s.doc.layers()[0]!.id;
  for (let k = 0; k < n; k++) {
    if (k % 10 === 0) s.addObject(plan, { kind: "text", text: "Room " + k, at: { x: k, y: 0 }, height: 4 });
    else if (k % 10 === 1) s.addObject(plan, { kind: "rect", x0: k, y0: 0, x1: k + 0.5, y1: 2 });
    else s.addObject(plan, { kind: "line", a: { x: k, y: 0 }, b: { x: k + 1, y: 1 } });
  }
  await timing(`made-up, ${n.toLocaleString("en")} objects`, s.doc.toBytes());
}

console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} pages compared, ${handed} handed to the TypeScript, ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
