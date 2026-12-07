// Checks the shapefile reader and writer under Node. Run from web/:
//   npx tsx src/import/shapefile.check.ts
// Round trips through Rodeo's own writer (points, multipoints, polylines and polygons with a hole,
// every field type written), then sets built here in bytes: Z and M records (PointZ, PolyLineZ with
// and without M, PolygonM, MultiPointZ), MultiPatch faces (a strip, a fan, a ring with a hole), null,
// empty and damaged records, a .shx that disagrees with its .shp, Visual FoxPro field types (I, O,
// +, T), memo files (.fpt and .dbt), the language byte's code page, and .prj files (ESRI WKT and
// WKT 2 with an EPSG code). SHP_SAMPLES=<folder> also walks a folder of public shapefiles, one row
// per set (its shape type, records, fields, bounds, what was read and left out), and compares the
// record count with GDAL's ogrinfo when it is installed and with the notes on the reader's output.

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkIndex, parseDbf, parsePrj, parseShp, readShapefiles, type ShapeGeometry } from "./shapefile.ts";
import { dbfTable, projectionFile, shapefileSet, type DbfColumn } from "../export/shapefile.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;
const NO_M = -1e39;

type P = [number, number, number?, number?];

/** A .shp of one shape type with the records given (each a content: type first). */
function shpFile(type: number, records: Uint8Array[]): Uint8Array {
  const len = 100 + records.reduce((n, r) => n + 8 + r.length, 0);
  const out = new Uint8Array(len);
  const v = new DataView(out.buffer);
  v.setInt32(0, 9994, false);
  v.setInt32(24, len / 2, false);
  v.setInt32(28, 1000, true);
  v.setInt32(32, type, true);
  let at = 100;
  records.forEach((r, i) => {
    v.setInt32(at, i + 1, false);
    v.setInt32(at + 4, r.length / 2, false);
    out.set(r, at + 8);
    at += 8 + r.length;
  });
  return out;
}

/** The .shx of a .shp built from the same records. */
function shxFile(shp: Uint8Array): Uint8Array {
  const v = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  const records: { offset: number; length: number }[] = [];
  for (let at = 100; at + 8 <= shp.length; ) {
    const length = v.getInt32(at + 4, false) * 2;
    records.push({ offset: at, length });
    at += 8 + length;
  }
  const out = new Uint8Array(100 + 8 * records.length);
  const w = new DataView(out.buffer);
  w.setInt32(0, 9994, false);
  w.setInt32(24, out.length / 2, false);
  w.setInt32(28, 1000, true);
  w.setInt32(32, v.getInt32(32, true), true);
  records.forEach((r, i) => {
    w.setInt32(100 + 8 * i, r.offset / 2, false);
    w.setInt32(104 + 8 * i, r.length / 2, false);
  });
  return out;
}

/**
 * A poly record of type 3, 5, 13, 15, 23, 25 or 31: its parts of points (x, y, z, m), with the Z
 * block for a Z type and the M block for an M type or a Z type given `withM`. A MultiPatch takes its
 * part types too.
 */
function polyRec(type: number, parts: P[][], opts: { partTypes?: number[]; withM?: boolean } = {}): Uint8Array {
  const pts = parts.flat();
  const n = pts.length;
  const np = parts.length;
  const isZ = type === 13 || type === 15 || type === 31;
  const isM = type === 23 || type === 25;
  const withM = isM || (isZ && !!opts.withM);
  const kinds = type === 31 ? 4 * np : 0;
  const size = 44 + 4 * np + kinds + 16 * n + (isZ ? 16 + 8 * n : 0) + (withM ? 16 + 8 * n : 0);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setInt32(0, type, true);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((b, i) => v.setFloat64(4 + 8 * i, b, true));
  v.setInt32(36, np, true);
  v.setInt32(40, n, true);
  let start = 0;
  parts.forEach((p, i) => {
    v.setInt32(44 + 4 * i, start, true);
    start += p.length;
  });
  if (type === 31) opts.partTypes?.forEach((t, i) => v.setInt32(44 + 4 * np + 4 * i, t, true));
  const first = 44 + 4 * np + kinds;
  pts.forEach((p, i) => {
    v.setFloat64(first + 16 * i, p[0], true);
    v.setFloat64(first + 16 * i + 8, p[1], true);
  });
  let at = first + 16 * n;
  if (isZ) {
    const zs = pts.map((p) => p[2] ?? 0);
    v.setFloat64(at, Math.min(...zs), true);
    v.setFloat64(at + 8, Math.max(...zs), true);
    zs.forEach((z, i) => v.setFloat64(at + 16 + 8 * i, z, true));
    at += 16 + 8 * n;
  }
  if (withM) {
    const ms = pts.map((p) => p[3] ?? NO_M);
    v.setFloat64(at, Math.min(...ms), true);
    v.setFloat64(at + 8, Math.max(...ms), true);
    ms.forEach((m, i) => v.setFloat64(at + 16 + 8 * i, m, true));
  }
  return out;
}

