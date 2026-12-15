// Checks the 3ds Max reader under Node. Run from web/:
//   npx tsx packages/max/src/max.check.ts
// Every scene is built here in memory: a compound file (written by the small CFB writer below, with the
// header's mini-stream cutoff at 0 so every stream sits in regular sectors), the class directory, and a
// Scene with nodes, an Editable Mesh, an Editable Poly, a derived wrapper with a modifier, and objects this
// reader counts but does not draw. The bytes are our own reading of the facts in BlenderMax's docs, so the
// checks prove the reader does what those facts say, not that it reads real files. Real public files go
// through MAX_SAMPLES=<folder>: the check walks it and prints one row per file (name, release, streams,
// classes, nodes, chunk ids seen, parts, triangles, skipped, warnings).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readMax, scanMax, maxRelease } from "./read.ts";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// --- byte writers ---------------------------------------------------------------------------------------------

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const u32b = (n: number): Uint8Array => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const f32b = (...xs: number[]): Uint8Array => {
  const b = new Uint8Array(xs.length * 4);
  const v = new DataView(b.buffer);
  xs.forEach((x, i) => v.setFloat32(i * 4, x, true));
  return b;
};
const utf16b = (s: string): Uint8Array => {
  const b = new Uint8Array((s.length + 1) * 2);
  for (let i = 0; i < s.length; i++) new DataView(b.buffer).setUint16(i * 2, s.charCodeAt(i), true);
  return b;
};

/** A primitive chunk: type, signed size counting the 6-byte header, payload. */
function prim(type: number, payload: Uint8Array): Uint8Array {
  const b = new Uint8Array(6 + payload.length);
  const v = new DataView(b.buffer);
  v.setUint16(0, type, true);
  v.setInt32(2, 6 + payload.length, true);
  b.set(payload, 6);
  return b;
}

/** A container chunk: the negative size marks it; `wide` uses the 64-bit size form (size 0, then a signed 8-byte size). */
function container(type: number, kids: Uint8Array[], wide = false): Uint8Array {
  const body = concat(kids);
  if (!wide) {
    const total = 6 + body.length;
    const b = new Uint8Array(total);
    const v = new DataView(b.buffer);
    v.setUint16(0, type, true);
    v.setUint32(2, (total | 0x80000000) >>> 0, true); // the sign bit marks a container
    b.set(body, 6);
    return b;
  }
  const total = 14 + body.length;
  const b = new Uint8Array(total);
  const v = new DataView(b.buffer);
  v.setUint16(0, type, true);
  v.setInt32(2, 0, true);
  v.setBigUint64(6, BigInt(total) | (1n << 63n), true); // the sign bit marks a container
  b.set(body, 14);
  return b;
}

/** A class-table entry: a container of 0x2060 (dll, combined id, superclass) and 0x2042 (name). */
function classEntry(dll: number, id: bigint, sup: number, name: string): Uint8Array {
  const rec = new Uint8Array(16);
  const v = new DataView(rec.buffer);
  v.setInt32(0, dll, true);
  v.setBigUint64(4, id, true);
  v.setUint32(12, sup, true);
  return container(0x2040, [prim(0x2060, rec), prim(0x2042, utf16b(name))]);
}

// --- a minimal compound file writer (version 3, 512-byte sectors, no mini stream) -----------------------------

