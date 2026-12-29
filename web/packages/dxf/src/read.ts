// DXF import, the reading side. parseDxf (no DOM) reads an ASCII DXF drawing into its drawable
// objects in the file's own units: curves stay parametric, and blocks are expanded through their
// inserts, and external references (xrefs) through the files given for them. dxfPlacements then turns
// them into NewShape geometry in world units (millimetres). It reads
// what write.ts writes, plus the common AutoCAD entities; anything else is counted as skipped.
// packages/dwg/src/read.ts decodes a .dwg file into the same entries, and drawingOf walks them for both.

import { SMOOTH_MAX_FACES, smoothLevels, subdivideMesh } from "@rodeo.build/geom/subdivide";
import type { Affine, GradientStop, NewShape, Pt } from "@rodeo.build/vwx/types";
import { rememberXrefFile } from "./xrefFiles.ts";
import type { DrawnGradient } from "@rodeo.build/vwx/building";
import { clipEntities, clipOf } from "./xclip.ts";
import { proxyGraphic, proxyStyle } from "./dwgProxy.ts";
import { TEXT_ASCENT } from "@rodeo.build/vwx/geometry";
import { helveticaWidths } from "@rodeo.build/vwx/helvetica";
import { dashesCache, paperDashes, type StyleMaker } from "@rodeo.build/vwx/dashes";
import { thickenedFaces } from "./dxfThick.ts";
import { hexBytes, oleFrameCorners, olePictureOf } from "./olePicture.ts";
import { JohabDecoder, johabChar } from "./dxfJohab.ts";
import { islandRings } from "./fillRings.ts";

export { dashesCache, paperDashes, type StyleMaker };
import type { MeshView } from "@rodeo.build/format";
import { decodeLatin1 } from "@rodeo.build/format";
import { decodeLatin1Routed } from "./decodeLatin1Route.ts";

/**
 * Most objects one drawing may expand to, blocks and arrays included. A drawing of 300,000
 * places in about 2 s and holds about 1.4 GB, so this keeps a drawing well inside a tab's memory.
 */
/**
 * Most block copies one drawing may make: a block that inserts itself through several levels grows
 * without bound, so past this the copies stop (a drawing with this many is a damaged one or a bomb).
 */
const MAX_COPIES = 10_000_000;
/** Deepest block nesting that is expanded; deeper inserts are skipped. */
const MAX_DEPTH = 32;
/** Angle step when a bulge or an ellipse is sampled into a polyline, in degrees. */
const STEP_DEG = 8;
/**
 * An arc that bulges from its chord by less than this share of the chord's length is drawn as the
 * chord: it looks straight at any zoom, and as an arc it would be sized by its whole circle, which
 * for an arc of under a degree can be kilometres across and pull the view far from the drawing.
 */
const FLAT_BULGE = 1e-4;
const DEG = Math.PI / 180;
const TWO_PI = 2 * Math.PI;
/** A DXF text height is the cap height, about 0.72 of the em that openvwx stores as text size (see write.ts). */
const CAP_HEIGHT = 0.72;
/** AutoCAD's 3-on-5 line spacing: a baseline-to-baseline pitch of 5/3 of the cap height at line spacing factor 1 (group 44). */
const LEADING = 5 / 3;
/** Most dashes one hatch's pattern may be cut into; a denser one is skipped. */
/** Most faces the meshes of one drawing may hold; a mesh that would pass it is skipped. */
const BLACK = 0x000000;

/** Millimetres per unit for each $INSUNITS code. Unset (0) and unknown codes count as millimetres. */
const MM_PER_INSUNITS: Readonly<Record<number, number>> = {
  1: 25.4, // inches
  2: 304.8, // feet
  3: 1609344, // miles
  4: 1, // millimetres
  5: 10, // centimetres
  6: 1000, // metres
  7: 1e6, // kilometres
  8: 2.54e-5, // microinches
  9: 0.0254, // mils
  10: 914.4, // yards
  11: 1e-7, // angstroms
  12: 1e-6, // nanometres
  13: 0.001, // microns
  14: 100, // decimetres
  15: 1e4, // decametres
  16: 1e5, // hectometres
  17: 1e12, // gigametres
};

/** AutoCAD's index colours (ACI) 1 to 255 as 0xRRGGBB, at their own index; 0 and 256 mean by block and by layer. */
const ACI: readonly number[] = aciColors();

/**
 * The fill of a 3D surface drawn in index 7. Index 7 is black on paper, which suits a drawing, but a
 * surface drawn black shades to a flat dark shape. So it takes ACI 9, the lightest neutral of the
 * index table, and keeps its black pen. Other 3D importers leave a face with no colour of its own to
 * the drawing's own fill, and the 3D view has no grey of its own to reuse.
 */
const SURFACE_INDEX_7 = ACI[9];

/** The fill of a 3D surface that is drawn in index 7, or undefined for a surface that draws in its own colour. */
export function surfaceFill(style: DxfStyle): number | undefined {
  // a MATERIAL that overrides the colour (see DxfMaterial) fills the surface; the pen keeps the entity's own colour
  if (style.material?.color !== undefined) return style.material.color;
  return style.index === 7 ? SURFACE_INDEX_7 : undefined;
}

function aciColors(): number[] {
  const out = [BLACK, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0];
  // 10 to 249: 24 hues 15° apart, each at five brightnesses, at full and at half saturation
  const values = [1, 0.8, 0.6, 0.5, 0.3];
  for (let i = 10; i < 250; i++) {
    const j = (i - 10) % 10;
    out.push(hsv(Math.floor((i - 10) / 10) * 15, j % 2 === 0 ? 1 : 0.5, 255 * values[j >> 1]));
  }
  out.push(0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff);
  return out;
}

/** A colour from hue (degrees), saturation (0..1) and value (0..255), each channel rounded down as AutoCAD's table is. */
function hsv(h: number, s: number, v: number): number {
  const ch = (n: number): number => {
    const k = (n + h / 60) % 6;
    return Math.floor(v - v * s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return (ch(5) << 16) | (ch(3) << 8) | ch(1);
}

/** An index colour as 0xRRGGBB. 7 is white on AutoCAD's black screen and black on paper, as here. */
export function aciColor(index: number): number {
  return index === 7 ? BLACK : (ACI[Math.abs(Math.round(index))] ?? BLACK);
}

/** DXF TEXT horizontal justification (group 72) to openvwx alignment: 1 left, 2 centre, 3 right. */
const H_ALIGN: Readonly<Record<number, number>> = { 0: 1, 1: 2, 2: 3, 3: 1, 4: 2, 5: 1 };
/** DXF TEXT vertical justification (group 73) to openvwx alignment: 1 top, 2 top baseline, 3 centre, 5 bottom. */
const V_ALIGN: Readonly<Record<number, number>> = { 0: 2, 1: 5, 2: 3, 3: 1 };

/**
 * A drawable object in the file's units. Curves are arcs (radiusY set when they are elliptical;
 * angles are then parametric) or sampled polylines.
 */
export type DxfShape =
  /** z: the point's height in file units, kept when the file gives one (a plan shape is not placed at it) */
  | { readonly kind: "point"; readonly at: Pt; readonly z?: number }
  /** z: the two ends' heights, kept when the file gives a 3D line; the plan is what is drawn */
  | { readonly kind: "line"; readonly a: Pt; readonly b: Pt; readonly z?: readonly [number, number] }
  /** z: each point's height, kept for a 3D polyline (flag 8); the plan is what is drawn */
  | { readonly kind: "polyline"; readonly points: readonly Pt[]; readonly closed: boolean; readonly z?: readonly number[] }
  /**
   * an IMAGE whose file was given beside the drawing: its four corners in world order (the picture's own rectangle), and its
   * clip boundary when it has one (null for none). `inverted` (group 290 = 1, clip mode "inside") shows the picture outside the
   * boundary and hides it inside. `fade` (283, 0 to 100) fades it toward the paper. `brightness` (281) and `contrast` (282)
   * are read and kept but not applied (AutoCAD's formula is not published). `transparent` is the transparency bit (70 bit 8),
   * kept and not applied (AutoCAD applies it to a bitonal picture's background, which the file does not name).
   */
  | {
      readonly kind: "picture";
      readonly corners: readonly [Pt, Pt, Pt, Pt];
      readonly clip: readonly Pt[] | null;
      readonly file: string;
      readonly bytes: Uint8Array;
      readonly inverted?: boolean;
      readonly fade?: number;
      readonly brightness?: number;
      readonly contrast?: number;
      readonly transparent?: boolean;
    }
  | {
      readonly kind: "arc";
      readonly center: Pt;
      readonly radius: number;
      readonly radiusY?: number;
      /** degrees, counter-clockwise from +x */
      readonly startAngle: number;
      readonly sweepAngle: number;
    }
  | {
      readonly kind: "text";
      readonly at: Pt;
      readonly text: string;
      /** DXF text height (cap height), in file units */
      readonly height: number;
      /** degrees, counter-clockwise from +x */
      readonly rotation: number;
      /** openvwx alignment, see H_ALIGN and V_ALIGN */
      readonly hAlign: number;
      readonly vAlign: number;
      /** the text style's font file as the file names it ("txt", "arial.ttf"); absent when the text has none */
      readonly font?: string;
      /** the style's width factor: the text is stretched this much along its baseline (absent is 1, normal) */
      readonly widthFactor?: number;
      /** the style's oblique angle in degrees: the text leans this far from upright (absent is 0, upright) */
      readonly oblique?: number;
    }
  /** an area filled in the entity's colour: its loops, even-odd (a hole is a loop inside another) */
  | { readonly kind: "fill"; readonly rings: readonly (readonly Pt[])[] }
  /** a hatch pattern's lines, cut to its dashes */
  | { readonly kind: "strokes"; readonly segments: readonly (readonly [Pt, Pt])[] };

/** A line type's name and its pattern: dashes (positive), gaps (negative) and dots (0), in file units. */
export interface DxfLineType {
  readonly name: string;
  readonly dashes: readonly number[];
  /** the line type's extended data (XDATA), by application, as the file gives it; absent when none */
  readonly xdata?: XData;
}

/** A text style from a drawing's STYLE table, by its name (upper case). */
export interface DxfTextStyle {
  /** the primary font file as the file names it ("txt", "arial.ttf"); empty for none */
  readonly font: string;
  /** the width factor (group 41), 1 when not given */
  readonly widthFactor: number;
  /** the oblique angle in degrees (group 50, which the file gives in degrees), 0 for upright */
  readonly oblique: number;
  /** the fixed text height (group 40); 0 when each text gives its own height */
  readonly height: number;
  /** the style's extended data (XDATA), by application, as the file gives it; absent when none */
  readonly xdata?: XData;
}

/** How an entity draws, from its own settings, its layer's and the insert's it is in. */
export interface DxfStyle {
  /** 0xRRGGBB */
  readonly color: number;
  /** the index colour (ACI) the colour came from, after ByLayer and ByBlock; absent for a true colour or none */
  readonly index?: number;
  /** pen weight in millimetres; null for the drawing's default */
  readonly weight: number | null;
  /** null when continuous */
  readonly lineType: DxfLineType | null;
  /** how opaque it is, 0 (clear) to 1; absent when opaque (a DXF's transparency, 440, or its layer's; an SVG's opacities) */
  readonly opacity?: number;
  /**
   * a fill's gradient, when it has one Rodeo can lay (a gradient HATCH, an SVG gradient fill): its stops and its
   * map in the file's units (dxfPlacements turns them into millimetres). `color` stays its first or middle colour,
   * the fallback when the gradient can't be made.
   */
  readonly gradient?: DrawnGradient;
  /**
   * the MATERIAL the entity is drawn with, as AutoCAD resolves it (its own 347, else its layer's; ByBlock takes its insert's;
   * Global and an unnamed one take none). A 3D surface or solid is filled in the material's colour (surfaceFill) and takes
   * its opacity where the entity sets none (materialStyle); its pen, and every 2D object, keeps the entity's colour. Absent
   * when none applies.
   */
  readonly material?: DxfMaterial;
}

/**
 * A MATERIAL object: its name and what Rodeo can show of it. `color` is the diffuse colour as 0xRRGGBB, when the material
 * overrides the entity's colour (diffuse method 71 = 1, with the colour in 91) and no diffuse map is named; `opacity` is
 * 0 to 1 (140) when it is see-through; `map` is the diffuse map's picture file name (3), which is not in the drawing and
 * is not loaded. A map that is used (source 72 = 1) takes the colour's place, so a map material shows its entity's own colour.
 */
export interface DxfMaterial {
  readonly name: string;
  readonly color?: number;
  readonly opacity?: number;
  readonly map?: string;
}

export interface DxfEntity {
  /** the DXF entity type it came from, e.g. "LWPOLYLINE" */
  readonly type: string;
  /** the DXF layer name ("0" when the file gives none) */
  readonly layer: string;
  readonly shape: DxfShape;
  readonly style: DxfStyle;
  /** the entity's handle (group 5, upper case hex), which GROUP objects name their members by; absent when the file gives none */
  readonly handle?: string;
  /** the extended data (XDATA) the entity carries: each application's name (1001) to its groups (1000 to 1071) as code and value; absent when none */
  readonly xdata?: Readonly<Record<string, readonly XDataPair[]>>;
  /** an attribute's or an attribute definition's own facts (ATTRIB, ATTDEF), which its text does not carry; absent for other entities */
  readonly attribute?: DxfAttribute;
}

/**
 * The facts of an attribute (ATTRIB) or an attribute definition (ATTDEF) that its drawn text does not show. The DWG
 * reader hands its attributes on as the same groups, so both readers give the same values. `tag` is group 2, `flags`
 * group 70 (1 invisible, 2 constant, 4 verify, 8 preset) and `fieldLength` group 73, all as the file gives them.
 * `block` is the name of the INSERT an ATTRIB belongs to ("" when it stands alone, and for a definition). A definition
 * also has its `prompt` (group 3) and its `defaultValue` (group 1, the value its text is given by default), both as the
 * file gives them.
 */
export interface DxfAttribute {
  readonly kind: "ATTRIB" | "ATTDEF";
  readonly tag: string;
  readonly block: string;
  readonly flags: number;
  readonly fieldLength: number;
  readonly prompt?: string;
  readonly defaultValue?: string;
}

/** One group of extended data (XDATA): its group code (1000 to 1071) and its value as the file writes it. */
export interface XDataPair {
  readonly code: number;
  readonly value: string;
}

/** A GROUP object: its name in the ACAD_GROUP dictionary and the entities it holds, as indices into DxfDrawing.entities. */
export interface DxfGroup {
  readonly name: string;
  /** the indices of its members in DxfDrawing.entities (a block's member is its copy in every insert of it) */
  readonly entities: readonly number[];
}

/**
 * A LIGHT (or the SUN object, which has no place in the drawing). A point light is kind "point", a spot "spot" and
 * a distant light "distant"; the SUN gives its date and time instead of a position.
 */
export interface DxfLight {
  readonly kind: "point" | "spot" | "distant" | "sun";
  /** the light's name (group 1); empty for a SUN */
  readonly name: string;
  /** false when the light is off (status 290 is 0) */
  readonly on: boolean;
  /** the intensity (group 40), in the file's own units; 1 when not given */
  readonly intensity: number;
  /** the layer the LIGHT is on (absent for a SUN) */
  readonly layer?: string;
  /** where it is, in drawing file units after the inserts' transform (a distant light shines from here to its target); absent for a SUN */
  readonly at?: { readonly x: number; readonly y: number; readonly z: number };
  /** what a spot or distant light points at (group 11), in drawing file units; absent for a point light and a SUN */
  readonly target?: { readonly x: number; readonly y: number; readonly z: number };
  /** the colour as 0xRRGGBB, from the true colour (421) or the index colour (63); absent when neither is given */
  readonly color?: number;
  /** the index colour (ACI) the colour came from, when the file gave one */
  readonly index?: number;
  /** a SUN's Julian day (group 91) */
  readonly julianDay?: number;
  /** a SUN's time of day in milliseconds from midnight (group 92), as the file writes it */
  readonly millisOfDay?: number;
}

/** A surface of 3D faces (a 3DFACE, a polyface or polygon mesh, a MESH), in world coordinates. */
export interface DxfMesh {
  /** the DXF entity type it came from, e.g. "3DFACE" */
  readonly type: string;
  /** the DXF layer name ("0" when the file gives none) */
  readonly layer: string;
  readonly style: DxfStyle;
  /** the fill when it is not the colour of the style: a surface in index 7 (see surfaceFill); absent for its own colour */
  readonly fill?: number;
  /** faces in world file units, each a flat x, y, z list of its corners (three or more) */
  readonly faces: readonly (readonly number[])[];
}

/** A 3D solid, region or body as the walk finds it: its ACIS data, still to be meshed (packages/acis/src/solids.ts). */
export interface DxfSolid {
  /** "3DSOLID", "REGION" or "BODY" */
  readonly type: string;
  readonly layer: string;
  readonly style: DxfStyle;
  /** where the inserts it is in put it: from the data's coordinates to world file units */
  readonly m3: Affine3;
  /**
   * SAT text or SAB bytes (see Entry.data): the same array for every insert of one block's solid in read.ts, a copy for
   * each in dxf.wasm and dwg.wasm (meshSolids tells them apart by their bytes)
   */
  readonly data: Uint8Array;
}

/**
 * A solid that several inserts place (one block's solid, a MINSERT array's copies), meshed once by meshSolids
 * (packages/acis/src/solids.ts): the importer makes it a symbol and places it once for each of `places`.
 */
export interface DxfSolidSymbol {
  /** "3DSOLID", "REGION", "BODY" or a surface type */
  readonly type: string;
  /** the layer every insert puts it on, which its mesh and its instances take */
  readonly layer: string;
  readonly style: DxfStyle;
  /** the fill when it is not the colour of the style (see DxfMesh.fill) */
  readonly fill?: number;
  /** its triangles, 9 numbers each (three x, y, z corners), facing out, in the ACIS data's own coordinates (file units) */
  readonly triangles: Float32Array;
  /** where each insert puts it, as DxfSolid.m3: from those coordinates to world file units, in the file's order */
  readonly places: readonly Affine3[];
}

/**
 * A PDF underlay's placement: one page of its PDF file, whose points (y up, 72 to the underlay's unit) go to file units
 * by `origin` (the page's lower left corner, which the insertion point is), `ex` (one underlay unit along the page's
 * x, with the scales and the turn in it) and `ey` (along its y). `clip` is the clip boundary in underlay units from
 * the origin, unscaled and unturned, when clipping is on (null for none). `upright` is false when the underlay's
 * normal is not +Z, which a plan can't show in place. `outline` is the clip outline the reader already draws, the
 * entity the importer takes out when the page itself is drawn.
 */
export interface DxfUnderlayFrame {
  /** the PDF file name the underlay names (its definition's file, as the drawing gives it) */
  readonly file: string;
  /** the page the underlay names (its definition's name, "1" for the first page), or "" */
  readonly page: string;
  readonly layer: string;
  readonly origin: Pt;
  readonly ex: Pt;
  readonly ey: Pt;
  readonly clip: readonly Pt[] | null;
  /** the fade, 0 to 80 (group 282): the page is drawn this much paler */
  readonly fade: number;
  readonly upright: boolean;
  readonly outline: DxfShape | null;
}

export interface DxfDrawing {
  readonly entities: readonly DxfEntity[];
  /** the 3D surfaces, in file units (empty when there are none) */
  readonly meshes: readonly DxfMesh[];
  /** the solids, regions and bodies, which meshSolids (packages/acis/src/solids.ts) turns into meshes; empty once it has */
  readonly solids: readonly DxfSolid[];
  /** the solids several inserts place, which meshSolids makes once each (see DxfSolidSymbol); absent or empty when there are none */
  readonly solidSymbols?: readonly DxfSolidSymbol[];
  /** objects left out, counted by DXF type ("HATCH", "DIMENSION", ...) */
  readonly skipped: Readonly<Record<string, number>>;
  /** how many solids meshSolids drew with fewer triangles than they have, so that all of them fit (each insert of one counted); absent when none */
  readonly simplified?: number;
  /** millimetres per file unit, from $INSUNITS */
  readonly mmPerUnit: number;
  /** the layers that are off or frozen, by upper-case name: what is on them is not shown */
  readonly hiddenLayers: ReadonlySet<string>;
  /** the layer the file was saved on ($CLAYER, group 8), when it names one: a file opened as a drawing of its own starts on its class */
  readonly currentLayer?: string;
  /** the external references the drawing defines, each with whether its file was given */
  readonly xrefs: readonly DxfXref[];
  /** the named views of the VIEW table, in millimetres and z up (the importer saves them as views); absent or empty when there are none */
  readonly views?: readonly MeshView[];
  /** the file names of IMAGEs whose picture was not given beside the drawing (their outlines are drawn instead) */
  readonly missingImages?: readonly string[];
  /** the PDF files of PDF underlays: each underlay's page is not drawn, only its clip outline, which is on the file's name here */
  readonly underlays?: readonly string[];
  /** each PDF underlay's page frame (see DxfUnderlayFrame), in file order; absent when there are none */
  readonly underlayFrames?: readonly DxfUnderlayFrame[];
  /** every TABLES record with extended data (XDATA), in file order; absent when there are none (see DxfTableRecord) */
  readonly tableRecords?: readonly DxfTableRecord[];
  /** the GROUP objects of the drawing, each with the indices of its members in `entities` (empty when there are none) */
  readonly groups?: readonly DxfGroup[];
  /** the LIGHT entities and the SUN object of the drawing (empty when there are none) */
  readonly lights?: readonly DxfLight[];
  /** the paper-space layouts (sheets) of the drawing, in tab order; absent when it has none (see layoutSourcesOf) */
  readonly layouts?: readonly DxfLayout[];
}

/** A layout (sheet) of a DXF or DWG drawing: its paper and what is on it, with the viewports that show the model on it. */
export interface DxfLayout {
  /** the layout's name (LAYOUT 1), or "Paper space" for a drawing without layouts */
  readonly name: string;
  /** the sheet in millimetres, its plot turned a quarter (73 odd) swapping width and height */
  readonly width: number;
  readonly height: number;
  /** what is on the paper, in millimetres with the sheet's centre at 0, 0: read as the model is, by drawingOf (no layouts of its own) */
  readonly paper: DxfDrawing;
  /** the viewports on the sheet (paper id 1 left out, and those switched off) */
  readonly viewports: readonly DxfLayoutViewport[];
}

/** A paper-space viewport: where it is on the sheet, the model point it looks at and at what scale, in millimetres. */
export interface DxfLayoutViewport {
  /** its centre on the sheet, in millimetres from the sheet's centre */
  readonly centre: Pt;
  /** its size on the sheet, in millimetres */
  readonly width: number;
  readonly height: number;
  /** the model point it looks at, in world millimetres (the drawing's own units scaled as the model is) */
  readonly at: Pt;
  /** the scale: model millimetres per paper millimetre, so 1:scale */
  readonly scale: number;
  /** the names of the layers frozen in this viewport (its 331 handles), as the layers are named */
  readonly frozen: readonly string[];
  /** how far the drawing is turned on the sheet, in degrees anticlockwise (the view twist, 51) */
  readonly rotation: number;
  /** its clip boundary (340) when that isn't its rectangle, in millimetres from the sheet's centre */
  readonly clip?: readonly Pt[];
  /** true when it looks at the model from the side or in 3D: not applied, it is drawn as a plan */
  readonly tilted: boolean;
  /** true when its clip boundary couldn't be read: it is the full rectangle */
  readonly clipped: boolean;
  /** its render mode (VIEWPORT 281): 0 2D optimized, 1 wireframe, 2 hidden line, 3 to 6 shaded; 0 when the file gives none */
  readonly style: number;
  /**
   * a view from the side or in 3D, in millimetres (the model's units scaled as the model is): its target, the unit way it
   * looks from (from the target to the eye), its twist in degrees, the view's centre from the target in its own axes, and
   * its height. Absent for a plan and for a view an old (pre-2000) file keeps in extended data.
   */
  readonly view3d?: {
    readonly target: { readonly x: number; readonly y: number; readonly z: number };
    readonly direction: { readonly x: number; readonly y: number; readonly z: number };
    readonly twist: number;
    readonly centre: Pt;
    readonly height: number;
  };
}

/** A layout before its paper is read: its tab order, paper, the paper-space entries and VIEWPORT entries on it. */
export interface LayoutSource {
  readonly name: string;
  readonly tab: number;
  /** millimetres per paper unit: 25.4 for inches (PLOTSETTINGS 72 is 0), else 1; the paper's coordinates are in these units */
  readonly paperMm: number;
  /** the sheet in millimetres (44 and 45 are millimetres whatever 72 says), its plot turned a quarter swapping the two (73 odd) */
  readonly width: number;
  readonly height: number;
  /** the paper-space entities, in file order (the sheet's own block's and those flagged paper space) */
  readonly entries: readonly Entry[];
  /** the VIEWPORT entries of the sheet, the paper's own (id 1) among them */
  readonly viewports: readonly Entry[];
  /** the layer names by upper-case handle, for the viewports' frozen layers */
  readonly layerNames: ReadonlyMap<string, string>;
  /**
   * the layout's limits (LAYOUT 10 and 11), in paper units: where the paper's edges are. Paper space's 0, 0 is the corner of
   * the printable area, so the limits run from minus the margins (-20, -7.5 to 277, 202.5 on an A4 sheet across with
   * 20 and 7.5 mm margins); absent when the file gives none
   */
  readonly limits?: { readonly min: Pt; readonly max: Pt };
}

/** The paper spaces of a drawing as the file gives them: the sheets, and what could not be placed on one. */
export interface PaperSource {
  readonly sheets: readonly LayoutSource[];
  /** layouts with no entities and no viewports, left out and counted */
  readonly empty: number;
  /** paper-space entities no layout owns, counted as skipped */
  readonly orphans: number;
}

/** A GROUP object as the OBJECTS section gives it, before its members are found among the entities: its name and member handles. */
export interface DxfGroupDef {
  readonly name: string;
  readonly handles: readonly string[];
}

/** An external reference (xref) a drawing attaches: the name its inserts give, the file it came from and whether it overlays. */
export interface DxfXref {
  readonly name: string;
  /** the file it was attached from, as the drawing gives it */
  readonly path: string;
  /** an overlay is not shown inside another xref */
  readonly overlay: boolean;
  /** true when its file was given and read, so its objects are drawn */
  readonly found: boolean;
}

/** An xref block as a drawing defines it: its name, file and overlay flag, and the base point its inserts put at their point. */
export interface XrefDef {
  readonly name: string;
  readonly path: string;
  readonly overlay: boolean;
  /** in the file's own units */
  readonly base: Pt;
}

/**
 * A drawing read as the file of an external reference: its model space, blocks, tables, units and
 * the xrefs it defines, which is what the walk reads of it. The same shape reads a drawing of one's own.
 */
export interface XrefSource {
  readonly entities: readonly Entry[];
  readonly blocks: ReadonlyMap<string, Block>;
  readonly tables: DxfTables;
  /** its $INSUNITS code, which scales it into the drawing it is inserted in */
  readonly insunits: number;
  /** $CLAYER, the layer the file was saved on */
  readonly currentLayer?: string;
  readonly xrefs: readonly XrefDef[];
  /** the GROUP objects the file defines (its own drawing's; an xref's are not used) */
  readonly groups?: readonly DxfGroupDef[];
  /** the SUN object the file defines, which is not in the drawing's entities */
  readonly sun?: readonly DxfLight[];
  /** the paper spaces (layouts) the file defines; absent for an xref, which has none drawn */
  readonly paper?: PaperSource;
  /** the MATERIAL objects the file defines, by upper-case handle (its own; an xref's entities resolve against its own) */
  readonly materials?: ReadonlyMap<string, DxfMaterial>;
}

/** A layer's own colour, line type and weight, and whether it is shown. */
export interface DxfLayer {
  /** 0xRRGGBB */
  readonly color: number;
  /** the index colour (ACI) it was given, absent for a true colour */
  readonly index?: number;
  /** its line type's name; "" for continuous */
  readonly lineType: string;
  /** hundredths of a millimetre; negative for the drawing's default */
  readonly weight: number;
  /** false when it is off or frozen */
  readonly shown: boolean;
  /** how opaque its objects are, 0 to 1 (its AcCmTransparency extended data); absent when opaque */
  readonly opacity?: number;
  /** the layer's extended data (XDATA), by application, as the file gives it (see DxfEntity.xdata); absent when none */
  readonly xdata?: XData;
  /** the handle (upper case) of the MATERIAL its 347 names; absent when it names none (ByLayer) */
  readonly material?: string;
}

/** Extended data by application name (1001) to its groups (1000 to 1071), as DxfEntity.xdata keeps it. */
export type XData = Readonly<Record<string, readonly XDataPair[]>>;

/** What the tables give the entities: layers and line types by upper-case name, and $LTSCALE. */
export interface DxfTables {
  readonly layers: ReadonlyMap<string, DxfLayer>;
  readonly lineTypes: ReadonlyMap<string, DxfLineType>;
  /** the text styles by upper-case name (the STYLE table, or the DWG STYLE objects) */
  readonly styles: ReadonlyMap<string, DxfTextStyle>;
  /** the drawing's line type scale */
  readonly ltscale: number;
  /** the VIEW table's named views, as the file gives them (see DxfView); absent when the reader has none */
  readonly views?: readonly DxfView[];
  /** every table record that carries extended data, in file order (see DxfTableRecord); absent when none */
  readonly records?: readonly DxfTableRecord[];
}

/**
 * A record of one of the TABLES (LAYER, STYLE, LTYPE, VIEW, VPORT, UCS, DIMSTYLE, BLOCK_RECORD or APPID) that carries
 * extended data: its table, its name (group 2) and its XDATA, as DxfEntity.xdata gives it. A record with no XDATA is
 * not listed. The names repeat in a VPORT table (several *ACTIVE records), so a record is found by its place in the list.
 */
export interface DxfTableRecord {
  /** the table's record type, e.g. "LAYER" or "BLOCK_RECORD" */
  readonly table: string;
  /** the record's name (group 2) */
  readonly name: string;
  readonly xdata: XData;
}

/** A named view of the VIEW table as the file gives it, in file units. */
export interface DxfView {
  readonly name: string;
  /** the view's height and width at its target (40, 41) */
  readonly height: number;
  readonly width: number;
  /** the view's centre (10, 20), in its own plane, from its target */
  readonly centre: Pt;
  /** the direction from the target toward the eye (11, 21, 31) */
  readonly direction: readonly [number, number, number];
  /** the target point (12, 22, 32) */
  readonly target: readonly [number, number, number];
  /** the lens length in millimetres (42) and the twist angle in degrees (50) */
  readonly lens: number;
  readonly twist: number;
  /** a perspective view (71, its value 1); a parallel one otherwise */
  readonly perspective: boolean;
  /** the view's extended data (XDATA), by application, as the file gives it; absent when none */
  readonly xdata?: XData;
}

const NO_TABLES: DxfTables = { layers: new Map(), lineTypes: new Map(), styles: new Map(), ltscale: 1, views: [] };
/** How an entity draws when nothing says otherwise, and what by block means outside any insert. */
const PLAIN: DxfStyle = { color: BLACK, weight: null, lineType: null };

// ---- reading the file -------------------------------------------------------------

/** A group code and its value. */
export interface Pair {
  readonly code: number;
  readonly value: string;
}

/** An entity or table record: its type and the pairs after it. */
export interface Entry {
  readonly type: string;
  readonly pairs: Pair[];
  /**
   * A 3DSOLID, REGION or BODY's ACIS data, ready for a parser: SAB bytes (they start with "ACIS
   * BinaryFile") or SAT text bytes. Absent for other entities and when the file stores none.
   */
  readonly data?: Uint8Array;
  /**
   * An INSERT's clip (XCLIP): the boundary, in its block's coordinates, that only the part of the
   * block inside is drawn within (see xclip.ts). Absent when it is not clipped.
   */
  readonly clip?: readonly Pt[];
  /**
   * A MLINE's style: the MLINESTYLE object its 340 names, as an entry of its own (its groups as the DXF
   * gives them, read by mlineStyleOf). Absent when the file names none, or it is not in the OBJECTS section.
   */
  readonly mlineStyle?: Entry;
}

/** A block definition: its base point and the entities in it. */
export interface Block {
  readonly base: Pt;
  /** the base point's z (0 when it has none) */
  readonly baseZ: number;
  readonly entries: readonly Entry[];
  /** the block's own name, where the map keys it otherwise (the DWG readers key blocks by handle or by order) */
  readonly name?: string;
}

interface Vertex {
  readonly p: Pt;
  readonly bulge: number;
  /** the width (40) at the start and (41) at the end of the segment this vertex starts, when the file gives one */
  readonly start?: number;
  readonly end?: number;
}

/** Where the entities being read sit: the transform into file units, the layer they inherit and the block depth. */
export interface Place {
  readonly m: Affine;
  /** the same transform in 3D, into world file units: `m` is its plan view for the entities on the plane */
  readonly m3: Affine3;
  /** layer of the INSERT that brought them in, or null at the top level */
  readonly layer: string | null;
  /** the xref names their layers are under, as "SITE PLAN|" (empty outside any xref) */
  readonly prefix: string;
  readonly depth: number;
  /** the blocks being expanded round them, so that a block placed inside itself is not expanded again */
  readonly inside?: readonly string[];
  /** how the INSERT that brought them in draws, which is what their by block settings take */
  readonly byBlock: DxfStyle;
  /** true when the entities are a layout's paper space, which is read where the model's paper flag would skip them */
  readonly paper?: boolean;
}

export interface Walk {
  /** what the walk reads blocks, tables, units and xrefs by: the drawing's own, or an xref's while inside it */
  blocks: ReadonlyMap<string, Block>;
  tables: DxfTables;
  insunits: number;
  xrefs: ReadonlyMap<string, XrefDef>;
  /** the MATERIAL objects of the drawing (or of the xref being drawn), by upper-case handle */
  materials: ReadonlyMap<string, DxfMaterial>;
  /** the files given to external references, by upper-case name */
  readonly sources: ReadonlyMap<string, XrefSource>;
  /** the picture files given beside the drawing, by upper-case base name (see imageKey) */
  readonly images: ReadonlyMap<string, Uint8Array>;
  /** the IMAGE file names that were not given */
  readonly missing: Set<string>;
  /** the PDF file names of PDF underlays, whose pages Rodeo does not draw (their clip outlines are drawn) */
  readonly underlays: Set<string>;
  /** the page frames of the PDF underlays, in file order */
  readonly underlayFrames: DxfUnderlayFrame[];
  /** the xrefs being drawn, outermost first: an xref is not drawn inside itself */
  readonly open: string[];
  /** the layers of xrefs that are off or frozen, by upper-case name */
  readonly hidden: Set<string>;
  readonly entities: DxfEntity[];
  readonly skipped: Record<string, number>;
  /** block copies made so far, arrays included */
  copies: number;
  readonly meshes: DxfMesh[];
  readonly solids: DxfSolid[];
  /** rays and construction lines (RAY, XLINE), which have no end: drawn to the drawing's extents once the walk is done */
  readonly rays: { readonly type: string; readonly layer: string; readonly style: DxfStyle; readonly a: Pt; readonly d: Pt }[];
  /** the entry being read, so the entities it makes can keep its handle and extended data */
  current: Entry | null;
  /** the LIGHT entities read so far */
  readonly lights: DxfLight[];
  /** the faces the drawing's smoothed meshes may still have */
  room: number;
  /** the last mesh when it is a run of 3DFACEs, which the next 3DFACE on its layer in its colour joins */
  faceRun: { readonly layer: string; readonly color: number; readonly index: number | undefined; readonly material: string; readonly faces: number[][]; readonly mesh: DxfMesh } | null;
}

const IDENTITY: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
/** A 3D transform as 12 numbers, row-major: the 3x3 linear part, then the translation. */
export type Affine3 = readonly number[];
const IDENTITY3: Affine3 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/**
 * Reads an ASCII DXF drawing. Throws when the text is not a DXF drawing at all. `xrefs` gives the
 * files of its external references by upper-case name (see dxfSource); one not given is left out.
 */
export function parseDxf(
  text: string | Iterable<string> | Uint8Array,
  xrefs: ReadonlyMap<string, XrefSource> = new Map(),
  images: ReadonlyMap<string, Uint8Array> = new Map(),
): DxfDrawing {
  const file = dxfSource(text);
  return drawingOf(file.entities, file.blocks, file.insunits, file.tables, file.xrefs, xrefs, images, { groups: file.groups, sun: file.sun, paper: file.paper, materials: file.materials, currentLayer: file.currentLayer });
}

/**
 * Reads a DXF file as a drawing of its own or as the file of an external reference: its model space,
 * blocks, tables, units and the xrefs it defines. Throws when the text is not a DXF drawing at all.
 */
export function dxfSource(text: string | Iterable<string> | Uint8Array): XrefSource {
  const sections = sectionsOf(readPairs(text));
  if (sections.size === 0) throw new Error("no SECTION found, so this is not a DXF drawing");
  const header = sections.get("HEADER");
  const acds = acdsOf(entriesOf(sections.get("ACDSDATA") ?? []));
  const objects = objectsByHandle(entriesOf(sections.get("OBJECTS") ?? []));
  const { blocks, xrefs } = blocksOf(withMlineStyles(withClips(withAcis(entriesOf(sections.get("BLOCKS") ?? []), acds), objects), objects));
  const tables = entriesOf(sections.get("TABLES") ?? []);
  const entityList = entriesOf(sections.get("ENTITIES") ?? []);
  const source: XrefSource = {
    entities: leadersNamed(withMlineStyles(withClips(withAcis(withImages(withUnderlays(withProxyGraphics(inDrawOrder(entityList, objects)), objects), objects), acds), objects), objects), tables),
    blocks,
    tables: tablesOf(tables, headerNum(header, "$LTSCALE", 40, 1)),
    insunits: insUnits(header),
    currentLayer: headerText(header, "$CLAYER", 8),
    xrefs,
    groups: groupDefsOf(objects),
    sun: [...objects.values()].filter((o) => o.type === "SUN").map(sunOf),
    paper: paperSourceOf(objects, tables, entityList, blocks, header),
    materials: materialsOf(objects),
  };
  // the file, for a read with xref files in dxf.wasm or dwg.wasm (xrefFiles.ts); pieces of text are not kept
  if (typeof text === "string" || text instanceof Uint8Array) rememberXrefFile(source, ["dxf", text]);
  return source;
}

/** How much of a file's start is searched for its header's $DWGCODEPAGE. */
const HEADER_SCAN = 64 * 1024;

/** The label dxfCodePage gives Johab (ANSI_1361), which TextDecoder does not know: dxfTextDecoder reads it. */
export const JOHAB = "johab";

/**
 * The encoding a DXF file's text is in when its bytes are not UTF-8: the code page its $DWGCODEPAGE names in the
 * header at the start of `head` (ANSI_932 is Shift-JIS, ANSI_936 GBK, ANSI_949 EUC-KR, ANSI_950 Big5, ANSI_1251
 * windows-1251 and so on, and ANSI_1361 is JOHAB). Null when the file names none, or one neither TextDecoder nor
 * dxfJohab knows (the DOS pages), and the caller then takes windows-1252.
 */
export function dxfCodePage(head: Uint8Array): string | null {
  const text = decodeLatin1Routed(head.subarray(0, HEADER_SCAN));
  const m = /\$DWGCODEPAGE\r?\n\s*3\r?\n\s*(\S+)/.exec(text);
  return m ? (CODE_PAGES[m[1].toUpperCase()] ?? null) : null;
}

/**
 * A decoder for text in an encoding dxfCodePage named: a TextDecoder, or Johab's own stream (JOHAB). Both take
 * decode(bytes, { stream }) the same way, so a file read a piece at a time reads the same.
 */
export function dxfTextDecoder(encoding: string, fatal = false): { decode(input?: Uint8Array, options?: { stream?: boolean }): string } {
  // Windows-1252 is format's decodeLatin1 (every byte one character, the same in every engine: Node's TextDecoder
  // gives other characters for 0x80 to 0x9f than browsers do)
  if (encoding === "windows-1252") return { decode: (input) => decodeLatin1Routed(input ?? new Uint8Array(0)) };
  return encoding === JOHAB ? new JohabDecoder() : new TextDecoder(encoding, fatal ? { fatal: true } : undefined);
}

/** AutoCAD's $DWGCODEPAGE names as the TextDecoder labels that read them (ANSI_1361 as JOHAB). */
const CODE_PAGES: Readonly<Record<string, string>> = {
  ANSI_874: "windows-874",
  ANSI_932: "shift_jis",
  ANSI_936: "gbk",
  ANSI_949: "euc-kr",
  ANSI_950: "big5",
  ANSI_1361: JOHAB,
  ANSI_1250: "windows-1250",
  ANSI_1251: "windows-1251",
  ANSI_1252: "windows-1252",
  ANSI_1253: "windows-1253",
  ANSI_1254: "windows-1254",
  ANSI_1255: "windows-1255",
  ANSI_1256: "windows-1256",
  ANSI_1257: "windows-1257",
  ANSI_1258: "windows-1258",
  ANSI_10000: "macintosh",
};

/**
 * The drawable objects of a run of entities, with blocks (by upper-case name) expanded through their
 * inserts. `insunits` is the drawing's $INSUNITS code. parseDxf and parseDwg both end here. `xrefs`
 * are the drawing's own xref definitions, and `sources` the files given to them by upper-case name.
 */
export function drawingOf(
  entities: readonly Entry[],
  blocks: ReadonlyMap<string, Block>,
  insunits: number,
  tables: DxfTables = NO_TABLES,
  xrefs: readonly XrefDef[] = [],
  sources: ReadonlyMap<string, XrefSource> = new Map(),
  images: ReadonlyMap<string, Uint8Array> = new Map(),
  objects: { readonly groups?: readonly DxfGroupDef[]; readonly sun?: readonly DxfLight[]; readonly paper?: PaperSource; readonly materials?: ReadonlyMap<string, DxfMaterial>; readonly currentLayer?: string } = {},
): DxfDrawing {
  const w = walkOf(blocks, tables, insunits, xrefs, sources, images, objects.materials);
  readEntries(entities, w, { m: IDENTITY, m3: IDENTITY3, layer: null, prefix: "", depth: 0, byBlock: PLAIN });
  const paper = objects.paper;
  // a TILEMODE 0 file whose paper entities match no LAYOUT block (their owner is no layout's paper) draws nothing in
  // model space; as the DWG reader does, its paper space is drawn when the model space is empty and no sheet holds any
  let drewPaper = false;
  if (w.entities.length === 0 && paper && paper.sheets.every((ls) => ls.entries.length === 0 && ls.viewports.length === 0)) {
    drewPaper = true;
    readEntries(paperEntitiesOf(entities), w, { m: IDENTITY, m3: IDENTITY3, layer: null, prefix: "", depth: 0, byBlock: PLAIN, paper: true });
  }
  const mmPerUnit = MM_PER_INSUNITS[insunits] ?? 1;
  if (paper) {
    if (paper.empty) w.skipped["LAYOUT (empty)"] = paper.empty;
    // the orphans are drawn when the fallback above drew them, so they are not left out
    if (paper.orphans && !drewPaper) w.skipped["PAPER SPACE"] = paper.orphans;
  }
  const drawing = finishOf(w, mmPerUnit, tables, xrefs, sources, objects);
  if (!paper || paper.sheets.length === 0) return drawing;
  const layouts = paper.sheets.map((ls) => sheetOf(pagedSheet(ls), blocks, tables, insunits, sources, images, mmPerUnit));
  return { ...drawing, layouts };
}

/**
 * The paper-space entities of a run (flagged 67 and not VIEWPORTs), each with the VERTEX, ATTRIB and SEQEND that follow it,
 * in file order: what a paper space read as the drawing takes.
 */
function paperEntitiesOf(list: readonly Entry[]): Entry[] {
  const out: Entry[] = [];
  let keep = false;
  for (const e of list) {
    if (e.type === "VERTEX" || e.type === "ATTRIB" || e.type === "SEQEND") {
      if (keep) out.push(e);
      continue;
    }
    keep = numOf(e, 67) === 1 && e.type !== "VIEWPORT";
    if (keep) out.push(e);
  }
  return out;
}

/** A walk of entities read by the given blocks, tables and xrefs, with nothing read yet. */
function walkOf(
  blocks: ReadonlyMap<string, Block>,
  tables: DxfTables,
  insunits: number,
  xrefs: readonly XrefDef[],
  sources: ReadonlyMap<string, XrefSource>,
  images: ReadonlyMap<string, Uint8Array>,
  materials: ReadonlyMap<string, DxfMaterial> = new Map(),
): Walk {
  return { blocks, tables, insunits, xrefs: xrefsByName(xrefs), materials, sources, images, missing: new Set(), underlays: new Set(), underlayFrames: [], open: [], hidden: new Set(), entities: [], skipped: {}, copies: 0, meshes: [], solids: [], rays: [], faceRun: null, current: null, lights: [], room: SMOOTH_MAX_FACES };
}

/** The drawing a walk made: its entities, meshes, solids and counts, in millimetres at `mmPerUnit`. */
function finishOf(
  w: Walk,
  mmPerUnit: number,
  tables: DxfTables,
  xrefs: readonly XrefDef[],
  sources: ReadonlyMap<string, XrefSource>,
  objects: { readonly groups?: readonly DxfGroupDef[]; readonly sun?: readonly DxfLight[]; readonly currentLayer?: string },
): DxfDrawing {
  drawRays(w);
  const groups = groupsIn(w.entities, objects.groups ?? []);
  const hiddenLayers = new Set([...tables.layers].filter(([, l]) => !l.shown).map(([name]) => name));
  for (const name of w.hidden) hiddenLayers.add(name);
  return {
    entities: w.entities,
    meshes: w.meshes,
    solids: w.solids,
    skipped: w.skipped,
    mmPerUnit,
    views: (tables.views ?? []).map((v) => meshViewOf(v, mmPerUnit)),
    hiddenLayers,
    xrefs: xrefs.map((x) => ({ name: x.name, path: x.path, overlay: x.overlay, found: sources.has(x.name.toUpperCase()) })),
    missingImages: [...w.missing],
    underlays: [...w.underlays],
    ...(w.underlayFrames.length > 0 ? { underlayFrames: w.underlayFrames } : {}),
    groups,
    lights: [...w.lights, ...(objects.sun ?? [])],
    ...(tables.records && tables.records.length > 0 ? { tableRecords: tables.records } : {}),
    ...(objects.currentLayer ? { currentLayer: objects.currentLayer } : {}),
  };
}

/**
 * One layout's paper as a drawing in millimetres: its entities read as the model's are, with the sheet's centre at 0, 0
 * (the paper's own origin is its lower-left corner), and its viewports. Its solids are not meshed here, so they are counted.
 */
/** The longest side a sheet takes: 10,000 inches, in millimetres. */
const MAX_SHEET_MM = 254000;

/**
 * A layout with a page it can have. One whose plot settings give no paper (44 and 45 left 0, as a layout never plotted
 * has them), or one too big to be a sheet, is the size of its limits when what is drawn on it lies inside them, else of
 * what is drawn (limits are often left where they were), else of its limits, else A4. Its plot unit means nothing then either: limits of 60 units or more across are millimetres, whatever 72 says (420 by 297 is an A3
 * sheet, not 35 feet of paper).
 */
export function pagedSheet(ls: LayoutSource): LayoutSource {
  const fits = (w: number, h: number) => w > 0 && h > 0 && w <= MAX_SHEET_MM && h <= MAX_SHEET_MM;
  if (fits(ls.width, ls.height)) return ls;
  const drawn = drawnOn(ls);
  const lim = ls.limits;
  const inside = !!lim && !!drawn && drawn.min.x >= lim.min.x - 1 && drawn.min.y >= lim.min.y - 1 && drawn.max.x <= lim.max.x + 1 && drawn.max.y <= lim.max.y + 1;
  for (const box of inside || !drawn ? [lim, drawn] : [drawn, lim]) {
    if (!box) continue;
    const x = box.max.x - box.min.x;
    const y = box.max.y - box.min.y;
    const paperMm = ls.paperMm !== 1 && Math.max(x, y) < 60 ? 25.4 : 1;
    if (fits(x * paperMm, y * paperMm)) return { ...ls, paperMm, width: x * paperMm, height: y * paperMm, limits: box };
  }
  return { ...ls, paperMm: 1, width: 297, height: 210 };
}

/** The box of a layout's viewports and of its entities' points (10 and 20), or null when it holds none. */
function drawnOn(ls: LayoutSource): { min: Pt; max: Pt } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const v of ls.viewports) {
    const w = numOf(v, 40) / 2;
    const h = numOf(v, 41) / 2;
    add(numOf(v, 10) - w, numOf(v, 20) - h);
    add(numOf(v, 10) + w, numOf(v, 20) + h);
  }
  for (const e of ls.entries) for (const at of repeatedPoints(e, 10)) add(at.x, at.y);
  return x1 > x0 && y1 > y0 ? { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } } : null;
}

