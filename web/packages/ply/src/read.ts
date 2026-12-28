// PLY, the polygon file format Blender, MeshLab, CloudCompare and 3D scanners write, the reading side
// (no DOM). parsePly reads an ASCII or binary (little or big endian) version 1.0 file into parts, each
// a run of x, y, z triples in the file's own units and axes. Where its faces or vertices carry red,
// green and blue, the faces are split into parts by colour (a face's own, else its first corner's; at
// most 16 parts, each coloured with the mean of its faces), and an alpha makes a part see-through.
// Texture coordinates (a vertex's s and t, u and v, or a face's texcoord list) map the picture a
// `comment TextureFile` line names onto the faces when that picture comes with the file. An `edge`
// element comes in as lines. A file of vertices and nothing else (a point cloud) comes in as one point cloud
// with its vertices' colours, 1 in n past CLOUD_POINTS_MAX. Normals are read past: a part keeps no normals, and is shaded from its faces. Other elements are counted. PLY
// keeps no units or up axis, so the file has no frame. It reads what write.ts writes.

import { baseKey, cloudStride, decodeLatin1, type MeshCloud, type MeshLine, type MeshModel, type MeshPart, type MeshTexture, flatPart } from "@rodeo.build/format";
import { pictureOf } from "@rodeo.build/codecs";

/** Most parts a file's faces are split into by colour; the faces of the rest join the nearest part. */
const MAX_COLOUR_PARTS = 16;
/** Steps per colour channel when grouping faces by colour: 4 × 4 × 4 cells. */
const COLOUR_STEPS = 4;
/** How much of the file is searched for the end of its header. */
const HEADER_LIMIT = 1 << 20;
/** A vertex property's slot: x, y, z, then red, green and blue (r, g and b too), alpha, and the texture's u and v. */
const SLOT = new Map<string, number>([
  ["x", 0],
  ["y", 1],
  ["z", 2],
  ["red", 3],
  ["r", 3],
  ["diffuse_red", 3],
  ["green", 4],
  ["g", 4],
  ["diffuse_green", 4],
  ["blue", 5],
  ["b", 5],
  ["diffuse_blue", 5],
  ["alpha", 6],
  ["a", 6],
  ["s", 7],
  ["u", 7],
  ["texture_u", 7],
  ["texture_s", 7],
  ["t", 8],
  ["v", 8],
  ["texture_v", 8],
  ["texture_t", 8],
]);
/** A face or edge property's slot: red, green, blue and alpha. */
const COLOUR_SLOT = new Map<string, number>([
  ["red", 0],
  ["r", 0],
  ["green", 1],
  ["g", 1],
  ["blue", 2],
  ["b", 2],
  ["alpha", 3],
  ["a", 3],
]);
/** The names a face's texture coordinate list may have: u, v at each corner in turn. */
const TEXCOORD_LISTS = new Set(["texcoord", "texture_coordinates"]);
/** The names a face element's index list may have. */
const INDEX_LISTS = new Set(["vertex_indices", "vertex_index"]);

/**
 * A PLY scalar: its size in bytes, the value a colour channel of it has at full (1 for a float, so its
 * colours run 0..1; 255 for a byte; 65535 for an unsigned short) and how a binary body holds it.
 */
interface Scalar {
  size: number;
  float: boolean;
  full: number;
  get: (dv: DataView, at: number, little: boolean) => number;
}

const INT8: Scalar = { size: 1, float: false, full: 127, get: (dv, at) => dv.getInt8(at) };
const UINT8: Scalar = { size: 1, float: false, full: 255, get: (dv, at) => dv.getUint8(at) };
const INT16: Scalar = { size: 2, float: false, full: 255, get: (dv, at, little) => dv.getInt16(at, little) };
const UINT16: Scalar = { size: 2, float: false, full: 65535, get: (dv, at, little) => dv.getUint16(at, little) };
const INT32: Scalar = { size: 4, float: false, full: 255, get: (dv, at, little) => dv.getInt32(at, little) };
const UINT32: Scalar = { size: 4, float: false, full: 255, get: (dv, at, little) => dv.getUint32(at, little) };
const FLOAT32: Scalar = { size: 4, float: true, full: 1, get: (dv, at, little) => dv.getFloat32(at, little) };
const FLOAT64: Scalar = { size: 8, float: true, full: 1, get: (dv, at, little) => dv.getFloat64(at, little) };

