// The 3ds Max scene file (.max): its OLE container, the release that saved it, the class table, the
// scene's nodes and their stored transforms, and the Editable Mesh and Editable Poly geometry of its
// objects. Written by Rodeo from facts only. The fact sources are Tzeentchnet/BlenderMax (GPL-3.0:
// docs/file-structure.md and docs/scene-data.md, which give the chunk framing, the class-table layout,
// the node and mesh chunk ids and the class ids) and nrgsille76/io_scene_max (GPL-2.0, source/import_max.py:
// the class record, the node name chunk and the 0x8B1F stream root, cross-checked against BlenderMax).
// No code of either was copied or translated; the structure here is Rodeo's.
//
// What is read, and what is not. Anything not read is counted in `skipped` or named in `warnings`:
// primitives (Plane, Box and the like), splines, lights, cameras, materials, bitmaps, modifiers other
// than the base object, and transform controllers other than the Position/Rotation/Scale and its
// Position XYZ, Euler XYZ, Bezier/TCB and list forms, which are evaluated at time 0 (maxControllers.ts).
// Hidden node flags are not read (BlenderMax does not read them either). Units are not read from Config:
// inches are assumed (3ds Max's default) and the file is z up.

import { isCompoundFile, readCompoundFile } from "./cfb.ts";
import { chunksOf, firstChunk, readChunks, u32, unwrapStream, utf16, type MaxChunk } from "./maxChunks.ts";
import { ControllerReader, identityMat, keyZeroRef, objectOffset } from "./maxControllers.ts";
import type { MeshFile } from "./mesh.ts";

/** One entry of the class table: the class's id (a 64-bit value), its superclass and its name as the file says it. */
export interface MaxClass {
  /** the 64-bit class id, PartB << 32 | PartA, as BlenderMax writes it */
  id: bigint;
  superId: number;
  /** the index into the DllDirectory's entries, or -1 for a class built into 3ds Max */
  dll: number;
  /** the name the file gives the class, in the language the release was installed in */
  name: string;
}

/** What a 3ds Max file says about the release that saved it. */
export interface MaxRelease {
  /** the version as the file's summary text gives it, e.g. "9.0" or "14.00" */
  version: string;
  /** the year, when the major number is past 10 (3ds Max 2008 is 10.0): major + 1998; null when not */
  year: number | null;
}

// The combined class ids this reader acts on (values from BlenderMax's docs/scene-data.md).
const NODE_CLASS = 1n;
const NODE_SUPER = 1;
const EDITABLE_MESH = 0xe44f10b3n;
const EDITABLE_POLY = 0x192f60981bf8338dn;
const POLY_MESH_OBJECT = 0x5d21369an;
const DERIVED_TYPE = 0x2032;
const DERIVED_WORLD_TYPE = 0x2033;
const STANDARD_CLASS = 2n;
const STANDARD_SUPER = 0xc00;
const LEGACY_PARAMBLOCK = 8n;

const MAX_DEPTH = 64;
/** millimetres per unit: inches, 3ds Max's default (the Config stream is not read) */
const frameMm = 25.4;

/** The summary text's release: "3ds max Version: 9.0" (2008-era file) or "3ds Max " then ": 14.00" (2012). */
export function maxRelease(summary: Uint8Array): MaxRelease | null {
  // the version is UTF-16 in 2008 to 2012 files and ASCII in newer ones (2022's "3ds Max Version: 24.00")
  const runs = [...utf16Runs(summary), ...asciiRuns(summary)].sort((a, b) => a.at - b.at);
  for (let j = 0; j < runs.length; j++) {
    if (!/^3ds\s?max/i.test(runs[j].text)) continue;
    for (let k = j; k < Math.min(j + 3, runs.length); k++) {
      const m = /(\d+)\.(\d+)/.exec(runs[k].text);
      if (m) {
        const major = Number(m[1]);
        return { version: `${m[1]}.${m[2]}`, year: major > 10 ? major + 1998 : null };
      }
    }
  }
  return null;
}

