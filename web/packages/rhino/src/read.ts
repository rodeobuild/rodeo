// Rhino .3dm import, the reading side (no DOM). parse3dm reads a Rhino file through rhino3dm (openNURBS
// compiled to WebAssembly; the app loads it and passes it in): a mesh's faces, each Brep face's and each
// extrusion's render mesh as parts; lines, polylines, circles and arcs in planes parallel to XY, text and
// points as 2D shapes in millimetres, any other curve sampled into a polyline. The file comes back as a tree:
// each object tagged with its layer's full path (the class it comes in, as Rhino's layers are Rodeo's
// classes; every layer is listed with its colour, empty ones too, and Rhino's Default layer is None), Rhino's groups as groups (nested as the file nests them), and each block definition a symbol of
// its objects, read once (once per colour its instances give it, when its objects take their instance's
// colour), each instance placing it by its transform, nested up to 8 deep. A part looks as Rhino renders
// it: its render material's colour, see-through and image (an image saved in the file, placed by its render
// mesh's texture coordinates), else its display colour; a face Rhino would draw black (its layer's default
// colour) is grey, as Rhino's default material is. A 2D shape takes its display colour. Objects on a layer
// that is off come in, their layer's tag listed as hidden; objects hidden on their own come in shown, tagged
// HIDDEN_TAG, so a model's hidden parts (a building's shell, hidden to work inside it) are there and can be
// turned off together. The file's units go in the frame. Breps, extrusions and surfaces the file keeps no
// render mesh for (Rhino saves one only for what has been shaded, none with "Save Small", and a Rhino 9 file often none rhino3dm can read) are
// meshed by the caller's mesher (OpenCascade, through rhinoBrep.ts), which read3dm asks for once it has read
// the objects, only when there are such; without one they are left out and counted. A SubD comes in smooth,
// its control net subdivided here (subd.ts), since rhino3dm can't. A hatch comes in as its boundary loops, unfilled
// (rhinoHatch.ts reads them from the file's own record). Left out and counted: lights,
// dimensions, and text entities whose height can't be had. A point cloud comes in whole, one point-cloud object with its colours (one in a block as its points). read3dm reads the same a step at a time, saying how many of the file's objects it has read
// and then how many of those breps it has meshed, for a caller that shows it.
// It reads what write.ts writes.

