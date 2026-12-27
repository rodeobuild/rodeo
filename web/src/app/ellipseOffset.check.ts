// The Offset tool's ellipses: every point of the drawn copy lies the set distance from the ellipse, inwards and outwards, on
// whole ellipses and arcs of them, and a deep inward copy keeps the lens that doesn't fold over.
// Run from web/:  node_modules/.bin/tsx src/app/ellipseOffset.check.ts

import assert from "node:assert/strict";
import { polylineOutline, type NewShape, type Pt } from "@rodeo.build/vwx";
import { distanceToEllipse, ellipseOffset, type EllipseArc } from "./ellipseOffset.ts";

const ellipse = (rx: number, ry: number, startAngle = 0, sweepAngle = 360): EllipseArc => ({ center: { x: 7000, y: -3000 }, rx, ry, startAngle, sweepAngle });
type Poly = Extract<NewShape, { kind: "polyline" }>;
const poly = (e: EllipseArc, d: number): Poly => {
  const out = ellipseOffset(e, d);
  assert.ok(out && out.kind === "polyline", `${e.rx} x ${e.ry} by ${d} gives a polyline`);
  return out;
};
const outline = (s: Poly): Pt[] => polylineOutline(s.points, s.vertices, s.closed);
const area = (pts: readonly Pt[]): number => pts.reduce((sum, p, i) => sum + p.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * p.y, 0) / 2;

/** Every drawn point is `d` from the ellipse, to a hundred-thousandth of its size and what measuring it loses. */
function lies(e: EllipseArc, d: number, what: string): Poly {
  const s = poly(e, d);
  const whole = { ...e, startAngle: 0, sweepAngle: 360 };
  const worst = Math.max(...outline(s).map((p) => Math.abs(distanceToEllipse(whole, p) - Math.abs(d))));
  assert.ok(worst < Math.max(e.rx, e.ry) * 1.2e-5, `${what}: off by ${worst} mm`);
  return s;
}

for (const [rx, ry] of [[1000, 500], [500, 1000], [1000, 990], [5000, 200], [3, 2]] as const) {
  const e = ellipse(rx, ry);
  const tight = Math.min(rx, ry) ** 2 / Math.max(rx, ry);
  for (const d of [Math.min(rx, ry) * 0.4, Math.max(rx, ry) * 2, -tight * 0.5, -tight]) {
    const s = lies(e, d, `${rx} x ${ry} by ${d}`);
    assert.ok(s.closed && s.points.length <= 260, `${rx} x ${ry} by ${d}: ${s.points.length} points`);
    assert.ok(area(outline(s)) > 0 && (d > 0) === (area(outline(s)) > Math.PI * rx * ry), `${rx} x ${ry} by ${d} lies on the side asked for`);
  }
  // past the tightest bend: the lens, whose points still all lie that far away and none nearer
  const deep = -(tight + (Math.min(rx, ry) - tight) * 0.5);
  if (tight < Math.min(rx, ry) * 0.98) {
    const s = lies(e, deep, `${rx} x ${ry} by ${deep}, folded`);
    const pts = outline(s);
    const wide = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));
    const tall = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y));
    assert.ok(rx > ry === wide > tall, "the lens is as long as the ellipse is");
    assert.ok(Math.abs((rx > ry ? tall : wide) - 2 * (Math.min(rx, ry) + deep)) < Math.max(rx, ry) * 1e-4, "and as wide as its middle leaves");
  }
  assert.equal(ellipseOffset(e, -Math.min(rx, ry)), null, "nothing is left at the middle");
}
console.log("1000 x 500 by 200:", poly(ellipse(1000, 500), 200).points.length, "points; 5000 x 200:", poly(ellipse(5000, 200), 100).points.length);

// arcs of an ellipse, one drawn clockwise and one over the start of the turn: open, from end to end
for (const [start, sweep] of [[20, 130], [150, -130], [300, 120], [-45, 90]] as const) {
  const e = ellipse(1000, 500, start, sweep);
  for (const d of [300, -100]) {
    const s = lies(e, d, `arc ${start} by ${sweep}, ${d}`);
    assert.equal(s.closed, false);
    const ends = [Math.min(start, start + sweep), Math.max(start, start + sweep)].map((a) => {
      const t = (a * Math.PI) / 180;
      return { x: 7000 + 1000 * Math.cos(t), y: -3000 + 500 * Math.sin(t) };
    });
    const at = [s.points[0]!, s.points[s.points.length - 1]!];
    ends.forEach((p, i) => assert.ok(Math.abs(Math.hypot(at[i]!.x - p.x, at[i]!.y - p.y) - Math.abs(d)) < 1e-6, `arc ${start} by ${sweep}: its end ${i} is ${d} from the arc's`));
  }
}
// the bend at the end of the longer axis has a radius of 250: an arc over it folds at 300, one beside it doesn't
assert.equal(ellipseOffset(ellipse(1000, 500, -45, 90), -300), null);
assert.ok(ellipseOffset(ellipse(1000, 500, 60, 60), -300));

assert.ok(Math.abs(distanceToEllipse(ellipse(1000, 500), { x: 7000, y: -3000 }) - 500) < 1e-6);
// a quarter arc measured from below: its nearest place is its end at the right, or the one at the top
assert.ok(Math.abs(distanceToEllipse(ellipse(1000, 500, 0, 90), { x: 7000, y: -3600 }) - Math.min(Math.hypot(1000, 600), 1100)) < 1e-6);
console.log("all passed");
