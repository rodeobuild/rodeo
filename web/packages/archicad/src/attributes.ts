// Archicad's stories and attributes (layers, layer combinations, pen sets, surfaces, building
// materials, composites, complex profiles, fills, line types, zone categories) and the project's
// geolocation, read from the objects of an Archicad 25, 27 or 29 file (./objects.ts). Elements
// refer to attributes by their attribute index and to their story by the GUID of its EDB::Floor
// object, so everything here is keyed for that.
//
// Every attribute object (VBAttr::*) starts its class data (at OBJECT_DATA) the same way in all
// three versions: a u16 class version (when its high byte is 1, a u32 size follows), then the
// common attribute block: 05 02, a u32 byte length of the block, 0x83 00 (Archicad 29) or 0x82 00
// (25 and 27), a u32 3, the name (01 00, u32 count, UTF-16), 01 00 and the attribute index (i32),
// a u16 of flags, 01 00, four zero bytes, a u32 time stamp and zero padding. The class's own data
// follows the block, and the object ends with a u32 length and a list of references (01 00, then
// 0x11/0x12, a 16-byte reference type and the GUID referred to). A reference to another attribute
// inside the own data is 01 00 and the i32 index. The attribute index is what elements store: in
// every sample the indices of one kind are unique within a database, run from 1 (layer
// combinations from 0, see below) and their maximum is near the count (deleted attributes leave
// gaps), and every reference between attributes (a building material's cut fill and surface, a
// composite's skins, a profile's parts, a surface's fill) resolves.
//
// A file holds one attribute set and one story structure per database: the project's own, and one
// for each hotlinked module source kept in the file (one sample has twelve). ADB::AttributeSet ends
// with a reference to its database whose reference type tells the project's own (MAIN_DATABASE)
// from a module's. ADB::AttributeContainer (one per attribute kind and set) holds a 4-letter tag
// (stored reversed: "2YAL" for layers), the GUID of the kind's current attribute (for pen sets it is
// the model view pen set: it matches the name Archicad keeps in PlanIO::GlobalVariableStore in
// every sample), its members (01, a reference type and a u32 count of object GUIDs; 11, the
// reference type and one GUID; 12, none) and, last, the GUID of its set. Attributes are grouped by
// database through those lists. A few VBAttr::PenTable objects belong to a view's settings
// (VBD::PenSet, referred to by VBD::ViewSetting) rather than to a set; they aren't returned. Unnamed VBAttr::LayerComb objects with index 0 are in
// no list: they are layer state snapshots kept for views, not combinations, and are skipped.
//
// Own data, version by version (the same in 25, 27 and 29 unless said):
//  - Layer: u32 intersection group. Flags: 1 hidden, 2 locked, 0x10 forced to wireframe.
//  - LayerComb: 01 00, u32 count, then per layer: the layer reference (01 00, i32), u8 hidden, u8
//    locked, u8 wireframe, i32 intersection group.
//  - PenTable: 01 00, u32 255, then per pen: u16 4, u32, its name ("Pen1"…), u32 index, 12 bytes,
//    f64 weight (mm on paper), u16 red, green, blue (0..65535), 4 bytes, a description.
//  - Material (surface): u16, u16 x3 colour, u16 ambient, diffuse, specular, transparency (all %),
//    shine (0..10000), transparency attenuation, u16 x3 specular colour, u16 x3 emission colour,
//    u16 emission attenuation, a fill reference (the vectorial 3D hatch), the texture name (empty
//    when none), u32 texture flags, f64 texture width and height (m) and rotation (degrees); the
//    rendering engine's parameters follow (not read). Textures are images in the embedded library,
//    named here only.
//  - BuildingMaterial: an ID string, u32 intersection priority (raw: 4200..5909 seen), the cut
//    fill reference, i16 cut fill pen, i16 cut fill background pen (-1: none), the surface
//    reference, u32 fill orientation, f64 thermal conductivity (W/mK), density (kg/m3), heat
//    capacity (J/kgK), u8, two strings, u8, f64 embodied energy, embodied carbon, two strings.
//  - CompWall: f64 total thickness, u16 skin count, 48 skin slots (05 01, u32 17, the building
//    material reference, i16 frame pen, u8 kind: 1 core, 5 finish, 6 other, f64 thickness), then
//    49 skin lines (02 00, the line type reference, u16 pen; line i is the face before skin i).
//    Flags: 4 walls, 8 slabs, 0x10 roofs, 0x20 shells.
//  - Profile: u16, u16 2, then a vector image block (09 01, u32 size). Its hatch records (03 01, u32
//    size) hold u16 0, u16 2 (14 in some, see profileParts()), u16 fill pen, i16 background pen, i32 fill, i32 building material,
//    then at +49 a polygon: u32 count of points with a dummy first one, the points (f64 x, y,
//    metres), 01 00, u32 arc count, arcs (u32 from point, u32 to point, f64 angle, radians), 01 00,
//    u32 count of contour ends with a dummy, the ends (each contour closed, first point repeated).
//    A second copy of the hatches follows the first block (not read).
//  - Fill: 8 bytes of bitmap pattern, f64 x spacing, y spacing, angle, a symbol fill's cell axes (two
//    f64 points), u16 kind (0 vectorial, 1 symbol, 2 solid with f64 percent, 4 linear gradient, 5
//    radial gradient, 6 image with the image's name), six bytes; a vectorial fill continues 01 00,
//    u32 line count and, when there are lines, a u32 byte length and the hatch lines (f64 spacing,
//    angle, offset along the line, origin x, y, u32 dash count, 4 bytes, the f64 dash lengths:
//    dash, gap, dash…). Spacings multiply the fill's x/y spacing; fills scaled with the model are
//    in metres, others in metres on paper. Flags: 1 scaled with the model, 2 cut, 4 drafting, 8
//    cover. Archicad 29 stores "Air Space" as a 0% solid fill, 25 as a vectorial fill with no lines.
//    A symbol fill continues u16, u32 dot, line, arc and filled shape counts, then the dots (f64 x, y),
//    the lines (two points) and the arcs (a point it starts at, its centre, f64 angle), as Archicad's
//    API_SymbolHatchDef keeps them, then u32 byte length and the filled shapes: each u32 point count,
//    contour count, arc count, u32 0, an unused point 0 (16 bytes), the points (f64 x, y; each contour
//    closed, first point repeated), the contour ends with a leading 0, the arcs (u32 from point, to
//    point, 1-based, f64 angle). 89 bytes follow, the same in every sample (not read).
//  - LineType: f64 definition scale, period, height, u16 kind (1 solid, 2 dashed, 3 symbol), u16
//    (1 fixed size, 2 scaled with the model), 100 bytes, u16 group count, u32 byte length, groups
//    (u32, u16 item kind, u16 count, f64 values): a dashed line's groups are dots (kind 2, each a
//    position) and dashes (kind 3, start and length pairs). Lengths are millimetres for fixed-size
//    line types. Symbol line items aren't read.
//  - RoomCat (zone category): code, stamp file name, stamp name, u16 x3 colour, stamp parameters.
//
// Stories: EDB::Floor is one story of one database (546 in the sample with twelve modules: 42 per
// database) and also lists the GUIDs of the elements on it, which is what makes some big: name at
// OBJECT_DATA+8, then i16 story index (negative below ground), u8 "show on sections", u16, u32.
// EDB::FloorGeometry: f64 level (metres) at OBJECT_DATA+8 and, last, its Floor's GUID.
// EDB::FloorStructure: the database's floors (u32 count and GUIDs) and, last, the database. Each
// structure has one floor more than the stories (the project navigator's StoryNode count): an
// unnamed one with the highest index whose level is the top of the top story; it is dropped and
// gives the top story its height.
//
// GeoLoc::GeoLocation: the sun-study date (u16 year, month, day, hour, 4 bytes), f64 longitude,
// f64 latitude (degrees), u16, f64 altitude (m), u16, i16 time zone (minutes), u16, u16, f64 project
// north (degrees; Archicad's default 90 is +y). Its start moves between versions, so it is found
// by its date. Working units (AM::UnitSettingsObject) and the survey point aren't read.

