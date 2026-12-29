// Archicad's main construction elements, decoded from their objects (gathered by ./objects.ts):
// walls, slabs, roofs, meshes, morphs and shells, with the geometry needed to rebuild them.
//
// The framework every element here shares. A payload is the class GUID, the 23-byte object header
// (whose last u32 is the length of the first section, which starts at byte 39), the first section,
// then a links section: a u32 length, u16 1, then entries until a 00 byte; an entry is a tag byte, a
// link-type GUID and its targets (tag 11 one target and 01 a u32 count then that many: links the
// object owns; 12 and 02 the same for links back to an owner, such as an element's EDB::Floor). The
// first section opens with a chain of base-class versions ending 8x 00 03 00 00 01, the class GUID
// again, a u16 count and that many u16 versions; x is 83 in Archicad 29 and 82 in 25, 27 and 28, and
// in 25 the u16 before it is 04 (09 in 27, 28 and 29); 28 is told from 27 by its class versions
// (objects.ts, chainLayout). In 29 the class data then starts with 16 bytes, a u32 m, m bytes and a
// u32 (m differs by class: roofs keep 8 bytes more than walls); in 28 with the u32 m and m bytes
// alone (98 for every class here); in 25 and 27 it starts with the element header at once.
//
// The element header (every class here): a flags byte; 01 00 and the layer (i32, a VBAttr::Layer
// index); the story (i16, the EDB::Floor index, then a u16); in 25 ten more bytes (u32, 01 00,
// u32); 01 00 and an i32; a u32 serial; then, for walls, 01 00 + a u32 counter and 01 00 + a u32
// count of 22-byte gable records (06 00, a GUID, a u32); then the element ID (01 00, a u32
// count, UTF-16). The home story is also the element's link (0312b679…, owner side) to its
// EDB::Floor object, which is what tells stories of different databases (hotlinked modules) apart.
// Attribute references are 01 00 + i32 index; "overridden" ones (surfaces) are 03 00, a flag byte,
// 01 00, i32 in 27 and 29, and 02 00, a flag byte, i32 in 25.
//
// A polygon (Archicad's Polygon2D) is 02 01 and a u32 size, then size bytes: a flag byte, a u16
// version (1f, or 0f in some), the bounding box (x0, y0, x1, y1), u32 counts of vertices nV, arcs
// nA and contours nC, the vertices (nV + 1 points, the first unused; absent when nV is 0), the arcs
// when nA > 0 (nA + 1 records, the first unused: begin and end vertex index, u32, and the signed
// angle, f64, counter-clockwise positive), nC + 1 u32 contour ends (the first 0, then each contour's
// last vertex, 1-based; each contour repeats its first vertex at its end; the first contour is the
// outline, the others holes), then three lists (01 00, u32 count, u32s: vertex ids, edge ids,
// contour ids, each with an unused first entry) and a few closing bytes.
//
// Wall. After the ID (the same in 25, 27, 28 and 29): the reference line's begin x, y and end x, y; six
// i32; three surfaces (01 00 + i32 at +0x38, +0x3e, +0x44: taken as the reference side, the
// opposite side and the edges; which is which isn't confirmed) and their three overridden flags at
// +0x4a; the thickness at +0x4d and the thickness at the end at +0x55 (different for a trapezoid
// wall); the arc angle at +0x75 (0 straight, else the curved wall's central angle); the top offset
// (from the top-linked story) at +0x91, the height at +0x99 and the bottom offset (from the home
// story) at +0xa1. A wall whose top is linked to a story keeps its top there (that story's level plus
// the top offset); its stored height is then usually stale or 0, so wallTop() works the top out from the
// story levels. An unlinked wall's top is the bottom offset plus the height (its top offset is left
// over from an old link and means nothing); the profile type (u16 at +0xb8: 0 straight, 1 slanted, 2 double slanted) and the
// two slant angles at +0xba and +0xc2 (π/2 upright; the first keeps a stale default on straight
// walls); the building material (i32 at +0xd7), the structure (u16 at +0xe1: 1 basic, 2 composite, 3
// complex profile) and the composite (i32 at +0xe5). At +0xe9: a byte and a u32; in 25 and 27 the
// gable list (01 00, u32 count, 22-byte records); then a flip byte, the reference line location
// (i32: 0 outside face, 1 centre, 2 inside face, 3-5 the same for the core), the reference line
// offset (f64: from the reference line to the outside face), three bytes, a u32 (4 when a footprint
// follows, 0 when it is empty), the footprint polygon, then 77 bytes: a u32, the 3D box (x0, y0, x1,
// y1, z0, z1; zero in 25, 27 and 28), six i32 and a byte. The geometry: with n the left normal of
// begin→end, the outside face is the reference line moved by +offset (-offset when flipped) along
// n, the inside face a thickness further in (-thickness, or +thickness when flipped). Checked against
// the stored footprints, which are the plan outline of the wall (some are stale copies, and many 25
// files store none, so the reference line, thickness and offsets are what to build from). In Archicad
// 30 the wall's own footprint is an empty polygon (bounds about ±1e34) and its box zero; the footprint
// is then in an object of class 0d9d7c5f… (two polygons, the first the footprint, the second not read)
// that a 12 link (67e6e5e6…) ties to the wall, for the walls that have one (73 of the Austrian demo
// project's 256; the German one has none, and its 356 walls have no footprint at all). A wall with a
// complex profile links (32763ee6…) to an object holding the profile's geometry; its profile
// attribute index isn't stored inline. Doors and windows in the wall are its links 02fe6b1f… and
// e67943c5…; the top-linked story is a link (47cc487b…) to an EDB::FloorIndirection whose own link
// (805bf9ba…) is the EDB::Floor.
//
// Slab (class Ceil). After the ID: the level (f64), the reference plane (byte: 0 top, 3 bottom), the
// offset from the top (0, or the thickness when the reference plane is the bottom) and the
// thickness; two overridden surfaces (taken as top and bottom); then 0x1c bytes on 01 00 + the
// building material, at +0x28 the structure (u16: 1 basic, 2 composite) and at +0x2a 01 00 + the
// composite; then a texture-projection record (01, a u32 type, then type-dependent data) and 01 02
// 00 before the outline polygon. After it: 01 00 01 00, a u32 count of edge records (u32 edge id,
// u16 trim type, u16, the edge angle f64, π/2 vertical, an overridden surface, two bytes), the
// default edge record (no id: its surface is the slab's side surface), more bytes, and the slab's 3D
// box (x0, y0, x1, y1, z0, z1, absolute) with a byte just before the links section. Heights: the top
// is the home story's level + level + offset from the top; the bottom is the top - thickness.
//
// Roof (class Roof, single-plane in every sample; no other roof class is present). After the ID: a
// byte, the thickness (f64), two overridden surfaces, two attributes (01 00 + i32 each: building
// material and composite, by the attribute lists they fall in), a u16, four u16, an i32 and 16 bytes;
// then (at o) the pivot line's midpoint (x, y), 6 bytes, the pivot direction as a 2x2 rotation (cos,
// sin, -sin, cos), an f64, 41 bytes, a u16, a point, an f64 and two bytes, at o+131 the level (f64:
// the underside's height at the pivot line above the home story), a byte, at o+140 the slope in
// degrees (as stored; negative slopes down to the left), the pivot line's end and begin points
// (o+148, o+164; begin→end is the stored direction), at o+180 an i16 naming the side the roof
// rises on (-1 the left of begin→end, 1 the right), a u16 and at o+184 the outline polygon,
// followed by edge records as for slabs. The underside at a point p is level + d·tan(slope), d the
// signed distance of p from the pivot line along the normal to that side, and the top is a
// thickness / cos(slope) above it. (The side isn't where the outline lies: Hillside House keeps
// roofs on the right of their pivot line rising to the left and to the right. With the side read,
// 125 of the 127 roofs the 11 Graphisoft samples draw in sections or elevations agree with them; the
// other two lie within 5 cm.) Checked against the roofs' drawings in sections and elevations
// (their lowest and highest points). Multi-plane roofs (pivot polygons, per-edge slopes) don't
// occur in the samples, so their class and layout are unknown.
//
// Mesh. After the ID: the level (f64, above the home story), 01 00 + i32 twice (surfaces, taken as
// top and sides), a few u16/i32, at +0x37 the skirt (f64: the flat bottom is level - skirt), then
// the outline polygon. After it: three u32; the level points (01 00 01 00, a u32 count, then per
// point 01 00, x, y, z (f64, above the level) and a u32 id); the ridges (01 00, a u32 count of
// ridge ends: 1-based last point of each run of level points, a single point being a run of one),
// a u32 (the next id), a u16; the outline heights (01 00 01 00, a u32 count, then per outline vertex
// its vertex id, u32, and its height above the level, f64); a texture record; then the mesh's 3D box
// (absolute z) as for slabs. Checked: the box's top is story + level + the highest point and its
// bottom story + level - skirt. Each mesh also owns a MeshTriangulationCache (meshCache.ts): where the
// heights list says 0 for an outline vertex, the cache's height for that vertex is used (171 vertices
// of the 10 samples with meshes; a non-zero entry is kept, as the three where the cache's point is a level point's
// height). Its triangle list is not read.
//
// Morph (class VBElem::FreeShape). After the ID: a byte, two u16, then the placement as a 3x4
// matrix (rows: x', y', z' = row · (x, y, z, 1)), mapping the body's coordinates to the plan with z
// above the home story (checked against the morphs' drawings in sections, and against the stories:
// morph bottoms sit near their own story's level, not the project's zero). The body is a separate
// VBElem::BodyData object (link 6bfa7fd5…; several morphs can share none, each has its own). A body,
// from byte 195 of its payload: a u32 vertex count and the vertices (x, y, z, f64); a u32 count of
// f64 curve parameters and those; a u32 edge count and 24-byte edges (u16 flags, 6 bytes, the two
// vertex indices, the two polygons either side, -1 for none); a u32 count of polygon edges (i32:
// ±(edge index + 1), negative running the edge backwards, 0 starting a hole); a u32 count of normals
// (x, y, z); a u32 count of 40-byte polygons (u16 flags, ..., at +20 the normal index, 1-based, then
// the first and last of its polygon edges, 0-based, inclusive); a u32 count of vertex flag bits and
// those bits; 01 00, a u32 count and that many overridden surfaces, one per polygon; 01 00, a u32
// count and one pen (u16) per edge. Polygons are triangulated here (earcut, in the polygon's plane).
//
// Shell (class GUID 6620e48d…, its name isn't stored in the samples; present only in one Archicad 25
// file). It shares the roof's opening fields (thickness, surfaces, the pivot frame), then holds a
// placement point and, after 00 01 80 00, a 3x4 matrix (its local frame), then the shell's profile
// polyline and its extrusion or revolution data. Archicad 23 keeps its one shell under another class
// (bacde1ec…, one sample), whose matrix comes after 00 01 8a 00 (read with marker 0x8a); its profile is not
// read yet (see the ledger, docs/formats/pln.md). A revolved shell's profile and turn are read
// (revolvedProfile); extruded and ruled shells come out with thickness and placement only.
//
// Connection objects (not read here): WallSlab, WallBeam, ColumnWall, BeamSlab, SlabColumn, BeamBeam,
// BeamColumn record a junction between two elements (their links name both, and a JCTN::JunctionSet
// owns them): which one cuts the other where they meet. NWall records a wall-to-wall junction (two
// walls and the joint's position along them) and NWallGroup groups the NWalls meeting at a point.
// None carries geometry needed to rebuild the elements.

