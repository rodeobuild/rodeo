// STEP and IGES import, the reading side (no DOM). readStep and readIges read a file through occt-import-js
// (packages/brep/src/occt.ts) into a tree that follows the file's assembly: each assembly node holding parts is a group
// named after it, and each leaf shape a part named after it. A shape's triangles are split by the colour of
// their faces where the file colours them (a face it leaves uncoloured takes the shape's colour, else none),
// so a face keeps its colour. Triangles stray at most 0.1% of the shape's average bounding box from its
// surface and turn at most 14 degrees from it, so curves come out round; every piece, whole or batched, is
// meshed at that one fineness, whatever its triangle count. occt gives millimetres whatever the
// file's units; STEP and IGES are z up, so the frame says so and nothing is asked. It reads what
// packages/step/src/write.ts and packages/step/src/igesWrite.ts write.
//
// OpenCascade's WebAssembly memory is capped at 2 GB and gives back nothing while it lives, and past roughly
// 25 MB of STEP text it runs out while meshing and returns every mesh empty. So a STEP file over BATCH_BYTES
// is cut into batches of its solids (stepSplit.ts), each read by a fresh instance, and the batches' trees are
// merged by name: a part split across batches lands in one group.
//
// A STEP part takes the name of its file's presentation layer as its tag (stepLayers.ts reads the layers from the
// text, as occt gives none), so the layers come in as classes.

import { type MeshFile, type MeshTreeGroup, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { decodeLatin1, NO_WASM, type MeshLine, type MeshPart } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import type { Occt, OcctLoader, OcctMesh, OcctNode, OcctParams, OcctResult } from "@rodeo.build/brep";
import { levelledOf, levelNamesOf, levelOfPart, readIgesText, rawDiagonal, unitCorrection, unitMillimetresOf, type IgesFile, type IgesLevelled, type UnitCorrection } from "./igesRead.ts";
import { textShapesOf, wireOfBytes, type IgesWire } from "./igesWire.ts";
import { srgbEncode, styledColours } from "./stepColours.ts";
import { splitStepWithShapes, withoutFaceUsages, type ProductShapes } from "./stepSplit.ts";
import { boxOfPositions, layerOfMesh, layersOfStep, type Box as Box2, type StepLayers } from "./stepLayers.ts";
import { layerOfPlacedBox, placedHitOf, placedOnOf, placedSolidsOf, type PlacedFile, type PlacedSolid } from "./stepAssembly.ts";
import { graphicalPmiOf, graphicalPmiSurfacesOf, pmiKeyOf, pmiSetsOf, type PmiLine, type PmiSets, type PmiSurface } from "./stepPmi.ts";
import { pmiClassesOf, savedViewsOf, shownInOf, type StepView } from "./stepViews.ts";
import { gunzip } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";

/** How far a triangle may stray from its surface, as a fraction of the shape's average bounding box. */
const DEFLECTION = 0.001;
/** The most a triangle may turn from its surface, in radians (about 14 degrees). */
const ANGULAR = 0.25;

/** A STEP file of more bytes than this is read in batches: well under the text OpenCascade reads at once. */
export const BATCH_BYTES = 12_000_000;

/** The settings for triangles straying at most `deflection` of a shape's size from it. */
const settings = (deflection: number): OcctParams => ({
  linearUnit: "millimeter",
  linearDeflectionType: "bounding_box_ratio",
  linearDeflection: deflection,
  angularDeflection: ANGULAR,
});

/** Options for reading: where progress is reported ("Reading part 3 of 9 of the STEP file") and the batch size in bytes. */
export interface ReadOptions {
  progress?: (text: string) => void;
  batch?: number;
}

/**
 * A STEP file's shapes as a tree of parts, in millimetres, z up. `load` gives an occt-import-js instance, a
 * fresh one for each batch of a big file. Throws with a plain reason when none can be read.
 */
export async function readStep(bytes: Uint8Array, load: OcctLoader, options: ReadOptions = {}): Promise<MeshFile> {
  // the text OpenCascade reads, in batches, and the schema note (stepBodyOf: step.wasm when it is in use, else stepBodyTs)
  const { said, batches: all, shapes } = stepBodyOf(bytes, options.batch ?? BATCH_BYTES);
  const file = await readShapes("STEP", all, (occt, b, p) => occt.ReadStepFile(b, p), load, options.progress, null, shapes);
  // the import says which application protocol the file's header names, so a model that reads oddly can be traced to it
  return said ? { ...file, warnings: [...(file.warnings ?? []), said] } : file;
}

/** What readStep reads of the file's text before OpenCascade: the batches, the whole file's product shapes when batched, and the schema note. */
export interface StepBody {
  readonly said: string | null;
  readonly batches: Uint8Array[];
  readonly shapes: ProductShapes | null;
}

/**
 * readStep's text side (stepBodyTs) through step.wasm once a program hands it the module (op 0 of ../rust); the same batches and note to the
 * bit either way. A Set crosses as an array and is rebuilt here.
 */
export function stepBodyOf(bytes: Uint8Array, batch: number): StepBody {
  const r = wasm.call(0, [bytes, batch]);
  if (r === NO_WASM) return stepBodyTs(bytes, batch);
  const o = r as { said: string | null; batches: Uint8Array[]; shapes: { groups: number[]; compound: number[] } | null };
  return { said: o.said, batches: o.batches, shapes: o.shapes ? { groups: new Set(o.shapes.groups), compound: new Set(o.shapes.compound) } : null };
}

/** The TypeScript of stepBodyOf (the fallback, and what the module is checked against). */
export function stepBodyTs(bytes: Uint8Array, batch: number): StepBody {
  const text = stepTextBytes(bytes);
  // the usages OpenCascade refuses are left out of the text it reads (stepSplit.ts); the header and the schema note are the file's own
  const body = withoutFaceUsages(text);
  // a batched read names and groups its solids as the whole read does, from the whole file's product shapes, which the
  // split reads from the same parse (splitStepWithShapes)
  const split = body.length > batch ? splitStepWithShapes(body, batch) : null;
  const all = split?.batches ?? [body];
  const shapes = split && all.length > 1 ? split.shapes : null;
  return { said: schemaNote(text), batches: all, shapes };
}

/**
 * An OpenCascade BREP file (.brep, .brp, the old .rle): the one shape BRepTools wrote, as a tree of parts. The file has
 * no unit; OpenCascade's own is the millimetre, so its numbers are taken as millimetres, z up. A file that is not a
 * BREP (no "CASCADE Topology" line near its start) is refused before occt reads it, as occt fails on it silently.
 */
export async function readBrep(bytes: Uint8Array, load: OcctLoader, options: ReadOptions = {}): Promise<MeshFile> {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 256));
  // BinTools' binary file starts "Open CASCADE Topology V1 (c) Open Cascade"; the text file has "CASCADE Topology V1, (c)
  // Matra-Datavision" on its first line or after Draw's "DBRep_DrawableShape"
  if (/^\s*Open CASCADE Topology/.test(head)) throw new Error("this is a binary BREP file, which Rodeo doesn't read: write it as text BREP (BRepTools::Write) or export STEP");
  const version = /^\s*(?:DBRep_DrawableShape\s+)?CASCADE Topology V(\d+)/.exec(head);
  if (!version) throw new Error("not an OpenCascade BREP file: it has no CASCADE Topology line");
  let file: MeshFile;
  try {
    file = await readShapes("BREP", [bytes], (occt, b, p) => occt.ReadBrepFile(b, p), load, options.progress);
  } catch (e) {
    // a shape of edges, wires or vertices only has nothing to mesh: say so rather than that it could not be read
    if (!/^Fa\s*$/m.test(new TextDecoder("latin1").decode(bytes))) throw new Error("this BREP file holds only edges, wires or points, no faces: Rodeo draws a BREP's faces");
    throw e;
  }
  return { ...file, warnings: [...(file.warnings ?? []), `BREP topology version ${version[1]}; no unit in the file, read as millimetres`] };
}