/** PLY's type names, with their aliases. */
const TYPES = new Map<string, Scalar>([
  ["char", INT8],
  ["int8", INT8],
  ["uchar", UINT8],
  ["uint8", UINT8],
  ["short", INT16],
  ["int16", INT16],
  ["ushort", UINT16],
  ["uint16", UINT16],
  ["int", INT32],
  ["int32", INT32],
  ["uint", UINT32],
  ["uint32", UINT32],
  ["float", FLOAT32],
  ["float32", FLOAT32],
  ["double", FLOAT64],
  ["float64", FLOAT64],
]);

/** A property: a scalar, or a list (its `count` type says how many items, `type` what each is). */
interface Prop {
  name: string;
  type: Scalar;
  count?: Scalar;
}

interface Element {
  name: string;
  count: number;
  props: Prop[];
}

interface Header {
  /** "ascii", or "little" or "big" for binary */
  format: "ascii" | "little" | "big";
  elements: Element[];
  /** where the body starts, in bytes */
  body: number;
  /** the picture a `comment TextureFile` line names (MeshLab's and others'), as written */
  texture?: string;
}

/** The values of the body, read in turn: each one's type decides how many bytes it takes. */
interface Values {
  next(t: Scalar): number;
  /** an ASCII body only: whether the rest of the current line holds no more values (a list missing from its line) */
  lineEnds?(): boolean;
}

/** The vertex positions (x, y, z per vertex) and, where the vertices have them, their 0..1 red, green and blue, alpha, and texture u and v. */
interface Positions {
  count: number;
  xyz: Float64Array;
  rgb: Float64Array | null;
  alpha: Float64Array | null;
  uv: Float64Array | null;
  /** the intensity as the file gives it (its own units), when the vertices have one and no colours; `intensityFull` is its scalar's full value */
  intensity: Float64Array | null;
  intensityFull: number;
  /** the vertices have no z property: z is 0 (a file of x and y alone) */
  noZ: boolean;
  /** vertices whose list was missing from their line (an ASCII body): taken as empty lists */
  emptyLists: number;
}

/** The vertex properties a point cloud's intensity is read from, in the order a file names them. */
const INTENSITY_PROPS = new Set(["intensity", "scalar_Intensity", "reflectance"]);

/** A face as read: its corners' vertex indices, and its own colour, alpha and texture coordinates where it has them. */
interface Poly {
  corners: number[];
  rgb?: number[];
  alpha?: number;
  /** u, v at each corner */
  uv?: number[];
}


