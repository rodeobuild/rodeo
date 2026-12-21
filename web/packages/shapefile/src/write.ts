// Shapefiles written (File > Export > Export Shapefile…): one geometry kind a set, as the format
// holds — points (or multipoints when a feature has several), polylines or polygons — with its
// index (.shx), its attribute table (.dbf, UTF-8, which the .cpg says) and no projection (.prj),
// since the set's coordinate system is the drawing's, which the export names where it can (projectionFile). Polygon outlines run clockwise and
// holes anticlockwise, rings closed, as the format asks. When a vertex has a height (its `z`), the
// set is written as the Z type of its kind (PointZ, PolyLineZ, PolygonZ and so on) with the heights
// and the header's Z range; the M values the Z types carry are NoData, the header's M range is zero.

import { NO_WASM } from "@rodeo.build/format";
import type { DbfValue, Pt3, Shapefile, ShapeGeometry } from "./read.ts";
import { wasm } from "./wasm.ts";

/** The smallest of a list (Infinity for none): what Math.min(...list) gives, without a spread that throws on a long list. */
function minOf(xs: readonly number[]): number {
  let m = Infinity;
  for (const x of xs) m = Math.min(m, x);
  return m;
}

/** The largest of a list, `start` for none: what Math.max(start, ...list) gives, without a spread that throws on a long list. */
function maxOf(xs: readonly number[], start = -Infinity): number {
  let m = start;
  for (const x of xs) m = Math.max(m, x);
  return m;
}

export interface DbfColumn {
  name: string;
  kind: "text" | "number" | "integer" | "boolean";
}

/** the files of one shapefile set, by extension */
export interface ShapefileSet {
  shp: Uint8Array;
  shx: Uint8Array;
  dbf: Uint8Array;
  cpg: Uint8Array;
}

/** Twice the ring's signed area, positive anticlockwise. */
function area2(ring: readonly Pt3[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
  return a;
}

/** The ring closed, running clockwise (an outline) or anticlockwise (a hole). */
function ringOf(points: readonly Pt3[], clockwise: boolean): Pt3[] {
  const r = area2(points) < 0 === clockwise ? [...points] : [...points].reverse();
  const a = r[0];
  const b = r[r.length - 1];
  if (a.x !== b.x || a.y !== b.y) r.push({ ...a });
  return r;
}

/** A feature's parts as the file stores them: its points, or its rings and lines. */
function partsOf(g: ShapeGeometry): Pt3[][] {
  if (g.kind === "point") return [g.points];
  if (g.kind === "line") return g.parts;
  return g.polygons.flatMap((p) => [ringOf(p.outer, true), ...p.holes.map((h) => ringOf(h, false))]);
}

/**
 * The .prj text for an EPSG code the drawing's georeference can name: WGS 84 / UTM (32601 to 32660
 * north, 32701 to 32760 south) and WGS 84 / Pseudo-Mercator (3857), in the OGC well-known text with
 * the authority codes. Null for any other code, when no .prj should be written.
 */
export function projectionFile(epsg: number): string | null {
  // shapefile.wasm op 11, routed for parity (one call per export; a call costs about 3.5 µs in the module against 0.1 µs in
  // TypeScript, so 100,000 calls take 357 ms against 9.6 ms, see shapefileGeoWasm.check.ts). The TypeScript body is below.
  const out = wasm.call(11, [epsg]);
  return out === NO_WASM ? projectionFileTs(epsg) : (out as string | null);
}

export function projectionFileTs(epsg: number): string | null {
  const geographic = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';
  const metre = 'UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["Easting",EAST],AXIS["Northing",NORTH]';
  if (epsg === 3857) {
    return `PROJCS["WGS 84 / Pseudo-Mercator",${geographic},PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],${metre},EXTENSION["PROJ4","+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs"],AUTHORITY["EPSG","3857"]]`;
  }
  const south = epsg >= 32701 && epsg <= 32760;
  if (!((epsg >= 32601 && epsg <= 32660) || south)) return null;
  const zone = south ? epsg - 32700 : epsg - 32600;
  // a zone's central meridian: 6 degrees a zone, zone 1 centred on -177
  const meridian = zone * 6 - 183;
  return `PROJCS["WGS 84 / UTM zone ${zone}${south ? "S" : "N"}",${geographic},PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",${meridian}],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",${south ? 10000000 : 0}],${metre},AUTHORITY["EPSG","${epsg}"]]`;
}

/** The DBF field names: letters, digits and _, at most 10, unique (a number added where two meet). */
export function dbfNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((n) => {
    const base = (n.normalize("NFKD").replace(/[^\w]/g, "_").replace(/^_+|_+$/g, "") || "FIELD").slice(0, 10);
    let name = base;
    for (let i = 1; taken.has(name.toUpperCase()); i++) name = `${base.slice(0, 10 - String(i).length - 1)}_${i}`;
    taken.add(name.toUpperCase());
    return name;
  });
}

