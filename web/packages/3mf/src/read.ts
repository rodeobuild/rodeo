// 3MF, the 3D Manufacturing Format slicers and printers read, the reading side (no DOM). parse3mf
// reads the package (a zip of XML parts): the root model part named by _rels/.rels, its build items
// placed through their transforms, and each object's components resolved recursively, in the model
// parts the production extension names. Each object's triangles are split into parts by colour (the
// base materials and colour groups of the core and materials specs; alpha below full becomes opacity)
// and by texture (a texture2dgroup of the materials extension, its image a JPEG or PNG in the package,
// placed by each corner's tex2coord). Each build item's parts are grouped under the item's name when
// a file has more than one. Parts keep the file's units: the frame gives millimetres per unit and z
// up, which the import scales by. Objects other than model and surface (support and the rest) are
// left out and counted. A beam lattice is drawn as six-sided struts and octahedra, cut at the surface of its
// clipping mesh when that mesh is closed (the cut is closed by the mesh's own triangles); a slice stack is drawn
// from its own mesh. Element and attribute names match by local name, since namespace prefixes vary.

import { parseXml, unzip, type XmlNode } from "@rodeo.build/codecs";
import type { MeshModel, MeshPart, MeshTexture } from "@rodeo.build/format";
import { type MeshPartDraft, flatPart } from "@rodeo.build/format";

/** How many components deep an object may nest before the rest are left out. */
const MAX_DEPTH = 16;
/** The millimetres in each unit a model's `unit` attribute names (millimeter when it names none). */
const UNIT_MM: Readonly<Record<string, number>> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};
/** Object types that hold printable geometry; the rest are left out. */
const PRINTED = new Set(["model", "surface"]);

/** A colour from a base material or colour group: 0..255 channels and alpha. */
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * A triangle: its three vertex indices, the resource it names (its pid: a base material or colour
 * group, or a texture group), and the three indices into that resource (p1, p2, p3; p2 and p3 take p1
 * when the file leaves them out).
 */
interface Tri {
  v: [number, number, number];
  pid: string | null;
  p: [number, number, number];
}

/** A component of an object: the object it places, its transform (a 4 × 4 row-vector matrix) and the model part it is in, if not this one. */
interface Component {
  objectId: string;
  matrix: number[];
  path: string | null;
}

/** An object as the model part states it. */
interface ObjectDef {
  type: string;
  name: string | null;
  /** the default colour or texture group: its pid and pindex */
  pid: string | null;
  pindex: number;
  /** vertex positions, x, y, z per vertex (NaN where the file's value is not a number) */
  xyz: Float64Array;
  tris: Tri[];
  components: Component[];
  /** the beam lattice's beams and balls, drawn as six-sided struts and small octahedra (their triangles are in tris) */
  beams: number;
  balls: number;
  /** the beam ends capped with a sphere or a half sphere */
  caps: number;
  /** whether the object holds a beam lattice (a clipping mesh may not hold one) */
  hasLattice: boolean;
  /** the beams cut by the clipping mesh (drawn in part), the beams it drops whole and the balls it drops */
  beamsCut: number;
  beamsDropped: number;
  ballsDropped: number;
  /** the beams shorter than the lattice's minlength, ignored */
  beamsShort: number;
  /** the object's beam lattice, when it has one: where its triangles start in tris, the object it is represented by, the clipping mode it is clipped by, or why it is drawn whole */
  lattice: { from: number; representation: string | null; clipMode: ClipMode | null; unclipped: string | null } | null;
  /** whether the object is built from slices (a slice stack it names) */
  sliced: boolean;
}

/**
 * A multi-property group: the property resources it mixes (pids) and, for each multi element, the
 * index it takes in each (pindices). Its colours are read from the first property that has one.
 */
interface MultiGroup {
  pids: string[];
  combos: number[][];
}

/**
 * A composite material: the base materials it mixes (matid) and, for each composite element, the base
 * index with the largest share (`dominant`) and whether more than one share is used (`mixed`).
 */
interface Composite {
  matid: string;
  dominant: number[];
  mixed: boolean[];
}

/** A texture group: the texture2d it is on (by id), and each tex2coord's u and v in order. */
interface TexGroup {
  texid: string;
  uvs: [number, number][];
}

/** A model part: its objects and its colour and texture resources by id. */
interface ModelPart {
  objects: Map<string, ObjectDef>;
  colours: Map<string, (Rgba | null)[]>;
  /** texture2d resources by id: the image's path in the package, in normal form */
  images: Map<string, string>;
  texGroups: Map<string, TexGroup>;
  multi: Map<string, MultiGroup>;
  composite: Map<string, Composite>;
}

/** A build item: the object it places (in the model part named by `path`, else this one), its transform and its part number. */
interface BuildItem {
  objectId: string;
  matrix: number[];
  path: string | null;
  label: string | null;
}

/** The local part of a name: "m:colorgroup" is "colorgroup". */
function local(name: string): string {
  const at = name.indexOf(":");
  return at < 0 ? name : name.slice(at + 1);
}

/** An attribute by its local name ("p:path" is found as "path"), or null. */
function attr(node: XmlNode, name: string): string | null {
  if (name in node.attrs) return node.attrs[name];
  for (const key of Object.keys(node.attrs)) if (local(key) === name) return node.attrs[key];
  return null;
}

/** The child elements with a local name. */
function kids(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => local(c.name) === name);
}

/** A hex colour, #RRGGBB or #RRGGBBAA, or null. */
function hexColour(s: string | null): Rgba | null {
  const m = s ? /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s.trim()) : null;
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255, a: m[2] ? parseInt(m[2], 16) : 255 };
}

/** A 4 × 4 matrix, row-major, from a transform attribute's 12 numbers (identity when absent or not 12 numbers). */
function matrixOf(s: string | null): number[] {
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  if (!s) return id;
  const n = s.trim().split(/\s+/).map(Number);
  if (n.length !== 12 || n.some((v) => !Number.isFinite(v))) return id;
  // the file's twelve numbers are the x, y and z images (rows 0 to 2) and the origin (row 3)
  return [n[0], n[1], n[2], 0, n[3], n[4], n[5], 0, n[6], n[7], n[8], 0, n[9], n[10], n[11], 1];
}

/** a × b for 4 × 4 row-major matrices: a row vector times a, then b, is a row vector times a × b. */
function mul(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = s;
    }
  return out;
}

/** The determinant of a matrix's 3 × 3 part: negative when it mirrors. */
function det3(m: number[]): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/** A point through a matrix, as a row vector times it. */
function apply(m: number[], x: number, y: number, z: number): [number, number, number] {
  return [x * m[0] + y * m[4] + z * m[8] + m[12], x * m[1] + y * m[5] + z * m[9] + m[13], x * m[2] + y * m[6] + z * m[10] + m[14]];
}

/** The colour a (pid, index) pair names in a model part, or null. */
function colourOf(part: ModelPart, pid: string | null, index: number): Rgba | null {
  if (pid === null) return null;
  return part.colours.get(pid)?.[index] ?? null;
}

/** The mean of some colours, channel by channel, rounded. */
function meanOf(colours: readonly Rgba[]): Rgba {
  const n = colours.length;
  const mean = (k: keyof Rgba): number => Math.round(colours.reduce((sum, c) => sum + c[k], 0) / n);
  return { r: mean("r"), g: mean("g"), b: mean("b"), a: mean("a") };
}

/**
 * The colour a triangle's (pid, p1) names: a base material or colour group directly, the first
 * property with a colour of a multi-property group, or the largest share of a composite material.
 * `mixed` says the triangle mixes colours, which a part can't show (it takes the first).
 */
function resolveColour(part: ModelPart, pid: string | null, index: number): { colour: Rgba | null; mixed: boolean } {
  if (pid === null) return { colour: null, mixed: false };
  const multi = part.multi.get(pid);
  if (multi) {
    const combo = multi.combos[index] ?? [];
    let first: Rgba | null = null;
    let coloured = 0;
    multi.pids.forEach((p, k) => {
      const c = colourOf(part, p, combo[k]);
      if (c) {
        coloured++;
        first ??= c;
      }
    });
    return { colour: first, mixed: coloured > 1 };
  }
  const comp = part.composite.get(pid);
  if (comp) return { colour: colourOf(part, comp.matid, comp.dominant[index]), mixed: comp.mixed[index] ?? false };
  return { colour: colourOf(part, pid, index), mixed: false };
}

/** Whether vertex `v` of an object exists and has finite coordinates. */
function usable(obj: ObjectDef, v: number): boolean {
  const nv = obj.xyz.length / 3;
  return Number.isInteger(v) && v >= 0 && v < nv && Number.isFinite(obj.xyz[3 * v]) && Number.isFinite(obj.xyz[3 * v + 1]) && Number.isFinite(obj.xyz[3 * v + 2]);
}

