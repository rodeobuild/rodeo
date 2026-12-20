// Made-up scenes for the glTF writer's route checks (gltfExportRoute.check.ts and its children): no check of its own.

import { readFileSync } from "node:fs";
import { openVwx } from "@rodeo.build/vwx";
import { gatherGlb, type GlbScene } from "./write.ts";

/** What a route check times: a made-up scene (`meshes` meshes of about `perMesh` numbers) or a public sample's layers. */
export interface SceneSpec {
  meshes?: number;
  perMesh?: number;
  file?: string;
}

const COLOURS = ["#c08040", "#8cf", "#ffffff", "#336699", "#a0a0a0"];

/**
 * A made-up scene of `meshes` meshes of about `perMesh` numbers each (whole triangles, finite, shared corners), in layers
 * of up to 200 meshes, named "Part k", in five colours, every seventh mesh see-through.
 */
export function madeUp(meshes: number, perMesh: number): GlbScene {
  let seed = 7;
  const r = (): number => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 4294967296;
  };
  const tris = Math.max(1, Math.round(perMesh / 9));
  const groups: GlbScene["groups"] = [];
  for (let k = 0; k < meshes; k++) {
    if (k % 200 === 0) groups.push({ name: `Layer ${groups.length + 1}`, meshes: [] });
    groups[groups.length - 1]!.meshes.push({
      name: `Part ${k}`,
      color: COLOURS[k % COLOURS.length]!,
      opacity: k % 7 === 6 ? 0.5 : 1,
      triangles: Float32Array.from({ length: tris * 9 }, (_, i) => (i % 9 < 3 ? Math.round((r() * 2 - 1) * 4000) : Math.round((r() * 2 - 1) * 4000) / 4)),
    });
  }
  return { groups };
}

/** A sample's scene as the export gathers it: every layer of the drawing. */
export function sampleScene(path: string): GlbScene {
  const doc = openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop()!).doc;
  return gatherGlb(doc, new Set(doc.layers().map((l) => l.id)));
}

export function sceneOf(spec: SceneSpec): GlbScene {
  return spec.file !== undefined ? sampleScene(spec.file) : madeUp(spec.meshes!, spec.perMesh!);
}