const utf8 = new TextEncoder();

/** A string with an unpaired surrogate (UTF-8 cannot hold one, and the TypeScript writes it as U+FFFD). */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * The rows as shapefile.wasm's operation 5 takes them, flat: `cells` has per cell a kind (0 nothing, 1 a number, 2 false,
 * 3 true, 4 text), `nums` a number's value, `text` the UTF-8 of every text cell in cell order, and `textLen` each text's
 * byte length. Typed arrays cross as memory, where an object per cell was most of the module's first call. Gives undefined
 * for a cell the module does not take (an object, a string with an unpaired surrogate): the TypeScript writes that set.
 */
function flatRows(columns: readonly DbfColumn[], rows: readonly DbfValue[][]): { n: number; cells: Uint8Array; nums: Float64Array; text: Uint8Array; textLen: Float64Array } | undefined {
  const cols = columns.length;
  const n = rows.length;
  const cells = new Uint8Array(n * cols);
  const nums = new Float64Array(n * cols);
  const textLen = new Float64Array(n * cols);
  let units = 0;
  for (const row of rows) for (let c = 0; c < cols; c++) if (typeof row[c] === "string") units += (row[c] as string).length;
  // UTF-8 is at most three bytes a UTF-16 unit
  const text = new Uint8Array(3 * units);
  let at = 0;
  for (let r = 0; r < n; r++) {
    const row = rows[r]!;
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      const v = row[c];
      if (v === null || v === undefined) continue;
      if (typeof v === "number") {
        cells[k] = 1;
        nums[k] = v;
      } else if (typeof v === "boolean") cells[k] = v ? 3 : 2;
      else if (typeof v === "string") {
        if (LONE_SURROGATE.test(v)) return undefined;
        const { written } = utf8.encodeInto(v, text.subarray(at));
        cells[k] = 4;
        textLen[k] = written ?? 0;
        at += written ?? 0;
      } else return undefined;
    }
  }
  return { n, cells, nums, text: text.subarray(0, at), textLen };
}

/** The text's UTF-8 bytes, cut to `max` without splitting a character. */
function bytesUpTo(s: string, max: number): Uint8Array {
  const b = utf8.encode(s);
  if (b.length <= max) return b;
  let end = max;
  while (end > 0 && (b[end] & 0xc0) === 0x80) end--;
  return b.subarray(0, end);
}

/** Decimals a number needs, at most 8. */
function decimalsOf(n: number): number {
  for (let d = 0; d < 8; d++) if (Math.abs(Number(n.toFixed(d)) - n) <= Math.abs(n) * 1e-12) return d;
  return 8;
}

/** The clock's date for a .dbf header: year less 1900, month, day. */
function clockYmd(): [number, number, number] {
  const now = new Date();
  return [now.getFullYear() - 1900, now.getMonth() + 1, now.getDate()];
}

/** The columns as shapefile.wasm takes them: names as Unicode NFKD gives them, which the module does not have. */
function columnsPlan(columns: readonly DbfColumn[]): { name: string; kind: string }[] {
  return columns.map((c) => ({ name: c.name.normalize("NFKD"), kind: c.kind }));
}

