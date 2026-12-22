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

import { previewOfClouds as cloudsOf, previewOfMeshes as meshesOf } from "@rodeo.build/geom/previewMesh";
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
 * every n-th point past `limit`; null when there are none. The clustering and the placing are in @rodeo.build/geom
 * (previewMesh.ts there, geom.wasm module 73).
 */
export function previewOfClouds(clouds: readonly Pick<PlacedCloud, "matrix" | "points" | "colour">[], limit = PREVIEW_POINTS): { points: Float32Array; colors: Uint8Array; thinned: boolean } | null {
  return cloudsOf(clouds, limit);
}

/** The preview of these meshes: all their triangles when they fit in `limit`, otherwise simplified to fit (@rodeo.build/geom). */
export function previewOfMeshes(list: readonly Pick<Mesh3D, "triangles" | "color">[], limit = previewLimit()): PreviewMesh | null {
  return meshesOf(list, limit);
}
