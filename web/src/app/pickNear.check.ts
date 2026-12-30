// A click in the 3D view picks what is under it, or a thin object it just missed (pickNear.ts), on made-up screens:
// what a ray meets is given by a function of the pixel. Run from web/:  node --import tsx src/app/pickNear.check.ts

import { type Met, pickNear } from "./pickNear.ts";

let failed = 0;
const ok = (cond: boolean, what: string): void => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
};
type Screen = (x: number, y: number) => Met | null;
const click = (s: Screen, x: number, y: number): string | null => pickNear((dx, dy) => s(x + dx, y + dy));
const all = (s: Screen, pts: readonly (readonly [number, number])[], want: string | null): boolean => pts.every(([x, y]) => click(s, x, y) === want);

// upright bars 1.4 px wide every 8.3 px, 0 to 400 across and 0 to 40 down
const bars = (x: number, y: number): Met | null => (x >= 0 && x <= 400 && y >= 0 && y <= 40 && x % 8.3 < 1.4 ? { id: "rail", far: 50 } : null);
const across = Array.from({ length: 120 }, (_, i) => [20 + i * 3.1, 20] as const);
ok(all((x, y) => bars(x, y) ?? { id: "floor", far: 90 }, across, "rail"), "a slatted rail in front of a floor is picked wherever it is clicked");
ok(all(bars, across, "rail"), "and in front of nothing");
ok(all((x, y) => bars(x, y) ?? { id: "glass", far: 10 }, [[24, 20], [30, 20]], "glass"), "what is in front of the rail keeps its click");

// two chords 40 px apart with nothing between, over nothing
const chords: Screen = (_x, y) => (Math.abs(y) < 1 || Math.abs(y - 40) < 1 ? { id: "truss", far: 50 } : null);
ok(click(chords, 0, 20) === "truss", "a click between a truss's chords picks it");
ok(click(chords, 0, 6) === "truss" && click(chords, 0, -7) === "truss", "and one just beside a chord");
ok(click(chords, 0, -30) === null, "a click well clear of it picks nothing");

// a box standing on a floor: its edge at x = 0
const box: Screen = (x) => (x < 0 ? { id: "box", far: 40 } : { id: "floor", far: 50 });
ok(all(box, [[1, 0], [3, 0], [8, 0]], "floor"), "the floor right beside a box is still the floor");
ok(click(box, -1, 0) === "box", "the box's own edge is the box");

// slow rays
let rays = 0;
pickNear(() => {
  rays++;
  const until = performance.now() + 12;
  while (performance.now() < until);
  return null;
});
ok(rays <= 9, `slow rays stop after the first round (${rays})`);

console.log(failed ? `${failed} failed` : "all pickNear checks pass");
process.exit(failed ? 1 : 0);
