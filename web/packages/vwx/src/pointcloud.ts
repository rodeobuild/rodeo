// A point cloud read from a scan file (LAS, E57), and its conversion to the mesh reader's shape. A cloud
// holds each point's position in the file's units (metres for both formats, unless the file says
// otherwise), with its colour and intensity where the file has them. cloudToMeshFile puts the points
// into a MeshFile's tree as point clouds, one per LAS classification (ground, vegetation, buildings), so
// the import makes each a point-cloud object (cloudObject.ts) in a class of its own, with its colours,
// intensities and classes.

import { CLOUD_POINTS_MAX, cloudStride, NO_WASM, type MeshCloud } from "@rodeo.build/format";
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
 * The cloud as a MeshFile whose tree's top node holds it as point clouds, one for each classification code in the
 * order the codes first come in the file, each with the tag of its classification's name, its points in the file's
 * order with their colour and intensity ("Points", one cloud, when the file has no classification). At most `cap`
 * points are kept, by an even stride through the file, and a warning says how many of how many were kept.
 */
export function cloudToMeshFile(cloud: PointCloud, cap = CLOUD_POINTS_MAX): MeshFile {
  const out = wasm.call(1410, [cloud, cap]);
  return out === NO_WASM ? cloudToMeshFileTs(cloud, cap) : (out as MeshFile);
}

/** The TypeScript body of cloudToMeshFile: the fallback (no module, or a hand-off). */
export function cloudToMeshFileTs(cloud: PointCloud, cap = CLOUD_POINTS_MAX): MeshFile {
  const n = Math.floor(cloud.xyz.length / 3);
  const stride = cloudStride(n, cap);
  const warnings = [...cloud.warnings];
  if (stride > 1) warnings.push(`kept 1 in ${stride} of the ${n} points`);
  const kept = Math.ceil(n / stride);
  // how many of the kept points each code has, in the order the codes come
  const codes = cloud.classification;
  const counts = new Map<number, number>();
  if (codes) for (let i = 0; i < n; i += stride) counts.set(codes[i], (counts.get(codes[i]) ?? 0) + 1);
  else if (kept > 0) counts.set(-1, kept);
  const names = new Map<number, string>();
  const clouds = new Map<number, { cloud: MeshCloud; at: number }>();
  for (const [code, count] of counts) {
    const c: MeshCloud = { tag: code < 0 ? "Points" : nameFor(names, code), xyz: new Float64Array(count * 3) };
    if (cloud.rgb) c.rgb = new Uint8Array(count * 3);
    if (cloud.intensity) c.intensity = new Uint16Array(count);
    if (codes) c.classification = new Uint8Array(count);
    clouds.set(code, { cloud: c, at: 0 });
  }
  for (let i = 0; i < n; i += stride) {
    const into = clouds.get(codes ? codes[i] : -1)!;
    const c = into.cloud;
    const k = into.at++;
    c.xyz[k * 3] = cloud.xyz[i * 3];
    c.xyz[k * 3 + 1] = cloud.xyz[i * 3 + 1];
    c.xyz[k * 3 + 2] = cloud.xyz[i * 3 + 2];
    if (c.rgb) {
      c.rgb[k * 3] = cloud.rgb![i * 3];
      c.rgb[k * 3 + 1] = cloud.rgb![i * 3 + 1];
      c.rgb[k * 3 + 2] = cloud.rgb![i * 3 + 2];
    }
    if (c.intensity) c.intensity[k] = cloud.intensity![i];
    if (c.classification) c.classification[k] = codes![i];
  }
  const top: MeshTreeNode = { parts: [], groups: [], instances: [], clouds: [...clouds.values()].map((x) => x.cloud) };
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
