// Checks the 3D Tiles reader under Node. Run from web/:
//   npx tsx packages/3dtiles/src/tiles3d.check.ts </dev/null
// The tiles below are built here in code: a binary glTF box, a b3dm around it, an i3dm with three instances, a pnts
// with four points, a cmpt of two tiles, and tilesets with transforms, REPLACE and ADD refinement, a nested tileset,
// a missing tile and an ECEF placement. With TILES3D_SAMPLES set to a folder (default: the scratch copy of the Cesium
// 3d-tiles-samples), it also reads every tileset.json there and prints one row per file: parts, faces, points, bounds
// in metres, and what was skipped.

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { createRequire } from "node:module";
import { readTiles3dFile } from "./index.ts";
import { readTiles3d } from "./read.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-4): boolean => Math.abs(a - b) <= tol;
const enc = new TextEncoder();

// ---- builders ----

/** a glTF box (y up, metres) from x0..x1, y0..y1, z0..z1, as a binary glTF */
function glbBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Uint8Array {
  const p = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
  const idx = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7, 0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2];
  return glbFrom(p, idx);
}

function glbFrom(p: number[], idx: number[]): Uint8Array {
  const posBytes = new Uint8Array(new Float32Array(p).buffer);
  const idxBytes = new Uint8Array(new Uint16Array(idx).buffer);
  const bin = new Uint8Array(posBytes.length + idxBytes.length);
  bin.set(posBytes, 0);
  bin.set(idxBytes, posBytes.length);
  const xs = p.filter((_, i) => i % 3 === 0);
  const ys = p.filter((_, i) => i % 3 === 1);
  const zs = p.filter((_, i) => i % 3 === 2);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: p.length / 3, type: "VEC3", min: [Math.min(...xs), Math.min(...ys), Math.min(...zs)], max: [Math.max(...xs), Math.max(...ys), Math.max(...zs)] },
      { bufferView: 1, componentType: 5123, count: idx.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.length },
      { buffer: 0, byteOffset: posBytes.length, byteLength: idxBytes.length },
    ],
    buffers: [{ byteLength: bin.length }],
  };
  return glbPack(JSON.stringify(json), bin);
}

function glbPack(jsonText: string, bin: Uint8Array): Uint8Array {
  const j = pad(enc.encode(jsonText), 4, 0x20);
  const binPadded = pad(bin, 4, 0);
  const total = 12 + 8 + j.length + 8 + binPadded.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, j.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(j, 20);
  const b = 20 + j.length;
  dv.setUint32(b, binPadded.length, true);
  dv.setUint32(b + 4, 0x004e4942, true);
  out.set(binPadded, b + 8);
  return out;
}

function pad(a: Uint8Array, n: number, fill: number): Uint8Array {
  const len = Math.ceil(a.length / n) * n;
  if (len === a.length) return a;
  const o = new Uint8Array(len).fill(fill);
  o.set(a);
  return o;
}

function join2(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((k, p) => k + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ftJson = (o: object): Uint8Array => pad(enc.encode(JSON.stringify(o)), 8, 0x20);

function b3dm(glb: Uint8Array, ft: object = {}): Uint8Array {
  const fj = ftJson(ft);
  const head = new Uint8Array(28);
  const dv = new DataView(head.buffer);
  const total = 28 + fj.length + glb.length;
  head.set(enc.encode("b3dm"), 0);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, fj.length, true);
  dv.setUint32(16, 0, true);
  dv.setUint32(20, 0, true);
  dv.setUint32(24, 0, true);
  return join2(head, fj, glb);
}

function i3dm(glb: Uint8Array, positions: number[][], extra: { ft?: Record<string, unknown>; bin?: Uint8Array } = {}): Uint8Array {
  const n = positions.length;
  const bin = extra.bin ?? new Uint8Array(new Float32Array(positions.flat()).buffer);
  const binPadded = pad(bin, 8, 0);
  const fj = ftJson({ INSTANCES_LENGTH: n, ...(extra.ft?.POSITION_QUANTIZED ? {} : { POSITION: { byteOffset: 0 } }), ...(extra.ft ?? {}) });
  const head = new Uint8Array(32);
  const dv = new DataView(head.buffer);
  const total = 32 + fj.length + binPadded.length + glb.length;
  head.set(enc.encode("i3dm"), 0);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, fj.length, true);
  dv.setUint32(16, binPadded.length, true);
  dv.setUint32(20, 0, true);
  dv.setUint32(24, 0, true);
  dv.setUint32(28, 1, true);
  return join2(head, fj, binPadded, glb);
}

