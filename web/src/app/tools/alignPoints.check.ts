// Lining up by two pairs of points: `npx tsx src/app/tools/alignPoints.check.ts`.

import assert from "node:assert/strict";
import type { Affine, Pt } from "@rodeo.build/vwx";
import { alignPoints } from "./alignPoints.ts";

const at = (m: Affine, p: Pt): Pt => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });
const near = (a: Pt, b: Pt, tol = 1e-6): void => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) <= tol, `${a.x}, ${a.y} is not ${b.x}, ${b.y}`);

// far from the origin, a turn and a scale of 2.5: both points land
const from = { x: 500_010, y: 120_020 };
const from2 = { x: 500_410, y: 120_320 };
const to = { x: -300, y: 40 };
const to2 = { x: -300, y: 1290 };
const fit = alignPoints(from, to, from2, to2, true)!;
near(at(fit.m, from), to);
near(at(fit.m, from2), to2);
assert.ok(Math.abs(fit.scale - 2.5) < 1e-12);

// without the scale the first point lands, and the second lies on the line to its place, at its own distance
const turn = alignPoints(from, to, from2, to2, false)!;
near(at(turn.m, from), to);
near(at(turn.m, from2), { x: -300, y: 540 });
assert.equal(turn.scale, 1);

// a quarter turn is exactly one, and lines already in line do not turn at all
const quarter = alignPoints({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 25 }, false)!;
assert.deepEqual([quarter.m.a, quarter.m.b], [0, 1]);
const straight = alignPoints({ x: 1, y: 2 }, { x: 4, y: 6 }, { x: 11, y: 2 }, { x: 40, y: 6 }, false)!;
assert.deepEqual([straight.m.a, straight.m.b, straight.angle], [1, 0, 0]);

// a pair of the same point gives no direction
assert.equal(alignPoints(from, to, from, to2, true), null);
assert.equal(alignPoints(from, to, from2, to, true), null);

console.log("alignPoints: ok");