/**
 * From this many rows dbfTable writes through shapefile.wasm when it is in use. Headless Chromium, a fresh page's first call
 * (median of 5) against the TypeScript, 2026-12-15: 500 rows 3.3 ms against 2.2 (loses), 1,000 rows 3.9 against 4.3,
 * 3,000 rows 6.4 against 11.4, 10,000 rows 12.1 against 34.5; warm, the module wins from 500 rows (0.4 against 1.2).
 */
export const DBF_MODULE_MIN_ROWS = 1000;

/**
 * DBF_MODULE_MIN_ROWS once operation 6 has run on the module (`wasm.warm(6)`: the warm-up below, which the editor runs
 * while Export Shapefile's options are asked). Plain node, warm, 2026-12-17, five columns of every kind: 3 rows 6.5 µs
 * against 8.4, 10 rows 12.8 against 26.8, 100 rows 88 against 274, 900 rows 0.81 ms against 2.70 (long texts 1.4 to
 * 2.7 times as fast). One row still loses (5.5 µs against 4.1; long texts 7.4 against 5.7): the call's own cost, the
 * columns and the row encoded and the table copied out, is more than the row's work.
 */
export const DBF_MODULE_WARM_MIN_ROWS = 3;

/**
 * The .dbf of `columns` holding `rows` as shapefile.wasm writes it, or undefined when no module is in use or it hands the
 * table back. dbfTable calls it from DBF_MODULE_MIN_ROWS rows; the check compares both.
 */
export function dbfTableWasm(columns: readonly DbfColumn[], rows: readonly DbfValue[][]): Uint8Array | undefined {
  if (!wasm.inUse()) return undefined;
  const out = wasm.call(6, [{ columns: columnsPlan(columns), rows, ymd: clockYmd() }]);
  return out === NO_WASM ? undefined : (out as Uint8Array);
}

/** A .dbf table of `columns` holding `rows`, in UTF-8: shapefile.wasm's from DBF_MODULE_MIN_ROWS rows (DBF_MODULE_WARM_MIN_ROWS once warm), else the TypeScript's. */
export function dbfTable(columns: readonly DbfColumn[], rows: readonly DbfValue[][]): Uint8Array {
  if (rows.length >= (wasm.warm(6) ? DBF_MODULE_WARM_MIN_ROWS : DBF_MODULE_MIN_ROWS)) {
    const out = dbfTableWasm(columns, rows);
    if (out) return out;
  }
  const names = dbfNames(columns.map((c) => c.name));
  const specs = columns.map((c, i) => {
    const values = rows.map((r) => r[i]).filter((v) => v !== null && v !== undefined);
    if (c.kind === "boolean") return { type: "L", length: 1, decimals: 0 };
    if (c.kind === "integer" || c.kind === "number") {
      const nums = values.map(Number).filter(Number.isFinite);
      const decimals = c.kind === "integer" ? 0 : maxOf(nums.map(decimalsOf), 0);
      const length = Math.min(20, maxOf(nums.map((n) => n.toFixed(decimals).length), 1));
      return { type: "N", length: Math.max(length, decimals + 2), decimals };
    }
    return { type: "C", length: Math.min(254, maxOf(values.map((v) => utf8.encode(String(v)).length), 1)), decimals: 0 };
  });
  const headerSize = 32 + 32 * columns.length + 1;
  const recordSize = 1 + specs.reduce((n, s) => n + s.length, 0);
  const out = new Uint8Array(headerSize + recordSize * rows.length + 1);
  const v = new DataView(out.buffer);
  const now = new Date();
  out[0] = 0x03;
  out.set([now.getFullYear() - 1900, now.getMonth() + 1, now.getDate()], 1);
  v.setUint32(4, rows.length, true);
  v.setUint16(8, headerSize, true);
  v.setUint16(10, recordSize, true);
  specs.forEach((s, i) => {
    const at = 32 + 32 * i;
    out.set(utf8.encode(names[i]), at);
    out[at + 11] = s.type.charCodeAt(0);
    out[at + 16] = s.length;
    out[at + 17] = s.decimals;
  });
  out[headerSize - 1] = 0x0d;
  rows.forEach((row, r) => {
    let at = headerSize + r * recordSize;
    out[at++] = 0x20;
    specs.forEach((s, i) => {
      const value = row[i];
      const cell = out.subarray(at, at + s.length);
      cell.fill(0x20);
      if (value !== null && value !== undefined) {
        if (s.type === "L") cell[0] = value ? 0x54 : 0x46;
        else if (s.type === "N") {
          const n = Number(value);
          const t = Number.isFinite(n) ? n.toFixed(s.decimals) : "";
          if (t.length <= s.length) cell.set(utf8.encode(t), s.length - t.length);
        } else cell.set(bytesUpTo(String(value), s.length));
      }
      at += s.length;
    });
  });
  out[out.length - 1] = 0x1a;
  return out;
}

