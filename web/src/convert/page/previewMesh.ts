// The triangles a preview draws: the converter page's 3D view and its pictures (worker.ts), and the chat viewer's
// (mcpviewer/read.ts). They are the model on the visible design layers, in millimetres, with a colour per vertex.
//
// A model of more than PREVIEW_TRIANGLES is drawn simplified, not cut short. Its corners are snapped to the middles
// of a grid's cells, and a triangle whose corners fall in fewer than three cells goes (vertex clustering). The grid
// starts finer than a picture shows and grows coarser until what is left fits. So every object keeps its place in the
// picture, a dense one with less detail. Cutting the list short at the limit left out whole objects at its end: a
// big SketchUp model's furniture, whose components come after its walls, was missing from the Original and the
// converted pictures alike, though the file held it.
//
// A drawing's point clouds come as dots beside the triangles, each placed by its object's matrix in its Colour
// setting's colours; past PREVIEW_POINTS every n-th point is kept, which a cloud's even spread hides.
//
// No DOM and no worker globals, so the worker and the viewer's page both import it.

import { coloursOf } from "@rodeo.build/vwx/cloudObject";
import type { Mesh3D, PlacedCloud } from "@rodeo.build/vwx/types";
import type { HeadlessDrawing } from "../index.ts";
import type { PreviewMesh } from "./preview3d.ts";

/**
 * The most triangles a preview draws on a computer; a bigger model is drawn simplified to this many or fewer. A
 * triangle costs the page about 108 bytes (corners, colours and the normals three.js adds) and the graphics card as
 * much again, so 4 million is about 430 MB each.
 */
export const PREVIEW_TRIANGLES = 4_000_000;
/** The most on a phone or tablet, or a machine that says it has less than 8 GB of memory. */
export const PREVIEW_TRIANGLES_SMALL = 1_500_000;

/**
 * The most points a preview draws on a computer, and on a small device. A point costs the page 15 bytes and the
 * graphics card as much, so 4 million is 60 MB each; past it every n-th point of the clouds is kept.
 */
export const PREVIEW_POINTS = 4_000_000;
export const PREVIEW_POINTS_SMALL = 1_000_000;

/** True on a phone or tablet, or a machine that says it has less than 8 GB of memory. */
function smallDevice(): boolean {
  const nav = (globalThis as { navigator?: { deviceMemory?: number; userAgent?: string } }).navigator;
  if (typeof nav?.deviceMemory === "number" && nav.deviceMemory < 8) return true;
  return /Android|iPhone|iPad|Mobile/.test(nav?.userAgent ?? "");
}

/** The preview limit for the device this runs on: PREVIEW_TRIANGLES, or PREVIEW_TRIANGLES_SMALL on a small one. */
export function previewLimit(): number {
  return smallDevice() ? PREVIEW_TRIANGLES_SMALL : PREVIEW_TRIANGLES;
}
/** the first grid's cell, as a share of the model's longest side: far finer than a picture shows */
const FIRST_CELL = 1 / 4096;
/** the most times the grid is made twice as coarse before it fits (2^40 cells is past any model's size) */
const DOUBLINGS = 40;
/** the halvings between the last grid that didn't fit and the first that did, to keep as much detail as fits */
const HALVINGS = 4;

/**
 * The model's triangles on the visible design layers; null when there is nothing to draw. A hidden layer's model
 * is not drawn, so a drawing with every design layer hidden shows its plan and no 3D; a class that is hidden hides
 * its pieces, as in the plan (a frozen DXF layer is such a class once read back).
 */
