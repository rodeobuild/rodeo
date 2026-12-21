// Checks the glTF reader under Node. Run from web/:
//   npx tsx packages/gltf/src/gltf.check.ts
//   GLTF_SAMPLES=/path/to/folder npx tsx packages/gltf/src/gltf.check.ts   (also walks the Khronos sample files)
// Every file here is built in code, as a GLB or as JSON with a data: URI: a textured quad (its image
// in a buffer view and as a data: URI, its v flipped), a BLEND, OPAQUE and MASK material's alpha (a MASK under
// its alphaCutoff is cut out), a sparse accessor, quantised and normalised accessors with a node scale, an
// instanced mesh (with and without a rotation), a mirrored placement, KHR_texture_transform, a perspective
// camera, and the files that must be refused or left out (an octahedral-filtered meshopt view, a Draco
// primitive with no bytes of its own, glTF 1.0). The meshopt streams are checked in meshopt.check.ts, the
// PNG alpha in gltfPng.check.ts, and a glass fill's round trip through the writer in gltfGlass.check.ts.
// With GLTF_SAMPLES set, every .glb and .gltf in that folder is read and one row printed for it; the quantised
// Duck's external Duck.bin is inlined for that walk, and its geometry is compared with the Duck .glb's.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { det3, unfoldTree, type MeshModel, type MeshPart, faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";
import { parseGltf } from "./read.ts";
import { glbBytes } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-4): boolean => Math.abs(a - b) <= tol;

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

const enc = new TextEncoder();

/** A binary buffer made of parts, each aligned to 4 bytes; `add` gives where the part starts. */
class Bin {
  private parts: Uint8Array[] = [];
  private size = 0;
  add(data: Uint8Array): number {
    const pad = (4 - (this.size % 4)) % 4;
    if (pad) {
      this.parts.push(new Uint8Array(pad));
      this.size += pad;
    }
    const at = this.size;
    this.parts.push(data);
    this.size += data.length;
    return at;
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.size);
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

const f32 = (v: number[]): Uint8Array => new Uint8Array(new Float32Array(v).buffer);
const u16 = (v: number[]): Uint8Array => new Uint8Array(new Uint16Array(v).buffer);
const u8 = (v: number[]): Uint8Array => new Uint8Array(v);

/** A GLB: the 12-byte header, a JSON chunk padded with spaces and a BIN chunk padded with zeros. */
function glb(doc: object, bin: Uint8Array): Uint8Array {
  const text = enc.encode(JSON.stringify(doc));
  const j = concat([text, new Uint8Array((4 - (text.length % 4)) % 4).fill(0x20)]);
  const b = concat([bin, new Uint8Array((4 - (bin.length % 4)) % 4)]);
  const out = new Uint8Array(12 + 8 + j.length + 8 + b.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, j.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(j, 20);
  const at = 20 + j.length;
  dv.setUint32(at, b.length, true);
  dv.setUint32(at + 4, 0x004e4942, true);
  out.set(b, at + 8);
  return out;
}

function concat(list: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(list.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of list) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

/** Eight bytes of PNG signature and four more: the reader carries an image's bytes, it does not decode them. */
const PNG = u8([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);

/** A square in the plane z = 0, 1 m across, its corners counter-clockwise from the origin. */
const SQUARE = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];

/** The corners of a part's first face as x, y, z triples. */
const corners = (face: number[]): number[][] => [0, 1, 2].map((i) => face.slice(3 * i, 3 * i + 3));

/** The parts of a file in order. */
const partsOf = (f: MeshModel): MeshPart[] => f.parts;

// ---- a textured quad: image in a buffer view, uv flipped -----------------------

function texturedQuad(dataUriImage: boolean): Uint8Array {
  const bin = new Bin();
  const pos = bin.add(f32(SQUARE));
  const idx = bin.add(u16([0, 1, 2, 0, 2, 3]));
  // glTF's v runs down from the top of the image, so the top-left corner is (0, 0)
  const uv = bin.add(f32([0, 0, 1, 0, 1, 1, 0, 1]));
  const img = bin.add(PNG);
  const b64 = Buffer.from(PNG).toString("base64");
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 48 },
      { buffer: 0, byteOffset: idx, byteLength: 12 },
      { buffer: 0, byteOffset: uv, byteLength: 32 },
      { buffer: 0, byteOffset: img, byteLength: PNG.length },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
      { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
    ],
    images: [dataUriImage ? { uri: `data:image/png;base64,${b64}` } : { mimeType: "image/png", bufferView: 3 }],
    textures: [{ source: 0 }],
    materials: [{ name: "Paper", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1, material: 0 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  // a .gltf with its one buffer as a data: URI carries the same geometry as the .glb form
  return dataUriImage ? glbFromBin(doc, bin.bytes(), true) : glb(withBuffer(doc), bin.bytes());
}

/** a document with buffer 0 taken from the BIN chunk (no uri) */
function withBuffer(doc: Record<string, unknown>): Record<string, unknown> {
  const buffers = doc.buffers as { byteLength: number }[];
  buffers[0].byteLength = 0;
  return doc;
}

/** JSON-only form: the BIN bytes as one base64 data: URI buffer. */
function glbFromBin(doc: Record<string, unknown>, bin: Uint8Array, _json: true): Uint8Array {
  const b64 = Buffer.from(bin).toString("base64");
  (doc.buffers as { uri?: string; byteLength: number }[])[0] = { uri: `data:application/octet-stream;base64,${b64}`, byteLength: bin.length };
  return enc.encode(JSON.stringify(doc));
}

// ---- checks ----------------------------------------------------------------------

{
  const f = parseGltf(texturedQuad(false));
  const p = partsOf(f)[0];
  check(partsOf(f).length === 1 && faceCount(p) === 2, `textured quad: one part of two faces (${partsOf(f).length} parts, ${facesOfMaybe(p).length} faces)`);
  check(p?.texture === 0, "the part's texture is index 0");
  check(!!f.textures && f.textures.length === 1 && f.textures[0].mime === "image/png", "the image comes in as a PNG texture");
  check(!!f.textures && f.textures[0].image.length === PNG.length && f.textures[0].image.every((b, i) => b === PNG[i]), "the image's bytes are the buffer view's bytes exactly");
  check(near(f.textures?.[0].size ?? 0, 1), "a texture is one metre across (glTF gives no physical size)");
  // corner 0 is (0,0) in glTF, so (0, 1) from the lower left; corner 2 is (1,1), so (1, 0)
  check(!!uvsOfPart(p) && uvsOfPart(p)![0].length === 6 && near(uvsOfPart(p)![0][0], 0) && near(uvsOfPart(p)![0][1], 1) && near(uvsOfPart(p)![0][2], 1) && near(uvsOfPart(p)![0][3], 1) && near(uvsOfPart(p)![0][4], 1) && near(uvsOfPart(p)![0][5], 0), `first face's uvs flip v: [${uvsOfPart(p)?.[0].map((x) => x.toFixed(2)).join(", ")}]`);
  // the second face runs corners 0, 2, 3: (0,0), (1,1), (0,1) in glTF, so (0,1), (1,0), (0,0) from the lower left
  check(!!uvsOfPart(p) && near(uvsOfPart(p)![1][1], 1) && near(uvsOfPart(p)![1][2], 1) && near(uvsOfPart(p)![1][3], 0) && near(uvsOfPart(p)![1][4], 0) && near(uvsOfPart(p)![1][5], 0), "second face's uvs flip v as well");
  check(p?.opacity === undefined, "an OPAQUE-by-default material has no opacity");
}

{
  const f = parseGltf(texturedQuad(true));
  check(!!f.textures && f.textures.length === 1 && f.textures[0].image.every((b, i) => b === PNG[i]), "the same image as a data: URI comes in with the same bytes");
  check(f.parts[0]?.texture === 0 && uvsOfPart(f.parts[0])?.length === 2, "the data: URI form is textured on both faces");
}

// ---- alpha: BLEND takes the factor's alpha; MASK is cut out under alphaCutoff and is opaque where kept -----

{
  const bin = new Bin();
  const pos = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const idx = bin.add(u16([0, 1, 2]));
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 36 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    materials: [
      { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 0.5] } },
      { alphaMode: "OPAQUE", pbrMetallicRoughness: { baseColorFactor: [0, 1, 0, 0.5] } },
      { alphaMode: "MASK", pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 0.25] } },
      { alphaMode: "MASK", alphaCutoff: 0.2, pbrMetallicRoughness: { baseColorFactor: [1, 1, 0, 0.25] } },
      { alphaMode: "MASK", pbrMetallicRoughness: { baseColorFactor: [1, 0, 1, 0.75] } },
    ],
    meshes: [{ primitives: [0, 1, 2, 3, 4].map((m) => ({ attributes: { POSITION: 0 }, indices: 1, material: m })) }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  const f = parseGltf(glb(withBuffer(doc), bin.bytes()));
  // the MASK material at 0.25 has the default cutoff 0.5, so it is cut out whole and left out; the others come in
  check(f.parts.length === 4 && f.skipped["primitive cut out by its alpha cutoff"] === 1, `a MASK factor under its cutoff is cut out (${f.parts.length} parts, skipped ${JSON.stringify(f.skipped)})`);
  const byName = f.parts;
  check(byName[0].opacity !== undefined && near(byName[0].opacity!, 0.5), "a BLEND material's alpha becomes the part's opacity (0.5)");
  check(byName[1].opacity === undefined, "an OPAQUE material ignores its alpha (no opacity)");
  check(byName[2].opacity === undefined && byName[2].color !== undefined, "a MASK kept at a cutoff of 0.2 (factor 0.25) is opaque: no opacity");
  check(byName[3].opacity === undefined, "a MASK kept at the default cutoff (factor 0.75) is opaque: no opacity");
  check(throwsWith(() => parseGltf(glb(withBuffer({ ...doc, materials: undefined, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] }), bin.bytes())), "") === false, "a file with no materials still reads");
}

