// Rhino breps as the neutral B-rep (brep.ts), for OpenCascade to mesh (brepStep.ts) where the file keeps no
// render mesh for them. Rhino saves a brep's render mesh only once the brep has been shaded, none with Save
// Small, and a Rhino 9 file often has none rhino3dm can read (rhino3dm 8.35 and 9.2 beta alike); rhino3dm cannot
// mesh a brep, so without this such a file's solids and surfaces came in as nothing.
// Each face is its surface in NURBS form, bounded by its loops' edges in 3D: rhino3dm gives no trim curves
// in the surface's own parameters, so OpenCascade finds them by projecting the edges onto the surface, as it
// does for a STEP file without them. A trim with no edge (a sphere's pole) is left out of its loop.

import type { Brep, BrepEdge as RhinoEdge, BrepFace as RhinoFace, NurbsCurve, NurbsSurface } from "rhino3dm";
import type { BrepBody, BrepCoedge, BrepCurve, BrepEdge, BrepFace, BrepLoop, BrepSurface, V3 } from "@rodeo.build/brep";
import type { OcctParams } from "@rodeo.build/brep";

/**
 * How finely OpenCascade meshes a Rhino brep: as Rhino's own render meshes are, near enough (a 20° turn
 * between triangles, as Rhino's default; a span of 0.4 per cent of the brep's size), so a model comes in as
 * heavy as it would with them. Finer than this, a 16-solid model took twice as long and five times the faces.
 */