import type {
  Arc, Brep, Curve, Extrusion, File3dm, File3dmObject, GeometryBase, Light, InstanceDefinition, InstanceReference,
  DimensionStyle, Hatch, Material, Mesh, ObjectAttributes, Point, PointCloud, Polyline, RenderContent, SubD, Surface, Text, TextDot, Texture, Transform, UnitSystem,
} from "rhino3dm";
import type rhino3dm from "rhino3dm";
import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import { CLOUD_POINTS_MAX, cloudStride, NO_WASM, placementOf, type FlatFaces, type MeshCloud, type MeshLight, type MeshLine, type MeshPart, type MeshTexture, type MeshTreeInstance, type MeshView, faceAt, faceCount, FacesBuilder, flatFaces, flatUvs, uvsOfPart } from "@rodeo.build/format";
import { type MeshFile, type MeshPage, type MeshTree, type MeshTreeGroup, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { BrepBody } from "@rodeo.build/brep";
import { rhinoBody } from "./rhinoBrep.ts";
import { archiveOf, objectsIn, openSlices, SLICE_FROM, type RhinoSlices, type SliceSizes } from "./rhinoSlices.ts";
import { subdivide, subdLevels, type SubDNet } from "./subd.ts";
import { readRhinoPages, type RhinoCamera, type RhinoPages } from "./rhinoPages.ts";
import type { RhinoConstructionPlane } from "./rhinoSettings.ts";
import { meshFacesFlat } from "./rhinoMeshFaces.ts";
import { faceNormal, followObject, isDefaultChannel, isEvaluatedMapping, mappingCoords, placeMapping, readMappings, type MappingCoords, type RhinoMappings, type TextureMappingRecord } from "./rhinoMapping.ts";
import { fillFieldsAll, type FieldContext } from "./rhinoFields.ts";
import { hatchStrokes, readHatchPatterns, readHatchRecords, type HatchPattern, type HatchRecord } from "./rhinoHatch.ts";
import { hatchRings } from "./rhinoHatchFill.ts";
import { readLinetypes, type RhinoLinetype } from "./rhinoLinetype.ts";
import { readProperties, type RhinoNotes, type RhinoPreview } from "./rhinoProperties.ts";
import { documentStringsOf, drawOrder, fontNameOfTs as fontNameOf, userStringsOf, viewLayerColours, type UserString, type ViewLayerColour } from "./rhinoAttributes.ts";
import type { PropertySets } from "@rodeo.build/vwx/building";
import { wasm } from "./wasm.ts";
import { annotationShapes, type AnnotationJob, type AnnotationPoint, type AnnotationPoints, type AnnotationStyle } from "./rhinoAnnotation.ts";

/** The rhino3dm module as its factory resolves; the app loads it, so this file only names its type. */
export type Rhino = Awaited<ReturnType<typeof rhino3dm>>;

/** Triangles for a brep (flat x, y, z per corner, counter-clockwise seen from outside, in its units), or null when it can't be meshed. */
export type BrepMesher = (body: BrepBody) => Float32Array | null;

/**
 * A 2D shape as the Rhino reader gives it: a MeshFile shape, and for a dashed curve either `lineType` (its linetype in
 * model millimetres, when the linetype's distances are model distances) or `printedLineType` (paper millimetres).
 */
export type RhinoShape = NonNullable<MeshFile["shapes"]>[number];

/** A render colour in the file's own channels, 0 to 255. */
export interface RhinoRgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** The tolerances of one space (model or page): the absolute tolerance in the file's units, and the angle tolerance in radians. */
export interface RhinoTolerance {
  readonly absolute: number;
  readonly angleRadians: number;
}

/** What the file says about itself: notes, the application that wrote it, its revisions, its preview, tolerances and render settings. */
export interface RhinoInfo {
  readonly notes?: RhinoNotes;
  /** the file's named construction planes (name, origin and axes, grid), none in most files; not used by the drawing */
  readonly namedPlanes?: readonly RhinoConstructionPlane[];
  readonly application: { readonly name: string; readonly url: string; readonly details: string };
  /** the dates as ISO strings, null when the file gives none; `saves` is the save count */
  readonly revisions: { readonly createdBy: string; readonly created: string | null; readonly lastEditedBy: string; readonly lastEdited: string | null; readonly saves: number };
  readonly preview?: RhinoPreview;
  readonly tolerances: { readonly model: RhinoTolerance; readonly page: RhinoTolerance };
  /**
   * the render settings rhino3dm gives: the ambient light, the background's top and bottom colours, and the ground plane.
   * The sun and the skylight are not given by rhino3dm 8.35 and are not read here.
   */
  readonly render?: {
    readonly ambient?: RhinoRgb;
    readonly background?: { readonly top?: RhinoRgb; readonly bottom?: RhinoRgb };
      readonly groundPlane?: { readonly enabled: boolean; readonly altitude: number; readonly autoAltitude: boolean; readonly showUnderside: boolean; readonly shadowOnly: boolean };
    /** the render settings' named items: the named view, snapshot and specific viewport they render (each as its name, when set) */
    readonly named?: { readonly view?: string; readonly snapshot?: string; readonly specificViewport?: string };
  };
  /** the document's own user strings (key and value), in the file's order */
  readonly documentStrings?: readonly UserString[];
  /** the layers that take their own colour in a view (Rhino's per-viewport colour) */
  readonly viewLayerColours?: readonly ViewLayerColour[];
}

/** A Rhino file as read: the MeshFile, with the file's linetypes, its lights and what it says about itself. */
export type RhinoMeshFile = MeshFile & {
  /** every linetype of the file's table, in its order (a dashed curve names one by `lineType` or `printedLineType`) */
  readonly linetypes?: readonly RhinoLinetype[];
  readonly info?: RhinoInfo;
  /**
   * What the reader read but did not draw, counted by kind (a locked object, an object with arrowheads, a text's font
   * name, a plot colour on a 3D part): the log of the attributes that have no place in the drawing yet.
   */
  readonly logged?: Readonly<Record<string, number>>;
};

/** Block instances nested deeper than this are left out. */
const MAX_NEST = 8;
/** Samples taken along a curve that is neither a line, a polyline nor an arc. */
const CURVE_SAMPLES = 128;
/** Degrees between the points of an arc that comes in as points (in a joined curve, or standing off the plan). */
const ARC_STEP = 4;
/** The text height a text without one is given (mm). */
const DEFAULT_TEXT_MM = 2.5;
/** Rhino's text dot size when it gives none (points). */
const DOT_POINTS = 14;
/** Millimetres in a point. */
const MM_PER_PT = 25.4 / 72;
/** Plan points closer than this (mm) are the same point. */
const SAME_MM = 1e-6;
const NO_MESH = "surface without a render mesh";
const UNREAD = "object that couldn't be read";
const NO_IMAGE = "texture image not saved in the file";
const BAD_IMAGE = "texture image the browser couldn't open";
/** The tag (class) objects Rhino hides on their own come in with, shown. */
export const HIDDEN_TAG = "Hidden in Rhino";

/** the id no layout has: an object drawn in page space without one belongs to none */
const NIL_ID = "00000000-0000-0000-0000-000000000000";
/** The layer a new Rhino file draws on, whose objects come in on None. */
const DEFAULT_LAYER = "Default";
/** The colour of a face Rhino would draw black: a light grey, as its default material shades. */
export const RHINO_GREY: Readonly<Rgb> = { r: 0.78, g: 0.78, b: 0.78 };
/** The 16 fields of a rhino3dm Transform, row by row. */
const MATRIX_FIELDS = Array.from({ length: 16 }, (_, i) => `m${Math.floor(i / 4)}${i % 4}`);

/** A colour, 0..1 channels. */
type Rgb = { r: number; g: number; b: number };

/** Where a point of an arc or plane lies: rhino3dm's Plane keeps its axes, which its typings leave out. */
interface PlaneAxes {
  origin: number[];
  xAxis: number[];
  yAxis: number[];
  zAxis: number[];
}

/** A layer as the file gives it: its full path, whether it or a parent is off, its colour and its render material. */
interface LayerRow {
  path: string;
  hidden: boolean;
  colour?: Rgb;
  material: number;
  /** the layer's plot weight in millimetres on paper (0 for the default pen, -1 for not printed) */
  plotWeight: number;
  /** the index of the layer's linetype in the file's table (-1 for none) */
  linetype: number;
  /** the layer's plot colour, which 2D objects on it take when their plot colour comes from the layer */
  plotColour?: Rgb;
  /** whether the layer is locked (its objects can't be picked in Rhino; Rodeo has no lock, so this is logged) */
  locked: boolean;
  /** the layer's own user strings */
  strings: UserString[];
}

/** What the file, or the block instance an object is in, passes to the object. */
interface Ctx {
  /** how many block instances the object is inside */
  depth: number;
  /** the colour the instance gives its objects (a colour from parent) */
  colour?: Rgb;
  /** the render material index the instance gives its objects (a material from parent), -1 for none */
  material: number;
  /** the plot weight the instance gives its objects (a weight from parent), in millimetres */
  weight?: number;
  /** the transform placing the objects, row-major 4 × 4; null for none */
  xf: number[] | null;
  /** whether that transform mirrors them */
  mirror: boolean;
}

/** How a render material shows a part: its colour, how opaque it is, and its image placed by `uvw`. */
interface Look {
  colour?: Rgb;
  /** 0..1, where the material is see-through */
  opacity?: number;
  /** index into the file's textures */
  texture?: number;
  /** the texture's placement, row-major 4 × 4, applied to a render mesh's (u, v), or to the model's (x, y, z) when `projection` says */
  uvw?: number[];
  /**
   * how Rhino lays the image on where it isn't by the render mesh's (u, v): by each corner's place in the
   * model, flat in plan ("wcs"), or across the side of a box the face faces ("wcsBox")
   */
  projection?: "wcs" | "wcsBox";
}

/**
 * One object as it is placed: its name, its tag (its layer's path, or HIDDEN_TAG), its display colour, how
 * its faces look, whether its faces turn over, and the file's groups it is in (a top-level object's only).
 */
interface Item {
  name: string;
  tag: string | undefined;
  colour: Rgb | undefined;
  /** the pen's plot weight in millimetres on paper, when the object has one (its own, its layer's or its block's) */
  weight?: number;
  look: Look;
  /** the mapping the object lays its image by (its default channel), when the file gives one this reader evaluates */
  mapping?: TextureMappingRecord;
  mirror: boolean;
  groups: number[];
  /** the file's object it is, for a top-level object (one a block places has none) */
  source?: string;
  /** the dashed linetype the object comes in with, when it is one (by its layer, its object or its parent) */
  linetype?: RhinoLinetype;
  /** the pen colour on paper the object's plot colour gives it, where its source says a plot colour (2D objects draw in it) */
  pen?: Rgb;
  /** the object's own user strings, which a part shows in Object Info */
  strings?: UserString[];
  /** its layer's user strings, which a part shows in Object Info */
  layerStrings?: UserString[];
}

/** What the objects being read go into: the file's top level, or a block definition's symbol. */
interface Sink {
  parts: MeshPart[];
  shapes: NonNullable<MeshFile["shapes"]>;
  instances: MeshTreeInstance[];
  /** curves and points off the plane z = 0, in the file's units (a flat one stays a shape) */
  lines?: MeshLine[];
  points?: NonNullable<MeshTreeNode["points"]>;
  /** point clouds, each one object */
  clouds?: MeshCloud[];
}

/** The file's state while it is read. */
interface Scan {
  readonly rhino: Rhino;
  readonly file: File3dm;
  /** millimetres per file unit */
  readonly mm: number;
  /** set on a layout's objects, which are drawn flat on the page whatever their height */
  readonly flatPlan: boolean;
  readonly layers: LayerRow[];
  readonly objects: ReturnType<File3dm["objects"]>;
  readonly definitions: ReturnType<File3dm["instanceDefinitions"]>;
  readonly materials: ReturnType<File3dm["materials"]>;
  /** where objects read now go */
  out: Sink;
  /** the blocks as symbols, when the file places any; null to read their objects where they are placed */
  readonly symbols: MeshTree["symbols"] | null;
  /** each block's symbol, by its id and the colour and material its instance gives it; -1 for none */
  readonly made: Map<string, number>;
  /** whether a block's objects take colour or material from their instance, by its id */
  readonly fromParent: Map<string, boolean>;
  readonly skipped: Record<string, number>;
  /** the external files linked blocks take their objects from (not in this file), with the blocks that need each */
  readonly linked: Map<string, string[]>;
  /** what the reader thinned or left out that the counts don't say (a point cloud thinned) */
  readonly notes: string[];
  /** each render material's look, by its index */
  readonly looks: Map<number, Look>;
  /** the images parts show */
  readonly textures: MeshTexture[];
  /** each image's index in `textures` by the path the file saves it under; -1 for one that can't be shown */
  readonly images: Map<string, number>;
  /** the paths of the images saved in the file, by their full path and by their name, lower case */
  readonly embedded: Map<string, string>;
  /** whether any object came in on HIDDEN_TAG */
  hiddenUsed: boolean;
  /** the file's groups a top-level part, 2D shape or block instance is in */
  readonly grouped: Map<object, number[]>;
  /** the annotations read so far whose shapes come in one call after the objects are read (settleAnnotations) */
  annotations: PendingAnnotation[];
  faces: number;
  /** millimetres per page unit: a layout's objects are drawn in the page's units */
  readonly pageMm: number;
  /** each layout's objects and details, by the layout's viewport id */
  readonly pages: Map<string, PageSink>;
  /** the details read so far, which pairs each with its record in the file's chunks (they come in the same order) */
  details: number;
  /** the parts whose faces, or some of them, wait for the caller's mesher */
  readonly unmeshed: Unmeshed[];
  /** the file's bytes, which the hatch records are read from (rhinoHatch.ts) */
  readonly bytes: Uint8Array;
  /** the hatch records (null until a hatch is met), and those a hatch object has already taken */
  hatches: HatchRecord[] | null;
  readonly hatchUsed: Set<HatchRecord>;
  /** the hatch pattern table's entries (null until a hatch is met): each with its index, fill type and lines */
  patterns: HatchPattern[] | null;
  /** the file's linetypes (rhinoLinetype.ts), and the lights read so far */
  readonly linetypes: RhinoLinetype[];
  /** the texture mapping table and the objects' mapping channels (rhinoMapping.ts), null for a file that has none it reads */
  readonly mappings: RhinoMappings | null;
  readonly lights: MeshLight[];
  /** what was read but not drawn, counted by kind (see RhinoMeshFile.logged) */
  readonly logged: Record<string, number>;
}

/** A part made of a brep's faces the file keeps no render mesh for, as `body`, which go in once meshed; `parts` holds it. */
interface Unmeshed {
  readonly body: BrepBody;
  readonly part: MeshPart;
  readonly parts: MeshPart[];
  readonly item: Item;
}

/** What one layout holds: its 2D objects in millimetres on the page, and its details' rectangles. */
interface PageSink {
  readonly sink: Sink;
  readonly details: { readonly box: { x0: number; y0: number; x1: number; y1: number }; readonly index: number; readonly name: string }[];
}

const TOP: Ctx = { depth: 0, material: -1, xf: null, mirror: false };
const NO_GROUPS: number[] = [];
const NO_LAYER: LayerRow = { path: "", hidden: false, material: -1, plotWeight: 0, linetype: -1, locked: false, strings: [] };

/**
 * A Rhino .3dm file: its objects as parts and 2D shapes, in the file's own units and axes (frame.mm says
 * how many millimetres a unit is; z up), or as a tree of them when it places blocks. Breps without a render
 * mesh are meshed by `mesher`, or left out without one. Throws when the bytes aren't a 3DM file or it has too
 * many faces.
 */
export function parse3dm(bytes: Uint8Array, rhino: Rhino, mesher?: BrepMesher): RhinoMeshFile {
  const steps = read3dm(bytes, rhino);
  for (;;) {
    const step = steps.next(mesher);
    if (step.done) return step.value;
  }
}

/**
 * read3dm driven to its end, `mesher` called (to load OpenCascade, say) only when the file has breps that
 * need it. For a caller that shows no progress (the converter).
 */
export async function read3dmAll(bytes: Uint8Array, rhino: Rhino, name: string | null, mesher: () => Promise<BrepMesher>): Promise<RhinoMeshFile> {
  const steps = read3dm(bytes, rhino, name);
  try {
    let reply: BrepMesher | undefined;
    for (;;) {
      const step = steps.next(reply);
      if (step.done) return step.value;
      reply = step.value.meshing?.done === 0 ? await mesher() : undefined;
    }
  } finally {
    steps.return(undefined as never);
  }
}

/**
 * How far read3dm has got: the file's top-level objects read, of how many, and the faces they had; then,
 * for a file with breps saved without a render mesh, how many of them are meshed. The step with
 * `meshing.done` 0 asks for the mesher: the caller passes it to next(), or nothing to leave them out.
 */
export interface Read3dmStep {
  readonly objects: number;
  readonly of: number;
  readonly faces: number;
  readonly meshing?: { readonly done: number; readonly of: number };
}

/** how many objects read3dm reads between the steps it yields */
const STEP_OBJECTS = 256;

/**
 * parse3dm a step at a time, for a caller that shows how far it has got and lets the page draw between
 * steps: it yields once the file is open (none of its objects read yet), then every STEP_OBJECTS
 * objects, and returns what parse3dm does. A caller that stops early calls return(), which frees the file.
 */
export function* read3dm(bytes: Uint8Array, rhino: Rhino, name: string | null = null, slices?: SliceSizes): Generator<Read3dmStep, RhinoMeshFile, BrepMesher | undefined> {
  // a big file is opened a slice at a time, since rhino3dm's memory doesn't hold it whole (`slices` cuts one of any size, for a check)
  const cut = slices || bytes.length >= SLICE_FROM ? openSlices(bytes, rhino, slices) : null;
  if (cut) {
    try {
      return yield* scan(cut.file, rhino, cut.bytes, name, cut);
    } finally {
      cut.close();
    }
  }
  const file = rhino.File3dm.fromByteArray(bytes);
  if (!file) throw new Error(archiveOf(bytes) > 0 ? "the Rhino file is damaged, or not all of it is here" : "it isn't a Rhino 3DM file");
  try {
    return yield* scan(file, rhino, bytes, name);
  } finally {
    free(file);
  }
}

/** Reads every top-level object of an open file, saying how far it has got; one opened in slices gives its objects through `cut`. */
function* scan(file: File3dm, rhino: Rhino, bytes: Uint8Array, name: string | null, cut?: RhinoSlices): Generator<Read3dmStep, RhinoMeshFile, BrepMesher | undefined> {
  const settings = file.settings();
  const mm = mmPerUnit(rhino, settings.modelUnitSystem);
  const pageMm = mmPerUnit(rhino, settings.pageUnitSystem);
  free(settings);
  const objects = cut?.objects ?? file.objects();
  const definitions = file.instanceDefinitions();
  const materials = file.materials();
  const top: Sink = { parts: [], shapes: [], instances: [] };
  const s: Scan = {
    rhino,
    file,
    mm,
    flatPlan: false,
    layers: layerRows(file),
    objects,
    definitions,
    materials,
    out: top,
    symbols: placesBlocks(rhino, cut?.light ?? objects) ? [] : null,
    made: new Map(),
    fromParent: new Map(),
    skipped: {},
    linked: new Map(),
    notes: [],
    looks: new Map(),
    textures: [],
    images: new Map(),
    embedded: embeddedPaths(file),
    hiddenUsed: false,
    grouped: new Map(),
    annotations: [],
    faces: 0,
    pageMm: pageMm > 0 ? pageMm : mm,
    pages: new Map(),
    details: 0,
    unmeshed: [],
    bytes,
    hatches: null,
    hatchUsed: new Set(),
    patterns: null,
    linetypes: readLinetypes(bytes),
    mappings: readMappings(bytes),
    lights: [],
    logged: {},
  };
  for (const l of s.layers) if (l.locked) log(s, "locked layer");
  // tables the reader doesn't read (rhino3dm gives their entries no content for Rodeo to draw), counted so the log says the file has them
  const bitmaps = file.bitmaps().count;
  if (bitmaps) log(s, "bitmap table entry (not read)", bitmaps);
  const plugIns = file.plugInData().count;
  if (plugIns) log(s, "plug-in data entry (not read)", plugIns);
  if (s.layers.some((l) => l.strings.length)) log(s, "layer with user strings", s.layers.filter((l) => l.strings.length).length);
  // the objects are read in the order the file draws them (their display order), the table's for those with none
  const order = drawOrder(objects);
  const of = order.length;
  const blocks = definitions.count;
  try {
    for (let k = 0; k < of; k++) {
      if (k % STEP_OBJECTS === 0) yield { objects: k, of, faces: s.faces };
      const o = objects.get(order[k]);
      try {
        readObject(s, o, TOP, true);
      } finally {
        free(o);
      }
    }
  } finally {
    free(definitions);
  }
  // rhino3dm says nothing of an object it couldn't read, so what the file holds is counted against what it gave
  const lost = (objectsIn(s.bytes) ?? 0) - of;
  if (lost > 0) s.skipped[UNREAD] = (s.skipped[UNREAD] ?? 0) + lost;
  settleAnnotations(s, s.annotations);
  // the breps the file keeps no render mesh for, once the caller has given a mesher, one at a time
  if (s.unmeshed.length) {
    const mesher = yield { objects: of, of, faces: s.faces, meshing: { done: 0, of: s.unmeshed.length } };
    for (let i = 0; i < s.unmeshed.length; i++) {
      if (i > 0) yield { objects: of, of, faces: s.faces, meshing: { done: i, of: s.unmeshed.length } };
      fillUnmeshed(s, s.unmeshed[i], mesher);
    }
  }
  // the layouts, details and views, read from the file's own records (rhinoPages.ts)
  const chunks = readRhinoPages(bytes, s.details > 0);
  // the model's linetype display scale is read but not applied: every public file has 1, and which dashes Rhino scales by
  // it (printed ones shown in model views, or model-distance ones) is not settled (docs/formats/3dm.md, Open questions)
  const scale = chunks?.linetypeScale ?? 1;
  if (scale !== 1 && s.linetypes.some((lt) => lt.segments.some((seg) => !seg.line))) s.notes.push(`linetype display scale ${scale} not applied: dashes are drawn at scale 1`);
  const pages = pagesOf(s, chunks, name);
  // a file that draws nothing but keeps blocks says so
  const drawn = top.parts.length + top.shapes.length + top.instances.length + (top.lines?.length ?? 0) + (top.points?.length ?? 0) + (top.clouds?.length ?? 0) + s.lights.length + pages.length;
  if (!drawn && blocks > 0) s.skipped["block not placed"] = blocks;
  const named = (chunks?.named ?? []).flatMap((v) => (v.camera ? [meshView(s, v.name, v.camera)] : []));
  const model = (chunks?.views ?? []).flatMap((v) => (v.kind === "model" && v.camera ? [meshView(s, v.name, v.camera)] : []));
  return {
    parts: [],
    skipped: s.skipped,
    frame: { mm, yUp: false },
    tree: { symbols: s.symbols ?? [], top: groupedTop(s, top, groupNames(file)) },
    ...(s.textures.length ? { textures: s.textures } : {}),
    ...(hiddenTagsOf(s).length ? { hiddenTags: hiddenTagsOf(s) } : {}),
    tags: tagsOf(s),
    ...(pages.length ? { pages } : {}),
    ...(named.length || model.length ? { views: { named, model } } : {}),
    ...(s.linked.size || s.notes.length ? { warnings: [...linkedWarnings(s.linked), ...s.notes] } : {}),
    ...(s.linetypes.length ? { linetypes: s.linetypes } : {}),
    ...(s.lights.length ? { lights: s.lights } : {}),
    ...(Object.keys(s.logged).length ? { logged: s.logged } : {}),
    info: { ...infoOf(file, bytes), ...(chunks?.namedPlanes.length ? { namedPlanes: chunks.namedPlanes } : {}) },
  };
}

/** One warning per external file a linked block needs: its blocks come in empty without it. */
/** The warnings for the linked blocks (rhino.wasm's operation 64), or linkedWarningsTs's where no module is in use. */
export function linkedWarnings(linked: Map<string, string[]>): string[] {
  const got = wasm.call(64, [[...linked].map(([file, names]) => [file, [...names]])]);
  return got === NO_WASM ? linkedWarningsTs(linked) : (got as string[]);
}

/** linkedWarnings in TypeScript (the module's operation 64 is the same steps, rust/src/small.rs). */
export function linkedWarningsTs(linked: Map<string, string[]>): string[] {
  return [...linked].map(([file, names]) => {
    const list = [...new Set(names)].join(", ");
    return `linked ${names.length === 1 ? "block" : "blocks"} ${list} take${names.length === 1 ? "s" : ""} their objects from "${file}", which is not in this file, so ${names.length === 1 ? "it comes" : "they come"} in empty`;
  });
}

/**
 * The file's layouts in page order, each with its paper, its 2D objects and its details. A layout is
 * known by its viewport id in three places, any one of which is enough, so a reader that misses it (a
 * newer Rhino's records, a view rhino3dm can't give) doesn't lose it: rhino3dm's list of views, which
 * names it; the file's own view records, which give its paper (a layout without one is as big as what
 * is drawn on it) and page number; and the objects drawn on its page. The details' cameras come from
 * the file's records, paired with the details by their order.
 */
function pagesOf(s: Scan, chunks: RhinoPages | null, fileName: string | null): MeshPage[] {
  const names = new Map<string, string>();
  const add = (id: string, name: string): void => {
    if (id !== NIL_ID && !names.get(id)) names.set(id, name);
  };
  try {
    // the view table and its views belong to the file, which frees them
    const views = s.file.views();
    for (let i = 0; i < views.count; i++) {
      try {
        const v = views.get(i);
        const vp = v.getViewport();
        const id = String(vp.id);
        // the view itself is the table's (deleting it crashes rhino3dm); its viewport is a copy
        free(vp);
        add(id, v.name);
      } catch {
        // a view rhino3dm can't give: the file's records may still have it
      }
    }
  } catch {
    // views rhino3dm can't list: the file's records and the pages' objects still give the layouts
  }
  for (const r of chunks?.views ?? []) if (r.kind === "page" && r.id) add(r.id, r.name);
  for (const id of s.pages.keys()) add(id, "");
  const out: { page: MeshPage; number: number; order: number }[] = [];
  [...names].forEach(([id, name], i) => {
    const record = chunks?.views.find((x) => x.id === id);
    const held = s.pages.get(id);
    if (record?.kind !== "page" && !held) return;
    const sink = held ?? { sink: { parts: [], shapes: [], instances: [] }, details: [] };
    const paper = record?.page ?? extentOf(sink);
    const details = sink.details.map((d) => {
      const cam = chunks && chunks.details.length === s.details ? chunks.details[d.index]?.view.camera : null;
      return { name: d.name || chunks?.details[d.index]?.view.name || "", box: d.box, view: cam ? meshView(s, d.name, cam) : null };
    });
    out.push({ page: { name: name || record?.name || `Layout ${out.length + 1}`, width: paper.width, height: paper.height, shapes: sink.sink.shapes, details }, number: record?.page?.number ?? i, order: i });
  });
  const pages = out.sort((a, b) => a.number - b.number || a.order - b.order).map((p) => p.page);
  if (!pages.some((p) => p.shapes.some((x) => x.shape.kind === "text" && x.shape.text.includes("%<")))) return pages;
  // the page's text fields (a title block's project, date, sheet number) as Rhino shows them today (rhinoFields.ts)
  const documentText = documentTextOf(s.file);
  const now = new Date();
  // every page's fields go to the module in one call (fillFieldsAll), then each is put back in its shape's place
  const jobs: { text: string; ctx: FieldContext }[] = [];
  const where: [number, number][] = [];
  const shapesOf = pages.map((page) => [...page.shapes]);
  pages.forEach((page, i) => {
    const ctx: FieldContext = { documentText, pageName: page.name, pageNumber: i + 1, pages: pages.length, pageWidth: page.width, pageHeight: page.height, fileName, now };
    page.shapes.forEach((x, j) => {
      if (x.shape.kind === "text" && x.shape.text.includes("%<")) {
        jobs.push({ text: x.shape.text, ctx });
        where.push([i, j]);
      }
    });
  });
  const filled = fillFieldsAll(jobs);
  jobs.forEach((_, k) => {
    const [i, j] = where[k];
    const x = shapesOf[i][j];
    shapesOf[i][j] = { ...x, shape: { ...x.shape, text: filled[k] } } as typeof x;
  });
  return pages.map((page, i) => ({ ...page, shapes: shapesOf[i] }));
}

/** The file's document user text (Rhino's DocumentText), by key; Rhino's own settings strings (a key starting ".") left out. */
function documentTextOf(file: File3dm): Map<string, string> {
  const out = new Map<string, string>();
  try {
    // the table belongs to the file, which frees it
    const table = file.strings();
    for (let i = 0; i < table.count; i++) {
      const kv = table.get(i) as unknown;
      if (Array.isArray(kv) && typeof kv[0] === "string" && typeof kv[1] === "string" && !kv[0].startsWith(".")) out.set(kv[0], kv[1]);
    }
  } catch {
    // a file whose strings can't be read: its fields show as Rhino shows unknown ones
  }
  return out;
}

/** A layout's paper when the file gives none: what is drawn on it, from the page's corner, with a margin. */
function extentOf(p: PageSink): { width: number; height: number } {
  let x = 0;
  let y = 0;
  const grow = (pt: Pt): void => {
    x = Math.max(x, pt.x);
    y = Math.max(y, pt.y);
  };
  for (const d of p.details) grow({ x: d.box.x1, y: d.box.y1 });
  for (const { shape } of p.sink.shapes) if ("at" in shape) grow(shape.at as Pt);
  return { width: x > 0 ? x * 1.05 : 297, height: y > 0 ? y * 1.05 : 210 };
}

/** A camera of the file's, in millimetres. */
function meshView(s: Scan, name: string, c: RhinoCamera): MeshView {
  const mm = (v: readonly number[]): [number, number, number] => [v[0] * s.mm, v[1] * s.mm, v[2] * s.mm];
  const f = c.frustum;
  return {
    name,
    projection: c.projection,
    location: mm(c.location),
    direction: c.direction,
    up: c.up,
    right: c.right,
    frustum: { left: f.left * s.mm, right: f.right * s.mm, bottom: f.bottom * s.mm, top: f.top * s.mm, near: f.near * s.mm },
    target: c.target ? mm(c.target) : null,
  };
}

/**
 * An object in a layout's page space: a detail's rectangle, or a 2D object of the page, in the page's
 * units. A block placed on the page (a title block) is drawn there as its objects.
 */
function readPageObject(s: Scan, attrs: ObjectAttributes, geo: GeometryBase, item: Item, ctx: Ctx, material: number): void {
  const id = String(attrs.viewportId);
  let page = s.pages.get(id);
  if (!page) {
    page = { sink: { parts: [], shapes: [], instances: [] }, details: [] };
    s.pages.set(id, page);
  }
  if (geo.objectType === s.rhino.ObjectType.Detail) {
    // a detail is a bare GeometryBase in rhino3dm, whose box is its rectangle on the page (its no-argument overload)
    const bb = (geo as unknown as { getBoundingBox(): { min: number[]; max: number[] } }).getBoundingBox();
    const [lo, hi] = [bb.min, bb.max];
    free(bb);
    page.details.push({ box: { x0: lo[0] * s.pageMm, y0: lo[1] * s.pageMm, x1: hi[0] * s.pageMm, y1: hi[1] * s.pageMm }, index: s.details++, name: attrs.name });
    return;
  }
  // the page's objects are read as the model's are, in the page's units and into the page
  const ps: Scan = { ...s, mm: s.pageMm, out: page.sink, flatPlan: true };
  const pageItem: Item = { ...item, groups: NO_GROUPS };
  delete pageItem.source;
  if (geo instanceof s.rhino.InstanceReference) readBlock(ps, geo, ctx, item.colour, material, item.weight);
  else readGeometry(ps, geo, pageItem);
  if (ps.hiddenUsed) s.hiddenUsed = true;
}

/** The layers that are off, each a class that comes in hidden, objects on it or not. */
function hiddenTagsOf(s: Scan): string[] {
  return s.layers.flatMap((l) => (l.hidden && l.path ? [l.path] : []));
}

/** Every layer, in the file's order, in its colour; then the class objects hidden in Rhino come in on, where any do, in Rhino's default black. */
function tagsOf(s: Scan): NonNullable<MeshFile["tags"]> {
  const tags: NonNullable<MeshFile["tags"]> = s.layers.flatMap((l) => (l.path ? [{ name: l.path, ...(l.colour ? { color: l.colour } : {}) }] : []));
  if (s.hiddenUsed) tags.push({ name: HIDDEN_TAG, color: { r: 0, g: 0, b: 0 } });
  return tags;
}

/** The file's group names, by index. */
function groupNames(file: File3dm): string[] {
  const table = file.groups();
  const out: string[] = [];
  for (let i = 0; i < table.count; i++) {
    const g = table.get(i);
    try {
      out.push(g.name ?? "");
    } finally {
      free(g);
    }
  }
  return out;
}

/** A top-level item: a part, a 2D shape or a block placed. */
type Entry =
  | { kind: "part"; v: MeshPart }
  | { kind: "shape"; v: NonNullable<MeshFile["shapes"]>[number] }
  | { kind: "instance"; v: MeshTreeInstance }
  | { kind: "line"; v: MeshLine }
  | { kind: "point"; v: NonNullable<MeshTreeNode["points"]>[number] }
  | { kind: "cloud"; v: MeshCloud };

/** One of the file's groups while the top level is made: what it holds, in the order it comes. */
interface Holder {
  group: number;
  items: number;
  inner: Map<number, Holder>;
  order: (Entry | Holder)[];
}

/**
 * The top level with the file's groups made groups: each item inside the groups it is in, the larger
 * holding the smaller (groups with the same members are one), in the order their first items come; a
 * group of one item is that item.
 */
function groupedTop(s: Scan, sink: Sink, names: readonly string[]): MeshTreeNode {
  const entries: Entry[] = [
    ...sink.parts.map((v): Entry => ({ kind: "part", v })),
    ...sink.shapes.map((v): Entry => ({ kind: "shape", v })),
    ...sink.instances.map((v): Entry => ({ kind: "instance", v })),
    ...(sink.lines ?? []).map((v): Entry => ({ kind: "line", v })),
    ...(sink.points ?? []).map((v): Entry => ({ kind: "point", v })),
    ...(sink.clouds ?? []).map((v): Entry => ({ kind: "cloud", v })),
  ];
  // each group's members, and one group for each set of members
  const members = new Map<number, number[]>();
  entries.forEach((e, k) => {
    for (const g of s.grouped.get(e.v) ?? NO_GROUPS) {
      const list = members.get(g) ?? [];
      if (list.at(-1) !== k) list.push(k);
      members.set(g, list);
    }
  });
  const bySet = new Map<string, number>();
  const same = new Map<number, number>();
  for (const [g, list] of [...members].sort((a, b) => a[0] - b[0])) {
    const key = list.join(",");
    const first = bySet.get(key);
    if (first === undefined) bySet.set(key, g);
    same.set(g, first ?? g);
  }
  const root: Holder = { group: -1, items: 0, inner: new Map(), order: [] };
  for (const e of entries) {
    // outermost first: the larger group, then the later one
    const chain = [...new Set((s.grouped.get(e.v) ?? NO_GROUPS).map((g) => same.get(g) ?? g))].sort(
      (a, b) => members.get(b)!.length - members.get(a)!.length || b - a,
    );
    let at = root;
    for (const g of chain) {
      let next = at.inner.get(g);
      if (!next) {
        next = { group: g, items: 0, inner: new Map(), order: [] };
        at.inner.set(g, next);
        at.order.push(next);
      }
      at = next;
    }
    at.items++;
    at.order.push(e);
  }
  const fill = (h: Holder, into: MeshTreeNode): void => {
    for (const x of h.order) {
      if ("kind" in x) {
        if (x.kind === "part") into.parts.push(x.v);
        else if (x.kind === "shape") (into.shapes ??= []).push(x.v);
        else if (x.kind === "line") (into.lines ??= []).push(x.v);
        else if (x.kind === "point") (into.points ??= []).push(x.v);
        else if (x.kind === "cloud") (into.clouds ??= []).push(x.v);
        else into.instances.push(x.v);
        continue;
      }
      // a group of one item is that item
      if (x.items === 1 && x.inner.size === 0) {
        fill(x, into);
        continue;
      }
      const g: MeshTreeGroup = { name: names[x.group] ?? "", parts: [], groups: [], instances: [] };
      fill(x, g);
      into.groups.push(g);
    }
  };
  const top: MeshTreeNode = { parts: [], groups: [], instances: [] };
  fill(root, top);
  return top;
}

/** Whether a top-level object of the file places a block. */
function placesBlocks(rhino: Rhino, objects: ReturnType<File3dm["objects"]>): boolean {
  for (let i = 0; i < objects.count; i++) {
    const o = objects.get(i);
    const attrs = o.attributes();
    const geo = o.geometry();
    try {
      if (geo instanceof rhino.InstanceReference && !attrs.isInstanceDefinitionObject) return true;
    } finally {
      free(geo);
      free(attrs);
      free(o);
    }
  }
  return false;
}

/** Millimetres per unit of each unit system a file may keep; None, custom and unset are taken as millimetres. */
/**
 * The millimetres in one unit (rhino.wasm's operation 65, given the UnitSystem values in the switch's order), or
 * mmPerUnitTs's where no module is in use.
 */
export function mmPerUnit(rhino: Rhino, units: UnitSystem): number {
  const u = rhino.UnitSystem;
  const got = wasm.call(65, [
    units,
    u.Angstroms, u.Nanometers, u.Microns, u.Millimeters, u.Centimeters, u.Decimeters, u.Meters, u.Dekameters,
    u.Hectometers, u.Kilometers, u.Megameters, u.Gigameters, u.Microinches, u.Mils, u.Inches, u.Feet, u.Yards, u.Miles,
    u.PrinterPoints, u.PrinterPicas, u.NauticalMiles, u.AstronomicalUnits, u.LightYears, u.Parsecs,
  ]);
  return got === NO_WASM ? mmPerUnitTs(rhino, units) : (got as number);
}

/** mmPerUnit in TypeScript (the module's operation 65 is the same steps, rust/src/small.rs). */
export function mmPerUnitTs(rhino: Rhino, units: UnitSystem): number {
  const u = rhino.UnitSystem;
  switch (units) {
    case u.Angstroms:
      return 1e-7;
    case u.Nanometers:
      return 1e-6;
    case u.Microns:
      return 1e-3;
    case u.Millimeters:
      return 1;
    case u.Centimeters:
      return 10;
    case u.Decimeters:
      return 100;
    case u.Meters:
      return 1000;
    case u.Dekameters:
      return 1e4;
    case u.Hectometers:
      return 1e5;
    case u.Kilometers:
      return 1e6;
    case u.Megameters:
      return 1e9;
    case u.Gigameters:
      return 1e12;
    case u.Microinches:
      return 2.54e-5;
    case u.Mils:
      return 0.0254;
    case u.Inches:
      return 25.4;
    case u.Feet:
      return 304.8;
    case u.Yards:
      return 914.4;
    case u.Miles:
      return 1609344;
    case u.PrinterPoints:
      return 25.4 / 72;
    case u.PrinterPicas:
      return 25.4 / 6;
    case u.NauticalMiles:
      return 1852000;
    case u.AstronomicalUnits:
      return 1.495978707e11 * 1000;
    case u.LightYears:
      return 9.4607304725808e15 * 1000;
    case u.Parsecs:
      return 3.0856775814913673e16 * 1000;
    default:
      return 1;
  }
}

/** Every layer of the file, by index, with its full path, whether it is off (or a parent is), and its colour and material. */
function layerRows(file: File3dm): LayerRow[] {
  const table = file.layers();
  const raw: { id: string; parent: string; path: string; visible: boolean; colour?: Rgb; material: number; plotWeight: number; linetype: number; plotColour?: Rgb; locked: boolean; strings: UserString[] }[] = [];
  try {
    for (let i = 0; i < table.count; i++) {
      const l = table.get(i);
      try {
        raw.push({
          id: l.id,
          parent: l.parentLayerId,
          path: l.fullPath,
          visible: l.visible,
          colour: rgbOf(l.color),
          material: l.renderMaterialIndex,
          plotWeight: l.plotWeight,
          linetype: l.linetypeIndex,
          plotColour: rgbOf(l.plotColor),
          locked: l.locked,
          strings: userStringsOf(l).strings,
        });
      } finally {
        free(l);
      }
    }
  } finally {
  }
  const byId = new Map(raw.map((r, i): [string, number] => [r.id, i]));
  return raw.map((r, i): LayerRow => {
    // a layer is off when it or any parent is
    let hidden = false;
    let at: number | undefined = i;
    for (let hops = 0; at !== undefined && hops <= raw.length; hops++) {
      if (!raw[at].visible) {
        hidden = true;
        break;
      }
      at = byId.get(raw[at].parent);
    }
    // Rhino's own Default layer is the class Rodeo's Rhino look shows as Default, None, unless it is off
    const path = r.path === DEFAULT_LAYER && !hidden ? "" : r.path;
    return {
      path,
      hidden,
      ...(r.colour ? { colour: r.colour } : {}),
      material: r.material,
      plotWeight: r.plotWeight,
      linetype: r.linetype,
      ...(r.plotColour ? { plotColour: r.plotColour } : {}),
      locked: r.locked,
      strings: r.strings,
    };
  });
}

/** One object (a top-level one, or one held by a block instance placed by `ctx`) read into parts and shapes, unless it is hidden. */
function readObject(s: Scan, o: File3dmObject, ctx: Ctx, top: boolean): void {
  const { rhino } = s;
  const attrs = o.attributes();
  // a block's objects are drawn through their instances, not on their own
  if (top && attrs.isInstanceDefinitionObject) {
    free(attrs);
    return;
  }
  const geo = o.geometry();
  try {
    if (!geo) return count(s, UNREAD);
    const row = s.layers[attrs.layerIndex] ?? NO_LAYER;
    // an object on a layer that is off comes in on its layer's class, hidden; one hidden on its own comes in shown
    const hiddenOwn = !attrs.visible || attrs.mode === rhino.ObjectMode.Hidden;
    const tag = hiddenOwn && !row.hidden ? HIDDEN_TAG : row.path || undefined;
    if (tag === HIDDEN_TAG) {
      s.hiddenUsed = true;
      log(s, "hidden object");
    }
    if (attrs.mode === rhino.ObjectMode.Locked) log(s, "locked object");
    if (enumValue(attrs.objectDecoration) !== 0) log(s, "object with arrowheads");
    const colour = colourOf(s, attrs, row, ctx);
    const material = materialOf(s, attrs, row, ctx);
    const weight = weightOf(s, attrs, row, ctx);
    const pen = penOf(s, attrs, row);
    const own = userStringsOf(attrs);
    if (own.internal) log(s, "internal user string (not shown)", own.internal);
    const extra: Pick<Item, "pen" | "strings" | "layerStrings"> = {
      ...(pen ? { pen } : {}),
      ...(own.strings.length ? { strings: own.strings } : {}),
      ...(row.strings.length ? { layerStrings: row.strings } : {}),
    };
    // a layout's objects and details go on its page, not into the model
    if (top && ctx.depth === 0 && attrs.activeSpace === rhino.ActiveSpace.PageSpace) {
      return readPageObject(s, attrs, geo, { name: attrs.name, tag, colour, look: lookOf(s, material, colour), mirror: false, groups: NO_GROUPS, ...(weight !== undefined ? { weight } : {}), ...extra }, ctx, material);
    }
    const groups = top && ctx.depth === 0 ? ((attrs.getGroupList() as unknown as number[] | null) ?? NO_GROUPS) : NO_GROUPS;
    const source = top && ctx.depth === 0 ? attrs.id : undefined;
    if (geo instanceof rhino.InstanceReference) {
      if (s.symbols) placeBlock(s, geo, ctx, colour, material, attrs.name, tag, groups, source);
      else readBlock(s, geo, ctx, colour, material, weight);
      return;
    }
    const linetype = linetypeOf(s, attrs);
    const mapping = mappingOf(s, attrs, ctx);
    const item: Item = {
      name: attrs.name,
      tag,
      colour,
      look: lookOf(s, material, colour),
      mirror: ctx.mirror,
      groups,
      ...(source ? { source } : {}),
      ...(weight !== undefined ? { weight } : {}),
      ...(linetype ? { linetype } : {}),
      ...(mapping ? { mapping } : {}),
      ...extra,
    };
    // a block's geometry is copied and moved, so the file's own copy stays as it is
    const g = ctx.xf ? placed(s, geo, ctx.xf) : geo;
    try {
      readGeometry(s, g, item);
    } finally {
      if (g !== geo) free(g);
    }
  } finally {
    free(geo);
    free(attrs);
  }
}

/** A block instance's definition's objects, placed through the instance's transform, no deeper than MAX_NEST. */
function readBlock(s: Scan, ref: InstanceReference, ctx: Ctx, colour: Rgb | undefined, material: number, weight: number | undefined): void {
  if (ctx.depth >= MAX_NEST) {
    count(s, "nested block");
    return;
  }
  const def = s.definitions.findId(ref.parentIdefId);
  if (!def) return;
  try {
    const own = matrixOf(ref.xform);
    const xf = compose(ctx.xf, own);
    const child: Ctx = { depth: ctx.depth + 1, colour, material, xf, mirror: ctx.mirror !== (det(xf) < 0), ...(weight !== undefined ? { weight } : {}) };
    // the ids are the definition's own objects, which the file also keeps in its object table
    const ids = def.getObjectIds() as unknown as string[];
    for (const id of ids) {
      const o = s.objects.findId(id);
      if (!o) continue;
      try {
        readObject(s, o, child, false);
      } finally {
        free(o);
      }
    }
  } finally {
    free(def);
  }
}

/**
 * A block instance as an instance of its definition's symbol, by its transform, named unless its name only
 * repeats its block's; no deeper than MAX_NEST.
 */
function placeBlock(
  s: Scan,
  ref: InstanceReference,
  ctx: Ctx,
  colour: Rgb | undefined,
  material: number,
  name: string,
  tag: string | undefined,
  groups: number[],
  source?: string,
): void {
  if (ctx.depth >= MAX_NEST) return count(s, "nested block");
  const def = s.definitions.findId(ref.parentIdefId);
  if (!def) return;
  try {
    const k = symbolOf(s, def, ctx.depth + 1, colour, material);
    if (k < 0) return;
    const own = name && name !== def.name ? { name } : {};
    const instance: MeshTreeInstance = { symbol: k, matrix: placementOf(matrixOf(ref.xform)), ...own, ...(tag ? { tag } : {}), ...(source ? { source } : {}) };
    s.out.instances.push(instance);
    if (groups.length) s.grouped.set(instance, groups);
  } finally {
    free(def);
  }
}

/** A rhino3dm enum value as its number: its embind enum object carries it as `value`. */
export function enumValue(e: unknown): number {
  const v = (e as { value?: unknown } | null)?.value;
  return typeof v === "number" ? v : Number(e);
}

/**
 * The external file a block definition takes its objects from, when this file doesn't keep them: the
 * definition's source archive, for a linked update type (`linkedTypes`) with no objects in the file; null for
 * any other definition, or one with a blank source name.
 */
/** The linked source archive's name (rhino.wasm's operation 63), or linkedSourceOfTs's where no module is in use. */
export function linkedSourceOf(updateType: number, linkedTypes: readonly number[], sourceArchive: string, objectCount: number): string | null {
  const got = wasm.call(63, [updateType, [...linkedTypes], sourceArchive, objectCount]);
  return got === NO_WASM ? linkedSourceOfTs(updateType, linkedTypes, sourceArchive, objectCount) : (got as string | null);
}

/** linkedSourceOf in TypeScript (the module's operation 63 is the same steps, rust/src/small.rs). */
export function linkedSourceOfTs(updateType: number, linkedTypes: readonly number[], sourceArchive: string, objectCount: number): string | null {
  if (objectCount > 0 || !linkedTypes.includes(updateType)) return null;
  return sourceArchive.trim() || null;
}

/**
 * A block definition's symbol, its objects read in its own frame the first time an instance at `depth`
 * places it (a symbol per colour and material its instances give it when its objects take them); -1 when
 * it holds nothing that comes in, or is placed inside itself.
 */
function symbolOf(s: Scan, def: InstanceDefinition, depth: number, colour: Rgb | undefined, material: number): number {
  const ids = def.getObjectIds() as unknown as string[];
  const fromParent = takesParent(s, def.id, ids);
  const key = fromParent ? `${def.id}\n${colour ? hexOf(colour) : ""}\n${material}` : def.id;
  const known = s.made.get(key);
  if (known !== undefined) return known;
  s.made.set(key, -1);
  const outer = s.out;
  const content: Sink = { parts: [], shapes: [], instances: [] };
  s.out = content;
  // the block's own annotations are settled before its emptiness is judged below (the file's are settled after the walk)
  const outerPending = s.annotations;
  s.annotations = [];
  try {
    const child: Ctx = { depth, colour, material, xf: null, mirror: false };
    for (const id of ids) {
      const o = s.objects.findId(id);
      if (!o) continue;
      try {
        readObject(s, o, child, false);
      } finally {
        free(o);
      }
    }
  } finally {
    s.out = outer;
  }
  settleAnnotations(s, s.annotations);
  s.annotations = outerPending;
  // a linked definition with no objects here comes in as an empty symbol, and the file it needs is named
  const external = linkedSourceOf(enumValue(def.updateType), [enumValue(s.rhino.InstanceDefinitionUpdateType.LinkedAndEmbedded), enumValue(s.rhino.InstanceDefinitionUpdateType.Linked)], def.sourceArchive, ids.length);
  // a block's point clouds come in as its points (a symbol's contents aren't drawn as point-cloud objects yet)
  const points = [...(content.points ?? []), ...cloudLoci(content.clouds ?? [])];
  const held = content.parts.length || content.shapes.length || content.instances.length || content.lines?.length || points.length;
  if (!held && external === null) return -1;
  const name = def.name || "Block";
  if (external !== null) s.linked.set(external, [...(s.linked.get(external) ?? []), name]);
  s.symbols!.push({
    name: fromParent && colour ? `${name} (${hexOf(colour)})` : name,
    content: {
      parts: content.parts,
      groups: [],
      instances: content.instances,
      ...(content.shapes.length ? { shapes: content.shapes } : {}),
      ...(content.lines?.length ? { lines: content.lines } : {}),
      ...(points.length ? { points } : {}),
    },
    source: def.id,
  });
  s.made.set(key, s.symbols!.length - 1);
  return s.symbols!.length - 1;
}

/** Whether any of a block's objects takes its colour or material from the instance placing it. */
function takesParent(s: Scan, id: string, ids: readonly string[]): boolean {
  let v = s.fromParent.get(id);
  if (v === undefined) {
    v = false;
    for (const oid of ids) {
      const o = s.objects.findId(oid);
      if (!o) continue;
      const a = o.attributes();
      try {
        v = a.colorSource === s.rhino.ObjectColorSource.ColorFromParent || a.materialSource === s.rhino.ObjectMaterialSource.MaterialFromParent;
      } finally {
        free(a);
        free(o);
      }
      if (v) break;
    }
    s.fromParent.set(id, v);
  }
  return v;
}

/** "#rrggbb" of a colour. */
function hexOf(c: Rgb): string {
  return "#" + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

/** The geometry copied and moved by `xf`, so the file's own is not changed. */
function placed(s: Scan, geo: GeometryBase, xf: number[]): GeometryBase {
  const copy = geo.duplicate();
  const t = transformOf(s.rhino, xf);
  try {
    copy.transform(t);
  } finally {
    free(t);
  }
  return copy;
}

/** Reads one object's geometry by its kind; kinds with no 2D or 3D form are counted. */
function readGeometry(s: Scan, g: GeometryBase, item: Item): void {
  const r = s.rhino;
  if (g instanceof r.Mesh) return readMesh(s, g, item);
  if (g instanceof r.Brep) return readBrep(s, g, item);
  if (g instanceof r.Extrusion) return readExtrusion(s, g, item);
  if (g instanceof r.SubD) return readSubD(s, g, item);
  if (g instanceof r.Curve) return readCurve(s, g, item);
  if (g instanceof r.TextDot) return readDot(s, g, item);
  if (g instanceof r.Point) return readPoint(s, g, item);
  if (g instanceof r.Text) return readText(s, g, item);
  if (g instanceof r.Surface) return readSurface(s, g, item);
  if (g instanceof r.Hatch) return readHatch(s, g, item);
  if (g instanceof r.Light) return readLight(s, g, item);
  if (g instanceof r.PointCloud) return readPointCloud(s, g, item);
  if (readAnnotated(s, g, item)) return;
  if (g instanceof r.AnnotationBase) return count(s, "annotation");
  count(s, "other object");
}

/** The most points one point cloud brings in (the point-cloud object's limit); a bigger one keeps every n-th point. */
export const MAX_CLOUD_POINTS = CLOUD_POINTS_MAX;

/** A height below this, in the file's units, counts as lying in the plane z = 0. */
const FLAT_UNITS = 1e-9;

/**
 * A curve in plan, or, when any of its points is off the plane z = 0, a line in 3D (the tree's lines, in the
 * file's units, so the curve keeps its height). A layout's objects are always flat.
 */
function readCurve(s: Scan, c: Curve, item: Item): void {
  if (!s.flatPlan) {
    const pts = spatialPoints(s, c);
    if (pts.some((p) => Math.abs(p[2] ?? 0) > FLAT_UNITS)) {
      const closed = c.isClosed && pts.length > 1 && pts[0].every((v, i) => Math.abs(v - pts[pts.length - 1][i]) < FLAT_UNITS);
      // its pen colour, weight and dashes as a 2D curve takes them
      const colour = item.pen ?? item.colour;
      const line: MeshLine = {
        points: (closed ? pts.slice(0, -1) : pts).flat(),
        closed: c.isClosed,
        ...(item.tag ? { tag: item.tag } : {}),
        ...(colour ? { color: colour } : {}),
        ...(item.weight !== undefined ? { weight: item.weight } : {}),
      };
      if (item.linetype) lineTypeOn(s, line, item.linetype);
      (s.out.lines ??= []).push(line);
      if (item.groups.length) s.grouped.set(line, item.groups);
      return;
    }
  }
  const shape = curveShape(s, c);
  const entry = pushShape(s, shape, item, undefined, outlineFill(shape), item.weight);
  if (entry && item.linetype) lineTypeOn(s, entry, item.linetype);
}

/** A curve's points as x, y, z in the file's units: its ends or vertices, or its samples when it is no polyline. */
function spatialPoints(s: Scan, c: Curve): number[][] {
  const r = s.rhino;
  if (c instanceof r.LineCurve) return [c.pointAtStart, c.pointAtEnd];
  if (c instanceof r.PolylineCurve) {
    const pts: number[][] = [];
    for (let i = 0; i < c.pointCount; i++) pts.push(c.point(i));
    return pts;
  }
  if (c.isPolyline()) {
    const pl = c.tryGetPolyline() as Polyline | null;
    if (pl) {
      try {
        const pts: number[][] = [];
        for (let i = 0; i < pl.count; i++) pts.push(pl.get(i));
        return pts;
      } finally {
        free(pl);
      }
    }
  }
  return sampledPoints(s, c);
}

/**
 * A curve that is no line or polyline as points along it. A joined curve is its pieces' points in turn, so the corners
 * between them are kept, and an arc has a point every 4 degrees at most.
 */
function sampledPoints(s: Scan, c: Curve): number[][] {
  const r = s.rhino;
  if (c instanceof r.PolyCurve && c.segmentCount > 1 && !c.hasGap) {
    const pts: number[][] = [];
    for (let i = 0; i < c.segmentCount; i++) {
      const piece = c.segmentCurve(i);
      if (!piece) return evenPoints(c, CURVE_SAMPLES);
      const own = spatialPoints(s, piece);
      free(piece);
      for (let k = i ? 1 : 0; k < own.length; k++) pts.push(own[k]);
    }
    return pts;
  }
  const arc = c.isArc() ? (c.tryGetArc() as Arc | null) : null;
  if (!arc) return evenPoints(c, CURVE_SAMPLES);
  const steps = Math.max(2, Math.ceil(Math.abs(arc.angleDegrees) / ARC_STEP));
  free(arc);
  return evenPoints(c, steps);
}

function evenPoints(c: Curve, steps: number): number[][] {
  const [t0, t1] = c.domain;
  const pts: number[][] = [];
  for (let i = 0; i <= steps; i++) pts.push(c.pointAt(t0 + ((t1 - t0) * i) / steps));
  return pts;
}

/**
 * A point cloud as one cloud of the tree, in the file's units, with its points' colours when it has them, on its
 * layer's class. rhino3dm gives no per-point hidden flags here, so a cloud with any hidden point is left out and
 * counted, not read whole.
 */
function readPointCloud(s: Scan, pc: PointCloud, item: Item): void {
  if (pc.containsHiddenFlags && pc.hiddenPointCount > 0) return count(s, "point cloud");
  const pts = pc.getPoints() as unknown as number[][];
  if (!pts.length) return count(s, "empty point cloud");
  const stride = cloudStride(pts.length, MAX_CLOUD_POINTS);
  if (stride > 1) s.notes.push(`kept 1 in ${stride} of a point cloud's ${pts.length.toLocaleString("en")} points`);
  const colours = pc.containsColors ? (pc.getColors() as { r: number; g: number; b: number }[]) : null;
  const n = Math.ceil(pts.length / stride);
  const xyz = new Float64Array(n * 3);
  const rgb = colours && colours.length === pts.length ? new Uint8Array(n * 3) : undefined;
  for (let i = 0, k = 0; i < pts.length; i += stride, k += 3) {
    const p = pts[i];
    xyz[k] = p[0];
    xyz[k + 1] = p[1];
    xyz[k + 2] = p[2] ?? 0;
    if (rgb) {
      const c = colours![i];
      rgb[k] = c.r;
      rgb[k + 1] = c.g;
      rgb[k + 2] = c.b;
    }
  }
  const cloud: MeshCloud = { xyz, ...(rgb ? { rgb } : {}), ...(item.name ? { name: item.name } : {}), ...(item.tag ? { tag: item.tag } : {}) };
  (s.out.clouds ??= []).push(cloud);
  if (item.groups.length) s.grouped.set(cloud, item.groups);
}

/** The most points a point cloud in a block brings in, each one 3D locus of the symbol; a bigger one keeps every n-th point. */
const BLOCK_CLOUD_POINTS = 100_000;

/** Clouds as points of the tree, each a 3D locus, thinned to BLOCK_CLOUD_POINTS a cloud. */
function cloudLoci(clouds: readonly MeshCloud[]): NonNullable<MeshTreeNode["points"]> {
  const out: NonNullable<MeshTreeNode["points"]> = [];
  for (const c of clouds) {
    const n = Math.floor(c.xyz.length / 3);
    const stride = cloudStride(n, BLOCK_CLOUD_POINTS);
    for (let i = 0; i < n; i += stride) out.push({ at: [c.xyz[i * 3], c.xyz[i * 3 + 1], c.xyz[i * 3 + 2]], ...(c.tag ? { tag: c.tag } : {}) });
  }
  return out;
}

/** A point in plan, or as a point in 3D when it lies off the plane z = 0 (the tree's points, in the file's units). */
function readPoint(s: Scan, p: Point, item: Item): void {
  const at = p.location;
  if (!s.flatPlan && Math.abs(at[2] ?? 0) > FLAT_UNITS) {
    const point = { at: [at[0], at[1], at[2]], ...(item.tag ? { tag: item.tag } : {}) };
    (s.out.points ??= []).push(point);
    if (item.groups.length) s.grouped.set(point, item.groups);
    return;
  }
  pushShape(s, { kind: "locus", at: plan(s, at) }, item);
}

/**
 * Faces held flat (FlatFaces: each corner's x, y, z, and where each face starts) and, where the part shows an image,
 * each corner's (u, v) on it, in the corners' order.
 */
interface Faces {
  faces: FlatFaces;
  uvs: Float64Array | null;
}

/** Faces one array each, for the readers that build them face by face (a SubD, its places); flatArrFaces makes them flat. */
interface FacesArr {
  faces: number[][];
  uvs: number[][] | null;
}

/** The flat form of faces given one array each (the corners, and the places one list a face). */
function flatArrFaces(g: FacesArr): Faces {
  return { faces: flatFaces(g.faces), uvs: g.uvs ? flatNumbers(g.uvs) : null };
}

/** Numbers of several lists, one after another, as one Float64Array. */
function flatNumbers(lists: readonly ArrayLike<number>[]): Float64Array {
  let total = 0;
  for (const l of lists) total += l.length;
  const out = new Float64Array(total);
  let at = 0;
  for (const l of lists) {
    out.set(l, at);
    at += l.length;
  }
  return out;
}

/** No faces, with places when the texture is on (the part is then waiting for its mesh). */
function noFaces(uvw: unknown): Faces {
  return { faces: flatFaces([]), uvs: uvw ? new Float64Array(0) : null };
}

/** The faces of several readers' pieces, one after another; the places only when every piece has them (and the texture is on). */
function concatFaces(pieces: readonly Faces[], uvw: unknown): Faces {
  let corners = 0;
  let faces = 0;
  for (const g of pieces) {
    corners += g.faces.xyz.length;
    faces += faceCount(g.faces);
  }
  const xyz = new Float64Array(corners);
  const starts = new Uint32Array(faces + 1);
  let at = 0;
  let k = 0;
  for (const g of pieces) {
    xyz.set(g.faces.xyz, at);
    for (let i = 0; i < faceCount(g.faces); i++) starts[k++] = at + g.faces.starts[i]!;
    at += g.faces.xyz.length;
  }
  starts[faces] = corners;
  const uvs = uvw && pieces.every((g) => g.uvs) ? flatNumbers(pieces.map((g) => g.uvs!)) : null;
  return { faces: { xyz, starts }, uvs };
}

/** The corners of face k, one [x, y, z] each. */
function cornersOf(f: FlatFaces, k: number): number[][] {
  const out: number[][] = [];
  for (let i = f.starts[k]!; i < f.starts[k + 1]!; i += 3) out.push([f.xyz[i]!, f.xyz[i + 1]!, f.xyz[i + 2]!]);
  return out;
}

/** A mesh's faces (quads as four corners, triangles as three) as one part. */
function readMesh(s: Scan, mesh: Mesh, item: Item): void {
  addPart(s, item, meshFaces(s, mesh, item));
}

/** A Brep's render mesh, face by face, as one part; the faces missing theirs wait for the mesher (see Unmeshed). */
function readBrep(s: Scan, brep: Brep, item: Item): void {
  const pieces: Faces[] = [];
  const bare: number[] = [];
  const list = brep.faces();
  try {
    for (let i = 0; i < list.count; i++) {
      const face = list.get(i);
      try {
        const got = renderFaces(s, face.getMesh(s.rhino.MeshType.Any), item);
        if (!got) {
          bare.push(i);
          continue;
        }
        pieces.push(got);
      } finally {
        free(face);
      }
    }
  } finally {
    free(list);
  }
  // a face without texture coordinates leaves the whole part without its image
  const out = concatFaces(pieces, item.look.uvw);
  if (bare.length) addUnmeshed(s, item, out, rhinoBody(brep, bare));
  else addPart(s, item, out);
}

/** An extrusion's render mesh as one part; with none saved, its brep waits for the mesher. */
function readExtrusion(s: Scan, ext: Extrusion, item: Item): void {
  const got = renderFaces(s, ext.getMesh(s.rhino.MeshType.Any), item);
  if (got) return addPart(s, item, got);
  const brep = ext.toBrep(true);
  try {
    addUnmeshed(s, item, noFaces(item.look.uvw), brep ? rhinoBody(brep) : null);
  } finally {
    free(brep);
  }
}

/** A surface on its own (Rhino keeps no render mesh for one outside a brep): its brep waits for the mesher. */
function readSurface(s: Scan, surface: Surface, item: Item): void {
  const brep = s.rhino.Brep.createFromSurface(surface);
  try {
    addUnmeshed(s, item, noFaces(item.look.uvw), brep ? rhinoBody(brep) : null);
  } finally {
    free(brep);
  }
}

/**
 * A SubD as Rhino shows it: its control net subdivided (subd.ts), up to three times, its creases and corners
 * kept sharp, as one part of quads. Its texture shows only where Rhino lays it by the model's own coordinates.
 */
function readSubD(s: Scan, subd: SubD, item: Item): void {
  const net = subdNet(subd);
  if (!net) return count(s, "subdivision surface");
  const sides = net.faces.reduce((k, f) => k + f.length, 0);
  const fine = subdivide(net, subdLevels(sides, net.faces.length));
  const { uvw, projection } = item.look;
  const mapped = uvw && !projection && item.mapping ? item.mapping : null;
  const out: FacesArr = { faces: [], uvs: uvw && (projection || mapped) ? [] : null };
  const mappedFaces: MappedFace[] = [];
  const projectedFaces: ProjectedFace[] = [];
  for (const f of fine.faces) {
    // the corners before a mirror turns them over: a mapping reads the object's own side (its normal, from these)
    const before = f.map((i) => [...fine.points[i]]);
    const corners = item.mirror ? [...before].reverse() : before;
    out.faces.push(corners.flat());
    if (out.uvs && projection) projectedFaces.push(projectedFace(out.uvs, corners, projection === "wcsBox", uvw!));
    else if (out.uvs && mapped) mappedFaces.push(mappedFace(out.uvs, before, mapped, uvw!, !!item.mirror));
  }
  fillMappedUvs(mappedFaces);
  fillProjectedUvs(projectedFaces);
  addPart(s, item, flatArrFaces(out));
}

/** A SubD's parts as rhino3dm gives them at runtime (its typings leave them out). */
interface SubDWalk<T> {
  count: number;
  first(): T | null;
  next(): T | null;
}
interface SubDVertexPart {
  id: number;
  isCorner: boolean;
  controlNetPoint: number[];
}
interface SubDFacePart {
  vertexCount: number;
  vertex(i: number): { id: number } | null;
}
interface SubDEdgePart {
  isCrease: boolean;
  isSharp: boolean;
  vertex(i: number): { id: number } | null;
}
interface SubDParts {
  vertices(): SubDWalk<SubDVertexPart>;
  faces(): SubDWalk<SubDFacePart>;
  edges(): SubDWalk<SubDEdgePart>;
}

/**
 * A SubD's control net: its vertices, faces, creases (Rhino's sharp edges taken as creases) and corners;
 * null for one without faces. Its components are walked with first() and next(), as many as each count says
 * (rhino3dm's next() past the last one doesn't end), since get() takes an id and ids can have gaps.
 */
export function subdNet(geo: SubD): SubDNet | null {
  const subd = geo as unknown as SubDParts;
  const index = new Map<number, number>();
  const points: number[][] = [];
  const corners = new Set<number>();
  const faces: number[][] = [];
  const creases: [number, number][] = [];
  const walk = <T extends object>(it: SubDWalk<T>, each: (x: T) => void): void => {
    try {
      let x = it.first();
      for (let k = 0; k < it.count && x; k++) {
        try {
          each(x);
        } finally {
          free(x);
        }
        x = it.next();
      }
      free(x);
    } finally {
      free(it);
    }
  };
  const idOf = (v: { id: number } | null | undefined): number => {
    const id = v?.id ?? -1;
    free(v);
    return index.get(id) ?? -1;
  };
  walk(subd.vertices(), (v) => {
    index.set(v.id, points.length);
    if (v.isCorner) corners.add(points.length);
    const p = v.controlNetPoint;
    points.push([p[0], p[1], p[2]]);
  });
  walk(subd.faces(), (f) => {
    const ring = Array.from({ length: f.vertexCount }, (_, j) => idOf(f.vertex(j)));
    if (ring.length >= 3 && ring.every((i) => i >= 0)) faces.push(ring);
  });
  walk(subd.edges(), (e) => {
    if (!e.isCrease && !e.isSharp) return;
    const a = idOf(e.vertex(0));
    const b = idOf(e.vertex(1));
    if (a >= 0 && b >= 0) creases.push([a, b]);
  });
  return faces.length ? { points, faces, creases, corners } : null;
}

/**
 * The part of an object whose faces in `body` wait for the mesher, made now so it keeps its place among the
 * file's objects (its saved faces in `got`, if any); without a body it is the saved faces alone, and counted.
 */
function addUnmeshed(s: Scan, item: Item, got: Faces, body: BrepBody | null): void {
  if (!body) {
    count(s, NO_MESH);
    return addPart(s, item, got);
  }
  logPlotColour(s, item);
  const part = partOf(item, got);
  s.out.parts.push(part);
  if (item.groups.length) s.grouped.set(part, item.groups);
  s.unmeshed.push({ body, part, parts: s.out.parts, item });
}

/**
 * A waiting part's faces from `mesher`, as triangles. They have no texture coordinates of the file's, so the
 * part shows its image only where Rhino lays it by the model's own coordinates. Faces left out (no mesher, or
 * one that can't mesh them) are counted, and a part left with none is taken out again.
 */
function fillUnmeshed(s: Scan, u: Unmeshed, mesher: BrepMesher | undefined): void {
  const { part, item } = u;
  let tris: Float32Array | null = null;
  try {
    tris = mesher?.(u.body) ?? null;
  } catch {
    tris = null;
  }
  // its faces left out, so it is counted, though it keeps any the file has meshes for
  if (!tris?.length) count(s, NO_MESH);
  const { uvw, projection } = item.look;
  const uvs: number[][] | null = part.texture !== undefined && uvw && projection ? [] : null;
  if (tris) {
    // the part's faces as they are, then the mesher's triangles after them, built flat (the same numbers, in the same order);
    // the places are still a list a triangle, as projectedUvs makes them
    const faces = new FacesBuilder();
    for (let f = 0; f < faceCount(part); f++) faces.add(faceAt(part, f));
    const partUvs = uvsOfPart(part);
    const projectedFaces: ProjectedFace[] = [];
    for (let i = 0; i + 8 < tris.length; i += 9) {
      const corners = [[tris[i]!, tris[i + 1]!, tris[i + 2]!], [tris[i + 3]!, tris[i + 4]!, tris[i + 5]!], [tris[i + 6]!, tris[i + 7]!, tris[i + 8]!]];
      if (item.mirror) corners.reverse();
      faces.face();
      for (const c of corners) faces.corner(c[0]!, c[1]!, c[2]!);
      if (uvs) projectedFaces.push(projectedFace(uvs, corners, projection === "wcsBox", uvw!));
    }
    fillProjectedUvs(projectedFaces);
    Object.assign(part, faces.done());
    if (part.texture !== undefined) {
      if (uvs && part.uvs) {
        const placed = flatUvs([...(partUvs ?? []), ...uvs], part.starts);
        part.uvs = placed.uvs;
        if (placed.uvStarts) part.uvStarts = placed.uvStarts;
        else delete part.uvStarts;
      } else {
        delete part.texture;
        delete part.uvs;
        delete part.uvStarts;
      }
    }
  }
  if (faceCount(part)) return;
  const at = u.parts.indexOf(part);
  if (at >= 0) u.parts.splice(at, 1);
  s.grouped.delete(part);
}

/**
 * A text dot: its text at its point. A dot is drawn the same size on screen however near, so it has no size in
 * the model; its font height is taken as points on paper, for the layer it comes in on to scale.
 */
function readDot(s: Scan, dot: TextDot, item: Item): void {
  if (!dot.text) return;
  if (dot.fontFace) log(s, `font ${dot.fontFace}`);
  const points = dot.fontHeight > 0 ? dot.fontHeight : DOT_POINTS;
  pushShape(s, { kind: "text", at: plan(s, dot.point), text: dot.text, height: points * MM_PER_PT }, item, points);
}

/** each file's dimension styles' indexes by id, read once */
const styleIndexes = new WeakMap<File3dm, Map<string, number>>();

/** The index of the dimension style with id `id` in `file`, or 0 (the first) when none has it. */
function styleIndex(file: File3dm, id: string): number {
  let ids = styleIndexes.get(file);
  if (!ids) {
    ids = new Map();
    const styles = file.dimstyles();
    for (let i = 0; i < styles.count; i++) {
      const st = styles.get(i);
      try {
        ids.set(String(st.id), i);
      } finally {
        free(st);
      }
    }
    styleIndexes.set(file, ids);
  }
  return ids.get(String(id)) ?? 0;
}

/**
 * A text entity: its plain text on its plane, sized by its own dimension style (the file's first when it names
 * none the file has). Left out and counted when the file has no dimension style to give it.
 */
function readText(s: Scan, t: Text, item: Item): void {
  const text = t.plainText;
  const styles = s.file.dimstyles();
  if (!text) return;
  // rhino3dm's typings call the enum AnnotationType but the library exports it as AnnotationTypes:
  // reading the typed name threw on every text object and the whole file failed to open
  const kinds = (s.rhino as unknown as { AnnotationTypes?: typeof s.rhino.AnnotationType }).AnnotationTypes ?? s.rhino.AnnotationType;
  if (t.annotationType !== kinds?.Text || styles.count === 0) return count(s, "annotation");
  // its own style, which gives its height (a file's first style can be 8 times a title block's)
  const style = styles.get(styleIndex(s.file, t.dimensionStyleId));
  let height: number;
  try {
    // in the model the text is drawn at its style's annotation scale, as a dimension is (annotationStyle);
    // on a layout's page it is its own height
    const scale = s.flatPlan ? 1 : (t.getDimensionStyle(style) as unknown as StyleValues).dimensionScale;
    height = t.getTextHeight(style) * (scale > 0 ? scale : 1) * s.mm;
    // its font, from the same style: no text shape carries a font, so the face and its bold or italic are logged
    const font = t.getFont(style);
    try {
      log(s, fontNameOf(font));
    } finally {
      free(font);
    }
  } finally {
    free(style);
  }
  const plane = t.plane;
  try {
    const axes = plane as unknown as PlaneAxes;
    const angle = (Math.atan2(axes.xAxis[1], axes.xAxis[0]) * 180) / Math.PI + t.textRotationDegrees;
    pushShape(s, { kind: "text", at: plan(s, axes.origin), text, height: height > 0 ? height : DEFAULT_TEXT_MM, angle }, item);
  } finally {
    free(plane);
  }
}

/** The parts of a dimension or leader this reads: its text, its style, its points and its plane (rhino3dm types them loosely). */
interface Annotated {
  readonly plainText: string;
  readonly dimensionStyleId: string;
  readonly points: unknown;
  readonly plane: PlaneAxes;
  getDimensionStyle(parent: DimensionStyle): DimensionStyle;
  getDimensionLengthDisplay(parent: DimensionStyle): { value: number };
}

/** The style values a dimension or leader draws with, as rhino3dm's DimensionStyle gives them (file units). */
interface StyleValues {
  readonly arrowLength: number;
  readonly extensionLineOffset: number;
  readonly extensionLineExtension: number;
  readonly textHeight: number;
  readonly textGap: number;
  readonly leaderArrowLength: number;
  readonly leaderLandingLength: number;
  readonly leaderHasLanding: boolean;
  readonly dimensionScale: number;
  readonly lengthFactor: number;
}

/**
 * A dimension or leader's style for drawing: its own effective style (with its overrides), its sizes
 * scaled by the dimension scale, and its length display (an index into rhino3dm's LengthDisplay).
 */
function annotationStyle(eff: DimensionStyle, mm: number): Omit<AnnotationStyle, "displayMm"> {
  const e = eff as unknown as StyleValues;
  const k = e.dimensionScale;
  return {
    arrow: e.arrowLength * k,
    extensionOffset: e.extensionLineOffset * k,
    extensionExtension: e.extensionLineExtension * k,
    textHeight: e.textHeight * k,
    textGap: e.textGap * k,
    leaderArrow: e.leaderArrowLength * k,
    landing: e.leaderLandingLength * k,
    hasLanding: e.leaderHasLanding,
    fileMm: mm,
    lengthFactor: e.lengthFactor,
  };
}

/** The axes of a plan: a dimension laid in plan has its x along plan x and its y along plan y. */
const IDENTITY_AXES = { x: [1, 0] as [number, number], y: [0, 1] as [number, number] };

/**
 * An annotation's points laid flat: each point's place along its plane's x and y from the plane's origin,
 * added to the origin's place in plan. A dimension in plan keeps its points as they are; one in a vertical
 * plane comes in as Rhino draws it in that plane, not as a sliver of zero length.
 */
function planeLayout(plane: PlaneAxes, points: unknown): { points: AnnotationPoints; leader: AnnotationPoint[] } {
  const o = plane.origin;
  const x = plane.xAxis;
  const y = plane.yAxis;
  const lay = (q: AnnotationPoint): AnnotationPoint => {
    const d = [q.X - o[0], q.Y - o[1], (q.Z ?? 0) - o[2]];
    const u = d[0] * x[0] + d[1] * x[1] + d[2] * x[2];
    const v = d[0] * y[0] + d[1] * y[1] + d[2] * y[2];
    return { X: o[0] + u, Y: o[1] + v };
  };
  if (Array.isArray(points)) return { points: {}, leader: (points as AnnotationPoint[]).map(lay) };
  const named: Record<string, AnnotationPoint> = {};
  for (const [k, v] of Object.entries((points ?? {}) as Record<string, AnnotationPoint | undefined>)) if (v) named[k] = lay(v);
  return { points: named, leader: [] };
}

/**
 * A linear, aligned, radial, angular or ordinate dimension, or a leader, as linework and text in plan
 * (rhinoAnnotation.ts): false for any other object, which the caller goes on to. A centermark is not
 * drawn (rhino3dm gives its lines only with the style, and no file here has one to test).
 */
function readAnnotated(s: Scan, g: GeometryBase, item: Item): boolean {
  const r = s.rhino;
  const kind = g instanceof r.DimLinear ? "linear" : g instanceof r.DimRadial ? "radial" : g instanceof r.DimAngular ? "angular" : g instanceof r.DimOrdinate ? "ordinate" : g instanceof r.Leader ? "leader" : null;
  if (!kind) return false;
  const a = g as unknown as Annotated;
  const parent = s.file.dimstyles().get(styleIndex(s.file, a.dimensionStyleId));
  let eff: DimensionStyle | null = null;
  let ld: { value: number } | null = null;
  let plane: PlaneAxes | null = null;
  try {
    eff = a.getDimensionStyle(parent);
    ld = a.getDimensionLengthDisplay(parent);
    const style = annotationStyle(eff, s.mm);
    const own = a.plainText ?? "";
    // a dimension in a vertical plane is laid flat in its own plane, its origin kept in plan
    plane = a.plane;
    const lay = planeLayout(plane, a.points);
    // its shapes are drawn in one call once the objects are read (settleAnnotations), in this place in the drawing
    const points = kind === "leader" ? lay.leader : lay.points;
    deferAnnotation(s, { kind: kind as AnnotationJob["kind"], points, plane: IDENTITY_AXES, style, display: ld.value, mm: s.mm, text: own }, item);
  } finally {
    free(plane);
    free(ld);
    free(eff);
    free(parent);
  }
  return true;
}

/**
 * A hatch's boundary loops as closed 2D shapes in plan, from the file's own record of the hatch (rhinoHatch.ts). The
 * record is matched to the hatch object by its pattern, scale, rotation and plane origin, each record once. A solid
 * pattern ("Solid") fills each outer loop in the hatch's colour, with its holes left open (rhinoHatchFill.ts); any
 * other pattern is drawn as its outline only (fill null), counted as "hatch pattern fill" (left out) until
 * Rodeo has hatch patterns. A hatch with no record to match is counted.
 */
function readHatch(s: Scan, h: Hatch, item: Item): void {
  s.hatches ??= readHatchRecords(s.bytes);
  const plane = h.plane as unknown as PlaneAxes;
  const o = plane.origin;
  const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));
  const rec = s.hatches.find(
    (x) =>
      !s.hatchUsed.has(x) &&
      x.pattern === h.patternIndex &&
      same(x.scale, h.patternScale) &&
      same(x.rotation, h.patternRotation) &&
      o.every((v, i) => same(v, x.origin[i])),
  );
  free(plane);
  if (!rec) return count(s, "hatch pattern");
  s.hatchUsed.add(rec);
  for (let i = 0; i < rec.skippedLoops; i++) count(s, "hatch loop");
  s.patterns ??= readHatchPatterns(s.bytes);
  const def = s.patterns.find((p) => p.index === rec.pattern);
  const solid = def ? def.fillType === 0 || (def.fillType < 0 && def.name === "Solid") : false;
  // a line pattern's lines are cut to the loops as strokes (rhinoHatch.ts); any other pattern is only its outline
  // a pattern whose distances are printed (paper, archive 90's flag) is not cut to the loops: its lines would be paper units
  const printed = def?.alwaysModelDistances === false;
  if (printed && !solid) count(s, "hatch pattern printed distances");
  const cut = !solid && !printed && def?.lines ? hatchStrokes(rec, def.lines) : null;
  if (!solid && !cut) count(s, "hatch pattern fill");
  for (let i = 0; cut && i < cut.tooFine; i++) count(s, "hatch pattern too fine");
  // a solid hatch takes its object's colour (as the other shapes do), else black, which Rhino's default layer is
  const fill: Rgb | null = solid ? (item.colour ?? { r: 0, g: 0, b: 0 }) : null;
  for (const ring of hatchRings(rec.loops)) {
    const points = ring.points.map((p) => plan(s, [p[0], p[1]]));
    const shape: NewShape = { kind: "polyline", points, closed: true, ...(ring.hidden.length ? { hidden: [...ring.hidden] } : {}) };
    // a hole no outer loop holds is an outline, whatever the pattern
    pushShape(s, shape, item, undefined, ring.outer ? fill : null);
  }
  // the pattern's lines: open two-point lines in the hatch's colour, no fill
  for (const [a, b] of cut?.segments ?? []) pushShape(s, { kind: "line", a: plan(s, [a.x, a.y]), b: plan(s, [b.x, b.y]) }, item, undefined, null);
}