function sheetOf(
  ls: LayoutSource,
  blocks: ReadonlyMap<string, Block>,
  tables: DxfTables,
  insunits: number,
  sources: ReadonlyMap<string, XrefSource>,
  images: ReadonlyMap<string, Uint8Array>,
  mmModel: number,
): DxfLayout {
  const w = walkOf(blocks, tables, insunits, [], sources, images);
  const half = sheetCentre(ls);
  readEntries(ls.entries, w, { m: { a: 1, b: 0, c: 0, d: 1, e: -half.x, f: -half.y }, m3: translate3(-half.x, -half.y, 0), layer: null, prefix: "", depth: 0, byBlock: PLAIN, paper: true });
  // a sheet's solids are not meshed (the import meshes the model's), so each is counted as skipped
  for (const s of w.solids) skip(w, s.type);
  const paper = finishOf(w, ls.paperMm, { ...tables, views: [] }, [], sources, {});
  const viewports = ls.viewports.flatMap((e) => viewportOf(e, ls, half, mmModel, ls.paperMm));
  return { name: ls.name, width: ls.width, height: ls.height, paper: { ...paper, solids: [] }, viewports };
}

/**
 * Where the sheet's centre is in paper-space coordinates (paper units). Paper space's 0, 0 is the corner of the printable
 * area, inset from the paper's edge by the margins, so the centre is the middle of the layout's limits, which are the
 * paper's edges, when they span the sheet's size (within a millimetre). Otherwise (no limits, or limits left at another
 * size) it is half the sheet's size, as if 0, 0 were the paper's corner.
 */
function sheetCentre(ls: LayoutSource): Pt {
  const lim = ls.limits;
  if (lim) {
    const w = (lim.max.x - lim.min.x) * ls.paperMm;
    const h = (lim.max.y - lim.min.y) * ls.paperMm;
    if (Math.abs(w - ls.width) <= 1 && Math.abs(h - ls.height) <= 1) return { x: (lim.min.x + lim.max.x) / 2, y: (lim.min.y + lim.max.y) / 2 };
  }
  return { x: ls.width / ls.paperMm / 2, y: ls.height / ls.paperMm / 2 };
}

/**
 * A VIEWPORT entry on a sheet as a DxfLayoutViewport, in millimetres from the sheet's centre; null for the paper's own
 * (id 1) and for one with no view height or size (counted as skipped by the caller through `viewportOf`'s absence).
 * Its scale is the view height over the sheet height, both in millimetres: 45 model units at mmModel, 41 paper units at paperMm.
 */
function viewportOf(e: Entry, ls: LayoutSource, half: Pt, mmModel: number, paperMm: number): DxfLayoutViewport[] {
  if (!isShownViewport(e)) return [];
  const view = viewportView(e);
  const paperHeight = numOf(e, 41, 0);
  const frozen = [
    ...e.pairs.filter((p) => p.code === 331).map((p) => ls.layerNames.get(p.value.trim().toUpperCase()) ?? p.value.trim()),
    ...view.frozen,
  ];
  const boundary = (rawOf(e, 340) ?? "0").trim().toUpperCase();
  const clipped = boundary !== "" && boundary !== "0";
  const clip = clipped ? clipOutline(ls.entries, boundary)?.map((p) => ({ x: (p.x - half.x) * paperMm, y: (p.y - half.y) * paperMm })) : undefined;
  // the view centre is in the view's own coordinates, whose origin is the target point and whose axes are the world's
  // turned back by the twist (for a plan view, one looking straight down the z axis, as a viewport's usually is)
  const t = view.twist * DEG;
  const cos = view.twist === 0 ? 1 : Math.cos(t);
  const sin = view.twist === 0 ? 0 : Math.sin(t);
  const looks = { x: view.target.x + view.centre.x * cos + view.centre.y * sin, y: view.target.y - view.centre.x * sin + view.centre.y * cos };
  const legacy = mviewOf(e) !== null;
  return [
    {
      centre: { x: (numOf(e, 10) - half.x) * paperMm, y: (numOf(e, 20) - half.y) * paperMm },
      width: numOf(e, 40) * paperMm,
      height: paperHeight * paperMm,
      at: { x: looks.x * mmModel, y: looks.y * mmModel },
      scale: (view.height * mmModel) / (paperHeight * paperMm),
      frozen,
      rotation: view.twist,
      ...(clip ? { clip } : {}),
      tilted: Math.abs(view.direction.x) > 1e-9 || Math.abs(view.direction.y) > 1e-9 || view.direction.z <= 0,
      clipped: clipped && !clip,
      style: numOf(e, 281, 0),
      ...(legacy
        ? {}
        : {
            view3d: {
              target: { x: view.target.x * mmModel, y: view.target.y * mmModel, z: numOf(e, 37, 0) * mmModel },
              direction: view.direction,
              twist: view.twist,
              centre: { x: view.centre.x * mmModel, y: view.centre.y * mmModel },
              height: view.height * mmModel,
            },
          }),
    },
  ];
}

/** What a VIEWPORT looks at, in the model's units: its view centre, target, direction, twist (degrees) and height, and the layers frozen in it by name. */
interface ViewportView {
  readonly height: number;
  readonly twist: number;
  readonly centre: Pt;
  readonly target: Pt;
  readonly direction: { readonly x: number; readonly y: number; readonly z: number };
  readonly frozen: readonly string[];
}

/** A VIEWPORT's view, from its groups or, in a file from before AutoCAD 2000, from its MVIEW extended data. */
function viewportView(e: Entry): ViewportView {
  const old = mviewOf(e);
  if (!old) {
    return {
      height: numOf(e, 45, 0),
      twist: numOf(e, 51),
      centre: { x: numOf(e, 12), y: numOf(e, 22) },
      target: { x: numOf(e, 17), y: numOf(e, 27) },
      direction: { x: numOf(e, 16), y: numOf(e, 26), z: numOf(e, 36, 1) },
      frozen: [],
    };
  }
  const n = (code: number, k: number): number => {
    const v = parseNum(old.filter((p) => p.code === code)[k]?.value ?? "0");
    return Number.isFinite(v) ? v : 0;
  };
  // the target and direction points, then the twist (radians, as extended data keeps an angle), height, centre and lens
  return {
    height: n(1040, 1),
    twist: n(1040, 0) / DEG,
    centre: { x: n(1040, 2), y: n(1040, 3) },
    target: { x: n(1010, 0), y: n(1020, 0) },
    direction: { x: n(1010, 1), y: n(1020, 1), z: n(1030, 1) },
    frozen: old.filter((p) => p.code === 1003).map((p) => p.value.trim()),
  };
}

/** The view of a VIEWPORT with no view height (45): the extended data groups after "MVIEW", up to the next application's. Null when it has none, or a 45. */
function mviewOf(e: Entry): readonly Pair[] | null {
  if (e.pairs.some((p) => p.code === 45)) return null;
  const at = e.pairs.findIndex((p) => p.code === 1000 && p.value.trim() === "MVIEW");
  if (at < 0) return null;
  const end = e.pairs.findIndex((p, i) => i > at && p.code === 1001);
  return e.pairs.slice(at + 1, end < 0 ? undefined : end);
}

/** The outline of the paper entity with this handle, which a viewport is clipped to, in paper units; null when it isn't a closed curve read here. */
function clipOutline(entries: readonly Entry[], handle: string): Pt[] | null {
  const at = entries.findIndex((x) => handleOf(x) === handle);
  if (at < 0) return null;
  const e = entries[at];
  let ring: Pt[] = [];
  if (e.type === "LWPOLYLINE") ring = tracePoints(lwVertices(e), true);
  else if (e.type === "POLYLINE") {
    const verts: Vertex[] = [];
    for (let i = at + 1; i < entries.length && entries[i].type === "VERTEX"; i++) {
      const p = pointOf(entries[i], 10);
      // a control point of a fitted curve (70 bit 16) isn't on it
      if (p && (numOf(entries[i], 70) & 16) === 0) verts.push({ p, bulge: numOf(entries[i], 42) });
    }
    ring = tracePoints(verts, true);
  } else if (e.type === "CIRCLE") {
    const c = pointOf(e, 10);
    const r = numOf(e, 40);
    if (c && r > 0) ring = arcSamples(c, r, 0, TWO_PI);
  } else if (e.type === "ELLIPSE") {
    const c = pointOf(e, 10);
    const major = pointOf(e, 11);
    const ratio = numOf(e, 40, 1);
    if (c && major) {
      ring = arcSamples({ x: 0, y: 0 }, 1, 0, TWO_PI).map((p) => ({ x: c.x + major.x * p.x - major.y * ratio * p.y, y: c.y + major.y * p.x + major.x * ratio * p.y }));
    }
  }
  return ring.length >= 3 && ring.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) ? ring : null;
}

/**
 * Whether a VIEWPORT entry on a sheet is one the sheet shows: not the paper's own (id 1), not switched off (status 68 is
 * above zero, as ezdxf reads it; BricsCAD marks an off one with id -1), and with a view height and a size.
 */
function isShownViewport(e: Entry): boolean {
  const id = numOf(e, 69, 0);
  return id !== 1 && id !== -1 && numOf(e, 68, 0) > 0 && viewportView(e).height > 0 && numOf(e, 41, 0) > 0;
}

/**
 * A file with no LAYOUT objects (R12 and older, and a DWG before R13 as dwgOld.ts reads it): its paper entities, each
 * VERTEX and ATTRIB after the entity it belongs to, as one sheet "Paper space" from $PLIMMIN to $PLIMMAX (297 by 210
 * when the header has none). Nothing when the paper space holds nothing drawn. No such file says what its paper is in:
 * limits and extents ($PEXTMIN, $PEXTMAX) both under 60 across are inches (an E sheet is 44, an A5 one 210 millimetres).
 */
export function paperSheetOf(paper: readonly Entry[], layerNames: ReadonlyMap<string, string>, header: readonly Pair[] | undefined): PaperSource {
  const entries = paper.filter((e) => e.type !== "VIEWPORT");
  const viewports = paper.filter((e) => e.type === "VIEWPORT" && isShownViewport(e));
  if (entries.length === 0 && viewports.length === 0) return { sheets: [], empty: 0, orphans: 0 };
  const size = headerPlot(header, "$PLIMMAX", "$PLIMMIN", 297);
  const extent = headerPlot(header, "$PEXTMAX", "$PEXTMIN", 0);
  const paperMm = Math.max(size.x, size.y, extent.x, extent.y) < 60 ? 25.4 : 1;
  const min = headerPoint(header, "$PLIMMIN") ?? { x: 0, y: 0 };
  const limits = { min, max: { x: min.x + size.x, y: min.y + size.y } };
  const sheet: LayoutSource = { name: "Paper space", tab: 1, paperMm, width: size.x * paperMm, height: size.y * paperMm, entries, viewports, layerNames: new Map(layerNames), limits };
  return { sheets: [sheet], empty: 0, orphans: 0 };
}

/**
 * An entity's owner, upper case, or "": its 330 group outside a 102 reactor list (ACAD_REACTORS holds 330 groups of its own,
 * which come first in the entity; in text_in_viewports.dxf the owner comes after the list).
 */
function ownerOf(e: Entry): string {
  let inReactors = false;
  for (const p of e.pairs) {
    if (p.code === 102) inReactors = p.value.trim().startsWith("{");
    else if (p.code === 330 && !inReactors) return p.value.trim().toUpperCase();
  }
  return "";
}

/**
 * The paper spaces of a file: each LAYOUT object (R2000 on) as a sheet, in tab order, with the paper-space entities and
 * VIEWPORTs its paper block owns. The layout's block is the 330 after its AcDbLayout marker, found among the block records
 * (a 67 entity's owner, or the named *Paper_Space block's entries). The layout "Model" is not a sheet. A file with no
 * LAYOUT objects (R12 and older) has one paper space, if it holds anything, as a sheet "Paper space" sized by $PLIMMIN and $PLIMMAX.
 */
export function paperSourceOf(objects: ReadonlyMap<string, Entry>, tables: readonly Entry[], entities: readonly Entry[], blocks: ReadonlyMap<string, Block>, header: readonly Pair[] | undefined): PaperSource {
  const blockNames = new Map<string, string>();
  const layerNames = new Map<string, string>();
  for (const t of tables) {
    if (t.type === "BLOCK_RECORD") blockNames.set(handleOf(t), (rawOf(t, 2) ?? "").trim().toUpperCase());
    else if (t.type === "LAYER") layerNames.set(handleOf(t), (rawOf(t, 2) ?? "").trim());
  }
  // the paper-space entities by their owner's handle; a VERTEX, ATTRIB or SEQEND follows the entity it belongs to
  const byOwner = new Map<string, Entry[]>();
  let last: string | null = null;
  const paperOwned: Entry[] = [];
  // the same, with each VERTEX and ATTRIB kept after its entity, in order (a file with no LAYOUT objects is read from these)
  const paperAll: Entry[] = [];
  for (const e of entities) {
    if (e.type === "VERTEX" || e.type === "ATTRIB" || e.type === "SEQEND") {
      if (last !== null) {
        byOwner.get(last)?.push(e);
        paperAll.push(e);
      }
      continue;
    }
    last = numOf(e, 67) === 1 ? ownerOf(e) : null;
    if (last !== null) {
      paperOwned.push(e);
      paperAll.push(e);
      byOwner.set(last, [...(byOwner.get(last) ?? []), e]);
    }
  }
  const layouts = [...objects.values()].filter((o) => o.type === "LAYOUT");
  if (layouts.length === 0) return paperSheetOf(paperAll, layerNames, header);
  const owned = new Set<string>();
  let empty = 0;
  const sheets: LayoutSource[] = [];
  for (const o of layouts) {
    const name = layoutNameOf(o);
    if (name.toUpperCase() === "MODEL") continue;
    const block = layoutBlockOf(o);
    owned.add(block);
    const own = byOwner.get(block) ?? [];
    const blockEntries = blocks.get(blockNames.get(block) ?? "")?.entries ?? [];
    const all = [...own, ...blockEntries];
    const entries = all.filter((e) => e.type !== "VIEWPORT");
    const viewports = all.filter((e) => e.type === "VIEWPORT" && isShownViewport(e));
    if (entries.length === 0 && viewports.length === 0) {
      empty++;
      continue;
    }
    // 72 says what the paper's units are (0 inches, 1 millimetres); its coordinates are in them, but 44 and 45 are millimetres
    const paperMm = numOf(o, 72, 1) === 0 ? 25.4 : 1;
    // 73 odd is a plot turned a quarter: the sheet lies across the paper, so its width and height swap
    const turned = Math.abs(numOf(o, 73)) % 2 === 1;
    const limits = layoutLimitsOf(o);
    // a paper size left at 0 (some writers, and layouts never plotted) is sorted out where the sheet is made (pagedSheet)
    const w = numOf(o, 44, 297);
    const h = numOf(o, 45, 210);
    sheets.push({ name, tab: numOf(o, 71, 0), paperMm, width: turned ? h : w, height: turned ? w : h, entries, viewports, layerNames, ...(limits ? { limits } : {}) });
  }
  sheets.sort((a, b) => a.tab - b.tab);
  // paper entities whose owner is no layout's paper (or the MODEL layout's, which has none) are left out and counted
  const orphans = paperOwned.filter((e) => !owned.has(ownerOf(e))).length;
  return { sheets, empty, orphans };
}

/** A LAYOUT object's name: its group 1 after the AcDbLayout marker (the one before it is the plot settings' page name). */
function layoutNameOf(o: Entry): string {
  let after = false;
  for (const p of o.pairs) {
    if (p.code === 100 && p.value.trim() === "AcDbLayout") after = true;
    else if (after && p.code === 1) return p.value.trim();
  }
  return "";
}

/** A LAYOUT object's limits: its 10, 20 and 11, 21 after the AcDbLayout marker, or null when it gives neither corner. */
function layoutLimitsOf(o: Entry): { min: Pt; max: Pt } | null {
  let after = false;
  const v = new Map<number, number>();
  for (const p of o.pairs) {
    if (p.code === 100 && p.value.trim() === "AcDbLayout") after = true;
    else if (after && (p.code === 10 || p.code === 20 || p.code === 11 || p.code === 21) && !v.has(p.code)) v.set(p.code, Number(p.value));
  }
  if (!v.has(11) || !v.has(21)) return null;
  const min = { x: v.get(10) ?? 0, y: v.get(20) ?? 0 };
  const max = { x: v.get(11)!, y: v.get(21)! };
  return [min.x, min.y, max.x, max.y].every(Number.isFinite) ? { min, max } : null;
}

/** A LAYOUT object's paper-space block record: the 330 that follows its AcDbLayout subclass marker (upper-case handle), or "". */
function layoutBlockOf(o: Entry): string {
  let after = false;
  for (const p of o.pairs) {
    if (p.code === 100 && p.value.trim() === "AcDbLayout") after = true;
    else if (after && p.code === 330) return p.value.trim().toUpperCase();
  }
  return "";
}

/** An entry's own handle (group 5), upper-case, or "". */
function handleOf(e: Entry): string {
  return (rawOf(e, 5) ?? "").trim().toUpperCase();
}

/** The paper limits $PLIMMAX less $PLIMMIN as a sheet in paper units (the fallback when a size is missing or not positive). */
function headerPlot(header: readonly Pair[] | undefined, maxName: string, minName: string, fallbackWidth: number): Pt {
  const max = headerPoint(header, maxName);
  const min = headerPoint(header, minName) ?? { x: 0, y: 0 };
  const x = max ? max.x - min.x : 0;
  const y = max ? max.y - min.y : 0;
  return x > 0 && y > 0 ? { x, y } : { x: fallbackWidth, y: (fallbackWidth * 210) / 297 };
}

/** A header variable that is a point (groups 10 and 20 after its name in group 9), or null. */
function headerPoint(header: readonly Pair[] | undefined, name: string): Pt | null {
  if (!header) return null;
  for (let i = 0; i < header.length; i++) {
    if (header[i].code !== 9 || header[i].value.trim().toUpperCase() !== name) continue;
    const x = headerNum(header.slice(i, i + 3), name, 10, NaN);
    const y = headerNum(header.slice(i, i + 3), name, 20, NaN);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  return null;
}

/** Each GROUP's members found among the drawing's entities, by their handles (an entity's handle is in its own entry). */
function groupsIn(entities: readonly DxfEntity[], defs: readonly DxfGroupDef[]): DxfGroup[] {
  if (defs.length === 0) return [];
  const byHandle = new Map<string, number[]>();
  entities.forEach((en, i) => {
    if (en.handle) byHandle.set(en.handle, [...(byHandle.get(en.handle) ?? []), i]);
  });
  return defs.map((g) => ({ name: g.name, entities: g.handles.flatMap((h) => byHandle.get(h) ?? []) }));
}

/** The xref definitions by upper-case name, which is how the walk finds the inserts of them. */
function xrefsByName(defs: readonly XrefDef[]): Map<string, XrefDef> {
  return new Map(defs.map((x): [string, XrefDef] => [x.name.toUpperCase(), x]));
}

/** The first bytes of every binary DXF file: AutoCAD's sentinel, which no ASCII DXF file starts with. */
const BINARY_SENTINEL = "AutoCAD Binary DXF\r\n\x1a\0";

/** How much of a file's start is searched for the header variables a binary file needs first. */
const BINARY_HEADER_SCAN = 64 * 1024;

/** True when the bytes start with AutoCAD's binary DXF sentinel, which the binary reader reads from there on. */
export function isBinaryDxf(head: Uint8Array): boolean {
  if (head.length < BINARY_SENTINEL.length) return false;
  for (let i = 0; i < BINARY_SENTINEL.length; i++) if (head[i] !== BINARY_SENTINEL.charCodeAt(i)) return false;
  return true;
}

/**
 * The group code and value pairs of a DXF file, the same pairs whatever it is given: its bytes (binary or
 * ASCII), its text, or its text in pieces. A binary file given as pieces must be decoded as Windows-1252,
 * which maps each byte to one character; windows1252Bytes takes the bytes back.
 */
export function readPairs(input: string | Iterable<string> | Uint8Array): Pair[] {
  if (input instanceof Uint8Array) return isBinaryDxf(input) ? binaryPairs(input) : textPairs([textOf(input)]);
  const pieces = typeof input === "string" ? [input] : input;
  const rest = pieces[Symbol.iterator]();
  const first = rest.next();
  if (!first.done && first.value.startsWith(BINARY_SENTINEL.slice(0, 18))) {
    const chunks: Uint8Array[] = [];
    if (!first.done) chunks.push(windows1252Bytes(first.value));
    for (let r = rest.next(); !r.done; r = rest.next()) chunks.push(windows1252Bytes(r.value));
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    return binaryPairs(bytes);
  }
  // a byte order mark at the start of the text is not part of the first group code
  return textPairs(first.done ? [] : prepend(first.value.replace(/^\uFEFF/, ""), rest));
}

/** A string that starts with its first piece, then the rest of the pieces. */
function* prepend(first: string, rest: Iterator<string>): Generator<string> {
  yield first;
  for (let r = rest.next(); !r.done; r = rest.next()) yield r.value;
}

/** An ASCII or UTF-8 DXF file's text: UTF-8 when its bytes are valid, else the code page its header names. */
export function textOf(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return dxfTextDecoder(dxfCodePage(bytes) ?? "windows-1252").decode(bytes);
  }
}

/** The byte each character of a Windows-1252 decoding came from (the decoder maps every byte to one character). */
let windows1252Map: Map<number, number> | null = null;

/** The bytes of text that was decoded as Windows-1252, one byte per character. */
function windows1252Bytes(text: string): Uint8Array {
  if (windows1252Map === null) {
    const map = new Map<number, number>();
    for (let b = 0; b < 256; b++) map.set(decodeLatin1(Uint8Array.of(b)).charCodeAt(0), b);
    windows1252Map = map;
  }
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = windows1252Map.get(text.charCodeAt(i)) ?? text.charCodeAt(i) & 0xff;
  return out;
}

/**
 * The pairs of a binary DXF file (AutoCAD Binary DXF, Release 10 on): after the sentinel, each pair is a
 * group code then its value. Up to AC1009 the code is one byte, and 255 means the code is the two bytes
 * after it; from AC1012 on it is always two bytes. A value's type is set by its code: 16-bit, 32-bit and
 * 64-bit integers, 8-byte doubles, one byte for a flag (290 to 299), a length byte and that many bytes
 * for a binary chunk (310 to 319 and 1004), and otherwise a string ending in a zero byte. Numbers come
 * out as text, as the ASCII lexer leaves them, so the rest of the reader is the same.
 */
