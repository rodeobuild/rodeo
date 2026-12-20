// Autodesk Maya scenes, .ma (ASCII) and .mb (binary), the reading side (no DOM). parseMaya reads a file into its
// scene (mayaAscii.ts or mayaBinary.ts, which share the model in mayaScene.ts) and turns it into parts: each mesh
// shape is placed under each transform it sits under (an instance is placed once per transform), its vertices are
// the stored ones (with the tweaks added) or, when the shape takes its input from a polyCube, polySphere,
// polyCylinder, polyCone, polyPlane or polyTorus node, that primitive evaluated (mayaPrimitives.ts); its polygons are
// fanned into triangles, and each polygon that a shading group holds takes that group's colour (the shading
// engine's material: lambert, blinn, phong, or a standardSurface's base colour, with its transparency). The frame
// says the file's linear unit in millimetres (Maya's default is the centimetre) and y up (Maya's default; the file
// does not record its up axis). Curves, NURBS surfaces, deformers and other modifiers are not evaluated: they are
// counted in `skipped` by their node type, and a shape that depends on one has no parts.
//
// The transform composition (translate, rotate about the rotate pivot, scale about the scale pivot, shear, with
// the rotate order and joint orientation) follows Maya's transform attributes as its documentation lists them.
// It is checked here on the zero-pivot case and on a rotate order; the pivot offsets are not checked against a
// Maya-written file. Maya's ASCII and binary readers are in mayaAscii.ts and mayaBinary.ts.

import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { parseMayaAscii } from "./mayaAscii.ts";
import { isMayaBinary, parseMayaBinary } from "./mayaBinary.ts";
import { makePrimitive } from "./mayaPrimitives.ts";
import { attrPieces, findNode, numberAttr, plugOf, shortName, wordAttr, type MayaNode, type MayaScene } from "./mayaScene.ts";
import { faceCount } from "@rodeo.build/format";

/** The millimetres in one unit of each linear unit name Maya writes (short and long forms). */
const UNIT_MM: Record<string, number> = {
  mm: 1, millimeter: 1, millimetre: 1,
  cm: 10, centimeter: 10, centimetre: 10,
  m: 1000, meter: 1000, metre: 1000,
  km: 1_000_000, kilometer: 1_000_000, kilometre: 1_000_000,
  in: 25.4, inch: 25.4,
  ft: 304.8, foot: 304.8,
  yd: 914.4, yard: 914.4,
  mi: 1_609_344, mile: 1_609_344,
};

const PRIMITIVES = new Set(["polyCube", "polyPlane", "polySphere", "polyCylinder", "polyCone", "polyTorus"]);
/** Modifiers that change a mesh's UVs, normals or colours and not its vertices or faces: their input is the geometry. */
const PASS_THROUGH = new Set(["polyTweakUV", "polyAutoProj", "polySmoothFace", "polySoftEdge", "polyColorPerVertex", "polyNormal", "polySetToFaceNormal", "polyMapCut", "polyLayoutUV", "polyProjection", "groupParts", "groupId", "polyMapSewMove"]);
/** The input plugs of a mesh-making node: a shape's inMesh, a polyX node's ip (inputPolymesh), a transform's ig. */
const INPUT_ATTRS = new Set(["i", "inMesh", "ip", "inputPolymesh", "ig"]);
const COLOUR_TYPES = new Set(["lambert", "blinn", "phong", "phongE", "standardSurface", "aiStandardSurface"]);
const ROTATE_ORDERS = ["xyz", "yzx", "zxy", "xzy", "yxz", "zyx"];
const MAX_DEPTH = 256;

type Matrix = number[]; // 16 numbers, row-major, column vectors

function identity(): Matrix {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mul(a: Matrix, b: Matrix): Matrix {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = s;
    }
  }
  return out;
}

function translation(x: number, y: number, z: number): Matrix {
  const m = identity();
  m[3] = x;
  m[7] = y;
  m[11] = z;
  return m;
}

