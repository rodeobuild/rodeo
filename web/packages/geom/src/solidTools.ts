// The 3D solid tools' pure maths (the editor's tools/pushPull.ts): the lines a ring and its copy make, the slabs a set of
// closed rings on a face make (their holes left for the editor's boolean), and a solid's faces as heights above a layer.
// Each takes and gives triangle and point arrays only; the store, the view and the boolean (vwx's csg) stay in the editor.
//
// Routed to geom.wasm as module 30 (rust/src/solid_tools.rs): op 3003 ringLines, op 3004 ringSlabsOf, op 3005 aboveLayer.
// The ring-to-slab step reuses solidOps' ringSlab and nestedRings (ops 523 and 525) in TypeScript; the module makes the
// same calls in one go. solidToolsWasm.check.ts compares every body with the module and with main's frozen copy.

import { NO_WASM } from "@rodeo.build/format";
import type { Vec3 } from "@rodeo.build/vwx";
import { faceEdgesTs, healedTs, nearestEdgeTs, nestedRingsTs, ringSlabTs, tangentChainTs, type SolidEdge } from "./solidOps.ts";
import { thickenedSurfaceTs } from "./powerPackShapes.ts";
import { piecesTs } from "./extractShapes.ts";
import { wasm } from "./wasm.ts";

/** A shape of closed rings on a face: its outer ring's slab, and each hole's slab (a string says why there's none). */
export interface RingSlabShape {
  readonly outer: number[] | string;
  readonly holes: readonly (number[] | string)[];
}

/** The flat points of each ring in order, with the ring lengths and the normal and distance, as the module takes them. */
const ringArgs = (rings: readonly (readonly Vec3[])[], normal: Vec3, distance: number): unknown[] => [
  Float64Array.from(rings.flatMap((r) => r.flat())),
  Float64Array.from(rings, (r) => r.length),
  Float64Array.from(normal),
  distance,
];

/**
 * Lines of each ring and its copy `distance` along the normal: the four sides' ends and the copy's, then a line up from
 * every corner of a ring of eight or fewer and from every ninth-or-so corner of a larger one. A flat list of 6 numbers a line.
 * The TypeScript body gives a plain array; the module answers a Float64Array with the same numbers in the same order.
 */
export function ringLines(rings: readonly (readonly Vec3[])[], normal: Vec3, distance: number): Float64Array | number[] {
  const out = wasm.call(3003, ringArgs(rings, normal, distance));
  return out !== NO_WASM ? (out as Float64Array) : ringLinesTs(rings, normal, distance);
}

/** ringLines in TypeScript alone (the body that geom.wasm's op 3003 ports). */
export function ringLinesTs(rings: readonly (readonly Vec3[])[], normal: Vec3, distance: number): number[] {
  const off = (p: Vec3): Vec3 => [p[0] + normal[0] * distance, p[1] + normal[1] * distance, p[2] + normal[2] * distance];
  const out: number[] = [];
  for (const ring of rings) {
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      out.push(...p, ...q, ...off(p), ...off(q));
      if (ring.length <= 8 || i % Math.ceil(ring.length / 8) === 0) out.push(...p, ...off(p));
    });
  }
  return out;
}

/**
 * The slabs the closed rings on one face make, `distance` along the normal (above 0) or the other way, grouped as the
 * shapes nestedRings finds them: each shape's outer ring and its holes, in order. The editor takes the boolean (holes cut
 * out) and throws the first string it meets, in the same order as before. One call to the module.
 */
export function ringSlabsOf(rings: readonly (readonly Vec3[])[], normal: Vec3, distance: number): readonly RingSlabShape[] {
  const out = wasm.call(3004, ringArgs(rings, normal, distance));
  if (out === NO_WASM) return ringSlabsOfTs(rings, normal, distance);
  // per shape: [outer, [hole, ...]], each piece [0, flat triangles] or [1, message]
  return (out as [[number, number[] | string], [number, number[] | string][]][]).map(([outer, holes]) => ({
    outer: piece(outer),
    holes: holes.map(piece),
  }));
}

/** A ringSlab answer as the editor takes it: its triangles, or the message it stops with. */
const piece = (r: [number, number[] | string]): number[] | string => (r[0] === 1 ? (r[1] as string) : (r[1] as number[]));

