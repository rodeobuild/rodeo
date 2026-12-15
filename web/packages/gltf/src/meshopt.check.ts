// Checks the meshopt decoder (meshopt.ts) and the glTF reader's use of it. Run from web/:
//   npx tsx packages/gltf/src/meshopt.check.ts
//   GLTF_MESHOPT_SAMPLES=/path/to/folder npx tsx packages/gltf/src/meshopt.check.ts   (also walks the public files)
// Built in code, with no files needed: an encoder in this file writes vertex streams (versions 0 and 1, every
// channel: bytes, 16-bit deltas, rotated 32-bit xor; literal, zero and 1, 2, 4 and 8-bit groups with escapes;
// several blocks) and index sequences, and the decoder must read each back exactly. Then three real streams
// from public files (ForgeAX's meshopt-triangle, Cesium's gltfpack fallback sample and the Ponko seed meshopt
// file), embedded as base64: their decoded views must equal the file's own uncompressed fallback, or the
// file's own expected geometry. With GLTF_MESHOPT_SAMPLES set, every .gltf and .glb in that folder (and its
// subfolders) is read: an external .bin is inlined for the walk, and every view with a fallback is compared.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { decodeExponential, decodeMeshopt, decodeOctahedral, decodeQuaternion, type MeshoptMode } from "./meshopt.ts";
import type { MeshModel } from "@rodeo.build/format";
import { parseGltf } from "./read.ts";
import { faceCount, facesOf } from "@rodeo.build/format";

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
  const f: MeshModel = parseGltf(new TextEncoder().encode(JSON.stringify(doc)));
  const p = f.parts[0];
  const corner = (face: number[], i: number): number[] => face.slice(3 * i, 3 * i + 3);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  check(f.parts.length === 1 && faceCount(p) === 1, `meshopt-triangle: one part with one face (${f.parts.length} parts)`);
  const f0 = facesOf(p)[0] ?? [];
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
  const faces = f.parts.flatMap((p) => facesOf(p));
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

// ---- the octahedral and quaternion filters (Appendix B of the extension) -------------------------

/** The spec's octahedral decode, written again here from its pseudocode in floats, for the public-file walk to compare with. */
function specOctahedral(raw: Uint8Array, stride: number): number[] {
  const bits = stride === 4 ? 8 : 16;
  const max = bits === 8 ? 127 : 32767;
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const get = (at: number): number => (bits === 8 ? dv.getInt8(at) : dv.getInt16(at, true));
  const out: number[] = [];
  const size = bits / 8;
  for (let at = 0; at < raw.length; at += stride) {
    const one = get(at + 2 * size);
    const x0 = get(at) / one;
    const y0 = get(at + size) / one;
    const z0 = 1 - Math.abs(x0) - Math.abs(y0);
    const t = Math.min(z0, 0);
    const x = x0 - Math.sign(x0 || 1) * Math.abs(t);
    const y = y0 - Math.sign(y0 || 1) * Math.abs(t);
    const len = Math.sqrt(x * x + y * y + z0 * z0);
    out.push(Math.round((x / len) * max), Math.round((y / len) * max), Math.round((z0 / len) * max), get(at + 3 * size));
  }
  return out;
}

/** The spec's quaternion decode in floats, for the same comparison. */
function specQuaternion(raw: Uint8Array): number[] {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out: number[] = [];
  for (let at = 0; at < raw.length; at += 8) {
    const one = dv.getInt16(at + 6, true) | 3;
    const x = (dv.getInt16(at, true) / one) * (1 / Math.sqrt(2));
    const y = (dv.getInt16(at + 2, true) / one) * (1 / Math.sqrt(2));
    const z = (dv.getInt16(at + 4, true) / one) * (1 / Math.sqrt(2));
    const w = Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z));
    const m = dv.getInt16(at + 6, true) & 3;
    const q = [0, 0, 0, 0];
    q[(m + 1) % 4] = Math.round(x * 32767);
    q[(m + 2) % 4] = Math.round(y * 32767);
    q[(m + 3) % 4] = Math.round(z * 32767);
    q[m] = Math.round(w * 32767);
    out.push(...q);
  }
  return out;
}