// ---- sparse accessor, zero-filled with sparse --------------------------------------

{
  const bin = new Bin();
  const base = bin.add(f32([0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const sIdx = bin.add(u8([1, 2]));
  const sVal = bin.add(f32([5, 0, 0, 0, 6, 0]));
  const idx = bin.add(u16([0, 1, 2]));
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: base, byteLength: 36 },
      { buffer: 0, byteOffset: sIdx, byteLength: 2 },
      { buffer: 0, byteOffset: sVal, byteLength: 24 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        sparse: { count: 2, indices: { bufferView: 1, componentType: 5121 }, values: { bufferView: 2 } },
      },
      { bufferView: 3, componentType: 5123, count: 3, type: "SCALAR" },
      // no bufferView at all: zeros, with one element set by the sparse part
      {
        componentType: 5126,
        count: 3,
        type: "VEC3",
        sparse: { count: 1, indices: { bufferView: 1, componentType: 5121 }, values: { bufferView: 2 } },
      },
    ],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] },
      { primitives: [{ attributes: { POSITION: 2 }, indices: 1 }] },
    ],
    nodes: [{ mesh: 0 }, { mesh: 1, translation: [0, 0, 10] }],
    scenes: [{ nodes: [0, 1] }],
  };
  const f = parseGltf(glb(withBuffer(doc), bin.bytes()));
  const first = f.parts.find((p) => faceCount(p) === 1 && p.name === "" && facesOf(p)[0][3] === 5);
  check(!!first, "a sparse accessor's replaced elements come in (vertex 1 moved to x = 5)");
  check(!!first && near(facesOf(first)[0][3], 5) && near(facesOf(first)[0][4], 0) && near(facesOf(first)[0][7], 6) && near(facesOf(first)[0][8], 0), `sparse corners are (0,0,0) (5,0,0) (0,6,0): ${facesOfMaybe(first)[0].join(",")}`);
  // the zero-filled accessor, with one element (index 1) set to the first sparse value (5, 0, 0), moved up 10 m
  const zero = f.parts.find((p) => facesOf(p)[0][2] === 10 + 0 && faceCount(p) === 1 && facesOf(p)[0][3] === 5);
  check(!!zero, "a zero-filled accessor with sparse values comes in, placed by its node");
}

// ---- quantised and normalised accessors, with the node's scale -----------------

{
  const bin = new Bin();
  const pos = bin.add(u16([0, 0, 0, 1000, 0, 0, 0, 1000, 0]));
  const uv = bin.add(u8([0, 0, 255, 0, 255, 255]));
  const idx = bin.add(u16([0, 1, 2]));
  const img = bin.add(PNG);
  const doc = {
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_mesh_quantization"],
    extensionsRequired: ["KHR_mesh_quantization"],
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 18 },
      { buffer: 0, byteOffset: uv, byteLength: 6 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
      { buffer: 0, byteOffset: img, byteLength: PNG.length },
    ],
    accessors: [
      { bufferView: 0, componentType: 5123, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5121, normalized: true, count: 3, type: "VEC2" },
      { bufferView: 2, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    images: [{ mimeType: "image/png", bufferView: 3 }],
    textures: [{ source: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    nodes: [{ mesh: 0, scale: [0.001, 0.001, 0.001] }],
    scenes: [{ nodes: [0] }],
  };
  const f = parseGltf(glb(withBuffer(doc), bin.bytes()));
  const p = f.parts[0];
  check(!!p, "a KHR_mesh_quantization file is read (the extension is accepted when required)");
  // 1000 in the integers is 1 m after the node's scale of 0.001
  check(!!p && near(corners(facesOf(p)[0])[1][0], 1) && near(corners(facesOf(p)[0])[2][1], 1), "an integer position is read raw, and the node's scale brings it to metres");
  // a normalised byte 255 is 1.0, so the uv (255, 255) is (1, 1) and flips to (1, 0)
  check(!!uvsOfPart(p) && near(uvsOfPart(p)![0][2], 1) && near(uvsOfPart(p)![0][3], 1) && near(uvsOfPart(p)![0][4], 1) && near(uvsOfPart(p)![0][5], 0), `normalised uvs: [${uvsOfPart(p)?.[0].map((x) => x.toFixed(3)).join(", ")}]`);
}

// ---- instances: EXT_mesh_gpu_instancing as placed copies -------------------------

{
  const bin = new Bin();
  const pos = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const idx = bin.add(u16([0, 1, 2]));
  const tr = bin.add(f32([0, 0, 0, 10, 0, 0, 0, 0, 5]));
  const rot = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]));
  const doc = {
    asset: { version: "2.0" },
    extensionsUsed: ["EXT_mesh_gpu_instancing"],
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 36 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
      { buffer: 0, byteOffset: tr, byteLength: 36 },
      { buffer: 0, byteOffset: rot, byteLength: 48 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
      { bufferView: 2, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 3, componentType: 5126, count: 3, type: "VEC4" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 2, ROTATION: 3 } } } }],
    scenes: [{ nodes: [0] }],
  };
  // the copies, as a reader that takes only parts sees them (the tree's symbol and instances are checked under symbols below)
  const f = parseGltf(glb(withBuffer(doc), bin.bytes()), undefined, true);
  check(f.parts.length === 1 && faceCount(f.parts[0]) === 3, `three instances make three faces in one part (${facesOfMaybe(f.parts[0]).length})`);
  const fs = facesOfMaybe(f.parts[0]) ?? [];
  check(fs.length === 3 && near(fs[0][0], 0) && near(fs[0][3], 1), "instance 0 sits at the origin");
  check(fs.length === 3 && near(fs[1][0], 10) && near(fs[1][3], 11), "instance 1 is moved 10 m along x");
  // instance 2: a 90 degree turn about z (the quaternion), then moved 5 m up z; corner 1 (1,0,0) goes to (0,1,0)
  check(fs.length === 3 && near(fs[2][0], 0) && near(fs[2][1], 0) && near(fs[2][2], 5) && near(fs[2][3], 0) && near(fs[2][4], 1) && near(fs[2][5], 5), `instance 2 is turned and moved: corner 1 at (${fs[2]?.slice(3, 6).map((x) => x.toFixed(3))})`);
}