/** A curve as a 2D shape: a line, a polyline, an arc (a circle, or an arc in a plane parallel to XY), or a sampled polyline. */
function curveShape(s: Scan, c: Curve): NewShape | null {
  const r = s.rhino;
  if (c instanceof r.LineCurve) return { kind: "line", a: plan(s, c.pointAtStart), b: plan(s, c.pointAtEnd) };
  if (c instanceof r.PolylineCurve) {
    const pts: number[][] = [];
    for (let i = 0; i < c.pointCount; i++) pts.push(c.point(i));
    return polylineShape(s, pts, c.isClosed);
  }
  if (c.isArc()) {
    const arc = arcShape(s, c);
    if (arc) return arc;
  }
  if (c.isPolyline()) {
    const pl = c.tryGetPolyline() as Polyline | null;
    if (pl) {
      try {
        const pts: number[][] = [];
        for (let i = 0; i < pl.count; i++) pts.push(pl.get(i));
        return polylineShape(s, pts, pl.isClosed);
      } finally {
        free(pl);
      }
    }
  }
  return polylineShape(s, sampledPoints(s, c), c.isClosed);
}

/** A polyline in plan; a closed one drops the point that repeats its first. */
function polylineShape(s: Scan, pts: number[][], closed: boolean): NewShape | null {
  const p = pts.map((q) => plan(s, q));
  if (closed && p.length > 1 && samePlan(p[0], p[p.length - 1])) p.pop();
  if (p.length < 2) return null;
  return { kind: "polyline", points: p, closed };
}

