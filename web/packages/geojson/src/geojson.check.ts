// Checks the GeoJSON reader under Node. Run from web/:
//   npx tsx packages/geojson/src/geojson.check.ts
// The built-in cases are hand-written text: RFC 7946's shapes, holes, a GeometryCollection split by
// kind, null geometry, altitudes, attribute types, ids, the 2008 crs member, text sequences, and the
// files that must be refused. With GEOJSON_SAMPLES=<folder> it also reads every .geojson and .json
// in that folder and prints one row per file (kinds, features, fields, notes, and GDAL's count when
// it differs). GDAL's count comes from `ogrinfo -so -al` when that runs, else from the JSON named by
// GDAL_COUNTS (a { file: { layers: [{ features, kinds }] } } map written by GDAL's Python binding).
// Every text read here is read again by geojson.wasm's flat operation (2, what readGeoJson routes to; geojsonFlat.ts
// makes its answer), which must give read.ts's answer to the bit, or refuse with its message.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { readGeoJson as readGeoJsonTs, type GeoJsonRead } from "./read.ts";
import { type FlatRead, readOfFlat } from "./geojsonFlat.ts";
import { wasm } from "./wasm.ts";
import type { Shapefile } from "@rodeo.build/shapefile";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../geojson.wasm", import.meta.url)));
let flatRead = 0;
let flatDiff = "";

/** read.ts's reading of a text, read again by the module's flat operation and compared. */
function readGeoJson(text: string, name: string): GeoJsonRead {
  const outcome = (f: () => GeoJsonRead): { ok: true; r: GeoJsonRead } | { ok: false; m: string } => {
    try {
      return { ok: true, r: f() };
    } catch (e) {
      return { ok: false, m: e instanceof Error ? e.message : String(e) };
    }
  };
  const ts = outcome(() => readGeoJsonTs(text, name));
  const flat = outcome(() => {
    const r = wasm.strict(2, [text], { oneBuffer: true }) as FlatRead | { fail: string };
    if ("fail" in r) throw new Error(r.fail);
    return readOfFlat(r, name);
  });
  flatRead++;
  const d = ts.ok && flat.ok ? differ(flat.r, ts.r) : !ts.ok && !flat.ok ? (ts.m === flat.m ? "" : `messages "${ts.m}" and "${flat.m}"`) : `read.ts ${ts.ok ? "read it" : `refused it (${ts.m})`}, the module ${flat.ok ? "read it" : `refused it (${flat.m})`}`;
  if (d && !flatDiff) flatDiff = `${name}: ${d}`;
  if (!ts.ok) throw new Error(ts.m);
  return ts.r;
}

/** Twice the signed area, negative when clockwise (the shapefile reader's rule). */
function area2(ring: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
  return a;
}

/** Whether reading `text` throws an Error whose message has `what`. */
function refuses(text: string, what: string): boolean {
  try {
    readGeoJson(text, "t");
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(what);
  }
}

const feature = (geometry: unknown, properties: unknown = {}, extra: Record<string, unknown> = {}): string => JSON.stringify({ type: "Feature", geometry, properties, ...extra });
const collection = (...features: string[]): string => `{"type":"FeatureCollection","features":[${features.join(",")}]}`;

