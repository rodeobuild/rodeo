// The 3D model as a SketchUp file (.skp), so a drawing's model opens in SketchUp as its own: written
// by openskp's writers (MIT, worked out from the files themselves, no SketchUp SDK) in the format of
// SketchUp 2013 to 2020, which every later SketchUp opens, or asked for, in the zip format SketchUp
// saves from 2021 on, at the model revision SketchUp 2025 and 2026 save (17), which SketchUp 2027
// opens too; whether SketchUp 2021 to 2024 open that is untested. Inches, z up, as SketchUp keeps every model.
// Each symbol placed is a component, defined once in its own frame and placed by its full matrix
// (turned, mirrored, scaled), inside the components it is placed in too. Each top-level object on
// the design layers the 3D view shows is a group named as the object, or, a symbol placed on its
// own, its component's instance; a group inside one, or inside a symbol, is a group inside that. Classes are tags (None is Untagged, a hidden class a hidden tag):
// a group or instance is on its class's tag, a face on its own object's where that differs. Each
// colour and opacity is a material, painted on both sides of its faces; a texture with a PNG or
// JPEG image is a textured material at the image's size, each face's corners pinned where the 3D
// view puts them on it (the object's own UV map, else the image projected along the face's main
// axis, in the frame of the component or group the face is in). A mesh's faces stay its faces;
// what the drawing knows only as triangles (walls, extrudes, solids, ...) has its coplanar
// triangles of one look joined into faces again, holes and all, and the edges between faces less
// than 20° apart softened and smoothed, so a curved surface reads as SketchUp shows one. Open 3D
// polygons are edges, and 3D loci not in symbols guide points. The 2D linework that stands for
// nothing in 3D (flatOf: lines, rectangles, polygons, polylines, arcs) is edges at its layer's
// elevation, each design layer's in a group named for it, a class's in a group on its tag inside
// that; its loci are guide points. Lights, texts and dimensions are left out. It is read back by
// read.ts.

import { create, createVff, SkpWriteError, type Matrix3x3, type Point3, type SkpBuilder, type UvPair, type VffComponentDefinitionBuilder } from "openskp";
import type { ModelTreeGroup, ModelTreeInstance, ModelTreeNode, ModelTreePiece, Pt, VwxDocument } from "@rodeo.build/vwx/types";
import { ringsOf, type FlatObject } from "@rodeo.build/vwx/scene3d";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { CLASSIC_OP, classicWarmInput, ClassicRecorder, RecDef } from "./classicRecord.ts";
import { VFF_OP, VffRecorder, vffWarmInput, type Shadow } from "./vffRecord.ts";
import { ZIP_OP, zipWarmInput } from "./zipRust.ts";

const MM_PER_INCH = 25.4;
/** faces closer in angle than this have the edge between them softened and smoothed (20°, SketchUp's own default) */
const SOFT = Math.cos((20 * Math.PI) / 180);
/** how far a corner may lie off the plane of a face it is joined into, in mm (well inside openskp's own check) */
const PLANE_TOL = 1e-5;
/** how far apart two (u, v) may be, over their size, and still be the same place on an image */
const UV_TOL = 1e-6;
/** a triangle's doubled area below this (mm²) draws nothing */
const SLIVER = 1e-6;
/** corners are welded at this many steps a millimetre */
const WELD = 1e5;
/** the size an image is tiled at when its texture doesn't say, as the 3D view takes it (mm) */
const DEFAULT_IMAGE_MM = 1000;
/** SketchUp's own name for Untagged, which no tag may take */
const UNTAGGED = "Layer0";
/** how far a 2D arc's straight edges may stray from it (mm), and the fewest and most a whole turn takes (the most
 * winning: a 100 m radius strays 7.5 mm) */
const ARC_TOL = 2;
const ARC_MIN = 24;
const ARC_MAX = 256;
/** SketchUp's own tolerance, 0.001 inch in mm: two points of 2D linework closer than this along a line are one */
const SHORTEST = 0.0254;

type Vec = [number, number, number];

/**
 * The versions written: "2017", the format of SketchUp 2013 to 2020 as SketchUp 2017 saves it ({17.0.1}),
 * and "2025", the zip format of SketchUp 2021 on as SketchUp 2025 saves it ({25.0.571}, model revision 17).
 */
export const SKP_VERSIONS = ["2017", "2025"] as const;
export type SkpVersion = (typeof SKP_VERSIONS)[number];
/** the one every SketchUp from 2017 on opens */
export const SKP_DEFAULT: SkpVersion = "2017";

/** Where an instance or group goes and what it is on, as both of openskp's writers take it. */
export interface Placing {
  name?: string;
  layer?: number;
  translation?: Point3;
  matrix3x3?: Matrix3x3;
}

/** What the export asks of a component or group it writes into, in either of openskp's writers (D: their definition). */
export interface Into<D> {
  addFace(points: readonly Point3[], options?: { material?: number; backMaterial?: number; layer?: number; frontUv?: UvPair[]; holes?: Point3[][] }): void;
  addPolyline(points: readonly Point3[], options?: { closed?: boolean }): void;
  addCircle(center: Point3, normal: Point3, radius: number): void;
  addArc(center: Point3, normal: Point3, radius: number, startAngle: number, endAngle: number, options?: { numSegments?: number }): void;
  addInstance(definition: D, options?: Placing): void;
  addGroupInstance(definition: D, options?: Placing): void;
}

/** What the export asks of the file it writes, in either of openskp's writers. */
export interface Builder<D> {
  addMaterial(name: string, rgba: readonly number[], opacity?: number): number;
  addTextureMaterial(name: string, image: Uint8Array, texturePath: string, appliedHeight: number, appliedWidth: number, opacity?: number): number;
  addLayer(name: string, options: { hidden: boolean }): number;
  addComponentDefinition(name: string, build: (def: D) => void, options?: { isGroup?: boolean }): D;
  addGroup(build: (def: D) => void, options: Placing): unknown;
  addInstance(definition: D, options?: Placing): void;
  addConstructionPoint(position: Point3, options?: { layer?: number }): void;
  toBytes(): Uint8Array;
}

/**
 * Sets the soft and smooth flags of the edges the next face written into `target` draws new, given in
 * the order its loops run (each by its ends, as written, and whether it is soft); returns whether the
 * face drew those and no others.
 */
export type Flagger<D> = (target: D, fresh: readonly (readonly [Point3, Point3, boolean])[]) => () => boolean;

/** A SketchUp file written, with what went into it. */
export interface SkpFile {
  bytes: Uint8Array;
  /** components defined */
  components: number;
  /** top-level groups */
  groups: number;
  /** faces written, each component's once */
  faces: number;
  /** textures whose image couldn't go (not a PNG or JPEG): their faces take the texture's colour */
  texturesLeftOut: number;
  /** curves of 2D linework written */
  lines: number;
  /** 2D texts left out */
  textsLeftOut: number;
}

/** A run of points (mm) drawn as edges, back to its first when closed. */
interface Chain {
  points: Vec[];
  closed: boolean;
  /** a circle or an arc of a circle lying flat (mm and degrees), written as a true arc, not its straight edges */
  arc?: { center: Vec; radius: number; start: number; sweep: number; segments: number };
}

/** A material written, and with a texture, how its image lies on faces. */
interface Look {
  material: number;
  /** the image's applied size in inches, as SketchUp keeps it, and the size the 3D view tiles it at (mm) */
  texture?: { width: number; height: number; tile: number };
}

/** A face to write: corner numbers into its node's corners, round its outside then round each hole. */
interface Face {
  loops: number[][];
  /** the triangles it was joined from, each three corner numbers, written instead should openskp refuse it */
  triangles: number[][];
  normal: Vec;
  look: Look;
  /** a key that tells looks apart */
  lookKey: string;
  tag: number | undefined;
  /** (u, v) at its corners, in fractions of the image: its own, else null for the image projected */
  uv: Map<number, [number, number]> | null;
}

/** One node's corners, welded at `weld` steps a millimetre: their place in mm, and once written, in inches. */
class Corners {
  readonly at: Vec[] = [];
  private readonly index = new Map<string, number>();
  private readonly inches: (Point3 | undefined)[] = [];

  constructor(private readonly weld = WELD) {}

  id(x: number, y: number, z: number): number {
    const w = this.weld;
    const key = `${Math.round(x * w)},${Math.round(y * w)},${Math.round(z * w)}`;
    let k = this.index.get(key);
    if (k === undefined) {
      k = this.at.push([x, y, z]) - 1;
      this.index.set(key, k);
    }
    return k;
  }

