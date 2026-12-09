// Checks i3s.wasm (the Rust in ../rust) against read.ts: the same MeshFile, or the same error, to the bit. Run from web/:
//   npx tsx packages/i3s/src/i3sWasm.check.ts </dev/null
// On made-up packages (node pages and index documents, every layer type, wkid, header, encoding and value type, leaves cut
// short and scrambled, gzipped resources, odd values where the file's numbers and names go, and zips cut short), on
// the package's own layers (a local mesh, a geographic mesh, a point layer, and the refusals), on the public samples
// (I3S_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/i3s: every .slpk there), on a large mesh and a large
// point layer, timed, and on routing (after wasm.use(null), index.ts gives read.ts's). Set I3S_WASM_ROUNDS for more
// made-up packages (default 1). A trap fails; a hand-over (HandedToTypeScript) is counted and printed, and should stay rare.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { readI3s as readI3sTs } from "./read.ts";
import { readI3s } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../i3s.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `i3s.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const enc = new TextEncoder();
const ROUNDS = Number(process.env.I3S_WASM_ROUNDS ?? 1);
let handedOver = 0;
let compared = 0;
/** how the made-up packages end: a model, or an error (by its text), so the coverage is visible */
const outcomes = new Map<string, number>();
let firstDiff = "";

type Run = { model: unknown } | { error: string } | { trap: string } | { handed: string };

/** the TypeScript's model or message, and the module's: a trap or a hand-over is reported, not hidden */
function runTs(f: () => unknown): Run {
  try {
    return { model: f() };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function runWasm(op: number, input: unknown): Run {
  try {
    return { model: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** compare one call: readTs and the module's op on the same input */
function compare(what: string, tsRun: () => unknown, op: number, input: unknown): void {
  const ts = runTs(tsRun);
  const rust = runWasm(op, input);
  compared++;
  if ("handed" in rust) {
    handedOver++;
    return;
  }
  let d = "";
  if ("trap" in rust) d = `trapped: ${rust.trap}`;
  else if ("error" in ts || "error" in rust) {
    const a = "error" in ts ? ts.error : "(a model)";
    const b = "error" in rust ? rust.error : "(a model)";
    if (a !== b) d = `error text differs: TypeScript "${a}", module "${b}"`;
  } else d = differ(rust.model, (ts as { model: unknown }).model) ?? "";
  if (d && !firstDiff) firstDiff = `${d}\n     in ${what}`;
  if (d) failures++;
  const kind = "error" in ts ? ts.error.replace(/made-up-\d+\.slpk/, "<name>").replace(/\d+/g, "N").slice(0, 80) : "a model";
  outcomes.set(kind, (outcomes.get(kind) ?? 0) + 1);
}

// ---- made-up packages ----------------------------------------------------------------------------------------------

let seed = 0x13579bdf;
/** a seeded generator (mulberry32): the same packages every run */
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

/** values a file might hold where a number, a name or a list belongs */
const WEIRD: unknown[] = [null, 0, 1, -1, 2.5, "7", "abc", "", true, false, [], [1, 2, 3], {}, { length: 2 }, "http://www.opengis.net/def/crs/EPSG/0/4326", 3857, 64, 1e308, -0, "constructor", "__proto__", "Float32", "UInt16", "EPSG/0/900913", [{ type: "Float64" }]];
const maybeWeird = (v: unknown, p = 0.03): unknown => (rnd() < p ? pick(WEIRD) : v);

/** floats (or ints) of the position type, as bytes */
function valuesOf(type: string, coords: number[]): Uint8Array {
  if (type === "Float64") return new Uint8Array(new Float64Array(coords).buffer);
  if (type === "Float32") return new Uint8Array(new Float32Array(coords).buffer);
  if (type === "Int32") return new Uint8Array(new Int32Array(coords.map((c) => Math.round(c))).buffer);
  return new Uint8Array(new Uint16Array(coords.map((c) => Math.abs(Math.round(c)))).buffer);
}

function u32(n: number): Uint8Array {
  return new Uint8Array(new Uint32Array([n]).buffer);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((k, p) => k + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const centre = (): number[] => [-75.6 + (rnd() - 0.5) * 0.01, 40.04 + (rnd() - 0.5) * 0.01, 10 * rnd()];

/** a made-up package: a layer of random kind, its nodes (node pages or index documents) and their resources */
function build(): { name: string; bytes: Uint8Array } {
  const pagesMode = rnd() < 0.6;
  const layerType = maybeWeird(pick(["IntegratedMesh", "3DObject", "PointCloud", "Other"]), 0.02);
  const wkid = pick([32618, 4326, 4490, 3857, 102100, 900913, 0, 2154]);
  const vertexCRS = pick<unknown>([undefined, `http://www.opengis.net/def/crs/EPSG/0/${wkid}`, "http://www.opengis.net/def/crs/EPSG/0/3857", "bogus", null, 4326]);
  const perPage = maybeWeird(pick([64, 2, 3, 4]), 0.03);
  const perPageNum = typeof perPage === "number" && perPage > 0 && Number.isInteger(perPage) ? perPage : 64;
  const posType = pick(["Float32", "Float64", "Float64", "Int32", "UInt16"]);
  const encoding = pick(["none", "none", "none", "lepcc-xyz", "", "other"]);
  const header = pick<unknown>([[], [{ type: "UInt32" }], [{ type: "Float64" }, { type: "constructor" }], [{ type: "UInt32" }, { type: "UInt16" }]]);
  const defOffset = pick([0, 0, 4, 8, 2.5, -1]);
  const defs = [
    rnd() < 0.08
      ? { topology: "triangle", geometryBuffers: [{ compressedAttributes: { encoding: "draco" } }] }
      : { topology: "triangle", geometryBuffers: [{ offset: defOffset, position: { type: posType, component: 3 } }] },
  ];
  const n = 1 + int(14);
  // node i's children are 2i+1 and 2i+2 (those below n); a node with none is a leaf
  const names = Array.from({ length: n }, (_, i) => (pagesMode ? i : i === 0 ? "root" : `${i}`));
  const nodes: Record<string, unknown>[] = [];
  const bins: [string, Uint8Array][] = [];
  for (let i = 0; i < n; i++) {
    const kids = [2 * i + 1, 2 * i + 2].filter((k) => k < n && rnd() < 0.85);
    const node: Record<string, unknown> = { index: i, lodThreshold: 10 };
    if (rnd() < 0.7) node.obb = { center: maybeWeird(centre(), 0.02), halfSize: [1, 1, 1], quaternion: [0, 0, 0, 1] };
    else node.mbs = [...centre(), 5];
    if (pagesMode && kids.length && rnd() < 0.2) {
      node.childCount = kids.length;
      node.firstChild = kids[0];
    } else if (kids.length) {
      node.children = kids.map((k) => {
        const roll = rnd();
        if (roll < 0.7) return pagesMode ? k : names[k];
        if (roll < 0.85) return { id: pagesMode ? k : names[k] };
        return { href: `./nodes/${names[k]}` };
      });
    }
    if (!kids.length) {
      const vc = maybeWeird(int(7), 0.03) as number;
      const count = typeof vc === "number" ? Math.max(0, Math.min(40, Math.floor(vc))) : 3;
      const coords = Array.from({ length: count * 3 }, () => (rnd() - 0.5) * 20);
      if (layerType === "PointCloud") {
        node.vertexCount = maybeWeird(count, 0.02);
        node.resourceId = maybeWeird(i, 0.02);
        bins.push([`nodes/${i}/geometries/0.bin`, valuesOf(posType, coords)]);
      } else if (pagesMode) {
        node.mesh = { geometry: { definition: maybeWeird(0, 0.02), resource: i, vertexCount: maybeWeird(count, 0.03) } };
        if (rnd() < 0.3) (node.mesh as Record<string, unknown>).material = {};
        const body = valuesOf(posType, coords);
        const prefix = defOffset === 4 ? u32(count) : new Uint8Array(0);
        bins.push([`nodes/${i}/geometries/0.bin`, concat([prefix, body])]);
      } else {
        node.geometryData = rnd() < 0.9 ? [{ href: "./geometries/0" }] : [{ href: maybeWeird("./geometries/0", 0.5) }];
        if (rnd() < 0.3) node.textureData = [{ href: "tex" }];
        bins.push([`nodes/${names[i]}/geometries/0.bin`, concat([u32(count), valuesOf(posType, coords)])]);
      }
    }
    nodes.push(node);
  }

  const files: [string, Uint8Array][] = [];
  const store: Record<string, unknown> = {
    version: "1.7",
    index: maybeWeird({ nodesPerPage: perPage, boundingVolumeType: "obb" }, 0.02),
    vertexCRS,
    defaultGeometrySchema: maybeWeird({ geometryType: "points", topology: "PerAttributeArray", header, encoding, vertexAttributes: { position: { valueType: posType, valuesPerElement: 3 } }, ordering: ["position"] }, 0.02),
  };
  const layer = {
    id: 0,
    layerType,
    name: "made-up",
    spatialReference: rnd() < 0.8 ? { wkid, latestWkid: wkid } : { wkid: maybeWeird(wkid, 0.5) },
    store: maybeWeird(store, 0.02),
    geometryDefinitions: maybeWeird(defs, 0.02),
  };
  const layerJson = enc.encode(JSON.stringify(layer));
  const roll = rnd();
  if (roll < 0.02) files.push(["3dSceneLayer.json", layerJson.subarray(0, layerJson.length >> 1)]);
  else if (roll < 0.04) files.push(["3dSceneLayer.json.gz", gzipSync(layerJson)]);
  else files.push(["3dSceneLayer.json", layerJson]);

  if (pagesMode) {
    const pages = Math.max(1, Math.ceil(n / perPageNum));
    for (let p = 0; p < pages; p++) {
      const page = nodes.slice(p * perPageNum, (p + 1) * perPageNum);
      const text = enc.encode(JSON.stringify({ nodes: page }));
      files.push(rnd() < 0.2 ? [`nodepages/${p}.json.gz`, gzipSync(text)] : [`nodepages/${p}.json`, text]);
    }
  } else {
    nodes.forEach((node, i) => files.push([`nodes/${names[i]}/3dNodeIndexDocument.json`, enc.encode(JSON.stringify(node))]));
  }
  for (const [name, data] of bins) {
    const roll2 = rnd();
    if (roll2 < 0.08) files.push([name, data.subarray(0, int(data.length + 1))]);
    else if (roll2 < 0.12) files.push([`${name}.gz`, gzipSync(data)]);
    else if (roll2 < 0.15) files.push([name, concat([enc.encode("DRAC"), data])]);
    else files.push([name, data]);
  }
  let out = zipFiles(files);
  if (rnd() < 0.03) out = out.subarray(0, int(out.length + 1));
  return { name: `made-up-${compared}.slpk`, bytes: out };
}

