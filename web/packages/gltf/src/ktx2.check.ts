// KTX2 pictures (ktx2.ts) on made-up files: a 4 x 4 UASTC picture of one colour, in a .glb and beside a .gltf, with a
// PNG fallback, broken, and with no transcoder. Run: npx tsx packages/gltf/src/ktx2.check.ts

import { encodePng } from "@rodeo.build/codecs";
import { readFileSync } from "node:fs";
import { makeGlb } from "./container.ts";
import { parseGltf, readGltf } from "./index.ts";

/** three.js's copy of the transcoder, as the editor serves it */
const basisFile = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../node_modules/three/examples/jsm/libs/basis/basis_transcoder.${name}`, import.meta.url)));
const basisFiles = async (): Promise<{ script: Uint8Array; wasm: Uint8Array }> => ({ script: basisFile("js"), wasm: basisFile("wasm") });

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok" : "FAIL"} ${what}`);
  if (!ok) failures++;
};

/** A 4 x 4 KTX2 of one UASTC block in its solid colour mode (mode 8: the code 0x17 in 5 bits, then R, G, B, A). */
function ktx2(r: number, g: number, b: number): Uint8Array {
  const out = new Uint8Array(80 + 24 + 44 + 16);
  const v = new DataView(out.buffer);
  out.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  // vkFormat, typeSize, width, height, depth, layers, faces, levels, supercompression; then the DFD's place
  [0, 1, 4, 4, 0, 0, 1, 1, 0, 104, 44].forEach((n, i) => v.setUint32(12 + 4 * i, n, true));
  [148, 16, 16].forEach((n, i) => v.setUint32(80 + 8 * i, n, true));
  // the data format descriptor: UASTC (166), BT.709, sRGB, 4 x 4 blocks of 16 bytes, one RGB sample
  [44, 0, 2 | (40 << 16), 166 | (1 << 8) | (2 << 16), 3 | (3 << 8), 16, 0, 127 << 16, 0, 0, 0xffffffff].forEach((n, i) => v.setUint32(104 + 4 * i, n >>> 0, true));
  let block = 0x17n;
  [r, g, b, 255].forEach((c, i) => (block |= BigInt(c) << BigInt(5 + 8 * i)));
  for (let i = 0; i < 16; i++) out[148 + i] = Number((block >> BigInt(8 * i)) & 255n);
  return out;
}

const red = ktx2(200, 40, 10);
const png = (r: number, g: number, b: number): Uint8Array => encodePng(4, 4, 3, new Uint8Array(Array.from({ length: 16 }, () => [r, g, b]).flat()));
const same = (a: Uint8Array | undefined, b: Uint8Array): boolean => !!a && a.length === b.length && a.every((x, i) => x === b[i]);

/** One textured triangle; its texture's KTX2 picture is in the binary, or in the file `uri` names. */
function model(picture: Uint8Array | null, uri?: string, fallback?: Uint8Array): Uint8Array {
  const corners = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const uvs = new Uint8Array(new Float32Array([0, 0, 1, 0, 0, 1]).buffer);
  const parts = [corners, uvs, picture ?? new Uint8Array(0), fallback ?? new Uint8Array(0)];
  let at = 0;
  const views = parts.map((p) => {
    const view = { buffer: 0, byteOffset: at, byteLength: p.length };
    at += (p.length + 3) & ~3;
    return view;
  });
  const images: object[] = [uri ? { uri, mimeType: "image/ktx2" } : { bufferView: 2, mimeType: "image/ktx2" }];
  if (fallback) images.push({ bufferView: 3, mimeType: "image/png" });
  const json = {
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_texture_basisu"],
    ...(fallback ? {} : { extensionsRequired: ["KHR_texture_basisu"] }),
    buffers: [{ byteLength: at }],
    bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
    ],
    images,
    textures: [{ ...(fallback ? { source: 1 } : {}), extensions: { KHR_texture_basisu: { source: 0 } } }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  return makeGlb(json, parts.map((p) => {
    const padded = new Uint8Array((p.length + 3) & ~3);
    padded.set(p);
    return padded;
  }));
}

// before the transcoder has been started: the model opens without the picture, and says so
const bare = parseGltf(model(red));
check(!bare.textures?.length && !!bare.warnings?.some((w) => w.includes("KTX2")), "without the transcoder: no picture, a warning");
const none = await readGltf(model(red), undefined, undefined, async () => {
  throw new Error("not served");
});
check(!none.textures?.length && none.parts.length === 1, "a transcoder that can't be got doesn't stop the model");

const inside = await readGltf(model(red), undefined, undefined, basisFiles);
check(inside.textures?.[0]?.mime === "image/png" && same(inside.textures[0].image, png(200, 40, 10)), "a KTX2 picture in the .glb opens as a PNG of its colour");
check(!inside.warnings?.length, `no warnings (${JSON.stringify(inside.warnings)})`);

const beside = await readGltf(model(null, "Red%20Tile.ktx2"), new Map([["red tile.ktx2", red]]), undefined, basisFiles);
check(same(beside.textures?.[0]?.image, png(200, 40, 10)), "a KTX2 picture in a file beside is read");

const both = await readGltf(model(red, undefined, png(1, 2, 3)), undefined, undefined, basisFiles);
check(same(both.textures?.[0]?.image, png(1, 2, 3)), "a texture with a PNG as well keeps the PNG");

const broken = await readGltf(model(new Uint8Array(40)), undefined, undefined, basisFiles);
check(!broken.textures?.length && !!broken.warnings?.some((w) => w.includes("KTX2")) && broken.parts.length === 1, "a KTX2 picture that can't be read: the model without it, a warning");

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
