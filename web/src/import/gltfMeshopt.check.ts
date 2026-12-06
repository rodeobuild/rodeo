// Checks the meshopt decoder (glbMeshopt.ts) and the glTF reader's use of it. Run from web/:
//   npx tsx src/import/gltfMeshopt.check.ts
//   GLTF_MESHOPT_SAMPLES=/path/to/folder npx tsx src/import/gltfMeshopt.check.ts   (also walks the public files)
// Built in code, with no files needed: an encoder in this file writes vertex streams (versions 0 and 1, every
// channel: bytes, 16-bit deltas, rotated 32-bit xor; literal, zero and 1, 2, 4 and 8-bit groups with escapes;
// several blocks) and index sequences, and the decoder must read each back exactly. Then three real streams
// from public files (ForgeAX's meshopt-triangle, Cesium's gltfpack fallback sample and the Ponko seed meshopt
// file), embedded as base64: their decoded views must equal the file's own uncompressed fallback, or the
// file's own expected geometry. With GLTF_MESHOPT_SAMPLES set, every .gltf and .glb in that folder (and its
// subfolders) is read: an external .bin is inlined for the walk, and every view with a fallback is compared.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { decodeExponential, decodeMeshopt, type MeshoptMode } from "./glbMeshopt.ts";
import { parseGltf, type MeshFile } from "./mesh.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** Whether `f` throws at all. */
function throws(f: () => unknown): boolean {
  try {
    f();
    return false;
  } catch {
    return true;
  }
}

// ---- a small seeded random source, so the built streams are the same every run ---------------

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

// ---- the encoder: the reference's bit packing, written out for the test streams -----------------

const reverse8 = (b: number): number => {
  let r = 0;
  for (let i = 0; i < 8; i++) r |= ((b >> i) & 1) << (7 - i);
  return r;
};

/** One group of 16 values at a width of 0, 1, 2, 4 or 8 bits: packed bytes first, then the escapes (values at or over the sentinel). */
function encodeGroup(values: number[], width: number, out: number[]): void {
  if (width === 0) {
    if (values.some((v) => v !== 0)) throw new Error("a zero-width group holds a value");
    return;
  }
  if (width === 8) {
    out.push(...values);
    return;
  }
  const per = 8 / width;
  const sentinel = (1 << width) - 1;
  for (let r = 0; r < 16 / per; r++) {
    let byte = 0;
    for (let s = 0; s < per; s++) {
      const v = values[r * per + s];
      byte = (byte << width) | (v >= sentinel ? sentinel : v);
    }
    out.push(width === 1 ? reverse8(byte & 0xff) : byte & 0xff);
  }
  for (const v of values) if (v >= sentinel) out.push(v);
}

/** One byte plane: its groups with a 2-bit selector each (choosing among `widths`), then the groups. */
function encodePlane(values: number[], widths: readonly number[], pick: () => number, out: number[]): void {
  const groups = Math.ceil(values.length / 16);
  const padded = [...values, ...new Array(groups * 16 - values.length).fill(0)];
  const header = new Array<number>((groups + 3) >> 2).fill(0);
  const body: number[] = [];
  for (let g = 0; g < groups; g++) {
    const chunk = padded.slice(g * 16, g * 16 + 16);
    const allowed = [0, 1, 2, 3].filter((s) => widths[s] !== 0 || chunk.every((v) => v === 0));
    const s = allowed[Math.floor(pick() * allowed.length)];
    header[g >> 2] |= s << ((g & 3) * 2);
    encodeGroup(chunk, widths[s], body);
  }
  out.push(...header, ...body);
}

const zig8 = (d: number): number => {
  const s = (d << 24) >> 24;
  return ((s << 1) ^ (s >> 7)) & 0xff;
};
const zig16 = (d: number): number => {
  const s = (d << 16) >> 16;
  return ((s << 1) ^ (s >> 15)) & 0xffff;
};
const rotl = (v: number, r: number): number => (r === 0 ? v >>> 0 : ((v << r) | (v >>> (32 - r))) >>> 0);

