// The conversion from the document's 3D geometry to a three.js scene for the exporters. Mesh3D is
// in millimetres with z up; the scene is in metres with y up, at the chosen scale (1:n of the real
// size), optionally centred on the origin with its lowest point on the ground. Faces stay flat, as
// the 3D view draws them; they are grouped by colour, opacity and texture, and textures are mapped
// by the same box projection the 3D view uses, so a texture lands where it does on screen.

import * as THREE from "three";
import type { Mesh3D, ResourceInfo } from "@rodeo.build/vwx";
import { layerBoxes, meshExtents, sceneGroup, unionOf, type ScenePart } from "@rodeo.build/usd";
import { textureBitmap } from "../../app/textureTint.ts";

type Vec3 = [number, number, number];

/** Triangles above which the export warns that the file will be large and slow to open. */
export const TRIANGLE_WARNING = 2_000_000;

/** Image size assumed for a texture that does not give one (mm), as the 3D view assumes. */
const DEFAULT_IMAGE_MM = 1000;

export interface Box {
  min: Vec3;
  max: Vec3;
}

export interface LayerStats extends Box {
  triangles: number;
}

export interface ModelOptions {
  /** the design layers to export */
  readonly layers: ReadonlySet<string>;
  /** the model at 1:scale of its real size (1 for 1:1) */
  readonly scale: number;
  /** centre the model on the origin and set its lowest point on the ground */
  readonly centre: boolean;
}

/** Triangle count and box (millimetres, z up) of each layer that has 3D geometry. The extents come from meshExtents (usd.wasm when in use). */
export function layerStats(meshes: readonly Mesh3D[]): Map<string, LayerStats> {
  const kept = meshes.filter((m) => Math.floor(m.triangles.length / 9) > 0);
  const extents = meshExtents(kept.map((m) => m.triangles));
  // each layer numbered in the order it first appears; its triangles and box folded in layerBoxes (usd.wasm, operation 8)
  const ids: string[] = [];
  const numberOf = new Map<string, number>();
  const layerOf = new Float64Array(kept.length);
  const tris = new Float64Array(kept.length);
  kept.forEach((m, i) => {
    let k = numberOf.get(m.layerId);
    if (k === undefined) {
      k = ids.length;
      numberOf.set(m.layerId, k);
      ids.push(m.layerId);
    }
    layerOf[i] = k;
    tris[i] = Math.floor(m.triangles.length / 9);
  });
  const boxes = layerBoxes(extents, layerOf, tris, ids.length);
  const out = new Map<string, LayerStats>();
  ids.forEach((id, k) => {
    const b = 7 * k;
    out.set(id, { triangles: boxes[b]!, min: [boxes[b + 1]!, boxes[b + 2]!, boxes[b + 3]!], max: [boxes[b + 4]!, boxes[b + 5]!, boxes[b + 6]!] });
  });
  return out;
}

/** The box round several boxes, or null when there are none (usd.wasm's operation 7 when in use). */
export { unionOf };

/** A group of triangles that share one material. */
interface Group {
  /** "colour", "image" (the texture's picture) or "preview" (the average colour of its preview) */
  mode: "colour" | "image" | "preview";
  /** the material colour; white for a picture */
  colour: string;
  /** the colour of the first object, for when a texture cannot be decoded */
  fallback: string;
  opacity: number;
  /** the texture resource, for "image" and "preview" */
  res: ResourceInfo | null;
  parts: Mesh3D[];
  triangles: number;
}

export interface BuiltScene {
  readonly scene: THREE.Scene;
  readonly triangles: number;
}

