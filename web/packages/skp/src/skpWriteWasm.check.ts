// Checks the routed SketchUp writer (write.rs's operation 5, emitRouted in write.ts) against the TypeScript writeNode and
// openskp, to the bit. Run from web/ (inside a 120 s limit):
//   node --expose-gc --import tsx packages/skp/src/skpWriteWasm.check.ts
// Each drawing is written twice in each version (SKP_VERSIONS): with the module in use (the geometry comes from
// skp.wasm, openskp writes it) and with it not (the TypeScript writeNode, openskp writes it). The bytes must be equal,
// the counts too, and an error must be the same error on both sides. The module must have been asked every time and
// handed nothing back (a NO_WASM answer is a failure here, not a silent fallback).
// The drawings: made-up ones (solids joined from extrusions, sweeps and a wall with a hole, mesh symbols and groups
// with textures, UVs, instances, lines, loci and 2D linework), the same cut short (faces, parts and objects dropped)
// and mutated (corners nudged to within and beyond the welding, faces taken off their plane, corners repeated), and
// public samples under ~/Desktop/openvwx-scratch/version-samples/vwx (the small ones; SKP_FULL=1 takes all of them).
// SKP_SEEDS sets how many made-up drawings (default 3). Timings of the largest sample and of a big made-up drawing
// print at the end, the TypeScript's and the module's, for the first write and the warm ones.

import { savedBefore2013 } from "@rodeo.build/vwx/container";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, vwx, type MeshNode } from "@rodeo.build/vwx";
import { writeFileSync } from "node:fs";
import type { MeshModel } from "@rodeo.build/vwx/types";
import { flatOf } from "@rodeo.build/vwx/scene3d";
import { NO_WASM, flatFaces, type FlatFaces } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { exportSkp, ROUTE_2017, routes, SKP_VERSIONS, type SkpFile, type SkpVersion } from "./write.ts";
import { inflateSync } from "fflate";
import { deflateRust } from "./zipRust.ts";
import { zipRoutes } from "./vffRecord.ts";

// openskp stamps the wall clock into each file, so two exports of one drawing differ whenever the second ticks over between
// them: the clock is frozen here, for every export this check compares
const FIXED_NOW = 1767225600000;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a: any[]) {
    if (a.length === 0) super(FIXED_NOW);
    else super(...(a as [any]));
  }
  static now(): number {
    return FIXED_NOW;
  }
} as any;

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the module, compiled once; wasm.use toggles between it and the TypeScript
const module = new WebAssembly.Module(readFileSync(new URL("../skp.wasm", import.meta.url)));
const calls = { routed: 0, handed: 0 };
const plainCall = wasm.call;
wasm.call = (op: number, input: unknown, options?: Parameters<typeof plainCall>[2]) => {
  const out = plainCall.call(wasm, op, input, options);
  if (op === 5) {
    calls.routed++;
    if (out === NO_WASM) calls.handed++;
  }
  return out;
};
async function mode(routed: boolean): Promise<void> {
  await wasm.use(routed ? module : null);
  // the module is routed to only once warm (write.ts's gate): its warm-up runs here, as the editor's warm-up does
  if (routed) wasm.warmHere();
}

// ---- a seeded generator ----------------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A PNG of w × h pixels in two greys, with alpha or without (as write.check's). */
function png(w: number, h: number, alpha: boolean): Uint8Array {
  const crc = (b: Uint8Array): number => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    out.set(data, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const size = alpha ? 4 : 3;
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = alpha ? 6 : 2;
  const raw = Buffer.alloc((1 + w * size) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(x % 2 ? 200 : 60, y * (1 + w * size) + 1 + x * size, y * (1 + w * size) + 1 + (x + 1) * size);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]));
}

// ---- made-up drawings ----------------------------------------------------------------------------

type Mut = "none" | "cut" | "nudge";

/** a mesh node of random faces: a prism's side strips (soft between them), a quad off its plane, a triangle, a fan
 * of a flat face, repeated corners, and under "nudge" corners moved a little (within the weld, and off the plane) */
