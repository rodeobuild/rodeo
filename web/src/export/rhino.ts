// Rhino .3dm export, the writing side (no DOM). export3dm writes a Rhino file, z up, in millimetres, or in metres
// when the model reaches more than 100 m from the origin (a site), through
// rhino3dm (openNURBS compiled to WebAssembly; the app loads it and passes it in): a Rhino layer per design
// layer, with a sublayer per class its objects use ("Layer::Class"); each 3D object piece that is an upright
// prism (an extrude, a slab, a plain wall, an imported building: prism.ts) as a capped extrusion with its holes,
// a closed solid whose faces show only their edges, each flat piece (one plane, facing one way: a floor, Site
// Context's water and paths on flat ground: flat.ts) as a trimmed planar surface for each of its parts, with its
// holes, and each other piece as a mesh, its coplanar triangle pairs
// as quads and its normals split where faces meet at a crease, so none shows the diagonals of the triangles
// the 3D view draws (each extrusion keeps that mesh as its render mesh, for readers that only read meshes); each
// named after its object and coloured by it; each symbol as a block definition of its objects' solids and
// meshes (and the blocks placed in it), on the sublayers of the first layer that places it, and each instance as
// a block instance through its matrix; and the 2D objects that stand for nothing in 3D as lines, polylines (a
// closed one repeats its first point, and a fill's outline round its holes comes apart into its rings, its cuts
// left out; a site model's contours at their heights, named by them), circles and arcs (a sampled polyline when
// elliptical), points and text. Text is a text dot, since
// rhino3dm can't make a text entity: a dot is drawn the same size on screen however near, so its size is the
// text's in points (its world size over its layer's scale), whole and at least 3, and it keeps no rotation.
// Each piece's look is a Rhino render material, one per distinct colour, opacity and texture the pieces use, given
// to each object that uses it: its colour as the diffuse colour, its opacity as the transparency (1 − opacity), and
// its drawing texture (a PNG or JPEG the drawing holds) embedded in the file and named by the bitmap texture, with
// the piece's (u, v) as its render mesh's texture coordinates, so Rhino's Rendered mode shows the colours, the glass
// and the pictures. The drawing's saved views are Rhino named views (each camera as a viewport: its place, its
// target, its frustum), so the Rhino reader brings them back. Linetypes are not written: rhino3dm can add one, but
// can't give an object a linetype of its own (ObjectAttributes has no linetype index in its binding).
// Imports nothing from rhino3dm at run time, so it can be checked under Node.

import earcut from "earcut";
import { arcPoint } from "@rodeo.build/vwx/bounds";
import type { Pt, Shape, VwxDocument } from "@rodeo.build/vwx/types";
import { ringsOf, type FlatObject, type Model3D, type ModelObject, type ModelPiece } from "@rodeo.build/vwx/scene3d";
import { flatOf, type Flat, type FlatRegion } from "./flat.ts";
import { prismOf, type Prism } from "./prism.ts";
import { matchRhino, type RhinoPrints } from "./rhinoTrip.ts";
import { HIDDEN_TAG, mmPerUnit, type Rhino } from "../import/rhino.ts";
import type { Brep, Extrusion, File3dm, GeometryBase, InstanceReference, Mesh, ObjectAttributes, Plane, Transform } from "rhino3dm";

/**
 * A model reaching further than this from the origin (mm) is written in metres, else in millimetres. Rhino works to
 * the file's tolerance, and its Make2D, intersections and booleans lose whole objects when the numbers grow too
 * large for it (McNeel: model architecture in metres, near the origin); a Site Context area spans kilometres.
 */
export const METRES_BEYOND_MM = 100_000;
/** The file's absolute tolerance in its own units: 0.001 mm for a model in millimetres, 1 mm for one in metres. */
const TOLERANCE = 0.001;

/** Segments a sampled ellipse or elliptical arc takes. */
const ELLIPSE_SEGMENTS = 64;
/** The smallest text dot size rhino3dm keeps (points); smaller ones read back as its default. */
const MIN_DOT_POINTS = 3;
/** The size of a text whose shape gives none (points). */
const DEFAULT_POINTS = 10;
/** Millimetres in a point. */
const MM_PER_PT = 25.4 / 72;
/** Faces meeting at a corner at more than this angle (30°, its cosine) keep normals of their own there: a crease. */
const CREASE = Math.cos((30 * Math.PI) / 180);
/** Two triangles become a quad when their normals are within 2° (its cosine)... */
const QUAD_FLAT = Math.cos(Math.PI / 90);
/** ...and every corner of the quad turns by more than 1° (its sine), so it is convex with no corner on a straight run. */
const QUAD_TURN = Math.sin(Math.PI / 180);

/** A picture a piece's texture shows, by the drawing's texture index (ResourceInfo.index): its name and its PNG or JPEG file. */
export interface RhinoTexture {
  readonly index: number;
  readonly name: string;
  readonly image: Uint8Array;
}

/** A saved view's camera as the 3D view keeps one (mm, z up): the eye (perspective) or the centre (orthogonal), and the target. */
export interface RhinoCamera {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  /** the angle up the view, degrees (perspective) */
  readonly fov: number;
  /** the orthogonal view's half height, mm */
  readonly half: number;
  readonly projection: "perspective" | "orthogonal";
  /** the view's width over its height */
  readonly aspect: number;
}

/** A saved view the drawing keeps, written as a Rhino named view under its name. */
export interface RhinoSavedView {
  readonly name: string;
  readonly camera: RhinoCamera;
}

/**
 * The model as export3dm takes it: a Model3D, with the pictures its textured pieces show (`textures`, by the index
 * the pieces give) and the drawing's saved views (`views`). A piece whose texture has no picture here keeps its colour
 * and opacity only.
 */
export type RhinoModel = Model3D & {
  readonly textures?: readonly RhinoTexture[];
  readonly views?: readonly RhinoSavedView[];
};

/** The drawing's textures that have a picture, as export3dm takes them (RhinoModel's `textures`). */
export function rhinoTexturesOf(doc: Pick<VwxDocument, "resources">): RhinoTexture[] {
  return doc.resources().flatMap((r) => (r.kind === "texture" && r.image ? [{ index: r.index, name: r.name, image: r.image }] : []));
}

/** The Rhino versions export3dm writes, oldest first: the file a Rhino of that version (and any newer) opens. Rhino 1 files can't be written. */
export const RHINO_VERSIONS = ["2", "3", "4", "5", "6", "7", "8"] as const;
export type RhinoVersion = (typeof RHINO_VERSIONS)[number];
/** The version written when none is asked for: the newest, as before. */
export const RHINO_DEFAULT: RhinoVersion = "8";
/** The first Rhino with extrusion objects (Rhino 5): older files take a prism as a mesh. */
const FIRST_EXTRUSIONS = 5;

/**
 * The Rhino file a drawing was opened from, for writing the drawing back over it (rhinoTrip.ts): its bytes, its
 * objects as they came in, and every 2D object on the layers written (flatOf with `every`), for knowing which of
 * the file's objects are still there.
 */
export interface RhinoOver {
  readonly bytes: Uint8Array;
  readonly prints: RhinoPrints;
  readonly every: readonly FlatObject[];
}

/**
 * The drawing as a Rhino file (.3dm bytes), in millimetres, or in metres when it reaches more than METRES_BEYOND_MM
 * from the origin: `model`'s pieces as extrusions where they are upright prisms and meshes where not, and `flat`'s
 * 2D objects as linework and text, each on a layer named after its design layer (`layerNames` names the layers
 * that only have flat objects) under a sublayer for its class. The objects in a group are put in a Rhino group
 * named after it, and in the groups holding that one, as Rhino nests groups. The model's symbols are block
 * definitions, and an object placing one a block instance. With `over`, the drawing is written over the Rhino
 * file it was opened from instead (exportOver).
 */