import { NO_WASM } from "@rodeo.build/format";
import { f64, hex, i32, OBJECT_DATA, u16, u32, utf16At, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { objectsFor, wasm } from "./wasm.ts";

// ---- class GUIDs (as stored) -------------------------------------------------------------------

const FLOOR = "256b04bcd6271a46a6e56fa0e8594a95"; // EDB::Floor
const FLOOR_GEOMETRY = "a2ca396b1e60744c9955f90ee308af98"; // EDB::FloorGeometry
const FLOOR_STRUCTURE = "3b5841f932a38f45b1beaec894267e09"; // EDB::FloorStructure
const ATTRIBUTE_SET = "2db9625b16e93641b00d526ee21191ce"; // ADB::AttributeSet
const ATTRIBUTE_CONTAINER = "0bdb1448a4c52949a9e0b54229a3fd1b"; // ADB::AttributeContainer
const LAYER = "e23fda6f758e3f4eb8c0d0c4777e5d4d"; // VBAttr::Layer
const LAYER_COMB = "078cd82d1a67eb4a94f13b18279b5d63"; // VBAttr::LayerComb
const PEN_TABLE = "1abab22742def348ae17b16c0dccab32"; // VBAttr::PenTable
const MATERIAL = "e02affd5ddebb549a850b5cfe9e0b438"; // VBAttr::Material
const BUILDING_MATERIAL = "9b5e0c2b5e608f4baaaecc166f03bee5"; // VBAttr::BuildingMaterial
const COMP_WALL = "29b6ecc7f33c9c4ca22211082672e04b"; // VBAttr::CompWall
const PROFILE = "3151ab31ae818141a7147e4d3dd1a91d"; // VBAttr::Profile
const FILL = "0f4a4e6b52bc234ab0a211ab07918e26"; // VBAttr::Fill
const LINE_TYPE = "6ee7b99d473f6a4182d9f63a9de807e7"; // VBAttr::LineType
const ROOM_CAT = "313297c1cebd0d418ab87d628b449087"; // VBAttr::RoomCat
const GEO_LOCATION = "9ab53efdf761924b9e49177ebc1e407f"; // GeoLoc::GeoLocation

/** The reference type an attribute set's last reference has when its database is the project's own (a module's differs). */
const MAIN_DATABASE = "6d7ea5fb8bd4e949a2947bf50b5017c8";

/** Class names, for `problems`. */
export const ATTRIBUTE_CLASS_NAMES: ReadonlyMap<string, string> = new Map([
  [FLOOR, "EDB::Floor"],
  [FLOOR_GEOMETRY, "EDB::FloorGeometry"],
  [FLOOR_STRUCTURE, "EDB::FloorStructure"],
  [ATTRIBUTE_SET, "ADB::AttributeSet"],
  [ATTRIBUTE_CONTAINER, "ADB::AttributeContainer"],
  [LAYER, "VBAttr::Layer"],
  [LAYER_COMB, "VBAttr::LayerComb"],
  [PEN_TABLE, "VBAttr::PenTable"],
  [MATERIAL, "VBAttr::Material"],
  [BUILDING_MATERIAL, "VBAttr::BuildingMaterial"],
  [COMP_WALL, "VBAttr::CompWall"],
  [PROFILE, "VBAttr::Profile"],
  [FILL, "VBAttr::Fill"],
  [LINE_TYPE, "VBAttr::LineType"],
  [ROOM_CAT, "VBAttr::RoomCat"],
  [GEO_LOCATION, "GeoLoc::GeoLocation"],
]);

/** The classes this module reads. */
export const ATTRIBUTE_CLASSES: ReadonlySet<string> = new Set(ATTRIBUTE_CLASS_NAMES.keys());

// ---- the decoded data ----------------------------------------------------------------------------

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** What every attribute has: its object GUID, its index (what elements store) and name. */
export interface ArchicadAttribute {
  readonly guid: string;
  readonly index: number;
  readonly name: string;
}

export interface ArchicadStory {
  /** the EDB::Floor object's GUID: what an element stores to say which story it is on */
  readonly guid: string;
  /** Archicad's story number: 0 the ground story, negative below it */
  readonly index: number;
  readonly name: string;
  /** elevation above project zero, metres */
  readonly level: number;
  /** to the next story up (the top story's from the structure's closing floor), metres */
  readonly height: number;
  readonly showOnSections: boolean;
}

export interface ArchicadLayer extends ArchicadAttribute {
  readonly hidden: boolean;
  readonly locked: boolean;
  readonly wireframe: boolean;
  /** elements on layers of the same group intersect */
  readonly intersectionGroup: number;
  /** not a layer of the file: it holds the elements its renovation filter hides (renovation.ts) */
  readonly renovation?: boolean;
}

export interface ArchicadLayerState {
  /** the layer's index */
  readonly layer: number;
  readonly hidden: boolean;
  readonly locked: boolean;
  readonly wireframe: boolean;
  readonly intersectionGroup: number;
}

export interface ArchicadLayerCombination extends ArchicadAttribute {
  readonly layers: readonly ArchicadLayerState[];
}

export interface ArchicadPen {
  /** 1..255: what elements store */
  readonly index: number;
  readonly color: Rgb;
  /** line weight, millimetres on paper */
  readonly weight: number;
  readonly description: string;
}

export interface ArchicadPenTable extends ArchicadAttribute {
  /** 255 pens, in index order */
  readonly pens: readonly ArchicadPen[];
}

export interface ArchicadPens {
  readonly tables: readonly ArchicadPenTable[];
  /** the index of the model view pen set (the one the model is drawn with), when known */
  readonly model: number | null;
  /** the model view pen set's pens (empty when not known) */
  readonly modelPens: readonly ArchicadPen[];
}

export interface ArchicadTexture {
  /** the image's name in the embedded library (no extension) */
  readonly name: string;
  /** width and height of one tile, metres */
  readonly width: number;
  readonly height: number;
  /** degrees */
  readonly rotation: number;
  /** raw texture flags: 1 and 8 together have the picture's alpha cut it out (imageColors.ts ALPHA_CUTS); the others (mirroring, bump…) are not decoded */
  readonly flags: number;
}

export interface ArchicadSurface extends ArchicadAttribute {
  readonly color: Rgb;
  /** percentages 0..100 */
  readonly ambient: number;
  readonly diffuse: number;
  readonly specular: number;
  readonly transparency: number;
  /** 0..10000 */
  readonly shine: number;
  readonly transparencyAttenuation: number;
  readonly specularColor: Rgb;
  readonly emissionColor: Rgb;
  readonly emissionAttenuation: number;
  /** the fill index used to hatch the surface in 3D (vectorial 3D hatching) */
  readonly fill: number;
  readonly texture: ArchicadTexture | null;
}

export interface ArchicadBuildingMaterial extends ArchicadAttribute {
  /** the material's ID field */
  readonly id: string;
  /** intersection priority as stored (not the 0..999 shown in Archicad) */
  readonly priority: number;
  readonly cutFill: number;
  readonly cutFillPen: number;
  /** -1: transparent */
  readonly cutFillBackgroundPen: number;
  /** the surface (VBAttr::Material) index */
  readonly surface: number;
  /** raw: project origin, element origin, fit to skin (0..2; order not verified) */
  readonly fillOrientation: number;
  readonly thermalConductivity: number;
  readonly density: number;
  readonly heatCapacity: number;
  readonly embodiedEnergy: number;
  readonly embodiedCarbon: number;
  /** the four free-text fields in stored order (the first holds classification codes in one sample) */
  readonly texts: readonly string[];
}

export interface ArchicadSkin {
  readonly buildingMaterial: number;
  /** metres */
  readonly thickness: number;
  readonly kind: "core" | "finish" | "other";
  /** negative in some skins; sign meaning not known */
  readonly framePen: number;
}

export interface ArchicadSkinLine {
  readonly lineType: number;
  /** negative in some lines (likely hidden) */
  readonly pen: number;
}

export interface ArchicadComposite extends ArchicadAttribute {
  /** metres, the skins' sum */
  readonly thickness: number;
  readonly forWalls: boolean;
  readonly forSlabs: boolean;
  readonly forRoofs: boolean;
  readonly forShells: boolean;
  /** outside (reference line side) first */
  readonly skins: readonly ArchicadSkin[];
  /** skins.length + 1 lines: line i is the face before skin i, the last the inner face */
  readonly lines: readonly ArchicadSkinLine[];
}

export interface ArchicadArc {
  /** the arc runs from points[from] to points[from + 1] of its contour */
  readonly from: number;
  /** signed central angle, radians (positive: counter-clockwise) */
  readonly angle: number;
}

export interface ArchicadContour {
  /** closed: the last point repeats the first */
  readonly points: readonly Point[];
  readonly arcs: readonly ArchicadArc[];
}

export interface ArchicadProfilePart {
  readonly buildingMaterial: number;
  readonly fill: number;
  readonly fillPen: number;
  readonly fillBackgroundPen: number;
  /** the first is the outline, any others holes */
  readonly contours: readonly ArchicadContour[];
}

export interface ArchicadProfile extends ArchicadAttribute {
  /** metres in the profile's own plane (x across, y up) */
  readonly parts: readonly ArchicadProfilePart[];
}

export interface ArchicadHatchLine {
  /** distance between parallel lines, times the fill's spacing */
  readonly spacing: number;
  /** radians */
  readonly angle: number;
  /** shift of the dash pattern from one line to the next */
  readonly offset: number;
  readonly origin: Point;
  /** dash, gap, dash, gap… (empty: a solid line) */
  readonly dashes: readonly number[];
}

export type ArchicadFillKind = "vectorial" | "symbol" | "solid" | "empty" | "linear-gradient" | "radial-gradient" | "image" | "unknown";

export interface ArchicadFill extends ArchicadAttribute {
  readonly kind: ArchicadFillKind;
  /** sized with the model (metres) rather than on paper */
  readonly scaled: boolean;
  readonly forCut: boolean;
  readonly forDrafting: boolean;
  readonly forCover: boolean;
  /** the 8x8 bitmap pattern, one byte a row */
  readonly pattern: readonly number[];
  readonly spacing: Point;
  /** radians */
  readonly angle: number;
  /** a solid fill's coverage, 0..1 */
  readonly percent: number;
  readonly lines: readonly ArchicadHatchLine[];
  /** an image fill's image name */
  readonly image: string | null;
  /** a symbol fill's motif, null for other kinds */
  readonly symbol?: ArchicadSymbolFill | null;
}

/**
 * A symbol fill's motif (metres, times the fill's spacing), repeated along its two cell axes: its dots,
 * lines, arcs (each from a point round a centre by an angle, radians) and filled shapes (drawn in the
 * fill's pen).
 */
export interface ArchicadSymbolFill {
  readonly x: Point;
  readonly y: Point;
  readonly dots: readonly Point[];
  readonly lines: readonly (readonly [Point, Point])[];
  readonly arcs: readonly { readonly from: Point; readonly centre: Point; readonly angle: number }[];
  /** as drafting polygons keep them: x, y pairs, contour ends, (from, to, angle) arcs on 0-based points */
  readonly shapes: readonly { readonly points: Float64Array; readonly ends: Uint32Array; readonly arcs: Float64Array }[];
}

export interface ArchicadLineSegment {
  /** from the period's start; a dot has length 0 */
  readonly start: number;
  readonly length: number;
}

export interface ArchicadLineType extends ArchicadAttribute {
  readonly kind: "solid" | "dashed" | "symbol";
  /** sized with the model rather than fixed on paper */
  readonly scaled: boolean;
  readonly defineScale: number;
  /** millimetres for fixed-size types */
  readonly period: number;
  readonly height: number;
  /** a dashed line's dashes and dots within one period, in order */
  readonly segments: readonly ArchicadLineSegment[];
  /** a symbol line type's symbol and its line runs (null for solid and dashed types) */
  readonly symbol: ArchicadSymbol | null;
}

/** One item of a symbol line type, placed in its period: the symbol is drawn at each period's start. */
export type ArchicadSymbolItem =
  /** a run of the line: start and length within the period (a zero length is a dot) */
  | { readonly kind: "run"; readonly start: number; readonly length: number }
  /** a straight piece of the symbol: its two ends, in the symbol's own frame */
  | { readonly kind: "segment"; readonly from: { readonly x: number; readonly y: number }; readonly to: { readonly x: number; readonly y: number } }
  /** a circle of the symbol: its centre and radius */
  | { readonly kind: "circle"; readonly centre: { readonly x: number; readonly y: number }; readonly radius: number }
  /** an arc of the symbol: its centre, radius, and start and end angles in radians */
  | { readonly kind: "arc"; readonly centre: { readonly x: number; readonly y: number }; readonly radius: number; readonly from: number; readonly to: number };

export interface ArchicadSymbol {
  /** the items in the order the file keeps them */
  readonly items: readonly ArchicadSymbolItem[];
  /** groups of an item kind not decoded (kinds 1, 2, 4, 6, 8 and above; see the ledger) */
  readonly unread: number;
}

export interface ArchicadZoneCategory extends ArchicadAttribute {
  readonly code: string;
  readonly color: Rgb;
  /** the zone stamp library part's name */
  readonly stamp: string;
}

export interface ArchicadGeoLocation {
  /** degrees, east positive */
  readonly longitude: number;
  /** degrees, north positive */
  readonly latitude: number;
  /** metres */
  readonly altitude: number;
  /** degrees, counter-clockwise from +x; Archicad's default 90 means north is +y */
  readonly north: number;
}

/** The stories and attributes of one database (the project's own or a hotlinked module source's). */
export interface ArchicadDatabaseAttributes {
  /** the database's GUID */
  readonly database: string;
  /** in index order */
  readonly stories: readonly ArchicadStory[];
  readonly layers: readonly ArchicadLayer[];
  readonly layerCombinations: readonly ArchicadLayerCombination[];
  readonly pens: ArchicadPens;
  readonly surfaces: readonly ArchicadSurface[];
  readonly buildingMaterials: readonly ArchicadBuildingMaterial[];
  readonly composites: readonly ArchicadComposite[];
  readonly profiles: readonly ArchicadProfile[];
  readonly fills: readonly ArchicadFill[];
  readonly lineTypes: readonly ArchicadLineType[];
  readonly zoneCategories: readonly ArchicadZoneCategory[];
}

export interface ArchicadAttributes extends ArchicadDatabaseAttributes {
  /** the hotlinked module sources kept in the file, each with its own stories and attributes */
  readonly modules: readonly ArchicadDatabaseAttributes[];
  readonly geoLocation: ArchicadGeoLocation | null;
  /** objects that didn't decode, by class name */
  readonly problems: Record<string, number>;
}

// ---- reading helpers -----------------------------------------------------------------------------

/** Reads a payload in order; every read is checked. */
class Reader {
  constructor(
    readonly d: Uint8Array,
    public p: number,
  ) {}

  private at(n: number): number {
    if (this.p + n > this.d.length || this.p < 0) throw new Error(`ends early at ${this.p}`);
    const at = this.p;
    this.p += n;
    return at;
  }
  skip(n: number): void {
    this.at(n);
  }
  u8(): number {
    return this.d[this.at(1)];
  }
  u16(): number {
    return u16(this.d, this.at(2));
  }
  i16(): number {
    const v = u16(this.d, this.at(2));
    return v >= 0x8000 ? v - 0x10000 : v;
  }
  u32(): number {
    return u32(this.d, this.at(4));
  }
  i32(): number {
    return i32(this.d, this.at(4));
  }
  f64(): number {
    return f64(this.d, this.at(8));
  }
  guid(): string {
    return hex(this.d, this.at(16), 16);
  }
  text(): string {
    const s = utf16At(this.d, this.p);
    if (!s) throw new Error(`no string at ${this.p}`);
    this.p = s.end;
    return s.text;
  }
  /** an attribute reference: 01 00 and the index */
  ref(): number {
    if (this.u16() !== 1) throw new Error(`no attribute reference at ${this.p - 2}`);
    return this.i32();
  }
  /** a colour as three u16 channels */
  rgb(): Rgb {
    const c = (): number => Math.round(this.u16() / 257);
    return { r: c(), g: c(), b: c() };
  }
  expect16(v: number): void {
    const got = this.u16();
    if (got !== v) throw new Error(`expected ${v} at ${this.p - 2}, found ${got}`);
  }
}

/** The common attribute block, and where the class's own data starts. */
interface Head {
  readonly name: string;
  readonly index: number;
  readonly flags: number;
  /** where the class's own data starts (Archicad 25 and later); -1 when this reader has no place for it in Archicad 21 */
  readonly own: number;
  /** the object is an Archicad 21 one (its block has no length; see head21) */
  readonly archicad21: boolean;
  /** the object is an Archicad 22 one (no block length; see head22) */
  readonly archicad22: boolean;
  /** Archicad 21 only: where the object's first section ends (its own data is the last bytes before it) */
  readonly sectionEnd: number;
}

function head(d: Uint8Array, bareIndex16 = false): Head {
  const r = new Reader(d, OBJECT_DATA);
  const version = r.u16();
  if (version >> 8 === 1) r.skip(4);
  if (u16(d, r.p) === 0x0004 && u16(d, r.p + 2) === 0x0081) return head22(r, bareIndex16);
  if (u16(d, r.p) !== 0x0205) return head21(d, r);
  r.expect16(0x0205);
  const length = r.u32();
  const own = r.p + length;
  r.skip(6);
  const name = r.text();
  const index = r.ref();
  const flags = r.u16();
  if (own > d.length) throw new Error("attribute block runs past the object");
  return { name, index, flags, own, archicad21: false, archicad22: false, sectionEnd: 0 };
}

/**
 * Archicad 22's block: a 04 00 tag where 25 has 05 02 and the u32 length, then the 81 00 marker (25 writes 82 00), a u32 3,
 * the name, the index and the flags, as in 25. With no length, the block's end (where the own data starts) is not stored:
 * the kind's reader finds it (ownAt22 for the reference list, or its first fixed bytes).
 */
function head22(r: Reader, bareIndex16: boolean): Head {
  r.skip(4);
  r.skip(4);
  const name = r.text();
  // a layer's index is a bare i32 then 01 00 and the flags; a composite's is a bare u16 then the flags (no 01 00 before them)
  let index: number;
  let flags: number;
  if (bareIndex16) {
    index = r.u16();
    flags = r.u16();
  } else {
    index = r.i32();
    r.expect16(1);
    flags = r.u16();
  }
  return { name, index, flags, own: r.p, archicad21: false, archicad22: true, sectionEnd: 0 };
}

/**
 * The own data of an Archicad 22 object whose own data ends with a reference list (01 00, 11 or 12, a reference type and
 * the GUID): the i32 before the list's u32 byte length, which is the list's first field (the layer's intersection group).
 * Returns the offset of that i32, or -1.
 */
function ownAt22(d: Uint8Array, from: number): number {
  for (let p = from; p + 11 <= d.length; p++) {
    const n = u32(d, p + 4);
    if (d[p + 8] === 1 && d[p + 9] === 0 && (d[p + 10] === 0x11 || d[p + 10] === 0x12) && n >= 19 && p + 8 + n <= d.length) return p;
  }
  return -1;
}

/**
 * The common attribute block of an Archicad 21 object (a public Archicad 21 archive from a Graphisoft course, 2026-12-07): no 05 02 and no u32 length
 * and no 82 00 before the name. A u16 04 00 (the block's own tag, 4 where 25 has 05 02) stands where the length is,
 * after a u32 size word when the version has a high byte (Material, Profile, RoomCat, Container: 03 01, 0x0204 …);
 * then 03 00 00, the name (01 00, u32 count, UTF-16) and, with no reference marker, the attribute index as a u16 and
 * the flags as a u16 (1 hidden, 2 locked, 0x10 wireframe: "- Hidden" is index 56, flags 1). The own data is not
 * placed for the other kinds: only the section's end is returned, and layer() reads its own four bytes there.
 */
function head21(d: Uint8Array, r: Reader): Head {
  if (u16(d, r.p) !== 4) r.skip(4);
  r.expect16(4);
  r.skip(3);
  const name = r.text();
  const index = r.u16();
  const flags = r.u16();
  const sectionEnd = OBJECT_DATA + u32(d, 35);
  if (sectionEnd > d.length) throw new Error("attribute block runs past the object");
  return { name, index, flags, own: -1, archicad21: true, archicad22: false, sectionEnd };
}

/** The GUID before an object's final byte: the last thing it refers to. */
const lastGuid = (d: Uint8Array): string => hex(d, d.length - 17, 16);

// ---- attribute kinds -----------------------------------------------------------------------------

function layer(o: ArchicadObject): ArchicadLayer {
  const h = head(o.data);
  // Archicad 21 keeps the intersection group as the last four bytes of the first section; 22 before its reference list
  const r = new Reader(o.data, h.archicad21 ? h.sectionEnd - 4 : h.archicad22 ? ownAt22(o.data, h.own) : h.own);
  return { guid: o.guid, index: h.index, name: h.name, hidden: (h.flags & 1) !== 0, locked: (h.flags & 2) !== 0, wireframe: (h.flags & 0x10) !== 0, intersectionGroup: r.i32() };
}

function layerCombination(o: ArchicadObject): ArchicadLayerCombination {
  const h = head(o.data);
  if (h.archicad22) return layerCombination22(o, h);
  const r = new Reader(o.data, h.own);
  r.expect16(1);
  const n = r.u32();
  if (n > 100000) throw new Error("too many layers");
  const layers: ArchicadLayerState[] = [];
  for (let i = 0; i < n; i++) {
    const layer = r.ref();
    const hidden = r.u8() !== 0;
    const locked = r.u8() !== 0;
    const wireframe = r.u8() !== 0;
    layers.push({ layer, hidden, locked, wireframe, intersectionGroup: r.i32() });
  }
  return { guid: o.guid, index: h.index, name: h.name, layers };
}

/**
 * Archicad 22's layer combination: its layers are 8-byte entries (u16 layer index, u16 flags as in a layer's (1 hidden,
 * 2 locked), i32 intersection group), not 25's 13-byte ones with a reference marker, and the list has no count stored
 * before it. The list is the first run of entries that all read as layers (flags 0..7, group 0 or 1) from the header on.
 * Checked on test_22 against test_26's combinations of the same GUIDs.
 */
function layerCombination22(o: ArchicadObject, h: Head): ArchicadLayerCombination {
  const d = o.data;
  const valid = (p: number): boolean => p + 8 <= d.length && u16(d, p + 2) <= 0x1f && i32(d, p + 4) >= 0 && i32(d, p + 4) <= 1000;
  // the list is the longest run of valid entries (a run that starts inside the header is shorter by the header's entries)
  let start = -1;
  let longest = 0;
  for (let p = h.own; p + 8 <= d.length; p++) {
    let k = 0;
    while (valid(p + 8 * k)) k++;
    if (k > longest) {
      longest = k;
      start = p;
    }
  }
  if (longest < 3) throw new Error("no layer list");
  const layers: ArchicadLayerState[] = [];
  for (let p = start; valid(p); p += 8) {
    const flags = u16(d, p + 2);
    layers.push({ layer: u16(d, p), hidden: (flags & 1) !== 0, locked: (flags & 2) !== 0, wireframe: (flags & 0x10) !== 0, intersectionGroup: i32(d, p + 4) });
  }
  return { guid: o.guid, index: h.index, name: h.name, layers };
}

function penTable(o: ArchicadObject): ArchicadPenTable {
  const h = head(o.data);
  // Archicad 22: the own data is the first 01 00 and u32 255 after the block's name (the pens' table count, as in 25)
  let own = h.own;
  if (h.archicad22) {
    own = -1;
    for (let p = h.own; p + 6 <= o.data.length && own < 0; p++) if (u16(o.data, p) === 1 && u32(o.data, p + 2) === 255) own = p;
    if (own < 0) throw new Error("no pen table");
  }
  const r = new Reader(o.data, own);
  r.expect16(1);
  const n = r.u32();
  if (n > 1024) throw new Error("too many pens");
  const pens: ArchicadPen[] = [];
  for (let i = 0; i < n; i++) {
    r.skip(6);
    r.text();
    const index = r.u32();
    r.skip(12);
    const weight = r.f64();
    const color = r.rgb();
    r.skip(4);
    pens.push({ index, color, weight, description: r.text() });
  }
  return { guid: o.guid, index: h.index, name: h.name, pens };
}

function surface(o: ArchicadObject): ArchicadSurface {
  const h = head(o.data);
  // Archicad 22's surfaces are not read yet: between the name and the colour the 22 block holds about 1.2 KB (the rendering
  // parameters' texts and more) whose end is not marked, so a surface there is a problem, not a guess
  if (h.archicad22) throw new Error("Archicad 22 surface layout not read");
  return surfaceAt(o, h, h.own, (r) => r.ref());
}

function surfaceAt(o: ArchicadObject, h: Head, own: number, fillRef: (r: Reader) => number): ArchicadSurface {
  const r = new Reader(o.data, own);
  r.skip(2);
  const color = r.rgb();
  const ambient = r.u16();
  const diffuse = r.u16();
  const specular = r.u16();
  const transparency = r.u16();
  const shine = r.u16();
  const transparencyAttenuation = r.u16();
  const specularColor = r.rgb();
  const emissionColor = r.rgb();
  const emissionAttenuation = r.u16();
  const fill = fillRef(r);
  const name = r.text();
  const flags = r.u32();
  const width = r.f64();
  const height = r.f64();
  const rotation = r.f64();
  const texture = name ? { name, width, height, rotation, flags } : null;
  return { guid: o.guid, index: h.index, name: h.name, color, ambient, diffuse, specular, transparency, shine, transparencyAttenuation, specularColor, emissionColor, emissionAttenuation, fill, texture };
}

function buildingMaterial(o: ArchicadObject): ArchicadBuildingMaterial {
  const h = head(o.data);
  const r = new Reader(o.data, h.own);
  const id = r.text();
  const priority = r.u32();
  const cutFill = r.ref();
  const cutFillPen = r.i16();
  const cutFillBackgroundPen = r.i16();
  const surface = r.ref();
  const fillOrientation = r.u32();
  const thermalConductivity = r.f64();
  const density = r.f64();
  const heatCapacity = r.f64();
  r.skip(1);
  const texts = [r.text(), r.text()];
  r.skip(1);
  const embodiedEnergy = r.f64();
  const embodiedCarbon = r.f64();
  texts.push(r.text(), r.text());
  return { guid: o.guid, index: h.index, name: h.name, id, priority, cutFill, cutFillPen, cutFillBackgroundPen, surface, fillOrientation, thermalConductivity, density, heatCapacity, embodiedEnergy, embodiedCarbon, texts };
}

function composite(o: ArchicadObject): ArchicadComposite {
  const h = head(o.data, true);
  // Archicad 22 has no block length: its own data starts 10 bytes before the first skin (04 01, u32 14, see below)
  let own = h.own;
  if (h.archicad22) {
    own = -1;
    for (let p = h.own; p + 6 <= o.data.length && own < 0; p++) if (u16(o.data, p) === 0x0104 && u32(o.data, p + 2) === 14) own = p - 10;
    if (own < 0) throw new Error("no skins");
  }
  const r = new Reader(o.data, own);
  const thickness = r.f64();
  const n = r.u16();
  const slots: ArchicadSkin[] = [];
  if (h.archicad22) {
    // Archicad 22: 48 slots of 20 bytes: 04 01, u32 14, a bare u16 building material, i16 frame pen, u16 kind (as in 23), f64 thickness
    for (let i = 0; i < 48; i++) {
      r.skip(6);
      const buildingMaterial = r.u16();
      const framePen = r.i16();
      const k = r.u16();
      slots.push({ buildingMaterial, framePen, kind: k === 0x02 ? "core" : k === 0x20 ? "finish" : "other", thickness: r.f64() });
    }
  } else if (u16(o.data, r.p) === 0x0005 && u16(o.data, r.p + 2) === 1) {
    // Archicad 22 to 24: 48 slots of 20 bytes, with no length: 05 00, the reference, i16 frame pen, u16 kind (a flag word: 2 core, 0x20 finish, else other), f64 thickness
    for (let i = 0; i < 48; i++) {
      r.skip(2);
      const buildingMaterial = r.ref();
      const framePen = r.i16();
      const k = r.u16();
      slots.push({ buildingMaterial, framePen, kind: k === 0x02 ? "core" : k === 0x20 ? "finish" : "other", thickness: r.f64() });
    }
  }
  while (u16(o.data, r.p) === 0x0105 && u32(o.data, r.p + 2) === 17) {
    r.skip(6);
    const buildingMaterial = r.ref();
    const framePen = r.i16();
    const k = r.u8();
    slots.push({ buildingMaterial, framePen, kind: k === 1 ? "core" : k === 5 ? "finish" : "other", thickness: r.f64() });
  }
  const lines: ArchicadSkinLine[] = [];
  if (h.archicad22) {
    // Archicad 22: n + 1 lines of 6 bytes after the slots: 01 00 (a marker), the line type as a bare u16, i16 pen
    for (let i = 0; i <= n; i++) {
      r.skip(2);
      const lineType = r.u16();
      lines.push({ lineType, pen: r.i16() });
    }
  }
  while (!h.archicad22 && lines.length <= slots.length && r.p + 10 <= o.data.length && u16(o.data, r.p) === 2) {
    r.skip(2);
    const lineType = r.ref();
    const pen = r.i16();
    lines.push({ lineType, pen });
  }
  if (n > slots.length || lines.length < n + 1) throw new Error("fewer skins stored than counted");
  return {
    guid: o.guid,
    index: h.index,
    name: h.name,
    thickness,
    forWalls: (h.flags & 4) !== 0,
    forSlabs: (h.flags & 8) !== 0,
    forRoofs: (h.flags & 0x10) !== 0,
    forShells: (h.flags & 0x20) !== 0,
    skins: slots.slice(0, n),
    lines: lines.slice(0, n + 1),
  };
}

/** A hatch record's polygon at `at`: contours with their arcs; null when it isn't one. */
function polygon(d: Uint8Array, at: number, end: number): ArchicadContour[] | null {
  const r = new Reader(d.subarray(0, end), at);
  const n = r.u32();
  if (n < 2 || at + 4 + 16 * n > end) return null;
  const coords: Point[] = [];
  for (let i = 0; i < n; i++) coords.push({ x: r.f64(), y: r.f64() });
  if (r.u16() !== 1) return null;
  const arcCount = r.u32();
  if (arcCount > n) return null;
  const arcs: { from: number; to: number; angle: number }[] = [];
  for (let i = 0; i < arcCount; i++) arcs.push({ from: r.u32(), to: r.u32(), angle: r.f64() });
  if (r.u16() !== 1) return null;
  const endCount = r.u32();
  if (endCount < 2 || endCount > n) return null;
  const ends: number[] = [];
  for (let i = 0; i < endCount; i++) ends.push(r.u32());
  if (ends[0] !== 0 || ends[endCount - 1] !== n - 1 || ends.some((e, i) => i > 0 && e <= ends[i - 1])) return null;
  if (!coords.every((c) => Number.isFinite(c.x) && Number.isFinite(c.y) && Math.abs(c.x) < 1e6 && Math.abs(c.y) < 1e6)) return null;
  const contours: ArchicadContour[] = [];
  for (let k = 1; k < endCount; k++) {
    const first = ends[k - 1] + 1;
    const last = ends[k];
    const points = coords.slice(first, last + 1);
    const own = arcs.filter((a) => a.from >= first && a.from < last && a.to === a.from + 1).map((a) => ({ from: a.from - first, angle: a.angle }));
    contours.push({ points, arcs: own });
  }
  return contours;
}

function profile(o: ArchicadObject): ArchicadProfile {
  const d = o.data;
  const h = head(d);
  // Archicad 22: its own data's four bytes sit right before the vector image (09 01), found from the block's end on
  let own = h.own;
  if (h.archicad22) {
    own = -1;
    for (let p = h.own + 4; p + 6 <= d.length && own < 0; p++) if (d[p] === 9 && d[p + 1] === 1) own = p - 4;
    if (own < 0) throw new Error("no vector image");
  }
  const r = new Reader(d, own);
  r.skip(4);
  if (r.u8() !== 9 || r.u8() !== 1) throw new Error("no vector image");
  const size = r.u32();
  const end = r.p + size;
  if (end > d.length) throw new Error("vector image runs past the object");
  let parts = h.archicad22 ? profileParts22(d, r.p, end) : profileParts(d, r.p, end);
  if (!parts.length) parts = profilePartsNoLength(d, r.p, end);
  if (!parts.length) throw new Error("no hatches");
  return { guid: o.guid, index: h.index, name: h.name, parts };
}

/** A profile's parts: the hatches (03 01, u32 length, then their 53-byte head and polygon) in a vector image's bytes from `start` to `end`. */
function profileParts(d: Uint8Array, start: number, end: number): ArchicadProfilePart[] {
  const parts: ArchicadProfilePart[] = [];
  for (let p = start; p + 6 + 53 <= end; p++) {
    if (d[p] !== 3 || d[p + 1] !== 1) continue;
    const length = u32(d, p + 2);
    const at = p + 6;
    // the record's second u16 is 2 in every profile met so far, and 14 in seven profiles of Graphisoft Japan's
    // Archicad 29 structural sample (a 300 mm section's polygon reads the same there, its meaning unknown)
    if (length < 53 || at + length > end || u16(d, at) !== 0 || (u16(d, at + 2) !== 2 && u16(d, at + 2) !== 14)) continue;
    const contours = polygon(d, at + 49, at + length);
    if (!contours) continue;
    const bg = u16(d, at + 6);
    parts.push({ fillPen: u16(d, at + 4), fillBackgroundPen: bg >= 0x8000 ? bg - 0x10000 : bg, fill: i32(d, at + 8), buildingMaterial: i32(d, at + 12), contours });
    p = at + length - 1;
  }
  return parts;
}

/**
 * Archicad 22's hatch records: u16 0, u16 2, u16 fill pen, i16 background pen, then the fill and the building material
 * as u16s (25 writes i32s), 4 more bytes and the polygon at +43 (25: +49). Checked on test_22 against test_26.
 */
function profileParts22(d: Uint8Array, start: number, end: number): ArchicadProfilePart[] {
  const parts: ArchicadProfilePart[] = [];
  for (let at = start; at + 47 <= end; at++) {
    if (u16(d, at) !== 0 || u16(d, at + 2) !== 2) continue;
    const contours = polygon(d, at + 43, end);
    if (!contours) continue;
    const bg = u16(d, at + 6);
    parts.push({ fillPen: u16(d, at + 4), fillBackgroundPen: bg >= 0x8000 ? bg - 0x10000 : bg, fill: u16(d, at + 8), buildingMaterial: u16(d, at + 10), contours });
  }
  return parts;
}

/**
 * Archicad 22 to 24's hatch records: the same fields as profileParts() reads (u16 0 and u16 2 at the record's `at`, the
 * pen, background pen, fill, building material, then the polygon at at+49), but the record has no 03 01 and no u32 length
 * before them: it starts with 02 00 and the `at` follows it at +2. The records end where their polygon does, and
 * nothing else is read from them. Checked on test_23 and test_24 (the profiles of the same GUIDs as in test_26).
 */
function profilePartsNoLength(d: Uint8Array, start: number, end: number): ArchicadProfilePart[] {
  const parts: ArchicadProfilePart[] = [];
  for (let at = start; at + 53 <= end; at++) {
    if (u16(d, at) !== 0 || u16(d, at + 2) !== 2) continue;
    const contours = polygon(d, at + 49, end);
    if (!contours) continue;
    const bg = u16(d, at + 6);
    parts.push({ fillPen: u16(d, at + 4), fillBackgroundPen: bg >= 0x8000 ? bg - 0x10000 : bg, fill: i32(d, at + 8), buildingMaterial: i32(d, at + 12), contours });
  }
  return parts;
}

/**
 * The profile a beam's or column's segment keeps its own copy of (VBElem::AssemblySegmentProfile): the
 * parts of the first of its vector images (09 01, u32 size) that has hatches. A segment whose profile
 * the project no longer has as an attribute still draws from it. Empty when there is none.
 */
export function segmentProfileParts(d: Uint8Array): ArchicadProfilePart[] {
  for (let p = 0; p + 6 <= d.length; p++) {
    if (d[p] !== 9 || d[p + 1] !== 1) continue;
    const size = u32(d, p + 2);
    if (size < 59 || p + 6 + size > d.length) continue;
    const parts = profileParts(d, p + 6, p + 6 + size);
    if (parts.length) return parts;
  }
  return [];
}

/**
 * The hatches of an Archicad 22 beam's or column's segment (its own class, 1e1c4c30 or f124e67e, found only in 22):
 * profileParts22 over each vector image (09 01, u32 size) that has any, the first that does.
 */
export function segmentProfileParts22(d: Uint8Array): ArchicadProfilePart[] {
  for (let p = 0; p + 6 <= d.length; p++) {
    if (d[p] !== 9 || d[p + 1] !== 1) continue;
    const size = u32(d, p + 2);
    if (size < 59 || p + 6 + size > d.length) continue;
    const parts = profileParts22(d, p + 6, p + 6 + size);
    if (parts.length) return parts;
  }
  return [];
}

const FILL_KINDS: Record<number, ArchicadFillKind> = { 0: "vectorial", 1: "symbol", 2: "solid", 4: "linear-gradient", 5: "radial-gradient", 6: "image" };

function fill(o: ArchicadObject): ArchicadFill {
  const d = o.data;
  const h = head(d);
  const r = new Reader(d, h.own);
  const pattern: number[] = [];
  for (let i = 0; i < 8; i++) pattern.push(r.u8());
  const spacing = { x: r.f64(), y: r.f64() };
  const angle = r.f64();
  const cell = { x: { x: r.f64(), y: r.f64() }, y: { x: r.f64(), y: r.f64() } };
  const code = r.u16();
  r.skip(6);
  let kind = FILL_KINDS[code] ?? "unknown";
  let symbol: ArchicadSymbolFill | null = null;
  let percent = kind === "solid" ? 1 : 0;
  let image: string | null = null;
  const lines: ArchicadHatchLine[] = [];
  if (kind === "vectorial") {
    r.expect16(1);
    const n = r.u32();
    if (n > 10000) throw new Error("too many hatch lines");
    if (n) {
      const length = r.u32();
      const end = r.p + length;
      for (let i = 0; i < n; i++) {
        const spacing = r.f64();
        const angle = r.f64();
        const offset = r.f64();
        const origin = { x: r.f64(), y: r.f64() };
        const parts = r.u32();
        r.skip(4);
        if (parts > 1000) throw new Error("too many dashes");
        const dashes: number[] = [];
        for (let k = 0; k < parts; k++) dashes.push(r.f64());
        lines.push({ spacing, angle, offset, origin, dashes });
      }
      if (r.p !== end) throw new Error("hatch lines don't fill their length");
    } else kind = "empty";
  } else if (kind === "symbol") {
    r.skip(2);
    const dotCount = r.u32();
    const lineCount = r.u32();
    const arcCount = r.u32();
    const shapeCount = r.u32();
    if (dotCount + lineCount + arcCount > 100000) throw new Error("too many symbol fill items");
    const pt = (): Point => ({ x: r.f64(), y: r.f64() });
    const dots = Array.from({ length: dotCount }, pt);
    const segments = Array.from({ length: lineCount }, (): [Point, Point] => [pt(), pt()]);
    const arcs = Array.from({ length: arcCount }, () => ({ from: pt(), centre: pt(), angle: r.f64() }));
    const shapes: ArchicadSymbolFill["shapes"][number][] = [];
    if (shapeCount) {
      const length = r.u32();
      const end = r.p + length;
      for (let i = 0; i < shapeCount; i++) {
        const pointCount = r.u32();
        const contourCount = r.u32();
        const arcCount = r.u32();
        r.skip(20);
        const points = new Float64Array(2 * pointCount);
        for (let k = 0; k < points.length; k++) points[k] = r.f64();
        r.skip(4);
        const ends = new Uint32Array(contourCount);
        for (let k = 0; k < contourCount; k++) ends[k] = r.u32();
        const curves = new Float64Array(3 * arcCount);
        for (let k = 0; k < arcCount; k++) {
          curves[3 * k] = r.u32() - 1;
          curves[3 * k + 1] = r.u32() - 1;
          curves[3 * k + 2] = r.f64();
        }
        if (ends.at(-1) !== pointCount) throw new Error("symbol fill shape contours don't end at its last point");
        shapes.push({ points, ends, arcs: curves });
      }
      if (r.p !== end) throw new Error("symbol fill shapes don't fill their length");
    }
    symbol = { x: cell.x, y: cell.y, dots, lines: segments, arcs, shapes };
  } else if (kind === "solid") {
    percent = r.f64();
    if (percent === 0) kind = "empty";
  } else if (kind === "image") {
    const s = utf16At(d, r.p) ?? utf16At(d, r.p + 2);
    image = s ? s.text : null;
  }
  return {
    guid: o.guid,
    index: h.index,
    name: h.name,
    kind,
    scaled: (h.flags & 1) !== 0,
    forCut: (h.flags & 2) !== 0,
    forDrafting: (h.flags & 4) !== 0,
    forCover: (h.flags & 8) !== 0,
    pattern,
    spacing,
    angle,
    percent,
    lines,
    image,
    symbol,
  };
}

function lineType(o: ArchicadObject): ArchicadLineType {
  const d = o.data;
  const h = head(d);
  // Archicad 22: the own data starts at the definition scale, the first f64 whose kind (u16 at +24, 1 to 3) and scaled
  // flag (u16 at +26, 1 or 2) follow the period and height (checked on test_22 against test_26)
  let own = h.own;
  if (h.archicad22) {
    own = -1;
    for (let p = h.own; p + 28 <= d.length && own < 0; p++) {
      const k = u16(d, p + 24);
      const s = u16(d, p + 26);
      if (f64(d, p) > 0 && f64(d, p) < 1e6 && f64(d, p + 8) >= 0 && f64(d, p + 16) >= 0 && k >= 1 && k <= 3 && (s === 1 || s === 2)) own = p;
    }
    if (own < 0) throw new Error("no line type");
  }
  const r = new Reader(d, own);
  const defineScale = r.f64();
  const period = r.f64();
  const height = r.f64();
  const code = r.u16();
  const scaled = r.u16() === 2;
  if (code < 1 || code > 3) throw new Error(`line type kind ${code}`);
  const kind = code === 1 ? "solid" : code === 2 ? "dashed" : "symbol";
  r.skip(100);
  const groups = r.u16();
  const length = r.u32();
  const end = r.p + length;
  if (end > d.length) throw new Error("line items run past the object");
  const segments: ArchicadLineSegment[] = [];
  let symbol: ArchicadSymbol | null = null;
  if (kind === "dashed") {
    for (let g = 0; g < groups; g++) {
      r.skip(4);
      const item = r.u16();
      const n = r.u16();
      const values: number[] = [];
      for (let i = 0; i < n; i++) values.push(r.f64());
      if (item === 2) for (const v of values) segments.push({ start: v, length: 0 });
      else if (item === 3) for (let i = 0; i + 1 < n; i += 2) segments.push({ start: values[i], length: values[i + 1] });
      else throw new Error(`dashed line item kind ${item}`);
    }
    if (r.p !== end) throw new Error("dash items don't fill their length");
    segments.sort((a, b) => a.start - b.start);
  }
  if (kind === "symbol") {
    // the symbol's items are newer reading than the line type itself: one that doesn't walk keeps the line type, with no symbol
    try {
      symbol = symbolItems(r, groups, end);
    } catch {
      symbol = null;
    }
  }
  return { guid: o.guid, index: h.index, name: h.name, kind, scaled, defineScale, period, height, segments, symbol };
}

/**
 * A symbol line type's groups: each is a u32 (its own id), a u16 item kind, a u16 count and that many f64
 * values. Kind 3 holds the line's runs (start and length pairs), 9 straight pieces (two ends, four values),
 * 11 circles (centre and radius, three values each) and 12 arcs (centre, radius, start and end angles, five). Checked on
 * Graphisoft's sample "gino16_ac25" (28 symbol line types): the groups of the read kinds are walked to
 * their ends, and what follows them up to the declared length is 0xff padding or a further table (UTF-16
 * text in one line type, which isn't read). Other kinds are counted, not read.
 */
function symbolItems(r: Reader, groups: number, end: number): ArchicadSymbol {
  const items: ArchicadSymbolItem[] = [];
  let unread = 0;
  for (let g = 0; g < groups; g++) {
    r.skip(4);
    const kind = r.u16();
    const n = r.u16();
    const v: number[] = [];
    for (let i = 0; i < n; i++) v.push(r.f64());
    if (kind === 3 && n % 2 === 0) {
      for (let i = 0; i < n; i += 2) items.push({ kind: "run", start: v[i], length: v[i + 1] });
    } else if (kind === 9 && n % 4 === 0) {
      for (let i = 0; i < n; i += 4) items.push({ kind: "segment", from: { x: v[i], y: v[i + 1] }, to: { x: v[i + 2], y: v[i + 3] } });
    } else if (kind === 7 && n % 3 === 0) {
      // a piece along the line: its start and its length (Drainmatte's three meet its kind 9 pieces' ends)
      for (let i = 0; i < n; i += 3) items.push({ kind: "segment", from: { x: v[i], y: v[i + 1] }, to: { x: v[i] + v[i + 2], y: v[i + 1] } });
    } else if (kind === 11 && n % 3 === 0) {
      for (let i = 0; i < n; i += 3) items.push({ kind: "circle", centre: { x: v[i], y: v[i + 1] }, radius: v[i + 2] });
    } else if (kind === 12 && n % 5 === 0) {
      for (let i = 0; i < n; i += 5) items.push({ kind: "arc", centre: { x: v[i], y: v[i + 1] }, radius: v[i + 2], from: v[i + 3], to: v[i + 4] });
    } else unread++;
  }
  // what follows the groups up to the length is 0xff padding or another table (a symbol's name, say), not read
  if (r.p > end) throw new Error("symbol line items run past their length");
  return { items, unread };
}

function zoneCategory(o: ArchicadObject): ArchicadZoneCategory {
  const h = head(o.data);
  // Archicad 22 has no block length: its own data starts at the code text, the first of two texts in a row (checked on test_22)
  let own = h.own;
  if (h.archicad22) {
    own = -1;
    for (let p = h.own; p < o.data.length && own < 0; p++) {
      const a = utf16At(o.data, p);
      if (a && a.text.length > 0 && a.text.length <= 8 && utf16At(o.data, a.end)?.text) own = p;
    }
    if (own < 0) throw new Error("no zone code");
  }
  const r = new Reader(o.data, own);
  const code = r.text();
  const second = r.text();
  // Archicad 25 and later keep the stamp's file name (".gsm") before its name; Archicad 22 to 24 keep only the name
  const stamp = u16(o.data, r.p) === 1 ? r.text() : second;
  return { guid: o.guid, index: h.index, name: h.name, code, stamp, color: r.rgb() };
}

// ---- containers, sets, stories, geolocation -------------------------------------------------------

interface Container {
  /** the 4-letter kind, as Archicad spells it ("LAY2") */
  readonly tag: string;
  readonly set: string;
  readonly current: string | null;
  readonly members: readonly string[];
}

function container(d: Uint8Array): Container {
  // Archicad 25 to 29 write an 82 00 or 83 00 marker after the block's tag; Archicad 21 writes a u32 size there
  // Archicad 22 writes 81 00 there, with the same layout as 25 (checked on test_22's containers against test_26)
  const marker = u16(d, OBJECT_DATA + 2);
  if ((marker !== 0x81 && marker !== 0x82 && marker !== 0x83) || !utf16At(d, OBJECT_DATA + 2 + 6 + 8)) return container21(d);
  const r = new Reader(d, OBJECT_DATA + 2 + 6 + 8);
  r.text();
  let tag = "";
  for (let i = 3; i >= 0; i--) tag += String.fromCharCode(d[r.p + i]);
  r.skip(4 + 8);
  r.expect16(6);
  const current = r.guid();
  r.skip(4);
  r.expect16(1);
  const members: string[] = [];
  const kind = r.u8();
  if (kind === 1) {
    r.skip(16);
    const n = r.u32();
    if (n > 1000000) throw new Error("too many members");
    for (let i = 0; i < n; i++) members.push(r.guid());
  } else if (kind === 0x11) {
    r.skip(16);
    members.push(r.guid());
  } else if (kind !== 0x12) throw new Error(`member list kind ${kind}`);
  return { tag, set: lastGuid(d), current: /^0+$/.test(current) ? null : current, members };
}

/**
 * An Archicad 21 attribute container. Its name, the 4-letter tag (reversed, as in the 25 layout), the 12 bytes and
 * the 06 00 that follow it, and the current attribute's GUID sit where they do in 25, found by the name's place. Its
 * member GUIDs are not in a list it can be read from in 21, so every GUID the record holds after the current one
 * is a candidate; a candidate counts only when it is the GUID of an object of the tag's kind (pick() keeps those).
 */
function container21(d: Uint8Array): Container {
  let name: { end: number } | null = null;
  for (let p = OBJECT_DATA; p < Math.min(d.length - 40, 200) && !name; p++) {
    const s = utf16At(d, p);
    if (s && s.text.length > 0 && /^[\x20-\x7e]+$/.test(s.text)) name = { end: s.end };
  }
  if (!name) throw new Error("no container name");
  let tag = "";
  for (let i = 3; i >= 0; i--) tag += String.fromCharCode(d[name.end + i]);
  if (!/^[A-Z0-9]{4}$/.test(tag)) throw new Error(`no container tag at ${name.end}`);
  // after the tag come eight zero bytes (25 has twelve), then 06 00 and the current GUID
  const at = name.end + 4 + 8;
  if (u16(d, at) !== 6 || at + 2 + 16 > d.length) throw new Error("no container current");
  const current = hex(d, at + 2, 16);
  const members = new Set<string>();
  for (let p = at + 2 + 16; p + 16 <= d.length - 17; p++) members.add(hex(d, p, 16));
  return { tag, set: lastGuid(d), current: /^0+$/.test(current) ? null : current, members: [...members] };
}

interface AttributeSet {
  readonly guid: string;
  readonly database: string;
  readonly main: boolean;
}

function attributeSet(o: ArchicadObject): AttributeSet {
  const d = o.data;
  if (d.length < OBJECT_DATA + 40 || d[d.length - 34] !== 0x12) throw new Error("no database reference");
  return { guid: o.guid, database: lastGuid(d), main: hex(d, d.length - 33, 16) === MAIN_DATABASE };
}

interface Floor {
  readonly name: string;
  readonly index: number;
  readonly showOnSections: boolean;
}

/**
 * Where a story's own data starts: after the version and the attribute block's first word. Archicad 25 and later
 * write 82 00 and a u32 3 there (the data at OBJECT_DATA+8); Archicad 21 writes only 03 00 00 (OBJECT_DATA+5), so
 * the same fields sit three bytes earlier (the floors of a public Archicad 21 archive from a Graphisoft course, and the level of their geometry).
 */
function floorDataAt(d: Uint8Array): number {
  return u16(d, OBJECT_DATA + 2) === 3 ? OBJECT_DATA + 5 : OBJECT_DATA + 8;
}

function floor(d: Uint8Array): Floor {
  // Archicad 25 and later put an 82 00 and a u32 3 before the name (the name at OBJECT_DATA+8); Archicad 21
  // has only a 03 00 00 there, so its name starts at OBJECT_DATA+5 (the four floors of that archive).
  const r = new Reader(d, floorDataAt(d));
  const name = r.text();
  const index = r.i16();
  return { name, index, showOnSections: r.u8() !== 0 };
}

/** The floors a structure lists: a u32 count followed by that many known floor GUIDs. */
function structureFloors(d: Uint8Array, floors: ReadonlySet<string>): string[] {
  for (let p = OBJECT_DATA; p + 20 <= d.length; p++) {
    const n = u32(d, p);
    if (n < 1 || n > 10000 || p + 4 + 16 * n > d.length) continue;
    const list: string[] = [];
    for (let i = 0; i < n; i++) {
      const g = hex(d, p + 4 + 16 * i, 16);
      if (!floors.has(g)) break;
      list.push(g);
    }
    if (list.length === n) return list;
  }
  throw new Error("no floor list");
}

function geoLocation(d: Uint8Array): ArchicadGeoLocation {
  for (let p = OBJECT_DATA; p + 54 <= d.length && p < OBJECT_DATA + 400; p++) {
    const year = u16(d, p);
    const month = u16(d, p + 2);
    const day = u16(d, p + 4);
    const hour = u16(d, p + 6);
    if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23) continue;
    const longitude = f64(d, p + 12);
    const latitude = f64(d, p + 20);
    if (!(Math.abs(longitude) <= 180 && Math.abs(latitude) <= 90)) continue;
    const altitude = f64(d, p + 30);
    const north = f64(d, p + 46);
    if (!Number.isFinite(altitude) || !Number.isFinite(north) || Math.abs(north) > 1000) continue;
    return { longitude, latitude, altitude, north };
  }
  throw new Error("no geolocation");
}