function binaryPairs(bytes: Uint8Array): Pair[] {
  const version = binaryVar(bytes, "$ACADVER") ?? "AC1009";
  // the same rules as ezdxf's binary tagger: AC1021 on is UTF-8, else the header's code page
  // a file before AC1021 with no code page named is Windows-1252, as the ASCII reader takes it
  const page = version >= "AC1021" ? null : binaryVar(bytes, "$DWGCODEPAGE");
  const decoder = dxfTextDecoder(version >= "AC1021" ? "utf-8" : (page ? CODE_PAGES[page.toUpperCase()] : undefined) ?? "windows-1252");
  const r12 = version <= "AC1009";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pairs: Pair[] = [];
  let i = BINARY_SENTINEL.length;
  const need = (n: number): void => {
    if (i + n > bytes.length) throw new Error("binary DXF file ends in the middle of a group (damaged file)");
  };
  while (i < bytes.length) {
    let code: number;
    need(1);
    if (r12 && bytes[i] !== 255) {
      code = bytes[i];
      i += 1;
    } else if (r12) {
      need(3);
      code = bytes[i + 1] | (bytes[i + 2] << 8);
      i += 3;
    } else {
      need(2);
      code = bytes[i] | (bytes[i + 1] << 8);
      i += 2;
    }
    let value: string;
    if (isChunkCode(code)) {
      need(1);
      const len = bytes[i];
      i += 1;
      need(len);
      value = Array.from(bytes.subarray(i, i + len), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
      i += len;
    } else if (isInt16Code(code)) {
      need(2);
      value = String(view.getInt16(i, true));
      i += 2;
    } else if (isInt32Code(code)) {
      need(4);
      value = String(view.getInt32(i, true));
      i += 4;
    } else if (isInt64Code(code)) {
      need(8);
      value = String(view.getBigInt64(i, true));
      i += 8;
    } else if (isDoubleCode(code)) {
      need(8);
      value = String(view.getFloat64(i, true));
      i += 8;
    } else if (code >= 290 && code <= 299) {
      need(1);
      value = String(bytes[i]);
      i += 1;
    } else {
      const end = bytes.indexOf(0, i);
      if (end < 0) throw new Error("binary DXF file has a string with no end (damaged file)");
      value = decoder.decode(bytes.subarray(i, end));
      i = end + 1;
      // a name written before AutoCAD 2007 holds past-ASCII characters as \U+XXXX, as the ASCII lexer reads them
      if (NAME_CODES.has(code) && /\\[UM]\+/.test(value)) value = unicodeEscapes(value);
    }
    pairs.push({ code, value });
    // the file ends at its EOF, as the ASCII lexer stops there
    if (code === 0 && value.trim().toUpperCase() === "EOF") break;
  }
  return pairs;
}

/** Binary chunk group codes: 310 to 319 and 1004, each a length byte then that many bytes. */
function isChunkCode(code: number): boolean {
  return (code >= 310 && code <= 319) || code === 1004;
}

/** Group codes whose value is a 16-bit integer, by the reference's type table. */
function isInt16Code(code: number): boolean {
  return (code >= 60 && code < 80) || (code >= 170 && code < 180) || (code >= 270 && code < 290) || (code >= 370 && code < 390) || (code >= 400 && code < 410) || (code >= 1060 && code < 1071);
}

/** Group codes whose value is a 32-bit integer. */
function isInt32Code(code: number): boolean {
  return (code >= 90 && code < 100) || (code >= 420 && code < 430) || (code >= 440 && code < 460) || code === 1071;
}

/** Group codes whose value is a 64-bit integer. */
function isInt64Code(code: number): boolean {
  return code >= 160 && code < 170;
}

/** Group codes whose value is an 8-byte double. */
function isDoubleCode(code: number): boolean {
  return (code >= 10 && code < 60) || (code >= 110 && code < 150) || (code >= 210 && code < 240) || (code >= 460 && code < 470) || (code >= 1010 && code < 1060);
}

/**
 * A header variable's value in a binary file: the string after its name (code 9) in the first part of the
 * file, with the group code (one byte, or two when the file has two-byte codes) skipped. Null when the
 * variable is not there.
 */
function binaryVar(bytes: Uint8Array, name: string): string | null {
  const needle = Array.from(`${name}\0`, (c) => c.charCodeAt(0));
  const end = Math.min(bytes.length, BINARY_HEADER_SCAN) - needle.length;
  for (let i = BINARY_SENTINEL.length; i <= end; i++) {
    if (!needle.every((b, k) => bytes[i + k] === b)) continue;
    let at = i + needle.length + 1; // past the code 1 or 3 that follows the name
    if (bytes[at] === 0) at++; // the high byte of a two-byte code
    let out = "";
    while (at < bytes.length && bytes[at] !== 0) out += String.fromCharCode(bytes[at++]);
    return out;
  }
  return null;
}

/** Group code / value pairs from ASCII text: the lines alternate, a code line then its value. */
function textPairs(text: Iterable<string>): Pair[] {
  const pairs: Pair[] = [];
  let code = "";
  let index = 0;
  for (const line of linesOf(text)) {
    if (index % 2 === 0) {
      code = line;
    } else {
      // a line that ends the file with no value after it is left out, as before pieces were read
      const word = code.trim();
      if (!/^-?\d+$/.test(word)) throw new Error(`not an ASCII DXF file (line ${index} should hold a group code)`);
      const n = Number(word);
      // a name (of a table entry or block, a line type, a text style, a layer) written before AutoCAD 2007 holds
      // any character past ASCII as \U+XXXX; decoded here so an entity finds the layer its name spells
      pairs.push({ code: n, value: NAME_CODES.has(n) && /\\[UM]\+/.test(line) ? unicodeEscapes(line) : line });
      // the file ends at its EOF; what follows isn't read (AutoCAD 2.10 and 2.6 put DOS's end-of-file byte, Ctrl-Z, after it)
      if (n === 0 && line.trim().toUpperCase() === "EOF") break;
    }
    index++;
  }
  return pairs;
}

/**
 * The lines of a text given whole or in pieces, split at each \r\n, \r or \n as String.split splits it. A
 * piece may end between the \r and \n of one break, so the lines are made as the pieces come.
 */
function* linesOf(parts: Iterable<string>): Generator<string> {
  let carry = "";
  let afterCr = false;
  for (let part of parts) {
    if (afterCr && part.startsWith("\n")) part = part.slice(1);
    afterCr = part.endsWith("\r");
    const pieces = (carry + part).split(/\r\n|\r|\n/);
    carry = pieces.pop() ?? "";
    yield* pieces;
  }
  yield carry;
}

/** The group codes that hold names: 2 a table entry's or block's, 6 a line type, 7 a text style, 8 a layer. */
const NAME_CODES: ReadonlySet<number> = new Set([2, 6, 7, 8]);

/** True for a pair that starts an entity or section with this name (group code 0). */
function isMarker(p: Pair, name: string): boolean {
  return p.code === 0 && p.value.trim().toUpperCase() === name;
}

/** The pairs of each SECTION, by name (HEADER, BLOCKS, ENTITIES, ...). */
export function sectionsOf(pairs: readonly Pair[]): Map<string, Pair[]> {
  const out = new Map<string, Pair[]>();
  for (let i = 0; i + 1 < pairs.length; i++) {
    if (!isMarker(pairs[i], "SECTION")) continue;
    // a writer may put comments (999) between SECTION and the name (ACadSharp issue 950): they are skipped
    let k = i + 1;
    while (k < pairs.length && pairs[k].code === 999) k++;
    if (k >= pairs.length || pairs[k].code !== 2) continue;
    const body: Pair[] = [];
    let j = k + 1;
    while (j < pairs.length && !isMarker(pairs[j], "ENDSEC")) body.push(pairs[j++]);
    out.set(pairs[k].value.trim().toUpperCase(), body);
    i = j;
  }
  return out;
}

/** Splits a section's pairs into entries, each starting at a group code 0. */
export function entriesOf(pairs: readonly Pair[]): Entry[] {
  const out: Entry[] = [];
  for (const p of pairs) {
    if (p.code === 0) out.push({ type: p.value.trim().toUpperCase(), pairs: [] });
    else out[out.length - 1]?.pairs.push(p);
  }
  return out;
}

/**
 * The blocks of the BLOCKS section, by upper-case name (DXF block names do not match case), and the
 * xref blocks, which are kept by name: their objects are in their own file. A BLOCK is an xref when
 * its flags (70) have 4 (xref) or 8 (overlay), and its path is in group 1.
 */
export function blocksOf(list: readonly Entry[]): { blocks: Map<string, Block>; xrefs: XrefDef[] } {
  const blocks = new Map<string, Block>();
  const xrefs: XrefDef[] = [];
  let name = "";
  let base: Pt = { x: 0, y: 0 };
  let baseZ = 0;
  let body: Entry[] | null = null;
  let xref: XrefDef | null = null;
  for (const e of list) {
    if (e.type === "BLOCK") {
      name = (rawOf(e, 2) ?? "").trim().toUpperCase();
      base = pointOf(e, 10) ?? { x: 0, y: 0 };
      baseZ = numOf(e, 30);
      body = [];
      const flags = numOf(e, 70);
      xref = (flags & 12) !== 0 ? { name: (rawOf(e, 2) ?? "").trim(), path: (rawOf(e, 1) ?? "").trim(), overlay: (flags & 8) !== 0, base } : null;
    } else if (e.type === "ENDBLK") {
      if (xref) xrefs.push(xref);
      else if (body) blocks.set(name, { base, baseZ, entries: body });
      body = null;
      xref = null;
    } else {
      body?.push(e);
    }
  }
  return { blocks, xrefs };
}

/**
 * The entities whose shape is ACIS data: solids, regions and bodies, and the surfaces, which hold the same
 * modeler geometry (their isolines and sweep or extrude parameters sit beside it, and are not read).
 */
export const ACIS_TYPES = new Set(["3DSOLID", "REGION", "BODY", "SURFACE", "PLANESURFACE", "EXTRUDEDSURFACE", "LOFTEDSURFACE", "REVOLVEDSURFACE", "SWEPTSURFACE", "NURBSURFACE"]);

/** A VIEW table entry: its height, width, centre, direction and target (groups 40, 41, 10, 20, 11 to 31, 12 to 32), lens, twist and mode. */
function viewOf(e: Entry, name: string): DxfView {
  const vec = (code: number): [number, number, number] => [numOf(e, code), numOf(e, code + 10), numOf(e, code + 20)];
  return {
    name,
    height: numOf(e, 40, 1),
    width: numOf(e, 41, 1),
    centre: { x: numOf(e, 10), y: numOf(e, 20) },
    direction: vec(11),
    target: vec(12),
    lens: numOf(e, 42, 50),
    twist: numOf(e, 50),
    perspective: (numOf(e, 71) & 1) === 1,
  };
}

/**
 * A DXF view as a MeshView in millimetres, z up. The eye sits on the view direction from the target: a parallel view's
 * edges are its extent around its centre, and a perspective one's are the same as seen from the eye, which is the
 * distance at which the view's height spans the angle its lens gives (a 36 mm film, so the half angle is atan(18 / lens)).
 * The view's up is world z made square to the direction (the y axis in a plan view), turned by its twist.
 */
export function meshViewOf(v: DxfView, mm: number): MeshView {
  const len = Math.hypot(...v.direction) || 1;
  const d = v.direction.map((x) => x / len) as [number, number, number];
  // the up: z made square to the direction, or y where the direction is z itself (a plan view)
  let up: [number, number, number] = [0, 0, 1];
  const along = d[2];
  up = [-along * d[0], -along * d[1], 1 - along * d[2]];
  if (Math.hypot(...up) < 1e-9) up = [0, 1, 0];
  const ul = Math.hypot(...up);
  up = [up[0] / ul, up[1] / ul, up[2] / ul];
  // right = up x d: x right, y up, z toward the eye, as a camera has them
  let right: [number, number, number] = [up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]];
  // the twist turns the up and the right about the direction
  const t = (v.twist * Math.PI) / 180;
  const turnedUp: [number, number, number] = [0, 1, 2].map((i) => up[i] * Math.cos(t) - right[i] * Math.sin(t)) as [number, number, number];
  right = [0, 1, 2].map((i) => right[i] * Math.cos(t) + up[i] * Math.sin(t)) as [number, number, number];
  const target = v.target.map((x) => x * mm) as [number, number, number];
  // a parallel view's eye is one view height away, which is beyond its extent; a perspective one's from its lens
  const halfAngle = Math.atan(18 / v.lens);
  const dist = v.perspective ? (v.height / 2) / Math.tan(halfAngle) : v.height;
  const location = [0, 1, 2].map((i) => target[i] + d[i] * dist * mm) as [number, number, number];
  // the edges on the near plane: the extent itself for a parallel view, and scaled to the near plane for a perspective one
  const near = v.perspective ? 0.1 : 1;
  const scale = (v.perspective ? near : 1) * mm;
  return {
    name: v.name,
    projection: v.perspective ? "perspective" : "parallel",
    location,
    direction: [-d[0], -d[1], -d[2]],
    up: turnedUp,
    right,
    frustum: {
      left: (v.centre.x - v.width / 2) * scale,
      right: (v.centre.x + v.width / 2) * scale,
      bottom: (v.centre.y - v.height / 2) * scale,
      top: (v.centre.y + v.height / 2) * scale,
      near: (v.perspective ? dist * near : 0) * mm,
    },
    target,
  };
}

/** A solid, region or body by its handle (upper-case hex, as DXF writes it), with its ACIS data when the file has it. */
export interface AcisObject {
  readonly type: string;
  readonly handle: string;
  readonly data?: Uint8Array;
}

/**
 * Every solid, region and body of a DXF file's text, in ENTITIES and then BLOCKS, with the ACIS data
 * that Entry.data carries. dwg.check.ts matches these against the DWG twin's objects by handle.
 */
export function dxfAcisObjects(text: string): AcisObject[] {
  const sections = sectionsOf(readPairs(text));
  const acds = acdsOf(entriesOf(sections.get("ACDSDATA") ?? []));
  const out: AcisObject[] = [];
  for (const name of ["ENTITIES", "BLOCKS"]) {
    for (const e of withAcis(entriesOf(sections.get(name) ?? []), acds)) {
      if (ACIS_TYPES.has(e.type)) out.push({ type: e.type, handle: (rawOf(e, 5) ?? "").trim().toUpperCase(), data: e.data });
    }
  }
  return out;
}

/**
 * The MLINESTYLE objects of an ASCII DXF drawing by handle (upper-case hex), as mlineStyleOf reads them. For the checks:
 * each is compared with its DWG twin's.
 */
export function dxfMlineStyles(text: string | Iterable<string> | Uint8Array): Map<string, MlineStyle> {
  const sections = sectionsOf(readPairs(text));
  const objects = objectsByHandle(entriesOf(sections.get("OBJECTS") ?? []));
  const out = new Map<string, MlineStyle>();
  for (const [handle, e] of objects) if (e.type === "MLINESTYLE") out.set(handle, mlineStyleOf(e));
  return out;
}

/** The OBJECTS section's entries by handle (upper-case hex). */
export function objectsByHandle(list: readonly Entry[]): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const e of list) {
    const h = (rawOf(e, 5) ?? "").trim().toUpperCase();
    if (h) out.set(h, e);
  }
  return out;
}

/**
 * The GROUP objects, by the ACAD_GROUP dictionary the root dictionary names: each entry's name (3) and the group's
 * handle (350), and the group's members (its 340 handles). A name whose handle is not a GROUP is left out.
 */
export function groupDefsOf(objects: ReadonlyMap<string, Entry>): DxfGroupDef[] {
  let dictHandle = "";
  for (const d of objects.values()) {
    dictHandle = entryHandle(d, "ACAD_GROUP");
    if (dictHandle) break;
  }
  const dict = objects.get(dictHandle);
  if (!dict) return [];
  const out: DxfGroupDef[] = [];
  for (let i = 0; i + 1 < dict.pairs.length; i++) {
    if (dict.pairs[i].code !== 3) continue;
    const ref = dict.pairs[i + 1];
    if (ref.code !== 350 && ref.code !== 360) continue;
    const group = objects.get(ref.value.trim().toUpperCase());
    if (!group || group.type !== "GROUP") continue;
    const handles = group.pairs.filter((p) => p.code === 340).map((p) => p.value.trim().toUpperCase());
    out.push({ name: dict.pairs[i].value.trim(), handles });
  }
  return out;
}

/** A SUN object as a light: its status, intensity, colour, and the date (91) and time of day (92) it is for. */
export function sunOf(e: Entry): DxfLight {
  const aci = Math.round(numOf(e, 63, 0));
  const color = hasCode(e, 421) ? numOf(e, 421) & 0xffffff : aci >= 1 && aci <= 255 ? aciColor(aci) : undefined;
  return {
    kind: "sun",
    name: "",
    on: numOf(e, 290, 1) !== 0,
    intensity: numOf(e, 40, 1),
    ...(color !== undefined ? { color } : {}),
    ...(aci >= 1 && aci <= 255 ? { index: aci } : {}),
    julianDay: numOf(e, 91),
    millisOfDay: numOf(e, 92),
  };
}

/**
 * The extended data of an entry: each application (1001) with its groups of 1000 to 1071, or undefined when it has none.
 * The groups keep their order, and a nested list's braces (1002) are groups like any other. A string (1000 to 1009) keeps
 * its spaces, which are part of its value; a number is trimmed.
 */
export function xdataOf(e: Entry): Record<string, XDataPair[]> | undefined {
  let out: Record<string, XDataPair[]> | undefined;
  let app: string | null = null;
  for (const p of e.pairs) {
    if (p.code === 1001) {
      app = p.value.trim();
      const into: Record<string, XDataPair[]> = out ?? Object.create(null);
      into[app] = into[app] ?? [];
      out = into;
    } else if (app !== null && out && p.code >= 1000 && p.code <= 1071) {
      (out[app] as XDataPair[]).push({ code: p.code, value: p.code <= 1009 ? p.value : p.value.trim() });
    }
  }
  return out;
}

/** The handle and extended data an entity made from this entry keeps (see DxfEntity), as far as the entry gives them. */
function idsOf(e: Entry | null): { handle?: string; xdata?: Record<string, XDataPair[]> } {
  if (!e) return {};
  const handle = (rawOf(e, 5) ?? "").trim().toUpperCase();
  const xdata = xdataOf(e);
  return { ...(handle ? { handle } : {}), ...(xdata ? { xdata } : {}) };
}

/** The handle an entry's extension dictionary is at (its 360 inside "{ACAD_XDICTIONARY"), or "". */
function xdicOf(e: Entry): string {
  const i = e.pairs.findIndex((p) => p.code === 102 && p.value.trim().toUpperCase() === "{ACAD_XDICTIONARY");
  const p = i >= 0 ? e.pairs[i + 1] : undefined;
  return p && p.code === 360 ? p.value.trim().toUpperCase() : "";
}

/** The handle a DICTIONARY gives for a name (its 3 followed by a 350 or 360), or "". */
function entryHandle(dict: Entry | undefined, name: string): string {
  if (!dict || dict.type !== "DICTIONARY") return "";
  const i = dict.pairs.findIndex((p) => p.code === 3 && p.value.trim() === name);
  const p = i >= 0 ? dict.pairs[i + 1] : undefined;
  return p && (p.code === 350 || p.code === 360) ? p.value.trim().toUpperCase() : "";
}

/**
 * Gives each clipped INSERT its clip (see Entry.clip): the SPATIAL_FILTER under ACAD_FILTER > SPATIAL
 * in its extension dictionary. An inverted clip (which shows what is outside) is left unclipped, as
 * its boundaries are kept in a form not read here.
 */
/**
 * Gives each PDF, DWF or DGN underlay the file name its definition names (group 1 of the object its 340 points at),
 * and the page, sheet or model name (group 2), as a group of its own, as withImages does for an IMAGE. An underlay
 * with no definition keeps no name.
 */
export function withUnderlays(list: readonly Entry[], objects: ReadonlyMap<string, Entry>): Entry[] {
  return list.map((e) => {
    if (!UNDERLAY_TYPES.has(e.type)) return e;
    const def = objects.get((rawOf(e, 340) ?? "").trim().toUpperCase());
    if (!def || !UNDERLAY_DEFINITION_TYPES.has(def.type)) return e;
    const path = (rawOf(def, 1) ?? "").trim();
    const page = (rawOf(def, 2) ?? "").trim();
    const extra: Pair[] = [];
    if (path) extra.push({ code: 1, value: path });
    if (page) extra.push({ code: 2, value: page });
    return extra.length > 0 ? { ...e, pairs: [...e.pairs, ...extra] } : e;
  });
}

/** The underlay entities (PDF, DWF and DGN) and their definition objects; a DWG's are named the same way (dwg.ts). */
const UNDERLAY_TYPES = new Set(["PDFUNDERLAY", "DWFUNDERLAY", "DGNUNDERLAY"]);
const UNDERLAY_DEFINITION_TYPES = new Set(["PDFDEFINITION", "DWFDEFINITION", "DGNDEFINITION"]);

/**
 * Gives each IMAGE the file name its IMAGEDEF names (group 1 of the object its 340 points at), as a group 1
 * of its own, so the walk can find the picture by name. An IMAGE with no IMAGEDEF keeps no name.
 */
export function withImages(list: readonly Entry[], objects: ReadonlyMap<string, Entry>): Entry[] {
  return list.map((e) => {
    if (e.type !== "IMAGE") return e;
    const def = objects.get((rawOf(e, 340) ?? "").trim().toUpperCase());
    const path = def?.type === "IMAGEDEF" ? (rawOf(def, 1) ?? "").trim() : "";
    return path ? { ...e, pairs: [...e.pairs, { code: 1, value: path }] } : e;
  });
}

/** The group codes a proxy entity passes to the shapes its graphic draws: its layer, line type, lineweight, colour and visibility. */
const PROXY_OWN_CODES = new Set([6, 8, 48, 60, 62, 67, 370, 420]);

/**
 * The proxy graphics stream of an ACAD_PROXY_ENTITY: the 310 lines between its graphics size (160, or 92 before
 * R2010) and its object data size (161, or 93). The object data after those is not drawing, so it is left out.
 */
export function proxyGraphicHex(pairs: readonly Pair[]): string {
  let inGraphic = false;
  let hex = "";
  for (const p of pairs) {
    if (p.code === 160 || p.code === 92) inGraphic = true;
    else if (p.code === 161 || p.code === 93) inGraphic = false;
    else if (p.code === 310 && inGraphic) hex += p.value.trim();
  }
  return hex;
}

/**
 * An ACAD_PROXY_ENTITY's drawing: its graphic is the same stream a DWG proxy carries, so dwgProxy.ts reads it,
 * and each shape it draws comes in as an entity of its own in the place of the proxy, on the proxy's layer and
 * in its colour unless the graphic sets one (as dwg.ts does for DWG proxies). A proxy with no graphic, or one
 * the decoder refuses, stays as it is, so the walk counts it as skipped.
 */
export function withProxyGraphics(list: readonly Entry[]): Entry[] {
  const out: Entry[] = [];
  for (const e of list) {
    const hex = e.type === "ACAD_PROXY_ENTITY" ? proxyGraphicHex(e.pairs) : "";
    const graphic = hex.length > 0 ? proxyGraphic(fromHex(hex)) : null;
    if (!graphic || graphic.refused || graphic.shapes.length === 0) {
      out.push(e);
      continue;
    }
    const own = e.pairs.filter((p) => PROXY_OWN_CODES.has(p.code));
    for (const shape of graphic.shapes) out.push({ type: shape.type, pairs: [...shape.pairs, ...proxyStyle(own, shape.style)] });
  }
  return out;
}

/** The key a picture file is found by: its base name in upper case, so a path from another machine still matches. */
export function imageKey(path: string): string {
  return (path.split(/[\\/]/).pop() ?? "").trim().toUpperCase();
}

/**
 * The draw order AutoCAD keeps in its SORTENTSTABLE objects (DRAWORDER). Each table pairs an entity's handle
 * (331) with a sort handle (the 5 after it), and AutoCAD draws the entities in ascending sort handle order.
 * An entity with no pair keeps its own handle as its sort handle, so the file order stands for the rest when
 * handles ascend in the file. With no table the file order is the draw order. The sort is stable, so entities
 * with equal keys keep their file order.
 */
export function inDrawOrder(list: readonly Entry[], objects: ReadonlyMap<string, Entry>): Entry[] {
  const sortOf = new Map<string, string>();
  for (const o of objects.values()) {
    if (o.type !== "SORTENTSTABLE") continue;
    let entity = "";
    for (const p of o.pairs) {
      if (p.code === 331) entity = p.value.trim().toUpperCase();
      else if (p.code === 5 && entity !== "") {
        sortOf.set(entity, p.value.trim().toUpperCase());
        entity = "";
      }
    }
  }
  if (sortOf.size === 0) return list as Entry[];
  const keyOf = (e: Entry): bigint => {
    const handle = (rawOf(e, 5) ?? "").trim().toUpperCase();
    const sort = sortOf.get(handle) ?? handle;
    return /^[0-9A-F]+$/.test(sort) ? BigInt(`0x${sort}`) : BigInt(0);
  };
  return list
    .map((e, index) => ({ e, index, key: keyOf(e) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index))
    .map((x) => x.e);
}

export function withClips(list: readonly Entry[], objects: ReadonlyMap<string, Entry>): Entry[] {
  if (objects.size === 0) return list as Entry[];
  return list.map((e) => {
    if (e.type !== "INSERT") return e;
    const xdic = xdicOf(e);
    if (!xdic) return e;
    const filter = objects.get(entryHandle(objects.get(entryHandle(objects.get(xdic), "ACAD_FILTER")), "SPATIAL"));
    if (!filter || filter.type !== "SPATIAL_FILTER") return e;
    const roundTrip = objects.get(entryHandle(objects.get(xdicOf(filter)), "ACAD_XREC_ROUNDTRIP"));
    if (roundTrip?.pairs.some((p) => p.value.trim() === "ACAD_INVERTEDCLIP_ROUNDTRIP")) return e;
    const clip = clipOf(filter.pairs);
    return clip ? { ...e, clip } : e;
  });
}

/** Gives each MLINE its MLINESTYLE (the object its 340 names, see Entry.mlineStyle); the other entries pass through. */
export function withMlineStyles(list: readonly Entry[], objects: ReadonlyMap<string, Entry>): Entry[] {
  return list.map((e) => {
    if (e.type !== "MLINE") return e;
    const style = objects.get((rawOf(e, 340) ?? "").trim().toUpperCase());
    return style?.type === "MLINESTYLE" ? { ...e, mlineStyle: style } : e;
  });
}

/** Gives each solid, region and body its ACIS data (see Entry.data); the other entries pass through. */
export function withAcis(list: readonly Entry[], acds: ReadonlyMap<string, Uint8Array>): Entry[] {
  return list.map((e) => {
    if (!ACIS_TYPES.has(e.type)) return e;
    const data = acisOf(e, acds);
    return data ? { ...e, data } : e;
  });
}

/**
 * The ACIS data of one entity. Before R2013 it is in the entity itself, as group 1 lines of SAT
 * text; from R2013 the entity has none, and its data is the ACDSDATA record for its handle (group 5).
 */
function acisOf(e: Entry, acds: ReadonlyMap<string, Uint8Array>): Uint8Array | undefined {
  if (e.pairs.some((p) => p.code === 1 || p.code === 3)) return satBytes(e.pairs);
  return acds.get((rawOf(e, 5) ?? "").trim().toUpperCase());
}

/**
 * The SAT text of an entity's group 1 and 3 lines: a group 1 line starts a new line of text and a
 * group 3 line goes on from the one before. Text whose first character is not a digit is ciphered,
 * each printable character swapped for 0x9F minus its code (a SAT file opens with its version
 * numbers), so it is deciphered here; the same swap is in the DWG reader.
 */
function satBytes(pairs: readonly Pair[]): Uint8Array {
  let text = "";
  for (const p of pairs) {
    if (p.code === 1) text += (text.length > 0 ? "\n" : "") + p.value;
    else if (p.code === 3) text += p.value;
  }
  const first = /\S/.exec(text);
  const ciphered = first !== null && !/\d/.test(first[0]);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[i] = ciphered && c > 0x20 && c < 0x9f ? 0x9f - c : c;
  }
  return out;
}

/**
 * The ACIS data of each ACDSDATA record (R2013 on), by its entity's handle: the bytes of its
 * ASM_Data column, which are the 310 lines of hex that follow the column's 94 byte count.
 */
export function acdsOf(records: readonly Entry[]): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const r of records) {
    if (r.type !== "ACDSRECORD") continue;
    let handle = "";
    let column = "";
    const hex: string[] = [];
    for (const p of r.pairs) {
      if (p.code === 2) column = p.value.trim();
      else if (p.code === 320 && handle === "") handle = p.value.trim().toUpperCase();
      else if (p.code === 310 && column === "ASM_Data") hex.push(p.value.trim());
    }
    if (handle !== "" && hex.length > 0) out.set(handle, fromHex(hex.join("")));
  }
  return out;
}

/** The bytes of a run of hex digit pairs. */
export function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/** $INSUNITS from the HEADER section; 0 when it is not set. */
export function insUnits(header: readonly Pair[] | undefined): number {
  return Math.round(headerNum(header, "$INSUNITS", 70, 0));
}

/** A header variable's number in group `code`; the fallback when it is not set. */
export function headerNum(header: readonly Pair[] | undefined, name: string, code: number, fallback: number): number {
  if (!header) return fallback;
  for (let i = 0; i < header.length; i++) {
    if (header[i].code !== 9 || header[i].value.trim().toUpperCase() !== name) continue;
    for (let j = i + 1; j < header.length && header[j].code !== 9; j++) {
      const n = parseNum(header[j].value);
      if (header[j].code === code && Number.isFinite(n)) return n;
    }
  }
  return fallback;
}

/** A header variable's text (its group `code`), or undefined when the header has none. */
export function headerText(header: readonly Pair[] | undefined, name: string, code: number): string | undefined {
  if (!header) return undefined;
  for (let i = 0; i < header.length; i++) {
    if (header[i].code !== 9 || header[i].value.trim().toUpperCase() !== name) continue;
    for (let j = i + 1; j < header.length && header[j].code !== 9; j++) if (header[j].code === code) return header[j].value.trim();
  }
  return undefined;
}

/** The LAYER and LTYPE records of the TABLES section. */
export function tablesOf(list: readonly Entry[], ltscale: number): DxfTables {
  const layers = new Map<string, DxfLayer>();
  const lineTypes = new Map<string, DxfLineType>();
  const styles = new Map<string, DxfTextStyle>();
  const views: DxfView[] = [];
  const records: DxfTableRecord[] = [];
  for (const e of list) {
    const name = (rawOf(e, 2) ?? "").trim();
    if (!name) continue;
    // a record of a table keeps its extended data (every table's, not only the ones read below)
    const xdata = TABLE_RECORDS.has(e.type) ? xdataOf(e) : undefined;
    if (xdata) records.push({ table: e.type, name, xdata });
    if (e.type === "VIEW") {
      views.push({ ...viewOf(e, name), ...xdataField(xdata) });
      continue;
    }
    if (e.type === "LAYER") {
      // a negative colour is a layer turned off; flag 1 is a frozen one
      const aci = numOf(e, 62, 7);
      layers.set(name.toUpperCase(), {
        color: hasCode(e, 420) ? numOf(e, 420) & 0xffffff : aciColor(aci),
        ...(hasCode(e, 420) ? {} : { index: Math.abs(aci) || 7 }),
        lineType: (rawOf(e, 6) ?? "").trim(),
        weight: Math.round(numOf(e, 370, -3)),
        shown: aci >= 0 && (numOf(e, 70) & 1) === 0,
        ...opacityField(opacityOfXdata(xdata)),
        ...xdataField(xdata),
        ...materialField(rawOf(e, 347)),
      });
    } else if (e.type === "LTYPE") {
      lineTypes.set(name.toUpperCase(), { name, dashes: e.pairs.filter((p) => p.code === 49).map((p) => parseNum(p.value)).filter(Number.isFinite), ...xdataField(xdata) });
    } else if (e.type === "STYLE") {
      // a text style's fixed height, width factor, oblique angle and primary font file
      const width = numOf(e, 41, 1);
      styles.set(name.toUpperCase(), {
        font: (rawOf(e, 3) ?? "").trim(),
        widthFactor: width > 0 ? width : 1,
        oblique: numOf(e, 50),
        height: Math.max(0, numOf(e, 40)),
        ...xdataField(xdata),
      });
    }
  }
  return { layers, lineTypes, styles, ltscale: ltscale > 0 ? ltscale : 1, views, records };
}

/** The table records whose XDATA is kept (see DxfTableRecord): the TABLES' record types. */
const TABLE_RECORDS: ReadonlySet<string> = new Set(["LAYER", "STYLE", "LTYPE", "VIEW", "VPORT", "UCS", "DIMSTYLE", "BLOCK_RECORD", "APPID"]);

/** An XDATA field for a record: its extended data, or nothing when there is none. */
function xdataField(xdata: XData | undefined): { xdata?: XData } {
  return xdata ? { xdata } : {};
}

// ---- entry access -----------------------------------------------------------------

/** A number from text, or NaN when it is not one. */
function parseNum(text: string): number {
  const t = text.trim();
  const n = Number(t);
  return t !== "" && Number.isFinite(n) ? n : NaN;
}

/** The value of the first pair with this group code, or undefined. */
export function rawOf(e: Entry, code: number): string | undefined {
  return e.pairs.find((p) => p.code === code)?.value;
}

export function hasCode(e: Entry, code: number): boolean {
  return e.pairs.some((p) => p.code === code);
}

/** A number from the first pair with this group code; the fallback when it is missing or not a number. */
export function numOf(e: Entry, code: number, fallback = 0): number {
  const n = parseNum(rawOf(e, code) ?? "");
  return Number.isFinite(n) ? n : fallback;
}

/** The point in group codes x and x + 10 (y), or null when either is missing. */
export function pointOf(e: Entry, code: number): Pt | null {
  if (!hasCode(e, code) || !hasCode(e, code + 10)) return null;
  const x = parseNum(rawOf(e, code) ?? "");
  const y = parseNum(rawOf(e, code + 10) ?? "");
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * The layer an entity is on: its own, under the xref it is in (`prefix`), or the layer of the INSERT
 * when it is on layer 0 inside a block (an xref's layer 0 inherits the same way).
 */
function layerOf(e: Entry, inherited: string | null, prefix: string): string {
  const own = (rawOf(e, 8) ?? "0").trim() || "0";
  return own === "0" && inherited !== null ? inherited : prefix + own;
}

// ---- walking the entities -----------------------------------------------------------

/** Reads a run of entities (a section or a block body) into the walk, placed as `place` says. */
function readEntries(list: readonly Entry[], w: Walk, place: Place): void {
  let i = 0;
  while (i < list.length) {
    const e = list[i];
    if (e.type === "REPEAT") {
      const end = list.findIndex((x, k) => k > i && x.type === "ENDREP");
      if (end > i) {
        repeatArray(list.slice(i + 1, end), list[end], w, place);
        i = end + 1;
        continue;
      }
    }
    let kids: Entry[] = [];
    let next = i + 1;
    if (e.type === "POLYLINE") {
      ({ kids, next } = takeKids(list, i + 1, "VERTEX"));
    } else if (e.type === "INSERT" && numOf(e, 66) === 1) {
      ({ kids, next } = takeKids(list, i + 1, "ATTRIB"));
    }
    i = next;
    // paper space entities are not part of the model; a layout's sheet reads them (sheetOf), with the paper flag set
    if (numOf(e, 67) === 1 && !place.paper) continue;
    // invisible entities (a dynamic block's other visibility states, for one) are not drawn
    if (numOf(e, 60) === 1) continue;
    const outer = w.current;
    w.current = e;
    readOne(e, kids, w, place);
    w.current = outer;
  }
}

/**
 * An AutoCAD 2.10 REPEAT array: the entities between REPEAT and ENDREP are drawn once for each cell, ENDREP's
 * 70 columns and 71 rows, spaced by 40 (across) and 41 (up), each copy moved from the first by its cell.
 */
function repeatArray(items: readonly Entry[], end: Entry, w: Walk, place: Place): void {
  const cols = Math.max(1, Math.round(numOf(end, 70, 1)));
  const rows = Math.max(1, Math.round(numOf(end, 71, 1)));
  const dx = numOf(end, 40);
  const dy = numOf(end, 41);
  if (w.copies + cols * rows > MAX_COPIES) return;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      w.copies++;
      const m = compose({ a: 1, b: 0, c: 0, d: 1, e: c * dx, f: r * dy }, place.m);
      readEntries(items, w, { ...place, m, m3: compose3(place.m3, translate3(c * dx, r * dy, 0)) });
    }
  }
}

/** The entries of one kind that follow an entity, and the index after them (and after their SEQEND). */
export function takeKids(list: readonly Entry[], from: number, kind: string): { kids: Entry[]; next: number } {
  const kids: Entry[] = [];
  let j = from;
  while (j < list.length && list[j].type === kind) kids.push(list[j++]);
  if (j < list.length && list[j].type === "SEQEND") j++;
  return { kids, next: j };
}

/** Entities whose coordinates are in their object coordinate system (OCS), set by the extrusion 210/220/230. */
const IN_OCS = new Set(["ARC", "CIRCLE", "LWPOLYLINE", "POLYLINE", "TEXT", "ATTRIB", "ATTDEF", "INSERT", "SOLID", "TRACE", "DIMENSION", "ARC_DIMENSION", "LARGE_RADIAL_DIMENSION", "ACAD_TABLE", "HATCH"]);

/**
 * A LIGHT entity: its type (70: 1 distant, 2 point, 3 spot), layer, status (290), intensity (40), position (10) and target (11),
 * moved into the drawing by the inserts it is in, and its colour (421 true colour, else 63 index colour). Not drawn; it
 * is counted as read, not skipped.
 */
