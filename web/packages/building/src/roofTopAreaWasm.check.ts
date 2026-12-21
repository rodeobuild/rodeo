// Checks building.wasm's op 11 (roofTopArea, rust/src/roof_shape.rs) against roofShapes.ts's roofTopAreaTs, the same value to
// the bit, on seeded made-up dormer roof faces: triangles, quads and pentagons in 3D, sloped and flat, repeated and collinear
// points, zero-length faces, empty lists, huge and tiny coordinates, and faces that are not whole points (which go back to
// the TypeScript). The routed call runs with the module strict; the TypeScript runs with the module handed back. Then times
// the TypeScript against the module on a roof with a dozen dormers. Run from web/:
//   npx tsx packages/building/src/roofTopAreaWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { roofTopArea, roofTopAreaTs } from "./roofShapes.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const realCall = wasm.call;
function strictly<T>(f: () => T): T {
  (wasm as unknown as { call: unknown }).call = (op: number, input: unknown) => wasm.strict(op, input);
  try {
    return f();
  } finally {
    (wasm as unknown as { call: unknown }).call = realCall;
  }
}

async function tsOnly<T>(f: () => T): Promise<T> {
  await wasm.use(null);
  try {
    return f();
  } finally {
    await wasm.use(bytes);
  }
}

function randomFace(r: () => number): number[] {
  const k = r();
  const n = k < 0.03 ? 0 : 3 + Math.floor(r() * 3);
  const scale = r() < 0.05 ? 1e7 : r() < 0.05 ? 1e-4 : 4000;
  const flat = r() < 0.4;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0 && r() < 0.15) {
      out.push(out[out.length - 3], out[out.length - 2], out[out.length - 1]);
      continue;
    }
    out.push((r() - 0.5) * scale, (r() - 0.5) * scale, flat ? 2400 : (r() - 0.5) * scale);
  }
  if (r() < 0.02) out.push(1, 2);
  return out;
}

function randomFaces(r: () => number): number[][] {
  const n = Math.floor(r() * 9);
  const out: number[][] = [];
  for (let i = 0; i < n; i++) out.push(randomFace(r));
  return out;
}

for (let k = 0; k < 4000; k++) {
  const r = prng(90100 + k);
  const faces = randomFaces(r);
  const ts = await tsOnly(() => roofTopAreaTs(faces));
  cases++;
  // a face that is not whole finite points is handed to the TypeScript: strict throws, and the plain call answers as the TypeScript does
  const whole = faces.every((f) => f.length % 3 === 0 && f.every((x) => Number.isFinite(x)));
  if (whole) {
    const mod = strictly(() => roofTopArea(faces));
    check(Object.is(ts, mod), `roofTopArea ${k} differs: ts ${ts}, module ${mod}`);
  } else {
    check(Object.is(ts, roofTopArea(faces)), `roofTopArea ${k} (handed back) differs from the TypeScript`);
  }
}
// a square face of 3000 mm: 9,000,000 mm2, and the empty list
const square = [[0, 0, 0, 3000, 0, 0, 3000, 3000, 0, 0, 3000, 0]];
check(strictly(() => roofTopArea(square)) === 9_000_000 && strictly(() => roofTopArea([])) === 0, "a 3000 mm square is 9,000,000 mm2, an empty list 0");

// timing: a roof with a dozen dormers, each with a roof of four faces
function time(label: string, f: () => unknown, reps: number): number {
  for (let i = 0; i < 1000; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  const per = ((performance.now() - t0) * 1000) / reps;
  console.log(`  ${label}: ${per.toFixed(3)} µs per call`);
  return per;
}
{
  const dormers: number[][] = [];
  for (let i = 0; i < 48; i++) dormers.push([0, 0, 2400, 1200, 0, 2400, 1200, 900, 2400, 0, 900, 2400]);
  console.log("a roof with twelve dormers (48 roof faces)");
  const tsT = await tsOnly(() => time("roofTopArea TypeScript", () => roofTopAreaTs(dormers), 50000));
  const modT = time("roofTopArea module", () => strictly(() => roofTopArea(dormers)), 50000);
  console.log(`  ratio (module / TypeScript): ${(modT / tsT).toFixed(2)}`);
}

console.log(`${cases} inputs compared, ${failures} differences`);
if (failures) process.exit(1);
