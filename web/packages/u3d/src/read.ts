// U3D (Universal 3D, ECMA-363) and 3D PDFs, the reading side (no DOM). parseU3d reads a .u3d file's blocks: the
// modifier chains (their CLOD mesh declarations and shading modifiers), the lit texture shaders and materials for the
// colours, the group and model nodes with their transforms, and each CLOD base mesh continuation, decoded with the
// bit encoding of clause 10 (u3dBits.ts). Each model node comes in as one part per material of its mesh, placed by
// its world transform. Progressive mesh continuations are read for geometry (u3dProgressive.ts; a mesh that does not
// reach its declared counts is left out and counted); line sets, point sets, textures and the views and lights are left out and counted. parsePdf3d reads a PDF's 3D streams (its /3D annotations'
// /3DD streams, /Subtype /U3D or /PRC) with the right reader and merges them; parseU3d is the reader for the U3D ones.
//
// The block walk, the mesh and the arithmetic decoder follow ralovich/u3d (MIT, Kristof Ralovich; licence text in
// web/public/licences/u3d-ralovich.txt), with the fixes the spec needs: an escape's U32 is its low and high U16 (not
// shifted by eight bits), and every node's parent list is read in full. The block layouts are from ECMA-363 4th edition.

import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { decodeLatin1, type MeshPart, flatFaces } from "@rodeo.build/format";
import { inflate } from "@rodeo.build/codecs";
import { C_SHADING, U3dBits, U3dDecoder } from "./u3dBits.ts";
import { parsePrc } from "./prc.ts";
import { readGrowth } from "./u3dProgressive.ts";

/** the block types (the first word of each block) that are read */
const BT = {
  fileHeader: 0x00443355,
  reference: 0xffffff12,
  chain: 0xffffff14,
  priority: 0xffffff15,
  newType: 0xffffff16,
  group: 0xffffff21,
  model: 0xffffff22,
  light: 0xffffff23,
  view: 0xffffff24,
  clodDecl: 0xffffff31,
  clodBase: 0xffffff3b,
  clodProgressive: 0xffffff3c,
  lineSet: 0xffffff3f,
  shading: 0xffffff45,
  clodModifier: 0xffffff46,
  lightResource: 0xffffff51,
  viewResource: 0xffffff52,
  litShader: 0xffffff53,
  material: 0xffffff54,
  texture: 0xffffff55,
  motion: 0xffffff56,
  textureCont: 0xffffff5c,
} as const;

/**
 * How a transform's sixteen stored numbers make the matrix. The default reads them column by column (the
 * translation in elements 12 to 14); "rows" reads them row by row (the translation in 3, 7 and 11). Chosen against
 * the sample files; see u3d.check.ts.
 */
export const U3D_MATRIX_ORDER: "columns" | "rows" = "columns";

interface Block {
  type: number;
  data: Uint8Array;
  meta: Uint8Array;
}

/** one block at a byte offset, with the offset of the next (blocks are padded to 4 bytes); null at the end */
function blockAt(bytes: Uint8Array, at: number): { block: Block; next: number } | null {
  if (at + 12 > bytes.length) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = dv.getUint32(at, true);
  const dataSize = dv.getUint32(at + 4, true);
  const metaSize = dv.getUint32(at + 8, true);
  const dataStart = at + 12;
  if (dataStart + dataSize > bytes.length) return null;
  const data = bytes.subarray(dataStart, dataStart + dataSize);
  let p = dataStart + dataSize + ((4 - (dataSize % 4)) % 4);
  if (p + metaSize > bytes.length) return null;
  const meta = bytes.subarray(p, p + metaSize);
  p += metaSize + ((4 - (metaSize % 4)) % 4);
  return { block: { type, data, meta }, next: p };
}

