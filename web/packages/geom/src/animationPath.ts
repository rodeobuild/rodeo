// Model › Create Animation's camera paths as plain numbers (the editor's features/render/animationPath.ts keeps the
// keyframe edits and the record text; animationPathObject.ts is the object, playing it and its keyframes; movie.ts the
// commands and the movie): where the camera is and what it looks at a fraction of the way through an animation path. A path
// is a polyline of eye points, millimetres in the model, with keyframes on some of its vertices (always the first and the
// last). The camera moves along it at the pace the keyframes' speeds set and looks at their look-to points, or, when they
// have none (a walkthrough from a path object), a little way ahead along the path. Vectorworks doesn't publish how it eases
// between keyframes; these are Rodeo's readings of its help. Pure.
//
// Each function the module runs (rust/src/anim_path.rs, module 23, ops 2301 to 2313) is a wrapper that runs there once the
// module is in use, and keeps its TypeScript body as <name>Ts, which the wrapper falls back to: an input the module is not
// given (a path with fewer than two keys, a key not at a vertex) is always the TypeScript's. The module's values are the
// TypeScript's to the bit (animationPathWasm.check.ts). cameraAtMany runs cameraAt over a list of times in one call.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface V3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Vectorworks' Path Types: Fly Freely, Walk, and Orthographic Orbit */
export type PathType = "fly" | "walk" | "orbit";

export interface Keyframe {
  /** the path vertex it sits on */
  readonly at: number;
  /** its look-to point; null looks ahead along the path */
  readonly target: V3 | null;
  /** View Angle, degrees */
  readonly angle: number;
  /** Speed, % (−99 to 100): how fast the camera moves near it against the others */
  readonly speed: number;
}

export interface CameraPath {
  readonly type: PathType;
  readonly points: readonly V3[];
  readonly keys: readonly Keyframe[];
}

export interface Camera {
  readonly eye: V3;
  readonly target: V3;
  /** view angle, degrees */
  readonly angle: number;
}

export const MIN_ANGLE = 12;
export const MAX_ANGLE = 130;
export const MIN_SPEED = -99;
export const MAX_SPEED = 100;
/** the camera's view angle when nothing else gives one: a 35 mm lens's, about */
export const DEFAULT_ANGLE = 55;
/** an orbit's or a spin's keyframes are this far apart round it, degrees */
const KEY_STEP_DEG = 45;
/** and the path between them is drawn in steps no longer than this */
const ARC_STEP_DEG = 5;
/** a walkthrough looks this far ahead along its path, mm, at most a third of the path */
const LOOK_AHEAD = 2000;

const TYPE_CODE: Record<PathType, number> = { fly: 0, walk: 1, orbit: 2 };
const TYPE_NAME: readonly PathType[] = ["fly", "walk", "orbit"];

const rad = (deg: number): number => (deg * Math.PI) / 180;
const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const len = (a: V3): number => Math.hypot(a.x, a.y, a.z);
const lerp = (a: V3, b: V3, t: number): V3 => add(a, scale(sub(b, a), t));
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// ---- the module's encoding ----

/** A path's points as x y z numbers a vertex. */
function pointsOf(p: { readonly points: readonly V3[] }): Float64Array {
  const n = p.points.length;
  const f = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const q = p.points[i]!;
    f[i * 3] = q.x;
    f[i * 3 + 1] = q.y;
    f[i * 3 + 2] = q.z;
  }
  return f;
}

/** A path's keys as seven numbers a key: at, whether it has a target, the target's x y z (0 for none), angle, speed. */
function keysOf(p: { readonly keys: readonly Keyframe[] }): Float64Array {
  const n = p.keys.length;
  const f = new Float64Array(n * 7);
  for (let i = 0; i < n; i++) {
    const k = p.keys[i]!;
    const o = i * 7;
    f[o] = k.at;
    f[o + 1] = k.target ? 1 : 0;
    f[o + 2] = k.target?.x ?? 0;
    f[o + 3] = k.target?.y ?? 0;
    f[o + 4] = k.target?.z ?? 0;
    f[o + 5] = k.angle;
    f[o + 6] = k.speed;
  }
  return f;
}

/** Whether the module is given a path: two keys or more, each at a whole vertex of it (anything else is the TypeScript's). */
function routable(p: CameraPath): boolean {
  return p.points.length >= 1 && p.keys.length >= 2 && p.keys.every((k) => Number.isInteger(k.at) && k.at >= 0 && k.at < p.points.length);
}