  /** a corner in inches, the same numbers each time, so openskp shares the vertex */
  point(k: number): Point3 {
    let p = this.inches[k];
    if (!p) {
      const [x, y, z] = this.at[k];
      p = this.inches[k] = [x / MM_PER_INCH, y / MM_PER_INCH, z / MM_PER_INCH];
    }
    return p;
  }
}

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec): number => Math.hypot(a[0], a[1], a[2]);
const edgeKey = (a: number, b: number): string => (a < b ? `${a}_${b}` : `${b}_${a}`);

/** A loop's normal times twice its area (Newell's). */
function newell(c: Corners, loop: readonly number[]): Vec {
  const n: Vec = [0, 0, 0];
  for (let i = 0; i < loop.length; i++) {
    const a = c.at[loop[i]];
    const b = c.at[loop[(i + 1) % loop.length]];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

/** "#rrggbb" as three 0..255 channels; grey when it does not read. */
function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [204, 204, 204];
}

/** An image's kind from its first bytes: the two SketchUp keeps in a material. */
function imageKind(b: Uint8Array): "png" | "jpg" | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  return null;
}

/** "Wall", then "Wall#1", "Wall#2" for the next ones (as SketchUp numbers its own), once each. */
function namer(): (name: string) => string {
  const taken = new Set<string>();
  return (name) => {
    let out = name;
    for (let n = 1; taken.has(out); n++) out = `${name}#${n}`;
    taken.add(out);
    return out;
  };
}

/**
 * openskp gives each edge the soft and smooth flags of the first face that draws it, all that
 * face's new edges alike. A face whose edges differ (a cylinder's side strip, hard where it meets
 * its caps and soft between strips) needs each its own: the returned function sets the flags of
 * the new edges the next face draws, in the order it draws them, through the definition writer's
 * record header, whose only call with five arguments is an edge's. This is the SketchUp 2017 writer's.
 */
function edgeFlags<D>(skp: SkpBuilder): Flagger<D> {
  type Drawbase = (material?: number, layer?: number, hidden?: boolean, soft?: boolean, smooth?: boolean) => void;
  let queue: boolean[] = [];
  let at = 0;
  let hooked: unknown = null;
  return (_target, fresh) => {
    const flags = fresh.map((e) => e[2]);
    const writer = (skp as unknown as { _definitionWriter(): { drawbase: Drawbase } | null })._definitionWriter();
    if (writer && writer !== hooked) {
      const plain = writer.drawbase;
      writer.drawbase = function (this: unknown, ...args: Parameters<Drawbase>): void {
        if (args.length === 5 && at < queue.length) {
          args[3] = queue[at];
          args[4] = queue[at++];
        }
        plain.apply(this, args);
      };
      hooked = writer;
    }
    queue = flags;
    at = 0;
    // whether the face drew as many new edges as it was expected to
    return () => {
      const right = at === queue.length;
      queue = [];
      return right;
    };
  };
}

/**
 * The same for the SketchUp 2025 writer, which also gives a face's new edges its flags alike: through
 * the definition's entity editor, whose addEdge takes each edge's flags (6, plus 8 soft and 16 smooth)
 * by its two vertices. It may turn a hole round before drawing it, so an edge's flags are found by its
 * ends rather than by the order it comes in.
 */
export function vffEdgeFlags(): Flagger<VffComponentDefinitionBuilder> {
  type Editor = {
    edges: Map<string, unknown>;
    addVertex(point: Point3): number;
    addEdge(start: number, end: number, layer: number | null, options?: { flags?: number; curve?: number }): [number, boolean];
  };
  const pointKey = (p: Point3): string => `${p[0]},${p[1]},${p[2]}`;
  const ends = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
  let soft: Map<string, boolean> | null = null;
  let drew = 0;
  let unknown = 0;
  const hooked = new WeakSet<Editor>();
  return (target, fresh) => {
    const editor = (target as unknown as { _editor: Editor })._editor;
    if (!hooked.has(editor)) {
      const at = new Map<number, string>();
      const addVertex = editor.addVertex;
      editor.addVertex = function (this: Editor, point) {
        const id = addVertex.call(this, point);
        at.set(id, pointKey(point));
        return id;
      };
      const addEdge = editor.addEdge;
      editor.addEdge = function (this: Editor, start, end, layer, options) {
        const known = soft?.get(ends(at.get(start) ?? "", at.get(end) ?? ""));
        const before = this.edges.size;
        const out = addEdge.call(this, start, end, layer, soft ? { ...options, flags: known ? 6 | 8 | 16 : 6 } : options);
        if (soft && this.edges.size > before) {
          drew++;
          if (known === undefined) unknown++;
        }
        return out;
      };
      hooked.add(editor);
    }
    soft = new Map(fresh.map(([a, b, s]) => [ends(pointKey(a), pointKey(b)), s]));
    drew = 0;
    unknown = 0;
    return () => {
      const right = drew === fresh.length && unknown === 0;
      soft = null;
      return right;
    };
  };
}

/**
 * The design layers in `layerIds` as a SketchUp file, their objects hidden from the 3D view left out, in
 * `version` (SKP_VERSIONS; SKP_DEFAULT when not given).
 */
export function exportSkp(doc: VwxDocument, layerIds: ReadonlySet<string>, flat: readonly FlatObject[] = [], version: SkpVersion = SKP_DEFAULT): SkpFile {
  if (version === "2025") {
    const attempt = routedWrite2025(doc, layerIds, flat);
    if (attempt.file) {
      routes.routed2025++;
      return attempt.file;
    }
    routes.fallback2025++;
    // the GUIDs the attempt drew (its createVff's and its definitions') are replayed, so openskp draws the ones it would alone
    return replayingGuids(attempt.draws, () => writeSkp(createVff(), vffEdgeFlags(), doc, layerIds, flat, false));
  }
  const skp = create();
  const { file, draws } = routedWrite(skp, doc, layerIds, flat);
  if (file) {
    routes.routed++;
    return file;
  }
  routes.fallback++;
  // the GUIDs the module's attempt drew are replayed into openskp's random source, so openskp draws the ones it would alone
  return replayingGuids(draws, () => writeSkp(skp, edgeFlags(skp), doc, layerIds, flat, true));
}

/**
 * The drawing written by the module (classic.rs) from the calls write.ts makes, recorded by ClassicRecorder; `file` is null
 * when the module is not in use or warm (its code run once, see the warm-up below), or the drawing has a call it does not
 * take (or openskp would refuse it), and the export goes to openskp. `draws` are the GUIDs the attempt drew (for the
 * fallback to replay). Nothing is written to `skp` here, so its fallback is the same export it always was.
 */
/** Export SketchUp 2025 through the Rust definitions writer (vffRecord.ts, op 8) when the drawing is one it takes (openskp otherwise) */
export const ROUTE_2025 = true;

/**
 * The 2025 file written by the module from the calls write.ts makes: the recorder stands in for openskp's builder, openskp's own
 * createVff is the shadow that takes the material and layer calls and writes the zip around the module's model.dat. `file` is null
 * when the module is not in use or warm, or the drawing has a call it does not take (NotRouted); `draws` are the random bytes the
 * attempt took (for a fallback to replay).
 */
function routedWrite2025(doc: VwxDocument, layerIds: ReadonlySet<string>, flat: readonly FlatObject[]): { file: SkpFile | null; draws: Uint8Array[] } {
  if (!ROUTE_2025 || !wasm.inUse() || !wasm.warm(VFF_OP)) return { file: null, draws: [] };
  const { value, draws } = capturingGuids((): SkpFile | string => {
    try {
      const rec = new VffRecorder(createVff() as unknown as Shadow);
      // the recorder stands in for openskp's builder: its definitions are RecordedDefinition handles, typed here as openskp's
      const builder = rec as unknown as Builder<VffComponentDefinitionBuilder>;
      return writeSkp(builder, rec.flagger() as unknown as Flagger<VffComponentDefinitionBuilder>, doc, layerIds, flat, false);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  });
  if (typeof value === "string") {
    routes.reasons[value] = (routes.reasons[value] ?? 0) + 1;
    return { file: null, draws };
  }
  return { file: value, draws };
}

/** Runs `fn` and returns its value with the bytes crypto.getRandomValues gave, in order (a fallback replays them) */
function capturingGuids<T>(fn: () => T): { value: T; draws: Uint8Array[] } {
  const cr = (globalThis as unknown as { crypto: { getRandomValues(a: ArrayBufferView): ArrayBufferView } }).crypto;
  const real = cr.getRandomValues;
  const draws: Uint8Array[] = [];
  cr.getRandomValues = (a: ArrayBufferView): ArrayBufferView => {
    real.call(cr, a);
    draws.push(new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength)));
    return a;
  };
  try {
    return { value: fn(), draws };
  } finally {
    cr.getRandomValues = real;
  }
}

/** Export SketchUp 2017 through the Rust classic writer when the drawing is one it takes (openskp otherwise, as before) */
export const ROUTE_2017 = true;

