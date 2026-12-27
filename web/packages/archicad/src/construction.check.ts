// Checks the construction element reader (./construction.ts) under Node. Run from web/:
//   npx tsx packages/archicad/src/construction.check.ts
// Made-up objects built here, laid out as Archicad lays them out, read back: a wall (Archicad 27
// framing, with a footprint, a top link through a floor indirection and a door), the same wall in
// Archicad 28 framing (its block before the header, no second gable list, a cached box), a slab (29 framing,
// an outline with a hole and an arc, edge records, its box), a roof (25 framing, a sloped plane), a
// mesh (outline heights, level points, a ridge) and a morph (29 framing, a cube body placed by a
// matrix, triangulated outward). With PLN_SAMPLES set to a folder of .pln/.pla files it also reads
// every object of these classes in each file and checks what came out is plausible: numbers finite,
// sizes in range, outlines with area, stories, layers and attributes that resolve, walls' stored
// footprints lying on their faces, slabs' and meshes' cached boxes agreeing with their heights,
// top-linked walls' stored heights agreeing with their stories, and Archicad 28 walls (whose caches
// can't be trusted) standing at their hotspots in sections and elevations. Nothing from those files
// is printed but counts.
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/construction.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ATTRIBUTE_CLASSES, ATTRIBUTE_CLASS_NAMES, readAttributes, type ArchicadDatabaseAttributes } from "./attributes.ts";
import { CONSTRUCTION_CLASSES, flattenPolygon, internals, openingOutline, readConstruction, roofUndersideAt, wallTop, type Opening, type Point2, type Polygon, type Wall } from "./construction.ts";
import { GEOMETRY_CLASSES, readGeometry } from "./geometry.ts";
import { objectsInFile, type ArchicadObject } from "./objects.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;

// ---- writing made-up objects --------------------------------------------------------------------

class Bytes {
  readonly b: number[] = [];
  get length(): number {
    return this.b.length;
  }
  u8(v: number): this {
    this.b.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v).u8(v >> 8);
  }
  u32(v: number): this {
    return this.u16(v & 0xffff).u16(v >>> 16);
  }
  i32(v: number): this {
    return this.u32(v >>> 0);
  }
  f64(v: number): this {
    const a = new Uint8Array(new Float64Array([v]).buffer);
    for (const x of a) this.b.push(x);
    return this;
  }
  hex(h: string): this {
    for (let i = 0; i < h.length; i += 2) this.b.push(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.b.push(0);
    return this;
  }
  /** pad with zeros up to base + off */
  to(base: number, off: number): this {
    if (this.length > base + off) throw new Error(`layout overrun at +${off.toString(16)}`);
    return this.zeros(base + off - this.length);
  }
  str(s: string): this {
    this.u16(1).u32(s.length);
    for (const c of s) this.u16(c.charCodeAt(0));
    return this;
  }
  attr(v: number): this {
    return this.u16(1).i32(v);
  }
  surface(v: number, overridden: boolean, version: 25 | 27 | 28 | 29): this {
    return version === 25 ? this.u16(2).u8(overridden ? 1 : 0).i32(v) : this.u16(3).u8(overridden ? 1 : 0).u16(1).i32(v);
  }
  put(o: Bytes | number[]): this {
    for (const x of o instanceof Bytes ? o.b : o) this.b.push(x);
    return this;
  }
  patchU32(at: number, v: number): void {
    for (let i = 0; i < 4; i++) this.b[at + i] = (v >>> (8 * i)) & 0xff;
  }
  data(): Uint8Array {
    return Uint8Array.from(this.b);
  }
}

const { CLASS, LINK } = internals;
const GUID = (n: number): string => n.toString(16).padStart(2, "0").repeat(16);
const FLOOR = GUID(0xa1);
const TOP_FLOOR = GUID(0xa2);

interface Opts {
  readonly version: 25 | 27 | 28 | 29;
  readonly layer: number;
  readonly story: number;
  readonly id: string;
  readonly wall?: boolean;
  /** the objects a wall names in its gable records */
  readonly gables?: readonly string[];
  /** extra bytes before the header in 29 (roofs keep 8) */
  readonly extra29?: number;
  readonly links?: readonly [number, string, readonly string[]][];
}

/** An element payload: class GUID, object header, base-class chain, element header, `body(w, start)`, links. */
function element(cls: string, o: Opts, body: (w: Bytes) => void): Uint8Array {
  const w = new Bytes().hex(cls);
  w.u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
  if (o.version === 25) w.hex("01000100070004008200030000 01".replace(/ /g, ""));
  else w.hex(`010001000900${o.version === 29 ? "83" : "82"}0003000001`);
  // the class versions: 28 raised the fifth from last to 3, which is how it is told from 27
  w.hex(cls);
  if (o.version === 27 || o.version === 28) w.u16(6).u16(2).u16(o.version === 28 ? 3 : 2).u16(2).u16(3).u16(2).u16(1);
  else w.u16(2).u16(2).u16(1);
  if (o.version === 29) w.zeros(16).u32(4).zeros(4).u32(0).zeros(o.extra29 ?? 0);
  if (o.version === 28) w.u32(98).zeros(98);
  w.u8(0).attr(o.layer).u16(o.story & 0xffff).u16(0);
  if (o.version === 25) w.u32(0).attr(0);
  w.attr(0).u32(99);
  if (o.wall) w.attr(0).attr(o.gables?.length ?? 0);
  o.gables?.forEach((g, k) => w.u16(6).hex(g).u32(k + 1));
  w.str(o.id);
  body(w);
  w.patchU32(35, w.length - 39);
  const links = new Bytes().u16(1);
  for (const [tag, type, targets] of [[0x12, LINK.floor, [FLOOR]] as const, ...(o.links ?? [])]) {
    links.u8(tag).hex(type);
    if (tag === 0x01 || tag === 0x02) links.u32(targets.length);
    for (const t of targets) links.hex(t);
  }
  links.u8(0);
  return w.u32(links.length).put(links).data();
}