function scaling(x: number, y: number, z: number): Matrix {
  return [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
}

/** A rotation about one axis, by an angle in radians, right-handed. */
function axisRotation(axis: "x" | "y" | "z", a: number): Matrix {
  const c = Math.cos(a);
  const s = Math.sin(a);
  if (axis === "x") return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1];
  if (axis === "y") return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Euler angles in the rotate order Maya's ro names: the first axis of the order turns first. */
function eulerRotation(order: string, x: number, y: number, z: number): Matrix {
  const angle: Record<string, number> = { x, y, z };
  const [a, b, c] = order.split("") as ("x" | "y" | "z")[];
  // Turning first about a, then b, then c: the matrix is Rc * Rb * Ra.
  return mul(axisRotation(c, angle[c]), mul(axisRotation(b, angle[b]), axisRotation(a, angle[a])));
}

function determinant3(m: Matrix): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

function apply(m: Matrix, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0] * x + m[1] * y + m[2] * z + m[3],
    m[4] * x + m[5] * y + m[6] * z + m[7],
    m[8] * x + m[9] * y + m[10] * z + m[11],
  ];
}

/** A node's three numbers of an attribute (a double3), or the fallback triple when the file does not set it. */
function triple(node: MayaNode, key: string, fallback: [number, number, number]): [number, number, number] {
  for (const piece of attrPieces(node, key)) {
    if (piece.values.length >= 3 && piece.values.slice(0, 3).every((v) => typeof v === "number")) {
      return piece.values.slice(0, 3) as [number, number, number];
    }
  }
  return fallback;
}

/** The unit an angle attribute is in: Maya writes rotations in the file's angle unit (degrees by default). */
function angleScale(scene: MayaScene): number {
  const unit = scene.units.angle;
  return unit === "rad" || unit === "radian" ? 1 : Math.PI / 180;
}