// RFC 7946's examples: a point, a line, a polygon with a hole (outer counter-clockwise, hole clockwise)
const rfc = collection(
  feature({ type: "Point", coordinates: [-105.01621, 39.57422] }, { name: "Dinagat Islands" }),
  feature({ type: "LineString", coordinates: [[-105.0, 39.5], [-105.1, 39.6], [-105.2, 39.7]] }, { name: "road", lanes: 2 }),
  feature(
    {
      type: "Polygon",
      coordinates: [
        [
          [100.0, 0.0],
          [101.0, 0.0],
          [101.0, 1.0],
          [100.0, 1.0],
          [100.0, 0.0],
        ],
        [
          [100.8, 0.8],
          [100.8, 0.2],
          [100.2, 0.2],
          [100.2, 0.8],
          [100.8, 0.8],
        ],
      ],
    },
    { name: "lake" },
  ),
);
{
  const r = readGeoJson(rfc, "rfc");
  const names = r.sets.map((s) => s.name);
  check(JSON.stringify(names) === JSON.stringify(["rfc points", "rfc lines", "rfc polygons"]), `three sets named by kind: ${names.join(", ")}`);
  check(r.features === 3 && r.noGeometry === 0, "three features read, none without geometry");
  const pts = r.sets[0];
  check(pts.features.length === 1 && pts.crs?.geographic === true && pts.crs?.name === "WGS 84", "a point set in WGS 84 longitude and latitude (RFC 7946)");
  check(pts.fields.length === 1 && pts.fields[0].name === "name" && pts.fields[0].type === "C" && pts.rows[0][0] === "Dinagat Islands", "properties become the attribute table: name as text");
  check(pts.bbox?.x0 === -105.01621 && pts.bbox?.y1 === 39.57422, "the set's bbox is computed from its points");
  const poly = r.sets[2].features[0];
  if (poly?.kind !== "polygon") throw new Error("expected a polygon");
  const outer = poly.polygons[0].outer;
  const holes = poly.polygons[0].holes;
  check(outer.length === 4 && holes.length === 1 && holes[0].length === 4, "rings lose their closing point: outer 4 corners, one hole of 4");
  check(area2(outer) < 0, "the outer ring is turned clockwise, as the shapefile reader's outlines are (RFC has it counter-clockwise)");
  check(area2(holes[0]) > 0, "the hole is turned anticlockwise");
  check(r.sets[1].fields[1]?.name === "lanes" && r.sets[1].fields[1].type === "N" && r.sets[1].fields[1].decimals === 0, "an integer property is a number field with no decimals");
}

// every geometry type in one collection, and a GeometryCollection split by kind
{
  const text = collection(
    feature({ type: "Point", coordinates: [1, 2] }),
    feature({ type: "LineString", coordinates: [[0, 0], [1, 1]] }),
    feature({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }),
    feature({ type: "MultiPoint", coordinates: [[1, 2], [3, 4], [5, 6]] }),
    feature({ type: "MultiLineString", coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] }),
    feature({ type: "MultiPolygon", coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]], [[[5, 5], [6, 5], [6, 6], [5, 5]]]] }),
    feature({ type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [9, 9] }, { type: "LineString", coordinates: [[0, 0], [2, 2]] }] }),
  );
  const r = readGeoJson(text, "all");
  const count = (s: Shapefile | undefined): number => s?.features.length ?? 0;
  const pointsSet = r.sets.find((s) => s.name === "all points");
  const lineSet = r.sets.find((s) => s.name === "all lines");
  const polySet = r.sets.find((s) => s.name === "all polygons");
  check(r.features === 7, "seven features read");
  // a Point, a MultiPoint and the collection's point; a LineString, a MultiLineString and the collection's line; two polygon features
  check(count(pointsSet) === 3 && pointsSet?.features[1]?.kind === "point" && pointsSet.features[1].points.length === 3, "points: Point, MultiPoint (three in one feature) and the collection's point");
  check(count(lineSet) === 3 && lineSet?.features[1]?.kind === "line" && lineSet.features[1].parts.length === 2, "lines: LineString, MultiLineString (two parts) and the collection's line");
  check(count(polySet) === 2 && polySet?.features[1]?.kind === "polygon" && polySet.features[1].polygons.length === 2, "polygons: Polygon and MultiPolygon (two polygons)");
}

// null geometry is counted, not a set; altitudes counted and not used
{
  const text = collection(
    feature(null, { name: "nowhere" }),
    feature({ type: "Point", coordinates: [3, 4, 120] }, { name: "up" }),
    feature({ type: "Point", coordinates: [3, 4, 5, 6] }, { name: "more" }),
  );
  const r = readGeoJson(text, "z");
  check(r.noGeometry === 1 && r.features === 3, "a null geometry is counted and kept out of the sets");
  check(r.sets.length === 1 && r.sets[0].features.length === 2, "two points in plan, the null feature not among them");
  check(r.notes.some((n) => n.startsWith("positions with an altitude") && n.endsWith(": 2")), `altitudes counted: ${r.notes.join(" | ")}`);
  check(r.sets[0].bbox?.x0 === 3 && r.sets[0].bbox?.y0 === 4, "altitude is not in the plane's bounds");
}