import earcut from "earcut";
import { segmentProfileParts, type ArchicadProfilePart } from "./attributes.ts";
import { chainLayout, f64, hex, i32, u16, u32, utf16At, type ArchicadLayout, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { cacheHeightAt, MESH_CACHE_CLASS, MESH_CACHE_LINK, readMeshCacheOutline, readMeshCacheTriangles, readMeshCacheVertices, trianglesCoverOutline } from "./meshCache.ts";

/** Class GUIDs (hex as stored) of the classes this module reads. */
const CLASS = {
  wall: "8245654faf33524eabfcc35d46765ec4",
  slab: "75125c944879d44187449d22d72ca486",
  roof: "21764c9de9512345a3baf2121777bcbe",
  mesh: "46ee2f8f3f6aac41a32b69e44dc6276d",
  morph: "7b3c36e60e94eb4daf958b3b39e86bd2",
  body: "ad8c58f158255c49820bf3bcf4651007",
  shell: "6620e48d6239ea42ab5c2fe3276e7792",
  /** Archicad 23's shell class (one sample): its matrix marker is 00 01 8a 00 (see readShell) */
  shell23: "bacde1ec5465814bae8f0ba53918f97d",
  opening: "79aa46679874ea4bbad8191cdad31d05",
  floorIndirection: "4d04d664e803ec42bd568813cc6481cb",
  /** what a complex-profile wall links to (32763ee6…): its own copy of the profile, a vector image */
  wallProfile: "98652b46f057a541ae81739c8f487e04",
  /**
   * a wall's footprint kept apart from the wall: Archicad 30 writes an empty footprint in the wall and
   * this object's first polygon instead, linked back to the wall by a 12 link (see wallFootprints)
   */
  wallFootprint: "0d9d7c5f4ba84042a67df1458abafd0e",
  /** a plane a wall is cropped to a roof by (WallCrop), which the wall names among its gables */
  wallCrop: "5d2de9ad160b164988a4dbd9a73a34ae",
  /** a mesh's triangulation cache (its vertex table gives the outline heights the mesh's list leaves out; see meshCache.ts) */
  meshCache: MESH_CACHE_CLASS,
} as const;

const NAME: Readonly<Record<string, string>> = {
  [CLASS.wall]: "Wall",
  [CLASS.slab]: "Ceil",
  [CLASS.roof]: "Roof",
  [CLASS.mesh]: "Mesh",
  [CLASS.morph]: "VBElem::FreeShape",
  [CLASS.body]: "VBElem::BodyData",
  [CLASS.shell]: "shell (class name not stored in any sample)",
  [CLASS.shell23]: "shell (Archicad 23; class name not stored in any sample)",
  [CLASS.opening]: "VBElem::Opening",
  [CLASS.floorIndirection]: "EDB::FloorIndirection",
  [CLASS.wallProfile]: "a wall's profile (class name not stored in any sample)",
  [CLASS.wallFootprint]: "a wall's footprint (class name not stored in any sample)",
  [CLASS.wallCrop]: "a wall's crop to a roof (class name not stored in any sample)",
};

/** Link types (hex GUIDs) between the objects. */
const LINK = {
  floor: "0312b67984ae884da9c620ead705e0bc",
  topIndirection: "47cc487b6772fd4c91339214ea18fb99",
  indirectionFloor: "805bf9ba56f23249b89103ff66848591",
  door: "02fe6b1f0cd6ae409ac8c3953ce12814",
  window: "e67943c5d0af9a4b9887af5baeeccf84",
  skylight: "57ad135b9577b5429762c3037113fa83",
  body: "6bfa7fd50fc17f4fabe60fd52f2cc23e",
  wallProfile: "32763ee6fd0e2d418077d3f3906b638a",
  /** a footprint object's link (tag 12) to the wall it is the footprint of */
  footprintWall: "67e6e5e67795ca41bf4ada75b917513f",
  /** an opening's host element (the wall or slab it cuts) */
  host: "5fb3f5490e3e4446a659d024c2c93228",
  /** the database an element is in (the floor plan, or a hotlinked module's own copy) */
  database: "0b279bbd4703cf4d92cfd2d872117ba1",
  /** a mesh's link (tag 11, one target) to its triangulation cache */
  meshCache: MESH_CACHE_LINK,
} as const;

/** The classes this module reads (elements, morph bodies, and the floor indirections of top-linked walls). */
export const CONSTRUCTION_CLASSES: ReadonlySet<string> = new Set(Object.values(CLASS));

export const constructionClassName = (guid: string): string => NAME[guid] ?? guid;

// ---- output types ------------------------------------------------------------------------------

export interface Point2 {
  readonly x: number;
  readonly y: number;
}
export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
export interface Box3 {
  readonly min: Point3;
  readonly max: Point3;
}

/** An arc on a polygon edge: the edge from contour[edge] to the next point bulges by `angle` (radians, counter-clockwise positive). */
export interface PolygonArc {
  readonly contour: number;
  readonly edge: number;
  readonly angle: number;
}

/** A plan polygon: the outline then holes; each contour's points once (Archicad's repeated closing point dropped). */
export interface Polygon {
  readonly contours: readonly (readonly Point2[])[];
  readonly arcs: readonly PolygonArc[];
  /** Archicad's vertex id per point, contour by contour (mesh heights refer to them) */
  readonly vertexIds: readonly (readonly number[])[];
}

/** An attribute reference that can be overridden on the element (surfaces). */
export interface Overridable {
  readonly index: number;
  readonly overridden: boolean;
}

/** What every element here carries. */
export interface ConstructionBase {
  /** the object's GUID */
  readonly guid: string;
  /** the element ID */
  readonly id: string;
  /** the home story's EDB::Floor object GUID (its link); null when missing */
  readonly floor: string | null;
  /** the home story's number as the element stores it (the EDB::Floor index) */
  readonly story: number;
  /** a VBAttr::Layer attribute index */
  readonly layer: number;
  readonly version: ArchicadLayout;
}

export type WallStructure = "basic" | "composite" | "profile";

/** A plane a wall is cropped to (Archicad's Crop to Single-plane Roof): the wall is what is under it. */
export interface WallCrop {
  /**
   * the plane's unit normal, turned up, and its distance (m) along it from the wall's begin at its foot: x along the
   * reference line, y to its left, z up
   */
  readonly normal: Point3;
  readonly distance: number;
  /** the stretch of the reference line it crops (m from the begin; it may run past the ends); null for the whole wall */
  readonly along: { readonly from: number; readonly to: number } | null;
}

export interface Wall extends ConstructionBase {
  /** the element's serial number, the order elements were made in: where walls meet, the older ones join first */
  readonly serial: number;
  /** reference line in plan */
  readonly begin: Point2;
  readonly end: Point2;
  /** central angle of a curved wall (signed, counter-clockwise positive), 0 when straight */
  readonly arcAngle: number;
  /** a curved wall's centre, null when straight */
  readonly centre: Point2 | null;
  readonly thickness: number;
  /** thickness at the end (differs from `thickness` on a trapezoid wall) */
  readonly endThickness: number;
  /** bottom above the home story */
  readonly bottomOffset: number;
  /** stored height: the wall's height when the top isn't linked; usually stale or 0 when it is (use wallTop) */
  readonly height: number;
  /** top relative to the top-linked story, when linked (meaningless otherwise) */
  readonly topOffset: number;
  /** the top-linked story's EDB::Floor GUID; null when the top isn't linked */
  readonly topFloor: string | null;
  /** reference line location: 0 outside face, 1 centre, 2 inside face, 3-5 the same for the core */
  readonly referenceLocation: number;
  /** distance from the reference line to the outside face, as stored */
  readonly referenceOffset: number;
  readonly flipped: boolean;
  /**
   * Where the faces are: signed distances from the reference line along its left normal (-dy, dx)/length,
   * at the begin and at the end (they differ on a trapezoid wall).
   */
  readonly faces: { readonly outside: number; readonly insideBegin: number; readonly insideEnd: number };
  /** 0 straight, 1 slanted, 2 double slanted (other values as stored) */
  readonly profileType: number;
  /** slant angles (π/2 upright); meaningful only for slanted profiles */
  readonly slantAlpha: number;
  readonly slantBeta: number;
  readonly structure: WallStructure | null;
  /** VBAttr::BuildingMaterial index (the wall's material when basic) */
  readonly buildingMaterial: number;
  /** VBAttr::Composite index (meaningful when the structure is composite) */
  readonly composite: number;
  /** the object holding a complex profile's geometry, when the structure is a profile */
  readonly profileObject: string | null;
  /**
   * That profile's parts, as the wall keeps them (empty when it has none): x across the wall from its outside
   * face, along its left normal (against it when flipped), y up from its foot (its bottom offset), as Archicad's
   * footprints and section boxes have them (Stacked Tower's two walls of one profile lie either side of their
   * lines so; Jooste's gable walls start 0.115 m off theirs, and one reaches 2.2 m below its foot).
   */
  readonly profileParts: readonly ArchicadProfilePart[];
  /** a polygonal wall's own outline in plan (its begin and end are then its reference line only); null for others */
  readonly polygon: Polygon | null;
  /** reference side, opposite side, edges (order not confirmed) */
  readonly surfaces: readonly [Overridable, Overridable, Overridable];
  /** the plan outline as Archicad cached it; null when it stores none (rebuild from the reference line then) */
  readonly footprint: Polygon | null;
  /** the 3D box Archicad cached (Archicad 29 only; absolute z) */
  readonly box: Box3 | null;
  /** doors and windows in the wall (their object GUIDs) */
  readonly openings: readonly string[];
  /** gable records (GUIDs as stored): the doors, windows and crops the wall keeps */
  readonly gables: readonly string[];
  /** the planes it is cropped to, in the order it names them */
  readonly crops: readonly WallCrop[];
}

export interface SlabEdge {
  /** the polygon edge id it applies to */
  readonly edge: number;
  /** angle of the edge face (π/2 vertical) */
  readonly angle: number;
  readonly surface: Overridable;
}

export interface Slab extends ConstructionBase {
  /** level as stored (the reference plane's height above the home story) */
  readonly level: number;
  /** 0 top, 3 bottom */
  readonly referencePlane: number;
  readonly offsetFromTop: number;
  readonly thickness: number;
  /** top above the home story (level + offset from the top); the bottom is top - thickness */
  readonly top: number;
  readonly outline: Polygon;
  readonly structure: "basic" | "composite" | null;
  readonly buildingMaterial: number;
  readonly composite: number;
  /** top, bottom (order not confirmed), side */
  readonly surfaces: { readonly top: Overridable; readonly bottom: Overridable; readonly side: Overridable | null };
  /** per-edge records as stored (custom edge angles and surfaces) */
  readonly edges: readonly SlabEdge[];
  /** the 3D box Archicad cached (absolute z) */
  readonly box: Box3 | null;
}

export interface Roof extends ConstructionBase {
  readonly thickness: number;
  /** the pivot line; the roof rises on `side` of begin→end for a positive slope */
  readonly pivot: { readonly begin: Point2; readonly end: Point2 };
  /** 1 when the roof rises to the left of begin→end, -1 to the right */
  readonly side: 1 | -1;
  /** radians (Archicad stores degrees here) */
  readonly slope: number;
  /** the underside's height at the pivot line, above the home story */
  readonly level: number;
  readonly outline: Polygon;
  readonly structure: "basic" | "composite" | null;
  readonly buildingMaterial: number;
  readonly composite: number;
  /** top, bottom (order not confirmed) */
  readonly surfaces: readonly [Overridable, Overridable];
  readonly edges: readonly SlabEdge[];
  /** skylights in the roof */
  readonly openings: readonly string[];
}

export interface Mesh extends ConstructionBase {
  /** above the home story; every height below is above this level */
  readonly level: number;
  /** the flat bottom is level - skirt */
  readonly skirt: number;
  /** outline (then holes) with each point's height above the level */
  readonly outline: readonly (readonly Point3[])[];
  readonly outlinePolygon: Polygon;
  /** extra points inside, height above the level */
  readonly points: readonly Point3[];
  /** ridges: runs of `points` indices (two or more points each) */
  readonly ridges: readonly (readonly number[])[];
  /** two surfaces, taken as top and sides (order not confirmed) */
  readonly surfaces: readonly [number, number];
  /** whether each of those overrides the building material's surface */
  readonly overridden: readonly [boolean, boolean];
  /** -1 when it isn't where it's expected */
  readonly buildingMaterial: number;
  /** the 3D box Archicad cached (absolute z) */
  readonly box: Box3 | null;
  /**
   * Archicad's own triangles for the top surface, from the mesh's triangulation cache, with each
   * vertex's height as the outline or level points give it. Absent when the cache's triangles do
   * not add up to the outline (meshCache.ts), and then Rodeo triangulates the mesh itself.
   */
  readonly cacheTriangles?: readonly (readonly [Point3, Point3, Point3])[];
}

export interface Morph extends ConstructionBase {
  /** placement, rows of (x, y, z, translation); applied already to `positions` */
  readonly matrix: readonly number[];
  /** the body object (VBElem::BodyData); null when missing */
  readonly body: string | null;
  /** x, y, z per vertex: plan coordinates, z above the home story */
  readonly positions: Float64Array;
  /** three vertex indices per triangle, counter-clockwise seen from outside */
  readonly triangles: Uint32Array;
  /** the overriding surface (VBAttr::Material index) per triangle, -1 where the building material's shows */
  readonly triangleSurfaces: Int32Array;
  /** -1 when it isn't where it's expected */
  readonly buildingMaterial: number;
  /** two vertex indices per body edge (a morph made only of edges has no triangles) */
  readonly edges: Uint32Array;
  /** body polygons that couldn't be triangulated */
  readonly failedPolygons: number;
}

export interface Shell extends ConstructionBase {
  readonly thickness: number;
  /** placement point, z above the home story (as stored) */
  readonly origin: Point3 | null;
  /** 3x4 placement matrix as stored (rows of x, y, z, translation): the shell's local frame, z above the home story */
  readonly matrix: readonly number[] | null;
  readonly structure: "basic" | "composite" | null;
  readonly buildingMaterial: number;
  readonly composite: number;
  readonly surfaces: readonly [Overridable, Overridable];
  /**
   * A revolved shell: its profile (x along the axis, the local z; y out from it; arcs flattened), whether
   * it is closed, and the turn about the axis (see revolvedProfile); absent for a shell whose shape
   * isn't read (extruded and ruled shells, a slanted or distorted revolution)
   */
  readonly revolved?: { readonly profile: readonly Point2[]; readonly closed: boolean; readonly angle: number; readonly segments: number };
}

/**
 * An Opening (Archicad 26 on): a hole of its own cut through its host. Its frame is in the host's own
 * coordinates: a wall's x along its reference line from its begin, y across, z up from its foot; a
 * slab's x and y from the slab's first corner (its lowest vertex id), the plan's directions, z unused.
 */
export interface Opening extends ConstructionBase {
  /** the element it cuts (a wall or a slab in the samples); null when missing */
  readonly host: string | null;
  /** the database it is in: a hotlinked module's own copy is in the module's */
  readonly database: string | null;
  /** 1 rectangle, 2 circle (width across), 3 its own outline (`polygon`) */
  readonly shape: number;
  readonly width: number;
  readonly height: number;
  /**
   * which point of its outline `origin` is, as stored: 1 its middle, 2 the middle of its top edge (the two
   * the samples use: pipes and ducts are placed by their middle, a wall hole drawn from the floor by its
   * top); 3–9 taken to go on round clockwise from the top right corner
   */
  readonly anchor: number;
  readonly origin: Point3;
  /** its width's direction, its height's, and the way it cuts, in the host's frame */
  readonly axisX: Point3;
  readonly axisY: Point3;
  readonly extrusion: Point3;
  /** its own outline in its frame (shape 3); null otherwise */
  readonly polygon: Polygon | null;
}

export interface Construction {
  readonly walls: readonly Wall[];
  readonly slabs: readonly Slab[];
  readonly roofs: readonly Roof[];
  readonly meshes: readonly Mesh[];
  readonly morphs: readonly Morph[];
  readonly shells: readonly Shell[];
  readonly openings: readonly Opening[];
  /** objects that didn't decode, by class name */
  readonly problems: Record<string, number>;
}

// ---- framework ---------------------------------------------------------------------------------

type Version = ArchicadLayout;

interface Frame {
  /** where the class's own data starts */
  readonly at: number;
  /** end of the first section */
  readonly end: number;
  readonly version: Version;
}

/** The class data's start and the Archicad version, from the base-class chain (or, with no GUID repeated, Archicad 21's framing). */
export function frameOf(d: Uint8Array): Frame | null {
  if (d.length < 43) return null;
  const end = 39 + u32(d, 35);
  if (end > d.length) return null;
  for (let p = 39; p + 18 <= Math.min(end, 160); p++) {
    if (d[p] !== d[0] || hex(d, p, 16) !== hex(d, 0, 16)) continue;
    if (d[p - 1] !== 1 || d[p - 2] !== 0 || d[p - 3] !== 0 || d[p - 4] !== 3 || d[p - 5] !== 0) return null;
    const n = u16(d, p + 16);
    const at = p + 18 + 2 * n;
    if (at > end) return null;
    return { at, end, version: chainLayout(d, p, end) };
  }
  return frame21(d, end);
}

/**
 * The framing of an Archicad 21 element, which repeats no class GUID. Its class data starts with the version
 * word (0x01xx or 0x02xx, so a u32 length follows it, as the attribute blocks do), then the length, which runs
 * from byte 45 to the end of the first section, then the chain 01 00 01 00 06 00 and 04 00 03 00 00 (the attribute
 * blocks' own tag and 03 00 00) and the element's data from byte 56. Checked on the walls and slabs of a public
 * Archicad 21 archive (2026-12-07): each length word meets the end of its first section.
 */
export function frame21(d: Uint8Array, end: number): Frame | null {
  if (d.length < 60 || d[40] === 0) return null;
  if (45 + u32(d, 41) !== end) return null;
  if (u16(d, 51) !== 4 || d[53] !== 3 || d[54] !== 0 || d[55] !== 0) return null;
  return { at: 56, end, version: 21 };
}

/**
 * The framing of an Archicad 21 curtain wall, one of its segments, frames or panels (2026-12-08, the
 * four walls, 8 segments, 104 frames and 28 panels of a public Archicad 21 archive). Unlike a wall, these
 * keep the first section's length at byte 35 (the section ends at 39 + that word), and bytes 41 to 44 are
 * the chain's own 01 00 01 00, not a length. The base-class chain ends with 04 00 03 00 00 (a curtain
 * wall's at 47, a segment's and a frame's at 49), and the class data starts right after it. All 144 such
 * objects of that archive frame this way (4 walls, 8 segments, 104 frames, 28 panels).
 */
export function frameCurtain21(d: Uint8Array): Frame | null {
  if (d.length < 60) return null;
  const end = 39 + u32(d, 35);
  if (end > d.length || end < 60) return null;
  for (let p = 40; p + 5 <= Math.min(end, 64); p++)
    if (d[p] === 4 && d[p + 1] === 0 && d[p + 2] === 3 && d[p + 3] === 0 && d[p + 4] === 0) return { at: p + 5, end, version: 21 };
  return null;
}

/**
 * The element header of an Archicad 21 curtain wall (2026-12-08): its flags byte at `at` (52), the layer
 * (u16 at +1, a VBAttr::Layer index: 53 in all four walls), the story (i16 at +3: 0, Ground Floor), 8 zero
 * bytes, 01 00 and an i32 (0) at +13, the serial (u32 at +19), then the ID (01 00, u32 count, UTF-16) at +23.
 * The walls' own fields follow the ID (not read yet).
 */
export function curtainHeader21(d: Uint8Array, at: number): { layer: number; story: number; id: string; end: number } {
  need(at + 23 + 6 <= d.length && u16(d, at + 13) === 1, "no Archicad 21 curtain wall header");
  const s = utf16At(d, at + 23);
  need(!!s && s.text.length > 0 && s.end <= d.length, "no Archicad 21 curtain wall ID");
  return { layer: u16(d, at + 1), story: (u16(d, at + 3) << 16) >> 16, id: s!.text, end: s!.end };
}

interface Link {
  readonly tag: number;
  readonly type: string;
  readonly targets: readonly string[];
}

/** The links section after the first section. */
export function linksOf(d: Uint8Array): Link[] {
  const out: Link[] = [];
  let p = 39 + u32(d, 35);
  if (p + 6 > d.length) return out;
  const end = p + 4 + u32(d, p);
  p += 6;
  if (end > d.length) return out;
  while (p < end) {
    const tag = d[p++];
    if (tag === 0 || p + 16 > end) break;
    const type = hex(d, p, 16);
    p += 16;
    let n = 1;
    if (tag === 0x01 || tag === 0x02) {
      if (p + 4 > end) break;
      n = u32(d, p);
      p += 4;
    } else if (tag !== 0x11 && tag !== 0x12) break;
    if (p + 16 * n > end) break;
    const targets: string[] = [];
    for (let i = 0; i < n; i++, p += 16) targets.push(hex(d, p, 16));
    out.push({ tag, type, targets });
  }
  return out;
}

/** Targets of the links of a type, either side, in order. */
export function linked(links: readonly Link[], type: string): string[] {
  const out: string[] = [];
  for (const l of links) if (l.type === type) out.push(...l.targets);
  return out;
}

const finite = (...v: number[]): boolean => v.every((x) => Number.isFinite(x) && Math.abs(x) < 1e7);

export function need(ok: boolean, what: string): void {
  if (!ok) throw new Error(what);
}

const pt2 = (d: Uint8Array, o: number): Point2 => ({ x: f64(d, o), y: f64(d, o + 8) });

/** The 3D box (x0, y0, x1, y1, z0, z1) at o; null when zero or not finite. */
export function boxAt(d: Uint8Array, o: number): Box3 | null {
  if (o < 0 || o + 48 > d.length) return null;
  const v = [0, 1, 2, 3, 4, 5].map((k) => f64(d, o + 8 * k));
  if (!finite(...v) || v.every((x) => x === 0) || v[0] > v[2] || v[1] > v[3] || v[4] > v[5]) return null;
  return { min: { x: v[0], y: v[1], z: v[4] }, max: { x: v[2], y: v[3], z: v[5] } };
}

/** An overridable attribute at o: 03 00, flag, 01 00, i32 (27, 29) or 02 00, flag, i32 (25). */
export function overridable(d: Uint8Array, o: number): { value: Overridable; end: number } {
  const v = u16(d, o);
  if (v === 3 && u16(d, o + 3) === 1) return { value: { index: i32(d, o + 5), overridden: d[o + 2] !== 0 }, end: o + 9 };
  if (v === 2) return { value: { index: i32(d, o + 3), overridden: d[o + 2] !== 0 }, end: o + 7 };
  throw new Error(`no surface at ${o}`);
}

/** 01 00 + i32 at o. */
export function attr(d: Uint8Array, o: number): number {
  need(u16(d, o) === 1, `no attribute at ${o}`);
  return i32(d, o + 2);
}

interface Header {
  readonly version: Version;
  readonly layer: number;
  readonly story: number;
  readonly id: string;
  /** the element's serial number: the order elements were made in */
  readonly serial: number;
  /** after the ID: where the class's own fields start */
  readonly end: number;
  readonly gables: readonly string[];
  readonly links: readonly Link[];
  readonly frame: Frame;
}

/** The element header at p, or null when it doesn't read as one there. */
export function headerAt(d: Uint8Array, p: number, f: Frame, isWall: boolean): Omit<Header, "links" | "frame"> | null {
  if (p + 30 >= f.end || d[p + 1] !== 1 || d[p + 2] !== 0) return null;
  const layer = i32(d, p + 3);
  const story = (u16(d, p + 7) << 16) >> 16;
  if (layer < 0 || layer > 1 << 20) return null;
  let q = p + 11;
  if (f.version === 25) {
    if (u16(d, q + 4) !== 1) return null;
    q += 10;
  }
  if (u16(d, q) !== 1) return null;
  const serial = u32(d, q + 6);
  q += 10;
  const gables: string[] = [];
  if (isWall) {
    if (u16(d, q) !== 1 || u16(d, q + 6) !== 1) return null;
    const n = u32(d, q + 8);
    q += 12;
    if (q + 22 * n > f.end) return null;
    for (let k = 0; k < n; k++, q += 22) {
      if (u16(d, q) !== 6) return null;
      gables.push(hex(d, q + 2, 16));
    }
  }
  const s = utf16At(d, q);
  if (!s || s.end > f.end || s.text.length > 1000) return null;
  return { version: f.version, layer, story, id: s.text, serial, end: s.end, gables };
}

/**
 * The framework and element header of an element object. In 29 the header follows the 16 bytes, u32 m,
 * m bytes and a u32 (roofs and shells keep 8 bytes more there), in 28 the u32 m and m bytes; it is
 * looked for over a few bytes.
 */
export function headerOf(d: Uint8Array, isWall: boolean, isSlab = false): Header {
  const f = frameOf(d);
  if (!f) throw new Error("no frame");
  if (f.version === 21 || f.version === 22) return header21(d, f, isWall, isSlab);
  let p = f.at;
  if (f.version === 29) {
    need(p + 20 <= f.end, "short");
    p += 20 + u32(d, p + 16) + 4;
  } else if (f.version === 28) p += 4 + u32(d, p);
  for (let k = 0; k <= 16; k += 4) {
    const h = headerAt(d, p + k, f, isWall);
    if (h) return { ...h, links: linksOf(d), frame: f };
  }
  throw new Error("no element header");
}

/**
 * The element header of an Archicad 21 wall or slab (2026-12-07, the walls and slabs of a public Archicad 21
 * archive): a flags byte (07), the layer (u16 at +1, a VBAttr::Layer index: 2 Interior - Partition, 33 Structural
 * - Bearing, 4 Shell - Roof), the story index (i16 at +3: 0 Ground Floor, 1 Roof; the home story link says the
 * same), 8 zero bytes, 01 00 and an i32 (0), the serial (u32 at +19), then for a wall 01 00 and a u32 counter
 * (+23) and 01 00 and a u32 count of 22-byte gable records (+29), then the element ID (01 00, u32 count, UTF-16)
 * at +35 after the gables, or at +23 for a slab, which has neither list. Other classes are not read yet.
 */
export function header21(d: Uint8Array, f: Frame, isWall: boolean, isSlab: boolean): Header {
  need(isWall || isSlab, "Archicad 21 element header read for walls and slabs only");
  const p = f.at;
  const gables: string[] = [];
  let q = p + 23;
  if (isWall) {
    need(u16(d, p + 13) === 1 && u16(d, p + 23) === 1 && u16(d, p + 29) === 1, "no Archicad 21 wall lists");
    const n = u32(d, p + 31);
    q = p + 35;
    need(q + 22 * n <= f.end, "Archicad 21 gable list");
    for (let k = 0; k < n; k++, q += 22) {
      need(u16(d, q) === 6, "no gable record");
      gables.push(hex(d, q + 2, 16));
    }
  } else need(u16(d, p + 13) === 1 && u16(d, q) === 1, "no Archicad 21 slab ID");
  const s = utf16At(d, q);
  if (!s || s.end > f.end || s.text.length > 1000) throw new Error("no Archicad 21 wall ID");
  return { version: f.version, layer: u16(d, p + 1), story: (u16(d, p + 3) << 16) >> 16, id: s.text, serial: u32(d, p + 19), end: s.end, gables, links: linksOf(d), frame: f };
}

export function baseOf(o: ArchicadObject, h: Header): ConstructionBase {
  return { guid: o.guid, id: h.id, floor: linked(h.links, LINK.floor)[0] ?? null, story: h.story, layer: h.layer, version: h.version };
}

// ---- polygons ----------------------------------------------------------------------------------

/** A Polygon2D at p (02 01 + size), or null when there isn't a well-formed one. */
export function polygonAt(d: Uint8Array, p: number): { polygon: Polygon; end: number } | null {
  if (p + 9 > d.length || d[p] !== 2 || d[p + 1] !== 1 || d[p + 6] > 1 || (u16(d, p + 7) !== 0x1f && u16(d, p + 7) !== 0x0f)) return null;
  const end = p + 6 + u32(d, p + 2);
  if (end > d.length) return null;
  let q = p + 9 + 32;
  if (q + 12 > end) return null;
  const nV = u32(d, q);
  const nA = u32(d, q + 4);
  const nC = u32(d, q + 8);
  q += 12;
  if (nV === 0) return { polygon: { contours: [], arcs: [], vertexIds: [] }, end };
  if (nC === 0 || nC > nV || q + 16 * (nV + 1) + (nA ? 16 * (nA + 1) : 0) + 4 * (nC + 1) > end) return null;
  const pts: Point2[] = [];
  for (let k = 0; k <= nV; k++, q += 16) pts.push(pt2(d, q));
  const rawArcs: [number, number][] = [];
  if (nA > 0) {
    q += 16;
    for (let k = 0; k < nA; k++, q += 16) rawArcs.push([u32(d, q), f64(d, q + 8)]);
  }
  const ends: number[] = [];
  for (let k = 0; k <= nC; k++, q += 4) ends.push(u32(d, q));
  if (ends[0] !== 0 || ends[nC] !== nV) return null;
  let ids: number[] | null = null;
  if (q + 6 <= end && u16(d, q) === 1 && u32(d, q + 2) === nV + 1 && q + 6 + 4 * (nV + 1) <= end) {
    ids = [];
    for (let k = 0; k <= nV; k++) ids.push(u32(d, q + 6 + 4 * k));
  }
  const contours: Point2[][] = [];
  const vertexIds: number[][] = [];
  for (let c = 0; c < nC; c++) {
    const a = ends[c] + 1;
    const b = ends[c + 1];
    // two points make a contour when both edges are arcs (a circle)
    // a contour ending past the last vertex is malformed (pts[b] was undefined, and its .x threw a TypeError)
    if (b - a < (nA > 0 ? 2 : 3) || b > nV) return null;
    const first = pts[a];
    const last = pts[b];
    if (Math.abs(first.x - last.x) > 1e-6 || Math.abs(first.y - last.y) > 1e-6) return null;
    contours.push(pts.slice(a, b));
    vertexIds.push(ids ? ids.slice(a, b) : []);
  }
  if (!contours.every((c) => c.every((v) => finite(v.x, v.y)))) return null;
  const arcs: PolygonArc[] = [];
  for (const [begin, angle] of rawArcs) {
    for (let c = 0; c < nC; c++) {
      const a = ends[c] + 1;
      if (begin >= a && begin < ends[c + 1]) {
        arcs.push({ contour: c, edge: begin - a, angle });
        break;
      }
    }
  }
  return { polygon: { contours, arcs, vertexIds }, end };
}

/** The centre of the arc from a to b turning by `angle` (counter-clockwise positive): left of a→b when positive. */
export function arcCentre(a: Point2, b: Point2, angle: number): Point2 | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 0) || angle === 0 || !Number.isFinite(angle)) return null;
  const t = len / 2 / Math.tan(angle / 2);
  return { x: (a.x + b.x) / 2 - (dy / len) * t, y: (a.y + b.y) / 2 + (dx / len) * t };
}