// ---- mirrored placement: the corners go the other way round -----------------------

{
  const bin = new Bin();
  const pos = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const idx = bin.add(u16([0, 1, 2]));
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 36 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0, scale: [-1, 1, 1] }],
    scenes: [{ nodes: [0] }],
  };
  const f = parseGltf(glb(withBuffer(doc), bin.bytes()));
  const c = corners(facesOf(f.parts[0])[0]);
  // mirrored in x: (0,0,0), (-1,0,0), (0,1,0); the face's corners now run 0, 2, 1
  check(near(c[1][0], 0) && near(c[1][1], 1) && near(c[2][0], -1), `a mirrored placement reverses the corners: ${c.map((v) => v.join(" ")).join(" | ")}`);
}

// ---- KHR_texture_transform: scale, turn, then move, on the uvs ---------------------

{
  const f = parseGltf(
    (() => {
      const bin = new Bin();
      const pos = bin.add(f32(SQUARE));
      const idx = bin.add(u16([0, 1, 2]));
      const uv = bin.add(f32([0, 0, 1, 0, 1, 1]));
      const img = bin.add(PNG);
      return glb(
        withBuffer({
          asset: { version: "2.0" },
          extensionsUsed: ["KHR_texture_transform"],
          buffers: [{ byteLength: 0 }],
          bufferViews: [
            { buffer: 0, byteOffset: pos, byteLength: 48 },
            { buffer: 0, byteOffset: idx, byteLength: 6 },
            { buffer: 0, byteOffset: uv, byteLength: 24 },
            { buffer: 0, byteOffset: img, byteLength: PNG.length },
          ],
          accessors: [
            { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
            { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
            { bufferView: 2, componentType: 5126, count: 3, type: "VEC2" },
          ],
          images: [{ mimeType: "image/png", bufferView: 3 }],
          textures: [{ source: 0 }],
          materials: [
            {
              pbrMetallicRoughness: {
                baseColorFactor: [1, 1, 1, 1],
                baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { offset: [0.5, 0], scale: [2, 1] } } },
              },
            },
          ],
          meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1, material: 0 }] }],
          nodes: [{ mesh: 0 }],
          scenes: [{ nodes: [0] }],
        }), bin.bytes(),
      );
    })(),
  );
  // raw uv (1, 0) becomes (2.5, 0) and flips to (2.5, 1); raw (0, 0) becomes (0.5, 0), flipped (0.5, 1)
  const uv = uvsOfPart(f.parts[0])?.[0] ?? [];
  check(near(uv[0], 0.5) && near(uv[1], 1) && near(uv[2], 2.5) && near(uv[3], 1), `texture transform scales and moves the uvs: [${uv.map((x) => x.toFixed(2)).join(", ")}]`);
}

// ---- a perspective camera as a view, in millimetres and z up -----------------------

{
  const bin = new Bin();
  const pos = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const idx = bin.add(u16([0, 1, 2]));
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 36 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    cameras: [{ name: "Main", type: "perspective", perspective: { yfov: Math.PI / 2, aspectRatio: 2, znear: 0.1 } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0 }, { camera: 0, translation: [1, 2, 3] }],
    scenes: [{ nodes: [0, 1] }],
  };
  const f = parseGltf(glb(withBuffer(doc), bin.bytes()));
  const v = f.views?.named[0];
  check(!!v && v.name === "Main" && v.projection === "perspective", "a perspective camera comes in as a named view");
  // at (1, 2, 3) m in y up is (1000, -3000, 2000) mm in z up; it looks down -z, so along +y in z up
  check(!!v && near(v.location[0], 1000) && near(v.location[1], -3000) && near(v.location[2], 2000), `its location is in mm, z up: (${v?.location.join(", ")})`);
  check(!!v && near(v.direction[1], 1) && near(v.direction[0], 0) && near(v.direction[2], 0), `it looks along +y in z up: (${v?.direction.join(", ")})`);
  check(!!v && near(v.up[2], 1) && near(v.right[0], 1), "its up is z and its right is x");
  check(!!v && near(v.frustum.top, 100) && near(v.frustum.right, 200) && near(v.frustum.near, 100), `its frustum is 100 mm half-height at the near plane, 200 across: ${v?.frustum.top}, ${v?.frustum.right}`);
}

// KHR_lights_punctual: a spot under a node turned 90 degrees about x and moved (its light is at the child's place in the
// composed frame, metres y up, and its -z points along +y), a point light (its intensity 5 is the factor), a directional
// light under no turn (-z), and a light of no known type (counted, not placed). Intensities above 10 are 1; colours are linear
// and shown in sRGB. A spot's cone is 2 x outerConeAngle (spread) and 2 x innerConeAngle (beam)
{
  const doc = {
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_lights_punctual"],
    extensions: {
      KHR_lights_punctual: {
        lights: [
          { type: "point", intensity: 5, name: "P" },
          { type: "spot", intensity: 30, color: [1, 0, 0], spot: { innerConeAngle: 0.2, outerConeAngle: 0.5 } },
          { type: "directional", intensity: 2.5, color: [0.5, 0.5, 0.5] },
          { type: "area" },
        ],
      },
    },
    nodes: [
      { name: "Frame", rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], translation: [0, 0, 1], children: [1] },
      { name: "Spot", translation: [2, 0, 0], extensions: { KHR_lights_punctual: { light: 1 } } },
      { name: "Bulb", translation: [5, 0, 0], extensions: { KHR_lights_punctual: { light: 0 } } },
      { name: "Sun", extensions: { KHR_lights_punctual: { light: 2 } } },
      { name: "Odd", extensions: { KHR_lights_punctual: { light: 3 } } },
    ],
    scenes: [{ nodes: [0, 2, 3, 4] }],
    scene: 0,
  };
  const f = parseGltf(enc.encode(JSON.stringify(doc)));
  const ls = f.lights ?? [];
  check(ls.length === 3 && f.skipped["light of unknown type"] === 1, `KHR_lights_punctual: three lights placed, one of an unknown type counted (${ls.length} placed)`);
  const spot = ls.find((l) => l.kind === "spot");
  check(!!spot && spot.at.every((v, i) => near(v, [2, 0, 1][i])) && spot.direction !== undefined && near(spot.direction[0], 0) && near(spot.direction[1], 1) && near(spot.direction[2], 0), `a spot under a node turned 90 degrees about x is at (2, 0, 1) m, shining along +y: at ${spot?.at}, direction ${spot?.direction}`);
  check(!!spot && spot.brightness === 1 && near(spot.spread ?? 0, 1) && near(spot.beam ?? 0, 0.4) && near(spot.color?.r ?? 0, 1) && near(spot.color?.g ?? 1, 0), "a spot: intensity 30 is 1 (above 10), spread 2 x 0.5, beam 2 x 0.2, red");
  const bulb = ls.find((l) => l.kind === "point");
  check(!!bulb && bulb.brightness === 5 && bulb.direction === undefined && bulb.color !== undefined && near(bulb.at[0], 5) && near(bulb.color?.g ?? 0, 1) && near(bulb.color?.b ?? 0, 1), "a point light: intensity 5 is the factor, at (5, 0, 0), no direction");
  check(!!bulb && bulb.name === "Bulb" && bulb.color !== undefined && near(bulb.color.r, 1), "a light takes its node's name");
  const sun = ls.find((l) => l.kind === "directional");
  check(!!sun && sun.brightness === 2.5 && sun.direction !== undefined && near(sun.direction[2], -1) && near(sun.color?.r ?? 0, 0.7354, 1e-3), `a directional light: intensity 2.5, -z, linear 0.5 shown as sRGB ${sun?.color?.r?.toFixed(4)}`);
}

