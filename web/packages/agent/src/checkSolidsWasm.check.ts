// Checks checkSolids (agent.wasm operation 402) and closureVerdict (operation 403), in ../rust/src/check3d.rs, against
// checkSolidsTs and closureVerdictTs, the TypeScript. Made-up meshes: closed boxes, boxes with faces missing (holes),
// two boxes touching along a line (overlaps), lines only, the same object in several meshes, noise triangles, empty
// input. Run from web/:
//   npx tsx packages/agent/src/checkSolidsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { checkSolidsTs, closureVerdictTs, type SolidCheck } from "./check3d.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let withHoles = 0;

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) {
  console.log("FAIL agent.wasm did not start");
  process.exit(1);
}

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = prng(20261219);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();

/** the twelve triangles of an axis box, each face two triangles; `skip` leaves faces out */
function boxTris(o: number[], d: number[], skip: Set<number>): number[] {
  const p = (i: number, j: number, k: number): number[] => [o[0] + i * d[0], o[1] + j * d[1], o[2] + k * d[2]];
  const faces: number[][][] = [
    [p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
  ];
  const out: number[] = [];
  faces.forEach((f, i) => {
    if (skip.has(i)) return;
    for (const tri of [
      [f[0], f[1], f[2]],
      [f[0], f[2], f[3]],
    ]) for (const q of tri) out.push(...q);
  });
  return out;
}

function mesh(objectId: string, layerId: string, triangles: number[], edges: number[]): Mesh3D {
  return { objectId, layerId, classIndex: 0, triangles: Float32Array.from(triangles), edges: Float32Array.from(edges), color: "#808080", opacity: 1 } as unknown as Mesh3D;
}

/** the meshes of a made-up scene: a few objects, each a box or a set of boxes, some with holes, some lines only */
function scene(): Mesh3D[] {
  const meshes: Mesh3D[] = [];
  const objects = 1 + Math.floor(rnd() * 4);
  for (let k = 0; k < objects; k++) {
    const layerId = `L${Math.floor(rnd() * 3)}`;
    const id = `o${k}`;
    const kind = rnd();
    if (kind < 0.12) {
      meshes.push(mesh(id, layerId, [], [0, 0, 0, between(1, 9), 0, 0]));
      continue;
    }
    const boxes = 1 + Math.floor(rnd() * 2);
    for (let b = 0; b < boxes; b++) {
      const o = [Math.floor(rnd() * 3) * 4, Math.floor(rnd() * 3) * 4, 0];
      const d = [1 + Math.floor(rnd() * 3), 1 + Math.floor(rnd() * 3), 1 + Math.floor(rnd() * 3)];
      const skip = new Set<number>();
      if (rnd() < 0.3) skip.add(Math.floor(rnd() * 6));
      const tris = boxTris(o, d, skip);
      const edges = [0, 0, 0, d[0], 0, 0];
      // sometimes the same object's second box is repeated in another mesh (its parts are kept in order)
      meshes.push(mesh(id, layerId, tris, rnd() < 0.2 ? [] : edges));
      if (rnd() < 0.1) meshes.push(mesh(id, layerId, boxTris(o, d, new Set()), []));
    }
  }
  if (rnd() < 0.15) meshes.push(mesh("noise", "L0", [0, 0, 0, between(-5, 5), 1, 0, 0, 0, 2], []));
  return meshes;
}

async function compare(label: string, meshes: Mesh3D[]): Promise<void> {
  cases++;
  const input = meshes.map((m) => ({ objectId: m.objectId, layerId: m.layerId, triangles: m.triangles, edges: m.edges }));
  const got = wasm.strict(402, [input]) as { solids: SolidCheck[]; linesOnly: string[] };
  await wasm.use(null);
  const ts = checkSolidsTs(meshes);
  await wasm.use(bytes);
  if (ts.solids.length) nonEmpty++;
  if (ts.solids.some((s) => s.closure.holes.length > 0)) withHoles++;
  const d = differ(got, ts, `checkSolids ${label}`);
  if (d) {
    failures++;
    console.log(`FAIL checkSolids ${label}: ${d.slice(0, 240)}`);
  }
  // the verdict on the same solids
  const verdictGot = wasm.strict(403, [ts.solids]) as string;
  await wasm.use(null);
  const verdictTs = closureVerdictTs(ts.solids);
  await wasm.use(bytes);
  if (verdictGot !== verdictTs) {
    failures++;
    console.log(`FAIL closureVerdict ${label}: ${JSON.stringify(verdictGot)} vs ${JSON.stringify(verdictTs)}`);
  }
}

for (let k = 0; k < 300; k++) await compare(`scene ${k}`, scene());
// the verdict on made-up solids in every state
for (let k = 0; k < 40; k++) {
  const solids: SolidCheck[] = Array.from({ length: Math.floor(rnd() * 4) }, (_, i) => ({
    id: `s${i}`,
    layerId: "L0",
    closure: {
      triangles: 12,
      edges: Math.floor(rnd() * 20),
      open: Math.floor(rnd() * 3),
      overlaps: Math.floor(rnd() * 3),
      holes: Array.from({ length: Math.floor(rnd() * 3) }, () => ({ at: [0, 0, 0] as [number, number, number], across: 1, edges: 2, rim: [0, 0, 0, 1, 0, 0] })),
    },
  }));
  const got = wasm.strict(403, [solids]) as string;
  await wasm.use(null);
  const ts = closureVerdictTs(solids);
  await wasm.use(bytes);
  cases++;
  if (got !== ts) {
    failures++;
    console.log(`FAIL closureVerdict made-up ${k}: ${JSON.stringify(got)} vs ${JSON.stringify(ts)}`);
  }
}
await compare("empty", []);

console.log(`cases ${cases}, non-empty ${nonEmpty}, with holes ${withHoles}, failures ${failures}`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
