// Checks meshSimplify's numbers in Rust (ops 1301 to 1303, vwx/rust/src/mesh_simplify.rs) against their TypeScript bodies
// (readMeshFlatTs, meshHeadTs, mapValuesTs in meshSimplify.ts), to the bit: made-up mesh records (vertices with NaN, -0 and
// Infinity, faces of 0 to 6 corners with bad vertex numbers and short records, UV dictionaries whole, missing, mis-sized or
// mistyped), point lists, and carried values with per-face maps. Each made-up record is also read through readMesh's
// fallback path and simplified once with the module in use (simplifiedMesh, strict), to see the whole path run.
// Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/meshReadWasm.check.ts </dev/null
// (MESH_ROUNDS, default 4,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { rng } from "./vwxMarionette.fixtures.ts";
import { mapValuesTs, meshHeadTs, readMeshFlatTs, simplifiedMesh } from "./meshSimplify.ts";
import { Rec } from "./records.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.MESH_ROUNDS ?? 4000);

const rnd = rng(1301);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, 1, -1, 2.5, 100, -37.25, 1e-9, -0, NaN, Infinity, -Infinity, 12345.678];

const counts = { meshes: 0, faces: 0, vertices: 0, whole: 0, unread: 0, uv: 0, handedOver: 0, simplified: 0 };
let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};

const u16 = (d: Uint8Array, o: number, v: number): void => {
  d[o] = v & 0xff;
  d[o + 1] = (v >>> 8) & 0xff;
};
const u32 = (d: Uint8Array, o: number, v: number): void => {
  new DataView(d.buffer, d.byteOffset).setUint32(o, v >>> 0, true);
};
const f64 = (d: Uint8Array, o: number, v: number): void => {
  new DataView(d.buffer, d.byteOffset).setFloat64(o, v, true);
};
const rec = (type: number, size: number): Uint8Array => {
  const d = new Uint8Array(size);
  new DataView(d.buffer).setBigUint64(0, BigInt(size), true);
  d[0x19] = type;
  return d;
};
const randomBytes = (d: Uint8Array): void => {
  for (let i = 0; i < d.length; i++) if (rnd() < 0.5) d[i] = Math.floor(rnd() * 256);
};

/** A TDMDeMeT dictionary: a normal and a (u, v) per vertex, optional per-face values, and the count (key 6). */
function dictionary(n: number, faces: number, opts: { perFace: boolean; counts: boolean; drop: number; badType: boolean }): Uint8Array {
  const blocks: { key: number; type: number; count: number; bytes: Uint8Array }[] = [];
  const add = (key: number, type: number, count: number, fill: (d: DataView, o: number) => void): void => {
    const size = (type === 8 ? 4 : type === 6 ? 8 : 1) * count;
    const bytes = new Uint8Array(6 + size);
    bytes[0] = type;
    new DataView(bytes.buffer).setUint32(2, count, true);
    if (type !== 1) fill(new DataView(bytes.buffer), 6);
    blocks.push({ key, type, count, bytes });
  };
  const fillF = (dv: DataView, o: number, k: number): void => {
    for (let i = 0; i < k; i++) dv.setFloat64(o + 8 * i, rnd() < 0.8 ? rnd() * 50 - 25 : pick(COORDS), true);
  };
  if (opts.drop !== 1) add(1, opts.badType ? 1 : 6, 3 * n, (dv, o) => fillF(dv, o, 3 * n));
  if (opts.drop !== 2) add(2, 6, 2 * n, (dv, o) => fillF(dv, o, 2 * n));
  if (opts.perFace) add(3, 8, 2 * faces, (dv, o) => {
    for (let i = 0; i < 2 * faces; i++) dv.setInt32(o + 4 * i, Math.floor(rnd() * 9) - 4, true);
  });
  if (opts.counts) add(6, 6, 1, (dv, o) => dv.setFloat64(o, rnd() < 0.9 ? n : n + 1, true));
  const dir = 6 * (blocks.length + 1);
  const total = blocks.reduce((s, b) => s + b.bytes.length, 0);
  const d = new Uint8Array(0x60 + dir + total + 6);
  new DataView(d.buffer).setBigUint64(0, BigInt(d.length), true);
  d.set([0x54, 0x44, 0x4d, 0x44], 0x50);
  d.set([0x65, 0x4d, 0x65, 0x54], 0x56);
  u16(d, 0x5a, blocks.length);
  let off = dir;
  blocks.forEach((b, i) => {
    u16(d, 0x60 + 6 * i, b.key);
    u32(d, 0x60 + 6 * i + 2, off);
    d.set(b.bytes, 0x60 + off);
    off += b.bytes.length;
  });
  u32(d, 0x5c, off);
  return d;
}