function camerasOf(f: Float64Array, i: number): Camera {
  const o = i * 7;
  return { eye: { x: f[o], y: f[o + 1], z: f[o + 2] }, target: { x: f[o + 3], y: f[o + 4], z: f[o + 5] }, angle: f[o + 6] };
}

/** A path the module built: its type, points and keys, in the TypeScript's shapes. */
function pathOf(o: { type: number; points: Float64Array; keys: Float64Array }): CameraPath {
  const points: V3[] = [];
  for (let i = 0; i < o.points.length; i += 3) points.push({ x: o.points[i], y: o.points[i + 1], z: o.points[i + 2] });
  const keys: Keyframe[] = [];
  for (let i = 0; i < o.keys.length; i += 7) {
    const k = o.keys;
    keys.push({ at: k[i], target: k[i + 1] !== 0 ? { x: k[i + 2], y: k[i + 3], z: k[i + 4] } : null, angle: k[i + 5], speed: k[i + 6] });
  }
  return { type: TYPE_NAME[o.type], points, keys };
}

/** A (possibly absent) box: its min and max corners as six numbers. */
function boxNumbers(box: { readonly min: V3; readonly max: V3 }): number[] {
  return [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z];
}

// ---- along, pointAt ----

/** Distances along the path to each vertex. */
export function along(points: readonly V3[]): number[] {
  const out = wasm.call(2301, [pointsOf({ points })]);
  return out !== NO_WASM ? Array.from(out as Float64Array) : alongTs(points);
}

export function alongTs(points: readonly V3[]): number[] {
  const s = [0];
  for (let i = 1; i < points.length; i++) s.push(s[i - 1] + len(sub(points[i], points[i - 1])));
  return s;
}

/** The point `d` along the polyline whose vertex distances are `s`, carried on past either end along it. */
export function pointAt(points: readonly V3[], s: readonly number[], d: number): V3 {
  if (points.length >= 1 && s.length === points.length) {
    const out = wasm.call(2302, [pointsOf({ points }), Float64Array.from(s), d]);
    if (out !== NO_WASM) {
      const f = out as Float64Array;
      return { x: f[0], y: f[1], z: f[2] };
    }
  }
  return pointAtTs(points, s, d);
}

export function pointAtTs(points: readonly V3[], s: readonly number[], d: number): V3 {
  const n = points.length;
  if (n === 1) return points[0];
  let i = 0;
  while (i < n - 2 && s[i + 1] < d) i++;
  const seg = s[i + 1] - s[i];
  return lerp(points[i], points[i + 1], seg > 0 ? (d - s[i]) / seg : 0);
}

// ---- pace, spanTime, spanDistance, locate ----

/** A keyframe's speed as a pace: 1 at 0%, 0.01 at −99%, 2 at 100%. */
const pace = (speed: number): number => 1 + clamp(speed, MIN_SPEED, MAX_SPEED) / 100;

/** Time to cover `l` with the pace going linearly from `a` to `b`. */
export function spanTime(l: number, a: number, b: number): number {
  const out = wasm.call(2304, [l, a, b]);
  return out !== NO_WASM ? (out as number) : spanTimeTs(l, a, b);
}

export function spanTimeTs(l: number, a: number, b: number): number {
  if (l <= 0) return 0;
  return Math.abs(b - a) < 1e-9 ? l / a : (l * Math.log(b / a)) / (b - a);
}

/** How far into a span of length `l` the camera is after time `t`, its pace going from `a` to `b`. */
export function spanDistance(l: number, a: number, b: number, t: number): number {
  const out = wasm.call(2305, [l, a, b, t]);
  return out !== NO_WASM ? (out as number) : spanDistanceTs(l, a, b, t);
}

export function spanDistanceTs(l: number, a: number, b: number, t: number): number {
  if (l <= 0) return 0;
  const k = (b - a) / l;
  return Math.abs(k) < 1e-12 ? a * t : (a * (Math.exp(k * t) - 1)) / k;
}

/** Where along the path, and between which keyframes, the camera is at `t` (0 to 1) of the way through in time. */
export function locate(p: CameraPath, t: number): { d: number; k: number; w: number; s: number[] } {
  const s = along(p.points);
  if (routable(p)) {
    const out = wasm.call(2303, [TYPE_CODE[p.type], pointsOf(p), keysOf(p), t]);
    if (out !== NO_WASM) {
      const f = out as Float64Array;
      return { d: f[0], k: f[1], w: f[2], s };
    }
  }
  return locateTs(p, t);
}