// ---- the whole -----------------------------------------------------------------------------------

type Decoded = { readonly guid: string; readonly index: number };

const KINDS = {
  layers: { cls: LAYER, tag: "LAY2", decode: layer },
  layerCombinations: { cls: LAYER_COMB, tag: "LCO2", decode: layerCombination },
  pens: { cls: PEN_TABLE, tag: "PTBL", decode: penTable },
  surfaces: { cls: MATERIAL, tag: "MAT2", decode: surface },
  buildingMaterials: { cls: BUILDING_MATERIAL, tag: "BMAT", decode: buildingMaterial },
  composites: { cls: COMP_WALL, tag: "CWA2", decode: composite },
  profiles: { cls: PROFILE, tag: "PROF", decode: profile },
  fills: { cls: FILL, tag: "FIL3", decode: fill },
  lineTypes: { cls: LINE_TYPE, tag: "LIN2", decode: lineType },
  zoneCategories: { cls: ROOM_CAT, tag: "RMC2", decode: zoneCategory },
} as const;

type KindName = keyof typeof KINDS;

/**
 * The project's stories and attributes (and those of each hotlinked module source kept in the
 * file), with the objects that didn't decode counted by class. Never throws on a bad object.
 */
export function readAttributes(objects: ObjectsByClass): ArchicadAttributes {
  // from the module only where its read wins (ATTRIBUTE_CONTAINER_BYTES_IN_MODULE): attributes.rs gives the same value to the bit
  if (attributeContainerBytes(objects) >= ATTRIBUTE_CONTAINER_BYTES_IN_MODULE) {
    const out = wasm.call(0, objectsFor(objects, ATTRIBUTE_CLASSES));
    if (out !== NO_WASM) return out as ArchicadAttributes;
  }
  return readAttributesTs(objects);
}