/** An object element's mesh and components, with its type, name and default colour. */
function readObject(el: XmlNode): ObjectDef {
  const obj: ObjectDef = {
    type: attr(el, "type") ?? "model",
    name: attr(el, "name"),
    pid: attr(el, "pid"),
    pindex: Number(attr(el, "pindex") ?? 0),
    xyz: new Float64Array(0),
    tris: [],
    components: [],
    beams: 0,
    balls: 0,
    caps: 0,
    hasLattice: false,
    beamsCut: 0,
    beamsDropped: 0,
    ballsDropped: 0,
    beamsShort: 0,
    lattice: null,
    sliced: attr(el, "slicestackid") !== null,
  };
  for (const mesh of kids(el, "mesh")) {
    const verts = kids(mesh, "vertices").flatMap((v) => kids(v, "vertex"));
    obj.xyz = new Float64Array(3 * verts.length);
    verts.forEach((v, i) => {
      obj.xyz[3 * i] = Number(attr(v, "x"));
      obj.xyz[3 * i + 1] = Number(attr(v, "y"));
      obj.xyz[3 * i + 2] = Number(attr(v, "z"));
    });
    if (kids(mesh, "beamlattice").length > 0) obj.hasLattice = true;
    for (const list of kids(mesh, "triangles"))
      for (const t of kids(list, "triangle")) {
        const p1 = Number(attr(t, "p1") ?? obj.pindex);
        const p2 = attr(t, "p2") === null ? p1 : Number(attr(t, "p2"));
        const p3 = attr(t, "p3") === null ? p1 : Number(attr(t, "p3"));
        obj.tris.push({
          v: [Number(attr(t, "v1")), Number(attr(t, "v2")), Number(attr(t, "v3"))],
          pid: attr(t, "pid") ?? obj.pid,
          p: [p1, p2, p3],
        });
      }
    // the beam lattices are drawn after the part's objects are read (see addLattices)
  }
  for (const comps of kids(el, "components"))
    for (const c of kids(comps, "component")) {
      const objectId = attr(c, "objectid");
      if (objectId !== null) obj.components.push({ objectId, matrix: matrixOf(attr(c, "transform")), path: attr(c, "path") });
    }
  return obj;
}


type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const hypot3 = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const unit3 = (a: V3): V3 => {
  const l = hypot3(a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** The clipping modes: inside keeps the lattice within the clipping mesh, outside keeps the lattice beyond it. */
type ClipMode = "inside" | "outside";

/**
 * A closed triangle mesh a lattice is clipped by: its corners (nine numbers a triangle), each triangle's
 * normal (the cross product of two edges, not unit length: its sign is what the crossing count reads), the
 * colour each triangle names (its pid and p1; the caps a cut closes take it), and a grid of the triangles' boxes so a
 * beam is only tested against the triangles in the cells it passes through.
 */
interface Solid {
  count: number;
  corners: Float64Array;
  normals: Float64Array;
  colours: { pid: string | null; p: number }[];
  min: V3;
  max: V3;
  /** the diagonal of the mesh's box: the tolerances are taken from it */
  scale: number;
  /** cells per axis, and for each cell (x + n·(y + n·z)) the triangles whose boxes meet it */
  n: number;
  cells: number[][];
  /** a mark per triangle, so a query lists each triangle once */
  stamp: Uint32Array;
  now: number;
  /** each triangle's two edge lengths from its first corner (the ray test's tolerance is taken from them) */
  e1len: Float64Array;
  e2len: Float64Array;
}

/** A clipping mesh and its mode, as a lattice names them. */
interface Clip {
  mode: ClipMode;
  solid: Solid;
}

/** An end of a strut: its cap mode, the lattice node it sits on, and the colour it takes. */
interface Cap {
  mode: string;
  node: number;
  pid: string | null;
  p: number;
}

/** Barycentric slack: a line this close to an edge or corner of a triangle counts as meeting that edge. */
const EDGE_EPS = 1e-9;
/** Directions a point's inside is tested along: the first that does not graze an edge decides. */
const RAY_DIRS: V3[] = [
  unit3([1, 0.031, 0.047]),
  unit3([0.043, 1, 0.027]),
  unit3([0.029, 0.051, 1]),
];
/** the length of each ray direction, taken once (the same value every time, so the ray test's tolerance is unchanged) */
const RAY_LENS: number[] = RAY_DIRS.map((d) => hypot3(d));

/**
 * A clipping mesh as a solid, or the reason it is not one. A closed mesh has every edge shared by exactly
 * two triangles (the core spec's manifold edges, counted by vertex index), with no malformed triangle. Its
 * colours are the mesh's own; a colour that names a texture group is left out, as a cap a cut closes is not textured.
 */
function solidOf(obj: ObjectDef, part: ModelPart): Solid | string {
  const faces = obj.tris;
  if (faces.length === 0) return "it has no triangles";
  const nv = obj.xyz.length / 3;
  const edges = new Map<number, number>();
  for (const t of faces) {
    const [a, b, c] = t.v;
    if (!(a !== b && b !== c && a !== c && usable(obj, a) && usable(obj, b) && usable(obj, c))) return "a triangle is malformed";
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      const key = Math.min(p, q) * nv + Math.max(p, q);
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  for (const uses of edges.values()) if (uses !== 2) return `an edge is used by ${uses} ${uses === 1 ? "triangle" : "triangles"}, not two`;

  const count = faces.length;
  const corners = new Float64Array(9 * count);
  const normals = new Float64Array(3 * count);
  const colours: Solid["colours"] = [];
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  faces.forEach((t, i) => {
    const q = t.v.map((v): V3 => [obj.xyz[3 * v], obj.xyz[3 * v + 1], obj.xyz[3 * v + 2]]) as V3[];
    q.forEach((c, k) => {
      for (let j = 0; j < 3; j++) {
        corners[9 * i + 3 * k + j] = c[j];
        min[j] = Math.min(min[j], c[j]);
        max[j] = Math.max(max[j], c[j]);
      }
    });
    normals.set(cross3(sub(q[1], q[0]), sub(q[2], q[0])), 3 * i);
    const pid = t.pid !== null && part.texGroups.has(t.pid) ? null : t.pid;
    colours.push({ pid, p: t.p[0] });
  });
  const n = Math.max(1, Math.min(32, Math.round(Math.cbrt(count))));
  const solid: Solid = {
    count,
    corners,
    normals,
    colours,
    min,
    max,
    scale: hypot3(sub(max, min)),
    n,
    cells: Array.from({ length: n * n * n }, (): number[] => []),
    stamp: new Uint32Array(count),
    now: 0,
    e1len: new Float64Array(count),
    e2len: new Float64Array(count),
  };
  for (let i = 0; i < count; i++) {
    const k = 9 * i;
    solid.e1len[i] = Math.hypot(corners[k + 3] - corners[k], corners[k + 4] - corners[k + 1], corners[k + 5] - corners[k + 2]);
    solid.e2len[i] = Math.hypot(corners[k + 6] - corners[k], corners[k + 7] - corners[k + 1], corners[k + 8] - corners[k + 2]);
  }
  for (let i = 0; i < count; i++) {
    const box = boxOf(solid, i);
    const [x0, x1] = cellRange(solid, 0, box);
    const [y0, y1] = cellRange(solid, 1, box);
    const [z0, z1] = cellRange(solid, 2, box);
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) solid.cells[x + n * (y + n * z)]?.push(i);
  }
  return solid;
}

/** A triangle's box: its lowest and highest corner. */
function boxOf(s: Solid, i: number): [V3, V3] {
  const k = 9 * i;
  const xs = [s.corners[k], s.corners[k + 3], s.corners[k + 6]];
  const ys = [s.corners[k + 1], s.corners[k + 4], s.corners[k + 7]];
  const zs = [s.corners[k + 2], s.corners[k + 5], s.corners[k + 8]];
  return [
    [Math.min(...xs), Math.min(...ys), Math.min(...zs)],
    [Math.max(...xs), Math.max(...ys), Math.max(...zs)],
  ];
}

/** The first and last grid cell along axis `axis` that a box from lo[axis] to hi[axis] reaches. */
function cellRange(s: Solid, axis: number, box: [V3, V3]): [number, number] {
  const [lo, hi] = box;
  const size = s.max[axis] - s.min[axis];
  const at = (v: number): number => (size > 0 ? Math.min(s.n - 1, Math.max(0, Math.floor(((v - s.min[axis]) / size) * s.n))) : 0);
  return [at(lo[axis]), at(hi[axis])];
}

/** The triangles whose boxes meet the box from lo to hi, each listed once. */
function candidates(s: Solid, lo: V3, hi: V3): number[] {
  const out: number[] = [];
  s.now++;
  const box: [V3, V3] = [lo, hi];
  const [x0, x1] = cellRange(s, 0, box);
  const [y0, y1] = cellRange(s, 1, box);
  const [z0, z1] = cellRange(s, 2, box);
  for (let z = z0; z <= z1; z++)
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++)
        for (const i of s.cells[x + s.n * (y + s.n * z)] ?? []) {
          if (s.stamp[i] === s.now) continue;
          s.stamp[i] = s.now;
          out.push(i);
        }
  return out;
}

/**
 * Where the line from `o` along `d` meets triangle `i` (Möller–Trumbore): the parameter `t` in units of `d`,
 * and whether the meeting is on an edge or a corner. Null when the line misses, or lies in the triangle's
 * plane. Both sides of the triangle count.
 */
function meetTri(s: Solid, i: number, o: V3, d: V3, dl: number): { t: number; edge: boolean } | null {
  // the same arithmetic as the vector form (e1, e2, p = d × e2, q = sv × e1), in scalars: this runs many times per point
  const k = 9 * i;
  const c = s.corners;
  const ax = c[k];
  const ay = c[k + 1];
  const az = c[k + 2];
  const e1x = c[k + 3] - ax;
  const e1y = c[k + 4] - ay;
  const e1z = c[k + 5] - az;
  const e2x = c[k + 6] - ax;
  const e2y = c[k + 7] - ay;
  const e2z = c[k + 8] - az;
  const px = d[1] * e2z - d[2] * e2y;
  const py = d[2] * e2x - d[0] * e2z;
  const pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) <= 1e-12 * s.e1len[i] * s.e2len[i] * dl) return null;
  const inv = 1 / det;
  const svx = o[0] - ax;
  const svy = o[1] - ay;
  const svz = o[2] - az;
  const u = (svx * px + svy * py + svz * pz) * inv;
  if (u < -EDGE_EPS || u > 1 + EDGE_EPS) return null;
  const qx = svy * e1z - svz * e1y;
  const qy = svz * e1x - svx * e1z;
  const qz = svx * e1y - svy * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < -EDGE_EPS || u + v > 1 + EDGE_EPS) return null;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return { t, edge: u < EDGE_EPS || v < EDGE_EPS || u + v > 1 - EDGE_EPS };
}