/** A transform's own matrix: translate, rotate about its pivots in its rotate order with joint orientation, scale, shear. */
function localMatrix(node: MayaNode, angle: number): Matrix {
  const t = triple(node, "t", [0, 0, 0]);
  const r = triple(node, "r", [0, 0, 0]);
  const s = triple(node, "s", [1, 1, 1]);
  const jo = triple(node, "jo", [0, 0, 0]);
  const rp = triple(node, "rp", [0, 0, 0]);
  const sp = triple(node, "sp", [0, 0, 0]);
  const rpt = triple(node, "rpt", [0, 0, 0]);
  const spt = triple(node, "spt", [0, 0, 0]);
  const sh = triple(node, "sh", [0, 0, 0]);
  const ra = triple(node, "ra", [0, 0, 0]);
  const order = ROTATE_ORDERS[Math.max(0, Math.min(5, Math.round(numberAttr(node, "ro", 0))))];
  // Maya's transform matrix, written for row vectors, is SP⁻¹·S·SH·SP·ST·RP⁻¹·RA·R·JO·RP·RT·T (JO only on joints,
  // where RA is the joint's rotate axis): the rotate axis (always XYZ) turns first, then the rotation in the node's
  // own order, then the joint orientation (always XYZ). For column vectors the product runs the other way.
  const rotation = mul(
    eulerRotation("xyz", jo[0] * angle, jo[1] * angle, jo[2] * angle),
    mul(eulerRotation(order, r[0] * angle, r[1] * angle, r[2] * angle), eulerRotation("xyz", ra[0] * angle, ra[1] * angle, ra[2] * angle)),
  );
  const shear: Matrix = [1, sh[0], sh[1], 0, 0, 1, sh[2], 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // translate (with the rotate pivot's translation), rotate about the rotate pivot, move by the scale pivot's
  // translation, then scale and shear about the scale pivot
  let m = translation(t[0] + rpt[0], t[1] + rpt[1], t[2] + rpt[2]);
  m = mul(m, translation(rp[0], rp[1], rp[2]));
  m = mul(m, rotation);
  m = mul(m, translation(-rp[0], -rp[1], -rp[2]));
  m = mul(m, translation(spt[0], spt[1], spt[2]));
  m = mul(m, translation(sp[0], sp[1], sp[2]));
  m = mul(m, shear);
  m = mul(m, scaling(s[0], s[1], s[2]));
  m = mul(m, translation(-sp[0], -sp[1], -sp[2]));
  return m;
}

/** Whether a node or any transform above it is hidden (its visibility is 0). */
function hiddenBy(scene: MayaScene, node: MayaNode, depth = 0): boolean {
  if (numberAttr(node, "v", 1) === 0) return true;
  const parent = node.parents[0] ? findNode(scene, node.parents[0]) : undefined;
  return depth < MAX_DEPTH && parent !== undefined && hiddenBy(scene, parent, depth + 1);
}

/** The world matrix of a transform: its parents' matrices, then its own. */
function worldOf(scene: MayaScene, name: string | undefined, angle: number, cache: Map<string, Matrix>, warnings: string[], depth = 0): Matrix {
  if (!name) return identity();
  const node = findNode(scene, name);
  if (!node) {
    warnings.push(`a transform named ${name} is not in the file: its geometry is placed at the origin`);
    return identity();
  }
  const hit = cache.get(node.path);
  if (hit) return hit;
  if (depth > MAX_DEPTH) return identity();
  const m = mul(worldOf(scene, node.parents[0], angle, cache, warnings, depth + 1), localMatrix(node, angle));
  cache.set(node.path, m);
  return m;
}

/** The links a scene's connections make, indexed by the node at each end: what feeds a node, and what it feeds. */
interface Links {
  into: Map<MayaNode, { attr: string; from: MayaNode | undefined; fromAttr: string }[]>;
  out: Map<MayaNode, { attr: string; to: MayaNode | undefined; toAttr: string }[]>;
}

function linksOf(scene: MayaScene): Links {
  const into: Links["into"] = new Map();
  const out: Links["out"] = new Map();
  for (const c of scene.connections) {
    const s = plugOf(c.src);
    const d = plugOf(c.dst);
    const sn = findNode(scene, s.node);
    const dn = findNode(scene, d.node);
    if (dn) {
      const list = into.get(dn) ?? [];
      list.push({ attr: d.attr, from: sn, fromAttr: s.attr });
      into.set(dn, list);
    }
    if (sn) {
      const list = out.get(sn) ?? [];
      list.push({ attr: s.attr, to: dn, toAttr: d.attr });
      out.set(sn, list);
    }
  }
  return { into, out };
}

/** A polygon mesh: vertices as x, y, z triples, and each polygon as its vertex indexes. */
interface Geometry {
  vertices: number[];
  polygons: number[][];
}

/** The state a shape's geometry reads, which its counts and warnings land in. */
interface Reading {
  skipped: Record<string, number>;
  warnings: string[];
}

function skip(reading: Reading, what: string): void {
  reading.skipped[what] = (reading.skipped[what] ?? 0) + 1;
}

/** The stored vertices of a shape: its vt pieces with its pt tweaks added. */
function storedVertices(node: MayaNode): number[] | null {
  const pieces = attrPieces(node, "vt");
  if (pieces.length === 0) return null;
  const out: number[] = [];
  let count = 0;
  for (const piece of pieces) {
    const start = piece.start ?? 0;
    for (let i = 0; i + 2 < piece.values.length; i += 3) {
      const at = (start + i / 3) * 3;
      out[at] = Number(piece.values[i]);
      out[at + 1] = Number(piece.values[i + 1]);
      out[at + 2] = Number(piece.values[i + 2]);
      count = Math.max(count, at / 3 + 1);
    }
  }
  for (let i = 0; i < count * 3; i++) if (out[i] === undefined) out[i] = 0;
  for (const piece of attrPieces(node, "pt")) {
    const start = piece.start ?? 0;
    for (let i = 0; i + 2 < piece.values.length; i += 3) {
      const v = (start + i / 3) * 3;
      if (v + 2 < out.length) {
        out[v] += Number(piece.values[i]);
        out[v + 1] += Number(piece.values[i + 1]);
        out[v + 2] += Number(piece.values[i + 2]);
      }
    }
  }
  return out;
}

/** The stored polygons of a shape: its ed edges (a, b, hard) and its fc polyFaces, each face a loop of signed edge indexes. */
function storedPolygons(node: MayaNode, reading: Reading): number[][] | null {
  const edgePieces = attrPieces(node, "ed");
  const facePieces = attrPieces(node, "fc");
  if (facePieces.length === 0) return null;
  const edges = new Map<number, [number, number]>();
  for (const piece of edgePieces) {
    const start = piece.start ?? 0;
    for (let i = 0; i + 1 < piece.values.length; i += 3) {
      edges.set(start + i / 3, [Number(piece.values[i]), Number(piece.values[i + 1])]);
    }
  }
  const polygons: number[][] = [];
  let holes = 0;
  let open = 0;
  let missing = 0;
  for (const piece of facePieces) {
    const v = piece.values;
    let i = 0;
    while (i < v.length) {
      const word = v[i];
      if (word === "f") {
        const n = Number(v[i + 1]);
        if (n < 0) break; // a negative count would not advance the scan: the face list ends here
        const refs = v.slice(i + 2, i + 2 + n).map(Number);
        i += 2 + n;
        const loop: number[] = [];
        let closed = true;
        let prevTo = -1;
        for (const ref of refs) {
          const forward = ref >= 0;
          const e = forward ? ref : -ref - 1; // a negative entry is the edge ~ref, reversed
          const edge = edges.get(e);
          if (!edge) {
            closed = false;
            missing++;
            break;
          }
          const from = forward ? edge[0] : edge[1];
          const to = forward ? edge[1] : edge[0];
          if (prevTo >= 0 && prevTo !== from) closed = false;
          loop.push(from);
          prevTo = to;
        }
        if (loop.length >= 3 && closed) {
          polygons.push(loop);
        } else if (loop.length >= 3) {
          open++;
          polygons.push(loop);
        }
      } else if (word === "h") {
        holes++;
        const n = Number(v[i + 1]);
        if (n < 0) break;
        i += 2 + n;
      } else if (word === "mu" || word === "mf" || word === "mh") {
        // a set index, a count, then that many values (texture or colour entries this reader does not keep)
        const n = Number(v[i + 2]);
        if (n < 0) break;
        i += 3 + n;
      } else {
        i++;
      }
    }
  }
  if (holes > 0) reading.warnings.push(`${holes} face${holes === 1 ? "" : "s"} with holes ${holes === 1 ? "is" : "are"} filled without ${holes === 1 ? "its" : "their"} hole`);
  if (open > 0) reading.warnings.push(`${open} face${open === 1 ? "" : "s"} whose edges do not close ${open === 1 ? "is" : "are"} kept as read`);
  if (missing > 0) reading.warnings.push(`${missing} face edge${missing === 1 ? "" : "s"} name an edge the shape does not have: those faces are left out`);
  return polygons;
}

/** The offsets a polyTweak node moves its vertices by (its tk pieces: a float3 for each vertex index). */
function tweakOffsets(node: MayaNode, vertexCount: number, vertices: number[]): void {
  for (const piece of attrPieces(node, "tk")) {
    const start = piece.start ?? 0;
    for (let i = 0; i + 2 < piece.values.length; i += 3) {
      const v = start + i / 3;
      if (v < vertexCount) {
        vertices[v * 3] += Number(piece.values[i]);
        vertices[v * 3 + 1] += Number(piece.values[i + 1]);
        vertices[v * 3 + 2] += Number(piece.values[i + 2]);
      }
    }
  }
}

/**
 * The matrix a transformGeometry node moves its vertices by: its txf input, a fourByFourMatrix node's in00 to in33
 * (Maya's row-vector matrix, so its rows are the columns used here). Identity when nothing feeds txf.
 */
function transformGeometryMatrix(links: Links, node: MayaNode): Matrix {
  const feed = (links.into.get(node) ?? []).find((l) => l.attr === "txf");
  const m = feed?.from;
  if (!m || m.type !== "fourByFourMatrix") return identity();
  const out: Matrix = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) out.push(numberAttr(m, `in${r}${c}`, r === c ? 1 : 0));
  }
  // Maya multiplies row vectors by the matrix, so the vertex is multiplied by its transpose.
  return [0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => out[c * 4 + r]));
}