/** a CLOD mesh declaration: the counts and the shadings (materials) its base mesh uses */
interface MeshDecl {
  name: string;
  chain: string;
  excludeNormals: boolean;
  faceCount: number;
  positionCount: number;
  /** the position inverse quantisation factor (the first of the five) */
  positionIqf: number;
  minResolution: number;
  finalResolution: number;
  normalCount: number;
  diffuseCount: number;
  specularCount: number;
  texcoordCount: number;
  shadings: { hasDiffuse: boolean; hasSpecular: boolean; layers: number }[];
}

/** a CLOD base mesh continuation: the vertices and the faces, each face with its shading and its corners' positions */
interface BaseMesh {
  name: string;
  positions: number[][];
  faces: { material: number; pos: [number, number, number] }[];
}

interface ShadingModifier {
  chain: string;
  /** per shading: the names of its shaders (each names a lit texture shader) */
  lists: string[][];
}

interface Material {
  diffuse?: [number, number, number];
  opacity?: number;
}

interface NodeRec {
  name: string;
  parents: { name: string; m: number[] }[];
  /** a model node: the name of its model resource chain; null for a group */
  resource: string | null;
}

interface State {
  noCompression: boolean;
  dec: U3dDecoder;
  decls: MeshDecl[];
  chainDecls: Map<string, MeshDecl[]>;
  shadings: Map<string, ShadingModifier[]>;
  bases: Map<string, BaseMesh>;
  litShaders: Map<string, string>;
  materials: Map<string, Material>;
  nodes: Map<string, NodeRec>;
  models: NodeRec[];
  skipped: Record<string, number>;
  warnings: string[];
  /** the blocks that read; each counted once */
  read: number;
  /** blocks that could not be read, with why (the first few are kept as warnings) */
  failed: number;
  /** the file's units scaling factor, in metres per unit, when the profile defines the units */
  unitsMetres?: number;
  /** how deep the modifier chain being read sits inside others */
  chainDepth: number;
}

const MAX_FACES = 1 << 20;
const MAX_VERTICES = 1 << 20;

function skip(st: State, what: string, n = 1): void {
  st.skipped[what] = (st.skipped[what] ?? 0) + n;
}

/**
 * How deep a modifier chain may sit inside another: the spec has no nested chains, so a file that nests them is a corrupt
 * one, and the cap keeps a corrupt file from running out of call stack.
 */
const MAX_CHAIN_DEPTH = 8;

/** the chain's own name, then its modifiers (a chain block's data: its name, flags, bounds, and its modifier blocks) */
function readChain(data: Uint8Array, st: State): void {
  if (st.chainDepth >= MAX_CHAIN_DEPTH) throw new Error("chains nested too deep");
  st.chainDepth++;
  try {
    readChainBody(data, st);
  } finally {
    st.chainDepth--;
  }
}

function readChainBody(data: Uint8Array, st: State): void {
  const b = new U3dBits(data);
  const name = b.str();
  b.u32(); // type
  const attributes = b.u32();
  if (attributes & 1) for (let i = 0; i < 4; i++) b.f32();
  if (attributes & 2) for (let i = 0; i < 6; i++) b.f32();
  b.align4();
  const count = b.u32();
  if (count > 512) throw new Error(`a chain with ${count} modifiers`);
  let at = b.pos >>> 3;
  for (let i = 0; i < count; i++) {
    const r = blockAt(data, at);
    if (!r) throw new Error("the chain's modifiers end early");
    at = r.next;
    const t = r.block.type;
    if (t === BT.clodDecl) readDecl(r.block.data, st, name);
    else if (t === BT.shading) readShading(r.block.data, st, name);
    else readBlock(r.block, st);
  }
}

