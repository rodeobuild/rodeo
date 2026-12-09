// Checks brep.wasm (the Rust in ../rust) against brepStep.ts's writeBrepTs: the same STEP text, the same skipped and
// written counts, to the byte. Run from web/:
//   npx tsx packages/brep/src/brepWasm.check.ts </dev/null
// On bodies made up here (every surface, curve and loop kind, shared and reversed edges, closed and open shells,
// voids, curve-less loops, missing weights, NaN, -0 and huge numbers, then the same bodies cut and changed), and on a
// 10,000-face body, timed. Set BREP_WASM_ROUNDS for more made-up bodies (default 1). The writer's real input is the
// B-reps the ACIS reader gives (version-samples/sat): that comparison is not here, because a check in this package may
// not import the acis package. `npx tsx scripts/rust.ts check` makes sure brep.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { BrepBody, BrepCurve, BrepEdge, BrepFace, BrepLoop, BrepShell, BrepSurface, V3 } from "./index.ts";
import { packBrep, writeBrep, writeBrepTs } from "./brepStep.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../brep.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `brep.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const STAMP = "2026-12-09T10:00:00";

/** writeBrepTs's result or error, the module's (strictly), or what either did: a trap fails, a hand-off is counted */
function run(f: () => unknown): { value?: unknown; error?: string; trap?: string; handed?: true } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: true };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handed = 0;
let firstDiff = "";
function compare(bodies: readonly BrepBody[], label: string): void {
  const ts = run(() => writeBrepTs(bodies, STAMP));
  const packed = packBrep(bodies, STAMP);
  const rust = packed ? run(() => wasm.strict(0, packed)) : { handed: true as const };
  if (rust.handed) {
    handed++;
    return;
  }
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
}

// ---- made-up bodies ------------------------------------------------------------------------------------------------

let seed = 9001;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;

/** A number the file may hold: small, odd, huge, tiny, -0, NaN, Infinity. */
function num(): number {
  return pick([
    () => int(7) - 3,
    () => rand() * 20 - 10,
    () => rand() * 1e-3,
    () => -0,
    () => 0,
    () => 1e21 * rand(),
    () => 1e-7 * rand(),
    () => 2.5,
    () => (chance(0.02) ? NaN : 1),
    () => (chance(0.01) ? Infinity : -1),
  ])();
}
const dir = (): V3 => [rand() - 0.5, rand() - 0.5, rand() - 0.5];
const point = (): V3 => [num(), num(), num()];

/** The shared vertices of one body, some given as -0 or repeated. */
function vertexPool(): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < 8; i++) out.push(chance(0.2) && out.length ? pick(out) : [int(3) - 1 + rand() * 0.01, rand(), chance(0.1) ? -0 : rand()]);
  return out;
}

function knotVector(count: number, degree: number): number[] {
  const n = pick([count + degree + 1, count + degree + 1, count + degree - 1, count + degree + 2, Math.max(0, count + degree - 1)]);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(i < degree ? 0 : i * 0.25);
  return out;
}

function curve(a: V3, b: V3): BrepCurve | null {
  return pick<() => BrepCurve | null>([
    () => null,
    () => ({ kind: "line", origin: a, dir: [b[0] - a[0], b[1] - a[1], b[2] - a[2]] }),
    () => ({ kind: "line", origin: a, dir: dir() }),
    () => ({ kind: "ellipse", center: a, normal: dir(), major: dir(), ratio: pick([1, -1, 0.5, -0.5, 1 + 1e-12, 0.3]) }),
    () => {
      const degree = 1 + int(3);
      const count = 2 + int(3);
      const points: V3[] = Array.from({ length: count }, () => point());
      const weights = chance(0.5) ? Array.from({ length: count }, () => 0.5 + rand()) : chance(0.5) ? null : undefined;
      return { kind: "nurbs", degree, knots: knotVector(count, degree), points, weights } as BrepCurve;
    },
    () => ({ kind: "unknown", name: "spiral" }),
    () => ({ kind: "weird", name: "other" }) as unknown as BrepCurve,
  ])();
}

function edgeOf(a: V3, b: V3): BrepEdge {
  return { start: a, end: b, curve: curve(a, b), t0: num(), t1: num(), reversed: chance(0.3) };
}

