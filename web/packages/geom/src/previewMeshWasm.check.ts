// Checks geom.wasm's preview (rust/src/preview_mesh.rs, module 73, ops 7301 to 7306) against the TypeScript bodies
// (previewMesh.ts: previewOfMeshesTs, previewOfCloudsTs) and against main's frozen copy (previewMeshMain.ref.ts). Made-up
// input only: many small meshes, a few mid ones, one huge one (over the 4 million triangle limit, so it is clustered),
// degenerate triangles (repeated corners, collinear, all one point), NaN and infinite corners, an empty list, a limit that
// is not a whole number, colours that are not hex, and point clouds with and without colour, thinned and not. Each answer
// must match to the bit (Object.is, same order, same triangles, same flags, or the same null). The routed calls run with
// the module in use, so a trap or a hand-off to the TypeScript is a failure here: the check counts the module's answers.
// Then times the TypeScript against the module (median of 5, warm) on a small, a typical and a big input, and prints the
// process's memory before and after the big call. Run from web/ with a time limit:
//   perl -e 'alarm 900; exec @ARGV' node --expose-gc --import tsx packages/geom/src/previewMeshWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Mesh3D, PlacedCloud } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { previewOfMeshes, previewOfMeshesTs, previewOfClouds, previewOfCloudsTs } from "./previewMesh.ts";
import * as main from "./previewMeshMain.ref.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's answers on the routed ops (7301 to 7306): a call the module gives NO_WASM for is a failure
const callWasm = wasm as unknown as { call: (op: number, input: unknown, options?: unknown) => unknown };
const realCall = callWasm.call;
let moduleAnswers = 0;
let handedBack = 0;
callWasm.call = (op: number, input: unknown, options?: unknown): unknown => {
  if (op >= 7301 && op <= 7306) {
    const r = realCall.call(wasm, op, input, options);
    if (r === NO_WASM) handedBack++;
    else moduleAnswers++;
    return r;
  }
  return realCall.call(wasm, op, input, options);
};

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
const rnd = prng(20261222);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

const COLOURS = ["#ff0000", "#00FF7f", "#123456", "#000000", "red", "#abc", "", " #808080 "];
const SPECIAL = [0, -0, NaN, Infinity, -Infinity, 1e-30, 1e30];

/** A made-up mesh: n triangles in a box of `size`, or degenerate ones; a fraction of coordinates special when `weird`. */
function mesh(n: number, size: number, opts: { weird?: boolean; degenerate?: boolean; extra?: number } = {}): Pick<Mesh3D, "triangles" | "color"> {
  const t = new Float32Array(n * 9 + (opts.extra ?? 0));
  const ox = (rnd() - 0.5) * 1000;
  const oy = (rnd() - 0.5) * 1000;
  const oz = (rnd() - 0.5) * 100;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 9; k++) {
      let v = k % 3 === 0 ? ox : k % 3 === 1 ? oy : oz;
      v += rnd() * size;
      if (opts.degenerate && (k >= 3)) v = t[i * 9 + (k % 3)] ?? v; // repeated corners
      if (opts.weird && rnd() < 0.01) v = SPECIAL[int(0, SPECIAL.length - 1)]!;
      t[i * 9 + k] = v;
    }
  }
  for (let i = n * 9; i < t.length; i++) t[i] = rnd() * size; // a short tail, not a triangle
  return { triangles: t, color: COLOURS[int(0, COLOURS.length - 1)]! };
}

function sameTri(a: unknown, b: unknown): boolean {
  if (a === null || b === null) return a === b;
  const x = a as { positions: Float32Array; colors: Float32Array; triangles: number; simplified: boolean };
  const y = b as typeof x;
  if (x.triangles !== y.triangles || x.simplified !== y.simplified) return false;
  if (x.positions.length !== y.positions.length || x.colors.length !== y.colors.length) return false;
  for (let i = 0; i < x.positions.length; i++) if (!Object.is(x.positions[i], y.positions[i])) return false;
  for (let i = 0; i < x.colors.length; i++) if (!Object.is(x.colors[i], y.colors[i])) return false;
  return true;
}
function firstDiff(a: any, b: any): string {
  if (a === null || b === null) return `null ${a === null} ${b === null}`;
  if (a.triangles !== b.triangles || a.simplified !== b.simplified) return `triangles ${a.triangles}/${b.triangles} simplified ${a.simplified}/${b.simplified}`;
  for (const key of ["positions", "colors"] as const) {
    for (let i = 0; i < a[key].length; i++) if (!Object.is(a[key][i], b[key][i])) return `${key}[${i}] ${a[key][i]} vs ${b[key][i]}`;
  }
  return "lengths";
}
function sameCloud(a: unknown, b: unknown): boolean {
  if (a === null || b === null) return a === b;
  const x = a as { points: Float32Array; colors: Uint8Array; thinned: boolean };
  const y = b as typeof x;
  if (x.thinned !== y.thinned || x.points.length !== y.points.length || x.colors.length !== y.colors.length) return false;
  for (let i = 0; i < x.points.length; i++) if (!Object.is(x.points[i], y.points[i])) return false;
  for (let i = 0; i < x.colors.length; i++) if (x.colors[i] !== y.colors[i]) return false;
  return true;
}