export function locateTs(p: CameraPath, t: number): { d: number; k: number; w: number; s: number[] } {
  const s = alongTs(p.points);
  const keys = p.keys;
  const spans = keys.slice(1).map((key, i) => {
    const l = s[key.at] - s[keys[i].at];
    return { l, a: pace(keys[i].speed), b: pace(key.speed) };
  });
  const times = spans.map((sp) => spanTimeTs(sp.l, sp.a, sp.b));
  const total = times.reduce((a, b) => a + b, 0);
  let left = clamp(t, 0, 1) * total;
  for (let k = 0; k < spans.length; k++) {
    if (left <= times[k] || k === spans.length - 1) {
      const { l, a, b } = spans[k];
      const u = clamp(spanDistanceTs(l, a, b, Math.min(left, times[k])), 0, l);
      return { d: s[keys[k].at] + u, k, w: l > 0 ? u / l : 0, s };
    }
    left -= times[k];
  }
  return { d: 0, k: 0, w: 0, s };
}

/** How far ahead a walkthrough's camera looks along its path. */
function lookAhead(total: number): number {
  return Math.min(LOOK_AHEAD, total / 3);
}

// ---- cameraAt, cameraAtMany ----

/** The camera `t` (0 to 1) of the way through the animation in time. */
export function cameraAt(p: CameraPath, t: number): Camera {
  if (routable(p)) {
    let key = pathKeyOf.get(p);
    if (key === undefined && askedOnce.has(p)) {
      // the second ask of this path object: from now on the module keeps it (see heldCameraAt)
      key = nextPathKey++;
      pathKeyOf.set(p, key);
      pathRegistry.register(p, key);
    }
    if (key !== undefined) {
      const cam = heldCameraAt(p, key, t);
      if (cam) return cam;
    } else askedOnce.add(p);
    const out = wasm.fast(2306, cameraAtInput(p, t));
    if (out !== NO_WASM) return camerasOf(out as Float64Array, 0);
  }
  return cameraAtTs(p, t);
}

// The held paths (module ops 2320 to 2322, anim_path.rs): a path object asked for a camera twice is kept in the module under a
// key, and each later camera asks by key and t, so the path's numbers (and its vertex distances and keyframe timing, worked out
// once there) cross once. A path asked once is not held: the editor builds a new path object for most asks, so it would never
// be asked again. A key is never reused; a module that does not hold a key answers -1 (the path is held again and asked once
// more). The CameraPath objects are readonly and the editor replaces them, never edits their arrays in place (checked
// 2026-12-21 in features/render); an edited path is a new object, so it gets its own key.
const HOLD_PATH_OP = 2320;
const HELD_CAMERA_OP = 2321;
const DROP_PATH_OP = 2322;
let nextPathKey = 1;
/** The key each path object was given, once it has been asked twice. */
const pathKeyOf = new WeakMap<CameraPath, number>();
/** Path objects asked once so far (not yet held). */
const askedOnce = new WeakSet<CameraPath>();
/** Lets the module drop a collected path's held copy (a key dropped twice, or never held, does nothing). */
const pathRegistry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_PATH_OP, [key]);
});
/** cameraAtHeld's input (key, t) and its answer (seven numbers, or the one number -1 when the key is not held), kept between calls. */
const HELD_IN = new Float64Array(2);
const HELD_OUT = new Float64Array(7);

/** cameraAt on a held path: the camera, or null where the module cannot answer (the caller then asks the general way). */
function heldCameraAt(p: CameraPath, key: number, t: number): Camera | null {
  HELD_IN[0] = key;
  HELD_IN[1] = t;
  let k = wasm.fastInto(HELD_CAMERA_OP, HELD_IN, HELD_OUT);
  if (k === 1) {
    // not held (yet): hold the path from its own numbers, and ask once more
    const flat = cameraAtInput(p, 0);
    if (wasm.call(HOLD_PATH_OP, [key, flat.slice(0, flat.length - 1)]) === NO_WASM) return null;
    k = wasm.fastInto(HELD_CAMERA_OP, HELD_IN, HELD_OUT);
  }
  return k === 7 ? camerasOf(HELD_OUT, 0) : null;
}

