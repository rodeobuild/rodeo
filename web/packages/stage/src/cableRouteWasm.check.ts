// Checks stage.wasm (the Rust in ../rust, module 17: cable_route.rs, ops 1701 to 1710) against cableRouteShapes.ts's TypeScript
// bodies (routeCornersTs, pathLength3Ts, nearestOnPathTs, splitPathTs, networkTs, nodesNearTs, nodesAtTs, nodesInsideTs,
// shortestRouteTs, shortestRoutesTs), on seeded made-up cables: clicks at one or several heights (repeated, and rising and
// dropping); paths of none, one, a few and many corners, with corners within the join of each other (shared corners in 3D);
// rings of three to eight sides; networks of up to 14 corners with some edges between corners and some that repeat; joins
// at either end as Maps in any order; k from 0 to 9. Each call must reach the module (checked strictly), except the made-up
// non-finite and out-of-range inputs at the end, which the module hands to the TypeScript (checked too). Then times the
// TypeScript against the module for a typical object: a network of six paths of three corners, and a route through it.
// Run from web/:
//   npx tsx packages/stage/src/cableRouteWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  JOIN,
  nearestOnPath,
  nearestOnPathTs,
  network,
  networkTs,
  nodesAt,
  nodesAtTs,
  nodesInside,
  nodesInsideTs,
  nodesNear,
  nodesNearTs,
  pathLength3,
  pathLength3Ts,
  routeCorners,
  routeCornersTs,
  shortestRoute,
  shortestRouteTs,
  shortestRoutes,
  shortestRoutesTs,
  splitPath,
  splitPathTs,
  type Network,
  type NetPath,
  type Pt3,
} from "./cableRouteShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty: Record<string, number> = {};
function bump(name: string, ok: boolean): void {
  nonEmpty[name] = (nonEmpty[name] ?? 0) + (ok ? 1 : 0);
}
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ; Maps by entries in order). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(1701);
const num = (lo: number, hi: number): number => lo + r() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const flat3 = (ps: readonly Pt3[]): number[] => ps.flatMap((p) => [p.x, p.y, p.z]);
const flat2 = (ps: readonly Pt[]): number[] => ps.flatMap((p) => [p.x, p.y]);
const pairsOf = (m: ReadonlyMap<number, number>): number[] => [...m].flatMap(([n, d]) => [n, d]);

function pt3(): Pt3 {
  if (r() < 0.3) return { x: Math.round(num(-10, 10)) * 50, y: Math.round(num(-10, 10)) * 50, z: pick([0, 0, 1000, 2400, -300]) };
  return { x: num(-900, 900), y: num(-900, 900), z: num(-100, 3000) };
}
/** Clicks with heights that change, repeat, and sometimes repeat the point. */
function clicks(n: number): Pt3[] {
  const out: Pt3[] = [];
  for (let i = 0; i < n; i++) {
    if (out.length && r() < 0.2) out.push({ ...out[out.length - 1]! });
    else out.push(pt3());
  }
  return out;
}
/** Paths of corners, some within JOIN of each other so they join in the network. */
function paths(count: number): NetPath[] {
  const base: Pt3[] = Array.from({ length: 1 + Math.floor(r() * 10) }, () => pt3());
  return Array.from({ length: count }, (_, k) => {
    const n = pick([0, 1, 2, 3, 3, 4, 7]);
    const points: Pt3[] = [];
    for (let i = 0; i < n; i++) {
      if (r() < 0.4) {
        const b = pick(base);
        points.push({ x: b.x + num(-4, 4), y: b.y + num(-4, 4), z: b.z + num(-4, 4) });
      } else points.push(pt3());
    }
    return { id: `P${k}`, points };
  });
}
function ring(): Pt[] {
  const n = 3 + Math.floor(r() * 6);
  const cx = num(-400, 400);
  const cy = num(-400, 400);
  const rad = num(20, 500);
  return Array.from({ length: n }, (_, i) => ({ x: cx + rad * Math.cos((2 * Math.PI * i) / n + num(-0.2, 0.2)), y: cy + rad * Math.sin((2 * Math.PI * i) / n) }));
}
/** A random network: up to 14 corners, edges between them (some repeated, some zero-length). */
function randNet(): Network {
  const n = 2 + Math.floor(r() * 13);
  const nodes = Array.from({ length: n }, () => pt3());
  const edges: { a: number; b: number; length: number; path: string }[] = [];
  const m = Math.floor(r() * n * 2);
  for (let k = 0; k < m; k++) {
    const a = Math.floor(r() * n);
    const b = Math.floor(r() * n);
    if (a === b) continue;
    edges.push({ a, b, length: r() < 0.08 ? 0 : num(1, 400), path: `P${k % 3}` });
  }
  return { nodes, edges };
}
/** A join as a Map: a few corners, in any order, with distances. */
function joinMap(n: number): Map<number, number> {
  const m = new Map<number, number>();
  const k = Math.floor(r() * 4);
  for (let i = 0; i < k; i++) m.set(Math.floor(r() * n), num(0, 250));
  return m;
}