/** The largest turn an Archicad polygon arc can have (a full circle, with a rounding's slack). */
const ARC_LIMIT = 2 * Math.PI + 1e-9;

/** A polygon's contours as points only, arcs replaced by chords no more than `step` radians apart. */
export function flattenPolygon(p: Polygon, step = Math.PI / 18): Point2[][] {
  return p.contours.map((c, ci) => {
    const bulge = new Map<number, number>();
    for (const a of p.arcs) if (a.contour === ci) bulge.set(a.edge, a.angle);
    const out: Point2[] = [];
    for (let k = 0; k < c.length; k++) {
      const a = c[k];
      const b = c[(k + 1) % c.length];
      out.push(a);
      const angle = bulge.get(k) ?? 0;
      // an Archicad arc turns by at most a full circle: a bigger one is damaged, and its edge stays straight (uncapped, a
      // damaged arc of thousands of radians sampled for as long as its angle)
      const centre = angle && Math.abs(angle) <= ARC_LIMIT ? arcCentre(a, b, angle) : null;
      if (!centre) continue;
      const r = Math.hypot(a.x - centre.x, a.y - centre.y);
      const start = Math.atan2(a.y - centre.y, a.x - centre.x);
      // at least two segments, so a very flat arc never collapses onto its chord
      const n = Math.max(2, Math.ceil(Math.abs(angle) / step));
      for (let i = 1; i < n; i++) {
        const t = start + (angle * i) / n;
        out.push({ x: centre.x + r * Math.cos(t), y: centre.y + r * Math.sin(t) });
      }
    }
    return out;
  });
}

