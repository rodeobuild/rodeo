// The 3D model a mesh reader gives Rodeo (MeshFile): @rodeo.build/format's MeshModel with the drawing's own 2D objects
// (MeshShape, a NewShape with what holds it) and a model file's pages, and the helpers every such reader and the
// importer share: shapeOnLayer (a 2D object sized for its layer's scale), nearOrigin (a map's model moved near the
// origin), treeTop typed for these shapes, and countOf (what a reader left out, counted in words). No DOM.

import type { MeshCloudNode, NewShape } from "./types.ts";
import { NO_WASM, treeTop as kitTreeTop } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Millimetres in a point. */
const MM_PER_POINT = 25.4 / 72;

/**
 * A 2D object of a MeshFile as it is drawn on a layer of paper scale `scale` (1 for 1:1): a text sized in `points` takes
 * its height from them, and a line or a text placed at paper size (`paper`) is scaled about that point (a line's ends, a
 * text's anchor), so each reads the same size on paper whatever the layer's scale. Any other object is as given.
 */
export function shapeOnLayer(sh: { shape: NewShape; points?: number; paper?: { x: number; y: number } }, scale: number): NewShape {
  const about = sh.paper;
  const on = (p: { x: number; y: number }): { x: number; y: number } => (about ? { x: about.x + (p.x - about.x) * scale, y: about.y + (p.y - about.y) * scale } : p);
  if (sh.shape.kind === "text") {
    if (sh.points === undefined && !about) return sh.shape;
    return { ...sh.shape, at: on(sh.shape.at), ...(sh.points !== undefined ? { height: sh.points * MM_PER_POINT * scale } : {}) };
  }
  if (about && sh.shape.kind === "line") return { ...sh.shape, a: on(sh.shape.a), b: on(sh.shape.b) };
  return sh.shape;
}

// The model's types are the @rodeo.build/format package's (mesh.ts); a MeshFile adds the 2D objects and pages Rodeo keeps.
import type { MeshModel, MeshTree as TreeOf, MeshTreeGroup as GroupOf, MeshTreeNode as NodeOf } from "@rodeo.build/format";
export type { MeshLight, MeshLine, MeshModel, MeshPart, MeshTexture, MeshTreeInstance, MeshView } from "@rodeo.build/format";
import type { MeshCloud, MeshPart, MeshTreeInstance, MeshView } from "@rodeo.build/format";

/** A 2D object a file gives besides its faces (a Rhino file's curves and text), as MeshFile.shapes holds them. */
export interface MeshShape {
  shape: NewShape;
  group?: string;
  tag?: string;
  color?: { r: number; g: number; b: number };
  fill?: { r: number; g: number; b: number } | null;
  weight?: number;
  lineType?: { name: string; dashes: number[] };
  printedLineType?: { name: string; dashes: readonly number[] };
  points?: number;
  paper?: { x: number; y: number };
  source?: string;
}

export interface MeshFile extends MeshModel<MeshShape> {
  /**
   * 2D objects (a Rhino file's curves and text) in millimetres, flat in plan, each with what holds it as a
   * part's `group` and the tag it is on as a part's `tag`. `points` sizes a text in points on paper instead (a Rhino text dot, which has no size in
   * the model), so the layer it comes in on scales it as it does its own text; its `height` is then the 1:1 size.
   * `fill` is a closed shape's fill: a colour fills it solid, null leaves it empty (an outline), and none takes
   * the drawing's own attributes. `weight` is the pen's weight on paper in millimetres (a Rhino plot weight), and
   * `lineType` a dashed line's type: its name and its pattern in millimetres in the model, dashes positive, gaps
   * negative and dots 0, as a DXF line type's (the import finds or makes the drawing's line type for it, scaled by
   * the layer it comes in on). `printedLineType` is one whose dashes are millimetres on paper (a Rhino linetype with
   * printed distances): the same on every layer whatever its scale. `paper` marks a line or a text placed at paper size
   * about that point (millimetres in the model), as a dimension's end mark, its text's gap or a section plane's arrow:
   * a line's ends and a text's anchor are given as at 1:1, and the layer it comes in on scales them about the point
   * (shapeOnLayer). Left out, each takes the drawing's own
   * attributes.
   */
  shapes?: MeshShape[];
  /** a Rhino file's layouts, in page order: the importer makes each a sheet layer (rhinoLayouts.ts) */
  pages?: MeshPage[];
}

/** A layout: a page of paper with its own 2D objects and its details (views of the model), in millimetres. */
export interface MeshPage {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** its 2D objects, on the page with its lower left corner at 0, 0 */
  readonly shapes: NonNullable<MeshFile["shapes"]>;
  /** its details: each a rectangle on the page and the camera it shows the model through */
  readonly details: readonly { readonly name: string; readonly box: { x0: number; y0: number; x1: number; y1: number }; readonly view: MeshView | null }[];
}

