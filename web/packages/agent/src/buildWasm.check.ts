// Checks partShape (agent.wasm operation 601, in ../rust/src/build.rs) against partShapeTs, the TypeScript. Made-up part
// shapes, seeded: boxes (valid, reversed corners, flat, zero, tiny, huge, negative, given as numbers or strings),
// outlines (convex, star-shaped, rotated, with repeated and collinear corners, bow-ties, two corners, points as
// [u, v] or {x, y}, null), rects (rounded, rounded past half their size, negative rounds), circles (sides from 2 to
// 140, fractional sides, radius 0), each plane (xy, xz, yz, a bad one, a capital), from and to (equal, reversed,
// missing, a string), unknown fields, no shape at all. Each case is compared on its triangles, or on the error's
// message. Run from web/:
//   npx tsx packages/agent/src/buildWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { buildParts, partMeshOfTs, partShapeTs } from "./build.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let errors = 0;
const messages = new Map<string, number>();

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
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/** a convex or star-shaped polygon of n corners round (cx, cy), optionally rotated */
function polygon(n: number, cx: number, cy: number, r: number, star: boolean): number[][] {
  const turn = between(0, 6.28);
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = turn + (2 * Math.PI * i) / n;
    const k = star && i % 2 ? between(0.3, 0.6) : 1;
    out.push([round3(cx + r * k * Math.cos(a)), round3(cy + r * k * Math.sin(a))]);
  }
  return out;
}

const PLANES: unknown[] = ["xy", "xz", "yz", undefined, undefined, "xz", "yz", "XY", 5, null, "zx"];

/** from and to, mostly fine, sometimes equal, reversed, missing or a string */
function span(): Record<string, unknown> {
  const from = pick([0, 0, 100, -250, 1e6, 0.004, 1200.5]);
  const to = pick([from + between(5, 4000), from + 0.005, from, from - between(5, 900), from + 1e6, "600", undefined]);
  const out: Record<string, unknown> = {};
  if (rnd() < 0.95) out.from = from;
  if (to !== undefined || rnd() < 0.5) out.to = to;
  return out;
}

/** a shape spec of one of the kinds, seeded */
function shape(): Record<string, unknown> {
  const kind = pick(["box", "box", "outline", "outline", "rect", "rect", "circle", "circle", "none", "unknown", "both"]);
  const s: Record<string, unknown> = {};
  if (kind === "box" || kind === "both") {
    const x0 = between(-5000, 5000);
    const y0 = between(-5000, 5000);
    const z0 = between(-200, 400);
    const size = pick([[1000, 1000, 2000], [0.004, 500, 500], [0, 500, 500], [-300, 700, 100], [1e6, 1e6, 1e6], [600, 300, 12]]);
    s.box = pick([
      [x0, y0, z0, x0 + size[0], y0 + size[1], z0 + size[2]],
      [x0 + size[0], y0, z0, x0, y0 + size[1], z0 + size[2]],
      [x0, y0, z0, x0 + size[0], y0 + size[1]],
      "a box",
      null,
    ]);
    if (rnd() < 0.3) s.plane = pick(PLANES);
    if (kind === "both") s.outline = polygon(4, 0, 0, 500, false);
  } else if (kind === "outline") {
    const n = pick([3, 4, 5, 6, 9, 12, 2]);
    let pts: unknown = polygon(n, between(-900, 900), between(-900, 900), pick([5, 80, 900, 1e5]), rnd() < 0.4);
    if (rnd() < 0.15) pts = [[0, 0], [0, 0], [100, 0], [100, 0], [100, 100]];
    if (rnd() < 0.1) pts = [[0, 0], [100, 100], [100, 0], [0, 100]];
    if (rnd() < 0.1) pts = [[0, 0], [100, 0], [200, 0]];
    if (rnd() < 0.1) pts = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 200 }, { x: 0, y: 200 }];
    if (rnd() < 0.05) pts = null;
    if (rnd() < 0.05) pts = [[0, 0], [1, 1], "x"];
    if (rnd() < 0.05) pts = [0, 100, 200, 300];
    s.outline = pts;
    if (rnd() < 0.7) s.plane = pick(PLANES);
    Object.assign(s, span());
  } else if (kind === "rect") {
    const u0 = between(-800, 800);
    const v0 = between(-800, 800);
    s.rect = pick([
      [u0, v0, u0 + between(3, 1200), v0 + between(3, 1200)],
      [u0 + 1000, v0 + 900, u0, v0],
      [u0, v0, u0 + 0.005, v0 + 400],
      [0, 0, 1e6, 1e6],
      [1, 2, 3],
      null,
    ]);
    s.round = pick([undefined, undefined, 0, 25, 60, 9999, -3, null, "2"]);
    if (rnd() < 0.7) s.plane = pick(PLANES);
    Object.assign(s, span());
  } else if (kind === "circle") {
    const r = pick([1, 90, 600, 1e5, 0, -4, 0.004]);
    s.circle = pick([[between(-900, 900), between(-900, 900), r], [0, 0, r], [0, 0], null]);
    s.sides = pick([undefined, undefined, 3, 4, 8, 16, 32, 64, 128, 129, 2, 4.5, null, "7"]);
    if (rnd() < 0.7) s.plane = pick(PLANES);
    Object.assign(s, span());
  } else if (kind === "unknown") {
    s.box = [0, 0, 0, 100, 100, 100];
    s.color = "#ff0000";
    s.depth = 4;
  }
  if (rnd() < 0.03) s.surprise = true;
  return s;
}

const where = (i: number): string => pick([`element ${i} (part)`, "element 1 (part)", "element 99 (part)"]);
const lists: string[] = ["add", "cut"];

let caseNo = 0;
async function compare(label: string, w: string, list: string, index: number, s: Record<string, unknown>): Promise<void> {
  cases++;
  caseNo++;
  let got: unknown = undefined;
  let gotErr: string | undefined;
  try {
    got = wasm.strict(601, [w, list, index, s]);
  } catch (err) {
    gotErr = (err as Error).message;
  }
  let ts: unknown = undefined;
  let tsErr: string | undefined;
  try {
    ts = partShapeTs(w, list, index, s as never);
  } catch (err) {
    tsErr = (err as Error).message;
  }
  if (gotErr !== undefined || tsErr !== undefined) {
    errors++;
    const kind = (tsErr ?? "").replace(/^.*?: (list|add|cut) \d+: /, "");
    messages.set(kind, (messages.get(kind) ?? 0) + 1);
    if (gotErr !== tsErr) {
      failures++;
      console.log(`FAIL partShape ${label} #${caseNo}: "${gotErr}" vs "${tsErr}"`);
    }
    return;
  }
  if ((ts as number[]).length) nonEmpty++;
  const d = differ(got, ts, `partShape ${label}`);
  if (d) {
    failures++;
    console.log(`FAIL partShape ${label} #${caseNo}: ${d.slice(0, 240)}`);
  }
}

for (let n = 0; n < 1500; n++) {
  const s = shape();
  await compare(`random ${n}`, where(n), pick(lists), Math.floor(rnd() * 3), s);
}

