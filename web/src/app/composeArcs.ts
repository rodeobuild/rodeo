// The pure part of Compose and Decompose: lines, circular arcs and polylines become one
// polyline whose arcs are "through" vertices (the point an arc passes through between its two
// corners), and such a polyline comes apart again into lines and the same arcs. No editor state
// is touched here, so compose.check.ts runs it under Node.

import { polylineArcs } from "@rodeo.build/vwx";
import type { BBox, CircleArc, NewShape, Pt, Shape, VertexKind } from "@rodeo.build/vwx";
import { dist, bboxOfPoints, unionBBox } from "@rodeo.build/geom/geom";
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

function meets(nodes: readonly Node[], tol: number): boolean {
  return nodes.length >= 4 && dist(nodes[0]!.p, nodes[nodes.length - 1]!.p) <= tol;
}

interface Join {
  readonly index: number;
  readonly nodes: Node[];
  readonly atEnd: boolean;
}

/** The run joined on at one end of the chain (reversed where they meet), or null. Ends are corners, so the joint keeps the chain's own node. */
function joinNodes(nodes: readonly Node[], run: readonly Node[], tol: number): { nodes: Node[]; atEnd: boolean } | null {
  const head = nodes[0]!.p;
  const tail = nodes[nodes.length - 1]!.p;
  const first = run[0]!.p;
  const last = run[run.length - 1]!.p;
  if (dist(tail, first) <= tol) return { nodes: [...nodes, ...run.slice(1)], atEnd: true };
  if (dist(tail, last) <= tol) return { nodes: [...nodes, ...run.slice(0, -1).reverse()], atEnd: true };
  if (dist(head, last) <= tol) return { nodes: [...run.slice(0, -1), ...nodes], atEnd: false };
  if (dist(head, first) <= tol) return { nodes: [...run.slice(1).reverse(), ...nodes], atEnd: false };
  return null;
}

function findJoin<K>(runs: readonly NodeRun<K>[], used: readonly boolean[], nodes: readonly Node[], tol: number): Join | null {
  for (let j = 0; j < runs.length; j++) {
    if (used[j] || runs[j]!.nodes.length < 2) continue;
    const joined = joinNodes(nodes, runs[j]!.nodes, tol);
    if (joined) return { index: j, ...joined };
  }
  return null;
}

/**
 * Joins open runs whose ends meet within `tol` into chains, as the Compose join always has: a
 * chain starts at the first unused run and grows at either end with the first unused run that
 * meets it. A chain whose ends meet closes; a run that meets no other is left out.
 */
export function chainNodes<K>(runs: readonly NodeRun<K>[], tol: number): NodeChain<K>[] {
  const used: boolean[] = runs.map(() => false);
  const chains: NodeChain<K>[] = [];
  for (let i = 0; i < runs.length; i++) {
    if (used[i] || runs[i]!.nodes.length < 2) continue;
    used[i] = true;
    const keys: K[] = [runs[i]!.key];
    let nodes: Node[] = runs[i]!.nodes.slice();
    while (!meets(nodes, tol)) {
      const join = findJoin(runs, used, nodes, tol);
      if (!join) break;
      used[join.index] = true;
      nodes = join.nodes;
      if (join.atEnd) keys.push(runs[join.index]!.key);
      else keys.unshift(runs[join.index]!.key);
    }
    if (keys.length < 2) continue;
    const closed = meets(nodes, tol);
    if (closed) nodes.pop();
    chains.push({ keys, nodes, closed });
  }
  return chains;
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
 * A polyline with through vertices as lines and arcs: each through vertex is an arc from the vertex
 * before it to the one after. Null when the polyline has none, or holds shapes this does not take
 * apart (fillets, curves, two through vertices in a row, one at an open end); the caller then
 * takes the lines of its sampled outline as before.
 */
export function decomposeArcLines(shape: Shape): NewShape[] | null {
  if (shape.kind !== "polyline" || !shape.vertices) return null;
  const vs0 = shape.vertices;
  if (vs0.length < 3 || !vs0.some((v) => v.kind === "through")) return null;
  if (vs0.some((v) => v.kind === "arc" || v.kind === "bezier" || v.kind === "cubic")) return null;
  const n = vs0.length;
  const closed = shape.closed;
  const isThrough = (vs: readonly { kind: VertexKind }[], i: number) => vs[i]!.kind === "through";
  for (let i = 0; i < n; i++) {
    if (!isThrough(vs0, i)) continue;
    if (!closed && (i === 0 || i === n - 1)) return null;
    if (isThrough(vs0, (i - 1 + n) % n) || isThrough(vs0, (i + 1) % n)) return null;
  }
  // a closed outline starts at a corner, so no arc wraps the start
  const r = closed ? vs0.findIndex((v) => v.kind !== "through") : 0;
  const vs = closed ? [...vs0.slice(r), ...vs0.slice(0, r)] : vs0;
  const arcs = polylineArcs(vs.map((v) => ({ p: v.p, kind: v.kind, radius: v.radius })), closed);
  const throughs = vs.filter((_, i) => isThrough(vs, i)).length;
  if (arcs.length !== throughs) return null;
  const out: NewShape[] = [];
  let k = 0;
  const segments = closed ? n : n - 1;
  let s = 0;
  while (s < segments) {
    const b = (s + 1) % n;
    if (isThrough(vs, b)) {
      out.push(arcShape(arcs[k++]!));
      s += 2;
    } else {
      const a = vs[s]!.p;
      const c = vs[b]!.p;
      if (dist(a, c) > SAME_POINT) out.push({ kind: "line", a, b: c });
      s += 1;
    }
  }
  return out;
}