/** A mesh (40) with its face children (41) and optionally a TDMD aux (76). */
function mesh(size?: { n: number; nf: number }): Rec {
  const n = size?.n ?? pick([0, 1, 2, 3, 4, 5, 8, 13, 40]);
  const nf = size?.nf ?? pick([0, 1, 2, 3, 5, 9, 30]);
  const bad = size ? false : rnd() < 0.15;
  const data = rec(40, 0xd4 + 28 * n);
  u32(data, 0xd0, n);
  for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) f64(data, 0xd4 + 28 * v + 8 * k, rnd() < 0.85 ? rnd() * 200 - 100 : pick(COORDS));
  for (let v = 0; v < n; v++) data.set([0, 1, 0, 0], 0xd4 + 28 * v + 24);
  if (bad && rnd() < 0.3) u32(data, 0xd0, n + 1);
  const children: Rec[] = [];
  for (let i = 0; i < nf; i++) {
    const k = size ? 3 : pick([0, 1, 2, 3, 3, 4, 4, 5, 6]);
    const short = !size && rnd() < 0.05;
    const f = rec(41, short ? 0x80 : 0xce + 4 * k);
    randomBytes(f.subarray(0x20, 0x50));
    f[0x19] = 41;
    if (!short) {
      u16(f, 0xcc, k);
      for (let j = 0; j < k; j++) {
        const v = n === 0 ? 1 : !size && rnd() < 0.03 ? pick([0, n + 1]) : 1 + Math.floor(rnd() * n);
        u32(f, 0xce + 4 * j, v);
      }
    }
    children.push(new Rec(f));
  }
  if (size || rnd() < 0.7) {
    const dict = dictionary(n, nf, {
      perFace: size ? true : rnd() < 0.5,
      counts: size ? true : rnd() < 0.8,
      drop: !size && rnd() < 0.1 ? pick([1, 2]) : 0,
      badType: !size && rnd() < 0.05,
    });
    const aux = rec(76, dict.length);
    aux.set(dict);
    aux[0x19] = 76;
    children.push(new Rec(aux));
  }
  const r = new Rec(data);
  r.children = children;
  for (const c of children) c.parent = r;
  return r;
}

/** The faces' records end to end and their n + 1 offsets: the input shape of op 1301 (meshSimplify.ts readMeshFlat). */
function flatFaces(faces: readonly Uint8Array[]): [Uint8Array, Float64Array] {
  const all = new Uint8Array(faces.reduce((k, f) => k + f.length, 0));
  const offsets = new Float64Array(faces.length + 1);
  let at = 0;
  faces.forEach((f, i) => {
    offsets[i] = at;
    all.set(f, at);
    at += f.length;
  });
  offsets[faces.length] = at;
  return [all, offsets];
}

function checkRead(r: Rec): void {
  const faces = r.children.filter((c) => c.type === 41).map((c) => c.data);
  const tdmd = r.children.find((c) => c.type === 76 && String.fromCharCode(...c.data.subarray(0x50, 0x54), ...c.data.subarray(0x56, 0x5a)) === "TDMDeMeT");
  const dict = tdmd ? tdmd.data : null;
  const want = readMeshFlatTs(r.data, faces, dict);
  let got: typeof want;
  try {
    got = wasm.strict(1301, [r.data, ...flatFaces(faces), dict]) as typeof want;
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    throw e;
  }
  counts[want.status === 0 ? "whole" : want.status === 1 ? "unread" : "uv"]++;
  if (got.status !== want.status) return fail(`status ${got.status} against ${want.status}`);
  if (want.status !== 0) return;
  for (const k of ["points", "starts", "corners", "entries", "carried"] as const) {
    if (!same(got[k], want[k])) fail(`read ${k} differs (${got[k].length} against ${want[k].length})`);
  }
}

