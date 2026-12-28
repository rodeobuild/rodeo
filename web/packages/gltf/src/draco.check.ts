// Checks the two steps before a glTF is read: Draco geometry unpacked (draco.ts) and glTF 1.0 brought up to 2.0
// (gltf1.ts). Run from web/:
//   npx tsx packages/gltf/src/draco.check.ts </dev/null
// The files are made here, the Draco data with Google's own encoder (draco3d), each read beside its plain twin.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type Json, makeGlb } from "./container.ts";
import { parseGltf, readGltf, wasm } from "./index.ts";
import type { MeshModel } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const why = (f: () => unknown): string => {
  try {
    f();
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};
const f32 = (v: readonly number[]): Uint8Array => new Uint8Array(new Float32Array(v).buffer);
const u16 = (v: readonly number[]): Uint8Array => new Uint8Array(new Uint16Array(v).buffer);
const corners = (m: MeshModel): number[] => m.parts.flatMap((p) => [...p.xyz]);
const near = (a: readonly number[], b: readonly number[], by: number): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= by);
/** a model's triangles in one order, for the encoder is free to reorder them */
const sorted = (m: MeshModel): number[] => {
  const all = corners(m);
  const faces = Array.from({ length: all.length / 9 }, (_, i) => {
    const f = [0, 1, 2].map((k) => all.slice(9 * i + 3 * k, 9 * i + 3 * k + 3).map((v) => Math.round(v * 1000) / 1000 + 0));
    const first = f.map((c) => c.join()).sort()[0];
    while (f[0].join() !== first) f.push(f.shift()!);
    return f.flat();
  });
  return faces.sort((a, b) => (a.join() < b.join() ? -1 : 1)).flat();
};

// ---- a grid of 5 by 4 points, bent, with texture coordinates and colours ----

const W = 5;
const H = 4;
const points: number[] = [];
const uvs: number[] = [];
const colours: number[] = [];
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    points.push(x, y, (x * x) / 4);
    uvs.push(x / 4, y / 3);
    colours.push(x < 2 ? 1 : 0, 0, x < 2 ? 0 : 1);
  }
const triangles: number[] = [];
for (let y = 0; y + 1 < H; y++)
  for (let x = 0; x + 1 < W; x++) {
    const a = y * W + x;
    triangles.push(a, a + 1, a + W, a + 1, a + W + 1, a + W);
  }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const encoderModule: any = await createRequire(import.meta.url)("draco3d").createEncoderModule({});
function draco(): { bytes: Uint8Array; ids: Record<string, number> } {
  const m = encoderModule;
  const encoder = new m.Encoder();
  const builder = new m.MeshBuilder();
  const mesh = new m.Mesh();
  builder.AddFacesToMesh(mesh, triangles.length / 3, new Uint32Array(triangles));
  const ids = {
    POSITION: builder.AddFloatAttributeToMesh(mesh, m.POSITION, points.length / 3, 3, new Float32Array(points)),
    TEXCOORD_0: builder.AddFloatAttributeToMesh(mesh, m.TEX_COORD, uvs.length / 2, 2, new Float32Array(uvs)),
    COLOR_0: builder.AddFloatAttributeToMesh(mesh, m.COLOR, colours.length / 3, 3, new Float32Array(colours)),
  };
  encoder.SetAttributeQuantization(m.POSITION, 14);
  const out = new m.DracoInt8Array();
  const n = encoder.EncodeMeshToDracoBuffer(mesh, out);
  return { bytes: Uint8Array.from({ length: n }, (_, i) => out.GetValue(i) & 255), ids };
}
const packed = draco();