/** The geometry a mesh shape has: its input's primitive, its input mesh's, or its own stored data. */
function geometryOf(scene: MayaScene, links: Links, node: MayaNode, reading: Reading, depth = 0): Geometry | null {
  if (depth > 64) return null;
  const input = (links.into.get(node) ?? []).find((l) => INPUT_ATTRS.has(l.attr));
  if (input) {
    const src = input.from;
    if (!src) {
      reading.warnings.push(`${node.name} takes its mesh from ${input.fromAttr ? "a node" : "a plug"} the file does not hold`);
      return null;
    }
    if (PRIMITIVES.has(src.type)) {
      const made = makePrimitive(src.type, (key, fallback) => numberAttr(src, key, fallback));
      return made ? { vertices: made.vertices, polygons: made.polygons } : null;
    }
    if (src.type === "mesh") return geometryOf(scene, links, src, reading, depth + 1);
    if (PASS_THROUGH.has(src.type) || src.type === "polyTweak" || src.type === "transformGeometry") {
      const below = geometryOf(scene, links, src, reading, depth + 1);
      if (below && src.type === "polyTweak") tweakOffsets(src, below.vertices.length / 3, below.vertices);
      if (below && src.type === "transformGeometry") {
        const m = transformGeometryMatrix(links, src);
        for (let i = 0; i + 2 < below.vertices.length; i += 3) {
          const [x, y, z] = apply(m, below.vertices[i], below.vertices[i + 1], below.vertices[i + 2]);
          below.vertices[i] = x;
          below.vertices[i + 1] = y;
          below.vertices[i + 2] = z;
        }
      }
      return below;
    }
    skip(reading, src.type);
    return null;
  }
  const vertices = storedVertices(node);
  if (!vertices) {
    skip(reading, "mesh without vertices");
    return null;
  }
  const polygons = storedPolygons(node, reading);
  if (!polygons) {
    skip(reading, "mesh without faces");
    return null;
  }
  return { vertices, polygons };
}