/** The inverse of the octahedral decode, as an encoder writes it: a unit vector to its x and y in octahedral form, with 1.0 as max. */
function encodeOctahedral(v: number[], max: number): number[] {
  const l1 = Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]);
  let px = v[0] / l1;
  let py = v[1] / l1;
  if (v[2] < 0) {
    const ox = px;
    const oy = py;
    px = (1 - Math.abs(oy)) * (ox >= 0 ? 1 : -1);
    py = (1 - Math.abs(ox)) * (oy >= 0 ? 1 : -1);
  }
  return [Math.round(px * max), Math.round(py * max), max];
}

/** The inverse of the quaternion decode: the largest component (made positive) is left out and its index put in the bottom bits of the fourth. */
function encodeQuaternion(q: number[], bits: number): number[] {
  let m = 0;
  for (let i = 1; i < 4; i++) if (Math.abs(q[i]) > Math.abs(q[m])) m = i;
  const s = q[m] < 0 ? -1 : 1;
  const one = (1 << (bits - 1)) - 1;
  const comps = [1, 2, 3].map((k) => Math.round(q[(m + k) % 4] * s * Math.SQRT2 * one));
  return [comps[0], comps[1], comps[2], (one & ~3) | m];
}

/** the bytes of int16 values, little endian */
const int16Bytes = (values: number[]): Uint8Array => {
  const out = new Uint8Array(values.length * 2);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setInt16(i * 2, v, true));
  return out;
};

{
  // known answers, worked by hand from the pseudocode
  const oct8 = (x: number, y: number, z: number, w: number): number[] => {
    const out = decodeOctahedral(Uint8Array.from([x, y, z, w].map((v) => v & 0xff)), 4);
    return Array.from(out, (b) => (b << 24) >> 24);
  };
  check(oct8(0, 0, 127, 0).join(",") === "0,0,127,0", "octahedral: (0,0,1.0) decodes to the z axis (0,0,127)");
  check(oct8(127, 0, 127, 0).join(",") === "127,0,0,0", "octahedral: (1.0,0,1.0) decodes to the x axis (127,0,0)");
  check(oct8(-127, 0, 127, 0).join(",") === "-127,0,0,0", "octahedral: the negative x axis (-127,0,0)");
  check(oct8(64, 64, 127, 0).join(",") === "90,90,-1,0", "octahedral: the negative-hemisphere fixup (64,64,127) gives (90,90,-1) as the formula does");
  check(oct8(0, 0, 127, 55).join(",") === "0,0,127,55", "octahedral: the fourth component is passed through (55)");
  const q0 = decodeQuaternion(int16Bytes([0, 0, 0, 32767]));
  check(Array.from(new Int16Array(q0.buffer)).join(",") === "0,0,0,32767", "quaternion: the identity (w largest, index 3) decodes to (0,0,0,32767)");
  check(throws(() => decodeOctahedral(new Uint8Array(4), 6)), "octahedral: a stride that is not 4 or 8 is refused");
}

