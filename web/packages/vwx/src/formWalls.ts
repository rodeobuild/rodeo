// A wall Rodeo made, as Vectorworks keeps one.
//
// Rodeo's plain wall (builtins.ts, plainWall and layeredWall) is a 256-byte record with its plan as filled polygons, one
// a layer and piece, and a group a layer with that layer's solid as a body of edges. A genuine wall's record is ten times
// that: its settings, a block a layer in four lists, and a list of what breaks it (its two ends, and each door or window).
// Beside it come the layers (69), their materials' settings ("lwew"), its bounds, a group of the plan's outline, and a group of
// the layers' solids; and its members are its plan (polygons without a pen, then a line a side) and each layer's solid (84).
// This builds that wall round the plain one's own line, height, layers, plan and solids, byte for byte what Vectorworks wrote
// for the same wall wherever that is known (vectorworksForm.check.ts; FORMAT.md §7, "A plain wall as Vectorworks has it").
//
// The constant parts are the 2027 wall's of github.com/lkraider/vwx-rosetta (Apache-2.0), whose files Vectorworks saved.
//
// Not written: which walls join which (110 and 116). The plan and the solids keep the mitre they were drawn with.

import { f64, i16, setF64, setI32, setU16, setU32, setU64, u16 } from "./bytes.ts";
import { PLUGIN_MATRIX, readInstanceMatrix, readPluginMatrix } from "./encode.ts";
import {
  attached,
  BOX,
  BOX_3D,
  constant,
  dictionary,
  DICTIONARY,
  GROUP,
  groupBounds,
  groupRecord,
  HEAD,
  indices,
  type Rect,
  SCDT,
  TEXTURED,
  unpack,
} from "./formParts.ts";
import { type FormNode, tagOf, terminator, typeOf } from "./formTree.ts";
import { bodyGeometry } from "./model3d.ts";
import { Rec, setNewGuidBytes } from "./records.ts";
import type { Pt } from "./types.ts";
import { symbolBreakFlags } from "./wallBreaks.ts";
import { type FlatBody, flatBodyRecord, flatFacesOf } from "./xtBody.ts";
import { recordsForYear } from "./yearExport.ts";

const LINE = 2;
const POLYGON = 5;
const INSTANCE = 15;
const POLYLINE = 21;
const DATA = 48;
const LAYERS = 69;
const SOLID = 84;
const PLUGIN = 86;
const BODY = 114;

/** how high a symbol stands in its wall */
const INSTANCE_HEIGHT = 0xee;

/** a plain wall's record (builtins.ts) */
const PLAIN = 0x100;
const CONTROL = 0x9e;
const TOP = 0xc7;
const BOTTOM = 0xcf;
const STYLE = 0xf7;

/** The years a wall's layout is known for: every genuine one at hand is a 2023, 2026 or 2027 file's. */
const OLDEST = 2023;