/**
 * A circle or arc whose plane is parallel to XY, as an arc in plan with its start and sweep counter-clockwise
 * from +x. Null for an arc in another plane, which is then sampled. The sweep's direction comes from the
 * curve's middle, so the arc's own parametrisation (or a reversed one) doesn't matter.
 */
function arcShape(s: Scan, c: Curve): NewShape | null {
  const arc = c.tryGetArc() as Arc | null;
  if (!arc) return null;
  try {
    const plane = arc.plane;
    try {
      const z = (plane as unknown as PlaneAxes).zAxis;
      if (Math.abs(Math.abs(z[2]) - 1) > 1e-6) return null;
    } finally {
      free(plane);
    }
    const center = plan(s, arc.center);
    const radius = arc.radius * s.mm;
    if (arc.isCircle) return { kind: "arc", center, radius, startAngle: 0, sweepAngle: 360 };
    const [t0, t1] = c.domain;
    const c0 = arc.center;
    const angle = (q: number[]): number => (Math.atan2(q[1] - c0[1], q[0] - c0[0]) * 180) / Math.PI;
    const a0 = angle(c.pointAtStart);
    const span = mod360(angle(c.pointAtEnd) - a0);
    const mid = mod360(angle(c.pointAt((t0 + t1) / 2)) - a0);
    const sweep = span < 1e-9 ? 360 : mid < span ? span : span - 360;
    return { kind: "arc", center, radius, startAngle: mod360(a0), sweepAngle: sweep };
  } finally {
    free(arc);
  }
}

