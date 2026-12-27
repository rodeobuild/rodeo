// The objects Rodeo makes, with the records Vectorworks keeps attached to each and in the layout of the drawing's year.
//
// Rodeo writes an object as the one record that says what it is. Every genuine one also carries records Vectorworks works
// from: its bounds in plan ("ldom") and 3D ("ccDT"), how its texture lies ("ttwr"), and more by type. Which ones each type
// always has, and what is in them, was measured on 370 files Vectorworks saved (FORMAT.md §2, "What a genuine file always
// has"). An object that has any of them is Vectorworks' own, or a copy of one of its, and is left as it is.
//
// The constant records below are copied from github.com/lkraider/vwx-rosetta (Apache-2.0), whose files Vectorworks saved.

import { f64, setF64, setU16, setU32, setU64, u16 } from "./bytes.ts";
import { type Form, type FormNode, tagOf, terminator, typeOf } from "./formTree.ts";
import { setNewGuidBytes } from "./records.ts";
import { recordsForYear } from "./yearExport.ts";

const HEAD = 0x50;
const GROUP = 11;
const PROFILES = 42;
const DICTIONARY = 76;
const BOX = 0x68;
const BOX_3D = 0x9c;
const MAX = Number.MAX_VALUE;

const bytesOf = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));

/** "SCDT", the same in every object. */
const SCDT = bytesOf("54444d4405005343445401001300000001000c00000000000000000001000100000000000000000000");
/** "svwr" of a light. */
const LIGHT = bytesOf("54444d4405007376777201001a00000001000c000000000000000000060001000000000000000000f03f000000000000");
/** "ttwr", how a texture lies on an object: none set, in the layout from 2022 on and the one before it. */
const TEXTURED = bytesOf(
  "54444d4405007474777208000b01000001003600000002004000000003004a00000004005400000005005b00000006006500000007009b000000080001010000" +
    "0000000000000800010000000300000008000100000000000000080001000000ffffffff0100010000000c080001000000000000000600060000000000000000" +
    "0000000000000000000000000000000000f03f000000000000f03f00000000000000000000000000408f4006000c000000000000000000f03f00000000000000" +
    "0000000000000000000000000000000000000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f00000000000000" +
    "000000000000000000000000000000000008000100000000000000000000000000",
);
const TEXTURED_2021 = bytesOf(
  "54444d440500747477720700fb00000001003000000002003a00000003004400000004004e00000005005500000006005f000000070095000000000000000000" +
    "0800010000000300000008000100000000000000080001000000ffffffff0100010000000c080001000000000000000600060000000000000000000000000000" +
    "0000000000000000000000f03f000000000000f03f00000000000000000000000000408f4006000c000000000000000000f03f00000000000000000000000000" +
    "00000000000000000000000000000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f00000000000000000000" +
    "0000000000000000000000000000",
);
/** "ndpv" of a viewport. */
const VIEWPORT_SETTINGS = bytesOf(
  "54444d4405006e64707606006201000001002a0000000300300000000400760000000500e000000009004a0100000a005c010000020059318810020059318810" +
  "060008000000000000000000000000000000000000000000000000000000000000000000f0bf0000000000003040000000000000004000000000000000000000" +
  "0000000000000700000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f00000000000000000000000000000000" +
  "0000000000000000000000000000f03f00000000000000000000000000000000000000000000000000000000000000000700000000000000f03f000000000000" +
  "000000000000000000000000000000000000000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f000000000000" +
  "00000000000000000000000000000000000000000000000000000c000200000009000000000001000000000002000c000000000000000000",
);

/** An attached record of `type` holding `body`; writeForm gives it its place in the list. */
function attached(type: number, body: Uint8Array): FormNode {
  const d = new Uint8Array(HEAD + body.length);
  setU64(d, 0, BigInt(d.length));
  d[0x19] = type;
  d[0x1f] = 0x40;
  d[0x2f] = 0x12;
  setNewGuidBytes(d);
  d.set(body, HEAD);
  return { data: d, aux: [], members: [], end: null };
}

const constant = (body: Uint8Array): FormNode => attached(DICTIONARY, body);

/**
 * A tagged dictionary of number lists by key: "TDMD", 5, the tag, a count and a size, a directory of keys and offsets (from
 * +0x60 of the record), 6 spare bytes, each list as u16 6, u32 count and its numbers, and 6 spare bytes.
 */