function readDecl(data: Uint8Array, st: State, chain: string): void {
  const b = new U3dBits(data);
  const name = b.str();
  b.u32(); // chain index
  const attrs = b.u32();
  const faceCount = b.u32();
  const positionCount = b.u32();
  const normalCount = b.u32();
  const diffuseCount = b.u32();
  const specularCount = b.u32();
  const texcoordCount = b.u32();
  const shadingCount = b.u32();
  if (shadingCount > 64) throw new Error(`a mesh with ${shadingCount} shadings`);
  const shadings: MeshDecl["shadings"] = [];
  for (let i = 0; i < shadingCount; i++) {
    const sattr = b.u32();
    const layers = b.u32();
    if (layers > 8) throw new Error(`a shading with ${layers} texture layers`);
    for (let j = 0; j < layers; j++) b.u32();
    b.u32(); // original shading ID
    shadings.push({ hasDiffuse: (sattr & 1) !== 0, hasSpecular: (sattr & 2) !== 0, layers });
  }
  const minResolution = b.u32();
  const finalResolution = b.u32();
  b.u32();
  b.u32();
  b.u32(); // quality factors
  const iqf: number[] = [];
  for (let i = 0; i < 5; i++) iqf.push(b.f32()); // inverse quantisations: position, normal, texcoord, diffuse, specular
  for (let i = 0; i < 3; i++) b.f32(); // crease, update and tolerance
  const bones = b.u32();
  if (bones > 0) throw new Error("a mesh with bones is not read");
  const decl: MeshDecl = {
    name,
    chain,
    excludeNormals: (attrs & 1) !== 0,
    faceCount,
    positionCount,
    positionIqf: iqf[0],
    minResolution,
    finalResolution,
    normalCount,
    diffuseCount,
    specularCount,
    texcoordCount,
    shadings,
  };
  st.decls.push(decl);
  const list = st.chainDecls.get(chain) ?? [];
  list.push(decl);
  st.chainDecls.set(chain, list);
}

function readShading(data: Uint8Array, st: State, chain: string): void {
  const b = new U3dBits(data);
  b.str(); // name, the chain's name
  b.u32(); // chain index
  b.u32(); // attributes
  const listCount = b.u32();
  const lists: string[][] = [];
  for (let i = 0; i < listCount; i++) {
    const n = b.u32();
    const names: string[] = [];
    for (let j = 0; j < n; j++) names.push(b.str());
    lists.push(names);
  }
  const list = st.shadings.get(chain) ?? [];
  list.push({ chain, lists });
  st.shadings.set(chain, list);
}

function readBase(data: Uint8Array, st: State): void {
  st.dec.reset();
  const b = new U3dBits(data);
  const name = b.str();
  b.u32(); // chain index
  const faceCount = b.u32();
  const posCount = b.u32();
  const normCount = b.u32();
  const diffCount = b.u32();
  const specCount = b.u32();
  const texCount = b.u32();
  for (const n of [faceCount, posCount, normCount, diffCount, specCount, texCount]) {
    if (n > (n === faceCount ? MAX_FACES : MAX_VERTICES)) throw new Error("a base mesh is too big");
  }
  const decl = st.decls.find((d) => d.name === name);
  if (!decl) throw new Error(`no CLOD mesh declaration named "${name}" before its base mesh`);
  const positions: number[][] = new Array(posCount);
  for (let i = 0; i < posCount; i++) positions[i] = [b.f32(), b.f32(), b.f32()];
  for (let i = 0; i < normCount; i++) for (let k = 0; k < 3; k++) b.f32();
  for (let i = 0; i < diffCount; i++) for (let k = 0; k < 4; k++) b.f32();
  for (let i = 0; i < specCount; i++) for (let k = 0; k < 4; k++) b.f32();
  for (let i = 0; i < texCount; i++) for (let k = 0; k < 4; k++) b.f32();

  const faces: BaseMesh["faces"] = new Array(faceCount);
  const dec = st.dec;
  const noComp = st.noCompression;
  void noComp;
  for (let f = 0; f < faceCount; f++) {
    const material = dec.readCompressedU32(b, C_SHADING);
    const sh = decl.shadings[material];
    if (!sh) throw new Error("a face with a shading the declaration does not have");
    const pos: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const p = dec.readCompressedU32(b, rangeCtx(posCount));
      if (p >= decl.positionCount) throw new Error("a face's position index is out of range");
      pos[i] = p;
      if (!decl.excludeNormals) {
        const n = dec.readCompressedU32(b, rangeCtx(normCount));
        if (n >= decl.normalCount) throw new Error("a face's normal index is out of range");
      }
      if (sh.hasDiffuse) {
        const d = dec.readCompressedU32(b, rangeCtx(diffCount));
        if (d >= decl.diffuseCount) throw new Error("a face's colour index is out of range");
      }
      if (sh.hasSpecular) {
        const s = dec.readCompressedU32(b, rangeCtx(specCount));
        if (s >= decl.specularCount) throw new Error("a face's colour index is out of range");
      }
      for (let j = 0; j < sh.layers; j++) {
        const t = dec.readCompressedU32(b, rangeCtx(texCount));
        if (t >= decl.texcoordCount) throw new Error("a face's texture index is out of range");
      }
    }
    faces[f] = { material, pos };
  }
  dec.release(C_SHADING);
  st.bases.set(name, { name, positions, faces });
}