/**
 * A render mesh's faces read through the placement's mirroring, with each corner's place on the item's
 * image (its texture coordinates through the texture's placement) when it shows one and the mesh has them.
 */
function meshFaces(s: Scan, mesh: Mesh, item: Item): Faces {
  const { uvw, projection } = item.look;
  const verts = mesh.vertices();
  const faces = mesh.faces();
  const coords = uvw && !projection ? mesh.textureCoordinates() : null;
  try {
    const n = verts.count;
    // rhino3dm's single-precision buffers, copied out in one call (the same values as each vertex's get); a mesh with
    // double-precision vertices, or whose buffers don't fit, is read a vertex at a time
    const buffers = n > 0 && !verts.useDoublePrecisionVertices ? (mesh.toThreejsBuffers(false) as { position?: Float32Array; uv?: Float32Array }) : null;
    const pos = buffers?.position && buffers.position.length === 3 * n ? buffers.position : vertexArray(verts, n);
    // each face's four indices, a triangle's third repeated as its fourth (rhino3dm's own list, read in one pass)
    const idx = new Int32Array(4 * faces.count);
    for (let f = 0; f < faces.count; f++) {
      const q = faces.get(f);
      for (let j = 0; j < 4; j++) idx[4 * f + j] = q[j]!;
    }
    // the mesh's own (u, v) a vertex, when it has one for every vertex
    const raw = coords && coords.count === n ? (buffers?.uv && buffers.uv.length === 2 * n ? buffers.uv : coordsArray(coords, n)) : null;
    // coordinates Rhino cached from another mapping (the surface's own, say) are not the ones it draws the object's mapping with
    let places: Float32Array | Float64Array | null = null;
    if (uvw && raw) {
      if (!item.mapping || cachedFromMapping(pos, raw!, { count: faces.count, get: (f) => [0, 1, 2, 3].map((j) => idx[4 * f + j]!) }, item.mapping)) places = raw;
      else log(s, "object mapping applied over the mesh's cached texture coordinates (made by another mapping)");
    }
    const projected = uvw && projection ? { uvw, box: projection === "wcsBox" } : null;
    // a mapping the object has, where Rhino hasn't cached its coordinates in the mesh, or cached them from another mapping
    const mapped = uvw && !projection && !places && item.mapping ? item.mapping : null;
    const got = meshFacesFlat(pos, idx, !!item.mirror, places, places && uvw ? uvw : null);
    if (got.bad) s.skipped["bad face"] = (s.skipped["bad face"] ?? 0) + got.bad;
    if (!projected && !mapped) return { faces: got.faces, uvs: got.uvs };
    // the places of a projection or a mapping are worked out face by face (rhinoMapping's functions), each into its slot
    const f = got.faces;
    const slots: number[][] = [];
    const mappedFaces: MappedFace[] = [];
    const projectedFaces: ProjectedFace[] = [];
    for (let k = 0; k < faceCount(f); k++) {
      const corners = cornersOf(f, k);
      if (projected) projectedFaces.push(projectedFace(slots, corners, projected.box, projected.uvw));
      // the corners before a mirror turns them over: a mapping reads the object's own side (its normal, from these)
      else if (mapped) mappedFaces.push(mappedFace(slots, item.mirror ? [...corners].reverse() : corners, mapped, uvw!, !!item.mirror));
    }
    fillMappedUvs(mappedFaces);
    fillProjectedUvs(projectedFaces);
    return { faces: f, uvs: flatNumbers(slots) };
  } finally {
    free(verts);
    free(faces);
    free(coords);
  }
}