/** The ASCII text runs of a stream of at least three characters, in order. */
function asciiRuns(data: Uint8Array): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let text = "";
  let at = 0;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c >= 0x20 && c < 0x7f) {
      if (!text) at = i;
      text += String.fromCharCode(c);
    } else {
      if (text.length >= 3) out.push({ at, text });
      text = "";
    }
  }
  if (text.length >= 3) out.push({ at, text });
  return out;
}

/** The UTF-16 text runs of a stream of at least three characters, in order. */
function utf16Runs(data: Uint8Array): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let text = "";
  let at = 0;
  for (let i = 0; i + 1 < data.length; i += 2) {
    const c = data[i] | (data[i + 1] << 8);
    if (c >= 0x20 && c < 0x7f) {
      if (!text) at = i;
      text += String.fromCharCode(c);
    } else {
      if (text.length >= 3) out.push({ at, text });
      text = "";
    }
  }
  if (text.length >= 3) out.push({ at, text });
  return out;
}

/** The class table from ClassDirectory3, ClassDirectory2 or ClassDirectory (the first one present). */
export function readClassTable(chunks: MaxChunk[]): MaxClass[] {
  const out: MaxClass[] = [];
  for (const c of chunksOf(chunks, 0x2040)) {
    const ids = firstChunk(c.children, 0x2060);
    if (!ids || ids.data.length < 16) throw new Error("a class in the scene's class table has no id record");
    const v = new DataView(ids.data.buffer, ids.data.byteOffset, ids.data.byteLength);
    const nameChunk = firstChunk(c.children, 0x2042);
    out.push({
      dll: v.getInt32(0, true),
      id: v.getBigUint64(4, true),
      superId: v.getUint32(12, true),
      name: nameChunk ? utf16(nameChunk.data) : "",
    });
  }
  return out;
}

/** The chunk types a list of chunks holds, counted (the per-stream census the ledger page logs). */
export function chunkCensus(chunks: MaxChunk[], into = new Map<number, number>()): Map<number, number> {
  for (const c of chunks) {
    into.set(c.type, (into.get(c.type) ?? 0) + 1);
    chunkCensus(c.children, into);
  }
  return into;
}

/** The references of a node or object: a positional 0x2034 list of scene indices. */
function positionalRefs(c: MaxChunk): number[] {
  const r = firstChunk(c.children, 0x2034);
  if (!r) return [];
  const out: number[] = [];
  for (let at = 0; at + 4 <= r.data.length; at += 4) out.push(u32(r.data, at));
  return out;
}

/** The keyed references of a node or object: a 0x2035 header, then (key, scene index) pairs. */
function keyedRefs(c: MaxChunk): Map<number, number> {
  const out = new Map<number, number>();
  const r = firstChunk(c.children, 0x2035);
  if (!r) return out;
  for (let at = 4; at + 8 <= r.data.length; at += 8) out.set(u32(r.data, at), u32(r.data, at + 4));
  return out;
}

// --- transforms: a row-major 4 x 4 matrix, column vectors ---------------------------------------------------

type Mat = number[];

const identity = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: Mat, b: Mat): Mat {
  const o = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c];
  return o;
}

// --- geometry -------------------------------------------------------------------------------------------------

/** Triangles of an Editable Mesh (its 0x0914 positions and 0x0912 faces), in object space, each as 9 numbers. */
function editableMesh(container: MaxChunk, skipped: Record<string, number>): number[][] {
  const vertsChunk = firstChunk(container.children, 0x0914);
  const facesChunk = firstChunk(container.children, 0x0912);
  if (!vertsChunk || !facesChunk) return [];
  const vd = vertsChunk.data;
  const vv = new DataView(vd.buffer, vd.byteOffset, vd.byteLength);
  const nv = Math.min(u32(vd, 0), Math.floor((vd.length - 4) / 12));
  const verts = (i: number) => [vv.getFloat32(4 + i * 12, true), vv.getFloat32(8 + i * 12, true), vv.getFloat32(12 + i * 12, true)];
  const fd = facesChunk.data;
  const fv = new DataView(fd.buffer, fd.byteOffset, fd.byteLength);
  const nf = Math.min(u32(fd, 0), Math.floor((fd.length - 4) / 20));
  const out: number[][] = [];
  for (let f = 0; f < nf; f++) {
    const at = 4 + f * 20;
    const a = fv.getUint32(at, true), b = fv.getUint32(at + 4, true), c = fv.getUint32(at + 8, true);
    if (a >= nv || b >= nv || c >= nv) {
      skipped["face with a bad vertex index"] = (skipped["face with a bad vertex index"] ?? 0) + 1;
      continue;
    }
    out.push([...verts(a), ...verts(b), ...verts(c)]);
  }
  return out;
}

