// The 3D model as a binary glTF (.glb), written here with no dependency: a node per layer holding a mesh per object, one
// material per colour and opacity. glTF is y-up in metres, as its readers expect: the drawing's millimetres, z-up, become
// x, z, -y over 1000. Colours and opacity carry over (the colour made linear light, as glTF holds it, the opacity as the
// alpha, blended when below 1); textures and edges do not. Each triangle's corners take its face normal. A point cloud is
// a mesh of POINTS, its node placed at the cloud's origin, its colours a COLOR_0 of linear light; a scene with clouds is
// written here, not in gltf.wasm.
//
// It writes what three.js's GLTFExporter wrote for the same scene, which Rodeo used before (a group per layer, a
// non-indexed mesh per object with computed normals, a MeshStandardMaterial of roughness 0.8, double sided): the same
// JSON but for the generator, and the same binary chunk, byte for byte (glbThree.check.ts compares them).
//
// Writing is two steps. gatherGlb reads the drawing (its layers and the meshes shaded in them, with their names) into
// plain data, a GlbScene. glbBytes makes the file from that data: the TypeScript reference, which gltf.wasm (rust/src/
// write.rs) does to the same bytes, operation 6 taking the scene flat (glbFlat) and operation 5 as objects. writeGlb, and
// so exportGlb, sends a scene to operation 6 where the gate (moduleWritesGlb) says the module wins.

import type { VwxDocument } from "@rodeo.build/vwx/types";
import { layerName, meshName, shadedMeshes } from "@rodeo.build/vwx/meshExport";
import { modelPointsOf } from "@rodeo.build/vwx/cloudObject";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/**
 * The gate on a module nothing has warmed: a scene of MODULE_GLB_MIN_FLOATS numbers or more (three floats a corner, nine
 * a triangle), or of MODULE_GLB_MIN_MESHES meshes or more. A fresh instance's first call pays for compiling the code it
 * reaches (about 1.5 to 2 ms in Node, 2.2 in Chromium: V8 compiles a module's functions as they are first called), which
 * the TypeScript's whole first call on a smaller scene is less than. Measured in fresh Node processes
 * (gltfExportRoute.check.ts) and in fresh headless Chromium 156 pages (2026-12-14: each first call the median of 15
 * pages, the two sides taken in turn, a win counted only where it is clear of the 0.1 ms timer): in Chromium the module
 * still loses at 10 meshes of 2,048 numbers (2.2 ms against 1.5) and 10 of 4,096 (2.4 against 1.8), is level at 100 of
 * 1,024, 100 of 2,048 and 100 of 3,000 (300,000 numbers), and wins every shape tried from 400,000 numbers (1 mesh of
 * 409,600: 4.1 against 5.4; 100 of 4,096: 4.9 against 5.5; 800 of 512: 6.4 against 7.5) and from 1,000 meshes (1,000 of
 * 9 numbers: 3.9 against 4.5). Node wins from far smaller scenes, so Chromium sets the floor (it was 20,000 numbers,
 * measured in Node alone).
 * Again on 2026-12-15 (headless Chromium 156, gates/ scratch: a fresh page on a cached module, the first call's time,
 * best of 3; other sessions were loading the machine, which moves single pairs by 10% or so), the module against
 * TypeScript: one mesh of 9 numbers 2.06 against 0.39 ms (the unwarmed module's first run); 300 meshes 2.21 against 1.84;
 * 400: 2.53 against 2.55; 450: 3.48 against 3.05; 500: 2.79 against 2.47, and 3.40 against 3.07 on a repeat; 600: 3.13
 * against 3.44, and 4.30 against 4.05; 800: 3.24 against 3.60; 1,000: 3.23 against 3.64. The crossover is between 400 and
 * 600 meshes within that noise, so the floor stays at 1,000 meshes, where the module won. Warm (operation 6 run): one mesh
 * 0.06 ms against 0.39 first, 1,000 meshes 1.49 against 3.64; warm per call 2.2 µs against 2.9 at one mesh, 0.07 ms
 * against 0.14 at 100.
 *
 * Once operation 6 has run on the module (`wasm.warm(6)`: the editor warms gltf.wasm when the File menu's Export submenu
 * opens or an export starts, or after a .glb was opened, web/src/app/formatWarm.ts) its code is compiled, and every scene
 * with a mesh goes to it; so too once its warm-up has run long enough for the engine to optimise it (`wasm.hot(6)`: the
 * editor's warming does). A scene of no meshes stays in TypeScript: its few bytes are written faster than they cross.
 * gltfExportRoute.check.ts times all three states.
 */
