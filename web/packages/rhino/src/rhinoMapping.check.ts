// Checks the hand reader of Rhino's texture mappings (rhinoMapping.ts) and its sphere evaluation. Run from web/:
//   npx tsx packages/rhino/src/rhinoMapping.check.ts
// Without a folder of public files, two .3dm files are built here from openNURBS' layout (a version 8 file with a
// sphere mapping's record and a version 2 object whose rendering attributes name it on the default channel; an
// archive 4 file with a cylinder record and a version 1 object at minor 7, which names it through the version 1 path),
// and the reader must return their records and channels exactly. The sphere evaluation is checked at four points
// by hand. With RHINO_SAMPLES naming the folder of openNURBS examples (version-samples/3dm), V4's example file is
// checked against its own render mesh: the texture coordinates Rhino cached on its brep faces, which the sphere
// mapping of its object gives at every corner off the poles (modulo whole turns, since Rhino unwraps a face across
// the seam) and at each pole in v only (its u there is whatever the neighbouring triangle carries). subd.3dm and
// subduv.3dm must each name their one record on the default channel, a sphere and a cylinder.

import fs from "node:fs";
import rhino3dm from "rhino3dm";
import type { Rhino } from "./read.ts";
import { faceNormal, followObject, MAPPING_TYPE, mappingCoords, placeMapping, readMappings, sphereUv, type TextureMappingRecord } from "./rhinoMapping.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

// ---- bytes built from openNURBS' layout ----

const i32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const i64 = (v: number): number[] => [...i32(v), ...i32(Math.floor(v / 2 ** 32))];
const f64 = (v: number): number[] => [...new Uint8Array(new Float64Array([v]).buffer)];
const CRC = 0x8000;
const SHORT = 0x80000000;

