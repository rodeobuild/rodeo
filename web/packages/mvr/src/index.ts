// @rodeo.build/mvr: reads MVR (My Virtual Rig) lighting scene files: the rig's layers in order, each with its fixtures,
// trusses, supports, scene objects, video screens, projectors, groups and focus points, their placements, DMX addresses
// and 3D meshes (readMvr), and the whole rig as one MeshModel for a viewer or a converter (mvr.read). Read only. No DOM
// and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib, MeshPart } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { mvrSpec } from "./info.ts";
import { readMvr, sceneParts, type MvrScene } from "./read.ts";

export { mvrSpec } from "./info.ts";
export * from "./read.ts";

/** The scene as one MeshFile: every object's triangles, named by the object and grouped by its layer, in millimetres, z up. */
export function meshOf(scene: MvrScene): MeshFile {
  const skipped: Record<string, number> = {};
  for (const layer of scene.layers) {
    for (const o of layer.objects) {
      if (o.parts.length === 0 && o.kind !== "group") skipped[`${o.kind} without geometry`] = (skipped[`${o.kind} without geometry`] ?? 0) + 1;
    }
  }
  const parts: MeshPart[] = sceneParts(scene);
  return { parts, skipped, frame: { mm: 1, yUp: false }, warnings: [...scene.warnings] };
}

/** The rig of an MVR file as one MeshFile (readMvr gives the objects themselves, with their placements and data). */
export function mvrMesh(bytes: Uint8Array): MeshFile {
  return meshOf(readMvr(bytes));
}

/** The format with its reader: the rig as one MeshFile. */
export const mvr: FormatLib<MeshFile> = {
  ...mvrSpec,
  read: mvrMesh,
};
