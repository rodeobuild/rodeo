// View › Match Photo…, the maths: the camera that took a photo, from lines drawn along its edges.
//
// Ported from SketchCraft's viewmath/src/photo.rs (MIT License, Copyright (c) 2026 Jason Sutter).
// The licence's text is in packages/scad/NOTICES.md, which carries it for SketchCraft's code there.
//
// Two lines that are parallel along X in the model meet at a vanishing point in the photo; so do two
// along Y. From those two points, with the photo's middle as the lens axis:
//
// - focal length: the directions to two perpendicular vanishing points are perpendicular, so
//   f² = -(vx · vy) in pixels from the middle
// - orientation: each axis points at (or away from) its vanishing point, the way the first line of
//   its pair is drawn; Z is their cross product, kept pointing up in the photo
// - position: the drawing's origin lies on the ray through the origin marker; how far out is the scale
//
// Two lines along upright edges, when there are some, make it the camera that fits all six best.
// A photo alone has no scale, but a point on one of the three planes through the origin is one place,
// so a line drawn there has a length: one known length gives the distance.

export type Vec = readonly [number, number, number];
export type Px = readonly [number, number];
/** Two points in photo pixels (x right, y down): x1, y1, x2, y2; drawn toward its axis's + end. */
export type Line = readonly [number, number, number, number];
export type Pair = readonly [Line, Line];

/** A plane through the origin: front is y = 0 (X and Z run in it), side x = 0 (Y and Z), floor z = 0. */
export type Face = "front" | "side" | "floor";

/** Why lines make no camera: a pair runs parallel in the photo, or no lens sees them that way. */
export type Wrong = "parallel" | "perspective";

/** The camera that took the photo, but for how far away it was. */
export interface PhotoCamera {
  /** the camera's right, up and back, in the model */
  readonly right: Vec;
  readonly up: Vec;
  readonly back: Vec;
  /** the unit vector from the camera to the origin */
  readonly toOrigin: Vec;
  /** the photo's middle, px */
  readonly center: Px;
  /** focal length, px */
  readonly focal: number;
  /** vertical angle of view of the whole photo, degrees */
  readonly fov: number;
}

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => times(a, 1 / Math.hypot(a[0], a[1], a[2]));

/** A vector in the camera's frame (x right, y up, looking down -z), in the model. */
const toModel = (c: Pick<PhotoCamera, "right" | "up" | "back">, v: Vec): Vec => add(add(times(c.right, v[0]), times(c.up, v[1])), times(c.back, v[2]));

/** Where the camera stands with the origin `distance` from it. */
export function eye(cam: PhotoCamera, distance: number): Vec {
  return times(cam.toOrigin, -distance);
}

/** The point it looks at, `distance` ahead of the eye. */
export function target(cam: PhotoCamera, distance: number): Vec {
  return add(eye(cam, distance), times(cam.back, -distance));
}

/** How far the camera is rolled from level, radians: the photo turned this much clockwise is a level camera's. */
export function roll(cam: PhotoCamera): number {
  const level = unit(cross(times(cam.back, -1), [0, 0, 1]));
  return Math.atan2(dot(cam.up, level), dot(cam.up, cross(level, times(cam.back, -1))));
}

const AXIS: Readonly<Record<Face, 0 | 1 | 2>> = { side: 0, front: 1, floor: 2 };
const AXES: readonly Vec[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** Where a photo point is on a face, with the camera `distance` from the origin; null past the horizon or edge on. */
export function onFace(cam: PhotoCamera, p: Px, face: Face, distance: number): Vec | null {
  const ray = unit(toModel(cam, [p[0] - cam.center[0], cam.center[1] - p[1], -cam.focal]));
  const i = AXIS[face];
  const from = eye(cam, distance);
  const toward = ray[i];
  const t = -from[i] / toward;
  // in front of the camera, and not so far along a grazing face that a pixel is worth metres
  if (!(Math.abs(toward) > 1e-4 && t > 0 && t < distance * 25)) return null;
  const at = add(from, times(ray, t));
  const flat: [number, number, number] = [at[0], at[1], at[2]];
  flat[i] = 0;
  return flat;
}

/** A line this close to an axis was meant to run along it: the cosine of 4 degrees. */
const STRAIGHT = 0.997564;

/** The two ends of a line drawn on a face, the second moved onto the axis it nearly follows. */
export function ends(cam: PhotoCamera, l: Line, face: Face, distance: number): [Vec, Vec] | null {
  const a = onFace(cam, [l[0], l[1]], face, distance);
  const b = onFace(cam, [l[2], l[3]], face, distance);
  if (!a || !b) return null;
  const d: Vec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const long = Math.hypot(...d);
  if (long < distance * 1e-6) return null;
  const straight = AXES.find((k) => Math.abs(dot(d, k)) >= long * STRAIGHT);
  return [a, straight ? add(a, times(straight, dot(d, straight))) : b];
}

/** How far the camera was, for a line on a face to be `length` long; null when the line isn't on the face. */
export function distanceFor(cam: PhotoCamera, l: Line, face: Face, length: number): number | null {
  // sizes grow with the distance, so one look from a metre away tells it
  const e = ends(cam, l, face, 1);
  if (!e) return null;
  return length / Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1], e[1][2] - e[0][2]);
}

