// A point cloud read from a scan file (LAS, E57), and its conversion to the mesh reader's shape. A cloud
// holds each point's position in the file's units (metres for both formats, unless the file says
// otherwise), with its colour and intensity where the file has them. cloudToMeshFile puts the points
// into a MeshFile's tree, one tag per LAS classification (ground, vegetation, buildings), so the import
// makes each its own class. Colour and intensity are not drawn yet: Rodeo has no point object that
// shows them, so they stay on the cloud.

import { NO_WASM } from "@rodeo.build/format";
import type { MeshFile, MeshTreeNode } from "./meshFile.ts";
import { wasm } from "./wasm.ts";

export interface PointCloud {
  /** the file's version, as it names it: "LAS 1.2", "E57 1.0" */
  version: string;
  /** the points in the file */
  count: number;
  /** x, y, z per point, in the file's units */
  xyz: Float64Array;
  /** 0..255, three per point, when the file has colour */
  rgb?: Uint8Array;
  intensity?: Uint16Array;
  /** LAS classification codes, one per point */
  classification?: Uint8Array;
  /** millimetres per unit of `xyz` */
  mm: number;
  /** the coordinate system the file names: WKT text, or a GeoTIFF key summary */
  crs?: string;
  /** what the reader could not read or had to leave out, in the file's own terms */
  warnings: string[];
}

/** The ASPRS names of the classification codes the LAS 1.4 table gives; other codes are "Class N". */
const ASPRS_NAMES: readonly string[] = [
  "Created, never classified",
  "Unclassified",
  "Ground",
  "Low Vegetation",
  "Medium Vegetation",
  "High Vegetation",
  "Building",
  "Low Point (noise)",
  "Model Key-point",
  "Water",
  "Rail",
  "Road Surface",
  "Overlap Points",
  "Wire - Guard (Shield)",
  "Wire - Conductor (Phase)",
  "Transmission Tower",
  "Wire-structure Connector (Insulator)",
  "Bridge Deck",
  "High Noise",
];

/** The class name a LAS classification code is shown under. */
export function classificationName(code: number): string {
  return ASPRS_NAMES[code] ?? `Class ${code}`;
}

/**
 * The cloud as a MeshFile with its points in the tree's top node, each with the tag of its
 * classification ("Points" when the file has none). At most `cap` points are kept, by an even stride
 * through the file, and a warning says how many of how many were kept.
 */
export function cloudToMeshFile(cloud: PointCloud, cap = 100_000): MeshFile {
  const out = wasm.call(1410, [cloud, cap]);
  return out === NO_WASM ? cloudToMeshFileTs(cloud, cap) : (out as MeshFile);
}

/** The TypeScript body of cloudToMeshFile: the fallback (no module, or a hand-off). */
export function cloudToMeshFileTs(cloud: PointCloud, cap = 100_000): MeshFile {
  const n = Math.floor(cloud.xyz.length / 3);
  const stride = Math.max(1, Math.ceil(n / cap));
  const warnings = [...cloud.warnings];
  if (stride > 1) warnings.push(`kept 1 in ${stride} of the ${n} points`);
  const names = new Map<number, string>();
  const points: { at: number[]; tag: string }[] = [];
  for (let i = 0; i < n; i += stride) {
    const tag = cloud.classification ? nameFor(names, cloud.classification[i]) : "Points";
    points.push({ at: [cloud.xyz[i * 3], cloud.xyz[i * 3 + 1], cloud.xyz[i * 3 + 2]], tag });
  }
  const top: MeshTreeNode = { parts: [], groups: [], instances: [], points };
  return { parts: [], skipped: {}, frame: { mm: cloud.mm, yUp: false }, tree: { symbols: [], top }, warnings };
}

function nameFor(cache: Map<number, string>, code: number): string {
  let name = cache.get(code);
  if (name === undefined) {
    name = classificationName(code);
    cache.set(code, name);
  }
  return name;
}
