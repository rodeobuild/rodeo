// The objects Rodeo makes, with the records Vectorworks keeps attached to each.
//
// Rodeo writes an object as the one record that says what it is. Every genuine one also carries records Vectorworks works
// from: its bounds in plan ("ldom") and 3D ("ccDT"), how its texture lies ("ttwr"), and more by type. Which ones each type
// always has, and what is in them, was measured on 370 files Vectorworks saved (FORMAT.md §2, "What a genuine file always
// has"). An object that has any of them is Vectorworks' own, or a copy of one of its, and is left as it is.
// Walls have a file of their own (formWalls.ts), and so has the layout of each record (formLayouts.ts).

import { f64, i32, setF64, setI32, setU16, setU32, u16, u32 } from "./bytes.ts";
import {
  attached,
  boxOf,
  bytesOf,
  constant,
  dictionary,
  DICTIONARY,
  GROUP,
  groupBounds,
  groupRecord,
  HEAD,
  LIGHT,
  maker,
  NO_BOX,
  NO_RECT,
  real,
  rectOf,
  SCDT,
  TEXTURED,
  TEXTURED_2021,
  union,
  VIEWPORT_SETTINGS,
} from "./formParts.ts";
import { completeWall } from "./formWalls.ts";
import { type Form, type FormNode, tagOf, terminator, typeOf } from "./formTree.ts";
import { bodyGeometry } from "./model3d.ts";
import { Rec, setNewGuidBytes } from "./records.ts";
import { readTextureParts } from "./texmap.ts";
import { flatBodyRecord, flatFacesOf, partFits, partLength, sheetOf, straightEdged } from "./xtBody.ts";

const PROFILES = 42;
const WALL = 68;
const SOLID = 84;
const BODY = 114;

const has = (n: FormNode, ...tags: readonly string[]): boolean => n.aux.some((a) => typeOf(a.data) === DICTIONARY && tags.includes(tagOf(a.data)));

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

/** The empty group a symbol definition carries ("paws"), as every genuine one does. */
function symbolGroup(like: Uint8Array): FormNode {
  const d = groupRecord(like.subarray(HEAD, HEAD + 16), null);
  return { data: d, aux: [...groupBounds(d), constant(Uint8Array.from("paws", (c) => c.charCodeAt(0)))], members: [], end: terminator() };
}

/**
 * Where an extrude's record says how far it goes: from +0x130 to +0x138, in its own frame, as its 3D box does (all 2,455
 * extrudes and multiple extrudes of the files here). A sweep and an addition or subtraction, laid out alike, have 0 at both.
 */
const FROM = 0x130;
const TO = 0x138;
/** and its texture, an extrude's at +0x140 and a sweep's at +0x160: what its texture record says of its part 3 */
const TEXTURE_OF: Readonly<Record<number, number>> = { 24: 0x140, 38: 0x140, 34: 0x160 };
const OVERALL = 3;
/** what the extrude Rodeo's were copied from has there, until December 2026 in all of them: an eighth of an inch, and that drawing's texture */
const COPIED_TO = 3.175;
const COPIED_TEXTURE = 0x44;

/** Rodeo gave an extrude its 3D box alone: how far it goes was that of the one it copied. */
function settleExtent(n: FormNode): void {
  const type = typeOf(n.data);
  if (n.data.length < 0x144) return;
  const extruded = type === 24 || type === 38;
  if (extruded && !extentHolds(n.data)) {
    const [, , , , high, low] = boxOf(n.data);
    n.data = n.data.slice();
    setF64(n.data, FROM, low);
    setF64(n.data, TO, high);
  } else if (!extruded && f64(n.data, TO) === COPIED_TO && f64(n.data, FROM) === 0 && maker(n.data) !== "vectorworks") {
    n.data = n.data.slice();
    setF64(n.data, TO, 0);
    if (type === SOLID && u32(n.data, TEXTURE_OF[24]) === COPIED_TEXTURE) setU32(n.data, TEXTURE_OF[24], 0);
  }
  const at = TEXTURE_OF[type];
  const textures = at === undefined ? undefined : n.aux.find((a) => tagOf(a.data) === "ttwr");
  const overall = textures && readTextureParts(textures.data, type).find((p) => p.part === OVERALL);
  if (!overall || n.data.length < at + 4 || i32(n.data, at) === overall.texture) return;
  // Vectorworks' own say one texture in both places, or none here
  if (i32(n.data, at) === 0 && maker(n.data) !== "rodeo") return;
  n.data = n.data.slice();
  setI32(n.data, at, overall.texture);
}

/** Whether an extrude says it goes as far as its 3D box does. */
export function extentHolds(d: Uint8Array): boolean {
  const [, , , , high, low] = boxOf(d);
  return !real(high) || Math.abs(Math.abs(f64(d, TO) - f64(d, FROM)) - (high - low)) <= 1e-6 * (1 + high - low);
}