/** a uuid's 16 bytes, as openNURBS writes them (the first three fields little-endian) */
function uuidBytes(id: string): number[] {
  const hex = id.replace(/-/g, "");
  const out: number[] = [];
  const le = (s: string): number[] => {
    const b: number[] = [];
    for (let i = 0; i < s.length; i += 2) b.push(parseInt(s.slice(i, i + 2), 16));
    return b.reverse();
  };
  out.push(...le(hex.slice(0, 8)), ...le(hex.slice(8, 12)), ...le(hex.slice(12, 16)));
  for (let i = 16; i < 32; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

/** a count-prefixed UTF-16 string, the count including a closing null */
function wstring(s: string): number[] {
  if (!s) return i32(0);
  const units = [...s].map((c) => c.charCodeAt(0));
  units.push(0);
  const out = i32(units.length);
  for (const u of units) out.push(u & 255, u >> 8);
  return out;
}

/** a chunk: its code, its length (4 bytes before archive 50, 8 from), its body, and a 4-byte checksum when the CRC bit is set */
function chunk(code: number, body: number[], wide: boolean): number[] {
  const crc = (code & CRC) !== 0;
  const len = body.length + (crc ? 4 : 0);
  const head = [...i32(code >>> 0), ...(wide ? i64(len) : i32(len))];
  return [...head, ...body, ...(crc ? [0, 0, 0, 0] : [])];
}

/** a short chunk: its value sits where the length is */
function short(code: number, value: number, wide: boolean): number[] {
  return [...i32((code | SHORT) >>> 0), ...(wide ? i64(value) : i32(value))];
}

const END_OF_TABLE = [255, 255, 255, 255];
const NIL = "00000000-0000-0000-0000-000000000000";
const TEXTURE_MAPPING_CLASS = "32ec997a-c3bf-4ae5-ab19-fd572b8ad554";
const ANON = 0x40008000;

/** an ON_Object's class chunk: its class id, then its data (or a nil id for a null object) */
function classChunk(id: string, data: number[] | null, wide: boolean): number[] {
  const body = [...chunk(0x0002fffb, uuidBytes(id), wide), ...(data ? chunk(0x0002fffc, data, wide) : []), ...short(0x00027fff, 0, wide)];
  return chunk(0x00027ffa, body, wide);
}

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** a point through a row-major 4 × 4 transform */
const applyXform = (m: readonly number[], p: readonly number[]): number[] => [
  m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
  m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
  m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
];
const doubles = (values: number[]): number[] => values.flatMap(f64);

/** an ON_TextureMapping record (its class data is an anonymous chunk with two int versions) */
function textureRecord(o: { id: string; name: string; type: number; projection: number; pxyz: number[]; minor: number; wide: boolean }): number[] {
  const body = [
    ...i32(1),
    ...i32(o.minor),
    ...uuidBytes(o.id),
    ...i32(o.type),
    ...i32(o.projection),
    ...doubles(o.pxyz),
    ...doubles(identity),
    ...wstring(o.name),
    ...classChunk(NIL, null, o.wide), // no primitive: a planar, closest-point sphere or cylinder keeps none in these files
    ...(o.minor >= 1 ? [...i32(0), 0] : []), // texture space, capped
  ];
  return chunk(0x2000807a, classChunk(TEXTURE_MAPPING_CLASS, chunk(ANON, body, o.wide), o.wide), o.wide);
}

/** a file: the header, a texture mapping table with one record, then an object table with one object record */
function file(archive: number, opts: { record: number[]; object: number[] }): Uint8Array {
  const wide = archive >= 50;
  const texTable = chunkTable(0x10000025, [...opts.record, ...END_OF_TABLE], wide);
  const objRecord = chunk(0x20008070, chunk(0x02008072, opts.object, wide), wide);
  const objTable = chunkTable(0x10000013, [...objRecord, ...END_OF_TABLE], wide);
  const head = [...Array.from("3D Geometry File Format ").map((c) => c.charCodeAt(0)), ...Array.from(String(archive).padStart(8, " ")).map((c) => c.charCodeAt(0))];
  return new Uint8Array([...head, ...texTable, ...objTable]);
}

/** a table chunk: its code and length (no checksum), then its records */
function chunkTable(code: number, children: number[], wide: boolean): number[] {
  const len = children.length;
  return [...i32(code >>> 0), ...(wide ? i64(len) : i32(len)), ...children];
}

/** a version 2 object's attributes (Rhino 5 and later), with one mapping channel on the default channel */
function objectV2(id: string, mapping: string, wide: boolean): number[] {
  const rendering = chunk(ANON, [...i32(1), ...i32(3), ...i32(0), ...i32(1), ...mappingRef(mapping, wide)], wide);
  return [0x21, ...uuidBytes(id), ...i32(0), 5, ...rendering, 0];
}

/** an ON_MappingRef with one channel, which takes the object's custom mapping at the identity transform */
function mappingRef(mapping: string, wide: boolean): number[] {
  const channel = chunk(ANON, [...i32(1), ...i32(1), ...i32(1), ...uuidBytes(mapping), ...doubles(identity)], wide);
  return chunk(ANON, [...i32(1), ...i32(0), ...uuidBytes("4f793ad6-60ce-4aaf-8a7e-6e36c752486c"), ...i32(1), ...channel], wide);
}

/** a version 1 object at minor 7 (archives 2 to 4): its fields up to the rendering attributes, which name the mapping */
function objectV1(id: string, mapping: string, wide: boolean): number[] {
  const rendering = chunk(ANON, [...i32(1), ...i32(1), ...i32(0), ...i32(1), ...mappingRef(mapping, wide)], wide);
  return [
    0x17,
    ...uuidBytes(id),
    ...i32(0), // layer
    ...i32(-1), // render material
    ...i32(0), // colour
    ...new Array(20).fill(0), // an old line style: two shorts and two doubles
    ...i32(1), // wire density
    0, 0, 0, 0, // mode and the colour, linetype and material sources
    ...wstring(""), // name
    ...wstring(""), // url
    ...i32(0), // groups (minor 1)
    1, // visible (minor 2)
    ...i32(0), // display material refs (minor 3)
    ...i32(0), 0, ...i32(0), 0, ...f64(0), // decoration, plot colour source, plot colour, plot weight source, plot weight (minor 4)
    ...i32(-1), // linetype (minor 5)
    0, // space (minor 6)
    ...i32(0), // display material refs (minor 6)
    ...rendering, // minor 7
  ];
}

const SPHERE_ID = "7d1dbd9d-3b01-4aa7-9009-c944fb8bc654";
const CYLINDER_ID = "e4f1d755-6868-4f4a-a55b-015038ca561c";
const OBJ_V2 = "41dea47a-f9b2-458a-9b6b-0dab34925f39";
const OBJ_V1 = "5a7db024-484c-4c3f-8126-1bc8ddfdded4";
// a sphere mapping's frame: a scale of 1/2 and a centre at (1, 2, 3)
const SPHERE_PXYZ = [0.5, 0, 0, -0.5, 0, 0.5, 0, -1, 0, 0, 0.5, -1.5, 0, 0, 0, 1];

// archive 80: a sphere record with texture space, and a version 2 object naming it
const v8 = file(80, { record: textureRecord({ id: SPHERE_ID, name: "built sphere", type: MAPPING_TYPE.sphere, projection: 1, pxyz: SPHERE_PXYZ, minor: 1, wide: true }), object: objectV2(OBJ_V2, SPHERE_ID, true) });
const m8 = readMappings(v8);
const r8 = m8?.records.get(SPHERE_ID);
check(!!r8 && r8.type === MAPPING_TYPE.sphere && r8.projection === 1 && r8.name === "built sphere", "archive 80 built file: the sphere record reads as a sphere, closest point, named");
check(!!r8 && r8.textureSpace === 0 && r8.capped === false && r8.primitive === null, "archive 80 built file: its version 1.1 texture space and capped flag read, and no primitive");
check(!!r8 && r8.pxyz.every((v, i) => near(v, SPHERE_PXYZ[i])) && r8.uvw.every((v, i) => near(v, identity[i])), "archive 80 built file: its frame and placement come back as written");
const ch8 = m8?.channels.get(OBJ_V2);
check(!!ch8 && ch8.length === 1 && ch8[0].channel === 1 && ch8[0].mapping === SPHERE_ID && ch8[0].xform?.every((v, i) => near(v, identity[i])) === true, "archive 80 built file: the version 2 object names the sphere on channel 1 with the identity transform");

// archive 4: a cylinder record (version 1.0, no texture space) and a version 1 object at minor 7 naming it
const v4 = file(4, { record: textureRecord({ id: CYLINDER_ID, name: "", type: MAPPING_TYPE.cylinder, projection: 1, pxyz: identity, minor: 0, wide: false }), object: objectV1(OBJ_V1, CYLINDER_ID, false) });
const m4 = readMappings(v4);
const r4 = m4?.records.get(CYLINDER_ID);
check(!!r4 && r4.type === MAPPING_TYPE.cylinder && r4.textureSpace === null && r4.capped === null, "archive 4 built file: a version 1.0 cylinder record reads, with no texture space");
const ch4 = m4?.channels.get(OBJ_V1);
check(!!ch4 && ch4.length === 1 && ch4[0].channel === 1 && ch4[0].mapping === CYLINDER_ID, "archive 4 built file: the version 1 object at minor 7 names the cylinder through its rendering attributes");

// a record whose class is nil is not a mapping, and a file that isn't Rhino gives nothing
const nilRecord = chunk(0x2000807a, classChunk(NIL, chunk(ANON, [...i32(1), ...i32(1)], true), true), true);
const v8nil = file(80, { record: nilRecord, object: objectV2(OBJ_V2, SPHERE_ID, true) });
check((readMappings(v8nil)?.records.size ?? -1) === 0, "a built file whose record has no mapping class reads no records");
check(readMappings(new TextEncoder().encode("not a rhino file, just some text to be read past it safely")) === null, "bytes that aren't a 3DM file read as null");

// the sphere evaluation at four points, with the identity frame (and so world points are the mapping's own)
const unit: TextureMappingRecord = { id: "", name: "", type: MAPPING_TYPE.sphere, projection: 1, pxyz: identity, uvw: identity, primitive: null, textureSpace: null, capped: null };
const at = (p: [number, number, number]) => sphereUv(unit, p);
const pt = (got: [number, number] | null, u: number, v: number, tol = 1e-12) => !!got && near(got[0], u, tol) && near(got[1], v, tol);
check(pt(at([1, 0, 0]), 0, 0.5), "sphere at (1, 0, 0) is (0, 0.5): longitude 0, latitude 0");
check(pt(at([0, 0, 1]), 0, 1), "sphere at the north pole (0, 0, 1) is (0, 1)");
check(pt(at([-1, 0, 0]), 0.5, 0.5), "sphere at (-1, 0, 0) is (0.5, 0.5): longitude pi");
check(pt(at([0, -1, 0]), 0.75, 0.5), "sphere at (0, -1, 0) is (0.75, 0.5): longitude -pi/2 wraps to 0.75");
check(sphereUv({ ...unit, type: MAPPING_TYPE.cylinder }, [1, 0, 0]) === null, "sphereUv leaves a cylinder mapping out (null)");
check(sphereUv({ ...unit, projection: 2 }, [1, 0, 0]) === null, "a ray-projected sphere is not evaluated (null)");

// ---- the box, cylinder and planar evaluations, worked out by hand from ON_TextureMapping's formulas (opennurbs_material.cpp):
// EvaluateBoxMapping, EvaluateCylinderMapping and EvaluatePlaneMapping, closest-point projection. The expected values
// are the formulas' own arithmetic, and each case names the branch it takes.
const mapped = (r: TextureMappingRecord, p: number[], n: number[]) => {
  const c = mappingCoords(r, p, n);
  return c ? placeMapping(r, c) : null;
};
const mk = (o: Partial<TextureMappingRecord>): TextureMappingRecord => ({ id: "", name: "", type: MAPPING_TYPE.box, projection: 1, pxyz: identity, uvw: identity, primitive: null, textureSpace: 0, capped: false, ...o });
const boxU = mk({});
const boxDiv = mk({ textureSpace: 1 });
const boxCap = mk({ capped: true });
const boxCapDiv = mk({ capped: true, textureSpace: 1 });
const cylU = mk({ type: MAPPING_TYPE.cylinder });
const cylCap = mk({ type: MAPPING_TYPE.cylinder, capped: true });
const cylCapDiv = mk({ type: MAPPING_TYPE.cylinder, capped: true, textureSpace: 1 });
const cylDiv = mk({ type: MAPPING_TYPE.cylinder, textureSpace: 1 });
const plane = mk({ type: MAPPING_TYPE.plane });
const X = [1, 0, 0];
const Y = [0, 1, 0];
const Z = [0, 0, 1];
const negX = [-1, 0, 0];
const negY = [0, -1, 0];
const negZ = [0, 0, -1];

// box, uncapped, single: the side is the nearest axis's face, and the normal picks it at a corner or an edge
check(pt(mapped(boxU, [1, 0, 0], X), 0.5, 0.5), "box uncapped: the centre of the +x face is (0.5, 0.5)");
check(pt(mapped(boxU, [1, 0.5, 0], X), 0.75, 0.5), "box uncapped: (1, 0.5, 0) on the +x face, u runs with y: (0.75, 0.5)");
check(pt(mapped(boxU, negX, negX), 0.5, 0.5), "box uncapped: the centre of the -x face is (0.5, 0.5)");
check(pt(mapped(boxU, [0.2, 1, 0.4], Y), 0.4, 0.7), "box uncapped: (0.2, 1, 0.4) on the +y face takes u from -x: (0.4, 0.7)");
check(pt(mapped(boxU, [1, 1, 1], X), 1, 1), "box uncapped: the corner (1, 1, 1) takes the +x side from its normal: (1, 1)");
check(pt(mapped(boxU, [1, 1, 1], Y), 0, 1), "box uncapped: the same corner with a +y normal takes the +y side: (0, 1)");
check(pt(mapped(boxU, [0, 0, 3], [0, 0, 1]), 0.5, 2), "box uncapped: a point off the cube is not clamped: (0.5, 2)");
// box, divided: each side gets a strip of the texture, 1/4 uncapped, by its shift (+x 1, -x 3, +y 2, -y 0)
check(pt(mapped(boxDiv, [1, 0, 0], X), 0.375, 0.5), "box divided uncapped: +x centre in strip 1: (0.375, 0.5)");
check(pt(mapped(boxDiv, negX, negX), 0.875, 0.5), "box divided uncapped: -x centre in strip 3: (0.875, 0.5)");
check(pt(mapped(boxDiv, [0, 1, 0], Y), 0.625, 0.5), "box divided uncapped: +y centre in strip 2: (0.625, 0.5)");
check(pt(mapped(boxDiv, negY, negY), 0.125, 0.5), "box divided uncapped: -y centre in strip 0: (0.125, 0.5)");
// box, capped: the top and bottom are sides too (z), and divided space gives six strips
check(pt(mapped(boxCap, Z, Z), 0.5, 0.5), "box capped: the top centre is (0.5, 0.5)");
check(pt(mapped(boxCap, [0.5, 0, 1], Z), 0.75, 0.5), "box capped: a point on the top at x = 0.5 is (0.75, 0.5)");
check(pt(mapped(boxCap, [0.5, 0, -1], negZ), 0.25, 0.5), "box capped: the bottom mirrors x: (0.25, 0.5)");
check(pt(mapped(boxCap, [1, 0, 1], [1, 0, 0]), 0.5, 1), "box capped: the rim point with a +x normal takes the +x side: (0.5, 1)");
check(pt(mapped(boxCap, [1, 0, 1], Z), 1, 0.5), "box capped: the same rim point with an up normal takes the top: (1, 0.5)");
check(pt(mapped(boxCapDiv, Z, Z), 5.5 / 6, 0.5), "box capped divided: the top centre is in strip 5 of 6: 5.5/6");
check(pt(mapped(boxCapDiv, X, X), 0.25, 0.5), "box capped divided: the +x centre is in strip 1 of 6: 0.25");
check(pt(mapped(boxCapDiv, negZ, negZ), 0.75, 0.5), "box capped divided: the bottom centre is in strip 4 of 6: 0.75");
// box in a frame with a scale and a centre (the same frame as the sphere record above): the world point (3, 2.5, 3) is
// frame (1, 0.25, 0), on the +x face; its world normal is the frame's x axis
check(pt(mapped(mk({ pxyz: SPHERE_PXYZ }), [3, 2.5, 3], X), 0.625, 0.5), "box in a scaled, moved frame: world (3, 2.5, 3) is frame (1, 0.25, 0): (0.625, 0.5)");

// cylinder, uncapped: the side, its longitude wrapping and its height unclamped
check(pt(mapped(cylU, [1, 0, 0], X), 0, 0.5), "cylinder side: (1, 0, 0) at longitude 0 is (0, 0.5)");
check(pt(mapped(cylU, [0, 1, 0], Y), 0.25, 0.5), "cylinder side: (0, 1, 0) at longitude pi/2 is (0.25, 0.5)");
check(pt(mapped(cylU, negX, negX), 0.5, 0.5), "cylinder side: (-1, 0, 0) at longitude pi is (0.5, 0.5)");
check(pt(mapped(cylU, negY, negY), 0.75, 0.5), "cylinder side: (0, -1, 0) at -pi/2 wraps to (0.75, 0.5)");
check(pt(mapped(cylU, [1, 0, 1], X), 0, 1), "cylinder side: the top rim at height 1 is v = 1");
check(pt(mapped(cylU, [1, 0, 3], X), 0, 2), "cylinder uncapped: a height of 3 is v = 2, not clamped");
// cylinder, capped: caps are the disk, the side keeps its height clamped to [0, 1]
check(pt(mapped(cylCap, Z, Z), 0.5, 0.5), "cylinder capped: the top centre is (0.5, 0.5)");
check(pt(mapped(cylCap, [0.5, 0, 1], Z), 0.75, 0.5), "cylinder capped: the top at x = 0.5 is (0.75, 0.5)");
check(pt(mapped(cylCap, [1, 0, 1], Z), 1, 0.5), "cylinder capped: the top rim is (1, 0.5): the normal takes the cap at r = 1");
check(pt(mapped(cylCap, [1, 0, 1], X), 0, 1), "cylinder capped: the rim point with a radial normal is on the side, v = 1");
check(pt(mapped(cylCap, negZ, negZ), 0.5, 0.5), "cylinder capped: the bottom centre is (0.5, 0.5)");
check(pt(mapped(cylCap, [0.5, 0, -1], negZ), 0.25, 0.5), "cylinder capped: the bottom mirrors x: (0.25, 0.5)");
check(pt(mapped(cylCap, [0, 0, 2], Z), 0.5, 0.5), "cylinder capped: a point above the height and over the axis takes the top cap");
check(pt(mapped(cylCap, [2, 0, 2], X), 0, 1), "cylinder capped: beyond the height but outside the radius, it is on the side");
check(pt(mapped(cylCap, [0.3, 0.4, 1], Z), 0.65, 0.7), "cylinder capped: (0.3, 0.4, 1) inside the disk takes the top: (0.65, 0.7)");
// cylinder, divided: the side in [0, 2/3], the bottom in [4/6, 5/6], the top in [5/6, 1]
check(pt(mapped(cylCapDiv, Z, Z), 5.5 / 6, 0.5), "cylinder divided capped: the top centre is at 5.5/6");
check(pt(mapped(cylCapDiv, negZ, negZ), 0.75, 0.5), "cylinder divided capped: the bottom centre is at 4.5/6");
check(pt(mapped(cylCapDiv, [1, 0, 1], Z), 1, 0.5, 1e-6), "cylinder divided capped: the top rim is at 1 (the disk is scaled to the rim, within the epsilon)");
check(pt(mapped(cylCapDiv, X, X), 0, 0.5), "cylinder divided capped: the side at longitude 0 is at 0");
check(pt(mapped(cylCapDiv, Y, [1, 0, 0]), 1 / 6, 0.5), "cylinder divided capped: the side at pi/2 is at (1/4)*(2/3) = 1/6");
check(pt(mapped(cylDiv, Y, Y), 1 / 6, 0.5), "cylinder divided uncapped: the side at pi/2 is 1/6 too");

// planar: (x, y) on [-1, 1] to [0, 1], z kept for the placement; the placement adds its own w term
check(pt(mapped(plane, [1, 0, 0], X), 1, 0.5), "planar: (1, 0, 0) is (1, 0.5)");
check(pt(mapped(plane, [0, 0, 5], Z), 0.5, 0.5), "planar: (0, 0, 5) is (0.5, 0.5); z is only the placement's w");
check(pt(mapped(mk({ type: MAPPING_TYPE.plane, uvw: [2, 0, 0.1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1] }), [0, 0, 5], Z), 1.5, 1.5), "planar with a placement: u = 2*0.5 + 0.1*5 = 1.5, v = 0.5 + 1 = 1.5");
check(pt(mapped(mk({ type: MAPPING_TYPE.ocs }), [1, 0, 0], X), 1, 0.5), "ocs is evaluated as a plane: (1, 0.5)");
check(mappingCoords(mk({ type: MAPPING_TYPE.box, projection: 2 }), X, X) === null, "a box under ray projection is not evaluated (null)");
check(mappingCoords(mk({ type: MAPPING_TYPE.srfp }), X, X) === null && mappingCoords(mk({ type: MAPPING_TYPE.wcs }), X, X) === null, "srfp and wcs mappings are not evaluated (null)");
check(faceNormal([[0, 0, 0], [1, 0, 0], [0, 1, 0]]).every((v, i) => near(v, [0, 0, 1][i])), "faceNormal: a counter-clockwise triangle (seen from +z) has normal +z");

// ---- an object moved after its mapping was made: the channel transform (ON_MappingChannel::m_object_xform) is folded
// into the record by followObject, so a point of the moved object takes the (u, v) the unmoved point had. A box with a
// scaled, offset frame, an object turned 90° about z and moved by (3, 134.5, -2), each face's normal turned with it.
{
  const frame = mk({ pxyz: [0.5, 0, 0, 0.25, 0, 0.4, 0, -0.3, 0, 0, 0.25, 0.1, 0, 0, 0, 1], capped: true });
  const T = [0, -1, 0, 3, 1, 0, 0, 134.5, 0, 0, 1, -2, 0, 0, 0, 1];
  const moved = followObject(frame, T);
  const turn = (n: number[]) => [-n[1], n[0], n[2]];
  const cases: [number[], number[]][] = [[[1, 0.3, -0.2], X], [[-0.4, 1, 0.6], Y], [[0.2, -0.7, 1], Z], [[-1, 0.1, 0.5], negX], [[0.3, -1, -0.8], negY], [[0.6, 0.4, -1], negZ]];
  let same = 0;
  for (const [p0, n0] of cases) {
    const a = mapped(frame, p0, n0);
    const b = moved && mapped(moved, applyXform(T, p0), turn(n0));
    if (a && b && near(a[0], b[0]) && near(a[1], b[1])) same++;
  }
  check(!!moved && same === cases.length, `followObject: a turned and moved object keeps its box image on all ${cases.length} sides (${same} agree)`);
  check(followObject(frame, null) === frame && followObject(frame, identity) === frame, "followObject: no transform, or the identity, leaves the record as it is");
  check(followObject(frame, [0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 1]) === null, "followObject: a transform with no inverse gives null (not applied)");
  check(followObject(frame, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1, 0, 0, 1]) === null, "followObject: a perspective transform gives null (not applied)");
}

// ---- the public files, when RHINO_SAMPLES names the folder ----
const dir = process.env.RHINO_SAMPLES;
if (dir) {
  const read = (rel: string) => new Uint8Array(fs.readFileSync(`${dir}/${rel}`));
  const v4bytes = read("V4/v4_example_file.3dm");
  const pub = readMappings(v4bytes);
  const brepId = "323797b7-54ad-4154-9321-84cf0d9de100";
  const pubRec = pub ? [...pub.records.values()] : [];
  check(pubRec.length === 1 && pubRec[0].type === MAPPING_TYPE.sphere && pubRec[0].name === "TestMapping - sphere", "V4 example: one sphere mapping record, named 'TestMapping - sphere'");
  const link = pub?.channels.get(brepId);
  check(!!link && link.length === 1 && link[0].channel === 1 && link[0].mapping === pubRec[0]?.id, "V4 example: the brep object names that record on channel 1");

  // the cached coordinates of its brep faces' render meshes against the sphere mapping at each corner
  const rhino: Rhino = await rhino3dm();
  const f = rhino.File3dm.fromByteArray(v4bytes);
  const obj = f.objects().findId(brepId);
  const brep = obj?.geometry();
  let compared = 0;
  let poles = 0;
  let worst = 0;
  let faces = 0;
  if (brep && brep instanceof rhino.Brep && pubRec[0]) {
    for (let i = 0; i < brep.faces().count; i++) {
      const mesh = brep.faces().get(i).getMesh(rhino.MeshType.Render);
      if (!mesh) continue;
      const tc = mesh.textureCoordinates();
      const vs = mesh.vertices();
      if (tc.count === 0) continue;
      faces++;
      for (let k = 0; k < vs.count; k++) {
        const p = vs.get(k) as number[];
        const t = tc.get(k) as number[];
        const s = sphereUv(pubRec[0], [p[0], p[1], p[2]]);
        if (!s) continue;
        // within 1e-6 of a pole in v (its point sits on the mapping's axis, where longitude is undefined)
        if (s[1] < 1e-6 || s[1] > 1 - 1e-6) {
          poles++;
          worst = Math.max(worst, Math.abs(t[1] - s[1]));
          continue;
        }
        const du = t[0] - s[0];
        const wrap = Math.abs(du - Math.round(du));
        worst = Math.max(worst, wrap, Math.abs(t[1] - s[1]));
        compared++;
      }
    }
  }
  check(faces === 6 && compared === 35 && poles === 13 && worst < 1e-4, `V4 example: the sphere mapping gives the cached texture coordinates of its brep's ${faces} faces at ${compared} corners (modulo whole turns, a face across the seam unwrapped) and at ${poles} pole corners in v (worst ${worst.toExponential(2)})`);

  // the two SubD files: one default-channel record each, a sphere in subd.3dm and a cylinder in subduv.3dm
  const sub = readMappings(read("rhino3dm-tests/subd.3dm"));
  const subRec = sub ? [...sub.records.values()] : [];
  check(subRec.length === 1 && subRec[0].type === MAPPING_TYPE.sphere && (sub?.channels.get("851908dc-57bb-4e23-8ded-75e55bc81090")?.[0]?.mapping === subRec[0].id), "subd.3dm: its SubD names its one sphere record on channel 1");
  const subd = readMappings(read("rhino3dm-tests/subduv.3dm"));
  const subdRec = subd ? [...subd.records.values()] : [];
  check(subdRec.length === 1 && subdRec[0].type === MAPPING_TYPE.cylinder && (subd?.channels.get("64275eee-792c-427e-9eb9-c11fcb39beb4")?.[0]?.mapping === subdRec[0].id), "subduv.3dm: its SubD names its one cylinder record on channel 1");

  // the box mappings of two public GitHub files (version-samples/3dm/github-osi, CC0 and GPL-3.0 licensed): their
  // objects' render meshes carry Rhino's cached texture coordinates, which openNURBS computes from the mapping. Each
  // face is evaluated here with its own triangle's normal (Rodeo's faces have no stored normals; openNURBS reads the
  // vertex normals), and a mapping channel's transform is applied to the corners first (openNURBS' mesh_xform). A face
  // agrees when each corner's cached (u, v) differs from ours by one whole number, the same for the whole face.
  const boxFiles = ["github-osi/70_SpectraStudios__SC_Block_Generic_Facade.3dm", "github-osi/70_anatolian__umm-al-aqarib-topography-and-excavated-area.3dm"];
  for (const rel of boxFiles) {
    const got = readMappings(read(rel));
    const doc = rhino.File3dm.fromByteArray(read(rel));
    const boxes = got ? [...got.records.values()].filter((r) => r.type === MAPPING_TYPE.box) : [];
    let objects = 0;
    let meshes = 0;
    let faces = 0;
    let degenerate = 0;
    let agree = 0;
    let disagreeFlat = 0;
    let worst = 0;
    for (const [id, chs] of got?.channels ?? []) {
      const ch = chs.find((c) => c.channel === 1);
      const rec = ch && got?.records.get(ch.mapping);
      if (!ch || !rec || rec.type !== MAPPING_TYPE.box) continue;
      // the channel's transform takes the mapping's frame to the object's: the cached coordinates agree with the
      // vertices taken back through its inverse (276 of 285 faces of SpectraStudios' breps agree; a plain or forward
      // transform agrees with 36 and 0), which is what followObject folds into the record for the reader
      const moved = followObject(rec, ch.xform);
      if (!moved) continue;
      const geo = doc.objects().findId(id)?.geometry();
      const list: unknown[] = geo instanceof rhino.Mesh ? [geo] : geo instanceof rhino.Brep ? [...Array(geo.faces().count).keys()].map((i) => geo.faces().get(i).getMesh(rhino.MeshType.Render)) : [];
      objects++;
      for (const m of list) {
        if (!(m instanceof rhino.Mesh)) continue;
        const tc = m.textureCoordinates();
        const vs = m.vertices();
        if (tc.count !== vs.count || tc.count === 0) continue;
        meshes++;
        const fs = m.faces();
        for (let f = 0; f < fs.count; f++) {
          const q = fs.get(f) as number[];
          const idx = q[2] === q[3] ? [q[0], q[1], q[2]] : [q[0], q[1], q[2], q[3]];
          const p = idx.map((i) => vs.get(i) as number[]);
          const n = faceNormal(p);
          const flat = n.every((v) => v === 0);
          const du: number[] = [];
          const dv: number[] = [];
          idx.forEach((vi, k) => {
            const c = mappingCoords(moved, p[k], n);
            const ours = c ? placeMapping(moved, c) : [NaN, NaN];
            const t = tc.get(vi) as number[];
            du.push(t[0] - ours[0]);
            dv.push(t[1] - ours[1]);
          });
          const ou = Math.round(du[0]);
          const ov = Math.round(dv[0]);
          const residual = Math.max(...du.map((x) => Math.abs(x - ou)), ...dv.map((x) => Math.abs(x - ov)));
          faces++;
          if (flat) degenerate++;
          if (residual < 1e-4) {
            agree++;
            worst = Math.max(worst, residual);
          } else if (!flat) disagreeFlat++;
        }
      }
    }
    console.log(`     ${rel.replace("github-osi/", "")}: ${boxes.length} box record(s); ${objects} object(s) on the default channel (${meshes} meshes with cached coordinates); ${faces} faces, ${agree} agree (worst residual ${worst.toExponential(2)}); ${degenerate} zero-area faces (no normal); ${disagreeFlat} other faces disagree`);
    check(boxes.length > 0 && faces > 0 && agree >= 0.95 * faces && worst < 1e-4, `${rel.replace("github-osi/", "")}: the box mapping gives Rhino's cached coordinates on ${agree} of its ${faces} faces (up to a whole-number offset per face)`);
  }
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
