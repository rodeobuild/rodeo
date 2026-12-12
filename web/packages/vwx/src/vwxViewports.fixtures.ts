// The drawings and helpers the Model-read checks share (vwxViewportsWasm.check.ts, vwxGatherWasm.check.ts): made-up
// drawings with sheets of plan viewports and design-layer viewports, seeded edits through the session, the object-index
// inputs the module takes from the caller (each layer's objects' box), and running a read on both sides.

import { HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { guidOf, type Model } from "./model.ts";
import type { Rec } from "./records.ts";
import type { BBox, EditSession, NewShape } from "./types.ts";
import { wasm } from "./wasm.ts";

/** drawnBox's b for each layer: the union of its objects' finite bounds, in the index's order (null when none). */
export function boxesOf(m: Model): Map<string, BBox | null> {
  const out = new Map<string, BBox | null>();
  for (const l of m.layers()) {
    let b: BBox | null = null;
    for (const o of m.objects(l.id)) {
      const ob = o.bounds ?? o.shape?.bbox;
      if (ob && [ob.x0, ob.y0, ob.x1, ob.y1].every(Number.isFinite))
        b = b ? { x0: Math.min(b.x0, ob.x0), y0: Math.min(b.y0, ob.y0), x1: Math.max(b.x1, ob.x1), y1: Math.max(b.y1, ob.y1) } : ob;
    }
    out.set(l.id, b);
  }
  return out;
}

export type TsOutcome = { value: unknown } | { error: string };
export type Outcome = TsOutcome | { handed: string };
export function ts(f: () => unknown): TsOutcome {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
export function mod(op: number, input: unknown): Outcome {
  try {
    return { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: (e as Error).message };
  }
}

/** A small seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
export const VIS = ["visible", "grayed", "hidden"] as const;

/** A plan viewport on `sheet` showing some of the design layers, with some classes set. */
export function addViewport(s: EditSession, sheet: string, r: () => number): void {
  const designs = s.doc.layers().filter((l) => l.kind === "design");
  if (designs.length === 0) return;
  const x = Math.floor(r() * 400);
  const y = Math.floor(r() * 300);
  const classes = s.doc.classes();
  s.createViewport(sheet, {
    scale: pick(r, [1, 20, 48, 100]),
    box: { x0: x, y0: y, x1: x + 80 + Math.floor(r() * 200), y1: y + 60 + Math.floor(r() * 150) },
    at: { x: Math.floor(r() * 20000), y: Math.floor(r() * 20000) },
    layers: designs.filter(() => r() < 0.7).map((l) => ({ id: l.id, visibility: pick(r, VIS) })),
    classes: classes.filter(() => r() < 0.3).map((c) => ({ index: c.index, visibility: pick(r, VIS) })),
  });
}

// A design-layer viewport, made as Vectorworks keeps one: a plug-in object holding a DLVP_LAYER record (type 29, the
// layer's name index at +0xec) per layer it has an entry for, and an aux record tagged TVLD listing each layer's and class's
// visibility (counts at +0x5a and +0x5c, entries of 8 bytes from +0x72: name u32, visibility i16). The session has no
// tool for one, so its own plan, aux and commit steps attach the records (an edit like any other: undone and redone).
const DLVP_LAYER = 29;
const AUX = 76;
type Internals = {
  plan(): unknown;
  object(id: string): Rec;
  newAux(type: number, body: Uint8Array): Uint8Array;
  addAuxes(p: unknown, r: Rec, ds: readonly Uint8Array[]): void;
  commit(p: unknown, kind: string, ids: string[]): void;
};
export const VIS_CODE: Record<(typeof VIS)[number], number> = { visible: 0, grayed: 2, hidden: -1 };
export function addDlvp(s: EditSession, on: string, r: () => number): void {
  const m = s.doc as Model;
  const designs = m.layers().filter((l) => l.kind === "design");
  const nameOf = (id: string): number => (m as unknown as { layerRecs: Rec[] }).layerRecs.find((x) => guidOf(x) === id)!.nameIndex;
  const shows = designs.filter(() => r() < 0.6).map((l) => ({ name: nameOf(l.id), vis: VIS_CODE[pick(r, VIS)] }));
  const listed = shows.filter(() => r() < 0.8);
  const classes = m.classes().filter(() => r() < 0.3).map((c) => ({ name: c.index, vis: VIS_CODE[pick(r, VIS)] }));
  const id = s.addPluginObject(on, "Rodeo Check DLVP", [], {}, { x: Math.floor(r() * 20000), y: Math.floor(r() * 20000) }, pick(r, [0, 0, 30, 90]));
  const x = s as unknown as Internals;
  const p = x.plan();
  const rec = x.object(id);
  const records = shows.map((l) => {
    const body = new Uint8Array(0xa0);
    new DataView(body.buffer).setUint32(0xec - 0x50, l.name, true);
    return x.newAux(DLVP_LAYER, body);
  });
  const n = listed.length + classes.length;
  const list = new Uint8Array(0x22 + 8 * n);
  const dv = new DataView(list.buffer);
  list.set([0x54, 0x56, 0x4c, 0x44], 0); // "TVLD"
  dv.setUint16(0x0a, listed.length, true);
  dv.setUint16(0x0c, classes.length, true);
  [...listed, ...classes].forEach((e, i) => {
    dv.setUint32(0x22 + 8 * i, e.name, true);
    dv.setInt16(0x22 + 8 * i + 4, e.vis, true);
  });
  records.push(x.newAux(AUX, list));
  x.addAuxes(p, rec, records);
  x.commit(p, "all", [id]);
}

/** One seeded edit through the session (a refused one is fine: the reads must still agree). */
export function randomEdit(s: EditSession, r: () => number): string {
  const doc = s.doc;
  const designs = doc.layers().filter((l) => l.kind === "design");
  const sheets = doc.layers().filter((l) => l.kind === "sheet");
  const k = Math.floor(r() * 11);
  const x = Math.floor(r() * 20000);
  const y = Math.floor(r() * 20000);
  switch (k) {
    case 0:
    case 1:
      if (designs.length) s.addObject(pick(r, designs).id, { kind: "rect", x0: x, y0: y, x1: x + 500, y1: y + 300 }, undefined, { penFore: 3 });
      return "add";
    case 2:
      if (sheets.length) addViewport(s, pick(r, sheets).id, r);
      return "viewport";
    case 3:
      s.createLayer(`Sheet ${Math.floor(r() * 40)}`, "sheet");
      return "sheet";
    case 4:
      s.createLayer(`Layer ${Math.floor(r() * 40)}`, "design", pick(r, [1, 50, 100]));
      return "layer";
    case 5:
      s.createClass(`Check-${Math.floor(r() * 30)}`);
      return "class";
    case 6: {
      const all = doc.layers();
      if (all.length > 2 && r() < 0.4) s.deleteLayer(pick(r, all).id);
      return "delete layer";
    }
    case 7: {
      const on = designs.length ? pick(r, designs).id : null;
      const ids = on ? doc.objects(on).map((o) => o.id) : [];
      if (ids.length) s.moveObjects([pick(r, ids)], 300, -200);
      return "move";
    }
    case 8:
      if (s.canUndo()) s.undo();
      return "undo";
    case 9:
      if (designs.length) addDlvp(s, pick(r, designs).id, r);
      return "design-layer viewport";
    default:
      if (s.canRedo()) s.redo();
      return "redo";
  }
}


/** A blank drawing with a few design layers of objects, classes, and sheets of plan viewports over them. */
export function madeUp(seed: number, objects: number, sheets: number, viewports: number): EditSession {
  const r = rng(seed);
  const s = openVwx(blankDrawing(r() < 0.5 ? "mm" : "ftin"), `made-up-${seed}.vwx`);
  for (let i = 0; i < 3; i++) s.createClass(`Made ${i}`);
  const designs = [s.doc.layers()[0].id, s.createLayer("Second", "design"), s.createLayer("Third", "design", 50)];
  const chunk = 20000;
  for (let at = 0; at < objects; at += chunk) {
    const shapes: NewShape[] = [];
    for (let i = at; i < Math.min(objects, at + chunk); i++) {
      const x = Math.floor(r() * 50000);
      const y = Math.floor(r() * 50000);
      shapes.push(i % 2 ? { kind: "rect", x0: x, y0: y, x1: x + 400, y1: y + 250 } : { kind: "line", a: { x, y }, b: { x: x + 600, y: y + 70 } });
    }
    s.addObjects(designs[Math.floor(at / chunk) % designs.length], shapes);
  }
  // design-layer viewports: on each layer, showing others (and so through one another, and round in a ring)
  for (let k = 0; k < 2 + (seed % 3); k++) addDlvp(s, designs[k % designs.length], r);
  for (let k = 0; k < sheets; k++) {
    const sheet = s.createLayer(`Sheet ${k + 1}`, "sheet");
    for (let v = 0; v < viewports; v++) addViewport(s, sheet, r);
  }
  return s;
}

/** Drops the module's cached tree and Doc of held drawing `id` (an empty splice: the records stay as they are). */
export function dropDoc(id: number): void {
  wasm.strict(705, [id, [], [], new Uint8Array(0)]);
}

export function best(runs: number, f: () => unknown, timesItself = false): number {
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    const own = f();
    b = Math.min(b, timesItself ? (own as number) : performance.now() - t);
  }
  return b;
}
