// Model › Create Animation's camera paths as plain numbers (animationPathObject.ts is the object,
// playing it and its keyframes; movie.ts the commands and the movie): where the camera is and what it looks at a fraction of the way through an
// animation path. A path is a polyline of eye points, millimetres in the model, with keyframes on
// some of its vertices (always the first and the last). The camera moves along it at the pace the
// keyframes' speeds set and looks at their look-to points, or, when they have none (a walkthrough
// from a path object), a little way ahead along the path. Vectorworks doesn't publish how it eases
// between keyframes; these are Rodeo's readings of its help. Pure.
//
// The maths (the camera along a path, the keyframes' times, the orbit, the walkthrough, the route's clearance) is the geom
// package's (packages/geom/src/animationPath.ts, run by geom.wasm once it is in use); this file keeps the keyframe edits,
// the spin and the saved views, and the record's text, and re-exports the maths for its callers.

import { along, arc, cameraAt, keyAt, locate, MAX_ANGLE, MIN_ANGLE, MIN_SPEED, MAX_SPEED, type Camera, type CameraPath, type Keyframe, type V3 } from "@rodeo.build/geom/animationPath";
export { cameraAt, keyAt, keyTime, orbitPath, routeTooClose, runsThrough, walkPath, MAX_ANGLE, MIN_ANGLE, MIN_SPEED, MAX_SPEED, DEFAULT_ANGLE } from "@rodeo.build/geom/animationPath";
export type { Camera, CameraPath, Keyframe, PathType, V3 } from "@rodeo.build/geom/animationPath";

const rad = (deg: number): number => (deg * Math.PI) / 180;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Length: the path's length. */
export function pathLength(p: CameraPath): number {
  const s = along(p.points);
  return s[s.length - 1];
}

/** Add Keyframe: a keyframe where the camera is at `t`, the path getting a vertex there; null when it's on one. */
export function addKeyframe(p: CameraPath, t: number): CameraPath | null {
  if (keyAt(p, t) !== null || p.keys.length < 2) return null;
  const cam = cameraAt(p, t);
  const { d, k, w, s } = locate(p, t);
  let i = 0;
  while (i < p.points.length - 2 && s[i + 1] < d) i++;
  const onVertex = Math.abs(s[i + 1] - d) < 1e-6 ? i + 1 : Math.abs(s[i] - d) < 1e-6 ? i : -1;
  const points = onVertex >= 0 ? p.points : [...p.points.slice(0, i + 1), cam.eye, ...p.points.slice(i + 1)];
  const at = onVertex >= 0 ? onVertex : i + 1;
  const shift = (key: Keyframe): Keyframe => (onVertex < 0 && key.at > i ? { ...key, at: key.at + 1 } : key);
  const a = p.keys[k];
  const b = p.keys[k + 1];
  const target = a.target && b.target ? cam.target : null;
  const speed = Math.round(a.speed + (b.speed - a.speed) * w);
  const key: Keyframe = { at, target, angle: cam.angle, speed };
  const keys = [...p.keys.slice(0, k + 1).map(shift), key, ...p.keys.slice(k + 1).map(shift)];
  return { ...p, points, keys };
}

/** Delete Keyframe: keyframe `k` gone (the path keeps its shape); null for the first or last. */
export function deleteKeyframe(p: CameraPath, k: number): CameraPath | null {
  if (k <= 0 || k >= p.keys.length - 1) return null;
  return { ...p, keys: p.keys.filter((_, i) => i !== k) };
}

/** Keyframe `k` with its view angle or speed changed, each kept in its range. */
export function setKeyframe(p: CameraPath, k: number, change: { angle?: number; speed?: number }): CameraPath {
  const keys = p.keys.map((key, i) =>
    i !== k
      ? key
      : {
          ...key,
          angle: change.angle === undefined ? key.angle : clamp(change.angle, MIN_ANGLE, MAX_ANGLE),
          speed: change.speed === undefined ? key.speed : clamp(Math.round(change.speed), MIN_SPEED, MAX_SPEED),
        },
  );
  return { ...p, keys };
}

/** Create Spin Path: the camera once round `centre` at `distance`, from `from`° round and `rise`°
 *  above it down to as far below and back, so each side shows, looking at the centre. */
export function spinPath(centre: V3, distance: number, from: number, rise: number, angle: number): CameraPath {
  const { points, keyIdx } = arc(360, 45, (deg) => {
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
  return (radius / Math.sin(rad(clamp(angle, MIN_ANGLE, MAX_ANGLE)) / 2)) * 1.1;
}

/** Create Walkthrough Path from Saved Views: the camera going straight from each view's eye to the next. */
export function viewsPath(cameras: readonly Camera[]): CameraPath {
  return {
    type: "fly",
    points: cameras.map((c) => c.eye),
    keys: cameras.map((c, at) => ({ at, target: c.target, angle: clamp(c.angle, MIN_ANGLE, MAX_ANGLE), speed: 0 })),
  };
}

/** A path written as text for its record, millimetres to a tenth. */
export function writePath(p: CameraPath): string {
  const n = (v: number): string => String(Math.round(v * 10) / 10);
  const pt = (q: V3): string => `${n(q.x)} ${n(q.y)} ${n(q.z)}`;
  const keys = p.keys.map((k) => `${k.at} ${k.target ? pt(k.target) : "- - -"} ${n(k.angle)} ${k.speed}`);
  return [p.type, p.points.map(pt).join(","), keys.join(",")].join(";");
}

/** A path read back from `writePath`'s text; null when it doesn't read as one. */
export function readPath(text: string): CameraPath | null {
  const [type, pts, ks] = text.split(";");
  if (type !== "fly" && type !== "walk" && type !== "orbit") return null;
  const nums = (s: string): number[] => s.trim().split(/\s+/).map(Number);
  const points = (pts ?? "").split(",").filter(Boolean).map((s): V3 => {
    const [x, y, z] = nums(s);
    return { x, y, z };
  });
  const keys = (ks ?? "").split(",").filter(Boolean).map((s): Keyframe => {
    const f = s.trim().split(/\s+/);
    const target = f[1] === "-" ? null : { x: Number(f[1]), y: Number(f[2]), z: Number(f[3]) };
    return { at: Number(f[0]), target, angle: Number(f[4]), speed: Number(f[5]) };
  });
  const ok =
    points.length >= 1 &&
    points.every((q) => [q.x, q.y, q.z].every(Number.isFinite)) &&
    keys.length >= 1 &&
    keys.every((k, i) => Number.isInteger(k.at) && k.at >= 0 && k.at < points.length && (i === 0 || k.at > keys[i - 1].at) && Number.isFinite(k.angle) && Number.isFinite(k.speed));
  return ok ? { type, points, keys } : null;
}