for (let r = 0; r < ROUNDS * 300; r++) {
  const { name, bytes: pkg } = build();
  compare(`made-up package ${r} (${name})`, () => readI3sTs(pkg, name), 0, [pkg, name]);
}
check(compared > 0, `made-up packages compared: ${compared}, handed to the TypeScript: ${handedOver}`);
for (const [kind, n] of [...outcomes].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`     ${n} x ${kind}`);
check(failures === 0, "every made-up package matches read.ts to the bit (or the same error)");

// ---- the package's own layers -----------------------------------------------------------------------------------------

const ownLocal = zipFiles([
  ["3dSceneLayer.json", enc.encode(JSON.stringify({ layerType: "IntegratedMesh", spatialReference: { wkid: 32618, latestWkid: 32618 }, store: { index: { nodesPerPage: 64 } }, geometryDefinitions: [{ topology: "triangle", geometryBuffers: [{ position: { type: "Float32", component: 3 } }] }] }))],
  ["nodepages/0.json", enc.encode(JSON.stringify({ nodes: [{ index: 0, obb: { center: [1000, 2000, 5], halfSize: [30, 30, 30], quaternion: [0, 0, 0, 1] }, children: [1] }, { index: 1, obb: { center: [1000, 2000, 5], halfSize: [30, 30, 30], quaternion: [0, 0, 0, 1] }, children: [], mesh: { geometry: { definition: 0, resource: 1, vertexCount: 12 } } }] }))],
  ["nodes/1/geometries/0.bin", new Uint8Array(new Float32Array(Array.from({ length: 36 }, (_, i) => (i % 3 === 2 ? 5 + i : i % 7))).buffer)],
]);
compare("the package's local mesh layer", () => readI3sTs(ownLocal, "local.slpk"), 0, [ownLocal, "local.slpk"]);

