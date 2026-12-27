// What a drawing says of its layers and classes by their name index, away from the layers and classes themselves.
//
//   the drawing's view (43, the first record attached to the class list's member "VtlM"; saved views come after it): the
//     active layer, the active class and, from 2026 on, the phase; then every layer, and every class, each with how it
//     shows
//   "OUER", attached to the class list: which layers and classes are picked in the palettes, mostly the active ones
//   a viewport (122): layers and classes with how each shows in it, not always all
//
// In every one of the 365 files here that Vectorworks saved, 2020 to 2027, the first view lists exactly the drawing's layers
// and classes in their order, and names as active the layer whose record is marked so; and none of these names an index
// no layer or class has (FORMAT.md §2, "What a drawing says of its layers and classes"). Rodeo adds and deletes layers and
// classes without them, and a drawing it began before 2026-12-05 had neither a view nor "OUER".

import { setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import { isActive } from "./activeLayer.ts";
import { type Form, type FormNode, tagOf, typeOf } from "./formTree.ts";

const NAME = 0x1a;
const LAYER = 31;
const VIEW = 43;
const CLASS_LIST = 57;
const CLASS = 94;
const VIEWPORT = 122;
/** the class None, which every drawing has at 2 */
const NONE = 2;
const HEAD = 0x50;

const tagged = (n: FormNode, tag: string): boolean => typeOf(n.data) === 76 && tagOf(n.data) === tag;

interface Known {
  /** the drawing's layers and classes, in order */
  readonly layers: readonly number[];
  readonly classes: readonly number[];
  readonly active: number;
  /** the first phase, 0 before 2026 */
  readonly phase: number;
}

function known(form: Form, year: number): Known {
  const list = form.document.find((n) => typeOf(n.data) === CLASS_LIST);
  const layers = form.layers.filter((n) => typeOf(n.data) === LAYER);
  const phases = list?.members.find((n) => tagged(n, "LSHP"));
  return {
    layers: layers.map((n) => u16(n.data, NAME)),
    classes: (list?.members ?? []).filter((n) => typeOf(n.data) === CLASS).map((n) => u16(n.data, NAME)),
    active: u16((layers.find((n) => isActive(n.data)) ?? layers[0])?.data ?? new Uint8Array(HEAD), NAME),
    phase: year >= 2026 && phases?.aux.length ? u16(phases.aux[0].data, NAME) : 0,
  };
}

// ---- views (43) ------------------------------------------------------------------------------------------------

type Shown = [index: number, how: number];

/** where a view names its layer; its class and phase follow */
const viewAt = (year: number): number => (year >= 2025 ? 0x142 : 0x130);
const listsAt = (year: number): number => viewAt(year) + (year >= 2026 ? 12 : 8) + 2;

/** A view's lists of layers and classes, and its record up to them; null when they don't end it. */
function viewLists(d: Uint8Array, year: number): { layers: Shown[]; classes: Shown[] } | null {
  let p = listsAt(year);
  const list = (): Shown[] | null => {
    if (p + 2 > d.length) return null;
    const count = u16(d, p);
    p += 2;
    if (p + 5 * count > d.length) return null;
    const out = Array.from({ length: count }, (_, i): Shown => [u32(d, p + 5 * i), d[p + 5 * i + 4]]);
    p += 5 * count;
    return out;
  };
  const layers = list();
  const classes = layers && list();
  return layers && classes && p === d.length ? { layers, classes } : null;
}

function withLists(d: Uint8Array, year: number, layers: readonly Shown[], classes: readonly Shown[]): Uint8Array {
  const at = listsAt(year);
  const out = new Uint8Array(at + 4 + 5 * (layers.length + classes.length));
  out.set(d.subarray(0, at));
  setU64(out, 0, BigInt(out.length));
  let p = at;
  for (const list of [layers, classes]) {
    setU16(out, p, list.length);
    p += 2;
    for (const [k, how] of list) {
      setU32(out, p, k);
      out[p + 4] = how;
      p += 5;
    }
  }
  return out;
}

function settleView(d: Uint8Array, year: number, k: Known, first: boolean): Uint8Array {
  const lists = viewLists(d, year);
  if (!lists) return d;
  const every = (of: readonly number[], had: readonly Shown[]): Shown[] => of.map((i) => [i, had.find(([h]) => h === i)?.[1] ?? 0]);
  const some = (of: readonly number[], had: readonly Shown[]): Shown[] => had.filter(([i]) => of.includes(i));
  const list = first ? every : some;
  const out = withLists(d, year, list(k.layers, lists.layers), list(k.classes, lists.classes));
  const at = viewAt(year);
  const [layer, cls] = [u32(out, at), u32(out, at + 4)];
  if (first) setU32(out, at, k.active);
  else if (layer !== 0 && !k.layers.includes(layer)) setU32(out, at, 0);
  if (!k.classes.includes(cls) && (first || cls !== 0)) setU32(out, at + 4, k.classes.includes(NONE) || !k.classes.length ? NONE : k.classes[0]);
  if (year >= 2026) setU32(out, at + 8, k.phase);
  return out;
}

// ---- what is picked in the palettes ("OUER") ---------------------------------------------------------------------

/** the first of its lists: u16 1, u32 size, u32 2, u16 a type, u32 4, u32 count, (u32 4, u32 name index) each, u32 0 */
const PICKED = 0x68;
const PICKED_TYPE = 10;
const PICKED_COUNT = 16;
const PICKED_FIRST = 24;
/** a record of two lists of one */
const PICKED_LENGTH = 168;

/** The layers and classes "OUER" has as picked; null when it isn't two such lists. */
function pickedIn(d: Uint8Array): { layers: number[]; classes: number[] } | null {
  const out: Record<number, number[]> = {};
  for (let i = 0, p = PICKED; i < 2; i++) {
    if (p + PICKED_FIRST > d.length || u16(d, p) !== 1) return null;
    const count = u32(d, p + PICKED_COUNT);
    if (u32(d, p + 2) !== PICKED_FIRST + 8 * count || p + PICKED_FIRST + 8 * count > d.length) return null;
    out[u16(d, p + PICKED_TYPE)] = Array.from({ length: count }, (_, j) => u32(d, p + PICKED_FIRST + 8 * j));
    p += PICKED_FIRST + 8 * count;
  }
  return out[LAYER] && out[CLASS] ? { layers: out[LAYER], classes: out[CLASS] } : null;
}

/** "OUER" with the layer `layer` and the class `cls` alone picked. */
function picking(d: Uint8Array, layer: number, cls: number): Uint8Array {
  const out = new Uint8Array(PICKED_LENGTH);
  out.set(d.subarray(0, 0x54));
  setU64(out, 0, BigInt(out.length));
  setU32(out, 0x56, PICKED_LENGTH - 0x54);
  setU32(out, 0x60, PICKED_LENGTH - 0x5e);
  for (const [i, type, k] of [[0, LAYER, layer], [1, CLASS, cls]]) {
    const p = PICKED + 32 * i;
    setU16(out, p, 1);
    setU32(out, p + 2, 32);
    setU32(out, p + 6, 2);
    setU16(out, p + PICKED_TYPE, type);
    setU32(out, p + 12, 4);
    setU32(out, p + PICKED_COUNT, 1);
    setU32(out, p + 20, 4);
    setU32(out, p + PICKED_FIRST, k);
  }
  return out;
}

/** Whether `d` picks a layer and a class the drawing has. (It may name a deleted one besides: one genuine file does.) */
const pickedRight = (d: Uint8Array, k: Known): boolean => {
  const p = pickedIn(d);
  return !!p && p.layers.some((i) => k.layers.includes(i)) && p.classes.some((i) => k.classes.includes(i));
};

// ---- viewports (122) -------------------------------------------------------------------------------------------

const viewportAt = (year: number): number => (year >= 2026 ? 0x354 : year >= 2025 ? 0x34e : year >= 2024 ? 0x33c : 0x338);

/** Whether each entry of a viewport's lists names a layer or a class there is; null when they don't end the record. */
function viewportLists(d: Uint8Array, year: number, k: Known): boolean[] | null {
  const at = viewportAt(year);
  if (d.length < at + 6) return null;
  const layers = u16(d, at + 2);
  const count = layers + u16(d, at + 4);
  if (at + 6 + 8 * count !== d.length) return null;
  return Array.from({ length: count }, (_, i) => (i < layers ? k.layers : k.classes).includes(u32(d, at + 6 + 8 * i)));
}

function settleViewport(d: Uint8Array, year: number, k: Known): Uint8Array {
  const right = viewportLists(d, year, k);
  if (!right || right.every(Boolean)) return d;
  const at = viewportAt(year);
  const layers = u16(d, at + 2);
  const out = new Uint8Array(at + 6 + 8 * right.filter(Boolean).length);
  out.set(d.subarray(0, at + 6));
  setU64(out, 0, BigInt(out.length));
  setU16(out, at + 2, right.slice(0, layers).filter(Boolean).length);
  setU16(out, at + 4, right.slice(layers).filter(Boolean).length);
  let p = at + 6;
  right.forEach((keep, i) => {
    if (!keep) return;
    out.set(d.subarray(at + 6 + 8 * i, at + 14 + 8 * i), p);
    p += 8;
  });
  return out;
}

// ---- the drawing -----------------------------------------------------------------------------------------------

const same = (a: Uint8Array, b: Uint8Array): boolean => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));

