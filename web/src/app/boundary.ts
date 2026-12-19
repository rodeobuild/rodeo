// Boundaries of the areas that lines and outlines enclose, for the Polygon tool's
// Inner and Outer Boundary modes and Modify > Combine into Surface. The pieces'
// outlines are cut where they cross and joined where they meet into a planar
// graph; loose ends are trimmed away, since they bound nothing. An area is then a
// face of the graph, traced round with it on the left: the inner boundary is the
// face a click falls in, the outer boundary the outside of the connected pieces
// around it.

import type { BBox, Pt, Shape } from "@rodeo.build/vwx";
import { attempt, setSelection } from "./commands.ts";
import { sampleArc, selectedObjects } from "./compose.ts";
import { bboxIntersects } from "@rodeo.build/geom/geom";
import {
  buildGraph,
  innerBoundary,
  outerBoundaries,
  outerBoundary,
  type Graph,
  type SegNums,
} from "@rodeo.build/geom/boundaryGraph";
import type { CullIndex, Scene } from "./scene.ts";
import { isFullArc } from "@rodeo.build/geom/appShapes";
import { store } from "./state.ts";
import { toast } from "./toast.ts";

type Seg = readonly [Pt, Pt];

/** A segment as the graph maths takes it: its four numbers. */
const segNums = (s: Seg): SegNums => [s[0].x, s[0].y, s[1].x, s[1].y];

export { innerBoundary, outerBoundary };
export type { Graph };

/** The straight pieces of a shape's outline: arcs sampled, polylines as drawn. Text and images have none. */
export function outlineSegments(shape: Shape): Seg[] {
  let pts: readonly Pt[];
  let closed: boolean;
  switch (shape.kind) {
    case "line":
      return shape.points.length >= 2 ? [[shape.points[0], shape.points[1]]] : [];
    case "rect":
      pts = shape.points;
      closed = true;
      break;
    case "polygon":
    case "polyline":
      pts = shape.points;
      closed = shape.closed;
      break;
    case "arc": {
      const sampled = sampleArc(shape);
      if (!sampled) return [];
      pts = sampled;
      closed = isFullArc(shape);
      break;
    }
    default:
      return [];
  }
  const out: Seg[] = [];
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) out.push([pts[i], pts[(i + 1) % pts.length]]);
  return out;
}

let cached: { readonly index: CullIndex; readonly key: string; readonly graph: Graph } | null = null;

/**
 * The graph of what `layerId` draws within `rect`: the outlines of its visible objects there
 * (whole, where they reach outside it). Kept until the layer changes or the rect moves.
 */
export function layerGraph(scene: Scene, layerId: string, rect: BBox): Graph {
  const index = scene.cullIndex(layerId);
  const key = `${layerId}|${rect.x0}|${rect.y0}|${rect.x1}|${rect.y1}`;
  if (cached && cached.index === index && cached.key === key) return cached.graph;
  const segs: Seg[] = [];
  index.objects.forEach((obj, i) => {
    const k = i * 4;
    const box = { x0: index.boxes[k], y0: index.boxes[k + 1], x1: index.boxes[k + 2], y1: index.boxes[k + 3] };
    if (!obj.shape || !bboxIntersects(box, rect) || !scene.isObjectVisible(obj)) return;
    segs.push(...outlineSegments(obj.shape));
  });
  const graph = buildGraph(segs.map(segNums));
  cached = { index, key, graph };
  return graph;
}

/** The outlines Combine into Surface makes of the selection: the outside of each set of connected outlines that encloses something. */
function surfaces(): Pt[][] {
  const segs = selectedObjects().flatMap((o) => (o.shape ? outlineSegments(o.shape) : []));
  return segs.length < 2 ? [] : outerBoundaries(buildGraph(segs.map(segNums)));
}

/** past this many selected objects the menu does not work the outlines out just to grey the command */
const CHECK_LIMIT = 200;

export function canCombineIntoSurface(): boolean {
  const n = store.selection.size;
  return n > 0 && (n > CHECK_LIMIT || surfaces().length > 0);
}

/**
 * Modify > Combine into Surface: a polygon of the area the selected lines, arcs and outlines
 * enclose together (one for each set that encloses one), added in one step and selected; the
 * pieces stay.
 */
export function combineIntoSurface(): void {
  const layerId = store.activeLayerId;
  const outlines = surfaces();
  if (!layerId || outlines.length === 0) {
    toast("The selected objects do not enclose an area.", "info");
    return;
  }
  const r = attempt("Combine into Surface", (s) =>
    s.batch(() => outlines.map((points) => s.addObject(layerId, { kind: "polygon", points, closed: true }))),
  );
  if (r) setSelection(r.value);
}
