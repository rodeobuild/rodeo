// Checks fcstd.wasm's mesh operations (mesh.rs: 1 partsOf's triangle loop, 2 movedBy's corner loop) against read.ts's
// TypeScript bodies (partsOfTs, movedByTs), on made-up meshes and placements only (seeded, so a run is repeatable):
// valid ones, meshes with bad indices, faces past the end, fractional or missing face ranges, no faces, odd index
// lengths, NaN and huge numbers. Each valid input is also sent to the module directly (wasm.strict, which throws if it
// hands the input back or traps), so a fallback cannot pass; the answer is compared with the TypeScript's to the bit.
// Then it times the TypeScript against the module on a typical mesh and a big one. Run from web/:
//   npx tsx packages/fcstd/src/fcstdMeshWasm.check.ts </dev/null
// FCSTD_MESH_ROUNDS sets the made-up meshes and placements (default 1500). Made-up data only: nothing here reads a sample.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { MeshPart } from "@rodeo.build/format";
import type { OcctMesh } from "@rodeo.build/brep";
import type { Obj, Rgb, View } from "./document.ts";
import { movedBy, movedByTs, partsArgs, partsOf, partsOfTs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../fcstd.wasm", import.meta.url)));
check(wasm.inUse(), "fcstd.wasm starts");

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

const ROUNDS = Number(process.env.FCSTD_MESH_ROUNDS ?? 1500);
const PALETTE: Rgb[] = [
  { r: 0.5, g: 0.25, b: 1 },
  { r: 0, g: 0, b: 0 },
  { r: 1, g: 1, b: 1 },
  { r: 0.5, g: 0.25, b: 1 }, // the same key as the first, another object
];

/** A made-up OCCT mesh with its view, diffuse colours and object, all from the generator. */
function meshOf(next: () => number): { mesh: OcctMesh; view: View | null; diffuse: Rgb[]; o: Obj } {
  const pick = (n: number) => Math.floor(next() * n);
  const nv = pick(40);
  const pos = new Float32Array(3 * nv);
  for (let i = 0; i < pos.length; i++) {
    const r = next();
    pos[i] = r < 0.02 ? -0 : r < 0.03 ? 1e30 : (next() - 0.5) * 200;
  }
  const nt = pick(60);
  const extra = pick(10) === 0 ? 1 + pick(2) : 0;
  const index = pick(2) === 0 ? new Uint16Array(3 * nt + extra) : new Uint32Array(3 * nt + extra);
  for (let i = 0; i < index.length; i++) index[i] = pick(nv + 3);
  const faceCount = pick(7);
  const faces: { first: number; last: number }[] = [];
  for (let k = 0; k < faceCount; k++) {
    const r = next();
    const first = r < 0.03 ? 1.5 : pick(nt + 3) - 1;
    const last = r < 0.05 ? NaN : first + pick(nt + 2) - 1;
    faces.push({ first, last });
  }
  const mesh = { attributes: { position: { array: pos } }, index: { array: index }, brep_faces: faces } as unknown as OcctMesh;
  const diffuse: Rgb[] = [];
  if (pick(4) > 0) for (let k = 0; k < faceCount; k++) diffuse.push(next() < 0.9 ? PALETTE[pick(PALETTE.length)]! : { r: next(), g: next(), b: next() });
  const shapeRoll = pick(5);
  const view = (shapeRoll === 0 ? null : {
    visible: true,
    shapeColour: shapeRoll === 1 ? null : shapeRoll === 2 ? NaN : shapeRoll === 3 ? pick(0xffffffff) : 0xff8000ff,
    transparency: pick(3) === 0 ? 40 : pick(3) === 1 ? 0 : 150,
    diffuse: null,
    appearance: null,
  }) as View | null;
  const o = { type: "Part::Feature", name: `Part${pick(100)}`, label: "x", ifcType: pick(2) === 0 ? "IfcWall" : undefined } as unknown as Obj;
  return { mesh, view, diffuse, o };
}

const mismatches: string[] = [];
let meshCompared = 0;
let meshHanded = 0;
let partCount = 0;
const next = rng(20261219);
for (let round = 0; round < ROUNDS; round++) {
  const { mesh, view, diffuse, o } = meshOf(next);
  const ts = partsOfTs(mesh, "part", view, diffuse, o);
  const routed = partsOf(mesh, "part", view, diffuse, o);
  partCount += ts.length;
  const diff = differ(routed, ts);
  if (diff) mismatches.push(`partsOf round ${round}: ${diff}`);
  // the module itself on the same input: it must answer (strict), and its parts must be the TypeScript's
  const { args, colours } = partsArgs(mesh, view, diffuse);
  try {
    const raw = wasm.strict(1, args) as { slot: number; xyz: Float64Array; starts: Uint32Array }[];
    meshCompared++;
    const direct = raw.map((p) => ({ name: "part", xyz: p.xyz, starts: p.starts, ...(p.slot >= 0 ? { color: colours[p.slot] } : {}) }));
    const tsBare = ts.map((p) => ({ name: p.name, xyz: p.xyz, starts: p.starts, ...(p.color ? { color: p.color } : {}) }));
    const d2 = differ(direct, tsBare);
    if (d2) mismatches.push(`partsOf (module direct) round ${round}: ${d2}`);
  } catch (e) {
    if (e instanceof HandedToTypeScript) meshHanded++;
    else mismatches.push(`partsOf round ${round}: module trapped or refused: ${(e as Error).message}`);
  }
}
check(mismatches.length === 0, `partsOf: ${ROUNDS} made-up meshes, ${partCount} parts, 0 mismatches expected`);
check(meshCompared >= 1000, `partsOf: at least 1000 valid meshes answered by the module and compared (${meshCompared}, ${meshHanded} handed)`);

// movedBy: made-up parts and placements, valid and odd (11 matrix numbers, NaN, no parts)
const movedMismatches: string[] = [];
let movedCompared = 0;
let movedHanded = 0;
const mnext = rng(7777);
for (let round = 0; round < ROUNDS; round++) {
  const pick = (n: number) => Math.floor(mnext() * n);
  const parts: MeshPart[] = [];
  for (let p = 0; p < pick(4); p++) {
    const n = 3 * pick(20);
    const xyz = new Float64Array(n);
    for (let i = 0; i < n; i++) xyz[i] = mnext() < 0.01 ? NaN : (mnext() - 0.5) * 1e4;
    parts.push({ name: `p${p}`, xyz, starts: new Uint32Array([0, n]), color: { r: 1, g: 0, b: 0 } } as unknown as MeshPart);
  }
  const m = Array.from({ length: pick(10) === 0 ? 11 : 12 }, () => (mnext() < 0.01 ? NaN : (mnext() - 0.5) * 10));
  const diff = differ(movedBy(parts, m), movedByTs(parts, m));
  if (diff) movedMismatches.push(`movedBy round ${round}: ${diff}`);
  if (parts.length > 0 && m.length === 12) {
    const flat = new Float64Array(parts.reduce((x, p) => x + p.xyz.length, 0));
    let at = 0;
    for (const p of parts) {
      flat.set(p.xyz, at);
      at += p.xyz.length;
    }
    try {
      const raw = wasm.strict(2, [flat, m]) as Float64Array;
      movedCompared++;
      let from = 0;
      const direct = parts.map((p) => {
        const xyz = raw.slice(from, from + p.xyz.length);
        from += p.xyz.length;
        return { ...p, xyz };
      });
      const d2 = differ(direct, movedByTs(parts, m));
      if (d2) movedMismatches.push(`movedBy (module direct) round ${round}: ${d2}`);
    } catch (e) {
      if (e instanceof HandedToTypeScript) movedHanded++;
      else movedMismatches.push(`movedBy round ${round}: module trapped or refused: ${(e as Error).message}`);
    }
  }
}
check(movedMismatches.length === 0, `movedBy: ${ROUNDS} made-up placements, 0 mismatches expected`);
check(movedCompared >= 1000, `movedBy: at least 1000 valid placements answered by the module and compared (${movedCompared}, ${movedHanded} handed)`);

// timing: the TypeScript against the module on a typical mesh (2,000 triangles, 7 faces) and a big one (200,000)
function sheet(triangles: number): { mesh: OcctMesh; view: View; diffuse: Rgb[]; o: Obj } {
  const vertices = Math.max(3, Math.floor(triangles / 2));
  const pos = new Float32Array(3 * vertices);
  for (let i = 0; i < pos.length; i++) pos[i] = Math.sin(i) * 50;
  const index = new Uint32Array(3 * triangles);
  for (let t = 0; t < triangles; t++) {
    index[3 * t] = t % vertices;
    index[3 * t + 1] = (t + 1) % vertices;
    index[3 * t + 2] = (t + 7) % vertices;
  }
  const faces = Array.from({ length: 7 }, (_, k) => ({ first: Math.floor((k * triangles) / 7), last: Math.floor(((k + 1) * triangles) / 7) - 1 }));
  const diffuse = faces.map((_, k) => ({ r: (k % 3) / 2, g: 0.5, b: 0.25 }));
  return {
    mesh: { attributes: { position: { array: pos } }, index: { array: index }, brep_faces: faces } as unknown as OcctMesh,
    view: { visible: true, shapeColour: 0x3366ffff, transparency: 0, diffuse: null, appearance: null },
    diffuse,
    o: { type: "Part::Feature", name: "Sheet" } as unknown as Obj,
  };
}

function best(run: () => unknown): number {
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    run();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
for (const triangles of [2000, 200000]) {
  const s = sheet(triangles);
  partsOf(s.mesh, "sheet", s.view, s.diffuse, s.o); // warm both
  partsOfTs(s.mesh, "sheet", s.view, s.diffuse, s.o);
  const tTs = best(() => partsOfTs(s.mesh, "sheet", s.view, s.diffuse, s.o));
  const tRs = best(() => partsOf(s.mesh, "sheet", s.view, s.diffuse, s.o));
  console.log(`time partsOf ${triangles.toLocaleString("en")} triangles, best of 3: TypeScript ${tTs.toFixed(2)} ms, module ${tRs.toFixed(2)} ms`);
}
{
  const n = 3_000_000;
  const xyz = new Float64Array(n);
  for (let i = 0; i < n; i++) xyz[i] = Math.cos(i) * 10;
  const parts = [{ name: "big", xyz, starts: new Uint32Array([0, n]) } as unknown as MeshPart];
  const m = [0.9, -0.1, 0.2, 5, 0.1, 0.95, -0.3, -2, 0.2, 0.3, 0.9, 7];
  const tTs = best(() => movedByTs(parts, m));
  const tRs = best(() => movedBy(parts, m));
  console.log(`time movedBy ${(n / 3).toLocaleString("en")} corners, best of 3: TypeScript ${tTs.toFixed(2)} ms, module ${tRs.toFixed(2)} ms`);
}

for (const line of [...mismatches, ...movedMismatches].slice(0, 20)) console.log(`      ${line}`);
const ok = failures === 0 && mismatches.length === 0 && movedMismatches.length === 0;
console.log(ok ? "all checks passed" : "checks failed");
process.exitCode = ok ? 0 : 1;
