// What Rodeo draws in 3D for a Landmark object it draws again: a tree's or plant's canopy and trunk, a
// hardscape's slab, a landscape area's bed. Faces as addMeshes takes them (flat x, y, z triples, mm), kept
// apart from the page so they run in a check. The faces and areas run in site.wasm (module 6, ops 601 to 607,
// ../rust/src/landmark.rs) when it is in use, else in the TypeScript bodies named *Ts.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { flatPts2 } from "./siteModelShapes.ts";
import { wasm } from "./wasm.ts";

/** steps round a canopy or trunk, and up a canopy */
const ROUND = 16;
const UP = 8;

/**
 * The module's faces: one flat list of coordinates and the count of numbers in each face, rebuilt as the faces (a plain
 * loop: Array.from over a subarray per face cost about four times the rest of the call).
 */
function facesOf(out: unknown): number[][] {
  const [flat, lens] = out as [Float64Array, Uint32Array];
  const faces: number[][] = [];
  let at = 0;
  for (let k = 0; k < lens.length; k++) {
    const n = lens[k];
    const face = new Array<number>(n);
    for (let j = 0; j < n; j++) face[j] = flat[at + j];
    faces.push(face);
    at += n;
  }
  return faces;
}

/**
 * An ellipsoid's faces: `rx` and `ry` across (turned `turn` radians), from `z0` up to `z1`, round `at`.
 * Empty when it has no size.
 */
export function canopyFaces(at: Pt, rx: number, ry: number, turn: number, z0: number, z1: number): number[][] {
  const out = wasm.call(601, [at.x, at.y, rx, ry, turn, z0, z1]);
  return out !== NO_WASM ? facesOf(out) : canopyFacesTs(at, rx, ry, turn, z0, z1);
}

/** canopyFaces, in TypeScript. */
export function canopyFacesTs(at: Pt, rx: number, ry: number, turn: number, z0: number, z1: number): number[][] {
  if (!(rx > 0) || !(ry > 0) || !(z1 > z0)) return [];
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const rz = (z1 - z0) / 2;
  const mid = z0 + rz;
  const point = (i: number, j: number): number[] => {
    const phi = (Math.PI * j) / UP;
    const theta = (2 * Math.PI * i) / ROUND;
    const x = rx * Math.sin(phi) * Math.cos(theta);
    const y = ry * Math.sin(phi) * Math.sin(theta);
    return [at.x + x * c - y * s, at.y + x * s + y * c, mid - rz * Math.cos(phi)];
  };
  const faces: number[][] = [];
  for (let j = 0; j < UP; j++) {
    for (let i = 0; i < ROUND; i++) {
      const [a, b, d, e] = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
      // the poles' rings close on a point: triangles there
      if (j === 0) faces.push([...a, ...d, ...e]);
      else if (j === UP - 1) faces.push([...a, ...b, ...d]);
      else faces.push([...a, ...b, ...d, ...e]);
    }
  }
  return faces;
}

/** A round post's faces: radius `r` at `at`, from `z0` up to `z1`, its ends closed. Empty when it has no size. */
export function trunkFaces(at: Pt, r: number, z0: number, z1: number): number[][] {
  const out = wasm.call(602, [at.x, at.y, r, z0, z1]);
  return out !== NO_WASM ? facesOf(out) : trunkFacesTs(at, r, z0, z1);
}

/** trunkFaces, in TypeScript. */
export function trunkFacesTs(at: Pt, r: number, z0: number, z1: number): number[][] {
  if (!(r > 0) || !(z1 > z0)) return [];
  const ring = Array.from({ length: ROUND }, (_, i) => ({ x: at.x + r * Math.cos((2 * Math.PI * i) / ROUND), y: at.y + r * Math.sin((2 * Math.PI * i) / ROUND) }));
  return prismFacesTs(ring, z0, z1);
}

/** A flat-topped slab's faces: `ring` (either way round) from `z0` up to `z1`, top, bottom and sides. */
export function prismFaces(ring: readonly Pt[], z0: number, z1: number): number[][] {
  const out = wasm.call(603, [flatPts2(ring), z0, z1]);
  return out !== NO_WASM ? facesOf(out) : prismFacesTs(ring, z0, z1);
}

/** prismFaces, in TypeScript. */
export function prismFacesTs(ring: readonly Pt[], z0: number, z1: number): number[][] {
  if (ring.length < 3 || !(z1 > z0)) return [];
  const up = signedAreaTs(ring) > 0 ? ring : [...ring].reverse();
  const top = up.flatMap((p) => [p.x, p.y, z1]);
  const bottom = [...up].reverse().flatMap((p) => [p.x, p.y, z0]);
  const sides = up.map((p, i) => {
    const q = up[(i + 1) % up.length];
    return [p.x, p.y, z0, q.x, q.y, z0, q.x, q.y, z1, p.x, p.y, z1];
  });
  return [top, bottom, ...sides];
}

/** A flat face over `ring` at `z`, facing up. */
export function bedFace(ring: readonly Pt[], z: number): number[][] {
  const out = wasm.call(604, [flatPts2(ring), z]);
  return out !== NO_WASM ? facesOf(out) : bedFaceTs(ring, z);
}

