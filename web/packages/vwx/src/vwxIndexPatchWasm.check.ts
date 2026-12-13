// Checks the module's object index patched after an edit (model_index.rs's patch, kept across the edit by held_doc.rs)
// against the index built whole from the same records, to the value, layer by layer (operation 1090). Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/vwxIndexPatchWasm.check.ts
// Each drawing (made-up ones and the public samples under ~/Desktop/openvwx-scratch/version-samples, every
// INDEX_PATCH_STRIDE-th, default 2) has its index built in its mirror, then takes a run of seeded edits: moves,
// additions, deletions, duplicates, text, attributes, classes, groups and ungroups, undo and redo, several between
// reads and one at a time, and edits the patch must refuse (a class's visibility, a new layer, a renamed layer). After
// each run every layer's list from the patched index is compared with a second mirror of the same records, built whole.
// How often it patched rather than built whole is counted, and the time of each. A difference is a failure.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { wasm } from "./wasm.ts";
import { HeldMirror } from "./heldModel.ts";
import type { Model } from "./model.ts";
import type { EditSession } from "./types.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let failures = 0;
let compared = 0;
let patched = 0;
let whole = 0;
let patchMs = 0;
let wholeMs = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 30) console.log(`FAIL ${what}`);
};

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

/** Every layer's list from the drawing's mirror (its index kept or patched), against a fresh mirror's built whole. */
function compare(what: string, m: Model): void {
  const held = m.heldMirror();
  if (!held) return;
  const units = m.info.units;
  const t0 = performance.now();
  let counts: { patched?: boolean } = {};
  try {
    counts = wasm.strict(1092, [held.id, units]) as { patched?: boolean };
  } catch {
    // a layer whose list is an error: the lists below say so, both ways
  }
  const ms = performance.now() - t0;
  if (counts.patched) {
    patched++;
    patchMs += ms;
  } else {
    whole++;
    wholeMs += ms;
  }
  const fresh = HeldMirror.open((m as unknown as { datas: Uint8Array[] }).datas);
  if (!fresh) return;
  try {
    const n = m.layers().length;
    for (let k = 0; k < n; k++) {
      let a: unknown;
      let b: unknown;
      try {
        a = wasm.strict(1090, [held.id, k, units]);
      } catch (e) {
        a = { error: (e as Error).message };
      }
      try {
        b = wasm.strict(1090, [fresh.id, k, units]);
      } catch (e) {
        b = { error: (e as Error).message };
      }
      compared++;
      const d = differ(b, a);
      if (d) fail(`${what}, layer ${k}${counts.patched ? " (patched)" : ""}: ${d}`);
    }
  } finally {
    fresh.close();
  }
}

/** One seeded edit to the drawing; false when it had nothing to edit. */
function edit(s: EditSession, r: () => number): void {
  const m = s.doc as Model;
  const layers = m.layers();
  if (layers.length === 0) return;
  const layer = layers[Math.floor(r() * layers.length)]!;
  const objs = m.objects(layer.id).filter((o) => o.parentId === null);
  const pick = (n: number) => Array.from({ length: Math.min(n, objs.length) }, () => objs[Math.floor(r() * objs.length)]!.id).filter((v, i, a) => a.indexOf(v) === i);
  const p = () => ({ x: (r() - 0.5) * 1000, y: (r() - 0.5) * 1000 });
  const k = Math.floor(r() * 13);
  try {
    if (k === 0 && objs.length) s.moveObjects(pick(1 + Math.floor(r() * 3)), r() * 10, -r() * 10);
    else if (k === 1) s.addObject(layer.id, { kind: "rect", ...{ x0: 0, y0: 0, x1: 10 + r() * 50, y1: 5 + r() * 20 } });
    else if (k === 2) s.addObject(layer.id, { kind: "text", at: p(), text: "edit " + Math.floor(r() * 100), height: 3 });
    else if (k === 3 && objs.length) s.deleteObjects(pick(1 + Math.floor(r() * 2)));
    else if (k === 4 && objs.length) s.duplicateObjects(pick(2), 5, 5);
    else if (k === 5 && objs.length) s.setAttributes(pick(3), { penFore: Math.floor(r() * 255), fillPattern: 1 });
    else if (k === 6 && objs.length > 1) s.groupObjects(pick(3));
    else if (k === 7 && objs.length) s.ungroupObjects(pick(2));
    else if (k === 8 && s.canUndo()) s.undo();
    else if (k === 9 && s.canRedo()) s.redo();
    else if (k === 10 && objs.length) {
      const t = objs.find((o) => o.kind === "text");
      if (t) s.setText(t.id, "changed " + Math.floor(r() * 99));
      else s.addObject(layer.id, { kind: "line", a: p(), b: p() });
    } else if (k === 11) s.addObject(layer.id, { kind: "polyline", points: [p(), p(), p(), p()], closed: true });
    else if (k === 12 && objs.length) {
      const classes = m.classes();
      if (classes.length) s.setObjectClass(pick(2), classes[Math.floor(r() * classes.length)]!.index);
    } else s.addObject(layer.id, { kind: "line", a: p(), b: p() });
  } catch {
    // an edit the drawing refuses (a locked object, a group of one): the drawing is as it was
  }
}