/** cameraAt's fast-lane input (fast op 2306, see anim_path.rs `fast`): type, the points' count and numbers, the keys' count and
 * numbers, t. The buffer is kept between calls; the view it returns is what the call reads. */
let camIn = new Float64Array(256);
export function cameraAtInput(p: CameraPath, t: number): Float64Array {
  const np = p.points.length * 3;
  const nk = p.keys.length * 7;
  const n = 4 + np + nk;
  if (camIn.length < n) camIn = new Float64Array(n * 2);
  const f = camIn;
  let o = 0;
  f[o++] = TYPE_CODE[p.type];
  f[o++] = np;
  for (let i = 0; i < p.points.length; i++) {
    const q = p.points[i]!;
    f[o++] = q.x;
    f[o++] = q.y;
    f[o++] = q.z;
  }
  f[o++] = nk;
  for (let i = 0; i < p.keys.length; i++) {
    const k = p.keys[i]!;
    f[o++] = k.at;
    f[o++] = k.target ? 1 : 0;
    f[o++] = k.target?.x ?? 0;
    f[o++] = k.target?.y ?? 0;
    f[o++] = k.target?.z ?? 0;
    f[o++] = k.angle;
    f[o++] = k.speed;
  }
  f[o++] = t;
  return f.subarray(0, n);
}

export function cameraAtTs(p: CameraPath, t: number): Camera {
  const keys = p.keys;
  if (keys.length < 2) {
    const key = keys[0];
    const eye = p.points[key?.at ?? 0];
    return { eye, target: key?.target ?? add(eye, { x: 1, y: 0, z: 0 }), angle: key?.angle ?? DEFAULT_ANGLE };
  }
  const { d, k, w, s } = locateTs(p, t);
  const a = keys[k];
  const b = keys[k + 1];
  const eye = pointAtTs(p.points, s, d);
  const angle = a.angle + (b.angle - a.angle) * w;
  if (a.target && b.target) return { eye, target: lerp(a.target, b.target, w), angle };
  const total = s[s.length - 1];
  let ahead = pointAtTs(p.points, s, d + lookAhead(total));
  // at the very end, along the last stretch
  if (len(sub(ahead, eye)) < 1e-6) ahead = add(eye, sub(p.points[p.points.length - 1], p.points[Math.max(0, p.points.length - 2)]));
  // a walk looks level
  const target = p.type === "walk" ? { x: ahead.x, y: ahead.y, z: eye.z } : ahead;
  return { eye, target, angle };
}

/** cameraAt over a list of times (0 to 1), in one call: the same cameras, in order. */
export function cameraAtMany(p: CameraPath, times: readonly number[]): Camera[] {
  if (routable(p) && times.length > 0) {
    const out = wasm.call(2307, [TYPE_CODE[p.type], pointsOf(p), keysOf(p), Float64Array.from(times)]);
    if (out !== NO_WASM) {
      const f = out as Float64Array;
      return times.map((_, i) => camerasOf(f, i));
    }
  }
  return cameraAtManyTs(p, times);
}

export function cameraAtManyTs(p: CameraPath, times: readonly number[]): Camera[] {
  return times.map((t) => cameraAtTs(p, t));
}

// ---- keyframes ----

/** The time (0 to 1) at which the camera reaches keyframe `k`. */
export function keyTime(p: CameraPath, k: number): number {
  const s = along(p.points);
  const keys = p.keys;
  let before = 0;
  let total = 0;
  for (let i = 1; i < keys.length; i++) {
    const tm = spanTime(s[keys[i].at] - s[keys[i - 1].at], pace(keys[i - 1].speed), pace(keys[i].speed));
    if (i <= k) before += tm;
    total += tm;
  }
  return total > 0 ? before / total : 0;
}

/** The keyframe the camera is on at `t`, if it is on one. */
export function keyAt(p: CameraPath, t: number): number | null {
  if (routable(p)) {
    const out = wasm.call(2308, [TYPE_CODE[p.type], pointsOf(p), keysOf(p), t]);
    if (out !== NO_WASM) {
      const k = out as number;
      return k < 0 ? null : k;
    }
  }
  return keyAtTs(p, t);
}

export function keyAtTs(p: CameraPath, t: number): number | null {
  for (let k = 0; k < p.keys.length; k++) if (Math.abs(keyTime(p, k) - t) < 1e-6) return k;
  return null;
}

// ---- arc, orbitPath, walkPath ----