export const MODULE_GLB_MIN_FLOATS = 400_000;
export const MODULE_GLB_MIN_MESHES = 1000;

// the module's warm-up (format's WasmSlot.warmWith): a made-up scene of two layers, a box's two faces in an opaque colour
// and a see-through one with a sliver of no area, so operation 6's usual code runs (here: glbFlat too), then read back
// (operation 0)
const warmScene = (): GlbScene => {
  const face = (z: number): Float32Array => Float32Array.from([0, 0, z, 1000, 0, z, 1000, 1000, z, 0, 0, z, 1000, 1000, z, 0, 1000, z]);
  return {
    groups: [
      { name: "Walls", meshes: [{ name: "Wall", color: "#c08040", opacity: 1, triangles: face(0) }] },
      { name: "Glass", meshes: [{ name: "Pane", color: "#8cf", opacity: 0.4, triangles: Float32Array.from([...face(2500), 0, 0, 0, 1, 1, 1, 2, 2, 2]) }, { name: "White", color: "#ffffff", opacity: 1, triangles: face(10) }] },
    ],
  };
};
wasm.warmWith(
  () => {
    const scene = warmScene();
    // and the reader (parseGltf, operation 0) on the scene as the TypeScript writes it
    return [[6, glbFlat(scene)], [0, [glbBytes(scene), null, false]]];
  },
  () => {
    const scene = warmScene();
    const flat = glbFlat(scene);
    if (flat) wasm.call(6, flat);
    wasm.call(0, [glbBytes(scene), null, false]);
  },
);

/** The numbers and meshes a gathered scene holds, for the route's gate. */
export function glbSceneSize(scene: GlbScene): { floats: number; meshes: number } {
  let floats = 0;
  let meshes = 0;
  for (const g of scene.groups) {
    for (const m of g.meshes) {
      floats += m.triangles.length;
      meshes++;
    }
  }
  return { floats, meshes };
}

/**
 * Whether gltf.wasm writes a scene (operation 6): none of no meshes; every other once the module is warm (`warm`, by
 * default whether operation 6 has run on it) or hot (`hot`, whether the editor's warming has run long enough for its code
 * to be optimised); on a module neither, those with MODULE_GLB_MIN_FLOATS numbers or MODULE_GLB_MIN_MESHES meshes.
 */
export function moduleWritesGlb(floats: number, meshes: number, warm = wasm.warm(6), hot = wasm.hot(6)): boolean {
  if (meshes === 0) return false;
  return hot || warm || floats >= MODULE_GLB_MIN_FLOATS || meshes >= MODULE_GLB_MIN_MESHES;
}

const M_PER_MM = 0.001;
const FLOAT = 5126;
const ARRAY_BUFFER = 34962;
const TRIANGLES = 4;
const POINTS = 0;
const UNSIGNED_SHORT = 5123;

/**
 * A layer's meshes as the writer takes them: each mesh's name, colour, opacity and triangles (mm, z up); and its point
 * clouds, each its points (mm, z up) relative to its origin, and their colours (0..255, three a point) when it has them.
 */
export interface GlbScene {
  groups: { name: string; meshes: { name: string; color: string; opacity: number; triangles: Float32Array }[]; clouds?: GlbCloud[] }[];
}

/** A point cloud of a GlbScene. */
export interface GlbCloud {
  name: string;
  origin: readonly [number, number, number];
  xyz: Float32Array;
  rgb?: Uint8Array;
}

/** Each sRGB byte as linear light in 16 bits, a point cloud's colours as COLOR_0 holds them. */
const LINEAR_U16 = Uint16Array.from({ length: 256 }, (_, i) => Math.round(linear(i / 255) * 65535));

/** An sRGB channel (0..1) as linear light, by the sRGB transfer function. */
function linear(c: number): number {
  return c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);
}

/** A CSS hex colour (#rgb or #rrggbb) as linear RGB; anything else is white. */
function linearRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [1, 1, 1];
  const h = m[1]!.length === 3 ? [...m[1]!].map((d) => d + d).join("") : m[1]!;
  const n = parseInt(h, 16);
  return [linear(((n >> 16) & 255) / 255), linear(((n >> 8) & 255) / 255), linear((n & 255) / 255)];
}