function routedWrite(skp: SkpBuilder, doc: VwxDocument, layerIds: ReadonlySet<string>, flat: readonly FlatObject[]): { file: SkpFile | null; draws: readonly Uint8Array[] } {
  if (!ROUTE_2017 || !wasm.inUse() || !wasm.warm(CLASSIC_OP)) return { file: null, draws: [] };
  const rec = new ClassicRecorder(skp);
  try {
    return { file: writeSkp(rec, rec.flagger(), doc, layerIds, flat, true), draws: rec.draws };
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    routes.reasons[why] = (routes.reasons[why] ?? 0) + 1;
    return { file: null, draws: rec.draws };
  }
}

/**
 * Runs `fn` with crypto.getRandomValues answering `draws` first (16 bytes each, in the order they were drawn), then the
 * source as it was: a fallback to openskp after the module drew GUIDs writes the same bytes as openskp alone.
 */
function replayingGuids<T>(draws: readonly Uint8Array[], fn: () => T): T {
  if (draws.length === 0) return fn();
  const cr = (globalThis as unknown as { crypto: { getRandomValues(a: ArrayBufferView): ArrayBufferView } }).crypto;
  const real = cr.getRandomValues;
  let next = 0;
  cr.getRandomValues = (a: ArrayBufferView): ArrayBufferView => {
    if (next < draws.length && draws[next].length === a.byteLength) {
      new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(draws[next++]);
      return a;
    }
    return real.call(cr, a);
  };
  try {
    return fn();
  } finally {
    cr.getRandomValues = real;
  }
}

/**
 * How many exports went through the routed writer, and how many stayed on openskp (2017; 2025 is counted apart), for the
 * checks to report; `reasons` counts why each of the latter stayed.
 */
export const routes = { routed: 0, fallback: 0, routed2025: 0, fallback2025: 0, reasons: {} as Record<string, number> };

/**
 * exportSkp through one of openskp's writers, `flags` its way of setting each edge's soft and smooth flags. `classic` is the
 * 2017 writer, which adds a layer (a tag) only before any definition, so its tags are all made first.
 */
function writeSkp<D extends Into<D>>(skp: Builder<D>, flags: Flagger<D>, doc: VwxDocument, layerIds: ReadonlySet<string>, flat: readonly FlatObject[], classic: boolean): SkpFile {
  const tree = doc.model3dTree();
  const shown = new Set(doc.model3d().map((m) => m.objectId));
  const objects = tree.objects.filter((o) => layerIds.has(o.layerId) && shown.has(o.id));
  const info = (id: string) => doc.object(id);
  const classes = new Map(doc.classes().map((c) => [c.index, c]));
  const none = doc.classes().find((c) => c.name === "None")?.index ?? -1;

  // the symbols the objects place, through one another, and which of them draw anything
  const used = new Set<number>();
  const use = (n: ModelTreeNode): void => {
    for (const i of n.instances) {
      if (used.has(i.symbol)) continue;
      used.add(i.symbol);
      use(tree.symbols[i.symbol].content);
    }
    n.groups.forEach(use);
  };
  objects.forEach(use);
  // symbols come before any that place them, so one pass decides
  const draws = tree.symbols.map(() => false);
  const drawsAnything = (n: ModelTreeNode): boolean =>
    n.pieces.some((p) => hasArea(p.triangles) || (p.line && p.line.length >= 6)) || n.instances.some((i) => draws[i.symbol]) || n.groups.some(drawsAnything);
  tree.symbols.forEach((s, k) => (draws[k] = used.has(k) && drawsAnything(s.content)));
  const within = (n: ModelTreeNode): ModelTreeNode[] => [n, ...n.groups.flatMap(within)];
  const nodes = [...tree.symbols.filter((_, k) => draws[k]).map((s) => s.content), ...objects].flatMap(within);

  // materials first: a colour and opacity each, or a texture and opacity
  const textures = new Map(doc.resources().filter((r) => r.kind === "texture").map((r) => [r.index, r]));
  const looks = new Map<string, Look>();
  const materialName = namer();
  const texturesOut = new Set<number>();
  const lookKey = (p: ModelTreePiece): string => {
    const res = p.texture > 0 ? textures.get(p.texture) : undefined;
    if (res?.image && imageKind(res.image)) return `t${p.texture}/${p.opacity}`;
    // one without an image shows its colour in the 3D view too
    if (res?.image) texturesOut.add(p.texture);
    return `${p.color.toLowerCase().slice(0, 7)}/${p.opacity}`;
  };
  const lookOf = (p: ModelTreePiece): Look => looks.get(lookKey(p))!;
  for (const n of nodes) {
    for (const p of n.pieces) {
      if (p.triangles.length < 9) continue;
      const key = lookKey(p);
      if (looks.has(key)) continue;
      const opacity = p.opacity < 1 ? p.opacity : undefined;
      const see = opacity === undefined ? "" : ` ${Math.round(opacity * 100)}%`;
      const res = key.startsWith("t") ? textures.get(p.texture)! : undefined;
      if (res?.image) {
        const tile = res.imageSize && res.imageSize > 0 ? res.imageSize : DEFAULT_IMAGE_MM;
        const width = tile / MM_PER_INCH;
        const px = res.imagePixels;
        const height = px && px.width > 0 && px.height > 0 ? (width * px.height) / px.width : width;
        const name = materialName(`${res.name || "Texture"}${see}`);
        const material = skp.addTextureMaterial(name, res.image, `${res.name || "texture"}.${imageKind(res.image)}`, height, width, opacity);
        looks.set(key, { material, texture: { width, height, tile } });
      } else {
        const color = p.color.toLowerCase().slice(0, 7);
        looks.set(key, { material: skp.addMaterial(materialName(`${color}${see}`), rgb(color), opacity) });
      }
    }
  }

  // then tags: each class anything is in, but None
  const tags = new Map<number, number>();
  const tagName = namer();
  tagName(UNTAGGED);
  const tagOf = (classIndex: number): number | undefined => {
    if (classIndex === none) return undefined;
    let tag = tags.get(classIndex);
    if (tag === undefined) {
      const c = classes.get(classIndex);
      if (!c) return undefined;
      tag = skp.addLayer(tagName(c.name), { hidden: c.visibility === "hidden" });
      tags.set(classIndex, tag);
    }
    return tag;
  };
  for (const n of nodes) {
    n.pieces.forEach((p) => tagOf(p.classIndex));
    n.instances.forEach((i) => tagOf(i.classIndex));
    n.groups.forEach((g) => tagOf(g.classIndex));
  }
  const objectClass = new Map(objects.map((o) => [o.id, info(o.id)?.classIndex ?? none]));
  objectClass.forEach((c) => tagOf(c));
  // the 2D linework, by layer and class, and its classes' tags
  const classIndex = new Map(doc.classes().map((c) => [c.name, c.index]));
  const linework = new Map<string, Map<number, Chain[]>>();
  for (const f of flat) {
    const chains = chainsOf(f);
    if (!chains.length) continue;
    const cls = classIndex.get(f.className) ?? none;
    tagOf(cls);
    const byClass = linework.get(f.layerId) ?? linework.set(f.layerId, new Map()).get(f.layerId)!;
    const list = byClass.get(cls);
    if (list) pushAll(list, chains);
    else byClass.set(cls, chains);
  }

  // texts alone, or objects flattened to nothing: the 2017 writer takes no empty file, and its refusal is written for programmers
  const loci = objects.flatMap(within).some((n) => n.pieces.some((p) => p.point)) || flat.some((f) => f.shape.kind === "locus" && f.shape.points[0]);
  if (classic && !linework.size && !loci && !objects.some(drawsAnything)) throw new Error("there are no 3D objects on the design layers chosen");

  // the 2D loci's classes' tags too, before any definition is written (the 2017 writer adds a layer only before the
  // definitions); made here in the order the loci are, after the linework's, as the loci's own tags were made last
  if (classic) {
    for (const f of flat) {
      if (f.shape.kind === "locus" && f.shape.points[0]) tagOf(classIndex.get(f.className) ?? none);
    }
  }

  const defName = namer();
  const defs: (D | undefined)[] = [];
  let faces = 0;
  // a group in an object or a symbol is defined before what holds it (openskp writes one
  // definition at a time) and placed in it as a group
  const inner = new Map<ModelTreeGroup, D>();
  const define = (n: ModelTreeNode): void => {
    for (const g of n.groups) {
      if (!drawsAnything(g)) continue;
      define(g);
      inner.set(g, skp.addComponentDefinition(defName(g.name || "Group"), (def) => write(def, g, g.classIndex), { isGroup: true }));
    }
  };
  const write = (target: D, n: ModelTreeNode, own: number): void => {
    faces += writeNode(target, n, own, lookOf, tagOf, flags);
    for (const g of n.groups) {
      const def = inner.get(g);
      const layer = tagOf(g.classIndex);
      // unnamed, as SketchUp leaves a group it makes
      if (def) target.addGroupInstance(def, { name: g.name ?? "", ...(layer !== undefined ? { layer } : {}) });
    }
    for (const i of n.instances) {
      const def = defs[i.symbol];
      if (def) target.addInstance(def, instanceOptions(i, tagOf(i.classIndex)));
    }
  };

  // components, each before any that places it
  tree.symbols.forEach((s, k) => {
    if (!draws[k]) return;
    define(s.content);
    defs[k] = skp.addComponentDefinition(defName(s.name || "Symbol"), (def) => write(def, s.content, none));
  });

  // groups: every object but a symbol placed on its own, then those
  const alone = (o: (typeof objects)[number]): boolean => o.pieces.length === 0 && o.instances.length === 1 && o.instances[0].id === o.id;
  let groups = 0;
  for (const o of objects) {
    if (alone(o) || !drawsAnything(o)) continue;
    const own = objectClass.get(o.id) ?? none;
    const about = info(o.id);
    // its own name, else its kind ("extrude" as "Extrude", "3d-polygon" as "3d polygon")
    const kind = about?.typeName.replace(/-/g, " ").replace(/^./, (a) => a.toUpperCase());
    define(o);
    skp.addGroup((def) => write(def, o, own), { name: defName(about?.name || kind || "Object"), layer: tagOf(own) });
    groups++;
  }
  // the 2D linework: a group for each layer, named for it, holding its class None's edges and a group for each
  // other class's, on the class's tag (each defined before the layer's group, as openskp writes one at a time)
  let lines = 0;
  const layerNames = new Map(doc.layers().map((l) => [l.id, l.name]));
  for (const [layerId, byClass] of linework) {
    const inside: [D, number][] = [];
    for (const [cls, chains] of byClass) {
      if (cls !== none) inside.push([skp.addComponentDefinition(defName(classes.get(cls)?.name || "Class"), (def) => (lines += writeChains(def, chains)), { isGroup: true }), cls]);
    }
    const own = byClass.get(none);
    skp.addGroup(
      (def) => {
        if (own) lines += writeChains(def, own);
        for (const [d, cls] of inside) {
          const layer = tagOf(cls);
          def.addGroupInstance(d, { name: classes.get(cls)?.name ?? "", ...(layer !== undefined ? { layer } : {}) });
        }
      },
      { name: defName(`${layerNames.get(layerId) || "Layer"} 2D`) },
    );
    groups++;
  }
  for (const o of objects) {
    if (!alone(o)) continue;
    const [i] = o.instances;
    const def = defs[i.symbol];
    if (def) skp.addInstance(def, instanceOptions(i, tagOf(i.classIndex)));
  }
  // 3D loci as guide points on their class's tag, which only the model itself holds (the groups, theirs too, are where the layers are)
  for (const n of objects.flatMap(within)) {
    for (const p of n.pieces) if (p.point) guidePoint([p.point[0] / MM_PER_INCH, p.point[1] / MM_PER_INCH, p.point[2] / MM_PER_INCH], tagOf(p.classIndex));
  }
  // and 2D loci at their layer's elevation, on their class's tag
  for (const f of flat) {
    const p = f.shape.kind === "locus" ? f.shape.points[0] : undefined;
    if (p) guidePoint([p.x / MM_PER_INCH, p.y / MM_PER_INCH, f.z / MM_PER_INCH], tagOf(classIndex.get(f.className) ?? none));
  }

  const textsLeftOut = flat.filter((f) => f.shape.kind === "text" && f.shape.text).length;
  /** a guide point, on its tag when it has one (openskp's writer takes the tag as a layer) */
  function guidePoint(at: Point3, tag: number | undefined): void {
    skp.addConstructionPoint(at, tag === undefined ? undefined : { layer: tag });
  }
  return { bytes: skp.toBytes(), components: defs.filter(Boolean).length, groups, faces, texturesLeftOut: texturesOut.size, lines, textsLeftOut };
}