// hand-made edge cases
const fixed: Record<string, unknown>[] = [
  { box: [0, 0, 0, 1000, 1000, 1000] },
  { box: [0, 0, 0, 0.01, 1000, 1000] },
  { box: [0, 0, 0, 1000, 1000, 1000], colour: "x" },
  { box: [0, 0, 0, 1000, 1000, 1000], plane: "xz" },
  { outline: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]], from: 0, to: 300 },
  { outline: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]], from: 0, to: 300, plane: "yz" },
  { outline: [[0, 0], [1000, 0], [500, 1000]], from: 0, to: 300, plane: "xz" },
  { outline: [[0, 0], [1000, 0], [500, 1000]], from: 0, to: 300, plane: "yz" },
  { outline: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }], from: 0, to: 300 },
  { rect: [0, 0, 1000, 500], round: 50, from: 0, to: 300 },
  { rect: [0, 0, 1000, 500], round: 250, from: 0, to: 300 },
  { rect: [0, 0, 1000, 500], round: 0, from: 0, to: 300 },
  { rect: [0, 0, 1000, 500], from: 0, to: 300 },
  { rect: [0, 0, 1000, 500], round: null, from: 0, to: 300 },
  { circle: [0, 0, 400], sides: 6, from: 0, to: 300 },
  { circle: [0, 0, 400], from: 0, to: 300, sides: 1e6 },
  { circle: [0, 0, 400], from: 0, to: 300, sides: 4.5 },
  { circle: [0, 0, 1e6], from: -1e6, to: 1e6, sides: 128 },
  { circle: [0, 0, 400], from: 0, to: 300, sides: null },
  { circle: [0, 0, 0], from: 0, to: 300 },
  { from: 0, to: 300 },
  { outline: [[0, 0], [1000, 0], [1000, 1000]], from: 0, to: 1 },
  { outline: [[0, 0], [1000, 0], [1000, 1000]], from: 0, to: 300, plane: "bad" },
  { outline: [[0, 0], [1000, 0], [1000, 1000]], from: "0", to: 300 },
  { outline: [[0, 0], [1000, 0], [1000, 1000]], from: 0, to: 0 },
  { outline: [[0, 0], [1000, 0], [1000, 1000]], from: 500, to: 300 },
  { outline: null, from: 500, to: 300 },
];
for (let i = 0; i < fixed.length; i++) {
  for (const list of lists) await compare(`fixed ${i} ${list}`, "element 1 (part)", list, 0, fixed[i]);
}

// ---- the plain solids (operation 602): the whole element through buildParts with the module and with the TypeScript,
// and the module's own answer
/** a whole element through buildParts, with the module and with the TypeScript, and the module's own answer */
async function solidCase(label: string, kind: string, element: Record<string, unknown>): Promise<void> {
  cases++;
  caseNo++;
  await wasm.use(null);
  let tsOut: ReturnType<typeof buildParts> | undefined;
  let tsErr: string | undefined;
  try {
    tsOut = buildParts([element]);
  } catch (err) {
    tsErr = (err as Error).message;
  }
  await wasm.use(bytes);
  let modOut: ReturnType<typeof buildParts> | undefined;
  let modErr: string | undefined;
  try {
    modOut = buildParts([element]);
  } catch (err) {
    modErr = (err as Error).message;
  }
  if (tsErr !== modErr) {
    failures++;
    console.log(`FAIL ${label} ${kind}: element "${modErr}" vs "${tsErr}"`);
  }
  let rawOut: { color: string; shape: unknown; used: string[] } | undefined;
  let rawErr: string | undefined;
  try {
    rawOut = wasm.strict(602, [`element 1 (${kind})`, kind, element]) as typeof rawOut;
  } catch (err) {
    rawErr = (err as Error).message;
  }
  // the element's own name, category and group are read before its kind's builder runs, so their errors are the TypeScript's
  const elementLevel = tsErr !== undefined && /: (name|category|group) must/.test(tsErr);
  if (!elementLevel && rawErr !== tsErr) {
    failures++;
    console.log(`FAIL ${label} ${kind}: module "${rawErr}" vs TypeScript "${tsErr}"`);
  }
  if (tsOut && rawOut) {
    if (tsOut.parts.length) nonEmpty++;
    const d = differ(modOut, tsOut, `${label} ${kind}`);
    if (d) {
      failures++;
      console.log(`FAIL ${label} ${kind}: ${d.slice(0, 240)}`);
    }
    const want = tsOut.parts[0];
    const dr = differ({ color: rawOut.color, shape: rawOut.shape }, want ? { color: want.color, shape: want.shape } : { color: rawOut.color, shape: null }, `${label} ${kind} raw`);
    if (dr) {
      failures++;
      console.log(`FAIL ${label} ${kind} raw: ${dr.slice(0, 240)}`);
    }
  }
}

const KINDS = ["box", "prism", "cylinder", "sphere", "cone"] as const;
const COLOURS: unknown[] = ["#aabbcc", "#ABC", "#123456", "#ffffff", undefined, null, "red", "#12345", "#gg0000", 5];
const AT: unknown[] = [[0, 0], [1200, -340.5], { x: -800, y: 900 }, [1e6, 0], "here", null, [1, 2, 3]];

function solidSpec(kind: string): Record<string, unknown> {
  const spec: Record<string, unknown> = { kind };
  if (rnd() < 0.8) spec.at = pick(AT);
  if (rnd() < 0.3) spec.color = pick(COLOURS);
  if (rnd() < 0.5) spec.base = pick([0, 0, 500, -250, 1e6, -1e6, 1e7, 12.5, undefined]);
  if (rnd() < 0.3) spec.top = pick([3000, 2000, 1500, 0, -5, 1e6, 0.5, null]);
  if (rnd() < 0.3) spec.name = pick(["Shed", "Column 2", "   ", 7]);
  if (rnd() < 0.15) spec.group = "Garden";
  if (rnd() < 0.05) spec.opacity = 40;
  if (rnd() < 0.05) spec.label = "hi";
  if (kind === "box") {
    spec.size = pick([[1000, 600, 2400], 500, [0.5, 300, 300], [1e6, 1e6, 1e6], [0, 1, 1], "wide", [1, 2], 1]);
    if (rnd() < 0.5) spec.angle = pick([0, 30, -45, 90, 720, -360, 359.9]);
  } else if (kind === "prism") {
    const n = pick([3, 4, 5, 8, 2]);
    spec.outline = pick([
      polygon(n, 0, 0, pick([300, 2500]), rnd() < 0.3),
      polygon(n, 0, 0, 300, false).map((p) => ({ x: p[0], y: p[1] })),
      [[0, 0], [1000, 0], [0, 1000], [1000, 1000]],
      [[0, 0], [1000, 0], [1000, 1000], [0, 0]],
      [[0, 0], [500, 0], [1000, 0], [1000, 800], [0, 800]],
      [[0, 0], [0, 0.001], [0.002, 0]],
    ]);
  } else if (kind === "sphere") {
    spec.radius = pick([1, 250, 1e6, 0.5, 1e6 + 1, undefined]);
    spec.z = pick([0, 1200, -4000, undefined]);
  } else {
    spec.radius = pick([1, 300, 1e6, 0.5, undefined]);
    spec.sides = pick([3, 5, 8, 16, 64, 65, 2, 4.5, undefined, null]);
    if (kind === "cone") spec.topRadius = pick([0, 0, 40, 1e6, -2, undefined]);
  }
  return spec;
}

for (let n = 0; n < 900; n++) {
  const kind = pick(KINDS);
  await solidCase(`solid ${n}`, kind, solidSpec(kind));
}
await solidCase("box plain", "box", { kind: "box", at: [0, 0], size: [1000, 1000, 2400] });
await solidCase("box notes", "box", { kind: "box", at: [0, 0], size: 900, zz: 1, note: null });
await solidCase("cone frustum", "cone", { kind: "cone", at: { x: 0, y: 0 }, radius: 400, topRadius: 150, top: 2000, sides: 32 });
await solidCase("sphere", "sphere", { kind: "sphere", at: [5, 5], z: 600, radius: 500 });
await solidCase("cylinder", "cylinder", { kind: "cylinder", at: [5, 5], radius: 80, base: 100, top: 900, sides: 24 });
await solidCase("prism ok", "prism", { kind: "prism", outline: [[0, 0], [2000, 0], [2000, 1000], [0, 1000]], top: 3000, base: 200 });
console.log(`solids: element cases with parts ${nonEmpty} (running total)`);