/** What each type of object Rodeo makes is completed with. */
const COMPLETE: Readonly<Record<number, (n: FormNode, year: number, scale: number) => void>> = {
  // polygons and polylines
  5: (n) => bounded(n),
  21: (n) => {
    openEnd(n);
    bounded(n);
  },
  // groups; a 2021 file has a genuine one with nothing attached
  11: (n, year) => {
    if (year >= 2022 && (n.aux.length === 0 || n.aux.every((a) => typeOf(a.data) === 48))) n.aux = [...groupBounds(n.data), ...n.aux];
  },
  // symbol definitions; one from a file of 2018 or before has the rest but no group
  16: (n, year, scale) => {
    const whole = has(n, "lacs", "ldom", "ccDT");
    const group = (whole && year < 2023) || n.aux.some((a) => typeOf(a.data) === GROUP) ? [] : [symbolGroup(n.data)];
    if (whole) {
      if (group.length) n.aux = [...group, ...n.aux];
      return;
    }
    const bounds = [dictionary("ldom", [[2, rectOf(n.data)], [15, NO_RECT]]), dictionary("ccDT", [[2, boxOf(n.data)]]), constant(SCDT)];
    n.aux = [dictionary("lacs", [[0, [scale]]]), ...group, ...bounds, ...n.aux];
  },
  // extrudes, sweeps, and solids added and subtracted
  24: (n) => settleExtent(n),
  34: (n) => settleExtent(n),
  84: (n) => settleExtent(n),
  // multiple extrudes
  38: (n) => {
    settleExtent(n);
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
    const bounds = [dictionary("ldom", [[2, union(n.members.map((m) => rectOf(m.data)))]]), dictionary("ccDT", [[2, boxOf(n.data)]]), constant(SCDT)];
    n.aux = [...bounds, ...n.aux];
    if (!has(n, "ttwr")) n.aux.push(constant(year >= 2022 ? TEXTURED : TEXTURED_2021));
  },
  // viewports
  122: (n, year) => {
    if (has(n, "ndpv")) return;
    if (year >= 2026) n.aux = [...n.aux, constant(VIEWPORT_SETTINGS)];
  },
};

const POLY_CLOSED = 0x8d;
const POLY_COUNT = 0x8e;
/** The byte of a polyline's first vertex that says its side to the next is drawn, and the bytes a vertex takes. */
const POLY_SIDE = 0xa0;
const POLY_VERTEX = 36;
const SIDE_DRAWN = 0x80;

/**
 * Vectorworks takes a polyline as closed when the side from its last vertex back to its first is drawn (all that its own
 * DWG exports close are, and none they leave open), whatever +0x8d says. An open one Rodeo has just drawn says it is.
 */
function openEnd(n: FormNode): void {
  const last = POLY_SIDE + POLY_VERTEX * (u16(n.data, POLY_COUNT) - 1);
  if (n.data[POLY_CLOSED] !== 0 || last < POLY_SIDE || last >= n.data.length || (n.data[last] & SIDE_DRAWN) === 0) return;
  // every one Vectorworks saved has its bounds with it, and there Rodeo can't tell a closed one from an open one
  if (has(n, "ldom") || maker(n.data) === "vectorworks") return;
  n.data = n.data.slice();
  n.data[last] &= ~SIDE_DRAWN;
}

function bounded(n: FormNode): void {
  if (!has(n, "ldom", "IhPO")) n.aux = [dictionary("ldom", [[0, rectOf(n.data)]]), ...n.aux];
}

/** The triangles of the solid an addition's or subtraction's record (84) makes of its operands, in the frame it is in; null when it shows none. */
export type SolidTriangles = (record: Uint8Array) => ArrayLike<number> | null;

/** Every genuine addition and subtraction carries the body its operands make. One whose triangles don't close stays without. */
function completeSolid(n: FormNode, solids: SolidTriangles): void {
  if (n.aux.some((a) => typeOf(a.data) === BODY)) return;
  const triangles = solids(n.data);
  const flat = triangles && flatFacesOf(triangles);
  const body = flat && flatBodyRecord(flat);
  if (!body) return;
  setNewGuidBytes(body);
  body.set(n.data.subarray(0x20, 0x26), 0x20);
  const texture = n.aux.findIndex((a) => tagOf(a.data) === "ttwr");
  const at = texture < 0 ? n.aux.length : texture;
  n.aux = [...n.aux.slice(0, at), { data: body, aux: [], members: [], end: null }, ...n.aux.slice(at)];
}

/** What holds bodies that are only drawn lines, in genuine files too. */
const LINES_ONLY: ReadonlySet<number> = new Set([DICTIONARY, 111]);

/**
 * A body Rodeo made or cut holds its edges alone: every genuine solid's has its Parasolid part too. One saved here before and
 * moved or stretched since has the part of where it was: its part is written again when it is one of Rodeo's own, as long as
 * the one its edges make now.
 */
function completeBody(n: FormNode): void {
  const had = partLength(n.data);
  if (had && (!straightEdged(n.data) || partFits(n.data))) return;
  const g = bodyGeometry(new Rec(n.data), null);
  const flat = (g && flatFacesOf(g.triangles)) ?? sheetOf(n.data);
  const body = flat && flatBodyRecord(flat);
  if (!body || (had && partLength(body) !== had)) return;
  // the record it was, holding more
  body.set(n.data.subarray(8, HEAD), 8);
  n.data = body;
}

/** The oldest year whose files say what an object carries; one from an older file is left as it is. */
const OLDEST = 2021;

/** Completes every object of the drawing that Rodeo made. `scale` is the drawing's first design layer's, a new symbol's; `fresh` gives a name index no record has; `solids` works out what an addition or subtraction makes. */
export function completeObjects(form: Form, year: number, scale: number, fresh: () => number, solids?: SolidTriangles): void {
  if (year < OLDEST) return;
  const visit = (nodes: readonly FormNode[], parent: number): void => {
    for (const n of nodes) {
      if (typeOf(n.data) === BODY && !LINES_ONLY.has(parent)) completeBody(n);
      if (typeOf(n.data) === WALL) completeWall(n, year, fresh);
      visit(n.aux, typeOf(n.data));
      visit(n.members, typeOf(n.data));
      if (typeOf(n.data) === SOLID && solids) completeSolid(n, solids);
      COMPLETE[typeOf(n.data)]?.(n, year, scale);
    }
  };
  visit(form.document, 0);
  visit(form.layers, 0);
}
