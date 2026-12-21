// Checks exportSvgParts made by vwx.wasm from its own copy of the drawing (vwx/rust/src/svg_held.rs, operation 1114,
// Model.exportSvgHeld) against exportSvgParts in TypeScript (gatherSvg then svgFromGather), part for part.
// Run from web/:
//   node --expose-gc --import tsx packages/svg/src/svgHeldExport.check.ts
// Made-up drawings (every shape kind addObject makes, attributes of every fill and pen, see-through, pictures, text in
// many scripts), each written with several layer lists (the layers shown, every layer, reversed with a repeat, none,
// an unknown one), then edited (the copy kept in step) and written again. Then the Vectorworks samples under
// ~/Desktop/openvwx-scratch/version-samples (vwx and vwx-rosetta, every SVG_HELD_STRIDE-th file, default 1). A
// difference is a failure; a hand-over is counted (the TypeScript answers it). The route: a drawing goes to the module
// only once warmExportSvg (or an export) has built its object index, and with SVG_HELD_MIN_OBJECTS objects. Timed: each
// public sample and a 100,000-object drawing, the TypeScript (its object index built, as the editor's is) against the
// module warm, and a first export right after warmExportSvg.

import { savedBefore2013 } from "@rodeo.build/vwx/container";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/vwx/wasm";
import type { Model } from "@rodeo.build/vwx/model";
import type { EditSession } from "@rodeo.build/vwx/types";
import { designShown, exportSvgHeld, exportSvgParts, exportSvgPartsTs, SVG_HELD_MIN_OBJECTS, warmExportSvg } from "./write.ts";

await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));

