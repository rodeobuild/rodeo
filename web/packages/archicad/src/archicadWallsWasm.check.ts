// Checks archicad.wasm's construction.rs (the first half of construction.ts: readWall, readWall21, readSlab, readSlab21,
// readRoof and the helpers they read) against the TypeScript, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadWallsWasm.check.ts </dev/null
// Made-up payloads for every layout (Archicad 21, 25, 27, 28, 29) built with construction.check.ts's writers (copied here:
// they are not exported), read as they are, cut short and with bytes changed. Seeded made-up inputs for the helpers
// (polygonAt, edgesAt, arcCentre, flattenPolygon, wallTop, roofUndersideAt, findPolygon, shellBase, overridable, boxAt,
// wallBlock41, frameOf, linksOf, headerOf, frameCurtain21) with NaN, infinities and degenerate polygons. Every wall,
// slab and roof object of every public project under ~/Desktop/openvwx-scratch/version-samples/pln and .../plan (recursively,
// never committed) as read; on the projects under 20 MB, also cut short at many points and with bytes changed. Timed:
// readWall over every wall of the largest project, module against TypeScript.
// `npx tsx scripts/rust.ts check` makes sure archicad.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import {
  arcCentre,
  boxAt,
  edgesAt,
  findPolygon,
  flattenPolygon,
  frameOf,
  headerOf,
  internals,
  linksOf,
  overridable,
  polygonAt,
  readRoof,
  readSlab,
  readSlab21,
  readWall,
  readWall21,
  roofUndersideAt,
  shellBase,
  wallBlock41,
  wallTop,
  type Point2,
  type Polygon,
  type Wall,
} from "./construction.ts";
import { hex, objectsInFile, type ArchicadObject } from "./objects.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `archicad.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const { CLASS, LINK } = internals;

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${e.message}` };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
let errorsBoth = 0;
function same(label: string, ts: () => unknown, rust: () => unknown): void {
  compared++;
  const r = outcome(rust);
  const t = outcome(ts);
  if ("error" in t && "error" in r) errorsBoth++;
  const d = differ(r, t);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

// ---- made-up writers (construction.check.ts's, copied) -------------------------------------------------------------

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

const GUID = (n: number): string => n.toString(16).padStart(2, "0").repeat(16);
const FLOOR = GUID(0xa1);
const TOP_FLOOR = GUID(0xa2);
const DOOR = GUID(0xd0);
const INDIRECTION = GUID(0xb1);
const PROFILE = GUID(0xc1);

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

/** An element payload: class GUID, object header, base-class chain, element header, `body(w)`, links. */
function element(cls: string, o: Opts, body: (w: Bytes) => void): Uint8Array {
  const w = new Bytes().hex(cls);
  w.u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
  if (o.version === 25) w.hex("0100010007000400820003000001");
  else w.hex(`010001000900${o.version === 29 ? "83" : "82"}0003000001`);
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

/** An Archicad 21 element payload: class GUID, object header, the version word and length, the chain, then the header and body. */
function element21(cls: string, o: { version: number; layer: number; story: number; id: string; wall: boolean }, body: (w: Bytes, E: number) => void): Uint8Array {
  const w = new Bytes().hex(cls);
  w.u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
  w.u16(o.version).u32(0);
  w.hex("0100010006000400030000");
  w.u8(7).u16(o.layer).u16(o.story & 0xffff).zeros(8).attr(0).u32(99);
  if (o.wall) w.u16(1).u32(0).u16(1).u32(0);
  w.str(o.id);
  const E = w.length;
  body(w, E);
  w.patchU32(35, w.length - 39);
  w.patchU32(41, w.length - 45);
  const links = new Bytes().u16(1);
  links.u8(0x12).hex(LINK.floor).hex(FLOOR);
  links.u8(0);
  return w.u32(links.length).put(links).data();
}

// ---- the bodies (construction.check.ts's) ----------------------------------------------------------------------

/** A wall's body from the reference line on (27 framing: the gable list, the flip byte, the footprint, the box). */
function wallBody27(t: number, off: number, gables: boolean) {
  return (w: Bytes): void => {
    const E = w.length;
    w.f64(1).f64(2).f64(6).f64(2);
    w.to(E, 0x38).attr(11).attr(12).attr(13).u8(1).u8(0).u8(0);
    w.f64(t).f64(t).to(E, 0x75).f64(0);
    w.to(E, 0x91).f64(-0.2).f64(2.8).f64(0.1);
    w.to(E, 0xb8).u16(0).f64(Math.PI / 2).f64(Math.PI / 2);
    w.to(E, 0xd5).attr(21).to(E, 0xe1).u16(2).attr(31);
    if (gables) w.u8(0).u32(0).attr(0);
    w.u8(0).i32(0).f64(off).zeros(3).u32(4);
    w.put(polygon([[{ x: 1, y: 2.1 }, { x: 1, y: 1.8 }, { x: 6, y: 1.8 }, { x: 6, y: 2.1 }]]));
    w.u32(0).f64(1).f64(1.8).f64(6).f64(2.1).f64(0.1).f64(2.9).zeros(25);
  };
}

/** The same wall with no footprint and a polygonal outline at E+0xcc (3 corners) before its fields. */
function wallBodyPolygonal(t: number): (w: Bytes) => void {
  return (w: Bytes): void => {
    const E = w.length;
    w.f64(1).f64(2).f64(6).f64(2);
    w.to(E, 0x38).attr(11).attr(12).attr(13).u8(1).u8(0).u8(0);
    w.f64(t).f64(t).to(E, 0x75).f64(0);
    w.to(E, 0x91).f64(0).f64(2.8).f64(0.1);
    w.to(E, 0xb8).u16(0).f64(Math.PI / 2).f64(Math.PI / 2);
    w.to(E, 0xcc).u8(3).u32(3);
    w.put(polygon([rect(1, 2, 5, 0.3)]));
    w.u8(0).u16(0);
    w.hex("03000200020002000100");
    w.zeros(3).attr(21).u16(1).attr(31);
    w.u8(0).u32(0).u8(0).i32(0).f64(0.1).zeros(3).u32(0).zeros(77);
  };
}

/** Archicad 28's wall: its block before the header (no second gable list), a cached box. */
function wallBody28(t: number, off: number) {
  return (w: Bytes): void => {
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
}

/** Archicad 21's wall (its fields as the walls of the public archive have them). */
function wall21Body(w: Bytes, E: number): void {
  w.f64(3).f64(4).f64(3).f64(9);
  w.to(E, 0x20).i32(-1).i32(-1).i32(1).i32(1).i32(3).i32(3);
  w.to(E, 0x38).u16(92).u16(2).u16(133).u8(1).u8(0).u8(1);
  w.to(E, 0x41).f64(0.4).f64(0.4);
  w.to(E, 0x85).f64(0.225).f64(0.3);
  w.to(E, 0xa0).u16(0).f64(0.873).f64(1.571).zeros(16);
}

/** Archicad 21's slab: the level, the reference plane, the offset, the thickness, then the outline. */
function slab21Body(w: Bytes): void {
  w.f64(0.3).u8(3).f64(0).f64(0.3);
  w.put(polygon([rect(0, 0, 6, 4)]));
}

/** A slab (29): an outline with a hole and an arc, edge records, its box. */
function slabBody29(w: Bytes): void {
  const E = w.length;
  w.f64(-0.25).u8(3).f64(0.25).f64(0.25).surface(41, false, 29).surface(42, true, 29);
  const S = w.length;
  w.to(S, 0x1c).attr(51).to(S, 0x28).u16(1).attr(0);
  w.u8(1).u32(0x14).u32(0xe0).zeros(96).hex("010200");
  w.put(polygon([rect(0, 0, 4, 3), rect(1, 1, 1, 1)], [[0, 0, Math.PI / 2]]));
  w.u16(1).u16(1).u32(1).u32(101).u16(2).u16(1).f64(1.2).surface(43, true, 29).zeros(2);
  w.u16(2).u16(1).f64(Math.PI / 2).surface(44, false, 29).zeros(2);
  w.zeros(5).f64(0).f64(-1).f64(4).f64(3).f64(-0.25).f64(0).u8(1);
  void E;
}

/** A roof (25 framing: a sloped plane); `side` is the i16 before the outline. */
function roofBody25(side: number) {
  return (w: Bytes): void => {
    w.u8(0).f64(0.2).surface(61, false, 25).surface(62, false, 25).attr(1).attr(1).u16(0x20).u16(2).u16(2).u16(2).attr(71).zeros(6).u16(2).attr(72).zeros(2);
    const o = w.length;
    w.f64(0).f64(5).zeros(4).u16(1).f64(0).f64(1).f64(-1).f64(0);
    w.to(o, 131).f64(2.5).u8(0).f64(30).f64(0).f64(10).f64(0).f64(0).u16(side & 0xffff).u16(2);
    w.put(polygon([rect(-6, 0, 6, 10)]));
    w.u16(1).u16(1).u32(0).u16(2).u16(1).f64(Math.PI / 2).surface(63, false, 25).zeros(2);
  };
}

/** A made-up payload, its class, and the GUID the check reads it under. */
interface Made {
  readonly name: string;
  readonly data: Uint8Array;
  readonly guid: string;
  readonly kind: "wall" | "slab" | "roof";
}

const made: Made[] = [];
const add = (name: string, kind: Made["kind"], data: Uint8Array): void => {
  made.push({ name, kind, data, guid: GUID(0x40 + made.length) });
};
const indirectionData = (() => {
  const ind = new Bytes().hex(CLASS.floorIndirection).u8(2).u16(0).u32(1).u32(0).u32(0).u32(0).u32(4).u32(0);
  const links = new Bytes().u16(1).u8(0x12).hex(LINK.indirectionFloor).hex(TOP_FLOOR).u8(0);
  ind.put(new Bytes().u32(links.length).put(links));
  return ind.data();
})();

// 27 and 25 walls: the header and footprint as construction.check.ts writes them; the top linked through the indirection, a door
add("wall 27", "wall", element(CLASS.wall, { version: 27, layer: 5, story: 1, id: "W-27", wall: true, links: [[0x11, LINK.topIndirection, [INDIRECTION]], [0x01, LINK.door, [DOOR]], [0x11, LINK.wallProfile, [PROFILE]]] }, wallBody27(0.3, 0.1, true)));
add("wall 27 no gables", "wall", element(CLASS.wall, { version: 27, layer: 5, story: 1, id: "W-27b", wall: true }, wallBody27(0.2, -0.1, false)));
add("wall 25", "wall", element(CLASS.wall, { version: 25, layer: 5, story: 1, id: "W-25", wall: true }, wallBody27(0.3, 0.1, true)));
add("wall 25 polygonal", "wall", element(CLASS.wall, { version: 25, layer: 5, story: 1, id: "W-25p", wall: true }, wallBodyPolygonal(0.25)));
add("wall 27 polygonal", "wall", element(CLASS.wall, { version: 27, layer: 5, story: 1, id: "W-27p", wall: true }, wallBodyPolygonal(0.25)));
add("wall 28", "wall", element(CLASS.wall, { version: 28, layer: 5, story: 1, id: "W-28", wall: true }, wallBody28(0.3, 0.1)));
add("wall 29", "wall", element(CLASS.wall, { version: 29, layer: 5, story: 1, id: "W-29", wall: true }, wallBody27(0.3, 0.1, true)));
add("wall 29 extra", "wall", element(CLASS.wall, { version: 29, layer: 5, story: 1, id: "W-29x", wall: true, extra29: 8 }, wallBody28(0.3, 0.1)));
add("wall 21", "wall", element21(CLASS.wall, { version: 0x020d, layer: 33, story: 1, id: "W21-1", wall: true }, wall21Body));
add("slab 21", "slab", element21(CLASS.slab, { version: 0x010c, layer: 4, story: 1, id: "S21-1", wall: false }, (w) => slab21Body(w)));
add("slab 29", "slab", element(CLASS.slab, { version: 29, layer: 3, story: 0, id: "S-1" }, slabBody29));
add("roof 25 left", "roof", element(CLASS.roof, { version: 25, layer: 2, story: 1, id: "R-1" }, roofBody25(-1)));
add("roof 25 right", "roof", element(CLASS.roof, { version: 25, layer: 2, story: 1, id: "R-2" }, roofBody25(1)));
add("roof 29", "roof", element(CLASS.roof, { version: 29, layer: 2, story: 1, id: "R-3", extra29: 8 }, roofBody25(-1)));

/** A plane a wall is cropped to, as 25 to 28 keep it and as 29 and 30 do (12 bytes more). */
const cropData = (version: 27 | 29, v: readonly number[]): Uint8Array => {
  const w = new Bytes().hex(CLASS.wallCrop).u8(2).u16(0).u32(7).u32(0).u32(1234).u32(0).u32(0);
  w.hex(`0200${version === 29 ? "83" : "82"}0003000001`).hex(CLASS.wallCrop).u16(3).u16(2).u16(2).u16(1);
  if (version === 29) w.zeros(12);
  for (const x of v) w.f64(x);
  w.hex("000001000000000002013b000000011f00").f64(1e35).f64(1e35).f64(-1e35).f64(-1e35).zeros(40);
  w.patchU32(35, w.length - 39);
  return w.data();
};
const CROPS: readonly [string, Uint8Array][] = [
  [GUID(0xc1), cropData(27, [0, -0.6, 0.8, 3.5, 0, 0, 0, 0])],
  [GUID(0xc2), cropData(29, [-0.6, 0, 0.8, 2.5, -1.5, 8.5, 1, 3.3140642504808324e-16])],
  [GUID(0xc3), cropData(27, [0.6, 0, 0.8, 7.5, -21, 0, -1, 0])],
  [GUID(0xc4), cropData(27, [0, 0, -1, 3, 0, 0, 0, 0])],
];
add("wall 27 cropped", "wall", element(CLASS.wall, { version: 27, layer: 5, story: 1, id: "W-27c", wall: true, gables: [DOOR, ...CROPS.map(([g]) => g)] }, wallBody27(0.3, 0.1, true)));

/** The file's objects by GUID for the made-up payloads: the floor indirection their top links to, and the crops. */
const allMade = new Map<string, ArchicadObject>([[INDIRECTION, indirectionData] as const, ...CROPS].map(([guid, data]) => [guid, { guid, data }]));

// ---- the readers on the made-up payloads ---------------------------------------------------------------------------

/** The byGuid map a payload needs: the objects its topIndirection and wallProfile links name, from the file's objects. */
function linkedObjects(data: Uint8Array, all: ReadonlyMap<string, ArchicadObject>): [string, Uint8Array][] {
  const out: [string, Uint8Array][] = [];
  for (const l of linksOf(data)) {
    if (l.type !== LINK.topIndirection && l.type !== LINK.wallProfile) continue;
    for (const t of l.targets) {
      const o = all.get(t);
      if (o) out.push([t, o.data]);
    }
  }
  for (const [guid, o] of all) if (hex(o.data, 0, 16) === CLASS.wallCrop) out.push([guid, o.data]);
  return out;
}

function byGuidOf(pairs: readonly [string, Uint8Array][]): Map<string, ArchicadObject> {
  return new Map(pairs.map(([g, d]): [string, ArchicadObject] => [g, { guid: g, data: d }]));
}

/** The reader of a kind, in TypeScript and in the module, on one object: the module gets the payload, the guid and the linked objects. */
function readBoth(kind: Made["kind"], guid: string, data: Uint8Array, all: ReadonlyMap<string, ArchicadObject>, label: string): void {
  const obj: ArchicadObject = { guid, data };
  const pairs = linkedObjects(data, all);
  if (kind === "wall") {
    same(`${label} readWall`, () => readWall(obj, byGuidOf(pairs)), () => wasm.strict(140, [data, guid, pairs]));
    same(`${label} readWall21 (after headerOf)`, () => readWall21(obj, headerOf(data, true), byGuidOf(pairs)), () => wasm.strict(141, [data, guid, pairs]));
  } else if (kind === "slab") {
    same(`${label} readSlab`, () => readSlab(obj), () => wasm.strict(142, [data, guid]));
    same(`${label} readSlab21 (after headerOf)`, () => readSlab21(obj, headerOf(data, false, true)), () => wasm.strict(143, [data, guid]));
  } else {
    same(`${label} readRoof`, () => readRoof(obj), () => wasm.strict(144, [data, guid]));
  }
  // the header reads of the same payload
  same(`${label} headerOf`, () => headerOf(data, kind === "wall", kind === "slab"), () => wasm.strict(145, [data, kind === "wall", kind === "slab"]));
}

for (const m of made) readBoth(m.kind, m.guid, m.data, allMade, m.name);
// which made-up payloads read at all (each as its own kind, by both): the layouts the readers take
for (const m of made) {
  const obj: ArchicadObject = { guid: m.guid, data: m.data };
  const pairs = byGuidOf(linkedObjects(m.data, allMade));
  const r = outcome(() => (m.kind === "wall" ? readWall(obj, pairs) : m.kind === "slab" ? readSlab(obj) : readRoof(obj)));
  console.log(`     ${m.name}: ${"value" in r ? "reads" : `refused (${r.error})`}`);
}
const layoutsRead = (name: string): boolean => {
  const m = made.find((x) => x.name === name)!;
  return "value" in outcome(() => (m.kind === "wall" ? readWall({ guid: m.guid, data: m.data }, byGuidOf(linkedObjects(m.data, allMade))) : m.kind === "slab" ? readSlab({ guid: m.guid, data: m.data }) : readRoof({ guid: m.guid, data: m.data })));
};
for (const name of ["wall 21", "wall 25", "wall 27", "wall 28", "wall 29 extra", "slab 21", "slab 29", "roof 25 left", "roof 25 right"]) check(layoutsRead(name), `made-up ${name} reads`);

// the made-up payloads cut short and with bytes changed (every cut point up to 480 bytes, then a sample of points)
let seed = 2612;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

for (const m of made) {
  const cuts = new Set<number>();
  for (let k = 0; k < Math.min(m.data.length, 480); k++) cuts.add(k);
  for (let k = 0; k < 40; k++) cuts.add(int(m.data.length));
  for (const k of cuts) readBoth(m.kind, m.guid, m.data.subarray(0, k), allMade, `${m.name} cut ${k}`);
  for (let f = 0; f < 60; f++) {
    const flipped = new Uint8Array(m.data);
    for (let x = 0; x < 1 + int(4); x++) flipped[int(flipped.length)] = pick([0, 1, 2, 3, 4, 0x80, 0xff, int(256)]);
    readBoth(m.kind, m.guid, flipped, allMade, `${m.name} flip ${f}`);
  }
}
// a wall cropped by planes cut short and with bytes changed
{
  const wall = made.find((m) => m.name === "wall 27 cropped")!;
  check(readWall(wall, byGuidOf(CROPS)).crops.length === 3, "a wall's crops: its three planes, not the one that looks down");
  for (const [guid, data] of CROPS)
    for (let k = 0; k < 400; k++) {
      const changed = k < data.length ? data.slice(0, k) : new Uint8Array(data);
      if (k >= data.length) for (let x = 0; x < 1 + int(3); x++) changed[39 + int(changed.length - 39)] = pick([0, 1, 0x3f, 0x80, 0xbf, 0xf0, 0xff, int(256)]);
      const pairs = CROPS.map(([g, d]): [string, Uint8Array] => [g, g === guid ? changed : d]);
      same(`a crop changed ${k}`, () => readWall(wall, byGuidOf(pairs)), () => wasm.strict(140, [wall.data, wall.guid, pairs]));
    }
}
check(!firstDiff, `made-up payloads agree (${compared} comparisons)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the helpers on seeded made-up inputs --------------------------------------------------------------------------