function dictionary(tag: string, lists: readonly (readonly [key: number, values: readonly number[]])[]): FormNode {
  const start = 16 + 6 * lists.length + 6;
  const body = new Uint8Array(lists.reduce((n, [, v]) => n + 6 + 8 * v.length, start) + 6);
  body.set([0x54, 0x44, 0x4d, 0x44, 5, 0], 0);
  for (let i = 0; i < 4; i++) body[6 + i] = tag.charCodeAt(i);
  setU16(body, 10, lists.length);
  setU32(body, 12, body.length - 16 - 6);
  let at = start;
  lists.forEach(([key, values], i) => {
    setU16(body, 16 + 6 * i, key);
    setU32(body, 18 + 6 * i, at - 16);
    setU16(body, at, 6);
    setU32(body, at + 2, values.length);
    values.forEach((v, k) => setF64(body, at + 6 + 8 * k, v));
    at += 6 + 8 * values.length;
  });
  return constant(body);
}

/** left, top, right, bottom */
type Rect = readonly [number, number, number, number];
const NO_RECT: Rect = [MAX, -MAX, -MAX, MAX];
/** y high and low, x high and low, z high and low */
const NO_BOX: readonly number[] = [-MAX, MAX, -MAX, MAX, -MAX, MAX];

const real = (v: number): boolean => Number.isFinite(v) && Math.abs(v) < 1e300;

/** An object's own bounds in plan, or none: its record holds top, left, bottom, right. */
function rectOf(d: Uint8Array): Rect {
  if (d.length < BOX + 32) return NO_RECT;
  const r: Rect = [f64(d, BOX + 8), f64(d, BOX), f64(d, BOX + 24), f64(d, BOX + 16)];
  return r.every(real) && r[0] <= r[2] && r[3] <= r[1] ? r : NO_RECT;
}

/** An object's own bounds in 3D, or none: its record holds the highs x, y, z, then the lows. */
function boxOf(d: Uint8Array): readonly number[] {
  if (d.length < BOX_3D + 48) return NO_BOX;
  const v = [0, 1, 2, 3, 4, 5].map((i) => f64(d, BOX_3D + 8 * i));
  const some = v.every(real) && [0, 1, 2].every((i) => v[i] >= v[i + 3]) && [0, 1, 2].some((i) => v[i] > v[i + 3]);
  return some ? [v[1], v[4], v[0], v[3], v[2], v[5]] : NO_BOX;
}

function union(rects: readonly Rect[]): Rect {
  const some = rects.filter((r) => r !== NO_RECT);
  if (!some.length) return NO_RECT;
  return [Math.min(...some.map((r) => r[0])), Math.max(...some.map((r) => r[1])), Math.max(...some.map((r) => r[2])), Math.min(...some.map((r) => r[3]))];
}

const has = (n: FormNode, ...tags: readonly string[]): boolean => n.aux.some((a) => typeOf(a.data) === DICTIONARY && tags.includes(tagOf(a.data)));

// ---- records in an older year's layout ------------------------------------------------------------------------

/** A record of Rodeo's plug-in template: the 2021 layout, to +0x168. */
const PLUGIN_2021 = 0x168;
const PLUGIN_2026 = 433;
/** A record of Rodeo's symbol definition template, longer than any a file of 2023 or later holds. */
const SYMBOL_MADE = 436;
const SYMBOL_2026 = 372;

/** `d`, a 2026 record, as `year` has it; null when that isn't known. */
function forYear(d: Uint8Array, year: number): Uint8Array | null {
  if (year >= 2026) return d;
  if (year < 2023) return null;
  return recordsForYear([d], 2026, year)[0];
}

/** A plug-in object Rodeo made, in the layout of `year`: its own fields, then the settings a new one has in Vectorworks. */
function pluginFor(d: Uint8Array, year: number): Uint8Array {
  if (d.length !== PLUGIN_2021 || year < 2023) return d;
  const out = new Uint8Array(PLUGIN_2026);
  out.set(d);
  setU64(out, 0, BigInt(out.length));
  // 2027 keeps the u8 and the f64 ahead of the nine bytes that come before them in 2026
  const at = year >= 2027 ? 0x177 : 0x180;
  out[at] = 1;
  setF64(out, at + 1, 1000);
  return forYear(out, year) ?? d;
}

