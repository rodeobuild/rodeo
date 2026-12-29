// Checks ./structure.ts: synthetic beams, columns, a curtain wall, a stair and a railing built here
// in the Archicad 25, 27, 28 and 29 layouts with made-up values, then (with PLN_SAMPLES set to a folder
// of .pln/.pla files) every beam, column, curtain wall, stair and railing in each file: decoded/total
// per class, story and layer against the file's own EDB::Floor stories and VBAttr::Layer attributes
// (read by ./attributes.ts, per database), material, surface and profile indices against theirs,
// every child linking back to its parent, and numbers finite and in sane ranges. Counts only;
// nothing from the files is printed.
//   npx tsx packages/archicad/src/structure.check.ts
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/structure.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ATTRIBUTE_CLASSES, readAttributes, type ArchicadDatabaseAttributes } from "./attributes.ts";
import { objectsInFile, type ArchicadObject } from "./objects.ts";
import { internals, placeAttachedNodes, readStructure, STRUCTURE_CLASSES, withFlightSteps, withRailingNodePoints, withWalkSteps, type Railing, type Stair, type Structure } from "./structure.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, e = 1e-9): boolean => Math.abs(a - b) <= e;
const { CLASS, LINK, SLAB_EDGE_HOST, WALL_HOST, HOST_LINK, SEGMENT_START } = internals;

// ---- building payloads ---------------------------------------------------------------------------