/** The first well-formed polygon from `from`, within `span` bytes. */
export function findPolygon(d: Uint8Array, from: number, to: number, span = 512): { polygon: Polygon; end: number; at: number } | null {
  for (let p = from; p < Math.min(to, from + span); p++) {
    if (d[p] !== 2 || d[p + 1] !== 1) continue;
    const r = polygonAt(d, p);
    if (r && r.polygon.contours.length > 0) return { ...r, at: p };
  }
  return null;
}

/** Edge records after a slab or roof outline: 01 00 01 00, count, records, then the default record. */
export function edgesAt(d: Uint8Array, p: number, end: number): { edges: SlabEdge[]; side: Overridable | null } {
  if (p + 8 > end || u16(d, p) !== 1 || u16(d, p + 2) !== 1) return { edges: [], side: null };
  const n = u32(d, p + 4);
  let q = p + 8;
  const edges: SlabEdge[] = [];
  for (let k = 0; k < n; k++) {
    need(q + 25 <= end, "edge records");
    const edge = u32(d, q);
    const angle = f64(d, q + 8);
    const s = overridable(d, q + 16);
    edges.push({ edge, angle, surface: s.value });
    q = s.end + 2;
  }
  let side: Overridable | null = null;
  if (q + 21 <= end) {
    try {
      side = overridable(d, q + 12).value;
    } catch {
      side = null;
    }
  }
  return { edges, side };
}

// ---- walls -------------------------------------------------------------------------------------

export function readWall(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>): Wall {
  const d = o.data;
  const h = headerOf(d, true);
  if (h.version === 21) return readWall21(o, h, byGuid);
  if (h.version === 22) return readWall22(o, h, byGuid);
  const E = h.end;
  const end = h.frame.end;
  need(E + 0xe9 + 30 < end, "short wall");
  const begin = pt2(d, E);
  const endPt = pt2(d, E + 16);
  const surface = (k: number): Overridable => ({ index: attr(d, E + 0x38 + 6 * k), overridden: d[E + 0x4a + k] !== 0 });
  const thickness = f64(d, E + 0x4d);
  const endThickness = f64(d, E + 0x55);
  const arcAngle = f64(d, E + 0x75);
  const topOffset = f64(d, E + 0x91);
  const height = f64(d, E + 0x99);
  const bottomOffset = f64(d, E + 0xa1);
  const profileType = u16(d, E + 0xb8);
  const slantAlpha = f64(d, E + 0xba);
  const slantBeta = f64(d, E + 0xc2);
  // most walls have a 0 at E+0xcc; a polygonal wall its corner count (u32) and its outline (a Polygon2D)
  // after it, and a few another block of their own: the fields from 03 00 02 00 02 00 02 00 on move by its length
  let polygon: Polygon | null = null;
  let F = E + 0xcd;
  if (d[E + 0xcc] !== 0) {
    let from = E + 0xcd;
    const at = d[E + 0xcc] >= 3 ? polygonAt(d, E + 0xd0) : null;
    if (at) {
      polygon = at.polygon.contours.length ? at.polygon : null;
      from = at.end;
    }
    F = findBytes(d, WALL_FIELDS, from, end);
    need(F >= 0, "no wall fields");
  }
  const buildingMaterial = attr(d, F + 8);
  const kind = u16(d, F + 20);
  const composite = attr(d, F + 22);
  need(finite(begin.x, begin.y, endPt.x, endPt.y, thickness, endThickness, arcAngle, topOffset, height, bottomOffset), "wall numbers");
  let q = F + 28 + 5;
  // in 25 and 27 a second gable list here (its records as in the header's)
  const gables = [...h.gables];
  // some Archicad 25 and 26 walls keep a 41-byte block where that list would start, and no list: the flip byte
  // comes 41 bytes later than in 25's or 28's layout (wallBlock41)
  if (h.version === 25 && wallBlock41(d, F)) q += 41;
  else if (h.version === 25 || h.version === 27) {
    need(u16(d, q) === 1, "no gable list");
    const n = u32(d, q + 2);
    q += 6;
    need(q + 22 * n <= end, "gable list");
    for (let k = 0; k < n; k++, q += 22) gables.push(hex(d, q + 2, 16));
  }
  const flipped = d[q] !== 0;
  const referenceLocation = i32(d, q + 1);
  const referenceOffset = f64(d, q + 5);
  // a polygonal wall keeps no footprint here (its own outline is its footprint)
  const footprintAt = polygonAt(d, q + 20);
  need(footprintAt !== null || polygon !== null, "no footprint polygon");
  const footprint = footprintAt && footprintAt.polygon.contours.length > 0 ? footprintAt.polygon : null;
  const box = footprintAt && footprintAt.end + 77 <= end ? boxAt(d, footprintAt.end + 4) : null;
  const outside = flipped ? -referenceOffset : referenceOffset;
  const faces = {
    outside,
    insideBegin: outside + (flipped ? thickness : -thickness),
    insideEnd: outside + (flipped ? endThickness : -endThickness),
  };
  const centre = arcCentre(begin, endPt, arcAngle);
  const indirection = linked(h.links, LINK.topIndirection)[0];
  const ind = indirection ? byGuid.get(indirection) : undefined;
  const topFloor = ind ? (linked(linksOf(ind.data), LINK.indirectionFloor)[0] ?? null) : null;
  const structure: WallStructure | null = kind === 1 ? "basic" : kind === 2 ? "composite" : kind === 3 ? "profile" : null;
  const profileObject = linked(h.links, LINK.wallProfile)[0] ?? null;
  return {
    ...baseOf(o, h),
    serial: h.serial,
    begin,
    end: endPt,
    arcAngle,
    centre,
    thickness,
    endThickness,
    bottomOffset,
    height,
    topOffset,
    topFloor,
    referenceLocation,
    referenceOffset,
    flipped,
    faces,
    profileType,
    slantAlpha,
    slantBeta,
    structure,
    buildingMaterial,
    composite,
    profileObject,
    profileParts: profileObject && byGuid.has(profileObject) ? segmentProfileParts(byGuid.get(profileObject)!.data) : [],
    surfaces: [surface(0), surface(1), surface(2)],
    footprint,
    box,
    openings: [...linked(h.links, LINK.door), ...linked(h.links, LINK.window)],
    gables,
    crops: cropsOf(gables, byGuid),
    polygon,
  };
}

