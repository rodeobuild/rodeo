// Built-in record templates for the object kinds a file may have no sample of, so that
// a blank drawing can add them. Each is a record of the size Vectorworks writes, with
// neutral attributes (solid black 0.254 mm pen, no fill) and zero geometry: addObjects
// writes the geometry as it does for a template copied from a file, and a group's boxes
// are refitted when its objects change. Layouts follow FORMAT.md sections 2 and 4.

import { NO_WASM } from "@rodeo.build/format";
import { writeAttrs } from "./attrs.ts";
import { concat, crc32, setF64, setI32, setU16, setU32, setU32be, setU64 } from "./bytes.ts";
import { newPreview } from "./resources.ts";
import type { Attributes, ImageTextureSpec, Pt, TextureData } from "./types.ts";
import { wasm } from "./wasm.ts";

// recordFormatTemplate and pluginTemplate: the plug-in format and plug-in object a Vectorworks
// plug-in Rodeo runs places, in drawings that have none of either to copy (FORMAT.md §4, 86; §7.3).

const TERMINATOR = 0;
const LINE = 2;
const RECT = 3;
const POLYGON = 5;
const ARC = 6;
const TEXT = 10;
const GROUP = 11;
const ROUNDED_RECT = 13;
const IMAGE = 14;
const POLYLINE = 21;

/** A subtree captured as bytes plus parent links (index into `recs`, -1 = root). */
export interface Template {
  recs: Uint8Array[];
  parent: number[];
}

/** A record of the given type and length, with a placeholder GUID that instantiate replaces. */
function record(type: number, length: number): Uint8Array {
  const d = new Uint8Array(length);
  setU64(d, 0, BigInt(length));
  d[0x19] = type;
  d[0x1f] = 0x40;
  d[0x38] = 1;
  return d;
}

/** Attributes an object draws with when it has none of its own: a solid black pen, no fill. */
function plainAttributes(d: Uint8Array): Uint8Array {
  writeAttrs(d, {
    lineStyle: 2,
    lineWeight: 10,
    fillFore: 257,
    fillBack: 256,
    penFore: 257,
    penBack: 256,
    fillOpacity: 100,
    penOpacity: 100,
    fillPattern: 0,
  });
  return d;
}

/** A single shape, with its geometry written by addObjects. */
function shape(type: number, length: number): Template {
  return { recs: [plainAttributes(record(type, length))], parent: [-1] };
}

/**
 * One line of text. encodeText refreshes the count fields only when the template has more
 * than one character, so the template holds two placeholder spaces and every count starts at 2;
 * +0x100 is the number of laid-out lines, 1 (the text's size and font sit after that many).
 */
function text(): Template {
  const d = plainAttributes(record(TEXT, 316 + 2 * 10));
  setF64(d, 0xc0, 1); // baseline runs left to right: cos 1, sin 0 at +0xb8
  d[0xe8] = 1; // top aligned
  d[0xe9] = 1; // left justified
  for (const off of [0xea, 0xf6, 0x102, 0x104]) setU16(d, off, 2);
  setU16(d, 0x100, 1);
  d.set([0x20, 0, 0x20, 0], d.length - 4);
  return { recs: [d], parent: [-1] };
}

/** An empty group: its shell and the terminator that closes its objects. */
function group(): Template {
  const g = plainAttributes(record(GROUP, 0xcc));
  // the plan box and the 3D box an empty group has: inverted, so the first object fits them
  [-Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE].forEach((v, i) => setF64(g, 0x68 + 8 * i, v));
  [-1, -1, -1, 1, 1, 1].forEach((s, i) => setF64(g, 0x9c + 8 * i, s * Number.MAX_VALUE));
  return { recs: [g, record(TERMINATOR, 0x58)], parent: [-1, 0] };
}

const SYMBOL_INSTANCE = 15;
const SYMBOL_DEFINITION = 16;
const SYMBOL_LIBRARY = 54;

/** An empty resource library, for a drawing with no symbols: it goes among the root's document data. */
export function symbolLibraryTemplate(): Template {
  const out = wasm.call(1340, []);
  return out === NO_WASM ? symbolLibraryTemplateTs() : (out as Template);
}

/** The TypeScript body of symbolLibraryTemplate: the fallback (no module, or a hand-off). */
export function symbolLibraryTemplateTs(): Template {
  const lib = record(SYMBOL_LIBRARY, 0x9c);
  setU64(lib, 0x10, 1n);
  [-Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE].forEach((v, i) => setF64(lib, 0x68 + 8 * i, v));
  return { recs: [lib, record(TERMINATOR, 0x58)], parent: [-1, 0] };
}

/**
 * A symbol definition with nothing in it. Vectorworks' hold seven aux records whose use isn't known
 * (FORMAT.md §12), so this holds none, and Vectorworks has not opened one yet.
 */
export function symbolDefinitionTemplate(): Template {
  const out = wasm.call(1405, []);
  return out === NO_WASM ? symbolDefinitionTemplateTs() : (out as Template);
}

/** The TypeScript body of symbolDefinitionTemplate: the fallback (no module, or a hand-off). */
export function symbolDefinitionTemplateTs(): Template {
  const def = plainAttributes(record(SYMBOL_DEFINITION, 436));
  return { recs: [def, record(TERMINATOR, 0x58)], parent: [-1, 0] };
}

