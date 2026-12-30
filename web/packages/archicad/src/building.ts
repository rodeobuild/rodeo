// An Archicad file's decoded contents (read.ts) as a building model (../building.ts), which
// app/buildingWrite.ts makes into a drawing. Stories become storeys at their levels and Archicad's
// layers categories (Rodeo classes), hidden when the layer is; surfaces become materials. Archicad
// stores metres (and radians) from project zero; the model is millimetres, z up, absolute.
//
// What goes where:
// - a straight, upright wall of one thickness is a wall on its centreline, with its composite's
//   skins as components; any other wall (curved, slanted, trapezoid, profiled) is its plan outline
//   standing from its foot to its top;
// - slabs are slabs (outline, holes, foot and thickness); roofs, terrain meshes and morphs are
//   bodies built from what they store; revolved shells are their profile turned about their axis
//   (other shells are left out);
// - beams and columns are bodies of their section along their axis; curtain walls are their
//   frames and panels; stairs and railings are their step lines and reference lines in plan, and
//   the parts Archicad generates for them (treads, risers, stringers, rails, posts, panels) are
//   run as GDL with what their stair or railing gives them (componentGlobals.ts,
//   railingGlobals.ts); a tread, riser or stringer whose macro is in Archicad's own library is
//   drawn from its stair's data instead (stairParts.ts);
// - doors, windows, placed objects and lamps are their library parts' GDL scripts run (../gdl):
//   their 3D bodies where they stand and their plan symbols, parts alike made into one symbol;
//   a part not in the project, or whose scripts drew nothing, is a box of its size with its
//   footprint; each keeps its GDL parameters as records;
// - drafting (lines, arcs, polylines, splines, fills, texts, dimensions, level dimensions,
//   hotspots and zones) is 2D with its pens' colours and weights: a floor plan's on its storey,
//   a section's, elevation's, detail's, worksheet's or layout's in a view of its own (`views`).
// A hotlinked module's elements come in where it is placed: the file holds a placed copy of each
// in the project, alongside the module's own copy on its own stories, which isn't drawn. Cameras
// are counted as left out.

import type { Attributes, NewShape, Pt } from "@rodeo.build/vwx/types";
import { faceMaterial, type Body, type BodyLine, type BuildingLight, type BuildingModel, type BuildingObject, type Category, type Component, type DrawnGradient, type Material, type Opening, type Property, type PropertySets, type Rgb, type Slab, type Storey, type TextureImage, type Wall } from "@rodeo.build/vwx/building";
import type { ArchicadAttributes, ArchicadFill, ArchicadPen, ArchicadStory, Rgb as Rgb255 } from "./attributes.ts";
import { facesOf, faceCount, flatFaces, NO_WASM, type FlatFaces } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import type { PropertyDefinition } from "./properties.ts";
import { dashesOfLineType, type DashedLine } from "./lineTypes.ts";
import { laySymbols, pathOf, symbolStyleOf, symbolUnit, type SymbolStyle } from "./symbolLines.ts";
import { patternStrokes, type PatternLine } from "@rodeo.build/dxf/read";
import { imageFileKey } from "./imageColors.ts";
import { arcBetween, area2, boxFaces, cleanRing, contourWithArcs, faceUp, flatPrism, keyhole, memberBox, memberCylinder, memberSection, prismFaces, sheetFaces, terrainFaces, type Vec } from "./bodies.ts";
import polygonClipping, { type MultiPolygon, type Polygon as ClipPolygon } from "polygon-clipping";
import earcut from "earcut";
import { cutOpening } from "@rodeo.build/vwx/wallCut3d";
import { cutFaces, endsFit, type WallEndCut } from "@rodeo.build/vwx/wallEnds";
import { intersectMeshes, outward, subtractMeshes, unionMeshes } from "@rodeo.build/vwx/csg";
import { openingOutline, wallTop, type Polygon as ConstructionPolygon, type Roof as ArchicadRoof, type Slab as ArchicadSlab, type Shell as ArchicadShell, type Wall as ArchicadWall } from "./construction.ts";
import type { Drafting, DatabaseKind, Polygon as DraftPolygon, Placement as DraftPlacement } from "./drafting.ts";
import type { PlacedPicture } from "./pictures.ts";
import type { PlacedDrawing } from "./placedDrawings.ts";
import { BACK_OWN, BACK_WINDOW, FONT_SIZE, PATTERN_HEIGHT, PATTERN_PROPORTION, PATTERN_WIDTH, fillContours, type Fills, type Geometry, type ViewDrawing } from "./geometry.ts";
import { type DrawOrder, drawOrderOf, setDrawOrder, sortByDrawOrder } from "@rodeo.build/vwx/drawOrder";
import { makeLibrary, objectTurn, runPart, type Library, type PartRun, type Placeable } from "./gdl/host.ts";
import { routedRuns } from "./gdlRoute.ts";
import "./gdl/commands.ts";
import { at3, partBodies, partKey, partLines, partPlan, SANE_MM, type PartFrame, type PlanLook, type SurfaceLook } from "./gdlParts.ts";
import { gsmLocked, openingStand, SUBTYPE, type GdlParam, type Lamp, type PlacedObject, type Skylight, type WallOpening } from "./libparts.ts";
import type { ArchicadRead } from "./read.ts";
import type { AutotextSource } from "./pln.ts";
import type { DrawnPictures, PicturePen } from "./drawingPictures.ts";
import type { ScheduleTable } from "./schedules.ts";
import type { SolidOperation } from "./solidOperations.ts";
import { floorBands, type EdgeWall } from "./slabEdges.ts";
import { wallJoints, type JointCut, type JointWall } from "./wallJoints.ts";
import { railingPartBodies } from "./railingParts.ts";
import { onUprightSegment, railingLine, staleRailProfile } from "./railingGlobals.ts";
import { flightStringerBodies, stairPartAngle, stairPartBodies } from "./stairParts.ts";
import { unusedStairSlot } from "./componentGlobals.ts";

/** partBodies, without a body that reaches more than a kilometre from the part (SANE_MM). */
export function partBodiesOf(...a: Parameters<typeof partBodies>): ReturnType<typeof partBodies> {
  const o = a[1].o;
  return partBodies(...a).filter((b) => b.xyz.every((v, k) => Math.abs(v - o[k % 3]) < SANE_MM));
}

/** The key a door's or window's run is shared by (archicadDoorsWindows): its library part's file and parameters, its thickness, width and height (mm), its sides, its reveal's depth (m); null with no library part. */
export function openingRunKey(o: WallOpening, t: number, width: number, height: number): string | null {
  // the library part's parameters as JSON.stringify makes them (the module takes that text), then the key's parts in Rust
  const key = wasm.call(500, { libPart: !!o.libPart, fileName: o.libPart?.fileName, params: o.libPart ? JSON.stringify(o.params) : undefined, t, width, height, mirrored: o.mirrored, otherSide: o.otherSide, refSide: o.refSide, reveal: o.revealDepthFromSide });
  return key === NO_WASM ? openingRunKeyTs(o, t, width, height) : (key as string | null);
}

/** openingRunKey in TypeScript (the module's op 500 gives the same key; it is the fallback). */
export function openingRunKeyTs(o: WallOpening, t: number, width: number, height: number): string | null {
  return o.libPart ? `${o.libPart.fileName}|${JSON.stringify(o.params)}|${round(t)}|${round(width)}|${round(height)}|${o.mirrored}|${o.otherSide}|${o.refSide}|${round(o.revealDepthFromSide)}` : null;
}

/** The key an object's or lamp's run is shared by: its library part's file and parameters; null with no library part. */
export function objectRunKey(o: PlacedObject): string | null {
  const key = wasm.call(501, { libPart: !!o.libPart, fileName: o.libPart?.fileName, params: o.libPart ? JSON.stringify(o.params) : undefined });
  return key === NO_WASM ? objectRunKeyTs(o) : (key as string | null);
}

/**
 * A placed part's frame, its origin at `origin`. A stair's or railing's part has its run's own placement, which turns it by its
 * stair's step line; any other its own angle and mirror, not those of the run, which parts alike share (the chairs round a
 * table, each turned its own way).
 */
export function objectFrame(o: { angle: number; mirrored: boolean; owner?: unknown }, origin: Vec, run: PartRun | null): PartFrame {
  const m = run && (o.owner ? run.place : objectTurn(o.angle, o.mirrored));
  const x: [number, number] = m ? [m[0], m[4]] : [Math.cos(o.angle) * (o.mirrored ? -1 : 1), Math.sin(o.angle) * (o.mirrored ? -1 : 1)];
  const y: [number, number] = m ? [m[1], m[5]] : [-Math.sin(o.angle), Math.cos(o.angle)];
  return { o: origin, x, y };
}

/** objectRunKey in TypeScript (the module's op 501 gives the same key; it is the fallback). */
export function objectRunKeyTs(o: PlacedObject): string | null {
  return o.libPart ? `${o.libPart.fileName}|${JSON.stringify(o.params)}` : null;
}

/** Millimetres in a metre. */
const M = 1000;

/** Paper millimetres to mils (a line weight). */
const MILS = 1 / 0.0254;

/** The Standard grid marker's subtype (a grid line's marker, in Archicad's own library). */
const GRID_MARKER = "31759AEF-8A25-4BAC-A237-48E1094B43E7";

/** The scale floor plan text and dimensions are drawn at (1:100), as model text sizes are paper sizes. */
const PLAN_SCALE = 100;

/** A colour for curtain wall panels and frames whose library part names no surface the project has. */
const GLASS = { r: 0.72, g: 0.84, b: 0.9 };
const FRAME = { r: 0.55, g: 0.57, b: 0.6 };

/** Drafting in a view that isn't a story's plan (a detail, worksheet, section, elevation or layout), for a layer of its own. */
export interface ArchicadView {
  name: string;
  /** a layout, drawn at paper size on a sheet layer; the rest are design layers */
  sheet: boolean;
  items: { category: number; shape: NewShape; attrs?: Partial<Attributes>; gradient?: DrawnGradient; lineType?: DashedLine; symbol?: true }[];
  /** the scale its texts, dashes and hatches are drawn for (50 for 1:50): its first placed drawing's; 1:100 when not given */
  scale?: number;
  /** a layout's page, mm: its items are measured from its bottom left corner; none given when the file says none */
  page?: { width: number; height: number };
  /** the drawings placed on a layout, lowest first; none given when it has none */
  drawings?: ArchicadPlacedView[];
  /** a schedule's or an index's table, where its picture makes one (schedules.ts) */
  table?: ScheduleTable;
  /** the pictures and PDF pages it shows, under its items, in their order; none given when it has none */
  files?: ArchicadViewFile[];
}

/** A picture (JPEG, PNG, TIFF) or a PDF file of one page a view shows, as the project keeps it: a 3D view, or a file placed on a layout. */
export interface ArchicadViewFile {
  mime: string;
  bytes: Uint8Array;
  /** where it stands, mm */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** a picture's size in pixels; 0 for a PDF's page */
  width: number;
  height: number;
}

/** A drawing placed on a layout: a story's plan or a view, shown at a scale in a frame on the sheet (a viewport of Rodeo's). */
export interface ArchicadPlacedView {
  name: string;
  /** the layer the drawing itself is on */
  category: number;
  /** what it shows: a story's plan (its storey), or one of the model's views (its place among them) */
  storey?: number;
  view?: number;
  /** 100 for 1:100, its magnification in it */
  scale: number;
  /** its turn on the sheet, radians, anticlockwise */
  angle: number;
  /** its frame on the sheet, mm */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** the point of what it shows that stands at the middle of the frame, mm */
  at: Pt;
  /** the frame's outline on the sheet, mm, where it isn't the box itself */
  outline?: Pt[];
  /** the categories its view's layer combination hides; not given when the project keeps no such combination */
  hidden?: number[];
  /**
   * Archicad hasn't drawn it yet, so its frame is a placeholder, which Archicad fits to the drawing at its first update: the
   * point of the frame (1 to 9, by rows from the top left) that stays where it is then.
   */
  unsized?: number;
}

/** A building model with the views' drafting, which a building model has no place for. */
/** A camera of the project's, mm, its view cone the angle across it in degrees. */
export interface ArchicadCamera {
  readonly name: string;
  readonly eye: Vec;
  readonly target: Vec;
  readonly viewCone: number;
}

/**
 * A drawn shape of the model: a BuildingModel drawing item, with the line type its line is dashed in (lineTypes.ts), and
 * `symbol` set on a symbol of a symbol line type laid beside a line (symbolLines.ts).
 */
export type ArchicadDrawingItem = BuildingModel["drawing"][number] & { lineType?: DashedLine; symbol?: true };

/**
 * How many drawn lines the file's line types gave a style: dashed, and of the symbol line types, drawn as runs or solid;
 * and how many lines had their symbols laid along them, in how many pieces.
 */
export interface ArchicadLineCounts {
  readonly dashed: number;
  readonly symbols: number;
  readonly solidSymbols: number;
  readonly symbolLines: number;
  readonly symbolPieces: number;
}

/** The most symbol pieces one import makes (a long run of a fine symbol type is cut here, and counted in the notes). */
const SYMBOL_PIECE_BUDGET = 400000;

export interface ArchicadModel extends BuildingModel {
  drawing: ArchicadDrawingItem[];
  /** the line types' effect on the drawing (lineOf in archicadBuilding) */
  lineCounts: ArchicadLineCounts;
  views: ArchicadView[];
  /** the project's cameras (each a saved view once the drawing is open) */
  cameras: ArchicadCamera[];
}

/** Where drafting goes, and the scale its paper sizes are drawn at. */
interface Sink {
  scale: number;
  put: (category: number, shape: NewShape, attrs?: Partial<Attributes>, gradient?: DrawnGradient, line?: DashedLine, symbol?: true) => void;
}

const VIEW_NAMES: Readonly<Record<string, string>> = {
  section: "Section",
  elevation: "Elevation",
  interiorElevation: "Interior Elevation",
  detail: "Detail",
  worksheet: "Worksheet",
  layout: "Layout",
  masterLayout: "Master Layout",
  document3d: "3D Document",
  drawing: "Drawing",
};

/** The drawing's palette index nearest an Archicad colour (0..255 channels). */
export type PaletteOf = (c: Rgb255) => number;

/**
 * The building model of the Archicad file `fileName` as `r` read it; `palette` picks the drawing's
 * colour for a pen's.
 */
/** Whether a part's scripts ran without a warning beyond a REQUEST they asked (an unknown command, a missing macro, the budget, a bad body…), so what they drew is what Archicad draws. */
function ranClean(run: PartRun): boolean {
  for (const w of run.warnings.keys()) if (!w.startsWith("request ")) return false;
  return true;
}

/**
 * The setup stage of archicadBuilding: the project's storeys, layers (categories), surfaces (materials), pens,
 * line types and symbol lines, and the gradient fills, as the stages after it read them. Its state is returned as
 * one object (ArchicadSetup); archicadBuilding destructures it and goes on as before.
 */
export function archicadSetup(r: ArchicadRead, palette: PaletteOf) {
  const a = r.attributes;
  const skipped: Record<string, number> = {};
  const skip = (kind: string, n = 1): void => {
    if (n > 0) skipped[kind] = (skipped[kind] ?? 0) + n;
  };
  const approximated = new Map<string, number>();
  const approx = (note: string): void => void approximated.set(note, (approximated.get(note) ?? 0) + 1);
  // an element's classification item (classifications.ts) as a property set of its own: the item's name and its
  // system's name and version, as Archicad's Classification panel shows them; none when the element has no item. And
  // the property values an element stores (properties.ts) as one "Archicad Properties" set, each typed as its
  // definition says; a property the element leaves at its default has no stored value, so it is not listed, and
  // expression properties, which Archicad computes, are left out.
  const stored = r.properties;
  const classes = r.classifications;
  const classified = (guid: string): PropertySets => {
    const sets: PropertySets = {};
    const item = classes?.items.get(classes.elements.get(guid) ?? "");
    if (item) {
      const system = classes?.systems.find((x) => x.guid === item.system);
      sets["Archicad Classification"] = [text("Item", item.name), ...(system ? [text("System", `${system.name} ${system.version}`.trim())] : [])];
    }
    const rows: Property[] = [];
    for (const v of stored?.values.get(guid) ?? []) {
      const def = stored?.definitions.get(v.definition);
      if (!def || def.expression) continue;
      rows.push(propertyRow(def, v.value));
    }
    if (rows.length) sets["Archicad Properties"] = rows;
    return sets;
  };

  // storeys: the project's own stories; an element on a hotlinked module's story is the module's own
  // copy, not drawn (each placement of the module has its own copy on the project's stories)
  const stories: readonly ArchicadStory[] = a.stories.length ? a.stories : [{ guid: "", index: 0, name: "Ground Floor", level: 0, height: 3, showOnSections: true }];
  const storeys: Storey[] = stories.map((s) => ({ name: s.name.trim() || `Story ${s.index}`, elevation: round(s.level * M) }));
  const byFloor = new Map(stories.map((s, i) => [s.guid, i]));
  const byIndex = new Map(stories.map((s, i) => [s.index, i]));
  const moduleFloors = new Set(a.modules.flatMap((m) => m.stories.map((s) => s.guid)));
  const ground = Math.max(0, stories.findIndex((s) => s.index === 0));
  /** the storey of an element on the story `floor` (its EDB::Floor) or numbered `story`; null for a hotlinked module's own copy */
  const storeyOf = (floor: string | null | undefined, story?: number | null): number | null => {
    if (floor) {
      const i = byFloor.get(floor);
      if (i !== undefined) return i;
      if (moduleFloors.has(floor)) return null;
    }
    if (story !== null && story !== undefined) {
      const i = byIndex.get(story);
      if (i !== undefined) return i;
    }
    return ground;
  };
  const elevation = (storey: number): number => storeys[storey].elevation;

  // categories: Archicad's layers, then any an element names that the file doesn't list. The layer no project can do without is
  // stored with the character 0x14 for a name: each language of Archicad shows its own words for it
  const categories: Category[] = a.layers.map((l) => ({ name: l.name === "\u0014" ? "Archicad Layer" : l.name.trim() || `Layer ${l.index}`, hidden: l.hidden || undefined }));
  const shownIn = layersShownIn(a);
  const byLayer = new Map(a.layers.map((l, i) => [l.index, i]));
  const categoryOf = (layer: number | null | undefined): number => {
    const known = layer === null || layer === undefined ? undefined : byLayer.get(layer);
    if (known !== undefined) return known;
    const key = layer && layer > 0 ? layer : 0;
    const name = key ? `Archicad Layer ${key}` : "Archicad Layer";
    let i = categories.findIndex((c) => c.name === name);
    if (i < 0) i = categories.push({ name }) - 1;
    byLayer.set(key, i);
    return i;
  };
  // the categories of the elements the project's renovation filter hides (renovation.ts)
  const renovated: ReadonlySet<number> = new Set(a.layers.flatMap((l, i) => (l.renovation ? [i] : [])));
  /** whether an element's layer is one of those */
  const filteredOut = (layer: number): boolean => renovated.has(byLayer.get(layer) ?? -1);

  // materials: the surfaces; a building material or composite skin is drawn in its surface
  const materials: Material[] = a.surfaces.map((s) => ({ name: s.name.trim() || `Surface ${s.index}`, color: unitRgb(s.color), transparency: s.transparency / 100 || undefined }));
  const bySurface = new Map(a.surfaces.map((s, i) => [s.index, i]));
  const buildingMaterials = new Map(a.buildingMaterials.map((b) => [b.index, b]));
  const composites = new Map(a.composites.map((c) => [c.index, c]));
  const materialOfSurface = (index: number | null | undefined): number | undefined => (index === null || index === undefined ? undefined : bySurface.get(index));
  const materialOfBuilding = (index: number | null | undefined): number | undefined => materialOfSurface(index === null || index === undefined ? undefined : buildingMaterials.get(index)?.surface);
  /** a body's colour and material for a surface, nothing for none */
  const paintOf = (index: number | null | undefined): Pick<Body, "color" | "material"> => {
    const m = materialOfSurface(index);
    return m === undefined ? {} : { color: materials[m].color, material: m };
  };
  /** a building material's surface, when the project has both */
  const surfaceOfBuilding = (index: number | null | undefined): number | undefined => {
    const s = index === null || index === undefined ? undefined : buildingMaterials.get(index)?.surface;
    return materialOfSurface(s) === undefined ? undefined : s;
  };
  /** a roof's or shell's paint: its first surface where that overrides, else its building material's (a composite's first skin's) */
  const topPaint = (x: { surfaces: readonly { index: number; overridden: boolean }[]; structure: string | null; composite: number; buildingMaterial: number }): Pick<Body, "color" | "material"> =>
    paintOf(x.surfaces[0].overridden ? x.surfaces[0].index : (surfaceOfBuilding(x.structure === "composite" ? composites.get(x.composite)?.skins[0]?.buildingMaterial : x.buildingMaterial) ?? x.surfaces[0].index));
  const componentsOf = (structure: string | null, composite: number): Component[] | undefined => {
    const c = structure === "composite" ? composites.get(composite) : undefined;
    if (!c?.skins.length) return undefined;
    return c.skins.map((s) => ({ material: materialOfBuilding(s.buildingMaterial), thickness: round(s.thickness * M), name: buildingMaterials.get(s.buildingMaterial)?.name.trim() || undefined }));
  };
  const typeOf = (structure: string | null, buildingMaterial: number, composite: number): string =>
    (structure === "composite" ? composites.get(composite)?.name : buildingMaterials.get(buildingMaterial)?.name)?.trim() ?? "";

  // pens: the model view pen set's colours and weights
  const pens = new Map<number, ArchicadPen>(a.pens.modelPens.map((p) => [p.index, p]));
  const penAttrs = new Map<number, Partial<Attributes>>();
  const penOf = (pen: number): Partial<Attributes> => {
    let at = penAttrs.get(pen);
    if (!at) {
      const p = pens.get(pen);
      at = p ? { penFore: palette(p.color), lineWeight: Math.max(1, Math.round(p.weight * MILS)) } : {};
      penAttrs.set(pen, at);
    }
    return at;
  };
  // a line type's dashes (lineTypes.ts), by its index; a solid one, or one that names no line type, is drawn solid
  const lineTypes = new Map(a.lineTypes.map((t) => [t.index, dashesOfLineType(t)]));
  const lineCounts = { dashed: 0, symbols: 0, solidSymbols: 0, symbolLines: 0, symbolPieces: 0 };
  const lineOf = (index: number): DashedLine | undefined => {
    const t = lineTypes.get(index);
    if (!t) return undefined;
    if (t.symbols) {
      if (t.line) {
        lineCounts.symbols++;
        approx("symbol line types: their runs drawn as dashes");
      } else {
        lineCounts.solidSymbols++;
        approx(t.solidBecause === "symbols only" ? "symbol line types with no runs or symbols drawn: drawn solid" : "symbol line types whose runs fill their period: drawn solid");
      }
    }
    if (!t.line && t.solidBecause === "too many dashes") approx("line types with more than five dash pairs: drawn solid");
    if (t.line) lineCounts.dashed++;
    return t.line ?? undefined;
  };
  // a symbol line type's symbols (symbolLines.ts) by its index, and one piece budget for the whole import
  const symbolStyles = new Map<number, SymbolStyle | null>(a.lineTypes.map((t) => [t.index, symbolStyleOf(t)]));
  const symbolBudget = { left: SYMBOL_PIECE_BUDGET };
  /**
   * A drafting shape in its line type: its dashes (lineOf), and the symbols of a symbol line type laid along its path
   * beside it, one copy per period from the start, in the shape's pen (the same attributes). A symbol type with no runs
   * is its symbols alone, so its own line is left out where its symbols are drawn, but only when every one of its items is
   * drawn (a type with an item kind not read keeps its line, and a type that makes no symbol keeps it as before).
   */
  const putLined = (out: Sink, category: number, shape: NewShape, attrs: Partial<Attributes>, index: number): void => {
    const style = symbolStyles.get(index);
    const path = style ? pathOf(shape) : null;
    const laid = style && path ? laySymbols(path, style, symbolUnit(style, out.scale), symbolBudget) : null;
    const pieces = laid?.shapes ?? [];
    if (laid?.overBudget) approx(`symbol line types: symbols past ${SYMBOL_PIECE_BUDGET} pieces left out`);
    if (style && style.unread > 0 && pieces.length) approx("symbol line types: items of kinds not read left out");
    if (pieces.length) {
      lineCounts.symbolLines++;
      lineCounts.symbolPieces += pieces.length;
      approx("symbol line types: symbols drawn beside each line, one per period from its start");
    }
    const omitBase = !!style?.alone && pieces.length > 0 && style.unread === 0;
    if (!omitBase) out.put(category, shape, attrs, undefined, lineOf(index));
    // a symbol's circles and arcs are lines only, never filled
    const pieceAttrs = { ...attrs, fillPattern: 0 };
    for (const piece of pieces) out.put(category, piece, pieceAttrs, undefined, undefined, true);
  };
  const colorOfPen = (pen: number): number | undefined => {
    const p = pens.get(pen);
    return p ? palette(p.color) : undefined;
  };
  const hexOfPen = (pen: number): string | undefined => {
    const c = pens.get(pen)?.color;
    return c ? `#${[c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}` : undefined;
  };
  /**
   * A gradient fill: from its pen's colour to its background pen's (or to clear when it has none). A
   * fill laid by its own axes (distorted) runs from its origin along its x axis (a linear one), or
   * reaches that far round its origin (a radial one), as Gino's 15 cm gradients span their fills; one laid
   * from the project's origin spans its outline, left to right or from its middle.
   */
  const gradientOf = (def: ArchicadFill, f: { pen: number; backgroundPen: number; orientation: number; origin: { x: number; y: number }; matrix: readonly [number, number, number, number] }, rings: readonly Pt[][]): DrawnGradient | undefined => {
    const from = hexOfPen(f.pen);
    if (!from) return undefined;
    const to = f.backgroundPen >= 0 ? hexOfPen(f.backgroundPen) : undefined;
    const radial = def.kind === "radial-gradient";
    const [m00, m10, m01, m11] = f.matrix;
    let origin: Pt, u: Pt, v: Pt;
    if (f.orientation >= 2 && Math.hypot(m00, m10) > 0) {
      origin = { x: f.origin.x * M, y: f.origin.y * M };
      u = { x: origin.x + m00 * M, y: origin.y + m10 * M };
      v = { x: origin.x + m01 * M, y: origin.y + m11 * M };
    } else {
      const pts = rings.flat();
      const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
      const y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
      origin = radial ? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } : { x: x0, y: (y0 + y1) / 2 };
      u = radial ? { x: x1, y: origin.y } : { x: x1, y: origin.y };
      v = { x: origin.x, y: y1 };
    }
    return {
      name: def.name.trim() || (radial ? "Radial gradient" : "Linear gradient"),
      stops: [
        { at: 0, color: from, opacity: 1, midpoint: 0.5 },
        { at: 1, color: to ?? from, opacity: to ? 1 : 0, midpoint: 0.5 },
      ],
      map: { origin, u, v, shape: radial ? 2 : 1 },
    };
  };

  // the objects each element is made as (indices into the model's objects, by its GUID), for the solid element
  // operations that cut one element by another (archicadSolidOperations)
  const made = new Map<string, number[]>();
  const madeAs = (guid: string, index: number): void => void (made.get(guid) ?? made.set(guid, []).get(guid)!).push(index);

  return {
    skipped,
    skip,
    approximated,
    approx,
    classified,
    storeys,
    byFloor,
    moduleFloors,
    storeyOf,
    elevation,
    categories,
    shownIn,
    categoryOf,
    renovated,
    filteredOut,
    materials,
    buildingMaterials,
    composites,
    materialOfSurface,
    materialOfBuilding,
    surfaceOfBuilding,
    paintOf,
    topPaint,
    componentsOf,
    typeOf,
    penOf,
    lineCounts,
    lineOf,
    putLined,
    colorOfPen,
    hexOfPen,
    gradientOf,
    symbolBudget,
    made,
    madeAs,
  };
}

/** The state archicadSetup returns. */
export type ArchicadSetup = ReturnType<typeof archicadSetup>;

/** Fewer layer combinations than this that hide something say too little of which layers are helpers (helperLayers). */
const WORKING_COMBINATIONS = 5;

/**
 * How many of the layer combinations that hide some layer show each of the file's layers. Undefined unless the project was
 * saved with every layer showing, as one of its combinations has it, and WORKING_COMBINATIONS others hide some.
 */
function layersShownIn(a: ArchicadAttributes): number[] | undefined {
  if (a.layers.some((l) => l.hidden && !l.renovation)) return undefined;
  const off = a.layerCombinations.map((c) => new Set(c.layers.filter((l) => l.hidden).map((l) => l.layer)));
  const working = off.filter((s) => s.size);
  if (working.length < WORKING_COMBINATIONS || working.length === off.length) return undefined;
  return a.layers.map((l) => working.filter((s) => !s.has(l.index)).length);
}

// a slanted wall whose angles are upright (Vacation Home keeps type 1 at 90° on its SIPS walls) stands as any other
const upright = (t: number): boolean => Math.abs(t - Math.PI / 2) < 1e-6;
const leans = (w: ArchicadWall): boolean => w.profileType !== 0 && (!upright(w.slantAlpha) || (w.profileType === 2 && !upright(w.slantBeta)));

/**
 * A slanted wall's section across its line (x along its left normal, y up from its foot), mm: its foot from its
 * outside face to its inside one, each face leaning by its angle, measured at the face's foot from the floor
 * outward (from the inside face toward the outside one): Recreation's 108° wall leans 1.78 m toward its inside
 * face over 5.43 m, Jooste's 80° one 0.36 m toward its outside face over 2 m, as their sections have them. A
 * slanted wall's faces both lean by the first angle; a double-slanted one's inside face by the second. Null for
 * a wall of two thicknesses or no height.
 */
function slantedWallSection(w: ArchicadWall, height: number): Pt[] | null {
  const o = w.faces.outside * M;
  const i = w.faces.insideBegin * M;
  if (!(height > 0) || Math.abs(w.faces.insideEnd - w.faces.insideBegin) > 1e-6 || Math.abs(i - o) < 1e-6) return null;
  const inward = Math.sign(i - o);
  const lean = (t: number): number => (-height / Math.tan(t)) * inward;
  const di = lean(w.profileType === 2 ? w.slantBeta : w.slantAlpha);
  const dout = lean(w.slantAlpha);
  return [
    { x: o, y: 0 },
    { x: i, y: 0 },
    { x: i + di, y: height },
    { x: o + dout, y: height },
  ];
}

/** A profile's part's contour as a ring, its arcs drawn, mm: x from the wall's outside face, y up from its foot. */
const profileRing = (c: NonNullable<ArchicadWall["profileParts"]>[number]["contours"][number]): Pt[] =>
  contourWithArcs(c.points.map((q) => ({ x: q.x * M, y: q.y * M })), new Map(c.arcs.map((arc) => [arc.from, arc.angle])));

/**
 * The room a complex-profile wall's profile takes, metres: up from the wall's foot, and to the left of its reference line. It is
 * often not the wall's own height and thickness (a footing hangs below its wall's foot). null for any other wall.
 */
function profileRoom(w: ArchicadWall): { bottom: number; top: number; left: number; right: number } | null {
  if (w.structure !== "profile" || w.polygon) return null;
  const room = { bottom: Infinity, top: -Infinity, left: -Infinity, right: Infinity };
  for (const p of w.profileParts ?? [])
    for (const q of p.contours.length ? profileRing(p.contours[0]) : []) {
      const across = w.faces.outside + ((w.flipped ? -1 : 1) * q.x) / M;
      room.bottom = Math.min(room.bottom, q.y / M);
      room.top = Math.max(room.top, q.y / M);
      room.left = Math.max(room.left, across);
      room.right = Math.min(room.right, across);
    }
  return room.top > room.bottom && room.left > room.right ? room : null;
}

/**
 * The walls as their joints see them (wallJoints), in their order, metres. `foot` is how high a wall stands, null for one on
 * no story; a complex-profile wall joins others as its profile stands (profileRoom). A wall that takes no part is of group 0: a curved
 * or free-form one, one of two thicknesses, a module's own copy.
 */
export function jointWalls(walls: readonly ArchicadWall[], layers: readonly { index: number; intersectionGroup: number }[], levelOf: (floor: string) => number | undefined, foot: (w: ArchicadWall) => number | null): JointWall[] {
  const groups = new Map(layers.map((l) => [l.index, l.intersectionGroup]));
  return walls.map((w) => {
    const stands = foot(w);
    const profile = profileRoom(w);
    const bottom = (stands ?? 0) + (profile ? profile.bottom : 0);
    const top = (stands ?? 0) + (profile ? profile.top : wallTop(w, levelOf) - w.bottomOffset);
    // a leaning wall stands in the way of others by the furthest it reaches over its height, as Archicad has it (Jooste's front corner)
    const leaning = leans(w) ? slantedWallSection(w, (top - bottom) * M) : null;
    const joins = stands !== null && !w.polygon && !w.arcAngle && (!leans(w) || leaning !== null) && Math.abs(w.faces.insideBegin - w.faces.insideEnd) < 1e-6;
    const across = leaning ? leaning.map((p) => p.x / M) : profile ? [profile.left, profile.right] : [w.faces.outside, w.faces.insideBegin];
    return {
      begin: w.begin,
      end: w.end,
      left: Math.max(...across),
      right: Math.min(...across),
      bottom,
      top,
      group: joins ? (groups.get(w.layer) ?? 0) : 0,
      serial: w.serial,
      leans: leaning !== null,
    };
  });
}

/**
 * The walls stage of archicadBuilding, after archicadSetup: a straight, upright wall of one thickness is a wall (`walls`),
 * and the host its openings are cut in (`hosts`); any other wall is its bodies, added to `objects`; a hotlinked module's own
 * copies are left out (`moduleCopyWalls`). `setup` is archicadSetup's state.
 */
