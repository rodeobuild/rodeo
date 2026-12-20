// Collada (.dae, the XML 3D format SketchUp exports and imports) and its packages: KMZ (a zipped Collada
// model with a KML wrapper) and ZAE (a zipped Collada model with a META-INF manifest naming its root), the
// reading side, no DOM. parseCollada places the visual scene the file names (else its first) through its
// node transforms: matrix, translate, rotate, scale, lookat and skew in document order, with instance_node (a component
// instanced anywhere, nested or many times, as SketchUp writes every component), instance_geometry and
// instance_controller (at its skin's bind shape; a morph controller places nothing and is counted). A scene
// that uses instance_node, or a file with lines, comes back as a tree instead, z up: each node it instances
// is a symbol of what the node holds, read once, and each instance_node an instance placing it. Meshes are
// read as triangles, polylists, polygons (a polygon with holes is cut into triangles around them), and
// tristrips and trifans as triangles; lines and linestrips come back as the tree's lines. Each part is one
// node instance's geometry for one material, coloured by the material's diffuse colour, or textured when
// the diffuse is a picture (its image read from the package, or embedded as a data: URI). Faces with vertex
// colours (a COLOR input) are split by colour into parts of their own. Transparency gives a part's opacity. Cameras (instance_camera) come back as views. Each instance_light comes back as a light in its node's frame, except an ambient one and one under a component, which are counted (see lightOf); skeletons are not read.
// The file's unit and up axis come back as `frame`; an X-up file is turned to y up here.