// ---- a part's mesh (operation 603) from triangles: made-up soups (boxes, flipped windings, repeats, slivers, noise, few triangles)
function boxSoup(o: number[], d: number[], flip: boolean): number[] {
  const p = (i: number, j: number, k: number): number[] => [o[0] + i * d[0], o[1] + j * d[1], o[2] + k * d[2]];
  const quads: number[][][] = [
    [p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
  ];
  const out: number[] = [];
  for (const q of quads) {
    const tri = flip ? [[q[0], q[2], q[1]], [q[0], q[3], q[2]]] : [[q[0], q[1], q[2]], [q[0], q[2], q[3]]];
    for (const t of tri) out.push(...t[0], ...t[1], ...t[2]);
  }
  return out;
}

const SHAPES: ((n: number) => number[])[] = [
  () => boxSoup([0, 0, 0], [1000, 600, 2400], false),
  (n) => boxSoup([between(-900, 900), between(-900, 900), 0], [between(1, 400), between(1, 400), between(0.5, 3000)], n % 2 === 0),
  () => boxSoup([0, 0, 0], [0.004, 500, 500], false),
  () => boxSoup([0, 0, 0], [1e6, 1e6, 1e6], true),
  () => boxSoup([0, 0, 0], [0, 0, 0], false),
  () => [0, 0, 0, 1, 0, 0, 0, 1, 0],
  () => [],
  () => [1, 2, 3, 4, 5],
  () => boxSoup([-50, -50, -50], [100, 100, 100], false).concat(boxSoup([20, 20, 20], [100, 100, 100], true)),
  (n) => Array.from({ length: 9 * (1 + (n % 40)) }, () => between(-1000, 1000)),
];
let meshCases = 0;
let meshNonEmpty = 0;
for (let n = 0; n < 240; n++) {
  const tris = SHAPES[n % SHAPES.length](n);
  meshCases++;
  await wasm.use(bytes);
  let got: unknown;
  let gotErr: string | undefined;
  try {
    got = wasm.strict(603, [tris]);
  } catch (err) {
    gotErr = (err as Error).message;
  }
  const ts = partMeshOfTs(tris);
  if (gotErr !== undefined) {
    failures++;
    console.log(`FAIL part mesh ${n}: ${gotErr}`);
    continue;
  }
  if (ts) meshNonEmpty++;
  const d = differ(got, ts, `part mesh ${n}`);
  if (d) {
    failures++;
    console.log(`FAIL part mesh ${n}: ${d.slice(0, 240)}`);
  }
}
console.log(`part meshes ${meshCases}, with a mesh ${meshNonEmpty}`);

// ---- part elements end to end (the csg stays in TypeScript): buildParts with the module and without
let partCases = 0;
let partWithParts = 0;
const SHAPE_KINDS: Record<string, unknown>[] = [
  { box: [0, 0, 0, 1000, 1000, 2400] },
  { box: [500, 500, 0, 300, 300, 2000] },
  { box: [0, 0, 0, 1000, 1000, 0] },
  { outline: [[0, 0], [1000, 0], [1000, 600], [0, 600]], from: 0, to: 2400, plane: "xy" },
  { circle: [400, 300, 120], sides: 24, from: -200, to: 900, plane: "xz" },
  { rect: [100, 100, 500, 400], round: 60, from: 0, to: 3000, plane: "yz" },
  { outline: [[0, 0], [1000, 0], [1000, 600], [0, 600]], from: 100, to: 300, plane: "yz" },
];
for (let n = 0; n < 160; n++) {
  const add = [pick(SHAPE_KINDS), ...(rnd() < 0.5 ? [pick(SHAPE_KINDS)] : [])];
  const cut = rnd() < 0.5 ? [pick(SHAPE_KINDS)] : [];
  const element = { kind: "part", name: "Part", add, ...(cut.length ? { cut } : {}), color: "#808080" };
  partCases++;
  await wasm.use(null);
  let ts: ReturnType<typeof buildParts> | undefined;
  let tsErr: string | undefined;
  try {
    ts = buildParts([element]);
  } catch (err) {
    tsErr = (err as Error).message;
  }
  await wasm.use(bytes);
  let mod: ReturnType<typeof buildParts> | undefined;
  let modErr: string | undefined;
  try {
    mod = buildParts([element]);
  } catch (err) {
    modErr = (err as Error).message;
  }
  if (tsErr !== modErr) {
    failures++;
    console.log(`FAIL part element ${n}: module "${modErr}" vs TypeScript "${tsErr}"`);
    continue;
  }
  if (ts && mod) {
    if (ts.parts.length) partWithParts++;
    const d = differ(mod, ts, `part element ${n}`);
    if (d) {
      failures++;
      console.log(`FAIL part element ${n}: ${d.slice(0, 240)}`);
    }
  }
}
console.log(`part elements ${partCases}, with parts ${partWithParts}`);

// ---- whole elements, module against TypeScript: walls with their windows and doors (build operation 604) ----------
/** one element, built with the module and without it: the parts, the notes and the errors must match */
async function elementCase(label: string, element: Record<string, unknown>): Promise<boolean> {
  await wasm.use(null);
  let ts: ReturnType<typeof buildParts> | undefined;
  let tsErr: string | undefined;
  try {
    ts = buildParts([element]);
  } catch (err) {
    tsErr = (err as Error).message;
  }
  await wasm.use(bytes);
  let mod: ReturnType<typeof buildParts> | undefined;
  let modErr: string | undefined;
  try {
    mod = buildParts([element]);
  } catch (err) {
    modErr = (err as Error).message;
  }
  if (tsErr !== undefined) {
    errors++;
    messages.set(tsErr.replace(/^element 1 \([^)]*\): /, ""), (messages.get(tsErr.replace(/^element 1 \([^)]*\): /, "")) ?? 0) + 1);
  }
  if (tsErr !== modErr) {
    failures++;
    console.log(`FAIL ${label}: module "${modErr}" vs TypeScript "${tsErr}"`);
    return false;
  }
  if (ts && mod) {
    const d = differ(mod, ts, label);
    if (d) {
      failures++;
      console.log(`FAIL ${label}: ${d.slice(0, 240)}`);
    }
    return ts.parts.length > 0;
  }
  return false;
}

const WALL_PATHS: unknown[] = [
  [[0, 0], [6000, 0], [6000, 4000], [0, 4000]],
  [[0, 0], [6000, 0], [6000, 4000]],
  [{ x: 0, y: 0 }, { x: 4000, y: 0 }],
  [[0, 0], [0.2, 0.1]],
  [[0, 0], [1e5, 0], [1e5, 1e5]],
  [[0, 0], [3000, 0], [3000, 3000], [0, 3000], [0, 0]],
  [[0, 0], [5000, 0], [0, 1]],
  [[0, 0], [1000, 1000], [2000, 0], [3000, 1000]],
  [[0, 0]],
  "a line",
  [[0, 0], [1, "x"]],
  [[0, 0], [0, 0], [0, 0]],
  [],
  [[-4000, -300], [4000, -300], [4000, 300], [-4000, 300]],
  [[0, 0], [4000, 0], [4000, 3000], [1000, 3000], [1000, 1500], [0, 1500]],
  [[0, 0], [5000, 0], [5000, 5000], [0, 5000], [2500, 2500], [0, 4990]],
  [[0, 0], [9000, 0]],
];
const WALL_NAMES: unknown[] = ["North wall", "Wall", undefined, "", "  Party  ", 4, null];
const STYLES: unknown[] = ["casement", "sash", "fixed", "tilt", "panel", "plank", "ledged", "glazed", "french", "double", "stable", "bogus", "SASH", null];