/**
 * A STEP file's bytes as Part 21 text. A zipped one (.stpz: a zip holding one .stp or .step file) is unzipped to
 * that member, and a gzipped one (the .stpZ of STEMFIE's and KiCad's libraries, which is gzip, not zip) is inflated.
 * Other bytes are given back as they are. A zip with no STEP member, or with several, is refused with the reason.
 */
export function stepTextBytes(bytes: Uint8Array): Uint8Array {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return gunzip(bytes);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) return bytes;
  let files: Map<string, () => Uint8Array>;
  try {
    files = unzip(bytes);
  } catch {
    throw new Error("the zipped STEP file is damaged");
  }
  const members = [...files.keys()].filter((name) => /\.(stp|step)$/i.test(name));
  if (members.length === 0) throw new Error("the zip holds no .stp or .step file");
  if (members.length > 1) throw new Error(`the zip holds ${members.length} .stp or .step files, not one`);
  return (files.get(members[0] as string) as () => Uint8Array)();
}

/** The application protocols a FILE_SCHEMA name stands for, by the name's start (the schema's own name is kept in the note). */
const PROTOCOL_OF_SCHEMA: [RegExp, string][] = [
  [/^CONFIG_CONTROL_DESIGN$/, "AP203 (configuration controlled design)"],
  [/^CONFIGURATION_CONTROL_3D_DESIGN_ED2|^AP203_CONFIGURATION_CONTROLLED_3D_DESIGN/, "AP203 edition 2 (configuration controlled 3D design)"],
  [/^AUTOMOTIVE_DESIGN_CC1/, "AP214 with its CC1 edition (automotive design)"],
  [/^AUTOMOTIVE_DESIGN\b/, "AP214 (automotive design)"],
  [/^AP242_/, "AP242 (managed model-based 3D engineering)"],
];