function checkHead(): void {
  const n = pick([0, 1, 2, 7, 60]);
  const p = new Float64Array(3 * n);
  for (let i = 0; i < p.length; i++) p[i] = rnd() < 0.8 ? rnd() * 300 - 150 : pick(COORDS);
  const want = meshHeadTs(p);
  const got = wasm.strict(1302, [p]) as typeof want;
  if (!same(got.vertices, want.vertices)) fail(`head vertices differ at ${n}`);
  if (!same(got.bounds, want.bounds)) fail(`head bounds differ at ${n}`);
}

function checkMapValues(): void {
  const m = pick([0, 1, 2, 5, 33]);
  const carried = new Float64Array(5 * m);
  for (let i = 0; i < carried.length; i++) carried[i] = rnd() < 0.8 ? rnd() * 4 - 2 : pick([0, -0, 1e-300, NaN, Infinity]);
  const nf = pick([0, 1, 4, 9]);
  const from = Uint32Array.from({ length: nf }, () => Math.floor(rnd() * 12));
  const old = new Uint8Array(0x60 + 64 + 8 * 12);
  for (let i = 0; i < old.length; i++) old[i] = Math.floor(rnd() * 256);
  const perFaceAt = rnd() < 0.7 ? 0x60 + 8 : -1;
  const want = mapValuesTs(carried, m, from, old, perFaceAt);
  const got = wasm.strict(1303, [carried, m, from, old, perFaceAt]) as typeof want;
  for (const k of ["normals", "uvs", "perFace"] as const) {
    if (!same(got[k], want[k])) fail(`mapValues ${k} differ (m ${m}, faces ${nf})`);
  }
}

const t0 = performance.now();
for (let round = 0; round < ROUNDS; round++) {
  counts.meshes++;
  const r = mesh();
  counts.faces += r.children.filter((c) => c.type === 41).length;
  counts.vertices += Math.floor((r.data.length - 0xd4) / 28);
  checkRead(r);
  if (round % 4 === 0) checkHead();
  if (round % 4 === 1) checkMapValues();
  if (round % 3 === 0) {
    try {
      const out = simplifiedMesh(r, 0.5);
      if ("recs" in out) counts.simplified++;
    } catch (e) {
      if (!(e instanceof HandedToTypeScript)) fail(`simplifiedMesh threw: ${String(e)}`);
    }
  }
}
const ms = performance.now() - t0;
console.log(`meshes ${counts.meshes} (faces ${counts.faces}, vertices ${counts.vertices}): whole ${counts.whole}, unread ${counts.unread}, uv ${counts.uv}, handed over ${counts.handedOver}, simplified ${counts.simplified}`);
console.log(`${ms.toFixed(0)} ms for the whole run; ${failures} differences`);
for (const s of shown) console.log("  " + s);

// Timing: a whole mesh read and a simplified mesh's head, TypeScript against the module, warm, 20,000 vertices and 40,000
// faces (made up as above, each face three corners, with a UV map).
{
  const big = mesh({ n: 20000, nf: 40000 });
  const faces = big.children.filter((c) => c.type === 41).map((c) => c.data);
  const tdmd = big.children.find((c) => c.type === 76)?.data ?? null;
  const times = (fn: () => unknown): number => {
    fn();
    const t = performance.now();
    for (let i = 0; i < 5; i++) fn();
    return (performance.now() - t) / 5;
  };
  const tsRead = times(() => readMeshFlatTs(big.data, faces, tdmd));
  const rsRead = times(() => wasm.strict(1301, [big.data, ...flatFaces(faces), tdmd]));
  const p = new Float64Array(3 * 20000);
  for (let i = 0; i < p.length; i++) p[i] = rnd() * 300 - 150;
  const tsHead = times(() => meshHeadTs(p));
  const rsHead = times(() => wasm.strict(1302, [p]));
  console.log(`read status ${readMeshFlatTs(big.data, faces, tdmd).status} (0 whole); warm ms, 20,000 vertices / 40,000 faces: read TypeScript ${tsRead.toFixed(2)}, module ${rsRead.toFixed(2)}; head TypeScript ${tsHead.toFixed(2)}, module ${rsHead.toFixed(2)}`);
}
if (failures) process.exit(1);