/** The shading group a shape's face is in, by its gcl component lists and its connections to a group (instance 0). */
function faceGroups(links: Links, node: MayaNode, faceCount: number): Map<string, string> {
  // Group k of instance 0 is connected to a shading engine by its plug `iog.og[k]` (`iog` alone is group 0, binary).
  const groupSet = new Map<number, string>();
  for (const l of links.out.get(node) ?? []) {
    const m = /^iog(?:\.og\[(\d+)\])?$/.exec(l.attr);
    if (!m || !l.to || l.to.type !== "shadingEngine" || l.toAttr !== "dsm") continue;
    groupSet.set(m[1] === undefined ? 0 : Number(m[1]), l.to.path);
  }
  const out = new Map<string, string>();
  const listed = new Set<number>();
  for (const [key, pieces] of node.attrs) {
    const m = /^iog\[0\]\.og\[(\d+)\]\.gcl$/.exec(key);
    if (!m) continue;
    const k = Number(m[1]);
    const sg = groupSet.get(k);
    if (!sg) continue;
    listed.add(k);
    for (const piece of pieces) {
      for (const value of piece.values) {
        if (typeof value !== "string") continue;
        const range = /^f\[(\d+)(?::(\d+))?\]$/.exec(value);
        if (!range) continue;
        const a = Number(range[1]);
        const b = range[2] === undefined ? a : Number(range[2]);
        for (let f = a; f <= b && f < faceCount; f++) out.set(String(f), sg);
      }
    }
  }
  // A shape with one shading group and no component list (a binary file's, which keeps only the connection) takes it for every face.
  if (groupSet.size === 1) {
    const [only, sg] = [...groupSet.entries()][0];
    if (!listed.has(only)) for (let f = 0; f < faceCount; f++) if (!out.has(String(f))) out.set(String(f), sg);
  }
  return out;
}