/** a PNG of one pixel */
const picture = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const gltfOf = (over: { compressed: boolean; required?: boolean }): { json: Json; bin: Uint8Array[] } => {
  const pad = (b: Uint8Array): Uint8Array => (b.length % 4 ? new Uint8Array([...b, ...new Uint8Array(4 - (b.length % 4))]) : b);
  const n = points.length / 3;
  const chunks = over.compressed ? [pad(packed.bytes)] : [f32(points), f32(uvs), f32(colours), u16(triangles)];
  const views: Json[] = [];
  let at = 0;
  for (const c of chunks) {
    views.push({ buffer: 0, byteOffset: at, byteLength: over.compressed ? packed.bytes.length : c.length });
    at += c.length;
  }
  const image = pad(picture);
  views.push({ buffer: 0, byteOffset: at, byteLength: picture.length });
  const place = (i: number): Json => (over.compressed ? {} : { bufferView: i });
  return {
    json: {
      asset: { version: "2.0" },
      ...(over.compressed ? { extensionsUsed: ["KHR_draco_mesh_compression"], ...(over.required ? { extensionsRequired: ["KHR_draco_mesh_compression"] } : {}) } : {}),
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, translation: [10, 0, 0] }],
      meshes: [{ name: "Grid", primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1, COLOR_0: 2 }, indices: 3, material: 0, ...(over.compressed ? { extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: packed.ids } } } : {}) }] }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      textures: [{ source: 0 }],
      images: [{ bufferView: views.length - 1, mimeType: "image/png" }],
      accessors: [
        { ...place(0), componentType: 5126, count: n, type: "VEC3" },
        { ...place(1), componentType: 5126, count: n, type: "VEC2" },
        { ...place(2), componentType: 5126, count: n, type: "VEC3" },
        { ...place(3), componentType: 5123, count: triangles.length, type: "SCALAR" },
      ],
      bufferViews: views,
      buffers: [{ byteLength: at + image.length }],
    },
    bin: [...chunks, image],
  };
};
const plain = gltfOf({ compressed: false });
const pressed = gltfOf({ compressed: true, required: true });