/** bedFace, in TypeScript. */
export function bedFaceTs(ring: readonly Pt[], z: number): number[][] {
  if (ring.length < 3) return [];
  const up = signedAreaTs(ring) > 0 ? ring : [...ring].reverse();
  return [up.flatMap((p) => [p.x, p.y, z])];
}

/** the area inside a ring, positive when it runs anticlockwise */
export function signedArea(ring: readonly Pt[]): number {
  const out = wasm.call(605, [flatPts2(ring)]);
  return out !== NO_WASM ? (out as number) : signedAreaTs(ring);
}

/** signedArea, in TypeScript. */
export function signedAreaTs(ring: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** the length round a ring */
export function perimeter(ring: readonly Pt[]): number {
  const out = wasm.call(606, [flatPts2(ring)]);
  return out !== NO_WASM ? (out as number) : perimeterTs(ring);
}

/** perimeter, in TypeScript. */
export function perimeterTs(ring: readonly Pt[]): number {
  let n = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    n += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return n;
}

/** The absolute signed area of each ring, in one call (a schedule's areas, one per object), op 607 in site.wasm. */
export function absAreas(rings: readonly (readonly Pt[])[]): number[] {
  const counts = new Float64Array(rings.length);
  let total = 0;
  for (let i = 0; i < rings.length; i++) {
    counts[i] = rings[i].length;
    total += rings[i].length;
  }
  const pts = new Float64Array(total * 2);
  let at = 0;
  for (let k = 0; k < rings.length; k++) {
    const r = rings[k];
    for (let i = 0; i < r.length; i++) {
      pts[at++] = r[i].x;
      pts[at++] = r[i].y;
    }
  }
  const out = wasm.call(607, [pts, counts]);
  return out === NO_WASM ? absAreasTs(rings) : Array.from(out as Float64Array);
}

/**
 * The absolute signed area of each ring, from each ring's flat x, y pairs (outlineOf makes them once, with the ring): one
 * call (op 607 in site.wasm), with no flattening of objects. Same values as absAreas, to the bit.
 */
/**
 * The key each flat ring is held under in site.wasm (ops 609 to 611). A flat is fixed for its outline's life (see
 * outlineOf), so its key is kept on the flat itself; keys are never reused, so a module that lost a ring can only answer
 * "not held", never another's.
 */
let nextRingKey = 1;

/** Drops a ring's copy in the module once its flat is collected (an explicit drop is never needed; the copy follows the flat). */
const ringRegistry = new FinalizationRegistry<number>((key) => {
  wasm.call(611, [key]);
});

/** A flat ring with its key on it: a property read is much cheaper than a WeakMap lookup per ring on every read. */
type KeyedRing = Float64Array & { heldKey?: number };

function ringKeyOf(flat: Float64Array): number {
  const ring = flat as KeyedRing;
  if (ring.heldKey === undefined) {
    ring.heldKey = nextRingKey++;
    ringRegistry.register(flat, ring.heldKey);
  }
  return ring.heldKey;
}

/**
 * The absolute signed area of each ring, from its flat x, y pairs, with each ring held in the module under its key: a read
 * sends the keys (4 bytes a ring) and the module sums the rings it holds (op 610). A key it does not hold (the rings were
 * never held, or the module was renewed since) answers -1; then every ring is held again and summed in the same call
 * (op 609). Same values as absAreasFlatTs, to the bit.
 */
export function absAreasFlat(flats: readonly Float64Array[]): number[] {
  const keys = new Uint32Array(flats.length);
  for (let i = 0; i < flats.length; i++) keys[i] = ringKeyOf(flats[i]);
  const areas = wasm.call(610, [keys]);
  if (areas !== NO_WASM && typeof areas !== "number") return Array.from(areas as Float64Array);
  return holdAndAreas(flats, keys) ?? absAreasFlatTs(flats);
}

/** Holds each ring under its key (copied once into a room of the module's memory, at an 8-byte boundary) and sums them. */
function holdAndAreas(flats: readonly Float64Array[], keys: Uint32Array): number[] | null {
  const counts = new Float64Array(flats.length);
  let total = 0;
  for (let i = 0; i < flats.length; i++) {
    counts[i] = flats[i].length / 2;
    total += flats[i].length;
  }
  const room = wasm.room(total * 8 + 8);
  if (!room) return null;
  const base = (8 - (room.at % 8)) % 8;
  let at = base;
  for (const f of flats) {
    room.view.set(new Uint8Array(f.buffer, f.byteOffset, f.byteLength), at);
    at += f.byteLength;
  }
  const out = wasm.call(609, [room.at + base, total, keys, counts]);
  room.free();
  return out === NO_WASM || typeof out === "number" ? null : Array.from(out as Float64Array);
}

/** absAreasFlat, in TypeScript: signedAreaTs's order of operations on the flat pairs. */
export function absAreasFlatTs(flats: readonly Float64Array[]): number[] {
  return flats.map((f) => {
    const n = f.length / 2;
    let a = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      a += f[2 * i] * f[2 * j + 1] - f[2 * j] * f[2 * i + 1];
    }
    return Math.abs(a / 2);
  });
}

/** absAreas, in TypeScript. */
export function absAreasTs(rings: readonly (readonly Pt[])[]): number[] {
  return rings.map((r) => Math.abs(signedAreaTs(r)));
}