/**
 * Whether any of these triangles would be written: one with no area is left out (SLIVER, by the corners as they are welded), and
 * SketchUp takes no component or group with nothing in it, so an object flattened to a line is left out whole.
 */
function hasArea(t: ArrayLike<number>): boolean {
  const same = (a: number, b: number): boolean => [0, 1, 2].every((k) => Math.round(t[a + k]! * WELD) === Math.round(t[b + k]! * WELD));
  for (let i = 0; i + 8 < t.length; i += 9) {
    const ax = t[i + 3]! - t[i]!;
    const ay = t[i + 4]! - t[i + 1]!;
    const az = t[i + 5]! - t[i + 2]!;
    const bx = t[i + 6]! - t[i]!;
    const by = t[i + 7]! - t[i + 1]!;
    const bz = t[i + 8]! - t[i + 2]!;
    if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) > SLIVER && !same(i, i + 3) && !same(i + 3, i + 6) && !same(i, i + 6)) return true;
  }
  return false;
}

/** list.push(...items) with no limit on how many: a call takes its arguments on the stack, which overflows past about 120,000. */
function pushAll<T>(list: T[], items: readonly T[]): void {
  for (const item of items) list.push(item);
}

/** An instance's placement and what it is on, as openskp's addInstance takes them. */
function instanceOptions(i: ModelTreeInstance, layer: number | undefined) {
  const m = i.matrix;
  // openskp's matrix is row by row, x' = m00 x + m01 y + m02 z; the tree's rows are the axes' images
  const matrix3x3: Matrix3x3 = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
  const translation: Point3 = [m[9] / MM_PER_INCH, m[10] / MM_PER_INCH, m[11] / MM_PER_INCH];
  return { matrix3x3, translation, ...(i.name ? { name: i.name } : {}), ...(layer !== undefined ? { layer } : {}) };
}

/**
 * One component's or group's faces and lines, written into `target`: a mesh's faces as they are, others'
 * triangles joined into faces, the edges between faces closer than 20° softened. `own` is the class
 * of what holds them, whose tag their faces don't repeat. Returns how many faces were written.
 */
/** write.rs's operation 5: a node's geometry (writeNode's faces and lines) flat. */
const NODE_OP = 5;

/**
 * A node's geometry as write.rs gives it: corners in inches (3 each), each edge's softened and used-by-a-loop flags (bytes),
 * faces and lines flat as corner numbers (u32), and the (u, v) of the textured faces' pins (doubles, 6 a pin set).
 */
interface RoutedGeometry {
  pts: Float64Array;
  soft: Uint8Array;
  inby: Uint8Array;
  faces: Uint32Array;
  pins: Float64Array;
  lines: Uint32Array;
}

/** Numbers growing in one Float64Array, which goes to the module as its bytes (no plain array of them is made). */
class Doubles {
  private buf = new Float64Array(256);
  private n = 0;

  push(x: number): void {
    if (this.n === this.buf.length) this.grow(this.n + 1);
    this.buf[this.n++] = x;
  }

  pushAll(xs: ArrayLike<number>): void {
    if (this.n + xs.length > this.buf.length) this.grow(this.n + xs.length);
    for (let i = 0; i < xs.length; i++) this.buf[this.n++] = xs[i]!;
  }

  get length(): number {
    return this.n;
  }

  /** the numbers' bytes, for the call's message (a view of the same memory) */
  bytes(): Uint8Array {
    return new Uint8Array(this.buf.buffer, 0, this.n * 8);
  }

  private grow(need: number): void {
    const next = new Float64Array(Math.max(need, Math.ceil(this.buf.length * 1.5)));
    next.set(this.buf.subarray(0, this.n));
    this.buf = next;
  }
}

/** A node's routed geometry, with each piece's material, tag and whether its look is textured (emitRouted reads them by piece). */
interface RoutedNode {
  geo: RoutedGeometry;
  material: number[];
  tag: (number | undefined)[];
  textured: boolean[];
}

/**
 * A node's geometry from the module (write.rs's operation 5), or NO_WASM when the module isn't in use: the pieces
 * (in the order writeNode reads them, with their looks and tags asked the same way), their triangles, uvs, faces and
 * lines flat.
 */