/** A point-type record: a PointZ (11, with M when given) or PointM (21), or a point (1). */
function pointRec(type: number, x: number, y: number, z = 0, m = NO_M): Uint8Array {
  const size = type === 1 ? 20 : type === 21 ? 28 : 36;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setInt32(0, type, true);
  v.setFloat64(4, x, true);
  v.setFloat64(12, y, true);
  if (type === 11) v.setFloat64(20, z, true);
  if (type === 11) v.setFloat64(28, m, true);
  if (type === 21) v.setFloat64(20, m, true);
  return out;
}

/** A multipoint record of type 8, 18 or 28: its points, then Z and M blocks as the type holds. */
function multiRec(type: number, pts: P[]): Uint8Array {
  const n = pts.length;
  const z = type === 18;
  const m = type === 28;
  const size = 40 + 16 * n + (z ? 16 + 8 * n : 0) + (m ? 16 + 8 * n : 0);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setInt32(0, type, true);
  v.setInt32(36, n, true);
  pts.forEach((p, i) => {
    v.setFloat64(40 + 16 * i, p[0], true);
    v.setFloat64(48 + 16 * i, p[1], true);
  });
  let at = 40 + 16 * n;
  if (z) {
    pts.forEach((p, i) => v.setFloat64(at + 16 + 8 * i, p[2] ?? 0, true));
    at += 16 + 8 * n;
  }
  if (m) pts.forEach((p, i) => v.setFloat64(at + 16 + 8 * i, p[3] ?? NO_M, true));
  return out;
}