import { pictureOf } from "@rodeo.build/codecs";
import { flatPart, placementOf, type MeshLight, type MeshLine, type MeshPartDraft, type MeshTexture, type MeshTreeInstance, type MeshView } from "@rodeo.build/format";
import { treeTop, type MeshFile, type MeshTree, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { attr, child, childrenNamed, findAll, parseXml, type XmlNode } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * One face before placement: its corners as flat x, y, z in the file's own units and axes, and for each
 * TEXCOORD set (the `set` of its input) the flat (u, v) pairs of its corners, where the face has that set.
 */
interface Face {
  pos: number[];
  uv: Map<number, number[]>;
  /** the mean of its corners' COLOR (r, g, b, a, 0 to 1), when its primitive has a COLOR input */
  rgba?: number[];
  /** which of its Local's colour groups it falls in, when it has a colour */
  group?: number;
}

/** A material symbol's faces and lines before placement (a line is its corners' flat x, y, z). */
interface Local {
  symbol: string;
  faces: Face[];
  lines: number[][];
  /** the mean colour (r, g, b, a) of each colour group its faces fall in, when they have colours */
  colours?: number[][];
}

const IDENTITY: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** X up turned to y up: x, y, z become z, x, y */
const X_UP_TO_Y_UP: number[] = [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1];
/** Y up turned to z up: x, y, z become x, -z, y */
const Y_UP_TO_Z_UP: number[] = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
/** the shading elements of a COMMON profile whose colour and picture are read */
const SHADING = new Set(["phong", "lambert", "blinn", "constant"]);
/** the deepest node nesting followed (a component instanced inside itself stops here) */
const MAX_DEPTH = 64;
/** the most corners a polygon with holes is triangulated over (the cutting is quadratic in corners) */
const MAX_HOLED = 1500;
/** a vertex colour channel is cut into this many steps when faces are grouped by colour */
const COLOUR_STEPS = 4;
/** the most colour groups one material's faces are split into (the rest join the nearest) */
const MAX_COLOUR_PARTS = 16;
/** how far from a right angle (as a cosine) skew axes may be and still be read */
const SKEW_RIGHT_ANGLE = 1e-6;
/** the image types a texture can be (the reader's MeshTexture mimes, by file extension) */
const MIME_OF_EXT: Record<string, MeshTexture["mime"]> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp" };

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** Adds to a skipped count. */
function note(skipped: Record<string, number>, kind: string, n = 1): void {
  skipped[kind] = (skipped[kind] ?? 0) + n;
}

/**
 * A number as the file writes it. A decimal comma between digits ("0,000000", as a European-locale exporter
 * writes it) is read as a point: the file is not valid Collada, but the comma can mean nothing else here.
 */
function numberOf(text: string | undefined): number {
  return Number((text ?? "").trim().replace(/(\d),(\d)/g, "$1.$2"));
}

/** The numbers in a text, split on any white space (see numberOf for the decimal comma). */
function numbers(text: string): number[] {
  const t = text.trim();
  return t ? t.split(/\s+/).map(numberOf) : [];
}

/** The count attribute of a primitive, at least 1. */
function countOf(el: XmlNode): number {
  const n = Number(el.attrs.count);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** The id an internal reference ("#id") names, else undefined. */
function ref(url: string | undefined): string | undefined {
  return url?.startsWith("#") ? url.slice(1) : undefined;
}

/**
 * A node's own label: the name the Rodeo writer kept whole in its extra (a name the schema's NCName could not
 * carry), else its name, else its id.
 */
function nameOf(n: XmlNode): string | undefined {
  const kept = childrenNamed(child(n, "extra"), "technique").find((t) => t.attrs.profile === "Rodeo");
  const title = child(kept, "title")?.text;
  if (title) return title;
  return n.attrs.name || n.attrs.id || undefined;
}

/** The elements by their id; the first with an id keeps it. */
function byId(list: XmlNode[]): Map<string, XmlNode> {
  const out = new Map<string, XmlNode>();
  for (const n of list) if (n.attrs.id && !out.has(n.attrs.id)) out.set(n.attrs.id, n);
  return out;
}

/** 0, 1, ... n - 1 offset by `from`. */
function range(from: number, n: number): number[] {
  return Array.from({ length: Math.max(0, n) }, (_, k) => from + k);
}

/** A 4 × 4 matrix given as sixteen numbers (row-major, as Collada writes it), else the identity. */
function matrixOf(el: XmlNode | undefined): number[] {
  const v = numbers(el?.text ?? "");
  return v.length === 16 && v.every(Number.isFinite) ? v : IDENTITY;
}

/** a · b, both 4 × 4 row-major */
function mul(a: number[], b: number[]): number[] {
  const out = new Array<number>(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[4 * r + k] * b[4 * k + c];
      out[4 * r + c] = s;
    }
  }
  return out;
}

/** The determinant of a 4 × 4's 3 × 3 part: negative when the transform mirrors. */
function det3(m: number[]): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/** A rotation of `degrees` about the axis (x, y, z), right-handed. */
function rotation(x: number, y: number, z: number, degrees: number): number[] {
  const len = Math.hypot(x, y, z);
  if (!(len > 0)) return IDENTITY;
  const ax = x / len;
  const ay = y / len;
  const az = z / len;
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  return [
    t * ax * ax + c, t * ax * ay - s * az, t * ax * az + s * ay, 0,
    t * ax * ay + s * az, t * ay * ay + c, t * ay * az - s * ax, 0,
    t * ax * az - s * ay, t * ay * az + s * ax, t * az * az + c, 0,
    0, 0, 0, 1,
  ];
}

/** A 3-vector's unit vector; null when it has no length. */
function unit(v: number[]): number[] | null {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n > 0 && Number.isFinite(n) ? [v[0] / n, v[1] / n, v[2] / n] : null;
}

function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * A `lookat` (eye, interest point, up) as the frame of something standing at the eye and looking at the
 * point: its -z towards the point, its +y the up direction made square to that, its +x their cross product
 * (gluLookAt's camera turned into a placement, as assimp and three.js read it). Null when the eye is the
 * point or the up direction runs along the line of sight.
 */
function lookAt(v: number[]): number[] | null {
  const eye = v.slice(0, 3);
  const back = unit([eye[0] - v[3], eye[1] - v[4], eye[2] - v[5]]);
  const up = unit(v.slice(6, 9));
  if (!back || !up) return null;
  const x = unit(cross(up, back));
  if (!x) return null;
  const y = cross(back, x);
  return [x[0], y[0], back[0], eye[0], x[1], y[1], back[1], eye[1], x[2], y[2], back[2], eye[2], 0, 0, 0, 1];
}

/**
 * A `skew` (angle in degrees, rotation axis, translation axis) as RenderMan's RiSkew, which Collada takes it
 * from: each point moves along the translation axis by tan(angle) times its distance along the rotation axis
 * (RiSkew(45, 0, 1, 0, 1, 0, 0) moves x by y). Read only when the two axes are at right angles; null
 * otherwise, or for an angle of 90 degrees or more.
 */
function skewOf(v: number[]): number[] | null {
  const along = unit(v.slice(1, 4));
  const move = unit(v.slice(4, 7));
  if (!along || !move || Math.abs(along[0] * move[0] + along[1] * move[1] + along[2] * move[2]) > SKEW_RIGHT_ANGLE) return null;
  if (!(Math.abs(v[0]) < 90)) return null;
  const t = Math.tan((v[0] * Math.PI) / 180);
  const m = [...IDENTITY];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[4 * r + c] += t * move[r] * along[c];
  return m;
}

/** A node's own transform: its transform elements multiplied in the order they are written. A lookat or skew that can't be read is counted and left out. */
function transformOf(node: XmlNode, skipped?: Record<string, number>): number[] {
  let m = IDENTITY;
  for (const t of node.children) {
    const v = numbers(t.text);
    if (t.name === "matrix") m = mul(m, matrixOf(t));
    else if (t.name === "lookat" || t.name === "skew") {
      const n = t.name === "lookat" ? 9 : 7;
      const made = v.length >= n && v.slice(0, n).every(Number.isFinite) ? (t.name === "lookat" ? lookAt(v) : skewOf(v)) : null;
      if (made) m = mul(m, made);
      else if (skipped) note(skipped, t.name === "lookat" ? "unreadable lookat" : "unreadable skew");
    }
    else if (t.name === "translate" && v.length >= 3 && v.slice(0, 3).every(Number.isFinite)) {
      m = mul(m, [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1]);
    } else if (t.name === "scale" && v.length >= 3 && v.slice(0, 3).every(Number.isFinite)) {
      m = mul(m, [v[0], 0, 0, 0, 0, v[1], 0, 0, 0, 0, v[2], 0, 0, 0, 0, 1]);
    } else if (t.name === "rotate" && v.length >= 4 && v.slice(0, 4).every(Number.isFinite)) {
      m = mul(m, rotation(v[0], v[1], v[2], v[3]));
    }
  }
  return m;
}

/** A flat list of x, y, z corners put through a 4 × 4 (its affine part), in reverse corner order when the transform mirrors. */
function placeFace(face: number[], m: number[], flip: boolean): number[] {
  const n = face.length / 3;
  const out = new Array<number>(face.length);
  for (let i = 0; i < n; i++) {
    const j = 3 * (flip ? n - 1 - i : i);
    const x = face[j];
    const y = face[j + 1];
    const z = face[j + 2];
    out[3 * i] = m[0] * x + m[1] * y + m[2] * z + m[3];
    out[3 * i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    out[3 * i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  return out;
}

/** A corner's (u, v) pairs in the same order as its corners (reversed with a mirroring transform, as its corners are). */
function uvOf(uv: number[], flip: boolean): number[] {
  const n = uv.length / 2;
  const out = new Array<number>(uv.length);
  for (let i = 0; i < n; i++) {
    const j = 2 * (flip ? n - 1 - i : i);
    out[2 * i] = uv[j];
    out[2 * i + 1] = uv[j + 1];
  }
  return out;
}

/** The values of a float source, `dims` to each element, read through its accessor's stride and offset; `axes` names each dimension's param, by aliases. */
function floatsFrom(source: XmlNode | undefined, axes: string[][]): Float64Array | null {
  const floats = child(source, "float_array");
  if (!floats) return null;
  const values = numbers(floats.text);
  const acc = child(child(source, "technique_common"), "accessor");
  const dims = axes.length;
  const stride = Math.max(dims, Number(acc?.attrs.stride) || dims);
  const offset = Number(acc?.attrs.offset) || 0;
  const declared = Number(acc?.attrs.count) || Math.floor(values.length / stride);
  const names = childrenNamed(acc, "param").map((p) => p.attrs.name ?? "");
  // where each dimension sits among the accessor's params (in order when they are not named)
  const at = axes.map((aliases, dflt) => {
    for (const a of aliases) {
      const k = names.indexOf(a);
      if (k >= 0 && k < stride) return k;
    }
    return dflt;
  });
  const n = Math.max(0, Math.min(declared, Math.floor((values.length - offset) / stride)));
  const out = new Float64Array(dims * n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < dims; k++) out[dims * i + k] = values[offset + i * stride + at[k]];
  }
  return out;
}

/**
 * Whether a planar face is convex: every corner turns the same way as the face's normal (Newell's), so a fan
 * from its first corner covers it. A concave face is cut by triangulate instead.
 */
function convexFace(pos: number[]): boolean {
  const n = pos.length / 3;
  const N = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const a = 3 * i;
    const b = 3 * ((i + 1) % n);
    N[0] += (pos[a + 1] - pos[b + 1]) * (pos[a + 2] + pos[b + 2]);
    N[1] += (pos[a + 2] - pos[b + 2]) * (pos[a] + pos[b]);
    N[2] += (pos[a] - pos[b]) * (pos[a + 1] + pos[b + 1]);
  }
  const nn = Math.hypot(N[0], N[1], N[2]);
  if (!(nn > 0)) return true;
  for (let i = 0; i < n; i++) {
    const a = 3 * i;
    const b = 3 * ((i + 1) % n);
    const c = 3 * ((i + 2) % n);
    const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
    const e2 = [pos[c] - pos[b], pos[c + 1] - pos[b + 1], pos[c + 2] - pos[b + 2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const turn = cr[0] * N[0] + cr[1] * N[1] + cr[2] * N[2];
    if (turn < -1e-12 * nn * Math.hypot(cr[0], cr[1], cr[2])) return false;
  }
  return true;
}

/** Each corner of a face in `ks`, as a face of its own. */
function subFace(f: Face, ks: number[]): Face {
  const uv = new Map<number, number[]>();
  for (const [set, pairs] of f.uv) {
    const next: number[] = [];
    for (const k of ks) next.push(pairs[2 * k], pairs[2 * k + 1]);
    uv.set(set, next);
  }
  return { pos: ks.flatMap((k) => [f.pos[3 * k], f.pos[3 * k + 1], f.pos[3 * k + 2]]), uv, ...(f.rgba ? { rgba: f.rgba } : {}) };
}

/**
 * A Local's faces grouped by colour, as the PLY reader does: each channel cut into COLOUR_STEPS, the
 * MAX_COLOUR_PARTS groups with most faces kept and the rest joined to the nearest. Sets each coloured face's
 * group and the Local's mean colour per group.
 */
function groupColours(local: Local): void {
  const cellOf = (c: number[]): number => c.slice(0, 3).reduce((key, v) => key * COLOUR_STEPS + Math.min(COLOUR_STEPS - 1, Math.floor(v * COLOUR_STEPS)), 0);
  const cells = new Map<number, { n: number; sum: number[] }>();
  for (const f of local.faces) {
    if (!f.rgba) continue;
    const key = cellOf(f.rgba);
    const cell = cells.get(key) ?? { n: 0, sum: [0, 0, 0, 0] };
    cells.set(key, cell);
    cell.n++;
    for (let k = 0; k < 4; k++) cell.sum[k] += f.rgba[k];
  }
  if (!cells.size) return;
  const ranked = [...cells].sort((a, b) => b[1].n - a[1].n || a[0] - b[0]);
  const kept = ranked.slice(0, MAX_COLOUR_PARTS);
  const groupOf = new Map<number, number>();
  kept.forEach(([key], i) => groupOf.set(key, i));
  const means = kept.map(([, c]) => c.sum.map((s) => s / c.n));
  for (const [key, c] of ranked.slice(MAX_COLOUR_PARTS)) {
    const m = c.sum.map((s) => s / c.n);
    let best = 0;
    let bestD = Infinity;
    means.forEach((k, i) => {
      const d = (k[0] - m[0]) ** 2 + (k[1] - m[1]) ** 2 + (k[2] - m[2]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    groupOf.set(key, best);
  }
  // each group's colour is the mean of the faces that end up in it
  const sums = means.map(() => ({ n: 0, sum: [0, 0, 0, 0] }));
  for (const f of local.faces) {
    if (!f.rgba) continue;
    f.group = groupOf.get(cellOf(f.rgba))!;
    const s = sums[f.group];
    s.n++;
    for (let k = 0; k < 4; k++) s.sum[k] += f.rgba[k];
  }
  local.colours = sums.map((s) => s.sum.map((v) => v / Math.max(1, s.n)));
}

/**
 * A polygon with holes cut into triangles, by ear clipping in the plane the outer ring lies in (the axis its
 * normal points most along is dropped). `pos` is the corners' flat x, y, z; `rings` are corner indices, the
 * outer ring first. Triangles keep the outer ring's winding. Null when a hole can't be joined to the ring
 * or the ring can't be clipped (a self-crossing outline), which the caller counts as a bad face.
 */
function triangulate(pos: number[], rings: number[][]): number[][] | null {
  const outer = rings[0];
  if (!outer || outer.length < 3) return null;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    nx += (pos[3 * a + 1] - pos[3 * b + 1]) * (pos[3 * a + 2] + pos[3 * b + 2]);
    ny += (pos[3 * a + 2] - pos[3 * b + 2]) * (pos[3 * a] + pos[3 * b]);
    nz += (pos[3 * a] - pos[3 * b]) * (pos[3 * a + 1] + pos[3 * b + 1]);
  }
  // the 2D picture keeps the cyclic order (y, z), (z, x), (x, y) of the axes it keeps
  const [iu, iv] = Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) >= Math.abs(nz) ? [1, 2] : Math.abs(ny) >= Math.abs(nz) ? [2, 0] : [0, 1];
  const U = (k: number): number => pos[3 * k + iu];
  const V = (k: number): number => pos[3 * k + iv];
  const area = (ring: number[]): number => {
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      s += U(a) * V(b) - U(b) * V(a);
    }
    return s / 2;
  };
  const sign = Math.sign(area(outer));
  if (sign === 0) return null;
  const orient = (a: number, b: number, c: number): number => (U(b) - U(a)) * (V(c) - V(a)) - (V(b) - V(a)) * (U(c) - U(a));
  // holes run against the outer ring, so joining them to it leaves the region between them
  const holes = rings
    .slice(1)
    .filter((r) => r.length >= 3)
    .map((h) => (Math.sign(area(h)) === sign ? [...h].reverse() : h));
  // a loop, not Math.max(...): a ring of many corners would overflow the call's arguments and throw (the same maximum)
  const furthest = (r: number[]): number => {
    let m = -Infinity;
    for (const k of r) m = Math.max(m, U(k));
    return m;
  };
  holes.sort((p, q) => furthest(q) - furthest(p));
  const crosses = (a: number, b: number, c: number, d: number): boolean => {
    const d1 = orient(c, d, a);
    const d2 = orient(c, d, b);
    const d3 = orient(a, b, c);
    const d4 = orient(a, b, d);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  const edgesOf = (ring: number[]): [number, number][] => ring.map((a, i): [number, number] => [a, ring[(i + 1) % ring.length]]);

  // each hole joined to the ring by a bridge from its furthest corner to the nearest corner it can see
  let merged = outer.slice();
  for (let hi = 0; hi < holes.length; hi++) {
    const hole = holes[hi];
    let mi = 0;
    for (let i = 1; i < hole.length; i++) if (U(hole[i]) > U(hole[mi])) mi = i;
    const m = hole[mi];
    const edges = [...edgesOf(merged), ...holes.slice(hi + 1).flatMap(edgesOf)];
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < merged.length; i++) {
      const p = merged[i];
      const d = (U(p) - U(m)) ** 2 + (V(p) - V(m)) ** 2;
      if (d >= bestD) continue;
      if (edges.some(([a, b]) => a !== p && b !== p && a !== m && b !== m && crosses(m, p, a, b))) continue;
      best = i;
      bestD = d;
    }
    if (best < 0) return null;
    const rot = [...hole.slice(mi), ...hole.slice(0, mi)];
    merged = [...merged.slice(0, best + 1), ...rot, rot[0], merged[best], ...merged.slice(best + 1)];
  }
  if (merged.length > MAX_HOLED) return null;

  // ear clipping: a corner whose triangle with its neighbours is convex and holds no other corner
  const coincident = (q: number, t: number): boolean => U(q) === U(t) && V(q) === V(t);
  const inside = (q: number, a: number, b: number, c: number): boolean => {
    const s1 = orient(a, b, q);
    const s2 = orient(b, c, q);
    const s3 = orient(c, a, q);
    return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  };
  const tris: number[][] = [];
  const ring = merged.slice();
  let guard = 0;
  while (ring.length > 3) {
    if (guard++ > ring.length * ring.length * 4 + 16) return null;
    const n = ring.length;
    let progressed = false;
    for (let i = 0; i < n && !progressed; i++) {
      const a = ring[(i + n - 1) % n];
      const b = ring[i];
      const c = ring[(i + 1) % n];
      const o = orient(a, b, c);
      // a corner on a straight line adds no triangle: it is dropped from the outline
      if (o === 0) {
        ring.splice(i, 1);
        progressed = true;
        break;
      }
      if (o * sign < 0) continue;
      const blocked = ring.some((q) => q !== a && q !== b && q !== c && !coincident(q, a) && !coincident(q, b) && !coincident(q, c) && inside(q, a, b, c));
      if (blocked) continue;
      tris.push([a, b, c]);
      ring.splice(i, 1);
      progressed = true;
    }
    if (!progressed) return null;
  }
  if (ring.length === 3 && orient(ring[0], ring[1], ring[2]) !== 0) tris.push(ring.slice());
  return tris;
}

/** A mesh's primitives as local faces and lines, one entry per material symbol. Every primitive is read; a curve or a bad index is counted. */
function readMesh(mesh: XmlNode, skipped: Record<string, number>): Local[] {
  const sources = new Map<string, XmlNode>();
  for (const s of childrenNamed(mesh, "source")) if (s.attrs.id) sources.set(s.attrs.id, s);
  // each <vertices> id, to the source its POSITION input names
  const vertexSource = new Map<string, string>();
  // each <vertices> id, to the source its COLOR input names (a colour per vertex, indexed as the positions are)
  const vertexColour = new Map<string, string>();
  for (const v of childrenNamed(mesh, "vertices")) {
    const position = childrenNamed(v, "input").find((i) => i.attrs.semantic === "POSITION");
    vertexSource.set(v.attrs.id ?? "", ref(position?.attrs.source) ?? "");
    const colour = childrenNamed(v, "input").find((i) => i.attrs.semantic === "COLOR");
    if (colour) vertexColour.set(v.attrs.id ?? "", ref(colour.attrs.source) ?? "");
  }
  const floatCache = new Map<string, Float64Array | null>();
  const floatsOf = (id: string, axes: string[][]): Float64Array | null => {
    const key = `${id}|${axes.map((a) => a.join("/")).join(",")}`;
    if (!floatCache.has(key)) floatCache.set(key, floatsFrom(sources.get(id), axes));
    return floatCache.get(key) ?? null;
  };
  // a VERTEX input names a <vertices>; one that names a source directly is read as that source
  const positionsOf = (id: string): Float64Array | null => floatsOf(vertexSource.get(id) ?? id, [["X"], ["Y"], ["Z"]]);
  const uvsOf = (id: string): Float64Array | null => floatsOf(id, [["S", "U"], ["T", "V"]]);
  // a COLOR source's r, g, b and, when it has a fourth value, a
  const coloursOf = (id: string): { values: Float64Array; dims: number } | null => {
    const acc = child(child(sources.get(id), "technique_common"), "accessor");
    const names = childrenNamed(acc, "param").map((p) => p.attrs.name ?? "");
    const four = names.includes("A") || Math.max(names.length, Number(acc?.attrs.stride) || 0) >= 4;
    const axes = four ? [["R"], ["G"], ["B"], ["A"]] : [["R"], ["G"], ["B"]];
    const values = floatsOf(id, axes);
    return values ? { values, dims: axes.length } : null;
  };

  const out = new Map<string, Local>();
  const localOf = (symbol: string): Local => {
    let local = out.get(symbol);
    if (!local) {
      local = { symbol, faces: [], lines: [] };
      out.set(symbol, local);
    }
    return local;
  };

  const primitive = (prim: XmlNode): void => {
    const inputs = childrenNamed(prim, "input");
    const vertex = inputs.find((i) => i.attrs.semantic === "VERTEX");
    const pos = vertex ? positionsOf(ref(vertex.attrs.source) ?? "") : null;
    if (!vertex || !pos) {
      note(skipped, "bad face", countOf(prim));
      return;
    }
    // each corner takes one index per input; the vertex index sits at the VERTEX input's offset
    const stride = inputs.reduce((n, i) => Math.max(n, (Number(i.attrs.offset) || 0) + 1), 1);
    const vslot = Number(vertex.attrs.offset) || 0;
    const nv = pos.length / 3;
    const uvs = new Map<number, { slot: number; values: Float64Array }>();
    for (const i of inputs) {
      const set = Number(i.attrs.set) || 0;
      if (i.attrs.semantic !== "TEXCOORD" || uvs.has(set)) continue;
      const values = uvsOf(ref(i.attrs.source) ?? "");
      if (values) uvs.set(set, { slot: Number(i.attrs.offset) || 0, values });
    }
    // the primitive's first COLOR input (by set), else the one its <vertices> carries, indexed by vertex
    const colourIn = inputs.filter((i) => i.attrs.semantic === "COLOR").sort((a, b) => (Number(a.attrs.set) || 0) - (Number(b.attrs.set) || 0))[0];
    const vertexColours = vertex ? vertexColour.get(ref(vertex.attrs.source) ?? "") : undefined;
    const colourSource = colourIn ? ref(colourIn.attrs.source) : vertexColours;
    const colours = colourSource ? coloursOf(colourSource) : null;
    const colourSlot = colourIn ? Number(colourIn.attrs.offset) || 0 : -1;
    const target = localOf(prim.attrs.material ?? "");

    // the corners `cs` of a list `p` (stride numbers each) as a face; null when an index is out of range
    const faceOf = (p: number[], cs: number[]): { face: Face; vertices: number[] } | null => {
      const corners: number[] = [];
      const vertices: number[] = [];
      for (const c of cs) {
        const i = p[c * stride + vslot];
        if (!Number.isInteger(i) || i < 0 || i >= nv) return null;
        vertices.push(i);
        corners.push(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
      }
      // a set whose index is out of range is left off this face, which then draws untextured
      const uv = new Map<number, number[]>();
      for (const [set, u] of uvs) {
        const pairs: number[] = [];
        let whole = true;
        for (const c of cs) {
          const k = p[c * stride + u.slot];
          if (!Number.isInteger(k) || k < 0 || 2 * k + 1 >= u.values.length) {
            whole = false;
            break;
          }
          pairs.push(u.values[2 * k], u.values[2 * k + 1]);
        }
        if (whole) uv.set(set, pairs);
      }
      // the face's colour is the mean of its corners'; a corner whose index is out of range leaves the face uncoloured
      let rgba: number[] | undefined;
      if (colours) {
        const sum = [0, 0, 0, 0];
        let whole = true;
        for (let k = 0; k < cs.length; k++) {
          const j = colourSlot < 0 ? vertices[k] : p[cs[k] * stride + colourSlot];
          if (!Number.isInteger(j) || j < 0 || (j + 1) * colours.dims > colours.values.length) {
            whole = false;
            break;
          }
          for (let d = 0; d < 3; d++) sum[d] += colours.values[j * colours.dims + d];
          sum[3] += colours.dims === 4 ? colours.values[j * colours.dims + 3] : 1;
        }
        if (whole) rgba = sum.map((v) => clamp01(v / cs.length));
      }
      return { face: { pos: corners, uv, ...(rgba ? { rgba } : {}) }, vertices };
    };
    const add = (p: number[], cs: number[], triangle: boolean): void => {
      if (cs.length < 3) return void note(skipped, "bad face");
      const got = faceOf(p, cs);
      if (!got) return void note(skipped, "bad face");
      // a triangle with a corner repeated is a line or a point, which draws nothing: dropped, not counted
      if (triangle && new Set(got.vertices).size < 3) return;
      if (!got.face.pos.every(Number.isFinite)) return void note(skipped, "bad face");
      // a concave polygon is cut into triangles: a fan from one corner would cover what lies outside it
      if (cs.length >= 4 && !convexFace(got.face.pos)) {
        const tris = triangulate(got.face.pos, [range(0, cs.length)]);
        if (!tris) return void note(skipped, "bad face");
        for (const t of tris) target.faces.push(subFace(got.face, t));
        return;
      }
      target.faces.push(got.face);
    };
    const line = (p: number[], cs: number[]): void => {
      const got = cs.length >= 2 ? faceOf(p, cs) : null;
      if (!got) return void note(skipped, "bad face");
      target.lines.push(got.face.pos);
    };
    // a polygon with holes: its outer ring and holes cut into triangles (or kept whole when it has no holes)
    const holed = (c: XmlNode): void => {
      const outerEl = child(c, "p");
      if (!outerEl) return void note(skipped, "bad face");
      const holesEl = childrenNamed(c, "h");
      const lists = [outerEl, ...holesEl].map((el) => {
        const v = numbers(el.text);
        return v.slice(0, Math.floor(v.length / stride) * stride);
      });
      if (holesEl.length === 0) return add(lists[0], range(0, lists[0].length / stride), false);
      const all: number[] = [];
      const rings: number[][] = [];
      let total = 0;
      for (const list of lists) {
        const n = list.length / stride;
        rings.push(range(total, n));
        // a loop, not push(...list): a long list would overflow the call's arguments and throw
        for (const x of list) all.push(x);
        total += n;
      }
      const whole = faceOf(all, range(0, total));
      const tris = whole ? triangulate(whole.face.pos, rings) : null;
      if (!whole || !tris) return void note(skipped, "bad face");
      for (const t of tris) target.faces.push(subFace(whole.face, t));
    };

    if (prim.name === "triangles") {
      const p = numbers(child(prim, "p")?.text ?? "");
      // count is required by the schema; without it the triangles in p are all there is
      const n = Math.min(Math.floor(p.length / (3 * stride)), prim.attrs.count === undefined ? Infinity : Number(prim.attrs.count) || 0);
      for (let t = 0; t < n; t++) add(p, [3 * t, 3 * t + 1, 3 * t + 2], true);
    } else if (prim.name === "polylist") {
      // vcount gives each polygon's corner count; its corners follow the last polygon's in p
      const vcount = numbers(child(prim, "vcount")?.text ?? "");
      const p = numbers(child(prim, "p")?.text ?? "");
      let k = 0;
      for (const v of vcount) {
        const n = Math.max(0, Math.floor(v) || 0);
        // more corners than p holds: some index runs past p's end, so the face is bad (and range() would build n of them)
        if (n > p.length) note(skipped, "bad face");
        else add(p, range(k, n), n === 3);
        k += n;
      }
    } else if (prim.name === "polygons") {
      // one <p> a polygon; a <ph> one outer ring with holes
      for (const c of prim.children) {
        if (c.name === "p") {
          const p = numbers(c.text);
          add(p, range(0, Math.floor(p.length / stride)), false);
        } else if (c.name === "ph") holed(c);
      }
    } else if (prim.name === "tristrips") {
      // each <p> one strip: triangles alternate their winding so every one faces the way the strip runs
      for (const c of childrenNamed(prim, "p")) {
        const p = numbers(c.text);
        const n = Math.floor(p.length / stride);
        for (let i = 0; i + 2 < n; i++) add(p, i % 2 === 0 ? [i, i + 1, i + 2] : [i + 1, i, i + 2], true);
      }
    } else if (prim.name === "trifans") {
      // each <p> one fan around its first corner
      for (const c of childrenNamed(prim, "p")) {
        const p = numbers(c.text);
        const n = Math.floor(p.length / stride);
        for (let i = 1; i + 1 < n; i++) add(p, [0, i, i + 1], true);
      }
    } else if (prim.name === "lines") {
      // a list of pairs of corners, one line each
      const p = numbers(child(prim, "p")?.text ?? "");
      const n = Math.floor(p.length / stride);
      for (let i = 0; i + 1 < n; i += 2) line(p, [i, i + 1]);
    } else if (prim.name === "linestrips") {
      // each <p> one polyline through its corners
      for (const c of childrenNamed(prim, "p")) {
        const p = numbers(c.text);
        line(p, range(0, Math.floor(p.length / stride)));
      }
    }
  };

  for (const prim of mesh.children) {
    switch (prim.name) {
      case "triangles":
      case "polylist":
      case "polygons":
      case "tristrips":
      case "trifans":
      case "lines":
      case "linestrips":
        primitive(prim);
        break;
    }
  }
  const kept = [...out.values()].filter((l) => l.faces.length > 0 || l.lines.length > 0);
  for (const l of kept) groupColours(l);
  return kept;
}

/** A geometry's local faces: its mesh (or convex mesh); null when it is a curve or surface, which is left out. */
function readGeometry(geom: XmlNode, skipped: Record<string, number>): Local[] | null {
  const mesh = child(geom, "mesh") ?? child(geom, "convex_mesh");
  return mesh ? readMesh(mesh, skipped) : null;
}

/** The material each symbol of an instance is bound to, by the target's id. */
function bindingsOf(instance: XmlNode): Map<string, string> {
  const out = new Map<string, string>();
  for (const im of findAll(instance, "instance_material")) {
    const target = ref(im.attrs.target);
    if (im.attrs.symbol !== undefined && target !== undefined) out.set(im.attrs.symbol, target);
  }
  return out;
}

/** The TEXCOORD set each texture channel of an instance is bound to (bind_vertex_input); a channel not bound uses set 0. */
function channelSetsOf(instance: XmlNode): Map<string, number> {
  const out = new Map<string, number>();
  for (const bvi of findAll(instance, "bind_vertex_input")) {
    const channel = bvi.attrs.semantic;
    if (channel !== undefined && !out.has(channel)) out.set(channel, Number(bvi.attrs.input_set) || 0);
  }
  return out;
}

/** A material's COMMON shading element (phong, lambert, blinn or constant), when it has one. */
function shadingOf(material: XmlNode | undefined, effects: Map<string, XmlNode>): XmlNode | undefined {
  const effect = effects.get(ref(child(material, "instance_effect")?.attrs.url) ?? "");
  const technique = child(child(effect, "profile_COMMON"), "technique");
  return technique?.children.find((c) => SHADING.has(c.name));
}

/** A material's diffuse colour from its effect's COMMON profile; undefined when it is a texture or there is none. */
function diffuseOf(shading: XmlNode | undefined): Rgb | undefined {
  const diffuse = child(shading, "diffuse");
  if (!diffuse || child(diffuse, "texture")) return undefined;
  const v = numbers(child(diffuse, "color")?.text ?? "");
  return v.length >= 3 && v.slice(0, 3).every(Number.isFinite) ? { r: clamp01(v[0]), g: clamp01(v[1]), b: clamp01(v[2]) } : undefined;
}

/**
 * A material's opacity from its shading element's `transparent` colour and `transparency` factor, or
 * undefined when there is no `transparent`. The `opaque` attribute names the value of the colour that is
 * fully opaque: A_ONE (the default) takes the colour's alpha, RGB_ZERO takes black as opaque (one minus the
 * colour's luminance). The factor multiplies it, the spec's reading (Blender reads the same). A_ZERO (one
 * minus alpha) and RGB_ONE (luminance) are read the same way from COLLADA 1.5. Missing colour components
 * count as 1.
 *
 * One exception, for the inverted exporters: the 1.4.0 Illusoft plug-in writes an opaque white colour with
 * a factor of exactly 0 on every opaque material, which read the spec way would make those parts invisible.
 * That combination is read as opaque. Any other factor is read as the spec gives it.
 */
function opacityOf(shading: XmlNode | undefined): number | undefined {
  const tr = child(shading, "transparent");
  if (!tr) return undefined;
  const fElement = numbers(child(child(shading, "transparency"), "float")?.text ?? "")[0];
  const f = Number(fElement);
  const factor = Number.isFinite(f) ? f : 1;
  const v = numbers(child(tr, "color")?.text ?? "");
  const c = [0, 1, 2, 3].map((i) => (Number.isFinite(v[i]) ? v[i] : 1));
  const lum = 0.212671 * c[0] + 0.71516 * c[1] + 0.072169 * c[2];
  if (Number.isFinite(f) && f === 0 && (tr.attrs.opaque ?? "A_ONE") === "A_ONE" && c.every((x) => x >= 1)) return 1;
  switch (tr.attrs.opaque ?? "A_ONE") {
    case "RGB_ZERO":
      return clamp01((1 - lum) * factor);
    case "A_ZERO":
      return clamp01((1 - c[3]) * factor);
    case "RGB_ONE":
      return clamp01(lum * factor);
    default:
      return clamp01(c[3] * factor);
  }
}

/**
 * The text of a Collada file's bytes: UTF-8 (a byte order mark is dropped), or UTF-16 with its byte order mark
 * (either byte order). The XML's own encoding declaration is not read.
 */
export function decodeCollada(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  return new TextDecoder().decode(bytes);
}

/** The media type an image's type names, when it is one a texture can be. */
function mimeOfType(type: string): MeshTexture["mime"] | undefined {
  const t = type.trim().toLowerCase();
  if (t === "image/jpg") return "image/jpeg";
  return (["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"] as const).find((m) => m === t);
}

/** The decoded form of a path or URI that may hold %-escapes (left as written when it is not valid). */
function decodedPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** A matrix's inverse for a rotation-and-translation (its 3 × 3 part transposed); used to turn a placement back to the file's axes. */
function transposed(m: number[]): number[] {
  return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
}


/**
 * A library light (a `light` element's technique_common) as a MeshLight, placed by `m`, the frame its node's parts
 * go in (the file's units, the file's up axis turned), or the reason it is not placed. A point is a point. A spot
 * and a directional light shine along its node's -z, COLLADA's default. Collada has no brightness, so it is 1.
 * A spot's falloff_angle is its full cone in degrees: `spread`, with no `beam` (the edge is hard). Ambient lights
 * have no place in the drawing and are counted as skipped.
 */
function lightOf(def: XmlNode, m: number[], name: string | undefined): MeshLight | string {
  const common = child(def, "technique_common");
  const kind = (["point", "spot", "directional", "ambient"] as const).find((k) => child(common, k) !== undefined);
  if (kind === undefined) return "light with no technique";
  if (kind === "ambient") return "ambient light";
  const shape = child(common, kind);
  const c = numbers(child(shape, "color")?.text ?? "");
  const color = c.length >= 3 && c.slice(0, 3).every(Number.isFinite) ? { r: clamp01(c[0]), g: clamp01(c[1]), b: clamp01(c[2]) } : undefined;
  // the node's -z axis in the frame: minus the third column of its rotation, which is not scaled
  const col = [m[2], m[6], m[10]];
  const len = Math.hypot(col[0], col[1], col[2]);
  const shine: [number, number, number] | undefined = len > 0 ? [-col[0] / len, -col[1] / len, -col[2] / len] : undefined;
  const fall = numbers(child(shape, "falloff_angle")?.text ?? "");
  const light: MeshLight = {
    kind,
    on: true,
    brightness: 1,
    at: [m[3], m[7], m[11]],
    ...(kind !== "point" && shine ? { direction: shine } : {}),
    ...(color ? { color } : {}),
    ...(kind === "spot" && fall.length > 0 && Number.isFinite(fall[0]) && fall[0] > 0 ? { spread: Math.min(Math.PI, (fall[0] * Math.PI) / 180) } : {}),
    ...(name ? { name } : {}),
  };
  return light;
}

/**
 * Collada text (.dae): the parts of the visual scene the file names (else its first). Each part is one
 * node instance's geometry for one material, in the file's units (`frame.mm` millimetres each) and
 * axes (`frame.yUp`). `group` is the top-level node the part sits under when the scene has two or
 * more; when it has one, the child node it sits under (SketchUp's "SketchUp" root holds the model).
 * A part is named after the node that places its geometry (for a component, the node that instances
 * it), else that node's id, else the geometry's name. A scene that uses instance_node, and any file
 * with lines, is a tree, z up, grouped the same way (but a node under the one top node that only places
 * one thing is not a group): the nodes it instances are symbols of their own parts (named after their own
 * nodes) and instances, and each instance is named after the node holding it, unless that only repeats
 * its symbol's name. `pictures` gives the bytes of an image a texture names by its path, relative to the
 * file (a package's entries); without it a texture's image is left out and warned.
 */
export function parseCollada(text: string, pictures?: (path: string) => Uint8Array | undefined): MeshFile {
  const root = parseXml(text);
  if (root.name !== "COLLADA") throw new Error("it isn't a Collada file");
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const asset = child(root, "asset");
  const meter = numberOf(attr(child(asset, "unit"), "meter"));
  const mm = (meter > 0 && Number.isFinite(meter) ? meter : 1) * 1000;
  const up = (child(asset, "up_axis")?.text ?? "Y_UP").trim().toUpperCase();
  const frame = { mm, yUp: up !== "Z_UP" };
  const axis = up === "X_UP" ? X_UP_TO_Y_UP : IDENTITY;
  // the file's frame turned to z up, for what is placed in millimetres (views, and a tree's parts)
  const toZ = up === "Z_UP" ? IDENTITY : mul(Y_UP_TO_Z_UP, axis);

  const geometries = byId(findAll(root, "geometry"));
  const controllers = byId(findAll(root, "controller"));
  const nodes = byId(findAll(root, "node"));
  const materials = byId(findAll(root, "material"));
  const effects = byId(findAll(root, "effect"));
  const images = byId(findAll(root, "image"));
  const cameras = byId(findAll(root, "camera"));
  const scenes = byId(findAll(root, "visual_scene"));

  const scene = scenes.get(ref(child(child(root, "scene"), "instance_visual_scene")?.attrs.url) ?? "") ?? [...scenes.values()][0];
  if (!scene) throw new Error("it has no visual scene");
  // the library's lights by id, and the lights the visual scene places (each in its node's frame)
  const lightDefs = byId(findAll(root, "light"));
  const lights: MeshLight[] = [];
  // lines make the file a tree, as SketchUp's are: the lines sit in the tree's frame beside its parts
  const hasLines = findAll(root, "lines").length + findAll(root, "linestrips").length > 0;

  const locals = new Map<XmlNode, Local[] | null>();
  // a geometry is read once however many nodes place it; a curve or surface is counted once
  /**
   * A morph controller's shape: its base mesh blended with its targets by their weights. Method NORMALIZED (the
   * default) gives base × (1 − Σw) + Σ wᵢ × targetᵢ; RELATIVE gives base + Σ wᵢ × targetᵢ, the targets as differences.
   * The targets must match the base's parts, faces and corner counts (the topology is assumed the same, as a morph
   * of one mesh); otherwise null, and the controller is counted as before.
   */
  const blendedMorph = (morph: XmlNode): Local[] | null => {
    const base = geometries.get(ref(morph.attrs.source) ?? "");
    const baseLocals = base ? readGeometry(base, skipped) : null;
    if (!baseLocals) return null;
    const sourceNamed = (id: string | undefined): XmlNode | undefined => childrenNamed(morph, "source").find((s) => s.attrs.id === id);
    const inputs = childrenNamed(child(morph, "targets"), "input");
    const targetsIn = inputs.find((i) => i.attrs.semantic === "MORPH_TARGET");
    const weightsIn = inputs.find((i) => i.attrs.semantic === "MORPH_WEIGHT");
    const targetsSource = sourceNamed(ref(targetsIn?.attrs.source));
    const names = (child(targetsSource, "IDREF_array") ?? child(targetsSource, "Name_array"))?.text.trim().split(/\s+/) ?? [];
    const weights = (child(sourceNamed(ref(weightsIn?.attrs.source)), "float_array")?.text ?? "").trim().split(/\s+/).map(Number);
    if (names.length === 0 || weights.length !== names.length || !weights.every(Number.isFinite)) return null;
    const targets: Local[][] = [];
    for (const n of names) {
      const geom = geometries.get(n);
      const tl = geom ? readGeometry(geom, skipped) : null;
      if (!tl) return null;
      targets.push(tl);
    }
    // the same parts, faces and corners in every target as in the base
    const matches = (local: Local): boolean =>
      targets.every((tl) => {
        const t = tl.find((x) => x.symbol === local.symbol);
        return t !== undefined && t.faces.length === local.faces.length && t.faces.every((f, i) => f.pos.length === local.faces[i].pos.length);
      });
    if (!baseLocals.every(matches)) return null;
    const relative = morph.attrs.method === "RELATIVE";
    const wsum = weights.reduce((a, b) => a + b, 0);
    return baseLocals.map((local) => ({
      ...local,
      faces: local.faces.map((face, fi) => ({
        ...face,
        pos: face.pos.map((v, j) => {
          let acc = relative ? v : v * (1 - wsum);
          targets.forEach((tl, k) => {
            const t = tl.find((x) => x.symbol === local.symbol);
            acc += weights[k] * (t?.faces[fi].pos[j] ?? 0);
          });
          return acc;
        }),
      })),
    }));
  };
  const localsOf = (geom: XmlNode): Local[] | null => {
    if (!locals.has(geom)) {
      const read = readGeometry(geom, skipped);
      if (!read) note(skipped, "curve or surface");
      locals.set(geom, read);
    }
    return locals.get(geom) ?? null;
  };
  const colours = new Map<string, Rgb | undefined>();
  const colourOf = (materialId: string): Rgb | undefined => {
    if (!colours.has(materialId)) colours.set(materialId, diffuseOf(shadingOf(materials.get(materialId), effects)));
    return colours.get(materialId);
  };
  const opacities = new Map<string, number | undefined>();
  const opacityOfMaterial = (materialId: string): number | undefined => {
    if (!opacities.has(materialId)) opacities.set(materialId, opacityOf(shadingOf(materials.get(materialId), effects)));
    return opacities.get(materialId);
  };

  // the textures: each image read once, from the package or as a data: URI; a material's texture is its diffuse picture
  const textures: MeshTexture[] = [];
  const imageCache = new Map<string, number>();
  const imageIndex = (init: string): number => {
    if (!init) return -1;
    const known = imageCache.get(init);
    if (known !== undefined) return known;
    // a surface's init_from names an image element; an image's init_from holds its path or data
    const el = images.get(init);
    const path = el ? (child(el, "init_from")?.text.trim() ?? "") : init;
    const name = el?.attrs.name || el?.attrs.id || decodedPath(path).split("/").pop() || "Texture";
    let index = -1;
    const data = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(path);
    let image: Uint8Array | undefined;
    let mime: MeshTexture["mime"] | undefined;
    if (data) {
      mime = mimeOfType(data[1]);
      try {
        if (data[2] && mime) {
          const bin = atob(data[3]);
          image = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
        }
      } catch {
        image = undefined;
      }
      if (!image || !mime) {
        note(skipped, "texture image not in PNG or JPEG");
        warnings.push(`texture ${name}: an embedded image that is not base64 PNG or JPEG is not read`);
      }
    } else {
      const file = decodedPath(path.replace(/^file:(\/\/)?/i, ""));
      image = pictures?.(file);
      const ext = file.split(".").pop()?.toLowerCase() ?? "";
      // an own key only: a file named ".constructor" must not find Object.prototype's constructor
      mime = Object.hasOwn(MIME_OF_EXT, ext) ? MIME_OF_EXT[ext] : undefined;
      // a TGA (assimp's duck, SketchUp's older exports) is decoded to a PNG
      let unreadable = false;
      if (image && ext === "tga") {
        const pic = pictureOf(image, file);
        image = pic?.image;
        mime = pic?.mime;
        if (!pic) {
          unreadable = true;
          note(skipped, "unreadable TGA picture");
          warnings.push(`texture ${name}: image ${file} is a TGA that could not be read`);
        }
      }
      if (unreadable) {
        // counted above
      } else if (!image) {
        note(skipped, "texture image not saved in the file");
        warnings.push(`texture ${name}: image ${file || "(none)"} is not in the file`);
      } else if (!mime) {
        note(skipped, "texture image not in PNG or JPEG");
        warnings.push(`texture ${name}: image ${file} is not PNG, JPEG, GIF, BMP, WebP or TGA`);
      }
    }
    if (image && mime) {
      // a Collada image has no size in the model, so it is taken as one metre across
      textures.push({ name, image, mime, size: 1000 / mm });
      index = textures.length - 1;
    }
    imageCache.set(init, index);
    return index;
  };
  // a material's diffuse texture: its sampler, the surface it samples and the image of that surface; with the channel it uses
  const textureCache = new Map<string, { index: number; channel: string } | undefined>();
  const textureOf = (materialId: string): { index: number; channel: string } | undefined => {
    if (!textureCache.has(materialId)) {
      const material = materials.get(materialId);
      const effect = effects.get(ref(child(material, "instance_effect")?.attrs.url) ?? "");
      const profile = child(effect, "profile_COMMON");
      const tex = child(child(shadingOf(material, effects), "diffuse"), "texture");
      let found: { index: number; channel: string } | undefined;
      if (tex && profile) {
        const params = childrenNamed(profile, "newparam");
        const param = (sid: string | undefined): XmlNode | undefined => params.find((p) => p.attrs.sid === sid);
        const sampler = child(param(tex.attrs.texture), "sampler2D");
        const surface = child(param(child(sampler, "source")?.text.trim()), "surface");
        const index = imageIndex(child(surface, "init_from")?.text.trim() ?? "");
        if (index >= 0) found = { index, channel: tex.attrs.texcoord ?? "" };
      }
      textureCache.set(materialId, found);
    }
    return textureCache.get(materialId);
  };

  // a camera as a view: its node's transform, looking down its own -z with +y up, in millimetres and z up
  const views: MeshView[] = [];
  const viewOf = (cam: XmlNode, name: string, world: number[]): MeshView | undefined => {
    const tc = child(child(cam, "optics"), "technique_common");
    const persp = child(tc, "perspective");
    const ortho = child(tc, "orthographic");
    const el = persp ?? ortho;
    if (!el) return undefined;
    const num = (tag: string): number | undefined => {
      const n = Number(child(el, tag)?.text.trim());
      return Number.isFinite(n) ? n : undefined;
    };
    const aspect = num("aspect_ratio") && num("aspect_ratio")! > 0 ? num("aspect_ratio")! : 1;
    const near = (num("znear") ?? 0.1) * mm;
    const m = mul(toZ, world);
    const dirOf = (x: number, y: number, z: number): number[] => {
      const v = [m[0] * x + m[1] * y + m[2] * z, m[4] * x + m[5] * y + m[6] * z, m[8] * x + m[9] * y + m[10] * z];
      const len = Math.hypot(v[0], v[1], v[2]);
      return len > 0 ? v.map((c) => c / len) : [0, 0, 0];
    };
    const direction = dirOf(0, 0, -1);
    const upVec = dirOf(0, 1, 0);
    const right = [
      direction[1] * upVec[2] - direction[2] * upVec[1],
      direction[2] * upVec[0] - direction[0] * upVec[2],
      direction[0] * upVec[1] - direction[1] * upVec[0],
    ];
    if (!direction.some((c) => c !== 0) || !upVec.some((c) => c !== 0)) return undefined;
    let frustum: MeshView["frustum"];
    if (persp) {
      const xf = num("xfov");
      const yf = num("yfov");
      let tx: number;
      let ty: number;
      if (xf !== undefined && yf !== undefined) {
        tx = Math.tan((xf * Math.PI) / 360);
        ty = Math.tan((yf * Math.PI) / 360);
      } else if (yf !== undefined) {
        ty = Math.tan((yf * Math.PI) / 360);
        tx = ty * aspect;
      } else if (xf !== undefined) {
        tx = Math.tan((xf * Math.PI) / 360);
        ty = tx / aspect;
      } else {
        // no field of view given: 40 degrees up, the aspect across
        ty = Math.tan((20 * Math.PI) / 180);
        tx = ty * aspect;
      }
      frustum = { left: -near * tx, right: near * tx, bottom: -near * ty, top: near * ty, near };
    } else {
      const xm = num("xmag");
      const ym = num("ymag");
      const halfX = xm ?? (ym ?? 1) * aspect;
      const halfY = ym ?? halfX / aspect;
      frustum = { left: -halfX * mm, right: halfX * mm, bottom: -halfY * mm, top: halfY * mm, near };
    }
    const at = [m[3] * mm, m[7] * mm, m[11] * mm] as const;
    return {
      name,
      projection: persp ? "perspective" : "parallel",
      location: at,
      direction: direction as [number, number, number],
      up: upVec as [number, number, number],
      right: right as [number, number, number],
      frustum,
      target: null,
    };
  };

  let parts: MeshPartDraft[] = [];
  let lines: MeshLine[] = [];
  // the tree's symbols, when the scene instances nodes, and its instances being gathered
  const tree = findAll(scene, "instance_node").length > 0 || hasLines;
  const symbols: MeshTree["symbols"] = [];
  let instances: (MeshTreeInstance & { group?: string })[] = [];
  const made = new Map<XmlNode, number>();
  // a flat file's parts are turned to y up, a tree's to z up
  const turn = tree ? toZ : axis;
  // how deep inside a symbol the walk is: cameras belong to the scene, not to a symbol read once
  let building = 0;
  // one node instance's geometry placed by its transform (the file's axes in, the result's out), a part per material and texture it uses
  const place = (geom: XmlNode, inst: XmlNode, world: number[], name: string, group: string | undefined): void => {
    const mine = localsOf(geom);
    if (!mine) return;
    const bound = bindingsOf(inst);
    const sets = channelSetsOf(inst);
    const m = mul(turn, world);
    const flip = det3(m) < 0;
    const byKey = new Map<string, MeshPartDraft>();
    // a primitive with no material names none: an instance that binds one material gives it that one
    const only = bound.size === 1 ? [...bound.values()][0] : undefined;
    for (const local of mine) {
      const target = bound.get(local.symbol) ?? (local.symbol === "" ? only : undefined);
      // the material's name as the file gives it (its `name` attribute, which Sweet Home 3D matches a material child against);
      // the part key holds the symbol, so every part of one symbol uses one material
      const material = target !== undefined ? materials.get(target)?.attrs.name : undefined;
      const color = target !== undefined ? colourOf(target) : undefined;
      const opacity = target !== undefined ? opacityOfMaterial(target) : undefined;
      const tex = target !== undefined ? textureOf(target) : undefined;
      const set = tex ? (sets.get(tex.channel) ?? 0) : -1;
      for (const face of local.faces) {
        const uv = tex ? face.uv.get(set) : undefined;
        const texIndex = tex && uv !== undefined ? tex.index : -1;
        // an untextured face with vertex colours takes its colour group's, times the material's diffuse (as three.js shows them)
        const g = texIndex < 0 && face.group !== undefined && local.colours ? face.group : -1;
        const key = `${local.symbol}\u0000${texIndex}\u0000${g}`;
        let part = byKey.get(key);
        if (!part) {
          const vc = g >= 0 ? local.colours![g] : undefined;
          const tint = vc ? { r: vc[0] * (color?.r ?? 1), g: vc[1] * (color?.g ?? 1), b: vc[2] * (color?.b ?? 1) } : color;
          const see = vc ? (opacity ?? 1) * vc[3] : opacity;
          part = {
            name,
            faces: [],
            ...(group !== undefined ? { group } : {}),
            ...(texIndex >= 0 ? { texture: texIndex, uvs: [] } : tint ? { color: tint } : {}),
            ...(see !== undefined && see < 1 ? { opacity: see } : {}),
            ...(material !== undefined ? { material } : {}),
          };
          byKey.set(key, part);
          parts.push(part);
        }
        part.faces.push(placeFace(face.pos, m, flip));
        if (texIndex >= 0 && part.uvs && uv) part.uvs.push(uvOf(uv, flip));
      }
      for (const l of local.lines) lines.push({ points: placeFace(l, m, flip), closed: false });
    }
  };
  const instanced = (geom: XmlNode | undefined, inst: XmlNode, world: number[], label: string | undefined, group: string | undefined): void => {
    if (geom) place(geom, inst, world, label ?? (nameOf(geom) ?? ""), group);
    else note(skipped, "missing geometry");
  };

  // whether the scene has one top-level node (SketchUp's "SketchUp" root), whose children then group the parts
  const topNodes = childrenNamed(scene, "node");
  const soleTop = topNodes.length === 1;
  // `label` is the name of the node that instances this one, which names its parts over the component's own name
  const visit = (node: XmlNode, parent: number[], depth: number, group: string | undefined, label: string | undefined): void => {
    if (depth > MAX_DEPTH) return;
    const m = mul(parent, transformOf(node, skipped));
    const own = label ?? nameOf(node);
    for (const c of node.children) {
      const url = ref(c.attrs.url) ?? "";
      if (c.name === "instance_geometry") instanced(geometries.get(url), c, m, own, group);
      else if (c.name === "instance_controller") {
        // a skinned mesh is drawn at its bind shape, its skeleton ignored; a morph controller has no skin to draw from
        const controller = controllers.get(url);
        const skin = child(controller, "skin");
        if (!controller) note(skipped, "missing controller");
        else if (!skin) {
          // a morph is drawn as its blended base mesh, placed like a skinned one (its transform is the instance's own)
          const morph = child(controller, "morph");
          const blended = morph ? blendedMorph(morph) : null;
          if (!morph) note(skipped, "controller with no geometry");
          else if (!blended) note(skipped, "morph controller");
          else {
            locals.set(controller, blended);
            const baseGeom = geometries.get(ref(morph.attrs.source) ?? "");
            instanced(controller, c, m, own ?? (baseGeom ? nameOf(baseGeom) : undefined), group);
          }
        }
        else instanced(geometries.get(ref(skin.attrs.source) ?? ""), c, mul(m, matrixOf(child(skin, "bind_shape_matrix"))), own, group);
      } else if (c.name === "instance_light") {
        const def = lightDefs.get(url);
        if (building > 0) note(skipped, "light in a component");
        else if (!def) note(skipped, "missing light");
        else {
          const made = lightOf(def, mul(turn, m), nameOf(node) ?? nameOf(def));
          if (typeof made === "string") note(skipped, made);
          else lights.push(made);
        }
      } else if (c.name === "instance_camera") {
        const cam = cameras.get(url);
        const view = cam && building === 0 ? viewOf(cam, own ?? cam.attrs.name ?? "Camera", m) : undefined;
        if (view) views.push(view);
      } else if (c.name === "instance_node") {
        const target = nodes.get(url);
        if (!target) {
          note(skipped, "missing node");
          continue;
        }
        if (!tree) {
          visit(target, m, depth + 1, group, own);
          continue;
        }
        const k = symbolOf(target, depth + 1);
        if (k < 0) continue;
        // the node's frame as the tree has it, from the target's parent frame turned to z up
        const name = nameOf(node);
        const named = name && name !== symbols[k].name ? { name } : {};
        instances.push({ symbol: k, matrix: placementOf(mul(mul(turn, m), transposed(turn))), ...named, ...(group !== undefined ? { group } : {}) });
      }
    }
    for (const c of node.children) {
      if (c.name === "node") visit(c, m, depth + 1, depth === 0 && soleTop && !(tree && placesOne(c)) ? nameOf(c) : group, undefined);
    }
  };
  // a node that holds no nodes and places one thing is that thing, not a group of it
  const placesOne = (node: XmlNode): boolean =>
    !node.children.some((c) => c.name === "node") && node.children.filter((c) => c.name.startsWith("instance_")).length === 1;
  // a node an instance_node names as a symbol of what it holds, its own transform in it, read the first time; -1 when it holds nothing or holds itself
  const symbolOf = (node: XmlNode, depth: number): number => {
    const known = made.get(node);
    if (known !== undefined) return known;
    made.set(node, -1);
    const outer = { parts, instances, lines };
    parts = [];
    instances = [];
    lines = [];
    building++;
    try {
      visit(node, IDENTITY, depth, undefined, undefined);
      const content: MeshTreeNode = {
        parts: parts.filter((p) => p.faces.length > 0).map(flatPart),
        groups: [],
        instances,
        ...(lines.length ? { lines } : {}),
      };
      if (!content.parts.length && !content.instances.length && !lines.length) return -1;
      symbols.push({ name: nameOf(node) ?? "Component", content });
      made.set(node, symbols.length - 1);
      return symbols.length - 1;
    } finally {
      ({ parts, instances, lines } = outer);
      building--;
    }
  };
  for (const top of topNodes) visit(top, IDENTITY, 0, soleTop ? undefined : nameOf(top), undefined);

  const kept = parts.filter((p) => p.faces.length > 0).map(flatPart);
  const extra = {
    ...(textures.length ? { textures } : {}),
    ...(warnings.length ? { warnings } : {}),
    ...(views.length ? { views: { named: views, model: [] as MeshView[] } } : {}),
    ...(lights.length ? { lights } : {}),
  };
  if (!tree) return { parts: kept, skipped, frame, ...extra };
  const top: MeshTreeNode = { ...treeTop(kept, instances), ...(lines.length ? { lines } : {}) };
  return { parts: [], skipped, frame: { mm, yUp: false }, tree: { symbols, top }, ...extra };
}

/**
 * A package (a KMZ or a ZAE): the Collada model it names, read with its own pictures. A KMZ's doc.kml
 * Model/Link/href names the model; a ZAE's META-INF/manifest.xml names it in dae_root; else the first
 * .dae in the archive. A KML's placement (Location, Orientation, Scale) is ignored.
 */
function readPackage(bytes: Uint8Array): MeshFile {
  const files = unzip(bytes);
  const names = [...files.keys()];
  const find = (wanted: string | undefined): string | undefined =>
    wanted === undefined ? undefined : names.find((n) => n === wanted) ?? names.find((n) => n.toLowerCase() === wanted.toLowerCase());
  const readText = (name: string | undefined): string | undefined => (name === undefined ? undefined : new TextDecoder().decode(files.get(name)!()));
  let wanted: string | undefined;
  const kml = names.find((n) => /^doc\.kml$/i.test(n)) ?? names.find((n) => /\.kml$/i.test(n));
  if (kml !== undefined) {
    try {
      const model = findAll(parseXml(readText(kml)!), "Model")[0];
      wanted = child(child(model, "Link"), "href")?.text.trim().replace(/^\.?\//, "") || undefined;
    } catch {
      // a KML that does not read leaves the model to the manifest or the first .dae
      wanted = undefined;
    }
  }
  if (wanted === undefined) {
    const manifest = find("META-INF/manifest.xml");
    if (manifest !== undefined) {
      try {
        const root = child(parseXml(readText(manifest)!), "dae_root")?.text.trim();
        wanted = root ? decodedPath(root.replace(/^\.?\//, "")) : undefined;
      } catch {
        wanted = undefined;
      }
    }
  }
  const dae = find(wanted) ?? names.find((n) => /\.dae$/i.test(n));
  if (dae === undefined) throw new Error("it has no Collada model");
  const dir = dae.includes("/") ? dae.slice(0, dae.lastIndexOf("/") + 1) : "";
  // a picture path is relative to the model's folder in the package
  const pictureIn = (path: string): Uint8Array | undefined => {
    const joined = path.startsWith("/") ? path.slice(1) : dir + path;
    const parts: string[] = [];
    for (const seg of joined.split("/")) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") parts.pop();
      else parts.push(seg);
    }
    const f = find(parts.join("/"));
    return f === undefined ? undefined : files.get(f)!();
  };
  return parseCollada(decodeCollada(files.get(dae)!()), pictureIn);
}

/** A KMZ: the Collada model its doc.kml's Model links to (else the first .dae in the archive), with its pictures from the archive. */
export function parseKmz(bytes: Uint8Array): MeshFile {
  return readPackage(bytes);
}

/** A ZAE: the Collada model its META-INF/manifest.xml names as dae_root (else the first .dae), with its pictures from the archive. */
export function parseZae(bytes: Uint8Array): MeshFile {
  return readPackage(bytes);
}