function meshNode(r: () => number, mut: Mut, tex: number | undefined, depth: number, symbols: number): MeshNode {
  const faces: number[][] = [];
  const uvs: number[][] = [];
  const n = 3 + Math.floor(r() * 14);
  const cx = (r() - 0.5) * 4000;
  const cy = (r() - 0.5) * 4000;
  const rad = 200 + r() * 800;
  const h = 100 + r() * 900;
  const ring = (i: number, z: number): number[] => {
    const a = (i / n) * Math.PI * 2;
    return [cx + rad * Math.cos(a), cy + rad * Math.sin(a), z];
  };
  for (let i = 0; i < n; i++) {
    const a = ring(i, 0);
    const b = ring((i + 1) % n, 0);
    const c = ring((i + 1) % n, h);
    const d = ring(i, h);
    faces.push([...a, ...b, ...c, ...d]);
    uvs.push([0, 0, 1, 0, 1, 1, 0, 1].map((x, k) => (k % 2 ? x * 2 : x)));
  }
  // a top, a fan of it, and a quad off its plane
  faces.push(Array.from({ length: n }, (_, i) => ring(i, h)).flat());
  faces.push([cx, cy, h + 300, cx + 500, cy, h, cx + 500, cy + 500, h, cx, cy + 500, h + 80]);
  faces.push([cx + 900, cy, 0, cx + 1000, cy, 0, cx + 1000, cy + 100, 0.2]);
  faces.push([cx + 2000, cy, 0, cx + 2000, cy, 0, cx + 2100, cy, 0, cx + 2100, cy + 50, 0]);
  if (mut !== "none") {
    if (mut === "cut") {
      // a face or two taken off, and one cut short to a line
      faces.splice(Math.floor(r() * faces.length), 1);
      faces[faces.length - 1] = faces[faces.length - 1].slice(0, 6);
    } else {
      for (const f of faces) {
        for (let k = 0; k < f.length; k++) if (r() < 0.2) f[k] += (r() - 0.5) * (r() < 0.5 ? 2e-4 : 3e-2);
      }
      // a repeated corner, and a face whose last corner is its first
      faces.push([cx + 5000, cy, 0, cx + 5000, cy, 0, cx + 5100, cy, 0, cx + 5000, cy, 0]);
    }
  }
  const parts = [flatFaces(faces)];
  const node: { parts: FlatFaces[]; attrs: { fillPattern: number; fillFore: number; fillBack: number; fillOpacity: number }[]; textures?: (number | undefined)[]; uvs?: number[][][]; groups?: MeshNode["groups"]; instances?: MeshNode["instances"]; lines?: MeshNode["lines"]; loci?: MeshNode["loci"] } = {
    parts,
    attrs: [{ fillPattern: 1, fillFore: 1 + Math.floor(r() * 3), fillBack: 1, fillOpacity: r() < 0.3 ? 40 : 100 }],
  };
  if (tex !== undefined) {
    node.textures = [tex];
    node.uvs = [uvs];
  }
  if (depth > 0) {
    // a group of two of the faces, and in it an unnamed group of the rest (a group inside a group)
    node.groups = [{ name: `Group${depth}`, parts: [flatFaces([faces[0], faces[1]])], groups: [{ name: "", parts: [flatFaces([faces[2]])] }] } as unknown as NonNullable<MeshNode["groups"]>[number]];
  }
  if (symbols > 0 && r() < 0.8) {
    const instances: NonNullable<MeshNode["instances"]>[number][] = [{ symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 500, 200, 0] }];
    if (r() < 0.5) instances.push({ symbol: 0, matrix: [-1, 0, 0, 0, 1, 0, 0, 0, 1, 2500, 200, 0], name: "Mirror" } as NonNullable<MeshNode["instances"]>[number]);
    node.instances = instances;
  }
  node.lines = [{ points: [cx, cy, h + 50, cx + 300, cy + 40, h + 50, cx + 300, cy + 300, h + 90], closed: r() < 0.5 }];
  node.loci = [{ at: [cx + 10, cy + 20, 30] }];
  return node as MeshNode;
}