/** The area of a ring (absolute, shoelace). */
function areaOf(ring: readonly { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

const sq = (x0: number, y0: number, s: number, z?: number): P[] => [
  [x0, y0, z],
  [x0 + s, y0, z],
  [x0 + s, y0 + s, z],
  [x0, y0 + s, z],
  [x0, y0, z],
];

// ---- 1. round trip through the writer ---------------------------------------------------

{
  const columns: DbfColumn[] = [
    { name: "name", kind: "text" },
    { name: "count", kind: "integer" },
    { name: "value", kind: "number" },
    { name: "ok", kind: "boolean" },
  ];
  const rows = [
    ["Zürich", 3, 2.5, true],
    ["", -7, null, false],
    [null, 0, -0.125, null],
  ];
  const points: ShapeGeometry[] = [
    { kind: "point", points: [{ x: 1, y: 2 }] },
    { kind: "point", points: [{ x: -3.5, y: 4 }] },
    { kind: "point", points: [{ x: 0, y: 0 }] },
  ];
  const set = shapefileSet("point", points, columns, rows);
  const read = parseShp(set.shp);
  const back = parseDbf(set.dbf, "UTF-8");
  check(read.features.length === 3 && read.features.every((f) => f?.kind === "point"), "points round trip: three point features");
  check(read.features[1]?.kind === "point" && near(read.features[1].points[0].x, -3.5) && near(read.features[1].points[0].y, 4), "a point's coordinates come back");
  check(back.fields.map((f) => f.name).join(",") === "name,count,value,ok", `dbf field names written and read (${back.fields.map((f) => f.name).join(",")})`);
  check(back.fields.map((f) => f.type).join(",") === "C,N,N,L", "dbf field types C, N, N, L come back");
  check(back.rows[0][0] === "Zürich" && back.rows[0][1] === 3 && back.rows[0][2] === 2.5 && back.rows[0][3] === true, "a UTF-8 text, an integer, a number and a logical come back");
  check(back.rows[1][0] === null && back.rows[1][1] === -7 && back.rows[1][2] === null && back.rows[1][3] === false, "an empty text and an empty number come back as null");
  check(back.rows[2][2] === -0.125 && back.rows[2][3] === null, "a decimal number with three places and a null logical");
  check(read.records.length === 3 && read.damaged === 0 && read.skipped === 0, "points: three records, none damaged or skipped");
  check(checkIndex(set.shx, read.records).length === 0, "the writer's .shx agrees with its .shp");

  const multi: ShapeGeometry[] = [
    { kind: "point", points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] },
    { kind: "point", points: [{ x: 5, y: 5 }] },
  ];
  const ms = shapefileSet("point", multi, [], [[], []]);
  const mr = parseShp(ms.shp);
  check(new DataView(ms.shp.buffer, ms.shp.byteOffset).getInt32(32, true) === 8, "several points in a feature make a MultiPoint set (type 8)");
  check(mr.features[0]?.kind === "point" && mr.features[0].points.length === 2 && mr.features[1]?.kind === "point" && mr.features[1].points.length === 1, "multipoints come back with their points");

  const lines: ShapeGeometry[] = [{ kind: "line", parts: [[{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 0, y: 5 }, { x: 10, y: 5 }, { x: 10, y: 9 }]] }];
  const ls = shapefileSet("line", lines, [], [[]]);
  const lr = parseShp(ls.shp);
  check(lr.features[0]?.kind === "line" && lr.features[0].parts.length === 2 && lr.features[0].parts[1].length === 3, "a polyline's two parts come back with their points");

  const outer: { x: number; y: number }[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const hole: { x: number; y: number }[] = [{ x: 2, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }, { x: 2, y: 4 }];
  const polys: ShapeGeometry[] = [{ kind: "polygon", polygons: [{ outer, holes: [hole] }] }];
  const ps = shapefileSet("polygon", polys, [], [[]]);
  const pr = parseShp(ps.shp);
  const pg = pr.features[0];
  check(pg?.kind === "polygon" && pg.polygons.length === 1 && pg.polygons[0].holes.length === 1, "a polygon with a hole comes back as one outline with one hole");
  if (pg?.kind === "polygon") {
    check(near(areaOf(pg.polygons[0].outer), 100) && near(areaOf(pg.polygons[0].holes[0]), 4), "the outline's area is 100 and the hole's 4");
  }
}

// ---- 2. Z types written and read back -----------------------------------------------------

{
  const z: ShapeGeometry[] = [
    { kind: "point", points: [{ x: 1, y: 2, z: 30 }] },
    { kind: "point", points: [{ x: 4, y: 5, z: -2.5 }] },
  ];
  const s = shapefileSet("point", z, [], [[], []]);
  const dv = new DataView(s.shp.buffer, s.shp.byteOffset, s.shp.byteLength);
  check(dv.getInt32(32, true) === 11, "points with heights are written as PointZ (type 11)");
  check(near(dv.getFloat64(68, true), -2.5) && near(dv.getFloat64(76, true), 30), "the header's Z range is the heights' minimum and maximum");
  const r = parseShp(s.shp);
  check(r.features[0]?.kind === "point" && r.features[0].points[0].z === 30 && r.features[1]?.kind === "point" && r.features[1].points[0].z === -2.5, "PointZ heights read back as each point's z");
  check(r.measures.every((m) => m === null) && r.zShapes === 2, "PointZ with NoData M gives no measure and counts two Z shapes");

  const pl: ShapeGeometry[] = [{ kind: "line", parts: [[{ x: 0, y: 0, z: 1 }, { x: 10, y: 0, z: 2 }], [{ x: 0, y: 5, z: 3 }, { x: 10, y: 5, z: 4 }, { x: 10, y: 9, z: 5 }]] }];
  const plz = shapefileSet("line", pl, [], [[]]);
  const pr = parseShp(plz.shp);
  check(new DataView(plz.shp.buffer, plz.shp.byteOffset).getInt32(32, true) === 13, "lines with heights are written as PolyLineZ (type 13)");
  check(pr.features[0]?.kind === "line" && pr.features[0].parts[1][2].z === 5 && pr.features[0].parts[0][1].z === 2, "PolyLineZ heights read back per vertex, across parts");
  check(checkIndex(plz.shx, pr.records).length === 0, "the PolyLineZ .shx agrees with its .shp");

  const pg: ShapeGeometry[] = [{ kind: "polygon", polygons: [{ outer: sq(0, 0, 10).map((p) => ({ x: p[0], y: p[1], z: 7 })), holes: [] }] }];
  const pgz = shapefileSet("polygon", pg, [], [[]]);
  const pgr = parseShp(pgz.shp);
  check(new DataView(pgz.shp.buffer, pgz.shp.byteOffset).getInt32(32, true) === 15, "polygons with heights are written as PolygonZ (type 15)");
  check(pgr.features[0]?.kind === "polygon" && pgr.features[0].polygons[0].outer.every((p) => p.z === 7), "PolygonZ heights read back on every corner");

  const mp: ShapeGeometry[] = [{ kind: "point", points: [{ x: 1, y: 1, z: 3 }, { x: 2, y: 2, z: 4 }] }];
  const mpz = shapefileSet("point", mp, [], [[]]);
  const mpr = parseShp(mpz.shp);
  check(new DataView(mpz.shp.buffer, mpz.shp.byteOffset).getInt32(32, true) === 18, "multipoints with heights are written as MultiPointZ (type 18)");
  check(mpr.features[0]?.kind === "point" && mpr.features[0].points[1].z === 4, "MultiPointZ heights read back");

  // a set where some vertices have no height: the rest are written at 0
  const mixed: ShapeGeometry[] = [{ kind: "line", parts: [[{ x: 0, y: 0, z: 9 }, { x: 1, y: 1 }]] }];
  const mx = parseShp(shapefileSet("line", mixed, [], [[]]).shp);
  check(mx.features[0]?.kind === "line" && mx.features[0].parts[0][1].z === 0, "a vertex without a height in a Z set is written at 0");
}

// ---- 3. Z and M records built here ------------------------------------------------------------

{
  // a PolyLineZ with M block: M shared by every vertex comes in as one measure
  const constM = shpFile(13, [polyRec(13, [[[0, 0, 1, 4.5], [10, 0, 2, 4.5]]], { withM: true }), polyRec(23, [[[0, 0, undefined, 2], [5, 5, undefined, 2]]])]);
  const r1 = parseShp(constM);
  check(r1.features.length === 2 && r1.measures[0] === 4.5 && r1.measures[1] === 2, "a shape's constant M comes in as its measure (Z and M types)");
  check(r1.zShapes === 1 && (r1.features[0]?.kind === "line" && r1.features[0].parts[0][1].z === 2), "a PolyLineZ with an M block still reads its Z");

  // a PolyLineZ with no M block: the record ends after Z
  const noM = shpFile(13, [polyRec(13, [[[0, 0, 1], [1, 1, 1]]])]);
  const r2 = parseShp(noM);
  check(r2.damaged === 0 && r2.measures[0] === null && r2.zShapes === 1, "a PolyLineZ without an M block is read, with no measure");

  // M that changes along a shape is dropped and counted
  const varying = shpFile(25, [polyRec(25, [[[0, 0, undefined, 1], [1, 0, undefined, 2], [1, 1, undefined, 2], [0, 0, undefined, 2]]])]);
  const r3 = parseShp(varying);
  check(r3.measures[0] === null && r3.varyingM === 1, "an M that changes along a shape is dropped and counted");

  // NoData M values are not measures
  const nodata = shpFile(21, [pointRec(21, 1, 2, 0, NO_M)]);
  check(parseShp(nodata).measures[0] === null, "a PointM with NoData M has no measure");

  // a PointM with a value
  check(parseShp(shpFile(21, [pointRec(21, 1, 2, 0, 12)])).measures[0] === 12, "a PointM's M is its measure");

  // a Z multipoint with its M block
  const mpz = shpFile(28, [multiRec(28, [[1, 1, 0, 6], [2, 2, 0, 6]])]);
  check(parseShp(mpz).measures[0] === 6, "a MultiPointM's M is its measure");

  // the readShapefiles path: the M field appears in the table with the values
  const files = new Map<string, Uint8Array>([["m.shp", constM]]);
  const [set] = readShapefiles(files);
  check(set.fields.length === 1 && set.fields[0].name === "M" && set.rows[0][0] === 4.5 && set.rows[1][0] === 2, "readShapefiles: the M values come in as the number field M");
  check((set.notes ?? []).some((n) => n.startsWith("M values read")), "readShapefiles: a note says the M values were read");
}

// ---- 4. MultiPatch -----------------------------------------------------------------------

{
  // record 1: a triangle strip of four corners (two triangles, the second wound the other way)
  const strip = polyRec(31, [[[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]]], { partTypes: [0] });
  // record 2: a fan of five corners (three triangles)
  const fan = polyRec(31, [[[0, 0, 2], [2, 0, 2], [2, 2, 2], [0, 2, 2], [-1, 1, 2]]], { partTypes: [1] });
  // record 3: a ring of a 10 square, holed by a 2 square, at height 5 (outer, then an inner ring)
  const ring = polyRec(31, [sq(0, 0, 10, 5).slice(0, 4), sq(3, 3, 2, 5).slice(0, 4)], { partTypes: [2, 3] });
  // record 4: a strip of two corners, too short to hold a triangle
  const short = polyRec(31, [[[0, 0, 0], [1, 1, 0]]], { partTypes: [0] });
  const f = shpFile(31, [strip, fan, ring, short]);
  const r = parseShp(f);
  check(r.features.length === 4 && r.features.every((x) => x === null), "MultiPatch records are not drawn in plan (their features are null)");
  check(r.patches.length === 3 && r.patches.map((p) => p.feature).join(",") === "0,1,2", "MultiPatch shapes with faces are read, the short strip is not");
  const faces0 = r.patches[0].faces;
  check(faces0.length === 2, `a strip of four corners makes two triangles (got ${faces0.length})`);
  const faces1 = r.patches[1].faces;
  check(faces1.length === 3, `a fan of five corners makes three triangles (got ${faces1.length})`);
  const area = (fs: number[][]): number => fs.reduce((s, t) => s + Math.abs((t[3] - t[0]) * (t[7] - t[1]) - (t[6] - t[0]) * (t[4] - t[1])) / 2, 0);
  check(near(area(r.patches[2].faces), 96, 1e-6), `a ring with an inner ring makes faces of area 96 (the 10 square less the 2 square; got ${area(r.patches[2].faces)})`);
  check(r.patches[2].faces.every((t) => t[2] === 5 && t[5] === 5 && t[8] === 5), "the ring's faces are at its height");
  check(r.empty === 1, "the short MultiPatch is counted as having nothing to draw");
  const files = readShapefiles(new Map([["mp.shp", f]]));
  check(files[0].patches?.length === 3 && (files[0].notes ?? []).some((n) => n.includes("MultiPatch")), "readShapefiles: the MultiPatch faces come through with a note");
  check(files[0].skipped === 0, "MultiPatch is read, so none is counted as skipped");
}

// ---- 5. null, degenerate and damaged records -------------------------------------------------

{
  const nullRec = new Uint8Array(4);
  new DataView(nullRec.buffer).setInt32(0, 0, true);
  const oneCorner = polyRec(3, [[[1, 1]]]);
  const twoParts = polyRec(3, [[[0, 0]], [[0, 0], [10, 0]]]); // a one-point part, then a real one
  const triRing = polyRec(5, [[[0, 0], [1, 0], [0, 1], [0, 0]]]); // a closed triangle: drawn
  const badRing = polyRec(5, [[[0, 0], [1, 0], [1, 1], [0, 0]], [[9, 9], [9, 9]]]); // second ring too short
  const damaged = polyRec(3, [[[0, 0], [1, 0]]]);
  new DataView(damaged.buffer).setInt32(36, 99, true); // parts claim more than the record holds
  const f = shpFile(5, [nullRec, polyRec(3, [[[1, 1]]]), twoParts, triRing, badRing, damaged, polyRec(5, [[[0, 0], [1, 0], [0, 1], [0, 0]]])].map((x, i) => (i === 1 ? oneCorner : x)));
  const r = parseShp(f);
  check(r.features[0] === null && r.features.length === 7, "a null shape is a null feature, and the read goes on past it");
  check(r.features[1] === null && r.empty >= 1, "a one-point line is empty: counted, not drawn");
  check(r.features[2]?.kind === "line" && r.features[2].parts.length === 1, "a line keeps its real part and drops the zero-length one");
  check(r.features[3]?.kind === "polygon" && r.features[4]?.kind === "polygon", "a closed triangle is drawn, and a ring of two corners is dropped without losing its shape");
  check(r.damaged === 1 && r.features[5] === null && r.features[6]?.kind === "polygon", "a record whose parts run past its length is skipped, and the next one is read");
  check(r.shortParts >= 2, `short parts are counted (${r.shortParts})`);
}

// ---- 6. the .shx index ---------------------------------------------------------------------

{
  const shp = shpFile(1, [pointRec(1, 1, 1), pointRec(1, 2, 2), pointRec(1, 3, 3)]);
  const shx = shxFile(shp);
  const records = parseShp(shp).records;
  check(checkIndex(shx, records).length === 0, "an index that matches its .shp has no notes");

  const bad = new Uint8Array(shx);
  new DataView(bad.buffer).setInt32(100 + 8, 999, false); // record 2's offset
  const notes = checkIndex(bad, records);
  check(notes.length === 1 && notes[0].includes("record 2"), "a wrong offset in the index is a note, not a failure");

  const short = shx.subarray(0, 100 + 16);
  check(checkIndex(short, records).some((n) => n.includes("lists 2")), "an index with fewer records than the .shp is a note");

  const files = readShapefiles(new Map([["p.shp", shp], ["p.shx", bad]]));
  check(files.length === 1 && files[0].features.length === 3 && (files[0].notes ?? []).some((n) => n.includes("index entries disagree")), "readShapefiles: a damaged index is noted and the three points still come in");
  const noIndex = readShapefiles(new Map([["p.shp", shp]]));
  check((noIndex[0].notes ?? []).some((n) => n.includes("no .shx")), "readShapefiles: a set with no .shx says so");
}

// ---- 7. Visual FoxPro field types and memo files -------------------------------------------

/** A table of the given fields (name, letter, length, decimals) and one row's raw bytes, for the reader. */
function table(fields: { name: string; letter: string; length: number; decimals?: number }[], rowBytes: Uint8Array[], ldid = 0, version = 0x30): Uint8Array {
  const headerSize = 32 + 32 * fields.length + 1;
  const recordSize = 1 + fields.reduce((n, f) => n + f.length, 0);
  const out = new Uint8Array(headerSize + recordSize * rowBytes.length + 1);
  const v = new DataView(out.buffer);
  out[0] = version;
  v.setUint32(4, rowBytes.length, true);
  v.setUint16(8, headerSize, true);
  v.setUint16(10, recordSize, true);
  out[29] = ldid;
  fields.forEach((f, i) => {
    const at = 32 + 32 * i;
    for (let k = 0; k < f.name.length; k++) out[at + k] = f.name.charCodeAt(k);
    out[at + 11] = f.letter.charCodeAt(0);
    out[at + 16] = f.length;
    out[at + 17] = f.decimals ?? 0;
  });
  out[headerSize - 1] = 0x0d;
  rowBytes.forEach((row, r) => {
    const at = headerSize + r * recordSize;
    out[at] = 0x20;
    out.set(row, at + 1);
  });
  out[out.length - 1] = 0x1a;
  return out;
}

{
  const le32 = (n: number): Uint8Array => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, n, true);
    return b;
  };
  const le64 = (n: number): Uint8Array => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, n, true);
    return b;
  };
  const cat = (...parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  };
  // a datetime: Julian day 2460000 (2023-02-24) and one hour in milliseconds
  const when = cat(le32(2460000), le32(3600000));
  const dbf = table(
    [
      { name: "CNT", letter: "I", length: 4 },
      { name: "AMT", letter: "O", length: 8 },
      { name: "SEQ", letter: "+", length: 4 },
      { name: "WHEN", letter: "T", length: 8 },
      { name: "NAME", letter: "C", length: 6 },
    ],
    [cat(le32(-42), le64(2.5), le32(7), when, new TextEncoder().encode("abc   "))],
  );
  const t = parseDbf(dbf, null);
  check(t.fields.map((f) => `${f.name}:${f.type}`).join(" ") === "CNT:N AMT:N SEQ:N WHEN:C NAME:C", `Visual FoxPro I, O, + read as numbers and T as text (${t.fields.map((f) => `${f.name}:${f.type}`).join(" ")})`);
  check(t.rows[0][0] === -42 && t.rows[0][1] === 2.5 && t.rows[0][2] === 7, "the integer, the double and the autoincrement values come back");
  check(t.rows[0][3] === "2023-02-24 01:00:00", `the datetime comes back as its date and time (${t.rows[0][3]})`);
  check(t.rows[0][4] === "abc", "a character field beside them still reads");
  const zero = parseDbf(table([{ name: "WHEN", letter: "T", length: 8 }], [cat(le32(0), le32(0))]), null);
  check(zero.rows[0][0] === null, "an empty datetime is null");

  // the language byte names the code page when there is no .cpg: 0x57 is Windows ANSI (1252)
  const ansi = table([{ name: "NAME", letter: "C", length: 4 }], [new Uint8Array([0xe9, 0x74, 0xe9, 0x20])], 0x57, 0x03);
  const a = parseDbf(ansi, null);
  check(a.codePage === "windows-1252" && a.rows[0][0] === "été", `the language byte gives the code page (${a.codePage}, ${a.rows[0][0]})`);
  const cpgUtf8 = parseDbf(ansi, "UTF-8");
  check(cpgUtf8.rows[0][0] !== "été", "a .cpg naming UTF-8 wins over the language byte");

  // Visual FoxPro memo: a block in a .fpt, 64 bytes a block, block 1 holding text
  const fptSize = 64;
  const fpt = new Uint8Array(fptSize * 2);
  new DataView(fpt.buffer).setUint16(6, fptSize, false);
  const fv = new DataView(fpt.buffer);
  fv.setUint32(fptSize, 1, false);
  fv.setUint32(fptSize + 4, 10, false);
  fpt.set(new TextEncoder().encode("hello memo"), fptSize + 8);
  const memoDbf = table([{ name: "NOTE", letter: "M", length: 4 }], [le32(1)], 0, 0x30);
  const withFpt = parseDbf(memoDbf, null, { bytes: fpt, kind: "fpt" });
  check(withFpt.rows[0][0] === "hello memo" && withFpt.memo.fields === 1 && withFpt.memo.read === 1, "a Visual FoxPro memo is read from its .fpt block");
  const noMemo = parseDbf(memoDbf, null, null);
  check(noMemo.rows[0][0] === null && noMemo.memo.fields === 1 && noMemo.memo.read === 0, "a memo field with no memo file is empty, and counted");

  // dBase III memo: 512-byte blocks, text ending at 0x1A
  const dbt = new Uint8Array(1024);
  dbt.set(new TextEncoder().encode("dbase text"), 512);
  dbt[512 + 10] = 0x1a;
  const dbtDbf = table([{ name: "NOTE", letter: "M", length: 10 }], [new TextEncoder().encode("         1")], 0, 0x83);
  const withDbt = parseDbf(dbtDbf, null, { bytes: dbt, kind: "dbt" });
  check(withDbt.rows[0][0] === "dbase text", "a dBase III memo is read from its .dbt block up to 0x1A");
  // a B field of eight bytes is a double, not a memo
  const bDbf = table([{ name: "B", letter: "B", length: 8 }], [le64(3.25)], 0, 0x30);
  const bParsed = parseDbf(bDbf, null);
  check(bParsed.fields[0].type === "N" && bParsed.rows[0][0] === 3.25 && bParsed.memo.fields === 0, "a B field of eight bytes reads as a double");

  // the memo file found beside a set's .dbf
  const shp = shpFile(1, [pointRec(1, 1, 1)]);
  const [withSet] = readShapefiles(new Map([["m.shp", shp], ["m.dbf", memoDbf], ["m.fpt", fpt]]));
  check(withSet.rows[0][0] === "hello memo", "readShapefiles finds the .fpt beside the .dbf");
  const [noSet] = readShapefiles(new Map([["m.shp", shp], ["m.dbf", memoDbf]]));
  check((noSet.notes ?? []).some((n) => n.includes("no .dbt or .fpt")), "readShapefiles says when a memo file is missing");
}