/**
 * A vertex stream of `count` vertices, `stride` bytes each, in the given version. `channel[g]` is the byte each group of
 * four bytes takes (version 1 only): 0 bytes, 1 16-bit values, or 2 rotated 32-bit xor with the rotation in the top nibble.
 */
function encodeVertices(vertices: Uint8Array, count: number, stride: number, version: 0 | 1, channel: number[], seed: number): Uint8Array {
  const pick = rng(seed);
  const out: number[] = [version === 1 ? 0xa1 : 0xa0];
  const block = Math.min(256, Math.floor(8192 / stride) & ~15);
  const value = (i: number, k: number): number => (i < 0 ? 0 : vertices[i * stride + k]);
  const groups = stride / 4;
  for (let at = 0; at < count; at += block) {
    const n = Math.min(block, count - at);
    // each group's four byte planes: the n values to store for each of the group's bytes
    const planes: number[][][] = [];
    for (let g = 0; g < groups; g++) {
      const k = g * 4;
      const kind = version === 0 ? 0 : channel[g] & 3;
      const p: number[][] = [[], [], [], []];
      for (let i = at; i < at + n; i++) {
        if (kind === 0) {
          for (let j = 0; j < 4; j++) p[j].push(zig8((value(i, k + j) - value(i - 1, k + j)) & 0xff));
        } else if (kind === 1) {
          for (let e = 0; e < 2; e++) {
            const cur = value(i, k + 2 * e) | (value(i, k + 2 * e + 1) << 8);
            const prev = value(i - 1, k + 2 * e) | (value(i - 1, k + 2 * e + 1) << 8);
            const z = zig16((cur - prev) & 0xffff);
            p[2 * e].push(z & 0xff);
            p[2 * e + 1].push(z >> 8);
          }
        } else {
          const word = (ii: number): number => (value(ii, k) | (value(ii, k + 1) << 8) | (value(ii, k + 2) << 16) | (value(ii, k + 3) << 24)) >>> 0;
          const x = (word(i) ^ word(i - 1)) >>> 0;
          const rot = (32 - (channel[g] >> 4)) & 31;
          const z = rotl(x, (32 - rot) & 31);
          for (let j = 0; j < 4; j++) p[j].push((z >>> (8 * j)) & 0xff);
        }
      }
      planes.push(p);
    }
    // version 1: the block's control bytes (one per group, a 2-bit control per byte plane) come first, then the planes
    const controls: number[] = new Array<number>(groups).fill(0);
    const rest: number[] = [];
    for (let g = 0; g < groups; g++) {
      for (let j = 0; j < 4; j++) {
        const plane = planes[g][j];
        if (version === 0) {
          encodePlane(plane, [0, 2, 4, 8], pick, rest);
          continue;
        }
        // control 2 (zero) only for an all-zero plane; 3 (literal) any; 0 and 1 choose their widths
        const zero = plane.every((v) => v === 0);
        const choices = zero ? [0, 1, 2, 3] : [0, 1, 3];
        const ctrl = choices[Math.floor(pick() * choices.length)];
        controls[g] |= ctrl << (2 * j);
        if (ctrl === 3) rest.push(...plane);
        else if (ctrl !== 2) encodePlane(plane, [0, 1, 2, 4, 8].slice(ctrl, ctrl + 4), pick, rest);
      }
    }
    if (version === 1) out.push(...controls);
    out.push(...rest);
  }
  // the tail: padding, the initial last vertex (zeros), then for version 1 the channel of each group
  const tailSize = stride + (version === 1 ? groups : 0);
  const tailPad = Math.max(tailSize, version === 1 ? 24 : 32);
  for (let i = 0; i < tailPad - tailSize; i++) out.push(0);
  for (let i = 0; i < stride; i++) out.push(0);
  if (version === 1) for (let g = 0; g < groups; g++) out.push(channel[g]);
  return Uint8Array.from(out);
}