const END = 0xfffffffe, NONE = 0xffffffff, FATSECT = 0xfffffffd;
function buildCfb(streams: [string, Uint8Array][]): Uint8Array {
  const SECT = 512;
  const dirEntries = 1 + streams.length;
  const dirSectors = Math.ceil(dirEntries / 4);
  const streamSectors = streams.map(([, d]) => Math.max(1, Math.ceil(d.length / SECT)));
  const total = 1 + 1 + dirSectors + streamSectors.reduce((a, b) => a + b, 0); // FAT, dir, streams
  const fatSectors = Math.ceil(total / (SECT / 4));
  // layout: sector 0 .. fatSectors-1 = FAT, then the directory, then each stream
  const dirStart = fatSectors;
  let next = dirStart + dirSectors;
  const starts: number[] = [];
  for (const n of streamSectors) { starts.push(next); next += n; }
  const sectorTotal = next;
  const out = new Uint8Array(SECT * (1 + sectorTotal));
  const v = new DataView(out.buffer);
  // header
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  v.setUint16(0x18, 0x3e, true); v.setUint16(0x1a, 3, true); v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true); v.setUint16(0x20, 6, true);
  v.setUint32(0x2c, fatSectors, true); v.setUint32(0x30, dirStart, true);
  v.setUint32(0x38, 0, true); v.setUint32(0x3c, END, true); v.setUint32(0x44, END, true);
  for (let i = 0; i < 109; i++) v.setUint32(0x4c + i * 4, i < fatSectors ? i : NONE, true);
  // FAT
  const fat = new Uint32Array(fatSectors * (SECT / 4)).fill(NONE);
  for (let i = 0; i < fatSectors; i++) fat[i] = FATSECT;
  const chain = (from: number, count: number) => { for (let i = 0; i < count; i++) fat[from + i] = i + 1 < count ? from + i + 1 : END; };
  chain(dirStart, dirSectors);
  streams.forEach((_, i) => chain(starts[i], streamSectors[i]));
  fat.forEach((n, i) => v.setUint32(SECT + i * 4, n, true));
  // directory: root, then streams as a right-linked list under the root
  const dir = new Uint8Array(dirSectors * SECT);
  const dv = new DataView(dir.buffer);
  for (let e = 0; e < dirSectors * 4; e++) {
    const at = e * 128;
    dv.setUint32(at + 0x44, NONE, true); dv.setUint32(at + 0x48, NONE, true); dv.setUint32(at + 0x4c, NONE, true);
  }
  const entry = (e: number, name: string, type: number, child: number, right: number, start: number, size: number) => {
    const at = e * 128;
    const nb = utf16b(name);
    dir.set(nb, at);
    dv.setUint16(at + 0x40, nb.length, true);
    dir[at + 0x42] = type; dir[at + 0x43] = 1;
    dv.setUint32(at + 0x44, NONE, true); dv.setUint32(at + 0x48, right, true); dv.setUint32(at + 0x4c, child, true);
    dv.setUint32(at + 0x74, start, true); dv.setUint32(at + 0x78, size, true);
  };
  entry(0, "Root Entry", 5, streams.length ? 1 : NONE, NONE, END, 0);
  streams.forEach(([name, d], i) => entry(i + 1, name, 2, NONE, i + 1 < streams.length ? i + 2 : NONE, starts[i], d.length));
  out.set(dir, (dirStart + 1) * SECT);
  streams.forEach(([, d], i) => out.set(d, (starts[i] + 1) * SECT));
  return out;
}

// --- the scene -----------------------------------------------------------------------------------------------

const NODE = 1n, MESH = 0xe44f10b3n, POLY = 0x192f60981bf8338dn, DERIVED = 0x405f22f529263a68n;
const classTable = [
  classEntry(-1, NODE, 1, "Node"), // 0
  classEntry(-1, MESH, 0x10, "Editable Mesh"), // 1
  classEntry(-1, POLY, 0x10, "Editable Poly"), // 2
  classEntry(-1, DERIVED, 0x10, "Object-space wrapper"), // 3 (the wrapper's chunk type is 0x2032, not this index)
  classEntry(-1, 0x77566f65081f1dfcn, 0x10, "Plane"), // 4
  classEntry(-1, 0x7f9e00001017n, 0x810, "Bevel"), // 5
  classEntry(-1, 2n, 1, "RootNode"), // 6
];
const cdir3 = concat(classTable);

/** A node: parent (scene index), name, translation, object reference in slot 1, optional controller in slot 0 and material in slot 3. */
function node(parent: number, name: string, t: number[], object: number | null, controller: number | null = null, material: number | null = null): Uint8Array {
  const keyed = [] as Uint8Array[];
  if (controller !== null) keyed.push(u32b(0), u32b(controller));
  if (object !== null) keyed.push(u32b(1), u32b(object));
  if (material !== null) keyed.push(u32b(3), u32b(material));
  const header = u32b(0);
  const kv = concat([header, ...keyed]);
  return container(0x0000, [
    prim(0x0960, concat([u32b(parent), u32b(0)])),
    prim(0x0962, utf16b(name)),
    prim(0x096a, f32b(...t)),
    prim(0x096b, f32b(0, 0, 0, 1)),
    prim(0x096c, f32b(1, 1, 1)),
    prim(0x2035, kv),
  ]);
}

