// Archicad's structural and assembled elements, decoded from their objects (gathered by
// ./objects.ts): beams and columns with the segments, cross-section shapes and profiles they are
// built from; curtain walls with their segments, frames and panels; stairs; railings. Read the same
// way from Archicad 25, 27, 28 and 29 files.
//
// The framework every object here shares. A payload is the class GUID, the 23-byte object header
// (whose last u32 is the length of the first section, which starts at byte 39), the first section,
// then a links section: a u32 length, u16 1, then entries until a 00 byte. An entry is a tag byte, a
// link-type GUID and its targets: tag 11 one target and 01 a u32 count then that many (links the
// object owns: a beam its segments), tag 12 one target and 02 a count then that many (links back to
// an owner: a segment its beam, an element its EDB::Floor story). The same link type is 11/01 on one
// side and 12/02 on the other, so every parent/child link here is stored twice, once each way, and
// children are found by following the owner's 11/01 links in their stored order. The first section
// starts with a chain of base-class versions ending 8x 00 03 00 00 01 + the class GUID again + a u16
// count + that many u16 versions; the class data follows. x is 83 in Archicad 29 and 82 in 25, 27
// and 28; in 25 the u16 before it is 04 (09 in 27, 28 and 29); 28 is told from 27 by its class
// versions (objects.ts, chainLayout).
//
// Element objects (beam, column, curtain wall, stair, railing) carry an element header: a flags
// byte, 01 00, the layer (i32, a VBAttr::Layer attribute index), the story (i16 then a u16: the
// index of the EDB::Floor the element also links to, link type 0312b679…), in Archicad 25 ten more
// bytes (u32 0, u16 1, u32 0 or 1), then 01 00, two u32, then UTF-16 strings: three for beams and
// columns (two empty ones, then the element ID), one (the ID) for the rest. Where it sits: in
// Archicad 29 every element's class data starts with 16 bytes, a u32 m and m bytes, in 28 with the
// u32 m and m bytes alone; beams and columns then have a block (u32 n, n bytes) holding the anchor
// and a 3D cache; in 29 a u32 follows; then the header. In 25 and 27 the header comes first, after
// the beam or column block when there is one. It is looked for over a few bytes from there, checked by its 01 00 markers and strings.
// Sub-elements (curtain wall segments, frames, panels) have the same header with story -42, no ID.
//
// Beam. After the ID: a byte, f64 0, the level (reference line height above the story), the
// reference line begin x,y and end x,y, the arc angle (0 straight, else the curved beam's central
// angle), a u32, attributes and pens, and at +0x61 the slant angle (0 level, positive rising toward
// the end; found where the 3D cache's end is higher by tan(slant)·length). The anchor (i32, 0..8,
// the point of the section that is on the reference line, in rows from the top, each left to right
// looking along the beam) opens the block before the header (at block+97 in 25 and 27's 522-byte and
// 23's 113-byte blocks, whose first 97 bytes are 0, else block+1: 26 has its layout 28's block); 16
// bytes on, a byte says whether the 3D cache follows: 01 00 01 00 01 00 00 00 01
// 00 then four 3D points: the reference line begin and end (z = level and level + slant rise) and
// the same line moved sideways to the section's centre, but up or down the wrong way (z + height/2
// for anchors 0-2, - height/2 for 6-8, 0 for 3-5): Archicad's own live sections and elevations draw
// every rectangular beam hanging under its line for 0-2 and standing on it for 6-8, in all six
// public projects compared (2026-12-27), and sideways where the cache has it. At +0x5f a flag
// mirrors the section left to right (it agrees with the cache in all 136 beams off their middle).
// A complex profile stands with its own origin on the line, whatever the anchor, its x to the
// right of the line, or to the left where mirrored; the cache then has no shift. Some beams and
// columns have no cache (0x72- and 876-byte blocks).
//
// Segments. A beam owns its segments (link type a72c76d5…, in order; a column 21864427…). A
// segment's class data (in 29 after the same 16 + 4 + m bytes, in 28 after 4 + m) is u32 n, `01 00 01 00 00 00`, two
// f64, then at +0x1a 03 00 02 00 02 00 02 00, at +0x22 the building material (01 00 + i32; every
// value of a rectangular or circular segment in all seven samples is a VBAttr::BuildingMaterial
// index of its element's database; a complex profile's segment keeps an old value there, as its
// materials are the profile's), two pen overrides, a u16, an attribute, and from +0x36 surfaces,
// each 01 00 + a VBAttr::Material index: two with a flag byte after each (+0x3c, +0x43), one that is
// 0 (+0x44), and at +0x4a the faces' with its flag at +0x50. A beam segment then has u32 28, a surface
// for each of its four faces (+0x55, 6 bytes each) and their four flags (+0x6d). A flag of 0 means the
// surface is only the one the element would override with (Archicad's default is often a plaster), and
// the building material's own shows; all 1,009 beam and column segments of four public projects read
// so (2026-12-27). A segment owns its shape (306cb863…):
// VBElem::RectangularAssemblySegmentShape (after u32 n and 01 00: width, height, both f64; in 29
// after 12 more bytes first; when the shape carries its contour cache, "$mm" then the section's
// bounding box minX,minY,maxX,maxY around the reference line), the same layout in a third class no
// sample names (3929c1d6…) whose width and height are equal in every one of its objects (read as a
// circle's diameter; Archicad's segment shapes are rectangular, circular and complex), or
// ProfiledAssemblySegmentShape, which owns a VBElem::AssemblySegmentProfile (443b07ca…) whose first
// section holds 8 bytes, then 01 00 + the VBAttr::Profile index (i32) at byte 49, then what looks
// like the profile's own vector image (02 00, 09 01, u32 size, as in VBAttr::Profile data): the
// segment keeps a copy, and in one sample some indices name no profile left in the file.
//
// Column. After the ID (200 bytes, the same in 25, 27 and 29): u32, the top offset (from the
// top-linked story), the height (meaningful when the top isn't linked), the bottom offset (from the
// home story), the slant direction angle, the origin x,y, pen/attributes, two f64 (0.08), at +0x4f
// the slant angle (π/2 upright) and at +0x57 the axis rotation (the 3D cache's local axes are cos/sin
// of it). At +0x4d a flag mirrors the section left to right. The anchor is the point of the section
// that stands on the origin, rows from the back (y) to the front, each left to right, and the cache's
// second pair of points is the middle's line (all 92 of the columns off their middle in two public
// projects, as their sections draw them); a complex profile stands with its own origin there. The top-linked story is a link (2dbcbe5e…) to an EDB::FloorIndirection whose own link
// (805bf9ba…) is the EDB::Floor; columns without it are not top-linked and their height is the
// stored one. The block before the header is a beam's (anchor, cache with bottom and top points), so
// the cached height is the distance between them.
//
// Curtain wall. The header as above; it owns placed segments (e53f3a20…; 7484b6fb… is the default
// one), frames (27130ae6…) and panels (db35bf66…), plus default frames/panels/junctions/accessories
// it uses as templates. A CWSegment's header (no strings) is followed by a byte, the segment's own ID
// (01 00, a u32 length and UTF-16, empty in all but one public segment), 7 bytes and its reference
// line as 3D begin and end points, z story-relative. A CWFrame's first section ends with: four f64
// of section (the two halves of the width, how far it reaches behind and in front of the reference
// line), f64, u32, u32 kind, 6 bytes, six
// f64 (a box: minX, minY, maxX, maxY, minZ, maxZ) and a 01 byte. With kind 3 the box is the frame
// body's; with kind 0 it is its axis line's alone (no extent across the frame). Frame boxes are in
// absolute z (their minimum sits at the story's level plus the segment's z in every sample), unlike
// the segments. Archicad 21 (2026-12-08) keeps no class GUID repeat and frames the objects by their
// first section's length at byte 35 (construction.ts, frameCurtain21): a wall's header is at 52 (its ID
// at 75), a segment's reference line at bytes 90 to 129 with no z, and a frame's box at the same tail
// with its kind word 1 (every frame; read as a body), and a panel lists its frames and segment the same way.
// Every version's section is set about its axis from its box (sectionAbout).
// A placed frame links back (506d5caa…) to the default frame it was made from. A
// CWPanel stores no geometry (its look is a library part: see libparts.ts): its first section lists
// (06 00 + GUID) the frames that bound it and its segment(s), so its outline is rebuilt here: each
// segment's frames lie in one plane (u along the segment, v the direction the frames spread across
// it: vertical, sloped or flat), each frame's axis is the line along u or v that fits its box (or
// for a frame sloped in the plane, the box diagonal that meets the frames around it), and the panel's
// corners are where its frames' axes meet, walked frame to frame.
//
// Stair. The header as above; it owns treads and risers (VBElem::Tread, VBElem::Riser), side and
// monolith structures, its library-part Symbs (382c5061…, d1d25093…) and, in most stairs, a
// VBElem::StairSchemeGeometry (3f141750…) whose step lines are records 03 00 3d 00 + the line's box
// (x min, y min, x max, y max), its point count (2) and 24 bytes on its ends x1,y1,x2,y2, in the
// stair's local plan coordinates, in order up the stair. The placement is the one 3D point
// followed by a 3x3 matrix turning about z that the stair's data holds (its offset varies with what
// comes before it: one such matrix per stair in every sample; with it, step lines of stairs land on
// their railings' nodes where samples have both).
//
// Railing. The header as above, then 00 01 00 04 00 and the placement: origin x,y,z and a 3x3
// matrix (then a copy). It owns RailingNodes (b0fb595d… the first, 00b2cffa… the rest, in order),
// each owning a vertex (4df31ce0…): a VBElem::StaticRailingVertex whose first section ends with its
// x,y (plan, like beams) and z, or an unnamed class (2ef99de3…) with no coordinates, for a node
// attached to another element (a stair, a slab edge); and segments, whose patterns own posts,
// panels, balusters and rails, gathered here as children by class.

import { segmentProfileParts, segmentProfileParts22, type ArchicadProfilePart } from "./attributes.ts";
import { chainLayout, f64, hex, i32, u16, u32, utf16At, type ArchicadLayout, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { internals as construction } from "./construction.ts";

/** Archicad 22's beam and column segment classes (hex as stored); they exist in 22 only. */
const SEGMENT_22_BEAM = "f124e67ee15f824b8b1808f78647a7f3";
const SEGMENT_22_COLUMN = "1e1c4c304e7d2e4893c94e27efad60fe";
/** The link from an Archicad 22 beam or column to its segments (the one 26 keeps as a72c76d5 or 21864427). */
const LINK22_SEGMENT = "32763ee6fd0e2d418077d3f3906b638a";

/** Class GUIDs (hex as stored) of the classes this module reads. */
const CLASS = {
  beam: "85d2c2a57c5a684a95549eda9d4556ca",
  beamSegment: "c67babcb3ae033419161c28ed3368672",
  rectShape: "551919c4c687b64fb0745f094fe9f6a6",
  profiledShape: "40ae258827f8574aa1c549d04c687c46",
  circleShape: "3929c1d605d9e040aa57f7c8d687dc7b",
  profile: "d72bcdf4b1d4bf4ab13c59001907bbbd",
  column: "85ebe813335aa347a4d41e05296aec7e",
  columnSegment: "ab821a7acd69e640a7d876564f981cf9",
  curtainWall: "17c853c655a84644aef424efb46271aa",
  cwSegment: "42a7e656f989084aa470434d1d202db9",
  cwFrame: "bd19ff350a0a374289b8536f4b5d0d75",
  cwPanel: "3d2db16730c3d1408c43887d5c5e2b01",
  cwJunction: "71414c8354966046aaed05b2bf046e2a",
  cwAccessory: "e535c29ba97b154db825d0a898b5c21b",
  stair: "157f0ffab429054980fac6769109847b",
  stairScheme: "9c2b80871011ba4dbf9c9eb8278960b0",
  /** the stair's structure objects (its flight and landing stringers, stepped stringers, beams): the owners of the stringer Symbs */
  stairStructure: "9db37a3173e252488ab31223970e418f",
  /** a stair's beam supports (a flight's or landing's beam under it, Water Educational Center's 114): the owners of the beam Symbs, linked from the stair as its stringers are */
  stairBeam: "63437f9ffb866041addc97d674a7a64f",
  /** a stringer's or beam's path in plan, and how its start and its end are cut (readStringer) */
  stringerPath: "2dfebba6281b0a44818e6e063d64bdf8",
  stringerEnd: "69a35a9c264dbf4ab5fa238b186a902d",
  tread: "af5e42b03c166c41b030050e538b85e0",
  riser: "81aed3bfc0d25f4dbadaa005458c7c3e",
  railing: "1ae65a4c17af854b93e0005c987d5f5b",
  railingSegment: "9995f52972f9f744af1d1f24770725c3",
  railingNode: "d5d14bf595714e4e8833f307fef2e569",
  railingVertex: "14178fd9926df640b37cc63ba2c145b1",
  attachedVertex: "2ef99de3ab618342ba6adce78ae1c252",
  betweenVertex: "0fd48ea889f2cb48b7479114db7e000d",
  railingPost: "1fe1c6a6774fb147a328f7ac3fa37a5f",
  railingPanel: "62125bbd6c31d24f8eff64f58d76308f",
  railingPattern: "1d37e110f0976141abd15c890f6cfe14",
  innerPost: "9933f3121b116241ad9934ccf0713f46",
  baluster: "9a13a3f44455cf4fb9d4bd231992da4b",
  balusterSet: "04e7aa5246d7984482fb073339d44f38",
  toprail: "9756eb59ba837848bdd460e7a3ffc9f5",
  handrail: "9e6a18376e8a0044b0efc0545e4ac3bf",
  rail: "f9501618bec1cc4f8581f4f4f756d906",
  toprailEnd: "9d98dc1d6d8d8642ad6bcf46e9d7cb3a",
  handrailEnd: "d1d5ae0cec97134d85a3bc42ec49c354",
  /** a plain rail's end (its DEMO_26 ID "RAIL END - 001") and connection ("RAIL CONNECTION - 001") */
  plainRailEnd: "529622de07a5084ca81e536f20ad1660",
  plainRailConnection: "793053542b888547b6b247054ed0b0ff",
  toprailConnection: "ed10259d1b36774fbadff6af6008b907",
  handrailConnection: "d4c915efc6a0c04b868eeb4b2625f50d",
  railingFinish: "353fe43af262bd478ee24e93d8c070cb",
  floorIndirection: "4d04d664e803ec42bd568813cc6481cb",
  /** Archicad 22's beam and column segments (these two classes exist in 22 only) */
  segment22Beam: "f124e67ee15f824b8b1808f78647a7f3",
  segment22Column: "1e1c4c304e7d2e4893c94e27efad60fe",
} as const;

const NAME: Readonly<Record<string, string>> = {
  [CLASS.beam]: "Beam",
  [CLASS.beamSegment]: "VBElem::BeamSegment",
  [CLASS.rectShape]: "VBElem::RectangularAssemblySegmentShape",
  [CLASS.profiledShape]: "ProfiledAssemblySegmentShape",
  [CLASS.circleShape]: "circular segment shape (class name not stored in any sample)",
  [CLASS.profile]: "VBElem::AssemblySegmentProfile",
  [CLASS.column]: "Column",
  [CLASS.columnSegment]: "VBElem::ColumnSegment",
  [CLASS.curtainWall]: "CurtainWall",
  [CLASS.cwSegment]: "CWSegment",
  [CLASS.cwFrame]: "CWFrame",
  [CLASS.cwPanel]: "CWPanel",
  [CLASS.cwJunction]: "CWJunction",
  [CLASS.cwAccessory]: "CWAccessory",
  [CLASS.stair]: "VBElem::Stair",
  [CLASS.stairScheme]: "VBElem::StairSchemeGeometry",
  [CLASS.stairStructure]: "stair structure (class name not stored in any sample)",
  [CLASS.stairBeam]: "stair beam support (class name not stored in any sample)",
  [CLASS.stringerPath]: "stringer path (class name not stored in any sample)",
  [CLASS.stringerEnd]: "stringer end (class name not stored in any sample)",
  [CLASS.tread]: "VBElem::Tread",
  [CLASS.riser]: "VBElem::Riser",
  [CLASS.railing]: "VBElem::Railing",
  [CLASS.railingSegment]: "VBElem::RailingSegment",
  [CLASS.railingNode]: "VBElem::RailingNode",
  [CLASS.railingVertex]: "VBElem::StaticRailingVertex",
  [CLASS.attachedVertex]: "attached railing vertex (class name not stored in any sample)",
  [CLASS.betweenVertex]: "railing vertex between two attached ones (class name not stored in any sample)",
  [CLASS.railingPost]: "VBElem::RailingPost",
  [CLASS.railingPanel]: "VBElem::RailingPanel",
  [CLASS.railingPattern]: "VBElem::RailingPattern",
  [CLASS.innerPost]: "VBElem::InnerPost",
  [CLASS.baluster]: "VBElem::Baluster",
  [CLASS.balusterSet]: "VBElem::BalusterSet",
  [CLASS.toprail]: "VBElem::Toprail",
  [CLASS.handrail]: "VBElem::Handrail",
  [CLASS.rail]: "VBElem::Rail",
  [CLASS.toprailEnd]: "top rail end (ID \"TOPRAIL END - 001\"; class name not stored in any sample)",
  [CLASS.handrailEnd]: "handrail end (ID \"HANDRAIL END - 001\")",
  [CLASS.toprailConnection]: "top rail connection (ID \"TOPRAIL CONNECTION - 001\")",
  [CLASS.handrailConnection]: "handrail connection (ID \"HANDRAIL CONNECTION - 001\")",
  [CLASS.plainRailEnd]: "rail end (ID \"RAIL END - 001\"; class name not stored in any sample)",
  [CLASS.plainRailConnection]: "rail connection (ID \"RAIL CONNECTION - 001\"; class name not stored in any sample)",
  [CLASS.railingFinish]: "railing finish (a rail end's cap; class name not stored in any sample)",
  [CLASS.floorIndirection]: "EDB::FloorIndirection",
};

/** Every class GUID this module reads; pass it to objectsInFile / readObjects. */
export const STRUCTURE_CLASSES: ReadonlySet<string> = new Set(Object.values(CLASS));

/** The class name for one of STRUCTURE_CLASSES. */
export const structureClassName = (guid: string): string => NAME[guid] ?? guid;

/** Link types (GUID hex as stored). */
const LINK = {
  floor: "0312b67984ae884da9c620ead705e0bc",
  beamSegment: "a72c76d520d95d45a37328ba6d47152a",
  columnSegment: "21864427dc9ae643b5aafc76e4cd62ce",
  shape: "306cb86321a21c4284fb926c694bf611",
  profile: "443b07ca55067d4097151a019e628139",
  columnTop: "2dbcbe5e0bcf51478f557c2353c3fd14",
  stairTop: "74c103daf96ec043883cdbae884869a5",
  indirectionFloor: "805bf9ba56f23249b89103ff66848591",
  cwSegments: "e53f3a2056c59b4c81d0abf77def748e",
  cwFrames: "27130ae6d1787442b2f0775e80ecead4",
  cwPanels: "db35bf66df79ba4cbf98792b948f121e",
  frameTemplate: "506d5caa6089ee4f99535b2eacf8bc13",
  panelTemplate: "0710a83d6561e54b8a83c59e1ff9c694",
  stairScheme: "3f141750bd7ce14683e68cf63b89a01c",
  railingFirstNode: "b0fb595d45539a489ad7b71c79ffa1da",
  railingNodes: "00b2cffacf79a7419b7a77fc2893d38c",
  nodeVertex: "4df31ce06121d048aa231bfe35c6b3ed",
  stairSymbol: "382c50615e11ba488491fbccad008f5d",
  stairSymbol2: "d1d250935c71fa4284e2faa5862a710e",
  /** a stair's flight stringers, by side */
  leftStringers: "b97fb8de268bd241b2edc11111781d1d",
  rightStringers: "c6a1a6a50eddfa4f9ac92822c246b387",
  /** a stringer's path, the treads its flight starts and ends on, and how its two ends are cut */
  stringerPath: "325f25e13fd2ab40a3c22dd877259d24",
  stringerFirstTread: "1cd2b86f43660740b8232e92027090a2",
  stringerLastTread: "4f1a9470ec36a44381c7789e8f1cba03",
  stringerStart: "25e61238abe3be42be6496ecb5752246",
  stringerEnd: "cd8887e458bd9742885afd3fbdc1de05",
} as const;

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

/** What every element carries. */
export interface ElementBase {
  /** the object's GUID */
  readonly guid: string;
  /** the home story: an EDB::Floor index */
  readonly story: number;
  /** a VBAttr::Layer attribute index */
  readonly layer: number;
  /** the element ID */
  readonly id: string;
  /** the home story's EDB::Floor object GUID (its link), when stored */
  readonly floor: string | null;
}

export type Section =
  | { readonly kind: "rectangular"; readonly width: number; readonly height: number }
  /** the third shape class: width and height stored equal in every object seen, read as the diameter */
  | { readonly kind: "circular"; readonly diameter: number }
  /** a complex profile: the AssemblySegmentProfile object (it also holds a copy of the profile's image) and the VBAttr::Profile index it names (possibly one since deleted) */
  | {
      readonly kind: "profile";
      readonly profileObject: string | null;
      readonly profile: number | null;
      /** the segment's own copy of the profile's parts (its building materials and contours), for a profile the project no longer has */
      readonly parts: readonly ArchicadProfilePart[];
    };

/** A beam or column segment and its cross-section. */
export interface AssemblySegment {
  readonly guid: string;
  /** null when the shape object is missing or didn't decode */
  readonly section: Section | null;
  /** the section's bounding box around the reference line (min/max x, y), when the shape caches its contour */
  readonly bounds: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } | null;
  /**
   * the VBAttr::BuildingMaterial index. For a complex profile Archicad builds the segment from the
   * profile's own parts and materials; the field then keeps an old value that may name no building
   * material of the element's database.
   */
  readonly material: number | null;
  /** the surface (VBAttr::Material index) that overrides its building material's on most of its length; null when none does */
  readonly surface: number | null;
}