function routeNode(n: ModelTreeNode, own: number, lookOf: (p: ModelTreePiece) => Look, tagOf: (classIndex: number) => number | undefined): RoutedNode | typeof NO_WASM {
  if (!wasm.inUse() || !wasm.warm(NODE_OP)) return NO_WASM;
  const meta = new Doubles();
  const tri = new Doubles();
  const uv = new Doubles();
  const faces = new Doubles();
  const faceUv = new Doubles();
  const faceMeta = new Doubles();
  const lines = new Doubles();
  const material: number[] = [];
  const tag: (number | undefined)[] = [];
  const textured: boolean[] = [];
  let triAt = 0;
  let uvAt = 0;
  for (const p of n.pieces) {
    const draws = p.triangles.length >= 9;
    const look = draws ? lookOf(p) : undefined;
    const tx = !!look?.texture;
    const t = draws ? (p.classIndex === own ? undefined : tagOf(p.classIndex)) : undefined;
    material.push(look?.material ?? 0);
    tag.push(t);
    textured.push(tx);
    // per piece: draws, faceCount, faceStart, triOff, triLen, uvOff, uvLen, textured, material, tile, tag, lineOff, lineLen
    const m = [draws ? 1 : 0, -1, 0, 0, 0, -1, -1, tx ? 1 : 0, look?.material ?? 0, look?.texture?.tile ?? 0, t ?? -1, -1, -1];
    if (draws && p.faces) {
      m[1] = p.faces.length;
      m[2] = faceMeta.length / 4;
      for (const f of p.faces) {
        faceMeta.push(faces.length);
        faceMeta.push(f.corners.length);
        faceMeta.push(f.uvs ? faceUv.length : -1);
        faceMeta.push(f.uvs ? f.uvs.length : -1);
        faces.pushAll(f.corners);
        if (f.uvs) faceUv.pushAll(f.uvs);
      }
    } else if (draws) {
      m[3] = triAt;
      m[4] = p.triangles.length;
      tri.pushAll(p.triangles);
      triAt += p.triangles.length;
      if (tx && p.uvs) {
        m[5] = uvAt;
        m[6] = p.uvs.length;
        uv.pushAll(p.uvs);
        uvAt += p.uvs.length;
      }
    }
    if (p.line) {
      m[11] = lines.length;
      m[12] = p.line.length;
      lines.pushAll(p.line);
    }
    meta.pushAll(m);
  }
  // the numbers go over as their bytes (a byte view is handed to the module without a copy on this side)
  const geo = wasm.call(NODE_OP, { pieces: meta.bytes(), tri: tri.bytes(), uv: uv.bytes(), faces: faces.bytes(), faceUv: faceUv.bytes(), faceMeta: faceMeta.bytes(), lines: lines.bytes() });
  if (geo === NO_WASM) return NO_WASM;
  return { geo: geo as RoutedGeometry, material, tag, textured };
}

/**
 * The warm-up (format's WasmSlot.warmWith) for both operations the writer runs: the classic writer's stream of a tiny
 * made-up drawing (operation 6, classicRecord.ts) and a made-up node's geometry (operation 5, routeNode's layout: a plain
 * triangle piece, and a textured one with its uvs), so each one's usual code runs once the module is warm.
 */
function nodeWarmInput(): Record<string, unknown> {
  const pieces = [
    [1, -1, 0, 0, 9, -1, -1, 0, 0, 0, -1, -1, -1],
    [1, -1, 0, 9, 9, 0, 6, 1, 1, 400, -1, -1, -1],
  ].flat();
  return {
    pieces,
    tri: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0]),
    uv: Float64Array.from([0, 0, 1, 0, 0, 1]),
    faces: [],
    faceUv: [],
    faceMeta: [],
    lines: [],
  };
}
// the location read (operation 0, skpGeo.ts) runs on a file with no location too: its scans compile here
wasm.warmWith(() => [
  [CLASSIC_OP, classicWarmInput()],
  [NODE_OP, nodeWarmInput()],
  [0, new Uint8Array(64)],
  [VFF_OP, vffWarmInput()],
  [ZIP_OP, zipWarmInput()],
]);

/**
 * The UV pins of three corners as write.rs gives them: the corners (three numbers from `at` in `corners`) and their (u, v)
 * (six doubles from `uat` in `uvs`).
 */
function pinsAt(pts: Float64Array, corners: Uint32Array, at: number, uvs: Float64Array, uat: number): UvPair[] {
  const out: UvPair[] = [];
  for (let i = 0; i < 3; i++) {
    const k = corners[at + i]!;
    out.push([[pts[3 * k]!, pts[3 * k + 1]!, pts[3 * k + 2]!], [uvs[uat + 2 * i]!, uvs[uat + 2 * i + 1]!]]);
  }
  return out;
}

/**
 * writeNode's faces and lines from a node's routed geometry, in the order writeNode writes them: each face's
 * outside is written when openskp takes it, its edges' flags as the TypeScript's do, and a refused face's triangles
 * are written one by one. Returns how many faces were written. The face list is read in place: a loop is the run of
 * `faces` at its offset (its corners, then the ids of its edges), so no array is made for a loop or a triangle.
 */
function emitRouted<D extends Into<D>>(target: D, r: RoutedNode, flags: Flagger<D>): number {
  const { pts, soft, inby, faces, pins, lines } = r.geo;
  // a corner's point, made once: the points are only read (by the recorder, or by openskp), so a corner shared by its faces is one array
  const made: (Point3 | undefined)[] = new Array(pts.length / 3);
  const pt = (k: number): Point3 => {
    let p = made[k];
    if (p === undefined) made[k] = p = [pts[3 * k]!, pts[3 * k + 1]!, pts[3 * k + 2]!];
    return p;
  };
  // an edge's soft flag; a refused face's triangles are soft where no face of the node has them as a loop's edge
  const softOf = new Uint8Array(soft.length);
  const triSoftOf = new Uint8Array(soft.length);
  for (let e = 0; e < soft.length; e++) {
    softOf[e] = soft[e] ? 1 : 0;
    triSoftOf[e] = soft[e] || !inby[e] ? 1 : 0;
  }
  const drawn = new Uint8Array(soft.length);
  let count = 0;
  // the recorder takes a face with no texture by its corners' numbers: no point, loop or option is made for it
  const numbered = target instanceof RecDef ? target : null;
  const newEdges: number[] = [];
  const newFlags: number[] = [];
  const putNumbered = (rec: RecDef, corner: number[], len: number[], edge: number[], flag: Uint8Array, piece: number): boolean => {
    newEdges.length = 0;
    newFlags.length = 0;
    for (let li = 0; li < len.length; li++) {
      const ids = edge[li]!;
      for (let i = 0, n = len[li]!; i < n; i++) {
        const e = faces[ids + i]!;
        if (drawn[e] || newEdges.includes(e)) continue;
        newEdges.push(e);
        newFlags.push(flag[e]!);
      }
    }
    if (!rec.addNumbered(pts, faces, corner, len, newFlags, r.material[piece], r.tag[piece])) return false;
    for (let i = 0; i < newEdges.length; i++) drawn[newEdges[i]!] = 1;
    count++;
    return true;
  };
  // the loops of one face (or one triangle): loop l is `len[l]` corners at `corner[l]` in `faces`, its edge ids at `edge[l]`
  const put = (corner: number[], len: number[], edge: number[], flag: Uint8Array, uv: UvPair[] | undefined, piece: number): boolean => {
    if (numbered && !uv) return putNumbered(numbered, corner, len, edge, flag, piece);
    const next: [Point3, Point3, boolean][] = [];
    const fresh: number[] = [];
    for (let li = 0; li < len.length; li++) {
      const at = corner[li]!;
      const ids = edge[li]!;
      const n = len[li]!;
      for (let i = 0; i < n; i++) {
        const e = faces[ids + i]!;
        if (drawn[e] || fresh.includes(e)) continue;
        fresh.push(e);
        next.push([pt(faces[at + i]!), pt(faces[at + ((i + 1) % n)]!), flag[e] === 1]);
      }
    }
    const done = flags(target, next);
    const material = r.material[piece];
    const tag = r.tag[piece];
    const loops: Point3[][] = [];
    for (let li = 0; li < len.length; li++) {
      const loop: Point3[] = [];
      for (let i = 0; i < len[li]!; i++) loop.push(pt(faces[corner[li]! + i]!));
      loops.push(loop);
    }
    try {
      target.addFace(loops[0]!, {
        material,
        ...(uv ? { frontUv: uv } : { backMaterial: material }),
        ...(tag !== undefined ? { layer: tag } : {}),
        ...(loops.length > 1 ? { holes: loops.slice(1) } : {}),
      });
    } catch (err) {
      done();
      if (err instanceof SkpWriteError) return false;
      throw err;
    }
    done();
    fresh.forEach((e) => (drawn[e] = 1));
    count++;
    return true;
  };
  // `at` walks the faces (and each textured face's pin corners), `pv` the pins' (u, v)
  let at = 0;
  let pv = 0;
  while (at < faces.length) {
    const piece = faces[at++]!;
    const loopCount = faces[at++]!;
    const corner: number[] = [];
    const len: number[] = [];
    const edge: number[] = [];
    for (let l = 0; l < loopCount; l++) {
      const n = faces[at++]!;
      corner.push(at);
      len.push(n);
      at += n;
      edge.push(at);
      at += n;
    }
    const triCount = faces[at++]!;
    const triAt = at;
    at += 6 * triCount;
    let facePins: UvPair[] | undefined;
    const pinAt = at;
    const pinUv = pv;
    if (r.textured[piece]) {
      facePins = pinsAt(pts, faces, at, pins, pv);
      at += 3 + 3 * triCount;
      pv += 6 + 6 * triCount;
    }
    if (put(corner, len, edge, softOf, facePins, piece)) continue;
    // refused (a corner off its plane by openskp's measure): its triangles, soft between themselves
    for (let t = 0; t < triCount; t++) {
      const tc = triAt + 6 * t;
      put([tc], [3], [tc + 3], triSoftOf, r.textured[piece] ? pinsAt(pts, faces, pinAt + 3 + 3 * t, pins, pinUv + 6 + 6 * t) : undefined, piece);
    }
  }
  at = 0;
  while (at < lines.length) {
    const len = lines[at++]!;
    const ks: Point3[] = [];
    for (let i = 0; i < len; i++) ks.push(pt(lines[at + i]!));
    at += len;
    target.addPolyline(ks);
  }
  return count;
}