/**
 * A progressive mesh continuation: its mesh's name, chain index and update range, then the resolution updates (the
 * geometry of the detail beyond the base mesh). The mesh grows from its base layer, if it has one, else from nothing.
 */
function readProgressiveBlock(data: Uint8Array, st: State): void {
  const b = new U3dBits(data);
  const name = b.str();
  b.u32(); // chain index
  const start = b.u32();
  const end = b.u32();
  const decl = st.decls.find((d) => d.name === name);
  if (!decl) throw new Error(`no CLOD mesh declaration named "${name}" before its progressive continuation`);
  if (end < start || end - start > MAX_VERTICES) throw new Error("a progressive range that is not read");
  if (decl.diffuseCount > 0 || decl.specularCount > 0 || decl.texcoordCount > 0) {
    throw new Error("a progressive mesh with colours or texture coordinates is not read");
  }
  const sh = decl.shadings;
  if (sh.some((s) => s.hasDiffuse || s.hasSpecular || s.layers > 0)) {
    throw new Error("a progressive mesh with colours or texture coordinates is not read");
  }
  // grown on a copy, so that a block that fails leaves the base layer as it was
  const base = st.bases.get(name);
  const work = {
    positions: base ? base.positions.slice() : [],
    faces: base ? base.faces.map((f) => ({ material: f.material, pos: [...f.pos] as [number, number, number] })) : [],
  };
  st.dec.reset();
  readGrowth(b, st.dec, work, { positionIqf: decl.positionIqf, excludeNormals: decl.excludeNormals, shadingCount: sh.length }, end - start);
  st.dec.release(C_SHADING);
  if (work.positions.length !== decl.positionCount || work.faces.length !== decl.faceCount) {
    throw new Error(
      `the progressive mesh grew to ${work.positions.length} positions and ${work.faces.length} faces, the declaration says ${decl.positionCount} and ${decl.faceCount}`,
    );
  }
  st.bases.set(name, { name, positions: work.positions, faces: work.faces });
}

/** the static context of a range of n values (ralovich's rangeContext) */
function rangeCtx(n: number): number {
  return 0x0400 + n;
}

function readGroup(data: Uint8Array, st: State): void {
  const b = new U3dBits(data);
  const name = b.str();
  const parents = readParents(b);
  st.nodes.set(name, { name, parents, resource: null });
}

function readModel(data: Uint8Array, st: State): void {
  const b = new U3dBits(data);
  const name = b.str();
  const parents = readParents(b);
  const resource = b.str();
  b.u32(); // visibility
  const node: NodeRec = { name, parents, resource };
  st.nodes.set(name, node);
  st.models.push(node);
}

function readParents(b: U3dBits): { name: string; m: number[] }[] {
  const n = b.u32();
  if (n > 256) throw new Error("a node with too many parents");
  const out: { name: string; m: number[] }[] = [];
  for (let i = 0; i < n; i++) {
    const name = b.str();
    const m: number[] = [];
    for (let k = 0; k < 16; k++) m.push(b.f32());
    out.push({ name, m });
  }
  return out;
}

