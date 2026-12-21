// Checks geometry.rs's polyline_outline_flat (op 236) and the routed polylineOutline in geometry.ts against
// polylineOutlineTs (the TypeScript body), to the bit: made-up polylines of 0 to 12 vertices (and some of 40 to 200)
// with every kind (corner, bezier, cubic, arc, through), kinds missing, short or unknown, closed and open, points on
// a line, repeated points, a point of NaN or Infinity, and fillets that cannot fit. The outline's points are compared
// as numbers. Run from web/: node --expose-gc --import tsx packages/vwx/src/polylineOutlineWasm.check.ts </dev/null
// (OUTLINE_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { polylineOutline, polylineOutlineTs } from "./geometry.ts";
import type { Pt, VertexKind } from "./types.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.OUTLINE_ROUNDS ?? 20000);

const VERTEX_CODE: Record<VertexKind, number> = { corner: 0, bezier: 1, cubic: 2, arc: 3, through: 4 };
const KINDS: VertexKind[] = ["corner", "bezier", "cubic", "arc", "through"];
const rnd = rng(236);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, 1, -1, 2.5, 10, 100, 0.1, -37.25, 1e-9, NaN, Infinity, -Infinity];

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, withFillets: 0, outlinePoints: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

const flatOf = (pts: readonly Pt[]): number[] => {
  const out: number[] = [];
  for (const p of pts) out.push(p.x, p.y);
  return out;
};

/** The module's op 236 against polylineOutlineTs, and the routed polylineOutline against it too. */
function same(label: string, points: Pt[], kinds: VertexKind[] | undefined, closed: boolean): void {
  let want: Pt[];
  try {
    want = polylineOutlineTs(points, kinds, closed);
  } catch (e) {
    return fail(`${label}: the TypeScript threw (${(e as Error).message})`);
  }
  const n = points.length;
  const xy = new Float64Array(2 * n);
  const codes = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xy[2 * i] = points[i].x;
    xy[2 * i + 1] = points[i].y;
    codes[i] = VERTEX_CODE[kinds?.[i] ?? "corner"] ?? -1;
  }
  let got: unknown;
  try {
    got = wasm.strict(236, [xy, codes, closed]);
  } catch (e) {
    return fail(`${label}: the module threw (${(e as Error).message})`);
  }
  counts.compared++;
  counts.outlinePoints += want.length;
  const d = differ(Array.from(got as Float64Array), flatOf(want));
  if (d) fail(`${label} (op 236): ${d}`);
  const routed = polylineOutline(points, kinds, closed);
  const d2 = differ(flatOf(routed), flatOf(want));
  if (d2) fail(`${label} (routed): ${d2}`);
}

// the points as Pt objects, with the coordinates the list gives
function randomPoints(n: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (i > 0 && r < 0.08) pts.push({ ...pts[i - 1] });
    else if (i > 1 && r < 0.2) {
      // on the line through the last two: a straight run, or the fillet's degenerate case
      const a = pts[i - 2];
      const b = pts[i - 1];
      const t = pick([0.5, 2, -1, 3]);
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    } else pts.push({ x: pick(COORDS) * (rnd() < 0.5 ? 1 : 7), y: rnd() < 0.8 ? pick(COORDS) : rnd() * 50 });
  }
  return pts;
}

function randomKinds(n: number): VertexKind[] | undefined {
  const r = rnd();
  if (r < 0.1) return undefined;
  if (r < 0.2) return [];
  const ks: VertexKind[] = [];
  for (let i = 0; i < n + (rnd() < 0.1 ? -1 : 0); i++) ks.push(rnd() < 0.1 ? ("nonsense" as VertexKind) : rnd() < 0.3 ? "corner" : pick(KINDS));
  return ks;
}

for (let i = 0; i < ROUNDS; i++) {
  const n = rnd() < 0.05 ? 40 + Math.floor(rnd() * 160) : Math.floor(rnd() * 13);
  const points = randomPoints(n);
  const kinds = randomKinds(n);
  const closed = rnd() < 0.5;
  if (kinds?.includes("arc")) counts.withFillets++;
  same(`polyline ${i} (${n} points, closed ${closed})`, points, kinds, closed);
}

// a square with a fillet at each corner, and a cubic run with no stored controls (the solve), sampled
const SQUARE: Pt[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];
same("square, fillets", SQUARE, ["arc", "arc", "arc", "arc"], true);
same("square, bezier", SQUARE, ["bezier", "corner", "bezier", "corner"], true);
same("open cubic run", SQUARE, ["cubic", "cubic", "cubic", "through"], false);

// the time of both sides, warm, on a typical pointer-move polygon and a long one
const time = (f: () => unknown): number => {
  for (let i = 0; i < 300; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < 20000; i++) f();
  return ((performance.now() - t0) * 1000) / 20000;
};
for (const n of [4, 12, 100]) {
  const pts = Array.from({ length: n }, (_, i) => ({ x: Math.cos(i) * 100 + i, y: Math.sin(i * 1.3) * 80 }));
  const kinds: VertexKind[] = pts.map((_, i) => (i % 3 === 0 ? "arc" : i % 3 === 1 ? "bezier" : "corner"));
  const ts = time(() => polylineOutlineTs(pts, kinds, true));
  const mod = time(() => polylineOutline(pts, kinds, true));
  console.log(`  polylineOutline, ${n} vertices, closed (us a call, warm): ${ts.toFixed(2)} TS / ${mod.toFixed(2)} routed`);
}

for (const s of shown) console.log(`FAIL ${s}`);
console.log(`polylineOutlineWasm: compared ${counts.compared} with the module (${counts.outlinePoints} outline points, ${counts.withFillets} polylines with fillets), ${counts.handedOver} handed over`);
console.log(failures ? `polylineOutlineWasm: ${failures} failures` : "polylineOutlineWasm: all match");
if (failures) process.exit(1);