function surface(): BrepSurface {
  return pick<() => BrepSurface>([
    () => ({ kind: "plane", origin: point(), normal: dir(), uDir: dir() }),
    () => ({ kind: "plane", origin: point(), normal: dir(), uDir: dir() }),
    () => ({ kind: "cone", origin: point(), axis: dir(), major: dir(), ratio: pick([1, -1, 0.5, -2, 1 + 1e-12]), sinHalf: pick([0, 0, 0.5, -0.5, 1e-14]), cosHalf: pick([1, -1, 0, 0.8]) }),
    () => ({ kind: "sphere", center: point(), radius: pick([1, -1, 0, 2.5]), uDir: dir(), pole: dir() }),
    () => ({ kind: "torus", center: point(), axis: dir(), major: pick([2, -2, 0.5, 0]), minor: pick([0.5, -0.5, 0]), uDir: dir() }),
    () => {
      const degreeU = 1 + int(3);
      const degreeV = 1 + int(3);
      const countU = 2 + int(3);
      const countV = 2 + int(3);
      const pts = countU * countV - (chance(0.05) ? 1 : 0);
      const points: V3[] = Array.from({ length: pts }, () => point());
      const weights = chance(0.5) ? Array.from({ length: countU * countV }, () => 0.5 + rand()) : undefined;
      return { kind: "nurbs", degreeU, degreeV, knotsU: knotVector(countU, degreeU), knotsV: knotVector(countV, degreeV), countU, countV, points, weights: weights ?? null };
    },
    () => ({ kind: "unknown", name: "blend" }),
    () => ({ kind: "weird", name: "other" }) as unknown as BrepSurface,
  ])();
}

/** A body of random faces over one pool of edges, so shells share edges sometimes and loops are as messy as the files. */
function randomBody(): BrepBody {
  const verts = vertexPool();
  const pool: BrepEdge[] = Array.from({ length: 6 + int(10) }, () => edgeOf(pick(verts), pick(verts)));
  const loop = (): BrepLoop => ({
    coedges: Array.from({ length: pick([0, 1, 2, 3, 3, 4, 4, 5]) }, () => ({ edge: pick(pool), reversed: chance(0.4) })),
  });
  const shells: BrepShell[] = [];
  for (let s = int(3); s >= 0; s--) {
    const faces: BrepFace[] = [];
    for (let f = int(5); f >= 0; f--) {
      const loops: BrepLoop[] = [];
      for (let l = int(3); l > 0; l--) loops.push(loop());
      faces.push({ surface: surface(), reversed: chance(0.3), loops, doubleSided: chance(0.1) });
    }
    shells.push({ faces });
  }
  return { shells };
}

/** A closed box (a square of edges shared by two faces each) with a hole in its top, and an apex fan (curve-less edges). */
function closedBody(): BrepBody {
  const c = (x: number, y: number, z: number): V3 => [x, y, z];
  const v = [c(0, 0, 0), c(num() + 2, 0, 0), c(2, 2, 0), c(0, 2, 0), c(0, 0, 2), c(2, 0, 2), c(2, 2, 2), c(0, 2, 2)];
  const edges = new Map<string, BrepEdge>();
  const coedge = (a: number, b: number): { edge: BrepEdge; reversed: boolean } => {
    const k = `${Math.min(a, b)}|${Math.max(a, b)}`;
    let e = edges.get(k);
    if (!e) {
      e = { start: v[Math.min(a, b)]!, end: v[Math.max(a, b)]!, curve: { kind: "line", origin: v[Math.min(a, b)]!, dir: [1, 0, 0] }, t0: 0, t1: 1, reversed: false };
      edges.set(k, e);
    }
    return { edge: e, reversed: a > b };
  };
  const quad = (a: number, b: number, cc: number, d: number, normal: V3): BrepFace => ({
    surface: { kind: "plane", origin: v[a]!, normal, uDir: [1, 0, 0] },
    reversed: chance(0.2),
    loops: [{ coedges: [coedge(a, b), coedge(b, cc), coedge(cc, d), coedge(d, a)] }],
    doubleSided: false,
  });
  const faces = [
    quad(0, 3, 7, 4, [-1, 0, 0]),
    quad(1, 2, 6, 5, [1, 0, 0]),
    quad(0, 1, 5, 4, [0, -1, 0]),
    quad(3, 2, 6, 7, [0, 1, 0]),
    quad(0, 1, 2, 3, [0, 0, -1]),
    quad(4, 5, 6, 7, [0, 0, 1]),
  ];
  const apex: BrepFace = {
    surface: { kind: "cone", origin: v[0]!, axis: [0, 0, 1], major: [1, 0, 0], ratio: 1, sinHalf: 0, cosHalf: 1 },
    reversed: false,
    loops: [{ coedges: [] }],
    doubleSided: false,
  };
  const voidShell: BrepShell = {
    faces: [
      { surface: { kind: "plane", origin: c(0.5, 0.5, 0), normal: [0, 0, 1], uDir: [1, 0, 0] }, reversed: false, loops: [{ coedges: [{ edge: edgeOf(c(0.5, 0.5, 0), c(1, 0.5, 0)), reversed: false }] }], doubleSided: false },
      { surface: { kind: "sphere", center: c(1, 1, 1), radius: 0.2, uDir: [1, 0, 0], pole: [0, 0, 1] }, reversed: false, loops: [], doubleSided: false },
      { surface: { kind: "torus", center: c(1, 1, 1), axis: [0, 0, 1], major: 1, minor: 0.2, uDir: [1, 0, 0] }, reversed: true, loops: [], doubleSided: false },
      apex,
    ],
  };
  return { shells: [{ faces }, voidShell] };
}

