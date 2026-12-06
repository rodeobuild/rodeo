// OBJ, glTF, 3DS and STL import, the reading side (no DOM). parseObj reads OBJ text, parseGltf a .glb or
// a .gltf whose buffers are inside it, parse3ds a 3D Studio file and parseStl an STL file into
// parts: named lists of flat faces, each a run of x, y, z triples in the file's own units and axes,
// with a colour where the file gives one (an OBJ vertex colour, a glTF material's base colour, a
// 3DS material's diffuse colour). OBJ parts follow its `o` and `g` lines; glTF parts are the meshes
// its scene's nodes place, through their transforms; 3DS parts are its objects, split by material;
// STL parts are its ASCII solids. Lines, points and compressed geometry are left out and counted.
// It reads what export/model3d.ts, export/threeds.ts and export/stl.ts write.

import type { NewShape } from "../core/types.ts";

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
   */
  shapes?: { shape: NewShape; group?: string; tag?: string; color?: { r: number; g: number; b: number }; points?: number; source?: string }[];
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
  "curve or surface": "curves and surfaces",
  "surface without a render mesh": "surfaces without a render mesh",
  "texture image not in PNG or JPEG": "texture images not in PNG or JPEG",
  "texture image the browser couldn't open": "texture images the browser couldn't open",
  "texture image not saved in the file": "texture images not saved in the file",
  "endless guide line": "endless guide lines",
  "3D locus": "3D loci",
  "body without faces": "bodies without faces",
  "unreadable body": "unreadable bodies",
  "macro placement without 3D": "macro placements without 3D",
  "placement of an unknown macro": "placements of unknown macros",
  "macro placement over the triangle limit": "macro placements over the triangle limit",
};

/** "3 lines", "1 curve or surface": a count of a kind `skipped` names. */
export function countOf(kind: string, n: number): string {
  return `${n.toLocaleString("en")} ${n === 1 ? kind : (PLURALS[kind] ?? `${kind}s`)}`;
}


/** OBJ text: `v` vertices and `f` faces, a part for each `o` or `g` that has faces, coloured as its first corner when vertices carry colours. */
export function parseObj(text: string): MeshFile {
  const verts: number[] = [];
  // each vertex's colour, where its line gives one
  const colours: ({ r: number; g: number; b: number } | undefined)[] = [];
  const parts: MeshPart[] = [];
  const skipped: Record<string, number> = {};
  let part: MeshPart | null = null;
  let name = "";
  const skip = (kind: string): void => {
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  };
  // a backslash at a line's end joins it to the next
  const lines = text.replace(/\\\r?\n/g, " ").split(/\r?\n|\r/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line[0] === "#") continue;
    const words = line.split(/\s+/);
    const head = words[0];
    if (head === "v") {
      const [x, y, z, r, g, b] = words.slice(1, 7).map(Number);
      verts.push(x, y, z);
      colours.push(words.length >= 7 && [r, g, b].every(Number.isFinite) ? { r: clamp01(r), g: clamp01(g), b: clamp01(b) } : undefined);
    } else if (head === "o" || head === "g") {
      name = words.slice(1).join(" ");
      part = null;
    } else if (head === "f") {
      const corners: number[] = [];
      let first = -1;
      let ok = true;
      for (const w of words.slice(1)) {
        const i = parseInt(w, 10);
        // 1-based, or back from the latest vertex when negative
        const at = i > 0 ? i - 1 : i < 0 ? verts.length / 3 + i : -1;
        if (!(at >= 0 && at < verts.length / 3)) {
          ok = false;
          break;
        }
        if (first < 0) first = at;
        corners.push(verts[3 * at], verts[3 * at + 1], verts[3 * at + 2]);
      }
      if (!ok || corners.length < 9 || !corners.every(Number.isFinite)) {
        skip("bad face");
        continue;
      }
      if (!part) {
        const color = colours[first];
        part = { name, faces: [], ...(color ? { color } : {}) };
        parts.push(part);
      }
      part.faces.push(corners);
    } else if (head === "l") skip("line");
    else if (head === "p") skip("point");
    else if (head === "curv" || head === "surf") skip("curve or surface");
  }
  return { parts: mergeNamesakes(parts), skipped };
}