function pnts(points: number[][], colours = false): Uint8Array {
  const n = points.length;
  const posBytes = new Uint8Array(new Float32Array(points.flat()).buffer);
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) rgb.set([255, 0, 0], i * 3);
  const bin = colours ? join2(posBytes, rgb) : posBytes;
  const binPadded = pad(bin, 8, 0);
  const fj = ftJson({ POINTS_LENGTH: n, POSITION: { byteOffset: 0 }, ...(colours ? { RGB: { byteOffset: posBytes.length } } : {}) });
  const head = new Uint8Array(28);
  const dv = new DataView(head.buffer);
  head.set(enc.encode("pnts"), 0);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, 28 + fj.length + binPadded.length, true);
  dv.setUint32(12, fj.length, true);
  dv.setUint32(16, binPadded.length, true);
  return join2(head, fj, binPadded);
}

function cmpt(tiles: Uint8Array[]): Uint8Array {
  const body = join2(...tiles.map((t) => pad(t, 8, 0)));
  const head = new Uint8Array(16);
  const dv = new DataView(head.buffer);
  head.set(enc.encode("cmpt"), 0);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, 16 + body.length, true);
  dv.setUint32(12, tiles.length, true);
  return join2(head, body);
}

const json = (o: object): Uint8Array => enc.encode(JSON.stringify(o));

// ---- measures ----

function faces(f: MeshFile): MeshPart[] {
  const out: MeshPart[] = [...f.parts];
  const walk = (n: { parts: MeshPart[]; groups?: { parts: MeshPart[] }[] }): void => {
    out.push(...n.parts);
    for (const g of n.groups ?? []) walk(g);
  };
  if (f.tree) walk(f.tree.top);
  return out;
}

function bounds(f: MeshFile): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const take = (x: number, y: number, z: number) => {
    for (const [i, v] of [x, y, z].entries()) {
      min[i] = Math.min(min[i], v);
      max[i] = Math.max(max[i], v);
    }
  };
  for (const p of faces(f)) for (const fc of facesOf(p)) for (let i = 0; i + 2 < fc.length; i += 3) take(fc[i], fc[i + 1], fc[i + 2]);
  for (const q of f.tree?.top.points ?? []) take(q.at[0], q.at[1], q.at[2]);
  for (const c of f.tree?.top.clouds ?? []) for (let i = 0; i + 2 < c.xyz.length; i += 3) take(c.xyz[i], c.xyz[i + 1], c.xyz[i + 2]);
  return { min, max };
}

const modelFaces = (f: MeshFile): number => faces(f).reduce((k, p) => k + faceCount(p), 0);
const pointCount = (f: MeshFile): number => (f.tree?.top.points?.length ?? 0) + (f.tree?.top.clouds ?? []).reduce((n, c) => n + c.xyz.length / 3, 0);

// ---- checks ----

const box = glbBox(0, 4, 0, 30, 0, 6); // 4 m wide, 30 m tall (glTF y up), 6 m deep: a building

{
  // a b3dm around the box: 12 faces, z-up (the 30 m height runs along z), the box on the origin
  const f = readTiles3d(b3dm(box), "building.b3dm");
  check(modelFaces(f) === 12, `b3dm box: 12 faces (got ${modelFaces(f)})`);
  const b = bounds(f);
  check(near(b.min[2], 0) && near(b.max[2], 30), `b3dm: height runs along z, 0 to 30 m (got ${b.min[2]}..${b.max[2]})`);
  check(near(b.max[0] - b.min[0], 4) && near(b.max[1] - b.min[1], 6), `b3dm: width 4 along x and depth 6 along y`);
  check(f.frame?.yUp === false && f.frame?.mm === 1000, "b3dm: frame z up, metres");
}