export function archicadWalls(r: ArchicadRead, setup: ArchicadSetup, objects: BuildingObject[]) {
  const { skip, approx, classified, storeyOf, elevation, categoryOf, typeOf, materialOfSurface, materialOfBuilding, paintOf, componentsOf, moduleFloors, buildingMaterials, composites } = setup;
  const a = r.attributes;
  const walls: Wall[] = [];
  const c = r.construction;
  // a wall whose top is linked to a story reaches that story's level (its stored height is stale)
  const levels = new Map([...a.stories, ...a.modules.flatMap((m) => m.stories)].map((s) => [s.guid, s.level]));
  const levelOf = (floor: string): number | undefined => levels.get(floor);
  /** where each wall's doors and windows go: along its reference line, then across to its centre */
  // (a straight wall that is a body, `body`: the object its doors and windows are cut out of, along its reference line)
  const hosts = new Map<string, { storey: number; category: number; wall?: number; body?: BodyWall; along: (d: number) => { p: Pt; dir: Pt }; centre: number; thickness: number }>();
  // a wall drawn as bodies: its body's object, its reference line from its begin (mm, a unit direction) and its
  // foot's height; `vertical` when it stands upright (not slanted), so an opening's frame is its own (see cutBodyWall)
  const bodyOf = (w: ArchicadWall, bottom: number, vertical: boolean): BodyWall | undefined => {
    const len = Math.hypot(w.end.x - w.begin.x, w.end.y - w.begin.y);
    return w.arcAngle || w.polygon || !len ? undefined : { object: objects.length - 1, start: { x: w.begin.x * M, y: w.begin.y * M }, u: { x: (w.end.x - w.begin.x) / len, y: (w.end.y - w.begin.y) / len }, bottom, vertical };
  };
  const moduleCopyWalls = new Set<string>();
  const joints = wallJoints(
    jointWalls(c.walls, a.layers, levelOf, (w) => {
      const storey = storeyOf(w.floor, w.story);
      return storey === null ? null : elevation(storey) / M + w.bottomOffset;
    }),
  );
  for (const [index, w] of c.walls.entries()) {
    const storey = storeyOf(w.floor, w.story);
    if (storey === null) {
      if (w.floor && moduleFloors.has(w.floor)) moduleCopyWalls.add(w.guid);
      continue;
    }
    const category = categoryOf(w.layer);
    const bottom = elevation(storey) + w.bottomOffset * M;
    const height = (wallTop(w, levelOf) - w.bottomOffset) * M;
    const element = {
      storey,
      category,
      name: w.id,
      type: typeOf(w.structure, w.buildingMaterial, w.composite),
      properties: { "Archicad Wall": [text("Element ID", w.id), length("Thickness", w.thickness), length("Height", height / M), length("Bottom Offset", w.bottomOffset), text("Structure", w.structure ?? "")], ...classified(w.guid) },
      // the outside face's own surface where it overrides, else its building material's
      material: w.surfaces[0].overridden ? materialOfSurface(w.surfaces[0].index) : w.structure === "basic" ? materialOfBuilding(w.buildingMaterial) : undefined,
    };
    const centre = ((w.faces.outside + (w.faces.insideBegin + w.faces.insideEnd) / 2) / 2) * M;
    const thickness = Math.abs(w.faces.insideBegin - w.faces.outside) * M || w.thickness * M;
    const host = { storey, category, along: alongWall(w), centre, thickness };
    const slanted = leans(w);
    const plain = !w.polygon && !w.arcAngle && !slanted && Math.abs(w.faces.insideBegin - w.faces.insideEnd) < 1e-6 && w.structure !== "profile";
    if (plain && height > 0 && thickness > 0) {
      const b = { x: w.begin.x * M, y: w.begin.y * M };
      const e = { x: w.end.x * M, y: w.end.y * M };
      const len = Math.hypot(e.x - b.x, e.y - b.y);
      if (len > 0) {
        const n = { x: -(e.y - b.y) / len, y: (e.x - b.x) / len };
        const ends = endsOf(joints[index], len);
        walls.push({
          ...element,
          start: { x: b.x + n.x * centre, y: b.y + n.y * centre },
          end: { x: e.x + n.x * centre, y: e.y + n.y * centre },
          thickness: round(thickness),
          bottom: round(bottom),
          height: round(height),
          components: componentsOf(w.structure, w.composite),
          ...(ends ? { ends } : {}),
        });
        hosts.set(w.guid, { ...host, wall: walls.length - 1 });
        continue;
      }
    }
    // a complex-profile wall: its own profile swept along its reference line (round its arc when curved),
    // each part in its building material's colour
    const swept = w.structure === "profile" && !w.polygon ? profileWallBodies(w, bottom, joints[index]) : null;
    if (swept?.length) {
      objects.push({ ...element, bodies: swept });
      setup.madeAs(w.guid, objects.length - 1);
      hosts.set(w.guid, { ...host, body: bodyOf(w, bottom, !slanted) });
      continue;
    }
    // a wall of no thickness that keeps no outline either (ten concrete walls of Graphisoft Japan's structural sample,
    // which its own IFC export leaves out too) has nothing to stand: it is counted, not made as a flat body
    if (w.thickness === 0 && w.endThickness === 0 && !w.polygon && !w.footprint) {
      skip("walls of no thickness");
      continue;
    }
    // any other wall: its outline standing from its foot to its top; a cached outline that has drifted off
    // the wall (a copy Archicad moved without redrawing it) is rebuilt from the reference line instead
    const outline = w.polygon ? rings(w.polygon) : w.footprint && footprintOnWall(w, w.footprint) ? rings(w.footprint) : wallOutline(w);
    if (!outline?.length || height <= 0) {
      skip("walls with no outline");
      continue;
    }
    // a slanted wall: its section (foot from its outside face to its inside one, each face leaning) along its line
    const leaning = slanted && !w.polygon ? slantedWallSection(w, height) : null;
    approx(w.polygon ? "polygonal walls are bodies, not walls" : w.arcAngle && !leaning ? "curved walls are bodies, not walls" : slanted && !leaning ? "slanted walls stand upright" : slanted ? "slanted walls are bodies, not walls" : w.structure === "profile" ? "profiled walls are their outline's height" : "walls of two thicknesses are bodies, not walls");
    // a side's own surface where it overrides; else its building material's (a composite's first skin's)
    const sideMaterial = w.structure === "composite" ? composites.get(w.composite)?.skins[0]?.buildingMaterial : w.buildingMaterial;
    const sideSurface = w.surfaces[0].overridden ? w.surfaces[0].index : materialOfSurface(buildingMaterials.get(sideMaterial ?? -1)?.surface) !== undefined ? buildingMaterials.get(sideMaterial ?? -1)?.surface : w.surfaces[0].index;
    const line: Vec[] = [
      [w.begin.x * M, w.begin.y * M, bottom],
      [w.end.x * M, w.end.y * M, bottom],
    ];
    const along = leaning ? (w.arcAngle ? arcPoints(line[0], line[1], w.arcAngle) : line) : [];
    const faces = leaning ? along.slice(1).flatMap((p, k) => memberSection(along[k], p, leaning, [])) : flatPrism(outline[0], outline.slice(1), bottom, bottom + height);
    objects.push({ ...element, bodies: [{ ...flatFaces(faces), ...paintOf(sideSurface) }] });
    setup.madeAs(w.guid, objects.length - 1);
    hosts.set(w.guid, { ...host, body: bodyOf(w, bottom, !slanted) });
  }

  /** A wall's joints as its model keeps them: mm, up from its foot; undefined for square ends, and where they would leave nothing between them. */
  function endsOf(cuts: [JointCut[], JointCut[]], len: number): [WallEndCut[], WallEndCut[]] | undefined {
    const foot = cuts[0][0]?.bottom ?? cuts[1][0]?.bottom;
    if (foot === undefined) return undefined;
    const mm = (list: JointCut[]): WallEndCut[] => list.map((c) => ({ bottom: round((c.bottom - foot) * M), top: round((c.top - foot) * M), left: round(c.left * M), right: round(c.right * M) }));
    const ends: [WallEndCut[], WallEndCut[]] = [mm(cuts[0]), mm(cuts[1])];
    return endsFit(len, ends) ? ends : undefined;
  }

  /**
   * Cuts the ends of a wall swept from `from` to `to` where other walls meet it: each corner of its faces at an end slides
   * along the wall, by how far across it stands between its profile's two sides. An end cut differently at different heights
   * takes the tallest of its cuts.
   */
  function cutSweep(faces: number[][], from: Vec, to: Vec, w: ArchicadWall, ends: [WallEndCut[], WallEndCut[]]): void {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const u = { x: (to[0] - from[0]) / len, y: (to[1] - from[1]) / len };
    const room = profileRoom(w);
    if (!room) return;
    const [l, r] = [room.left * M, room.right * M];
    const tallest = (list: WallEndCut[]): WallEndCut | undefined => list.reduce<WallEndCut | undefined>((most, c) => (!most || c.top - c.bottom > most.top - most.bottom ? c : most), undefined);
    const [begin, end] = [tallest(ends[0]), tallest(ends[1])];
    for (const f of faces)
      for (let i = 0; i + 2 < f.length; i += 3) {
        const [dx, dy] = [f[i] - from[0], f[i + 1] - from[1]];
        const along = dx * u.x + dy * u.y;
        const cut = Math.abs(along) < 0.01 ? begin : Math.abs(along - len) < 0.01 ? end : undefined;
        if (!cut) continue;
        const across = dy * u.x - dx * u.y;
        const slide = (cut.right + ((cut.left - cut.right) * (across - r)) / (l - r)) * (cut === begin ? 1 : -1);
        f[i] += u.x * slide;
        f[i + 1] += u.y * slide;
      }
  }

  /** A profile wall's bodies (ArchicadWall.profileParts), mm, its ends cut where other walls meet it; null when it has no profile or the profile has no area. */
  function profileWallBodies(w: ArchicadWall, bottom: number, joint: [JointCut[], JointCut[]]): Body[] | null {
    const parts = w.profileParts ?? [];
    if (!parts.some((p) => p.contours.length)) return null;
    // x from the outside face (Jooste's gable walls set it 0.115 m off their line), y up from the wall's foot
    const sign = w.flipped ? -1 : 1;
    const outside = w.faces.outside * M;
    const from: Vec = [w.begin.x * M, w.begin.y * M, bottom];
    const to: Vec = [w.end.x * M, w.end.y * M, bottom];
    if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 1e-6) return null;
    const line = w.arcAngle ? arcPoints(from, to, w.arcAngle) : [from, to];
    const ends = w.arcAngle ? undefined : endsOf(joint, Math.hypot(to[0] - from[0], to[1] - from[1]));
    const bodies: Body[] = [];
    for (const part of parts) {
      const rings = part.contours.map((c) =>
        cleanRing(profileRing(c).map((q) => ({ x: outside + sign * q.x, y: q.y }))),
      );
      if (!rings[0] || rings[0].length < 3) continue;
      const faces = line.slice(1).flatMap((p, k) => memberSection(line[k], p, rings[0], rings.slice(1)));
      if (ends) cutSweep(faces, from, to, w, ends);
      const surface = buildingMaterials.get(part.buildingMaterial)?.surface;
      if (faces.length) bodies.push({ ...flatFaces(faces), ...(materialOfSurface(surface) !== undefined ? paintOf(surface) : paintOf(w.surfaces[0].index)) });
    }
    return bodies.length ? bodies : null;
  }

  return { walls, hosts, moduleCopyWalls };
}

/** What archicadSlabs makes: the slabs, and where each slab's openings are measured from (its lowest vertex, mm). */
export interface SlabStage {
  slabs: Slab[];
  slabAt: Map<string, { slab: number; origin: Pt }>;
}

/**
 * The slabs stage of archicadBuilding, after archicadWalls: each slab on a story as a slab (its outline, holes, bottom,
 * thickness and material); `slabAt` gives each one's place and the corner its openings are measured from.
 */
export function archicadSlabs(r: ArchicadRead, setup: ArchicadSetup): SlabStage {
  const { skip, classified, storeyOf, elevation, categoryOf, typeOf, materialOfSurface, materialOfBuilding, componentsOf } = setup;
  const c = r.construction;
  const slabs: Slab[] = [];
  /** each slab's place in `slabs`, and the corner its openings are measured from (its lowest vertex id), mm */
  const slabAt = new Map<string, { slab: number; origin: Pt }>();
  for (const s of c.slabs) {
    const storey = storeyOf(s.floor, s.story);
    if (storey === null) continue;
    const outline = rings(s.outline);
    if (!outline.length || s.thickness <= 0) {
      skip("slabs with no outline");
      continue;
    }
    const top = elevation(storey) + s.top * M;
    const components = componentsOf(s.structure, s.composite);
    const own = s.structure === "basic" ? materialOfBuilding(s.buildingMaterial) : undefined;
    const material = s.surfaces.top.overridden ? materialOfSurface(s.surfaces.top.index) : own;
    // its edges and underside: their own surface where it overrides, else its building material's (a composite's thickest
    // skin's for the edges, its lowest skin's for the underside), given where they show another than its top
    const face = faceMaterial({ material, components });
    const other = (m: number | undefined): number | undefined => (m === face ? undefined : m);
    const sides = other(s.surfaces.side?.overridden ? materialOfSurface(s.surfaces.side.index) : components ? components.reduce((a, b) => (b.thickness > a.thickness ? b : a)).material : own);
    const underside = other(s.surfaces.bottom.overridden ? materialOfSurface(s.surfaces.bottom.index) : components ? components[components.length - 1].material : own);
    slabs.push({
      storey,
      category: categoryOf(s.layer),
      name: s.id,
      type: typeOf(s.structure, s.buildingMaterial, s.composite),
      properties: { "Archicad Slab": [text("Element ID", s.id), length("Thickness", s.thickness), length("Top", s.top), area("Area", outline)], ...classified(s.guid) },
      material,
      outline: outline[0],
      holes: outline.length > 1 ? outline.slice(1) : undefined,
      bottom: round(top - s.thickness * M),
      thickness: round(s.thickness * M),
      components,
      ...(sides !== undefined ? { sides } : {}),
      ...(underside !== undefined ? { underside } : {}),
    });
    const ids = s.outline.vertexIds[0] ?? [];
    const first = s.outline.contours[0][ids.length ? ids.indexOf(Math.min(...ids)) : 0];
    if (first) slabAt.set(s.guid, { slab: slabs.length - 1, origin: { x: first.x * M, y: first.y * M } });
  }
  return { slabs, slabAt };
}

/**
 * The openings stage of archicadBuilding, after archicadWalls and archicadSlabs: an opening's outline is cut into the wall
 * (`cutOuts`), slab or body it stands in, and the slabs are cut in place. The roofs' openings are returned by the roof's guid,
 * to be cut once the roofs are made (archicadRoofs).
 */
export function archicadOpenings(
  r: ArchicadRead,
  setup: ArchicadSetup,
  walls: ReturnType<typeof archicadWalls>["walls"],
  hosts: ReturnType<typeof archicadWalls>["hosts"],
  slabs: Slab[],
  slabAt: SlabStage["slabAt"],
  objects: BuildingObject[],
): Map<string, Vec[][]> {
  const { skip } = setup;
  const c = r.construction;
  const wallCuts = new Map<number, ClipPolygon[]>();
  const slabCuts = new Map<number, ClipPolygon[]>();
  /** An opening's outline (along the wall from its start, up from its foot) cut into wall k where they meet; false when they don't. */
  const cutIn = (k: number, ring: [number, number][]): boolean => {
    const w = walls[k];
    const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
    const kept = clipTo([ring], [[[0, 0], [len, 0], [len, w.height], [0, w.height]]]);
    if (kept.length) (wallCuts.get(k) ?? wallCuts.set(k, []).get(k)!).push(...kept);
    return kept.length > 0;
  };
  // the roofs' openings, as plan rings in mm (cut once the roofs are made, in the roof loop below)
  const roofOf = new Map(c.roofs.map((x) => [x.guid, x]));
  const roofCutters = new Map<string, Vec[][]>();
  /**
   * An opening cut through a straight wall drawn as bodies: its outline (x along the wall from its begin, z up from its
   * foot, metres) swept across the whole wall, through each of the wall's bodies. False when it can't be cut.
   */
  const cutBodyWall = (host: BodyWall, pts: { x: number; y: number; z: number }[]): boolean => {
    const body = objects[host.object];
    if (!body || !host.vertical) return false;
    // the wall's thickness across its line, from its bodies' own corners (a metre of margin either side)
    const n: Vec = [-host.u.y, host.u.x, 0];
    const across: number[] = [];
    for (const b of body.bodies)
      for (let i = 0; i + 2 < b.xyz.length; i += 3) across.push((b.xyz[i] - host.start.x) * n[0] + (b.xyz[i + 1] - host.start.y) * n[1]);
    if (!across.length) return false;
    const ring: Vec[] = pts.map((p): Vec => [host.start.x + host.u.x * p.x * M, host.start.y + host.u.y * p.x * M, host.bottom + p.z * M]);
    const prism = sweptRing(ring, n, Math.min(...across) - M, Math.max(...across) + M);
    const cut = prism && cutPrisms(body.bodies, [prism]);
    if (!cut) return false;
    objects[host.object] = { ...body, bodies: cut };
    return true;
  };
  for (const op of c.openings) {
    // a hotlinked module's own copy: its placed copies are the project's
    if (op.database && r.drafting.databases.get(op.database) === "hotlinkModule") continue;
    const pts = openingOutline(op);
    if (!pts) {
      skip("openings of no size");
      continue;
    }
    const wallHost = op.host ? hosts.get(op.host) : undefined;
    const slabHost = op.host ? slabAt.get(op.host) : undefined;
    const roof = op.host ? roofOf.get(op.host) : undefined;
    if (wallHost) {
      if (wallHost.wall === undefined) {
        if (!wallHost.body || !cutBodyWall(wallHost.body, pts)) skip("openings in walls drawn as bodies (not cut)");
        continue;
      }
      // in the wall's elevation: along its line from its start, up from its foot
      const w = walls[wallHost.wall];
      const ring = pts.map((p): [number, number] => [p.x * M, p.z * M]);
      let cut = cutIn(wallHost.wall, ring);
      if (!cut) {
        // past its wall's ends: a wall split after the opening was placed keeps it on the first part, so
        // it is cut in the wall in line with it that it stands on (on the same story)
        const u = unitAlong(w);
        const mid = ring.reduce((a, [x]) => a + x, 0) / ring.length;
        const at = { x: w.start.x + u.x * mid, y: w.start.y + u.y * mid };
        for (let j = 0; j < walls.length && !cut; j++) {
          const w2 = walls[j];
          if (j === wallHost.wall || w2.storey !== w.storey) continue;
          const u2 = unitAlong(w2);
          if (Math.abs(u.x * u2.y - u.y * u2.x) > 1e-3) continue;
          const off = (at.x - w2.start.x) * -u2.y + (at.y - w2.start.y) * u2.x;
          // (centre lines of walls in line may be a thickness apart: one drawn the other way has its faces on the reference line's other side)
          if (Math.abs(off) > Math.max(w.thickness, w2.thickness) + 1) continue;
          const same = u.x * u2.x + u.y * u2.y > 0 ? 1 : -1;
          const shift = (w.start.x - w2.start.x) * u2.x + (w.start.y - w2.start.y) * u2.y;
          cut = cutIn(j, ring.map(([x, z]): [number, number] => [shift + same * x, z + w.bottom - w2.bottom]));
        }
      }
      // an opening clear of every wall's ends cuts nothing, as in Archicad: Recreation Center's 20 and
      // S-Office's 33 (pipe holes of 4 to 9 cm left up to 2.7 m past walls shortened since) show uncut there too
    } else if (slabHost) {
      const ring = pts.map((p): [number, number] => [slabHost.origin.x + p.x * M, slabHost.origin.y + p.y * M]);
      (slabCuts.get(slabHost.slab) ?? slabCuts.set(slabHost.slab, []).get(slabHost.slab)!).push([ring]);
    } else if (roof) {
      // a flat roof's opening is in its plan from the roof's lowest-numbered corner, as a slab's is (a sloped roof's
      // plane is not read yet, so its openings stay uncut)
      const corner = roof.slope === 0 ? lowestCorner(roof.outline) : null;
      if (!corner) skip("openings in elements other than walls and slabs (not cut)");
      else (roofCutters.get(roof.guid) ?? roofCutters.set(roof.guid, []).get(roof.guid)!).push(pts.map((p): Vec => [corner.x + p.x * M, corner.y + p.y * M, 0]));
    } else skip("openings in elements other than walls and slabs (not cut)");
  }
  for (const [k, cuts] of wallCuts) {
    // overlapping openings are one hole
    const holes = unionOf(cuts).map((poly) => open(poly[0]));
    if (holes.length) walls[k].cutOuts = [...(walls[k].cutOuts ?? []), ...holes];
  }
  for (const [k, cuts] of slabCuts) {
    const slab = slabs[k];
    const whole: ClipPolygon = [closed(slab.outline), ...(slab.holes ?? []).map(closed)];
    let left: MultiPolygon;
    try {
      left = polygonClipping.difference(whole, ...cuts);
    } catch {
      skip("openings that couldn't be cut", cuts.length);
      continue;
    }
    const pieces = left.map((poly) => poly.map(open)).filter((poly) => poly[0].length >= 3);
    if (!pieces.length) continue;
    // a slab its openings cut in two is two slabs
    pieces.forEach((poly, j) => {
      const piece = { ...slab, outline: poly[0], holes: poly.length > 1 ? poly.slice(1) : undefined };
      if (j === 0) slabs[k] = piece;
      else slabs.push(piece);
    });
  }
  return roofCutters;
}

/** A floor's piece smaller than this (mm²) is what rounding leaves of one, and is dropped. */
const CRUMB = 100;

/**
 * The floors' edges in the walls' faces, after archicadObjects (whose doors and windows leave a wall open) and before the
 * solid element operations: a floor's skin stops at the wall's skins of a higher intersection priority where it runs out in
 * the wall's face, as Archicad draws it (slabEdges.ts), and the wall's face shows whole. The slabs are cut in place; a floor
 * whose heights are cut differently becomes a slab for each. What the wall would leave nothing of stays, and so does what an
 * opening cut off a floor.
 */
export function archicadSlabEdges(
  r: ArchicadRead,
  setup: ArchicadSetup,
  walls: readonly Wall[],
  hosts: ReturnType<typeof archicadWalls>["hosts"],
  slabs: Slab[],
  slabAt: SlabStage["slabAt"],
  openings: readonly Opening[],
): void {
  const { buildingMaterials, composites, categories } = setup;
  const c = r.construction;
  const groups = new Map(r.attributes.layers.map((l) => [l.index, l.intersectionGroup]));
  const priorityOf = (index: number): number => buildingMaterials.get(index)?.priority ?? 0;
  const gaps = new Map<number, EdgeWall["gaps"][number][]>();
  const openAt = (k: number, along: readonly number[], bottom: number, top: number): void => {
    (gaps.get(k) ?? gaps.set(k, []).get(k)!).push({ from: Math.min(...along), to: Math.max(...along), bottom, top });
  };
  for (const o of openings) {
    if (o.wall === undefined || !walls[o.wall]) continue;
    const w = walls[o.wall];
    const u = unitAlong(w);
    const at = (o.at.x - w.start.x) * u.x + (o.at.y - w.start.y) * u.y;
    openAt(o.wall, [at - o.width / 2, at + o.width / 2], o.sill, o.sill + o.height);
  }
  walls.forEach((w, k) => {
    for (const hole of w.cutOuts ?? []) {
      const ys = hole.map((p) => p.y);
      openAt(k, hole.map((p) => p.x), w.bottom + Math.min(...ys), w.bottom + Math.max(...ys));
    }
  });
  const standing: EdgeWall[] = [];
  for (const w of c.walls) {
    const k = hosts.get(w.guid)?.wall;
    const wall = k === undefined ? undefined : walls[k];
    // (a wall that starts hidden would leave its floors short with nothing there to see)
    if (!wall || categories[wall.category]?.hidden) continue;
    const { start, end, thickness, bottom, height, ends } = wall;
    const skins =
      w.structure === "composite" ? (composites.get(w.composite)?.skins ?? []).map((s) => ({ priority: priorityOf(s.buildingMaterial), thickness: s.thickness * M })) : [{ priority: priorityOf(w.buildingMaterial), thickness }];
    // a composite's skins are kept from the wall's outside face
    if (w.faces.outside < w.faces.insideBegin) skins.reverse();
    standing.push({ start, end, thickness, bottom, top: bottom + height, ends, group: groups.get(w.layer) ?? 0, skins, gaps: gaps.get(k!) ?? [] });
  }
  // an element cut by a solid operation or trimmed to a roof is cut as one solid, so it isn't split by height
  const oneSolid = new Set([...(r.solidOperations?.operations ?? []).flatMap((o) => [o.target, o.operator]), ...(r.solidOperations?.trims ?? []).map((t) => t.target)]);
  for (const s of c.slabs) {
    const k = slabAt.get(s.guid)?.slab;
    if (k === undefined) continue;
    const slab = slabs[k];
    let skins =
      s.structure === "composite"
        ? (composites.get(s.composite)?.skins ?? []).map((x) => ({ priority: priorityOf(x.buildingMaterial), thickness: x.thickness * M }))
        : [{ priority: priorityOf(s.buildingMaterial), thickness: slab.thickness }];
    if (oneSolid.has(s.guid)) skins = [{ priority: skins.reduce((most, x) => Math.max(most, x.priority), 0), thickness: slab.thickness }];
    const floor = { outline: slab.outline, holes: slab.holes ?? [], bottom: slab.bottom, top: slab.bottom + slab.thickness, group: groups.get(s.layer) ?? 0 };
    let bands = floorBands(floor, skins, standing);
    if (oneSolid.has(s.guid)) bands = [{ bottom: floor.bottom, top: floor.top, strips: bands.every((b) => b.strips.length) ? bands[0]!.strips : [] }];
    if (!bands.some((b) => b.strips.length)) continue;
    // what is left of each band, and the bands next to each other that are left the same
    const parts: { bottom: number; top: number; key: string; pieces: Pt[][][] | null }[] = [];
    for (const band of bands) {
      let pieces: Pt[][][] | null = null;
      if (band.strips.length) {
        try {
          const left = polygonClipping.difference([closed(slab.outline), ...(slab.holes ?? []).map(closed)], ...band.strips.map((ring): ClipPolygon => [closed(ring)]));
          pieces = left.map((poly) => poly.map((ring) => cleanRing(open(ring)))).filter((poly) => poly[0]!.length >= 3 && Math.abs(area2(poly[0]!)) > 2 * CRUMB);
          // (a band the wall would leave nothing of stays whole)
          if (!pieces.length) pieces = null;
        } catch {
          pieces = null;
        }
      }
      const key = JSON.stringify(pieces);
      const last = parts[parts.length - 1];
      if (last && last.key === key) last.bottom = band.bottom;
      else parts.push({ bottom: band.bottom, top: band.top, key, pieces });
    }
    let first = true;
    for (const part of parts) {
      const layer = parts.length > 1 ? slabBand(setup, s, slab, part.bottom, part.top) : slab;
      const pieces = part.pieces ?? [[slab.outline, ...(slab.holes ?? [])]];
      // cut in two, it is two slabs
      for (const poly of pieces) {
        const piece = part.pieces ? { ...layer, outline: poly[0]!, holes: poly.length > 1 ? poly.slice(1) : undefined } : layer;
        if (first) slabs[k] = piece;
        else slabs.push(piece);
        first = false;
      }
    }
  }
}

/** The part of a floor between two heights, as a slab of its own: the skins there, and the surfaces its faces show. */
function slabBand(setup: ArchicadSetup, s: ArchicadSlab, slab: Slab, bottom: number, top: number): Slab {
  const { materialOfSurface, materialOfBuilding } = setup;
  const slabTop = slab.bottom + slab.thickness;
  const [atTop, atBottom] = [top > slabTop - 1, bottom < slab.bottom + 1];
  let at = slabTop;
  const components = slab.components?.flatMap((c) => {
    const [high, low] = [at, (at -= c.thickness)];
    const thickness = round(Math.min(high, top) - Math.max(low, bottom));
    return thickness > 0.5 ? [{ ...c, thickness }] : [];
  });
  const own = s.structure === "basic" ? materialOfBuilding(s.buildingMaterial) : undefined;
  const material = atTop ? slab.material : own;
  const face = faceMaterial({ material, components });
  const other = (m: number | undefined): number | undefined => (m === face ? undefined : m);
  const sides = other(s.surfaces.side?.overridden ? materialOfSurface(s.surfaces.side.index) : components?.length ? components.reduce((a, b) => (b.thickness > a.thickness ? b : a)).material : own);
  const underside = other(atBottom ? (slab.underside ?? faceMaterial(slab)) : components?.length ? components[components.length - 1]!.material : own);
  const { sides: _s, underside: _u, ...rest } = slab;
  return { ...rest, material, components, bottom: round(bottom), thickness: round(top - bottom), ...(sides !== undefined ? { sides } : {}), ...(underside !== undefined ? { underside } : {}) };
}

/**
 * The roofs stage of archicadBuilding, after archicadOpenings: each roof is a body (its underside rising from its pivot
 * line, cut by its openings), added to `objects`, and its outline is drawn through `drawOutline`.
 */
export function archicadRoofs(
  r: ArchicadRead,
  setup: ArchicadSetup,
  objects: BuildingObject[],
  roofCutters: Map<string, Vec[][]>,
  drawOutline: (storey: number, category: number, shape: NewShape) => void,
): void {
  const { skip, approx, storeyOf, elevation, categoryOf, typeOf, classified, topPaint, materialOfSurface, materialOfBuilding } = setup;
  const c = r.construction;
  for (const roof of c.roofs) {
    const storey = storeyOf(roof.floor, roof.story);
    if (storey === null) continue;
    const outline = rings(roof.outline);
    const b = { x: roof.pivot.begin.x * M, y: roof.pivot.begin.y * M };
    const e = { x: roof.pivot.end.x * M, y: roof.pivot.end.y * M };
    const len = Math.hypot(e.x - b.x, e.y - b.y);
    if (!outline.length || !len || roof.thickness < 0) {
      skip("roofs with no outline");
      continue;
    }
    // the underside rises from the pivot line on the roof's side of it
    const n = { x: (-(e.y - b.y) / len) * roof.side, y: ((e.x - b.x) / len) * roof.side };
    const rise = Math.tan(roof.slope);
    const pivot = elevation(storey) + roof.level * M;
    const under = (p: Pt): number => pivot + rise * ((p.x - b.x) * n.x + (p.y - b.y) * n.y);
    // a roof of no thickness (a plane the project keeps as a roof) is a millimetre thick
    if (roof.thickness === 0) approx("roofs of no thickness are 1 mm thick");
    const depth = (Math.max(roof.thickness * M, 1)) / Math.cos(roof.slope);
    const category = categoryOf(roof.layer);
    const faces = prismFaces(outline[0], outline.slice(1), under, (p) => under(p) + depth);
    // its openings (a skylight's shaft) are taken out through the whole roof, as a slab's are through its thickness
    const cutters = roofCutters.get(roof.guid);
    let bodies: Body[] = [{ ...flatFaces(faces), ...topPaint(roof) }];
    if (cutters?.length) {
      const heights = faces.flatMap((f) => f.filter((_, i) => i % 3 === 2));
      const [lo, hi] = [Math.min(...heights), Math.max(...heights)];
      const prisms = cutters.map((ring) => sweptRing(ring, [0, 0, 1], lo - M, hi + M)).filter((p): p is number[] => p !== null);
      const cut = prisms.length === cutters.length ? cutPrisms(bodies, prisms) : null;
      if (cut) bodies = cut;
      else skip("openings in elements other than walls and slabs (not cut)", cutters.length);
    }
    objects.push({
      storey,
      category,
      name: roof.id,
      type: typeOf(roof.structure, roof.buildingMaterial, roof.composite),
      properties: { "Archicad Roof": [text("Element ID", roof.id), length("Thickness", roof.thickness), angle("Slope", roof.slope), length("Pivot Height", roof.level)], ...classified(roof.guid) },
      material: roof.surfaces[0].overridden ? materialOfSurface(roof.surfaces[0].index) : roof.structure === "basic" ? materialOfBuilding(roof.buildingMaterial) : undefined,
      bodies,
    });
    setup.madeAs(roof.guid, objects.length - 1);
    drawOutline(storey, category, { kind: "polygon", points: outline[0], closed: true });
  }
}

/**
 * The meshes and morphs of archicadBuilding, after archicadRoofs: a mesh is its terrain's faces, and a morph a body per
 * surface (or its edges as lines), each added to `objects`. Returns the meshes whose two surfaces differ and whose side
 * surface paints (splitMeshSurfaces' list).
 */
export function archicadMeshesMorphs(r: ArchicadRead, setup: ArchicadSetup, objects: BuildingObject[]): MeshSurfaces[] {
  const { skip, approx, storeyOf, elevation, categoryOf, classified, paintOf, surfaceOfBuilding } = setup;
  const c = r.construction;
  const meshSurfaces: MeshSurfaces[] = [];
  for (const m of c.meshes) {
    const storey = storeyOf(m.floor, m.story);
    if (storey === null) continue;
    const level = elevation(storey) + m.level * M;
    const outline = m.outline.map((ring) => ring.map((p): Vec => [p.x * M, p.y * M, level + p.z * M]));
    const faces = terrainFaces(
      outline,
      m.points.map((p): Vec => [p.x * M, p.y * M, level + p.z * M]),
      level - m.skirt * M,
      // Archicad's own triangles of the top, where its cache gives triangles that tile the outline
      m.cacheTriangles?.map((t) => t.map((p): Vec => [p.x * M, p.y * M, level + p.z * M]) as [Vec, Vec, Vec]),
    );
    if (!faces.length) {
      skip("meshes with no outline");
      continue;
    }
    const [top, sideSurface] = m.surfaces.map((s, k) => (m.overridden?.[k] === false ? (surfaceOfBuilding(m.buildingMaterial) ?? s) : s));
    objects.push({
      storey,
      category: categoryOf(m.layer),
      name: m.id,
      type: "Mesh",
      properties: { "Archicad Mesh": [text("Element ID", m.id), length("Level", m.level), length("Skirt", m.skirt)], ...classified(m.guid) },
      bodies: [{ ...flatFaces(faces), ...paintOf(top) }],
    });
    setup.madeAs(m.guid, objects.length - 1);
    const side = paintOf(sideSurface);
    if (top !== sideSurface && Object.keys(side).length) meshSurfaces.push({ object: objects.length - 1, top: paintOf(top), side });
  }

  for (const m of c.morphs) {
    const storey = storeyOf(m.floor, m.story);
    if (storey === null) continue;
    const z0 = elevation(storey);
    // a body per surface
    const bySurfaceFaces = new Map<number, number[][]>();
    const p = m.positions;
    for (let t = 0; t < m.triangles.length; t += 3) {
      const face: number[] = [];
      for (const v of [m.triangles[t], m.triangles[t + 1], m.triangles[t + 2]]) face.push(p[3 * v] * M, p[3 * v + 1] * M, z0 + p[3 * v + 2] * M);
      const s = m.triangleSurfaces[t / 3] ?? -1;
      (bySurfaceFaces.get(s) ?? bySurfaceFaces.set(s, []).get(s)!).push(face);
    }
    if (!bySurfaceFaces.size) {
      // a morph of edges only (Jooste's section outlines): its edges as 3D polygons
      const lines = edgeChains(m.edges).map((chain) => ({
        points: chain.points.flatMap((v) => [p[3 * v] * M, p[3 * v + 1] * M, z0 + p[3 * v + 2] * M]),
        closed: chain.closed,
      }));
      if (!lines.length) {
        skip("morphs with no body");
        continue;
      }
      objects.push({ storey, category: categoryOf(m.layer), name: m.id, type: "Morph", properties: { "Archicad Morph": [text("Element ID", m.id)], ...classified(m.guid) }, bodies: [], lines });
      continue;
    }
    if (m.failedPolygons) approx("some morph faces couldn't be read");
    objects.push({
      storey,
      category: categoryOf(m.layer),
      name: m.id,
      type: "Morph",
      properties: { "Archicad Morph": [text("Element ID", m.id)], ...classified(m.guid) },
      bodies: [...bySurfaceFaces].map(([s, faces]) => ({ ...flatFaces(faces), ...paintOf(s >= 0 ? s : surfaceOfBuilding(m.buildingMaterial)) })),
    });
    setup.madeAs(m.guid, objects.length - 1);
  }
  return meshSurfaces;
}

/** A mesh made by archicadMeshesMorphs whose two surfaces differ: its object's index, and each surface's paint. */
export interface MeshSurfaces {
  object: number;
  top: Pick<Body, "color" | "material">;
  side: Pick<Body, "color" | "material">;
}

/**
 * The meshes' surfaces, after the solid element operations (which cut a mesh's closed bodies, so the split can't come
 * before them): each body's faces that look up are a body painted with the top surface, the others a body painted with
 * the side surface, the top first. A body with faces on one side only stays one body (painted top when it looks up,
 * side when it doesn't).
 */
export function splitMeshSurfaces(objects: BuildingObject[], meshes: readonly MeshSurfaces[]): void {
  for (const { object, top, side } of meshes) {
    const o = objects[object]!;
    const bodies: Body[] = [];
    for (const b of o.bodies) {
      const faces = facesOf(b);
      const up = faces.filter((f) => faceUp(f));
      const down = faces.filter((f) => !faceUp(f));
      if (!down.length) bodies.push(b);
      else if (!up.length) bodies.push({ ...flatFaces(down), ...side });
      else bodies.push({ ...flatFaces(up), ...top }, { ...flatFaces(down), ...side });
    }
    objects[object] = { ...o, bodies };
  }
}

/**
 * The shells of archicadBuilding, after the meshes and morphs and before the beams: a revolved shell on a story is a body
 * of its profile turned about its axis; an extruded or ruled one, or one on no story, is skipped.
 */
export function archicadShells(r: ArchicadRead, setup: ArchicadSetup, objects: BuildingObject[]): void {
  const { skip, approx, storeyOf, elevation, categoryOf, typeOf, classified, materialOfSurface, materialOfBuilding, topPaint } = setup;
  for (const sh of r.construction.shells) {
    const storey = storeyOf(sh.floor, sh.story);
    const faces = storey === null ? null : revolvedFaces(sh, elevation(storey));
    if (storey === null || !faces?.length) {
      skip("shells (only revolved ones are read)");
      continue;
    }
    if (sh.revolved && !sh.revolved.closed) approx("open shell profiles are revolved as thin surfaces");
    objects.push({
      storey,
      category: categoryOf(sh.layer),
      name: sh.id,
      type: typeOf(sh.structure, sh.buildingMaterial, sh.composite),
      properties: { "Archicad Shell": [text("Element ID", sh.id), length("Thickness", sh.thickness)], ...classified(sh.guid) },
      material: sh.surfaces[0].overridden ? materialOfSurface(sh.surfaces[0].index) : sh.structure === "basic" ? materialOfBuilding(sh.buildingMaterial) : undefined,
      bodies: [{ ...flatFaces(faces), ...topPaint(sh) }],
    });
    setup.madeAs(sh.guid, objects.length - 1);
  }
}

/** The draw of the stages after the walls: a drawing item, as archicadBuilding's `draw` makes it. */
export type DrawFn = (storey: number, category: number, shape: NewShape, attrs?: Partial<Attributes>) => void;

/** The attributes of a plan outline (archicadBuilding's outlineAttrs). */
const OUTLINE_ATTRS: Partial<Attributes> = { fillPattern: 0 };

/**
 * The beams and columns of archicadBuilding, after the shells: a beam is a body of its section along its centre line (a
 * curved one along its arc), a column a body along its axis (a leaning one along its cache's axis), and a column's
 * section is drawn in plan through `draw`.
 */
