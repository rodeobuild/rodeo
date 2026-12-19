// Turns a study's items (draw.ts, mm on paper) into the drawing's objects at a layer's scale: each
// line, path, circle, arc and text one object with its own pen and fill, dashes as one polyline with
// hidden gaps, solids as meshes. shapesOf is pure, so checks can read what would be written; writeItems
// adds it all to a layer in two changes (the shapes, then the meshes).

import type { Attributes, EditSession, NewShape, Pt } from "@rodeo.build/vwx";
import { arcPoints, type Fill, type Item, type Pen } from "@rodeo.build/site/draw";

/** One object to add: its shape in world mm, and how it is drawn (colours still as hex). */
export interface Planned {
  readonly shape: NewShape;
  readonly pen: Pen | null;
  readonly fill: Fill | null;
  readonly bold: boolean;
}

/** A 3D solid to add: faces of [x, y, z] corners in world mm, and its colour. */
export interface PlannedSolid {
  readonly faces: readonly (readonly number[])[];
  readonly color: string;
}

const H_ALIGN = { left: 1, centre: 2, right: 3 } as const;
/** top, centre, bottom, as Shape.vAlign numbers them */
const V_ALIGN = { top: 1, middle: 3, bottom: 5 } as const;

/** A pen weight in mils (1/1000 inch), as Attributes keeps it, for a width in mm. */
function milsOf(mm: number): number {
  return Math.max(1, Math.round(mm / 0.0254));
}

/** The points of a dashed run along `points`: dash starts and ends in turn, and which of them start a gap. */
function dashed(points: readonly Pt[], dash: readonly number[], closed: boolean): { points: Pt[]; hidden: number[] } {
  const path = closed ? [...points, points[0]] : points;
  const out: Pt[] = [{ ...path[0] }];
  const hidden: number[] = [];
  let k = 0;
  let left = dash[0];
  let on = true;
  for (let i = 1; i < path.length; i++) {
    let a = path[i - 1];
    const b = path[i];
    let d = Math.hypot(b.x - a.x, b.y - a.y);
    while (d > left) {
      const t = left / d;
      a = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      d -= left;
      // a dash ends here (the edge after this point is a gap) or a gap ends (the next edge is drawn)
      if (on) hidden.push(out.length);
      out.push(a);
      on = !on;
      k = (k + 1) % dash.length;
      left = dash[k];
    }
    left -= d;
    // corners inside a dash are kept; inside a gap they needn't be
    if (on) out.push({ ...b });
    else out[out.length - 1] = { ...b };
  }
  return { points: out, hidden: hidden.filter((h) => h < out.length - 1) };
}