{
  // RTC_CENTER moves the box to its place: the model's vertices are relative to the centre
  const f = readTiles3d(b3dm(box, { RTC_CENTER: [100, 200, 0] }), "rtc.b3dm");
  const b = bounds(f);
  // the box lies from -6 to 0 along y (its depth), so its near edge is at 200 - 6
  check(near(b.min[0], 100) && near(b.min[1], 194), `b3dm RTC_CENTER: box at 100, 194 (got ${b.min[0]}, ${b.min[1]})`);
}

{
  // an i3dm with three instances (no orientation: the model stands up at each place)
  const f = readTiles3d(i3dm(box, [[0, 0, 0], [10, 0, 0], [0, 20, 0]]), "trees.i3dm");
  check(faces(f).length === 3, `i3dm: one copy of the model per instance (got ${faces(f).length} parts)`);
  check(modelFaces(f) === 36, `i3dm: 3 instances of 12 faces (got ${modelFaces(f)})`);
  const b = bounds(f);
  // the box lies from -6 to 0 along y (its depth) and the instance at y 20 reaches 20: the far corner is 14, 20, 30
  check(near(b.max[0], 14) && near(b.max[1], 20) && near(b.max[2], 30), `i3dm: instances placed, the far corner at 14, 20, 30 (got ${b.max})`);
}

{
  // an i3dm with an orientation (NORMAL_RIGHT = y, NORMAL_UP = z) and a SCALE of 2: the model's x runs to world y, its
  // height (y) to world z, its depth (z) to world x; scaled by 2 first: 12 by 8 by 60
  const bin = new Uint8Array(new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 2]).buffer);
  const f = readTiles3d(i3dm(box, [[0, 0, 0]], { bin, ft: { NORMAL_RIGHT: { byteOffset: 12 }, NORMAL_UP: { byteOffset: 24 }, SCALE: { byteOffset: 36 } } }), "oriented.i3dm");
  const b = bounds(f);
  check(near(b.max[0] - b.min[0], 12) && near(b.max[1] - b.min[1], 8) && near(b.max[2] - b.min[2], 60), `i3dm orientation and scale: 12 by 8 by 60 (got ${b.max[0] - b.min[0]} by ${b.max[1] - b.min[1]} by ${b.max[2] - b.min[2]})`);
}

{
  // an i3dm with POSITION_QUANTIZED and a quantized volume
  const q = new Uint8Array(new Uint16Array([0, 0, 0, 65535, 0, 0]).buffer);
  const f = readTiles3d(i3dm(box, [[0, 0, 0], [0, 0, 0]], { bin: q, ft: { POSITION_QUANTIZED: { byteOffset: 0 }, QUANTIZED_VOLUME_OFFSET: [0, 0, 0], QUANTIZED_VOLUME_SCALE: [50, 50, 50] } }), "quantized.i3dm");
  const b = bounds(f);
  check(near(b.max[0], 4 + 50) && near(b.min[0], 0), `i3dm POSITION_QUANTIZED: 65535 of 50 m is 50 m (got max x ${b.max[0]})`);
}

{
  // a pnts with four points and colours
  const f = readTiles3d(pnts([[0, 0, 0], [1, 0, 0], [0, 2, 0], [0, 0, 3]], true), "points.pnts");
  check(pointCount(f) === 4 && modelFaces(f) === 0, `pnts: four points (got ${pointCount(f)})`);
  check(f.tree !== undefined && f.parts.length === 0, "pnts: points in the tree, its parts empty");
  const b = bounds(f);
  check(near(b.max[2], 3), `pnts: z is up, the point at 3 m (got ${b.max[2]})`);
  const clouds = f.tree?.top.clouds ?? [];
  check(clouds.length === 1 && !f.tree?.top.points && [...(clouds[0]?.rgb ?? new Uint8Array(0)).subarray(0, 6)].join() === "255,0,0,255,0,0", `pnts: one cloud, its points red as RGB says (got ${clouds.length} clouds)`);
}

