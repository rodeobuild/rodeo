// Checks building.wasm's ops 4201 to 4206 (rust/src/write_shapes.rs, module 42) against writeShapes.ts's TypeScript bodies to the
// bit, on seeded made-up input: bodies of faces with 3 to 12 corners (and faces whose numbers are not whole corners, NaN and
// infinite ones, empty bodies), texture sizes and rotations (zero, negative, odd), corner sets alike and not (on the edge of
// ALIKE, NaN), turns and squares that dedupe, openings with empty length, width, height and any sill. Each public function is
// run with the module strict (its call throws where the module would hand the call over or trap, so a broken crate cannot pass
// on its fallback) and against the TypeScript (the module handed back). Then times the TypeScript against the module on a
// typical body and a list. Run from web/:
//   npx tsx packages/building/src/writeShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Body } from "@rodeo.build/vwx/building";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { ALIKE, alikeCornersTs, areaOfTs, areasOf, boxUvsOf, boxUvsTs, firstAlike, framesOf, openingHoles, openingHolesTs, ownBodies, ownBodiesTs, turnsOfTs, type OpeningIn, type TextureSize } from "./writeShapes.ts";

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order (typed arrays by index). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (ArrayBuffer.isView(a) !== ArrayBuffer.isView(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** The module strict: the slot's call goes to strict, so a hand-off or a trap throws. */
const realCall = wasm.call;
function strictOn(): void {
  (wasm as unknown as { call: unknown }).call = (op: number, input: unknown) => wasm.strict(op, input);
}
function strictOff(): void {
  (wasm as unknown as { call: unknown }).call = realCall;
}

/** The TypeScript alone: the module handed back for the call, then taken again. */
async function tsOnly<T>(f: () => T): Promise<T> {
  await wasm.use(null);
  try {
    return f();
  } finally {
    await wasm.use(bytes);
  }
}

/** Runs f with the module strict, then restores the slot. */
function strictly<T>(f: () => T): T {
  strictOn();
  try {
    return f();
  } finally {
    strictOff();
  }
}

const pt = (x: number, y: number): Pt => ({ x, y });

function randomBody(r: () => number): Body {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const nfaces = r() < 0.05 ? 0 : 1 + Math.floor(r() * 6);
  const starts: number[] = [0];
  const xyzList: number[] = [];
  for (let i = 0; i < nfaces; i++) {
    const corners = r() < 0.08 ? 1 + Math.floor(r() * 2) : 3 + Math.floor(r() * 10);
    for (let k = 0; k < corners; k++) {
      let v = [f(-3000, 3000), f(-3000, 3000), f(-3000, 3000)];
      if (r() < 0.02) v[0] = NaN;
      if (r() < 0.01) v[1] = Infinity;
      if (r() < 0.05) v = [0, 0, 0];
      xyzList.push(...v);
    }
    // a face whose numbers are not whole corners, sometimes
    if (r() < 0.05) xyzList.push(f(0, 5));
    starts.push(xyzList.length);
  }
  return { xyz: Float64Array.from(xyzList), starts: Uint32Array.from(starts) } as unknown as Body;
}

function randomTexture(r: () => number): TextureSize {
  const k = r();
  if (k < 0.05) return { width: 0, height: 1000, rotation: 0 };
  if (k < 0.1) return { width: -600, height: 300, rotation: 45 };
  return { width: 100 + r() * 2000, height: 100 + r() * 2000, rotation: Math.round(r() * 8) * 45 + (r() < 0.3 ? 17 : 0) };
}

// ---- areasOf ----
for (let k = 0; k < 1500; k++) {
  const r = prng(50100 + k);
  const n = Math.floor(r() * 5);
  const bodies = Array.from({ length: n }, () => randomBody(r));
  const ts = await tsOnly(() => areasOf(bodies));
  const mod = strictly(() => areasOf(bodies));
  cases++;
  check(same(ts, mod), `areas ${k} differs: ${JSON.stringify(ts).slice(0, 160)} vs ${JSON.stringify(mod).slice(0, 160)}`);
  if (n === 1) {
    cases++;
    check(same(ts[0], areaOfTs(bodies[0])), `areas ${k}: one body is areaOf`);
  }
}

// ---- boxUvsOf ----
for (let k = 0; k < 1500; k++) {
  const r = prng(51100 + k);
  const body = randomBody(r);
  const texture = randomTexture(r);
  const faces: number[][] = [];
  for (let i = 0; i + 1 < body.starts.length; i++) faces.push(Array.from(body.xyz.subarray(body.starts[i], body.starts[i + 1])));
  const ts = await tsOnly(() => faces.map((f) => boxUvsTs(f, texture)));
  const mod = strictly(() => boxUvsOf(body, texture));
  cases++;
  check(same(ts, mod), `boxUvs ${k} differs (${faces.length} faces, texture ${JSON.stringify(texture)})`);
}

// ---- firstAlike ----
for (let k = 0; k < 2000; k++) {
  const r = prng(52100 + k);
  const set = (): number[][] => {
    const nb = Math.floor(r() * 4);
    return Array.from({ length: nb }, () => Array.from({ length: Math.floor(r() * 10) }, () => (r() < 0.02 ? NaN : r() * 100)));
  };
  const base = set();
  const list: number[][][] = [];
  const count = Math.floor(r() * 7);
  for (let j = 0; j < count; j++) {
    const roll = r();
    if (roll < 0.4) list.push(base.map((c) => c.map((v) => v + (r() < 0.5 ? 0 : (r() - 0.5) * 2 * ALIKE))));
    else if (roll < 0.5) list.push(base.map((c) => c.map((v) => v + (r() < 0.5 ? 0 : ALIKE + 1e-9))));
    else list.push(set());
  }
  // corner sets read as numbers only, as the writer passes them: the set of bodies, each a list of numbers
  const ts = await tsOnly(() => list.findIndex((v) => alikeCornersTs(v, base)));
  const mod = strictly(() => firstAlike(base, list));
  cases++;
  check(ts === mod, `firstAlike ${k} differs: ts ${ts}, module ${mod}`);
}

// ---- framesOf ----
for (let k = 0; k < 800; k++) {
  const r = prng(53100 + k);
  const own = (r() - 0.5) * 20;
  const square = r() < 0.4 ? undefined : r() < 0.5 ? own + (Math.floor(r() * 4) * Math.PI) / 2 : (r() - 0.5) * 20;
  const ts = await tsOnly(() => [false, true].flatMap((mirror) => turnsOfTs(own, square).map((turn) => ({ turn, mirror }))));
  const mod = strictly(() => framesOf(own, square));
  cases++;
  check(same(ts, mod), `frames ${k} differs (own ${own}, square ${square}): ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)}`);
}

// ---- ownBodies ----
for (let k = 0; k < 1500; k++) {
  const r = prng(54100 + k);
  const bodies = Array.from({ length: 1 + Math.floor(r() * 3) }, () => randomBody(r));
  const frame = { at: { x: (r() - 0.5) * 4000, y: (r() - 0.5) * 4000, z: (r() - 0.5) * 900 }, turn: (r() - 0.5) * 12, mirror: r() < 0.5 };
  const ts = await tsOnly(() => ownBodiesTs(bodies, frame));
  const mod = strictly(() => ownBodies(bodies, frame));
  cases++;
  check(same(ts, mod), `ownBodies ${k} differs (frame ${JSON.stringify(frame)})`);
}

// ---- openingHoles ----
for (let k = 0; k < 1500; k++) {
  const r = prng(55100 + k);
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const list: OpeningIn[] = Array.from({ length: Math.floor(r() * 8) }, () => {
    const s = pt(f(-5000, 5000), f(-5000, 5000));
    const e = r() < 0.1 ? s : pt(f(-5000, 5000), f(-5000, 5000));
    return {
      wallStart: s,
      wallEnd: e,
      wallBottom: f(-200, 200),
      at: pt(f(-5000, 5000), f(-5000, 5000)),
      width: r() < 0.1 ? 0 : f(-100, 1500),
      height: r() < 0.1 ? 0 : f(-100, 2400),
      sill: r() < 0.1 ? NaN : f(-200, 1500),
    };
  });
  const ts = await tsOnly(() => openingHolesTs(list));
  const mod = strictly(() => openingHoles(list));
  cases++;
  check(same(ts, mod), `openingHoles ${k} differs (${list.length} openings)`);
}

// not an empty comparison: a 4000 by 3000 face has area 12e6 by the Newell sum, and a 1000 wide by 2400 high opening in a wall along x makes a hole
{
  const square: Body = { xyz: Float64Array.from([0, 0, 0, 4000, 0, 0, 4000, 3000, 0, 0, 3000, 0]), starts: Uint32Array.from([0, 12]) } as unknown as Body;
  const a = strictly(() => areasOf([square]));
  check(Math.abs(a[0] - 12e6) < 1e-3, `a 4000 by 3000 face is 12e6 mm² (${a[0]})`);
  const holes = strictly(() => openingHoles([{ wallStart: pt(0, 0), wallEnd: pt(4000, 0), wallBottom: 0, at: pt(2000, 0), width: 1000, height: 2400, sill: 0 }]));
  check(holes[0] !== null && holes[0][0].x === 1500 && holes[0][2].x === 2500 && holes[0][2].y === 2400, `an opening 1000 wide at 2000 is a hole from 1500 to 2500 (${JSON.stringify(holes[0])})`);
}

// timing: a typical body (six faces of four corners) and a list of 200 openings, TypeScript then module, warm
function time(label: string, f: () => void, reps: number): number {
  for (let i = 0; i < 500; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  const per = ((performance.now() - t0) * 1000) / reps;
  console.log(`  ${label}: ${per.toFixed(3)} µs per call`);
  return per;
}
{
  const xyz: number[] = [];
  const starts: number[] = [0];
  for (let i = 0; i < 6; i++) {
    for (let k = 0; k < 4; k++) xyz.push(i * 10 + k * 100, k * 37, i * 3 + k);
    starts.push(xyz.length);
  }
  const body = { xyz: Float64Array.from(xyz), starts: Uint32Array.from(starts) } as unknown as Body;
  const texture = { width: 600, height: 300, rotation: 30 };
  console.log("a body of six faces of four corners");
  const tsA = await tsOnly(() => time("areasOf TypeScript", () => areasOf([body]), 20000));
  const modA = time("areasOf module", () => strictly(() => areasOf([body])), 20000);
  const tsU = await tsOnly(() => time("boxUvsOf TypeScript", () => boxUvsOf(body, texture), 20000));
  const modU = time("boxUvsOf module", () => strictly(() => boxUvsOf(body, texture)), 20000);
  console.log(`  ratios (module / TypeScript): areasOf ${(modA / tsA).toFixed(2)}, boxUvsOf ${(modU / tsU).toFixed(2)}`);
  const openings: OpeningIn[] = Array.from({ length: 200 }, (_, i) => ({ wallStart: pt(0, i), wallEnd: pt(4000, i), wallBottom: 0, at: pt(2000, i), width: 900, height: 2100, sill: 0 }));
  console.log("200 openings");
  const tsO = await tsOnly(() => time("openingHoles TypeScript", () => openingHoles(openings), 2000));
  const modO = time("openingHoles module", () => strictly(() => openingHoles(openings)), 2000);
  console.log(`  ratio (module / TypeScript): openingHoles ${(modO / tsO).toFixed(2)}`);
}

// the routed functions, with the module in use, give the module's answers (the strict run above is the module's)
for (let k = 0; k < 200; k++) {
  const r = prng(56100 + k);
  const bodies = [randomBody(r), randomBody(r)];
  cases++;
  check(same(areasOf(bodies), strictly(() => areasOf(bodies))), `routed areasOf ${k}`);
}

console.log(`${cases} inputs compared, ${failures} differences`);
if (failures) process.exit(1);