function writeNode<D extends Into<D>>(
  target: D,
  n: ModelTreeNode,
  own: number,
  lookOf: (p: ModelTreePiece) => Look,
  tagOf: (classIndex: number) => number | undefined,
  flags: Flagger<D>,
): number {
  const routed = routeNode(n, own, lookOf, tagOf);
  if (routed !== NO_WASM) return emitRouted(target, routed, flags);
  const c = new Corners();
  const list: Face[] = [];
  for (const p of n.pieces) {
    if (p.triangles.length < 9) continue;
    const look = lookOf(p);
    const base = { look, lookKey: String(look.material), tag: p.classIndex === own ? undefined : tagOf(p.classIndex) };
    // a piece of hundreds of thousands of triangles joins into as many faces: pushed one by one, as a spread
    // of that many arguments overflows the call stack
    if (p.faces) for (const f of p.faces) pushAll(list, meshFace(c, f, base, !!look.texture));
    else pushAll(list, joined(c, p, base, !!look.texture));
  }
  simplify(c, list);

  // the edges between faces closer than 20°, but between faces of two looks lying flat on each other
  const by = new Map<string, number[]>();
  list.forEach((f, k) => {
    for (const loop of f.loops) for (let i = 0; i < loop.length; i++) {
      const key = edgeKey(loop[i], loop[(i + 1) % loop.length]);
      const at = by.get(key);
      if (at) at.push(k);
      else by.set(key, [k]);
    }
  });
  const soft = new Set<string>();
  for (const [key, at] of by) {
    if (at.length !== 2) continue;
    const [a, b] = [list[at[0]], list[at[1]]];
    const cos = dot(a.normal, b.normal);
    if (cos > SOFT && !(cos > 1 - 1e-9 && a.lookKey !== b.lookKey)) soft.add(key);
  }

  const drawn = new Set<string>();
  let count = 0;
  const put = (loops: number[][], f: Face, normal: Vec, softAt: (key: string) => boolean): boolean => {
    const next: [Point3, Point3, boolean][] = [];
    const fresh: string[] = [];
    for (const loop of loops) for (let i = 0; i < loop.length; i++) {
      const [a, b] = [loop[i], loop[(i + 1) % loop.length]];
      const key = edgeKey(a, b);
      if (drawn.has(key) || fresh.includes(key)) continue;
      fresh.push(key);
      next.push([c.point(a), c.point(b), softAt(key)]);
    }
    const done = flags(target, next);
    try {
      target.addFace(loops[0].map((k) => c.point(k)), {
        material: f.look.material,
        ...(f.look.texture ? { frontUv: pins(c, loops[0], f, normal) } : { backMaterial: f.look.material }),
        ...(f.tag !== undefined ? { layer: f.tag } : {}),
        ...(loops.length > 1 ? { holes: loops.slice(1).map((l) => l.map((k) => c.point(k))) } : {}),
      });
    } catch (err) {
      done();
      if (err instanceof SkpWriteError) return false;
      throw err;
    }
    done();
    fresh.forEach((key) => drawn.add(key));
    count++;
    return true;
  };
  for (const f of list) {
    if (put(f.loops, f, f.normal, (key) => soft.has(key))) continue;
    // refused (a corner off its plane by openskp's measure): its triangles, soft between themselves
    for (const t of f.triangles) put([t], f, f.normal, (key) => soft.has(key) || !by.has(key));
  }

  for (const p of n.pieces) {
    if (!p.line) continue;
    const ks: number[] = [];
    for (let i = 0; i + 2 < p.line.length; i += 3) {
      const k = c.id(p.line[i], p.line[i + 1], p.line[i + 2]);
      if (ks[ks.length - 1] !== k) ks.push(k);
    }
    if (ks.length >= 2) target.addPolyline(ks.map((k) => c.point(k)));
  }
  return count;
}

/**
 * A 2D object's linework, as chains of points in mm at its layer's elevation: a line's two ends, an outline's
 * rings (without the cuts a fill's outline makes to reach its holes), an arc as its true arc (a circle is one
 * too), or as straight edges no further than ARC_TOL from it where it isn't a circle, ARC_MIN to ARC_MAX a whole turn. None for what draws no line (a text, a locus, an arc of no size).
 */
function chainsOf(f: FlatObject): Chain[] {
  const s = f.shape;
  const at = (p: Pt): Vec => [p.x, p.y, f.z];
  let chains: Chain[] = [];
  switch (s.kind) {
    case "line":
      chains = [{ points: s.points.slice(0, 2).map(at), closed: false }];
      break;
    case "rect":
    case "polygon":
    case "polyline":
      chains = (s.closed ? ringsOf(s.points) : [s.points]).map((ring) => ({ points: ring.map(at), closed: s.closed }));
      break;
    case "arc": {
      if (!s.center || s.rx === undefined || s.ry === undefined || !s.sweepAngle) break;
      const rx = Math.abs(s.rx);
      const ry = Math.abs(s.ry);
      // the angle a straight edge may span and stay within ARC_TOL of the arc at its widest
      const most = (2 * Math.acos(Math.max(-1, 1 - ARC_TOL / Math.max(rx, ry, 1e-9))) * 180) / Math.PI;
      const step = Math.min(360 / ARC_MIN, Math.max(360 / ARC_MAX, most));
      const full = Math.abs(s.sweepAngle) >= 360;
      const sweep = full ? 360 * Math.sign(s.sweepAngle) : s.sweepAngle;
      const n = Math.max(1, Math.ceil(Math.abs(sweep) / step));
      const a0 = s.startAngle ?? 0;
      const points: Vec[] = [];
      for (let i = 0; i < (full ? n : n + 1); i++) {
        const a = ((a0 + (sweep * i) / n) * Math.PI) / 180;
        points.push([s.center.x + rx * Math.cos(a), s.center.y + ry * Math.sin(a), f.z]);
      }
      // a circle (or an arc of one) keeps its true arc, counter-clockwise from its start
      const round = Math.abs(rx - ry) <= 1e-9 * Math.max(rx, 1);
      const arc = round ? { center: [s.center.x, s.center.y, f.z] as Vec, radius: rx, start: sweep < 0 ? a0 + sweep : a0, sweep: Math.abs(sweep), segments: n } : undefined;
      chains = [{ points, closed: full, ...(arc ? { arc } : {}) }];
      break;
    }
    default:
      break;
  }
  // one whose points all lie within SketchUp's tolerance of its first draws nothing
  return chains.filter((c) => c.points.some((p) => Math.hypot(p[0] - c.points[0][0], p[1] - c.points[0][1]) >= SHORTEST));
}

/**
 * Chains of points as edges in `target`, each edge once, as a SketchUp edge is in one curve only: a whole ring
 * that passes no corner twice as a closed curve, else each run of edges not yet drawn as a curve, cut where it
 * would pass a corner it has already passed. Returns how many curves were written.
 */
