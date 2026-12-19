// Checks geom.wasm's Chain Extrude solid (../rust/src/chain.rs, module 9: op 901 chainSolids) against
// chainExtrudeShapes.ts's chainSolidsTs body: the same values to the bit on seeded made-up paths and sections, open and
// closed paths, holes in the profile, degenerate and collinear corners, repeated points, empty sections, and zero or
// negative thickness and spacing. Each case compares the module's own answer (wasm.strict) with the TypeScript,
// including the reason strings, and records a throw on both sides. Then times the TypeScript against the module on a
// realistic run (a warm call, best of five). Run from web/:
//   npx tsx packages/geom/src/chainExtrudeShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { chainInput, chainPath, chainSolids, chainSolidsTs, type ChainOptions, type ChainPath } from "./chainExtrudeShapes.ts";

type Pt = { x: number; y: number };
type Sections = { continuous: Pt[]; repeating: Pt[][] };
type Result = { continuous: number[]; ribs: number[] } | string;

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let throwsBoth = 0;
let reasons = 0;
function fail(what: string): void {
  console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Whether two results agree to the bit, keys in order, and the reasons match. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "string" || typeof b === "string") return a === b;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const kx = Object.keys(x);
  if (kx.join() !== Object.keys(y).join()) return false;
  return kx.every((k) => {
    const u = x[k] as ArrayLike<number>;
    const v = y[k] as ArrayLike<number>;
    if (u.length !== v.length) return false;
    for (let i = 0; i < u.length; i++) if (!Object.is(u[i], v[i])) return false;
    return true;
  });
}

/** Runs the module strictly and the TypeScript, and checks they agree (a throw must be a throw on both sides). */
function check(what: string, path: ChainPath, sections: Sections, o: ChainOptions): Result | undefined {
  cases++;
  let ts: Result | undefined;
  let tsErr: unknown;
  try {
    ts = chainSolidsTs(path, sections, o);
  } catch (e) {
    tsErr = e;
  }
  let wa: unknown;
  let waErr: unknown;
  try {
    wa = wasm.strict(901, chainInput(path, sections, o));
  } catch (e) {
    waErr = e;
  }
  if (tsErr !== undefined || waErr !== undefined) {
    if (tsErr !== undefined && waErr !== undefined) throwsBoth++;
    else fail(`${what}: ${tsErr !== undefined ? "the TypeScript throws" : "the module throws"} alone: ${String(tsErr ?? waErr)}`);
    return undefined;
  }
  if (typeof ts === "string") reasons++;
  else if (ts && (ts.continuous.length || ts.ribs.length)) nonEmpty++;
  if (!same(wa, ts)) fail(`${what}: the module's answer differs from the TypeScript`);
  // the routed export agrees too, with the same answer
  if (!same(chainSolids(path, sections, o), ts)) fail(`${what}: the routed chainSolids differs`);
  return ts;
}

/** A path from points through chainPath, or undefined where the points won't make one. */
function pathFrom(points: Pt[], closed: boolean, flip: boolean): ChainPath | undefined {
  const p = chainPath(points, closed, flip);
  return typeof p === "string" ? undefined : p;
}

const randomShape = (rnd: () => number, n: number, span: number, origin: Pt): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push({ x: origin.x + (rnd() - 0.5) * span, y: origin.y + (rnd() - 0.5) * span });
  return out;
};

// seeded cases: random paths (open, closed, repeated and collinear corners), random profiles and options
let made = 0;
for (let seed = 1; seed <= 400; seed++) {
  const rnd = prng(seed * 7919);
  const n = 2 + Math.floor(rnd() * 7);
  const points: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (i > 0 && r < 0.12) points.push({ ...points[i - 1] }); // a repeated corner
    else if (r < 0.25) points.push({ x: i * 300, y: 0 }); // collinear
    else points.push({ x: (rnd() - 0.5) * 4000, y: (rnd() - 0.5) * 4000 });
  }
  const closed = rnd() < 0.5;
  if (closed && rnd() < 0.3) points.push({ ...points[0] }); // a closing corner repeated
  const path = pathFrom(points, closed, rnd() < 0.5);
  if (!path) continue;
  made++;
  const cont = randomShape(rnd, 2 + Math.floor(rnd() * 5), 200, { x: 0, y: 0 });
  const reps: Pt[][] = [];
  const count = Math.floor(rnd() * 4);
  for (let k = 0; k < count; k++) reps.push(randomShape(rnd, rnd() < 0.1 ? 0 : 3 + Math.floor(rnd() * 3), 120, { x: rnd() * 40 - 20, y: rnd() * 60 }));
  const thickness = [50, 0, -5, 17.5, rnd() * 200][Math.floor(rnd() * 5)];
  const spacing = [500, 0, -1, 333.3, rnd() * 900][Math.floor(rnd() * 5)];
  const o: ChainOptions = { flip: false, centerRibs: rnd() < 0.7, cornerRibs: rnd() < 0.5, datum: "top", thickness, spacing, elevation: rnd() < 0.5 ? 0 : (rnd() - 0.5) * 3000 };
  check(`seed ${seed}`, path, { continuous: cont, repeating: reps }, o);
}