const ownPoints = zipFiles([
  ["3dSceneLayer.json", enc.encode(JSON.stringify({ layerType: "PointCloud", spatialReference: { wkid: 32618 }, store: { defaultGeometrySchema: { encoding: "none", vertexAttributes: { position: { valueType: "Float64" } } } } }))],
  ["nodepages/0.json", enc.encode(JSON.stringify({ nodes: [{ index: 0, obb: { center: [500, 600, 0], halfSize: [5, 5, 5], quaternion: [0, 0, 0, 1] }, children: [], vertexCount: 3, resourceId: 0 }] }))],
  ["nodes/0/geometries/0.bin", new Uint8Array(new Float64Array([0, 0, 0, 1, 2, 3, 4, 5, 6]).buffer)],
]);
compare("the package's point layer", () => readI3sTs(ownPoints, "points.slpk"), 0, [ownPoints, "points.slpk"]);
{
  const ownPointRun = runWasm(0, [ownPoints, "points.slpk"]);
  const points = "model" in ownPointRun ? (ownPointRun.model as MeshFile).tree?.top.points?.length ?? 0 : 0;
  check(points === 3, `the point layer comes back with its three tree points (got ${points})`);
}

// ---- the public samples -----------------------------------------------------------------------------------------------

const SAMPLES = process.env.I3S_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/i3s`;
if (existsSync(SAMPLES)) {
  for (const name of readdirSync(SAMPLES).filter((n) => n.endsWith(".slpk"))) {
    const data = new Uint8Array(readFileSync(join(SAMPLES, name)));
    let t0 = performance.now();
    const ts = runTs(() => readI3sTs(data, name));
    const tsMs = performance.now() - t0;
    t0 = performance.now();
    const rust = runWasm(0, [data, name]);
    const rustMs = performance.now() - t0;
    compared++;
    if ("handed" in rust) {
      handedOver++;
      console.log(`     ${name}: handed to the TypeScript`);
      continue;
    }
    let d = "";
    if ("trap" in rust) d = `trapped: ${rust.trap}`;
    else if ("error" in ts || "error" in rust) {
      if (!("error" in ts && "error" in rust && ts.error === rust.error)) d = `error text differs: TypeScript "${"error" in ts ? ts.error : "(a model)"}", module "${"error" in rust ? rust.error : "(a model)"}"`;
    } else d = differ(rust.model, (ts as { model: unknown }).model) ?? "";
    if (d) {
      failures++;
      firstDiff ||= `${d}\n     in sample ${name}`;
    }
    const shown = "error" in ts ? `error: ${ts.error}` : `parts ${(ts as { model: MeshFile }).model.parts.length}`;
    check(d === "", `${name} (${statSync(join(SAMPLES, name)).size.toLocaleString("en")} bytes, ${shown}): ${Math.round(tsMs)} ms TypeScript, ${Math.round(rustMs)} ms module`);
  }
}

// ---- large layers, timed ----------------------------------------------------------------------------------------------

const BIG = 600000;
const bigCoords = new Float32Array(BIG * 3);
for (let i = 0; i < bigCoords.length; i++) bigCoords[i] = ((i * 2654435761) % 1000) / 10;
const bigMesh = zipFiles([
  ["3dSceneLayer.json", enc.encode(JSON.stringify({ layerType: "IntegratedMesh", spatialReference: { wkid: 32618 }, store: { index: { nodesPerPage: 64 } }, geometryDefinitions: [{ topology: "triangle", geometryBuffers: [{ position: { type: "Float32", component: 3 } }] }] }))],
  ["nodepages/0.json", enc.encode(JSON.stringify({ nodes: [{ index: 0, obb: { center: [0, 0, 0], halfSize: [1, 1, 1], quaternion: [0, 0, 0, 1] }, children: [1] }, { index: 1, obb: { center: [0, 0, 0], halfSize: [1, 1, 1], quaternion: [0, 0, 0, 1] }, children: [], mesh: { geometry: { definition: 0, resource: 1, vertexCount: BIG } } }] }))],
  ["nodes/1/geometries/0.bin", new Uint8Array(bigCoords.buffer)],
]);
{
  let t0 = performance.now();
  const ts = runTs(() => readI3sTs(bigMesh, "big.slpk"));
  const tsMs = performance.now() - t0;
  t0 = performance.now();
  const rust = runWasm(0, [bigMesh, "big.slpk"]);
  const rustMs = performance.now() - t0;
  const d = "model" in rust && "model" in ts ? differ(rust.model, ts.model) ?? "" : "error" in ts ? "" : "not a model";
  check(d === "", `large mesh (${BIG * 3} floats, ${BIG / 3} triangles): ${Math.round(tsMs)} ms TypeScript, ${Math.round(rustMs)} ms module`);
  if (d) firstDiff ||= `${d}\n     in the large mesh`;
  if (d) failures++;
}

// ---- routing: after wasm.use(null), index.ts gives read.ts's model --------------------------------------------------

await wasm.use(null);
check(!wasm.inUse(), "wasm.use(null) puts the module down");
check(differ(readI3s(ownLocal, "local.slpk"), readI3sTs(ownLocal, "local.slpk")) === "", "index.ts's readI3s gives read.ts's model once the module is put down");
await wasm.use(bytes);
check(wasm.inUse(), "the module is started again");
check(differ(readI3s(ownLocal, "local.slpk"), readI3sTs(ownLocal, "local.slpk")) === "", "index.ts's readI3s gives read.ts's model with the module in use");

if (firstDiff) console.log(`first difference: ${firstDiff}`);
console.log(`${compared} comparisons, ${handedOver} handed to the TypeScript`);
process.exit(failures ? 1 : 0);