function light(w: Walk, place: Place, e: Entry, layer: string): void {
  const kind = ({ 1: "distant", 2: "point", 3: "spot" } as Record<number, DxfLight["kind"]>)[numOf(e, 70, 1)];
  if (!kind) {
    skip(w, e.type);
    return;
  }
  const pos = (code: number): { x: number; y: number; z: number } => {
    const p = placeFlat(place.m3, [numOf(e, code), numOf(e, code + 10), numOf(e, code + 20)]);
    return { x: p[0], y: p[1], z: p[2] };
  };
  const aci = Math.round(numOf(e, 63, 0));
  const color = hasCode(e, 421) ? numOf(e, 421) & 0xffffff : aci >= 1 && aci <= 255 ? aciColor(aci) : undefined;
  w.lights.push({
    kind,
    name: (rawOf(e, 1) ?? "").trim(),
    layer,
    on: numOf(e, 290, 1) !== 0,
    intensity: numOf(e, 40, 1),
    at: pos(10),
    ...(kind === "spot" || kind === "distant" ? { target: pos(11) } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(aci >= 1 && aci <= 255 ? { index: aci } : {}),
  });
}

/** Whether a polyline's vertices are all at one point (one vertex, or repeats of it), so it draws nothing. */
function drawsNothing(verts: readonly Vertex[]): boolean {
  return verts.length > 0 && verts.every((v) => same(v.p, verts[0].p));
}

function readOne(e: Entry, kids: readonly Entry[], w: Walk, place: Place): void {
  // a 3D polyline (flag 8) is in world coordinates, like LINE and the rest
  const ocs = IN_OCS.has(e.type) && !(e.type === "POLYLINE" && (numOf(e, 70) & 8) !== 0) ? ocsOf(e) : null;
  const m = ocs ? compose(place.m, ocs) : place.m;
  const layer = layerOf(e, place.layer, place.prefix);
  const style = styleOf(e, layer, place, w);
  switch (e.type) {
    case "POINT": {
      // a point's coordinates are in world coordinates (its extrusion is only a normal), so no object system applies
      const at = pointOf(e, 10);
      push(w, e.type, layer, withZ(at ? { kind: "point", at: applyPt(m, at) } : null, [zIn(place.m3, point3Of(e, 10))]), style);
      return;
    }
    case "LINE":
    case "3DLINE": {
      const a = pointOf(e, 10);
      const b = pointOf(e, 11);
      // a line of no length draws nothing, so it is not counted as left out (a 3D one upright in the plan is kept below)
      if (a && b && same(a, b) && same3(point3Of(e, 10), point3Of(e, 11)) && numOf(e, 39) === 0) return;
      push(w, e.type, layer, withZ(a && b ? lineShape(m, a, b) : null, [zIn(place.m3, point3Of(e, 10)), zIn(place.m3, point3Of(e, 11))]), style);
      // a line's ends are in world coordinates; its thickness runs along its extrusion
      if (e.type === "LINE" && a && b) thicken(w, place, e, layer, style, [point3Of(e, 10), point3Of(e, 11)], false, null, ocs3Of(e));
      return;
    }
    case "LWPOLYLINE": {
      const closed = (numOf(e, 70) & 1) === 1;
      // a constant width (43) is every vertex's width when the vertices give none of their own (their widths win)
      const width = numOf(e, 43, 0);
      const verts = lwVertices(e, true);
      if (drawsNothing(verts)) return;
      const constant = width > 0 && !verts.some((v) => (v.start ?? 0) > 0 || (v.end ?? 0) > 0);
      const widened = constant ? verts.map((v) => ({ ...v, start: width, end: width })) : verts;
      // a file whose vertices give their own widths keeps the constant width (43) as the pen weight of its plain segments
      const kept = numOf(e, 370, -1) < 0 && width > 0 && !constant ? { ...style, weight: width * unitMm(w) } : style;
      pushPolyline(w, e, layer, polylineParts(m, widened, closed, unitMm(w), numOf(e, 370, -1) < 0), kept);
      if (numOf(e, 39) !== 0) {
        const plan = tracePoints(verts, closed);
        const o = ocs3Of(e);
        // AutoCAD's hidden-line rule caps circles, solids, traces and wide segments, not a plain polyline: a closed one is an open tube
        thicken(w, place, e, layer, style, plan.map((p) => ocsPt3(o, p, ocsElevation(e))), closed, null, o);
      }
      return;
    }
    case "POLYLINE": {
      // polyface and polygon meshes are surfaces, not outlines: their faces are meshes, in world coordinates
      if ((numOf(e, 70) & 64) !== 0) {
        pushMesh(w, place, e.type, layer, polyfaceFaces(kids), style);
        return;
      }
      if ((numOf(e, 70) & 16) !== 0) {
        pushMesh(w, place, e.type, layer, polygonFaces(e, kids), style);
        return;
      }
      const closed = (numOf(e, 70) & 1) === 1;
      const fitted = fittedCurve(m, e, kids, closed);
      if (fitted) {
        push(w, e.type, layer, fitted, style);
        return;
      }
      const verts: Vertex[] = [];
      const heights: number[] = [];
      for (const v of kids) {
        // a spline-fit polyline keeps its frame's control points (flag 16) beside the fitted vertices
        if ((numOf(v, 70) & 16) !== 0) continue;
        const p = pointOf(v, 10);
        if (!p) continue;
        // a vertex's own width (40, 41) wins over the polyline's default (its header's 40, 41)
        verts.push({ p, bulge: numOf(v, 42), start: hasCode(v, 40) ? numOf(v, 40) : numOf(e, 40), end: hasCode(v, 41) ? numOf(v, 41) : numOf(e, 41) });
        heights.push(zIn(place.m3, point3Of(v, 10)));
      }
      // vertices all at one point draw nothing
      if (drawsNothing(verts) && heights.every((z) => z === heights[0])) return;
      // only a 3D polyline (flag 8) keeps its heights; a 2D one's vertices are in its plane, and its widths are drawn
      if ((numOf(e, 70) & 8) !== 0) {
        push(w, e.type, layer, withZ(polylineShape(m, tracePoints(verts, closed), closed), heights), style);
        return;
      }
      pushPolyline(w, e, layer, polylineParts(m, verts, closed, unitMm(w), numOf(e, 370, -1) < 0), style);
      if (numOf(e, 39) !== 0) {
        const plan = tracePoints(verts, closed);
        const o = ocs3Of(e);
        // AutoCAD's hidden-line rule caps circles, solids, traces and wide segments, not a plain polyline: a closed one is an open tube
        thicken(w, place, e, layer, style, plan.map((p) => ocsPt3(o, p, ocsElevation(e))), closed, null, o);
      }
      return;
    }
    case "SOLID":
    case "TRACE": {
      // the corners go 1, 2, 4, 3 around the outline; a triangle repeats its third corner as the fourth
      const pts = [pointOf(e, 10), pointOf(e, 11), pointOf(e, 13), pointOf(e, 12)].filter((p): p is Pt => p !== null);
      const outline = pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]));
      if (outline.length > 1 && same(outline[0], outline[outline.length - 1])) outline.pop();
      push(w, e.type, layer, outline.length >= 3 ? { kind: "fill", rings: [outline.map((p) => applyPt(m, p))] } : null, style);
      // a thickened solid or trace is a closed outline pushed along its extrusion, filled at both ends
      if (outline.length >= 3 && numOf(e, 39) !== 0) {
        const o = ocs3Of(e);
        thicken(w, place, e, layer, style, outline.map((p) => ocsPt3(o, p, ocsElevation(e))), true, outline, o);
      }
      return;
    }
    case "3DFACE": {
      // the corners go round the face in world coordinates; a triangle repeats its third corner as its fourth
      const pts = [10, 11, 12, 13].map((c) => point3Of(e, c)).filter(finite3);
      const corners = pts.filter((p, i) => i === 0 || !same3(p, pts[i - 1]));
      if (corners.length > 1 && same3(corners[0], corners[corners.length - 1])) corners.pop();
      pushMesh(w, place, e.type, layer, [corners.flatMap((p) => [p.x, p.y, p.z])], style);
      return;
    }
    case "MESH":
      pushMesh(w, place, e.type, layer, smoothedFaces(w, e), style);
      return;
    case "3DSOLID":
    case "REGION":
    case "BODY":
    case "SURFACE":
    case "PLANESURFACE":
    case "EXTRUDEDSURFACE":
    case "LOFTEDSURFACE":
    case "REVOLVEDSURFACE":
    case "SWEPTSURFACE":
    case "NURBSURFACE":
      // its ACIS data is in world coordinates, so only the inserts place it; one with none cannot be drawn
      if (e.data) w.solids.push({ type: e.type, layer, style: materialStyle(style), m3: place.m3, data: e.data });
      else skip(w, e.type);
      return;
    case "SPLINE":
      push(w, e.type, layer, splineShape(m, e), style);
      return;
    case "HELIX":
      // a helix is the spline it draws: its control points and knots (the entries before its AcDbHelix marker) are read as
      // a SPLINE's, with their heights kept; the axis, radius and turns after the marker are not needed to draw it (helixFields)
      push(w, e.type, layer, splineShape(m, helixSpline(e), place.m3), style);
      return;
    case "RAY":
    case "XLINE": {
      // a ray or construction line: its start (10) and direction (11); drawn to the drawing's extents once the walk is done
      const at = pointOf(e, 10);
      const dir = pointOf(e, 11);
      if (!at || !dir || (dir.x === 0 && dir.y === 0)) {
        skip(w, e.type);
        return;
      }
      w.rays.push({ type: e.type, layer, style, a: applyPt(m, at), d: applyVec(m, dir) });
      return;
    }
    case "MLINE": {
      // a multiline: each of its elements is a line through the vertices, and its style adds the fill and caps (see mlineShapes)
      const sty = e.mlineStyle ? mlineStyleOf(e.mlineStyle) : undefined;
      const parts = mlineShapes(m, e, sty);
      if (parts.length === 0) skip(w, e.type);
      for (const part of parts) push(w, e.type, layer, part.shape, mlinePartStyle(w, e, place, style, sty, part.element));
      return;
    }
    case "TOLERANCE": {
      // a feature control frame: its text in a box about it (see toleranceShapes)
      const shapes = toleranceShapes(m, e);
      if (shapes.length === 0) skip(w, e.type);
      for (const shape of shapes) push(w, e.type, layer, shape, style);
      return;
    }
    case "LEADER": {
      // the leader's line, and its arrowhead at the first point, pointing along the first segment, unless group 71 is 0;
      // the annotation is an object of its own, left out
      const pts = e.pairs.filter((p) => p.code === 10).length;
      push(w, e.type, layer, pts >= 2 ? polylineShape(m, tracePoints(lwVertices(e), false), false) : null, style);
      const [tip, toward] = repeatedPoints(e, 10);
      if (tip && toward && numOf(e, 71, 1) !== 0) leaderArrow(w, place, m, e, layer, style, tip, toward, numOf(e, LEADER_ARROW, DEFAULT_ARROW), "");
      return;
    }
    case "MULTILEADER":
      multileader(w, place, m, e, layer, style);
      return;
    case "DIMENSION":
    case "ARC_DIMENSION":
    case "LARGE_RADIAL_DIMENSION":
      dimension(w, place, m, e, layer, style);
      return;
    case "CIRCLE": {
      const c = pointOf(e, 10);
      const r = numOf(e, 40);
      push(w, e.type, layer, c && r > 0 ? curveOn(m, c, { x: r, y: 0 }, { x: 0, y: r }, 0, TWO_PI) : null, style);
      if (c && r > 0 && numOf(e, 39) !== 0) {
        // a thickened circle is a closed outline in its plane, filled at both ends
        const plan = arcSamples(c, r, 0, TWO_PI);
        const o = ocs3Of(e);
        thicken(w, place, e, layer, style, plan.map((p) => ocsPt3(o, p, ocsElevation(e))), true, plan, o);
      }
      return;
    }
    case "ARC": {
      const c = pointOf(e, 10);
      const r = numOf(e, 40);
      const start = numOf(e, 50);
      const span = sweepRad(start, numOf(e, 51));
      push(w, e.type, layer, c && r > 0 ? curveOn(m, c, { x: r, y: 0 }, { x: 0, y: r }, start * DEG, span) : null, style);
      if (c && r > 0 && span > 0 && numOf(e, 39) !== 0) {
        // a thickened arc is its curve pushed along the extrusion: its walls, with no caps
        const plan = arcSamples(c, r, start * DEG, span);
        const o = ocs3Of(e);
        thicken(w, place, e, layer, style, plan.map((p) => ocsPt3(o, p, ocsElevation(e))), false, null, o);
      }
      return;
    }
    case "ELLIPSE": {
      // the major axis end (11) is relative to the centre; the minor axis is a quarter turn of it, scaled by the ratio
      const c = pointOf(e, 10);
      const major = pointOf(e, 11);
      const ratio = numOf(e, 40, 1);
      const t0 = numOf(e, 41, 0);
      let span = numOf(e, 42, TWO_PI) - t0;
      while (span <= 0) span += TWO_PI;
      span = Math.min(span, TWO_PI);
      const minor = major ? { x: -major.y * ratio, y: major.x * ratio } : null;
      push(w, e.type, layer, c && major && minor ? curveOn(m, c, major, minor, t0, span) : null, style);
      return;
    }
    case "TEXT":
    case "MTEXT":
      addText(w, m, e, layer, style);
      return;
    case "ATTRIB":
      // an ATTRIB read on its own (not after an INSERT, which takes its attributes in insert()) belongs to no block
      addText(w, m, e, layer, style, attributeOf(e, ""));
      return;
    case "ATTDEF":
      // a definition in model or paper space is drawn as its tag (BricsCAD and TrueView do so, per ezdxf's notes), unless
      // it is invisible (70 bit 1); one inside a block (depth above 0) is a template for its inserts, and draws nothing
      if (place.depth !== 0 || (numOf(e, 70) & 1) !== 0) return;
      // a multi-line definition has no tag here (its tag is in the MTEXT inside, which the DWG reader does not read): left out
      if (!hasCode(e, 2)) {
        skip(w, e.type);
        return;
      }
      // the text is drawn as the tag, but the definition keeps its own default value, prompt, tag, flags and field length
      addText(w, m, { ...e, pairs: [...e.pairs.filter((p) => p.code !== 1), { code: 1, value: rawOf(e, 2) ?? "" }] }, layer, style, attributeOf(e, ""));
      return;
    case "HATCH":
      hatch(w, m, e, layer, style);
      return;
    case "WIPEOUT":
      wipeout(w, m, e, layer, style);
      return;
    case "IMAGE":
      imageEntity(w, m, e, layer, style);
      return;
    case "OLEFRAME":
    case "OLE2FRAME":
      oleFrame(w, m, e, layer, style);
      return;
    case "PDFUNDERLAY":
    case "DWFUNDERLAY":
    case "DGNUNDERLAY":
      underlay(w, m, e, layer, style);
      return;
    case "SECTIONOBJECT":
      sectionObject(w, m, e, style);
      return;
    case "INSERT":
      insert(w, place, m, e, layer, kids, style);
      return;
    case "ACAD_TABLE":
      // a table draws as an insert of its anonymous block, which holds its lines and cell text
      insert(w, place, m, e, layer, [], style);
      return;
    case "LIGHT":
      light(w, place, e, layer);
      return;
    // sequence markers and polyline vertices, not objects of their own
    case "VERTEX":
    case "SEQEND":
    case "BLOCK":
    case "ENDBLK":
      return;
    default:
      skip(w, e.type);
  }
}

/**
 * The curve of a 2D polyline drawn as a curve (flag 2, curve-fit, or 4, spline-fit), or null for any other
 * polyline. AutoCAD keeps the points it made on the curve as vertices: a curve-fit polyline's are the
 * vertices with flag 1, a spline-fit one's the vertices with flag 8. Those are the curve, so they are
 * joined as they are. Without them, a curve-fit polyline is a smooth curve through its own vertices, and a
 * spline-fit one is a cubic B-spline with the frame's control points (flag 16), which is how AutoCAD
 * draws it from them.
 */
function fittedCurve(m: Affine, e: Entry, kids: readonly Entry[], closed: boolean): DxfShape | null {
  const flags = numOf(e, 70);
  const splineFit = (flags & 4) !== 0;
  const curveFit = (flags & 2) !== 0;
  if (!splineFit && !curveFit) return null;
  if ((flags & 8) !== 0 || (flags & 64) !== 0 || (flags & 16) !== 0) return null;
  const made = (v: Entry): boolean => (numOf(v, 70) & (splineFit ? 8 : 1)) !== 0;
  const generated = kids.filter(made).map((v) => pointOf(v, 10)).filter((p): p is Pt => p !== null);
  if (generated.length >= 2) return polylineShape(m, generated, closed);
  const originals = kids.filter((v) => !made(v) && (numOf(v, 70) & 16) === 0).map((v) => pointOf(v, 10)).filter((p): p is Pt => p !== null);
  if (splineFit) {
    const frame = kids.filter((v) => (numOf(v, 70) & 16) !== 0).map((v) => pointOf(v, 10)).filter((p): p is Pt => p !== null);
    if (frame.length < 2) return null;
    // an open uniform cubic B-spline (clamped at both ends) with the frame as its control points
    const p = Math.min(3, frame.length - 1);
    const n = frame.length;
    const knots = Array.from({ length: n + p + 1 }, (_, i) => (i <= p ? 0 : i >= n ? 1 : (i - p) / (n - p)));
    const pts = nurbsPoints(frame, knots, [], p);
    return pts ? polylineShape(m, pts, false) : null;
  }
  return originals.length >= 2 ? polylineShape(m, throughPoints(originals, closed), closed) : null;
}

/** Whether a sweep of `deg` (from 0 up to 360) is a whole turn: the two angles are the same, or a turn apart give or take rounding. */
function fullTurn(deg: number, from: number, to: number): boolean {
  return deg === 0 || (deg < 1e-9 && Math.abs(to - from) > 1);
}

/** Radians swept counter-clockwise from one angle (degrees) to another; a full turn when they are equal. */
function sweepRad(startDeg: number, endDeg: number): number {
  const deg = (((endDeg - startDeg) % 360) + 360) % 360;
  return (fullTurn(deg, startDeg, endDeg) ? 360 : deg) * DEG;
}

/**
 * An OLEFRAME or OLE2FRAME: the picture its OLE object shows (olePicture.ts), drawn as an image at the frame's corners.
 * Its data is the 310 chunks joined. An object with no picture Rodeo reads (a metafile, an embedded file, a presentation
 * it does not read) is counted as skipped under its reason.
 */
function oleFrame(w: Walk, m: Affine, e: Entry, layer: string, style: DxfStyle): void {
  const data = hexBytes(e.pairs.filter((p) => p.code === 310).map((p) => p.value.trim()));
  if (!data) {
    skip(w, `${e.type} (data not hex)`);
    return;
  }
  const corners = oleFrameCorners(data);
  if (!corners) {
    skip(w, `${e.type} (frame corners not read)`);
    return;
  }
  const picture = olePictureOf(data);
  if ("reason" in picture) {
    skip(w, picture.reason.startsWith("OLE picture") ? picture.reason : `${e.type} (${picture.reason})`);
    return;
  }
  const pts = corners.map((p) => applyPt(m, p)) as [Pt, Pt, Pt, Pt];
  push(w, e.type, layer, { kind: "picture", corners: pts, clip: null, file: "ole-picture.png", bytes: picture.png }, style);
}

function skip(w: Walk, type: string): void {
  w.skipped[type] = (w.skipped[type] ?? 0) + 1;
}

/**
 * Adds a drawn entity. Its handle and extended data are the ids of `ids` when given (an attribute's own, from its entry),
 * else those of the entry being read (w.current), so an entity made from an INSERT's own groups takes the INSERT's.
 */
export function push(w: Walk, type: string, layer: string, shape: DxfShape | null, style: DxfStyle, attribute?: DxfAttribute, ids?: IdsOf): void {
  if (!shape) {
    skip(w, type);
    return;
  }
  w.entities.push({ type, layer, shape, style, ...(ids ?? idsOf(w.current)), ...(attribute ? { attribute } : {}) });
}

/** The handle and extended data an entity keeps, as idsOf gives them. */
type IdsOf = ReturnType<typeof idsOf>;

/**
 * The attribute facts of an ATTRIB or ATTDEF entry (see DxfAttribute). `block` is the INSERT it belongs to; a definition
 * has none, so its `block` is "". The tag is trimmed; the prompt and default are kept as the file gives them.
 */
function attributeOf(entry: Entry, block: string): DxfAttribute {
  // read from the attribute's own groups: a multi-line attribute's 73 and 1 after its MTEXT marker are the MTEXT's
  const e = ownOf(entry);
  const tag = (rawOf(e, 2) ?? "").trim();
  const flags = Math.round(numOf(e, 70));
  const fieldLength = Math.round(numOf(e, 73));
  if (e.type === "ATTDEF") return { kind: "ATTDEF", tag, block: "", flags, fieldLength, prompt: rawOf(e, 3) ?? "", defaultValue: rawOf(e, 1) || boxTextOf(entry) };
  return { kind: "ATTRIB", tag, block, flags, fieldLength };
}

/**
 * How an entity draws. Its colour is a true colour (420), an index colour (62), its insert's (0)
 * or its layer's (256, or none given); its weight (370, hundredths of a millimetre) its own, its
 * layer's (-1), its insert's (-2) or the default (-3); its line type (6) by name, by layer or by
 * block, with its dashes scaled by $LTSCALE and its own scale (48).
 */
function styleOf(e: Entry, layer: string, place: Place, w: Walk): DxfStyle {
  const own = w.tables.layers.get(layer.toUpperCase());
  const aci = Math.round(numOf(e, 62, 256));
  const color =
    aci === 0 ? place.byBlock.color : hasCode(e, 420) ? numOf(e, 420) & 0xffffff : aci >= 1 && aci <= 255 ? aciColor(aci) : (own?.color ?? BLACK);
  const lw = Math.round(numOf(e, 370, -1));
  const weight = lw >= 0 ? lw / 100 : lw === -2 ? place.byBlock.weight : lw === -1 && own && own.weight >= 0 ? own.weight / 100 : null;
  const name = (rawOf(e, 6) ?? "BYLAYER").trim();
  const key = name.toUpperCase();
  const lineType = key === "BYBLOCK" ? place.byBlock.lineType : lineTypeOf(w, key === "BYLAYER" ? (own?.lineType ?? "") : name, numOf(e, 48, 1));
  const index = aci === 0 ? place.byBlock.index : hasCode(e, 420) ? undefined : aci >= 1 && aci <= 255 ? aci : own?.index;
  // transparency (440): 0x02000000 with the alpha in the low byte (255 opaque), 0x01000000 by block, else by layer
  const t = hasCode(e, 440) ? Math.round(numOf(e, 440)) >>> 0 : 0;
  const opacity = t & 0x02000000 ? (t & 0xff) / 255 : t & 0x01000000 ? place.byBlock.opacity : own?.opacity;
  const material = materialOf(e, own, place, w);
  return { color, weight, lineType, ...(index !== undefined ? { index } : {}), ...opacityField(opacity), ...(material ? { material } : {}) };
}

/** An opacity as a style field: none when it is absent or opaque. */
function opacityField(opacity: number | undefined): { opacity?: number } {
  return opacity !== undefined && opacity < 1 ? { opacity: Math.max(0, opacity) } : {};
}

/** A MATERIAL handle as a layer's or a style's field: none when the 347 is absent or empty. */
function materialField(raw: string | undefined): { material?: string } {
  const handle = (raw ?? "").trim().toUpperCase();
  return handle ? { material: handle } : {};
}

/**
 * The MATERIAL an entity is drawn with, as AutoCAD resolves it: the one its own 347 names, else its layer's (ByLayer, which
 * is no 347). A material named ByBlock is the insert's (`place.byBlock`), one named ByLayer is the layer's, and Global (the
 * drawing's default) takes none. The DWG reader gives a ByBlock entity the 347 value "BYBLOCK", since the DWG names the
 * setting in its flags and not by a handle. Checked against the DXF reference's 347 (the MATERIAL the entity names) and
 * AutoCAD's ByLayer and ByBlock rules, as the rest of the entity's settings are resolved here (styleOf).
 */
export function materialOf(e: Entry, own: DxfLayer | undefined, place: Place, w: Walk): DxfMaterial | undefined {
  const named = (rawOf(e, 347) ?? "").trim().toUpperCase();
  if (named === "BYBLOCK") return place.byBlock.material;
  let m = named ? w.materials.get(named) : undefined;
  if (!m || m.name.toUpperCase() === "BYLAYER") m = own?.material ? w.materials.get(own.material) : undefined;
  if (!m) return undefined;
  const kind = m.name.toUpperCase();
  if (kind === "BYBLOCK") return place.byBlock.material;
  return kind === "GLOBAL" || kind === "BYLAYER" ? undefined : m;
}

/** Every MATERIAL object in the OBJECTS section, by upper-case handle. */
export function materialsOf(objects: ReadonlyMap<string, Entry>): Map<string, DxfMaterial> {
  const out = new Map<string, DxfMaterial>();
  for (const [handle, e] of objects) if (e.type === "MATERIAL") out.set(handle, materialOfEntry(e));
  return out;
}

/**
 * A MATERIAL object's name, diffuse colour (71 = 1 overrides the entity's colour with 91, an AcCmEntityColor), opacity (140,
 * 0 to 1) and diffuse map file name (3, used when 72 = 1, the image-file source). Group 41 (the colour's factor) and the
 * other maps and shaders are not read; no public file sets 41.
 */
function materialOfEntry(e: Entry): DxfMaterial {
  const name = (rawOf(e, 1) ?? "").trim();
  const map = (rawOf(e, 3) ?? "").trim();
  const mapped = map !== "" && numOf(e, 72, 1) !== 0;
  const color = !mapped && numOf(e, 71) === 1 && hasCode(e, 91) ? colourOfValue(numOf(e, 91)) : undefined;
  const opacity = hasCode(e, 140) ? Math.min(1, Math.max(0, numOf(e, 140))) : undefined;
  return {
    name,
    ...(color !== undefined ? { color } : {}),
    ...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
    ...(map ? { map } : {}),
  };
}

/** An AcCmEntityColor as 0xRRGGBB: a true colour (top byte 0xC2) or an index (0xC3, the ACI in the low byte); undefined for by layer or block. */
export function colourOfValue(value: number): number | undefined {
  const u = value >>> 0;
  const kind = u >>> 24;
  if (kind === 0xc2) return u & 0xffffff;
  if (kind === 0xc3) {
    const index = u & 0xff;
    return index >= 1 && index <= 255 ? aciColor(index) : undefined;
  }
  return undefined;
}

/**
 * A 3D surface's or solid's style with its material's opacity where the entity sets none. Its colour stays the entity's,
 * for the pen that draws its edges and plan; the material's colour fills it (surfaceFill). A style with no material is
 * returned as it is, and a 2D object never reads this.
 */
export function materialStyle(style: DxfStyle): DxfStyle {
  const m = style.material;
  if (!m || style.opacity !== undefined || m.opacity === undefined) return style;
  return { ...style, opacity: m.opacity };
}

/**
 * A LAYER record's transparency, from its AcCmTransparency extended data (1071: 0x02000000 with the alpha in the low
 * byte, 255 opaque, 0 clear); none when the flag byte 0x02 is not set. Shared by the DXF and DWG readers.
 */
export function opacityOfXdata(xdata: XData | undefined): number | undefined {
  const t = xdata?.["AcCmTransparency"]?.find((p) => p.code === 1071);
  const v = t ? Number(t.value) >>> 0 : 0;
  return v & 0x02000000 ? (v & 0xff) / 255 : undefined;
}

/** The named line type at this scale (times $LTSCALE); null for a continuous or unknown one, or one with no dashes. */
export function lineTypeOf(w: Walk, name: string, scale: number): DxfLineType | null {
  const lt = w.tables.lineTypes.get(name.trim().toUpperCase());
  if (!lt || !lt.dashes.some((d) => d !== 0)) return null;
  const k = w.tables.ltscale * (scale > 0 ? scale : 1);
  return k === 1 ? lt : { name: lt.name, dashes: lt.dashes.map((d) => d * k) };
}

/**
 * An INSERT, or a MINSERT array of copies, expanded in place. Each copy is the block moved so its
 * base point is at the origin, scaled, turned and moved to the insertion point, all in the insert's
 * OCS (m is the place's transform after it). Its ATTRIB values are placed as text at their own
 * points, so only the outer transform and their own OCS apply to them. An insert of an xref draws
 * the xref's file the same way, in its own scope (see enterXref), scaled from its units; one with no
 * file to draw, or that may not be drawn here, is counted as "XREF".
 */
export function insert(w: Walk, place: Place, m: Affine, e: Entry, layer: string, attribs: readonly Entry[], style: DxfStyle): void {
  const name = (rawOf(e, 2) ?? "").trim().toUpperCase();
  const block = w.blocks.get(name);
  const def = block ? undefined : w.xrefs.get(name);
  // an overlay inside another xref, and an xref inside itself, are not drawn
  const file = def && !(def.overlay && w.open.length > 0) && !w.open.includes(name) ? w.sources.get(name) : undefined;
  if ((!block && !file) || place.depth >= MAX_DEPTH || place.inside?.includes(name)) {
    skip(w, def ? "XREF" : e.type);
    return;
  }
  const entries = block?.entries ?? file?.entities ?? [];
  const base = block?.base ?? def?.base ?? { x: 0, y: 0 };
  // an xref's file is in its own units: this takes them to the drawing's
  const k = file ? unitScale(file.insunits, w.insunits) : 1;
  const at = pointOf(e, 10) ?? { x: 0, y: 0 };
  const sx = numOf(e, 41, 1) * k;
  const sy = numOf(e, 42, 1) * k;
  // a table in a DXF file has no 50: its horizontal direction (11) turns it instead
  const dir = e.type === "ACAD_TABLE" && !hasCode(e, 50) ? pointOf(e, 11) : null;
  const rot = dir ? Math.atan2(dir.y, dir.x) : numOf(e, 50) * DEG;
  const cs = Math.cos(rot);
  const sn = Math.sin(rot);
  const cols = Math.max(1, Math.round(numOf(e, 70, 1)));
  const rows = Math.max(1, Math.round(numOf(e, 71, 1)));
  const colGap = numOf(e, 44);
  const rowGap = numOf(e, 45);
  const a = cs * sx;
  const b = sn * sx;
  const c = -sn * sy;
  const d = cs * sy;
  // an xref's entities are on its layers, under its name, which is what they are read in (see enterXref)
  const prefix = file && def ? `${place.prefix}${def.name}|` : place.prefix;
  const outer = file && def ? enterXref(w, name, prefix, file) : null;
  // the 3D frame: the insert's own extrusion, then each copy (local3) through the place's transform
  const sz = numOf(e, 43, 1) * k;
  const baseZ = block?.baseZ ?? 0;
  const outer3 = compose3(place.m3, ocs3Of(e) ?? IDENTITY3);
  // a clipped insert keeps only what is inside its boundary, attributes too; an arrayed one clips each copy to the boundary placed with it
  const clipFrom = e.clip && rows * cols === 1 ? w.entities.length : -1;
  let clipTo: Affine | null = null;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      // array steps are in the turned frame of the insert
      const gx = i * colGap;
      const gy = j * rowGap;
      const local: Affine = {
        a,
        b,
        c,
        d,
        e: at.x + cs * gx - sn * gy - (a * base.x + c * base.y),
        f: at.y + sn * gx + cs * gy - (b * base.x + d * base.y),
      };
      // the same copy in 3D: its plan is `local`, and z scales by 43 about the block's base z, at the insert's elevation
      const local3: Affine3 = [a, c, 0, local.e, b, d, 0, local.f, 0, 0, sz, numOf(e, 30) - sz * baseZ];
      w.copies++;
      if (w.copies > MAX_COPIES) throw new Error(`the drawing has more than ${MAX_COPIES} block copies`);
      clipTo = compose(m, local);
      const copyFrom = w.entities.length;
      readEntries(entries, w, { m: clipTo, m3: compose3(outer3, local3), layer, prefix, depth: place.depth + 1, inside: [...(place.inside ?? []), name], byBlock: style });
      if (e.clip && rows * cols > 1) {
        const to = clipTo;
        clipEntities(w.entities, copyFrom, e.clip.map((p) => applyPt(to, p)));
      }
    }
  }
  if (outer) leaveXref(w, outer);
  for (const att of attribs) {
    // invisible attributes are not drawn
    if ((numOf(att, 70) & 1) !== 0) continue;
    const ocs = ocsOf(att);
    const attLayer = layerOf(att, layer, place.prefix);
    // each attribute keeps the block of the INSERT it is in, as written in the file (its tag is what a block's data is named by)
    addText(w, ocs ? compose(place.m, ocs) : place.m, att, attLayer, styleOf(att, attLayer, { ...place, byBlock: style }, w), attributeOf(att, block?.name ?? (rawOf(e, 2) ?? "").trim()));
  }
  if (clipFrom >= 0 && e.clip && clipTo) {
    const to = clipTo;
    clipEntities(w.entities, clipFrom, e.clip.map((p) => applyPt(to, p)));
  }
}

/** How much bigger an xref's file's units are than the drawing's; 1 when either is unitless, as AutoCAD inserts it. */
function unitScale(xrefUnits: number, drawingUnits: number): number {
  if (xrefUnits === 0 || drawingUnits === 0) return 1;
  return (MM_PER_INSUNITS[xrefUnits] ?? 1) / (MM_PER_INSUNITS[drawingUnits] ?? 1);
}

/** What the walk reads blocks, tables, units and xrefs by, kept while it is inside an xref and put back after. */
interface Scope {
  readonly blocks: ReadonlyMap<string, Block>;
  readonly tables: DxfTables;
  readonly insunits: number;
  readonly xrefs: ReadonlyMap<string, XrefDef>;
  readonly materials: ReadonlyMap<string, DxfMaterial>;
}

/**
 * Switches the walk into an xref's file: its blocks, its own xrefs, its units and its tables, with
 * its layers added under `prefix` ("SITE PLAN|", say), which is how AutoCAD names them. Returns the
 * scope it leaves, for leaveXref. The outer layers stay in its tables too, since a layer-0 entity in
 * the xref takes the layer of the insert that brought it in, which is named in the outer drawing.
 */
function enterXref(w: Walk, name: string, prefix: string, file: XrefSource): Scope {
  const outer: Scope = { blocks: w.blocks, tables: w.tables, insunits: w.insunits, xrefs: w.xrefs, materials: w.materials };
  w.open.push(name);
  w.blocks = file.blocks;
  w.tables = xrefTables(outer.tables, file.tables, prefix, w.hidden);
  w.insunits = file.insunits;
  w.xrefs = xrefsByName(file.xrefs);
  // an xref's material handles name its own MATERIAL objects, which are not the drawing's
  w.materials = file.materials ?? new Map();
  return outer;
}

/** Leaves an xref's file for the scope it was entered from. */
function leaveXref(w: Walk, outer: Scope): void {
  w.open.pop();
  w.blocks = outer.blocks;
  w.tables = outer.tables;
  w.insunits = outer.insunits;
  w.xrefs = outer.xrefs;
  w.materials = outer.materials;
}

/** The tables an xref's entities are read by: the scope's, with the xref's layers added under `prefix` (the hidden ones into `hidden`), and its line types and scale. */
function xrefTables(outer: DxfTables, own: DxfTables, prefix: string, hidden: Set<string>): DxfTables {
  const layers = new Map(outer.layers);
  for (const [name, layer] of own.layers) {
    const key = `${prefix}${name}`.toUpperCase();
    layers.set(key, layer);
    if (!layer.shown) hidden.add(key);
  }
  return { layers, lineTypes: new Map([...outer.lineTypes, ...own.lineTypes]), styles: new Map([...outer.styles, ...own.styles]), ltscale: own.ltscale, views: own.views };
}

/**
 * A DIMENSION as AutoCAD drew it: the anonymous block named in group 2 holds its lines, arrowheads
 * and text, placed at the clone insertion point (12/22), which is the origin for most. A dimension
 * whose block is missing is skipped.
 */
function dimension(w: Walk, place: Place, m: Affine, e: Entry, layer: string, style: DxfStyle): void {
  const block = w.blocks.get((rawOf(e, 2) ?? "").trim().toUpperCase());
  if (!block || place.depth >= MAX_DEPTH) {
    if (place.depth >= MAX_DEPTH || !dimensionFromPoints(w, m, e, layer, style)) skip(w, e.type);
    return;
  }
  const at = pointOf(e, 12) ?? { x: 0, y: 0 };
  w.copies++;
  if (w.copies > MAX_COPIES) throw new Error(`the drawing has more than ${MAX_COPIES} block copies`);
  const local: Affine = { a: 1, b: 0, c: 0, d: 1, e: at.x - block.base.x, f: at.y - block.base.y };
  // in 3D, the clone point's elevation (12's z) stands against the block's base z
  const local3 = translate3(local.e, local.f, numOf(e, 32) - block.baseZ);
  const outer3 = compose3(place.m3, ocs3Of(e) ?? IDENTITY3);
  readEntries(block.entries, w, { m: compose(m, local), m3: compose3(outer3, local3), layer, prefix: place.prefix, depth: place.depth + 1, inside: place.inside, byBlock: style });
}

/** AutoCAD's default text height for a millimetre drawing (DIMTXT), for a dimension whose style is not in the file. */
const DIM_TEXT_HEIGHT = 2.5;

/**
 * A linear DIMENSION (type 0 or 1) whose block is missing, drawn from its own points as AutoCAD lays it out: two extension
 * lines from the measured points (13 and 14) to the dimension line through point 10, the dimension line between them, and
 * the text at 11. A rotated one runs at its angle (50), an aligned one along its two points. Its arrowheads are not drawn,
 * and its text is group 1 with the measured length for its "<>", or that length when there is none (none is drawn for a
 * blank one). False for any other kind, which stays left out.
 */