/** a drawing: its made-up objects on the layer, and 2D linework on another. `mut` cuts or mutates it. */
function drawing(seed: number, mut: Mut, scale = 1) {
  const r = rng(seed);
  const s = openVwx(blankDrawing("mm"), "blank.vwx");
  const layer = s.doc.layers()[0].id;
  const none = s.doc.classes().find((c) => c.name === "None")!.index;
  const walls = s.createClass("Walls");
  const furniture = s.createClass("Furniture");
  const hidden = s.createClass("Hidden");
  s.setClassVisibility(hidden, "hidden");
  const [, , sand] = s.addColors(["#ff0000", "#6496ff", "#c8a064"]);
  const paint = (c: number, opacity = 100) => ({ fillPattern: 1, fillFore: c, fillBack: c, fillOpacity: opacity });
  const brick = s.addImageTexture("Brick", { image: png(4, 2, false), mime: "image/png", width: 4, height: 2, size: 400, color: [130, 130, 130], previews: { large: png(256, 256, true), small: png(64, 64, true) } });
  const cutFrac = mut === "cut" ? 0.6 : 1;

  // mesh models: symbols placed, groups, textured parts, lines and loci
  const symbols = [
    { name: "Mesh", content: meshNode(r, mut, brick, 0, 0) },
    { name: "Pair", content: meshNode(r, mut, undefined, 2, 1) },
  ];
  // the top's nodes place symbols only where there are symbols (the model's own), so they are made without
  const top = [meshNode(r, mut, brick, 2, 0), meshNode(r, mut === "cut" ? "none" : mut, undefined, 1, 0)];
  // the symbols, with a little triangle far off as the model's own top (a model needs a face or a line on the layer)
  s.addMeshModel(layer, { symbols: symbols as unknown as MeshModel["symbols"], top: { parts: [flatFaces([[90000, 0, 0, 90100, 0, 0, 90100, 100, 0]])], instances: [{ symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 9000, 0] }, { symbol: 1, matrix: [-1, 0, 0, 0, 1, 0, 0, 0, 1, 12000, 9000, 0] }] } }, none);
  for (const t of top) {
    s.addMeshModel(layer, { symbols: [], top: t } as unknown as MeshModel, walls);
  }
  s.addMeshModel(layer, { symbols: [], top: meshNode(r, mut, undefined, 0, 0) } as unknown as MeshModel, furniture);

  // solids: extruded polygons (joined into faces), a swept profile, arcs, a wall with a hole cut from it
  const objects: string[] = [];
  const count = Math.max(1, Math.round((2 + Math.floor(r() * 3)) * cutFrac * scale));
  for (let i = 0; i < count; i++) {
    const x = (i % 4) * 3000;
    const y = Math.floor(i / 4) * 3000 + 8000;
    const pts = Array.from({ length: 3 + Math.floor(r() * 5) }, (_, k) => {
      const a = (k / 8) * Math.PI * 2;
      return { x: x + 500 + Math.cos(a) * (300 + r() * 200), y: y + 500 + Math.sin(a) * (300 + r() * 200) };
    });
    const id = s.addObject(layer, { kind: "polygon", points: pts, closed: true }, none, paint(sand));
    if (i % 2) objects.push(...s.extrudeObjects([id], 800 + r() * 900));
    else objects.push(...s.extrudeObjects([s.addObject(layer, { kind: "arc", center: { x: x + 1500, y: y + 1500 }, radius: 400 + r() * 300, startAngle: 0, sweepAngle: 360 }, walls)], 600));
  }
  if (mut !== "cut") {
    const [spun] = s.sweepObjects([s.addObject(layer, { kind: "polygon", points: [{ x: 20000, y: 500 }, { x: 20500, y: 0 }, { x: 20500, y: 1000 }], closed: true })], 360, 12);
    if (spun) objects.push(spun);
    const [wall] = s.extrudeObjects([s.addObject(layer, { kind: "rect", x0: 0, y0: 30000, x1: 4000, y1: 30300 })], 2500);
    const [hole] = s.extrudeObjects([s.addObject(layer, { kind: "rect", x0: 1500, y0: 29900, x1: 2500, y1: 30400 })], 1200);
    s.moveObjects3D([hole], 0, 0, 900);
    const cut = s.combineSolids([wall, hole], true);
    if (cut) objects.push(cut);
    if (wall) s.setObjectTexture(wall, 3, { texture: brick });
    if (objects[0]) s.setObjectTexture(objects[0], 3, { texture: brick });
  }
  // 2D linework on a layer 3 m up, and a locus
  const layer2 = s.createLayer("Plan");
  s.addObject(layer2, { kind: "rect", x0: 0, y0: 40000, x1: 1000, y1: 41000 }, walls);
  s.addObject(layer2, { kind: "line", a: { x: 0, y: 42000 }, b: { x: 600, y: 42000 } }, furniture);
  s.addObject(layer2, { kind: "text", at: { x: 100, y: 100 }, text: "Kitchen", height: 3 }, none);
  s.addObject(layer2, { kind: "locus", at: { x: 2000, y: 41500 } }, walls);
  s.addObject(layer2, { kind: "arc", center: { x: 3000, y: 42000 }, radius: 500, startAngle: 0, sweepAngle: 180 }, none);
  s.addObject(layer2, { kind: "arc", center: { x: 6000, y: 42000 }, radius: 800, startAngle: 0, sweepAngle: 360 }, walls);
  return { s, layer, none };
}