export function archicadBeamsColumns(r: ArchicadRead, setup: ArchicadSetup, objects: BuildingObject[], draw: DrawFn): void {
  const { skip, approx, storeyOf, elevation, categoryOf, classified, byFloor, paintOf, materialOfSurface, materialOfBuilding, buildingMaterials } = setup;
  const st = r.structure;
  const profiles = new Map(r.attributes.profiles.map((p) => [p.index, p]));
  /**
   * a member's bodies: its section along `from` → `to`, a complex profile part by part in their materials, its own origin on
   * that line and its x the way `across` (1 or −1) says; a profile not in the file is the see-through box of its bounds
   */
  const memberBodies = (from: Vec, to: Vec, seg: (typeof st.beams)[number]["segments"][number] | undefined, turnBy: number, across: number): Body[] | null => {
    const section = seg?.section ?? null;
    // the segment's own surface where it overrides, else its materials'
    const own = materialOfSurface(seg?.surface) !== undefined ? paintOf(seg?.surface) : null;
    const paint = own ?? paintOf(buildingMaterials.get(seg?.material ?? -1)?.surface);
    if (section?.kind === "profile") {
      // the segment's own copy of its profile, as the element has it (stretched where the profile stretches,
      // there when the project no longer has the profile), else the project's
      const profile = section.parts.length ? { parts: section.parts } : section.profile !== null ? profiles.get(section.profile) : undefined;
      const parts = profile?.parts.map((part) => part.contours.map((c) => contourWithArcs(c.points.map((p) => ({ x: p.x * M, y: p.y * M })), new Map(c.arcs.map((arc) => [arc.from, arc.angle]))))) ?? [];
      if (parts.some((rings) => rings.some((ring) => ring.length))) {
        const bodies = parts
          .map((rings, k): Body => {
            const moved = rings.map((ring) => cleanRing(ring.map((p) => ({ x: p.x * across, y: p.y }))));
            return { ...flatFaces(memberSection(from, to, moved[0] ?? [], moved.slice(1), turnBy)), ...(own ?? paintOf(buildingMaterials.get(profile!.parts[k].buildingMaterial)?.surface)) };
          })
          .filter((b) => faceCount(b) > 0);
        if (bodies.length) return bodies;
      }
    }
    const body = memberBody(from, to, section, seg?.bounds ?? null, turnBy);
    return body ? [body.box ? { ...body, color: undefined } : { ...body, ...paint }] : null;
  };
  for (const b of st.beams) {
    const storey = storeyOf(b.floor, b.story);
    if (storey === null) continue;
    const z0 = elevation(storey);
    const seg = b.segments[0];
    const section = seg?.section;
    // the section's middle line: from Archicad's cache, else the reference line moved by the anchor
    let from: Vec;
    let to: Vec;
    if (b.axis) {
      from = [b.axis.begin.x * M, b.axis.begin.y * M, z0 + b.axis.begin.z * M];
      to = [b.axis.end.x * M, b.axis.end.y * M, z0 + b.axis.end.z * M];
    } else {
      const middle = anchorMiddle(section ?? null, b.anchor, b.mirrored);
      const z = z0 + (b.level + middle.y) * M;
      const d = { x: b.end.x - b.begin.x, y: b.end.y - b.begin.y };
      const len = Math.hypot(d.x, d.y);
      const right = len ? { x: (d.y / len) * middle.x, y: (-d.x / len) * middle.x } : { x: 0, y: 0 };
      from = [(b.begin.x + right.x) * M, (b.begin.y + right.y) * M, z];
      to = [(b.end.x + right.x) * M, (b.end.y + right.y) * M, z + Math.tan(b.slant) * len * M];
    }
    // a curved beam: its centre line along the arc (counter-clockwise from begin to end where the angle is
    // positive, as a curved wall's; S-Office's chained ones meet tangent so), in pieces of at most 5°
    const along = b.arc ? arcPoints(from, to, b.arc) : [from, to];
    const pieces = along.slice(1).map((p, k) => memberBodies(along[k], p, seg, 0, b.mirrored ? 1 : -1)); // the member's own x is to the left of the line
    const bodies = pieces.every(Boolean) ? pieces.flatMap((x) => x!) : null;
    if (!bodies) {
      skip("beams with no section");
      continue;
    }
    objects.push({
      storey,
      category: categoryOf(b.layer),
      name: b.id,
      type: sectionName(section ?? null),
      properties: { "Archicad Beam": [text("Element ID", b.id), length("Level", b.level), angle("Slant", b.slant)], ...classified(b.guid) },
      material: section?.kind === "profile" ? undefined : materialOfBuilding(seg?.material),
      bodies,
    });
    setup.madeAs(b.guid, objects.length - 1);
  }

  for (const col of st.columns) {
    const storey = storeyOf(col.floor, col.story);
    if (storey === null) continue;
    const bottom = elevation(storey) + col.bottomOffset * M;
    const topStorey = col.topFloor ? byFloor.get(col.topFloor) : undefined;
    const height =
      col.height !== null ? col.height * M : topStorey !== undefined ? elevation(topStorey) + col.topOffset * M - bottom : col.storedHeight * M;
    const seg = col.segments[0];
    const section = seg?.section ?? null;
    // A column that leans runs along its axis as Archicad last drew it (the 3D cache): its slant angle alone
    // doesn't say (Recreation's upright posts keep 50°), and the lean's direction follows its rotation.
    const ax = col.axis;
    // its section's middle in plan: the cache's, else the origin moved by the anchor
    const middle = anchorMiddle(section, col.anchor, col.mirrored);
    const [cos, sin] = [Math.cos(col.rotation), Math.sin(col.rotation)];
    const o = ax ? { x: ax.begin.x * M, y: ax.begin.y * M } : { x: (col.origin.x + middle.x * cos - middle.y * sin) * M, y: (col.origin.y + middle.x * sin + middle.y * cos) * M };
    const leans = ax !== null && Math.hypot(ax.end.x - ax.begin.x, ax.end.y - ax.begin.y) > 1e-3;
    if (!ax && col.slant && Math.abs(col.slant - Math.PI / 2) > 1e-6) approx("slanted columns with no 3D of their own stand upright");
    const from: Vec = leans ? [ax.begin.x * M, ax.begin.y * M, elevation(storey) + ax.begin.z * M] : [o.x, o.y, bottom];
    const to: Vec = leans ? [ax.end.x * M, ax.end.y * M, elevation(storey) + ax.end.z * M] : [o.x, o.y, bottom + height];
    // a leaning member's section frame starts square to its lean (memberFrame), an upright one's at plan x
    const turn = leans ? col.rotation - Math.atan2(ax.end.x - ax.begin.x, -(ax.end.y - ax.begin.y)) : col.rotation;
    const bodies = height > 0 ? memberBodies(from, to, seg, turn, col.mirrored ? -1 : 1) : null;
    if (!bodies) {
      skip("columns with no section");
      continue;
    }
    const category = categoryOf(col.layer);
    objects.push({
      storey,
      category,
      name: col.id,
      type: sectionName(section),
      properties: { "Archicad Column": [text("Element ID", col.id), length("Height", height / M), length("Bottom Offset", col.bottomOffset)], ...classified(col.guid) },
      material: section?.kind === "profile" ? undefined : materialOfBuilding(seg?.material),
      bodies,
    });
    setup.madeAs(col.guid, objects.length - 1);
    // its section in plan
    const plan = sectionOutline(section, seg?.bounds ?? null, o, col.rotation);
    if (plan) draw(storey, category, { kind: "polygon", points: plan, closed: true }, OUTLINE_ATTRS);
  }
}


/**
 * The stairs and railings of archicadBuilding in plan, after the beams and columns: a stair's step lines, outline and walking
 * line, a railing's reference line; the number of stairs drawn is returned for archicadBuilding's note.
 */
export function archicadStairsRailings(r: ArchicadRead, setup: ArchicadSetup, draw: DrawFn): { stairsDrawn: number } {
  const { skip, approx, storeyOf, categoryOf } = setup;
  const st = r.structure;


  let stairsDrawn = 0;
  for (const s of st.stairs) {
    const storey = storeyOf(s.floor, s.story);
    if (storey === null) continue;
    if (!s.placement || !s.stepLines.length) {
      skip("stairs with no step lines");
      continue;
    }
    const place = placer(s.placement);
    const category = categoryOf(s.layer);
    for (const l of s.stepLines) draw(storey, category, { kind: "line", a: place(l.a), b: place(l.b) });
    if (s.outline.length >= 3) draw(storey, category, { kind: "polygon", points: s.outline.map(place), closed: true }, OUTLINE_ATTRS);
    if (s.walkingLine.length >= 2) draw(storey, category, { kind: "polygon", points: s.walkingLine.map(place), closed: false }, OUTLINE_ATTRS);
    stairsDrawn++;
  }


  let railingsDrawn = 0;
  for (const rl of st.railings) {
    const storey = storeyOf(rl.floor, rl.story);
    if (storey === null) continue;
    const nodes = rl.nodes.filter((p) => p !== null);
    if (nodes.length < 2) {
      skip("railings with no reference line");
      continue;
    }
    const place = rl.placement ? placer(rl.placement) : (p: { x: number; y: number }): Pt => ({ x: p.x * M, y: p.y * M });
    draw(storey, categoryOf(rl.layer), { kind: "polygon", points: nodes.map(place), closed: false });
    railingsDrawn++;
  }
  if (railingsDrawn) approx("railings are their reference lines in plan, their rails, posts and panels at the heights the file gives (1 m where it gives none)");
  return { stairsDrawn };
}


/** A curtain wall's segment, as the structure read gives it. */
type CurtainSegment = ArchicadRead["structure"]["curtainWalls"][number]["segments"][number];

/**
 * The curtain walls of archicadBuilding, after the parts' runs are set up: each one's frames as boxes, its panels as slabs of
 * their part's outline and thickness (a sheet where those aren't known), in their parts' surfaces. `ownParts` holds the library
 * part of each frame and panel. A frame with no part and no body is an invisible one and a panel with no part an empty one:
 * Archicad draws neither (no stored view that is up to date shows any of the 4,800 in six public projects), and such a frame's
 * stored section is only a default. An Archicad 21 file's parts aren't read, so its panels stay.
 * A panel its own library part makes is `ownPanel`'s (the caller runs that part); the parts of the panels drawn either way are returned (`panelPartsDrawn`).
 */
export function archicadCurtainWalls(
  r: ArchicadRead,
  setup: ArchicadSetup,
  objects: BuildingObject[],
  ownParts: ReadonlyMap<string, PlacedObject>,
  ownPanel: (own: PlacedObject, corners: readonly { x: number; y: number; z: number }[] | null, seg: CurtainSegment | undefined, flipped: boolean, storey: number) => BuildingObject | null,
): Set<string> {
  const { skip, approx, storeyOf, categoryOf, classified, paintOf, surfaceOfBuilding } = setup;
  const st = r.structure;
  const panelPartsDrawn = new Set<string>();
  /** a part's surface where its flag says it overrides, else its building material's, else `plain` */
  const paintOfPart = (part: PlacedObject | undefined, flag: string, surface: string, material: string, plain: Rgb): Pick<Body, "color" | "material"> => {
    if (!part) return { color: plain };
    const overrides = part.params.find((p) => p.name === flag)?.value === true;
    const p = paintOf(overrides ? surfaceParam(part.params, surface) : surfaceOfBuilding(surfaceParam(part.params, material)));
    return p.color ? p : { color: plain };
  };
  /** faces by the paint they are in, in the order first met */
  type Painted = { paint: Pick<Body, "color" | "material">; faces: number[][] }[];
  const paintIn = (list: Painted, paint: Pick<Body, "color" | "material">): number[][] => {
    let at = list.find((q) => q.paint.material === paint.material);
    if (!at) list.push((at = { paint, faces: [] }));
    return at.faces;
  };
  for (const cw of st.curtainWalls) {
    const storey = storeyOf(cw.floor, cw.story);
    if (storey === null) continue;
    const segments = new Map(cw.segments.map((s) => [s.guid, s]));
    // frames' and panels' z are absolute (their segments' are above the story)
    const at = (p: { x: number; y: number; z: number }): Vec => [p.x * M, p.y * M, p.z * M];
    const frames: Painted = [];
    for (const f of cw.frames) {
      const part = ownParts.get(f.guid);
      if (!part && !f.boundsOfBody) continue;
      const paint = paintOfPart(part, "bOverrideSurface", "matFrame", "ac_CWFrameBuildMat", FRAME);
      const seg = (f.segment && segments.get(f.segment)) || cw.segments[0];
      if (f.section && seg) {
        const [a, b] = [at(f.axis.begin), at(f.axis.end)];
        const d = [seg.end.x - seg.begin.x, seg.end.y - seg.begin.y];
        const dl = Math.hypot(d[0], d[1]) || 1;
        const n: Vec = [-d[1] / dl, d[0] / dl, 0];
        const along: Vec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const al = Math.hypot(...along);
        if (!al) continue;
        // across the face: square to the axis, in the curtain wall's plane
        const across = cross(n, along.map((v) => v / al) as unknown as Vec);
        const w = f.section.width * M;
        const o: Vec = [a[0] + n[0] * f.section.depthFrom * M - across[0] * (w / 2), a[1] + n[1] * f.section.depthFrom * M - across[1] * (w / 2), a[2] - across[2] * (w / 2)];
        const depth = (f.section.depthTo - f.section.depthFrom) * M;
        if (!depth || !w) continue;
        paintIn(frames, paint).push(...boxFaces(o, along, [across[0] * w, across[1] * w, across[2] * w], [n[0] * depth, n[1] * depth, 0]));
      } else if (f.boundsOfBody) {
        const [lo, hi] = [at(f.bounds.min), at(f.bounds.max)];
        paintIn(frames, paint).push(...boxFaces(lo, [hi[0] - lo[0], 0, 0], [0, hi[1] - lo[1], 0], [0, 0, hi[2] - lo[2]]));
      }
    }
    const panels: Painted = [];
    const frameAxis = new Map(cw.frames.map((f) => [f.guid, f.axis]));
    // a frame that has a body and no part: this file's parts aren't read
    const unread = cw.frames.some((f) => f.boundsOfBody && !ownParts.has(f.guid));
    let open = 0;
    for (const p of cw.panels) {
      const own = ownParts.get(p.guid);
      if (!own && !unread) continue;
      // its corners; frames that don't close a loop round it (a louvre's slats among them, rails that miss by a few
      // mm) give the rectangle they span, where they lie in one plane
      const corners = p.polygon && p.polygon.length >= 3 ? p.polygon : panelBox(p.frames.flatMap((g) => frameAxis.get(g) ?? []).flatMap((l) => [l.begin, l.end]));
      const seg = segments.get(p.segments[0]) ?? cw.segments[0];
      // a panel its own library part makes (a CW Window): that part, run on the panel where it stands
      const made = own ? ownPanel(own, corners, seg, cw.flipped, storey) : null;
      if (own && made) {
        objects.push(made);
        panelPartsDrawn.add(own.guid);
        continue;
      }
      if (!corners) {
        open++;
        continue;
      }
      const slab = own && seg ? panelSlab(own.params, corners, { x: seg.end.x - seg.begin.x, y: seg.end.y - seg.begin.y }) : null;
      paintIn(panels, paintOfPart(own, "bOverrideOutSurf", "outsideSurface", "panelBMat", GLASS)).push(...(slab ?? sheetFaces(corners.map(at))));
      // drawn here, so the placed part isn't drawn again (a plain sheet from axis to axis, standing in its frames)
      if (own) panelPartsDrawn.add(own.guid);
      if (!slab && corners !== p.polygon) approx("curtain wall panels whose frames don't close round them are the rectangle their frames span");
    }
    if (open) approx("some curtain wall panels couldn't be placed");
    const bodies: Body[] = [];
    for (const { faces, paint } of [...frames, ...panels]) if (faces.length) bodies.push({ ...flatFaces(faces), ...paint });
    if (!bodies.length) {
      skip("curtain walls with no frames or panels");
      continue;
    }
    objects.push({ storey, category: categoryOf(cw.layer), name: cw.id, type: "Curtain Wall", properties: { "Archicad Curtain Wall": [text("Element ID", cw.id)], ...classified(cw.guid) }, bodies });
  }
  return panelPartsDrawn;
}

/** A placed part's run (archicadObjects' cache of each part's run by key; null when the part has none). */
export type RunOf = ((part: Placeable, key: string | null | (() => string | null)) => PartRun | null) & {
  /** Whether the project has a library (`r.library`): the stair and railing parts ask it, whether or not a run has built the TypeScript's copy yet. */
  hasLibrary(): boolean;
  /**
   * Why a part that gave no run can't be drawn, as the report says it: the project packs its libraries (an archive) and the part
   * isn't in them, so Archicad has nothing to draw it by either, or its scripts are locked; null for neither.
   */
  undrawn(part: Placeable): string | null;
};
/** The GDL parameter sets a placed part's properties are read into (archicadObjects' gdlSet). */
type GdlSetOf = (name: string | undefined, params: readonly GdlParam[]) => PropertySets;

/** A stand-in's frame: its jambs and head (and a window's sill) are this many mm across the opening. */
const STAND_IN_JAMB = 60;
/** A stand-in's frame is this many mm deep (the wall's thickness when thinner). */
const STAND_IN_FRAME_DEPTH = 80;
/** A stand-in's colours when its part's surfaces aren't in the project (the frame and a door's leaf; a window's glass). */
const STAND_IN_FRAME_RGB: Rgb = { r: 235 / 255, g: 235 / 255, b: 235 / 255 };
const STAND_IN_GLASS_RGB: Rgb = { r: 180 / 255, g: 205 / 255, b: 220 / 255 };

/** A parameter that holds a surface (a GDL material parameter's number), when it has one. */
function surfaceParam(params: readonly GdlParam[], name: string): number | undefined {
  const v = params.find((p) => p.name === name)?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * The plain stand-in of a door or window whose library part isn't in the project, in its part frame (mm: the origin on the
 * face it opens to at the middle of its foot). Its frame is two jambs and a head (a window's sill too), each 60 mm across the
 * opening and as deep as the frame (80 mm, or the wall's thickness when thinner), set in the middle of the wall's thickness.
 * Its inside is a door's leaf, 40 mm thick and shut, or a window's glass, 10 mm thick and 30 % opaque. Its plan symbol is the
 * two jambs, then a door's leaf open at 90 degrees, hinged at the inner face of the jamb at the frame's -x end: frame.x is
 * already reversed when the opening is mirrored, so the hinge follows the mirror without reading `mirrored` again. The leaf's
 * line runs out of the face it opens to (+y), and a quarter arc takes its tip back to the other jamb. A window's symbol is two
 * lines across its inside, 10 mm apart, in the middle of the wall's thickness (the glass).
 */
function standInOf(
  kind: "door" | "window",
  f: PartFrame,
  width: number,
  height: number,
  t: number,
  paints: { frame: Pick<Body, "color" | "material">; inside: Pick<Body, "color" | "material"> }
): { bodies: Body[]; plan: NewShape[] } {
  const at = (x: number, y: number): Pt => ({ x: f.o[0] + (x * f.x[0] + y * f.y[0]), y: f.o[1] + (x * f.x[1] + y * f.y[1]) });
  const at3 = (x: number, y: number, z: number): Vec => [f.o[0] + (x * f.x[0] + y * f.y[0]), f.o[1] + (x * f.x[1] + y * f.y[1]), f.o[2] + z];
  const piece = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, paint: Pick<Body, "color" | "material">): Body => ({
    ...flatFaces(boxFaces(at3(x0, y0, z0), [(x1 - x0) * f.x[0], (x1 - x0) * f.x[1], 0], [(y1 - y0) * f.y[0], (y1 - y0) * f.y[1], 0], [0, 0, z1 - z0])),
    ...paint,
  });
  const J = STAND_IN_JAMB;
  const yc = -t / 2;
  const depth = Math.min(STAND_IN_FRAME_DEPTH, t);
  const y0 = yc - depth / 2;
  const y1 = yc + depth / 2;
  const xl = -width / 2;
  const xr = width / 2;
  const inL = xl + J;
  const inR = xr - J;
  const top = height - J;
  const bodies: Body[] = [piece(xl, xl + J, y0, y1, 0, height, paints.frame), piece(xr - J, xr, y0, y1, 0, height, paints.frame), piece(inL, inR, y0, y1, top, height, paints.frame)];
  if (kind === "window") bodies.push(piece(inL, inR, y0, y1, 0, J, paints.frame));
  if (kind === "door") bodies.push(piece(inL, inR, yc - 20, yc + 20, 0, top, paints.inside));
  else bodies.push({ ...piece(inL, inR, yc - 5, yc + 5, J, top, paints.inside), opacity: 30 });
  const jamb = (x0: number, x1: number): NewShape => ({ kind: "polygon", points: [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)], closed: true });
  const plan: NewShape[] = [jamb(xl, xl + J), jamb(xr - J, xr)];
  if (kind === "door") {
    const hinge = at(inL, yc);
    const turn = (Math.atan2(f.x[1], f.x[0]) * 180) / Math.PI;
    const flip = f.x[0] * f.y[1] - f.x[1] * f.y[0] < 0;
    plan.push({ kind: "line", a: hinge, b: at(inL, yc + (inR - inL)) });
    plan.push({ kind: "arc", center: hinge, radius: inR - inL, startAngle: ((turn % 360) + 360) % 360, sweepAngle: flip ? -90 : 90 });
  } else {
    plan.push({ kind: "line", a: at(inL, yc - 5), b: at(inR, yc - 5) }, { kind: "line", a: at(inL, yc + 5), b: at(inR, yc + 5) });
  }
  return { bodies, plan };
}

/**
 * The doors and windows of archicadObjects: each is placed in its host wall (`hosts`, `moduleCopyWalls`), drawn by its
 * library part's scripts (`runOf`, `look`, `planLook`, `gdlSet`) or as a box of its size, its plan symbol or footprint
 * goes through `draw`, and the holes it cuts in walls that are bodies are cut once all are known. Its openings are pushed
 * onto `openings`; returns how many were drawn as boxes (archicadObjects says so at the end).
 */
export function archicadDoorsWindows(
  r: ArchicadRead,
  setup: ArchicadSetup,
  objects: BuildingObject[],
  draw: DrawFn,
  outlineAttrs: Partial<Attributes>,
  hosts: ReturnType<typeof archicadWalls>["hosts"],
  moduleCopyWalls: ReturnType<typeof archicadWalls>["moduleCopyWalls"],
  runOf: RunOf,
  look: SurfaceLook,
  planLook: PlanLook,
  gdlSet: GdlSetOf,
  openings: Opening[]
): number {
  const { skip, approx, classified, byFloor, elevation, categoryOf, renovated, filteredOut, paintOf } = setup;
  const lp = r.libparts;
  let boxed = 0;
  /** the colour and material of a surface the part's parameter names, or the fallback colour when the project has no such surface */
  const paintOfParam = (params: readonly GdlParam[], name: string, fallback: Rgb): Pick<Body, "color" | "material"> => {
    const p = paintOf(surfaceParam(params, name));
    return p.color ? p : { color: fallback };
  };
  const bodyCuts = new Map<number, { start: Pt; u: Pt; cuts: { a0: number; a1: number; z0: number; z1: number }[] }>();
  for (const [kind, list] of [
    ["door", lp.doors],
    ["window", lp.windows],
  ] as const) {
    for (const o of list) {
      const host = o.wall ? hosts.get(o.wall) : undefined;
      if (!host) {
        // a door in a hotlinked module's own copy of a wall: the copy isn't placed (the module's placed walls are), nor is the door
        if (!(o.wall && moduleCopyWalls.has(o.wall))) skip(`${kind}s in walls that weren't made`);
        continue;
      }
      const width = o.width * M;
      const height = o.height * M;
      if (width <= 0 || height <= 0) {
        skip(`${kind}s of no size`);
        continue;
      }
      // hidden by the renovation filter in a wall it shows: Archicad closes the wall; in a wall it hides, it goes with the wall
      const gone = renovated.has(host.category);
      if (!gone && filteredOut(o.layer)) {
        skip(`${kind}s the renovation filter hides`);
        continue;
      }
      const { p, dir } = host.along(openingCentre(o) * M);
      const n = { x: -dir.y, y: dir.x };
      const at = { x: p.x + n.x * host.centre, y: p.y + n.y * host.centre };
      // the sill is measured from the opening's own story (read.ts turns ones set from the wall's base into that), which can differ from its wall's
      const own = o.floor ? byFloor.get(o.floor) : undefined;
      const sill = elevation(own ?? host.storey) + o.sill * M;
      if (host.body) {
        const c = openingCentre(o) * M;
        (bodyCuts.get(host.body.object) ?? bodyCuts.set(host.body.object, { ...host.body, cuts: [] }).get(host.body.object)!).cuts.push({ a0: c - width / 2, a1: c + width / 2, z0: sill, z1: sill + height });
      }
      const t = Math.max(host.thickness, 1);
      const corner: Vec = [at.x - (dir.x * width) / 2 - (n.x * t) / 2, at.y - (dir.y * width) / 2 - (n.y * t) / 2, sill];
      const category = o.layer > 0 && !gone ? categoryOf(o.layer) : host.category;
      // its scripts' frame (openingStand): x along the wall (reversed when mirrored), y across it, z up, the origin its reveal's
      // depth inside the face that is measured from, at the middle of its foot
      const run = runOf(o, openingRunKeyTs(o, t, width, height));
      const way = openingStand(o, t / M);
      const off = way.face * (t / 2 - way.depth * M);
      const across = way.y * (o.mirrored ? -1 : 1);
      const frame: PartFrame = { o: [at.x + n.x * off, at.y + n.y * off, sill], x: [dir.x * across, dir.y * across], y: [n.x * way.y, n.y * way.y] };
      const bodies = run ? partBodiesOf(run, frame, look) : [];
      const lines = run ? partLines(run, frame, planLook.pen) : [];
      // an opening its scripts draw nothing in (an empty opening) is its hole in the wall
      const empty = !!run && !bodies.length && (lines.length > 0 || ranClean(run));
      if (!bodies.length && !empty) boxed++;
      // a door or window with no drawn body (its part isn't in the project) is a plain stand-in, unless it is wider than three
      // times its height or under 300 mm either way: then it stays a box of its size
      const stand =
        !bodies.length && !empty && width <= 3 * height && Math.min(width, height) >= 300
          ? standInOf(kind, { ...frame, o: [at.x + (n.x * way.y * t) / 2, at.y + (n.y * way.y * t) / 2, sill] }, width, height, t, {
              frame: paintOfParam(o.params, "gs_frame_mat", STAND_IN_FRAME_RGB),
              inside: paintOfParam(o.params, kind === "door" ? "gs_leaf_mat" : "gs_glass_mat", kind === "door" ? STAND_IN_FRAME_RGB : STAND_IN_GLASS_RGB),
            })
          : null;
      openings.push({
        kind,
        storey: host.storey,
        category,
        name: o.id,
        type: o.libPart?.name ?? "",
        properties: { [`Archicad ${kind === "door" ? "Door" : "Window"}`]: [text("Element ID", o.id), text("Library Part", o.libPart?.name ?? ""), length("Width", o.width), length("Height", o.height), length("Sill", o.sill)], ...gdlSet(o.libPart?.name, o.params), ...classified(o.guid) },
        wall: host.wall,
        at,
        width: round(width),
        height: round(height),
        sill: round(sill),
        bodies: bodies.length || empty ? bodies : stand ? stand.bodies : [{ ...flatFaces(boxFaces(corner, [dir.x * width, dir.y * width, 0], [n.x * t, n.y * t, 0], [0, 0, height])), box: true }],
        ...(lines.length ? { lines } : {}),
        ...(bodies.length && o.libPart ? { typeKey: partKey(o.libPart.fileName, o.params), placement: { at: { x: frame.o[0], y: frame.o[1], z: frame.o[2] }, turn: Math.atan2(frame.x[1], frame.x[0]) } } : {}),
      });
      // its plan symbol, or its stand-in's, or its footprint across the wall
      const symbol = run ? partPlan(run, frame, planLook) : [];
      if (symbol.length) for (const it of symbol) draw(host.storey, category, it.shape, it.attrs);
      else if (stand) for (const shape of stand.plan) draw(host.storey, category, shape, outlineAttrs);
      else draw(host.storey, category, { kind: "polygon", points: footprint(corner, dir, n, width, t), closed: true }, outlineAttrs);
    }
  }

  for (const [k, { start, u, cuts }] of bodyCuts) {
    const cut = cutBodies(objects[k].bodies, { start, u }, cuts);
    if (cut) objects[k] = { ...objects[k], bodies: cut };
    else approx("some doors and windows in walls that are bodies (slanted, profiled, of two thicknesses) aren't cut through them");
  }
  return boxed;
}

/**
 * The doors, windows, skylights, objects and lamps of archicadBuilding, after its beams, stairs and curtain walls. Each part
 * is drawn by its library part's GDL scripts when the project carries it (one whose scripts draw nothing, or that isn't in the
 * project, is the see-through box of its size); placed bodies cut the holes in the walls that are bodies (`hosts` and
 * `moduleCopyWalls` are archicadWalls'); the plan symbols and views go through `draw`. Returns the openings, the parts drawn in
 * views and the zone stamps, and the run helpers the drafting after it uses.
 */
/**
 * archicadObjects' runOf: a placed part's run through its library part's scripts, shared by its key (`key`: the library part and
 * the parameters, and for a door or window its size and sides, as openingRunKey and objectRunKey make them; null: not shared).
 * A part the module ran (`routed`, every part's run from one call) takes its run from there, a part it hands over, and every part
 * when no module is in use (`routed` null), runs in TypeScript through the library, made on the first such run.
 */
export function runOfMaker(r: ArchicadRead, routed: Map<Placeable, PartRun | null | "ts"> | null): RunOf {
  let lib: Library | null | undefined;
  const tsLibrary = (): Library | null => (lib === undefined ? (lib = r.library ? makeLibrary(r, r.library) : null) : lib);
  const runs = new Map<string, PartRun | null>();
  const randomKeys = new Set<string>();
  // the key is made only where a library exists: a file without one gives null for every part, so its keys (JSON.stringify of
  // each part's parameters) are never made
  const fn = (part: Placeable, keyOf: string | null | (() => string | null)): PartRun | null => {
    if (!r.library) return null;
    let key = typeof keyOf === "function" ? keyOf() : keyOf;
    if (key !== null && randomKeys.has(key)) key = null;
    if (key !== null && runs.has(key)) return runs.get(key)!;
    let run: PartRun | null = null;
    const done = routed?.get(part);
    if (done !== undefined && done !== "ts") run = done;
    else {
      const library = tsLibrary();
      try {
        run = library ? runPart(library, part) : null;
      } catch {
        run = null;
      }
    }
    if (run && !run.bodies.length && !run.wires?.length && !run.plan.length && !ranClean(run)) run = null;
    if (key !== null && run?.random) randomKeys.add(key);
    else if (key !== null) runs.set(key, run);
    return run;
  };
  const packed = r.library?.some((f) => f.library) ?? false;
  const undrawn = (part: Placeable): string | null => {
    const found = tsLibrary()?.find(part);
    if (found) return gsmLocked(found.file.bytes, found.file.gsm) ? "objects whose library part is locked with a password" : null;
    return packed ? "objects whose library part is missing from the archive" : null;
  };
  return Object.assign(fn, { hasLibrary: (): boolean => !!r.library, undrawn });
}

/**
 * archicadDoorsWindows on its own, with the looks, plan looks and property rows archicadObjects makes and the TypeScript's own
 * runs (runOfMaker with no module), for archicadDoorsWindowsWasm.check.ts. Its draws go to `draw`; returns its openings and boxes.
 */
export function archicadDoorsStage(
  r: ArchicadRead,
  setup: ArchicadSetup,
  objects: BuildingObject[],
  draw: DrawFn,
  hosts: ReturnType<typeof archicadWalls>["hosts"],
  moduleCopyWalls: ReturnType<typeof archicadWalls>["moduleCopyWalls"]
): { openings: Opening[]; boxed: number } {
  const { materials, materialOfSurface, penOf, colorOfPen } = setup;
  const a = r.attributes;
  const fillKinds = new Map(a.fills.map((f) => [f.index, f.kind]));
  const look: SurfaceLook = (material) => {
    const i = materialOfSurface(material);
    if (i === undefined) return {};
    const m = materials[i];
    return { color: m.color, material: i, ...(m.transparency ? { opacity: Math.round(100 * (1 - m.transparency)) } : {}) };
  };
  const planLook: PlanLook = {
    pen: penOf,
    fill: (pattern, pen, background) => {
      const kind = fillKinds.get(pattern) ?? "solid";
      const c = kind === "solid" ? colorOfPen(pen) : background >= 0 ? colorOfPen(background) : undefined;
      return c === undefined ? null : { fillPattern: 1, fillFore: c, fillBack: c };
    },
    textHeight: 2 * PLAN_SCALE * FONT_SIZE,
  };
  const gdlSet = (name: string | undefined, params: readonly GdlParam[]): PropertySets => {
    const props = params.map(gdlProperty).filter((p) => p !== null);
    return props.length ? { [`${name?.trim() || "Library Part"}`]: props } : {};
  };
  const openings: Opening[] = [];
  const boxed = archicadDoorsWindows(r, setup, objects, draw, { fillPattern: 0 }, hosts, moduleCopyWalls, runOfMaker(r, null), look, planLook, gdlSet, openings);
  return { openings, boxed };
}

/** How far past its roof's two faces a skylight's hole is cut, mm. */
const SKYLIGHT_PAST = 100;

/** A skylight's place in the model, mm: the middle of its lower edge, on its roof's face, and its axes across (u), up the slope (v) and out of the roof (n). */
function skylightAxes(s: Skylight, z: number): { o: Vec; u: Vec; v: Vec; n: Vec } {
  const [c, k, cp, sp] = [Math.cos(s.azimuth), Math.sin(s.azimuth), Math.cos(s.pitch), Math.sin(s.pitch)];
  return { o: [s.position.x * M, s.position.y * M, z], u: [c, k, 0], v: [-k * cp, c * cp, sp], n: [k * sp, -c * sp, cp] };
}

/**
 * The solid a skylight takes out of its roof, as its library's cutting macro makes it: its size straight up from the roof's
 * face, and down through the roof (`thickness`, mm) with its upper and lower edges plumb (0), square to the roof (1), level (2)
 * or at an angle of their own, which may meet before they are through; a hole of set depths goes no deeper than those.
 */
export function skylightCutter(s: Skylight, z: number, thickness: number): number[] | null {
  const { o, u, v, n } = skylightAxes(s, z);
  const height = s.height * M;
  const pitch = (s.pitch * 180) / Math.PI;
  const slantOf = (edge: "upper" | "lower", plumb: number, level: number): number => {
    const kind = surfaceParam(s.params, `AC_edge_${edge}_type`) ?? 1;
    const deg = kind === 0 ? plumb : kind === 1 ? 90 : kind === 2 ? level : (surfaceParam(s.params, `AC_edge_${edge}_angle`) ?? 90);
    const rad = (deg * Math.PI) / 180;
    // an edge along the roof's own face never comes through it: it is cut square
    return Math.abs(deg - 90) < 1e-6 || Math.sin(rad) < 0.05 ? 0 : Math.cos(rad) / Math.sin(rad);
  };
  const own = !!s.params.find((p) => p.name === "AC_Custom_3D_Hole")?.value;
  const past = thickness + SKYLIGHT_PAST;
  const depthOf = (name: string): number => (own ? Math.min((surfaceParam(s.params, name) ?? 0) * M, past) : past);
  // how far each edge moves up the slope for each millimetre down
  const upper = slantOf("upper", 90 + pitch, pitch);
  const lower = -slantOf("lower", 90 - pitch, 180 - pitch);
  const above = depthOf("gs_hole_outside_depth");
  let downUpper = depthOf("gs_hole_edge_upper_depth");
  let downLower = depthOf("gs_hole_edge_lower_depth");
  // edges that meet inside the roof end where they meet
  const meet = lower > upper ? height / (lower - upper) : Infinity;
  const met = meet < Math.max(downUpper, downLower);
  if (met) downUpper = downLower = meet;
  const profile: [number, number][] = [
    [0, above],
    [height, above],
  ];
  if (upper !== 0) profile.push([height, 0]);
  profile.push([height + upper * downUpper, -downUpper]);
  if (!met) profile.push([lower * downLower, -downLower]);
  if (lower !== 0) profile.push([0, 0]);
  const ring = profile.map(([a, b]): Vec => [o[0] + v[0] * a + n[0] * b, o[1] + v[1] * a + n[1] * b, o[2] + v[2] * a + n[2] * b]);
  const solid = sweptRing(ring, u, (-s.width * M) / 2, (s.width * M) / 2);
  return solid && Array.from(outward(solid, WELD_MM));
}

/**
 * The holes the skylights make in their roofs (after archicadObjects' doors and windows, before the solid element operations):
 * each roof's body loses the solid of each skylight in it (skylightCutter). A skylight in a shell cuts nothing yet, and is counted.
 */
export function cutSkylightRoofs(r: ArchicadRead, setup: ArchicadSetup, objects: BuildingObject[]): void {
  const { skip, storeyOf, elevation, filteredOut, made } = setup;
  const roofs = new Map(r.construction.roofs.map((x) => [x.guid, x]));
  const cuts = new Map<string, number[][]>();
  for (const s of r.libparts.skylights) {
    const storey = storeyOf(s.floor);
    if (storey === null || !s.roof || !(s.width > 0) || !(s.height > 0) || filteredOut(s.layer)) continue;
    const roof = roofs.get(s.roof);
    const solid = roof ? skylightCutter(s, elevation(storey) + s.level * M, Math.max(roof.thickness * M, 1)) : null;
    if (solid) (cuts.get(s.roof) ?? cuts.set(s.roof, []).get(s.roof)!).push(solid);
    else skip("openings in elements other than walls and slabs (not cut)");
  }
  for (const [guid, solids] of cuts)
    for (const at of made.get(guid) ?? []) {
      const cut = cutPrisms(objects[at]!.bodies, solids);
      if (cut) objects[at] = { ...objects[at]!, bodies: cut };
      else skip("openings in elements other than walls and slabs (not cut)", solids.length);
    }
}

/** A skylight as its scripts are given it: a placed part, its size its A and B, its level its height above its story. */
export function skylightPart(s: Skylight): PlacedObject {
  return { ...s, position: { x: s.position.x, y: s.position.y, z: s.level }, angle: s.azimuth, a: s.width, b: s.height, height: null, owner: null };
}

/**
 * The skylights of archicadObjects (after its doors and windows): each is a window in its story, drawn by its library part's
 * scripts (which lean it by its roof's pitch themselves) from the middle of its lower edge, turned by its azimuth, or, when they
 * draw nothing, a pane across its roof's pitch, boxed; one with no size is skipped, one on no story is left out. Pushed onto
 * `openings`. `parts` are the skylights as placed parts, where their runs were made with the others'.
 */
export function skylightOpenings(
  setup: ArchicadSetup,
  skylights: readonly Skylight[],
  gdlSet: (name: string | undefined, params: readonly GdlParam[]) => PropertySets,
  openings: Opening[],
  runOf: RunOf,
  look: SurfaceLook,
  parts: readonly PlacedObject[] = skylights.map(skylightPart)
): void {
  const { skip, classified, storeyOf, elevation, categoryOf, filteredOut } = setup;
  for (const [i, s] of skylights.entries()) {
    const storey = storeyOf(s.floor);
    if (storey === null) continue;
    const width = s.width * M;
    const height = s.height * M;
    if (width <= 0 || height <= 0) {
      skip("skylights of no size");
      continue;
    }
    if (filteredOut(s.layer)) {
      skip("skylights the renovation filter hides");
      continue;
    }
    const z = elevation(storey) + s.level * M;
    const part = parts[i]!;
    const run = runOf(part, () => objectRunKeyTs(part));
    const x: [number, number] = [Math.cos(s.azimuth), Math.sin(s.azimuth)];
    const across = s.mirrored ? -1 : 1;
    const frame: PartFrame = { o: [s.position.x * M, s.position.y * M, z], x: [x[0] * across, x[1] * across], y: [-x[1], x[0]] };
    const bodies = run ? partBodiesOf(run, frame, look) : [];
    const lines = run ? partLines(run, frame, setup.penOf) : [];
    const empty = !!run && !bodies.length && (lines.length > 0 || ranClean(run));
    // a pane across the roof's pitch, rising along its azimuth
    const u: Vec = [x[0] * width, x[1] * width, 0];
    const v: Vec = [-Math.sin(s.azimuth) * Math.cos(s.pitch) * height, Math.cos(s.azimuth) * Math.cos(s.pitch) * height, Math.sin(s.pitch) * height];
    const o: Vec = [s.position.x * M - u[0] / 2, s.position.y * M - u[1] / 2, z];
    openings.push({
      kind: "window",
      storey,
      category: categoryOf(s.layer),
      name: s.id,
      type: s.libPart?.name ?? "",
      properties: { "Archicad Skylight": [text("Element ID", s.id), text("Library Part", s.libPart?.name ?? ""), length("Width", s.width), length("Height", s.height)], ...gdlSet(s.libPart?.name, s.params), ...classified(s.guid) },
      at: { x: s.position.x * M, y: s.position.y * M },
      width: round(width),
      height: round(height),
      sill: round(z),
      bodies: bodies.length || empty ? bodies : [{ ...flatFaces(boxFaces(o, u, v, [0, 0, 50])), box: true }],
      ...(lines.length ? { lines } : {}),
    });
  }
}