/** An index sequence: each index a zigzag delta from the last index of one of two bases, chosen by the low bit. */
function encodeSequence(indices: number[], version: 0 | 1, seed: number): Uint8Array {
  const pick = rng(seed);
  const out: number[] = [0xd0 | version];
  const last = [0, 0];
  for (const idx of indices) {
    const base = pick() < 0.5 ? 0 : 1;
    const d = (idx - last[base]) | 0;
    const z = ((d << 1) ^ (d >> 31)) >>> 0;
    let v = z * 2 + base;
    do {
      out.push((v & 127) | (v > 127 ? 128 : 0));
      v = Math.floor(v / 128);
    } while (v);
    last[base] = idx;
  }
  out.push(0, 0, 0, 0);
  return Uint8Array.from(out);
}

const b64 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, "base64"));
const DATA = (s: string): string => `data:application/octet-stream;base64,${s}`;

// ---- the fixtures: public files, as base64 (see the walk for the files themselves) -------------

/** ForgeAX meshopt-triangle.gltf: its one buffer (242 bytes) */
const TRI_DOC_BIN = "oAAAATwAAAD//wE8AAAAfn0AAAEMAAAA/wEMAAAAfgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAP6AAAAE8AAAA//8BPAAAAH59AAABDAAAAP8BDAAAAH4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAgD/h8AB2h1ZneKmGZYlomAFpAAA=";
/** Ponko meshopt.gltf: its compressed buffer (96 bytes) */
const MESH_DOC_BIN = "oe7uqgBAPwACAAAAQAAABAAAAAAAAAAAAAAAAPIAAADyAAAA8gAAAKGqAAAAAAAAAAAAAAAAAAAAAAAAAAAAfwAAAADh8AB2h1ZneKmGZYlomAFpAAAAANEACAIAAAAA";
/** Cesium gltf-pipeline meshopt-fallback: the first 265 bytes of its compressed buffer (a vertex view), the same view uncompressed, the triangle view's 78 bytes and their 360 uncompressed bytes */
const VERT_STREAM = "oFUABAAIEmG/wPy1tvvMPgf//Pv9/Pv8RbX+8AAAAP38fQAMAAx+fQB+AH1+fQB+XQcNDgggAB8HACgAACYHHR8gHggHFg0l8AAAACYHVRISEhIAQIP//fxFtfyzzjxs/Pv9/EZF/MAAAAD7dTMzMzN+fX59fn1+fQDA8/9+XSAmBxYNBx0nACgmAAcdHxUWIB4dJwDwAAAAKB9VCAAEAISEPG/7/vz7//PH4/z7/ba1/kZF+/z8MAAAAPt1DAAMAH1+zMz8/31+fX4fCCUeHScIBygmDg0lHxUWIB4IBx0AJzAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/z8AAA==";
const VERT_EXPECT = "AAAAAP8/AAAAAP8//z8AAAAA/z8AAAAAAAAAAAAAAAAAAAAAAAAAAAAA/z8AAAAA/z//PwAAAAD/PwAAAAAAAP8/AAAAAAAA/z//PwAAAAD/P/8//z8AAP8/AAD/PwAA/z8AAP8/AAD/P/8//z8AAAAA/z//PwAAAAAAAP8/AAAAAAAAAAAAAP8/AAAAAAAA/z8AAP8/AAAAAAAA/z8AAP8//z8AAAAAAAD/PwAAAAAAAP8//z8AAP8//z//PwAAABAAEP8vAAB+DAAggTMAACMFACAAIAAAfgyBMwAgAAAAEP8v/y8AAAAg3DoAIAAAACCBM34MAAAAEP8vABAAAH4MACB+DAAAfgx+DAAgAAAAIH4MgTMAAAAgACDcOgAAACCBM4EzAACBM4EzACAAAP8v/y8AEAAAACAAICMFAAAAEAAQABAAAAAgIwUAIAAA/y8AEP8vAACBMwAggTMAAP8v/y//LwAA3DoAIAAgAACBM34MACAAAAAgfgx+DAAAgTMAIH4MAAD/LwAQABAAAA==";
const TRI_STREAM = "4fAA8ADwAPAA8ADwAP4QEAAAAAUQEiAJEAkQBxAHEAAIEAcQBxAHEAcQBxAHEBIAFAUAFwgAGgsDABMiEwAAdodWZ3iphmWJaJgBaQAA";
const TRI_EXPECT = "AAABAAIAAAACAAMABAAFAAYABAAGAAcACAAJAAoACAAKAAsADAANAA4ADAAOAA8AEAARABIAEAASABMAFAAVABYAFAAWABcAAAABAAIAAQADAAIAAQAEAAMABQADAAQABgADAAUABgAHAAMAAgADAAcAAgAHAAgACAAHAAYACQACAAgAAAACAAkACQAKAAAACgABAAAACgALAAEACwAEAAEACwAMAAQABQAEAAwADQAFAAwADgAFAA0ADgAGAAUADwAGAA4ACAAGAA8AEAAIAA8ACQAIABAAEAARAAkACQARAAoAEQASAAoAEgALAAoAEgATAAsAEwAMAAsAEwAUAAwADQAMABQAFQANABQAFQAUABMAFgAVABMAFgATABIAEQAWABIAFwAWABEAEAAXABEAEAAPABcAFwAPABgADwAOABgAGAAOAA0AGAANABUAGQAYABUAGQAVABYAFwAYABkAFwAZABYA";