{
  // RGB565 and RGBA colours, as the spec packs them, and a tile with none beside a tile with colours
  const two = (body: Record<string, unknown>, bin: Uint8Array): Uint8Array => {
    const binPadded = pad(bin, 8, 0);
    const fj = ftJson({ POINTS_LENGTH: 2, POSITION: { byteOffset: 0 }, ...body });
    const head = new Uint8Array(28);
    const dv = new DataView(head.buffer);
    head.set(enc.encode("pnts"), 0);
    dv.setUint32(4, 1, true);
    dv.setUint32(8, 28 + fj.length + binPadded.length, true);
    dv.setUint32(12, fj.length, true);
    dv.setUint32(16, binPadded.length, true);
    return join2(head, fj, binPadded);
  };
  const pos = new Uint8Array(new Float32Array([0, 0, 0, 1, 1, 1]).buffer);
  // pure red and pure green in 5-6-5 bits
  const c565 = new Uint8Array(new Uint16Array([0xf800, 0x07e0]).buffer);
  const f565 = readTiles3d(two({ RGB565: { byteOffset: 24 } }, join2(pos, c565)), "565.pnts");
  check([...(f565.tree?.top.clouds?.[0]?.rgb ?? [])].join() === "255,0,0,0,255,0", `pnts RGB565: red and green (got ${[...(f565.tree?.top.clouds?.[0]?.rgb ?? [])]})`);
  const rgba = new Uint8Array([10, 20, 30, 0, 40, 50, 60, 255]);
  const fa = readTiles3d(two({ RGBA: { byteOffset: 24 } }, join2(pos, rgba)), "rgba.pnts");
  check([...(fa.tree?.top.clouds?.[0]?.rgb ?? [])].join() === "10,20,30,40,50,60", "pnts RGBA: its colours, alpha left out");
  const mix = readTiles3d(cmpt([two({ CONSTANT_RGBA: [1, 2, 3, 255] }, pos), two({}, pos)]), "mix.cmpt");
  const mc = mix.tree?.top.clouds ?? [];
  check(mc.length === 1 && mc[0].xyz.length === 12 && [...(mc[0].rgb ?? [])].join() === "1,2,3,1,2,3,255,255,255,255,255,255", "two pnts tiles are one cloud: the constant colour's points, then white ones for the tile with none");
}

{
  // a composite of two tiles: a b3dm and a pnts
  const f = readTiles3d(cmpt([b3dm(box), pnts([[0, 0, 5]])]), "mix.cmpt");
  check(modelFaces(f) === 12 && pointCount(f) === 1, `cmpt: 12 faces and 1 point (got ${modelFaces(f)}, ${pointCount(f)})`);
}

{
  // a tileset with a transform (local, z-up): the child's transform moves its content by 10 m along x
  const tilesetLocal = json({
    asset: { version: "1.0" },
    geometricError: 10,
    root: {
      transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      boundingVolume: { box: [0, 0, 15, 2, 0, 0, 0, 3, 0, 0, 0, 15] },
      geometricError: 0,
      refine: "REPLACE",
      content: { uri: "box.b3dm" },
      children: [{ transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1], boundingVolume: { box: [0, 0, 15, 2, 0, 0, 0, 3, 0, 0, 0, 15] }, geometricError: 0, content: { uri: "box2.b3dm" } }],
    },
  });
  const files = new Map<string, Uint8Array>([
    ["box.b3dm", b3dm(box)],
    ["box2.b3dm", b3dm(box)],
  ]);
  const f = readTiles3d(tilesetLocal, "tileset.json", files);
  // REPLACE: the root's content gives way to its child's, so only box2 is read, moved 10 m east
  check(modelFaces(f) === 12, `tileset REPLACE: only the finest leaf is read (got ${modelFaces(f)} faces)`);
  const b = bounds(f);
  check(near(b.min[0], 10), `tileset transform: child moved 10 m along x (got ${b.min[0]})`);
  check(near(b.max[2], 30), `tileset: local frame is kept, z up (max z ${b.max[2]})`);
}

