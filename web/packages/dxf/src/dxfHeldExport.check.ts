// Checks exportDxfParts made by vwx.wasm from its own copy of the drawing (vwx/rust/src/dxf_held.rs, operation 1117,
// Model.exportDxfHeld, which queues the Parasolid bodies the module met undecoded) against exportDxfPartsTs (gatherDxf then dxfFromGather), part for part and count for count.
// Run from web/:
//   node --expose-gc --import tsx packages/dxf/src/dxfHeldExport.check.ts
// Made-up drawings (lines, rectangles, polygons, arcs, text in many scripts, pictures, every colour and fill), each
// written with the versions, layer lists (every layer, reversed with a repeat, none, an unknown one), layersFrom
// "classes" and symbols "flat" (and "blocks"), then edited and written again; one in four holds an empty site model. Then
// site models with terrain: the public sample that has one (a DTM6 plug-in), as it is and edited (a copy pasted and turned,
// another made a symbol and placed). Then drawings whose layer, class and symbol names are in many scripts and differ only
// in case (the taken set's lower case). Then the Vectorworks samples under ~/Desktop/openvwx-scratch/version-samples (vwx
// and vwx-rosetta, every DXF_HELD_STRIDE-th file, default 1); one with a site model must route. A difference
// is a failure; a hand-over (the TypeScript writes it: the reasons dxf_held.rs gives, such as a lighting device with a light,
// or a name whose lower case the module can't give) is counted, and every hand-over is listed by its reason (with
// DXF_HELD_WHO set, the drawings of each). The DXF of every public drawing the converter opens, read by readAny, is compared
// the same way in src/convert/dxfHeldPublic.check.ts. Timed: each public sample and made-up drawings of 300 to 100,000 objects: the TypeScript (its
// object index built, as the editor's is) and its first call on a fresh document, the module's first call right after
// warmExportDxf (the dialog open), and the module warm.

import { savedBefore2013 } from "@rodeo.build/vwx/container";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/vwx/wasm";
import { pluginLightNames } from "@rodeo.build/vwx/lightingDevice";
import { currentTurnSteps, xtAnswersOf } from "@rodeo.build/vwx/model3d";
import { csgLimit } from "@rodeo.build/vwx/csg";
import { collationRanksOf } from "@rodeo.build/vwx/resources";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Model } from "@rodeo.build/vwx/model";
import type { EditSession, PluginFieldSpec } from "@rodeo.build/vwx/types";
import { DXF_DEFAULT, DXF_VERSIONS, type DxfOptions } from "./dxfGather.ts";
import { exportDxfHeld, exportDxfPartsTs, warmExportDxf } from "./write.ts";

/** A site model's plug-in name. */
const SITE_MODEL = "DTM6";
const ROOT = join(process.env.HOME ?? "/Users/cal", "Desktop/openvwx-scratch/version-samples");

await wasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));

let failures = 0;
let compared = 0;
let handed = 0;
/** Exports compared while `siteNow` is set (the drawing holds a site model), and those handed over then. */
let siteCompared = 0;
let siteHanded = 0;
let siteNow = false;
let routedPublic = 0;
const reasons = new Map<string, number>();
/** Every hand-over of the compared exports by its reason: how many exports, and which drawings (by the name `same` was given, its first word or two). */
const handedBy = new Map<string, { exports: number; drawings: Set<string> }>();

/**
 * Why the module hands `doc` over with `opts` (the hand-over's text, without its marker), or null when it routes. The module's
 * reason is read through wasm.strict, which throws the hand-over with its message (the same input exportDxfHeld sends).
 */
function routeReason(doc: Model, opts: DxfOptions): string | null {
  const held = (doc as unknown as { heldMirror(): { id: number } | null }).heldMirror();
  const units = doc.info.units;
  if (!held || typeof units !== "string") return "no held copy or units";
  const options = { version: opts.version ?? "r12", layerIds: opts.layerIds ? [...opts.layerIds] : null, layersFrom: opts.layersFrom ?? "layers", symbols: opts.symbols ?? "blocks", lightPlugins: pluginLightNames(), turnSteps: currentTurnSteps(), csgLimit: csgLimit(), xt: xtAnswersOf(doc), collation: collationRanksOf(doc.resources()) };
  try {
    wasm.strict(1117 as never, [held.id, units, options, false] as never);
    return null;
  } catch (e) {
    if (e instanceof HandedToTypeScript) return e.message.replace(/^\u0000typescript\u0000/, "");
    return `error: ${(e as Error).message}`;
  }
}
const fail = (what: string): void => {
  failures++;
  if (failures <= 40) console.log(`FAIL ${what}`);
};

