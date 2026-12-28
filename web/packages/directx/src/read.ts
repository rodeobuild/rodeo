// The DirectX .x reader: Microsoft's Direct3D mesh file, template version 0302 and 0303, in its text ("txt") and
// uncompressed binary ("bin") forms, with 32-bit or 64-bit floats. Read from Microsoft's DirectX .x file format
// reference (the "Direct3D Mesh/Frame" templates and the file header and token codes of the DirectX file format);
// no code is taken from another reader.
//
// The file is read in two steps. First the bytes (or the text) become a token list: names, strings, numbers and
// punctuation. Binary tokens are 2-byte codes with 4-byte little-endian lengths and counts; FLOAT_LIST and
// INTEGER_LIST hold their numbers as a count and the values, which the token list flattens. Then a generic tree is
// built from the braces: each data object has its type, optional name, its numbers and strings in order, and its
// nested objects (a `{ name }` is a reference to a named object). Template definitions are skipped. Parsing by the
// templates' member order is not needed: a Mesh's numbers are its vertex count and vertices then its face count and
// faces, and a Material's numbers are its face colour, power, specular and emissive colours, in the order the
// templates give.
//
// Read: Frame (with FrameTransformMatrix, nested frames), Mesh (vertices, faces, the MeshMaterialList with its Material
// objects or references, TextureFilename, MeshTextureCoords), and top-level Material objects. MeshNormals are not used.
// AnimationSet, Animation and SkinWeights are counted in `skipped` by type. Compressed files ("tzip", "bzip") are
// refused with what to do.
//
// Transforms: a FrameTransformMatrix is 16 numbers, row-major, for row vectors: a point p becomes p * M, with the
// translation in the last row. A frame's world matrix is its local matrix times its parent's.
//
// Axes: DirectX is left-handed, y up, z into the screen. Each world point is written with z negated and each triangle's
// corners reversed, so the parts are right-handed (and still y up), the same change of axes as the LightWave reader.
// `frame` is then { mm: 1000, yUp: true }: the .x format has no unit, so metres are assumed, as LightWave's are.
// Texture coordinates are DirectX's (v down from the top); each is written as 1 - v, up from the lower left.

import { baseKey, triangulate, type MeshModel, type MeshPart, type MeshTexture, type Point3 as Pt, type MeshPartDraft, flatPart } from "@rodeo.build/format";
import { inflateRaw, pictureOf } from "@rodeo.build/codecs";

type Tok = { k: "name" | "str" | "num" | "sym"; v: string | number };

// the binary token codes of the .x format
const B_NAME = 1;
const B_STRING = 2;
const B_INTEGER = 3;
const B_GUID = 5;
const B_INTEGER_LIST = 6;
const B_FLOAT_LIST = 7;
const SYMBOLS: Record<number, string> = { 10: "{", 11: "}", 12: "(", 13: ")", 14: "[", 15: "]", 16: "<", 17: ">", 18: ".", 19: ",", 20: ";" };
const B_TEMPLATE = 31;
const TYPE_WORDS: Record<number, string> = { 40: "word", 41: "dword", 42: "float", 43: "double", 44: "char", 45: "uchar", 46: "sword", 47: "sdword", 48: "void", 49: "lpstr", 50: "unicode", 51: "cstring", 52: "array" };

function readBinary(bytes: Uint8Array, start: number, floatSize: number): Tok[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Tok[] = [];
  let p = start;
  const need = (n: number) => {
    if (p + n > bytes.byteLength) throw new Error("the binary .x file is cut short");
  };
  const u32 = (): number => {
    need(4);
    const v = dv.getUint32(p, true);
    p += 4;
    return v;
  };
  const float = (): number => {
    if (floatSize === 8) {
      need(8);
      const v = dv.getFloat64(p, true);
      p += 8;
      return v;
    }
    need(4);
    const v = dv.getFloat32(p, true);
    p += 4;
    return v;
  };
  while (p + 2 <= bytes.byteLength) {
    need(2);
    const code = dv.getUint16(p, true);
    p += 2;
    if (code === B_NAME || code === B_STRING) {
      const n = u32();
      need(n);
      const s = new TextDecoder().decode(bytes.subarray(p, p + n));
      p += n;
      out.push({ k: code === B_NAME ? "name" : "str", v: s });
    } else if (code === B_INTEGER) {
      out.push({ k: "num", v: u32() | 0 });
    } else if (code === B_GUID) {
      need(16);
      p += 16;
    } else if (code === B_INTEGER_LIST) {
      const n = u32();
      for (let i = 0; i < n; i++) out.push({ k: "num", v: u32() | 0 });
    } else if (code === B_FLOAT_LIST) {
      const n = u32();
      for (let i = 0; i < n; i++) out.push({ k: "num", v: float() });
    } else if (code === B_TEMPLATE) {
      out.push({ k: "name", v: "template" });
    } else if (SYMBOLS[code] !== undefined) {
      out.push({ k: "sym", v: SYMBOLS[code]! });
    } else if (TYPE_WORDS[code] !== undefined) {
      out.push({ k: "name", v: TYPE_WORDS[code]! });
    } else {
      throw new Error(`the binary .x file has an unknown token code ${code} at byte ${p - 2}`);
    }
  }
  return out;
}

