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
import { partShapeTs } from "./build.ts";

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

for (const [m, n] of messages) console.log(`  ${n} x ${m}`);
console.log(`cases ${cases}, non-empty ${nonEmpty}, errors ${errors}, failures ${failures}`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
