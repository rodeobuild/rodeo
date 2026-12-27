// Records in an earlier year's layout, laid out as the drawing's own year lays them out.
//
// A file of Vectorworks 2019 or before opens as a 2026 drawing whose records keep the layout they had about 2021 (legacy.ts),
// and Rodeo's own templates are of that age too. Rodeo reads either. Vectorworks reads a record by the year in the file's
// header, so in a 2026 file a layer 16 bytes short, or a wall style of 74 bytes where it looks for 837, puts everything
// read after it out of step. What a later year added, and where, is measured on the same drawings saved for several years
// (yearExport.ts, which takes it out again; FORMAT.md §2, "Records of an older layout").
//
// A record is only touched when it has exactly an older layout's shape: one of its own year comes back as it is.

import { f64, setF64, setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import { attached, BOX_3D, boxOf, HEAD, MAX, NO_BOX, unpack } from "./formParts.ts";
import { type FormNode, tagOf, typeOf } from "./formTree.ts";
import { recordsForYear } from "./yearExport.ts";

const COMPONENTS = 69;
const WALL = 68;
const WALL_STYLE = 127;
/** roof styles, slab styles and wall styles */
const STYLES: ReadonlySet<number> = new Set([102, 107, WALL_STYLE]);

/** The first year these steps lead to: 2022's plug-ins and symbol definitions aren't worked out. */
const OLDEST = 2023;

/** `d`, a 2026 record, as `year` has it. */
function forYear(d: Uint8Array, year: number): Uint8Array {
  return year >= 2026 ? d : recordsForYear([d], 2026, year)[0];
}

/** `d` without `cut` bytes at `at`, and with `put` there instead. */
function spliced(d: Uint8Array, at: number, cut: number, put: Uint8Array): Uint8Array {
  const out = new Uint8Array(d.length - cut + put.length);
  out.set(d.subarray(0, at));
  out.set(put, at);
  out.set(d.subarray(at + cut), at + put.length);
  setU64(out, 0, BigInt(out.length));
  return out;
}

const zeros = (d: Uint8Array, at: number, n: number): boolean => d.subarray(at, at + n).every((b) => b === 0);

// ---- plug-in objects (86) and symbol definitions (16) ----------------------------------------------------------

/** a plug-in object in the 2021 layout, and as files of 2017 and before give it: without the last eight bytes */
const PLUGIN_2021 = 0x168;
const PLUGIN_2016 = 0x160;
const PLUGIN_END = unpack("0100010000000000");
const PLUGIN_2026 = 433;
/** a symbol definition in the 2021 layout, and in 2022's, which Rodeo's template is */
const SYMBOLS: ReadonlySet<number> = new Set([0x15a, 0x1b4]);
const SYMBOL_2026 = 372;

/** A plug-in object: its own fields, then the settings a new one has in Vectorworks. */
function pluginFor(d: Uint8Array, year: number): Uint8Array {
  if (d.length === PLUGIN_2016) return pluginFor(spliced(d, d.length, 0, PLUGIN_END), year);
  if (d.length !== PLUGIN_2021) return d;
  const out = new Uint8Array(PLUGIN_2026);
  out.set(d);
  setU64(out, 0, BigInt(out.length));
  // 2027 keeps the u8 and the f64 ahead of the nine bytes that come before them in 2026
  const at = year >= 2027 ? 0x177 : 0x180;
  out[at] = 1;
  setF64(out, at + 1, 1000);
  return forYear(out, year);
}

function symbolFor(d: Uint8Array, year: number): Uint8Array {
  if (!SYMBOLS.has(d.length)) return d;
  const out = new Uint8Array(SYMBOL_2026);
  out.set(d.subarray(0, 0x156));
  setU64(out, 0, BigInt(out.length));
  if (boxOf(d) === NO_BOX) [-MAX, -MAX, -MAX, MAX, MAX, MAX].forEach((v, i) => setF64(out, BOX_3D + 8 * i, v));
  setU16(out, 0x156, 1);
  setU16(out, 0x158, 1);
  out[year >= 2027 ? 0x162 : 0x16b] = 1;
  return forYear(out, year);
}

// ---- viewports (122) -------------------------------------------------------------------------------------------

/** where the list of layers and classes starts in a viewport's record, by the year from which it does */
const VIEWPORT_LIST_2023 = 0x338;
const VIEWPORT_LIST_2026 = 0x354;
const VIEWPORT_SCALE = 0x2cc;

function viewportFor(d: Uint8Array, year: number): Uint8Array {
  const listAt = (at: number): boolean => d.length >= at + 6 && u16(d, at) === 0 && at + 6 + 8 * (u16(d, at + 2) + u16(d, at + 4)) === d.length;
  if (!listAt(VIEWPORT_LIST_2023) || listAt(VIEWPORT_LIST_2026)) return d;
  const out = new Uint8Array(d.length + 28);
  // 2026 has 6 bytes more at +0x130, 18 ahead of the scale at +0x2cc and 4 ahead of the list
  out.set(d.subarray(0, 0x130));
  setU32(out, 0x130, 7);
  out.set(d.subarray(0x130, VIEWPORT_SCALE), 0x136);
  out.set(d.subarray(VIEWPORT_SCALE, VIEWPORT_LIST_2023), VIEWPORT_SCALE + 24);
  out.set(d.subarray(VIEWPORT_LIST_2023), VIEWPORT_LIST_2026);
  setU64(out, 0, BigInt(out.length));
  // what every genuine one has, and Rodeo's own haven't: seven scales of 1, three flags, and an empty rectangle
  if (zeros(d, 0xec, 0x44)) {
    for (let i = 0; i < 7; i++) setF64(out, 0xf0 + 8 * i, 1);
    out.fill(1, 0x128, 0x12b);
  }
  if (zeros(out, 0x330, 0x20)) [-MAX, MAX, MAX, -MAX].forEach((v, i) => setF64(out, 0x330 + 8 * i, v));
  return forYear(out, year);
}

// ---- layers (31) and views (43) ---------------------------------------------------------

/** a layer's elevation and height, two f64s and a u16; from 2025 on 18 zeros stand before them, and from 2026 no u16 after */
const ELEVATION = 0x1fc;
/** its kind (1 to 3) and its name, a u32 of bytes and UTF-16, before that */
const LAYER_KIND = 0x23c;
const LAYER_NAME = 0x292;

function layerFor(d: Uint8Array, year: number): Uint8Array {
  if (year < 2025 || d.length < LAYER_NAME + 4 || d[LAYER_KIND] < 1 || d[LAYER_KIND] > 3) return d;
  const name = u32(d, LAYER_NAME);
  if (name % 2 !== 0 || LAYER_NAME + 4 + name + 4 > d.length || LAYER_NAME + 4 + name + 4 + u32(d, LAYER_NAME + 4 + name) > d.length) return d;
  return forYear(spliced(spliced(d, ELEVATION + 16, 2, new Uint8Array(0)), ELEVATION, 0, new Uint8Array(18)), year);
}

/** where 2025 put 18 zeros into a view, before the layer it names; until then its lists begin 10 further on */
const VIEW_GROWN = 0x130;
const VIEW_LISTS = 0x13a;

/** Whether two lists of (u16 count, 5 bytes each) from `at` end the record. */
function listsEnd(d: Uint8Array, at: number): boolean {
  if (at + 2 > d.length) return false;
  const next = at + 2 + 5 * u16(d, at);
  return next + 2 <= d.length && next + 2 + 5 * u16(d, next) === d.length;
}

/**
 * A view as 2018 and 2019 have it with its lists as 2022 has them. Theirs: u32 the count of classes, u32 where the classes
 * begin (counted in their own record, whose head is 8 bytes shorter), the layers, the classes, each with a byte to make it even.
 */
function earlyView(d: Uint8Array): Uint8Array {
  if (d.length < VIEW_LISTS + 8) return d;
  const classes = u32(d, VIEW_LISTS);
  const at = u32(d, VIEW_LISTS + 4) + 8;
  const layers = Math.floor((at - VIEW_LISTS - 8) / 5);
  const end = at + 5 * classes;
  if (layers < 1 || end + (end & 1) !== d.length) return d;
  const lists = new Uint8Array(4 + 5 * (layers + classes));
  setU16(lists, 0, layers);
  lists.set(d.subarray(VIEW_LISTS + 8, VIEW_LISTS + 8 + 5 * layers), 2);
  setU16(lists, 2 + 5 * layers, classes);
  lists.set(d.subarray(at, end), 4 + 5 * layers);
  return spliced(d, VIEW_LISTS, d.length - VIEW_LISTS, lists);
}

/** A view; the phase 2026 has it name is put in by settleViews (formViews.ts). */
function viewFor(d: Uint8Array, year: number): Uint8Array {
  if (d.length < VIEW_GROWN + 18 || zeros(d, VIEW_GROWN, 18)) return d;
  const now = listsEnd(d, VIEW_LISTS) ? d : earlyView(d);
  if (year < 2025 || !listsEnd(now, VIEW_LISTS)) return now;
  return forYear(spliced(spliced(now, VIEW_GROWN + 8, 0, new Uint8Array(4)), VIEW_GROWN, 0, new Uint8Array(18)), year);
}

// ---- lists (54, 65, 78), slabs (71) and layers of walls and slabs (69) -------------------------------------------

/** the four bytes drawn objects have at +0x88 from 2018 on, which lists read from older files lack */
const SLOT = 0x88;
const LIST = 156;

/** A list's own record holds nothing but a box that is empty, so one of 2008's (136 bytes) is that. */
function listFor(d: Uint8Array): Uint8Array {
  if (d.length === LIST - 4) return spliced(d, SLOT, 0, new Uint8Array(4));
  if (d.length >= LIST - 4) return d;
  const out = spliced(d, HEAD, d.length - HEAD, new Uint8Array(LIST - HEAD));
  [-MAX, MAX, MAX, -MAX].forEach((v, i) => setF64(out, 0x68 + 8 * i, v));
  return out;
}

const SLAB_2021 = 270;
const SLAB = 309;

/** A slab: later years end it with more, all zeros in most slabs Vectorworks saved. */
const slabFor = (d: Uint8Array): Uint8Array => (d.length === SLAB_2021 ? spliced(d, d.length, 0, new Uint8Array(SLAB - SLAB_2021)) : d);

const BLOCK_2021 = 284;
const BLOCK_2026 = 296;

/** Components: 2023 put ten bytes into each block, the first 3 on a wall's outer layer; 2026 its number, and their count again at the end. */
function componentsFor(d: Uint8Array, year: number, wall: boolean): Uint8Array {
  const count = u16(d, HEAD);
  if (d.length !== HEAD + 2 + BLOCK_2021 * count) return d;
  const out = new Uint8Array(HEAD + 2 + BLOCK_2026 * count + 2);
  out.set(d.subarray(0, HEAD + 2));
  setU64(out, 0, BigInt(out.length));
  for (let i = 0; i < count; i++) {
    const from = d.subarray(HEAD + 2 + BLOCK_2021 * i, HEAD + 2 + BLOCK_2021 * (i + 1));
    const to = out.subarray(HEAD + 2 + BLOCK_2026 * i);
    to.set(from.subarray(0, 0x80));
    setU16(to, 0x80, i);
    to.set(from.subarray(0x80, 0x82), 0x82);
    if (wall && i === 0) to[0x84] = 3;
    to.set(from.subarray(0x82), 0x8e);
  }
  setU16(out, out.length - 2, count);
  return forYear(out, year);
}

// ---- roof, slab and wall styles (102, 107, 127) ----------------------------------------------------------------------

/** a style is this long at the most before 2022, its thickness at +0x0c of it and, in a wall's, another distance at +0x38 */
const OLD_STYLE = 80;
const OLD_THICKNESS = HEAD + 0x0c;
const OLD_HEIGHT = HEAD + 0x38;
const THICKNESS = HEAD + 0x0b;
/** that distance from the end of a 2026 one */
const HEIGHT_BACK = 58;
/** a wall style's four lists in 2026: a count and 22 bytes a layer, all layers the same, with two bytes between lists */
const STYLE_LISTS = HEAD + 0x27e;
const STYLE_LAYER = 22;
/** a component's two edges across the style, in 2026 */
const EDGES = HEAD + 0x9c;

/** Whether `d` is a style laid out as before 2022. */
export const oldStyle = (d: Uint8Array): boolean => STYLES.has(typeOf(d)) && d.length <= HEAD + OLD_STYLE;

const length = (v: number): boolean => Number.isFinite(v) && v > 1e-6 && v < 1e7;

/** A 2026 wall style of one layer as one of `count`. */
function ofLayers(style: Uint8Array, count: number): Uint8Array {
  let out = style;
  for (let list = 3; list >= 0; list--) {
    const at = STYLE_LISTS + list * (4 + STYLE_LAYER);
    const layer = style.subarray(at + 2, at + 2 + STYLE_LAYER);
    const layers = new Uint8Array(2 + STYLE_LAYER * count);
    setU16(layers, 0, count);
    for (let i = 0; i < count; i++) layers.set(layer, 2 + STYLE_LAYER * i);
    out = spliced(out, at, 2 + STYLE_LAYER, layers);
  }
  return out;
}

/** The texts of a style's materials ("frew" of a roof's, "lsew" of a slab's, "lwew" of a wall's) are UTF-16 with a mark from 2018 on, the first at +0x8b, and bytes before. */
const MATERIALS: ReadonlySet<string> = new Set(["frew", "lsew", "lwew"]);
const oldMaterials = (a: FormNode): boolean => typeOf(a.data) === 76 && MATERIALS.has(tagOf(a.data)) && !(a.data[0x8b] === 0xff && a.data[0x8c] === 0xfe);

/**
 * A style from before 2022: `blank`, the style of its type a new 2026 drawing has, with the style's own name, thickness and
 * layers. What an old one says of pens and fills isn't matched to the later layout, and comes out as a new drawing's.
 */
function styleFor(n: FormNode, blank: FormNode, year: number): void {
  const old = n.data;
  const wall = typeOf(old) === WALL_STYLE;
  const kinds = (a: FormNode): string => (typeOf(a.data) === 76 ? tagOf(a.data) : String(typeOf(a.data)));
  const own = n.aux.filter((a) => !oldMaterials(a));
  const has = new Set(own.map(kinds));
  const thickness = old.length >= OLD_THICKNESS + 8 ? f64(old, OLD_THICKNESS) : 0;
  const added = blank.aux.filter((a) => !has.has(kinds(a))).map((a) => {
    const copy = attached(typeOf(a.data), a.data.slice(HEAD));
    copy.data[0x1f] = a.data[0x1f];
    copy.aux = a.aux;
    // the one layer of a style that had none is as thick as the style
    if (typeOf(a.data) === COMPONENTS && length(thickness)) {
      setF64(copy.data, EDGES, thickness / 2);
      setF64(copy.data, EDGES + 8, -thickness / 2);
      copy.data = forYear(copy.data, year);
    }
    return copy;
  });
  n.aux = [...own, ...added];
  const layers = n.aux.find((a) => typeOf(a.data) === COMPONENTS);
  let made: Uint8Array = blank.data.slice();
  if (wall) made = ofLayers(made, layers ? u16(layers.data, HEAD) : 1);
  // the record's own head: its name, class, flags and place, and its GUID
  made.set(old.subarray(8, HEAD), 8);
  if (length(thickness)) setF64(made, THICKNESS, thickness);
  if (wall && old.length >= OLD_HEIGHT + 8 && length(f64(old, OLD_HEIGHT))) setF64(made, made.length - HEIGHT_BACK, f64(old, OLD_HEIGHT));
  n.data = forYear(made, year);
}

// ---- all of them -----------------------------------------------------------------------------------------------

const LAYOUTS: Readonly<Record<number, (d: Uint8Array, year: number) => Uint8Array>> = {
  16: symbolFor,
  31: layerFor,
  43: viewFor,
  54: listFor,
  65: listFor,
  71: slabFor,
  78: listFor,
  86: pluginFor,
  122: viewportFor,
};

const same = (a: Uint8Array, b: Uint8Array): boolean => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));

/** Every record under `nodes` in the layout of `year`; `blankStyle` gives the style of a type that a new 2026 drawing has. */
export function toYear(nodes: readonly FormNode[], year: number, blankStyle: (type: number) => FormNode, parent = 0): void {
  if (year < OLDEST) return;
  for (const n of nodes) {
    const type = typeOf(n.data);
    const made = type === COMPONENTS ? componentsFor(n.data, year, parent === WALL_STYLE || parent === WALL) : (LAYOUTS[type]?.(n.data, year) ?? n.data);
    if (!same(made, n.data)) n.data = made;
    toYear(n.aux, year, blankStyle, type);
    toYear(n.members, year, blankStyle, type);
    if (year <= 2026 && oldStyle(n.data)) styleFor(n, blankStyle(type), year);
  }
}
