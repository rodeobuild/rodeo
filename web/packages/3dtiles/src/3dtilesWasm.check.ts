// Checks 3dtiles.wasm (the Rust in ../rust) against read.ts: the same MeshFile, or the same error, to the bit. Run from web/:
//   npx tsx packages/3dtiles/src/3dtilesWasm.check.ts </dev/null
// On the package's own tiles (tiles3d.check.ts's builders), on made-up tilesets and tiles (every tile kind, feature table
// option, refinement, transform and bounding volume, with the same files cut short and scrambled), on the public samples
// (3DTILES_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/3dtiles: each tileset with its folder's files, each
// tile on its own, and each tileset folder zipped), on a 1,000,000-triangle b3dm and a 1,000,000-point pnts, timed, and
// on routing (after wasm.use(null), index.ts gives read.ts's). Set TILES3D_WASM_ROUNDS for more made-up files (default 1).
// A trap fails; a hand-over (HandedToTypeScript) is counted and printed, and should stay rare.

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { readTiles3d as readTiles3dTs, readTiles3dZip as readTiles3dZipTs } from "./read.ts";
import { readTiles3d, readTiles3dZip } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../3dtiles.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `3dtiles.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const enc = new TextEncoder();
let handedOver = 0;
let compared = 0;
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
  if ("trap" in rust) {
    d = `trapped: ${rust.trap}`;
  }
  else if ("error" in ts || "error" in rust) {
    const a = "error" in ts ? ts.error : "(a model)";
    const b = "error" in rust ? rust.error : "(a model)";
    if (a !== b) d = `error text differs: TypeScript "${a}", module "${b}"`;
  } else d = differ(rust.model, (ts as { model: unknown }).model) ?? "";
  if (d && !firstDiff) firstDiff = `${d}\n     in ${what}`;
  if (d) failures++;
}

// ---- the package's own tiles (tiles3d.check.ts's builders) ------------------------------------------------------------

// a loop, not Math.min(...a): a spread of a large array overflows the call stack
const lo = (a: number[]): number => a.reduce((m, v) => Math.min(m, v), Infinity);
const hi = (a: number[]): number => a.reduce((m, v) => Math.max(m, v), -Infinity);

function glbFrom(p: number[], idx: number[], wide = false, extra: Record<string, unknown> = {}): Uint8Array {
  const posBytes = new Uint8Array(new Float32Array(p).buffer);
  const idxBytes = wide ? new Uint8Array(new Uint32Array(idx).buffer) : new Uint8Array(new Uint16Array(idx).buffer);
  const bin = new Uint8Array(posBytes.length + idxBytes.length);
  bin.set(posBytes, 0);
  bin.set(idxBytes, posBytes.length);
  const xs = p.filter((_, i) => i % 3 === 0);
  const ys = p.filter((_, i) => i % 3 === 1);
  const zs = p.filter((_, i) => i % 3 === 2);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: p.length / 3, type: "VEC3", min: [lo(xs), lo(ys), lo(zs)], max: [hi(xs), hi(ys), hi(zs)] },
      { bufferView: 1, componentType: wide ? 5125 : 5123, count: idx.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.length },
      { buffer: 0, byteOffset: posBytes.length, byteLength: idxBytes.length },
    ],
    buffers: [{ byteLength: bin.length }],
    ...extra,
  };
  return glbPack(JSON.stringify(json), bin);
}

function glbBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Uint8Array {
  const p = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
  const idx = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7, 0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2];
  return glbFrom(p, idx);
}

function pad(a: Uint8Array, n: number, fill: number): Uint8Array {
  const len = Math.ceil(a.length / n) * n;
  if (len === a.length) return a;
  const o = new Uint8Array(len).fill(fill);
  o.set(a);
  return o;
}

function glbPack(jsonText: string, bin: Uint8Array): Uint8Array {
  const j = pad(enc.encode(jsonText), 4, 0x20);
  const binPadded = pad(bin, 4, 0);
  const total = 12 + 8 + j.length + 8 + binPadded.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, j.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(j, 20);
  const b = 20 + j.length;
  dv.setUint32(b, binPadded.length, true);
  dv.setUint32(b + 4, 0x004e4942, true);
  out.set(binPadded, b + 8);
  return out;
}

function join2(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((k, p) => k + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ftJson = (o: object): Uint8Array => pad(enc.encode(JSON.stringify(o)), 8, 0x20);

function b3dm(glb: Uint8Array, ft: object = {}): Uint8Array {
  const fj = ftJson(ft);
  const head = new Uint8Array(28);
  const dv = new DataView(head.buffer);
  head.set(enc.encode("b3dm"), 0);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, 28 + fj.length + glb.length, true);
  dv.setUint32(12, fj.length, true);
  return join2(head, fj, glb);
}

function i3dm(glb: Uint8Array, positions: number[][], extra: { ft?: Record<string, unknown>; bin?: Uint8Array } = {}): Uint8Array {
  const n = positions.length;
  const bin = extra.bin ?? new Uint8Array(new Float32Array(positions.flat()).buffer);
  const binPadded = pad(bin, 8, 0);
  const fj = ftJson({ INSTANCES_LENGTH: n, ...(extra.ft?.POSITION_QUANTIZED ? {} : { POSITION: { byteOffset: 0 } }), ...(extra.ft ?? {}) });
  const head = new Uint8Array(32);
  const dv = new DataView(head.buffer);
  head.set(enc.encode("i3dm"), 0);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, 32 + fj.length + binPadded.length + glb.length, true);
  dv.setUint32(12, fj.length, true);
  dv.setUint32(16, binPadded.length, true);
  dv.setUint32(28, 1, true);
  return join2(head, fj, binPadded, glb);
}

function pnts(points: number[][], colours = false): Uint8Array {
  const n = points.length;
  const posBytes = new Uint8Array(new Float32Array(points.flat()).buffer);
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) rgb.set([255, 0, 0], i * 3);
  const bin = colours ? join2(posBytes, rgb) : posBytes;
  const binPadded = pad(bin, 8, 0);
  const fj = ftJson({ POINTS_LENGTH: n, POSITION: { byteOffset: 0 }, ...(colours ? { RGB: { byteOffset: posBytes.length } } : {}) });
  const head = new Uint8Array(28);
  const dv = new DataView(head.buffer);
  head.set(enc.encode("pnts"), 0);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, 28 + fj.length + binPadded.length, true);
  dv.setUint32(12, fj.length, true);
  dv.setUint32(16, binPadded.length, true);
  return join2(head, fj, binPadded);
}

function cmpt(tiles: Uint8Array[]): Uint8Array {
  const body = join2(...tiles.map((t) => pad(t, 8, 0)));
  const head = new Uint8Array(16);
  const dv = new DataView(head.buffer);
  head.set(enc.encode("cmpt"), 0);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, 16 + body.length, true);
  dv.setUint32(12, tiles.length, true);
  return join2(head, body);
}

const json = (o: object): Uint8Array => enc.encode(JSON.stringify(o));

const box = glbBox(0, 4, 0, 30, 0, 6);
const BOX = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

{
  // the package's own tiles, read the same
  const cases: [string, () => unknown, Uint8Array, Map<string, Uint8Array> | undefined][] = [
    ["b3dm box", () => readTiles3dTs(b3dm(box), "building.b3dm"), b3dm(box), undefined],
    ["b3dm RTC", () => readTiles3dTs(b3dm(box, { RTC_CENTER: [100, 200, 0] }), "rtc.b3dm"), b3dm(box, { RTC_CENTER: [100, 200, 0] }), undefined],
    ["i3dm three", () => readTiles3dTs(i3dm(box, [[0, 0, 0], [10, 0, 0], [0, 20, 0]]), "trees.i3dm"), i3dm(box, [[0, 0, 0], [10, 0, 0], [0, 20, 0]]), undefined],
    ["pnts colours", () => readTiles3dTs(pnts([[0, 0, 0], [1, 0, 0], [0, 2, 0], [0, 0, 3]], true), "points.pnts"), pnts([[0, 0, 0], [1, 0, 0], [0, 2, 0], [0, 0, 3]], true), undefined],
    ["cmpt mix", () => readTiles3dTs(cmpt([b3dm(box), pnts([[0, 0, 5]])]), "mix.cmpt"), cmpt([b3dm(box), pnts([[0, 0, 5]])]), undefined],
    ["glb", () => readTiles3dTs(box, "box.glb"), box, undefined],
  ];
  for (const [what, tsRun, input, files] of cases) compare(what, tsRun, 0, [input, what.split(" ")[0] + ".x", files]);
  check(!firstDiff, `the package's own tiles read the same (${cases.length})${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- made-up files ----------------------------------------------------------------------------------------------------