export function previewMesh(drawing: HeadlessDrawing, limit = previewLimit(), pointLimit = smallDevice() ? PREVIEW_POINTS_SMALL : PREVIEW_POINTS): PreviewMesh | null {
  const doc = drawing.session.doc;
  const shown = new Set(doc.layers().filter((l) => l.kind === "design" && l.visibility !== "hidden").map((l) => l.id));
  const hiddenClasses = new Set(doc.classes().filter((c) => c.visibility === "hidden").map((c) => c.index));
  const mesh = previewOfMeshes(doc.model3d().filter((m) => shown.has(m.layerId) && !hiddenClasses.has(m.classIndex)), limit);
  const dots = previewOfClouds(doc.pointClouds().filter((c) => shown.has(c.layerId) && !hiddenClasses.has(c.classIndex)), pointLimit);
  if (!dots) return mesh;
  const base = mesh ?? { positions: new Float32Array(0), colors: new Float32Array(0), triangles: 0, simplified: false };
  return { ...base, simplified: base.simplified || dots.thinned, points: dots.points, pointColors: dots.colors };
}

/**
 * The clouds' points, placed by their matrices (mm), with their colours as each cloud's Colour setting gives them;
 * every n-th point past `limit`; null when there are none.
 */
export function previewOfClouds(clouds: readonly Pick<PlacedCloud, "matrix" | "points" | "colour">[], limit = PREVIEW_POINTS): { points: Float32Array; colors: Uint8Array; thinned: boolean } | null {
  const total = clouds.reduce((n, c) => n + c.points.count, 0);
  if (total === 0) return null;
  const stride = Math.max(1, Math.ceil(total / Math.max(1, limit)));
  const count = clouds.reduce((n, c) => n + Math.ceil(c.points.count / stride), 0);
  const points = new Float32Array(count * 3);
  const colors = new Uint8Array(count * 3);
  let k = 0;
  for (const c of clouds) {
    const m = c.matrix;
    const xyz = c.points.xyz;
    const rgb = coloursOf(c.points, c.colour);
    for (let i = 0; i < c.points.count; i += stride) {
      const x = xyz[i * 3];
      const y = xyz[i * 3 + 1];
      const z = xyz[i * 3 + 2];
      points[k * 3] = m[9] + x * m[0] + y * m[3] + z * m[6];
      points[k * 3 + 1] = m[10] + x * m[1] + y * m[4] + z * m[7];
      points[k * 3 + 2] = m[11] + x * m[2] + y * m[5] + z * m[8];
      colors[k * 3] = rgb[i * 3];
      colors[k * 3 + 1] = rgb[i * 3 + 1];
      colors[k * 3 + 2] = rgb[i * 3 + 2];
      k++;
    }
  }
  return { points, colors, thinned: stride > 1 };
}

/** The preview of these meshes: all their triangles when they fit in `limit`, otherwise simplified to fit. */
export function previewOfMeshes(list: readonly Pick<Mesh3D, "triangles" | "color">[], limit = previewLimit()): PreviewMesh | null {
  const meshes = list.filter((m) => m.triangles.length >= 9);
  const total = meshes.reduce((n, m) => n + Math.floor(m.triangles.length / 9), 0);
  if (total === 0) return null;
  if (total <= limit) return firstTriangles(meshes, total);
  return snapped(meshes, limit) ?? { ...firstTriangles(meshes, limit), simplified: true };
}

/** The first `count` triangles of the meshes, in their order, as they are. */
function firstTriangles(meshes: readonly Pick<Mesh3D, "triangles" | "color">[], count: number): PreviewMesh {
  const positions = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  let done = 0;
  for (const m of meshes) {
    if (done >= count) break;
    const n = Math.min(Math.floor(m.triangles.length / 9), count - done);
    positions.set(m.triangles.subarray(0, n * 9), done * 9);
    const [r, g, b] = rgbOf(m.color);
    for (let i = done * 9; i < (done + n) * 9; i += 3) {
      colors[i] = r;
      colors[i + 1] = g;
      colors[i + 2] = b;
    }
    done += n;
  }
  return { positions, colors, triangles: count, simplified: false };
}

/**
 * The meshes on the finest grid whose triangles spanning three cells fit in `limit`, each corner at its cell's
 * middle; null when the model has no size or no grid keeps a triangle.
 */