function readText(text: string): Tok[] {
  const out: Tok[] = [];
  const re = /\s+|\/\/[^\n]*|#[^\n]*|<[^>\n]*>|"([^"]*)"|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(?![A-Za-z_])|([A-Za-z_][A-Za-z0-9_\-]*)|([{}[\]()<>;,.])|(\S)/gy;
  let m: RegExpExecArray | null;
  while (re.lastIndex < text.length) {
    m = re.exec(text);
    if (!m) break;
    if (m[1] !== undefined) out.push({ k: "str", v: m[1] });
    else if (m[2] !== undefined) out.push({ k: "num", v: Number(m[2]) });
    else if (m[3] !== undefined) out.push({ k: "name", v: m[3] });
    else if (m[4] !== undefined) out.push({ k: "sym", v: m[4] });
    else if (m[5] !== undefined) throw new Error(`the text .x file has an unexpected character "${m[5]}"`);
  }
  return out;
}

interface Node {
  type: string;
  name: string;
  nums: number[];
  strs: string[];
  kids: Node[];
}

function buildTree(toks: Tok[]): Node[] {
  let p = 0;
  const isSym = (t: Tok | undefined, s: string) => !!t && t.k === "sym" && t.v === s;
  const skipTemplate = () => {
    p++; // the name
    while (p < toks.length && !isSym(toks[p], "{")) p++;
    let depth = 0;
    for (; p < toks.length; p++) {
      if (isSym(toks[p], "{")) depth++;
      else if (isSym(toks[p], "}") && --depth === 0) {
        p++;
        return;
      }
    }
  };
  const body = (node: Node): void => {
    while (p < toks.length) {
      const t = toks[p]!;
      if (isSym(t, "}")) {
        p++;
        return;
      }
      if (isSym(t, "{")) {
        // a reference: { name }
        const r = toks[p + 1];
        if (r && r.k === "name" && isSym(toks[p + 2], "}")) {
          node.kids.push({ type: "ref", name: String(r.v), nums: [], strs: [], kids: [] });
          p += 3;
        } else {
          p++;
        }
        continue;
      }
      if (t.k === "num") node.nums.push(t.v as number);
      else if (t.k === "str") node.strs.push(t.v as string);
      else if (t.k === "name") {
        const n1 = toks[p + 1];
        const n2 = toks[p + 2];
        if (isSym(n1, "{") || (n1?.k === "name" && isSym(n2, "{"))) {
          node.kids.push(object());
          continue;
        }
      }
      p++;
    }
  };
  const object = (): Node => {
    const type = String(toks[p++]!.v);
    let name = "";
    if (toks[p]?.k === "name") name = String(toks[p++]!.v);
    const node: Node = { type, name, nums: [], strs: [], kids: [] };
    if (isSym(toks[p], "{")) {
      p++;
      body(node);
    }
    return node;
  };
  const top: Node[] = [];
  while (p < toks.length) {
    const t = toks[p]!;
    if (t.k === "name" && t.v === "template") skipTemplate();
    else if (t.k === "name") top.push(object());
    else p++;
  }
  return top;
}

// ---- matrices, row-major, for row vectors ----

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[i * 4 + k]! * b[k * 4 + j]!;
      out[i * 4 + j] = s;
    }
  return out;
}

/** p * M for a row vector, with w = 1 */
function transform(m: readonly number[], x: number, y: number, z: number): Pt {
  return [
    x * m[0]! + y * m[4]! + z * m[8]! + m[12]!,
    x * m[1]! + y * m[5]! + z * m[9]! + m[13]!,
    x * m[2]! + y * m[6]! + z * m[10]! + m[14]!,
  ];
}

const SKIPPED_TYPES = new Set(["AnimationSet", "Animation", "SkinWeights"]);

/** The file's 16-byte header, the same with its form (`txt ` or `bin `) read from the compressed "tzip" or "bzip" the file holds. */
const MSZIP_WINDOW = 32768;

/**
 * A compressed .x file (form "tzip" for text, "bzip" for binary) as its plain file: the header with its form made "txt " or
 * "bin ", and the body inflated. The body is MSZIP: after the header a 32-bit size of the whole plain file, then blocks, each
 * a 16-bit size it inflates to, a 16-bit size it takes (counting its "CK" signature), the "CK", and raw deflate data. Each
 * block inflates after the 32 KB before it. Null when the blocks do not hold the size the header gives.
 */