/** Where two lines meet, null when parallel. */
export function meet(a: Line, b: Line): Px | null {
  const r: Px = [a[2] - a[0], a[3] - a[1]];
  const s: Px = [b[2] - b[0], b[3] - b[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (!(Math.abs(den) >= 1e-9 * Math.hypot(...r) * Math.hypot(...s)) || den === 0) return null;
  const t = ((b[0] - a[0]) * s[1] - (b[1] - a[1]) * s[0]) / den;
  return [a[0] + r[0] * t, a[1] + r[1] * t];
}

/** A drawn line with the axis it runs along, its ends from the photo's middle with y up. */
type Drawn = readonly [axis: number, a: Px, b: Px];
/** the camera's axes: the model's X, Y and Z in the camera's frame */
type Axes = readonly [Vec, Vec, Vec];

/** How far, in pixels, the ends of the six lines are from lines that do run along the axes `m` with the lens `f`. */
function misses(m: Axes, f: number, lines: readonly Drawn[]): number[] {
  const out: number[] = [];
  for (const [axis, a, b] of lines) {
    const v = m[axis];
    const mid: Px = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // across the line from its middle to where that axis vanishes
    const toward: Px = [-f * v[0] - mid[0] * v[2], -f * v[1] - mid[1] * v[2]];
    const long = Math.hypot(...toward);
    const side: Px = long > 0 ? [-toward[1] / long, toward[0] / long] : [0, 0];
    for (const p of [a, b]) out.push(side[0] * (p[0] - mid[0]) + side[1] * (p[1] - mid[1]));
  }
  return out;
}

/** The axes turned by the rotation vector `by`. */
function turned(m: Axes, by: Vec): Axes {
  const angle = Math.hypot(...by);
  if (angle === 0) return m;
  const k = times(by, 1 / angle);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const turn = (v: Vec): Vec => add(add(times(v, cos), times(cross(k, v), sin)), times(k, dot(k, v) * (1 - cos)));
  return [turn(m[0]), turn(m[1]), turn(m[2])];
}

/** Solves the four normal equations by elimination; null when they have no one answer. */
function solve4(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[best][c])) best = r;
    if (!(Math.abs(a[best][c]) > 0)) return null;
    [a[c], a[best]] = [a[best], a[c]];
    [b[c], b[best]] = [b[best], b[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = a[r][c] / a[c][c];
      for (let j = c; j < n; j++) a[r][j] -= k * a[c][j];
      b[r] -= k * b[c];
    }
  }
  return b.map((v, i) => v / a[i][i]);
}