// ---- 8. coordinate systems -----------------------------------------------------------------

{
  const esri = parsePrj('PROJCS["NAD_1983_UTM_Zone_10N",GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],UNIT["Meter",1.0]]');
  check(esri.name === "NAD 1983 UTM Zone 10N" && !esri.geographic && esri.unitName === "Meter", "an ESRI projected system's name and unit");
  check(esri.datum === "D North American 1983" && esri.ellipsoid === "GRS 1980", `an ESRI system's datum and ellipsoid (${esri.datum}, ${esri.ellipsoid})`);
  check(esri.epsg === undefined, "a file with no authority gives no EPSG code");

  const wkt2 = parsePrj('PROJCRS["OSGB36 / British National Grid",BASEGEOGCRS["OSGB36",DATUM["Ordnance Survey of Great Britain 1936",ELLIPSOID["Airy 1830",6377563.396,299.3249646]],ID["EPSG",4277]],CONVERSION["British National Grid"],CS[Cartesian,2],AXIS["easting",east],LENGTHUNIT["metre",1],ID["EPSG",27700]]');
  check(wkt2.epsg === 27700 && wkt2.metresPerUnit === 1 && wkt2.name === "OSGB36 / British National Grid", "a WKT 2 system's EPSG code is the outermost one (27700, not 4277)");
  check(wkt2.datum === "Ordnance Survey of Great Britain 1936" && wkt2.ellipsoid === "Airy 1830", "a WKT 2 system's datum and ellipsoid");

  // the .prj the export writes for the georeference's systems reads back as the same system
  const utm = projectionFile(32632);
  const utmS = projectionFile(32755);
  const pm = projectionFile(3857);
  const back = utm ? parsePrj(utm) : null;
  check(back?.epsg === 32632 && back.name === "WGS 84 / UTM zone 32N" && !back.geographic && back.unitName === "metre", "the .prj for UTM zone 32N reads back as EPSG 32632");
  check(utmS !== null && parsePrj(utmS).epsg === 32755 && parsePrj(utmS).name === "WGS 84 / UTM zone 55S", "the .prj for UTM zone 55S reads back as EPSG 32755");
  check(pm !== null && parsePrj(pm).epsg === 3857 && parsePrj(pm).name === "WGS 84 / Pseudo-Mercator", "the .prj for Pseudo-Mercator reads back as EPSG 3857");
  check(projectionFile(27700) === null && projectionFile(32661) === null, "a code the export can't name gives no .prj");
  check(utm !== null && utm.includes('"central_meridian",9]') && utmS !== null && utmS.includes('"false_northing",10000000]'), "UTM zone 32's central meridian is 9 and a southern zone has its false northing");

  const geo = parsePrj('GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433],AUTHORITY["EPSG",4326]]');
  check(geo.geographic && geo.epsg === 4326 && geo.unitName === "degree", "a geographic system with its EPSG 4326 authority");
}