/** The corners in glTF's axes and metres. */
function positionsOf(t: Float32Array): Float32Array {
  const p = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    p[i] = t[i]! * M_PER_MM;
    p[i + 1] = t[i + 2]! * M_PER_MM;
    p[i + 2] = -t[i + 1]! * M_PER_MM;
  }
  return p;
}

/**
 * Each triangle's face normal at its three corners, as three.js computes them for a mesh of unshared corners (so the files
 * stay what they were): (c − b) × (a − b) stored as 32-bit floats, then each read back and multiplied by one over its
 * length. A triangle with no area keeps (0, 0, 0) until the end; then, if any has, every normal is made unit length once
 * more and those become (1, 0, 0), as glTF needs unit normals.
 */
function normalsOf(p: Float32Array): Float32Array {
  const n = new Float32Array(p.length);
  for (let i = 0; i + 8 < p.length; i += 9) {
    const ax = p[i]!, ay = p[i + 1]!, az = p[i + 2]!;
    const bx = p[i + 3]!, by = p[i + 4]!, bz = p[i + 5]!;
    const cx = p[i + 6]!, cy = p[i + 7]!, cz = p[i + 8]!;
    const ux = cx - bx, uy = cy - by, uz = cz - bz;
    const vx = ax - bx, vy = ay - by, vz = az - bz;
    for (let k = 0; k < 9; k += 3) {
      n[i + k] = uy * vz - uz * vy;
      n[i + k + 1] = uz * vx - ux * vz;
      n[i + k + 2] = ux * vy - uy * vx;
    }
  }
  let zero = false;
  const unit = (i: number): void => {
    const x = n[i]!, y = n[i + 1]!, z = n[i + 2]!;
    const length = Math.sqrt(x * x + y * y + z * z);
    if (length === 0) zero = true;
    const s = 1 / (length || 1);
    n[i] = x * s;
    n[i + 1] = y * s;
    n[i + 2] = z * s;
  };
  for (let i = 0; i < n.length; i += 3) unit(i);
  if (zero) {
    for (let i = 0; i < n.length; i += 3) {
      if (n[i] === 0 && n[i + 1] === 0 && n[i + 2] === 0) n[i] = 1;
      else unit(i);
    }
  }
  return n;
}

/** The smallest and largest value of each of x, y and z. */
function bounds(v: Float32Array): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const x = v[i + k]!;
      if (x < min[k]!) min[k] = x;
      if (x > max[k]!) max[k] = x;
    }
  }
  return { min, max };
}

/** The drawing's meshes by layer, as the file takes them (gatherGlb's plain data). */
export function gatherGlb(doc: VwxDocument, layerIds: ReadonlySet<string>): GlbScene {
  const groups: GlbScene["groups"] = [];
  const groupOf = new Map<string, GlbScene["groups"][number]>();
  for (const m of shadedMeshes(doc, layerIds)) {
    let g = groupOf.get(m.layerId);
    if (!g) {
      g = { name: layerName(doc, m.layerId), meshes: [] };
      groupOf.set(m.layerId, g);
      groups.push(g);
    }
    g.meshes.push({ name: meshName(doc, m.objectId), color: m.color, opacity: m.opacity, triangles: m.triangles as Float32Array });
  }
  for (const c of doc.pointClouds()) {
    if (!layerIds.has(c.layerId)) continue;
    let g = groupOf.get(c.layerId);
    if (!g) {
      g = { name: layerName(doc, c.layerId), meshes: [] };
      groupOf.set(c.layerId, g);
      groups.push(g);
    }
    const p = modelPointsOf(c);
    (g.clouds ??= []).push({ name: meshName(doc, c.cloudId), origin: p.origin, xyz: p.xyz, ...(p.rgb ? { rgb: p.rgb } : {}) });
  }
  return { groups };
}

/**
 * The scene as gltf.wasm's operation 6 takes it, flat (a mesh crossing as an object of two strings, a number and a
 * Float32Array cost about as much as the module's whole work on a small one): `text`, each layer's name followed by each
 * of its meshes' name and colour; `counts`, the layer count, then for each layer its name's length and its mesh count,
 * then for each of its meshes its name's length, its colour's length, its number of floats and its opacity (lengths in
 * UTF-16 units); `triangles`, every mesh's floats one after another, or, where the meshes average FLAT_COPY_MAX_PER_MESH
 * numbers or more, the list of each mesh's own (a copy of them all costs more than their crossing one by one). Null when
 * a name or colour is not a string or a mesh's triangles are not a Float32Array (glbBytes then writes it, as the
 * TypeScript reads such a scene its own way).
 */