// ---- built streams: a random walk of vertices, in several versions and channels ---------------

function walk(count: number, stride: number, seed: number): Uint8Array {
  const pick = rng(seed);
  const out = new Uint8Array(count * stride);
  let v = new Array<number>(stride).fill(0);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < stride; k++) {
      // mostly small steps, sometimes a jump, so every group width and escape occurs
      const r = pick();
      v[k] = (v[k] + (r < 0.6 ? Math.floor(pick() * 5) - 2 : r < 0.9 ? Math.floor(pick() * 60) - 30 : Math.floor(pick() * 256))) & 0xff;
      out[i * stride + k] = v[k];
    }
  }
  return out;
}

{
  // version 0: byte deltas only, literal selectors, two blocks (300 vertices, 256 to a block)
  const verts = walk(300, 12, 1);
  const stream = encodeVertices(verts, 300, 12, 0, [], 2);
  const back = decodeMeshopt("ATTRIBUTES", 300, 12, stream);
  check(back.length === verts.length && back.every((b, i) => b === verts[i]), `a version 0 vertex stream of 300 x 12 bytes (two blocks) reads back exactly (${stream.length} bytes)`);
}

{
  // version 1, stride 8: group 0 bytes, group 1 16-bit, and the rotated-float channel with rotation 0 and one turned
  const verts = walk(300, 8, 3);
  const channel = [0, 1];
  const stream = encodeVertices(verts, 300, 8, 1, channel, 4);
  const back = decodeMeshopt("ATTRIBUTES", 300, 8, stream);
  check(back.length === verts.length && back.every((b, i) => b === verts[i]), `a version 1 stream of 300 x 8 bytes with byte and 16-bit channels reads back exactly`);
}

{
  // version 1, stride 16: four groups, each on its own channel (bytes, 16-bit, rotated 32-bit with a turn, rotated 32-bit with none)
  const verts = walk(120, 16, 5);
  const channel = [0, 1, 2 | (((32 - 17) & 31) << 4), 2];
  const stream = encodeVertices(verts, 120, 16, 1, channel, 6);
  const back = decodeMeshopt("ATTRIBUTES", 120, 16, stream);
  check(back.length === verts.length && back.every((b, i) => b === verts[i]), "a version 1 stream of 120 x 16 bytes with all four channels (one rotated) reads back exactly");
}

{
  // version 1 with a block of exactly 16 vertices and a short last block: the groups are padded and the padding is dropped
  const verts = walk(21, 4, 7);
  const stream = encodeVertices(verts, 21, 4, 1, [1], 8);
  const back = decodeMeshopt("ATTRIBUTES", 21, 4, stream);
  check(back.length === verts.length && back.every((b, i) => b === verts[i]), "a short last block (21 vertices, padded to 32 in its groups) reads back exactly");
}