/** A mesh's vertices, x, y, z a vertex, one Float64Array (rhino3dm's get for each vertex). */
function vertexArray(verts: { get(i: number): number[] }, n: number): Float64Array {
  const out = new Float64Array(3 * n);
  for (let i = 0; i < n; i++) {
    const p = verts.get(i);
    out[3 * i] = p[0]!;
    out[3 * i + 1] = p[1]!;
    out[3 * i + 2] = p[2]!;
  }
  return out;
}

/** A mesh's texture coordinates, u, v a vertex, one Float64Array (rhino3dm's get for each vertex). */
function coordsArray(coords: { get(i: number): number[] }, n: number): Float64Array {
  const out = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    const c = coords.get(i);
    out[2 * i] = c[0]!;
    out[2 * i + 1] = c[1]!;
  }
  return out;
}

/**
 * Whether a render mesh's cached texture coordinates are the ones the object's mapping gives. openNURBS tags cached
 * coordinates with the mapping that made them (ON_Mesh::m_Ttag), which rhino3dm does not expose; a brep's render mesh
 * often carries its surface's own coordinates (packed, one block per face) while Rhino draws the object by its custom
 * mapping. So the mapping is evaluated at up to 256 of the mesh's faces, spread through it, and the cache is kept when
 * at least half agree, each face up to a whole-number offset (a box side or a turn round a cylinder repeats). On the
 * public files whose cache was made by the mapping 97% of faces agree; a surface-parameter cache agrees on none.
 */
function cachedFromMapping(pos: ArrayLike<number>, uv: ArrayLike<number>, faces: { readonly count: number; get(f: number): number[] }, rec: TextureMappingRecord): boolean {
  const total = faces.count;
  const n = pos.length / 3;
  if (total === 0) return true;
  const step = Math.max(1, Math.floor(total / 256));
  let tried = 0;
  let agree = 0;
  for (let f = 0; f < total; f += step) {
    const q = faces.get(f);
    const idx = q[2] === q[3] ? [q[0], q[1], q[2]] : [q[0], q[1], q[2], q[3]];
    if (idx.some((i) => !(i >= 0 && i < n))) continue;
    const corners = idx.map((i) => [pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!]);
    const normal = faceNormal(corners);
    if (normal.every((v) => v === 0)) continue;
    tried++;
    let ou = NaN;
    let ov = NaN;
    let ok = true;
    for (let k = 0; k < idx.length && ok; k++) {
      const c = mappingCoords(rec, corners[k], normal);
      if (!c) return true;
      const [u, v] = placeMapping(rec, c);
      const du = uv[2 * idx[k]!]! - u;
      const dv = uv[2 * idx[k]! + 1]! - v;
      if (k === 0) {
        ou = Math.round(du);
        ov = Math.round(dv);
      }
      ok = Math.abs(du - ou) < 1e-3 && Math.abs(dv - ov) < 1e-3;
    }
    if (ok) agree++;
  }
  return tried === 0 || agree * 2 >= tried;
}

