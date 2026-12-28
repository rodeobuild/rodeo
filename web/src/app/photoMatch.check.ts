// Checks View › Match Photo's maths under Node. Run from web/:
//   npx tsx src/app/photoMatch.check.ts
// A box is photographed with a known camera, the lines a person would draw are drawn, and the same
// camera must come back. The cases are SketchCraft's core/tests/matchphoto.rs (MIT License,
// Copyright (c) 2026 Jason Sutter), with its tolerances.

import { distanceFor, ends, eye, fitPhoto, roll, solve, target, viewFov, type Face, type Line, type Pair, type PhotoCamera, type Px, type Vec } from "./photoMatch.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
const dist = (a: Vec, b: Vec): number => Math.hypot(...sub(a, b));

/** A camera at `from` looking at `to`, rolled `tilt` radians (to the right), and its photo of a point. */
function camera(width: number, height: number, from: Vec, to: Vec, fov: number, tilt = 0): (p: Vec) => Px {
  const ahead = unit(sub(to, from));
  const level = unit(cross(ahead, [0, 0, 1]));
  const high = cross(level, ahead);
  const right = unit([0, 1, 2].map((i) => Math.cos(tilt) * level[i] - Math.sin(tilt) * high[i]) as unknown as Vec);
  const up = cross(right, ahead);
  const focal = height / 2 / Math.tan((fov * Math.PI) / 360);
  return (p) => {
    const d = sub(p, from);
    return [width / 2 + (focal * dot(d, right)) / dot(d, ahead), height / 2 - (focal * dot(d, up)) / dot(d, ahead)];
  };
}

const lines = (shot: (p: Vec) => Px) => (a: Vec, b: Vec): Line => [...shot(a), ...shot(b)];
const solved = (c: PhotoCamera | string): PhotoCamera => {
  if (typeof c === "string") throw new Error(c);
  return c;
};

// ---- the camera that took the photo comes back, from four sides, at eye level and from above

const views: readonly [Vec, Vec, number][] = [
  [[9, -12, 1.7], [1, 2, 1.2], 50],
  [[-8, -10, 1.6], [3, 1, 1], 40],
  [[14, 11, 6], [2, 1.5, 0.5], 60],
  [[-10, 9, 2], [2, 2, 1.5], 35],
];
for (const [from, to, fov] of views) {
  const [w, h] = [1600, 1000];
  const shot = camera(w, h, from, to, fov);
  const seg = lines(shot);
  // a 6 x 4 x 3 m building at the origin: its top and bottom edges
  const red: Pair = [seg([0, 0, 0], [6, 0, 0]), seg([0, 0, 3], [6, 0, 3])];
  const green: Pair = [seg([0, 0, 0], [0, 4, 0]), seg([0, 0, 3], [0, 4, 3])];
  const blue: Pair = [seg([0, 0, 0], [0, 0, 3]), seg([6, 0, 0], [6, 0, 3])];
  const origin = shot([0, 0, 0]);
  const cam = solved(solve(w, h, red, green, origin));
  const d = Math.hypot(...from);
  const at = `from ${from.join(", ")}`;
  check(Math.abs(cam.fov - fov) < 1e-6 && dist(eye(cam, d), from) < 1e-6, `eye and angle ${at}`);
  check(dot(unit(sub(target(cam, d), eye(cam, d))), unit(sub(to, from))) > 1 - 1e-9 && Math.abs(roll(cam)) < 1e-9, `looking the same way, level, ${at}`);
  const fitted = solved(solve(w, h, red, green, origin, blue));
  check(dist(eye(fitted, d), from) < 1e-6 && Math.abs(fitted.fov - fov) < 1e-6, `upright lines that agree change nothing ${at}`);

  // one known length gives the distance, on whichever face it is, and the others follow
  const door = seg([1, 0, 0], [1, 0, 2.1]);
  const known: readonly [Line, Face, number][] = [
    [red[1], "front", 6],
    [green[1], "side", 4],
    [seg([0, 0, 0], [6, 4, 0]), "floor", Math.sqrt(52)],
    [door, "front", 2.1],
  ];
  check(known.every(([l, face, length]) => Math.abs((distanceFor(cam, l, face, length) ?? 0) - d) < 1e-6), `one known length gives the distance ${at}`);
  const e = ends(cam, door, "front", d)!;
  check(dist(e[0], [1, 0, 0]) < 1e-6 && dist(e[1], [1, 0, 2.1]) < 1e-6, `a door's ends ${at}`);
}

// ---- a rolled photo: the roll is told, so the photo can be turned level under the model

for (const tilt of [0.06, -0.11]) {
  const [w, h] = [1600, 1000];
  const [from, to]: [Vec, Vec] = [[9, -12, 1.7], [1, 2, 1.2]];
  const shot = camera(w, h, from, to, 50, tilt);
  const level = camera(w, h, from, to, 50);
  const seg = lines(shot);
  const cam = solved(solve(w, h, [seg([0, 0, 0], [6, 0, 0]), seg([0, 0, 3], [6, 0, 3])], [seg([0, 0, 0], [0, 4, 0]), seg([0, 0, 3], [0, 4, 3])], shot([0, 0, 0])));
  const turn = roll(cam);
  // the photo turned clockwise by the roll about its middle is what a level camera sees
  const p: Vec = [3, 1, 2];
  const [x, y] = [shot(p)[0] - w / 2, shot(p)[1] - h / 2];
  const flat: Px = [w / 2 + x * Math.cos(turn) - y * Math.sin(turn), h / 2 + x * Math.sin(turn) + y * Math.cos(turn)];
  check(Math.abs(Math.abs(turn) - Math.abs(tilt)) < 1e-9 && Math.hypot(flat[0] - level(p)[0], flat[1] - level(p)[1]) < 1e-6, `a photo rolled ${tilt} turns level`);
}