/** A shading group's colour and opacity, from the material its surfaceShader connects to it. */
function materialOf(links: Links, sg: MayaNode, reading: Reading): { color?: { r: number; g: number; b: number }; opacity?: number } {
  const link = (links.into.get(sg) ?? []).find((l) => l.attr === "ss" || l.attr === "surfaceShader");
  const mat = link?.from;
  if (!mat || !COLOUR_TYPES.has(mat.type)) return {};
  // A colour a texture drives is not read: its picture is beside the file, so it is named in the warnings instead.
  const colourKey = mat.type === "standardSurface" || mat.type === "aiStandardSurface" ? "bc" : "c";
  const driven = (links.into.get(mat) ?? []).find((l) => l.attr === colourKey);
  if (driven) {
    const src = driven.from;
    if (src?.type === "file") {
      const texture = wordAttr(src, "ftn");
      reading.warnings.push(`${mat.name}'s colour is the texture ${texture ?? "(unnamed)"}, which is not read: the part takes no colour`);
    }
    return {};
  }
  const surface = mat.type === "standardSurface" || mat.type === "aiStandardSurface";
  // Maya's defaults for an unset colour: a lambert or blinn is 50% grey; a standard surface's base colour is 80% white.
  const rgb = triple(mat, colourKey, surface ? [0.8, 0.8, 0.8] : [0.5, 0.5, 0.5]);
  const out: { color?: { r: number; g: number; b: number }; opacity?: number } = { color: { r: rgb[0], g: rgb[1], b: rgb[2] } };
  // A standard surface's opacity is how much passes (1 is solid); a lambert's transparency is how much does not (0 is solid).
  if (surface) {
    const o = triple(mat, "opacity", [1, 1, 1]);
    const pass = (o[0] + o[1] + o[2]) / 3;
    if (pass < 1) out.opacity = Math.max(0, pass);
  } else {
    const tc = triple(mat, "tc", [0, 0, 0]);
    const blocked = (tc[0] + tc[1] + tc[2]) / 3;
    if (blocked > 0) out.opacity = Math.max(0, Math.min(1, 1 - blocked));
  }
  return out;
}

/** The file's linear unit in millimetres, and a warning when the file names no unit Rodeo knows. */
function unitMm(scene: MayaScene, warnings: string[]): number {
  const unit = scene.units.linear;
  if (unit === null) {
    warnings.push("the file names no linear unit, so centimetres are taken (Maya's default)");
    return 10;
  }
  const mm = Object.hasOwn(UNIT_MM, unit) ? UNIT_MM[unit] : undefined;
  if (mm === undefined) {
    warnings.push(`the linear unit ${unit} is not one Rodeo knows, so centimetres are taken`);
    return 10;
  }
  return mm;
}