/** Points `at` 0 to `sweep` degrees, in steps that land on every `keyStep`; with the indices of those that are keyframes. */
export function arc(sweep: number, keyStep: number, at: (deg: number) => V3): { points: V3[]; keyIdx: number[] } {
  const out = wasm.call(2309, [sweep, keyStep]);
  if (out === NO_WASM) return arcTs(sweep, keyStep, at);
  const o = out as { deg: Float64Array; keys: number[] };
  return { points: Array.from(o.deg, (d) => at(d)), keyIdx: Array.from(o.keys) };
}

export function arcTs(sweep: number, keyStep: number, at: (deg: number) => V3): { points: V3[]; keyIdx: number[] } {
  const spans = Math.max(1, Math.round(Math.abs(sweep) / keyStep));
  const per = Math.max(1, Math.ceil(Math.abs(sweep) / spans / ARC_STEP_DEG));
  const points: V3[] = [];
  const keyIdx: number[] = [];
  for (let i = 0; i <= spans * per; i++) {
    if (i % per === 0) keyIdx.push(points.length);
    points.push(at((sweep * i) / (spans * per)));
  }
  return { points, keyIdx };
}

/** Create Orbit Path: the camera going `degrees` round `centre` from `start`, at `start`'s height and
 *  distance, looking at the centre, keyframes evenly round it. */
export function orbitPath(centre: V3, start: V3, degrees: number, angle: number, type: PathType): CameraPath {
  const out = wasm.call(2310, [[centre.x, centre.y, centre.z], [start.x, start.y, start.z], degrees, angle, TYPE_CODE[type]]);
  return out !== NO_WASM ? pathOf(out as { type: number; points: Float64Array; keys: Float64Array }) : orbitPathTs(centre, start, degrees, angle, type);
}

export function orbitPathTs(centre: V3, start: V3, degrees: number, angle: number, type: PathType): CameraPath {
  const r = Math.hypot(start.x - centre.x, start.y - centre.y);
  const from = Math.atan2(start.y - centre.y, start.x - centre.x);
  const { points, keyIdx } = arcTs(degrees, KEY_STEP_DEG, (deg) => ({
    x: centre.x + r * Math.cos(from + rad(deg)),
    y: centre.y + r * Math.sin(from + rad(deg)),
    z: start.z,
  }));
  return { type, points, keys: keyIdx.map((at) => ({ at, target: centre, angle, speed: 0 })) };
}

/** Where a spin's camera stands: the centre of the box, how far off it stands, and the way round and the height, in degrees
 *  (op 2316 in the module; spinSetupTs otherwise). `margin` is the spin's margin over the sphere that fits the picture. */
const SPIN_IN = new Float64Array(12);
export function spinSetup(min: readonly number[], max: readonly number[], position: readonly number[], fov: number, aspect: number, margin: number): { centre: V3; distance: number; from: number; rise: number } {
  // the fast lane (2026-12-21): the twelve numbers in a kept buffer, the six back as a new array
  for (let i = 0; i < 3; i++) {
    SPIN_IN[i] = min[i]!;
    SPIN_IN[3 + i] = max[i]!;
    SPIN_IN[6 + i] = position[i]!;
  }
  SPIN_IN[9] = fov;
  SPIN_IN[10] = aspect;
  SPIN_IN[11] = margin;
  const out = wasm.fast(2316, SPIN_IN);
  if (out === NO_WASM) return spinSetupTs(min, max, position, fov, aspect, margin);
  const f = out;
  return { centre: { x: f[0]!, y: f[1]!, z: f[2]! }, distance: f[3]!, from: f[4]!, rise: f[5]! };
}

/** spinSetup in TypeScript alone: the fallback where the module is not in use. */
export function spinSetupTs(min: readonly number[], max: readonly number[], position: readonly number[], fov: number, aspect: number, margin: number): { centre: V3; distance: number; from: number; rise: number } {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const deg = (r: number): number => (r * 180) / Math.PI;
  const centre = { x: (min[0]! + max[0]!) / 2, y: (min[1]! + max[1]!) / 2, z: (min[2]! + max[2]!) / 2 };
  const radius = Math.max(Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!) / 2, 1);
  // far enough off that the selection's sphere fits the narrower way across the picture
  const halfV = rad(fov / 2);
  const halfH = Math.atan(Math.tan(halfV) * aspect);
  const distance = (radius / Math.sin(Math.min(halfV, halfH))) * margin;
  const off = [position[0]! - centre.x, position[1]! - centre.y, position[2]! - centre.z];
  const flat = Math.hypot(off[0]!, off[1]!);
  const from = flat > 1e-6 ? Math.atan2(off[1]!, off[0]!) : -Math.PI / 2;
  // from the view's height above it (between 15° and 60°), down to as far below and back
  const rise = Math.min(rad(60), Math.max(rad(15), Math.atan2(off[2]!, flat)));
  return { centre, distance, from: deg(from), rise: deg(rise) };
}

