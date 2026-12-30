// The slabs Rodeo made, as Vectorworks keeps a slab of its own, and those same slabs back as Rodeo's when the file is opened.
//
// Rodeo's Slab is a plug-in object of its own ("Rodeo Slab"), which Vectorworks draws but can't edit: it has no such plug-in, so
// every field of it is greyed out. From 2023 a slab is saved as the plug-in Vectorworks has ("Slab"): its outline as the path it
// is drawn along, its layers in a list like a wall's, a record for each side of the outline, and for each layer its solid and
// its plan, as every slab Vectorworks saved has them (FORMAT.md §7, "A slab as Vectorworks has it"). It lies where it is, on no
// frame of its own, its solids at their height in the model.
//
// What Vectorworks has no field for (the build-up, the edge offset, the insertion point and turn) goes along in a data record,
// "Rodeo Slab Data", with a digest of the slab as it was written. A slab that still answers to it is Rodeo's again as the
// drawing is opened (restoreSlabs): the plug-in it was, with its plan and its meshes. One changed in Vectorworks since is
// Vectorworks' slab, and stays as it is.
//
// The constant parts are the 2027 slab's of github.com/lkraider/vwx-rosetta (Apache-2.0), whose files Vectorworks saved.

import earcut from "earcut";
import { meshShell, recordFormatTemplate } from "./builtins.ts";
import { f64, setF64, setI32, setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import { applyAffine, PLUGIN_MATRIX, transformRecord } from "./encode.ts";
import { attached, BOX, BOX_3D, constant, dictionary, DICTIONARY, GROUP, groupRecord, guidFrom, HEAD, MAX, maker, type Rect, rectOf, SCDT, unpack } from "./formParts.ts";
import type { Names } from "./formSkeleton.ts";
import { type Form, type FormNode, readForm, tagOf, typeOf, writeForm } from "./formTree.ts";
import { PLACED, UNPLACED, withParts } from "./formWallLooks.ts";
import { COMPONENT_BLOCK, componentSolid, groupOf, IFC_HINTS, joined, lookOfLayer, materialList, node, record, rectAround, type Ring, setRect, turned } from "./formWalls.ts";
import { plainMeshRecords } from "./meshPlace.ts";
import { layerElevationAt, layerKindAt } from "./model.ts";
import { encodePluginFields, encodePluginFormat, encodeRecord, type FormatDef, readFormat, readValues, RECORD, RECORD_FORMAT, recordFormat } from "./params.ts";
import { readNameTable } from "./names.ts";
import { Rec } from "./records.ts";
import { readTextureParts, TEXTURE_BY_CLASS } from "./texmap.ts";
import type { Affine, Pt, RecordValue } from "./types.ts";
import { type FlatBody, flatBodyRecord } from "./xtBody.ts";
import { fileYear, recordsForYear } from "./yearExport.ts";

const NAME = 0x1a;
const CLASS = 0x20;
const OWNER = 0x26;
const POLYGON = 5;
const TEXT = 10;
const POLYLINE = 21;
const LAYER = 31;
const MESH = 40;
const LAYERS = 69;
const SOLID = 84;
const PLUGIN = 86;
const DESIGN = 1;
/** where a text's y then x are; its box, place, turn and alignment run from its box to here; and its count of letters, which it ends with */
const TEXT_ORIGIN = 0xa8;
const TEXT_PLACED = 0xea;
const TEXT_COUNT = 0xf6;

/** The first year with a slab of this kind known: the ones before keep a slab's layers as another type. */
const OLDEST = 2023;

const OWN = "Rodeo Slab";
const SLAB = "Slab";
const DATA = "Rodeo Slab Data";
/** what the data record has after Rodeo's own settings: where the object was, and the digest */
const PLACE = "Place";
const KEPT = "Kept";

/** in a plug-in object's record: the number of the plug-in it is, whether it stands in a wall, and what it holds */
const NUMBER = 0x152;
const HOLDS = 0x155;
/** the length of a layer's block in 2023 */
const BLOCK_2023 = 294;
/** the number Vectorworks has for a Slab, in every one of 243 */
export const SLAB_NUMBER = 0x1cb;
const BOTH = 2;
/** a record's byte for each of its fields */
const MARKS = 0x56;
/** a plug-in object's plan box, again */
const PLAN = 0xcc;
/** its ten texts, a u32 length each and nothing in them, are its last 40 bytes; the first is a slab's mark */
const TEXTS = 40;

/** A slab's materials ("lsew"): an outside slab that faces down, its layers of none. */
const MATERIALS = unpack(
  "6c73657700006002(7)101602000001(4)02(3)010002(5)02(3)050002(5)02(3)050004(3)fffe000004(3)fffe000008(11)08(11)04(3)fffe000004(3)fffe000008(3)ffffffffffff" +
    "ffff01(4)02(5)08(3)c3300cc3300c134008(11)08(11)08(11)08(11)02(3)04(7)e0(3)36(3)fffe4500780074006500720069006f007200200053006c0061006200200046006100630069" +
    "006e006700200064006f0077006e(3)04(3)fffe000018(3)fffe550053005f00470065006e0065007200690063(3)04(3)fffe000018(3)fffe52005300450078007400650072006e006100" +
    "6c(3)14(3)fffe30002e003000340030003000300030(3)18(3)fffe5200530049006e007400650072006e0061006c(3)14(3)fffe30002e003100370030003000300030(3)04(11)010078(3)" +
    "0a(3)fffe4100690072(3)04(3)fffe000018(3)fffe550053005f00470065006e0065007200690063(3)04(3)fffe000010(3)fffe4c0061006d006200640061(3)14(3)fffe30002e0030" +
    "00300030003000300030(3)04(12)300f(3)01(3)01(5)2031(7)",
);
/** what it stands on ("nbSO"): its layer, its height above that at the end */
const STANDS_ON = unpack("6e62534f000047(8)113d(7)011133(3)04(7)04(7)01(4)04(3)fffe000008(15)");
/** settings the same in every slab, and in every slab style */
const SETTINGS = unpack("86f2ee690b55f23f(5)c07240(29)c07240(4)");
const SETTINGS_OF: readonly (readonly [type: number, body: Uint8Array])[] = [
  [26, unpack("(29)c06240(132)")],
  [27, unpack("01(8)40(6)3940")],
  [28, unpack("010086f2ee690b55f23f(24)")],
];
/** a side of the outline: a count of layers, and for each of them */
const SIDE = 100;
const SIDE_LAYER = unpack("(18)070009(3)07(9)");
/** what the groups in a slab are: the path it is drawn along, and what is written on it */
const PATH = unpack("67746170");
const NOTES = unpack("686e4841");

/** which part of a slab's textures is what: the whole, its top, its foot and its edge, then each layer */
const [WHOLE, TOP, FOOT, EDGE, FIRST_LAYER] = [3, 14, 15, 16, 17];

/** the hollow 3D and second plan box of a plug-in object Rodeo makes */
const NO_BOX_3D = [-MAX, -MAX, -MAX, MAX, MAX, MAX];
const NO_PLAN = [-MAX, MAX, MAX, -MAX];

const FLAT = 1e-9;
/** A place in the model without what turning it left on it: a millionth of a unit. */
const round = (v: number): number => Math.round(v * 1e6) / 1e6 || 0;
const roundPoint = (p: Pt): Pt => ({ x: round(p.x), y: round(p.y) });
/** Places turned back into the slab's frame: at the thousandths they were, or so near where they were that they go to the same place again. */
const unround = (...of: number[]): number[] => {
  const near = of.map((v) => Math.round(v * 1e3) / 1e3);
  return near.every((v, i) => Math.abs(v - of[i]) < 2e-6) ? near.map((v) => v || 0) : of.map((v) => Math.round(v * 1e9) / 1e9 || 0);
};
const unroundPoint = (p: Pt): Pt => {
  const [x, y] = unround(p.x, p.y);
  return { x, y };
};

const tagged = (n: FormNode): string => (typeOf(n.data) === DICTIONARY ? tagOf(n.data) : String(typeOf(n.data)));
const auxOf = (n: FormNode, tag: string): FormNode | undefined => n.aux.find((a) => tagged(a) === tag);
const numbers = (d: Uint8Array, at: number, n: number): number[] => Array.from({ length: n }, (_, i) => f64(d, at + 8 * i));
const put = (d: Uint8Array, at: number, values: readonly number[]): void => values.forEach((v, i) => setF64(d, at + 8 * i, v));
/** The box round these records' boxes. */
const unionOf = (of: readonly FormNode[]): Rect => of.map((n) => rectOf(n.data)).reduce(([l, t, r, b], [l2, t2, r2, b2]) => [Math.min(l, l2), Math.max(t, t2), Math.max(r, r2), Math.min(b, b2)]);
const hexOf = (d: Uint8Array): string => Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
const sized = (d: Uint8Array): Uint8Array => {
  setU64(d, 0, BigInt(d.length));
  return d;
};

/** Every record of `n`, itself first. */
function* within(n: FormNode): Generator<FormNode> {
  yield n;
  for (const a of n.aux) yield* within(a);
  for (const m of n.members) yield* within(m);
}

/**
 * Gives all in `n` but itself and `kept` GUIDs worked out from its own, so the same slab is written the same each time, and
 * takes the address of its lists off what it holds: writeForm gives them one.
 */
function nameWithin(n: FormNode, kept: readonly FormNode[]): void {
  const theirs = new Set(kept.flatMap((k) => [...within(k)]));
  let k = 0;
  for (const m of within(n)) {
    if (m === n || (theirs.has(m) && !kept.includes(m))) continue;
    m.data = m.data.slice();
    m.data.fill(0, OWNER, OWNER + 8);
    if (theirs.has(m)) continue;
    guidFrom(m.data, n.data, ++k);
  }
}

// ---- formats ---------------------------------------------------------------------------------------------------

interface Format {
  readonly index: number;
  readonly def: FormatDef;
  readonly node: FormNode;
  /** its defaults */
  readonly values: FormNode;
  /** what holds it */
  readonly list: FormNode;
}

function formatNamed(form: Form, names: ReadonlyMap<number, string>, name: string, parametric: boolean): Format | null {
  const look = (nodes: readonly FormNode[]): Format | null => {
    for (const list of nodes) {
      for (const n of list.members) {
        if (typeOf(n.data) !== RECORD_FORMAT || names.get(u16(n.data, NAME)) !== name) continue;
        const def = readFormat(n.data);
        const values = n.aux.find((a) => typeOf(a.data) === RECORD);
        if (values && def.parametric === parametric && def.fields.every((f) => f.kind) && readValues(values.data, def)) return { index: u16(n.data, NAME), def, node: n, values, list };
      }
      const inner = look(list.members);
      if (inner) return inner;
    }
    return null;
  };
  return look(form.document);
}

/** A record of `format`'s with `values`. */
function recordOf(format: Format, values: readonly RecordValue[]): FormNode {
  const like = attached(RECORD, format.values.data.subarray(HEAD));
  like.data[0x1f] = 0x41;
  like.data = encodeRecord(like.data, format.def, values);
  like.data.fill(1, MARKS, MARKS + values.length);
  return like;
}

/** Puts a format named `name` beside `like`, its record `data` and its defaults `values`. */
function addFormat(names: Names, like: Format, name: string, data: Uint8Array, values: readonly RecordValue[]): Format {
  const index = names.of(name);
  const mine = data.slice();
  guidFrom(mine, like.node.data, 2 * index);
  setU16(mine, NAME, index);
  const def = readFormat(mine);
  const own = attached(RECORD, like.values.data.subarray(HEAD));
  own.data[0x1f] = 0x41;
  guidFrom(own.data, like.node.data, 2 * index + 1);
  own.data = encodeRecord(own.data, def, values);
  setU16(own.data, HEAD, index);
  own.data.fill(1, MARKS, MARKS + values.length);
  const made = node(mine, [own]);
  const at = like.list.members.indexOf(like.node);
  like.list.members = [...like.list.members.slice(0, at + 1), made, ...like.list.members.slice(at + 1)];
  return { index, def, node: made, values: own, list: like.list };
}

/** Vectorworks' own Slab: its style, whether its edges are bound to walls, its texture set, and its height. */
const slabFormat = (form: Form, names: Names, like: Format): Format =>
  formatNamed(form, names.names, SLAB, true) ??
  addFormat(
    names,
    like,
    SLAB,
    encodePluginFormat(recordFormatTemplate().recs[0], [
      { name: "Style", type: 1, value: 0 },
      { name: "Bounding", type: 1, value: 0 },
      { name: "Texture Set", type: 1, value: 0 },
      { name: "Height", type: 3, value: 0 },
    ]),
    [0, 0, 0, 0],
  );

/** The data record a slab carries: the fields of Rodeo's own slab, its place and its digest. */
function dataFormat(form: Form, names: Names, own: Format): Format | null {
  const had = formatNamed(form, names.names, DATA, false);
  const wanted = [...own.def.fields.map((f) => f.name), PLACE, KEPT];
  if (had) return had.def.fields.length === wanted.length && had.def.fields.every((f, i) => f.name === wanted[i]) ? had : null;
  const data = encodePluginFields(own.node.data, [
    { name: PLACE, type: 4, value: "" },
    { name: KEPT, type: 4, value: "" },
  ]);
  // a data record's, not a plug-in's
  setU32(data, 0x58, 0);
  return addFormat(names, own, DATA, data, [...readValues(own.values.data, own.def)!.map((f) => f.value), "", ""]);
}

// ---- Rodeo's slab ----------------------------------------------------------------------------------------------

interface PlainLayer {
  readonly record: FormNode;
  readonly name: string;
  readonly top: number;
  readonly foot: number;
}

interface PlainSlab {
  readonly frame: readonly number[];
  readonly outline: FormNode;
  readonly holes: readonly FormNode[];
  readonly texts: readonly FormNode[];
  /** where they are in the model */
  readonly ring: Ring;
  readonly cuts: readonly Ring[];
  readonly layers: readonly PlainLayer[];
}

const affineOf = (m: readonly number[]): Affine => ({ a: m[0], b: m[1], c: m[3], d: m[4], e: m[9], f: m[10] });
const inverseOf = ({ a, b, c, d, e, f }: Affine): Affine => {
  const det = a * d - b * c;
  return { a: d / det, b: -b / det, c: -c / det, d: a / det, e: (c * f - d * e) / det, f: (b * e - a * f) / det };
};
/** Whether a frame only moves and turns (or mirrors) in plan, and lifts. */
const lies = (m: readonly number[]): boolean =>
  m.every(Number.isFinite) && [m[2], m[5], m[6], m[7], m[8] - 1, m[0] * m[3] + m[1] * m[4], Math.hypot(m[0], m[1]) - 1, Math.hypot(m[3], m[4]) - 1].every((v) => Math.abs(v) < FLAT);

const cornersOf = (d: Uint8Array): Pt[] => Array.from({ length: Math.min(u16(d, 0x8e), Math.floor((d.length - 0x90) / 16)) }, (_, i) => ({ x: f64(d, 0x98 + 16 * i), y: f64(d, 0x90 + 16 * i) }));
const placed = (ring: Ring, m: Affine, to = roundPoint): Pt[] => ring.map((p) => to(applyAffine(m, p)));
/** The names in Rodeo's layers ("Slab | Concrete | 150; …"), when they are of `thicknesses`. */
function layerNames(text: string, thicknesses: readonly number[]): string[] | null {
  const rows = text.split(/[;\n]/).flatMap((row) => {
    const [name, material, thickness] = row.split("|").map((c) => c.trim());
    return Number(thickness) > 0 ? [{ name: name || material, thickness: Number(thickness) }] : [];
  });
  return rows.length === thicknesses.length && rows.every((r, i) => Math.abs(r.thickness - thicknesses[i]) < 0.01) ? rows.map((r) => r.name) : null;
}

/** What Rodeo drew in its slab, or null when it isn't an outline with a layer or more under it. */
function plainSlab(n: FormNode, layers: string): PlainSlab | null {
  const of = (type: number): FormNode[] => n.members.filter((m) => typeOf(m.data) === type);
  const [[outline, ...holes], texts, meshes] = [of(POLYGON), of(TEXT), of(MESH)];
  if (!outline || !meshes.length || 1 + holes.length + texts.length + meshes.length !== n.members.length) return null;
  const frame = numbers(n.data, PLUGIN_MATRIX, 12);
  if (!lies(frame)) return null;
  const m = affineOf(frame);
  const ring = turned(placed(cornersOf(outline.data), m));
  const cuts = holes.map((h) => turned(placed(cornersOf(h.data), m)));
  if ([ring, ...cuts].some((r) => r.length < 3)) return null;
  const heights = meshes.map((mesh) => ({ top: round(f64(mesh.data, BOX_3D + 16) + frame[11]), foot: round(f64(mesh.data, BOX_3D + 40) + frame[11]) }));
  if (heights.some((h, i) => !(h.top - h.foot > 1e-3) || (i > 0 && Math.abs(heights[i - 1].foot - h.top) > 1e-3))) return null;
  const names = layerNames(layers, heights.map((h) => h.top - h.foot));
  return { frame, outline, holes, texts, ring, cuts, layers: meshes.map((record, i) => ({ record, name: names?.[i] ?? "", ...heights[i] })) };
}

/** A ring stood between two heights, `cuts` through it. */
function prism(ring: Ring, cuts: readonly Ring[], foot: number, top: number): FlatBody {
  const points: number[] = [];
  const rings = [ring, ...cuts].map((r, k) => {
    // a hole runs the other way round, so its sides face into it
    const corners = k ? [...r].reverse() : r;
    const from = points.length / 3;
    for (const z of [foot, top]) for (const p of corners) points.push(p.x, p.y, z);
    return corners.map((_, i) => [from + i, from + corners.length + i] as const);
  });
  const sides = rings.flatMap((r) => r.map((a, i) => [[a[0], r[(i + 1) % r.length][0], r[(i + 1) % r.length][1], a[1]]]));
  return { points, faces: [rings.map((r) => r.map((v) => v[0]).reverse()), rings.map((r) => r.map((v) => v[1])), ...sides], solid: true };
}

// ---- Vectorworks' slab -----------------------------------------------------------------------------------------

/** A ring as a closed polyline, every side of it drawn. */
function polyline(like: Uint8Array, ring: Ring, aux: FormNode[] = []): FormNode {
  const d = record(POLYLINE, 0x90 + 36 * ring.length, like, like.subarray(HEAD, HEAD + 0x18));
  d[0x1f] = 0x41;
  const rect = rectAround(ring);
  setRect(d, rect);
  // its GUID says it is Rodeo's, so its last side alone doesn't say it is closed (polylineClosed)
  d[0x8d] = 1;
  setU16(d, 0x8e, ring.length);
  ring.forEach((p, i) => {
    setF64(d, 0x90 + 36 * i, p.y);
    setF64(d, 0x98 + 36 * i, p.x);
    d[0xa0 + 36 * i] = 0x80;
  });
  return node(d, [...aux, dictionary("ldom", [[0, rect]])]);
}

/** The layers (69), from the top down, their edges measured from the middle, in the 2027 layout. */
function layerList(s: PlainSlab, textures: readonly number[]): Uint8Array {
  const n = s.layers.length;
  const body = new Uint8Array(4 + COMPONENT_BLOCK * n);
  setU16(body, 0, n);
  setU16(body, body.length - 2, n);
  const middle = (s.layers[0].top + s.layers[n - 1].foot) / 2;
  const thickness = s.layers.map((l) => l.top - l.foot);
  const core = thickness.indexOf(Math.max(...thickness));
  s.layers.forEach((l, i) => {
    const b = body.subarray(4 + COMPONENT_BLOCK * i, 4 + COMPONENT_BLOCK * (i + 1));
    // its name runs from two bytes before
    for (let k = 0; k < Math.min(l.name.length, 63); k++) setU16(body, 2 + COMPONENT_BLOCK * i + 2 * k, l.name.charCodeAt(k));
    setU16(b, 0x7e, i);
    b[0x80] = i === core ? 1 : 0;
    // the slab's height is the top of this one
    b[0x81] = i === 0 ? 1 : 0;
    setF64(b, 0x98, round(l.top - middle));
    setF64(b, 0xa0, round(l.foot - middle));
    lookOfLayer(b, l.record.data);
    setU32(b, 0x122, textures[i]);
  });
  return body;
}

const textureOf = (n: FormNode, type: number): number => {
  const dict = auxOf(n, "ttwr");
  return Math.max(0, (dict && readTextureParts(dict.data, type).find((p) => p.part === WHOLE)?.texture) ?? 0);
};

/** Where a slab was: its frame, and the looks and places of what it held that Vectorworks' slab has another of. */
interface Place {
  readonly frame: readonly number[];
  readonly look: string;
  readonly hole?: string;
  readonly texts?: readonly string[];
}
const isHex = (v: unknown, bytes: number): v is string => typeof v === "string" && v.length === 2 * bytes && /^[0-9a-f]*$/.test(v);
function readPlace(text: string): Place | null {
  try {
    const v = JSON.parse(text) as Partial<Place> | null;
    const good = v && Array.isArray(v.frame) && v.frame.length === 12 && lies(v.frame) && isHex(v.look, 0x18) && (v.hole === undefined || isHex(v.hole, 0x18));
    return good && (v.texts === undefined || (Array.isArray(v.texts) && v.texts.every((t) => isHex(t, TEXT_PLACED - BOX)))) ? (v as Place) : null;
  } catch {
    return null;
  }
}
const patched = (d: Uint8Array, at: number, bytes: Uint8Array): Uint8Array => {
  const out = d.slice();
  out.set(bytes, at);
  return out;
};

/** Makes Rodeo's slab `n` one of Vectorworks' own, `elevation` that of the layer it is on; false when it can't be. */
function complete(n: FormNode, own: Format, slab: Format, data: Format, year: number, elevation: number): boolean {
  const params = n.aux.find((a) => typeOf(a.data) === RECORD && recordFormat(a.data) === own.index)!;
  const values = readValues(params.data, own.def);
  if (!values) return false;
  const said = (field: string): string => String(values.find((v) => v.name === field)?.value ?? "");
  const s = plainSlab(n, said("Layers"));
  // its record is as toYear lays out one Rodeo made, and any texture is its layers'
  if (!s || n.data.length !== textsAt(year) + TEXTS || textureOf(n, PLUGIN)) return false;
  const bodies = s.layers.map((l) => prism(s.ring, s.cuts, l.foot, l.top));
  if (bodies.some((b) => !flatBodyRecord(b))) return false;

  const rect = rectAround(s.ring);
  const top = s.layers[0].top;
  const box = [rect[2], rect[1], top, rect[0], rect[3], s.layers[s.layers.length - 1].foot];
  const look = s.outline.data.subarray(HEAD, HEAD + 0x18);
  const place: Place = {
    frame: s.frame,
    look: hexOf(n.data.subarray(HEAD, HEAD + 0x18)),
    ...(s.holes.length ? { hole: hexOf(s.holes[0].data.subarray(HEAD, HEAD + 0x18)) } : {}),
    ...(s.texts.length ? { texts: s.texts.map((t) => hexOf(t.data.subarray(BOX, TEXT_PLACED))) } : {}),
  };

  // its own record: its mark is the first of the texts at its end
  const mark = said("Mark").trim();
  const texts = textsAt(year);
  const letters = new Uint8Array(2 * mark.length);
  for (let i = 0; i < mark.length; i++) setU16(letters, 2 * i, mark.charCodeAt(i));
  const d = sized(joined([n.data.subarray(0, texts + 4), letters, n.data.subarray(texts + 4)]));
  setU32(d, texts, letters.length);
  d[0x1f] = 0x41;
  d.set(look, HEAD);
  setRect(d, rect);
  put(d, BOX_3D, box);
  put(d, PLAN, [rect[1], rect[0], rect[3], rect[2]]);
  put(d, PLUGIN_MATRIX, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  setU16(d, NUMBER, SLAB_NUMBER);
  d[HOLDS] = BOTH;

  const textures = s.layers.map((l) => textureOf(l.record, MESH));
  const ofLayers = textures.map((texture, i) => ({ part: FIRST_LAYER + i, texture, flag: i === 0 && !texture ? UNPLACED : PLACED, mapping: 0 }));
  const parts = (kinds: readonly number[], texture: number): { part: number; texture: number; flag: number; mapping: number }[] => kinds.map((part) => ({ part, texture, flag: PLACED, mapping: 0 }));
  const solids = s.layers.map((l, i) => {
    const had = auxOf(l.record, "ttwr");
    const looks = withParts(had?.data, MESH, [...(textures[i] ? parts([WHOLE, TOP], textures[i]) : parts([WHOLE, TOP, FOOT, EDGE], TEXTURE_BY_CLASS)), ...ofLayers]);
    return componentSolid(l.record.data, bodies[i], rect, i, looks, year);
  });
  // Rodeo tints a slab once: the plans under the top one are left without a fill
  const plans = s.layers.map((_, i) => {
    const plan = polyline(s.outline.data, s.ring, s.cuts.map((c) => polyline(s.outline.data, c)));
    if (i > 0) setI32(plan.data, 0x64, 0);
    return plan;
  });
  const path = node(groupRecord(look, null), [constant(PATH)], [polyline(s.outline.data, s.ring, s.cuts.map((c) => polyline(s.outline.data, c)))]);
  path.data.set(n.data.subarray(CLASS, CLASS + 6), CLASS);
  path.data[0x1f] = 0x41;
  const texted = s.texts.map((t) => ({ ...t, data: transformRecord(t.data, TEXT, affineOf(s.frame)) ?? t.data }));

  const standsOn = STANDS_ON.slice();
  setF64(standsOn, standsOn.length - 12, round(top - elevation));
  const heights = [box[1], box[4], box[0], box[3], box[2], box[5]];
  const kept = n.aux.filter((a) => a !== params && !["ldom", "ccDT", "SCDT", "ttwr"].includes(tagged(a)));
  const sides = [s.ring, ...s.cuts].flatMap((r) => r.map(() => attached(SIDE, joined([Uint8Array.of(s.layers.length, 0), ...s.layers.map(() => SIDE_LAYER)]))));
  const settings = attached(70, SETTINGS);
  settings.aux = SETTINGS_OF.map(([type, body]) => attached(type, body));
  const layers = recordsForYear([attached(LAYERS, layerList(s, textures)).data], 2027, year)[0];

  const made = node(
    d,
    [
      ...kept,
      constant(materialList(MATERIALS, s.layers.map((l) => l.top - l.foot))),
      attached(LAYERS, layers.subarray(HEAD)),
      constant(standsOn),
      dictionary("ldom", [[2, rect]]),
      dictionary("ccDT", [[2, heights]]),
      constant(SCDT),
      ...(year >= 2026 ? [constant(IFC_HINTS)] : []),
      recordOf(slab, [0, 0, 0, top]),
      withParts(undefined, PLUGIN, [...parts([WHOLE], TEXTURE_BY_CLASS), ...ofLayers]),
      settings,
      ...sides,
    ],
    [path, ...s.layers.flatMap((_, i) => [solids[s.layers.length - 1 - i], plans[s.layers.length - 1 - i]]), ...(texted.length ? [groupOf(s.outline.data, unionOf(texted), [constant(NOTES)], texted)] : [])],
  );
  const own1 = recordOf(data, [...values.map((v) => v.value), JSON.stringify(place), digest(made, slab.index, year)]);
  made.aux = [...kept, own1, ...made.aux.slice(kept.length)];
  nameWithin(made, kept);
  n.data = made.data;
  n.aux = made.aux;
  n.members = made.members;
  // its terminator goes with the lists made here, or their addresses would follow from what it held before
  n.end = null;
  return true;
}

/** Where a plug-in object's ten texts start: later years keep something more before them. */
const textsAt = (year: number): number => (year >= 2026 ? 393 : year >= 2024 ? 396 : 391);

/**
 * What a slab says of itself, in short: its look and mark, its settings, its outline, its texts, and its layers' names, places,
 * looks and textures. Nothing of what Vectorworks draws it with, which it may draw again.
 */
function digest(n: FormNode, format: number, year: number): string {
  const said: (string | number)[] = [];
  const near = (v: number): number => Math.round(v * 1e3) || 0;
  const texts = textsAt(year);
  said.push(hexOf(n.data.subarray(HEAD, HEAD + 0x16)), hexOf(n.data.subarray(texts + 4, texts + 4 + u32(n.data, texts))), ...numbers(n.data, PLUGIN_MATRIX, 12).map(near));
  const params = n.aux.find((a) => typeOf(a.data) === RECORD && recordFormat(a.data) === format);
  if (params) said.push(u32(params.data, 0x5a), u32(params.data, 0x5e), near(f64(params.data, 0x66)));
  const layers = auxOf(n, "69");
  if (layers) {
    // each block as 2023 has it
    const d = recordsForYear([layers.data], year, OLDEST)[0];
    for (let i = 0; i < u16(d, HEAD); i++) {
      const b = d.subarray(HEAD + 2 + BLOCK_2023 * i);
      said.push(hexOf(b.subarray(0, 0x80)), u32(b, 0x90), u32(b, 0x94), near(f64(b, 0x98)), near(f64(b, 0xa0)), hexOf(b.subarray(0xf4, 0x11c)), u32(b, 0x122));
    }
  }
  const textures = auxOf(n, "ttwr");
  if (textures) for (const p of readTextureParts(textures.data, PLUGIN)) if (p.texture > 0) said.push(p.part, p.texture);
  const line = (d: Uint8Array): number[] => Array.from({ length: Math.floor((d.length - 0x90) / 36) }, (_, i) => [near(f64(d, 0x90 + 36 * i)), near(f64(d, 0x98 + 36 * i))]).flat();
  const groups = n.members.filter((m) => typeOf(m.data) === GROUP);
  for (const g of groups) {
    if (auxOf(g, "gtap")) for (const p of g.members) said.push(typeOf(p.data), ...line(p.data), ...p.aux.filter((a) => typeOf(a.data) === POLYLINE).flatMap((a) => ["cut", ...line(a.data)]));
    else for (const t of g.members) said.push(typeOf(t.data), near(f64(t.data, TEXT_ORIGIN)), near(f64(t.data, TEXT_ORIGIN + 8)), hexOf(t.data.subarray(t.data.length - 2 * u16(t.data, TEXT_COUNT))));
  }
  // two of FNV-1a's, from different starts
  return [0x811c9dc5, 0x1000193]
    .map((start) => {
      let h = start;
      for (const ch of said.join(" ")) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
      return h.toString(16).padStart(8, "0");
    })
    .join("");
}

const elevationOf = (layer: FormNode): number => {
  const z = typeOf(layer.data) === LAYER && layer.data[layerKindAt(layer.data)] === DESIGN ? f64(layer.data, layerElevationAt(layer.data)) : 0;
  return Number.isFinite(z) ? z : 0;
};

/** Each plug-in object of the drawing, with the elevation of its layer: 0 in a symbol. */
function eachPlugin(form: Form, f: (n: FormNode, elevation: number) => void): void {
  const visit = (nodes: readonly FormNode[], elevation: number): void => {
    for (const n of nodes) {
      if (typeOf(n.data) === PLUGIN) f(n, elevation);
      visit(n.members, elevation);
    }
  };
  visit(form.document, 0);
  for (const layer of form.layers) visit(layer.members, elevationOf(layer));
}

/** Makes the slabs Rodeo drew slabs of Vectorworks' own, unless the file is one, or is then made one, of a year (`oldest`) before it had them. */
export function settleSlabs(form: Form, names: Names, year: number, oldest: number): void {
  if (oldest < OLDEST) return;
  const own = formatNamed(form, names.names, OWN, true);
  if (!own) return;
  const found: { n: FormNode; elevation: number }[] = [];
  eachPlugin(form, (n, elevation) => void (n.aux.some((a) => typeOf(a.data) === RECORD && recordFormat(a.data) === own.index) && found.push({ n, elevation })));
  if (!found.some(({ n }) => plainSlab(n, ""))) return;
  const slab = slabFormat(form, names, own);
  const data = dataFormat(form, names, own);
  if (!data || slab.def.fields.length !== 4) return;
  for (const { n, elevation } of found) complete(n, own, slab, data, year, elevation);
}

// ---- and back --------------------------------------------------------------------------------------------------

/** What a slab carries that Rodeo makes again on saving, or that Vectorworks works out for itself. */
const MADE = new Set(["vacs", "lsew", "frew", "69", "nbSO", "ldom", "ccDT", "SCDT", "IhPO", "ttwr", "70", "100"]);

/** Makes a slab saved from Rodeo Rodeo's own again; false, and it is left alone, when it has changed since. */
function restore(n: FormNode, own: Format, slab: Format, data: Format, year: number): boolean {
  const ours = n.aux.find((a) => typeOf(a.data) === RECORD && recordFormat(a.data) === data.index);
  const values = ours && readValues(ours.data, data.def);
  if (!ours || !values) return false;
  const [place, kept] = values.slice(-2).map((v) => String(v.value));
  if (digest(n, slab.index, year) !== kept) return false;
  const was = readPlace(place);
  const path = n.members.find((m) => typeOf(m.data) === GROUP && auxOf(m, "gtap"))?.members[0];
  const solids = n.members.filter((m) => typeOf(m.data) === SOLID).reverse();
  const notes = n.members.filter((m) => typeOf(m.data) === GROUP && auxOf(m, "hnHA")).flatMap((g) => g.members);
  if (!was || notes.length !== (was.texts?.length ?? 0) || !path || typeOf(path.data) !== POLYLINE || !solids.length || solids.length !== u16(auxOf(n, "69")?.data ?? new Uint8Array(HEAD + 2), HEAD)) return false;

  const back = inverseOf(affineOf(was.frame));
  const corners = (d: Uint8Array): Pt[] => placed(Array.from({ length: u16(d, 0x8e) }, (_, i) => ({ x: f64(d, 0x98 + 36 * i), y: f64(d, 0x90 + 36 * i) })), back, unroundPoint);
  const ring = turned(corners(path.data));
  const cuts = path.aux.filter((a) => typeOf(a.data) === POLYLINE).map((a) => turned(corners(a.data)));
  const polygon = (r: Ring, look: Uint8Array): FormNode => {
    const d = record(POLYGON, 0x90 + 16 * r.length, path.data, look);
    setRect(d, rectAround(r));
    d[0x8d] = 1;
    setU16(d, 0x8e, r.length);
    r.forEach((p, i) => {
      setF64(d, 0x90 + 16 * i, p.y);
      setF64(d, 0x98 + 16 * i, p.x);
    });
    return node(d);
  };
  const meshes = solids.map((m) => {
    const heights = [f64(m.data, BOX_3D + 40), f64(m.data, BOX_3D + 16)].map((z) => unround(z - was.frame[11])[0]) as [number, number];
    return mesh(m, ring, cuts, heights);
  });
  if (meshes.some((m) => !m)) return false;

  const texts = textsAt(year);
  const d = sized(joined([n.data.subarray(0, texts), new Uint8Array(TEXTS)]));
  d.set(unpack(was.look), HEAD);
  put(d, BOX_3D, NO_BOX_3D);
  put(d, PLAN, NO_PLAN);
  put(d, PLUGIN_MATRIX, was.frame);
  setU16(d, NUMBER, 0);
  d[HOLDS] = 0;
  const others = n.aux.filter((a) => a !== ours && !MADE.has(tagged(a)) && !(typeOf(a.data) === RECORD && recordFormat(a.data) === slab.index));
  const settings = new Map(values.map((v) => [v.name, v.value]));
  const defaults = readValues(own.values.data, own.def)!;
  const made = node(
    d,
    [recordOf(own, own.def.fields.map((f, i) => settings.get(f.name) ?? defaults[i].value)), ...others],
    [polygon(ring, path.data.subarray(HEAD, HEAD + 0x18)), ...cuts.map((c) => polygon(c, was.hole ? unpack(was.hole) : path.data.subarray(HEAD, HEAD + 0x18))), ...notes.map((t, i) => ({ ...t, data: patched(t.data, BOX, unpack(was.texts![i])) })), ...(meshes as FormNode[])],
  );
  nameWithin(made, others);
  n.data = made.data;
  n.aux = made.aux;
  n.members = made.members;
  // its terminator goes with the lists made here, or their addresses would follow from what it held before
  n.end = null;
  return true;
}

/** A layer's solid as the mesh Rodeo draws it as, from its foot to its top. */
function mesh(solid: FormNode, ring: Ring, cuts: readonly Ring[], [foot, top]: readonly [number, number]): FormNode | null {
  const faces: number[][] = [];
  const at = (p: Pt, z: number): number[] => [p.x, p.y, z];
  const all = [ring, ...cuts].flat();
  const starts: number[] = [];
  cuts.reduce((from, c) => (starts.push(from), from + c.length), ring.length);
  const cap = earcut(all.flatMap((p) => [p.x, p.y]), starts);
  const convex = !cuts.length && ring.length <= 10 && ring.every((a, i) => {
    const [b, c] = [ring[(i + 1) % ring.length], ring[(i + 2) % ring.length]];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) >= 0;
  });
  for (const [k, r] of [ring, ...cuts].entries()) {
    const round = k ? [...r].reverse() : r;
    round.forEach((a, i) => {
      const b = round[(i + 1) % round.length];
      faces.push([...at(a, foot), ...at(b, foot), ...at(b, top), ...at(a, top)]);
    });
  }
  if (convex) faces.push([...ring].reverse().flatMap((p) => at(p, foot)), ring.flatMap((p) => at(p, top)));
  else {
    for (let i = 0; i + 2 < cap.length; i += 3) {
      const [a, b, c] = [all[cap[i]], all[cap[i + 1]], all[cap[i + 2]]];
      const left = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0;
      const up = left ? [a, b, c] : [a, c, b];
      faces.push([...up].reverse().flatMap((p) => at(p, foot)), up.flatMap((p) => at(p, top)));
    }
  }
  const starting = new Uint32Array(faces.length + 1);
  faces.forEach((f, i) => (starting[i + 1] = starting[i] + f.length));
  const like = new Uint8Array(meshShell().head);
  like.set(solid.data.subarray(HEAD, HEAD + 0x18), HEAD);
  const made = plainMeshRecords(meshShell(), u32(solid.data, CLASS), like, { xyz: Float64Array.from(faces.flat()), starts: starting }, () => [], 0);
  if (!made) return null;
  const [d, ...rest] = made.recs;
  // its own way of taking looks from its class, too
  d.set(solid.data.subarray(CLASS, CLASS + 6), CLASS);
  const texture = textureOf(solid, SOLID);
  const looks = auxOf(solid, "ttwr");
  const aux = texture && looks ? [withParts(looks.data, SOLID, [{ part: WHOLE, texture, flag: PLACED, mapping: 0 }])] : [];
  return node(d, aux, rest.slice(0, -1).map((r) => node(r)), rest[rest.length - 1]);
}

/** Whether any record but its own defaults is of this format. */
function isUsed(form: Form, f: Format): boolean {
  const look = (nodes: readonly FormNode[]): boolean => nodes.some((n) => (typeOf(n.data) === RECORD && n !== f.values && recordFormat(n.data) === f.index) || look(n.aux) || look(n.members));
  return look(form.document) || look(form.layers);
}

/** Whether a record may be a slab of Rodeo's saved as Vectorworks' own: a quick look, before the drawing is read for them. */
export const isSavedSlab = (d: Uint8Array): boolean => d[0x19] === PLUGIN && d.length >= PLUGIN_MATRIX + 0x80 && u16(d, NUMBER) === SLAB_NUMBER && maker(d) !== "vectorworks";

/** The records of a drawing with the slabs saved from Rodeo as Rodeo's own again; null when it has none. */
export function restoreSlabs(header: Uint8Array, records: readonly Uint8Array[]): Uint8Array[] | null {
  if (!records.some(isSavedSlab)) return null;
  const year = fileYear(header);
  if (year === null || year < OLDEST) return null;
  // a drawing without Rodeo's data record has none of its slabs
  const table = records.find((d) => d[0x19] === 55);
  if (!table || ![...readNameTable(new Rec(table)).values()].includes(DATA)) return null;
  const form = readForm(records);
  if (!form) return null;
  const names = readNameTable(new Rec(table));
  const [own, slab, data] = [formatNamed(form, names, OWN, true), formatNamed(form, names, SLAB, true), formatNamed(form, names, DATA, false)];
  if (!own || !slab || !data) return null;
  let some = false;
  eachPlugin(form, (n) => {
    if (u16(n.data, NUMBER) === SLAB_NUMBER) some = restore(n, own, slab, data, year) || some;
  });
  if (!some) return null;
  for (const f of [slab, data]) if (maker(f.node.data) !== "vectorworks" && !isUsed(form, f)) f.list.members = f.list.members.filter((m) => m !== f.node);
  return writeForm(form);
}

/** What is wrong with the drawing's slabs. */
export function slabFaults(form: Form, names: ReadonlyMap<number, string>): string[] {
  const out = new Set<string>();
  const format = formatNamed(form, names, SLAB, true);
  if (!format) return [];
  eachPlugin(form, (n) => {
    const params = n.aux.find((a) => typeOf(a.data) === RECORD && recordFormat(a.data) === format.index);
    const layers = auxOf(n, "69");
    if (!params || !layers) return;
    const count = u16(layers.data, HEAD);
    if (n.data.length < 0x160 || u16(n.data, NUMBER) !== SLAB_NUMBER) out.add("a slab without the number of its plug-in");
    if (numbers(n.data, PLUGIN_MATRIX, 12).some((v, i) => v !== (i % 4 === 0 && i < 9 ? 1 : 0))) out.add("a slab in a frame of its own");
    const sides = n.aux.filter((a) => typeOf(a.data) === SIDE);
    if (sides.some((side) => u16(side.data, HEAD) !== count || side.data.length !== HEAD + 2 + SIDE_LAYER.length * count)) out.add("a slab's side without a setting for each layer");
    if (!sides.length && n.members.some((m) => auxOf(m, "gtap"))) out.add("a slab without sides");
    if (!auxOf(n, "lsew") && !auxOf(n, "frew")) out.add("a slab without its materials");
  });
  return [...out];
}