const CLOSURE = unpack("1c(3)570061006c006c00200043006c006f0073007500720065002d003100");
/** a wall's settings after "Wall Closure-1", which each break repeats */
const SETTINGS = unpack("01(90)01(89)01(179)0102(45)01(25)01(17)01(25)01(61)010001000003(11)");
/** what a break at an end holds after its place along the wall */
const WALL_END = unpack("200004(13)01(90)01(89)01(179)0102(45)01(25)01(17)01(25)01(61)010001ffff(14)01(3)01(23)");
/** where the break at the far end is said to be */
const FAR_END = unpack("7dc39425ad49b254");
const MATERIALS = unpack(
  "6c77657700003403(7)10ea02000001(4)02(5)02(5)02(3)050002(5)02(3)050004(3)fffe000004(3)fffe000008(11)08(11)04(3)fffe000004(3)fffe000008(3)ffffffffffffff" +
    "ff01(4)02(5)08(3)878787878787174008(11)02(5)01(4)01(4)08(3)cdccccccccccec3f(6)c8(3)1e(3)fffe4500780074006500720069006f0072002000770061006c006c(3)04(3)" +
    "fffe000018(3)fffe550053005f00470065006e0065007200690063(3)04(3)fffe000018(3)fffe52005300450078007400650072006e0061006c(3)14(3)fffe30002e00300034003000" +
    "3000300030(3)18(3)fffe5200530049006e007400650072006e0061006c(3)14(3)fffe30002e003100330030003000300030(3)04(11)010078(3)0a(3)fffe4100690072(3)04(3)fff" +
    "e000018(3)fffe550053005f00470065006e0065007200690063(3)04(3)fffe000010(3)fffe4c0061006d006200640061(3)14(3)fffe30002e003000300030003000300030(3)04(11)" +
    "0200fa(3)4c(3)fffe670065006e006500720061006c003a00200066006f00720020006d006f007300740020006200750069006c00640069006e00670020006d0061007400650072006900" +
    "61006c0073(3)04(3)fffe000018(3)fffe450055005f00470065006e0065007200690063(3)04(3)fffe00001c(3)fffe4100620073006f00720070007400690076006900740079(3)14(3)" +
    "fffe30002e003600300030003000300030(3)18(3)fffe45006d00690073007300690076006900740079(3)14(3)fffe30002e003900300030003000300030(3)04(12)300f(3)01(3)01(5)" +
    "2031(7)",
);
const MATERIAL_BLOCK = 39;
export const IFC_HINTS = unpack("4968504f000043(8)1139(3)01(4)01(4)01(4)04(3)07(3)04(7)04(7)04(11)");
const BOUND_BY = unpack("6e62534f00007a(8)1170(7)011133(3)04(7)04(7)01(4)04(3)fffe000008(15)011133(3)04(3)01(3)04(7)01(4)04(3)fffe000008(8)70a740(4)");
const BOUND_BY_HEIGHT = 114;
const COMPONENT = unpack("5042555300003e(8)1134(3)16(3)fffe43006f006d0070006f006e0065006e0074(3)04(3)fffe000004(11)");

/** the attributes of a record none of whose sides is drawn */
const NO_PEN = unpack("(6)0101000101010001646400000000(6)");
/** and of a group or a solid, as a new one has them */
const PLAIN_LOOK = unpack("02(3)020001010001010100016464(8)");

export const COMPONENT_BLOCK = 296;

export type Ring = readonly Pt[];

interface Frame {
  readonly start: Pt;
  readonly u: Pt;
  readonly length: number;
}

interface Layer {
  readonly group: FormNode;
  /** across the wall from its line, to the left positive */
  readonly left: number;
  readonly right: number;
  readonly low: number;
  readonly high: number;
  readonly solid: FlatBody;
  readonly plans: { readonly record: FormNode; readonly ring: Ring }[];
}

function frameOf(d: Uint8Array): Frame | null {
  const start = { x: f64(d, CONTROL + 8), y: f64(d, CONTROL) };
  const end = { x: f64(d, CONTROL + 24), y: f64(d, CONTROL + 16) };
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  return length > 1e-6 && Number.isFinite(length) ? { start, u: { x: (end.x - start.x) / length, y: (end.y - start.y) / length }, length } : null;
}

const along = (f: Frame, p: Pt): number => (p.x - f.start.x) * f.u.x + (p.y - f.start.y) * f.u.y;
const across = (f: Frame, p: Pt): number => (p.y - f.start.y) * f.u.x - (p.x - f.start.x) * f.u.y;

// ---- the plain wall --------------------------------------------------------------------------------------------

function ringOf(d: Uint8Array): Ring {
  return Array.from({ length: Math.min(u16(d, 0x8e), Math.floor((d.length - 0x90) / 16)) }, (_, i) => ({ x: f64(d, 0x98 + 16 * i), y: f64(d, 0x90 + 16 * i) }));
}