// a camera under a turned parent: the view takes the composed world matrix (parent, then child), so a camera
// tilted by its parent's +90 degrees about x looks up (+z in z up), with its up pointing toward -y
{
  const bin = new Bin();
  const pos = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const idx = bin.add(u16([0, 1, 2]));
  const s = Math.SQRT1_2;
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 36 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    cameras: [{ name: "Tilted", type: "perspective", perspective: { yfov: 0.5, aspectRatio: 1, znear: 0.2 } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0 }, { translation: [0, 0, 1], rotation: [s, 0, 0, s], children: [2] }, { camera: 0 }],
    scenes: [{ nodes: [0, 1] }],
  };
  const f = parseGltf(glb(withBuffer(doc), bin.bytes()));
  const v = f.views?.named[0];
  // the camera's place is its parent's (0, 0, 1) m: (0, -1000, 0) mm; its -z is glTF +y after the turn, which is z up
  check(!!v && near(v.location[0], 0) && near(v.location[1], -1000) && near(v.location[2], 0), `a camera under a turned parent sits at the parent's place: (${v?.location.join(", ")})`);
  check(!!v && near(v.direction[2], 1) && near(v.direction[0], 0) && near(v.direction[1], 0), `and looks up, along +z: (${v?.direction.join(", ")})`);
  check(!!v && near(v.up[1], -1) && near(v.right[0], 1), `its up is -y and its right is +x after the turn: up (${v?.up.join(", ")}), right (${v?.right.join(", ")})`);
  // the frustum: the near plane's half-height is znear * tan(yfov / 2) in mm, and the width follows the aspect ratio
  const top = 200 * Math.tan(0.25);
  check(!!v && near(v.frustum.top, top, 1e-6) && near(v.frustum.right, top) && near(v.frustum.near, 200), `its frustum is ${top.toFixed(3)} mm half-height at the 200 mm near plane (${v?.frustum.top.toFixed(3)}, ${v?.frustum.near})`);
}

// ---- refusals and what is left out ------------------------------------------------

{
  const bin = new Bin();
  const pos = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const idx = bin.add(u16([0, 1, 2]));
  const base = (extra: Record<string, unknown>, view: Record<string, unknown> = {}): Record<string, unknown> => ({
    asset: { version: "2.0" },
    ...extra,
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 36, ...view },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  });
  const bytes = bin.bytes();

  // a required meshopt file is read now (meshopt.check.ts decodes real and built streams); a view whose compression
  // object is empty is refused with a message, not read as values
  check(throwsWith(() => parseGltf(glb(withBuffer(base({ extensionsRequired: ["EXT_meshopt_compression"] }, { extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 36 } } })), bytes)), "no count or byte stride"), "a meshopt view with no count is refused with a message");
  check(throwsWith(() => parseGltf(glb(withBuffer(base({ extensionsRequired: ["KHR_draco_mesh_compression"] })), bytes)), "KHR_draco_mesh_compression"), "a required Draco file is refused, naming the extension");

  // an octahedral view is decoded now (meshopt.ts); bytes that are not a meshopt stream are refused, never drawn as zeros
  const octa = glb(withBuffer(base({ extensionsUsed: ["EXT_meshopt_compression"] }, { extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 36, byteStride: 12, count: 3, filter: "OCTAHEDRAL" } } })), bytes);
  check(throwsWith(() => parseGltf(octa), "not a meshopt vertex stream") || throwsWith(() => parseGltf(octa), "cut short"), "an octahedral-filtered view whose bytes are not a meshopt stream is refused, not drawn as zeros");
  // a filter the extension does not name is still left out, counted under its name
  const unknown = parseGltf(glb(withBuffer(base({ extensionsUsed: ["EXT_meshopt_compression"] }, { extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 36, byteStride: 12, count: 3, filter: "BOGUS" } } })), bytes));
  check(unknown.parts.length === 0 && unknown.skipped["compressed primitive (EXT_meshopt_compression, BOGUS filter)"] === 1, `a view with a filter the extension does not name is left out (skipped: ${JSON.stringify(unknown.skipped)})`);

  // a Draco primitive whose accessor has no bytes of its own (optional extension): counted as unreadable
  const noBytes = base({ extensionsUsed: ["KHR_draco_mesh_compression"] });
  (noBytes.accessors as Record<string, unknown>[])[0] = { componentType: 5126, count: 3, type: "VEC3" };
  (noBytes.meshes as { primitives: Record<string, unknown>[] }[])[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } };
  const draco = parseGltf(glb(withBuffer(noBytes), bytes));
  check(draco.parts.length === 0 && draco.skipped["compressed primitive (KHR_draco_mesh_compression)"] === 1, "an optional Draco primitive with no bytes of its own is left out, not drawn as zeros");

  check(throwsWith(() => parseGltf(glb(withBuffer(base({ asset: { version: "1.0" } })), bytes)), "glTF 1.0"), "a glTF 1.0 file is refused");
  const v1 = new Uint8Array(glb(withBuffer(base({})), bytes));
  new DataView(v1.buffer).setUint32(4, 1, true);
  check(throwsWith(() => parseGltf(v1), "glTF 1"), "a GLB with header version 1 is refused");

  // a JSON file whose buffer is a data: URI reads like a .glb
  const json = parseGltf(glbFromBin(withBuffer(base({})), bytes, true));
  check(json.parts.length === 1, "a .gltf with its buffer as a data: URI is read");
}

// ---- symbols: a mesh placed more than once is a symbol, each placement an instance ----
// The tree the reader makes is z up in metres (its frame says 1000 millimetres a unit), so the flat parts are turned to it here
// with the same turn (x, y, z) to (x, -z, y), and the tree's instances are unfolded back to faces to compare with them.