/**
 * (u, v) at each of a face's corners by a mapping the object has (rhinoMapping.ts), placed by the texture's `uvw`.
 * Every corner is evaluated with the face's normal, so the face takes one side of a box or one cap of a cylinder
 * and its corners do not split. A u that runs round a closed loop (a sphere's or a cylinder's side) is taken on the
 * side of the corner before it, so a face across that seam is not torn; the other mappings' u is not periodic and
 * is left alone. Whole repeats are then taken off as projectedUvs does.
 */
export function mappedUvs(corners: readonly number[][], rec: TextureMappingRecord, uvw: readonly number[], normal: readonly number[]): number[] {
  const uv: number[][] = [];
  let prev: number | undefined;
  for (const q of corners) {
    const c: MappingCoords = mappingCoords(rec, q, normal) ?? { u: 0, v: 0, w: 0, wraps: false };
    let u = c.u;
    if (c.wraps && prev !== undefined) {
      while (u - prev > 0.5) u -= 1;
      while (u - prev < -0.5) u += 1;
    }
    if (c.wraps) prev = u;
    uv.push(placeMapping(rec, { ...c, u }));
  }
  const placed = uv.map(([u, v]) => [uvw[0] * u + uvw[1] * v + uvw[3], uvw[4] * u + uvw[5] * v + uvw[7]]);
  const du = Math.floor(Math.min(...placed.map((x) => x[0])));
  const dv = Math.floor(Math.min(...placed.map((x) => x[1])));
  return placed.flatMap(([u, v]) => [u - du, v - dv]);
}

/**
 * A mapped face waiting for its (u, v): its corners as the file gives them (before a mirror), whether a mirror turns
 * them over, its mapping and its placement, and the list it fills. Its normal is the corners' (faceNormal), in the module.
 */
interface MappedFace {
  readonly corners: readonly number[][];
  readonly mirror: boolean;
  readonly rec: TextureMappingRecord;
  readonly uvw: readonly number[];
  readonly slot: number[];
}

/** A mapped face's place in its object's uvs: an empty list now, filled by fillMappedUvs once the object's faces are read. */
function mappedFace(list: number[][], corners: readonly number[][], rec: TextureMappingRecord, uvw: readonly number[], mirror: boolean): MappedFace {
  const slot: number[] = [];
  list.push(slot);
  return { corners, mirror, rec, uvw, slot };
}

/**
 * Each mapped face's (u, v) into its slot, an object's faces in one call (op 70, rust/src/mapping.rs's mapped_uvs_value);
 * mappedUvs is the TypeScript it is checked against, and the fallback when no module is in use.
 */
function fillMappedUvs(faces: readonly MappedFace[]): void {
  if (faces.length === 0) return;
  const out = wasm.call(70, [faces.map((f) => [f.rec, f.uvw, f.corners, f.mirror])]);
  const got =
    out === NO_WASM
      ? faces.map((f) => mappedUvs(f.mirror ? [...f.corners].reverse() : f.corners, f.rec, f.uvw, faceNormal(f.corners)))
      : (out as number[][]);
  faces.forEach((f, k) => {
    for (const v of got[k]) f.slot.push(v);
  });
}

/** A projected face waiting for its (u, v): its corners (after any mirror), its projection's box flag and placement, and the list it fills. */
interface ProjectedFace {
  readonly corners: readonly number[][];
  readonly box: boolean;
  readonly uvw: readonly number[];
  readonly slot: number[];
}

/** A projected face's place in a list of uvs: an empty list now, filled by fillProjectedUvs once the object's faces are read. */
function projectedFace(list: number[][], corners: readonly number[][], box: boolean, uvw: readonly number[]): ProjectedFace {
  const slot: number[] = [];
  list.push(slot);
  return { corners, box, uvw, slot };
}

/**
 * Each projected face's (u, v) into its slot, an object's faces in one call (op 71, rust/src/mapping.rs's
 * projected_uvs_value); projectedUvsTs is the TypeScript it is checked against, and the fallback when no module is in use.
 */
function fillProjectedUvs(faces: readonly ProjectedFace[]): void {
  if (faces.length === 0) return;
  const out = wasm.call(71, [faces.map((f) => [f.corners, f.box, f.uvw])]);
  const got = out === NO_WASM ? faces.map((f) => projectedUvsTs(f.corners, f.box, f.uvw)) : (out as number[][]);
  faces.forEach((f, k) => {
    for (const v of got[k]) f.slot.push(v);
  });
}

/**
 * (u, v) at each of a face's corners as Rhino's WCS projections lay an image: the model's x and y (Planar
 * (WCS)), or the two axes across the side of a box the face faces (Planar (WCS box)), placed by `uvw`. Whole
 * repeats are taken off, so a face far from the origin keeps its image's detail in single precision.
 */
export function projectedUvsTs(corners: readonly number[][], box: boolean, uvw: readonly number[]): number[] {
  // the face's normal (Newell's), for the side of the box it faces
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const [ax, ay, az] = [Math.abs(nx), Math.abs(ny), Math.abs(nz)];
  // (across, up, depth) on the side faced, read from outside the box
  const side = (q: readonly number[]): [number, number, number] =>
    !box ? [q[0], q[1], q[2]] : ax >= ay && ax >= az ? [nx > 0 ? q[1] : -q[1], q[2], q[0]] : ay >= az ? [ny > 0 ? -q[0] : q[0], q[2], q[1]] : [nz > 0 ? q[0] : -q[0], q[1], q[2]];
  const uv = corners.map((q) => {
    const [a, b, c] = side(q);
    return [uvw[0] * a + uvw[1] * b + uvw[2] * c + uvw[3], uvw[4] * a + uvw[5] * b + uvw[6] * c + uvw[7]];
  });
  const du = Math.floor(Math.min(...uv.map((x) => x[0])));
  const dv = Math.floor(Math.min(...uv.map((x) => x[1])));
  return uv.flatMap(([u, v]) => [u - du, v - dv]);
}

/** A surface's render mesh faces, or null when it has no mesh saved. */
function renderFaces(s: Scan, mesh: Mesh | null, item: Item): Faces | null {
  if (!mesh) return null;
  try {
    return meshFaces(s, mesh, item);
  } finally {
    free(mesh);
  }
}

/** The colour an object is drawn in, from the source its attributes name. */
function colourOf(s: Scan, attrs: ObjectAttributes, row: LayerRow, ctx: Ctx): Rgb | undefined {
  const src = s.rhino.ObjectColorSource;
  switch (attrs.colorSource) {
    case src.ColorFromObject:
      return rgbOf(attrs.objectColor) ?? row.colour;
    case src.ColorFromMaterial:
      return materialColour(s, materialOf(s, attrs, row, ctx)) ?? row.colour;
    case src.ColorFromParent:
      return ctx.colour ?? row.colour;
    default:
      return row.colour;
  }
}

/**
 * An object's plot weight in millimetres on paper: its own when its source says so, else its layer's, else its
 * block's. Rhino's 0 is the default pen and -1 is not printed; neither gives a weight, so the drawing's own comes in.
 */
function weightOf(s: Scan, attrs: ObjectAttributes, row: LayerRow, ctx: Ctx): number | undefined {
  const src = s.rhino.ObjectPlotWeightSource;
  let w: number;
  switch (attrs.plotWeightSource) {
    case src.PlotWeightFromObject:
      w = attrs.plotWeight;
      break;
    case src.PlotWeightFromParent:
      w = ctx.weight ?? row.plotWeight;
      break;
    default:
      w = row.plotWeight;
  }
  return Number.isFinite(w) && w > 0 ? w : undefined;
}

/** The render material index an object takes, from its material source (-1 for none). */
function materialOf(s: Scan, attrs: ObjectAttributes, row: LayerRow, ctx: Ctx): number {
  const src = s.rhino.ObjectMaterialSource;
  switch (attrs.materialSource) {
    case src.MaterialFromObject:
      return attrs.materialIndex;
    // an object in no block has no parent, and Rhino gives it its layer's material
    case src.MaterialFromParent:
      return ctx.depth > 0 ? ctx.material : row.material;
    default:
      return row.material;
  }
}

/** A render material's diffuse colour. */
function materialColour(s: Scan, index: number): Rgb | undefined {
  return materialLook(s, index).colour;
}

/**
 * The mapping a top-level object lays its image by, when the file gives one on the default channel (the object's own
 * custom mapping), following the object's moves since the mapping was made (the channel's transform, followObject).
 * A block's mapping is logged and not applied, and so is a type or projection rhinoMapping.ts does not evaluate (ray
 * projection, for one) and a channel transform with no inverse.
 */
function mappingOf(s: Scan, attrs: ObjectAttributes, ctx: Ctx): TextureMappingRecord | undefined {
  const ch = s.mappings?.channels.get(attrs.id)?.find(isDefaultChannel);
  const rec = ch && s.mappings?.records.get(ch.mapping);
  if (!ch || !rec) return undefined;
  if (ctx.xf || ctx.depth > 0) return log(s, "object mapping in a block (not applied)"), undefined;
  if (!isEvaluatedMapping(rec)) return log(s, "object mapping not applied (type or projection not evaluated)"), undefined;
  const moved = followObject(rec, ch.xform);
  return moved ?? (log(s, "object mapping with a transform that has no inverse (not applied)"), undefined);
}

/**
 * How a part's faces look: as its render material renders (its colour, see-through and image) when it has
 * one, else in its display colour; black, or no colour, as Rhino's grey.
 */
function lookOf(s: Scan, material: number, colour: Rgb | undefined): Look {
  const m = materialLook(s, material);
  const c = m.texture !== undefined || m.colour ? m.colour : colour;
  return { ...m, colour: c && !isBlack(c) ? c : RHINO_GREY };
}

/** A render material's colour, how opaque it is and its image, read once per material; empty for none. */
function materialLook(s: Scan, index: number): Look {
  if (index < 0 || index >= s.materials.count) return {};
  let look = s.looks.get(index);
  if (!look) {
    const m = s.materials.get(index);
    try {
      const colour = rgbOf(m.diffuseColor);
      const clear = Number.isFinite(m.transparency) ? clamp01(m.transparency) : 0;
      look = { ...(colour ? { colour } : {}), ...(clear > 0 ? { opacity: 1 - clear } : {}), ...imageOf(s, m) };
    } finally {
      free(m);
    }
    s.looks.set(index, look);
  }
  return look;
}

/** A material's image, when it has one turned on and saved in the file, with its placement. */
function imageOf(s: Scan, m: Material): Pick<Look, "texture" | "uvw" | "projection"> {
  const r = s.rhino;
  const t: Texture | null = m.getBitmapTexture() ?? m.getTexture(r.TextureType.Diffuse) ?? m.getTexture(r.TextureType.PBR_BaseColor);
  if (!t) return {};
  try {
    if (t.enabled === false || !t.fileName) return {};
    const k = textureIndex(s, t.fileName, m.name);
    if (k < 0) return {};
    const xf = t.uvwTransform;
    const projection = projectionOf(s, m);
    try {
      return { texture: k, uvw: matrixOf(xf), ...(projection ? { projection } : {}) };
    } finally {
      free(xf);
    }
  } finally {
    free(t);
  }
}

/** The slots a render material keeps its colour image in: a basic material's, then a physically based one's. */
const COLOUR_SLOTS = ["bitmap-texture", "pbr-base-color"];
/** Rhino's projections (its render content's rdk-texture-projection-mode) that lay an image by the model's own coordinates. */
const PROJECTIONS: Readonly<Record<string, Look["projection"]>> = { "2": "wcs", "4": "wcsBox" };

/**
 * How a material's colour image is projected, from its render content (Rhino 6 and later), when it is by the
 * model's own coordinates (Planar (WCS) or Planar (WCS box)); undefined for its mapping channel, the render mesh's (u, v).
 */
function projectionOf(s: Scan, m: Material): Look["projection"] {
  const id = m.renderMaterialInstanceId;
  if (!id) return undefined;
  const table = s.file.renderContent();
  let content: RenderContent | null = null;
  try {
    content = table.findId(id) ?? null;
    for (const slot of COLOUR_SLOTS) {
      const child = content?.findChild(slot);
      if (!child) continue;
      try {
        return PROJECTIONS[String(child.getParameter("rdk-texture-projection-mode") ?? "")];
      } finally {
        free(child);
      }
    }
    return undefined;
  } catch {
    // render content laid out some other way: the render mesh's (u, v)
    return undefined;
  } finally {
    free(content);
    free(table);
  }
}

/** The texture for an image the file names, made once from the copy saved in the file; -1 when it has none or it isn't a picture. */
function textureIndex(s: Scan, fileName: string, material: string): number {
  const path = s.embedded.get(fileName.toLowerCase()) ?? s.embedded.get(baseName(fileName));
  if (!path) {
    count(s, NO_IMAGE);
    return -1;
  }
  let k = s.images.get(path);
  if (k === undefined) {
    k = -1;
    const image = decodeBase64(s.file.getEmbeddedFileAsBase64(path) as unknown as string);
    const mime = image && pictureType(image);
    if (image && mime) {
      // an image's width in the model isn't kept with it: a metre wide where another object takes it up
      s.textures.push({ name: material || baseName(path), image, mime, size: 1000 / s.mm });
      k = s.textures.length - 1;
    } else count(s, BAD_IMAGE);
    s.images.set(path, k);
  }
  return k;
}

/** The images saved in the file, by their full path and by their name, both lower case. */
function embeddedPaths(file: File3dm): Map<string, string> {
  const out = new Map<string, string>();
  for (const path of file.embeddedFilePaths() ?? []) {
    out.set(path.toLowerCase(), path);
    if (!out.has(baseName(path))) out.set(baseName(path), path);
  }
  return out;
}

/** A path's last name, lower case, after either kind of slash. */
function baseName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? path).toLowerCase();
}