/** A symbol instance, placed by writePlacement and named by its definition's index at +0x8e. */
function symbolInstance(): Template {
  return { recs: [plainAttributes(record(SYMBOL_INSTANCE, 280))], parent: [-1] };
}

/**
 * A worksheet placed on a layer (type 56): 192 bytes, as all 20 in the public demos are. placeWorksheet
 * writes its bounds, the worksheet's name index, its frame and its scale; the rest is what those 20
 * share: the attribute bytes below at +0x50 (no fill mapping, both opacities 100) and 0x11 at +0x2f.
 * Whether Vectorworks opens one made here is not confirmed.
 */
export function worksheetImageTemplate(): Template {
  const out = wasm.call(1342, []);
  return out === NO_WASM ? worksheetImageTemplateTs() : (out as Template);
}

/** The TypeScript body of worksheetImageTemplate: the fallback (no module, or a hand-off). */
export function worksheetImageTemplateTs(): Template {
  const d = record(WORKSHEET_IMAGE, 192);
  d[0x2f] = 0x11;
  d.set([0, 0, 1, 1, 0, 1, 1, 1, 0, 1, 100, 100], 0x50);
  return { recs: [d], parent: [-1] };
}

/** Where a picture's stream starts: its header and QuickTime description come before it (FORMAT.md §4, 14). */
const PICTURE_HEAD = 0x190;

/**
 * A picture with no stream yet, which encodeImage fills in with its bounds, top-left corner, size,
 * pixel size, codec and bytes. The rest is what the samples' 32-bit pictures share: the identity
 * rotation at +0x8c and a 32-bit QuickTime description (one frame, 72 dpi, no colour table). Where
 * they differ it takes the commonest value, or the one that goes with its attributes. Whether
 * Vectorworks opens a picture from it is not confirmed.
 */
function picture(): Template {
  const d = plainAttributes(record(IMAGE, PICTURE_HEAD));
  // no pen, so the picture shows as its image alone: most of the samples' pictures have none
  writeAttrs(d, { lineStyle: 0, lineWeight: 0 });
  // flags: 0x40 at +0x1f as on almost every record (FORMAT.md §2); 0x11 at +0x2f, the commonest
  // value, since no sample picture has 0 there
  d[0x2f] = 0x11;
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => setF64(d, 0x8c + 8 * i, v));
  // 1 in every picture at +0xfc; at +0x106, 1 in the 2025 and 2026 files and 0 in older ones, so 1
  // for this version; at +0x123, 1 on the pictures with no pen and 0 on most of those with one
  d[0xfc] = 1;
  d[0x106] = 1;
  d[0x123] = 1;
  // 0x56 bytes of QuickTime description (u32 at +0x13a), 32-bit with no colour table; 72 dpi in 16.16
  // is the commonest resolution, and the vendor is "appl" stored back to front
  setU32(d, 0x130, 32);
  setU32(d, 0x13a, 0x56);
  d.set([1, 0, 1, 0], 0x14a);
  d.set([0x6c, 0x70, 0x70, 0x61], 0x14e);
  setU32(d, 0x156, 0x200);
  setU32(d, 0x15e, 72 << 16);
  setU32(d, 0x162, 72 << 16);
  setU16(d, 0x16a, 1);
  setU16(d, 0x18c, 32);
  setU16(d, 0x18e, 0xffff);
  return { recs: [d], parent: [-1] };
}

const WORKSHEET_IMAGE = 56;
const RECORD_FORMAT = 47;
const RECORD = 48;
const PLUGIN = 86;

/**
 * A record format with its default record under it and no fields: encodePluginFormat and
 * encodeRecord fill them in. +0x10 marks the default record as the format's aux list; the default
 * record's u16 at +0x54 is non-zero so that encodeRecord lists its per-field bytes, as the plug-in
 * formats' defaults in the demos do.
 */
export function recordFormatTemplate(): Template {
  const out = wasm.call(1343, []);
  return out === NO_WASM ? recordFormatTemplateTs() : (out as Template);
}

/** The TypeScript body of recordFormatTemplate: the fallback (no module, or a hand-off). */
export function recordFormatTemplateTs(): Template {
  const f = record(RECORD_FORMAT, 0x60);
  setU64(f, 0x10, 1n);
  const r = record(RECORD, 0x56);
  setU16(r, 0x54, 1);
  return { recs: [f, r], parent: [-1, 0] };
}

/**
 * A plug-in object at the origin, unturned, with nothing in it: the 360-byte record the demos'
 * plug-ins have, its plan box and 3D box empty (as an empty group's), its own box at +0xcc empty
 * too, the identity matrix at +0xf0 (rows, then the translation), and the terminator that closes
 * its list. Its parameters are an aux record addPluginObject attaches. The bytes after the matrix
 * are those of the Road Case objects saved by Vectorworks 2018 (meaning unknown).
 */
export function pluginTemplate(): Template {
  const out = wasm.call(1406, []);
  return out === NO_WASM ? pluginTemplateTs() : (out as Template);
}

