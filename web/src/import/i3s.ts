// Esri Indexed 3D Scene Layer (I3S) in a Scene Layer Package (.slpk, a zip of the layer's JSON and binary resources).
// Read: the layer's JSON (3dSceneLayer.json), the node pages (nodepages/N.json), and the geometry of each leaf node
// (the finest level of detail) when it is uncompressed: a mesh's positions, relative to the node's oriented bounding
// box centre, as triangles taken three vertices at a time. Global layers (WGS 84, wkid 4326 or 4490) are in ECEF
// metres from each node's centre (the spec's OBB rule), moved to a local east-north-up frame at the root node's centre.
// Not read yet, and counted: LEPCC point clouds (encoding lepcc-xyz), Draco-compressed meshes, textures, features.
// Spec: github.com/Esri/i3s-spec (docs/1.10 and docs/2.0: 3DSceneLayer, nodePage, geometryBuffer, obb).

import { gunzip } from "./gzip.ts";
import { applyPoint, ecefOf, enuMatrix, type Mat } from "./tiles3d.ts";
import type { MeshFile, MeshPart } from "./mesh.ts";
import { unzip } from "./zip.ts";

type Json = Record<string, unknown>;

const decoder = new TextDecoder();

/** a resource's bytes: the file as named, or its .gz (a gzipped resource is inflated; any gzip magic is inflated) */
function resourceOf(entries: Map<string, () => Uint8Array>, path: string): Uint8Array | null {
  const read = (name: string): Uint8Array | null => {
    const get = entries.get(name);
    if (!get) return null;
    const b = get();
    return b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b ? gunzip(b) : b;
  };
  return read(path) ?? read(`${path}.gz`);
}

function jsonOf(bytes: Uint8Array): Json {
  return JSON.parse(decoder.decode(bytes)) as Json;
}

/** the byte size of an I3S value type */
const TYPE_BYTES: Record<string, number> = { Float32: 4, Float64: 8, UInt8: 1, UInt16: 2, UInt32: 4, UInt64: 8, Int16: 2, Int32: 4, Int64: 8 };

function vec(v: unknown): number[] | null {
  return Array.isArray(v) && v.length >= 3 ? [Number(v[0]), Number(v[1]), Number(v[2])] : null;
}

function skip(skipped: Record<string, number>, kind: string, n = 1): void {
  skipped[kind] = (skipped[kind] ?? 0) + n;
}

/**
 * A Scene Layer Package as a MeshFile: each leaf node's uncompressed triangles (a mesh layer) or points (an uncompressed
 * point cloud) come in as parts or tree points, z up, in metres. A global layer (WGS 84) is moved to a local
 * east-north-up frame at the root node's centre; a local layer keeps its own coordinates (the import moves a far
 * model's middle to the origin, as for the XML readers).
 */