/** Whether a set's vertices carry heights: then the set is written as its Z type. */
function hasHeights(features: readonly (ShapeGeometry | null)[]): boolean {
  return features.some((f) => f && partsOf(f).some((p) => p.some((q) => typeof q.z === "number")));
}

/** The shape type a set of features is written as: its Z type when the vertices have heights. */
function shapeType(kind: ShapeGeometry["kind"], features: readonly (ShapeGeometry | null)[]): number {
  const z = hasHeights(features);
  if (kind === "line") return z ? 13 : 3;
  if (kind === "polygon") return z ? 15 : 5;
  const single = features.every((f) => !f || (f.kind === "point" && f.points.length === 1));
  if (single) return z ? 11 : 1;
  return z ? 18 : 8;
}

/** NoData for the M values a Z type carries (below -10^38, as the format says). */
const NO_M = -1e39;

/**
 * The set as shapefile.wasm writes it, or undefined when no module is in use or it hands the set back. shapefileSet runs
 * it once operation 5 has run on the module, or for a set of MODULE_MIN_FEATURES features or more (shapefileExportRoute.check.ts times both).
 */
export function shapefileSetWasm(kind: ShapeGeometry["kind"], features: readonly (ShapeGeometry | null)[], columns: readonly DbfColumn[], rows: readonly DbfValue[][]): ShapefileSet | undefined {
  if (!wasm.inUse()) return undefined;
  const flat = flatRows(columns, rows);
  if (!flat) return undefined;
  const { structure, xy, z, zk } = flatPlan(features);
  const out = wasm.call(5, [{ kind, structure, xy, z, zk, columns: columnsPlan(columns), ...flat, ymd: clockYmd() }]);
  return out === NO_WASM ? undefined : (out as ShapefileSet);
}

/**
 * The .shp and .shx of features of one kind (null features written as null shapes), and the
 * .dbf of their rows. A vertex without a height, in a set that has some, is written at height 0.
 */
export function shapefileSet(kind: ShapeGeometry["kind"], features: readonly (ShapeGeometry | null)[], columns: readonly DbfColumn[], rows: readonly DbfValue[][]): ShapefileSet {
  if (wasm.warm(5) || features.length >= MODULE_MIN_FEATURES) {
    const out = shapefileSetWasm(kind, features, columns, rows);
    if (out) return out;
  }
  return shapefileSetTs(kind, features, columns, rows);
}

/**
 * shapefileSet's gate. Once operation 5 has run on the module (`wasm.warm(5)`: its warm-up, below, which the editor runs
 * while the Export Shapefile dialog asks, or an earlier export), every set goes to it: its code is compiled, and its first
 * set wins from one feature. In Chromium 156 (2026-12-14, the flat input, a fresh browser a sample, the median of 5, lines
 * with heights and four columns) a warmed module's first set of one feature takes 0.07 ms against the TypeScript's 0.54,
 * 100 0.30 against 1.18, 1,000 2.8 against 5.6; shapefileExportRoute.check.ts holds it in fresh Node processes.
 *
 * Until then (a program that hands over the module and never warms it), sets of this many features or more go to the
 * module: its first call compiles the code it reaches (about 2 ms), which only a set this big makes up for. The module is
 * about twice as fast warm from 300 features. In fresh Node processes the first call wins or ties (within 5%) for points
 * at 1,500 (8.2 ms against 8.1), lines and polygons from 750 and 500 (shapefileExportRoute.check.ts), but a later run
 * had 1,500 points with heights 6% over (7.9 against 7.4) and 2,000 points win (9.0 against 9.4); in Chromium 156 it
 * loses at 500 lines (4.0 against 3.5) and wins from 1,000 (5.5 against 5.6, 1,500 6.8 against 7.3). One gate for the
 * three kinds: 2,000 (1,500 from the first fresh-process timings, 3,000 while the set crossed as objects).
 */
