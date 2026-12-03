// Node check for closing a polyline or polygon on its first vertex: `npx tsx src/app/tools/polyClose.check.ts`.
// Covers the pure helpers in polyClose.ts (when the first vertex is offered as a snap, when a click closes the shape,
// and the polyline that is committed). The tools' pointer handling needs a browser and is not run here.

import assert from "node:assert/strict";
import { clickCloses, polylineArgs, snapsToFirst } from "./polyClose.ts";
import type { Pt } from "../../core/index.ts";

const RADIUS = 8; // store.snapSettings.radiusPx by default, in CSS px
const FIRST: Pt = { x: 100, y: 100 };

// The first vertex is a snap point once two vertices are placed, and only within the snap radius.
assert.equal(snapsToFirst(2, { x: 100, y: 100 }, FIRST, RADIUS, null), false, "two vertices placed: no snap to the first");
assert.equal(snapsToFirst(0, { x: 100, y: 100 }, FIRST, RADIUS, null), false, "no vertices placed: no snap");
assert.equal(snapsToFirst(3, { x: 100, y: 100 }, FIRST, RADIUS, null), true, "three placed, cursor on the first: snaps");
assert.equal(snapsToFirst(3, { x: 107, y: 100 }, FIRST, RADIUS, null), true, "7 px away is inside the 8 px radius");
assert.equal(snapsToFirst(3, { x: 109, y: 100 }, FIRST, RADIUS, null), false, "9 px away is outside the radius");
// the radius is inclusive at its edge
assert.equal(snapsToFirst(3, { x: 108, y: 100 }, FIRST, RADIUS, null), true, "exactly the radius away snaps");

// An object snap nearer the cursor keeps its point; a farther one does not.
const cursor = { x: 104, y: 100 };
assert.equal(snapsToFirst(3, cursor, FIRST, RADIUS, { x: 102, y: 100 }), false, "an object snap nearer than the first vertex wins");
assert.equal(snapsToFirst(3, cursor, FIRST, RADIUS, { x: 94, y: 100 }), true, "an object snap farther than the first vertex loses");
assert.equal(snapsToFirst(3, cursor, FIRST, RADIUS, { x: 108, y: 100 }), true, "an object snap at the same distance does not take it");

// A click closes the shape only with three or more vertices placed and the click on the first vertex.
assert.equal(clickCloses(2, FIRST, FIRST), false, "two placed: a click on the first does not close (a 2-point polyline would be a line)");
assert.equal(clickCloses(3, FIRST, FIRST), true, "three placed, click on the first: closes");
assert.equal(clickCloses(7, { x: 100.3, y: 100 }, FIRST), true, "within half a pixel of the first counts as on it");
assert.equal(clickCloses(7, { x: 101, y: 100 }, FIRST), false, "a pixel away from the first does not close");
assert.equal(clickCloses(7, { x: 150, y: 100 }, FIRST), false, "a click well away from the first does not close");

// The committed polyline: closed, no repeat of the first point, and kinds only with a curved vertex.
const pts: Pt[] = [FIRST, { x: 200, y: 100 }, { x: 200, y: 200 }];
const closed = polylineArgs(pts, ["corner", "corner", "corner"], true);
assert.equal(closed.kind, "polyline");
assert.equal(closed.closed, true);
assert.equal(closed.points.length, 3, "closing adds no repeat of the first point");
assert.notDeepEqual(closed.points.at(-1), FIRST, "the last point is not the first");
assert.equal("vertices" in closed, false, "all corners: no vertices kinds");

const open = polylineArgs(pts, ["corner", "corner", "corner"], false);
assert.equal(open.closed, false, "a double-click finish stays open");
assert.equal(open.points.length, 3);

// A curved vertex keeps one kind per point, the closing junction included.
const curved = polylineArgs(pts, ["bezier", "corner", "arc"], true);
assert.equal(curved.closed, true);
assert.deepEqual(curved.vertices, ["bezier", "corner", "arc"]);
assert.equal(curved.vertices?.length, curved.points.length, "kinds stay aligned with the points");

// The points passed in are copied, so the tool's arrays may be reset after commit.
assert.notEqual(closed.points, pts);

console.log("polyClose.check: ok");
