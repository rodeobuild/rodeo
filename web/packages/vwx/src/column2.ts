// The Vectorworks Column plug-in object (plug-in name "Column2"), rectangular base, shaft and capital,
// its parameters read from the object's own parameter record (type 48, format "Column2", see params.ts),
// and the architectural solid those parameters make, as Vectorworks' STL, OBJ and DWG exports have it.
//
// What drives what, from the case building.column.free (2023 save; the STL export agrees with it):
//   OA Height 3000             the column's overall height, from its origin (z = 0) to the top of the capital
//   Use Base, Base Width,      the base block, centred on the origin: Base Width x Base Depth, Base Height
//     Base Depth, Base Height  high from z = 0 (600 x 600 x 250)
//   Shaft Width, Shaft Depth   the shaft, centred on the origin, from the base's top to the capital's bottom
//                              (500 x 500, z 250 to 2800)
//   Use Capital, Capital Width,
//     Capital Depth, Capital Height   the capital, centred, at the top: its height is taken from the overall
//                              height (600 x 600 x 200, z 2800 to 3000)
//   Use Component              "Architectural Only": the structural member (Struct Width, Struct Height...) is not
//                              part of this solid, so it is not drawn here
//   Shaft Type, Base Type,     "Rectangular" (or "Square") is the only shape drawn here; a round or other
//   Capital Type               section is not, and no solid is made for it
// Taper, plates (Use Top Plate, Use Base Plate) and the divider are not in this solid.
//
// The solid is three closed blocks, one per part, each wound counter-clockwise seen from outside (Mesh3D's
// convention). The blocks touch at their faces and are not joined; the STL export joins them into one
// solid with the same bounds and volume.

import { NO_WASM } from "@rodeo.build/format";
import type { RecordField } from "./types.ts";
import { wasm } from "./wasm.ts";

export const COLUMN2 = "Column2";

export interface Column2Params {
  overallHeight: number;
  shaftWidth: number;
  shaftDepth: number;
  base: { width: number; depth: number; height: number } | null;
  capital: { width: number; depth: number; height: number } | null;
}

function num(fields: readonly RecordField[], name: string): number | null {
  const v = fields.find((f) => f.name === name)?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function flag(fields: readonly RecordField[], name: string): boolean {
  return fields.find((f) => f.name === name)?.value === true;
}
function text(fields: readonly RecordField[], name: string): string {
  const v = fields.find((f) => f.name === name)?.value;
  return typeof v === "string" ? v : "";
}

/** Reads a Column2's parameters from its record's fields; null when a size is missing or the shaft is not rectangular. */
export function column2Params(fields: readonly RecordField[]): Column2Params | null {
  const out = wasm.call(1403, [fields]);
  return out === NO_WASM ? column2ParamsTs(fields) : (out as Column2Params | null);
}

export function column2ParamsTs(fields: readonly RecordField[]): Column2Params | null {
  const overallHeight = num(fields, "OA Height");
  const shaftWidth = num(fields, "Shaft Width");
  const shaftDepth = num(fields, "Shaft Depth");
  if (overallHeight === null || shaftWidth === null || shaftDepth === null) return null;
  if (!["Rectangular", "Square"].includes(text(fields, "ShaftType"))) return null;
  const block = (on: string, w: string, d: string, h: string, type: string): { width: number; depth: number; height: number } | null | undefined => {
    if (!flag(fields, on)) return null;
    if (!["Rectangular", "Square"].includes(text(fields, type))) return undefined;
    const width = num(fields, w);
    const depth = num(fields, d);
    const height = num(fields, h);
    return width === null || depth === null || height === null ? undefined : { width, depth, height };
  };
  const base = block("Use Base", "Base Width", "Base Depth", "Base Height", "BaseType");
  const capital = block("Use Capital", "Capital Width", "Capital Depth", "Capital Height", "CapitalType");
  if (base === undefined || capital === undefined) return null;
  return { overallHeight, shaftWidth, shaftDepth, base, capital };
}

/** Eight-sided-free box: twelve triangles, nine floats each, counter-clockwise from outside. */
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, out: number[]): void {
  const quad = (a: number[], b: number[], c: number[], d: number[]): void => {
    out.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // top
  quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]); // bottom
  quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]); // +x
  quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]); // -x
  quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]); // +y
  quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // -y
}

/**
 * The column's solids in the object's frame (origin at its base's centre on the floor): the base, the
 * shaft and the capital, each a closed block. Null when the parameters don't make a column.
 */
export function column2Solid(p: Column2Params): Float32Array | null {
  const out = wasm.call(1404, [p]);
  return out === NO_WASM ? column2SolidTs(p) : (out as Float32Array | null);
}

export function column2SolidTs(p: Column2Params): Float32Array | null {
  const capH = p.capital?.height ?? 0;
  const baseH = p.base?.height ?? 0;
  const shaftTop = p.overallHeight - capH;
  if (p.overallHeight <= 0 || shaftTop <= baseH || p.shaftWidth <= 0 || p.shaftDepth <= 0) return null;
  const out: number[] = [];
  const hw = p.shaftWidth / 2;
  const hd = p.shaftDepth / 2;
  if (p.base) box(-p.base.width / 2, p.base.width / 2, -p.base.depth / 2, p.base.depth / 2, 0, baseH, out);
  box(-hw, hw, -hd, hd, baseH, shaftTop, out);
  if (p.capital) box(-p.capital.width / 2, p.capital.width / 2, -p.capital.depth / 2, p.capital.depth / 2, shaftTop, p.overallHeight, out);
  return Float32Array.from(out);
}