const SPECIAL = [0, -0, 1, -1, 0.5, 2, 3, 1e-7, 1e7, -1e7, 1e300, -1e300, NaN, Infinity, -Infinity];
const num = (): number => (rand() < 0.3 ? pick(SPECIAL) : (rand() - 0.5) * 20);

/** Bytes with the values the layouts read: small counts, 02 01 polygon heads, the 0x1f/0x0f versions, zero runs. */
function madeUpBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = rand();
    b[i] = r < 0.25 ? pick([0, 1, 2, 3, 4, 6, 9, 0x1f, 0x0f, 0x82]) : r < 0.35 ? int(256) : r < 0.5 ? 0 : r < 0.6 ? 0xff : int(64);
  }
  return b;
}

const blob = madeUpBytes(6000);
for (let t = 0; t < 1200; t++) {
  const len = int(t % 3 === 0 ? 40 : 400);
  const start = int(blob.length - len);
  const d = blob.slice(start, start + len);
  const p = int(len + 10) - 4;
  const end = int(len + 10);
  same("polygonAt", () => polygonAt(d, p), () => wasm.strict(146, [d, p]));
  same("frameOf", () => frameOf(d), () => wasm.strict(147, [d]));
  same("linksOf", () => linksOf(d), () => wasm.strict(148, [d]));
  same("edgesAt", () => edgesAt(d, p, end), () => wasm.strict(149, [d, p, end]));
  const span = 1 + int(300);
  same("findPolygon", () => findPolygon(d, p, end, span), () => wasm.strict(154, [d, p, end, span]));
  same("overridable", () => overridable(d, p), () => wasm.strict(156, [d, p]));
  same("boxAt", () => boxAt(d, p), () => wasm.strict(157, [d, p]));
  same("wallBlock41", () => wallBlock41(d, p), () => wasm.strict(158, [d, p]));
  same("shellBase", () => shellBase(d, p), () => wasm.strict(155, [d, p]));
  same("frameCurtain21", () => internals.frameCurtain21(d), () => wasm.strict(159, [d]));
  const isWall = rand() < 0.5;
  const isSlab = rand() < 0.5;
  same("headerOf (random flags)", () => headerOf(d, isWall, isSlab), () => wasm.strict(145, [d, isWall, isSlab]));
}
check(!firstDiff, `helpers on made-up bytes agree (${compared} comparisons)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (let t = 0; t < 800; t++) {
  const contours: Point2[][] = Array.from({ length: 1 + int(2) }, () => Array.from({ length: int(5) }, () => ({ x: num(), y: num() })));
  // an arc's angle is a finite turn of under a few radians (a huge finite one would make flattenPolygon's loop run for minutes, in both)
  const turn = (): number => pick([0, -0, NaN, Infinity, -Infinity, (rand() - 0.5) * 6, Math.PI / 2, -Math.PI / 3]);
  const arcs = Array.from({ length: int(3) }, () => ({ contour: int(2), edge: int(5), angle: turn() }));
  const poly: Polygon = { contours, arcs, vertexIds: contours.map(() => []) };
  const step = pick([Math.PI / 18, Math.PI / 90, 0.7]);
  same("flattenPolygon", () => flattenPolygon(poly, step), () => wasm.strict(151, [contours.map((c) => c.map((q) => [q.x, q.y])), arcs.map((a) => [a.contour, a.edge, a.angle]), step]));
  const a = { x: num(), y: num() };
  const b = { x: num(), y: num() };
  const ang = turn();
  same("arcCentre", () => arcCentre(a, b, ang), () => wasm.strict(150, [a.x, a.y, b.x, b.y, ang]));
  // wallTop: the top and home floors (linked or not), levels missing or present
  const topFloor = pick([FLOOR, TOP_FLOOR, null]);
  const floor = pick([FLOOR, TOP_FLOOR, null]);
  const levels: [string, number][] = [];
  if (rand() < 0.7) levels.push([FLOOR, num()]);
  if (rand() < 0.7) levels.push([TOP_FLOOR, num()]);
  const topOffset = num();
  const bottomOffset = num();
  const height = num();
  const lv = new Map(levels);
  const fakeWall = { topFloor, floor, topOffset, bottomOffset, height } as unknown as Wall;
  same("wallTop", () => wallTop(fakeWall, (g) => lv.get(g)), () => wasm.strict(152, [topFloor, floor, topOffset, bottomOffset, height, levels]));
  const side = pick([1, -1]);
  const pb = { x: num(), y: num() };
  const pe = { x: num(), y: num() };
  const level = num();
  const slope = num();
  const x = num();
  const y = num();
  const roof = { pivot: { begin: pb, end: pe }, level, side, slope } as unknown as import("./construction.ts").Roof;
  same(`roofUndersideAt ${[pb.x, pb.y, pe.x, pe.y, level, side, slope, x, y].map(String)}`, () => roofUndersideAt(roof, x, y), () => wasm.strict(153, [pb.x, pb.y, pe.x, pe.y, level, side, slope, x, y]));
}
check(!firstDiff, `flattenPolygon, arcCentre, wallTop and roofUndersideAt agree on made-up values (${compared} comparisons)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the sample projects -------------------------------------------------------------------------------------------

const roots = process.env.ARCHICAD_SAMPLES
  ? [process.env.ARCHICAD_SAMPLES]
  : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln"), join(homedir(), "Desktop/openvwx-scratch/version-samples/plan")];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (!/\.(tsv|txt|zip|md)$/i.test(name) && name !== "READ") out.push(p);
  }
  return out;
}