/** A symbol definition Rodeo made, in the layout of `year`. */
function symbolFor(d: Uint8Array, year: number): Uint8Array {
  if (d.length !== SYMBOL_MADE || year < 2023) return d;
  const out = new Uint8Array(SYMBOL_2026);
  out.set(d.subarray(0, 0x156));
  setU64(out, 0, BigInt(out.length));
  if (boxOf(d) === NO_BOX) [-MAX, -MAX, -MAX, MAX, MAX, MAX].forEach((v, i) => setF64(out, BOX_3D + 8 * i, v));
  setU16(out, 0x156, 1);
  setU16(out, 0x158, 1);
  out[year >= 2027 ? 0x162 : 0x16b] = 1;
  return forYear(out, year) ?? d;
}

/** where the list of layers and classes starts in a viewport's record, by the year from which it does */
const VIEWPORT_LIST_2023 = 0x338;
const VIEWPORT_LIST_2026 = 0x354;

/** A viewport Rodeo made (the 2023 layout) in the layout of `year`. */
function viewportFor(d: Uint8Array, year: number): Uint8Array {
  const listAt = (at: number): boolean => d.length >= at + 6 && u16(d, at) === 0 && at + 6 + 8 * (u16(d, at + 2) + u16(d, at + 4)) === d.length;
  if (year < 2023 || !listAt(VIEWPORT_LIST_2023) || listAt(VIEWPORT_LIST_2026)) return d;
  const out = new Uint8Array(d.length + 28);
  // 2026 has 6 bytes more at +0x130, 18 at +0x2cc and 4 ahead of the list
  out.set(d.subarray(0, 0x130));
  setU32(out, 0x130, 7);
  out.set(d.subarray(0x130, 0x2c6), 0x136);
  out.set(d.subarray(0x2c6, VIEWPORT_LIST_2023), 0x2de);
  out.set(d.subarray(VIEWPORT_LIST_2023), VIEWPORT_LIST_2026);
  setU64(out, 0, BigInt(out.length));
  // what every genuine one has: seven scales of 1, three flags, and an empty rectangle
  if (d.subarray(0xec, 0x130).every((b) => b === 0)) {
    for (let i = 0; i < 7; i++) setF64(out, 0xf0 + 8 * i, 1);
    out.fill(1, 0x128, 0x12b);
  }
  if (out.subarray(0x330, 0x350).every((b) => b === 0)) [-MAX, MAX, MAX, -MAX].forEach((v, i) => setF64(out, 0x330 + 8 * i, v));
  return forYear(out, year) ?? d;
}

// ---- the attached records -------------------------------------------------------------------------------------

/** The outlines a multiple extrude runs through, as it keeps them: known for two of as many corners (42 with "r33d"). */
function profileCache(n: FormNode): FormNode | null {
  const outlines = n.members.map((m) => cornersOf(m.data));
  if (outlines.length !== 2 || outlines.some((o) => !o || o.length !== outlines[0]!.length)) return null;
  const [low, high] = outlines as (readonly [number, number])[][];
  const box = boxOf(n.data);
  if (box === NO_BOX) return null;
  const body = new Uint8Array(0x22 + 48 * low.length);
  body.set([2, 0, 0, 0, 2, 0, 1, 1, 0, 1, 1, 1, 0, 1], 0);
  body[0x1b] = 0x0c;
  setU16(body, 0x1c, low.length);
  setU16(body, 0x1e, 2);
  setU16(body, 0x20, 2 * low.length);
  low.forEach((p, i) => {
    [high[i][0], high[i][1], box[4], p[0], p[1], box[5]].forEach((v, k) => setF64(body, 0x22 + 48 * i + 8 * k, v));
  });
  const out = attached(PROFILES, body);
  out.aux = [constant(bytesOf("72333364ffff"))];
  return out;
}

/** A rectangle's corners, x and y, from its top left the way Vectorworks goes round them, or a polygon's; null for another shape. */
function cornersOf(d: Uint8Array): readonly (readonly [number, number])[] | null {
  if (typeOf(d) === 5) return Array.from({ length: Math.min(u16(d, 0x8e), Math.floor((d.length - 0x90) / 16)) }, (_, i) => [f64(d, 0x98 + 16 * i), f64(d, 0x90 + 16 * i)] as const);
  if (typeOf(d) !== 3) return null;
  const [l, t, r, b] = rectOf(d);
  return real(l) ? [[l, t], [r, t], [r, b], [l, b]] : null;
}

/** Bounds of a group: its own, and none for the other two views kept. */
const groupBounds = (d: Uint8Array): FormNode[] => [
  dictionary("ccDT", [[2, boxOf(d)], [3, NO_BOX]]),
  dictionary("ldom", [[2, rectOf(d)], [3, NO_RECT], [4, NO_RECT]]),
  constant(SCDT),
];

