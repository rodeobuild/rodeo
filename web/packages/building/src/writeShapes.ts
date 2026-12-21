// The pure geometry the building writer (src/app/buildingWrite.ts) works out from a building model, as plain numbers: a body's
// area, a face's place on its material's picture (boxUvs), whether two elements' corners lie alike (alikeCorners, and the first
// alike of a list), the frames an element may stand in (framesOf), an element's bodies in its own frame (ownBodies), and each
// opening's hole in its wall (openingHoles). building.wasm's ops 4201 to 4206 (rust/src/write_shapes.rs, module 42) give the same
// values to the bit, one call per batch the writer makes; the TypeScript bodies below run when the module is not in use or hands
// the call over. A slab's outline with its holes joined (slabRing) keeps its sign test here and the joining in geom's joinHoles.

import type { Pt } from "@rodeo.build/vwx";
import type { Body, Placement } from "@rodeo.build/vwx/building";
import { joinHoles } from "@rodeo.build/geom/surfaceBooleans";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { faceAt } from "./kit.ts";

/** A texture's three numbers as the writer reads them: its width, height and rotation (degrees). */
export interface TextureSize {
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
}

/** A body's frame: where its origin lies, its turn (radians), and whether its own x runs backwards. */
export interface BodyFrame {
  readonly at: Placement["at"];
  readonly turn: number;
  readonly mirror: boolean;
}

/** A frame an element may stand in, with its turn and mirror (framesOf gives these in order). */
export interface Turned {
  readonly turn: number;
  readonly mirror: boolean;
}

/** How far apart two elements' corners may lie and the elements still be one symbol (mm): readers' geometry is often single precision. */
export const ALIKE = 1;

/** One opening as the hole is read from: its wall's start and end and foot, and its own place, width, height and sill. */
export interface OpeningIn {
  readonly wallStart: Pt;
  readonly wallEnd: Pt;
  readonly wallBottom: number;
  readonly at: Pt;
  readonly width: number;
  readonly height: number;
  readonly sill: number;
}

/** The fast lane's buffers, kept by length (made once per length, then reused: no array per call). Longer ones are made fresh. */
const fastInBufs: Float64Array[] = [];
const fastOutBufs: Float64Array[] = [];
function keptBuf(bufs: Float64Array[], n: number): Float64Array {
  if (n > 4096) return new Float64Array(n);
  return (bufs[n] ??= new Float64Array(n));
}

// ---- areaOf ----

/** A body's area (mm²): its faces' summed, each by its corners (Newell's). */
export function areaOfTs(body: Body): number {
  const { xyz, starts } = body;
  let sum = 0;
  for (let i = 0; i + 1 < starts.length; i++) {
    const base = starts[i];
    const len = starts[i + 1] - base;
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k + 2 < len; k += 3) {
      const a = base + k;
      const c = base + ((k + 3) % len);
      x += (xyz[a + 1] - xyz[c + 1]) * (xyz[a + 2] + xyz[c + 2]);
      y += (xyz[a + 2] - xyz[c + 2]) * (xyz[a] + xyz[c]);
      z += (xyz[a] - xyz[c]) * (xyz[a + 1] + xyz[c + 1]);
    }
    sum += Math.hypot(x, y, z) / 2;
  }
  return sum;
}

