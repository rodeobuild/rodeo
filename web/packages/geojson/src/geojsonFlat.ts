// geojson.wasm's flat reading (rust/src/flat.rs, operation 2) made into read.ts's GeoJsonRead: the same sets, keys in
// the same order and values to the bit. The module sends each kind's vertices, counts and attribute columns in two typed
// arrays, with every field name and text in one string (flat.rs's head has the layout); making the objects here costs
// far less than the module's objects crossing one by one (operations 0 and 1), which kept those no faster than read.ts.

import type { Pt } from "@rodeo.build/vwx";
import { type CoordinateSystem, type DbfField, type DbfValue, type ShapeGeometry, type Shapefile, WGS84 } from "@rodeo.build/shapefile";
import type { GeoJsonRead } from "./read.ts";

/** Operation 2's answer for a file it reads. */
export interface FlatRead {
  features: number;
  noGeometry: number;
  notes: string[];
  /** 0 for none, 1 for WGS 84 (geo.ts's WGS84), else the system */
  crs: 0 | 1 | CoordinateSystem;
  text: string;
  f: Float64Array;
  u: Uint32Array;
}

const WORDS = ["points", "lines", "polygons"] as const;
const TYPES = ["N", "L", "C"] as const;
/** a text column's row with no value */
const NONE = 0xffffffff;

/** read.ts's readGeoJson answer from operation 2's, for a file read under `name`. */
export function readOfFlat(a: FlatRead, name: string): GeoJsonRead {
  const { f, u, text } = a;
  const crs = a.crs === 0 ? null : a.crs === 1 ? WGS84 : a.crs;
  let fi = 0;
  let ui = 1;
  const sets: Shapefile[] = [];
  for (let s = u[0]!; s > 0; s--) {
    const kind = u[ui]!;
    const rows = u[ui + 1]!;
    const vertices = u[ui + 2]!;
    const counts = u[ui + 3]!;
    const fieldCount = u[ui + 4]!;
    const hasBox = u[ui + 5] === 1;
    ui += 6;
    // the features (recordsOf's geometries, in order)
    let v = fi;
    let j = ui;
    const run = (count: number): Pt[] => {
      const pts: Pt[] = new Array(count);
      for (let i = 0; i < count; i++, v += 2) pts[i] = { x: f[v]!, y: f[v + 1]! };
      return pts;
    };
    const features: ShapeGeometry[] = new Array(rows);
    if (kind === 0) {
      for (let r = 0; r < rows; r++) features[r] = { kind: "point", points: run(u[j++]!) };
    } else if (kind === 1) {
      for (let r = 0; r < rows; r++) {
        const count = u[j++]!;
        const parts: Pt[][] = new Array(count);
        for (let p = 0; p < count; p++) parts[p] = run(u[j++]!);
        features[r] = { kind: "line", parts };
      }
    } else {
      for (let r = 0; r < rows; r++) {
        const count = u[j++]!;
        const polygons: { outer: Pt[]; holes: Pt[][] }[] = new Array(count);
        for (let p = 0; p < count; p++) {
          const outer = run(u[j++]!);
          const holeCount = u[j++]!;
          const holes: Pt[][] = new Array(holeCount);
          for (let h = 0; h < holeCount; h++) holes[h] = run(u[j++]!);
          polygons[p] = { outer, holes };
        }
        features[r] = { kind: "polygon", polygons };
      }
    }
    fi += 2 * vertices;
    ui += counts;
    let bbox: Shapefile["bbox"] = null;
    if (hasBox) {
      bbox = { x0: f[fi]!, y0: f[fi + 1]!, x1: f[fi + 2]!, y1: f[fi + 3]! };
      fi += 4;
    }
    // the fields, and where each one's column starts: numbers in f, the rest in u (fieldsOf's table)
    const fields: DbfField[] = new Array(fieldCount);
    const types: number[] = new Array(fieldCount);
    const at: number[] = new Array(fieldCount);
    const tables: string[][] = new Array(fieldCount);
    for (let k = 0; k < fieldCount; k++) {
      const type = f[fi + 2]!;
      fields[k] = { name: text.slice(f[fi]!, f[fi + 1]!), type: TYPES[type]!, length: f[fi + 3]!, decimals: f[fi + 4]! };
      types[k] = type;
      fi += 5;
      if (type === 0) {
        at[k] = fi;
        fi += rows;
      } else if (type === 1) {
        at[k] = ui;
        ui += rows;
      } else {
        const entries = u[ui]!;
        at[k] = ui + 1;
        ui += 1 + rows;
        const t: string[] = new Array(entries);
        for (let e = 0; e < entries; e++, ui += 2) t[e] = text.slice(u[ui]!, u[ui + 1]!);
        tables[k] = t;
      }
    }
    const table: DbfValue[][] = new Array(rows);
    for (let r = 0; r < rows; r++) {
      const row: DbfValue[] = [];
      for (let k = 0; k < fieldCount; k++) {
        const type = types[k];
        if (type === 0) {
          const x = f[at[k]! + r]!;
          row.push(x === x ? x : null);
        } else if (type === 1) {
          const b = u[at[k]! + r]!;
          row.push(b === 2 ? null : b === 1);
        } else {
          const e = u[at[k]! + r]!;
          row.push(e === NONE ? null : tables[k]![e]!);
        }
      }
      table[r] = row;
    }
    sets.push({ name: `${name} ${WORDS[kind]}`, features, fields, rows: table, crs, skipped: 0, bbox });
  }
  return { sets, features: a.features, noGeometry: a.noGeometry, notes: a.notes };
}
