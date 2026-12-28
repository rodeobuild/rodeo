// IFC import, the reading side: a building model's elements as mesh parts, read with web-ifc
// (MPL-2.0; its script and WebAssembly load only when a file is imported). Each element with
// geometry becomes a part, split by colour (and opacity) where its pieces differ, named as the element
// (or its IFC class when it has none), tagged with its IFC class, and grouped under the building storey
// that holds it, directly, through the element it is a part of, or through a space; an element held by
// the site or the building (no storey) is grouped under that site's or building's name. web-ifc places
// the geometry in metres, y up, with the file's own length unit already applied (a millimetre file, an
// inch file). Spaces (which web-ifc doesn't stream) come in through their flat meshes. An
// IfcIndexedColourMap gives each triangle of its face set its colour, which web-ifc doesn't apply.
// Openings are voids already cut from what they open, so they are left out and counted. Grid axes and
// annotation curves, which web-ifc doesn't mesh, come in as 2D lines (`shapes`), in plan. Each element's
// property sets (its own and its type's) come with it as `extras.ifc`. An IFC-ZIP file is unzipped first;
// an IFC-XML or IFC-JSON file is turned into IFC-SPF text first (asIfcSpf, ifcText.ts), as web-ifc reads
// neither. It reads what write.ts writes.

import type { IfcAPI, PlacedGeometry, Vector } from "web-ifc";
import { concat } from "@rodeo.build/vwx/bytes";
import type { NewShape } from "@rodeo.build/vwx/types";
import type { PropertySets, Property } from "@rodeo.build/vwx/building";
import { treeTop, type MeshFile, type MeshLine, type MeshTreeGroup } from "@rodeo.build/vwx/meshFile";
import type { MeshTexture } from "@rodeo.build/format";
import { applyFrame, applyFrames, CHORDS, composeFrames, curveReader, IDENTITY, numberOf, parseIndexedSegments, refId, type Curve, type CurveReader, type Frame, type IndexedSegment } from "./ifcCurves.ts";
import { LoopAreas, surfaceArea, type SpaceBoundaryRead } from "./ifcBoundaries.ts";
import { describeTransform, isUnitTransform, pictureOf, pixelTexturePng, textureTransformOf, triangleUvs, urlNames, binaryBytes, type PictureRead } from "./ifcTextures.ts";
import { unzip } from "@rodeo.build/codecs";
import { IFC2X2_READ_AS, IFC2X2_SCHEMA } from "./ifc2x2.ts";
import { propertyLines, worthPass } from "./ifcProperties.ts";
import { type MeshPartDraft, flatPart } from "@rodeo.build/format";

type WebIfc = typeof import("web-ifc");

/** web-ifc's module and an IfcAPI it has initialised. */
export interface IfcReader {
  lib: WebIfc;
  api: IfcAPI;
}

/** A line's attributes as web-ifc gives them: a reference is { value: id, type }, a typed value { name, value }. */
type Line = Record<string, unknown>;

/** What an element carries besides its geometry, as a part's `extras.ifc`. */
export interface IfcExtras {
  /** the IFC class, e.g. "IfcWall" */
  type: string;
  globalId: string;
  name: string;
  /** its PredefinedType without the dots (DOOR, GATE, FLOOR, RIGIDSEGMENT, USERDEFINED, ...), when it has one */
  predefinedType?: string;
  /** its ObjectType: the type's name, which a PredefinedType of USERDEFINED is given with, when it has one */
  objectType?: string;
  /** its Description, when it has one */
  description?: string;
  /** its Tag (the number or label the element is given), when it has one */
  tag?: string;
  /** a space's LongName (the room's full name beside its Name, the number), when it has one */
  longName?: string;
  /** an IFC2X3 space's InteriorOrExteriorSpace without the dots (INTERNAL, EXTERNAL, NOTDEFINED), when it has one */
  interiorOrExteriorSpace?: string;
  /** a space's ElevationWithFlooring in mm, when it has one */
  elevationWithFlooring?: number;
  /** an IFC2X3 roof's, stair's or ramp's ShapeType without the dots (FLAT_ROOF, SPIRAL_STAIR, ...): IFC4's PredefinedType */
  shapeType?: string;
  /** its property sets, by name, in Rodeo's property kinds (lengths mm, areas mm², volumes mm³, angles degrees) */
  psets: PropertySets;
  /** the names of the groups and zones it is assigned to (an IfcZone of spaces, an IfcGroup or IfcSystem) */
  groups?: string[];
  /** the names of the materials it is made of (a layer set's layers, a constituent set's, a profile set's), without repeats */
  materials?: string[];
  /** the name of its material set (a layer set's LayerSetName, a constituent or profile set's name), when it has one */
  materialSet?: string;
  /** a layer set's layers in order, each with its material's name and its thickness in mm */
  layers?: { material: string; thickness: number }[];
  /** the classification codes it is given (IfcRelAssociatesClassification): the system (its classification's name) and the code */
  classifications?: { system: string; code: string; name?: string }[];
  /** the whole this part's element is aggregated under, when that whole has no body of its own (see IfcWhole) */
  whole?: IfcWhole;
}

/**
 * The whole a part's element is aggregated under (IfcRelAggregates) when that whole has no Representation of its own: an
 * IfcRoof of slab parts, an IfcStair of flights and landings, an IfcCurtainWall of members and plates. Its shape is its
 * parts', so the part keeps the whole's GlobalId, class, Name and identity attributes (identityOf) to write it back as
 * the whole. The nearest such whole is kept; a whole with a body of its own is drawn as before and gives its parts nothing.
 */
export type IfcWhole = Pick<
  IfcExtras,
  "type" | "globalId" | "name" | "predefinedType" | "objectType" | "description" | "tag" | "longName" | "interiorOrExteriorSpace" | "elevationWithFlooring" | "shapeType"
>;

/** Options for reading a file. `tagBy` is what a part's tag holds: its IFC class (the default), or its presentation layer when it has one. */
export interface IfcReadOptions {
  tagBy?: "class" | "layer";
  /**
   * the other files of the IFC's zip (its pictures), by lower-case path and by file name: an IfcImageTexture's picture
   * is looked up here by its URL. Left out, an image texture's picture is said to be not in the file.
   */
  files?: ReadonlyMap<string, Uint8Array>;
}

/**
 * Where the site is, from IfcSite (RefLatitude, RefLongitude, RefElevation) and IFC4's IfcMapConversion with its
 * IfcProjectedCRS: a plain object the importer can use later. Angles are decimal degrees (north and east positive),
 * lengths metres. Each part is present only when the file gives it.
 */
export interface IfcGeoreference {
  latitude?: number;
  longitude?: number;
  /** IfcSite's RefElevation, in metres */
  elevation?: number;
  /** the map conversion: the project's origin in the map's coordinates (metres), the direction of its x axis and its scale */
  mapConversion?: { eastings: number; northings: number; height: number; xAxis: [number, number]; scale: number };
  /** the target coordinate system (IfcProjectedCRS): its name (e.g. EPSG:3857), and its datums and projection when given */
  crs?: { name: string; geodeticDatum?: string; verticalDatum?: string; mapProjection?: string; mapZone?: string };
}

/** An IfcAlignment's profile and curves, as the file gives them (in millimetres, the alignment's own placement applied to its curves). */
export interface IfcAlignmentRead {
  /** the alignment's name */
  name: string;
  /** its vertical layout: each vertical segment's kind and its profile as [station, height] points, in mm, from its start */
  vertical: { kind: string; points: number[][] }[];
  /** its representation curves (a plan composite curve, a gradient curve's base): each as one polyline of [x, y, z], in mm */
  curves: { kind: string; points: number[][] }[];
}

/** What a file reads to: the mesh file, the georeference when the file has one, and its alignments when it has any. */
export type IfcMeshFile = MeshFile & { georeference?: IfcGeoreference; alignments?: IfcAlignmentRead[]; spaceBoundaries?: SpaceBoundaryRead[] };

let loading: Promise<IfcReader> | null = null;

/**
 * web-ifc, loaded and initialised once; a failed load is tried again next time. `locate` gives the URL of web-ifc.wasm
 * for a browser (the editor passes Vite's copy in node_modules); left out, web-ifc finds its WebAssembly beside its
 * Node build. Only the first call's `locate` is used, while the reader is held.
 */
export function ifcReader(locate?: () => string): Promise<IfcReader> {
  loading ??= (async () => {
    const lib = await import("web-ifc");
    const api = new lib.IfcAPI();
    // one thread: the page isn't cross-origin isolated, and a model is read once
    if (locate) await api.Init(() => locate(), true);
    else await api.Init();
    return { lib, api };
  })().catch((err: unknown) => {
    loading = null;
    throw err;
  });
  return loading;
}

/**
 * Lets go of web-ifc, so the browser frees its memory once the work holding it is done: it grows
 * to hold the model being read and is never given back while it lives. The next ifcReader() starts
 * a new one. Call it when a file has been read, in a `finally`.
 */
export function releaseIfc(): void {
  loading = null;
}

/** A STEP reference's line id, or null. */
function ref(v: unknown): number | null {
  return refId(v);
}

/** A list of references' line ids (the ones that are references). */
function refs(v: unknown): number[] {
  const out: number[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const id = refId(x);
    if (id !== null) out.push(id);
  }
  return out;
}

function text(v: unknown): string {
  const s = (v as { value?: unknown } | null)?.value;
  return typeof s === "string" ? s.trim() : "";
}

type Identity = Pick<
  IfcExtras,
  "predefinedType" | "objectType" | "description" | "tag" | "longName" | "interiorOrExteriorSpace" | "elevationWithFlooring" | "shapeType"
>;

/**
 * An element's own identity attributes besides its GlobalId and Name: its PredefinedType, ObjectType, Description and
 * Tag, a space's LongName, InteriorOrExteriorSpace (IFC2X3) and ElevationWithFlooring (in mm, from the file's length unit
 * `mmPerLength`), and an IFC2X3 roof's, stair's or ramp's ShapeType, each only where the element sets it. The IFC writer
 * gives them back in their own slots (write.ts).
 */
function identityOf(element: Line, mmPerLength: number): Identity {
  const out: Identity = {};
  const enumerated = (v: unknown): string => text(v).replace(/^\.|\.$/g, "").toUpperCase();
  const predefined = enumerated(element.PredefinedType);
  if (predefined) out.predefinedType = predefined;
  const objectType = text(element.ObjectType);
  if (objectType) out.objectType = objectType;
  const description = text(element.Description);
  if (description) out.description = description;
  const tag = text(element.Tag);
  if (tag) out.tag = tag;
  const longName = text(element.LongName);
  if (longName) out.longName = longName;
  const inOut = enumerated(element.InteriorOrExteriorSpace);
  if (inOut) out.interiorOrExteriorSpace = inOut;
  const elevation = numberOf(element.ElevationWithFlooring);
  if (elevation !== null) out.elevationWithFlooring = Math.round(elevation * mmPerLength * 1e6) / 1e6;
  const shape = enumerated(element.ShapeType);
  if (shape) out.shapeType = shape;
  return out;
}

/** True for a triangle without area (or with a corner that isn't a number), which a mesh can't hold. */
function flat(f: readonly number[]): boolean {
  if (!f.every(Number.isFinite)) return true;
  const u = [f[3] - f[0], f[4] - f[1], f[5] - f[2]];
  const v = [f[6] - f[0], f[7] - f[1], f[8] - f[2]];
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) === 0;
}

/** The factor of each SI prefix a unit may carry. */
const PREFIX: Record<string, number> = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };

/** The kinds of unit the reader reads: a length, an area, a volume, a plane angle and a mass. */
export type IfcUnitKind = "LENGTHUNIT" | "AREAUNIT" | "VOLUMEUNIT" | "PLANEANGLEUNIT" | "MASSUNIT";

/**
 * What a file's unit of one kind is, as its scale into Rodeo's units: millimetres for a length, mm² for an
 * area, mm³ for a volume, degrees for a plane angle, kilograms for a mass (`scale` multiplies a value in
 * that unit). `name` is the unit's name ("MILLI METRE", "inch", "DEGREE").
 */
export interface IfcUnit {
  scale: number;
  name: string;
}

/** A unit's factor to the SI base of its kind (metre, square metre, cubic metre, radian or kilogram), and its name. */
interface BaseUnit {
  factor: number;
  name: string;
}

/**
 * A unit line's factor to the SI base of a kind with `power` (the length exponent of the kind: 1 for a
 * length or an angle, 2 an area, 3 a volume). An SI unit is its prefix to that power (a gram is a
 * thousandth of the kilogram base); a conversion-based unit is its factor times its base unit's.
 */
