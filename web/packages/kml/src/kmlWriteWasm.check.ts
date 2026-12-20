// Checks the KML document writer in Rust (kml.wasm, ../rust/src/write.rs) against write.ts: the same text to the bit.
// Run from web/:
//   npx tsx packages/kml/src/kmlWriteWasm.check.ts </dev/null
// On seeded made-up drawings (layers and objects with several meshes each, colours of every opacity, names with XML
// specials, quotes, non-ASCII and empty names, places that give negative, fractional, huge and NaN coordinates, a
// height offset, degenerate and short triangles), and on a 300,000-triangle drawing, timed. The module's operation
// runs through wasm.strict (so a fallback can't pass) and the TypeScript with the module set aside (wasm.use(null)).

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { kmlDocument, kmlDocumentWasm } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../kml.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `kml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** kmlDocument with the module's operation run strictly: a fallback throws instead of passing */
function withStrict<T>(f: () => T): T {
  const slot = wasm as unknown as { call: (op: number, input: unknown) => unknown };
  const was = slot.call;
  slot.call = (op, input) => wasm.strict(op, input as never);
  try {
    return f();
  } finally {
    slot.call = was;
  }
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COLOURS = ["#ff8000", "#00ff00", "#ABCDEF", "#12345", "red", "#000000", "#ffffff"];
const NAMES = ["Wall", "", "A & B", "<b>\"x\"</b>", "Café 日", "x".repeat(200), "́", "a'b"];

/** a place with no randomness of its own: NaN where the coordinates say so, so each run gives the same answers */
const place = (scale: number) => (p: { x: number; y: number }) => ({
  lat: 51 + p.y * scale + (Math.floor(p.x) % 97 === 5 ? NaN : 0),
  lon: -1 + p.x * scale,
});

function randomMeshes(r: () => number, count: number): Mesh3D[] {
  const meshes: Mesh3D[] = [];
  for (let m = 0; m < count; m++) {
    const tris = Math.floor(r() * (r() < 0.2 ? 200 : 6));
    const t = new Float32Array(9 * tris + (r() < 0.1 ? Math.floor(r() * 9) : 0));
    for (let i = 0; i < t.length; i++) {
      const u = r();
      t[i] = u < 0.05 ? -0 : u < 0.1 ? 1e21 : u < 0.12 ? NaN : u < 0.15 ? 0.00005 : (r() - 0.5) * 20000;
    }
    meshes.push({
      objectId: `o${Math.floor(r() * 4)}`,
      layerId: `l${Math.floor(r() * 3)}`,
      classIndex: 1,
      triangles: t,
      edges: new Float32Array(),
      color: COLOURS[Math.floor(r() * COLOURS.length)],
      opacity: r() < 0.3 ? 1 : r(),
      texture: -1,
    } as unknown as Mesh3D);
  }
  return meshes;
}

const r = rng(5);
const ROUNDS = Number(process.env.KML_WRITE_ROUNDS ?? 300);
let firstDiff = "";
for (let round = 0; round < ROUNDS; round++) {
  const meshes = randomMeshes(r, Math.floor(r() * 9));
  const opts = {
    name: NAMES[round % NAMES.length],
    layerName: (id: string) => `Layer ${id} ${NAMES[(round + 1) % NAMES.length]}`,
    objectName: (id: string) => NAMES[(round + id.length) % NAMES.length] + id,
    place: place(round % 2 === 0 ? 1e-6 : 1e-3),
    zOffset: round % 3 === 0 ? 0 : (r() - 0.5) * 5000,
  };
  await wasm.use(null);
  const ts = kmlDocument(meshes, opts);
  await wasm.use(bytes);
  const rs = withStrict(() => kmlDocumentWasm(meshes, opts));
  const d = differ(rs, ts);
  if (d && !firstDiff) firstDiff = `${d} (round ${round})`;
}
check(!firstDiff, `${ROUNDS} made-up drawings agree (first difference: ${firstDiff || "none"})`);

// a big drawing: 300,000 triangles, timed warm
const bigTriangles = new Float32Array(9 * 300_000);
for (let i = 0; i < bigTriangles.length; i++) bigTriangles[i] = ((i * 2654435761) % 100000) / 7;
const bigMeshes = [{ objectId: "b", layerId: "L", classIndex: 1, triangles: bigTriangles, edges: new Float32Array(), color: "#808080", opacity: 1, texture: -1 }] as unknown as Mesh3D[];
const bigOpts = { name: "Big", layerName: (id: string) => id, objectName: (id: string) => id, place: place(1e-6), zOffset: 0 };
const timeIt = async (f: () => unknown): Promise<number> => {
  f();
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};
// kmlDocument routes to the module now, so the TypeScript side is timed with the module set aside
await wasm.use(null);
const tsMs = await timeIt(() => kmlDocument(bigMeshes, bigOpts));
const tsText = kmlDocument(bigMeshes, bigOpts);
await wasm.use(bytes);
const rsMs = await timeIt(() => kmlDocumentWasm(bigMeshes, bigOpts));
const rsText = withStrict(() => kmlDocumentWasm(bigMeshes, bigOpts));
console.log(`     big ${(bigTriangles.length / 9).toLocaleString("en")} triangles: ${tsMs.toFixed(0)} ms TypeScript, ${rsMs.toFixed(0)} ms module`);
check(rsText === tsText, "the big drawing agrees");

// the numbers the fixed-point text is made from, awkward ones: ties at the ninth place, values near 1e-6, 15 and 16
// significant digits, huge and tiny, signs and zeros, NaN and infinities (the module's digits must read as the TypeScript's)
const awkward: number[] = [0, -0, 1e-6, -1e-6, 1e-6 + 1e-21, 9.9999e-7, 5e-7, 5e-10, 4.9999e-10, 1e15, 999999999999999, 1e15 + 0.5, 1e21, -1e21, 123456789.123456789, 0.1, 0.2 + 0.1, 1 / 3, NaN, Infinity, -Infinity, 0.0009765625, -0.0009765625, 1.5e-9, 2.5e-9, 90.0000000005];
let awkwardSeed = 12345;
const awkwardRand = (): number => {
  awkwardSeed = (Math.imul(awkwardSeed, 1664525) + 1013904223) >>> 0;
  return awkwardSeed / 4294967296;
};
for (let i = 0; i < 60_000; i++) {
  const kind = i % 6;
  awkward.push(
    kind === 0
      ? (awkwardRand() - 0.5) * 360
      : kind === 1
        ? Math.floor(awkwardRand() * 2 ** 20) / 2 ** Math.floor(awkwardRand() * 12)
        : kind === 2
          ? (awkwardRand() - 0.5) * 10 ** Math.floor(awkwardRand() * 26 - 10)
          : kind === 3
            ? Math.round((awkwardRand() - 0.5) * 1e6) / 10 ** Math.floor(awkwardRand() * 12)
            : kind === 4
              ? (awkwardRand() - 0.5) * 10 ** Math.floor(awkwardRand() * 8) * (1 + awkwardRand() * 1e-12)
              : Math.round(awkwardRand() * 1e15) * 10 ** -Math.floor(awkwardRand() * 12),
  );
}
const awkwardMeshes: Mesh3D[] = [];
for (let base = 0; base + 9000 <= awkward.length; base += 9000) {
  // Float64 corners on purpose: the module's digits are of the place's numbers, whatever they are
  awkwardMeshes.push({ objectId: `o${base}`, layerId: "L", classIndex: 1, triangles: Float64Array.from(awkward.slice(base, base + 9000)), edges: new Float32Array(), color: "#808080", opacity: 1, texture: -1 } as unknown as Mesh3D);
}
const awkwardOpts = { name: "awkward", layerName: (id: string) => id, objectName: (id: string) => id, place: (p: { x: number; y: number }) => ({ lon: p.x, lat: p.y }), zOffset: 0 };
await wasm.use(null);
const awkwardTs = kmlDocument(awkwardMeshes, awkwardOpts);
await wasm.use(bytes);
const awkwardRs = withStrict(() => kmlDocumentWasm(awkwardMeshes, awkwardOpts));
check(!differ(awkwardRs, awkwardTs), `${awkward.length.toLocaleString("en")} awkward numbers (ties, 1e-6, 15 to 16 digits, huge, signs, NaN) print the same`);

check(wasm.inUse(), "the module is still in use");
console.log(failures === 0 ? "all KML document comparisons agree" : `${failures} failure(s)`);
if (failures) process.exit(1);