function snapped(meshes: readonly Pick<Mesh3D, "triangles" | "color">[], limit: number): PreviewMesh | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const m of meshes) {
    const t = m.triangles;
    const end = t.length - (t.length % 9);
    for (let i = 0; i < end; i += 3) {
      const x = t[i];
      const y = t[i + 1];
      const z = t[i + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
  }
  const side = Math.max(x1 - x0, y1 - y0, z1 - z0);
  if (!(side > 0) || !Number.isFinite(side)) return null;
  const origin = [x0, y0, z0] as const;

  let cell = side * FIRST_CELL;
  let count = kept(meshes, origin, cell, null);
  if (count > limit) {
    // the last grid too fine to fit and the first that fits: doubled until one fits, then halved between the two
    let fine = cell;
    cell *= 2;
    count = kept(meshes, origin, cell, null);
    for (let k = 0; k < DOUBLINGS && count > limit; k++) {
      fine = cell;
      cell *= 2;
      count = kept(meshes, origin, cell, null);
    }
    for (let k = 0; k < HALVINGS; k++) {
      const mid = (fine + cell) / 2;
      const n = kept(meshes, origin, mid, null);
      if (n > limit) fine = mid;
      else {
        cell = mid;
        count = n;
      }
    }
  }
  if (count === 0 || count > limit) return null;
  const positions = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  kept(meshes, origin, cell, { positions, colors });
  return { positions, colors, triangles: count, simplified: true };
}

/**
 * How many triangles keep three cells of a grid of `cell` from `origin`; with `into`, they are written there in
 * order, each corner at its cell's middle and coloured as its mesh.
 */
function kept(
  meshes: readonly Pick<Mesh3D, "triangles" | "color">[],
  origin: readonly [number, number, number],
  cell: number,
  into: { positions: Float32Array; colors: Float32Array } | null,
): number {
  const [x0, y0, z0] = origin;
  const per = 1 / cell;
  let n = 0;
  for (const m of meshes) {
    const t = m.triangles;
    const end = t.length - (t.length % 9);
    const rgb = into ? rgbOf(m.color) : null;
    for (let i = 0; i < end; i += 9) {
      const ax = Math.floor((t[i] - x0) * per);
      const ay = Math.floor((t[i + 1] - y0) * per);
      const az = Math.floor((t[i + 2] - z0) * per);
      const bx = Math.floor((t[i + 3] - x0) * per);
      const by = Math.floor((t[i + 4] - y0) * per);
      const bz = Math.floor((t[i + 5] - z0) * per);
      const cx = Math.floor((t[i + 6] - x0) * per);
      const cy = Math.floor((t[i + 7] - y0) * per);
      const cz = Math.floor((t[i + 8] - z0) * per);
      // two corners in one cell: the triangle shrinks to a line or a point
      if ((ax === bx && ay === by && az === bz) || (ax === cx && ay === cy && az === cz) || (bx === cx && by === cy && bz === cz)) continue;
      if (into && rgb) {
        const o = n * 9;
        const p = into.positions;
        p[o] = x0 + (ax + 0.5) * cell;
        p[o + 1] = y0 + (ay + 0.5) * cell;
        p[o + 2] = z0 + (az + 0.5) * cell;
        p[o + 3] = x0 + (bx + 0.5) * cell;
        p[o + 4] = y0 + (by + 0.5) * cell;
        p[o + 5] = z0 + (bz + 0.5) * cell;
        p[o + 6] = x0 + (cx + 0.5) * cell;
        p[o + 7] = y0 + (cy + 0.5) * cell;
        p[o + 8] = z0 + (cz + 0.5) * cell;
        for (let k = o; k < o + 9; k += 3) {
          into.colors[k] = rgb[0];
          into.colors[k + 1] = rgb[1];
          into.colors[k + 2] = rgb[2];
        }
      }
      n++;
    }
  }
  return n;
}

/** The red, green and blue of a CSS hex colour, 0 to 1; a light grey for one it can't read. */
function rgbOf(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.8, 0.8, 0.8];
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