/** The crops among the objects a wall names in its gable records. */
function cropsOf(gables: readonly string[], byGuid: ReadonlyMap<string, ArchicadObject>): WallCrop[] {
  return gables.flatMap((g) => {
    const o = byGuid.get(g);
    const crop = o && hex(o.data, 0, 16) === CLASS.wallCrop ? readWallCrop(o.data) : null;
    return crop ? [crop] : [];
  });
}

/**
 * A wall's crop (136 of five public samples of Archicad 25 to 30): from the class data's start (12 zero bytes later in 29's and
 * 30's), eight f64: the plane's normal and distance, then the stretch it crops as two distances along a direction (x and y), which
 * is 1 or -1 along the reference line, or all four zero for the whole wall. Then 17 bytes the same in every one, an empty box and
 * zeros, and a link to the wall. Null when it isn't so, or the plane doesn't look up.
 */
export function readWallCrop(d: Uint8Array): WallCrop | null {
  const f = frameOf(d);
  if (!f) return null;
  const at = f.at + (f.version === 29 ? 12 : 0);
  if (at + 64 > f.end) return null;
  const [x, y, z, distance, a, b, dx, dy] = Array.from({ length: 8 }, (_, k) => f64(d, at + 8 * k)) as [number, number, number, number, number, number, number, number];
  if (!finite(x, y, z, distance, a, b, dx, dy) || !(z > 0) || Math.abs(x * x + y * y + z * z - 1) > 1e-6) return null;
  if (dx === 0 && dy === 0) return { normal: { x, y, z }, distance, along: null };
  // along the reference line, but for the rounding of its angle (1 and 3.3e-16)
  if (Math.abs(dy) > 1e-6 || Math.abs(Math.abs(dx) - 1) > 1e-6) return null;
  return { normal: { x, y, z }, distance, along: dx > 0 ? { from: a, to: b } : { from: -b, to: -a } };
}

/**
 * An Archicad 21 wall, from the fields located on the walls of a public Archicad 21 archive (2026-12-07). The
 * reference line is at E and E+16, as in 25. The surfaces are three u16 indices at E+0x38 with their three
 * overridden flags at E+0x3e (25 keeps a 01 00 and an i32 for each surface, 12 bytes more). The thickness and
 * the end thickness are at E+0x41 and E+0x49. The height is at E+0x85 and the bottom offset at E+0x8d: each
 * Ground Floor wall (story 0) then tops out at 3.0 m, the Roof story's level, and the 0.4 m perimeter walls of
 * the Roof story stand 0.3 m above it. The profile type (u16) is at E+0xa0 and the slant angles at E+0xa2 and
 * E+0xaa (25's +0xb8, +0xba, +0xc2, 24 bytes less). Not located yet: the arc angle, the top offset, the reference
 * line's location and offset, the building material, the structure and the composite. So the wall is taken as
 * straight, its reference line as its centre, with no footprint or 3D box stored.
 */
export function readWall21(o: ArchicadObject, h: Header, byGuid: ReadonlyMap<string, ArchicadObject>): Wall {
  const d = o.data;
  const E = h.end;
  need(E + 0xaa + 8 <= h.frame.end, "short Archicad 21 wall");
  const begin = pt2(d, E);
  const endPt = pt2(d, E + 16);
  const thickness = f64(d, E + 0x41);
  const endThickness = f64(d, E + 0x49);
  const height = f64(d, E + 0x85);
  const bottomOffset = f64(d, E + 0x8d);
  const slantAlpha = f64(d, E + 0xa2);
  const slantBeta = f64(d, E + 0xaa);
  need(finite(begin.x, begin.y, endPt.x, endPt.y, thickness, endThickness, height, bottomOffset, slantAlpha, slantBeta), "Archicad 21 wall numbers");
  const surface = (k: number): Overridable => ({ index: u16(d, E + 0x38 + 2 * k), overridden: d[E + 0x3e + k] !== 0 });
  const outside = thickness / 2;
  const indirection = linked(h.links, LINK.topIndirection)[0];
  const ind = indirection ? byGuid.get(indirection) : undefined;
  const topFloor = ind ? (linked(linksOf(ind.data), LINK.indirectionFloor)[0] ?? null) : null;
  const profileObject = linked(h.links, LINK.wallProfile)[0] ?? null;
  return {
    ...baseOf(o, h),
    serial: h.serial,
    begin,
    end: endPt,
    arcAngle: 0,
    centre: null,
    thickness,
    endThickness,
    bottomOffset,
    height,
    topOffset: 0,
    topFloor,
    referenceLocation: 1,
    referenceOffset: outside,
    flipped: false,
    faces: { outside, insideBegin: outside - thickness, insideEnd: outside - endThickness },
    profileType: u16(d, E + 0xa0),
    slantAlpha,
    slantBeta,
    structure: null,
    buildingMaterial: -1,
    composite: -1,
    profileObject,
    profileParts: profileObject && byGuid.has(profileObject) ? segmentProfileParts(byGuid.get(profileObject)!.data) : [],
    surfaces: [surface(0), surface(1), surface(2)],
    footprint: null,
    box: null,
    openings: [...linked(h.links, LINK.door), ...linked(h.links, LINK.window)],
    gables: [...h.gables],
    crops: cropsOf(h.gables, byGuid),
    polygon: null,
  };
}

/**
 * An Archicad 22 wall (2026-12-21, a public Archicad 22 save against its Archicad 26 twin, the same 76 walls by GUID).
 * Its header is Archicad 21's (header21 reads it: layer, story, ID at +41 after E-8). The body keeps 26's fields
 * moved to 22's offsets, with every attribute an u16 index (not 01 00 + i32) and no 41-byte block or WALL_FIELDS run:
 *   begin E, end E+16; surfaces u16 at E+0x38, +0x3a, +0x3c, overridden flags at E+0x3e..0x40 (26: +0x38/+0x3e/+0x44);
 *   thickness E+0x41, end thickness E+0x49 (26: +0x4d/+0x55); top offset E+0x7d (26: +0x91; 5 walls non-zero, all match);
 *   height E+0x85 and bottom offset E+0x8d (26: +0x99/+0xa1); profile type u16 E+0xa0; slant alpha E+0xa2, beta E+0xaa;
 *   structure u16 E+0xbb (1 basic, 2 composite, 3 profile), building material u16 E+0xbd, composite u16 E+0xbf;
 *   flip byte E+0xc7 (flipped in 71 of 76 walls, and only there); reference location i32 and offset f64 after it:
 *   the reference offset f64 is at E+0xd7 (4 walls non-zero, all match), the location i32 at E+0xd3.
 * Arc angle: at E+0x61 (26: +0x75; all 76 walls zero, so not seen). No footprint or polygon in these walls.
 */
export function readWall22(o: ArchicadObject, h: Header, byGuid: ReadonlyMap<string, ArchicadObject>): Wall {
  const d = o.data;
  const E = h.end;
  need(E + 0xcf <= h.frame.end, "short Archicad 22 wall");
  const begin = pt2(d, E);
  const endPt = pt2(d, E + 16);
  const surface = (k: number): Overridable => ({ index: u16(d, E + 0x38 + 2 * k), overridden: d[E + 0x3e + k] !== 0 });
  const thickness = f64(d, E + 0x41);
  const endThickness = f64(d, E + 0x49);
  const arcAngle = f64(d, E + 0x61);
  const topOffset = f64(d, E + 0x7d);
  const height = f64(d, E + 0x85);
  const bottomOffset = f64(d, E + 0x8d);
  const profileType = u16(d, E + 0xa0);
  const slantAlpha = f64(d, E + 0xa2);
  const slantBeta = f64(d, E + 0xaa);
  const kind = u16(d, E + 0xbb);
  const buildingMaterial = u16(d, E + 0xbd);
  const composite = u16(d, E + 0xbf);
  const flipped = d[E + 0xc7] !== 0;
  // one wall (the same GUID in 22, 23 and 24, with a -0.06 reference offset in 26) keeps its reference fields elsewhere:
  // where they are not plausible here they read as 0, not as garbage (the wall's own tail is not decoded yet)
  const refLoc = i32(d, E + 0xd3);
  const refOff = f64(d, E + 0xd7);
  const plausible = Math.abs(refOff) < 1e3 && (refOff === 0 || Math.abs(refOff) > 1e-6);
  const referenceLocation = plausible && refLoc >= 0 && refLoc <= 10 ? refLoc : 0;
  const referenceOffset = plausible ? refOff : 0;
  need(finite(begin.x, begin.y, endPt.x, endPt.y, thickness, endThickness, arcAngle, topOffset, height, bottomOffset, slantAlpha, slantBeta), "Archicad 22 wall numbers");
  const outside = flipped ? -referenceOffset : referenceOffset;
  const faces = {
    outside,
    insideBegin: outside + (flipped ? thickness : -thickness),
    insideEnd: outside + (flipped ? endThickness : -endThickness),
  };
  const centre = arcCentre(begin, endPt, arcAngle);
  const indirection = linked(h.links, LINK.topIndirection)[0];
  const ind = indirection ? byGuid.get(indirection) : undefined;
  const topFloor = ind ? (linked(linksOf(ind.data), LINK.indirectionFloor)[0] ?? null) : null;
  const structure: WallStructure | null = kind === 1 ? "basic" : kind === 2 ? "composite" : kind === 3 ? "profile" : null;
  const profileObject = linked(h.links, LINK.wallProfile)[0] ?? null;
  return {
    ...baseOf(o, h),
    serial: h.serial,
    begin,
    end: endPt,
    arcAngle,
    centre,
    thickness,
    endThickness,
    bottomOffset,
    height,
    topOffset,
    topFloor,
    referenceLocation,
    referenceOffset,
    flipped,
    faces,
    profileType,
    slantAlpha,
    slantBeta,
    structure,
    buildingMaterial,
    composite,
    profileObject,
    profileParts: profileObject && byGuid.has(profileObject) ? segmentProfileParts(byGuid.get(profileObject)!.data) : [],
    surfaces: [surface(0), surface(1), surface(2)],
    footprint: null,
    box: null,
    openings: [...linked(h.links, LINK.door), ...linked(h.links, LINK.window)],
    gables: [...h.gables],
    crops: cropsOf(h.gables, byGuid),
    polygon: null,
  };
}

export const WALL_FIELDS = [3, 0, 2, 0, 2, 0, 2, 0, 1, 0];

/**
 * Whether the wall body has the 41-byte block at F+28, where 25's second gable list starts: 01 05 00 01 00, 35 zero
 * bytes and 01. It is in 71 of the 76 walls of kuvbur/AddOn_SomeStuff's test_26.pln (saved by Archicad 26) and
 * test_27.pln (saved by 25), the same 41 bytes in each, and in no wall of their 28 save, where the flip byte follows
 * the composite directly. The five other walls of those files have no such block and read through 25's list. Its
 * meaning is not known (2026-12-08).
 */
export function wallBlock41(d: Uint8Array, F: number): boolean {
  const o = F + 28;
  if (o + 41 > d.length) return false;
  if (d[o] !== 1 || d[o + 1] !== 5 || d[o + 2] !== 0 || d[o + 3] !== 1 || d[o + 4] !== 0 || d[o + 40] !== 1) return false;
  for (let k = 5; k < 40; k++) if (d[o + k] !== 0) return false;
  return true;
}

// ---- slabs -------------------------------------------------------------------------------------

/**
 * An Archicad 22 slab (class Ceil; 2026-12-21, a public Archicad 22 save against its 26 twin, the one slab by GUID). The level,
 * reference plane, offset from the top and thickness are at E, E+8, E+9 and E+0x11, as in 26. Then the top surface
 * (01 00, a flag byte at +0x1b, u16 index at +0x1c; 52 in both files), the bottom surface (01 00, flag at +0x20, u16
 * at +0x21; 22), and after them the structure (u16 at +0x2f: 2 composite), the building material (u16 at +0x31: 5)
 * and the composite (u16 at +0x33: 21), all as 26 has them (26: 5, 21, composite). The outline is the first Polygon2D
 * after E+0x23 (4 points, with its coordinates as in 22's own wall, see readWall22). Its edge records (22 bytes each:
 * u32, u32, f64 angle, 01 00 and an i32 surface) and the side surface are not decoded yet: no edges, no side.
 */