const areaOf = (ring: Ring): number => ring.reduce((sum, p, i) => sum + p.x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * p.y, 0) / 2;
export const turned = (ring: Ring): Ring => (areaOf(ring) < 0 ? [...ring].reverse() : ring);

const boxSolid = (f: Frame, left: number, right: number, low: number, high: number): FlatBody => {
  const corner = (s: number, t: number, z: number): number[] => [f.start.x + s * f.u.x - t * f.u.y, f.start.y + s * f.u.y + t * f.u.x, z];
  const points = [low, high].flatMap((z) => [...corner(0, right, z), ...corner(f.length, right, z), ...corner(f.length, left, z), ...corner(0, left, z)]);
  return { points, faces: [[[3, 2, 1, 0]], [[4, 5, 6, 7]], [[0, 1, 5, 4]], [[1, 2, 6, 5]], [[2, 3, 7, 6]], [[3, 0, 4, 7]]], solid: true };
};

/** A distance without what working it out along a slant left on it. */
const round = (v: number): number => Math.round(v * 1e6) / 1e6 || 0;

/** The wall's layers from its left to its right, each with the pieces of plan that lie in it; null when it isn't a wall of flat-sided layers. */
function layersOf(n: FormNode, f: Frame): Layer[] | null {
  const layers: Layer[] = [];
  for (const group of n.members) {
    if (typeOf(group.data) !== GROUP) continue;
    const triangles: number[] = [];
    for (const m of group.members) {
      if (typeOf(m.data) !== BODY) continue;
      const g = bodyGeometry(new Rec(m.data), null);
      if (g) for (const v of g.triangles) triangles.push(v);
    }
    if (!triangles.length) continue;
    let [left, right, low, high] = [-Infinity, Infinity, Infinity, -Infinity];
    for (let i = 0; i < triangles.length; i += 3) {
      const t = across(f, { x: triangles[i], y: triangles[i + 1] });
      [left, right, low, high] = [Math.max(left, t), Math.min(right, t), Math.min(low, triangles[i + 2]), Math.max(high, triangles[i + 2])];
    }
    if (!(left - right > 1e-6 && high - low > 1e-6)) continue;
    let solid = flatFacesOf(triangles);
    // a solid that doesn't close is written as the whole layer: what is cut from it is in the wall's breaks
    if (!solid || !flatBodyRecord(solid)) solid = boxSolid(f, left, right, low, high);
    layers.push({ group, left: round(left), right: round(right), low, high, solid, plans: [] });
  }
  layers.sort((a, b) => b.left - a.left);
  for (const record of n.members) {
    if (typeOf(record.data) !== POLYGON) continue;
    const ring = ringOf(record.data);
    if (ring.length < 3) continue;
    const offsets = ring.map((p) => across(f, p));
    const middle = (Math.min(...offsets) + Math.max(...offsets)) / 2;
    layers.find((l) => middle < l.left && middle > l.right)?.plans.push({ record, ring: turned(ring) });
  }
  return layers.length && layers.every((l) => l.plans.length) ? layers : null;
}

// ---- its plan --------------------------------------------------------------------------------------------------

const keyOf = (p: Pt): string => `${Math.round(p.x * 1e3)},${Math.round(p.y * 1e3)}`;

/** The outlines of rings that lie side by side: the sides two of them share go, and the rest join up. The rings themselves where they don't. */
function outlinesOf(rings: readonly Ring[]): readonly Ring[] {
  const sides = new Map<string, readonly [Pt, Pt]>();
  for (const ring of rings) {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      if (!sides.delete(`${keyOf(b)}>${keyOf(a)}`)) sides.set(`${keyOf(a)}>${keyOf(b)}`, [a, b]);
    });
  }
  const from = new Map<string, readonly [Pt, Pt]>();
  for (const side of sides.values()) from.set(keyOf(side[0]), side);
  if (from.size !== sides.size) return rings;
  const out: Ring[] = [];
  while (from.size) {
    const first = from.values().next().value!;
    const ring: Pt[] = [];
    for (let side: readonly [Pt, Pt] | undefined = first; side; side = from.get(keyOf(side[1]))) {
      from.delete(keyOf(side[0]));
      ring.push(side[0]);
      if (keyOf(side[1]) === keyOf(first[0])) break;
      if (!from.has(keyOf(side[1]))) return rings;
    }
    out.push(ring);
  }
  return out;
}

