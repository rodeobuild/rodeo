// The VIEWPORT entity (type 34) of an AutoCAD 2000 DWG, in the R2000 field order of LibreDWG's dwg.spec (VIEWPORT, the
// non-DXF branch of its first and second R2000 blocks, then the handles after the common ones). The DWG writer
// (write.ts) fills these fields from the DXF VIEWPORT's groups and gives AutoCAD's own values for the rest: the
// defaults are those of the viewports in AutoCAD's own example_2000.dxf. The reader (read.ts, viewportEntity)
// reads the same fields in the same order, so a viewport written here reads back to its DXF groups.

import { BitWriter, HANDLE, type Vec3 } from "./dwgBits.ts";

/** The fields of one VIEWPORT, in the units the file keeps: angles in radians, lengths in drawing units. */
export interface ViewportFields {
  /** the centre on the sheet (10, 20, 30) */
  readonly centre: Vec3;
  /** the size on the sheet (40, 41) */
  readonly width: number;
  readonly height: number;
  /** the view target (17) and direction (16) */
  readonly target: Vec3;
  readonly direction: Vec3;
  /** the view twist (51), in radians */
  readonly twist: number;
  /** the model height the viewport shows (45) */
  readonly viewHeight: number;
  /** the lens length (42), the front and back clip planes (43, 44) */
  readonly lens: number;
  readonly front: number;
  readonly back: number;
  /** the snap angle (50), in radians */
  readonly snapAngle: number;
  /** the model point it looks at (12, 22), the snap base (13, 23), the snap and grid spacings (14, 24 and 15, 25) */
  readonly viewCentre: readonly [number, number];
  readonly snapBase: readonly [number, number];
  readonly snapUnit: readonly [number, number];
  readonly gridUnit: readonly [number, number];
  /** the circle zoom (72) */
  readonly circleZoom: number;
  /** the status flags (90) */
  readonly status: number;
  /** how the view is drawn: 0 wireframe, 2 hidden line, 3 to 6 shaded (281) */
  readonly render: number;
  /** the layer handles it freezes (331) */
  readonly frozen: readonly number[];
  /** the handle of the outline it is cut to (340), 0 for its own rectangle */
  readonly clip: number;
}

/**
 * The defaults AutoCAD 2000 writes for a viewport's fields the DXF gives no group for: the lens 50 mm, the snap and grid
 * spacings 10, the circle zoom 1000, the status 32800 (as example_2000.dxf's VIEWPORT has them), the UCS of the view on
 * the world axes and the render mode 0.
 */
export const VIEWPORT_DEFAULTS = {
  lens: 50,
  spacing: 10,
  circleZoom: 1000,
  status: 32800,
} as const;

/**
 * The VIEWPORT data stream after the common entity fields: the centre, size, view, clips and twist, the snap and grid,
 * the frozen layer count and status, the style sheet (empty), the render mode, and the UCS (on the world axes, UCS per
 * viewport on, as AutoCAD writes a paper viewport).
 */
export function viewportData(v: ViewportFields): BitWriter {
  const d = new BitWriter();
  d.bd3(v.centre);
  d.bd(v.width);
  d.bd(v.height);
  d.bd3(v.target);
  d.bd3(v.direction);
  d.bd(v.twist);
  d.bd(v.viewHeight);
  d.bd(v.lens);
  d.bd(v.front);
  d.bd(v.back);
  d.bd(v.snapAngle);
  d.rd2(v.viewCentre[0], v.viewCentre[1]);
  d.rd2(v.snapBase[0], v.snapBase[1]);
  d.rd2(v.snapUnit[0], v.snapUnit[1]);
  d.rd2(v.gridUnit[0], v.gridUnit[1]);
  d.bs(v.circleZoom);
  d.bl(v.frozen.length);
  d.bl(v.status);
  d.tv(""); // style sheet
  d.rc(v.render);
  d.bit(0); // UCS at origin (74)
  d.bit(1); // UCS per viewport (71)
  d.bd3({ x: 0, y: 0, z: 0 }); // UCS origin
  d.bd3({ x: 1, y: 0, z: 0 }); // UCS X direction
  d.bd3({ x: 0, y: 1, z: 0 }); // UCS Y direction
  d.bd(0); // UCS elevation
  d.bs(0); // UCS orthographic view
  return d;
}

/**
 * The VIEWPORT handle stream after the common entity handles: each frozen layer (a hard pointer), the clip boundary, the
 * viewport entity header and the named and base UCS, which the writer leaves empty.
 */
export function viewportHandles(frozen: readonly number[], clip = 0): BitWriter {
  const h = new BitWriter();
  for (const layer of frozen) h.h(HANDLE.hardPointer, layer);
  h.h(HANDLE.hardPointer, clip); // clip boundary (340)
  h.h(HANDLE.hardPointer, 0); // viewport entity header (none written)
  h.h(HANDLE.hardPointer, 0); // named UCS (345)
  h.h(HANDLE.hardPointer, 0); // base UCS (346)
  return h;
}