export const RHINO_MESHING: OcctParams = { linearUnit: "millimeter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.004, angularDeflection: 0.35 };

/**
 * The faces of `brep` whose indices are `faces` (all of them when not given) as one body, in the file's units;
 * null when none of them can be written.
 */
export function rhinoBody(brep: Brep, faces?: readonly number[]): BrepBody | null {
  const list = brep.faces();
  const edgeList = brep.edges();
  const vertexList = brep.vertices();
  // each edge once, shared by the faces whose loops run along it, so OpenCascade sees them joined
  const edges = new Map<number, BrepEdge | null>();
  const vertex = (i: number): V3 | null => {
    if (i < 0 || i >= vertexList.count) return null;
    const v = vertexList.get(i);
    try {
      return v3(v.location);
    } finally {
      free(v);
    }
  };
  const edgeOf = (index: number, from: number, to: number): BrepEdge | null => {
    const known = edges.get(index);
    if (known !== undefined) return known;
    let made: BrepEdge | null = null;
    const e = edgeList.get(index);
    try {
      made = edgeFrom(e, vertex(from), vertex(to));
    } finally {
      free(e);
    }
    edges.set(index, made);
    return made;
  };
  const out: BrepFace[] = [];
  try {
    const solid = brep.isSolid;
    const picked = faces ?? Array.from({ length: list.count }, (_, i) => i);
    for (const fi of picked) {
      const face = list.get(fi);
      try {
        const written = faceFrom(face, edgeOf, !solid);
        if (written) out.push(written);
      } finally {
        free(face);
      }
    }
  } finally {
    free(vertexList);
    free(edgeList);
    free(list);
  }
  return out.length ? { shells: [{ faces: out }] } : null;
}

/** One face: its surface and its loops; null when its surface has no NURBS form or it has no loop with an edge. */
function faceFrom(face: RhinoFace, edgeOf: (index: number, from: number, to: number) => BrepEdge | null, doubleSided: boolean): BrepFace | null {
  const surface = surfaceFrom(face);
  if (!surface) return null;
  const loops: BrepLoop[] = [];
  const list = face.loops;
  try {
    for (let li = 0; li < list.count; li++) {
      const loop = list.get(li);
      const trims = loop.trims;
      try {
        const coedges: BrepCoedge[] = [];
        for (let ti = 0; ti < trims.count; ti++) {
          const t = trims.get(ti);
          try {
            // a singular trim (a pole) has no edge: OpenCascade closes the loop there itself
            if (t.edgeIndex < 0) continue;
            // the trim's vertices run its own way; the edge's run the other way when the trim is reversed
            const from = t.isReversed ? t.endVertexIndex : t.startVertexIndex;
            const to = t.isReversed ? t.startVertexIndex : t.endVertexIndex;
            const edge = edgeOf(t.edgeIndex, from, to);
            if (!edge) return null;
            coedges.push({ edge, reversed: t.isReversed });
          } finally {
            free(t);
          }
        }
        if (coedges.length) loops.push({ coedges });
      } finally {
        free(trims);
        free(loop);
      }
    }
  } finally {
    free(list);
  }
  return loops.length ? { surface, reversed: face.orientationIsReversed, loops, doubleSided } : null;
}

/** A face's surface in NURBS form, as the face sees it; null when it has none. */
function surfaceFrom(face: RhinoFace): BrepSurface | null {
  let ns: NurbsSurface | null = null;
  try {
    ns = face.toNurbsSurface();
    if (!ns) return null;
    const pts = ns.points();
    const ku = ns.knotsU();
    const kv = ns.knotsV();
    try {
      const countU = pts.countU;
      const countV = pts.countV;
      const rational = ns.isRational;
      const points: V3[] = [];
      const weights: number[] = [];
      for (let iu = 0; iu < countU; iu++) {
        for (let iv = 0; iv < countV; iv++) {
          // rhino3dm gives each control point as (x·w, y·w, z·w, w)
          const [x, y, z, w] = pts.get(iu, iv) as unknown as number[];
          const k = rational && w ? 1 / w : 1;
          points.push([x * k, y * k, z * k]);
          weights.push(rational ? w : 1);
        }
      }
      return {
        kind: "nurbs",
        degreeU: ns.degree(0),
        degreeV: ns.degree(1),
        knotsU: knotList(ku),
        knotsV: knotList(kv),
        countU,
        countV,
        points,
        weights: rational ? weights : null,
      };
    } finally {
      free(kv);
      free(ku);
      free(pts);
    }
  } catch {
    return null;
  } finally {
    free(ns);
  }
}

/** An edge between the vertices at `start` and `end`, on its curve in NURBS form; null when it has none. */
function edgeFrom(e: RhinoEdge, start: V3 | null, end: V3 | null): BrepEdge | null {
  let nc: NurbsCurve | null = null;
  try {
    nc = e.toNurbsCurve();
    if (!nc) return null;
    const curve = curveFrom(nc);
    const [t0, t1] = nc.domain;
    const a = v3(nc.pointAtStart);
    const b = v3(nc.pointAtEnd);
    const s = start ?? a;
    const f = end ?? b;
    // the edge runs against its curve when the curve starts nearer the edge's end
    const reversed = dist(a, f) + dist(b, s) < dist(a, s) + dist(b, f);
    return { start: s, end: f, curve, t0: reversed ? t1 : t0, t1: reversed ? t0 : t1, reversed };
  } catch {
    return null;
  } finally {
    free(nc);
  }
}

/** A NURBS curve as the neutral model's, its control points made whole again from rhino3dm's weighted ones. */
function curveFrom(nc: NurbsCurve): BrepCurve {
  const pts = nc.points();
  const knots = nc.knots();
  try {
    const rational = nc.isRational;
    const points: V3[] = [];
    const weights: number[] = [];
    for (let i = 0; i < pts.count; i++) {
      const [x, y, z, w] = pts.get(i) as unknown as number[];
      const k = rational && w ? 1 / w : 1;
      points.push([x * k, y * k, z * k]);
      weights.push(rational ? w : 1);
    }
    return { kind: "nurbs", degree: nc.degree, knots: knotList(knots), points, weights: rational ? weights : null };
  } finally {
    free(knots);
    free(pts);
  }
}

/** A knot list's values (a curve's knot list is typed as giving nothing, but gives each knot). */
function knotList(list: { count: number; get(i: number): unknown }): number[] {
  return Array.from({ length: list.count }, (_, i) => list.get(i) as number);
}

function v3(p: ArrayLike<number>): V3 {
  return [p[0], p[1], p[2]];
}

function dist(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function free(o: object | null | undefined): void {
  (o as { delete?: () => void } | null | undefined)?.delete?.();
}