/** Edits the patch must refuse, then build whole: classes, layers. */
function wholeEdit(s: EditSession, r: () => number): void {
  const m = s.doc as Model;
  const k = Math.floor(r() * 3);
  try {
    const classes = m.classes();
    if (k === 0 && classes.length) s.setClassVisibility(classes[0]!.index, r() < 0.5 ? "grayed" : "visible");
    else if (k === 1) s.createLayer("added " + Math.floor(r() * 99));
    else s.renameLayer(m.layers()[0]!.id, "renamed " + Math.floor(r() * 99));
  } catch {
    // refused
  }
}

function run(what: string, s: EditSession, seed: number, rounds: number): void {
  const m = s.doc as Model;
  if (!m.heldMirror()) return;
  compare(`${what} as opened`, m);
  const r = rng(seed);
  for (let round = 0; round < rounds; round++) {
    const n = round % 3 === 2 ? 4 : 1;
    for (let k = 0; k < n; k++) edit(s, r);
    compare(`${what} round ${round} (${n} edit${n > 1 ? "s" : ""})`, m);
    if (round % 7 === 6) {
      wholeEdit(s, r);
      compare(`${what} round ${round}, a class or layer edit`, m);
    }
  }
}

// ---- made-up drawings -------------------------------------------------------------------------------------------

function madeUp(seed: number, n: number): EditSession {
  const r = rng(seed);
  const s = openVwx(blankDrawing("mm"), `made-up-${seed}.vwx`);
  const plan = s.doc.layers()[0]!.id;
  const second = s.createLayer("second");
  for (let k = 0; k < n; k++) {
    const at = { x: r() * 1000, y: r() * 1000 };
    const layer = r() < 0.7 ? plan : second;
    if (k % 5 === 0) s.addObject(layer, { kind: "text", at, text: "Room " + k, height: 4 });
    else if (k % 3 === 0) s.addObject(layer, { kind: "rect", x0: at.x, y0: at.y, x1: at.x + 30, y1: at.y + 20 });
    else s.addObject(layer, { kind: "line", a: at, b: { x: at.x + 10, y: at.y + 5 } });
  }
  return s;
}

const SEEDS = Number(process.env.INDEX_PATCH_SEEDS ?? 12);
let before = failures;
for (let seed = 1; seed <= SEEDS; seed++) {
  const s = madeUp(seed, 30 + seed * 20);
  // group some, so edits reach inside containers
  const m = s.doc as Model;
  const ids = m.objects(m.layers()[0]!.id).slice(0, 6).map((o) => o.id);
  try {
    s.groupObjects(ids);
  } catch {}
  run(`made-up ${seed}`, s, seed, 30);
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${SEEDS} made-up drawings`);

// ---- the public samples -----------------------------------------------------------------------------------------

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
    else if (name.endsWith(".vwx")) out.push(p);
  }
  return out;
}
const files = [...vwxFiles(join(ROOT, "vwx"), []), ...vwxFiles(join(ROOT, "vwx-rosetta/files"), [])];
const stride = Math.max(1, Number(process.env.INDEX_PATCH_STRIDE ?? 2));
before = failures;
let samples = 0;
for (let i = 0; i < files.length; i += stride) {
  const path = files[i]!;
  let s: EditSession;
  try {
    s = openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop() ?? "s.vwx");
  } catch {
    continue;
  }
  samples++;
  run(path.split("/").slice(-2).join("/"), s, i + 1, 10);
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${samples} samples`);

// ---- timing: an edit to a 100,000-object drawing ---------------------------------------------------------------

{
  const s = openVwx(blankDrawing("mm"), "big.vwx");
  const plan = s.doc.layers()[0]!.id;
  for (let k = 0; k < 100000; k++) {
    if (k % 10 === 0) s.addObject(plan, { kind: "text", text: "Room " + k, at: { x: k, y: 0 }, height: 4 });
    else s.addObject(plan, { kind: "line", a: { x: k, y: 0 }, b: { x: k + 1, y: 1 } });
  }
  const b = openVwx(s.doc.toBytes(), "b.vwx");
  const m = b.doc as Model;
  const held = m.heldMirror()!;
  let t = performance.now();
  wasm.strict(1092, [held.id, m.info.units]);
  const built = performance.now() - t;
  const ids = m.objects(plan).slice(50000, 50002).map((o) => o.id);
  b.moveObjects(ids, 1, 1);
  m.heldMirror();
  t = performance.now();
  const c = wasm.strict(1092, [m.heldMirror()!.id, m.info.units]) as { patched?: boolean };
  const after = performance.now() - t;
  console.log(`100,000 objects: index built whole ${built.toFixed(1)} ms; after moving two objects ${after.toFixed(1)} ms (${c.patched ? "patched" : "built whole"})`);
}

console.log(
  `${failures === 0 ? "ok" : "FAIL"}: ${compared} layer lists compared, ${patched} indexes patched (${(patchMs / Math.max(1, patched)).toFixed(2)} ms each), ${whole} built whole (${(wholeMs / Math.max(1, whole)).toFixed(2)} ms each), ${failures} failures`,
);
process.exitCode = failures === 0 ? 0 : 1;