/** one opening of a wall, with a random mix of the fields a window or a door takes, and bad values */
function wallOpening(): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (rnd() < 0.85) o.type = pick(["window", "door", "opening", "window", "door", "bogus", undefined, null, 3]);
  if (rnd() < 0.6) o.width = pick([900, 1000, 1200, 1500, 2400, 600, 50, 60000, "900", undefined, 0, -5, 3000]);
  if (rnd() < 0.5) o.height = pick([2100, 1200, 300, null, 99, 60000, 2400]);
  if (rnd() < 0.4) o.sill = pick([0, 900, 300, -1, 40000, undefined, 150]);
  const place = rnd();
  if (place < 0.35) o.point = pick([[1500, 0], [0, 0], { x: 3000, y: 10 }, [-200, 1500], [1e6, 0], "here", null, [1000, 1000]]);
  else if (place < 0.65) o.at = pick([1500, 500, -100, 0, 2000, "7", 1e7, 3000]);
  if (rnd() < 0.5) o.segment = pick([0, 1, 2, 3, -1, 1.5, "0", undefined]);
  if (rnd() < 0.3) o.name = pick(["Front door", "", "  Kitchen window  ", 4, undefined]);
  if (rnd() < 0.5) o.style = pick(STYLES);
  if (rnd() < 0.3) o.panes = pick(["3x2", [2, 3], [4, 4], { cols: 2, rows: 1 }, "2*2", [0, 1], 3.5, [1, 2, 3]]);
  if (rnd() < 0.3) o.leaves = pick([1, 2, 3, 4, 0, 9, 2.5]);
  if (rnd() < 0.2) o.sillBoard = pick(["stone", "timber", true, false, "marble"]);
  if (rnd() < 0.2) o.lintel = pick(["stone", "timber", true, false, 5]);
  if (rnd() < 0.2) o.handles = pick([true, false, "yes"]);
  if (rnd() < 0.2) o.frame = pick([60, 15, 14, 400, 300, 2000]);
  if (rnd() < 0.2) o.frameDepth = pick([70, 30, 15, 1000, 400, 1001]);
  if (rnd() < 0.2) o.reveal = pick([100, 0, 2000, 3000, 20]);
  if (rnd() < 0.2) o.color = pick(["#ffffff", "#abc", "zz"]);
  if (rnd() < 0.2) o.glassColor = pick(["#a9c7d6", "#123"]);
  if (rnd() < 0.2) o.glassOpacity = pick([35, 0, 100, 101, 50.5]);
  if (rnd() < 0.2) o.metalColor = pick(["#b9b9b4", "#000000"]);
  if (rnd() < 0.2) o.frameColor = pick(["#f4f4f0", "#111111"]);
  if (rnd() < 0.2) o.leafThickness = pick([45, 20, 19, 150, 151]);
  if (rnd() < 0.2) o.hinge = pick(["left", "right", "top"]);
  if (rnd() < 0.2) o.handle = pick([true, false, "no"]);
  if (rnd() < 0.2) o.letterbox = pick([true, false]);
  if (rnd() < 0.2) o.knocker = pick([true, false]);
  if (rnd() < 0.2) o.step = pick([true, false, 0, 150, 1000, 1001, -1, "x", null]);
  if (rnd() < 0.05) o.extra = 1;
  return o;
}

/** one wall element, seeded: paths, sizes, openings, and bad values */
function wallElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: pick(["wall", "walls", "Wall"]) };
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.05) e.category = pick(["Walls", 5, ""]);
  if (rnd() < 0.05) e.group = pick(["G1", "", 3]);
  e.path = rnd() < 0.6 ? pick(WALL_PATHS) : polygon(3 + Math.floor(rnd() * 10), between(-5000, 5000), between(-5000, 5000), between(500, 6000), rnd() < 0.3).map((p) => p.map(round3));
  if (rnd() < 0.3) e.closed = pick([true, false, "yes", undefined]);
  if (rnd() < 0.5) e.thickness = pick([300, 150, 20, 19, 3000, 3001, 500, undefined, "300", null, 0]);
  if (rnd() < 0.5) e.height = pick([2500, 3000, 50, 49, 100000, 100001, 1000, undefined, null, 2000.5]);
  if (rnd() < 0.3) e.base = pick([0, 300, -500, 1e6, undefined]);
  if (rnd() < 0.3) e.color = pick(["#e0d8c8", "#abc", "red", 5, undefined]);
  if (rnd() < 0.3) e.outside = pick(["left", "right", "middle", undefined]);
  if (rnd() < 0.8) e.openings = Array.from({ length: Math.floor(rnd() * 5) }, () => wallOpening());
  if (rnd() < 0.05) e.openings = pick(["bogus", [1, 2], [null]]);
  if (rnd() < 0.05) e.bogus = 1;
  return e;
}

/** a well-formed wall, rotated or with many corners, and openings that mostly fit */
function cleanWall(): Record<string, unknown> {
  const a = (between(0, 360) * Math.PI) / 180;
  const len = between(2000, 9000);
  const depth = between(1000, 6000);
  const rot = (x: number, y: number): number[] => [round3(x * Math.cos(a) - y * Math.sin(a)), round3(x * Math.sin(a) + y * Math.cos(a))];
  const path = rnd() < 0.3 ? polygon(12 + Math.floor(rnd() * 8), 0, 0, between(1000, 4000), false).map((p) => p.map(round3)) : [rot(0, 0), rot(len, 0), rot(len, depth), rot(0, depth)];
  const openings: Record<string, unknown>[] = [];
  for (let k = 0; k < Math.floor(rnd() * 3); k++) {
    const door = rnd() < 0.4;
    openings.push({ type: door ? "door" : "window", segment: 0, at: round3(len * between(0.2, 0.8)), width: door ? 900 : 1000, height: door ? 2100 : 1200, sill: door ? 0 : 900, style: pick(STYLES.filter((s) => s !== null && s !== "bogus")) });
  }
  return { kind: pick(["wall", "walls"]), ...(rnd() < 0.5 ? { name: pick(WALL_NAMES) } : {}), path, closed: rnd() < 0.5, thickness: pick([150, 200, 300, 350]), height: 2700, base: pick([0, 300]), outside: pick(["left", "right"]), openings };
}