/**
 * The skylights on their own, after archicadDoorsStage's doors on the same setup (archicadObjects' order), for
 * archicadDoorsWindowsWasm.check.ts: the holes they make in their roofs among `objects`, and the openings they push.
 */
export function archicadSkylightsStage(r: ArchicadRead, setup: ArchicadSetup, objects: BuildingObject[]): Opening[] {
  const { materials, materialOfSurface } = setup;
  const look: SurfaceLook = (material) => {
    const i = materialOfSurface(material);
    if (i === undefined) return {};
    const m = materials[i];
    return { color: m.color, material: i, ...(m.transparency ? { opacity: Math.round(100 * (1 - m.transparency)) } : {}) };
  };
  const gdlSet = (name: string | undefined, params: readonly GdlParam[]): PropertySets => {
    const props = params.map(gdlProperty).filter((p) => p !== null);
    return props.length ? { [`${name?.trim() || "Library Part"}`]: props } : {};
  };
  const openings: Opening[] = [];
  cutSkylightRoofs(r, setup, objects);
  skylightOpenings(setup, r.libparts.skylights, gdlSet, openings, runOfMaker(r, null), look);
  return openings;
}

/**
 * The placed objects of archicadObjects (its loop over the library's objects and lamps): each is a stair or railing part
 * drawn from its scripts or its stair's or railing's data, a curtain wall panel or a section's marker set aside, a zone's
 * stamp kept for its zone, a drawing title left out, an object in a view kept for that view, and any other part drawn by
 * its scripts (its bodies, its plan symbol) or as the box of its size, its grid marker on each story it shows on. The
 * bodies go onto `objects`, the draws through `draw`, the skips and approximations on the setup. Returns what the loop fills:
 * the owned parts that drew nothing (by owner kind), the markers of each section or elevation, the parts in views, the zone
 * stamps, the stair parts drawn from their stair's data, and the boxes.
 */
export interface PlacedStage {
  owned: Map<string, number>;
  markers: Map<string, PlacedObject[]>;
  inViews: { o: PlacedObject; kind: DatabaseKind }[];
  stamps: Map<string, PlacedObject>;
  stairPartsDrawn: number;
  boxed: number;
}

/** objectFrame, as archicadObjects gives it to its stages. */
type ObjectFrameOf = (o: { angle: number; mirrored: boolean }, origin: Vec, run: PartRun | null) => PartFrame;

/**
 * A lamp as a point light of its story (its class is its category's): its name is its element ID, its switch and colour are its
 * parameters as read (white when the colour is not given), its brightness is its intensity as a factor (100 is 1; 1 when none).
 * It stands where its 3D script's first LIGHT stands in the part's frame (`run.light`, metres), or else at its origin raised by
 * its height (`height`, mm): corner is the origin (mm, absolute z).
 */
export function lampLight(o: Lamp, storey: number, category: number, run: PartRun | null, frame: PartFrame, corner: Vec, height: number): BuildingLight {
  const p = run?.light ? at3(frame, run.light[0], run.light[1], run.light[2]) : [corner[0], corner[1], corner[2] + height];
  const c = o.color ? { r: o.color.r / 255, g: o.color.g / 255, b: o.color.b / 255 } : { r: 1, g: 1, b: 1 };
  const brightness = o.intensity !== null && Number.isFinite(o.intensity) && o.intensity >= 0 ? o.intensity / 100 : 1;
  return { storey, category, name: o.id, on: o.on, color: c, brightness, at: { x: p[0], y: p[1], z: p[2] }, kind: "point" };
}

/** A part's frame at `o` turned by `turn` in plan. */
const turnedFrame = (o: Vec, turn: number): PartFrame => ({ o, x: [Math.cos(turn), Math.sin(turn)], y: [-Math.sin(turn), Math.cos(turn)] });

export function archicadPlacedObjects(
  r: ArchicadRead,
  setup: ArchicadSetup,
  objects: BuildingObject[],
  draw: DrawFn,
  outlineAttrs: Partial<Attributes>,
  runOf: RunOf,
  look: SurfaceLook,
  planLook: PlanLook,
  gdlSet: GdlSetOf,
  objectFrame: ObjectFrameOf,
  gridMarker: (o: PlacedObject, scale: number) => ReturnType<typeof gridMarkerShapes>,
  panelPartsDrawn: ReadonlySet<string>,
  lights: BuildingLight[] = []
): PlacedStage {
  const { skip, approx, classified, storeys, storeyOf, elevation, categoryOf } = setup;
  const st = r.structure;
  const lp = r.libparts;
  let boxed = 0;
  // the lamps made into lights: at their scripts' LIGHT, and at their own place where the scripts make none
  const lampPlaces = { script: 0, origin: 0 };
  const owned = new Map<string, number>();
  /** the built-in markers each section or elevation places on the plan, by the section's GUID */
  const markers = new Map<string, (typeof lp.objects)[number][]>();
  let stairPartsDrawn = 0;
  /** objects placed in a worksheet, detail, section or layout: 2D there, drawn with the view's drafting */
  const inViews: { o: (typeof lp.objects)[number]; kind: DatabaseKind }[] = [];
  /** zone stamps, by GUID: the file gives them no story, so each is drawn with its zone */
  const stamps = new Map<string, (typeof lp.objects)[number]>();
  const stamped = new Set(r.drafting.zones.flatMap((z) => (z.stamp ? [z.stamp] : [])));
  // the parts of a railing's lead-in segment, which Archicad keeps but never places or draws
  // (and the rail ends it places where its first node was left)
  // and a stair's settings copies and the parts turned off in its settings
  const unused = new Set([...st.railings, ...st.stairs].flatMap((s) => s.unusedParts ?? []));
  const leadInPoints = st.railings.flatMap((rl) => (rl.leadIn ? [rl.leadIn] : []));
  // (one a later node owns is drawn on that node, wherever its Symb was left)
  const nodeOwned = new Set(st.railings.flatMap((rl) => Object.entries(rl.nodeParts ?? {}).flatMap(([g, k]) => (rl.nodes[k] ? [g] : []))));
  const atLeadIn = (o: (typeof lp.objects)[number]): boolean =>
    /rail end|railing connection/.test(o.owner?.kind ?? "") && !nodeOwned.has(o.owner!.guid) && leadInPoints.some((p) => Math.hypot(p.x - o.position.x, p.y - o.position.y) < 0.5);
  const railingOfPart = new Map<string, (typeof st.railings)[number]>();
  const stairOfPart = new Map<string, (typeof st.stairs)[number]>();
  for (const s of st.stairs) for (const g of [...s.treads, ...s.risers, ...s.structures]) if (!stairOfPart.has(g)) stairOfPart.set(g, s);
  for (const rl of st.railings) for (const g of [...Object.keys(rl.componentSegment), ...Object.keys(rl.nodeParts ?? {}), ...Object.values(rl.parts).flat()]) if (!railingOfPart.has(g)) railingOfPart.set(g, rl);
  // a plain rail's end caps (railing finishes with no library part of their own): each drawn on its end's node, by
  // its railing's data, sized as its rail's section (the rail's own Symb parameters, when it has one)
  for (const rl of st.railings) for (const g of rl.caps ?? []) {
    const k = rl.nodeParts?.[g];
    const node = k !== undefined ? rl.nodes[k] : null;
    const storey = node ? storeyOf(rl.floor, rl.story) : null;
    if (!node || storey === null) continue;
    const rail = rl.partRails?.[g];
    const railPart = rail ? lp.objects.find((q) => q.owner?.guid === rail) : undefined;
    const cap: PlacedObject = { guid: g, floor: rl.floor, layer: rl.layer, id: "", libPart: null, params: railPart?.params ?? [], group: null, database: null, position: { x: node.x, y: node.y, z: 0 }, angle: 0, mirrored: false, a: 0, b: 0, height: null, owner: { kind: "railing finish", guid: g } };
    const drawn = railingPartBodies(r, cap);
    if (!drawn.length) continue;
    const origin: Vec = [node.x * M, node.y * M, elevation(storey)];
    let bodies = partBodiesOf({ bodies: drawn }, { o: origin, x: [1, 0], y: [0, 1] }, look);
    const line = railingLine(r, cap);
    if (line) bodies = bodies.map((b) => ({ ...b, ...flatFaces(facesOf(b).map((f) => f.map((v, i) => (i % 3 === 2 ? v + line(f[i - 2] / M, f[i - 1] / M) * M : v)))) }));
    if (bodies.length) objects.push({ storey, category: categoryOf(rl.layer), name: "", type: "railing finish", properties: classified(g), bodies });
  }
  for (const o of [...lp.objects, ...lp.lamps]) {
    if (o.owner && (unused.has(o.owner.guid) || atLeadIn(o))) continue;
    if (panelPartsDrawn.has(o.guid)) continue;
    if (o.owner?.kind === "section segment") {
      // a section's or elevation's built-in marker on the plan (its story markers are drawn in its view)
      if (!/story marker/i.test(o.libPart?.name ?? "") && o.libPart?.subtype?.toUpperCase().startsWith(STORY_MARKER) !== true) (markers.get(o.owner.guid) ?? markers.set(o.owner.guid, []).get(o.owner.guid)!).push(o);
      else owned.set("story marker", (owned.get("story marker") ?? 0) + 1);
      continue;
    }
    if (o.owner) {
      // a stair's or railing's part: drawn in 3D by its scripts from what its stair or railing gives it;
      // its stair or railing draws the plan
      if (/stair|rail|tread|riser|stringer|post|panel|baluster|curtain/i.test(o.owner.kind) && runOf.hasLibrary() && !onUprightSegment(r, o)) {
        // a railing's part is on its railing's story: its Symb's floor is often the ground floor's
        // (Water Educational Center's first-floor railings, Jooste House's lower-ground ones)
        const ownRailing = railingOfPart.get(o.owner.guid);
        // a stair's part is on its stair's story, and its height is the project's own (it names no floor; Archicad 21's
        // names its floor and stands on it): a sample whose ground floor is at 0.5 m had its stairs that much too high
        const ownStair = stairOfPart.get(o.owner.guid);
        const own = ownRailing ?? (o.floor ? undefined : ownStair);
        // (a railing in a hotlinked module names the module's floor: its parts' own floor places them)
        const storey = (own ? storeyOf(own.floor, own.story) : null) ?? storeyOf(o.floor);
        const run = storey === null || staleRailProfile(o) ? null : runOf(o, null);
        // A curtain wall's scripted part (a CW Window panel, a Junction, a Sun Shade) stands at the project's origin,
        // its place in the wall not stored where it is read (Jooste's 76 floated there, 113 m off): its curtain wall
        // draws the panel plainly where it is, and a junction or accessory is left out. A built-in frame or panel is
        // drawn from its own geometry, which is in place.
        // (its height may be kept: Recreation Center's door panel stood 0.31 m below the origin)
        if (/curtain/.test(o.owner.kind) && run && run.via !== "builtin" && !o.position.x && !o.position.y) {
          approx(/panel/.test(o.owner.kind) ? "curtain wall panels made by their own library parts are plain panels where the panel's corners aren't read" : "curtain wall junctions and accessories made by their own library parts are left out");
          continue;
        }
        if (storey !== null) {
          const origin: Vec = [o.position.x * M, o.position.y * M, (own && own === ownStair ? 0 : elevation(storey)) + o.position.z * M];
          // a railing's part its own script drew, standing at the project's origin: its place on its railing isn't
          // stored where it is read (Recreation Center's 31 posts stood in a row there, 534 m from the building), so
          // it is drawn from its railing's data, as one whose script drew nothing is
          const unplaced = /rail|post|panel|baluster|connection|finish/.test(o.owner.kind) && !!run && run.via !== "builtin" && !o.position.x && !o.position.y && !o.position.z;
          // a stair's part drawn from its stair's data rather than by its script: a straight stringer, or a tread or riser
          // whose script lacks the macro that draws it (a tread's draws its non-slip bands alone then, and those from
          // what an add-on it can't call would have given it: strips metres long)
          const lacksMacro = !!run && [...run.warnings.keys()].some((w) => w.startsWith("no macro "));
          const stringer = flightStringerBodies(r, o);
          const plain = stringer.length ? stringer : lacksMacro && ownStair && !ownStair.structures.includes(o.owner.guid) ? stairPartBodies(r, o) : [];
          let bodies = plain.length ? partBodiesOf({ bodies: plain }, turnedFrame(origin, stairPartAngle(r, o)), look) : run && !unplaced ? partBodiesOf(run, objectFrame(o, origin, run), look) : [];
          if (bodies.length && plain.length && !stringer.length) stairPartsDrawn++;
          if (!bodies.length) {
            // a tread, riser or stringer whose macro is in Archicad's own library, or a railing part its
            // script can't draw: drawn from its stair's or railing's data. A stair part whose own scripts
            // ran and drew, but all at one point, is left so: a landing's beam, given no landing outline,
            // draws its end plates at its origin, where the stair's data would make it a stringer the
            // stair's whole length.
            // (a run whose every point is the same point drew nothing: a profiled landing stringer whose end
            // plates' transform is zero puts them all at its origin, with no size)
            const drewAtAPoint = run !== null && !unplaced && run.via !== "builtin" && hasSize(run.bodies) && !lacksMacro;
            const stairPart = drewAtAPoint ? [] : stairPartBodies(r, o);
            const drawn = stairPart.length ? stairPart : railingPartBodies(r, o);
            const turn = stairPart.length ? stairPartAngle(r, o) : o.angle;
            if (drawn.length) {
              bodies = partBodiesOf({ bodies: drawn }, turnedFrame(origin, turn), look);
              if (bodies.length && stairPart.length) stairPartsDrawn++;
            }
          }
          if (bodies.length) {
            // a railing's part stands on its railing's reference line, which climbs a stair with its nodes
            const line = /rail|post|panel|baluster|connection|finish/.test(o.owner.kind) ? railingLine(r, o) : null;
            if (line) bodies = bodies.map((b) => ({ ...b, ...flatFaces(facesOf(b).map((f) => f.map((v, i) => (i % 3 === 2 ? v + line(f[i - 2] / M, f[i - 1] / M) * M : v)))) }));
            objects.push({ storey, category: categoryOf(o.layer), name: o.id, type: o.libPart?.name ?? "", properties: { ...gdlSet(o.libPart?.name, o.params), ...classified(o.guid) }, bodies });
            setup.madeAs(o.guid, objects.length - 1);
            continue;
          }
        }
      }
      // a tread or riser slot Archicad keeps unused draws nothing there either
      if (!unusedStairSlot(r, o) && !onUprightSegment(r, o)) owned.set(o.owner.kind, (owned.get(o.owner.kind) ?? 0) + 1);
      continue;
    }
    // an object drawn in a view other than a floor plan isn't in the model (a hotlinked module's own
    // database holds the module's copy, placed with each of its placements)
    if (stamped.has(o.guid)) {
      stamps.set(o.guid, o);
      continue;
    }
    // a layout's drawing title (where it stands is on its sheet, not in the model: Jooste's eleven came in as boxes
    // at the project's origin)
    if (o.libPart?.subtype?.toUpperCase().startsWith(DRAWING_TITLE)) {
      skip("drawing titles");
      continue;
    }
    const viewKind = o.database ? r.drafting.databases.get(o.database) : undefined;
    if (viewKind && viewKind !== "floorPlan") {
      if (viewKind !== "hotlinkModule") inViews.push({ o, kind: viewKind });
      continue;
    }
    const storey = storeyOf(o.floor);
    if (storey === null) continue;
    const a2 = o.a * M;
    const b2 = o.b * M;
    const h = (o.height ?? 0) * M;
    const sized = a2 > 0 || b2 > 0;
    // the part's own x runs along its angle (mirrored: the other way), y square to it
    const dir = { x: Math.cos(o.angle), y: Math.sin(o.angle) };
    const n = { x: -dir.y, y: dir.x };
    const sx = o.mirrored ? -1 : 1;
    const z = elevation(storey) + o.position.z * M;
    const corner: Vec = [o.position.x * M, o.position.y * M, z];
    const u: Vec = [dir.x * a2 * sx, dir.y * a2 * sx, 0];
    const v: Vec = [n.x * b2, n.y * b2, 0];
    const category = categoryOf(o.layer);
    const run = runOf(o, () => objectRunKeyTs(o));
    // a grid line's marker whose script is in Archicad's own library: its line and bubbles drawn from its parameters
    const grid = !run ? gridMarker(o, PLAN_SCALE) : null;
    if (grid) {
      // on every story's plan where it shows on all (AC_StoryVisibility "All"), as Archicad shows it
      const all = o.params.some((q) => q.name === "AC_StoryVisibility_i" && q.value === 1);
      for (const k of all ? storeys.keys() : [storey]) for (const it of grid) draw(k, category, it.shape, it.attrs);
      continue;
    }
    const frame = objectFrame(o, corner, run);
    // a lamp is a light, with or without a body (lampLight)
    if ("on" in o) {
      lights.push(lampLight(o as Lamp, storey, category, run, frame, corner, h));
      if (run?.light) lampPlaces.script++;
      else lampPlaces.origin++;
    }
    const bodies = run ? partBodiesOf(run, frame, look) : [];
    // the lines it draws in 3D: some parts are nothing else (a person's contour)
    const lines = run ? partLines(run, frame, planLook.pen) : [];
    // a label, stamp, marker or plan symbol, or a part its scripts draw nothing in 3D for: its plan
    // symbol, with nothing in 3D (a part of no size, a lamp say, that draws in plan only, too)
    const subtype = o.libPart?.subtype?.toUpperCase();
    const modelPart = !subtype || subtype === SUBTYPE.generalObject || subtype === SUBTYPE.modelElement || subtype === SUBTYPE.lamp;
    if (!sized && !bodies.length && !lines.length && !run?.plan.length) {
      // a part of no size that draws nothing: a section's story marker, an opening's plan marker… (a lamp of no size is a
      // light all the same, made above, so it is not counted as left out)
      if (!("on" in o)) skip(subtype?.startsWith(STORY_MARKER) ? "story markers" : subtype?.startsWith(OPENING_SYMBOL) ? "openings' plan symbols (the openings are cut)" : "objects of no size");
      continue;
    }
    if (run && !bodies.length && run.plan.length && (!run.has3d || !modelPart || (!lines.length && (ranClean(run) || !sized)))) {
      for (const it of partPlan(run, frame, planLook)) draw(storey, category, it.shape, it.attrs);
      continue;
    }
    const undrawn = !bodies.length && !run ? runOf.undrawn(o) : null;
    if (undrawn) {
      // an archive packs every library part it has: one it lacks, Archicad doesn't draw in 3D either (a dot stands for it)
      if (sized) draw(storey, category, { kind: "polygon", points: footprint(corner, { x: u[0] / (a2 || 1), y: u[1] / (a2 || 1) }, n, a2, b2), closed: true }, outlineAttrs);
      skip(undrawn);
      continue;
    }
    if (!bodies.length && !lines.length) boxed++;
    objects.push({
      storey,
      category,
      name: o.id,
      type: o.libPart?.name ?? "",
      properties: { [`Archicad ${"on" in o ? "Lamp" : "Object"}`]: [text("Element ID", o.id), text("Library Part", o.libPart?.name ?? ""), length("A", o.a), length("B", o.b), length("Height", o.height ?? 0)], ...gdlSet(o.libPart?.name, o.params), ...classified(o.guid) },
      bodies: bodies.length || lines.length ? bodies : [{ ...flatFaces(boxFaces(corner, u, v, [0, 0, Math.max(h, 10)])), box: true }],
      ...(lines.length ? { lines } : {}),
      ...(bodies.length && o.libPart ? { typeKey: partKey(o.libPart.fileName, o.params), placement: { at: { x: frame.o[0], y: frame.o[1], z: frame.o[2] }, turn: Math.atan2(frame.x[1], frame.x[0]) } } : {}),
    });
    setup.madeAs(o.guid, objects.length - 1);
    const symbol = run ? partPlan(run, frame, planLook) : [];
    if (symbol.length) for (const it of symbol) draw(storey, category, it.shape, it.attrs);
    else if (sized) draw(storey, category, { kind: "polygon", points: footprint(corner, { x: u[0] / (a2 || 1), y: u[1] / (a2 || 1) }, n, a2, b2), closed: true }, outlineAttrs);
  }
  if (lampPlaces.script + lampPlaces.origin)
    approx(lampPlaces.script ? (lampPlaces.origin ? "Lamps are point lights at their scripts' light, or at their own place where their scripts make none" : "Lamps are point lights at their scripts' light") : "Lamps are point lights at their lamp's place");
  return { owned, markers, inViews, stamps, stairPartsDrawn, boxed };
}

export function archicadObjects(
  r: ArchicadRead,
  setup: ArchicadSetup,
  objects: BuildingObject[],
  draw: DrawFn,
  outlineAttrs: Partial<Attributes>,
  hosts: ReturnType<typeof archicadWalls>["hosts"],
  moduleCopyWalls: ReturnType<typeof archicadWalls>["moduleCopyWalls"],
  stairsDrawn: number,
  lights: BuildingLight[] = []
) {
  const { skip, approx, classified, storeys, categoryOf, materials, materialOfSurface, penOf, colorOfPen } = setup;
  const a = r.attributes;
  const openings: Opening[] = [];
  const lp = r.libparts;
  // Each placed part is drawn by its own GDL scripts when the project carries its library part; a part
  // whose scripts draw nothing, or that isn't in the project, is the see-through box of its size.
  // every placed part's run: the module runs them all in one call (gdlRoute.ts); a part it hands over, and every part when
  // no module is in use, runs in TypeScript through the library, made on the first such run
  const skylightParts = lp.skylights.map(skylightPart);
  const routed = r.library ? routedRuns(r, r.library, [...lp.doors, ...lp.windows, ...lp.objects, ...lp.lamps, ...skylightParts]) : null;
  const look: SurfaceLook = (material) => {
    const i = materialOfSurface(material);
    if (i === undefined) return {};
    const m = materials[i];
    return { color: m.color, material: i, ...(m.transparency ? { opacity: Math.round(100 * (1 - m.transparency)) } : {}) };
  };
  const fillKinds = new Map(a.fills.map((f) => [f.index, f.kind]));
  const planLook: PlanLook = {
    pen: penOf,
    // a hatch is drawn as its background, a solid fill in its pen, as the drafting's fills are
    fill: (pattern, pen, background) => {
      const kind = fillKinds.get(pattern) ?? "solid";
      const c = kind === "solid" ? colorOfPen(pen) : background >= 0 ? colorOfPen(background) : undefined;
      return c === undefined ? null : { fillPattern: 1, fillFore: c, fillBack: c };
    },
    textHeight: 2 * PLAN_SCALE * FONT_SIZE,
  };
  const gridMarker = (o: PlacedObject, scale: number) => gridMarkerShapes(o, scale, penOf);
  const sectionMarks = (group: readonly PlacedObject[], scale: number) => sectionMarkShapes(group, scale, penOf);
  // parts alike in their library part and parameters draw alike: each such part is run once, unless its
  // run drew random numbers (RND, seeded by the placed part), which each placing draws its own way (runOfMaker)
  let boxed = 0;
  const runOf = runOfMaker(r, routed);
  const gdlSet = (name: string | undefined, params: readonly GdlParam[]): PropertySets => {
    const props = params.map(gdlProperty).filter((p) => p !== null);
    return props.length ? { [`${name?.trim() || "Library Part"}`]: props } : {};
  };
  // curtain walls, after the parts' runs are set up: a panel its own library part makes is that part
  const curtainParts = new Map(lp.objects.filter((o) => o.owner?.kind === "curtain wall panel" || o.owner?.kind === "curtain wall frame").map((o) => [o.owner!.guid, o]));
  const panelPartsDrawn = archicadCurtainWalls(r, setup, objects, curtainParts, (own, corners, seg, flipped, storey) => {
    const ownRun = corners ? runOf(own, () => objectRunKeyTs(own)) : null;
    const ownBodies = ownRun && ownRun.via !== "builtin" && corners && seg ? panelPartBodies(ownRun, corners, { x: seg.end.x - seg.begin.x, y: seg.end.y - seg.begin.y }, flipped, look) : [];
    if (!ownRun || !corners || !seg || !ownBodies.length) return null;
    const lines = panelPartLines(ownRun, corners, { x: seg.end.x - seg.begin.x, y: seg.end.y - seg.begin.y }, flipped, penOf);
    return { storey, category: categoryOf(own.layer), name: own.id, type: own.libPart?.name ?? "", properties: { ...gdlSet(own.libPart?.name, own.params), ...classified(own.guid) }, bodies: ownBodies, ...(lines.length ? { lines } : {}) };
  });

  // the doors and windows in walls that are bodies, cut out of them once all are known (archicadDoorsWindows)
  boxed += archicadDoorsWindows(r, setup, objects, draw, outlineAttrs, hosts, moduleCopyWalls, runOf, look, planLook, gdlSet, openings);

  cutSkylightRoofs(r, setup, objects);
  skylightOpenings(setup, lp.skylights, gdlSet, openings, runOf, look, skylightParts);

  const placed = archicadPlacedObjects(r, setup, objects, draw, outlineAttrs, runOf, look, planLook, gdlSet, objectFrame, gridMarker, panelPartsDrawn, lights);
  const { owned, markers, inViews, stamps, stairPartsDrawn } = placed;
  boxed += placed.boxed;

  // parts Archicad generates for stairs and railings are placed by their element's scripts, not where they stand
  let parts = 0;
  for (const [kind, n] of owned)
    // a stair's own plan symbols (grid, numbering, walking line, description) are drawn from its lines
    if (kind === "stair") continue;
    else if (/stair|rail/.test(kind)) parts += n;
    else if (kind === "story marker") skip("story markers", n);
  skip("stair and railing parts whose scripts drew nothing", parts);
  // sections and elevations on the plan, drawn plainly from their built-in markers (whose scripts are in
  // Archicad itself): a section's line through its markers with its ID in a bubble at each end, an
  // elevation's bubble with its ID, on every story's plan
  let markersDrawn = 0;
  for (const group of markers.values()) {
    const items = sectionMarks(group, PLAN_SCALE);
    if (!items.length) continue;
    markersDrawn++;
    const category = categoryOf(group[0].layer);
    for (const k of storeys.keys()) for (const it of items) draw(k, category, it.shape, it.attrs);
  }
  if (markersDrawn) approx("section and elevation markers are drawn plainly: a section's line and a bubble with its ID at each end, an elevation's bubble with its ID");
  if (stairsDrawn) approx(stairPartsDrawn ? "stairs are their outline, step lines and walking line in plan; their treads, risers and stringers are drawn plainly from the stair's data where their scripts are in Archicad's own library" : "stairs are their outline, step lines and walking line in plan, with no 3D");
  if (boxed) approx("doors, windows and objects whose library part isn't in the project, or whose scripts drew nothing, are drawn as plain stand-ins (doors and windows) or boxes of their size (objects)");

  return { openings, inViews, stamps, runOf, objectFrame, planLook, gridMarker };
}

/**
 * A grid line's marker (Archicad's Standard grid marker, not in the project), from its parameters: its line from
 * where it stands along its angle for AC_Length (an arc of AC_Radius through AC_Angle for an arc grid), in its line
 * pen, and at each end AC_MarkerStart and AC_MarkerEnd ask for, a circle AC_MarkerSize across on paper (at
 * `scale`) just past the end, with its AC_MarkerText_1 centred in it at AC_TextSize_1. Null for any other part.
 */
export function gridMarkerShapes(o: PlacedObject, scale: number, penOf: (pen: number) => Partial<Attributes>): { shape: NewShape; attrs?: Partial<Attributes> }[] | null {
  if (!/grid marker/i.test(o.libPart?.fileName ?? "") && o.libPart?.subtype?.toUpperCase() !== GRID_MARKER) return null;
  const param = (name: string): unknown => o.params.find((q) => q.name.toLowerCase() === name.toLowerCase())?.value;
  const num = (name: string, or: number): number => (typeof param(name) === "number" && Number.isFinite(param(name)) ? (param(name) as number) : or);
  const length = num("AC_Length", 0) * M;
  if (!(length > 0)) return null;
  const start = { x: o.position.x * M, y: o.position.y * M };
  const dir = { x: Math.cos(o.angle), y: Math.sin(o.angle) };
  const end = { x: start.x + dir.x * length, y: start.y + dir.y * length };
  const out: { shape: NewShape; attrs?: Partial<Attributes> }[] = [{ shape: { kind: "line", a: start, b: end }, attrs: penOf(num("AC_LinePen", 1)) }];
  const r = (num("AC_MarkerSize", 6) * scale) / 2;
  const label = String(param("AC_MarkerText_1") ?? "");
  const text = num("AC_TextSize_1", 2.5) * scale * FONT_SIZE;
  for (const [at, away, wanted] of [
    [start, -1, param("AC_MarkerStart")],
    [end, 1, param("AC_MarkerEnd")],
  ] as const) {
    if (wanted === false || wanted === 0) continue;
    const c = { x: at.x + dir.x * r * away, y: at.y + dir.y * r * away };
    out.push({ shape: { kind: "arc", center: c, radius: r, startAngle: 0, sweepAngle: 360 }, attrs: { ...penOf(num("AC_MarkerPen", 1)), fillPattern: 0 } });
    if (label) out.push({ shape: { kind: "text", at: c, text: label, height: text, hAlign: 2, vAlign: 3 }, attrs: penOf(num("AC_TextPen_1", 1)) });
  }
  return out;
}

/**
 * A section's or elevation's markers drawn plainly. A section's markers stand along its line: its first
 * (not mirrored) at its start, one at each break, its last (mirrored) at its end, so its line runs
 * through them in order along it. An elevation's marker stands on its own.
 */
export function sectionMarkShapes(group: readonly PlacedObject[], scale: number, penOf: (pen: number) => Partial<Attributes>): { shape: NewShape; attrs?: Partial<Attributes> }[] {
  const out: { shape: NewShape; attrs?: Partial<Attributes> }[] = [];
  const param = (o: PlacedObject, name: string): unknown => o.params.find((q) => q.name === name)?.value;
  const num = (o: PlacedObject, name: string, or: number): number => (typeof param(o, name) === "number" && Number.isFinite(param(o, name)) ? (param(o, name) as number) : or);
  const at = (o: PlacedObject): Pt => ({ x: o.position.x * M, y: o.position.y * M });
  const bubble = (o: PlacedObject, c: Pt): void => {
    const r = (num(o, "AC_MarkerSize", 6) * scale) / 2;
    out.push({ shape: { kind: "arc", center: c, radius: r, startAngle: 0, sweepAngle: 360 }, attrs: { ...penOf(num(o, "AC_MarkerPen", 1)), fillPattern: 0 } });
    const label = String(param(o, "AC_MarkerText_1") ?? "");
    if (label) out.push({ shape: { kind: "text", at: c, text: label, height: num(o, "AC_TextSize_1", 2.5) * scale * FONT_SIZE, hAlign: 2, vAlign: 3 }, attrs: penOf(num(o, "AC_TextPen_1", 1)) });
  };
  const sections = group.filter((o) => /section/i.test(o.libPart?.name ?? ""));
  const elevations = group.filter((o) => !/section/i.test(o.libPart?.name ?? ""));
  for (const o of elevations) bubble(o, at(o));
  if (sections.length >= 2) {
    const start = sections.find((o) => !o.mirrored) ?? sections[0];
    const end = [...sections].reverse().find((o) => o.mirrored && o !== start) ?? sections.find((o) => o !== start)!;
    const a = at(start);
    const b = at(end);
    const u = { x: b.x - a.x, y: b.y - a.y };
    const len2 = u.x * u.x + u.y * u.y;
    if (len2 > 0) {
      const line = sections.map(at).sort((p, q) => ((p.x - a.x) * u.x + (p.y - a.y) * u.y) / len2 - ((q.x - a.x) * u.x + (q.y - a.y) * u.y) / len2);
      out.push({ shape: { kind: "polyline", points: line, closed: false }, attrs: { ...penOf(num(start, "AC_LinePen", num(start, "AC_MarkerPen", 1))), fillPattern: 0 } });
      bubble(start, a);
      bubble(end, b);
    }
  }
  return out;
}

/**
 * The building model of an Archicad file. `imageColors` holds the average colour of the images its
 * image fills show (imageFillColors, by imageFileKey); an image fill not in it is drawn as its background.
 * `textureImages` holds its surfaces' pictures (surfaceTextureImages); a surface whose picture isn't
 * in it is its colour alone.
 */
/** A drafting's drawing: the draw function (the plan's items, storey by storey) and the drawing order each item gets while its loop runs. */
export type DraftDraw = (storey: number, category: number, shape: NewShape, attrs?: Partial<Attributes>, gradient?: DrawnGradient, line?: DashedLine, symbol?: true) => void;

/** A drafting point in millimetres, from the metres the file stores. */
const draftPoint = (x: number, y: number): Pt => ({ x: x * M, y: y * M });

/** A drafting element's drawing order: its level and sequence, or null when it has none. */
const draftOrder = (p: DraftPlacement): DrawOrder | null => (p.order === null || p.sequence === null ? null : [p.order, p.sequence]);

/** The views and sinks of one drafting: where each element is drawn (its story's plan, or its view), made as the elements need them. */
export interface DraftingSinks {
  readonly views: Map<string, ArchicadView>;
  /** the view of `owner`, a view of the kind `where` (VIEW_NAMES), made at its first element */
  readonly viewFor: (owner: string, where: string) => ArchicadView;
  readonly sinkOf: (p: DraftPlacement) => Sink | null;
}

export function draftingSinks(setup: ArchicadSetup, draw: DraftDraw, order: { pending: DrawOrder | null }, names: ReadonlyMap<string, string> = new Map(), scales: ReadonlyMap<string, number> = new Map()): DraftingSinks {
  const { storeyOf } = setup;
  const views = new Map<string, ArchicadView>();
  const viewCount = new Map<string, number>();
  const taken = new Set<string>();
  const planSinks = new Map<number, Sink>();
  const viewFor = (owner: string, where: string): ArchicadView => {
    let view = views.get(owner);
    if (!view) {
      // the view's own name when the file gives one, else a generic one numbered among the unnamed views of its kind;
      // a name already taken gets " 2", " 3"… (two sections both called Building Section)
      let base = names.get(owner);
      if (!base) {
        const label = VIEW_NAMES[where] ?? "View";
        const n = (viewCount.get(label) ?? 0) + 1;
        viewCount.set(label, n);
        base = `${label} ${n}`;
      }
      let name = base;
      for (let k = 2; taken.has(name); k++) name = `${base} ${k}`;
      taken.add(name);
      const sheet = where === "layout" || where === "masterLayout";
      const scale = sheet ? undefined : scales.get(owner);
      view = { name, sheet, items: [], ...(scale === undefined ? {} : { scale }) };
      views.set(owner, view);
    }
    return view;
  };
  /** where a drafting item is drawn: its story's plan, or its view's layer; null for a hotlinked module's own copy, and for a
   *  schedule's (the dimensions on its pictures of elements, each about its own element: they have no place but its rows) */
  const sinkOf = (p: DraftPlacement): Sink | null => {
    const where = p.ownerKind;
    if (where === "hotlinkModule" || where === "iesCommon") return null;
    if (where && where !== "floorPlan" && p.owner) {
      const view = viewFor(p.owner, where);
      const items = view.items;
      return {
        scale: view.sheet ? 1 : (view.scale ?? PLAN_SCALE),
        put: (category, shape, attrs, gradient, line, symbol) => {
          const item: ArchicadView["items"][number] = { category, shape, attrs, ...(gradient ? { gradient } : {}), ...(line ? { lineType: line } : {}), ...(symbol ? { symbol } : {}) };
          items.push(item);
          if (order.pending) setDrawOrder(item, order.pending);
        },
      };
    }
    const storey = storeyOf(p.floor, p.story);
    if (storey === null) return null;
    let sink = planSinks.get(storey);
    if (!sink) planSinks.set(storey, (sink = { scale: PLAN_SCALE, put: (category, shape, attrs, gradient, line, symbol) => draw(storey, category, shape, attrs, gradient, line, symbol) }));
    return sink;
  };
  return { views, viewFor, sinkOf };
}

/** The drafting's lines, arcs, polylines and splines, each in its line type (putLined) on the sink its element is drawn on. */
export function draftingLines(d: Drafting, setup: ArchicadSetup, sinkOf: DraftingSinks["sinkOf"], order: { pending: DrawOrder | null }): void {
  const { categoryOf, penOf, putLined } = setup;
  for (const l of d.lines) {
    const out = sinkOf(l);
    order.pending = draftOrder(l);
    if (out) putLined(out, categoryOf(l.layer), { kind: "line", a: draftPoint(l.begin.x, l.begin.y), b: draftPoint(l.end.x, l.end.y) }, penOf(l.pen), l.lineType);
  }
  for (const arc of d.arcs) {
    const out = sinkOf(arc);
    order.pending = draftOrder(arc);
    if (out) putLined(out, categoryOf(arc.layer), arcShape(arc), penOf(arc.pen), arc.lineType);
  }
  for (const pl of d.polylines) {
    const out = sinkOf(pl);
    order.pending = draftOrder(pl);
    if (!out) continue;
    const runs = draftRings(pl.shape, !pl.closed);
    for (const run of runs) if (run.length >= 2) putLined(out, categoryOf(pl.layer), { kind: "polygon", points: run, closed: pl.closed }, { ...penOf(pl.pen), fillPattern: 0 }, pl.lineType);
  }
  for (const sp of d.splines) {
    const out = sinkOf(sp);
    order.pending = draftOrder(sp);
    if (out && sp.points.length >= 4) putLined(out, categoryOf(sp.layer), { kind: "polygon", points: splinePoints(sp.points, sp.handles), closed: false }, { ...penOf(sp.pen), fillPattern: 0 }, sp.lineType);
  }
}