class Out {
  readonly bytes: number[] = [];
  get length(): number {
    return this.bytes.length;
  }
  u8(...v: number[]): this {
    for (const x of v) this.bytes.push(x & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v, v >> 8);
  }
  u32(v: number): this {
    return this.u8(v, v >> 8, v >> 16, v >>> 24);
  }
  f64(...v: number[]): this {
    for (const x of v) {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, x, true);
      this.u8(...b);
    }
    return this;
  }
  guid(h: string): this {
    for (let i = 0; i < 32; i += 2) this.u8(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  str(s: string): this {
    this.u16(1).u32(s.length);
    for (const c of s) this.u16(c.charCodeAt(0));
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.bytes.push(0);
    return this;
  }
  at(o: number, f: (w: Out) => void): this {
    const w = new Out();
    f(w);
    for (let i = 0; i < w.length; i++) this.bytes[o + i] = w.bytes[i];
    return this;
  }
}

type Version = 25 | 27 | 28 | 29;
type L = [tag: number, type: string, targets: string[]];

let made = 0;
/** A made-up GUID. */
const g = (): string => (++made).toString(16).padStart(8, "0") + "5eed".repeat(6);

/** A payload: class GUID, object header, first section (class chain, the class GUID, versions, body), links. */
function payload(cls: string, version: Version | null, body: (o: Out) => void, links: L[] = []): Uint8Array {
  const o = new Out().guid(cls).u8(2, 0, 0).u32(1).zeros(4).u32(7).zeros(4).u32(0);
  const start = o.length;
  if (version !== null) {
    if (version === 25) o.u8(1, 0, 1, 0, 7, 0, 4, 0, 0x82, 0, 3, 0, 0, 1);
    else o.u8(1, 0, 1, 0, 9, 0, version === 29 ? 0x83 : 0x82, 0, 3, 0, 0, 1);
    // 28 is told from 27 by its class versions: the fifth from last is 3
    if (version === 28) o.guid(cls).u16(7).u16(3).u16(10).u16(3).u16(2).u16(3).u16(2).u16(1);
    else o.guid(cls).u16(2).u16(1).u16(1);
  }
  body(o);
  o.at(35, (w) => w.u32(o.length - start));
  const l = new Out().u16(1);
  for (const [tag, type, targets] of links) {
    l.u8(tag).guid(type);
    if (tag === 1 || tag === 2) l.u32(targets.length);
    for (const t of targets) l.guid(t);
  }
  l.u8(0);
  o.u32(l.length).u8(...l.bytes);
  return new Uint8Array(o.bytes);
}

/** An element's data: [29: 16 bytes, u32 m, m bytes; 28: u32 m, m bytes], [a block: u32 n, n bytes], [29: u32], the header, `post`. */
function element(o: Out, v: Version, block: Out | null, strings: string[], layer: number, story: number, post: Out, lead?: Out): void {
  if (v === 29) o.zeros(16).u32(4).zeros(4);
  if (v === 28) o.u32(98).zeros(98);
  if (block) o.u32(block.length).u8(...block.bytes);
  if (v === 29) o.u32(0);
  o.u8(0x0e, 1, 0).u32(layer).u16(story & 0xffff).u16(0);
  if (v === 25) o.u32(0).u16(1).u32(0);
  o.u16(1).u32(3).u32(5);
  // `lead` stands in for every string but the ID (M2V House's TRAVE - 002 keeps two GUIDs there)
  if (lead) o.u8(...lead.bytes).str(strings[strings.length - 1]);
  else for (const s of strings) o.str(s);
  o.u8(...post.bytes);
}

/** A railing part's data: the element header, five bytes, an empty string, its ID, five bytes, then its numbers. */
const railingPart = (v: Version, id: string, ...numbers: number[]) => (o: Out): void => element(o, v, null, [], 7, 0, new Out().zeros(5).str("").str(id).zeros(5).f64(...numbers).zeros(8));

const objects = new Map<string, ArchicadObject[]>();
function add(cls: string, guid: string, data: Uint8Array): void {
  let list = objects.get(cls);
  if (!list) objects.set(cls, (list = []));
  list.push({ guid, data });
}

// ---- beams in all four layouts --------------------------------------------------------------------

/**
 * A segment's own data: its building material at +0x22, a surface with its flag at +0x36 and +0x3d, one that is 0, and at +0x4a
 * the faces' (a beam's, then four faces' and their flags).
 */
function segmentData(material: number, faces: number, overridden: boolean, four?: { surfaces: number[]; flags: number[] }): Out {
  const o = new Out().u32(77).zeros(0x16).u16(3).zeros(6).u16(1).u32(material).zeros(0x0e);
  o.u16(1).u32(8).u8(0).u16(1).u32(8).u8(0).u16(1).u32(0).u16(1).u32(faces).u8(overridden ? 1 : 0);
  if (!four) return o.zeros(8);
  o.u32(28);
  for (const s of four.surfaces) o.u16(1).u32(s);
  return o.u8(...four.flags).zeros(8);
}
/** The surfaces a beam's four faces store, which of them override, and the one the segment is read with. */
const FACES = {
  25: { surfaces: [9, 9, 9, 9], flags: [1, 1, 1, 1], surface: 9 },
  27: { surfaces: [21, 9, 22, 23], flags: [0, 1, 1, 0], surface: 9 },
  28: { surfaces: [9, 9, 9, 9], flags: [0, 0, 0, 0], surface: null },
  29: { surfaces: [9, 9, 9, 9], flags: [0, 0, 1, 0], surface: null },
};

const FLOOR = g();
const pt = (x: number, y: number, z: number): Out => new Out().f64(x, y, z);

function beam(v: Version, withCache: boolean, lead?: Out, as26 = false): { guid: string; segment: string } {
  const guid = g();
  const segment = g();
  const shape = g();
  // the block: the anchor (here 1, the section hanging under the line), then the 3D cache, whose middle line is over it all
  // the same, as Archicad has it; 26 has 25's elements with 28's block
  const block = new Out().zeros(v === 25 && !as26 ? 97 : 1).u32(1).u8(0, 0, 0xca, 0, 0, 0x82, 0, 1, 0, 2, 0, 0);
  if (withCache) block.u8(1, 1, 0, 1, 0, 1, 0, 0, 0, 1, 0).u8(...pt(1, 2, 0.5).bytes, ...pt(4, 6, 0.5).bytes, ...pt(1, 2, 0.7).bytes, ...pt(4, 6, 0.7).bytes).f64(0, 5);
  else block.u8(0).zeros(40);
  const post = new Out().u8(0).f64(0, 0.5, 1, 2, 4, 6, 0).u32(0).zeros(0x5f - 0x3d).u8(v > 27 ? 1 : 0, 0).f64(0.125).zeros(16);
  add(
    CLASS.beam,
    guid,
    payload(CLASS.beam, v, (o) => element(o, v, block, ["", "", `B-${v}`], 3, 2, post, lead), [
      [0x12, LINK.floor, [FLOOR]],
      [0x11, LINK.beamSegment, [segment]],
    ]),
  );
  const seg = segmentData(4, 9, false, FACES[v]);
  add(
    CLASS.beamSegment,
    segment,
    payload(CLASS.beamSegment, v, (o) => (v === 29 ? o.zeros(16).u32(4).zeros(4) : v === 28 ? o.u32(98).zeros(98) : o).u8(...seg.bytes), [
      [0x12, LINK.beamSegment, [guid]],
      [0x11, LINK.shape, [shape]],
    ]),
  );
  add(CLASS.rectShape, shape, payload(CLASS.rectShape, v === 28 ? 27 : v, (o) => (v === 29 ? o.zeros(12) : o).u32(9).u16(1).f64(0.2, 0.4).u8(1, 0x24, 0x6d, 0x6d).f64(-0.1, 0, 0.1, 0.4).zeros(8), [[0x12, LINK.shape, [segment]]]));
  return { guid, segment };
}

const beams = ([25, 27, 28, 29] as const).map((v) => beam(v, v !== 25));
beam(27, true);
// the list as M2V House's beam has it: 01 00, a count of 2, then two GUIDs each after 06 00
const guidList = new Out().u8(1, 0).u32(2).u8(1, 0).u32(2).u16(6).zeros(16).u8(1, 0, 0, 0).u16(6).zeros(16).u32(2);
const listed = beam(25, false, guidList);
const beam26 = beam(25, true, undefined, true);

// ---- a column with a circular section and a linked top -----------------------------------------------

const COLUMN = g();
const TOP_FLOOR = g();
const INDIRECTION = g();
{
  const segment = g();
  const capital = g();
  const shape = g();
  const block = new Out().zeros(1).u32(4).zeros(12).u8(1, 1, 0, 1, 0, 1, 0, 0, 0, 1, 0).u8(...pt(3, 3, 0.25).bytes, ...pt(3, 3, 3.25).bytes, ...pt(3.1, 2.9, 0.25).bytes, ...pt(3.1, 2.9, 3.25).bytes).f64(0, 3);
  const post = new Out()
    .u32(1)
    .f64(-0.1, 2.75, 0.25, 0, 3, 3)
    .zeros(0x4d - 0x34)
    .u8(1, 0)
    .f64(Math.PI / 2, 0.3)
    .zeros(200 - 0x5f);
  add(
    CLASS.column,
    COLUMN,
    payload(CLASS.column, 27, (o) => element(o, 27, block, ["", "", "C-1"], 4, 0, post), [
      [0x12, LINK.floor, [FLOOR]],
      [0x12, LINK.columnTop, [INDIRECTION]],
      [0x11, LINK.columnSegment, [segment]],
      [0x11, LINK.columnSegment, [capital]],
    ]),
  );
  add(CLASS.floorIndirection, INDIRECTION, payload(CLASS.floorIndirection, null, (o) => o.zeros(8), [[0x12, LINK.indirectionFloor, [TOP_FLOOR]]]));
  // a segment whose surface is only the one it would override with, then one that does
  for (const [guid, overridden] of [[segment, false], [capital, true]] as const) {
    const seg = segmentData(6, 11, overridden);
    add(CLASS.columnSegment, guid, payload(CLASS.columnSegment, 27, (o) => o.u8(...seg.bytes), [[0x12, LINK.columnSegment, [COLUMN]], [0x11, LINK.shape, [shape]]]));
  }
  add(CLASS.circleShape, shape, payload(CLASS.circleShape, 27, (o) => o.u32(9).u16(1).f64(0.35, 0.35).zeros(8), [[0x12, LINK.shape, [segment]]]));
}

// ---- a curtain wall: one segment, two mullions, two transoms, one panel ------------------------------

const CW = g();
const frames = [g(), g(), g(), g()];
const PANEL = g();
const CW_SEGMENT = g();
const CW_NAMED = g();
{
  add(
    CLASS.curtainWall,
    CW,
    payload(CLASS.curtainWall, 27, (o) => element(o, 27, null, ["CW-1"], 5, 1, new Out().zeros(16)), [
      [0x12, LINK.floor, [FLOOR]],
      [0x01, LINK.cwSegments, [CW_SEGMENT, CW_NAMED]],
      [0x01, LINK.cwFrames, frames],
      [0x01, LINK.cwPanels, [PANEL]],
    ]),
  );
  add(
    CLASS.cwSegment,
    CW_SEGMENT,
    payload(CLASS.cwSegment, 27, (o) => element(o, 27, null, [], 5, -42, new Out().zeros(14).f64(0, 0, 0, 4, 0, 0).zeros(8)), [[0x12, LINK.cwSegments, [CW]]]),
  );
  // a segment with an ID of its own, which stands before its line
  add(
    CLASS.cwSegment,
    CW_NAMED,
    payload(CLASS.cwSegment, 27, (o) => element(o, 27, null, [], 5, -42, new Out().u8(0).str("CWS-1").zeros(7).f64(4, 0, 0, 4, 3, 0).zeros(8)), [[0x12, LINK.cwSegments, [CW]]]),
  );
  // the frames' tail: section (halves of the width, depth behind and in front), a f64, u32, u32 kind, 6 bytes, the box, 01
  const boxes: [number[], number][] = [
    [[0, 0, 0, 0, 0, 3], 0],
    [[2, 0, 2, 0, 0, 3], 0],
    [[-0.025, -0.1, 2.025, 0, -0.025, 0.025], 3],
    [[0, 0, 2, 0, 3, 3], 0],
  ];
  boxes.forEach(([b, kind], i) =>
    add(
      CLASS.cwFrame,
      frames[i],
      payload(CLASS.cwFrame, 27, (o) => o.zeros(24).f64(0.025, 0.025, 0.1, 0, 12.5).u32(0).u32(kind).zeros(6).f64(b[0], b[1], b[2], b[3], b[4], b[5]).u8(1), [[0x12, LINK.frameTemplate, [CW]]]),
    ),
  );
  add(
    CLASS.cwPanel,
    PANEL,
    payload(CLASS.cwPanel, 27, (o) => {
      o.zeros(4);
      for (const x of [...frames, CW_SEGMENT]) o.u16(6).guid(x);
      o.zeros(4);
    }),
  );
}

// ---- curtain walls whose frames are all bodies: the front on either side, and a line turned in plan --------

const sided: { cw: string; frame: string; turn: number; flipped: boolean }[] = [];
for (const [turn, flipped] of [[0, false], [0, true], [0.5, false], [0.5, true]] as const) {
  const cw = g();
  const seg = g();
  const frame = g();
  sided.push({ cw, frame, turn, flipped });
  // after the ID: a u32, an f64 and whether the front is to the right of the reference line
  add(CLASS.curtainWall, cw, payload(CLASS.curtainWall, 27, (o) => element(o, 27, null, ["CW-2"], 5, 1, new Out().u32(0).f64(0.2).u8(flipped ? 1 : 0).zeros(8)), [
    [0x01, LINK.cwSegments, [seg]],
    [0x01, LINK.cwFrames, [frame]],
  ]));
  const u = { x: Math.cos(turn), y: Math.sin(turn) };
  const start = { x: 5, y: 7 };
  add(CLASS.cwSegment, seg, payload(CLASS.cwSegment, 27, (o) => element(o, 27, null, [], 5, -42, new Out().zeros(14).f64(start.x, start.y, 0, start.x + 4 * u.x, start.y + 4 * u.y, 0).zeros(8)), [[0x12, LINK.cwSegments, [cw]]]));
  // a level frame 2 m long from the start, 0.05 across its face, 0.285 behind the line and 0.115 in front of it
  const side = flipped ? -1 : 1;
  const corners = [0, 2].flatMap((t) => [-0.285, 0.115].map((q) => ({ x: start.x + t * u.x - q * side * u.y, y: start.y + t * u.y + q * side * u.x })));
  const [x, y] = [corners.map((c) => c.x), corners.map((c) => c.y)];
  add(CLASS.cwFrame, frame, payload(CLASS.cwFrame, 27, (o) => o.zeros(24).f64(0.025, 0.025, 0.285, 0.115, 12.5).u32(0).u32(3).zeros(6).f64(Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y), 0.975, 1.025).u8(1)));
}

// ---- a curtain wall with a rail that slopes: 0.14 m up over 0.945 m, 0.05 wide and 0.19 deep ----------------

const SLOPED = g();
const slopedFrames = [g(), g(), g(), g()];
{
  const seg = g();
  add(CLASS.curtainWall, SLOPED, payload(CLASS.curtainWall, 27, (o) => element(o, 27, null, ["CW-3"], 5, 1, new Out().u32(0).f64(0.2).u8(0).zeros(8)), [
    [0x01, LINK.cwSegments, [seg]],
    [0x01, LINK.cwFrames, slopedFrames],
  ]));
  add(CLASS.cwSegment, seg, payload(CLASS.cwSegment, 27, (o) => element(o, 27, null, [], 5, -42, new Out().zeros(14).f64(0, 0, 0, 4, 0, 0).zeros(8)), [[0x12, LINK.cwSegments, [SLOPED]]]));
  // x0, x1, z0, z1 of a rail that rises to the right, two mullions from the ground to its ends, and a short level one
  const rise = Math.atan2(0.14, 0.945);
  const [ex, ez] = [0.025 * Math.sin(rise), 0.025 * Math.cos(rise)];
  const boxes = [[1 - ex, 1.945 + ex, 2 - ez, 2.14 + ez], [0.975, 1.025, 0, 2], [1.92, 1.97, 0, 2.14], [1, 1.945, -0.025, 0.025]];
  boxes.forEach(([x0, x1, z0, z1], i) => add(CLASS.cwFrame, slopedFrames[i], payload(CLASS.cwFrame, 27, (o) => o.zeros(24).f64(0.025, 0.025, 0.16, 0.03, 12.5).u32(0).u32(3).zeros(6).f64(x0, -0.16, x1, 0.03, z0, z1).u8(1))));
}