/** The areas of many bodies (mm² each): one call to building.wasm (op 4201) for the whole list. */
export function areasOf(bodies: readonly Body[]): number[] {
  if (!bodies.length) return [];
  let total = 0;
  let faces = 0;
  for (const b of bodies) {
    total += b.xyz.length;
    faces += b.starts.length;
  }
  // the fast lane (op 4201): the body count, each body's counts, its starts (offset) and the numbers joined, in one buffer
  const B = bodies.length;
  const fastIn = keptBuf(fastInBufs, 1 + 2 * B + faces + total);
  fastIn[0] = B;
  {
    let xo = 0;
    let so = 0;
    const base = 1 + 2 * B;
    for (let j = 0; j < B; j++) {
      const b = bodies[j]!;
      fastIn[1 + 2 * j] = b.starts.length;
      fastIn[2 + 2 * j] = b.xyz.length;
      for (let i = 0; i < b.starts.length; i++) fastIn[base + so + i] = b.starts[i]! + xo;
      fastIn.set(b.xyz, base + faces + xo);
      xo += b.xyz.length;
      so += b.starts.length;
    }
  }
  const fastOut = keptBuf(fastOutBufs, B);
  if (wasm.fastInto(4201, fastIn, fastOut) === B) {
    const res: number[] = new Array(B);
    for (let j = 0; j < B; j++) res[j] = fastOut[j]!;
    return res;
  }
  const xyz = new Float64Array(total);
  const starts = new Float64Array(faces);
  // each body's count of starts and of numbers, so the module reads past a body's end as the TypeScript does
  const meta = new Float64Array(bodies.length * 2);
  let at = 0;
  let at2 = 0;
  bodies.forEach((b, j) => {
    xyz.set(b.xyz, at);
    for (let i = 0; i < b.starts.length; i++) starts[at2 + i] = b.starts[i] + at;
    meta[2 * j] = b.starts.length;
    meta[2 * j + 1] = b.xyz.length;
    at += b.xyz.length;
    at2 += b.starts.length;
  });
  const out = wasm.call(4201, [xyz, starts, meta]);
  return out === NO_WASM ? bodies.map(areaOfTs) : (out as number[]);
}

// ---- boxUvs ----

/**
 * A face's place on its material's picture, (u, v) at each corner as fractions of one copy of it:
 * the face's corners on the plane it faces most (plan for a level face, else the upright plane
 * across x or y), turned by the texture's rotation and divided by its size.
 */
export function boxUvsTs(face: readonly number[], texture: TextureSize): number[] {
  let [nx, ny, nz] = [0, 0, 0];
  for (let k = 0; k + 2 < face.length; k += 3) {
    const j = (k + 3) % face.length;
    nx += (face[k + 1] - face[j + 1]) * (face[k + 2] + face[j + 2]);
    ny += (face[k + 2] - face[j + 2]) * (face[k] + face[j]);
    nz += (face[k] - face[j]) * (face[k + 1] + face[j + 1]);
  }
  const [ax, ay, az] = [Math.abs(nx), Math.abs(ny), Math.abs(nz)];
  const turn = (texture.rotation * Math.PI) / 180;
  const [c, n] = [Math.cos(turn), Math.sin(turn)];
  const out: number[] = [];
  for (let k = 0; k + 2 < face.length; k += 3) {
    const [x, y, z] = [face[k], face[k + 1], face[k + 2]];
    // along and up the plane, read the right way round from the side the face looks out of
    const [a, b] = az >= ax && az >= ay ? [x, y] : ax >= ay ? [nx >= 0 ? y : -y, z] : [ny >= 0 ? -x : x, z];
    out.push((a * c + b * n) / texture.width, (b * c - a * n) / texture.height);
  }
  return out;
}

/** Each face of a body placed on its texture (boxUvsTs per face), one call to building.wasm (op 4202) for the body. */
export function boxUvsOf(body: Body, texture: TextureSize): number[][] {
  const S = body.starts.length;
  if (S < 2) return [];
  const X = body.xyz.length;
  // each face's count of numbers, as the subarray gives it (a start past the numbers stops at them)
  const lens: number[] = [];
  for (let i = 0; i + 1 < S; i++) lens.push(Math.max(0, Math.min(body.starts[i + 1]!, X) - Math.min(body.starts[i]!, X)));
  // the fast lane (op 4202): the texture's three numbers, the count of starts, the starts, then the numbers
  if (wasm.inUse()) {
    const fastIn = keptBuf(fastInBufs, 4 + S + X);
    fastIn[0] = texture.width;
    fastIn[1] = texture.height;
    fastIn[2] = texture.rotation;
    fastIn[3] = S;
    fastIn.set(body.starts, 4);
    fastIn.set(body.xyz, 4 + S);
    const fastOut = keptBuf(fastOutBufs, 2 * X);
    if (wasm.fastInto(4202, fastIn, fastOut) >= 0) {
      // the uvs come one face after another, two numbers a corner, so each face's share is its corners (floor(length / 3)) times 2
      let at = 0;
      const res: number[][] = [];
      for (let i = 0; i + 1 < S; i++) {
        const share = Math.floor(lens[i]! / 3) * 2;
        res.push(faceAt(fastOut, at, share));
        at += share;
      }
      return res;
    }
  }
  const faces: number[][] = [];
  for (let i = 0; i + 1 < S; i++) {
    const from = Math.min(body.starts[i]!, X);
    faces.push(faceAt(body.xyz, from, lens[i]!));
  }
  const out = wasm.call(4202, [body.xyz, Float64Array.from(body.starts), Float64Array.from([texture.width, texture.height, texture.rotation])]);
  if (out === NO_WASM) return faces.map((f) => boxUvsTs(f, texture));
  const flat = out as number[];
  // the uvs come one face after another, two numbers a corner, so each face's share is its corners (floor(length / 3)) times 2
  let at = 0;
  return faces.map((f) => {
    const share = Math.floor(f.length / 3) * 2;
    const uv = flat.slice(at, at + share);
    at += share;
    return uv;
  });
}