/** A note naming the file's schema from its header (FILE_SCHEMA) and the protocol it stands for; null when the header names none. */
export function schemaNote(text: Uint8Array): string | null {
  const head = decodeLatin1(text.subarray(0, 65536));
  const schema = /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/.exec(head)?.[1];
  if (schema === undefined) return null;
  const protocol = PROTOCOL_OF_SCHEMA.find(([re]) => re.test(schema))?.[1];
  return protocol ? `the file's schema is ${protocol}: ${schema}` : `the file's schema is ${schema}`;
}

/**
 * An IGES file's shapes as a tree of parts, as readStep reads a STEP file's (an IGES file is read whole). A part takes
 * the level of the solid or trimmed surface it is (igesRead.ts levelOfPart), as its tag: the level is a class, as a
 * STEP part's layer is.
 */
export async function readIges(bytes: Uint8Array, load: OcctLoader, options: ReadOptions = {}): Promise<MeshFile> {
  let corrected: UnitCorrection | null = null;
  const levels = levelsOfIges(bytes);
  // the file's own curves, points and notes, which occt does not mesh (igesWire.ts): beside its shapes, or alone when occt reads none
  const wire = wireOfBytes(bytes);
  const hasWire = wire !== null && wire.lines.length + wire.points.length + wire.texts.length > 0;
  let file: MeshFile;
  try {
    file = await readShapes("IGES", [bytes], (occt, b, p) => unitScaled(occt.ReadIgesFile(b, p), b, (c) => (corrected = c)), load, options.progress, levels);
  } catch (e) {
    if (!hasWire) throw e;
    return withWire({ parts: [], skipped: {}, frame: { mm: 1, yUp: false }, tree: { symbols: [], top: { parts: [], groups: [], instances: [] } } }, wire, true);
  }
  if (hasWire) file = withWire(file, wire, false);
  const c = corrected as UnitCorrection | null;
  if (c?.applied == null) return file;
  // the import says when Rodeo set the size right, so a model that still looks wrong can be reported
  const note = `scaled by ${+c.factor.toPrecision(4)}: OpenCascade read the file in ${unitWord(c.applied)}, its header says ${unitWord(c.applied * c.factor)}`;
  return { ...file, warnings: [...(file.warnings ?? []), note] };
}

/**
 * An IGES file's tree with its wireframe added on its top (lines, points and notes, in millimetres as the tree is), and
 * what the wireframe left out counted. The curves of surfaces' boundaries and physically dependent entities are drawn
 * through the shapes occt reads, so they count as left out only when `alone` (occt read no shapes).
 */
function withWire(file: MeshFile, wire: IgesWire, alone: boolean): MeshFile {
  const tree = file.tree;
  if (!tree) return file;
  const top = tree.top;
  const shapes = textShapesOf(wire);
  const skipped = { ...file.skipped };
  for (const [why, n] of Object.entries(wire.skipped)) {
    if (!alone && /^(surface boundary|physically dependent) /.test(why)) continue;
    skipped[why] = (skipped[why] ?? 0) + n;
  }
  return {
    ...file,
    skipped,
    tree: {
      ...tree,
      top: {
        ...top,
        ...(wire.lines.length ? { lines: [...(top.lines ?? []), ...wire.lines.map((l) => ({ points: l.points, closed: l.closed, ...(l.tag ? { tag: l.tag } : {}) }))] } : {}),
        ...(wire.points.length ? { points: [...(top.points ?? []), ...wire.points.map((q) => ({ at: [...q.at], ...(q.tag ? { tag: q.tag } : {}) }))] } : {}),
        ...(shapes.length ? { shapes: [...(top.shapes ?? []), ...shapes.map((sh) => ({ shape: sh.shape, ...(sh.tag ? { tag: sh.tag } : {}) }))] } : {}),
      },
    },
  };
}

/** An IGES file's levels: its solids and trimmed surfaces with their levels, the unit in millimetres, and the level names. */
interface IgesLevels {
  list: IgesLevelled[];
  unitMm: number;
  names: ReadonlyMap<number, string>;
}

/** The levels of an IGES file's solids and trimmed surfaces, in millimetres (null when the bytes are not a file Rodeo can read itself). */
function levelsOfIges(bytes: Uint8Array): IgesLevels | null {
  try {
    const file = readIgesText(new TextDecoder("latin1").decode(bytes));
    const list = levelledOf(file);
    return list.some((l) => l.level !== 0) ? { list, unitMm: unitMillimetresOf(file.global), names: levelNamesOf(file) } : null;
  } catch {
    return null;
  }
}