// attribute types: number, boolean, text, nested JSON, nulls, decimals, and first-seen keys
{
  const text = collection(
    feature({ type: "Point", coordinates: [0, 0] }, { n: 1, b: true, s: "a", dec: 1.5, mixed: 1 }),
    feature({ type: "Point", coordinates: [1, 1] }, { n: 2, b: false, s: null, dec: 2.25, mixed: "x", nested: { a: [1, 2] }, extra: null }),
  );
  const r = readGeoJson(text, "types");
  const f = r.sets[0].fields;
  const byName = (k: string) => f.find((x) => x.name === k);
  check(JSON.stringify(f.map((x) => x.name)) === JSON.stringify(["n", "b", "s", "dec", "mixed", "nested", "extra"]), "fields: the union of keys in first-seen order");
  check(byName("n")?.type === "N" && byName("n")?.decimals === 0, "integers are a number field, no decimals");
  check(byName("b")?.type === "L", "booleans are a logical field");
  check(byName("dec")?.type === "N" && byName("dec")?.decimals === 2, "decimals: the most any value has");
  check(byName("mixed")?.type === "C" && r.sets[0].rows[0][4] === "1" && r.sets[0].rows[1][4] === "x", "a number and text in one key are text");
  check(byName("nested")?.type === "C" && r.sets[0].rows[1][5] === '{"a":[1,2]}' && r.sets[0].rows[0][5] === null, "nested values are text, as JSON, and a missing key is null");
  check(byName("extra")?.type === "C" && r.sets[0].rows[0][6] === null && r.sets[0].rows[1][6] === null, "a key with only nulls is an empty text field");
  check(r.sets[0].rows[1][0] === 2 && r.sets[0].rows[1][1] === false, "values kept as their JSON types");
}

// foreign members on every object are ignored; a null properties member is an empty table
{
  const r = readGeoJson(`{"type":"FeatureCollection","name":"x","custom":{"a":[1]},"features":[{"type":"Feature","custom":true,"geometry":{"type":"Point","coordinates":[1,2],"extra":1},"properties":null}]}`, "f");
  check(r.features === 1 && r.sets[0].features.length === 1 && r.sets[0].fields.length === 0, "foreign members and null properties are ignored and read without failing");
}

// ids are kept as a field unless the properties have their own
{
  const r = readGeoJson(collection(feature({ type: "Point", coordinates: [0, 0] }, {}, { id: "abc" }), feature({ type: "Point", coordinates: [1, 0] }, { id: "own" }, { id: 7 })), "ids");
  const f = r.sets[0].fields;
  check(f.length === 1 && f[0].name === "id" && r.sets[0].rows[0][0] === "abc" && r.sets[0].rows[1][0] === "own", "a feature's id is a field, and a property named id wins");
}

// the 2008 crs member: WGS 84, EPSG metre systems, unknown systems asked on import
{
  const crs = (name: string) => `{"type":"name","properties":{"name":"${name}"}}`;
  const one = (c: string | null) => readGeoJson(`{"type":"FeatureCollection","crs":${c ?? "null"},"features":[${feature({ type: "Point", coordinates: [1, 2] })}]}`, "c");
  const bng = one(crs("urn:ogc:def:crs:EPSG::27700"));
  check(bng.sets[0].crs?.name === "OSGB 1936 / British National Grid" && bng.sets[0].crs?.geographic === false && bng.sets[0].crs?.metresPerUnit === 1, "EPSG:27700 is a metre projection");
  const mercator = one(crs("EPSG:3857"));
  check(mercator.sets[0].crs?.geographic === false, "EPSG:3857 (Web Mercator) is projected in metres");
  const utm = one(crs("urn:ogc:def:crs:EPSG::32633"));
  check(utm.sets[0].crs?.name === "WGS 84 / UTM zone 33N", "a UTM zone is named by its zone");
  const crs84 = one(crs("urn:ogc:def:crs:OGC:1.3:CRS84"));
  check(crs84.sets[0].crs?.geographic === true, "CRS84 is longitude and latitude");
  const unknown = one(crs("urn:ogc:def:crs:EPSG::2000"));
  check(unknown.sets[0].crs === null && unknown.notes.some((n) => n.startsWith("coordinate systems not known")), "an unknown EPSG code has no system, so the import asks the units, and says so");
  const link = one(`{"type":"link","properties":{"href":"http://x/crs.json","type":"ogcwkt"}}`);
  check(link.sets[0].crs === null && link.notes.some((n) => n.includes("linked")), "a linked CRS is not followed and is said so");
  check(one(null).sets[0].crs?.geographic === true, "a null crs reads as WGS 84");
  const none = readGeoJson(collection(feature({ type: "Point", coordinates: [1, 2] })), "n");
  check(none.sets[0].crs?.name === "WGS 84", "no crs member is WGS 84 (RFC 7946)");
  const big = readGeoJson(collection(feature({ type: "Point", coordinates: [300000, 6000000] })), "big");
  check(big.notes.some((n) => n.startsWith("positions outside")), "numbers past the longitude and latitude range are said so");
}