/**
 * The distance along the unit direction d from p, inside the solid's box, to the box's face the ray leaves by (a
 * little past it, so a meeting on that face is in the segment).
 */
function boxExit(s: Solid, p: V3, d: V3): number {
  let t = Infinity;
  for (let k = 0; k < 3; k++) {
    if (d[k] > 0) t = Math.min(t, (s.max[k] - p[k]) / d[k]);
    else if (d[k] < 0) t = Math.min(t, (s.min[k] - p[k]) / d[k]);
  }
  return Math.max(0, t) + 1e-9 * s.scale;
}

/**
 * Whether point p is inside the solid, outside it, or on its surface. The positive fill rule: the ray from p
 * gives a signed count of crossings, one or more inside. A ray that meets an edge or corner is not counted,
 * and the next direction is tried.
 */
function sideOf(s: Solid, p: V3): "in" | "out" | "on" {
  const tol = 1e-9 * s.scale;
  if (p.some((v, k) => v < s.min[k] - tol || v > s.max[k] + tol)) return "out";
  for (let r = 0; r < RAY_DIRS.length; r++) {
    const d = RAY_DIRS[r];
    let winding = 0;
    let clean = true;
    // the ray leaves the mesh's box at `exit`, and no triangle lies beyond the box, so only the triangles in the cells
    // that segment passes through can meet it; the rays are near an axis, so those cells form a thin row
    const exit = boxExit(s, p, d);
    const far: V3 = [p[0] + exit * d[0], p[1] + exit * d[1], p[2] + exit * d[2]];
    const near = candidates(s, [Math.min(p[0], far[0]), Math.min(p[1], far[1]), Math.min(p[2], far[2])], [Math.max(p[0], far[0]), Math.max(p[1], far[1]), Math.max(p[2], far[2])]);
    for (let k = 0; k < near.length && clean; k++) {
      const i = near[k];
      const hit = meetTri(s, i, p, d, RAY_LENS[r]);
      if (!hit) continue;
      if (Math.abs(hit.t) <= tol) return "on";
      if (hit.t < 0) continue;
      if (hit.edge) clean = false;
      else winding += s.normals[3 * i] * d[0] + s.normals[3 * i + 1] * d[1] + s.normals[3 * i + 2] * d[2] > 0 ? 1 : -1;
    }
    if (clean) return winding >= 1 ? "in" : "out";
  }
  return "on";
}

/** Whether a point on the given side is kept: inside keeps the inside, outside the outside, and a point on the surface is kept by both. */
function keepSide(mode: ClipMode, side: "in" | "out" | "on"): boolean {
  return side === "on" || (mode === "inside" ? side === "in" : side === "out");
}

/** The sides a beam is drawn with: a hexagonal strut is the fewest that still reads as round. */
const STRUT_SIDES = 6;

/** The area of a convex polygon: half the length of the sum of its fan's cross products. */
function areaOf(poly: V3[]): number {
  const sum: V3 = [0, 0, 0];
  for (let k = 1; k + 1 < poly.length; k++) {
    const c = cross3(sub(poly[k], poly[0]), sub(poly[k + 1], poly[0]));
    sum[0] += c[0];
    sum[1] += c[1];
    sum[2] += c[2];
  }
  return hypot3(sum) / 2;
}

/** The mean of a polygon's corners: a point inside a convex polygon. */
function centreOf(poly: V3[]): V3 {
  const c: V3 = [0, 0, 0];
  for (const p of poly) {
    c[0] += p[0];
    c[1] += p[1];
    c[2] += p[2];
  }
  return [c[0] / poly.length, c[1] / poly.length, c[2] / poly.length];
}

/**
 * A convex polygon cut by the plane through q with normal n: the part on its negative side (dot(n, x - q) at
 * most zero) and the part on its positive side. `cut` says whether the polygon crosses the plane at all; a
 * polygon that does not is not split, and its parts are not used.
 */
function sliceConvex(poly: V3[], n: V3, q: V3, eps: number): { cut: boolean; neg: V3[] | null; pos: V3[] | null } {
  const d = poly.map((p) => dot3(n, sub(p, q)));
  const cut = d.some((x) => x > eps) && d.some((x) => x < -eps);
  const neg: V3[] = [];
  const pos: V3[] = [];
  poly.forEach((a, i) => {
    const j = (i + 1) % poly.length;
    const da = d[i];
    const db = d[j];
    if (da <= eps) neg.push(a);
    if (da >= -eps) pos.push(a);
    if ((da > eps && db < -eps) || (da < -eps && db > eps)) {
      const x = lerp3(a, poly[j], da / (da - db));
      neg.push(x);
      pos.push(x);
    }
  });
  return { cut, neg: neg.length >= 3 ? neg : null, pos: pos.length >= 3 ? pos : null };
}

/**
 * The convex pieces a convex polygon is cut into by the planes it meets, each given as a normal and a point on
 * it: each plane splits the pieces it crosses, so no piece has a plane through its inside.
 */
function cellsOf(poly: V3[], planes: [V3, V3][], eps: number): V3[][] {
  let cells: V3[][] = [poly];
  for (const [n, q] of planes) {
    cells = cells.flatMap((c) => {
      const s = sliceConvex(c, n, q, eps);
      return s.cut && s.neg && s.pos ? [s.neg, s.pos] : [c];
    });
  }
  return cells;
}

/**
 * The points where clipping triangle i's edges pierce the plane of q inside q (its edges included). The cut the clip
 * makes in q ends at such a point, and the cap that closes the cut has a corner there, so q's pieces need a corner
 * there too (withCorners). A clip edge that lies in q's plane is not a piercing point.
 */
function endPoints(s: Solid, i: number, q: V3[], eps: number): V3[] {
  const nq = unit3(cross3(sub(q[1], q[0]), sub(q[2], q[0])));
  const c = s.corners;
  const k0 = 9 * i;
  const out: V3[] = [];
  for (let k = 0; k < 3; k++) {
    const u = [c[k0 + 3 * k], c[k0 + 3 * k + 1], c[k0 + 3 * k + 2]] as V3;
    const w = (k + 1) % 3;
    const v = [c[k0 + 3 * w], c[k0 + 3 * w + 1], c[k0 + 3 * w + 2]] as V3;
    const du = dot3(nq, sub(u, q[0]));
    const dv = dot3(nq, sub(v, q[0]));
    if (!((du > eps && dv < -eps) || (du < -eps && dv > eps))) continue;
    const p = lerp3(u, v, du / (du - dv));
    // inside q: on the inner side of each of q's edges
    let inside = true;
    for (let j = 0; j < 3 && inside; j++) inside = dot3(cross3(nq, unit3(sub(q[(j + 1) % 3], q[j]))), sub(p, q[j])) >= -eps;
    if (inside) out.push(p);
  }
  return out;
}

/**
 * A convex polygon with each point of `pts` that lies in the interior of one of its edges added as a corner there,
 * so the polygon's edge and the neighbouring piece's corner along the same line match: a cap corner on a cut line
 * is a corner of the piece the cut bounds.
 */