/** The scene list, in order. Scene index 2 is an Editable Mesh with a 64-bit size form, 4 vertices and 2 triangles. */
function sceneKids(opts: { badMeshIndex?: boolean; cycle?: boolean } = {}): Uint8Array[] {
  // class index 1 is the Editable Mesh; a face record is 20 bytes: three indices, smoothing, flags
  const mesh = container(1, [container(0x08fe, [
    prim(0x0914, concat([u32b(4), f32b(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0)])),
    prim(0x0912, concat([u32b(2),
      u32b(0), u32b(1), u32b(2), u32b(0), u32b(0), // face 0: 0 1 2, smoothing 0, flags 0
      u32b(0), u32b(2), u32b(3), u32b(0), u32b(0)])), // face 1: 0 2 3
  ], true)]);
  const badMesh = opts.badMeshIndex ? concat([u32b(1), u32b(0), u32b(1), u32b(9), u32b(0), u32b(0)]) : null;
  const meshWithBad = badMesh ? container(1, [container(0x08fe, [
    prim(0x0914, concat([u32b(3), f32b(0, 0, 0, 1, 0, 0, 0, 1, 0)])),
    prim(0x0912, badMesh),
  ])]) : mesh;
  // class index 2 is the Editable Poly
  const poly = container(2, [container(0x08fe, [
    prim(0x0100, concat([u32b(4), u32b(10), f32b(0, 0, 0), u32b(11), f32b(1, 0, 0), u32b(12), f32b(1, 1, 0), u32b(13), f32b(0, 1, 0)])),
    container(0x0118, [
      prim(0x0110, concat([u32b(4), u32b(10), u32b(11), u32b(12), u32b(13)])),
      prim(0x0130, new Uint8Array([2, 0])),
    ]),
  ])]);
  // a derived wrapper has the fixed chunk type 0x2032: its positional references are the modifier then the base
  const wrapper = container(0x2032, [prim(0x2034, concat([u32b(7), u32b(2)]))]);
  return [
    prim(0x0006, u32b(0)), // 0: the RootNode (class index 6): not a node
    node(0, "Box", [10, 0, 0], 2, 0), // 1: a node on the Editable Mesh (scene index 2), with a controller in slot 0
    meshWithBad, // 2
    node(0, "Poly", [0, 5, 0], 4), // 3
    poly, // 4
    node(0, "Wrapper", [0, 0, 0], 6), // 5
    wrapper, // 6: a derived object: modifier at 7, base mesh at 2 (the last reference)
    prim(0x0005, u32b(0)), // 7: the Bevel modifier, counted in skipped
    node(0, "Light", [0, 0, 0], 9), // 8
    prim(0x0004, u32b(0)), // 9: a Plane primitive, counted in skipped
    node(0, "Empty", [0, 0, 0], null), // 10: a node with no object
    ...(opts.cycle ? [node(12, "CycleA", [0, 0, 0], 2), node(11, "CycleB", [0, 0, 0], 2)] : []), // 11 and 12: each the other's parent
  ];
}

function sceneTop(opts: Parameters<typeof sceneKids>[0] = {}): Uint8Array {
  return container(0x200e, sceneKids(opts));
}

const dllDir = prim(0x21c0, u32b(10)); // a version header only
const summaryUtf16 = (s: string) => utf16b(s);
const summary = concat([new Uint8Array(48), summaryUtf16("General"), new Uint8Array(4), summaryUtf16("3ds max Version: 9.0")]);
const summary14 = concat([new Uint8Array(48), summaryUtf16("3ds Max "), summaryUtf16(": 14.00")]);

const sceneBytes = sceneTop();
const good = buildCfb([["Scene", sceneBytes], ["ClassDirectory3", cdir3], ["DllDirectory", dllDir], ["\x05DocumentSummaryInformation", summary]]);

// 1. the container and release
{
  const m = readMax(good, "built.max");
  check(m.parts.length === 3, `three parts (Box, Poly, Wrapper), got ${m.parts.length}`);
  const tris = m.parts.reduce((a, p) => a + faceCount(p), 0);
  check(tris === 6, `six triangles (2 + 2 + 2), got ${tris}`);
  const box = m.parts.find((p) => p.name === "Box");
  check(!!box && Math.abs(facesOf(box)[0][0] - 10) < 1e-6, "Box is moved by its stored translation (x = 10)");
  const poly = m.parts.find((p) => p.name === "Poly");
  check(!!poly && Math.abs(facesOf(poly)[0][1] - 5) < 1e-6, "Poly is moved by its stored translation (y = 5)");
  check(m.skipped["Plane"] === 1, `the Plane is counted in skipped, got ${m.skipped["Plane"]}`);
  check(m.skipped["modifier Bevel"] === 1, `the Bevel modifier is counted in skipped, got ${m.skipped["modifier Bevel"]}`);
  check(m.frame?.mm === 25.4 && m.frame?.yUp === false, "frame is inches and z up (Config not read)");
  check(m.warnings?.some((w) => w.includes("Config")) === true, "warns that units are not read from Config");
  check(m.warnings?.some((w) => w.includes("controller(s) not evaluated")) === true, "warns about the node whose controller is not evaluated (slot 0 is a Node class here)");
}
{
  const r = maxRelease(summary);
  check(r?.version === "9.0" && r.year === null, `a 9.0 summary reads as version 9.0 with no year, got ${JSON.stringify(r)}`);
  const r14 = maxRelease(summary14);
  check(r14?.version === "14.00" && r14.year === 2012, `a 14.00 summary reads as 14.00 = 2012, got ${JSON.stringify(r14)}`);
  check(maxRelease(new Uint8Array(0)) === null, "no summary, no release");
}