/**
 * Polygons of an Editable Poly's 0x011A variable records: a count and that many point indices, then a
 * uint16 flags word. Flag 0x01 adds two uint16s, 0x08 a uint16 material group, 0x10 a uint32 smoothing
 * group, and 0x20 2 * (count - 3) uint32s of extra bits (BlenderMax's docs; the extra bits are skipped).
 */
function polyRecords(data: Uint8Array): { points: number[]; material: number }[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: { points: number[]; material: number }[] = [];
  // a leading uint32 counts the polygons (102 in the Batak House roof); each record follows it
  const polygons = v.getUint32(0, true);
  let at = 4;
  for (let p = 0; p < polygons && at + 4 <= data.length; p++) {
    const n = v.getUint32(at, true);
    at += 4;
    if (n < 3 || at + n * 4 + 2 > data.length) break;
    const points: number[] = [];
    for (let i = 0; i < n; i++) points.push(v.getUint32(at + i * 4, true));
    at += n * 4;
    const flags = v.getUint16(at, true);
    at += 2;
    let material = 0;
    if (flags & 0x01) at += 4;
    if (flags & 0x08) { material = v.getUint16(at, true); at += 2; }
    if (flags & 0x10) at += 4;
    if (flags & 0x20) at += 8 * (n - 3);
    if (at > data.length) break;
    out.push({ points, material });
  }
  return out;
}

/**
 * Triangles of an Editable Poly (or PolyMeshObject): 0x0100 records (index, x, y, z) give the points.
 * Polygons come from the 0x011A variable records (BlenderMax's layout, the one 3ds Max 2022 files use),
 * or from older 0x0118 face containers whose 0x0110 lists their points by index. Each polygon is fanned into triangles.
 */
function editablePoly(container: MaxChunk, skipped: Record<string, number>): number[][] {
  const pts = new Map<number, number[]>();
  const pChunk = firstChunk(container.children, 0x0100);
  if (pChunk) {
    const d = pChunk.data;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const n = Math.min(u32(d, 0), Math.floor((d.length - 4) / 16));
    // each record is a uint32 then x, y, z. The uint32 is the point's index when those differ from record to
    // record; in the 2022 files it is one constant (0x02000301), and the polygons then count points by position.
    const fields = new Set<number>();
    for (let i = 0; i < n; i++) fields.add(v.getUint32(4 + i * 16, true));
    const byField = fields.size === n;
    for (let i = 0; i < n; i++) {
      const at = 4 + i * 16;
      const key = byField ? v.getUint32(at, true) : i;
      pts.set(key, [v.getFloat32(at + 4, true), v.getFloat32(at + 8, true), v.getFloat32(at + 12, true)]);
    }
  }
  const polys: number[][] = [];
  const variable = firstChunk(container.children, 0x011a);
  if (variable) for (const p of polyRecords(variable.data)) polys.push(p.points);
  for (const face of chunksOf(container.children, 0x0118)) {
    const list = firstChunk(face.children, 0x0110);
    if (!list) continue;
    const d = list.data;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const n = Math.min(u32(d, 0), Math.floor((d.length - 4) / 4));
    polys.push(Array.from({ length: n }, (_, i) => v.getUint32(4 + i * 4, true)));
  }
  const out: number[][] = [];
  for (const indices of polys) {
    const corners: number[][] = [];
    let missing = false;
    for (const i of indices) {
      const p = pts.get(i);
      if (!p) { missing = true; break; }
      corners.push(p);
    }
    if (missing || corners.length < 3) {
      skipped["polygon with a missing point"] = (skipped["polygon with a missing point"] ?? 0) + 1;
      continue;
    }
    for (let i = 1; i + 1 < corners.length; i++) out.push([...corners[0], ...corners[i], ...corners[i + 1]]);
  }
  return out;
}