function withCorners(poly: V3[], pts: V3[], eps: number): V3[] {
  let out = poly;
  for (const p of pts) {
    const next: V3[] = [];
    for (let j = 0; j < out.length; j++) {
      const a = out[j];
      const b = out[(j + 1) % out.length];
      next.push(a);
      const ab = sub(b, a);
      const len = hypot3(ab);
      // a point already at a corner (the same piercing point found on two triangles, or inserted once) is not added again
      if (len === 0 || hypot3(sub(p, a)) <= eps || hypot3(sub(p, b)) <= eps) continue;
      const t = dot3(sub(p, a), ab) / (len * len);
      if (t <= 0 || t >= 1) continue;
      const off = hypot3(cross3(ab, sub(p, a))) / len;
      if (off <= eps) next.push(p);
    }
    out = next;
  }
  return out;
}

/**
 * The points where the edges of the element's triangles pierce clipping triangle i, inside it. An element edge lies
 * on the element's surface, so such a point is on the boundary of the cap that closes the cut through clipping
 * triangle i there. The cap takes it as a corner, as the element's pieces take the clip's points (endPoints): the
 * two sides of a cut then share their corners along it.
 */
function pierceEdges(s: Solid, i: number, tris: V3[][], eps: number): V3[] {
  const k0 = 9 * i;
  const nn: V3 = [s.normals[3 * i], s.normals[3 * i + 1], s.normals[3 * i + 2]];
  if (hypot3(nn) === 0) return [];
  const nc = unit3(nn);
  const c: V3[] = [0, 1, 2].map((k): V3 => [s.corners[k0 + 3 * k], s.corners[k0 + 3 * k + 1], s.corners[k0 + 3 * k + 2]]);
  // the clipping triangle's inner side of each of its edges, taken once
  const inward: V3[] = [0, 1, 2].map((j): V3 => cross3(nc, unit3(sub(c[(j + 1) % 3], c[j]))));
  const out: V3[] = [];
  for (const q of tris)
    for (let k = 0; k < 3; k++) {
      const u = q[k];
      const v = q[(k + 1) % 3];
      const du = dot3(nc, sub(u, c[0]));
      const dv = dot3(nc, sub(v, c[0]));
      if (!((du > eps && dv < -eps) || (du < -eps && dv > eps))) continue;
      const p = lerp3(u, v, du / (du - dv));
      // inside the clipping triangle: on its inner side of each of its edges
      if (dot3(inward[0], sub(p, c[0])) >= -eps && dot3(inward[1], sub(p, c[1])) >= -eps && dot3(inward[2], sub(p, c[2])) >= -eps) out.push(p);
    }
  return out;
}

/**
 * A convex polygon as triangles none of which is flat. A corner added on an edge (withCorners) lies in line with its
 * two neighbours, so a fan from the first corner would make a triangle of no area wherever such a corner is next to
 * it, and a writer that leaves out flat triangles would open the join again. Each step cuts off a real corner (one
 * not in line with its neighbours), the one with the largest triangle among those that leave at least three real
 * corners, so a corner in line is never left stranded on a flat remainder. While more than three corners are left such
 * a cut exists (a corner next to one in line, when only three are real). The triangles keep the polygon's winding.
 */
function trianglesOf(poly: V3[]): [V3, V3, V3][] {
  // in line: the sine of the angle at b is below 1e-9
  const ear = (a: V3, b: V3, c: V3): number => {
    const twice = hypot3(cross3(sub(a, b), sub(c, b)));
    return twice > 1e-9 * hypot3(sub(a, b)) * hypot3(sub(c, b)) ? twice : 0;
  };
  const ring = poly.slice();
  const out: [V3, V3, V3][] = [];
  while (ring.length > 3) {
    const n = ring.length;
    const at = (k: number): V3 => ring[(k + n) % n];
    const ears = ring.map((p, k) => ear(at(k - 1), p, at(k + 1)));
    const real = ears.filter((x) => x > 0).length;
    let best = -1;
    let most = 0;
    for (let k = 0; k < n; k++) {
      if (!(ears[k] > most)) continue;
      // cutting corner k changes only its two neighbours' corners
      const left = ear(at(k - 2), at(k - 1), at(k + 1)) > 0 ? 1 : 0;
      const right = ear(at(k - 1), at(k + 1), at(k + 2)) > 0 ? 1 : 0;
      const after = real - 1 - (ears[(k + n - 1) % n] > 0 ? 1 : 0) - (ears[(k + 1) % n] > 0 ? 1 : 0) + left + right;
      if (after >= 3) [best, most] = [k, ears[k]];
    }
    if (best < 0) return out;
    out.push([ring[(best + n - 1) % n], ring[best], ring[(best + 1) % n]]);
    ring.splice(best, 1);
  }
  if (ear(ring[0], ring[1], ring[2]) > 0) out.push([ring[0], ring[1], ring[2]]);
  return out;
}

/** Whether triangle i's box meets the box from lo to hi, to the mesh's tolerance. */
function boxMeets(s: Solid, i: number, lo: V3, hi: V3): boolean {
  const [a, b] = boxOf(s, i);
  const tol = 1e-9 * s.scale;
  return [0, 1, 2].every((k) => a[k] <= hi[k] + tol && b[k] >= lo[k] - tol);
}

/** How an element of a lattice comes out of the clipping: kept as it is, cut at the clipping surface, or dropped. */
type Fate = "kept" | "cut" | "dropped";

/**
 * A beam lattice (the 3MF beam lattice extension) as triangles of `obj`: each beam a six-sided strut from its
 * v1 to its v2, r1 to r2 across (the lattice's radius when not given). Each beam end is capped as its cap1 or
 * cap2 says, else the lattice's cap (sphere when neither is given, the spec's default): a sphere is an
 * octahedron of the end's radius (one per node and radius), a hemisphere the half of one on the beam's
 * outside, and a butt end is left flat. Each ball an octahedron of its radius at its vertex. A beam shorter
 * than the lattice's minlength is ignored (the spec's MUST). The balls follow ballmode: `all` adds a ball of
 * ballradius at each beam end that has no ball element, `mixed` and `none` add none.
 *
 * With a clipping mesh, every element (a strut with its flat ends, a cap, a ball) is cut at the mesh's surface
 * by clipElement, so no drawn triangle lies on the dropped side.
 */