// ---- 9. the table writer's columns stay as they were -------------------------------------

{
  const t = dbfTable([{ name: "a", kind: "text" }], [["x"]]);
  check(t[0] === 0x03 && t[t.length - 1] === 0x1a, "dbfTable still writes a dBase III table");
}

// ---- 10. the walk over public sets (SHP_SAMPLES) --------------------------------------------

/** Every folder under `dir` that holds a .shp, each with its files. */
function folders(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    const names = readdirSync(d);
    if (names.some((n) => /\.shp$/i.test(n))) out.push(d);
    for (const n of names) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}

const typeNames: Record<number, string> = { 0: "Null", 1: "Point", 3: "PolyLine", 5: "Polygon", 8: "MultiPoint", 11: "PointZ", 13: "PolyLineZ", 15: "PolygonZ", 18: "MultiPointZ", 21: "PointM", 23: "PolyLineM", 25: "PolygonM", 28: "MultiPointM", 31: "MultiPatch" };

/** GDAL's count of a file's features (ogrinfo -al -so), or null when GDAL isn't installed or says nothing. */
function ogrCount(shp: string): string | null {
  const r = spawnSync("ogrinfo", ["-ro", "-al", "-so", shp], { encoding: "utf8" });
  if (r.error) return null;
  const m = /Feature Count: (\d+)/.exec(r.stdout);
  return m ? m[1] : null;
}