export interface Beam extends ElementBase {
  /** reference line in plan */
  readonly begin: Point2;
  readonly end: Point2;
  /** reference line height above the home story */
  readonly level: number;
  /** slant (pitch) angle: 0 level, positive rising toward the end */
  readonly slant: number;
  /** central angle of a curved beam, 0 when straight */
  readonly arc: number;
  /** the section's point on the reference line, 0..8: rows from the top (0-2 the section hangs under the line, 6-8 it stands on it), each left to right looking along the beam */
  readonly anchor: number;
  /** whether the section is mirrored left to right */
  readonly mirrored: boolean;
  /** the section's middle line (story-relative z) after the 3D cache, when the beam has one; a profile's origin line */
  readonly axis: { readonly begin: Point3; readonly end: Point3 } | null;
  /** segments in order (one for most beams) */
  readonly segments: readonly AssemblySegment[];
}

export interface Column extends ElementBase {
  /** origin (axis) in plan */
  readonly origin: Point2;
  /** bottom above the home story */
  readonly bottomOffset: number;
  /** top relative to the top-linked story (when linked) */
  readonly topOffset: number;
  /** the top-linked story's EDB::Floor object GUID; null when the top isn't linked */
  readonly topFloor: string | null;
  /** the stored height, meaningful when the top isn't linked */
  readonly storedHeight: number;
  /** the height from the 3D cache (top z - bottom z), when the column has one */
  readonly height: number | null;
  /** axis rotation */
  readonly rotation: number;
  /** slant angle, π/2 upright */
  readonly slant: number;
  /** the direction a slanted column leans */
  readonly slantDirection: number;
  /** its section's middle line from the 3D cache, bottom to top (story-relative z), when it has one; a profile's origin line */
  readonly axis: { readonly begin: Point3; readonly end: Point3 } | null;
  /** the section's point on the origin, 0..8: rows from the back, each left to right */
  readonly anchor: number;
  /** whether the section is mirrored left to right */
  readonly mirrored: boolean;
  readonly segments: readonly AssemblySegment[];
}

export interface CWSegment {
  readonly guid: string;
  /** the segment's reference line, 3D, story-relative z */
  readonly begin: Point3;
  readonly end: Point3;
}

export interface CWFrame {
  readonly guid: string;
  /** the default frame it was made from */
  readonly template: string | null;
  /** the segment it was matched to (the nearest in plan) */
  readonly segment: string | null;
  /** the stored box: of the frame's body when boundsOfBody, else of its axis line only */
  readonly bounds: Box3;
  readonly boundsOfBody: boolean;
  /** the frame's axis, rebuilt from the box and its segment's direction, on the segment's vertical plane (vertical or horizontal only) */
  readonly axis: { readonly begin: Point3; readonly end: Point3 };
  /** section: width across the face, and the depth range from the axis, along the normal to the left of the segment; null when the frame has none */
  readonly section: { readonly width: number; readonly depthFrom: number; readonly depthTo: number } | null;
}

export interface CWPanel {
  readonly guid: string;
  readonly template: string | null;
  /** the frames around it, as stored */
  readonly frames: readonly string[];
  /** the segment(s) it lies on, as stored (two or more when it turns a corner) */
  readonly segments: readonly string[];
  /** corners rebuilt from those frames' axes, in loop order; null when they don't close one loop */
  readonly polygon: readonly Point3[] | null;
}

export interface CurtainWall extends ElementBase {
  /** its front is on the right of its segments' direction, not the left (false in Archicad 21, where it isn't read) */
  readonly flipped: boolean;
  readonly segments: readonly CWSegment[];
  readonly frames: readonly CWFrame[];
  readonly panels: readonly CWPanel[];
}

export interface Placement {
  readonly origin: Point3;
  /** 3x3 rotation, row-major as stored */
  readonly matrix: readonly number[];
}

/**
 * A straight flight's stringer of a rectangular section, as its own records give it: a band `thickness` deep square to
 * the flight's slope, its top `offset` above the line through the front edges of the treads, standing `width` thick
 * outside its path (the flight's side: +1 on the left going up, -1 on the right).
 */
export interface FlightStringer {
  readonly side: 1 | -1;
  /** the path's start and end in the stair's local plan coordinates, metres: past the first tread's front edge where the stringer's foot reaches out in front of it */
  readonly from: Point2;
  readonly to: Point2;
  /** the flight's first and last treads (tread object GUIDs) */
  readonly first: string;
  readonly last: string;
  readonly thickness: number;
  readonly width: number;
  readonly offset: number;
  /** how its foot and its head are cut (StringerCut), with the foot's drop below the floor its flight starts on */
  readonly start: number;
  readonly end: number;
  readonly drop: number;
}

export interface Stair extends ElementBase {
  /** the top-linked story's EDB::Floor object GUID */
  readonly topFloor: string | null;
  /** tread and riser object GUIDs */
  readonly treads: readonly string[];
  readonly risers: readonly string[];
  /** step lines in the stair's local plan coordinates (from its scheme geometry), bottom to top, turned so every a end is on one side */
  readonly stepLines: readonly { readonly a: Point2; readonly b: Point2 }[];
  /** local plan outline through the step lines' ends (a side up, b side down; it cuts across landings' outer corners) */
  readonly outline: readonly Point2[];
  /** local walking line: the step lines' midpoints */
  readonly walkingLine: readonly Point2[];
  /**
   * The outline of the tread on each step line, from the scheme (see treadOutlinesOf): for line k, the
   * polygon from line k to line k + 1 in the stair's local plan coordinates (a landing's too, whatever
   * its shape), or null where the scheme has none (the top line).
   */
  readonly treadOutlines?: readonly (readonly Point2[] | null)[];
  /**
   * A stair with no scheme (a stair in a hotlinked module keeps none): its straight flight's two sides
   * in local plan coordinates, from its own record, bottom end first, for laying its step lines out where
   * its parts stand (withFlightSteps)
   */
  readonly flight?: { readonly a: readonly [Point2, Point2]; readonly b: readonly [Point2, Point2] };
  /**
   * A stair with neither a scheme nor a straight flight's line records (an older layout, Grow's U-shaped
   * ESCADA 06): its outline, its walking line, and the lines its flights stop at (its outline's edges and
   * the line between two flights), from the polyline records of its own record, in local plan coordinates,
   * for laying its step lines out where its parts stand (withWalkSteps)
   */
  readonly walk?: { readonly outline: readonly Point2[]; readonly line: readonly Point2[]; readonly bounds: readonly (readonly [Point2, Point2])[] };
  /** local → plan placement (a turn about z), story-relative z */
  readonly placement: Placement | null;
  /** the Symb objects the stair owns (its library-part representation; read by libparts.ts) */
  readonly symbols: readonly string[];
  /** the stair's structure objects (stringers, beams), which own its stringer Symbs: the stair links them (see readStair) */
  readonly structures: readonly string[];
  /**
   * the parts Archicad keeps in the stair and doesn't draw: the settings copies every stair has of each kind of part
   * (STAIR_TEMPLATE_LINKS), and the parts turned off in its settings (hiddenPart). Left out when there are none
   */
  readonly unusedParts?: readonly string[];
  /** its straight flights' stringers that are drawn, by structure object GUID (see readStringer); left out when it has none */
  readonly stringers?: Readonly<Record<string, FlightStringer>>;
  /** TREAD_THICKNESS of each tread that stores a plausible one, by tread GUID (see partNumbers) */
  readonly treadThickness: Readonly<Record<string, number>>;
  /** RISER_THICKNESS and RISER_SLANT_ANGLE of each riser that stores them, by riser GUID (see partNumbers) */
  readonly riserThickness: Readonly<Record<string, number>>;
  readonly riserSlant: Readonly<Record<string, number>>;
}

export interface Railing extends ElementBase {
  readonly placement: Placement | null;
  /** the reference polyline's nodes in order: x, y in plan, z relative; null for a node attached to another element (it stores no point) */
  readonly nodes: readonly (Point3 | null)[];
  readonly segments: readonly string[];
  /** owned components (posts, panels, rails, balusters, …) by class name */
  readonly parts: Readonly<Record<string, readonly string[]>>;
  /** the index in `segments` of the segment each component is owned through (directly or by its pattern), by component GUID */
  readonly componentSegment: Readonly<Record<string, number>>;
  /** each segment's railing height (its top rail above the reference line), by index in `segments`; null where it isn't stored (see heightAfterId) */
  readonly segmentHeights?: readonly (number | null)[];
  /**
   * each segment's raise: how far its posts, panels and rails stand above its nodes, metres (the third number after
   * its ID, after its height and its offset across the reference line), by index in `segments`; left out when no
   * segment has one. S-Office's railings on the floor's finish store 0.15 or 0.25 m and stand that much higher in
   * Archicad's sections; those with none store 0 there.
   */
  readonly segmentRaises?: readonly number[];
  /** each rail's and handrail's own height above the reference line (the same field as a segment's), by component GUID */
  readonly railHeights?: Readonly<Record<string, number>>;
  /** what a node owns itself (its rail ends and connections), by owned GUID: the index in `nodes` of the node it hangs off */
  readonly nodeParts?: Readonly<Record<string, number>>;
  /** the rail (top rail, rail or handrail GUID) a node's rail end or connection links, by its GUID; a top rail's do, the others' link none */
  readonly partRails?: Readonly<Record<string, string>>;
  /**
   * the railing finishes (caps) of a plain rail's ends, by GUID: each sits on its end's node (nodeParts). A finish has
   * no library part of its own in any sample (no Symb links to one), so it is drawn from its railing's data, sized as
   * its rail's section (partRails).
   */
  readonly caps?: readonly string[];
  /** components of the segment from the railing's first node, Archicad's lead-in, which it never places or draws */
  readonly unusedParts?: readonly string[];
  /** the lead-in's first node's point, where it was left: rail ends Archicad places there (at the next segment's rails' start) aren't drawn either */
  readonly leadIn?: Point3;
  /** for each node in `nodes`, what an attached node follows (null for a node with its own point, or an attachment not decoded) */
  readonly attached?: readonly (RailingAttachment | null)[];
}

/**
 * What a railing node with no point of its own follows: a slab's edge (the slab and the id of the outline
 * vertex it sits on, Polygon.vertexIds), a wall's end (0 its start, 1 its end), or a place a fraction of the
 * way from the node before it to the node after (a vertex between two attached ones).
 */
export type RailingAttachment =
  | { readonly slab: string; readonly vertex: number }
  | { readonly wall: string; readonly end: 0 | 1 }
  | { readonly along: number };