function latticeTriangles(lattice: XmlNode, obj: ObjectDef, clip: Clip | null): void {
  const radius = Number(attr(lattice, "radius") ?? 0);
  const ballRadius = Number(attr(lattice, "ballradius") ?? radius);
  const ballMode = attr(lattice, "ballmode") ?? "none";
  const minLength = Number(attr(lattice, "minlength") ?? 0);
  const latticeCap = attr(lattice, "cap") ?? "sphere";
  const beams = kids(lattice, "beams").flatMap((b) => kids(b, "beam"));
  const balls = kids(lattice, "balls").flatMap((b) => kids(b, "ball"));
  const base = obj.xyz;
  const nBase = base.length / 3;
  const extra: number[] = [];
  const at = (i: number): V3 => [base[3 * i], base[3 * i + 1], base[3 * i + 2]];
  const point = (i: number): V3 => (i < nBase ? at(i) : [extra[3 * (i - nBase)], extra[3 * (i - nBase) + 1], extra[3 * (i - nBase) + 2]]);
  const add = (x: number, y: number, z: number): number => {
    extra.push(x, y, z);
    return nBase + extra.length / 3 - 1;
  };
  const addAt = (c: V3): number => add(c[0], c[1], c[2]);
  const tri = (a: number, b: number, c: number, pid: string | null, p: number): void => {
    obj.tris.push({ v: [a, b, c], pid, p: [p, p, p] });
  };
  // a triangle wound so its normal points away from `centre`, or along `out` when it is given
  const face = (a: number, b: number, c: number, centre: V3, pid: string | null, p: number, out?: V3): void => {
    const pa = point(a);
    const pb = point(b);
    const pc = point(c);
    const n = cross3(sub(pb, pa), sub(pc, pa));
    const away: V3 = out ?? [(pa[0] + pb[0] + pc[0]) / 3 - centre[0], (pa[1] + pb[1] + pc[1]) / 3 - centre[1], (pa[2] + pb[2] + pc[2]) / 3 - centre[2]];
    if (dot3(n, away) >= 0) tri(a, b, c, pid, p);
    else tri(a, c, b, pid, p);
  };
  // an octahedron of radius r about c, its eight faces wound outward
  const octahedron = (c: V3, r: number, pid: string | null, p: number): void => {
    const px = add(c[0] + r, c[1], c[2]);
    const nx = add(c[0] - r, c[1], c[2]);
    const py = add(c[0], c[1] + r, c[2]);
    const ny = add(c[0], c[1] - r, c[2]);
    const pz = add(c[0], c[1], c[2] + r);
    const nz = add(c[0], c[1], c[2] - r);
    for (const [x, y] of [[px, py], [py, nx], [nx, ny], [ny, px]] as const) {
      face(x, y, pz, c, pid, p);
      face(y, x, nz, c, pid, p);
    }
  };
  // the half of an octahedron on the side `dir` points to from c (a unit vector), with its flat base on c's plane
  const hemisphere = (c: V3, dir: V3, u: V3, w: V3, r: number, pid: string | null, p: number): void => {
    const apex = add(c[0] + r * dir[0], c[1] + r * dir[1], c[2] + r * dir[2]);
    const e = [
      add(c[0] + r * u[0], c[1] + r * u[1], c[2] + r * u[2]),
      add(c[0] + r * w[0], c[1] + r * w[1], c[2] + r * w[2]),
      add(c[0] - r * u[0], c[1] - r * u[1], c[2] - r * u[2]),
      add(c[0] - r * w[0], c[1] - r * w[1], c[2] - r * w[2]),
    ];
    for (let k = 0; k < 4; k++) face(apex, e[k], e[(k + 1) % 4], c, pid, p);
    const down: V3 = [-dir[0], -dir[1], -dir[2]];
    face(e[0], e[1], e[2], c, pid, p, down);
    face(e[0], e[2], e[3], c, pid, p, down);
  };
  // the tolerances of the clipping: a distance this small is on a plane, an area this small is a sliver
  const eps = clip ? 1e-9 * clip.solid.scale : 0;
  const tiny = clip ? 1e-12 * clip.solid.scale ** 2 : 0;

  // An element is the triangles from index `from` of obj.tris, convex, with `probe` a point inside it. Without a
  // clipping mesh it is kept. With one, an element the surface does not reach is kept or dropped by its probe.
  // Otherwise each of its triangles is cut along the planes of the clipping triangles it meets, and the pieces
  // on the dropped side are removed. The surface inside the element is then closed by those clipping triangles,
  // cut to the element's faces: they take their own colour and face the kept side. Its faces are the element's
  // own planes, so the element must be convex (a strut's frustum, an octahedron, a half octahedron).
  const clipElement = (from: number, probe: V3): Fate => {
    if (!clip) return "kept";
    if (obj.tris.length === from) return "kept";
    const s = clip.solid;
    const corners = obj.tris.slice(from).map((t) => t.v.map((v) => point(v)));
    const lo: V3 = [Infinity, Infinity, Infinity];
    const hi: V3 = [-Infinity, -Infinity, -Infinity];
    const faces: [V3, V3][] = [];
    for (const q of corners) {
      for (const c of q) for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], c[k]);
        hi[k] = Math.max(hi[k], c[k]);
      }
      const n = cross3(sub(q[1], q[0]), sub(q[2], q[0]));
      if (hypot3(n) > 0) faces.push([unit3(n), q[0]]);
    }
    const cands = candidates(s, lo, hi).filter((i) => boxMeets(s, i, lo, hi));
    if (cands.length === 0) {
      // the surface does not reach the element: it is wholly on one side, which its probe point tells
      if (keepSide(clip.mode, sideOf(s, probe))) return "kept";
      obj.tris.length = from;
      return "dropped";
    }
    // the clipping triangles that cut each triangle: those whose box meets it (from the grid, then exactly), whose
    // plane the triangle touches, and which touch the triangle's plane. Only these can meet it, so the others leave no
    // line through its pieces. A touching triangle may cross, so the filter keeps it: it is a superset.
    const touches = (d: number[]): boolean => d.some((x) => x >= -eps) && d.some((x) => x <= eps);
    const crossing = corners.map((q): { planes: [V3, V3][]; ids: number[] } => {
      const tn0 = cross3(sub(q[1], q[0]), sub(q[2], q[0]));
      if (hypot3(tn0) === 0) return { planes: [], ids: [] };
      const tn = unit3(tn0);
      const tlo: V3 = [Math.min(q[0][0], q[1][0], q[2][0]), Math.min(q[0][1], q[1][1], q[2][1]), Math.min(q[0][2], q[1][2], q[2][2])];
      const thi: V3 = [Math.max(q[0][0], q[1][0], q[2][0]), Math.max(q[0][1], q[1][1], q[2][1]), Math.max(q[0][2], q[1][2], q[2][2])];
      const out: [V3, V3][] = [];
      const ids: number[] = [];
      for (const i of candidates(s, tlo, thi)) {
        if (!boxMeets(s, i, tlo, thi)) continue;
        const nn: V3 = [s.normals[3 * i], s.normals[3 * i + 1], s.normals[3 * i + 2]];
        const nc: V3 = hypot3(nn) > 0 ? unit3(nn) : nn;
        const c0: V3 = [s.corners[9 * i], s.corners[9 * i + 1], s.corners[9 * i + 2]];
        if (!touches(q.map((x) => dot3(nc, sub(x, c0))))) continue;
        const ci: V3[] = [0, 1, 2].map((k): V3 => [s.corners[9 * i + 3 * k], s.corners[9 * i + 3 * k + 1], s.corners[9 * i + 3 * k + 2]]);
        if (touches(ci.map((x) => dot3(tn, sub(x, q[0]))))) {
          out.push([nc, c0]);
          ids.push(i);
        }
      }
      return { planes: out, ids };
    });
    if (crossing.every((m) => m.planes.length === 0)) {
      // no clipping triangle crosses the element, so it is wholly on one side: the probe point tells which
      if (keepSide(clip.mode, sideOf(s, probe))) return "kept";
      obj.tris.length = from;
      return "dropped";
    }
    const original = obj.tris.splice(from);
    const out: Tri[] = [];
    let keptCells = 0;
    let droppedCells = 0;
    // a corner's side, looked up once for the element's triangles that no clipping triangle crosses
    const cornerSide = new Map<number, "in" | "out" | "on">();
    const sideOfCorner = (v: number): "in" | "out" | "on" => {
      let side = cornerSide.get(v);
      if (side === undefined) {
        side = sideOf(s, point(v));
        cornerSide.set(v, side);
      }
      return side;
    };
    original.forEach((t, k) => {
      const q = corners[k];
      const mine = crossing[k].planes;
      if (mine.length === 0) {
        // a triangle no clipping triangle crosses is on one side: its corners' side, or its centre's when they disagree
        const sides = t.v.map(sideOfCorner);
        const side = sides.every((x) => x === sides[0]) && sides[0] !== "on" ? sides[0] : sideOf(s, centreOf(q));
        if (keepSide(clip.mode, side)) {
          keptCells++;
          out.push(t);
        } else droppedCells++;
        return;
      }
      const ends = crossing[k].ids.flatMap((i) => endPoints(s, i, q, eps));
      const cells = cellsOf(q, mine, eps).map((cell) => withCorners(cell, ends, eps));
      for (const cell of cells) {
        if (areaOf(cell) <= tiny) continue;
        if (!keepSide(clip.mode, sideOf(s, centreOf(cell)))) {
          droppedCells++;
          continue;
        }
        keptCells++;
        if (cells.length === 1 && cells[0].length === 3) out.push(t);
        else for (const [a, b, c] of trianglesOf(cell)) out.push({ v: [addAt(a), addAt(b), addAt(c)], pid: t.pid, p: t.p });
      }
    });
    if (keptCells === 0) return "dropped";
    if (droppedCells > 0) {
      for (const i of cands) {
        let poly: V3[] | null = [0, 1, 2].map((k): V3 => [s.corners[9 * i + 3 * k], s.corners[9 * i + 3 * k + 1], s.corners[9 * i + 3 * k + 2]]);
        for (const [n, q] of faces) {
          if (!poly) break;
          const dd = poly.map((x) => dot3(n, sub(x, q)));
          const hasPos = dd.some((x) => x > eps);
          const hasNeg = dd.some((x) => x < -eps);
          // the part inside the element's face (on its negative side); a triangle on the face's plane is not inside
          if (hasPos && hasNeg) poly = sliceConvex(poly, n, q, eps).neg;
          else if (hasPos || !hasNeg) poly = null;
        }
        if (!poly || areaOf(poly) <= tiny) continue;
        const nc: V3 = [s.normals[3 * i], s.normals[3 * i + 1], s.normals[3 * i + 2]];
        poly = withCorners(poly, pierceEdges(s, i, corners, eps), eps);
        // the kept side's outward normal: the clipping triangle's own outward normal inside, its reverse outside
        const want = clip.mode === "inside" ? 1 : -1;
        const colour = s.colours[i];
        for (const [a, b0, c0] of trianglesOf(poly)) {
          let b = b0;
          let c = c0;
          if (dot3(cross3(sub(b, a), sub(c, a)), nc) * want < 0) [b, c] = [c, b];
          out.push({ v: [addAt(a), addAt(b), addAt(c)], pid: colour.pid, p: [colour.p, colour.p, colour.p] });
        }
      }
    }
    obj.tris.push(...out);
    return droppedCells > 0 ? "cut" : "kept";
  };

  // a sphere cap is one per node and radius, so beams meeting at a node share it
  const spheres = new Set<string>();
  const capEnd = (c: V3, cap: Cap, r: number, dir: V3, u: V3, w: V3): void => {
    if (!(r > 0)) return;
    if (cap.mode === "sphere") {
      const key = `${cap.node}|${r}`;
      if (spheres.has(key)) return;
      spheres.add(key);
      const from = obj.tris.length;
      octahedron(c, r, cap.pid, cap.p);
      if (clipElement(from, c) !== "dropped") obj.caps++;
    } else if (cap.mode === "hemisphere") {
      const from = obj.tris.length;
      hemisphere(c, dir, u, w, r, cap.pid, cap.p);
      if (clipElement(from, [c[0] + (r / 2) * dir[0], c[1] + (r / 2) * dir[1], c[2] + (r / 2) * dir[2]]) !== "dropped") obj.caps++;
    }
  };
  // a strut of one beam, from a to b, its radii r1 and r2 at those ends, with its two caps
  const strut = (a: V3, b: V3, r1: number, r2: number, start: Cap, end: Cap, pid: string | null, p: number): Fate => {
    const z = unit3(sub(b, a));
    // two directions across the beam: u away from the axis's smallest component, w = z × u
    const seed: V3 = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = unit3(sub(seed, lerp3([0, 0, 0], z, dot3(seed, z))));
    const w: V3 = cross3(z, u);
    const ring = (p0: V3, r: number): number[] => {
      const out: number[] = [];
      for (let k = 0; k < STRUT_SIDES; k++) {
        const t = (2 * Math.PI * k) / STRUT_SIDES;
        const c = Math.cos(t) * r;
        const s = Math.sin(t) * r;
        out.push(add(p0[0] + c * u[0] + s * w[0], p0[1] + c * u[1] + s * w[1], p0[2] + c * u[2] + s * w[2]));
      }
      return out;
    };
    const lo = ring(a, r1);
    const hi = ring(b, r2);
    const from = obj.tris.length;
    for (let k = 0; k < STRUT_SIDES; k++) {
      const k1 = (k + 1) % STRUT_SIDES;
      // the sides, wound so their faces look outward (the ring turns anticlockwise about the axis)
      tri(lo[k], lo[k1], hi[k1], pid, p);
      tri(lo[k], hi[k1], hi[k], pid, p);
      // the flat ends: v2's facing along the axis, v1's against it
      if (k > 0 && k1 > 0) {
        tri(hi[0], hi[k], hi[k1], pid, p);
        tri(lo[0], lo[k1], lo[k], pid, p);
      }
    }
    const fate = clipElement(from, lerp3(a, b, 0.5));
    capEnd(a, start, r1, [-z[0], -z[1], -z[2]], u, w);
    capEnd(b, end, r2, z, u, w);
    return fate;
  };

  // the beams' end vertices, for ballmode all
  const ends = new Set<number>();
  for (const beam of beams) {
    const v1 = Number(attr(beam, "v1"));
    const v2 = Number(attr(beam, "v2"));
    if (!(v1 >= 0 && v1 < nBase && v2 >= 0 && v2 < nBase)) continue;
    const r1 = Number(attr(beam, "r1") ?? radius);
    const r2 = Number(attr(beam, "r2") ?? r1);
    const a = at(v1);
    const b = at(v2);
    const length = hypot3(sub(b, a));
    if (!(length > 0) || !(r1 > 0 || r2 > 0)) continue;
    // the lattice's minlength: a beam shorter than it is ignored (the spec's MUST)
    if (length < minLength) {
      obj.beamsShort++;
      continue;
    }
    ends.add(v1);
    ends.add(v2);
    const pid = attr(beam, "pid") ?? obj.pid;
    const p = Number(attr(beam, "p1") ?? obj.pindex);
    const cap1 = attr(beam, "cap1") ?? latticeCap;
    const cap2 = attr(beam, "cap2") ?? latticeCap;
    const fate = strut(a, b, r1, r2, { mode: cap1, node: v1, pid, p }, { mode: cap2, node: v2, pid, p }, pid, p);
    if (fate === "dropped") obj.beamsDropped++;
    else {
      obj.beams++;
      if (fate === "cut") obj.beamsCut++;
    }
  }

  // the balls: each ball element (the last one given for a vertex wins), then in ballmode all a ball of ballradius
  // at every beam end without one
  const ballAt = new Map<number, { r: number; pid: string | null; p: number }>();
  for (const ball of balls) {
    const v = Number(attr(ball, "vindex"));
    const r = Number(attr(ball, "r") ?? ballRadius);
    if (!(v >= 0 && v < nBase) || !(r > 0)) continue;
    ballAt.set(v, { r, pid: attr(ball, "pid") ?? obj.pid, p: Number(attr(ball, "p") ?? obj.pindex) });
  }
  if (ballMode === "all") for (const v of ends) if (!ballAt.has(v) && ballRadius > 0) ballAt.set(v, { r: ballRadius, pid: obj.pid, p: obj.pindex });
  for (const [v, ball] of ballAt) {
    const c = at(v);
    const from = obj.tris.length;
    octahedron(c, ball.r, ball.pid, ball.p);
    // a ball that straddles the clipping surface is cut like a strut, not kept or dropped whole
    if (clipElement(from, c) === "dropped") obj.ballsDropped++;
    else obj.balls++;
  }
  if (extra.length) {
    const xyz = new Float64Array(base.length + extra.length);
    xyz.set(base);
    xyz.set(extra, base.length);
    obj.xyz = xyz;
  }
}