export const MODULE_MIN_FEATURES = 2000;

/** The warm-up's made-up sets: a column of each kind, and points with heights, lines, and polygons with a hole. */
function warmSets(): { columns: DbfColumn[]; rows: DbfValue[][]; sets: [ShapeGeometry["kind"], (ShapeGeometry | null)[]][] } {
  const columns: DbfColumn[] = [
    { name: "Layer", kind: "text" },
    { name: "Count", kind: "integer" },
    { name: "Area (m²)", kind: "number" },
    { name: "Shown", kind: "boolean" },
  ];
  const rows = [
    ["Walls", 3, 12.25, true],
    // non-ASCII text, an integer left empty, a number with no value (NaN), a boolean left empty
    ["Café", null, Number.NaN, null],
  ];
  const ring = (x: number): Pt3[] => [{ x, y: 0 }, { x: x + 10, y: 0 }, { x: x + 10, y: 10 }, { x, y: 0 }];
  const sets: [ShapeGeometry["kind"], (ShapeGeometry | null)[]][] = [
    ["point", [{ kind: "point", points: [{ x: 1.5, y: 2.25, z: 3 }] }, null]],
    ["line", [{ kind: "line", parts: [[{ x: 0, y: 0 }, { x: 5.5, y: 1 }], [{ x: 2, y: 2 }, { x: 3, y: 4 }]] }, { kind: "line", parts: [[{ x: 1, y: 1 }, { x: 9, y: 9 }]] }]],
    ["polygon", [{ kind: "polygon", polygons: [{ outer: ring(0), holes: [[{ x: 2, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }, { x: 2, y: 2 }]] }] }, null]],
  ];
  return { columns, rows, sets };
}

/** A set's files as readShapefiles takes them (operation 0). */
const warmFiles = (set: ShapefileSet): Map<string, Uint8Array> => new Map([["warm.shp", set.shp], ["warm.shx", set.shx], ["warm.dbf", set.dbf], ["warm.cpg", set.cpg]]);

// the module's warm-up (format's WasmSlot.warmWith): a made-up set of each kind, points with heights, lines and
// polygons with a hole, a null feature, and a column of each kind (one name with characters a .dbf name can't hold, a
// row of non-ASCII text, a NaN and an empty boolean), as shapefileSetWasm passes them, so operation 5's
// usual code runs once; then the polygons read back (operation 0). Here (warmHere) the sets go through shapefileSetWasm,
// so the plans it makes are compiled too
wasm.warmWith(
  () => {
    const { columns, rows, sets } = warmSets();
    const plan = columnsPlan(columns);
    const flat = flatRows(columns, rows)!;
    const writes = sets.map(([kind, features]) => [5, [{ kind, ...flatPlan(features), columns: plan, ...flat, ymd: clockYmd() }]] as const);
    // and the reader (readShapefiles, operation 0) on the polygon set as the TypeScript writes it
    const [kind, features] = sets[2]!;
    // and a .dbf on its own (dbfTable, operation 6)
    const table = [6, [{ columns: plan, rows, ymd: clockYmd() }]] as const;
    return [...writes, [0, [warmFiles(shapefileSetTs(kind, features, columns, rows))]] as const, table];
  },
  () => {
    const { columns, rows, sets } = warmSets();
    let polygons: ShapefileSet | undefined;
    for (const [kind, features] of sets) polygons = shapefileSetWasm(kind, features, columns, rows);
    if (polygons) wasm.call(0, [warmFiles(polygons)]);
    dbfTableWasm(columns, rows);
  },
);

