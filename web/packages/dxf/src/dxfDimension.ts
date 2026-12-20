// A Vectorworks dimension as an AutoCAD DIMENSION entity. AutoCAD draws a DIMENSION from its anonymous block (named
// *D1, *D2 ...), which holds the lines, arrowheads and text the dimension is drawn with, and keeps its definition
// points, its measurement and its type beside it, so the dimension can be edited, restyled and re-measured. This file
// lays out the DIMENSION's groups from a dimension's facts, which the document gives (Model.dimensionOf, from
// packages/vwx/src/vwxDimension.ts: linear, three-point angular, radius and diameter; and an ordinate's OrdinateFacts, which the
// ordinate tool's points give); dxf.ts writes the block and the entity.

import type { Pt } from "@rodeo.build/vwx/types";
import type { AnyDimensionFacts, AngularDimensionFacts, DimensionFacts, RadialDimensionFacts } from "@rodeo.build/vwx/vwxDimension";
import { preciseNum } from "./dxfBlocks.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type { AnyDimensionFacts, AngularDimensionFacts, DimensionFacts, RadialDimensionFacts };

/** Anything the DXF writer can ask for a dimension's facts: a document that gives them (null for one it does not read). */
export interface DimensionSource {
  dimensionOf(id: string): WrittenDimensionFacts | null;
}

/** The DIMENSION type bit (70, 32): the block is the dimension's own, as Vectorworks' dimensions are. */
const OWN_BLOCK = 32;

/** A linear DIMENSION's groups worked out from its facts: where its dimension line and text are, and what it measures. */
export interface DimensionLayout {
  kind: "linear";
  /** the measured points, the second further along the line */
  a: Pt;
  b: Pt;
  /** a point on the dimension line (the definition point 10): `a` moved `offset` along the normal of the line */
  line: Pt;
  /** the middle of the text (group 11) */
  text: Pt;
  /** the length measured along the dimension line (group 42): a to b's distance, or its projection on the line when rotated */
  length: number;
  /** true when the dimension line runs along the two points (an aligned dimension, type 1); else rotated (type 0) */
  aligned: boolean;
  /** the angle of the dimension line in degrees, from 0 up to 360 (group 50, for a rotated one) */
  angle: number;
}

/** A three-point angular DIMENSION: points 13, 14 and 15 and the arc point 10, as Vectorworks' DWG export writes them. */
export interface AngularLayout {
  kind: "angular";
  /** group 13 and 14: the measured points */
  a: Pt;
  b: Pt;
  /** group 15: the vertex */
  vertex: Pt;
  /** group 10: the arc point */
  arc: Pt;
  /** group 11: the middle of the text */
  text: Pt;
  /** the angle between the two lines in degrees, from the vertex through `a` and `b` */
  angle: number;
}

/** A radius or diameter DIMENSION: point 10 and 15 (no 42, as the DWG has none), with the leader length 40 at 0. */
export interface RadialLayout {
  kind: "radial";
  diameter: boolean;
  /** group 10 */
  a: Pt;
  /** group 15 */
  b: Pt;
  /** group 11: the middle of the text */
  text: Pt;
  /** the distance from `a` to `b`, which is the radius or the diameter */
  length: number;
}

/**
 * An ordinate dimension's facts: its datum, the feature point it measures and where its leader ends. The ordinate tool
 * (app/dimension.ts, ordinateDrawing) makes these from the points it is given; the document does not keep them yet, so
 * a document gives them only through DimensionSource (see the ledger's DIMENSION line).
 */
export interface OrdinateFacts {
  kind: "ordinate";
  /** the datum the ordinate is measured from (group 10) */
  origin: Pt;
  /** the feature point (group 13) */
  feature: Pt;
  /** the end of the leader, where the extension line from the feature meets the dimension line (group 14) */
  leader: Pt;
  /** true when it measures along x (an X-type ordinate, bit 64 of group 70); false along y */
  xType: boolean;
  /** the measurement along its axis, from the datum to the feature, as the tool shows it (group 42) */
  measurement: number;
}

/** An ordinate DIMENSION's groups: the datum, the feature point and the leader's end, and the text's middle. */
export interface OrdinateLayout {
  kind: "ordinate";
  origin: Pt;
  feature: Pt;
  leader: Pt;
  /** the middle of the text (group 11) */
  text: Pt;
  xType: boolean;
  measurement: number;
}

/** Any dimension a document can give facts for: the three kinds in packages/vwx/src/vwxDimension.ts, and an ordinate. */
export type WrittenDimensionFacts = AnyDimensionFacts | OrdinateFacts;