/** The scene for the chosen layers at the chosen scale. */
export async function buildScene(meshes: readonly Mesh3D[], resources: readonly ResourceInfo[], options: ModelOptions): Promise<BuiltScene> {
  const chosen = meshes.filter((m) => options.layers.has(m.layerId) && m.triangles.length >= 9);
  const box = unionOf([...layerStats(chosen).values()]);
  // millimetres, z up: move the centre of the footprint to the origin and the lowest point to z 0
  const offset: Vec3 =
    options.centre && box ? [-(box.min[0] + box.max[0]) / 2, -(box.min[1] + box.max[1]) / 2, -box.min[2]] : [0, 0, 0];
  // metres per millimetre at this scale
  const k = 0.001 / options.scale;

  const byIndex = new Map(resources.map((r): [number, ResourceInfo] => [r.index, r]));
  const groups = groupMeshes(chosen, byIndex);

  const textures = new Map<number, THREE.Texture | null>();
  for (const g of groups.values()) {
    if (g.mode === "image" && g.res && !textures.has(g.res.index)) textures.set(g.res.index, await imageTexture(g.res));
    if (g.mode === "preview" && g.res) {
      const colour = await previewColour(g.res);
      g.colour = colour ?? g.fallback;
    }
    if (g.mode === "image" && g.res && !textures.get(g.res.index)) {
      // a picture that will not decode leaves its faces in the colour of the object
      g.mode = "colour";
      g.colour = g.fallback;
    }
  }

  const scene = new THREE.Scene();
  let triangles = 0;
  for (const g of groups.values()) {
    const { position, normal, uv } = fillGroup(g, offset, k);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    if (uv) geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    const material = new THREE.MeshStandardMaterial({
      color: g.colour,
      map: g.mode === "image" && g.res ? (textures.get(g.res.index) ?? null) : null,
      roughness: 0.85,
      metalness: 0,
      opacity: g.opacity,
      transparent: g.opacity < 1,
      // the triangles are counter-clockwise seen from outside, so one side is enough
      side: THREE.FrontSide,
    });
    scene.add(new THREE.Mesh(geometry, material));
    triangles += g.triangles;
  }
  return { scene, triangles };
}

function groupMeshes(meshes: readonly Mesh3D[], byIndex: ReadonlyMap<number, ResourceInfo>): Map<string, Group> {
  const groups = new Map<string, Group>();
  for (const m of meshes) {
    const opacity = Math.min(1, Math.max(0, m.opacity));
    const res = byIndex.get(m.texture) ?? null;
    let key: string;
    let mode: Group["mode"] = "colour";
    if (res?.image?.length) {
      key = `image|${m.texture}|${opacity}`;
      mode = "image";
    } else if (res?.preview?.length) {
      key = `preview|${m.texture}|${opacity}`;
      mode = "preview";
    } else {
      key = `colour|${m.color}|${opacity}`;
    }
    let g = groups.get(key);
    if (!g) {
      g = {
        mode,
        colour: mode === "image" ? "#ffffff" : m.color,
        fallback: m.color,
        opacity,
        res: mode === "colour" ? null : res,
        parts: [],
        triangles: 0,
      };
      groups.set(key, g);
    }
    g.parts.push(m);
    g.triangles += Math.floor(m.triangles.length / 9);
  }
  return groups;
}

/** Positions, flat normals and (for a picture) texture coordinates of a group, in the scene's space (sceneGroup). */
function fillGroup(g: Group, offset: Vec3, k: number): { position: Float32Array; normal: Float32Array; uv: Float32Array | null } {
  const size = g.res?.imageSize && g.res.imageSize > 0 ? g.res.imageSize : DEFAULT_IMAGE_MM;
  const parts: ScenePart[] = g.parts.map((m) => ({ triangles: m.triangles, recessed: Boolean(m.recessed) }));
  return sceneGroup(parts, offset, k, g.mode === "image" ? size : null);
}

/** The picture of a texture resource, repeating as the 3D view repeats it, or null when it does not decode. */
async function imageTexture(res: ResourceInfo): Promise<THREE.Texture | null> {
  if (!res.image?.length) return null;
  try {
    const bitmap = await textureBitmap({ ...res, image: res.image });
    const tex = new THREE.Texture(bitmap);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

/** The average colour of the middle of a texture's preview (its swatch), as a CSS hex colour, or null. */
async function previewColour(res: ResourceInfo): Promise<string | null> {
  if (!res.preview?.length) return null;
  try {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(res.preview)], { type: res.previewMime }));
    const size = 16;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, bitmap.width * 0.3, bitmap.height * 0.3, bitmap.width * 0.4, bitmap.height * 0.4, 0, 0, size, size);
    bitmap.close();
    const px = ctx.getImageData(0, 0, size, size).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      r += px[i];
      g += px[i + 1];
      b += px[i + 2];
      n++;
    }
    if (n === 0) return null;
    return `#${hex(r / n)}${hex(g / n)}${hex(b / n)}`;
  } catch {
    return null;
  }
}

function hex(v: number): string {
  return Math.round(v).toString(16).padStart(2, "0");
}