// ---- a curtain wall as Archicad 21 writes it (no class GUID repeated; the first section's length at byte 35; the
// chain ends 06 00 04 00 03 00 00; the wall's header at 52, its ID at 75; a segment's reference line at 90 and 114;
// a frame's tail as in 25: section, a f64, the kind word, the box, 01; a panel lists its frames as 06 00 + GUID) ----

/** An Archicad 21 curtain wall object: the class GUID, the object header, the flags at 39 and k tags 01 00 (a wall 2; a segment, frame and panel 3), 06 00 04 00 03 00 00, the body, then the links. */
function object21(cls: string, flags: number, k: number, body: (o: Out) => void, links: L[]): Uint8Array {
  const o = new Out().guid(cls).u8(2, 0, 0).u32(1).zeros(4).u32(7).zeros(4).u32(0);
  o.u8(flags, 0);
  for (let i = 0; i < k; i++) o.u8(1, 0);
  o.u8(6, 0, 4, 0, 3, 0, 0);
  body(o);
  const first = o.length;
  o.at(35, (w) => w.u32(first - 39));
  const l = new Out().u16(1);
  for (const [tag, type, targets] of links) {
    l.u8(tag).guid(type);
    if (tag === 1 || tag === 2) l.u32(targets.length);
    for (const t of targets) l.guid(t);
  }
  l.u8(0);
  o.u32(l.length).u8(...l.bytes);
  return new Uint8Array(o.bytes);
}

const CW21 = g();
const SEG21 = g();
const FRAMES21 = [g(), g(), g(), g()];
const PANEL21 = g();
{
  // the wall: layer 53, story 0, the ID "CW-007" (01 00, u32 count, UTF-16 at 75)
  add(
    CLASS.curtainWall,
    CW21,
    object21(CLASS.curtainWall, 7, 2, (o) => o.u8(7).u16(53).u16(0).zeros(8).u8(1, 0).u32(0).u32(0x12b4).str("CW-007"), [
      [0x12, LINK.floor, [FLOOR]],
      [0x01, LINK.cwSegments, [SEG21]],
      [0x01, LINK.cwFrames, FRAMES21],
      [0x01, LINK.cwPanels, [PANEL21]],
    ]),
  );
  // the reference line (6, 9) to (21, 9): x and y at 90 and 98, the end at 114 and 122, no z
  add(
    CLASS.cwSegment,
    SEG21,
    object21(CLASS.cwSegment, 3, 3, (o) => {
      while (o.length < 130) o.u8(0);
      o.at(90, (w) => w.f64(6, 9)).at(114, (w) => w.f64(21, 9));
    }, []),
  );
  // a sill, a head and two mullions: the box of each is its body (the sill's y from 8.935 to 9.035 about the line y = 9)
  const tails: number[][] = [
    [6, 8.935, 7.5, 9.035, 0, 0.05],
    [6, 8.935, 7.5, 9.035, 3, 3.05],
    [5.95, 8.935, 6, 9.035, 0, 3],
    [7.475, 8.935, 7.525, 9.035, 0, 3],
  ];
  tails.forEach((b, i) =>
    add(
      CLASS.cwFrame,
      FRAMES21[i],
      object21(CLASS.cwFrame, 4, 3, (o) => o.f64(0.025, 0.025, 0.035, 0.065, 12.5).zeros(4).u32(1).zeros(6).f64(...b).u8(1), []),
    ),
  );
  // the panel's frames and segment, as 06 00 + GUID
  add(CLASS.cwPanel, PANEL21, object21(CLASS.cwPanel, 4, 3, (o) => { for (const x of [...FRAMES21, SEG21]) o.u16(6).guid(x); }, []));
}

// ---- a stair: three step lines, a placement -------------------------------------------------------------

const STAIR = g();
const treads = [g(), g()];
{
  const scheme = g();
  const c = Math.cos(0.5);
  const s = Math.sin(0.5);
  add(
    CLASS.stair,
    STAIR,
    payload(CLASS.stair, 27, (o) => element(o, 27, null, ["S-1"], 6, 0, new Out().zeros(40).f64(10, 20, 0, c, -s, 0, s, c, 0, 0, 0, 1).zeros(8)), [
      [0x12, LINK.floor, [FLOOR]],
      [0x01, "4f505257f29fb34bbbd8e819208d5716", treads],
      [0x11, LINK.stairScheme, [scheme]],
    ]),
  );
  for (const t of treads) add(CLASS.tread, t, payload(CLASS.tread, 27, (o) => o.zeros(8), [[0x12, "4f505257f29fb34bbbd8e819208d5716", [STAIR]]]));
  add(
    CLASS.stairScheme,
    scheme,
    payload(CLASS.stairScheme, null, (o) => {
      o.zeros(6);
      // the middle line is stored the other way round
      for (const l of [
        [0, 0, 0, 1],
        [0.3, 1, 0.3, 0],
        [0.6, 0, 0.6, 1],
      ])
        o.u8(3, 0, 0x3d, 0).f64(l[0], l[1], l[2], l[3]);
    }),
  );
}

// ---- a stair whose scheme stores its step lines as box + ends and its tread polygons ----------
const STAIR2 = g();
{
  const scheme = g();
  add(
    CLASS.stair,
    STAIR2,
    payload(CLASS.stair, 27, (o) => element(o, 27, null, ["S-2"], 6, 0, new Out().zeros(40).f64(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1).zeros(8)), [
      [0x12, LINK.floor, [FLOOR]],
      [0x11, LINK.stairScheme, [scheme]],
    ]),
  );
  add(
    CLASS.stairScheme,
    scheme,
    payload(CLASS.stairScheme, null, (o) => {
      o.zeros(6);
      // two lines falling from left to right: each record is the line's box, then its two ends
      for (const [x1, y1, x2, y2] of [
        [0, 1, 1, 0.8],
        [0, 1.3, 1, 1.1],
      ])
        o.u8(3, 0, 0x3d, 0).f64(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)).u32(2).zeros(24).f64(x1, y1, x2, y2).zeros(8);
      // the tread from the first line to the second: box, count (closed), 24 bytes, points
      const pts = [0, 1, 1, 0.8, 1, 1.1, 0, 1.3, 0, 1];
      o.u8(0, 1, 0x1f, 0).f64(0, 0.8, 1, 1.3).u32(5).zeros(24).f64(...pts).zeros(8);
    }),
  );
}

// ---- a stair's parts: their sizes wherever their IDs end, its settings copies, a part turned off, a straight stringer ----