/** The TypeScript body of pluginTemplate: the fallback (no module, or a hand-off). */
export function pluginTemplateTs(): Template {
  const d = plainAttributes(record(PLUGIN, 0x168));
  [-Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE].forEach((v, i) => {
    setF64(d, 0x68 + 8 * i, v);
    setF64(d, 0xcc + 8 * i, v);
  });
  [-1, -1, -1, 1, 1, 1].forEach((s, i) => setF64(d, 0x9c + 8 * i, s * Number.MAX_VALUE));
  d.fill(0xff, 0xec, 0xf0);
  [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0].forEach((v, i) => setF64(d, 0xf0 + 8 * i, v));
  d[0x154] = 0x40;
  setU16(d, 0x160, 1);
  setU16(d, 0x162, 1);
  return { recs: [d, record(TERMINATOR, 0x58)], parent: [-1, 0] };
}

// poly3dHead and meshShell: the 3D polygon and mesh new 3D geometry is written from, in drawings
// that have neither (a flattened Make2D drawing, a blank one). Layouts as FORMAT.md §4 types 25,
// 40 and 41.

const POLY3D = 25;
const MESH = 40;
const MESH_FACE = 41;

/**
 * Header bits every mesh, mesh face and mesh terminator in the demos has, and most 3D polygons:
 * +0x2f's 0x11. No record in the samples has +0x2f zero; 3D ones have 0x11 there.
 */
function solidRecord(type: number, length: number): Uint8Array {
  const d = record(type, length);
  d[0x2f] = 0x11;
  return d;
}

/** A 3D polygon's record up to its points (+0xd2), closed: Convert to 3D Polygons writes the rest. */
export function poly3dHead(): Uint8Array {
  const d = plainAttributes(solidRecord(POLY3D, 0xd2));
  d[0x8d] = 1;
  return d;
}

/**
 * A mesh's record up to its vertices (+0xd4), a face's up to its corners (+0xce) and the
 * terminator that ends the faces, as the demos' meshes have them: a solid fill (each face draws
 * filled in 3D), 0x41 at +0x1f, the u32 at +0xcc all 1s (every mesh), and a terminator with no
 * flags at +0x1f. meshRecords writes the vertices, the faces' corners and both boxes.
 */
export function meshShell(): { head: Uint8Array; face: Uint8Array; term: Uint8Array } {
  const head = plainAttributes(solidRecord(MESH, 0xd4));
  writeAttrs(head, { fillPattern: 1 });
  head[0x1f] = 0x41;
  head.fill(0xff, 0xcc, 0xd0);
  const face = plainAttributes(solidRecord(MESH_FACE, 0xce));
  writeAttrs(face, { fillPattern: 1 });
  face[0x8d] = 1;
  const term = solidRecord(TERMINATOR, 0x58);
  term[0x1f] = 0;
  return { head, face, term };
}

const EXTRUDE = 24;
const AUX_RECORD = 76;
/** u64 at +0x08 of a record with a sibling after it (FORMAT.md §2) */
const NEXT_MARKER = 0x05792ca4n;
/** a texture dictionary's body from +0x50: every extrude in the four demo drawings carries this "SCDT" one */
const EXTRUDE_SCDT = fromHex(
  "54444d4405005343445401001300000001000c00000000000000000001000100000000000000000000",
);
/** and a "ttwr" one: the commonest of theirs, its one texture part at −1, the class's texture (TEXTURE_BY_CLASS) */
const EXTRUDE_TTWR = fromHex(
  "54444d4405007474777208000b01000001003600000002004000000003004a00000004005400000005005b0000000600" +
  "6500000007009b0000000800010100000000000000000800010000000300000008000100000000000000080001000000" +
  "ffffffff0100010000004d08000100000007000000060006000000000000000000000000000000000000000000000000" +
  "00f03f000000000000f03f0000000000000000000000000000000006000c000000000000000000f03f00000000000000" +
  "0000000000000000000000000000000000000000000000f03f0000000000000000000000000000000000000000000000" +
  "00000000000000f03f000000000000000000000000000000000000000000000000080001000000000000000000000000" +
  "00",
);

function fromHex(h: string): Uint8Array {
  return Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
}

/**
 * An extrude's records as the demos' extrudes saved without a body have them (FORMAT.md §3D): its
 * 324-byte header with 0x6000 at +0x98 and the bytes after its frame that most of them share, its
 * two texture dictionaries (SCDT, then ttwr) and the terminator that ends its list. extrudeObjects
 * puts the profile before the terminator and writes the class, attributes, frame and boxes;
 * multiple extrudes, sweeps and solids are made from it as from one of the drawing's.
 */
export function extrudeShell(): Template {
  const head = plainAttributes(solidRecord(EXTRUDE, 0x144));
  // it has aux records: instantiate gives the list its own address
  setU64(head, 0x10, 1n);
  head[0x99] = 0x60;
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => setF64(head, 0xcc + 8 * i, v));
  head.set(fromHex("000000000000000000000000666666666666094044000000"), 0x12c);
  const dict = (body: Uint8Array, last: boolean): Uint8Array => {
    const a = record(AUX_RECORD, 0x50 + body.length);
    a[0x2f] = 0x12;
    if (!last) setU64(a, 0x08, NEXT_MARKER);
    a.set(body, 0x50);
    return a;
  };
  const term = solidRecord(TERMINATOR, 0x58);
  term[0x1f] = 0;
  return { recs: [head, dict(EXTRUDE_SCDT, false), dict(EXTRUDE_TTWR, true), term], parent: [-1, 0, 0, 0] };
}