// ---- writing both ways -----------------------------------------------------------------------------

type Run = { error: string } | { bytes: Uint8Array; faces: number; groups: number; components: number; texturesLeftOut: number; lines: number; textsLeftOut: number };

// openskp's GUIDs come from crypto.getRandomValues: a seeded source, reset before each write, makes the two sides' bytes alike
let guidSeed = 1;
let guidRandom = rng(0);
globalThis.crypto.getRandomValues = (<T extends ArrayBufferView>(a: T): T => {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(guidRandom() * 256);
  return a;
}) as Crypto["getRandomValues"];
function run(doc: ReturnType<typeof openVwx>["doc"], layers: Set<string>, version: SkpVersion): Run {
  try {
    guidRandom = rng(guidSeed);
    const flat = flatOf(doc, layers);
    const f: SkpFile = exportSkp(doc, layers, flat, version);
    return { bytes: f.bytes, faces: f.faces, groups: f.groups, components: f.components, texturesLeftOut: f.texturesLeftOut, lines: f.lines, textsLeftOut: f.textsLeftOut };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** The drawing written with the module, and without it, in one version; whether they agree to the bit. */

/** the zip's entries (openskp's readZip order: local headers from the first archive on): each body is fflate's deflate of its data at the entry's level, which the module gives again */
const zipTally = { entries: 0, bad: 0 };
function zipEntriesAgree(file: Uint8Array): { entries: number; bad: number } {
  let pos = -1;
  for (let i = 0; i + 4 <= file.length && pos < 0; i++) if (file[i] === 80 && file[i + 1] === 75 && file[i + 2] === 3 && file[i + 3] === 4) pos = i;
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let entries = 0;
  let bad = 0;
  while (pos >= 0 && pos + 30 <= file.length && file[pos] === 80 && file[pos + 1] === 75 && file[pos + 2] === 3 && file[pos + 3] === 4) {
    const flag = view.getUint16(pos + 6, true);
    const method = view.getUint16(pos + 8, true);
    const size = view.getUint32(pos + 18, true);
    const nameLength = view.getUint16(pos + 26, true);
    const extraLength = view.getUint16(pos + 28, true);
    const bodyStart = pos + 30 + nameLength + extraLength;
    const body = file.subarray(bodyStart, bodyStart + size);
    const data = method === 0 ? body : inflateSync(body);
    const level = flag === 2 ? 9 : flag === 0 ? 0 : 1;
    const got = deflateRust(data, level);
    entries++;
    if (got === NO_WASM || Buffer.compare(Buffer.from(got), Buffer.from(body)) !== 0) bad++;
    pos = bodyStart + size;
  }
  return { entries, bad };
}

async function both(label: string, doc: ReturnType<typeof openVwx>["doc"], layers: Set<string>, version: SkpVersion): Promise<boolean> {
  await mode(false);
  const ts = run(doc, layers, version);
  await mode(true);
  const before = calls.routed;
  const classicBefore = routes.routed;
  const routed2025Before = routes.routed2025;
  const reasonsBefore = { ...routes.reasons };
  const routed = run(doc, layers, version);
  const asked = calls.routed - before;
  // why the module left it to openskp (the reason counted for this export, if any)
  const why = Object.keys(routes.reasons).find((k) => (routes.reasons[k] ?? 0) > (reasonsBefore[k] ?? 0));
  // whether the module wrote the whole file (the classic writer), or openskp did after a refusal
  const written = version === "2025" ? routes.routed2025 - routed2025Before : routes.routed - classicBefore;
  // every zip entry of a file the module wrote: its data deflated by the module at the level openskp's zip gives it is the bytes the zip holds
  if (version === "2025" && written && "bytes" in routed) {
    const z = zipEntriesAgree(routed.bytes);
    zipTally.entries += z.entries;
    zipTally.bad += z.bad;
    if (z.bad > 0) console.log(`  ${label}: ${z.bad} of ${z.entries} zip entries differ from the module's deflate`);
  }
  if (version === "2017") {
    tally.exports2017++;
    tally.routed2017 += written;
  }
  if (version === "2025") {
    tally.exports2025++;
    tally.routed2025 += written;
  }
  await mode(false);
  let ok: boolean;
  let note = "";
  if ("error" in ts || "error" in routed) {
    ok = "error" in ts && "error" in routed && ts.error === routed.error;
    note = "error" in ts ? ts.error : "";
  } else {
    ok = Buffer.compare(Buffer.from(ts.bytes), Buffer.from(routed.bytes)) === 0 && ts.faces === routed.faces && ts.groups === routed.groups && ts.components === routed.components && ts.texturesLeftOut === routed.texturesLeftOut && ts.lines === routed.lines && ts.textsLeftOut === routed.textsLeftOut;
    note = `${ts.bytes.length} bytes, ${ts.faces} faces, ${ts.lines} curves`;
  }
  const handed = calls.handed;
  // the routed writer takes 3D mesh nodes only: a drawing with no 3D face (the onoken sample: 2D curves) makes no routed calls
  const hasNodes = !("error" in ts) && ts.faces > 0;
  check(ok && (asked > 0 || !hasNodes || !ROUTE_2017) && handed === 0, `${label} ${version}: ${ok ? "agree" : "DIFFER"} (${note}), ${asked} node calls, ${written ? "written by the module" : `left to openskp${why ? ` (${why})` : ""}`}${handed ? `, ${handed} handed back` : ""}`);
  return ok;
}

// the 2017 exports the module wrote, of those asked, counted over the made-up drawings, the samples and the onoken sample
const tally = { exports2017: 0, routed2017: 0, exports2025: 0, routed2025: 0 };

/**
 * A forced refusal by the module (operation 6 answers nothing, after the GUIDs are drawn): the export must still be openskp's
 * own bytes, the GUIDs it would draw alone. Compared with the TypeScript (openskp alone) on the same seeded source.
 */
async function forcedRefusal(label: string, doc: ReturnType<typeof openVwx>["doc"], layers: Set<string>): Promise<boolean> {
  await mode(false);
  const ts = run(doc, layers, "2017");
  await mode(true);
  const plain = wasm.call;
  wasm.call = (op: number, input: unknown, options?: Parameters<typeof plain>[2]) => (op === 6 ? NO_WASM : plain.call(wasm, op, input, options));
  let forced: Run;
  try {
    forced = run(doc, layers, "2017");
  } finally {
    wasm.call = plain;
  }
  await mode(false);
  const ok = "error" in ts || "error" in forced ? "error" in ts && "error" in forced && ts.error === forced.error : Buffer.compare(Buffer.from(ts.bytes), Buffer.from(forced.bytes)) === 0;
  check(ok, `${label} 2017: a refusal by the module after its GUIDs were drawn gives openskp's own bytes (${"error" in forced ? "error" : `${forced.bytes.length} bytes`})`);
  return ok;
}

// ---- public samples ------------------------------------------------------------------------------

const SAMPLES = process.env.SKP_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const FULL = !!process.env.SKP_FULL;
function vwxFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) vwxFiles(p, out);
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (name.endsWith(".vwx") && !savedBefore2013(readFileSync(p))) out.push(p);
  }
  return out;
}