/** Parts of one name (a `g` line repeated for the same group) as one. */
function mergeNamesakes(parts: MeshPart[]): MeshPart[] {
  const byName = new Map<string, MeshPart>();
  const out: MeshPart[] = [];
  for (const p of parts) {
    const same = byName.get(p.name);
    if (same) same.faces.push(...p.faces);
    else {
      byName.set(p.name, p);
      out.push(p);
    }
  }
  return out;
}

// ---- glTF ------------------------------------------------------------------------

interface Gltf {
  asset?: { version?: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  meshes?: { name?: string; primitives: GltfPrimitive[] }[];
  cameras?: GltfCamera[];
  accessors?: GltfAccessor[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: Record<string, unknown> }[];
  buffers?: { uri?: string; byteLength: number }[];
  materials?: GltfMaterial[];
  textures?: { name?: string; source?: number; extensions?: { EXT_texture_webp?: { source?: number } } }[];
  images?: { name?: string; uri?: string; mimeType?: string; bufferView?: number }[];
  extensionsRequired?: string[];
}

interface GltfNode {
  name?: string;
  mesh?: number;
  camera?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  extras?: unknown;
  extensions?: { EXT_mesh_gpu_instancing?: { attributes: Record<string, number> } };
}

interface GltfPrimitive {
  attributes: Record<string, number>;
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
  pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: GltfTextureInfo };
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
const TRIANGLES = 4;
const TRIANGLE_STRIP = 5;
const TRIANGLE_FAN = 6;
/** deepest node nesting followed */
const MAX_DEPTH = 64;
/** the extensions a file may require and this reader applies or ignores; any other required one is refused */
const ACCEPTED_REQUIRED = new Set(["KHR_materials_unlit", "KHR_texture_transform", "KHR_mesh_quantization", "EXT_mesh_gpu_instancing"]);
/** compression that changes a buffer view's bytes; a view with one is left out, its bytes not read as values */
const COMPRESSION = ["EXT_meshopt_compression", "KHR_meshopt_compression"];
/** the image types a texture comes in with */
const IMAGE_MIMES: readonly MeshTexture["mime"][] = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"];

/** A .glb, or a .gltf whose buffers are data: URIs. */
export function parseGltf(bytes: Uint8Array): MeshFile {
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
      throw new Error("a buffer is missing");
    }
    const data = dataUri(b.uri);
    if (!data) throw new Error("its geometry is in a separate file; export it as a single .glb");
    return data;
  });

  /** `count` elements of `size` components from a buffer view, at `offset` into it, `stride` apart (0: packed) */
  const readValues = (viewIndex: number, offset: number, componentType: number, count: number, size: number, stride: number, normalized: boolean): number[] => {
    const width = COMPONENT_BYTES[componentType];
    if (!width) throw new Unreadable("unreadable primitive");
    const view = json.bufferViews?.[viewIndex];
    if (!view) throw new Error("an accessor's buffer view is missing");
    const codec = COMPRESSION.find((e) => view.extensions?.[e] !== undefined);
    if (codec) throw new Unreadable(`compressed primitive (${codec})`);
    const buf = buffers[view.buffer];
    if (!buf) throw new Error("a buffer is missing");
    const element = width * size;
    const step = stride || element;
    const base = (view.byteOffset ?? 0) + offset;
    if (count > 0 && base + step * (count - 1) + element > buf.byteLength) throw new Error("an accessor runs past its buffer");
    const d = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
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

  // the textures the parts show, made the first time a part uses one (glTF texture index to MeshTexture index)
  const textures: MeshTexture[] = [];
  const textureMade = new Map<number, number | undefined>();
  const textureOf = (index: number, material: string): number | undefined => {
    if (textureMade.has(index)) return textureMade.get(index);
    const t = json.textures?.[index];
    const source = t?.extensions?.EXT_texture_webp?.source ?? t?.source;
    const image = source !== undefined ? json.images?.[source] : undefined;
    // a data: URI says its type too, for an image that gives no mimeType
    const mime = image?.mimeType ?? (image?.uri ? /^data:([^;,]+)/.exec(image.uri)?.[1] : undefined);
    let made: number | undefined;
    if (!image) warnings.push("a texture has no image");
    else if (!IMAGE_MIMES.includes(mime as MeshTexture["mime"])) warnings.push(`a texture's image is ${mime ?? "of no known type"}, not read`);
    else {
      let data: Uint8Array | null = null;
      if (image.bufferView !== undefined) {
        const view = json.bufferViews?.[image.bufferView];
        const buf = view && buffers[view.buffer];
        if (view && buf) data = buf.slice(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
      } else if (image.uri !== undefined) data = dataUri(image.uri);
      if (!data) warnings.push("a texture's image is in a separate file, not read");
      else {
        textures.push({ name: material || t?.name || image.name || "Texture", image: data, mime: mime as MeshTexture["mime"], size: 1 });
        made = textures.length - 1;
      }
    }
    textureMade.set(index, made);
    return made;
  };

  /** the world matrices a node's mesh is drawn at: its own, or one per instance (EXT_mesh_gpu_instancing) */
  const placementsOf = (node: GltfNode, m: number[]): number[][] => {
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
        skip("unreadable instancing");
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

  const place = (node: GltfNode, parent: number[], depth: number): void => {
    if (depth > MAX_DEPTH) return;
    const m = multiply(parent, localMatrix(node));
    const mesh = node.mesh !== undefined ? json.meshes?.[node.mesh] : undefined;
    const camera = node.camera !== undefined ? json.cameras?.[node.camera] : undefined;
    if (camera) {
      const view = viewOf(camera, node.name || camera.name || "Camera", m);
      if (view) views.push(view);
    }
    if (mesh) {
      const byKey = new Map<string, MeshPart>();
      for (const prim of mesh.primitives ?? []) {
        const mode = prim.mode ?? TRIANGLES;
        if (mode !== TRIANGLES && mode !== TRIANGLE_STRIP && mode !== TRIANGLE_FAN) {
          skip(mode <= 0 ? "point primitive" : "line primitive");
          continue;
        }
        const material = prim.material !== undefined ? json.materials?.[prim.material] : undefined;
        const pbr = material?.pbrMetallicRoughness;
        const info = pbr?.baseColorTexture;
        // the texture's coordinates: the transform's own set when it names one, else the texture's
        const uvSet = info ? (info.extensions?.KHR_texture_transform?.texCoord ?? info.texCoord ?? 0) : undefined;
        let got: { p: number[]; tris: number[]; uv: number[] | null };
        try {
          const pos = prim.attributes.POSITION;
          const acc = pos === undefined ? undefined : json.accessors?.[pos];
          if (pos === undefined || !acc || acc.type !== "VEC3") throw new Unreadable("unreadable primitive");
          // a Draco primitive's accessors have no bytes of their own: those bytes are compressed, so none is made up as zeros
          const draco = prim.extensions?.KHR_draco_mesh_compression !== undefined;
          if (draco && (acc.bufferView === undefined || (prim.indices !== undefined && json.accessors?.[prim.indices]?.bufferView === undefined))) throw new Unreadable("compressed primitive (KHR_draco_mesh_compression)");
          const p = read(pos, 3);
          const idx = prim.indices !== undefined ? read(prim.indices, 1) : Array.from({ length: p.length / 3 }, (_, i) => i);
          const tris: number[] = [];
          if (mode === TRIANGLES) for (let i = 0; i + 2 < idx.length; i += 3) tris.push(idx[i], idx[i + 1], idx[i + 2]);
          else if (mode === TRIANGLE_STRIP) for (let i = 0; i + 2 < idx.length; i++) tris.push(...(i % 2 ? [idx[i + 1], idx[i], idx[i + 2]] : [idx[i], idx[i + 1], idx[i + 2]]));
          else for (let i = 1; i + 1 < idx.length; i++) tris.push(idx[0], idx[i], idx[i + 1]);
          const uvAttr = uvSet !== undefined ? prim.attributes[`TEXCOORD_${uvSet}`] : undefined;
          const uvAcc = uvAttr === undefined ? undefined : json.accessors?.[uvAttr];
          const uv = uvAttr !== undefined && uvAcc?.type === "VEC2" ? read(uvAttr, 2) : null;
          got = { p, tris, uv };
        } catch (e) {
          if (e instanceof Unreadable) {
            skip(e.kind);
            continue;
          }
          throw e;
        }
        const { p, tris, uv } = got;
        // a texture needs its coordinates; without them the primitive is drawn plain, and that is said
        if (info && !uv) warnings.push("a textured primitive has no texture coordinates, so it is drawn plain");
        const texture = info && uv ? textureOf(info.index, material?.name ?? "") : undefined;
        const transform = info?.extensions?.KHR_texture_transform;
        // a material's base colour is linear light (glTF); the drawing's colours are sRGB, as the other formats' are
        const factor = pbr?.baseColorFactor;
        const color = factor && factor.length >= 3 ? { r: srgb(factor[0]), g: srgb(factor[1]), b: srgb(factor[2]) } : undefined;
        // only a see-through (BLEND) or cut-out (MASK) material takes its alpha; OPAQUE ignores it
        const see = material?.alphaMode === "BLEND" || material?.alphaMode === "MASK";
        const alpha = factor && factor.length >= 4 ? clamp01(factor[3]) : 1;
        const opacity = see && alpha < 1 ? alpha : undefined;
        const key = `${color ? `${color.r},${color.g},${color.b}` : ""}|${texture ?? ""}|${opacity ?? ""}`;
        let part = byKey.get(key);
        if (!part) {
          part = {
            name: node.name || mesh.name || "",
            faces: [],
            ...(color ? { color } : {}),
            ...(opacity !== undefined ? { opacity } : {}),
            ...(texture !== undefined ? { texture, uvs: [] } : {}),
            ...(node.extras !== undefined ? { extras: node.extras } : {}),
          };
          byKey.set(key, part);
        }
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
        for (const w of placementsOf(node, m)) {
          // a mirroring transform turns the faces over, so their corners go the other way round
          const flip = determinant(w) < 0;
          const corner = (i: number): number[] => {
            const [x, y, z] = [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
            return [w[0] * x + w[4] * y + w[8] * z + w[12], w[1] * x + w[5] * y + w[9] * z + w[13], w[2] * x + w[6] * y + w[10] * z + w[14]];
          };
          for (let t = 0; t + 2 < tris.length; t += 3) {
            const [a, b, c] = flip ? [tris[t], tris[t + 2], tris[t + 1]] : [tris[t], tris[t + 1], tris[t + 2]];
            if (a === b || b === c || a === c || Math.max(a, b, c) >= p.length / 3) continue;
            part.faces.push([...corner(a), ...corner(b), ...corner(c)]);
            if (part.uvs) part.uvs.push([...uvAt(a), ...uvAt(b), ...uvAt(c)]);
          }
        }
      }
      for (const part of byKey.values()) if (part.faces.length) parts.push(part);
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
  for (const i of roots) {
    const node = json.nodes?.[i];
    if (node) place(node, IDENTITY, 0);
  }
  return {
    parts,
    skipped,
    ...(textures.length ? { textures } : {}),
    ...(views.length ? { views: { named: views, model: [] } } : {}),
    ...(warnings.length ? { warnings: [...new Set(warnings)] } : {}),
  };
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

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

// ---- 3DS ----------------------------------------------------------------------------

const MAIN = 0x4d4d;
const EDITOR = 0x3d3d;
const MATERIAL = 0xafff;
const MAT_NAME = 0xa000;
const MAT_DIFFUSE = 0xa020;
const COLOR_F = 0x0010;
const COLOR_24 = 0x0011;
const COLOR_24_GAMMA = 0x0012;
const COLOR_F_GAMMA = 0x0013;
const OBJECT = 0x4000;
const TRIMESH = 0x4100;
const VERTICES = 0x4110;
const FACES = 0x4120;
const FACE_MATERIAL = 0x4130;

/** A 3D Studio file: each object's triangle mesh (its vertices are already placed), a part per material it uses. */
export function parse3ds(bytes: Uint8Array): MeshFile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 6 || dv.getUint16(0, true) !== MAIN) throw new Error("it isn't a 3DS file");
  /** the chunks from `start` to `end`: id, where the body starts and where the chunk ends */
  const chunks = (start: number, end: number): { id: number; body: number; end: number }[] => {
    const out: { id: number; body: number; end: number }[] = [];
    let at = start;
    while (at + 6 <= end) {
      const id = dv.getUint16(at, true);
      const length = dv.getUint32(at + 2, true);
      if (length < 6 || at + length > end) break;
      out.push({ id, body: at + 6, end: at + length });
      at += length;
    }
    return out;
  };
  const cstring = (at: number, end: number): { text: string; next: number } => {
    let z = at;
    while (z < end && bytes[z] !== 0) z++;
    return { text: new TextDecoder("latin1").decode(bytes.subarray(at, z)), next: Math.min(z + 1, end) };
  };
  const top = chunks(0, Math.min(bytes.length, dv.getUint32(2, true)))[0];
  if (!top) throw new Error("it isn't a 3DS file");
  const editor = chunks(top.body, top.end).find((c) => c.id === EDITOR);
  const parts: MeshPart[] = [];
  const skipped: Record<string, number> = {};
  if (!editor) return { parts, skipped };

  const colours = new Map<string, { r: number; g: number; b: number }>();
  const inEditor = chunks(editor.body, editor.end);
  for (const m of inEditor.filter((c) => c.id === MATERIAL)) {
    let name = "";
    let colour: { r: number; g: number; b: number } | undefined;
    for (const c of chunks(m.body, m.end)) {
      if (c.id === MAT_NAME) name = cstring(c.body, c.end).text;
      else if (c.id === MAT_DIFFUSE) {
        for (const v of chunks(c.body, c.end)) {
          if ((v.id === COLOR_24 || v.id === COLOR_24_GAMMA) && v.end - v.body >= 3 && !colour) colour = { r: bytes[v.body] / 255, g: bytes[v.body + 1] / 255, b: bytes[v.body + 2] / 255 };
          else if ((v.id === COLOR_F || v.id === COLOR_F_GAMMA) && v.end - v.body >= 12 && !colour) {
            colour = { r: clamp01(dv.getFloat32(v.body, true)), g: clamp01(dv.getFloat32(v.body + 4, true)), b: clamp01(dv.getFloat32(v.body + 8, true)) };
          }
        }
      }
    }
    if (colour) colours.set(name, colour);
  }

  for (const o of inEditor.filter((c) => c.id === OBJECT)) {
    const { text: name, next } = cstring(o.body, o.end);
    for (const mesh of chunks(next, o.end).filter((c) => c.id === TRIMESH)) {
      const inMesh = chunks(mesh.body, mesh.end);
      const vc = inMesh.find((c) => c.id === VERTICES);
      const fc = inMesh.find((c) => c.id === FACES);
      if (!vc || !fc || vc.end - vc.body < 2 || fc.end - fc.body < 2) continue;
      const nv = Math.min(dv.getUint16(vc.body, true), Math.floor((vc.end - vc.body - 2) / 12));
      const p = new Float64Array(3 * nv);
      for (let i = 0; i < 3 * nv; i++) p[i] = dv.getFloat32(vc.body + 2 + 4 * i, true);
      const nf = Math.min(dv.getUint16(fc.body, true), Math.floor((fc.end - fc.body - 2) / 8));
      // each face's material, where a material group names it
      const material = new Array<string | undefined>(nf);
      for (const g of chunks(fc.body + 2 + 8 * nf, fc.end).filter((c) => c.id === FACE_MATERIAL)) {
        const { text, next: at } = cstring(g.body, g.end);
        if (at + 2 > g.end) continue;
        const n = Math.min(dv.getUint16(at, true), Math.floor((g.end - at - 2) / 2));
        for (let k = 0; k < n; k++) {
          const f = dv.getUint16(at + 2 + 2 * k, true);
          if (f < nf) material[f] = text;
        }
      }
      const byMaterial = new Map<string, MeshPart>();
      for (let f = 0; f < nf; f++) {
        const at = fc.body + 2 + 8 * f;
        const [a, b, c] = [dv.getUint16(at, true), dv.getUint16(at + 2, true), dv.getUint16(at + 4, true)];
        if (a >= nv || b >= nv || c >= nv || a === b || b === c || a === c) {
          skipped["bad face"] = (skipped["bad face"] ?? 0) + 1;
          continue;
        }
        const key = material[f] ?? "";
        let part = byMaterial.get(key);
        if (!part) {
          const color = colours.get(key);
          part = { name, faces: [], ...(color ? { color } : {}) };
          byMaterial.set(key, part);
        }
        part.faces.push([p[3 * a], p[3 * a + 1], p[3 * a + 2], p[3 * b], p[3 * b + 1], p[3 * b + 2], p[3 * c], p[3 * c + 1], p[3 * c + 2]]);
      }
      parts.push(...byMaterial.values());
    }
  }
  return { parts, skipped };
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
 * per ASCII solid, the whole of a binary file one part, named after `name`. STL has no units or
 * colours; corners that meet make a "bad face", left out.
 */
export function parseStl(bytes: Uint8Array, name: string): MeshFile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length >= 84 ? dv.getUint32(80, true) : -1;
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 512)));
  const ascii = /^\s*solid\b/i.test(head) && /\bfacet\b|\bendsolid\b/i.test(new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 4096))));
  // binary when the count fits the length (some binary writers begin their header "solid" too)
  const binary = count >= 0 && 84 + 50 * count === bytes.length ? true : ascii ? false : count >= 0 && 84 + 50 * count <= bytes.length;
  const skipped: Record<string, number> = {};
  const bad = (): void => void (skipped["bad face"] = (skipped["bad face"] ?? 0) + 1);
  if (binary) {
    const part: MeshPart = { name, faces: [] };
    for (let f = 0, at = 84 + 12; f < count; f++, at += 50) {
      const face = new Array<number>(9);
      for (let k = 0; k < 9; k++) face[k] = dv.getFloat32(at + 4 * k, true);
      if (face.every(Number.isFinite) && apart(face)) part.faces.push(face);
      else bad();
    }
    return { parts: part.faces.length ? [part] : [], skipped };
  }
  if (!ascii) throw new Error("it isn't an STL file");
  const parts: MeshPart[] = [];
  let part: MeshPart | null = null;
  let loop: number[] | null = null;
  for (const raw of new TextDecoder().decode(bytes).split(/\r?\n|\r/)) {
    const line = raw.trim();
    const word = line.slice(0, line.search(/\s|$/)).toLowerCase();
    if (word === "solid") {
      part = { name: line.slice(5).trim() || name, faces: [] };
      parts.push(part);
    } else if (word === "outer") loop = [];
    else if (word === "vertex" && loop) {
      const v = line.slice(6).trim().split(/\s+/).map(Number);
      if (v.length >= 3) loop.push(v[0], v[1], v[2]);
    } else if (word === "endloop" && loop) {
      if (!part) {
        part = { name, faces: [] };
        parts.push(part);
      }
      if (loop.length >= 9 && loop.every(Number.isFinite) && apart(loop)) {
        part.faces.push(loop);
      } else bad();
      loop = null;
    } else if (word === "endsolid") part = null;
  }
  return { parts: parts.filter((p) => p.faces.length > 0), skipped };
}