function parts(form: Form): { list: FormNode | undefined; views: FormNode | undefined; first: FormNode | undefined; picked: FormNode | undefined } {
  const list = form.document.find((n) => typeOf(n.data) === CLASS_LIST);
  const views = list?.members.find((n) => tagged(n, "VtlM"));
  return { list, views, first: views?.aux.find((n) => typeOf(n.data) === VIEW), picked: list?.aux.find((n) => tagged(n, "OUER")) };
}

/** Makes what `form` says of its layers and classes agree with the ones it has; `blankView` gives the view of a new drawing. */
export function settleViews(form: Form, year: number, blankView: () => FormNode): void {
  const { list, views, first: had, picked } = parts(form);
  if (!list) return;
  let first = had;
  if (views && !first) {
    first = blankView();
    views.aux = [first, ...views.aux];
  }
  const k = known(form, year);
  const visit = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      const type = typeOf(n.data);
      const made = type === VIEW ? settleView(n.data, year, k, n === first) : type === VIEWPORT ? settleViewport(n.data, year, k) : n.data;
      if (!same(made, n.data)) n.data = made;
      visit(n.aux);
      visit(n.members);
    }
  };
  visit(form.document);
  visit(form.layers);
  if (picked && !pickedRight(picked.data, k)) picked.data = picking(picked.data, k.active, first ? u32(first.data, viewAt(year) + 4) : NONE);
}