{
  // REPLACE: a child whose content is missing is counted, and the child that is there is read
  const tsMissing = json({
    asset: { version: "1.0" },
    root: { boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, refine: "REPLACE", content: { uri: "box.b3dm" }, children: [{ boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, content: { uri: "missing.b3dm" } }, { boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, content: { uri: "box.b3dm" } }] },
  });
  const f = readTiles3d(tsMissing, "tileset.json", new Map([["box.b3dm", b3dm(box)]]));
  check(modelFaces(f) === 12 && f.skipped.tile === 1, `tileset: missing tile counted (faces ${modelFaces(f)}, skipped ${JSON.stringify(f.skipped)})`);
}

{
  // ADD: every level's content is kept, the root's own too
  const tsAdd = json({
    asset: { version: "1.0" },
    root: { boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, refine: "ADD", content: { uri: "box.b3dm" }, children: [{ boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, content: { uri: "box2.b3dm" } }] },
  });
  const f = readTiles3d(tsAdd, "tileset.json", new Map([["box.b3dm", b3dm(box)], ["box2.b3dm", b3dm(box)]]));
  check(modelFaces(f) === 24, `tileset ADD: both levels kept (got ${modelFaces(f)})`);
}

{
  // a nested tileset: a content that is another tileset.json, its root's transform applied after the content tile's
  const nested = json({ asset: { version: "1.1" }, root: { transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 5, 0, 1], boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, content: { uri: "box.b3dm" } } });
  const top = json({ asset: { version: "1.0" }, root: { boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, refine: "REPLACE", children: [{ boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, content: { uri: "sub/tileset.json" } }] } });
  const f = readTiles3d(top, "tileset.json", new Map([["sub/tileset.json", nested], ["sub/box.b3dm", b3dm(box)]]));
  const b = bounds(f);
  // the box spans -6..0 along y in the tile's frame; the nested root's transform moves it by +5: -1..5
  check(modelFaces(f) === 12 && near(b.min[1], -1), `nested tileset: its root transform applied (min y ${b.min[1]})`);
}

{
  // an earth-centred tileset (ECEF) with a box root: the model is moved to its centre, z up, and the box still stands
  // up 30 m. The tile's transform is east-north-up at the lon 0, lat 0 point on the surface (x = a, the Earth's radius)
  const a = 6378137;
  const enu: number[] = [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, a, 0, 0, 1]; // columns: east y, north z, up x at (a,0,0)
  // z-up model columns: x -> east (y axis of ECEF), y -> north (z), z -> up (x)
  const tileset = json({
    asset: { version: "1.0" },
    root: { transform: enu, boundingVolume: { box: [0, 0, 15, 2, 0, 0, 0, 3, 0, 0, 0, 15] }, geometricError: 0, refine: "REPLACE", content: { uri: "box.b3dm" } },
  });
  const f = readTiles3d(tileset, "ecef.json", new Map([["box.b3dm", b3dm(box)]]));
  const b = bounds(f);
  check(f.frame?.yUp === false, "ECEF tileset: z up");
  check(near(b.max[2] - b.min[2], 30, 0.5), `ECEF tileset: the box stands 30 m high in local up (got ${b.max[2] - b.min[2]})`);
  check(near(b.max[0] - b.min[0], 4, 0.5) && near(b.max[1] - b.min[1], 6, 0.5), `ECEF tileset: footprint 4 by 6 m (got ${b.max[0] - b.min[0]} by ${b.max[1] - b.min[1]})`);
  check(Math.abs((b.min[2] + b.max[2]) / 2) < 16, `ECEF tileset: centred near the root's centre (mid z ${(b.min[2] + b.max[2]) / 2})`);
  check(f.warnings?.some((w) => w.includes("earth-centred")) ?? false, "ECEF tileset: the warning says it was moved");
}

{
  // a tileset with no tiles readable: an error naming the reason
  let threw = false;
  try {
    readTiles3d(json({ asset: { version: "1.0" }, root: { geometricError: 0, boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, content: { uri: "gone.b3dm" } } }), "t.json", new Map());
  } catch (e) {
    threw = e instanceof Error && e.message.includes("no tile could be read");
  }
  check(threw, "tileset with only missing tiles: refused with the reason");
}