/** What `items` are as objects at a layer of `scale` (world mm for 1 mm on paper), in order. Texts' sizes and dashes scale too. */
export function shapesOf(items: readonly Item[], scale: number): { shapes: Planned[]; solids: PlannedSolid[] } {
  const k = scale;
  const w = (p: Pt): Pt => ({ x: p.x * k, y: p.y * k });
  const shapes: Planned[] = [];
  const solids: PlannedSolid[] = [];
  const dashOf = (p: Pen): number[] => p.dash!.map((d) => d * k);
  const stroke = (points: readonly Pt[], closed: boolean, p: Pen, fl: Fill | null, smooth: boolean): void => {
    if (p.dash && !fl) {
      // sampled finely enough by its maker: the dashes follow the straight runs between its points
      const d = dashed(points.map(w), dashOf(p), closed);
      if (d.points.length >= 2) shapes.push({ shape: { kind: "polyline", points: d.points, closed: false, hidden: d.hidden }, pen: { ...p, dash: undefined }, fill: null, bold: false });
      return;
    }
    const pts = points.map(w);
    if (smooth && pts.length > 2) shapes.push({ shape: { kind: "polyline", points: pts, closed, vertices: pts.map((_, i) => (!closed && (i === 0 || i === pts.length - 1) ? "corner" : "cubic")) }, pen: p, fill: fl, bold: false });
    else shapes.push({ shape: { kind: "polygon", points: pts, closed }, pen: p, fill: fl, bold: false });
  };
  for (const it of items) {
    switch (it.kind) {
      case "line":
        if (it.pen.dash) stroke([it.a, it.b], false, it.pen, null, false);
        else shapes.push({ shape: { kind: "line", a: w(it.a), b: w(it.b) }, pen: it.pen, fill: null, bold: false });
        break;
      case "strokes": {
        // every stroke a drawn edge, the hop to the next one hidden; long lists in runs of 1,500 strokes
        const pen1 = { ...it.pen, dash: undefined };
        for (let from = 0; from < it.segments.length; from += 1500) {
          const run = it.segments.slice(from, from + 1500);
          const points = run.flatMap(([a, b]) => [w(a), w(b)]);
          if (run.length === 1) shapes.push({ shape: { kind: "line", a: points[0], b: points[1] }, pen: pen1, fill: null, bold: false });
          else shapes.push({ shape: { kind: "polyline", points, closed: false, hidden: run.slice(1).map((_, i) => 2 * i + 1) }, pen: pen1, fill: null, bold: false });
        }
        break;
      }
      case "path":
        if (it.pen?.dash && it.fill) {
          // the fill as a shape of its own, then the dashes over it
          shapes.push({ shape: { kind: "polygon", points: it.points.map(w), closed: true }, pen: null, fill: it.fill, bold: false });
          stroke(it.points, it.closed, it.pen, null, false);
        } else if (it.pen) stroke(it.points, it.closed, it.pen, it.fill ?? null, it.smooth === true);
        else shapes.push({ shape: it.smooth && it.points.length > 2 ? { kind: "polyline", points: it.points.map(w), closed: true, vertices: it.points.map(() => "cubic" as const) } : { kind: "polygon", points: it.points.map(w), closed: it.closed }, pen: null, fill: it.fill ?? null, bold: false });
        break;
      case "circle": {
        const whole: NewShape = { kind: "arc", center: w(it.center), radius: it.radius * k, ...(it.radiusY === undefined ? {} : { radiusY: it.radiusY * k }), startAngle: 0, sweepAngle: 360 };
        if (it.pen?.dash) {
          if (it.fill) shapes.push({ shape: whole, pen: null, fill: it.fill, bold: false });
          const ry = it.radiusY ?? it.radius;
          const ring = Array.from({ length: 96 }, (_, i) => ({ x: it.center.x + it.radius * Math.cos((i / 96) * 2 * Math.PI), y: it.center.y + ry * Math.sin((i / 96) * 2 * Math.PI) }));
          stroke(ring, true, it.pen, null, false);
        } else shapes.push({ shape: whole, pen: it.pen ?? null, fill: it.fill ?? null, bold: false });
        break;
      }
      case "arc":
        if (it.pen.dash) stroke(arcPoints(it.center, it.radius, it.start, it.sweep, 2), false, it.pen, null, false);
        else shapes.push({ shape: { kind: "arc", center: w(it.center), radius: it.radius * k, startAngle: it.sweep < 0 ? it.start + it.sweep : it.start, sweepAngle: Math.min(360, Math.abs(it.sweep)) }, pen: it.pen, fill: null, bold: false });
        break;
      case "text":
        shapes.push({
          shape: { kind: "text", at: w(it.at), text: it.text.replaceAll("\n", "\r"), height: it.size * k, hAlign: H_ALIGN[it.align ?? "left"], vAlign: V_ALIGN[it.valign ?? "bottom"], angle: it.angle ?? 0 },
          pen: { color: it.color, width: 0.1 },
          fill: null,
          bold: it.bold === true,
        });
        break;
      case "solid":
        solids.push({ faces: it.faces.map((f) => f.flatMap(([x, y, z]) => [x * k, y * k, z * k])), color: it.color });
        break;
    }
  }
  return { shapes, solids };
}

/** The attributes of one planned object, its colours looked up in `color`. */
function attrsOf(p: Planned, color: (hex: string) => number): Partial<Attributes> {
  const a: Partial<Attributes> = {};
  if (p.pen) {
    const c = color(p.pen.color);
    a.lineStyle = 2;
    a.lineWeight = milsOf(p.pen.width);
    a.penFore = c;
    a.penBack = c;
    a.penOpacity = Math.round((p.pen.opacity ?? 1) * 100);
  } else {
    a.lineStyle = 0;
    a.lineWeight = milsOf(0.05);
  }
  if (p.fill) {
    const c = color(p.fill.color);
    a.fillPattern = 1;
    a.fillFore = c;
    a.fillBack = c;
    a.fillOpacity = Math.round((p.fill.opacity ?? 1) * 100);
  } else a.fillPattern = 0;
  return a;
}

/**
 * Adds `items` to a layer as objects, drawn about the layer's origin at `scale`, within the caller's
 * batch; their ids, in the order they stack (the first at the back).
 */
export function writeItems(s: EditSession, layerId: string, items: readonly Item[], scale: number, classIndex?: number): string[] {
  const { shapes, solids } = shapesOf(items, scale);
  const hexes = [...new Set([...shapes.flatMap((p) => [p.pen?.color, p.fill?.color]), ...solids.map((x) => x.color)].filter((c): c is string => !!c))];
  const indices = s.addColors(hexes);
  const table = new Map(hexes.map((h, i) => [h, indices[i]]));
  const color = (hex: string): number => table.get(hex) ?? indices[0];
  const ids = shapes.length ? s.addObjects(layerId, shapes.map((p) => p.shape), classIndex, shapes.map((p) => attrsOf(p, color))) : [];
  const bold = ids.filter((_, i) => shapes[i].bold);
  if (bold.length) s.setTextStyle(bold, { bold: true });
  if (solids.length && s.canAddMeshes()) {
    ids.push(
      ...s.addMeshes(
        layerId,
        solids.map((x) => x.faces),
        classIndex,
        solids.map((x) => {
          const c = color(x.color);
          return { lineStyle: 2, lineWeight: milsOf(0.05), penFore: c, fillPattern: 1, fillFore: c, fillBack: c, fillOpacity: 100, penOpacity: 100 };
        }),
      ),
    );
  }
  return ids;
}