/** ringSlabsOf in TypeScript alone (the body that geom.wasm's op 3004 ports). */
export function ringSlabsOfTs(rings: readonly (readonly Vec3[])[], normal: Vec3, distance: number): readonly RingSlabShape[] {
  return nestedRingsTs(rings, normal).map(({ outer, holes }) => ({
    outer: ringSlabTs(outer, normal, distance),
    holes: holes.map((h) => ringSlabTs(h, normal, distance)),
  }));
}

/**
 * The faces of a flat list of triangles (9 numbers a face) with each z lowered by `base`: the active layer's elevation,
 * so the faces read as heights above the layer. A trailing part-face is left out, as before.
 */
export function aboveLayer(triangles: ArrayLike<number>, base: number): number[][] {
  const out = wasm.call(3005, [Float64Array.from(triangles), base]);
  if (out !== NO_WASM) {
    const flat = out as Float64Array;
    const faces: number[][] = [];
    for (let i = 0; i < flat.length; i += 9) faces.push(Array.from(flat.subarray(i, i + 9)));
    return faces;
  }
  return aboveLayerTs(triangles, base);
}

/** aboveLayer in TypeScript alone (the body that geom.wasm's op 3005 ports). */
export function aboveLayerTs(triangles: ArrayLike<number>, base: number): number[][] {
  const faces: number[][] = [];
  for (let i = 0; i + 8 < triangles.length; i += 9) {
    const f: number[] = [];
    for (let k = 0; k < 9; k++) f.push(triangles[i + k] - (k % 3 === 2 ? base : 0));
    faces.push(f);
  }
  return faces;
}

/** Edge Select's modes as the module takes them. */
export type EdgeSelect = "all" | "faces" | "edge" | "tangent";
const EDGE_MODE: Record<EdgeSelect, number> = { all: 0, faces: 1, edge: 2, tangent: 3 };

/** The solid's edges as geom.wasm reads them: 19 numbers an edge (see solidOps' edgesArg). */
const edgesArg = (edges: readonly SolidEdge[]): Float64Array =>
  Float64Array.from(edges.flatMap((e) => [...e.a, ...e.b, ...e.n1, ...e.n2, ...e.d1, ...e.d2, e.convex ? 1 : 0]));

/**
 * The edges a click on a solid picks (Chamfer Edge and Fillet Edge): every convex edge for "all", the edges round the
 * face clicked for "faces", else the nearest edge on the face, or its tangent chain for "tangent". The indices, in order.
 * One call to the module (op 3006).
 */
export function pickedEdges(edges: readonly SolidEdge[], select: EdgeSelect, point: Vec3, normal: Vec3): number[] {
  const out = wasm.call(3006, [edgesArg(edges), EDGE_MODE[select], Float64Array.from(point), Float64Array.from(normal)]);
  return out !== NO_WASM ? (out as number[]) : pickedEdgesTs(edges, select, point, normal);
}

/** pickedEdges in TypeScript alone (the body that geom.wasm's op 3006 ports). */
export function pickedEdgesTs(edges: readonly SolidEdge[], select: EdgeSelect, point: Vec3, normal: Vec3): number[] {
  if (select === "all") return edges.flatMap((e, i) => (e.convex ? [i] : []));
  if (select === "faces") return faceEdgesTs(edges, point, normal);
  const i = nearestEdgeTs(edges, point, normal);
  if (i === null) return [];
  return select === "tangent" ? tangentChainTs(edges, i) : [i];
}

/**
 * The edges of the shell a surface would make when thickened (Shell Solid's preview: the shell, or the surface's own
 * edges where it can't be thickened), 6 numbers an edge. One call to the module (op 3007).
 */
export function sheetLines(tris: ArrayLike<number>, thickness: number, inside: boolean): Float64Array | number[] {
  const out = wasm.call(3007, [Float64Array.from(tris), thickness, inside ? 1 : 0]);
  return out !== NO_WASM ? (out as Float64Array) : sheetLinesTs(tris, thickness, inside);
}

/** sheetLines in TypeScript alone (the body that geom.wasm's op 3007 ports). */
export function sheetLinesTs(tris: ArrayLike<number>, thickness: number, inside: boolean): number[] {
  const thick = thickenedSurfaceTs(tris, thickness, inside);
  try {
    return piecesTs(typeof thick === "string" ? tris : healedTs(thick)).flatMap((e) => [...e.a, ...e.b]);
  } catch {
    return [];
  }
}