// HELD_REASONS=1: each hand-over's reason (the module's to_typescript text), counted by reason and by drawing, printed
// at the end. The held export's operation (1114) runs strict here so the reason is kept; call's NO_WASM otherwise.
const REASONS = process.env.HELD_REASONS === "1";
const reasons = new Map<string, Map<string, number>>();
let lastReason: string | null = null;
if (REASONS) {
  const call = wasm.call.bind(wasm);
  (wasm as { call: typeof wasm.call }).call = (op, input, options) => {
    if (op !== 1114) return call(op, input, options);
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

/** exportSvgParts in TypeScript, or the error it throws. */
function viaTs(doc: Model, ids: string[]): string[] | { error: string } {
  try {
    return exportSvgPartsTs(doc, ids);
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** The first place two texts differ, shown with a little of each. */
function firstDiff(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `at ${i} of ${a.length}/${b.length}: ${JSON.stringify(a.slice(Math.max(0, i - 60), i + 60))} against ${JSON.stringify(b.slice(Math.max(0, i - 60), i + 60))}`;
}

/** Both ways on one drawing and layer list. */
function same(what: string, doc: Model, ids: string[]): void {
  const want = viaTs(doc, ids);
  lastReason = null;
  let got: string[] | null;
  try {
    got = exportSvgHeld(doc, ids, true);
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
  // part by part: joined, the text of a file cut into parts another way would read the same
  if (want.length !== got.length) fail(`${what}: ${got.length} parts against ${want.length}`);
  else
    for (let i = 0; i < want.length; i++) {
      if (want[i] !== got[i]) {
        fail(`${what}: part ${i} differs ${firstDiff(got[i]!, want[i]!)}`);
        break;
      }
    }
}

/** The layer lists an export is asked for. */
function variants(doc: Model): [string, string[]][] {
  const ids = doc.layers().map((l) => l.id);
  const shown = designShown(doc);
  return [
    ["the layers shown", shown],
    ["every layer", ids],
    ["every layer reversed, one twice", [...ids].reverse().concat(ids.slice(0, 1))],
    ["no layers", []],
    ["an unknown layer", [ids[0] ?? "x", "no such layer"]],
  ];
}

function sameAll(what: string, doc: Model): void {
  for (const [name, ids] of variants(doc)) same(`${what} ${name}`, doc, ids);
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

const SEEDS = Number(process.env.SVG_HELD_SEEDS ?? 40);
let before = failures;
for (let seed = 1; seed <= SEEDS; seed++) {
  const s = madeUp(seed, 5 + (seed % 7) * 9);
  const doc = s.doc as Model;
  sameAll(`made-up ${seed}`, doc);
  // edited: the module's copy follows the records
  const ids = doc.objects(doc.layers()[0]!.id).map((o) => o.id);
  if (ids.length > 2) s.moveObjects(ids.slice(0, 2), 12.5, -3);
  s.addObject(doc.layers()[0]!.id, { kind: "text", at: { x: 1, y: 2 }, text: "after the edit 厕所", height: 5 });
  same(`made-up ${seed} edited`, doc, designShown(doc));
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${SEEDS} made-up drawings, edited too`);

// the module not in use: the TypeScript makes it
{
  const doc = madeUp(3, 10).doc as Model;
  await wasm.use(null);
  if (exportSvgHeld(doc, designShown(doc), true) !== null) fail("the module not in use, and the held export answered");
  await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));
}

// the route: to the module only once its object index is built and with SVG_HELD_MIN_OBJECTS objects, and
// exportSvgParts' text the TypeScript's whichever way it goes
{
  before = failures;
  const s = madeUp(11, SVG_HELD_MIN_OBJECTS + 100);
  const doc = s.doc as Model;
  const ids = designShown(doc);
  if (exportSvgHeld(doc, ids) !== null) fail("the route: a drawing whose index the module hasn't built went to the module");
  warmExportSvg(doc);
  const routed = exportSvgHeld(doc, ids);
  if (routed === null) fail("the route: a drawing warmExportSvg readied stayed in TypeScript");
  else if (routed.join("") !== exportSvgPartsTs(doc, ids).join("")) fail("the route: the first export after warmExportSvg differs");
  if (exportSvgParts(doc, ids).join("") !== exportSvgPartsTs(doc, ids).join("")) fail("the route: exportSvgParts differs from the TypeScript's");
  // an edit to objects: the module's index is patched, and the export goes there
  s.moveObjects([doc.objects(doc.layers()[0]!.id)[0]!.id], 1, 1);
  const afterEdit = exportSvgHeld(doc, ids);
  if (afterEdit === null) fail("the route: a drawing edited after its index was built stayed in TypeScript");
  else if (afterEdit.join("") !== exportSvgPartsTs(doc, ids).join("")) fail("the route: the export after an edit differs");
  // an edit the patch refuses (a class's visibility): the index isn't patchable, and the export stays in TypeScript
  const cls = doc.classes()[0];
  if (cls) {
    s.setClassVisibility(cls.index, "grayed");
    if (exportSvgHeld(doc, ids) !== null) fail("the route: a drawing whose index the patch can't follow went to the module");
  }
  // a small drawing goes to the module too once warmed (no size gate); one with no objects stays in TypeScript
  const small = madeUp(12, 20).doc as Model;
  warmExportSvg(small);
  const smallHeld = exportSvgHeld(small, designShown(small));
  if (smallHeld === null) fail("the route: a warmed drawing of 20 objects stayed in TypeScript");
  else if (smallHeld.join("") !== exportSvgPartsTs(small, designShown(small)).join("")) fail("the route: a small drawing's export differs");
  // an unknown layer id: the module answers findLayer's error itself (exportSvgHeld throws it), as exportSvgParts does
  const unknown = [small.layers()[0]!.id, "no such layer"];
  for (const [name, f] of [["exportSvgHeld", () => exportSvgHeld(small, unknown)], ["exportSvgParts", () => exportSvgParts(small, unknown)]] as const) {
    let thrown = "";
    try {
      f();
    } catch (e) {
      thrown = (e as Error).message;
    }
    if (thrown !== "unknown layer id: no such layer") fail(`the route: ${name} with an unknown layer id threw ${JSON.stringify(thrown)}`);
  }
  console.log(`${failures === before ? "ok  " : "FAIL"} the route: cold, warmed, edited and small drawings, an unknown layer id`);
}

// ---- the Vectorworks samples --------------------------------------------------------------------------------------

const ROOT = join(process.env.HOME ?? "/Users/cal", "Desktop/openvwx-scratch/version-samples");
const stride = Math.max(1, Number(process.env.SVG_HELD_STRIDE ?? 1));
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
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (name.endsWith(".vwx") && !savedBefore2013(readFileSync(p))) out.push(p);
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
  sameAll(path.split("/").slice(-2).join("/"), doc);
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
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function timing(name: string, bytes: Uint8Array): Promise<void> {
  // the TypeScript with its object index built (the editor has drawn the drawing), each export its own
  const a = openVwx(bytes, "a.vwx").doc as Model;
  for (const l of a.layers()) a.objects(l.id);
  const ids = designShown(a);
  const ts = best(5, () => exportSvgPartsTs(a, ids));
  // the module: a first export a moment after warmExportSvg (the dialog open), then warm
  const b = openVwx(bytes, "b.vwx").doc as Model;
  for (const l of b.layers()) b.objects(l.id);
  gc?.();
  warmExportSvg(b);
  await sleep(300);
  let t = performance.now();
  const first = exportSvgHeld(b, ids);
  const firstMs = performance.now() - t;
  const warm = best(5, () => exportSvgHeld(b, ids));
  t = performance.now();
  const objects = a.layers().reduce((n, l) => n + a.objects(l.id).length, 0);
  console.log(`| ${name} | ${objects.toLocaleString("en")} | ${ts.toFixed(2)} | ${first === null ? "TypeScript" : firstMs.toFixed(2)} | ${warm.toFixed(2)} | ${(ts / warm).toFixed(2)} |`);
}
console.log("| drawing | objects | exportSvgParts in TypeScript, index built, ms | module, first after warmExportSvg | module, warm | TypeScript / module warm |");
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

if (REASONS) {
  for (const [why, m] of [...reasons].sort((a, b) => [...b[1].values()].reduce((x, y) => x + y, 0) - [...a[1].values()].reduce((x, y) => x + y, 0))) {
    console.log(`hand-over ${[...m.values()].reduce((x, y) => x + y, 0)}: ${why}`);
    for (const [d, n] of m) console.log(`    ${n} ${d}`);
  }
}
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} exports compared, ${handed} handed to the TypeScript, ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