/** The model as a tree whose repeated parts are symbols, its nodes holding Rodeo's 2D objects too. */
export type MeshTree = TreeOf<MeshShape>;
export type MeshTreeNode = NodeOf<MeshShape>;
export type MeshTreeGroup = GroupOf<MeshShape>;

/** A reader's point cloud as addMeshModel places it, its points in `mm` millimetres a unit, in class `classIndex`, from `source`. */
export function cloudNode(q: MeshCloud, mm: number, classIndex: number | undefined, source: string, moved?: readonly [number, number]): MeshCloudNode {
  return {
    ...(moved && (moved[0] || moved[1]) ? { moved } : {}),
    xyz: q.xyz,
    unit: mm,
    ...(q.rgb ? { rgb: q.rgb } : {}),
    ...(q.intensity ? { intensity: q.intensity } : {}),
    ...(q.classification ? { classification: q.classification } : {}),
    ...(classIndex !== undefined ? { classIndex } : {}),
    ...(q.name ? { name: q.name } : {}),
    source,
  };
}

/** How far from the origin a model's x or y may lie before nearOrigin moves it (mm): 10 km, past which float precision in 3D shows. */
const FAR_MM = 10_000_000;

/**
 * A map's or survey's model moved so that it lies about the origin: when its x or y reaches past 10 km,
 * the middle of its plan extent, rounded to a whole metre, goes to 0, 0, and `moved` says where that was
 * (heights stay). The faces, lines and points of its parts and its tree's top level and groups are moved;
 * symbols are in their own coordinates and stay, the instances placing them move.
 */
export function nearOrigin(file: MeshFile): MeshFile {
  const mm = file.frame?.mm ?? 1000;
  // the extent and the move are the module's (op 1427, mesh_origin.rs) over every point's x and y; the points move here
  const out = wasm.call(1427, [mm, nearOriginPairs(file)]);
  if (out === NO_WASM) return nearOriginTs(file);
  if (out === null) return file;
  const [dx, dy] = out as number[];
  return shiftNear(file, mm, dx, dy);
}

/** Every point of a model as its x and y, in a flat list (x0, y0, x1, y1, ...): the parts, lines and points of each node, each instance's origin, then the file's parts. */
function nearOriginPairs(file: MeshFile): number[] {
  const out: number[] = [];
  const take = (xyz: { length: number; [i: number]: number }): void => {
    for (let i = 0; i + 1 < xyz.length; i += 3) out.push(xyz[i], xyz[i + 1]);
  };
  const visit = (n: MeshTreeNode): void => {
    for (const p of n.parts) take(p.xyz);
    for (const l of n.lines ?? []) take(l.points);
    for (const q of n.points ?? []) take(q.at);
    // a cloud by its plan extent's corners, which give the extent its points give, not millions of pairs
    for (const c of n.clouds ?? []) {
      const b = planExtent(c.xyz);
      if (b) take([b[0], b[1], 0, b[2], b[3], 0]);
    }
    for (const i of n.instances) take([i.matrix[9], i.matrix[10], i.matrix[11]]);
    for (const g of n.groups) visit(g);
  };
  visit(file.tree?.top ?? { parts: file.parts, groups: [], instances: [] });
  if (file.tree) for (const p of file.parts) take(p.xyz);
  return out;
}

/** The x, y extent of flat x, y, z triples (x0, y0, x1, y1), null with none. */
function planExtent(xyz: Float64Array): [number, number, number, number] | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 1 < xyz.length; i += 3) {
    const x = xyz[i];
    const y = xyz[i + 1];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

/** nearOrigin in TypeScript: the fallback, and the extent the module mirrors. */
export function nearOriginTs(file: MeshFile): MeshFile {
  const mm = file.frame?.mm ?? 1000;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const take = (xyz: { length: number; [i: number]: number }): void => {
    for (let i = 0; i + 1 < xyz.length; i += 3) {
      if (xyz[i] < x0) x0 = xyz[i];
      if (xyz[i] > x1) x1 = xyz[i];
      if (xyz[i + 1] < y0) y0 = xyz[i + 1];
      if (xyz[i + 1] > y1) y1 = xyz[i + 1];
    }
  };
  const visit = (n: MeshTreeNode, f: (xyz: { length: number; [i: number]: number }) => void, at: (m: number[]) => void): void => {
    for (const p of n.parts) f(p.xyz);
    for (const l of n.lines ?? []) f(l.points);
    for (const q of n.points ?? []) f(q.at);
    for (const c of n.clouds ?? []) f(c.xyz);
    for (const i of n.instances) at(i.matrix);
    for (const g of n.groups) visit(g, f, at);
  };
  const top: MeshTreeNode = file.tree?.top ?? { parts: file.parts, groups: [], instances: [] };
  // a symbol's placing counts by where it puts the symbol's origin
  const origin = (m: number[]): void => take([m[9], m[10], m[11]]);
  visit(top, take, origin);
  if (file.tree) for (const p of file.parts) take(p.xyz);
  if (!Number.isFinite(x0)) return file;
  const far = Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) * mm > FAR_MM;
  if (!far) return file;
  // the middle, rounded to a whole metre in the file's units
  const metre = 1000 / mm;
  const dx = Math.round((x0 + x1) / 2 / metre) * metre;
  const dy = Math.round((y0 + y1) / 2 / metre) * metre;
  return shiftNear(file, mm, dx, dy);
}