/**
 * The clipping a lattice names, or why it is not applied: the mode and the clipping mesh (an object of this
 * model that is a closed mesh of type model, holding no beam lattice of its own), or a reason the lattice is
 * drawn whole. The spec says a clipping mesh must name an earlier mesh object and a consumer must clip; a
 * file that breaks that is said, not clipped.
 */
function clipOf(part: ModelPart, id: string, lattice: XmlNode, mode: string, solids: Map<string, Solid | string>): { clip: Clip | null; unclipped: string | null } {
  if (mode === "none") return { clip: null, unclipped: null };
  if (mode !== "inside" && mode !== "outside") return { clip: null, unclipped: `its clipping mode "${mode}" is not one the spec names` };
  const ref = attr(lattice, "clippingmesh");
  if (ref === null) return { clip: null, unclipped: "it names no clipping mesh" };
  if (ref === id) return { clip: null, unclipped: "its clipping mesh is its own object" };
  const target = part.objects.get(ref);
  if (!target) return { clip: null, unclipped: `its clipping mesh ${ref} is not an object of this model` };
  if (target.type !== "model") return { clip: null, unclipped: `its clipping mesh is of type ${target.type}, not a mesh of type model` };
  if (target.hasLattice) return { clip: null, unclipped: "its clipping mesh holds a beam lattice" };
  let solid = solids.get(ref);
  if (solid === undefined) {
    solid = solidOf(target, part);
    solids.set(ref, solid);
  }
  if (typeof solid === "string") return { clip: null, unclipped: `its clipping mesh is not closed: ${solid}` };
  return { clip: { mode, solid }, unclipped: null };
}

/**
 * The beam lattices of one object, drawn once every object of its part is read (a clipping mesh is another
 * object of the same part). The lattice records where its triangles start, the object it is represented by,
 * and whether it is clipped (and by what mode), or why it is not.
 */
function addLattices(part: ModelPart, id: string, obj: ObjectDef, el: XmlNode, solids: Map<string, Solid | string>): void {
  for (const mesh of kids(el, "mesh"))
    for (const lattice of kids(mesh, "beamlattice")) {
      // the older name of the clipping mode is `clipping`; the spec names it `clippingmode`
      const mode = attr(lattice, "clippingmode") ?? attr(lattice, "clipping") ?? "none";
      const { clip, unclipped } = clipOf(part, id, lattice, mode, solids);
      obj.lattice = { from: obj.tris.length, representation: attr(lattice, "representationmesh"), clipMode: clip?.mode ?? null, unclipped };
      latticeTriangles(lattice, obj, clip);
    }
}