/** A ring without the corners it runs straight through. */
function withoutStraights(ring: Ring): Ring {
  const kept = ring.filter((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length];
    const b = ring[(i + 1) % ring.length];
    const cross = (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x);
    return Math.abs(cross) > 1e-6 * Math.hypot(p.x - a.x, p.y - a.y) * Math.hypot(b.x - p.x, b.y - p.y);
  });
  return kept.length >= 3 ? kept : ring;
}

/** Whether a side of the plan is drawn: not where the wall meets another at a slant. */
const drawn = (f: Frame, a: Pt, b: Pt): boolean => {
  const t = Math.abs(across(f, a) - across(f, b));
  const s = Math.abs(along(f, a) - along(f, b));
  return s < 1e-3 * t || t < 1e-3 * s;
};

const sidesOf = (f: Frame, ring: Ring): (readonly [Pt, Pt])[] => ring.map((a, i) => [a, ring[(i + 1) % ring.length]] as const).filter(([a, b]) => drawn(f, a, b));

// ---- records ---------------------------------------------------------------------------------------------------

/** A record of `type` and `length` in the class and by-class settings of `like`, looking as `look` says. */
export function record(type: number, length: number, like: Uint8Array, look: Uint8Array): Uint8Array {
  const d = new Uint8Array(length);
  setU64(d, 0, BigInt(length));
  d[0x19] = type;
  d[0x1f] = 0x40;
  d.set(like.subarray(0x20, 0x26), 0x20);
  setNewGuidBytes(d);
  d.set(look, HEAD);
  return d;
}

export const node = (data: Uint8Array, aux: FormNode[] = [], members: FormNode[] = [], end: Uint8Array | null = null): FormNode => ({ data, aux, members, end });

export const rectAround = (points: Iterable<Pt>): Rect => {
  let [l, t, r, b] = [Infinity, -Infinity, -Infinity, Infinity];
  for (const p of points) [l, t, r, b] = [Math.min(l, p.x), Math.max(t, p.y), Math.max(r, p.x), Math.min(b, p.y)];
  return [l, t, r, b];
};

export function setRect(d: Uint8Array, [l, t, r, b]: Rect): void {
  [t, l, b, r].forEach((v, i) => setF64(d, BOX + 8 * i, v));
}

/** Which layer a piece of plan is of: −2 the whole wall. */
export const ofLayer = (i: number): FormNode => indices("dcep", [i]);
const WHOLE = -2;

/** A piece of the plan, filled and without a pen. `part`: 6 the whole wall's, 1 a layer's. */
function fill(like: Uint8Array, ring: Ring, part: number, layer: number): FormNode {
  const d = record(POLYGON, 0x90 + 16 * ring.length, like, like.subarray(HEAD, HEAD + 0x18));
  d[0x1f] = 0x41;
  setI32(d, HEAD, 0);
  d[0x54] = 0;
  d[0x63] = part;
  const rect = rectAround(ring);
  setRect(d, rect);
  d[0x8d] = 1;
  setU16(d, 0x8e, ring.length);
  ring.forEach((p, i) => {
    setF64(d, 0x90 + 16 * i, p.y);
    setF64(d, 0x98 + 16 * i, p.x);
  });
  return node(d, [ofLayer(layer), dictionary("ldom", [[0, rect]])]);
}

/** A side of the plan, drawn as `like` draws its own. */
function line(like: Uint8Array, [a, b]: readonly [Pt, Pt], layer: number, aux: FormNode[] = []): FormNode {
  const d = record(LINE, 0x8c, like, like.subarray(HEAD, HEAD + 0x18));
  d[0x63] = layer === WHOLE ? 0 : 1;
  setI32(d, 0x64, 1);
  [a.y, a.x, b.y, b.x].forEach((v, i) => setF64(d, BOX + 8 * i, v));
  return node(d, [...aux, ofLayer(layer)]);
}