const VIEWPORT = 122;

/** Where a viewport's fields sit in the layout Rodeo writes a new one in (FORMAT.md §7). */
const VIEWPORT_ROTATION = 0x8c;
const VIEWPORT_VIEW = 0x238;
const VIEWPORT_SCALE = 0x2cc;
const VIEWPORT_LIST = 0x338;

/** A group a viewport holds, saying what it is for by an aux record with a reversed four-letter tag. */
function taggedGroup(tags: readonly string[]): Template {
  const g = group();
  // it has aux records: instantiate gives the list its own address
  setU64(g.recs[0], 0x10, 1n);
  const aux = tags.map((tag, i) => {
    const a = record(AUX_RECORD, 84);
    a.set([...tag].map((c) => c.charCodeAt(0)), 0x50);
    if (i < tags.length - 1) setU64(a, 0x08, NEXT_MARKER);
    return a;
  });
  return { recs: [g.recs[0], ...aux, g.recs[1]], parent: [-1, ...aux.map(() => 0), 0] };
}

/**
 * An empty crop object for a viewport that has none (Vectorworks writes one only once a crop is set):
 * the group viewportShell gives a new viewport, tagged `porc`.
 */
export function viewportCropShell(): Template {
  const crop = taggedGroup(["porc"]);
  setU64(crop.recs[0], 0x08, NEXT_MARKER);
  return crop;
}

/**
 * A plan viewport: an unturned plan with an empty list of layers and classes, its annotations and
 * crop empty. For a drawing with no plan viewport to copy; createViewport writes the rest. It reads
 * as FORMAT.md §7 sets it out, and Vectorworks 2026 opens it (its Viewer, 2026-12-30).
 */
export function viewportShell(): Template {
  const head = plainAttributes(record(VIEWPORT, VIEWPORT_LIST + 6));
  setU64(head, 0x10, 1n);
  for (const at of [VIEWPORT_ROTATION, VIEWPORT_VIEW]) [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => setF64(head, at + 8 * i, v));
  setF64(head, VIEWPORT_SCALE, 1);
  const annotations = taggedGroup(["onna", "mnna"]);
  const crop = taggedGroup(["porc"]);
  for (const g of [annotations, crop]) setU64(g.recs[0], 0x08, NEXT_MARKER);
  const shift = (t: Template, by: number): number[] => t.parent.map((p) => (p < 0 ? 0 : p + by));
  return {
    recs: [head, ...annotations.recs, ...crop.recs, record(TERMINATOR, 0x58)],
    parent: [-1, ...shift(annotations, 1), ...shift(crop, 1 + annotations.recs.length), 0],
  };
}

/** Fresh templates for the built-in types, keyed by record type. */
const WALL = 68;
const BODY = 114;
const BODY_DIRECTORY = 0x5a;
const BODY_BASE = 0x60;
const BODY_SLOTS = 16;
const BODY_POINTS = 0;
const BODY_LINES = 14;

/**
 * A body of straight edges, section 0 its points and section 14 its edges, two points each (FORMAT.md
 * §4, 114). It has no Parasolid section: its faces are rebuilt from its edges, as for any body.
 */
export function edgesBody(edges: readonly (readonly [readonly [number, number, number], readonly [number, number, number]])[]): Uint8Array {
  const first = BODY_DIRECTORY + 6 * BODY_SLOTS;
  const pointBytes = 48 * edges.length;
  const length = first + pointBytes + 6 * edges.length;
  const d = record(BODY, length);
  setU16(d, BODY_DIRECTORY, 2);
  setU32(d, BODY_DIRECTORY + 2, length - BODY_BASE);
  const slot = (i: number, id: number, at: number): void => {
    setU16(d, BODY_DIRECTORY + 6 * i, id);
    setU32(d, BODY_DIRECTORY + 6 * i + 2, at);
  };
  slot(1, BODY_POINTS, first - BODY_BASE);
  slot(2, BODY_LINES, first + pointBytes - BODY_BASE);
  for (let i = 3; i < BODY_SLOTS; i++) slot(i, 0xffff, 0);
  edges.forEach(([a, b], i) => {
    [...a, ...b].forEach((v, k) => setF64(d, first + 48 * i + 8 * k, v));
    const entry = first + pointBytes + 6 * i;
    setU16(d, entry, 2);
    setU32(d, entry + 2, 2 * i);
  });
  return d;
}

/** A wall's line in the shell wallShell makes, stretched onto the one a new wall runs along. */
export const WALL_SHELL_LENGTH = 1000;

/**
 * A plain wall for a drawing with none to copy: along x from the origin, WALL_SHELL_LENGTH long,
 * centred on that line, from 0 up to `height`. Holds no aux records or components, its 3D a box of
 * edges in a group, as a wall's group caches its bodies (FORMAT.md §7, Walls in 3D). `plan` is its
 * plan drawing, encoded by the caller.
 */