export interface Structure {
  readonly beams: readonly Beam[];
  readonly columns: readonly Column[];
  readonly curtainWalls: readonly CurtainWall[];
  readonly stairs: readonly Stair[];
  readonly railings: readonly Railing[];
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

/** The class data's start and the Archicad version, from the base-class chain; null when the class GUID isn't repeated. */
function frameOf(d: Uint8Array): Frame | null {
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
  return construction.frame21(d, end);
}

/** The framing of a curtain wall object, its segment, frame or panel: the 25 framing, else Archicad 21's (construction.ts, frameCurtain21). */
function frameOfCurtain(d: Uint8Array): Frame | null {
  return frameOf(d) ?? construction.frameCurtain21(d);
}

interface Link {
  readonly tag: number;
  readonly type: string;
  readonly targets: readonly string[];
}

/** The links section after the first section. */
function linksOf(d: Uint8Array): Link[] {
  const out: Link[] = [];
  let p = 39 + u32(d, 35);
  if (p + 6 > d.length) return out;
  const end = p + 4 + u32(d, p);
  p += 6;
  if (end > d.length) return out;
  while (p < end) {
    const tag = d[p++];
    if (tag === 0) break;
    if (p + 16 > end) break;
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

/** Targets of the owned (01/11) or owner (02/12) links of a type, in order. */
function linked(links: readonly Link[], type: string, owner = false): string[] {
  const out: string[] = [];
  for (const l of links) if (l.type === type && (owner ? l.tag === 0x02 || l.tag === 0x12 : l.tag === 0x01 || l.tag === 0x11)) out.push(...l.targets);
  return out;
}

const finite = (...v: number[]): boolean => v.every((x) => Number.isFinite(x) && Math.abs(x) < 1e7);

function pt3(d: Uint8Array, o: number): Point3 {
  return { x: f64(d, o), y: f64(d, o + 8), z: f64(d, o + 16) };
}

interface Header {
  readonly layer: number;
  readonly story: number;
  readonly id: string;
  /** where the element's own data starts, after the ID */
  readonly end: number;
}

/** The first string of printable text after `from`, within 256 bytes: an element's ID past a block the header doesn't expect. */
function idAfter(d: Uint8Array, from: number, to: number): { text: string; end: number } | null {
  for (let p = from + 1; p < Math.min(from + 256, to - 6); p++) {
    const s = utf16At(d, p);
    if (!s || s.end > to || !s.text.length || s.text.length > 1000) continue;
    if ([...s.text].every((c) => c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) !== 0xfffd)) return s;
  }
  return null;
}

/**
 * The element header at or after `from` (it is looked for over `span` bytes, so a version whose
 * preceding block is a few bytes off still reads): flags, 01 00, layer, story, [25: 10 bytes],
 * 01 00, two u32, then `strings` strings, the last the ID.
 */
function headerAt(d: Uint8Array, from: number, to: number, version: Version, strings: number, span = 48): Header | null {
  for (let p = from; p < Math.min(from + span, to - 21); p++) {
    if (d[p + 1] !== 1 || d[p + 2] !== 0) continue;
    const layer = i32(d, p + 3);
    const story = (u16(d, p + 7) << 16) >> 16;
    if (layer < 0 || layer > 1 << 20 || story < -1000 || story > 1000) continue;
    let q = p + 11;
    if (version === 25 && u32(d, q) === 0 && u16(d, q + 4) === 1 && u32(d, q + 6) < 0x10000) q += 10;
    if (q + 10 > to || u16(d, q) !== 1) continue;
    q += 10;
    let id = "";
    let ok = true;
    for (let i = 0; i < strings; i++) {
      const s = utf16At(d, q);
      if (!s || s.end > to || s.text.length > 1000) {
        // a list where the strings before the ID usually are empty (M2V House's TRAVE - 002 keeps two
        // GUIDs there, 56 bytes): the ID is the next string of printable text
        const later = i > 0 ? idAfter(d, q, to) : null;
        if (later) {
          id = later.text;
          q = later.end;
        } else ok = false;
        break;
      }
      id = s.text;
      q = s.end;
    }
    if (ok) return { layer, story, id, end: q };
  }
  return null;
}

/** Where the class data goes on after the block that opens it in 29 (16 bytes, u32 m, m bytes) and 28 (u32 m, m bytes); -1 when it runs past the section. */
function elementBlockEnd(d: Uint8Array, f: Frame): number {
  const p = f.at;
  if (f.version === 29) return p + 20 <= f.end ? p + 20 + u32(d, p + 16) : -1;
  if (f.version === 28) return p + 4 <= f.end ? p + 4 + u32(d, p) : -1;
  return p;
}

/** Where the element header search starts, and (beams and columns) where the anchor sits. */
function elementStart(d: Uint8Array, f: Frame, withBlock: boolean): { header: number; anchor: number | null } | null {
  let p = elementBlockEnd(d, f);
  if (p < 0) return null;
  let anchor: number | null = null;
  if (withBlock) {
    if (p + 4 > f.end) return null;
    const n = u32(d, p);
    // 97 zeros come first in 23 to 25 and 27; 26, whose elements are laid out as 25's, has 28's block
    let zeros = f.version === 25;
    for (let q = p + 4; zeros && q < p + 4 + 97 && q < f.end; q++) zeros = d[q] === 0;
    anchor = zeros ? p + 4 + 97 : p + 5;
    p += 4 + n;
  }
  if (f.version === 29) p += 4;
  if (p > f.end || (anchor !== null && anchor + 4 > f.end)) return null;
  return { header: p, anchor };
}

/** The home story's EDB::Floor (its link). */
const floorOf = (links: readonly Link[]): string | null => linked(links, LINK.floor, true)[0] ?? null;

/** A story linked through an EDB::FloorIndirection. */
function indirectFloor(links: readonly Link[], type: string, byGuid: ReadonlyMap<string, ArchicadObject>): string | null {
  const ind = linked(links, type, true)[0];
  const o = ind ? byGuid.get(ind) : undefined;
  return o ? (linked(linksOf(o.data), LINK.indirectionFloor, true)[0] ?? null) : null;
}

// ---- beams and columns -------------------------------------------------------------------------

/** The 3D cache after a beam's or column's anchor: four points, or null. */
function cachePoints(d: Uint8Array, anchor: number, to: number): Point3[] | null {
  const at = anchor + 16;
  if (at + 11 + 96 > to || d[at] !== 1) return null;
  const marker = [1, 0, 1, 0, 1, 0, 0, 0, 1, 0];
  for (let i = 0; i < 10; i++) if (d[at + 1 + i] !== marker[i]) return null;
  const pts = [0, 1, 2, 3].map((i) => pt3(d, at + 11 + 24 * i));
  return pts.every((p) => finite(p.x, p.y, p.z)) ? pts : null;
}

/** An attribute reference (01 00 + i32 index) at `o`, or null (also for index 0: none). */
function attrAt(d: Uint8Array, o: number, to: number): number | null {
  if (o + 6 > to || u16(d, o) !== 1) return null;
  const v = i32(d, o + 2);
  return v > 0 && v < 1 << 20 ? v : null;
}

/** A beam or column segment's building material, and the surface that overrides it on most of its length (see the header comment). */
function segmentAttributes(d: Uint8Array, f: Frame): { material: number | null; surface: number | null } {
  const p = elementBlockEnd(d, f);
  if (p < 0 || p + 0x3e > f.end || u16(d, p + 0x1a) !== 3) return { material: null, surface: null };
  return { material: attrAt(d, p + 0x22, f.end), surface: segmentSurface(d, p, f.end) };
}

/** The overriding surface of a segment whose data starts at p: a column's faces', a beam's when two or more of its four faces have one (the first of them), else null. */
function segmentSurface(d: Uint8Array, p: number, end: number): number | null {
  if (hex(d, 0, 16) !== CLASS.beamSegment) return p + 0x51 <= end && d[p + 0x50] !== 0 ? attrAt(d, p + 0x4a, end) : null;
  if (p + 0x71 > end) return null;
  const faces = [0, 1, 2, 3].filter((k) => d[p + 0x6d + k] !== 0);
  return faces.length > 1 ? attrAt(d, p + 0x55 + 6 * faces[0], end) : null;
}

function readSegment(guid: string, byGuid: ReadonlyMap<string, ArchicadObject>, problems: Record<string, number>): AssemblySegment | null {
  const o = byGuid.get(guid);
  if (!o) return null;
  // Archicad 22's beam and column segments (classes found only in 22) keep their hatches in their own data, with no
  // frame, no shape and no profile link: their section is that profile, its number not located
  const cls = hex(o.data, 0, 16);
  if (cls === SEGMENT_22_BEAM || cls === SEGMENT_22_COLUMN) {
    const parts = segmentProfileParts22(o.data);
    return { guid, section: parts.length ? { kind: "profile", profileObject: null, profile: null, parts } : null, bounds: null, material: null, surface: null };
  }
  const f = frameOf(o.data);
  if (!f) {
    bump(problems, hex(o.data, 0, 16));
    return null;
  }
  const links = linksOf(o.data);
  const { material, surface } = segmentAttributes(o.data, f);
  const shapeGuid = linked(links, LINK.shape)[0];
  const shape = shapeGuid ? byGuid.get(shapeGuid) : undefined;
  let section: Section | null = null;
  let bounds: AssemblySegment["bounds"] = null;
  if (shape) {
    const cls = hex(shape.data, 0, 16);
    const sf = frameOf(shape.data);
    if ((cls === CLASS.rectShape || cls === CLASS.circleShape) && sf) {
      let p = sf.at + (sf.version === 29 ? 12 : 0);
      if (u16(shape.data, p + 4) !== 1 && sf.version === 29) p = sf.at;
      if (p + 22 <= sf.end && u16(shape.data, p + 4) === 1) {
        const width = f64(shape.data, p + 6);
        const height = f64(shape.data, p + 14);
        if (finite(width, height)) section = cls === CLASS.circleShape ? { kind: "circular", diameter: width } : { kind: "rectangular", width, height };
        // the contour cache: 01 24 6d 6d ("$mm"), then the bounding box
        for (let k = p + 22; k + 36 <= Math.min(sf.end, p + 120); k++) {
          if (shape.data[k] !== 0x01 || shape.data[k + 1] !== 0x24 || shape.data[k + 2] !== 0x6d || shape.data[k + 3] !== 0x6d) continue;
          const b = [0, 1, 2, 3].map((i) => f64(shape.data, k + 4 + 8 * i));
          if (finite(...b)) bounds = { minX: b[0], minY: b[1], maxX: b[2], maxY: b[3] };
          break;
        }
      }
      if (!section) bump(problems, cls);
    } else if (cls === CLASS.profiledShape) {
      const po = linked(linksOf(shape.data), LINK.profile)[0] ?? null;
      const prof = po ? byGuid.get(po) : undefined;
      let profile: number | null = null;
      if (prof && prof.data.length > 53 && u16(prof.data, 47) === 1) {
        const v = i32(prof.data, 49);
        if (v >= 0 && v < 1 << 20) profile = v;
      }
      section = { kind: "profile", profileObject: po, profile, parts: prof ? segmentProfileParts(prof.data) : [] };
    }
  }
  return { guid, section, bounds, material, surface };
}

/**
 * The ID of an Archicad 22 beam or column: the UTF-16 string at +35 (its 01 00 and u32 count, as a wall's header has
 * it), or "" when the count is 0 (the beams). Layer and story are as in every header (u16 at +1, i16 at +3).
 */
function id22(d: Uint8Array, at: number, to: number): { id: string; layer: number; story: number } | null {
  if (at + 41 > to || u16(d, at + 35) !== 1) return null;
  const s = utf16At(d, at + 35);
  if (!s || s.end > to || s.text.length > 1000) return null;
  return { id: s.text, layer: u16(d, at + 1), story: (u16(d, at + 3) << 16) >> 16 };
}

/**
 * An Archicad 22 beam (2026-12-21, a public Archicad 22 save against its 26 twin, the 11 beams by GUID): the 25 reader's
 * geometry fields at E+9 (level), E+0x11 and E+0x19 (begin), E+0x21 and E+0x29 (end), E+0x31 (arc) and E+0x61 (slant),
 * with E = the class data start + 82 (the level, begin and end match 26 in all 11 beams at that E). Its ID is the
 * empty string at +35 in every beam; the 3D cache (the anchor and the axis) is not located in 22, so the axis is null
 * and the anchor the middle (4, as all 11 of its 26 twin's). Its segments read as in 25 (their attribute references are not located in 22 either).
 */
function readBeam22(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>, problems: Record<string, number>, f: Frame): Beam | null {
  const d = o.data;
  const hdr = id22(d, f.at, f.end);
  const e = f.at + 82;
  if (!hdr || e + 0x69 > f.end) return null;
  const level = f64(d, e + 9);
  const begin = { x: f64(d, e + 0x11), y: f64(d, e + 0x19) };
  const end = { x: f64(d, e + 0x21), y: f64(d, e + 0x29) };
  const arc = f64(d, e + 0x31);
  const slant = f64(d, e + 0x61);
  if (!finite(level, begin.x, begin.y, end.x, end.y, arc, slant)) return null;
  const links = linksOf(d);
  const segments: AssemblySegment[] = [];
  for (const g of linked(links, LINK22_SEGMENT)) {
    const s = readSegment(g, byGuid, problems);
    if (s) segments.push(s);
  }
  return {
    guid: o.guid,
    story: hdr.story,
    layer: hdr.layer,
    id: hdr.id,
    floor: floorOf(links),
    begin,
    end,
    level,
    slant,
    arc,
    anchor: 4,
    mirrored: false,
    axis: null,
    segments,
  };
}

function readBeam(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>, problems: Record<string, number>): Beam | null {
  const d = o.data;
  const f = frameOf(d);
  if (f?.version === 22) return readBeam22(o, byGuid, problems, f);
  const start = f && elementStart(d, f, true);
  if (!f || !start || start.anchor === null) return null;
  const h = headerAt(d, start.header, f.end, f.version, 3);
  if (!h || h.end + 0x69 > f.end) return null;
  const e = h.end;
  const level = f64(d, e + 9);
  const begin = { x: f64(d, e + 0x11), y: f64(d, e + 0x19) };
  const end = { x: f64(d, e + 0x21), y: f64(d, e + 0x29) };
  const arc = f64(d, e + 0x31);
  const slant = f64(d, e + 0x61);
  if (!finite(level, begin.x, begin.y, end.x, end.y, arc, slant)) return null;
  const anchor = i32(d, start.anchor);
  const pts = cachePoints(d, start.anchor, h.end);
  const links = linksOf(d);
  const segments: AssemblySegment[] = [];
  for (const g of linked(links, LINK.beamSegment)) {
    const s = readSegment(g, byGuid, problems);
    if (s) segments.push(s);
  }
  return {
    guid: o.guid,
    story: h.story,
    layer: h.layer,
    id: h.id,
    floor: floorOf(links),
    begin,
    end,
    level,
    slant,
    arc,
    anchor,
    mirrored: d[e + 0x5f] !== 0,
    // the cache's middle line, whose shift up or down is the wrong way round
    axis: pts ? { begin: { ...pts[2], z: 2 * pts[0].z - pts[2].z }, end: { ...pts[3], z: 2 * pts[1].z - pts[3].z } } : null,
    segments,
  };
}

/**
 * An Archicad 22 column (a public Archicad 22 save against its 26 twin: the 2 columns both files have, by GUID; the other 10 of 22's 12
 * are not in 26 at all). The header is a wall's (the ID at +35, "!!" in all 12; layer 403, story 0). The class data after
 * it, at E = class data start + 97 (the top offset at E+4, as 26's +4, is -4.1 in both twins; the stored height at E+0xc,
 * the bottom offset at E+0x14, the slant direction at E+0x1c), are 25's fields moved: origin at E+0x2c and E+0x34 (26's
 * +0x24, +0x2c), slant at E+0x5f (26's +0x4f). Its rotation (0 in both twins) is not located in 22, so it reads as 0.
 * The 3D cache is not located, so the axis and height are null, and the anchor the middle (4, as both twins').
 */
function readColumn22(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>, problems: Record<string, number>, f: Frame): Column | null {
  const d = o.data;
  const hdr = id22(d, f.at, f.end);
  const e = f.at + 97;
  if (!hdr || e + 0x67 > f.end) return null;
  const topOffset = f64(d, e + 4);
  const storedHeight = f64(d, e + 0xc);
  const bottomOffset = f64(d, e + 0x14);
  const slantDirection = f64(d, e + 0x1c);
  const origin = { x: f64(d, e + 0x2c), y: f64(d, e + 0x34) };
  const slant = f64(d, e + 0x5f);
  if (!finite(topOffset, storedHeight, bottomOffset, slantDirection, origin.x, origin.y, slant)) return null;
  const links = linksOf(d);
  const segments: AssemblySegment[] = [];
  for (const g of linked(links, LINK22_SEGMENT)) {
    const s = readSegment(g, byGuid, problems);
    if (s) segments.push(s);
  }
  return {
    guid: o.guid,
    story: hdr.story,
    layer: hdr.layer,
    id: hdr.id,
    floor: floorOf(links),
    origin,
    bottomOffset,
    topOffset,
    topFloor: indirectFloor(links, LINK.columnTop, byGuid),
    storedHeight,
    height: null,
    rotation: 0,
    slant,
    slantDirection,
    axis: null,
    anchor: 4,
    mirrored: false,
    segments,
  };
}

function readColumn(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>, problems: Record<string, number>): Column | null {
  const d = o.data;
  const f = frameOf(d);
  if (f?.version === 21) return readColumn21(o, byGuid);
  if (f?.version === 22) return readColumn22(o, byGuid, problems, f);
  const start = f && elementStart(d, f, true);
  if (!f || !start || start.anchor === null) return null;
  const h = headerAt(d, start.header, f.end, f.version, 3);
  if (!h || h.end + 0x5f > f.end) return null;
  const e = h.end;
  const topOffset = f64(d, e + 4);
  const storedHeight = f64(d, e + 0xc);
  const bottomOffset = f64(d, e + 0x14);
  const slantDirection = f64(d, e + 0x1c);
  const origin = { x: f64(d, e + 0x24), y: f64(d, e + 0x2c) };
  const slant = f64(d, e + 0x4f);
  const rotation = f64(d, e + 0x57);
  if (!finite(topOffset, storedHeight, bottomOffset, slantDirection, origin.x, origin.y, slant, rotation)) return null;
  const pts = cachePoints(d, start.anchor, h.end);
  const links = linksOf(d);
  const segments: AssemblySegment[] = [];
  for (const g of linked(links, LINK.columnSegment)) {
    const s = readSegment(g, byGuid, problems);
    if (s) segments.push(s);
  }
  return {
    guid: o.guid,
    story: h.story,
    layer: h.layer,
    id: h.id,
    floor: floorOf(links),
    origin,
    bottomOffset,
    topOffset,
    topFloor: indirectFloor(links, LINK.columnTop, byGuid),
    storedHeight,
    height: pts ? Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y, pts[1].z - pts[0].z) : null,
    rotation,
    slant,
    slantDirection,
    axis: pts ? { begin: pts[2], end: pts[3] } : null,
    anchor: i32(d, start.anchor),
    mirrored: d[e + 0x4d] !== 0,
    segments,
  };
}

/**
 * An Archicad 21 column (the eight columns of a public Archicad 21 archive, 2026-12-07). Its element header is a
 * wall's (construction.ts, header21: the two lists, then the one ID). After the ID, Archicad 25's column fields
 * sit 84 bytes further on for the top offset (E+0x58), the stored height (E+0x60), the bottom offset (E+0x68) and
 * the slant direction (E+0x70); the origin is at E+0x80 and E+0x88, and the slant (π/2 upright in all eight) at
 * E+0xb3. The cached 3D box (x0, y0, x1, y1, z0, z1 at E+0xcc) gives the section: a 0.24 m square in all eight,
 * with z from the bottom offset to the top (-1.5 to 3.3 m). Its section is that box, since the file has no
 * column segment. Not located: the axis rotation (read as 0; the columns stand unturned in the file) and a
 * column's lean, which needs its axis.
 */
function readColumn21(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>): Column | null {
  const d = o.data;
  const h = construction.headerOf(d, true);
  const E = h.end;
  if (E + 0xf4 + 8 > h.frame.end) return null;
  const topOffset = f64(d, E + 0x58);
  const storedHeight = f64(d, E + 0x60);
  const bottomOffset = f64(d, E + 0x68);
  const slantDirection = f64(d, E + 0x70);
  const origin = { x: f64(d, E + 0x80), y: f64(d, E + 0x88) };
  const slant = f64(d, E + 0xb3);
  const box = [0xcc, 0xd4, 0xdc, 0xe4, 0xec, 0xf4].map((k) => f64(d, E + k));
  if (!finite(topOffset, storedHeight, bottomOffset, slantDirection, origin.x, origin.y, slant, ...box)) return null;
  const width = box[2] - box[0];
  const depth = box[3] - box[1];
  const links = linksOf(d);
  const segments: AssemblySegment[] =
    width > 0 && depth > 0
      ? [{ guid: "", section: { kind: "rectangular", width, height: depth }, bounds: null, material: null, surface: null }]
      : [];
  return {
    guid: o.guid,
    story: h.story,
    layer: h.layer,
    id: h.id,
    floor: floorOf(links),
    origin,
    bottomOffset,
    topOffset,
    topFloor: indirectFloor(links, LINK.columnTop, byGuid),
    storedHeight,
    height: null,
    rotation: 0,
    slant,
    slantDirection,
    axis: null,
    anchor: 4,
    mirrored: false,
    segments,
  };
}

// ---- curtain walls -----------------------------------------------------------------------------

/**
 * An Archicad 21 curtain wall segment (2026-12-08): no header is read, its reference line is the two points
 * at bytes 90 (x) and 98 (y) and 114 and 122 (the end), with no z stored (taken as the ground storey's 0).
 * Four of the archive's eight segments have a line; the other four are all zeros and are refused.
 */
function readCWSegment21(o: ArchicadObject): CWSegment | null {
  const d = o.data;
  if (d.length < 130) return null;
  const begin = { x: f64(d, 90), y: f64(d, 98), z: 0 };
  const end = { x: f64(d, 114), y: f64(d, 122), z: 0 };
  if (!finite(begin.x, begin.y, end.x, end.y)) return null;
  if (begin.x === end.x && begin.y === end.y) return null;
  return { guid: o.guid, begin, end };
}

function readCWSegment(o: ArchicadObject): CWSegment | null {
  const d = o.data;
  const f = frameOfCurtain(d);
  if (f?.version === 21) return readCWSegment21(o);
  const start = f && elementStart(d, f, false);
  if (!f || !start) return null;
  // the sub-element header (no strings), a byte, its ID (01 00, a u32 length and UTF-16; empty in most), 7 bytes, then the
  // reference line's two 3D points
  const h = headerAt(d, start.header, f.end, f.version, 0);
  if (!h || h.end + 14 + 48 > f.end) return null;
  const id = u16(d, h.end + 1) === 1 ? 2 * u32(d, h.end + 3) : 0;
  const line = h.end + 14 + id;
  if (line + 48 > f.end) return null;
  const begin = pt3(d, line);
  const end = pt3(d, line + 24);
  if (!finite(begin.x, begin.y, begin.z, end.x, end.y, end.z)) return null;
  return { guid: o.guid, begin, end };
}

interface FrameBox {
  readonly bounds: Box3;
  readonly body: boolean;
  /** as stored, its front to the left: how far behind the axis (below 0) and in front of it; sectionAbout sets it on its own side */
  readonly section: CWFrame["section"];
  readonly curtain21: boolean;
}

/**
 * The tail of a frame's first section: section block, u32 kind, the box, 01 (see the header comment). In
 * Archicad 21 (2026-12-08) the same offsets hold for the section and the box, but the kind word is 1 on
 * every frame of the archive (0 never seen), so a frame counts as a body (each one has an extent across).
 * The two depths are the distances from the reference line to the back and the front face (0.015 and
 * 0.115 m in a Villa Patio louvre, whose box is 0.13 m deep; 0.285 and 0.115 in its last one, 0.4 m).
 */
function frameBox(d: Uint8Array): FrameBox | null {
  const f = frameOfCurtain(d);
  if (!f || f.end - 103 < f.at) return null;
  const b = [0, 1, 2, 3, 4, 5].map((i) => f64(d, f.end - 49 + 8 * i));
  if (!finite(...b) || b[0] > b[2] || b[1] > b[3] || b[4] > b[5]) return null;
  const s = [0, 1, 2, 3].map((i) => f64(d, f.end - 103 + 8 * i));
  const ok = s.every((x) => Number.isFinite(x) && Math.abs(x) <= 5) && s[0] + s[1] > 0;
  const curtain21 = f.version === 21;
  return {
    bounds: { min: { x: b[0], y: b[1], z: b[4] }, max: { x: b[2], y: b[3], z: b[5] } },
    body: curtain21 ? u32(d, f.end - 59) !== 0 : u32(d, f.end - 59) === 3,
    section: ok ? { width: s[0] + s[1], depthFrom: -s[2], depthTo: s[3] } : null,
    curtain21,
  };
}

type Line3 = { readonly begin: Point3; readonly end: Point3 };

const sub = (a: Point3, b: Point3): Point3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Point3, b: Point3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Point3, b: Point3): Point3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const along3 = (p: Point3, e: Point3, t: number): Point3 => ({ x: p.x + e.x * t, y: p.y + e.y * t, z: p.z + e.z * t });
function unit(a: Point3): Point3 | null {
  const l = Math.hypot(a.x, a.y, a.z);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l, z: a.z / l } : null;
}

