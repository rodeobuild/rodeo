// The 3D model as a binary glTF (.glb), written here with no dependency: a node per layer holding a mesh per object, one
// material per colour and opacity. glTF is y-up in metres, as its readers expect: the drawing's millimetres, z-up, become
// x, z, -y over 1000. Colours and opacity carry over (the colour made linear light, as glTF holds it, the opacity as the
// alpha, blended when below 1); textures and edges do not. Each triangle's corners take its face normal.
//
// It writes what three.js's GLTFExporter wrote for the same scene, which Rodeo used before (a group per layer, a
// non-indexed mesh per object with computed normals, a MeshStandardMaterial of roughness 0.8, double sided): the same
// JSON but for the generator, and the same binary chunk, byte for byte (glbThree.check.ts compares them).
//
// Writing is two steps. gatherGlb reads the drawing (its layers and the meshes shaded in them, with their names) into
// plain data, a GlbScene. glbBytes makes the file from that data: the TypeScript reference, which gltf.wasm (rust/src/
// write.rs, operation 5) does to the same bytes. exportGlb routes a scene with big meshes to it (moduleWritesGlb); small
// meshes stay in glbBytes, where the module's per-mesh cost is the larger.

import type { VwxDocument } from "@rodeo.build/vwx/types";
import { layerName, meshName, shadedMeshes } from "@rodeo.build/vwx/meshExport";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/**
 * The module writes a scene when its meshes average at least MODULE_GLB_FLOATS_PER_MESH numbers (three floats a corner,
 * nine a triangle), and the scene holds between MODULE_GLB_MIN_FLOATS and MODULE_GLB_MAX_FLOATS numbers. Measured with the
 * module and glbBytes on the same made-up scenes (gltfExportRoute.check.ts, 2026-12-14): the warm time is the best of
 * batches after 400 ms of warm-up (so V8 has tiered both up), the first call the best of three fresh processes from a
 * collected heap. Warm, the module wins from 10 meshes of 2,048 numbers (0.47) and 30 of 1,024 (0.53), and loses on one mesh
 * of 9 numbers (1.4 times as slow) and on 100 of 9 (1.1). A fresh instance's first call costs about 1.5 to 2 ms more than
 * its warm call (V8 compiles the module's functions as they are first called: 0.64 ms with --no-wasm-lazy-compilation
 * against 2.1 ms), which the TypeScript's whole first call on a small scene is less than; so the first call loses below
 * about 20,000 numbers. Above about a million numbers a fresh instance's first call is mixed (1,000 meshes of 2,048 numbers:
 * 1.06 times the TypeScript's; of 4,096: about 2 times), as its memory grows and the module holds more copies of the scene.
 * So the gate is 1,024 numbers a mesh, 20,000 to 1,000,000 numbers in all.
 *
 * The 20,000 floor is the first call's compile, so it goes once operation 5 has run on the module (`wasm.warm(5)`: the
 * editor warms gltf.wasm while Export glTF asks, or a .glb was opened, web/src/app/formatWarm.ts). In Chromium 156
 * (2026-12-14, a fresh browser a sample, the median of 5) a warmed module's first write of one mesh of 1,026 numbers takes
 * 0.07 ms against the TypeScript's 0.52, 10 of 1,026 0.25 against 1.32, 2 of 8,190 0.25 against 1.69; warm the two are
 * level below 20,000 numbers (within 0.05 ms). The per-mesh floor (a warm loss on small meshes) and the ceiling (a fresh
 * instance's memory growth) stay. gltfExportRoute.check.ts times the warmed route too.
 */
export const MODULE_GLB_FLOATS_PER_MESH = 1024;
export const MODULE_GLB_MIN_FLOATS = 20_000;
export const MODULE_GLB_MAX_FLOATS = 1_000_000;