// a rectangle path with its profile holes-as-ribs, the usual layout
{
  const rect: Pt[] = [
    { x: 0, y: 0 },
    { x: 6000, y: 0 },
    { x: 6000, y: 4000 },
    { x: 0, y: 4000 },
  ];
  for (const closed of [true, false]) {
    const path = pathFrom(rect, closed, false)!;
    const profile: Pt[] = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 300 },
      { x: 0, y: 300 },
    ];
    const rib: Pt[] = [
      { x: 10, y: 10 },
      { x: 30, y: 10 },
      { x: 30, y: 200 },
      { x: 10, y: 200 },
    ];
    for (const centerRibs of [true, false])
      for (const cornerRibs of [true, false]) {
        const o: ChainOptions = { flip: false, centerRibs, cornerRibs, datum: "top", thickness: 50, spacing: 500, elevation: 100 };
        check(`rectangle closed ${closed} ribs ${centerRibs}/${cornerRibs}`, path, { continuous: profile, repeating: [rib] }, o);
      }
  }
}

// degenerate inputs: no repeating sections, empty profiles, a single frame, no sides, and bad options
{
  const path = pathFrom([{ x: 0, y: 0 }, { x: 1000, y: 0 }], false, false)!;
  const prof: Pt[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  const base: ChainOptions = { flip: false, centerRibs: true, cornerRibs: true, datum: "top", thickness: 50, spacing: 500, elevation: 0 };
  check("no repeating sections", path, { continuous: prof, repeating: [] }, base);
  check("bad thickness", path, { continuous: prof, repeating: [prof] }, { ...base, thickness: 0 });
  check("bad spacing", path, { continuous: prof, repeating: [prof] }, { ...base, spacing: 0 });
  check("empty repeating section", path, { continuous: prof, repeating: [[]] }, base);
  check("empty profile", path, { continuous: [], repeating: [prof] }, base);
  const one: ChainPath = { frames: [{ at: { x: 5, y: 5 }, miter: { x: 0, y: 1 } }], sides: [], closed: true };
  check("single closed frame", one, { continuous: prof, repeating: [prof] }, base);
  const flat: ChainPath = { frames: [{ at: { x: 0, y: 0 }, miter: { x: 0, y: 0 } }, { at: { x: 0, y: 0 }, miter: { x: 0, y: 0 } }], sides: [{ from: { x: 0, y: 0 }, along: { x: 1, y: 0 }, out: { x: 0, y: 1 }, length: 0 }], closed: false };
  check("zero-length side", flat, { continuous: prof, repeating: [prof] }, base);
  const open: ChainPath = { frames: [{ at: { x: 0, y: 0 }, miter: { x: 0, y: 1 } }], sides: [], closed: false };
  check("open single frame (should throw on both sides)", open, { continuous: prof, repeating: [] }, base);
}

// timing: a realistic run, a closed 200-corner path with a 6-point profile and two ribbed sections
const big = (() => {
  const pts: Pt[] = [];
  for (let i = 0; i < 200; i++) {
    const a = (i / 200) * Math.PI * 2;
    pts.push({ x: Math.cos(a) * 9000, y: Math.sin(a) * 6000 });
  }
  return pts;
})();
const bigPath = pathFrom(big, true, false)!;
const bigSections: Sections = {
  continuous: [
    { x: 0, y: 0 },
    { x: 120, y: 0 },
    { x: 120, y: 80 },
    { x: 60, y: 120 },
    { x: 0, y: 80 },
    { x: 0, y: 0 },
  ],
  repeating: [
    [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 900 },
      { x: 0, y: 900 },
    ],
    [
      { x: 0, y: 0 },
      { x: 25, y: 0 },
      { x: 25, y: 450 },
      { x: 0, y: 450 },
    ],
  ],
};
const bigOptions: ChainOptions = { flip: false, centerRibs: true, cornerRibs: true, datum: "top", thickness: 30, spacing: 700, elevation: 0 };
check("timing run", bigPath, bigSections, bigOptions);

function best(f: () => unknown): number {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let k = 0; k < 3; k++) f();
    b = Math.min(b, (performance.now() - t0) / 3);
  }
  return b;
}
const tsMs = best(() => chainSolidsTs(bigPath, bigSections, bigOptions));
const modMs = best(() => wasm.call(901, chainInput(bigPath, bigSections, bigOptions)));

console.log(`chainExtrude check: ${cases} cases (${made} seeded paths), ${nonEmpty} non-empty, ${reasons} reason strings, ${throwsBoth} throws on both sides, ${failures} failures`);
console.log(`timing (best of 5, warm): 200-corner closed path, 2 sections: TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);
if (failures) process.exit(1);