let seed = 1209;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;

/** a number the files give: usually sane, sometimes odd (fractions, negatives, strings, NaN-ish, huge) */
function oddNum(sane: () => number): unknown {
  if (!chance(0.12)) return sane();
  return pick([0, -1, 0.5, 2.5, 1e9, -0, "3", "abc", "1e2", null, true, [], [7], [1, 2], {}, 1e300, "2", "0x10", -3]);
}

function randGlb(): Uint8Array {
  const n = 3 + int(40);
  const p: number[] = [];
  for (let i = 0; i < n * 3; i++) p.push(chance(0.05) ? 0 : (rand() - 0.5) * 10);
  const idx: number[] = [];
  const tris = 1 + int(20);
  for (let t = 0; t < tris * 3; t++) idx.push(int(n));
  const extra: Record<string, unknown> = {};
  if (chance(0.08)) extra.extensionsUsed = ["KHR_draco_mesh_compression"];
  return glbFrom(p, idx, chance(0.2), extra);
}

function randFt(kind: "i3" | "pn" | "b3"): Record<string, unknown> {
  const ft: Record<string, unknown> = {};
  const n = pick([0, 1, 2, 3, 4, 5]);
  if (kind === "i3") ft.INSTANCES_LENGTH = oddNum(() => n);
  if (kind === "pn") ft.POINTS_LENGTH = oddNum(() => n);
  if (kind === "b3" && chance(0.5)) ft.RTC_CENTER = pick([[1, 2, 3], [100, 200, 0], [7e6, 0, 0], ["1", 2, 3], [1, 2], "x", null]);
  if (kind !== "b3") {
    if (chance(0.25)) ft.RTC_CENTER = pick([[1, 2, 3], [7e6, 0, 0], [0, 0, 6.4e6], ["1", 2, 3]]);
  }
  const off = (): unknown => oddNum(() => pick([0, 4, 8, 12, 16]));
  if (chance(0.8)) ft.POSITION = { byteOffset: off() };
  if (chance(0.2)) ft.POSITION_QUANTIZED = { byteOffset: off() };
  if (chance(0.2)) ft.QUANTIZED_VOLUME_OFFSET = pick([[0, 0, 0], [1, 1, 1], ["0", 0, 0], [0, 0]]);
  if (chance(0.2)) ft.QUANTIZED_VOLUME_SCALE = pick([[50, 50, 50], [10, 10, 10], [1, 2, 3]]);
  if (chance(0.3)) ft.NORMAL_UP = { byteOffset: off() };
  if (chance(0.3)) ft.NORMAL_RIGHT = { byteOffset: off() };
  if (chance(0.2)) ft.NORMAL_UP_OCT32P = { byteOffset: off() };
  if (chance(0.2)) ft.NORMAL_RIGHT_OCT32P = { byteOffset: off() };
  if (chance(0.2)) ft.SCALE = { byteOffset: off() };
  if (chance(0.2)) ft.SCALE_NON_UNIFORM = { byteOffset: off() };
  if (chance(0.2)) ft.EAST_NORTH_UP = pick([true, false, "true"]);
  if (kind === "pn") {
    // colours: each kind alone or several (RGBA wins, then RGB, then RGB565), and a constant one, some out of range
    if (chance(0.25)) ft.RGBA = { byteOffset: off() };
    if (chance(0.25)) ft.RGB = { byteOffset: off() };
    if (chance(0.25)) ft.RGB565 = { byteOffset: off() };
    if (chance(0.2)) ft.CONSTANT_RGBA = pick([[255, 0, 0, 255], [10, 20, 30], [300, -4, 0.5, 1], ["7", null, "x"], [1, 2]]);
  }
  if (chance(0.05)) ft.POSITION = pick([null, 5, "POS", [1]]) as unknown;
  if (chance(0.03)) ft.POSITION = { byteOffset: { x: 1 } };
  return ft;
}