// 2. the stream and chunk walk
{
  const s = scanMax(good);
  check(s.streams.includes("Scene") && s.streams.includes("ClassDirectory3"), "scanMax lists the streams");
  check(s.classes === classTable.length, `scanMax counts the class table (${classTable.length}), got ${s.classes}`);
  check(s.nodes === 5, `scanMax counts the nodes (Box, Poly, Wrapper, Light, Empty), got ${s.nodes}`);
  check((s.census.get(0x2060) ?? 0) === classTable.length, "the census counts the class records");
}

// 3. the 64-bit chunk size form and a damaged chunk
{
  const wide = concat([prim(0x0001, u32b(1)), container(0x0002, [prim(0x0003, u32b(2))], true)]);
  const cdir = buildCfb([["Scene", container(0x200e, [container(0x0000, [prim(0x0001, u32b(7))], true)])], ["ClassDirectory3", cdir3]]);
  const m = readMax(cdir, "wide.max");
  check(m.parts.length === 0, "a Scene with a 64-bit size container reads without error (no meshes in it)");
  const bad = concat([prim(0x0000, u32b(1))]);
  bad.set(new Uint8Array([0x00, 0x00, 0xff, 0x7f, 0x00, 0x00]), 0); // a size of 0x7fff (bigger than the stream)
  const broken = buildCfb([["Scene", bad], ["ClassDirectory3", cdir3]]);
  let threw = false;
  try { readMax(broken, "broken.max"); } catch (e) { threw = /runs past/.test(String(e)); }
  check(threw, "a chunk that runs past its stream is refused with a message, not read on");
  void wide;
}