/** Bodies cut short and changed, the way a damaged file would read: a face dropped, a coedge reversed or moved. */
function changed(bodies: BrepBody[]): BrepBody[] {
  return bodies.map((b) => ({
    shells: b.shells.map((s) => ({
      faces: s.faces.filter(() => !chance(0.1)).map((f) => (chance(0.2) ? { ...f, reversed: !f.reversed } : f)),
    })),
  }));
}

const rounds = Number(process.env.BREP_WASM_ROUNDS ?? 1);
for (let k = 0; k < 3000 * rounds; k++) {
  const bodies: BrepBody[] = Array.from({ length: int(4) }, () => (chance(0.2) ? closedBody() : randomBody()));
  compare(bodies, `made-up body ${k}`);
  if (k % 3 === 0) compare(changed(bodies), `changed body ${k}`);
}
check(!firstDiff, `${(3000 * rounds).toLocaleString("en")} made-up bodies, whole and changed, written the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// the routed writeBrep: the module when it is in use, else the TypeScript, the same text
for (let k = 0; k < 200; k++) {
  const bodies = [closedBody(), randomBody()];
  const ts = run(() => writeBrepTs(bodies, STAMP));
  const routed = run(() => writeBrep(bodies, STAMP));
  const d = differ(routed, ts);
  if (d && !firstDiff) firstDiff = d;
}
check(!firstDiff, `writeBrep (routed) gives the TypeScript's text with the module in use${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- timing: a 10,000-face body (a grid of planar quads, every edge shared) and the largest ACIS body ---------------

function gridBody(n: number): BrepBody {
  const id = (i: number, j: number): number => i * (n + 1) + j;
  const verts: V3[] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) verts.push([i, j, (i * j) % 3 === 0 ? 0 : 0.1 * ((i + j) % 4)]);
  const edges = new Map<string, BrepEdge>();
  const use = (a: number, b: number): { edge: BrepEdge; reversed: boolean } => {
    const k = `${Math.min(a, b)}|${Math.max(a, b)}`;
    let e = edges.get(k);
    if (!e) {
      e = { start: verts[Math.min(a, b)]!, end: verts[Math.max(a, b)]!, curve: { kind: "line", origin: verts[Math.min(a, b)]!, dir: [1, 0, 0] }, t0: 0, t1: 1, reversed: false };
      edges.set(k, e);
    }
    return { edge: e, reversed: a > b };
  };
  const faces: BrepFace[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const a = id(i, j);
      const b = id(i + 1, j);
      const c = id(i + 1, j + 1);
      const d = id(i, j + 1);
      faces.push({
        surface: { kind: "plane", origin: verts[a]!, normal: [0, 0, 1], uDir: [1, 0, 0] },
        reversed: false,
        loops: [{ coedges: [use(a, b), use(b, c), use(c, d), use(d, a)] }],
        doubleSided: false,
      });
    }
  }
  return { shells: [{ faces }] };
}

const big = [gridBody(100)];
const timeOf = (f: () => unknown): number => {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};
const tsBig = timeOf(() => writeBrepTs(big, STAMP));
const rustBig = timeOf(() => writeBrep(big, STAMP));
const bigTs = writeBrepTs(big, STAMP);
const bigRust = wasm.strict(0, packBrep(big, STAMP)!) as { text: string };
check(bigRust.text === bigTs.text && bigTs.written === 10000, `the 10,000-face grid is written the same (${bigTs.text.length.toLocaleString("en")} characters)`);
console.log(`     the 10,000-face grid: TypeScript ${tsBig.toFixed(0)} ms, module ${rustBig.toFixed(0)} ms (writeBrep, packing included)`);

await wasm.use(null);
check(!wasm.inUse(), "wasm.use(null) goes back to the TypeScript");
const plain = [closedBody()];
check(writeBrep(plain, STAMP).text === writeBrepTs(plain, STAMP).text, "writeBrep without the module gives the TypeScript's text");

console.log(`     ${compared.toLocaleString("en")} compared, ${handed} handed to the TypeScript`);
check(handed < compared * 0.05, "hand-offs are rare");
console.log(failures ? `${failures} FAILED` : "all ok");
process.exitCode = failures ? 1 : 0;