function cloud(count: number, colour: PlacedCloud["colour"], opts: { rgb?: boolean; weird?: boolean } = {}): Pick<PlacedCloud, "matrix" | "points" | "colour"> {
  const xyz = new Float32Array(count * 3);
  for (let i = 0; i < xyz.length; i++) xyz[i] = (rnd() - 0.5) * 2000;
  if (opts.weird) for (let i = 0; i < count; i += 97) xyz[i * 3 + 1] = NaN;
  const rgb = opts.rgb ? Uint8Array.from({ length: count * 3 }, () => int(0, 255)) : undefined;
  const intensity = colour === "Intensity" ? Uint16Array.from({ length: count }, () => int(0, 65535)) : undefined;
  const points = { count, xyz, rgb, intensity, box: [0, 0, 0, 0, 0, 0] as const } as unknown as PlacedCloud["points"];
  const matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, rnd() * 1e4 - 5e3, rnd() * 1e4 - 5e3, rnd() * 100];
  return { matrix, points, colour };
}

let cases = 0;
function run(label: string, list: Pick<Mesh3D, "triangles" | "color">[], limit: number, mayFallBack = false): void {
  cases++;
  const h0 = handedBack;
  const a0 = moduleAnswers;
  const routed = previewOfMeshes(list, limit);
  const total = list.reduce((n, m) => (m.triangles.length >= 9 ? n + Math.floor(m.triangles.length / 9) : n), 0);
  // a model that fits is TypeScript's by design; a clustered one must reach the module (unless its grid has no answer)
  if (Number.isInteger(limit) && limit >= 0 && total > limit) {
    check(handedBack === h0 || mayFallBack, `${label}: the module answered (handed back ${handedBack - h0})`);
    if (!mayFallBack) check(moduleAnswers > a0, `${label}: clustered by the module`);
  }
  const ts = previewOfMeshesTs(list, limit);
  const ref = main.previewOfMeshes(list, limit);
  check(sameTri(routed, ts), `${label}: routed against TypeScript (${firstDiff(routed, ts)})`);
  check(sameTri(ts, ref), `${label}: TypeScript against main (${firstDiff(ts, ref)})`);
}
function runClouds(label: string, list: Pick<PlacedCloud, "matrix" | "points" | "colour">[], limit: number): void {
  cases++;
  const h0 = handedBack;
  const routed = previewOfClouds(list, limit);
  check(handedBack === h0, `${label}: clouds answered by the module (handed back ${handedBack - h0})`);
  const ts = previewOfCloudsTs(list, limit);
  const ref = main.previewOfClouds(list, limit);
  check(sameCloud(routed, ts), `${label}: clouds routed against TypeScript`);
  check(sameCloud(ts, ref), `${label}: clouds TypeScript against main`);
}

// empty and tiny lists
run("empty list", [], 100);
run("one triangle", [mesh(1, 10)], 100);
run("short tail only", [{ triangles: new Float32Array(8), color: "#ffffff" }], 100);
run("empty triangle array", [{ triangles: new Float32Array(0), color: "#ffffff" }], 100);

// made-up typical files, both on and over their limit
for (let round = 0; round < 40; round++) {
  const list: Pick<Mesh3D, "triangles" | "color">[] = [];
  const meshes = int(1, 12);
  for (let m = 0; m < meshes; m++) list.push(mesh(int(1, 400), 1 + rnd() * 500, { weird: round % 5 === 0, degenerate: round % 7 === 0 }));
  const total = list.reduce((n, m) => n + Math.floor(m.triangles.length / 9), 0);
  run(`typical ${round} fit`, list, total + 5);
  run(`typical ${round} exact`, list, total);
  run(`typical ${round} clustered ${Math.max(1, Math.floor(total / 3))}`, list, Math.max(1, Math.floor(total / 3)));
  run(`typical ${round} small ${int(1, 9)}`, list, int(1, 9));
}

// many small meshes (the list's own order must hold), clustered
{
  const list = Array.from({ length: 3000 }, () => mesh(int(1, 6), 50 + rnd() * 400));
  run("many small fit", list, 1_000_000);
  run("many small clustered", list, 1000);
}