/** Where what `form` says of its layers and classes isn't so, as sentences. */
export function viewFaults(form: Form, year: number): string[] {
  const { list, first, picked } = parts(form);
  if (!list) return [];
  const k = known(form, year);
  const out: string[] = [];
  if (k.classes[0] !== NONE) out.push("None isn't the first class");
  if (!first) out.push("the drawing has no view (43)");
  else {
    const lists = viewLists(first.data, year);
    const at = viewAt(year);
    if (!lists) out.push("the drawing's view doesn't end with its lists");
    else {
      if (lists.layers.map(([i]) => i).join() !== k.layers.join()) out.push("the drawing's view doesn't list its layers");
      if (lists.classes.map(([i]) => i).join() !== k.classes.join()) out.push("the drawing's view doesn't list its classes");
      if (u32(first.data, at) !== k.active) out.push("the drawing's view names another layer as active");
      if (!k.classes.includes(u32(first.data, at + 4))) out.push("the drawing's view names no class as active");
      if (year >= 2026 && (k.phase === 0 || u32(first.data, at + 8) !== k.phase)) out.push("the drawing's view names no phase");
    }
  }
  if (picked && !pickedRight(picked.data, k)) out.push("no layer or class there is is picked");
  const visit = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      if (typeOf(n.data) === VIEWPORT && viewportLists(n.data, year, k)?.includes(false)) out.push("a viewport lists a layer or class there isn't");
      if (typeOf(n.data) === VIEW && n !== first) {
        const lists = viewLists(n.data, year);
        if (lists && (lists.layers.some(([i]) => !k.layers.includes(i)) || lists.classes.some(([i]) => !k.classes.includes(i)))) out.push("a saved view lists a layer or class there isn't");
      }
      visit(n.aux);
      visit(n.members);
    }
  };
  visit(form.document);
  visit(form.layers);
  return out;
}
