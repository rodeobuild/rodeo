// The paper spaces of a DXF file after R12: each sheet layer is a layout, and each plan viewport on it a VIEWPORT entity
// on that layout's paper. This file gives the viewports' geometry as the file takes it (dxf.ts writes the entities).
// A sheet's coordinates are centred on 0, 0 in millimetres, and the layout's limits are set to the sheet's own edges, so
// a paper point is the sheet point, with nothing moved. Rodeo's viewport looks at the design point at its box's middle,
// and its scale is the model millimetres each sheet millimetre shows (1:scale).

import type { Affine, BBox, Pt, Visibility } from "@rodeo.build/vwx/types";
import type { DxfSource } from "./dxfGather.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A plan viewport on a sheet as a DXF VIEWPORT takes it. */
export interface PaperViewport {
  /** the viewport object's id */
  readonly id: string;
  /** what it shows on the sheet, its crop's bounds or its box, in millimetres from the sheet's centre (the sheet's centre is 0, 0) */
  readonly box: BBox;
  /** drawing scale (48 for 1:48): model millimetres per sheet millimetre */
  readonly scale: number;
  /** the design point at the middle of its box: the model point it looks at, in millimetres */
  readonly at: Pt;
  /** the design layers it lists, by id, with how it shows each one (a layer it does not list is hidden in it) */
  readonly layers: readonly { readonly id: string; readonly visibility: Visibility }[];
  /** the class visibility it sets, by class index (a class it does not list keeps its own) */
  readonly classes: ReadonlyMap<number, Visibility>;
  /** true when it is cropped to a shape that isn't a level rectangle: the file takes its bounds, as a plain rectangle */
  readonly outline: boolean;
  /** how far the drawing is turned on the sheet, in degrees anticlockwise */
  readonly twist: number;
  /** `at` on the view's own axes, which are the world's turned back by the twist */
  readonly viewCentre: Pt;
  /** the clip outline on the sheet, in millimetres from the sheet's centre, when `outline` (null for a plain box) */
  readonly ring: readonly Pt[] | null;
}

/** The plan viewports of a sheet, and how many of its viewports are not plans (left out, as the file has no such view). */
export interface PaperViewports {
  readonly plans: readonly PaperViewport[];
  readonly notPlans: number;
}

/** The plan viewports on a sheet layer, in stacking order, with the viewports that are not plans counted. */
export function paperViewportsOf(doc: Pick<DxfSource, "viewports" | "viewportIds" | "viewport">, sheetId: string): PaperViewports {
  const plans: PaperViewport[] = [];
  for (const v of doc.viewports(sheetId)) {
    if (!doc.viewport(v.id)) continue;
    const { x0, y0, x1, y1, outline } = v.clip;
    const box = { x0, y0, x1, y1 };
    const at = designPoint(v.m, { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 });
    const turned = v.m.b !== 0 || v.m.c !== 0;
    const size = Math.hypot(v.m.a, v.m.b);
    plans.push({
      id: v.id,
      box,
      scale: v.scale,
      at,
      layers: v.layers.map((l) => ({ id: l.id, visibility: l.visibility })),
      classes: v.classes,
      outline: outline !== undefined && !fills(outline, box),
      twist: turned ? (Math.atan2(v.m.b, v.m.a) * 180) / Math.PI : 0,
      viewCentre: turned ? { x: (v.m.a * at.x - v.m.b * at.y) / size, y: (v.m.b * at.x + v.m.a * at.y) / size } : at,
      ring: outline !== undefined && !fills(outline, box) ? outline : null,
    });
  }
  return { plans, notPlans: doc.viewportIds(sheetId).length - plans.length };
}

/** Whether `ring` is the level rectangle `b`: four points, each on one of its corners and no two on the same one. */
function fills(ring: readonly Pt[], b: BBox): boolean {
  const eps = 1e-6 * Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const corners = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
  const at = ring.map((p) => corners.findIndex((c) => Math.abs(p.x - c.x) <= eps && Math.abs(p.y - c.y) <= eps));
  return ring.length === 4 && at.every((c, i) => c >= 0 && at.indexOf(c) === i && (at[(i + 1) % 4] - c) % 2 !== 0);
}

/** The design point a sheet point comes from under a viewport's transform m (sheet = m applied to design). */
/** The point p taken back through the placement m (dxf.wasm's operation 154), or designPointTs's where no module is in use. */
export function designPoint(m: Affine, p: Pt): Pt {
  const got = wasm.call(154, [m.a, m.b, m.c, m.d, m.e, m.f, p.x, p.y]);
  return got === NO_WASM ? designPointTs(m, p) : (got as Pt);
}

/** designPoint in TypeScript (the module's operation 154 is the same steps, rust/src/layout.rs). */
export function designPointTs(m: Affine, p: Pt): Pt {
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || det === 0) return { x: 0, y: 0 };
  const x = p.x - m.e;
  const y = p.y - m.f;
  return { x: (m.d * x - m.c * y) / det, y: (-m.b * x + m.a * y) / det };
}