export function readSlab22(o: ArchicadObject, h: Header): Slab {
  const d = o.data;
  const E = h.end;
  const level = f64(d, E);
  const referencePlane = d[E + 8];
  const offsetFromTop = f64(d, E + 9);
  const thickness = f64(d, E + 0x11);
  need(finite(level, offsetFromTop, thickness) && thickness > 0, "Archicad 22 slab numbers");
  const top: Overridable = { index: u16(d, E + 0x1c), overridden: d[E + 0x1b] !== 0 };
  const bottom: Overridable = { index: u16(d, E + 0x21), overridden: d[E + 0x20] !== 0 };
  const kind = u16(d, E + 0x2f);
  const buildingMaterial = u16(d, E + 0x31);
  const composite = u16(d, E + 0x33);
  const outline = findPolygon(d, E + 0x23, h.frame.end, 256);
  need(outline !== null, "no Archicad 22 slab outline");
  return {
    ...baseOf(o, h),
    level,
    referencePlane,
    offsetFromTop,
    thickness,
    top: level + offsetFromTop,
    outline: outline!.polygon,
    structure: kind === 1 ? "basic" : kind === 2 ? "composite" : null,
    buildingMaterial,
    composite,
    surfaces: { top, bottom, side: null },
    edges: [],
    box: boxAt(d, h.frame.end - 49),
  };
}

export function readSlab(o: ArchicadObject): Slab {
  const d = o.data;
  const h = headerOf(d, false, true);
  if (h.version === 21) return readSlab21(o, h);
  if (h.version === 22) return readSlab22(o, h);
  const E = h.end;
  const end = h.frame.end;
  const level = f64(d, E);
  const referencePlane = d[E + 8];
  const offsetFromTop = f64(d, E + 9);
  const thickness = f64(d, E + 0x11);
  need(finite(level, offsetFromTop, thickness), "slab numbers");
  const top = overridable(d, E + 0x19);
  const bottom = overridable(d, top.end);
  const S = bottom.end;
  const buildingMaterial = attr(d, S + 0x1c);
  const kind = u16(d, S + 0x28);
  const composite = attr(d, S + 0x2a);
  const outline = findPolygon(d, S + 0x30, end);
  need(outline !== null, "no outline");
  const { edges, side } = edgesAt(d, outline!.end, end);
  return {
    ...baseOf(o, h),
    level,
    referencePlane,
    offsetFromTop,
    thickness,
    top: level + offsetFromTop,
    outline: outline!.polygon,
    structure: kind === 1 ? "basic" : kind === 2 ? "composite" : null,
    buildingMaterial,
    composite,
    surfaces: { top: top.value, bottom: bottom.value, side },
    edges,
    box: boxAt(d, end - 49),
  };
}

/**
 * An Archicad 21 slab (class Ceil), from the slabs of a public Archicad 21 archive (2026-12-07): the level above
 * the home story (f64 at E), the reference plane (E+8), the offset from the top (E+9) and the thickness (E+0x11).
 * Its outline is the first Polygon2D after E+0x19. Its two overridden surfaces and its edge records are not
 * located: the surfaces are read as -1 (no attribute) and there are no edge records. The Roof story's slab has a
 * level of 0.3 m and thickness 0.3 m, so its top is 3.3 m, where the parapets of the same building stand.
 */
export function readSlab21(o: ArchicadObject, h: Header): Slab {
  const d = o.data;
  const E = h.end;
  const level = f64(d, E);
  const referencePlane = d[E + 8];
  const offsetFromTop = f64(d, E + 9);
  const thickness = f64(d, E + 0x11);
  need(finite(level, offsetFromTop, thickness) && thickness > 0, "Archicad 21 slab numbers");
  const outline = findPolygon(d, E + 0x19, h.frame.end, 256);
  need(outline !== null, "no Archicad 21 slab outline");
  const none: Overridable = { index: -1, overridden: false };
  return {
    ...baseOf(o, h),
    level,
    referencePlane,
    offsetFromTop,
    thickness,
    top: level + offsetFromTop,
    outline: outline!.polygon,
    structure: null,
    buildingMaterial: -1,
    composite: -1,
    surfaces: { top: none, bottom: none, side: null },
    edges: [],
    box: null,
  };
}

// ---- roofs and shells --------------------------------------------------------------------------

/** The fields roofs and shells open with: thickness, two surfaces, two attributes; `o` is where the pivot frame starts. */
// after a roof's or shell's two surfaces: two attributes (not the building material), then a u16 and
// 02 00 02 00 02 00 (as a wall's), the building material, and 12 bytes on the structure (u16 1 basic,
// 2 composite) and the composite
export function shellBase(d: Uint8Array, E: number): { thickness: number; surfaces: [Overridable, Overridable]; buildingMaterial: number; composite: number; structure: "basic" | "composite" | null; o: number } {
  const thickness = f64(d, E + 1);
  const a = overridable(d, E + 9);
  const b = overridable(d, a.end);
  need(u16(d, b.end + 14) === 2 && u16(d, b.end + 16) === 2 && u16(d, b.end + 18) === 2, "no roof fields");
  const buildingMaterial = attr(d, b.end + 20);
  const kind = u16(d, b.end + 32);
  const composite = attr(d, b.end + 34);
  return { thickness, surfaces: [a.value, b.value], buildingMaterial, composite, structure: kind === 1 ? "basic" : kind === 2 ? "composite" : null, o: b.end + 42 };
}

export function readRoof(o: ArchicadObject): Roof {
  const d = o.data;
  const h = headerOf(d, false);
  const E = h.end;
  const end = h.frame.end;
  const sb = shellBase(d, E);
  const p = sb.o;
  need(p + 190 < end, "short roof");
  const cos = f64(d, p + 22);
  const sin = f64(d, p + 30);
  const level = f64(d, p + 131);
  const degrees = f64(d, p + 140);
  const pivotEnd = pt2(d, p + 148);
  const pivotBegin = pt2(d, p + 164);
  need(finite(sb.thickness, cos, sin, level, degrees, pivotEnd.x, pivotEnd.y, pivotBegin.x, pivotBegin.y) && Math.abs(Math.hypot(cos, sin) - 1) < 1e-6, "roof numbers");
  const atOutline = polygonAt(d, p + 184);
  const outline = atOutline ?? findPolygon(d, p + 150, end);
  // the side it rises on, where the outline is where it's expected (else the field isn't known)
  const side = atOutline && u16(d, p + 180) === 1 ? -1 : 1;
  need(outline !== null && outline.polygon.contours.length > 0, "no outline");
  const { edges } = edgesAt(d, outline!.end, end);
  return {
    ...baseOf(o, h),
    thickness: sb.thickness,
    pivot: { begin: pivotBegin, end: pivotEnd },
    side,
    slope: (degrees * Math.PI) / 180,
    level,
    outline: outline!.polygon,
    structure: sb.structure,
    buildingMaterial: sb.buildingMaterial,
    composite: sb.composite,
    surfaces: sb.surfaces,
    edges,
    openings: linked(h.links, LINK.skylight),
  };
}

/**
 * A wall's top above its home story. Top-linked walls keep their top at the linked story's level plus
 * the top offset, so this needs the story levels (EDB::Floor GUID → level, e.g. from readAttributes'
 * stories). Falls back to bottom offset + stored height when the top isn't linked or a level is missing.
 */
export function wallTop(wall: Wall, levelOf: (floor: string) => number | undefined): number {
  if (wall.topFloor !== null && wall.floor !== null) {
    const top = levelOf(wall.topFloor);
    const home = levelOf(wall.floor);
    if (top !== undefined && home !== undefined) return top + wall.topOffset - home;
  }
  return wall.bottomOffset + wall.height;
}

/** A roof's underside height above its home story at plan point (x, y); add thickness / cos(slope) for the top. */
export function roofUndersideAt(roof: Roof, x: number, y: number): number {
  const dx = roof.pivot.end.x - roof.pivot.begin.x;
  const dy = roof.pivot.end.y - roof.pivot.begin.y;
  const len = Math.hypot(dx, dy) || 1;
  const side = (-(x - roof.pivot.begin.x) * dy + (y - roof.pivot.begin.y) * dx) / len;
  return roof.level + roof.side * side * Math.tan(roof.slope);
}

/**
 * A shell's placement. `marker` is the byte before the matrix's 00 01 xx 00 tag: 0x80 in Archicad 25 and later
 * (the revolved shell's class), 0x8a in Archicad 23's shell class (bacde1ec…, one sample: its matrix is an identity
 * rotation at payload +352, translation about (3.12, 5.07, 2.72)).
 */
export function readShell(o: ArchicadObject, marker = 0x80): Shell {
  const d = o.data;
  const h = headerOf(d, false);
  const E = h.end;
  const end = h.frame.end;
  const sb = shellBase(d, E);
  need(finite(sb.thickness), "shell numbers");
  let origin: Point3 | null = null;
  let matrix: number[] | null = null;
  for (let p = sb.o; p + 4 + 96 <= Math.min(end, sb.o + 512); p++) {
    if (d[p] !== 0 || d[p + 1] !== 1 || d[p + 2] !== marker || d[p + 3] !== 0) continue;
    const m = Array.from({ length: 12 }, (_, k) => f64(d, p + 4 + 8 * k));
    const col = (c: number): number => Math.hypot(m[c], m[4 + c], m[8 + c]);
    if (!finite(...m) || Math.abs(col(0) - 1) > 1e-3 || Math.abs(col(1) - 1) > 1e-3 || Math.abs(col(2) - 1) > 1e-3) continue;
    matrix = m;
    const z = f64(d, p - 8);
    const pt = pt2(d, p - 24);
    if (finite(pt.x, pt.y, z)) origin = { ...pt, z };
    break;
  }
  const revolved = matrix ? revolvedProfile(d, sb.o, end) : null;
  const { thickness, surfaces, buildingMaterial, composite, structure } = sb;
  return { ...baseOf(o, h), thickness, origin, matrix, surfaces, buildingMaterial, composite, structure, ...(revolved ? { revolved } : {}) };
}

/**
 * A revolved shell's profile and turn. The profile is a polyline record: a byte, 00 3b 00, its box
 * (x min, y min, x max, y max), the point count n (u32) and the arc count (u32), 20 bytes, the n points
 * (x, y; a closed profile repeats its first at its end), 16 bytes, then each arc (begin and end point,
 * counted from 1, u32, and its angle, f64, counter-clockwise positive). Later come the slant, the
 * revolution angle and the distortion (f64; a plain revolution has π/2, its turn, π/2), three bytes, a
 * u32 and the segments a full circle is drawn with (u32). The profile's x runs along the axis and its y
 * out from it: Recreation Center's domes are 1.01 m high and 3.3 m across in Archicad's own sections
 * and their hotspots, from a profile whose x reaches 1.012 and whose y reaches 1.65.
 */
export function revolvedProfile(d: Uint8Array, from: number, end: number): Shell["revolved"] | null {
  for (let q = from; q + 64 <= end && q < d.length; q++) {
    if (d[q + 1] !== 0 || d[q + 2] !== 0x3b || d[q + 3] !== 0) continue;
    // no closure over the loop's variables here: one makes a scope for every byte tried
    const box = [f64(d, q + 4), f64(d, q + 12), f64(d, q + 20), f64(d, q + 28)];
    const n = u32(d, q + 36);
    const na = u32(d, q + 40);
    if (!finite(...box) || box[0] > box[2] || box[1] > box[3] || n < 2 || n > 100000 || na > n) continue;
    const arcsAt = q + 64 + 16 * n + 16;
    if (arcsAt + 16 * na > end) continue;
    const pts: Point2[] = [];
    for (let i = 0; i < n; i++) pts.push({ x: f64(d, q + 64 + 16 * i), y: f64(d, q + 72 + 16 * i) });
    let inBox = true;
    for (const p of pts)
      if (!(finite(p.x, p.y) && p.x >= box[0] - 1e-6 && p.x <= box[2] + 1e-6 && p.y >= box[1] - 1e-6 && p.y <= box[3] + 1e-6)) {
        inBox = false;
        break;
      }
    if (!inBox) continue;
    const closed = n > 2 && Math.hypot(pts[0].x - pts[n - 1].x, pts[0].y - pts[n - 1].y) < 1e-9;
    const corners = closed ? pts.slice(0, -1) : pts;
    const arcs: { contour: number; edge: number; angle: number }[] = [];
    for (let i = 0; i < na; i++) {
      const a = u32(d, arcsAt + 16 * i);
      const b = u32(d, arcsAt + 16 * i + 4);
      const angle = f64(d, arcsAt + 16 * i + 8);
      if (a < 1 || b !== a + 1 || b > n || !finite(angle)) return null;
      arcs.push({ contour: 0, edge: a - 1, angle });
    }
    // an open profile ends at its last corner: no arc is on the edge flattenPolygon closes it with
    const flat = flattenPolygon({ contours: [corners], arcs, vertexIds: [[]] })[0];
    for (let p = arcsAt + 16 * na; p + 35 <= end; p++) {
      const slant = f64(d, p);
      const turn = f64(d, p + 8);
      const distortion = f64(d, p + 16);
      if (Math.abs(slant - Math.PI / 2) > 1e-9 || !(turn > 1e-6 && turn <= 2 * Math.PI + 1e-9)) continue;
      if (Math.abs(distortion - Math.PI / 2) > 1e-9) return null;
      const segments = u32(d, p + 31);
      return { profile: flat, closed, angle: Math.min(turn, 2 * Math.PI), segments: segments >= 3 && segments <= 720 ? segments : 36 };
    }
    return null;
  }
  return null;
}