/**
 * archicadDrafting's fills, texts, dimensions, level dimensions and hotspots (after its lines, arcs, polylines and splines):
 * each element on the sink its element is drawn on (sinkOf), in its drawing order (`order.pending`), with the approximations
 * the loops make. `attributeFills` are the file's fill definitions, `palette` gives an image fill's colour index from its
 * picture's average colour (`imageColors`, by imageFileKey).
 */
export function draftingMarks(d: Drafting, setup: ArchicadSetup, attributeFills: readonly ArchicadFill[], sinkOf: DraftingSinks["sinkOf"], order: { pending: DrawOrder | null }, palette: PaletteOf, imageColors?: ReadonlyMap<string, Rgb255>): void {
  const { approx, categoryOf, penOf, colorOfPen, gradientOf, lineOf } = setup;
  const fills = new Map(attributeFills.map((f) => [f.index, f]));
  let hatched = 0;
  let averaged = 0;
  for (const f of d.fills) {
    const out = sinkOf(f);
    order.pending = draftOrder(f);
    if (!out) continue;
    const contours = draftRings(f.shape, false).filter((ring) => ring.length >= 3);
    if (!contours.length) continue;
    const category = categoryOf(f.layer);
    const def = fills.get(f.fill);
    const kind = def?.kind ?? "solid";
    // a solid fill in its pen; a vectorial or symbol fill's lines in its pen over its background; a
    // gradient as a gradient; an image fill as its background
    const imageColor = kind === "image" && def?.image ? imageColors?.get(imageFileKey(def.image)) : undefined;
    if (imageColor) averaged++;
    const fillColor = imageColor ? palette(imageColor) : kind === "empty" ? (f.backgroundPen >= 0 ? colorOfPen(f.backgroundPen) : undefined) : kind === "solid" || ((kind === "linear-gradient" || kind === "radial-gradient") && f.backgroundPen < 0) ? colorOfPen(f.pen) : f.backgroundPen >= 0 ? colorOfPen(f.backgroundPen) : undefined;
    const unit = M * (def?.scaled ? 1 : out.scale);
    const symbol = kind === "symbol" && def?.symbol ? symbolStrokes(contours, def, f, unit, 0.25 * out.scale) : null;
    const strokes = kind === "vectorial" && def?.lines.length ? hatchStrokes(contours, def, f, unit) : symbol?.strokes ?? null;
    const gradient = kind === "linear-gradient" || kind === "radial-gradient" ? gradientOf(def!, f, contours) : undefined;
    if (kind !== "solid" && kind !== "empty" && kind !== "symbol" && !strokes && !gradient && !imageColor) hatched++;
    const contour = f.contourShown ? penOf(f.contourPen) : null;
    const contourLine = f.contourShown ? lineOf(f.contourLineType) : undefined;
    if (fillColor !== undefined) {
      const shape = contours.length > 1 ? keyhole(contours[0], contours.slice(1)) : contours[0];
      out.put(category, { kind: "polygon", points: shape, closed: true }, { fillPattern: 1, fillFore: fillColor, fillBack: fillColor, lineStyle: contour && contours.length === 1 ? 2 : 0, ...(contour && contours.length === 1 ? contour : {}) }, gradient, contour && contours.length === 1 ? contourLine : undefined);
      if (contour && contours.length > 1) for (const ring of contours) out.put(category, { kind: "polygon", points: ring, closed: true }, { ...contour, fillPattern: 0 }, undefined, contourLine);
    } else if (contour) for (const ring of contours) out.put(category, { kind: "polygon", points: ring, closed: true }, { ...contour, fillPattern: 0 }, undefined, contourLine);
    // a symbol fill's filled shapes, in its pen
    for (const sh of symbol?.filled ?? []) {
      const color = colorOfPen(f.pen);
      out.put(category, { kind: "polygon", points: sh.length > 1 ? keyhole(sh[0], sh.slice(1)) : sh[0], closed: true }, { fillPattern: 1, fillFore: color, fillBack: color, lineStyle: 0 });
    }
    // the hatch
    for (const shape of strokesShapes(strokes ?? [])) out.put(category, shape, { ...penOf(f.pen), fillPattern: 0 });
  }
  if (hatched) approx("image fills whose image couldn't be opened are their background colour");
  if (averaged) approx("image fills are their image's average colour");
  // A label's text belongs to its label: it keeps no view, story or layer of its own, so it is drawn where the label is. Its
  // point is in that view's coordinates, except that (0, 0) means the label alone says where it goes, which isn't read.
  const labelOf = new Map(d.labels.map((l) => [l.text, l]));
  for (const t of d.texts) {
    if (!t.content.trim()) continue;
    const owned = t.owner === null && t.floor === null;
    const label = owned ? labelOf.get(t.guid) : undefined;
    if (owned && t.point.x === 0 && t.point.y === 0) {
      setup.skip(label ? "label texts" : "texts");
      continue;
    }
    const place = label ?? t;
    const out = sinkOf(place);
    order.pending = draftOrder(place);
    if (!out) continue;
    const run = t.runs[0];
    const justify = t.paragraphs[0]?.justify;
    // a size of the drawing's own is in metres there, whatever its scale
    const unit = run && !t.onPaper ? M : out.scale;
    // its lines start, centre or end on its point: moved there along its box from the anchor. Its height hangs from the anchor itself
    const hAlign = justify === "center" ? 2 : justify === "right" ? 3 : 1;
    const at = draftPoint(t.point.x, t.point.y);
    const along = ((hAlign - 1 - t.anchorSide) / 2) * t.width * unit;
    if (along) {
      at.x += along * Math.cos(t.angle);
      at.y += along * Math.sin(t.angle);
    }
    out.put(
      categoryOf(place.layer),
      { kind: "text", at, text: t.content, height: Math.max(1, (run?.size ?? 2.5) * unit * FONT_SIZE), angle: deg(t.angle), hAlign, vAlign: 5 - 2 * t.anchorHeight },
      run ? penOf(run.pen) : undefined,
    );
  }
  for (const dim of d.dimensions) {
    const out = sinkOf(dim);
    order.pending = draftOrder(dim);
    if (!out) continue;
    const on = dim.points.map((p) => p.onLine).filter((p) => p !== null);
    if (on.length < 2) continue;
    const category = categoryOf(dim.layer);
    const line = on.map((p) => draftPoint(p.x, p.y));
    out.put(category, { kind: "line", a: line[0], b: line.at(-1)! });
    const tick = 1.25 * out.scale;
    const len = Math.hypot(dim.direction.x, dim.direction.y) || 1;
    const u = { x: dim.direction.x / len, y: dim.direction.y / len };
    for (const p of dim.points) {
      if (!p.onLine) continue;
      const q = line[on.indexOf(p.onLine)];
      // its witness line from the measured point, when that is known, and a tick
      if (!p.element && (p.point.x || p.point.y)) out.put(category, { kind: "line", a: draftPoint(p.point.x, p.point.y), b: q });
      out.put(category, { kind: "line", a: { x: q.x - ((u.x - u.y) * tick) / 2, y: q.y - ((u.y + u.x) * tick) / 2 }, b: { x: q.x + ((u.x - u.y) * tick) / 2, y: q.y + ((u.y + u.x) * tick) / 2 } });
    }
    for (let k = 1; k < line.length; k++) {
      const [p, q] = [line[k - 1], line[k]];
      const value = Math.hypot(q.x - p.x, q.y - p.y);
      if (value < 0.5) continue;
      out.put(category, {
        kind: "text",
        at: { x: (p.x + q.x) / 2 - u.y * tick * 0.4, y: (p.y + q.y) / 2 + u.x * tick * 0.4 },
        text: String(Math.round(value)),
        height: 2 * out.scale * FONT_SIZE,
        hAlign: 2,
        angle: uprightDeg(Math.atan2(u.y, u.x)),
      });
    }
  }
  if (d.dimensions.length) approx("dimensions are lines and texts");
  for (const lv of d.levelDimensions) {
    const out = sinkOf(lv);
    order.pending = draftOrder(lv);
    if (!out) continue;
    const at = draftPoint(lv.point.x, lv.point.y);
    out.put(categoryOf(lv.layer), { kind: "locus", at });
    if (lv.level !== null) out.put(categoryOf(lv.layer), { kind: "text", at: { x: at.x + out.scale, y: at.y + out.scale }, text: `${lv.level >= 0 ? "+" : ""}${lv.level.toFixed(2)}`, height: 2 * out.scale * FONT_SIZE });
  }
  for (const h of d.hotspots) {
    const out = sinkOf(h);
    order.pending = draftOrder(h);
    if (out) out.put(categoryOf(h.layer), { kind: "locus", at: draftPoint(h.point.x, h.point.y) });
  }
}

/** The most dashes one of a hatch's polylines takes: a drawing's polyline holds 65,535 points, and is left out with more. */
const MAX_POLYLINE_STROKES = 16_000;

/**
 * A hatch as shapes: a polyline through its dashes, the joins between dashes hidden, as Vectorworks keeps hatch strokes; and
 * another for every MAX_POLYLINE_STROKES more (the ground of a long section at 1:50 has 114,000).
 */
function strokesShapes(strokes: readonly [Pt, Pt][]): NewShape[] {
  const shapes: NewShape[] = [];
  for (let from = 0; from < strokes.length; from += MAX_POLYLINE_STROKES) {
    const part = strokes.slice(from, from + MAX_POLYLINE_STROKES);
    shapes.push({ kind: "polyline", points: part.flat(), closed: false, ...(part.length > 1 ? { hidden: part.slice(1).map((_, i) => 2 * i + 1) } : {}) });
  }
  return shapes;
}

/**
 * The view kinds whose element drawings are drawn. A plan's and a layout's are not (their elements are drawn on the plan), nor a
 * schedule's: those are the pictures in its rows, one element each, all about one point (archicadPlacedPictures draws a placed one).
 */
const DRAWN_VIEW_KINDS: ReadonlySet<string> = new Set(["section", "elevation", "interiorElevation", "document3d"]);

/** The stacking level Archicad gives the building's own elements (a picture's is 5 until someone moves it). */
const BUILDING_LEVEL = 7;

/** Whether a picture lies behind the building Archicad draws in its view: a sky pasted behind an elevation. */
const behindBuilding = (p: PlacedPicture): boolean => p.order < BUILDING_LEVEL && DRAWN_VIEW_KINDS.has(p.ownerKind ?? "");

/**
 * The look of a view drawing's fill, or null for one that shows nothing. A solid fill is its pen's colour (a gradient with no
 * background too, as the drafting's are), any other its background's: a pen's colour, the window's (white), or the colour the
 * fill itself stores, which is its surface's. Most surfaces are empty fills over that colour. A partly solid fill (25 %, a
 * shadow's) is its pen's colour mixed with its background's by its share, or see-through by it over a transparent one.
 */
function viewFillLook(setup: ArchicadSetup, attributes: ArchicadAttributes, palette: PaletteOf): { look: (fills: Fills, k: number) => Partial<Attributes> | null; inPen: (pen: number) => Partial<Attributes> | null } {
  const { colorOfPen } = setup;
  const defs = new Map(attributes.fills.map((f) => [f.index, f]));
  const pens = new Map(attributes.pens.modelPens.map((p) => [p.index, p.color]));
  // one object for each colour and opacity: a view has up to hundreds of thousands of fills
  const looks = new Map<number, Partial<Attributes>>();
  const lookOf = (color: number | undefined, opacity: number): Partial<Attributes> | null => {
    if (color === undefined || opacity <= 0) return null;
    const key = color * 128 + opacity;
    let look = looks.get(key);
    if (!look) looks.set(key, (look = { fillPattern: 1, fillFore: color, fillBack: color, lineStyle: 0, ...(opacity < 100 ? { fillOpacity: opacity } : {}) }));
    return look;
  };
  const look = (fills: Fills, k: number): Partial<Attributes> | null => {
    const back = fills.backgrounds[k]!;
    const own = back === BACK_WINDOW ? WHITE : back === BACK_OWN ? { r: fills.rgb[3 * k]!, g: fills.rgb[3 * k + 1]!, b: fills.rgb[3 * k + 2]! } : undefined;
    const behind = own ?? pens.get(back);
    const def = defs.get(fills.fills[k]!);
    const kind = def?.kind ?? "solid";
    const pen = fills.pens[k]!;
    const ink = pens.get(pen);
    const share = !ink ? 0 : kind === "solid" ? (def ? def.percent : 1) : (kind === "linear-gradient" || kind === "radial-gradient") && !behind ? 1 : 0;
    if (ink && share >= 1) return lookOf(colorOfPen(pen), 100);
    if (!behind) return ink && share > 0 ? lookOf(colorOfPen(pen), Math.round(100 * share)) : null;
    if (!ink || share <= 0) return lookOf(own ? palette(own) : colorOfPen(back), 100);
    const mix = (a: number, b: number): number => Math.round(a * share + b * (1 - share));
    return lookOf(palette({ r: mix(ink.r, behind.r), g: mix(ink.g, behind.g), b: mix(ink.b, behind.b) }), 100);
  };
  return { look, inPen: (pen) => lookOf(colorOfPen(pen), 100) };
}

/**
 * Where a view drawing's fill places its pattern, for hatchStrokes and symbolStrokes (`unit` as they take it): from its own
 * origin along its own vectors, or from the view's origin. A symbol fill sized by its vectors (a composite's skin: one cell of
 * insulation across its thickness, however thick) has them scaled so its cell is as wide or as high as they are long.
 */
function viewFillPattern(fills: Fills, k: number, def: ArchicadFill, unit: number): { origin: Pt; matrix: [number, number, number, number] } {
  const at = 7 * (fills.patternOf[k]! - 1);
  if (at < 0) return { origin: { x: 0, y: 0 }, matrix: [1, 0, 0, 1] };
  const n = fills.patterns;
  const flags = n[at]!;
  const [m00, m10, m01, m11] = [n[at + 3]!, n[at + 4]!, n[at + 5]!, n[at + 6]!];
  let fx = 1;
  let fy = 1;
  if (def.symbol) {
    const width = Math.abs(def.symbol.x.x * def.spacing.x * unit);
    const height = Math.abs(def.symbol.y.y * def.spacing.y * unit);
    const byWidth = (flags & PATTERN_WIDTH) !== 0 && width > 0;
    const byHeight = (flags & PATTERN_HEIGHT) !== 0 && height > 0;
    if (byWidth) fx = M / width;
    if (byHeight) fy = M / height;
    if ((flags & PATTERN_PROPORTION) !== 0 && byWidth !== byHeight) {
      const lx = Math.hypot(m00, m10);
      const ly = Math.hypot(m01, m11);
      if (byHeight && lx > 0) fx = (ly * fy) / lx;
      if (byWidth && ly > 0) fy = (lx * fx) / ly;
    }
  }
  return { origin: { x: n[at + 1]!, y: n[at + 2]! }, matrix: [m00 * fx, m10 * fx, m01 * fy, m11 * fy] };
}

const WHITE = { r: 255, g: 255, b: 255 };

/**
 * Archicad's own drawing of each element in each section, elevation, interior elevation and 3D document (geometry.ts): its
 * lines, arcs, polylines and fills, on its view's layer (draftingSinks makes it, named as the drafting names views), in the view's
 * coordinates: the drawing's points are the view's plane in metres, x along the cut line and y the height, as the file stores them.
 * Pens are the drafting's; a fill's colour is viewFillLook's, its hatch over it placed by viewFillPattern. As the file keeps each drawing, its fills are under its lines, and
 * every drawing's fills are under every drawing's lines: Archicad has taken the hidden parts out, so only the edges meet. That is
 * so for the drawings the view shows; the others are left out, unless the view has no other (not rebuilt yet, it seems). Its
 * category is the view's "Archicad Layer" (the element's layer isn't kept with the drawing). Its items come first in the view,
 * under the drafting's. Returns how many drawings were drawn.
 */
export function archicadViewDrawings(geometry: Geometry, databases: ReadonlyMap<string, DatabaseKind>, sinkOf: DraftingSinks["sinkOf"], setup: ArchicadSetup, attributes: ArchicadAttributes, palette: PaletteOf): number {
  const { approx, categoryOf, penOf } = setup;
  const { look: fillLook, inPen } = viewFillLook(setup, attributes, palette);
  const fillDefs = new Map(attributes.fills.map((f) => [f.index, f]));
  const made = new Set<ViewDrawing>();
  const shown = geometry.drawings.filter((g) => !g.hidden);
  const shownIn = new Set(shown.map((g) => g.view));
  const drawings = [...shown, ...geometry.drawings.filter((g) => g.hidden && !shownIn.has(g.view))];
  // a polyline's and a fill's attributes, one object for each pen (as penOf keeps a line's): a view has up to hundreds of thousands
  const polylineAttrs = new Map<number, Partial<Attributes>>();
  const polylineOf = (pen: number): Partial<Attributes> => {
    let attrs = polylineAttrs.get(pen);
    if (!attrs) polylineAttrs.set(pen, (attrs = { ...penOf(pen), fillPattern: 0 }));
    return attrs;
  };
  type Put = (shape: NewShape, attrs: Partial<Attributes>) => void;
  const each = (draw: (g: ViewDrawing, put: Put, scale: number) => void): void => {
    for (const g of drawings) {
      if (!g.view) continue;
      const where = databases.get(g.view);
      if (!where || !DRAWN_VIEW_KINDS.has(where)) continue;
      const out = sinkOf({ guid: g.id, story: null, layer: null, order: null, sequence: null, owner: g.view, ownerKind: where, floor: null, group: null });
      if (!out) continue;
      const category = categoryOf(null);
      let any = false;
      draw(g, (shape, attrs) => {
        out.put(category, shape, attrs);
        any = true;
      }, out.scale);
      if (any) made.add(g);
    }
  };
  each((g, put, scale) => {
    for (let k = 0; k < g.fills.pens.length; k++) {
      const contours = fillContours(g.fills, k).map((c) => {
        const ring: Pt[] = [];
        for (let p = 0; p + 1 < c.length; p += 2) ring.push(draftPoint(c[p]!, c[p + 1]!));
        return ring;
      }).filter((ring) => ring.length >= 3);
      if (!contours.length) continue;
      const look = fillLook(g.fills, k);
      if (look) put({ kind: "polygon", points: contours.length > 1 ? keyhole(contours[0]!, contours.slice(1)) : contours[0]!, closed: true }, look);
      // a cut part's hatch over its background, as the drafting's fills have theirs: a symbol fill's filled shapes, then the strokes
      const def = fillDefs.get(g.fills.fills[k]!);
      if (def?.kind !== "vectorial" && def?.kind !== "symbol") continue;
      const unit = M * (def.scaled ? 1 : scale);
      const placed = viewFillPattern(g.fills, k, def, unit);
      const symbol = def.kind === "symbol" ? symbolStrokes(contours, def, placed, unit, 0.25 * scale) : null;
      const strokes = def.kind === "vectorial" ? hatchStrokes(contours, def, placed, unit) : symbol?.strokes;
      const pen = g.fills.pens[k]!;
      const ink = inPen(pen);
      if (ink) for (const sh of symbol?.filled ?? []) put({ kind: "polygon", points: sh.length > 1 ? keyhole(sh[0]!, sh.slice(1)) : sh[0]!, closed: true }, ink);
      for (const shape of strokesShapes(strokes ?? [])) put(shape, polylineOf(pen));
    }
  });
  each((g, put) => {
    for (let i = 0; i < g.linePens.length; i++) {
      const at = 4 * i;
      put({ kind: "line", a: draftPoint(g.lines[at]!, g.lines[at + 1]!), b: draftPoint(g.lines[at + 2]!, g.lines[at + 3]!) }, penOf(g.linePens[i]!));
    }
    for (let i = 0; i < g.arcPens.length; i++) {
      const at = 7 * i;
      const whole = g.arcs[at + 5] === g.arcs[at + 6];
      put(arcShape({ center: { x: g.arcs[at]!, y: g.arcs[at + 1]! }, radius: g.arcs[at + 2]!, axisAngle: g.arcs[at + 4]!, ratio: g.arcs[at + 3]!, beginAngle: g.arcs[at + 5]!, endAngle: g.arcs[at + 6]!, reflected: false, whole }), penOf(g.arcPens[i]!));
    }
    const pl = g.polylines;
    for (let k = 0; k < pl.pens.length; k++) {
      const from = pl.starts[k]!;
      const to = pl.starts[k + 1]!;
      if (to - from < 2) continue;
      const points: Pt[] = [];
      for (let p = from; p < to; p++) points.push(draftPoint(pl.points[2 * p]!, pl.points[2 * p + 1]!));
      const closed = to - from > 2 && points[0]!.x === points[points.length - 1]!.x && points[0]!.y === points[points.length - 1]!.y;
      put({ kind: "polygon", points: closed ? points.slice(0, -1) : points, closed }, polylineOf(pl.pens[k]!));
    }
  });
  if (made.size) approx("views: Archicad's own drawings of the elements, on each view's layer, in one category");
  return made.size;
}

/**
 * The placed drawings read from their pictures (drawingPictures.ts: schedules, indexes, 3D views, drawings from files), each on a
 * layer of its own as Archicad last drew it, at its view's size (a schedule's is its size on paper), a schedule or an index with
 * its table. Its colours and weights are its picture's own pens', its line types the project's of the same name. Its pictures and
 * PDF pages are the view's files; then fills and solid lines, in the picture's order, then dashed lines and texts, all in the
 * "Archicad Layer" category.
 */
export function archicadPlacedPictures(pictures: DrawnPictures, lineTypes: ArchicadAttributes["lineTypes"], viewFor: DraftingSinks["viewFor"], setup: ArchicadSetup, palette: PaletteOf): void {
  if (!pictures.drawings.length) return;
  const { approx, categoryOf, lineOf } = setup;
  const category = categoryOf(null);
  const typeOf = new Map(lineTypes.map((t) => [t.name, t.index]));
  const inPen = (pen: PicturePen): Partial<Attributes> => ({ penFore: palette(pen.color), lineWeight: Math.max(1, Math.round(pen.weight * MILS)), fillPattern: 0 });
  for (const s of pictures.drawings) {
    const view = viewFor(s.guid, "drawing");
    if (s.table) view.table = s.table;
    const over: ArchicadView["items"] = [];
    for (const m of s.marks) {
      if (m.kind === "text") {
        const share = m.justify === "center" ? 0.5 : m.justify === "right" ? 1 : 0;
        const at = draftPoint(m.corner[0] + m.along[0] * share + m.up[0] / 2, m.corner[1] + m.along[1] * share + m.up[1] / 2);
        const shape: NewShape = { kind: "text", at, text: m.lines.join("\r"), height: m.size, angle: deg(Math.atan2(m.along[1], m.along[0])), hAlign: share === 0.5 ? 2 : share === 1 ? 3 : 1, vAlign: 3 };
        over.push({ category, shape, attrs: { penFore: palette(m.color) } });
        continue;
      }
      if (m.kind === "fill") {
        const contours = draftRings(m.shape, false).filter((ring) => ring.length >= 3);
        if (!contours.length) continue;
        const color = palette(m.color);
        view.items.push({ category, shape: { kind: "polygon", points: contours.length > 1 ? keyhole(contours[0]!, contours.slice(1)) : contours[0]!, closed: true }, attrs: { fillPattern: 1, fillFore: color, fillBack: color, lineStyle: 0, ...(m.opacity < 100 ? { fillOpacity: m.opacity } : {}) } });
        continue;
      }
      if (m.kind === "image" || m.kind === "pdf") {
        const a = draftPoint(m.box[0]!, m.box[1]!);
        const b = draftPoint(m.box[2]!, m.box[3]!);
        const picture = m.kind === "image" ? { mime: m.mime, width: m.width, height: m.height } : { mime: "application/pdf", width: 0, height: 0 };
        (view.files ??= []).push({ mime: picture.mime, bytes: m.bytes, x0: a.x, y0: a.y, x1: b.x, y1: b.y, width: picture.width, height: picture.height });
        continue;
      }
      let shape: NewShape;
      if (m.kind === "arc") {
        const [x, y, radius, ratio, axisAngle, beginAngle, endAngle] = m.arc as unknown as [number, number, number, number, number, number, number];
        shape = arcShape({ center: { x, y }, radius, axisAngle, ratio, beginAngle, endAngle, reflected: m.reflected, whole: beginAngle === endAngle });
      } else {
        const points: Pt[] = m.kind === "curve" ? (draftRings(m.shape, true)[0] ?? []) : [];
        if (m.kind === "path") for (let k = 0; k < m.points.length; k += 2) points.push(draftPoint(m.points[k]!, m.points[k + 1]!));
        if (points.length < 2) continue;
        const closed = points.length > 2 && points[0]!.x === points[points.length - 1]!.x && points[0]!.y === points[points.length - 1]!.y;
        shape = points.length === 2 ? { kind: "line", a: points[0]!, b: points[1]! } : { kind: "polygon", points: closed ? points.slice(0, -1) : points, closed };
      }
      const attrs = inPen(m.pen);
      const type = m.line === null ? undefined : typeOf.get(m.line);
      const line = type === undefined ? undefined : lineOf(type);
      if (line) over.push({ category, shape, attrs, lineType: line });
      else view.items.push({ category, shape, attrs });
    }
    for (const it of over) view.items.push(it);
  }
  if (pictures.drawings.some((s) => s.kind)) approx("schedules, indexes and 3D views on layouts: as Archicad last drew them");
}

/**
 * The placed pictures (pictures.ts): each picture on the sink its owner is drawn on, in its drawing order, as an image shape
 * stretched over its box (the box's corners in the owner's units, drawn as the drafting's points are). A picture without its
 * image (its data record not found, or not a PNG or JPEG) is not drawn.
 */
export function draftingPictures(placed: readonly PlacedPicture[], setup: ArchicadSetup, sinkOf: DraftingSinks["sinkOf"], order: { pending: DrawOrder | null }, keyed = true): void {
  for (const p of placed) {
    const out = sinkOf(p);
    order.pending = keyed ? draftOrder(p) : null;
    if (!out || !p.image) continue;
    const a = draftPoint(p.x0, p.y0);
    const b = draftPoint(p.x1, p.y1);
    out.put(setup.categoryOf(p.layer), { kind: "image", x0: a.x, y0: a.y, x1: b.x, y1: b.y, bytes: p.image.bytes, mime: p.image.mime, width: p.image.width, height: p.image.height });
  }
}

/**
 * The autotexts a title block's texts hold, which Archicad replaces with values when it prints. The keys, in one place:
 *   - a Project Info key (PROJECTNAME, SITECITY…, autotext-SITE-1 for a custom field): its value, or empty when it has none;
 *   - LAYOUTID and LAYOUTNAME, on a layout's own sheet: the sheet's number and name (the navigator's "<number> <name>");
 *   - SHORTDATE: the day the file was saved, as day/month/year in UTC (a stand-in for the date Archicad prints on the sheet).
 * A key none of these fills stays as it is (and is listed in the approximation). <PROPERTY-…> keys (element properties) stay
 * as they are too. A master layout's own sheet fills only Project Info and SHORTDATE: the layout keys have no single layout.
 */
const AUTOTEXT = /<(PROPERTY-[0-9A-Fa-f-]+|autotext-[0-9A-Za-z-]+|[A-Z][A-Z0-9_]*)>/g;

/** The day a time falls on, day/month/year in UTC (SHORTDATE). */
function shortDate(day: Date): string {
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${two(day.getUTCDate())}/${two(day.getUTCMonth() + 1)}/${day.getUTCFullYear()}`;
}

/** A deep copy of a view item's value: its arrays, typed arrays and plain objects copied, the rest as they are. */
function copied<T>(v: T): T {
  if (Array.isArray(v)) return v.map(copied) as T;
  if (ArrayBuffer.isView(v)) return (v as unknown as { slice(): T }).slice();
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = copied(x);
    return o as T;
  }
  return v;
}

/** A copy of a view item, its own object (and its drawing order kept), for a layout that shows its master's item. */
function copyItem(item: ArchicadView["items"][number]): ArchicadView["items"][number] {
  const copy = copied(item);
  const order = drawOrderOf(item);
  if (order) setDrawOrder(copy, order);
  return copy;
}

/** What each autotext key of a view fills to: null leaves the key as it is. `sheet` is a layout's own sheet (null on a master layout). */
function autotextFill(source: AutotextSource, sheet: { readonly number: string; readonly name: string } | null): (key: string) => string | null {
  return (key) => {
    if (sheet && key === "LAYOUTID") return sheet.number;
    if (sheet && key === "LAYOUTNAME") return sheet.name;
    if (key === "SHORTDATE") return source.saved ? shortDate(source.saved) : null;
    return source.project.get(key) ?? null;
  };
}

/** A text with its autotexts filled (`fill`), each key left as it is that `fill` leaves; `left` collects those keys once each, in order. */
function fillAutotexts(text: string, fill: (key: string) => string | null, left: string[]): string {
  return text.replace(AUTOTEXT, (whole, key: string) => {
    const value = fill(key);
    if (value !== null) return value;
    if (!left.includes(key)) left.push(key);
    return whole;
  });
}

/** A view's texts with their autotexts filled. One that is left with nothing in it prints nothing, so it goes: a drawing holds no empty text. */
function fillTexts(view: ArchicadView, fill: (key: string) => string | null, left: string[]): void {
  let empty = false;
  for (const it of view.items) {
    if (it.shape.kind !== "text") continue;
    const text = fillAutotexts(it.shape.text, fill, left);
    if (!text) empty = true;
    it.shape = { ...it.shape, text };
  }
  if (empty) view.items = view.items.filter((it) => it.shape.kind !== "text" || it.shape.text !== "");
}

/** The approximation's list of the keys left as they are: each <KEY>, a property key as <PROPERTY-…>. */
function leftAutotexts(left: readonly string[]): string {
  return left.map((key) => `<${key.startsWith("PROPERTY-") ? "PROPERTY-…" : key}>`).join(", ");
}

/**
 * The drafting of archicadBuilding (after archicadObjects): every drafting item on its story's plan, or in its view, with its
 * pens and line types, its fills, texts, dimensions, level dimensions, hotspots and zones, the objects in views, the cameras,
 * and the textures of the materials drawn (`order` holds the drawing order each item gets while its loop runs).
 */
export function archicadDrafting(
  r: ArchicadRead,
  setup: ArchicadSetup,
  parts: { walls: ReturnType<typeof archicadWalls>["walls"]; slabs: ReturnType<typeof archicadSlabs>["slabs"]; objects: BuildingObject[] },
  stage: ReturnType<typeof archicadObjects>,
  draw: DraftDraw,
  order: { pending: DrawOrder | null },
  outlineAttrs: Partial<Attributes>,
  palette: PaletteOf,
  imageColors?: ReadonlyMap<string, Rgb255>,
  textureImages?: ReadonlyMap<string, TextureImage>,
): { views: ArchicadView[]; cameras: ArchicadCamera[]; textures: TextureImage[]; textured: boolean } {
  const { approx, categoryOf, materials } = setup;
  const a = r.attributes;
  const { walls, slabs, objects } = parts;
  const { openings, inViews, stamps, runOf, objectFrame, planLook, gridMarker } = stage;
  // ---- drafting: on its story's plan, or in its view (a layer of its own) ---------------------------
  const d = r.drafting;
  const names = new Map(d.databaseNames);
  const scales = placedScales(r.placedDrawings?.placed ?? [], r.drawingPictures?.shownBy);
  // a drawing read from its picture is a view of its own
  for (const s of r.drawingPictures?.drawings ?? []) if (s.name) names.set(s.guid, s.name);
  const { views, viewFor, sinkOf } = draftingSinks(setup, draw, order, names, scales);
  draftingLines(d, setup, sinkOf, order);
  draftingMarks(d, setup, a.fills, sinkOf, order, palette, imageColors);
  const pictures = r.pictures?.placed ?? [];
  draftingPictures(pictures.filter((p) => !behindBuilding(p)), setup, sinkOf, order);
  let schedules = 0;
  for (const kind of d.databases?.values() ?? []) if (kind === "iesCommon") schedules++;
  setup.skip("schedules", schedules - (r.drawingPictures?.drawings.filter((s) => s.kind === "IESV").length ?? 0));
  // the pictures behind the building, then Archicad's own drawings of the views: these go first in each view, under the drafting's
  // (the views keep their order), with no drawing order, so they stay first when the view is sorted
  const before = new Map([...views].map(([guid, v]) => [guid, v.items.length]));
  draftingPictures(pictures.filter(behindBuilding).sort((p, q) => p.order - q.order || p.sequence - q.sequence), setup, sinkOf, order, false);
  if (r.geometry && d.databases) {
    order.pending = null;
    archicadViewDrawings(r.geometry, d.databases, sinkOf, setup, a, palette);
  }
  for (const [guid, v] of views) {
    const n = before.get(guid) ?? 0;
    if (v.items.length <= n) continue;
    // the drafting's own go behind, item by item: a view can hold hundreds of thousands, too many to spread as arguments
    for (const it of v.items.splice(0, n)) v.items.push(it);
  }
  for (const z of d.zones) {
    const out = sinkOf(z);
    order.pending = draftOrder(z);
    if (!out) continue;
    const contours = draftRings(z.shape, false).filter((ring) => ring.length >= 3);
    if (!contours.length) continue;
    const category = categoryOf(z.layer);
    for (const ring of contours) out.put(category, { kind: "polygon", points: ring, closed: true }, outlineAttrs);
    // its stamp's plan symbol where the stamp draws one, else the zone's name, number and area
    const stamp = z.stamp ? stamps.get(z.stamp) : undefined;
    const run = stamp ? runOf(stamp, () => objectRunKeyTs(stamp)) : null;
    const symbol = stamp && run ? partPlan(run, objectFrame(stamp, [stamp.position.x * M, stamp.position.y * M, 0], run), planLook) : [];
    for (const it of symbol) out.put(categoryOf(stamp!.layer), it.shape, it.attrs);
    if (symbol.some((it) => it.shape.kind === "text")) continue;
    const c0 = centroid(contours[0]);
    const label = [z.name.trim(), z.number.trim()].filter(Boolean).join("\r");
    const m2 = (Math.abs(area2(contours[0])) - contours.slice(1).reduce((s, h2) => s + Math.abs(area2(h2)), 0)) / 2 / 1e6;
    out.put(category, { kind: "text", at: c0, text: `${label}${label ? "\r" : ""}${m2.toFixed(2)} m²`, height: 2.5 * out.scale * FONT_SIZE, hAlign: 2 });
  }
  order.pending = null;
  // objects in a view: their plan symbol there, or their footprint
  for (const { o, kind } of inViews) {
    const out = sinkOf({ guid: o.guid, story: null, layer: o.layer, order: null, sequence: null, owner: o.database, ownerKind: kind, floor: null, group: o.group });
    if (!out) continue;
    const category = categoryOf(o.layer);
    const corner: Vec = [o.position.x * M, o.position.y * M, 0];
    const run = runOf(o, () => objectRunKeyTs(o));
    const symbol = run ? partPlan(run, objectFrame(o, corner, run), planLook) : [];
    const grid = !run ? gridMarker(o, out.scale) : null;
    if (symbol.length) for (const it of symbol) out.put(category, it.shape, it.attrs);
    else if (grid) for (const it of grid) out.put(category, it.shape, it.attrs);
    else if (o.a > 0 || o.b > 0) {
      const dir = { x: Math.cos(o.angle) * (o.mirrored ? -1 : 1), y: Math.sin(o.angle) * (o.mirrored ? -1 : 1) };
      out.put(category, { kind: "polygon", points: footprint(corner, dir, { x: -Math.sin(o.angle), y: Math.cos(o.angle) }, o.a * M, o.b * M), closed: true }, outlineAttrs);
    }
  }
  // cameras: where they stand and look, from Project Zero (a hotlinked module's own are its copy's)
  const cameras: ArchicadCamera[] = d.cameras
    .filter((cam) => cam.ownerKind !== "hotlinkModule" && cam.viewCone > 0 && cam.viewCone < 180)
    .map((cam) => ({ name: cam.name.trim() || "Camera", eye: [cam.eye.x * M, cam.eye.y * M, cam.eye.z * M], target: [cam.target.x * M, cam.target.y * M, cam.target.z * M], viewCone: cam.viewCone }));
  if (cameras.length) approx("cameras are saved views, each opening in 3D through its camera");

  // the textures of the materials drawn (surfaces are materials one for one), each picture once
  const textures: TextureImage[] = [];
  if (textureImages?.size) {
    const drawn = new Set<number | undefined>([...walls, ...slabs].map(faceMaterial));
    for (const s of slabs) drawn.add(s.sides).add(s.underside);
    for (const o of [...openings, ...objects]) for (const b of o.bodies) drawn.add(b.material);
    const imageAt = new Map<string, number>();
    for (const m of drawn) {
      const t = m === undefined ? null : a.surfaces[m]?.texture;
      const key = t ? imageFileKey(t.name) : "";
      const image = textureImages.get(key);
      if (!t || !image || !(t.width > 0) || !(t.height > 0)) continue;
      if (!imageAt.has(key)) imageAt.set(key, textures.push(image) - 1);
      materials[m!].texture = { image: imageAt.get(key)!, width: round(t.width * M), height: round(t.height * M), rotation: t.rotation };
    }
  }

  const textured = textures.length > 0;

  for (const v of views.values()) sortByDrawOrder(v.items);

  // a layout with a master layout gets its view even when it has no items of its own (a title block drawn only on its master)
  for (const [owner, sheet] of d.sheets) {
    const name = d.databaseNames.get(owner);
    if (sheet.master && name && !views.has(owner)) views.set(owner, { name, sheet: true, items: [] });
  }
  // a layout shows its master layout's items behind its own: copies of them first, in the master's order (a copy each, so no
  // item is shared between views)
  for (const [owner, v] of views) {
    const master = d.sheets.get(owner)?.master;
    const from = master ? views.get(master) : undefined;
    if (from?.items.length) v.items = [...from.items.map(copyItem), ...v.items];
  }
  // the autotexts of every title block's text, a master's copies included: a layout's own sheet fills its layout keys too
  const source = r.planInfo ?? { project: new Map<string, string>(), saved: null };
  const left: string[] = [];
  for (const [owner, v] of views) {
    const kind = d.databases.get(owner);
    if (kind !== "layout" && kind !== "masterLayout") continue;
    const sheet = kind === "layout" ? d.sheets.get(owner) : undefined;
    const fill = autotextFill(source, sheet ? { number: sheet.number ?? "", name: sheet.name } : null);
    fillTexts(v, fill, left);
  }
  if (r.drawingPictures) archicadPlacedPictures(r.drawingPictures, a.lineTypes, viewFor, setup, palette);
  // the project's autotexts in a view's picture too: an add-on's drawing keeps their keys
  for (const s of r.drawingPictures?.drawings ?? []) {
    if (!s.kind) continue;
    const view = views.get(s.guid);
    if (view) fillTexts(view, autotextFill(source, null), left);
  }
  if (left.length) approx(`Some title-block autotexts aren't filled in: ${leftAutotexts(left)}`);

  return { views: placedOnLayouts(r, setup, views), cameras, textures, textured };
}