function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** The header: the format and the elements with their properties; comment and obj_info lines are ignored. Throws when it is not a PLY file it can read. */
function readHeader(bytes: Uint8Array): Header {
  const text = decodeLatin1(bytes.subarray(0, Math.min(bytes.length, HEADER_LIMIT)));
  if (!/^ply[ \t]*\r?\n/.test(text)) throw new Error("it isn't a PLY file");
  const end = /^end_header[ \t\r]*\n/m.exec(text);
  if (!end) throw new Error("it has no end_header line");
  let format: Header["format"] | undefined;
  let texture: string | undefined;
  const elements: Element[] = [];
  for (const line of text.slice(0, end.index).split(/\r?\n/).slice(1)) {
    const w = line.trim().split(/\s+/);
    const named = /^comment\s+texturefile\s+(.+?)\s*$/i.exec(line.trim());
    if (named) texture ??= named[1];
    if (w[0] === "format") {
      if (Number(w[2]) !== 1) throw new Error(`it is PLY version ${w[2] ?? ""}; only 1.0 is read`);
      format = w[1] === "ascii" ? "ascii" : w[1] === "binary_little_endian" ? "little" : w[1] === "binary_big_endian" ? "big" : undefined;
      if (!format) throw new Error(`it has an unknown format, "${w[1] ?? ""}"`);
    } else if (w[0] === "element") {
      const count = Number(w[2]);
      if (!w[1] || !Number.isInteger(count) || count < 0) throw new Error(`it has a bad element line, "${line.trim()}"`);
      elements.push({ name: w[1], count, props: [] });
    } else if (w[0] === "property") {
      const el = elements[elements.length - 1];
      if (!el) throw new Error("it has a property before any element");
      if (w[1] === "list") {
        const count = TYPES.get(w[2] ?? "");
        const type = TYPES.get(w[3] ?? "");
        if (!count || !type || !w[4]) throw new Error(`it has an unknown list property, "${line.trim()}"`);
        el.props.push({ name: w[4], type, count });
      } else {
        const type = TYPES.get(w[1] ?? "");
        if (!type || !w[2]) throw new Error(`it has an unknown property, "${line.trim()}"`);
        el.props.push({ name: w[2], type });
      }
    }
  }
  if (!format) throw new Error("it has no format line");
  return { format, elements, body: end.index + end[0].length, ...(texture ? { texture } : {}) };
}

/** A binary body from byte `start`, read with the given byte order. */
function binaryValues(bytes: Uint8Array, start: number, little: boolean): Values {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = start;
  return {
    next(t) {
      if (at + t.size > bytes.length) throw new Error("it ends before all its values");
      const v = t.get(dv, at, little);
      at += t.size;
      return v;
    },
  };
}

/** An ASCII body: numbers separated by any white space, read in turn. */
function asciiValues(text: string): Values {
  const token = /\S+/g;
  return {
    next() {
      const m = token.exec(text);
      if (!m) throw new Error("it ends before all its values");
      const v = Number(m[0]);
      if (Number.isNaN(v)) throw new Error(`it has a value that isn't a number, "${m[0]}"`);
      return v;
    },
    lineEnds() {
      let i = token.lastIndex;
      while (i < text.length && (text[i] === " " || text[i] === "\t" || text[i] === "\r")) i++;
      return i >= text.length || text[i] === "\n";
    },
  };
}

/** A list's length, read from its count type: a whole number, not negative. */
function listLength(values: Values, count: Scalar): number {
  const n = values.next(count);
  if (!Number.isInteger(n) || n < 0) throw new Error("it has a list with a bad length");
  return n;
}

/** Reads past one property of an item: a scalar, or a list and its items. */
function skipProp(prop: Prop, values: Values): void {
  if (!prop.count) {
    values.next(prop.type);
    return;
  }
  const n = listLength(values, prop.count);
  for (let k = 0; k < n; k++) values.next(prop.type);
}

/**
 * The vertex element: positions; colours only when it has red, green and blue; alpha and texture u and v when it has them.
 * Every vertex takes at least a byte of the file, so the arrays are made no longer than the file (`size`): a count past
 * the data is refused where the values run out, before the arrays would be full, and never allocated first.
 */
