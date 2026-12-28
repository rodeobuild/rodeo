// Scatter's spots: `npx tsx src/app/scatterSpots.check.ts`.

import assert from "node:assert/strict";
import { pointInPolygonTs } from "@rodeo.build/geom/geom";
import { scatterSpots } from "./scatterSpots.ts";

let seed = 7;
const random = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 2 ** 32;
};
const apart = (spots: readonly { x: number; y: number }[]): number => {
  let least = Infinity;
  spots.forEach((a, i) => spots.slice(i + 1).forEach((b) => (least = Math.min(least, Math.hypot(a.x - b.x, a.y - b.y)))));
  return least;
};

// an L far from the origin: all inside, none in the notch, none too near
const at = { x: 480_000, y: -95_000 };
const L = [[0, 0], [30_000, 0], [30_000, 10_000], [10_000, 10_000], [10_000, 30_000], [0, 30_000]].map(([x, y]) => ({ x: at.x + x!, y: at.y + y! }));
const some = scatterSpots(L, 60, 1500, random);
assert.equal(some.length, 60);
assert.ok(some.every((p) => pointInPolygonTs(p, L)));
assert.ok(some.every((p) => p.x - at.x <= 10_000 || p.y - at.y <= 10_000));
assert.ok(apart(some) >= 1500);
// both arms get some
assert.ok(some.filter((p) => p.x - at.x > 10_000).length > 10 && some.filter((p) => p.y - at.y > 10_000).length > 10);

// more than fit: it fills up and stops
const square = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }];
const full = scatterSpots(square, 10_000, 200, random);
assert.ok(full.length > 15 && full.length < 40, String(full.length));
assert.ok(apart(full) >= 200);
// no spacing: all of them
assert.equal(scatterSpots(square, 5000, 0, random).length, 5000);
// a thin sliver across its box still takes its share
const sliver = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 1000, y: 990 }, { x: 1000, y: 1000 }];
assert.equal(scatterSpots(sliver, 100, 0, random).length, 100);
// nothing to fill
assert.deepEqual(scatterSpots([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 9, y: 0 }], 5, 0, random), []);
// ten thousand spaced spots in well under a second
const t = performance.now();
assert.equal(scatterSpots(square, 10_000, 4, random).length, 10_000);
const ms = performance.now() - t;
assert.ok(ms < 1500, `${ms} ms`);

console.log(`scatter: ok (10,000 spots in ${Math.round(ms)} ms)`);