/** a binary section for a feature table: random floats and bytes, sized to hold a few items */
function randBin(): Uint8Array {
  const n = 16 + int(120);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = int(256);
  if (chance(0.5)) new Float32Array(out.buffer, 0, Math.floor(n / 4)).forEach((_, i, a) => (a[i] = (rand() - 0.5) * 4));
  return out;
}

function tileBytes(kind: "b3dm" | "i3dm" | "pnts" | "cmpt" | "glb" | "garbage", depth: number): Uint8Array {
  if (kind === "glb") return randGlb();
  if (kind === "b3dm") {
    const ft = randFt("b3");
    const g = chance(0.05) ? new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) : randGlb();
    const t = b3dm(g, ft);
    if (chance(0.1)) new DataView(t.buffer).setUint32(4, pick([0, 2, 7]), true);
    return t;
  }
  if (kind === "i3dm") {
    const ft = randFt("i3");
    const body = chance(0.8) ? randGlb() : enc.encode(pick(["model.glb", "../x/model.glb", "tile/a.glb", "sub/x.glb?v=1", "%E6%97%A5.glb", "missing.glb", "BOX.GLB", "é.glb"]));
    const bin = randBin();
    const head = new Uint8Array(32);
    const dv = new DataView(head.buffer);
    const fj = ftJson({ INSTANCES_LENGTH: 2, POSITION: { byteOffset: 0 }, ...ft });
    head.set(enc.encode("i3dm"), 0);
    dv.setUint32(4, 1, true);
    dv.setUint32(12, fj.length, true);
    dv.setUint32(16, bin.length, true);
    dv.setUint32(28, chance(0.8) ? 1 : 0, true);
    return join2(head, fj, pad(bin, 8, 0), body);
  }
  if (kind === "pnts") {
    const ft = randFt("pn");
    const bin = randBin();
    const fj = ftJson({ POINTS_LENGTH: 3, POSITION: { byteOffset: 0 }, ...ft });
    const head = new Uint8Array(28);
    const dv = new DataView(head.buffer);
    head.set(enc.encode("pnts"), 0);
    dv.setUint32(4, 1, true);
    dv.setUint32(8, 28 + fj.length + bin.length, true);
    dv.setUint32(12, fj.length, true);
    dv.setUint32(16, bin.length, true);
    return join2(head, fj, pad(bin, 8, 0));
  }
  if (kind === "cmpt") {
    const k = int(4);
    const tiles: Uint8Array[] = [];
    for (let i = 0; i < k; i++) tiles.push(depth > 2 ? randGlb() : tileBytes(pick(["b3dm", "i3dm", "pnts", "glb", "cmpt", "garbage"] as const), depth + 1));
    return cmpt(tiles);
  }
  return enc.encode("not a tile at all");
}