/** A unit's name for a note, from its millimetres (as unitCorrection's table gives them). */
function unitWord(mm: number): string {
  const names: [number, string][] = [[25.4, "inches"], [1, "millimetres"], [304.8, "feet"], [1609344, "miles"], [1000, "metres"], [1e6, "kilometres"], [0.0254, "mils"], [0.001, "microns"], [10, "centimetres"], [0.0000254, "microinches"]];
  return names.find(([u]) => Math.abs(mm / u - 1) < 1e-6)?.[1] ?? `units of ${mm} mm`;
}

/**
 * occt-import-js's IGES reading, scaled to the file's own unit where occt used another one. Rodeo trusts the file's
 * Global section (igesRead.ts): its own extent in its own units is set against occt's, and a ratio that is one
 * unit's factor (and not the file's) is taken out. A file Rodeo can't read itself is left as occt gives it.
 */
function unitScaled(r: OcctResult, bytes: Uint8Array, said: (c: UnitCorrection) => void): OcctResult {
  if (!r.success) return r;
  let file: IgesFile;
  try {
    file = readIgesText(new TextDecoder("latin1").decode(bytes));
  } catch {
    return r;
  }
  const raw = rawDiagonal(file);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const m of r.meshes) {
    const a = m.attributes.position.array;
    for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k] as number, a[i + k] as number);
      hi[k] = Math.max(hi[k] as number, a[i + k] as number);
    }
  }
  if (raw === null || !Number.isFinite(lo[0])) return r;
  const seen = Math.hypot(...[0, 1, 2].map((k) => (hi[k] as number) - (lo[k] as number)));
  const correction = unitCorrection(seen, raw, unitMillimetresOf(file.global));
  const { factor } = correction;
  if (factor !== 1) said(correction);
  if (factor !== 1) for (const m of r.meshes) for (let i = 0; i < m.attributes.position.array.length; i++) m.attributes.position.array[i] = (m.attributes.position.array[i] as number) * factor;
  return r;
}


/** A STEP piece's text that may hold more than B-rep solids and layers: tessellated geometry, PMI or its values. */
const STEP_MORE = /TESSELLATED|TRIANGULATED|COORDINATES_LIST|PRESENTATION_LAYER_ASSIGNMENT|ANNOTATION_|PROPERTY_DEFINITION|GEOMETRIC_TOLERANCE|DIMENSIONAL_SIZE|POLYLINE|CAMERA_MODEL_D3/;

/** The meshes of the piece being read, what was left out, and the piece's layers (a STEP piece's; null for IGES). */
interface Walk {
  meshes: readonly OcctMesh[];
  readonly skipped: Record<string, number>;
  layers: StepLayers | null;
  /** the file's B-rep solids placed in the top frame, with their layers (null when the piece has no layers or no metric unit) */
  placed: readonly PlacedSolid[] | null;
  /** a STEP piece's PMI values by product name (its Object Info sets), null when it has none */
  products: ReadonlyMap<string, PmiSets> | null;
  /** an IGES file's level of a part, by its name and box in millimetres (null for other formats) */
  levelOf: ((name: string, box: { lo: readonly number[]; hi: readonly number[] }) => number | undefined) | null;
  /** an IGES file's level names (its 406 form 3 definitions), by level number */
  levelNames: ReadonlyMap<number, string>;
  /** a batched STEP file's product groupings, from the whole file (splitStepWithShapes); null for a whole read or another format */
  shapes: ProductShapes | null;
}

type Rgb = NonNullable<MeshPart["color"]>;

/** The names occt gives a shape by its type, as a whole read names a part (SOLID, SHELL, COMPOUND). */
const SHAPE_TYPE_NAMES = new Set(["SOLID", "SHELL", "COMPOUND"]);

/** The name a whole read gives a solid of a product with several shape representations, by its STEP entity type (occt's shape type). */
const SHAPE_NAME = new Map<string, string>([
  ["MANIFOLD_SOLID_BREP", "SOLID"],
  ["BREP_WITH_VOIDS", "SOLID"],
  ["FACETED_BREP", "SOLID"],
  ["SHELL_BASED_SURFACE_MODEL", "SHELL"],
]);

/**
 * The file's pieces read and made into one tree of parts. occt throws, rather than saying so, on bytes it can't
 * read: that is the same refusal for a file, and for a batch it is counted as left out.
 */
