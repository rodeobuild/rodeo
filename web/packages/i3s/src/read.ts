// Esri Indexed 3D Scene Layer (I3S) in a Scene Layer Package (.slpk, a zip of the layer's JSON and binary resources).
// Read: the layer's JSON (3dSceneLayer.json), the nodes (through node pages nodepages/N.json, or through each node's
// 3dNodeIndexDocument.json as in the 1.6 and 1.7 packages that have no pages), and the geometry of each leaf node (the
// finest level of detail) when it is uncompressed: a mesh's positions as triangles taken three vertices at a time.
// Positions are offsets from the node's centre in the vertex CRS: metres for a projected layer (its own CRS); for a
// geographic layer (vertexCRS EPSG 4326) x and y are degrees of longitude and latitude and z is metres of height, and
// they are moved to a local east-north-up frame at the root node's centre.
// Not read yet, and counted: LEPCC point clouds (encoding lepcc-xyz). Textures are not applied
// (counted in the notes); feature colours are not read.
// Spec: github.com/Esri/i3s-spec (docs/1.10 and docs/2.0: 3DSceneLayer, nodePage, geometryBuffer, obb).

import { gunzip } from "@rodeo.build/codecs";
import { applyPoint, ecefOf, enuMatrix, type Mat } from "@rodeo.build/3dtiles";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { unzip } from "@rodeo.build/codecs";

type Json = Record<string, unknown>;

const decoder = new TextDecoder();

/** the Web Mercator spatial references (EPSG 3857 and Esri's older ids for it) */
const MERCATOR: ReadonlySet<number> = new Set([3857, 102100, 102113, 900913]);
/** Web Mercator's sphere radius (m) */
const EARTH_RADIUS = 6378137;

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

/**
 * the byte size of an I3S value type; a type the file names that is not one of these (constructor, toString) reads as
 * unknown, not as an Object.prototype member (which would add a function to a size)
 */
const TYPE_BYTES: Record<string, number> = Object.assign(Object.create(null) as Record<string, number>, {
  Float32: 4,
  Float64: 8,
  UInt8: 1,
  UInt16: 2,
  UInt32: 4,
  UInt64: 8,
  Int16: 2,
  Int32: 4,
  Int64: 8,
});

/** the EPSG code at the end of a CRS URL ("http://www.opengis.net/def/crs/EPSG/0/4326"), or 0 */
function wkidOf(crs: unknown): number {
  const m = /EPSG\/0\/(\d+)$/.exec(String(crs ?? ""));
  return m ? Number(m[1]) : 0;
}

function vec(v: unknown): number[] | null {
  return Array.isArray(v) && v.length >= 3 ? [Number(v[0]), Number(v[1]), Number(v[2])] : null;
}

/** a node's centre: its oriented box's centre (pages) or its bounding sphere's centre (index documents) */
function centreOf(node: Json): number[] | null {
  const obb = node.obb as Json | undefined;
  return vec(obb?.center) ?? vec((node.mbs as unknown[] | undefined)?.slice(0, 3));
}

function skip(skipped: Record<string, number>, kind: string, n = 1): void {
  skipped[kind] = (skipped[kind] ?? 0) + n;
}

/**
 * A Scene Layer Package as a MeshFile: each leaf node's uncompressed triangles (a mesh layer) or points (an uncompressed
 * point cloud) come in as parts or tree points, z up, in metres. A geographic layer (WGS 84) is moved to a local
 * east-north-up frame at the root node's centre; a projected layer keeps its own coordinates (the import moves a far
 * model's middle to the origin, as for the XML readers).
 */