/** A far model moved by (dx, dy) in its own units (mm over the file's unit): its points, instances' origins and 2D objects. */
function shiftNear(file: MeshFile, mm: number, dx: number, dy: number): MeshFile {
  const top: MeshTreeNode = file.tree?.top ?? { parts: file.parts, groups: [], instances: [] };
  const visit = (n: MeshTreeNode, f: (xyz: { length: number; [i: number]: number }) => void, at: (m: number[]) => void): void => {
    for (const p of n.parts) f(p.xyz);
    for (const l of n.lines ?? []) f(l.points);
    for (const q of n.points ?? []) f(q.at);
    for (const c of n.clouds ?? []) f(c.xyz);
    for (const i of n.instances) at(i.matrix);
    for (const g of n.groups) visit(g, f, at);
  };
  const shift = (xyz: { length: number; [i: number]: number }): void => {
    for (let i = 0; i + 1 < xyz.length; i += 3) {
      xyz[i] -= dx;
      xyz[i + 1] -= dy;
    }
  };
  const shiftAt = (m: number[]): void => {
    m[9] -= dx;
    m[10] -= dy;
  };
  visit(top, shift, shiftAt);
  if (file.tree) for (const p of file.parts) shift(p.xyz);
  // 2D objects are in millimetres, on the file and on the tree's nodes
  const by = { x: -dx * mm, y: -dy * mm };
  const movedShapes = (list: MeshFile["shapes"]): MeshFile["shapes"] => list?.map((s) => ({ ...s, shape: shapeMovedBy(s.shape, by) }));
  const nodeShapes = (n: MeshTreeNode): void => {
    if (n.shapes) n.shapes = movedShapes(n.shapes);
    n.groups.forEach(nodeShapes);
  };
  nodeShapes(top);
  return { ...file, ...(file.shapes ? { shapes: movedShapes(file.shapes) } : {}), moved: [(dx * mm) / 1000, (dy * mm) / 1000] };
}

/** A 2D object moved by `d` (millimetres). */
function shapeMovedBy(s: NewShape, d: { x: number; y: number }): NewShape {
  const p = (q: { x: number; y: number }) => ({ x: q.x + d.x, y: q.y + d.y });
  switch (s.kind) {
    case "line":
      return { ...s, a: p(s.a), b: p(s.b) };
    case "rect":
    case "roundrect":
    case "image":
      return { ...s, x0: s.x0 + d.x, y0: s.y0 + d.y, x1: s.x1 + d.x, y1: s.y1 + d.y };
    case "polygon":
    case "polyline":
      return { ...s, points: s.points.map(p) };
    case "arc":
      return { ...s, center: p(s.center) };
    case "text":
    case "locus":
    case "light":
      return { ...s, at: p(s.at) };
  }
}

/**
 * A tree's top level from what a reader found there, each item with what holds it in the file (`group`, as a
 * part's): a group for each holder, in the order they come, when there are two or more, else the items
 * themselves; items with no holder stay at the top. (treeTop of @rodeo.build/format, with the editor's 2D shapes.)
 */
export const treeTop: (parts: MeshPart[], instances: (MeshTreeInstance & { group?: string })[], shapes?: MeshShape[]) => MeshTreeNode = kitTreeTop;