/**
 * From this many bytes of attribute containers, the module reads the whole attribute set (operation 0) rather than
 * TypeScript. The TypeScript reads a container21's GUID at every byte (container() below), so its cost grows with the
 * containers' bytes: Pavilion's 63.5 KB of containers take 9.7 ms of its 10.5 ms read in TypeScript, and the module's
 * whole read takes 3.7 ms there. The five other public projects have 12.7 to 16.5 KB of containers, and there the
 * module is the slower (9.7 to 15.6 ms against 2.9 to 3.5 ms in TypeScript: its layer combinations, pens and fills are
 * tens of thousands of values to build and read back), so they read in TypeScript as before the module read them.
 */
const ATTRIBUTE_CONTAINER_BYTES_IN_MODULE = 32 * 1024;

/** The bytes of the attribute containers in the objects given. */
function attributeContainerBytes(objects: ObjectsByClass): number {
  let bytes = 0;
  for (const o of objects.get(ATTRIBUTE_CONTAINER) ?? []) bytes += o.data.length;
  return bytes;
}

/** readAttributes in TypeScript (the module's fallback, and the reference its check compares with). */
export function readAttributesTs(objects: ObjectsByClass): ArchicadAttributes {
  const problems: Record<string, number> = {};
  const problem = (cls: string): void => {
    const name = ATTRIBUTE_CLASS_NAMES.get(cls) ?? cls;
    problems[name] = (problems[name] ?? 0) + 1;
  };
  const each = <T>(cls: string, f: (o: ArchicadObject) => T): Map<string, T> => {
    const out = new Map<string, T>();
    for (const o of objects.get(cls) ?? []) {
      try {
        out.set(o.guid, f(o));
      } catch {
        problem(cls);
      }
    }
    return out;
  };

  const decoded = new Map<KindName, Map<string, Decoded>>();
  for (const [name, kind] of Object.entries(KINDS) as [KindName, (typeof KINDS)[KindName]][]) decoded.set(name, each<Decoded>(kind.cls, kind.decode));

  const sets = each(ATTRIBUTE_SET, attributeSet);
  const containers = each(ATTRIBUTE_CONTAINER, (o) => container(o.data));
  const floors = each(FLOOR, (o) => floor(o.data));
  const levels = new Map<string, number>();
  for (const o of objects.get(FLOOR_GEOMETRY) ?? []) {
    const level = o.data.length >= OBJECT_DATA + 16 + 17 ? f64(o.data, floorDataAt(o.data)) : NaN;
    if (Number.isFinite(level) && Math.abs(level) < 1e5) levels.set(lastGuid(o.data), level);
    else problem(FLOOR_GEOMETRY);
  }
  const floorGuids = new Set(floors.keys());
  const structures = each(FLOOR_STRUCTURE, (o) => ({ database: lastGuid(o.data), floors: structureFloors(o.data, floorGuids) }));

  const storiesOf = (floorList: readonly string[]): ArchicadStory[] => {
    const known = floorList.flatMap((g) => {
      const f = floors.get(g);
      const level = levels.get(g);
      return f && level !== undefined ? [{ guid: g, ...f, level }] : [];
    });
    known.sort((a, b) => a.index - b.index);
    // the highest-indexed floor closes the structure: it is the top story's ceiling, not a story
    const stories = known.slice(0, -1);
    return stories.map((s, i) => ({ guid: s.guid, index: s.index, name: s.name, level: s.level, height: known[i + 1].level - s.level, showOnSections: s.showOnSections }));
  };

  const databaseOf = (setGuid: string | null, database: string, structureFloors: readonly string[]): ArchicadDatabaseAttributes => {
    const mine = [...containers.values()].filter((c) => setGuid === null || c.set === setGuid);
    const pick = <K extends KindName>(name: K): ReturnType<(typeof KINDS)[K]["decode"]>[] => {
      const all = decoded.get(name) ?? new Map<string, Decoded>();
      const tagged = mine.filter((c) => c.tag === KINDS[name].tag);
      const list = setGuid === null && !tagged.length ? [...all.values()] : tagged.flatMap((c) => c.members.flatMap((g) => (all.has(g) ? [all.get(g) as Decoded] : [])));
      return list.sort((a, b) => a.index - b.index) as ReturnType<(typeof KINDS)[K]["decode"]>[];
    };
    const tables = pick("pens");
    const current = mine.find((c) => c.tag === KINDS.pens.tag)?.current ?? null;
    const model = tables.find((t) => t.guid === current) ?? null;
    return {
      database,
      stories: storiesOf(structureFloors),
      layers: pick("layers"),
      layerCombinations: pick("layerCombinations"),
      pens: { tables, model: model ? model.index : null, modelPens: model ? model.pens : [] },
      surfaces: pick("surfaces"),
      buildingMaterials: pick("buildingMaterials"),
      composites: pick("composites"),
      profiles: pick("profiles"),
      fills: pick("fills"),
      lineTypes: pick("lineTypes"),
      zoneCategories: pick("zoneCategories"),
    };
  };

  const setList = [...sets.values()];
  const mainSet = setList.find((s) => s.main) ?? (setList.length === 1 ? setList[0] : null);
  const floorsOf = (database: string | null): readonly string[] => {
    const all = [...structures.values()];
    const s = database === null ? (all.length === 1 ? all[0] : undefined) : all.find((x) => x.database === database);
    return s ? s.floors : [];
  };
  const main = mainSet ? databaseOf(mainSet.guid, mainSet.database, floorsOf(mainSet.database)) : databaseOf(null, "", floorsOf(null));
  const modules = setList.filter((s) => s !== mainSet).map((s) => databaseOf(s.guid, s.database, floorsOf(s.database)));

  let location: ArchicadGeoLocation | null = null;
  for (const o of objects.get(GEO_LOCATION) ?? []) {
    try {
      location = geoLocation(o.data);
    } catch {
      problem(GEO_LOCATION);
    }
  }
  return { ...main, modules, geoLocation: location, problems };
}