const URIS = ["box.b3dm", "i.i3dm", "p.pnts", "c.cmpt", "g.glb", "sub/tileset.json", "sub/x.b3dm", "../y.b3dm", "q.b3dm?x=1", "%E6%97%A5.b3dm", "missing.b3dm", "a\\b.b3dm", "TILE.B3DM", "tileset2.json", "", "./sub/./box.b3dm", "sub/../box.b3dm", "%zz.b3dm", "é.b3dm"];

function randBV(): Record<string, unknown> {
  const kind = int(5);
  if (kind === 0) return { region: pick([[-1.3, 0.7, -1.2, 0.8, 0, 50], [0, 0, 0, 0.001, 0, 10], ["-0.1", 0.1, "0", 0.2, 0, 5], [1, 2, 3], [0, 0, 0, 1, 0, 0]]) };
  if (kind === 1) return { sphere: pick([[0, 0, 0, 5], [7e6, 0, 0, 5], [1, 2, 3, 4], ["1", 2, 3]]) };
  if (kind === 2) return { box: pick([BOX, [6.4e6, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 15], [0, 0, 15, 2, 0, 0, 0, 3, 0, 0, 0, 15], ["1", 2, 3, 1, 0, 0, 0, 1, 0, 0, 0, 1]]) };
  if (kind === 3) return { box: BOX, sphere: [0, 0, 0, 1] };
  return {};
}