const STAIR3 = { guid: g(), treads: [g(), g()], risers: [g(), g()], copies: [g(), g()], stringer: g(), stepped: g() };
{
  const { guid, treads: [low, high], risers, copies, stringer, stepped } = STAIR3;
  const [path, start, end] = [g(), g(), g()];
  const PARTS = "4f505257f29fb34bbbd8e819208d5716";
  /** A stair part's data: the element header, its ID, 0 and two u32s, the word that is 1 when it is turned off, then `post`. */
  const part = (v: Version, id: string, off: boolean, post: Out) => (o: Out): void => element(o, v, null, [id], 6, 0, new Out().u8(0).u32(4).u32(5).u32(off ? 1 : 0).u8(...post.bytes).zeros(40));
  add(
    CLASS.stair,
    guid,
    payload(CLASS.stair, 28, (o) => element(o, 28, null, ["S-3"], 6, 0, new Out().zeros(40).f64(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1).zeros(8)), [
      [0x12, LINK.floor, [FLOOR]],
      [0x01, PARTS, [low, high, ...risers]],
      [0x11, "8dd2ed316fa43a4cae73aa5f3ef32ea3", [copies[0]]],
      [0x11, "e3f6c1b26ee9f747b5dd83777e922c9f", [copies[1]]],
      [0x01, LINK.leftStringers, [stringer]],
      [0x01, LINK.rightStringers, [stepped]],
    ]),
  );
  // a long ID, no ID, and one after 28's block; TREAD_THICKNESS stands 13 bytes after each
  add(CLASS.tread, low, payload(CLASS.tread, 27, part(27, "TREAD OF THE LOWER FLIGHT - 001", false, new Out().f64(0.05))));
  add(CLASS.tread, high, payload(CLASS.tread, 28, part(28, "", false, new Out().f64(0.06))));
  add(CLASS.tread, copies[0], payload(CLASS.tread, 27, part(27, "T-3", false, new Out().f64(0.04))));
  risers.forEach((r, i) => add(CLASS.riser, r, payload(CLASS.riser, 28, part(28, `R-${i}`, i === 1, new Out().u32(2).f64(0.01, 0, 1.25)))));
  const band = (kind: number): Out => new Out().u8(1, 2).u32(20).u32(kind).f64(0.152, 0.1, 0.05, 0.02).u32(0);
  const ends: L[] = [
    [0x12, LINK.stringerFirstTread, [low]],
    [0x12, LINK.stringerLastTread, [high]],
    [0x11, LINK.stringerPath, [path]],
    [0x11, LINK.stringerStart, [start]],
    [0x11, LINK.stringerEnd, [end]],
  ];
  add(CLASS.stairStructure, stringer, payload(CLASS.stairStructure, 28, part(28, "STR-1", false, band(2)), ends));
  add(CLASS.stairStructure, stepped, payload(CLASS.stairStructure, 28, part(28, "STR-2", false, band(0)), ends));
  add(CLASS.stairStructure, copies[1], payload(CLASS.stairStructure, 28, part(28, "STR-3", false, band(2)), ends));
  // the section starts at 39 of a payload with no class chain: a path's polyline record 13 bytes in, an end's cut 18 bytes in
  const line = [0, 0.3, 0, 0, 0, -3];
  add(CLASS.stringerPath, path, payload(CLASS.stringerPath, null, (o) => o.u8(1, 1).zeros(11).u8(3, 0, 0x39, 0).f64(0, -3, 0, 0.3).u32(line.length / 2).zeros(24).f64(...line).zeros(16)));
  const cut = (type: number, drop: number) => (o: Out): void => void o.u8(1, 0, 0x82, 0, 3, 0, 0, 0).u32(9).u8(1, 2).u32(64).u32(type).f64(0, drop).zeros(16);
  add(CLASS.stringerEnd, start, payload(CLASS.stringerEnd, null, cut(1, 0.125)));
  add(CLASS.stringerEnd, end, payload(CLASS.stringerEnd, null, cut(4, 0)));
}

// ---- a railing: placement, two stored nodes, one attached to another element and one to a slab's edge ----------

const RAILING = g();
const HOST_SLAB = g();
{
  const nodes = [g(), g(), g(), g()];
  const vertices = [g(), g(), g(), g()];
  const [segment, rail, toprail] = [g(), g(), g()];
  add(
    CLASS.railing,
    RAILING,
    payload(CLASS.railing, 27, (o) => element(o, 27, null, ["R-1"], 7, 0, new Out().u8(0, 1, 0, 4, 0).f64(1, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1).zeros(72)), [
      [0x12, LINK.floor, [FLOOR]],
      [0x11, LINK.railingFirstNode, [nodes[0]]],
      [0x01, LINK.railingNodes, nodes.slice(1)],
      [0x01, "4f505257f29fb34bbbd8e819208d5716", [segment]],
    ]),
  );
  // a segment, a rail and a top rail: each one's height is the f64 5 bytes after its ID string (the top rail's 0: at its segment's);
  // Archicad 28 and later keep a block before the header, so the ID stands further on
  add(CLASS.railingSegment, segment, payload(CLASS.railingSegment, 28, railingPart(28, "RAILING SEGMENT - 001", 1.1, 0.05), [[0x01, "4f505257f29fb34bbbd8e819208d5716", [rail, toprail]]]));
  add(CLASS.rail, rail, payload(CLASS.rail, 27, railingPart(27, "RAIL - 001", 0.35)));
  add(CLASS.toprail, toprail, payload(CLASS.toprail, 27, railingPart(27, "TOPRAIL - 001", 0)));
  nodes.forEach((n, i) => add(CLASS.railingNode, n, payload(CLASS.railingNode, 27, (o) => o.zeros(8), [[0x11, LINK.nodeVertex, [vertices[i]]], [0x12, LINK.railingNodes, [RAILING]]])));
  add(CLASS.railingVertex, vertices[0], payload(CLASS.railingVertex, null, (o) => o.zeros(10).f64(1, 2, 0)));
  add(CLASS.railingVertex, vertices[1], payload(CLASS.railingVertex, null, (o) => o.zeros(10).f64(5, 2, 0.1)));
  add(CLASS.attachedVertex, vertices[2], payload(CLASS.attachedVertex, null, (o) => o.zeros(26)));
  // on the slab's edge: the host kind at +10 and the outline vertex's id at +30 of a 35-byte section, the slab linked
  add(CLASS.attachedVertex, vertices[3], payload(CLASS.attachedVertex, null, (o) => o.zeros(10).guid(SLAB_EDGE_HOST).zeros(4).u32(9).zeros(1), [[0x12, HOST_LINK, [HOST_SLAB]]]));
}

// ---- a railing ending at a wall's start, a node between it and the one before -----------------------------

const RAILING_3 = g();
const HOST_WALL = g();
{
  const nodes = [g(), g(), g()];
  const vertices = [g(), g(), g()];
  add(
    CLASS.railing,
    RAILING_3,
    payload(CLASS.railing, 27, (o) => element(o, 27, null, ["R-3"], 7, 0, new Out().u8(0, 1, 0, 4, 0).f64(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0).zeros(72)), [
      [0x12, LINK.floor, [FLOOR]],
      [0x11, LINK.railingFirstNode, [nodes[0]]],
      [0x01, LINK.railingNodes, nodes.slice(1)],
    ]),
  );
  nodes.forEach((n, i) => add(CLASS.railingNode, n, payload(CLASS.railingNode, 27, (o) => o.zeros(8), [[0x11, LINK.nodeVertex, [vertices[i]]], [0x12, LINK.railingNodes, [RAILING_3]]])));
  add(CLASS.railingVertex, vertices[0], payload(CLASS.railingVertex, null, (o) => o.zeros(10).f64(0, 0, 0)));
  // between the vertices either side: a quarter of the way, an f64 after the section's versions (a 34-byte section)
  add(CLASS.betweenVertex, vertices[1], payload(CLASS.betweenVertex, null, (o) => o.zeros(10).f64(0.25).zeros(16)));
  // at a wall's start: the wall host kind at +10, then 0 (its start) and 0 at +30 of a 39-byte section, the wall linked
  add(CLASS.attachedVertex, vertices[2], payload(CLASS.attachedVertex, null, (o) => o.zeros(10).guid(WALL_HOST).zeros(4).u32(0).u32(0).zeros(1), [[0x12, HOST_LINK, [HOST_WALL]]]));
}

// ---- a railing whose segments are listed out of order, from its lead-in first node ----------------------
// Each node but the first and the last names the segment that starts at it; the one no node names is the
// lead-in's, from the first node, whose point is left far off and whose parts Archicad never places.

const RAILING_2 = { nodes: [g(), g(), g(), g()], segments: [g(), g(), g()], rail: g(), post: g() };
{
  const { nodes, segments: [leadIn, first, second], rail, post } = RAILING_2;
  const vertices = [g(), g(), g(), g()];
  const SEGMENTS = "4f505257f29fb34bbbd8e819208d5716";
  add(
    CLASS.railing,
    g(),
    payload(CLASS.railing, 27, (o) => element(o, 27, null, ["R-2"], 7, 0, new Out().u8(0, 1, 0, 4, 0).f64(2, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1).zeros(72)), [
      [0x12, LINK.floor, [FLOOR]],
      [0x11, LINK.railingFirstNode, [nodes[0]]],
      [0x01, LINK.railingNodes, nodes.slice(1)],
      [0x01, SEGMENTS, [second, leadIn, first]],
    ]),
  );
  add(CLASS.railingSegment, first, payload(CLASS.railingSegment, 27, railingPart(27, "RAILING SEGMENT - 002", 0.9), [[0x01, SEGMENTS, [rail]]]));
  add(CLASS.railingSegment, second, payload(CLASS.railingSegment, 28, railingPart(28, "RAILING SEGMENT - 003", 1.2)));
  add(CLASS.railingSegment, leadIn, payload(CLASS.railingSegment, 28, railingPart(28, "RAILING SEGMENT - 001", 1), [[0x01, SEGMENTS, [post]]]));
  add(CLASS.rail, rail, payload(CLASS.rail, 27, railingPart(27, "RAIL - 002", 0)));
  add(CLASS.railingPost, post, payload(CLASS.railingPost, 27, (o) => o.zeros(8)));
  const starts = [null, first, second, null];
  nodes.forEach((n, i) => add(CLASS.railingNode, n, payload(CLASS.railingNode, 27, (o) => o.zeros(8), [[0x11, LINK.nodeVertex, [vertices[i]]], ...(starts[i] ? [[0x11, SEGMENT_START, [starts[i]!]] as L] : [])])));
  [[2230, 4], [2, 0], [5, 0], [5, 3]].forEach(([x, y], i) => add(CLASS.railingVertex, vertices[i], payload(CLASS.railingVertex, null, (o) => o.zeros(10).f64(x, y, 0.025))));
}