/** The segment whose plan line is nearest to a point in plan. */
function nearestSegment(segments: readonly CWSegment[], c: Point2): CWSegment | null {
  let best: CWSegment | null = null;
  let bestD = Infinity;
  for (const s of segments) {
    const len = Math.hypot(s.end.x - s.begin.x, s.end.y - s.begin.y);
    const dir = len > 1e-9 ? { x: (s.end.x - s.begin.x) / len, y: (s.end.y - s.begin.y) / len } : { x: 1, y: 0 };
    const t = (c.x - s.begin.x) * dir.x + (c.y - s.begin.y) * dir.y;
    const off = Math.abs(-(c.x - s.begin.x) * dir.y + (c.y - s.begin.y) * dir.x);
    const outside = t < 0 ? -t : t > len ? t - len : 0;
    const dist = Math.hypot(off, outside);
    if (dist < bestD) (bestD = dist), (best = s);
  }
  return best;
}

const centre = (b: Box3): Point3 => ({ x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 });

/** A segment's frame plane: u along the segment, v across it (up a vertical wall, along the slope of a sloped one), n its normal, at depth `at` along n. */
interface Plane {
  readonly u: Point3;
  readonly v: Point3;
  readonly n: Point3;
  readonly at: number;
}

/**
 * The plane a segment's frames lie in: u is the segment's direction, v the direction across it in
 * which the frames' box centres spread most (vertical for an upright curtain wall, sloped or flat
 * for a slanted one; vertical when they don't spread or lean less than 2°), at the centres' mean
 * depth, taken from the axis-line boxes when there are any (a body box's centre sits off the
 * plane by the frame's depth). An upright segment whose frames are all bodies has its plane on its
 * reference line, where the axis lines of every other one are.
 */
function framePlane(seg: CWSegment | null, frames: readonly FrameBox[]): Plane {
  const u = (seg && unit(sub(seg.end, seg.begin))) ?? { x: 1, y: 0, z: 0 };
  const e1 = unit({ x: -u.x * u.z, y: -u.y * u.z, z: 1 - u.z * u.z }) ?? { x: 0, y: 1, z: 0 };
  const e2 = cross(u, e1);
  const pts = frames.map((f) => centre(f.bounds));
  let v = e1;
  if (pts.length > 1) {
    const a = pts.map((p) => dot(p, e1));
    const b = pts.map((p) => dot(p, e2));
    const ma = a.reduce((s, x) => s + x, 0) / a.length;
    const mb = b.reduce((s, x) => s + x, 0) / b.length;
    let saa = 0;
    let sbb = 0;
    let sab = 0;
    for (let i = 0; i < a.length; i++) {
      saa += (a[i] - ma) ** 2;
      sbb += (b[i] - mb) ** 2;
      sab += (a[i] - ma) * (b[i] - mb);
    }
    if (saa + sbb > 1e-6 * pts.length) {
      const t = Math.atan2(2 * sab, saa - sbb) / 2;
      if (Math.abs(t) > (2 * Math.PI) / 180) v = { x: e1.x * Math.cos(t) + e2.x * Math.sin(t), y: e1.y * Math.cos(t) + e2.y * Math.sin(t), z: e1.z * Math.cos(t) + e2.z * Math.sin(t) };
    }
  }
  const n = cross(u, v);
  const lines = frames.filter((f) => !f.body).map((f) => centre(f.bounds));
  if (!lines.length && seg && n.z === 0) return { u, v, n, at: dot(seg.begin, n) };
  const depth = lines.length ? lines : pts;
  const at = depth.length ? depth.reduce((s, p) => s + dot(p, n), 0) / depth.length : 0;
  return { u, v, n, at };
}

/**
 * A frame's axis from its box, in its segment's frame plane. A frame along u or v has a box whose
 * extents are its length times |u| or |v| (plus its section): the better fit gives the direction
 * and length, through the box's centre. A frame that fits neither is sloped in the plane: it lies
 * along one of the box's diagonals, the ones closest to the plane; when two are (a box with an
 * extent of zero along a world axis can't tell them apart) both are returned, to be told apart by
 * the frames around. Every axis is put on the plane.
 */
function frameAxes(b: FrameBox, p: Plane): Line3[] {
  const e = sub(b.bounds.max, b.bounds.min);
  const c = centre(b.bounds);
  const onPlane = (q: Point3): Point3 => along3(q, p.n, p.at - dot(q, p.n));
  const fit = (dir: Point3): { dir: Point3; length: number; miss: number } => {
    const a = { x: Math.abs(dir.x), y: Math.abs(dir.y), z: Math.abs(dir.z) };
    const length = dot(e, a);
    return { dir, length, miss: Math.hypot(e.x - a.x * length, e.y - a.y * length, e.z - a.z * length) };
  };
  const fu = fit(p.u);
  const fv = fit(p.v);
  const best = fu.miss <= fv.miss ? fu : fv;
  const slack = (b.section ? b.section.width + Math.abs(b.section.depthTo - b.section.depthFrom) : 0) * 1.5 + 0.02;
  const line = (dir: Point3, length: number): Line3 => ({ begin: onPlane(along3(c, dir, -length / 2)), end: onPlane(along3(c, dir, length / 2)) });
  if (b.body && b.section && p.n.z === 0 && p.u.z === 0) {
    // a body on an upright segment: its box's height is its own width when it is level, its run along the segment when it
    // is upright; its depth, which can be many times the width, has no say in either
    const { run } = acrossAndAlong(b, p.n);
    const level = Math.abs(e.z - b.section.width);
    const upright = Math.abs(run - b.section.width);
    if (Math.min(level, upright) <= b.section.width / 2 + 0.02) return [level <= upright ? line(p.u, run) : line({ x: 0, y: 0, z: 1 }, e.z)];
  } else if (best.miss <= slack) return [line(best.dir, best.length)];
  // a body box is the axis's box grown by the section across it (in the plane) and through the depth
  const width = b.section?.width ?? 0;
  const depth = b.section ? Math.abs(b.section.depthTo - b.section.depthFrom) : 0;
  const diagonals: { d: Point3; off: number }[] = [];
  for (const sx of [1, -1])
    for (const sy of [1, -1]) {
      const d0 = unit({ x: sx * e.x, y: sy * e.y, z: e.z });
      if (!d0) continue;
      const across = unit(cross(p.n, d0)) ?? { x: 0, y: 0, z: 0 };
      const shrink = (k: "x" | "y" | "z"): number => Math.max(0, e[k] - width * Math.abs(across[k]) - depth * Math.abs(p.n[k]));
      const d = { x: sx * shrink("x"), y: sy * shrink("y"), z: shrink("z") };
      const ud = unit(d);
      if (ud && !diagonals.some((q) => Math.abs(Math.abs(dot(unit(q.d)!, ud)) - 1) < 1e-9)) diagonals.push({ d, off: Math.abs(dot(ud, p.n)) });
    }
  diagonals.sort((q, r) => q.off - r.off);
  const keep = diagonals.filter((q) => q.off <= diagonals[0].off + 0.05).slice(0, 2);
  return keep.map((q) => ({ begin: onPlane(along3(c, q.d, -0.5)), end: onPlane(along3(c, q.d, 0.5)) }));
}

/**
 * A body box's depth across an upright segment and its run along it, `n` the segment's normal. A box is square to the
 * world, so on a segment turned in plan its two sides mix the two: they are told apart, but for a segment within 3
 * degrees of 45, whose depth is taken from the frame's section.
 */
function acrossAndAlong(b: FrameBox, n: Point2): { depth: number; run: number } {
  const x = b.bounds.max.x - b.bounds.min.x;
  const y = b.bounds.max.y - b.bounds.min.y;
  const nx = Math.abs(n.x);
  const ny = Math.abs(n.y);
  const turn = nx * nx - ny * ny;
  if (Math.abs(turn) >= 0.1) return { depth: (x * nx - y * ny) / turn, run: (y * nx - x * ny) / turn };
  const depth = b.section ? b.section.depthTo - b.section.depthFrom : 0;
  return { depth, run: Math.max(0, x - nx * depth) * ny + Math.max(0, y - ny * depth) * nx };
}

/**
 * A frame's section where its body stands: the box's depth across its segment's upright plane, as distances from the axis
 * along the normal to the segment's left (the one building.ts uses). The box is the frame's body, so this is right whichever
 * side the front is on, and for a frame whose part is deeper than its section (a glazing bar with its clamps). An axis
 * line's box has no depth and a leaning or level plane mixes it with the height: there the section stays as stored, on the
 * side `flipped` says. An Archicad 21 frame with no segment has none.
 */
function sectionAbout(b: FrameBox, p: Plane, axis: Line3, seg: CWSegment | undefined, flipped: boolean): CWFrame["section"] {
  if (!b.section || (b.curtain21 && !seg)) return null;
  const { width, depthFrom, depthTo } = b.section;
  if (!b.body || !seg || p.n.z !== 0) return flipped ? { width, depthFrom: -depthTo, depthTo: -depthFrom } : b.section;
  // the plane's normal is to the segment's right
  const n = { x: -p.n.x, y: -p.n.y };
  const { depth } = acrossAndAlong(b, n);
  const c = centre(b.bounds);
  const middle = n.x * (c.x - axis.begin.x) + n.y * (c.y - axis.begin.y);
  return { width, depthFrom: middle - depth / 2, depthTo: middle + depth / 2 };
}

/** Distance from a point to a line segment. */
function toSegment(p: Point3, l: Line3): number {
  const d = sub(l.end, l.begin);
  const dd = dot(d, d);
  const t = dd > 0 ? Math.max(0, Math.min(1, dot(sub(p, l.begin), d) / dd)) : 0;
  const q = along3(l.begin, d, t);
  return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
}

/** The GUIDs an object's first section lists (06 00 + GUID). */
function listedGuids(d: Uint8Array): string[] {
  const f = frameOfCurtain(d);
  if (!f) return [];
  const out: string[] = [];
  for (let p = f.at; p + 18 <= f.end; p++) if (d[p] === 6 && d[p + 1] === 0) out.push(hex(d, p + 2, 16));
  return out;
}

/** Where two frame axes meet: the midpoint of their lines' closest points within `tol` of both; for (nearly) parallel ones that continue each other, between their touching ends. */
function meet(a: Line3, b: Line3, tol: number): Point3 | null {
  const u = { x: a.end.x - a.begin.x, y: a.end.y - a.begin.y, z: a.end.z - a.begin.z };
  const v = { x: b.end.x - b.begin.x, y: b.end.y - b.begin.y, z: b.end.z - b.begin.z };
  const w = { x: a.begin.x - b.begin.x, y: a.begin.y - b.begin.y, z: a.begin.z - b.begin.z };
  const uu = dot(u, u);
  const uv = dot(u, v);
  const vv = dot(v, v);
  const uw = dot(u, w);
  const vw = dot(v, w);
  const den = uu * vv - uv * uv;
  if (uu < 1e-12 || vv < 1e-12) return null;
  if (den < 0.0025 * uu * vv) {
    // (nearly) parallel: a corner only where one continues the other, end to end
    let best: [Point3, Point3, Point3, Point3] | null = null;
    let bestGap = Infinity;
    for (const [pa, qa] of [[a.end, a.begin], [a.begin, a.end]] as const)
      for (const [pb, qb] of [[b.begin, b.end], [b.end, b.begin]] as const) {
        const g = Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
        if (g < bestGap) (bestGap = g), (best = [pa, qa, pb, qb]);
      }
    if (!best || bestGap > tol || dot(sub(best[0], best[1]), sub(best[3], best[2])) <= 0) return null;
    return { x: (best[0].x + best[2].x) / 2, y: (best[0].y + best[2].y) / 2, z: (best[0].z + best[2].z) / 2 };
  }
  const s = (uv * vw - vv * uw) / den;
  const t = (uu * vw - uv * uw) / den;
  const lu = Math.sqrt(uu);
  const lv = Math.sqrt(vv);
  if (s * lu < -tol || (s - 1) * lu > tol || t * lv < -tol || (t - 1) * lv > tol) return null;
  const p = { x: a.begin.x + s * u.x, y: a.begin.y + s * u.y, z: a.begin.z + s * u.z };
  const q = { x: b.begin.x + t * v.x, y: b.begin.y + t * v.y, z: b.begin.z + t * v.z };
  if (Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > tol) return null;
  return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 };
}