/** A group holding `members`, its bounds `rect` or none. */
export function groupOf(like: Uint8Array, rect: Rect | null, aux: FormNode[], members: FormNode[]): FormNode {
  const d = groupRecord(PLAIN_LOOK, rect);
  d.set(like.subarray(0x20, 0x26), 0x20);
  return node(d, [...groupBounds(d), ...aux], members, terminator());
}

/** The wall's line, as the open polyline it is among the wall's members. */
function controlLine(wall: Uint8Array, f: Frame): FormNode {
  const d = record(POLYLINE, 0xd8, wall, NO_PEN);
  d[0x1f] = 0x41;
  const end = { x: f64(wall, CONTROL + 24), y: f64(wall, CONTROL + 16) };
  const rect = rectAround([f.start, end]);
  setRect(d, rect);
  setU16(d, 0x8e, 2);
  [f.start, end].forEach((p, i) => {
    setF64(d, 0x90 + 36 * i, p.y);
    setF64(d, 0x98 + 36 * i, p.x);
  });
  return node(d, [dictionary("ldom", [[0, rect]])]);
}

/** highs of x, y and z, then the lows */
type Box = readonly [number, number, number, number, number, number];

export function boxAround(points: ArrayLike<number>): Box {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], points[i]);
    hi[i % 3] = Math.max(hi[i % 3], points[i]);
  }
  return [hi[0], hi[1], hi[2], lo[0], lo[1], lo[2]];
}

/** A body's record among a wall's own, in the wall's class. */
function bodyOf(like: Uint8Array, body: FlatBody): Uint8Array | null {
  const d = flatBodyRecord(body);
  if (d) setNewGuidBytes(d);
  d?.set(like.subarray(0x20, 0x26), 0x20);
  return d;
}

/** A layer's solid. */
function layerSolid(l: Layer, i: number, year: number): FormNode {
  const texture = l.group.aux.find((a) => typeOf(a.data) === DICTIONARY && tagOf(a.data) === "ttwr");
  return componentSolid(l.group.data, l.solid, rectAround(l.plans.flatMap((p) => p.ring)), i, texture, year);
}

/** The solid of layer `i` of a wall or slab, in the class and look of `like`; `solid` is one flatBodyRecord writes. */
export function componentSolid(like: Uint8Array, solid: FlatBody, rect: Rect, i: number, texture: FormNode | undefined, year: number): FormNode {
  const d = record(SOLID, 0x182, like, like.subarray(HEAD, HEAD + 0x18));
  d[0x1f] = 0x41;
  boxAround(solid.points).forEach((v, k) => setF64(d, BOX_3D + 8 * k, v));
  setRect(d, rect);
  [0xcc, 0xec, 0x10c].forEach((at) => setF64(d, at, 1));
  d.set([1, 0x1a, 0xff, 0xff, 0xff, 0xff], 0x17c);
  const body = bodyOf(like, solid)!;
  return node(recordsForYear([d], 2027, year)[0], [constant(SCDT), constant(COMPONENT), ofLayer(i), node(body), texture ?? constant(TEXTURED)]);
}