/** The kinds `skipped` names whose plural isn't the kind with an "s" on the end. */
const PLURALS: Record<string, string> = {
  "primitive cut out by its alpha cutoff": "primitives cut out by their alpha cutoff",
  "curve or surface": "curves and surfaces",
  "surface not read": "surfaces not read",
  "curve not read": "curves not read",
  "texture with no UV map": "textures with no UV map",
  "shape key with a vertex group": "shape keys with a vertex group",
  "absolute shape key set": "absolute shape key sets",
  "UV map of an unknown size": "UV maps of an unknown size",
  "line not read": "lines not read",
  "body not read": "bodies not read",
  "body with no triangles": "bodies with no triangles",
  "file part not read": "file parts not read",
  "texture colour scale or bias": "texture colour scales or biases",
  "reference to another file": "references to other files",
  "opening with no planar geometry": "openings with no planar geometry",
  "opening not inside its surface": "openings not inside their surfaces",
  "surface with no geometry": "surfaces with no geometry",
  "shell opening with no surface to cut": "shell openings with no surface to cut",
  "surface without a render mesh": "surfaces without a render mesh",
  "texture image not in PNG or JPEG": "texture images not in PNG or JPEG",
  "texture image the browser couldn't open": "texture images the browser couldn't open",
  "texture image not saved in the file": "texture images not saved in the file",
  "texture image not in the file": "texture images not in the file",
  "endless guide line": "endless guide lines",
  "3D locus": "3D loci",
  "body without faces": "bodies without faces",
  "unreadable body": "unreadable bodies",
  "macro placement without 3D": "macro placements without 3D",
  "placement of an unknown macro": "placements of unknown macros",
  "macro placement over the triangle limit": "macro placements over the triangle limit",
  "grid axis with no finite axis to span": "grid axes with no finite axis to span",
  "curve nested too deep": "curves nested too deep",
  "polyline with no points": "polylines with no points",
  "indexed polyline with no points": "indexed polylines with no points",
  "composite curve with no polyline segments": "composite curves with no polyline segments",
  "circle with no placement": "circles with no placement",
  "line with no point or direction": "lines with no point or direction",
  "trimmed curve with no basis": "trimmed curves with no basis",
  "trimmed circle with no placement": "trimmed circles with no placement",
  "trimmed circle with a trim it can't read": "trimmed circles with a trim it can't read",
  "trimmed line with no point or direction": "trimmed lines with no point or direction",
  "trimmed line with a trim it can't read": "trimmed lines with a trim it can't read",
  "trimmed curve of a kind Rodeo doesn't read": "trimmed curves of a kind Rodeo doesn't read",
  "curve of a kind Rodeo doesn't read": "curves of a kind Rodeo doesn't read",
  "line whose attributes web-ifc can't read": "lines whose attributes web-ifc can't read",
  "triangulated terrain with no placed product": "triangulated terrains with no placed product",
  "alignment segment of a kind Rodeo doesn't draw": "alignment segments of a kind Rodeo doesn't draw",
  "alignment vertical segment of a kind Rodeo doesn't draw": "alignment vertical segments of a kind Rodeo doesn't draw",
};


/** Nouns whose plural is not made with an ending. */
const IRREGULAR: Record<string, string> = { vertex: "vertices", index: "indices", axis: "axes", locus: "loci", matrix: "matrices", child: "children" };

/** A word made plural: a name of the file's (IfcWall, 3D) takes an s, a word already plural is kept, an English noun takes its ending. */
function pluralWord(w: string): string {
  const irregular = IRREGULAR[w];
  if (irregular) return irregular;
  if (/[^a-z]/.test(w.slice(1)) || /[^A-Za-z]/.test(w[0] ?? "")) return `${w}s`;
  if (/[^s]s$/.test(w)) return w;
  if (/[^aeiou]y$/.test(w)) return `${w.slice(0, -1)}ies`;
  if (/(ss|x|z|ch|sh)$/.test(w)) return `${w}es`;
  return `${w}s`;
}

/**
 * "3 lines", "1 curve or surface": a count of a kind `skipped` names. A kind the table doesn't hold has the noun before
 * what is said of it made plural ("IfcWalls with no body", "dimension values not read", "properties on no product",
 * "tessellated copies of a solid"); a kind with nothing said of it has its last word made plural ("annotation or view links").
 */
export function countOf(kind: string, n: number): string {
  const out = wasm.call(1409, [kind, n]);
  return out === NO_WASM ? countOfTs(kind, n) : (out as string);
}

/** The TypeScript body of countOf: the fallback (no module, or a hand-off). */
export function countOfTs(kind: string, n: number): string {
  if (n === 1) return `${n.toLocaleString("en")} ${kind}`;
  const said = /^(.+?) (with|without|whose|of|on|in|not|that) /.exec(kind);
  const head = said ? (said[1] as string) : kind;
  const plural = PLURALS[kind] ?? `${head.replace(/(\S+)$/, (w) => pluralWord(w))}${kind.slice(head.length)}`;
  return `${n.toLocaleString("en")} ${plural}`;
}