/** Frames that continue one another on one line (a side split in several frames) joined into one. */
function joinCollinear(lines: readonly Line3[], tol: number): Line3[] {
  const out = [...lines];
  for (let joined = true; joined; ) {
    joined = false;
    for (let i = 0; i < out.length && !joined; i++)
      for (let j = i + 1; j < out.length && !joined; j++) {
        const a = out[i];
        const b = out[j];
        const u = sub(a.end, a.begin);
        const lu = Math.sqrt(dot(u, u));
        if (lu < 1e-9) continue;
        const e = { x: u.x / lu, y: u.y / lu, z: u.z / lu };
        // b's ends on a's line, and how far along it
        const off = (p: Point3): number => {
          const w = sub(p, a.begin);
          const t = dot(w, e);
          return Math.hypot(w.x - e.x * t, w.y - e.y * t, w.z - e.z * t);
        };
        if (off(b.begin) > 1e-3 || off(b.end) > 1e-3) continue;
        const tb0 = dot(sub(b.begin, a.begin), e);
        const tb1 = dot(sub(b.end, a.begin), e);
        if (Math.min(tb0, tb1) > lu + tol || Math.max(tb0, tb1) < -tol) continue;
        const t0 = Math.min(0, tb0, tb1);
        const t1 = Math.max(lu, tb0, tb1);
        const at = (t: number): Point3 => ({ x: a.begin.x + e.x * t, y: a.begin.y + e.y * t, z: a.begin.z + e.z * t });
        out[i] = { begin: at(t0), end: at(t1) };
        out.splice(j, 1);
        joined = true;
      }
  }
  return out;
}

/**
 * A panel's outline from the axes of the frames around it: frames on one line joined, corners
 * where two of them meet, walked frame to frame (each joins the two corners farthest apart on it).
 * Null when they don't close one loop.
 */
function panelPolygon(frameAxes: readonly Line3[], tol: number): Point3[] | null {
  const axes = joinCollinear(frameAxes, tol);
  const corners: Point3[] = [];
  const on: number[][] = axes.map(() => []);
  const near = (a: Point3, b: Point3): boolean => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-3;
  for (let i = 0; i < axes.length; i++)
    for (let j = i + 1; j < axes.length; j++) {
      const m = meet(axes[i], axes[j], tol);
      if (!m) continue;
      let k = corners.findIndex((c) => near(c, m));
      if (k < 0) k = corners.push(m) - 1;
      if (!on[i].includes(k)) on[i].push(k);
      if (!on[j].includes(k)) on[j].push(k);
    }
  // each frame is an edge between its two extreme corners
  const edges: [number, number][] = [];
  for (let i = 0; i < axes.length; i++) {
    if (on[i].length < 2) continue;
    const a = axes[i];
    const u = { x: a.end.x - a.begin.x, y: a.end.y - a.begin.y, z: a.end.z - a.begin.z };
    const t = (k: number): number => (corners[k].x - a.begin.x) * u.x + (corners[k].y - a.begin.y) * u.y + (corners[k].z - a.begin.z) * u.z;
    const sorted = [...on[i]].sort((p, q) => t(p) - t(q));
    edges.push([sorted[0], sorted[sorted.length - 1]]);
  }
  if (edges.length < 3) return null;
  const loop: number[] = [edges[0][0]];
  const used = new Set<number>([0]);
  let at = edges[0][1];
  while (at !== loop[0]) {
    loop.push(at);
    const next = edges.findIndex((e, i) => !used.has(i) && (e[0] === at || e[1] === at));
    if (next < 0 || loop.length > edges.length) return null;
    used.add(next);
    at = edges[next][0] === at ? edges[next][1] : edges[next][0];
  }
  return loop.length >= 3 ? loop.map((k) => corners[k]) : null;
}

function readCurtainWall(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>, problems: Record<string, number>): CurtainWall | null {
  const d = o.data;
  const f = frameOfCurtain(d);
  if (!f) return null;
  // Archicad 21's header is read where its chain ends (construction.ts, curtainHeader21); the others' follows an element block
  let h: { layer: number; story: number; id: string; end: number } | null;
  if (f.version === 21) h = construction.curtainHeader21(d, f.at);
  else {
    const start = elementStart(d, f, false);
    h = start ? headerAt(d, start.header, f.end, f.version, 1) : null;
  }
  if (!h) return null;
  // after the ID: a u32, an f64 and which side of its reference line its front is on
  const flipped = f.version !== 21 && h.end + 12 < f.end && d[h.end + 12] === 1;
  const links = linksOf(d);
  const segments: CWSegment[] = [];
  for (const g of linked(links, LINK.cwSegments)) {
    const so = byGuid.get(g);
    const s = so ? readCWSegment(so) : null;
    if (s) segments.push(s);
    else bump(problems, CLASS.cwSegment);
  }
  const segmentBy = new Map(segments.map((s) => [s.guid, s]));
  // frames and what each panel lists (its frames and segments)
  const boxes = new Map<string, { o: ArchicadObject; box: FrameBox }>();
  for (const g of linked(links, LINK.cwFrames)) {
    const fo = byGuid.get(g);
    const box = fo ? frameBox(fo.data) : null;
    if (fo && box) boxes.set(g, { o: fo, box });
    else bump(problems, CLASS.cwFrame);
  }
  const panelLists: { g: string; o: ArchicadObject; listed: string[] }[] = [];
  for (const g of linked(links, LINK.cwPanels)) {
    const po = byGuid.get(g);
    if (po) panelLists.push({ g, o: po, listed: listedGuids(po.data) });
    else bump(problems, CLASS.cwPanel);
  }
  // a frame's segment: the one segment of a panel it bounds, else the nearest in plan
  const frameSegment = new Map<string, CWSegment>();
  for (const p of panelLists) {
    const segs = p.listed.filter((x) => segmentBy.has(x));
    if (segs.length !== 1) continue;
    for (const x of p.listed) if (boxes.has(x) && !frameSegment.has(x)) frameSegment.set(x, segmentBy.get(segs[0])!);
  }
  for (const [g, { box }] of boxes) {
    if (frameSegment.has(g)) continue;
    const s = nearestSegment(segments, { x: (box.bounds.min.x + box.bounds.max.x) / 2, y: (box.bounds.min.y + box.bounds.max.y) / 2 });
    if (s) frameSegment.set(g, s);
  }
  // each segment's frame plane, the frames' axes in it, sloped ones told apart by where their ends land
  const planes = new Map<string | null, Plane>();
  const planeOf = (s: CWSegment | undefined): Plane => {
    const key = s?.guid ?? null;
    let p = planes.get(key);
    if (!p) {
      const own = [...boxes].filter(([g]) => (frameSegment.get(g)?.guid ?? null) === key).map(([, b]) => b.box);
      planes.set(key, (p = framePlane(s ?? null, own)));
    }
    return p;
  };
  let size = 0;
  for (const { box } of boxes.values()) if (box.section) size = Math.max(size, box.section.width, Math.abs(box.section.depthTo - box.section.depthFrom));
  const tol = Math.max(0.02, size);
  const candidates = new Map<string, Line3[]>();
  for (const [g, { box }] of boxes) candidates.set(g, frameAxes(box, planeOf(frameSegment.get(g))));
  const straight = [...candidates].filter(([, c]) => c.length === 1).map(([g, c]) => ({ g, l: c[0] }));
  const axes = new Map<string, Line3>();
  for (const [g, c] of candidates) {
    if (c.length === 1) {
      axes.set(g, c[0]);
      continue;
    }
    const seg = frameSegment.get(g)?.guid;
    const near = straight.filter((x) => frameSegment.get(x.g)?.guid === seg);
    // the candidate whose ends land on other frames' ends (else on other frames)
    const gap = (q: Point3, r: Point3): number => Math.hypot(q.x - r.x, q.y - r.y, q.z - r.z);
    const score = (l: Line3, ends: boolean): number => {
      let a = Infinity;
      let b = Infinity;
      for (const x of near)
        if (ends) (a = Math.min(a, gap(l.begin, x.l.begin), gap(l.begin, x.l.end))), (b = Math.min(b, gap(l.end, x.l.begin), gap(l.end, x.l.end)));
        else (a = Math.min(a, toSegment(l.begin, x.l))), (b = Math.min(b, toSegment(l.end, x.l)));
      return a + b;
    };
    const e0 = score(c[0], true);
    const e1 = score(c[1], true);
    const pick = Math.abs(e0 - e1) > tol / 2 ? e0 < e1 : score(c[0], false) <= score(c[1], false);
    axes.set(g, pick ? c[0] : c[1]);
  }
  const frames: CWFrame[] = [];
  for (const [g, { o: fo, box }] of boxes)
    frames.push({
      guid: g,
      template: linked(linksOf(fo.data), LINK.frameTemplate, true)[0] ?? null,
      segment: frameSegment.get(g)?.guid ?? null,
      bounds: box.bounds,
      boundsOfBody: box.body,
      axis: axes.get(g)!,
      // (an Archicad 21 frame with no segment has none, and building.ts draws its box itself)
      section: sectionAbout(box, planeOf(frameSegment.get(g)), axes.get(g)!, frameSegment.get(g), flipped),
    });
  const panels: CWPanel[] = panelLists.map(({ g, o: po, listed }) => {
    const around = listed.filter((x) => axes.has(x));
    return {
      guid: g,
      template: linked(linksOf(po.data), LINK.panelTemplate, true)[0] ?? null,
      frames: around,
      segments: listed.filter((x) => segmentBy.has(x)),
      polygon: panelPolygon(
        around.map((x) => axes.get(x)!),
        tol,
      ),
    };
  });
  return { guid: o.guid, story: h.story, layer: h.layer, id: h.id, floor: floorOf(links), flipped, segments, frames, panels };
}

// ---- stairs and railings -----------------------------------------------------------------------

/** A sort comparator for numbers that never returns NaN: -1, 0 or 1. It orders as a - b does where that is a number, and
 * calls NaN and NaN (or two infinities) equal, which is what V8 does with a NaN from a - b, so the order is the same. */
const byNumber = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);

/** Every object owned (01/11 links) from `root`, through objects of the given classes, by class. */
export function partsOf(root: readonly Link[], byGuid: ReadonlyMap<string, ArchicadObject>, classes: ReadonlySet<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const seen = new Set<string>();
  const queue: string[] = [];
  const push = (links: readonly Link[]): void => {
    for (const l of links) if (l.tag === 0x01 || l.tag === 0x11) for (const t of l.targets) if (!seen.has(t)) (seen.add(t), queue.push(t));
  };
  push(root);
  while (queue.length) {
    const g = queue.shift()!;
    const o = byGuid.get(g);
    if (!o) continue;
    const cls = hex(o.data, 0, 16);
    if (!classes.has(cls)) continue;
    let list = out.get(cls);
    if (!list) out.set(cls, (list = []));
    list.push(g);
    push(linksOf(o.data));
  }
  return out;
}

/** A point followed by a 3x3 rotation (|det| = 1, unit rows; with `plan`, a turn about z only), the first after `from`. */
export function placementAfter(d: Uint8Array, from: number, to: number, plan = false): Placement | null {
  // tried at every byte: its twelve values are read into one array, and the placement made only once found
  const v = PLACEMENT;
  next: for (let p = from; p + 96 <= to; p++) {
    for (let k = 0; k < 12; k++) {
      const x = f64(d, p + 8 * k);
      if (!(Number.isFinite(x) && Math.abs(x) < 1e7)) continue next;
      v[k] = x;
    }
    const det = v[3] * (v[7] * v[11] - v[8] * v[10]) - v[4] * (v[6] * v[11] - v[8] * v[9]) + v[5] * (v[6] * v[10] - v[7] * v[9]);
    if (Math.abs(Math.abs(det) - 1) > 1e-6) continue;
    if (Math.abs(Math.hypot(v[3], v[4], v[5]) - 1) > 1e-6 || Math.abs(Math.hypot(v[6], v[7], v[8]) - 1) > 1e-6 || Math.abs(Math.hypot(v[9], v[10], v[11]) - 1) > 1e-6) continue;
    if (plan && (Math.abs(v[11] - 1) > 1e-9 || Math.abs(v[5]) > 1e-9 || Math.abs(v[8]) > 1e-9)) continue;
    return { origin: { x: v[0], y: v[1], z: v[2] }, matrix: [v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11]] };
  }
  return null;
}

/** placementAfter's twelve values at the byte it tries. */
const PLACEMENT = new Float64Array(12);

const STAIR_PARTS: ReadonlySet<string> = new Set([CLASS.tread, CLASS.riser]);
const RAILING_PARTS: ReadonlySet<string> = new Set([
  CLASS.railingSegment,
  CLASS.railingPattern,
  CLASS.railingPost,
  CLASS.railingPanel,
  CLASS.innerPost,
  CLASS.baluster,
  CLASS.balusterSet,
  CLASS.toprail,
  CLASS.handrail,
  CLASS.rail,
]);