/** The empty group a symbol definition carries ("paws"), as every genuine one does. */
function symbolGroup(like: Uint8Array): FormNode {
  const d = new Uint8Array(204);
  setU64(d, 0, BigInt(d.length));
  d[0x19] = GROUP;
  d[0x1f] = 0x40;
  d[0x2f] = 0x12;
  setNewGuidBytes(d);
  d.set(like.subarray(HEAD, HEAD + 16), HEAD);
  NO_GROUP_BOX.forEach((v, i) => setF64(d, BOX + 8 * i, v));
  [-MAX, -MAX, -MAX, MAX, MAX, MAX].forEach((v, i) => setF64(d, BOX_3D + 8 * i, v));
  return { data: d, aux: [...groupBounds(d), constant(Uint8Array.from("paws", (c) => c.charCodeAt(0)))], members: [], end: terminator() };
}
/** a hollow group's bounds as its record holds them: top, left, bottom, right */
const NO_GROUP_BOX = [-MAX, MAX, MAX, -MAX];

/** What each type of object Rodeo makes is completed with. */
const COMPLETE: Readonly<Record<number, (n: FormNode, year: number, scale: number) => void>> = {
  // polygons and polylines
  5: (n) => bounded(n),
  21: (n) => bounded(n),
  // groups; a 2021 file has a genuine one with nothing attached
  11: (n, year) => {
    if (year >= 2022 && (n.aux.length === 0 || n.aux.every((a) => typeOf(a.data) === 48))) n.aux = [...groupBounds(n.data), ...n.aux];
  },
  // symbol definitions
  16: (n, year, scale) => {
    if (has(n, "lacs", "ldom", "ccDT")) return;
    n.data = symbolFor(n.data, year);
    const bounds = [dictionary("ldom", [[2, rectOf(n.data)], [15, NO_RECT]]), dictionary("ccDT", [[2, boxOf(n.data)]]), constant(SCDT)];
    n.aux = [dictionary("lacs", [[0, [scale]]]), symbolGroup(n.data), ...bounds, ...n.aux];
  },
  // 3D polygons
  25: (n, year) => {
    if (!has(n, "ttwr", "ldom", "ppsb")) n.aux = [...n.aux, constant(year >= 2022 ? TEXTURED : TEXTURED_2021)];
  },
  // multiple extrudes
  38: (n) => {
    if (n.aux.some((a) => typeOf(a.data) === PROFILES)) return;
    const cache = profileCache(n);
    if (cache) n.aux = [cache, ...n.aux];
  },
  // meshes
  40: (n) => {
    if (!has(n, "ttwr", "ldom", "ccDT", "hsmc")) n.aux = [...groupBounds(n.data), ...n.aux];
  },
  // lights
  81: (n) => {
    if (!has(n, "svwr", "IhPO")) n.aux = [...n.aux, constant(LIGHT)];
  },
  // plug-in objects
  86: (n, year) => {
    if (has(n, "ldom", "ccDT")) return;
    n.data = pluginFor(n.data, year);
    const bounds = [dictionary("ldom", [[2, union(n.members.map((m) => rectOf(m.data)))]]), dictionary("ccDT", [[2, boxOf(n.data)]]), constant(SCDT)];
    n.aux = [...bounds, ...n.aux];
    if (!has(n, "ttwr")) n.aux.push(constant(year >= 2022 ? TEXTURED : TEXTURED_2021));
  },
  // viewports
  122: (n, year) => {
    if (has(n, "ndpv")) return;
    n.data = viewportFor(n.data, year);
    if (year >= 2026) n.aux = [...n.aux, constant(VIEWPORT_SETTINGS)];
  },
};

function bounded(n: FormNode): void {
  if (!has(n, "ldom", "IhPO")) n.aux = [dictionary("ldom", [[0, rectOf(n.data)]]), ...n.aux];
}

/** The oldest year whose files say what an object carries; one from an older file is left as it is. */
const OLDEST = 2021;

/** Completes every object of the drawing that Rodeo made. `scale` is the drawing's first design layer's, a new symbol's. */
export function completeObjects(form: Form, year: number, scale: number): void {
  if (year < OLDEST) return;
  const visit = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      visit(n.aux);
      visit(n.members);
      COMPLETE[typeOf(n.data)]?.(n, year, scale);
    }
  };
  visit(form.document);
  visit(form.layers);
}