{
  const indices = Array.from({ length: 500 }, (_, i) => (i * 7) % 300 + (i % 3));
  const a = decodeMeshopt("INDICES", indices.length, 4, encodeSequence(indices, 1, 9));
  const u = new Uint32Array(a.buffer, a.byteOffset, indices.length);
  check(indices.every((v, i) => u[i] === v), "an index sequence of 500 indices (version 1, both bases) reads back exactly");
  const small = indices.map((v) => v & 0xffff);
  const b = decodeMeshopt("INDICES", small.length, 2, encodeSequence(small, 0, 10));
  const w = new Uint16Array(b.buffer, b.byteOffset, small.length);
  check(small.every((v, i) => w[i] === v), "the same kind of sequence in version 0, read as 16-bit indices");
}

{
  // corruption: a cut-off stream and a stream that is not vertices are refused with a message, not read as zeros
  const verts = walk(40, 8, 11);
  const stream = encodeVertices(verts, 40, 8, 1, [0, 0], 12);
  check(throwsWith(() => decodeMeshopt("ATTRIBUTES", 40, 8, stream.slice(0, 20)), "cut short"), "a vertex stream cut off in its first block is refused, not read as zeros");
  const bad = stream.slice();
  bad[0] = 0x55;
  check(throwsWith(() => decodeMeshopt("ATTRIBUTES", 40, 8, bad), "not a meshopt vertex stream"), "a stream with the wrong header is refused");
  check(throws(() => decodeMeshopt("ATTRIBUTES", 40, 8, stream.slice(0, stream.length - 1))), "a vertex stream one byte short is refused, not read");
}

// ---- real streams from public files --------------------------------------------------------------

/** ForgeAX's meshopt-triangle: a triangle whose five views are meshopt-compressed and whose file carries no fallback. */
{
  const bin = b64(TRI_DOC_BIN);
  const view = (offset: number, length: number, stride: number, count: number, mode: MeshoptMode): unknown => ({
    buffer: 0,
    byteLength: 0,
    extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: offset, byteLength: length, byteStride: stride, count, mode } },
  });
  const doc = {
    asset: { version: "2.0" },
    extensionsUsed: ["EXT_meshopt_compression"],
    extensionsRequired: ["EXT_meshopt_compression"],
    buffers: [{ byteLength: bin.length, uri: DATA(TRI_DOC_BIN) }],
    bufferViews: [view(0, 67, 12, 3, "ATTRIBUTES"), view(67, 45, 12, 3, "ATTRIBUTES"), view(112, 63, 8, 3, "ATTRIBUTES"), view(175, 49, 16, 3, "ATTRIBUTES"), view(224, 18, 2, 3, "TRIANGLES")],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: 3, type: "VEC2" },
      { bufferView: 3, componentType: 5126, count: 3, type: "VEC4" },
      { bufferView: 4, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TANGENT: 3 }, indices: 4 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  const f: MeshFile = parseGltf(new TextEncoder().encode(JSON.stringify(doc)));
  const p = f.parts[0];
  const corner = (face: number[], i: number): number[] => face.slice(3 * i, 3 * i + 3);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  check(f.parts.length === 1 && p.faces.length === 1, `meshopt-triangle: one part with one face (${f.parts.length} parts)`);
  const f0 = p.faces[0] ?? [];
  check(near(corner(f0, 0)[0], 0) && near(corner(f0, 1)[0], 1) && near(corner(f0, 2)[1], 1), `meshopt-triangle: positions (0,0,0) (1,0,0) (0,1,0) come back: ${f0.map((x) => x.toFixed(2)).join(",")}`);
}