for (const inWasm of [false, true]) {
  if (inWasm) await wasm.use(readFileSync(new URL("../gltf.wasm", import.meta.url)));
  const how = inWasm ? "in gltf.wasm" : "in TypeScript";
  if (!inWasm) check(/KHR_draco/.test(why(() => parseGltf(makeGlb(pressed.json, pressed.bin)))), "before the decoder is started a required Draco file is refused by name");

  const truth = parseGltf(makeGlb(plain.json, plain.bin));
  const got = await readGltf(makeGlb(pressed.json, pressed.bin));
  check(truth.parts.length > 0 && near(sorted(got), sorted(truth), 2e-3), `Draco .glb: the plain file's triangles (${how})`);
  check(got.textures?.length === 1 && got.textures[0].image.length === picture.length && got.parts.every((p) => (p.uvs?.length ?? 0) > 0), `Draco .glb: its picture and texture coordinates (${how})`);
  check(got.parts.length === truth.parts.length && JSON.stringify(got.skipped) === JSON.stringify(truth.skipped), `Draco .glb: ${got.parts.length} parts by vertex colour, nothing left out (${how})`);

  // a .gltf with its buffer beside it: the unpacked bytes go in a buffer before that one
  const bin = new Uint8Array(pressed.json.buffers[0].byteLength);
  pressed.bin.reduce((at, b) => (bin.set(b, at), at + b.length), 0);
  const text = new TextEncoder().encode(JSON.stringify({ ...pressed.json, buffers: [{ ...pressed.json.buffers[0], uri: "grid%20data.bin" }] }));
  const beside = await readGltf(text, new Map([["grid data.bin", bin]]));
  check(near(sorted(beside), sorted(truth), 2e-3) && beside.textures?.length === 1, `Draco .gltf with its .bin beside it (${how})`);

  // one primitive's data is damaged: it is counted and the other drawn
  const two = structuredClone(pressed.json);
  two.meshes[0].primitives.push(structuredClone(two.meshes[0].primitives[0]));
  two.bufferViews.push({ ...two.bufferViews[0], byteLength: 40 });
  two.meshes[0].primitives[1].extensions.KHR_draco_mesh_compression.bufferView = two.bufferViews.length - 1;
  const damaged = await readGltf(makeGlb(two, pressed.bin));
  check(near(sorted(damaged), sorted(truth), 2e-3) && damaged.skipped["compressed primitive (KHR_draco_mesh_compression)"] === 1, `damaged Draco data is left out and counted (${how})`);

  // ---- glTF 1.0 ----

  /** the grid as 1.0 has it: interleaved positions and coordinates, two meshes on one node, a technique's material */
  const both = new Float32Array(points.length + uvs.length);
  for (let i = 0; i < points.length / 3; i++) both.set([...points.slice(3 * i, 3 * i + 3), ...uvs.slice(2 * i, 2 * i + 2)], 5 * i);
  const index = u16(triangles);
  const image = picture;
  const body = new Uint8Array(both.byteLength + index.length + image.length);
  body.set(new Uint8Array(both.buffer), 0);
  body.set(index, both.byteLength);
  body.set(image, both.byteLength + index.length);
  const old: Json = {
    asset: { version: "1.0" },
    scene: "main",
    scenes: { main: { nodes: ["root"] } },
    nodes: { root: { children: ["grid"], translation: [10, 0, 0] }, grid: { meshes: ["plain", "red"], name: "Grid" } },
    meshes: {
      plain: { primitives: [{ attributes: { POSITION: "at", TEXCOORD_0: "uv" }, indices: "corners", material: "pic" }] },
      red: { name: "Red", primitives: [{ attributes: { POSITION: "at" }, indices: "corners", material: "paint" }] },
    },
    materials: {
      pic: { technique: "t", values: { diffuse: "texture" } },
      paint: { name: "Paint", extensions: { KHR_materials_common: { technique: "PHONG", values: { diffuse: [0.8, 0.2, 0, 1] } } } },
    },
    techniques: { t: { parameters: {}, states: { enable: [2884] } } },
    textures: { texture: { source: "image", sampler: "s" } },
    samplers: { s: { wrapS: 10497, wrapT: 10497 } },
    images: { image: { uri: "data:,", extensions: { KHR_binary_glTF: { bufferView: "imageView", mimeType: "image/png" } } } },
    accessors: {
      at: { bufferView: "vertices", byteOffset: 0, byteStride: 20, componentType: 5126, count: points.length / 3, type: "VEC3" },
      uv: { bufferView: "vertices", byteOffset: 12, byteStride: 20, componentType: 5126, count: points.length / 3, type: "VEC2" },
      corners: { bufferView: "corners", byteOffset: 0, byteStride: 0, componentType: 5123, count: triangles.length, type: "SCALAR" },
    },
    bufferViews: { vertices: { buffer: "binary_glTF", byteOffset: 0, byteLength: both.byteLength }, corners: { buffer: "binary_glTF", byteOffset: both.byteLength, byteLength: index.length }, imageView: { buffer: "binary_glTF", byteOffset: both.byteLength + index.length, byteLength: image.length } },
    buffers: { binary_glTF: { byteLength: body.length, uri: "data:," } },
  };
  const json = new TextEncoder().encode(JSON.stringify(old));
  const glb1 = new Uint8Array(20 + json.length + body.length);
  const v = new DataView(glb1.buffer);
  [0x46546c67, 1, glb1.length, json.length, 0].forEach((w, i) => v.setUint32(4 * i, w, true));
  glb1.set(json, 20);
  glb1.set(body, 20 + json.length);
  const one = parseGltf(glb1);
  const grid = parseGltf(makeGlb({ ...plain.json, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 3 }] }] }, plain.bin));
  check(one.parts.length === 2 && one.parts.every((p) => near([...p.xyz], [...grid.parts[0].xyz], 1e-6)), `glTF 1.0 .glb: both of a node's meshes, read at the accessor's stride (${how})`);
  const red = one.parts.find((p) => p.color);
  check(red !== undefined && near([red.color!.r, red.color!.g, red.color!.b], [0.8, 0.2, 0], 1e-6), `glTF 1.0: a colour is the one the file shows (${how})`);
  check(one.textures?.length === 1 && one.textures[0].image.length === picture.length && one.parts.some((p) => p.uvs), `glTF 1.0: a picture in the body, with its coordinates (${how})`);

  // the same as a .gltf with its bytes beside it, a node that holds itself, and one missing
  const loose = structuredClone(old);
  loose.buffers = { data: { byteLength: body.length, uri: "old.bin" } };
  for (const view of Object.values(loose.bufferViews) as Json[]) view.buffer = "data";
  loose.nodes.grid.children = ["root", "nowhere"];
  const text1 = parseGltf(new TextEncoder().encode(JSON.stringify(loose)), new Map([["old.bin", body]]));
  check(text1.parts.length >= 2 && near([...text1.parts[0].xyz], [...grid.parts[0].xyz], 1e-6), `glTF 1.0 .gltf with its .bin, whose nodes go round (${how})`);
}

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