/** Base64 as bytes; null when it isn't. */
function decodeBase64(text: string | null | undefined): Uint8Array | null {
  if (!text) return null;
  try {
    const raw = atob(text);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** A picture's type by its first bytes; null for anything else. */
function pictureType(b: Uint8Array): MeshTexture["mime"] | null {
  const text = (from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 8 && b[0] === 0x89 && text(1, 4) === "PNG") return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (b.length >= 6 && text(0, 4) === "GIF8") return "image/gif";
  if (b.length >= 2 && text(0, 2) === "BM") return "image/bmp";
  return null;
}

function isBlack(c: Rgb): boolean {
  return c.r === 0 && c.g === 0 && c.b === 0;
}

/** A rhino3dm colour object (0..255 channels) as 0..1 channels; undefined when it has none. */
function rgbOf(c: unknown): Rgb | undefined {
  const v = c as { r?: unknown; g?: unknown; b?: unknown } | null | undefined;
  if (!v || typeof v.r !== "number" || typeof v.g !== "number" || typeof v.b !== "number") return undefined;
  return { r: clamp01(v.r / 255), g: clamp01(v.g / 255), b: clamp01(v.b / 255) };
}

/**
 * Adds a part for an object's faces, when it has any, named as the object is in Rhino ("" when it isn't),
 * looking as it renders: with its image where its faces have their places on it.
 */
function addPart(s: Scan, item: Item, got: Faces): void {
  if (faceCount(got.faces) === 0) return;
  logPlotColour(s, item);
  const part = partOf(item, got);
  s.out.parts.push(part);
  if (item.groups.length) s.grouped.set(part, item.groups);
}

/** An object's faces as a part, in its look. */
function partOf(item: Item, got: Faces): MeshPart {
  const { colour, opacity, texture } = item.look;
  const sets = setsOf(item);
  return {
    name: item.name,
    ...got.faces,
    ...(item.tag ? { tag: item.tag } : {}),
    ...(colour ? { color: colour } : {}),
    ...(opacity !== undefined ? { opacity } : {}),
    ...(texture !== undefined && got.uvs ? { texture, uvs: got.uvs } : {}),
    ...(item.source ? { source: item.source } : {}),
    ...(sets ? { extras: sets } : {}),
  };
}

/**
 * The fill an open curve takes: none (null, an outline) for a line, an open polyline or an arc short of a full turn;
 * undefined (the drawing's own fill) for a closed one and for anything else.
 */
function outlineFill(shape: NewShape | null): null | undefined {
  if (!shape) return undefined;
  if (shape.kind === "line") return null;
  if (shape.kind === "polyline") return shape.closed ? undefined : null;
  if (shape.kind === "arc") return shape.sweepAngle >= 360 ? undefined : null;
  return undefined;
}

/**
 * Adds a 2D shape for an object, when it has one; `points` sizes a text in points (see MeshFile.shapes). `fill` is
 * the shape's fill when it is not the drawing's own: a colour fills it solid, null leaves it an outline.
 */
function pushShape(s: Scan, shape: NewShape | null, item: Item, points?: number, fill?: Rgb | null, weight?: number): RhinoShape | null {
  const entry = shapeEntry(s, shape, item, points, fill, weight);
  if (entry) s.out.shapes.push(entry);
  return entry;
}

/** A 2D shape's entry for an object (pushShape without the push): its colour, tag, source and groups, and the logs it makes. */
function shapeEntry(s: Scan, shape: NewShape | null, item: Item, points?: number, fill?: Rgb | null, weight?: number): RhinoShape | null {
  if (!shape) return null;
  // a 2D object draws in its pen colour (its plot colour, where its source gives one), else its display colour
  const colour = item.pen ?? item.colour;
  // a 2D object has no place to keep user strings in the drawing, so they are logged
  if (item.strings?.length || item.layerStrings?.length) log(s, "2D object with user strings (not shown)");
  const entry: RhinoShape = {
    shape,
    ...(item.tag ? { tag: item.tag } : {}),
    ...(colour ? { color: colour } : {}),
    ...(points !== undefined ? { points } : {}),
    ...(fill !== undefined ? { fill } : {}),
    ...(weight !== undefined ? { weight } : {}),
    ...(item.source ? { source: item.source } : {}),
  };
  if (item.groups.length) s.grouped.set(entry, item.groups);
  return entry;
}

/**
 * An annotation's shapes, read now and drawn later: its job, its object's item, and a marker standing in its place in
 * the shapes list it is in (a file's, or a block's), since how many shapes it makes is only known once they are drawn.
 */
interface PendingAnnotation {
  readonly job: AnnotationJob;
  readonly item: Item;
  readonly shapes: RhinoShape[];
  readonly marker: RhinoShape;
}

/** Puts an annotation's marker in the shapes list it is read into, to be replaced by its shapes (settleAnnotations). */
function deferAnnotation(s: Scan, job: AnnotationJob, item: Item): void {
  const marker = {} as RhinoShape;
  s.out.shapes.push(marker);
  s.annotations.push({ job, item, shapes: s.out.shapes, marker });
}

/**
 * Draws the annotations read since the last settle (one call, annotationShapes) and puts each one's shapes in its
 * marker's place, in the same order, in the list it was read into. Every other entry keeps its place.
 */
function settleAnnotations(s: Scan, pending: readonly PendingAnnotation[]): void {
  if (pending.length === 0) return;
  s.annotations = [];
  const made = annotationShapes(pending.map((p) => p.job));
  const at = new Map<object, number>(pending.map((p, i) => [p.marker, i]));
  for (const list of new Set(pending.map((p) => p.shapes))) {
    const was = [...list];
    list.length = 0;
    for (const x of was) {
      const i = at.get(x);
      if (i === undefined) {
        list.push(x);
        continue;
      }
      const p = pending[i];
      for (const shape of made[i]) {
        const entry = shapeEntry(s, shape, p.item, undefined, outlineFill(shape));
        if (entry) list.push(entry);
      }
    }
  }
}

/**
 * The dashed linetype an object comes in with, or undefined for a continuous line. rhino3dm works out the object's source
 * (its layer's, its own or its parent's) from its attributes; the table entry is then found by its index.
 */
function linetypeOf(s: Scan, attrs: ObjectAttributes): RhinoLinetype | undefined {
  if (!s.linetypes.length) return undefined;
  // a by-layer object takes its layer's linetype, read with the layer rows (asking rhino3dm per object crashed the wasm on a
  // file with a light in it); an object's own or its parent's linetype is asked of the table. The Linetype it returns is
  // not freed: deleting it breaks the table's later lookups (on the public joint_polyline_lap.3dm the lookups after the
  // first deletion return nothing, then trap in the wasm), and it is only a small copy the file's close takes with it.
  // A lookup that traps is read as a continuous line, so one object doesn't lose the file.
  let index = -1;
  if (attrs.linetypeSource === s.rhino.ObjectLinetypeSource.LinetypeFromLayer) {
    index = s.layers[attrs.layerIndex]?.linetype ?? -1;
  } else {
    try {
      const lt = s.file.linetypes().fromAttributes(attrs);
      index = lt ? lt.index : -1;
    } catch {
      log(s, "linetype not read (rhino3dm stopped on its lookup)");
      return undefined;
    }
  }
  const found = s.linetypes.find((x) => x.index === index);
  return found && found.segments.some((seg) => !seg.line) ? found : undefined;
}

/**
 * A dashed curve's linetype on its shape: with model distances it is the shape's `lineType` in millimetres (the contract
 * DXF's line types use); with printed distances it is `printedLineType` in paper millimetres, which the app draws as paper
 * dashes. A dash is positive, a gap negative and a dot 0, in the linetype's own lengths times the unit they are in.
 */
function lineTypeOn(s: Scan, entry: Pick<RhinoShape, "lineType" | "printedLineType">, lt: RhinoLinetype): void {
  const dashes = (mm: number): number[] => lt.segments.map((seg) => (seg.line ? seg.length : -seg.length) * mm + 0);
  if (lt.alwaysModelDistances) entry.lineType = { name: lt.name, dashes: dashes(s.mm) };
  else entry.printedLineType = { name: lt.name, dashes: dashes(s.pageMm) };
}

/**
 * A light object as a light, in the file's units and frame as the parts are: a point light, a spot with its cone (twice
 * Rhino's spot angle, the bright part its hot spot's share of it), a directional light, and a linear or rectangular one
 * as a point light at its middle (Rodeo has no lights of a length or an area). Its brightness is its intensity, where
 * that is a factor (10 or less), else 100 %; a light hidden in Rhino comes in switched off.
 */
function readLight(s: Scan, g: Light, item: Item): void {
  const kind = g.isPointLight ? "point" : g.isSpotLight ? "spot" : g.isDirectionalLight ? "directional" : g.isLinearLight ? "linear" : g.isRectangularLight ? "rectangular" : null;
  if (!kind || g.location.length < 3) return count(s, "light");
  const at: [number, number, number] = [g.location[0], g.location[1], g.location[2]];
  if (kind === "linear" || kind === "rectangular") {
    const half = (v: readonly number[]): readonly number[] => (v.length >= 3 ? v.map((x) => x / 2) : [0, 0, 0]);
    const l = half(g.length);
    const w = kind === "rectangular" ? half(g.width) : [0, 0, 0];
    for (let k = 0; k < 3; k++) at[k] += l[k] + w[k];
  }
  const c = rgbOf(g.diffuse);
  const spot = kind === "spot" && g.spotAngleRadians > 0 ? { spread: 2 * g.spotAngleRadians, beam: 2 * g.spotAngleRadians * Math.min(1, Math.max(0, g.hotSpot)) } : {};
  const light: MeshLight = {
    kind: kind === "linear" || kind === "rectangular" ? "point" : kind,
    on: g.isEnabled && item.tag !== HIDDEN_TAG,
    brightness: g.intensity > 0 && g.intensity <= 10 ? g.intensity : 1,
    at,
    ...(kind === "spot" || kind === "directional" ? (g.direction.length >= 3 ? { direction: [g.direction[0], g.direction[1], g.direction[2]] as [number, number, number] } : {}) : {}),
    ...(c ? { color: c } : {}),
    ...spot,
    ...(item.name ? { name: item.name } : {}),
    ...(item.tag ? { tag: item.tag } : {}),
  };
  s.lights.push(light);
}

/** A render colour's channels as the file gives them (0 to 255), or undefined when it is not a colour. */
function channelsOf(c: unknown): RhinoRgb | undefined {
  const v = c as { r?: unknown; g?: unknown; b?: unknown } | null | undefined;
  if (!v || typeof v.r !== "number" || typeof v.g !== "number" || typeof v.b !== "number") return undefined;
  return { r: v.r, g: v.g, b: v.b };
}

/**
 * What the file says about itself: its notes and preview (read by hand, rhinoProperties.ts), and what rhino3dm gives
 * (the application that wrote it, its revisions, the tolerances and the render settings).
 */
function infoOf(file: File3dm, bytes: Uint8Array): RhinoInfo {
  const props = readProperties(bytes);
  const date = (d: unknown): string | null => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null);
  const settings = file.settings();
  let render: RhinoInfo["render"];
  try {
    const rs = settings.renderSettings();
    try {
      const plane = rs.groundPlane;
      try {
        // the named items render uses: a named view, a snapshot and a specific viewport, when the file names one
        const named = {
          ...(rs.namedView ? { view: rs.namedView } : {}),
          ...(rs.snapShot ? { snapshot: rs.snapShot } : {}),
          ...(rs.specificViewport ? { specificViewport: rs.specificViewport } : {}),
        };
        render = {
          ...(channelsOf(rs.ambientLight) ? { ambient: channelsOf(rs.ambientLight) } : {}),
          background: { top: channelsOf(rs.backgroundColorTop), bottom: channelsOf(rs.backgroundColorBottom) },
          groundPlane: { enabled: plane.enabled, altitude: plane.altitude, autoAltitude: plane.autoAltitude, showUnderside: plane.showUnderside, shadowOnly: plane.shadowOnly },
          ...(Object.keys(named).length ? { named } : {}),
        };
      } finally {
        free(plane);
      }
    } finally {
      free(rs);
    }
  } catch {
    render = undefined;
  }
  const model: RhinoTolerance = { absolute: settings.modelAbsoluteTolerance, angleRadians: settings.modelAngleToleranceRadians };
  const page: RhinoTolerance = { absolute: settings.pageAbsoluteTolerance, angleRadians: settings.pageAngleToleranceRadians };
  free(settings);
  return {
    ...(props.notes ? { notes: props.notes } : {}),
    application: { name: file.applicationName, url: file.applicationUrl, details: file.applicationDetails },
    revisions: {
      createdBy: file.createdBy,
      created: date(file.created),
      lastEditedBy: file.lastEditedBy,
      lastEdited: date(file.lastEdited),
      saves: file.revision,
    },
    ...(props.preview ? { preview: props.preview } : {}),
    tolerances: { model, page },
    ...(render ? { render } : {}),
    documentStrings: documentStringsOf(file),
    viewLayerColours: viewLayerColours(file),
  };
}

/** Counts something left out, by its kind. */
function count(s: Scan, kind: string): void {
  s.skipped[kind] = (s.skipped[kind] ?? 0) + 1;
}

/** Counts something read but not drawn, by its kind (the result's `logged`). */
function log(s: Scan, kind: string, n = 1): void {
  s.logged[kind] = (s.logged[kind] ?? 0) + n;
}

/**
 * The pen colour an object's plot colour gives it on paper: its own, or its layer's, as its source says. Undefined
 * draws it in its display colour: its source says display, or it takes its block's plot colour (logged, not applied).
 */
function penOf(s: Scan, attrs: ObjectAttributes, row: LayerRow): Rgb | undefined {
  const src = s.rhino.ObjectPlotColorSource;
  switch (attrs.plotColorSource) {
    case src.PlotColorFromObject:
      return rgbOf(attrs.plotColor);
    case src.PlotColorFromLayer:
      return row.plotColour;
    case src.PlotColorFromParent:
      log(s, "plot colour from a block (not applied)");
      return undefined;
    default:
      return undefined;
  }
}

/** A 3D part whose plot colour differs from its display colour: the plot colour is not drawn, so it is logged. */
function logPlotColour(s: Scan, item: Item): void {
  const p = item.pen;
  const c = item.colour;
  if (p && !(c && p.r === c.r && p.g === c.g && p.b === c.b)) log(s, "plot colour on a 3D part (not drawn)");
}

/**
 * An object's user strings as property sets for Object Info: the object's own under "User strings" and its layer's
 * under "Layer user strings", each string named by its key. A part carries them as `extras.ifc.psets`, the field the
 * app reads an IFC element's property sets from (meshImport.ts propertiesOf), so they show the same way.
 */
function setsOf(item: Item): { ifc: { psets: PropertySets } } | undefined {
  const psets: PropertySets = {};
  const field = (strings: readonly UserString[]): { name: string; kind: "text"; value: string }[] => strings.map(([name, value]) => ({ name, kind: "text", value }));
  if (item.strings?.length) psets["User strings"] = field(item.strings);
  if (item.layerStrings?.length) psets["Layer user strings"] = field(item.layerStrings);
  return Object.keys(psets).length ? { ifc: { psets } } : undefined;
}

/** A point in plan, in millimetres. */
function plan(s: Scan, p: number[]): Pt {
  return { x: p[0] * s.mm, y: p[1] * s.mm };
}

function samePlan(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < SAME_MM && Math.abs(a.y - b.y) < SAME_MM;
}

function mod360(d: number): number {
  return ((d % 360) + 360) % 360;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** A row-major 4 × 4 from a rhino3dm Transform. */
function matrixOf(t: Transform): number[] {
  return MATRIX_FIELDS.map((f) => (t as unknown as Record<string, number>)[f]);
}

/** A rhino3dm Transform from a row-major 4 × 4. */
function transformOf(rhino: Rhino, m: number[]): Transform {
  const t = new rhino.Transform(1);
  MATRIX_FIELDS.forEach((f, i) => {
    (t as unknown as Record<string, number>)[f] = m[i];
  });
  return t;
}

/** a · b for row-major 4 × 4s; `b` alone when `a` is null. */
function compose(a: number[] | null, b: number[]): number[] {
  if (!a) return b;
  const out = new Array<number>(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let v = 0;
      for (let k = 0; k < 4; k++) v += a[4 * r + k] * b[4 * k + c];
      out[4 * r + c] = v;
    }
  }
  return out;
}

/** The determinant of a row-major 4 × 4's 3 × 3 part: negative when the transform mirrors. */
function det(m: number[]): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/**
 * Frees a rhino3dm object (its wasm memory); the typings leave `delete` out. The file's own tables (objects, layers,
 * materials, dimension styles) are views into the file and go with it, and their `delete(id)` would shadow this.
 */
function free(o: object | null | undefined): void {
  (o as { delete?: () => void } | null | undefined)?.delete?.();
}