function baseUnit(api: IfcAPI, model: number, id: number, power: number, depth: number): BaseUnit | null {
  if (depth > 4) return null;
  const type = api.GetNameFromTypeCode(api.GetLineType(model, id));
  const l = api.GetLine(model, id) as Line;
  if (/^IfcSIUnit$/i.test(type)) {
    const prefix = text(l.Prefix);
    const name = text(l.Name);
    const gram = power === 1 && name.toUpperCase() === "GRAM" ? 1e-3 : 1;
    return { factor: (PREFIX[prefix.toUpperCase()] ?? 1) ** power * gram, name: prefix ? `${prefix} ${name}` : name };
  }
  // WithOffset (IFC4) is the same scale plus an offset, which only temperatures use: a length's scale is the factor
  if (/^IfcConversionBasedUnit(WithOffset)?$/i.test(type)) {
    // the factor is a measure with its base unit: its value, in that unit, times the base unit's factor
    const measureId = ref(l.ConversionFactor);
    if (measureId === null) return null;
    const measure = api.GetLine(model, measureId) as Line;
    const base = ref(measure.UnitComponent);
    const value = numberOf(measure.ValueComponent);
    if (base === null || value === null) return null;
    const inner = baseUnit(api, model, base, power, depth + 1);
    return inner ? { factor: value * inner.factor, name: text(l.Name) } : null;
  }
  return null;
}

/**
 * The file's unit of one kind from its unit assignment, as its scale into Rodeo's units (see IfcUnit).
 * Null when the assignment has no unit of that kind.
 */
export function ifcUnit(reader: IfcReader, model: number, kind: IfcUnitKind, assignment?: number): IfcUnit | null {
  const { lib, api } = reader;
  // one unit assignment (a project's UnitsInContext), else every one in the file, in file order
  const assignments: number[] = [];
  if (assignment !== undefined) assignments.push(assignment);
  else {
    const all = api.GetLineIDsWithType(model, lib.IFCUNITASSIGNMENT);
    for (let i = 0; i < all.size(); i++) assignments.push(all.get(i));
  }
  const power = kind === "AREAUNIT" ? 2 : kind === "VOLUMEUNIT" ? 3 : 1;
  for (const a of assignments) {
    const units = ((api.GetLine(model, a) as Line).Units ?? []) as unknown[];
    for (const u of units) {
      const id = ref(u);
      if (id === null) continue;
      const l = api.GetLine(model, id) as Line;
      if (text(l.UnitType).toUpperCase() !== kind) continue;
      const base = baseUnit(api, model, id, power, 0);
      if (!base) continue;
      // a length's metre is 1000 mm; an area and a volume are powers of that; an angle's radian is 180/π degrees
      const scale =
        kind === "PLANEANGLEUNIT" ? base.factor * (180 / Math.PI) : kind === "MASSUNIT" ? base.factor : base.factor * 1000 ** power;
      return { scale, name: base.name };
    }
  }
  return null;
}

/** Each kind of measure's scale into Rodeo's property units (mm, mm², mm³, degrees, kg). */
interface Scales {
  length: number;
  area: number;
  volume: number;
  angle: number;
  mass: number;
}

/** A typed value's plain value: web-ifc gives a number as `_representationValue` (its `value` only for a string or a boolean). */
function plain(v: unknown): unknown {
  const t = v as { value?: unknown; _representationValue?: unknown } | null;
  if (!t || typeof t !== "object") return undefined;
  return t.value !== undefined ? t.value : t._representationValue;
}

/** An IFC typed value (a property's NominalValue, an enumeration item) as Rodeo's property value and kind, in the file's units converted to Rodeo's. */
function typedValue(v: unknown, scales: Scales): { kind: Property["kind"]; value: string | number | boolean } | null {
  const t = v as { name?: unknown; _internalValue?: unknown } | null;
  if (!t || typeof t !== "object") return null;
  const type = typeof t.name === "string" ? t.name.toUpperCase() : "";
  const raw = plain(v);
  if (type === "IFCTIMESTAMP" && typeof t._internalValue === "number") return { kind: "text", value: new Date(t._internalValue * 1000).toISOString() };
  if (typeof raw === "boolean") return { kind: "boolean", value: raw };
  if (typeof raw === "string") return raw.trim() ? { kind: "text", value: raw } : null;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (/LENGTHMEASURE$/.test(type)) return { kind: "length", value: raw * scales.length };
  if (/AREAMEASURE$/.test(type)) return { kind: "area", value: raw * scales.area };
  if (/VOLUMEMEASURE$/.test(type)) return { kind: "volume", value: raw * scales.volume };
  if (/PLANEANGLEMEASURE$/.test(type)) return { kind: "angle", value: raw * scales.angle };
  if (/MASSMEASURE$/.test(type)) return { kind: "number", value: raw * scales.mass };
  if (/^IFC(INTEGER|COUNTMEASURE)$/.test(type)) return { kind: "integer", value: Math.round(raw) };
  return { kind: "number", value: raw };
}

/** A quantity's value (QuantityLength's LengthValue and the like) as Rodeo's kind, from the file's units. */
function quantityValue(q: Line, scales: Scales): { kind: Property["kind"]; value: number } | null {
  const key = Object.keys(q).find((k) => /Value$/.test(k) && k !== "Name");
  const raw = key ? plain(q[key]) : undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (key === "LengthValue") return { kind: "length", value: raw * scales.length };
  if (key === "AreaValue") return { kind: "area", value: raw * scales.area };
  if (key === "VolumeValue") return { kind: "volume", value: raw * scales.volume };
  if (key === "WeightValue") return { kind: "number", value: raw * scales.mass };
  if (key === "CountValue") return { kind: "integer", value: Math.round(raw) };
  return { kind: "number", value: raw };
}

/** An IfcIndexedColourMap's colours (as 0..1 channels), its index for each face (1-based, into the colours) and its opacity. */
interface ColourMap {
  colours: number[][];
  index: number[];
  opacity: number | null;
}

/** The product classes that are not counted as having no body: spaces, openings and the spatial containers (counted or grouped
 * elsewhere), grids, annotations and alignments (drawn as 2D lines). */
const NOT_BODIES = /^Ifc(Space|OpeningElement|Site|Building|BuildingStorey|Facility|FacilityPart|SpatialZone|SpatialElement|SpatialStructureElement|Grid|Annotation|Alignment\w*)$/;

/** The curve items an IfcAnnotation's representation can hold as lines (the curves curveReader reads). */
const CURVE_ITEMS = new Set(["IFCPOLYLINE", "IFCINDEXEDPOLYCURVE", "IFCCOMPOSITECURVE", "IFCTRIMMEDCURVE", "IFCCIRCLE", "IFCELLIPSE", "IFCLINE", "IFCGEOMETRICCURVESET", "IFCGEOMETRICSET"]);
/** The representations whose items are axis curves (IFC2X3 and IFC4 Axis, the 2D and 3D curve identifiers). */
const AXIS_REPRESENTATIONS = new Set(["AXIS", "CURVE2D", "CURVE3D"]);

/** The 2D text items an IfcAnnotation can hold (IfcTextLiteral, and the form with an extent that gives its height). */
const TEXT_ITEMS = new Set(["IFCTEXTLITERAL", "IFCTEXTLITERALWITHEXTENT"]);

/** The colour map of each face set it maps, by the face set's id. */
function colourMapsOf(api: IfcAPI, lib: WebIfc, model: number): Map<number, ColourMap> {
  const maps = new Map<number, ColourMap>();
  const v = api.GetLineIDsWithType(model, lib.IFCINDEXEDCOLOURMAP);
  for (let i = 0; i < v.size(); i++) {
    const l = api.GetLine(model, v.get(i)) as Line;
    const mapped = ref(l.MappedTo);
    const cid = ref(l.Colours);
    if (mapped === null || cid === null) continue;
    const list = (api.GetLine(model, cid) as Line).ColourList;
    const colours: number[][] = [];
    for (const row of Array.isArray(list) ? list : []) {
      const c = (Array.isArray(row) ? row : []).map(numberOf);
      if (c.length >= 3 && c.slice(0, 3).every((n) => n !== null)) colours.push(c.slice(0, 3) as number[]);
    }
    const index = (Array.isArray(l.ColourIndex) ? l.ColourIndex : []).map(numberOf).map((n) => (n === null ? 0 : n));
    maps.set(mapped, { colours, index, opacity: numberOf(l.Opacity) });
  }
  return maps;
}

/**
 * The argument tokens of a STEP line, read from the file's text as written (top level only, quotes
 * respected): for a line web-ifc can't construct (an IfcSolidStratum in IFC4X3) it is the only way to
 * its attributes. Null when the file has no such line.
 */
function stepTokens(src: string, id: number): string[] | null {
  const m = new RegExp(`(?:^|\\n)#${id}\\s*=\\s*[A-Z0-9_]+\\(`).exec(src);
  if (!m) return null;
  const out: string[] = [];
  let cur = "";
  let depth = 0;
  let quoted = false;
  for (let i = m.index + m[0].length; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      cur += ch;
      if (ch === "'") quoted = false;
      continue;
    }
    if (ch === "'") quoted = true;
    if (ch === "(") depth++;
    if (ch === ")" && depth === 0) {
      out.push(cur.trim());
      return out;
    }
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    if (ch === ";") break;
    cur += ch;
  }
  return null;
}

/**
 * Whether a file's head (its first bytes as text) is IFC-JSON, whatever its name: a JSON object or list with an IFC
 * entity in its first 4 KB, its `"type"` an `Ifc…` name (buildingSMART's `ifcJSON` file has one in its data, IFC.JAVA's
 * root is one, GeometryGym's `DATA` holds them, and IFC2JSON_python's `data` array does too). Other JSON that
 * names its own kind is refused first: CityJSON, GeoJSON's FeatureCollection and Feature, a 3D Tiles tileset and a
 * glTF file (their `asset`, `root` or `version` keys carry no IFC entity). A `.json` name is no test of its own:
 * CityJSON and the others are `.json` too.
 */
export function isIfcJsonHead(head: string): boolean {
  const text = head.slice(0, 4096).replace(/^﻿/, "").trimStart();
  if (!text.startsWith("{") && !text.startsWith("[")) return false;
  if (/"type"\s*:\s*"(CityJSON|FeatureCollection|Feature)"/.test(text)) return false;
  if (/^\{\s*"CityObjects"\s*:/.test(text)) return false;
  return /"(type|Type|TYPE)"\s*:\s*"[Ii][Ff][Cc][A-Za-z]/.test(text);
}

/**
 * An IFC-XML or IFC-JSON file's bytes as the IFC-SPF text parseIfc reads, with what the turning left out (inverse
 * attributes, an assumed schema) as notes for the import's warnings; any other bytes as they are. The converter
 * (ifcText.ts and its schema table) is loaded only for such a file. A file whose text starts with "<" or "{" but is
 * not IFC is refused by the converter, with the reason.
 */
export async function asIfcSpf(bytes: Uint8Array): Promise<{ bytes: Uint8Array; notes: string[] }> {
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).replace(/^\uFEFF/, "").trimStart();
  const xml = /^<(\?xml|ifcXML)/i.test(head);
  if (!xml && !head.startsWith("{") && !head.startsWith("[")) return { bytes, notes: [] };
  const text = new TextDecoder().decode(bytes);
  const { ifcJsonToSpfWithNotes, ifcXmlToSpfWithNotes } = await import("./ifcText.ts");
  const out = xml ? ifcXmlToSpfWithNotes(text) : ifcJsonToSpfWithNotes(text);
  return { bytes: new TextEncoder().encode(out.spf), notes: [`read from IFC-${xml ? "XML" : "JSON"} through IFC-SPF`, ...out.notes] };
}

/** parseIfc for any of IFC's encodings: an IFC-XML or IFC-JSON file is turned into IFC-SPF first (asIfcSpf), its notes added to the warnings. */
export async function parseAnyIfc(bytes: Uint8Array, reader: IfcReader, options: IfcReadOptions = {}): Promise<IfcMeshFile> {
  const spf = await asIfcSpf(bytes);
  const file = parseIfc(spf.bytes, reader, options);
  return spf.notes.length ? { ...file, warnings: [...(file.warnings ?? []), ...spf.notes] } : file;
}

/** The representation identifiers that carry a product's shape: Body, and Facetation, IFC2X3's name for the same thing. */
const BODY_IDENTIFIERS = new Set(["Body", "Facetation"]);
/** How many references below an item its geometry can lie (a shell-based model's shells are one below it). */
const GEOMETRY_DEPTH = 2;
/** A cap on the lines one item's walk reads, so a huge face set costs a bounded walk (a cut-short walk leaves ids out, which are kept). */
const GEOMETRY_LINES = 20000;

/**
 * The geometry each product's representations are built from, by product line id, for the products that have a Body
 * with items. web-ifc streams every representation of a product whatever its identifier (a window's Clearance and Box,
 * a structural member's Reference), and names the geometry it gives by the line it was made from: the representation
 * item, or a line within a couple of references of it (a shell-based model's shell, a face set). So an item is walked
 * for the lines it is built from: a mapped item's copy in its mapped representation, a boolean result's operands, and
 * the lines within GEOMETRY_DEPTH references. Only a product with a Body (with items) and another representation is
 * listed: its `other` holds the lines of the rest, and `body()` the lines of its Body representations, walked the first
 * time a streamed piece is among `other` (most products' pieces never are, so their bodies, faceted breps of thousands
 * of faces, are not walked). An item several products share is walked once.
 */