export function stepLines(o: ArchicadObject | undefined): { a: Point2; b: Point2 }[] {
  const out: { a: Point2; b: Point2 }[] = [];
  if (!o) return out;
  const d = o.data;
  const fine = (x: number): boolean => Number.isFinite(x) && Math.abs(x) < 1e7;
  for (let p = 39; p + 36 <= d.length; p++) {
    if (d[p] !== 3 || d[p + 1] !== 0 || d[p + 2] !== 0x3d || d[p + 3] !== 0) continue;
    // the record is the line's box (x min, y min, x max, y max), its point count (2) and, 24 bytes on,
    // its two ends: a line falling from left to right has its ends at the box's other two corners
    const x0 = f64(d, p + 4);
    const y0 = f64(d, p + 12);
    const x1 = f64(d, p + 20);
    const y1 = f64(d, p + 28);
    let ax = x0;
    let ay = y0;
    let bx = x1;
    let by = y1;
    if (u32(d, p + 36) === 2 && p + 96 <= d.length) {
      const ex = f64(d, p + 64);
      const ey = f64(d, p + 72);
      const fx = f64(d, p + 80);
      const fy = f64(d, p + 88);
      // no closure here: one over the loop's variables makes a scope for every byte tried
      const inBox = ex >= x0 - 1e-6 && ex <= x1 + 1e-6 && ey >= y0 - 1e-6 && ey <= y1 + 1e-6 && fx >= x0 - 1e-6 && fx <= x1 + 1e-6 && fy >= y0 - 1e-6 && fy <= y1 + 1e-6;
      if (fine(ex) && fine(ey) && fine(fx) && fine(fy) && inBox) {
        ax = ex;
        ay = ey;
        bx = fx;
        by = fy;
      }
    }
    if (!(fine(ax) && fine(ay) && fine(bx) && fine(by)) || (ax === bx && ay === by)) continue;
    out.push({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
    p += 35;
  }
  return out;
}

/**
 * The scheme's polygons: records 00 01 1f 00, then the polygon's box (x min, y min, x max, y max as
 * f64), its vertex count (u32) and 24 bytes on, the vertices as x,y f64 pairs, closed (the last is the
 * first). Grow's scheme of a U-shaped stair has one per tread from step line to step line, the
 * landing's two halves included, then each tread again split in two along the walking line, and
 * more; a stair's own tread polygons are told apart from the rest by their vertices (treadOutlinesOf).
 */
export function schemePolygons(d: Uint8Array): Point2[][] {
  const out: Point2[][] = [];
  const fine = (x: number): boolean => Number.isFinite(x) && Math.abs(x) < 1e7;
  next: for (let q = 39; q + 64 <= d.length; q++) {
    if (d[q] !== 0 || d[q + 1] !== 1 || d[q + 2] !== 0x1f || d[q + 3] !== 0) continue;
    const x0 = f64(d, q + 4);
    const y0 = f64(d, q + 12);
    const x1 = f64(d, q + 20);
    const y1 = f64(d, q + 28);
    const n = u32(d, q + 36);
    if (!(fine(x0) && fine(y0) && fine(x1) && fine(y1)) || x0 > x1 || y0 > y1 || n < 4 || n > 4096 || q + 64 + 16 * n > d.length) continue;
    // every vertex in the box, read in place before any is made
    for (let i = 0; i < n; i++) {
      const x = f64(d, q + 64 + 16 * i);
      const y = f64(d, q + 72 + 16 * i);
      if (!(fine(x) && fine(y) && x >= x0 - 1e-6 && x <= x1 + 1e-6 && y >= y0 - 1e-6 && y <= y1 + 1e-6)) continue next;
    }
    if (Math.hypot(f64(d, q + 64) - f64(d, q + 64 + 16 * (n - 1)), f64(d, q + 72) - f64(d, q + 72 + 16 * (n - 1))) > 1e-6) continue;
    // closed: the last is the first
    const pts: Point2[] = [];
    for (let i = 0; i < n - 1; i++) pts.push({ x: f64(d, q + 64 + 16 * i), y: f64(d, q + 72 + 16 * i) });
    out.push(pts);
    q += 63 + 16 * n;
  }
  return out;
}

/** Each step line's tread outline: the first scheme polygon with both ends of that line and both ends of the next among its vertices. */
export function treadOutlinesOf(o: ArchicadObject | undefined, steps: readonly { a: Point2; b: Point2 }[]): { treadOutlines?: (Point2[] | null)[] } {
  if (!o || steps.length < 2) return {};
  const polygons = schemePolygons(o.data);
  if (!polygons.length) return {};
  const has = (poly: readonly Point2[], p: Point2): boolean => poly.some((v) => Math.hypot(v.x - p.x, v.y - p.y) < 1e-4);
  const outlines = steps.map((l, k) => {
    const next = steps[k + 1];
    if (!next) return null;
    return polygons.find((poly) => has(poly, l.a) && has(poly, l.b) && has(poly, next.a) && has(poly, next.b)) ?? null;
  });
  return outlines.some((x) => x) ? { treadOutlines: outlines } : {};
}

/**
 * A straight flight's sides, from the stair's own record: among its two-point line records (as in a
 * scheme, see stepLines) the walking line runs from the middle of two others' first ends to the middle
 * of their last ends, and those two are the sides, bottom end first. Null where no three lines are so.
 */
export function flightOf(d: Uint8Array): { a: [Point2, Point2]; b: [Point2, Point2] } | null {
  const lines: [Point2, Point2][] = [];
  const same = (p: Point2, q: Point2): boolean => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6;
  for (let p = 39; p + 96 <= d.length; p++) {
    if (d[p] !== 3 || d[p + 1] !== 0 || d[p + 2] !== 0x3d || d[p + 3] !== 0 || u32(d, p + 36) !== 2) continue;
    // read apart from the loop: a closure over its variables makes a scope for every byte tried
    const l = lineAt(d, p);
    if (l && !same(l[0], l[1]) && !lines.some((m) => same(m[0], l[0]) && same(m[1], l[1]))) lines.push(l);
  }
  const mid = (p: Point2, q: Point2): Point2 => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const near = (p: Point2, q: Point2): boolean => Math.hypot(p.x - q.x, p.y - q.y) < 1e-4;
  for (const w of lines)
    for (const a of lines)
      for (const b of lines) {
        if (a === b || a === w || b === w) continue;
        if (near(mid(a[0], b[0]), w[0]) && near(mid(a[1], b[1]), w[1])) return { a, b };
      }
  return null;
}

/** The two ends of the two-point line record at `p` (its ends from +64), or null when they aren't finite. */
export function lineAt(d: Uint8Array, p: number): [Point2, Point2] | null {
  const v = [0, 1, 2, 3].map((k) => f64(d, p + 64 + 8 * k));
  if (!finite(...v)) return null;
  return [
    { x: v[0], y: v[1] },
    { x: v[2], y: v[3] },
  ];
}

/**
 * An older stair layout's outline, walking line and flight bounds (see Stair.walk), from its polyline
 * records (03 00 3d 00, the point count at +36, arcs at +40, the points as x, y f64 pairs from +64): the
 * outline is the one of most area; a record that runs out and back over the same points (A B B A) is a
 * line its flights stop at, as between a U-shaped stair's two flights; the walking line is an open polyline
 * of other points, all inside the outline. Null unless all three are found, the walking line in one piece.
 */
export function walkOf(d: Uint8Array): { outline: Point2[]; line: Point2[]; bounds: [Point2, Point2][] } | null {
  const same = (p: Point2, q: Point2): boolean => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6;
  const records: Point2[][] = [];
  for (let p = 39; p + 64 <= d.length; p++) {
    if (d[p] !== 3 || d[p + 1] !== 0 || d[p + 2] !== 0x3d || d[p + 3] !== 0) continue;
    const n = u32(d, p + 36);
    if (n < 2 || n > 1000 || u32(d, p + 40) !== 0 || p + 64 + 16 * n > d.length) continue;
    const pts: Point2[] = [];
    for (let k = 0; k < n; k++) {
      const q = { x: f64(d, p + 64 + 16 * k), y: f64(d, p + 64 + 16 * k + 8) };
      if (!finite(q.x, q.y) || Math.abs(q.x) > 1e5 || Math.abs(q.y) > 1e5) break;
      if (!pts.length || !same(pts[pts.length - 1], q)) pts.push(q);
    }
    if (pts.length >= 2) records.push(pts);
  }
  const area = (ps: readonly Point2[]): number => Math.abs(ps.reduce((t, q, k) => t + q.x * ps[(k + 1) % ps.length].y - ps[(k + 1) % ps.length].x * q.y, 0)) / 2;
  const outline = records.reduce<Point2[] | null>((best, ps) => (ps.length >= 3 && (!best || area(ps) > area(best) + 1e-9) ? ps : best), null);
  if (!outline || area(outline) < 1e-6) return null;
  const inside = (q: Point2): boolean => {
    let c = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const a = outline[i];
      const b = outline[j];
      if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const backAndForth = (ps: readonly Point2[]): boolean => ps.length >= 3 && ps.every((q, k) => same(q, ps[ps.length - 1 - k]));
  const bounds: [Point2, Point2][] = outline.map((q, k) => [q, outline[(k + 1) % outline.length]]);
  for (const ps of records) if (backAndForth(ps)) for (let k = 0; k + 1 <= (ps.length - 1) / 2; k++) bounds.push([ps[k], ps[k + 1]]);
  const lines = records.filter((ps) => !backAndForth(ps) && area(ps) < area(outline) - 1e-6 && ps.every(inside) && !same(ps[0], ps[ps.length - 1]));
  const line = lines[0];
  if (!line || lines.some((ps) => ps.length !== line.length || ps.some((q, k) => !same(q, line[k])))) return null;
  return bounds.length > outline.length ? { outline, line, bounds } : null;
}

/**
 * Step lines for each stair laid out by its walking line (Stair.walk): each placed tread and riser stands on
 * the walking line where its step's line crosses it (a tread at its front, a riser on it; Grow's ESCADA 06,
 * 0.30 m apart up one flight, one on the landing, then down the other), so each distinct place is a step
 * line square to the walking line there, out to the nearest line its flights stop at either side, bottom
 * to top by the parts' heights. A tread or riser at the plan origin is a slot Archicad keeps unused.
 */
export function withWalkSteps(structure: Structure, parts: readonly { readonly owner: { readonly kind: string; readonly guid: string } | null; readonly position: Point3 }[]): Structure {
  if (!structure.stairs.some((s) => s.walk && s.placement && !s.stepLines.length)) return structure;
  const stairOfPart = new Map<string, Stair>();
  for (const s of structure.stairs) if (s.walk && s.placement && !s.stepLines.length) for (const g of [...s.treads, ...s.risers]) stairOfPart.set(g, s);
  const placed = new Map<Stair, Point3[]>();
  for (const o of parts) {
    const s = o.owner?.kind === "stair part" ? stairOfPart.get(o.owner.guid) : undefined;
    if (!s || Math.hypot(o.position.x, o.position.y) < 1e-9) continue;
    const { origin, matrix: m } = s.placement!;
    const det = m[0] * m[4] - m[3] * m[1];
    if (Math.abs(det) < 1e-9) continue;
    const dx = o.position.x - origin.x;
    const dy = o.position.y - origin.y;
    const local = { x: (m[4] * dx - m[3] * dy) / det, y: (-m[1] * dx + m[0] * dy) / det, z: o.position.z };
    const list = placed.get(s) ?? placed.set(s, []).get(s)!;
    if (!list.some((q) => Math.hypot(q.x - local.x, q.y - local.y) < 1e-3)) list.push(local);
  }
  const stairs = structure.stairs.map((s) => {
    const at = placed.get(s);
    if (!at || at.length < 2) return s;
    const { line, bounds, outline } = s.walk!;
    // the walking line's direction where it passes nearest a point
    const along = (q: Point2): Point2 | null => {
      let best = Infinity;
      let dir: Point2 | null = null;
      for (let k = 0; k + 1 < line.length; k++) {
        const a = line[k];
        const b = line[k + 1];
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const l2 = vx * vx + vy * vy;
        if (l2 < 1e-12) continue;
        const t = Math.max(0, Math.min(1, ((q.x - a.x) * vx + (q.y - a.y) * vy) / l2));
        const dist = Math.hypot(a.x + t * vx - q.x, a.y + t * vy - q.y);
        if (dist < best - 1e-9) (best = dist), (dir = { x: vx / Math.sqrt(l2), y: vy / Math.sqrt(l2) });
      }
      return best < 0.05 ? dir : null;
    };
    // how far from q along u to the nearest bound
    const reach = (q: Point2, u: Point2): number => {
      let best = Infinity;
      for (const [a, b] of bounds) {
        const ex = b.x - a.x;
        const ey = b.y - a.y;
        const len = Math.hypot(ex, ey);
        const den = u.x * ey - u.y * ex;
        if (Math.abs(den) < 1e-6 * len) {
          // running along a bound (a landing's line, square to the walking line there, runs on along the line
          // between the flights: ESCADA 06's) stops at its nearer end ahead
          if (Math.abs((q.x - a.x) * ey - (q.y - a.y) * ex) / len > 0.01) continue;
          for (const e of [a, b]) {
            const t = (e.x - q.x) * u.x + (e.y - q.y) * u.y;
            if (t > 1e-6) best = Math.min(best, t);
          }
          continue;
        }
        const t = ((a.x - q.x) * ey - (a.y - q.y) * ex) / den;
        const v = ((a.x - q.x) * u.y - (a.y - q.y) * u.x) / den;
        if (t > 1e-6 && v >= -1e-6 && v <= 1 + 1e-6) best = Math.min(best, t);
      }
      return best;
    };
    const steps: { a: Point2; b: Point2 }[] = [];
    for (const q of [...at].sort((p, r) => byNumber(p.z, r.z))) {
      const w = along(q);
      if (!w) return s;
      const n = { x: -w.y, y: w.x };
      const ta = reach(q, n);
      const tb = reach(q, { x: -n.x, y: -n.y });
      if (!Number.isFinite(ta) || !Number.isFinite(tb)) return s;
      steps.push({ a: { x: q.x + n.x * ta, y: q.y + n.y * ta }, b: { x: q.x - n.x * tb, y: q.y - n.y * tb } });
    }
    const lines = alignSteps(steps);
    return { ...s, stepLines: lines, outline, walkingLine: line, treadOutlines: walkTreads(lines, outline) };
  });
  return { ...structure, stairs };
}

/**
 * Each step's tread from line k to line k + 1 (Stair.treadOutlines): from the line's a end along the outline
 * to the next line's a end, the shorter way, taking the corners it passes (a landing's winders turn the
 * outline's corners: ESCADA 06's two), then back from the next line's b end to this one's likewise; an end
 * not on the outline (on the line between a U-shaped stair's flights) goes straight to the next.
 */
export function walkTreads(lines: readonly { a: Point2; b: Point2 }[], outline: readonly Point2[]): (Point2[] | null)[] {
  const n = outline.length;
  const edge = outline.map((p, i) => Math.hypot(outline[(i + 1) % n].x - p.x, outline[(i + 1) % n].y - p.y));
  const cum = edge.map((_, i) => edge.slice(0, i).reduce((t, e) => t + e, 0));
  const total = edge.reduce((t, e) => t + e, 0);
  const ringAt = (p: Point2): number | null => {
    for (let i = 0; i < n; i++) {
      const a = outline[i];
      const b = outline[(i + 1) % n];
      if (edge[i] < 1e-9) continue;
      const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (edge[i] * edge[i]);
      if (t < -1e-6 || t > 1 + 1e-6) continue;
      if (Math.hypot(a.x + t * (b.x - a.x) - p.x, a.y + t * (b.y - a.y) - p.y) < 1e-3) return cum[i] + t * edge[i];
    }
    return null;
  };
  // the outline's corners passed going from p to q, the shorter way round
  const between = (p: Point2, q: Point2): Point2[] => {
    const sp = ringAt(p);
    const sq = ringAt(q);
    if (sp === null || sq === null) return [];
    const fwd = (((sq - sp) % total) + total) % total;
    const out: { at: number; p: Point2 }[] = [];
    for (let i = 0; i < n; i++) {
      const d = fwd <= total / 2 ? (((cum[i] - sp) % total) + total) % total : (((sp - cum[i]) % total) + total) % total;
      if (d > 1e-6 && d < Math.min(fwd, total - fwd) - 1e-6) out.push({ at: d, p: outline[i] });
    }
    return out.sort((x, y) => byNumber(x.at, y.at)).map((x) => x.p);
  };
  const same = (p: Point2, q: Point2): boolean => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6;
  return lines.map((l, k) => {
    const next = lines[k + 1];
    if (!next) return null;
    const ring = [l.a, ...between(l.a, next.a), next.a, next.b, ...between(next.b, l.b), l.b];
    const pts = ring.filter((p, i) => !same(p, ring[(i + 1) % ring.length]));
    return pts.length >= 3 ? pts : null;
  });
}

/**
 * Points for railing nodes the file gives none of (a node attached to a stair stores no point, only its host,
 * Jooste House's RAILING - 003): a node's own parts (its post, its connections) stand where it is, set in from
 * the reference line by as much as its neighbours' parts are, so the railing's line through the node before
 * runs along their two parts' positions, the line through the node after likewise, and the node is where the two
 * meet (on a straight run, along it where its parts stand). Only where its parts agree on one place (within
 * 1 cm), its neighbours have points with parts within 0.5 m of them; its height runs between theirs.
 */
export function withRailingNodePoints(structure: Structure, parts: readonly { readonly owner: { readonly kind: string; readonly guid: string } | null; readonly position: Point3 }[]): Structure {
  if (!structure.railings.some((r) => r.nodeParts && r.nodes.some((n) => !n))) return structure;
  const at = new Map<string, Point3[]>();
  for (const o of parts) if (o.owner && Math.hypot(o.position.x, o.position.y) > 1e-9) (at.get(o.owner.guid) ?? at.set(o.owner.guid, []).get(o.owner.guid)!).push(o.position);
  const railings = structure.railings.map((r) => {
    if (!r.nodeParts || r.nodes.every((n) => n)) return r;
    // where node k's own parts stand, if they agree on one place
    const placeOf = (k: number): Point2 | null => {
      const ps = Object.entries(r.nodeParts!).flatMap(([g, j]) => (j === k ? (at.get(g) ?? []) : []));
      if (!ps.length || ps.some((p) => Math.hypot(p.x - ps[0].x, p.y - ps[0].y) > 0.01)) return null;
      return { x: ps[0].x, y: ps[0].y };
    };
    const nodes = r.nodes.map((n, k) => {
      if (n || k === 0 || k + 1 >= r.nodes.length || r.attached?.[k]) return n;
      const a = r.nodes[k - 1];
      const b = r.nodes[k + 1];
      const pa = placeOf(k - 1);
      const pk = placeOf(k);
      const pb = placeOf(k + 1);
      if (!a || !b || !pa || !pk || !pb || Math.hypot(pa.x - a.x, pa.y - a.y) > 0.5 || Math.hypot(pb.x - b.x, pb.y - b.y) > 0.5) return n;
      const da = { x: pk.x - pa.x, y: pk.y - pa.y };
      const db = { x: pb.x - pk.x, y: pb.y - pk.y };
      const cross = da.x * db.y - da.y * db.x;
      const la = Math.hypot(da.x, da.y);
      const lb = Math.hypot(db.x, db.y);
      if (la < 1e-6 || lb < 1e-6) return n;
      let p: Point2;
      if (Math.abs(cross) > 1e-6 * la * lb) {
        // a + s·da = b + t·db
        const s = ((b.x - a.x) * db.y - (b.y - a.y) * db.x) / cross;
        p = { x: a.x + s * da.x, y: a.y + s * da.y };
      } else {
        // a straight run: as far along it from a as its parts stand from a's
        const u = { x: da.x / la, y: da.y / la };
        p = { x: a.x + u.x * la, y: a.y + u.y * la };
      }
      const ta = Math.hypot(p.x - a.x, p.y - a.y);
      const tb = Math.hypot(b.x - p.x, b.y - p.y);
      const z = ta + tb > 1e-9 ? a.z + ((b.z - a.z) * ta) / (ta + tb) : a.z;
      return { x: p.x, y: p.y, z };
    });
    return { ...r, nodes };
  });
  return { ...structure, railings };
}

/**
 * Step lines for each stair that has a flight but no scheme: where its placed treads and risers stand
 * along the flight (a tread or riser at the plan origin is a slot Archicad keeps unused) gives the going,
 * and the lines go from side to side at every going from the bottom end to the top.
 */
export function withFlightSteps(structure: Structure, parts: readonly { readonly owner: { readonly kind: string; readonly guid: string } | null; readonly position: Point3 }[]): Structure {
  if (!structure.stairs.some((s) => s.flight && s.placement && !s.stepLines.length)) return structure;
  const stairOfPart = new Map<string, Stair>();
  for (const s of structure.stairs) if (s.flight && s.placement && !s.stepLines.length) for (const g of [...s.treads, ...s.risers]) stairOfPart.set(g, s);
  const along = new Map<Stair, number[]>();
  for (const o of parts) {
    const s = o.owner?.kind === "stair part" ? stairOfPart.get(o.owner.guid) : undefined;
    if (!s || Math.hypot(o.position.x, o.position.y) < 1e-9) continue;
    const { origin, matrix: m } = s.placement!;
    const det = m[0] * m[4] - m[3] * m[1];
    if (Math.abs(det) < 1e-9) continue;
    const dx = o.position.x - origin.x;
    const dy = o.position.y - origin.y;
    const local = { x: (m[4] * dx - m[3] * dy) / det, y: (-m[1] * dx + m[0] * dy) / det };
    const { a, b } = s.flight!;
    const w0 = { x: (a[0].x + b[0].x) / 2, y: (a[0].y + b[0].y) / 2 };
    const w = { x: (a[1].x + b[1].x) / 2 - w0.x, y: (a[1].y + b[1].y) / 2 - w0.y };
    const len2 = w.x * w.x + w.y * w.y;
    const t = ((local.x - w0.x) * w.x + (local.y - w0.y) * w.y) / len2;
    if (len2 > 1e-12 && t > -0.01 && t < 1.01) along.set(s, [...(along.get(s) ?? []), t]);
  }
  const stairs = structure.stairs.map((s) => {
    const ts = [...(along.get(s) ?? [])].sort((p, q) => byNumber(p, q));
    const distinct = ts.filter((t, i) => i === 0 || t - ts[i - 1] > 1e-4);
    const gaps = distinct
      .slice(1)
      .map((t, i) => t - distinct[i])
      .sort((p, q) => byNumber(p, q));
    if (!gaps.length) return s;
    const n = Math.round(1 / gaps[gaps.length >> 1]);
    if (!(n >= 1 && n <= 500)) return s;
    const { a, b } = s.flight!;
    const at = (l: readonly [Point2, Point2], t: number): Point2 => ({ x: l[0].x + (l[1].x - l[0].x) * t, y: l[0].y + (l[1].y - l[0].y) * t });
    const steps = Array.from({ length: n + 1 }, (_, k) => ({ a: at(a, k / n), b: at(b, k / n) }));
    return {
      ...s,
      stepLines: steps,
      outline: [...steps.map((l) => l.a), ...steps.map((l) => l.b).reverse()],
      walkingLine: steps.map((l) => ({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 })),
    };
  });
  return { ...structure, stairs };
}

/** Step lines turned the same way (each line's a end on the side the previous line's a end was), by which pairing joins nearer. */
export function alignSteps(lines: readonly { a: Point2; b: Point2 }[]): { a: Point2; b: Point2 }[] {
  const out: { a: Point2; b: Point2 }[] = [];
  const gap = (p: Point2, q: Point2): number => Math.hypot(p.x - q.x, p.y - q.y);
  for (const l of lines) {
    const prev = out[out.length - 1];
    out.push(prev && gap(prev.a, l.b) + gap(prev.b, l.a) < gap(prev.a, l.a) + gap(prev.b, l.b) ? { a: l.b, b: l.a } : l);
  }
  return out;
}

/**
 * An Archicad 21 stair (the one stair of a public Archicad 21 archive, 2026-12-08, STAIR - 002). Its element header is a
 * slab's (construction.ts, header21: no lists, the ID after the serial), and its placement is the point and turn about z
 * that follow the ID, as in 25: origin (3.81, 0, -1.5) m, no turn, on the Ground Floor, the flight rising from the
 * Basement to it. It has no scheme or flight records, so it has no step lines of its own: its ten treads and ten risers
 * are their own Tread 21 and Riser 21 library parts, each placed where its Symb stands (libparts.ts), and the two spare
 * ones of each stand at the origin. Their stored positions agree with this frame: x is the origin's, and each tread and
 * riser is 0.3 m further along the run and 0.15 m higher than the last (the Symb fields read through the ID, libparts.ts).
 */
export function readStair21(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>): Stair | null {
  const d = o.data;
  const h = construction.headerOf(d, false, true);
  const links = linksOf(d);
  const parts = partsOf(links, byGuid, STAIR_PARTS);
  const structures = [...ownedOfClass(links, byGuid, CLASS.stairStructure), ...ownedOfClass(links, byGuid, CLASS.stairBeam)];
  return {
    guid: o.guid,
    story: h.story,
    layer: h.layer,
    id: h.id,
    floor: floorOf(links),
    topFloor: indirectFloor(links, LINK.stairTop, byGuid),
    treads: parts.get(CLASS.tread) ?? [],
    risers: parts.get(CLASS.riser) ?? [],
    stepLines: [],
    outline: [],
    walkingLine: [],
    placement: placementAfter(d, h.end, h.frame.end, true),
    symbols: [...linked(links, LINK.stairSymbol), ...linked(links, LINK.stairSymbol2)],
    treadThickness: partNumbers(parts.get(CLASS.tread) ?? [], byGuid, 13, 1),
    structures,
    ...unusedStairParts(links, [...(parts.get(CLASS.tread) ?? []), ...(parts.get(CLASS.riser) ?? []), ...structures], byGuid),
    riserThickness: partNumbers(parts.get(CLASS.riser) ?? [], byGuid, 17, 0.2),
    riserSlant: partNumbers(parts.get(CLASS.riser) ?? [], byGuid, 33, Math.PI / 2),
  };
}

export function readStair(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>): Stair | null {
  const d = o.data;
  const f = frameOf(d);
  if (f?.version === 21) return readStair21(o, byGuid);
  const start = f && elementStart(d, f, false);
  if (!f || !start) return null;
  const h = headerAt(d, start.header, f.end, f.version, 1);
  if (!h) return null;
  const links = linksOf(d);
  const parts = partsOf(links, byGuid, STAIR_PARTS);
  const structures = [...ownedOfClass(links, byGuid, CLASS.stairStructure), ...ownedOfClass(links, byGuid, CLASS.stairBeam)];
  const unused = unusedStairParts(links, [...(parts.get(CLASS.tread) ?? []), ...(parts.get(CLASS.riser) ?? []), ...structures], byGuid);
  const scheme = linked(links, LINK.stairScheme)[0];
  const steps = alignSteps(stepLines(scheme ? byGuid.get(scheme) : undefined));
  const flight = steps.length ? null : flightOf(d);
  const walk = steps.length || flight ? null : walkOf(d);
  return {
    guid: o.guid,
    story: h.story,
    layer: h.layer,
    id: h.id,
    floor: floorOf(links),
    topFloor: indirectFloor(links, LINK.stairTop, byGuid),
    treads: parts.get(CLASS.tread) ?? [],
    risers: parts.get(CLASS.riser) ?? [],
    stepLines: steps,
    outline: steps.length > 1 ? [...steps.map((l) => l.a), ...steps.map((l) => l.b).reverse()] : [],
    walkingLine: steps.map((l) => ({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 })),
    ...treadOutlinesOf(scheme ? byGuid.get(scheme) : undefined, steps),
    ...(flight ? { flight } : {}),
    ...(walk ? { walk } : {}),
    placement: placementAfter(d, h.end, f.end, true),
    symbols: [...linked(links, LINK.stairSymbol), ...linked(links, LINK.stairSymbol2)],
    treadThickness: partNumbers(parts.get(CLASS.tread) ?? [], byGuid, 13, 1),
    structures,
    ...unused,
    ...flightStringers(links, unused.unusedParts, byGuid),
    riserThickness: partNumbers(parts.get(CLASS.riser) ?? [], byGuid, 17, 0.2),
    riserSlant: partNumbers(parts.get(CLASS.riser) ?? [], byGuid, 33, Math.PI / 2),
  };
}

/**
 * The links by which a stair owns its settings copies: one tread, riser, stringer and beam of each kind (a flight's and
 * a landing's, the left and the right), which hold what a new part would be made like. The treads and risers stand at
 * the origin and the stringers and beams at the stair's start, turned about. Archicad draws none of them: no section or
 * elevation of thirteen public projects has a line of one, while the real parts, owned through other links, are in all
 * of them. Every stair of Archicad 21 to 30 has them.
 */
const STAIR_TEMPLATE_LINKS: ReadonlySet<string> = new Set([
  "8dd2ed316fa43a4cae73aa5f3ef32ea3", // treads
  "e02bffc9d0f4f142932963baf8d4ca56",
  "c0e52610198c7048a95897d9946e8965", // risers
  "c6d928d65476c2478de1f02fd1bea872",
  "e3f6c1b26ee9f747b5dd83777e922c9f", // a flight's stringers
  "9bfa725f2c980f41932b256f9aed901c",
  "b0b13a22feb50c4599e65f18da4ba344", // a landing's stringers
  "3a39026568cc3040b1dcbcfe88327035",
  "deb6450e9528d54491435d0f0eb7aacc", // beams: a flight's, a landing's
  "cdb33e5d8ba2c2499dc5d3d6b4c65e42",
]);

/**
 * Whether a tread, riser, stringer or beam is turned off in its stair's settings: the u32 9 bytes after its ID is 1.
 * It is 0 in every part an Archicad section or elevation draws, and no part with 1 is in any (Jooste House's and Villa
 * Patio's open risers, the stringers of a stair that stands on beams).
 */
function hiddenPart(d: Uint8Array): boolean {
  const id = idOf(d);
  return !!id && id.end + 13 <= id.limit && u32(d, id.end + 9) === 1;
}

/** A stair's parts that Archicad doesn't draw (Stair.unusedParts), in the order given. */
function unusedStairParts(links: readonly Link[], parts: readonly string[], byGuid: ReadonlyMap<string, ArchicadObject>): { unusedParts?: string[] } {
  const templates = new Set<string>();
  for (const l of links) if ((l.tag === 0x01 || l.tag === 0x11) && STAIR_TEMPLATE_LINKS.has(l.type)) for (const t of l.targets) templates.add(t);
  const unusedParts = parts.filter((g) => templates.has(g) || (byGuid.has(g) && hiddenPart(byGuid.get(g)!.data)));
  return unusedParts.length ? { unusedParts } : {};
}

/** How a stringer's end is cut: STAIR_STRUCTURE_CONN_FLAGS's connection types, as Archicad's stringer scripts name them. */
export const STRINGER_CUT = { vertical: 0, horizontal: 1, level: 4, upright: 6, bisector: 7 } as const;

/** A stair's drawn straight flight stringers, by GUID (Stair.stringers). */
function flightStringers(links: readonly Link[], unused: readonly string[] | undefined, byGuid: ReadonlyMap<string, ArchicadObject>): { stringers?: Record<string, FlightStringer> } {
  const stringers: Record<string, FlightStringer> = {};
  for (const l of links) {
    const side = l.type === LINK.leftStringers ? 1 : l.type === LINK.rightStringers ? -1 : 0;
    if (!side || (l.tag !== 0x01 && l.tag !== 0x11)) continue;
    for (const g of l.targets) {
      const o = unused?.includes(g) ? undefined : byGuid.get(g);
      const stringer = o && readStringer(o.data, side, byGuid);
      if (stringer) stringers[g] = stringer;
    }
  }
  return Object.keys(stringers).length ? { stringers } : {};
}

/**
 * A flight stringer's section, path and ends, or null for one that isn't a straight band of a rectangular section.
 * After its ID (see hiddenPart) come 01 02, a u32, its kind (2: a band under or beside the steps, 0: stepped), its
 * depth, a width, its thickness in plan and its offset, f64 each. Its links name its flight's first and last treads, its
 * path (a polyline record 03 00 39 00: the point count at +36, the points from +64, in the stair's plan coordinates)
 * and its two ends (cutOf).
 */
function readStringer(d: Uint8Array, side: 1 | -1, byGuid: ReadonlyMap<string, ArchicadObject>): FlightStringer | null {
  const id = idOf(d);
  if (!id || id.end + 55 > id.limit || u32(d, id.end + 19) !== 2) return null;
  const links = linksOf(d);
  const one = (type: string, owned: boolean): string | undefined => links.find((l) => l.type === type && (l.tag === 0x02 || l.tag === 0x12) !== owned)?.targets[0];
  const first = one(LINK.stringerFirstTread, false);
  const last = one(LINK.stringerLastTread, false);
  const path = byGuid.get(one(LINK.stringerPath, true) ?? "");
  const start = byGuid.get(one(LINK.stringerStart, true) ?? "");
  const end = byGuid.get(one(LINK.stringerEnd, true) ?? "");
  if (!first || !last || !path || !start || !end) return null;
  const startCut = cutOf(start.data);
  const endCut = cutOf(end.data);
  const line = pathOf(path.data);
  const [thickness, , width, offset] = [0, 1, 2, 3].map((k) => f64(d, id.end + 23 + 8 * k));
  if (!line || !startCut || !endCut || !finite(thickness, width, offset) || thickness < 1e-3 || width < 1e-3 || Math.abs(offset) > 5) return null;
  return { side, from: line[0], to: line[1], first, last, thickness, width, offset, start: startCut.cut, end: endCut.cut, drop: startCut.drop };
}

/** A stringer end's cut and how far down it stands off (a u32 18 bytes into the class data, after 01 02 and a u32, and the second f64 after it), or null in another layout. */
function cutOf(d: Uint8Array): { cut: number; drop: number } | null {
  if (d.length < 77 || d[51] !== 1 || d[52] !== 2) return null;
  const drop = f64(d, 69);
  return finite(drop) && Math.abs(drop) <= 5 ? { cut: u32(d, 57), drop } : null;
}

/** The two ends of a path record whose points all lie on one straight line, one after the other; null for any other. */
function pathOf(d: Uint8Array): [Point2, Point2] | null {
  const p = 52;
  if (d.length < p + 96 || d[p] !== 3 || d[p + 1] !== 0 || d[p + 2] !== 0x39 || d[p + 3] !== 0) return null;
  const n = u32(d, p + 36);
  if (n < 2 || n > 1000 || u32(d, p + 40) !== 0 || p + 64 + 16 * n > d.length) return null;
  const pts: Point2[] = [];
  for (let k = 0; k < n; k++) pts.push({ x: f64(d, p + 64 + 16 * k), y: f64(d, p + 72 + 16 * k) });
  if (!pts.every((q) => finite(q.x, q.y))) return null;
  const a = pts[0];
  const b = pts[n - 1];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-3) return null;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  let along = 0;
  for (const q of pts) {
    const t = (q.x - a.x) * ux + (q.y - a.y) * uy;
    if (Math.abs((q.y - a.y) * ux - (q.x - a.x) * uy) > 1e-4 || t < along - 1e-6) return null;
    along = t;
  }
  return [a, b];
}

/** The objects a payload owns (01/11 links) that are of one class, in stored order. */
function ownedOfClass(links: readonly Link[], byGuid: ReadonlyMap<string, ArchicadObject>, cls: string): string[] {
  const out: string[] = [];
  for (const l of links) if (l.tag === 0x01 || l.tag === 0x11) for (const t of l.targets) if (byGuid.get(t)?.data && hex(byGuid.get(t)!.data, 0, 16) === cls) out.push(t);
  return out;
}

/**
 * A number of each part, `at` bytes after its ID's end, where it is above 0 and at most `max`. After the ID a tread
 * keeps a 0 byte, two u32 numbers, the hidden word (hiddenPart) and TREAD_THICKNESS at +13; a riser a u32 kind at +13,
 * RISER_THICKNESS at +17 and RISER_SLANT_ANGLE at +33 (1.309 rad = 75 degrees in Hillside's). The IDs differ in
 * length ("TREAD - 001", "TRE-01"), so nothing here is at a fixed byte of the payload.
 */
function partNumbers(parts: readonly string[], byGuid: ReadonlyMap<string, ArchicadObject>, at: number, max: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of parts) {
    const o = byGuid.get(g);
    const id = o && idOf(o.data);
    if (!id || id.end + at + 8 > id.limit) continue;
    const v = f64(o.data, id.end + at);
    if (Number.isFinite(v) && v > 1e-6 && v <= max) out[g] = v;
  }
  return out;
}

/**
 * What an attached railing vertex follows. Its first section names the kind of host at +10; its links name
 * the host (HOST_LINK). For a slab edge (SLAB_EDGE_HOST, a 35-byte section) the outline vertex's id is a u32
 * at +30; for a wall (WALL_HOST, 39 bytes) a u32 at +30 is 0 for the wall's start (Grow's Guarda-Corpo - 002
 * ends where its wall PAREDE 33cm starts, its last leg running along that wall's line; 1 is taken as its end,
 * not seen), then a u32 0. A vertex attached to a stair, or one whose host link is gone (most of a sample's
 * stair railings: the vertex names only its node), is not decoded.
 */
export function attachmentOf(v: Uint8Array): RailingAttachment | null {
  if (v.length < 39 + 35) return null;
  const host = linked(linksOf(v), HOST_LINK, true)[0];
  if (!host) return null;
  if (u32(v, 35) === 35 && hex(v, 49, 16) === SLAB_EDGE_HOST) return { slab: host, vertex: u32(v, 69) };
  if (u32(v, 35) === 39 && hex(v, 49, 16) === WALL_HOST && v.length >= 39 + 39) {
    const end = u32(v, 69);
    return end === 0 || end === 1 ? { wall: host, end } : null;
  }
  return null;
}

/** the kind of host an attached railing vertex names for a slab's edge */
const SLAB_EDGE_HOST = "bc0b2250a47b154cbb2f7d96de1493bd";
/** the kind of host an attached railing vertex names for a wall */
const WALL_HOST = "9b07439a71f6834a9a3935952dd55ecb";
/** the link from an attached railing vertex to its host element */
const HOST_LINK = "a42f639bac6b174296aa2683051cfb6f";

/**
 * A railing's segments in the order of its nodes, segment k from node k to node k + 1. The railing lists
 * them in an order of its own (one sample's railing lists the segment from its first node last); each node
 * but the first and the last names the segment that starts at it (SEGMENT_START), so the one no node names
 * starts at the first. Null when the links don't account for every segment once.
 */
export function segmentsInOrder(segments: readonly string[], nodes: readonly string[], byGuid: ReadonlyMap<string, ArchicadObject>): readonly string[] | null {
  if (segments.length !== nodes.length - 1) return null;
  const ordered: (string | undefined)[] = segments.map(() => undefined);
  const named = new Set<string>();
  nodes.forEach((g, k) => {
    const n = byGuid.get(g);
    for (const seg of n ? linked(linksOf(n.data), SEGMENT_START) : []) {
      if (k >= segments.length || ordered[k] !== undefined || !segments.includes(seg) || named.has(seg)) continue;
      ordered[k] = seg;
      named.add(seg);
    }
  });
  const rest = segments.filter((seg) => !named.has(seg));
  if (rest.length === 1 && ordered[0] === undefined) ordered[0] = rest[0];
  return ordered.every((seg) => seg !== undefined) ? (ordered as string[]) : null;
}

/** the link from a railing node to the segment that starts at it (the first node has none) */
const SEGMENT_START = "c2d9101818fa9d48a6ff476036353420";

/** A railing node's point; the attachment (or "attached" when not decoded) for a vertex that follows another element (it stores no point). */
export function vertexOf(node: string, byGuid: ReadonlyMap<string, ArchicadObject>): Point3 | RailingAttachment | "attached" | null {
  const n = byGuid.get(node);
  const vg = n && linked(linksOf(n.data), LINK.nodeVertex)[0];
  const v = vg ? byGuid.get(vg) : undefined;
  if (v && hex(v.data, 0, 16) === CLASS.attachedVertex) return attachmentOf(v.data) ?? "attached";
  // between the attached vertices of the nodes either side (it links both): the fraction of the way from the
  // one before, an f64 after its section's versions (Grow's 0.983: the segments' panels change over there)
  if (v && hex(v.data, 0, 16) === CLASS.betweenVertex && v.data.length >= 57 && u32(v.data, 35) >= 18) {
    const along = f64(v.data, 49);
    return Number.isFinite(along) && along >= 0 && along <= 1 ? { along } : "attached";
  }
  if (!v || hex(v.data, 0, 16) !== CLASS.railingVertex || v.data.length < 43) return null;
  const end = 39 + u32(v.data, 35);
  if (end - 24 < 39 || end > v.data.length) return null;
  const p = pt3(v.data, end - 24);
  return finite(p.x, p.y, p.z) ? p : null;
}

/**
 * Each railing component's segment: walking the owned (01/11) links down from each segment, through its
 * patterns and baluster sets, reaches the posts, panels, rails and balusters it owns. Each is given the segment's index.
 */
export function componentSegments(segments: readonly string[], nodes: readonly string[], byGuid: ReadonlyMap<string, ArchicadObject>): Record<string, number> {
  const out: Record<string, number> = {};
  // a node's own posts belong to the segment that starts there (the last node's, to the segment that ends there)
  const roots: [string, number][] = [...segments.map((seg, k): [string, number] => [seg, k]), ...nodes.map((node, k): [string, number] => [node, Math.max(0, Math.min(k, segments.length - 1))])];
  roots.forEach(([seg, k]) => {
    const seen = new Set<string>([seg]);
    const queue = [seg];
    while (queue.length) {
      const g = queue.shift()!;
      const o = byGuid.get(g);
      if (!o) continue;
      for (const l of linksOf(o.data)) {
        if (l.tag !== 0x01 && l.tag !== 0x11) continue;
        for (const t of l.targets) {
          if (seen.has(t)) continue;
          seen.add(t);
          const c = byGuid.get(t);
          if (!c) continue;
          const cls = hex(c.data, 0, 16);
          if (!RAILING_PARTS.has(cls)) continue;
          // a pattern and a baluster set hold the posts, balusters and panels in them
          if (cls === CLASS.railingPattern) queue.push(t);
          else {
            if (out[t] === undefined) out[t] = k;
            if (cls === CLASS.balusterSet) queue.push(t);
          }
        }
      }
    }
  });
  return out;
}

export function readRailing(o: ArchicadObject, byGuid: ReadonlyMap<string, ArchicadObject>, problems: Record<string, number>, classOf: ReadonlyMap<string, string> = new Map()): Railing | null {
  const d = o.data;
  const f = frameOf(d);
  const start = f && elementStart(d, f, false);
  if (!f || !start) return null;
  const h = headerAt(d, start.header, f.end, f.version, 1);
  if (!h) return null;
  const links = linksOf(d);
  let placement: Placement | null = null;
  if (h.end + 5 + 96 <= f.end && d[h.end + 1] === 1 && d[h.end + 3] === 4) placement = placementAfter(d, h.end + 5, h.end + 5 + 96);
  const nodes: (Point3 | null)[] = [];
  const attached: (RailingAttachment | null)[] = [];
  const nodeGuids = [...linked(links, LINK.railingFirstNode), ...linked(links, LINK.railingNodes)];
  for (const g of nodeGuids) {
    const v = vertexOf(g, byGuid);
    const point = v && v !== "attached" && "x" in v ? v : null;
    nodes.push(point);
    attached.push(v && v !== "attached" && !("x" in v) ? v : null);
    if (!v) bump(problems, CLASS.railingNode);
  }
  // what each node owns itself (rail ends and connections hang off it, tag 0x01/0x11), by owned GUID
  const ownedBy = (g: string): string[] => {
    const n = byGuid.get(g);
    return n ? linksOf(n.data).flatMap((l) => (l.type !== LINK.nodeVertex && (l.tag === 0x01 || l.tag === 0x11) ? l.targets : [])) : [];
  };
  let nodeParts: Record<string, number> = {};
  nodeGuids.forEach((g, k) => {
    for (const t of ownedBy(g)) if (nodeParts[t] === undefined) nodeParts[t] = k;
  });
  const parts = partsOf(links, byGuid, RAILING_PARTS);
  const named: Record<string, readonly string[]> = {};
  for (const [cls, list] of parts) if (cls !== CLASS.railingSegment) named[NAME[cls] ?? cls] = list;
  // the rail a node's rail end or connection belongs to, where it links one (a top rail's do)
  const railSet = new Set([CLASS.toprail, CLASS.rail, CLASS.handrail].flatMap((c) => parts.get(c) ?? []));
  const partRails: Record<string, string> = {};
  for (const g of Object.keys(nodeParts)) {
    const n = byGuid.get(g);
    const rail = n ? linksOf(n.data).flatMap((l) => l.targets).find((t) => railSet.has(t)) : undefined;
    if (rail) partRails[g] = rail;
  }
  const listed = parts.get(CLASS.railingSegment) ?? [];
  const inOrder = segmentsInOrder(listed, nodeGuids, byGuid);
  let segments = inOrder ?? listed;
  let componentSegment = componentSegments(segments, nodeGuids, byGuid);
  let unusedParts: string[] = [];
  let leadIn: Point3 | null = null;
  // the first node and the segment from it are Archicad's own lead-in, never drawn: the segment's parts are
  // never placed, and the node's point is wherever it was left (8 cm before the next node, or kilometres off)
  if (inOrder && segments.length >= 2) {
    // with what the first node owns itself (its rail ends and connections)
    // (and its rail ends' finishes)
    const leadOwns = ownedBy(nodeGuids[0]);
    const finishes = leadOwns.flatMap((g) => {
      const end = byGuid.get(g);
      return end ? linksOf(end.data).flatMap((l) => l.targets.filter((t) => classOf.get(t) === CLASS.railingFinish)) : [];
    });
    const ownedByLead = [...leadOwns, ...finishes];
    unusedParts = [...new Set([...Object.keys(componentSegment).filter((g) => componentSegment[g] === 0), ...ownedByLead])];
    leadIn = nodes[0];
    componentSegment = Object.fromEntries(Object.entries(componentSegment).flatMap(([g, k]) => (k > 0 ? [[g, k - 1]] : [])));
    segments = segments.slice(1);
    nodeParts = Object.fromEntries(Object.entries(nodeParts).flatMap(([g, k]) => (k > 0 ? [[g, k - 1]] : [])));
    nodes.shift();
    attached.shift();
  }
  // a handrail's or top rail's end or connection that links no rail belongs to its kind of rail in the
  // segment it ends (an end) or in either segment it joins (a connection): the first segment's that has one
  const railKind: Record<string, string> = {
    [CLASS.toprailEnd]: CLASS.toprail,
    [CLASS.toprailConnection]: CLASS.toprail,
    [CLASS.handrailEnd]: CLASS.handrail,
    [CLASS.handrailConnection]: CLASS.handrail,
    [CLASS.plainRailEnd]: CLASS.rail,
  };
  for (const [g, k] of Object.entries(nodeParts)) {
    const kind = railKind[classOf.get(g) ?? ""];
    if (partRails[g] || !kind) continue;
    const rail = [k, k - 1].flatMap((j) => (parts.get(kind) ?? []).filter((t) => componentSegment[t] === j))[0];
    if (rail) partRails[g] = rail;
  }
  // a rail end's finish (its cap, which it links) sits where its end does, on its rail. A plain rail's caps are
  // listed apart: nothing else draws them (no Symb links them), so they are drawn from the railing's data.
  const caps: string[] = [];
  for (const [g, k] of Object.entries(nodeParts)) {
    const end = byGuid.get(g);
    const kindOfEnd = classOf.get(g);
    if (!end || (kindOfEnd !== CLASS.toprailEnd && kindOfEnd !== CLASS.handrailEnd && kindOfEnd !== CLASS.plainRailEnd)) continue;
    for (const t of linksOf(end.data).flatMap((l) => l.targets))
      if (classOf.get(t) === CLASS.railingFinish && nodeParts[t] === undefined) {
        nodeParts[t] = k;
        if (partRails[g]) partRails[t] = partRails[g];
        if (kindOfEnd === CLASS.plainRailEnd) caps.push(t);
      }
  }
  return {
    guid: o.guid,
    story: h.story,
    layer: h.layer,
    id: h.id,
    floor: floorOf(links),
    placement,
    nodes,
    segments,
    parts: named,
    componentSegment,
    ...(Object.keys(nodeParts).length ? { nodeParts } : {}),
    ...(Object.keys(partRails).length ? { partRails } : {}),
    ...(caps.length ? { caps } : {}),
    ...(unusedParts.length ? { unusedParts } : {}),
    ...(leadIn ? { leadIn } : {}),
    ...(attached.some((a) => a) ? { attached } : {}),
    ...segmentHeightsOf(segments, byGuid),
    ...railHeightsOf([...(parts.get(CLASS.rail) ?? []), ...(parts.get(CLASS.handrail) ?? [])], byGuid),
  };
}

/**
 * A railing segment's (or rail's) height: the f64 5 bytes after its ID string ("RAILING SEGMENT - 001"), in AC25 and AC27 files alike,
 * 1.0 m in every segment of Hillside House and Jooste House, 0.9 m in Grow, the height the segment's
 * pattern puts its top rail at (Hillside's infill rails stand from 0.35 to 0.91 m under it, its
 * handrails at 0.9 m), 1.067 m (3 ft 6 in) in Vacation Home, 3.12 m for S-Office's screens. Kept between 5 cm and 10 m.
 */
export function heightAfterId(o: ArchicadObject | undefined): number | null {
  const v = afterId(o, 0);
  return v !== null && v >= 0.05 && v <= 10 ? v : null;
}

/** The k-th f64 after an object's ID (a segment's height, its offset across, its raise), or null when there is no ID. */
export function afterId(o: ArchicadObject | undefined, k: number): number | null {
  if (!o) return null;
  const d = o.data;
  const id = idOf(d);
  if (!id || id.end + 13 + 8 * k > id.limit) return null;
  const v = f64(d, id.end + 5 + 8 * k);
  return Number.isFinite(v) ? v : null;
}

/**
 * Where a stair's or railing's part's ID ends, and where its first section does. The ID follows the element header
 * (headerAt): at once in a tread, riser, stringer or beam, and after five bytes and an empty string in a railing's
 * segment, rail or handrail. It may be empty (Archicad numbers only some of a stair's treads in some files). Archicad 21
 * and 22 keep it 23 bytes after the frame.
 */
function idOf(d: Uint8Array): { end: number; limit: number } | null {
  const f = frameOf(d) ?? frameOfPart21(d);
  if (!f) return null;
  const string = (p: number): number | null => {
    const s = utf16At(d, p);
    return s && s.end <= f.end && s.text.length < 256 ? s.end : null;
  };
  let end: number | null;
  if (f.version === 21 || f.version === 22) end = string(f.at + 23);
  else {
    const start = elementStart(d, f, false);
    const h = start && headerAt(d, start.header, f.end, f.version, 0);
    if (!h) return null;
    end = string(h.end);
    if (end === null) {
      const first = string(h.end + 5);
      end = first === null ? null : string(first);
    }
  }
  return end === null ? null : { end, limit: f.end };
}

/** The framing of an Archicad 21 stair part, whose class chain is one or two versions longer than a wall's (frame21): it ends 06 00 04 00 03 00 00 too. */
function frameOfPart21(d: Uint8Array): Frame | null {
  if (d.length < 70) return null;
  const end = 39 + u32(d, 35);
  if (end > d.length) return null;
  for (let p = 45; p < 60 && p + 7 <= end; p += 2) if (u16(d, p) === 6 && u16(d, p + 2) === 4 && u16(d, p + 4) === 3 && d[p + 6] === 0) return { at: p + 7, end, version: 21 };
  return null;
}

export function segmentHeightsOf(segments: readonly string[], byGuid: ReadonlyMap<string, ArchicadObject>): { segmentHeights?: (number | null)[]; segmentRaises?: number[] } {
  const heights = segments.map((g) => heightAfterId(byGuid.get(g)));
  // a raise only where the segment has a height there (the same layout), and a plausible one
  const raises = segments.map((g, i) => {
    const v = heights[i] !== null ? afterId(byGuid.get(g), 2) : null;
    return v !== null && Math.abs(v) > 1e-9 && Math.abs(v) < 5 ? v : 0;
  });
  return { ...(heights.some((x) => x !== null) ? { segmentHeights: heights } : {}), ...(raises.some((x) => x) ? { segmentRaises: raises } : {}) };
}

/**
 * Each rail's and handrail's height, the same field after its ID ("RAIL - 001", "HANDRAIL - 001"):
 * Hillside's rails stand every 7 cm from 0.07 to 0.91 m under the segment's 1 m, its handrails at
 * 0.9 m, Grow's at 0.92 m. A number out of range is no height: the rail is at its segment's. Exactly 0
 * is a rail on the reference line: Recreation Center's glass-shoe gutters (Railing profile gutter, a U
 * 0.335 m deep the glass stands in) store it, and Archicad's sections show them at the floor, not at
 * the top of the railing.
 */
export function railHeightsOf(rails: readonly string[], byGuid: ReadonlyMap<string, ArchicadObject>): { railHeights?: Record<string, number> } {
  const out: Record<string, number> = {};
  for (const g of rails) {
    const o = byGuid.get(g);
    // (exactly 0: a rail at the reference line, as Recreation Center's glass-shoe gutters are)
    const h = afterId(o, 0) === 0 ? 0 : heightAfterId(o);
    if (h !== null) out[g] = h;
  }
  return Object.keys(out).length ? { railHeights: out } : {};
}

/** A wall as placeAttachedNodes needs it. */
interface HostWall {
  readonly guid: string;
  readonly story: number;
  readonly begin: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
  readonly bottomOffset: number;
}

/** A slab as placeAttachedNodes needs it. */
interface HostSlab {
  readonly guid: string;
  readonly story: number;
  readonly top: number;
  readonly outline: { readonly contours: readonly (readonly { readonly x: number; readonly y: number }[])[]; readonly vertexIds: readonly (readonly number[])[] };
}

/**
 * The railings with each attached node given its point: a slab edge's the slab outline's vertex it names, at
 * the slab's top, a wall's its start or end at the wall's foot (relative to the railing's story, as the other
 * nodes are), when both are on one story; then a node between two others a fraction of the way from the one
 * before to the one after.
 */
export function placeAttachedNodes(structure: Structure, slabs: readonly HostSlab[], walls: readonly HostWall[] = []): Structure {
  if (!structure.railings.some((r) => r.attached)) return structure;
  const byGuid = new Map(slabs.map((s) => [s.guid, s]));
  const wallOf = new Map(walls.map((w) => [w.guid, w]));
  const pointOf = (a: RailingAttachment, story: number): Point3 | null => {
    if ("along" in a) return null;
    if ("wall" in a) {
      const w = wallOf.get(a.wall);
      if (!w || w.story !== story) return null;
      const p = a.end === 0 ? w.begin : w.end;
      return { x: p.x, y: p.y, z: w.bottomOffset };
    }
    const s = byGuid.get(a.slab);
    if (!s || s.story !== story) return null;
    for (let c = 0; c < s.outline.vertexIds.length; c++) {
      const i = s.outline.vertexIds[c].indexOf(a.vertex);
      const p = i >= 0 ? s.outline.contours[c]?.[i] : undefined;
      if (p) return { x: p.x, y: p.y, z: s.top };
    }
    return null;
  };
  const railings = structure.railings.map((r) => {
    const at = r.attached;
    if (!at) return r;
    const placed = r.nodes.map((n, k) => n ?? (at[k] ? pointOf(at[k]!, r.story) : null));
    const nodes = placed.map((n, k) => {
      const a = at[k];
      const p = placed[k - 1];
      const q = placed[k + 1];
      if (n || !a || !("along" in a) || !p || !q) return n;
      return { x: p.x + a.along * (q.x - p.x), y: p.y + a.along * (q.y - p.y), z: p.z + a.along * (q.z - p.z) };
    });
    return { ...r, nodes };
  });
  return { ...structure, railings };
}

// ---- all ---------------------------------------------------------------------------------------

function bump(problems: Record<string, number>, cls: string): void {
  const name = NAME[cls] ?? cls;
  problems[name] = (problems[name] ?? 0) + 1;
}

/** Beams, columns, curtain walls, stairs and railings from a file's objects (see STRUCTURE_CLASSES). */
export function readStructure(objects: ObjectsByClass): Structure {
  const byGuid = new Map<string, ArchicadObject>();
  const classOf = new Map<string, string>();
  for (const cls of STRUCTURE_CLASSES) for (const o of objects.get(cls) ?? []) byGuid.set(o.guid, o), classOf.set(o.guid, cls);
  const problems: Record<string, number> = {};
  const each = <T>(cls: string, read: (o: ArchicadObject) => T | null): T[] => {
    const out: T[] = [];
    for (const o of objects.get(cls) ?? []) {
      let r: T | null = null;
      try {
        r = read(o);
      } catch {
        r = null;
      }
      if (r) out.push(r);
      else bump(problems, cls);
    }
    return out;
  };
  return {
    beams: each(CLASS.beam, (o) => readBeam(o, byGuid, problems)),
    columns: each(CLASS.column, (o) => readColumn(o, byGuid, problems)),
    curtainWalls: each(CLASS.curtainWall, (o) => readCurtainWall(o, byGuid, problems)),
    stairs: each(CLASS.stair, (o) => readStair(o, byGuid)),
    railings: each(CLASS.railing, (o) => readRailing(o, byGuid, problems, classOf)),
    problems,
  };
}

/** For checks: link reading, link types and class GUIDs. */
export const internals = { flightOf, walkOf, linksOf, linked, LINK, CLASS, SLAB_EDGE_HOST, WALL_HOST, HOST_LINK, SEGMENT_START };