export function wallShell(thickness: number, height: number, plan: Uint8Array): Template {
  const half = thickness / 2;
  const corners = [
    [0, -half],
    [WALL_SHELL_LENGTH, -half],
    [WALL_SHELL_LENGTH, half],
    [0, half],
  ] as const;
  const at = (i: number, z: number): readonly [number, number, number] => [corners[i % 4][0], corners[i % 4][1], z];
  const edges = [0, 1, 2, 3].flatMap((i) => [[at(i, 0), at(i + 1, 0)], [at(i, height), at(i + 1, height)], [at(i, 0), at(i, height)]] as const);
  return plainWall({ x: 0, y: 0 }, { x: WALL_SHELL_LENGTH, y: 0 }, thickness, 0, height, [plan], edges);
}

/**
 * A plain wall where it stands: its control line from `start` to `end`, `thickness` across it, from
 * `bottom` to `top` (z in the model, its layer's elevation in them), with no aux records or
 * components. `plans` is its plan drawing, encoded by the caller, and `edges` its 3D, a body cached
 * in a group as Vectorworks caches a wall's (FORMAT.md §7, Walls in 3D); `box`, x0 y0 z0 x1 y1 z1,
 * is that group's 3D box, else it is left empty.
 */
export function plainWall(
  start: Pt,
  end: Pt,
  thickness: number,
  bottom: number,
  top: number,
  plans: readonly Uint8Array[],
  edges: readonly (readonly [readonly [number, number, number], readonly [number, number, number]])[],
  box?: readonly [number, number, number, number, number, number],
): Template {
  const w = plainAttributes(record(WALL, 0x100));
  [start.y, start.x, end.y, end.x].forEach((v, i) => setF64(w, 0x9e + 8 * i, v));
  setF64(w, 0xbf, thickness);
  [0xc7, 0xd7, 0xe7].forEach((at) => setF64(w, at, top));
  [0xcf, 0xdf, 0xef].forEach((at) => setF64(w, at, bottom));
  const body = edgesBody(edges);
  const [bodies, groupEnd] = group().recs;
  if (box) [box[3], box[4], box[5], box[0], box[1], box[2]].forEach((v, i) => setF64(bodies, 0x9c + 8 * i, v));
  // all objects, so none reads as an aux record
  for (const object of [...plans, bodies, body]) setU64(object, 0x08, NEXT_MARKER);
  const g = 1 + plans.length;
  return { recs: [w, ...plans, bodies, body, groupEnd, record(TERMINATOR, 0x58)], parent: [-1, ...plans.map(() => 0), 0, g, g, 0] };
}

/**
 * A plain wall made of layers: as plainWall, but with a group for each layer in place of the one,
 * each holding that layer's solid as a body of `edges` and shaded with `attrs` (a group's look is
 * what its bodies are drawn in). The wall's joins, cuts and openings treat each as they treat the one.
 */
export function layeredWall(
  start: Pt,
  end: Pt,
  thickness: number,
  bottom: number,
  top: number,
  plans: readonly Uint8Array[],
  solids: readonly { readonly edges: readonly (readonly [readonly [number, number, number], readonly [number, number, number]])[]; readonly attrs: Partial<Attributes> }[],
): Template {
  const w = plainAttributes(record(WALL, 0x100));
  [start.y, start.x, end.y, end.x].forEach((v, i) => setF64(w, 0x9e + 8 * i, v));
  setF64(w, 0xbf, thickness);
  [0xc7, 0xd7, 0xe7].forEach((at) => setF64(w, at, top));
  [0xcf, 0xdf, 0xef].forEach((at) => setF64(w, at, bottom));
  const recs: Uint8Array[] = [w, ...plans];
  const parent: number[] = [-1, ...plans.map(() => 0)];
  for (const plan of plans) setU64(plan, 0x08, NEXT_MARKER);
  for (const solid of solids) {
    const [holder, holderEnd] = group().recs;
    writeAttrs(holder, solid.attrs);
    const points = solid.edges.flat();
    // a fold, not a spread: Math.min(...points) throws past about 100,000 points
    const lo = [0, 1, 2].map((k) => points.reduce((m, p) => Math.min(m, p[k]), Infinity));
    const hi = [0, 1, 2].map((k) => points.reduce((m, p) => Math.max(m, p[k]), -Infinity));
    if (points.length) [...hi, ...lo].forEach((v, i) => setF64(holder, 0x9c + 8 * i, v));
    const body = edgesBody(solid.edges);
    setU64(holder, 0x08, NEXT_MARKER);
    setU64(body, 0x08, NEXT_MARKER);
    const at = recs.length;
    recs.push(holder, body, holderEnd);
    parent.push(0, at, at);
  }
  recs.push(record(TERMINATOR, 0x58));
  parent.push(0);
  return { recs, parent };
}

// imageTexture and shaderFormatList: a RenderWorks texture showing one image, made as Vectorworks
// makes one from an image, and the list its shaders' record formats sit in, for drawings that have
// none (FORMAT.md §4 type 97, §7.3). The records are those the 16 image textures of the four
// JohnMosbyHwy demos each have, in the same order: the texture, its two previews, the Image Color
// shader's settings, the image's holder (93) with the image under it, and the preview and shadow
// options. Every byte is one those 16 share, or one that only says what the image is; the record
// formats' field names are kept only where every drawing names a field alike (they carry other
// languages' names, or stale bytes, in the rest), and stale bytes after each name are left out.