function dimensionFromPoints(w: Walk, m: Affine, e: Entry, layer: string, style: DxfStyle): boolean {
  const kind = numOf(e, 70) & 7;
  const a = pointOf(e, 13);
  const b = pointOf(e, 14);
  const d = pointOf(e, 10);
  if ((kind !== 0 && kind !== 1) || !a || !b || !d) return false;
  const turn = kind === 1 ? Math.atan2(b.y - a.y, b.x - a.x) : (numOf(e, 50) * Math.PI) / 180;
  const u = { x: Math.cos(turn), y: Math.sin(turn) };
  if (!Number.isFinite(u.x) || !Number.isFinite(u.y) || (kind === 1 && same(a, b))) return false;
  // the measured points, projected on the dimension line
  const along = (p: Pt): Pt => {
    const t = (p.x - d.x) * u.x + (p.y - d.y) * u.y;
    return { x: d.x + u.x * t, y: d.y + u.y * t };
  };
  const p1 = along(a);
  const p2 = along(b);
  for (const [from, to] of [[a, p1], [b, p2], [p1, p2]] as const) {
    const shape = lineShape(m, from, to);
    if (shape) push(w, e.type, layer, shape, style);
  }
  const len = Math.sqrt((p2.x - p1.x) * (p2.x - p1.x) + (p2.y - p1.y) * (p2.y - p1.y));
  const measured = String(Math.round(len * numOf(e, DIM_LFAC, 1) * 1e4) / 1e4);
  // a set text replaces the measurement as it is; an unset one is the style's DIMPOST with "<>" for the measurement
  const given = rawOf(e, 1) ?? "";
  const post = rawOf(e, DIM_POST) ?? "";
  const text = given !== "" ? given.replace("<>", measured) : post.includes("<>") ? post.replace("<>", measured) : measured;
  if (text.trim() === "") return true;
  const at = pointOf(e, 11) ?? { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  // \X stacks the text: what comes before it sits above the dimension line, what comes after below it. The text's up is
  // the turn's left normal (the way a text reads, along u, is up); the offsets are in the text's height, as AutoCAD sets them
  const height = numOf(e, DIM_TEXT, DIM_TEXT_HEIGHT);
  const stack = text.indexOf("\\X");
  const parts: [string, number][] = stack < 0 ? [[text, 0]] : [[text.slice(0, stack), 0.25 * height], [text.slice(stack + 2), -0.95 * height]];
  const n = { x: -u.y, y: u.x };
  for (const [part, up] of parts) {
    if (part.trim() === "") continue;
    const p = { x: at.x + n.x * up, y: at.y + n.y * up };
    const label: Entry = {
      type: "TEXT",
      pairs: [
        { code: 10, value: String(p.x) },
        { code: 20, value: String(p.y) },
        { code: 40, value: String(height) },
        { code: 1, value: part },
        { code: 72, value: "1" },
        { code: 11, value: String(p.x) },
        { code: 21, value: String(p.y) },
        { code: 50, value: String((turn * 180) / Math.PI) },
      ],
    };
    addText(w, m, label, layer, style);
  }
  return true;
}

/** One line family of a hatch pattern: its angle (degrees), a point it passes through, the step to the next line and its dashes. */
export interface PatternLine {
  readonly angle: number;
  readonly base: Pt;
  readonly offset: Pt;
  readonly dashes: readonly number[];
}

/**
 * A HATCH: filled in its colour when it is solid, or in a gradient when it is one (its first colour
 * stays the fallback, see hatchGradient); otherwise its pattern's lines cut to its loops (even-odd)
 * and to their dashes. Its loops and pattern are in its OCS, at the size and angle it was drawn with.
 */
export function hatch(w: Walk, m: Affine, e: Entry, layer: string, style: DxfStyle): void {
  let read: { rings: Pt[][]; lines: PatternLine[] } | null;
  try {
    read = hatchOf(e);
  } catch {
    read = null;
  }
  const rings = read?.rings.filter((r) => r.length >= 3) ?? [];
  if (!read || rings.length === 0) {
    skip(w, e.type);
    return;
  }
  const gradient = numOf(e, 450) === 1;
  if (numOf(e, 70) === 1 || gradient) {
    const color = gradient ? gradientColorAt(e, 0) : null;
    const laid = gradient ? hatchGradient(e, rings, m, style.color) : null;
    push(w, e.type, layer, { kind: "fill", rings: rings.map((r) => r.map((p) => applyPt(m, p))) }, { ...style, color: color ?? style.color, lineType: null, ...(laid ? { gradient: laid } : {}) });
    return;
  }
  const segments = patternStrokes(rings, read.lines);
  // a pattern whose lines all miss its loops draws nothing, so it is not counted as left out
  if (segments && segments.length === 0) return;
  const shape: DxfShape | null =
    segments && segments.length > 0 ? { kind: "strokes", segments: segments.map(([a, b]): [Pt, Pt] => [applyPt(m, a), applyPt(m, b)]) } : null;
  push(w, e.type, layer, shape, { ...style, lineType: null });
}

/**
 * How each gradient name (470) is laid, colour 1 being the first 463 block's and colour 2 the second's (or
 * colour 1's tint): LINEAR runs colour 1 to colour 2 along its angle; CYLINDER is colour 1 at both edges and
 * colour 2 down the middle (three stops), INVCYLINDER the other way; SPHERICAL and HEMISPHERICAL are colour 2
 * at the middle of the loops out to colour 1, the INV names the other way. AutoCAD draws its gradients as lit
 * shapes, the highlight being colour 2 (a one-colour gradient's tint); no published page says where each
 * colour sits, so this reading is logged in docs/formats/dxf.md. CURVED and INVCURVED are not in the table:
 * they are not laid, and colour 1 stands.
 */
const GRADIENT_KINDS: Readonly<Record<string, { shape: "linear" | "band" | "radial"; inverted: boolean }>> = {
  LINEAR: { shape: "linear", inverted: false },
  CYLINDER: { shape: "band", inverted: false },
  INVCYLINDER: { shape: "band", inverted: true },
  SPHERICAL: { shape: "radial", inverted: false },
  INVSPHERICAL: { shape: "radial", inverted: true },
  HEMISPHERICAL: { shape: "radial", inverted: false },
  INVHEMISPHERICAL: { shape: "radial", inverted: true },
};

/**
 * A gradient HATCH as a Rodeo gradient, in the file's units after the hatch's transform (m): the colours of
 * its 463 blocks 0 and 1, the second being the first tinted toward white by 462 when 452 says one colour. A
 * block with no colour of its own (index 0, by block) takes the hatch's colour `own`. Laid along its angle
 * (460, radians) across the loops for LINEAR and the CYLINDER pair, or from the middle of the loops out to
 * the farthest corner for the SPHERICAL family (GRADIENT_KINDS). Null when there is no length or no Rodeo
 * gradient for its name. Not applied: the shift (461: 0 the Centered option, 1 shifted up and left), read and
 * left as the file has it.
 */
export function hatchGradient(e: Entry, rings: readonly (readonly Pt[])[], m: Affine, own: number): DrawnGradient | null {
  const named = (e.pairs.find((p) => p.code === 470)?.value ?? "").trim().toUpperCase() || "LINEAR";
  const kind = GRADIENT_KINDS[named];
  if (!kind) return null;
  const first = gradientColorAt(e, 0) ?? own;
  const second = numOf(e, 452) === 1 ? tinted(first, numOf(e, 462)) : (gradientColorAt(e, 1) ?? first);
  const pts = rings.flat();
  let origin: Pt;
  let u: Pt;
  let v: Pt;
  if (kind.shape !== "radial") {
    const a = numOf(e, 460);
    const d = { x: Math.cos(a), y: Math.sin(a) };
    let t0 = Infinity;
    let t1 = -Infinity;
    for (const p of pts) {
      const t = p.x * d.x + p.y * d.y;
      if (t < t0) t0 = t;
      if (t > t1) t1 = t;
    }
    if (!(t1 > t0)) return null;
    origin = { x: d.x * t0, y: d.y * t0 };
    u = { x: d.x * t1, y: d.y * t1 };
    v = { x: origin.x - d.y * (t1 - t0), y: origin.y + d.x * (t1 - t0) };
  } else {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    let r = 0;
    for (const p of pts) r = Math.max(r, Math.hypot(p.x - cx, p.y - cy));
    if (!(r > 0)) return null;
    origin = { x: cx, y: cy };
    u = { x: cx + r, y: cy };
    v = { x: cx, y: cy + r };
  }
  const stop = (at: number, c: number): GradientStop => ({ at, color: `#${c.toString(16).padStart(6, "0")}`, opacity: 1, midpoint: 0.5 });
  // the edge colour and the middle (highlight) colour, swapped by the INV names
  const [edge, middle] = kind.inverted ? [second, first] : [first, second];
  const stops =
    kind.shape === "linear" ? [stop(0, first), stop(1, second)] : kind.shape === "band" ? [stop(0, edge), stop(0.5, middle), stop(1, edge)] : [stop(0, middle), stop(1, edge)];
  const name = named.charAt(0) + named.slice(1).toLowerCase();
  return {
    name,
    stops,
    map: { origin: applyPt(m, origin), u: applyPt(m, u), v: applyPt(m, v), shape: kind.shape === "radial" ? 2 : 1 },
  };
}

/** A colour (0xRRGGBB) moved toward white by `tint` (0 to 1): 0 is the colour, 1 is white. */
export function tinted(c: number, tint: number): number {
  const t = Math.min(1, Math.max(0, tint));
  const mix = (shift: number): number => {
    const v = (c >> shift) & 255;
    return Math.round(v + (255 - v) * t);
  };
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

/**
 * A gradient colour's RGB, from the colour block that follows its 463 position (0 for the first colour,
 * 1 for the second): the 421 true colour, else the 63 index colour, read up to the next colour, loop or
 * name group. Null when the block has neither.
 */
export function gradientColorAt(e: Entry, position: number): number | null {
  const from = e.pairs.findIndex((p) => p.code === 463 && parseNum(p.value) === position);
  let index: number | null = null;
  for (let i = from + 1; from >= 0 && i < e.pairs.length && ![463, 470, 91].includes(e.pairs[i].code); i++) {
    const n = parseNum(e.pairs[i].value);
    if (!Number.isFinite(n)) continue;
    if (e.pairs[i].code === 421) return n & 0xffffff;
    if (e.pairs[i].code === 63 && n >= 1 && n <= 255) index = aciColor(n);
  }
  return index;
}

/**
 * A HATCH's loops and pattern lines, read in order after its loop count (91). Each loop is a
 * polyline with bulges, or a chain of edges: lines (1), circular arcs (2), elliptical arcs (3) and
 * splines (4). A clockwise arc's angles are stored mirrored (360 minus each). Throws when the
 * groups are not in the order a HATCH has them.
 */
export function hatchOf(e: Entry): { rings: Pt[][]; lines: PatternLine[] } {
  const ps = e.pairs;
  let i = ps.findIndex((p) => p.code === 91);
  if (i < 0) throw new Error("no loops");
  const num = (code: number): number => {
    const n = ps[i]?.code === code ? parseNum(ps[i].value) : NaN;
    if (!Number.isFinite(n)) throw new Error(`group ${code} expected`);
    i++;
    return n;
  };
  const opt = (code: number, fallback: number): number => (ps[i]?.code === code ? num(code) : fallback);
  const pt = (x: number, y: number): Pt => ({ x: num(x), y: num(y) });
  const rings: Pt[][] = [];
  const marks: number[] = [];
  const loops = num(91);
  for (let k = 0; k < loops; k++) {
    const flags = num(92);
    marks.push(flags);
    if ((flags & 2) !== 0) {
      const bulged = num(72) !== 0;
      opt(73, 1);
      const n = num(93);
      const verts: Vertex[] = [];
      for (let j = 0; j < n; j++) {
        const p = pt(10, 20);
        verts.push({ p, bulge: bulged ? opt(42, 0) : 0 });
      }
      rings.push(tracePoints(verts, true));
    } else {
      const n = num(93);
      const pieces: Pt[][] = [];
      for (let j = 0; j < n; j++) {
        const kind = num(72);
        if (kind === 1) {
          pieces.push([pt(10, 20), pt(11, 21)]);
        } else if (kind === 2 || kind === 3) {
          const c = pt(10, 20);
          const major = kind === 3 ? pt(11, 21) : null;
          const r = num(40);
          const s0 = num(50);
          const s1 = num(51);
          const ccw = opt(73, 1) !== 0;
          // an elliptical arc's 40 is its minor axis over its major; a circular one's its radius
          const u = major ?? { x: r, y: 0 };
          const v = major ? { x: -major.y * r, y: major.x * r } : { x: 0, y: r };
          pieces.push(edgeArc(c, u, v, ccw ? s0 : 360 - s0, ccw ? s1 : 360 - s1, ccw));
        } else if (kind === 4) {
          const degree = num(94);
          const rational = opt(73, 0) !== 0;
          opt(74, 0);
          const nk = num(95);
          const nc = num(96);
          const knots: number[] = [];
          for (let q = 0; q < nk; q++) knots.push(num(40));
          const ctrl: Pt[] = [];
          const weights: number[] = [];
          for (let q = 0; q < nc; q++) {
            ctrl.push(pt(10, 20));
            if (rational) weights.push(opt(42, 1));
          }
          // fit points, from 2010 (a loop's own 97, its source objects, comes after its last edge)
          const fit: Pt[] = [];
          let t0: Pt | null = null;
          let t1: Pt | null = null;
          if (ps[i]?.code === 97 && [11, 12, 72, 97].includes(ps[i + 1]?.code ?? -1)) {
            const nf = num(97);
            for (let q = 0; q < nf; q++) fit.push(pt(11, 21));
            if (ps[i]?.code === 12) t0 = pt(12, 22);
            if (ps[i]?.code === 13) t1 = pt(13, 23);
          }
          const pts =
            (ctrl.length >= 2 ? nurbsPoints(ctrl, knots, weights.length === ctrl.length ? weights : [], Math.max(1, degree)) : null) ??
            (fit.length >= 2 ? (fitPoints(fit, t0, t1) ?? throughPoints(fit, false)) : null);
          if (!pts) throw new Error("a spline edge without points");
          pieces.push(pts);
        } else {
          throw new Error(`edge type ${kind}`);
        }
      }
      rings.push(chain(pieces));
    }
    // the objects the loop was made from
    const sources = opt(97, 0);
    for (let j = 0; j < sources && ps[i]?.code === 330; j++) i++;
  }
  const lines: PatternLine[] = [];
  const island = opt(75, 0);
  opt(76, 1);
  if (numOf(e, 70) !== 1) {
    opt(52, 0);
    opt(41, 1);
    opt(77, 0);
    const count = opt(78, 0);
    for (let k = 0; k < count; k++) {
      const angle = num(53);
      const base = pt(43, 44);
      const offset = pt(45, 46);
      const n = opt(79, 0);
      const dashes: number[] = [];
      for (let j = 0; j < n; j++) dashes.push(num(49));
      lines.push({ angle, base, offset, dashes });
    }
  }
  return { rings: islandRings(rings, island, marks), lines };
}

/** An arc edge's points: c + u cos t + v sin t from `from` to `to` (degrees), counter-clockwise, or clockwise when `ccw` is false. */
export function edgeArc(c: Pt, u: Pt, v: Pt, from: number, to: number, ccw: boolean): Pt[] {
  let span = ccw ? to - from : from - to;
  span = ((span % 360) + 360) % 360;
  if (fullTurn(span, from, to)) span = 360;
  const steps = Math.max(2, Math.ceil(span / STEP_DEG));
  const out: Pt[] = [];
  for (let k = 0; k <= steps; k++) {
    const t = (from + ((ccw ? span : -span) * k) / steps) * DEG;
    out.push({ x: c.x + u.x * Math.cos(t) + v.x * Math.sin(t), y: c.y + u.y * Math.cos(t) + v.y * Math.sin(t) });
  }
  return out;
}

/** The most edges of a loop that is looked through for a better order than the file's: each step looks at every edge left. */
const MAX_LOOSE_EDGES = 2000;

/**
 * A loop's edges joined end to end, in the file's order when they meet in it. An associative HATCH can list them in the order
 * of the objects they came from instead: then each next edge is the one with an end nearest to where the last one stopped,
 * unless that leaves wider gaps than the file's order does.
 */
export function chain(pieces: readonly Pt[][]): Pt[] {
  const listed = joined(pieces, false);
  if (pieces.length < 3 || pieces.length > MAX_LOOSE_EDGES || listed.gap <= 1e-6 * listed.length) return listed.points;
  const nearest = joined(pieces, true);
  return nearest.gap < listed.gap ? nearest.points : listed.points;
}

/** The edges joined in the file's order, or each time the `nearest` one left, turned round when its far end is the one that meets the last; with the gaps between them added up, and their lengths from end to end. */
function joined(pieces: readonly Pt[][], nearest: boolean): { points: Pt[]; gap: number; length: number } {
  const d2 = (a: Pt, b: Pt): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const left = pieces.slice();
  const out: Pt[] = [];
  let gap = 0;
  let length = 0;
  for (let k = 0; k < pieces.length; k++) {
    const last = out[out.length - 1];
    let piece = pieces[k];
    if (nearest && last) {
      let best = 0;
      let bestD = Infinity;
      left.forEach((p, i) => {
        const d = Math.min(d2(last, p[0]), d2(last, p[p.length - 1]));
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      piece = left[best];
      left.splice(best, 1);
    } else if (nearest) left.shift();
    let run = piece;
    if (!last && pieces.length > 1) {
      // the first edge runs towards whichever end of the second it is nearer
      const next = pieces[1];
      const near = (p: Pt): number => Math.min(d2(p, next[0]), d2(p, next[next.length - 1]));
      if (near(piece[0]) < near(piece[piece.length - 1])) run = [...piece].reverse();
    } else if (last && d2(last, piece[piece.length - 1]) < d2(last, piece[0])) {
      run = [...piece].reverse();
    }
    if (last) gap += Math.sqrt(d2(last, run[0]));
    length += Math.sqrt(d2(run[0], run[run.length - 1]));
    for (const p of run) if (out.length === 0 || !same(out[out.length - 1], p)) out.push(p);
  }
  if (out.length > 1) {
    gap += Math.sqrt(d2(out[0], out[out.length - 1]));
    if (same(out[0], out[out.length - 1])) out.pop();
  }
  return { points: out, gap, length };
}

/**
 * The most work one hatch pattern may cost: its lines, its dash steps and its strokes, each counted once. A fine spacing
 * over a long loop (a line every 0.25 units across a 1,400 unit loop, dashed at 0.1) would otherwise make tens of millions
 * of strokes that no drawing can hold, so such a pattern is not drawn (the hatch is skipped, as one with no strokes is).
 * Four million is far past what drawings draw (the largest pattern among the public samples costs 43,784) and short of
 * the millions of strokes that would run a tab out of memory.
 */
export const MAX_PATTERN_WORK = 4_000_000;

/**
 * A hatch pattern's lines over loops (even-odd), cut to their dashes: each line family runs
 * through its base point at its angle, the next line one offset on, and its dashes repeat from
 * where each line starts. A dot (a 0 dash) is a short dash. Null when it would cost more than MAX_PATTERN_WORK.
 */
export function patternStrokes(rings: readonly Pt[][], lines: readonly PatternLine[]): [Pt, Pt][] | null {
  const out: [Pt, Pt][] = [];
  let work = 0;
  for (const fam of lines) {
    const u = { x: Math.cos(fam.angle * DEG), y: Math.sin(fam.angle * DEG) };
    const n = { x: -u.y, y: u.x };
    // how far apart the lines lie, across them
    const step = fam.offset.x * n.x + fam.offset.y * n.y;
    if (!(Math.abs(step) > 1e-12)) continue;
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of rings) {
      for (const q of r) {
        const k = ((q.x - fam.base.x) * n.x + (q.y - fam.base.y) * n.y) / step;
        lo = Math.min(lo, k);
        hi = Math.max(hi, k);
      }
    }
    const period = fam.dashes.reduce((sum, d) => sum + Math.abs(d), 0);
    const dot = period / 50;
    for (let k = Math.ceil(lo); k <= Math.floor(hi); k++) {
      if (++work > MAX_PATTERN_WORK) return null;
      const q = { x: fam.base.x + k * fam.offset.x, y: fam.base.y + k * fam.offset.y };
      const along = (t: number): Pt => ({ x: q.x + u.x * t, y: q.y + u.y * t });
      // where line k crosses the loops, along it from q
      const at: number[] = [];
      for (const r of rings) {
        for (let i = 0; i < r.length; i++) {
          const a = r[i];
          const b = r[(i + 1) % r.length];
          const sa = (a.x - q.x) * n.x + (a.y - q.y) * n.y;
          const sb = (b.x - q.x) * n.x + (b.y - q.y) * n.y;
          // an edge crosses when its ends lie on different sides (a point on the line counts as below it)
          if (sa > 0 === sb > 0) continue;
          const f = sa / (sa - sb);
          at.push((a.x + (b.x - a.x) * f - q.x) * u.x + (a.y + (b.y - a.y) * f - q.y) * u.y);
        }
      }
      at.sort((a, b) => a - b);
      for (let j = 0; j + 1 < at.length; j += 2) {
        const t0 = at[j];
        const t1 = at[j + 1];
        if (!(t1 > t0)) continue;
        if (!(period > 0) || !fam.dashes.some((d) => d < 0)) {
          if (++work > MAX_PATTERN_WORK) return null;
          out.push([along(t0), along(t1)]);
        } else {
          for (let s0 = Math.floor(t0 / period) * period; s0 < t1; s0 += period) {
            if (++work > MAX_PATTERN_WORK) return null;
            let d0 = s0;
            for (const d of fam.dashes) {
              if (d >= 0) {
                const a = Math.max(d0, t0);
                const b = Math.min(d0 + (d === 0 ? dot : d), t1);
                if (b > a) {
                  if (++work > MAX_PATTERN_WORK) return null;
                  out.push([along(a), along(b)]);
                }
              }
              d0 += Math.abs(d);
            }
          }
        }
      }
    }
  }
  return out;
}

/**
 * A multi-line attribute's embedded MTEXT as an entry the MTEXT reader draws (AutoCAD 2018: the groups come after a 101
 * marker at the end of the attribute). The MTEXT's own groups (10, 40, 41, 46, 71, 72, 11, 1, 73, 44) are the box's: its
 * insertion point, height, rectangle width, attachment, direction, text and spacing. The attribute's style (7), colour
 * (63, 421), handle and extended data are kept beside them, so the text takes what the attribute gives it. A definition's
 * text is its tag, as a single-line definition is drawn. Null when the entry has no 101 marker.
 */
export function embeddedMtextOf(e: Entry, attribute: DxfAttribute | undefined): Entry | null {
  const at = e.pairs.findIndex((p) => p.code === 101);
  if (at < 0) return null;
  const isXdata = (p: Pair): boolean => p.code >= 1000 && p.code <= 1071;
  const head = e.pairs.slice(0, at).filter((p) => p.code === 5 || p.code === 7 || p.code === 63 || p.code === 421);
  const after = e.pairs.slice(at + 1).filter((p) => !isXdata(p));
  const box = after.filter((p) => p.code !== 1);
  const text = attribute?.kind === "ATTDEF" ? [{ code: 1, value: attribute.tag }] : after.filter((p) => p.code === 1);
  const xdata = e.pairs.filter(isXdata);
  return { type: e.type, pairs: [...head, ...box, ...text, ...xdata] };
}

/**
 * The text of a multi-line attribute's embedded MTEXT (its group 1 after the 101 marker), or "" when it has none. A
 * multi-line definition's default value is this text, as its own group 1 is left empty.
 */
export function boxTextOf(e: Entry): string {
  const at = e.pairs.findIndex((p) => p.code === 101);
  return at < 0 ? "" : (e.pairs.slice(at + 1).find((p) => p.code === 1)?.value ?? "");
}

/**
 * The groups of an attribute entry that belong to the attribute: those before the 101 marker of a multi-line attribute's
 * embedded MTEXT. Its 10, 40, 71 to 73 and 1 after the marker are the MTEXT's, so the attribute's own tag, flags, field
 * length and prompt are read from these groups only.
 */
export function ownOf(e: Entry): Entry {
  const at = e.pairs.findIndex((p) => p.code === 101);
  return at < 0 ? e : { type: e.type, pairs: e.pairs.slice(0, at) };
}

/**
 * TEXT and ATTRIB as one text object: its anchor, justification and turn. MTEXT goes to mtextEntity. `attribute` is the
 * facts of an ATTRIB or ATTDEF the text belongs to (see attributeOf), kept on the entity. A multi-line attribute's text is
 * its embedded MTEXT, drawn as an MTEXT is (embeddedMtextOf).
 */
export function addText(w: Walk, m: Affine, e: Entry, layer: string, style: DxfStyle, attribute?: DxfAttribute): void {
  if (e.type === "MTEXT") {
    mtextEntity(w, m, e, layer, style);
    return;
  }
  const boxed = attribute ? embeddedMtextOf(e, attribute) : null;
  if (boxed) {
    mtextEntity(w, m, boxed, layer, style, attribute, attribute ? idsOf(e) : undefined);
    return;
  }
  const text = textCodes(rawOf(e, 1) ?? "");
  const h = numOf(e, 72);
  // an attribute's vertical justification is group 74, as its 73 is the field length
  const v = numOf(e, e.type === "ATTRIB" || e.type === "ATTDEF" ? 74 : 73);
  // justified text is placed by its alignment point (11/21), otherwise by the insertion point (10/20)
  const at = h !== 0 || v !== 0 ? (pointOf(e, 11) ?? pointOf(e, 10)) : pointOf(e, 10);
  const rotation = numOf(e, 50);
  const hAlign = H_ALIGN[h] ?? 1;
  const vAlign = V_ALIGN[v] ?? 2;
  // the height is the text's own (40), as AutoCAD draws it: a style's fixed height is what new text takes and changing it
  // leaves the text already there alone, so it is used only when the text has none
  const face = styleFace(w, e);
  const size = ownHeight(e, face);
  // a TEXT or attribute with no words (an empty field) draws nothing
  if (at && text.replace(/\s+$/, "") === "") return;
  push(w, e.type, layer, at ? textShape(m, at, text.replace(/\s+$/, ""), size, rotation, hAlign, vAlign, face) : null, style, attribute, attribute ? idsOf(e) : undefined);
}

/** A text's height: its own (40), else its style's fixed height. */
function ownHeight(e: Entry, face: DxfTextStyle | null): number {
  const own = numOf(e, 40);
  return own > 0 ? own : (face?.height ?? 0);
}

/** The text style a TEXT or MTEXT names (group 7, STANDARD when none), or null when the drawing has no such style. */
export function styleFace(w: Walk, e: Entry): DxfTextStyle | null {
  return w.tables.styles.get((rawOf(e, 7) ?? "STANDARD").trim().toUpperCase()) ?? null;
}


/**
 * An MTEXT's background mask: a filled box behind its text, in the mask's colour (63 or 421), or white when 90 has bit 2
 * (the background colour). The box is the text's (42 and 43 when the file gives them, else measured from its lines), turned
 * with the text, from its insertion point by its attachment; with 45 above 1 it grows by (45 - 1) times the text height on
 * every side (45 is AutoCAD's border offset: 1 fits exactly, 1.5 grows by half the height). Null when 90 sets no mask.
 */
function mtextMask(
  e: Entry,
  style: DxfStyle,
  m: Affine,
  at: Pt,
  rotation: number,
  hAlign: number,
  vAlign: number,
  lines: readonly (readonly MRun[])[],
  sizeOf: (r: MRun) => number,
  factor: number,
): { ring: Pt[]; style: DxfStyle } | null {
  // 1 a colour of its own, 2 the background's; 16 alone is a frame round the text, with no mask
  const flags = numOf(e, 90);
  if ((flags & 3) === 0) return null;
  const ownHeight = numOf(e, 40);
  const runs = lines.flat();
  const widths = helveticaWidths(runs.map((r) => r.text));
  let measured = 0;
  let k = 0;
  for (const line of lines) {
    let w = 0;
    for (const r of line) w += (widths[k++] * sizeOf(r)) / CAP_HEIGHT;
    measured = Math.max(measured, w);
  }
  const width = numOf(e, 42) > 0 ? numOf(e, 42) : measured;
  const height = numOf(e, 43) > 0 ? numOf(e, 43) : lines.length * LEADING * factor * ownHeight;
  const grow = numOf(e, 45, 1) > 1 ? (numOf(e, 45, 1) - 1) * ownHeight : 0;
  const x0 = (hAlign === 1 ? 0 : hAlign === 2 ? -width / 2 : -width) - grow;
  const x1 = x0 + width + 2 * grow;
  const y0 = (vAlign === 1 ? -height : vAlign === 3 ? -height / 2 : 0) - grow;
  const y1 = y0 + height + 2 * grow;
  const u = { x: Math.cos(rotation * DEG), y: Math.sin(rotation * DEG) };
  const above = { x: -u.y, y: u.x };
  const to = (x: number, y: number): Pt => applyPt(m, { x: at.x + u.x * x + above.x * y, y: at.y + u.y * x + above.y * y });
  // 63 is an index colour, 421 a true colour; 90 bit 2 is the background colour, white
  const aci = numOf(e, 63);
  const hasRgb = e.pairs.some((p) => p.code === 421);
  let colour: DxfStyle = { ...style, color: 0xffffff, index: undefined };
  if ((flags & 2) === 0) {
    if (hasRgb) colour = { ...style, color: numOf(e, 421) & 0xffffff, index: undefined };
    else if (aci >= 1 && aci <= 255) colour = { ...style, color: aciColor(aci), index: aci };
  }
  return { ring: [to(x0, y0), to(x1, y0), to(x1, y1), to(x0, y1)], style: colour };
}

/**
 * An MTEXT. When every run has the same height and colour it is one text object, as a TEXT is. Otherwise each run is a
 * text object of its own colour and height: the runs of a line follow each other from the line's start (left), its
 * middle or its end, as the attachment says, each run as wide as Helvetica sets it (`helveticaWidth`); the lines stack
 * at the renderer's line pitch from the attachment's top, middle or bottom row. Only the runs' positions along a line
 * are estimates; their colour and height are as the file gives them.
 */
export function mtextEntity(w: Walk, m: Affine, e: Entry, layer: string, style: DxfStyle, attribute?: DxfAttribute, ids?: IdsOf): void {
  const at = pointOf(e, 10);
  if (!at) {
    skip(w, e.type);
    return;
  }
  // the text is group 3 pieces (each up to 250 characters) followed by group 1
  const raw = e.pairs.filter((p) => p.code === 3).map((p) => p.value).join("") + (rawOf(e, 1) ?? "");
  // 11/21 give the direction of the text's x axis; without them, group 50 turns it, in degrees (the DXF reference
  // says radians, but files hold degrees: ezdxf's mtext.py and dxflib say so). Only the MTEXT's own
  // groups count: AutoCAD 2018 writes an embedded object after 101, with groups 11 and 21 of its own, and a text with
  // no direction of its own (no 11, no 50) is level
  const embeddedAt = e.pairs.findIndex((p) => p.code === 101);
  const head = embeddedAt < 0 ? e.pairs : e.pairs.slice(0, embeddedAt);
  const ownNum = (code: number): number => {
    const p = head.find((q) => q.code === code);
    return p ? parseNum(p.value) || 0 : 0;
  };
  const dx = ownNum(11);
  const dy = ownNum(21);
  const rotation = dx !== 0 || dy !== 0 ? Math.atan2(dy, dx) / DEG : ownNum(50);
  // attachment point 1 to 9: top, middle or bottom row, left, centre or right column
  const attach = Math.min(9, Math.max(1, Math.round(numOf(e, 71, 1))));
  const hAlign = 1 + ((attach - 1) % 3);
  const vAlign = attach <= 3 ? 1 : attach <= 6 ? 3 : 5;
  const face = styleFace(w, e);
  // the text takes its colour from 62 or 420 (or its layer): 63 and 421 are the background mask's colour, with 90
  const sizeOf = (r: MRun): number => (r.height > 0 ? r.height : (face?.height ?? 0));
  // the text wraps at its width (41), as AutoCAD sets it, so a paragraph too long for it comes in as lines
  // group 43 is the height AutoCAD drew the text at and 42 the widest line it drew: they tell how many lines it wrapped to
  // (a column MTEXT, group 75, is drawn as columns, so its heights do not count lines)
  const drawn = numOf(e, 75) > 0 ? { lines: 0, widest: 0 } : { lines: mtextDrawnLines(numOf(e, 40), numOf(e, 43), numOf(e, 44, 1)), widest: numOf(e, 42) };
  const paragraphs = mtextParagraphs(raw, { height: numOf(e, 40), color: style.color, index: style.index });
  const lines = wrapMtextLines(paragraphs.lines, numOf(e, 41), sizeOf, drawn, paragraphs.indents);
  const runs = lines.flat();
  const first = runs[0];
  const uniform = runs.every((r) => sizeOf(r) === sizeOf(first) && r.color === first.color && r.index === first.index);
  // the line pitch: group 44's factor and group 73's exact spacing are the stacking's, so a text that sets either is stacked line by line
  const factor = Math.min(4, Math.max(0.25, numOf(e, 44, 1) || 1));
  const exact = numOf(e, 73, 1) === 2;
  if (!first || (uniform && factor === 1 && !exact)) {
    const text = lines.map((line) => line.map((r) => r.text).join("")).join("\n").replace(/\s+$/, "");
    const shapeStyle = first ? { ...style, color: first.color, index: first.index } : style;
    const mask = mtextMask(e, style, m, at, rotation, hAlign, vAlign, lines, sizeOf, factor);
    if (mask) push(w, e.type, layer, { kind: "fill", rings: [mask.ring] }, mask.style);
    if (text === "") return;
    push(w, e.type, layer, textShape(m, at, text, first ? sizeOf(first) : numOf(e, 40), rotation, hAlign, vAlign, face), shapeStyle, attribute, ids);
    return;
  }
  // the attachment's row: the block's top lies at the anchor (top row), half a block above it (middle) or a block above it (bottom)
  const ownSize = ownHeight(e, face);
  const lineSizes = lines.map((line) => (line.length > 0 ? line.reduce((top, r) => Math.max(top, sizeOf(r)), Number.NEGATIVE_INFINITY) : ownSize));
  // line pitch: group 44's factor of AutoCAD's 3-on-5 spacing, 5/3 of the cap height (ezdxf's leading()). Group 73 is 2 for
  // exact spacing (the pitch is the MTEXT's own height's, taller runs do not open it) and 1 for at least (a taller run on a
  // line opens it, the pitch never drops below the MTEXT's own height). Sizes are cap heights, the DXF's, as the pitch is.
  const pitch = (k: number): number => LEADING * factor * (exact ? ownSize : Math.max(ownSize, lineSizes[k]));
  const block = lineSizes.reduce((sum, _s, k) => sum + pitch(k), 0);
  let up = attach <= 3 ? 0 : attach <= 6 ? block / 2 : block;
  // the text's own x axis and the axis above it, in the entity's frame
  const u = { x: Math.cos(rotation * DEG), y: Math.sin(rotation * DEG) };
  const above = { x: -u.y, y: u.x };
  // each run as wide as Helvetica sets it (the reader has no font to measure with; Rodeo's sans serif is near it), all of
  // the text's runs in one module call
  const runWidths = helveticaWidths(lines.flatMap((line) => line.map((r) => r.text)));
  const mask = mtextMask(e, style, m, at, rotation, hAlign, vAlign, lines, sizeOf, factor);
  if (mask) push(w, e.type, layer, { kind: "fill", rings: [mask.ring] }, mask.style);
  let fromRun = 0;
  lines.forEach((line, k) => {
    const widths = line.map((r, j) => (runWidths[fromRun + j] * sizeOf(r)) / CAP_HEIGHT);
    fromRun += line.length;
    const total = widths.reduce((sum, x) => sum + x, 0);
    let along = hAlign === 1 ? 0 : hAlign === 2 ? -total / 2 : -total;
    // the runs of a line share its baseline, an ascent of its largest em below the line's top
    const base = up - (TEXT_ASCENT * lineSizes[k]) / CAP_HEIGHT;
    line.forEach((r, j) => {
      if (r.text.trim() !== "") {
        const p = { x: at.x + u.x * along + above.x * base, y: at.y + u.y * along + above.y * base };
        const runStyle = { ...style, color: r.color, index: r.index };
        // the attribute's facts go on the first run only, so one attribute gives one record
        push(w, e.type, layer, textShape(m, p, r.text, sizeOf(r), rotation, 1, 2, face), runStyle, attribute, ids);
        attribute = undefined;
      }
      along += widths[j];
    });
    up -= pitch(k);
  });
}

/** Whether a pixel coordinate is within a thousandth of a pixel of 0. */
export function near0(v: number): boolean {
  return Math.abs(v) < 1e-3;
}

/**
 * An IMAGE's or WIPEOUT's clip boundary (14, 24) as pixel coordinates from the picture's bottom-left corner, y
 * up, as its pixel vectors run. The file counts from the top-left pixel's centre, y down, so (-0.5, -0.5) is
 * the picture's top-left corner (as ezdxf and GDAL read it): x + 0.5 across, height - y - 0.5 up. Two points
 * (a rectangular boundary, 71 = 1) are opposite corners of a rectangle.
 */
export function clipBoundary(e: Entry, height: number): Pt[] {
  const raw = repeatedPoints(e, 14);
  const pts = raw.length === 2 ? [raw[0], { x: raw[1].x, y: raw[0].y }, raw[1], { x: raw[0].x, y: raw[1].y }] : raw;
  return pts.map((p) => ({ x: p.x + 0.5, y: height - p.y - 0.5 }));
}

/**
 * An IMAGE: a raster picture on the rectangle of its pixels, from its insertion point (10) along the pixel
 * vectors (11 across, 12 up) to its size in pixels (13). Its clip boundary (14, in pixels) cuts it when it
 * has one. A picture is drawn as a picture when its file was given beside the drawing, found by the file
 * name its IMAGEDEF gives. Otherwise its outline (the boundary, or the rectangle) is drawn and the file name
 * is listed in missingImages, and the IMAGE counts as skipped. An image that is switched off (70 bit 1 clear) is skipped.
 */
export function imageEntity(w: Walk, m: Affine, e: Entry, layer: string, style: DxfStyle): void {
  const at = pointOf(e, 10);
  const u = pointOf(e, 11);
  const v = pointOf(e, 12);
  const size = pointOf(e, 13);
  if (!at || !u || !v || !size || (numOf(e, 70, 1) & 1) === 0) {
    push(w, e.type, layer, null, style);
    return;
  }
  const pixel = (x: number, y: number): Pt => ({ x: at.x + u.x * x + v.x * y, y: at.y + u.y * x + v.y * y });
  const corners = [pixel(0, 0), pixel(size.x, 0), pixel(size.x, size.y), pixel(0, size.y)];
  // clipping off (280 0), or a boundary that is the whole picture (what AutoCAD writes for an unclipped one), is no clip
  const boundary = numOf(e, 280, 1) === 0 ? [] : clipBoundary(e, size.y);
  const whole = boundary.length === 4 && boundary.every((p) => (near0(p.x) || near0(p.x - size.x)) && (near0(p.y) || near0(p.y - size.y)));
  // an inverted clip hides what its boundary holds, so a boundary that is the whole picture hides all of it: kept as a clip
  const inverted = numOf(e, 290, 0) === 1;
  const clipped = boundary.length >= 3 && (!whole || inverted) ? boundary.map((p) => pixel(p.x, p.y)) : null;
  const file = (rawOf(e, 1) ?? "").trim();
  const picture = file !== "" ? w.images.get(imageKey(file)) : undefined;
  if (file !== "" && picture) {
    const pts = corners.map((p) => applyPt(m, p)) as [Pt, Pt, Pt, Pt];
    const display = {
      inverted: clipped !== null && inverted,
      fade: Math.min(100, Math.max(0, numOf(e, 283, 0))),
      brightness: numOf(e, 281, 50),
      contrast: numOf(e, 282, 50),
      transparent: (numOf(e, 70, 1) & 8) !== 0,
    };
    push(w, e.type, layer, { kind: "picture", corners: pts, clip: clipped ? clipped.map((p) => applyPt(m, p)) : null, file, bytes: picture, ...display }, style);
    return;
  }
  if (file !== "") w.missing.add(file);
  skip(w, e.type);
  push(w, e.type, layer, polylineShape(m, clipped ?? corners, true), style);
}

/**
 * The points of a group 11 and 21 pair list in order: a PDFUNDERLAY's clip boundary (in its own units, with the
 * page's origin at 10) and a SECTIONOBJECT's boundary points (drawing units). A pair with no number is left out.
 */
export function pairPoints(e: Entry): Pt[] {
  const out: Pt[] = [];
  let x: number | null = null;
  for (const p of e.pairs) {
    if (p.code === 11) x = parseNum(p.value);
    else if (p.code === 21 && x !== null) {
      const y = parseNum(p.value);
      if (Number.isFinite(x) && Number.isFinite(y)) out.push({ x, y });
      x = null;
    }
  }
  return out;
}

/**
 * A PDF underlay (PDFUNDERLAY): one page of a PDF file. Its frame (insertion point 10, scales 41 and 42, turn 50,
 * normal 210 to 230, fade 282, clip boundary 11 and 21 when clipping is on, 280 bit 1) goes to `underlayFrames`,
 * for the importer to draw the page when its PDF comes with the drawing; here only its clip outline is drawn (with
 * clipping off the page's size is not in the file, so nothing is). The file name (group 1, from its PDFDEFINITION)
 * goes to `underlays`, and the underlay counts as skipped until its page is drawn, as an IMAGE without its picture does.
 */
export function underlay(w: Walk, m: Affine, e: Entry, layer: string, style: DxfStyle): void {
  const file = (rawOf(e, 1) ?? "").trim();
  if (file !== "") w.underlays.add(file);
  skip(w, e.type);
  const at = pointOf(e, 10);
  if (!at) return;
  const clip = (numOf(e, 280, 0) & 1) !== 0 ? pairPoints(e) : [];
  const sx = numOf(e, 41, 1);
  const sy = numOf(e, 42, 1);
  const turn = (numOf(e, 50, 0) * Math.PI) / 180;
  const c = Math.cos(turn);
  const sn = Math.sin(turn);
  // the page's axes in file units: x along the turned, scaled x axis and y along the turned, scaled y axis, then the block's transform
  const origin = applyPt(m, at);
  const ex = applyVec(m, { x: c * sx, y: sn * sx });
  const ey = applyVec(m, { x: -sn * sy, y: c * sy });
  const upright = Math.abs(numOf(e, 210, 0)) < 1e-9 && Math.abs(numOf(e, 220, 0)) < 1e-9 && numOf(e, 230, 1) > 0;
  let outline: DxfShape | null = null;
  if (clip.length >= 3) {
    const world = clip.map((p) => ({ x: at.x + c * p.x * sx - sn * p.y * sy, y: at.y + sn * p.x * sx + c * p.y * sy }));
    outline = polylineShape(m, world, true);
    if (outline) w.entities.push({ type: e.type, layer, shape: outline, style, ...idsOf(w.current) });
  }
  w.underlayFrames.push({
    file,
    page: (rawOf(e, 2) ?? "").trim(),
    layer,
    origin,
    ex,
    ey,
    clip: clip.length >= 3 ? clip : null,
    fade: numOf(e, 282, 0),
    upright,
    outline,
  });
}

/**
 * A SECTIONOBJECT (a live section, AutoCAD 2018 on): its boundary's points (11 and 21) drawn as a line, or a polyline
 * when it has more than two, on a class named "Section". Its plane's depth and its other data are not read.
 */
export function sectionObject(w: Walk, m: Affine, e: Entry, style: DxfStyle): void {
  const shape = polylineShape(m, pairPoints(e), false);
  push(w, e.type, "Section", shape, style);
}

/**
 * A WIPEOUT, which hides what is under it: a filled area in the paper's colour. Its clip boundary (14, in
 * pixels of the image from its insertion point 10 along the pixel vectors 11 and 12) is the outline when its
 * clipping is on (280 1), or its image's rectangle (13 the size in pixels) when it is off or has no boundary.
 * Whether it is shown is its display flags' bit 1 (70, 7 in AutoCAD's files); a WIPEOUT with that bit clear is skipped.
 */
export function wipeout(w: Walk, m: Affine, e: Entry, layer: string, style: DxfStyle): void {
  const at = pointOf(e, 10);
  const u = pointOf(e, 11);
  const v = pointOf(e, 12);
  if (!at || !u || !v || (numOf(e, 70, 7) & 1) === 0) {
    push(w, e.type, layer, null, style);
    return;
  }
  const pixel = (x: number, y: number): Pt => ({ x: at.x + u.x * x + v.x * y, y: at.y + u.y * x + v.y * y });
  const size = pointOf(e, 13) ?? { x: 1, y: 1 };
  const boundary = numOf(e, 280, 1) === 0 ? [] : clipBoundary(e, size.y);
  const outline = boundary.length >= 3 ? boundary.map((p) => pixel(p.x, p.y)) : [pixel(0, 0), pixel(size.x, 0), pixel(size.x, size.y), pixel(0, size.y)];
  const ring = outline.map((p) => applyPt(m, p));
  push(w, e.type, layer, ring.length >= 3 ? { kind: "fill", rings: [ring] } : null, { ...style, color: 0xffffff, index: undefined });
}

/** The %%nnn numbers AutoCAD's own SHX fonts (txt.shx and the rest) give the three signs: 127 degree, 128 plus-minus, 129 diameter. */
const SHX_SIGNS: Readonly<Record<number, string>> = { 127: "°", 128: "±", 129: "Ø" };

/**
 * TEXT codes: %%c, %%d and %%p are the diameter, degree and plus-minus signs; %%% is a percent sign; %%u and %%o are
 * dropped. %%nnn (exactly three digits) is character nnn: 127, 128 and 129 are the degree, plus-minus and diameter
 * signs of AutoCAD's SHX fonts (pre-R13 dimension texts write "90%%127" and "%%1292.0000"), the others the character
 * of that code (Latin-1 above 159; a control character is dropped).
 */
export function textCodes(raw: string): string {
  return unicodeEscapes(raw).replace(/%%(\d{3}|[cdpuo%])/gi, (_, code: string) => {
    if (/^\d/.test(code)) {
      const n = Number(code);
      return SHX_SIGNS[n] ?? (n >= 32 && n < 127 ? String.fromCharCode(n) : n >= 160 && n <= 255 ? String.fromCharCode(n) : "");
    }
    switch (code.toLowerCase()) {
      case "c":
        return "Ø";
      case "d":
        return "°";
      case "p":
        return "±";
      case "%":
        return "%";
      default:
        return "";
    }
  });
}

/**
 * The escapes of text before 2007: \U+XXXX is a character by its code point, and \M+nXXXX a double-byte
 * character of the code page n names (1 Shift-JIS, 2 Big5, 3 Korean Wansung, 4 Johab, 5 GB 2312). Groups: 1 the
 * code page digit, 2 the double-byte code, 3 the code point.
 */
const ESCAPE = /\\(?:M\+([1-5])([0-9A-Fa-f]{4})|U\+([0-9A-Fa-f]{4,8}))/g;
/** The same escapes at the position lastIndex is set to (MTEXT reads them among its codes). */
const ESCAPE_AT = /(?:M\+([1-5])([0-9A-Fa-f]{4})|U\+([0-9A-Fa-f]{4,8}))/y;

/** The character a multibyte escape names, or null when the code page has no decoder here or the code names none. */
export function multibyteChar(page: string, code: string): string | null {
  if (page === "4") return johabChar(parseInt(code.slice(0, 2), 16), parseInt(code.slice(2), 16));
  const label = MULTIBYTE_PAGES[page];
  if (!label) return null;
  let decoder = decoders.get(label);
  if (!decoder) {
    decoder = new TextDecoder(label);
    decoders.set(label, decoder);
  }
  const out = decoder.decode(Uint8Array.of(parseInt(code.slice(0, 2), 16), parseInt(code.slice(2), 16)));
  return out !== "" && !out.includes("\uFFFD") ? out : null;
}

/** The TextDecoder label of each \M+ code page digit. */
const MULTIBYTE_PAGES: Readonly<Record<string, string>> = { "1": "shift_jis", "2": "big5", "3": "euc-kr", "5": "gbk" };
const decoders = new Map<string, TextDecoder>();

/**
 * The characters a \U+ escape's hex digits name. It is four digits (a UTF-16 unit, so a character above FFFF is two
 * escapes), and what follows them is text: "\U+220545,6" is ∅45,6, "\U+00E7ade" is çade. Two longer forms are read as one
 * character, where the four-digit reading makes nothing a drawing says: eight digits whose first four would name a control
 * character (ezdxf writes 0001F600), and a whole run that is an emoji (1F000 to 1FAFF, as Rodeo wrote them until
 * 2026-12-28: the first four digits would be ancient Greek).
 */
export function codePointEscape(hex: string): string {
  const value = parseInt(hex, 16);
  if (hex.length > 4 && isWideEscape(hex, value)) return String.fromCodePoint(value);
  return String.fromCharCode(parseInt(hex.slice(0, 4), 16)) + hex.slice(4);
}

/** Whether a run of more than four digits after \U+ is one character above FFFF (codePointEscape). */
function isWideEscape(hex: string, value: number): boolean {
  if (value >= 0x1f000 && value <= 0x1faff) return true;
  return hex.length === 8 && value > 0xffff && value <= 0x10ffff;
}

/** \U+XXXX and \M+nXXXX escapes as the characters they name; one that names none is left as typed. */
export function unicodeEscapes(raw: string): string {
  return raw.replace(ESCAPE, (whole: string, page: string | undefined, code: string | undefined, uni: string | undefined) => {
    if (uni !== undefined) return codePointEscape(uni);
    return multibyteChar(page ?? "", code ?? "") ?? whole;
  });
}

/** One run of MTEXT text: its text, its height (file units) and its colour (0xRRGGBB, with the index colour it came from). */
interface MRun {
  readonly text: string;
  readonly height: number;
  readonly color: number;
  readonly index?: number;
}

/** The format an MTEXT run is set in: its height, colour and index colour (when the colour came from one). */
interface MFormat {
  readonly height: number;
  readonly color: number;
  readonly index?: number;
}

/**
 * An MTEXT's text as lines of runs. \P and \X start a line; \C (an index colour), \c (a true colour) and \H (a height,
 * or a multiple of the current one when it ends in x) set the format of the text after them, to the end of the { }
 * group they are in or the next such code. \~ is a space, \\ \{ \} are literal, \S stacks a fraction (written a/b),
 * \U+ and \M+ are one character each (so \U+005C is a backslash), and the other codes that take a value (font,
 * width, tracking, obliquing, paragraph) are dropped with their value up to the ';'. Braces are not text.
 */
export function mtextRuns(raw: string, base: MFormat): MRun[][] {
  return mtextParagraphs(raw, base).lines;
}

/** An MTEXT paragraph's properties (\p codes), in drawing units: the first-line indent relative to the left, the left and right indents, and the tab stops. */
interface MParagraph {
  first: number;
  left: number;
  right: number;
  stops: number[];
}

/**
 * An MTEXT's text as lines of runs, each line a paragraph, with each paragraph's left and right indents. A paragraph starts at
 * its first-line indent in spaces (\pi and \pl), a tab runs on to its next stop in spaces, and a wrapped line starts at the
 * left indent (wrapMtextLines). The paragraph's properties persist into the next paragraph until a code changes them.
 */
export function mtextParagraphs(raw: string, base: MFormat): { lines: MRun[][]; indents: { left: number; right: number }[] } {
  const lines: MRun[][] = [[]];
  const groups: MFormat[] = [];
  let format: MFormat = base;
  let text = "";
  const para: MParagraph = { first: 0, left: 0, right: 0, stops: [] };
  // the indents each line closed with: its first-line start (left plus first), its left and its right indent
  const closed: { first: number; left: number; right: number }[] = [];
  const close = (): void => {
    closed[lines.length - 1] = { first: Math.max(0, para.first + para.left), left: Math.max(0, para.left), right: Math.max(0, para.right) };
  };
  const flush = (): void => {
    if (text !== "") lines[lines.length - 1].push({ text, ...format });
    text = "";
  };
  for (let i = 0; i < raw.length; i++) {
    let ch = raw[i];
    // a control character is a caret and a letter: ^I a tab, ^J a new line as \P is, ^M nothing; "^ " is a caret itself
    const caret = ch === "^" ? raw[i + 1] : undefined;
    if (caret === "J" || caret === "M") {
      i++;
      if (caret === "J") {
        flush();
        close();
        lines.push([]);
      }
      continue;
    }
    if (caret === "I" || caret === " ") {
      i++;
      if (caret === "I") ch = "\t";
    }
    if (ch === "{") {
      groups.push(format);
      continue;
    }
    if (ch === "}") {
      flush();
      format = groups.pop() ?? format;
      continue;
    }
    if (ch === "\t") {
      // to the next tab stop from where the line is now (its indent and the text before the tab)
      const h = format.height;
      const x = Math.max(0, para.first + para.left) + mtextWidth([...lines[lines.length - 1], { text, height: h }]);
      const stop = [...para.stops].sort((a, b) => a - b).find((t) => t > x + 1e-9) ?? (Math.floor(x / (4 * h) + 1e-9) + 1) * 4 * h;
      const space = helveticaWidths([" "])[0] * (h / CAP_HEIGHT);
      text += h > 0 && space > 0 ? " ".repeat(Math.max(1, Math.round((stop - x) / space))) : " ";
      continue;
    }
    if (ch !== "\\") {
      text += ch;
      continue;
    }
    if (i + 1 >= raw.length) break;
    const code = raw[++i];
    ESCAPE_AT.lastIndex = i;
    const esc = ESCAPE_AT.exec(raw);
    if (esc) {
      // an escape is taken whole; one with no decoder here stays as typed
      const chars = esc[3] !== undefined ? codePointEscape(esc[3]) : multibyteChar(esc[1], esc[2] ?? "");
      text += chars ?? `\\${esc[0]}`;
      i += esc[0].length - 1;
    } else if (code === "P" || code === "X") {
      flush();
      close();
      lines.push([]);
    } else if (code === "p") {
      const end = raw.indexOf(";", i);
      paragraphCode(raw.slice(i + 1, end < 0 ? undefined : end), base.height, para);
      i = end < 0 ? raw.length : end;
    } else if (code === "~") {
      text += " ";
    } else if (code === "\\" || code === "{" || code === "}") {
      text += code;
    } else if (code === "S") {
      const end = raw.indexOf(";", i);
      text += raw.slice(i + 1, end < 0 ? undefined : end).replace(/\^ ?|#/, "/");
      i = end < 0 ? raw.length : end;
    } else if (code === "H" || code === "C" || code === "c") {
      const end = raw.indexOf(";", i);
      flush();
      format = formatWith(format, code, raw.slice(i + 1, end < 0 ? undefined : end));
      i = end < 0 ? raw.length : end;
    } else if (code === "M" && raw[i + 1] === "+") {
      // a multibyte escape without a digit it knows is kept as typed
      text += "\\M";
    } else if ("fFATWQp".includes(code)) {
      const end = raw.indexOf(";", i);
      i = end < 0 ? raw.length : end;
    }
    // any other code switches a decoration (underline, overline, strike-through), which is dropped
  }
  flush();
  close();
  // each paragraph starts at its first-line indent, in spaces of its size (the same rounding as before)
  const indents = lines.map((_line, k) => ({ left: closed[k]?.left ?? 0, right: closed[k]?.right ?? 0 }));
  lines.forEach((line, k) => {
    const width = closed[k]?.first ?? 0;
    if (width > 0 && line.length > 0) {
      const count = Math.round(width / (helveticaWidths([" "])[0] * (line[0].height / CAP_HEIGHT)));
      if (count > 0) line.unshift({ ...line[0], text: " ".repeat(count) });
    }
  });
  return { lines, indents };
}

/**
 * A \p paragraph code's arguments (ezdxf's notes): i (the first line, relative to l), l (the left indent), r (the right indent),
 * q (the alignment, not drawn) and t (tab stops: a comma list of numbers, each with an r or c prefix, drawn as plain stops).
 * Each value is a factor of the MTEXT's own height (group 40), whatever the current \H. The arguments need no commas between
 * them (\pxi-3,l4t4); x may stand anywhere and is skipped; * resets an argument, and t* clears the stops.
 */
function paragraphCode(body: string, height: number, para: MParagraph): void {
  const s = body.replace(/x/g, "");
  const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)/;
  let p = 0;
  const number = (): number | null => {
    const m = NUMBER.exec(s.slice(p));
    if (!m) return null;
    p += m[0].length;
    return Number(m[0]);
  };
  while (p < s.length) {
    const key = s[p++];
    if (key === "i" || key === "l" || key === "r") {
      const set = (v: number): void => {
        if (key === "i") para.first = v * height;
        else if (key === "l") para.left = v * height;
        else para.right = v * height;
      };
      if (s[p] === "*") {
        p++;
        set(0);
      } else {
        const v = number();
        if (v !== null) set(v);
      }
    } else if (key === "q") {
      if (s[p] !== undefined && "lrcjd*".includes(s[p])) p++;
    } else if (key === "t") {
      if (s[p] === "*") {
        p++;
        para.stops = [];
        continue;
      }
      const list: number[] = [];
      for (;;) {
        if (s[p] === "r" || s[p] === "c") p++;
        const v = number();
        if (v === null) break;
        list.push(v * height);
        if (s[p] === "," && /^[rc]?[+-]?\.?\d/.test(s.slice(p + 1))) p++;
        else break;
      }
      if (list.length > 0) para.stops = list;
    }
  }
}

/** The width of some runs as Helvetica sets them, each character at its run's size (an ideograph one em), for the paragraph codes. */
function mtextWidth(parts: readonly { readonly text: string; readonly height: number }[]): number {
  let total = 0;
  for (const part of parts) {
    const chars = [...part.text];
    const helv = helveticaWidths(chars);
    chars.forEach((ch, i) => (total += (isIdeograph(ch) ? 1 : helv[i]) * (part.height / CAP_HEIGHT)));
  }
  return total;
}

/**
 * Whether a character is an ideograph (or kana, hangul or a full-width form): set one em wide, and a line may break on either side of it.
 */
export function isIdeograph(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef) || (c >= 0x20000 && c <= 0x2fa1f);
}

/**
 * The number of lines AutoCAD drew an MTEXT in, from group 43 (the drawn height): one line is its text height (group 40), and
 * each line after it adds a pitch of 5/3 of the cap height times the line spacing factor (group 44). 0 when the file does not
 * give a height. Checked on DXF files from AutoCAD and other programs: one line is 43 of about 1.0 times 40, two lines about 2.67.
 */
export function mtextDrawnLines(height: number, drawnHeight: number, factor: number): number {
  const f = Math.min(4, Math.max(0.25, factor || 1));
  if (!(height > 0) || !(drawnHeight > 0)) return 0;
  return Math.max(1, Math.round(1 + (drawnHeight / height - 1) / (LEADING * f)));
}

/**
 * An MTEXT's lines broken where they pass its width (group 41, the reference rectangle's width, which AutoCAD wraps the text at;
 * the file keeps the text whole). A line breaks after the last space or beside an ideograph that still fits, or inside a word
 * that is wider than the width. Each character is as wide as Helvetica sets it at its run's size; an ideograph is one em.
 * Paragraphs that fit, and a width of 0, come back as they were.
 *
 * When AutoCAD's drawn lines are known (`drawn`, from groups 43 and 42), the paragraphs stand as they are when they already
 * make that many lines or fewer; otherwise the letters are scaled (from 0.6 to 1.5 times Helvetica, nearest to 1 first) to the
 * factor that wraps them to that many lines with the widest line nearest group 42. Without them, a line passing the width by
 * less than 5 per cent is left whole.
 */
export function wrapMtextLines(
  lines: MRun[][],
  width: number,
  sizeOf: (r: MRun) => number,
  drawn: { lines: number; widest: number } = { lines: 0, widest: 0 },
  indents: readonly { left: number; right: number }[] = [],
): MRun[][] {
  if (!(width > 0)) return lines;
  if (drawn.lines > 0) {
    const paragraphs = lines.length;
    if (drawn.lines <= paragraphs) return lines;
    let best: { out: MRun[][]; gap: number; scale: number } | null = null;
    for (let k = 0; k <= 90; k++) {
      // 1, then 0.99 and 1.01, out to 0.6 and 1.5
      for (const scale of k === 0 ? [1] : [1 - k * 0.01, 1 + k * 0.01]) {
        if (scale < 0.6 || scale > 1.5) continue;
        const scaled = (r: MRun): number => sizeOf(r) * scale;
        const out = wrapMtextLinesAt(lines, width, scaled, 1, indents);
        if (out.length !== drawn.lines) continue;
        const gap = drawn.widest > 0 ? Math.abs(widestLine(out, scaled) - drawn.widest) : 0;
        if (!best || gap < best.gap) best = { out, gap, scale };
      }
    }
    return best ? best.out : wrapMtextLinesAt(lines, width, sizeOf, 1.05, indents);
  }
  return wrapMtextLinesAt(lines, width, sizeOf, 1.05, indents);
}

/** The width of the widest of some lines, drawn as Helvetica sets them at each run's size (how group 42 measures them). */
function widestLine(lines: MRun[][], sizeOf: (r: MRun) => number): number {
  let widest = 0;
  for (const line of lines) {
    const chars: { ch: string; run: MRun }[] = [];
    for (const run of line) for (const ch of run.text) chars.push({ ch, run });
    const helv = helveticaWidths(chars.map((c) => c.ch));
    let total = 0;
    chars.forEach((c, i) => (total += (isIdeograph(c.ch) ? 1 : helv[i]) * (sizeOf(c.run) / CAP_HEIGHT)));
    widest = Math.max(widest, total);
  }
  return widest;
}

/** wrapMtextLines with a given sizeOf: a line stays whole when it is within `slack` times the width. */
function wrapMtextLinesAt(lines: MRun[][], width: number, sizeOf: (r: MRun) => number, slack: number, indents: readonly { left: number; right: number }[]): MRun[][] {
  const out: MRun[][] = [];
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k];
    // a paragraph's first row fills the width less its right indent; a wrapped row starts at the left indent and fills less it too
    const indent = indents[k] ?? { left: 0, right: 0 };
    const firstCap = width - indent.right;
    const restCap = width - indent.right - indent.left;
    const chars: { ch: string; run: MRun }[] = [];
    for (const run of line) for (const ch of run.text) chars.push({ ch, run });
    const helv = helveticaWidths(chars.map((c) => c.ch));
    const w = chars.map((c, i) => (isIdeograph(c.ch) ? 1 : helv[i]) * (sizeOf(c.run) / CAP_HEIGHT));
    const fits = (from: number, to: number): number => {
      let total = 0;
      for (let k = from; k < to; k++) total += w[k];
      return total;
    };
    if (fits(0, chars.length) <= firstCap * slack) {
      out.push(line);
      continue;
    }
    let start = 0;
    let rowNo = 0;
    while (start < chars.length) {
      const cap = rowNo === 0 ? firstCap : restCap;
      let end = start + 1;
      while (end < chars.length && fits(start, end + 1) <= cap) end++;
      let brk = end;
      if (end < chars.length) {
        for (let j = end; j > start; j--) {
          if (chars[j - 1].ch === " " || isIdeograph(chars[j - 1].ch) || isIdeograph(chars[j].ch)) {
            brk = j;
            break;
          }
        }
      }
      // the line keeps the characters before the break, without the spaces it ends on; the next starts after the spaces
      let stop = brk;
      while (stop > start && chars[stop - 1].ch === " ") stop--;
      const row: MRun[] = [];
      const from: MRun[] = [];
      for (let k = start; k < stop; k++) {
        const run = chars[k].run;
        if (from[from.length - 1] === run) row[row.length - 1] = { ...run, text: row[row.length - 1].text + chars[k].ch };
        else {
          row.push({ ...run, text: chars[k].ch });
          from.push(run);
        }
      }
      // a wrapped row starts at the left indent, in spaces of its size (as a paragraph's first line does)
      if (rowNo > 0 && indent.left > 0 && row.length > 0) {
        const count = Math.round(indent.left / (helveticaWidths([" "])[0] * (row[0].height / CAP_HEIGHT)));
        if (count > 0) row.unshift({ ...row[0], text: " ".repeat(count) });
      }
      out.push(row);
      rowNo++;
      start = brk;
      while (start < chars.length && chars[start].ch === " ") start++;
    }
  }
  return out;
}