const WALL_CASES = 1500;
let wallCases = 0;
let wallWithParts = 0;
for (let n = 0; n < WALL_CASES; n++) {
  wallCases++;
  if (await elementCase(`wall ${n}`, rnd() < 0.4 ? cleanWall() : wallElement())) wallWithParts++;
}
// a typical wall with a window, a door and a plain opening, several runs and a closed loop: each one must have parts
const TYPICAL: Record<string, unknown>[] = [
  { kind: "walls", name: "Front", path: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]], closed: true, thickness: 300, height: 2700, openings: [{ type: "window", at: 1500, segment: 0, width: 1000, style: "sash", lintel: "stone" }, { type: "door", point: [5000, 0], style: "glazed", step: 150, knocker: true }] },
  { kind: "wall", path: [[0, 0], [5000, 0], [5000, 3000]], thickness: 200, height: 2500, outside: "left", openings: [{ type: "window", style: "tilt", point: [2500, 0], panes: "2x2" }] },
  { kind: "walls", name: "Side", path: [[0, 0], [3000, 0]], openings: [{ type: "door", at: 1200, segment: 0, style: "stable" }, { type: "opening", at: 2600, segment: 0, width: 300 }] },
];
for (const [i, t] of TYPICAL.entries()) {
  wallCases++;
  if (await elementCase(`typical wall ${i}`, t)) wallWithParts++;
}
console.log(`walls ${wallCases} cases, with parts ${wallWithParts}`);

// timing: the same typical element 200 times, the TypeScript against the module
async function timeWall(): Promise<{ ts: number; mod: number }> {
  const reps = 200;
  await wasm.use(null);
  buildParts(TYPICAL);
  let t0 = performance.now();
  for (let k = 0; k < reps; k++) buildParts(TYPICAL);
  const ts = (performance.now() - t0) / reps;
  await wasm.use(bytes);
  buildParts(TYPICAL);
  t0 = performance.now();
  for (let k = 0; k < reps; k++) buildParts(TYPICAL);
  const mod = (performance.now() - t0) / reps;
  return { ts, mod };
}
const wallTime = await timeWall();
console.log(`walls timing, per build of the three typical walls: TypeScript ${(wallTime.ts * 1000).toFixed(1)} us, module ${(wallTime.mod * 1000).toFixed(1)} us`);

/** the TypeScript against the module: microseconds per element, for a list of elements built `reps` times */
async function timeBuild(els: Record<string, unknown>[], reps: number): Promise<{ ts: number; mod: number }> {
  await wasm.use(null);
  buildParts(els);
  let t0 = performance.now();
  for (let k = 0; k < reps; k++) buildParts(els);
  const ts = ((performance.now() - t0) * 1000) / (reps * els.length);
  await wasm.use(bytes);
  buildParts(els);
  t0 = performance.now();
  for (let k = 0; k < reps; k++) buildParts(els);
  const mod = ((performance.now() - t0) * 1000) / (reps * els.length);
  return { ts, mod };
}

// ---- slabs and floors (build operation 605) ----------------------------------------------------------------------
const OUTLINES: unknown[] = [
  [[0, 0], [6000, 0], [6000, 4000], [0, 4000]],
  [[0, 0], [6000, 0], [0, 4000]],
  [[0, 0], [4000, 4000], [4000, 0], [0, 4000]],
  [[0, 0], [0, 0], [0, 0]],
  [[0, 0], [1, 0]],
  [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }, { x: 0, y: 2000 }],
  [[0, 0], [5e5, 0], [5e5, 5e5]],
  [[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]],
  "square",
  null,
  [[0, 0], ["a", 1], [2, 2]],
];
function slabElement(): Record<string, unknown> {
  const e: Record<string, unknown> = {
    kind: pick(["slab", "floor", "Slab"]),
    outline: rnd() < 0.7 ? pick(OUTLINES) : polygon(3 + Math.floor(rnd() * 12), between(-3000, 3000), between(-3000, 3000), between(200, 5000), rnd() < 0.2).map((p) => p.map(round3)),
  };
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.5) e.top = pick([0, 300, -200, 100000, -100000, 100001, undefined, null, "x", 2700.25]);
  if (rnd() < 0.5) e.thickness = pick([200, 1, 0, 10000, 10001, undefined, 150, -5, "200"]);
  if (rnd() < 0.3) e.color = pick(["#cfc8bb", "#abc", "red", 3, undefined]);
  if (rnd() < 0.05) e.bogus = 2;
  return e;
}
const SLAB_CASES = 1000;
let slabCases = 0;
let slabWithParts = 0;
for (let n = 0; n < SLAB_CASES; n++) {
  slabCases++;
  if (await elementCase(`slab ${n}`, slabElement())) slabWithParts++;
}
console.log(`slabs ${slabCases} cases, with parts ${slabWithParts}`);
const SLAB_TYPICAL = [{ kind: "slab", name: "Ground", outline: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]], top: 0, thickness: 200, color: "#cfc8bb" }];
const slabTime = await timeBuild(SLAB_TYPICAL, 2000);
console.log(`slab timing, per element: TypeScript ${slabTime.ts.toFixed(2)} us, module ${slabTime.mod.toFixed(2)} us`);

// ---- standalone windows and doors (build operation 606) ----------------------------------------------------------
/** a window or door placed by at and facing or angle, or by a and b, with options (and bad values) */
function standaloneElement(): Record<string, unknown> {
  const o = wallOpening();
  for (const k of ["type", "point", "at", "segment"]) delete o[k];
  const e: Record<string, unknown> = { kind: pick(["window", "door", "Window"]), ...o };
  const place = rnd();
  if (place < 0.4) {
    e.at = pick([[0, 0], [1200, -340.5], { x: -800, y: 900 }, [1e6, 0], "here", null, [1, 2, 3]]);
    e.facing = pick([0, 90, -90, 180, 45, 360, 400, "north", undefined]);
    if (rnd() < 0.4) e.angle = pick([0, 90, 30, -400, undefined]);
    if (rnd() < 0.6) e.width = pick([900, 1000, 1500, 50, 60000, 0, undefined]);
  } else if (place < 0.8) {
    e.a = pick([[0, 0], [3000, 0], { x: 1000, y: 1000 }, [0, 50], [1e5, 1e5]]);
    e.b = pick([[3000, 0], [0, 4000], { x: 2000, y: 1000 }, [0, 0], null]);
    if (rnd() < 0.5) e.facing = pick([0, 90, 270, 180, -91]);
    if (rnd() < 0.4) e.width = pick([900, 2500, 60000, 99]);
  }
  if (rnd() < 0.4) e.base = pick([0, 300, -500, 1e6, undefined]);
  if (rnd() < 0.4) e.wallThickness = pick([300, 150, 20, 19, 3000, 3001, undefined]);
  if (rnd() < 0.3) e.line = pick(["outer", "centre", "center", "inside", undefined]);
  if (rnd() < 0.3) e.height = pick([2100, 1200, 99, 50001, undefined]);
  if (rnd() < 0.3) e.sill = pick([0, 900, 300, undefined]);
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  return e;
}
const STANDALONE_CASES = 1000;
let standaloneCases = 0;
let standaloneWithParts = 0;
for (let n = 0; n < STANDALONE_CASES; n++) {
  standaloneCases++;
  if (await elementCase(`standalone ${n}`, standaloneElement())) standaloneWithParts++;
}
console.log(`standalone windows and doors ${standaloneCases} cases, with parts ${standaloneWithParts}`);
const OPENING_TYPICAL: Record<string, unknown>[] = [
  { kind: "window", at: [0, 0], facing: 90, width: 1200, style: "sash", name: "Hall window" },
  { kind: "door", a: [0, 0], b: [1000, 0], facing: 270, style: "panel", step: 150, lintel: "stone" },
];
const openingTime = await timeBuild(OPENING_TYPICAL, 2000);
console.log(`standalone timing, per element: TypeScript ${openingTime.ts.toFixed(2)} us, module ${openingTime.mod.toFixed(2)} us`);