async function readShapes(format: string, all: readonly Uint8Array[], read: (occt: Occt, bytes: Uint8Array, p: OcctParams) => OcctResult, load: OcctLoader, progress?: (text: string) => void, levels: IgesLevels | null = null, shapes: ProductShapes | null = null): Promise<MeshFile> {
  const refusal = new Error(`no shapes could be read from this ${format} file`);
  const walk: Walk = { meshes: [], skipped: {}, layers: null, placed: null, products: null, levelOf: levels ? (name, box) => levelOfPart(levels.list, levels.unitMm, name, box) : null, levelNames: levels?.names ?? new Map(), shapes };
  const top: MeshTreeNode = { parts: [], groups: [], instances: [] };
  // every product's PMI sets of the file, by batch: a set no part of the tree holds is counted as left out below
  const allPmiSets: PmiSets[] = [];
  // the file's PMI lines and surfaces, taken batch by batch (see below), and the keys of those taken so far
  const pmiLines: PmiLine[] = [];
  const pmiSurfaces: PmiSurface[] = [];
  const seenPmi = new Set<string>();
  const here = new Set<string>();
  // the file's saved views (stepViews.ts), each taken once: a batch keeps the entities a camera needs, so one may be in several;
  // and the views' draughting models each annotation occurrence is shown in, gathered from every batch (entity ids are the file's)
  const views: StepView[] = [];
  const seenViews = new Set<string>();
  const shownIn = new Map<number, Set<number>>();
  let meshCount = 0;
  for (let i = 0; i < all.length; i++) {
    const bytes = all[i] as Uint8Array;
    if (all.length > 1) progress?.(`Reading part ${i + 1} of ${all.length} of the ${format} file`);
    const occt = await load();
    let r: OcctResult | null = null;
    try {
      r = read(occt, bytes, settings(DEFLECTION));
    } catch {
      r = null;
    }
    const got: OcctResult | null = r && r.success ? r : null;
    const ok = got !== null;
    if (!ok && all.length > 1) walk.skipped["unread part"] = (walk.skipped["unread part"] ?? 0) + 1;
    // occt gives no layers, and none of a STEP file's tessellated geometry or PMI: those are read from the piece's own
    // text (stepLayers.ts, stepTessellated.ts, stepPmi.ts). Only a piece that holds them reads its entities (a parse)
    const text = format === "STEP" ? new TextDecoder("latin1").decode(bytes) : "";
    const more = format === "STEP" && STEP_MORE.test(text);
    // a batched read also places its solids (for the names and groups a whole read gives them), so it reads the layers of every batch
    const layers = more || shapes !== null ? layersOfStep(text) : null;
    walk.layers = layers && text.includes("PRESENTATION_LAYER_ASSIGNMENT") ? layers : null;
    // the solids as the file places them: a mesh takes the layer of the solid it is, by where it sits, and its product's PMI
    const placed: PlacedFile | null = layers ? placedSolidsOf(layers) : null;
    walk.placed = placed ? placed.solids.filter((s) => s.kind === "brep") : null;
    walk.products = layers ? pmiSetsOf(layers, walk.skipped) : null;
    for (const sets of walk.products?.values() ?? []) allPmiSets.push(sets);
    walk.meshes = got ? got.meshes : [];
    const piece: MeshTreeNode = { parts: [], groups: [], instances: [] };
    if (got) collect(got.root, piece, walk);
    const tess = placed ? tessellatedTreeOf(placed, text, walk.skipped, walk.products) : { node: null, count: 0 };
    if (tess.node) mergeInto(piece, tess.node);
    // an annotation's lines and surfaces are read from every batch: the skeleton keeps a surface in each batch, but its
    // annotation's holder is in one, so each batch gives what it links, and one taken from an earlier batch is not taken again.
    // The skips are counted from the first batch only, as they were before batches
    if (layers) {
      const skips: Record<string, number> = {};
      const lines = graphicalPmiOf(layers, skips).filter((l) => takeNew(seenPmi, lineKey(l), here));
      const surfaces = graphicalPmiSurfacesOf(layers, skips).filter((x) => takeNew(seenPmi, surfaceKey(x), here));
      if (i === 0) for (const [why, n] of Object.entries(skips)) walk.skipped[why] = (walk.skipped[why] ?? 0) + n;
      pmiLines.push(...lines);
      pmiSurfaces.push(...surfaces);
      const found = savedViewsOf(layers, i === 0 ? walk.skipped : {});
      for (const v of found) {
        const key = `${v.name}|${v.location.join(",")}|${v.direction.join(",")}`;
        if (seenViews.has(key)) continue;
        seenViews.add(key);
        views.push(v);
      }
      const models = found.flatMap((v) => (v.draughtingModel !== undefined ? [v.draughtingModel] : []));
      for (const [o, at] of shownInOf(layers, models)) {
        const into = shownIn.get(o);
        if (into) for (const m of at) into.add(m);
        else shownIn.set(o, at);
      }
    }
    for (const key of here) seenPmi.add(key);
    here.clear();
    if (!ok && all.length === 1 && tess.count === 0) throw refusal;
    meshCount += (got ? got.meshes.length : 0) + tess.count;
    mergeInto(top, piece);
  }
  if (meshCount === 0) throw refusal;
  // each annotation on a class by the saved views that show it, and each view showing only its own (stepViews.ts)
  const sorted = pmiClassesOf(views, shownIn, [...pmiLines, ...pmiSurfaces].map((x) => x.occurrence));
  if (pmiLines.length > 0 || pmiSurfaces.length > 0) top.groups.push(pmiGroupOf(pmiLines, pmiSurfaces, sorted.classOf));
  countPmiHeldByNoPart(top, allPmiSets, walk.skipped);
  return { parts: [], skipped: walk.skipped, frame: { mm: 1, yUp: false }, tree: { symbols: [], top }, ...(sorted.views.length ? { views: { named: sorted.views, model: [] } } : {}) };
}