// text sequences (RFC 8142) and newline-delimited GeoJSON
{
  const a = feature({ type: "Point", coordinates: [1, 1] }, { k: "a" });
  const b = feature({ type: "Point", coordinates: [2, 2] }, { k: "b" });
  const seq = readGeoJson(`\x1e${a}\n\x1e${b}\n`, "seq");
  check(seq.features === 2 && seq.sets[0].features.length === 2, "a GeoJSON text sequence reads each record");
  const nd = readGeoJson(`${a}\n${b}\n`, "nd");
  check(nd.features === 2 && nd.sets[0].rows[1][0] === "b", "newline-delimited GeoJSON reads each line");
  const bare = readGeoJson(`{"type":"Point","coordinates":[5,6]}`, "bare");
  check(bare.features === 1 && bare.sets[0].fields.length === 0, "a bare geometry is one feature with no attributes");
  const bom = readGeoJson("﻿" + rfc, "bom");
  check(bom.sets.length === 3, "a byte order mark is skipped");
}

// winding, closing, degenerate lines, the antimeridian, a foreign bbox member
{
  // a clockwise outer (the wrong way round) is turned, as is an anticlockwise hole
  const cw = feature({ type: "Polygon", coordinates: [[[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]] });
  const p = readGeoJson(collection(cw), "w").sets[0].features[0];
  if (p?.kind !== "polygon") throw new Error("expected a polygon");
  check(area2(p.polygons[0].outer) < 0, "an outer ring wound clockwise is kept clockwise");
  const open = readGeoJson(collection(feature({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1]]] })), "o");
  check(open.sets[0].features.length === 1 && open.notes.some((n) => n.startsWith("rings not closed")), "a ring of three positions with no closing point is read as a triangle, and said so");
  const open2 = readGeoJson(collection(feature({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] })), "o2");
  check(open2.notes.some((n) => n.startsWith("rings not closed")), "a ring not closed is said so");
  const short = readGeoJson(collection(feature({ type: "LineString", coordinates: [[0, 0]] }), feature({ type: "LineString", coordinates: [[0, 0], [1, 1]] })), "s");
  check(short.sets[0].features.length === 1 && short.notes.some((n) => n.startsWith("lines with fewer than two")), "a one-position line is dropped and said so");
  const dateline = readGeoJson(collection(feature({ type: "LineString", coordinates: [[179, 0], [-179, 1]] }, {}, { bbox: [0, 0, 1, 1] })), "d");
  const bb = dateline.sets[0].bbox;
  check(bb?.x0 === -179 && bb?.x1 === 179, "the antimeridian: the bounds are ours, the file's bbox member is not used");
}