// ---- and an object that is cut short -------------------------------------------------------------------

add(CLASS.beam, g(), payload(CLASS.beam, 27, (o) => o.u32(500).zeros(3)).subarray(0, 60));

// ---- a column as Archicad 21 writes it (no class GUID repeated; the wall's two lists; the cached box) ----

/** An Archicad 21 column at (x, y): its header, the fields after its ID (see readColumn21), the links (the floor). */
function column21(id: string, x: number, y: number): Uint8Array {
  const o = new Out().guid(CLASS.column).u8(2, 0, 0).u32(1).zeros(4).u32(7).zeros(4).u32(0);
  o.u16(0x010c).u32(0).u8(1, 0, 1, 0, 6, 0, 4, 0, 3, 0, 0);
  o.u8(7).u16(33).u16(0).zeros(8).u8(1, 0).u32(0).u32(99).u8(1, 0).u32(0).u8(1, 0).u32(0);
  o.str(id);
  const body = new Uint8Array(0x100);
  const dv = new DataView(body.buffer);
  const put = (k: number, v: number): void => dv.setFloat64(k, v, true);
  put(0x11, 0.24);
  put(0x19, 0.24);
  put(0x58, -0.2);
  put(0x60, 4.8);
  put(0x68, -1.5);
  put(0x70, 1);
  put(0x80, x);
  put(0x88, y);
  put(0xb3, Math.PI / 2);
  [x - 0.12, y - 0.12, x + 0.12, y + 0.12, -1.5, 3.3].forEach((v, i) => put(0xcc + 8 * i, v));
  o.u8(...body);
  const first = o.length;
  o.at(35, (w) => w.u32(first - 39));
  o.at(41, (w) => w.u32(first - 45));
  const l = new Out().u16(1).u8(0x12).guid(LINK.floor).guid(FLOOR).u8(0);
  o.u32(l.length).u8(...l.bytes);
  return new Uint8Array(o.bytes);
}
const COLUMN21 = g();
add(CLASS.column, COLUMN21, column21("CRE - 009", 13.5, 9.12));

// ---- reading them back -------------------------------------------------------------------------------

