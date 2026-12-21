// Checks radiusVertices (op 1464, vwx/rust/src/radius_polyline.rs) and filletArcs (op 233, vwx/rust/src/geometry.rs) against
// radiusVerticesTs and filletArcsTs (the TypeScript bodies), to the bit: made-up polylines of 0 to 12 vertices (and some of
// 40 to 200) with every kind (corner, bezier, cubic, arc, through), an unknown kind, closed and open, repeated points,
// points on a line, NaN and Infinity coordinates, radii of none, zero, a fit and too large, fillets that cannot fit, and
// the squares a closed polyline of fillets joins into one turn. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/radiusPolylineWasm.check.ts </dev/null
// (RADIUS_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { filletArcsTs } from "./geometry.ts";
import { radiusVertices, radiusVerticesTs } from "./radiusPolyline.ts";
import type { Pt, VertexKind } from "./types.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.RADIUS_ROUNDS ?? 20000);

type Vertex = { p: Pt; kind: VertexKind; radius?: number };
const KINDS: VertexKind[] = ["corner", "bezier", "cubic", "arc", "through"];
const rnd = rng(1464);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, 1, -1, 2.5, 10, 100, 0.1, -37.25, 1e-9, NaN, Infinity, -Infinity];
const RADII: (number | undefined)[] = [undefined, 0, 0, 3, 10, 25.5, 1000, -4, NaN];

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, withArcs: 0, returnedNull: 0, vertices: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

/** Calls the module strictly: a hand-over to the TypeScript counts as handed over, not as an answer. */
function strict(op: number, args: unknown[]): { value: unknown } | "handed" {
  try {
    return { value: wasm.strict(op, args) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return "handed";
    throw e;
  }
}

function randomPoints(n: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (i > 0 && r < 0.08) pts.push({ ...pts[i - 1] });
    else if (i > 1 && r < 0.2) {
      // on the line through the last two: a straight run, or a fillet's degenerate case
      const a = pts[i - 2];
      const b = pts[i - 1];
      const t = pick([0.5, 2, -1, 3]);
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    } else pts.push({ x: pick(COORDS) * (rnd() < 0.5 ? 1 : 7), y: rnd() < 0.8 ? pick(COORDS) : rnd() * 50 });
  }
  return pts;
}

function randomVertices(n: number): Vertex[] {
  const pts = randomPoints(n);
  return pts.map((p) => {
    const kind: VertexKind = rnd() < 0.05 ? ("nonsense" as VertexKind) : rnd() < 0.4 ? "arc" : pick(KINDS);
    const radius = pick(RADII);
    const v: Vertex = { p, kind };
    // an absent radius is left out, as the editor's vertices leave it out
    if (radius !== undefined || rnd() < 0.5) v.radius = radius ?? 0;
    return v;
  });
}

/** radiusVertices (op 1464) against radiusVerticesTs, and the routed filletArcs (op 233) against filletArcsTs. */
function same(label: string, vertices: Vertex[], closed: boolean): void {
  counts.vertices += vertices.length;
  let want: unknown;
  try {
    want = radiusVerticesTs(vertices, closed);
  } catch (e) {
    return fail(`${label}: the TypeScript threw (${(e as Error).message})`);
  }
  const got = strict(1464, [vertices, closed]);
  if (got === "handed") counts.handedOver++;
  else {
    counts.compared++;
    if (want === null) counts.returnedNull++;
    const d = differ(got.value, want);
    if (d) fail(`${label} (radiusVertices, op 1464): ${d}`);
  }
  let wantArcs: unknown;
  try {
    wantArcs = filletArcsTs(vertices, closed);
  } catch (e) {
    return fail(`${label}: filletArcsTs threw (${(e as Error).message})`);
  }
  const arcs = strict(233, [vertices, closed]);
  if (arcs !== "handed") {
    counts.compared++;
    const d = differ(arcs.value, wantArcs);
    if (d) fail(`${label} (filletArcs, op 233): ${d}`);
  }
  const routed = radiusVertices(vertices, closed);
  const d2 = differ(routed, want);
  if (d2) fail(`${label} (routed radiusVertices): ${d2}`);
  if (Array.isArray(wantArcs) && wantArcs.some(Boolean)) counts.withArcs++;
}

for (let i = 0; i < ROUNDS; i++) {
  const n = rnd() < 0.05 ? 40 + Math.floor(rnd() * 160) : Math.floor(rnd() * 13);
  same(`polyline ${i} (${n} vertices, closed ${rnd() < 0.5})`, randomVertices(n), false);
}

// the same polylines closed, and fillets all round a square (its four arcs join into one turn each side), a square of
// fillets with a radius, a fillet run that leaves a straight edge between two, and an open polyline's ends
for (let i = 0; i < ROUNDS / 4; i++) {
  const n = 3 + Math.floor(rnd() * 9);
  const vs = randomVertices(n);
  same(`closed polyline ${i} (${n} vertices)`, vs, true);
}
const SQUARE: Pt[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];
const arcSquare = (radius?: number): Vertex[] => SQUARE.map((p) => ({ p, kind: "arc", ...(radius === undefined ? {} : { radius }) }));
same("square, fillets", arcSquare(), true);
same("square, fillets with radius 20", arcSquare(20), true);
same("square, fillets with radius 500", arcSquare(500), true);
same("square, fillets open", arcSquare(), false);
same("square, bezier", SQUARE.map((p, i) => ({ p, kind: i % 2 ? "corner" : "bezier" }) as Vertex), true);
same("square, arcs and corners", SQUARE.map((p, i) => ({ p, kind: i % 2 ? "arc" : "corner" }) as Vertex), true);
same("square, arcs and through", SQUARE.map((p, i) => ({ p, kind: i % 2 ? "arc" : "through" }) as Vertex), true);
same("octagon of arcs", Array.from({ length: 8 }, (_, i) => ({ p: { x: Math.cos(i) * 100, y: Math.sin(i) * 100 }, kind: "arc" as VertexKind })), true);
same("no vertices", [], false);
same("one arc", [{ p: { x: 1, y: 2 }, kind: "arc" }], false);
same("two arcs", [{ p: { x: 1, y: 2 }, kind: "arc" }, { p: { x: 5, y: 9 }, kind: "arc" }], true);
same("no arcs drawn", SQUARE.map((p) => ({ p, kind: "corner" }) as Vertex), true);

// the time of both sides, warm, on a typical polyline of fillets and a long one
const time = (f: () => unknown): number => {
  for (let i = 0; i < 300; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < 20000; i++) f();
  return ((performance.now() - t0) * 1000) / 20000;
};
for (const n of [4, 12, 100]) {
  const vs: Vertex[] = Array.from({ length: n }, (_, i) => ({
    p: { x: Math.cos(i) * 100 + i, y: Math.sin(i * 1.3) * 80 },
    kind: i % 3 === 0 ? "arc" : i % 3 === 1 ? "bezier" : "corner",
  }));
  const ts = time(() => radiusVerticesTs(vs, true));
  const mod = time(() => radiusVertices(vs, true));
  console.log(`  radiusVertices, ${n} vertices, closed (us a call, warm): ${ts.toFixed(2)} TS / ${mod.toFixed(2)} routed`);
}

for (const s of shown) console.log(`FAIL ${s}`);
console.log(
  `radiusPolylineWasm: compared ${counts.compared} answers with the module (${counts.vertices} vertices, ${counts.withArcs} with arcs, ${counts.returnedNull} null), ${counts.handedOver} handed over`,
);
console.log(failures ? `radiusPolylineWasm: ${failures} failures` : "radiusPolylineWasm: all match");
if (failures) process.exit(1);