/** Turns a read scene into the model: its mesh shapes placed under their transforms, with their colours. */
export function buildMayaModel(scene: MayaScene, name: string): MeshFile {
  const warnings = [...scene.warnings];
  const skipped = Object.create(null) as Record<string, number>;
  const reading: Reading = { skipped, warnings };
  const angle = angleScale(scene);
  const cache = new Map<string, Matrix>();
  const parts: MeshPart[] = [];
  const hidden = new Set<string>();
  const links = linksOf(scene);

  for (const r of scene.references) warnings.push(`the file references ${r}, which is not read`);
  for (const node of scene.nodes.values()) {
    if (node.type === "nurbsSurface" || node.type === "nurbsCurve") skip(reading, node.type === "nurbsSurface" ? "nurbs surface" : "nurbs curve");
    if (node.type === "file") {
      const texture = wordAttr(node, "ftn");
      if (texture) warnings.push(`texture ${texture} is not beside the file and is not read`);
    }
  }

  for (const shape of scene.nodes.values()) {
    if (shape.type !== "mesh" || numberAttr(shape, "io", 0) !== 0) continue;
    const geometry = geometryOf(scene, links, shape, reading);
    if (!geometry) continue;
    const placements = shape.parents.length > 0 ? shape.parents : [""];
    const faceSg = faceGroups(links, shape, geometry.polygons.length);
    const materials = new Map<string, { color?: { r: number; g: number; b: number }; opacity?: number }>();
    for (const sgPath of new Set(faceSg.values())) {
      const sg = findNode(scene, sgPath);
      if (sg) materials.set(sgPath, materialOf(links, sg, reading));
    }
    for (const under of placements) {
      const world = worldOf(scene, under || undefined, angle, cache, warnings);
      const mirrored = determinant3(world) < 0;
      const partName = under ? shortName(under) : shape.name;
      const underNode = under ? findNode(scene, under) : undefined;
      const isHidden = numberAttr(shape, "v", 1) === 0 || (underNode !== undefined && hiddenBy(scene, underNode));
      if (isHidden) hidden.add("hidden");
      // each material's triangles counted first (a polygon of n corners is n - 2 triangles, the first corner shared), so
      // its faces are written once into arrays of their final size: no growing buffers and no copy at the end
      const counts = new Map<string, number>();
      geometry.polygons.forEach((poly, index) => {
        const key = faceSg.get(String(index)) ?? "";
        counts.set(key, (counts.get(key) ?? 0) + Math.max(0, poly.length - 2));
      });
      const groups = new Map<string, { xyz: Float64Array; starts: Uint32Array; faces: number; at: number }>();
      for (const [key, n] of counts) groups.set(key, { xyz: new Float64Array(9 * n), starts: new Uint32Array(n + 1), faces: 0, at: 0 });
      const placed = geometry.vertices;
      const at = (i: number): [number, number, number] => apply(world, placed[i * 3], placed[i * 3 + 1], placed[i * 3 + 2]);
      geometry.polygons.forEach((poly, index) => {
        const key = faceSg.get(String(index)) ?? "";
        const group = groups.get(key)!;
        for (let k = 1; k + 1 < poly.length; k++) {
          const tri = [poly[0], poly[mirrored ? k + 1 : k], poly[mirrored ? k : k + 1]];
          group.starts[group.faces++] = group.at;
          for (const v of tri) {
            const [x, y, z] = v * 3 + 2 >= placed.length ? [0, 0, 0] : at(v);
            group.xyz[group.at] = x;
            group.xyz[group.at + 1] = y;
            group.xyz[group.at + 2] = z;
            group.at += 3;
          }
        }
      });
      for (const [key, group] of groups) {
        if (group.faces === 0) continue;
        group.starts[group.faces] = group.at;
        const material = key ? materials.get(key) : undefined;
        parts.push({
          name: partName,
          xyz: group.xyz,
          starts: group.starts,
          ...(material?.color ? { color: material.color } : {}),
          ...(material?.opacity !== undefined ? { opacity: material.opacity } : {}),
          ...(isHidden ? { tag: "hidden" } : {}),
        });
      }
    }
  }

  const mm = unitMm(scene, warnings);
  const out: MeshFile = {
    parts: parts.filter((p) => faceCount(p) > 0),
    skipped,
    warnings,
    frame: { mm, yUp: true },
  };
  if (hidden.size > 0) out.hiddenTags = [...hidden];
  if (out.parts.length === 0) warnings.push(`${name} holds no mesh that could be read`);
  return out;
}

/** Reads a Maya file (ASCII or binary) into its scene. Refuses bytes that are neither. */
export function mayaSceneOf(bytes: Uint8Array, name: string): MayaScene {
  if (isMayaBinary(bytes)) return parseMayaBinary(bytes);
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 4096));
  if (!/^\s*\/\/|^\s*(requires|createNode|fileInfo|currentUnit)\b/m.test(head)) {
    throw new Error(`${name} is not a Maya file: it is neither Maya ASCII (.ma) nor Maya binary (.mb)`);
  }
  return parseMayaAscii(new TextDecoder("utf-8").decode(bytes));
}

/** Reads a Maya ASCII or binary file into the model Rodeo imports. */
export function parseMaya(bytes: Uint8Array, name: string): MeshFile {
  return buildMayaModel(mayaSceneOf(bytes, name), name);
}
