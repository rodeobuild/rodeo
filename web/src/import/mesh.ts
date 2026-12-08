// OBJ, glTF, 3DS and STL import, the reading side (no DOM). parseObj reads OBJ text, parseGltf a .glb or
// a .gltf whose buffers are inside it, parse3ds a 3D Studio file and parseStl an STL file into
// parts: named lists of flat faces, each a run of x, y, z triples in the file's own units and axes,
// with a colour where the file gives one (an OBJ vertex colour or its .mtl's Kd, a glTF material's base
// colour, a 3DS material's diffuse colour). OBJ parts follow its `o` and `g` lines, split by `usemtl`,
// with the images of its `.mtl` libraries as textures; glTF parts are the meshes its scene's nodes
// place, through their transforms; 3DS parts are its objects, split by material; STL parts are its
// ASCII solids. An OBJ's and a glTF's lines and points make a tree; compressed geometry is left out and counted.
// It reads what export/model3d.ts, export/threeds.ts and export/stl.ts write.

import type { NewShape } from "../core/types.ts";
import { unzip } from "./zip.ts";
import { parse3ds, parse3dsZip } from "./threeds.ts";
import { tgaPng } from "./tga.ts";

export { parse3ds, parse3dsZip };
import { evalObjCurve, type ObjCurve } from "./objCurves.ts";
import { evalObjSurface, evalObjSurfaceCut, surfaceTriangles, type ObjSurface, type ObjTrimCurve, type ObjTrimGroup, type ObjTrimPiece } from "./objSurfaces.ts";
import { decodeExponential, decodeMeshopt, decodeOctahedral, decodeQuaternion, type MeshoptMode } from "./glbMeshopt.ts";
import type { Property, PropertySets } from "./building.ts";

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

export interface MeshPart {
  name: string;
  /** each face's corners, x, y, z triples, in the file's units and axes */
  faces: number[][];
  /** 0..1 channels */
  color?: { r: number; g: number; b: number };
  /** what holds it in the file (an IFC building storey), to group it with the rest held there */
  group?: string;
  /** the tag it is on in the file (a SketchUp tag), the class it comes in */
  tag?: string;
  /** 0..1, where the file's material is see-through */
  opacity?: number;
  /** the texture its faces show, an index into MeshFile.textures, placed on each face by `uvs` */
  texture?: number;
  /** with `texture`: for each face, (u, v) at each corner, as fractions of the image across and up from its lower left */
  uvs?: number[][];
  /** a glTF part's node's own extras, as the file gives them (rvt-rs puts its element's index there) */
  extras?: unknown;
  /** the id of the file's object it is (a Rhino object's), for a writer that writes the file back over itself */
  source?: string;
  /**
   * the name of the material its faces use, as the file names it (a Collada material's `name` attribute, a 3DS material's
   * name), which a Sweet Home 3D piece's material child is matched against; unset when its faces use none or it is not one
   */
  material?: string;
}

/** An image textured parts show. */
export interface MeshTexture {
  /** the file's name for it (its material's) */
  name: string;
  image: Uint8Array;
  /** a WebP, GIF or BMP image comes in as a PNG */
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/bmp";
  /** how wide it is in the model, in the file's units */
  size: number;
  /**
   * its image's alpha cuts it out (a glTF MASK or BLEND material's base colour): the importer gives the texture an
   * image mask made from that alpha, which the 3D view cuts at half
   */
  cutout?: boolean;
  /**
   * with `cutout`, the picture's alpha (0 to 1) at or above which a pixel is kept, as a glTF MASK material's alphaCutoff
   * over its factor's alpha: the mask is then white or black, cut there. Absent (a BLEND material), the mask is the alpha itself
   */
  cutoff?: number;
  /**
   * recoloured to this colour (0..255 channels), as SketchUp colorizes a material's texture: by
   * the difference between it and the image's average colour in hue, lightness and saturation
   * ("shift"), or with every pixel taking its hue and saturation ("tint")
   */
  colorize?: { color: [number, number, number]; by: "shift" | "tint" };
}

export interface MeshFile {
  parts: MeshPart[];
  /** what was left out, by kind (singular), with how many */
  skipped: Record<string, number>;
  /**
   * the units and up axis the file says it is in (millimetres per unit, and y up or z up), so the
   * import need not ask; left out when the file does not say (OBJ, 3DS, STL, PLY)
   */
  frame?: { mm: number; yUp: boolean };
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
  shapes?: {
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
  }[];
  /**
   * the model as a tree whose repeated parts are symbols (a SketchUp file's components), in the
   * file's units, z up; its `parts` are then empty
   */
  tree?: MeshTree;
  /** the images its parts' `texture` index */
  textures?: MeshTexture[];
  /** the tags the file hides, whose classes come in hidden */
  hiddenTags?: string[];
  /**
   * every tag the file has, in its order, with its colour where it gives one (a Rhino file's layers): each
   * gets a class, with or without objects on it, and a class made for one takes its colour as its pen
   */
  tags?: { name: string; color?: { r: number; g: number; b: number } }[];
  /** the name the group holding the whole model takes, in place of the file's name (a CAD part's file and app) */
  title?: string;
  /** what the reader could not convert or is unsure of, as the reader gives it; logged, not drawn */
  warnings?: string[];
  /** a Rhino file's layouts, in page order: the importer makes each a sheet layer (rhinoLayouts.ts) */
  pages?: MeshPage[];
  /** a Rhino file's named views and its model viewports, which the importer saves as views */
  views?: { readonly named: readonly MeshView[]; readonly model: readonly MeshView[] };
  /** the lights the file places, which the importer makes light objects of (meshLights.ts) */
  lights?: MeshLight[];
  /**
   * where the point the model was moved to the origin lies in the file, in metres, x and y: a map's or
   * survey's model (LandXML, CityGML) whose numbers are kilometres from the origin (nearOrigin)
   */
  moved?: readonly [number, number];
  /**
   * where the file puts its origin on the Earth, in degrees, and true north's azimuth from its +y axis,
   * clockwise, in degrees, for a file that was placed (a SketchUp file's Add Location): the importer gives
   * a drawing opened from it that georeferencing (Document Settings > Georeferencing)
   */
  place?: { readonly latitude: number; readonly longitude: number; readonly north: number };
}