/** One model part: its objects and colour and texture resources, and (for the root model) its build items. */
function readModel(root: XmlNode): { part: ModelPart; build: BuildItem[] } {
  const part: ModelPart = { objects: new Map(), colours: new Map(), images: new Map(), texGroups: new Map(), multi: new Map(), composite: new Map() };
  const latticed: [string, ObjectDef, XmlNode][] = [];
  for (const res of kids(root, "resources"))
    for (const el of res.children) {
      const id = attr(el, "id");
      if (id === null) continue;
      const name = local(el.name);
      if (name === "basematerials") part.colours.set(id, kids(el, "base").map((b) => hexColour(attr(b, "displaycolor"))));
      else if (name === "colorgroup") part.colours.set(id, kids(el, "color").map((c) => hexColour(attr(c, "color"))));
      else if (name === "texture2d") {
        const path = attr(el, "path");
        if (path !== null) part.images.set(id, normal(path));
      } else if (name === "multiproperties") {
        const pids = (attr(el, "pids") ?? "").split(/\s+/).filter((x) => x !== "");
        part.multi.set(id, { pids, combos: kids(el, "multi").map((m) => (attr(m, "pindices") ?? "").split(/\s+/).map(Number)) });
      } else if (name === "compositematerials") {
        const matid = attr(el, "matid");
        const indices = (attr(el, "matindices") ?? "").split(/\s+/).map(Number);
        if (matid !== null)
          part.composite.set(id, {
            matid,
            dominant: kids(el, "composite").map((c) => {
              const shares = (attr(c, "values") ?? "").split(/\s+/).map(Number);
              let best = 0;
              shares.forEach((v, k) => {
                if (v > (shares[best] ?? -Infinity)) best = k;
              });
              return indices[best] ?? NaN;
            }),
            mixed: kids(el, "composite").map((c) => (attr(c, "values") ?? "").split(/\s+/).filter((v) => Number(v) > 0).length > 1),
          });
      } else if (name === "texture2dgroup") {
        const texid = attr(el, "texid");
        if (texid !== null) part.texGroups.set(id, { texid, uvs: kids(el, "tex2coord").map((c) => [Number(attr(c, "u")), Number(attr(c, "v"))]) });
      } else if (name === "object") {
        const obj = readObject(el);
        part.objects.set(id, obj);
        latticed.push([id, obj, el]);
      }
    }
  // a beam lattice is drawn once every object of the part is read: its clipping mesh is another object of the part
  const solids = new Map<string, Solid | string>();
  for (const [id, obj, el] of latticed) addLattices(part, id, obj, el, solids);
  const build: BuildItem[] = [];
  for (const b of kids(root, "build"))
    for (const item of kids(b, "item")) {
      const objectId = attr(item, "objectid");
      if (objectId !== null) build.push({ objectId, matrix: matrixOf(attr(item, "transform")), path: attr(item, "path"), label: attr(item, "partnumber") });
    }
  return { part, build };
}

/** A part name as the package's keys hold it: lower case, no leading slash, forward slashes. */
function normal(name: string): string {
  return name.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
}

/** The package's files by normal name, and the name of its root model part. */
function packageOf(bytes: Uint8Array): { files: Map<string, () => Uint8Array>; rootName: string } {
  let entries: Map<string, () => Uint8Array>;
  try {
    entries = unzip(bytes);
  } catch {
    throw new Error("not a 3MF file (it isn't a zip package)");
  }
  const files = new Map<string, () => Uint8Array>();
  for (const [name, get] of entries) files.set(normal(name), get);
  let rootName: string | null = null;
  const rels = files.get("_rels/.rels");
  if (rels) {
    for (const r of kids(parseXml(new TextDecoder().decode(rels())), "Relationship")) {
      const target = attr(r, "Target");
      if (target && /\/3dmodel$/i.test(attr(r, "Type") ?? "")) {
        rootName = normal(target);
        break;
      }
    }
  }
  if (rootName === null || !files.has(rootName)) rootName = files.has("3d/3dmodel.model") ? "3d/3dmodel.model" : null;
  if (rootName === null) rootName = [...files.keys()].find((n) => n.endsWith(".model")) ?? null;
  if (rootName === null) throw new Error("not a 3MF file (no 3D model part in the package)");
  return { files, rootName };
}

/** A PNG or JPEG's type from its first bytes, or null (3MF textures are one of the two). */
function imageMime(b: Uint8Array): "image/png" | "image/jpeg" | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/** The last part of a package name: the file's own name. */
function baseName(path: string): string {
  return path.split("/").pop() ?? path;
}

/**
 * A 3MF file's triangles as parts. Each object's triangles are placed by its build items and their
 * components, split by colour and texture; parts keep the file's units, with the frame giving
 * millimetres per unit. Throws when the file is not a 3MF package or holds no meshes.
 */