function readVertices(el: Element, values: Values, size: number): Positions {
  const slot = el.props.map((p) => (p.count ? -1 : (SLOT.get(p.name) ?? -1)));
  for (const s of [0, 1]) if (!slot.includes(s)) throw new Error("it has no x, y and z vertex positions");
  // a file of x and y alone (no z property) is read at z 0, as assimp reads it
  const noZ = !slot.includes(2);
  let emptyLists = 0;
  const coloured = [3, 4, 5].every((s) => slot.includes(s));
  const n = Math.min(el.count, size);
  const xyz = new Float64Array(3 * n);
  const rgb = coloured ? new Float64Array(3 * n) : null;
  const alpha = slot.includes(6) ? new Float64Array(n) : null;
  const uv = slot.includes(7) && slot.includes(8) ? new Float64Array(2 * n) : null;
  // an intensity is kept only where the vertices have no colours (a coloured cloud shows its colours)
  const iProp = coloured ? -1 : el.props.findIndex((p) => !p.count && INTENSITY_PROPS.has(p.name));
  const intensity = iProp >= 0 ? new Float64Array(n) : null;
  for (let i = 0; i < el.count; i++) {
    for (let p = 0; p < el.props.length; p++) {
      const prop = el.props[p];
      const s = slot[p];
      if (intensity && p === iProp) {
        intensity[i] = values.next(prop.type);
        continue;
      }
      if (prop.count && values.lineEnds && values.lineEnds()) {
        // a list the line does not hold (a Blender 2.77 export's vertex list, issue #4866): an empty list
        emptyLists++;
        continue;
      }
      if (prop.count || s < 0) {
        skipProp(prop, values);
        continue;
      }
      const v = values.next(prop.type);
      if (s < 3) xyz[3 * i + s] = v;
      else if (s < 6) {
        if (rgb) rgb[3 * i + s - 3] = clamp01(v / prop.type.full);
      } else if (s === 6) {
        if (alpha) alpha[i] = clamp01(v / prop.type.full);
      } else if (uv) uv[2 * i + s - 7] = v;
    }
  }
  return { count: el.count, xyz, rgb, alpha, uv, intensity, intensityFull: iProp >= 0 ? el.props[iProp].type.full : 1, noZ, emptyLists };
}

/**
 * The face element: each face's index list as read (checked later), with the face's own red, green
 * and blue when it has all three, its alpha, and its texture coordinate list; the other properties
 * are read past.
 */
function readFaces(el: Element, values: Values, index: number, polys: Poly[]): void {
  const colour = el.props.map((p) => (p.count ? -1 : (COLOUR_SLOT.get(p.name) ?? -1)));
  const coloured = [0, 1, 2].every((s) => colour.includes(s));
  const texcoord = el.props.findIndex((p) => p.count !== undefined && TEXCOORD_LISTS.has(p.name));
  for (let i = 0; i < el.count; i++) {
    const poly: Poly = { corners: [] };
    const rgb = [0, 0, 0];
    for (let p = 0; p < el.props.length; p++) {
      const prop = el.props[p];
      if (p === index && prop.count) {
        const n = listLength(values, prop.count);
        for (let k = 0; k < n; k++) poly.corners.push(values.next(prop.type));
      } else if (p === texcoord && prop.count) {
        const n = listLength(values, prop.count);
        const uv: number[] = [];
        for (let k = 0; k < n; k++) uv.push(values.next(prop.type));
        poly.uv = uv;
      } else if (!prop.count && colour[p] >= 0) {
        const v = clamp01(values.next(prop.type) / prop.type.full);
        if (colour[p] === 3) poly.alpha = v;
        else rgb[colour[p]] = v;
      } else skipProp(prop, values);
    }
    if (coloured) poly.rgb = rgb;
    polys.push(poly);
  }
}

/** The edge element: each edge's two vertex indices (`vertex1` and `vertex2`), as read (checked later). */
function readEdges(el: Element, values: Values, edges: number[][]): void {
  const a = el.props.findIndex((p) => !p.count && p.name === "vertex1");
  const b = el.props.findIndex((p) => !p.count && p.name === "vertex2");
  for (let i = 0; i < el.count; i++) {
    const ends = [-1, -1];
    for (let p = 0; p < el.props.length; p++) {
      const prop = el.props[p];
      if (prop.count || (p !== a && p !== b)) skipProp(prop, values);
      else ends[p === a ? 0 : 1] = values.next(prop.type);
    }
    edges.push(ends);
  }
}

/** Whether an element is the edge list: named `edge`, with `vertex1` and `vertex2`. */
function isEdges(el: Element): boolean {
  return el.name === "edge" && el.props.some((p) => p.name === "vertex1") && el.props.some((p) => p.name === "vertex2");
}