// ---- meshes ------------------------------------------------------------------------------------

/**
 * A mesh outline's contours, with its arc edges turned into points. Archicad 30 stores a terrain's
 * outline with arc edges (the German demo's 13 terrains; no other mesh of the samples has one): the
 * polygon keeps only the points at the arc ends. Where the mesh's cache holds the outline loop (its
 * own tessellation of the arcs) and the loop follows every arc, the loop is the outline; otherwise the
 * arcs are flattened. A mesh with no arcs keeps its polygon as read.
 */
export function meshOutline(poly: Polygon, cache: ArchicadObject | undefined): { contours: readonly (readonly Point2[])[]; vertexIds: readonly (readonly number[])[] } {
  if (poly.arcs.length === 0) return { contours: poly.contours, vertexIds: poly.vertexIds };
  const verts = cache ? readMeshCacheVertices(cache.data) : null;
  const loop = verts && poly.contours.length === 1 ? readMeshCacheOutline(cache!.data) : null;
  if (verts && loop) {
    const ring = loop.map((k): Point2 => ({ x: verts[k].x, y: verts[k].y }));
    if (loopFollowsArcs(ring, poly)) return { contours: [ring], vertexIds: [[]] };
  }
  return { contours: flattenPolygon(poly), vertexIds: poly.contours.map(() => []) };
}

/**
 * Whether a closed loop runs through every point of a one-contour polygon and, for each arc, its run
 * of the loop from the arc's start to its end stays on the arc's circle to within 0.1% of its radius
 * (the cache's tessellation of an arc sits on its chords, 1e-4 of a radius at most in the German
 * Archicad 30 terrains).
 */
export function loopFollowsArcs(ring: readonly Point2[], poly: Polygon): boolean {
  const n = ring.length;
  const at = (p: Point2): number => ring.findIndex((q) => Math.abs(q.x - p.x) < 1e-9 && Math.abs(q.y - p.y) < 1e-9);
  const c0 = poly.contours[0];
  for (const arc of poly.arcs) {
    if (arc.contour !== 0) return false;
    const a = c0[arc.edge];
    const b = c0[(arc.edge + 1) % c0.length];
    const centre = Math.abs(arc.angle) <= ARC_LIMIT ? arcCentre(a, b, arc.angle) : null;
    if (!centre) return false;
    const r = Math.hypot(a.x - centre.x, a.y - centre.y);
    let k = at(a);
    const end = at(b);
    if (k < 0 || end < 0) return false;
    for (let s = 0; ; s++) {
      const q = ring[k];
      if (Math.abs(Math.hypot(q.x - centre.x, q.y - centre.y) - r) > 1e-3 * r) return false;
      if (k === end) break;
      if (s > n) return false;
      k = (k + 1) % n;
    }
  }
  return true;
}

export function readMesh(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>): Mesh {
  const d = o.data;
  const h = headerOf(d, false);
  // the cache's vertex table, when the mesh has a cache of that layout: its heights fill the outline
  const cacheGuid = linked(h.links, LINK.meshCache)[0];
  const cacheObject = cacheGuid !== undefined ? byGuid.get(cacheGuid) : undefined;
  const cacheVertices = cacheObject ? readMeshCacheVertices(cacheObject.data) : null;
  const E = h.end;
  const end = h.frame.end;
  const level = f64(d, E);
  const surfaces: [number, number] = [attr(d, E + 8), attr(d, E + 14)];
  // then 02 00 02 00, the building material, eight bytes, 01 00, a third surface and a flag for each of the three
  const flagged = E + 47 <= end && u16(d, E + 20) === 2 && u16(d, E + 22) === 2 && u16(d, E + 24) === 1 && u16(d, E + 36) === 1 && u16(d, E + 38) === 1;
  const buildingMaterial = flagged ? i32(d, E + 26) : -1;
  const overridden: [boolean, boolean] = [!flagged || d[E + 44] !== 0, !flagged || d[E + 45] !== 0];
  const skirt = f64(d, E + 0x37);
  need(finite(level, skirt), "mesh numbers");
  const outline = polygonAt(d, E + 0x6a) ?? findPolygon(d, E + 0x3f, end);
  need(outline !== null && outline.polygon.contours.length > 0, "no outline");
  let q = outline!.end + 12;
  need(q + 8 <= end && u16(d, q) === 1 && u16(d, q + 2) === 1, "no level points");
  const n = u32(d, q + 4);
  q += 8;
  need(q + 30 * n <= end, "level points");
  const points: Point3[] = [];
  for (let k = 0; k < n; k++, q += 30) {
    need(u16(d, q) === 1, "level point");
    points.push({ x: f64(d, q + 2), y: f64(d, q + 10), z: f64(d, q + 18) });
  }
  need(q + 6 <= end && u16(d, q) === 1, "no ridges");
  const nr = u32(d, q + 2);
  q += 6;
  need(q + 4 * nr + 6 <= Math.min(end, d.length), "ridges");
  const ridges: number[][] = [];
  let from = 0;
  for (let k = 0; k < nr; k++, q += 4) {
    const last = u32(d, q);
    need(last >= from && last <= n, "ridge end");
    if (last - from >= 2) ridges.push(Array.from({ length: last - from }, (_, i) => from + i));
    from = last;
  }
  q += 4 + 2;
  need(q + 8 <= end && u16(d, q) === 1 && u16(d, q + 2) === 1, "no heights");
  const nz = u32(d, q + 4);
  q += 8;
  need(q + 12 * nz <= end, "heights");
  const heights = new Map<number, number>();
  for (let k = 0; k < nz; k++, q += 12) heights.set(u32(d, q), f64(d, q + 4));
  const poly = outline!.polygon;
  const shape = meshOutline(poly, cacheObject);
  // a vertex's height is its list entry when that is not 0; the list gives 0 for 171 outline vertices of
  // the samples' meshes whose cache vertex (the same xy) is metres high (5.5 to 21.5 m on SITE-004) beside vertices at the same height,
  // so a 0 there is the list's gap and the cache's height stands; without a cache it is 0
  const lifted = shape.contours.map((c, ci) =>
    c.map((v, vi) => {
      const listed = heights.get(shape.vertexIds[ci]?.[vi] ?? -1);
      const fromCache = cacheVertices ? cacheHeightAt(cacheVertices, v.x, v.y) : undefined;
      return { x: v.x, y: v.y, z: listed !== undefined && listed !== 0 ? listed : (fromCache ?? listed ?? 0) };
    }),
  );
  need(lifted.every((c) => c.every((v) => finite(v.z))) && points.every((v) => finite(v.x, v.y, v.z)), "mesh heights");
  // Archicad's triangles, used only when they tile the outline; a vertex takes the height the mesh
  // gives its xy (outline, then level points) and the cache's own height otherwise
  const indexed = cacheObject && cacheVertices ? readMeshCacheTriangles(cacheObject.data) : null;
  const known = [...lifted.flat(), ...points];
  const cacheTriangles =
    indexed && cacheVertices && trianglesCoverOutline(indexed, cacheVertices, shape.contours)
      ? indexed.map((t) => t.map((i): Point3 => {
          const v = cacheVertices[i];
          const hit = known.find((p) => Math.abs(p.x - v.x) < 1e-9 && Math.abs(p.y - v.y) < 1e-9);
          return { x: v.x, y: v.y, z: hit ? hit.z : v.z };
        }) as [Point3, Point3, Point3])
      : undefined;
  return {
    ...baseOf(o, h),
    level,
    skirt,
    outline: lifted,
    outlinePolygon: poly,
    points,
    ridges,
    surfaces,
    overridden,
    buildingMaterial,
    box: boxAt(d, end - 49),
    ...(cacheTriangles ? { cacheTriangles } : {}),
  };
}

// ---- morphs ------------------------------------------------------------------------------------

export interface Body {
  readonly vertices: Float64Array;
  readonly edges: Uint32Array;
  readonly triangles: Uint32Array;
  readonly surfaces: Int32Array;
  readonly failed: number;
}

/** A VBElem::BodyData's mesh at p (the vertex count), triangulated; throws when the layout doesn't hold. */
export function bodyAt(d: Uint8Array, p: number): Body {
  let q = p;
  const take = (n: number): number => {
    need(q + n <= d.length, "body ends early");
    const at = q;
    q += n;
    return at;
  };
  const nV = u32(d, take(4));
  need(nV < 1e7 && q + 24 * nV <= d.length, "vertex count");
  const vertices = new Float64Array(3 * nV);
  for (let k = 0; k < 3 * nV; k++) vertices[k] = f64(d, take(8));
  const nCurve = u32(d, take(4));
  need(nCurve < 1e7, "curve count");
  take(8 * nCurve);
  const nE = u32(d, take(4));
  need(nE < 1e7 && q + 24 * nE <= d.length, "edge count");
  const ev = new Uint32Array(2 * nE);
  for (let k = 0; k < nE; k++) {
    const at = take(24);
    ev[2 * k] = u32(d, at + 8);
    ev[2 * k + 1] = u32(d, at + 12);
    need(ev[2 * k] < nV && ev[2 * k + 1] < nV, "edge vertex");
  }
  const nP = u32(d, take(4));
  need(nP < 1e7 && q + 4 * nP <= d.length, "polygon edge count");
  const pe = new Int32Array(nP);
  for (let k = 0; k < nP; k++) {
    pe[k] = i32(d, take(4));
    need(Math.abs(pe[k]) <= nE, "polygon edge");
  }
  const nN = u32(d, take(4));
  need(nN < 1e7 && q + 24 * nN <= d.length, "normal count");
  const normals = new Float64Array(3 * nN);
  for (let k = 0; k < 3 * nN; k++) normals[k] = f64(d, take(8));
  const nG = u32(d, take(4));
  need(nG < 1e7 && q + 40 * nG <= d.length, "polygon count");
  const pg: { normal: number; first: number; last: number }[] = [];
  for (let k = 0; k < nG; k++) {
    const at = take(40);
    const first = i32(d, at + 24);
    const last = i32(d, at + 28);
    need(first >= 0 && last < nP && first <= last + 1, "polygon range");
    pg.push({ normal: i32(d, at + 20), first, last });
  }
  // vertex flag bits, then one surface per polygon
  const bits = u32(d, take(4));
  const polySurface = new Int32Array(nG).fill(-1);
  if (bits < 1e8 && q + Math.ceil(bits / 8) + 6 <= d.length) {
    q += Math.ceil(bits / 8);
    if (u16(d, q) === 1 && u32(d, q + 2) === nG) {
      let r = q + 6;
      try {
        for (let k = 0; k < nG; k++) {
          const s = overridable(d, r);
          polySurface[k] = s.value.overridden ? s.value.index : -1;
          r = s.end;
        }
      } catch {
        polySurface.fill(-1);
      }
    }
  }
  const tris: number[] = [];
  const triSurface: number[] = [];
  let failed = 0;
  for (let g = 0; g < nG; g++) {
    const { first, last, normal } = pg[g];
    const loops: number[][] = [[]];
    for (let k = first; k <= last; k++) {
      const e = pe[k];
      if (e === 0) {
        if (loops[loops.length - 1].length > 0) loops.push([]);
        continue;
      }
      const i = Math.abs(e) - 1;
      loops[loops.length - 1].push(e > 0 ? ev[2 * i] : ev[2 * i + 1]);
    }
    const rings = loops.filter((l) => l.length >= 3);
    if (rings.length === 0) {
      if (last >= first) failed++;
      continue;
    }
    // the face normal: stored, else from the outline (Newell)
    let nx = 0;
    let ny = 0;
    let nz = 0;
    const ni = Math.abs(normal) - 1;
    if (ni >= 0 && ni < nN) {
      const s = normal < 0 ? -1 : 1;
      nx = s * normals[3 * ni];
      ny = s * normals[3 * ni + 1];
      nz = s * normals[3 * ni + 2];
    }
    if (Math.hypot(nx, ny, nz) < 1e-9) {
      const r = rings[0];
      for (let k = 0; k < r.length; k++) {
        const a = 3 * r[k];
        const b = 3 * r[(k + 1) % r.length];
        nx += (vertices[a + 1] - vertices[b + 1]) * (vertices[a + 2] + vertices[b + 2]);
        ny += (vertices[a + 2] - vertices[b + 2]) * (vertices[a] + vertices[b]);
        nz += (vertices[a] - vertices[b]) * (vertices[a + 1] + vertices[b + 1]);
      }
    }
    const nl = Math.hypot(nx, ny, nz);
    if (!(nl > 1e-12)) {
      failed++;
      continue;
    }
    nx /= nl;
    ny /= nl;
    nz /= nl;
    // a basis in the face's plane
    const ax = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ux = ny * ax[2] - nz * ax[1];
    let uy = nz * ax[0] - nx * ax[2];
    let uz = nx * ax[1] - ny * ax[0];
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const vx = ny * uz - nz * uy;
    const vy = nz * ux - nx * uz;
    const vz = nx * uy - ny * ux;
    const flat: number[] = [];
    const idx: number[] = [];
    const holes: number[] = [];
    rings.forEach((r, ri) => {
      if (ri > 0) holes.push(idx.length);
      for (const v of r) {
        const a = 3 * v;
        flat.push(vertices[a] * ux + vertices[a + 1] * uy + vertices[a + 2] * uz, vertices[a] * vx + vertices[a + 1] * vy + vertices[a + 2] * vz);
        idx.push(v);
      }
    });
    const t = earcut(flat, holes.length ? holes : undefined, 2);
    if (t.length === 0) {
      failed++;
      continue;
    }
    for (let k = 0; k < t.length; k += 3) {
      let a = idx[t[k]];
      const b = idx[t[k + 1]];
      let c = idx[t[k + 2]];
      // wind counter-clockwise around the face normal
      const e1 = [vertices[3 * b] - vertices[3 * a], vertices[3 * b + 1] - vertices[3 * a + 1], vertices[3 * b + 2] - vertices[3 * a + 2]];
      const e2 = [vertices[3 * c] - vertices[3 * a], vertices[3 * c + 1] - vertices[3 * a + 1], vertices[3 * c + 2] - vertices[3 * a + 2]];
      const cx = e1[1] * e2[2] - e1[2] * e2[1];
      const cy = e1[2] * e2[0] - e1[0] * e2[2];
      const cz = e1[0] * e2[1] - e1[1] * e2[0];
      if (cx * nx + cy * ny + cz * nz < 0) [a, c] = [c, a];
      tris.push(a, b, c);
      triSurface.push(polySurface[g]);
    }
  }
  return { vertices, edges: ev, triangles: Uint32Array.from(tris), surfaces: Int32Array.from(triSurface), failed };
}