function randTransform(): unknown {
  return pick([undefined, undefined, undefined, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 5, 0, 1], [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 6378137, 0, 0, 1], [1, 2, 3], ["1", 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, null], null]);
}

function randTileset(files: Map<string, Uint8Array>, depth: number, dir: string): Record<string, unknown> {
  const tile: Record<string, unknown> = {};
  const transform = randTransform();
  if (transform !== undefined) tile.transform = transform;
  if (chance(0.7)) tile.boundingVolume = randBV();
  tile.geometricError = 0;
  if (chance(0.6)) tile.refine = pick(["REPLACE", "ADD", "add", "Add", "x", 3, null]);
  if (chance(0.05)) tile.implicitTiling = { subdivisionScheme: "quadtree" };
  if (chance(0.7)) {
    const uri = pick(URIS);
    const withUri = (u: string) => (chance(0.1) ? { url: u } : { uri: u });
    if (chance(0.15)) tile.contents = [withUri(uri), withUri(pick(URIS))];
    else if (chance(0.1)) tile.content = pick([null, 5, "box.b3dm", []]);
    else tile.content = withUri(uri);
    if (chance(0.5) && (tile.content as { uri?: string })?.uri !== undefined) {
      const u = (tile.content as { uri: string }).uri;
      if (u.endsWith(".b3dm") && !files.has(u) && chance(0.5)) files.set(u, b3dm(glbBox(0, 1 + int(5), 0, 1 + int(9), 0, 2)));
      if (u.endsWith(".json")) files.delete(u);
    }
  }
  if (depth < 3 && chance(0.5)) {
    const kids = 1 + int(2);
    tile.children = Array.from({ length: kids }, () => randTileset(files, depth + 1, dir));
  }
  // a file for a content URI, sometimes a tile of a kind the reader reads
  const content = tile.content as { uri?: string } | undefined;
  if (content?.uri && chance(0.7)) {
    const kind = pick(["b3dm", "b3dm", "i3dm", "pnts", "cmpt", "glb", "garbage"] as const);
    files.set(content.uri, tileBytes(kind, 0));
  }
  if (depth < 2 && chance(0.25)) {
    const sub = { asset: { version: "1.0" }, root: randTileset(files, depth + 2, dir) };
    const name = pick(["sub/tileset.json", "tileset2.json", "sub/tileset.json"]);
    files.set(name, json(sub));
    tile.children = [...(Array.isArray(tile.children) ? tile.children : []), { geometricError: 0, content: { uri: name } }];
  }
  return tile;
}

function randTilesetFile(): { bytes: Uint8Array; files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const root = randTileset(files, 0, "");
  const asset: Record<string, unknown> = { version: pick(["1.0", "1.1", "2.0", "1.10", 1, undefined]) };
  if (chance(0.2)) asset.gltfUpAxis = pick(["Z", "Y", "z"]);
  let doc: Record<string, unknown> = { asset, geometricError: 0, root };
  if (chance(0.03)) doc = { asset, root: pick([null, 0, "", [], "x"]) };
  let text = JSON.stringify(doc);
  if (chance(0.03)) text = `   ${text}\0\0`;
  if (chance(0.02)) text = "[1,2]";
  const b = enc.encode(text);
  return { bytes: b, files };
}

/** bytes cut short or with a byte changed, as the reader might meet them */
function damage(b: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.2 && b.length > 1) return b.slice(0, int(b.length));
  if (r < 0.35 && b.length > 4) {
    const c = b.slice();
    c[int(c.length)] = int(256);
    return c;
  }
  return b;
}