/** The scale each view, and each drawing read from its picture, is drawn for: that of the first drawing placed of it (a detail placed at 1:10 has texts for 1:10). */
function placedScales(placed: readonly PlacedDrawing[], shownBy?: ReadonlyMap<string, string>): Map<string, number> {
  const scales = new Map<string, number>();
  for (const p of placed) for (const shown of [p.view?.source, shownBy?.get(p.picture ?? "")]) if (shown && !scales.has(shown)) scales.set(shown, 1 / p.scale);
  return scales;
}

/** A placed drawing Archicad hasn't drawn yet has a frame of 2 by 2 inches, in metres. */
const PLACEHOLDER = 0.0508;

/** What a placed drawing left out is called, by its view's kind: schedules and indexes, 3D views, anything else. */
const LEFT_OUT: Readonly<Record<string, string>> = { IESV: "schedules and indexes on layouts", TOCV: "schedules and indexes on layouts", PERS: "3D views on layouts", AXON: "3D views on layouts" };

/**
 * The views that have something in them, each layout's with the drawings placed on it (placedDrawings.ts): its master layout's
 * first, then its own, each in their drawing order. A layout with drawings alone gets its view here. A drawing whose view isn't
 * drawn, and that Archicad kept no picture of or one that doesn't read, is left out and counted.
 */
export function placedOnLayouts(r: Pick<ArchicadRead, "attributes" | "drafting" | "placedDrawings" | "drawingPictures">, setup: ArchicadSetup, views: Map<string, ArchicadView>): ArchicadView[] {
  const { skip, byFloor, categoryOf } = setup;
  const d = r.drafting;
  const layers = new Map(r.attributes.layers.map((l, i) => [l.index, i]));
  const combinations = new Map(r.attributes.layerCombinations.map((c) => [c.name, c]));
  const filled = (v: ArchicadView): boolean => v.items.length > 0 || v.files !== undefined;
  const drawn = (guid: string | null | undefined): guid is string => !!guid && views.has(guid) && filled(views.get(guid)!);
  // each layout's drawings, with the view each shows (null for a story's plan)
  const on = new Map<string, { drawing: ArchicadPlacedView; shows: string | null }[]>();
  const placed = [...(r.placedDrawings?.placed ?? [])].sort((a, b) => a.order - b.order || a.sequence - b.sequence);
  for (const p of placed) {
    const v = p.view;
    const storey = v?.floor ? byFloor.get(v.floor) : undefined;
    // what is drawn of the project's own elements, or its picture
    const picture = r.drawingPictures?.shownBy.get(p.picture ?? "");
    const source = drawn(v?.source) ? v!.source : drawn(picture) ? picture : null;
    if (!p.owner || (p.ownerKind !== "layout" && p.ownerKind !== "masterLayout") || (storey === undefined && !source)) {
      skip((v && LEFT_OUT[v.kind]) ?? "placed drawings whose view isn't drawn");
      continue;
    }
    // a picture shows no more than its view did, whatever its layers
    const hidden = (source && source === picture ? undefined : combinations.get(v?.layerCombination ?? ""))?.layers.flatMap((l) => (l.hidden && layers.has(l.layer) ? [layers.get(l.layer)!] : []));
    const drawing: ArchicadPlacedView = { name: p.name || v?.name || p.file || "", category: categoryOf(p.layer), ...(storey === undefined ? {} : { storey }), ...placedFrame(p), ...(hidden ? { hidden } : {}) };
    const list = on.get(p.owner) ?? on.set(p.owner, []).get(p.owner)!;
    list.push({ drawing, shows: storey === undefined ? source : null });
  }
  for (const owner of on.keys()) {
    if (!views.has(owner)) views.set(owner, { name: d.databaseNames.get(owner) ?? VIEW_NAMES[d.databases.get(owner) ?? ""] ?? "View", sheet: true, items: [] });
  }
  const drawingsOf = (owner: string) => [...(on.get(d.sheets.get(owner)?.master ?? "") ?? []), ...(on.get(owner) ?? [])];
  const kept = [...views].filter(([owner, v]) => filled(v) || drawingsOf(owner).length);
  const place = new Map(kept.map(([owner], i) => [owner, i]));
  for (const [owner, v] of kept) {
    const drawings = drawingsOf(owner);
    const page = d.pages?.get(owner);
    if (page) v.page = { ...page };
    if (drawings.length) v.drawings = drawings.map(({ drawing, shows }) => (shows === null ? { ...drawing } : { ...drawing, view: place.get(shows)! }));
  }
  return kept.map(([, v]) => v);
}

/** A placed drawing's scale, turn, frame and what stands at the middle of it (placedDrawings.ts says how they are stored). */
function placedFrame(p: PlacedDrawing): Pick<ArchicadPlacedView, "scale" | "angle" | "box" | "at" | "outline" | "unsized"> {
  const k = p.scale * p.magnification;
  const [x0, y0, x1, y1] = p.box;
  // the anchor in the view: its origin, or a point of the part it shows
  let ax = 0;
  let ay = 0;
  if (p.anchor) {
    const [mx0, my0, mx1, my1] = p.model;
    ax = mx0 + ((mx1 - mx0) * ((p.anchor - 1) % 3)) / 2;
    ay = my1 - ((my1 - my0) * Math.floor((p.anchor - 1) / 3)) / 2;
  }
  const dx = (x0 + x1) / 2 - p.x;
  const dy = (y0 + y1) / 2 - p.y;
  const c = Math.cos(p.angle);
  const s = Math.sin(p.angle);
  const ring = draftRings(p.clip, false)[0] ?? [];
  const box = { x0: x0 * M, y0: y0 * M, x1: x1 * M, y1: y1 * M };
  const at = (v: number, edge: number): boolean => Math.abs(v - edge) < 1e-6;
  const plain = ring.length < 3 || (ring.length === 4 && ring.every((q) => (at(q.x, box.x0) || at(q.x, box.x1)) && (at(q.y, box.y0) || at(q.y, box.y1))));
  const unsized = p.anchor && Math.abs(x1 - x0 - PLACEHOLDER) < 1e-6 && Math.abs(y1 - y0 - PLACEHOLDER) < 1e-6;
  return {
    scale: 1 / k,
    angle: p.angle,
    box,
    at: { x: ((dx * c + dy * s) / k + ax) * M, y: ((dy * c - dx * s) / k + ay) * M },
    ...(plain ? {} : { outline: ring }),
    ...(unsized ? { unsized: p.anchor } : {}),
  };
}

export function archicadBuilding(r: ArchicadRead, fileName: string, palette: PaletteOf, imageColors?: ReadonlyMap<string, Rgb255>, textureImages?: ReadonlyMap<string, TextureImage>): ArchicadModel {
  const setup = archicadSetup(r, palette);
  const { skipped, approximated, storeys, categories, materials, lineCounts } = setup;
  const a = r.attributes;
  const objects: BuildingObject[] = [];
  const lights: BuildingLight[] = [];
  const drawing: ArchicadDrawingItem[] = [];
  // each drafting item gets its element's drawing order (level and sequence) while its loop runs
  const order: { pending: DrawOrder | null } = { pending: null };
  const draw = (storey: number, category: number, shape: NewShape, attrs?: Partial<Attributes>, gradient?: DrawnGradient, line?: DashedLine, symbol?: true): void => {
    const item: ArchicadDrawingItem = { storey, category, shape, attrs, ...(gradient ? { gradient } : {}), ...(line ? { lineType: line } : {}), ...(symbol ? { symbol } : {}) };
    drawing.push(item);
    if (order.pending) setDrawOrder(item, order.pending);
  };
  const outlineAttrs: Partial<Attributes> = { fillPattern: 0 };

  // ---- walls: archicadWalls, above (its walls, the openings' hosts and the module copies' walls) ----
  const c = r.construction;
  const { walls, hosts, moduleCopyWalls } = archicadWalls(r, setup, objects);

  // ---- slabs, roofs, meshes, morphs, and the openings that cut them (after the walls) ---------------
  const { slabs, slabAt } = archicadSlabs(r, setup);
  const roofCutters = archicadOpenings(r, setup, walls, hosts, slabs, slabAt, objects);
  archicadRoofs(r, setup, objects, roofCutters, (storey, category, shape) => draw(storey, category, shape, outlineAttrs));
  const meshSurfaces = archicadMeshesMorphs(r, setup, objects);
  archicadShells(r, setup, objects);

  // ---- beams and columns, stairs and railings (their plan), after the shells ---------------------
  const st = r.structure;
  archicadBeamsColumns(r, setup, objects, draw);
  const { stairsDrawn } = archicadStairsRailings(r, setup, draw);

  // ---- doors, windows, skylights, objects, lamps: archicadObjects (its GDL runs, placed bodies and the holes cut in walls)
  const lp = r.libparts;
  const { openings, inViews, stamps, runOf, objectFrame, planLook, gridMarker } = archicadObjects(r, setup, objects, draw, outlineAttrs, hosts, moduleCopyWalls, stairsDrawn, lights);

  // ---- the floors that stop at stronger walls: archicadSlabEdges (once the walls' doors and windows are known)
  archicadSlabEdges(r, setup, walls, hosts, slabs, slabAt, openings);

  // ---- solid element operations: archicadSolidOperations (one element cut by another, once every element is made)
  archicadSolidOperations(r, setup, { walls, slabs, objects, openings }, hosts, slabAt);
  splitMeshSurfaces(objects, meshSurfaces);

  const d = r.drafting;
  const { views, cameras, textures, textured } = archicadDrafting(r, setup, { walls, slabs, objects }, { openings, inViews, stamps, runOf, objectFrame, planLook, gridMarker }, draw, order, outlineAttrs, palette, imageColors, textureImages);

  // ---- notes -------------------------------------------------------------------------------------
  const notes = archicadNotes(approximated, categories, [walls, slabs, openings, objects], [a.problems, c.problems, st.problems, d.problems, lp.problems, r.solidOperations?.problems ? { "solid element operations": r.solidOperations.problems } : {}], textured, setup.shownIn);

  sortByDrawOrder(drawing);

  return archicadModelOf(fileName, { storeys, categories, materials, textures, walls, slabs, openings, objects, lights, drawing, skipped, notes, views, cameras, lineCounts });
}

/**
 * archicadBuilding's notes, from the setup's approximations, its categories, the elements (walls, slabs, openings and objects),
 * the reads' problems (attributes, construction, structure, drafting, library parts) and whether textures were laid. A file can
 * keep every layer that holds model elements turned off (a sample project saved with only a layer of 2D drawing showing); its 3D
 * would open empty, so those layers start shown (`categories` is changed). One saved with every layer turned on shows its helpers
 * too (massing volumes, cutting bodies, a second set of roofs for the roof plan), lying in the same planes as the building: with
 * `shownIn` (the setup's), those start hidden (helperLayers). buildingRoute.ts makes them from the module's answer.
 */
export function archicadNotes(
  approximated: ReadonlyMap<string, unknown>,
  categories: readonly Category[],
  elements: readonly (readonly { readonly category: number }[])[],
  problemsByRead: readonly Readonly<Record<string, number>>[],
  textured: boolean,
  shownIn?: readonly number[],
): string[] {
  // the module makes the notes and names the categories to show or hide; the layers' hidden flags are set here
  const out = wasm.call(505, {
    approximated: [...approximated.keys()],
    hidden: categories.map((c) => !!c.hidden),
    used: elements.flatMap((list) => list.map((e) => e.category)),
    problemKeys: problemsByRead.flatMap((r) => Object.keys(r)),
    problemValues: problemsByRead.flatMap((r) => Object.values(r)),
    textured,
    ...(shownIn ? { shownIn, ...placesOf(elements) } : {}),
  }) as { notes: string[]; unhide: number[]; hide: number[] } | typeof NO_WASM;
  if (out === NO_WASM) return archicadNotesTs(approximated, categories, elements, problemsByRead, textured, shownIn);
  for (const i of out.unhide) categories[i]!.hidden = undefined;
  for (const i of out.hide) categories[i]!.hidden = true;
  return out.notes;
}

/**
 * Each element's name, and where it stands: the box round it in plan and its top (mm: least x and y, greatest x, y and z; its
 * foot is left out, as a wall that goes up into a roof takes the roof's away). NaN for an opening, which stands in its wall.
 */
export function placesOf(elements: readonly (readonly { readonly category: number }[])[]): { names: string[]; places: number[] } {
  const names: string[] = [];
  const places: number[] = [];
  for (const e of elements.flat() as Partial<Wall & Slab & BuildingObject>[]) {
    let at = [NaN, NaN, NaN, NaN, NaN];
    if (e.bodies?.length) {
      at = [Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (const body of e.bodies) {
        const b = boxOf(body.xyz);
        at = [Math.min(at[0]!, b[0]!), Math.min(at[1]!, b[1]!), Math.max(at[2]!, b[3]!), Math.max(at[3]!, b[4]!), Math.max(at[4]!, b[5]!)];
      }
    } else if (e.start && e.end) at = [Math.min(e.start.x, e.end.x), Math.min(e.start.y, e.end.y), Math.max(e.start.x, e.end.x), Math.max(e.start.y, e.end.y), e.bottom! + e.height!];
    else if (e.outline) {
      const b = boxOf(e.outline.flatMap((p) => [p.x, p.y, e.bottom! + e.thickness!]));
      at = [b[0]!, b[1]!, b[3]!, b[4]!, b[5]!];
    }
    names.push(e.name ?? "");
    places.push(...at);
  }
  return { names, places };
}

/** Helper layers hold no more than this share of the model's elements: more, and the project works some other way. */
const HELPERS_SHARE = 0.05;

/**
 * The layers (categories) to hide of a project saved with every layer showing: those only a combination that shows everything
 * has on (`shownIn` 0), and those that only double another: each of their elements stands, as it is or with some cut off it, in
 * one of the same name and top on a layer that more of the combinations show. None when they would be more than HELPERS_SHARE
 * of the elements.
 */
export function helperLayers(used: readonly number[], shownIn: readonly number[], { names, places }: { names: readonly string[]; places: readonly number[] }): number[] {
  const layers = [...new Set(used)].filter((c) => shownIn[c] !== undefined);
  // each layer's elements
  const on = new Map<number, number[]>();
  used.forEach((c, i) => (on.get(c) ?? on.set(c, []).get(c)!).push(i));
  const at = (i: number, k: number): number => Math.round(places[5 * i + k]!);
  const stands = (i: number, j: number): boolean =>
    names[i] !== "" && names[i] === names[j] && at(i, 4) === at(j, 4) && at(i, 0) >= at(j, 0) && at(i, 1) >= at(j, 1) && at(i, 2) <= at(j, 2) && at(i, 3) <= at(j, 3);
  const off = layers.filter((c) => shownIn[c] === 0);
  for (const b of layers) {
    if (off.includes(b)) continue;
    if (layers.some((a) => shownIn[a]! > shownIn[b]! && on.get(b)!.every((i) => on.get(a)!.some((j) => stands(i, j))))) off.push(b);
  }
  return off.reduce((n, c) => n + on.get(c)!.length, 0) > used.length * HELPERS_SHARE ? [] : off;
}

/** archicadNotes in TypeScript (the module's op 505 gives the same notes; it is the fallback). */
export function archicadNotesTs(
  approximated: ReadonlyMap<string, unknown>,
  categories: readonly Category[],
  elements: readonly (readonly { readonly category: number }[])[],
  problemsByRead: readonly Readonly<Record<string, number>>[],
  textured: boolean,
  shownIn?: readonly number[],
): string[] {
  const notes = [...approximated.keys()];
  const used = new Set<number>(elements.flatMap((list) => list.map((e) => e.category)));
  const usedCategories = [...used].map((i) => categories[i]).filter(Boolean);
  if (usedCategories.length && usedCategories.every((c) => c.hidden)) {
    for (const c of usedCategories) c.hidden = undefined;
    notes.push("Every layer with model elements was hidden in the file; they're shown");
  } else if (shownIn) {
    const hide = helperLayers(elements.flatMap((list) => list.map((e) => e.category)), shownIn, placesOf(elements));
    for (const i of hide) categories[i]!.hidden = true;
    if (hide.length) notes.push("The file was saved with every layer showing; its helper layers start hidden");
  }
  const problems = Object.values(Object.assign({}, ...problemsByRead) as Record<string, number>).reduce((s, n) => s + n, 0);
  if (problems) notes.push(`${problems.toLocaleString("en")} of the file's records couldn't be read`);
  if (textured) notes.push("surface textures are laid on each face from its plan or elevation, not as Archicad's texture placement sets them");
  return notes;
}

/** archicadBuilding's answer from its parts (buildingRoute.ts makes it from the module's answer too). */
export function archicadModelOf(fileName: string, m: Omit<ArchicadModel, "name" | "units" | "textures"> & { textures: TextureImage[] }): ArchicadModel {
  const { storeys, categories, materials, textures, walls, slabs, openings, objects, lights, drawing, skipped, notes, views, cameras, lineCounts } = m;
  return {
    name: fileName.replace(/\.[^.]+$/, ""),
    units: "mm",
    storeys,
    categories,
    materials,
    ...(textures.length ? { textures } : {}),
    walls,
    slabs,
    openings,
    objects,
    ...(lights?.length ? { lights } : {}),
    drawing,
    skipped,
    notes,
    views,
    cameras,
    lineCounts,
  };
}

// ---- helpers -------------------------------------------------------------------------------------

const round = (v: number): number => Math.round(v * 1000) / 1000;
const deg = (rad: number): number => (rad * 180) / Math.PI;
/** An angle, in degrees, that reads upright. */
const uprightDeg = (rad: number): number => {
  let a = deg(rad) % 360;
  if (a > 90) a -= 180;
  if (a <= -90) a += 180;
  return a;
};
const unitRgb = (c: Rgb255): { r: number; g: number; b: number } => ({ r: c.r / 255, g: c.g / 255, b: c.b / 255 });

const text = (name: string, value: string): Property => ({ name, kind: "text", value });


/** A stored property value as a property: a number with its unit in its name, an integer, a boolean, or text (an enumeration's value's name too). */
function propertyRow(def: PropertyDefinition, value: string | number | boolean): Property {
  const name = def.unit && typeof value === "number" ? `${def.name} (${def.unit})` : def.name;
  if (typeof value === "number") return { name, kind: def.kind === "integer" ? "integer" : "number", value: Number(value.toPrecision(6)) };
  if (typeof value === "boolean") return { name, kind: "boolean", value };
  return { name, kind: "text", value };
}
const length = (name: string, metres: number): Property => ({ name, kind: "length", value: round(metres * M) });
const angle = (name: string, rad: number): Property => ({ name, kind: "angle", value: round(deg(rad)) });
function area(name: string, rings: readonly Pt[][]): Property {
  const mm2 = Math.abs(area2(rings[0])) / 2 - rings.slice(1).reduce((s, r) => s + Math.abs(area2(r)) / 2, 0);
  return { name, kind: "area", value: round(mm2) };
}

/** A GDL parameter as a property; null for titles, separators, dictionaries and arrays. */
export function gdlProperty(p: GdlParam): Property | null {
  const v = p.value;
  if (v === null || Array.isArray(v) || !p.name) return null;
  switch (p.type) {
    case "length":
      return typeof v === "number" ? { name: p.name, kind: "length", value: round(v * M) } : null;
    case "angle":
      return typeof v === "number" ? { name: p.name, kind: "angle", value: round(v) } : null;
    case "real":
    case "intensity":
      return typeof v === "number" ? { name: p.name, kind: "number", value: v } : null;
    case "integer":
    case "lineType":
    case "material":
    case "fillPattern":
    case "penColor":
    case "buildingMaterial":
    case "profile":
      return typeof v === "number" ? { name: p.name, kind: "integer", value: Math.round(v) } : null;
    case "boolean":
    case "lightSwitch":
      return { name: p.name, kind: "boolean", value: Boolean(v) };
    case "string":
      return typeof v === "string" ? { name: p.name, kind: "text", value: v } : null;
    default:
      return null;
  }
}

const closed = (ring: readonly Pt[]): [number, number][] => [...ring.map((p): [number, number] => [p.x, p.y]), [ring[0].x, ring[0].y]];
const open = (ring: readonly [number, number][]): Pt[] => {
  const pts = ring.map(([x, y]) => ({ x: round(x), y: round(y) }));
  return pts.length > 1 && pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y ? pts.slice(0, -1) : pts;
};

/** The parts of `a` inside `b` (none when they don't meet or can't be clipped). */
/** A wall's direction along its line, from its start. */
export function unitAlong(w: { start: Pt; end: Pt }): Pt {
  const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
  return { x: (w.end.x - w.start.x) / len, y: (w.end.y - w.start.y) / len };
}

export function clipTo(a: ClipPolygon, b: ClipPolygon): ClipPolygon[] {
  try {
    return polygonClipping.intersection(a, b).filter((poly) => Math.abs(area2(poly[0].map(([x, y]) => ({ x, y })))) > 1);
  } catch {
    return [];
  }
}

export function unionOf(polys: ClipPolygon[]): ClipPolygon[] {
  try {
    return polygonClipping.union(polys[0], ...polys.slice(1));
  } catch {
    return polys;
  }
}

/** A construction polygon's contours, arcs made points, in mm: the outline then holes. */
export function rings(poly: ConstructionPolygon): Pt[][] {
  return poly.contours
    .map((contour, k) => {
      const arcs = new Map(poly.arcs.filter((a) => a.contour === k).map((a) => [a.edge, a.angle]));
      return cleanRing(contourWithArcs(contour.map((p) => ({ x: p.x * M, y: p.y * M })), arcs));
    })
    .filter((r) => r.length >= 3);
}

/** A drafting polygon's contours (or an open polyline's one run), arcs made points, in mm. */
/**
 * A vectorial fill's hatch lines over contours (millimetres, even-odd), its pattern placed as the drawn
 * fill places it: a pattern unit is the fill's spacing times `unit` millimetres, turned by the fill's
 * angle, then mapped by the drawn fill's matrix (its x and y axes) from its origin (the project origin
 * for most fills). Each hatch line family runs from its origin at its angle, the next line one spacing
 * across and one offset along, its dashes and gaps repeating along it.
 */
export function hatchStrokes(rings: readonly Pt[][], def: ArchicadFill, placed: { readonly origin: { readonly x: number; readonly y: number }; readonly matrix: readonly [number, number, number, number] }, unit: number): [Pt, Pt][] | null {
  const [m00, m10, m01, m11] = placed.matrix;
  const c = Math.cos(def.angle);
  const s = Math.sin(def.angle);
  const map = (x: number, y: number): Pt => {
    const px = x * def.spacing.x * unit;
    const py = y * def.spacing.y * unit;
    const rx = px * c - py * s;
    const ry = px * s + py * c;
    return { x: m00 * rx + m01 * ry, y: m10 * rx + m11 * ry };
  };
  const families: PatternLine[] = [];
  for (const l of def.lines) {
    const u = { x: Math.cos(l.angle), y: Math.sin(l.angle) };
    const along = map(u.x, u.y);
    const len = Math.hypot(along.x, along.y);
    if (!(len > 0) || !(l.spacing > 0)) continue;
    const from = map(l.origin.x, l.origin.y);
    families.push({
      angle: (Math.atan2(along.y, along.x) * 180) / Math.PI,
      base: { x: placed.origin.x * M + from.x, y: placed.origin.y * M + from.y },
      offset: map(-u.y * l.spacing + u.x * l.offset, u.x * l.spacing + u.y * l.offset),
      // dash, gap, dash… as dashes positive (a 0 a dot) and gaps negative
      dashes: l.dashes.flatMap((d, i) => (i % 2 === 0 ? [d * len] : d > 0 ? [-d * len] : [])),
    });
  }
  // a dash cut to nothing where a line meets the outline (rounding) isn't drawn
  return families.length ? (patternStrokes(rings, families)?.filter(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y) > 1e-3) ?? null) : null;
}

/** The most steps one arc of a symbol fill's motif may take (bodies.ts's MAX_ARC_SEGMENTS). */
const MAX_ARC_STEPS = 65536;
/** The most cells a symbol fill may take over an outline (see symbolStrokes). */
const MAX_SYMBOL_CELLS = 1e6;
/** The most work a symbol fill may take: its cells times the motif's strokes and the outline's edges, which each cell runs (see symbolStrokes). */
const MAX_SYMBOL_WORK = 1e8;
/** The furthest a symbol fill's cell index may lie from zero (see symbolStrokes). */
const MAX_CELL_INDEX = 1e9;

/**
 * A symbol fill's motif repeated over contours (millimetres, even-odd): the motif and its two cell axes
 * are placed like a hatch's pattern (spacing times `unit`, turned by the fill's angle, mapped by the
 * drawn fill's matrix from its origin), its arcs made points and its dots short dashes `dot` long, each
 * segment cut to the outline; and its filled shapes, cut to the outline, each an outline and its holes.
 * Null when the motif has nothing to draw.
 */
export function symbolStrokes(rings: readonly Pt[][], def: ArchicadFill, placed: { readonly origin: { readonly x: number; readonly y: number }; readonly matrix: readonly [number, number, number, number] }, unit: number, dot: number): { strokes: [Pt, Pt][]; filled: Pt[][][] } | null {
  const sym = def.symbol;
  if (!sym) return null;
  const [m00, m10, m01, m11] = placed.matrix;
  const c = Math.cos(def.angle);
  const s = Math.sin(def.angle);
  // pattern space → millimetres: x' = A·(x, y) + o
  const sx = def.spacing.x * unit;
  const sy = def.spacing.y * unit;
  const a = (m00 * c + m01 * s) * sx;
  const b = (-m00 * s + m01 * c) * sy;
  const cc = (m10 * c + m11 * s) * sx;
  const d = (-m10 * s + m11 * c) * sy;
  // the motif as pattern-space segments, arcs as runs of points no further than a twentieth of a
  // millimetre on paper (`dot` / 5) off their curve, from 4 to 32 to a circle
  const motif: [number, number, number, number][] = sym.lines.map(([p, q]) => [p.x, p.y, q.x, q.y]);
  for (const arc of sym.arcs) {
    const r = Math.hypot(arc.from.x - arc.centre.x, arc.from.y - arc.centre.y);
    // an arc past MAX_ARC_STEPS (about 2,000 full turns, no arc of a drawing) would run the motif on for as many
    // segments as its angle says, forever for an infinite one: it is no arc
    if (!(r > 0) || !arc.angle || !(Math.ceil(Math.abs(arc.angle) / (Math.PI / 16)) <= MAX_ARC_STEPS)) continue;
    const a0 = Math.atan2(arc.from.y - arc.centre.y, arc.from.x - arc.centre.x);
    const rw = r * Math.sqrt(Math.abs(a * d - b * cc));
    const step = dot / 5 < rw ? 2 * Math.acos(1 - dot / 5 / rw) : Math.PI / 2;
    const turn = Math.abs(arc.angle);
    const n = Math.min(Math.ceil(turn / (Math.PI / 16)), Math.max(2, Math.ceil(turn / (Math.PI / 2)), Math.ceil(turn / step)));
    let px = arc.from.x;
    let py = arc.from.y;
    for (let i = 1; i <= n; i++) {
      const t = a0 + (arc.angle * i) / n;
      const qx = arc.centre.x + r * Math.cos(t);
      const qy = arc.centre.y + r * Math.sin(t);
      motif.push([px, py, qx, qy]);
      px = qx;
      py = qy;
    }
  }
  const det = a * d - b * cc;
  const lat = sym.x.x * sym.y.y - sym.y.x * sym.x.y;
  // the filled shapes' contours, in pattern space
  const shapes = sym.shapes.map((sh) => draftRings(sh, false).filter((r) => r.length >= 3).map((r) => r.map((p) => ({ x: p.x / M, y: p.y / M }))) ).filter((sh) => sh.length);
  if (!(Math.abs(det) > 1e-12) || !(Math.abs(lat) > 1e-12) || (!motif.length && !sym.dots.length && !shapes.length)) return null;
  const ox = placed.origin.x * M;
  const oy = placed.origin.y * M;
  const toWorld = (x: number, y: number): Pt => ({ x: a * x + b * y + ox, y: cc * x + d * y + oy });
  // the dots: a short dash along the pattern's x axis
  const dotLen = Math.hypot(a, cc);
  const dx = dotLen > 0 ? dot / dotLen : 0;
  for (const p of sym.dots) motif.push([p.x, p.y, p.x + dx, p.y]);
  let mx0 = Infinity, my0 = Infinity, mx1 = -Infinity, my1 = -Infinity;
  for (const [x0, y0, x1, y1] of motif) {
    mx0 = Math.min(mx0, x0, x1); my0 = Math.min(my0, y0, y1);
    mx1 = Math.max(mx1, x0, x1); my1 = Math.max(my1, y0, y1);
  }
  for (const sh of shapes) for (const r of sh) for (const p of r) {
    mx0 = Math.min(mx0, p.x); my0 = Math.min(my0, p.y);
    mx1 = Math.max(mx1, p.x); my1 = Math.max(my1, p.y);
  }
  // the outline's box, in pattern space, then in cell steps (widened by the motif's own reach)
  const edges: [Pt, Pt][] = [];
  let wx0 = Infinity, wy0 = Infinity, wx1 = -Infinity, wy1 = -Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const p = r[i];
    edges.push([p, r[(i + 1) % r.length]]);
    wx0 = Math.min(wx0, p.x); wy0 = Math.min(wy0, p.y); wx1 = Math.max(wx1, p.x); wy1 = Math.max(wy1, p.y);
  }
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
  for (const [wx, wy] of [[wx0, wy0], [wx1, wy0], [wx0, wy1], [wx1, wy1]]) {
    const x = (d * (wx - ox) - b * (wy - oy)) / det;
    const y = (-cc * (wx - ox) + a * (wy - oy)) / det;
    for (const [px, py] of [[x - mx0, y - my0], [x - mx1, y - my0], [x - mx0, y - my1], [x - mx1, y - my1]]) {
      const i = (sym.y.y * px - sym.y.x * py) / lat;
      const j = (-sym.x.y * px + sym.x.x * py) / lat;
      i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
    }
  }
  // not drawn when the cells are past where `i++` still moves (a loop that never ends), or more than MAX_SYMBOL_CELLS
  // (the motif's cells over the outline): a corrupt coordinate would make either
  if (!(Math.abs(i0) <= MAX_CELL_INDEX && Math.abs(i1) <= MAX_CELL_INDEX && Math.abs(j0) <= MAX_CELL_INDEX && Math.abs(j1) <= MAX_CELL_INDEX)) return null;
  const cells = (Math.ceil(i1) - Math.floor(i0) + 1) * (Math.ceil(j1) - Math.floor(j0) + 1);
  if (!(cells <= MAX_SYMBOL_CELLS)) return null;
  // and no more work than MAX_SYMBOL_WORK: each cell runs the motif's strokes and the inside test over every edge of the
  // outline (a huge outline with a motif is not drawn, though its cells are few enough)
  if (!(cells * (motif.length + edges.length) <= MAX_SYMBOL_WORK)) return null;
  const inside = (p: Pt): boolean => {
    let odd = false;
    for (const [e0, e1] of edges) if (e0.y > p.y !== e1.y > p.y && p.x < e0.x + ((p.y - e0.y) * (e1.x - e0.x)) / (e1.y - e0.y)) odd = !odd;
    return odd;
  };
  // the motif's box in millimetres, for the cell at the pattern's origin (a cell's is it moved by its step)
  const motifCorners = [toWorld(mx0, my0), toWorld(mx1, my0), toWorld(mx0, my1), toWorld(mx1, my1)];
  const box0 = {
    x0: Math.min(...motifCorners.map((p) => p.x)) - ox,
    x1: Math.max(...motifCorners.map((p) => p.x)) - ox,
    y0: Math.min(...motifCorners.map((p) => p.y)) - oy,
    y1: Math.max(...motifCorners.map((p) => p.y)) - oy,
  };
  // the outline's edges in a grid of squares about a cell's size, to find those near a cell quickly
  // (no square smaller than a 256th of the outline's box: a tiny motif over a big outline would make more squares than a
  // Map holds, which throws; the squares only find the edges near a cell, so their size changes no stroke)
  const size = Math.max(box0.x1 - box0.x0, box0.y1 - box0.y0, 1e-6, (wx1 - wx0) / 256, (wy1 - wy0) / 256);
  const grid = new Map<string, number[]>();
  edges.forEach(([e0, e1], k) => {
    for (let gx = Math.floor(Math.min(e0.x, e1.x) / size); gx <= Math.floor(Math.max(e0.x, e1.x) / size); gx++) {
      for (let gy = Math.floor(Math.min(e0.y, e1.y) / size); gy <= Math.floor(Math.max(e0.y, e1.y) / size); gy++) {
        const key = `${gx},${gy}`;
        const list = grid.get(key);
        if (list) list.push(k);
        else grid.set(key, [k]);
      }
    }
  });
  const stamp = new Int32Array(edges.length).fill(-1);
  let query = 0;
  const nearBox = (bx0: number, by0: number, bx1: number, by1: number): [Pt, Pt][] => {
    query++;
    const found: [Pt, Pt][] = [];
    for (let gx = Math.floor(bx0 / size); gx <= Math.floor(bx1 / size); gx++) {
      for (let gy = Math.floor(by0 / size); gy <= Math.floor(by1 / size); gy++) {
        for (const k of grid.get(`${gx},${gy}`) ?? []) {
          if (stamp[k] === query) continue;
          stamp[k] = query;
          const [e0, e1] = edges[k];
          if (Math.max(e0.x, e1.x) >= bx0 && Math.min(e0.x, e1.x) <= bx1 && Math.max(e0.y, e1.y) >= by0 && Math.min(e0.y, e1.y) <= by1) found.push(edges[k]);
        }
      }
    }
    return found;
  };
  /** whether the segment from p to q crosses the edge from e0 to e1 (end points count on one side) */
  const crosses = (p: Pt, q: Pt, e0: Pt, e1: Pt): boolean => {
    const s0 = (e1.x - e0.x) * (p.y - e0.y) - (e1.y - e0.y) * (p.x - e0.x);
    const s1 = (e1.x - e0.x) * (q.y - e0.y) - (e1.y - e0.y) * (q.x - e0.x);
    if (s0 > 0 === s1 > 0) return false;
    const t0 = (q.x - p.x) * (e0.y - p.y) - (q.y - p.y) * (e0.x - p.x);
    const t1 = (q.x - p.x) * (e1.y - p.y) - (q.y - p.y) * (e1.x - p.x);
    return t0 > 0 !== t1 > 0;
  };
  const out: [Pt, Pt][] = [];
  const filled: Pt[][][] = [];
  let outline: ClipPolygon | null = null;
  for (let i = Math.floor(i0); i <= Math.ceil(i1); i++) {
    for (let j = Math.floor(j0); j <= Math.ceil(j1); j++) {
      const tx = i * sym.x.x + j * sym.y.x;
      const ty = i * sym.x.y + j * sym.y.y;
      // the cell's box in millimetres: skip it off the outline's box, keep it whole when no edge reaches it
      const sx = a * tx + b * ty + ox;
      const sy = cc * tx + d * ty + oy;
      const bx0 = box0.x0 + sx, bx1 = box0.x1 + sx, by0 = box0.y0 + sy, by1 = box0.y1 + sy;
      if (bx1 < wx0 || bx0 > wx1 || by1 < wy0 || by0 > wy1) continue;
      const near = nearBox(bx0, by0, bx1, by1);
      // inside the outline: the parity of a point in the cell's box (off its corners and grid lines, where
      // outlines run), then the near edges crossed on the way from it: the way stays in the box
      const corner = { x: bx0 + (bx1 - bx0) * 0.3183099, y: by0 + (by1 - by0) * 0.2718281 };
      const cornerIn = inside(corner);
      if (!near.length && !cornerIn) continue;
      const within = (p: Pt): boolean => {
        let odd = cornerIn;
        for (const [e0, e1] of near) if (crosses(corner, p, e0, e1)) odd = !odd;
        return odd;
      };
      for (const sh of shapes) {
        const placedShape = sh.map((r) => r.map((p) => toWorld(p.x + tx, p.y + ty)));
        if (!near.length) {
          filled.push(placedShape);
          continue;
        }
        // a shape off every edge is whole or gone; one across an edge is cut to the outline
        const xs = placedShape[0].map((p) => p.x), ys = placedShape[0].map((p) => p.y);
        const sx0 = Math.min(...xs), sx1 = Math.max(...xs), sy0 = Math.min(...ys), sy1 = Math.max(...ys);
        if (sx1 < wx0 || sx0 > wx1 || sy1 < wy0 || sy0 > wy1) continue;
        if (!near.some(([e0, e1]) => Math.max(e0.x, e1.x) >= sx0 && Math.min(e0.x, e1.x) <= sx1 && Math.max(e0.y, e1.y) >= sy0 && Math.min(e0.y, e1.y) <= sy1)) {
          if (within(placedShape[0][0])) filled.push(placedShape);
          continue;
        }
        outline ??= rings.map((r) => r.map((p): [number, number] => [p.x, p.y]));
        try {
          for (const piece of polygonClipping.intersection([placedShape.map((r) => r.map((p): [number, number] => [p.x, p.y]))], outline)) {
            filled.push(piece.map((r) => r.slice(0, -1).map(([x, y]) => ({ x, y }))).filter((r) => r.length >= 3));
          }
        } catch {
          if (inside(placedShape[0][0])) filled.push(placedShape);
        }
      }
      for (const [x0, y0, x1, y1] of motif) {
        const p = toWorld(x0 + tx, y0 + ty);
        const q = toWorld(x1 + tx, y1 + ty);
        if (!near.length) {
          out.push([p, q]);
          continue;
        }
        // where the segment crosses the outline, then the pieces whose middles are inside
        const ts = [0, 1];
        const ux = q.x - p.x, uy = q.y - p.y;
        for (const [e0, e1] of near) {
          const vx = e1.x - e0.x, vy = e1.y - e0.y;
          const den = ux * vy - uy * vx;
          if (!den) continue;
          const t = ((e0.x - p.x) * vy - (e0.y - p.y) * vx) / den;
          const w = ((e0.x - p.x) * uy - (e0.y - p.y) * ux) / den;
          if (t > 0 && t < 1 && w >= 0 && w <= 1) ts.push(t);
        }
        ts.sort((m, n) => m - n);
        for (let k = 0; k + 1 < ts.length; k++) {
          const t0 = ts[k], t1 = ts[k + 1];
          if (!(t1 - t0 > 1e-9)) continue;
          const tm = (t0 + t1) / 2;
          if (within({ x: p.x + ux * tm, y: p.y + uy * tm })) out.push([{ x: p.x + ux * t0, y: p.y + uy * t0 }, { x: p.x + ux * t1, y: p.y + uy * t1 }]);
        }
      }
    }
  }
  return { strokes: out.filter(([p, q]) => Math.hypot(q.x - p.x, q.y - p.y) > 1e-3), filled: filled.filter((sh) => sh.length) };
}