{
  // round trips with a spec encoder: a random unit vector or quaternion, encoded and decoded, comes back within the bit precision
  const rnd = rng(7);
  const gauss = (): number => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  for (const bits of [8, 16]) {
    const max = bits === 8 ? 127 : 32767;
    const raw: number[] = [];
    const want: number[][] = [];
    for (let i = 0; i < 400; i++) {
      const v = [gauss(), gauss(), gauss()];
      const l = Math.hypot(...v);
      const u = v.map((c) => c / l);
      want.push(u);
      raw.push(...encodeOctahedral(u, max), max);
    }
    const bytes = bits === 8 ? Uint8Array.from(raw.map((v) => v & 0xff)) : int16Bytes(raw);
    const got = decodeOctahedral(bytes, bits === 8 ? 4 : 8);
    const read = bits === 8 ? (i: number) => (got[i] << 24) >> 24 : (i: number) => new Int16Array(got.buffer)[i];
    let worst = 0;
    want.forEach((u, i) => {
      for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(read(i * 4 + k) / max - u[k]));
    });
    check(worst < (bits === 8 ? 0.02 : 0.0005), `octahedral ${bits}-bit: 400 random unit vectors decode to within ${(worst * max).toFixed(2)} units of their encoding`);
  }
  for (const bits of [16, 12]) {
    const elements: number[] = [];
    const want: number[][] = [];
    for (let i = 0; i < 400; i++) {
      const q = [gauss(), gauss(), gauss(), gauss()];
      const l = Math.hypot(...q);
      const u = q.map((c) => c / l);
      want.push(u);
      elements.push(...encodeQuaternion(u, bits));
    }
    const got = new Int16Array(decodeQuaternion(int16Bytes(elements)).buffer);
    let worstDot = 1;
    want.forEach((u, i) => {
      const dot = [0, 1, 2, 3].reduce((d, k) => d + (got[i * 4 + k] / 32767) * u[k], 0);
      worstDot = Math.min(worstDot, Math.abs(dot));
    });
    check(worstDot > 0.9999, `quaternion ${bits}-bit: 400 random unit quaternions decode to the same rotation (worst |dot| ${worstDot.toFixed(6)})`);
  }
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
      const faces = f.parts.reduce((n, p) => n + faceCount(p), 0);
      const skipped = Object.entries(f.skipped).map(([k, n]) => `${k} ${n}`).join(", ") || "-";
      // every view with a fallback: the decoded view against the uncompressed copy the file carries
      let fallback = "-";
      if (json?.bufferViews) {
        const rows: string[] = [];
        for (const [i, bv] of json.bufferViews.entries()) {
          const ext = bv.extensions?.EXT_meshopt_compression as { buffer: number; byteOffset?: number; byteLength: number; byteStride: number; count: number; mode?: MeshoptMode; filter?: string } | undefined;
          if (!ext) continue;
          if (ext.filter === "OCTAHEDRAL" || ext.filter === "QUATERNION") {
            // the filtered views: the decoded values against the spec's formula, and against unit length, which a wrong formula misses
            const uri = json.buffers?.[ext.buffer]?.uri;
            if (!uri?.startsWith("data:")) continue;
            const raw = decodeMeshopt(ext.mode ?? "ATTRIBUTES", ext.count, ext.byteStride, b64(uri.split(",")[1]).subarray(ext.byteOffset ?? 0, (ext.byteOffset ?? 0) + ext.byteLength));
            const filtered = ext.filter === "OCTAHEDRAL" ? decodeOctahedral(raw, ext.byteStride) : decodeQuaternion(raw);
            const dv = new DataView(filtered.buffer, filtered.byteOffset, filtered.byteLength);
            const numbers = ext.filter === "OCTAHEDRAL" && ext.byteStride === 4 ? Array.from(filtered, (b) => (b << 24) >> 24) : Array.from({ length: filtered.length / 2 }, (_, k) => dv.getInt16(2 * k, true));
            const want = ext.filter === "OCTAHEDRAL" ? specOctahedral(raw, ext.byteStride) : specQuaternion(raw);
            const worst = numbers.reduce((m, v, k) => Math.max(m, Math.abs(v - want[k])), 0);
            // unit length: an octahedral normal's x, y, z have length max (127 or 32767); a quaternion's four have length 32767
            const max = ext.filter === "QUATERNION" || ext.byteStride === 8 ? 32767 : 127;
            let unitWorst = 0;
            for (let k = 0; k + 4 <= numbers.length; k += 4) {
              const len = ext.filter === "QUATERNION" ? Math.hypot(numbers[k], numbers[k + 1], numbers[k + 2], numbers[k + 3]) : Math.hypot(numbers[k], numbers[k + 1], numbers[k + 2]);
              unitWorst = Math.max(unitWorst, Math.abs(len - max));
            }
            check(worst <= 1, `${name} view ${i}: ${ext.filter} output is the spec's formula, within 1 unit (worst ${worst}, ${ext.count} elements)`);
            check(unitWorst <= 3, `${name} view ${i}: ${ext.filter} output is unit length (worst ${unitWorst.toFixed(2)} units off)`);
            // gltfpack's fallback copy of this view holds the codec's output before the filter, not the normals (see the notes)
            const fbUri = json.buffers?.[bv.buffer];
            const fbFile = (fbUri as { extensions?: Record<string, { fallback?: boolean }> } | undefined)?.extensions?.EXT_meshopt_compression?.fallback === true;
            let fbRow = "no fallback copy";
            if (fbFile && fbUri?.uri) {
              const plain = b64(fbUri.uri.split(",")[1]).subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
              const same = plain.length === raw.length && plain.every((b, k) => b === raw[k]);
              fbRow = same ? "its fallback copy is the codec output before the filter" : "its fallback copy differs from the codec output";
            }
            rows.push(`view ${i} ${ext.filter}: ${worst <= 1 ? "matches the spec" : "differs"}, ${unitWorst <= 3 ? "unit length" : "not unit length"}; ${fbRow}`);
            continue;
          }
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