/** exportDxfPartsTs with its report, or the error it throws. */
function viaTs(doc: Model, opts: DxfOptions): { parts: string[]; report: Record<string, number> } | { error: string } {
  const report: Record<string, number> = {};
  try {
    return { parts: exportDxfPartsTs(doc, { ...opts, report }), report };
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

/** The drawing a `same` name speaks of: a sample's folder and file, or a made-up drawing's seed (the option set dropped). */
function drawingOf(what: string): string {
  const m = /^(made-up \d+|names \d+|site model)/.exec(what);
  return m ? m[1]! : what.split(" ")[0]!;
}

/** Both ways on one drawing and option set. `always` sends the held route whatever the index's state (the check's job). */
function same(what: string, doc: Model, opts: DxfOptions): void {
  const want = viaTs(doc, opts);
  let got: ReturnType<typeof exportDxfHeld>;
  try {
    got = exportDxfHeld(doc, opts, true);
  } catch (e) {
    // the module's error must be the TypeScript's own (findLayer's for a layer the drawing doesn't have)
    if ("error" in want && want.error === (e as Error).message) {
      compared++;
      if (siteNow) siteCompared++;
      return;
    }
    fail(`${what}: the module threw ${(e as Error).message}${"error" in want ? ` (the TypeScript: ${want.error})` : ""}`);
    return;
  }
  if (got === null) {
    handed++;
    if (siteNow) siteHanded++;
    const reason = routeReason(doc, { ...opts, version: opts.version ?? DXF_DEFAULT }) ?? "routes when asked again";
    const by = handedBy.get(reason) ?? { exports: 0, drawings: new Set<string>() };
    by.exports++;
    by.drawings.add(drawingOf(what));
    handedBy.set(reason, by);
    return;
  }
  if ("error" in want) {
    fail(`${what}: the TypeScript threw ${want.error}, the module answered`);
    return;
  }
  compared++;
  if (siteNow) siteCompared++;
  // part by part (joined, a file cut into parts another way would read the same), then the module's report pairs as
  // they come, in order: the editor adds them into its report one by one, so a key met first in another place differs
  if (want.parts.length !== got.parts.length) fail(`${what}: ${got.parts.length} parts against ${want.parts.length}`);
  else
    for (let i = 0; i < want.parts.length; i++) {
      if (want.parts[i] !== got.parts[i]) {
        fail(`${what}: part ${i} differs ${firstDiff(got.parts[i]!, want.parts[i]!)}`);
        break;
      }
    }
  const reportTs = Object.entries(want.report);
  if (got.notes.length !== reportTs.length) fail(`${what}: the report has ${got.notes.length} entries against ${reportTs.length}`);
  else
    for (let i = 0; i < reportTs.length; i++) {
      const [w, g] = [reportTs[i]!, got.notes[i]!];
      if (g[0] !== w[0] || !Object.is(g[1], w[1])) {
        fail(`${what}: the report's entry ${i} is ${JSON.stringify(g)} against ${JSON.stringify(w)}`);
        break;
      }
    }
}

/** The option sets an export is asked with (the version settled as the route settles it). */
function variants(doc: Model, versions: readonly string[]): [string, DxfOptions][] {
  const ids = doc.layers().map((l) => l.id);
  const out: [string, DxfOptions][] = [];
  for (const v of versions) {
    out.push([`${v} the layers`, { version: v as DxfOptions["version"] }]);
    out.push([`${v} every layer`, { version: v as DxfOptions["version"], layerIds: ids }]);
    out.push([`${v} every layer reversed, one twice`, { version: v as DxfOptions["version"], layerIds: [...ids].reverse().concat(ids.slice(0, 1)) }]);
    out.push([`${v} no layers`, { version: v as DxfOptions["version"], layerIds: [] }]);
    out.push([`${v} an unknown layer`, { version: v as DxfOptions["version"], layerIds: [ids[0] ?? "x", "no such layer"] }]);
  }
  out.push(["classes", { layersFrom: "classes" }]);
  out.push(["flat symbols", { symbols: "flat" }]);
  out.push(["default", {}]);
  return out;
}

function sameAll(what: string, doc: Model, versions: readonly string[] = ["r12", "2018"]): void {
  for (const [name, opts] of variants(doc, versions)) same(`${what} ${name}`, doc, opts);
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
const TEXTS_SHOWN = TEXTS.filter((t) => t !== "");

function madeUp(seed: number, n: number): EditSession {
  const r = rng(seed);
  const s = openVwx(blankDrawing(seed % 2 ? "mm" : "ftin"), `made-up-${seed}.vwx`);
  const layer = s.doc.layers()[0]!.id;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const p = () => ({ x: (r() - 0.5) * 2000, y: (r() - 0.5) * 2000 });
  for (let k = 0; k < n; k++) {
    const at = p();
    const kind = Math.floor(r() * 9);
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
      else if (kind === 2) s.addObject(layer, { kind: "polygon", points: [at, p(), p(), p()], closed: r() < 0.5 }, undefined, attrs);
      else if (kind === 3) s.addObject(layer, { kind: "polyline", points: [at, p(), p(), p(), p()], closed: r() < 0.5, smooth: r() < 0.3 }, undefined, attrs);
      else if (kind === 4) s.addObject(layer, { kind: "arc", center: at, radius: 1 + r() * 200, ...(r() < 0.3 ? { radiusY: 50 } : {}), startAngle: r() * 360, sweepAngle: pick([360, 90, -45, 270]) }, undefined, attrs);
      else if (kind === 5) s.addObject(layer, { kind: "text", at, text: pick(TEXTS), height: 1 + r() * 20, hAlign: pick([1, 2, 3]), angle: pick([0, 0, 30, 90]) }, undefined, attrs);
      else if (kind === 6) s.addObject(layer, { kind: "image", x0: at.x, y0: at.y, x1: at.x + 40, y1: at.y + 30, bytes: PNG, mime: "image/png", width: 1, height: 1 });
      else if (kind === 7) s.addObject(layer, { kind: "image", x0: at.x, y0: at.y, x1: at.x + 40, y1: at.y + 30, bytes: Uint8Array.of(0xff, 0xd8, 1, 2, 3), mime: "image/jpeg", width: 2, height: 2 });
      else s.addObject(layer, { kind: "locus", at });
    } catch {
      // a shape addObject refuses (an image it can't read): left out of the drawing
    }
  }
  return s;
}

/** Symbol definitions made of the drawing's objects (some with an instance of an earlier one inside, nested), each placed a few times. */
function addSymbols(s: EditSession, seed: number): void {
  const r = rng(seed * 7 + 3);
  const layer = s.doc.layers()[0]!.id;
  const made: number[] = [];
  const count = 1 + Math.floor(r() * 3);
  for (let k = 0; k < count; k++) {
    const ids: string[] = [];
    const n = 2 + Math.floor(r() * 3);
    for (let j = 0; j < n; j++) {
      const x = (r() - 0.5) * 500;
      const y = (r() - 0.5) * 500;
      const attrs = { penFore: Math.floor(r() * 256), fillFore: Math.floor(r() * 256), fillBack: Math.floor(r() * 256), fillPattern: pickOf(r, [0, 1, 2, 5]) };
      if (j % 2) ids.push(s.addObject(layer, { kind: "rect", x0: x, y0: y, x1: x + 50 + r() * 100, y1: y + 20 + r() * 60 }, undefined, attrs));
      // a symbol's text is never empty (the writer refuses empty text; madeUp's loose objects catch that, a definition's parts can't)
      else ids.push(s.addObject(layer, { kind: "text", at: { x, y }, text: pickOf(r, TEXTS_SHOWN), height: 2 + r() * 10, hAlign: 1, angle: 0 }, undefined, attrs));
    }
    // nested: an instance of an earlier definition inside this one (when there is one)
    if (made.length && r() < 0.7) ids.push(s.insertSymbol(layer, pickOf(r, made), { x: 10, y: 20 }));
    try {
      s.createSymbol(ids, `Symbol ${seed}-${k}`);
      const index = s.doc.symbolDefs().find((d) => d.name === `Symbol ${seed}-${k}`)?.index;
      if (index !== undefined) made.push(index);
    } catch {
      // a set of objects createSymbol refuses: left as they are
    }
  }
  for (let q = 0; q < 1 + Math.floor(r() * 4); q++) {
    if (made.length) s.insertSymbol(layer, pickOf(r, made), { x: (r() - 0.5) * 3000, y: (r() - 0.5) * 3000 });
  }
}

/** Lights the drawing places: plain LIGHT objects on its layer (the module writes them), one in a symbol placed twice (the
 * writer leaves that out and says so), and in one drawing in five, a lighting device (a plug-in with no light object under it, which gives no light either way, so the module writes it; one
 * that holds a light the module hands over). */
function addLights(s: EditSession, seed: number): void {
  const r = rng(seed * 11 + 5);
  const layer = s.doc.layers()[0]!.id;
  const kinds = ["directional", "point", "spot"] as const;
  const one = (): string => {
    const light = kinds[Math.floor(r() * kinds.length)]!;
    const id = s.addObject(layer, { kind: "light", at: { x: (r() - 0.5) * 2000, y: (r() - 0.5) * 2000 }, z: 500 + r() * 3000, light, direction: [r() - 0.5, r() - 0.5, -1 - r()] });
    if (r() < 0.6) {
      const spread = 0.2 + r() * 1.2;
      s.setLight(id, { color: pickOf(r, ["#ff8000", "#ffffff", "#00ff40"]), brightness: r() * 3, ...(light === "spot" ? { spread, beam: spread * r() } : {}) });
    }
    return id;
  };
  const count = 1 + Math.floor(r() * 4);
  for (let k = 0; k < count; k++) one();
  if (seed % 3 === 1) {
    // a light inside a symbol, placed twice
    const inside = one();
    try {
      s.createSymbol([inside], `Lit ${seed}`);
      const index = s.doc.symbolDefs().find((d) => d.name === `Lit ${seed}`)?.index;
      if (index !== undefined) {
        s.insertSymbol(layer, index, { x: 100, y: 200 });
        s.insertSymbol(layer, index, { x: -300, y: 50 });
      }
    } catch {
      // a light createSymbol refuses: left as it is
    }
  }
  if (seed % 5 === 2) {
    // a lighting device (lightingDevice.ts) with no light object in it: buildLights3d finds no light under it, nor does the module
    const device: readonly PluginFieldSpec[] = [
      { name: "Light On", type: 2, value: true },
      { name: "RGBColor", type: 4, value: "65535,32896,0" },
      { name: "Brightness", type: 7, value: 1 },
      { name: "Field Angle", type: 7, value: 45 },
      { name: "Beam Angle", type: 7, value: 4 },
      { name: "Pan", type: 7, value: 30 },
      { name: "Tilt", type: 7, value: 20 },
      { name: "Invert pan", type: 2, value: false },
      { name: "Invert tilt", type: 2, value: false },
      { name: "Lit Fog", type: 2, value: false },
    ];
    try {
      s.addPluginObject(layer, "Lighting Device", device, { "Light On": true, Pan: 30, Tilt: 20 }, { x: 400, y: -600 }, 0);
    } catch {
      // a device addPluginObject refuses: left out
    }
  }
}

/** An empty site model (a DTM6 plug-in with no terrain records): the 3D walk finds no TIN and goes on to its bodies, of which it has none. */
function addEmptySiteModel(s: EditSession, seed: number): void {
  try {
    s.addPluginObject(s.doc.layers()[0]!.id, SITE_MODEL, [], {}, { x: seed * 10, y: -seed * 20 }, 15);
  } catch {
    // a plug-in addPluginObject refuses: left out
  }
}

/** The DTM6 plug-ins of `doc` (site models: model3d.ts's SITE_MODEL). */
function siteModels(doc: Model): string[] {
  return doc.recs.filter((r) => doc.pluginName(r) === SITE_MODEL).map((r) => r.guid);
}

function pickOf<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

const SEEDS = Number(process.env.DXF_HELD_SEEDS ?? 30);
let before = failures;
for (let seed = 1; seed <= SEEDS; seed++) {
  const s = madeUp(seed, 60 + seed * 7);
  // two seeds in three also carry symbols: definitions with text and rectangles, nested ones, and their instances
  if (seed % 3 !== 0) addSymbols(s, seed);
  // every drawing places lights (addLights): the module writes its plain ones and passes a lighting device with no light in it, as the TypeScript does
  addLights(s, seed);
  // one drawing in four holds an empty site model (the module writes it as the TypeScript does: no terrain)
  if (seed % 4 === 3) addEmptySiteModel(s, seed);
  const doc = s.doc as Model;
  siteNow = siteModels(doc).length > 0;
  for (const l of doc.layers()) doc.objects(l.id);
  sameAll(`made-up ${seed}`, doc, DXF_VERSIONS);
  // edited after the module holds its copy: the copy is kept in step, so the export still agrees
  s.addObject(doc.layers()[0]!.id, { kind: "rect", x0: 0, y0: 0, x1: 10, y1: 5 });
  sameAll(`made-up ${seed} after an edit`, doc);
  siteNow = false;
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${SEEDS} made-up drawings, ${variants(madeUp(1, 1).doc as Model, ["r12"]).length} option sets each`);

// ---- edits then export: move, delete, add, undo, redo ---------------------------------------------------------------
// The edits an editor makes on a drawing whose copy the module holds: a move, a delete, an add, then undo and redo of
// them. After each, both ways agree on every option set (r12 and 2018), so the copy and its object index are patched
// or let go in step with the drawing. The made-up drawings of the first seeds, with symbols and lights as above.
before = failures;
const EDIT_SEEDS = Math.min(SEEDS, 6);
for (let seed = 1; seed <= EDIT_SEEDS; seed++) {
  const s = madeUp(seed, 60 + seed * 7);
  if (seed % 3 !== 0) addSymbols(s, seed);
  addLights(s, seed);
  const doc = s.doc as Model;
  for (const l of doc.layers()) doc.objects(l.id);
  const layer = doc.layers()[0]!.id;
  const ids = doc.objects(layer).map((o) => o.id);
  s.moveObjects(ids.slice(0, 3), 30, -20);
  sameAll(`edits ${seed} after a move`, doc);
  s.deleteObjects(ids.slice(3, 5));
  sameAll(`edits ${seed} after a delete`, doc);
  s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 10, y1: 5 });
  sameAll(`edits ${seed} after an add`, doc);
  s.undo();
  sameAll(`edits ${seed} after an undo (the add)`, doc);
  s.undo();
  sameAll(`edits ${seed} after an undo (the delete)`, doc);
  s.redo();
  sameAll(`edits ${seed} after a redo (the delete)`, doc);
  s.undo();
  s.undo();
  sameAll(`edits ${seed} after undoing the move and the delete`, doc);
  s.redo();
  s.redo();
  sameAll(`edits ${seed} after redoing the move and the delete`, doc);
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${EDIT_SEEDS} made-up drawings edited (move, delete, add, undo, redo) and exported both ways`);

// ---- names in many scripts ---------------------------------------------------------------------------------------

// Layer, class and symbol names whose lower case the taken set compares (modernName's toLowerCase): Latin-1, Greek with a
// final sigma (ΟΔΟΣ and οδος), Turkish dotted I, Cyrillic, Japanese, a title-case digraph, and pairs that differ only in
// case, so the _2 suffix is found as the TypeScript finds it; the last drawing holds a letter whose case mapping is recent
// (Latin Extended-D), which the module hands over.
const NAME_SETS: string[][] = [
  ["Café", "CAFÉ", "Straße", "STRASSE", "Ωμέγα", "ΩΜΈΓΑ"],
  ["ΟΔΟΣ", "οδος", "ΟΔΟΣ Α", "οδοσ α", "Σ", "σ"],
  ["İstanbul", "i̇stanbul", "Лестница", "ЛЕСТНИЦА", "トイレ", "厕所", "ǅemal", "ǆemal"],
  ["Ꟊ plan", "ꟊ plan"],
];
before = failures;
let nameDrawings = 0;
for (const [k, names] of NAME_SETS.entries()) {
  const s = openVwx(blankDrawing("mm"), `names-${k}.vwx`);
  const first = s.doc.layers()[0]!.id;
  s.renameLayer(first, names[0]!);
  const layers = [first, ...names.slice(1).map((n) => s.createLayer(n))];
  for (const [j, n] of names.entries()) {
    // layers, classes and symbols share one name list in Vectorworks: each kind its own ending
    const cls = s.createClass(`${n} c`);
    const at = { x: j * 100, y: 0 };
    s.addObject(layers[j]!, { kind: "rect", x0: at.x, y0: 0, x1: at.x + 50, y1: 20 }, cls);
    const id = s.addObject(layers[j]!, { kind: "text", at, text: n, height: 5, hAlign: 1, angle: 0 }, cls);
    try {
      s.createSymbol([id], `${n} s`);
      const index = s.doc.symbolDefs().find((d) => d.name === `${n} s`)?.index;
      if (index !== undefined) s.insertSymbol(layers[0]!, index, { x: j * 100, y: 200 });
    } catch {
      // a name createSymbol refuses (one already taken): left as text
    }
  }
  const doc = s.doc as Model;
  for (const l of doc.layers()) doc.objects(l.id);
  sameAll(`names ${k}`, doc, DXF_VERSIONS);
  nameDrawings++;
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${nameDrawings} drawings named in many scripts`);

// ---- site models -------------------------------------------------------------------------------------------------

// The public sample with a site model (its terrain in aux records, built by model3d.ts's SITE_MODEL branch and
// model3d_walk.rs's), as it is, then edited in place (a site model can't be pasted into another drawing yet): a copy
// pasted, moved and turned, another made a symbol and placed twice more. Every export must route and agree.
const SITE_SAMPLE = join(ROOT, "vwx-rosetta/files/building.site_model.points/building.site_model.points.v2023.vwx");
before = failures;
const siteBefore = [siteCompared, siteHanded];
let siteDrawings = 0;
try {
  const s = openVwx(new Uint8Array(readFileSync(SITE_SAMPLE)), "site.vwx");
  const doc = s.doc as Model;
  const sites = siteModels(doc);
  const layer = doc.layers().find((l) => doc.objects(l.id).some((o) => sites.includes(o.id)))?.id;
  if (!sites.length || !layer) fail("the site-model sample has no site model on a layer");
  else {
    siteNow = true;
    for (const l of doc.layers()) doc.objects(l.id);
    sameAll("site model", doc, DXF_VERSIONS);
    siteDrawings++;
    const clip = s.copyObjects(sites);
    const turned = s.pasteObjects(layer, clip, 1000, 500);
    const t = Math.PI / 6;
    s.transformObjects(turned, { a: Math.cos(t), b: Math.sin(t), c: -Math.sin(t), d: Math.cos(t), e: 200, f: -300 });
    sameAll("site model, a copy pasted and turned", doc, DXF_VERSIONS);
    siteDrawings++;
    const inside = s.pasteObjects(layer, clip, -3000, 200);
    s.createSymbol(inside, "Site model symbol");
    const index = doc.symbolDefs().find((d) => d.name === "Site model symbol")?.index;
    if (index === undefined) fail("the site model's symbol was not made");
    else {
      s.insertSymbol(layer, index, { x: 5000, y: 0 });
      s.insertSymbol(layer, index, { x: -5000, y: 700 });
    }
    sameAll("site model, in a symbol placed three times", doc, DXF_VERSIONS);
    siteDrawings++;
    const reason = routeReason(doc, {});
    if (reason !== null) fail(`the site-model sample is handed over: ${reason}`);
  }
} catch (e) {
  if ((e as NodeJS.ErrnoException).code === "ENOENT") console.log(`skip the site-model sample (not found under ${ROOT})`);
  else fail(`site model: ${(e as Error).message}`);
}
siteNow = false;
console.log(`${failures === before ? "ok  " : "FAIL"} ${siteDrawings} drawings with a site model with terrain, ${siteCompared - siteBefore[0]!} exports compared, ${siteHanded - siteBefore[1]!} handed`);

// ---- Vectorworks samples ---------------------------------------------------------------------------------------

const stride = Math.max(1, Number(process.env.DXF_HELD_STRIDE ?? 1));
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
  for (const l of doc.layers()) doc.objects(l.id);
  // a drawing with a site model routes unless something else in it is gated (a lighting device, a plug-in light)
  siteNow = siteModels(doc).length > 0;
  sameAll(path.split("/").slice(-2).join("/"), doc, ["r12", "2018"]);
  if (siteNow) {
    const reason = routeReason(doc, {});
    if (reason !== null && !/lighting device|plug-in light/.test(reason)) fail(`${path.split("/").pop()}: a site model's drawing is handed over: ${reason}`);
  }
  siteNow = false;
  if (publicFiles.includes(path)) {
    const reason = routeReason(doc, {});
    if (reason === null) routedPublic++;
    else reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${samples} Vectorworks samples, r12 and 2018, every option set`);
console.log(`routed ${routedPublic} of ${publicFiles.length} public samples; handed, by reason (counts only):`);
for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${n} x ${r}`);

console.log("every hand-over of the exports compared, by reason (exports, drawings):");
for (const [r, by] of [...handedBy].sort((a, b) => b[1].exports - a[1].exports)) console.log(`  ${by.exports} exports, ${by.drawings.size} drawings: ${r}`);
if (process.env.DXF_HELD_WHO) for (const [r, by] of handedBy) console.log(`  ${r}: ${[...by.drawings].join(", ")}`);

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

/** One drawing's row: the TypeScript warm and first call, the module's first call after warmExportDxf, and warm. */
async function timing(name: string, bytes: Uint8Array): Promise<void> {
  // the module started afresh now if the sections before took it past its 1 GB cap (wasm.ts's HOLD_CAP_BYTES renews it at
  // the next pause, which loses what it holds): otherwise that lands in the pause after warmExportDxf below and the row
  // shows the first export handed over for a closed copy
  gc?.();
  await sleep(300);
  // the TypeScript's first call on a fresh document (no index built)
  const cold = openVwx(bytes, "cold.vwx").doc as Model;
  gc?.();
  const tsFirst = performance.now();
  exportDxfPartsTs(cold, {});
  const tsFirstMs = performance.now() - tsFirst;
  // the TypeScript with its object index built (the editor has drawn the drawing), each export its own
  const a = openVwx(bytes, "a.vwx").doc as Model;
  for (const l of a.layers()) a.objects(l.id);
  const ts = best(5, () => exportDxfPartsTs(a, {}));
  // the module: its first export right after warmExportDxf (the dialog open), then warm
  const b = openVwx(bytes, "b.vwx").doc as Model;
  for (const l of b.layers()) b.objects(l.id);
  gc?.();
  // the warm-up and the steps it answers (a drawing with Parasolid bodies not decoded yet: its index, then its 3D walk),
  // each in its own moment as the editor runs them
  let next = warmExportDxf(b);
  while (next) {
    await sleep(50);
    next = next();
  }
  await sleep(300);
  let t = performance.now();
  const first = exportDxfHeld(b, {});
  const firstMs = performance.now() - t;
  const warm = best(5, () => exportDxfHeld(b, {}));
  const objects = a.layers().reduce((n, l) => n + a.objects(l.id).length, 0);
  const route = first === null ? "TypeScript (handed)" : "module";
  console.log(`| ${name} | ${objects.toLocaleString("en")} | ${tsFirstMs.toFixed(2)} | ${ts.toFixed(2)} | ${first === null ? "handed" : firstMs.toFixed(2)} | ${first === null ? "handed" : warm.toFixed(2)} | ${first === null ? "-" : (ts / warm).toFixed(2)} | ${route} |`);
}
console.log("| drawing | objects | TypeScript first call, ms | TypeScript warm, ms | module first call after warmExportDxf, ms | module warm, ms | TypeScript warm / module warm | route |");
console.log("|---|---|---|---|---|---|---|---|");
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

console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} exports compared, ${handed} handed to the TypeScript, ${failures} failures; with a site model ${siteCompared} compared, ${siteHanded} handed`);
process.exitCode = failures === 0 ? 0 : 1;