export function export3dm(
  model: RhinoModel,
  flat: readonly FlatObject[],
  layerNames: ReadonlyMap<string, string>,
  rhino: Rhino,
  version: RhinoVersion = RHINO_DEFAULT,
  over?: RhinoOver,
): Uint8Array {
  if (!RHINO_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write Rhino ${String(version)} (it writes ${RHINO_VERSIONS.join(", ")})`);
  try {
    return over ? exportOver(model, flat, rhino, version, over) : exportNew(model, flat, layerNames, rhino, version);
  } catch (err) {
    // rhino3dm's memory stops at 2 GB (how it is built), and past that it aborts rather than throwing; it is no use
    // after that, and the caller lets go of it
    if (err instanceof WebAssembly.RuntimeError || /\bAborted\(/.test(String(err))) {
      const objects = model.layers.reduce((n, l) => n + l.objects.length, 0) + flat.length;
      throw new Error(`this drawing (${objects.toLocaleString("en")} objects) needs more than the 2 GB the Rhino writer (rhino3dm) can hold; export fewer layers at a time`);
    }
    throw err;
  }
}

/** export3dm for a new file. */
function exportNew(model: RhinoModel, flat: readonly FlatObject[], layerNames: ReadonlyMap<string, string>, rhino: Rhino, version: RhinoVersion): Uint8Array {
  const file = new rhino.File3dm();
  const metres = reach(model, flat) > METRES_BEYOND_MM;
  // the file's units for a millimetre
  const k = metres ? 0.001 : 1;
  const settings = file.settings();
  settings.modelUnitSystem = metres ? rhino.UnitSystem.Meters : rhino.UnitSystem.Millimeters;
  settings.modelAbsoluteTolerance = TOLERANCE;
  free(settings);
  try {
    const placedOn = symbolLayers(model);
    const at = addLayers(file, rhino, model, flat, layerNames, placedOn);
    const looks = looksOf(file, rhino, model.textures ?? []);
    writeModel(file, rhino, model, flat, k, version, (layerId, className) => at.get(keyOf(layerId, className)) ?? 0, placedOn, null, looks);
    writeViews(file, rhino, model.views ?? [], k);
    return written(file, rhino, version);
  } finally {
    try {
      free(file);
    } catch {
      // an aborted rhino3dm can't free anything; it goes as a whole
    }
  }
}

/**
 * The drawing written over the Rhino file it was opened from, in that file's units: every object of the file the
 * drawing still has unchanged stays as Rhino saved it (a polysurface, an extrusion, a NURBS curve, with its material,
 * layer, groups and hidden state), moved to the layer of its class where that changed; those the drawing no longer
 * has (deleted, changed, or hidden) are taken out; and the drawing's own objects, the changed ones among them, are
 * written as export3dm writes them, each on the file's layer whose path is its class (None on Default), or a layer
 * named after a class the file hasn't. A symbol that is still one of the file's blocks places that block. Whatever
 * the file has that Rodeo doesn't read (hatches, dimensions, SubD, lights, views, render settings) is left as it is.
 */
function exportOver(model: Model3D, flat: readonly FlatObject[], rhino: Rhino, version: RhinoVersion, over: RhinoOver): Uint8Array {
  const file = rhino.File3dm.fromByteArray(over.bytes);
  if (!file) throw new Error("the Rhino file this drawing was opened from can't be read");
  try {
    const settings = file.settings();
    const k = 1 / mmPerUnit(rhino, settings.modelUnitSystem);
    free(settings);
    const match = matchRhino(over.prints, model, over.every);
    const objects = file.objects();
    for (const id of match.gone) objects.delete(id);
    const layerFor = fileLayers(file, rhino);
    // the class each object of the drawing is in now, and the colour its faces show
    const now = new Map<string, { className: string; color?: string }>();
    for (const l of model.layers) for (const o of l.objects) now.set(o.id, { className: o.className, color: o.pieces[0]?.color });
    for (const f of over.every) if (f.id) now.set(f.id, { className: f.className });
    for (const [id, print] of match.kept) {
      const o = now.get(id);
      if (!o) continue;
      const moved = o.className !== (print.tag ?? "None");
      const recoloured = print.color !== undefined && o.color !== undefined && o.color !== print.color;
      if (!moved && !recoloured) continue;
      const obj = objects.findId(print.id);
      if (!obj) continue;
      const attrs = obj.attributes();
      try {
        if (moved) attrs.layerIndex = layerFor(o.className);
        if (recoloured) {
          attrs.colorSource = rhino.ObjectColorSource.ColorFromObject;
          attrs.objectColor = rgbOf(o.color!);
          // it prints in the colour it shows, as a Rodeo object has one colour (Rhino's default prints in the layer's print colour)
          attrs.plotColorSource = rhino.ObjectPlotColorSource.PlotColorFromDisplay;
        }
      } finally {
        free(attrs);
        free(obj);
      }
    }
    const fresh: Model3D = {
      layers: model.layers.map((l) => ({ ...l, objects: l.objects.filter((o) => !match.kept.has(o.id)) })),
      ...(model.symbols ? { symbols: model.symbols } : {}),
    };
    // every 2D object the drawing has that the file hasn't, the plan drawings beside meshes too (each was a curve
    // of the file's), and what the export adds of its own (a site model's contours)
    const flatFresh = [...over.every.filter((f) => !f.id || !match.kept.has(f.id)), ...flat.filter((f) => !f.id)];
    // the write-back gives its new objects no materials yet (their pictures would need the file's own texture table)
    writeModel(file, rhino, fresh, flatFresh, k, version, (_, className) => layerFor(className), symbolLayers(fresh), match.blocks, null);
    // Rhino 4 and older have no extrusions, and openNURBS leaves one out of their files: the file's own go as polysurfaces
    if (Number(version) < FIRST_EXTRUSIONS) extrusionsAsBreps(file, rhino);
    return written(file, rhino, version);
  } finally {
    free(file);
  }
}

/**
 * A file's layer for a class, by its index: the layer whose full path is the class's name (None and the class
 * of objects hidden in Rhino on Default, else the first layer), or one made at the top level, named after it.
 */
function fileLayers(file: File3dm, rhino: Rhino): (className: string) => number {
  const table = file.layers();
  const byPath = new Map<string, number>();
  const top = new Set<string>();
  for (let i = 0; i < table.count; i++) {
    const l = table.get(i);
    try {
      byPath.set(l.fullPath.toLowerCase(), i);
      if (!l.fullPath.includes("::")) top.add(l.name.toLowerCase());
    } finally {
      free(l);
    }
  }
  return (className) => {
    const key = className === "None" || className === HIDDEN_TAG ? "default" : className.toLowerCase();
    let i = byPath.get(key);
    if (i === undefined && key === "default") i = table.count ? 0 : undefined;
    if (i === undefined) {
      i = addLayer(file, rhino, uniqueName(className, "Layer", top), null).index;
      byPath.set(key, i);
    }
    return i;
  };
}

/** Each of a file's extrusions (not those in its blocks) made a polysurface, keeping its attributes. */
function extrusionsAsBreps(file: File3dm, rhino: Rhino): void {
  const objects = file.objects();
  const ids: string[] = [];
  for (let i = 0; i < objects.count; i++) {
    const o = objects.get(i);
    const a = o.attributes();
    const g = o.geometry();
    try {
      if (g instanceof rhino.Extrusion && !a.isInstanceDefinitionObject) ids.push(a.id);
    } finally {
      free(g);
      free(a);
      free(o);
    }
  }
  for (const id of ids) {
    const o = objects.findId(id);
    if (!o) continue;
    const a = o.attributes();
    const g = o.geometry() as Extrusion;
    const brep = g.toBrep(true);
    try {
      if (!brep) continue;
      objects.delete(id);
      objects.addBrep(brep, a);
    } finally {
      free(brep);
      free(g);
      free(a);
      free(o);
    }
  }
}

/** The file's bytes, as the Rhino `version` asked for saves it. */
function written(file: File3dm, rhino: Rhino, version: RhinoVersion): Uint8Array {
  if (version === RHINO_DEFAULT) return file.toByteArray();
  // an older Rhino's archive: openNURBS writes each object as that version stored it
  const options = new rhino.File3dmWriteOptions();
  try {
    options.version = Number(version);
    return file.toByteArrayOptions(options);
  } finally {
    free(options);
  }
}

/**
 * Writes the model's objects and 2D objects into `file`, `k` file units to the millimetre, each on the layer
 * `index` gives for its design layer and class (`placedOn` the first layer placing each symbol): pieces as solids,
 * flat surfaces and meshes, symbols as blocks (where `known` doesn't give a block of the file's that a symbol
 * already is; only the symbols something written places, then), instances as block instances, groups as Rhino
 * groups and 2D objects as curves, points and text dots.
 */
function writeModel(
  file: File3dm,
  rhino: Rhino,
  model: Model3D,
  flat: readonly FlatObject[],
  k: number,
  version: RhinoVersion,
  index: (layerId: string, className: string) => number,
  placedOn: readonly string[],
  known: readonly (string | null)[] | null,
  looks: Looks | null,
): void {
  const objects = file.objects();
  const blocks = addBlocks(file, rhino, model, k, (s, className) => index(placedOn[s], className), Number(version) >= FIRST_EXTRUSIONS, known, looks);
  const groups = new Map<string, number>();
  const groupTable = file.groups();
  const groupOf = (group: { id: string; name: string }): number => {
    let i = groups.get(group.id);
    if (i === undefined) {
      const g = new rhino.Group();
      g.name = group.name;
      groupTable.add(g);
      free(g);
      i = groupTable.count - 1;
      groups.set(group.id, i);
    }
    return i;
  };
  for (const layer of model.layers) {
    for (const obj of layer.objects) {
      if (obj.instance) {
        const ref = blockOf(rhino, blocks, obj, k);
        if (!ref) continue;
        const attrs = attributes(rhino, index(layer.id, obj.className), undefined, obj.name);
        for (const g of obj.groups ?? []) attrs.addToGroup(groupOf(g));
        try {
          objects.addInstanceObject(ref, attrs);
        } finally {
          free(ref);
          free(attrs);
        }
        continue;
      }
      for (const piece of obj.pieces) {
        const textured = looks?.textured(piece) ?? false;
        const made = pieceGeometry(rhino, piece, k, Number(version) >= FIRST_EXTRUSIONS, textured);
        try {
          for (const geometry of made) {
            const attrs = attributes(rhino, index(layer.id, obj.className), piece.color, obj.name, looks?.of(piece));
            for (const g of obj.groups ?? []) attrs.addToGroup(groupOf(g));
            try {
              if (geometry instanceof rhino.Extrusion) objects.addExtrusion(geometry, attrs);
              else if (geometry instanceof rhino.Brep) objects.addBrep(geometry, attrs);
              else objects.addMesh(geometry as Mesh, attrs);
            } finally {
              free(attrs);
            }
          }
        } finally {
          for (const geometry of made) free(geometry);
        }
      }
    }
  }
  for (const f of flat) writeFlat(rhino, objects, f, index(f.layerId, f.className), k);
}

/**
 * How far the model reaches from the origin, mm: the largest coordinate of its pieces, of where its instances
 * place their symbols (with the symbol's own reach) and of its 2D objects.
 */
export function reach(model: Model3D, flat: readonly FlatObject[]): number {
  let far = 0;
  const pieces = (objects: readonly ModelObject[]): number => {
    let r = 0;
    for (const o of objects) for (const p of o.pieces) for (let i = 0; i < p.triangles.length; i++) r = Math.max(r, Math.abs(p.triangles[i]));
    return r;
  };
  const own = (model.symbols ?? []).map((s) => pieces(s.objects));
  const objects = (list: readonly ModelObject[]): void => {
    for (const o of list) {
      const m = o.instance?.matrix;
      // where its origin goes, and the symbol's reach as its longest axis stretches it
      const stretch = m ? Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[3], m[4], m[5]), Math.hypot(m[6], m[7], m[8])) : 0;
      if (m) far = Math.max(far, Math.max(Math.abs(m[9]), Math.abs(m[10]), Math.abs(m[11])) + stretch * (own[o.instance!.symbol] ?? 0));
    }
    far = Math.max(far, pieces(list));
  };
  for (const layer of model.layers) objects(layer.objects);
  for (const f of flat) {
    const s = f.shape;
    const r = Math.max(Math.abs(s.rx ?? 0), Math.abs(s.ry ?? 0));
    for (const p of [...s.points, ...(s.center ? [s.center] : []), ...(s.anchor ? [s.anchor] : [])]) far = Math.max(far, Math.abs(p.x) + r, Math.abs(p.y) + r);
    far = Math.max(far, Math.abs(f.z));
  }
  return far;
}

/** The first layer placing each of the model's symbols, itself or through another symbol, by symbol. */
function symbolLayers(model: Model3D): string[] {
  const out: string[] = [];
  const mark = (objects: readonly ModelObject[], layerId: string): void => {
    for (const obj of objects) {
      const k = obj.instance?.symbol;
      if (k === undefined || out[k] !== undefined) continue;
      out[k] = layerId;
      mark(model.symbols?.[k]?.objects ?? [], layerId);
    }
  };
  for (const layer of model.layers) mark(layer.objects, layer.id);
  return out;
}

/**
 * The model's symbols as block definitions, each of its objects' solids and meshes and the blocks placed in it, named
 * after the symbol (and unlike the file's other blocks), its objects on `layerOf`'s layer for their class, `k` file
 * units to the millimetre. Each one's id, by symbol; null for one left with nothing to hold. With `known`, a symbol
 * it gives a block for is that block, and only the other symbols the model's objects place are written.
 */
function addBlocks(
  file: File3dm,
  rhino: Rhino,
  model: Model3D,
  k: number,
  layerOf: (symbol: number, className: string) => number,
  extrusions = true,
  known: readonly (string | null)[] | null = null,
  looks: Looks | null = null,
): (string | null)[] {
  const ids: (string | null)[] = [];
  const table = file.instanceDefinitions();
  const taken = new Set<string>();
  for (let i = 0; i < table.count; i++) {
    const def = table.get(i);
    try {
      taken.add((def.name ?? "").toLowerCase());
    } finally {
      free(def);
    }
  }
  // the symbols to write: all, or those placed by what is written and not a block of the file's already
  const wanted = new Set<number>();
  const want = (list: readonly ModelObject[]): void => {
    for (const o of list) {
      const s = o.instance?.symbol;
      if (s === undefined || wanted.has(s)) continue;
      wanted.add(s);
      if (!known?.[s]) want(model.symbols?.[s]?.objects ?? []);
    }
  };
  if (known) for (const l of model.layers) want(l.objects);
  for (const [at, symbol] of (model.symbols ?? []).entries()) {
    if (known && (known[at] || !wanted.has(at))) {
      ids.push(known[at] ?? null);
      continue;
    }
    const geometry: GeometryBase[] = [];
    const attrs: ObjectAttributes[] = [];
    try {
      for (const obj of symbol.objects) {
        if (obj.instance) {
          const ref = blockOf(rhino, ids, obj, k);
          if (ref) {
            geometry.push(ref);
            attrs.push(attributes(rhino, layerOf(at, obj.className), undefined, obj.name));
          }
          continue;
        }
        for (const piece of obj.pieces) {
          for (const g of pieceGeometry(rhino, piece, k, extrusions, looks?.textured(piece) ?? false)) {
            geometry.push(g);
            attrs.push(attributes(rhino, layerOf(at, obj.className), piece.color, obj.name, looks?.of(piece)));
          }
        }
      }
      const i = geometry.length ? table.add(uniqueName(symbol.name, "Block", taken), "", "", "", [0, 0, 0], geometry, attrs) : -1;
      const def = i >= 0 ? table.get(i) : null;
      ids.push(def ? def.id : null);
      free(def);
    } finally {
      for (const g of geometry) free(g);
      for (const a of attrs) free(a);
    }
  }
  return ids;
}

/**
 * An instance of the block an object places, through its matrix, where it puts the symbol's origin in file units (`k`
 * to the millimetre; the block's own geometry is in them too); null when that block wasn't made.
 */
function blockOf(rhino: Rhino, blocks: readonly (string | null)[], obj: ModelObject, k: number): InstanceReference | null {
  const id = obj.instance ? blocks[obj.instance.symbol] : null;
  if (!id) return null;
  const xf = transformOf(
    rhino,
    obj.instance!.matrix.map((x, i) => (i >= 9 ? x * k : x)),
  );
  try {
    return new (rhino.InstanceReference as unknown as new (id: string, xf: Transform) => InstanceReference)(id, xf);
  } finally {
    free(xf);
  }
}

/** A rhino3dm Transform of a placement's 12 numbers (the images of the axes, then where the origin goes). */
function transformOf(rhino: Rhino, m: readonly number[]): Transform {
  const t = new rhino.Transform(1);
  // each axis's image is a column, the origin's the last
  const columns = [m.slice(0, 3), m.slice(3, 6), m.slice(6, 9), m.slice(9, 12)];
  const cells = t as unknown as Record<string, number>;
  columns.forEach((v, c) => v.forEach((x, r) => (cells[`m${r}${c}`] = x)));
  return t;
}

/**
 * Adds the Rhino layers: one per design layer, in the drawing's order, then a sublayer for each class its objects
 * (and the objects of the symbols it is the first to place, `placedOn`) use. Returns the layer index of each
 * (layer, class) pair, keyed by `keyOf`.
 */
function addLayers(
  file: File3dm,
  rhino: Rhino,
  model: Model3D,
  flat: readonly FlatObject[],
  layerNames: ReadonlyMap<string, string>,
  placedOn: readonly string[],
): Map<string, number> {
  const groups = new Map<string, { name: string; classes: string[] }>();
  const use = (layerId: string, name: string, className: string): void => {
    let g = groups.get(layerId);
    if (!g) {
      g = { name, classes: [] };
      groups.set(layerId, g);
    }
    if (!g.classes.includes(className)) g.classes.push(className);
  };
  for (const layer of model.layers) {
    const name = layer.name || (layerNames.get(layer.id) ?? "");
    for (const obj of layer.objects) use(layer.id, name, obj.className);
    placedOn.forEach((id, k) => {
      if (id === layer.id) for (const obj of model.symbols?.[k]?.objects ?? []) use(id, name, obj.className);
    });
  }
  for (const f of flat) use(f.layerId, layerNames.get(f.layerId) ?? "", f.className);

  const out = new Map<string, number>();
  const taken = new Set<string>();
  for (const [layerId, g] of groups) {
    const top = addLayer(file, rhino, uniqueName(g.name, "Layer", taken), null);
    const inside = new Set<string>();
    for (const className of g.classes) {
      out.set(keyOf(layerId, className), addLayer(file, rhino, uniqueName(className, "None", inside), top.id).index);
    }
  }
  return out;
}

/** Adds a layer under `parentId` (none for a top-level one) and returns its index in the file and its id. */
function addLayer(file: File3dm, rhino: Rhino, name: string, parentId: string | null): { index: number; id: string } {
  const layer = new rhino.Layer();
  try {
    layer.name = name;
    if (parentId) layer.parentLayerId = parentId;
    const index = file.layers().add(layer);
    const added = file.layers().get(index);
    try {
      return { index, id: added.id };
    } finally {
      free(added);
    }
  } finally {
    free(layer);
  }
}

/** A key for a (layer, class) pair. */
function keyOf(layerId: string, className: string): string {
  return `${layerId}\n${className}`;
}

/**
 * A name Rhino takes for a layer: its path separator "::" and control characters out, never empty, and unique
 * in `taken` (case-blind), with " 2", " 3"... added to a repeat.
 */
function uniqueName(raw: string, fallback: string, taken: Set<string>): string {
  const base = raw.replace(/::/g, ":").replace(/[\u0000-\u001f]/g, " ").trim() || fallback;
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  taken.add(name.toLowerCase());
  return name;
}

/**
 * Meshes given to an extrusion or a Brep face as its render mesh. rhino3dm's Extrusion.setMesh and BrepFace.setMesh
 * give the solid a second owner of the mesh (a shared_ptr round the pointer the mesh's handle owns), so the mesh is
 * freed with the solid, and deleting its handle as well, or letting it be collected, would free it again: a handle
 * given away is kept here for good. What stays is each handle's small wrapper, not the mesh.
 */
const givenAway: Mesh[] = [];

/**
 * A piece as Rhino geometry, `k` file units to the millimetre: an extrusion when it is an upright prism, a trimmed
 * planar surface for each of its parts when it is flat (flat.ts), else a mesh; none when it has no faces. Its shape is
 * found in millimetres, as the triangles are, and scaled as it is written.
 */
function pieceGeometry(rhino: Rhino, piece: ModelPiece, k: number, extrusions = true, textured = false): (Extrusion | Brep | Mesh)[] {
  // the piece's (u, v) when its picture goes in the file (6 per triangle, or none)
  const uvs = textured && piece.uvs && piece.uvs.length === (piece.triangles.length / 9) * 6 ? piece.uvs : undefined;
  const prism = prismOf(piece.triangles);
  if (!prism) {
    const flat = flatOf(piece.triangles);
    // a planar part's outline points take their (u, v) from the piece's triangles, in the plane's millimetres
    const at = flat && uvs ? uvAtOf(piece.triangles, uvs, flat) : null;
    const faces = flat ? flatFaces(rhino, scaledFlat(flat, k), at ? (q: Pt) => at({ x: q.x / k, y: q.y / k }) : null) : null;
    if (faces) return faces;
  }
  const mesh = pieceMesh(rhino, piece, k, uvs);
  if (!mesh) return [];
  // Rhino 4 and older have no extrusion object, and openNURBS leaves one out of their files: the prism goes as its mesh
  const solid = prism && extrusions ? prismExtrusion(rhino, scaledPrism(prism, k)) : null;
  if (!solid) return [mesh];
  // the triangles stay as its render mesh, for readers that draw only what a file has meshed
  solid.setMesh(mesh, rhino.MeshType.Render);
  givenAway.push(mesh);
  return [solid];
}

/** A prism scaled by `k` (its outline, holes and heights). */
function scaledPrism(p: Prism, k: number): Prism {
  if (k === 1) return p;
  const ring = (pts: readonly Pt[]): Pt[] => pts.map((q) => ({ x: q.x * k, y: q.y * k }));
  return { ...p, z0: p.z0 * k, z1: p.z1 * k, outer: ring(p.outer), holes: p.holes.map(ring) };
}

/**
 * A flat surface scaled by `k`: its plane's point and its rings (the axes stay of length 1), each ring's point still
 * the piece's own corner, scaled, where it was one.
 */
function scaledFlat(flat: Flat, k: number): Flat {
  if (k === 1) return flat;
  const world = new Map<Pt, Flat["origin"]>();
  const ring = (pts: readonly Pt[]): Pt[] =>
    pts.map((p) => {
      const q = { x: p.x * k, y: p.y * k };
      const w = flat.at(p);
      world.set(q, [w[0] * k, w[1] * k, w[2] * k]);
      return q;
    });
  const origin: Flat["origin"] = [flat.origin[0] * k, flat.origin[1] * k, flat.origin[2] * k];
  const { u, v } = flat;
  return {
    ...flat,
    origin,
    regions: flat.regions.map((r) => ({ outer: ring(r.outer), holes: r.holes.map(ring) })),
    at: (p) => world.get(p) ?? [origin[0] + p.x * u[0] + p.y * v[0], origin[1] + p.x * u[1] + p.y * v[1], origin[2] + p.x * u[2] + p.y * v[2]],
  };
}

/** A flat surface's parts, each a trimmed planar surface with its holes and a render mesh; null if rhino3dm refuses one. */
function flatFaces(rhino: Rhino, flat: Flat, uvAt: ((p: Pt) => [number, number] | null) | null): Brep[] | null {
  const out: Brep[] = [];
  for (const region of flat.regions) {
    const face = flatFace(rhino, flat, region, uvAt);
    if (!face) {
      for (const f of out) free(f);
      return null;
    }
    out.push(face);
  }
  return out;
}

/**
 * One part of a flat surface as a Brep of one planar face facing as the part does, its holes as inner loops, as
 * Rhino's PlanarSrf makes, with its triangles (earcut, on the plane) as the face's render mesh; null if rhino3dm
 * refuses it. Without holes, the face is a trimmed plane whose outline is one edge (a degree-1 curve through its
 * corners), a seventh of the size of an edge for each side. rhino3dm makes a face with holes only as an
 * extrusion's cap, an edge for each side: the part is extruded away from the side it faces and the cap on its
 * plane is taken.
 */
function flatFace(rhino: Rhino, flat: Flat, region: FlatRegion, uvAt: ((p: Pt) => [number, number] | null) | null): Brep | null {
  const world = (p: Pt): number[] => [...flat.at(p)];
  const ring = (pts: readonly Pt[], at: (p: Pt) => number[]): number[][] => {
    const out = pts.map(at);
    out.push([...out[0]]);
    return out;
  };
  const face = region.holes.length ? cappedFace(rhino, flat, region, ring, world) : trimmedPlane(rhino, flat, ring(region.outer, world));
  if (!face) return null;
  const mesh = regionMesh(rhino, flat, region, world, uvAt);
  if (mesh) {
    const faces = face.faces();
    const first = faces.get(0);
    try {
      // rhino3dm's setMesh takes the mesh first, whatever its typings say
      (first as unknown as { setMesh(mesh: Mesh, type: unknown): boolean }).setMesh(mesh, rhino.MeshType.Render);
      givenAway.push(mesh);
    } finally {
      free(first);
      free(faces);
    }
  }
  return face;
}

/** A trimmed plane through a flat surface's plane (facing n), its outline `points` (closed, world mm) one edge. */
function trimmedPlane(rhino: Rhino, flat: Flat, points: number[][]): Brep | null {
  const plane = { origin: [...flat.origin], xAxis: [...flat.u], yAxis: [...flat.v], zAxis: [...flat.n] } as unknown as Plane;
  const outline = rhino.NurbsCurve.create(false, 1, points);
  try {
    const brep = outline ? rhino.Brep.createTrimmedPlane(plane, outline) : null;
    if (brep && !brep.isValid) {
      free(brep);
      return null;
    }
    return brep ?? null;
  } finally {
    free(outline);
  }
}

/** A flat part with holes as the cap of an extrusion away from the side it faces: the face on its plane. */
function cappedFace(
  rhino: Rhino,
  flat: Flat,
  region: FlatRegion,
  ring: (pts: readonly Pt[], at: (p: Pt) => number[]) => number[][],
  world: (p: Pt) => number[],
): Brep | null {
  // extruding along -n, its axes u, -v and -n; an inner profile is in those axes, from the origin
  const plane = { origin: [...flat.origin], xAxis: [...flat.u], yAxis: flat.v.map((x) => -x), zAxis: flat.n.map((x) => -x) } as unknown as Plane;
  const outline = new rhino.PolylineCurve(ring(region.outer, world));
  let solid: Extrusion | null = null;
  let brep: Brep | null = null;
  try {
    solid = rhino.Extrusion.createWithPlane(outline, plane, EXTRUDE_MM, true);
    if (!solid) return null;
    for (const hole of region.holes) {
      const curve = new rhino.PolylineCurve(ring(hole, (p) => [p.x, -p.y, 0]));
      try {
        if (!solid.addInnerProfile(curve)) return null;
      } finally {
        free(curve);
      }
    }
    brep = solid.toBrep(false);
    if (!brep) return null;
    // the cap whose every edge lies on the plane
    const faces = brep.faces();
    try {
      for (let i = 0; i < faces.count; i++) {
        const face = faces.get(i);
        try {
          const one = face.duplicateFace(false);
          if (one && one.isValid && edgesOnPlane(one, flat)) return one;
          free(one);
        } finally {
          free(face);
        }
      }
    } finally {
      free(faces);
    }
    return null;
  } finally {
    free(outline);
    free(solid);
    free(brep);
  }
}

/** How far a flat part with holes is extruded to take its cap, in file units (any length does). */
const EXTRUDE_MM = 1;

/** Whether every edge of a Brep starts and ends on a flat surface's plane (a tenth of EXTRUDE_MM off at most). */
function edgesOnPlane(brep: Brep, flat: Flat): boolean {
  const edges = brep.edges();
  try {
    if (edges.count === 0) return false;
    const off = (p: number[]): number => Math.abs((p[0] - flat.origin[0]) * flat.n[0] + (p[1] - flat.origin[1]) * flat.n[1] + (p[2] - flat.origin[2]) * flat.n[2]);
    for (let i = 0; i < edges.count; i++) {
      const edge = edges.get(i);
      try {
        if (off(edge.pointAtStart) > EXTRUDE_MM / 10 || off(edge.pointAtEnd) > EXTRUDE_MM / 10) return false;
      } finally {
        free(edge);
      }
    }
    return true;
  } finally {
    free(edges);
  }
}

/** A flat part's triangles (earcut of its outline and holes) on its plane, facing as it does, as a mesh; null for none. */
function regionMesh(
  rhino: Rhino,
  flat: Flat,
  region: FlatRegion,
  world: (p: Pt) => number[],
  uvAt: ((p: Pt) => [number, number] | null) | null,
): Mesh | null {
  const rings = [region.outer, ...region.holes];
  const pts = rings.flat();
  const starts: number[] = [];
  let at = region.outer.length;
  for (const h of region.holes) {
    starts.push(at);
    at += h.length;
  }
  const tri = earcut(
    pts.flatMap((p) => [p.x, p.y]),
    starts.length ? starts : undefined,
    2,
  );
  if (!tri.length) return null;
  // every outline point's (u, v), or none for the part: a part with some points unplaced keeps no picture
  let uv: [number, number][] | null = null;
  if (uvAt) {
    const placed: [number, number][] = [];
    for (const p of pts) {
      const q = uvAt(p);
      if (!q) break;
      placed.push(q);
    }
    if (placed.length === pts.length) uv = placed;
  }
  const mesh = new rhino.Mesh();
  const verts = mesh.vertices();
  const normals = mesh.normals();
  const faces = mesh.faces();
  const coords = uv ? mesh.textureCoordinates() : null;
  try {
    pts.forEach((p, i) => {
      const [x, y, z] = world(p);
      verts.add(x, y, z);
      normals.add(flat.n[0], flat.n[1], flat.n[2]);
      if (coords && uv) coords.add(uv[i][0], uv[i][1]);
    });
    for (let k = 0; k + 2 < tri.length; k += 3) {
      const [a, b, c] = [tri[k], tri[k + 1], tri[k + 2]];
      // anticlockwise in the plane, so facing n
      const turn = (pts[b].x - pts[a].x) * (pts[c].y - pts[a].y) - (pts[b].y - pts[a].y) * (pts[c].x - pts[a].x);
      if (turn >= 0) faces.addTriFace(a, b, c);
      else faces.addTriFace(a, c, b);
    }
  } finally {
    free(verts);
    free(normals);
    free(faces);
    free(coords);
  }
  return mesh;
}

/**
 * A prism as a capped extrusion: its outline on the plane at its bottom, its holes added as inner profiles (which
 * rhino3dm takes in that plane's own coordinates, from its origin), up to its top. Null if rhino3dm refuses it.
 */
function prismExtrusion(rhino: Rhino, p: Prism): Extrusion | null {
  const o = p.outer[0];
  const plane = { ...(rhino.Plane.worldXY() as unknown as object), origin: [o.x, o.y, p.z0] } as unknown as Plane;
  const ring = (pts: readonly Pt[], local: boolean): number[][] => {
    const out = pts.map((q) => (local ? [q.x - o.x, q.y - o.y, 0] : [q.x, q.y, p.z0]));
    out.push([...out[0]]);
    return out;
  };
  const outline = new rhino.PolylineCurve(ring(p.outer, false));
  try {
    const solid = rhino.Extrusion.createWithPlane(outline, plane, p.z1 - p.z0, true);
    if (!solid) return null;
    for (const hole of p.holes) {
      const curve = new rhino.PolylineCurve(ring(hole, true));
      try {
        if (!solid.addInnerProfile(curve)) {
          free(solid);
          return null;
        }
      } finally {
        free(curve);
      }
    }
    return solid;
  } finally {
    free(outline);
  }
}

/**
 * A mesh of one piece's triangles, those with a corner twice left out: each corner shared by the triangles there
 * that meet smoothly, with their normal, and its own copy, with its own normal, on each side of a crease (faces at
 * more than CREASE); then each pair of triangles on one plane that make a good quad joined into it. A flat sliver
 * (three corners in a line) stays, joined to the first group at each corner, as it closes the mesh where a run is
 * split on one side and not the other. Its corners are written `k` file units to the millimetre. Null when no face
 * is left.
 */
function pieceMesh(rhino: Rhino, piece: ModelPiece, k: number, uvs?: Float32Array): Mesh | null {
  const t = piece.triangles;
  // the corners, by exact position (and by (u, v) too, when the picture is in the file: a corner on a seam is two), and
  // the triangles kept, their corners and their area-weighted normals
  const at = new Map<string, number>();
  const xyz: number[] = [];
  const uvOf: number[] = [];
  // the corner at t[k] (its (u, v) at uvs[uv], uv < 0 for none)
  const corner = (k: number, uv: number): number => {
    const key = uvs && uv >= 0 ? `${t[k]} ${t[k + 1]} ${t[k + 2]} ${uvs[uv]} ${uvs[uv + 1]}` : `${t[k]} ${t[k + 1]} ${t[k + 2]}`;
    let i = at.get(key);
    if (i === undefined) {
      i = xyz.length / 3;
      xyz.push(t[k], t[k + 1], t[k + 2]);
      if (uvs) uvOf.push(uvs[uv] ?? 0, uvs[uv + 1] ?? 0);
      at.set(key, i);
    }
    return i;
  };
  const tris: number[] = [];
  const normals: number[] = [];
  for (let k = 0; k + 8 < t.length; k += 9) {
    const u6 = (k / 9) * 6;
    const a = corner(k, uvs ? u6 : -1);
    const b = corner(k + 3, uvs ? u6 + 2 : -1);
    const c = corner(k + 6, uvs ? u6 + 4 : -1);
    if (a === b || b === c || a === c) continue;
    const ux = t[k + 3] - t[k];
    const uy = t[k + 4] - t[k + 1];
    const uz = t[k + 5] - t[k + 2];
    const vx = t[k + 6] - t[k];
    const vy = t[k + 7] - t[k + 1];
    const vz = t[k + 8] - t[k + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    tris.push(a, b, c);
    normals.push(nx, ny, nz);
  }
  const count = tris.length / 3;
  if (count === 0) return null;

  // the triangles at each corner, as slots (3 per triangle) listed corner by corner
  const corners = xyz.length / 3;
  const first = new Int32Array(corners + 1);
  for (const c of tris) first[c + 1]++;
  for (let c = 0; c < corners; c++) first[c + 1] += first[c];
  const fill = first.slice(0, corners);
  const around = new Int32Array(tris.length);
  for (let j = 0; j < tris.length; j++) around[fill[tris[j]]++] = j;

  // at each corner, its triangles in groups that meet smoothly, each group a vertex with the group's normal
  const mesh = new rhino.Mesh();
  const verts = mesh.vertices();
  const vnormals = mesh.normals();
  const faces = mesh.faces();
  const vertexOf = new Int32Array(tris.length);
  const coords = uvs ? mesh.textureCoordinates() : null;
  try {
    const groups: { sum: [number, number, number]; slots: number[] }[] = [];
    for (let c = 0; c < corners; c++) {
      groups.length = 0;
      // the faces first, then the slivers, which have no normal of their own
      for (const slivers of [false, true]) {
        for (let s = first[c]; s < first[c + 1]; s++) {
          const slot = around[s];
          const f = (slot / 3) | 0;
          const n: [number, number, number] = [normals[3 * f], normals[3 * f + 1], normals[3 * f + 2]];
          const len = Math.hypot(...n);
          if (len > 0 === slivers) continue;
          const g = slivers ? groups[0] : groups.find((q) => (q.sum[0] * n[0] + q.sum[1] * n[1] + q.sum[2] * n[2]) / (Math.hypot(...q.sum) * len) >= CREASE);
          if (g) {
            g.sum[0] += n[0];
            g.sum[1] += n[1];
            g.sum[2] += n[2];
            g.slots.push(slot);
          } else groups.push({ sum: n, slots: [slot] });
        }
      }
      for (const g of groups) {
        const v = verts.add(xyz[3 * c] * k, xyz[3 * c + 1] * k, xyz[3 * c + 2] * k);
        // a corner only slivers meet at points up, having no better way
        const len = Math.hypot(...g.sum);
        if (len > 0) vnormals.add(g.sum[0] / len, g.sum[1] / len, g.sum[2] / len);
        else vnormals.add(0, 0, 1);
        // a vertex is one corner, so its (u, v) is the corner's own
        if (coords) coords.add(uvOf[2 * c], uvOf[2 * c + 1]);
        for (const slot of g.slots) vertexOf[slot] = v;
      }
    }
    const quads = quadPairs(vertexOf, normals, xyz, tris);
    for (const [a, b, c, d] of quads.quads) faces.addQuadFace(a, b, c, d);
    for (const f of quads.single) faces.addTriFace(vertexOf[3 * f], vertexOf[3 * f + 1], vertexOf[3 * f + 2]);
  } finally {
    free(verts);
    free(vnormals);
    free(faces);
    free(coords);
  }
  return mesh;
}

/**
 * Triangles joined in pairs into quads where they share an edge (the same two vertices, run opposite ways), lie
 * flat together (QUAD_FLAT) and make a convex quad turning at every corner (QUAD_TURN): rhino3dm's own
 * convertTrianglesToQuads joins a flat sliver into a quad with a corner on a straight run and then loses that
 * corner, opening the mesh. Longer shared edges are tried first, as a rectangle's diagonal is its longest. `vertexOf`
 * gives each triangle's three vertices, `normals` its area-weighted normal, `tris` its three corners in `xyz`.
 */
function quadPairs(vertexOf: Int32Array, normals: readonly number[], xyz: readonly number[], tris: readonly number[]): { quads: number[][]; single: number[] } {
  const count = vertexOf.length / 3;
  const len = (f: number): number => Math.hypot(normals[3 * f], normals[3 * f + 1], normals[3 * f + 2]);
  const at = (slot: number): number[] => {
    const c = tris[slot];
    return [xyz[3 * c], xyz[3 * c + 1], xyz[3 * c + 2]];
  };
  // each edge, from vertex u to vertex v, by the triangle and slot that runs it
  const runs = new Map<string, number[]>();
  for (let f = 0; f < count; f++) {
    if (!(len(f) > 0)) continue;
    for (let k = 0; k < 3; k++) {
      const key = `${vertexOf[3 * f + k]} ${vertexOf[3 * f + ((k + 1) % 3)]}`;
      const list = runs.get(key);
      if (list) list.push(3 * f + k);
      else runs.set(key, [3 * f + k]);
    }
  }
  const pairs: { slot: number; other: number; length: number }[] = [];
  for (const [key, slots] of runs) {
    const [u, v] = key.split(" ");
    const back = runs.get(`${v} ${u}`);
    if (slots.length !== 1 || back?.length !== 1 || slots[0] > back[0]) continue;
    const [p, q] = [at(slots[0]), at(3 * ((slots[0] / 3) | 0) + ((slots[0] + 1) % 3))];
    pairs.push({ slot: slots[0], other: back[0], length: Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) });
  }
  pairs.sort((a, b) => b.length - a.length);
  const paired = new Uint8Array(count);
  const quads: number[][] = [];
  for (const { slot, other } of pairs) {
    const f = (slot / 3) | 0;
    const g = (other / 3) | 0;
    if (paired[f] || paired[g] || f === g) continue;
    const nf = normals.slice(3 * f, 3 * f + 3);
    const ng = normals.slice(3 * g, 3 * g + 3);
    if ((nf[0] * ng[0] + nf[1] * ng[1] + nf[2] * ng[2]) / (len(f) * len(g)) < QUAD_FLAT) continue;
    // f runs u→v→w, g runs v→u→x: the quad is u, x, v, w
    const k = slot % 3;
    const j = other % 3;
    const slots = [3 * f + k, 3 * g + ((j + 2) % 3), 3 * f + ((k + 1) % 3), 3 * f + ((k + 2) % 3)];
    const pts = slots.map(at);
    const n = [nf[0] + ng[0], nf[1] + ng[1], nf[2] + ng[2]];
    const convex = pts.every((p, i) => {
      const a = pts[(i + 3) % 4];
      const b = pts[(i + 1) % 4];
      const e1 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const e2 = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
      const turn = (e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * n[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[2];
      return turn > QUAD_TURN * Math.hypot(...e1) * Math.hypot(...e2) * Math.hypot(...n);
    });
    if (!convex) continue;
    paired[f] = paired[g] = 1;
    quads.push(slots.map((sl) => vertexOf[sl]));
  }
  const single: number[] = [];
  for (let f = 0; f < count; f++) if (!paired[f]) single.push(f);
  return { quads, single };
}

/**
 * Attributes for an object on a layer, coloured by the object (when it has a colour) and named; with `material`, the
 * render material at that index in the file's table, given to the object.
 */
function attributes(rhino: Rhino, layerIndex: number, colour: string | undefined, name = "", material?: number): ObjectAttributes {
  const a = new rhino.ObjectAttributes();
  a.name = name;
  a.layerIndex = layerIndex;
  if (colour) {
    a.colorSource = rhino.ObjectColorSource.ColorFromObject;
    a.objectColor = rgbOf(colour);
    // it prints in the colour it shows, as a Rodeo object has one colour (Rhino's default prints in the layer's print colour)
    a.plotColorSource = rhino.ObjectPlotColorSource.PlotColorFromDisplay;
  }
  if (material !== undefined) {
    a.materialSource = rhino.ObjectMaterialSource.MaterialFromObject;
    a.materialIndex = material;
  }
  return a;
}

/** The render materials a file's pieces use: `of` gives a piece's, made the first time, `textured` whether its picture goes in. */
interface Looks {
  of(piece: ModelPiece): number;
  textured(piece: ModelPiece): boolean;
}

/** An image's kind from its first bytes, the two a Rhino texture can show: PNG or JPEG, else null. */
function imageKind(b: Uint8Array): "png" | "jpg" | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  return null;
}

/**
 * The file's render materials, made as the pieces first use them, one per distinct colour, opacity and texture. A
 * textured piece's picture is embedded in the file under a name the material's bitmap texture names (Rhino reads
 * it back from there), once per texture; a texture with no PNG or JPEG picture keeps the piece's colour only.
 * Each material is named after its texture, else after its colour, and each is added to the file's material table
 * when first used.
 */
function looksOf(file: File3dm, rhino: Rhino, textures: readonly RhinoTexture[]): Looks {
  const pictures = new Map(textures.map((t) => [t.index, t] as const));
  // each texture's embedded file name, or null when its picture can't go in
  const names = new Map<number, string | null>();
  const fileNames = new Set<string>();
  const materials = new Map<string, number>();
  const materialNames = new Set<string>();
  const pictureOf = (index: number): string | null => {
    const known = names.get(index);
    if (known !== undefined) return known;
    const t = pictures.get(index);
    const kind = t ? imageKind(t.image) : null;
    let name: string | null = null;
    if (t && kind) {
      name = uniqueName(t.name || "texture", "texture", fileNames) + `.${kind}`;
      const ef = rhino.EmbeddedFile.fromByteArray(t.image as unknown as string);
      try {
        ef.fileName = name;
        file.embeddedFiles().add(ef);
      } finally {
        free(ef);
      }
    }
    names.set(index, name);
    return name;
  };
  const textured = (piece: ModelPiece): boolean => piece.texture !== undefined && piece.texture > 0 && !!piece.uvs && pictureOf(piece.texture) !== null;
  return {
    textured,
    of(piece) {
      const picture = textured(piece) ? pictureOf(piece.texture!) : null;
      const key = `${piece.color.toLowerCase()}\n${piece.opacity}\n${picture ?? ""}`;
      const have = materials.get(key);
      if (have !== undefined) return have;
      const m = new rhino.Material();
      try {
        const named = picture ? pictures.get(piece.texture!)?.name || "texture" : piece.color.toLowerCase();
        m.name = uniqueName(named, "Material", materialNames);
        // the binding takes and gives the colour as {r, g, b, a} (0 to 255), as the typings' number list does not say
        m.diffuseColor = rgbOf(piece.color) as unknown as number[];
        if (piece.opacity < 1) m.transparency = 1 - Math.max(0, piece.opacity);
        // rhino3dm answers false here though the bitmap texture is set; the check reads it back
        if (picture) m.setBitmapTextureFilename(picture);
        file.materials().add(m);
        const index = file.materials().count - 1;
        materials.set(key, index);
        return index;
      } finally {
        free(m);
      }
    },
  };
}

/**
 * The (u, v) of a point in a flat piece's plane, interpolated over the piece's triangles (their (u, v) at each corner,
 * `uvs`, and the plane's own axes and origin, `flat`, in millimetres): the first triangle holding the point gives it;
 * null when none holds it.
 */
function uvAtOf(t: Float32Array, uvs: Float32Array, flat: Flat): (p: Pt) => [number, number] | null {
  const planeOf = (q: readonly number[]): Pt => {
    const d = [q[0] - flat.origin[0], q[1] - flat.origin[1], q[2] - flat.origin[2]];
    return { x: d[0] * flat.u[0] + d[1] * flat.u[1] + d[2] * flat.u[2], y: d[0] * flat.v[0] + d[1] * flat.v[1] + d[2] * flat.v[2] };
  };
  const tris: { x: number[]; y: number[]; uv: number[] }[] = [];
  for (let i = 0; i + 8 < t.length; i += 9) {
    const corners = [planeOf(Array.from(t.subarray(i, i + 3))), planeOf(Array.from(t.subarray(i + 3, i + 6))), planeOf(Array.from(t.subarray(i + 6, i + 9)))];
    const u6 = (i / 9) * 6;
    tris.push({ x: corners.map((c) => c.x), y: corners.map((c) => c.y), uv: Array.from(uvs.subarray(u6, u6 + 6)) });
  }
  const eps = 1e-7;
  return (p) => {
    for (const tr of tris) {
      const [x0, x1, x2] = tr.x;
      const [y0, y1, y2] = tr.y;
      const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(det) < 1e-12) continue;
      // barycentric weights of the point at the three corners
      const l1 = ((p.x - x0) * (y2 - y0) - (x2 - x0) * (p.y - y0)) / det;
      const l2 = ((x1 - x0) * (p.y - y0) - (p.x - x0) * (y1 - y0)) / det;
      const l0 = 1 - l1 - l2;
      if (l0 < -eps || l1 < -eps || l2 < -eps) continue;
      const [u0, v0, u1, v1, u2, v2] = tr.uv;
      return [l0 * u0 + l1 * u1 + l2 * u2, l0 * v0 + l1 * v1 + l2 * v2];
    }
    return null;
  };
}

/** Each saved view as a Rhino named view: its camera as a viewport (the eye or centre, the target, the lens or the half height), in file units. */
function writeViews(file: File3dm, rhino: Rhino, views: readonly RhinoSavedView[], k: number): void {
  const table = file.namedViews();
  const taken = new Set<string>();
  for (const v of views) {
    const c = v.camera;
    const p = c.position.map((x) => x * k) as [number, number, number];
    const t = c.target.map((x) => x * k) as [number, number, number];
    // the way it looks, from the eye to the target; its up is z, or y where the view looks straight along z
    let dir = [t[0] - p[0], t[1] - p[1], t[2] - p[2]];
    const len = Math.hypot(...dir);
    dir = len > 0 ? dir.map((x) => x / len) : [0, 1, 0];
    const up = upFor(dir);
    const near = k;
    const vp = rhino.ViewportInfo.defaultPerspective();
    try {
      if (c.projection === "perspective") {
        vp.isPerspectiveProjection = true;
        const top = near * Math.tan((c.fov * Math.PI) / 360);
        vp.setFrustum(-top * c.aspect, top * c.aspect, -top, top, near, FAR * k);
      } else {
        vp.isParallelProjection = true;
        const half = c.half * k;
        vp.setFrustum(-half * c.aspect, half * c.aspect, -half, half, near, FAR * k);
      }
      vp.setCameraLocation(p);
      vp.setCameraDirection(dir);
      vp.setCameraUp(up);
      vp.targetPoint = t;
      const view = new rhino.ViewInfo();
      try {
        view.name = uniqueName(v.name, "View", taken);
        // rhino3dm's typings give setViewport no argument; its binding takes the viewport
        (view as unknown as { setViewport(v: unknown): void }).setViewport(vp);
        table.add(view);
      } finally {
        free(view);
      }
    } finally {
      free(vp);
    }
  }
}

/** The far clipping distance of a written view, in millimetres (scaled to the file's units): far enough for any model Rodeo keeps. */
const FAR = 1_000_000;

/** A camera's up vector for a way it looks: z (up in the drawing) made square to it, else y. */
function upFor(dir: readonly number[]): number[] {
  for (const z of [[0, 0, 1], [0, 1, 0]]) {
    const d = z[0] * dir[0] + z[1] * dir[1] + z[2] * dir[2];
    const u = [z[0] - d * dir[0], z[1] - d * dir[1], z[2] - d * dir[2]];
    const len = Math.hypot(...u);
    if (len > 1e-9) return u.map((x) => x / len);
  }
  return [0, 0, 1];
}

/** A 2D object written as its Rhino counterpart at its z, `k` file units to the millimetre; shapes with no Rhino form are left out. */
function writeFlat(rhino: Rhino, objects: ReturnType<File3dm["objects"]>, f: FlatObject, layerIndex: number, k: number): void {
  const s: Shape = f.shape;
  const attrs = attributes(rhino, layerIndex, f.color, f.name);
  const at = (p: Pt): number[] => [p.x * k, p.y * k, f.z * k];
  try {
    switch (s.kind) {
      case "line": {
        if (s.points.length < 2) break;
        const [a, b] = s.points;
        objects.addLine(at(a), at(b), attrs);
        break;
      }
      case "rect":
      case "polygon":
      case "polyline": {
        for (const ring of s.closed ? ringsOf(s.points) : [s.points]) {
          // a point repeated straight after itself makes a polyline Rhino calls bad (a contour through a corner at its level)
          const pts = ring.map(at).filter((p, i, all) => i === 0 || !samePoint(p, all[i - 1]));
          if (s.closed && pts.length > 1 && samePoint(pts[0], pts[pts.length - 1])) pts.pop();
          if (s.closed && pts.length) pts.push([...pts[0]]);
          if (pts.length >= 2) objects.addPolyline(pts, attrs);
        }
        break;
      }
      case "arc":
        writeArc(rhino, objects, s, f.z, k, attrs);
        break;
      case "text":
        writeText(rhino, objects, s, at, f.scale, attrs);
        break;
      case "locus": {
        const p = s.points[0];
        if (p) objects.addPoint(at(p), attrs);
        break;
      }
      default:
        break;
    }
  } finally {
    free(attrs);
  }
}

/**
 * An arc: a circle when complete, an arc when circular (its radius the x one) and a sampled polyline when
 * elliptical. Its sweep counts from its start, counter-clockwise when positive. Written `k` file units to the millimetre.
 */
function writeArc(rhino: Rhino, objects: ReturnType<File3dm["objects"]>, shape: Shape, zMm: number, k: number, attrs: ObjectAttributes): void {
  if (!shape.center || shape.rx === undefined || shape.ry === undefined) return;
  const s = { ...shape, center: { x: shape.center.x * k, y: shape.center.y * k }, rx: shape.rx * k, ry: shape.ry * k };
  const c = s.center;
  const z = zMm * k;
  const rx = Math.abs(s.rx);
  const ry = Math.abs(s.ry);
  const a0 = s.startAngle ?? 0;
  const sweep = s.sweepAngle ?? 0;
  if (sweep === 0 || !(rx > 0) || !(ry > 0)) return;
  const full = Math.abs(sweep) >= 360;
  if (Math.abs(rx - ry) <= 1e-6 * Math.max(rx, ry, 1)) {
    if (full) {
      const circle = new rhino.Circle([c.x, c.y, z], rx);
      try {
        objects.addCircle(circle, attrs);
      } finally {
        free(circle);
      }
      return;
    }
    // three points on the arc fix it, its middle one giving the way round
    const pt = (deg: number): number[] => [c.x + rx * Math.cos(rad(deg)), c.y + rx * Math.sin(rad(deg)), z];
    const arc = rhino.Arc.createFromPoints(pt(a0), pt(a0 + sweep / 2), pt(a0 + sweep));
    try {
      objects.addArc(arc, attrs);
    } finally {
      free(arc);
    }
    return;
  }
  // an ellipse has no Rhino arc here, so it is sampled
  const total = full ? Math.sign(sweep) * 360 : sweep;
  const count = full ? ELLIPSE_SEGMENTS : ELLIPSE_SEGMENTS + 1;
  const pts: number[][] = [];
  for (let i = 0; i < count; i++) pts.push(at3(arcPoint(c, rx, ry, a0 + (total * i) / ELLIPSE_SEGMENTS), z));
  if (full) pts.push([...pts[0]]);
  objects.addPolyline(pts, attrs);
}

/**
 * Text as a text dot at the anchor, its font height the text's size in points on a layer at 1:`scale` (whole, at
 * least MIN_DOT_POINTS; a dot keeps no finer size and no rotation). `place` gives a plan point's place in the file.
 */
function writeText(rhino: Rhino, objects: ReturnType<File3dm["objects"]>, s: Shape, place: (p: Pt) => number[], scale: number, attrs: ObjectAttributes): void {
  const at = s.anchor ?? (s.bbox ? { x: s.bbox.x0, y: s.bbox.y0 } : null);
  if (!s.text || !at) return;
  const text = s.text.replace(/\r\n|\r/g, "\n");
  const points = s.textSize !== undefined && s.textSize > 0 ? s.textSize / (MM_PER_PT * (scale > 0 ? scale : 1)) : DEFAULT_POINTS;
  const id = objects.addTextDot(text, place(at), attrs);
  const o = objects.findId(id);
  try {
    const g = o.geometry();
    try {
      if (g instanceof rhino.TextDot) g.fontHeight = Math.max(MIN_DOT_POINTS, Math.round(points));
    } finally {
      free(g);
    }
  } finally {
    free(o);
  }
}

/** Whether two points are the same point. */
function samePoint(a: readonly number[], b: readonly number[]): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** A plan point at z, as rhino3dm takes a point. */
function at3(p: Pt, z: number): number[] {
  return [p.x, p.y, z];
}

function rad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** A "#rrggbb" colour as rhino3dm's colour object (0..255 channels, opaque); black when it isn't one. */
function rgbOf(hex: string): { r: number; g: number; b: number; a: number } {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return { r: 0, g: 0, b: 0, a: 255 };
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16), a: 255 };
}

/**
 * Frees a rhino3dm object (its wasm memory); the typings leave `delete` out. The file's own tables (objects, layers,
 * materials, dimension styles) are views into the file and go with it, and their `delete(id)` would shadow this.
 */
function free(o: object | null | undefined): void {
  (o as { delete?: () => void } | null | undefined)?.delete?.();
}