function bodyGeometry(line: (id: number) => Line, productIds: number[]): Map<number, { other: Set<number>; body: () => Set<number> }> {
  const built = new Map<number, number[]>();
  const madeOf = (item: number): number[] => {
    const known = built.get(item);
    if (known) return known;
    const out = new Set<number>();
    const walk = (id: number, depth: number): void => {
      if (out.has(id) || out.size >= GEOMETRY_LINES) return;
      out.add(id);
      const l = line(id);
      const mapped = ref(l.MappingSource);
      if (mapped !== null) {
        const rep = ref(line(mapped).MappedRepresentation);
        if (rep !== null) for (const x of refs(line(rep).Items)) walk(x, depth);
      }
      for (const k of ["FirstOperand", "SecondOperand", "TreeRootExpression"]) {
        const o = ref(l[k]);
        if (o !== null) walk(o, depth);
      }
      if (depth >= GEOMETRY_DEPTH) return;
      for (const [k, v] of Object.entries(l)) {
        if (k === "MappingSource" || k === "FirstOperand" || k === "SecondOperand" || k === "TreeRootExpression") continue;
        for (const x of Array.isArray(v) ? v : [v]) {
          const r = refId(x);
          if (r !== null) walk(r, depth + 1);
        }
      }
    };
    walk(item, 0);
    const list = [...out];
    built.set(item, list);
    return list;
  };
  const bodies = new Map<number, { other: Set<number>; body: () => Set<number> }>();
  for (const product of productIds) {
    const pds = ref(line(product).Representation);
    if (pds === null) continue;
    const reps = refs(line(pds).Representations).map((rep) => {
      const r = line(rep);
      return { body: BODY_IDENTIFIERS.has(text(r.RepresentationIdentifier)), items: refs(r.Items) };
    });
    if (!reps.some((r) => r.body && r.items.length) || reps.every((r) => r.body)) continue;
    const other = new Set<number>();
    for (const r of reps) if (!r.body) for (const item of r.items) for (const g of madeOf(item)) other.add(g);
    let body: Set<number> | undefined;
    bodies.set(product, { other, body: () => (body ??= new Set(reps.flatMap((r) => (r.body ? r.items.flatMap(madeOf) : [])))) });
  }
  return bodies;
}

/**
 * The IFC file's elements as parts, in metres and y up as web-ifc places them (the file's length
 * unit already applied, so `frame` is 1000 mm to the unit).
 */
