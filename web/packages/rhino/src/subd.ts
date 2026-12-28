// Catmull-Clark subdivision of a subdivision surface's control net (a Rhino SubD's), for a reader that
// has only the net: rhino3dm gives a SubD's vertices, faces and creases but can't subdivide it. The subdivision is
// @rodeo.build/geom/subdivide's, with every crease and corner infinitely sharp: an edge on a crease or the net's
// border stays straight, a point with two such edges slides along them, and a corner (or a point on three or more, or
// a border point with no edge inside) stays where it is. A few levels come close to the smooth surface Rhino shows.
// Its Rust (rust/src/subd.rs, operations 40 to 42) subdivides a net of 100 faces or more once the module is handed over.

import { NO_WASM } from "@rodeo.build/format";
import { subdivideLevel } from "@rodeo.build/geom/subdivide";
import { wasm } from "./wasm.ts";

/** A control net: its points, its faces (each a ring of point indices, counter-clockwise seen from outside), its creased edges and its corners. */
export interface SubDNet {
  readonly points: readonly (readonly number[])[];
  readonly faces: readonly (readonly number[])[];
  /** edges kept sharp, as pairs of point indices; an edge of only one face is kept sharp too */
  readonly creases: readonly (readonly [number, number])[];
  /** points that stay where they are */
  readonly corners: ReadonlySet<number>;
}

/** How many quads the subdivided net may have: past it, fewer levels. */
export const SUBD_MAX_QUADS = 200_000;

/** The levels a net of `faces` faces (`sides` sides in all) is subdivided: up to 3 (64 quads a quad), fewer for a big net. */
export function subdLevels(sides: number, faces: number): number {
  // the first level makes a quad of each side of each face; each later level four of each quad
  if (faces === 0) return 0;
  let quads = sides;
  for (let level = 1; level <= 3; level++) {
    if (quads > SUBD_MAX_QUADS) return level - 1;
    quads *= 4;
  }
  return 3;
}

/** One level of Catmull-Clark subdivision (@rodeo.build/geom/subdivide): every face split into quads, creases and corners carried down. */
export function subdivideOnce(net: SubDNet): SubDNet {
  const out = subdivideLevel({
    points: net.points,
    faces: net.faces,
    creases: net.creases.map(([a, b]) => [a, b, Infinity] as const),
    corners: [...net.corners].map((v) => [v, Infinity] as const),
    keepCorners: true,
    uvs: null,
  });
  return { points: out.points, faces: out.faces, creases: out.creases.map(([a, b]) => [a, b] as const), corners: net.corners };
}

/** The net subdivided `levels` times. */
export function subdivide(net: SubDNet, levels: number): SubDNet {
  if (!(levels >= 1) || net.faces.length < SUBDIVIDE_FROM) return subdivideTs(net, levels);
  const out = wasm.call(42, [{ points: net.points, faces: net.faces, creases: net.creases, corners: [...net.corners] }, levels]);
  // the corners carry down unchanged (subdivideOnce keeps net.corners), so the module gives the rest
  return out === NO_WASM ? subdivideTs(net, levels) : { ...(out as Omit<SubDNet, "corners">), corners: net.corners };
}

/**
 * The faces from which subdivide runs in rhino.wasm (operation 42) once the program has handed it the module: a
 * 100-face net subdivided 3 times takes 1.6 ms there against 2.8 ms here, 900 faces 13.7 against 26.4 ms and 10,000
 * faces (2 levels) 43.5 against 84.4 ms, the copies in and out included; 25 faces lose (1.05 against 0.75 ms).
 */
const SUBDIVIDE_FROM = 100;

/** subdivide in TypeScript (what the module is checked against). */
export function subdivideTs(net: SubDNet, levels: number): SubDNet {
  let out = net;
  for (let i = 0; i < levels; i++) out = subdivideOnce(out);
  return out;
}