/**
 * A set as shapefile.wasm takes it, flat (an object for each vertex crossed about 1 µs apiece, which was most of the
 * module's time): `structure` has per feature a code, 0 for a null feature, 1 for points then their count, 2 for lines
 * then their part count and each part's length, 3 for polygons then their count and, for each, its outer ring's length,
 * its hole count and each hole's length. The vertices, in the order the structure reads them (outer ring, then holes),
 * are `xy` (x and y, interleaved), `z` (the heights, 0 where there is none) and `zk` (1 where a vertex has a height).
 */
function flatPlan(features: readonly (ShapeGeometry | null)[]): { structure: Float64Array; xy: Float64Array; z: Float64Array; zk: Uint8Array } {
  const structure: number[] = [];
  const verts: Pt3[] = [];
  for (const f of features) {
    if (!f) structure.push(0);
    else if (f.kind === "point") {
      structure.push(1, f.points.length);
      for (const p of f.points) verts.push(p);
    } else if (f.kind === "line") {
      structure.push(2, f.parts.length);
      for (const part of f.parts) {
        structure.push(part.length);
        for (const p of part) verts.push(p);
      }
    } else {
      structure.push(3, f.polygons.length);
      for (const p of f.polygons) {
        structure.push(p.outer.length, p.holes.length);
        for (const h of p.holes) structure.push(h.length);
        for (const q of p.outer) verts.push(q);
        for (const h of p.holes) for (const q of h) verts.push(q);
      }
    }
  }
  const n = verts.length;
  const xy = new Float64Array(2 * n);
  const z = new Float64Array(n);
  const zk = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = verts[i];
    xy[2 * i] = p.x;
    xy[2 * i + 1] = p.y;
    if (typeof p.z === "number") {
      z[i] = p.z;
      zk[i] = 1;
    }
  }
  return { structure: Float64Array.from(structure), xy, z, zk };
}