/** The faces of a layer's solid on its left (1), its right (0) and half way between (2), each a sheet. */
function sheetsOf(f: Frame, l: Layer): { body: FlatBody; side: number }[] {
  const { points, faces } = l.solid;
  const at = (v: number): number => across(f, { x: points[3 * v], y: points[3 * v + 1] });
  const on = (face: readonly (readonly number[])[], t: number): boolean => face.every((ring) => ring.every((v) => Math.abs(at(v) - t) < 1e-2));
  const left = faces.filter((face) => on(face, l.left));
  const right = faces.filter((face) => on(face, l.right));
  const sheets = (list: typeof left, side: number, of: readonly number[] = points): { body: FlatBody; side: number }[] => list.map((face) => ({ body: { points: [...of], faces: [face], solid: false }, side }));
  // half way: each corner of the left face goes to the middle of the one side that runs from it to the right
  const over = new Map<number, number>();
  let whole = true;
  for (const face of faces) {
    for (const ring of face) {
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        if (Math.abs(at(a) - l.left) < 1e-2 && Math.abs(at(b) - l.right) < 1e-2) {
          if (over.has(a) && over.get(a) !== b) whole = false;
          over.set(a, b);
        }
      });
    }
  }
  const middle = points.slice();
  for (const [a, b] of over) for (let k = 0; k < 3; k++) middle[3 * a + k] = (points[3 * a + k] + points[3 * b + k]) / 2;
  whole &&= left.every((face) => face.every((ring) => ring.every((v) => over.has(v))));
  return [...sheets(left, 1), ...sheets(right, 0), ...(whole ? sheets(left, 2, middle) : [])];
}

/** What a body in a wall's group of solids is: a sheet (1) or the solid (0) of layer `i`. */
const partOf = (kind: number, i: number, side: number): FormNode => indices("cotq", [kind, i, side]);

/** The layers (69), in the 2027 layout. */
function layerList(layers: readonly Layer[], wall: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + COMPONENT_BLOCK * layers.length);
  // the count comes again after the last block
  setU16(body, 0, layers.length);
  setU16(body, body.length - 2, layers.length);
  const thickest = layers.reduce((best, l, i) => (l.left - l.right > layers[best].left - layers[best].right ? i : best), 0);
  layers.forEach((l, i) => {
    const b = body.subarray(4 + COMPONENT_BLOCK * i, 4 + COMPONENT_BLOCK * (i + 1));
    const look = l.plans[0].record.data;
    setU16(b, 0x7e, i);
    setU16(b, 0x80, i === thickest ? 1 : 0);
    setU16(b, 0x82, i === 0 ? 3 : 0);
    setF64(b, 0x98, l.left);
    setF64(b, 0xa0, l.right);
    // how far its top and foot are from the wall's
    setF64(b, 0xaa, round(l.high - f64(wall, TOP)));
    b[0xba] = 1;
    setF64(b, 0xbc, round(l.low - f64(wall, BOTTOM)));
    b[0xcc] = 1;
    lookOfLayer(b, look);
  });
  return body;
}

/** The fill and pens of a layer's block `b`, the ones of `look`. */
export function lookOfLayer(b: Uint8Array, look: Uint8Array): void {
  b.set([7, 0, 9, 0, 0, 0, 7], 0xe0);
  setI32(b, 0xf4, i16(look, 0x64));
  setI32(b, 0xf8, 1);
  const pen = look.subarray(HEAD, HEAD + 5);
  b.set(pen, 0xfc);
  b.set(pen, 0x102);
  const colours = [look.subarray(0x56, 0x5a), unpack("01010001"), look.subarray(0x5a, 0x5e), look.subarray(0x5a, 0x5e)];
  colours.forEach((c, k) => b.set(c, 0x108 + 4 * k));
}

/** The layers' materials: none of their own, each only as thick as it is. */
const materials = (layers: readonly Layer[]): Uint8Array => materialList(MATERIALS, layers.map((l) => l.left - l.right));

/** What `head` starts, a wall's or slab's materials, with a block for each thickness. */
export function materialList(head: Uint8Array, thicknesses: readonly number[]): Uint8Array {
  const body = new Uint8Array(head.length + MATERIAL_BLOCK * thicknesses.length);
  body.set(head);
  setU32(body, 6, body.length - 4);
  setU32(body, head.length - 8, 10 + MATERIAL_BLOCK * thicknesses.length);
  thicknesses.forEach((thickness, i) => {
    const b = body.subarray(head.length + MATERIAL_BLOCK * i);
    setU16(b, 0, i);
    setU32(b, 2, MATERIAL_BLOCK);
    setU32(b, 6, 1);
    b[10] = 1;
    setU32(b, 11, 8);
    setU32(b, 23, 8);
    setF64(b, 27, round(thickness) / 1000);
  });
  return body;
}