function unMszip(bytes: Uint8Array, form: string): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20) return null;
  const total = view.getUint32(16, true);
  if (total < 16) return null;
  const body: Uint8Array[] = [];
  let have = 0;
  let pos = 20;
  while (have < total - 16) {
    if (pos + 6 > bytes.byteLength) return null;
    const inflatedSize = view.getUint16(pos, true);
    const takes = view.getUint16(pos + 2, true);
    if (bytes[pos + 4] !== 0x43 || bytes[pos + 5] !== 0x4b || takes < 2 || pos + 4 + takes > bytes.byteLength) return null;
    const window = Math.min(MSZIP_WINDOW, have);
    let block: Uint8Array;
    try {
      block = inflateRaw(bytes.subarray(pos + 6, pos + 4 + takes), window ? concatTail(body, window) : new Uint8Array(0));
    } catch {
      return null;
    }
    if (block.byteLength !== inflatedSize) return null;
    body.push(block);
    have += block.byteLength;
    pos += 4 + takes;
  }
  if (have !== total - 16) return null;
  const head = new Uint8Array(16);
  head.set(bytes.subarray(0, 16));
  head.set(new TextEncoder().encode(form === "tzip" ? "txt " : "bin "), 8);
  const out = new Uint8Array(16 + have);
  out.set(head, 0);
  let at = 16;
  for (const b of body) {
    out.set(b, at);
    at += b.byteLength;
  }
  return out;
}

/** The last `n` bytes of the blocks so far, in order (the dictionary a block inflates after). */
function concatTail(blocks: readonly Uint8Array[], n: number): Uint8Array {
  const out = new Uint8Array(n);
  let end = n;
  for (let i = blocks.length - 1; i >= 0 && end > 0; i--) {
    const b = blocks[i]!;
    const take = Math.min(b.byteLength, end);
    out.set(b.subarray(b.byteLength - take), end - take);
    end -= take;
  }
  return out;
}