// degenerate: one point, collinear, repeated corners, NaN and infinite corners, a limit of nothing
{
  const point: Pick<Mesh3D, "triangles" | "color"> = { triangles: new Float32Array(9 * 50).fill(3.5), color: "#ff8800" };
  run("all one point, limit 10", [point], 10, true);
  run("all one point, limit 0", [point], 0, true);
  const line = mesh(200, 100, { degenerate: true });
  run("repeated corners", [line], 50);
  run("NaN corners", [mesh(300, 100, { weird: true })], 100);
  const inf: Pick<Mesh3D, "triangles" | "color"> = { triangles: Float32Array.from([0, 0, 0, Infinity, 0, 0, 0, 1, 0, 1, 1, 1, -Infinity, 2, 2, 3, 3, 3]), color: "#abcdef" };
  run("infinite corners, fit", [inf], 100);
  run("infinite corners, clustered", [inf], 1, true);
  const nan: Pick<Mesh3D, "triangles" | "color"> = { triangles: Float32Array.from([NaN, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 7, 7, 7]), color: "#123456" };
  run("NaN corner, clustered", [nan], 2);
}

// a limit that is not a whole number, and colours that are not hex
{
  const list = [mesh(500, 100), mesh(500, 100)];
  run("fractional limit 1000.5", list, 1000.5);
  run("NaN limit", list, NaN);
  run("colour names", list.map((m) => ({ ...m, color: "not a colour" })), 200);
}

// one huge model over the 4 million triangle limit
{
  const list = [mesh(3_000_000, 2000), mesh(1_600_000, 2000)];
  run("huge clustered 4,000,000", list, 4_000_000);
  run("huge clustered 1,500,000", list, 1_500_000);
}

// point clouds: with and without colour, thinned and not
{
  const clouds = [cloud(5000, "Scan", { rgb: true }), cloud(3000, "Height"), cloud(2000, "Intensity", { rgb: true })];
  runClouds("clouds fit", clouds, 1_000_000);
  runClouds("clouds thinned", clouds, 1000);
  runClouds("scan without rgb", [cloud(100, "Scan")], 1_000_000);
  runClouds("class colours", [cloud(777, "Class")], 1_000_000);
  runClouds("weird clouds", [cloud(500, "Height", { weird: true })], 100);
  runClouds("one point", [cloud(1, "Height")], 1);
  runClouds("empty", [cloud(0, "Height")], 10);
}

// time the TypeScript against the module, warm, median of 5
function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}
function timeIt(f: () => unknown): number {
  const samples: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    f();
    samples.push(performance.now() - t0);
  }
  return median(samples);
}
const sizes: [string, Pick<Mesh3D, "triangles" | "color">[], number][] = [
  ["small (2,000 triangles, fits)", [mesh(2000, 100)], 4_000_000],
  ["typical (300,000 triangles, fits)", [mesh(300_000, 500)], 4_000_000],
  ["big (4,500,000 triangles, clustered to 4,000,000)", [mesh(3_000_000, 2000), mesh(1_500_000, 2000)], 4_000_000],
];
for (const [label, list, limit] of sizes) {
  const t = timeIt(() => previewOfMeshesTs(list, limit));
  const w = timeIt(() => previewOfMeshes(list, limit));
  console.log(`time ${label}: TypeScript ${t.toFixed(1)} ms, module ${w.toFixed(1)} ms (${(t / w).toFixed(2)}x)`);
}
{
  const gc = (globalThis as { gc?: () => void }).gc;
  gc?.();
  const before = process.memoryUsage();
  const list = [mesh(3_000_000, 2000), mesh(1_500_000, 2000)];
  const tsBefore = process.memoryUsage();
  previewOfMeshesTs(list, 4_000_000);
  const tsPeak = process.memoryUsage();
  previewOfMeshes(list, 4_000_000);
  const wPeak = process.memoryUsage();
  const mb = (n: number) => (n / 1048576).toFixed(0);
  console.log(`memory (MB, 4.5M triangles): before ${mb(before.arrayBuffers)} arrayBuffers, ${mb(before.rss)} rss; TypeScript rss ${mb(tsPeak.rss)} (+${mb(tsPeak.rss - tsBefore.rss)}); module rss ${mb(wPeak.rss)} (+${mb(wPeak.rss - tsPeak.rss)})`);
}

check(moduleAnswers > 0, "the module answered at least once");
console.log(`${cases} preview cases; module answers ${moduleAnswers}, handed back ${handedBack}`);
console.log(failures === 0 ? "previewMeshWasm: all checks pass" : `previewMeshWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