const ROUNDS = Number(process.env.TILES3D_WASM_ROUNDS ?? 1);
const N_TILES = 1500 * ROUNDS;
const N_SETS = 500 * ROUNDS;
const t0 = Date.now();
for (let k = 0; k < N_TILES; k++) {
  const kind = pick(["b3dm", "i3dm", "pnts", "cmpt", "glb", "garbage"] as const);
  const b = tileBytes(kind, 0);
  const variant = damage(b);
  const name = pick(["x.b3dm", "x.i3dm", "x.pnts", "x.cmpt", "x.glb", "x"]);
  compare(`tile ${kind} #${k}`, () => readTiles3dTs(variant, name), 0, [variant, name, undefined]);
}
check(!firstDiff, `${N_TILES.toLocaleString("en")} made-up tiles, whole and cut or scrambled, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (let k = 0; k < N_SETS; k++) {
  const { bytes: tb, files } = randTilesetFile();
  const variant = damage(tb);
  // the tileset's files, as the picker gives them: the tiles under their paths, and cut or scrambled ones beside
  const map = chance(0.8) ? files : new Map<string, Uint8Array>();
  compare(`tileset #${k}`, () => readTiles3dTs(variant, "tileset.json", map), 0, [variant, "tileset.json", map]);
  if (k % 4 === 0) {
    const zipEntries: [string, Uint8Array][] = [["tileset.json", variant]];
    for (const [p, d] of map) zipEntries.push([chance(0.1) ? `deep/${p}` : p, d]);
    const zipped = zipFiles(zipEntries);
    const z = chance(0.1) ? damage(zipped) : zipped;
    compare(`zip #${k}`, () => readTiles3dZipTs(z, "set.zip"), 1, [z, "set.zip"]);
  }
}
check(!firstDiff, `${N_SETS.toLocaleString("en")} made-up tilesets (and their zips), whole and damaged, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
console.log(`  made-up section: ${((Date.now() - t0) / 1000).toFixed(1)} s, ${compared} calls, ${handedOver} handed to the TypeScript so far`);

// ---- the public samples -----------------------------------------------------------------------------------------------

const SAMPLES = process.env.TILES3D_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/3dtiles`;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

if (existsSync(SAMPLES)) {
  const all = walk(SAMPLES);
  const tiles = all.filter((p) => /\.(json|b3dm|i3dm|pnts|cmpt|glb)$/i.test(p));
  const folderFiles = (dir: string): Map<string, Uint8Array> => {
    const files = new Map<string, Uint8Array>();
    for (const p of walk(dir)) {
      const rel = relative(dir, p).split("/").join("/");
      const bytes = new Uint8Array(readFileSync(p));
      files.set(rel, bytes);
      files.set(rel.toLowerCase(), bytes);
      const base = rel.split("/").pop()!.toLowerCase();
      if (!files.has(base)) files.set(base, bytes);
    }
    return files;
  };
  let sampleCount = 0;
  const t1 = Date.now();
  for (const p of tiles) {
    const dir = p.slice(0, p.lastIndexOf("/"));
    const files = folderFiles(dir);
    const data = new Uint8Array(readFileSync(p));
    const name = p.slice(SAMPLES.length + 1);
    compare(`sample ${name}`, () => readTiles3dTs(data, p.slice(p.lastIndexOf("/") + 1), files), 0, [data, p.slice(p.lastIndexOf("/") + 1), files]);
    sampleCount++;
  }
  const folders = [...new Set(tiles.filter((p) => p.endsWith("tileset.json")).map((p) => p.slice(0, p.lastIndexOf("/"))))];
  for (const dir of folders) {
    const entries = walk(dir).map((p): [string, Uint8Array] => [relative(dir, p).split("/").join("/"), new Uint8Array(readFileSync(p))]);
    const zipped = zipFiles(entries);
    compare(`zip ${dir.slice(SAMPLES.length + 1)}`, () => readTiles3dZipTs(zipped, "set.zip"), 1, [zipped, "set.zip"]);
    sampleCount++;
  }
  check(!firstDiff, `${sampleCount} public samples (tilesets with their folders, tiles, zipped folders) read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
  console.log(`  samples section: ${((Date.now() - t1) / 1000).toFixed(1)} s`);
} else {
  console.log(`(no samples at ${SAMPLES})`);
}

// ---- one big file, timed, each alone ----------------------------------------------------------------------------------

{
  // a 707 by 707 grid of vertices: about a million triangles, indices wide (u32)
  const N = 707;
  const p: number[] = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) p.push(x * 0.01, y * 0.01, Math.sin(x * 0.1) * Math.cos(y * 0.1) * 0.5);
  const idx: number[] = [];
  for (let y = 0; y + 1 < N; y++)
    for (let x = 0; x + 1 < N; x++) {
      const a = y * N + x;
      idx.push(a, a + 1, a + N, a + 1, a + N + 1, a + N);
    }
  const big = b3dm(glbFrom(p, idx, true));
  const name = "big.b3dm";
  const ta = performance.now();
  const tsModel = readTiles3dTs(big, name);
  const tsMs = performance.now() - ta;
  const tb = performance.now();
  const rustModel = wasm.strict(0, [big, name, undefined]);
  const rustMs = performance.now() - tb;
  const d = differ(rustModel, tsModel);
  check(!d, `big b3dm (${(idx.length / 3).toLocaleString("en")} triangles) reads the same${d ? `: ${d}` : ""}`);
  console.log(`  big b3dm: TypeScript ${tsMs.toFixed(0)} ms, wasm ${rustMs.toFixed(0)} ms (${(tsMs / rustMs).toFixed(1)}x)`);
  const pointsList = new Array<number[]>(1_000_000);
  for (let i = 0; i < pointsList.length; i++) pointsList[i] = [Math.sin(i) * 100, Math.cos(i) * 100, (i % 97) * 0.1];
  const bigPnts = pnts(pointsList);
  const pa = performance.now();
  const tsPts = readTiles3dTs(bigPnts, "big.pnts");
  const tsPtsMs = performance.now() - pa;
  const pb = performance.now();
  const rustPts = wasm.strict(0, [bigPnts, "big.pnts", undefined]);
  const rustPtsMs = performance.now() - pb;
  const dp = differ(rustPts, tsPts);
  check(!dp, `big pnts (1,000,000 points, all kept) read the same${dp ? `: ${dp}` : ""}`);
  console.log(`  big pnts: TypeScript ${tsPtsMs.toFixed(0)} ms, wasm ${rustPtsMs.toFixed(0)} ms (${(tsPtsMs / rustPtsMs).toFixed(1)}x)`);
}

// ---- routing: after wasm.use(null), index.ts gives read.ts's ------------------------------------------------------------

{
  await wasm.use(null);
  check(!wasm.inUse(), "wasm.use(null) puts the module down");
  const tile = b3dm(box, { RTC_CENTER: [100, 200, 0] });
  const viaIndex = readTiles3d(tile, "r.b3dm");
  const viaTs = readTiles3dTs(tile, "r.b3dm");
  check(differ(viaIndex, viaTs) === "", "index.ts's readTiles3d gives read.ts's model once the module is put down");
  const z = zipFiles([["tileset.json", json({ asset: { version: "1.0" }, root: { boundingVolume: { box: BOX }, geometricError: 0, content: { uri: "box.b3dm" } } })], ["box.b3dm", tile]]);
  check(differ(readTiles3dZip(z, "set.zip"), readTiles3dZipTs(z, "set.zip")) === "", "index.ts's readTiles3dZip gives read.ts's model once the module is put down");
  await wasm.use(bytes);
  check(wasm.inUse(), "the module is started again");
  check(differ(readTiles3d(tile, "r.b3dm"), viaTs) === "", "index.ts's readTiles3d gives read.ts's model with the module in use");
  check(differ(readTiles3dZip(z, "set.zip"), readTiles3dZipTs(z, "set.zip")) === "", "index.ts's readTiles3dZip gives read.ts's model with the module in use");
}

console.log(`  compared ${compared.toLocaleString("en")} calls; handed to the TypeScript ${handedOver}`);
process.exit(failures ? 1 : 0);