// 4. refusals
{
  let msg = "";
  try { readMax(new Uint8Array(600), "junk.max"); } catch (e) { msg = String(e); }
  check(/isn't a 3ds Max scene/.test(msg), "a file without the compound header is refused");
  msg = "";
  try { readMax(buildCfb([["ClassDirectory3", cdir3]]), "noscene.max"); } catch (e) { msg = String(e); }
  check(/no Scene stream/.test(msg), "a file with no Scene stream is refused");
  msg = "";
  try { readMax(buildCfb([["Scene", sceneTop({ cycle: true })], ["ClassDirectory3", cdir3]]), "cycle.max"); } catch (e) { msg = String(e); }
  check(/cycle/.test(msg), `a parent cycle is refused, never looped (got: ${msg})`);
}

// 5. a bad face index is skipped and counted
{
  const m = readMax(buildCfb([["Scene", sceneTop({ badMeshIndex: true })], ["ClassDirectory3", cdir3]]), "bad.max");
  // the one bad face is read once for each node that uses its mesh (Box and Wrapper), so it is counted twice
  check((m.skipped["face with a bad vertex index"] ?? 0) === 2, `a face with a bad vertex index is skipped and counted per read, got ${m.skipped["face with a bad vertex index"]}`);
}

// MAX_SAMPLES=<folder>: one row per public file
// 4. a Standard material's diffuse colour goes on the part of the node that uses it (a node with no material has none)
{
  const cdirS = concat([classEntry(-1, NODE, 1, "Node"), classEntry(-1, MESH, 0x10, "Editable Mesh"), classEntry(-1, 2n, 0xc00, "Standard"), classEntry(-1, 0x77566f65081f1dfcn, 0x10, "Plane")]);
  const sq = container(1, [container(0x08fe, [
    prim(0x0914, concat([u32b(4), f32b(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0)])),
    prim(0x0912, concat([u32b(2), u32b(0), u32b(1), u32b(2), u32b(0), u32b(0), u32b(0), u32b(2), u32b(3), u32b(0), u32b(0)])),
  ], true)]);
  const standard = container(2, [prim(0x2034, concat([u32b(5), u32b(4), u32b(6)]))]); // shader 5, texture maps 4, colours 6
  const colours = container(0x0000, [prim(0x2034, u32b(7))]); // its first reference is the parameter block
  const paramBlock = container(0x0000, [prim(0x0110, concat([new Uint8Array([1, 0, 0, 0]), f32b(0.25, 0.5, 0.75)]))]); // property 1 = diffuse
  const kids = [
    prim(0x0003, u32b(0)), // 0: the root, a plane-class placeholder
    node(0, "Painted", [0, 0, 0], 2, null, 3), // 1: uses the Standard material at 3
    sq, // 2
    standard, // 3
    prim(0x0003, u32b(0)), // 4: texture maps placeholder
    prim(0x0003, u32b(0)), // 5: shader placeholder
    colours, // 6
    paramBlock, // 7
    node(0, "Plain", [0, 0, 0], 2), // 8: no material reference
  ];
  const m = readMax(buildCfb([["Scene", container(0x200e, kids)], ["ClassDirectory3", cdirS]]), "standard.max");
  const painted = m.parts.find((p) => p.name === "Painted");
  const plain = m.parts.find((p) => p.name === "Plain");
  check(!!painted?.color && Math.abs(painted.color.r - 0.25) < 1e-6 && Math.abs(painted.color.g - 0.5) < 1e-6 && Math.abs(painted.color.b - 0.75) < 1e-6, `a Standard material's diffuse goes on its node's part, got ${JSON.stringify(painted?.color)}`);
  check(plain !== undefined && plain.color === undefined, "a node with no material reference has no colour");
  check(m.warnings?.some((w) => w.includes("Standard diffuse")) === true, "warns that multi-material sub-materials are not split");
}

// 5. a spline behind a derived wrapper is read as a closed polyline through its knots, in millimetres
{
  const cdirL = concat([classEntry(-1, NODE, 1, "Node"), classEntry(-1, MESH, 0x10, "Editable Mesh"), classEntry(-1, 0x1234n, 0x40, "Line")]);
  const knot = (x: number, y: number): Uint8Array => concat([u32b(3), u32b(0), f32b(0.333), f32b(x, y, 0), f32b(x, y, 0), f32b(x, y, 0), f32b(0)]);
  const line = container(2, [container(0x2000, [container(0x1010, [container(0x1010, [container(0x1010, [
    prim(0x290a, concat([knot(0, 0), knot(10, 0), knot(10, 4)])),
    prim(0x290d, u32b(1)),
  ])])])])]);
  const kids = [
    prim(0x0003, u32b(0)), // 0: root placeholder
    node(0, "Path", [0, 0, 0], 2), // 1: its object is the derived wrapper at 2
    container(0x2032, [prim(0x2034, concat([u32b(4), u32b(3)]))]), // 2: a modifier at 4, the base line at 3
    line, // 3
    prim(0x0005, u32b(0)), // 4: the modifier, counted in skipped
  ];
  const m = readMax(buildCfb([["Scene", container(0x200e, kids)], ["ClassDirectory3", cdirL]]), "spline.max");
  const sh = m.shapes?.[0]?.shape as { kind: string; points: { x: number; y: number }[]; closed: boolean } | undefined;
  check(m.shapes?.length === 1 && sh?.kind === "polyline" && sh.closed === true && sh.points.length === 3, `a closed spline reads as one closed polyline through its 3 knots, got ${JSON.stringify(sh)}`);
  check(!!sh && Math.abs(sh.points[1].x - 254) < 1e-6, `knots are in millimetres (10 in = 254 mm), got ${sh?.points[1].x}`);
  check(m.warnings?.some((w) => w.includes("spline(s) read as 2D polylines")) === true, "warns that spline curves are flattened");
}

// 5b. a shape of two splines (a letter and its hole): both come in; a curved span (handles off the knots) is flattened
// through its handles, and the split Max 3 layout (0x2908 types, 0x290C points) reads the same knots
{
  const cdirL = concat([classEntry(-1, NODE, 1, "Node"), classEntry(-1, 0x1234n, 0x40, "Text")]);
  // knot type, line type, aux, point, in, out, trailing word
  const knot = (p: number[], inV: number[], outV: number[], lineType = 0): Uint8Array => concat([u32b(1), u32b(lineType), f32b(0), f32b(...p), f32b(...inV), f32b(...outV), u32b(0)]);
  // a quarter-circle-like span from (0,0) to (10,10), handles at (5,0) and (10,5); then a straight span back
  const curved = container(0x1010, [
    prim(0x2900, u32b(2)),
    prim(0x290a, concat([knot([0, 0, 0], [0, 0, 0], [5, 0, 0]), knot([10, 10, 0], [10, 5, 0], [10, 10, 0], 1)])),
    prim(0x290d, u32b(0)),
  ]);
  const split = container(0x1010, [
    prim(0x2900, u32b(3)),
    prim(0x2908, concat([u32b(1), u32b(1), f32b(0), u32b(1), u32b(1), f32b(0), u32b(1), u32b(1), f32b(0)])),
    prim(0x290c, concat([f32b(20, 0, 0, 20, 0, 0, 20, 0, 0), f32b(30, 0, 0, 30, 0, 0, 30, 0, 0), f32b(30, 5, 0, 30, 5, 0, 30, 5, 0)])),
    prim(0x290d, u32b(1)),
  ]);
  const text = container(1, [container(0x2000, [curved, split])]); // class 1, the Text
  const kids = [prim(0x0003, u32b(0)), node(0, "Letter", [0, 0, 0], 2), text];
  const m = readMax(buildCfb([["Scene", container(0x200e, kids)], ["ClassDirectory3", cdirL]]), "text.max");
  const shapes = (m.shapes ?? []).map((s) => s.shape as { kind: string; points: { x: number; y: number }[]; closed: boolean });
  check(shapes.length === 2, `both splines of the shape come in, got ${shapes.length}`);
  const c = shapes[0];
  // open, 2 knots: 1 + 11 curve steps + 1 end = 13 points; the curve's middle (t = 0.5) is (6.875, 3.125) in, (174.625, 79.375) mm
  check(c?.closed === false && c.points.length === 13, `the curved span is flattened to 13 points, got ${c?.points.length}`);
  const mid = c?.points[6];
  check(!!mid && Math.abs(mid.x - 174.625) < 1e-3 && Math.abs(mid.y - 79.375) < 1e-3, `the curve passes through its Bezier midpoint (174.625, 79.375) mm, got ${JSON.stringify(mid)}`);
  const t = shapes[1];
  check(t?.closed === true && t.points.length === 3 && Math.abs(t.points[1].x - 762) < 1e-3, `the split layout reads a closed straight triangle, got ${JSON.stringify(t)}`);
}

// 5c. a Text object: its string "ABA" laid out from one glyph per character by their advances (the A drawn twice)
{
  const cdirL = concat([classEntry(-1, NODE, 1, "Node"), classEntry(-1, 0x1235n, 0x40, "Text")]);
  const knot = (x: number, y: number): Uint8Array => concat([u32b(1), u32b(1), f32b(0), f32b(x, y, 0), f32b(x, y, 0), f32b(x, y, 0), u32b(0)]);
  const glyph = (code: number, advance: number, xs: number[]) => container(0x1030, [
    prim(0x1000, u32b(code)),
    prim(0x1010, f32b(advance)),
    container(0x1020, [container(0x1010, [prim(0x2900, u32b(3)), prim(0x290a, concat([knot(xs[0], 0), knot(xs[1], 0), knot(xs[1], 10)])), prim(0x290d, u32b(1))])]),
  ]);
  const str = new TextEncoder().encode("ABA\0");
  const text = container(1, [prim(0x1010, concat([u32b(str.length), str])), glyph(65, 100, [0, 50]), glyph(66, 80, [0, 40])]);
  const kids = [prim(0x0003, u32b(0)), node(0, "Words", [0, 0, 0], 2), text];
  const m = readMax(buildCfb([["Scene", container(0x200e, kids)], ["ClassDirectory3", cdirL]]), "words.max");
  const firstXs = (m.shapes ?? []).map((sh) => Math.round((sh.shape as { points: { x: number }[] }).points[0].x / 25.4));
  check(JSON.stringify(firstXs) === "[0,100,180]", `the text's glyphs sit at their advances (0, 100, 180 in), got ${JSON.stringify(firstXs)}`);
}

// 5d. standard primitives built from their ParamBlock2 records (0x000E, 19 bytes: the parameter id first, the value
// last): a Box of length 20 (y), width 10 (x), height 5 stands on its pivot; a Cylinder of radius 2 and height -3
// hangs below it; a Plane with no parameter block is counted, not built
{
  const cdirL = concat([classEntry(-1, NODE, 1, "Node"), classEntry(-1, 0x10n, 0x10, "Box"), classEntry(-1, 0x12n, 0x10, "Cylinder"),
    classEntry(-1, 0x77566f65081f1dfcn, 0x10, "Plane"), classEntry(-1, 0x82n, 0x82, "ParamBlock2")]);
  const rec = (id: number, bytes: Uint8Array) => {
    const r = new Uint8Array(19);
    r[0] = id & 0xff; r[1] = id >> 8;
    r.set(bytes, 15);
    return prim(0x000e, r);
  };
  const f = (x: number) => f32b(x);
  const i = (x: number) => u32b(x);
  const block = (...recs: Uint8Array[]) => container(4, [prim(0x0009, new Uint8Array(16)), ...recs]);
  const kids = [
    prim(0x0003, u32b(0)),
    node(0, "Crate", [0, 0, 0], 2), // 1
    container(1, [prim(0x2034, u32b(3))]), // 2: the Box, its parameters at 3
    block(rec(0, f(20)), rec(1, f(10)), rec(2, f(5))), // 3
    node(0, "Post", [0, 0, 0], 5), // 4
    container(2, [prim(0x2034, u32b(6))]), // 5: the Cylinder, its parameters at 6
    block(rec(0, f(2)), rec(1, f(-3)), rec(4, i(8))), // 6: 8 sides
    node(0, "Ground", [0, 0, 0], 8), // 7
    container(3, []), // 8: a Plane with no references
  ];
  const m = readMax(buildCfb([["Scene", container(0x200e, kids)], ["ClassDirectory3", cdirL]]), "prims.max");
  const bounds = (name: string) => {
    const part = m.parts.find((p) => p.name === name);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const t of facesOfMaybe(part) ?? []) for (let k = 0; k < 9; k++) { lo[k % 3] = Math.min(lo[k % 3], t[k]); hi[k % 3] = Math.max(hi[k % 3], t[k]); }
    return { n: facesOfMaybe(part).length ?? 0, box: [...lo, ...hi].map((v) => Math.round(v * 1000) / 1000).join(",") };
  };
  const crate = bounds("Crate"), post = bounds("Post");
  check(crate.n === 12 && crate.box === "-5,-10,0,5,10,5", `the Box stands on its pivot, 10 wide (x) by 20 long (y) by 5 high, got ${JSON.stringify(crate)}`);
  check(post.n === 32 && post.box === "-2,-2,-3,2,2,0", `the Cylinder of 8 sides hangs 3 below its pivot, got ${JSON.stringify(post)}`);
  check(m.skipped["Plane"] === 1, `the Plane without parameters is counted, got ${m.skipped["Plane"]}`);
  check(m.warnings?.some((w) => w.includes("1 Box, 1 Cylinder built from their parameters")) === true, `warns which primitives were built, got ${JSON.stringify(m.warnings)}`);
}

