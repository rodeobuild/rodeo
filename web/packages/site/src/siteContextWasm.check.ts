// Checks site.wasm's Site Context ground (module 52: op 5201, the faces of a batch of an import's features laid on the site
// model's surface, ../rust/src/site_context.rs, and op 5202, keyhole) against the TypeScript they replace, to the bit.
// The reference is groundOf and groundFaces (ground3d.ts), one ground closure for the whole run, so the last height it
// keeps off the surface carries from one feature to the next, as the writer's does. Made-up surfaces (random clouds and
// grids with ties, from 3 to 160 points, some with a border), made-up features (polygons with holes, closed and open
// lines, bands, circles and labels that lay nothing, collinear and repeated corners, lifts from 0 to 400 mm, strips of
// every width, features that reach past the surface's box so the ground is off the surface), in batches of random sizes
// with the last height carried between them. Each batch is answered by the module (wasm.strict does not hand it back) and
// compared with the reference face by face. GroundLayer (the writer's path, routed) is compared the same way. keyhole
// (op 5202) is compared with keyholeTs on squares, stars and random outlines with holes (inside, crossing, outside,
// repeated corners). Degenerate inputs are compared too. Times the reference and the module for 400 features on a
// 200 by 200 surface of 2,000 points. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/siteContextWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { boxOf, flatPts2, flatPts3, heightLookup, surfaceOfTs, type Pt3, type Surface } from "./siteModelShapes.ts";
import { groundOf, groundFaces, GroundLayer, LIFT, type GroundItem, type Ground } from "./ground3d.ts";
import { keyhole, keyholeTs } from "./shapes.ts";
import type { SiteGeom } from "./model.ts";

let failures = 0;
let cases = 0;
let faceCount = 0;
let outlineCount = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rand = prng(20261221);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];

/** The first place two lists differ, as Object.is sees them, or null when they agree to the bit. */
function diffNums(got: ArrayLike<number>, want: readonly number[]): string | null {
  if (got.length !== want.length) return `length ${got.length} against ${want.length}`;
  for (let i = 0; i < want.length; i++) if (!Object.is(got[i], want[i])) return `number ${i}: ${got[i]} against ${want[i]}`;
  return null;
}

/** A made-up surface: random points, or a grid with ties, triangulated by the TypeScript. */
function surfaceOf(kind: number, n: number, U: number): Surface | null {
  const raw: Pt3[] = [];
  if (kind === 0) {
    for (let i = 0; i < n; i++) raw.push([between(0, U), between(0, U), between(-5, 50)]);
  } else {
    const side = Math.max(2, Math.round(Math.sqrt(n)));
    for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) raw.push([(U * i) / (side - 1), (U * j) / (side - 1), Math.round(between(0, 6)) * 0.5]);
  }
  return surfaceOfTs(raw);
}