export function parse3mf(bytes: Uint8Array): MeshModel {
  const { files, rootName } = packageOf(bytes);
  const cache = new Map<string, { part: ModelPart; build: BuildItem[]; unit: string | null; required: string | null }>();
  const load = (key: string): { part: ModelPart; build: BuildItem[]; unit: string | null; required: string | null } => {
    let m = cache.get(key);
    if (!m) {
      const get = files.get(key);
      if (!get) throw new Error(`not a 3MF file (no model part named ${key})`);
      const root = parseXml(new TextDecoder().decode(get()));
      const read = readModel(root);
      m = { part: read.part, build: read.build, unit: attr(root, "unit"), required: attr(root, "requiredextensions") };
      cache.set(key, m);
    }
    return m;
  };
  const rootModel = load(rootName);
  // the extensions the file needs, by their prefixes: secure content can't be read, and the others are read in part
  const required = (rootModel.required ?? "").split(/\s+/).filter((x) => x !== "");
  if (required.includes("sc")) throw new Error("this 3MF file is secure content (encrypted parts), which isn't read");
  const unitName = (rootModel.unit ?? "millimeter").toLowerCase();
  // own keys only: UNIT_MM["constructor"] is Object's constructor, not a unit
  const knownUnit = Object.hasOwn(UNIT_MM, unitName);
  const mm = knownUnit ? UNIT_MM[unitName]! : 1;
  const warnings: string[] = [];
  if (!knownUnit) warnings.push(`the file's unit ${rootModel.unit} is not one 3MF names, so its sizes are taken as millimetres`);

  // the kinds come from the file (an object's type), so they are counted in a Map, never an object's keys
  const skippedCounts = new Map<string, number>();
  const count = (kind: string, n = 1): void => {
    if (n > 0) skippedCounts.set(kind, (skippedCounts.get(kind) ?? 0) + n);
  };
  // the textures the file's images make, one per image, and the faces it could not texture
  const textures: MeshTexture[] = [];
  const textureIndex = new Map<string, number>();
  const textureOf = (path: string): number => {
    const made = textureIndex.get(path);
    if (made !== undefined) return made;
    let index = -1;
    const bytes = files.get(path)?.();
    const mime = bytes ? imageMime(bytes) : null;
    if (!bytes) warnings.push(`texture image ${baseName(path)} is not in the package, so its faces are drawn plain`);
    else if (!mime) warnings.push(`texture image ${baseName(path)} is not a PNG or JPEG, so its faces are drawn plain`);
    else {
      textures.push({ name: baseName(path), image: bytes, mime, size: 1 });
      index = textures.length - 1;
    }
    textureIndex.set(path, index);
    return index;
  };
  let plainCorners = 0;
  let slicedDrawn = 0;
  let latticeBeams = 0;
  let latticeBalls = 0;
  let latticeCaps = 0;
  let represented = 0;
  let clippedLattices = 0;
  let beamsCut = 0;
  let beamsDropped = 0;
  let ballsDropped = 0;
  let beamsShort = 0;
  const unclipped = new Map<string, number>();
  let gradients = 0;
  let tiled = 0;
  let mixed = 0;
  const acc = new Map<string, { group: string | undefined; name: string; color: Rgba | null; texture: number | undefined; faces: number[][]; uvs: number[][] }>();

  // the build's items; without any, the objects that no other object places
  let items = rootModel.build;
  if (items.length === 0) {
    const placed = new Set<string>();
    for (const o of rootModel.part.objects.values()) for (const c of o.components) if (c.path === null) placed.add(c.objectId);
    items = [...rootModel.part.objects.keys()]
      .filter((id) => !placed.has(id))
      .map((id) => ({ objectId: id, matrix: matrixOf(null), path: null, label: null }));
  }
  const grouped = items.length > 1;

  /** Adds an object's triangles, placed by `m`, to the accumulated parts; its components recurse. */
  const emit = (partKey: string, part: ModelPart, id: string, m: number[], inherited: Rgba | null, group: string, depth: number, stack: string[]): void => {
    const key = `${partKey}#${id}`;
    const obj = part.objects.get(id);
    if (!obj || depth > MAX_DEPTH || stack.includes(key)) {
      count("component");
      return;
    }
    if (!PRINTED.has(obj.type)) {
      count(obj.type);
      return;
    }
    // a lattice its file says a representation mesh shows is drawn as that mesh, not as its beams
    const rep = obj.lattice?.representation ?? null;
    const shown = rep !== null && rep !== id && part.objects.has(rep);
    if (shown) represented++;
    else {
      latticeBeams += obj.beams;
      latticeBalls += obj.balls;
      latticeCaps += obj.caps;
      beamsShort += obj.beamsShort;
      if (obj.lattice?.clipMode) {
        clippedLattices++;
        beamsCut += obj.beamsCut;
        beamsDropped += obj.beamsDropped;
        ballsDropped += obj.ballsDropped;
      }
      if (obj.lattice?.unclipped) unclipped.set(obj.lattice.unclipped, (unclipped.get(obj.lattice.unclipped) ?? 0) + 1);
    }
    if (obj.sliced) {
      // a slice stack's own mesh is its low-resolution shape; the slices themselves are not read
      if (obj.tris.length === 0) count("slice stack");
      else slicedDrawn++;
    }
    const flip = det3(m) < 0;
    const own = colourOf(part, obj.pid, obj.pindex) ?? inherited;
    // the object's own triangles, less its lattice's when the representation mesh stands for it
    const own3 = shown ? obj.tris.slice(0, obj.lattice?.from ?? obj.tris.length) : obj.tris;
    for (const t of own3) {
      const [a, b, c] = t.v;
      if (!([a, b, c].every((v) => usable(obj, v)) && a !== b && b !== c && a !== c)) {
        count("bad face");
        continue;
      }
      const corners = [a, b, c].map((v) => apply(m, obj.xyz[3 * v], obj.xyz[3 * v + 1], obj.xyz[3 * v + 2]));
      // a texture group names an image and a tex2coord for each corner; a texture group is not a colour
      const tg = t.pid === null ? undefined : part.texGroups.get(t.pid);
      let texture: number | undefined;
      let uv: number[][] | undefined;
      if (tg) {
        const at = t.p.map((i) => tg.uvs[i]);
        const image = part.images.get(tg.texid);
        if (at.some((x) => x === undefined || !Number.isFinite(x[0]) || !Number.isFinite(x[1])) || image === undefined) {
          plainCorners++;
        } else {
          const index = textureOf(image);
          if (index >= 0) {
            texture = index;
            uv = at as number[][];
            // a coordinate past the image's edge is tiled, or clamped, by the file's tile style, which is not read
            if (uv.some((c) => c[0] < 0 || c[0] > 1 || c[1] < 0 || c[1] > 1)) tiled++;
          } else plainCorners++;
        }
      }
      // each corner's colour (p1, p2, p3); a triangle whose corners differ takes their mean, as a part has one colour
      const cornerColours = t.p.map((i) => resolveColour(part, t.pid, i));
      let picked = cornerColours[0];
      const seen = cornerColours.map((c) => c.colour).filter((c): c is Rgba => c !== null);
      if (texture === undefined && seen.length > 1 && seen.some((c) => c.r !== seen[0].r || c.g !== seen[0].g || c.b !== seen[0].b || c.a !== seen[0].a)) {
        picked = { colour: meanOf(seen), mixed: cornerColours[0].mixed };
        gradients++;
      }
      if (picked.mixed) mixed++;
      const colour = texture !== undefined ? null : (picked.colour ?? own);
      // a mirrored placement turns the triangle inside out: its winding is put back, and its corners' coordinates with it
      const order = flip ? [0, 2, 1] : [0, 1, 2];
      const placed = order.map((i) => corners[i]);
      const name = obj.name ?? group;
      const colourKey = colour ? `${colour.r},${colour.g},${colour.b},${colour.a}` : "-";
      const k = `${group}\u0001${name}\u0001${texture ?? "-"}\u0001${colourKey}`;
      let entry = acc.get(k);
      if (!entry) acc.set(k, (entry = { group: grouped ? group : undefined, name, color: colour, texture, faces: [], uvs: [] }));
      entry.faces.push(placed.flat());
      if (texture !== undefined && uv) entry.uvs.push(order.flatMap((i) => uv[i]));
    }
    if (shown && rep !== null) emit(partKey, part, rep, m, own, group, depth + 1, [...stack, key]);
    for (const comp of obj.components) {
      const next = comp.path === null ? partKey : normal(comp.path);
      emit(next, comp.path === null ? part : load(next).part, comp.objectId, mul(comp.matrix, m), own, group, depth + 1, [...stack, key]);
    }
  };

  for (const item of items) {
    const next = item.path === null ? rootName : normal(item.path);
    const part = load(next).part;
    const obj = part.objects.get(item.objectId);
    const group = item.label ?? obj?.name ?? `Object ${item.objectId}`;
    emit(next, part, item.objectId, item.matrix, null, group, 0, []);
  }
  if (latticeBeams || latticeBalls) warnings.push(`${latticeBeams.toLocaleString("en")} lattice ${latticeBeams === 1 ? "beam is" : "beams are"} drawn as six-sided struts${latticeCaps ? `, ${latticeCaps.toLocaleString("en")} ${latticeCaps === 1 ? "end" : "ends"} capped with ${latticeCaps === 1 ? "a sphere or half sphere" : "spheres or half spheres"}` : ""}${latticeBalls ? `, and ${latticeBalls.toLocaleString("en")} ${latticeBalls === 1 ? "ball" : "balls"} as octahedra` : ""}`);
  if (beamsShort) warnings.push(`${beamsShort.toLocaleString("en")} lattice ${beamsShort === 1 ? "beam is" : "beams are"} shorter than the lattice's minlength and ignored`);
  if (represented) warnings.push(`${represented.toLocaleString("en")} ${represented === 1 ? "lattice is" : "lattices are"} drawn from ${represented === 1 ? "its" : "their"} representation ${represented === 1 ? "mesh" : "meshes"}, not from the beams`);
  if (clippedLattices) warnings.push(`${clippedLattices.toLocaleString("en")} ${clippedLattices === 1 ? "lattice is" : "lattices are"} clipped by ${clippedLattices === 1 ? "its" : "their"} clipping mesh: ${beamsCut.toLocaleString("en")} ${beamsCut === 1 ? "beam" : "beams"} cut, ${beamsDropped.toLocaleString("en")} ${beamsDropped === 1 ? "beam" : "beams"} and ${ballsDropped.toLocaleString("en")} ${ballsDropped === 1 ? "ball" : "balls"} dropped`);
  for (const [reason, n] of unclipped) warnings.push(`${n.toLocaleString("en")} ${n === 1 ? "lattice is" : "lattices are"} drawn whole, not clipped: ${reason}`);
  if (gradients) warnings.push(`${gradients.toLocaleString("en")} ${gradients === 1 ? "triangle changes" : "triangles change"} colour across ${gradients === 1 ? "its" : "their"} corners, drawn in the mean of the corners' colours`);
  if (acc.size === 0) throw new Error(beamsDropped || ballsDropped ? "the clipping mesh drops every beam and ball of the lattices in this 3MF file, so nothing is left to draw" : "no meshes in this 3MF file");
  if (mixed) warnings.push(`${mixed.toLocaleString("en")} ${mixed === 1 ? "triangle mixes" : "triangles mix"} colours, which a part can't show, so ${mixed === 1 ? "it is" : "they are"} drawn in the first`);
  if (tiled) warnings.push(`${tiled.toLocaleString("en")} ${tiled === 1 ? "triangle has" : "triangles have"} texture coordinates past the image's edge; the file's tile style is not read, so their tiling is not drawn`);
  if (slicedDrawn) warnings.push(`${slicedDrawn.toLocaleString("en")} ${slicedDrawn === 1 ? "object is" : "objects are"} built from slices: drawn from ${slicedDrawn === 1 ? "its" : "their"} own mesh, the slices are not read`);
  const partial: Record<string, string> = { b: "the beam lattice extension (its beams are drawn as struts with their caps, and clipped by a closed clipping mesh)", s: "the slice extension (a slice stack is drawn from its own mesh)", d: "the displacement extension (its maps are not applied)" };
  for (const prefix of required) if (Object.hasOwn(partial, prefix)) warnings.push(`the file needs ${partial[prefix]}`);
  if (plainCorners) warnings.push(`${plainCorners.toLocaleString("en")} ${plainCorners === 1 ? "triangle's texture is" : "triangles' textures are"} not read, so drawn plain`);

  // an object split into several colours names its parts "name 1", "name 2"…
  const keyOf = (e: { group: string | undefined; name: string }): string => `${e.group ?? ""}\u0001${e.name}`;
  const perName = new Map<string, number>();
  for (const e of acc.values()) perName.set(keyOf(e), (perName.get(keyOf(e)) ?? 0) + 1);
  const numbered = new Map<string, number>();
  const parts: MeshPart[] = [...acc.values()].map((e) => {
    const k = keyOf(e);
    let name = e.name;
    if ((perName.get(k) ?? 0) > 1) {
      const n = (numbered.get(k) ?? 0) + 1;
      numbered.set(k, n);
      name = `${e.name} ${n}`;
    }
    const out: MeshPartDraft = { name, faces: e.faces };
    if (e.group !== undefined) out.group = e.group;
    if (e.texture !== undefined) {
      out.texture = e.texture;
      out.uvs = e.uvs;
    } else if (e.color) {
      out.color = { r: e.color.r / 255, g: e.color.g / 255, b: e.color.b / 255 };
      if (e.color.a < 255) out.opacity = e.color.a / 255;
    }
    return flatPart(out);
  });
  return {
    parts,
    skipped: Object.fromEntries(skippedCounts),
    frame: { mm, yUp: false },
    ...(textures.length ? { textures } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}