const samples = process.env.SHP_SAMPLES;
if (samples) {
  let gdal = true;
  if (spawnSync("ogrinfo", ["--version"], { encoding: "utf8" }).error) gdal = false;
  console.log(`\nwalk of ${samples} (GDAL ogrinfo ${gdal ? "installed" : "not installed"})`);
  for (const dir of folders(samples)) {
    const files = new Map<string, Uint8Array>();
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isFile()) files.set(n, new Uint8Array(readFileSync(p)));
    }
    let sets: ReturnType<typeof readShapefiles> = [];
    try {
      sets = readShapefiles(files);
    } catch (err) {
      console.log(`FAIL ${dir}: ${(err as Error).message}`);
      failures++;
      continue;
    }
    for (const s of sets) {
      const shpName = [...files.keys()].find((n) => n.replace(/\.shp$/i, "") === s.name && /\.shp$/i.test(n));
      const header = shpName ? files.get(shpName) : undefined;
      const type = header ? new DataView(header.buffer, header.byteOffset, header.byteLength).getInt32(32, true) : -1;
      const bounds = s.bbox ? `${s.bbox.x0.toFixed(3)},${s.bbox.y0.toFixed(3)} .. ${s.bbox.x1.toFixed(3)},${s.bbox.y1.toFixed(3)}` : "none";
      const counted = s.features.length;
      const ogr = shpName ? ogrCount(join(dir, shpName)) : null;
      const agree = ogr === null ? "no ogr" : ogr === String(counted) ? "agrees" : `DIFF ogr=${ogr}`;
      const patches = s.patches?.length ?? 0;
      // the heights the Z shapes carry, and the coordinate system the .prj names
      const heights: number[] = [];
      for (const f of s.features) {
        if (f?.kind === "point") f.points.forEach((p) => p.z !== undefined && heights.push(p.z));
        else if (f?.kind === "line") f.parts.forEach((pt) => pt.forEach((p) => p.z !== undefined && heights.push(p.z)));
        else if (f?.kind === "polygon") f.polygons.forEach((pg) => pg.outer.forEach((p) => p.z !== undefined && heights.push(p.z)));
      }
      const z = heights.length ? ` | z ${Math.min(...heights)}..${Math.max(...heights)}` : "";
      const crs = s.crs ? ` | crs ${s.crs.name}${s.crs.epsg ? ` EPSG:${s.crs.epsg}` : ""}` : "";
      console.log(
        `row ${s.name} | ${typeNames[type] ?? type} | records ${counted} | fields ${s.fields.length} | bounds ${bounds} | skipped ${s.skipped} | patches ${patches}${z}${crs} | ${agree}`,
      );
      for (const n of s.notes ?? []) console.log(`     note: ${n}`);
    }
  }
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall shapefile checks passed");
process.exit(failures ? 1 : 0);
