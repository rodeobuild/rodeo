// Checks Trim, Split and nearest-point on a polyline whose segment is an arc (a through vertex): the arc is an exact
// piece, so a line crossing it meets it on the circle (not on the chord of its samples), and a cut keeps the arc as an
// arc (a through vertex on the circle), while a straight polyline keeps its plain form. Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/geom/src/cuttingChainArcs.check.ts </dev/null

import { openVwx, polylineOutline, type Pt, type Shape } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { cutPieces, distanceToPath, intersections, nearestParam, pathOf, pointAt } from "./cutting.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
const d = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

// a semicircle of radius 50 centred on the origin: from (-50, 0) through (0, 50) to (50, 0)
const vs = [{ p: { x: -50, y: 0 }, kind: "corner", radius: 0 }, { p: { x: 0, y: 50 }, kind: "through", radius: 0 }, { p: { x: 50, y: 0 }, kind: "corner", radius: 0 }] as const;
const samples = polylineOutline(vs.map((v) => v.p), vs.map((v) => v.kind) as any, false);
const arcShape = { kind: "polyline", points: samples, closed: false, bbox: null, vertices: vs.map((v) => ({ ...v })) } as unknown as Shape;
const arc = pathOf(arcShape)!;
const line: Shape = { kind: "line", points: [{ x: -100, y: 40 }, { x: 100, y: 40 }], closed: false, bbox: null } as Shape;
const cross = pathOf(line)!;

// a line at y = 40 meets the circle of radius 50 at x = +-30 exactly
const hits = intersections(arc, [cross]);
check(hits.length === 2, `the line meets the arc twice (got ${hits.length})`);
for (const t of hits) {
  const p = pointAt(arc, t);
  check(Math.abs(Math.hypot(p.x, p.y) - 50) < 1e-6, "a contact is on the circle of the arc (not on its chord)");
  check(Math.abs(Math.abs(p.x) - 30) < 1e-6 && Math.abs(p.y - 40) < 1e-6, `a contact is at (+-30, 40), got (${p.x.toFixed(6)}, ${p.y.toFixed(6)})`);
}

// cutting the arc between the two contacts keeps it an arc: its middle is a through vertex on the circle
if (hits.length === 2) {
  const [a, b] = hits[0]! < hits[1]! ? [hits[0]!, hits[1]!] : [hits[1]!, hits[0]!];
  const cut = cutPieces(arc, a, b);
  check(cut.length === 1 && cut[0]!.kind === "polyline", "the middle piece is one polyline");
  const piece = cut[0];
  if (piece && piece.kind === "polyline") {
    check(piece.vertices?.join() === "corner,through,corner", `the cut piece is one arc: a through vertex between its ends (${piece.vertices?.join()})`);
    const first = piece.points[0]!;
    const last = piece.points[piece.points.length - 1]!;
    check(d(first, { x: -30, y: 40 }) < 1e-6 && d(last, { x: 30, y: 40 }) < 1e-6, "the cut piece runs between the two contacts");
    piece.points.forEach((p, i) => {
      if (piece.vertices?.[i] === "through") check(Math.abs(Math.hypot(p.x, p.y) - 50) < 1e-6, "the through vertex lies on the circle");
    });
  }
}

// a rounded corner between two straight sides: cut in the first side and past the corner, it is a side, one arc and a side
{
  const session = openVwx(blankDrawing("mm"), "corner.vwx");
  const layer = session.doc.layers().find((l) => l.kind === "design")!.id;
  session.addObject(layer, { kind: "polyline", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], closed: false, vertices: ["corner", "arc", "corner"], radii: [0, 20, 0] });
  const path = pathOf(session.doc.objects(layer).find((o) => o.shape?.kind === "polyline")!.shape!)!;
  const cut = cutPieces(path, nearestParam(path, { x: 40, y: 0 }), nearestParam(path, { x: 100, y: 60 }));
  const piece = cut[0];
  check(cut.length === 1 && piece?.kind === "polyline" && piece.vertices?.join() === "corner,corner,through,corner,corner", `a cut round a rounded corner is a side, one arc and a side (${piece?.kind === "polyline" ? piece.vertices?.join() : "none"})`);
  if (piece?.kind === "polyline" && piece.points.length === 5) {
    const mid = piece.points[2]!;
    check(Math.abs(Math.hypot(mid.x - 80, mid.y - 20) - 20) < 1e-6, "its arc is the corner's own circle");
    check(d(piece.points[1]!, { x: 80, y: 0 }) < 1e-6 && d(piece.points[3]!, { x: 100, y: 20 }) < 1e-6, "and starts and ends where the corner's arc does");
  }
}

// the nearest point of the arc to (0, 60) is its top, (0, 50), exactly
const near = pointAt(arc, nearestParam(arc, { x: 0, y: 60 }));
check(d(near, { x: 0, y: 50 }) < 1e-6, `the nearest point to (0, 60) is the top of the arc (got ${near.x.toFixed(6)}, ${near.y.toFixed(6)})`);
check(Math.abs(distanceToPath(arc, { x: 0, y: 60 }) - 10) < 1e-6, "its distance from (0, 60) is 10");

// a straight polyline keeps its plain output (no vertices), and its crossings are unchanged
const straight = { kind: "polyline", points: [{ x: -50, y: 0 }, { x: 0, y: 50 }, { x: 50, y: 0 }], closed: false, bbox: null } as unknown as Shape;
const sp = pathOf(straight)!;
const sCut = cutPieces(sp, 0.5, 1.5);
check(sCut.length === 1 && sCut[0]!.kind === "polyline" && sCut[0]!.vertices === undefined, "a straight polyline's cut has no vertices");

console.log(failures ? `${failures} failures` : "all checks passed");
process.exit(failures ? 1 : 0);