/** A point's rounded key, for sorting and for choosing a face's first corner the same way on both sides. */
const keyOf = (q: readonly number[]): string => q.map((v) => v.toFixed(6)).join(",");

/** The faces with each one's corners turned to start at its least corner, sorted: the same faces, whatever order they came in. */
function canonicalFaces(faces: readonly number[][]): number[][] {
  return faces
    .map((f) => {
      const n = f.length / 3;
      const at = (i: number): number[] => f.slice(3 * i, 3 * i + 3);
      let best = 0;
      for (let i = 1; i < n; i++) if (keyOf(at(i)) < keyOf(at(best))) best = i;
      const out: number[] = [];
      for (let k = 0; k < n; k++) out.push(...at((best + k) % n));
      return out;
    })
    .sort((a, b) => {
      const [ka, kb] = [keyOf(a), keyOf(b)];
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
}

/** The first difference between two face lists (same count, same corners to 1e-9 in the same order), or null when they match. */
function faceDiff(a: readonly number[][], b: readonly number[][]): string | null {
  if (a.length !== b.length) return `${a.length} faces against ${b.length}`;
  for (let i = 0; i < a.length; i++) {
    if (a[i].length !== b[i].length) return `face ${i} has ${a[i].length / 3} corners against ${b[i].length / 3}`;
    for (let k = 0; k < a[i].length; k++) if (!(Math.abs(a[i][k] - b[i][k]) <= 1e-9)) return `face ${i} differs at ${k}: ${a[i][k]} against ${b[i][k]}`;
  }
  return null;
}

/** A flat face turned to the tree's frame (z up): each corner (x, y, z) becomes (x, -z, y). */
const turnFace = (f: readonly number[]): number[] => {
  const out: number[] = [];
  for (let i = 0; i + 2 < f.length; i += 3) out.push(f[i], -f[i + 2], f[i + 1]);
  return out;
};

/** The parts' faces, turned to the tree's frame, as a flat list of faces. */
const treeFramesOf = (parts: readonly MeshPart[]): number[][] => parts.flatMap((p) => facesOf(p).map(turnFace));

/** Every face the tree places, unfolded to faces in its frame. */
const unfoldedFaces = (tree: NonNullable<MeshModel["tree"]>): number[][] => unfoldTree(tree).flatMap((p) => facesOf(p));

/** The tree's unfolded faces match the flat parts (turned to the tree's frame) face for face; null when they match. */
function unfoldMismatch(f: MeshModel, flat: MeshModel): string | null {
  if (!f.tree) return null;
  return faceDiff(canonicalFaces(unfoldedFaces(f.tree)), canonicalFaces(treeFramesOf(flat.parts)));
}

// a triangle (asymmetric, so a mirror shows): corners (0, 0, 0), (1, 0, 0), (0, 2, 0) in its own frame
const TRI = [0, 0, 0, 1, 0, 0, 0, 2, 0];
const TRI_INDICES = [0, 1, 2];

/** A GLB of one triangle mesh (named `meshName`, or none) and the given nodes, with the scene's root nodes. */
function triangleScene(nodes: object[], scene: number[], meshName?: string, extra: Record<string, unknown> = {}, extraBin?: (bin: Bin) => void): Uint8Array {
  const bin = new Bin();
  const pos = bin.add(f32(TRI));
  const idx = bin.add(u16(TRI_INDICES));
  extraBin?.(bin);
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 36 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    meshes: [{ ...(meshName ? { name: meshName } : {}), primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes,
    scenes: [{ nodes: scene }],
    ...extra,
  };
  return glb(withBuffer(doc), bin.bytes());
}

// one mesh placed four times: one turned, one scaled, one mirrored, and one placed under a turned parent
const SAMPLE_NODES = [
  { mesh: 0, name: "Turned", translation: [1, 2, 3], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
  { mesh: 0, name: "Scaled", translation: [-1, 0, 0], scale: [2, 2, 2] },
  { mesh: 0, name: "Mirrored", translation: [0, 4, 0], scale: [-1, 1, 1] },
  { translation: [0, 0, 1], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], children: [4] },
  { mesh: 0, name: "Under a turned parent" },
];
{
  const bytes = triangleScene(SAMPLE_NODES, [0, 1, 2, 3], "Bracket");
  const f = parseGltf(bytes);
  const t = f.tree;
  check(!!t && t.symbols.length === 1 && t.symbols[0].name === "Bracket", `one mesh used by four nodes is one symbol named after the mesh (${t?.symbols.map((s) => s.name).join(", ")})`);
  check(!!t && t.top.instances.length === 4 && t.top.parts.length === 0, `four placements are four instances, with no copies on the top (${t?.top.instances.length} instances, ${t?.top.parts.length} parts)`);
  check(f.parts.length === 0, `the tree holds the copies, and parts are empty, as for every tree (${f.parts.length} parts)`);
  const mismatch = unfoldMismatch(f, parseGltf(bytes, undefined, true));
  check(mismatch === null, `unfoldTree of the tree gives the faces of the parts, turned to z up, face for face${mismatch ? `: ${mismatch}` : ""}`);
  const inst = t?.top.instances ?? [];
  // the mirrored placement: its matrix mirrors (negative determinant), so its faces go the other way round in the tree
  check(inst.length === 4 && det3(inst[2].matrix) < 0 && det3(inst[0].matrix) > 0, `the mirrored placement's matrix mirrors (det ${inst[2] ? det3(inst[2].matrix).toFixed(3) : "-"}); the others don't`);
  // origins: a glTF translation (x, y, z) sits at (x, -z, y) in the tree
  const origin = (i: number): string => (inst[i] ? inst[i].matrix.slice(9, 12).map((v) => v.toFixed(3)).join(" ") : "-");
  check(origin(0) === "1.000 -3.000 2.000" && origin(1) === "-1.000 0.000 0.000" && origin(2) === "0.000 0.000 4.000", `each instance's origin is its node's translation, turned (${origin(0)} | ${origin(1)} | ${origin(2)})`);
  // the scaled placement: its x axis is 2 long, its y axis (the tree's) is 2 long too
  const axes = inst[1] ? [inst[1].matrix.slice(0, 3), inst[1].matrix.slice(3, 6)].map((v) => Math.hypot(v[0], v[1], v[2])) : [];
  check(axes.length === 2 && near(axes[0], 2) && near(axes[1], 2), `the scaled placement keeps its scale (${axes.map((v) => v.toFixed(3)).join(", ")})`);
  // the one under a turned parent: its origin is the parent's place, the parent at (0, 0, 1) of glTF, which is (0, -1, 0) in the tree's z up
  const under = inst[3];
  check(!!under && near(under.matrix[9], 0) && near(under.matrix[10], -1) && near(under.matrix[11], 0), `a placement under a turned parent takes the parent's transform (origin ${under ? under.matrix.slice(9, 12).map((v) => v.toFixed(3)).join(" ") : "-"})`);
}

{
  // a mesh used once is no symbol: the tree is not made, and the part comes in as before
  const f = parseGltf(triangleScene([{ mesh: 0, name: "Once", translation: [0, 0, 1] }], [0]));
  check(f.tree === undefined && f.parts.length === 1 && f.parts[0].name === "Once", "a mesh used once stays a flat part, with no tree");
}

{
  // EXT_mesh_gpu_instancing: one node with four instances is one symbol and four instances; a mesh with no name is "Mesh 1"
  const bin = new Bin();
  const pos = bin.add(f32(TRI));
  const idx = bin.add(u16(TRI_INDICES));
  const tr = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 0]));
  const doc = {
    asset: { version: "2.0" },
    extensionsUsed: ["EXT_mesh_gpu_instancing"],
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 36 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
      { buffer: 0, byteOffset: tr, byteLength: 48 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
      { bufferView: 2, componentType: 5126, count: 4, type: "VEC3" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 2 } } } }],
    scenes: [{ nodes: [0] }],
  };
  const bytes = glb(withBuffer(doc), bin.bytes());
  const f = parseGltf(bytes);
  const t = f.tree;
  check(!!t && t.symbols.length === 1 && t.symbols[0].name === "Mesh 1" && t.top.instances.length === 4, `EXT_mesh_gpu_instancing with four instances: one symbol (${t?.symbols.map((s) => s.name).join(", ")}), ${t?.top.instances.length} instances`);
  check(f.parts.length === 0, `the tree holds the four instances, and parts are empty (${f.parts.length} parts)`);
  const mismatch = unfoldMismatch(f, parseGltf(bytes, undefined, true));
  check(mismatch === null, `the instances unfold to the same faces as the copies${mismatch ? `: ${mismatch}` : ""}`);
}