/** The position of a face element's vertex index list among its properties, or -1 when it has none. */
function indexOf(el: Element): number {
  return el.props.findIndex((p) => p.count !== undefined && INDEX_LISTS.has(p.name));
}

/** A face's corners as x, y, z triples, from its vertex indices. */
function corners(f: number[], xyz: Float64Array): number[] {
  return f.flatMap((v) => [xyz[3 * v], xyz[3 * v + 1], xyz[3 * v + 2]]);
}

/** A face read and checked: its corners and its colour (0..1 red, green, blue and alpha), when the file gives one. */
interface Face {
  corners: number[];
  rgba?: number[];
}

function dist2(a: number[], b: number[]): number {
  return a.reduce((s, v, k) => s + (v - b[k]) ** 2, 0);
}

/**
 * The faces in parts by colour. Each colour falls in a cell of a 4 × 4 × 4 grid; the 16 fullest cells
 * are parts, and the faces of any other cell join the part whose mean colour is nearest. Each part
 * takes the mean colour of its faces, and their mean alpha as its opacity when that is under 1. Parts
 * are numbered in the order their first faces come, "name 1", "name 2"…; one part keeps `name` alone.
 */
function byColour(name: string, faces: readonly Face[], xyz: Float64Array): MeshPart[] {
  const colours = faces.map((f) => f.rgba ?? [0.5, 0.5, 0.5, 1]);
  const cellOf = colours.map((c) => c.slice(0, 3).reduce((key, v) => key * COLOUR_STEPS + Math.min(COLOUR_STEPS - 1, Math.floor(v * COLOUR_STEPS)), 0));
  const cells = new Map<number, { n: number; sum: number[] }>();
  for (let i = 0; i < faces.length; i++) {
    const cell = cells.get(cellOf[i]) ?? { n: 0, sum: [0, 0, 0, 0] };
    cells.set(cellOf[i], cell);
    cell.n++;
    for (let k = 0; k < 4; k++) cell.sum[k] += colours[i][k];
  }
  const mean = (c: { n: number; sum: number[] }): number[] => c.sum.slice(0, 3).map((s) => s / c.n);
  const ranked = [...cells].sort((a, b) => b[1].n - a[1].n || a[0] - b[0]);
  const kept = ranked.slice(0, MAX_COLOUR_PARTS).map(([key, c]) => ({ key, mean: mean(c) }));
  const partOf = new Map<number, number>();
  kept.forEach((k, i) => partOf.set(k.key, i));
  for (const [key, c] of ranked.slice(MAX_COLOUR_PARTS)) {
    const m = mean(c);
    let best = 0;
    for (let i = 1; i < kept.length; i++) if (dist2(kept[i].mean, m) < dist2(kept[best].mean, m)) best = i;
    partOf.set(key, best);
  }
  // numbered in the order their first faces come
  const order = new Map<number, number>();
  const groups: { faces: number[][]; sum: number[] }[] = [];
  for (let i = 0; i < faces.length; i++) {
    const p = partOf.get(cellOf[i])!;
    let id = order.get(p);
    if (id === undefined) {
      id = groups.length;
      order.set(p, id);
      groups.push({ faces: [], sum: [0, 0, 0, 0] });
    }
    const g = groups[id];
    g.faces.push(corners(faces[i].corners, xyz));
    for (let k = 0; k < 4; k++) g.sum[k] += colours[i][k];
  }
  const named = groups.length > 1;
  return groups.map((g, i) => {
    const n = g.faces.length;
    const opacity = g.sum[3] / n;
    return flatPart({
      name: named ? `${name} ${i + 1}` : name,
      faces: g.faces,
      color: { r: g.sum[0] / n, g: g.sum[1] / n, b: g.sum[2] / n },
      ...(opacity < 0.999 ? { opacity: Math.max(0, opacity) } : {}),
    });
  });
}