/** The writer's box: the box of the terrain's points. */
function boxOfPoints(points: readonly Pt3[]): { x0: number; y0: number; x1: number; y1: number } {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** A made-up ring around (cx, cy): star, square or random, with an occasional repeated or collinear corner. */
function ringAt(cx: number, cy: number, radius: number): Pt[] {
  const sides = 3 + Math.floor(rand() * 7);
  const star = rand() < 0.3;
  const ring: Pt[] = [];
  for (let s = 0; s < sides; s++) {
    const a = (2 * Math.PI * s) / sides + between(-0.15, 0.15);
    const r = star && s % 2 ? radius * 0.4 : radius * between(0.6, 1);
    ring.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  if (rand() < 0.15 && ring.length) ring.push({ ...ring[0] });
  if (rand() < 0.1) ring.splice(1, 0, { x: (ring[0].x + ring[1 % ring.length].x) / 2, y: (ring[0].y + ring[1 % ring.length].y) / 2 });
  return rand() < 0.5 ? ring : [...ring].reverse();
}

/** A made-up feature: its geometry, how it lies on the ground, its lift, and whether it lays anything. */
function featureOf(box: { x0: number; y0: number; x1: number; y1: number }, U: number): { item: GroundItem; laid: boolean } {
  const cx = between(box.x0 - 0.1 * U, box.x1 + 0.1 * U);
  const cy = between(box.y0 - 0.1 * U, box.y1 + 0.1 * U);
  const lift = pick([0, 30, 150, 200, 300, 350, 400, between(0, 500)]);
  const k = rand();
  if (k < 0.3) {
    const holes: Pt[][] = [];
    for (let h = 0; h < Math.floor(rand() * 3); h++) holes.push(ringAt(cx + between(-U / 3, U / 3), cy + between(-U / 3, U / 3), U / (4 + rand() * 6)));
    const geom: SiteGeom = { kind: "polygon", points: ringAt(cx, cy, U / 2 * between(0.3, 1.1)), holes };
    return { item: { geom, shape: { kind: "area" }, lift }, laid: true };
  }
  if (k < 0.4) {
    const geom: SiteGeom = { kind: "polyline", points: ringAt(cx, cy, U / 2 * between(0.3, 1.1)), closed: true };
    return { item: { geom, shape: { kind: "area" }, lift }, laid: true };
  }
  if (k < 0.55) {
    const pts: Pt[] = [];
    const n = 2 + Math.floor(rand() * 7);
    for (let i = 0; i < n; i++) pts.push({ x: cx + between(-U / 2, U / 2), y: cy + between(-U / 2, U / 2) });
    if (rand() < 0.2) pts.push({ ...pts[0] });
    const geom: SiteGeom = { kind: "polyline", points: pts };
    return { item: { geom, shape: { kind: "strip", width: pick([0, 1, 500, 2000, 7000, between(0, U / 4)]) }, lift }, laid: true };
  }
  if (k < 0.75) {
    const pts: Pt[] = [];
    const n = 2 + Math.floor(rand() * 6);
    for (let i = 0; i < n; i++) pts.push({ x: cx + between(-U / 2, U / 2), y: cy + between(-U / 2, U / 2) });
    const geom: SiteGeom = { kind: "band", points: pts, half: between(0, U / 6), centre: rand() < 0.5 };
    return { item: { geom, shape: { kind: "strip", width: between(0, U / 3) }, lift }, laid: true };
  }
  if (k < 0.85) {
    const geom: SiteGeom = { kind: "circle", at: { x: cx, y: cy }, radius: U / 5 };
    return { item: { geom, shape: { kind: "area" }, lift }, laid: false };
  }
  const geom: SiteGeom = { kind: "label", at: { x: cx, y: cy }, text: "x" };
  return { item: { geom, shape: { kind: "area" }, lift }, laid: false };
}

/** The module's input for an item the module lays: [kind, lift, width, outline, holes], as ground3d's GroundLayer builds it. */
function encode(item: GroundItem): unknown[] {
  if (item.shape.kind === "area") {
    const g = item.geom as Extract<SiteGeom, { kind: "polygon" | "polyline" }>;
    const holes = g.kind === "polygon" ? (g.holes ?? []) : [];
    return [0, item.lift, 0, flatPts2(g.points), holes.map((h) => flatPts2(h))];
  }
  const g = item.geom as Extract<SiteGeom, { kind: "band" | "polyline" }>;
  return [1, item.lift, item.shape.width, flatPts2(g.points), []];
}

const SIZES = [3, 4, 9, 16, 30, 60, 160];
let batches = 0;
let routedBatches = 0;
for (let round = 0; round < 260; round++) {
  const kind = round % 2;
  const U = [1, 5, 40, 250, 600][round % 5];
  const n = pick(SIZES);
  const surface = surfaceOf(kind, n, U);
  if (!surface || surface.triangles.length === 0) continue;
  const box = boxOfPoints(surface.points);
  const surfaceBox = boxOf(surface);
  check(Math.abs(surfaceBox.x0 - box.x0) < 1e-9 && Math.abs(surfaceBox.x1 - box.x1) < 1e-9, `round ${round}: the writer's box is the surface's`);
  const fp = flatPts3(surface.points);

  // one ground closure over the whole run: the reference the module's batches must match, feature for feature
  const reference: Ground = groundOf(heightLookup(surface), box);
  const features = Array.from({ length: 30 + Math.floor(rand() * 40) }, () => featureOf(box, U));
  // the module's chain: a batch at a time, the last height carried in and out
  let last = 0;
  let at = 0;
  const layer = new GroundLayer(surface, box);
  while (at < features.length) {
    const size = 1 + Math.floor(rand() * 12);
    const batch = features.slice(at, at + size);
    at += size;
    const want = batch.map((f) => groundFaces(f.item.geom, f.item.shape, reference, f.item.lift));
    // the module, direct: the features it lays, in order
    const laidItems = batch.filter((f) => f.laid).map((f) => f.item);
    if (laidItems.length) {
      const out = wasm.strict(5201, [fp, surface.triangles, Float64Array.of(box.x0, box.y0, box.x1, box.y1), last, laidItems.map(encode)]) as [Float64Array[], number];
      cases++;
      batches++;
      let j = 0;
      batch.forEach((f, i) => {
        if (!f.laid) {
          check(want[i].length === 0, `round ${round}: a feature that lays nothing has no faces`);
          return;
        }
        const d = diffNums(out[0][j], want[i].flat());
        check(d === null, `round ${round} feature ${at - batch.length + i} faces: ${d}`);
        faceCount += want[i].length;
        j++;
      });
      last = out[1];
    } else {
      batch.forEach((_f, i) => check(want[i].length === 0, `round ${round}: no laid feature, no faces`));
    }
    // the writer's path, routed: GroundLayer answers the same batch
    const got = layer.facesOf(batch.map((f) => f.item));
    routedBatches++;
    batch.forEach((_f, i) => {
      const d = diffNums(got[i].flat(), want[i].flat());
      check(d === null, `round ${round} feature ${at - batch.length + i} routed: ${d}`);
    });
  }

  // keyhole: squares, stars and random outlines with holes inside, crossing or outside; repeated corners
  for (let k = 0; k < 4; k++) {
    const outer = ringAt(between(box.x0, box.x1), between(box.y0, box.y1), U * between(0.2, 1));
    const holes: Pt[][] = [];
    for (let h = 0; h < Math.floor(rand() * 4); h++) holes.push(ringAt(between(box.x0, box.x1), between(box.y0, box.y1), U * between(0.02, 0.4)));
    const want = keyholeTs(outer, holes).flatMap((p) => [p.x, p.y]);
    const got = wasm.strict(5202, [flatPts2(outer), holes.map((h) => flatPts2(h))]) as Float64Array;
    cases++;
    outlineCount++;
    const d = diffNums(got, want);
    check(d === null, `keyhole round ${round} outline ${k}: ${d}`);
    check(diffNums(keyhole(outer, holes).flatMap((p) => [p.x, p.y]), want) === null, `keyhole routed round ${round} outline ${k}`);
  }
}

// degenerate inputs
const tri: Pt3[] = [[0, 0, 0], [10, 0, 1], [0, 10, 2]];
const triSurface = surfaceOfTs(tri) as Surface;
const triBox = boxOfPoints(triSurface.points);
const square = (x: number, y: number, s: number): Pt[] => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
];
const degenerate: [string, () => void][] = [
  ["keyhole with no outline", () => {
    const got = wasm.strict(5202, [flatPts2([]), []]) as Float64Array;
    check(got.length === 0, "an empty outline gives no ring");
  }],
  ["keyhole with a hole past the outline", () => {
    const outer = square(0, 0, 100);
    const holes = [square(300, 300, 20)];
    const want = keyholeTs(outer, holes).flatMap((p) => [p.x, p.y]);
    const got = wasm.strict(5202, [flatPts2(outer), holes.map((h) => flatPts2(h))]) as Float64Array;
    check(diffNums(got, want) === null, "a hole past the outline");
  }],
  ["keyhole with a two-corner hole and a repeated corner", () => {
    const outer = [...square(0, 0, 100), { x: 0, y: 0 }];
    const holes = [[{ x: 20, y: 20 }, { x: 40, y: 20 }], square(50, 50, 10)];
    const want = keyholeTs(outer, holes).flatMap((p) => [p.x, p.y]);
    const got = wasm.strict(5202, [flatPts2(outer), holes.map((h) => flatPts2(h))]) as Float64Array;
    check(diffNums(got, want) === null, "a hole of two corners is left out");
  }],
  ["ground faces on a triangle with a feature off its edge", () => {
    const far: GroundItem = { geom: { kind: "polygon", points: square(-5000, -5000, 100) }, shape: { kind: "area" }, lift: LIFT.water ?? 150 };
    const near: GroundItem = { geom: { kind: "polyline", points: [{ x: 1, y: 1 }, { x: 4, y: 2 }] }, shape: { kind: "strip", width: 2 }, lift: 150 };
    const ref = groundOf(heightLookup(triSurface), triBox);
    const want = [far, near].map((f) => groundFaces(f.geom, f.shape, ref, f.lift));
    const got = new GroundLayer(triSurface, triBox).facesOf([far, near]);
    check(diffNums(got.flat().flat(), want.flat().flat()) === null, "off the edge, the ground's last height is carried");
    const direct = wasm.strict(5201, [flatPts3(triSurface.points), triSurface.triangles, Float64Array.of(triBox.x0, triBox.y0, triBox.x1, triBox.y1), 0, [encode(near)]]) as [Float64Array[], number];
    check(diffNums(direct[0][0], want[1].flat()) === null, "a strip on the triangle, direct");
  }],
  ["faces with no surface are flat at 0", () => {
    const item: GroundItem = { geom: { kind: "polygon", points: square(0, 0, 50) }, shape: { kind: "area" }, lift: 100 };
    const got = new GroundLayer(null, null).facesOf([item]);
    const want = groundFaces(item.geom, item.shape, groundOf(null, null), item.lift);
    check(diffNums(got[0].flat(), want.flat()) === null, "no surface, faces at the lift");
  }],
];
for (const [name, run] of degenerate) {
  cases++;
  try {
    run();
  } catch (e) {
    check(false, `${name} threw: ${String(e)}`);
  }
}

// timing: a 200 by 200 surface (a grid of points, then a random cloud of 2,000), 400 features in batches of 20
function timed(label: string, fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let k = 0; k < reps; k++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${best.toFixed(3)} ms`);
  return best;
}
const big: Pt3[] = [];
for (let i = 0; i < 2000; i++) big.push([between(0, 200), between(0, 200), 10 * Math.sin(i * 0.37) + between(0, 2)]);
const bigSurface = surfaceOfTs(big) as Surface;
const bigBox = boxOfPoints(bigSurface.points);
const bigFp = flatPts3(bigSurface.points);
const bigFeatures = Array.from({ length: 400 }, () => featureOf(bigBox, 200));
const tsBig = timed("ground faces, 400 features, TypeScript", () => {
  const ref = groundOf(heightLookup(bigSurface), bigBox);
  for (const f of bigFeatures) groundFaces(f.item.geom, f.item.shape, ref, f.item.lift);
}, 3);
const modBig = timed("ground faces, 400 features, module (20 a batch)", () => {
  let last = 0;
  for (let i = 0; i < bigFeatures.length; i += 20) {
    const laid = bigFeatures.slice(i, i + 20).filter((f) => f.laid).map((f) => f.item);
    if (!laid.length) continue;
    const out = wasm.strict(5201, [bigFp, bigSurface.triangles, Float64Array.of(bigBox.x0, bigBox.y0, bigBox.x1, bigBox.y1), last, laid.map(encode)]) as [Float64Array[], number];
    last = out[1];
  }
}, 3);
console.log(`times: ground faces ${(tsBig / modBig).toFixed(2)}x (TypeScript over module)`);

console.log(
  failures === 0
    ? `all checks passed (${cases} cases: ${batches} module batches, ${routedBatches} routed batches, ${faceCount} faces, ${outlineCount} keyhole outlines)`
    : `${failures} FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