// ---- alikeCorners ----

/** True when two elements' corners, body by body, lie within ALIKE of each other. */
export function alikeCornersTs(a: readonly ArrayLike<number>[], b: readonly ArrayLike<number>[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].length !== b[i].length) return false;
    for (let k = 0; k < a[i].length; k++) if (!(Math.abs(a[i][k] - b[i][k]) <= ALIKE)) return false;
  }
  return true;
}

/** The corners of a list of bodies packed for building.wasm: the body count, each body's length, then the numbers. */
function packCorners(list: readonly ArrayLike<number>[]): Float64Array {
  let total = 1 + list.length;
  for (const c of list) total += c.length;
  const out = new Float64Array(total);
  out[0] = list.length;
  let at = 1 + list.length;
  list.forEach((c, i) => {
    out[1 + i] = c.length;
    for (let k = 0; k < c.length; k++) out[at++] = c[k];
  });
  return out;
}

/**
 * The index of the first of `list` whose corners lie alike with `corners` (alikeCornersTs), or -1: one call to building.wasm
 * (op 4203) for the whole list. A list of corners is packed once per call.
 */
export function firstAlike(corners: readonly ArrayLike<number>[], list: readonly (readonly ArrayLike<number>[])[]): number {
  if (!list.length) return -1;
  const out = wasm.call(4203, [packCorners(corners), packAll(list)]);
  return out === NO_WASM ? list.findIndex((v) => alikeCornersTs(v, corners)) : (out as number);
}

function packAll(list: readonly (readonly ArrayLike<number>[])[]): Float64Array {
  const packed = list.map(packCorners);
  let total = 1 + packed.length;
  for (const p of packed) total += p.length;
  const out = new Float64Array(total);
  out[0] = packed.length;
  let at = 1 + packed.length;
  packed.forEach((p, i) => {
    out[1 + i] = p.length;
    out.set(p, at);
    at += p.length;
  });
  return out;
}

// ---- framesOf ----

/** The turns an element may stand at, its own first, then a quarter turn round from it and square to its wall (framesOf's order). */
export function turnsOfTs(ownTurn: number, square: number | undefined): number[] {
  const turns = [ownTurn];
  for (const from of square === undefined ? [ownTurn] : [ownTurn, square])
    for (let k = 0; k < 4; k++) {
      const t = from + (k * Math.PI) / 2;
      if (!turns.some((u) => Math.abs(Math.atan2(Math.sin(t - u), Math.cos(t - u))) < 1e-6)) turns.push(t);
    }
  return turns;
}

/** The frames an element might stand in: its own first, then a quarter turn round from it and square to its wall, each also mirrored. */
export function framesOf(ownTurn: number, square: number | undefined): Turned[] {
  const out = wasm.call(4205, [Float64Array.from([ownTurn, square === undefined ? 0 : 1, square ?? 0])]);
  if (out === NO_WASM) {
    const turns = turnsOfTs(ownTurn, square);
    return [false, true].flatMap((mirror) => turns.map((turn) => ({ turn, mirror })));
  }
  const flat = out as number[];
  const list: Turned[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) list.push({ turn: flat[i], mirror: flat[i + 1] === 1 });
  return list;
}

// ---- ownBodies ----