export function draftRings(poly: DraftPolygon, open: boolean): Pt[][] {
  const out: Pt[][] = [];
  const arcs = new Map<number, number>();
  for (let i = 0; i + 2 < poly.arcs.length; i += 3) arcs.set(poly.arcs[i], poly.arcs[i + 2]);
  let start = 0;
  for (const end of poly.ends) {
    const ring: Pt[] = [];
    for (let i = start; i < end; i++) {
      const p = { x: poly.points[2 * i] * M, y: poly.points[2 * i + 1] * M };
      ring.push(p);
      const angle = arcs.get(i);
      const next = i + 1 < end ? i + 1 : open ? -1 : start;
      if (angle && next >= 0) ring.push(...arcBetween(p, { x: poly.points[2 * next] * M, y: poly.points[2 * next + 1] * M }, angle));
    }
    out.push(open ? ring : cleanRing(ring));
    start = end;
  }
  return out;
}

/** An Archicad arc or circle as a Rodeo arc, or as points when it is a turned ellipse. */
/** Whether a part's bodies have any extent: some face point stands apart from the first. */
export function hasSize(bodies: readonly { readonly faces: readonly { readonly pts: readonly (readonly number[])[] }[] }[]): boolean {
  let first: readonly number[] | null = null;
  for (const b of bodies)
    for (const f of b.faces)
      for (const p of f.pts) {
        if (!first) first = p;
        else if (Math.abs(p[0] - first[0]) + Math.abs(p[1] - first[1]) + Math.abs(p[2] - first[2]) > 1e-9) return true;
      }
  return false;
}

/**
 * A revolved shell's faces in plan millimetres: its profile (x along the axis, y out from it) turned
 * about the local z by its angle, in its segments for a full circle, through its 3x4 matrix (z above the
 * home story at `z0`). A closed profile makes a closed body; a partial turn is capped at both ends.
 */
export function revolvedFaces(sh: Pick<ArchicadShell, "matrix" | "revolved">, z0: number): number[][] | null {
  const rv = sh.revolved;
  const m = sh.matrix;
  if (!rv || !m || rv.profile.length < 2) return null;
  const steps = Math.max(1, Math.ceil((rv.segments * rv.angle) / (2 * Math.PI)));
  const full = Math.abs(rv.angle - 2 * Math.PI) < 1e-9;
  const at = (p: { x: number; y: number }, k: number): number[] => {
    const t = (rv.angle * k) / steps;
    const l = [p.y * Math.cos(t), p.y * Math.sin(t), p.x];
    const w = [0, 1, 2].map((r) => m[4 * r] * l[0] + m[4 * r + 1] * l[1] + m[4 * r + 2] * l[2] + m[4 * r + 3]);
    return [w[0] * M, w[1] * M, z0 + w[2] * M];
  };
  const pts = rv.profile;
  const edges = rv.closed ? pts.length : pts.length - 1;
  const faces: number[][] = [];
  const onAxis = (p: { y: number }): boolean => Math.abs(p.y) < 1e-9;
  for (let i = 0; i < edges; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (onAxis(a) && onAxis(b)) continue;
    for (let k = 0; k < steps; k++) {
      // a corner on the axis turns on the spot: a triangle there, not a quad
      const quad = [at(a, k), at(b, k), ...(onAxis(b) ? [] : [at(b, k + 1)]), ...(onAxis(a) ? [] : [at(a, k + 1)])];
      faces.push(quad.flat());
    }
  }
  if (!faces.length) return null;
  if (rv.closed && !full) {
    faces.push(pts.flatMap((p) => at(p, 0)));
    faces.push([...pts].reverse().flatMap((p) => at(p, steps)));
  }
  return faces;
}

export function arcShape(a: { center: { x: number; y: number }; radius: number; axisAngle: number; ratio: number; beginAngle: number; endAngle: number; reflected: boolean; whole: boolean }): NewShape {
  const center = { x: a.center.x * M, y: a.center.y * M };
  const r = a.radius * M;
  let sweep = a.whole ? 360 : deg(a.endAngle - a.beginAngle);
  if (!a.whole) {
    if (a.reflected) sweep = -(((-sweep % 360) + 360) % 360 || 360);
    else sweep = ((sweep % 360) + 360) % 360 || 360;
  }
  const elliptic = Math.abs(a.ratio - 1) > 1e-6;
  if (!elliptic) return { kind: "arc", center, radius: r, startAngle: a.whole ? 0 : ((deg(a.beginAngle) % 360) + 360) % 360, sweepAngle: sweep };
  if (Math.abs(a.axisAngle) < 1e-9) return { kind: "arc", center, radius: r, radiusY: r * a.ratio, startAngle: a.whole ? 0 : ((deg(a.beginAngle) % 360) + 360) % 360, sweepAngle: sweep };
  // a turned ellipse: its points (the angles taken as parametric about its own axes)
  const n = Math.max(8, Math.ceil(Math.abs(sweep) / 5));
  const pts: Pt[] = [];
  const [c, s] = [Math.cos(a.axisAngle), Math.sin(a.axisAngle)];
  const t0 = a.whole ? 0 : a.beginAngle - a.axisAngle;
  for (let k = 0; k <= n; k++) {
    const t = t0 + (((sweep * Math.PI) / 180) * k) / n;
    const [x, y] = [r * Math.cos(t), r * a.ratio * Math.sin(t)];
    pts.push({ x: center.x + x * c - y * s, y: center.y + x * s + y * c });
  }
  return { kind: "polygon", points: pts, closed: a.whole };
}

/** A spline's Bézier runs as points, mm: handles per point are its length before, after, and direction. */
export function splinePoints(points: Float64Array, handles: Float64Array): Pt[] {
  const n = points.length / 2;
  const out: Pt[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const p0 = { x: points[2 * i], y: points[2 * i + 1] };
    const p3 = { x: points[2 * i + 2], y: points[2 * i + 3] };
    const [, after0, dir0] = [handles[3 * i], handles[3 * i + 1], handles[3 * i + 2]];
    const [before1, , dir1] = [handles[3 * i + 3], handles[3 * i + 4], handles[3 * i + 5]];
    const p1 = { x: p0.x + after0 * Math.cos(dir0), y: p0.y + after0 * Math.sin(dir0) };
    const p2 = { x: p3.x - before1 * Math.cos(dir1), y: p3.y - before1 * Math.sin(dir1) };
    const steps = 12;
    for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      out.push({
        x: (u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x) * M,
        y: (u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y) * M,
      });
    }
  }
  return out;
}

/** The centre of a plan outline (by area), mm. */
export function centroid(ring: readonly Pt[]): Pt {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j].x * ring[i].y - ring[i].x * ring[j].y;
    a += f;
    cx += (ring[j].x + ring[i].x) * f;
    cy += (ring[j].y + ring[i].y) * f;
  }
  if (Math.abs(a) < 1e-9) return ring[0];
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** The plan rectangle from `corner` along `dir` for `a` and across it (along `n`) for `b`. */
/**
 * A curtain wall panel made by its own library part (a CW Window), in the project, mm: the part draws in its
 * panel's plane, x along the panel from its lower corner the curtain wall runs from, y up, z square to it, toward
 * the back of the curtain wall (Jooste's windows then stand as Archicad's sections draw them: their glass from 10 mm
 * behind the reference line to 6 in front, their sashes from 20 behind to 40 in front). Its panel's corners are
 * absolute metres; `along` is the segment's direction in plan, and its front is to the left of that, or to the right
 * where the curtain wall is `flipped`. Empty for a panel that isn't upright or has no bottom edge.
 */
export function panelPartBodies(run: Pick<PartRun, "bodies"> & { materials?: PartRun["materials"] }, polygon: readonly { x: number; y: number; z: number }[], along: { x: number; y: number }, flipped: boolean, look: SurfaceLook): Body[] {
  const frame = panelFrame(polygon, along, flipped);
  if (!frame) return [];
  const bodies = run.bodies.map((body) => ({ ...body, faces: body.faces.map((f) => ({ ...f, pts: [...f.pts].reverse().map(([px, py, pz]): [number, number, number] => [px, pz, py]) })) }));
  return partBodies({ bodies, materials: run.materials }, frame, look);
}

/** The lines a curtain wall panel's part drew in 3D, turned as its bodies are (panelPartBodies). */
export function panelPartLines(run: Pick<PartRun, "wires">, polygon: readonly { x: number; y: number; z: number }[], along: { x: number; y: number }, flipped: boolean, pen: PlanLook["pen"]): BodyLine[] {
  if (!run.wires?.length) return [];
  const frame = panelFrame(polygon, along, flipped);
  return frame ? partLines({ wires: run.wires.map((w) => ({ pen: w.pen, pts: w.pts.map(([px, py, pz]): [number, number, number] => [px, pz, py]) })) }, frame, pen) : [];
}

/** The frame panelPartBodies stands a panel's part in: x along the panel's bottom edge, y square to it; null for a panel that isn't upright or has no bottom edge. */
function panelFrame(polygon: readonly { x: number; y: number; z: number }[], along: { x: number; y: number }, flipped: boolean): PartFrame | null {
  const zs = polygon.map((p) => p.z);
  const low = Math.min(...zs);
  const bottom = polygon.filter((p) => p.z - low < 1e-3);
  if (bottom.length < 2 || Math.max(...zs) - low < 1e-3) return null;
  // its bottom edge, run the way the curtain wall runs
  const al = Math.hypot(along.x, along.y);
  if (!al) return null;
  const u = { x: along.x / al, y: along.y / al };
  const t = bottom.map((p) => p.x * u.x + p.y * u.y);
  const a = bottom[t.indexOf(Math.min(...t))];
  const b = bottom[t.indexOf(Math.max(...t))];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-3) return null;
  const x: [number, number] = [(b.x - a.x) / len, (b.y - a.y) / len];
  // upright: every corner on the vertical plane through its bottom edge
  if (polygon.some((p) => Math.abs((p.x - a.x) * x[1] - (p.y - a.y) * x[0]) > 0.01)) return null;
  // the part's y (up) becomes the frame's z and its z (square to the panel, to the back) the frame's y; the faces are
  // turned back to front for the swap
  const y: [number, number] = flipped ? [-x[1], x[0]] : [x[1], -x[0]];
  return { o: [a.x * M, a.y * M, a.z * M], x, y };
}

/** A parameter that holds a list of points (a GDL array of pairs), when it is one. */
function pointsParam(params: readonly GdlParam[], name: string): Pt[] | null {
  const v = params.find((p) => p.name === name)?.value;
  if (!Array.isArray(v) || !v.length || v.length % 2) return null;
  const out: Pt[] = [];
  for (let i = 0; i < v.length; i += 2) {
    const [x, y] = [v[i], v[i + 1]];
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    out.push({ x, y });
  }
  return out;
}

/**
 * The slab of Archicad's own curtain wall panel, mm: the outline its part keeps (AC_PanelCoords, metres in the panel's plane: x
 * level the way the curtain wall runs, y up), as thick as ac_thickness, half of it either side of the plane its frames' axes lie
 * in. AC_FrameAxisCoords, those axes in the same coordinates, place it on `corners` (metres). No faces for an outline of a
 * single point: its frames leave the panel no room, and Archicad draws none. Null when the part has no such outline, or the
 * corners don't lie in one leaning or upright plane the size of its axes.
 */
export function panelSlab(params: readonly GdlParam[], corners: readonly { x: number; y: number; z: number }[], along: { x: number; y: number }): number[][] | null {
  const outline = pointsParam(params, "AC_PanelCoords");
  const axes = pointsParam(params, "AC_FrameAxisCoords");
  const thickness = surfaceParam(params, "ac_thickness");
  if (outline && outline.length < 3) return [];
  if (!outline || !axes || thickness === undefined || !(thickness > 0) || corners.length < 3) return null;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < corners.length; i++) {
    const p = corners[i];
    const q = corners[(i + 1) % corners.length];
    nx += (p.y - q.y) * (p.z + q.z);
    ny += (p.z - q.z) * (p.x + q.x);
    nz += (p.x - q.x) * (p.y + q.y);
  }
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
  const level = Math.sqrt(nx * nx + ny * ny);
  if (!(nl > 1e-9) || level / nl < 0.01) return null;
  const turn = -ny * along.x + nx * along.y < 0 ? -1 : 1;
  const x: Vec = [(-ny / level) * turn, (nx / level) * turn, 0];
  const y: Vec = [(-nz * nx) / (level * nl), (-nz * ny) / (level * nl), level / nl];
  const w: Vec = [x[1] * y[2], -x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const on = (v: Vec): [number, number] => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of corners) {
      const t = p.x * v[0] + p.y * v[1] + p.z * v[2];
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
    }
    return [lo, hi];
  };
  const [u, v, d] = [on(x), on(y), on(w)];
  const ax = [Math.min(...axes.map((p) => p.x)), Math.max(...axes.map((p) => p.x))];
  const ay = [Math.min(...axes.map((p) => p.y)), Math.max(...axes.map((p) => p.y))];
  if (d[1] - d[0] > 0.01 || Math.abs(u[1] - u[0] - (ax[1] - ax[0])) > 0.01 || Math.abs(v[1] - v[0] - (ay[1] - ay[0])) > 0.01) return null;
  // the ring, each point once, counter-clockwise seen from w
  let ring: Pt[] = [];
  for (const p of outline) {
    const last = ring[ring.length - 1];
    if (!last || Math.abs(p.x - last.x) > 1e-6 || Math.abs(p.y - last.y) > 1e-6) ring.push(p);
  }
  while (ring.length > 1 && Math.abs(ring[0].x - ring[ring.length - 1].x) <= 1e-6 && Math.abs(ring[0].y - ring[ring.length - 1].y) <= 1e-6) ring.pop();
  const area = area2(ring);
  if (ring.length < 3 || !(Math.abs(area) > 1e-9)) return null;
  if (area < 0) ring = ring.reverse();
  const middle = (d[0] + d[1]) / 2;
  const at = (p: Pt, side: number): Vec => {
    const [a, b, c] = [u[0] - ax[0] + p.x, v[0] - ay[0] + p.y, middle + (side * thickness) / 2];
    return [(x[0] * a + y[0] * b + w[0] * c) * M, (x[1] * a + y[1] * b + w[1] * c) * M, (y[2] * b + w[2] * c) * M];
  };
  const front = ring.map((p) => at(p, 1));
  const back = ring.map((p) => at(p, -1));
  const faces: number[][] = [front.flat(), [...back].reverse().flat()];
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    faces.push([...back[i], ...back[j], ...front[j], ...front[i]]);
  }
  return faces;
}

/**
 * The rectangle a curtain wall panel's frame ends span, metres: across its two widest directions (along
 * the frames' level run, across it, or up), the third the same within 5 cm. Null when they don't lie
 * in one plane or span nothing.
 */
export function panelBox(pts: readonly { x: number; y: number; z: number }[]): { x: number; y: number; z: number }[] | null {
  if (pts.length < 2) return null;
  // the level direction the frames run in most: the longest level span between two ends
  let u = { x: 1, y: 0 };
  let best = 0;
  for (const p of pts)
    for (const q of pts) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d > best) (best = d), (u = { x: (q.x - p.x) / d, y: (q.y - p.y) / d });
    }
  const axes = [
    (p: { x: number; y: number; z: number }): number => p.x * u.x + p.y * u.y,
    (p: { x: number; y: number; z: number }): number => -p.x * u.y + p.y * u.x,
    (p: { x: number; y: number; z: number }): number => p.z,
  ];
  const span = axes.map((f) => {
    const v = pts.map(f);
    return [Math.min(...v), Math.max(...v)];
  });
  const order = [0, 1, 2].sort((i, j) => span[j][1] - span[j][0] - (span[i][1] - span[i][0]));
  const [a, b, c] = order;
  if (span[c][1] - span[c][0] > 0.05 || span[a][1] - span[a][0] < 1e-3 || span[b][1] - span[b][0] < 1e-3) return null;
  const mid = (span[c][0] + span[c][1]) / 2;
  const point = (va: number, vb: number): { x: number; y: number; z: number } => {
    const k = [0, 0, 0];
    k[a] = va;
    k[b] = vb;
    k[c] = mid;
    return { x: k[0] * u.x - k[1] * u.y, y: k[0] * u.y + k[1] * u.x, z: k[2] };
  };
  return [point(span[a][0], span[b][0]), point(span[a][1], span[b][0]), point(span[a][1], span[b][1]), point(span[a][0], span[b][1])];
}

/** The subtype of Archicad's built-in story markers, which sections and elevations place. */
const STORY_MARKER = "7A407B90";
/** an Opening's plan symbol: drawn from its opening, so of no size of its own */
const OPENING_SYMBOL = "1069F1B5";
/** a layout's drawing title */
const DRAWING_TITLE = "E861C53A";

export function footprint(corner: Vec, dir: Pt, n: Pt, a: number, b: number): Pt[] {
  const o = { x: corner[0], y: corner[1] };
  return [o, { x: o.x + dir.x * a, y: o.y + dir.y * a }, { x: o.x + dir.x * a + n.x * b, y: o.y + dir.y * a + n.y * b }, { x: o.x + n.x * b, y: o.y + n.y * b }];
}

/** Where along its wall an opening's middle is, metres from the wall's begin. */
export function openingCentre(o: WallOpening): number {
  return o.along;
}

/** A wall drawn as bodies, for the openings cut through it (see archicadBuilding's hosts). */
interface BodyWall {
  /** its body's object in `objects` */
  object: number;
  /** its reference line's begin (mm) and the unit direction along it */
  start: Pt;
  u: Pt;
  /** the absolute z of its foot, mm */
  bottom: number;
  /** whether it stands upright (not slanted), so an opening's frame is its own */
  vertical: boolean;
}

/** A flat roof's lowest-numbered outline corner (Archicad's vertex ids), mm: where its openings are measured from. */
export function lowestCorner(poly: ConstructionPolygon): Pt | null {
  const ids = poly.vertexIds[0] ?? [];
  const p = poly.contours[0]?.[ids.length ? ids.indexOf(Math.min(...ids)) : 0];
  return p ? { x: p.x * M, y: p.y * M } : null;
}

/** A point `d` mm along a wall's reference line (an arc when it is curved), and the direction there. */
export function alongWall(w: ArchicadWall): (d: number) => { p: Pt; dir: Pt } {
  const b = { x: w.begin.x * M, y: w.begin.y * M };
  const e = { x: w.end.x * M, y: w.end.y * M };
  if (w.arcAngle && w.centre) {
    const c = { x: w.centre.x * M, y: w.centre.y * M };
    const r = Math.hypot(b.x - c.x, b.y - c.y) || 1;
    const a0 = Math.atan2(b.y - c.y, b.x - c.x);
    const sign = Math.sign(w.arcAngle);
    return (d) => {
      const t = a0 + (sign * d) / r;
      return { p: { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }, dir: { x: -Math.sin(t) * sign, y: Math.cos(t) * sign } };
    };
  }
  const len = Math.hypot(e.x - b.x, e.y - b.y) || 1;
  const dir = { x: (e.x - b.x) / len, y: (e.y - b.y) / len };
  return (d) => ({ p: { x: b.x + dir.x * d, y: b.y + dir.y * d }, dir });
}

/**
 * Whether a straight wall's cached footprint lies along it: every point within its thickness and
 * reference offset (and 5 cm) of its reference line, between its ends. Curved walls' are taken as they are.
 */
export function footprintOnWall(w: ArchicadWall, footprint: ConstructionPolygon): boolean {
  if (w.arcAngle) return true;
  const dx = w.end.x - w.begin.x;
  const dy = w.end.y - w.begin.y;
  const len = Math.hypot(dx, dy);
  if (!len) return true;
  const reach = Math.max(w.thickness, w.endThickness) + Math.abs(w.referenceOffset) + 0.05;
  return footprint.contours.every((c) =>
    c.every((p) => {
      const along = ((p.x - w.begin.x) * dx + (p.y - w.begin.y) * dy) / len;
      const across = (-(p.x - w.begin.x) * dy + (p.y - w.begin.y) * dx) / len;
      return along > -reach && along < len + reach && Math.abs(across) < reach;
    }),
  );
}

/** A wall's plan outline from its reference line and faces, mm, for a wall Archicad cached none for. */
export function wallOutline(w: ArchicadWall): Pt[][] | null {
  const b = { x: w.begin.x * M, y: w.begin.y * M };
  const e = { x: w.end.x * M, y: w.end.y * M };
  const len = Math.hypot(e.x - b.x, e.y - b.y);
  if (!len) return null;
  const [outside, inBegin, inEnd] = [w.faces.outside * M, w.faces.insideBegin * M, w.faces.insideEnd * M];
  if (w.arcAngle && w.centre) {
    // the faces are arcs about the same centre, offset from the reference arc
    const c = { x: w.centre.x * M, y: w.centre.y * M };
    const r = Math.hypot(b.x - c.x, b.y - c.y);
    const a0 = Math.atan2(b.y - c.y, b.x - c.x);
    const n = Math.max(2, Math.ceil(Math.abs(w.arcAngle) / (Math.PI / 18)));
    // the left normal of a counter-clockwise arc points to its centre
    const side = (k: number, off: number): Pt => {
      const t = a0 + (w.arcAngle * k) / n;
      const rr = r - Math.sign(w.arcAngle) * off;
      return { x: c.x + rr * Math.cos(t), y: c.y + rr * Math.sin(t) };
    };
    const out = Array.from({ length: n + 1 }, (_, k) => side(k, outside));
    const inner = Array.from({ length: n + 1 }, (_, k) => side(n - k, inBegin + ((inEnd - inBegin) * (n - k)) / n));
    return [cleanRing([...out, ...inner])];
  }
  const nx = -(e.y - b.y) / len;
  const ny = (e.x - b.x) / len;
  const at = (p: Pt, off: number): Pt => ({ x: p.x + nx * off, y: p.y + ny * off });
  return [[at(b, outside), at(e, outside), at(e, inEnd), at(b, inBegin)]];
}

/**
 * Edges (two vertex indices each) joined end to end into chains: each runs on through a vertex where only two
 * edges meet and stops where more or fewer do; a chain that comes back to its start is closed. Every edge is in
 * one chain.
 */
export function edgeChains(edges: ArrayLike<number>): { points: number[]; closed: boolean }[] {
  const at = new Map<number, number[]>();
  const n = Math.floor(edges.length / 2);
  for (let e = 0; e < n; e++) {
    const [a, b] = [edges[2 * e], edges[2 * e + 1]];
    if (a === b) continue;
    (at.get(a) ?? at.set(a, []).get(a)!).push(e);
    (at.get(b) ?? at.set(b, []).get(b)!).push(e);
  }
  const used = new Uint8Array(n);
  const other = (e: number, v: number): number => (edges[2 * e] === v ? edges[2 * e + 1] : edges[2 * e]);
  const walk = (start: number, first: number): number[] => {
    const points = [start];
    let [v, e] = [start, first];
    for (;;) {
      used[e] = 1;
      v = other(e, v);
      points.push(v);
      const next = at.get(v)!;
      if (next.length !== 2) break;
      const f = next[0] === e ? next[1] : next[0];
      if (used[f]) break;
      e = f;
    }
    return points;
  };
  const chains: { points: number[]; closed: boolean }[] = [];
  // from every vertex that isn't a plain pass-through first, then round what's left (closed loops)
  for (const pass of [true, false])
    for (const [v, list] of at)
      if (!pass || list.length !== 2)
        for (const e of list)
          if (!used[e]) {
            const points = walk(v, e);
            const closed = points.length > 2 && points[0] === points[points.length - 1];
            chains.push({ points: closed ? points.slice(0, -1) : points, closed });
          }
  return chains;
}

/**
 * Points along an arc in plan from `from` to `to` turning by `angle` (counter-clockwise when positive), at
 * most 5° apart, their heights running evenly from one end's to the other's.
 */
export function arcPoints(from: Vec, to: Vec, angle: number): Vec[] {
  const d = { x: to[0] - from[0], y: to[1] - from[1] };
  const chord = Math.hypot(d.x, d.y);
  if (!chord || Math.abs(angle) < 1e-9 || Math.abs(angle) >= 2 * Math.PI) return [from, to];
  // the centre lies left of the chord for a counter-clockwise arc
  const h = chord / 2 / Math.tan(angle / 2);
  const c = { x: (from[0] + to[0]) / 2 - (d.y / chord) * h, y: (from[1] + to[1]) / 2 + (d.x / chord) * h };
  const r = Math.hypot(from[0] - c.x, from[1] - c.y);
  const a0 = Math.atan2(from[1] - c.y, from[0] - c.x);
  const n = Math.max(1, Math.ceil(Math.abs(angle) / (Math.PI / 36)));
  return Array.from({ length: n + 1 }, (_, k): Vec =>
    k === 0 ? from : k === n ? to : [c.x + r * Math.cos(a0 + (angle * k) / n), c.y + r * Math.sin(a0 + (angle * k) / n), from[2] + ((to[2] - from[2]) * k) / n],
  );
}

/** Local to world, mm, for a stair's or railing's plan points. */
export function placer(pl: { origin: { x: number; y: number; z: number }; matrix: readonly number[] }): (p: { x: number; y: number }) => Pt {
  const m = pl.matrix;
  return (p) => ({ x: (pl.origin.x + m[0] * p.x + m[1] * p.y) * M, y: (pl.origin.y + m[3] * p.x + m[4] * p.y) * M });
}

type Section = { kind: "rectangular"; width: number; height: number } | { kind: "circular"; diameter: number } | { kind: "profile"; profileObject: string | null; profile: number | null };
type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

/**
 * Where a beam's or column's section has its middle, from the point its anchor (0..8: rows from the top, each left to right)
 * is on, x to the right and y up, in the section's own units; a profile has its own origin there (0, 0).
 */
export function anchorMiddle(s: Section | null, anchor: number, mirrored: boolean): Pt {
  const [w, h] = s?.kind === "rectangular" ? [s.width, s.height] : s?.kind === "circular" ? [s.diameter, s.diameter] : [0, 0];
  const [col, row] = [anchor % 3, Math.floor(anchor / 3)];
  const x = col === 0 ? w / 2 : col === 2 ? -w / 2 : 0;
  return { x: mirrored ? -x : x, y: row === 0 ? -h / 2 : row === 2 ? h / 2 : 0 };
}

/** A member's body: its section along `from` → `to`; a profiled one is the box of its profile, drawn see-through. */
export function memberBody(from: Vec, to: Vec, section: Section | null, bounds: Bounds | null, turnBy: number): Body | null {
  if (section?.kind === "rectangular" && section.width > 0 && section.height > 0) return { ...flatFaces(memberBox(from, to, section.width * M, section.height * M, turnBy)) };
  if (section?.kind === "circular" && section.diameter > 0) return { ...flatFaces(memberCylinder(from, to, section.diameter * M)) };
  if (bounds && bounds.maxX > bounds.minX && bounds.maxY > bounds.minY) return { ...flatFaces(memberBox(from, to, (bounds.maxX - bounds.minX) * M, (bounds.maxY - bounds.minY) * M, turnBy)), box: true };
  return null;
}

/** "Rectangular 300 × 500", "Round Ø 400", "Profile". */
export function sectionName(s: Section | null): string {
  if (s?.kind === "rectangular") return `Rectangular ${Math.round(s.width * M)} × ${Math.round(s.height * M)}`;
  if (s?.kind === "circular") return `Round Ø ${Math.round(s.diameter * M)}`;
  return s ? "Profile" : "";
}

/** A column's section in plan about its origin, turned by `rotation`; mm. */
export function sectionOutline(s: Section | null, bounds: Bounds | null, o: Pt, rotation: number): Pt[] | null {
  const [c, sn] = [Math.cos(rotation), Math.sin(rotation)];
  const at = (x: number, y: number): Pt => ({ x: o.x + x * c - y * sn, y: o.y + x * sn + y * c });
  if (s?.kind === "circular" && s.diameter > 0) {
    const r = (s.diameter * M) / 2;
    return Array.from({ length: 24 }, (_, k) => at(r * Math.cos((k * Math.PI) / 12), r * Math.sin((k * Math.PI) / 12)));
  }
  const [w, h] = s?.kind === "rectangular" ? [s.width * M, s.height * M] : bounds ? [(bounds.maxX - bounds.minX) * M, (bounds.maxY - bounds.minY) * M] : [0, 0];
  if (!(w > 0 && h > 0)) return null;
  return [at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)];
}

export function cross(a: Vec, b: Vec): Vec {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * Triangles (nine numbers a triangle, as cutOpening and subtractMeshes give them) held flat: the same corners, one face a
 * triangle, a last run shorter than nine left out (as before, when a face was made of each whole triangle).
 */
function flatTriangles(tris: ArrayLike<number>): FlatFaces {
  const count = Math.floor(tris.length / 9);
  const xyz = new Float64Array(count * 9);
  for (let i = 0; i < xyz.length; i++) xyz[i] = tris[i]!;
  const starts = new Uint32Array(count + 1);
  for (let i = 0; i <= count; i++) starts[i] = 9 * i;
  return { xyz, starts };
}

/** A body's faces as triangles, 9 numbers each: each face laid flat on the plane it most faces and cut up. */
export function facesToTriangles(faces: readonly number[][]): number[] {
  const out: number[] = [];
  for (const f of faces) {
    const n = Math.floor(f.length / 3); // whole corners: a count that is not a multiple of 3 read past the face's end
    if (n < 3) continue;
    // its normal (Newell's), to choose the plane it is laid on
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      nx += (f[3 * i + 1] - f[3 * j + 1]) * (f[3 * i + 2] + f[3 * j + 2]);
      ny += (f[3 * i + 2] - f[3 * j + 2]) * (f[3 * i] + f[3 * j]);
      nz += (f[3 * i] - f[3 * j]) * (f[3 * i + 1] + f[3 * j + 1]);
    }
    const [ax, ay, az] = [Math.abs(nx), Math.abs(ny), Math.abs(nz)];
    const [p, q] = az >= ax && az >= ay ? [0, 1] : ax >= ay ? [1, 2] : [2, 0];
    const flat: number[] = [];
    for (let i = 0; i < n; i++) flat.push(f[3 * i + p], f[3 * i + q]);
    for (const t of earcut(flat)) out.push(f[3 * t], f[3 * t + 1], f[3 * t + 2]);
  }
  return out;
}

/**
 * The closed prism a planar ring (mm, its points in one plane) makes when swept along `dir` from `lo` to `hi`
 * (distances along dir), as triangles, 9 numbers each; null when the ring has no area.
 */
export function sweptRing(ring: readonly Vec[], dir: Vec, lo: number, hi: number): number[] | null {
  if (ring.length < 3) return null;
  // the ring is triangulated in the two axes the sweep doesn't run along
  const drop = Math.abs(dir[0]) >= Math.abs(dir[1]) && Math.abs(dir[0]) >= Math.abs(dir[2]) ? 0 : Math.abs(dir[1]) >= Math.abs(dir[2]) ? 1 : 2;
  const [a0, a1] = [0, 1, 2].filter((k) => k !== drop);
  const tri = earcut(ring.flatMap((p) => [p[a0], p[a1]]));
  if (!tri.length) return null;
  const at = (p: Vec, t: number): Vec => [p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t];
  const out: number[] = [];
  for (let i = 0; i < tri.length; i += 3) {
    const [p, q, s] = [ring[tri[i]], ring[tri[i + 1]], ring[tri[i + 2]]];
    out.push(...at(p, lo), ...at(q, lo), ...at(s, lo), ...at(s, hi), ...at(q, hi), ...at(p, hi));
  }
  for (let k = 0; k < ring.length; k++) {
    const [p, q] = [ring[k], ring[(k + 1) % ring.length]];
    out.push(...at(p, lo), ...at(q, lo), ...at(q, hi), ...at(p, lo), ...at(q, hi), ...at(p, hi));
  }
  return out;
}

/** The largest coordinate a cut is made of (mm, a thousand kilometres): csg never finishes a cut of anything past it. */
const MAX_CUT_MM = 1e12;
function cuttable(xs: ArrayLike<number>): boolean {
  for (let i = 0; i < xs.length; i++) if (!(Math.abs(xs[i]) <= MAX_CUT_MM)) return false;
  return true;
}

/**
 * The bodies with each prism taken away (core's subtractMeshes, the triangles of each body); null when a cut
 * can't be made (too many triangles), so the element is kept whole.
 */
export function cutPrisms(bodies: readonly Body[], prisms: number[][]): Body[] | null {
  // a NaN, an infinity or a coordinate past MAX_CUT_MM has no place in the booleans: csg never finishes a cut of one (it ran the heap out), so the
  // element is kept whole, as for a cut that can't be made
  if (!prisms.every(cuttable)) return null;
  const out: Body[] = [];
  for (const b of bodies) {
    const tris = facesToTriangles(facesOf(b));
    if (!cuttable(tris)) return null;
    const r = subtractMeshes(tris, [...prisms]);
    if (!r) return null;
    out.push({ ...b, ...flatTriangles(r.triangles) });
  }
  return out;
}

/**
 * A wall's bodies with its doors' and windows' holes cut through them (core's cutOpening, across the
 * whole wall, along its reference line from `start`, model z), each hole a box: a leaning or profiled
 * wall cut as Rodeo cuts its own walls. A hole that ends where the body does (a door against the wall's end) is taken past
 * it, or the jamb and the end would be left standing on one another. Null when one can't be cut cleanly.
 */
export function cutBodies(bodies: readonly Body[], frame: { start: Pt; u: Pt }, cuts: readonly { a0: number; a1: number; z0: number; z1: number }[]): Body[] | null {
  const out: Body[] = [];
  for (const b of bodies) {
    let tris: ArrayLike<number> = facesToTriangles(facesOf(b));
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i + 2 < tris.length; i += 3) {
      const a = (tris[i]! - frame.start.x) * frame.u.x + (tris[i + 1]! - frame.start.y) * frame.u.y;
      if (a < lo) lo = a;
      if (a > hi) hi = a;
    }
    for (const c of cuts) {
      const a0 = Math.abs(c.a0 - lo) <= WELD_MM ? c.a0 - 1000 : c.a0;
      const a1 = Math.abs(c.a1 - hi) <= WELD_MM ? c.a1 + 1000 : c.a1;
      const r = cutOpening(tris, frame, { a0, a1, z0: c.z0, z1: c.z1 });
      if (!r) return null;
      tris = r.triangles;
    }
    out.push({ ...b, ...flatTriangles(tris) });
  }
  return out;
}

/** Corners this near (mm) are one where a solid's triangles are turned to face outward (csg's outward). */
const WELD_MM = 0.01;
/** A cut that takes away less than this (mm³, a cubic centimetre) leaves its element as it was. */
const UNCUT_MM3 = 1e3;
/** A wall or slab cut of less than this that shows (mm³, a tenth of a litre: 10 cm square, 1 cm thick) stays a wall or slab. */
const UNSEEN_MM3 = 1e5;

/**
 * The solid element operations stage of archicadBuilding, after archicadObjects: each operation's target with its
 * operator taken away, or only what the two share kept, the operator first swept up or down past the target when the
 * operation says so (sweptSolids), as Archicad's Solid Element Operations make them, in the order the file keeps them.
 * A target made as bodies is cut in place. A wall or slab is cut as its own solid and made bodies only where the cut
 * shows: one taken away only where a shown operator stands (a wall where another crosses it, or under the beam it
 * meets) stays a wall or slab; one made bodies takes its openings with it, cut through it. `walls`, `slabs` and
 * `openings` are changed in place (the walls and slabs left, the openings pointed at them).
 *
 * A wall cropped to roofs (ArchicadWall.crops) is cut to their planes first of all, as its own shape.
 *
 * An element trimmed to a roof (its part under the roof kept) is cut last, by the roof from where it stops in it
 * (trimReach) upwards, and a wall also by the roofs joined to it, where the roofs it is trimmed to don't reach (trimEnds).
 * A wall its roofs don't divide (it runs out past their edges as high as they are: trimEnds) stays
 * whole, as Archicad leaves it.
 */