/** The format after an MTEXT height (\H, a multiple of the current one when it ends in x), index colour (\C) or true colour (\c) code. */
export function formatWith(format: MFormat, code: string, value: string): MFormat {
  if (code === "H") {
    const n = parseFloat(value);
    if (!Number.isFinite(n)) return format;
    return { ...format, height: value.trim().endsWith("x") ? format.height * n : n };
  }
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return format;
  if (code === "C") return n >= 1 && n <= 255 ? { ...format, color: aciColor(n), index: n } : format;
  return { ...format, color: n & 0xffffff, index: undefined };
}

/** The vertices of an LWPOLYLINE: each group 10 starts one, with its group 20 and bulge (42). */
export function lwVertices(e: Entry, widths = false): Vertex[] {
  const pts: { x: number; y: number }[] = [];
  const bulges: number[] = [];
  const starts: (number | undefined)[] = [];
  const ends: (number | undefined)[] = [];
  for (const p of e.pairs) {
    const v = parseNum(p.value);
    if (p.code === 10) {
      pts.push({ x: v, y: 0 });
      bulges.push(0);
      starts.push(undefined);
      ends.push(undefined);
    } else if (p.code === 20 && pts.length > 0) {
      pts[pts.length - 1].y = v;
    } else if (p.code === 42 && bulges.length > 0) {
      bulges[bulges.length - 1] = Number.isFinite(v) ? v : 0;
    } else if (widths && p.code === 40 && starts.length > 0) {
      starts[starts.length - 1] = Number.isFinite(v) ? v : 0;
    } else if (widths && p.code === 41 && ends.length > 0) {
      ends[ends.length - 1] = Number.isFinite(v) ? v : 0;
    }
  }
  const out: Vertex[] = [];
  pts.forEach((p, i) => {
    if (Number.isFinite(p.x) && Number.isFinite(p.y)) out.push({ p, bulge: bulges[i], start: starts[i], end: ends[i] });
  });
  return out;
}

// ---- geometry in file units ----------------------------------------------------------

/** Entities whose OCS points all lie at one elevation (z), which moves them in plan when the OCS is tilted. */
const OCS_ELEVATION = new Set(["ARC", "CIRCLE", "LWPOLYLINE", "POLYLINE", "TEXT", "ATTRIB", "ATTDEF", "INSERT", "SOLID", "TRACE", "HATCH"]);

/**
 * An entity's elevation in its OCS: 38 when it gives one (LWPOLYLINE, and old files' entity elevation),
 * else the z (30) of its first point (a circle's centre, a text's or insert's point, a hatch's elevation
 * point, a polyline's elevation); 0 for an entity whose points mix world and object systems (dimensions).
 */
export function ocsElevation(e: Entry): number {
  if (!OCS_ELEVATION.has(e.type)) return 0;
  if (hasCode(e, 38)) return numOf(e, 38);
  return hasCode(e, 30) ? numOf(e, 30) : 0;
}

/**
 * The plan view of an entity's object coordinate system, from its extrusion (210/220/230) by
 * AutoCAD's arbitrary axis rule; null for the usual +z, which is the world's own. A mirrored
 * object's -z turns x the other way. The entity's elevation moves it along the extrusion, which in
 * plan is the extrusion's x and y times the elevation (nothing for a mirrored object, whose
 * extrusion is straight down).
 */
export function ocsOf(e: Entry): Affine | null {
  if (!hasCode(e, 230)) return null;
  const nx = numOf(e, 210);
  const ny = numOf(e, 220);
  const nz = numOf(e, 230);
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 0) || (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0)) return null;
  const n = { x: nx / len, y: ny / len, z: nz / len };
  // Ax is world y (or z, when the normal is not near the z axis) crossed with the normal
  const w = Math.abs(n.x) < 1 / 64 && Math.abs(n.y) < 1 / 64 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  const ax = unit({ x: w.y * n.z - w.z * n.y, y: w.z * n.x - w.x * n.z, z: w.x * n.y - w.y * n.x });
  const ay = unit({ x: n.y * ax.z - n.z * ax.y, y: n.z * ax.x - n.x * ax.z, z: n.x * ax.y - n.y * ax.x });
  const z = ocsElevation(e);
  return { a: ax.x, b: ax.y, c: ay.x, d: ay.y, e: z * n.x, f: z * n.y };
}

export function unit(v: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

// ---- 3D: transforms and meshes -------------------------------------------------------

interface Pt3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** What a point is when its group codes are missing: NaN, which every face that uses it leaves out. */
const NO_POINT3: Pt3 = { x: NaN, y: NaN, z: NaN };

/**
 * The object coordinate system of an entity's extrusion as a 3D transform's linear part: its columns
 * are AutoCAD's x and y axes and the extrusion (the arbitrary axis rule ocsOf takes its plan view by).
 * Null for the usual +z.
 */
export function ocs3Of(e: Entry): Affine3 | null {
  if (!hasCode(e, 230)) return null;
  const nx = numOf(e, 210);
  const ny = numOf(e, 220);
  const nz = numOf(e, 230);
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 0) || (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0)) return null;
  const n = { x: nx / len, y: ny / len, z: nz / len };
  const w = Math.abs(n.x) < 1 / 64 && Math.abs(n.y) < 1 / 64 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  const ax = unit({ x: w.y * n.z - w.z * n.y, y: w.z * n.x - w.x * n.z, z: w.x * n.y - w.y * n.x });
  const ay = unit({ x: n.y * ax.z - n.z * ax.y, y: n.z * ax.x - n.x * ax.z, z: n.x * ax.y - n.y * ax.x });
  return [ax.x, ay.x, n.x, 0, ax.y, ay.y, n.y, 0, ax.z, ay.z, n.z, 0];
}

/** m applied after n: n first, then m (both 3D). */
export function compose3(m: Affine3, n: Affine3): Affine3 {
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out.push(m[4 * i] * n[j] + m[4 * i + 1] * n[4 + j] + m[4 * i + 2] * n[8 + j]);
    out.push(m[4 * i] * n[3] + m[4 * i + 1] * n[7] + m[4 * i + 2] * n[11] + m[4 * i + 3]);
  }
  return out;
}