// ---- routeCorners (1701)
for (let i = 0; i < 300; i++) {
  const cs = clicks(Math.floor(r() * 10));
  cases++;
  check(!handedBy(1701, flat3(cs)), `routeCorners ${i}: handed to TypeScript`);
  const got = routeCorners(cs);
  const want = routeCornersTs(cs);
  bump("routeCorners", want.length > 0);
  check(same(got, want), `routeCorners ${i} (${cs.length} clicks): module and TypeScript differ`);
}

// ---- pathLength3 (1702)
for (let i = 0; i < 300; i++) {
  const pts = pick([[], [pt3()], paths(1)[0]!.points, clicks(Math.floor(r() * 9))]) as Pt3[];
  cases++;
  check(!handedBy(1702, flat3(pts)), `pathLength3 ${i}: handed to TypeScript`);
  const got = pathLength3(pts);
  const want = pathLength3Ts(pts);
  bump("pathLength3", want > 0);
  check(same(got, want), `pathLength3 ${i} (${pts.length} points): module ${got} and TypeScript ${want} differ`);
}

// ---- nearestOnPath (1703): a point on a path, off it, at its corners, on a single corner, on an empty path
for (let i = 0; i < 300; i++) {
  const pts = pick([[], [pt3()], clicks(2 + Math.floor(r() * 6)), paths(1)[0]!.points]) as Pt3[];
  const p: Pt = pts.length && r() < 0.4 ? { x: pts[0]!.x + num(-5, 5), y: pts[0]!.y } : { x: num(-900, 900), y: num(-900, 900) };
  cases++;
  check(!handedBy(1703, [flat3(pts), [p.x, p.y]]), `nearestOnPath ${i}: handed to TypeScript`);
  const got = nearestOnPath(pts, p);
  const want = nearestOnPathTs(pts, p);
  bump("nearestOnPath", want !== null);
  check(same(got, want), `nearestOnPath ${i} (${pts.length} points): module and TypeScript differ`);
}

// ---- splitPath (1704): inside a piece, at its ends, at a corner, and out of range
for (let i = 0; i < 300; i++) {
  const pts = clicks(2 + Math.floor(r() * 7));
  const idx = r() < 0.1 ? -1 : r() < 0.1 ? pts.length : Math.floor(r() * (pts.length - 1));
  const t = pick([0, 1, 0.5, num(0, 1), num(0, 1)]);
  cases++;
  if (idx >= 0 && idx < pts.length) check(!handedBy(1704, [flat3(pts), idx, t]), `splitPath ${i}: handed to TypeScript`);
  const got = splitPath(pts, idx, t);
  const want = splitPathTs(pts, idx, t);
  bump("splitPath", want !== null);
  check(same(got, want), `splitPath ${i} (${pts.length} points, piece ${idx}, t ${t.toFixed(2)}): module and TypeScript differ`);
}

// ---- network (1705): paths whose corners join within JOIN; joins of 0 and of 40 mm
for (let i = 0; i < 300; i++) {
  const ps = paths(Math.floor(r() * 6));
  const join = pick([JOIN, JOIN, 0, 40]);
  cases++;
  const wire = [join, ps.map((p) => p.points.length), ps.flatMap((p) => flat3(p.points))];
  check(!handedBy(1705, wire), `network ${i}: handed to TypeScript`);
  const got = network(ps, join);
  const want = networkTs(ps, join);
  bump("network", want.edges.length > 0);
  check(same(got, want), `network ${i} (${ps.length} paths, join ${join}): module and TypeScript differ`);
}

// ---- nodesNear (1706), nodesAt (1707), nodesInside (1708)
for (let i = 0; i < 300; i++) {
  const net = randNet();
  const p: Pt = { x: num(-900, 900), y: num(-900, 900) };
  const within = pick([0, 50, 300, num(0, 800)]);
  const rg = ring();
  cases++;
  check(!handedBy(1706, [flat3(net.nodes), [p.x, p.y], within]), `nodesNear ${i}: handed to TypeScript`);
  check(same(nodesNear(net, p, within), nodesNearTs(net, p, within)), `nodesNear ${i}: module and TypeScript differ`);
  check(!handedBy(1707, [flat3(net.nodes), flat2(rg), within]), `nodesAt ${i}: handed to TypeScript`);
  const at = nodesAt(net, rg, within);
  check(same(at, nodesAtTs(net, rg, within)), `nodesAt ${i}: module and TypeScript differ`);
  bump("nodesAt", at.length > 0);
  check(!handedBy(1708, [flat3(net.nodes), flat2(rg)]), `nodesInside ${i}: handed to TypeScript`);
  const inside = nodesInside(net, rg);
  check(same(inside, nodesInsideTs(net, rg)), `nodesInside ${i}: module and TypeScript differ`);
  bump("nodesInside", inside.length > 0);
}