/** Create Spin Path: the camera once round `centre` at `distance`, from `from`° round and `rise`°
 *  above it down to as far below and back, so each side shows, looking at the centre. */
const SPIN_PATH_IN = new Float64Array(7);
const SPIN_PATH_OUT = new Float64Array(320);
export function spinPath(centre: V3, distance: number, from: number, rise: number, angle: number): CameraPath {
  // the fast lane (2317, anim_path.rs): the seven numbers in, the path flat out (285 numbers for the full turn), read into the objects
  SPIN_PATH_IN[0] = centre.x;
  SPIN_PATH_IN[1] = centre.y;
  SPIN_PATH_IN[2] = centre.z;
  SPIN_PATH_IN[3] = distance;
  SPIN_PATH_IN[4] = from;
  SPIN_PATH_IN[5] = rise;
  SPIN_PATH_IN[6] = angle;
  const k = wasm.fastInto(2317, SPIN_PATH_IN, SPIN_PATH_OUT);
  return k > 0 && k <= SPIN_PATH_OUT.length ? pathOfFlat(SPIN_PATH_OUT) : spinPathTs(centre, distance, from, rise, angle);
}

/** A path the fast lane laid out flat (its type, its points' count and numbers, its keys' count and numbers): the path in the TypeScript's shapes. */
function pathOfFlat(f: Float64Array): CameraPath {
  const np = f[1]!;
  const points: V3[] = [];
  for (let i = 0; i < np; i += 3) points.push({ x: f[2 + i]!, y: f[3 + i]!, z: f[4 + i]! });
  const nk = f[2 + np]!;
  const o = 3 + np;
  const keys: Keyframe[] = [];
  for (let i = 0; i < nk; i += 7) {
    keys.push({ at: f[o + i]!, target: f[o + i + 1] !== 0 ? { x: f[o + i + 2]!, y: f[o + i + 3]!, z: f[o + i + 4]! } : null, angle: f[o + i + 5]!, speed: f[o + i + 6]! });
  }
  return { type: TYPE_NAME[f[0]!]!, points, keys };
}

export function spinPathTs(centre: V3, distance: number, from: number, rise: number, angle: number): CameraPath {
  const { points, keyIdx } = arcTs(360, KEY_STEP_DEG, (deg) => {
    const up = rad(rise * Math.cos(rad(deg)));
    return {
      x: centre.x + distance * Math.cos(up) * Math.cos(rad(from + deg)),
      y: centre.y + distance * Math.cos(up) * Math.sin(rad(from + deg)),
      z: centre.z + distance * Math.sin(up),
    };
  });
  return { type: "fly", points, keys: keyIdx.map((at) => ({ at, target: centre, angle, speed: 0 })) };
}

/** How far a camera with view angle `angle` stands from a ball of `radius` to have it fill the view. */
export function fitDistance(radius: number, angle: number): number {
  FIT_IN[0] = radius;
  FIT_IN[1] = angle;
  const out = wasm.fastNumber(2315, FIT_IN);
  return out !== NO_WASM ? out : fitDistanceTs(radius, angle);
}
/** fitDistance's two numbers for the fast lane, kept from call to call. */
const FIT_IN = new Float64Array(2);

export function fitDistanceTs(radius: number, angle: number): number {
  return (radius / Math.sin(rad(Math.min(MAX_ANGLE, Math.max(MIN_ANGLE, angle))) / 2)) * 1.1;
}

/** Create Walkthrough Path from Selection: the camera along `points`, keyframes on the vertices
 *  `corners` (the corners, and each curve's apex), looking ahead. */