function readLit(data: Uint8Array, st: State): void {
  const b = new U3dBits(data);
  const name = b.str();
  b.u32(); // attributes
  b.f32(); // alpha test reference
  b.u32();
  b.u32();
  b.u32();
  b.u32();
  b.u32();
  const material = b.str();
  st.litShaders.set(name, material);
}

function readMaterial(data: Uint8Array, st: State): void {
  const b = new U3dBits(data);
  const name = b.str();
  const attrs = b.u32();
  const m: Material = {};
  if (attrs & 1) for (let i = 0; i < 3; i++) b.f32(); // ambient
  if (attrs & 2) m.diffuse = [clamp01(b.f32()), clamp01(b.f32()), clamp01(b.f32())];
  if (attrs & 4) for (let i = 0; i < 3; i++) b.f32(); // specular
  if (attrs & 8) for (let i = 0; i < 3; i++) b.f32(); // emissive
  if (attrs & 0x10) b.f32(); // reflectivity
  if (attrs & 0x20) m.opacity = clamp01(b.f32());
  st.materials.set(name, m);
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/** one block of the file (or of a chain), dispatched by its type */
function readBlock(block: Block, st: State): void {
  const t = block.type;
  const data = block.data;
  switch (t) {
    case BT.fileHeader: {
      const b = new U3dBits(data);
      b.i16(); // major version
      b.i16(); // minor version
      const profile = b.u32();
      st.noCompression = (profile & 4) !== 0;
      st.dec.noCompression = st.noCompression;
      b.u32(); // declaration size
      b.u32(); // file size, low
      b.u32(); // file size, high
      b.u32(); // character encoding
      // the units scaling factor is there only when the profile says the units are defined (9.4.1.6)
      if ((profile & 8) !== 0) {
        const factor = b.f64();
        if (Number.isFinite(factor) && factor > 0) st.unitsMetres = factor;
      }
      return;
    }
    case BT.chain:
      readChain(data, st);
      return;
    case BT.clodDecl:
      readDecl(data, st, "");
      return;
    case BT.clodBase:
      readBase(data, st);
      return;
    case BT.clodProgressive:
      readProgressiveBlock(data, st);
      return;
    case BT.group:
      readGroup(data, st);
      return;
    case BT.model:
      readModel(data, st);
      return;
    case BT.light:
      skip(st, "light node");
      return;
    case BT.view:
      skip(st, "view node");
      return;
    case BT.lineSet:
      skip(st, "line set");
      return;
    case BT.litShader:
      readLit(data, st);
      return;
    case BT.material:
      readMaterial(data, st);
      return;
    case BT.texture:
    case BT.textureCont:
      skip(st, "texture");
      return;
    case BT.lightResource:
      skip(st, "light");
      return;
    case BT.viewResource:
      skip(st, "view");
      return;
    case BT.motion:
      skip(st, "motion");
      return;
    case BT.reference:
    case BT.priority:
    case BT.newType:
    case BT.shading:
    case BT.clodModifier:
      return;
    default:
      skip(st, "unknown block");
  }
}

/** the parent-chained world transform of a node, from the parents' transforms (column by column or row by row) */
function toMatrix(s: number[]): number[] {
  if (U3D_MATRIX_ORDER === "columns") return s.slice();
  // row by row: element (r, c) is s[4r + c], so transpose into the column order used by mul4
  const m = new Array<number>(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m[4 * c + r] = s[4 * r + c];
  return m;
}

/** column-major product a·b */
function mul4(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let v = 0;
      for (let k = 0; k < 4; k++) v += a[4 * k + r] * b[4 * c + k];
      out[4 * c + r] = v;
    }
  return out;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * The world transform of a node (column-major): its parents' world times its own, up the first parent of each node. Walked
 * as a loop rather than by recursion, so a long chain of parents cannot run out of call stack; a node whose parent is
 * missing, or already on the way up, takes the identity for that parent (as before).
 */
function worldOf(name: string, st: State, seen: Set<string>): number[] {
  const added: string[] = [];
  const frames: number[][] = [];
  let cur = name;
  for (;;) {
    const node = st.nodes.get(cur);
    if (!node || seen.has(cur)) break;
    seen.add(cur);
    added.push(cur);
    if (node.parents.length === 0) break;
    const p = node.parents[0];
    frames.push(toMatrix(p.m));
    if (!p.name) break;
    cur = p.name;
  }
  let out = IDENTITY;
  for (let i = frames.length - 1; i >= 0; i--) out = mul4(out, frames[i]);
  for (const n of added) seen.delete(n);
  return out;
}

/** the material a face of a mesh shading takes: its shading's first shader, the lit shader's material */
function materialFor(st: State, chain: string, shadingIndex: number): Material | undefined {
  const mods = st.shadings.get(chain) ?? [];
  for (const mod of mods) {
    const list = mod.lists[shadingIndex];
    const shader = list?.[0];
    if (!shader) continue;
    const mat = st.litShaders.get(shader);
    if (mat !== undefined) return st.materials.get(mat);
  }
  return undefined;
}

/** the parts a model node puts in the scene */
function partsOf(model: NodeRec, st: State, out: MeshPart[]): void {
  const chainName = model.resource ?? "";
  const decls = st.chainDecls.get(chainName) ?? st.decls.filter((d) => d.name === chainName);
  if (decls.length === 0) {
    skip(st, "model without a mesh");
    return;
  }
  const decl = decls[0];
  const base = st.bases.get(decl.name);
  if (!base) {
    skip(st, "mesh without its base layer");
    return;
  }
  const m = worldOf(model.name, st, new Set());
  const byMaterial = new Map<number, number[][]>();
  for (const face of base.faces) {
    const list = byMaterial.get(face.material) ?? [];
    const tri: number[] = [];
    for (const idx of face.pos) {
      const p = base.positions[idx];
      if (!p) throw new Error("a face's position is not in its mesh");
      const x = p[0];
      const y = p[1];
      const z = p[2];
      tri.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
    }
    list.push(tri);
    byMaterial.set(face.material, list);
  }
  for (const [mi, faces] of byMaterial) {
    const mat = materialFor(st, chainName, mi);
    const part: MeshPart = { name: model.name, ...flatFaces(faces) };
    if (mat?.diffuse) part.color = { r: mat.diffuse[0], g: mat.diffuse[1], b: mat.diffuse[2] };
    if (mat?.opacity !== undefined && mat.opacity < 1) part.opacity = mat.opacity;
    out.push(part);
  }
}

/** a U3D file's reading, for the parts and the counts of what was left out; throws for a file that is not U3D */
export function parseU3d(bytes: Uint8Array): MeshFile {
  if (bytes.length < 12 || bytes[0] !== 0x55 || bytes[1] !== 0x33 || bytes[2] !== 0x44 || bytes[3] !== 0) {
    throw new Error("not a U3D file (no U3D header block)");
  }
  const st: State = {
    noCompression: false,
    dec: new U3dDecoder(),
    decls: [],
    chainDecls: new Map(),
    shadings: new Map(),
    bases: new Map(),
    litShaders: new Map(),
    materials: new Map(),
    nodes: new Map(),
    models: [],
    skipped: {},
    warnings: [],
    read: 0,
    failed: 0,
    chainDepth: 0,
  };
  let at = 0;
  for (;;) {
    const r = blockAt(bytes, at);
    if (!r) break;
    at = r.next;
    if (r.block.type === 0) continue;
    try {
      readBlock(r.block, st);
      st.read++;
    } catch (e) {
      st.failed++;
      if (st.warnings.length < 8) st.warnings.push(`a U3D block (type 0x${r.block.type.toString(16)}) could not be read: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (at < bytes.length) st.warnings.push(`${bytes.length - at} bytes at the end of the U3D file are not blocks`);

  const parts: MeshPart[] = [];
  for (const model of st.models) {
    try {
      partsOf(model, st, parts);
    } catch (e) {
      st.failed++;
      st.warnings.push(`a model could not be placed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (st.failed > 0) st.skipped["unreadable block"] = st.failed;
  const file: MeshFile = { parts, skipped: st.skipped };
  // the units, when the file says them. The spec prefers z up but does not require it, so the up axis is z (yUp false)
  // as a preference, not a fact of the file.
  if (st.unitsMetres !== undefined) file.frame = { mm: st.unitsMetres * 1000, yUp: false };
  if (st.warnings.length > 0) file.warnings = st.warnings;
  return file;
}

/** A 3D stream found in a PDF: its format and its bytes after the filter has been undone. */
export interface Pdf3dStream {
  subtype: "U3D" | "PRC";
  data: Uint8Array;
  name?: string;
}

/**
 * The 3D streams in a PDF: each stream whose subtype is U3D or PRC (the 3DD of a /3D annotation), with its
 * FlateDecode filter undone. A stream with another filter, or one that will not inflate, is left out.
 */
export function pdf3dStreams(bytes: Uint8Array): Pdf3dStream[] {
  const s = decodeLatin1(bytes);
  const out: Pdf3dStream[] = [];
  const subtype = /\/Subtype\s*\/(U3D|PRC)\b/g;
  let m: RegExpExecArray | null;
  const seen = new Set<number>();
  while ((m = subtype.exec(s))) {
    const at = m.index;
    const objStart = s.lastIndexOf(" obj", at);
    if (objStart < 0) continue;
    const streamKw = s.indexOf("stream", at);
    if (streamKw < 0 || streamKw < at) continue;
    const dict = s.slice(objStart, streamKw);
    if (dict.includes("endobj")) continue;
    if (seen.has(streamKw)) continue;
    seen.add(streamKw);
    let dataStart = streamKw + 6;
    if (s[dataStart] === "\r") dataStart++;
    if (s[dataStart] === "\n") dataStart++;
    let end = -1;
    const lenMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    if (lenMatch) {
      const n = Number(lenMatch[1]);
      if (dataStart + n <= s.length && /^\s*endstream/.test(s.slice(dataStart + n, dataStart + n + 20))) end = dataStart + n;
    }
    if (end < 0) end = s.indexOf("endstream", dataStart);
    if (end < 0) continue;
    let raw = bytes.subarray(dataStart, end);
    const filter = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict)?.[1] ?? "";
    if (filter.includes("Flate")) {
      try {
        raw = inflate(raw);
      } catch {
        continue;
      }
    } else if (filter) {
      continue;
    }
    const name = /\/Name\s*\(([^)]*)\)/.exec(dict)?.[1];
    out.push({ subtype: m[1] as "U3D" | "PRC", data: raw, name });
  }
  return out;
}

/**
 * A PDF's 3D model: every U3D and PRC stream in it read and merged. A PDF with no 3D model in it is refused naming it.
 */
export function parsePdf3d(bytes: Uint8Array, name: string): MeshFile {
  const streams = pdf3dStreams(bytes);
  if (streams.length === 0) throw new Error(`${name} has no 3D model in it`);
  const parts: MeshPart[] = [];
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  for (const st of streams) {
    const f = st.subtype === "U3D" ? parseU3d(st.data) : parsePrc(st.data);
    for (const part of f.parts) parts.push(part);
    for (const [k, v] of Object.entries(f.skipped)) skipped[k] = (skipped[k] ?? 0) + v;
    if (f.warnings) warnings.push(...f.warnings);
  }
  if (parts.length === 0 && streams.every((s) => s.subtype === "PRC")) {
    throw new Error(`${name}'s 3D model is PRC, which Rodeo doesn't read yet. Export STEP from the program that made it, then import that.`);
  }
  const file: MeshFile = { parts, skipped };
  if (warnings.length > 0) file.warnings = warnings;
  return file;
}
