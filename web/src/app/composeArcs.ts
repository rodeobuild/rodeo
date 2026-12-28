// The pure part of Compose and Decompose: lines, circular arcs and polylines become one
// polyline whose arcs are "through" vertices (the point an arc passes through between its two
// corners), and such a polyline comes apart again into lines and the same arcs. No editor state
// is touched here, so compose.check.ts runs it under Node.

import type { BBox, CircleArc, NewShape, Pt, Shape, VertexKind } from "@rodeo.build/vwx";
import { outlineCurves } from "@rodeo.build/vwx/geometry";
import { bboxOfPoints, unionBBox } from "@rodeo.build/geom/geom";
import { chainRuns } from "@rodeo.build/geom/outlinePoints";
import { arcRadii, isFullArc } from "@rodeo.build/geom/appShapes";

/** Two points closer than this are the same point. */
const SAME_POINT = 1e-9;
/** Chaining tolerance as a fraction of the diagonal of the pieces' bounds. */
const CHAIN_TOL = 1e-7;

/** A vertex of a chain: its point, how it bends the outline, and its fillet radius. */
export interface Node {
  readonly p: Pt;
  readonly kind: VertexKind;
  readonly radius: number;
}

/** An open piece for chaining, tagged with the key (object id) it came from. */
export interface NodeRun<K> {
  readonly key: K;
  readonly nodes: readonly Node[];
}

/** A chain: its keys in chain order, its nodes, and whether its ends meet. */
export interface NodeChain<K> {
  readonly keys: K[];
  /** a closed chain does not repeat its first node at the end */
  readonly nodes: Node[];
  readonly closed: boolean;
}

function corner(p: Pt): Node {
  return { p, kind: "corner", radius: 0 };
}

/** True for an arc whose x and y radii match (a circle or a circular arc), and so has a through point. */
export function isCircularArc(shape: Shape): boolean {
  const r = arcRadii(shape);
  return !!r && r.rx > 0 && Math.abs(r.rx - r.ry) <= 1e-9 * r.rx;
}

/**
 * The nodes an open line, polyline, polygon or circular arc adds to a chain; null for anything
 * else (closed shapes, full arcs, elliptical arcs, which Compose samples itself). A polyline with
 * arc or through vertices keeps them; its ends are corners.
 */
export function openNodes(shape: Shape): Node[] | null {
  if (shape.kind === "line") return shape.points.map(corner);
  if (shape.kind === "polyline" || shape.kind === "polygon") {
    if (shape.closed) return null;
    const vs = shape.vertices;
    if (
      shape.kind === "polyline" &&
      vs &&
      vs.length >= 2 &&
      vs.some((v) => v.kind === "through" || v.kind === "arc") &&
      !vs.some((v) => v.kind === "bezier" || v.kind === "cubic")
    ) {
      const last = vs.length - 1;
      return vs.map((v, i) => ({ p: v.p, kind: i === 0 || i === last ? "corner" : v.kind, radius: v.radius ?? 0 }));
    }
    return shape.points.length >= 2 ? shape.points.map(corner) : null;
  }
  if (shape.kind === "arc" && !isFullArc(shape) && isCircularArc(shape)) {
    const c = shape.center;
    const r = arcRadii(shape)!.rx;
    const start = shape.startAngle ?? 0;
    const sweep = shape.sweepAngle ?? 360;
    if (!c || !(Math.abs(sweep) > 0)) return null;
    const at = (deg: number): Pt => ({ x: c.x + r * Math.cos((deg * Math.PI) / 180), y: c.y + r * Math.sin((deg * Math.PI) / 180) });
    return [corner(at(start)), { p: at(start + sweep / 2), kind: "through", radius: 0 }, corner(at(start + sweep))];
  }
  return null;
}

/** Chaining tolerance for a set of runs: a fixed fraction of the diagonal of their bounds. */
export function nodeChainTolerance<K>(runs: readonly NodeRun<K>[]): number {
  let box: BBox | null = null;
  for (const r of runs) box = unionBBox(box, bboxOfPoints(r.nodes.map((n) => n.p)));
  const diag = box ? Math.hypot(box.x1 - box.x0, box.y1 - box.y0) : 0;
  return Math.max(diag * CHAIN_TOL, SAME_POINT);
}

/**
 * Joins open runs whose ends meet within `tol` into chains (the geom package's chainRuns, which joins points): a chain starts at
 * the first unused run and grows at either end with the first unused run that meets it. A chain whose ends meet closes; a run
 * that meets no other is left out. Where two runs join, the vertex is a corner.
 */
export function chainNodes<K>(runs: readonly NodeRun<K>[], tol: number): NodeChain<K>[] {
  return chainRuns(runs.map((r) => ({ pts: r.nodes.map((n) => n.p), closed: false })), tol).map(({ order, closed, pts }) => {
    const nodes = pts.map(corner);
    // each run's points are in the chain as they were, one way round or the other, but for a joint's, which is the chain's own
    let at = 0;
    for (const i of order) {
      const own = runs[i]!.nodes;
      const last = own.length - 1;
      const next = pts[at + 1];
      const ahead = last < 2 || (next !== undefined && own[1]!.p.x === next.x && own[1]!.p.y === next.y);
      for (let k = 1; k < last; k++) {
        const { kind, radius } = own[ahead ? k : last - k]!;
        nodes[at + k] = { p: nodes[at + k]!.p, kind, radius };
      }
      at += last;
    }
    return { keys: order.map((i) => runs[i]!.key), nodes, closed };
  });
}

/**
 * The shape a chain becomes: a polygon when it closes, a polyline when it is open, as before, unless
 * it holds arcs, then a polyline (closed when it closes) with its through vertices.
 */
export function chainNewShape<K>(c: NodeChain<K>): NewShape {
  const points = c.nodes.map((n) => n.p);
  if (!c.nodes.some((n) => n.kind === "through" || n.kind === "arc")) {
    return c.closed ? { kind: "polygon", points, closed: true } : { kind: "polyline", points, closed: false };
  }
  return {
    kind: "polyline",
    points,
    closed: c.closed,
    vertices: c.nodes.map((n) => n.kind),
    radii: c.nodes.map((n) => n.radius),
  };
}

const DEG = 180 / Math.PI;

/** A circle's arc as a NewShape arc (degrees, counterclockwise positive, as shapes carry them). */
function arcShape(a: CircleArc): NewShape {
  return { kind: "arc", center: a.centre, radius: a.r, startAngle: a.a0 * DEG, sweepAngle: a.sweep * DEG };
}

/**
 * A polyline that holds arcs as lines and arcs, its smooth bends as the lines they are drawn with. Null when it has no arc: the
 * caller then takes the lines of its outline.
 */
export function decomposeArcLines(shape: Shape): NewShape[] | null {
  const curves = outlineCurves(shape);
  if (!curves?.pieces.some((p) => p.arc)) return null;
  const out: NewShape[] = [];
  let at = curves.from;
  const line = (b: Pt): void => {
    if (at.x !== b.x || at.y !== b.y) out.push({ kind: "line", a: at, b });
    at = b;
  };
  for (const { to, quad, arc } of curves.pieces) {
    if (arc) out.push(arcShape(arc));
    else if (quad) {
      const a = at;
      for (let i = 1; i < 8; i++) {
        const t = i / 8;
        const u = 1 - t;
        line({ x: u * u * a.x + 2 * t * u * quad.x + t * t * to.x, y: u * u * a.y + 2 * t * u * quad.y + t * t * to.y });
      }
      line(to);
    } else line(to);
    at = to;
  }
  if (shape.closed) line(curves.from);
  return out;
}