// ---- the wall's own record -------------------------------------------------------------------------------------

interface Insert {
  readonly record: FormNode;
  readonly at: number;
  readonly ref: number;
}

export function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The wall's record: its line and heights, its settings, four lists of a block a layer, and its breaks. Made as 2027's, then `year`'s. */
function wallRecord(plain: Uint8Array, rect: Rect, f: Frame, layers: number, inserts: readonly Insert[], year: number): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (let list = 0; list < 4; list++) {
    if (list > 0) blocks.push(Uint8Array.of(list < 3 ? 1 : 0, 0));
    blocks.push(Uint8Array.of(layers, 0));
    for (let i = 0; i < layers; i++) blocks.push(unpack("00fdff(19)"));
  }
  const settings = joined([SETTINGS, ...blocks]);
  const breaks: Uint8Array[] = [];
  const end = (at: Uint8Array): Uint8Array => joined([at, WALL_END]);
  const nearEnd = new Uint8Array(8);
  setF64(nearEnd, 0, -1);
  breaks.push(end(nearEnd));
  for (const insert of inserts) {
    const head = new Uint8Array(20);
    setF64(head, 0, insert.at);
    const d = insert.record.data;
    const plugin = typeOf(d) === PLUGIN;
    const m = plugin ? readPluginMatrix(d) : readInstanceMatrix(d);
    setU16(head, 8, symbolBreakFlags(plugin, m.a * m.d - m.b * m.c < 0, -m.c * f.u.y + m.d * f.u.x < 0));
    head[10] = 1;
    const tail = new Uint8Array(20);
    setF64(tail, 0, f64(d, plugin ? PLUGIN_MATRIX + 88 : INSTANCE_HEIGHT));
    setU32(tail, 8, insert.ref);
    breaks.push(joined([head, CLOSURE, settings, tail]));
  }
  breaks.push(end(FAR_END));
  const count = new Uint8Array(2);
  setU16(count, 0, breaks.length);
  const out = joined([
    plain.subarray(0, STYLE),
    unpack("(13)0101(6)408f4000000100"),
    CLOSURE,
    settings,
    CLOSURE,
    new Uint8Array(40),
    count,
    ...breaks,
  ]);
  setU64(out, 0, BigInt(out.length));
  out[0x1f] = 0x41;
  setRect(out, rect);
  return recordsForYear([out], 2027, year)[0];
}

// ---- the whole -------------------------------------------------------------------------------------------------