export function translate3(x: number, y: number, z: number): Affine3 {
  return [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
}

/** A flat x, y, z list moved by the 3D transform. */
export function placeFlat(m: Affine3, f: ArrayLike<number>): number[] {
  const out = new Array<number>(f.length);
  for (let i = 0; i + 2 < f.length; i += 3) {
    const x = f[i];
    const y = f[i + 1];
    const z = f[i + 2];
    out[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
    out[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    out[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  return out;
}

/**
 * Adds a mesh to the walk: its faces, each a flat x, y, z list of corners (a face needs three) in the
 * entity's own frame, moved into the drawing by the place's 3D transform. A mesh with no face is skipped. 3DFACEs one after another on the
 * same layer in the same colour make one mesh. The solids reader adds its meshes through here too.
 */
export function pushMesh(w: Walk, place: Place, type: string, layer: string, faces: readonly (readonly number[])[], entityStyle: DxfStyle): void {
  // the surface takes its MATERIAL's opacity here and its colour as its fill (surfaceFill)
  const style = materialStyle(entityStyle);
  const kept = faces.filter((f) => f.length >= 9 && f.length % 3 === 0 && f.every(Number.isFinite));
  if (kept.length === 0) {
    skip(w, type);
    return;
  }
  const placed = kept.map((f) => placeFlat(place.m3, f));
  // a run of 3DFACEs on one layer in one colour is one mesh: a terrain of thousands of them is one surface
  const run = w.faceRun;
  // a face with another material (or none) starts a mesh of its own
  const materialKey = JSON.stringify(style.material ?? null);
  if (type === "3DFACE" && run && run.layer === layer && run.color === style.color && run.index === style.index && run.material === materialKey && w.meshes[w.meshes.length - 1] === run.mesh) {
    run.faces.push(...placed);
    return;
  }
  const mesh: DxfMesh = { type, layer, style, faces: placed, fill: surfaceFill(style) };
  w.meshes.push(mesh);
  w.faceRun = type === "3DFACE" ? { layer, color: style.color, index: style.index, material: materialKey, faces: placed, mesh } : null;
}

/**
 * The 3D point of an object-coordinate point p at elevation z, in the entity's frame: o is the entity's
 * object system (ocs3Of), null for the usual +z, where the point is only lifted to z.
 */
export function ocsPt3(o: Affine3 | null, p: Pt, z: number): Pt3 {
  if (!o) return { x: p.x, y: p.y, z };
  return { x: o[0] * p.x + o[1] * p.y + o[2] * z, y: o[4] * p.x + o[5] * p.y + o[6] * z, z: o[8] * p.x + o[9] * p.y + o[10] * z };
}

/**
 * Points along the circle c + r(cos t, sin t) from t0 over span radians, in object coordinates, every
 * STEP_DEG. A full turn gives its points once each (no repeated end point).
 */
export function arcSamples(c: Pt, r: number, t0: number, span: number): Pt[] {
  const full = span >= TWO_PI - 1e-9;
  const steps = Math.max(1, Math.ceil(span / (STEP_DEG * DEG)));
  const out: Pt[] = [];
  for (let k = 0; k <= steps; k++) {
    if (full && k === steps) break;
    const t = t0 + (span * k) / steps;
    out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) });
  }
  return out;
}

/**
 * Adds the walls and caps of an entity with a thickness (group 39): base is its outline in the entity's
 * frame (ocsPt3 of its object-coordinate points, or world points for a LINE), up is the thickness along
 * the extrusion (o's z column, +z for none). The faces go into the drawing's meshes like a 3DFACE's, in
 * the entity's layer and colour, and the flat shape in plan is drawn as before.
 */
export function thicken(w: Walk, place: Place, e: Entry, layer: string, style: DxfStyle, base: readonly Pt3[], closed: boolean, plan: readonly Pt[] | null, o: Affine3 | null): void {
  const t = numOf(e, 39);
  if (!(t !== 0) || base.length < 2 || !base.every(finite3)) return;
  const up = o ? { x: t * o[2], y: t * o[6], z: t * o[10] } : { x: 0, y: 0, z: t };
  const faces = thickenedFaces(base, closed, up, plan);
  if (faces.length > 0) pushMesh(w, place, e.type, layer, faces, style);
}

export function finite3(p: Pt3): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

export function same3(a: Pt3, b: Pt3): boolean {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9 && Math.abs(a.z - b.z) < 1e-9;
}

/** The point in group codes x, x + 10 and x + 20, with z 0 when it has none; NaN when x or y is missing. */
export function point3Of(e: Entry, code: number): Pt3 {
  const p = pointOf(e, code);
  if (!p) return NO_POINT3;
  return { x: p.x, y: p.y, z: hasCode(e, code + 20) ? numOf(e, code + 20) : 0 };
}

/** The numbers of every pair with this group code, in order (NaN where one is not a number). */
export function valuesOf(e: Entry, code: number): number[] {
  return e.pairs.filter((p) => p.code === code).map((p) => parseNum(p.value));
}

/**
 * A polyface mesh's faces. Its position vertices (flags 128 and 64) are numbered from 1 in the order
 * they come; each face record (flag 128) names its corners by those numbers in 71 to 74, where a
 * negative number is a corner whose edge is hidden and 0 is no corner. A face that names a missing
 * position is left out.
 */
export function polyfaceFaces(kids: readonly Entry[]): number[][] {
  const positions: Pt3[] = [];
  const records: number[][] = [];
  for (const v of kids) {
    const flags = numOf(v, 70);
    if ((flags & 128) === 0) continue;
    if ((flags & 64) !== 0) positions.push(point3Of(v, 10));
    else records.push([71, 72, 73, 74].map((code) => numOf(v, code)));
  }
  const faces: number[][] = [];
  for (const r of records) {
    const picked: Pt3[] = [];
    for (const i of r) {
      if (i === 0) continue;
      const p = positions[Math.abs(i) - 1];
      if (p) picked.push(p);
    }
    if (picked.length >= 3 && picked.length === r.filter((i) => i !== 0).length) faces.push(picked.flatMap((p) => [p.x, p.y, p.z]));
  }
  return faces;
}

/**
 * A polygon mesh's faces. Its vertices are M by N, the one at (m, n) being the (m × N + n)th, and each
 * square of four neighbours is a face; the mesh is closed across its ends in M (flag 1) and in N (flag
 * 32). A smoothed mesh (75) is drawn from its fitted vertices, all but the frame control points (flag
 * 16), which make a grid of its surface densities (73 by 74). Nothing when the vertices do not fit.
 */
export function polygonFaces(e: Entry, kids: readonly Entry[]): number[][] {
  const flags = numOf(e, 70);
  const verts = kids.filter((v) => (numOf(v, 70) & 16) === 0).map((v) => point3Of(v, 10));
  const grids = [
    [numOf(e, 71), numOf(e, 72)],
    [numOf(e, 73), numOf(e, 74)],
  ];
  // M and N are whole numbers: a grid of fractional counts is no grid (its corners run off the vertices and throw)
  const grid = grids.find(([m, n]) => Number.isInteger(m) && Number.isInteger(n) && m >= 2 && n >= 2 && m * n === verts.length);
  if (!grid) return [];
  const [M, N] = grid;
  const at = (m: number, n: number): Pt3 => verts[m * N + n];
  const alongM = (flags & 1) !== 0 ? M : M - 1;
  const alongN = (flags & 32) !== 0 ? N : N - 1;
  const faces: number[][] = [];
  for (let m = 0; m < alongM; m++) {
    for (let n = 0; n < alongN; n++) {
      const corners = [at(m, n), at((m + 1) % M, n), at((m + 1) % M, (n + 1) % N), at(m, (n + 1) % N)];
      faces.push(corners.flatMap((p) => [p.x, p.y, p.z]));
    }
  }
  return faces;
}

/** A MESH's cage: its vertices, and each face's corner numbers. */
interface SubdCage {
  readonly verts: readonly Pt3[];
  readonly rings: readonly (readonly number[])[];
}

/**
 * A MESH's cage: each face is its corner count and that many indices into its vertices (from 0), from the face list's
 * first 93 items. The vertices are the 10, 20 and 30 groups, not the 92 count: a DXF MESH may carry a proxy graphic's
 * byte count under 92 as well. A face with a missing or out-of-range corner is left out.
 */
function subdCage(e: Entry): SubdCage {
  const xs = valuesOf(e, 10);
  const ys = valuesOf(e, 20);
  const zs = valuesOf(e, 30);
  const count = Math.min(xs.length, ys.length, zs.length);
  const verts: Pt3[] = [];
  for (let k = 0; k < count; k++) verts.push({ x: xs[k], y: ys[k], z: zs[k] });
  const items = valuesOf(e, 90).slice(0, numOf(e, 93));
  const rings: number[][] = [];
  for (let i = 0; i < items.length; ) {
    const n = items[i];
    if (!(n >= 1)) break;
    const idx = items.slice(i + 1, i + 1 + n);
    if (idx.length === n && n >= 3 && idx.every((k) => Number.isInteger(k) && k >= 0 && k < verts.length)) rings.push(idx);
    i += n + 1;
  }
  return { verts, rings };
}

const cageFaces = ({ verts, rings }: SubdCage): number[][] => rings.map((ring) => ring.flatMap((k) => [verts[k].x, verts[k].y, verts[k].z]));

/** A MESH's faces over its cage, as it is before any smoothing. */
export function subdFaces(e: Entry): number[][] {
  return cageFaces(subdCage(e));
}

/**
 * A MESH's faces as it is shown: its cage subdivided by Catmull-Clark to its level (group 91; 0 is the cage), within the
 * drawing's face budget. The edge list (94 pairs of the 90 groups after the face list) and its creases (95 values of
 * 140) say what stays sharp: a negative value always, a positive one up to that level, 0 not at all. A crease value
 * goes with the edge of its place in the list. The later 91 and 92 groups are property overrides, not read.
 */
export function smoothedFaces(w: Walk, e: Entry): number[][] {
  const cage = subdCage(e);
  const want = numOf(e, 91);
  if (!(want >= 1)) return cageFaces(cage);
  const rings = cage.rings.filter((ring) => ring.every((k) => finite3(cage.verts[k])));
  const sides = rings.reduce((n, ring) => n + ring.length, 0);
  if (!sides) return cageFaces(cage);
  const levels = smoothLevels(sides, want, w.room);
  if (!levels) {
    skip(w, "smooth mesh kept as its cage");
    return cageFaces(cage);
  }
  w.room -= sides * 4 ** (levels - 1);
  const size = numOf(e, 93);
  const edges = valuesOf(e, 90).slice(size, size + 2 * numOf(e, 94));
  const values = valuesOf(e, 140).slice(0, numOf(e, 95));
  const corner = (k: number): boolean => Number.isInteger(k) && k >= 0 && k < cage.verts.length;
  const creases: [number, number, number][] = [];
  for (let i = 0; i < values.length && 2 * i + 1 < edges.length; i++) {
    const [a, b, value] = [edges[2 * i], edges[2 * i + 1], values[i]];
    const sharpness = value < 0 ? Infinity : value;
    if (sharpness > 0 && corner(a) && corner(b)) creases.push([a, b, sharpness]);
  }
  const fine = subdivideMesh({ points: cage.verts.map((p) => [p.x, p.y, p.z]), faces: rings, creases, corners: [], keepCorners: true, uvs: null }, levels);
  return fine.faces.map((f) => f.flatMap((k) => fine.points[k] as number[]));
}

/**
 * A SPLINE as a sampled polyline: through its control points (10/20, with weights 41 when rational)
 * and knots (40) when it has them, otherwise a smooth curve through its fit points (11/21).
 */
export function splineShape(m: Affine, e: Entry, z3: Affine3 | null = null): DxfShape | null {
  const ctrl = repeatedPoints(e, 10);
  const fit = repeatedPoints(e, 11);
  const closed = (numOf(e, 70) & 1) === 1;
  if (ctrl.length >= 2) {
    const degree = Math.max(1, Math.round(numOf(e, 71, 3)));
    const knots = e.pairs.filter((p) => p.code === 40).map((p) => parseNum(p.value));
    const weights = e.pairs.filter((p) => p.code === 41).map((p) => parseNum(p.value));
    if (z3) {
      // a helix keeps each sample's height: the control points' 30 groups, in order, placed by the entity's own transform
      const zs = valuesOf(e, 30);
      const c3: Pt3[] = ctrl.map((p, i) => ({ x: p.x, y: p.y, z: zs.length === ctrl.length ? zs[i] : 0 }));
      const s3 = nurbsSamples(c3, knots, weights.length === ctrl.length ? weights : [], degree);
      if (s3) {
        const kept = closed && s3.length > 1 && same(s3[0], s3[s3.length - 1]) ? s3.slice(0, -1) : s3;
        return withZ(polylineShape(m, kept, closed), kept.map((p) => zIn(z3, p)));
      }
    }
    const pts = nurbsPoints(ctrl, knots, weights.length === ctrl.length ? weights : [], degree);
    // a closed spline's curve ends where it began, so that repeated end point is dropped and the outline closed
    if (pts && closed) {
      const open = pts.length > 1 && same(pts[0], pts[pts.length - 1]) ? pts.slice(0, -1) : pts;
      return polylineShape(m, open, true);
    }
    if (pts) return polylineShape(m, pts, false);
  }
  if (fit.length >= 2) {
    // only fit points (how a DWG keeps a spline drawn through points): AutoCAD's cubic through them when it is one
    const cubic = !closed && Math.round(numOf(e, 71, 3)) === 3 ? fitPoints(fit, pointOf(e, 12), pointOf(e, 13)) : null;
    return polylineShape(m, cubic ?? throughPoints(fit, closed), false);
  }
  return null;
}

/**
 * A HELIX's spline part: its entries before the AcDbHelix subclass marker (100). The helix's own fields come after the
 * marker and reuse group codes 10, 11, 12, 40 and so on, so they must not be read as spline data.
 */
export function helixSpline(e: Entry): Entry {
  const at = e.pairs.findIndex((p) => p.code === 100 && p.value.trim() === "AcDbHelix");
  return at < 0 ? e : { ...e, pairs: e.pairs.slice(0, at) };
}

/** A HELIX's own fields, from its AcDbHelix part (null when the entity has none). */
export interface HelixFields {
  /** the axis's base point (10) and the start point (11), at the radius of the bottom of the helix */
  readonly base: Pt3;
  readonly start: Pt3;
  /** the axis direction (12), as the file gives it (not normalised) */
  readonly axis: Pt3;
  /** the radius at the top (40): the radius of a cone; equal to the start radius for a cylinder */
  readonly radius: number;
  /** the turns (41) and the height one turn rises (42); the helix is turns times turnHeight high */
  readonly turns: number;
  readonly turnHeight: number;
  /** handedness (290, 1 right-handed, 0 left) and the constraint (280: 0 turn height, 1 turns, 2 height) */
  readonly rightHanded: boolean;
  readonly constrain: number;
}

export function helixFields(e: Entry): HelixFields | null {
  const at = e.pairs.findIndex((p) => p.code === 100 && p.value.trim() === "AcDbHelix");
  if (at < 0) return null;
  const h: Entry = { ...e, pairs: e.pairs.slice(at + 1) };
  return {
    base: point3Of(h, 10),
    start: point3Of(h, 11),
    axis: point3Of(h, 12),
    radius: numOf(h, 40),
    turns: numOf(h, 41),
    turnHeight: numOf(h, 42),
    rightHanded: numOf(h, 290, 1) !== 0,
    constrain: numOf(h, 280, 1),
  };
}

/**
 * The cubic B-spline AutoCAD draws through fit points: knots at the running chord length, the end
 * tangents where given (unit vectors) or else no curvature at that end, sampled like any other.
 */
export function fitPoints(fit: readonly Pt[], startTangent: Pt | null, endTangent: Pt | null): Pt[] | null {
  const q = fit.filter((pt, i) => i === 0 || !same(pt, fit[i - 1]));
  const n = q.length - 1;
  if (n < 1) return null;
  const u = [0];
  for (let k = 1; k <= n; k++) u.push(u[k - 1] + Math.hypot(q[k].x - q[k - 1].x, q[k].y - q[k - 1].y));
  const end = u[n];
  const knots = [0, 0, 0, 0, ...u.slice(1, n), end, end, end, end];
  const dir = (t: Pt | null): Pt | null => {
    const len = t ? Math.hypot(t.x, t.y) : 0;
    return t && len > 0 ? { x: t.x / len, y: t.y / len } : null;
  };
  const t0 = dir(startTangent);
  const t1 = dir(endTangent);
  // one equation a row for control points 0..n+2, each touching only its neighbours: a tridiagonal system
  const size = n + 3;
  const a = new Array<number>(size).fill(0);
  const b = new Array<number>(size).fill(1);
  const c = new Array<number>(size).fill(0);
  const d: Pt[] = new Array<Pt>(size).fill({ x: 0, y: 0 });
  d[0] = q[0];
  d[size - 1] = q[n];
  // at the start: the tangent, or the second derivative zero
  const s1 = u[1];
  const s2 = n >= 2 ? u[2] : end;
  if (t0) [a[1], b[1], c[1], d[1]] = [-1, 1, 0, { x: (s1 / 3) * t0.x, y: (s1 / 3) * t0.y }];
  else [a[1], b[1], c[1]] = [1 / s1, -(1 / s1 + 1 / s2), 1 / s2];
  // through each inner fit point, where three cubic basis functions are not zero
  for (let k = 1; k < n; k++) {
    const [n0, n1, n2] = cubicBasis(knots, k + 3, u[k]);
    [a[k + 1], b[k + 1], c[k + 1], d[k + 1]] = [n0, n1, n2, q[k]];
  }
  // and the same at the end
  const e1 = end - u[n - 1];
  const e2 = n >= 2 ? end - u[n - 2] : end;
  if (t1) [a[n + 1], b[n + 1], c[n + 1], d[n + 1]] = [0, -1, 1, { x: (e1 / 3) * t1.x, y: (e1 / 3) * t1.y }];
  else [a[n + 1], b[n + 1], c[n + 1]] = [1 / e2, -(1 / e1 + 1 / e2), 1 / e1];
  for (let i = 1; i < size; i++) {
    const w = a[i] / b[i - 1];
    b[i] -= w * c[i - 1];
    d[i] = { x: d[i].x - w * d[i - 1].x, y: d[i].y - w * d[i - 1].y };
  }
  const ctrl = new Array<Pt>(size);
  ctrl[size - 1] = { x: d[size - 1].x / b[size - 1], y: d[size - 1].y / b[size - 1] };
  for (let i = size - 2; i >= 0; i--) {
    ctrl[i] = { x: (d[i].x - c[i] * ctrl[i + 1].x) / b[i], y: (d[i].y - c[i] * ctrl[i + 1].y) / b[i] };
  }
  if (ctrl.some((pt) => !Number.isFinite(pt.x) || !Number.isFinite(pt.y))) return null;
  return nurbsPoints(ctrl, knots, [], 3);
}

/** The cubic basis functions N(span-3)..N(span-1) at t, where t is the knot that starts the span (the fourth is zero there). */
export function cubicBasis(knots: readonly number[], span: number, t: number): [number, number, number] {
  const N = [1, 0, 0, 0];
  const left = [0, 0, 0, 0];
  const right = [0, 0, 0, 0];
  for (let j = 1; j <= 3; j++) {
    left[j] = t - knots[span + 1 - j];
    right[j] = knots[span + j] - t;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const temp = N[r] / (right[r + 1] + left[j - r]);
      N[r] = saved + right[r + 1] * temp;
      saved = left[j - r] * temp;
    }
    N[j] = saved;
  }
  return [N[0], N[1], N[2]];
}

/** The points of a repeated group: each x (code) starts one, completed by its y (code + 10). */
export function repeatedPoints(e: Entry, code: number): Pt[] {
  const out: Pt[] = [];
  let x = NaN;
  for (const p of e.pairs) {
    if (p.code === code) x = parseNum(p.value);
    else if (p.code === code + 10 && Number.isFinite(x)) {
      const y = parseNum(p.value);
      if (Number.isFinite(y)) out.push({ x, y });
      x = NaN;
    }
  }
  return out;
}

/** The most points a spline is sampled to (the cap every SPLINE has always had). */
const SPLINE_MAX_POINTS = 4000;
/**
 * A spline is drawn to within this fraction of its control points' box diagonal. At 1e-4 a 10 m box gives 1 mm and
 * a 1 m box 0.1 mm, which is finer than a plotted line at any sheet scale, and the 8-points-a-span sampling it
 * replaces was 0.1 mm off a cubic NURBS curve in the Vectorworks census. The tolerance is relative, so a small
 * spline and a large one are each drawn as smoothly as the other.
 */
const SPLINE_TOLERANCE = 1e-4;

/**
 * The point of a (rational) B-spline at t by de Boor's algorithm, with the control points weighted by w. The span
 * holding t is the last k with knots[k] <= t < knots[k + 1], kept inside p..n-1 (so t at the end is on the last span).
 * Null where the weights sum to zero.
 */
export function deBoor(ctrl: readonly Pt3[], knots: readonly number[], w: readonly number[], p: number, t: number): Pt3 | null {
  const n = ctrl.length;
  let k = p;
  while (k < n - 1 && knots[k + 1] <= t) k++;
  const d: { x: number; y: number; z: number; w: number }[] = [];
  for (let j = 0; j <= p; j++) {
    const c = ctrl[k - p + j];
    const wj = w[k - p + j];
    d.push({ x: c.x * wj, y: c.y * wj, z: c.z * wj, w: wj });
  }
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const i = k - p + j;
      const den = knots[i + p - r + 1] - knots[i];
      const a = den === 0 ? 0 : (t - knots[i]) / den;
      d[j] = {
        x: (1 - a) * d[j - 1].x + a * d[j].x,
        y: (1 - a) * d[j - 1].y + a * d[j].y,
        z: (1 - a) * d[j - 1].z + a * d[j].z,
        w: (1 - a) * d[j - 1].w + a * d[j].w,
      };
    }
  }
  const q = d[p];
  return q.w !== 0 ? { x: q.x / q.w, y: q.y / q.w, z: q.z / q.w } : null;
}

/**
 * Samples a (rational) B-spline by de Boor's algorithm, each knot span subdivided until the curve is within
 * SPLINE_TOLERANCE of its chords, so a flat span takes few points and a bend takes many. A span starts as two
 * pieces (one for a straight-line degree 1), since a single chord of a cubic can look flat while the curve
 * turns back in between. A piece is accepted when, at its middle and at its quarter points, the curve is no
 * further from the chord than the tolerance: the middle's distance from the chord's middle is the sagitta, and
 * the quarter points catch an S-bend whose middle happens to sit on the chord. Past SPLINE_MAX_POINTS the
 * adaptive points would be more than the cap, so the curve is sampled evenly in t at the cap instead (the
 * old sampling, which then is not within the tolerance). Null when the knots do not fit the control points and
 * degree, or are not in order.
 */
export function nurbsPoints(ctrl: readonly Pt[], knots: readonly number[], weights: readonly number[], degree: number): Pt[] | null {
  const out = nurbsSamples(
    ctrl.map((c) => ({ x: c.x, y: c.y, z: 0 })),
    knots,
    weights,
    degree,
  );
  return out ? out.map((q) => ({ x: q.x, y: q.y })) : null;
}

/**
 * nurbsPoints with each control point's height: the samples carry the curve's z, which is found at the same parameters
 * as x and y (the spacing decisions use the plan only, so a curve's plan is the same whatever its heights).
 */
export function nurbsSamples(ctrl: readonly Pt3[], knots: readonly number[], weights: readonly number[], degree: number): Pt3[] | null {
  const n = ctrl.length;
  const p = Math.min(degree, n - 1);
  if (knots.length !== n + p + 1 || knots.some((k) => !Number.isFinite(k))) return null;
  if (knots.some((k, i) => i > 0 && k < knots[i - 1])) return null;
  const lo = knots[p];
  const hi = knots[n];
  if (!(hi > lo)) return null;
  const w = weights.length === n ? weights : ctrl.map(() => 1);
  const at = (t: number): Pt3 | null => deBoor(ctrl, knots, w, p, t);

  // the tolerance: a fraction of the control points' box diagonal
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of ctrl) {
    minX = Math.min(minX, c.x);
    minY = Math.min(minY, c.y);
    maxX = Math.max(maxX, c.x);
    maxY = Math.max(maxY, c.y);
  }
  const tol = SPLINE_TOLERANCE * Math.hypot(maxX - minX, maxY - minY);

  // the parameters where the curve is sampled, in order, each span subdivided
  const params: number[] = [lo];
  let over = false;
  const MAX_DEPTH = 24;
  const refine = (ta: number, tb: number, depth: number): void => {
    if (over) return;
    const P = at(ta);
    const Q = at(tb);
    const M = at((ta + tb) / 2);
    let worst = Infinity;
    if (P && Q && M) {
      worst = Math.hypot(M.x - (P.x + Q.x) / 2, M.y - (P.y + Q.y) / 2);
      for (const f of [0.25, 0.75]) {
        const R = at(ta + (tb - ta) * f);
        worst = R ? Math.max(worst, Math.hypot(R.x - (P.x + (Q.x - P.x) * f), R.y - (P.y + (Q.y - P.y) * f))) : Infinity;
      }
    }
    if (worst <= tol || depth >= MAX_DEPTH) {
      params.push(tb);
      if (params.length > SPLINE_MAX_POINTS) over = true;
      return;
    }
    const mid = (ta + tb) / 2;
    refine(ta, mid, depth + 1);
    refine(mid, tb, depth + 1);
  };
  const breaks = [...new Set(knots.slice(p, n + 1))];
  const pieces = p >= 2 ? 2 : 1;
  for (let s = 0; s + 1 < breaks.length && !over; s++) {
    const a = breaks[s];
    const b = breaks[s + 1];
    for (let k = 0; k < pieces && !over; k++) refine(a + ((b - a) * k) / pieces, a + ((b - a) * (k + 1)) / pieces, 0);
  }
  if (!over) {
    // the curve's turning points in x and in y, found between the samples that bracket them, so the polyline
    // reaches the curve's own extent (its bounds then are the curve's, not short of them by up to the tolerance)
    const sampled = params.map((t) => at(t));
    const turns: number[] = [];
    for (let i = 1; i + 1 < params.length; i++) {
      const [a, b, c] = [sampled[i - 1], sampled[i], sampled[i + 1]];
      if (!a || !b || !c) continue;
      for (const axis of ["x", "y"] as const) {
        const up = b[axis] - a[axis];
        const down = c[axis] - b[axis];
        if (up * down >= 0) continue;
        // the extreme of this axis between t(i-1) and t(i+1): the root of its slope, found by bisection on the sign
        // of a central difference (a search on the values themselves places it only to the square root of their
        // rounding, since the curve is flat there)
        const h = 1e-6 * (hi - lo);
        const slope = (t: number): number => {
          const q1 = at(t + h);
          const q0 = at(t - h);
          return q1 && q0 ? q1[axis] - q0[axis] : 0;
        };
        let lo2 = params[i - 1];
        let hi2 = params[i + 1];
        const sLo = Math.sign(slope(lo2));
        if (sLo === 0 || Math.sign(slope(hi2)) !== -sLo) continue;
        for (let it = 0; it < 80 && hi2 - lo2 > 1e-15 * Math.max(1, Math.abs(hi2)); it++) {
          const mid = (lo2 + hi2) / 2;
          if (Math.sign(slope(mid)) === sLo) lo2 = mid;
          else hi2 = mid;
        }
        turns.push((lo2 + hi2) / 2);
      }
    }
    const all = turns.length ? [...params, ...turns].sort((p1, p2) => p1 - p2) : params;
    const out: Pt3[] = [];
    for (const t of all) {
      const pt = at(t);
      if (pt && (out.length === 0 || !same(pt, out[out.length - 1]))) out.push(pt);
    }
    return out;
  }
  // past the cap: the old even sampling in t, at the cap
  const samples = SPLINE_MAX_POINTS;
  const out: Pt3[] = [];
  for (let s = 0; s <= samples; s++) {
    const pt = at(s === samples ? hi : lo + ((hi - lo) * s) / samples);
    if (pt && (out.length === 0 || !same(pt, out[out.length - 1]))) out.push(pt);
  }
  return out;
}

/** A smooth curve through points (Catmull-Rom, 8 steps a segment), closing back to the first when asked. */
export function throughPoints(pts: readonly Pt[], closed: boolean): Pt[] {
  const n = pts.length;
  const at = (i: number): Pt => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const out: Pt[] = [pts[0]];
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    for (let s = 1; s <= 8; s++) {
      const t = s / 8;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number): number =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  return out;
}

/** m applied after n: n first, then m. */
export function compose(m: Affine, n: Affine): Affine {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  };
}