export function glbFlat(scene: GlbScene): [string, Float64Array, Float32Array | Float32Array[]] | null {
  if (scene.groups.some((g) => g.clouds?.length)) return null;
  let meshes = 0;
  let floats = 0;
  for (const g of scene.groups) {
    for (const m of g.meshes) {
      if (!(m.triangles instanceof Float32Array)) return null;
      floats += m.triangles.length;
      meshes++;
    }
  }
  const counts = new Float64Array(1 + 2 * scene.groups.length + 4 * meshes);
  const each = floats >= FLAT_COPY_MAX_PER_MESH * meshes;
  const triangles = each ? ([] as Float32Array[]) : new Float32Array(floats);
  let text = "";
  let c = 0;
  let at = 0;
  counts[c++] = scene.groups.length;
  for (const g of scene.groups) {
    if (typeof g.name !== "string") return null;
    text += g.name;
    counts[c++] = g.name.length;
    counts[c++] = g.meshes.length;
    for (const m of g.meshes) {
      if (typeof m.name !== "string" || typeof m.color !== "string") return null;
      text += m.name;
      text += m.color;
      counts[c++] = m.name.length;
      counts[c++] = m.color.length;
      counts[c++] = m.triangles.length;
      counts[c++] = m.opacity;
      if (Array.isArray(triangles)) triangles.push(m.triangles);
      else triangles.set(m.triangles, at);
      at += m.triangles.length;
    }
  }
  return [text, counts, triangles];
}

/**
 * The gate for a scene of point clouds alone: from this many points, once the module is in use. Measured in fresh Node
 * processes (the first call, median of three, 2026-12-22, a cloud with colours): 1,000 points 0.6 ms TypeScript against
 * the module's 1.9 (loses); 10,000 2.6 against 2.1; 100,000 9.2 against 3.6. Warm, a million points: 15 ms TypeScript
 * against 11 module (gltfWriteWasm.check.ts).
 */
export const MODULE_GLB_CLOUD_MIN_POINTS = 10_000;

/** The points of a scene's clouds. */
export function glbCloudPoints(scene: GlbScene): number {
  let points = 0;
  for (const g of scene.groups) for (const c of g.clouds ?? []) points += Math.floor(c.xyz.length / 3);
  return points;
}

/** The points a block of a cloud's binary chunk is written from (the module's operation 8 takes a block at a time). */
export const GLB_BLOCK_POINTS = 131_072;

/** A cloud's share of the binary chunk: written by `write` at its offset, in blocks. */
interface CloudChunk {
  byteLength: number;
  write(out: Uint8Array, at: number): void;
}

/** The bounds of a cloud's positions, as positionsOf gives them (each a float32): the same values the TypeScript reads back. */
function cloudBounds(xyz: Float32Array): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < xyz.length; i += 3) {
    const v = [Math.fround(xyz[i]! * M_PER_MM), Math.fround(xyz[i + 2]! * M_PER_MM), Math.fround(-xyz[i + 1]! * M_PER_MM)];
    for (let k = 0; k < 3; k++) {
      const x = v[k]!;
      if (x < min[k]!) min[k] = x;
      if (x > max[k]!) max[k] = x;
    }
  }
  return { min, max };
}

/**
 * A cloud's positions (12 bytes a point) and colours (8 a point, when it has them) written at `at` of `out`, a block at a
 * time: in gltf.wasm (operation 8) when `module`, and in TypeScript for any block the module hands back. The same bytes.
 */