const files = roots.flatMap(filesUnder).map((f) => ({ file: f, size: statSync(f).size }));
let largest = { file: "", size: 0 };
let sampled = 0;
let wallsRead = 0;
let slabsRead = 0;
let roofsRead = 0;
for (const { file, size } of files) {
  if (size > 1e9) continue;
  let objects: Map<string, ArchicadObject[]>;
  try {
    objects = objectsInFile(readFileSync(file));
  } catch (e) {
    // not an Archicad file (a Chief Architect .plan, say): counted, not checked
    console.log(`     skipped ${file.split("/").slice(-2).join("/")}: ${(e as Error).message}`);
    continue;
  }
  sampled++;
  if (size > largest.size) largest = { file, size };
  const all = new Map<string, ArchicadObject>();
  for (const list of objects.values()) for (const o of list) all.set(o.guid, o);
  const small = size < 20 * 1048576;
  for (const [cls, kind] of [
    [CLASS.wall, "wall"],
    [CLASS.slab, "slab"],
    [CLASS.roof, "roof"],
  ] as const) {
    const list = objects.get(cls) ?? [];
    list.forEach((o, index) => {
      if (kind === "wall") wallsRead++;
      else if (kind === "slab") slabsRead++;
      else roofsRead++;
      readBoth(kind, o.guid, o.data, all, `${file.split("/").slice(-2).join("/")} #${index}`);
      if (!small) return;
      const cuts = [0, 3, 39, 41, 47, 60, 80, Math.floor(o.data.length / 2), o.data.length - 1].filter((k) => k >= 0 && k < o.data.length);
      for (const k of cuts) readBoth(kind, o.guid, o.data.subarray(0, k), all, `cut ${kind}#${index}@${k}`);
      for (let f = 0; f < 3; f++) {
        const flipped = new Uint8Array(o.data);
        for (let x = 0; x < 3; x++) flipped[int(flipped.length)] ^= pick([1, 0x80, 0xff, 0x10]);
        readBoth(kind, o.guid, flipped, all, `flip ${kind}#${index}`);
      }
    });
  }
}
check(!firstDiff, `public samples agree: ${sampled} files, ${wallsRead} walls, ${slabsRead} slabs, ${roofsRead} roofs, ${compared} comparisons in all (${errorsBoth} refused the same way)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- timing: readWall over every wall of the largest project ------------------------------------------------------

if (largest.file) {
  const objects = objectsInFile(readFileSync(largest.file));
  const all = new Map<string, ArchicadObject>();
  for (const list of objects.values()) for (const o of list) all.set(o.guid, o);
  const walls = (objects.get(CLASS.wall) ?? []).map((o) => ({ o, pairs: linkedObjects(o.data, all) }));
  const ts = walls.map(({ o, pairs }) => ({ o, map: byGuidOf(pairs) }));
  // the second run of each (the first pays for compiling the code)
  const time = (f: () => unknown): number => {
    f();
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const name = largest.file.split("/").slice(-2).join("/");
  const size = `${(largest.size / 1048576).toFixed(0)} MB`;
  const tsMs = time(() => ts.forEach(({ o, map }) => outcome(() => readWall(o, map))));
  const rustMs = time(() => walls.forEach(({ o, pairs }) => outcome(() => wasm.strict(140, [o.data, o.guid, pairs]))));
  console.log(`time readWall over ${walls.length} walls of ${name} (${size}): TypeScript ${tsMs.toFixed(2)} ms, module ${rustMs.toFixed(2)} ms (each call's linked objects and payload copied in)`);
}

console.log(failures ? `\n${failures} failures` : "\nall ok");
if (failures) process.exit(1);