// ---- the run -------------------------------------------------------------------------------------

const seeds = Number(process.env.SKP_SEEDS ?? 3);
const t0 = performance.now();
for (const version of SKP_VERSIONS) {
  for (let seed = 1; seed <= seeds; seed++) {
    const d = drawing(seed, "none");
    await both(`made-up drawing ${seed}`, d.s.doc, new Set(d.s.doc.layers().map((l) => l.id)), version);
    const cut = drawing(seed, "cut");
    await both(`made-up drawing ${seed}, cut short`, cut.s.doc, new Set(cut.s.doc.layers().map((l) => l.id)), version);
    const nudged = drawing(seed, "nudge");
    await both(`made-up drawing ${seed}, mutated`, nudged.s.doc, new Set(nudged.s.doc.layers().map((l) => l.id)), version);
    if (version === "2017") await forcedRefusal(`made-up drawing ${seed}`, d.s.doc, new Set(d.s.doc.layers().map((l) => l.id)));
  }
}
console.log(`made-up drawings done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// the public samples: each with 3D content, both ways (the smaller ones unless SKP_FULL)
const files = vwxFiles(SAMPLES)
  .map((f) => ({ f, size: statSync(f).size }))
  .filter(({ size }) => FULL || size < 2_000_000)
  .sort((a, b) => a.size - b.size);
let sampled = 0;
for (const { f, size } of files) {
  if (performance.now() - t0 > 90_000 && !FULL) break;
  const s = openVwx(new Uint8Array(readFileSync(f)), f.split("/").pop() ?? "sample.vwx");
  const layers = new Set(s.doc.layers().map((l) => l.id));
  if (!s.doc.model3d().some((m) => layers.has(m.layerId) && m.triangles.length >= 9)) continue;
  sampled++;
  for (const v of SKP_VERSIONS) await both(`sample ${f.split("/").slice(-2).join("/")} (${Math.round(size / 1000)} KB)`, s.doc, layers, v);
}
console.log(`${sampled} public samples with 3D content`);

// the onoken sample: its 2017 export threw before the fix (a locus's class's tag was made after a definition), so here it must
// export without error in both versions, and routed must equal TypeScript (both() alone would pass two identical errors)
const onoken = join(SAMPLES, "found-2026-12-08/onoken-sample/sample.vwx");
if (existsSync(onoken)) {
  const s = openVwx(new Uint8Array(readFileSync(onoken)), "sample.vwx");
  const layers = new Set(s.doc.layers().map((l) => l.id));
  for (const v of SKP_VERSIONS) {
    const r = run(s.doc, layers, v);
    check(!("error" in r), `onoken sample ${v}: exports${"error" in r ? ` (${r.error})` : ""}`);
    await both(`onoken sample`, s.doc, layers, v);
  }
}

// the timings: the largest sample under the limit and a big made-up drawing, the TypeScript's and the module's
// Node timings (SKP_TIMING=1 for the full set): the TypeScript (openskp alone), the module's first call compiled anew with no
// warm-up (its gate held open, so its code runs cold), the same after the warm-up (warmHere), and its warm calls
const TIME_VERSION = process.env.SKP_TIME_VERSION === "2025" ? "2025" : "2017";
async function time(label: string, doc: ReturnType<typeof openVwx>["doc"], layers: Set<string>): Promise<void> {
  const flat = flatOf(doc, layers);
  const write = (): number => {
    const t = performance.now();
    exportSkp(doc, layers, flat, TIME_VERSION);
    return performance.now() - t;
  };
  const bytes = readFileSync(new URL("../skp.wasm", import.meta.url));
  await mode(false);
  const ts = [write(), write(), write()];
  await wasm.use(new WebAssembly.Module(bytes));
  const realWarm = wasm.warm;
  wasm.warm = () => true;
  let cold: number;
  try {
    cold = write();
  } finally {
    wasm.warm = realWarm;
  }
  await wasm.use(new WebAssembly.Module(bytes));
  wasm.warmHere();
  const first = write();
  const warm = [write(), write(), write()];
  await mode(false);
  console.log(
    `${label} ${TIME_VERSION}: TypeScript ${ts.map((x) => x.toFixed(0)).join(", ")} ms; module cold ${cold.toFixed(0)} ms, after warm-up ${first.toFixed(0)} ms, warm ${warm.map((x) => x.toFixed(0)).join(", ")} ms`,
  );
}
const TIMING = !!process.env.SKP_TIMING;
{
  const big = drawing(7, "none", TIMING ? 40 : 4);
  // SKP_WRITE_BIG=<file>: the big made-up drawing as a .vwx, for the browser's timings (the same drawing there)
  const bigBytes = process.env.SKP_WRITE_BIG ? vwx.write?.(big.s) : undefined;
  if (process.env.SKP_WRITE_BIG && bigBytes instanceof Uint8Array) writeFileSync(process.env.SKP_WRITE_BIG, bigBytes);
  await time(`big made-up drawing${TIMING ? " (40x)" : ""}`, big.s.doc, new Set(big.s.doc.layers().map((l) => l.id)));
}
if (TIMING) {
  // the public bedlam-v2 sample (7.6 MB), which the default run leaves out
  const f = join(SAMPLES, "found-2026-12-08/bedlam-bedlam-v2/bedlam-v2.vwx");
  if (existsSync(f)) {
    const s = openVwx(new Uint8Array(readFileSync(f)), "bedlam-v2.vwx");
    await time(`bedlam-v2 (${Math.round(statSync(f).size / 1000)} KB)`, s.doc, new Set(s.doc.layers().map((l) => l.id)));
  }
} else if (files.length) {
  const f = files.filter(({ size }) => size < 8_000_000).pop();
  if (f) {
    const s = openVwx(new Uint8Array(readFileSync(f.f)), f.f.split("/").pop() ?? "sample.vwx");
    await time(`largest sample ${f.f.split("/").slice(-2).join("/")} (${Math.round(f.size / 1000)} KB)`, s.doc, new Set(s.doc.layers().map((l) => l.id)));
  }
}

console.log(`2017 exports written by the module: ${tally.routed2017} of ${tally.exports2017} compared (the rest openskp, after a refusal)`);
console.log(`2025 exports written by the module: ${tally.routed2025} of ${tally.exports2025} compared (the rest openskp, after a refusal)`);
console.log(`2025 zips written by the module (Rust, zip.rs): ${zipRoutes.routed}; by openskp's build after a refusal: ${zipRoutes.fallback}`);
console.log(`zip entries of the 2025 files the module wrote: ${zipTally.entries} compared with the module's deflate, ${zipTally.bad} differ`);
console.log(`exports routed ${routes.routed} (2017) and ${routes.routed2025} (2025), left on openskp ${routes.fallback} (2017) and ${routes.fallback2025} (2025)`);
for (const [why, n] of Object.entries(routes.reasons).sort((a, b) => b[1] - a[1])) console.log(`  ${n} left on openskp: ${why}`);
check(zipTally.bad === 0 && zipTally.entries > 0, `every zip entry of the 2025 files equals the module's deflate (${zipTally.entries} entries)`);
console.log(failures ? `${failures} FAILED` : "ok: the routed writer agrees with the TypeScript and openskp to the bit");
if (failures) process.exitCode = 1;