const TEXTURE = 97;
const IMAGE_HOLDER = 93;
/** a shader's settings format: each field's type (1 an i32, 2 a boolean, 7 a dimension), with its name where every drawing has one */
const SHADERS: readonly { name: string; fields: readonly (readonly [number, string?])[] }[] = [
  { name: "NNAMaxon Image Color", fields: [[1, "Family"], [1, "Prototype"], [1, "Version"], [1], [1], [1], [1], [1], [2]] },
  { name: "NNAPreview Object Options", fields: [[1, "Family"], [1, "Prototype"], [1, "Version"], [1], [7]] },
  { name: "NNAShadow Options", fields: [[1, "Family"], [1, "Prototype"], [1, "Version"], [2], [2]] },
  // a plain colour (census 1.40: the colour's three channels as integers, the brightness a number)
  { name: "NNAMaxon Plain Color", fields: [[1, "Family"], [1, "Prototype"], [1, "Version"], [1], [1], [1], [3]] },
  // an image mask (transparency family 3, prototype 19), as the JohnMosbyHwy demos' 20 masked textures have it
  { name: "NNAMaxon Image Mask Transparency", fields: [[1, "Family"], [1, "Prototype"], [1, "Version"], [1], [1], [1], [2], [1, "Opacity"]] },
];
/** the image mask's place in SHADERS */
const MASK_SHADER = 4;
/** the image texture's shaders (SHADERS' first three), and the colour texture's (its Plain Color, then the two options) */
const IMAGE_SHADERS = [0, 1, 2];
const COLOR_SHADERS = [3, 1, 2];
const FIELD_SIZE = 136;
const FIELD_BYTES: Record<number, number> = { 1: 4, 2: 2, 3: 10, 7: 10 };
/** the values each shader's settings start with, as the format's defaults (field by field) */
const SHADER_DEFAULTS: readonly (readonly number[])[] = [
  [1, 41, 1, 4, 1, 255, 255, 255, 1],
  [8, 2, 1, 1, 25.4],
  [8, 1, 1, 1, 1],
  [1, 40, 1, 255, 255, 255, 1],
  // every one of the demos' masks: family, prototype, version, 4, 0, 0, the flag set, opacity 100
  [3, 19, 1, 4, 0, 0, 1, 100],
];

/** A record with the header bits the demos' texture records have: 0x40 (0x41 for a record format or record) at +0x1f, 0x12 at +0x2f. */
function textureRecord(type: number, length: number): Uint8Array {
  const d = record(type, length);
  if (type === RECORD_FORMAT || type === RECORD) d[0x1f] = 0x41;
  d[0x2f] = 0x12;
  return d;
}

/** Shader `i`'s settings with `values`, field by field, its format's name index left for importTexture to write. */
function shaderRecord(i: number, values: readonly number[]): Uint8Array {
  const { fields } = SHADERS[i];
  let at = 0x56;
  const offsets = fields.map(([type]) => (at += FIELD_BYTES[type]) - FIELD_BYTES[type]);
  const d = textureRecord(RECORD, at);
  fields.forEach(([type], k) => {
    if (type === 1) setI32(d, offsets[k], values[k]);
    else if (type === 2) setU16(d, offsets[k], values[k] ? 1 : 0);
    else setF64(d, offsets[k], values[k]);
  });
  return d;
}

/** Shader `i`'s record format, its defaults under it. */
function shaderFormat(i: number): TextureData["formats"][number] {
  const { name, fields } = SHADERS[i];
  const f = textureRecord(RECORD_FORMAT, 0x60 + FIELD_SIZE * fields.length);
  // its defaults are its aux list
  setU64(f, 0x10, 1n);
  setU16(f, 0x50, fields.length);
  let off = 0;
  fields.forEach(([type, label], k) => {
    const at = 0x60 + FIELD_SIZE * k;
    setU16(f, at, type);
    setU16(f, at + 2, off);
    // dimensions in millimetres
    if (type === 7) setU16(f, at + 6, 5);
    [...(label ?? "")].forEach((c, j) => setU16(f, at + 8 + 2 * j, c.charCodeAt(0)));
    off += FIELD_BYTES[type];
  });
  return { name, list: "76 TMFH", records: [{ data: f, parent: -1 }, { data: shaderRecord(i, SHADER_DEFAULTS[i]), parent: 0 }] };
}

/**
 * The texture `spec` describes, as importTexture takes one. Its Image Color shader shows the
 * image tinted by nothing (the colour is what Vectorworks shows for it in a plain view), its
 * preview options size the preview's object at twice the image, and it casts shadows. With a
 * mask, an Image Mask transparency shader comes first and cuts the image out, its own image under
 * a holder laid out as the colour image's, as the demos' masked textures have it.
 */