export function archicadSolidOperations(
  r: ArchicadRead,
  setup: ArchicadSetup,
  parts: { walls: Wall[]; slabs: Slab[]; objects: BuildingObject[]; openings: Opening[] },
  hosts: ReadonlyMap<string, { storey: number; wall?: number }>,
  slabAt: ReadonlyMap<string, { slab: number }>,
): void {
  const ops = r.solidOperations?.operations ?? [];
  const trims = (r.solidOperations?.trims ?? []).filter((t) => t.keep === "under" && t.target !== t.roof);
  const wallRead = new Map(r.construction.walls.map((w) => [w.guid, w]));
  const cropped = r.construction.walls.filter((w) => w.crops?.length && hosts.has(w.guid)).map((w) => w.guid);
  if (!ops.length && !trims.length && !cropped.length) return;
  const { approx, categories, made } = setup;
  const { walls, slabs, objects, openings } = parts;
  // an element's own solid as it was made, before any operation cut it: an object's bodies (those drawn only as
  // their box left out), a wall's or slab's prism; null when it wasn't made (on no story, of no size)
  type Solid = { tris: ArrayLike<number>; category: number; boxed: boolean };
  const solids = new Map<string, Solid | null>();
  // what a wall's own crops take away from it, as its first step
  const cropOf = (guid: string, tris: ArrayLike<number>): Step[] => {
    const w = wallRead.get(guid);
    const host = hosts.get(guid);
    if (!w?.crops?.length || !host) return [];
    const reach = boxOf(tris);
    const cutters = cropCutters(w, setup.elevation(host.storey) + w.bottomOffset * M, reach[5]!).filter((c) => boxesMeet(reach, boxOf(c)));
    return cutters.length ? [{ kind: "subtract", cutters }] : [];
  };
  const asCropped = (guid: string, tris: ArrayLike<number>): ArrayLike<number> => operated(tris, cropOf(guid, tris)) ?? tris;
  const solidOf = (guid: string): Solid | null => {
    if (solids.has(guid)) return solids.get(guid)!;
    let s: Solid | null = null;
    const at = made.get(guid);
    const wall = hosts.get(guid)?.wall;
    const slab = slabAt.get(guid)?.slab;
    if (at?.length) {
      const bodies = at.flatMap((i) => objects[i]!.bodies);
      const solid = bodies.filter((b) => !b.box);
      s = { tris: asCropped(guid, outward(joined(solid.map((b) => facesToTriangles(facesOf(b)))), WELD_MM)), category: objects[at[0]!]!.category, boxed: !solid.length && bodies.length > 0 };
    } else if (wall !== undefined) s = { tris: asCropped(guid, wallSolid(walls[wall]!)), category: walls[wall]!.category, boxed: false };
    else if (slab !== undefined) s = { tris: slabSolid(slabs[slab]!), category: slabs[slab]!.category, boxed: false };
    solids.set(guid, s);
    return s;
  };
  for (const op of ops) solidOf(op.operator);
  for (const t of trims) solidOf(t.roof);
  const byTarget = new Map<string, Cut[]>();
  for (const op of ops) if (op.target !== op.operator) (byTarget.get(op.target) ?? byTarget.set(op.target, []).get(op.target)!).push(op);
  const roofs = new Map(r.construction.roofs.map((x) => [x.guid, x]));
  // the trims, after the operations, an element's together: the first carries what its roofs cut past their edges
  const trimmed = new Map<string, Cut[]>();
  // the other roofs that are shown, each with its thickness straight up
  const roofsBeside = (cuts: readonly Cut[]): TrimRoof[] =>
    r.construction.roofs.flatMap((x) => {
      const o = cuts.some((c) => c.operator === x.guid) ? null : solidOf(x.guid);
      return o && !o.boxed && !categories[o.category]?.hidden ? [{ tris: o.tris, lift: (x.thickness * M) / Math.cos(x.slope) }] : [];
    });
  for (const t of trims) {
    const roof = roofs.get(t.roof);
    if (!roof || !solidOf(t.roof)) continue;
    const cut: Cut = { guid: t.guid, target: t.target, operator: t.roof, kind: "subtract", sweep: 1, lift: trimReach(roof, wallRead.get(t.target), setup) };
    (trimmed.get(t.target) ?? trimmed.set(t.target, []).get(t.target)!).push(cut);
  }
  // the roofs joined to these, and to those joined to them
  const joinedTo = (named: readonly string[]): string[] => {
    const seen = new Set(named);
    const list = [...named];
    for (let i = 0; i < list.length; i++)
      for (const [a, b] of r.solidOperations?.joins ?? []) {
        const next = a === list[i] ? b : b === list[i] ? a : null;
        if (next !== null && !seen.has(next)) {
          seen.add(next);
          list.push(next);
        }
      }
    return list.slice(named.length);
  };
  for (const [target, cuts] of trimmed) {
    const wall = hosts.get(target)?.wall;
    const others = wall === undefined ? [] : joinedTo(cuts.map((c) => c.operator)).flatMap((guid) => {
      const roof = roofs.get(guid);
      const o = roof ? solidOf(guid) : null;
      return o && !o.boxed && o.tris.length ? [{ guid, tris: o.tris, lift: trimReach(roof!, wallRead.get(target), setup) }] : [];
    });
    const ends = wall === undefined ? [] : trimEnds(wall, walls, cuts.map((c) => ({ tris: solidOf(c.operator)!.tris, lift: c.lift! })), others, () => roofsBeside(cuts));
    if (!ends) continue;
    const also = others.filter((o) => o.lift > 0).map((o) => o.guid);
    (byTarget.get(target) ?? byTarget.set(target, []).get(target)!).push({ ...cuts[0]!, ends, also }, ...cuts.slice(1));
  }
  // and the walls only cropped
  for (const guid of cropped) if (!byTarget.has(guid)) byTarget.set(guid, []);

  // each target's steps: its operators' solids (swept past its own extent), consecutive subtractions in one step
  const stepsOf = (list: readonly Cut[], tris: ArrayLike<number>): Step[] => {
    const box = boundsOf(tris);
    const reach = boxOf(tris);
    const steps: Step[] = [];
    for (const op of list) {
      const o = solidOf(op.operator);
      if (!o) {
        approx("solid element operations by elements that weren't made are left out");
        continue;
      }
      if (o.boxed || !o.tris.length) {
        approx("solid element operations by elements drawn as boxes are left out");
        continue;
      }
      const closed = closedSolid(o.tris);
      let cutters: number[][];
      if (op.sweep) {
        const from = op.lift ? raised(o.tris, op.lift) : o.tris;
        const ob = boundsOf(from);
        cutters = sweptSolids(from, op.sweep, op.sweep > 0 ? Math.max(box.z1, ob.z1) + 1000 : Math.min(box.z0, ob.z0) - 1000, !closed);
        if (op.ends) cutters.push(...op.ends);
      } else if (closed) cutters = [Array.from(o.tris)];
      else {
        approx("solid element operations by surfaces (not solids) are left out");
        continue;
      }
      // a cutter that doesn't reach into the target's box takes nothing from it: left out of a subtraction (only: an
      // intersection with it leaves nothing), as the csg would split the target's faces by its planes for nothing
      if (op.kind === "subtract") cutters = cutters.filter((c) => boxesMeet(reach, boxOf(c)));
      if (!cutters.length) continue;
      const last = steps[steps.length - 1];
      if (op.kind === "subtract" && last?.kind === "subtract") last.cutters.push(...cutters);
      else steps.push({ kind: op.kind, cutters });
    }
    return steps;
  };

  // an element made as bodies: each body cut in place, the element no longer one of its type's copies
  const cutInPlace = (i: number, stepsFor: (tris: ArrayLike<number>) => Step[]): void => {
    const obj = objects[i]!;
    let changed = false;
    const bodies: Body[] = [];
    for (const b of obj.bodies) {
      if (b.box) {
        bodies.push(b);
        continue;
      }
      const tris = outward(facesToTriangles(facesOf(b)), WELD_MM);
      const cut = operated(tris, stepsFor(tris));
      if (!cut) {
        approx("solid element operations that couldn't be made are left out");
        bodies.push(b);
        continue;
      }
      if (Math.abs(volumeOf(tris) - volumeOf(cut)) < UNCUT_MM3) {
        bodies.push(b);
        continue;
      }
      changed = true;
      if (cut.length) bodies.push({ ...b, ...flatTriangles(cut) });
    }
    if (!changed) return;
    const { typeKey: _t, placement: _p, ...rest } = obj;
    objects[i] = { ...rest, bodies };
  };

  const goneWalls = new Set<number>();
  const goneSlabs = new Set<number>();
  // each roof's walls that go up into it (trimReach), as they are cut: the roof gives way to them, or its edge would lie in their faces
  const intoRoof = new Map<string, number[][]>();
  for (const [target, list] of byTarget) {
    const at = made.get(target);
    const wall = hosts.get(target)?.wall;
    const slab = slabAt.get(target)?.slab;
    if (at?.length) {
      for (const i of at) cutInPlace(i, (tris) => [...cropOf(target, tris), ...stepsOf(list, tris)]);
      continue;
    }
    if (wall === undefined && slab === undefined) continue;
    // a wall or slab: cut as its own solid, made bodies where the cut shows
    const w = wall !== undefined ? walls[wall]! : null;
    const s = slab !== undefined ? slabs[slab]! : null;
    const solid = w ? wallSolid(w) : slabSolid(s!);
    const own = asCropped(target, solid);
    const steps = [...cropOf(target, solid), ...stepsOf(list, solid)];
    const cut = operated(solid, steps);
    if (!cut) {
      approx("solid element operations that couldn't be made are left out");
      continue;
    }
    const lost = volumeOf(solid) - volumeOf(cut);
    if (lost < UNCUT_MM3) continue;
    // what is taken away inside a shown operator isn't seen (each subtraction's operator, as it is)
    let unseen = 0;
    if (!steps.some((st) => st.kind === "intersect")) {
      for (const op of list) {
        const o = solidOf(op.operator);
        if (!o || o.boxed || categories[o.category]?.hidden || !closedSolid(o.tris)) continue;
        const shared = intersectMeshes([own, o.tris]);
        if (shared) unseen += volumeOf(shared.triangles);
        // a wall goes up into the roof it is trimmed to (trimReach): that part of it stays
        const stays = shared && op.lift ? intersectMeshes([cut, o.tris]) : null;
        if (stays) unseen -= volumeOf(stays.triangles);
      }
    }
    if (lost - unseen < UNSEEN_MM3) continue;
    const element = w ?? s!;
    const material = element.material ?? element.components?.find((c) => c.material !== undefined)?.material;
    let bodies: Body[] = cut.length ? [{ ...flatTriangles(cut), ...(material !== undefined ? { color: setup.materials[material]!.color, material } : {}) }] : [];
    if (w) {
      // its doors and windows: each a hole through it, as through any wall made as bodies (cutBodies)
      const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
      const u = { x: (w.end.x - w.start.x) / (len || 1), y: (w.end.y - w.start.y) / (len || 1) };
      const holes = openings.filter((o) => o.wall === wall).map((o) => {
        const along = (o.at.x - w.start.x) * u.x + (o.at.y - w.start.y) * u.y;
        return { a0: along - o.width / 2, a1: along + o.width / 2, z0: o.sill, z1: o.sill + o.height };
      });
      if (holes.length && bodies.length) {
        const holed = cutBodies(bodies, { start: w.start, u }, holes);
        if (holed) bodies = holed;
        else approx("openings in walls drawn as bodies (not cut)");
      }
      for (const op of list)
        for (const roof of [...(op.lift ? [op.operator] : []), ...(op.also ?? [])])
          if (cut.length) (intoRoof.get(roof) ?? intoRoof.set(roof, []).get(roof)!).push(Array.from(cut));
      goneWalls.add(wall!);
      approx("walls cut by solid element operations are bodies, not walls");
    } else {
      goneSlabs.add(slab!);
      approx("slabs cut by solid element operations are bodies, not slabs");
    }
    const { storey, category, name, type, properties } = element;
    objects.push({ storey, category, name, type, properties, ...(element.material !== undefined ? { material: element.material } : {}), bodies });
  }
  for (const [roof, cutters] of intoRoof) {
    for (const i of made.get(roof) ?? []) {
      cutInPlace(i, (tris) => {
        const reach = boxOf(tris);
        const near = cutters.filter((c) => boxesMeet(reach, boxOf(c)));
        return near.length ? [{ kind: "subtract", cutters: near }] : [];
      });
    }
  }
  // the walls and slabs left, and the openings pointed at the walls left (one in a wall made bodies stands in no wall)
  if (goneWalls.size) {
    const index = new Map<number, number>();
    const kept = walls.filter((_, i) => !goneWalls.has(i) && index.set(i, index.size));
    walls.splice(0, walls.length, ...kept);
    for (let k = 0; k < openings.length; k++) {
      const o = openings[k]!;
      if (o.wall === undefined) continue;
      const { wall: _w, ...rest } = o;
      openings[k] = index.has(o.wall) ? { ...o, wall: index.get(o.wall)! } : rest;
    }
  }
  if (goneSlabs.size) slabs.splice(0, slabs.length, ...slabs.filter((_, i) => !goneSlabs.has(i)));
}

/** An operation, or an element trimmed to a roof as one: the roof, raised by `lift` (mm), swept up and taken away, and `ends` (trimEnds) with it. */
interface Cut extends SolidOperation {
  readonly lift?: number;
  readonly ends?: readonly number[][];
  /** the joined roofs `ends` cut with that the element goes up into */
  readonly also?: readonly string[];
}

/**
 * What a wall's crops take away, as cutters (mm, model z): over each plane, across the whole wall, along the stretch it crops.
 * `foot` and `top` are the heights the wall stands from and reaches.
 */
function cropCutters(w: ArchicadWall, foot: number, top: number): number[][] {
  const len = Math.hypot(w.end.x - w.begin.x, w.end.y - w.begin.y);
  if (!(len > 0)) return [];
  const [ux, uy] = [(w.end.x - w.begin.x) / len, (w.end.y - w.begin.y) / len];
  // past the wall on every side: its thickness, how far it stands off its line, and a metre
  const past = (w.thickness + Math.abs(w.faces.outside) + 1) * M;
  const out: number[][] = [];
  for (const { normal: n, distance, along } of w.crops) {
    const x0 = along ? Math.max(along.from * M, -past) : -past;
    const x1 = along ? Math.min(along.to * M, len * M + past) : len * M + past;
    if (!(x1 > x0)) continue;
    const under = [
      [x0, -past],
      [x1, -past],
      [x1, past],
      [x0, past],
    ].map(([x, y]): Vec => [w.begin.x * M + ux * x! - uy * y!, w.begin.y * M + uy * x! + ux * y!, foot + (distance * M - n.x * x! - n.y * y!) / n.z]);
    const z = Math.max(top, ...under.map((p) => p[2])) + 1000;
    const over = under.map((p): Vec => [p[0], p[1], z]);
    const faces = [[...under].reverse(), over, ...under.map((_, k) => [under[k]!, under[(k + 1) % 4]!, over[(k + 1) % 4]!, over[k]!])];
    out.push(facesToTriangles(faces.map((f) => f.flat())));
  }
  return out;
}

/** A roof's top this thick (mm) is never cut into by what is trimmed to it, so that its covering always covers. */
const ROOF_COVER_MM = 20;

/**
 * How far above a roof's underside (mm, straight up) an element trimmed to it stops: a wall goes up through the roof's
 * skins, from the lowest, as long as one of its own building materials cuts theirs (the higher intersection priority), and
 * never into the roof's top ROOF_COVER_MM. 0, the underside, for any other element.
 */
function trimReach(roof: ArchicadRoof, wall: ArchicadWall | undefined, setup: ArchicadSetup): number {
  const { buildingMaterials, composites } = setup;
  const priorityOf = (index: number): number => buildingMaterials.get(index)?.priority ?? 0;
  const skinsOf = (e: ArchicadRoof | ArchicadWall): { priority: number; thickness: number }[] =>
    e.structure === "composite" ? (composites.get(e.composite)?.skins ?? []).map((s) => ({ priority: priorityOf(s.buildingMaterial), thickness: s.thickness * M }))
    : e.structure === "basic" ? [{ priority: priorityOf(e.buildingMaterial), thickness: e.thickness * M }]
    : [];
  if (!wall) return 0;
  const skins = skinsOf(roof);
  let reach = 0;
  for (const own of skinsOf(wall)) {
    let up = 0;
    for (let i = skins.length - 1; i >= 0 && skins[i]!.priority < own.priority; i--) up += skins[i]!.thickness;
    reach = Math.max(reach, up);
  }
  return Math.max(Math.min(reach, roof.thickness * M - ROOF_COVER_MM), 0) / Math.cos(roof.slope);
}

/** A roof an element is trimmed to: its solid, cutting the element `lift` (mm) above its underside. */
interface TrimRoof {
  readonly tris: ArrayLike<number>;
  readonly lift: number;
}

/** How far apart (mm) a trimmed wall's centreline is looked at. */
const TRIM_STEP_MM = 5;
/** A stretch of a wall this long (mm) past its roofs' edges, as high as they are, joins its part above them to its part under them. */
const STICKS_OUT_MM = 20;

/** A roof's underside: its triangles that face down, and the plane of the largest (a corner, and its fall along x and y). */
interface Underside {
  readonly faces: readonly number[][];
  readonly plane: readonly number[];
}

function undersideOf(tris: ArrayLike<number>): Underside {
  const faces: number[][] = [];
  let plane: number[] = [0, 0, Infinity, 0, 0];
  let most = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const t = [tris[i]!, tris[i + 1]!, tris[i + 2]!, tris[i + 3]!, tris[i + 4]!, tris[i + 5]!, tris[i + 6]!, tris[i + 7]!, tris[i + 8]!];
    const [ux, uy, uz] = [t[3]! - t[0]!, t[4]! - t[1]!, t[5]! - t[2]!];
    const [vx, vy, vz] = [t[6]! - t[0]!, t[7]! - t[1]!, t[8]! - t[2]!];
    const nz = ux * vy - uy * vx;
    if (!(nz < 0)) continue;
    faces.push(t);
    if (-nz > most) {
      most = -nz;
      plane = [t[0]!, t[1]!, t[2]!, (uy * vz - uz * vy) / nz, (uz * vx - ux * vz) / nz];
    }
  }
  return { faces, plane };
}

/** The height of an underside's plane at a point, its faces there or not. */
function undersideAt({ plane: p }: Underside, x: number, y: number): number {
  return p[2]! - (x - p[0]!) * p[3]! - (y - p[1]!) * p[4]!;
}

/** Whether an underside is over a point in plan. */
function isOver(u: Underside, x: number, y: number): boolean {
  return u.faces.some((t) => {
    const a = (t[3]! - t[0]!) * (y - t[1]!) - (t[4]! - t[1]!) * (x - t[0]!);
    const b = (t[6]! - t[3]!) * (y - t[4]!) - (t[7]! - t[4]!) * (x - t[3]!);
    const c = (t[0]! - t[6]!) * (y - t[7]!) - (t[1]! - t[7]!) * (x - t[6]!);
    return a <= 0 && b <= 0 && c <= 0;
  });
}

/**
 * What the roofs a wall is trimmed to cut away beyond their edges, as cutters. Where they don't reach, a roof joined to one
 * of them (`joined`) cuts instead, from its underside up. Elsewhere nothing, but where the wall's end stands in
 * another wall past the roof's edge (its reference line runs on to the other wall's), or in the next roof (`beside`, asked for
 * when needed: the other roofs, `lift` their thickness) where the two meet, the roof's plane carried on over it. Null when the
 * roofs don't divide the wall: it runs out past their edges, higher than they would be there, for more than STICKS_OUT_MM of
 * its centreline that is in neither.
 */
function trimEnds(wall: number, walls: readonly Wall[], trimmedTo: readonly TrimRoof[], joined: readonly TrimRoof[], beside: () => readonly TrimRoof[]): number[][] | null {
  const w = walls[wall]!;
  const [dx, dy] = [w.end.x - w.start.x, w.end.y - w.start.y];
  const long = Math.hypot(dx, dy);
  if (!(long > 0)) return [];
  const top = w.bottom + w.height;
  // the joined roofs after the named ones: a point under both is the named one's
  const roofs = [...trimmedTo, ...joined];
  const unders = roofs.map((r) => undersideOf(r.tris));
  const zOf = (k: number, x: number, y: number): number => undersideAt(unders[k]!, x, y) + roofs[k]!.lift;
  const over = (x: number, y: number): number => unders.findIndex((u) => isOver(u, x, y));
  // whether another wall holds a point's stretch from z up to this wall's top
  const held = (x: number, y: number, z: number): boolean =>
    walls.some((o, k) => {
      if (k === wall || !(z > o.bottom && top < o.bottom + o.height + 1)) return false;
      const [ex, ey] = [o.end.x - o.start.x, o.end.y - o.start.y];
      const len = Math.hypot(ex, ey) || 1;
      const along = ((x - o.start.x) * ex + (y - o.start.y) * ey) / len;
      const across = ((y - o.start.y) * ex - (x - o.start.x) * ey) / len;
      return along > 0 && along < len && Math.abs(across) < o.thickness / 2;
    });
  // whether z is in another roof there, or no more than STICKS_OUT_MM under it
  let others: { roof: TrimRoof; under: Underside }[] | null = null;
  const meets = (x: number, y: number, z: number): boolean => {
    others ??= beside().map((roof) => ({ roof, under: undersideOf(roof.tris) }));
    return others.some(({ roof, under }) => {
      const from = undersideAt(under, x, y);
      return z > from - STICKS_OUT_MM && z < from + roof.lift && isOver(under, x, y);
    });
  };
  const n = Math.max(1, Math.ceil(long / TRIM_STEP_MM));
  const at = (i: number): Pt => ({ x: w.start.x + (dx * (i + 0.5)) / n, y: w.start.y + (dy * (i + 0.5)) / n });
  const roofAt: number[] = [];
  for (let i = 0; i < n; i++) roofAt.push(over(at(i).x, at(i).y));
  const cutters: number[][] = [];
  let out = 0;
  // a cutter over samples i up to (not with) j of the wall, from a roof's plane up
  const carried = (roof: number, i: number, j: number): number[] => {
    const [a0, a1] = [(long * i) / n - TRIM_STEP_MM, (long * j) / n + TRIM_STEP_MM];
    const h = w.thickness / 2 + 1;
    const corner = (a: number, b: number): Pt => ({ x: w.start.x + (dx * a - dy * b) / long, y: w.start.y + (dy * a + dx * b) / long });
    const ring = [corner(a0, -h), corner(a1, -h), corner(a1, h), corner(a0, h)];
    return Array.from(outward(facesToTriangles(prismFaces(ring, [], (p) => zOf(roof, p.x, p.y), () => top + 1000)), WELD_MM));
  };
  for (let i = 0; i < n; ) {
    const under = roofAt[i]!;
    if (under >= 0) {
      let j = i + 1;
      while (j < n && roofAt[j] === under) j++;
      // the named roofs cut where they are; a joined one only here
      if (under >= trimmedTo.length) {
        let higher = false;
        for (let k = i; k < j && !higher; k++) higher = top > zOf(under, at(k).x, at(k).y);
        if (higher) cutters.push(carried(under, i, j));
      }
      i = j;
      continue;
    }
    // a stretch under none of the roofs, from sample i up to (not with) j: the roof beside it is the one carried on
    let j = i;
    while (j < n && roofAt[j]! < 0) j++;
    const roof = i > 0 ? roofAt[i - 1]! : j < n ? roofAt[j]! : -1;
    if (roof < 0) return [];
    let higher = false;
    for (let k = i; k < j; k++) {
      const { x, y } = at(k);
      const z = zOf(roof, x, y);
      if (top <= z) continue;
      higher = true;
      if (!held(x, y, z) && !meets(x, y, z)) out += long / n;
    }
    if (higher) cutters.push(carried(roof, i, j));
    i = j;
  }
  return out > STICKS_OUT_MM ? null : cutters;
}

/** Triangles raised by `by` (mm). */
function raised(tris: ArrayLike<number>, by: number): number[] {
  const out = Array.from(tris);
  for (let i = 2; i < out.length; i += 3) out[i] = out[i]! + by;
  return out;
}

/** One step of a target's operations: its operators' solids taken away from it, or only what it shares with them kept. */
interface Step {
  kind: "subtract" | "intersect";
  cutters: number[][];
}

/** The triangles with each step made (csg's subtractMeshes, intersectMeshes); null when one can't be made. */
function operated(tris: ArrayLike<number>, steps: readonly Step[]): ArrayLike<number> | null {
  if (!steps.length || !steps.every((s) => s.cutters.every(cuttable)) || !cuttable(tris)) return steps.length ? null : tris;
  let t: ArrayLike<number> = tris;
  for (const s of steps) {
    if (!t.length) break;
    if (s.kind === "subtract") {
      const r = subtractMeshes(t, s.cutters);
      if (!r) return null;
      t = r.triangles;
    } else {
      const with_ = s.cutters.length > 1 ? unionMeshes(s.cutters)?.triangles : s.cutters[0];
      if (!with_) return null;
      const r = intersectMeshes([t, with_]);
      if (!r) return null;
      t = r.triangles;
    }
  }
  return t;
}

/** Triangle lists end to end. */
function joined(lists: readonly ArrayLike<number>[]): number[] {
  const out: number[] = [];
  for (const l of lists) for (let i = 0; i < l.length; i++) out.push(l[i]!);
  return out;
}

/** The box of triangles (mm): x0, y0, z0, x1, y1, z1. */
function boxOf(tris: ArrayLike<number>): number[] {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < tris.length; i += 3)
    for (let k = 0; k < 3; k++) {
      b[k] = Math.min(b[k]!, tris[i + k]!);
      b[k + 3] = Math.max(b[k + 3]!, tris[i + k]!);
    }
  return b;
}

/** Whether two boxes (boxOf) overlap by more than WELD_MM along every axis. */
function boxesMeet(a: readonly number[], b: readonly number[]): boolean {
  for (let k = 0; k < 3; k++) if (!(a[k]! < b[k + 3]! - WELD_MM && b[k]! < a[k + 3]! - WELD_MM)) return false;
  return true;
}

/** The z range of triangles (mm). */
function boundsOf(tris: ArrayLike<number>): { z0: number; z1: number } {
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let i = 2; i < tris.length; i += 3) {
    z0 = Math.min(z0, tris[i]!);
    z1 = Math.max(z1, tris[i]!);
  }
  return { z0, z1 };
}

/** The volume triangles enclose (mm³), each turned outward; 0 for none. */
export function volumeOf(tris: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [tris[i]!, tris[i + 1]!, tris[i + 2]!, tris[i + 3]!, tris[i + 4]!, tris[i + 5]!, tris[i + 6]!, tris[i + 7]!, tris[i + 8]!];
    v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return Math.abs(v / 6);
}

/**
 * Whether triangles close round a volume: their sides' areas, each the way it faces, add up to almost nothing (a surface
 * open at its edges adds up to its outline's area), however its corners meet along its edges.
 */
export function closedSolid(tris: ArrayLike<number>): boolean {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let total = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const [ux, uy, uz] = [tris[i + 3]! - tris[i]!, tris[i + 4]! - tris[i + 1]!, tris[i + 5]! - tris[i + 2]!];
    const [vx, vy, vz] = [tris[i + 6]! - tris[i]!, tris[i + 7]! - tris[i + 1]!, tris[i + 8]! - tris[i + 2]!];
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    sx += nx;
    sy += ny;
    sz += nz;
    total += Math.hypot(nx, ny, nz);
  }
  return total > 0 && Math.hypot(sx, sy, sz) < 0.01 * total;
}

/** The faces of a wall whose ends other walls cut: its two faces, and between them a face for each side of its outline. */
function endedFaces(w: Wall, len: number, u: Pt, n: Pt): number[][] {
  const h = w.thickness / 2;
  const at = (p: Pt, across: number): number[] => [w.start.x + u.x * p.x + n.x * across, w.start.y + u.y * p.x + n.y * across, w.bottom + p.y];
  const elevation: Pt[] = [
    { x: 0, y: 0 },
    { x: len, y: 0 },
    { x: len, y: w.height },
    { x: 0, y: w.height },
  ];
  const { left, right, over } = cutFaces([elevation], len, w.ends!)[0]!;
  const apart = (p: Pt, q: Pt): boolean => p.x !== q.x || p.y !== q.y;
  // each face without the corners a step puts only on the other
  const own = (ring: Pt[]): Pt[] => ring.filter((p, i) => apart(p, ring[(i + 1) % ring.length]!));
  const faces = [own(right).flatMap((p) => at(p, -h)), own(left).reverse().flatMap((p) => at(p, h))];
  const middle = (i: number): number[] | null => (over[i] ? at(over[i]!, (over[i]!.across - 0.5) * w.thickness) : null);
  right.forEach((p, i) => {
    const j = (i + 1) % right.length;
    const [q, a, b] = [right[j]!, left[i]!, left[j]!];
    const [mi, mj] = [middle(i), middle(j)];
    const [pr, pl, ql, qr] = [at(p, -h), at(a, h), at(b, h), at(q, -h)];
    // a step whose two sides cross is a triangle each side of the crossing
    if (mi && mj && over[i] === over[j]) faces.push([...pr, ...mi, ...qr], [...mi, ...pl, ...ql]);
    else if (mi || mj) {
      const [m, ring] = mi ? [mi, [pl, ql, ...(mj ? [mj] : []), qr, pr]] : [mj!, [qr, pr, pl, ql]];
      for (let k = 0; k + 1 < ring.length; k++) faces.push([...m, ...ring[k]!, ...ring[k + 1]!]);
    } else faces.push([...pr, ...pl, ...(apart(a, b) ? ql : []), ...(apart(p, q) ? qr : [])]);
  });
  return faces;
}

/** A wall's own solid: from its foot to its top along its centreline, its ends cut where other walls meet it (ends), its outlined holes through it (cutOuts). */
function wallSolid(w: Wall): ArrayLike<number> {
  const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
  const u = { x: (w.end.x - w.start.x) / len, y: (w.end.y - w.start.y) / len };
  const n = { x: -u.y, y: u.x };
  const h = w.thickness / 2;
  const ring: Pt[] = [
    { x: w.start.x + n.x * h, y: w.start.y + n.y * h },
    { x: w.start.x - n.x * h, y: w.start.y - n.y * h },
    { x: w.end.x - n.x * h, y: w.end.y - n.y * h },
    { x: w.end.x + n.x * h, y: w.end.y + n.y * h },
  ];
  const box = outward(facesToTriangles(w.ends ? endedFaces(w, len, u, n) : flatPrism(ring, [], w.bottom, w.bottom + w.height)), WELD_MM);
  if (!w.cutOuts?.length) return box;
  // each hole across the wall: its outline (x along from the start, y up from the foot) through the thickness and past it
  const cuts = w.cutOuts.map((hole) => {
    const local = facesToTriangles(flatPrism(hole, [], -h - 10, h + 10));
    const world: number[] = [];
    for (let i = 0; i + 2 < local.length; i += 3) {
      const [x, y, z] = [local[i]!, local[i + 1]!, local[i + 2]!];
      world.push(w.start.x + u.x * x + n.x * z, w.start.y + u.y * x + n.y * z, w.bottom + y);
    }
    return outward(world, WELD_MM);
  });
  return subtractMeshes(box, cuts)?.triangles ?? box;
}

/** A slab's own solid: its outline and holes from its underside to its top. */
function slabSolid(s: Slab): ArrayLike<number> {
  return outward(facesToTriangles(flatPrism(s.outline, s.holes ?? [], s.bottom, s.bottom + s.thickness)), WELD_MM);
}

/** Whether two triangles, seen straight down, lie over each other by more than WELD_MM. */
function overEachOther(a: readonly number[], b: readonly number[]): boolean {
  for (const [p, q] of [[a, b], [b, a]] as const) {
    for (let k = 0; k < 3; k++) {
      const m = (k + 1) % 3;
      const [nx, ny] = [p[3 * k + 1]! - p[3 * m + 1]!, p[3 * m]! - p[3 * k]!];
      const len = Math.sqrt(nx * nx + ny * ny);
      if (!(len > 0)) continue;
      const along = (t: readonly number[], i: number): number => (t[3 * i]! * nx + t[3 * i + 1]! * ny) / len;
      const [p0, p1, p2, q0, q1, q2] = [along(p, 0), along(p, 1), along(p, 2), along(q, 0), along(q, 1), along(q, 2)];
      if (Math.min(Math.max(p0, p1, p2) - Math.min(q0, q1, q2), Math.max(q0, q1, q2) - Math.min(p0, p1, p2)) <= WELD_MM) return false;
    }
  }
  return true;
}

/**
 * A piece's faces in groups that lie clear of each other seen straight down, each in the piece's order: one group for most.
 * A piece that lies over itself (the undersides of a sloping I-beam's flanges, joined by its sloping end) would be swept as
 * a solid that goes through itself, which the csg can't cut with.
 */
function clearOfItself(faces: readonly number[][], piece: readonly number[]): number[][] {
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  const boxes = new Map<number, number[]>();
  for (const i of piece) {
    const t = faces[i]!;
    const b = [Math.min(t[0]!, t[3]!, t[6]!), Math.min(t[1]!, t[4]!, t[7]!), Math.max(t[0]!, t[3]!, t[6]!), Math.max(t[1]!, t[4]!, t[7]!)];
    boxes.set(i, b);
    for (let k = 0; k < 2; k++) {
      lo[k] = Math.min(lo[k]!, b[k]!);
      hi[k] = Math.max(hi[k]!, b[k + 2]!);
    }
  }
  // only faces in the same cells of a grid over the piece are compared
  const cells = Math.min(64, Math.ceil(Math.sqrt(piece.length)));
  const cell = (v: number, k: number): number => Math.min(cells - 1, Math.max(0, Math.floor(((v - lo[k]!) / (hi[k]! - lo[k]! || 1)) * cells)));
  const out: number[][] = [];
  let left: readonly number[] = piece;
  while (left.length) {
    const group: number[] = [];
    const rest: number[] = [];
    const grid = new Map<number, number[]>();
    for (const i of left) {
      const b = boxes.get(i)!;
      const spots: number[] = [];
      for (let x = cell(b[0]!, 0); x <= cell(b[2]!, 0); x++) for (let y = cell(b[1]!, 1); y <= cell(b[3]!, 1); y++) spots.push(x * cells + y);
      if (spots.some((s) => grid.get(s)?.some((j) => overEachOther(faces[i]!, faces[j]!)))) {
        rest.push(i);
        continue;
      }
      group.push(i);
      for (const s of spots) (grid.get(s) ?? grid.set(s, []).get(s)!).push(i);
    }
    out.push(group);
    left = rest;
  }
  return out;
}

/**
 * A solid swept up (`dir` 1) to the height `far`, or down (-1) to it, as closed solids whose union is the sweep: each
 * connected piece of its faces that face away from the sweep (its underside, for a sweep up), its outer edges drawn
 * straight to `far` and its copy there turned over (a piece that lies over itself in parts, clearOfItself). `open` (a
 * surface, not a solid) takes every face that isn't upright,
 * each turned to face away. Faces whose corners don't meet (a corner on another's side) are pieces of their own.
 */
export function sweptSolids(tris: ArrayLike<number>, dir: 1 | -1, far: number, open: boolean): number[][] {
  // the faces that face away from the sweep, each turned that way
  const picked: number[][] = [];
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const t = [tris[i]!, tris[i + 1]!, tris[i + 2]!, tris[i + 3]!, tris[i + 4]!, tris[i + 5]!, tris[i + 6]!, tris[i + 7]!, tris[i + 8]!];
    const [ux, uy, uz, vx, vy, vz] = [t[3]! - t[0]!, t[4]! - t[1]!, t[5]! - t[2]!, t[6]! - t[0]!, t[7]! - t[1]!, t[8]! - t[2]!];
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz);
    if (!(len > 1e-9)) continue;
    const facing = (dir * nz) / len;
    if (facing < -1e-6) picked.push(t);
    else if (open && facing > 1e-6) picked.push([t[0]!, t[1]!, t[2]!, t[6]!, t[7]!, t[8]!, t[3]!, t[4]!, t[5]!]);
  }
  if (!picked.length) return [];
  // corners welded at a hundredth of a millimetre; triangles joined where they share a side
  const key = (t: number[], k: number): string => `${Math.round(t[3 * k]! * 100)},${Math.round(t[3 * k + 1]! * 100)},${Math.round(t[3 * k + 2]! * 100)}`;
  const corners = picked.map((t) => [key(t, 0), key(t, 1), key(t, 2)]);
  const side = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const bySide = new Map<string, number[]>();
  corners.forEach((c, i) => {
    for (let k = 0; k < 3; k++) {
      const s = side(c[k]!, c[(k + 1) % 3]!);
      (bySide.get(s) ?? bySide.set(s, []).get(s)!).push(i);
    }
  });
  const root = picked.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
  for (const list of bySide.values()) for (let k = 1; k < list.length; k++) root[find(list[k]!)] = find(list[0]!);
  const pieces = new Map<number, number[]>();
  picked.forEach((_, i) => (pieces.get(find(i)) ?? pieces.set(find(i), []).get(find(i))!).push(i));
  const out: number[][] = [];
  for (const piece of [...pieces.values()].flatMap((p) => clearOfItself(picked, p))) {
    const solid: number[] = [];
    const own = new Set(piece);
    for (const i of piece) {
      const t = picked[i]!;
      // the face, and its copy at `far` turned over
      solid.push(...t, t[0]!, t[1]!, far, t[6]!, t[7]!, far, t[3]!, t[4]!, far);
      // a side no other face of the piece shares: a wall from it to `far`
      for (let k = 0; k < 3; k++) {
        if (bySide.get(side(corners[i]![k]!, corners[i]![(k + 1) % 3]!))!.filter((j) => own.has(j)).length > 1) continue;
        const [ax, ay, az] = [t[3 * k]!, t[3 * k + 1]!, t[3 * k + 2]!];
        const m = (k + 1) % 3;
        const [bx, by, bz] = [t[3 * m]!, t[3 * m + 1]!, t[3 * m + 2]!];
        solid.push(bx, by, bz, ax, ay, az, ax, ay, far, bx, by, bz, ax, ay, far, bx, by, far);
      }
    }
    out.push(solid);
  }
  return out;
}