export type AnyDimensionLayout = DimensionLayout | AngularLayout | RadialLayout | OrdinateLayout;

/**
 * The layout of a linear dimension from its facts. `text` is where the value's text sits (the middle of its drawn
 * text), or null to put it at the middle of the dimension line.
 */
/** A linear dimension's layout (dxf.wasm's operation 155), or dimensionLayoutTs's where no module is in use. */
export function dimensionLayout(f: DimensionFacts, text: Pt | null): DimensionLayout {
  const got = wasm.call(155, [f.a.x, f.a.y, f.b.x, f.b.y, f.u.x, f.u.y, f.offset, text ? 1 : 0, text ? text.x : 0, text ? text.y : 0]);
  return got === NO_WASM ? dimensionLayoutTs(f, text) : (got as DimensionLayout);
}

/** dimensionLayout in TypeScript (operation 155 is the same steps, rust/src/layout.rs). */
export function dimensionLayoutTs(f: DimensionFacts, text: Pt | null): DimensionLayout {
  const n = { x: -f.u.y, y: f.u.x };
  const line = { x: f.a.x + n.x * f.offset, y: f.a.y + n.y * f.offset };
  const dx = f.b.x - f.a.x;
  const dy = f.b.y - f.a.y;
  // a linear dimension measures along its own direction: the points' distance along `u` (their whole distance when
  // the points run along it, which makes it aligned)
  const length = dx * f.u.x + dy * f.u.y;
  const span = Math.hypot(dx, dy);
  // the points run along the line when the cross product of the line's direction and the points' is nil
  const aligned = Math.abs(f.u.x * dy - f.u.y * dx) <= 1e-9 * Math.max(1, span);
  const angle = (((Math.atan2(f.u.y, f.u.x) * 180) / Math.PI) % 360 + 360) % 360;
  const mid = { x: line.x + (f.u.x * length) / 2, y: line.y + (f.u.y * length) / 2 };
  return { kind: "linear", a: f.a, b: f.b, line, text: text ?? mid, length, aligned, angle };
}

/** A three-point angular dimension's layout: its points as the record gives them, the angle between its two lines. */
/** An angular dimension's layout (dxf.wasm's operation 156), or angularLayoutTs's where no module is in use. */
export function angularLayout(f: AngularDimensionFacts, text: Pt | null): AngularLayout {
  const got = wasm.call(156, [f.a.x, f.a.y, f.b.x, f.b.y, f.vertex.x, f.vertex.y, f.arc.x, f.arc.y, text ? 1 : 0, text ? text.x : 0, text ? text.y : 0]);
  return got === NO_WASM ? angularLayoutTs(f, text) : (got as AngularLayout);
}

/** angularLayout in TypeScript (operation 156 is the same steps, rust/src/layout.rs). */
export function angularLayoutTs(f: AngularDimensionFacts, text: Pt | null): AngularLayout {
  const p = { x: f.a.x - f.vertex.x, y: f.a.y - f.vertex.y };
  const q = { x: f.b.x - f.vertex.x, y: f.b.y - f.vertex.y };
  const cos = (p.x * q.x + p.y * q.y) / (Math.hypot(p.x, p.y) * Math.hypot(q.x, q.y));
  const angle = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
  const mid = { x: (f.arc.x + f.vertex.x) / 2, y: (f.arc.y + f.vertex.y) / 2 };
  return { kind: "angular", a: f.a, b: f.b, vertex: f.vertex, arc: f.arc, text: text ?? mid, angle };
}

/** A radius's or diameter's layout: its two points and the distance between them. */
/** A radial dimension's layout (dxf.wasm's operation 157), or radialLayoutTs's where no module is in use. */
export function radialLayout(f: RadialDimensionFacts, text: Pt | null): RadialLayout {
  const got = wasm.call(157, [f.diameter ? 1 : 0, f.a.x, f.a.y, f.b.x, f.b.y, text ? 1 : 0, text ? text.x : 0, text ? text.y : 0]);
  return got === NO_WASM ? radialLayoutTs(f, text) : (got as RadialLayout);
}

/** radialLayout in TypeScript (operation 157 is the same steps, rust/src/layout.rs). */
export function radialLayoutTs(f: RadialDimensionFacts, text: Pt | null): RadialLayout {
  const length = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
  const mid = { x: (f.a.x + f.b.x) / 2, y: (f.a.y + f.b.y) / 2 };
  return { kind: "radial", diameter: f.diameter, a: f.a, b: f.b, text: text ?? mid, length };
}