export function readI3s(bytes: Uint8Array, name: string, draco?: (packed: Uint8Array) => Float32Array | null): MeshFile {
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
  const vertexWkid = wkidOf(store.vertexCRS) || wkid;
  const geographic = vertexWkid === 4326 || vertexWkid === 4490;
  const layerType = String(layer.layerType ?? "");
  const schema = (store.defaultGeometrySchema ?? {}) as Json;
  const geometryDefinitions = (layer.geometryDefinitions ?? []) as Json[];
  // the nodes are either in node pages (nodepages/N.json, numbered nodes) or each has its own index document
  const pagesMode = entries.has("nodepages/0.json") || entries.has("nodepages/0.json.gz");
  const headerBytes = ((schema.header as Json[] | undefined) ?? []).reduce((n, h) => n + (TYPE_BYTES[String(h.type)] ?? 0), 0);
  const warnings: string[] = [];
  // a record with no prototype: a kind the file names (a point encoding) is a key of its own, even "__proto__"
  const skipped: Record<string, number> = Object.create(null) as Record<string, number>;
  // a layer's type says what its geometry is: points, or triangles (IntegratedMesh, 3DObject and their buildings)
  if (layerType !== "PointCloud" && layerType !== "IntegratedMesh" && layerType !== "3DObject") warnings.push(`layer type ${layerType || "unknown"} read as a mesh layer`);

  // the highest page the package holds (nodepages/N.json, or its .gz): the pages past it are missing, so their nodes are too
  const lastPage = [...entries.keys()].reduce((top, name) => {
    const m = /^nodepages\/(\d+)\.json(\.gz)?$/.exec(name);
    return m ? Math.max(top, Number(m[1])) : top;
  }, -1);
  const pageCache = new Map<number, Json[]>();
  const docCache = new Map<string, Json | null>();
  const nodeAt = (key: string): Json | null => {
    if (!pagesMode) {
      if (!docCache.has(key)) {
        const b = resourceOf(entries, `nodes/${key}/3dNodeIndexDocument.json`);
        docCache.set(key, b ? jsonOf(b) : null);
      }
      return docCache.get(key) ?? null;
    }
    const i = Number(key);
    const page = Math.floor(i / perPage);
    let nodes = pageCache.get(page);
    if (!nodes) {
      const b = resourceOf(entries, `nodepages/${page}.json`);
      nodes = b ? ((jsonOf(b).nodes as Json[] | undefined) ?? []) : [];
      pageCache.set(page, nodes);
    }
    return nodes[i % perPage] ?? null;
  };
  const childKeysOf = (node: Json): string[] => {
    if (Array.isArray(node.children)) {
      return (node.children as unknown[]).map((c) => {
        if (typeof c === "object" && c !== null) {
          const o = c as Json;
          return String(o.id ?? String(o.href ?? "").split("/").pop());
        }
        return String(c);
      });
    }
    if (node.childCount && pagesMode) {
      // a child whose page the package does not hold has no node, so only the children on the pages it holds are named:
      // a count past them would run for minutes (or out of memory) on a file that gives a huge childCount
      if (!(perPage > 0) || !Number.isFinite(perPage)) return [];
      const reach = (lastPage + 1) * perPage - Number(node.firstChild);
      const held = Number.isNaN(reach) ? 0 : Math.max(0, Math.ceil(reach));
      const count = Math.max(0, Math.min(Math.floor(Number(node.childCount)), held));
      return Array.from({ length: Number.isNaN(count) ? 0 : count }, (_, k) => String(Number(node.firstChild) + k));
    }
    return [];
  };

  // the leaves: the finest level of detail (a node with no children), walked from the root
  const rootKey = pagesMode ? "0" : "root";
  const leaves: { key: string; node: Json }[] = [];
  const seen = new Set<string>();
  const stack: string[] = [rootKey];
  while (stack.length) {
    const key = stack.pop()!;
    if (seen.has(key)) continue;
    seen.add(key);
    const node = nodeAt(key);
    if (!node) continue;
    const kids = childKeysOf(node);
    if (kids.length === 0) leaves.push({ key, node });
    else stack.push(...kids);
  }
  if (leaves.length === 0) throw new Error(`${name} has no nodes`);

  // the root's frame: a geographic layer's root centre (lon, lat degrees and height), and east-north-up there
  const root = nodeAt(rootKey);
  // (a root that is not a node, false or 0 for instance, gives no centre: `root && ...` would leave the false itself)
  const rootCentre: number[] | null = (root ? centreOf(root) : null) ?? centreOf(leaves[0].node);
  let L: Mat | null = null;
  if (geographic && rootCentre) L = enuMatrix(ecefOf((rootCentre[0] * Math.PI) / 180, (rootCentre[1] * Math.PI) / 180, rootCentre[2]));
  // Web Mercator stretches plan sizes by 1 / cos(latitude): a Mercator layer's x and y are scaled about the root's centre
  // by the cosine at its latitude, so its buildings come in at their true size (heights are metres already)
  const mercator = !geographic && MERCATOR.has(vertexWkid) && rootCentre !== null;
  const shrink = mercator ? Math.cos(2 * Math.atan(Math.exp(rootCentre[1] / EARTH_RADIUS)) - Math.PI / 2) : 1;

  const parts: MeshPart[] = [];
  const points: { at: number[]; tag?: string }[] = [];
  const pointEncoding = String(schema.encoding ?? "none");
  let textured = 0;
  for (const { key, node } of leaves) {
    const centre = centreOf(node);
    if (!centre) {
      skip(skipped, "node without a bounding box");
      continue;
    }
    // a vertex's place: lon, lat, height offsets from a geographic centre (degrees, degrees, metres), or metres in the CRS
    const at = (dx: number, dy: number, dz: number): number[] => {
      if (geographic && L) {
        const lon = (centre[0] + dx) * (Math.PI / 180);
        const lat = (centre[1] + dy) * (Math.PI / 180);
        return applyPoint(L, ...(ecefOf(lon, lat, centre[2] + dz) as [number, number, number]));
      }
      if (mercator && rootCentre) return [rootCentre[0] + (centre[0] + dx - rootCentre[0]) * shrink, rootCentre[1] + (centre[1] + dy - rootCentre[1]) * shrink, centre[2] + dz];
      return [centre[0] + dx, centre[1] + dy, centre[2] + dz];
    };

    if (layerType === "PointCloud") {
      if (pointEncoding !== "none" && pointEncoding !== "") {
        skip(skipped, `${pointEncoding === "lepcc-xyz" ? "LEPCC" : pointEncoding}-compressed node`);
        continue;
      }
      const position = (schema.vertexAttributes as Json | undefined)?.position as Json | undefined;
      const count = Number((node.vertexCount as number | undefined) ?? 0);
      const valueType = String(position?.valueType ?? "Float64");
      const data = resourceOf(entries, `nodes/${node.resourceId ?? key}/geometries/0.bin`);
      if (!data || count === 0) {
        skip(skipped, "node without geometry");
        continue;
      }
      // the positions are read as the type the layer names (Float32 or Float64; each coordinate is one read of that size)
      if (valueType !== "Float64" && valueType !== "Float32") {
        skip(skipped, `${valueType}-typed point positions`);
        continue;
      }
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const bytesOf = valueType === "Float32" ? 4 : 8;
      const coord = (at: number): number => (bytesOf === 4 ? dv.getFloat32(at, true) : dv.getFloat64(at, true));
      const stride = bytesOf * 3;
      for (let k = 0; k < count && k * stride + stride <= data.length; k++) {
        const q = at(coord(k * stride), coord(k * stride + bytesOf), coord(k * stride + 2 * bytesOf));
        points.push({ at: q });
      }
      continue;
    }

    // a mesh's geometry: pages name it through the layer's geometry definitions, whose buffers are the resource's files in
    // order (0.bin is the uncompressed one the spec requires, 1.bin a Draco one); an index document names it by href, with
    // the layer's default schema and its header
    let data: Uint8Array | null;
    let offset: number;
    let vertexCount: number;
    if (pagesMode) {
      const mesh = (node.mesh ?? {}) as Json;
      const geo = (mesh.geometry ?? {}) as Json;
      const def = geometryDefinitions[Number(geo.definition ?? 0)] as Json | undefined;
      const buffers = def?.geometryBuffers as Json[] | undefined;
      const fileOf = (buffer: number): Uint8Array | null => resourceOf(entries, `nodes/${geo.resource ?? key}/geometries/${buffer}.bin`);
      const isDraco = (b: Uint8Array | null): b is Uint8Array => b !== null && b.length >= 4 && String.fromCharCode(...b.subarray(0, 4)) === "DRAC";
      const plain = buffers?.[0] ?? undefined;
      data = plain && plain.compressedAttributes === undefined ? fileOf(0) : null;
      offset = Number(plain?.offset ?? 0);
      // the node's count, or the buffer's own header when the node has none (some 1.8 leaves)
      const headerCount = data && data.length >= 4 ? new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true) : 0;
      vertexCount = Math.floor(Number(geo.vertexCount ?? 0) || headerCount);
      // no uncompressed buffer, or Draco data in its place (a 1.8 file can hold only that, under an uncompressed definition)
      const named = plain !== undefined && plain.compressedAttributes === undefined;
      const packed = isDraco(data) ? data : named && data ? null : ([0, 1].map(fileOf).find(isDraco) ?? null);
      if (!named || packed) {
        const corners = packed && draco ? draco(packed) : null;
        if (!corners) {
          skip(skipped, "Draco-compressed node");
          continue;
        }
        data = new Uint8Array(corners.buffer);
        offset = 0;
        vertexCount = corners.length / 3;
      }
      if (mesh.material) textured++;
    } else {
      const href = String(((node.geometryData as Json[] | undefined)?.[0] as Json | undefined)?.href ?? "./geometries/0");
      data = resourceOf(entries, `nodes/${key}/${href.replace(/^\.\//, "")}.bin`);
      offset = headerBytes;
      vertexCount = data && data.length >= 4 ? new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true) : 0;
      if ((node.textureData as unknown[] | undefined)?.length) textured++;
    }
    if (!data) {
      skip(skipped, "node without geometry");
      continue;
    }
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    // an offset that is not a number (NaN reads from 0 in a DataView) or is negative is a short geometry, as is one past the data
    if (!(offset >= 0) || offset + vertexCount * 12 > data.length || vertexCount < 3) {
      skip(skipped, "node with a short geometry");
      continue;
    }
    const v = new Float64Array(vertexCount * 3);
    for (let k = 0; k < vertexCount; k++) {
      const q = at(dv.getFloat32(offset + k * 12, true), dv.getFloat32(offset + k * 12 + 4, true), dv.getFloat32(offset + k * 12 + 8, true));
      v[k * 3] = q[0];
      v[k * 3 + 1] = q[1];
      v[k * 3 + 2] = q[2];
    }
    // a face is v's numbers 9f to 9f + 9 (the triangle of each three vertices), so the part's corners are v's first run
    let nf = 0;
    for (let t = 0; t + 2 < vertexCount; t += 3) nf++;
    const starts = new Uint32Array(nf + 1);
    for (let f = 0; f <= nf; f++) starts[f] = f * 9;
    parts.push({ name: `node ${key}`, xyz: v.slice(0, nf * 9), starts });
  }

  if (Object.keys(skipped).length) warnings.push(`left out: ${Object.entries(skipped).map(([k, n]) => `${n} ${k}`).join(", ")}`);
  if (textured) warnings.push(`textures not applied on ${textured} leaves`);
  if (geographic && L) warnings.push("geographic layer (WGS 84): offsets in degrees and metres, moved to a local east-north-up frame at the root node's centre");
  if (mercator) warnings.push(`Web Mercator layer (wkid ${vertexWkid}): sizes across scaled by ${shrink.toFixed(4)} (the cosine of its latitude) to true metres about its centre`);
  else if (!geographic && wkid) warnings.push(`projected layer (wkid ${wkid}): coordinates are the layer's own, in metres`);
  if (!parts.length && !points.length) throw new Error(`${name}: no geometry could be read (${Object.entries(skipped).map(([k, n]) => `${n} ${k}`).join(", ") || "none"})`);
  const frame = { mm: 1000, yUp: false };
  const common = { skipped: { ...skipped }, frame, warnings };
  if (points.length) return { ...common, parts: [], tree: { symbols: [], top: { parts, groups: [], instances: [], points } } };
  return { ...common, parts };
}