/** Makes a plain wall of Rodeo's one of Vectorworks' own. `fresh` gives a name index no record has, for a door or window its wall names. */
export function completeWall(n: FormNode, year: number, fresh: () => number): void {
  if (year < OLDEST || n.data.length !== PLAIN || n.aux.some((a) => typeOf(a.data) === LAYERS)) return;
  const f = frameOf(n.data);
  const layers = f && layersOf(n, f);
  if (!f || !layers) return;
  const wall = n.data;
  const used = new Set<FormNode>(layers.flatMap((l) => [l.group, ...l.plans.map((p) => p.record)]));

  const inserts: Insert[] = [];
  for (const m of n.members) {
    if (typeOf(m.data) !== PLUGIN && typeOf(m.data) !== INSTANCE) continue;
    let ref = u16(m.data, 0x1a);
    if (!ref) {
      ref = fresh();
      m.data = m.data.slice();
      setU16(m.data, 0x1a, ref);
    }
    const at = typeOf(m.data) === PLUGIN ? readPluginMatrix(m.data) : readInstanceMatrix(m.data);
    inserts.push({ record: m, at: along(f, { x: at.e, y: at.f }), ref });
  }
  inserts.sort((a, b) => a.at - b.at);

  const rings = layers.flatMap((l) => l.plans.map((p) => p.ring));
  const outlines = outlinesOf(rings);
  const rect = rectAround(rings.flat());
  const ends = rings.flat().map((p) => along(f, p));
  const [first, last] = [Math.min(...ends), Math.max(...ends)];
  // the side of an opening names the door or window in it
  const jamb = (ring: Ring, [a, b]: readonly [Pt, Pt]): FormNode[] => {
    const s = along(f, a);
    if (!inserts.length || Math.abs(s - along(f, b)) > 0.01 || s - first < 0.01 || last - s < 0.01) return [];
    const after = Math.abs(s - Math.max(...ring.map((p) => along(f, p)))) < 0.01;
    const beside = inserts.filter((i) => (after ? i.at > s : i.at < s));
    const insert = after ? beside[0] : beside[beside.length - 1];
    return insert ? [indices("dtlc", [insert.ref, after ? 1 : 0, 0])] : [];
  };
  const look = layers[0].plans[0].record.data;
  const outline = (): FormNode[] => outlines.flatMap((ring) => sidesOf(f, ring).map((side) => line(look, side, WHOLE)));

  const wholes = outlines.map((ring) => fill(look, withoutStraights(ring), 6, WHOLE));
  const reversed = layers.map((l, i) => ({ l, i })).reverse();
  const fills = reversed.flatMap(({ l, i }) => l.plans.map((p) => fill(p.record.data, p.ring, 1, i)));
  const solids = reversed.map(({ l, i }) => layerSolid(l, i, year));
  const lines = layers.flatMap((l, i) => l.plans.flatMap((p) => sidesOf(f, p.ring).map((side) => line(p.record.data, side, i, jamb(p.ring, side)))));
  if (lines[0]) lines[0].data[0x1f] = 0x41;
  const bodies = layers.flatMap((l, i) => {
    const parts = [...sheetsOf(f, l).map((s) => ({ ...s, kind: 1 })), { body: l.solid, side: 0, kind: 0 }];
    return parts.flatMap(({ body, side, kind }) => {
      const d = bodyOf(wall, body);
      return d ? [node(d, [partOf(kind, i, side)])] : [];
    });
  });

  const box = boxAround(layers.flatMap((l) => l.solid.points));
  const height = [box[1], box[4], box[0], box[3], box[2], box[5]];
  const boundBy = BOUND_BY.slice();
  setF64(boundBy, BOUND_BY_HEIGHT, f64(wall, TOP) - f64(wall, BOTTOM));
  const own = n.aux.filter((a) => typeOf(a.data) === DATA);
  const texture = n.aux.find((a) => typeOf(a.data) === DICTIONARY && tagOf(a.data) === "ttwr") ?? constant(TEXTURED);
  const others = n.aux.filter((a) => a !== texture && !own.includes(a));
  const holder = groupOf(wall, null, [constant(unpack("636f7471"))], bodies);
  holder.data[0x1f] = 0x41;

  n.data = wallRecord(wall, rect, f, layers.length, inserts, year);
  n.aux = [
    groupOf(wall, rect, [indices("IVSW", [0])], outline()),
    ...own,
    ...others,
    constant(materials(layers)),
    dictionary("ccDT", [[1, height], [2, height]]),
    dictionary("ldom", [[2, rect]]),
    constant(SCDT),
    attached(LAYERS, recordsForYear([attached(LAYERS, layerList(layers, wall)).data], 2027, year)[0].subarray(HEAD)),
    ...(year >= 2026 ? [constant(IFC_HINTS)] : []),
    constant(boundBy),
    texture,
    holder,
  ];
  n.members = [
    ...wholes,
    ...fills,
    ...solids,
    controlLine(wall, f),
    ...lines,
    groupOf(wall, rect, [], [groupOf(wall, rect, [], outline())]),
    ...n.members.filter((m) => !used.has(m)),
  ];
}