/** An ordinate's layout from its facts. Without a text point, its text is put at the middle of the feature and the leader's end. */
/** An ordinate dimension's layout (dxf.wasm's operation 158), or ordinateLayoutTs's where no module is in use. */
export function ordinateLayout(f: OrdinateFacts, text: Pt | null): OrdinateLayout {
  const got = wasm.call(158, [f.origin.x, f.origin.y, f.feature.x, f.feature.y, f.leader.x, f.leader.y, f.xType ? 1 : 0, f.measurement, text ? 1 : 0, text ? text.x : 0, text ? text.y : 0]);
  return got === NO_WASM ? ordinateLayoutTs(f, text) : (got as OrdinateLayout);
}

/** ordinateLayout in TypeScript (operation 158 is the same steps, rust/src/layout.rs). */
export function ordinateLayoutTs(f: OrdinateFacts, text: Pt | null): OrdinateLayout {
  const mid = { x: (f.feature.x + f.leader.x) / 2, y: (f.feature.y + f.leader.y) / 2 };
  return { kind: "ordinate", origin: f.origin, feature: f.feature, leader: f.leader, text: text ?? mid, xType: f.xType, measurement: f.measurement };
}

/** The layout of any dimension's facts, by its kind (see WrittenDimensionFacts). */
export function anyDimensionLayout(f: WrittenDimensionFacts, text: Pt | null): AnyDimensionLayout {
  if ("kind" in f) {
    if (f.kind === "ordinate") return ordinateLayout(f, text);
    return f.kind === "angular" ? angularLayout(f, text) : radialLayout(f, text);
  }
  return dimensionLayout(f, text);
}

/**
 * The group code and value pairs of a DIMENSION after its common groups (layer, handle and owner, written by the
 * caller). `block` is the name of its anonymous block. `modern` is a file of AutoCAD 2000 or later, which also has
 * the subclass markers; R12 has none. Points and numbers are written as preciseNum writes them.
 */
export function dimensionPairs(l: AnyDimensionLayout, block: string, modern: boolean): [number, string][] {
  const out: [number, string][] = [];
  const point = (code: number, p: Pt): void => {
    out.push([code, preciseNum(p.x)], [code + 10, preciseNum(p.y)], [code + 20, "0"]);
  };
  if (modern) out.push([100, "AcDbDimension"]);
  out.push([2, block]);
  if (l.kind === "linear") {
    point(10, l.line);
    point(11, l.text);
    out.push([70, String((l.aligned ? 1 : 0) | OWN_BLOCK)], [3, "Standard"], [42, preciseNum(l.length)]);
    if (modern) out.push([100, l.aligned ? "AcDbAlignedDimension" : "AcDbRotatedDimension"]);
    // the second measured point is group 13 and the first is group 14, the order Vectorworks' DWG export writes them in
    point(13, l.b);
    point(14, l.a);
    if (!l.aligned) out.push([50, preciseNum(l.angle)]);
  } else if (l.kind === "angular") {
    // type 5, the three-point angular: the arc point is group 10, the measured points 13 and 14, the vertex 15
    point(10, l.arc);
    point(11, l.text);
    out.push([70, String(5 | OWN_BLOCK)], [3, "Standard"]);
    if (modern) out.push([100, "AcDb3PointAngularDimension"]);
    point(13, l.a);
    point(14, l.b);
    point(15, l.vertex);
  } else if (l.kind === "ordinate") {
    // type 6 ordinate, with bit 64 for an X-type one (it measures along x): the datum is group 10, the feature point 13
    // and the leader's end 14, as the DXF reference and ezdxf's OrdinateDimension have them; no 50 (its line is square to its measurement)
    point(10, l.origin);
    point(11, l.text);
    out.push([70, String(6 | (l.xType ? 64 : 0) | OWN_BLOCK)], [3, "Standard"], [42, preciseNum(l.measurement)]);
    if (modern) out.push([100, "AcDbOrdinateDimension"]);
    point(13, l.feature);
    point(14, l.leader);
  } else {
    // type 4 radius or 3 diameter: the first point is group 10 and the second 15, with the leader length 40 at 0 as the DWG has it
    point(10, l.a);
    point(11, l.text);
    out.push([70, String((l.diameter ? 3 : 4) | OWN_BLOCK)], [3, "Standard"]);
    if (modern) out.push([100, l.diameter ? "AcDbDiametricDimension" : "AcDbRadialDimension"]);
    point(15, l.b);
    out.push([40, "0"]);
  }
  return out;
}