// 5e. an Extrude modifier (class 0xA0, its amount parameter 0 in a 0x0002 record) over a square with a square hole:
// a solid 10 high, walls round both outlines, the hole left open in both caps
{
  const cdirL = concat([classEntry(-1, NODE, 1, "Node"), classEntry(-1, 0x1234n, 0x40, "Line"), classEntry(-1, 0xa0n, 0x810, "Extrude"), classEntry(-1, 0x5n, 0x8, "ParamBlock")]);
  const knot = (x: number, y: number): Uint8Array => concat([u32b(1), u32b(1), f32b(0), f32b(x, y, 0), f32b(x, y, 0), f32b(x, y, 0), u32b(0)]);
  const ring = (pts: number[][]) => container(0x1010, [prim(0x2900, u32b(pts.length)), prim(0x290a, concat(pts.map(([x, y]) => knot(x, y)))), prim(0x290d, u32b(1))]);
  const shape = container(1, [container(0x2000, [ring([[0, 0], [10, 0], [10, 10], [0, 10]]), ring([[3, 3], [3, 7], [7, 7], [7, 3]])])]);
  const param = (id: number, v: Uint8Array, tag: number) => container(0x0002, [prim(0x0003, u32b(id)), prim(tag, v)]);
  const kids = [
    prim(0x0003, u32b(0)),
    node(0, "Frame", [0, 0, 0], 2), // 1
    container(0x2032, [prim(0x2034, concat([u32b(3), u32b(5)]))]), // 2: the Extrude at 3 over the shape at 5
    container(2, [prim(0x2034, u32b(4))]), // 3: the Extrude, its parameters at 4
    container(3, [prim(0x0001, u32b(10)), param(0, f32b(10), 0x0100), param(2, u32b(1), 0x0101), param(3, u32b(1), 0x0101)]), // 4
    shape, // 5
  ];
  const m = readMax(buildCfb([["Scene", container(0x200e, kids)], ["ClassDirectory3", cdirL]]), "extrude.max");
  const part = m.parts.find((p) => p.name === "Frame");
  const zs = (facesOfMaybe(part) ?? []).flatMap((t) => [t[2], t[5], t[8]]);
  check(facesOfMaybe(part).length === 32, `16 wall and 16 cap triangles, got ${facesOfMaybe(part).length}`);
  check(zs.length > 0 && Math.min(...zs) === 0 && Math.max(...zs) === 10, `the solid runs from z 0 to 10, got ${Math.min(...zs)}..${Math.max(...zs)}`);
  check((m.shapes ?? []).length === 0 && m.skipped["modifier Extrude"] === undefined, `the shape is used, not drawn in 2D, and its Extrude not counted as left out`);
  // no cap triangle covers the hole's centre (5, 5)
  const covers = (facesOfMaybe(part) ?? []).some((t) => {
    if (t[2] !== 0 || t[5] !== 0 || t[8] !== 0) return false;
    const s = (ax: number, ay: number, bx: number, by: number) => (bx - ax) * (5 - ay) - (by - ay) * (5 - ax);
    const d1 = s(t[0], t[1], t[3], t[4]), d2 = s(t[3], t[4], t[6], t[7]), d3 = s(t[6], t[7], t[0], t[1]);
    return (d1 > 0 && d2 > 0 && d3 > 0) || (d1 < 0 && d2 < 0 && d3 < 0);
  });
  check(!covers, "the hole stays open in the cap");
}