/** A PMI line's identity across batches: its annotation's tag and its points. */
function lineKey(l: MeshLine): string {
  return `${l.tag ?? ""}|${JSON.stringify(l.points)}`;
}

/** A PMI surface's identity across batches: its annotation's name and tag, and its triangles. */
function surfaceKey(x: PmiSurface): string {
  return `${x.tag}|${x.name}|${JSON.stringify(x.triangles)}`;
}

/**
 * Whether an item is new to the batches so far: not in `seen` (the keys of earlier batches). The key is noted in `here`,
 * so an item twice in one batch is kept twice, as it was in the file.
 */
function takeNew(seen: ReadonlySet<string>, key: string, here: Set<string>): boolean {
  here.add(key);
  return !seen.has(key);
}

/**
 * The one placed solid whose centre a mesh's centre is near, or undefined when none is or several are that are not one product's. occt meshes a solid in pieces
 * (a face group each) and the placed box is the vertex box, so a mesh's centre is off a solid's by a little: near is within 5% of
 * the solid's own diagonal. Solids of one product on one spot are that product, so they name it.
 */
function placedNearOf(placed: readonly PlacedSolid[], box: Box2): PlacedSolid | undefined {
  const centre = (b: Box2): number[] => [0, 1, 2].map((k) => ((b.lo[k] as number) + (b.hi[k] as number)) / 2);
  const c = centre(box);
  const near = placed.filter((p) => {
    if (p.kind !== "brep") return false;
    const pc = centre(p.box);
    const diag = Math.hypot(...[0, 1, 2].map((k) => (p.box.hi[k] as number) - (p.box.lo[k] as number)));
    const tol = Math.max(0.5, 0.05 * diag);
    return [0, 1, 2].every((k) => Math.abs((pc[k] as number) - (c[k] as number)) <= tol);
  });
  if (near.length === 1) return near[0];
  // twins: solids of one product that sit on one spot (a part modelled twice in place) name that product, so take its first
  const first = near[0];
  return first && near.length > 1 && near.every((p) => p.product === first.product && p.definition === first.definition) ? first : undefined;
}

/**
 * Counts the tolerances and dimensions of PMI sets that no part of the tree holds (their product has no shape in the file): they
 * are left out, and counted so, rather than drawn nowhere.
 */
function countPmiHeldByNoPart(top: MeshTreeNode, sets: readonly PmiSets[], skipped: Record<string, number>): void {
  const held = new Set<object>();
  const visit = (n: MeshTreeNode): void => {
    for (const p of n.parts) {
      const s = (p.extras as { step?: { sets?: object } } | undefined)?.step?.sets;
      if (s) held.add(s);
    }
    for (const g of n.groups) visit(g);
  };
  visit(top);
  for (const s of sets) {
    if (held.has(s)) continue;
    // each tolerance and dimension is a numbered line (stepPmi.ts); a dimension's plus-minus limits are on its line
    for (const prop of s["Tolerances and dimensions"] ?? []) {
      const reason = /^Tolerance \d+$/.test(prop.name) ? "geometric tolerance on a product with no part" : /^Dimension \d+$/.test(prop.name) ? "dimension on a product with no part" : null;
      if (reason) skipped[reason] = (skipped[reason] ?? 0) + 1;
      const limits = reason === "dimension on a product with no part" ? (String(prop.value).match(/[+−][\d.e-]+\/[+−][\d.e-]+|\bfit /g) ?? []).length : 0;
      if (limits > 0) skipped["plus-minus tolerance on a product with no part"] = (skipped["plus-minus tolerance on a product with no part"] ?? 0) + limits;
    }
  }
}

/**
 * Adds a piece's tree to `into`: its parts to its parts, and each of its groups to the group of the same name
 * `into` already holds (a group named as one an earlier piece had is the same group), else as it is.
 */
function mergeInto(into: MeshTreeNode, from: MeshTreeNode): void {
  const before = [...into.groups];
  into.parts.push(...from.parts);
  for (const group of from.groups) {
    const same = before.find((g) => g.name === group.name);
    if (same) mergeInto(same, group);
    else into.groups.push(group);
  }
}

/**
 * A node's meshes as parts of `into`, and the nodes under it: a node with nodes under it is a group, a leaf's
 * meshes go in the node holding it, as an assembly's single parts do.
 */