{
  // a mesh with morph targets stays copies (each node's weights would change its symbol), and so does one a node gives extras
  const morph = new Bin();
  const mpos = morph.add(f32(TRI));
  const midx = morph.add(u16(TRI_INDICES));
  const mdelta = morph.add(f32([0, 0, 1, 0, 0, 1, 0, 0, 1]));
  const morphDoc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: mpos, byteLength: 36 },
      { buffer: 0, byteOffset: midx, byteLength: 6 },
      { buffer: 0, byteOffset: mdelta, byteLength: 36 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
      { bufferView: 2, componentType: 5126, count: 3, type: "VEC3" },
    ],
    meshes: [{ weights: [0.5], primitives: [{ attributes: { POSITION: 0 }, indices: 1, targets: [{ POSITION: 2 }] }] }],
    nodes: [
      { mesh: 0, translation: [0, 0, 0] },
      { mesh: 0, translation: [3, 0, 0] },
    ],
    scenes: [{ nodes: [0, 1] }],
  };
  const fm = parseGltf(glb(withBuffer(morphDoc), morph.bytes()));
  check(fm.tree === undefined && fm.parts.length === 2, `a morphed mesh used twice stays two copies, no symbol (${fm.parts.length} parts)`);
  const extras = parseGltf(triangleScene([{ mesh: 0, extras: { element: 7 } }, { mesh: 0, translation: [2, 0, 0] }], [0, 1]));
  check(extras.tree === undefined && extras.parts.length === 2, "a mesh whose node carries extras stays two copies, so each keeps its own extras");
}

// ---- the public sample files (GLTF_SAMPLES) ----------------------------------------