/** Reads a scene's `.max` bytes into a MeshFile: its nodes placed by their stored transforms, its meshes as parts. */
/** A spline's knot record: 52 bytes (knot type, line type, an aux float, the point, its in and out tangents, a trailing float). */
const KNOT_BYTES = 52;
const SPLINE_KNOTS = 0x290a;
const SPLINE_CLOSED = 0x290d;

/** The chunks that hold a spline's knots (its 0x290A records), searched down the object's containers. */
function splineOwner(chunks: readonly MaxChunk[], depth = 0): readonly MaxChunk[] | null {
  if (depth > MAX_DEPTH) return null;
  if (chunks.some((c) => c.type === SPLINE_KNOTS)) return chunks;
  for (const c of chunks) {
    if (!c.container) continue;
    const found = splineOwner(c.children, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * A spline's knot points in its own coordinates (x, y, z triples), and whether its 0x290D flag closes it.
 * Only the knots are read: the curve between them is not evaluated, so the line is drawn through the knots.
 */
function readSpline(owner: readonly MaxChunk[]): { points: number[]; closed: boolean; knotCountDisagrees: boolean } {
  const knots = firstChunk(owner, SPLINE_KNOTS)!;
  const d = knots.data;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const count = Math.floor(d.length / KNOT_BYTES);
  const points: number[] = [];
  for (let k = 0; k < count; k++) {
    const at = k * KNOT_BYTES + 12;
    points.push(v.getFloat32(at, true), v.getFloat32(at + 4, true), v.getFloat32(at + 8, true));
  }
  const declared = firstChunk(owner, 0x2900);
  const closedChunk = firstChunk(owner, SPLINE_CLOSED);
  return {
    points,
    closed: closedChunk !== null && closedChunk.data.length >= 4 && u32(closedChunk.data, 0) !== 0,
    knotCountDisagrees: declared !== null && declared.data.length >= 4 && u32(declared.data, 0) !== count,
  };
}

export function readMax(bytes: Uint8Array, name: string): MeshFile {
  if (!isCompoundFile(bytes)) throw new Error(`${name} isn't a 3ds Max scene: it has no compound-file header`);
  const streams = readCompoundFile(bytes);
  const stream = (n: string): Uint8Array | null => {
    const f = streams.get(n);
    return f ? f() : null;
  };
  const sceneRaw = stream("Scene");
  if (!sceneRaw) throw new Error(`${name} has no Scene stream: it isn't a 3ds Max scene`);
  let classDir: Uint8Array | null = null;
  for (const n of ["ClassDirectory3", "ClassDirectory2", "ClassDirectory"]) {
    classDir = stream(n);
    if (classDir) break;
  }
  if (!classDir) throw new Error(`${name} has no class directory stream, so its objects can't be named`);
  const classes = readClassTable(readChunks(unwrapStream(classDir)));

  const sceneTop = readChunks(unwrapStream(sceneRaw));
  const sceneRoot = sceneTop.find((c) => c.container);
  if (!sceneRoot) throw new Error(`${name}'s Scene stream holds no scene`);
  const kids = sceneRoot.children;

  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const classOf = (i: number): MaxClass | null => {
    const k = kids[i];
    return k && k.type < classes.length ? classes[k.type] : null;
  };
  const className = (i: number): string => {
    const c = classOf(i);
    if (!c) return "unknown class";
    return c.name || `class 0x${c.id.toString(16)}`;
  };

    /** A spline behind any derived wrappers: its knot chunks' owner, and the modifiers stacked on it (top first). */
  const splineAt = (index: number, depth = 0): { owner: readonly MaxChunk[]; modifiers: number[] } | null => {
    if (depth > MAX_DEPTH) return null;
    const obj = kids[index];
    if (!obj) return null;
    if (obj.type === DERIVED_TYPE || obj.type === DERIVED_WORLD_TYPE) {
      const refs = positionalRefs(obj);
      if (refs.length === 0) return null;
      const inner = splineAt(refs[refs.length - 1], depth + 1);
      return inner ? { owner: inner.owner, modifiers: [...refs.slice(0, -1), ...inner.modifiers] } : null;
    }
    const cls = classOf(index);
    if (!cls || cls.id === EDITABLE_MESH || cls.id === EDITABLE_POLY || cls.id === POLY_MESH_OBJECT) return null;
    const owner = splineOwner(obj.children);
    return owner ? { owner, modifiers: [] } : null;
  };

/** The mesh of a scene object, in object space; a derived wrapper's base object is the last reference. */
  const meshOf = (index: number, depth = 0): number[][] | null => {
    if (depth > MAX_DEPTH) throw new Error(`${name}'s objects are nested too deeply`);
    const obj = kids[index];
    if (!obj) return null;
    // An object-space or world-space derived wrapper has a fixed chunk type (0x2032, 0x2033), not a class index:
    // its positional references are the modifiers from the top of the stack down, then the base object.
    if (obj.type === DERIVED_TYPE || obj.type === DERIVED_WORLD_TYPE) {
      const refs = positionalRefs(obj);
      if (refs.length === 0) return null;
      for (const m of refs.slice(0, -1)) skipped[`modifier ${className(m)}`] = (skipped[`modifier ${className(m)}`] ?? 0) + 1;
      return meshOf(refs[refs.length - 1], depth + 1);
    }
    const cls = classOf(index);
    if (!cls) {
      // a chunk type past the class table: the file names a class this reader does not have, so it is counted
      const key = `unmapped class 0x${obj.type.toString(16)}`;
      skipped[key] = (skipped[key] ?? 0) + 1;
      return null;
    }
    if (cls.id !== EDITABLE_MESH && cls.id !== EDITABLE_POLY && cls.id !== POLY_MESH_OBJECT) {
      skipped[className(index)] = (skipped[className(index)] ?? 0) + 1;
      return null;
    }
    const container = firstChunk(obj.children, 0x08fe);
    if (!container) {
      skipped[`${className(index)} without a mesh`] = (skipped[`${className(index)} without a mesh`] ?? 0) + 1;
      return null;
    }
    return cls.id === EDITABLE_MESH ? editableMesh(container, skipped) : editablePoly(container, skipped);
  };

  // The nodes: each node's parent (0x0960, a scene index), its name (0x0962), its object (slot 1 of its keyed
  // references), its material (slot 3), its placement (its key-0 controller at time 0, parent not included) and its
  // object offset (the pivot, 0x096A to 0x096C), which BlenderMax applies to the object's geometry.
  type Node = { index: number; name: string; parent: number | null; local: Mat; pivot: Mat; object: number | null; material: number | null };
  const nodes = new Map<number, Node>();
  let badControllers = 0;
  const reader = new ControllerReader({
    chunkAt: (i) => kids[i] ?? null,
    classIdAt: (i) => classOf(i)?.id ?? null,
    nameAt: (i) => className(i),
    refsOf: positionalRefs,
  });
  kids.forEach((node, index) => {
    const cls = classOf(index);
    if (!cls || cls.id !== NODE_CLASS || cls.superId !== NODE_SUPER) return;
    const p = firstChunk(node.children, 0x0960);
    const parentIndex = p ? u32(p.data, 0) : 0xffffffff;
    const nm = firstChunk(node.children, 0x0962);
    const refs = keyedRefs(node);
    let local: Mat;
    try {
      local = reader.controllerMatrix(keyZeroRef(node));
    } catch (e) {
      // a controller whose key records don't fit their layout: place the node at its parent, say so, and read on
      local = identityMat();
      badControllers++;
      if (badControllers === 1) warnings.push(`a node's controller could not be read (${(e as Error).message}): it is placed at its parent's origin`);
    }
    nodes.set(index, {
      index,
      name: nm ? utf16(nm.data) : "",
      parent: parentIndex < kids.length && parentIndex !== index ? parentIndex : null,
      local,
      pivot: objectOffset(node),
      object: refs.get(1) ?? null,
      material: refs.get(3) ?? null,
    });
  });
  if (badControllers > 1) warnings.push(`${badControllers} nodes' controllers could not be read and were placed at their parents' origins`);
  for (const [name, count] of reader.unevaluated) skipped[`controller ${name}`] = count;
  if (reader.unevaluated.size > 0) warnings.push(`${[...reader.unevaluated.values()].reduce((a, b) => a + b, 0)} controller(s) not evaluated (${[...reader.unevaluated.keys()].join(", ")}): those parts of the placement are left as identity`);
  if (reader.keyed > 0) warnings.push(`${reader.keyed} keyed controller value(s) taken at their earliest key (time 0 is not the key's time; no animation is read)`);
  warnings.push("node hidden flags are not read: every node is shown");
  warnings.push("units are not read from Config: inches assumed (3ds Max's default); z up");

  // A node's world matrix is its parent's times its own, with a guard against cycles.
  const worldOf = (i: number, seen = new Set<number>()): Mat => {
    const n = nodes.get(i);
    if (!n) return identity();
    if (seen.has(i)) throw new Error(`${name}'s nodes have a parent cycle`);
    seen.add(i);
    return n.parent === null ? n.local : mul(worldOf(n.parent, seen), n.local);
  };

  /**
   * A Standard material's diffuse colour, as BlenderMax reads it: the material's second positional reference holds its
   * colours, whose first reference is the parameter block; property 0x01 is the diffuse, its three floats the last 12 bytes.
   * "legacy" when the material uses the pre-ParamBlock2 layout, which is not read.
   */
  const standardDiffuse = (index: number): { r: number; g: number; b: number } | "legacy" | null => {
    const obj = kids[index];
    const cls = classOf(index);
    if (!obj || !cls || cls.id !== STANDARD_CLASS || cls.superId !== STANDARD_SUPER) return null;
    const refs = positionalRefs(obj);
    if (refs.length < 3) return null;
    const first = classOf(refs[0]);
    if (first && first.id === LEGACY_PARAMBLOCK) return "legacy";
    const colours = kids[refs[2]];
    if (!colours) return null;
    const colourRefs = positionalRefs(colours);
    const block = colourRefs.length ? kids[colourRefs[0]] : undefined;
    if (!block) return null;
    for (const c of block.children) {
      if (c.container || c.data.length < 14) continue;
      if (new DataView(c.data.buffer, c.data.byteOffset, c.data.byteLength).getUint16(0, true) !== 1) continue;
      const v = new DataView(c.data.buffer, c.data.byteOffset, c.data.byteLength);
      const at = c.data.length - 12;
      const rgb = [v.getFloat32(at, true), v.getFloat32(at + 4, true), v.getFloat32(at + 8, true)];
      if (rgb.some((x) => !Number.isFinite(x) || x < 0 || x > 1)) return null;
      return { r: rgb[0], g: rgb[1], b: rgb[2] };
    }
    return null;
  };

  const parts: MeshFile["parts"] = [];
  const shapes: NonNullable<MeshFile["shapes"]> = [];
  let splines = 0, knotDisagree = 0, colours = 0, legacyColours = 0;
  for (const n of nodes.values()) {
    if (n.object === null) continue;
    // a spline (a Line) is read as a 2D polyline through its knots, in plan, placed by its node's world matrix
    const spline = splineAt(n.object);
    if (spline) {
      for (const m of spline.modifiers) skipped[`modifier ${className(m)}`] = (skipped[`modifier ${className(m)}`] ?? 0) + 1;
      const sp = readSpline(spline.owner);
      if (sp.knotCountDisagrees) knotDisagree++;
      if (sp.points.length >= 6) {
        const w = worldOf(n.index);
        const pts: { x: number; y: number }[] = [];
        for (let k = 0; k < sp.points.length; k += 3) {
          const x = sp.points[k], y = sp.points[k + 1], z = sp.points[k + 2];
          pts.push({
            x: (w[0] * x + w[1] * y + w[2] * z + w[3]) * frameMm,
            y: (w[4] * x + w[5] * y + w[6] * z + w[7]) * frameMm,
          });
        }
        shapes.push({ shape: { kind: "polyline", points: pts, closed: sp.closed }, source: n.name || `Node ${n.index}` });
        splines++;
      }
      continue;
    }
    const tris = meshOf(n.object);
    if (!tris || tris.length === 0) continue;
    // BlenderMax: the object's vertices go through its object offset, then the node's world matrix
    const w = mul(worldOf(n.index), n.pivot);
    const faces = tris.map((tri) => {
      const out: number[] = [];
      for (let c = 0; c < 3; c++) {
        const x = tri[c * 3], y = tri[c * 3 + 1], z = tri[c * 3 + 2];
        out.push(w[0] * x + w[1] * y + w[2] * z + w[3], w[4] * x + w[5] * y + w[6] * z + w[7], w[8] * x + w[9] * y + w[10] * z + w[11]);
      }
      return out;
    });
    const diffuse = n.material !== null ? standardDiffuse(n.material) : null;
    if (diffuse === "legacy") legacyColours++;
    else if (diffuse) colours++;
    parts.push({ name: n.name || `Node ${n.index}`, faces, ...(diffuse && diffuse !== "legacy" ? { color: diffuse } : {}) });
  }

  if (colours > 0) warnings.push(`${colours} part(s) take their node's Standard diffuse colour: a multi-material's sub-materials are not split, so they take the node's`);
  if (legacyColours > 0) warnings.push(`${legacyColours} part(s) with a Standard material in the pre-ParamBlock2 layout: their colour is not read`);
  if (splines > 0) warnings.push(`${splines} spline(s) read as polylines through their knots: the curves between knots are not evaluated`);
  if (knotDisagree > 0) warnings.push(`${knotDisagree} spline(s) whose declared knot count disagrees with their knot records`);
  return { parts, ...(shapes.length ? { shapes } : {}), skipped, frame: { mm: frameMm, yUp: false }, warnings };
}

/** What a scan of a `.max` file finds about its structure, for the ledger's census (not for drawing). */
export interface MaxScan {
  release: MaxRelease | null;
  /** the stream names, in the file's directory order */
  streams: string[];
  /** the class table's length */
  classes: number;
  /** the scene's nodes (class 1, superclass 1) */
  nodes: number;
  /** how many chunk-framed streams were walked, and how many were not chunk-framed (FileAssetMetaData and the like) */
  chunkedStreams: number;
  unchunkedStreams: string[];
  /** the chunk types seen across the walked streams, with how many of each */
  census: Map<number, number>;
}

/** The streams that hold chunk-framed scene data (the rest are summary or record tables). */
const CHUNK_STREAMS = ["Scene", "ClassDirectory3", "ClassDirectory2", "ClassDirectory", "DllDirectory", "Config", "ClassData", "VideoPostQueue"];

/** Walks a `.max` file's streams and counts what is in them, without reading its geometry. */
export function scanMax(bytes: Uint8Array): MaxScan {
  if (!isCompoundFile(bytes)) throw new Error("not a compound file, so not a 3ds Max scene");
  const streams = readCompoundFile(bytes);
  const names = [...streams.keys()];
  const summary = streams.get("\x05DocumentSummaryInformation")?.();
  const release = summary ? maxRelease(summary) : null;
  const census = new Map<number, number>();
  const unchunked: string[] = [];
  let chunked = 0;
  let classes = 0;
  let nodes = 0;
  for (const name of names) {
    if (!CHUNK_STREAMS.includes(name)) continue;
    let chunks: MaxChunk[];
    try {
      chunks = readChunks(unwrapStream(streams.get(name)!()));
    } catch {
      unchunked.push(name);
      continue;
    }
    chunked++;
    chunkCensus(chunks, census);
    if (name.startsWith("ClassDirectory")) {
      classes = readClassTable(chunks).length;
    }
    if (name === "Scene") {
      const table = readClassTable(readChunks(unwrapStream(streams.get("ClassDirectory3")?.() ?? streams.get("ClassDirectory2")?.() ?? streams.get("ClassDirectory")!())));
      const root = chunks.find((c) => c.container);
      nodes = (root?.children ?? []).filter((k) => k.type < table.length && table[k.type].id === NODE_CLASS && table[k.type].superId === NODE_SUPER).length;
    }
  }
  return { release, streams: names, classes, nodes, chunkedStreams: chunked, unchunkedStreams: unchunked, census };
}