function writeCloud(c: GlbCloud, out: Uint8Array, at: number, module: boolean): void {
  const points = c.xyz.length / 3;
  const colourAt = at + 12 * points;
  const none = new Uint8Array(0);
  for (let i0 = 0; i0 < points; i0 += GLB_BLOCK_POINTS) {
    const i1 = Math.min(points, i0 + GLB_BLOCK_POINTS);
    const nb = i1 - i0;
    const xyz = c.xyz.subarray(3 * i0, 3 * i1);
    const got = module ? wasm.call(8, [xyz, c.rgb ? c.rgb.subarray(3 * i0, 3 * i1) : none, Float64Array.of(nb, c.rgb ? 1 : 0)]) : NO_WASM;
    if (got !== NO_WASM) {
      const bytes = got as Uint8Array;
      out.set(bytes.subarray(0, 12 * nb), at + 12 * i0);
      if (c.rgb) out.set(bytes.subarray(12 * nb), colourAt + 8 * i0);
      continue;
    }
    const p = positionsOf(xyz);
    out.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), at + 12 * i0);
    if (c.rgb) {
      const colours = new Uint16Array(4 * nb);
      for (let i = 0, k = 0; k < colours.length; i += 3, k += 4) {
        colours[k] = LINEAR_U16[c.rgb[3 * i0 + i]!]!;
        colours[k + 1] = LINEAR_U16[c.rgb[3 * i0 + i + 1]!]!;
        colours[k + 2] = LINEAR_U16[c.rgb[3 * i0 + i + 2]!]!;
        colours[k + 3] = 65535;
      }
      out.set(new Uint8Array(colours.buffer), colourAt + 8 * i0);
    }
  }
}

/** glbFlat sends each mesh's triangles as they are, not copied into one array, where the meshes average this many numbers. */
const FLAT_COPY_MAX_PER_MESH = 4096;

/** The binary glTF of a gathered scene: the TypeScript's writer, which gltf.wasm's operation 5 does to the same bytes (see above). */
export function glbBytes(scene: GlbScene): Uint8Array<ArrayBuffer> {
  return glbWith(scene, false);
}

/** glbBytes with the clouds' binary written in blocks by gltf.wasm (operation 8): the same bytes. */
export function glbBytesInBlocks(scene: GlbScene): Uint8Array<ArrayBuffer> {
  return glbWith(scene, true);
}

/** glbBytes, its point clouds' bytes written in blocks by gltf.wasm (operation 8) when `module`, else here. */
function glbWith(scene: GlbScene, module: boolean): Uint8Array<ArrayBuffer> {
  const nodes: { name: string; children?: number[]; mesh?: number; translation?: number[] }[] = [];
  const sceneNodes: number[] = [];
  const materials: object[] = [];
  const materialOf = new Map<string, number>();
  const meshes: object[] = [];
  const accessors: object[] = [];
  const bufferViews: object[] = [];
  const chunks: (ArrayBufferView | CloudChunk)[] = [];
  let offset = 0;
  /** A VEC3 float accessor over its own buffer view. */
  const accessor = (v: Float32Array): number => {
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: v.byteLength, target: ARRAY_BUFFER, byteStride: 12 });
    chunks.push(v);
    offset += v.byteLength;
    const { min, max } = bounds(v);
    accessors.push({ bufferView: bufferViews.length - 1, componentType: FLOAT, count: v.length / 3, max, min, type: "VEC3" });
    return accessors.length - 1;
  };
  // the layers in their order, a layer's node before its meshes; nodes are numbered depth first, and materials as their
  // first mesh is reached that way
  for (const g of scene.groups) {
    const index = nodes.length;
    const node: { name: string; children: number[] } = { name: g.name, children: [] };
    nodes.push(node);
    sceneNodes.push(index);
    for (const m of g.meshes) {
      const key = `${m.color}/${m.opacity}`;
      let material = materialOf.get(key);
      if (material === undefined) {
        // white and opaque is glTF's default base colour, which is left out
        const baseColorFactor = [...linearRgb(m.color), m.opacity];
        materials.push({
          pbrMetallicRoughness: { ...(baseColorFactor.every((c) => c === 1) ? {} : { baseColorFactor }), metallicFactor: 0, roughnessFactor: 0.8 },
          ...(m.opacity < 1 ? { alphaMode: "BLEND" } : {}),
          doubleSided: true,
        });
        material = materials.length - 1;
        materialOf.set(key, material);
      }
      const positions = positionsOf(m.triangles);
      const POSITION = accessor(positions);
      const NORMAL = accessor(normalsOf(positions));
      meshes.push({ primitives: [{ mode: TRIANGLES, attributes: { POSITION, NORMAL }, material }] });
      node.children.push(nodes.length);
      nodes.push({ name: m.name, mesh: meshes.length - 1 });
    }
    for (const c of g.clouds ?? []) {
      // a cloud's positions then its colours, one chunk of the binary: written in blocks by writeCloud (in the module, or here)
      const points = c.xyz.length / 3;
      const positionBytes = 12 * points;
      const colourBytes = c.rgb ? 8 * points : 0;
      const chunk: CloudChunk = { byteLength: positionBytes + colourBytes, write: (out, at) => writeCloud(c, out, at, module) };
      bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: positionBytes, target: ARRAY_BUFFER, byteStride: 12 });
      const { min, max } = cloudBounds(c.xyz);
      accessors.push({ bufferView: bufferViews.length - 1, componentType: FLOAT, count: points, max, min, type: "VEC3" });
      const attributes: Record<string, number> = { POSITION: accessors.length - 1 };
      if (c.rgb) {
        // linear light, 16 bits a channel (8 would lose the dark colours), and an alpha of 1: four channels keep each
        // point's colour on a 4-byte boundary, as glTF needs
        bufferViews.push({ buffer: 0, byteOffset: offset + positionBytes, byteLength: colourBytes, target: ARRAY_BUFFER, byteStride: 8 });
        accessors.push({ bufferView: bufferViews.length - 1, componentType: UNSIGNED_SHORT, normalized: true, count: points, type: "VEC4" });
        attributes.COLOR_0 = accessors.length - 1;
      }
      chunks.push(chunk);
      offset += positionBytes + colourBytes;
      meshes.push({ primitives: [{ mode: POINTS, attributes }] });
      node.children.push(nodes.length);
      const [x, y, z] = c.origin;
      nodes.push({ name: c.name, mesh: meshes.length - 1, translation: [x * M_PER_MM, z * M_PER_MM, -y * M_PER_MM] });
    }
  }
  const json: Record<string, unknown> = {
    asset: { version: "2.0", generator: "@rodeo.build/gltf" },
    scenes: [sceneNodes.length ? { nodes: sceneNodes } : {}],
    scene: 0,
  };
  if (nodes.length) json.nodes = nodes;
  if (bufferViews.length) {
    json.bufferViews = bufferViews;
    json.buffers = [{ byteLength: offset }];
    json.accessors = accessors;
    // a scene of point clouds alone has no materials (glTF allows no empty list)
    if (materials.length) json.materials = materials;
    json.meshes = meshes;
  }
  return glb(json, chunks, offset);
}