function writeChains<D>(target: Into<D>, chains: readonly Chain[]): number {
  // welded on SketchUp's own tolerance, so lines that meet within it meet at one point
  const c = new Corners(1 / SHORTEST);
  const drawn = new Set<string>();
  let curves = 0;
  // a true arc, as openskp writes it: its centre and radius in inches, its angles in radians
  const arcOf = (a: NonNullable<Chain["arc"]>): void => {
    const center: Point3 = [a.center[0] / MM_PER_INCH, a.center[1] / MM_PER_INCH, a.center[2] / MM_PER_INCH];
    const normal: Point3 = [0, 0, 1];
    const radius = a.radius / MM_PER_INCH;
    const start = (a.start * Math.PI) / 180;
    // a whole turn is an arc too (openskp's addCircle would make a face, which a line drawing must not)
    // its edges are as many as the straight edges it replaces, so they hold to the same tolerance
    target.addArc(center, normal, radius, start, start + (a.sweep * Math.PI) / 180, { numSegments: a.segments });
    curves++;
  };
  const put = (ks: readonly number[], closed: boolean): void => {
    target.addPolyline(
      ks.map((k) => c.point(k)),
      closed ? { closed: true } : undefined,
    );
    curves++;
  };
  const apart = (a: number, b: number): boolean => length(sub(c.at[a], c.at[b])) >= SHORTEST;
  for (const chain of chains) {
    if (chain.arc) {
      arcOf(chain.arc);
      continue;
    }
    // a point closer to the last than SketchUp keeps apart is that point
    const ks: number[] = [];
    for (const [x, y, z] of chain.points) {
      const k = c.id(x, y, z);
      if (!ks.length || apart(ks[ks.length - 1], k)) ks.push(k);
    }
    if (chain.closed && ks.length > 1 && !apart(ks[0], ks[ks.length - 1])) ks.pop();
    if (ks.length < 2) continue;
    const n = ks.length;
    const closed = chain.closed && n >= 3;
    // edge i runs from corner i to the next; whether each is drawn here for the first time
    const fresh: boolean[] = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const key = edgeKey(ks[i], ks[(i + 1) % n]);
      fresh.push(!drawn.has(key));
      drawn.add(key);
    }
    if (closed && fresh.every(Boolean) && new Set(ks).size === n) {
      put(ks, true);
      continue;
    }
    // a ring's runs start after an edge already drawn, so none breaks where the ring happens to start
    const start = closed ? fresh.indexOf(false) + 1 : 0;
    let run: number[] = [];
    let passed = new Set<number>();
    const flush = (): void => {
      if (run.length >= 2) put(run, false);
      run = [];
      passed = new Set();
    };
    for (let j = 0; j < fresh.length; j++) {
      const i = (start + j) % fresh.length;
      const a = ks[i];
      const b = ks[(i + 1) % n];
      if (!fresh[i]) {
        flush();
        continue;
      }
      if (passed.has(b)) flush();
      if (!run.length) {
        run.push(a);
        passed.add(a);
      }
      run.push(b);
      passed.add(b);
    }
    flush();
  }
  return curves;
}

/** A mesh's face as a face, or its fan of triangles where its corners don't lie flat or its image isn't laid flat on it. */
function meshFace(c: Corners, f: { corners: number[]; uvs?: number[] }, base: Pick<Face, "look" | "lookKey" | "tag">, textured: boolean): Face[] {
  const ks: number[] = [];
  const uv = new Map<number, [number, number]>();
  for (let i = 0; i + 2 < f.corners.length; i += 3) {
    const k = c.id(f.corners[i], f.corners[i + 1], f.corners[i + 2]);
    if (ks[ks.length - 1] === k) continue;
    ks.push(k);
    if (f.uvs) uv.set(k, [f.uvs[(2 * i) / 3], f.uvs[(2 * i) / 3 + 1]]);
  }
  if (ks.length > 1 && ks[0] === ks[ks.length - 1]) ks.pop();
  if (ks.length < 3) return [];
  const own = textured && f.uvs ? uv : null;
  const fan = (): Face[] => {
    const out: Face[] = [];
    for (let i = 1; i + 1 < ks.length; i++) {
      const t = [ks[0], ks[i], ks[i + 1]];
      const n = newell(c, t);
      const len = length(n);
      if (new Set(t).size === 3 && len > SLIVER) out.push({ ...base, loops: [t], triangles: [t], normal: [n[0] / len, n[1] / len, n[2] / len], uv: own });
    }
    return out;
  };
  const n = newell(c, ks);
  const len = length(n);
  if (len <= SLIVER || new Set(ks).size !== ks.length) return fan();
  const normal: Vec = [n[0] / len, n[1] / len, n[2] / len];
  const d = dot(normal, c.at[ks[0]]);
  if (ks.some((k) => Math.abs(dot(normal, c.at[k]) - d) > PLANE_TOL) || (own && !affine(c, ks, own, normal))) return fan();
  const triangles: number[][] = [];
  for (let i = 1; i + 1 < ks.length; i++) triangles.push([ks[0], ks[i], ks[i + 1]]);
  return [{ ...base, loops: [ks], triangles, normal, uv: own }];
}

/** Whether (u, v) at `ks` lie on the face as one flat mapping does (as a face's texture pins place it). */
function affine(c: Corners, ks: readonly number[], uv: ReadonlyMap<number, [number, number]>, normal: Vec): boolean {
  const map = planeMap(c, ks.slice(0, 3), uv, normal);
  return !!map && ks.every((k) => near(map(c.at[k]), uv.get(k)!));
}

const near = (a: readonly number[], b: readonly number[]): boolean => Math.abs(a[0] - b[0]) <= UV_TOL * Math.max(1, Math.abs(b[0])) && Math.abs(a[1] - b[1]) <= UV_TOL * Math.max(1, Math.abs(b[1]));

/** The flat mapping of a plane through three corners that gives each its (u, v), or null when they are in a line. */
function planeMap(c: Corners, t: readonly number[], uv: ReadonlyMap<number, [number, number]>, normal: Vec): ((p: Vec) => [number, number]) | null {
  const o = c.at[t[0]];
  const e1 = sub(c.at[t[1]], o);
  const l1 = length(e1);
  if (!(l1 > 0)) return null;
  const x: Vec = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
  const y = cross(normal, x);
  const q1 = [dot(e1, x), dot(e1, y)];
  const e2 = sub(c.at[t[2]], o);
  const q2 = [dot(e2, x), dot(e2, y)];
  const det = q1[0] * q2[1] - q2[0] * q1[1];
  if (Math.abs(det) < 1e-12) return null;
  const [w0, w1, w2] = t.map((k) => uv.get(k));
  if (!w0 || !w1 || !w2) return null;
  // (u, v) = w0 + a·dx + b·dy, solved from the other two corners
  const du = [w1[0] - w0[0], w2[0] - w0[0]];
  const dv = [w1[1] - w0[1], w2[1] - w0[1]];
  const au = (du[0] * q2[1] - du[1] * q1[1]) / det;
  const bu = (du[1] * q1[0] - du[0] * q2[0]) / det;
  const av = (dv[0] * q2[1] - dv[1] * q1[1]) / det;
  const bv = (dv[1] * q1[0] - dv[0] * q2[0]) / det;
  return (p) => {
    const e = sub(p, o);
    const px = dot(e, x);
    const py = dot(e, y);
    return [w0[0] + au * px + bu * py, w0[1] + av * px + bv * py];
  };
}

/** A triangle as corner numbers, with (u, v) at each when its texture is laid by its own map. */
interface Tri {
  k: [number, number, number];
  uv?: [number, number][];
}

/** how far off an edge a corner may lie and still split it (mm) */
const ON_EDGE = 1e-4;

/**
 * Triangles split where a corner of another lies along one of their edges (a solid's cut leaves
 * them so: a window's corner part way along the wall face's edge), so that neighbours share whole
 * edges and can be joined across them. Only edges no other triangle shares can hold such a corner,
 * and only corners of such edges can be one.
 */