const folder = process.env.GLTF_SAMPLES;
if (folder) {
  console.log("");
  console.log("file | parts | faces | textured | opacity | skipped | warnings | symbols | instances | unfolded = copies | note");
  for (const name of readdirSync(folder).filter((n) => /\.(glb|gltf)$/i.test(n)).sort()) {
    try {
      const bytes = new Uint8Array(readFileSync(join(folder, name)));
      const f = parseGltf(bytes);
      // a file with a tree has no flat parts: its copies come from the faces-only read, which the counts take
      const copies = parseGltf(bytes, undefined, true).parts;
      const flat = f.tree ? copies : f.parts;
      const faces = flat.reduce((n, p) => n + faceCount(p), 0);
      const textured = flat.filter((p) => p.texture !== undefined).length;
      const opacity = flat.filter((p) => p.opacity !== undefined).length;
      const skipped = Object.entries(f.skipped).map(([k, n]) => `${k} ${n}`).join(", ") || "-";
      const note = [f.views?.named.length ? `${f.views.named.length} camera view(s)` : "", f.lights?.length ? `${f.lights.length} light(s)` : ""].filter(Boolean).join(", ") || "-";
      // the copies (every placement's faces) against what the tree unfolds to
      const diff = f.tree ? unfoldMismatch(f, { ...f, parts: copies }) : null;
      if (diff) failures++;
      const symbols = f.tree ? f.tree.symbols.length : 0;
      const instances = f.tree ? f.tree.top.instances.length + f.tree.symbols.reduce((n, s) => n + s.content.instances.length, 0) : 0;
      const unfolded = !f.tree ? "no tree" : diff ? `DIFFERS: ${diff}` : "yes";
      console.log(`${name} | ${flat.length} | ${faces} | ${textured} | ${opacity} | ${skipped} | ${f.warnings?.length ?? 0} | ${symbols} | ${instances} | ${unfolded} | ${note}`);
    } catch (e) {
      console.log(`${name} | refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

// morph targets: each POSITION moves by its target's displacement times the weight (the node's weights when it has them, else
// the mesh's); a zero weight adds nothing, and the base POSITION is what comes in with no weights
{
  const bin = new Bin();
  const base = bin.add(f32([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const delta = bin.add(f32([0, 0, 1, 0, 0, 2, 0, 0, 0]));
  const idx = bin.add(u16([0, 1, 2]));
  const doc = (meshWeights: number[] | undefined, nodeWeights: number[] | undefined): Record<string, unknown> => ({
    asset: { version: "2.0" },
    buffers: [{ byteLength: 0 }],
    bufferViews: [
      { buffer: 0, byteOffset: base, byteLength: 36 },
      { buffer: 0, byteOffset: delta, byteLength: 36 },
      { buffer: 0, byteOffset: idx, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 2, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    meshes: [{ ...(meshWeights ? { weights: meshWeights } : {}), primitives: [{ attributes: { POSITION: 0 }, indices: 2, targets: [{ POSITION: 1 }] }] }],
    nodes: [{ mesh: 0, ...(nodeWeights ? { weights: nodeWeights } : {}) }],
    scenes: [{ nodes: [0] }],
  });
  const corner0 = (f: MeshModel): number[] => corners(facesOf(f.parts[0])[0])[0];
  const half = parseGltf(glb(withBuffer(doc([0.5], undefined)), bin.bytes()));
  check(half.parts.length === 1 && near(corner0(half)[2], 0.5) && near(corners(facesOf(half.parts[0])[0])[1][2], 1), `a mesh's default weight 0.5 moves corner 0 by half its displacement: (${corner0(half).join(", ")})`);
  const node = parseGltf(glb(withBuffer(doc([0.5], [1])), bin.bytes()));
  check(node.parts.length === 1 && near(corner0(node)[2], 1), `a node's weights take the place of its mesh's: corner 0 at z ${corner0(node)[2]}`);
  const none = parseGltf(glb(withBuffer(doc(undefined, undefined)), bin.bytes()));
  check(none.parts.length === 1 && near(corner0(none)[2], 0) && near(corners(facesOf(none.parts[0])[0])[2][1], 1), "with no weights the base POSITION comes in");
}

// the Khronos Cameras sample: a perspective and an orthographic camera under the same translation, no turn. Both views must
// come in at (500, -3000, 500) mm, looking along +y in z up, with their frustums from the file's yfov and xmag
if (folder && existsSync(join(folder, "Cameras-glTF-Embedded.gltf"))) {
  const cams = parseGltf(new Uint8Array(readFileSync(join(folder, "Cameras-glTF-Embedded.gltf"))));
  const [p, o] = cams.views?.named ?? [];
  check(cams.views?.named.length === 2 && p?.projection === "perspective" && o?.projection === "parallel", `Cameras: two named views, perspective and parallel (${cams.views?.named.length ?? 0})`);
  check(!!p && near(p.location[0], 500) && near(p.location[1], -3000) && near(p.location[2], 500), `Cameras: the perspective view sits at (500, -3000, 500) mm: (${p?.location.join(", ")})`);
  check(!!p && near(p.direction[1], 1) && near(p.direction[0], 0) && near(p.direction[2], 0), `Cameras: and looks along +y: (${p?.direction.join(", ")})`);
  const top = 10 * Math.tan(0.35);
  check(!!p && near(p.frustum.top, top, 1e-6) && near(p.frustum.near, 10, 1e-6), `Cameras: its frustum is ${top.toFixed(4)} mm half-height at the 10 mm near plane (${p?.frustum.top.toFixed(4)})`);
  check(!!o && near(o.frustum.right, 1000, 1e-6) && near(o.frustum.top, 1000, 1e-6) && near(o.frustum.near, 10, 1e-6), `Cameras: the orthographic view's frustum is 1000 mm half-width and height (${o?.frustum.right}, ${o?.frustum.top})`);
  check(!!o && near(o.location[0], 500) && near(o.location[1], -3000) && near(o.location[2], 500), "Cameras: the orthographic view sits at the same place");
}

// the Khronos MorphPrimitivesTest (a mesh weight of 0.5 on two primitives with POSITION targets): its drawn corners must be the base
// POSITION plus half each target's displacement, computed here from the file's own accessors
if (folder && existsSync(join(folder, "morph", "MorphPrimitivesTest.gltf"))) {
  const mj = JSON.parse(readFileSync(join(folder, "morph", "MorphPrimitivesTest.gltf"), "utf8")) as { buffers: { uri: string }[]; bufferViews: { byteOffset?: number }[]; accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number }[]; meshes: { weights?: number[]; primitives: { attributes: { POSITION: number }; indices?: number; targets?: { POSITION?: number }[] }[] }[] };
  mj.buffers[0].uri = `data:application/octet-stream;base64,${readFileSync(join(folder, "morph", mj.buffers[0].uri)).toString("base64")}`;
  const mf = parseGltf(new TextEncoder().encode(JSON.stringify(mj)));
  const bytes = Buffer.from(mj.buffers[0].uri.split(",")[1], "base64");
  const readF32 = (acc: number, count: number): number[] => {
    const a = mj.accessors[acc];
    const at = (mj.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0);
    return Array.from({ length: count * 3 }, (_, k) => bytes.readFloatLE(at + 4 * k));
  };
  const weight = mj.meshes[0].weights?.[0] ?? 0;
  const prim = mj.meshes[0].primitives[0];
  const base = readF32(prim.attributes.POSITION, mj.accessors[prim.attributes.POSITION].count);
  const disp = readF32(prim.targets![0].POSITION!, mj.accessors[prim.targets![0].POSITION!].count);
  const want = base.map((v, k) => v + weight * disp[k]);
  // the first triangle's three corners, through the file's own index buffer: each must be the base plus the weighted displacement
  const ia = mj.accessors[prim.indices!];
  const iat = (mj.bufferViews[ia.bufferView].byteOffset ?? 0) + (ia.byteOffset ?? 0);
  const tri = [0, 1, 2].map((k) => (ia.componentType === 5125 ? bytes.readUInt32LE(iat + 4 * k) : bytes.readUInt16LE(iat + 2 * k)));
  const first = mf.parts.find((p) => faceCount(p) > 0);
  const got = first ? facesOf(first)[0] : [];
  const expect = tri.flatMap((v) => want.slice(3 * v, 3 * v + 3));
  check(got.length === 9 && got.every((v, k) => near(v, expect[k], 1e-5)), `MorphPrimitivesTest: the first triangle is the base plus ${weight} of each displacement: (${got.map((v) => v.toFixed(3)).join(", ")})`);
  // the displacement must really move some corner, or the check would pass on the base shape alone
  check(disp.some((v) => Math.abs(v) > 1e-3) && tri.some((v) => Math.abs(disp[3 * v]) + Math.abs(disp[3 * v + 1]) + Math.abs(disp[3 * v + 2]) > 1e-3), "MorphPrimitivesTest: the displacement moves the triangle's corners");
  const skippedMorph = Object.keys(mf.skipped).length === 0;
  check(skippedMorph, "MorphPrimitivesTest: both primitives are read, none left out");
}

// the Khronos SimpleSkin: a skinned mesh whose node has no transform. The reader draws the POSITION values, which the spec defines as the
// bind pose (the joints and weights are not read), so every drawn triangle must be the POSITION of its indices, unmoved
if (folder && existsSync(join(folder, "SimpleSkin-glTF-Embedded.gltf"))) {
  const sj = JSON.parse(readFileSync(join(folder, "SimpleSkin-glTF-Embedded.gltf"), "utf8")) as { bufferViews: { byteOffset?: number }[]; accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number }[]; meshes: { primitives: { attributes: { POSITION: number }; indices: number }[] }[]; buffers: { uri: string }[] };
  const sf = parseGltf(new Uint8Array(readFileSync(join(folder, "SimpleSkin-glTF-Embedded.gltf"))));
  const sbytes = Buffer.from(sj.buffers[0].uri.split(",")[1], "base64");
  const sprim = sj.meshes[0].primitives[0];
  const pa = sj.accessors[sprim.attributes.POSITION];
  const pat = (sj.bufferViews[pa.bufferView].byteOffset ?? 0) + (pa.byteOffset ?? 0);
  const pos = Array.from({ length: pa.count * 3 }, (_, k) => sbytes.readFloatLE(pat + 4 * k));
  const ia = sj.accessors[sprim.indices];
  const iat = (sj.bufferViews[ia.bufferView].byteOffset ?? 0) + (ia.byteOffset ?? 0);
  const tris = Array.from({ length: ia.count }, (_, k) => (ia.componentType === 5125 ? sbytes.readUInt32LE(iat + 4 * k) : sbytes.readUInt16LE(iat + 2 * k)));
  const drawn = sf.parts.flatMap((p) => facesOf(p));
  const expect: number[][] = [];
  for (let t = 0; t + 2 < tris.length; t += 3) expect.push([0, 1, 2].flatMap((c) => pos.slice(3 * tris[t + c], 3 * tris[t + c] + 3)));
  const same = drawn.length === expect.length && drawn.every((f, t) => f.every((v, k) => near(v, expect[t][k], 1e-5)));
  check(same && drawn.length > 0, `SimpleSkin: all ${drawn.length} triangles are drawn at the bind pose (the POSITION values, unmoved by the joints)`);
}

// AlphaBlendModeTest: its OPAQUE, MASK and BLEND materials show one picture with an alpha ramp; the MASK and BLEND parts get a
// cut-out copy of that texture, the OPAQUE part the plain one (its alpha ignored)
if (folder && existsSync(join(folder, "AlphaBlendModeTest-glTF-Binary.glb"))) {
  const f = parseGltf(new Uint8Array(readFileSync(join(folder, "AlphaBlendModeTest-glTF-Binary.glb"))));
  const tex = f.textures ?? [];
  const cut = tex.flatMap((t, i) => (t.cutout ? [i] : []));
  const plainTwin = tex.findIndex((t) => !t.cutout && cut.some((c) => tex[c].image === t.image));
  const shown = new Set(f.parts.map((p) => p.texture));
  // the file's MASK materials cut at 0.25, the default 0.5 and 0.75, and its BLEND one by the alpha itself: four cut-out copies
  const cutoffs = cut.map((i) => tex[i].cutoff ?? "blend").map(String).sort();
  check(cut.length === 4 && plainTwin >= 0 && cut.every((c) => shown.has(c)) && shown.has(plainTwin) && cutoffs.join() === "0.25,0.5,0.75,blend",
    `AlphaBlendModeTest: a cut-out texture per cutoff (${cutoffs.join(", ")}) and the same picture plain too, all shown by parts`);
}

// the quantised Duck: its one .gltf names an external Duck.bin, which the reader refuses, so the walk inlines that file here and
// reads the quantised positions and uvs. Its geometry must match the Duck's own .glb (same faces, same bounds in metres)
if (folder && existsSync(join(folder, "Duck-glTF-Quantized.gltf")) && existsSync(join(folder, "Duck-glTF-Binary.glb"))) {
  const quantJson = JSON.parse(readFileSync(join(folder, "Duck-glTF-Quantized.gltf"), "utf8")) as { buffers: { uri: string }[] };
  quantJson.buffers[0].uri = `data:application/octet-stream;base64,${readFileSync(join(folder, quantJson.buffers[0].uri)).toString("base64")}`;
  const quant = parseGltf(new TextEncoder().encode(JSON.stringify(quantJson)));
  const duck = parseGltf(new Uint8Array(readFileSync(join(folder, "Duck-glTF-Binary.glb"))));
  const bounds = (f: MeshModel): number[] => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const p of f.parts) for (const face of facesOf(p)) for (let i = 0; i < face.length; i += 3) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], face[i + k]);
      hi[k] = Math.max(hi[k], face[i + k]);
    }
    return [...lo, ...hi];
  };
  const faces = (f: MeshModel): number => f.parts.reduce((n, p) => n + faceCount(p), 0);
  const qb = bounds(quant);
  const db = bounds(duck);
  const close = qb.every((v, i) => Math.abs(v - db[i]) <= 0.01 * Math.max(1, Math.abs(db[i])));
  check(faces(quant) === faces(duck) && faces(quant) > 0, `Duck-glTF-Quantized (its Duck.bin inlined here) reads ${faces(quant)} faces, the Duck .glb ${faces(duck)}`);
  check(close, `the quantised Duck's bounds match the Duck .glb's within 1%: ${qb.map((v) => v.toFixed(3)).join(", ")} vs ${db.map((v) => v.toFixed(3)).join(", ")}`);
}