/**
 * The body in a VBElem::BodyData payload: at byte 195 in Archicad 25 to 29, at 194 in 23, else looked for. A
 * read at 195 that finds no vertices gives way to one at 194 that does: in 23, 195 starts inside the vertex count,
 * and when the first vertex begins with zeros the counts there all read 0, an empty body.
 */
export function readBody(d: Uint8Array): Body {
  let at195: Body | undefined;
  let first: unknown;
  try {
    at195 = bodyAt(d, 195);
    if (at195.vertices.length > 0) return at195;
  } catch (e) {
    first = e;
  }
  try {
    const at194 = bodyAt(d, 194);
    if (at194.vertices.length > 0) return at194;
  } catch {
    // not here either
  }
  if (at195 !== undefined) return at195;
  for (let p = 60; p < Math.min(d.length - 8, 600); p++) {
    if (p === 194 || p === 195) continue;
    const n = u32(d, p);
    if (n < 3 || n > 1e6 || p + 4 + 24 * n > d.length) continue;
    try {
      return bodyAt(d, p);
    } catch {
      // keep looking
    }
  }
  throw first;
}

export function readMorph(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>): Morph {
  const d = o.data;
  const h = headerOf(d, false);
  const E = h.end;
  need(E + 5 + 96 <= h.frame.end, "short morph");
  const m = Array.from({ length: 12 }, (_, k) => f64(d, E + 5 + 8 * k));
  need(finite(...m), "morph matrix");
  const bodyGuid = linked(h.links, LINK.body)[0] ?? null;
  const bo = bodyGuid ? byGuid.get(bodyGuid) : undefined;
  need(bo !== undefined, "no body");
  const body = readBody(bo!.data);
  const v = body.vertices;
  const positions = new Float64Array(v.length);
  for (let k = 0; k < v.length; k += 3) {
    const x = v[k];
    const y = v[k + 1];
    const z = v[k + 2];
    positions[k] = m[0] * x + m[1] * y + m[2] * z + m[3];
    positions[k + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    positions[k + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  // after the matrix: two u16s, 02 00 and the building material
  const buildingMaterial = E + 111 <= h.frame.end && u16(d, E + 105) === 2 ? i32(d, E + 107) : -1;
  return { ...baseOf(o, h), matrix: m, body: bodyGuid, positions, edges: body.edges, triangles: body.triangles, triangleSurfaces: body.surfaces, buildingMaterial, failedPolygons: body.failed };
}

/** Where `pat` first is in d[from, to), or -1. */
export function findBytes(d: Uint8Array, pat: readonly number[], from: number, to: number): number {
  for (let p = from; p + pat.length <= Math.min(to, d.length); p++) {
    let k = 0;
    while (k < pat.length && d[p + k] === pat[k]) k++;
    if (k === pat.length) return p;
  }
  return -1;
}

// An opening's frame is a block 01 01 + size (0xf1, more with its own outline): 01 00 01 00, then its origin and three axes (x, y, extrusion),
// three f64 each; its size a block 01 03 + size (0x46): the shape (u32), width, height, u32 2, u16 1, u16 1,
// u16 0, the anchor (u32), its absolute height (f64), the limit (u32 0 through, 2 from an offset) and its
// offset and length (f64s), then two u32 flags; its own outline (a Polygon2D, empty unless shape 3) right after.
const OPENING_SIZE = [1, 3, 0x46, 0, 0, 0];

export function readOpening(o: ArchicadObject): Opening {
  const d = o.data;
  const h = headerOf(d, false);
  const end = h.frame.end;
  let fb = -1;
  for (let p = h.end; p + 10 + 96 <= end && p < d.length && fb < 0; p++)
    if (d[p] === 1 && d[p + 1] === 1 && u32(d, p + 2) >= 100 && u32(d, p + 2) < 4096 && u32(d, p + 6) === 0x10001) fb = p;
  need(fb >= 0, "no opening frame");
  const sb = findBytes(d, OPENING_SIZE, fb, end);
  need(sb >= 0 && sb + 76 <= end, "no opening size");
  const v3 = (p: number): Point3 => ({ x: f64(d, p), y: f64(d, p + 8), z: f64(d, p + 16) });
  const [origin, axisX, axisY, extrusion] = [0, 24, 48, 72].map((k) => v3(fb + 10 + k));
  need(finite(origin.x, origin.y, origin.z, axisX.x, axisX.y, axisX.z, axisY.x, axisY.y, axisY.z), "opening frame");
  const shape = u32(d, sb + 6);
  const width = f64(d, sb + 10);
  const height = f64(d, sb + 18);
  const anchor = u32(d, sb + 36);
  need(finite(width, height) && width >= 0 && height >= 0 && shape >= 1 && shape <= 3, "opening size");
  const polygon = shape === 3 ? (polygonAt(d, sb + 76)?.polygon ?? null) : null;
  return {
    ...baseOf(o, h),
    host: linked(h.links, LINK.host)[0] ?? null,
    database: linked(h.links, LINK.database)[0] ?? null,
    shape,
    width,
    height,
    anchor: anchor >= 1 && anchor <= 9 ? anchor : 1,
    origin,
    axisX,
    axisY,
    extrusion,
    polygon: polygon && polygon.contours.length ? polygon : null,
  };
}

const ANCHORS: readonly (readonly [number, number])[] = [[1, 1], [1, 0], [2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [0, 1], [0, 0]];

/**
 * An opening's outline in its host's frame (see Opening): the corners of its rectangle, circle (24 sides)
 * or own outline, from its anchor along its axes; null when it has no size.
 */
export function openingOutline(op: Opening): Point3[] | null {
  // column (left, middle, right) and row (top, middle, bottom) of the anchor
  const [col, row] = ANCHORS[op.anchor - 1] ?? [1, 1];
  const u0 = -(col * op.width) / 2;
  const v0 = -op.height + (row * op.height) / 2;
  let uv: [number, number][];
  if (op.polygon && op.polygon.contours.length > 0) uv = op.polygon.contours[0].map((p) => [p.x, p.y]);
  else if (op.width <= 0 || op.height <= 0) return null;
  else if (op.shape === 2)
    uv = Array.from({ length: 24 }, (_, k): [number, number] => {
      const a = (2 * Math.PI * k) / 24;
      return [u0 + (op.width / 2) * (1 + Math.cos(a)), v0 + (op.height / 2) * (1 + Math.sin(a))];
    });
  else uv = [[u0, v0], [u0 + op.width, v0], [u0 + op.width, v0 + op.height], [u0, v0 + op.height]];
  const { origin: o, axisX: x, axisY: y } = op;
  return uv.map(([u, v]) => ({ x: o.x + u * x.x + v * y.x, y: o.y + u * x.y + v * y.y, z: o.z + u * x.z + v * y.z }));
}

// ---- all ---------------------------------------------------------------------------------------

/**
 * The footprints kept in footprint objects, by the wall each one is linked to. An object holds two
 * polygons; the first is the wall's footprint (its outline lies on the wall's faces, as the wall's own
 * stored footprint does in Archicad 25 to 29), the second is not read. Only the first is kept, and only
 * for a wall whose own footprint is empty (Archicad 30 leaves every wall's own empty; 29 leaves one of 387).
 */
export function wallFootprints(list: readonly ArchicadObject[]): Map<string, Polygon> {
  const out = new Map<string, Polygon>();
  for (const o of list) {
    const d = o.data;
    const wall = linked(linksOf(d), LINK.footprintWall)[0];
    if (!wall || out.has(wall)) continue;
    // the first section starts with 01 00 01 00 03 00 00, then the polygon
    for (let p = 39; p < 64 && p + 9 <= d.length; p++) {
      if (d[p] !== 2 || d[p + 1] !== 1) continue;
      const at = polygonAt(d, p);
      if (at && at.polygon.contours.length > 0) {
        out.set(wall, at.polygon);
        break;
      }
    }
  }
  return out;
}

export function readConstruction(objects: ObjectsByClass): Construction {
  const problems: Record<string, number> = {};
  const byGuid = new Map<string, ArchicadObject>();
  for (const cls of [CLASS.body, CLASS.floorIndirection, CLASS.wallProfile, CLASS.meshCache, CLASS.wallCrop]) for (const o of objects.get(cls) ?? []) byGuid.set(o.guid, o);
  const footprints = wallFootprints(objects.get(CLASS.wallFootprint) ?? []);
  const each = <T>(cls: string, read: (o: ArchicadObject) => T): T[] => {
    const out: T[] = [];
    for (const o of objects.get(cls) ?? []) {
      try {
        out.push(read(o));
      } catch {
        const name = NAME[cls] ?? cls;
        problems[name] = (problems[name] ?? 0) + 1;
      }
    }
    return out;
  };
  return {
    walls: each(CLASS.wall, (o) => {
      const wall = readWall(o, byGuid);
      return wall.footprint ? wall : { ...wall, footprint: footprints.get(wall.guid) ?? null };
    }),
    slabs: each(CLASS.slab, readSlab),
    roofs: each(CLASS.roof, readRoof),
    meshes: each(CLASS.mesh, (o) => readMesh(o, byGuid)),
    morphs: each(CLASS.morph, (o) => readMorph(o, byGuid)),
    shells: [...each(CLASS.shell, (o) => readShell(o)), ...each(CLASS.shell23, (o) => readShell(o, 0x8a))],
    openings: each(CLASS.opening, readOpening),
    problems,
  };
}

/** For checks: the pieces below readConstruction. */
export const internals = { frameOf, frame21, frameCurtain21, curtainHeader21, headerOf, polygonAt, readBody, readWall, readSlab, readRoof, readMesh, readMorph, readShell, readOpening, CLASS, LINK };