// 6. a Position/Rotation/Scale controller: Position XYZ (a keyed Y: its earliest key wins over the static value),
// Euler XYZ 90 degrees about Z, Bezier Scale 2. A vertex (1, 0, 0) goes to (5, 5, 0): scale, rotate, then move.
{
  const cdirC = concat([
    classEntry(-1, NODE, 1, "Node"), classEntry(-1, MESH, 0x10, "Editable Mesh"), classEntry(-1, 0x2005n, 0x9008, "Position/Rotation/Scale"),
    classEntry(-1, 0xffee238a118f7e02n, 0x900b, "Position XYZ"), classEntry(-1, 0x2012n, 0x900c, "Euler XYZ"),
    classEntry(-1, 0x2010n, 0x900d, "Bezier Scale"), classEntry(-1, 0x2007n, 0x9003, "Bezier Float"),
  ]);
  const floatCtl = (stat: number, keys?: Uint8Array): Uint8Array => container(6, [
    ...(keys ? [prim(0x2516, keys)] : []),
    container(0x7127, [prim(0x2501, f32b(stat))]),
  ]);
  const rec = (time: number, value: number): Uint8Array => concat([u32b(time), u32b(0), f32b(value), f32b(0), f32b(0)]);
  const kids = [
    prim(0x0006, u32b(0)), // 0: a placeholder (Bezier Float class, not a node)
    node(0, "Rot", [0, 0, 0], 2, 3), // 1: object scene 2, controller scene 3
    container(1, [container(0x08fe, [
      prim(0x0914, concat([u32b(3), f32b(1, 0, 0, 2, 0, 0, 1, 1, 0)])),
      prim(0x0912, concat([u32b(1), u32b(0), u32b(1), u32b(2), u32b(0), u32b(0)])),
    ], true)]), // 2: the mesh
    container(2, [prim(0x2034, concat([u32b(4), u32b(8), u32b(12)]))]), // 3: PRS: position 4, rotation 8, scale 12
    container(3, [prim(0x2034, concat([u32b(5), u32b(6), u32b(7)]))]), // 4: Position XYZ: X 5, Y 6, Z 7
    floatCtl(5), // 5: X static 5
    floatCtl(99, concat([rec(480, 7), rec(0, 3)])), // 6: Y keyed (earliest key 3) with a static 99 that must not win
    floatCtl(0), // 7: Z static 0
    container(4, [prim(0x2034, concat([u32b(9), u32b(10), u32b(11)])), prim(0x1003, u32b(0))]), // 8: Euler XYZ, order XYZ
    floatCtl(0), // 9: angle X
    floatCtl(0), // 10: angle Y
    floatCtl(Math.PI / 2), // 11: angle Z
    container(5, [prim(0x2505, f32b(2, 2, 2, 0, 0, 0, 1))]), // 12: Bezier Scale 2 (uniform, axis identity)
  ];
  const m = readMax(buildCfb([["Scene", container(0x200e, kids)], ["ClassDirectory3", cdirC]]), "prs.max");
  const part = m.parts.find((p) => p.name === "Rot");
  const f = facesOfMaybe(part)[0];
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  check(!!f && near(f[0], 5) && near(f[1], 5) && near(f[2], 0), `a PRS controller places a vertex (1,0,0) at (5,5,0), got ${f ? [f[0], f[1], f[2]].map((x) => x.toFixed(4)).join(",") : "none"}`);
  check(!!f && near(f[3], 5) && near(f[4], 7) && near(f[5], 0), `the second vertex (2,0,0) goes to (5,7,0), got ${f ? [f[3], f[4], f[5]].map((x) => x.toFixed(4)).join(",") : "none"}`);
}

const folder = process.env.MAX_SAMPLES;
if (folder) {
  for (const f of readdirSync(folder).filter((n) => /\.max$/i.test(n)).sort()) {
    const path = join(folder, f);
    const bytes = new Uint8Array(readFileSync(path));
    try {
      const s = scanMax(bytes);
      const m = readMax(bytes, f);
      const tris = m.parts.reduce((a, p) => a + faceCount(p), 0);
      const top = [...s.census].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t, n]) => `0x${t.toString(16)}:${n}`).join(" ");
      console.log(`row ${f} | release ${s.release ? s.release.version + (s.release.year ? " (" + s.release.year + ")" : "") : "?"} | streams ${s.streams.join(",")} | classes ${s.classes} | nodes ${s.nodes} | chunks ${s.chunkedStreams} walked, unchunked ${s.unchunkedStreams.join(",") || "none"} | chunk ids ${top} | parts ${m.parts.length} | triangles ${tris} | skipped ${JSON.stringify(m.skipped)} | warnings ${m.warnings?.length ?? 0}`);
    } catch (e) {
      console.log(`row ${f} | refused: ${String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
