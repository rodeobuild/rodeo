// Checks Simplify Mesh's mesh records (simplifiedMesh in meshSimplify.ts, with the module in use: ops 1301 to 1303 and
// decimate's op 120) against the frozen starting-commit copy (meshSimplifyMain.ref.ts, with decimateMain.ref.ts under it,
// whose every module call is its TypeScript body). Made-up meshes, seeded: textured ones (a UV dictionary with per-face
// values and the count), untextured, faces that share a look (one part) and faces that don't, faces of 0 to 6 corners,
// meshes that can't be reduced (keep 1), empty results (keep 0), and the count-only form. Each outcome must be the same:
// its kind, its numbers and every record's bytes. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/simplifiedMeshWasm.check.ts </dev/null
// (MESH_ROUNDS, default 600.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { simplifiedMesh } from "./meshSimplify.ts";
import * as ref from "./meshSimplifyMain.ref.ts";
import { Rec } from "./records.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.MESH_ROUNDS ?? 600);

const rnd = rng(0x5117);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const counts = { meshes: 0, textured: 0, same: 0, simplified: 0, skipped: 0, handedOver: 0, compared: 0 };
let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 30) shown.push(what);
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

/** A TDMDeMeT dictionary (key 1 normals, key 2 (u, v), key 3 per-face values, key 6 the count), all of a valid shape. */
function dictionary(n: number, faces: number, looks: number[], badCount: boolean): Uint8Array {
  const blocks: { key: number; bytes: Uint8Array }[] = [];
  const add = (key: number, type: number, count: number, fill: (dv: DataView, o: number) => void): void => {
    const bytes = new Uint8Array(6 + (type === 8 ? 4 : 8) * count);
    bytes[0] = type;
    new DataView(bytes.buffer).setUint32(2, count, true);
    fill(new DataView(bytes.buffer), 6);
    blocks.push({ key, bytes });
  };
  add(1, 6, 3 * n, (dv, o) => {
    for (let i = 0; i < 3 * n; i++) dv.setFloat64(o + 8 * i, rnd() * 2 - 1, true);
  });
  add(2, 6, 2 * n, (dv, o) => {
    for (let i = 0; i < 2 * n; i++) dv.setFloat64(o + 8 * i, rnd(), true);
  });
  // the face's two values: those of its look, so faces of one look keep one map
  add(3, 8, 2 * faces, (dv, o) => {
    for (let i = 0; i < faces; i++) {
      dv.setInt32(o + 8 * i, looks[i] % 3, true);
      dv.setInt32(o + 8 * i + 4, looks[i] % 2, true);
    }
  });
  add(6, 6, 1, (dv, o) => dv.setFloat64(o, badCount ? n + 1 : n, true));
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

/** A mesh (40): n vertices on a wavy sheet (or random), faces (41) with corners, looks from a small palette or random. */
function mesh(): { r: Rec; textured: boolean } {
  const n = pick([3, 4, 5, 8, 13, 40, 90]);
  const nf = pick([1, 2, 3, 5, 9, 30, 120]);
  const sheet = rnd() < 0.6;
  const data = rec(40, 0xd4 + 28 * n);
  u32(data, 0xd0, n);
  for (let v = 0; v < n; v++) {
    const x = (v % 10) * 10 + rnd() * 3;
    const y = Math.floor(v / 10) * 10 + rnd() * 3;
    const z = sheet ? 5 * Math.sin(x / 7) * Math.cos(y / 5) : rnd() * 40 - 20;
    for (const [k, c] of [x, y, z].entries()) f64(data, 0xd4 + 28 * v + 8 * k, c);
    data.set([0, 1, 0, 0], 0xd4 + 28 * v + 24);
  }
  // a few palettes of looks: faces of one palette share a part, others don't
  const palette = Array.from({ length: 3 }, () => {
    const b = new Uint8Array(0x68 - 0x20);
    for (let i = 0; i < b.length; i++) b[i] = rnd() < 0.5 ? 0 : Math.floor(rnd() * 256);
    return b;
  });
  const children: Rec[] = [];
  const looks: number[] = [];
  for (let i = 0; i < nf; i++) {
    const k = pick([0, 1, 2, 3, 3, 3, 4, 4, 5, 6]);
    const f = rec(41, 0xce + 4 * k);
    const look = rnd() < 0.8 ? Math.floor(rnd() * 3) : 3 + i;
    looks.push(look);
    if (look < 3) f.set(palette[look]!, 0x20);
    else randomBytesOf(f, 0x20, 0x68);
    f[0x19] = 41;
    u16(f, 0xcc, k);
    // a corner past the last vertex now and then: the mesh can't be read whole (skipped)
    const badCorner = rnd() < 0.02;
    for (let j = 0; j < k; j++) u32(f, 0xce + 4 * j, badCorner && j === 0 ? n + 1 : 1 + Math.floor(rnd() * n));
    children.push(new Rec(f));
  }
  const textured = rnd() < 0.6;
  if (textured) {
    // a map whose count is not the vertex count now and then: skipped too (kept as it is)
    const dict = dictionary(n, nf, looks, rnd() < 0.05);
    const aux = rec(76, dict.length);
    aux.set(dict);
    aux[0x19] = 76;
    children.push(new Rec(aux));
  }
  const r = new Rec(data);
  r.children = children;
  for (const c of children) c.parent = r;
  return { r, textured };
}

function randomBytesOf(d: Uint8Array, from: number, to: number): void {
  for (let i = from; i < to; i++) d[i] = Math.floor(rnd() * 256);
}

/** An outcome with each new face's GUID bytes taken out (whether one was drawn is kept). */
function unguid(o: unknown): unknown {
  const x = o as { recs?: Uint8Array[] };
  if (!x.recs) return o;
  return {
    ...x,
    recs: x.recs.map((d) => {
      if (d[0x19] !== 41 || d.length < 0x48) return d;
      const c = d.slice();
      const drawn = c.subarray(0x38, 0x48).some((b) => b !== 0);
      c.fill(0, 0x38, 0x48);
      return { drawn, bytes: c };
    }),
  };
}

/** One outcome of each side, compared: the kind, the numbers and every record's bytes. */
function compare(r: Rec, keep: number, count: boolean, label: string): void {
  counts.compared++;
  let got: unknown;
  let want: unknown;
  try {
    got = simplifiedMesh(r, keep, count);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    got = { threw: (e as Error).message };
  }
  try {
    want = ref.simplifiedMesh(r, keep, count);
  } catch (e) {
    want = { threw: (e as Error).message };
  }
  // a new face's GUID is drawn from the random source (crypto), so each side's is only checked to be drawn where the other's is
  const d = differ(unguid(got), unguid(want));
  if (d) fail(`${label}: ${d}`);
  const o = got as { same?: number; skipped?: string; recs?: Uint8Array[] };
  if ("same" in o) counts.same++;
  else if ("skipped" in o) counts.skipped++;
  else if (o.recs) counts.simplified++;
}

for (let round = 0; round < ROUNDS; round++) {
  const { r, textured } = mesh();
  counts.meshes++;
  if (textured) counts.textured++;
  for (const keep of [0, 0.3, 0.5, 0.9, 1]) compare(r, keep, false, `round ${round} keep ${keep}${textured ? " textured" : ""}`);
  compare(r, 0.5, true, `round ${round} count`);
}

console.log(`simplifiedMesh: ${counts.compared} outcomes compared (${counts.meshes} meshes, ${counts.textured} textured): ${counts.simplified} simplified, ${counts.same} same, ${counts.skipped} skipped, ${counts.handedOver} handed over`);
for (const s of shown) console.log(`  ${s}`);
console.log(failures ? `FAILED: ${failures} differences` : "simplifiedMesh check passed");
if (failures) process.exitCode = 1;