export function imageTexture(spec: ImageTextureSpec): TextureData {
  const { image, mime, width, height, size, color, previews, mask } = spec;
  // as Vectorworks works them out from millimetres
  const inches = size * (1 / 25.4);
  const tex = textureRecord(TEXTURE, 0x62);
  tex[0x2f] = 0x11;
  setU64(tex, 0x10, 1n);
  setF64(tex, 0x5a, inches);
  // what an image's holder keeps besides its size in inches (as in each of the 16)
  const holderOf = (w: number, h: number): Uint8Array => {
    const holder = textureRecord(IMAGE_HOLDER, 0x8a);
    setU64(holder, 0x10, 1n);
    setF64(holder, 0x60, h / 2);
    setF64(holder, 0x70, h / 2);
    setF64(holder, 0x78, w - 1);
    setF64(holder, 0x80, inches);
    holder[0x88] = holder[0x89] = 1;
    return holder;
  };
  const preview = (png: Uint8Array, side: number, role: number): Uint8Array => newPreview(png, side, side, "image/png", role);
  // a shader with a holder under it has a non-zero pointer at +0x10, as the demos' do
  const shader = shaderRecord(0, [1, 41, 1, 4, 1, ...color.map((c) => Math.max(0, Math.min(255, Math.round(c)))), 1]);
  setU64(shader, 0x10, 1n);
  const records: { data: Uint8Array; parent: number; format?: string }[] = [
    { data: tex, parent: -1 },
    { data: preview(previews.large, 256, 2), parent: 0 },
    { data: preview(previews.small, 64, 1), parent: 0 },
  ];
  if (mask) {
    const cut = shaderRecord(MASK_SHADER, SHADER_DEFAULTS[MASK_SHADER]);
    setU64(cut, 0x10, 1n);
    const at = records.length;
    records.push({ data: cut, parent: 0, format: SHADERS[MASK_SHADER].name }, { data: holderOf(mask.width, mask.height), parent: at }, { data: newPreview(mask.image, mask.width, mask.height, mask.mime), parent: at + 1 });
  }
  const at = records.length;
  records.push(
    { data: shader, parent: 0, format: SHADERS[0].name },
    { data: holderOf(width, height), parent: at },
    { data: newPreview(image, width, height, mime), parent: at + 1 },
    { data: shaderRecord(1, [8, 2, 1, 1, 2 * inches * 25.4]), parent: 0, format: SHADERS[1].name },
    { data: shaderRecord(2, SHADER_DEFAULTS[2]), parent: 0, format: SHADERS[2].name },
  );
  // each record but the last of its list has a sibling after it
  records.forEach((r, i) => {
    if (i > 0 && records.slice(i + 1).some((x) => x.parent === r.parent)) setU64(r.data, 0x08, NEXT_MARKER);
  });
  return { records, formats: (mask ? [MASK_SHADER, ...IMAGE_SHADERS] : IMAGE_SHADERS).map((i) => shaderFormat(i)) };
}

/**
 * A texture whose one shader is a plain colour, as imageTexture makes an image one but without the
 * image and its holder. Its Plain Color settings are written from the census layout (the caller
 * may swap in the drawing's own format and defaults when it has that format). `color` is 0–255.
 */
export function colorTexture(spec: { size: number; color: readonly number[]; previews: { large: Uint8Array; small: Uint8Array } }): TextureData {
  const { size, color, previews } = spec;
  const inches = size * (1 / 25.4);
  const tex = textureRecord(TEXTURE, 0x62);
  tex[0x2f] = 0x11;
  setU64(tex, 0x10, 1n);
  setF64(tex, 0x5a, inches);
  const preview = (png: Uint8Array, side: number, role: number): Uint8Array => newPreview(png, side, side, "image/png", role);
  const channels = color.map((c) => Math.max(0, Math.min(255, Math.round(c))));
  const records: { data: Uint8Array; parent: number; format?: string }[] = [
    { data: tex, parent: -1 },
    { data: preview(previews.large, 256, 2), parent: 0 },
    { data: preview(previews.small, 64, 1), parent: 0 },
    { data: shaderRecord(3, [1, 40, 1, ...channels, 1]), parent: 0, format: SHADERS[3].name },
    { data: shaderRecord(1, [8, 2, 1, 1, 2 * inches * 25.4]), parent: 0, format: SHADERS[1].name },
    { data: shaderRecord(2, SHADER_DEFAULTS[2]), parent: 0, format: SHADERS[2].name },
  ];
  records.forEach((r, i) => {
    if (i > 0 && records.slice(i + 1).some((x) => x.parent === r.parent)) setU64(r.data, 0x08, NEXT_MARKER);
  });
  return { records, formats: COLOR_SHADERS.map((i) => shaderFormat(i)) };
}

/** The list shader record formats sit in (a type-76 list tagged TMFH), empty, for the top of a class list. */
export function shaderFormatList(): Uint8Array {
  const d = textureRecord(AUX_RECORD, 0x54);
  setU64(d, 0x10, 1n);
  d.set([0x54, 0x4d, 0x46, 0x48], 0x50);
  return d;
}

const HATCH = 66;
const LINE_TYPE = 96;