// files that must be refused, with a reason
check(refuses("not json at all", "it isn't GeoJSON"), "plain text is refused as not GeoJSON");
check(refuses(`{"type":"Topology","objects":{},"arcs":[]}`, "TopoJSON"), "a TopoJSON file is refused with a reason");
{
  const circle = readGeoJson(collection(feature({ type: "Circle", coordinates: [0, 0] }), feature({ type: "Point", coordinates: [1, 1] })), "c");
  check(circle.noGeometry === 1 && circle.sets[0].features.length === 1 && circle.notes.some((n) => n.includes('unknown type "Circle"')), "an unknown geometry type: its feature left out and counted, the rest read");
}
check(refuses(`{"type":"Banana"}`, "unknown") || refuses(`{"type":"Banana"}`, "GeoJSON"), "an unknown top-level type is refused");
{
  const one = readGeoJson(collection(feature({ type: "Point", coordinates: [1] }), feature({ type: "Point", coordinates: [null, 2] }), feature({ type: "Point", coordinates: [3, 4] })), "one");
  check(one.noGeometry === 2 && one.sets[0].features.length === 1 && one.notes.some((n) => n.includes("isn't two numbers")), "a position that isn't two numbers: its feature left out and counted, the file still reads");
}
check(readGeoJson(`{"type":"Feature","properties":{"a":1}}`, "g").noGeometry === 1, "a feature with no geometry member is read as null geometry, lenient, and counted");
check(refuses(`{"type":"Feature","geometry":{"type":"Point","coordinates":[1,2]},"properties":{}}`.replace('"Feature"', '"Thing"'), '"Thing"'), "a feature with the wrong type is refused");
check(refuses(`[1,2]`, "isn't GeoJSON"), "a top-level array is refused");

// an empty collection reads to nothing, and a long multipoint does not overflow the stack
{
  const empty = readGeoJson(collection(), "e");
  check(empty.sets.length === 0 && empty.features === 0, "an empty FeatureCollection has no sets");
  const many: number[][] = [];
  for (let i = 0; i < 300000; i++) many.push([i * 1e-5, i * 1e-5]);
  const long = readGeoJson(collection(feature({ type: "MultiPoint", coordinates: many })), "long");
  check(long.sets[0].features[0]?.kind === "point" && long.sets[0].features[0].points.length === 300000, "a MultiPoint of 300,000 positions reads whole");
}

// the public files, one row each, when GEOJSON_SAMPLES names their folder
const folder = process.env.GEOJSON_SAMPLES;
if (folder) {
  const gdalCounts: Record<string, { layers: { features: number; kinds: Record<string, number> }[] }> = process.env.GDAL_COUNTS ? JSON.parse(readFileSync(process.env.GDAL_COUNTS, "utf8")) : {};
  const gdalFeatures = (path: string, name: string): { total: number; nulls: number } | null => {
    try {
      const out = execFileSync("ogrinfo", ["-so", "-al", path], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      const counts = [...out.matchAll(/Feature Count: (\d+)/g)].map((m) => Number(m[1]));
      if (counts.length) return { total: counts.reduce((a, b) => a + b, 0), nulls: -1 };
    } catch {
      // ogrinfo is not usable here, so the counts file below
    }
    const g = gdalCounts[name];
    if (!g || !g.layers) return null;
    let total = 0;
    let nulls = 0;
    for (const l of g.layers) {
      total += l.features;
      nulls += l.kinds.null ?? 0;
    }
    return { total, nulls };
  };
  const files = readdirSync(folder).filter((n) => /\.(geojson|json)$/i.test(n) && statSync(join(folder, n)).isFile());
  for (const name of files) {
    const path = join(folder, name);
    const text = readFileSync(path, "utf8");
    let row: string;
    try {
      const r = readGeoJson(text, name.replace(/\.[^.]+$/, ""));
      const kinds = r.sets.map((s) => `${s.name.split(" ").pop()} ${s.features.length}`).join(", ") || "no geometry";
      const gdal = gdalFeatures(path, name);
      const gdalNote = !gdal ? "GDAL: not counted" : gdal.total === r.features ? "GDAL agrees" : `GDAL ${gdal.total}, differs`;
      const nullNote = gdal && gdal.nulls >= 0 && gdal.nulls !== r.noGeometry ? ` (GDAL null ${gdal.nulls}, ours ${r.noGeometry})` : "";
      const fields = r.sets.map((s) => s.fields.length);
      row = `${name}\tfeatures ${r.features}\t[${kinds}]\tfields ${fields.join("/") || "0"}\t${gdalNote}${nullNote}${r.notes.length ? `\t${r.notes.join("; ")}` : ""}`;
    } catch (e) {
      row = `${name}\trefused: ${e instanceof Error ? e.message : String(e)}`;
    }
    console.log(row);
  }
  console.log(`${files.length} files read from ${folder}`);
}

check(!flatDiff, `geojson.wasm's flat operation reads the ${flatRead} texts above as read.ts does${flatDiff ? `: ${flatDiff}` : ""}`);

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