export function parseIfc(bytes: Uint8Array, reader: IfcReader, options: IfcReadOptions = {}): IfcMeshFile {
  const { lib, api } = reader;
  // an IFC-ZIP holds one .ifc (STEP) file: unzip it and read that
  if (/^PK/.test(String.fromCharCode(...bytes.subarray(0, 2)))) {
    const zip = unzip(bytes);
    const members = [...zip.keys()].filter((name) => /\.ifc$/i.test(name));
    if (members.length !== 1) throw new Error("the zip holds no single .ifc file");
    // the zip's other files are its pictures: an image texture finds its file by the URL the IFC gives
    const files = new Map<string, Uint8Array>();
    for (const [name, get] of zip) {
      if (/\.ifc$/i.test(name)) continue;
      const bytes = get();
      files.set(name.toLowerCase(), bytes);
      files.set(name.slice(name.lastIndexOf("/") + 1).toLowerCase(), bytes);
    }
    return parseIfc(zip.get(members[0])!(), reader, { ...options, files });
  }
  // IFC-XML (.ifcxml) is the same schema in XML; web-ifc doesn't read it, so it is turned into IFC-SPF before this
  // (parseAnyIfc). Given here as it is, it is refused
  if (/^(﻿)?\s*(<\?xml|<ifcXML)/i.test(new TextDecoder().decode(bytes.subarray(0, 256)))) {
    throw new Error("it is IFC-XML (.ifcxml), which this reader takes only through parseAnyIfc");
  }
  // a STEP file, as IFC is, opens with its standard's number (after a byte order mark, maybe)
  if (!/^(﻿)?\s*ISO-10303-21;/.test(new TextDecoder().decode(bytes.subarray(0, 64)))) {
    throw new Error("it isn't an IFC file");
  }
  // the schema the header names: web-ifc has no IFC 2x2 schema, and opens such a file with none, so it is named here
  const head = new TextDecoder().decode(bytes.subarray(0, 65536));
  const schemaAt = /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(head);
  const declared = schemaAt?.[1] ?? "";
  // a draft of IFC4 (IFC4RC1 to IFC4RC4, written by tools of 2012 and 2013) is a schema web-ifc doesn't know; its
  // entities are IFC4's, so the header's name is changed to IFC4 for web-ifc and the file is read as IFC4
  const draft = /^IFC4RC\d+$/i.test(declared) && schemaAt ? declared : null;
  // an IFC 2x2 file is read through IFC 2x3, the nearest schema web-ifc has (ifc2x2.ts says which entities differ)
  const old2x2 = declared.toUpperCase() === IFC2X2_SCHEMA && schemaAt ? declared : null;
  const readAs = draft ? "IFC4" : old2x2 ? IFC2X2_READ_AS : null;
  if (readAs && schemaAt) {
    // the header is ASCII, so its text offsets are byte offsets
    const at = schemaAt.index + schemaAt[0].length - 1 - declared.length;
    bytes = concat([bytes.subarray(0, at), new TextEncoder().encode(readAs), bytes.subarray(at + declared.length)]);
  }
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  // the file's text, for the lines web-ifc can't construct (see stepTokens): decoded only when a terrain needs it,
  // since a big model's text would double what the reader holds
  let sourceText: string | undefined;
  const source = (): string => (sourceText ??= new TextDecoder().decode(bytes));
  try {
    if (!/^IFC/i.test(api.GetModelSchema(model) ?? "") && /^IFC/i.test(declared)) {
      throw new Error(`it is ${declared}, a schema web-ifc doesn't read, so Rodeo can't read it`);
    }
    if (!/^IFC/i.test(api.GetModelSchema(model) ?? "")) throw new Error("it isn't an IFC file");
    // an IFC file with no project (a test fragment: a type library, a classification list) holds no model to place
    if (api.GetLineIDsWithType(model, lib.IFCPROJECT).size() === 0) throw new Error("it has no IfcProject, so it holds no model to read");
    // a line web-ifc has no constructor for (IFC4X2's IfcSlabStandardCase, in slab-openings.ifc) makes web-ifc
    // throw on GetLine; its attributes are read as none (its class still comes from its type), and it is counted
    const unreadLines = new Set<number>();
    // each line is read once: web-ifc builds a JavaScript object for every GetLine, and the passes over a file read the same
    // lines again (Clinic_A: 155,666 calls for 118,622 lines, about half of parseIfc's time). Nothing writes to a line's
    // attributes, so the one object is given to each reader.
    const lineCache = new Map<number, Line>();
    const line = (id: number): Line => {
      const known = lineCache.get(id);
      if (known) return known;
      let out: Line;
      try {
        out = api.GetLine(model, id) as Line;
      } catch {
        unreadLines.add(id);
        out = {};
      }
      lineCache.set(id, out);
      return out;
    };
    // the property lines ifc.wasm reads exactly, in one pass over the bytes (ifcProperties.ts): web-ifc reads the others, and
    // all of them in a file with few, where the pass over its geometry would take longer than they do
    if (worthPass(api.GetLineIDsWithType(model, lib.IFCPROPERTYSINGLEVALUE, false).size(), bytes.length)) {
      for (const [id, obj] of propertyLines(bytes) ?? []) lineCache.set(id, obj as Line);
    }
    const ids = (type: number, inherited = false): number[] => {
      const v = api.GetLineIDsWithType(model, type, inherited);
      const out: number[] = [];
      for (let i = 0; i < v.size(); i++) out.push(v.get(i));
      return out;
    };
    // what each kind of measure is in: the file's unit of it, else SI (metres, square and cubic metres, radians, kilograms)
    const units = {
      length: ifcUnit(reader, model, "LENGTHUNIT") ?? { scale: 1000, name: "METRE" },
      area: ifcUnit(reader, model, "AREAUNIT") ?? { scale: 1e6, name: "SQUARE_METRE" },
      volume: ifcUnit(reader, model, "VOLUMEUNIT") ?? { scale: 1e9, name: "CUBIC_METRE" },
      angle: ifcUnit(reader, model, "PLANEANGLEUNIT") ?? { scale: 180 / Math.PI, name: "RADIAN" },
      mass: ifcUnit(reader, model, "MASSUNIT") ?? { scale: 1, name: "KILOGRAM" },
    };
    const scales: Scales = {
      length: units.length.scale,
      area: units.area.scale,
      volume: units.volume.scale,
      angle: units.angle.scale,
      mass: units.mass.scale,
    };
    // each IfcIndexedPolyCurve's Segments text, by its id: found in one pass over the file's text, the first time a curve
    // with segments is drawn (the text is decoded only then)
    let segmentTexts: Map<number, string> | undefined;
    const segmentsOf = (id: number): IndexedSegment[] | null => {
      if (!segmentTexts) {
        segmentTexts = new Map();
        const src = source();
        const re = /(?:^|\n)#(\d+)\s*=\s*IFCINDEXEDPOLYCURVE\s*\(/gi;
        for (let m = re.exec(src); m; m = re.exec(src)) {
          const tokens = stepTokens(src.slice(m.index, src.indexOf(";", m.index + m[0].length) + 1), Number(m[1]));
          if (tokens && tokens[1]) segmentTexts.set(Number(m[1]), tokens[1]);
        }
      }
      const text = segmentTexts.get(id);
      return text ? parseIndexedSegments(text) : null;
    };
    const curves: CurveReader = curveReader(api, model, {
      mmPerLength: scales.length,
      radPerAngle: (scales.angle * Math.PI) / 180,
      segmentsOf,
      line,
    });
    // the file's circles, ellipses, trimmed curves, indexed poly curves and composite curves read ahead, so their points are computed
    // in one call per flush (not one per curve); anything not read ahead is read as the walk meets it, as before
    curves.gather([
      ...ids(lib.IFCCIRCLE),
      ...ids(lib.IFCELLIPSE),
      ...ids(lib.IFCTRIMMEDCURVE),
      ...ids(lib.IFCINDEXEDPOLYCURVE),
      ...ids(lib.IFCCOMPOSITECURVE),
      ...ids(lib.IFC2DCOMPOSITECURVE),
    ]);

    // what holds what: an element's spatial container, and a part's whole
    const container = new Map<number, number>();
    for (const id of ids(lib.IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
      const rel = line(id);
      const at = ref(rel.RelatingStructure);
      if (at === null) continue;
      for (const k of refs(rel.RelatedElements)) container.set(k, at);
    }
    const whole = new Map<number, number>();
    for (const id of ids(lib.IFCRELAGGREGATES)) {
      const rel = line(id);
      const at = ref(rel.RelatingObject);
      if (at === null) continue;
      for (const k of refs(rel.RelatedObjects)) whole.set(k, at);
    }
    /** the products that have parts (a roof's slabs, a stair's flights) */
    const wholes = new Set(whole.values());
    // the spatial elements (a project's site, building, storeys and spaces) hold their parts as a group, not as a whole
    const spatialIds = new Set<number>([...ids(lib.IFCSPATIALELEMENT, true), ...ids(lib.IFCSPATIALSTRUCTUREELEMENT, true)]);
    /**
     * The whole a part is aggregated under, as a part's `whole`: the nearest whole that is a building element (not a
     * spatial element) and has no Representation of its own, with a GlobalId. Null for a part with no such whole.
     */
    const wholeOf = (id: number): IfcWhole | undefined => {
      const at = whole.get(id);
      if (at === undefined || spatialIds.has(at)) return undefined;
      const element = line(at);
      if (unreadLines.has(at) || ref(element.Representation) !== null) return undefined;
      const globalId = text(element.GlobalId);
      if (!globalId) return undefined;
      return { type: api.GetNameFromTypeCode(api.GetLineType(model, at)), globalId, name: text(element.Name), ...identityOf(element, scales.length) };
    };
    /** a part's `whole` field, when it has one */
    const wholeField = (id: number): Partial<IfcExtras> => {
      const w = wholeOf(id);
      return w ? { whole: w } : {};
    };
    // a surface feature (a road's line marking) adheres to the element it is painted on, and takes its group from it
    const adheres = new Map<number, number>();
    for (const id of ids(lib.IFCRELADHERESTOELEMENT)) {
      const rel = line(id);
      const at = ref(rel.RelatingElement);
      if (at === null) continue;
      for (const k of refs(rel.RelatedSurfaceFeatures)) adheres.set(k, at);
    }
    const storeys = new Map<number, string>();
    for (const id of ids(lib.IFCBUILDINGSTOREY)) storeys.set(id, text(line(id).Name) || `Storey ${storeys.size + 1}`);
    // the site and the building an element can be held by with no storey, under their own names
    const spatial = new Map<number, string>();
    for (const id of ids(lib.IFCSITE)) spatial.set(id, text(line(id).Name) || "Site");
    for (const id of ids(lib.IFCBUILDING)) spatial.set(id, text(line(id).Name) || "Building");
    // an element's group: its storey, or else the nearest site or building that holds it
    const groupOf = (id: number): string | undefined => {
      const seen = new Set<number>();
      let held: string | undefined;
      for (let at: number | undefined = id; at !== undefined && !seen.has(at); at = container.get(at) ?? whole.get(at) ?? adheres.get(at)) {
        seen.add(at);
        const name = storeys.get(at);
        if (name !== undefined) return name;
        held ??= spatial.get(at);
      }
      return held;
    };

    // each element's property sets, read once: a definition (IfcPropertySet, IfcElementQuantity) relates to
    // the elements it is defined for, by IfcRelDefinesByProperties
    const sets = new Map<number, { name: string; props: Record<string, Property> }>();
    // a property definition as Rodeo's properties: a single value as it is, the chosen items of an enumeration and the
    // items of a list joined, a bounded value as "lower to upper unit", a table's rows as "defining = defined" joined,
    // and each member of a complex property under the complex property's name ("Name.Member")
    const propertiesOf = (pid: number, depth: number): Property[] => {
      const single = line(pid);
      const pname = text(single.Name);
      if (!pname || depth > 2) return [];
      const kind = api.GetNameFromTypeCode(api.GetLineType(model, pid)).toUpperCase();
      if (kind === "IFCCOMPLEXPROPERTY") {
        const out: Property[] = [];
        for (const mid of refs(single.HasProperties)) {
          for (const m of propertiesOf(mid, depth + 1)) out.push({ ...m, name: `${pname}.${m.name}` });
        }
        return out;
      }
      const v = propertyValue(kind, single);
      return v ? [{ name: pname, ...v }] : [];
    };
    const propertyValue = (kind: string, single: Line): { kind: Property["kind"]; value: string | number | boolean } | null => {
      const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
      const shown = (v: { value: string | number | boolean } | null): string | null => {
        if (!v) return null;
        if (typeof v.value === "number") return String(Math.round(v.value * 1e6) / 1e6);
        return String(v.value);
      };
      if (kind === "IFCPROPERTYSINGLEVALUE") return typedValue(single.NominalValue, scales);
      if (kind === "IFCPROPERTYENUMERATEDVALUE" || kind === "IFCPROPERTYLISTVALUE") {
        const items = list(kind === "IFCPROPERTYLISTVALUE" ? single.ListValues : single.EnumerationValues);
        const chosen = items.map((x) => shown(typedValue(x, scales))).filter((x): x is string => x !== null && x !== "");
        return chosen.length ? { kind: "text", value: chosen.join(", ") } : null;
      }
      if (kind === "IFCPROPERTYBOUNDEDVALUE") {
        const lo = typedValue(single.LowerBoundValue, scales);
        const hi = typedValue(single.UpperBoundValue, scales);
        const unit = ref(single.Unit);
        const number = (lo ?? hi)?.kind === "number" && unit !== null ? baseUnit(api, model, unit, 1, 0)?.name : undefined;
        const suffix = (k: Property["kind"] | undefined): string =>
          k === "length" ? " mm" : k === "area" ? " mm²" : k === "volume" ? " mm³" : k === "angle" ? "°" : number ? ` ${number}` : "";
        const top = hi ?? lo;
        const sfx = suffix(top?.kind);
        const l = shown(lo);
        const h = shown(hi);
        if (l !== null && h !== null) return { kind: "text", value: `${l} to ${h}${sfx}` };
        const one = l ?? h;
        return one !== null ? { kind: "text", value: `${one}${sfx}` } : null;
      }
      if (kind === "IFCPROPERTYTABLEVALUE") {
        const defining = list(single.DefiningValues);
        const defined = list(single.DefinedValues);
        const rows: string[] = [];
        defining.forEach((d, i) => {
          const a = shown(typedValue(d, scales));
          const b = i < defined.length ? shown(typedValue(defined[i], scales)) : null;
          if (a !== null && b !== null) rows.push(`${a} = ${b}`);
        });
        return rows.length ? { kind: "text", value: rows.join("; ") } : null;
      }
      return null;
    };
    const setOf = (defId: number): { name: string; props: Record<string, Property> } | null => {
      const cached = sets.get(defId);
      if (cached) return cached;
      const type = api.GetNameFromTypeCode(api.GetLineType(model, defId)).toLowerCase();
      const d = line(defId);
      const name = text(d.Name);
      const props: Record<string, Property> = {};
      if (type === "ifcpropertyset") {
        for (const pid of refs(d.HasProperties)) for (const p of propertiesOf(pid, 0)) props[p.name] = p;
      } else if (type === "ifcelementquantity") {
        for (const qid of refs(d.Quantities)) {
          const quantity = line(qid);
          const qname = text(quantity.Name);
          const v = quantityValue(quantity, scales);
          if (qname && v) props[qname] = { name: qname, ...v };
        }
      } else return null;
      const out = { name: name || type, props };
      sets.set(defId, out);
      return out;
    };
    const setsOf = new Map<number, PropertySets>();
    const addSet = (k: number, key: string, props: Property[]): void => {
      const cur = setsOf.get(k) ?? {};
      cur[key] = [...(cur[key] ?? []), ...props];
      setsOf.set(k, cur);
    };
    for (const id of ids(lib.IFCRELDEFINESBYPROPERTIES)) {
      const rel = line(id);
      const def = ref(rel.RelatingPropertyDefinition);
      if (def === null) continue;
      const set = setOf(def);
      if (!set || !Object.keys(set.props).length) continue;
      for (const k of refs(rel.RelatedObjects)) addSet(k, set.name, Object.values(set.props));
    }
    // the space boundaries and the path connections are data on the spaces and the elements they join, shown in Object
    // Info (as the sets "Space boundaries" and "Path connections"), not drawn. A space lists its boundaries by the element
    // each bounds (its name, else its class; "no element" when none is given), physical or virtual and internal or
    // external, with how many of each and the area of those whose surface is read (ConnectionGeometry, see
    // ifcBoundaries.ts). An element lists the spaces its boundaries bound, and a path connection names the element on the
    // other end.
    const kindOf = (v: unknown): string => text(v).replace(/\./g, "").toLowerCase() || "unstated";
    const className = (id: number): string => api.GetNameFromTypeCode(api.GetLineType(model, id)).toUpperCase();
    const nameOfLine = (id: number): string => `${text(line(id).Name) || api.GetNameFromTypeCode(api.GetLineType(model, id))}`;
    const counts = new Map<string, number>();
    const numbered = (k: number, set: string, label: string, value: string): void => {
      const key = `${k}|${set}`;
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      addSet(k, set, [{ name: `${label} ${n}`, kind: "text", value }]);
    };
    // per space: each element label and kind with its count, and each physical/internal kind's measured area
    // the first-level boundaries (IfcRelSpaceBoundary, and IFC4's 1stLevel subtype) and the second-level ones (IFC4's
    // IfcRelSpaceBoundary2ndLevel, which bound a first-level boundary's surface again): both are listed, the second level
    // by its own ", second level" kind so its counts and areas never mix with the first level's
    const boundariesOf = new Map<number, Map<string, { label: string; kind: string; count: number }>>();
    const areasOf = new Map<number, Map<string, { mm2: number; measured: number; unmeasured: number }>>();
    const boundarySkips = new Map<string, number>();
    const boundariesRead: SpaceBoundaryRead[] = [];
    // the loops of every boundary's surface are measured in two batches (ifcBoundaries.ts LoopAreas): a first pass
    // records them, then the reading pass below takes their areas in the order they were recorded
    const loopAreas = new LoopAreas();
    for (const id of ids(lib.IFCRELSPACEBOUNDARY, true)) {
      const cg = ref(line(id).ConnectionGeometry);
      const collected = cg === null ? null : ref(line(cg).SurfaceOnRelatingElement);
      if (collected !== null) surfaceArea(collected, line, className, curves, scales.length, loopAreas);
    }
    loopAreas.measure(curves);
    for (const id of ids(lib.IFCRELSPACEBOUNDARY, true)) {
      const rel = line(id);
      const space = ref(rel.RelatingSpace);
      const el = ref(rel.RelatedBuildingElement);
      const phys = kindOf(rel.PhysicalOrVirtualBoundary);
      const inner = kindOf(rel.InternalOrExternalBoundary);
      if (space === null) continue;
      const cls = className(id);
      const level: 0 | 1 | 2 = cls === "IFCRELSPACEBOUNDARY2NDLEVEL" ? 2 : cls === "IFCRELSPACEBOUNDARY1STLEVEL" ? 1 : 0;
      const kind = `${phys}, ${inner}${level === 2 ? ", second level" : ""}`;
      const label = el === null ? "no element" : nameOfLine(el);
      const bkey = `${label}|${kind}`;
      const bs = boundariesOf.get(space) ?? new Map();
      const b = bs.get(bkey) ?? { label, kind, count: 0 };
      b.count++;
      bs.set(bkey, b);
      boundariesOf.set(space, bs);
      const cg = ref(rel.ConnectionGeometry);
      const surface = cg === null ? null : ref(line(cg).SurfaceOnRelatingElement);
      const area = surface === null ? { unmeasured: "no surface" } : surfaceArea(surface, line, className, curves, scales.length, loopAreas);
      boundariesRead.push({
        rel: id,
        space,
        element: el,
        level,
        physical: phys,
        internal: inner,
        parent: ref(rel.ParentBoundary),
        corresponding: ref(rel.CorrespondingBoundary),
        mm2: "mm2" in area ? area.mm2 : null,
        ...("unmeasured" in area ? { unmeasured: area.unmeasured } : {}),
      });
      const as = areasOf.get(space) ?? new Map();
      const a = as.get(kind) ?? { mm2: 0, measured: 0, unmeasured: 0 };
      if ("mm2" in area) {
        a.mm2 += area.mm2;
        a.measured++;
      } else {
        a.unmeasured++;
        const why = `surface of a space boundary not measured (${area.unmeasured})`;
        boundarySkips.set(why, (boundarySkips.get(why) ?? 0) + 1);
      }
      as.set(kind, a);
      areasOf.set(space, as);
      if (el !== null) numbered(el, "Space boundaries", "Space", `${nameOfLine(space)} (${phys}${level === 2 ? ", second level" : ""})`);
    }
    for (const [space, bs] of boundariesOf) {
      const props: Property[] = [...bs.values()].map((b) => ({ name: `${b.label} (${b.kind})`, kind: "integer" as const, value: b.count }));
      for (const [akey, a] of areasOf.get(space) ?? []) {
        if (a.measured) props.push({ name: `Area (${akey})`, kind: "area", value: a.mm2 });
        if (a.unmeasured) props.push({ name: `Boundaries with no area read (${akey})`, kind: "integer", value: a.unmeasured });
      }
      addSet(space, "Space boundaries", props);
    }
    for (const id of ids(lib.IFCRELCONNECTSPATHELEMENTS)) {
      const rel = line(id);
      const a = ref(rel.RelatingElement);
      const b = ref(rel.RelatedElement);
      if (a === null || b === null) continue;
      numbered(a, "Path connections", "Connection", nameOfLine(b));
      numbered(b, "Path connections", "Connection", nameOfLine(a));
    }
    // a type's property sets come with each element of that type, into the set of the same name: a property the element
    // has of its own in that set keeps its own value, the type's are added beside it
    const typeOf = new Map<number, number>();
    for (const id of ids(lib.IFCRELDEFINESBYTYPE)) {
      const rel = line(id);
      const tid = ref(rel.RelatingType);
      if (tid === null) continue;
      for (const k of refs(rel.RelatedObjects)) typeOf.set(k, tid);
      const tl = line(tid);
      for (const def of refs(tl.HasPropertySets)) {
        const set = setOf(def);
        if (!set || !Object.keys(set.props).length) continue;
        for (const k of refs(rel.RelatedObjects)) {
          const own = new Set((setsOf.get(k)?.[set.name] ?? []).map((p) => p.name));
          const missing = Object.values(set.props).filter((p) => !own.has(p.name));
          if (missing.length) addSet(k, set.name, missing);
        }
      }
    }
    // the groups and zones an element is assigned to, by name
    const groupsOf = new Map<number, string[]>();
    for (const id of ids(lib.IFCRELASSIGNSTOGROUP)) {
      const rel = line(id);
      const gid = ref(rel.RelatingGroup);
      if (gid === null) continue;
      const gname = text(line(gid).Name) || api.GetNameFromTypeCode(api.GetLineType(model, gid)).replace(/^Ifc/, "");
      for (const k of refs(rel.RelatedObjects)) groupsOf.set(k, [...(groupsOf.get(k) ?? []), gname]);
    }
    const colourMaps = colourMapsOf(api, lib, model);

    // the textures a face set shows (ifcTextures.ts): an IfcIndexedTriangleTextureMap's (u, v) for each triangle, and the
    // picture its face set's surface style with textures gives (or its own Maps). A picture is made the first time a part
    // shows it, as a texture of the file; what can't be read is left out and counted.
    const styledOf = new Map<number, number[]>();
    for (const id of ids(lib.IFCSTYLEDITEM)) {
      const si = line(id);
      const item = ref(si.Item);
      if (item !== null) styledOf.set(item, [...(styledOf.get(item) ?? []), ...refs(si.Styles)]);
    }
    /** the surface textures (IfcSurfaceStyleWithTextures' Textures) a face set's styles hold, through the style assignments */
    const surfaceTexturesOf = (faceSet: number): number[] => {
      const out: number[] = [];
      const visit = (x: number, depth: number): void => {
        if (depth > 3) return;
        const cls = className(x);
        if (cls === "IFCSURFACESTYLEWITHTEXTURES") out.push(...refs(line(x).Textures));
        else if (cls === "IFCSURFACESTYLE" || cls === "IFCPRESENTATIONSTYLEASSIGNMENT") for (const s of refs(line(x).Styles)) visit(s, depth + 1);
      };
      for (const s of styledOf.get(faceSet) ?? []) visit(s, 0);
      return out;
    };
    const textureMaps = new Map<number, { picture: number; uvs: (number[] | null)[] }>();
    const textureSkips = new Map<string, number>();
    const skipTexture = (why: string): void => {
      textureSkips.set(why, (textureSkips.get(why) ?? 0) + 1);
    };
    for (const mid of ids(lib.IFCINDEXEDTRIANGLETEXTUREMAP)) {
      const m = line(mid);
      const faceSet = ref(m.MappedTo);
      if (faceSet === null) continue;
      const coords = ref(m.TexCoords);
      const pairs: number[][] = (Array.isArray(coords === null ? null : line(coords).TexCoordsList) ? (line(coords as number).TexCoordsList as unknown[]) : []).map((row) =>
        (Array.isArray(row) ? row : []).map(numberOf).filter((n): n is number => n !== null),
      );
      const rows: number[][] = (Array.isArray(m.TexCoordIndex) ? (m.TexCoordIndex as unknown[]) : []).map((row) =>
        (Array.isArray(row) ? row : []).map((k) => numberOf(k) ?? NaN),
      );
      const own = refs(m.Maps);
      const candidates = own.length ? own : surfaceTexturesOf(faceSet);
      const picture = candidates.find((t) => /^(DIFFUSE|TEXTURE)$/i.test(text(line(t).Mode)));
      if (picture === undefined) {
        skipTexture(candidates.length ? "texture that isn't a diffuse picture" : "texture with no picture");
        continue;
      }
      const uvs = triangleUvs(pairs, rows);
      if (uvs.every((u) => u === null)) skipTexture("texture with no UV map");
      textureMaps.set(faceSet, { picture, uvs });
    }
    // a picture's file, read once: an IfcImageTexture's file beside the IFC, an IfcBlobTexture's bytes, an IfcPixelTexture's pixels as PNG
    const pictureRead = (tid: number): PictureRead => {
      const t = line(tid);
      const cls = className(tid);
      if (cls === "IFCIMAGETEXTURE") {
        const url = text(t.URLReference);
        const hit = urlNames(url)
          .map((n) => options.files?.get(n))
          .find((b) => b !== undefined);
        return hit === undefined ? { skip: "texture image not in the file" } : pictureOf(hit);
      }
      if (cls === "IFCBLOBTEXTURE") {
        const code = text(t.RasterCode);
        return pictureOf(code ? binaryBytes(code) : null);
      }
      if (cls === "IFCPIXELTEXTURE") {
        const w = numberOf(t.Width);
        const h = numberOf(t.Height);
        const c = numberOf(t.ColourComponents);
        const pixels = (Array.isArray(t.Pixel) ? t.Pixel : []).map((p) => (p && typeof p === "object" ? (p as { value?: unknown }).value : p));
        const png = w !== null && h !== null && c !== null ? pixelTexturePng(w, h, c, pixels) : null;
        return png ? { image: png, mime: "image/png" } : { skip: "pixel texture with no readable pixels" };
      }
      return { skip: "texture of a kind Rodeo doesn't read" };
    };
    const textures: MeshTexture[] = [];
    const pictureMade = new Map<number, number | null>();
    // a picture's TextureTransform is read (ifcTextures.ts) and said in the warnings, not applied to its (u, v): the
    // public samples' scale 48 would tile their picture 48 times over a disc that their own figure shows once
    const transformNotes = new Set<string>();
    const noteTransform = (tid: number): void => {
      const opId = ref(line(tid).TextureTransform);
      if (opId === null) return;
      const op = line(opId);
      const point = ref(op.LocalOrigin);
      const dir = ref(op.Axis1);
      const origin = point === null ? [] : ((line(point).Coordinates as unknown[]) ?? []).map(numberOf).filter((n): n is number => n !== null);
      const axis1 = dir === null ? null : ((line(dir).DirectionRatios as unknown[]) ?? []).map(numberOf).filter((n): n is number => n !== null);
      const uniform = className(opId) !== "IFCCARTESIANTRANSFORMATIONOPERATOR2DNONUNIFORM";
      const t = textureTransformOf({ origin, axis1, scale: numberOf(op.Scale), scale2: uniform ? null : numberOf(op.Scale2) });
      if (t === null) transformNotes.add("texture transform this reader can't read");
      else if (!isUnitTransform(t)) transformNotes.add(describeTransform(t));
    };
    const textureOf = (tid: number): number | null => {
      if (pictureMade.has(tid)) return pictureMade.get(tid) ?? null;
      const r = pictureRead(tid);
      let index: number | null = null;
      if ("skip" in r) skipTexture(r.skip);
      else {
        const name = text(line(tid).URLReference) || `Texture ${textures.length + 1}`;
        textures.push({ name, image: r.image, mime: r.mime, size: 1 });
        index = textures.length - 1;
        noteTransform(tid);
      }
      pictureMade.set(tid, index);
      return index;
    };

    // what each element is made of (IfcRelAssociatesMaterial), read once per material definition: a material, a
    // layer set (through its usage), a constituent or profile set, or an IFC2X3 material list. A layer set keeps its
    // layers in order, each with its material's name and its thickness in mm.
    interface MaterialUse {
      set?: string;
      names: string[];
      layers?: { material: string; thickness: number }[];
    }
    const materialDefs = new Map<number, MaterialUse | null>();
    const materialOf = (defId: number, depth = 0): MaterialUse | null => {
      const known = materialDefs.get(defId);
      if (known !== undefined) return known;
      const type = api.GetNameFromTypeCode(api.GetLineType(model, defId)).toUpperCase();
      const l = line(defId);
      const named = (id: number | null): string => (id === null ? "" : text(line(id).Name));
      const unique = (names: string[]): string[] => [...new Set(names.filter((n) => n !== ""))];
      let out: MaterialUse | null = null;
      if (depth < 4) {
        if (type === "IFCMATERIAL") out = { names: unique([text(l.Name)]) };
        else if (type === "IFCMATERIALLAYERSETUSAGE" || type === "IFCMATERIALPROFILESETUSAGE") {
          const set = ref(type === "IFCMATERIALLAYERSETUSAGE" ? l.ForLayerSet : l.ForProfileSet);
          out = set === null ? null : materialOf(set, depth + 1);
        } else if (type === "IFCMATERIALLAYERSET") {
          const layers = refs(l.MaterialLayers).map((id) => {
            const ll = line(id);
            return { material: named(ref(ll.Material)), thickness: (numberOf(ll.LayerThickness) ?? 0) * scales.length };
          });
          const set = text(l.LayerSetName);
          out = { ...(set ? { set } : {}), names: unique(layers.map((x) => x.material)), layers };
        } else if (type === "IFCMATERIALCONSTITUENTSET" || type === "IFCMATERIALPROFILESET") {
          const members = refs(type === "IFCMATERIALCONSTITUENTSET" ? l.MaterialConstituents : l.MaterialProfiles);
          const set = text(l.Name);
          out = { ...(set ? { set } : {}), names: unique(members.map((id) => named(ref(line(id).Material)))) };
        } else if (type === "IFCMATERIALLIST") {
          out = { names: unique(refs(l.Materials).map((id) => named(id))) };
        }
      }
      materialDefs.set(defId, out);
      return out;
    };
    const materialsBy = new Map<number, MaterialUse>();
    for (const id of ids(lib.IFCRELASSOCIATESMATERIAL)) {
      const rel = line(id);
      const def = ref(rel.RelatingMaterial);
      if (def === null) continue;
      const use = materialOf(def);
      if (!use) continue;
      for (const k of refs(rel.RelatedObjects)) materialsBy.set(k, use);
    }
    // the classification codes each element is given (IfcRelAssociatesClassification through an IfcClassificationReference):
    // the code is the reference's Identification (IFC4) or ItemReference (IFC2X3), its system the classification it refers to
    const classesBy = new Map<number, { system: string; code: string; name?: string }[]>();
    for (const id of ids(lib.IFCRELASSOCIATESCLASSIFICATION)) {
      const rel = line(id);
      const cid = ref(rel.RelatingClassification);
      if (cid === null || api.GetNameFromTypeCode(api.GetLineType(model, cid)).toUpperCase() !== "IFCCLASSIFICATIONREFERENCE") continue;
      const cl = line(cid);
      const code = text(cl.Identification) || text(cl.ItemReference);
      const src = ref(cl.ReferencedSource);
      const system = src === null ? "" : text(line(src).Name) || text(line(src).Source);
      const name = text(cl.Name);
      // a reference with neither a code nor a name says nothing (Revit's 2013 uniformat references are like that)
      if (!code && !name) continue;
      const entry = { system, code, ...(name ? { name } : {}) };
      for (const k of refs(rel.RelatedObjects)) classesBy.set(k, [...(classesBy.get(k) ?? []), entry]);
    }
    // what an element has of a relation's own, or else its type has (materials and classifications often sit on the type)
    const ofElement = <T>(map: Map<number, T>, id: number): T | undefined => {
      const own = map.get(id);
      if (own !== undefined) return own;
      const t = typeOf.get(id);
      return t === undefined ? undefined : map.get(t);
    };
    // the presentation layer each representation (or its item) is assigned to (IfcPresentationLayerAssignment)
    const layerOfItem = new Map<number, string>();
    // (IFC4's IfcPresentationLayerWithStyle is a kind of assignment, and Allplan's IFC2X3 files use it too)
    for (const id of [...ids(lib.IFCPRESENTATIONLAYERASSIGNMENT), ...ids(lib.IFCPRESENTATIONLAYERWITHSTYLE)]) {
      const la = line(id);
      const name = text(la.Name);
      if (!name) continue;
      for (const k of refs(la.AssignedItems)) if (!layerOfItem.has(k)) layerOfItem.set(k, name);
    }
    // an element's layer: the first of its representations (or their items) that has one
    const layerOf = (element: Line): string | undefined => {
      if (!layerOfItem.size) return undefined;
      const pds = ref(element.Representation);
      if (pds === null) return undefined;
      for (const sr of refs(line(pds).Representations)) {
        const direct = layerOfItem.get(sr);
        if (direct !== undefined) return direct;
        for (const item of refs(line(sr).Items)) {
          const named = layerOfItem.get(item);
          if (named !== undefined) return named;
        }
      }
      return undefined;
    };
    // a part's tag: its IFC class, or with tagBy "layer" its layer; a space keeps its class, which is the one hidden
    const tagFor = (cls: string, element: Line): string => (options.tagBy === "layer" && cls !== "IfcSpace" ? (layerOf(element) ?? cls) : cls);
    // what an element carries beside its geometry, for its part's extras: its material, its classifications
    const moreOf = (id: number): Partial<IfcExtras> => {
      const more: Partial<IfcExtras> = {};
      const mu = ofElement(materialsBy, id);
      if (mu) {
        if (mu.names.length) more.materials = mu.names;
        if (mu.layers) more.layers = mu.layers;
        if (mu.set) more.materialSet = mu.set;
      }
      const cs = ofElement(classesBy, id);
      if (cs) more.classifications = cs;
      return more;
    };

    // the geometry each product's Body draws (bodyGeometry): a product with a Body leaves out the pieces of its other
    // representations, and a product without one draws what web-ifc gives it, as before
    const bodies = bodyGeometry(line, ids(lib.IFCPRODUCT, true));

    const parts: MeshPartDraft[] = [];
    // an element's parts: its pieces split by colour (an IfcIndexedColourMap's colour for each triangle,
    // else the colour web-ifc gives the piece), one part a colour
    // the products that got a part of their own (their triangles), so the rest can be counted as having no body
    const produced = new Set<number>();
    // web-ifc scales a file's geometry by the unit of its one IfcProject; with several projects it gives the raw
    // coordinates, so each element is scaled here from its own project's length unit, in metres per unit (ifc-lite 14566)
    const projectIds = ids(lib.IFCPROJECT);
    const projects = new Set(projectIds);
    const metresPerUnit = new Map<number, number>();
    const unitOfProject = (project: number): number => {
      let f = metresPerUnit.get(project);
      if (f === undefined) {
        const assignment = ref(line(project).UnitsInContext);
        f = (assignment === null ? null : ifcUnit(reader, model, "LENGTHUNIT", assignment))?.scale ?? scales.length;
        f /= 1000;
        metresPerUnit.set(project, f);
      }
      return f;
    };
    /** the scale an element's geometry needs from web-ifc's: its project's length unit, 1 for a file with one project */
    const geometryScale = (id: number): number => {
      if (projectIds.length < 2) return 1;
      let at: number | undefined = container.get(id) ?? whole.get(id);
      for (let hops = 0; at !== undefined && hops < 32; hops++) {
        if (projects.has(at)) return unitOfProject(at);
        at = whole.get(at) ?? container.get(at);
      }
      return unitOfProject(projectIds[0]);
    };
    const addParts = (id: number, type: string, placed: Vector<PlacedGeometry>, element: Line): number => {
      const name = text(element.Name) || type;
      const unit = geometryScale(id);
      const group = groupOf(id);
      const psets = setsOf.get(id) ?? {};
      const groups = groupsOf.get(id);
      const extras: IfcExtras = { type, globalId: text(element.GlobalId), name: text(element.Name), psets, ...(groups ? { groups } : {}), ...moreOf(id), ...identityOf(element, scales.length), ...wholeField(id) };
      const tag = tagFor(type, element);
      const body = bodies.get(id);
      const byColour = new Map<string, MeshPartDraft>();
      let added = 0;
      for (let i = 0; i < placed.size(); i++) {
        const pg = placed.get(i);
        // a representation other than the Body (a window's Clearance, a box, an annotation) is not the product's shape:
        // a piece that only those representations are built from is left out (a piece none of them is built from is kept)
        if (body !== undefined && body.other.has(pg.geometryExpressID) && !body.body().has(pg.geometryExpressID)) continue;
        const map = colourMaps.get(pg.geometryExpressID);
        const geo = api.GetGeometry(model, pg.geometryExpressID);
        try {
          const v = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize());
          const index = api.GetIndexArray(geo.GetIndexData(), geo.GetIndexDataSize());
          if (index.length < 3) continue;
          // the face set's texture: its picture, and each triangle's (u, v) when the map has the triangle's row
          const tmap = textureMaps.get(pg.geometryExpressID);
          const tmapFits = tmap !== undefined && tmap.uvs.length === index.length / 3;
          if (tmap !== undefined && !tmapFits) skipTexture("texture with no UV map");
          const picture = tmapFits ? textureOf(tmap.picture) : null;
          const c = pg.color;
          // column-major 4×4, vertices x, y, z then the normal
          // the placement's rotation and translation, scaled to the element's unit (the last row is 0 0 0 1 and stays)
          const m = unit === 1 ? pg.flatTransformation : pg.flatTransformation.map((x, i) => (i % 4 === 3 ? x : x * unit));
          const at = (k: number, out: number[]): void => {
            const x = v[6 * k];
            const y = v[6 * k + 1];
            const z = v[6 * k + 2];
            out.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
          };
          // each triangle's colour (the piece's, or its colour map's row) and whether it has the texture, by a code
          // (row * 2 + textured; row 0 the piece's colour): the colour and its key made once a code, not once a triangle
          // (the key's string was most of the TypeScript's own time in an import: 2026-12-12)
          const looks = new Map<number, { rgba: number[]; key: string }>();
          for (let t = 0; t + 2 < index.length; t += 3) {
            // the face set's triangles come in the order of its CoordIndex, so triangle k is face k
            let row = 0;
            if (map) {
              const idx = map.index[t / 3];
              if (idx !== undefined && Number.isInteger(idx) && idx >= 1 && map.colours[idx - 1]) row = idx;
            }
            const uv = picture !== null && tmapFits ? tmap.uvs[t / 3] : null;
            const tex = uv ? picture : null;
            const code = row * 2 + (tex !== null ? 1 : 0);
            let look = looks.get(code);
            if (!look) {
              const rgb = row ? map!.colours[row - 1]! : null;
              const rgba = rgb ? [rgb[0], rgb[1], rgb[2], map!.opacity ?? c.w] : [c.x, c.y, c.z, c.w];
              look = { rgba, key: `${rgba.map((n) => Math.round(n * 255)).join(",")}|${tex ?? -1}` };
              looks.set(code, look);
            }
            const { rgba, key } = look;
            let part = byColour.get(key);
            if (!part) {
              part = {
                name,
                faces: [],
                color: { r: rgba[0], g: rgba[1], b: rgba[2] },
                tag,
                extras: { ifc: extras },
                ...(rgba[3] < 1 ? { opacity: rgba[3] } : {}),
                ...(group !== undefined ? { group } : {}),
                ...(tex !== null ? { texture: tex, uvs: [] } : {}),
              };
              byColour.set(key, part);
              parts.push(part);
            }
            const f: number[] = [];
            at(index[t], f);
            at(index[t + 1], f);
            at(index[t + 2], f);
            if (!flat(f)) {
              part.faces.push(f);
              if (tex !== null && uv) part.uvs?.push(uv);
              added++;
              produced.add(id);
            }
          }
        } finally {
          geo.delete();
        }
      }
      return added;
    };

    // the products web-ifc streamed, so a terrain of one of them isn't read twice
    const streamed = new Set<number>();
    api.StreamAllMeshes(model, (mesh) => {
      // a record number written twice is streamed once for each copy: its part comes in once
      if (streamed.has(mesh.expressID)) return;
      const type = api.GetNameFromTypeCode(api.GetLineType(model, mesh.expressID));
      // an opening is a void cut from what it opens, and a space comes in below from its flat mesh
      if (/^IfcOpening/.test(type) || type === "IfcSpace") return;
      streamed.add(mesh.expressID);
      addParts(mesh.expressID, type, mesh.geometries, line(mesh.expressID));
    });
    // spaces: web-ifc doesn't stream them, but their flat meshes have their geometry
    let spacesWithout = 0;
    for (const id of ids(lib.IFCSPACE)) {
      if (addParts(id, "IfcSpace", api.GetFlatMesh(model, id).geometries, line(id)) === 0) spacesWithout++;
    }

    // IfcTriangulatedIrregularNetwork (a terrain, IFC4X3): web-ifc doesn't mesh it, so its triangles come from
    // its own lines. It is an item of a product's shape (a solid stratum), placed by that product's placement;
    // its points are in the file's length unit, and its CoordIndex triangles index them (through PnIndex when
    // the file gives one). Its colours come from its IfcIndexedColourMap, one index per triangle.
    const tins = ids(lib.IFCTRIANGULATEDIRREGULARNETWORK);
    const repOfItem = new Map<number, number>();
    const pdsOfRep = new Map<number, number>();
    if (tins.length) {
      for (const sr of ids(lib.IFCSHAPEREPRESENTATION)) for (const item of refs(line(sr).Items)) repOfItem.set(item, sr);
      for (const pds of ids(lib.IFCPRODUCTDEFINITIONSHAPE)) for (const sr of refs(line(pds).Representations)) pdsOfRep.set(sr, pds);
    }
    // a product's ObjectPlacement and Representation are its 6th and 7th attributes, read from the text for
    // the products web-ifc can't construct (an IfcSolidStratum), else from web-ifc's line
    const rawOf = new Map<number, string[] | null>();
    const raw = (id: number): string[] | null => {
      if (!rawOf.has(id)) rawOf.set(id, stepTokens(source(), id));
      return rawOf.get(id) ?? null;
    };
    const refToken = (tok: string | undefined): number | null => {
      const m = tok === undefined ? null : /^#(\d+)$/.exec(tok);
      return m ? Number(m[1]) : null;
    };
    // web-ifc's line first; the text only for a product web-ifc couldn't read (scanning the text is slow on a big file)
    const productOfPds = new Map<number, number>();
    if (tins.length) {
      for (const k of container.keys()) {
        const pds = ref(line(k).Representation) ?? (unreadLines.has(k) ? refToken(raw(k)?.[6]) : null);
        if (pds !== null) productOfPds.set(pds, k);
      }
    }
    let tinsWithout = 0;
    for (const t of tins) {
      const sr = repOfItem.get(t);
      const pds = sr === undefined ? undefined : pdsOfRep.get(sr);
      const product = pds === undefined ? undefined : productOfPds.get(pds);
      if (product === undefined) {
        tinsWithout++;
        continue;
      }
      if (streamed.has(product)) continue;
      const placed = ref(line(product).ObjectPlacement) ?? (unreadLines.has(product) ? refToken(raw(product)?.[5]) : null);
      const frame: Frame | null = placed === null ? IDENTITY : curves.frame(placed);
      const tl = line(t);
      const pl = ref(tl.Coordinates);
      const rows = pl === null ? [] : (line(pl).CoordList as unknown[]);
      if (!frame || !Array.isArray(rows)) {
        tinsWithout++;
        continue;
      }
      // the points in millimetres, file axes (z up)
      const points: number[][] = [];
      for (const row of rows) {
        const c = (Array.isArray(row) ? row : []).map(numberOf);
        if (c.length >= 3 && c.every((n) => n !== null)) points.push([c[0]! * scales.length, c[1]! * scales.length, c[2]! * scales.length]);
      }
      const pn = Array.isArray(tl.PnIndex) ? (tl.PnIndex as unknown[]).map(numberOf) : null;
      const at = (i: number | null): number[] | undefined => {
        if (i === null || !Number.isInteger(i) || i < 1) return undefined;
        const k = pn ? pn[i - 1] : i;
        return k === null || k === undefined || !Number.isInteger(k) ? undefined : points[k - 1];
      };
      const map = colourMaps.get(t);
      // the class as the text writes it, in IFC's case, for a class web-ifc doesn't know
      const unread = unreadLines.has(product);
      const written = unread ? (new RegExp(`(?:^|\\n)#${product}\\s*=\\s*([A-Z0-9_]+)\\(`).exec(source())?.[1] ?? "") : "";
      const productClass = /^IfcSolidStratum$/i.test(written) ? "IfcSolidStratum" : api.GetNameFromTypeCode(api.GetLineType(model, product));
      const groupName = groupOf(product);
      const groupList = groupsOf.get(product);
      const quoted = (tok: string | undefined): string => (tok && /^'.*'$/s.test(tok) ? tok.slice(1, -1).replace(/''/g, "'") : "");
      const extras: IfcExtras = {
        type: productClass,
        globalId: unread ? quoted(raw(product)?.[0]) : text(line(product).GlobalId),
        name: unread ? quoted(raw(product)?.[2]) : text(line(product).Name),
        psets: setsOf.get(product) ?? {},
        ...(groupList ? { groups: groupList } : {}),
        ...moreOf(product),
        ...(unread ? {} : identityOf(line(product), scales.length)),
        ...(unread ? {} : wholeField(product)),
      };
      const tag = tagFor(productClass, line(product));
      const byColour = new Map<string, MeshPartDraft>();
      const tris = Array.isArray(tl.CoordIndex) ? (tl.CoordIndex as unknown[]) : [];
      tris.forEach((row, k) => {
        const corners = (Array.isArray(row) ? row : []).map(numberOf);
        const pts = corners.map((i) => at(i));
        if (corners.length < 3 || pts.some((p) => p === undefined)) return;
        // a point in the file's axes (z up) is web-ifc's frame's: x, z and -y, in metres
        const f: number[] = [];
        for (const p of pts) {
          const w = applyFrame(frame, p as number[]);
          f.push(w[0] / 1000, w[2] / 1000, -w[1] / 1000);
        }
        if (flat(f.slice(0, 9))) return;
        let rgba = [0.6, 0.6, 0.6, 1];
        if (map) {
          const idx = map.index[k];
          const rgb = idx !== undefined && Number.isInteger(idx) && idx >= 1 ? map.colours[idx - 1] : undefined;
          if (rgb) rgba = [rgb[0], rgb[1], rgb[2], map.opacity ?? 1];
        }
        const key = rgba.map((n) => Math.round(n * 255)).join(",");
        let part = byColour.get(key);
        if (!part) {
          part = {
            name: extras.name || productClass,
            faces: [],
            color: { r: rgba[0], g: rgba[1], b: rgba[2] },
            tag,
            extras: { ifc: extras },
            ...(rgba[3] < 1 ? { opacity: rgba[3] } : {}),
            ...(groupName !== undefined ? { group: groupName } : {}),
          };
          byColour.set(key, part);
          parts.push(part);
        }
        part.faces.push(f);
        produced.add(product);
      });
      // a product read from the file's text has been read after all
      if (unread) unreadLines.delete(product);
    }
    // a file that places nothing but declares types with shapes (a type library, or buildingSMART's texture samples, whose
    // IfcBoilerType has no occurrence): each type's representation maps are drawn once, the types side by side along x,
    // each followed by a gap a quarter of its width, so the file doesn't open empty. A file that places anything draws only that:
    // a project's unused types stay out.
    let typesDrawn = 0;
    if (!parts.some((p) => p.faces.length)) {
      let cursor = 0;
      for (const t of ids(lib.IFCTYPEPRODUCT, true)) {
        // a type's Body maps are its shape; the others (a Box, a Clearance) are drawn only when it has no Body map
        const allMaps = refs(line(t).RepresentationMaps);
        const bodyMaps = allMaps.filter((m) => {
          const rep = ref(line(m).MappedRepresentation);
          return rep !== null && BODY_IDENTIFIERS.has(text(line(rep).RepresentationIdentifier));
        });
        const maps = bodyMaps.length ? bodyMaps : allMaps;
        if (!maps.length) continue;
        const from = parts.length;
        const cls = api.GetNameFromTypeCode(api.GetLineType(model, t));
        let added = 0;
        for (const m of maps) added += addParts(t, cls, api.GetFlatMesh(model, m).geometries, line(t));
        if (!added) continue;
        typesDrawn++;
        // web-ifc's x is the file's x: shift the type's parts so its left edge is at the cursor
        let lo = Infinity;
        let hi = -Infinity;
        for (const p of parts.slice(from)) for (const f of p.faces) for (let k = 0; k < f.length; k += 3) {
          lo = Math.min(lo, f[k]);
          hi = Math.max(hi, f[k]);
        }
        const dx = cursor - lo;
        for (const p of parts.slice(from)) for (const f of p.faces) for (let k = 0; k < f.length; k += 3) f[k] += dx;
        cursor += (hi - lo) * 1.25;
      }
    }
    // products with a representation that web-ifc gives no mesh for (a wall with only a bounding box or a 2D annotation, a
    // clipping result it can't mesh): their geometry is left out, so each class is counted in `skipped`. A product with no
    // representation at all (an aggregate such as a road or a bridge, a virtual element) has no geometry to leave out.
    const noBody = new Map<string, number>();
    // a product whose only shape is axis curves (a railing's Axis, a pipe's line) comes in as 3D lines on a group named
    // after it, of its class: web-ifc meshes no curves, so they are read here with the curve reader (in millimetres,
    // placed by the product's placement, drawn in metres as the parts are). Any other representation keeps it out.
    const axisGroups: MeshTreeGroup[] = [];
    const axisGroupOf = (id: number, cls: string): MeshTreeGroup | null => {
      const shape = ref(line(id).Representation);
      if (shape === null) return null;
      const reps = refs(line(shape).Representations);
      const items: number[] = [];
      for (const r of reps) {
        if (!AXIS_REPRESENTATIONS.has(text(line(r).RepresentationIdentifier).toUpperCase())) return null;
        for (const item of refs(line(r).Items)) {
          if (!CURVE_ITEMS.has(className(item))) return null;
          items.push(item);
        }
      }
      const pid = ref(line(id).ObjectPlacement);
      const frame: Frame | null = pid === null ? IDENTITY : curves.frame(pid);
      if (!reps.length || !items.length || !frame) return null;
      const lines: MeshLine[] = [];
      for (const item of items) {
        for (const c of curves.curves(item)) {
          // an untrimmed line runs on for ever: it has no ends to draw
          if (c.kind !== "poly") continue;
          const flat: number[] = [];
          for (const p of c.points) for (const v of applyFrame(frame, p)) flat.push(v / 1000);
          if (flat.length >= 6) lines.push({ points: flat, closed: c.closed, tag: tagFor(cls, line(id)) });
        }
      }
      if (!lines.length) return null;
      return { name: text(line(id).Name) || cls, tag: tagFor(cls, line(id)), parts: [], groups: [], instances: [], lines };
    };
    for (const id of ids(lib.IFCPRODUCT, true)) {
      if (produced.has(id) || unreadLines.has(id)) continue;
      const cls = api.GetNameFromTypeCode(api.GetLineType(model, id));
      if (NOT_BODIES.test(cls)) continue;
      // a product with no representation of its own whose parts carry its shape (a roof of slabs, a stair of flights) is
      // drawn by them, so not counted; one with neither (a virtual element, an empty assembly) is
      if (ref(line(id).Representation) === null) {
        if (wholes.has(id)) continue;
        const why = `${cls} with no shape`;
        noBody.set(why, (noBody.get(why) ?? 0) + 1);
      } else {
        const drawn = axisGroupOf(id, cls);
        if (drawn) axisGroups.push(drawn);
        else noBody.set(`${cls} with no body`, (noBody.get(`${cls} with no body`) ?? 0) + 1);
      }
    }
    // 2D lines: grid axes and annotation curves, in plan (x and y of the file, in millimetres)
    const shapes: NonNullable<MeshFile["shapes"]> = [];
    const pt = (p: number[]): { x: number; y: number } => ({ x: p[0], y: p[1] });
    const world = (f: Frame, p: number[]): number[] => applyFrame(f, p);
    const polyShape = (points: number[][], group: string | undefined, tag: string): void => {
      if (points.length < 2) return;
      const shape: NewShape = { kind: "polyline", points: points.map(pt), closed: false };
      shapes.push({ shape, tag, ...(group !== undefined ? { group } : {}) });
    };
    const gridAxes = new Set<number>();
    let gridLines = 0;
    // a grid axis's tag (AxisTag) is written at both ends of its line, on the grid's class
    const gridTag = (at: number[], tag: string, group: string): void => {
      shapes.push({ shape: { kind: "text", at: pt(at), text: tag, height: 300 }, tag: "IfcGrid", group });
    };
    let grid = 0;
    for (const g of ids(lib.IFCGRID)) {
      const gl = line(g);
      grid++;
      const gname = text(gl.Name) || `Grid ${grid}`;
      const pid = ref(gl.ObjectPlacement);
      const frame: Frame | null = pid === null ? IDENTITY : curves.frame(pid);
      if (!frame) continue;
      const axes = [...refs(gl.UAxes), ...refs(gl.VAxes), ...refs(gl.WAxes)].filter((a) => !gridAxes.has(a));
      for (const a of axes) gridAxes.add(a);
      const finite: number[][] = [];
      const infinite: { p: number[]; d: number[]; tag: string }[] = [];
      for (const a of axes) {
        const al = line(a);
        const tag = text(al.AxisTag);
        const cid = ref(al.AxisCurve);
        if (cid === null) continue;
        const cs: Curve[] = curves.curves(cid);
        for (const c of cs) {
          if (c.kind === "poly") {
            const w = c.points.map((p) => world(frame, p));
            finite.push(...w);
            polyShape(w, gname, "IfcGrid");
            if (tag && w.length) {
              gridTag(w[0], tag, gname);
              gridTag(w[w.length - 1], tag, gname);
            }
          } else {
            infinite.push({ p: world(frame, c.p), d: applyFrame({ r: frame.r, t: [0, 0, 0] }, c.d), tag });
          }
        }
      }
      // an untrimmed axis runs on for ever: it is drawn across the grid's finite axes, with a margin
      for (const l of infinite) {
        const along = finite.map((q) => (q[0] - l.p[0]) * l.d[0] + (q[1] - l.p[1]) * l.d[1] + (q[2] - l.p[2]) * l.d[2]);
        if (!along.length) {
          gridLines++;
          continue;
        }
        const lo = Math.min(...along) - 1000;
        const hi = Math.max(...along) + 1000;
        const a = [0, 1, 2].map((i) => l.p[i] + lo * l.d[i]);
        const b = [0, 1, 2].map((i) => l.p[i] + hi * l.d[i]);
        polyShape([a, b], gname, "IfcGrid");
        if (l.tag) {
          gridTag(a, l.tag, gname);
          gridTag(b, l.tag, gname);
        }
      }
    }
    // an IfcAnnotation's 2D items: its curves as lines, its IfcTextLiteral texts, and its IfcAnnotationFillArea
    // areas as filled shapes. Each is on the class named for the annotation's ObjectType (else IfcAnnotation).
    // an item's IfcStyledItem, by the item's id: read once, and only when a file has a fill to colour
    let styledBy: Map<number, number> | null = null;
    const styleOf = (item: number): number | undefined => {
      if (!styledBy) {
        styledBy = new Map<number, number>();
        for (const id of ids(lib.IFCSTYLEDITEM)) {
          const it = ref(line(id).Item);
          if (it !== null) styledBy.set(it, id);
        }
      }
      return styledBy.get(item);
    };
    // a fill's colour: the first IfcColourRgb reached from its styled item's styles (a few levels down: presentation style
    // assignments, fill area styles and surface styles hold it), or null. A curve's, a text's or a hatching's colour is
    // the colour of its lines, not of the fill, so those are passed by; so is the styled item's Item (the area itself)
    const NOT_FILL = new Set(["IFCCURVESTYLE", "IFCTEXTSTYLE", "IFCFILLAREASTYLEHATCHING", "IFCFILLAREASTYLETILES"]);
    const colourIn = (id: number, depth: number): { r: number; g: number; b: number } | null => {
      if (depth > 5) return null;
      const l = line(id);
      const type = api.GetNameFromTypeCode(api.GetLineType(model, id)).toUpperCase();
      if (NOT_FILL.has(type)) return null;
      if (type === "IFCSTYLEDITEM") {
        for (const k of refs(l.Styles)) {
          const c = colourIn(k, depth + 1);
          if (c) return c;
        }
        return null;
      }
      if (type === "IFCCOLOURRGB") {
        const r = numberOf(l.Red);
        const g = numberOf(l.Green);
        const b = numberOf(l.Blue);
        return r !== null && g !== null && b !== null ? { r, g, b } : null;
      }
      for (const v of Object.values(l)) {
        const next = Array.isArray(v) ? refs(v) : [ref(v)].filter((k): k is number => k !== null);
        for (const k of next) {
          const c = colourIn(k, depth + 1);
          if (c) return c;
        }
      }
      return null;
    };
    let holedFills = 0;
    const textSkips = new Map<string, number>();
    for (const a of ids(lib.IFCANNOTATION)) {
      const al = line(a);
      const pid = ref(al.ObjectPlacement);
      const frame: Frame | null = pid === null ? IDENTITY : curves.frame(pid);
      const rep = ref(al.Representation);
      if (!frame || rep === null) continue;
      const group = groupOf(a);
      const tag = text(al.ObjectType) || "IfcAnnotation";
      for (const sr of refs(line(rep).Representations)) {
        for (const item of refs(line(sr).Items)) {
          const type = api.GetNameFromTypeCode(api.GetLineType(model, item)).toUpperCase();
          if (CURVE_ITEMS.has(type)) {
            for (const c of curves.curves(item)) {
              if (c.kind === "poly") polyShape(c.points.map((p) => world(frame, p)), group, tag);
            }
          } else if (TEXT_ITEMS.has(type)) {
            // a text at its placement's origin, its angle from the placement's x axis; its height from the extent when it has one
            const tl = line(item);
            const literal = text(tl.Literal);
            const tf = curves.frame(ref(tl.Placement) ?? -1);
            if (!literal || !tf) {
              const why = `${type === "IFCTEXTLITERAL" ? "IfcTextLiteral" : "IfcTextLiteralWithExtent"} with no text or placement`;
              textSkips.set(why, (textSkips.get(why) ?? 0) + 1);
              continue;
            }
            const at = world(frame, tf.t);
            const f = composeFrames(frame, tf);
            const angle = (Math.atan2(f.r[3], f.r[0]) * 180) / Math.PI;
            const ext = ref(tl.Extent);
            const sizeY = ext === null ? null : numberOf(line(ext).SizeInY);
            const height = sizeY !== null && sizeY > 0 ? sizeY * scales.length : 250;
            shapes.push({ shape: { kind: "text", at: pt(at), text: literal, height, ...(Math.abs(angle) > 1e-9 ? { angle } : {}) }, tag, ...(group !== undefined ? { group } : {}) });
          } else if (type === "IFCANNOTATIONFILLAREA") {
            // the outer boundary, filled; inner boundaries (holes) are not cut out, so they are drawn as outlines and said so
            const outer = ref(line(item).OuterBoundary);
            if (outer === null) continue;
            const style = styleOf(item);
            const fill = (style !== undefined ? colourIn(style, 0) : null) ?? { r: 0.8, g: 0.8, b: 0.8 };
            for (const c of curves.curves(outer)) {
              if (c.kind !== "poly") continue;
              const pts = c.points.map((p) => world(frame, p));
              if (pts.length < 3) continue;
              shapes.push({ shape: { kind: "polyline", points: pts.map(pt), closed: true }, tag, fill, ...(group !== undefined ? { group } : {}) });
            }
            const inner = refs(line(item).InnerBoundaries);
            if (inner.length) {
              holedFills++;
              for (const h of inner) for (const c of curves.curves(h)) if (c.kind === "poly") polyShape(c.points.map((p) => world(frame, p)), group, tag);
            }
          }
        }
      }
    }
    // IfcAlignment (IFC4X3): web-ifc doesn't mesh it, so each horizontal segment is read from its design
    // parameters: from its start point along its start direction for its length, turning at the curvature
    // of its radii (1 over the radius, linear along the segment, so a clothoid is exact; a zero radius is
    // straight; positive turns to the left). Drawn in plan on the alignment's tag, one polyline a segment.
    // A segment of another kind (a blossom curve, a cubic spiral) is counted, not drawn.
    const parentOf = new Map<number, number>();
    for (const id of ids(lib.IFCRELNESTS)) {
      const rel = line(id);
      const at = ref(rel.RelatingObject);
      if (at === null) continue;
      for (const k of refs(rel.RelatedObjects)) parentOf.set(k, at);
    }
    let alignmentsSkipped = 0;
    for (const seg of ids(lib.IFCALIGNMENTSEGMENT)) {
      // the segment's alignment: its horizontal alignment's owner, found up the nesting
      let owner = parentOf.get(seg);
      for (let hops = 0; owner !== undefined && hops < 3 && api.GetNameFromTypeCode(api.GetLineType(model, owner)).toUpperCase() !== "IFCALIGNMENT"; hops++) owner = parentOf.get(owner);
      const design = ref(line(seg).DesignParameters);
      if (owner === undefined || design === null) continue;
      const dl = line(design);
      if (api.GetNameFromTypeCode(api.GetLineType(model, design)).toUpperCase() !== "IFCALIGNMENTHORIZONTALSEGMENT") continue;
      const kindOf = text(dl.PredefinedType).replace(/\./g, "").toUpperCase();
      if (!["LINE", "CIRCULARARC", "CLOTHOID"].includes(kindOf)) {
        alignmentsSkipped++;
        continue;
      }
      const sp = ref(dl.StartPoint);
      const xy = sp === null ? [] : ((line(sp).Coordinates as unknown[]) ?? []).map(numberOf);
      const start = [xy[0], xy[1]];
      const startDir = numberOf(dl.StartDirection);
      const len = numberOf(dl.SegmentLength);
      if (start[0] == null || start[1] == null || startDir === null || len === null || len <= 0) {
        alignmentsSkipped++;
        continue;
      }
      const radStart = numberOf(dl.StartRadiusOfCurvature) ?? 0;
      const radEnd = numberOf(dl.EndRadiusOfCurvature) ?? 0;
      const mm = scales.length;
      const k0 = kindOf === "LINE" || radStart === 0 ? 0 : 1 / (radStart * mm);
      const k1 = kindOf === "LINE" || radEnd === 0 ? 0 : 1 / (radEnd * mm);
      const length = len * mm;
      // the heading at distance s is θ0 + k0·s + (k1 − k0)·s²/(2L); points step along it in short chords
      const curved = k0 !== 0 || k1 !== 0;
      const steps = curved ? Math.min(20000, Math.max(8, Math.ceil(length / 10))) : 1;
      const ds = length / steps;
      const th0 = startDir * ((scales.angle * Math.PI) / 180);
      const local: number[][] = [[start[0] * mm, start[1] * mm, 0]];
      let x = start[0] * mm;
      let y = start[1] * mm;
      for (let i = 0; i < steps; i++) {
        const sm = (i + 0.5) * ds;
        const th = th0 + k0 * sm + ((k1 - k0) * sm * sm) / (2 * length);
        x += Math.cos(th) * ds;
        y += Math.sin(th) * ds;
        local.push([x, y, 0]);
      }
      const placed = ref(line(owner).ObjectPlacement);
      const frame: Frame | null = placed === null ? IDENTITY : curves.frame(placed);
      if (!frame) {
        alignmentsSkipped++;
        continue;
      }
      polyShape(
        applyFrames(frame, local),
        groupOf(owner),
        "IfcAlignment",
      );
    }
    // the alignments' vertical layout and their representation curves (IFC4X3), for the read's result (not drawn)
    const alignmentsRead = new Map<number, IfcAlignmentRead>();
    const alignmentFor = (id: number): IfcAlignmentRead => {
      let out = alignmentsRead.get(id);
      if (!out) alignmentsRead.set(id, (out = { name: text(line(id).Name) || "Alignment", vertical: [], curves: [] }));
      return out;
    };
    // the alignment a segment belongs to, up the nesting (a segment is nested in a horizontal or vertical alignment)
    const alignmentOfSegment = (seg: number): number | undefined => {
      let owner = parentOf.get(seg);
      for (let hops = 0; owner !== undefined && hops < 3 && api.GetNameFromTypeCode(api.GetLineType(model, owner)).toUpperCase() !== "IFCALIGNMENT"; hops++) owner = parentOf.get(owner);
      return owner;
    };
    let verticalSkipped = 0;
    for (const seg of ids(lib.IFCALIGNMENTSEGMENT)) {
      const design = ref(line(seg).DesignParameters);
      const owner = alignmentOfSegment(seg);
      if (design === null || owner === undefined || api.GetNameFromTypeCode(api.GetLineType(model, design)).toUpperCase() !== "IFCALIGNMENTVERTICALSEGMENT") continue;
      const dl = line(design);
      const kind = text(dl.PredefinedType).replace(/\./g, "").toUpperCase();
      // a constant gradient is a line; a circular arc or a parabola has its gradient change linearly along its length, so
      // its height is a quadratic of the distance (exact for a parabola; a circular arc's vertical is one too, to the radius's accuracy)
      const s0 = numberOf(dl.StartDistAlong);
      const L = numberOf(dl.HorizontalLength);
      const h0 = numberOf(dl.StartHeight);
      const g0 = numberOf(dl.StartGradient);
      const g1 = numberOf(dl.EndGradient) ?? g0;
      if (!["CONSTANTGRADIENT", "CIRCULARARC", "PARABOLICARC"].includes(kind)) {
        verticalSkipped++;
        continue;
      }
      if (s0 === null || L === null || h0 === null || g0 === null || g1 === null || !(L > 0)) {
        verticalSkipped++;
        continue;
      }
      const mm = scales.length;
      const n = kind === "CONSTANTGRADIENT" ? 1 : Math.min(20000, Math.max(8, Math.ceil((L * mm) / 500)));
      const points: number[][] = [];
      for (let i = 0; i <= n; i++) {
        const d = (L * i) / n;
        const h = h0 + g0 * d + ((g1 - g0) * d * d) / (2 * L);
        points.push([(s0 + d) * mm, h * mm]);
      }
      alignmentFor(owner).vertical.push({ kind, points });
    }
    // representation curves: an alignment's own, and each of its segments' (a plan composite curve, or the base of a gradient
    // curve), each read as one polyline in its product's placement
    const doneCurves = new Set<number>();
    for (const product of [...ids(lib.IFCALIGNMENT), ...ids(lib.IFCALIGNMENTSEGMENT)]) {
      const owner = api.GetNameFromTypeCode(api.GetLineType(model, product)).toUpperCase() === "IFCALIGNMENT" ? product : alignmentOfSegment(product);
      const pds = ref(line(product).Representation);
      if (owner === undefined || pds === null) continue;
      const pid = ref(line(product).ObjectPlacement);
      const frame: Frame | null = pid === null ? IDENTITY : curves.frame(pid);
      if (!frame) continue;
      for (const sr of refs(line(pds).Representations)) {
        for (const item of refs(line(sr).Items)) {
          const type = api.GetNameFromTypeCode(api.GetLineType(model, item)).toUpperCase();
          const curve = type === "IFCGRADIENTCURVE" ? ref(line(item).BaseCurve) : type === "IFCCOMPOSITECURVE" ? item : null;
          if (curve === null || doneCurves.has(curve)) continue;
          doneCurves.add(curve);
          for (const c of curves.curves(curve)) {
            if (c.kind !== "poly") continue;
            alignmentFor(owner).curves.push({ kind: "IfcCompositeCurve", points: c.points.map((p) => applyFrame(frame, p)) });
          }
        }
      }
    }

    // what was left out: the spaces with no geometry, the openings, the grid lines that span nothing, and the curves the reader gave up on
    const skipped: Record<string, number> = {};
    if (unreadLines.size) skipped["line whose attributes web-ifc can't read"] = unreadLines.size;
    for (const [why, n] of boundarySkips) skipped[why] = n;
    for (const [why, n] of textureSkips) skipped[why] = (skipped[why] ?? 0) + n;
    if (tinsWithout) skipped["triangulated terrain with no placed product"] = tinsWithout;
    if (alignmentsSkipped) skipped["alignment segment of a kind Rodeo doesn't draw"] = alignmentsSkipped;
    if (verticalSkipped) skipped["alignment vertical segment of a kind Rodeo doesn't draw"] = verticalSkipped;
    if (spacesWithout) skipped.space = spacesWithout;
    const openings = ids(lib.IFCOPENINGELEMENT).length;
    if (openings) skipped.opening = openings;
    if (gridLines) skipped["grid axis with no finite axis to span"] = gridLines;
    for (const [why, n] of textSkips) skipped[why] = n;
    for (const [why, n] of noBody) skipped[why] = n;
    // arcs of an indexed polyline are drawn as chords: drawn, so said, not left out
    const warnings: string[] = [];
    if (draft) warnings.push(`its header names ${draft}, a draft of IFC4, so it is read as IFC4`);
    if (old2x2) warnings.push(`its header names ${old2x2}, an IFC 2x2 file, so it is read as IFC 2x3 (the entities the 2x2 files use have the same layout there)`);
    if (typesDrawn) warnings.push(`the file places none of its types, so ${typesDrawn === 1 ? "its type's shape is" : `each of its ${typesDrawn} types' shapes is`} drawn once, in a row`);
    if (holedFills) warnings.push(`${holedFills} annotation fill ${holedFills === 1 ? "area has" : "areas have"} inner boundaries drawn as outlines, not cut out`);
    for (const note of transformNotes) warnings.push(`a picture's ${note} is not applied: its picture is drawn at its own scale`);
    for (const [why, n] of Object.entries(curves.skipped)) {
      if (why === CHORDS) warnings.push(`${n} indexed ${n === 1 ? "polyline's" : "polylines'"} arc segments drawn as straight chords`);
      else skipped[why] = (skipped[why] ?? 0) + n;
    }

    // storey by storey as the file lists them (web-ifc streams by kind), then the rest; a part
    // whose triangles were all slivers goes
    const rank = new Map([...storeys.values()].map((name, i) => [name, i]));
    const kept = parts.filter((p) => p.faces.length).map(flatPart).sort((a, b) => (rank.get(a.group ?? "") ?? rank.size) - (rank.get(b.group ?? "") ?? rank.size));
    // web-ifc's geometry is metres and y up; its own length unit (the file's) is already applied
    // spaces are the rooms' volumes: they come in on a hidden class, so they don't hide the building
    const hasSpaces = kept.some((p) => p.tag === "IfcSpace");
    // the georeference: the site's latitude, longitude and elevation (IfcSite's RefLatitude and the rest, in degrees
    // and metres), and IFC4's map conversion with its target projected CRS (the map unit, else the project's length unit)
    const georef: IfcGeoreference = {};
    const degrees = (v: unknown): number | undefined => {
      // web-ifc wraps a list attribute as { value: [...] }
      const list = Array.isArray(v) ? v : (v as { value?: unknown } | null)?.value;
      const p = (Array.isArray(list) ? list : []).map(numberOf);
      if (p.length < 3 || p.slice(0, 3).some((n) => n === null)) return undefined;
      const [d, m, s] = [p[0] as number, p[1] as number, p[2] as number];
      const us = p[3] ?? 0;
      const value = Math.abs(d) + Math.abs(m) / 60 + (Math.abs(s) + Math.abs(us) / 1e6) / 3600;
      // IFC's compound angle is negative when any of its parts is
      return d < 0 || m < 0 || s < 0 || us < 0 ? -value : value;
    };
    for (const s of ids(lib.IFCSITE)) {
      const sl = line(s);
      const lat = degrees(sl.RefLatitude);
      const lon = degrees(sl.RefLongitude);
      const elev = numberOf(sl.RefElevation);
      if (georef.latitude === undefined && lat !== undefined) georef.latitude = lat;
      if (georef.longitude === undefined && lon !== undefined) georef.longitude = lon;
      if (georef.elevation === undefined && elev !== null) georef.elevation = elev * (scales.length / 1000);
    }
    const mapId = ids(lib.IFCMAPCONVERSION)[0];
    if (mapId !== undefined) {
      const mc = line(mapId);
      const crsId = ref(mc.TargetCRS);
      const crs = crsId === null ? undefined : line(crsId);
      const mapUnit = crs && ref(crs.MapUnit) !== null ? baseUnit(api, model, ref(crs.MapUnit) as number, 1, 0)?.factor : undefined;
      const toMetres = mapUnit ?? scales.length / 1000;
      const east = numberOf(mc.Eastings);
      const north = numberOf(mc.Northings);
      if (east !== null && north !== null) {
        georef.mapConversion = {
          eastings: east * toMetres,
          northings: north * toMetres,
          height: (numberOf(mc.OrthogonalHeight) ?? 0) * toMetres,
          xAxis: [numberOf(mc.XAxisAbscissa) ?? 1, numberOf(mc.XAxisOrdinate) ?? 0],
          scale: numberOf(mc.Scale) ?? 1,
        };
      }
      const name = crs ? text(crs.Name) : "";
      if (crs && name) {
        const datum = text(crs.GeodeticDatum);
        const vertical = text(crs.VerticalDatum);
        const projection = text(crs.MapProjection);
        const zone = text(crs.MapZone);
        georef.crs = {
          name,
          ...(datum ? { geodeticDatum: datum } : {}),
          ...(vertical ? { verticalDatum: vertical } : {}),
          ...(projection ? { mapProjection: projection } : {}),
          ...(zone ? { mapZone: zone } : {}),
        };
      }
    }
    const alignments = [...alignmentsRead.values()];
    // the flat parts and the axis groups make the tree; a file without axis-only elements keeps its flat parts
    // a tree is taken as z up, as the lines are (the curves are read in the file's own axes); the parts come from web-ifc
    // y up, and turn as the flat path turns them (y = -z, z = y), so both are in the same place
    const upright = (xyz: Float64Array): Float64Array => {
      const out = new Float64Array(xyz.length);
      for (let k = 0; k + 2 < xyz.length; k += 3) {
        out[k] = xyz[k]!;
        out[k + 1] = -xyz[k + 2]!;
        out[k + 2] = xyz[k + 1]!;
      }
      return out;
    };
    const top = treeTop(axisGroups.length ? kept.map((p) => ({ ...p, xyz: upright(p.xyz) })) : kept, [], shapes);
    return {
      parts: axisGroups.length ? [] : kept,
      ...(axisGroups.length ? { tree: { symbols: [], top: { ...top, groups: [...top.groups, ...axisGroups] } } } : {}),
      skipped,
      frame: axisGroups.length ? { mm: 1000, yUp: false } : { mm: 1000, yUp: true },
      ...(shapes.length && !axisGroups.length ? { shapes } : {}),
      ...(hasSpaces ? { hiddenTags: ["IfcSpace"] } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(Object.keys(georef).length ? { georeference: georef } : {}),
      ...(alignments.length ? { alignments } : {}),
      ...(boundariesRead.length ? { spaceBoundaries: boundariesRead } : {}),
      ...(textures.length ? { textures } : {}),
    };
  } finally {
    api.CloseModel(model);
  }
}