/** A Polygon2D: contours (each closed here), arcs as [contour, edge, angle]. */
function polygon(contours: readonly (readonly Point2[])[], arcs: readonly [number, number, number][] = []): Bytes {
  const pts: Point2[] = [];
  const ends: number[] = [0];
  const starts: number[] = [];
  for (const c of contours) {
    starts.push(pts.length + 1);
    pts.push(...c, c[0]);
    ends.push(pts.length);
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const body = new Bytes().u8(1).u16(0x1f).f64(Math.min(...xs)).f64(Math.min(...ys)).f64(Math.max(...xs)).f64(Math.max(...ys));
  body.u32(pts.length).u32(arcs.length).u32(contours.length).zeros(16);
  for (const p of pts) body.f64(p.x).f64(p.y);
  if (arcs.length) {
    body.zeros(16);
    for (const [c, e, a] of arcs) body.u32(starts[c] + e).u32(starts[c] + e + 1).f64(a);
  }
  for (const e of ends) body.u32(e);
  body.u16(1).u32(pts.length + 1).u32(0);
  for (let k = 1; k <= pts.length; k++) body.u32(100 + k);
  body.u16(1).u32(pts.length + 1).u32(0);
  for (let k = 1; k <= pts.length; k++) body.u32(k);
  body.u16(1).u32(contours.length + 1).u32(0);
  for (let k = 1; k <= contours.length; k++) body.u32(k);
  body.hex("010001000000");
  return new Bytes().u16(0x0102).u32(body.length).put(body);
}

const rect = (x: number, y: number, w: number, h: number): Point2[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

const area = (c: readonly Point2[]): number => {
  let s = 0;
  for (let k = 0; k < c.length; k++) {
    const a = c[k];
    const b = c[(k + 1) % c.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
};
const polygonArea = (p: Polygon): number => {
  const f = flattenPolygon(p, Math.PI / 90);
  return f.length ? Math.abs(area(f[0])) - f.slice(1).reduce((t, c) => t + Math.abs(area(c)), 0) : 0;
};

const obj = (guid: string, data: Uint8Array): ArchicadObject => ({ guid, data });

// ---- a wall (27) ---------------------------------------------------------------------------------

const DOOR = GUID(0xd0);
const INDIRECTION = GUID(0xb1);
{
  const t = 0.3;
  const off = 0.1;
  const wall = element(CLASS.wall, { version: 27, layer: 5, story: 1, id: "W-1", wall: true, links: [[0x11, LINK.topIndirection, [INDIRECTION]], [0x01, LINK.door, [DOOR]]] }, (w) => {
    const E = w.length;
    w.f64(1).f64(2).f64(6).f64(2);
    w.to(E, 0x38).attr(11).attr(12).attr(13).u8(1).u8(0).u8(0);
    w.f64(t).f64(t).to(E, 0x75).f64(0);
    w.to(E, 0x91).f64(-0.2).f64(2.8).f64(0.1);
    w.to(E, 0xb8).u16(0).f64(Math.PI / 2).f64(Math.PI / 2);
    w.to(E, 0xd5).attr(21).to(E, 0xe1).u16(2).attr(31);
    w.u8(0).u32(0).attr(0).u8(0).i32(0).f64(off).zeros(3).u32(4);
    // footprint: the outside face is the reference line moved 0.1 left, the inside face 0.3 further right
    w.put(polygon([[{ x: 1, y: 2.1 }, { x: 1, y: 1.8 }, { x: 6, y: 1.8 }, { x: 6, y: 2.1 }]]));
    w.u32(0).f64(1).f64(1.8).f64(6).f64(2.1).f64(0.1).f64(2.9).zeros(25);
  });
  // the floor indirection object: its link to the top story's EDB::Floor
  const ind = new Bytes().hex(CLASS.floorIndirection).u8(2).u16(0).u32(1).u32(0).u32(0).u32(0).u32(4).u32(0);
  const links = new Bytes().u16(1).u8(0x12).hex(LINK.indirectionFloor).hex(TOP_FLOOR).u8(0);
  ind.put(new Bytes().u32(links.length).put(links));
  const c = readConstruction(
    new Map([
      [CLASS.wall, [obj(GUID(0x01), wall)]],
      [CLASS.floorIndirection, [obj(INDIRECTION, ind.data())]],
    ]),
  );
  const w = c.walls[0];
  check(c.walls.length === 1 && Object.keys(c.problems).length === 0, "wall: decodes");
  check(w?.id === "W-1" && w.layer === 5 && w.story === 1 && w.floor === FLOOR && w.version === 27, "wall: ID, layer, story and its EDB::Floor");
  check(w !== undefined && near(w.begin.x, 1) && near(w.end.x, 6) && near(w.thickness, t) && near(w.bottomOffset, 0.1) && near(w.height, 2.8) && near(w.topOffset, -0.2), "wall: reference line, thickness, heights");
  check(w?.topFloor === TOP_FLOOR, "wall: the top-linked story through its floor indirection");
  // the linked top wins over the stored height: home story at 1, top story at 4.5 → 3.5 - 0.2
  const levels = new Map([[FLOOR, 1], [TOP_FLOOR, 4.5]]);
  check(w !== undefined && near(wallTop(w, (g) => levels.get(g)), 3.3) && near(wallTop({ ...w, topFloor: null }, (g) => levels.get(g)), 2.9), "wall: top from the linked story, else bottom + height");
  check(w !== undefined && w.structure === "composite" && w.buildingMaterial === 21 && w.composite === 31 && w.surfaces[0].index === 11 && w.surfaces[0].overridden && !w.surfaces[1].overridden, "wall: structure, material, composite, surfaces");
  check(w !== undefined && near(w.faces.outside, off) && near(w.faces.insideBegin, off - t) && w.footprint?.contours[0].length === 4, "wall: faces from the reference offset, and the footprint");
  check(w !== undefined && w.footprint !== null && onFaces(w) === 4, "wall: the footprint lies on the faces");
  check(w?.openings.length === 1 && w.openings[0] === DOOR, "wall: its door");
  check(w?.box !== null && near(w?.box?.max.z ?? 0, 2.9), "wall: the cached box");
}

// ---- the same wall in Archicad 28 framing ---------------------------------------------------------

{
  const t = 0.3;
  const off = 0.1;
  const body = (gables: boolean) => (w: Bytes) => {
    const E = w.length;
    w.f64(1).f64(2).f64(6).f64(2);
    w.to(E, 0x38).attr(11).attr(12).attr(13).u8(1).u8(0).u8(0);
    w.f64(t).f64(t).to(E, 0x75).f64(0);
    w.to(E, 0x91).f64(0).f64(2.8).f64(0.1);
    w.to(E, 0xb8).u16(0).f64(Math.PI / 2).f64(Math.PI / 2);
    w.to(E, 0xd5).attr(21).to(E, 0xe1).u16(1).attr(31);
    w.u8(0).u32(0);
    if (gables) w.attr(0);
    w.u8(0).i32(0).f64(off).zeros(3).u32(4);
    w.put(polygon([[{ x: 1, y: 2.1 }, { x: 1, y: 1.8 }, { x: 6, y: 1.8 }, { x: 6, y: 2.1 }]]));
    w.u32(0).f64(1).f64(1.8).f64(6).f64(2.1).f64(0.1).f64(2.9).zeros(25);
  };
  const wall28 = element(CLASS.wall, { version: 28, layer: 5, story: 1, id: "W-28", wall: true }, body(false));
  const wall27 = element(CLASS.wall, { version: 27, layer: 5, story: 1, id: "W-27", wall: true }, body(true));
  check(internals.frameOf(wall28)?.version === 28 && internals.frameOf(wall27)?.version === 27, "Archicad 28 framing told from 27's by the class versions");
  const c = readConstruction(new Map([[CLASS.wall, [obj(GUID(0x28), wall28), obj(GUID(0x27), wall27)]]]));
  const w = c.walls.find((x) => x.id === "W-28");
  check(c.walls.length === 2 && Object.keys(c.problems).length === 0, "wall (28): decodes after its block, with no second gable list");
  check(w !== undefined && w.version === 28 && w.layer === 5 && w.story === 1 && near(w.begin.x, 1) && near(w.end.x, 6) && near(w.thickness, t) && near(w.height, 2.8) && w.structure === "basic", "wall (28): its header and fields as 27's");
  check(w !== undefined && near(w.faces.outside, off) && w.footprint !== null && onFaces(w) === 4 && near(w.box?.max.z ?? 0, 2.9), "wall (28): faces, footprint and cached box");
}

// ---- a wall cropped to a roof: the planes among the objects it names in its gable records -----------

{
  const DOOR_OBJECT = GUID(0xd1);
  /** A crop object as 25 to 28 (264 bytes) and 29 and 30 (276) keep it: the plane, then the stretch it crops. */
  const crop = (version: 27 | 29, v: readonly number[]): Uint8Array => {
    const w = new Bytes().hex(CLASS.wallCrop).u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
    w.hex(`0200${version === 29 ? "83" : "82"}0003000001`).hex(CLASS.wallCrop).u16(3).u16(2).u16(2).u16(1);
    if (version === 29) w.zeros(12);
    for (const x of v) w.f64(x);
    w.hex("000001000000000002013b000000011f00").f64(1e35).f64(1e35).f64(-1e35).f64(-1e35).zeros(40);
    w.patchU32(35, w.length - 39);
    return w.put(new Bytes().u32(36).u16(1).u8(0x12).hex("1c911a36b9c3b9409a4379695cf9e18f").hex(GUID(0x31)).u8(0)).data();
  };
  const [ny, nz] = [Math.sin(-0.2), Math.cos(-0.2)];
  const crops: [string, Uint8Array][] = [
    [GUID(0xc1), crop(27, [0, ny, nz, 3.5, 0, 0, 0, 0])],
    [GUID(0xc2), crop(29, [-0.6, 0, 0.8, 2.5, -1.5, 8.5, 1, 0])],
    [GUID(0xc3), crop(27, [0.6, 0, 0.8, 7.5, -21, -8, -1, -3.3140642504808324e-16])],
    // not planes that crop a wall from above: one that looks down, one whose normal isn't a unit's, one along another direction
    [GUID(0xc4), crop(27, [0, 0, -1, 3, 0, 0, 0, 0])],
    [GUID(0xc5), crop(27, [0, 1, 1, 3, 0, 0, 0, 0])],
    [GUID(0xc6), crop(27, [0, 0, 1, 3, 0, 4, 0, 1])],
  ];
  const wall = element(CLASS.wall, { version: 28, layer: 5, story: 1, id: "W-crop", wall: true, gables: [DOOR_OBJECT, ...crops.map(([g]) => g)] }, (w) => {
    const E = w.length;
    w.f64(1).f64(2).f64(6).f64(2);
    w.to(E, 0x38).attr(11).attr(12).attr(13).zeros(3).f64(0.3).f64(0.3).to(E, 0x91).f64(0).f64(5).f64(0.1);
    w.to(E, 0xb8).u16(0).f64(Math.PI / 2).f64(Math.PI / 2).to(E, 0xd5).attr(21).to(E, 0xe1).u16(1).attr(31).u8(0).u32(0);
    w.u8(0).i32(0).f64(0.1).zeros(3).u32(4).put(polygon([[{ x: 1, y: 2.1 }, { x: 1, y: 1.8 }, { x: 6, y: 1.8 }, { x: 6, y: 2.1 }]])).zeros(80);
  });
  const c = readConstruction(new Map([[CLASS.wall, [obj(GUID(0x31), wall)]], [CLASS.wallCrop, crops.map(([g, d]) => obj(g, d))]]));
  const w = c.walls[0];
  check(w?.gables.length === 7 && w.crops.length === 3, `a cropped wall: its three planes, and not its door or what isn't one (${w?.gables.length}, ${w?.crops.length})`);
  check(!!w && near(w.crops[0].normal.y, ny) && near(w.crops[0].normal.z, nz) && near(w.crops[0].distance, 3.5) && w.crops[0].along === null, "a crop: its plane, over the whole wall");
  check(!!w && near(w.crops[1].normal.x, -0.6) && w.crops[1].along?.from === -1.5 && w.crops[1].along.to === 8.5, "a crop in Archicad 29's layout: over a stretch of the reference line");
  check(!!w && w.crops[2].along?.from === 8 && w.crops[2].along.to === 21, "a crop measured back along the line: the same stretch the right way round");
}

// ---- the same wall in Archicad 26 framing (2026-12-08): 25's chain, and a 41-byte block where 25's gable list starts --

{
  const t = 0.3;
  const off = 0.1;
  // the 28 body with the block after the composite (41 bytes: 01 05 00 01 00, 35 zeros, 01), then 28's fields 41 bytes on
  const body26 = (w: Bytes) => {
    const E = w.length;
    w.f64(1).f64(2).f64(6).f64(2);
    w.to(E, 0x38).attr(11).attr(12).attr(13).u8(1).u8(0).u8(0);
    w.f64(t).f64(t).to(E, 0x75).f64(0);
    w.to(E, 0x91).f64(0).f64(2.8).f64(0.1);
    w.to(E, 0xb8).u16(0).f64(Math.PI / 2).f64(Math.PI / 2);
    w.to(E, 0xd5).attr(21).to(E, 0xe1).u16(1).attr(31);
    w.hex("0105000100").zeros(35).u8(1);
    w.u8(0).u32(0);
    w.u8(0).i32(0).f64(off).zeros(3).u32(4);
    w.put(polygon([[{ x: 1, y: 2.1 }, { x: 1, y: 1.8 }, { x: 6, y: 1.8 }, { x: 6, y: 2.1 }]]));
    w.u32(0).f64(1).f64(1.8).f64(6).f64(2.1).f64(0.1).f64(2.9).zeros(25);
  };
  // the same without the block and with no list either: 25's reader needs its gable list, so this is refused
  const body25Bare = (w: Bytes) => {
    const E = w.length;
    w.f64(1).f64(2).f64(6).f64(2);
    w.to(E, 0x38).attr(11).attr(12).attr(13).u8(1).u8(0).u8(0);
    w.f64(t).f64(t).to(E, 0x75).f64(0);
    w.to(E, 0x91).f64(0).f64(2.8).f64(0.1);
    w.to(E, 0xb8).u16(0).f64(Math.PI / 2).f64(Math.PI / 2);
    w.to(E, 0xd5).attr(21).to(E, 0xe1).u16(1).attr(31);
    w.u8(0).u32(0);
    w.u8(0).i32(0).f64(off).zeros(3).u32(4);
    w.put(polygon([[{ x: 1, y: 2.1 }, { x: 1, y: 1.8 }, { x: 6, y: 1.8 }, { x: 6, y: 2.1 }]]));
    w.u32(0).f64(1).f64(1.8).f64(6).f64(2.1).f64(0.1).f64(2.9).zeros(25);
  };
  const wall26 = element(CLASS.wall, { version: 25, layer: 5, story: 1, id: "W-26", wall: true }, body26);
  const wallBare = element(CLASS.wall, { version: 25, layer: 5, story: 1, id: "W-25X", wall: true }, body25Bare);
  check(internals.frameOf(wall26)?.version === 25, "Archicad 26 walls: framed as 25 (the same chain), told apart by the block");
  const c = readConstruction(new Map([[CLASS.wall, [obj(GUID(0x26), wall26)]]]));
  const w = c.walls.find((x) => x.id === "W-26");
  check(c.walls.length === 1 && Object.keys(c.problems).length === 0, "wall (26): decodes with the block, with no problems");
  check(w !== undefined && w.version === 25 && w.layer === 5 && w.story === 1 && near(w.begin.x, 1) && near(w.end.x, 6) && near(w.thickness, t) && near(w.height, 2.8) && near(w.bottomOffset, 0.1) && w.structure === "basic" && w.composite === 31 && w.buildingMaterial === 21, "wall (26): header and fields as Archicad 28's");
  check(w !== undefined && near(w.faces.outside, off) && w.footprint !== null && onFaces(w) === 4 && near(w.box?.max.z ?? 0, 2.9) && w.flipped === false && w.gables.length === 0, "wall (26): faces, footprint after the block, cached box, no gables");
  const cb = readConstruction(new Map([[CLASS.wall, [obj(GUID(0x25), wallBare)]]]));
  check(cb.walls.length === 0 && cb.problems.Wall === 1, "wall (25 layout) with neither the block nor its gable list is still refused");
}

/** How many of a wall's footprint points lie on its faces (straight) or their arcs (curved). */
function onFaces(w: Wall, eps = 0.02): number {
  const pts = w.footprint?.contours.flat() ?? [];
  const dx = w.end.x - w.begin.x;
  const dy = w.end.y - w.begin.y;
  const len = Math.hypot(dx, dy);
  const lo = Math.min(w.faces.outside, w.faces.insideBegin, w.faces.insideEnd) - eps;
  const hi = Math.max(w.faces.outside, w.faces.insideBegin, w.faces.insideEnd) + eps;
  if (w.centre) {
    const r = Math.hypot(w.begin.x - w.centre.x, w.begin.y - w.centre.y);
    const s = w.arcAngle > 0 ? -1 : 1; // the left normal points away from the centre on a clockwise arc
    return pts.filter((p) => {
      const d = s * (Math.hypot(p.x - w.centre!.x, p.y - w.centre!.y) - r);
      return d >= lo && d <= hi;
    }).length;
  }
  const t = Math.max(w.thickness, w.endThickness) + Math.abs(w.referenceOffset) + eps;
  return pts.filter((p) => {
    const along = ((p.x - w.begin.x) * dx + (p.y - w.begin.y) * dy) / len;
    const side = (-(p.x - w.begin.x) * dy + (p.y - w.begin.y) * dx) / len;
    return side >= lo && side <= hi && along >= -t && along <= len + t;
  }).length;
}

// ---- a slab (29) -------------------------------------------------------------------------------

{
  const slab = element(CLASS.slab, { version: 29, layer: 3, story: 0, id: "S-1" }, (w) => {
    const E = w.length;
    w.f64(-0.25).u8(3).f64(0.25).f64(0.25).surface(41, false, 29).surface(42, true, 29);
    const S = w.length;
    w.to(S, 0x1c).attr(51).to(S, 0x28).u16(1).attr(0);
    w.u8(1).u32(0x14).u32(0xe0).zeros(96).hex("010200");
    // an outline whose first edge bulges outward (a quarter turn, counter-clockwise), and a square hole
    w.put(polygon([rect(0, 0, 4, 3), rect(1, 1, 1, 1)], [[0, 0, Math.PI / 2]]));
    w.u16(1).u16(1).u32(1).u32(101).u16(2).u16(1).f64(1.2).surface(43, true, 29).zeros(2);
    w.u16(2).u16(1).f64(Math.PI / 2).surface(44, false, 29).zeros(2);
    w.zeros(5).f64(0).f64(-1).f64(4).f64(3).f64(-0.25).f64(0).u8(1);
    void E;
  });
  const c = readConstruction(new Map([[CLASS.slab, [obj(GUID(0x02), slab)]]]));
  const s = c.slabs[0];
  check(c.slabs.length === 1 && Object.keys(c.problems).length === 0, "slab: decodes (Archicad 29 framing)");
  check(s !== undefined && s.version === 29 && s.layer === 3 && s.id === "S-1" && s.floor === FLOOR, "slab: ID, layer, story");
  check(s !== undefined && near(s.top, 0) && near(s.thickness, 0.25) && s.referencePlane === 3, "slab: top from the level and the offset from the top");
  check(s !== undefined && s.outline.contours.length === 2 && s.outline.arcs.length === 1 && s.outline.arcs[0].edge === 0, "slab: outline with a hole and an arc");
  // the circular segment a quarter-turn arc adds on a 4 m chord (radius 2√2)
  const segment = (2 * Math.SQRT2) ** 2 * (Math.PI / 2 - 1) / 2;
  check(s !== undefined && near(polygonArea(s.outline), 12 + segment - 1, 1e-2), "slab: area with the arc's segment, less the hole");
  check(s !== undefined && s.structure === "basic" && s.buildingMaterial === 51 && s.surfaces.top.index === 41 && s.surfaces.bottom.overridden && s.surfaces.side?.index === 44, "slab: material and surfaces, the side from the default edge");
  check(s?.edges.length === 1 && s.edges[0].edge === 101 && near(s.edges[0].angle, 1.2) && s.edges[0].surface.index === 43, "slab: edge records");
  check(s?.box !== null && near(s?.box?.min.z ?? 1, -0.25), "slab: the cached box");
}

// ---- a roof (25) -------------------------------------------------------------------------------

{
  const slope = 30;
  /** `side`: the i16 before the outline, -1 (rises to the left) or 1 (to the right) */
  const roofOf = (side: number) => element(CLASS.roof, { version: 25, layer: 2, story: 1, id: "R-1" }, (w) => {
    // after the surfaces: two attributes that aren't the material, 02 00 02 00 02 00, the building material, the structure (2 composite) and the composite
    w.u8(0).f64(0.2).surface(61, false, 25).surface(62, false, 25).attr(1).attr(1).u16(0x20).u16(2).u16(2).u16(2).attr(71).zeros(6).u16(2).attr(72).zeros(2);
    const o = w.length;
    // pivot along +y at x = 0 from y 0 to 10; the plane rises to the left (-x)
    w.f64(0).f64(5).zeros(4).u16(1).f64(0).f64(1).f64(-1).f64(0);
    w.to(o, 131).f64(2.5).u8(0).f64(slope).f64(0).f64(10).f64(0).f64(0).u16(side & 0xffff).u16(2);
    w.put(polygon([rect(-6, 0, 6, 10)]));
    w.u16(1).u16(1).u32(0).u16(2).u16(1).f64(Math.PI / 2).surface(63, false, 25).zeros(2);
  });
  const c = readConstruction(new Map([[CLASS.roof, [obj(GUID(0x03), roofOf(-1))]]]));
  const r = c.roofs[0];
  check(c.roofs.length === 1 && Object.keys(c.problems).length === 0, "roof: decodes (Archicad 25 framing)");
  check(r !== undefined && r.version === 25 && r.story === 1 && near(r.thickness, 0.2) && near(r.slope, Math.PI / 6) && near(r.level, 2.5), "roof: thickness, slope (degrees as stored) and level");
  check(r !== undefined && near(r.pivot.begin.y, 0) && near(r.pivot.end.y, 10) && r.buildingMaterial === 71 && r.composite === 72 && r.structure === "composite", "roof: pivot line, building material, structure and composite");
  check(r !== undefined && near(roofUndersideAt(r, -6, 3), 2.5 + 6 * Math.tan(Math.PI / 6)) && near(roofUndersideAt(r, 0, 7), 2.5), "roof: underside rises left of the pivot line");
  // the same roof stored as rising to the right (Hillside House's RFC-003): its left half is below the pivot line
  const right = readConstruction(new Map([[CLASS.roof, [obj(GUID(0x03), roofOf(1))]]])).roofs[0];
  check(r?.side === 1 && right?.side === -1, "roof: the side it rises on is read");
  check(right !== undefined && near(roofUndersideAt(right, 6, 3), 2.5 + 6 * Math.tan(Math.PI / 6)) && near(roofUndersideAt(right, -6, 3), 2.5 - 6 * Math.tan(Math.PI / 6)), "roof: one stored as rising to the right rises right of the pivot line");
}

// ---- a mesh (27) -------------------------------------------------------------------------------

{
  const mesh = element(CLASS.mesh, { version: 27, layer: 4, story: 0, id: "M-1" }, (w) => {
    const E = w.length;
    // its two surfaces, 02 00 02 00, the building material, the third surface, then which of them override
    w.f64(-1).attr(81).attr(82).u16(2).u16(2).attr(7).zeros(6).u16(1).attr(83).u8(1).u8(0).u8(1).to(E, 0x37).f64(0.5).to(E, 0x6a);
    w.put(polygon([rect(0, 0, 10, 10)]));
    w.u32(4).u32(4).u32(1);
    // three level points; the first two make a ridge, the third stands alone
    w.u16(1).u16(1).u32(3);
    for (const [x, y, z, id] of [[2, 2, 1, 1], [8, 2, 1.5, 2], [5, 8, 3, 3]]) w.u16(1).f64(x).f64(y).f64(z).u32(id);
    w.u16(1).u32(2).u32(2).u32(3).u32(4).u16(0x49);
    w.u16(1).u16(1).u32(4);
    for (let k = 1; k <= 4; k++) w.u32(100 + k).f64(k * 0.25);
    w.u8(1).u32(0x14).u32(0x20).zeros(96).zeros(40);
    w.f64(0).f64(0).f64(10).f64(10).f64(-1.5).f64(2).u8(1);
  });
  const c = readConstruction(new Map([[CLASS.mesh, [obj(GUID(0x04), mesh)]]]));
  const m = c.meshes[0];
  check(c.meshes.length === 1 && Object.keys(c.problems).length === 0, "mesh: decodes");
  check(m !== undefined && near(m.level, -1) && near(m.skirt, 0.5) && m.surfaces[0] === 81, "mesh: level, skirt, surfaces");
  check(m !== undefined && m.overridden.join() === "true,false" && m.buildingMaterial === 7, "mesh: which surface overrides, and the building material");
  check(m !== undefined && m.outline[0].map((p) => p.z).join(",") === "0.25,0.5,0.75,1", "mesh: outline heights by vertex id");
  check(m !== undefined && m.points.length === 3 && m.ridges.length === 1 && m.ridges[0].join(",") === "0,1", "mesh: level points and the ridge");
}

// ---- a morph (29) and its body -------------------------------------------------------------------

{
  const BODY = GUID(0xbb);
  // a unit cube; faces counter-clockwise seen from outside
  const V = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
  ];
  const F = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const edges: [number, number][] = [];
  const pedges: number[] = [];
  for (const f of F) {
    for (let k = 0; k < 4; k++) {
      const a = f[k];
      const b = f[(k + 1) % 4];
      let e = edges.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
      if (e < 0) e = edges.push([a, b]) - 1;
      pedges.push(edges[e][0] === a ? e + 1 : -(e + 1));
    }
  }
  const body = new Bytes().hex(CLASS.body).zeros(195 - 16);
  body.u32(V.length);
  for (const v of V) body.f64(v[0]).f64(v[1]).f64(v[2]);
  body.u32(0).u32(edges.length);
  for (const [a, b] of edges) body.u16(0).zeros(6).u32(a).u32(b).i32(-1).i32(-1);
  body.u32(pedges.length);
  for (const p of pedges) body.i32(p);
  body.u32(0).u32(F.length);
  F.forEach((_, k) => body.u16(2).zeros(18).i32(0).i32(4 * k).i32(4 * k + 3).zeros(8));
  body.u32(V.length).u8(0xff).u16(1).u32(F.length);
  // the last face's surface doesn't override
  F.forEach((_, k) => body.surface(90 + k, k < 5, 29));
  body.u16(1).u32(edges.length);
  for (let k = 0; k < edges.length; k++) body.u16(1);
  // placed: turned a quarter about z and moved to (10, 20, 3)
  const morph = element(CLASS.morph, { version: 29, layer: 6, story: 2, id: "", links: [[0x11, LINK.body, [BODY]]] }, (w) => {
    w.u8(0).u16(1).u16(0);
    for (const v of [0, -1, 0, 10, 1, 0, 0, 20, 0, 0, 1, 3]) w.f64(v);
    w.u16(0).u16(0).u16(2).i32(33);
  });
  const c = readConstruction(
    new Map([
      [CLASS.morph, [obj(GUID(0x05), morph)]],
      [CLASS.body, [obj(BODY, body.data())]],
    ]),
  );
  const m = c.morphs[0];
  check(c.morphs.length === 1 && Object.keys(c.problems).length === 0, "morph: decodes with its body");
  check(m !== undefined && m.triangles.length === 36 && m.failedPolygons === 0 && m.triangleSurfaces[0] === 90 && m.triangleSurfaces[9] === 94 && m.triangleSurfaces[11] === -1 && m.buildingMaterial === 33, "morph: six faces, twelve triangles, each overriding face's surface, the building material");
  check(m !== undefined && m.edges.length === 24 && [...m.edges].every((v) => v < 8), "morph: twelve edges between its vertices");
  let volume = 0;
  let minX = Infinity;
  let minZ = Infinity;
  if (m) {
    const p = m.positions;
    for (let k = 0; k < m.triangles.length; k += 3) {
      const [a, b, cc] = [3 * m.triangles[k], 3 * m.triangles[k + 1], 3 * m.triangles[k + 2]];
      volume += (p[a] * (p[b + 1] * p[cc + 2] - p[b + 2] * p[cc + 1]) - p[a + 1] * (p[b] * p[cc + 2] - p[b + 2] * p[cc]) + p[a + 2] * (p[b] * p[cc + 1] - p[b + 1] * p[cc])) / 6;
    }
    for (let k = 0; k < p.length; k += 3) [minX, minZ] = [Math.min(minX, p[k]), Math.min(minZ, p[k + 2])];
  }
  check(near(volume, 1, 1e-9), "morph: triangles wind outward (volume +1)");
  check(near(minX, 9) && near(minZ, 3), "morph: placed by its matrix");
}

// ---- the sample files ----------------------------------------------------------------------------

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const files = readdirSync(folder)
    .filter((f) => /\.(pln|pla)$/i.test(f))
    .sort();
  const wanted = new Set([...CONSTRUCTION_CLASSES, ...ATTRIBUTE_CLASSES]);
  const totals = new Map<string, [number, number]>();
  const add = (k: string, ok: number, n: number): void => {
    const t = totals.get(k) ?? [0, 0];
    totals.set(k, [t[0] + ok, t[1] + n]);
  };
  for (const [i, file] of files.entries()) {
    const bytes = readFileSync(join(folder, file));
    const objects = objectsInFile(bytes, wanted);
    const c = readConstruction(objects);
    const a = readAttributes(objects);
    const n = (cls: string): number => objects.get(cls)?.length ?? 0;
    const counts: [string, number, number][] = [
      ["walls", c.walls.length, n(CLASS.wall)],
      ["slabs", c.slabs.length, n(CLASS.slab)],
      ["roofs", c.roofs.length, n(CLASS.roof)],
      ["meshes", c.meshes.length, n(CLASS.mesh)],
      ["morphs", c.morphs.length, n(CLASS.morph)],
      ["shells", c.shells.length, n(CLASS.shell)],
    ];
    for (const [k, ok, all] of counts) add(k, ok, all);
    console.log(`file ${i + 1}: ${counts.map(([k, ok, all]) => `${k} ${ok}/${all}`).join(", ")}`);
    check(Object.keys(c.problems).length === 0, `file ${i + 1}: every object of the construction classes decodes`);

    // stories, layers and attributes resolve (in any of the file's databases)
    const dbs: ArchicadDatabaseAttributes[] = [a, ...a.modules];
    const story = new Map(dbs.flatMap((d) => d.stories.map((s) => [s.guid, s] as const)));
    const layers = new Set(dbs.flatMap((d) => d.layers.map((l) => l.index)));
    const materials = new Set(dbs.flatMap((d) => d.buildingMaterials.map((x) => x.index)));
    const composites = new Set(dbs.flatMap((d) => d.composites.map((x) => x.index)));
    const surfaces = new Set(dbs.flatMap((d) => d.surfaces.map((x) => x.index)));
    const all = [...c.walls, ...c.slabs, ...c.roofs, ...c.meshes, ...c.morphs, ...c.shells];
    const floors = all.filter((e) => e.floor !== null && story.has(e.floor));
    const numbered = floors.filter((e) => story.get(e.floor!)!.index === e.story);
    check(floors.length === all.length, `file ${i + 1}: home stories (EDB::Floor links) resolve ${floors.length}/${all.length}`);
    check(numbered.length === floors.length, `file ${i + 1}: stored story numbers match their floors ${numbered.length}/${floors.length}`);
    const onLayers = all.filter((e) => layers.has(e.layer)).length;
    check(onLayers >= 0.99 * all.length, `file ${i + 1}: layers resolve ${onLayers}/${all.length}`);
    const refs = (xs: readonly number[], set: ReadonlySet<number>): [number, number] => [xs.filter((x) => set.has(x)).length, xs.length];
    const bm = refs([...c.walls.filter((w) => w.structure === "basic").map((w) => w.buildingMaterial), ...c.slabs.filter((s) => s.structure === "basic").map((s) => s.buildingMaterial), ...c.roofs.map((r) => r.buildingMaterial)], materials);
    const cp = refs([...c.walls.filter((w) => w.structure === "composite").map((w) => w.composite), ...c.slabs.filter((s) => s.structure === "composite").map((s) => s.composite)], composites);
    // a wall's or slab's side that doesn't override its surface takes its building material's, and stores 0 or a stale index
    const own = (s: { index: number; overridden: boolean }): number[] => (s.overridden ? [s.index] : []);
    const sf = refs([...c.walls.flatMap((w) => w.surfaces.flatMap(own)), ...c.slabs.flatMap((s) => [...own(s.surfaces.top), ...own(s.surfaces.bottom)]), ...c.morphs.flatMap((m) => [...m.triangleSurfaces].filter((x) => x >= 0))], surfaces);
    // a reference left unresolved only fails when an attribute record went unread: M2V House names building
    // material 196 and surface 306, which none of its 112 building material and 298 surface records are
    const className = (name: string): string => [...ATTRIBUTE_CLASS_NAMES].find(([, v]) => v === name)![0];
    const allRead = (name: string, got: number): boolean => got === n(className(name));
    const unread = [
      bm[0] < bm[1] && !allRead("VBAttr::BuildingMaterial", dbs.reduce((t, d) => t + d.buildingMaterials.length, 0)) ? "building materials" : "",
      sf[0] < sf[1] && !allRead("VBAttr::Material", dbs.reduce((t, d) => t + d.surfaces.length, 0)) ? "surfaces" : "",
    ].filter(Boolean);
    check(cp[0] === cp[1] && unread.length === 0, `file ${i + 1}: building materials ${bm[0]}/${bm[1]}, composites ${cp[0]}/${cp[1]}, overridden surfaces ${sf[0]}/${sf[1]} resolve${bm[0] < bm[1] || sf[0] < sf[1] ? " (the rest name attributes the file doesn't have)" : ""}${unread.length ? `; unread ${unread.join(", ")}` : ""}`);

    // walls
    const level = (g: string | null): number => (g && story.has(g) ? story.get(g)!.level : NaN);
    const levelOf = (g: string): number | undefined => story.get(g)?.level;
    const heightOf = (w: Wall): number => wallTop(w, levelOf) - w.bottomOffset;
    // complex-profile walls take their thickness from the profile's width, which can be large
    // a wall of no thickness that stores no outline either (its footprint and polygon empty) is a plane the project
    // keeps: Graphisoft Japan's structural sample has ten concrete walls like that, and its IFC export has no
    // element where they stand, so they pass with their length and height only
    const planeWall = (w: Wall): boolean => w.thickness === 0 && w.endThickness === 0 && w.footprint === null && w.polygon === null;
    const wallOk = c.walls.filter((w) => {
      const len = Math.hypot(w.end.x - w.begin.x, w.end.y - w.begin.y);
      const tMax = w.structure === "profile" ? 50 : 5;
      const h = heightOf(w);
      const thick = planeWall(w) || (w.thickness > 0 && w.thickness <= tMax && w.endThickness > 0 && w.endThickness <= tMax);
      return len > 0 && len < 2000 && thick && h > 0 && h < 500;
    }).length;
    const tiny = c.walls.filter((w) => Math.hypot(w.end.x - w.begin.x, w.end.y - w.begin.y) < 1e-3).length;
    const planes = c.walls.filter(planeWall).length;
    check(wallOk === c.walls.length, `file ${i + 1}: walls: lengths, thicknesses and heights (linked tops from story levels) in range ${wallOk}/${c.walls.length} (shorter than 1 mm: ${tiny}; planes of no thickness and no outline: ${planes})`);
    // the one Archicad 28 sample keeps many walls' cached footprints and boxes from before they were moved,
    // copied or trimmed (two copies of a wall share one box, 5.8 m from one of them): a 28 wall's caches are
    // reported, and its foot and top checked against Archicad's own drawings of it instead (below)
    const cached = (w: Wall): boolean => w.version !== 28;
    const withPrint = c.walls.filter((w) => w.footprint && w.structure !== "profile" && cached(w));
    const lying = withPrint.filter((w) => onFaces(w) === w.footprint!.contours.flat().length).length;
    // one sample keeps many footprints from before its walls were edited, so this is reported, and
    // checked only where most footprints are current
    // a file that stores no footprint at all is reported, not passed as 0/0
    if (withPrint.length === 0) console.log(`  note: file ${i + 1}: walls: no wall stores a footprint (of ${c.walls.length}; not checked)`);
    else if (lying >= 0.5 * withPrint.length) check(lying >= 0.9 * withPrint.length, `file ${i + 1}: walls: stored footprints on the faces ${lying}/${withPrint.length} (of ${c.walls.length} walls)`);
    else console.log(`  note: file ${i + 1}: walls: stored footprints on the faces ${lying}/${withPrint.length} (stale footprints, not checked)`);
    const linkedTop = c.walls.filter((w) => w.topFloor !== null && story.has(w.topFloor) && w.floor !== null);
    const stale = linkedTop.filter((w) => !near(w.height, heightOf(w), 1e-3)).length;
    console.log(`  file ${i + 1}: walls: top-linked ${linkedTop.length}, of which the stored height differs from the linked top ${stale}`);
    // boxes are in the host project's levels, so walls of a hotlinked module are shifted by its
    // placement: the box's height is checked, its bottom only reported
    // a complex-profile wall's box is its profile's extent: the profile can run below the wall's foot and
    // above its top (the Austrian demo's two breast walls reach 0.64 m below and 0.59 m above their bottom)
    const profileBox = (w: Wall): boolean => {
      const ys = w.profileParts.flatMap((p) => p.contours.flatMap((ctr) => ctr.points.map((q) => q.y)));
      if (w.structure !== "profile" || ys.length === 0 || !w.floor || !w.box) return false;
      const base = level(w.floor) + w.bottomOffset;
      return near(w.box.min.z, base + Math.min(...ys), 1e-3) && near(w.box.max.z, base + Math.max(...ys), 1e-3);
    };
    const withBox = c.walls.filter((w) => w.box && w.floor && cached(w));
    const boxHeight = withBox.filter((w) => near(w.box!.max.z - w.box!.min.z, heightOf(w), 1e-3) || profileBox(w)).length;
    const boxBottom = withBox.filter((w) => near(w.box!.min.z, level(w.floor) + w.bottomOffset, 1e-3)).length;
    if (withBox.length === 0) console.log(`  note: file ${i + 1}: walls: no wall stores a 3D box (of ${c.walls.length}; not checked)`);
    else check(boxHeight >= 0.9 * withBox.length, `file ${i + 1}: walls: cached box heights agree with bottom and top ${boxHeight}/${withBox.length}, of ${c.walls.length} walls with a box (bottoms at the home story ${boxBottom})`);
    const walls28 = c.walls.filter((w) => !cached(w));
    if (walls28.length) {
      const print28 = walls28.filter((w) => w.footprint && w.structure !== "profile");
      const box28 = walls28.filter((w) => w.box && w.floor);
      const boxOk28 = box28.filter((w) => near(w.box!.max.z - w.box!.min.z, heightOf(w), 1e-3)).length;
      console.log(`  note: file ${i + 1}: Archicad 28 walls' caches (not checked): footprints on the faces ${print28.filter((w) => onFaces(w) === w.footprint!.contours.flat().length).length}/${print28.length}, box heights ${boxOk28}/${box28.length}`);
      // in a section or elevation, a wall's hotspots stand at its foot and its top (absolute heights)
      const geo = readGeometry(objectsInFile(bytes, GEOMETRY_CLASSES));
      let drawn = 0;
      let standing = 0;
      for (const w of walls28) {
        const views = (geo.byElement.get(w.guid) ?? []).filter((d) => (d.viewKind === "section" || d.viewKind === "elevation") && d.hotspots.length);
        if (!views.length || !w.floor || !story.has(w.floor)) continue;
        let lo = Infinity;
        let hi = -Infinity;
        for (const d of views)
          for (let k = 1; k < d.hotspots.length; k += 3) {
            lo = Math.min(lo, d.hotspots[k]);
            hi = Math.max(hi, d.hotspots[k]);
          }
        drawn++;
        if (near(lo, level(w.floor) + w.bottomOffset, 1e-3) && near(hi, level(w.floor) + wallTop(w, levelOf), 1e-3)) standing++;
      }
      check(drawn > 0 && standing >= 0.75 * drawn, `file ${i + 1}: Archicad 28 walls' foot and top at their hotspots in sections and elevations ${standing}/${drawn}`);
    }

    // slabs
    // slabs also serve as massing blocks, so thickness is allowed up to 1 km (Stacked Tower's SLA - 056 is
    // 103 m, from 3 m below ground to 100 m, as its cached box has it)
    const slabOk = c.slabs.filter((s) => s.thickness > 0 && s.thickness <= 1000 && polygonArea(s.outline) > 0).length;
    check(slabOk === c.slabs.length, `file ${i + 1}: slabs: thickness in range, outline area > 0 ${slabOk}/${c.slabs.length}`);
    const slabBox = c.slabs.filter((s) => s.box && s.floor);
    const slabAgree = slabBox.filter((s) => near(s.box!.max.z, level(s.floor) + s.top, 1e-3) && near(s.box!.min.z, level(s.floor) + s.top - s.thickness, 1e-3)).length;
    check(slabAgree >= 0.9 * slabBox.length, `file ${i + 1}: slabs: cached boxes agree with top and thickness ${slabAgree}/${slabBox.length}`);

    // roofs (a few are planes of no thickness: Hillside keeps three)
    const roofOk = c.roofs.filter((r) => r.thickness >= 0 && r.thickness <= 3 && Math.abs(r.slope) < (85 * Math.PI) / 180 && polygonArea(r.outline) > 0 && Math.hypot(r.pivot.end.x - r.pivot.begin.x, r.pivot.end.y - r.pivot.begin.y) > 1e-3).length;
    check(roofOk === c.roofs.length, `file ${i + 1}: roofs: thickness and slope in range, outline area > 0, a pivot line ${roofOk}/${c.roofs.length}`);

    // meshes
    const meshOk = c.meshes.filter((m) => polygonArea(m.outlinePolygon) > 0).length;
    check(meshOk === c.meshes.length, `file ${i + 1}: meshes: outline area > 0 ${meshOk}/${c.meshes.length}`);
    const meshBox = c.meshes.filter((m) => m.box && m.floor);
    const meshAgree = meshBox.filter((m) => {
      const top = Math.max(...m.outline.flat().map((p) => p.z), ...m.points.map((p) => p.z));
      return near(m.box!.max.z, level(m.floor) + m.level + top, 1e-3) && near(m.box!.min.z, level(m.floor) + m.level - m.skirt, 1e-3);
    }).length;
    check(meshAgree >= 0.9 * meshBox.length, `file ${i + 1}: meshes: cached boxes agree with level, heights and skirt ${meshAgree}/${meshBox.length}`);

    // morphs and shells
    const nv = (m: { positions: Float64Array }): number => m.positions.length / 3;
    const morphOk = c.morphs.filter((m) => m.positions.every((v) => Number.isFinite(v) && Math.abs(v) < 1e6) && m.triangles.length + m.edges.length > 0 && m.triangles.every((t) => t < nv(m)) && m.edges.every((e) => e < nv(m))).length;
    const edgeOnly = c.morphs.filter((m) => m.triangles.length === 0).length;
    const failedPg = c.morphs.reduce((t, m) => t + m.failedPolygons, 0);
    check(morphOk === c.morphs.length && failedPg === 0, `file ${i + 1}: morphs: finite positions, triangles or edges ${morphOk}/${c.morphs.length} (edges only: ${edgeOnly}), untriangulated polygons ${failedPg}`);
    const shellOk = c.shells.filter((s) => s.thickness > 0 && s.matrix !== null).length;
    check(shellOk === c.shells.length, `file ${i + 1}: shells: thickness and placement ${shellOk}/${c.shells.length}`);
  }
  console.log(`\nall files: ${[...totals].map(([k, [ok, all]]) => `${k} ${ok}/${all}`).join(", ")}`);
}

{
  // an opening's outline from its anchor along its axes: a wall hole by its top's middle, a pipe by its middle, one of its own outline
  const op = (extra: Partial<Opening>): Opening => ({ guid: "o", id: "O", floor: null, story: 0, layer: 1, version: 27, host: null, database: null, shape: 1, width: 1, height: 2, anchor: 2, origin: { x: 3, y: 0, z: 2 }, axisX: { x: 1, y: 0, z: 0 }, axisY: { x: 0, y: 0, z: 1 }, extrusion: { x: 0, y: 1, z: 0 }, polygon: null, ...extra });
  const box = (pts: { x: number; y: number; z: number }[] | null, k: "x" | "y" | "z") => (pts ? [Math.min(...pts.map((p) => p[k])), Math.max(...pts.map((p) => p[k]))].map((v) => +v.toFixed(6)).join("..") : "none");
  const hole = openingOutline(op({}));
  check(box(hole, "x") === "2.5..3.5" && box(hole, "z") === "0..2", `a wall hole placed by its top's middle hangs from there (x ${box(hole, "x")}, z ${box(hole, "z")})`);
  const pipe = openingOutline(op({ shape: 2, anchor: 1, width: 0.2, height: 0.2, origin: { x: 1, y: 1, z: 0 }, axisY: { x: 0, y: 1, z: 0 }, extrusion: { x: 0, y: 0, z: 1 } }));
  check(pipe?.length === 24 && box(pipe, "x") === "0.9..1.1" && box(pipe, "y") === "0.9..1.1", `a round opening placed by its middle is a circle round it (x ${box(pipe, "x")}, y ${box(pipe, "y")})`);
  const own = openingOutline(op({ shape: 3, anchor: 1, polygon: { contours: [[{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 0, y: 1 }]], arcs: [], vertexIds: [[1, 2, 3]] } }));
  check(own?.length === 3 && box(own, "x") === "2..4" && box(own, "z") === "1..3", `an opening's own outline is drawn about its origin (x ${box(own, "x")}, z ${box(own, "z")})`);
  check(openingOutline(op({ width: 0 })) === null, "an opening of no size has no outline");
}

// ---- Archicad 21 walls and slabs (no class GUID repeated; the framing is 21's) -----------------

/** An Archicad 21 element payload: class GUID, object header, the version word and length, the chain, then the header and body. */
function element21(cls: string, o: { version: number; layer: number; story: number; id: string; wall: boolean }, body: (w: Bytes, E: number) => void): Uint8Array {
  const w = new Bytes().hex(cls);
  w.u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
  w.u16(o.version).u32(0);
  w.hex("0100010006000400030000");
  // the element header: flags, layer (u16), story (i16), 8 zeros, 01 00 and an i32, the serial
  w.u8(7).u16(o.layer).u16(o.story & 0xffff).zeros(8).attr(0).u32(99);
  if (o.wall) w.u16(1).u32(0).u16(1).u32(0);
  w.str(o.id);
  const E = w.length;
  body(w, E);
  w.patchU32(35, w.length - 39);
  w.patchU32(41, w.length - 45);
  const links = new Bytes().u16(1);
  for (const [tag, type, targets] of [[0x12, LINK.floor, [FLOOR]] as const]) {
    links.u8(tag).hex(type);
    for (const t of targets) links.hex(t);
  }
  links.u8(0);
  return w.u32(links.length).put(links).data();
}

{
  // a wall as Archicad 21 writes it (the walls of the public archive): its reference line (begin, end), six
  // i32, three u16 surfaces with three flags, thickness and end thickness, height and bottom offset, the
  // straight profile and its slant angles
  const wall = element21(CLASS.wall, { version: 0x020d, layer: 33, story: 1, id: "W21-1", wall: true }, (w, E) => {
    w.f64(3).f64(4).f64(3).f64(9);
    w.to(E, 0x20).i32(-1).i32(-1).i32(1).i32(1).i32(3).i32(3);
    w.to(E, 0x38).u16(92).u16(2).u16(133).u8(1).u8(0).u8(1);
    w.to(E, 0x41).f64(0.4).f64(0.4);
    w.to(E, 0x85).f64(0.225).f64(0.3);
    w.to(E, 0xa0).u16(0).f64(0.873).f64(1.571).zeros(16);
  });
  const got = internals.readWall(obj(GUID(0x31), wall), new Map());
  check(internals.frameOf(wall)?.version === 21, "Archicad 21 walls: framed by the version word and length, with no class GUID repeated");
  check(got.id === "W21-1" && got.layer === 33 && got.story === 1 && got.floor === FLOOR, "Archicad 21 wall: ID, layer, the header's story index and the EDB::Floor link");
  check(near(got.begin.x, 3) && near(got.begin.y, 4) && near(got.end.x, 3) && near(got.end.y, 9), "Archicad 21 wall: reference line ends at E and E+16");
  check(near(got.thickness, 0.4) && near(got.endThickness, 0.4) && near(got.height, 0.225) && near(got.bottomOffset, 0.3), "Archicad 21 wall: thickness at E+0x41, height at E+0x85, bottom offset at E+0x8d");
  check(got.surfaces.map((x) => x.index).join("/") === "92/2/133" && got.surfaces.map((x) => x.overridden).join("/") === "true/false/true", "Archicad 21 wall: u16 surfaces at E+0x38 with their flags at E+0x3e");
  check(got.profileType === 0 && near(got.slantAlpha, 0.873) && near(got.slantBeta, 1.571) && got.arcAngle === 0 && got.footprint === null, "Archicad 21 wall: straight profile, slant angles at E+0xa0..0xaa, no footprint");
  check(near(got.faces.outside, 0.2) && near(got.faces.insideBegin, -0.2), "Archicad 21 wall: reference line taken as the centre (faces at ±half the thickness)");
  // a wall with no counter and gable lists (a slab's framing) is refused, not read with the wrong fields
  const bare = element21(CLASS.wall, { version: 0x020d, layer: 2, story: 0, id: "W21-3", wall: false }, (w, E) => {
    w.f64(0).f64(0).f64(5).f64(0);
    w.to(E, 0x41).f64(0.1).f64(0.1);
  });
  let refused = false;
  try {
    internals.readWall(obj(GUID(0x31), bare), new Map());
  } catch {
    refused = true;
  }
  check(refused, "Archicad 21 wall without its two lists is refused");
}

{
  // a slab as Archicad 21 writes it: the level above its story, the reference plane, the offset, the thickness
  // (E+0x11), and the outline; no counter or gable list, so its ID sits where the wall's counter does
  const slab = element21(CLASS.slab, { version: 0x010c, layer: 4, story: 1, id: "S21-1", wall: false }, (w) => {
    w.f64(0.3).u8(0).f64(0).f64(0.3);
    w.zeros(8);
    w.put(polygon([rect(0, 0, 21, 9)]));
    w.zeros(8);
  });
  const c = readConstruction(new Map([[CLASS.slab, [obj(GUID(0x32), slab)]]]));
  const s = c.slabs[0];
  check(c.problems["Ceil"] === undefined && s !== undefined && s.id === "S21-1" && s.layer === 4 && s.story === 1, "Archicad 21 slab: ID, layer and story from the header");
  check(!!s && near(s.level, 0.3) && near(s.thickness, 0.3) && near(s.top, 0.3) && near(s.offsetFromTop, 0), "Archicad 21 slab: level at E, offset at E+9, thickness at E+0x11");
  check(!!s && s.outline.contours.length === 1 && near(polygonArea(s.outline), 189), "Archicad 21 slab: the outline is the first Polygon2D after E+0x19 (21 by 9)");
}

{
  // a curtain wall as Archicad 21 frames it (2026-12-08): no class GUID repeated, the first section's length at 35,
  // flags at 39 and two 01 00 tags, then 06 00 04 00 03 00 00 (the data at 52); its header: layer 53 at 53, story 0
  // at 55, 01 00 and a u32 at 65, the serial at 71, the ID at 75. A frame's chain has one more 01 00 (its data at 54).
  const CURTAIN_WALL = "17c853c655a84644aef424efb46271aa";
  const CW_FRAME = "bd19ff350a0a374289b8536f4b5d0d75";
  const wall = new Bytes().hex(CURTAIN_WALL).u8(2).u8(0).u8(0).u32(1).zeros(4).u32(7).zeros(4).u32(0);
  wall.u8(7).u8(0).u16(1).u16(1).u16(6).u16(4).u16(3).u8(0);
  const at = wall.length;
  wall.u8(7).u16(53).u16(0).zeros(8).u8(1).u8(0).u32(0).u32(0x12b4).str("CW-007");
  const E = wall.length;
  wall.patchU32(35, E - 39);
  const framed = internals.frameCurtain21(wall.data());
  check(!!framed && framed.version === 21 && framed.at === at && framed.at === 52 && framed.end === E, "Archicad 21 curtain wall: framed by the length at 35 and the 04 00 03 00 00 end of its chain (data at 52)");
  const h = internals.curtainHeader21(wall.data(), at);
  check(h.layer === 53 && h.story === 0 && h.id === "CW-007" && h.end === E, "Archicad 21 curtain wall header: layer, story and the ID at 75");
  // a frame: flags 04 00, three 01 00 tags, then the same end, its data at 54
  const frame = new Bytes().hex(CW_FRAME).u8(2).u8(0).u8(0).u32(1).zeros(4).u32(7).zeros(4).u32(0);
  frame.u8(4).u8(0).u16(1).u16(1).u16(1).u16(6).u16(4).u16(3).u8(0);
  frame.zeros(40).f64(0.025).f64(0.025).f64(0.035).f64(0.065).f64(12.5).zeros(4).u32(1).zeros(6).f64(0).f64(0).f64(0).f64(0).f64(0).f64(0.05).u8(1);
  frame.patchU32(35, frame.length - 39);
  const fr = internals.frameCurtain21(frame.data());
  check(!!fr && fr.at === 54 && fr.end === frame.length, "Archicad 21 frame: framed with its data at 54 (three 01 00 tags before the 06 00 end)");
  // an object without the chain's end is not framed here
  const bare = new Bytes().hex(CURTAIN_WALL).u8(2).u8(0).u8(0).u32(1).zeros(4).u32(7).zeros(4).u32(0).u8(7).u8(0).zeros(60);
  bare.patchU32(35, bare.length - 39);
  check(internals.frameCurtain21(bare.data()) === null, "Archicad 21 curtain wall framing: an object with no 04 00 03 00 00 end is not framed");
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