export function applyPt(m: Affine, p: Pt): Pt {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

/** The linear part of m on a vector: a direction or a radius, which the translation does not move. */
export function applyVec(m: Affine, v: Pt): Pt {
  return { x: m.a * v.x + m.c * v.y, y: m.b * v.x + m.d * v.y };
}

export function same(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
}

/**
 * A 3D point's height in world file units: the place's 3D transform applied to it. Only the z of the
 * point matters here, so the inserts' rotation and move up the drawing count as they should.
 */
export function zIn(m3: Affine3, p: Pt3): number {
  return m3[8] * p.x + m3[9] * p.y + m3[10] * p.z + m3[11];
}

/**
 * The shape with its heights, when the file gives any that are not zero (a flat drawing keeps none). The
 * heights must be one per point of a polyline; a line takes two and a point one.
 */
export function withZ(shape: DxfShape | null, heights: readonly number[]): DxfShape | null {
  if (!shape || heights.every((z) => z === 0)) return shape;
  if (shape.kind === "line" && heights.length === 2) return { ...shape, z: [heights[0], heights[1]] };
  if (shape.kind === "point" && heights.length === 1) return { ...shape, z: heights[0] };
  if (shape.kind === "polyline" && heights.length === shape.points.length) return { ...shape, z: heights };
  return shape;
}

export function lineShape(m: Affine, a: Pt, b: Pt): DxfShape | null {
  if (same(a, b)) return null;
  return { kind: "line", a: applyPt(m, a), b: applyPt(m, b) };
}

/** An open or closed outline in file units; a closed one needs three points to be a polygon. */
/**
 * A polyline as shapes. A segment whose start vertex has a width (40, or 41 at its end) is a filled outline of its own
 * (taperOutline). The other segments are kept as polylines, one for each run of them, at the pen weight. A polyline with
 * no widths is one polyline, as before. Empty when it has no segment.
 */
export function polylineParts(m: Affine, verts: readonly Vertex[], closed: boolean, unit: number, banded: boolean): { parts: DxfShape[]; width?: number } {
  const n = verts.length;
  if (n < 2) return { parts: [] };
  const tapered = (v: Vertex): boolean => (v.start ?? 0) > 0 || (v.end ?? 0) > 0;
  const drawn = verts.slice(0, closed ? n : n - 1);
  const whole = (): DxfShape[] => {
    const shape = polylineShape(m, tracePoints(verts, closed), closed);
    return shape ? [shape] : [];
  };
  if (!drawn.some(tapered)) return { parts: whole() };
  // the same width all along, start and end, is a constant width. At or below BAND_ABOVE_MM it is a pen weight, one
  // polyline drawn at that weight (in millimetres); wider, it is a band as wide as AutoCAD draws it (bandOutline)
  const w0 = drawn[0].start ?? 0;
  if (w0 > 0 && drawn.every((v) => (v.start ?? 0) === w0 && (v.end ?? 0) === w0)) {
    if (banded && w0 * unit > BAND_ABOVE_MM) {
      const band = bandOutline(m, tracePoints(verts, closed), closed, w0 / 2);
      return { parts: band ? [band] : [] };
    }
    return { parts: whole(), width: w0 * unit };
  }
  const out: DxfShape[] = [];
  let run: Pt[] = [];
  const flush = (): void => {
    const shape = run.length >= 2 ? polylineShape(m, run, false) : null;
    if (shape) out.push(shape);
    run = [];
  };
  for (let k = 0; k < (closed ? n : n - 1); k++) {
    const a = verts[k];
    const pts = [a.p];
    bulgeTo(pts, a.p, verts[(k + 1) % n].p, a.bulge);
    if (tapered(a)) {
      flush();
      const outline = taperOutline(m, pts, a.start ?? 0, a.end ?? 0);
      if (outline) out.push(outline);
    } else {
      run.push(...(run.length === 0 ? pts : pts.slice(1)));
    }
  }
  flush();
  return { parts: out };
}

/**
 * The widest constant width, in millimetres, that stays a pen weight. A polyline no wider than this is a line at
 * the thinnest standard plotting weight (0.25 mm), which reads the same as a band of that width on screen; wider
 * ones are bands in drawing units, which is what AutoCAD draws (a pen weight would be in paper millimetres, so a
 * 10 unit wide polyline would be drawn 48 times too wide at 1:48).
 */
const BAND_ABOVE_MM = 0.25;

/** The millimetres one of the drawing's units is, from its $INSUNITS (1 when none is given). */
export function unitMm(w: Walk): number {
  return MM_PER_INSUNITS[w.insunits] ?? 1;
}

/**
 * A constant-width polyline as a band: its centre line's points (`pts`, the bulges sampled) with each edge offset by
 * `half` to either side. Where two segments meet, the offsets are joined at their mitre point while it lies within
 * twice `half` of the vertex (a miter limit of 2), and bevelled (both offsets kept) beyond that. An open polyline's
 * ends are square. A closed one is two rings, the outer edge and the inner one, which the fill leaves open as a hole.
 * Null when the centre line has no length.
 */
export function bandOutline(m: Affine, pts: readonly Pt[], closed: boolean, half: number): DxfShape | null {
  const pl: Pt[] = [];
  for (const p of pts) if (pl.length === 0 || !same(pl[pl.length - 1], p)) pl.push(p);
  if (closed && pl.length > 1 && same(pl[0], pl[pl.length - 1])) pl.pop();
  const n = pl.length;
  if (n < 2 || (!closed && n < 2)) return null;
  const segs = closed ? n : n - 1;
  const normals: Pt[] = [];
  for (let k = 0; k < segs; k++) {
    const a = pl[k];
    const b = pl[(k + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(len > 0)) return null;
    normals.push({ x: -(b.y - a.y) / len, y: (b.x - a.x) / len });
  }
  /** one side's offset points: sign +1 to the left of the direction of travel, -1 to the right */
  const side = (sign: number): Pt[] => {
    const out: Pt[] = [];
    for (let k = 0; k < n; k++) {
      const p = pl[k];
      const inSeg = closed || k > 0 ? normals[(k - 1 + segs) % segs] : null;
      const outSeg = closed || k < n - 1 ? normals[k % segs] : null;
      if (!inSeg || !outSeg) {
        const nrm = inSeg ?? outSeg;
        if (nrm) out.push({ x: p.x + sign * nrm.x * half, y: p.y + sign * nrm.y * half });
        continue;
      }
      const bx = inSeg.x + outSeg.x;
      const by = inSeg.y + outSeg.y;
      const bl = Math.hypot(bx, by);
      const cos = bl > 1e-12 ? bl / 2 : 0;
      const dist = cos > 1e-9 ? half / cos : Infinity;
      if (dist <= 2 * half) {
        // the mitre point: along the bisector of the two normals, at the distance the offsets meet at
        out.push({ x: p.x + sign * (bx / bl) * dist, y: p.y + sign * (by / bl) * dist });
      } else {
        out.push({ x: p.x + sign * inSeg.x * half, y: p.y + sign * inSeg.y * half });
        out.push({ x: p.x + sign * outSeg.x * half, y: p.y + sign * outSeg.y * half });
      }
    }
    return out;
  };
  const left = side(1);
  const right = side(-1);
  if (closed) return { kind: "fill", rings: [left.map((p) => applyPt(m, p)), right.map((p) => applyPt(m, p))] };
  return { kind: "fill", rings: [[...left, ...right.reverse()].map((p) => applyPt(m, p))] };
}

/**
 * A tapered segment's outline: its centre line's points (an arc's, sampled), each edge offset to half the width there. The
 * width runs from `start` at the first point to `end` at the last, by distance along the line. Null when it has no length.
 */
export function taperOutline(m: Affine, pts: readonly Pt[], start: number, end: number): DxfShape | null {
  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = along[along.length - 1];
  if (!(total > 0)) return null;
  const left: Pt[] = [];
  const right: Pt[] = [];
  pts.forEach((p, i) => {
    // the normal is across the line where it is: from the points either side of this one
    const before = pts[Math.max(0, i - 1)];
    const after = pts[Math.min(pts.length - 1, i + 1)];
    const tx = after.x - before.x;
    const ty = after.y - before.y;
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len;
    const ny = tx / len;
    const half = (start + (end - start) * (along[i] / total)) / 2;
    left.push({ x: p.x + nx * half, y: p.y + ny * half });
    right.push({ x: p.x - nx * half, y: p.y - ny * half });
  });
  return { kind: "fill", rings: [[...left, ...right.reverse()].map((p) => applyPt(m, p))] };
}

/** Pushes a polyline's parts: a filled outline takes the entity's colour with no line type, a line its style. */
export function pushPolyline(w: Walk, e: Entry, layer: string, { parts, width }: { parts: readonly DxfShape[]; width?: number }, given: DxfStyle): void {
  // a width the same all along is the pen weight, unless the entity has a weight (370) of its own
  const style = width !== undefined && numOf(e, 370, -1) < 0 ? { ...given, weight: width } : given;
  if (parts.length === 0) {
    push(w, e.type, layer, null, style);
    return;
  }
  for (const shape of parts) push(w, e.type, layer, shape, shape.kind === "fill" ? { ...style, lineType: null } : style);
}

export function polylineShape(m: Affine, pts: readonly Pt[], closed: boolean): DxfShape | null {
  if (pts.length < 2) return null;
  return { kind: "polyline", points: pts.map((p) => applyPt(m, p)), closed: closed && pts.length >= 3 };
}

/** The curve c + u cos t + v sin t, for t from t0 over span radians, transformed by m. */
export function curveOn(m: Affine, c: Pt, u: Pt, v: Pt, t0: number, span: number): DxfShape | null {
  return curveShape(applyPt(m, c), applyVec(m, u), applyVec(m, v), t0, span);
}

/**
 * A curve seen edge-on (its plane stands upright, so u and v lie along one line): the line it covers. Null when it covers
 * no length.
 */
function edgeOn(c: Pt, u: Pt, v: Pt, t0: number, span: number): DxfShape | null {
  const along = Math.hypot(u.x, u.y) >= Math.hypot(v.x, v.y) ? u : v;
  const length = Math.hypot(along.x, along.y);
  if (!(length > 0)) return null;
  const d = { x: along.x / length, y: along.y / length };
  // how far along d the point at t is: p cos t + q sin t = reach cos(t - peak)
  const p = u.x * d.x + u.y * d.y;
  const q = v.x * d.x + v.y * d.y;
  const reach = Math.hypot(p, q);
  const peak = Math.atan2(q, p);
  const ends = [p * Math.cos(t0) + q * Math.sin(t0), p * Math.cos(t0 + span) + q * Math.sin(t0 + span)];
  const passes = (t: number): boolean => (((t - t0) % TWO_PI) + TWO_PI) % TWO_PI <= span;
  const low = passes(peak + Math.PI) ? -reach : Math.min(...ends);
  const high = passes(peak) ? reach : Math.max(...ends);
  const a = { x: c.x + d.x * low, y: c.y + d.y * low };
  const b = { x: c.x + d.x * high, y: c.y + d.y * high };
  return same(a, b) ? null : { kind: "line", a, b };
}

/**
 * The curve c + u cos t + v sin t, for t from t0 over span radians. It is an arc when it is an
 * ellipse whose axes are at right angles and turned by a quarter turn (or any angle, for a circle),
 * as the arc shape can draw; any other ellipse is a sampled polyline. Null when it has no size.
 */
export function curveShape(c: Pt, u: Pt, v: Pt, t0: number, span: number): DxfShape | null {
  const lu = Math.hypot(u.x, u.y);
  const lv = Math.hypot(v.x, v.y);
  if (!(span > 0)) return null;
  if (Math.abs(u.x * v.y - u.y * v.x) <= 1e-9 * Math.max(lu, lv) ** 2) return edgeOn(c, u, v, t0, span);
  if (!(lu > 0) || !(lv > 0)) return null;
  const full = span >= TWO_PI - 1e-6;
  if (!full) {
    const at = (t: number): Pt => ({ x: c.x + u.x * Math.cos(t) + v.x * Math.sin(t), y: c.y + u.y * Math.cos(t) + v.y * Math.sin(t) });
    const a = at(t0);
    const b = at(t0 + span);
    const mid = at(t0 + span / 2);
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    // how far the arc's middle stands off its chord
    const bulge = chord > 0 ? Math.abs((b.x - a.x) * (mid.y - a.y) - (b.y - a.y) * (mid.x - a.x)) / chord : Infinity;
    if (bulge <= FLAT_BULGE * chord) return same(a, b) ? null : { kind: "line", a, b };
  }
  const dot = u.x * v.x + u.y * v.y;
  if (Math.abs(dot) <= 1e-9 * lu * lv) {
    // the ellipse is the arc shape turned by phi: its x radius runs along u, its y radius across it
    const phi = Math.atan2(u.y, u.x);
    const quarters = phi / (Math.PI / 2);
    const quarter = Math.abs(quarters - Math.round(quarters)) < 1e-9;
    const circle = Math.abs(lu - lv) <= 1e-9 * Math.max(lu, lv);
    if (quarter || circle) {
      // t runs backwards when v turns clockwise from u; then the arc starts at -(t0 + span)
      const cross = u.x * v.y - u.y * v.x;
      const start = (cross >= 0 ? t0 : -(t0 + span)) + phi;
      const swap = quarter && Math.round(quarters) % 2 !== 0;
      const rx = swap ? lv : lu;
      const ry = swap ? lu : lv;
      const startAngle = (((start / DEG) % 360) + 360) % 360;
      const sweepAngle = full ? 360 : span / DEG;
      if (circle) return { kind: "arc", center: c, radius: rx, startAngle, sweepAngle };
      return { kind: "arc", center: c, radius: rx, radiusY: ry, startAngle, sweepAngle };
    }
  }
  const steps = Math.max(8, Math.ceil((span / DEG) / STEP_DEG));
  const count = full ? steps : steps + 1;
  const pts: Pt[] = [];
  for (let k = 0; k < count; k++) {
    const t = t0 + (span * k) / steps;
    pts.push({
      x: c.x + u.x * Math.cos(t) + v.x * Math.sin(t),
      y: c.y + u.y * Math.cos(t) + v.y * Math.sin(t),
    });
  }
  return { kind: "polyline", points: pts, closed: full };
}

/** A text object's shape in file units: its anchor, height and turn move with m. */
/** The box round everything drawn so far, as bounds in world file units. */
interface Bounds {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/**
 * The bounds of every shape drawn so far, grown by a tenth of their size on each side so a line drawn to them
 * reaches past the drawing's edges; null when nothing is drawn yet.
 */
export function extentsOf(list: readonly DxfEntity[]): Bounds | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const take = (p: Pt): void => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  for (const e of list) {
    const s = e.shape;
    switch (s.kind) {
      case "point":
      case "text":
        take(s.at);
        break;
      case "line":
        take(s.a);
        take(s.b);
        break;
      case "polyline":
        s.points.forEach(take);
        break;
      case "arc":
        take({ x: s.center.x - s.radius, y: s.center.y - (s.radiusY ?? s.radius) });
        take({ x: s.center.x + s.radius, y: s.center.y + (s.radiusY ?? s.radius) });
        break;
      case "fill":
        s.rings.forEach((r) => r.forEach(take));
        break;
      case "strokes":
        s.segments.forEach(([a, b]) => {
          take(a);
          take(b);
        });
        break;
    }
  }
  if (!(x0 <= x1)) return null;
  const pad = Math.max(x1 - x0, y1 - y0) / 10 || 1;
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

/**
 * The part of a line from `a` along `d` inside `box`: from `a` on for a ray (`ray`), both ways for a
 * construction line. Null when the line misses the box (or, for a ray, the box lies behind its start).
 */
export function clipLine(a: Pt, d: Pt, box: Bounds, ray: boolean): [Pt, Pt] | null {
  let t0 = ray ? 0 : -Infinity;
  let t1 = Infinity;
  for (const [p, v, lo, hi] of [
    [a.x, d.x, box.x0, box.x1],
    [a.y, d.y, box.y0, box.y1],
  ] as const) {
    if (v === 0) {
      if (p < lo || p > hi) return null;
      continue;
    }
    let ta = (lo - p) / v;
    let tb = (hi - p) / v;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
  }
  if (!(t0 <= t1)) return null;
  return [
    { x: a.x + d.x * t0, y: a.y + d.y * t0 },
    { x: a.x + d.x * t1, y: a.y + d.y * t1 },
  ];
}

/**
 * Draws the rays and construction lines (RAY, XLINE), which have no end, as lines to the drawing's extents:
 * a ray runs from its start in its direction, a construction line both ways, each stopped at the bounds of
 * everything else drawn (grown by a tenth of its size, see extentsOf). One that misses those bounds is
 * counted as skipped. Their true length is infinite, so the drawing has to bound them.
 */
export function drawRays(w: Walk): void {
  if (w.rays.length === 0) return;
  const box = extentsOf(w.entities);
  for (const r of w.rays) {
    const seg = box ? clipLine(r.a, r.d, box, r.type === "RAY") : null;
    if (!seg) {
      skip(w, r.type);
      continue;
    }
    w.entities.push({ type: r.type, layer: r.layer, shape: { kind: "line", a: seg[0], b: seg[1] }, style: r.style });
  }
}

/** A colour a multiline style gives: an index colour (62, 256 by layer, 0 by block) or a true colour (420, when given). */
export interface MlineColour {
  readonly aci: number;
  readonly rgb: number | null;
}

/** One element of a multiline style (group 49, then its 62 or 420 and its 6): its offset from the path, colour and line type. */
export interface MlineElement {
  readonly offset: number;
  readonly colour: MlineColour;
  /** the line type's name as the style gives it: BYLAYER, BYBLOCK or a name */
  readonly lineType: string;
}

/**
 * A multiline style (MLINESTYLE): its flags (70) as the caps, joints and fill it asks for, the fill colour and its
 * elements in order. The start and end angles (51, 52) are read but not drawn: the MLINE carries where each element
 * starts and ends, so the caps follow from that.
 */
export interface MlineStyle {
  readonly name: string;
  /** flag 1: the area between the outermost elements is filled */
  readonly fill: boolean;
  /** flag 2: a line joins the outermost elements at each joint */
  readonly miters: boolean;
  /** flags 16, 32, 64: at the start, a square line across, the inner arcs, and a round (outer arcs) cap */
  readonly startSquare: boolean;
  readonly startInner: boolean;
  readonly startRound: boolean;
  /** flags 256, 512, 1024: the same at the end */
  readonly endSquare: boolean;
  readonly endInner: boolean;
  readonly endRound: boolean;
  readonly fillColour: MlineColour;
  readonly elements: readonly MlineElement[];
}

/** A multiline style read from its MLINESTYLE entry (see MlineStyle). Elements take their order from the file. */
export function mlineStyleOf(e: Entry): MlineStyle {
  const flags = Math.round(numOf(e, 70));
  const fillColour: { aci: number; rgb: number | null } = { aci: 256, rgb: null };
  const elements: { offset: number; colour: { aci: number; rgb: number | null }; lineType: string }[] = [];
  for (const p of e.pairs) {
    // the fill colour comes before the first element (49); each element's colour and line type follow its offset
    const current = elements[elements.length - 1];
    if (p.code === 49) elements.push({ offset: parseNum(p.value), colour: { aci: 256, rgb: null }, lineType: "BYLAYER" });
    else if (p.code === 62) {
      if (current) current.colour = { aci: Math.round(parseNum(p.value)), rgb: current.colour.rgb };
      else fillColour.aci = Math.round(parseNum(p.value));
    } else if (p.code === 420) {
      if (current) current.colour = { aci: current.colour.aci, rgb: Math.round(parseNum(p.value)) & 0xffffff };
      else fillColour.rgb = Math.round(parseNum(p.value)) & 0xffffff;
    } else if (p.code === 6 && current) {
      // ByLayer, ByBlock and Continuous are the names a file gives them in any case: upper case, as the DXF writes them
      const name = p.value.trim();
      const special = name.toUpperCase();
      current.lineType = special === "BYLAYER" || special === "BYBLOCK" || special === "CONTINUOUS" ? special : name;
    }
  }
  return {
    name: (rawOf(e, 2) ?? "").trim(),
    fill: (flags & 1) !== 0,
    miters: (flags & 2) !== 0,
    startSquare: (flags & 16) !== 0,
    startInner: (flags & 32) !== 0,
    startRound: (flags & 64) !== 0,
    endSquare: (flags & 256) !== 0,
    endInner: (flags & 512) !== 0,
    endRound: (flags & 1024) !== 0,
    fillColour: { ...fillColour },
    elements: elements.map((el) => ({ offset: el.offset, colour: { ...el.colour }, lineType: el.lineType })),
  };
}

/** The part of a multiline that is its fill (mlineShapes gives this as its element). */
export const MLINE_FILL = -1;
/** The part of a multiline that is not an element nor the fill: a cap, an arc or a joint, drawn as the entity is. */
export const MLINE_OWN = -2;

/** One drawn part of a multiline: its shape, and the element index it is (or MLINE_FILL, MLINE_OWN). */
export interface MlinePart {
  readonly shape: DxfShape;
  readonly element: number;
}

/**
 * The parts of a multiline (MLINE): each vertex has its position (11), the direction of its segment (12) and its
 * miter direction (13), then for each element a 74 with its parameters in 41: the first is the distance from the
 * vertex along the miter direction (the element's offset, already scaled) and the second the distance along the
 * segment's direction to where the element starts. Each element is a polyline through its points at the vertices,
 * closed when the multiline is (flag 2). With its style (`style`, or none for a plain multiline) the outermost
 * elements also give the fill, the miter lines at the joints, and the caps: a square line across, a round
 * half-circle, and the inner arcs between the inner elements. Caps are not drawn on a closed multiline.
 */
export function mlineShapes(m: Affine, e: Entry, style: MlineStyle | undefined): MlinePart[] {
  interface MVertex {
    p: Pt;
    dir: Pt;
    miter: Pt;
    elements: number[][];
  }
  const verts: MVertex[] = [];
  let params: number[] | null = null;
  let left = 0;
  for (const p of e.pairs) {
    const v = parseNum(p.value);
    const last = verts[verts.length - 1];
    if (p.code === 11) {
      verts.push({ p: { x: v, y: 0 }, dir: { x: 0, y: 0 }, miter: { x: 0, y: 0 }, elements: [] });
      params = null;
    } else if (!last) {
      continue;
    } else if (p.code === 21) last.p.y = v;
    else if (p.code === 12) last.dir.x = v;
    else if (p.code === 22) last.dir.y = v;
    else if (p.code === 13) last.miter.x = v;
    else if (p.code === 23) last.miter.y = v;
    else if (p.code === 74) {
      params = [];
      last.elements.push(params);
      left = Math.max(0, Math.round(v));
    } else if (p.code === 75) {
      // fill parameters (42) are not drawn
      params = null;
      left = 0;
    } else if (p.code === 41 && params !== null && left > 0) {
      params.push(v);
      left--;
    }
  }
  if (verts.length < 2) return [];
  const closed = (numOf(e, 71) & 2) !== 0;
  // the most elements on any vertex (a loop: a spread of every vertex would overflow the call stack on a large multiline)
  let count = 0;
  for (const vt of verts) count = Math.max(count, vt.elements.length);
  // element j's point at vertex i
  const at = (j: number, i: number): Pt => {
    const vt = verts[i];
    const [miterOffset = 0, startOffset = 0] = vt.elements[j] ?? [];
    return { x: vt.p.x + vt.miter.x * miterOffset + vt.dir.x * startOffset, y: vt.p.y + vt.miter.y * miterOffset + vt.dir.y * startOffset };
  };
  const parts: MlinePart[] = [];
  for (let j = 0; j < count; j++) {
    const shape = polylineShape(m, verts.map((_, i) => at(j, i)), closed);
    if (shape) parts.push({ shape, element: j });
  }
  if (!style || count < 2) return parts;

  // the elements from the outermost inwards by offset (read at the first vertex, where the offset is the same all along)
  const offsetOf = (j: number): number => verts[0].elements[j]?.[0] ?? 0;
  // NaN offsets (corrupt values) go last: a comparator that gives NaN leaves the order to the engine's sort
  const compareOffsets = (x: number, y: number): number => (Number.isNaN(x) ? (Number.isNaN(y) ? 0 : 1) : Number.isNaN(y) ? -1 : x < y ? -1 : x > y ? 1 : 0);
  const order = Array.from({ length: count }, (_, j) => j).sort((a, b) => compareOffsets(offsetOf(a), offsetOf(b)));
  const lo = order[0];
  const hi = order[count - 1];
  const add = (pts: readonly Pt[]): void => {
    const shape = polylineShape(m, pts, false);
    if (shape) parts.push({ shape, element: MLINE_OWN });
  };
  const last = verts.length - 1;

  if (style.fill) {
    const loop = (j: number): Pt[] => verts.map((_, i) => at(j, i));
    const rings = closed ? [loop(lo), loop(hi)] : [[...loop(lo), ...loop(hi).reverse()]];
    parts.push({ shape: { kind: "fill", rings: rings.map((ring) => ring.map((p) => applyPt(m, p))) }, element: MLINE_FILL });
  }
  if (style.miters) {
    // a joint is where two segments meet: every vertex of a closed multiline, the ones inside an open one
    for (let i = 0; i < verts.length; i++) if (closed || (i > 0 && i < last)) add([at(lo, i), at(hi, i)]);
  }
  if (!closed) {
    // a cap at each end: the square line across the outermost elements, the round half-circle outside them, and
    // the inner arcs, nested, each joining a pair of inner elements from the outside in (of six, the second and fifth
    // and the third and fourth, as AutoCAD's help gives it; the middle one of an odd count stays open; none with fewer
    // than four elements)
    const cap = (i: number, outward: Pt, square: boolean, inner: boolean, round: boolean): void => {
      if (square) add([at(lo, i), at(hi, i)]);
      if (round) add(capArcPoints(at(lo, i), at(hi, i), outward));
      if (inner) for (let k = 1; k < count - 1 - k; k++) add(capArcPoints(at(order[k], i), at(order[count - 1 - k], i), outward));
    };
    const d0 = verts[0].dir;
    const dn = verts[last].dir;
    cap(0, { x: -d0.x, y: -d0.y }, style.startSquare, style.startInner, style.startRound);
    cap(last, dn, style.endSquare, style.endInner, style.endRound);
  }
  return parts;
}

/**
 * How one part of a multiline draws. An element takes its own colour and line type from its style entry (BYLAYER and
 * BYBLOCK as for any entity, a colour of 256 being the entity's own), the fill its fill colour and no line type, and a
 * cap, joint or arc the entity's own style. Without a style every part is the entity's.
 */
export function mlinePartStyle(w: Walk, e: Entry, place: Place, own: DxfStyle, sty: MlineStyle | undefined, part: number): DxfStyle {
  if (!sty) return own;
  if (part === MLINE_FILL) return { ...mlineColourStyle(sty.fillColour, place, own), lineType: null };
  const el = part >= 0 ? sty.elements[part] : undefined;
  if (!el) return own;
  return { ...mlineColourStyle(el.colour, place, own), lineType: mlineLineType(el.lineType, w, e, place, own) };
}

/** The colour a multiline's colour gives: a true colour, the insert's (0), an index, or the entity's own (256 and others). */
export function mlineColourStyle(colour: MlineColour, place: Place, own: DxfStyle): DxfStyle {
  if (colour.rgb !== null) return { ...own, color: colour.rgb, index: undefined };
  if (colour.aci === 0) return { ...own, color: place.byBlock.color, index: place.byBlock.index };
  if (colour.aci >= 1 && colour.aci <= 255) return { ...own, color: aciColor(colour.aci), index: colour.aci };
  return own;
}

/** The line type a multiline element names, as styleOf names an entity's: its own by layer, the insert's by block. */
export function mlineLineType(name: string, w: Walk, e: Entry, place: Place, own: DxfStyle): DxfLineType | null {
  const key = name.trim().toUpperCase();
  if (key === "" || key === "BYLAYER") return own.lineType;
  if (key === "BYBLOCK") return place.byBlock.lineType;
  if (key === "CONTINUOUS") return null;
  return lineTypeOf(w, name, numOf(e, 48, 1));
}

/** Sampled steps per half-circle in a cap or inner arc. */
const CAP_STEPS = 12;

/**
 * The half-circle from a to b on the side `outward` points to, as points from a to b: the round cap of a
 * multiline's ends, or an inner arc between two inner elements. Its diameter is a to b.
 */
export function capArcPoints(a: Pt, b: Pt, outward: Pt): Pt[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return [a];
  let nx = -dy / len;
  let ny = dx / len;
  if (nx * outward.x + ny * outward.y < 0) {
    nx = -nx;
    ny = -ny;
  }
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  const r = len / 2;
  // the diameter's ends lie at a half turn either side of the normal: from one to the other through it
  const base = Math.atan2(ny, nx) - Math.PI / 2;
  const pts: Pt[] = [];
  for (let k = 0; k <= CAP_STEPS; k++) {
    const t = base + (Math.PI * k) / CAP_STEPS;
    pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
  }
  return pts;
}

/**
 * A TOLERANCE (feature control frame): its text in a box about it. The frame's cells and symbols are the
 * drawing's own font's, so the text shows its codes as the file has them (font codes dropped). Its height
 * is 2.5 file units, the usual DIMTXT, since the file gives none on the entity; the box is estimated from
 * the text's length, so the cells are not drawn one by one.
 */
export function toleranceShapes(m: Affine, e: Entry): DxfShape[] {
  const at = pointOf(e, 10);
  if (!at) return [];
  const raw = textCodes(rawOf(e, 1) ?? "")
    .replace(/\\[A-Za-z][^;]*;/g, "")
    .replace(/[{}]/g, "")
    .replace(/\^J|\r?\n/g, " ")
    .trim();
  const height = 2.5;
  const dx = numOf(e, 11, 1);
  const dy = numOf(e, 21, 0);
  const len = Math.hypot(dx, dy) || 1;
  const u = { x: dx / len, y: dy / len };
  const v = { x: -u.y, y: u.x };
  const pad = height * 0.25;
  const width = raw.length * height * 0.6 + 2 * pad;
  const corner = (i: number, j: number): Pt => ({ x: at.x + u.x * i + v.x * j, y: at.y + u.y * i + v.y * j });
  const box = polylineShape(m, [corner(0, 0), corner(width, 0), corner(width, height * 1.6), corner(0, height * 1.6)], true);
  const text = raw === "" ? null : textShape(m, corner(pad, pad * 1.4), raw, height, Math.atan2(dy, dx) / DEG, 1, 2, null);
  return [box, text].filter((s): s is DxfShape => s !== null);
}

export function textShape(m: Affine, at: Pt, text: string, height: number, rotation: number, hAlign: number, vAlign: number, face: DxfTextStyle | null): DxfShape | null {
  if (!(height > 0) || text.trim() === "") return null;
  let dir = applyVec(m, { x: Math.cos(rotation * DEG), y: Math.sin(rotation * DEG) });
  let h = hAlign;
  let v = vAlign;
  let anchor = applyPt(m, at);
  const size = height * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  // a mirrored insert (a negative X or Y scale, or both with a mirror) turns its text's glyphs the other way: Rodeo's text cannot
  // be mirrored, so it is drawn readable in the same box, up kept up, the justification swapped across the mirror (a left
  // justified text reads from its right end, a right justified one from its left; a top one sits at the bottom, and back)
  if (m.a * m.d - m.b * m.c < 0) {
    const up = applyVec(m, { x: -Math.sin(rotation * DEG), y: Math.cos(rotation * DEG) });
    const ur = up.y > 0 || (up.y === 0 && up.x >= 0) ? up : { x: -up.x, y: -up.y };
    const readable = { x: ur.y, y: -ur.x };
    if (readable.x * dir.x + readable.y * dir.y < 0) h = h === 1 ? 3 : h === 3 ? 1 : h;
    if (ur.x * up.x + ur.y * up.y < 0) {
      v = v === 1 ? 5 : v === 5 ? 1 : v;
      // a text sitting on its baseline is above it; turned down, it would sit below, so its anchor moves up its height
      if (v === 2) anchor = { x: anchor.x - size * ur.x, y: anchor.y - size * ur.y };
    }
    dir = readable;
  }
  const turn = Math.atan2(dir.y, dir.x) / DEG;
  return {
    kind: "text",
    at: anchor,
    text,
    height: size,
    rotation: ((turn % 360) + 360) % 360,
    hAlign: h,
    vAlign: v,
    ...(face?.font ? { font: face.font } : {}),
    widthFactor: face?.widthFactor ?? 1,
    oblique: face?.oblique ?? 0,
  };
}

/** The points a polyline passes through, with its bulge arcs sampled; the closing point is left out when closed. */
export function tracePoints(verts: readonly Vertex[], closed: boolean): Pt[] {
  if (verts.length === 0) return [];
  const n = verts.length;
  const out: Pt[] = [verts[0].p];
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) bulgeTo(out, verts[i].p, verts[(i + 1) % n].p, verts[i].bulge);
  if (closed && out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out.filter((p, i) => i === 0 || !same(p, out[i - 1]));
}

/**
 * Adds the points of the arc from a to b with this bulge (the tangent of a quarter of its included
 * angle; positive turns counter-clockwise), ending with b.
 */
export function bulgeTo(out: Pt[], a: Pt, b: Pt, bulge: number): void {
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  if (bulge === 0 || chord === 0) {
    out.push(b);
    return;
  }
  const included = 4 * Math.atan(bulge);
  const radius = (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge));
  // the centre sits on the chord's perpendicular, offset from its middle by this much to the left of a to b
  const ux = (b.x - a.x) / chord;
  const uy = (b.y - a.y) / chord;
  const offset = (chord * (1 - bulge * bulge)) / (4 * bulge);
  const cx = (a.x + b.x) / 2 - uy * offset;
  const cy = (a.y + b.y) / 2 + ux * offset;
  const from = Math.atan2(a.y - cy, a.x - cx);
  const steps = Math.max(1, Math.ceil(Math.abs(included) / (STEP_DEG * DEG)));
  for (let k = 1; k < steps; k++) {
    const t = from + (included * k) / steps;
    out.push({ x: cx + radius * Math.cos(t), y: cy + radius * Math.sin(t) });
  }
  out.push(b);
}

// ---- multileaders -------------------------------------------------------------------

/** The groups of one nested section: those outside its sub-sections, and each sub-section's groups in turn. */
interface Nested {
  readonly own: Pair[];
  readonly inner: Pair[][];
}

/**
 * Splits a run of groups at the markers of its sub-sections: `open` (300, 302 or 304) starts one and
 * `close` (301, 303 or 305) ends it. A sub-section keeps its own sub-sections' groups, to be split in turn.
 */
export function nestedIn(pairs: readonly Pair[], open: number, close: number): Nested {
  const own: Pair[] = [];
  const inner: Pair[][] = [];
  let section: Pair[] | null = null;
  for (const p of pairs) {
    if (section === null) {
      if (p.code === open) section = [];
      else own.push(p);
    } else if (p.code === close) {
      inner.push(section);
      section = null;
    } else section.push(p);
  }
  if (section) inner.push(section);
  return { own, inner };
}

/**
 * A MULTILEADER's groups by level: its own, its context's own (CONTEXT_DATA{ outside its leaders)
 * and the groups of each leader (LEADER{, which holds its LEADER_LINE{s).
 */
export function leaderGroups(e: Entry): { top: Entry; context: Entry; leaders: Pair[][] } {
  const top = nestedIn(e.pairs, 300, 301);
  const context = nestedIn(top.inner[0] ?? [], 302, 303);
  return { top: { type: e.type, pairs: top.own }, context: { type: e.type, pairs: context.own }, leaders: context.inner };
}

/**
 * The MULTILEADERs of a DXF file with their blocks named the way a DWG reader names them. A content
 * block is named by its handle (group 341 of CONTEXT_DATA{, with 296 set), which is the group 5 of
 * its BLOCK_RECORD, so that record's name (group 2) goes in as the leader's group 2. The arrowhead
 * blocks, the MULTILEADER's own (342) and each leader line's (341 in LEADER_LINE{), are given by
 * name in place of their handles, as leaderArrows does for DWG.
 */
export function leadersNamed(entities: readonly Entry[], tables: readonly Entry[]): Entry[] {
  const names = new Map<string, string>();
  // each dimension style's arrowhead size: DIMASZ (41) times DIMSCALE (40), the size a LEADER's arrowhead is drawn at
  const arrows = new Map<string, number>();
  // and its text height, DIMTXT (140) times DIMSCALE, for a DIMENSION that has no block to be drawn from
  const texts = new Map<string, number>();
  // and each style's linear scale factor (DIMLFAC, 144) and DIMPOST (3), for the same text
  const lfacs = new Map<string, number>();
  const posts = new Map<string, string>();
  for (const r of tables) {
    const handle = (rawOf(r, 5) ?? "").trim().toUpperCase();
    const name = (rawOf(r, 2) ?? "").trim();
    if (r.type === "BLOCK_RECORD" && handle && name) names.set(handle, name);
    if (r.type === "DIMSTYLE" && name) {
      const scale = numOf(r, 40, 1) > 0 ? numOf(r, 40, 1) : 1;
      arrows.set(name.toUpperCase(), numOf(r, 41, DEFAULT_ARROW) * scale);
      texts.set(name.toUpperCase(), numOf(r, 140, DIM_TEXT_HEIGHT) * scale);
      lfacs.set(name.toUpperCase(), linearFactor(numOf(r, 144, 1)));
      posts.set(name.toUpperCase(), rawOf(r, 3) ?? "");
    }
  }
  const nameOf = (handle: string): string => names.get(handle.trim().toUpperCase()) ?? "";
  return entities.map((e): Entry => {
    if (e.type === "LEADER") {
      // the LEADER's dimension style (group 3, else Standard) gives the size of its arrowhead
      const style = (rawOf(e, 3) ?? "").trim().toUpperCase() || "STANDARD";
      return { ...e, pairs: [...e.pairs, { code: LEADER_ARROW, value: String(arrows.get(style) ?? DEFAULT_ARROW) }] };
    }
    if (e.type === "DIMENSION") {
      const style = (rawOf(e, 3) ?? "").trim().toUpperCase() || "STANDARD";
      const text = texts.get(style);
      const lfac = dimLfacOverride(e) ?? lfacs.get(style) ?? 1;
      const pairs: Pair[] = [...e.pairs, { code: DIM_LFAC, value: String(lfac) }, { code: DIM_POST, value: posts.get(style) ?? "" }];
      return text === undefined ? { ...e, pairs } : { ...e, pairs: [...pairs, { code: DIM_TEXT, value: String(text) }] };
    }
    if (e.type !== "MULTILEADER") return e;
    const { context } = leaderGroups(e);
    const name = nameOf(rawOf(context, 341) ?? "");
    const pairs = leaderArrows(e.pairs, nameOf);
    return { ...e, pairs: name && numOf(context, 296) === 1 ? [...pairs, { code: 2, value: name }] : pairs };
  });
}

/**
 * The arrowhead size a LEADER is drawn with: leadersNamed adds it to the leader as this group, which no DXF file uses (DXF
 * stops at 1071), with DIMASZ times DIMSCALE from its dimension style. DEFAULT_ARROW is the ISO default, 2.5, for a style
 * that is not in the file.
 */
export const LEADER_ARROW = 9001;
/** The text height leadersNamed adds to a DIMENSION the same way, from its dimension style. */
const DIM_TEXT = 9002;
/** The linear scale factor (DIMLFAC) and the DIMPOST text leadersNamed adds to a DIMENSION the same way. */
const DIM_LFAC = 9003;
const DIM_POST = 9004;

/** A DIMENSION's own DIMLFAC override: its DSTYLE XDATA holds 1070 144 with the value at 1040. Undefined when it has none. */
function dimLfacOverride(e: Entry): number | undefined {
  for (let i = 0; i + 1 < e.pairs.length; i++) {
    if (e.pairs[i].code === 1070 && e.pairs[i].value === "144" && e.pairs[i + 1].code === 1040) return linearFactor(Number(e.pairs[i + 1].value));
  }
  return undefined;
}

/** A linear scale factor as AutoCAD applies it in model space: a negative one is paper space only, so 1; zero or none is 1 too. */
function linearFactor(v: number): number {
  return Number.isFinite(v) && v > 0 ? v : 1;
}
const DEFAULT_ARROW = 2.5;

/** The section markers of a MULTILEADER's groups, by code: what opens one at each depth, and its close is the next code up. */
const LEADER_MARKERS: Readonly<Record<number, string>> = { 300: "CONTEXT_DATA{", 302: "LEADER{", 304: "LEADER_LINE{" };

/**
 * A MULTILEADER's groups with each arrowhead handle (342 of its own, 341 in a LEADER_LINE{) made the
 * block `blockOf` gives for it: a name to look up, "_NONE" for no arrowhead, or empty for AutoCAD's
 * default. The markers are told by their values, since 304 also holds the content's text.
 */
export function leaderArrows(pairs: readonly Pair[], blockOf: (handle: string) => string): Pair[] {
  let depth = 0;
  return pairs.map((p): Pair => {
    if (LEADER_MARKERS[p.code] === p.value.trim()) depth++;
    else if (LEADER_MARKERS[p.code - 1] !== undefined && p.value.trim() === "}") depth--;
    else if ((depth === 0 && p.code === 342) || (depth === 3 && p.code === 341)) return { code: p.code, value: blockOf(p.value) };
    return p;
  });
}

/**
 * A MULTILEADER as AutoCAD draws it: each leader line through its leader's last point, the dogleg
 * from that point along the leader's dogleg vector, an arrowhead at each line's first point, and
 * the content: MText, or the block named by its group 2. A line whose type is 0 is invisible, with
 * its arrowhead; a spline leader is drawn straight.
 */
export function multileader(w: Walk, place: Place, m: Affine, e: Entry, layer: string, style: DxfStyle): void {
  const { top, context, leaders } = leaderGroups(e);
  // the MULTILEADER's own leader type (170); the dogleg is on unless its switch (291) is off
  const pathType = numOf(top, 170, 1);
  const dogleg = numOf(top, 291, 1) !== 0;
  // the arrowhead's size: the context's (140), else the MULTILEADER's (42)
  const arrowSize = numOf(context, 140, numOf(top, 42));
  for (const groups of leaders) {
    const leader = nestedIn(groups, 304, 305);
    const own: Entry = { type: e.type, pairs: leader.own };
    // the leader's last point (290 says it is set), which its lines run to
    const last = numOf(own, 290, 1) !== 0 ? pointOf(own, 10) : null;
    let visible = false;
    for (const line of leader.inner) {
      const lineE: Entry = { type: e.type, pairs: line };
      if (lineSetting(lineE, 1, 170, pathType) === 0) continue;
      visible = true;
      const pts = [...repeatedPoints(lineE, 10), ...(last ? [last] : [])].filter((p, i, all) => i === 0 || !same(p, all[i - 1]));
      push(w, e.type, layer, polylineShape(m, pts, false), style);
      // its arrowhead: the line's own block when it sets one (93 has 32), else the MULTILEADER's
      const block = (numOf(lineE, 93) & 32) !== 0 ? rawOf(lineE, 341) : rawOf(top, 342);
      const [first, toward] = pts;
      if (first && toward) leaderArrow(w, place, m, e, layer, style, first, toward, lineSetting(lineE, 16, 40, arrowSize), block ?? "");
    }
    const leg = visible && dogleg && last ? doglegShape(m, last, own) : null;
    if (leg) push(w, e.type, layer, leg, style);
  }
  // the content: MText from its point (12) along its direction (13), at its height (41) and attachment (171)
  const text = rawOf(context, 304) ?? "";
  if (numOf(context, 290) !== 0 && text.trim() !== "") {
    const mtext: Entry = {
      type: "MTEXT",
      pairs: [
        { code: 1, value: text },
        ...pairsAt(10, pointOf(context, 12)),
        ...pairsAt(11, pointOf(context, 13)),
        { code: 40, value: String(numOf(context, 41)) },
        { code: 71, value: String(numOf(context, 171, 1)) },
      ],
    };
    addText(w, m, mtext, layer, style);
  }
  // the block: its record's name, at group 15, scaled by 16 and turned by 46 (radians)
  const name = rawOf(top, 2);
  if (name && numOf(context, 296) === 1) {
    const at = pointOf(context, 15) ?? { x: 0, y: 0 };
    const scale = pointOf(context, 16) ?? { x: 1, y: 1 };
    const block: Entry = {
      type: e.type,
      pairs: [
        { code: 2, value: name },
        ...pairsAt(10, at),
        { code: 41, value: String(scale.x) },
        { code: 42, value: String(scale.y) },
        { code: 50, value: String(numOf(context, 46) / DEG) },
      ],
    };
    insert(w, place, m, block, layer, [], style);
  }
}

/**
 * A leader line's setting: its own value at `code` when its override flags (93) include `flag`
 * (1 type, 16 arrowhead size, 32 arrowhead), else the MULTILEADER's `fallback`.
 */
export function lineSetting(line: Entry, flag: number, code: number, fallback: number): number {
  return (numOf(line, 93) & flag) !== 0 ? numOf(line, code, fallback) : fallback;
}

/** The x and y groups of a point at `code` (and code + 10), or none when there is no point. */
export function pairsAt(code: number, p: Pt | null): Pair[] {
  return p ? [{ code, value: String(p.x) }, { code: code + 10, value: String(p.y) }] : [];
}

/**
 * A leader line's arrowhead at its first point `tip`, pointing away from `toward`, `size` long: none
 * for the _NONE block, the block named when the drawing has it (AutoCAD draws an arrowhead block one
 * unit long with its tip at the origin and its back along -x), and otherwise, as for a leader that
 * names no block, AutoCAD's default closed filled arrow.
 */
export function leaderArrow(w: Walk, place: Place, m: Affine, e: Entry, layer: string, style: DxfStyle, tip: Pt, toward: Pt, size: number, block: string): void {
  const name = block.trim().toUpperCase();
  if (!(size > 0) || name === "_NONE") return;
  if (name !== "" && w.blocks.has(name)) {
    const turn = Math.atan2(tip.y - toward.y, tip.x - toward.x) / DEG;
    const pairs: Pair[] = [{ code: 2, value: name }, ...pairsAt(10, tip), { code: 41, value: String(size) }, { code: 42, value: String(size) }, { code: 50, value: String(turn) }];
    insert(w, place, m, { type: e.type, pairs }, layer, [], style);
    return;
  }
  const arrow = arrowheadShape(m, tip, toward, size);
  if (arrow) push(w, e.type, layer, arrow, style);
}

/**
 * AutoCAD's default arrowhead, a closed filled one: its tip at a leader line's first point, its back
 * along the first segment toward `toward`, `size` long and a third as wide. Null when it has no size.
 */
export function arrowheadShape(m: Affine, tip: Pt, toward: Pt, size: number): DxfShape | null {
  const len = Math.hypot(toward.x - tip.x, toward.y - tip.y);
  if (!(size > 0) || !(len > 0)) return null;
  const ux = (toward.x - tip.x) / len;
  const uy = (toward.y - tip.y) / len;
  const bx = tip.x + ux * size;
  const by = tip.y + uy * size;
  const half = size / 6;
  return {
    kind: "fill",
    rings: [[applyPt(m, tip), applyPt(m, { x: bx - uy * half, y: by + ux * half }), applyPt(m, { x: bx + uy * half, y: by - ux * half })]],
  };
}

/** The dogleg from a leader's last point along its dogleg vector (11), for its length (40); null when either is missing. */
export function doglegShape(m: Affine, from: Pt, leader: Entry): DxfShape | null {
  const v = pointOf(leader, 11);
  const length = numOf(leader, 40);
  const n = v ? Math.hypot(v.x, v.y) : 0;
  if (!v || !(n > 0) || !(length > 0)) return null;
  return polylineShape(m, [from, { x: from.x + (v.x / n) * length, y: from.y + (v.y / n) * length }], false);
}

// ---- objects for the document ------------------------------------------------------

/** Where a text object is justified and how it is turned, for setTextStyle. */
export interface TextTurn {
  readonly hAlign: number;
  readonly vAlign: number;
  /** degrees, counter-clockwise from +x */
  readonly angle: number;
  /** the font family its text style's font file names ("Arial" for arial.ttf); absent for an SHX font or none */
  readonly font?: string;
}

/** Families of the TrueType files AutoCAD drawings name most, by file name without its extension. */
const FONT_FILES: Readonly<Record<string, string>> = {
  arial: "Arial",
  arialbd: "Arial",
  arialn: "Arial Narrow",
  times: "Times New Roman",
  timesbd: "Times New Roman",
  cour: "Courier New",
  calibri: "Calibri",
  cambria: "Cambria",
  verdana: "Verdana",
  tahoma: "Tahoma",
  segoeui: "Segoe UI",
  georgia: "Georgia",
  isocpeur: "ISOCPEUR",
  isocp: "ISOCPEUR",
  swiss: "Swis721 BT",
  swissl: "Swis721 Lt BT",
  swissc: "Swis721 Cn BT",
  swisscb: "Swis721 Cn BT",
  swisscl: "Swis721 LtCn BT",
  swissck: "Swis721 BlkCn BT",
  swisscbo: "Swis721 BdCnOul BT",
  simsun: "SimSun",
  msgothic: "MS Gothic",
};

/**
 * The family a text style's font file is drawn in: a TrueType file (.ttf, .ttc, .otf, or a name with no
 * extension that isn't an SHX font) by its family; an SHX font (txt, simplex, romans and the rest) has
 * no family Rodeo can draw, so it is left to the drawing's default.
 */
export function dxfFontFamily(file: string | undefined): string | undefined {
  if (!file) return undefined;
  const base = (file.split(/[\\/]/).pop() ?? "").trim();
  const m = /^(.*?)(\.(ttf|ttc|otf|shx))?$/i.exec(base);
  const stem = m?.[1] ?? "";
  const ext = (m?.[3] ?? "").toLowerCase();
  if (!stem || ext === "shx" || (!ext && /^(txt|simplex|romans|romand|romant|romanc|complex|italic|isocp\d?|iso|gdt|monotxt|scriptc|scripts|greeks|greekc|syastro|symap|symath|symeteo|symusic|bigfont|extfont\d?|gbcbig|gbenor|gbeitc|chineset|whgtxt|whgdtxt|whtgtxt|whtmtxt|hztxt)$/i.test(stem))) return undefined;
  // an own key only: a stem named "constructor" or "__proto__" is not a font
  const key = stem.toLowerCase();
  const known = Object.hasOwn(FONT_FILES, key) ? FONT_FILES[key] : undefined;
  if (known) return known;
  // a family name as written ("Arial Unicode MS"), else the file's name in title case
  return /\s/.test(stem) ? stem : stem.charAt(0).toUpperCase() + stem.slice(1).toLowerCase();
}

/** One object to create: its DXF type and layer, its geometry and how it draws, and for text its justification and turn. */
export interface DxfPlacement {
  readonly type: string;
  readonly layer: string;
  readonly shape: NewShape;
  readonly style: DxfStyle;
  readonly text?: TextTurn;
  /** an IMAGE's picture, its corners and clip in world units: `shape` is then its outline, for when it can't be placed */
  readonly picture?: {
    readonly corners: readonly Pt[];
    readonly clip: readonly Pt[] | null;
    readonly bytes: Uint8Array;
    readonly file: string;
    readonly source: DxfShape;
    /** the clip is inverted (shows outside the boundary) */
    readonly inverted: boolean;
    /** the fade, 0 to 100 (283) */
    readonly fade: number;
  };
  /** filled in its colour, with no pen: a solid hatch, a SOLID or a TRACE */
  readonly filled?: boolean;
  /** a fill's loops (even-odd), when it has holes or more than one loop; `shape` is then its first */
  readonly rings?: Pt[][];
}

/**
 * The objects of a drawing as NewShape geometry. `scale` is world units (millimetres) per file
 * unit, which is the file's own $INSUNITS (DxfDrawing.mmPerUnit).
 */
export function dxfPlacements(drawing: DxfDrawing, scale: number): DxfPlacement[] {
  const sc = (p: Pt): Pt => ({ x: p.x * scale, y: p.y * scale });
  // a gradient's map goes to millimetres with the geometry; its stops are colours and stay as they are
  const inMm = (st: DxfStyle): DxfStyle => {
    const g = st.gradient;
    return g ? { ...st, gradient: { ...g, map: { ...g.map, origin: sc(g.map.origin), u: sc(g.map.u), v: sc(g.map.v) } } } : st;
  };
  return drawing.entities.map((en): DxfPlacement => {
    const s = en.shape;
    const base = { type: en.type, layer: en.layer, style: inMm(en.style) };
    switch (s.kind) {
      case "point":
        return { ...base, shape: { kind: "locus", at: sc(s.at) } };
      case "line":
        return { ...base, shape: { kind: "line", a: sc(s.a), b: sc(s.b) } };
      case "polyline": {
        const points = s.points.map(sc);
        return s.closed
          ? { ...base, shape: { kind: "polygon", points, closed: true } }
          : { ...base, shape: { kind: "polyline", points, closed: false } };
      }
      case "arc":
        return {
          ...base,
          shape: {
            kind: "arc",
            center: sc(s.center),
            radius: s.radius * scale,
            ...(s.radiusY !== undefined ? { radiusY: s.radiusY * scale } : {}),
            startAngle: s.startAngle,
            sweepAngle: s.sweepAngle,
          },
        };
      case "text":
        return {
          ...base,
          shape: { kind: "text", at: sc(s.at), text: s.text, height: (s.height * scale) / CAP_HEIGHT },
          text: { hAlign: s.hAlign, vAlign: s.vAlign, angle: s.rotation, ...(dxfFontFamily(s.font) ? { font: dxfFontFamily(s.font) } : {}) },
        };
      case "fill": {
        const rings = s.rings.map((r) => r.map(sc));
        return { ...base, filled: true, shape: { kind: "polygon", points: rings[0], closed: true }, ...(rings.length > 1 ? { rings } : {}) };
      }
      case "picture": {
        // the outline (its clip boundary when it has one) stands in when the picture can't be placed
        const outline = (s.clip ?? s.corners).map(sc);
        return {
          ...base,
          shape: { kind: "polygon", points: outline, closed: true },
          picture: { corners: s.corners.map(sc), clip: s.clip ? s.clip.map(sc) : null, bytes: s.bytes, file: s.file, source: s, inverted: s.inverted === true, fade: s.fade ?? 0 },
        };
      }
      case "strokes": {
        // one polyline through every dash, the edges between dashes hidden, as Vectorworks keeps hatch strokes
        const points = s.segments.flatMap(([a, b]) => [sc(a), sc(b)]);
        const hidden = s.segments.slice(1).map((_, i) => 2 * i + 1);
        return { ...base, shape: { kind: "polyline", points, closed: false, ...(hidden.length ? { hidden } : {}) } };
      }
    }
  });
}


/**
 * One HEADER variable's value: a point for a variable that has group 10 (its 20 and 30 follow), a
 * number for a group that holds one (reals 10 to 59, integers 60 to 99, 140 to 149, 170 to 179,
 * 280 to 299, 370 to 389 and the rest of the numeric codes), else its text.
 */
export type DxfHeaderValue = number | string | { readonly x: number; readonly y: number; readonly z: number };

/** Whether a group code holds a number in a HEADER variable: the reals and integers of the DXF reference's code ranges. */
export function numericCode(code: number): boolean {
  return (code >= 10 && code <= 59) || (code >= 60 && code <= 99) || (code >= 140 && code <= 149) || (code >= 170 && code <= 179) || (code >= 210 && code <= 239) || (code >= 270 && code <= 299) || (code >= 160 && code <= 169) || (code >= 370 && code <= 389) || (code >= 400 && code <= 409);
}

/**
 * Every variable of a DXF file's HEADER section, by its name without the $, read whole: each name
 * (group 9) with its values up to the next name. A point is read from groups 10, 20 and 30, a
 * number or text from the first value after the name. Empty when the file has no HEADER section.
 */
export function dxfHeaderVariables(input: string | Iterable<string> | Uint8Array): Map<string, DxfHeaderValue> {
  const out = new Map<string, DxfHeaderValue>();
  const header = sectionsOf(readPairs(input)).get("HEADER");
  if (!header) return out;
  for (let i = 0; i < header.length; i++) {
    if (header[i].code !== 9) continue;
    const name = header[i].value.trim().replace(/^\$/, "").toUpperCase();
    let j = i + 1;
    while (j < header.length && header[j].code !== 9) j++;
    const body = header.slice(i + 1, j);
    i = j - 1;
    if (body.length === 0 || out.has(name)) continue;
    if (body[0].code === 10) {
      const coord = (code: number): number => (body.find((p) => p.code === code) ? parseNum(body.find((p) => p.code === code)!.value) : 0);
      out.set(name, { x: coord(10), y: coord(20), z: coord(30) });
    } else if (numericCode(body[0].code)) {
      out.set(name, parseNum(body[0].value));
    } else {
      out.set(name, body[0].value);
    }
  }
  return out;
}
