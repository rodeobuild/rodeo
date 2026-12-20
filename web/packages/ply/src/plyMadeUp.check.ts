// Made-up models for the PLY writer's checks (plyExportRoute.check.ts and its children): a grid of triangles cut into
// pieces. Not a check itself: run nothing here.

import type { Model3D } from "@rodeo.build/format";

const COLOURS = ["#ff0000", "#00ff7f", "#abcdef", "#123456", "#808080", "#ffaa00", "#0000ff", "#000000"];

/** A grid of triangles (two per quad), with corners as integer mm (shared) or as fractional float32 mm (a scan's). */
export function gridTriangles(tris: number, pos: "mm" | "float"): Float32Array {
  const gx = Math.ceil(Math.sqrt(tris / 2));
  const t = new Float32Array(9 * tris);
  const P = (i: number, j: number): number[] => {
    if (pos === "mm") return [i * 50 + ((i * 7 + j * 13) % 9), j * 50 + ((i * 11 + j * 5) % 7), (i * 3 + j * 17) % 40];
    const r = (k: number): number => (Math.sin(i * 12.9898 + j * 78.233 + k * 37.719) * 43758.5453) % 1;
    return [i * 50 + r(1) * 40, j * 50 + r(2) * 40, r(3) * 40];
  };
  let at = 0;
  for (let q = 0; at < 9 * tris; q++) {
    const i = q % gx;
    const j = Math.floor(q / gx);
    for (const v of [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j), P(i + 1, j + 1), P(i, j + 1)]) {
      if (at >= 9 * tris) break;
      for (const k of v) t[at++] = k;
    }
  }
  return t;
}

/** What a made-up model is: `tris` triangles, `per` triangles a piece (0: one piece), corners as integer mm or floats. */
export interface PlySpec {
  tris: number;
  per: number;
  pos: "mm" | "float";
}

/** The model of a spec: one layer, one object, its pieces in turn through the colours. */
export function madeUpPly({ tris, per, pos }: PlySpec): Model3D {
  const whole = gridTriangles(tris, pos);
  const step = per > 0 ? per : Math.max(tris, 1);
  const pieces: { color: string; opacity: number; triangles: Float32Array }[] = [];
  for (let s = 0; s < tris; s += step) {
    pieces.push({ color: COLOURS[(s / step) % COLOURS.length]!, opacity: 1, triangles: whole.slice(9 * s, 9 * Math.min(tris, s + step)) });
  }
  return { layers: [{ id: "a", name: "", elevation: 0, objects: [{ id: "o", name: "", className: "None", pieces }] }] } as unknown as Model3D;
}
