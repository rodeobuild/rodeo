// Checks the I3S (Scene Layer Package) reader under Node. Run from web/:
//   npx tsx packages/i3s/src/i3s.check.ts </dev/null
// The packages are built here in code, as zips with stored and gzipped resources: a local mesh layer (metres), a global
// mesh layer (WGS 84, offsets in degrees and metres from the node centre), an uncompressed point layer, a LEPCC point layer
// (counted, not read), a Draco-style compressed mesh (counted), and the files that must be refused. With I3S_SAMPLES set
// to a folder (default: the scratch copy of PDAL's test .slpk), it reads every .slpk there and prints one row per file.

import { gzipSync } from "node:zlib";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { readI3sFile } from "./index.ts";
import { readI3s } from "./read.ts";
import { wasm } from "./wasm.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;
const enc = new TextEncoder();

type Json = Record<string, unknown>;

// ---- zip (stored entries, CRC-32) ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipOf(files: Record<string, Uint8Array>): Uint8Array {
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    local.push(lh, data);
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    central.push(ch);
    offset += lh.length + data.length;
  }
  const cdSize = central.reduce((k, c) => k + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(files).length, true);
  ev.setUint16(10, Object.keys(files).length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...local, ...central, eocd];
  const out = new Uint8Array(all.reduce((k, p) => k + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const json = (o: unknown): Uint8Array => enc.encode(JSON.stringify(o));
const gz = (b: Uint8Array): Uint8Array => new Uint8Array(gzipSync(b));
const f32 = (v: number[]): Uint8Array => new Uint8Array(new Float32Array(v).buffer);
const f64 = (v: number[]): Uint8Array => new Uint8Array(new Float64Array(v).buffer);

// ---- layers ----

/** a box of east, north and up sizes, as triangles in offsets (east, north, up) */
function boxTriangles(w: number, d: number, h: number): number[] {
  const c = (x: number, y: number, z: number) => [x * w, y * d, z * h];
  const q = [c(0, 0, 0), c(1, 0, 0), c(1, 1, 0), c(0, 1, 0), c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)];
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 6, 2, 3, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  return idx.flatMap((i) => q[i]);
}

function layer(type: string, wkid: number, extra: { store?: Json; layer?: Json } = {}): Json {
  return {
    id: 0,
    layerType: type,
    name: "test",
    spatialReference: { wkid, latestWkid: wkid },
    store: { version: "1.7", index: { nodesPerPage: 64, boundingVolumeType: "obb" }, ...(extra.store ?? {}) },
    ...(extra.layer ?? {}),
  };
}

/** the mesh layer's one geometry definition: buffer 0 uncompressed (position Float32 x3) */
const meshDefs = [{ topology: "triangle", geometryBuffers: [{ position: { type: "Float32", component: 3 } }] }];

// 1. a local mesh layer in metres: root (node 0) with one leaf (node 1) at (1000, 2000, 5); the leaf's triangles are offsets
const localLeaf = boxTriangles(4, 6, 30);
const localPackage = zipOf({
  "3dSceneLayer.json": json(layer("IntegratedMesh", 32618, { layer: { geometryDefinitions: meshDefs } })),
  "nodepages/0.json": json({
    nodes: [
      { index: 0, obb: { center: [1000, 2000, 5], halfSize: [30, 30, 30], quaternion: [0, 0, 0, 1] }, children: [1], lodThreshold: 100 },
      { index: 1, obb: { center: [1000, 2000, 5], halfSize: [30, 30, 30], quaternion: [0, 0, 0, 1] }, children: [], lodThreshold: 0, mesh: { geometry: { definition: 0, resource: 1, vertexCount: localLeaf.length / 3 } } },
    ],
  }),
  "nodes/1/geometries/0.bin": f32(localLeaf),
});
{
  const f = readI3s(localPackage, "local.slpk");
  check(f.parts.length === 1 && faceCount(f.parts[0]) === 12, `local mesh: one leaf, 12 triangles (got ${f.parts.length} parts, ${facesOfMaybe(f.parts[0]).length} faces)`);
  const xs = facesOf(f.parts[0]).flatMap((t) => t.filter((_, i) => i % 3 === 0));
  const zs = facesOf(f.parts[0]).flatMap((t) => t.filter((_, i) => i % 3 === 2));
  check(near(Math.min(...xs), 1000) && near(Math.max(...xs), 1004), `local mesh: x from the centre, 1000 to 1004 (got ${Math.min(...xs)} to ${Math.max(...xs)})`);
  check(near(Math.min(...zs), 5) && near(Math.max(...zs), 35), `local mesh: z up from the centre, 5 to 35 (got ${Math.min(...zs)} to ${Math.max(...zs)})`);
  check(f.frame?.yUp === false && f.frame?.mm === 1000, "local mesh: frame z up, metres");
}

// 2. a geographic mesh layer (vertexCRS EPSG 4326): the root and the leaf share a centre (lon -75.6, lat 40.04, height 0);
// the leaf's offsets are degrees of longitude and latitude (x, y) and metres of height (z), as the real layers store them,
// so a 4 by 6 m footprint and a 30 m box come out standing up in local east-north-up metres
const center = [-75.6, 40.04, 0];
const box = boxTriangles(4, 6, 30); // (east, north, up) sizes in metres
const degOffsets: number[] = [];
for (let i = 0; i < box.length; i += 3) {
  degOffsets.push(box[i] / (111320 * Math.cos((center[1] * Math.PI) / 180)), box[i + 1] / 110574, box[i + 2]);
}
const globalPackage = zipOf({
  "3dSceneLayer.json": json(layer("IntegratedMesh", 4326, { layer: { geometryDefinitions: meshDefs } })),
  "nodepages/0.json.gz": gz(
    json({
      nodes: [
        { index: 0, obb: { center, halfSize: [30, 30, 30], quaternion: [0, 0, 0, 1] }, children: [1], lodThreshold: 100 },
        { index: 1, obb: { center, halfSize: [30, 30, 30], quaternion: [0, 0, 0, 1] }, children: [], lodThreshold: 0, mesh: { geometry: { definition: 0, resource: 1, vertexCount: box.length / 3 } } },
      ],
    }),
  ),
  "nodes/1/geometries/0.bin.gz": gz(f32(degOffsets)),
});
{
  const f = readI3s(globalPackage, "global.slpk");
  const tris = facesOfMaybe(f.parts[0]) ?? [];
  const zs = tris.flatMap((t) => t.filter((_, i) => i % 3 === 2));
  const xs = tris.flatMap((t) => t.filter((_, i) => i % 3 === 0));
  const ys = tris.flatMap((t) => t.filter((_, i) => i % 3 === 1));
  check(tris.length === 12, `global mesh: 12 triangles from a gzipped buffer (got ${tris.length})`);
  check(near(Math.max(...zs) - Math.min(...zs), 30, 0.05), `global mesh: the box stands 30 m up in local metres (got ${Math.max(...zs) - Math.min(...zs)})`);
  check(near(Math.max(...xs) - Math.min(...xs), 4, 0.05) && near(Math.max(...ys) - Math.min(...ys), 6, 0.05), `global mesh: footprint 4 by 6 m (got ${Math.max(...xs) - Math.min(...xs)} by ${Math.max(...ys) - Math.min(...ys)})`);
  check(f.warnings?.some((w) => w.includes("east-north-up")) ?? false, "global mesh: the warning says it was moved to east-north-up");
}

// 3. an uncompressed point layer: three points (Float64), with the node's centre
const pointPackage = zipOf({
  "3dSceneLayer.json": json(
    layer("PointCloud", 32618, {
      store: { defaultGeometrySchema: { geometryType: "points", topology: "PerAttributeArray", encoding: "none", vertexAttributes: { position: { valueType: "Float64", valuesPerElement: 3 } }, ordering: ["position"] } },
    }),
  ),
  "nodepages/0.json": json({ nodes: [{ index: 0, obb: { center: [500, 600, 0], halfSize: [5, 5, 5], quaternion: [0, 0, 0, 1] }, children: [], vertexCount: 3, resourceId: 0 }] }),
  "nodes/0/geometries/0.bin": f64([0, 0, 0, 1, 2, 3, 4, 5, 6]),
});
{
  const f = readI3s(pointPackage, "points.slpk");
  const pts = f.tree?.top.points ?? [];
  check(pts.length === 3 && f.parts.length === 0, `point layer: three points in the tree (got ${pts.length})`);
  check(pts.length === 3 && near(pts[2].at[0], 504) && near(pts[2].at[2], 6), `point layer: offsets from the centre (got ${JSON.stringify(pts[2]?.at)})`);
}

// 4. a LEPCC point layer: counted, not decoded, so refused with the reason
const lepccPackage = zipOf({
  "3dSceneLayer.json": json(
    layer("PointCloud", 4326, {
      store: { defaultGeometrySchema: { geometryType: "points", topology: "PerAttributeArray", encoding: "lepcc-xyz", vertexAttributes: { position: { valueType: "Float64", valuesPerElement: 3 } }, ordering: ["position"] } },
    }),
  ),
  "nodepages/0.json": json({ nodes: [{ index: 0, obb: { center: [-123.07, 44.05, 144], halfSize: [500, 600, 20], quaternion: [0, 0, 0, 1] }, children: [], vertexCount: 106, resourceId: 0 }] }),
  "nodes/0/geometries/0.bin.pccxyz": new Uint8Array(652),
});
{
  let message = "";
  try {
    readI3s(lepccPackage, "lepcc.slpk");
  } catch (e) {
    message = e instanceof Error ? e.message : String(e);
  }
  check(message.includes("LEPCC-compressed node"), `LEPCC point layer: refused and counted (${message})`);
}

// 5. a compressed mesh (its buffer 0 carries compressedAttributes): counted and refused
const dracoPackage = zipOf({
  "3dSceneLayer.json": json(layer("IntegratedMesh", 32618, { layer: { geometryDefinitions: [{ topology: "triangle", geometryBuffers: [{ compressedAttributes: { encoding: "draco" } }] }] } })),
  "nodepages/0.json": json({ nodes: [{ index: 0, obb: { center: [0, 0, 0], halfSize: [1, 1, 1], quaternion: [0, 0, 0, 1] }, children: [], mesh: { geometry: { definition: 0, resource: 0, vertexCount: 3 } } }] }),
  "nodes/0/geometries/0.bin": new Uint8Array(36),
});
{
  let message = "";
  try {
    readI3s(dracoPackage, "draco.slpk");
  } catch (e) {
    message = e instanceof Error ? e.message : String(e);
  }
  check(message.includes("Draco-compressed node"), `compressed mesh: counted and refused (${message})`);
}

// 5b. a layer whose nodes use its second geometry definition: a definition's buffers are the resource's files in order, so the
// uncompressed one is 0.bin whichever definition it is (1.bin is the Draco one), and a node with only that is decoded
{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m: any = await createRequire(import.meta.url)("draco3d").createEncoderModule({});
  const encoder = new m.Encoder();
  const builder = new m.MeshBuilder();
  const mesh = new m.Mesh();
  const at = new Float32Array([0, 0, 0, 4, 0, 0, 0, 3, 0, 4, 3, 1]);
  builder.AddFacesToMesh(mesh, 2, new Uint32Array([0, 1, 2, 1, 3, 2]));
  builder.AddFloatAttributeToMesh(mesh, m.POSITION, 4, 3, at);
  const packed = new m.DracoInt8Array();
  const n = encoder.EncodeMeshToDracoBuffer(mesh, packed);
  const drc = Uint8Array.from({ length: n }, (_, i) => packed.GetValue(i) & 255);
  const flat = new Uint8Array(new Float32Array([0, 1, 2, 1, 3, 2].flatMap((v) => [...at.subarray(3 * v, 3 * v + 3)])).buffer);
  const node = (index: number, x: number): Json => ({ index, obb: { center: [x, 0, 0], halfSize: [5, 5, 5], quaternion: [0, 0, 0, 1] }, children: [], mesh: { geometry: { definition: 1, resource: index, vertexCount: 6 } } });
  const buffers = [{ offset: 0, position: { type: "Float32", component: 3 } }, { compressedAttributes: { encoding: "draco", attributes: ["position"] } }];
  const slpk = zipOf({
    "3dSceneLayer.json": json({ layerType: "3DObject", spatialReference: { wkid: 3301 }, store: { version: "1.8", index: { nodesPerPage: 64 } }, geometryDefinitions: [{ geometryBuffers: buffers }, { geometryBuffers: buffers }] }),
    "nodepages/0.json": json({ nodes: [{ index: 0, obb: { center: [0, 0, 0], halfSize: [50, 50, 50], quaternion: [0, 0, 0, 1] }, children: [1, 2] }, node(1, 100), node(2, 200)] }),
    "nodes/1/geometries/0.bin": flat,
    "nodes/1/geometries/1.bin": drc,
    "nodes/2/geometries/1.bin": drc,
  });
  for (const on of [false, true]) {
    await wasm.use(on ? readFileSync(new URL("../i3s.wasm", import.meta.url)) : null);
    const f = await readI3sFile(slpk, "two.slpk");
    const area = (p: MeshPart): number => facesOf(p).reduce((s, q) => s + Math.hypot((q[4] - q[1]) * (q[8] - q[2]) - (q[5] - q[2]) * (q[7] - q[1]), (q[5] - q[2]) * (q[6] - q[0]) - (q[3] - q[0]) * (q[8] - q[2]), (q[3] - q[0]) * (q[7] - q[1]) - (q[4] - q[1]) * (q[6] - q[0])) / 2, 0);
    const [one, two] = [...f.parts].sort((a, b) => Math.min(...a.xyz) - Math.min(...b.xyz));
    check(f.parts.length === 2 && faceCount(one) === 2 && faceCount(two) === 2 && near(area(one), area(two), 0.01) && Object.keys(f.skipped).length === 0, `second definition: a node from its 0.bin and one from its Draco 1.bin (${on ? "module, then TypeScript" : "TypeScript"}; ${JSON.stringify(f.skipped)})`);
  }
  await wasm.use(null);
}

// 6. the files that must be refused
{
  let threw = false;
  try {
    readI3s(enc.encode("not a zip"), "x.slpk");
  } catch {
    threw = true;
  }
  check(threw, "not a zip: refused");
}
{
  let threw = false;
  try {
    readI3s(zipOf({ "readme.txt": enc.encode("hi") }), "y.slpk");
  } catch (e) {
    threw = e instanceof Error && e.message.includes("3dSceneLayer.json");
  }
  check(threw, "a zip with no 3dSceneLayer.json: refused");
}

// ---- the public samples ----

const SAMPLES = process.env.I3S_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/i3s`;
if (existsSync(SAMPLES)) {
  for (const name of readdirSync(SAMPLES).filter((n) => n.endsWith(".slpk"))) {
    try {
      const f: MeshFile = readI3s(new Uint8Array(readFileSync(join(SAMPLES, name))), name);
      const faces = f.parts.reduce((k: number, p: MeshPart) => k + faceCount(p), 0);
      console.log(`${name}: parts ${f.parts.length}, faces ${faces}, points ${f.tree?.top.points?.length ?? 0}, skipped ${JSON.stringify(f.skipped)}`);
    } catch (e) {
      console.log(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

process.exit(failures ? 1 : 0);