/** The Ponko seed meshopt.gltf: EXPONENTIAL positions, an octahedral normal set left out, triangle and sequence indices, and a fallback placeholder buffer. */
{
  const bin = b64(MESH_DOC_BIN);
  const doc = {
    asset: { version: "2.0" },
    extensionsUsed: ["EXT_meshopt_compression", "KHR_mesh_quantization"],
    extensionsRequired: ["EXT_meshopt_compression", "KHR_mesh_quantization"],
    buffers: [{ byteLength: 68, extensions: { EXT_meshopt_compression: { fallback: true } } }, { byteLength: bin.length, uri: DATA(MESH_DOC_BIN) }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, byteStride: 12, extensions: { EXT_meshopt_compression: { buffer: 1, byteOffset: 0, byteLength: 40, byteStride: 12, count: 3, filter: "EXPONENTIAL", mode: "ATTRIBUTES" } } },
      { buffer: 0, byteOffset: 36, byteLength: 12, byteStride: 4, extensions: { EXT_meshopt_compression: { buffer: 1, byteOffset: 40, byteLength: 26, byteStride: 4, count: 3, filter: "OCTAHEDRAL", mode: "ATTRIBUTES" } } },
      { buffer: 0, byteOffset: 48, byteLength: 12, extensions: { EXT_meshopt_compression: { buffer: 1, byteOffset: 68, byteLength: 18, byteStride: 4, count: 3, filter: "NONE", mode: "TRIANGLES" } } },
      { buffer: 0, byteOffset: 60, byteLength: 6, extensions: { EXT_meshopt_compression: { buffer: 1, byteOffset: 88, byteLength: 8, byteStride: 2, count: 3, filter: "NONE", mode: "INDICES" } } },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 2, 0] },
      { bufferView: 1, componentType: 5120, count: 3, normalized: true, type: "VEC3" },
      { bufferView: 2, componentType: 5125, count: 3, type: "SCALAR" },
      { bufferView: 3, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { NORMAL: 1, POSITION: 0 }, indices: 2 }, { attributes: { NORMAL: 1, POSITION: 0 }, indices: 3 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  const f = parseGltf(new TextEncoder().encode(JSON.stringify(doc)));
  const faces = f.parts.flatMap((p) => p.faces);
  check(f.parts.length === 1 && faces.length === 2, `meshopt.gltf: its two primitives make one part of two faces (${f.parts.length} parts, ${faces.length} faces)`);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  const first = faces[0] ?? [];
  check(near(first[3], 1) && near(first[7], 2) && near(first[0], 0) && near(first[1], 0), `meshopt.gltf: the EXPONENTIAL positions decode to the file's bounds: (0,0,0) (1,0,0) (0,2,0) => ${first.map((x) => x.toFixed(1)).join(",")}`);
  const second = faces[1] ?? [];
  // the sequence's indices are 0, 2, 1: the corners (0,0,0), (0,2,0), (1,0,0)
  check(near(second[0], 0) && near(second[1], 0) && near(second[4], 2) && near(second[6], 1) && near(second[7], 0), `meshopt.gltf: the index-sequence primitive's face is (0,0,0) (0,2,0) (1,0,0): ${second.map((x) => x.toFixed(1)).join(",")}`);
}

// ---- the fallback samples from gltfpack (Cesium gltf-pipeline's meshopt-fallback files) -------------

{
  const stream = b64(VERT_STREAM);
  const expect = b64(VERT_EXPECT);
  const got = decodeMeshopt("ATTRIBUTES", 50, 8, stream);
  check(got.length === expect.length && got.every((b, i) => b === expect[i]), "gltfpack's vertex view (50 x 8 bytes, version 1 stream) decodes byte for byte to its uncompressed fallback");
  const tri = decodeMeshopt("TRIANGLES", 180, 2, b64(TRI_STREAM));
  const want = b64(TRI_EXPECT);
  const triangles = (u: Uint8Array): string[] => {
    const v = new Uint16Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength));
    const out: string[] = [];
    for (let t = 0; t < v.length; t += 3) {
      const c = [v[t], v[t + 1], v[t + 2]];
      // a triangle starts at any of its corners: compare each as the smallest of its rotations
      out.push([0, 1, 2].map((s) => [c[s], c[(s + 1) % 3], c[(s + 2) % 3]].join(",")).sort()[0]);
    }
    return out.sort();
  };
  check(triangles(tri).join("|") === triangles(want).join("|"), "gltfpack's triangle view (60 triangles, version 1 index codec) has the fallback's triangles, each turned to its own first corner");
}

