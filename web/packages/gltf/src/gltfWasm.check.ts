// Checks gltf.wasm (the Rust in ../rust) against read.ts and meshopt.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/gltf/src/gltfWasm.check.ts </dev/null
// On glTF texts built here (a textured quad, instances and symbols, lines and points in every mode, lights and cameras, sparse and
// normalised accessors, alpha modes with KHR_texture_transform, colour attributes, morph targets, extras, the refusals), on made-up
// documents from a seeded generator (as a GLB, as a .gltf with a data: URI, and as a .gltf with its .bin beside it), the same
// cut short and with bytes changed, on the public samples (~/Desktop/openvwx-scratch/version-samples/gltf and glb, each with its
// sibling files), on made-up streams for the meshopt decoders, on a 400,000-face mesh (timed, each alone), and on the routing of
// index.ts once the module is taken away. GLTF_WASM_ROUNDS sets the made-up documents (default 3000).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { parseGltf as parseGltfTs } from "./read.ts";
import { decodeExponential as decodeExponentialTs, decodeMeshopt as decodeMeshoptTs, decodeOctahedral as decodeOctahedralTs, decodeQuaternion as decodeQuaternionTs, type MeshoptMode } from "./meshopt.ts";
import { decodeExponential, decodeMeshopt, decodeOctahedral, decodeQuaternion, parseGltf } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../gltf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `gltf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing: read.ts's model or message, and gltf.wasm's --------------------------------------------------------------------

type Outcome = { model: unknown } | { error: string } | { trap: string };
function run(f: () => unknown): Outcome {
  try {
    return { model: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let mismatches = 0;
let firstDiff = "";
/** Reads one file both ways (the TypeScript, then the module) and records a difference: a mismatch, a trap, or a message that differs. */
function compare(file: Uint8Array, files: Map<string, Uint8Array> | undefined, facesOnly: boolean, label: string): void {
  const ts = run(() => parseGltfTs(file, files, facesOnly));
  const rust = run(() => wasm.strict(0, [file, files ?? null, facesOnly]));
  compared++;
  const d = differ(rust, ts);
  if (d) {
    mismatches++;
    if (!firstDiff) firstDiff = `${d}\n     in ${label}: ${JSON.stringify("model" in ts ? "model" : ts)} / ${JSON.stringify("model" in rust ? "model" : rust)}`;
  }
}

// ---- builders for the texts the check reads -----------------------------------------------------------------------------------

const enc = new TextEncoder();
const f32 = (v: number[]): Uint8Array => new Uint8Array(new Float32Array(v).buffer);
const u16 = (v: number[]): Uint8Array => new Uint8Array(new Uint16Array(v).buffer);
const u32 = (v: number[]): Uint8Array => new Uint8Array(new Uint32Array(v).buffer);
const u8 = (v: number[]): Uint8Array => new Uint8Array(v);
const i16 = (v: number[]): Uint8Array => new Uint8Array(new Int16Array(v).buffer);

function concat(list: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(list.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of list) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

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
  get length(): number {
    return this.size;
  }
  bytes(): Uint8Array {
    return concat(this.parts);
  }
}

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

/** Eight bytes of PNG signature and four more: the reader carries an image's bytes, it does not decode them. */
const PNG = u8([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const PNG64 = Buffer.from(PNG).toString("base64");

/**
 * A document with its binary in one buffer, built from views and accessors. `form` picks how the buffer is carried: in the GLB's
 * BIN chunk, as a data: URI in a .gltf, or as a file beside the .gltf (named geom.bin in `files`).
 */
class Builder {
  bin = new Bin();
  views: Record<string, unknown>[] = [];
  accessors: Record<string, unknown>[] = [];
  /** a bufferView over new bytes, with its stride and extensions */
  view(data: Uint8Array, extra: Record<string, unknown> = {}): number {
    const at = this.bin.add(data);
    this.views.push({ buffer: 0, byteOffset: at, byteLength: data.length, ...extra });
    return this.views.length - 1;
  }
  acc(view: number | undefined, componentType: number, count: number, type: string, extra: Record<string, unknown> = {}): number {
    this.accessors.push({ ...(view === undefined ? {} : { bufferView: view }), componentType, count, type, ...extra });
    return this.accessors.length - 1;
  }
}

type Form = "glb" | "gltf-data" | "gltf-file";
interface Made {
  bytes: Uint8Array;
  files: Map<string, Uint8Array>;
}

/** The document in the given form: its buffer 0 is the builder's bytes, and `doc` gets the views and accessors. */
function finish(b: Builder, doc: Record<string, unknown>, form: Form, extraBuffers: { uri?: string; byteLength: number }[] = []): Made {
  const data = b.bin.bytes();
  const files = new Map<string, Uint8Array>([["tex.png", PNG]]);
  const full = { asset: { version: "2.0" }, ...doc, bufferViews: b.views, accessors: b.accessors };
  if (form === "glb") {
    const buffers = [{ byteLength: data.length }, ...extraBuffers];
    return { bytes: glb({ ...full, buffers }, data), files };
  }
  if (form === "gltf-data") {
    const buffers = [{ uri: `data:application/octet-stream;base64,${Buffer.from(data).toString("base64")}`, byteLength: data.length }, ...extraBuffers];
    return { bytes: enc.encode(JSON.stringify({ ...full, buffers })), files };
  }
  files.set("geom.bin", data);
  const buffers = [{ uri: "geom.bin", byteLength: data.length }, ...extraBuffers];
  return { bytes: enc.encode(JSON.stringify({ ...full, buffers })), files };
}

/** A square in the plane z = 0, 1 m across, its corners counter-clockwise from the origin. */
const SQUARE = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
const TRI = [0, 0, 0, 1, 0, 0, 0, 2, 0];

/** The textured quad of the reader's own check, with its image in a buffer view or as a data: URI, its v flipped. */
function texturedQuad(dataUriImage: boolean): Made {
  const b = new Builder();
  const pos = b.acc(b.view(f32(SQUARE)), 5126, 4, "VEC3");
  const idx = b.acc(b.view(u16([0, 1, 2, 0, 2, 3])), 5123, 6, "SCALAR");
  const uv = b.acc(b.view(f32([0, 0, 1, 0, 1, 1, 0, 1])), 5126, 4, "VEC2");
  const img = b.view(PNG);
  const doc = {
    images: [dataUriImage ? { uri: `data:image/png;base64,${PNG64}` } : { mimeType: "image/png", bufferView: img }],
    textures: [{ source: 0 }],
    materials: [{ name: "Paper", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: pos, TEXCOORD_0: uv }, indices: idx, material: 0 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  return finish(b, doc, dataUriImage ? "gltf-data" : "glb");
}

/** One triangle mesh used by five nodes (a symbol), with a turned parent, a mirror and a scale. */
function instances(form: Form): Made {
  const b = new Builder();
  const pos = b.acc(b.view(f32(TRI)), 5126, 3, "VEC3");
  const idx = b.acc(b.view(u16([0, 1, 2])), 5123, 3, "SCALAR");
  const doc = {
    meshes: [{ name: "Bracket", primitives: [{ attributes: { POSITION: pos }, indices: idx }] }],
    nodes: [
      { mesh: 0, translation: [1, -3, 2] },
      { mesh: 0, rotation: [0, 0, 0.70710678, 0.70710678], scale: [2, 2, 2], translation: [0, 0, 1], name: "Turned" },
      { mesh: 0, scale: [-1, 1, 1], name: "Mirror" },
      { children: [4], rotation: [0, 0, 0.70710678, 0.70710678] },
      { mesh: 0, translation: [0, 1, 0] },
    ],
    scenes: [{ nodes: [0, 1, 2, 3] }],
    scene: 0,
  };
  return finish(b, doc, form);
}

/** Every primitive mode on the same four points: the file's points and lines (in the tree, placed twice) and the triangles. */
function linesAndPoints(form: Form): Made {
  const b = new Builder();
  const pos = b.acc(b.view(f32([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0])), 5126, 4, "VEC3");
  const idx = b.acc(b.view(u16([0, 1, 2, 3])), 5123, 4, "SCALAR");
  // the points' colours: linear RGBA in 16 bits, as Rodeo writes a cloud's, and a VEC3 of floats
  const col16 = b.acc(b.view(u16([65535, 0, 0, 65535, 0, 32768, 0, 65535, 0, 0, 65535, 65535, 12000, 12000, 12000, 65535])), 5123, 4, "VEC4", { normalized: true });
  const col32 = b.acc(b.view(f32([1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0.5, 0.5])), 5126, 4, "VEC3");
  const prim = (mode: unknown, material?: number, colour?: number) => ({ attributes: { POSITION: pos, ...(colour === undefined ? {} : { COLOR_0: colour }) }, indices: idx, mode, ...(material === undefined ? {} : { material }) });
  const doc = {
    materials: [{ name: "Wire", pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.9, 1] } }],
    meshes: [{ primitives: [prim(0, 0), prim(0, undefined, col16), prim(0, 0, col32), prim(1, 0), prim(2), prim(3), prim(4), prim(5), prim(6)] }],
    nodes: [{ mesh: 0 }, { mesh: 0, translation: [5, 0, 0] }],
    scenes: [{ nodes: [0, 1] }],
    scene: 0,
  };
  return finish(b, doc, form);
}

/** A perspective and an orthographic camera, and point, spot, directional, unknown and missing lights. */
function lightsAndCameras(form: Form): Made {
  const b = new Builder();
  const doc = {
    cameras: [
      { name: "Lens", type: "perspective", perspective: { yfov: 0.7, aspectRatio: 1.5, znear: 0.1 } },
      { type: "orthographic", orthographic: { xmag: 2, ymag: 1, znear: 0.01 } },
    ],
    extensions: {
      KHR_lights_punctual: {
        lights: [
          { name: "Bulb", type: "point", color: [1, 0.5, 0.25], intensity: 5 },
          { type: "spot", color: [1, 1, 1], intensity: 20, spot: { innerConeAngle: 0.2, outerConeAngle: 0.6 } },
          { type: "directional", intensity: 0 },
          { type: "area" },
        ],
      },
    },
    nodes: [
      { camera: 0, name: "Cam", translation: [1, 2, 3], rotation: [0.1, 0.2, 0.3, 0.9] },
      { camera: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 5, 6, 1] },
      { extensions: { KHR_lights_punctual: { light: 0 } }, translation: [0, 0, 2] },
      { extensions: { KHR_lights_punctual: { light: 1 } }, rotation: [0, 0.7071068, 0, 0.7071068] },
      { extensions: { KHR_lights_punctual: { light: 2 } } },
      { extensions: { KHR_lights_punctual: { light: 3 } } },
      { extensions: { KHR_lights_punctual: { light: 9 } } },
    ],
    scenes: [{ nodes: [0, 1, 2, 3, 4, 5, 6] }],
    scene: 0,
  };
  return finish(b, doc, form);
}

/** A sparse accessor over normalised shorts with a node scale, and normalised unsigned-byte colours. */
function sparseAndNormalised(form: Form): Made {
  const b = new Builder();
  const pos = b.acc(b.view(i16([0, 0, 0, 16384, 0, 0, 0, 32767, 0])), 5122, 3, "VEC3", { normalized: true });
  const sparseIdx = b.view(u16([1]));
  const sparseVal = b.view(f32([0.5, 0.5, 0]));
  const sp = b.acc(undefined, 5126, 3, "VEC3", { sparse: { count: 1, indices: { bufferView: sparseIdx, componentType: 5123 }, values: { bufferView: sparseVal } } });
  const col = b.acc(b.view(u8([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255])), 5121, 3, "VEC4", { normalized: true });
  const doc = {
    meshes: [{ primitives: [{ attributes: { POSITION: pos, COLOR_0: col }, mode: 4 }] }, { primitives: [{ attributes: { POSITION: sp } }] }],
    nodes: [{ mesh: 0, scale: [2, 2, 2] }, { mesh: 1, translation: [0, 0, 1] }],
    scenes: [{ nodes: [0, 1] }],
    scene: 0,
  };
  return finish(b, doc, form);
}

/** OPAQUE, MASK (cut out under its cutoff) and BLEND materials, textured, with KHR_texture_transform and a second set of coordinates. */
function alphaModes(form: Form): Made {
  const b = new Builder();
  const pos = b.acc(b.view(f32(SQUARE)), 5126, 4, "VEC3");
  const idx = b.acc(b.view(u16([0, 1, 2, 0, 2, 3])), 5123, 6, "SCALAR");
  const uv0 = b.acc(b.view(f32([0, 0, 1, 0, 1, 1, 0, 1])), 5126, 4, "VEC2");
  const uv1 = b.acc(b.view(f32([0, 0, 2, 0, 2, 2, 0, 2])), 5126, 4, "VEC2");
  const doc = {
    images: [{ uri: `data:image/png;base64,${PNG64}`, name: "Pic" }],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ wrapS: 33071, wrapT: 10497 }],
    materials: [
      { name: "Opaque", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { name: "Cut", alphaMode: "MASK", alphaCutoff: 0.5, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.3], baseColorTexture: { index: 0 } } },
      {
        alphaMode: "BLEND",
        pbrMetallicRoughness: {
          baseColorFactor: [0.5, 0.5, 1, 0.6],
          baseColorTexture: { index: 0, texCoord: 1, extensions: { KHR_texture_transform: { offset: [0.1, 0.2], rotation: 0.5, scale: [2, 3], texCoord: 0 } } },
        },
      },
      { name: "Spec", extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [0.2, 0.4, 0.6, 1], diffuseTexture: { index: 0 } } } },
    ],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: pos, TEXCOORD_0: uv0 }, indices: idx, material: 0 },
          { attributes: { POSITION: pos, TEXCOORD_0: uv0 }, indices: idx, material: 1 },
          { attributes: { POSITION: pos, TEXCOORD_0: uv0, TEXCOORD_1: uv1 }, indices: idx, material: 2 },
          { attributes: { POSITION: pos }, indices: idx, material: 3 },
          { attributes: { POSITION: pos, TEXCOORD_0: uv0 }, indices: idx, material: 9 },
        ],
      },
    ],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  return finish(b, doc, form);
}

/** Morph targets with a default weight, a node weight that takes its place, and extras on the node, the mesh and the material. */
function morphAndExtras(form: Form): Made {
  const b = new Builder();
  const pos = b.acc(b.view(f32(TRI)), 5126, 3, "VEC3");
  const delta = b.acc(b.view(f32([0, 0, 1, 0, 0, 1, 0, 0, 1])), 5126, 3, "VEC3");
  const doc = {
    materials: [{ name: "Painted", alphaMode: "OPAQUE", extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: [0.1, 0.2, 0.3, 1] } }],
    meshes: [{ name: "Morph", extras: { m: 2, list: [1, "x"] }, weights: [0.5], primitives: [{ attributes: { POSITION: pos }, targets: [{ POSITION: delta }], material: 0 }] }],
    nodes: [
      { mesh: 0, extras: { a: 1, b: { c: "x" }, d: [1, 2, "x"], e: [{ f: 1 }], g: null, h: true }, name: "Extra" },
      { mesh: 0, weights: [1], translation: [3, 0, 0] },
    ],
    scenes: [{ nodes: [0, 1] }],
    scene: 0,
  };
  return finish(b, doc, form);
}

/** EXT_mesh_gpu_instancing: four instances from three attribute accessors, and one whose accessors do not agree. */
function gpuInstancing(form: Form): Made {
  const b = new Builder();
  const pos = b.acc(b.view(f32(TRI)), 5126, 3, "VEC3");
  const idx = b.acc(b.view(u16([0, 1, 2])), 5123, 3, "SCALAR");
  const t = b.acc(b.view(f32([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1])), 5126, 4, "VEC3");
  const r = b.acc(b.view(i16([0, 0, 0, 32767])), 5122, 1, "VEC4", { normalized: true });
  const s = b.acc(b.view(f32([1, 1, 1, 2, 2, 2])), 5126, 2, "VEC3");
  const doc = {
    meshes: [{ primitives: [{ attributes: { POSITION: pos }, indices: idx }] }],
    nodes: [
      { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: t, ROTATION: r, SCALE: s } } } },
      { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: t } } }, translation: [9, 0, 0] },
      { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { SCALE: t } } } },
      { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: {} } } },
    ],
    scenes: [{ nodes: [0, 1, 2, 3] }],
    scene: 0,
  };
  return finish(b, doc, form);
}

/** Texts the reader refuses or leaves out, each as its own document: a Draco primitive, unknown modes, an octahedral filter with a bad stride, glTF 1.0, a required extension it does not know. */
function refusals(): { name: string; made: Made }[] {
  const tri = (): Builder => {
    const b = new Builder();
    b.acc(b.view(f32(TRI)), 5126, 3, "VEC3");
    return b;
  };
  const out: { name: string; made: Made }[] = [];
  let b = tri();
  out.push({ name: "draco", made: finish(b, { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { KHR_draco_mesh_compression: {} } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0 }, "glb") });
  b = tri();
  out.push({ name: "mode 9", made: finish(b, { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 9 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] }, "glb") });
  b = tri();
  out.push({ name: "mode text", made: finish(b, { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: "4" }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] }, "glb") });
  b = tri();
  const packed = b.view(u8(new Array(24).fill(7)), { extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: 24, byteStride: 6, count: 4, filter: "OCTAHEDRAL", mode: "ATTRIBUTES" } } });
  out.push({ name: "octahedral stride 6", made: finish(b, { meshes: [{ primitives: [{ attributes: { POSITION: b.acc(packed, 5126, 3, "VEC3") } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] }, "glb") });
  b = tri();
  out.push({ name: "glTF 1.0", made: finish(b, { asset: { version: "1.0" }, meshes: [], nodes: [], scenes: [] }, "glb") });
  b = tri();
  out.push({ name: "unknown required extension", made: finish(b, { extensionsRequired: ["EXT_unknown_thing"], meshes: [], nodes: [], scenes: [] }, "glb") });
  b = tri();
  out.push({ name: "accepted required extension", made: finish(b, { extensionsRequired: ["KHR_materials_unlit"], meshes: [], nodes: [], scenes: [] }, "glb") });
  b = tri();
  out.push({ name: "bin missing beside", made: finish(b, { meshes: [], nodes: [], scenes: [] }, "gltf-file", [{ uri: "missing%20file.bin", byteLength: 4 }]) });
  // a node cycle that branches (each node holds two children): read.ts and the module must cut it at the same place, quickly
  b = tri();
  out.push({
    name: "node cycle with branching",
    made: finish(b, { meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0, children: [1, 2] }, { children: [0, 2] }, { mesh: 0, children: [0, 1] }], scenes: [{ nodes: [0, 1] }], scene: 0 }, "glb"),
  });
  return out;
}

/** The textures and buffers of a .gltf as given: a picture beside it, a picture in another file, a TGA-typed picture. */
function pictures(): { name: string; made: Made }[] {
  const make = (image: Record<string, unknown>, sampler?: Record<string, unknown>): Made => {
    const b = new Builder();
    const pos = b.acc(b.view(f32(SQUARE)), 5126, 4, "VEC3");
    const uv = b.acc(b.view(f32([0, 0, 1, 0, 1, 1, 0, 1])), 5126, 4, "VEC2");
    return finish(
      b,
      {
        samplers: sampler ? [sampler] : undefined,
        images: [image],
        textures: [{ source: 0, sampler: sampler ? 0 : undefined }],
        materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
        meshes: [{ primitives: [{ attributes: { POSITION: pos, TEXCOORD_0: uv }, material: 0 }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
      },
      "gltf-file",
    );
  };
  return [
    { name: "picture beside", made: make({ uri: "tex.png" }) },
    { name: "picture in another file", made: make({ uri: "other.png" }) },
    { name: "picture as TGA", made: make({ uri: "data:image/x-tga;base64,AAAA" }) },
    { name: "picture of no type", made: make({ uri: "data:;base64,AQI=" }) },
    { name: "picture by bufferView", made: make({ bufferView: 0, mimeType: "image/jpeg" }) },
    { name: "wrap as clamp", made: make({ uri: `data:image/png;base64,${PNG64}` }, { wrapS: 33071, wrapT: 33648 }) },
    { name: "wrap other", made: make({ uri: `data:image/png;base64,${PNG64}` }, { wrapS: 9729 }) },
  ];
}

// ---- made-up documents, from a seeded generator ----------------------------------------------------------------------------------

/** a seeded generator (mulberry32): the same documents on every run */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const int = (r: Rand, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T,>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const chance = (r: Rand, p: number): boolean => r() < p;
const NUMBERS = [0, 1, -1, 0.5, 2, 3, 4, 8, 16, 1000, 1e-3, 0.25, -0.5];

/** a value of the wrong type, as a file may give one (the shape check drops it, or refuses a required one by name) */
function oddValue(r: Rand): unknown {
  return pick<unknown>(r, [null, true, false, "x", "", -1, 2.5, [], {}, [1, "a"], { a: 1 }, 1e9, 0, [0.5, 0.25, 1], "2.0"]);
}

/** a random document: buffers, views, accessors, meshes, materials, textures, images, nodes, cameras, lights, with a few corrupted fields */
function fuzzDocument(r: Rand): { b: Builder; doc: Record<string, unknown> } {
  const b = new Builder();
  // the binary: finite floats, small indices, bytes, and some garbage
  const blocks = int(r, 2, 6);
  for (let k = 0; k < blocks; k++) {
    const kind = int(r, 0, 4);
    if (kind === 0) b.bin.add(f32(Array.from({ length: int(r, 3, 40) }, () => pick(r, NUMBERS) * (1 + Math.floor(r() * 3)))));
    else if (kind === 1) b.bin.add(u16(Array.from({ length: int(r, 3, 40) }, () => int(r, 0, 12))));
    else if (kind === 2) b.bin.add(u32(Array.from({ length: int(r, 1, 12) }, () => int(r, 0, 20))));
    else if (kind === 3) b.bin.add(u8(Array.from({ length: int(r, 4, 48) }, () => int(r, 0, 255))));
    else b.bin.add(i16(Array.from({ length: int(r, 2, 20) }, () => int(r, -40, 40))));
  }
  const nViews = int(r, 1, 6);
  for (let k = 0; k < nViews; k++) {
    const extra: Record<string, unknown> = {};
    if (chance(r, 0.4)) extra.byteStride = pick(r, [4, 8, 12, 16, 24, 0, 2, 3, 1.5, -4]);
    if (chance(r, 0.1)) extra.byteOffset = int(r, 0, 400);
    const size = int(r, 4, 96);
    b.view(u8(Array.from({ length: size }, () => int(r, 0, 255))), extra);
  }
  const types = ["SCALAR", "VEC2", "VEC3", "VEC4", "MAT4"];
  const ctypes = [5120, 5121, 5122, 5123, 5125, 5126];
  const nAcc = int(r, 1, 7);
  for (let k = 0; k < nAcc; k++) {
    const view = chance(r, 0.9) ? int(r, 0, nViews + 1) : undefined;
    const extra: Record<string, unknown> = {};
    if (chance(r, 0.3)) extra.normalized = chance(r, 0.5);
    if (chance(r, 0.2)) extra.byteOffset = int(r, 0, 16);
    if (chance(r, 0.08)) extra.sparse = { count: int(r, 0, 3), indices: { bufferView: 0, componentType: pick(r, [5121, 5123, 5125]) }, values: { bufferView: 0 } };
    const count = chance(r, 0.97) ? int(r, 0, 9) : pick(r, [40, 2000000, 1.5, -1]);
    b.acc(view, chance(r, 0.93) ? pick(r, ctypes) : 9999, count, pick(r, types), extra);
  }
  const doc: Record<string, unknown> = {};
  const nodes = int(r, 1, 6);
  doc.nodes = Array.from({ length: nodes }, (_, i) => {
    const n: Record<string, unknown> = {};
    if (chance(r, 0.7)) n.mesh = int(r, 0, 2);
    if (chance(r, 0.25)) n.camera = int(r, 0, 1);
    if (chance(r, 0.4) && i + 1 < nodes) n.children = Array.from({ length: int(r, 1, 2) }, () => int(r, 0, nodes));
    if (chance(r, 0.2)) n.matrix = Array.from({ length: 16 }, (_, k) => (k % 5 === 0 ? 1 : pick(r, NUMBERS)));
    if (chance(r, 0.3)) n.translation = Array.from({ length: 3 }, () => pick(r, NUMBERS));
    if (chance(r, 0.3)) n.rotation = [0, 0, 0.7071068, 0.7071068];
    if (chance(r, 0.2)) n.scale = [pick(r, [1, 2, -1, 0.5]), 1, 1];
    if (chance(r, 0.15)) n.weights = [pick(r, NUMBERS)];
    if (chance(r, 0.2)) n.name = pick(r, ["Node", "", "Mesh", "Lamp", "Ünï ✓ 😀"]);
    if (chance(r, 0.15)) n.extras = pick<unknown>(r, [{ k: 1 }, "x", 3, [1, 2], null, true]);
    if (chance(r, 0.15)) n.extensions = { KHR_lights_punctual: { light: int(r, 0, 2) } };
    if (chance(r, 0.15)) n.extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: int(r, 0, nAcc) } } };
    return n;
  });
  doc.scenes = [{ nodes: Array.from({ length: int(r, 0, nodes) }, () => int(r, 0, nodes - 1)) }];
  doc.scene = 0;
  doc.meshes = Array.from({ length: int(r, 1, 3) }, () => ({
    name: pick(r, ["Mesh", "", "Body"]),
    weights: chance(r, 0.2) ? [0.5] : undefined,
    extras: chance(r, 0.2) ? { m: int(r, 0, 3) } : undefined,
    primitives: Array.from({ length: int(r, 1, 3) }, () => {
      const attributes: Record<string, number> = { POSITION: int(r, 0, nAcc) };
      if (chance(r, 0.4)) attributes.TEXCOORD_0 = int(r, 0, nAcc);
      if (chance(r, 0.3)) attributes.TEXCOORD_1 = int(r, 0, nAcc);
      if (chance(r, 0.3)) attributes.COLOR_0 = int(r, 0, nAcc);
      const p: Record<string, unknown> = { attributes };
      if (chance(r, 0.6)) p.indices = int(r, 0, nAcc);
      if (chance(r, 0.6)) p.mode = pick(r, [4, 4, 4, 0, 1, 2, 3, 5, 6, 7]);
      if (chance(r, 0.4)) p.material = int(r, 0, 2);
      if (chance(r, 0.2)) p.targets = [{ POSITION: int(r, 0, nAcc) }];
      if (chance(r, 0.05)) p.extensions = { KHR_draco_mesh_compression: {} };
      return p;
    }),
  }));
  doc.materials = Array.from({ length: int(r, 0, 3) }, () => {
    const m: Record<string, unknown> = {};
    if (chance(r, 0.4)) m.alphaMode = pick(r, ["OPAQUE", "MASK", "BLEND", "NOPE"]);
    if (chance(r, 0.3)) m.alphaCutoff = pick(r, [0.5, 0.2, 0.9, 0]);
    if (chance(r, 0.7)) {
      const pbr: Record<string, unknown> = {};
      if (chance(r, 0.7)) pbr.baseColorFactor = Array.from({ length: pick(r, [3, 4, 4]) }, () => pick(r, [0, 0.25, 0.5, 1, 0.3]));
      if (chance(r, 0.6)) pbr.baseColorTexture = { index: int(r, 0, 2), texCoord: pick(r, [0, 1]), extensions: chance(r, 0.4) ? { KHR_texture_transform: { offset: [0.1, 0.2], rotation: 0.3, scale: [2, 2], texCoord: 1 } } : undefined };
      m.pbrMetallicRoughness = pbr;
    } else if (chance(r, 0.3)) {
      m.extensions = { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [0.5, 0.5, 0.5, 0.5], diffuseTexture: { index: 0 } } };
    }
    return m;
  });
  doc.images = Array.from({ length: int(r, 0, 3) }, () =>
    pick<Record<string, unknown>>(r, [
      { uri: `data:image/png;base64,${PNG64}` },
      { uri: "data:image/jpeg;base64,AQID" },
      { uri: "data:image/png;base64,@@@" },
      { uri: "tex.png" },
      { uri: "elsewhere/other.webp" },
      { bufferView: int(r, 0, nViews + 1), mimeType: pick(r, ["image/png", "image/gif", "image/tga", ""]) },
      { uri: "data:;base64,AQ==", name: "Tiny" },
    ]),
  );
  doc.textures = Array.from({ length: int(r, 0, 3) }, () => ({ source: int(r, 0, 3), sampler: int(r, 0, 1), extensions: chance(r, 0.2) ? { EXT_texture_webp: { source: int(r, 0, 3) } } : undefined }));
  doc.samplers = [{ wrapS: pick(r, [10497, 33071, 33648, 9729]), wrapT: 10497 }];
  doc.cameras = Array.from({ length: int(r, 0, 2) }, () =>
    pick<Record<string, unknown>>(r, [
      { type: "perspective", perspective: { yfov: pick(r, [0.7, 0, 2.9, -1]), aspectRatio: 1.5, znear: 0.1 } },
      { type: "orthographic", orthographic: { xmag: 2, ymag: 1, znear: 0.01 } },
      { type: "nope" },
    ]),
  );
  doc.extensions = {
    KHR_lights_punctual: {
      lights: Array.from({ length: int(r, 0, 3) }, () => ({ type: pick(r, ["point", "spot", "directional", "area"]), color: [1, 0.5, 0.2], intensity: pick(r, [0, 5, 20, 1]), spot: { innerConeAngle: 0.1, outerConeAngle: 0.5 } })),
    },
  };
  if (chance(r, 0.2)) doc.extensionsRequired = [pick(r, ["KHR_materials_unlit", "EXT_mesh_gpu_instancing", "EXT_unknown"])];
  if (chance(r, 0.05)) doc.skins = [{ joints: [0] }];
  if (chance(r, 0.05)) doc.animations = [{ channels: [] }];
  if (chance(r, 0.04)) doc.asset = { version: pick(r, ["1.0", "2.0", "2.1", ""]) };
  // a few fields taken away or given the wrong type
  const corrupt = chance(r, 0.25);
  if (corrupt) {
    const slots: [Record<string, unknown> | unknown[], string | number][] = [];
    const walk = (o: unknown, depth: number): void => {
      if (depth > 4 || o === null || typeof o !== "object") return;
      for (const k of Object.keys(o as object)) {
        slots.push([o as Record<string, unknown>, k]);
        walk((o as Record<string, unknown>)[k], depth + 1);
      }
    };
    walk(doc, 0);
    for (let c = int(r, 1, 3); c > 0 && slots.length; c--) {
      const [o, k] = slots[Math.floor(r() * slots.length)];
      if (chance(r, 0.3)) delete (o as Record<string, unknown>)[k];
      else (o as Record<string, unknown>)[k] = oddValue(r);
    }
  }
  return { b, doc };
}

/** A made-up document in one of the forms, with the files a reader is given beside it (sometimes none). */
function fuzzMade(r: Rand): Made {
  const { b, doc } = fuzzDocument(r);
  const form = pick<Form>(r, ["glb", "gltf-data", "gltf-file"]);
  const extra = chance(r, 0.1) ? [{ uri: pick(r, ["geom.bin", "GEOM.BIN", "a%20b.bin"]), byteLength: 4 }] : [];
  return finish(b, doc, form, extra);
}

/** The made-up document cut short or with bytes changed (the same bytes on both sides, so they must still agree) */
function cut(r: Rand, bytes: Uint8Array): Uint8Array {
  return bytes.slice(0, int(r, 0, Math.max(0, bytes.length - 1)));
}
function changed(r: Rand, bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  for (let c = int(r, 1, 4); c > 0; c--) out[int(r, 0, out.length - 1)] = int(r, 0, 255);
  return out;
}

// ---- the sections -----------------------------------------------------------------------------------------------------------------

const t0 = performance.now();

console.log("\nthe texts built here");
for (const [name, make] of [
  ["textured quad (GLB)", () => texturedQuad(false)],
  ["textured quad (.gltf data: URI)", () => texturedQuad(true)],
  ["instances and symbols", () => instances("glb")],
  ["instances (.gltf beside)", () => instances("gltf-file")],
  ["lines and points, every mode", () => linesAndPoints("glb")],
  ["lights and cameras", () => lightsAndCameras("glb")],
  ["sparse and normalised", () => sparseAndNormalised("glb")],
  ["alpha modes and texture transform", () => alphaModes("gltf-data")],
  ["morph targets and extras", () => morphAndExtras("glb")],
  ["EXT_mesh_gpu_instancing", () => gpuInstancing("glb")],
] as [string, () => Made][]) {
  const m = make();
  compare(m.bytes, m.files, false, name);
  compare(m.bytes, m.files, true, `${name} (faces only)`);
  // the same texts cut and changed: each must read the same way
  const r = rng(name.length * 977);
  for (let k = 0; k < 40; k++) {
    compare(cut(r, m.bytes), m.files, chance(r, 0.5), `${name} cut`);
    compare(changed(r, m.bytes), m.files, chance(r, 0.5), `${name} changed`);
  }
}
check(mismatches === 0, `the texts built here read the same, ${compared} readings`);

console.log("\nrefusals and left-out primitives");
const before = mismatches;
for (const { name, made } of refusals()) compare(made.bytes, made.files, false, name);
for (const { name, made } of pictures()) compare(made.bytes, made.files, false, name);
check(mismatches === before, `refusals and pictures read the same (${refusals().length + pictures().length} texts)`);

console.log("\nmade-up documents");
const rounds = Number(process.env.GLTF_WASM_ROUNDS ?? 3000);
const fr = rng(20261209);
const beforeFuzz = mismatches;
for (let k = 0; k < rounds; k++) {
  const made = fuzzMade(fr);
  compare(made.bytes, made.files, chance(fr, 0.2), `made-up ${k}`);
  compare(cut(fr, made.bytes), made.files, false, `made-up ${k} cut`);
  compare(changed(fr, made.bytes), made.files, chance(fr, 0.3), `made-up ${k} changed`);
  if ((k + 1) % 1000 === 0) console.log(`     ${k + 1} documents, ${compared} readings, ${mismatches} mismatches`);
}
check(mismatches === beforeFuzz, `${rounds} made-up documents, each whole, cut and changed, read the same (${compared} readings)`);

console.log("\npublic samples");
const roots = [join(homedir(), "Desktop/openvwx-scratch/version-samples/gltf"), join(homedir(), "Desktop/openvwx-scratch/version-samples/glb")];
const dirCache = new Map<string, Map<string, Uint8Array>>();
/** the sibling files of a folder, by lower-case base name (the readers' `files`) */
function siblings(dir: string): Map<string, Uint8Array> {
  let m = dirCache.get(dir);
  if (!m) {
    m = new Map();
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isFile()) m.set(name.toLowerCase(), new Uint8Array(readFileSync(p)));
    }
    dirCache.set(dir, m);
  }
  return m;
}
function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(glb|gltf)$/i.test(name)) out.push(p);
  }
}
const samples: string[] = [];
for (const root of roots) {
  try {
    walk(root, samples);
  } catch {
    // a folder that is not there has no samples
  }
}
const beforeSamples = mismatches;
let sampleCount = 0;
for (const p of samples) {
  const dir = p.slice(0, p.lastIndexOf("/"));
  const bytes = new Uint8Array(readFileSync(p));
  const files = siblings(dir);
  compare(bytes, files, false, p);
  compare(bytes, files, true, `${p} (faces only)`);
  sampleCount++;
}
check(mismatches === beforeSamples, `${sampleCount} public samples read the same, each with its sibling files (${samples.length ? "found" : "none found"})`);

console.log("\nmeshopt decoders, on made-up streams");
const mr = rng(77);
const modes: MeshoptMode[] = ["ATTRIBUTES", "TRIANGLES", "INDICES"];
let decodeDiffs = 0;
let decodeRuns = 0;
let decodeFirst = "";
for (let k = 0; k < 1500; k++) {
  const len = int(mr, 0, 96);
  const src = u8(Array.from({ length: len }, () => int(mr, 0, 255)));
  // a real header for the first attribute streams: version 0xa0 then the rest random
  if (chance(mr, 0.5) && len > 0) src[0] = 0xa0 + pick(mr, [0, 1]);
  const mode = pick(mr, modes);
  const count = pick(mr, [0, 1, 3, 4, 6, 12, 1.5, -2]);
  const stride = pick(mr, [4, 8, 12, 16, 3, 0, 1.5]);
  const tsOut = run(() => decodeMeshoptTs(mode, count, stride, src));
  const rsOut = run(() => wasm.strict(1, [mode, count, stride, src]));
  decodeRuns++;
  if (differ(rsOut, tsOut)) {
    decodeDiffs++;
    if (!decodeFirst) decodeFirst = `meshopt ${mode} count ${count} stride ${stride}: ${differ(rsOut, tsOut)}`;
  }
  const eTs = run(() => decodeExponentialTs(src));
  const eRs = run(() => wasm.strict(2, [src]));
  decodeRuns++;
  if (differ(eRs, eTs)) {
    decodeDiffs++;
    if (!decodeFirst) decodeFirst = `exponential: ${differ(eRs, eTs)}`;
  }
  const octStride = pick(mr, [4, 8, 6]);
  const oTs = run(() => decodeOctahedralTs(src, octStride));
  const oRs = run(() => wasm.strict(3, [src, octStride]));
  decodeRuns++;
  if (differ(oRs, oTs)) {
    decodeDiffs++;
    if (!decodeFirst) decodeFirst = `octahedral stride ${octStride}: ${differ(oRs, oTs)}`;
  }
  const qTs = run(() => decodeQuaternionTs(src));
  const qRs = run(() => wasm.strict(4, [src]));
  decodeRuns++;
  if (differ(qRs, qTs)) {
    decodeDiffs++;
    if (!decodeFirst) decodeFirst = `quaternion: ${differ(qRs, qTs)}`;
  }
}
check(decodeDiffs === 0, `meshopt decoders read the same on made-up streams (${decodeRuns} readings)`);
if (decodeDiffs) console.log(`     the first meshopt difference: ${decodeFirst}`);
mismatches += decodeDiffs;

console.log("\nthe public samples, the made-up texts, and the 400,000-face mesh read the same");
console.log(`     the first difference, if any: ${firstDiff || "none"}`);

console.log("\na 400,000-face mesh, timed (each read alone)");
const side = 450;
const verts: number[] = [];
for (let y = 0; y <= side; y++) for (let x = 0; x <= side; x++) verts.push(x * 0.01, y * 0.01, Math.sin(x * 0.05) * Math.cos(y * 0.05) * 0.2);
const grid: number[] = [];
for (let y = 0; y < side; y++)
  for (let x = 0; x < side; x++) {
    const a = y * (side + 1) + x;
    const b2 = a + 1;
    const c = a + side + 1;
    grid.push(a, b2, c, b2, c + 1, c);
  }
const bigBuilder = new Builder();
const bigPos = bigBuilder.acc(bigBuilder.view(f32(verts)), 5126, (side + 1) * (side + 1), "VEC3");
const bigIdx = bigBuilder.acc(bigBuilder.view(u32(grid)), 5125, grid.length, "SCALAR");
const big = finish(bigBuilder, { meshes: [{ primitives: [{ attributes: { POSITION: bigPos }, indices: bigIdx }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0 }, "glb");
console.log(`     ${(grid.length / 3).toLocaleString("en")} faces, ${(big.bytes.length / 1e6).toFixed(1)} MB`);
let tsMs = 0;
let tsFaces = 0;
{
  const t = performance.now();
  const m = parseGltfTs(big.bytes);
  tsMs = performance.now() - t;
  tsFaces = m.parts.reduce((n, p) => n + faceCount(p), 0);
}
let rsMs = 0;
let rsFaces = 0;
let rsModel: unknown = null;
{
  const t = performance.now();
  rsModel = wasm.strict(0, [big.bytes, null, false]);
  rsMs = performance.now() - t;
  rsFaces = (rsModel as { parts: { starts: Uint32Array }[] }).parts.reduce((n, p) => n + faceCount(p), 0);
}
console.log(`     TypeScript ${tsMs.toFixed(0)} ms for ${tsFaces.toLocaleString("en")} faces; gltf.wasm ${rsMs.toFixed(0)} ms for ${rsFaces.toLocaleString("en")} faces`);
check(tsFaces === rsFaces && rsMs < tsMs, `the 400,000-face mesh: same faces, wasm faster (${rsMs.toFixed(0)} ms against ${tsMs.toFixed(0)} ms)`);
{
  const tsModel = parseGltfTs(big.bytes);
  const d = differ(rsModel, tsModel);
  check(!d, "the 400,000-face mesh's model is the same to the bit");
  if (d && !firstDiff) firstDiff = d;
}

console.log("\nrouting: index.ts with the module taken away gives read.ts's model");
await wasm.use(null);
check(!wasm.inUse(), "the module is taken away");
const routedOff = parseGltf(texturedQuad(false).bytes);
const plainOff = parseGltfTs(texturedQuad(false).bytes);
check(!differ(routedOff, plainOff), "index.ts's parseGltf is read.ts's once the module is gone");
const routedMesh = decodeMeshopt("ATTRIBUTES", 0, 4, new Uint8Array());
check(routedMesh.length === 0, "index.ts's decodeMeshopt answers once the module is gone");
const routedExp = decodeExponential(new Uint8Array(8));
const plainExp = decodeExponentialTs(new Uint8Array(8));
check(!differ(routedExp, plainExp), "index.ts's decodeExponential is meshopt.ts's once the module is gone");
const routedOct = decodeOctahedral(new Uint8Array(8), 4);
check(!differ(routedOct, decodeOctahedralTs(new Uint8Array(8), 4)), "index.ts's decodeOctahedral is meshopt.ts's once the module is gone");
const routedQuat = decodeQuaternion(new Uint8Array(16));
check(!differ(routedQuat, decodeQuaternionTs(new Uint8Array(16))), "index.ts's decodeQuaternion is meshopt.ts's once the module is gone");
check(NO_WASM !== undefined, "NO_WASM is exported by the format, as the routing needs");

console.log(`\n${compared.toLocaleString("en")} readings in ${((performance.now() - t0) / 1000).toFixed(1)} s, ${mismatches} mismatches`);
if (mismatches) console.log(`     the first difference: ${firstDiff}`);
console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exitCode = 1;