// ---- steps and stairs (build operation 607) ---------------------------------------------------------------------
/** a flight of steps, seeded: a point, an angle, sizes and counts, with bad values */
function stepsElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: pick(["steps", "stairs", "stair", "Steps"]) };
  if (rnd() < 0.9) e.at = pick([[0, 0], [1200, -340.5], { x: -800, y: 900 }, [1e6, 0], "here", null, [1, 2, 3], [500, 500]]);
  if (rnd() < 0.5) e.angle = pick([90, 0, -90, 45, 180, 360, -400, 360.5, undefined, "north"]);
  if (rnd() < 0.5) e.width = pick([1000, 900, 100, 99, 50000, 50001, undefined, [800, 900], "1000"]);
  if (rnd() < 0.5) e.count = pick([3, 1, 2, 10, 60, 61, 0, 2.5, undefined]);
  if (rnd() < 0.5) e.rise = pick([170, 10, 9, 1000, 1001, undefined]);
  if (rnd() < 0.5) e.going = pick([280, 50, 49, 3000, undefined, 600]);
  if (rnd() < 0.3) e.base = pick([0, 300, -500, 100000, undefined]);
  if (rnd() < 0.3) e.landing = pick([0, 900, 20000, 20001, undefined, -1]);
  if (rnd() < 0.3) e.color = pick(["#bdb5a6", "#abc", "red", undefined]);
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.05) e.bogus = 1;
  return e;
}
const STEPS_CASES = 1000;
let stepsCases = 0;
let stepsWithParts = 0;
for (let n = 0; n < STEPS_CASES; n++) {
  stepsCases++;
  if (await elementCase(`steps ${n}`, stepsElement())) stepsWithParts++;
}
console.log(`steps and stairs ${stepsCases} cases, with parts ${stepsWithParts}`);
const STEPS_TYPICAL: Record<string, unknown>[] = [{ kind: "stairs", at: [0, 0], angle: 90, width: 1000, count: 5, rise: 170, going: 280, landing: 900, color: "#bdb5a6" }];
const stepsTime = await timeBuild(STEPS_TYPICAL, 2000);
console.log(`steps timing, per element: TypeScript ${stepsTime.ts.toFixed(2)} us, module ${stepsTime.mod.toFixed(2)} us`);

// ---- chimneys (build operation 608) -----------------------------------------------------------------------------
/** a chimney, seeded: a polygon or a rectangle at a point, its height, cap and pots, with bad values */
function chimneyElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: "chimney" };
  if (rnd() < 0.4) e.outline = pick([[[0, 0], [600, 0], [600, 450], [0, 450]], [[0, 0], [1200, 0], [1200, 300], [0, 300]], [[0, 0], [2000, 0], [0, 900]], [[0, 0], [0, 0], [0, 0]], [[0, 0], [1000, 1000], [2000, 0], [3000, 1000]], [[0, 0], [1, 1]], null, [[0, 0], [5000, 0], [5000, 300], [0, 300], [2500, 150]]]);
  else if (rnd() < 0.9) {
    e.at = pick([[0, 0], [1200, -340.5], { x: -800, y: 900 }, [1e6, 0], "here", null]);
    if (rnd() < 0.6) e.size = pick([600, [600, 450], [1500, 300], [99, 450], [10001, 2], [400], undefined, "600x450", [0, 0]]);
    if (rnd() < 0.4) e.angle = pick([0, 30, -400, 90, undefined]);
  }
  if (rnd() < 0.9) e.top = pick([3000, 2400, 200, 199, 100001, undefined, null, "x"]);
  if (rnd() < 0.5) e.base = pick([0, 300, -500, 100000, undefined]);
  if (rnd() < 0.3) e.color = pick(["#9a5a42", "#abc", "red", undefined]);
  if (rnd() < 0.5) e.cap = pick([true, false, "yes", undefined]);
  if (rnd() < 0.6) e.pots = pick([0, 1, 2, 3, 4, 5, -1, 1.5, undefined, null]);
  if (rnd() < 0.2) e.potColor = pick(["#b0643c", "zz", undefined]);
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.05) e.bogus = 1;
  return e;
}
const CHIMNEY_CASES = 1000;
let chimneyCases = 0;
let chimneyWithParts = 0;
for (let n = 0; n < CHIMNEY_CASES; n++) {
  chimneyCases++;
  if (await elementCase(`chimney ${n}`, chimneyElement())) chimneyWithParts++;
}
console.log(`chimneys ${chimneyCases} cases, with parts ${chimneyWithParts}`);
const CHIMNEY_TYPICAL: Record<string, unknown>[] = [{ kind: "chimney", at: [0, 0], size: [600, 450], base: 2400, top: 3600, pots: 2, cap: true, name: "Stack" }];
const chimneyTime = await timeBuild(CHIMNEY_TYPICAL, 2000);
console.log(`chimney timing, per element: TypeScript ${chimneyTime.ts.toFixed(2)} us, module ${chimneyTime.mod.toFixed(2)} us`);

// ---- surfaces, hedges and fences (build operations 609 to 611) ----------------------------------------------------
const SURFACE_KINDS = ["ground", "lawn", "planting", "water", "gravel", "path", "paving", "patio", "driveway", "decking"];
/** a path or an outline for a surface, a hedge or a fence: the list, or a random loop, or a bad value */
function pathOrOutline(): unknown {
  return rnd() < 0.7 ? pick(WALL_PATHS) : polygon(3 + Math.floor(rnd() * 9), between(-3000, 3000), between(-3000, 3000), between(200, 5000), rnd() < 0.2).map((p) => p.map(round3));
}
function surfaceElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: pick(SURFACE_KINDS) };
  if (rnd() < 0.5) e.outline = pathOrOutline();
  else e.path = pathOrOutline();
  if (rnd() < 0.5) e.width = pick([1000, 3000, 100, 99, 100000, 100001, undefined, "2000"]);
  if (rnd() < 0.4) e.top = pick([0, 5, -30, 100000, -100000, 100001, undefined, null]);
  if (rnd() < 0.4) e.thickness = pick([30, 200, 1, 0, 10000, 10001, undefined]);
  if (rnd() < 0.3) e.color = pick(["#6f9a3c", "#abc", "red", undefined]);
  if (rnd() < 0.5) e.edging = pick([true, false, undefined, null, { width: 100, height: 50, color: "#123" }, { width: 5000 }, { height: -1 }, { color: "#abcdef" }, "yes", 3, [1], {}]);
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.2) e.bogus = 1;
  return e;
}
const SURFACE_CASES = 1000;
let surfaceCases = 0;
let surfaceWithParts = 0;
for (let n = 0; n < SURFACE_CASES; n++) {
  surfaceCases++;
  if (await elementCase(`surface ${n}`, surfaceElement())) surfaceWithParts++;
}
console.log(`surfaces ${surfaceCases} cases, with parts ${surfaceWithParts}`);
const SURFACE_TYPICAL: Record<string, unknown>[] = [
  { kind: "lawn", outline: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]], edging: true },
  { kind: "patio", path: [[0, 0], [4000, 0], [4000, 3000]], width: 1200, edging: { width: 100, height: 80 } },
  { kind: "water", outline: [[0, 0], [3000, 0], [3000, 2000], [0, 2000]], top: 10 },
];
const surfaceTime = await timeBuild(SURFACE_TYPICAL, 500);
console.log(`surface timing, per element (three typical): TypeScript ${surfaceTime.ts.toFixed(2)} us, module ${surfaceTime.mod.toFixed(2)} us`);

function hedgeElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: "hedge", path: pathOrOutline() };
  if (rnd() < 0.5) e.width = pick([600, 50, 49, 10000, 10001, 300, undefined]);
  if (rnd() < 0.5) e.height = pick([1500, 50, 49, 20000, 20001, 800, undefined]);
  if (rnd() < 0.3) e.base = pick([0, 300, -500, undefined]);
  if (rnd() < 0.3) e.color = pick(["#3f6b2e", "zz", undefined]);
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.05) e.bogus = 1;
  return e;
}
const HEDGE_CASES = 800;
let hedgeCases = 0;
let hedgeWithParts = 0;
for (let n = 0; n < HEDGE_CASES; n++) {
  hedgeCases++;
  if (await elementCase(`hedge ${n}`, hedgeElement())) hedgeWithParts++;
}
console.log(`hedges ${hedgeCases} cases, with parts ${hedgeWithParts}`);
const HEDGE_TYPICAL: Record<string, unknown>[] = [{ kind: "hedge", path: [[0, 0], [5000, 0], [5000, 3000]], width: 600, height: 1500 }];
const hedgeTime = await timeBuild(HEDGE_TYPICAL, 2000);
console.log(`hedge timing, per element: TypeScript ${hedgeTime.ts.toFixed(2)} us, module ${hedgeTime.mod.toFixed(2)} us`);

function fenceElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: "fence", path: pathOrOutline() };
  if (rnd() < 0.6) e.style = pick(["panel", "picket", "post-and-rail", "close-board", "bogus", undefined, "PANEL"]);
  if (rnd() < 0.4) e.height = pick([1000, 1200, 1800, 300, 299, 5000, 5001, undefined]);
  if (rnd() < 0.4) e.postSpacing = pick([1800, 300, 299, 10000, 10001, 900, 2500, undefined]);
  if (rnd() < 0.3) e.base = pick([0, 300, -500, undefined]);
  if (rnd() < 0.3) e.color = pick(["#7d5f40", "#ecebe6", "zz", undefined]);
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.05) e.bogus = 1;
  return e;
}
const FENCE_CASES = 1000;
let fenceCases = 0;
let fenceWithParts = 0;
for (let n = 0; n < FENCE_CASES; n++) {
  fenceCases++;
  if (await elementCase(`fence ${n}`, fenceElement())) fenceWithParts++;
}
console.log(`fences ${fenceCases} cases, with parts ${fenceWithParts}`);
const FENCE_TYPICAL: Record<string, unknown>[] = [
  { kind: "fence", path: [[0, 0], [7000, 0], [7000, 4000], [0, 4000]], closed: true, style: "picket" },
  { kind: "fence", path: [[0, 0], [4000, 0]], style: "close-board", height: 1800 },
  { kind: "fence", path: [[0, 0], [3000, 0], [3000, 2000]], style: "post-and-rail" },
];
const fenceTime = await timeBuild(FENCE_TYPICAL, 500);
console.log(`fence timing, per element (three typical): TypeScript ${fenceTime.ts.toFixed(2)} us, module ${fenceTime.mod.toFixed(2)} us`);

// ---- trees and shrubs (build operations 612 and 613) --------------------------------------------------------------
function treeElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: pick(["tree", "tree", "Tree"]) };
  if (rnd() < 0.9) e.at = pick([[0, 0], [1200, -340.5], { x: -800, y: 900 }, [1e6, 0], "here", null, [1, 2, 3], [0.4, 0.6], [-7.5, 3.25]]);
  if (rnd() < 0.5) e.type = pick(["deciduous", "conifer", "fruit", "bogus", undefined, "FRUIT"]);
  if (rnd() < 0.5) e.height = pick([6000, 8000, 3500, 500, 499, 60000, 60001, undefined]);
  if (rnd() < 0.5) e.spread = pick([4000, 3500, 300, 299, 60000, undefined]);
  if (rnd() < 0.3) e.base = pick([0, 300, -500, undefined]);
  if (rnd() < 0.3) e.color = pick(["#4f7a3a", "#2f5a3a", "zz", undefined]);
  if (rnd() < 0.3) e.trunkColor = pick(["#6b4f3a", "#000", undefined]);
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.05) e.bogus = 1;
  return e;
}
const TREE_CASES = 1000;
let treeCases = 0;
let treeWithParts = 0;
for (let n = 0; n < TREE_CASES; n++) {
  treeCases++;
  if (await elementCase(`tree ${n}`, treeElement())) treeWithParts++;
}
console.log(`trees ${treeCases} cases, with parts ${treeWithParts}`);
const TREE_TYPICAL: Record<string, unknown>[] = [
  { kind: "tree", at: [3000, 2000], height: 6000, spread: 4000, name: "Oak" },
  { kind: "tree", at: [-1000, 500], type: "conifer", height: 8000 },
  { kind: "tree", at: [0, 0], type: "fruit", spread: 3000 },
];
const treeTime = await timeBuild(TREE_TYPICAL, 300);
console.log(`tree timing, per element (three typical): TypeScript ${treeTime.ts.toFixed(2)} us, module ${treeTime.mod.toFixed(2)} us`);

function shrubElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: pick(["shrub", "bush", "Shrub"]) };
  if (rnd() < 0.9) e.at = pick([[0, 0], [1200, -340.5], { x: -800, y: 900 }, [1e6, 0], "here", null, [0.4, 0.6]]);
  if (rnd() < 0.5) e.size = pick([1200, [1200, 960], 100, 99, 20000, 20001, [500, 400], [1000], undefined, "big", 0]);
  if (rnd() < 0.3) e.base = pick([0, 300, -500, undefined]);
  if (rnd() < 0.3) e.color = pick(["#557a3a", "zz", undefined]);
  if (rnd() < 0.2) e.name = pick(WALL_NAMES);
  if (rnd() < 0.05) e.bogus = 1;
  return e;
}
const SHRUB_CASES = 1000;
let shrubCases = 0;
let shrubWithParts = 0;
for (let n = 0; n < SHRUB_CASES; n++) {
  shrubCases++;
  if (await elementCase(`shrub ${n}`, shrubElement())) shrubWithParts++;
}
console.log(`shrubs ${shrubCases} cases, with parts ${shrubWithParts}`);
const SHRUB_TYPICAL: Record<string, unknown>[] = [{ kind: "shrub", at: [900, 400], size: [1500, 1100], base: 0 }, { kind: "bush", at: [-300, 200], size: 1200 }];
const shrubTime = await timeBuild(SHRUB_TYPICAL, 1000);
console.log(`shrub timing, per element (two typical): TypeScript ${shrubTime.ts.toFixed(2)} us, module ${shrubTime.mod.toFixed(2)} us`);

// ---- roofs: build operation 614 -------------------------------------------------------------------