// ---- the public files walk (GLTF_MESHOPT_SAMPLES) ---------------------------------------------------

const folder = process.env.GLTF_MESHOPT_SAMPLES;
if (folder) {
  console.log("");
  console.log("file | parts | faces | skipped | warnings | fallback check | note");
  const files: string[] = [];
  const walkDir = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walkDir(path);
      else if (/\.(glb|gltf)$/i.test(name)) files.push(path);
    }
  };
  walkDir(folder);
  for (const path of files) {
    const name = path.slice(folder.length + 1);
    try {
      let bytes = new Uint8Array(readFileSync(path));
      let json: { buffers?: { uri?: string; byteLength: number; extensions?: unknown }[]; bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; extensions?: Record<string, unknown> }[] } | null = null;
      const isGlb = bytes.length >= 4 && Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "glTF";
      if (!isGlb) {
        json = JSON.parse(new TextDecoder().decode(bytes));
        // the external buffers are inlined here, for the walk only: the reader itself refuses a file that names one
        for (const b of json?.buffers ?? []) {
          if (b.uri && !b.uri.startsWith("data:")) b.uri = DATA(Buffer.from(readFileSync(join(dirname(path), decodeURIComponent(b.uri)))).toString("base64"));
        }
        bytes = new TextEncoder().encode(JSON.stringify(json));
      }
      const f = parseGltf(bytes);
      const faces = f.parts.reduce((n, p) => n + p.faces.length, 0);
      const skipped = Object.entries(f.skipped).map(([k, n]) => `${k} ${n}`).join(", ") || "-";
      // every view with a fallback: the decoded view against the uncompressed copy the file carries
      let fallback = "-";
      if (json?.bufferViews) {
        const rows: string[] = [];
        for (const [i, bv] of json.bufferViews.entries()) {
          const ext = bv.extensions?.EXT_meshopt_compression as { buffer: number; byteOffset?: number; byteLength: number; byteStride: number; count: number; mode?: MeshoptMode; filter?: string } | undefined;
          if (!ext || ext.filter === "OCTAHEDRAL" || ext.filter === "QUATERNION") continue;
          const src = json.buffers?.[ext.buffer]?.uri;
          const fb = json.buffers?.[bv.buffer];
          // only a view whose buffer is a fallback carries its uncompressed copy
          const isFallback = (fb as { extensions?: Record<string, { fallback?: boolean }> } | undefined)?.extensions?.EXT_meshopt_compression?.fallback === true;
          if (!src || !fb?.uri || !isFallback) continue;
          const compressed = b64(src.split(",")[1]);
          const plain = b64(fb.uri.split(",")[1]);
          let out = decodeMeshopt(ext.mode ?? "ATTRIBUTES", ext.count, ext.byteStride, compressed.subarray(ext.byteOffset ?? 0, (ext.byteOffset ?? 0) + ext.byteLength));
          if (ext.filter === "EXPONENTIAL") out = decodeExponential(out);
          const ref = plain.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
          const same = out.length === ref.length && out.every((b, k) => b === ref[k]);
          // a triangle may start at any of its corners (the encoder turns them): compare triangles as sets of rotations
          const cycles = (u: Uint8Array): string => {
            const v = new Uint16Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength));
            const list: string[] = [];
            for (let t = 0; t + 2 < v.length; t += 3) list.push([0, 1, 2].map((s) => [v[t + s], v[t + (s + 1) % 3], v[t + (s + 2) % 3]].join(",")).sort()[0]);
            return list.sort().join("|");
          };
          const sameTriangles = ext.mode === "TRIANGLES" && cycles(out) === cycles(ref);
          rows.push(`view ${i} ${ext.mode}: ${same ? "equal" : sameTriangles ? "same triangles (turned)" : "differs"}`);
        }
        fallback = rows.join("; ") || "-";
      }
      console.log(`${name} | ${f.parts.length} | ${faces} | ${skipped} | ${f.warnings?.length ?? 0} | ${fallback} | -`);
    } catch (e) {
      console.log(`${name} | refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exit(1);
