// Checks the circles tangent to given objects (circleTangent.ts): a radius tangent to two objects (two lines, a line
// and a circle, two circles), and no radius tangent to three (three lines, a circle and two lines, three circles).
// Each answer is checked from its own centre: every tangent point lies on its object's extent, and the centre is
// the radius from each object. The known answers are the incircle of a right triangle, the circles tangent to a
// line and a circle, and the circle between two circles. Run from web/:
//   node_modules/.bin/tsx packages/geom/src/circleTangent.check.ts </dev/null

import { tangentThree, tangentTwoRadius, type TangentObject } from "./circleTangent.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
const d = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
const seg = (a: Pt, b: Pt): TangentObject => ({ kind: "line", a, b });
const circ = (c: Pt, r: number): TangentObject => ({ kind: "circle", c, r });
const near = (a: Pt, b: Pt, tol = 1e-6): boolean => d(a, b) < tol;

/** Every solution is tangent to every object (distance to the curve = radius) with its tangent point on it. */
function validate(objs: readonly TangentObject[], sols: { c: Pt; r: number; tangents: readonly Pt[] }[]): boolean {
  return sols.every((s) =>
    objs.every((o, i) => {
      const t = s.tangents[i]!;
      if (o.kind === "line") {
        const dx = o.b.x - o.a.x;
        const dy = o.b.y - o.a.y;
        const len = Math.hypot(dx, dy);
        const signed = ((s.c.x - o.a.x) * -dy + (s.c.y - o.a.y) * dx) / len;
        const onLine = Math.abs(d(t, s.c) - s.r) < 1e-6 && Math.abs(Math.abs(signed) - s.r) < 1e-6;
        const within = ((t.x - o.a.x) * dx + (t.y - o.a.y) * dy) / (len * len);
        return onLine && (o.extend === true || (within >= -1e-9 && within <= 1 + 1e-9));
      }
      const dc = d(s.c, o.c);
      return Math.abs(dc - (o.r + s.r)) < 1e-6 || Math.abs(dc - Math.abs(o.r - s.r)) < 1e-6;
    }),
  );
}

// two lines at a right angle, radius 5: four circles, one in each corner of the axes
const axes = [seg({ x: -100, y: 0 }, { x: 100, y: 0 }), seg({ x: 0, y: -100 }, { x: 0, y: 100 })] as const;
const four = tangentTwoRadius(axes, 5, [{ x: 5, y: 5 }, { x: 5, y: 5 }]);
check(four.length === 4, `two lines and a radius: four circles (got ${four.length})`);
check(validate(axes, four), "every circle of the two lines touches both");
check(four[0] !== undefined && near(four[0]!.c, { x: 5, y: 5 }), "the circle nearest the picks is the one in the first quadrant");

// a line y = 0 and a circle centre (0, 3) radius 1; radius 1 touches both on the outside at (0, 1)
const lc = [seg({ x: -10, y: 0 }, { x: 10, y: 0 }), circ({ x: 0, y: 3 }, 1)] as const;
const lcs = tangentTwoRadius(lc, 1, [{ x: 0, y: 0 }, { x: 0, y: 2 }]);
check(lcs.some((s) => near(s.c, { x: 0, y: 1 })), "a circle of radius 1 between a line and a circle sits at (0, 1)");
check(validate(lc, lcs), "the line-and-circle answers touch both");

// two circles of radius 1 at (-3, 0) and (3, 0); radius 2 touches both on the outside, centred at the origin
const cc = [circ({ x: -3, y: 0 }, 1), circ({ x: 3, y: 0 }, 1)] as const;
const ccs = tangentTwoRadius(cc, 2, [{ x: 0, y: 0 }, { x: 0, y: 0 }]);
check(ccs.some((s) => near(s.c, { x: 0, y: 0 })), "the radius-2 circle between two circles is at the origin");
check(validate(cc, ccs), "the circle-and-circle answers touch both");

// three lines of a right triangle with legs 10: the incircle has radius (10 + 10 - 10 sqrt2) / 2, centre there
const tri = [seg({ x: -100, y: 0 }, { x: 100, y: 0 }), seg({ x: 0, y: -100 }, { x: 0, y: 100 }), seg({ x: -100, y: 110 }, { x: 110, y: -100 })] as const;
const ri = (20 - 10 * Math.SQRT2) / 2;
const inc = tangentThree(tri, [{ x: 3, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 3 }]);
check(inc.some((s) => Math.abs(s.r - ri) < 1e-6 && near(s.c, { x: ri, y: ri })), "the incircle of the triangle is found");
check(validate(tri, inc), "the three-line answers touch all three lines");

// a line and two circles, and three circles: every answer validated (their count is whatever the geometry gives)
const mixed = [seg({ x: -50, y: 0 }, { x: 50, y: 0 }), circ({ x: -4, y: 6 }, 2), circ({ x: 4, y: 6 }, 2)] as const;
const mixedSols = tangentThree(mixed, [{ x: 0, y: 0 }, { x: -4, y: 4 }, { x: 4, y: 4 }]);
check(mixedSols.length > 0 && validate(mixed, mixedSols), "a line and two circles: answers found and each touches all three");
const trio = [circ({ x: -5, y: 0 }, 2), circ({ x: 5, y: 0 }, 2), circ({ x: 0, y: 8 }, 2)] as const;
const trioSols = tangentThree(trio, [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }]);
check(trioSols.length > 0 && validate(trio, trioSols), "three circles: answers found and each touches all three");

// an arc: the tangent point must lie on its sweep. A quarter arc of radius 5 on the upper right, and a line y = 0
// reached on its end, so a circle tangent to both at the arc's lower end (5, 0) is not on the sweep (0..90 degrees)
const arcOnly = [{ kind: "circle" as const, c: { x: 0, y: 0 }, r: 5, start: 0, sweep: Math.PI / 2 }, seg({ x: 9, y: -40 }, { x: 9, y: 40 })] as const;
const arcs = tangentTwoRadius(arcOnly, 1, [{ x: 5, y: 4 }, { x: 9, y: 4 }]);
check(arcs.every((s) => s.tangents[0]!.x >= -1e-9 && s.tangents[0]!.y >= -1e-9), "tangent points on a quarter arc lie on its sweep");
check(validate(arcOnly, arcs), "the arc answers touch the arc and the line");

// the extension fallback: a circle of radius 1 touching the line y = 0 beyond its ends, which lie at x in [2, 3] (the segment
// is short), reached only when the lines run on past their ends
const shortLine = [seg({ x: 2, y: 0 }, { x: 3, y: 0 }), seg({ x: 5, y: -10 }, { x: 5, y: 10 }), seg({ x: -5, y: -10 }, { x: -5, y: 10 })] as const;
const inside = tangentThree(shortLine, [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: -5, y: 0 }]);
check(inside.length === 0, "no circle touches the three inside the short line's ends");
const extendedLine = [{ kind: "line" as const, a: { x: 2, y: 0 }, b: { x: 3, y: 0 }, extend: true }, shortLine[1], shortLine[2]] as const;
const past = tangentThree(extendedLine, [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: -5, y: 0 }]);
check(past.length > 0 && validate(extendedLine, past), "with the line run on past its ends, the circles touch all three");

console.log(failures ? `${failures} failures` : "all checks passed");
process.exit(failures ? 1 : 0);