/** shapefileSet's TypeScript: the reference shapefile.wasm is checked against, and what shapefileSet runs. */
export function shapefileSetTs(kind: ShapeGeometry["kind"], features: readonly (ShapeGeometry | null)[], columns: readonly DbfColumn[], rows: readonly DbfValue[][]): ShapefileSet {
  const type = shapeType(kind, features);
  const z = type === 11 || type === 13 || type === 15 || type === 18;
  const heightOf = (p: Pt3): number => (typeof p.z === "number" && Number.isFinite(p.z) ? p.z : 0);
  const contents: Uint8Array[] = features.map((f) => {
    if (!f) return new Uint8Array(4);
    if (type === 1 || type === 11) {
      // a PointZ carries its Z and its M (NoData)
      const c = new Uint8Array(type === 11 ? 36 : 20);
      const v = new DataView(c.buffer);
      v.setInt32(0, type, true);
      const p = (f as { points: Pt3[] }).points[0];
      v.setFloat64(4, p.x, true);
      v.setFloat64(12, p.y, true);
      if (type === 11) {
        v.setFloat64(20, heightOf(p), true);
        v.setFloat64(28, NO_M, true);
      }
      return c;
    }
    const parts = partsOf(f).filter((p) => p.length > 0);
    const pts = parts.flat();
    const box = boxOf(pts);
    const multipoint = type === 8 || type === 18;
    // a Z type's record holds Z (a range, then a value a vertex) and M (the same, all NoData) after its points
    const tail = z ? 2 * (16 + 8 * pts.length) : 0;
    const c = new Uint8Array((multipoint ? 40 + pts.length * 16 : 44 + parts.length * 4 + pts.length * 16) + tail);
    const v = new DataView(c.buffer);
    v.setInt32(0, type, true);
    [box.x0, box.y0, box.x1, box.y1].forEach((n, i) => v.setFloat64(4 + i * 8, n, true));
    let at: number;
    if (multipoint) {
      v.setInt32(36, pts.length, true);
      at = 40;
    } else {
      v.setInt32(36, parts.length, true);
      v.setInt32(40, pts.length, true);
      let start = 0;
      parts.forEach((p, i) => {
        v.setInt32(44 + i * 4, start, true);
        start += p.length;
      });
      at = 44 + parts.length * 4;
    }
    for (const p of pts) {
      v.setFloat64(at, p.x, true);
      v.setFloat64(at + 8, p.y, true);
      at += 16;
    }
    if (z) {
      const zs = pts.map(heightOf);
      v.setFloat64(at, minOf(zs), true);
      v.setFloat64(at + 8, maxOf(zs), true);
      zs.forEach((h, i) => v.setFloat64(at + 16 + 8 * i, h, true));
      at += 16 + 8 * pts.length;
      v.setFloat64(at, NO_M, true);
      v.setFloat64(at + 8, NO_M, true);
      for (let i = 0; i < pts.length; i++) v.setFloat64(at + 16 + 8 * i, NO_M, true);
    }
    return c;
  });
  const all = features.flatMap((f) => (f ? partsOf(f).flat() : []));
  const box = all.length ? boxOf(all) : { x0: 0, y0: 0, x1: 0, y1: 0 };
  const zs = all.map(heightOf);
  const zRange = all.length ? [minOf(zs), maxOf(zs)] : [0, 0];
  const header = (length: number): Uint8Array => {
    const h = new Uint8Array(100);
    const v = new DataView(h.buffer);
    v.setInt32(0, 9994, false);
    v.setInt32(24, length / 2, false);
    v.setInt32(28, 1000, true);
    v.setInt32(32, type, true);
    [box.x0, box.y0, box.x1, box.y1].forEach((n, i) => v.setFloat64(36 + i * 8, n, true));
    if (z) {
      // the Z range; the M range is zero, as the M values are NoData
      v.setFloat64(68, zRange[0], true);
      v.setFloat64(76, zRange[1], true);
    }
    return h;
  };
  const shpLength = 100 + contents.reduce((n, c) => n + 8 + c.length, 0);
  const shp = new Uint8Array(shpLength);
  const shx = new Uint8Array(100 + 8 * contents.length);
  shp.set(header(shpLength));
  shx.set(header(shx.length));
  const sv = new DataView(shp.buffer);
  const xv = new DataView(shx.buffer);
  let at = 100;
  contents.forEach((c, i) => {
    sv.setInt32(at, i + 1, false);
    sv.setInt32(at + 4, c.length / 2, false);
    shp.set(c, at + 8);
    xv.setInt32(100 + i * 8, at / 2, false);
    xv.setInt32(104 + i * 8, c.length / 2, false);
    at += 8 + c.length;
  });
  return { shp, shx, dbf: dbfTable(columns, rows), cpg: utf8.encode("UTF-8") };
}

function boxOf(pts: readonly Pt3[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

/**
 * A shapefile set as the files it is made of, named by its name: the .shp, .shx, .dbf and .cpg of its features, and the
 * .prj of its coordinate system when that names an EPSG code the writer knows. Its features are one kind of shape.
 */
export function shapefileFiles(set: Shapefile): [string, Uint8Array][] {
  const kinds = new Set(set.features.flatMap((f) => (f ? [f.kind] : [])));
  if (kinds.size > 1) throw new Error("a shapefile holds one kind of shape (points, lines or polygons): split the set by kind first");
  const kind = kinds.values().next().value ?? "point";
  const columns: DbfColumn[] = set.fields.map((f) => ({ name: f.name, kind: f.type === "N" ? (f.decimals === 0 ? "integer" : "number") : f.type === "L" ? "boolean" : "text" }));
  const rows = set.features.map((_, i) => set.rows[i] ?? []);
  const out = shapefileSet(kind, set.features, columns, rows);
  const stem = set.name.replace(/[\\/:*?"<>|]+/g, "-") || "shapes";
  const files: [string, Uint8Array][] = [
    [`${stem}.shp`, out.shp],
    [`${stem}.shx`, out.shx],
    [`${stem}.dbf`, out.dbf],
    [`${stem}.cpg`, out.cpg],
  ];
  const prj = set.crs?.epsg !== undefined ? projectionFile(set.crs.epsg) : null;
  if (prj) files.push([`${stem}.prj`, new TextEncoder().encode(prj)]);
  return files;
}