{
  const r = readStructure(objects);
  check(r.beams.length === 7 && r.problems.Beam === 1, "seven beams read, the cut-short one counted under problems");
  const b26 = r.beams.find((x) => x.guid === beam26.guid);
  check(!!b26 && b26.anchor === 1 && !!b26.axis && near(b26.axis.begin.z, 0.3) && near(b26.level, 0.5), "an Archicad 26 beam (25's layout, 28's block) reads its anchor and its middle line");
  const lb = r.beams.find((x) => x.guid === listed.guid);
  check(!!lb && lb.id === "B-25" && near(lb.level, 0.5) && near(lb.slant, 0.125) && lb.segments.length === 1, "a beam with a GUID list before its ID reads its ID and the fields after it");
  for (const [i, v] of ([25, 27, 28, 29] as const).entries()) {
    const b = r.beams.find((x) => x.guid === beams[i].guid);
    const ok =
      !!b &&
      b.id === `B-${v}` &&
      b.layer === 3 &&
      b.story === 2 &&
      b.floor === FLOOR &&
      near(b.level, 0.5) &&
      near(b.begin.x, 1) &&
      near(b.end.y, 6) &&
      near(b.slant, 0.125) &&
      b.anchor === 1 &&
      b.mirrored === v > 27 &&
      (v === 25 ? b.axis === null : !!b.axis && near(b.axis.begin.z, 0.3) && near(b.axis.end.z, 0.3) && near(b.axis.end.x, 4)) &&
      b.segments.length === 1 &&
      b.segments[0].guid === beams[i].segment &&
      b.segments[0].material === 4 &&
      b.segments[0].surface === FACES[v].surface &&
      b.segments[0].section?.kind === "rectangular" &&
      near(b.segments[0].section.width, 0.2) &&
      near(b.segments[0].section.height, 0.4) &&
      !!b.segments[0].bounds &&
      near(b.segments[0].bounds.maxY, 0.4);
    check(ok, `Archicad ${v} beam: header, reference line, level, slant, anchor, side, ${v === 25 ? "no 3D cache" : "section axis"}, segment, material, surface, section, box`);
  }
  const c = r.columns[0];
  check(
    !!c &&
      c.id === "C-1" &&
      c.layer === 4 &&
      near(c.origin.x, 3) &&
      near(c.bottomOffset, 0.25) &&
      near(c.topOffset, -0.1) &&
      near(c.storedHeight, 2.75) &&
      c.height !== null &&
      near(c.height, 3) &&
      c.topFloor === TOP_FLOOR &&
      near(c.slant, Math.PI / 2) &&
      near(c.rotation, 0.3) &&
      c.mirrored &&
      !!c.axis &&
      near(c.axis.begin.x, 3.1) &&
      near(c.axis.end.y, 2.9) &&
      c.segments[0]?.section?.kind === "circular" &&
      near(c.segments[0].section.diameter, 0.35) &&
      c.segments[0].material === 6 &&
      c.segments[0].surface === null &&
      c.segments[1]?.surface === 11,
    "column: origin, offsets, stored and cached height, top story through its indirection, slant, rotation, side, its middle's line, circular section, material, a surface only where it overrides",
  );
  const w = r.curtainWalls[0];
  const poly = w?.panels[0]?.polygon ?? [];
  const has = (x: number, z: number): boolean => poly.some((p) => near(p.x, x, 1e-6) && near(p.y, 0, 1e-6) && near(p.z, z, 1e-6));
  check(
    !!w && w.id === "CW-1" && w.story === 1 && w.segments.length === 2 && near(w.segments[0].end.x, 4) && near(w.segments[1].begin.x, 4) && near(w.segments[1].end.y, 3) && w.frames.length === 4 && w.frames[2].boundsOfBody && !w.frames[0].boundsOfBody && w.frames[0].template === CW && near(w.frames[0].section?.width ?? 0, 0.05),
    "curtain wall: segment lines (one after its own ID), four frames with their boxes, kinds, templates and sections",
  );
  check(
    w?.panels.length === 1 && w.panels[0].frames.length === 4 && w.panels[0].segments[0] === CW_SEGMENT && poly.length === 4 && has(0, 0) && has(2, 0) && has(2, 3) && has(0, 3),
    "curtain wall panel: its frames and segment, and its outline from the frames' axes (a body box moved onto the frame plane)",
  );
  for (const s of sided) {
    const wall = r.curtainWalls.find((x) => x.guid === s.cw);
    const f = wall?.frames.find((x) => x.guid === s.frame);
    const [behind, front] = s.flipped ? [-0.115, 0.285] : [-0.285, 0.115];
    const length = f ? Math.hypot(f.axis.end.x - f.axis.begin.x, f.axis.end.y - f.axis.begin.y) : NaN;
    // the axis is on the reference line through (5, 7)
    const off = f ? (f.axis.begin.x - 5) * -Math.sin(s.turn) + (f.axis.begin.y - 7) * Math.cos(s.turn) : NaN;
    check(
      wall?.flipped === s.flipped && !!f?.section && near(off, 0, 1e-6) && near(length, 2, 1e-6) && near(f.section.depthFrom, behind, 1e-6) && near(f.section.depthTo, front, 1e-6),
      `curtain wall with its front to the ${s.flipped ? "right" : "left"}, turned ${s.turn}: a frame's axis on the reference line and its depth on both sides of it (${f?.section?.depthFrom.toFixed(3)}..${f?.section?.depthTo.toFixed(3)}, ${off.toFixed(3)} off, ${length.toFixed(3)} long)`,
    );
  }
  const rail = r.curtainWalls.find((x) => x.guid === SLOPED)?.frames.find((x) => x.guid === slopedFrames[0])?.axis;
  const [low, high] = rail && rail.begin.x > rail.end.x ? [rail.end, rail.begin] : [rail?.begin, rail?.end];
  check(
    !!low && !!high && near(low.x, 1, 2e-3) && near(low.z, 2, 2e-3) && near(high.x, 1.945, 2e-3) && near(high.z, 2.14, 2e-3) && near(low.y, 0, 1e-9),
    `curtain wall rail that slopes less than its depth: its axis runs from mullion to mullion (${low?.z.toFixed(3)} to ${high?.z.toFixed(3)})`,
  );
  // the Archicad 21 wall built above
  const w21 = r.curtainWalls.find((x) => x.guid === CW21);
  check(
    !!w21 && w21.id === "CW-007" && w21.story === 0 && w21.layer === 53 && w21.floor === FLOOR,
    "Archicad 21 curtain wall: ID after its header at 52, layer 53, story 0 and the EDB::Floor link",
  );
  const seg21 = w21?.segments[0];
  check(
    w21?.segments.length === 1 && !!seg21 && near(seg21.begin.x, 6) && near(seg21.begin.y, 9) && near(seg21.end.x, 21) && near(seg21.end.y, 9) && seg21.begin.z === 0,
    "Archicad 21 curtain wall segment: the reference line at bytes 90 to 122, (6, 9) to (21, 9), no z stored",
  );
  check(
    w21?.frames.length === 4 && w21.frames.every((f) => f.boundsOfBody && !!f.section && near(f.section.width, 0.05)),
    "Archicad 21 frames: four bodies from their tails, each with a 0.05 m section",
  );
  const sill21 = w21?.frames.find((f) => near(f.bounds.min.z, 0) && near(f.bounds.max.z, 0.05));
  check(
    !!sill21 && !!sill21.section && near(sill21.axis.begin.y, 9, 1e-6) && near(sill21.section.depthFrom, -0.065, 1e-6) && near(sill21.section.depthTo, 0.035, 1e-6),
    "Archicad 21 frame: its axis on the reference line y = 9, its body from 0.065 m before it to 0.035 m after (the box's faces)",
  );
  const panel21 = w21?.panels[0];
  check(
    !!panel21 && panel21.frames.length === 4 && panel21.segments[0] === SEG21 && !!panel21.polygon && panel21.polygon.length === 4 && panel21.polygon.every((p) => near(p.y, 9, 1e-6)),
    "Archicad 21 panel: its four frames and segment, and an outline of four corners on the reference line",
  );
  const s = r.stairs[0];
  check(
    !!s &&
      s.id === "S-1" &&
      s.treads.length === 2 &&
      s.stepLines.length === 3 &&
      near(s.stepLines[1].a.y, 0) &&
      s.outline.length === 6 &&
      near(s.walkingLine[2].y, 0.5) &&
      !!s.placement &&
      near(s.placement.origin.x, 10) &&
      near(s.placement.matrix[0], Math.cos(0.5)),
    "stair: treads, step lines turned one way, outline, walking line, placement",
  );
  const s2 = r.stairs.find((x) => x.id === "S-2");
  check(
    !!s2 &&
      s2.stepLines.length === 2 &&
      near(s2.stepLines[0].a.y, 1) &&
      near(s2.stepLines[0].b.y, 0.8) &&
      s2.treadOutlines?.length === 2 &&
      s2.treadOutlines[0]?.length === 4 &&
      near(s2.treadOutlines[0][3].y, 1.3) &&
      s2.treadOutlines[1] === null,
    "stair: a falling step line read from its ends, not its box; the tread polygon from line to line from the scheme",
  );
  const s3 = r.stairs.find((x) => x.id === "S-3");
  check(
    !!s3 && near(s3.treadThickness[STAIR3.treads[0]], 0.05) && near(s3.treadThickness[STAIR3.treads[1]], 0.06) && near(s3.riserThickness[STAIR3.risers[0]], 0.01) && near(s3.riserSlant[STAIR3.risers[0]], 1.25),
    "stair: its treads' and risers' sizes read after their IDs, whatever their length, in a file of Archicad 28 too",
  );
  check(s3?.unusedParts?.join() === [STAIR3.copies[0], STAIR3.risers[1], STAIR3.copies[1]].join() && s?.unusedParts === undefined, "stair: its settings copies and the riser turned off are named as parts that aren't drawn");
  const band = s3?.stringers?.[STAIR3.stringer];
  check(
    !!band && Object.keys(s3!.stringers!).length === 1 && band.side === 1 && near(band.from.y, 0.3) && near(band.to.y, -3) && band.first === STAIR3.treads[0] && band.last === STAIR3.treads[1] && near(band.thickness, 0.152) && near(band.width, 0.05) && near(band.offset, 0.02) && band.start === 1 && band.end === 4 && near(band.drop, 0.125),
    "stair: a straight stringer's side, path, section and the cuts of its two ends; not a stepped one, nor a settings copy",
  );
  const rl = r.railings[0];
  check(
    !!rl && rl.id === "R-1" && !!rl.placement && near(rl.placement.origin.x, 1) && rl.nodes.length === 4 && near(rl.nodes[1]?.x ?? 0, 5) && rl.nodes[2] === null && rl.nodes[3] === null && !r.problems["VBElem::RailingNode"],
    "railing: placement, nodes in order, the attached ones without a point",
  );
  check(
    rl?.segments.length === 1 && near(rl.segmentHeights?.[0] ?? 0, 1.1) && near(rl.railHeights?.[Object.values(rl.parts).flat().find((x) => rl.railHeights?.[x] !== undefined) ?? ""] ?? 0, 0.35) && Object.keys(rl.railHeights ?? {}).length === 1,
    "railing: the segment's height and a rail's own height, read after their ID strings; the top rail has none of its own",
  );
  const onSlab = rl?.attached?.[3];
  check(!!onSlab && "slab" in onSlab && onSlab.slab === HOST_SLAB && onSlab.vertex === 9 && rl.attached![2] === null, "railing: the node on a slab's edge names the slab and its outline vertex");
  const r3 = r.railings.find((x) => x.id === "R-3");
  const at3 = r3?.attached ?? [];
  check(!!r3 && r3.nodes[1] === null && r3.nodes[2] === null && !!at3[1] && "along" in at3[1] && near(at3[1].along, 0.25) && !!at3[2] && "wall" in at3[2] && at3[2].wall === HOST_WALL && at3[2].end === 0 && !r.problems["VBElem::RailingNode"], "railing: a node at a wall's start names the wall, and one between two names the fraction of the way");
  const wall = { guid: HOST_WALL, story: 0, begin: { x: 8, y: 0 }, end: { x: 8, y: 5 }, bottomOffset: 0.1 };
  const p3 = placeAttachedNodes(r, [], [wall]).railings.find((x) => x.id === "R-3");
  check(near(p3?.nodes[2]?.x ?? 0, 8) && near(p3?.nodes[2]?.y ?? 1, 0) && near(p3?.nodes[2]?.z ?? 0, 0.1) && near(p3?.nodes[1]?.x ?? 0, 2) && near(p3?.nodes[1]?.z ?? 0, 0.025), "railing: the node at a wall's start stands there at its foot, the node between a quarter of the way to it");
  check(placeAttachedNodes(r, [], [{ ...wall, story: 1 }]).railings.find((x) => x.id === "R-3")?.nodes[1] === null, "railing: not when the wall is on another story, nor the node between with it");
  const slab = (story: number) => ({ guid: HOST_SLAB, story, top: 0.25, outline: { contours: [[{ x: 0, y: 0 }, { x: 7, y: 3 }]], vertexIds: [[4, 9]] } });
  const placed = placeAttachedNodes(r, [slab(0)]).railings[0];
  check(near(placed.nodes[3]?.x ?? 0, 7) && near(placed.nodes[3]?.y ?? 0, 3) && near(placed.nodes[3]?.z ?? 0, 0.25) && placed.nodes[2] === null && near(placed.nodes[1]?.x ?? 0, 5), "railing: the node on a slab's edge stands on that vertex at the slab's top");
  check(placeAttachedNodes(r, [slab(1)]).railings[0].nodes[3] === null, "railing: not when the slab is on another story");
  const r2 = r.railings.find((x) => x.id === "R-2");
  check(
    !!r2 &&
      r2.nodes.length === 3 &&
      near(r2.nodes[0]?.x ?? 0, 2) &&
      near(r2.nodes[2]?.y ?? 0, 3) &&
      r2.segments.join() === [RAILING_2.segments[1], RAILING_2.segments[2]].join() &&
      near(r2.segmentHeights?.[0] ?? 0, 0.9) &&
      near(r2.segmentHeights?.[1] ?? 0, 1.2) &&
      r2.componentSegment[RAILING_2.rail] === 0 &&
      r2.componentSegment[RAILING_2.post] === undefined &&
      r2.unusedParts?.join() === RAILING_2.post,
    "railing: segments in the order of the nodes they start at, the lead-in first node and its segment left out, its parts unused",
  );
}

// ---- the samples ---------------------------------------------------------------------------------------

/** Every number in a value, recursively. */
function numbers(v: unknown, out: number[] = []): number[] {
  if (typeof v === "number") out.push(v);
  else if (Array.isArray(v)) for (const x of v) numbers(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) numbers(x, out);
  return out;
}

/** Whether a child object links back (02/12) to its parent. */
function linksBack(child: ArchicadObject | undefined, parent: string): boolean {
  return !!child && internals.linksOf(child.data).some((l) => (l.tag === 0x02 || l.tag === 0x12) && l.targets.includes(parent));
}