/**
 * A PLY file's faces: one part named `name`, or, where its faces or vertices carry colours, parts by
 * colour (see byColour); with texture coordinates and the picture its `comment TextureFile` names
 * among `files` (by base name, any case), its faces in one part showing that picture. An `edge`
 * element comes in as lines, and a file of vertices alone (a point cloud) as one point cloud; either puts
 * the model in a tree. Faces with fewer than three corners, a corner that is not a vertex, or a
 * repeated corner are left out as "bad face", and edges likewise as "bad edge". Throws when the file
 * is not one it can read.
 */
export function parsePly(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const { format, elements, body, texture } = readHeader(bytes);
  const values =
    format === "ascii" ? asciiValues(new TextDecoder().decode(bytes.subarray(body))) : binaryValues(bytes, body, format === "little");
  const vertexEl = elements.find((e) => e.name === "vertex");
  // the first face element with an index list, and where that list is among its properties (the vertex element's own list is not a face's)
  const faceEl = elements.find((e) => e !== vertexEl && indexOf(e) >= 0);
  const edgeEl = elements.find(isEdges);
  // keyed by the file's element names, so counted in a Map: a name like __proto__ or constructor is a kind of its own
  const counts = new Map<string, number>();
  const warnings: string[] = [];
  const polys: Poly[] = [];
  const edgeList: number[][] = [];
  let vertices: Positions | null = null;
  for (const el of elements) {
    if (el === vertexEl) {
      vertices = readVertices(el, values, bytes.length);
      if (vertices.noZ) warnings.push("the vertices have no z: it is taken as 0");
      if (vertices.emptyLists) warnings.push(`${vertices.emptyLists.toLocaleString("en")} vertex ${vertices.emptyLists === 1 ? "list is" : "lists are"} missing from ${vertices.emptyLists === 1 ? "its" : "their"} line: taken as empty`);
    }
    else if (el === faceEl) readFaces(el, values, indexOf(el), polys);
    else if (el === edgeEl) readEdges(el, values, edgeList);
    else {
      // an element with no properties has nothing to read, however many items it counts: no loop over them
      if (el.props.length) for (let i = 0; i < el.count; i++) for (const prop of el.props) skipProp(prop, values);
      if (el.count) counts.set(el.name, el.count);
    }
  }
  if (!vertices) throw new Error("it has no vertices");
  const { count: nv, xyz, rgb, alpha, uv, intensity, intensityFull } = vertices;
  const usable = (v: number): boolean =>
    Number.isInteger(v) && v >= 0 && v < nv && Number.isFinite(xyz[3 * v]) && Number.isFinite(xyz[3 * v + 1]) && Number.isFinite(xyz[3 * v + 2]);

  // the faces, with a colour each: the face's own, else its first corner's
  const faces: Face[] = [];
  const faceUvs: (number[] | null)[] = [];
  let coloured = false;
  let bad = 0;
  for (const f of polys) {
    const c = f.corners;
    if (!(c.length >= 3 && new Set(c).size === c.length && c.every(usable))) {
      bad++;
      continue;
    }
    const first = c[0];
    const rgbOf = f.rgb ?? (rgb ? [rgb[3 * first], rgb[3 * first + 1], rgb[3 * first + 2]] : null);
    const a = f.alpha ?? (alpha ? alpha[first] : 1);
    if (rgbOf || a < 1) coloured = true;
    faces.push({ corners: c, ...(rgbOf || a < 1 ? { rgba: [...(rgbOf ?? [0.5, 0.5, 0.5]), a] } : {}) });
    // a face's own texcoord list (u, v a corner) wins over its vertices' u and v
    faceUvs.push(f.uv && f.uv.length >= 2 * c.length ? f.uv.slice(0, 2 * c.length) : uv ? c.flatMap((v) => [uv[2 * v], uv[2 * v + 1]]) : null);
  }
  if (bad) counts.set("bad face", bad);

  // the picture the texture coordinates map, when it came with the file
  const textures: MeshTexture[] = [];
  const mapped = faceUvs.length > 0 && faceUvs.every((u) => u !== null && u.every(Number.isFinite));
  if (mapped && texture) {
    const image = files?.get(baseKey(texture)) ?? [...(files ?? [])].find(([k]) => baseKey(k) === baseKey(texture))?.[1];
    const pic = image ? pictureOf(image, texture) : null;
    if (pic) textures.push({ name: texture.replace(/\.[^.]+$/, ""), image: pic.image, mime: pic.mime, size: 1 });
    else warnings.push(image ? `${texture} is not a PNG, JPEG, GIF, WebP, BMP or TGA picture, so the faces are untextured` : `pick ${texture} with the .ply for its texture`);
  }

  let parts: MeshPart[];
  if (textures.length) {
    parts = [flatPart({ name, faces: faces.map((f) => corners(f.corners, xyz)), texture: 0, uvs: faceUvs as number[][] })];
  } else if (coloured) parts = byColour(name, faces, xyz);
  else parts = faces.length ? [flatPart({ name, faces: faces.map((f) => corners(f.corners, xyz)) })] : [];

  // edges as lines
  const lines: MeshLine[] = [];
  let badEdges = 0;
  for (const [a, b] of edgeList) {
    if (a !== b && usable(a) && usable(b)) lines.push({ points: [...corners([a, b], xyz)], closed: false });
    else badEdges++;
  }
  if (badEdges) counts.set("bad edge", badEdges);
  const skipped: Record<string, number> = Object.fromEntries(counts);

  // vertices and nothing else: a point cloud, one object of its points with their colours
  const clouds: MeshCloud[] = [];
  if (!faceEl?.count && !edgeEl?.count && nv) {
    const stride = cloudStride(nv);
    if (stride > 1) warnings.push(`kept 1 in ${stride} of the ${nv.toLocaleString("en")} points`);
    let kept = 0;
    for (let i = 0; i < nv; i += stride) if (usable(i)) kept++;
    if (kept) {
      const at = new Float64Array(kept * 3);
      const colours = rgb ? new Uint8Array(kept * 3) : undefined;
      for (let i = 0, k = 0; i < nv; i += stride) {
        if (!usable(i)) continue;
        for (let a = 0; a < 3; a++) {
          at[k * 3 + a] = xyz[3 * i + a];
          if (colours) colours[k * 3 + a] = Math.round(rgb![3 * i + a] * 255);
        }
        k++;
      }
      // the intensity in 0 to 65535, as E57 keeps it: a value by its type's full one (a float by 1, a byte by 255), or, when
      // the cloud goes past that or under 0, by the cloud's own range (the least to 0, the most to 65535)
      let lo = 0;
      let hi = intensityFull;
      if (intensity) {
        // a loop, not Math.max(...), which runs out of stack on a cloud of millions of points
        let top = -Infinity;
        let low = Infinity;
        for (let i = 0; i < intensity.length; i++) {
          if (intensity[i] > top) top = intensity[i];
          if (intensity[i] < low) low = intensity[i];
        }
        if (top > intensityFull || low < 0) {
          lo = low;
          hi = top;
        }
      }
      const scaled = intensity ? new Uint16Array(kept) : undefined;
      if (intensity && scaled) {
        for (let i = 0, k = 0; i < nv; i += stride) {
          if (!usable(i)) continue;
          const t = hi > lo ? (intensity[i] - lo) / (hi - lo) : 0;
          scaled[k++] = Math.max(0, Math.min(65535, Math.round(t * 65535)));
        }
      }
      clouds.push({ tag: "Points", xyz: at, ...(colours ? { rgb: colours } : {}), ...(scaled ? { intensity: scaled } : {}) });
    }
  }

  const extra = { ...(textures.length ? { textures } : {}), ...(warnings.length ? { warnings } : {}) };
  if (!lines.length && !clouds.length) return { parts, skipped, ...extra };
  return {
    parts: [],
    skipped,
    tree: { symbols: [], top: { parts, groups: [], instances: [], ...(lines.length ? { lines } : {}), ...(clouds.length ? { clouds } : {}) } },
    ...extra,
  };
}