// ---- a .gltf whose buffer and picture are files beside it -------------------------

{
  const bin = new Bin();
  const pos = bin.add(f32(SQUARE));
  const idx = bin.add(u16([0, 1, 2, 0, 2, 3]));
  const uv = bin.add(f32([0, 0, 1, 0, 1, 1, 0, 1]));
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ uri: "My%20Model.bin", byteLength: bin.bytes().length }],
    bufferViews: [
      { buffer: 0, byteOffset: pos, byteLength: 48 },
      { buffer: 0, byteOffset: idx, byteLength: 12 },
      { buffer: 0, byteOffset: uv, byteLength: 32 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
      { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
    ],
    // no mimeType: the picture's type is taken from its bytes
    images: [{ uri: "textures/Paper.PNG" }],
    textures: [{ source: 0 }],
    materials: [{ name: "Paper", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1, material: 0 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  const text = enc.encode(JSON.stringify(doc));
  let refused = "";
  try {
    parseGltf(text);
  } catch (e) {
    refused = (e as Error).message;
  }
  check(refused.includes("My%20Model.bin") && refused.includes("pick or drop"), `a .gltf without its .bin is refused, naming it (${refused})`);
  const f = parseGltf(text, new Map([["my model.bin", bin.bytes()], ["paper.png", PNG]]));
  const p = partsOf(f)[0];
  check(partsOf(f).length === 1 && facesOfMaybe(p).length === 2 && p.texture === 0 && f.textures?.[0]?.mime === "image/png", `a .gltf read with its .bin and picture given beside it: two textured faces (${JSON.stringify(f.warnings ?? [])})`);
  const bare = parseGltf(text, new Map([["my model.bin", bin.bytes()]]));
  check(facesOfMaybe(partsOf(bare)[0]).length === 2 && (bare.warnings ?? []).some((w) => w.includes("textures/Paper.PNG")), "without its picture the .gltf still reads, and the warning names the picture");
}

// a point cloud is a mesh of POINTS at its origin, its colours a linear COLOR_0; a scene of clouds alone has no materials
{
  const glb = glbBytes({ groups: [{ name: "Scan", meshes: [], clouds: [{ name: "Cloud", origin: [10_000, 20_000, 3_000], xyz: Float32Array.from([0, 0, 0, 1000, 0, 500]), rgb: Uint8Array.from([255, 0, 0, 0, 0, 0]) }] }] });
  const dv = new DataView(glb.buffer, glb.byteOffset);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + dv.getUint32(12, true)))) as {
    meshes: { primitives: { mode: number; attributes: Record<string, number> }[] }[];
    nodes: { translation?: number[] }[];
    accessors: { componentType: number; normalized?: boolean; type: string; count: number }[];
    materials?: unknown[];
  };
  const prim = json.meshes[0]?.primitives[0];
  check(prim?.mode === 0 && prim.attributes.COLOR_0 !== undefined && json.materials === undefined, "a cloud: one POINTS primitive with COLOR_0, no materials");
  const colour = json.accessors[prim?.attributes.COLOR_0 ?? 0];
  check(colour?.componentType === 5123 && colour.normalized === true && colour.type === "VEC4" && colour.count === 2, "its colours 16-bit normalised RGBA, one a point");
  check(JSON.stringify(json.nodes[1]?.translation) === JSON.stringify([10, 3, -20]), `its node at its origin in glTF's axes (got ${JSON.stringify(json.nodes[1]?.translation)})`);
  const back = parseGltf(glb);
  const c = back.tree?.top.clouds?.[0];
  const xyz = c ? [...c.xyz] : [];
  // the reader keeps the file's metres, z up
  check(xyz.length === 6 && Math.abs(xyz[3]! - 11) < 1e-6 && Math.abs(xyz[4]! - 20) < 1e-6 && Math.abs(xyz[5]! - 3.5) < 1e-6 && c?.name === "Cloud", `read back as one cloud, its points where they were (got ${JSON.stringify(xyz)})`);
  check([...(c?.rgb ?? [])].join() === "255,0,0,0,0,0", `its colours come back as they went (got ${[...(c?.rgb ?? [])].join()})`);
  // every sRGB byte survives the 16-bit linear colours
  const all = Uint8Array.from({ length: 768 }, (_, i) => i % 256);
  const ramp = parseGltf(glbBytes({ groups: [{ name: "", meshes: [], clouds: [{ name: "Ramp", origin: [0, 0, 0], xyz: new Float32Array(768), rgb: all }] }] })).tree?.top.clouds?.[0]?.rgb;
  check(ramp !== undefined && ramp.every((v, i) => v === all[i]), "every colour byte reads back as it was written");
}

console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exit(1);
