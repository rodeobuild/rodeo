// Checks Model.hasObjects, the held exports' gate (the pdf and svg packages' bigEnoughToHold: Export PDF, Print, Export
// SVG, the EPSF and metafile page, and their warm-ups), against the gate as it was: layers() then objects() of each layer
// until one lists an object, which builds the TypeScript object index. Run from web/:
//   node --import tsx packages/vwx/src/heldGates.check.ts
// Each drawing is opened three times from its bytes: the old gate on one, hasObjects on a fresh open (which must leave the
// index unbuilt) and hasObjects again once the index is built; all three must agree. Also Model.layerIds against
// layers()' ids (warmHeldExport's layers for SVG and the page). Drawings: every public sample under
// ~/Desktop/openvwx-scratch/version-samples (vwx and vwx-rosetta, .vwx and .sta; each also with its first symbol
// definition open), and made-up drawings (empty, one layer or several, design and sheet, hidden, objects on some
// layers only, everything deleted, walls, plug-ins, a Heliodon, groups, symbols, sheet viewports; createViewport
// refuses a design layer, so design-layer viewports come from the samples), live after their edits too (the index left
// stale) and reopened from their bytes. The kinds each made-up drawing got are counted and printed.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import type { EditSession } from "./types.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let failures = 0;
let compared = 0;
let withObjects = 0;
let drawings = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 40) console.log(`FAIL ${what}`);
};

/** The gate before hasObjects: the pdf and svg packages' bigEnoughToHold at one object. */
function oldGate(doc: Model): boolean {
  let n = 0;
  for (const l of doc.layers()) if ((n += doc.objects(l.id).length) >= 1) return true;
  return false;
}

const indexBuilt = (doc: Model): boolean => (doc as unknown as { idx: unknown }).idx !== null;