/** A white PNG, width by height pixels. Its image data is stored, not compressed, so it needs no zlib. */
export function whitePng(width: number, height: number): Uint8Array {
  // a size past 64 MB of rows would allocate and fill gigabytes (it is only ever called with the previews' 256 and 64)
  if ((1 + 3 * width) * height > 2 ** 26) throw new Error("a white PNG takes at most 64 MB of rows");
  const row = 1 + 3 * width;
  const raw = new Uint8Array(row * height).fill(255);
  for (let y = 0; y < height; y++) raw[y * row] = 0; // filter type 0 on each row
  const blocks = Math.ceil(raw.length / 0xffff);
  const z = new Uint8Array(2 + raw.length + 5 * blocks + 4);
  z.set([0x78, 0x01], 0);
  let o = 2;
  for (let b = 0; b < blocks; b++) {
    const start = b * 0xffff;
    const len = Math.min(0xffff, raw.length - start);
    const nlen = ~len & 0xffff;
    z.set([b === blocks - 1 ? 1 : 0, len & 0xff, len >> 8, nlen & 0xff, nlen >> 8], o);
    z.set(raw.subarray(start, start + len), o + 5);
    o += 5 + len;
  }
  let a = 1;
  let s = 0;
  for (const v of raw) {
    a = (a + v) % 65521;
    s = (s + a) % 65521;
  }
  setU32be(z, o, s * 65536 + a);
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    setU32be(out, 0, data.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    setU32be(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  setU32be(head, 0, width);
  setU32be(head, 4, height);
  head[8] = 8; // 8 bits a channel
  head[9] = 2; // red, green, blue
  return concat([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", head), chunk("IDAT", z), chunk("IEND", new Uint8Array(0))]);
}

/** A resource record with blank previews of the given sizes as its children (the demos' resources have two each). */
function resourceWithPreviews(type: number, length: number, sizes: readonly (readonly [number, number])[]): Template {
  const recs = [record(type, length)];
  const parent = [-1];
  for (const [width, height] of sizes) {
    recs.push(newPreview(whitePng(width, height), width, height, "image/png"));
    parent.push(0);
  }
  return { recs, parent };
}

/**
 * A hatch with no lines yet, for a drawing that has none to copy: a 0x58-byte record (FORMAT.md §4,
 * 66) with lines in paper sizes and a white ground. writeHatch gives it its lines. A gradient and a
 * text style start from its header too, as they do from a hatch.
 */
export function hatchTemplate(): Template {
  const t = resourceWithPreviews(HATCH, 0x58, [[256, 256], [64, 64]]);
  t.recs[0][0x51] = 1;
  setU16(t.recs[0], 0x54, 256);
  return t;
}

/**
 * A line type (96) with one dash and gap of a quarter inch, for a drawing with none to copy (the
 * layout in FORMAT.md §4.2): 354 bytes, the dash count at +0x61 and the slots from +0x62, which
 * writeLineType sets. +0x58 is -1 as every demo's is; +0x60 is 1 with the 168 bytes from +0xba
 * left 0, as four of the seven sample line types have them (the other three, +0x60 0, repeat the
 * first dash at +0xba, which a later edit of the dashes would leave stale).
 */
export function lineTypeTemplate(): Template {
  const t = resourceWithPreviews(LINE_TYPE, 0x162, [[256, 256], [64, 64]]);
  const d = t.recs[0];
  setF64(d, 0x58, -1);
  d[0x60] = 1;
  d[0x61] = 2;
  for (let i = 0; i < 11; i++) setF64(d, 0x62 + 8 * i, 0.25);
  return t;
}

/**
 * A light object (81, FORMAT.md §7) for a drawing with none to copy: 396 bytes, a point light at the
 * origin, on, warm white (1, 0.98, 0.96) at 100 %, 1000 lumens and 3000 K, a spot's cone of 85° and
 * 45° (the demos' wide one), and both directions straight down; addObjects writes its place, kind and
 * direction. Its plan box is empty at the origin and goes with it as a move would take it. The bytes
 * not named in §7 stay 0, and Vectorworks has not opened a light made from it yet.
 */
export function lightTemplate(): Template {
  const d = plainAttributes(record(81, 396));
  d[0x2f] = 0x11;
  d[0xa4] = 1;
  [1, 0.98, 0.96].forEach((v, i) => setF64(d, 0xa6 + 8 * i, v));
  setF64(d, 0xbe, 1);
  setF64(d, 0xcc, 1000);
  setF64(d, 0xd4, 3000);
  setU16(d, 0xe2, 1);
  setF64(d, 0xe4 + 16, -1);
  setF64(d, 0xfe + 16, -1);
  setF64(d, 0x116, (85 * Math.PI) / 180);
  setF64(d, 0x11e, (45 * Math.PI) / 180);
  return { recs: [d], parent: [-1] };
}

/**
 * A fill mapping (121, FORMAT.md §7) for a drawing with none to copy: 136 bytes, 0x12 at +0x2f as the
 * samples' have it, and 1 in the u16 at +0x86 (linear), as every public sample's gradient mapping
 * has; setFillMapping writes its three points and shape. The u16s at +0x80 and +0x84, 1 in the
 * samples' image and tile mappings and 0 in their gradient ones, stay 0.
 */
export function fillMappingTemplate(): Template {
  const d = record(121, 136);
  d[0x2f] = 0x12;
  setU16(d, 0x86, 1);
  return { recs: [d], parent: [-1] };
}

export function builtinTemplates(): Map<number, Template> {
  return new Map<number, Template>([
    [81, lightTemplate()],
    [LINE, shape(LINE, 0x8c)],
    [RECT, shape(RECT, 0xbc)],
    [ROUNDED_RECT, shape(ROUNDED_RECT, 0xcc)],
    [POLYGON, shape(POLYGON, 0x90)],
    [POLYLINE, shape(POLYLINE, 0x90)],
    [ARC, shape(ARC, 0xd2)],
    [TEXT, text()],
    [IMAGE, picture()],
    [GROUP, group()],
    [SYMBOL_INSTANCE, symbolInstance()],
  ]);
}