export function walkPath(points: readonly V3[], corners: readonly number[], type: "walk" | "fly", angle: number, model?: { readonly min: V3; readonly max: V3 } | null): CameraPath {
  const routed =
    points.length >= 1 && corners.every(Number.isInteger)
      ? wasm.call(2311, [pointsOf({ points }), Float64Array.from(corners), TYPE_CODE[type], angle, model ? 1 : 0, ...(model ? boxNumbers(model) : [0, 0, 0, 0, 0, 0])])
      : NO_WASM;
  return routed !== NO_WASM ? pathOf(routed as { type: number; points: Float64Array; keys: Float64Array }) : walkPathTs(points, corners, type, angle, model);
}

export function walkPathTs(points: readonly V3[], corners: readonly number[], type: "walk" | "fly", angle: number, model?: { readonly min: V3; readonly max: V3 } | null): CameraPath {
  const at = [...new Set([0, ...corners, points.length - 1])].filter((i) => i >= 0 && i < points.length).sort((a, b) => a - b);
  // a route that runs beside the model, not through it, looks at the model: looking ahead along it would show mostly sky
  const look = model && !runsThroughTs(points, model) ? { x: (model.min.x + model.max.x) / 2, y: (model.min.y + model.max.y) / 2, z: type === "walk" ? points[0].z : (model.min.z + model.max.z) / 2 } : null;
  return { type, points: [...points], keys: at.map((i) => ({ at: i, target: look, angle, speed: 0 })) };
}

// ---- routeTooClose, runsThrough ----

/**
 * How near a route that runs beside the model gets, and how far out the whole model fits in a picture
 * `angle` degrees across (it looks at the model's middle); null when the route runs through the model or
 * keeps that far off. Distances in mm, to the model's outline in plan.
 */
/** The pieces a segment of length `l` is cut into to test it: none for NaN, one for an infinite length (the loops would never end). */
function pieces(l: number): number {
  const n = Math.max(1, Math.ceil(l / 100));
  return Number.isNaN(n) ? 0 : Number.isFinite(n) ? n : 1;
}

export function routeTooClose(points: readonly V3[], model: { readonly min: V3; readonly max: V3 }, angle: number): { readonly near: number; readonly need: number } | null {
  if (points.length >= 1) {
    const out = wasm.call(2312, [pointsOf({ points }), ...boxNumbers(model), angle]);
    if (out !== NO_WASM) {
      const f = out as Float64Array;
      return f.length === 0 ? null : { near: f[0], need: f[1] };
    }
  }
  return routeTooCloseTs(points, model, angle);
}

export function routeTooCloseTs(points: readonly V3[], model: { readonly min: V3; readonly max: V3 }, angle: number): { readonly near: number; readonly need: number } | null {
  if (runsThroughTs(points, model)) return null;
  const span = Math.max(model.max.x - model.min.x, model.max.y - model.min.y);
  const need = span / 2 / Math.tan(rad(clamp(angle, MIN_ANGLE, MAX_ANGLE)) / 2);
  const samples: V3[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const n = pieces(len(sub(points[i], points[i - 1])));
    for (let k = 1; k <= n; k++) samples.push(lerp(points[i - 1], points[i], k / n));
  }
  let near = Infinity;
  for (const q of samples) near = Math.min(near, Math.hypot(Math.max(model.min.x - q.x, 0, q.x - model.max.x), Math.max(model.min.y - q.y, 0, q.y - model.max.y)));
  return near < need ? { near, need } : null;
}

/** Whether the polyline `points` passes through the plan of `box` (its height ignored). */
export function runsThrough(points: readonly V3[], box: { readonly min: V3; readonly max: V3 }): boolean {
  const out = wasm.call(2313, [pointsOf({ points }), ...boxNumbers(box)]);
  return out !== NO_WASM ? (out as number) !== 0 : runsThroughTs(points, box);
}

export function runsThroughTs(points: readonly V3[], box: { readonly min: V3; readonly max: V3 }): boolean {
  const inside = (p: V3): boolean => p.x >= box.min.x && p.x <= box.max.x && p.y >= box.min.y && p.y <= box.max.y;
  for (let i = 0; i < points.length; i++) {
    if (inside(points[i])) return true;
    if (i === 0) continue;
    const n = pieces(len(sub(points[i], points[i - 1])));
    for (let k = 1; k < n; k++) if (inside(lerp(points[i - 1], points[i], k / n))) return true;
  }
  return false;
}

/** A path as the module takes it: its type code, its points and its keys (the first three inputs of ops 2302 to 2308 and 2306 to 2307). */
export function pathArgs(p: CameraPath): [number, Float64Array, Float64Array] {
  return [TYPE_CODE[p.type], pointsOf(p), keysOf(p)];
}