function collect(node: OcctNode, into: MeshTreeNode, walk: Walk): void {
  for (const i of node.meshes) {
    const mesh = walk.meshes[i];
    if (!mesh) continue;
    const name = node.name || mesh.name;
    // the layer the file puts the mesh's solid on becomes its tag, the class it comes in
    const box = walk.placed || walk.layers || walk.levelOf ? boxOfPositions(mesh.attributes.position.array) : null;
    // the solid the mesh is, by the solid's own vertices lying on the mesh (placedOnOf), when one does
    const on = walk.placed && box ? placedOnOf(walk.placed, mesh.attributes.position.array) : undefined;
    // a mesh takes its solid's layer where its place settles it, else the layer of its product's name
    const placedLayer = on ? on.layer : walk.placed && box ? layerOfPlacedBox(walk.placed, box) : undefined;
    const layer = placedLayer !== undefined ? placedLayer : walk.layers && box ? layerOfMesh(walk.layers, name, box) : walk.levelOf && box ? walkLevel(walk.levelOf(name, box), walk.levelNames) : undefined;
    // the product the mesh's solid is (by its place), else the mesh's own name: its PMI values go on its parts
    const hit = on ?? (walk.placed && box ? placedHitOf(walk.placed, box) ?? placedNearOf(walk.placed, box) : undefined);
    const sets = walk.products?.get(hit ? pmiKeyOf(hit.product, hit.definition) : name);
    const extras = sets ? { extras: { step: { sets } } } : {};
    const partName = typedNameOf(walk, hit) ?? name;
    for (const part of partsOf(mesh, partName, walk)) into.parts.push({ ...part, ...extras, ...(typeof layer === "string" ? { tag: layer } : {}) });
  }
  for (const child of node.children) {
    // a leaf of a product with several items is a group of them in a whole read, so a batch's leaf is one too (typedNameOf)
    if (child.children.length === 0 && !typedLeaf(child, walk)) {
      collect(child, into, walk);
      continue;
    }
    const group: MeshTreeGroup = { name: child.name, parts: [], groups: [], instances: [] };
    collect(child, group, walk);
    if (holdsParts(group)) into.groups.push(group);
  }
}

/** An IGES level as a tag: its name from the file's level definitions, else its number ("Level 3"); undefined when no entity settles it. */
function walkLevel(level: number | undefined, names: ReadonlyMap<number, string>): string | undefined {
  if (level === undefined) return undefined;
  return names.get(level) ?? `Level ${level}`;
}

/** Whether a container holds a part, its own or in a group under it. */
function holdsParts(node: MeshTreeNode): boolean {
  return node.parts.length > 0 || node.groups.some(holdsParts);
}

/**
 * The name a batched read gives a solid whose product holds two or more items in the whole file (shapeItemCountsOf): the
 * solid's shape type (SOLID, SHELL), as a whole read names it under its product group. Undefined for any other solid, and
 * for a whole read, which names its parts itself.
 */
function typedNameOf(walk: Walk, hit: PlacedSolid | undefined): string | undefined {
  if (!walk.shapes || !hit || hit.type === undefined || !walk.shapes.groups.has(hit.definition)) return undefined;
  return walk.shapes.compound.has(hit.shape) ? "COMPOUND" : SHAPE_NAME.get(hit.type);
}

/** Whether a leaf node holds a mesh of a solid that typedNameOf names: such a leaf is a group of its parts, as in a whole read. */
function typedLeaf(node: OcctNode, walk: Walk): boolean {
  const placed = walk.placed;
  if (!walk.shapes || !placed) return false;
  // a leaf that occt named as a shape type is a shape of its own (the batch holds one of a product's shapes), not the product
  if (SHAPE_TYPE_NAMES.has(node.name)) return false;
  return node.meshes.some((i) => {
    const mesh = walk.meshes[i];
    if (!mesh) return false;
    const pos = mesh.attributes.position.array;
    const box = boxOfPositions(pos);
    const hit = placedOnOf(placed, pos) ?? placedHitOf(placed, box) ?? placedNearOf(placed, box);
    return typedNameOf(walk, hit) !== undefined;
  });
}

/** A mesh's triangles, one part per colour its faces have, each named as the shape is. */
function partsOf(mesh: OcctMesh, name: string, walk: Walk): MeshPart[] {
  const pos = mesh.attributes.position.array;
  const idx = mesh.index.array;
  const triangles = Math.floor(idx.length / 3);
  const vertices = Math.floor(pos.length / 3);
  const shape = mesh.color ? rgb(mesh.color) : undefined;
  // each triangle's colour: its brep face's where the file gives it one, else the shape's
  const colour = new Array<Rgb | undefined>(triangles).fill(shape);
  for (const face of mesh.brep_faces) {
    if (!face.color) continue;
    const c = rgb(face.color);
    for (let t = Math.max(0, face.first); t <= Math.min(face.last, triangles - 1); t++) colour[t] = c;
  }
  const parts = new Map<string, MeshPart>();
  for (let t = 0; t < triangles; t++) {
    const [a, b, c] = [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]];
    if (a === b || b === c || a === c || !(a < vertices && b < vertices && c < vertices)) {
      walk.skipped["bad face"] = (walk.skipped["bad face"] ?? 0) + 1;
      continue;
    }
    const k = colour[t];
    const key = k ? `${k.r},${k.g},${k.b}` : "";
    let part = parts.get(key);
    if (!part) {
      part = { name, faces: [], ...(k ? { color: k } : {}) };
      parts.set(key, part);
    }
    part.faces.push([...corner(pos, a), ...corner(pos, b), ...corner(pos, c)]);
  }
  return [...parts.values()];
}