function healed(c: Corners, tris: readonly Tri[]): Tri[] {
  const uses = new Map<string, number>();
  for (const t of tris) for (let q = 0; q < 3; q++) {
    const key = edgeKey(t.k[q], t.k[(q + 1) % 3]);
    uses.set(key, (uses.get(key) ?? 0) + 1);
  }
  const lone = new Set<number>();
  for (const t of tris) for (let q = 0; q < 3; q++) if (uses.get(edgeKey(t.k[q], t.k[(q + 1) % 3])) === 1) lone.add(t.k[q]).add(t.k[(q + 1) % 3]);
  if (!lone.size) return [...tris];
  // the candidates by x, to find those within an edge's reach quickly
  const byX = [...lone].sort((a, b) => c.at[a][0] - c.at[b][0]);
  const xs = byX.map((k) => c.at[k][0]);
  const from = (x: number): number => {
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const out: Tri[] = [];
  const todo = [...tris];
  while (todo.length) {
    const t = todo.pop()!;
    let split = false;
    for (let q = 0; q < 3 && !split; q++) {
      const a = t.k[q];
      const b = t.k[(q + 1) % 3];
      // an edge made by a split here, or shared, holds none
      if (uses.get(edgeKey(a, b)) !== 1) continue;
      const pa = c.at[a];
      const ab = sub(c.at[b], pa);
      const span = dot(ab, ab);
      if (!(span > 0)) continue;
      const on: [number, number][] = [];
      for (let i = from(Math.min(pa[0], c.at[b][0]) - ON_EDGE); i < byX.length && xs[i] <= Math.max(pa[0], c.at[b][0]) + ON_EDGE; i++) {
        const k = byX[i];
        if (k === a || k === b) continue;
        const ak = sub(c.at[k], pa);
        const s = dot(ak, ab) / span;
        if (s <= 1e-9 || s >= 1 - 1e-9) continue;
        if (length(sub(ak, [ab[0] * s, ab[1] * s, ab[2] * s])) <= ON_EDGE) on.push([s, k]);
      }
      if (!on.length) continue;
      on.sort((x, y) => x[0] - y[0]);
      // a fan from the opposite corner over the edge's pieces, each turning the triangle's way
      const o = t.k[(q + 2) % 3];
      const lerp = (s: number): [number, number] => {
        const [ua, va] = t.uv![q];
        const [ub, vb] = t.uv![(q + 1) % 3];
        return [ua + (ub - ua) * s, va + (vb - va) * s];
      };
      const run: [number, number][] = [[0, a], ...on, [1, b]];
      for (let i = 0; i + 1 < run.length; i++) {
        const [s0, k0] = run[i];
        const [s1, k1] = run[i + 1];
        todo.push({ k: [k0, k1, o], ...(t.uv ? { uv: [lerp(s0), lerp(s1), t.uv[(q + 2) % 3]] } : {}) });
      }
      split = true;
    }
    if (!split) out.push(t);
  }
  return out;
}

/**
 * A piece's triangles joined into faces: each run of neighbours lying in the plane of the first,
 * facing its way and (with their own (u, v)) laid on its image as one, becomes a face of the loops
 * round its edge, holes and all. A run whose edge touches itself stays triangles.
 */
function joined(c: Corners, p: ModelTreePiece, base: Pick<Face, "look" | "lookKey" | "tag">, textured: boolean): Face[] {
  const t = p.triangles;
  const own = textured && p.uvs ? p.uvs : null;
  const given: Tri[] = [];
  for (let i = 0; i + 8 < t.length; i += 9) {
    const k: [number, number, number] = [c.id(t[i], t[i + 1], t[i + 2]), c.id(t[i + 3], t[i + 4], t[i + 5]), c.id(t[i + 6], t[i + 7], t[i + 8])];
    if (k[0] === k[1] || k[1] === k[2] || k[0] === k[2]) continue;
    const j = (i / 9) * 6;
    given.push({ k, ...(own ? { uv: [0, 1, 2].map((q) => [own[j + 2 * q], own[j + 2 * q + 1]] as [number, number]) } : {}) });
  }
  const tris: (Tri & { normal: Vec })[] = [];
  for (const tri of healed(c, given)) {
    const n = cross(sub(c.at[tri.k[1]], c.at[tri.k[0]]), sub(c.at[tri.k[2]], c.at[tri.k[0]]));
    const len = length(n);
    if (len > SLIVER) tris.push({ ...tri, normal: [n[0] / len, n[1] / len, n[2] / len] });
  }
  // the triangles round each edge
  const at = new Map<string, number[]>();
  tris.forEach((tri, i) => {
    for (let q = 0; q < 3; q++) {
      const key = edgeKey(tri.k[q], tri.k[(q + 1) % 3]);
      const list = at.get(key);
      if (list) list.push(i);
      else at.set(key, [i]);
    }
  });
  const out: Face[] = [];
  const taken = new Uint8Array(tris.length);
  for (let s = 0; s < tris.length; s++) {
    if (taken[s]) continue;
    taken[s] = 1;
    const seed = tris[s];
    const normal = seed.normal;
    const d = dot(normal, c.at[seed.k[0]]);
    const uv = own ? new Map<number, [number, number]>() : null;
    seed.uv?.forEach((w, q) => uv!.set(seed.k[q], w));
    const map = uv ? planeMap(c, seed.k, uv, normal) : null;
    const run = [s];
    for (let r = 0; r < run.length; r++) {
      const tri = tris[run[r]];
      for (let q = 0; q < 3; q++) {
        const a = tri.k[q];
        const b = tri.k[(q + 1) % 3];
        const list = at.get(edgeKey(a, b))!;
        if (list.length !== 2) continue;
        const o = list[0] === run[r] ? list[1] : list[0];
        if (taken[o]) continue;
        const other = tris[o];
        // the neighbour runs the shared edge the other way, so faces the same way round it
        const qa = other.k.indexOf(a);
        if (other.k[(qa + 2) % 3] !== b) continue;
        if (dot(other.normal, normal) <= 0 || other.k.some((k) => Math.abs(dot(normal, c.at[k]) - d) > PLANE_TOL)) continue;
        if (uv && (!map || !other.uv || other.k.some((k, i) => !near(map(c.at[k]), other.uv![i]) || (uv.has(k) && !near(uv.get(k)!, other.uv![i]))))) continue;
        taken[o] = 1;
        run.push(o);
        other.uv?.forEach((w, i) => uv!.set(other.k[i], w));
      }
    }
    const triangles = run.map((i) => [...tris[i].k]);
    const loops = run.length > 1 ? outline(c, triangles, normal) : [triangles[0]];
    if (loops) out.push({ ...base, loops, triangles, normal, uv });
    else for (const tri of triangles) out.push({ ...base, loops: [tri], triangles: [tri], normal, uv });
  }
  return out;
}

/** The loops round a run of triangles: its outside first (counter-clockwise about `normal`), then its holes; null when its edge touches itself. */
function outline(c: Corners, triangles: readonly number[][], normal: Vec): number[][] | null {
  const inside = new Set<string>();
  for (const t of triangles) for (let q = 0; q < 3; q++) inside.add(`${t[q]}>${t[(q + 1) % 3]}`);
  const next = new Map<number, number>();
  for (const t of triangles) {
    for (let q = 0; q < 3; q++) {
      const a = t[q];
      const b = t[(q + 1) % 3];
      if (inside.has(`${b}>${a}`)) continue;
      // two boundary edges leaving one corner: the run touches itself there
      if (next.has(a)) return null;
      next.set(a, b);
    }
  }
  const loops: number[][] = [];
  const done = new Set<number>();
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const loop: number[] = [];
    for (let k: number | undefined = start; k !== undefined && !done.has(k); k = next.get(k)) {
      done.add(k);
      loop.push(k);
    }
    if (loop.length < 3 || next.get(loop[loop.length - 1]) !== start) return null;
    loops.push(loop);
  }
  const outside = loops.filter((l) => dot(newell(c, l), normal) > 0);
  if (outside.length !== 1) return null;
  return [outside[0], ...loops.filter((l) => l !== outside[0])];
}

/** Each face's corners that lie in a line between their neighbours and belong to no other face, taken out. */
function simplify(c: Corners, list: Face[]): void {
  const uses = new Map<number, number>();
  for (const f of list) for (const loop of f.loops) for (const k of loop) uses.set(k, (uses.get(k) ?? 0) + 1);
  for (const f of list) {
    f.loops = f.loops.map((loop) => {
      const kept = loop.slice();
      for (let i = 0; kept.length > 3 && i < kept.length; ) {
        const k = kept[i];
        const a = c.at[kept[(i + kept.length - 1) % kept.length]];
        const b = c.at[kept[(i + 1) % kept.length]];
        const ab = sub(b, a);
        const span = length(ab);
        const ak = sub(c.at[k], a);
        if (uses.get(k) === 1 && span > 0 && length(cross(ab, ak)) / span < PLANE_TOL && dot(ak, ab) > 0 && dot(ak, ab) < span * span) kept.splice(i, 1);
        else i++;
      }
      return kept;
    });
  }
}

/**
 * Three of a face's corners, far apart, each with where it lies on the face's image, in images across and up:
 * openskp's writers measure the pins in SketchUp's own frame from the face's normal and over the material's
 * applied size, as SketchUp and openskp's reader do (they measured along the face's first edge, in inches,
 * before openskp 1.8).
 */
function pins(c: Corners, loop: readonly number[], f: Face, normal: Vec): UvPair[] {
  const tex = f.look.texture!;
  // the image projected along the face's main axis, as the 3D view lays it where the object doesn't
  const [ax, ay, az] = normal.map(Math.abs);
  const [iu, iv] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [0, 2] : [0, 1];
  const uvAt = (k: number): [number, number] => f.uv?.get(k) ?? [c.at[k][iu] / tex.tile, c.at[k][iv] / tex.tile];
  const p0 = loop[0];
  let p1 = loop[1];
  for (const k of loop) if (length(sub(c.at[k], c.at[p0])) > length(sub(c.at[p1], c.at[p0]))) p1 = k;
  const e = sub(c.at[p1], c.at[p0]);
  let p2 = loop[2];
  for (const k of loop) if (length(cross(e, sub(c.at[k], c.at[p0]))) > length(cross(e, sub(c.at[p2], c.at[p0])))) p2 = k;
  return [p0, p1, p2].map((k) => [c.point(k), uvAt(k)] as UvPair);
}