// ---- shortestRoute (1709) and shortestRoutes (1710): random networks, joins as Maps in any order; k from 0 to 9
for (let i = 0; i < 400; i++) {
  const net = randNet();
  const from = joinMap(net.nodes.length);
  const to = joinMap(net.nodes.length);
  const k = pick([0, 1, 2, 3, 6, 6, 9]);
  cases++;
  const wire = [net.nodes.length, net.edges.flatMap((e) => [e.a, e.b, e.length]), pairsOf(from), pairsOf(to)];
  check(!handedBy(1709, wire), `shortestRoute ${i}: handed to TypeScript`);
  const gotOne = shortestRoute(net, from, to);
  const wantOne = shortestRouteTs(net, from, to);
  bump("shortestRoute", wantOne !== null);
  check(same(gotOne, wantOne), `shortestRoute ${i} (${net.nodes.length} corners, ${net.edges.length} edges): module and TypeScript differ`);
  cases++;
  check(!handedBy(1710, [...wire, k]), `shortestRoutes ${i}: handed to TypeScript`);
  const gotMany = shortestRoutes(net, from, to, k);
  const wantMany = shortestRoutesTs(net, from, to, k);
  bump("shortestRoutes", wantMany.length > 0);
  check(same(gotMany, wantMany), `shortestRoutes ${i} (k ${k}, ${net.edges.length} edges): module and TypeScript differ`);
}

// ---- made-up inputs the module hands to the TypeScript: NaN corners, a NaN click, a NaN join, a NaN distance, a split past
// the end, a bad k, and a Map key that is not a corner; the answers are the TypeScript's
const nan3: Pt3[] = [{ x: 0, y: 0, z: 0 }, { x: NaN, y: 4, z: 1 }];
const oneNet: Network = { nodes: [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }], edges: [{ a: 0, b: 1, length: 100, path: "P0" }] };
const badCases: [string, () => unknown, () => unknown][] = [
  ["routeCorners with NaN", () => routeCorners(nan3), () => routeCornersTs(nan3)],
  ["pathLength3 with NaN", () => pathLength3(nan3), () => pathLength3Ts(nan3)],
  ["nearestOnPath with NaN", () => nearestOnPath(nan3, { x: 1, y: 1 }), () => nearestOnPathTs(nan3, { x: 1, y: 1 })],
  ["splitPath past the end", () => splitPath(nan3, 5, 0.5), () => splitPathTs(nan3, 5, 0.5)],
  ["network with a NaN join", () => network([{ id: "A", points: [{ x: 0, y: 0, z: 0 }] }], NaN), () => networkTs([{ id: "A", points: [{ x: 0, y: 0, z: 0 }] }], NaN)],
  ["shortestRoute with a NaN distance", () => shortestRoute(oneNet, new Map([[0, NaN]]), new Map([[1, 5]])), () => shortestRouteTs(oneNet, new Map([[0, NaN]]), new Map([[1, 5]]))],
  ["shortestRoutes with a NaN k", () => shortestRoutes(oneNet, new Map([[0, 5]]), new Map([[1, 5]]), NaN), () => shortestRoutesTs(oneNet, new Map([[0, 5]]), new Map([[1, 5]]), NaN)],
  ["shortestRoute with a join off the corners", () => shortestRoute(oneNet, new Map([[7, 5]]), new Map([[1, 5]])), () => shortestRouteTs(oneNet, new Map([[7, 5]]), new Map([[1, 5]]))],
];
for (const [what, got, want] of badCases) {
  cases++;
  check(same(got(), want()), `${what}: module path and TypeScript differ`);
}
cases++;
check(handedBy(1701, [0, 0, NaN]), "the module hands a NaN click to the TypeScript");

// ---- timing: a typical object (six paths of three corners; a route through a 12-corner network)
const typicalPaths: NetPath[] = Array.from({ length: 6 }, (_, k) => ({
  id: `P${k}`,
  points: [
    { x: 0, y: k * 100, z: 2400 },
    { x: 600, y: k * 100, z: 2400 },
    { x: 600, y: k * 100 + 300, z: 0 },
  ],
}));
const typicalNet = network(typicalPaths);
const typicalFrom = new Map([[0, 120]]);
const typicalTo = new Map([[typicalNet.nodes.length - 1, 80]]);
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 300; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const netTs = time(() => networkTs(typicalPaths), 2000);
const netWasm = time(() => network(typicalPaths), 2000);
const routeTs = time(() => shortestRouteTs(typicalNet, typicalFrom, typicalTo), 4000);
const routeWasm = time(() => shortestRoute(typicalNet, typicalFrom, typicalTo), 4000);

const total = Object.values(nonEmpty).length;
console.log(
  `cableRoute: cases ${cases}, non-empty by op (${Object.entries(nonEmpty)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ")}), ${total} ops, failures ${failures}`,
);
console.log(
  `timing (ms per call, TypeScript then module): network 6 paths ${netTs.toFixed(5)} / ${netWasm.toFixed(5)}; shortestRoute on the same network ${routeTs.toFixed(5)} / ${routeWasm.toFixed(5)}`,
);
if (failures > 0) process.exit(1);
console.log("cableRoute: all checks passed");