/** The x, y, z of a vertex. */
function corner(pos: readonly number[], i: number): number[] {
  return [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
}

/** occt's colour triple as a colour: linear light, which the file's own numbers are encoded back to as sRGB (stepColours.ts), each channel kept to 0..1. */
function rgb(c: readonly [number, number, number]): Rgb {
  const clamp = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
  const srgb = (v: number): number => srgbEncode(clamp(v));
  return { r: srgb(c[0]), g: srgb(c[1]), b: srgb(c[2]) };
}

/** The tessellated bodies of a placed file as a tree (each body in the groups its products make), its triangles placed, and how many triangles it holds. */
function tessellatedTreeOf(file: PlacedFile, text: string, skipped: Record<string, number>, products: ReadonlyMap<string, PmiSets> | null): { node: MeshTreeNode | null; count: number } {
  for (const [reason, n] of Object.entries(file.skipped)) skipped[reason] = (skipped[reason] ?? 0) + n;
  if (file.copies > 0) skipped["tessellated copy of a solid"] = (skipped["tessellated copy of a solid"] ?? 0) + file.copies;
  const bodies = file.solids.filter((s) => s.kind === "tessellated");
  if (bodies.length === 0) return { node: null, count: 0 };
  // a colour the file gives a body or one of its faces, as written (sRGB), by the entity it styles
  const colours = new Map<number, Rgb>();
  for (const c of styledColours(text)) colours.set(c.item, { r: c.color[0], g: c.color[1], b: c.color[2] });
  const top: MeshTreeNode = { parts: [], groups: [], instances: [] };
  let count = 0;
  for (const body of bodies) {
    let into = top;
    for (const name of body.path) {
      let group = into.groups.find((g) => g.name === name);
      if (!group) {
        group = { name, parts: [], groups: [], instances: [] };
        into.groups.push(group);
      }
      into = group;
    }
    const name = body.product || "Body";
    const sets = products?.get(pmiKeyOf(body.product, body.definition));
    const extras = sets ? { extras: { step: { sets } } } : {};
    const parts = new Map<string, MeshPart>();
    for (const face of body.faces ?? []) {
      const c = colours.get(face.id) ?? colours.get(body.shape);
      const key = c ? `${c.r},${c.g},${c.b}` : "";
      let part = parts.get(key);
      if (!part) {
        part = { name, faces: [], ...(c ? { color: c } : {}), ...(body.layer ? { tag: body.layer } : {}), ...extras };
        parts.set(key, part);
      }
      for (const t of face.triangles) {
        part.faces.push(t);
        count++;
      }
    }
    into.parts.push(...parts.values());
  }
  return { node: top, count };
}

/**
 * The graphical PMI as one group on the class "PMI", a group in it for each annotation (by the name of the plane or
 * callout it is drawn on, which graphicalPmiOf gives as each line's tag), so a file's dozens of annotations don't each
 * make a class of their own. Each line and surface is on the class `classOf` gives its occurrence (by the saved views that
 * show it, stepViews.ts pmiClassesOf), else on "PMI".
 */
function pmiGroupOf(lines: readonly PmiLine[], surfaces: readonly PmiSurface[], classOf: ReadonlyMap<number, string>): MeshTreeGroup {
  const byName = new Map<string, MeshTreeGroup>();
  const groupOf = (name: string): MeshTreeGroup => {
    let g = byName.get(name);
    if (!g) byName.set(name, (g = { name, parts: [], groups: [], instances: [], lines: [], tag: "PMI" }));
    return g;
  };
  for (const { occurrence, ...l } of lines) groupOf(l.tag ?? "PMI").lines!.push({ ...l, tag: classOf.get(occurrence) ?? "PMI" });
  // a triangulated surface is a part of its PMI class, named for its annotation, in the group of the plane it is drawn on
  for (const s of surfaces) groupOf(s.tag).parts.push({ name: s.name || "PMI surface", faces: s.triangles, tag: classOf.get(s.occurrence) ?? "PMI" });
  return { name: "PMI", parts: [], groups: [...byName.values()], instances: [], tag: "PMI" };
}