/**
 * The binary glTF of a gathered scene: gltf.wasm (operation 6, the scene flat) when it has the module and the gate says
 * it wins (moduleWritesGlb), else the TypeScript (glbBytes). The same bytes either way (gltfWriteWasm.check.ts).
 */
export function writeGlb(scene: GlbScene): Uint8Array<ArrayBuffer> {
  if (wasm.inUse()) {
    const points = glbCloudPoints(scene);
    if (points === 0) {
      const { floats, meshes } = glbSceneSize(scene);
      if (moduleWritesGlb(floats, meshes)) {
        const flat = glbFlat(scene);
        const out = flat ? wasm.call(6, flat) : NO_WASM;
        if (out !== NO_WASM) return out as Uint8Array<ArrayBuffer>;
      }
    } else if (points >= MODULE_GLB_CLOUD_MIN_POINTS && !scene.groups.some((g) => g.meshes.length)) {
      // a scene of point clouds alone: its clouds' bytes in blocks in the module (glbWith); a scene with meshes is written
      // in TypeScript, as before
      return glbWith(scene, true);
    }
  }
  return glbBytes(scene);
}

/** The binary glTF of a drawing's layers (writeGlb of gatherGlb's scene). */
export function exportGlb(doc: VwxDocument, layerIds: ReadonlySet<string>): Uint8Array<ArrayBuffer> {
  return writeGlb(gatherGlb(doc, layerIds));
}

/** The GLB container: its header, the JSON chunk padded with spaces and the binary chunk padded with zeros, to 4 bytes. */
function glb(json: object, chunks: readonly (ArrayBufferView | CloudChunk)[], binLength: number): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = (text.length + 3) & ~3;
  const binPadded = (binLength + 3) & ~3;
  const total = 12 + 8 + jsonLength + (binLength ? 8 + binPadded : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLength, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(text, 20);
  out.fill(0x20, 20 + text.length, 20 + jsonLength);
  if (binLength) {
    let at = 20 + jsonLength;
    dv.setUint32(at, binPadded, true);
    dv.setUint32(at + 4, 0x004e4942, true); // "BIN\0"
    at += 8;
    for (const c of chunks) {
      if ("write" in c) c.write(out, at);
      else out.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), at);
      at += c.byteLength;
    }
  }
  return out;
}