export function readI3s(bytes: Uint8Array, name: string): MeshFile {
  let entries: Map<string, () => Uint8Array>;
  try {
    entries = unzip(bytes);
  } catch {
    throw new Error(`${name} is not a Scene Layer Package (.slpk): it is not a zip archive`);
  }
  const layerBytes = resourceOf(entries, "3dSceneLayer.json");
  if (!layerBytes) throw new Error(`${name} has no 3dSceneLayer.json: it is not an I3S scene layer package`);
  const layer = jsonOf(layerBytes);
  const store = (layer.store ?? {}) as Json;
  const index = (store.index ?? {}) as Json;
  const perPage = Number(index.nodesPerPage ?? 64);
  const sr = (layer.spatialReference ?? {}) as Json;
  const wkid = Number(sr.latestWkid ?? sr.wkid ?? 0);
  const global = wkid === 4326 || wkid === 4490;
  const layerType = String(layer.layerType ?? "");
  const schema = (store.defaultGeometrySchema ?? {}) as Json;
  const geometryDefinitions = (layer.geometryDefinitions ?? []) as Json[];
  const warnings: string[] = [];
  const skipped: Record<string, number> = {};
  // a layer's type says what its geometry is: points, or triangles (IntegratedMesh, 3DObject and their buildings)
  if (layerType !== "PointCloud" && layerType !== "IntegratedMesh" && layerType !== "3DObject") warnings.push(`layer type ${layerType || "unknown"} read as a mesh layer`);

  const pageCache = new Map<number, Json[]>();
  const nodeAt = (i: number): Json | null => {
    const page = Math.floor(i / perPage);
    let nodes = pageCache.get(page);
    if (!nodes) {
      const b = resourceOf(entries, `nodepages/${page}.json`);
      nodes = b ? ((jsonOf(b).nodes as Json[] | undefined) ?? []) : [];
      pageCache.set(page, nodes);
    }
    return nodes[i % perPage] ?? null;
  };

  // the leaves: the finest level of detail (a node with no children), walked from the root (node 0)
  const leaves: { index: number; node: Json }[] = [];
  const seen = new Set<number>();
  const stack: number[] = [0];
  while (stack.length) {
    const i = stack.pop()!;
    if (seen.has(i)) continue;
    seen.add(i);
    const node = nodeAt(i);
    if (!node) continue;
    const kids: number[] = Array.isArray(node.children)
      ? (node.children as number[])
      : node.childCount
        ? Array.from({ length: Number(node.childCount) }, (_, k) => Number(node.firstChild) + k)
        : [];
    if (kids.length === 0) leaves.push({ index: i, node });
    else stack.push(...kids);
  }
  if (leaves.length === 0) throw new Error(`${name} has no nodes`);

  // a global layer's frame: the root node's centre (ECEF of its lon, lat, height), and east-north-up there
  const root = nodeAt(0);
  const rootCentre = root ? vec((root.obb as Json | undefined)?.center) : null;
  let L: Mat | null = null;
  if (global) {
    const c = rootCentre ?? vec((leaves[0].node.obb as Json | undefined)?.center);
    if (c) L = enuMatrix(ecefOf((c[0] * Math.PI) / 180, (c[1] * Math.PI) / 180, c[2]));
  }

  const parts: MeshPart[] = [];
  const points: { at: number[]; tag?: string }[] = [];
  const pointEncoding = String(schema.encoding ?? "none");
  for (const { index, node } of leaves) {
    const centre = vec((node.obb as Json | undefined)?.center);
    if (!centre) {
      skip(skipped, "leaf without a bounding box");
      continue;
    }
    // a node's centre in the layer's frame: the ECEF point of a global layer's lon and lat, or the CRS's own coordinates
    const origin = global ? ecefOf((centre[0] * Math.PI) / 180, (centre[1] * Math.PI) / 180, centre[2]) : centre;
    const toLocal = (p: number[]): number[] => (L ? applyPoint(L, p[0], p[1], p[2]) : p);
    const at = (dx: number, dy: number, dz: number): number[] => toLocal([origin[0] + dx, origin[1] + dy, origin[2] + dz]);

    if (layerType === "PointCloud") {
      if (pointEncoding !== "none" && pointEncoding !== "") {
        skip(skipped, `compressed leaf (${pointEncoding})`);
        continue;
      }
      const position = (schema.vertexAttributes as Json | undefined)?.position as Json | undefined;
      const count = Number((node.vertexCount as number | undefined) ?? 0);
      const bytesOf = Number(TYPE_BYTES[String(position?.valueType ?? "Float64")] ?? 8);
      const data = resourceOf(entries, `nodes/${node.resourceId ?? index}/geometries/0.bin`);
      if (!data || count === 0) {
        skip(skipped, "leaf without geometry");
        continue;
      }
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const stride = bytesOf * 3;
      for (let k = 0; k < count && k * stride + stride <= data.length; k++) {
        const q = at(
          dv.getFloat64(k * stride, true),
          dv.getFloat64(k * stride + bytesOf, true),
          dv.getFloat64(k * stride + 2 * bytesOf, true),
        );
        points.push({ at: q });
      }
      continue;
    }

    // a mesh: the node's geometry, through its layer definition; buffer 0 is the uncompressed one the spec requires
    const mesh = (node.mesh ?? {}) as Json;
    const geo = (mesh.geometry ?? {}) as Json;
    const def = geometryDefinitions[Number(geo.definition ?? 0)] as Json | undefined;
    const buffer = (def?.geometryBuffers as Json[] | undefined)?.[0];
    if (!buffer || buffer.compressedAttributes !== undefined) {
      skip(skipped, "compressed leaf (Draco or other compressed attributes)");
      continue;
    }
    const data = resourceOf(entries, `nodes/${geo.resource ?? index}/geometries/${geo.definition ?? 0}.bin`);
    if (!data) {
      skip(skipped, "leaf without geometry");
      continue;
    }
    const vertexCount = Number(geo.vertexCount ?? 0);
    const offset = Number(buffer.offset ?? 0);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (offset + vertexCount * 12 > data.length || vertexCount < 3) {
      skip(skipped, "leaf with a short geometry");
      continue;
    }
    const v: number[] = new Array(vertexCount * 3);
    for (let k = 0; k < vertexCount; k++) {
      const q = at(dv.getFloat32(offset + k * 12, true), dv.getFloat32(offset + k * 12 + 4, true), dv.getFloat32(offset + k * 12 + 8, true));
      v[k * 3] = q[0];
      v[k * 3 + 1] = q[1];
      v[k * 3 + 2] = q[2];
    }
    const faces: number[][] = [];
    for (let t = 0; t + 2 < vertexCount; t += 3) faces.push(v.slice(t * 3, t * 3 + 9));
    parts.push({ name: `node ${index}`, faces });
  }

  if (Object.keys(skipped).length) warnings.push(`left out: ${Object.entries(skipped).map(([k, n]) => `${n} ${k}`).join(", ")}`);
  if (global) warnings.push("global layer: moved to a local east-north-up frame at the root node's centre");
  if (!global && wkid) warnings.push(`local layer (wkid ${wkid}): coordinates are the layer's own, in metres`);
  if (!parts.length && !points.length) throw new Error(`${name}: no geometry could be read (${Object.entries(skipped).map(([k, n]) => `${n} ${k}`).join(", ") || "none"})`);
  const frame = { mm: 1000, yUp: false };
  const common = { skipped, frame, warnings };
  if (points.length) return { ...common, parts: [], tree: { symbols: [], top: { parts, groups: [], instances: [], points } } };
  return { ...common, parts };
}