/** A camera read from a file, in millimetres, z up. */
export interface MeshView {
  readonly name: string;
  readonly projection: "parallel" | "perspective";
  readonly location: readonly [number, number, number];
  /** unit vectors: the way it looks, its up and its right */
  readonly direction: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly right: readonly [number, number, number];
  /** the view's edges across and up from its axis on its near plane, and the near distance (a parallel view's are its extent) */
  readonly frustum: { readonly left: number; readonly right: number; readonly bottom: number; readonly top: number; readonly near: number };
  /** the point it looks at, when the file gives one */
  readonly target: readonly [number, number, number] | null;
  /** classes the view shows and hides when it is opened, by name (a STEP saved view shows only its own PMI); the others are left as they are */
  readonly classes?: Readonly<Record<string, "visible" | "hidden">>;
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

/** What one container holds in a MeshTree: its own faces, by tag and colour, its groups and the symbols it places. */
export interface MeshTreeNode {
  parts: MeshPart[];
  groups: MeshTreeGroup[];
  instances: MeshTreeInstance[];
  /** lines no face uses (a SketchUp file's loose edges and guides), each through its points, x, y, z triples */
  lines?: MeshLine[];
  /** points (a SketchUp file's guide points), each x, y, z */
  points?: { at: number[]; tag?: string }[];
  /** 2D objects (a Rhino file's curves and text), as MeshFile.shapes has them: in millimetres, whatever the tree's units */
  shapes?: NonNullable<MeshFile["shapes"]>;
}

export interface MeshLine {
  points: number[];
  closed: boolean;
  /** the tag it is on, the class it comes in */
  tag?: string;
  /** its pen colour, weight on paper (mm) and dashes, as a 2D object's (MeshFile.shapes); left out, the drawing's own */
  color?: { r: number; g: number; b: number };
  weight?: number;
  lineType?: { name: string; dashes: number[] };
  printedLineType?: { name: string; dashes: readonly number[] };
}

export interface MeshTreeGroup extends MeshTreeNode {
  name: string;
  /** the tag it is on, the class it comes in */
  tag?: string;
}

export interface MeshTreeInstance {
  /** index into MeshTree.symbols */
  symbol: number;
  /** the images of the x, y and z axes, then where the symbol's origin goes, in the file's units */
  matrix: number[];
  name?: string;
  tag?: string;
  /** the id of the file's object placing it (a Rhino block instance's) */
  source?: string;
}

/** A model whose repeated parts are symbols, each placing only ones before it. */
export interface MeshTree {
  /** each with the id of the file's definition it is, where it has one (a Rhino block's) */
  symbols: { name: string; content: MeshTreeNode; source?: string }[];
  top: MeshTreeNode;
}

/** A LandXML or CityGML file named .xml (or anything else), by the root element in its first bytes. */
export function xmlModelFormat(head: string): "landxml" | "citygml" | "gbxml" | null {
  // a UTF-16 file (gbXML from Revit) decoded as UTF-8: its NULs dropped and its byte order mark replaced
  const text = head.replace(/\0/g, "").replace(/^[\uFFFD\uFEFF]+/, "");
  const root = /^\s*(?:<\?[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?(LandXML|CityModel|gbXML)[\s/>]/.exec(text)?.[1];
  return root === "LandXML" ? "landxml" : root === "CityModel" ? "citygml" : root === "gbXML" ? "gbxml" : null;
}

/**
 * "cityjson" for the head of a CityJSON file or CityJSONSeq, else null: a model named .json. Its "type" is "CityJSON"
 * in the first 4 KB, or it opens with "CityObjects", as a file written with sorted keys does (cjio's: its capital C
 * sorts first, and its "type" can be a megabyte in).
 */
export function jsonModelFormat(head: string): "cityjson" | null {
  const text = head.slice(0, 4096).replace(/^\uFEFF/, "");
  return /"type"\s*:\s*"CityJSON"\s*[,}]/.test(text) || /^\s*\{\s*"CityObjects"\s*:/.test(text) ? "cityjson" : null;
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
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const take = (xyz: readonly number[]): void => {
    for (let i = 0; i + 1 < xyz.length; i += 3) {
      if (xyz[i] < x0) x0 = xyz[i];
      if (xyz[i] > x1) x1 = xyz[i];
      if (xyz[i + 1] < y0) y0 = xyz[i + 1];
      if (xyz[i + 1] > y1) y1 = xyz[i + 1];
    }
  };
  const visit = (n: MeshTreeNode, f: (xyz: number[]) => void, at: (m: number[]) => void): void => {
    for (const p of n.parts) for (const face of p.faces) f(face);
    for (const l of n.lines ?? []) f(l.points);
    for (const q of n.points ?? []) f(q.at);
    for (const i of n.instances) at(i.matrix);
    for (const g of n.groups) visit(g, f, at);
  };
  const top: MeshTreeNode = file.tree?.top ?? { parts: file.parts, groups: [], instances: [] };
  // a symbol's placing counts by where it puts the symbol's origin
  const origin = (m: number[]): void => take([m[9], m[10], m[11]]);
  visit(top, take, origin);
  if (file.tree) for (const p of file.parts) for (const face of p.faces) take(face);
  if (!Number.isFinite(x0)) return file;
  const far = Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) * mm > FAR_MM;
  if (!far) return file;
  // the middle, rounded to a whole metre in the file's units
  const metre = 1000 / mm;
  const dx = Math.round((x0 + x1) / 2 / metre) * metre;
  const dy = Math.round((y0 + y1) / 2 / metre) * metre;
  const shift = (xyz: number[]): void => {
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
  if (file.tree) for (const p of file.parts) for (const face of p.faces) shift(face);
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

/** How many faces a tree holds, each symbol's once. */
export function treeFaces(tree: MeshTree): number {
  const count = (n: MeshTreeNode): number => n.parts.reduce((k, p) => k + p.faces.length, 0) + n.groups.reduce((k, g) => k + count(g), 0);
  return tree.symbols.reduce((k, s) => k + count(s.content), count(tree.top));
}

/** How many lines, points and 2D objects a tree holds, each symbol's once. */
export function treeLines(tree: MeshTree): { lines: number; points: number; shapes: number } {
  const out = { lines: 0, points: 0, shapes: 0 };
  const count = (n: MeshTreeNode): void => {
    out.lines += n.lines?.length ?? 0;
    out.points += n.points?.length ?? 0;
    out.shapes += n.shapes?.length ?? 0;
    n.groups.forEach(count);
  };
  tree.symbols.forEach((s) => count(s.content));
  count(tree.top);
  return out;
}

/**
 * A tree's parts as a file without symbols gives them: each placed through the instances holding it
 * (its corners in reverse where a placement mirrors), and grouped by the top-level group holding it.
 */
export function unfoldTree(tree: MeshTree): MeshPart[] {
  const out: MeshPart[] = [];
  const walk = (n: MeshTreeNode, m: readonly number[] | null, group: string | undefined, depth: number): void => {
    const flip = m !== null && det3(m) < 0;
    for (const p of n.parts) {
      const faces = m ? p.faces.map((f) => placeCorners(f, m, flip)) : p.faces;
      out.push({ ...p, faces, ...(group !== undefined ? { group } : {}) });
    }
    for (const g of n.groups) walk(g, m, group ?? g.name, depth);
    for (const i of n.instances) {
      const s = tree.symbols[i.symbol];
      if (s && depth < tree.symbols.length) walk(s.content, m ? compose(m, i.matrix) : i.matrix, group, depth + 1);
    }
  };
  walk(tree.top, null, undefined, 0);
  return out;
}

/**
 * A tree's top level from what a reader found there, each item with what holds it in the file (`group`, as a
 * part's): a group for each holder, in the order they come, when there are two or more, else the items
 * themselves; items with no holder stay at the top.
 */
export function treeTop(parts: MeshPart[], instances: (MeshTreeInstance & { group?: string })[], shapes: NonNullable<MeshFile["shapes"]> = []): MeshTreeNode {
  const keys = new Set([...parts, ...instances, ...shapes].map((x) => x.group ?? ""));
  if (keys.size < 2) return { parts, groups: [], instances, ...(shapes.length ? { shapes } : {}) };
  const held = <T extends { group?: string }>(list: T[], name: string): T[] => list.filter((x) => (x.group ?? "") === name);
  const groups = [...keys]
    .filter((name) => name !== "")
    .map((name): MeshTreeGroup => {
      const mine = held(shapes, name);
      return { name, parts: held(parts, name), groups: [], instances: held(instances, name), ...(mine.length ? { shapes: mine } : {}) };
    });
  const loose = held(shapes, "");
  return { parts: held(parts, ""), groups, instances: held(instances, ""), ...(loose.length ? { shapes: loose } : {}) };
}

/** The determinant of a placement's axes (12 numbers: the images of x, y and z, then the offset). */
export function det3(m: readonly number[]): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

/** a after b, both placements of 12 numbers: p -> a(b(p)). */
function compose(a: readonly number[], b: readonly number[]): number[] {
  const m = new Array<number>(12);
  for (let r = 0; r < 4; r++) {
    const [x, y, z] = [b[3 * r], b[3 * r + 1], b[3 * r + 2]];
    for (let k = 0; k < 3; k++) m[3 * r + k] = x * a[k] + y * a[3 + k] + z * a[6 + k] + (r === 3 ? a[9 + k] : 0);
  }
  return m;
}

/** A face's corners placed, in reverse order when `flip`. */
function placeCorners(f: readonly number[], m: readonly number[], flip: boolean): number[] {
  const n = f.length / 3;
  const out = new Array<number>(f.length);
  for (let i = 0; i < n; i++) {
    const j = 3 * (flip ? n - 1 - i : i);
    const [x, y, z] = [f[j], f[j + 1], f[j + 2]];
    out[3 * i] = x * m[0] + y * m[3] + z * m[6] + m[9];
    out[3 * i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
    out[3 * i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
  }
  return out;
}

/**
 * A row-major 4 × 4 (applied to column vectors, as Rhino, Collada and FBX keep them) as a tree
 * instance's 12 numbers: its columns, the images of x, y and z, then where the origin goes.
 */
export function placementOf(m: readonly number[]): number[] {
  return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10], m[3], m[7], m[11]];
}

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

/**
 * A light the file places, in the file's units and up axis as its parts are (so it moves, turns and scales with them):
 * a point light, a spot shining along its direction, or a directional (distant, sun-like) light shining along it.
 */
export interface MeshLight {
  kind: "point" | "spot" | "directional";
  name?: string;
  /** false for a light switched off in the file */
  on: boolean;
  /** its brightness as a factor, 1 being 100 % */
  brightness: number;
  at: [number, number, number];
  /** where a spot or directional light shines (any length but 0) */
  direction?: [number, number, number];
  /** its colour, 0 to 1 a channel (white when left out) */
  color?: { r: number; g: number; b: number };
  /** a spot's cone, full angles in radians: full brightness within `beam`, nothing beyond `spread` */
  spread?: number;
  beam?: number;
  /** the class it goes in, as a part's */
  tag?: string;
}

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
  if (n === 1) return `${n.toLocaleString("en")} ${kind}`;
  const said = /^(.+?) (with|without|whose|of|on|in|not|that) /.exec(kind);
  const head = said ? (said[1] as string) : kind;
  const plural = PLURALS[kind] ?? `${head.replace(/(\S+)$/, (w) => pluralWord(w))}${kind.slice(head.length)}`;
  return `${n.toLocaleString("en")} ${plural}`;
}


// ---- OBJ ------------------------------------------------------------------------

/** One material a `.mtl` file names: its colour, its opacity and the image it maps, where it gives them. */
interface ObjMaterial {
  color?: { r: number; g: number; b: number };
  /** 0..1; the `d` line's value, else 1 minus the `Tr` line's (`d` wins when a material has both) */
  opacity?: number;
  /** the `map_Kd` image: the file's name as written (its base name is what it is found by), with its `-s` and `-o` */
  map?: { file: string; scale: number[]; offset: number[] };
}

/** One group's faces of one material and one texture (-1 for none): the part they make. */
interface ObjBucket {
  group: string;
  material: string;
  texture: number;
  /** the first corner's vertex colour, as the file wrote it (0..1, or 0..255 when the file is) */
  rawColor?: { r: number; g: number; b: number };
  faces: number[][];
  uvs?: number[][];
}

/** The parts and what was read of an OBJ file: how many materials its library gave. */
export interface ObjRead {
  file: MeshFile;
  materials: number;
}

/** A file's base name in lower case, its folder stripped, with either slash: the key a file is found by. */
export function baseKey(path: string): string {
  return (path.split(/[\\/]/).pop() ?? "").toLowerCase();
}

/** The text of an OBJ or MTL file: UTF-8, or UTF-16 when a byte order mark says so (some exporters write it). */
export function objText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}

/** Whether a word is a plain number (what a statement's numbers are, not a name or an option). */
function isNumber(w: string): boolean {
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(w);
}

/** The index a statement's number names among `count` items read so far: 1-based, or back from the latest when negative; -1 when it names none. */
function indexOf(text: string, count: number): number {
  if (!/^[+-]?\d+$/.test(text)) return -1;
  const i = Number(text);
  const at = i > 0 ? i - 1 : i < 0 ? count + i : -1;
  return at >= 0 && at < count ? at : -1;
}

/**
 * A texture picture as a texture can show it: a PNG, JPEG, GIF, WebP or BMP as it is, and a TGA (named .tga, the usual
 * picture of game and modelling formats) decoded to a PNG. Null for any other picture, or a TGA that can't be read.
 */
export function pictureOf(bytes: Uint8Array, name: string): { image: Uint8Array; mime: MeshTexture["mime"] } | null {
  const mime = imageMime(bytes);
  if (mime) return { image: bytes, mime };
  if (!/\.tga$/i.test(name)) return null;
  try {
    return { image: tgaPng(bytes), mime: "image/png" };
  } catch {
    return null;
  }
}

/** The image type of a file's first bytes, for the types a texture can show; null for any other (a TGA, a DDS, a TIFF). */
export function imageMime(bytes: Uint8Array): MeshTexture["mime"] | null {
  const at = (i: number): number => bytes[i] ?? -1;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return "image/gif";
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return "image/webp";
  if (at(0) === 0x42 && at(1) === 0x4d) return "image/bmp";
  return null;
}

/** The options a `map_Kd` line takes that this reader knows, each with how many words it takes after it. */
const MAP_OPTIONS: Readonly<Record<string, number>> = { "-blendu": 1, "-blendv": 1, "-cc": 1, "-clamp": 1, "-bm": 1, "-imfchan": 1, "-type": 1, "-texres": 1, "-boost": 1, "-mm": 2 };

/** A `map_Kd` line after its keyword: its options read past (`-s`, `-o` and `-t` keep up to three numbers each) and the rest, the file's name, which may have spaces. */
function readMap(raw: string): ObjMaterial["map"] {
  let s = raw.trim();
  const peek = (): string => /^\S+/.exec(s)?.[0] ?? "";
  const take = (): string => {
    const w = peek();
    s = s.slice(w.length).trimStart();
    return w;
  };
  let scale: number[] = [];
  let offset: number[] = [];
  while (s.startsWith("-")) {
    const opt = take();
    if (opt === "-s" || opt === "-o" || opt === "-t") {
      const nums: number[] = [];
      while (nums.length < 3 && isNumber(peek())) nums.push(Number(take()));
      if (opt === "-s") scale = nums;
      else if (opt === "-o") offset = nums;
    } else if (opt in MAP_OPTIONS) {
      for (let n = MAP_OPTIONS[opt]; n > 0; n--) take();
    } else if (peek() !== "" && !peek().startsWith("-") && !peek().includes(".")) {
      // an option this reader does not know (some tools write -colorspace sRGB) takes one word, which a file name (with its extension) does not
      take();
    }
  }
  return s ? { file: s, scale, offset } : undefined;
}

/**
 * A face's texture coordinates moved by its map's `-s` (scale) and `-o` (offset): u' = s * u + o, the placement
 * Blender's importer makes (it puts -s in the mapping node's Scale and -o in its Location).
 */
function placeUvs(uv: number[], map: ObjMaterial["map"]): void {
  if (!map) return;
  const sx = map.scale[0] ?? 1;
  const sy = map.scale[1] ?? 1;
  const ox = map.offset[0] ?? 0;
  const oy = map.offset[1] ?? 0;
  if (sx === 1 && sy === 1 && ox === 0 && oy === 0) return;
  for (let i = 0; i + 1 < uv.length; i += 2) {
    uv[i] = sx * uv[i] + ox;
    uv[i + 1] = sy * uv[i + 1] + oy;
  }
}

/**
 * The kind a material line's keyword is counted as in `skipped` when it changes how the material looks and
 * Rodeo's parts have no field for it: a map other than map_Kd (any `map_` line, and the bump, displacement,
 * decal and reflection maps), an emissive colour that isn't black, and the PBR keys. The classic shading
 * constants every exporter writes (Ka, Ks, Ns, Ni, illum, Tf) are not read and not counted.
 */
const UNREAD_MTL: Readonly<Record<string, string>> = {
  Pr: "physically based setting",
  Pm: "physically based setting",
  Ps: "physically based setting",
  Pc: "physically based setting",
  Pcr: "physically based setting",
  aniso: "physically based setting",
  anisor: "physically based setting",
  norm: "other material map",
  bump: "other material map",
  Bump: "other material map",
  disp: "other material map",
  decal: "other material map",
  refl: "other material map",
};

/** The kind of a material line Rodeo counts (see UNREAD_MTL), or null for one it reads, ignores or does not know. */
function unreadKind(head: string, words: readonly string[]): string | null {
  if (head.startsWith("map_") && head !== "map_Kd") return "other material map";
  if (head === "Ke") return words.slice(0, 3).some((w) => Number(w) > 0) ? "emissive colour" : null;
  return UNREAD_MTL[head] ?? null;
}

/**
 * A `.mtl` file's materials into `into`: `Kd` colour, `d` or `Tr` opacity, `map_Kd` image. What a material
 * sets that changes its look and a part has no field for (other maps, emission, the PBR keys) is counted
 * with `skip`, once per material for each kind, and not read.
 */
function readMtl(text: string, into: Map<string, ObjMaterial>, skip: (kind: string) => void): void {
  let mat: ObjMaterial | undefined;
  let hasD = false;
  // the kinds this material has had counted
  const counted = new Set<string>();
  for (const raw of text.split(/\r?\n|\r/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const space = line.search(/\s/);
    const head = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? "" : line.slice(space).trim();
    const words = rest.split(/\s+/).filter((w) => w !== "");
    if (head === "newmtl") {
      mat = {};
      hasD = false;
      counted.clear();
      into.set(rest, mat);
      continue;
    }
    if (!mat) continue;
    const kind = unreadKind(head, words);
    if (kind && !counted.has(kind)) {
      counted.add(kind);
      skip(kind);
    }
    if (head === "Kd") {
      const c = words.slice(0, 3).map(Number);
      if (c.length === 3 && c.every(Number.isFinite)) mat.color = { r: clamp01(c[0]), g: clamp01(c[1]), b: clamp01(c[2]) };
    } else if (head === "d" || head === "Tr") {
      // the value is the last number on the line: `d -halo 0.5` gives 0.5
      const nums = words.filter(isNumber);
      if (nums.length === 0) continue;
      const v = Number(nums[nums.length - 1]);
      if (head === "d") {
        mat.opacity = clamp01(v);
        hasD = true;
      } else if (!hasD) mat.opacity = clamp01(1 - v);
    } else if (head === "map_Kd") mat.map = readMap(rest);
  }
}

/** The names an `mtllib` line gives: separated by spaces, a space inside a name written as `\ `. */
function libraryNames(rest: string): string[] {
  return rest
    .replace(/\\ /g, "\u0000")
    .split(/\s+/)
    .filter((n) => n !== "")
    .map((n) => n.replace(/\u0000/g, " "));
}

/**
 * OBJ text read into parts: a part for each group (`o` or `g`) and material (`usemtl`) of faces, and a
 * tree when the file has lines or points. `files` are the other files the file came with (its `.mtl`
 * libraries and the images they name), found by base name without case; `objName` is the .obj's own
 * name, whose `.mtl` is read when the file names no library.
 */
export function parseObj(text: string, files?: ReadonlyMap<string, Uint8Array>, objName?: string): MeshFile {
  return readObj(text, files, objName).file;
}

/** parseObj, also giving how many materials the `.mtl` libraries held. */
export function readObj(text: string, files?: ReadonlyMap<string, Uint8Array>, objName?: string): ObjRead {
  const warnings: string[] = [];
  const skipped: Record<string, number> = {};
  const skip = (kind: string): void => {
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  };
  const byBase = new Map<string, Uint8Array>();
  for (const [path, bytes] of files ?? []) byBase.set(baseKey(path), bytes);

  // a backslash at a line's end joins it to the next; a `#` takes the rest of its line as a comment
  const statements = text
    .replace(/\\\r?\n/g, " ")
    .split(/\r?\n|\r/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter((l) => l !== "");
  const split = (s: string): { head: string; rest: string; words: string[] } => {
    const space = s.search(/\s/);
    const head = space < 0 ? s : s.slice(0, space);
    const rest = space < 0 ? "" : s.slice(space).trim();
    return { head, rest, words: rest === "" ? [] : rest.split(/\s+/) };
  };

  // the material libraries first, so every usemtl finds its materials whichever line comes first
  const materials = new Map<string, ObjMaterial>();
  const libraries: string[] = [];
  for (const s of statements) {
    const { head, rest } = split(s);
    if (head === "mtllib") libraries.push(...libraryNames(rest));
  }
  const readLibrary = (name: string): boolean => {
    const bytes = byBase.get(baseKey(name));
    if (!bytes) return false;
    readMtl(objText(bytes), materials, skip);
    return true;
  };
  for (const lib of libraries) {
    if (!readLibrary(lib)) warnings.push(`material library ${lib} is not with the OBJ, so its materials are not read`);
  }
  // with no mtllib line, the .mtl with the .obj's own name is its library
  if (libraries.length === 0 && objName) readLibrary(`${objName}.mtl`);

  const verts: number[] = [];
  const rawColors: ({ r: number; g: number; b: number } | undefined)[] = [];
  const uvs: number[] = [];
  // the parameter-space vertices (vp u v) of the free-form statements, and the curv2 curves by their number (1 from the first)
  const vps: [number, number][] = [];
  const curv2s: (ObjTrimCurve | undefined)[] = [];
  let curv2Count = 0;
  let normals = 0;
  let group = "";
  let material = "";
  const buckets = new Map<string, ObjBucket>();
  const lines: { points: number[]; closed: boolean }[] = [];
  const points: { at: number[] }[] = [];
  const textures: MeshTexture[] = [];
  // each material's texture index, -1 for none, made the first time a face of it asks
  const textureOf = new Map<string, number>();
  const warned = new Set<string>();
  const warnOnce = (key: string, text: string): void => {
    if (!warned.has(key)) {
      warned.add(key);
      warnings.push(text);
    }
  };
  const textureFor = (name: string): number => {
    const made = textureOf.get(name);
    if (made !== undefined) return made;
    let index = -1;
    const mat = materials.get(name);
    if (!mat) warnOnce(`no-mat:${name}`, `material ${name} is not in a material library, so it is drawn in the default colour`);
    else if (mat.map) {
      const bytes = byBase.get(baseKey(mat.map.file));
      const pic = bytes ? pictureOf(bytes, mat.map.file) : null;
      if (!bytes) warnOnce(`no-img:${name}`, `texture image ${mat.map.file} is not with the OBJ, so ${name} is drawn plain`);
      else if (!pic) warnOnce(`bad-img:${name}`, `texture image ${mat.map.file} is not a PNG, JPEG, GIF, WebP, BMP or TGA, so ${name} is drawn plain`);
      else {
        textures.push({ name, image: pic.image, mime: pic.mime, size: 1 });
        index = textures.length - 1;
      }
    }
    textureOf.set(name, index);
    return index;
  };

  let plainNoUv = 0;
  let badNormalRefs = 0;
  let badNormalLines = 0;
  let badUvRefs = 0;
  // the free-form block being read: its cstype, deg and parm u and v, the curv, curv2 and surf statements waiting for
  // its end, and its trim and hole loops (each a list of curv2 pieces, by curve number, resolved at end). A body's
  // statements are read until its end; the curves and surfaces in it take its trims
  type RawPiece = { u0: number; u1: number; num: number };
  type RawGroup = { outer: RawPiece[] | null; holes: RawPiece[][] };
  let basis = "";
  let degree = 0;
  let degreeV = 0;
  let knots: number[] = [];
  let knotsV: number[] = [];
  let curves: ObjCurve[] = [];
  let curv2Pending: { num: number; refs: number[] }[] = [];
  let surfaces: { surf: ObjSurface; group: string; material: string; rawColor?: { r: number; g: number; b: number } }[] = [];
  let groups: RawGroup[] = [];
  let untrimmedDrawn = 0;
  // a curv2 number in a trim or hole statement: positive from 1, negative counting back from the last curv2 read so far;
  // NaN when it names none of the curves read so far
  const curv2Ref = (text: string): number => {
    if (!/^[+-]?\d+$/.test(text)) return NaN;
    const d = Number(text);
    const at = d > 0 ? d : d < 0 ? curv2Count + d + 1 : NaN;
    return at >= 1 && at <= curv2Count ? at : NaN;
  };
  const endBlock = (): void => {
    for (const c of curves) {
      const pts = evalObjCurve(basis, degree, knots, c, verts);
      if (pts) lines.push({ points: pts, closed: false });
      else skip("curve or surface");
    }
    // the curv2 curves of this body: their control vertices are vp points, and their knots are this body's parm u
    for (const c of curv2Pending) {
      curv2s[c.num - 1] = { basis, deg: degree, knots: [...knots], ctrl: c.refs.every((i) => i >= 0) ? c.refs.map((i): [number, number] => [vps[i][0], vps[i][1]]) : null };
    }
    const pieceOf = (r: RawPiece): ObjTrimPiece => ({ u0: r.u0, u1: r.u1, curve: Number.isFinite(r.num) ? curv2s[r.num - 1] : undefined });
    const trims: ObjTrimGroup[] = groups.map((g) => ({ outer: g.outer ? g.outer.map(pieceOf) : null, holes: g.holes.map((h) => h.map(pieceOf)) }));
    // a surface is drawn as its grid of triangles, in the group and material it was named under; with trims it is cut
    // to them, and drawn whole (counted) when a loop cannot be read
    for (const s of surfaces) {
      const grid = evalObjSurface(basis, degree, degreeV, knots, knotsV, s.surf, verts);
      if (!grid) {
        skip("curve or surface");
        continue;
      }
      const cut = trims.length ? evalObjSurfaceCut(basis, degree, degreeV, knots, knotsV, s.surf, verts, trims) : null;
      if (trims.length && !cut) untrimmedDrawn++;
      const key = `${s.group}\u0001${s.material}\u0001-1`;
      let b = buckets.get(key);
      if (!b) {
        b = { group: s.group, material: s.material, texture: -1, rawColor: s.rawColor, faces: [] };
        buckets.set(key, b);
      }
      for (const t of cut ?? surfaceTriangles(grid)) b.faces.push(t);
    }
    curves = [];
    curv2Pending = [];
    surfaces = [];
    groups = [];
    // cstype and deg are state-setting statements: they stay in effect for the next curve or surface (the Wavefront
    // description says so), while parm and trim belong to the body that gave them
    knots = [];
    knotsV = [];
  };
  for (const s of statements) {
    const { head, rest, words } = split(s);
    if (head === "v") {
      const [x, y, z, r, g, b] = words.slice(0, 6).map(Number);
      verts.push(x, y, z);
      rawColors.push(words.length >= 6 && [r, g, b].every(Number.isFinite) ? { r, g, b } : undefined);
    } else if (head === "vt") {
      const [u, v] = words.slice(0, 2).map(Number);
      uvs.push(u, words.length >= 2 ? v : 0);
    } else if (head === "vn") {
      normals++;
      if (words.length < 3 || !words.slice(0, 3).map(Number).every(Number.isFinite)) badNormalLines++;
    } else if (head === "o" || head === "g") {
      group = rest;
    } else if (head === "usemtl") {
      material = rest;
      if (!materials.has(rest)) warnOnce(`no-mat:${rest}`, `material ${rest} is not in a material library, so it is drawn in the default colour`);
    } else if (head === "f") {
      const nv = verts.length / 3;
      const nt = uvs.length / 2;
      const nn = normals;
      const corners: number[] = [];
      const uv: number[] = [];
      let first = -1;
      let ok = true;
      let hasUv = true;
      let badUv = 0;
      let badNormal = 0;
      for (const w of words) {
        const [v, t, n] = w.split("/");
        const at = indexOf(v, nv);
        if (at < 0) {
          ok = false;
          break;
        }
        if (first < 0) first = at;
        corners.push(verts[3 * at], verts[3 * at + 1], verts[3 * at + 2]);
        // a texture or normal reference that names nothing is said, and its face drawn without it
        const ti = t ? indexOf(t, nt) : -1;
        if (ti >= 0 && Number.isFinite(uvs[2 * ti]) && Number.isFinite(uvs[2 * ti + 1])) uv.push(uvs[2 * ti], uvs[2 * ti + 1]);
        else {
          hasUv = false;
          if (t) badUv++;
        }
        if (n && indexOf(n, nn) < 0) badNormal++;
      }
      if (!ok || corners.length < 9 || !corners.every(Number.isFinite)) {
        skip("bad face");
        continue;
      }
      badUvRefs += badUv;
      badNormalRefs += badNormal;
      const texAvail = material ? textureFor(material) : -1;
      const tex = hasUv ? texAvail : -1;
      if (tex >= 0) placeUvs(uv, materials.get(material)?.map);
      if (texAvail >= 0 && !hasUv) plainNoUv++;
      const key = `${group}\u0001${material}\u0001${tex}`;
      let b = buckets.get(key);
      if (!b) {
        b = { group, material, texture: tex, rawColor: rawColors[first], faces: [], ...(tex >= 0 ? { uvs: [] } : {}) };
        buckets.set(key, b);
      }
      b.faces.push(corners);
      if (b.uvs) b.uvs.push(uv);
    } else if (head === "l") {
      const nv = verts.length / 3;
      const at = words.map((w) => indexOf(w.split("/")[0], nv));
      if (at.length < 2 || at.some((i) => i < 0)) skip("bad line");
      else lines.push({ points: at.flatMap((i) => [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]]), closed: false });
    } else if (head === "p") {
      const nv = verts.length / 3;
      for (const w of words) {
        const at = indexOf(w.split("/")[0], nv);
        if (at < 0) skip("bad point");
        else points.push({ at: [verts[3 * at], verts[3 * at + 1], verts[3 * at + 2]] });
      }
    } else if (head === "cstype") {
      endBlock();
      basis = rest;
    } else if (head === "deg") {
      degree = Number(words[0]);
      degreeV = Number(words[1]);
    } else if (head === "parm") {
      if (words[0] === "u") knots = words.slice(1).map(Number);
      else if (words[0] === "v") knotsV = words.slice(1).map(Number);
    } else if (head === "vp") {
      // u, then v (0 for a curve's one-dimensional vp); a third value (a weight) is read past, as the curves here are not rational
      const [u, v] = words.slice(0, 2).map(Number);
      vps.push([u, words.length >= 2 ? v : 0]);
    } else if (head === "curv2") {
      // the next number, from 1 in file order; its vp references are read against the vp count so far
      const nvp = vps.length;
      curv2Count++;
      curv2Pending.push({ num: curv2Count, refs: words.map((w) => indexOf(w.split("/")[0], nvp)) });
    } else if (head === "curv") {
      const nv = verts.length / 3;
      curves.push({ u0: Number(words[0]), u1: Number(words[1]), refs: words.slice(2).map((w) => indexOf(w.split("/")[0], nv)) });
    } else if (head === "surf") {
      // s0 s1 t0 t1, then the control vertices (u varies fastest); a surface's colour is its first vertex's
      const nv = verts.length / 3;
      const refs = words.slice(4).map((w) => indexOf(w.split("/")[0], nv));
      const [s0, s1, t0, t1] = words.slice(0, 4).map(Number);
      surfaces.push({ surf: { s0, s1, t0, t1, refs }, group, material, rawColor: refs.length ? rawColors[refs[0]] : undefined });
    } else if (head === "trim" || head === "hole") {
      // u0 u1 curv2d, repeated: the pieces of one loop, in order; a count that is not a multiple of three is a loop
      // that cannot be read
      const loop: RawPiece[] = [];
      for (let k = 0; k + 2 < words.length; k += 3) loop.push({ u0: Number(words[k]), u1: Number(words[k + 1]), num: curv2Ref(words[k + 2]) });
      if (words.length === 0 || words.length % 3 !== 0) loop.push({ u0: NaN, u1: NaN, num: NaN });
      if (head === "trim") groups.push({ outer: loop, holes: [] });
      else if (groups.length) groups[groups.length - 1].holes.push(loop);
      // a hole with no trim before it in its body: the outer loop is the surface's parameter range
      else groups.push({ outer: null, holes: [loop] });
    } else if (head === "end") endBlock();
  }
  endBlock();
  if (untrimmedDrawn) warnings.push(`${untrimmedDrawn.toLocaleString("en")} trimmed ${untrimmedDrawn === 1 ? "surface is" : "surfaces are"} drawn untrimmed (a trim or hole loop could not be read: a curv2 it names is missing, or its curve, knots or vertices do not fit)`);
  if (badUvRefs) warnings.push(`${badUvRefs.toLocaleString("en")} texture coordinate ${badUvRefs === 1 ? "reference names" : "references name"} nothing, so ${badUvRefs === 1 ? "its face is" : "those faces are"} drawn plain`);
  if (plainNoUv) warnings.push(`${plainNoUv.toLocaleString("en")} ${plainNoUv === 1 ? "face of a textured material has" : "faces of textured materials have"} no texture coordinates, so drawn plain`);
  if (badNormalRefs || badNormalLines) warnings.push(`normals read and not used: ${badNormalLines.toLocaleString("en")} bad normal ${badNormalLines === 1 ? "line" : "lines"}, ${badNormalRefs.toLocaleString("en")} bad normal ${badNormalRefs === 1 ? "reference" : "references"} (faces kept)`);

  // a colour file: when any vertex's three values are all past 1, the file's colours are 0..255, not 0..1
  const is255 = rawColors.some((c) => c !== undefined && c.r > 1 && c.g > 1 && c.b > 1);
  const scale = is255 ? 255 : 1;
  const colourOf = (c: { r: number; g: number; b: number }): { r: number; g: number; b: number } => ({ r: clamp01(c.r / scale), g: clamp01(c.g / scale), b: clamp01(c.b / scale) });

  // a group's name carries its material when the group has more than one
  const materialsOf = new Map<string, Set<string>>();
  for (const b of buckets.values()) {
    const set = materialsOf.get(b.group) ?? new Set<string>();
    set.add(b.material);
    materialsOf.set(b.group, set);
  }
  const parts: MeshPart[] = [];
  for (const b of buckets.values()) {
    const several = (materialsOf.get(b.group)?.size ?? 0) > 1;
    const name = several && b.material ? (b.group ? `${b.group} (${b.material})` : b.material) : b.group;
    const mat = b.material ? materials.get(b.material) : undefined;
    const color = b.rawColor ? colourOf(b.rawColor) : b.texture < 0 ? mat?.color : undefined;
    const opacity = mat?.opacity !== undefined && mat.opacity < 1 ? mat.opacity : undefined;
    parts.push({
      name,
      faces: b.faces,
      ...(color ? { color } : {}),
      ...(opacity !== undefined ? { opacity } : {}),
      ...(b.texture >= 0 && b.uvs ? { texture: b.texture, uvs: b.uvs } : {}),
    });
  }

  const warningsOut = warnings.length ? { warnings } : {};
  const texturesOut = textures.length ? { textures } : {};
  if (lines.length || points.length) {
    // lines and points have no place in the flat parts: the file's model is a tree, its faces on its top
    const top: MeshTreeNode = { parts, groups: [], instances: [], ...(lines.length ? { lines } : {}), ...(points.length ? { points } : {}) };
    return { file: { parts: [], skipped, tree: { symbols: [], top }, ...texturesOut, ...warningsOut }, materials: materials.size };
  }
  return { file: { parts, skipped, ...texturesOut, ...warningsOut }, materials: materials.size };
}

/**
 * An OBJ zip (the .obj with its .mtl and images, as many sites distribute them), read as parseObj reads
 * one: the zip's .obj (the first, when it holds several) with the zip's other files for its libraries.
 */
export function parseObjZip(bytes: Uint8Array): MeshFile {
  const entries = unzip(bytes);
  const files = new Map<string, Uint8Array>();
  const objs: string[] = [];
  for (const [path, read] of entries) {
    if (path.endsWith("/")) continue;
    if (/\.obj$/i.test(path)) objs.push(path);
    files.set(baseKey(path), read());
  }
  if (objs.length === 0) throw new Error("the zip holds no OBJ file");
  const first = objs[0];
  const text = objText(files.get(baseKey(first)) ?? new Uint8Array());
  const file = parseObj(text, files, first.split(/[\\/]/).pop()?.replace(/\.obj$/i, ""));
  if (objs.length > 1) {
    const warnings = [...(file.warnings ?? []), `${objs.length - 1} more OBJ ${objs.length === 2 ? "file" : "files"} in the zip ${objs.length === 2 ? "is" : "are"} not read`];
    return { ...file, warnings };
  }
  return file;
}


// ---- glTF ------------------------------------------------------------------------

interface Gltf {
  asset?: { version?: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  meshes?: GltfMesh[];
  skins?: unknown[];
  animations?: unknown[];
  samplers?: { wrapS?: number; wrapT?: number }[];
  cameras?: GltfCamera[];
  accessors?: GltfAccessor[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: Record<string, unknown> }[];
  buffers?: { uri?: string; byteLength: number; extensions?: Record<string, unknown> }[];
  materials?: GltfMaterial[];
  textures?: { name?: string; source?: number; sampler?: number; extensions?: { EXT_texture_webp?: { source?: number } } }[];
  images?: { name?: string; uri?: string; mimeType?: string; bufferView?: number }[];
  extensionsRequired?: string[];
  extensions?: { KHR_lights_punctual?: { lights?: GltfLight[] } };
}

/** a KHR_lights_punctual light: declared once at the root, and placed by the nodes that name it */
interface GltfLight {
  name?: string;
  type?: string;
  color?: number[];
  intensity?: number;
  spot?: { innerConeAngle?: number; outerConeAngle?: number };
}

interface GltfMesh {
  name?: string;
  /** the mesh's own extras, as the file gives them */
  extras?: unknown;
  weights?: number[];
  primitives: GltfPrimitive[];
}

interface GltfNode {
  name?: string;
  mesh?: number;
  /** the node's morph weights, which take the place of its mesh's when given */
  weights?: number[];
  camera?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  extras?: unknown;
  extensions?: { EXT_mesh_gpu_instancing?: { attributes: Record<string, number> }; KHR_lights_punctual?: { light: number } };
}

interface GltfPrimitive {
  attributes: Record<string, number>;
  /** morph targets: each names the accessors that move the primitive's attributes; POSITION is the only one read */
  targets?: { POSITION?: number }[];
  indices?: number;
  mode?: number;
  material?: number;
  extensions?: Record<string, unknown>;
}

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  sparse?: {
    count: number;
    indices: { bufferView: number; byteOffset?: number; componentType: number };
    values: { bufferView: number; byteOffset?: number };
  };
}

interface GltfTextureInfo {
  index: number;
  texCoord?: number;
  extensions?: { KHR_texture_transform?: { offset?: number[]; rotation?: number; scale?: number[]; texCoord?: number } };
}

interface GltfMaterial {
  name?: string;
  alphaMode?: string;
  /** the alpha under which a MASK material is cut out (0.5 when it is not given) */
  alphaCutoff?: number;
  pbrMetallicRoughness?: GltfPbr;
  /** the material's extensions by name (KHR_materials_*), each read as properties of the material's Object Info set */
  extensions?: Record<string, unknown>;
}

interface GltfPbr {
  baseColorFactor?: number[];
  baseColorTexture?: GltfTextureInfo;
}

/** KHR_materials_pbrSpecularGlossiness: its diffuse colour and texture are read as the base colour */
interface GltfSpecGloss {
  diffuseFactor?: number[];
  diffuseTexture?: GltfTextureInfo;
}

/** an EXT_meshopt_compression (or KHR_meshopt_compression) object on a buffer view: where the compressed bytes are and how to decode them */
interface MeshoptView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride: number;
  count: number;
  mode?: MeshoptMode;
  filter?: string;
}

interface GltfCamera {
  name?: string;
  type: string;
  perspective?: { yfov: number; aspectRatio?: number; znear: number };
  orthographic?: { xmag: number; ymag: number; znear: number };
}

/** a primitive or accessor this reader leaves out (counted under `kind` in `skipped`), not one it refuses */
class Unreadable extends Error {
  kind: string;
  constructor(kind: string) {
    super(kind);
    this.kind = kind;
  }
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const FLOAT = 5126;
const COMPONENT_BYTES: Readonly<Record<number, number>> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const UNSIGNED_MAX: Readonly<Record<number, number>> = { 5121: 255, 5123: 65535, 5125: 4294967295 };
const SIGNED_MAX: Readonly<Record<number, number>> = { 5120: 127, 5122: 32767 };
const POINTS = 0;
const LINES = 1;
const LINE_LOOP = 2;
const TRIANGLES = 4;
const TRIANGLE_STRIP = 5;
const TRIANGLE_FAN = 6;
/** the most colours one primitive's vertex colours (COLOR_0) may have before they are not split (the Blender rule) */
const MAX_VERTEX_COLOURS = 64;
/** glTF's sampler wrap values: repeat, and the two that Rodeo does not keep */
const REPEAT = 10497;
const WRAP_NAMES: Readonly<Record<number, string>> = { 33071: "CLAMP_TO_EDGE", 33648: "MIRRORED_REPEAT" };
/** deepest node nesting followed */
const MAX_DEPTH = 64;
/** the extensions a file may require and this reader applies or ignores; any other required one is refused */
const ACCEPTED_REQUIRED = new Set(["KHR_materials_unlit", "KHR_texture_transform", "KHR_mesh_quantization", "EXT_mesh_gpu_instancing", "EXT_meshopt_compression", "KHR_meshopt_compression"]);
/** the meshopt compression a buffer view may carry: its accessors read the decoded bytes (glbMeshopt.ts) */
const MESHOPT = ["EXT_meshopt_compression", "KHR_meshopt_compression"];
/** the image types a texture comes in with */
const IMAGE_MIMES: readonly MeshTexture["mime"][] = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"];

/**
 * A .glb, or a .gltf whose buffers are data: URIs or files given beside it: `files` by lower-case base name
 * (a .bin, the pictures), as picked or dropped with the .gltf. A file with line or point primitives comes back as a
 * tree (its faces on its top, with the lines and points); `facesOnly` keeps the flat parts and counts the lines and
 * points as left out, for readers that take only `parts` (Revit's bodies, a GDTF fixture's models).
 */
export function parseGltf(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>, facesOnly = false): MeshFile {
  // a file the .gltf names by its relative URI, found by its base name among the files given beside it
  const fileOf = (uri: string): Uint8Array | null => {
    if (!files) return null;
    let path = uri;
    try {
      path = decodeURIComponent(uri);
    } catch {
      // a malformed escape is taken as written
    }
    return files.get((path.split(/[\\/]/).pop() ?? path).toLowerCase()) ?? null;
  };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let json: Gltf;
  let bin: Uint8Array | null = null;
  if (bytes.length >= 12 && dv.getUint32(0, true) === GLB_MAGIC) {
    if (dv.getUint32(4, true) !== 2) throw new Error("it is a glTF 1 file; only glTF 2 is read");
    let at = 12;
    let text: string | null = null;
    while (at + 8 <= bytes.length) {
      const length = dv.getUint32(at, true);
      const type = dv.getUint32(at + 4, true);
      const body = bytes.subarray(at + 8, at + 8 + length);
      if (type === CHUNK_JSON && text === null) text = new TextDecoder().decode(body);
      else if (type === CHUNK_BIN && !bin) bin = body;
      at += 8 + length;
    }
    if (text === null) throw new Error("the file has no glTF description");
    json = readJson(text);
  } else {
    json = readJson(new TextDecoder().decode(bytes));
  }
  if (!json || typeof json !== "object" || !json.asset) throw new Error("it isn't a glTF file");
  if (json.asset.version && !json.asset.version.startsWith("2")) throw new Error(`it is a glTF ${json.asset.version} file; only glTF 2 is read`);
  const needs = (json.extensionsRequired ?? []).filter((e) => !ACCEPTED_REQUIRED.has(e));
  if (needs.length) throw new Error(`it needs ${needs.join(", ")} (compressed or extended geometry), which isn't read yet`);

  const buffers = (json.buffers ?? []).map((b, i): Uint8Array => {
    if (b.uri === undefined) {
      if (i === 0 && bin) return bin;
      // a buffer with no URI and no GLB chunk is a placeholder with no bytes (meshopt's fallback buffer, which a file requiring the
      // extension may leave empty): a view that reads it finds no bytes and is refused, and a compressed view reads its own buffer
      return new Uint8Array(0);
    }
    const data = dataUri(b.uri) ?? fileOf(b.uri);
    if (data) return data;
    // meshopt's fallback buffer holds the uncompressed bytes for readers without the extension: this one decodes, so it may be missing
    if (MESHOPT.some((e) => (b.extensions?.[e] as { fallback?: boolean } | undefined)?.fallback)) return new Uint8Array(0);
    if (!data) throw new Error(`its geometry is in a separate file (${b.uri}): pick or drop the .gltf together with it, or export it as a single .glb`);
    return data;
  });

  /** `count` elements of `size` components from a buffer view, at `offset` into it, `stride` apart (0: packed) */
  const readValues = (viewIndex: number, offset: number, componentType: number, count: number, size: number, stride: number, normalized: boolean): number[] => {
    const width = COMPONENT_BYTES[componentType];
    if (!width) throw new Unreadable("unreadable primitive");
    const view = json.bufferViews?.[viewIndex];
    if (!view) throw new Error("an accessor's buffer view is missing");
    const element = width * size;
    const codec = MESHOPT.find((e) => view.extensions?.[e] !== undefined);
    let bytes: Uint8Array;
    let base: number;
    let step: number;
    if (codec) {
      // a compressed view is decoded whole, from its own bytes in its buffer, and read as if it were uncompressed
      const ext = view.extensions?.[codec] as MeshoptView;
      const source = buffers[ext.buffer];
      if (!source) throw new Error("a buffer is missing");
      if (!Number.isInteger(ext.count) || !Number.isInteger(ext.byteStride) || ext.byteStride <= 0) throw new Error(`a compressed view (${codec}) has no count or byte stride`);
      const from = ext.byteOffset ?? 0;
      if (from + ext.byteLength > source.byteLength) throw new Error(`a compressed view (${codec}) runs past its buffer`);
      const filter = ext.filter ?? "NONE";
      if (!["NONE", "EXPONENTIAL", "OCTAHEDRAL", "QUATERNION"].includes(filter)) throw new Unreadable(`compressed primitive (${codec}, ${filter} filter)`);
      const decoded = decodeMeshopt(ext.mode ?? "ATTRIBUTES", ext.count, ext.byteStride, source.subarray(from, from + ext.byteLength));
      // the post-decompression filter, as Appendix B of the extension gives it; a filter whose stride is wrong is refused
      if (filter === "EXPONENTIAL") bytes = decodeExponential(decoded);
      else if (filter === "OCTAHEDRAL") bytes = decodeOctahedral(decoded, ext.byteStride);
      else if (filter === "QUATERNION") bytes = ext.byteStride === 8 ? decodeQuaternion(decoded) : (() => { throw new Error("a quaternion-filtered view's byte stride is not 8"); })();
      else bytes = decoded;
      base = offset;
      step = ext.byteStride;
    } else {
      const plain = buffers[view.buffer];
      if (!plain) throw new Error("a buffer is missing");
      bytes = plain;
      base = (view.byteOffset ?? 0) + offset;
      step = stride || element;
    }
    if (count > 0 && base + step * (count - 1) + element > bytes.byteLength) throw new Error("an accessor runs past its buffer");
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Array<number>(count * size);
    for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) out[i * size + k] = component(d, base + i * step + k * width, componentType, normalized);
    return out;
  };

  /** an accessor's values as numbers, `size` to an element; a sparse accessor's replaced elements are put in place */
  const read = (index: number, size: number): number[] => {
    const a = json.accessors?.[index];
    if (!a) throw new Unreadable("unreadable primitive");
    const normalized = a.normalized === true;
    const out =
      a.bufferView !== undefined
        ? readValues(a.bufferView, a.byteOffset ?? 0, a.componentType, a.count, size, json.bufferViews?.[a.bufferView]?.byteStride ?? 0, normalized)
        : new Array<number>(a.count * size).fill(0);
    const sp = a.sparse;
    if (sp) {
      const at = readValues(sp.indices.bufferView, sp.indices.byteOffset ?? 0, sp.indices.componentType, sp.count, 1, 0, false);
      const values = readValues(sp.values.bufferView, sp.values.byteOffset ?? 0, a.componentType, sp.count, size, 0, normalized);
      for (let i = 0; i < sp.count; i++) {
        const e = at[i];
        if (!(e >= 0 && e < a.count)) throw new Error("a sparse accessor's index is past its count");
        for (let k = 0; k < size; k++) out[e * size + k] = values[i * size + k];
      }
    }
    return out;
  };

  const parts: MeshPart[] = [];
  const skipped: Record<string, number> = {};
  const skip = (kind: string): void => {
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  };
  const warnings: string[] = [];
  const views: MeshView[] = [];
  const lights: MeshLight[] = [];
  // the file's own lines and points (primitive modes 0 to 3), placed in the node's frame as the parts are (metres, y up)
  const lines: MeshLine[] = [];
  const points: { at: number[]; tag?: string }[] = [];
  // the tree's top-level parts (the flat parts of the meshes that stay copies), its symbols, the symbol of each mesh and each instance
  const topParts: MeshPart[] = [];
  const symbols: MeshTree["symbols"] = [];
  const symbolOf = new Map<number, number>();
  const symbolable = new Set<number>();
  const instances: MeshTreeInstance[] = [];
  // each line or point's class (its material's name), with the material's base colour where it has one
  const lineTags = new Map<string, { r: number; g: number; b: number } | undefined>();
  const materialTag = (index: number | undefined, material: GltfMaterial | undefined, colour: { r: number; g: number; b: number } | undefined): string => {
    const name = material?.name || (index !== undefined ? `Material ${index + 1}` : "glTF line");
    if (!lineTags.has(name)) lineTags.set(name, colour);
    return name;
  };

  // the textures the parts show, made the first time a part uses one (glTF texture index to MeshTexture index)
  const textures: MeshTexture[] = [];
  const textureMade = new Map<number, number | undefined>();
  // a texture a MASK or BLEND material cuts out by its alpha is a texture of its own, as an OPAQUE material showing
  // the same picture ignores that alpha (glTF texture index to the cut-out copy's index)
  // (keyed by the texture and the cutoff its MASK material cuts at, "blend" for a BLEND material's)
  const cutoutMade = new Map<string, number | undefined>();
  const textureOf = (index: number, material: string, cutout = false, cutoff?: number): number | undefined => {
    if (cutout) {
      const key = `${index}|${cutoff ?? "blend"}`;
      if (cutoutMade.has(key)) return cutoutMade.get(key);
      const plain = textureOf(index, material);
      let made: number | undefined;
      if (plain !== undefined) {
        textures.push({ ...textures[plain], name: material || textures[plain].name, cutout: true, ...(cutoff !== undefined ? { cutoff } : {}) });
        made = textures.length - 1;
      }
      cutoutMade.set(key, made);
      return made;
    }
    if (textureMade.has(index)) return textureMade.get(index);
    const t = json.textures?.[index];
    const source = t?.extensions?.EXT_texture_webp?.source ?? t?.source;
    const image = source !== undefined ? json.images?.[source] : undefined;
    // a picture given beside the .gltf, and its type from its bytes when the file gives none (a data: URI says its type too)
    const beside = image?.uri !== undefined && !image.uri.startsWith("data:") ? fileOf(image.uri) : null;
    const mime = image?.mimeType ?? (image?.uri ? /^data:([^;,]+)/.exec(image.uri)?.[1] : undefined) ?? (beside ? imageMime(beside) ?? undefined : undefined);
    let made: number | undefined;
    if (!image) warnings.push("a texture has no image");
    else if (image.uri !== undefined && !image.uri.startsWith("data:") && !beside) warnings.push(`a texture's image is in a separate file (${image.uri}), not given with the .gltf`);
    else if (!IMAGE_MIMES.includes(mime as MeshTexture["mime"])) warnings.push(`a texture's image is ${mime ?? "of no known type"}, not read`);
    else {
      let data: Uint8Array | null = null;
      if (image.bufferView !== undefined) {
        const view = json.bufferViews?.[image.bufferView];
        const buf = view && buffers[view.buffer];
        if (view && buf) data = buf.slice(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
      } else if (image.uri !== undefined) data = dataUri(image.uri) ?? beside;
      if (!data) warnings.push(`a texture's image is in a separate file (${image?.uri}), not given with the .gltf`);
      else {
        textures.push({ name: material || t?.name || image.name || "Texture", image: data, mime: mime as MeshTexture["mime"], size: 1 });
        made = textures.length - 1;
      }
    }
    // the sampler's wrap: read, and said when it is not repeat (MeshTexture has no field for it, so the picture is kept as it is)
    const sampler = t?.sampler !== undefined ? json.samplers?.[t.sampler] : undefined;
    for (const [axis, wrap] of [["S", sampler?.wrapS], ["T", sampler?.wrapT]] as const) {
      if (wrap !== undefined && wrap !== REPEAT) warnings.push(`a texture's sampler wraps ${axis} as ${WRAP_NAMES[wrap] ?? `wrap ${wrap}`}, which is not kept (the picture is taken as it is)`);
    }
    textureMade.set(index, made);
    return made;
  };

  /** the world matrices a node's mesh is drawn at: its own, or one per instance (EXT_mesh_gpu_instancing) */
  /** how many copies a node places: one, or one per instance of its EXT_mesh_gpu_instancing attributes (as placementsOf counts them) */
  const instanceCountOf = (node: GltfNode): number => {
    const attrs = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
    const first = attrs ? [attrs.TRANSLATION, attrs.ROTATION, attrs.SCALE].find((x) => x !== undefined) : undefined;
    return first === undefined ? 1 : (json.accessors?.[first]?.count ?? 0);
  };
  const placementsOf = (node: GltfNode, m: number[], report = true): number[][] => {
    const attrs = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
    if (!attrs) return [m];
    const first = [attrs.TRANSLATION, attrs.ROTATION, attrs.SCALE].find((x) => x !== undefined);
    if (first === undefined) return [m];
    try {
      const count = json.accessors?.[first]?.count ?? 0;
      const t = attrs.TRANSLATION === undefined ? null : read(attrs.TRANSLATION, 3);
      const r = attrs.ROTATION === undefined ? null : read(attrs.ROTATION, 4);
      const s = attrs.SCALE === undefined ? null : read(attrs.SCALE, 3);
      const out: number[][] = [];
      for (let i = 0; i < count; i++) {
        out.push(
          multiply(
            m,
            localMatrix({
              translation: t?.slice(3 * i, 3 * i + 3),
              rotation: r?.slice(4 * i, 4 * i + 4),
              scale: s?.slice(3 * i, 3 * i + 3),
            } as GltfNode),
          ),
        );
      }
      return out;
    } catch (e) {
      if (e instanceof Unreadable) {
        if (report) skip("unreadable instancing");
        return [];
      }
      throw e;
    }
  };

  /** a camera node as a view: it looks down its own -z, with +y up and +x right; glTF is metres and y up, a view millimetres and z up */
  const viewOf = (cam: GltfCamera, name: string, m: number[]): MeshView | null => {
    const toZ = (x: number, y: number, z: number, scale: number): [number, number, number] => [x * scale, -z * scale, y * scale];
    const column = (c: number): number[] => [m[4 * c], m[4 * c + 1], m[4 * c + 2]];
    const unit = (v: number[]): number[] => {
      const len = Math.hypot(v[0], v[1], v[2]) || 1;
      return [v[0] / len, v[1] / len, v[2] / len];
    };
    const right = unit(column(0));
    const up = unit(column(1));
    const back = unit(column(2));
    const location = column(3);
    const perspective = cam.type === "perspective" ? cam.perspective : undefined;
    const ortho = cam.type === "orthographic" ? cam.orthographic : undefined;
    let frustum: MeshView["frustum"];
    if (perspective && Number.isFinite(perspective.yfov) && perspective.yfov > 0) {
      const top = perspective.znear * Math.tan(perspective.yfov / 2) * 1000;
      const across = top * (perspective.aspectRatio ?? 1);
      frustum = { left: -across, right: across, bottom: -top, top, near: perspective.znear * 1000 };
    } else if (ortho) {
      frustum = { left: -ortho.xmag * 1000, right: ortho.xmag * 1000, bottom: -ortho.ymag * 1000, top: ortho.ymag * 1000, near: ortho.znear * 1000 };
    } else return null;
    return {
      name,
      projection: perspective ? "perspective" : "parallel",
      location: toZ(location[0], location[1], location[2], 1000),
      direction: toZ(-back[0], -back[1], -back[2], 1),
      up: toZ(up[0], up[1], up[2], 1),
      right: toZ(right[0], right[1], right[2], 1),
      frustum,
      target: null,
    };
  };

  /**
   * A mesh's faces, one part per colour, texture, opacity and material, each face at every placement `places` gives (the node's
   * world matrix, or one per instance). `own` draws the mesh in its own frame for a symbol: no lines or points, and nothing counted
   * as left out, as the placed draw counts it. With `placeFaces` false the faces are not placed (a symbol's mesh: its instances
   * place it), while its lines and points are, and what is left out is still counted. The parts come back in the order they were
   * made, with no face-less part.
   */
  const drawMesh = (node: GltfNode, mesh: GltfMesh, places: () => number[][], own: boolean, placeFaces = true): MeshPart[] => {
    const note = own ? (_kind: string): void => undefined : skip;
    const byKey = new Map<string, MeshPart>();
    for (const prim of mesh.primitives ?? []) {
      const mode = prim.mode ?? TRIANGLES;
      // modes 0 to 3 are the file's points and lines; 4 to 6 are triangles (a strip and a fan are split into them)
      if (!Number.isInteger(mode) || mode < POINTS || mode > TRIANGLE_FAN) {
        note("primitive of an unknown mode");
        continue;
      }
      const faces = mode >= TRIANGLES;
      const matIndex = prim.material;
      const material = matIndex !== undefined ? json.materials?.[matIndex] : undefined;
      // a deprecated KHR_materials_pbrSpecularGlossiness material with no metallic-roughness block takes its diffuse colour and texture as its base colour
      const specGloss = material?.extensions?.KHR_materials_pbrSpecularGlossiness as GltfSpecGloss | undefined;
      const pbr: GltfPbr | undefined = material?.pbrMetallicRoughness ?? (specGloss ? { baseColorFactor: specGloss.diffuseFactor, baseColorTexture: specGloss.diffuseTexture } : undefined);
      const info = pbr?.baseColorTexture;
      // the texture's coordinates: the transform's own set when it names one, else the texture's
      const uvSet = info ? (info.extensions?.KHR_texture_transform?.texCoord ?? info.texCoord ?? 0) : undefined;
      // a MASK material is cut out where its alpha is under alphaCutoff (0.5 when not given). The texture's alpha is at most 1, so a
      // factor alpha under the cutoff cuts the whole primitive out; a higher one keeps it, its texels cut by the texture's mask
      const factor = pbr?.baseColorFactor;
      const factorAlpha = factor && factor.length >= 4 ? clamp01(factor[3]) : 1;
      if (faces && material?.alphaMode === "MASK" && factorAlpha < (material.alphaCutoff ?? 0.5)) {
        note("primitive cut out by its alpha cutoff");
        continue;
      }
      let got: { p: number[]; idx: number[]; uv: number[] | null; vc: number[] | null; vcSize: number };
      try {
        const pos = prim.attributes.POSITION;
        const acc = pos === undefined ? undefined : json.accessors?.[pos];
        if (pos === undefined || !acc || acc.type !== "VEC3") throw new Unreadable("unreadable primitive");
        // a Draco primitive's accessors have no bytes of their own: those bytes are compressed, so none is made up as zeros
        const draco = prim.extensions?.KHR_draco_mesh_compression !== undefined;
        if (draco && (acc.bufferView === undefined || (prim.indices !== undefined && json.accessors?.[prim.indices]?.bufferView === undefined))) throw new Unreadable("compressed primitive (KHR_draco_mesh_compression)");
        const p = read(pos, 3);
        // morph targets: each target's POSITION displacement, scaled by its weight (the node's weights, else the mesh's); a zero weight adds nothing
        const weights = node.weights ?? mesh.weights ?? [];
        (prim.targets ?? []).forEach((target, i) => {
          const w = weights[i] ?? 0;
          if (w === 0 || target.POSITION === undefined) return;
          const d = read(target.POSITION, 3);
          for (let k = 0; k < p.length && k < d.length; k++) p[k] += w * d[k];
        });
        const idx = prim.indices !== undefined ? read(prim.indices, 1) : Array.from({ length: p.length / 3 }, (_, i) => i);
        const uvAttr = uvSet !== undefined ? prim.attributes[`TEXCOORD_${uvSet}`] : undefined;
        const uvAcc = uvAttr === undefined ? undefined : json.accessors?.[uvAttr];
        const uv = uvAttr !== undefined && uvAcc?.type === "VEC2" ? read(uvAttr, 2) : null;
        // the vertex colours (COLOR_0), VEC3 or VEC4 (the alpha is not used)
        const colAttr = faces ? prim.attributes.COLOR_0 : undefined;
        const colAcc = colAttr === undefined ? undefined : json.accessors?.[colAttr];
        const vcSize = colAcc?.type === "VEC4" ? 4 : colAcc?.type === "VEC3" ? 3 : 0;
        const vc = colAttr !== undefined && vcSize ? read(colAttr, vcSize) : null;
        got = { p, idx, uv, vc, vcSize };
      } catch (e) {
        if (e instanceof Unreadable) {
          note(e.kind);
          continue;
        }
        throw e;
      }
      const { p, idx, uv, vc, vcSize } = got;
      const nv = p.length / 3;
      const usable = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < nv;
      // a material's base colour, in sRGB, as the drawing's colours are; sRGB is the one the parts take
      const materialColour = factor && factor.length >= 3 ? { r: srgb(factor[0]), g: srgb(factor[1]), b: srgb(factor[2]) } : undefined;

      if (!faces && facesOnly) {
        note(mode === POINTS ? "point primitive" : "line primitive");
        continue;
      }
      if (!faces) {
        // a symbol of the mesh draws its faces only: its lines and points are the placed copies' own
        if (own) continue;
        // the file's own points and lines: each placement (an instance, or the node itself) gets them at its own transform; a
        // line or point takes its material's name as its class, and that material's base colour as the class's colour
        const tag = materialTag(matIndex, material, materialColour);
        for (const w of places()) {
          const at = (i: number): number[] => worldAt(w, p, i);
          if (mode === POINTS) {
            for (const i of idx) if (usable(i)) points.push({ at: at(i), tag });
          } else if (mode === LINES) {
            for (let k = 0; k + 1 < idx.length; k += 2) if (usable(idx[k]) && usable(idx[k + 1])) lines.push({ points: [...at(idx[k]), ...at(idx[k + 1])], closed: false, tag });
          } else if (idx.length >= 2 && idx.every(usable)) {
            // a strip is open, a loop closes through its first point
            lines.push({ points: idx.flatMap(at), closed: mode === LINE_LOOP, tag });
          }
        }
        continue;
      }

      const tris: number[] = [];
      if (mode === TRIANGLES) for (let i = 0; i + 2 < idx.length; i += 3) tris.push(idx[i], idx[i + 1], idx[i + 2]);
      else if (mode === TRIANGLE_STRIP) for (let i = 0; i + 2 < idx.length; i++) tris.push(...(i % 2 ? [idx[i + 1], idx[i], idx[i + 2]] : [idx[i], idx[i + 1], idx[i + 2]]));
      else for (let i = 1; i + 1 < idx.length; i++) tris.push(idx[0], idx[i], idx[i + 1]);
      // a texture needs its coordinates; without them the primitive is drawn plain, and that is said
      if (info && !uv) warnings.push("a textured primitive has no texture coordinates, so it is drawn plain");
      const texture = info && uv ? textureOf(info.index, material?.name ?? "", material?.alphaMode === "MASK" || material?.alphaMode === "BLEND", material?.alphaMode === "MASK" ? Math.min(1, (material.alphaCutoff ?? 0.5) / Math.max(factorAlpha, 1e-6)) : undefined) : undefined;
      // a MASK or BLEND material's texture is cut out by its alpha (an OPAQUE one's alpha is ignored, as glTF says), and a MASK keeps a
      // texel whose alpha times the factor's reaches the cutoff, so the picture's own alpha is cut at cutoff / factor (textureOf)
      const transform = info?.extensions?.KHR_texture_transform;
      // only a see-through (BLEND) material takes its alpha as opacity; OPAQUE ignores it, and a MASK material's kept fragments are opaque
      const opacity = material?.alphaMode === "BLEND" && factorAlpha < 1 ? factorAlpha : undefined;
      // the vertex colours (COLOR_0), as Blender's colour attribute is taken: each face takes its corners' average, multiplied by the
      // base colour as glTF says, and quantised to 32 levels a channel. A textured face keeps its picture. More than 64 colours in the
      // primitive are not split: the material colour is kept, and that is counted
      const faceColours: ({ r: number; g: number; b: number } | undefined)[] = [];
      if (vc && texture === undefined) {
        const base = factor && factor.length >= 3 ? [factor[0], factor[1], factor[2]] : [1, 1, 1];
        const seen = new Set<string>();
        for (let t = 0; t + 2 < tris.length; t += 3) {
          const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
          if (!usable(a) || !usable(b) || !usable(c)) {
            faceColours.push(undefined);
            continue;
          }
          const lin = [0, 1, 2].map((k) => ((vc[a * vcSize + k] + vc[b * vcSize + k] + vc[c * vcSize + k]) / 3) * base[k]);
          const colour = { r: quantise(srgb(lin[0])), g: quantise(srgb(lin[1])), b: quantise(srgb(lin[2])) };
          seen.add(`${colour.r},${colour.g},${colour.b}`);
          faceColours.push(colour);
        }
        if (seen.size > MAX_VERTEX_COLOURS) {
          faceColours.length = 0;
          note("colour attribute with too many colours");
        }
      }
      // the parts a face goes in: one per colour, texture, opacity and material (a material's name, props and extensions are its part's)
      const extras = partExtras(node, mesh, material);
      const partFor = (colour: { r: number; g: number; b: number } | undefined): MeshPart => {
        const shown = colour ?? materialColour;
        const key = `${shown ? `${shown.r},${shown.g},${shown.b}` : ""}|${texture ?? ""}|${opacity ?? ""}|${matIndex ?? ""}`;
        let part = byKey.get(key);
        if (!part) {
          part = {
            name: node.name || mesh.name || "",
            faces: [],
            ...(shown ? { color: shown } : {}),
            ...(opacity !== undefined ? { opacity } : {}),
            ...(texture !== undefined ? { texture, uvs: [] } : {}),
            ...(extras !== undefined ? { extras } : {}),
          };
          byKey.set(key, part);
        }
        return part;
      };
      const triParts: MeshPart[] = [];
      for (let t = 0; t + 2 < tris.length; t += 3) triParts.push(partFor(faceColours[t / 3]));
      // the coordinates after KHR_texture_transform (scale, then turn, then move), with v counted up from the lower left
      const uvAt = (i: number): number[] => {
        if (!uv) return [0, 0];
        let u = uv[2 * i];
        let v = uv[2 * i + 1];
        if (transform) {
          const [sx, sy] = transform.scale ?? [1, 1];
          const r = transform.rotation ?? 0;
          const x = u * sx;
          const y = v * sy;
          const [ox, oy] = transform.offset ?? [0, 0];
          u = Math.cos(r) * x - Math.sin(r) * y + ox;
          v = Math.sin(r) * x + Math.cos(r) * y + oy;
        }
        return [u, 1 - v];
      };
      // each placement (an instance, or the node itself) gets the same faces at its own transform
      for (const w of placeFaces ? places() : []) {
        // a mirroring transform turns the faces over, so their corners go the other way round
        const flip = determinant(w) < 0;
        let n = 0;
        for (let t = 0; t + 2 < tris.length; t += 3, n++) {
          const [a, b, c] = flip ? [tris[t], tris[t + 2], tris[t + 1]] : [tris[t], tris[t + 1], tris[t + 2]];
          if (a === b || b === c || a === c || Math.max(a, b, c) >= nv) continue;
          const part = triParts[n];
          part.faces.push([...worldAt(w, p, a), ...worldAt(w, p, b), ...worldAt(w, p, c)]);
          if (part.uvs) part.uvs.push([...uvAt(a), ...uvAt(b), ...uvAt(c)]);
        }
      }
    }
    return [...byKey.values()].filter((part) => part.faces.length > 0);
  };

  // the tree's symbols: a mesh placed by two or more nodes (or instances) is drawn once in its own frame, and each placement is an
  // instance of it. A mesh that stays copies (no symbol) keeps its parts on the tree's top level.
  const symbolFor = (index: number, node: GltfNode, mesh: GltfMesh): number => {
    if (!symbolable.has(index)) return -1;
    const known = symbolOf.get(index);
    if (known !== undefined) return known;
    const content = drawMesh(node, mesh, () => [IDENTITY], true).map((p) => ({ ...p, faces: p.faces.map(turnPoints) }));
    if (!content.length) {
      symbolOf.set(index, -1);
      return -1;
    }
    symbols.push({ name: mesh.name || `Mesh ${index + 1}`, content: { parts: content, groups: [], instances: [] } });
    symbolOf.set(index, symbols.length - 1);
    return symbols.length - 1;
  };

  // a tree is in metres (its frame says 1000 millimetres a unit) and z up: a glTF point (x, y, z), y up, becomes (x, -z, y)
  const turnPoints = (q: readonly number[]): number[] => {
    const out = new Array<number>(q.length);
    for (let i = 0; i + 2 < q.length; i += 3) {
      out[i] = q[i];
      out[i + 1] = -q[i + 2];
      out[i + 2] = q[i + 1];
    }
    return out;
  };

  const place = (node: GltfNode, parent: number[], depth: number): void => {
    if (depth > MAX_DEPTH) return;
    const m = multiply(parent, localMatrix(node));
    const mesh = node.mesh !== undefined ? json.meshes?.[node.mesh] : undefined;
    const camera = node.camera !== undefined ? json.cameras?.[node.camera] : undefined;
    if (camera) {
      // each view a name of its own, as saved views need: a second "Camera" is "Camera 2"
      const base = node.name || camera.name || "Camera";
      let name = base;
      for (let n = 2; views.some((v) => v.name === name); n++) name = `${base} ${n}`;
      const view = viewOf(camera, name, m);
      if (view) views.push(view);
    }
    // a KHR_lights_punctual light on the node, in the node's frame, as the parts are (metres, y up)
    const lightIndex = node.extensions?.KHR_lights_punctual?.light;
    const lightDef = lightIndex !== undefined ? json.extensions?.KHR_lights_punctual?.lights?.[lightIndex] : undefined;
    if (lightIndex !== undefined) {
      const made = lightDef ? punctualLight(lightDef, m, node.name ?? lightDef.name) : null;
      if (made) lights.push(made);
      else skip(lightDef ? "light of unknown type" : "missing light");
    }
    if (mesh) {
      // a symbol's mesh is drawn once, in its own frame (symbolFor), and placed by its instances: its copies' faces are not made
      const symbol = symbolFor(node.mesh as number, node, mesh);
      const drawn = drawMesh(node, mesh, () => placementsOf(node, m), false, symbol < 0);
      for (const part of drawn) parts.push(part);
      if (symbol < 0) for (const part of drawn) topParts.push(part);
      else {
        // each placement is an instance of the symbol, its matrix in the tree's frame; a node's name is kept unless it only repeats the symbol's
        const sameName = node.name && node.name !== symbols[symbol].name ? { name: node.name } : {};
        for (const w of placementsOf(node, m, false)) instances.push({ symbol, matrix: treeMatrix(w), ...sameName });
      }
    }
    for (const c of node.children ?? []) {
      const child = json.nodes?.[c];
      if (child) place(child, m, depth + 1);
    }
  };

  const scene = json.scenes?.[json.scene ?? 0];
  // the scene's root nodes, or, with no scene, every node no other node holds
  const held = new Set((json.nodes ?? []).flatMap((n) => n.children ?? []));
  const roots = scene?.nodes ?? (json.nodes ?? []).map((_, i) => i).filter((i) => !held.has(i));
  // how often each mesh is placed (an instanced node counts its instances), and whether a node placing it has extras: such a mesh
  // stays copies, as its extras are its node's (the symbol would lose them). Morph targets stay copies too, as each node's weights
  // would change the symbol. A reader that takes only parts (facesOnly) gets no symbols.
  const placed = new Map<number, { times: number; extras: boolean }>();
  const census = (node: GltfNode, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    if (node.mesh !== undefined) {
      const at = placed.get(node.mesh) ?? { times: 0, extras: false };
      at.times += instanceCountOf(node);
      if (node.extras !== undefined) at.extras = true;
      placed.set(node.mesh, at);
    }
    for (const c of node.children ?? []) {
      const child = json.nodes?.[c];
      if (child) census(child, depth + 1);
    }
  };
  if (!facesOnly) {
    for (const i of roots) {
      const node = json.nodes?.[i];
      if (node) census(node, 0);
    }
    for (const [index, at] of placed) {
      const mesh = json.meshes?.[index];
      if (mesh && at.times >= 2 && !at.extras && !mesh.primitives?.some((p) => p.targets?.length)) symbolable.add(index);
    }
  }
  for (const i of roots) {
    const node = json.nodes?.[i];
    if (node) place(node, IDENTITY, 0);
  }
  // skins and animations are counted as left out: a skinned mesh is drawn at its bind pose (its POSITION values), and no animation is played
  if (json.skins?.length) skipped.skin = json.skins.length;
  if (json.animations?.length) skipped.animation = json.animations.length;
  const warned = warnings.length ? { warnings: [...new Set(warnings)] } : {};
  const named = textures.length ? { textures } : {};
  const viewed = views.length ? { views: { named: views, model: [] } } : {};
  if (lines.length || points.length || symbols.length) {
    // a tree's top level: the flat parts of the meshes that stay copies, turned to z up, with the instances, lines and points.
    // `parts` is empty, as for every tree: every reader of a glTF takes the tree when there is one (meshImport, tiles3d, the converter).
    const tags = [...lineTags].map(([name, color]) => ({ name, ...(color ? { color } : {}) }));
    const top: MeshTreeNode = {
      parts: topParts.map((part) => ({ ...part, faces: part.faces.map(turnPoints) })),
      groups: [],
      instances,
      ...(lines.length ? { lines: lines.map((l) => ({ ...l, points: turnPoints(l.points) })) } : {}),
      ...(points.length ? { points: points.map((q) => ({ ...q, at: turnPoints(q.at) })) } : {}),
    };
    const turnedLights = lights.map((l) => ({ ...l, at: turnPoints(l.at) as [number, number, number], ...(l.direction ? { direction: turnPoints(l.direction) as [number, number, number] } : {}) }));
    return {
      parts: [],
      skipped,
      tree: { symbols, top },
      frame: { mm: 1000, yUp: false },
      tags,
      ...named,
      ...viewed,
      ...(turnedLights.length ? { lights: turnedLights } : {}),
      ...warned,
    };
  }
  return {
    parts,
    skipped,
    ...named,
    ...viewed,
    ...(lights.length ? { lights } : {}),
    ...warned,
  };
}

/**
 * A KHR_lights_punctual light as a MeshLight, placed by `m`, its node's frame (metres, y up, column-major). A point
 * light's rotation does not matter; a spot and a directional light shine along the node's -z, turned by its rotation
 * and not its scale. The colour is linear, as the extension says, and is shown in sRGB as base colours are. Brightness
 * is the intensity when it is 0 to 10 (a factor), else 1: candela and lux are not converted (a rule shared with the
 * DXF and Rhino readers). A spot's cone is twice each half angle (innerConeAngle, outerConeAngle: radians): `spread` is
 * the outer cone and `beam` the inner one. Null when the light's type is none of the three.
 */
function punctualLight(def: GltfLight, m: number[], name: string | undefined): MeshLight | null {
  if (def.type !== "point" && def.type !== "spot" && def.type !== "directional") return null;
  const kind = def.type;
  const c = def.color && def.color.length >= 3 && def.color.slice(0, 3).every(Number.isFinite) ? def.color : [1, 1, 1];
  const intensity = def.intensity ?? 1;
  // the node's -z axis in the frame: minus its third column (column-major: elements 8, 9, 10), not scaled
  const col = [m[8], m[9], m[10]];
  const len = Math.hypot(col[0], col[1], col[2]);
  const outer = def.spot?.outerConeAngle ?? Math.PI / 4;
  const inner = Math.min(def.spot?.innerConeAngle ?? 0, outer);
  return {
    kind,
    on: true,
    brightness: intensity > 0 && intensity <= 10 ? intensity : 1,
    at: [m[12], m[13], m[14]],
    ...(kind !== "point" && len > 0 ? { direction: [-col[0] / len, -col[1] / len, -col[2] / len] as [number, number, number] } : {}),
    color: { r: srgb(c[0]), g: srgb(c[1]), b: srgb(c[2]) },
    ...(kind === "spot" && outer > 0 ? { spread: 2 * outer, beam: 2 * inner } : {}),
    ...(name ? { name } : {}),
  };
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * A placement's column-major world matrix (metres, y up) as a tree instance's 12 numbers in the tree's frame (metres, z up): the
 * images of x, y and z, then the origin. It is the frame change turnPoints makes, applied to the matrix as R · M · R⁻¹, so a point
 * placed here lands where the turned point of the flat parts does, and a mirror stays a mirror (its determinant is unchanged).
 */
function treeMatrix(m: readonly number[]): number[] {
  const turn = (v: readonly number[]): number[] => [v[0], -v[2], v[1]];
  const c0 = turn([m[0], m[1], m[2]]);
  const c1 = turn([m[8], m[9], m[10]]).map((v) => -v);
  const c2 = turn([m[4], m[5], m[6]]);
  return [...c0, ...c1, ...c2, ...turn([m[12], m[13], m[14]])];
}

/** A corner of a primitive, `i`th of `p` (x, y, z triples), at a placement's matrix `w` (column-major). */
function worldAt(w: readonly number[], p: readonly number[], i: number): number[] {
  const [x, y, z] = [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
  return [w[0] * x + w[4] * y + w[8] * z + w[12], w[1] * x + w[5] * y + w[9] * z + w[13], w[2] * x + w[6] * y + w[10] * z + w[14]];
}

/** A sRGB channel quantised to 32 levels, as the Blender colour attribute is (0 to 1). */
function quantise(v: number): number {
  return Math.round(clamp01(v) * 31) / 31;
}

/**
 * A JSON value as Object Info properties: a number, boolean or string is one property; an object's keys are dotted names
 * (a.b.c); an array of plain values is text, and any other array is its JSON text.
 */
function jsonProps(value: unknown, path: string, out: Property[]): void {
  const name = path || "value";
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    const plain = value.every((v) => typeof v === "number" || typeof v === "string" || typeof v === "boolean");
    out.push({ name, kind: "text", value: plain ? value.map(String).join(", ") : JSON.stringify(value) });
    return;
  }
  if (typeof value === "object") {
    for (const [key, v] of Object.entries(value)) jsonProps(v, path ? `${path}.${key}` : key, out);
    return;
  }
  if (typeof value === "number") {
    if (Number.isFinite(value)) out.push({ name, kind: "number", value });
  } else if (typeof value === "boolean") out.push({ name, kind: "boolean", value });
  else if (typeof value === "string") out.push({ name, kind: "text", value });
}

/**
 * A part's Object Info sets from its glTF: "glTF extras" (its node's extras, then its mesh's with "Mesh: " in front) and
 * "glTF material" (the material as the file gives it, its extensions included). The sets go in extras.ifc.psets, where
 * the importer reads a part's sets; the node's own extras stay beside them (the Revit reader keeps its element index there).
 * Undefined when the file gives neither.
 */
function partExtras(node: GltfNode, mesh: GltfMesh, material: GltfMaterial | undefined): unknown {
  const extra: Property[] = [];
  jsonProps(node.extras, "", extra);
  const meshExtra: Property[] = [];
  jsonProps(mesh.extras, "", meshExtra);
  extra.push(...meshExtra.map((q) => ({ ...q, name: `Mesh: ${q.name}` })));
  const sets: PropertySets = {};
  if (extra.length) sets["glTF extras"] = extra;
  if (material) {
    const props: Property[] = [];
    jsonProps(material, "", props);
    sets["glTF material"] = props;
  }
  if (!Object.keys(sets).length) return node.extras;
  const own = node.extras !== null && typeof node.extras === "object" && !Array.isArray(node.extras) ? (node.extras as Record<string, unknown>) : {};
  return { ...own, ifc: { psets: sets } };
}

function readJson(text: string): Gltf {
  try {
    return JSON.parse(text) as Gltf;
  } catch {
    throw new Error("it isn't a glTF file");
  }
}

/** the bytes of a base64 data: URI, or null when the URI is anything else */
function dataUri(uri: string): Uint8Array | null {
  const m = /^data:[^,]*;base64,(.*)$/s.exec(uri);
  if (!m) return null;
  const s = atob(m[1]);
  const out = new Uint8Array(s.length);
  for (let k = 0; k < s.length; k++) out[k] = s.charCodeAt(k);
  return out;
}

/** one component at `at`, as a number: a normalised integer is scaled to 0..1 (unsigned) or -1..1 (signed) */
function component(d: DataView, at: number, componentType: number, normalized: boolean): number {
  if (componentType === FLOAT) return d.getFloat32(at, true);
  const v =
    componentType === 5125
      ? d.getUint32(at, true)
      : componentType === 5123
        ? d.getUint16(at, true)
        : componentType === 5121
          ? d.getUint8(at)
          : componentType === 5122
            ? d.getInt16(at, true)
            : d.getInt8(at);
  if (!normalized) return v;
  const unsigned = UNSIGNED_MAX[componentType];
  return unsigned !== undefined ? v / unsigned : Math.max(v / SIGNED_MAX[componentType], -1);
}

/** A linear light value as sRGB, 0 to 1. */
function srgb(v: number): number {
  const c = clamp01(v);
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** A node's own transform, column-major as glTF keeps it. */
function localMatrix(n: GltfNode): number[] {
  if (n.matrix?.length === 16 && n.matrix.every(Number.isFinite)) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}

/** a · b, both column-major 4 × 4 */
function multiply(a: number[], b: number[]): number[] {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[4 * c + r] = a[r] * b[4 * c] + a[4 + r] * b[4 * c + 1] + a[8 + r] * b[4 * c + 2] + a[12 + r] * b[4 * c + 3];
  return out;
}

/** the determinant of the 3 × 3 part */
function determinant(m: number[]): number {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
}

/** True when a face's corners are all apart. */
function apart(f: readonly number[]): boolean {
  const n = f.length / 3;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (f[3 * i] === f[3 * j] && f[3 * i + 1] === f[3 * j + 1] && f[3 * i + 2] === f[3 * j + 2]) return false;
    }
  }
  return true;
}

/**
 * An STL file, binary or ASCII: its triangles (an ASCII loop of more corners as one face), a part
 * per ASCII solid, the binary file's facets in parts by colour. STL has no units; a binary facet's
 * attribute with bit 15 set is its colour (VisCAM and SolidView, five bits each of red, green and
 * blue), and a binary header that starts "COLOR=" gives the colour of the rest (Materialise, four
 * bytes of red, green, blue and alpha). Corners that are not numbers are left out and counted as NaN
 * facets, corners that meet as degenerate facets. A stored normal against the winding is counted in
 * `warnings`; the winding is kept, as the corners give it.
 */
export function parseStl(bytes: Uint8Array, name: string): MeshFile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length >= 84 ? dv.getUint32(80, true) : -1;
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 512)));
  const ascii = /^\s*solid\b/i.test(head) && /\bfacet\b|\bendsolid\b/i.test(new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 4096))));
  // binary when the count fits the length (some binary writers begin their header "solid" too)
  const binary = count >= 0 && 84 + 50 * count === bytes.length ? true : ascii ? false : count >= 0 && 84 + 50 * count <= bytes.length;
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const skip = (kind: string): void => void (skipped[kind] = (skipped[kind] ?? 0) + 1);
  /** whether a facet's stored normal points against its corners' winding (a zero or NaN normal says nothing) */
  const against = (normal: readonly number[], f: readonly number[]): boolean => {
    const len = Math.hypot(normal[0], normal[1], normal[2]);
    if (!(len > 1e-6) || !Number.isFinite(len)) return false;
    const ux = f[3] - f[0];
    const uy = f[4] - f[1];
    const uz = f[5] - f[2];
    const vx = f[6] - f[0];
    const vy = f[7] - f[1];
    const vz = f[8] - f[2];
    const dot = normal[0] * (uy * vz - uz * vy) + normal[1] * (uz * vx - ux * vz) + normal[2] * (ux * vy - uy * vx);
    return dot < 0;
  };
  let reversed = 0;

  if (binary) {
    // Materialise's header colour, when the header starts with it: four bytes after "COLOR="
    const headerColour = head.startsWith("COLOR=") && bytes.length >= 10 ? { r: bytes[6] / 255, g: bytes[7] / 255, b: bytes[8] / 255 } : undefined;
    const byColour = new Map<string, MeshPart>();
    for (let f = 0, at = 84; f < count; f++, at += 50) {
      const face = new Array<number>(9);
      for (let k = 0; k < 9; k++) face[k] = dv.getFloat32(at + 12 + 4 * k, true);
      if (!face.every(Number.isFinite)) {
        skip("NaN facet");
        continue;
      }
      if (!apart(face)) {
        skip("degenerate facet");
        continue;
      }
      if (against([dv.getFloat32(at, true), dv.getFloat32(at + 4, true), dv.getFloat32(at + 8, true)], face)) reversed++;
      // the attribute bytes: bit 15 set makes a VisCAM or SolidView colour of the next fifteen bits
      const attribute = dv.getUint16(at + 48, true);
      const colour = attribute & 0x8000 ? { r: (attribute & 31) / 31, g: ((attribute >> 5) & 31) / 31, b: ((attribute >> 10) & 31) / 31 } : headerColour;
      const key = colour ? `${Math.round(colour.r * 255)},${Math.round(colour.g * 255)},${Math.round(colour.b * 255)}` : "";
      let part = byColour.get(key);
      if (!part) {
        part = { name, faces: [], ...(colour ? { color: colour } : {}) };
        byColour.set(key, part);
      }
      part.faces.push(face);
    }
    if (reversed) warnings.push(`${reversed.toLocaleString("en")} ${reversed === 1 ? "facet has" : "facets have"} a stored normal against its winding; the winding is kept`);
    const parts = [...byColour.values()].filter((p) => p.faces.length > 0);
    if (parts.length > 1) parts.forEach((p, i) => (p.name = `${name} ${i + 1}`));
    return { parts, skipped, ...(warnings.length ? { warnings } : {}) };
  }
  if (!ascii) throw new Error("it isn't an STL file");
  const parts: MeshPart[] = [];
  let part: MeshPart | null = null;
  let loop: number[] | null = null;
  let normal: number[] = [0, 0, 0];
  for (const raw of new TextDecoder().decode(bytes).split(/\r?\n|\r/)) {
    const line = raw.trim();
    const word = line.slice(0, line.search(/\s|$/)).toLowerCase();
    if (word === "solid") {
      part = { name: line.slice(5).trim() || name, faces: [] };
      parts.push(part);
    } else if (word === "facet") {
      const n = line.slice(5).trim().split(/\s+/).slice(1).map(Number);
      normal = n.length >= 3 ? n.slice(0, 3) : [0, 0, 0];
    } else if (word === "outer") loop = [];
    else if (word === "vertex" && loop) {
      const v = line.slice(6).trim().split(/\s+/).map(Number);
      if (v.length >= 3) loop.push(v[0], v[1], v[2]);
    } else if (word === "endloop" && loop) {
      if (!part) {
        part = { name, faces: [] };
        parts.push(part);
      }
      if (loop.length < 9) skip("degenerate facet");
      else if (!loop.every(Number.isFinite)) skip("NaN facet");
      else if (!apart(loop)) skip("degenerate facet");
      else {
        if (against(normal, loop)) reversed++;
        part.faces.push(loop);
      }
      loop = null;
    } else if (word === "endsolid") part = null;
  }
  if (reversed) warnings.push(`${reversed.toLocaleString("en")} ${reversed === 1 ? "facet has" : "facets have"} a stored normal against its winding; the winding is kept`);
  return { parts: parts.filter((p) => p.faces.length > 0), skipped, ...(warnings.length ? { warnings } : {}) };
}
