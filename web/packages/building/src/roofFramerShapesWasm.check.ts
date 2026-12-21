// Checks building.wasm (the Rust in ../rust, module 2: roof_framer.rs, ops 201 to 203) against roofFramerShapes.ts's
// TypeScript bodies (roofFacesTs, rafterPlacesTs, roofLinesTs): the same values to the bit, on seeded made-up roofs:
// gables, hips, random tilted quads with duplicated planes, undersides, walls and zero-area triangles, at tiny, normal and
// huge spans. frameRoof (which builds its members with geom's sweep in TypeScript) is compared with the module in use and
// out of use. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/building/src/roofFramerShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { frameRoof, frameRoofTs, rafterPlacesTs, roofFacesTs, roofLines, roofLinesTs, type RoofFramerSpec } from "./roofFramerShapes.ts";

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const HANDED: symbol = Symbol("handed");
/** building.wasm's answer, or HANDED when the module hands the call back to the TypeScript. */
function viaWasm(op: number, args: unknown[]): unknown {
  try {
    return wasm.strict(op, args);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** Equal to the bit: numbers by Object.is (so -0 and 0 differ), objects key by key in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return typeof a === "number" && typeof b === "number" && Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Compares a module answer with the TypeScript's; a hand-off is counted, not compared. */
function agree(got: unknown, want: unknown, what: string): void {
  cases++;
  if (got === HANDED) return void handed++;
  check(same(got, want), what);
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

type Tri = [[number, number, number], [number, number, number], [number, number, number]];

/** Triangles in a flat Float64Array of nine numbers each, as the module reads them. */
function flatTris(tris: Tri[]): Float64Array {
  return Float64Array.from(tris.flat(2));
}

/** A triangle's two ways round, at random, so some slopes look down and some up. */
function maybeFlip(rand: () => number, t: Tri): Tri {
  return rand() < 0.3 ? [t[0], t[2], t[1]] : t;
}

/** Two triangles of a quad, on a random diagonal. */
function quad(rand: () => number, q: [number, number, number][]): Tri[] {
  const [p0, p1, p2, p3] = q as [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];
  const t = rand() < 0.5 ? [[p0, p1, p2], [p0, p2, p3]] : [[p0, p1, p3], [p1, p2, p3]];
  return t.map((x) => maybeFlip(rand, x as Tri)) as Tri[];
}

/** A gable roof of a rectangle: two slopes meeting at a ridge, and their undersides when asked. */
function gable(rand: () => number, W: number, H: number, pitch: number, under: number): Tri[] {
  const h = (H / 2) * Math.tan(pitch);
  const a: [number, number, number][] = [[0, 0, 0], [W, 0, 0], [W, H / 2, h], [0, H / 2, h]];
  const b: [number, number, number][] = [[0, H, 0], [W, H, 0], [W, H / 2, h], [0, H / 2, h]];
  const out: Tri[] = [...quad(rand, a), ...quad(rand, b)];
  if (under > 0) {
    const down = (q: [number, number, number][]): [number, number, number][] => q.map(([x, y, z]): [number, number, number] => [x, y, z - under]);
    out.push(...quad(rand, down(a)).map(([p, q, r]) => [p, r, q] as Tri), ...quad(rand, down(b)).map(([p, q, r]) => [p, r, q] as Tri));
  }
  return out;
}

/** A hip roof of a rectangle: four slopes to one apex. */
function hip(rand: () => number, W: number, H: number, pitch: number): Tri[] {
  const h = (Math.min(W, H) / 2) * Math.tan(pitch);
  const apex: [number, number, number] = [W / 2, H / 2, h];
  const c: [number, number, number][] = [[0, 0, 0], [W, 0, 0], [W, H, 0], [0, H, 0]];
  return c.map((p, i) => maybeFlip(rand, [p, c[(i + 1) % 4]!, apex] as Tri));
}

/** Random tilted quads, some of them on the same plane, with a wall and a zero-area triangle when asked. */
function quads(rand: () => number, count: number, W: number): Tri[] {
  const out: Tri[] = [];
  let last: { a: number; b: number; c: number } | null = null;
  for (let k = 0; k < count; k++) {
    const nz = 0.15 + 0.8 * rand();
    const nx = (rand() - 0.5) * (1 - nz) * 2;
    const ny = (rand() - 0.5) * (1 - nz) * 2;
    // the plane z = c + a x + b y, with its slope from the normal
    const plane: { a: number; b: number; c: number } = last && rand() < 0.3 ? last : { a: -nx / nz, b: -ny / nz, c: (rand() - 0.5) * W };
    last = plane;
    const x0 = (rand() - 0.5) * W;
    const x1 = x0 + rand() * W * 0.5;
    const y0 = (rand() - 0.5) * W;
    const y1 = y0 + rand() * W * 0.5;
    const z = (x: number, y: number): number => plane.c + plane.a * x + plane.b * y;
    out.push(...quad(rand, [[x0, y0, z(x0, y0)], [x1, y0, z(x1, y0)], [x1, y1, z(x1, y1)], [x0, y1, z(x0, y1)]]));
  }
  if (rand() < 0.3) out.push([[0, 0, 0], [1, 0, 0], [0, 1, 5]]);
  if (rand() < 0.3) out.push([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  return out;
}

const rand = prng(20261219);
const scaleOf = (r: number): number => [1e-3, 1, 1e3, 1e5][Math.floor(r * 4)]!;
const specs: RoofFramerSpec[] = [
  {
    rafters: { width: 50, height: 200, minSpacing: 400, maxSpacing: 600, surface: "top", match: false },
    ridges: { width: 50, height: 150, elevation: "flushTop", notch: 0, aff: 0 },
    hips: { width: 50, height: 150, surface: "top" },
    purlins: null,
    plates: null,
  },
  {
    rafters: { width: 45, height: 180, minSpacing: 300, maxSpacing: 500, surface: "bottom", match: true },
    ridges: { width: 40, height: 120, elevation: "hipTop", notch: 0, aff: 0 },
    hips: { width: 40, height: 120, surface: "bottom" },
    purlins: { width: 40, height: 60, first: 200, last: 100, by: "count", count: 2, distance: 0, position: "top", fromLowerEnd: false, rotate: false, inset: 0 },
    plates: { width: 90, height: 60, inset: 10, notched: false, notch: 0 },
  },
];

// roofs: the faces and the lines of each
const roofs: Tri[][] = [];
for (let k = 0; k < 300; k++) {
  const s = scaleOf(rand());
  const W = (2 + 6 * rand()) * s * 1000;
  const H = (2 + 6 * rand()) * s * 1000;
  const pitch = 0.1 + rand() * 1.1;
  const kind = Math.floor(rand() * 3);
  const tris = kind === 0 ? gable(rand, W, H, pitch, rand() < 0.5 ? 100 * s : 0) : kind === 1 ? hip(rand, W, H, pitch) : quads(rand, 1 + Math.floor(rand() * 8), W);
  roofs.push(tris);
  const flat = flatTris(tris);
  const faces = roofFacesTs(flat);
  agree(viaWasm(201, [flat]), faces, `roofFaces roof ${k}`);
  if (faces.length) nonEmpty++;
  const lines = roofLinesTs(faces).map((l) => ({ kind: l.kind, a: l.a, b: l.b, i: faces.indexOf(l.faces[0]), j: faces.indexOf(l.faces[1]) }));
  agree(viaWasm(203, [faces]), lines, `roofLines roof ${k}`);
  if (lines.length) nonEmpty++;
  // the exported wrapper, which maps the indices back to the faces
  agree(roofLines(faces), roofLinesTs(faces), `roofLines wrapper roof ${k}`);
}

// rafter places between two ends: the even spacing, the minimum spacing, and a span no wider than a rafter. The spans
// stay within a few metres, since the TypeScript lists every place (a span of 1e9 mm would list millions)
for (let k = 0; k < 400; k++) {
  const lo = (rand() - 0.5) * 2e3;
  const span = rand() < 0.05 ? -rand() * 10 : rand() * 2e3;
  const width = 1 + rand() * 200;
  const min = 1 + rand() * 500;
  const max = 1 + rand() * 1000;
  agree(viaWasm(202, [lo, lo + span, width, min, max]), rafterPlacesTs(lo, lo + span, width, min, max), `rafterPlaces case ${k}`);
  if (span > 0) nonEmpty++;
}

// frameRoof: its members, built in TypeScript from the module's faces and lines, with the module in use and out of use
// (roofs of a few metres, so the rafters are a few dozen)
for (let k = 0; k < 40; k++) {
  const W = 2000 + 6000 * rand();
  const H = 2000 + 6000 * rand();
  const pitch = 0.1 + rand() * 1.1;
  const tris = k % 3 === 0 ? gable(rand, W, H, pitch, 100) : k % 3 === 1 ? hip(rand, W, H, pitch) : quads(rand, 3, W);
  for (const spec of specs) {
    // the module's own answer (strict: a hand-off is counted, not compared) against the TypeScript body
    const fromModule = viaWasm(204, [flatTris(tris), spec]);
    const fromTs = frameRoofTs(flatTris(tris), spec);
    agree(fromModule, fromTs, `frameRoof roof ${k * 5} (module against TypeScript)`);
    // and the routed export, with the module in use and out of use
    const withModule = frameRoof(flatTris(tris), spec);
    await wasm.use(null);
    const withoutModule = frameRoof(flatTris(tris), spec);
    await wasm.use(bytes);
    cases++;
    check(same(withModule, withoutModule), `frameRoof roof ${k * 5} is the same with the module and without`);
    if (Array.isArray(withModule) && withModule.length) nonEmpty++;
  }
}

// timing: a 200-triangle roof of random quads, its faces and lines
{
  const tris = quads(prng(11), 100, 20000);
  const flat = flatTris(tris);
  const faces = roofFacesTs(flat);
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      for (let i = 0; i < 20; i++) f();
      best = Math.min(best, (performance.now() - t0) / 20);
    }
    return best;
  };
  const tsFaces = time(() => roofFacesTs(flat));
  const wasmFaces = time(() => wasm.strict(201, [flat]));
  const tsLines = time(() => roofLinesTs(faces));
  const wasmLines = time(() => wasm.strict(203, [faces]));
  const tsPlaces = time(() => rafterPlacesTs(0, 9000, 45, 300, 500));
  // frameRoof on the same roof with the framing spec the editor uses most: rafters, ridges, hips, purlins and plates
  const frameSpec = specs[1]!;
  const flatRoof = flatTris(tris);
  const tsFrame = time(() => frameRoofTs(flatRoof, frameSpec));
  const wasmFrame = time(() => wasm.strict(204, [flatRoof, frameSpec]));
  console.log(`timing, frameRoof of the same roof: ${(tsFrame * 1000).toFixed(1)} µs TypeScript against ${(wasmFrame * 1000).toFixed(1)} µs module`);
  const wasmPlaces = time(() => wasm.strict(202, [0, 9000, 45, 300, 500]));
  console.log(`timing, a ${tris.length}-triangle roof: roofFaces ${(tsFaces * 1000).toFixed(1)} µs TypeScript against ${(wasmFaces * 1000).toFixed(1)} µs module; roofLines (${faces.length} faces) ${(tsLines * 1000).toFixed(1)} against ${(wasmLines * 1000).toFixed(1)}; rafterPlaces ${(tsPlaces * 1000).toFixed(2)} against ${(wasmPlaces * 1000).toFixed(2)}`);
}

console.log(`roof framer: ${cases} comparisons, ${nonEmpty} non-empty, ${handed} handed to the TypeScript, ${failures} failures`);
if (failures) process.exit(1);