{
  // a file that is neither
  let threw = false;
  try {
    readTiles3d(enc.encode("hello world"), "x.txt");
  } catch {
    threw = true;
  }
  check(threw, "not a 3D Tiles file: refused");
}

// ---- Draco geometry: refused until the decoder is started, which readTiles3dFile does ----
{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m: any = await createRequire(import.meta.url)("draco3d").createEncoderModule({});
  const mesh = new m.Mesh();
  const builder = new m.MeshBuilder();
  builder.AddFacesToMesh(mesh, 2, new Uint32Array([0, 1, 2, 1, 3, 2]));
  const id = builder.AddFloatAttributeToMesh(mesh, m.POSITION, 4, 3, new Float32Array([0, 0, 0, 4, 0, 0, 0, 30, 0, 4, 30, 0]));
  const out = new m.DracoInt8Array();
  const n = new m.Encoder().EncodeMeshToDracoBuffer(mesh, out);
  const drc = Uint8Array.from({ length: n }, (_, i) => out.GetValue(i) & 255);
  const DRACO = "KHR_draco_mesh_compression";
  const glb = glbPack(
    JSON.stringify({
      asset: { version: "2.0" },
      extensionsUsed: [DRACO],
      extensionsRequired: [DRACO],
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, extensions: { [DRACO]: { bufferView: 0, attributes: { POSITION: id } } } }] }],
      accessors: [{ componentType: 5126, count: 4, type: "VEC3" }, { componentType: 5123, count: 6, type: "SCALAR" }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: drc.length }],
      buffers: [{ byteLength: drc.length }],
    }),
    drc,
  );
  const f = await readTiles3dFile(b3dm(glb, { RTC_CENTER: [100, 0, 0] }), "packed.b3dm");
  const b = bounds(f);
  check(modelFaces(f) === 2 && near(b.min[0], 100, 0.01) && near(b.max[0], 104, 0.01) && near(b.max[2], 30, 0.01) && !(f.warnings ?? []).some((w) => /draco/i.test(w)), `Draco b3dm: its two faces, 30 m high at x 100 (got ${modelFaces(f)}, ${b.min[0]}..${b.max[0]}, ${JSON.stringify(f.warnings)})`);
}

// ---- the public samples ----

const SAMPLES = process.env.TILES3D_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/3dtiles`;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

if (existsSync(SAMPLES)) {
  const tilesets = walk(SAMPLES).filter((p) => p.endsWith("tileset.json"));
  console.log(`\nsamples: ${tilesets.length} tilesets under ${SAMPLES}`);
  for (const ts of tilesets) {
    const dir = ts.slice(0, ts.lastIndexOf("/"));
    const files = new Map<string, Uint8Array>();
    for (const p of walk(dir)) {
      const rel = relative(dir, p).split("/").join("/");
      const bytes = new Uint8Array(readFileSync(p));
      files.set(rel, bytes);
      files.set(rel.toLowerCase(), bytes);
      const base = rel.split("/").pop()!.toLowerCase();
      if (!files.has(base)) files.set(base, bytes);
    }
    const name = ts.slice(SAMPLES.length + 1);
    try {
      const f = readTiles3d(new Uint8Array(readFileSync(ts)), "tileset.json", files);
      const b = bounds(f);
      const size = b.min.map((v, i) => (Number.isFinite(v) ? (b.max[i] - v).toFixed(1) : "-"));
      console.log(
        `${name}: parts ${faces(f).length}, faces ${modelFaces(f)}, points ${pointCount(f)}, ` +
          `size m ${size.join(" x ")}, min ${b.min.map((v) => v.toFixed(1)).join(", ")}, max ${b.max.map((v) => v.toFixed(1)).join(", ")}, ` +
          `skipped ${JSON.stringify(f.skipped)}${f.warnings?.length ? `, warnings ${f.warnings.length}` : ""}`,
      );
    } catch (e) {
      console.log(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

process.exit(failures ? 1 : 0);