/** The three answers for the drawing in `bytes`; `live` is the drawing those bytes came from, asked before and after. */
function compare(what: string, bytes: Uint8Array, live?: Model): void {
  let was: boolean;
  try {
    was = oldGate(openVwx(bytes, "a.vwx").doc as Model);
  } catch (e) {
    // the old gate threw (the index could not be built): the new one need not, but say so
    console.log(`note ${what}: the old gate threw (${e instanceof Error ? e.message : String(e)})`);
    return;
  }
  const fresh = openVwx(bytes, "b.vwx").doc as Model;
  if (indexBuilt(fresh)) fail(`${what}: the index was built by the open`);
  const now = fresh.hasObjects();
  if (indexBuilt(fresh)) fail(`${what}: hasObjects built the index`);
  if (now !== was) fail(`${what}: hasObjects ${now}, the old gate ${was}`);
  const ids = fresh.layerIds();
  if (indexBuilt(fresh)) fail(`${what}: layerIds built the index`);
  const want = fresh.layers().map((l) => l.id);
  if (JSON.stringify(ids) !== JSON.stringify(want)) fail(`${what}: layerIds differ from layers()`);
  const built = fresh.hasObjects();
  if (built !== was) fail(`${what}: hasObjects with the index built ${built}, the old gate ${was}`);
  if (live) {
    const liveNow = live.hasObjects();
    const liveWas = oldGate(live);
    if (liveNow !== liveWas) fail(`${what} (live): hasObjects ${liveNow}, the old gate ${liveWas}`);
    if (liveWas !== was) fail(`${what} (live): ${liveWas}, reopened ${was}`);
  }
  // an open symbol definition is indexed as one more layer: the gate reads the index then, as before
  const defs = fresh.symbolDefs();
  if (defs.length > 0) {
    const a = openVwx(bytes, "c.vwx").doc as Model;
    const b = openVwx(bytes, "d.vwx").doc as Model;
    a.openSymbol(defs[0]!.index);
    b.openSymbol(defs[0]!.index);
    const x = b.hasObjects();
    const y = oldGate(a);
    if (x !== y) fail(`${what}, symbol open: hasObjects ${x}, the old gate ${y}`);
    compared++;
  }
  compared++;
  drawings++;
  if (was) withObjects++;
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

/** How many of each kind of object the made-up drawings got (a kind that always failed would test nothing). */
const kinds = new Map<string, number>();
const count = (k: string): void => void kinds.set(k, (kinds.get(k) ?? 0) + 1);

function madeUp(seed: number): EditSession {
  const r = rng(seed);
  const s = openVwx(blankDrawing(seed % 2 ? "mm" : "ftin"), `made-up-${seed}.vwx`);
  const first = s.doc.layers()[0]!.id;
  const design = [first];
  const sheets: string[] = [];
  const extra = Math.floor(r() * 4);
  for (let k = 0; k < extra; k++) {
    const sheet = r() < 0.35;
    const id = s.createLayer(`L${k}`, sheet ? "sheet" : "design");
    (sheet ? sheets : design).push(id);
  }
  const p = () => ({ x: (r() - 0.5) * 2000, y: (r() - 0.5) * 2000 });
  // objects on a few of the design layers only (none on some drawings)
  const n = seed % 5 === 0 ? 0 : Math.floor(r() * 12);
  const made: string[] = [];
  for (let k = 0; k < n; k++) {
    const layer = design[Math.floor(r() * design.length)]!;
    const kind = Math.floor(r() * 9);
    const at = p();
    try {
      if (kind === 0) made.push(s.addObject(layer, { kind: "line", a: at, b: p() }));
      else if (kind === 1) made.push(s.addObject(layer, { kind: "rect", x0: at.x, y0: at.y, x1: at.x + 100, y1: at.y + 50 }));
      else if (kind === 2) made.push(s.addObject(layer, { kind: "locus", at }));
      else if (kind === 3) made.push(s.addObject(layer, { kind: "text", at, text: "a", height: 5 }));
      else if (kind === 4) made.push(...s.addPlainWalls(layer, [{ start: at, end: p(), thickness: 200, bottom: 0, top: 2500 }]));
      else if (kind === 5) made.push(s.addPluginObject(layer, "Rodeo Path Check", [{ name: "Name", type: 4, value: "" }], { Name: "Hall" }, at, 0));
      else if (kind === 6) made.push(s.makeHeliodon(layer, at));
      else if (kind === 7) made.push(s.addObject(layer, { kind: "polygon", points: [at, p(), p()], closed: true }));
      else made.push(s.addObject(layer, { kind: "arc", center: at, radius: 30, startAngle: 0, sweepAngle: 360 }));
      count(`kind ${kind}`);
    } catch {
      // a kind this drawing can't take: left out
    }
  }
  const live = () => made.filter((id) => s.doc.object(id));
  if (r() < 0.3 && live().length >= 2) {
    try {
      s.groupObjects(live().slice(0, 2));
      count("group");
    } catch {
      // objects on different layers: not grouped
    }
  }
  if (r() < 0.3 && live().length >= 1) {
    try {
      s.createSymbol([live()[0]!], `S${seed}`);
      count("symbol");
    } catch {
      // not made into a symbol
    }
  }
  // a sheet viewport, and a design-layer viewport (its layer entries are data the index leaves out)
  for (const target of [sheets[0], design.length > 1 ? design[0] : undefined]) {
    if (!target || r() >= 0.6) continue;
    try {
      const shown = design.filter((id) => id !== target).map((id) => ({ id, visibility: "visible" as const }));
      s.createViewport(target, { scale: 50, box: { x0: 0, y0: 0, x1: 200, y1: 100 }, at: { x: 0, y: 0 }, layers: shown, classes: [] });
      count(target === sheets[0] ? "sheet viewport" : "design-layer viewport");
    } catch {
      // no viewport
    }
  }
  if (r() < 0.3) s.setLayerVisibility(design[design.length - 1]!, "hidden");
  // everything taken away again, leaving the layers empty
  if (r() < 0.2) {
    const ids = s.doc.layers().flatMap((l) =>
      s.doc
        .objects(l.id)
        .filter((o) => !o.id.includes("/") && o.parentId === null)
        .map((o) => o.id),
    );
    if (ids.length) {
      s.deleteObjects(ids);
      count("all deleted");
    }
  }
  // an edit after the last read, so the live drawing's index is stale when its gate is asked
  const left = live();
  if (left.length && r() < 0.5) s.moveObjects([left[0]!], 1, 1);
  return s;
}

const SEEDS = Number(process.env.HELD_GATE_SEEDS ?? 300);
let before = failures;
compare("blank mm", blankDrawing("mm"));
compare("blank ftin", blankDrawing("ftin"));
for (let seed = 1; seed <= SEEDS; seed++) {
  const s = madeUp(seed);
  compare(`made-up ${seed}`, s.doc.toBytes(), s.doc as Model);
}
// a big one: 100,000 objects on the last of three layers
{
  const s = openVwx(blankDrawing("mm"), "big.vwx");
  s.createLayer("empty", "design");
  const plan = s.createLayer("plan", "design");
  for (let k = 0; k < 100000; k++)
    s.addObject(plan, {
      kind: "line",
      a: { x: k, y: 0 },
      b: { x: k + 1, y: 1 },
    });
  compare("made-up, 100,000 objects", s.doc.toBytes());
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${SEEDS + 3} made-up drawings (${[...kinds].map(([k, v]) => `${k}: ${v}`).join(", ")})`);

// ---- the Vectorworks samples --------------------------------------------------------------------------------------

const ROOT = join(process.env.HOME ?? "/Users/cal", "Desktop/openvwx-scratch/version-samples");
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
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}
const files = [...vwxFiles(join(ROOT, "vwx"), []), ...vwxFiles(join(ROOT, "vwx-rosetta/files"), [])];
before = failures;
let samples = 0;
for (const path of files) {
  const bytes = new Uint8Array(readFileSync(path));
  try {
    openVwx(bytes, "x.vwx");
  } catch {
    continue;
  }
  samples++;
  compare(path.split("/").slice(-2).join("/"), bytes);
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${samples} Vectorworks samples`);
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} gates compared on ${drawings} drawings (${withObjects} with objects, ${drawings - withObjects} without), ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