export function readDirectX(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  if (bytes.byteLength < 16) throw new Error("the .x file is too short for its header");
  const head = new TextDecoder().decode(bytes.subarray(0, 16));
  if (!head.startsWith("xof ")) throw new Error(`not a DirectX .x file: it starts "${head.slice(0, 4)}"`);
  const form = head.slice(8, 12);
  if (form === "tzip" || form === "bzip") {
    const plain = unMszip(bytes, form);
    if (!plain) throw new Error(`this compressed .x file (${form}) does not inflate: its blocks are damaged or not MSZIP`);
    return readDirectX(plain, name, files);
  }
  const floatSize = head.slice(12, 16) === "0064" ? 8 : 4;
  if (form !== "txt " && form !== "bin ") throw new Error(`the .x format "${head.slice(8, 12)}" is not read`);
  if (!/^xof 030[23]/.test(head)) throw new Error(`the .x template version "${head.slice(4, 8)}" is not read: 0302 and 0303`);

  const toks = form === "bin " ? readBinary(bytes, 16, floatSize) : readText(new TextDecoder().decode(bytes.subarray(16)));
  const top = buildTree(toks);

  const materials = new Map<string, Node>();
  const collect = (n: Node) => {
    if (n.type === "Material" && n.name) materials.set(n.name, n);
    for (const k of n.kids) collect(k);
  };
  for (const n of top) collect(n);

  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const textures: MeshTexture[] = [];
  const textureIndex = new Map<string, number>();
  const loadTexture = (file: string): number | undefined => {
    const hit = textureIndex.get(file);
    if (hit !== undefined) return hit;
    const base = baseKey(file);
    let found: Uint8Array | undefined;
    for (const [k, v] of files ?? []) if (baseKey(k) === base) found = v;
    if (!found) {
      warnings.push(`texture "${file}" is not among the picked files`);
      return undefined;
    }
    const pic = pictureOf(found, file);
    if (!pic) {
      warnings.push(`texture "${file}" is not a PNG, JPEG, WebP, GIF, BMP or readable TGA`);
      return undefined;
    }
    const leaf = file.split(/[\\/]/).pop() ?? file;
    const dot = leaf.lastIndexOf(".");
    textures.push({ name: dot > 0 ? leaf.slice(0, dot) : leaf, image: pic.image, mime: pic.mime, size: 1 });
    textureIndex.set(file, textures.length - 1);
    return textures.length - 1;
  };

  const parts: MeshPart[] = [];

  const emitMesh = (mesh: Node, world: number[], label: string) => {
    const n = mesh.nums;
    let p = 0;
    const nV = n[p++] ?? 0;
    const verts: Pt[] = [];
    // each count stops where the numbers run out, so a made-up count can't loop past the data
    for (let i = 0; i < nV; i++) {
      if (n[p] === undefined || n[p + 1] === undefined || n[p + 2] === undefined) break;
      verts.push(transform(world, n[p]!, n[p + 1]!, n[p + 2]!));
      p += 3;
    }
    const nF = n[p++] ?? 0;
    const faces: number[][] = [];
    for (let f = 0; f < nF; f++) {
      if (n[p] === undefined) break;
      const c = n[p++] ?? 0;
      faces.push(n.slice(p, p + c));
      p += c;
      if (p > n.length) break; // the face ran past the data: keep what there is, and stop
    }
    // texture coordinates, per vertex
    const uvOf = new Map<number, [number, number]>();
    const tc = mesh.kids.find((k) => k.type === "MeshTextureCoords");
    if (tc) {
      const nT = tc.nums[0] ?? 0;
      for (let i = 0; i < nT; i++) {
        const u = tc.nums[1 + 2 * i];
        const v = tc.nums[2 + 2 * i];
        if (u === undefined || v === undefined) break;
        uvOf.set(i, [u, 1 - v]);
      }
    }
    // materials: one part per material index
    const ml = mesh.kids.find((k) => k.type === "MeshMaterialList");
    const matNodes: (Node | undefined)[] = [];
    let faceMat: number[] = [];
    if (ml) {
      const nFaceIdx = ml.nums[1] ?? 0;
      faceMat = ml.nums.slice(2, 2 + nFaceIdx);
      for (const k of ml.kids) {
        if (k.type === "Material") matNodes.push(k);
        else if (k.type === "ref") matNodes.push(materials.get(k.name));
      }
    }
    const buckets = new Map<number, MeshPartDraft>();
    faces.forEach((idx, f) => {
      const mi = faceMat.length === faces.length ? faceMat[f]! : faceMat.length === 1 ? faceMat[0]! : 0;
      let part = buckets.get(mi);
      if (!part) {
        const mat = matNodes[mi];
        part = { name: label, faces: [] };
        if (mat && mat.nums.length >= 3) part.color = { r: mat.nums[0]!, g: mat.nums[1]!, b: mat.nums[2]! };
        if (mat && mat.nums.length >= 4 && mat.nums[3]! < 1) part.opacity = mat.nums[3]!;
        const tex = mat?.kids.find((k) => k.type === "TextureFilename");
        const file = tex?.strs[0];
        if (file) {
          const ti = loadTexture(file);
          if (ti !== undefined) {
            part.texture = ti;
            part.uvs = [];
          }
        }
        buckets.set(mi, part);
      }
      const pts = idx.map((i) => verts[i]!);
      if (pts.some((q) => q === undefined)) throw new Error(`a face of "${label}" uses a vertex that the mesh does not have`);
      // left-handed to right-handed: z is negated, so each triangle's corners are reversed
      const conv = pts.map((q) => [q[0], q[1], -q[2]] as Pt);
      const tris = triangulate(conv);
      for (const [a, b, c] of tris) {
        const ca = conv[a]!;
        const cb = conv[b]!;
        const cc = conv[c]!;
        part.faces.push([ca[0], ca[1], ca[2], cc[0], cc[1], cc[2], cb[0], cb[1], cb[2]]);
        if (part.uvs) {
          const uv = (corner: number): number[] => {
            const vi = idx[corner]!;
            return uvOf.get(vi) ?? [0, 0];
          };
          part.uvs.push([...uv(a), ...uv(c), ...uv(b)]);
        }
      }
    });
    for (const part of buckets.values()) if (part.faces.length) parts.push(flatPart(part));
  };

  const SKIP_KEY: Record<string, string> = { AnimationSet: "animation set", Animation: "animation", SkinWeights: "skin weights" };
  const walk = (n: Node, parent: number[], label: string) => {
    if (n.type === "Frame") {
      const fm = n.kids.find((k) => k.type === "FrameTransformMatrix");
      const local = fm && fm.nums.length >= 16 ? fm.nums.slice(0, 16) : IDENTITY;
      const world = mul(local, parent);
      const frameLabel = n.name || label;
      for (const k of n.kids) {
        if (k.type === "Frame") walk(k, world, frameLabel);
        else if (k.type === "Mesh") emitMesh(k, world, k.name || frameLabel);
      }
    } else if (n.type === "Mesh") {
      emitMesh(n, parent, n.name || label);
    } else if (SKIPPED_TYPES.has(n.type)) {
      const key = SKIP_KEY[n.type] ?? n.type;
      skipped[key] = (skipped[key] ?? 0) + 1;
    }
  };
  for (const n of top) walk(n, IDENTITY, name);

  if (parts.length === 0) throw new Error("the .x file has no mesh to draw");
  return {
    parts,
    skipped,
    frame: { mm: 1000, yUp: true },
    ...(textures.length ? { textures } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}