function sweep(index: number, r: Structure, all: ReadonlyMap<string, readonly ArchicadObject[]>, dbs: readonly ArchicadDatabaseAttributes[]): void {
  const count = (cls: string): number => all.get(cls)?.length ?? 0;
  const byGuid = new Map<string, ArchicadObject>();
  for (const [, list] of all) for (const o of list) byGuid.set(o.guid, o);
  const tag = `file ${index}:`;

  // decoded / total
  const pairs: [string, number, number][] = [
    ["Beam", r.beams.length, count(CLASS.beam)],
    ["Column", r.columns.length, count(CLASS.column)],
    ["CurtainWall", r.curtainWalls.length, count(CLASS.curtainWall)],
    ["VBElem::Stair", r.stairs.length, count(CLASS.stair)],
    ["VBElem::Railing", r.railings.length, count(CLASS.railing)],
  ];
  for (const [name, got, total] of pairs) check(got === total, `${tag} ${name} ${got}/${total}`);
  const problems = Object.entries(r.problems).filter(([k]) => k !== "VBElem::RailingNode");
  check(problems.length === 0, `${tag} no sub-object problems${problems.length ? ` (${problems.map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}`);
  console.log(`     ${tag} railing nodes without a stored vertex: ${r.problems["VBElem::RailingNode"] ?? 0}`);

  // story and layer, against the element's own database
  const floorOf = new Map<string, { db: ArchicadDatabaseAttributes; index: number }>();
  for (const db of dbs) for (const s of db.stories) floorOf.set(s.guid, { db, index: s.index });
  const elements = [...r.beams, ...r.columns, ...r.curtainWalls, ...r.stairs, ...r.railings];
  let storyOk = 0;
  let layerOk = 0;
  for (const e of elements) {
    const f = e.floor ? floorOf.get(e.floor) : undefined;
    if (f && f.index === e.story) storyOk++;
    if (f && f.db.layers.some((l) => l.index === e.layer)) layerOk++;
  }
  check(storyOk === elements.length, `${tag} story = the index of the linked EDB::Floor: ${storyOk}/${elements.length}`);
  check(layerOk === elements.length, `${tag} layer is a VBAttr::Layer index of that database: ${layerOk}/${elements.length}`);

  // segments: section, material, surface, profile
  const segs = [...r.beams.map((b) => ({ e: b.floor, s: b.segments })), ...r.columns.map((c) => ({ e: c.floor, s: c.segments }))].flatMap(({ e, s }) => s.map((x) => ({ db: e ? floorOf.get(e)?.db : undefined, x })));
  // Archicad 22 keeps its segments in classes of its own
  const segments22 = count(CLASS.segment22Beam) + count(CLASS.segment22Column);
  const segTotal = count(CLASS.beamSegment) + count(CLASS.columnSegment) + segments22;
  check(segs.length === segTotal, `${tag} beam and column segments reached from their elements: ${segs.length}/${segTotal}`);
  const sections = segs.filter(({ x }) => x.section !== null).length;
  check(sections === segs.length, `${tag} segments with a section: ${sections}/${segs.length}`);
  const sane = segs.filter(({ x }) => x.section && (x.section.kind === "profile" || (x.section.kind === "circular" ? x.section.diameter > 0 && x.section.diameter < 20 : x.section.width > 0 && x.section.width < 20 && x.section.height > 0 && x.section.height < 20))).length;
  check(sane === segs.length, `${tag} section sizes in (0, 20) m: ${sane}/${segs.length}`);
  const plain = segs.filter(({ x }) => x.section?.kind !== "profile");
  const mats = plain.filter(({ db, x }) => x.material !== null && !!db?.buildingMaterials.some((m) => m.index === x.material)).length;
  check(mats === plain.length, `${tag} rectangular/circular segment building material is a VBAttr::BuildingMaterial index of its database: ${mats}/${plain.length}`);
  const withSurface = segs.filter(({ x }) => x.surface !== null);
  const surfs = withSurface.filter(({ db, x }) => !!db?.surfaces.some((m) => m.index === x.surface)).length;
  check(surfs === withSurface.length, `${tag} segment surface is a VBAttr::Material index: ${surfs}/${withSurface.length} (${segs.length - withSurface.length} none)`);
  const profiled = segs.filter(({ x }) => x.section?.kind === "profile");
  const profIndex = profiled.filter(({ x }) => x.section?.kind === "profile" && x.section.profile !== null).length;
  const profOk = profiled.filter(({ db, x }) => x.section?.kind === "profile" && x.section.profile !== null && !!db?.profiles.some((p) => p.index === (x.section as { profile: number }).profile)).length;
  // where Archicad 22's segment keeps its profile's index is not known yet: its sections are read from its own copy
  if (segments22 > 0 && profIndex === 0) console.log(`     ${tag} complex sections have a profile index: not read in Archicad 22 (0/${profiled.length})`);
  else check(profIndex === profiled.length, `${tag} complex sections have a profile index: ${profIndex}/${profiled.length}`);
  // a segment keeps its own copy of the profile, so its index may name a profile since deleted
  console.log(`     ${tag} profile indices naming a VBAttr::Profile of the database: ${profOk}/${profiled.length}`);

  // children link back to their parents
  let children = 0;
  let back = 0;
  const pair = (child: string, parent: string): void => {
    children++;
    if (linksBack(byGuid.get(child), parent)) back++;
  };
  for (const b of r.beams) for (const s of b.segments) pair(s.guid, b.guid);
  for (const c of r.columns) for (const s of c.segments) pair(s.guid, c.guid);
  for (const w of r.curtainWalls) for (const x of [...w.segments, ...w.frames, ...w.panels]) pair(x.guid, w.guid);
  for (const s of r.stairs) for (const x of [...s.treads, ...s.risers]) pair(x, s.guid);
  for (const rl of r.railings) for (const x of rl.segments) pair(x, rl.guid);
  check(back === children, `${tag} children link back to their parent: ${back}/${children}`);
  // and every segment, tread and riser object belongs to an element read here
  const owned = new Set<string>([...r.beams.flatMap((b) => b.segments.map((s) => s.guid)), ...r.columns.flatMap((c) => c.segments.map((s) => s.guid)), ...r.stairs.flatMap((s) => [...s.treads, ...s.risers])]);
  const childObjects = [CLASS.beamSegment, CLASS.columnSegment, CLASS.tread, CLASS.riser].flatMap((c) => all.get(c) ?? []);
  const resolved = childObjects.filter((o) => owned.has(o.guid)).length;
  check(resolved === childObjects.length, `${tag} beam/column segments, treads and risers resolve to a parent: ${resolved}/${childObjects.length}`);

  // numbers
  const all3 = numbers(r);
  const finite = all3.filter((x) => Number.isFinite(x) && Math.abs(x) < 1e6).length;
  check(finite === all3.length, `${tag} every number finite and under 1e6: ${finite}/${all3.length}`);
  const beamOk = r.beams.filter((b) => Math.hypot(b.end.x - b.begin.x, b.end.y - b.begin.y) < 1000 && Math.abs(b.level) < 1000 && Math.abs(b.slant) < Math.PI / 2 && b.anchor >= 0 && b.anchor <= 8).length;
  check(beamOk === r.beams.length, `${tag} beams: length < 1 km, level, slant, anchor 0..8: ${beamOk}/${r.beams.length}`);
  const colOk = r.columns.filter((c) => c.storedHeight >= 0 && (c.height === null || (c.height > 0 && c.height < 1000)) && c.slant > 0 && c.slant < Math.PI).length;
  check(colOk === r.columns.length, `${tag} columns: heights in (0, 1 km), slant in (0, π): ${colOk}/${r.columns.length}`);
  console.log(`     ${tag} beams with a 3D cache ${r.beams.filter((b) => b.axis).length}/${r.beams.length}, columns ${r.columns.filter((c) => c.height !== null).length}/${r.columns.length}, top-linked columns ${r.columns.filter((c) => c.topFloor).length}`);
  const frames = r.curtainWalls.flatMap((w) => w.frames);
  const panels = r.curtainWalls.flatMap((w) => w.panels);
  const frameOk = frames.filter((f) => f.section === null || (f.section.width > 0 && f.section.width <= 10)).length;
  check(frameOk === frames.length, `${tag} curtain wall frame widths in (0, 10] m: ${frameOk}/${frames.length} (${frames.filter((f) => !f.section).length} without a section)`);
  const outlined = panels.filter((p) => p.polygon && p.polygon.length >= 3).length;
  check(panels.length === 0 || outlined >= panels.length * 0.75, `${tag} curtain wall panels with an outline: ${outlined}/${panels.length}`);
  const stepOk = r.stairs.every((s) => s.stepLines.every((l) => Math.hypot(l.a.x - l.b.x, l.a.y - l.b.y) < 50));
  check(stepOk, `${tag} stair step lines under 50 m; stairs with step lines ${r.stairs.filter((s) => s.stepLines.length).length}/${r.stairs.length}, with a placement ${r.stairs.filter((s) => s.placement).length}/${r.stairs.length}`);
  const nodes = r.railings.flatMap((x) => x.nodes);
  check(
    r.railings.every((x) => x.placement),
    `${tag} railings with a placement ${r.railings.filter((x) => x.placement).length}/${r.railings.length}; nodes with a point ${nodes.filter(Boolean).length}/${nodes.length}`,
  );
}

// A stair with no scheme (as in a hotlinked module): its own record's line records give its flight's
// sides (the walking line runs between their ends), and its placed parts give the going.
{
  const lineRecord = (pts: readonly [number, number][]): number[] => {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const head = new Uint8Array(36);
    head.set([3, 0, 0x3d, 0]);
    const dv = new DataView(head.buffer);
    [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((v, k) => dv.setFloat64(4 + 8 * k, v, true));
    const body = new Uint8Array(4 + 24 + 16 * pts.length);
    const bv = new DataView(body.buffer);
    bv.setUint32(0, pts.length, true);
    pts.forEach(([x, y], k) => {
      bv.setFloat64(28 + 16 * k, x, true);
      bv.setFloat64(36 + 16 * k, y, true);
    });
    return [...head, ...body];
  };
  const data = new Uint8Array([
    ...new Uint8Array(39),
    ...lineRecord([[0, 0], [3, 0]]),
    ...lineRecord([[0, 1.2], [3, 1.2]]),
    ...lineRecord([[0, 0], [0, 0], [3, 0]]),
    ...lineRecord([[0, 0.6], [3, 0.6]]),
    ...new Uint8Array(40),
  ]);
  const flight = internals.flightOf(data);
  check(!!flight && flight.a[1].x === 3 && Math.abs(flight.a[0].y - flight.b[0].y) === 1.2, "a stair's flight: its sides, from the walking line between them");
  const stair = { guid: "S", treads: ["t0", "t1", "t2", "t3"], risers: ["r0"], stepLines: [], outline: [], walkingLine: [], flight, placement: { origin: { x: 10, y: 5, z: 0 }, matrix: [0, 1, 0, -1, 0, 0, 0, 0, 1] } } as unknown as Stair;
  const at = (guid: string, x: number, y: number) => ({ owner: { kind: "stair part", guid }, position: { x, y, z: 0 } });
  // local (t, 0.6) is plan (10 - 0.6, 5 + t) under that turn; t3 is a slot left at the origin
  const parts = [at("r0", 9.4, 5), at("t0", 9.4, 5), at("t1", 9.4, 6), at("t2", 9.4, 7), at("t3", 0, 0)];
  const s = withFlightSteps({ stairs: [stair] } as unknown as Structure, parts).stairs[0];
  check(s.stepLines.length === 4 && s.stepLines[1].a.x === 1 && s.stepLines[3].b.x === 3 && s.walkingLine[2].y === 0.6, `a stair with no scheme: step lines at every going along its flight (${s.stepLines.length})`);

  // An older U-shaped stair (Grow's ESCADA 06): its outline, a line between its two flights (out and back
  // over the same points) and its walking line, up one flight, across the landing and down the other.
  const walk = internals.walkOf(
    new Uint8Array([
      ...new Uint8Array(39),
      ...lineRecord([[0, 0], [2, 0], [2, 3], [0, 3]]),
      ...lineRecord([[1, 0], [1, 2], [1, 0]]),
      ...lineRecord([[0.5, 0.1], [0.5, 2.5], [1.5, 2.5], [1.5, 0.1]]),
      ...new Uint8Array(40),
    ]),
  );
  check(!!walk && walk.outline.length === 4 && walk.line.length === 4 && walk.bounds.length === 5, "an older stair's outline, walking line and the line between its flights");
  // its parts 0.3 m apart up the first flight, one on the landing, then down the second
  const up = [1, 2, 3, 4, 5, 6].map((k) => [0.5, 0.3 * k]);
  const down = [6, 5, 4, 3, 2, 1].map((k) => [1.5, 0.3 * k]);
  const places = [...up, [1, 2.5], ...down];
  const u = { guid: "U", treads: places.map((_, k) => `u${k}`), risers: [], stepLines: [], outline: [], walkingLine: [], walk, placement: { origin: { x: 0, y: 0, z: 0 }, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] } } as unknown as Stair;
  const uParts = places.map(([x, y], k) => ({ owner: { kind: "stair part", guid: `u${k}` }, position: { x, y, z: 0.17 * k } }));
  const w = withWalkSteps({ stairs: [u] } as unknown as Structure, uParts).stairs[0];
  const len = (l: { a: { x: number; y: number }; b: { x: number; y: number } }): number => Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
  const landing = w.stepLines[6];
  check(w.stepLines.length === 13 && w.stepLines.every((l) => Math.abs(len(l) - 1) < 1e-9), `its step lines, one at each part, each across its flight (${w.stepLines.map((l) => len(l).toFixed(2)).join(" ")})`);
  check(!!landing && Math.abs(landing.a.x - 1) < 1e-9 && Math.abs(landing.b.x - 1) < 1e-9, "the landing's line runs from the outline to the end of the line between the flights");
  const polyArea = (ps: readonly { x: number; y: number }[]): number => Math.abs(ps.reduce((t, q, k) => t + q.x * ps[(k + 1) % ps.length].y - ps[(k + 1) % ps.length].x * q.y, 0)) / 2;
  const treads = (w.treadOutlines ?? []).map((ps) => (ps ? polyArea(ps) : 0));
  check(treads.length === 13 && treads.slice(0, 12).every((a) => a > 0.29) && Math.abs(treads.reduce((t, a) => t + a, 0) - 5.4) < 1e-6, `its treads, the landing's two turning the outline's corners, cover it from the first line to the last (${treads.map((a) => a.toFixed(2)).join(" ")})`);
}

// a railing node attached to a stair stores no point: it is where the railing's lines through its neighbours,
// along the parts they and it own (each set in 5 cm, as Jooste House's are), meet; its height between theirs
{
  const railing = {
    guid: "R", nodes: [{ x: 0, y: 0, z: 0 }, null, { x: -2, y: 3, z: 1 }], segments: ["s0", "s1"], parts: {}, componentSegment: {},
    nodeParts: { p0: 0, p1: 1, c1: 1, p2: 2 },
  } as unknown as Railing;
  const at = (guid: string, x: number, y: number) => ({ owner: { kind: "railing post", guid }, position: { x, y, z: 0 } });
  const parts = [at("p0", -0.05, 0), at("p1", -0.05, 2.95), at("c1", -0.05, 2.95), at("p2", -2, 2.95)];
  const n = withRailingNodePoints({ railings: [railing] } as unknown as Structure, parts).railings[0].nodes[1];
  check(!!n && Math.abs(n.x) < 1e-9 && Math.abs(n.y - 3) < 1e-9 && Math.abs(n.z - 0.6) < 1e-9, `a railing node with no point is where its neighbours' lines meet (${n && [n.x, n.y, n.z].map((v) => v.toFixed(3)).join(", ")})`);
  const disagree = withRailingNodePoints({ railings: [railing] } as unknown as Structure, [...parts.slice(0, 2), at("c1", 1, 1), parts[3]]).railings[0].nodes[1];
  check(disagree === null, "and stays without one where its own parts disagree on its place");
}

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const files = readdirSync(folder)
    .filter((f) => /\.(pln|pla)$/i.test(f))
    .sort();
  check(files.length > 0, `Archicad files in PLN_SAMPLES (${files.length})`);
  const wanted = new Set([...STRUCTURE_CLASSES, ...ATTRIBUTE_CLASSES]);
  for (const [i, f] of files.entries()) {
    const all = objectsInFile(readFileSync(join(folder, f)), wanted);
    const a = readAttributes(all);
    sweep(i + 1, readStructure(all), all, [a, ...a.modules]);
  }
}

{
  const c = readStructure(objects).columns.find((x) => x.guid === COLUMN21);
  check(!!c && c.id === "CRE - 009" && c.story === 0 && c.layer === 33 && c.floor === FLOOR, "Archicad 21 column: ID, layer, story and EDB::Floor link");
  check(!!c && near(c.origin.x, 13.5) && near(c.origin.y, 9.12) && near(c.bottomOffset, -1.5) && near(c.storedHeight, 4.8) && c.height === null, "Archicad 21 column: origin at E+0x80, bottom at E+0x68, stored height at E+0x60 (not top-linked)");
  check(!!c && near(c.slant, Math.PI / 2) && c.topFloor === null && c.segments.length === 1, "Archicad 21 column: upright, not top-linked, one section from its cached box");
  const sec = c?.segments[0]?.section;
  check(sec?.kind === "rectangular" && near(sec.width, 0.24) && near(sec.height, 0.24), "Archicad 21 column: section is the cached box's 0.24 m square (x0, y0, x1, y1 at E+0xcc)");
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
if (failures) process.exit(1);
