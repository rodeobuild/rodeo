// Point clouds on paper: a drawing as the 2D writers (PDF, SVG, and EPS and EMF through a PDF page) take it, each cloud a
// picture of its points seen from above, as plan shows them on screen. The writers know nothing of points, and a
// million dots as shapes would be a file nobody opens.

import { encodePng } from "@rodeo.build/codecs";
import { placedCloudBox, planPoints } from "./cloudObject.ts";
import { planCloudPixels } from "./planCloud.ts";
import type { ObjectInfo, PlacedCloud, Shape, VwxDocument } from "./types.ts";

/** Pixels to the inch of paper. */
const DPI = 200;
/** The most pixels along a side: a scan bigger than that on paper has bigger ones, and one of few points bigger still, so its dots show. */
const sideOf = (points: number): number => Math.min(3000, Math.max(600, Math.round(24 * Math.sqrt(points))));
/** A point's square, pixels: a quarter of a millimetre on paper. */
const DOT = 2;

/** What the writers' quicker routes go by: they read the drawing's records themselves, where a cloud is no picture. */
const RECORD_ROUTES: ReadonlySet<string | symbol> = new Set(["exportPdfHeld", "layersPageHeld", "exportSvgHeld", "dataList"]);

/** `cloud`'s points from above as a picture, for a layer at 1:`scale`; null with no points. */
export function cloudPicture(cloud: PlacedCloud, scale: number): Shape | null {
  const box = placedCloudBox(cloud);
  if (!box) return null;
  const { x0, y0, x1, y1 } = box;
  const paper = (Math.max(1, scale) * 25.4) / DPI;
  const mm = Math.max(paper, Math.max(x1 - x0, y1 - y0) / (sideOf(cloud.points.count) - 2 * DOT));
  // a dot's width of room all round, for the points on the edge
  const width = Math.ceil((x1 - x0) / mm) + 2 * DOT;
  const height = Math.ceil((y1 - y0) / mm) + 2 * DOT;
  const left = x0 - DOT * mm;
  const top = y0 + (height - DOT) * mm;
  const m = cloud.matrix;
  const k = 1 / mm;
  const pixels = planCloudPixels(planPoints(cloud.points, cloud.colour), m[0] * k, -m[1] * k, m[3] * k, -m[4] * k, (m[9] - left) * k, (top - m[10]) * k, 0, 0, width, height, DOT);
  return {
    kind: "image",
    points: [],
    closed: false,
    bbox: { x0: left, y0: top - height * mm, x1: left + width * mm, y1: top },
    image: encodePng(width, height, 4, pixels),
    imageMime: "image/png",
  };
}

/** `doc` with each point cloud on a layer a picture of its points; `doc` itself when it has none. */
export function cloudsAsPictures(doc: VwxDocument): VwxDocument {
  const clouds = typeof doc.pointClouds === "function" ? doc.pointClouds() : [];
  if (clouds.length === 0) return doc;
  const byId = new Map(clouds.map((c) => [c.cloudId, c]));
  const shapes = new Map<string, Shape | null>();
  const drawn = (o: ObjectInfo, scale: number): ObjectInfo => {
    const cloud = o.shape ? undefined : byId.get(o.id);
    if (!cloud) return o;
    let shape = shapes.get(o.id);
    if (shape === undefined) shapes.set(o.id, (shape = cloudPicture(cloud, scale)));
    return shape ? { ...o, shape } : o;
  };
  return new Proxy(doc, {
    get(target, prop) {
      if (prop === "objects") {
        return (layerId: string) => {
          const layer = target.layers().find((l) => l.id === layerId);
          const scale = layer?.kind === "design" && layer.scale > 0 ? layer.scale : 1;
          return target.objects(layerId).map((o) => drawn(o, scale));
        };
      }
      if (RECORD_ROUTES.has(prop)) return undefined;
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}