const ROOF_OUTLINES: (() => unknown)[] = [
  () => [[0, 0], [6000, 0], [6000, 4000], [0, 4000]],
  () => {
    const w = between(3000, 9000);
    const d = between(2000, 7000);
    return [[0, 0], [w, 0], [w, d], [0, d]];
  },
  () => [[0, 0], [6000, 0], [6000, 2000], [3000, 2000], [3000, 5000], [0, 5000]],
  () => [[0, 0], [9000, 0], [9000, 2500], [5800, 2500], [5800, 6000], [3200, 6000], [3200, 2500], [0, 2500]],
  () => [[0, 0], [7000, 0], [7000, 5000], [5000, 5000], [5000, 2000], [2000, 2000], [2000, 5000], [0, 5000]],
  () => polygon(Math.floor(between(3, 9)), 4000, 3000, between(1500, 4000), false),
  () => polygon(Math.floor(between(4, 10)), 4000, 3000, between(1500, 4000), true),
  () => [[0, 0], [5000, 0], [2500, 4000]],
  () => [[0, 0], [0, 0], [1000, 0], [1000, 0]],
  () => [[0, 0], [1000, 0]],
  () => [[0, 0], [6000, 0], [6000, 4000], [0, 4000], [0, 4000]],
  () => {
    const a = between(-0.6, 0.6);
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [[0, 0], [6000 * c, 6000 * s], [6000 * c - 3000 * s, 6000 * s + 3000 * c], [-3000 * s, 3000 * c]];
  },
  () => [[0, 0], [6000, 0], [6000, 0]],
];
const oddOutline = (): number[][] => Array.from({ length: Math.floor(between(2, 8)) }, () => [Math.round(between(-2000, 9000)), Math.round(between(-2000, 8000))]);
const ROOF_STYLE_PICK: unknown[] = ["gable", "hip", "half-hip", "mono", "flat", "mansard", "gable", "hip", "mansard", "HIP", "bogus", null, 5];
const ROOF_MATERIAL_PICK: unknown[] = ["tile", "slate", "thatch", "metal", "felt", "tile", "thatch", "bogus", "THATCH", null, 3];
const RIDGE_PICK: unknown[] = ["long", "short", "long", "short", 0, 30, -45, 90, 135, 400, "LONG", "angle", null, true, [1]];

/** a dormer on a roof's eave slope: its place, size, style and window, sometimes wrong */
function roofDormer(): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  if (rnd() < 0.85) d.at = rnd() < 0.8 ? [Math.round(between(500, 5500)), Math.round(between(0, 900))] : pick(AT);
  if (rnd() < 0.6) d.width = pick([900, 1200, 600, 2500, 300, 5000, "wide", null]);
  if (rnd() < 0.6) d.height = pick([800, 600, 1100, 1500, 4000, 4500, 300]);
  if (rnd() < 0.5) d.style = pick(["gable", "flat", "eyebrow", "round", null]);
  if (rnd() < 0.3) d.windowStyle = pick(STYLES);
  if (rnd() < 0.3) d.windowColor = pick(COLOURS);
  if (rnd() < 0.3) d.color = pick(COLOURS);
  if (rnd() < 0.3) d.name = pick(WALL_NAMES);
  if (rnd() < 0.2) d.panes = pick(["2x2", [2, 1], "3x2", { cols: 2, rows: 2 }, [13, 1], "bogus"]);
  if (rnd() < 0.1) d.bogus = 1;
  return d;
}

/** a roof: an outline, a style and the fields a roof takes, each sometimes missing, wrong or out of range */
function roofElement(): Record<string, unknown> {
  const e: Record<string, unknown> = { kind: "roof" };
  const set = (key: string, p: number, value: () => unknown): void => {
    if (rnd() < p) e[key] = value();
  };
  set("outline", 0.97, () => (rnd() < 0.12 ? oddOutline() : pick(ROOF_OUTLINES)()));
  set("style", 0.9, () => pick(ROOF_STYLE_PICK));
  set("material", 0.5, () => pick(ROOF_MATERIAL_PICK));
  set("eaves", 0.5, () => pick([2500, 3000, 0, 2400.5, -300, 100000, -100001, "high", null]));
  set("pitch", 0.5, () => pick([40, 30, 25, 50, 60, 75, 5, 4, 76, 35, "steep", null]));
  set("thickness", 0.4, () => pick([200, 300, 400, 120, 20, 2001, "thick", null]));
  set("overhang", 0.4, () => pick([300, 0, 500, 400, -1, 6000, null]));
  set("verge", 0.4, () => pick([200, 50, 0, 5001, null]));
  set("color", 0.3, () => pick(COLOURS));
  set("gableWalls", 0.3, () => pick([true, false, true, "yes", null]));
  set("wallThickness", 0.4, () => pick([300, 250, 450, 20, 3001, null]));
  set("wallLine", 0.3, () => pick(["centre", "center", "outer", "bogus", "outer", null]));
  set("wallColor", 0.2, () => pick(COLOURS));
  set("ridge", 0.3, () => pick(RIDGE_PICK));
  set("parapet", 0.2, () => pick([0, 400, 800, -1, 5001, "x", null]));
  set("lowerPitch", 0.2, () => pick([70, 60, 80, 25, 90, 30, null]));
  set("lowerHeight", 0.2, () => pick([1800, 900, 3000, 100, 25000, null]));
  set("high", 0.15, () => pick([0, 1, 2, 3, 9, -1, 1.5, "x", null]));
  set("rises", 0.15, () => pick([90, 0, 45, 180, -90, 400, "north", null]));
  set("name", 0.2, () => pick(WALL_NAMES));
  set("group", 0.1, () => pick(["Roofs", undefined, 4]));
  set("category", 0.1, () => pick(["Roofs", undefined]));
  if (rnd() < 0.4) e.dormers = Array.from({ length: rnd() < 0.7 ? 1 : 2 }, () => roofDormer());
  if (rnd() < 0.03) e.dormers = "many";
  if (rnd() < 0.05) e.bogus = 1;
  return e;
}

const ROOF_CASES = 1600;
let roofCases = 0;
let roofWithParts = 0;
for (let n = 0; n < ROOF_CASES; n++) {
  roofCases++;
  if (await elementCase(`roof ${n}`, roofElement())) roofWithParts++;
}
// three typical roofs: a gable with its walls, a hip with two dormers, and a mansard: each must have parts
const ROOF_TYPICAL: Record<string, unknown>[] = [
  { kind: "roof", name: "House roof", outline: [[0, 0], [9000, 0], [9000, 6000], [0, 6000]], style: "gable", material: "tile", eaves: 5500, pitch: 40, overhang: 300, verge: 200, wallLine: "outer", wallThickness: 300 },
  {
    kind: "roof",
    name: "Hip roof",
    outline: [[0, 0], [8000, 0], [8000, 7000], [0, 7000]],
    style: "hip",
    material: "slate",
    pitch: 35,
    dormers: [{ at: [4000, 300], width: 900, height: 600, style: "gable", windowStyle: "sash" }],
  },
  { kind: "roof", name: "Mansard", outline: [[0, 0], [7000, 0], [7000, 4000], [0, 4000]], style: "mansard", material: "metal", eaves: 6000, lowerHeight: 1800, lowerPitch: 70, pitch: 25 },
];
for (const [i, t] of ROOF_TYPICAL.entries()) {
  roofCases++;
  if (await elementCase(`typical roof ${i}`, t)) roofWithParts++;
}
console.log(`roofs ${roofCases} cases, with parts ${roofWithParts}`);
// the roof is routed: operation 614 answers strictly (no fallback to TypeScript) for the hip roof with its dormer
{
  // the answer is the flat Float64Array (walls.rs, Em::flat): the fields read, then the events
  const routed = wasm.strict(614, ["element 1 (roof)", ROOF_TYPICAL[1], null]) as Float64Array;
  if (!(routed instanceof Float64Array) || routed.length < 2) {
    failures++;
    console.log("FAIL roof operation 614 did not answer");
  }
}
for (const [i, t] of ROOF_TYPICAL.entries()) {
  const tm = await timeBuild([t], 1000);
  console.log(`roof timing, ${["house gable", "hip with a dormer", "mansard"][i]}: TypeScript ${tm.ts.toFixed(2)} us, module ${tm.mod.toFixed(2)} us`);
}

for (const [m, n] of messages) console.log(`  ${n} x ${m}`);
console.log(`cases ${cases}, non-empty ${nonEmpty}, errors ${errors}, failures ${failures}`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