/** The axes and lens that fit all six lines best (least squares from a first answer; a few steps of Gauss-Newton). */
function fit(start: Axes, f: number, lines: readonly Drawn[]): { axes: Axes; focal: number } | null {
  const STEP = 1e-6;
  let m = start;
  let lens = f;
  for (let pass = 0; pass < 30; pass++) {
    const now = misses(m, lens, lines);
    const tries = [
      misses(turned(m, [STEP, 0, 0]), lens, lines),
      misses(turned(m, [0, STEP, 0]), lens, lines),
      misses(turned(m, [0, 0, STEP]), lens, lines),
      misses(m, lens * (1 + STEP), lines),
    ];
    // the normal equations: how each of the four changes every miss
    const a = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
    const b = [0, 0, 0, 0];
    now.forEach((e, i) => {
      const j = tries.map((t) => (t[i] - e) / STEP);
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) a[r][c] += j[r] * j[c];
        b[r] += j[r] * e;
      }
    });
    const damp = (a[0][0] + a[1][1] + a[2][2] + a[3][3]) * 1e-9;
    for (let r = 0; r < 4; r++) a[r][r] += damp;
    const x = solve4(a, b);
    if (!x || !x.every(Number.isFinite)) return null;
    const by = x.map((v) => -v);
    m = turned(m, [by[0], by[1], by[2]]);
    lens *= 1 + Math.min(0.3, Math.max(-0.3, by[3]));
    if (Math.hypot(...by) < 1e-12) break;
  }
  // a lens nothing like the first answer's is a worse one
  return Number.isFinite(lens) && lens > f * 0.2 && lens < f * 5 ? { axes: m, focal: lens } : null;
}

/**
 * The camera of a photo `width` × `height` px, from two lines along X (`red`), two along Y (`green`),
 * the origin marker and, for a closer answer, two along Z (`blue`); or why there is none.
 */
export function solve(width: number, height: number, red: Pair, green: Pair, origin: Px, blue: Pair | null = null): PhotoCamera | Wrong {
  const center: Px = [width / 2, height / 2];
  // from the photo's middle, y up
  const mid = (p: Px): Px => [p[0] - center[0], center[1] - p[1]];
  const meetRed = meet(red[0], red[1]);
  const meetGreen = meet(green[0], green[1]);
  if (!meetRed || !meetGreen) return "parallel";
  const vr = mid(meetRed);
  const vg = mid(meetGreen);
  const f2 = -(vr[0] * vg[0] + vr[1] * vg[1]);
  if (!(f2 > 0)) return "perspective";
  let focal = Math.sqrt(f2);
  // a vanishing point can't tell + from -: the first line of a pair is drawn toward +, so going that way
  // either approaches the point (the axis runs into the photo) or leaves it
  const o = mid(origin);
  const ahead = (vp: Px, l: Line): number => ((vp[0] - o[0]) * (l[2] - l[0]) + (vp[1] - o[1]) * (l[1] - l[3]) >= 0 ? 1 : -1);
  const x = times(unit([vr[0], vr[1], -focal]), ahead(vr, red[0]));
  const across = times(unit([vg[0], vg[1], -focal]), ahead(vg, green[0]));
  let z = unit(cross(x, across));
  // Z must point up in the photo (Y then follows from Z × X)
  if (z[1] < 0) z = times(z, -1);
  let axes: Axes = [x, unit(cross(z, x)), z];
  if (blue) {
    const drawn = (axis: number, l: Line): Drawn => [axis, mid([l[0], l[1]]), mid([l[2], l[3]])];
    const best = fit(axes, focal, [drawn(0, red[0]), drawn(0, red[1]), drawn(1, green[0]), drawn(1, green[1]), drawn(2, blue[0]), drawn(2, blue[1])]);
    if (!best) return "perspective";
    ({ axes, focal } = best);
  }
  // the model's axes in the camera's frame are the columns; its rows are the camera's axes in the model
  const [ax, ay, az] = axes;
  const frame = {
    right: [ax[0], ay[0], az[0]] as Vec,
    up: [ax[1], ay[1], az[1]] as Vec,
    back: [ax[2], ay[2], az[2]] as Vec,
  };
  const toOrigin = unit(toModel(frame, unit([o[0], o[1], -focal])));
  const fov = (2 * Math.atan(height / 2 / focal) * 180) / Math.PI;
  return { ...frame, toOrigin, center, focal, fov };
}

/** A photo laid in a view so that a camera with the photo's lens sees the model on it: its scale and size, view px. */
export function fitPhoto(width: number, height: number, viewWidth: number, viewHeight: number): { scale: number; width: number; height: number } {
  const scale = Math.min(viewWidth / width, viewHeight / height);
  return { scale, width: width * scale, height: height * scale };
}

/** The view's vertical angle of view, degrees, when the photo (whose own is `fov`) stands `shown` px tall in it. */
export function viewFov(fov: number, shown: number, viewHeight: number): number {
  return (2 * Math.atan((Math.tan((fov * Math.PI) / 360) * viewHeight) / shown) * 180) / Math.PI;
}