// the module's warm-up (format's WasmSlot.warmWith): a made-up scene of two layers, a box's two faces in an opaque colour
// and a see-through one with a sliver of no area, so operation 5's usual code runs once, then read back (operation 0)
wasm.warmWith(() => {
  const face = (z: number): Float32Array => Float32Array.from([0, 0, z, 1000, 0, z, 1000, 1000, z, 0, 0, z, 1000, 1000, z, 0, 1000, z]);
  const scene: GlbScene = {
    groups: [
      { name: "Walls", meshes: [{ name: "Wall", color: "#c08040", opacity: 1, triangles: face(0) }] },
      { name: "Glass", meshes: [{ name: "Pane", color: "#8cf", opacity: 0.4, triangles: Float32Array.from([...face(2500), 0, 0, 0, 1, 1, 1, 2, 2, 2]) }, { name: "White", color: "#ffffff", opacity: 1, triangles: face(10) }] },
    ],
  };
  // and the reader (parseGltf, operation 0) on the scene as the TypeScript writes it
  return [[5, scene], [0, [glbBytes(scene), null, false]]];
});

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
 * Whether gltf.wasm writes a scene (operation 5): its meshes average MODULE_GLB_FLOATS_PER_MESH numbers or more, and it
 * holds at most MODULE_GLB_MAX_FLOATS, and at least MODULE_GLB_MIN_FLOATS unless the module is warm (`warm`, by default
 * whether operation 5 has run on it).
 */
export function moduleWritesGlb(floats: number, meshes: number, warm = wasm.warm(5)): boolean {
  return meshes > 0 && (warm || floats >= MODULE_GLB_MIN_FLOATS) && floats <= MODULE_GLB_MAX_FLOATS && floats >= MODULE_GLB_FLOATS_PER_MESH * meshes;
}

const M_PER_MM = 0.001;
const FLOAT = 5126;
const ARRAY_BUFFER = 34962;
const TRIANGLES = 4;

/** A layer's meshes as the writer takes them: each mesh's name, colour, opacity and triangles (mm, z up). */
export interface GlbScene {
  groups: { name: string; meshes: { name: string; color: string; opacity: number; triangles: Float32Array }[] }[];
}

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
  return { groups };
}

/** The binary glTF of a gathered scene: the TypeScript's writer, which gltf.wasm's operation 5 does to the same bytes (see above). */
export function glbBytes(scene: GlbScene): Uint8Array<ArrayBuffer> {
  const nodes: { name: string; children?: number[]; mesh?: number }[] = [];
  const sceneNodes: number[] = [];
  const materials: object[] = [];
  const materialOf = new Map<string, number>();
  const meshes: object[] = [];
  const accessors: object[] = [];
  const bufferViews: object[] = [];
  const chunks: Float32Array[] = [];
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
    json.materials = materials;
    json.meshes = meshes;
  }
  return glb(json, chunks, offset);
}

/**
 * The binary glTF of a drawing's layers: gltf.wasm (operation 5) when it has the module and the scene's meshes are big
 * enough for it to win (moduleWritesGlb), else the TypeScript. The same bytes either way (gltfWriteWasm.check.ts).
 */
export function exportGlb(doc: VwxDocument, layerIds: ReadonlySet<string>): Uint8Array<ArrayBuffer> {
  const scene = gatherGlb(doc, layerIds);
  if (wasm.inUse()) {
    const { floats, meshes } = glbSceneSize(scene);
    if (moduleWritesGlb(floats, meshes)) {
      const out = wasm.call(5, scene);
      if (out !== NO_WASM) return out as Uint8Array<ArrayBuffer>;
    }
  }
  return glbBytes(scene);
}

/** The GLB container: its header, the JSON chunk padded with spaces and the binary chunk padded with zeros, to 4 bytes. */
function glb(json: object, chunks: readonly Float32Array[], binLength: number): Uint8Array<ArrayBuffer> {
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
      out.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), at);
      at += c.byteLength;
    }
  }
  return out;
}
