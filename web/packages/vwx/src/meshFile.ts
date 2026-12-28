// The 3D model a mesh reader gives Rodeo (MeshFile): @rodeo.build/format's MeshModel with the drawing's own 2D objects
// (MeshShape, a NewShape with what holds it) and a model file's pages, and the helpers every such reader and the
// importer share: shapeOnLayer (a 2D object sized for its layer's scale), nearOrigin (a map's model moved near the
// origin) and toMap (any model in map coordinates, lined up with earlier ones), treeTop typed for these shapes, and countOf (what a reader left out, counted in words). No DOM.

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

/** A far model moved by (dx, dy) in its own units (mm over the file's unit), y in plan being -z where the file is y up: its points, instances' origins, lights and 2D objects. */
function shiftNear(file: MeshFile, mm: number, dx: number, dy: number, yUp = false): MeshFile {
  const top: MeshTreeNode = file.tree?.top ?? { parts: file.parts, groups: [], instances: [] };
  // points two parts share move once
  const done = new Set<object>();
  const across = yUp ? 2 : 1;
  const by = yUp ? -dy : dy;
  const shift = (xyz: { length: number; [i: number]: number }): void => {
    if (done.has(xyz)) return;
    done.add(xyz);
    for (let i = 0; i + 2 < xyz.length; i += 3) {
      xyz[i] -= dx;
      xyz[i + across] -= by;
    }
  };
  const visit = (n: MeshTreeNode): void => {
    for (const p of n.parts) shift(p.xyz);
    for (const l of n.lines ?? []) shift(l.points);
    for (const q of n.points ?? []) shift(q.at);
    for (const c of n.clouds ?? []) shift(c.xyz);
    for (const { matrix: m } of n.instances) {
      if (done.has(m)) continue;
      done.add(m);
      m[9] -= dx;
      m[9 + across] -= by;
    }
    for (const g of n.groups) visit(g);
  };
  visit(top);
  if (file.tree) for (const p of file.parts) shift(p.xyz);
  for (const l of file.lights ?? []) shift(l.at);
  // 2D objects are in millimetres, on the file and on the tree's nodes
  const flat = { x: -dx * mm, y: -dy * mm };
  const movedShapes = (list: MeshFile["shapes"]): MeshFile["shapes"] => list?.map((s) => ({ ...s, shape: shapeMovedBy(s.shape, flat), ...(s.paper ? { paper: { x: s.paper.x + flat.x, y: s.paper.y + flat.y } } : {}) }));
  const nodeShapes = (n: MeshTreeNode): void => {
    if (n.shapes) n.shapes = movedShapes(n.shapes);
    n.groups.forEach(nodeShapes);
  };
  nodeShapes(top);
  const was = file.moved ?? [0, 0];
  const { place: _, ...rest } = file;
  // where the file's own origin lies on the Earth is no longer where the drawing's does
  return { ...rest, ...(file.shapes ? { shapes: movedShapes(file.shapes) } : {}), moved: [was[0] + (dx * mm) / 1000, was[1] + (dy * mm) / 1000] };
}

/** How near an earlier import's place a model lies for it to be moved by the same distance, so the two line up (metres): 100 km, where 3D is still exact to 8 mm. */
const SAME_MAP_M = 100_000;

/** The nearest a model outside its map's coordinates comes to its origin (mm): 1 km. One with a stray object far off has the origin inside its extent and stays. */
const CLEAR_MM = 1_000_000;

const sameMap = (e: number, n: number, known: readonly [number, number] | null): known is readonly [number, number] => !!known && Math.abs(e - known[0]) <= SAME_MAP_M && Math.abs(n - known[1]) <= SAME_MAP_M;

/**
 * Where in a map's coordinates (metres) the drawing's origin goes for something of this plan extent (mm: x0, y0, x1, y1): its
 * middle rounded to a whole metre, or `known`, where an earlier import put it, when that is within 100 km. Null for what lies
 * about the origin already: it comes within 1 km of it or doesn't reach past 10 km.
 */
export function mapPlace([x0, y0, x1, y1]: readonly [number, number, number, number], known: readonly [number, number] | null = null): readonly [number, number] | null {
  const reach = Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1));
  const gap = (lo: number, hi: number): number => Math.max(lo, -hi, 0);
  if (!(reach > FAR_MM && Math.hypot(gap(x0, x1), gap(y0, y1)) > CLEAR_MM)) return null;
  const e = Math.round((x0 + x1) / 2000);
  const n = Math.round((y0 + y1) / 2000);
  return sameMap(e, n, known) ? known : [e, n];
}

/**
 * Any 3D file's model, once its units (`mm`) and up axis are known, where the 3D view and the 3D formats can hold it: their
 * numbers have seven digits, so at a map's coordinates (5,700 km north) a corner is half a metre out. One lying whole in a
 * map's coordinates is moved to the origin (mapPlace), and `moved` says from where. `known` is where the drawing's origin
 * lies on the map after an earlier import: a model near it, a map's file its reader moved (nearOrigin) included, is moved by
 * as much, so two tiles of a scan or a site and its building line up.
 */
export function toMap(file: MeshFile, { mm, yUp }: { readonly mm: number; readonly yUp: boolean }, known: readonly [number, number] | null = null): MeshFile {
  const metre = 1000 / mm;
  if (file.moved) {
    const [e, n] = file.moved;
    if (!sameMap(e, n, known) || (e === known[0] && n === known[1])) return file;
    return shiftNear(file, mm, (known[0] - e) * metre, (known[1] - n) * metre, yUp);
  }
  const b = planOf(file, yUp);
  const at = b && mapPlace([b[0] * mm, b[1] * mm, b[2] * mm, b[3] * mm], known);
  return at ? shiftNear(file, mm, at[0] * metre, at[1] * metre, yUp) : file;
}

/** A model's plan extent in its own units (x0, y0, x1, y1; y in plan is -z where it is y up), from its points and where its symbols are placed. */
function planOf(file: MeshFile, yUp: boolean): [number, number, number, number] | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const across = yUp ? 2 : 1;
  const take = (xyz: { length: number; [i: number]: number }, from = 0): void => {
    for (let i = from; i + 2 < xyz.length; i += 3) {
      const x = xyz[i];
      const y = xyz[i + across];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  };
  const visit = (n: MeshTreeNode): void => {
    for (const p of n.parts) take(p.xyz);
    for (const l of n.lines ?? []) take(l.points);
    for (const q of n.points ?? []) take(q.at);
    for (const c of n.clouds ?? []) take(c.xyz);
    for (const i of n.instances) take(i.matrix, 9);
    for (const g of n.groups) visit(g);
  };
  visit(file.tree?.top ?? { parts: file.parts, groups: [], instances: [] });
  if (file.tree) for (const p of file.parts) take(p.xyz);
  if (!(x0 <= x1 && y0 <= y1)) return null;
  return yUp ? [x0, -y1, x1, -y0] : [x0, y0, x1, y1];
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