// ---- refusals

check(solve(100, 100, [[0, 0, 10, 0], [0, 5, 10, 5]], [[0, 0, 0, 10], [5, 0, 3, 10]], [50, 50]) === "parallel", "parallel lines are refused");
check(solve(100, 100, [[0, 0, 10, 1], [0, 20, 10, 19]], [[0, 0, 10, 4], [0, 40, 10, 36]], [50, 50]) === "perspective", "vanishing points on one side are refused");

// ---- a dresser 36 in wide, 18 in deep and 30 in tall, photographed from its right front; the dot is its
// nearest top corner, so the floor is its top. `jitter`: how many pixels a hand is off, at most.

const INCH = 0.0254;
function dresser(jitter: number, hand: number, withBlue: boolean): { lengths: (number | null)[]; offFace: number | null } {
  const [w, h] = [1600, 1200];
  const shoot = camera(w, h, [1.3, -1.9, 0.75], [-0.35, 0.15, -0.35], 45);
  // a hand is a little off, a different way each time
  let n = 0;
  const shot = (p: Vec): Px => {
    const q = shoot([p[0] * INCH, p[1] * INCH, p[2] * INCH]);
    n++;
    const off = (k: number): number => jitter * Math.sin(n * k + hand);
    return [q[0] + off(2.1), q[1] + off(3.7)];
  };
  const seg = lines(shot);
  // in this order: a hand's errors follow from how many points it has placed
  const red: Pair = [seg([0, 0, 0], [-36, 0, 0]), seg([0, 0, -30], [-36, 0, -30])];
  const green: Pair = [seg([0, 0, 0], [0, 18, 0]), seg([0, 0, -30], [0, 18, -30])];
  const blue: Pair = [seg([0, 0, 0], [0, 0, -30]), seg([-36, 0, 0], [-36, 0, -30])];
  const origin = shot([0, 0, 0]);
  const known = seg([0, 0, 0], [-36, 0, 0]);
  const measure: [Line, Face][] = [
    [seg([0, 0, 0], [0, 0, -30]), "front"],
    [seg([0, 0, 0], [0, 18, 0]), "floor"],
    [seg([0, 0, -30], [0, 18, -30]), "side"],
    [seg([-2, 0, -2], [-34, 0, -2]), "front"],
  ];
  const cam = solved(solve(w, h, red, green, origin, withBlue ? blue : null));
  const d = distanceFor(cam, known, "front", 36 * INCH)!;
  const lengths = measure.map(([l, face]) => {
    const e = ends(cam, l, face, d);
    return e && dist(e[0], e[1]) / INCH;
  });
  // the sky, above the floor's horizon
  return { lengths, offFace: distanceFor(cam, [100, 5, 900, 5], "floor", 1) };
}

for (const [jitter, within] of [[0, 1e-3], [1, 0.04]]) {
  const { lengths, offFace } = dresser(jitter, 0, true);
  const want = [30, 18, 18, 32];
  check(lengths.every((got, i) => got !== null && Math.abs(got / want[i] - 1) < within), `a dresser measured from one size, ${jitter} px off: ${lengths.map((v) => v?.toFixed(2)).join(", ")} in`);
  check(offFace === null, "a line off its face has no length");
}

/** over many hands, each a pixel off: the middle and the ninth-tenth error of one size */
function typical(withBlue: boolean, which: number, inches: number): [number, number] {
  const off = Array.from({ length: 60 }, (_, hand) => Math.abs(dresser(1, hand * 1.7, withBlue).lengths[which]! / inches - 1)).sort((a, b) => a - b);
  return [off[30], off[54]];
}
const [height, heightWorst] = typical(true, 0, 30);
const [depth, depthWorst] = typical(true, 1, 18);
const [without] = typical(false, 1, 18);
console.log(`     height ${height.toFixed(4)} ${heightWorst.toFixed(4)}, depth ${depth.toFixed(4)} ${depthWorst.toFixed(4)}, depth without upright lines ${without.toFixed(4)}`);
check(height < 0.015 && heightWorst < 0.025 && depth < 0.025 && depthWorst < 0.05, "a hand a pixel off: sizes within a few percent with upright lines");
check(without > depth * 1.5, "upright lines make the depth more exact");

// ---- the photo in a view of another shape: the view's angle keeps the photo's pixels under the model

for (const [vw, vh] of [[1400, 850], [900, 700], [390, 844]]) {
  const shown = fitPhoto(1600, 1000, vw, vh);
  const focal = vh / 2 / Math.tan((viewFov(50, shown.height, vh) * Math.PI) / 360);
  check(Math.abs(focal - (1000 / 2 / Math.tan((50 * Math.PI) / 360)) * shown.scale) < 1e-9, `the lens in a ${vw} x ${vh} view`);
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