/** Bodies in an element's own frame: placed at its origin, turned back by its turn, and mirrored back when it is (ownBodiesTs per body). */
export function ownBodiesTs(bodies: readonly Body[], { at, turn, mirror }: BodyFrame): Body[] {
  const [c, n, m] = [Math.cos(turn), Math.sin(turn), mirror ? -1 : 1];
  return bodies.map((b) => {
    const xyz = new Float64Array(b.xyz.length);
    for (let i = 0; i + 1 < b.starts.length; i++)
      for (let k = b.starts[i], end = b.starts[i + 1]; k + 2 < end; k += 3) {
        const [dx, dy] = [b.xyz[k] - at.x, b.xyz[k + 1] - at.y];
        xyz[k] = m * (dx * c + dy * n);
        xyz[k + 1] = dy * c - dx * n;
        xyz[k + 2] = b.xyz[k + 2] - at.z;
      }
    return { ...b, xyz };
  });
}

/** Bodies in an element's own frame (ownBodiesTs), one call to building.wasm (op 4206) per body. */
export function ownBodies(bodies: readonly Body[], frame: BodyFrame): Body[] {
  return bodies.map((b) => {
    const out = wasm.call(4206, [b.xyz, Float64Array.from(b.starts), Float64Array.from([frame.at.x, frame.at.y, frame.at.z, frame.turn, frame.mirror ? 1 : 0])]);
    if (out === NO_WASM) return ownBodiesTs([b], frame)[0];
    return { ...b, xyz: Float64Array.from(out as number[]) };
  });
}

// ---- openingHoles ----

/** One opening's hole in its wall's elevation (the writer's rectangle), or null when it has none (empty length, width or height). */
export function openingHolesTs(list: readonly OpeningIn[]): (Pt[] | null)[] {
  return list.map((o) => {
    const len = Math.hypot(o.wallEnd.x - o.wallStart.x, o.wallEnd.y - o.wallStart.y);
    if (!(len > 0 && o.width > 0 && o.height > 0)) return null;
    const along = ((o.at.x - o.wallStart.x) * (o.wallEnd.x - o.wallStart.x) + (o.at.y - o.wallStart.y) * (o.wallEnd.y - o.wallStart.y)) / len;
    const [x0, x1, y0, y1] = [along - o.width / 2, along + o.width / 2, o.sill - o.wallBottom, o.sill - o.wallBottom + o.height];
    return [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ];
  });
}

/** Every opening's hole, one call to building.wasm (op 4204) for the list: null where it has none. */
export function openingHoles(list: readonly OpeningIn[]): (Pt[] | null)[] {
  if (!list.length) return [];
  const packed = new Float64Array(list.length * 10);
  list.forEach((o, i) => packed.set([o.wallStart.x, o.wallStart.y, o.wallEnd.x, o.wallEnd.y, o.wallBottom, o.at.x, o.at.y, o.width, o.height, o.sill], i * 10));
  const out = wasm.call(4204, [packed]);
  if (out === NO_WASM) return openingHolesTs(list);
  const flat = out as number[];
  const holes: (Pt[] | null)[] = [];
  for (let i = 0; i < list.length; i++) {
    const at = i * 9;
    if (flat[at] !== 1) {
      holes.push(null);
      continue;
    }
    holes.push([
      { x: flat[at + 1], y: flat[at + 2] },
      { x: flat[at + 3], y: flat[at + 4] },
      { x: flat[at + 5], y: flat[at + 6] },
      { x: flat[at + 7], y: flat[at + 8] },
    ]);
  }
  return holes;
}

// ---- slabRing ----

/** Twice the signed area of a ring: positive anticlockwise (y up). */
function signedArea(ring: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a;
}

/**
 * A slab's outline as the one ring it is written as: its holes (a shaft, a stair opening) joined in by bridges walked there
 * and back (joinHoles, as Clip Surface makes a shape with holes), so the extrude it makes is open through each. Each hole runs
 * the other way round from the outline first; the join is geom's, the sign test and the reversal are here.
 */
export function slabRing(outline: readonly Pt[], holesIn: readonly (readonly Pt[])[] | undefined): Pt[] {
  const holes = (holesIn ?? []).filter((h) => h.length >= 3);
  if (!holes.length) return outline as Pt[];
  const turn = Math.sign(signedArea(outline));
  return joinHoles(
    outline,
    holes.map((h) => (Math.sign(signedArea(h)) === turn ? [...h].reverse() : [...h])),
  );
}
