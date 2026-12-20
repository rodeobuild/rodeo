// GeoJSON read (File > Import > Import Shapefile… takes .geojson and .json too): RFC 7946 files, the
// 2008 draft's with a named crs member, and GeoJSON text sequences and newline-delimited files
// (one JSON text per record). Points, lines and polygons come out as Shapefile sets, one per kind,
// with each feature's properties as the attribute table, so the GIS import reads them as it reads a
// shapefile. Longitude and latitude are WGS 84 degrees; a known projected crs of the 2008 draft is
// read as a metre system; altitudes and any other values in a position are not used in plan. A
// TopoJSON file is refused. Kept apart from the page so it runs in Node.

import type { Pt } from "@rodeo.build/vwx";
import { type GeoRecord, polygonOf, recordsOf, shapefileSets, Tally, WGS84 } from "@rodeo.build/shapefile";
import type { CoordinateSystem, ShapeGeometry, Shapefile } from "@rodeo.build/shapefile";

/** What a GeoJSON file reads to: its sets, how many features it had, how many had no geometry, and what was not read. */
export interface GeoJsonRead {
  sets: Shapefile[];
  /** features read (each Feature, or each bare geometry) */
  features: number;
  /** features with a null geometry, left out of the sets */
  noGeometry: number;
  /** lines of what was not read or was changed, for the import's message */
  notes: string[];
}

/** One position as a point: its first two numbers, longitude and latitude; a third is counted and not used. */
function position(v: unknown, tally: Tally): Pt {
  if (!Array.isArray(v) || v.length < 2 || typeof v[0] !== "number" || typeof v[1] !== "number" || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) {
    throw new Error("a GeoJSON position isn't two numbers, longitude and latitude");
  }
  if (v.length > 2) tally.add("positions with an altitude or a third value (not used in plan)");
  return { x: v[0], y: v[1] };
}

/** A list of positions in an array of them, each read by `position`; a null member is left out and counted. */
function positions(v: unknown, tally: Tally): Pt[] {
  if (!Array.isArray(v)) throw new Error("a GeoJSON geometry's coordinates aren't an array");
  const out: Pt[] = [];
  for (const p of v) {
    if (p === null) tally.add("null positions, left out");
    else out.push(position(p, tally));
  }
  return out;
}

/** A line's positions, or null when it has fewer than two (a line cannot be drawn from one). */
function lineOf(v: unknown, tally: Tally): Pt[] | null {
  const pts = positions(v, tally);
  if (pts.length < 2) {
    tally.add("lines with fewer than two positions, dropped");
    return null;
  }
  return pts;
}

/** The shape parts of a geometry object, a GeometryCollection's members flattened, each kind's parts in order. */
function partsOf(g: unknown, tally: Tally): ShapeGeometry[] {
  if (typeof g !== "object" || g === null || Array.isArray(g)) throw new Error("a GeoJSON geometry isn't an object");
  const o = g as Record<string, unknown>;
  const c = o.coordinates;
  switch (o.type) {
    case "Point":
      return [{ kind: "point", points: [position(c, tally)] }];
    case "MultiPoint": {
      const pts = positions(c, tally);
      return pts.length ? [{ kind: "point", points: pts }] : [];
    }
    case "LineString": {
      const line = lineOf(c, tally);
      return line ? [{ kind: "line", parts: [line] }] : [];
    }
    case "MultiLineString": {
      if (!Array.isArray(c)) throw new Error("a MultiLineString's coordinates aren't an array");
      const parts = c.filter((l) => l !== null).map((l) => lineOf(l, tally)).filter((l): l is Pt[] => l !== null);
      return parts.length ? [{ kind: "line", parts }] : [];
    }
    case "Polygon": {
      if (!Array.isArray(c)) throw new Error("a Polygon's coordinates aren't an array");
      const p = polygonOf(
        c.filter((r) => r !== null).map((r) => positions(r, tally)),
        tally,
      );
      return p ? [{ kind: "polygon", polygons: [p] }] : [];
    }
    case "MultiPolygon": {
      if (!Array.isArray(c)) throw new Error("a MultiPolygon's coordinates aren't an array");
      const polygons: { outer: Pt[]; holes: Pt[][] }[] = [];
      for (const poly of c) {
        if (poly === null) continue;
        if (!Array.isArray(poly)) throw new Error("a MultiPolygon's polygon isn't an array of rings");
        const p = polygonOf(
          poly.filter((r) => r !== null).map((r) => positions(r, tally)),
          tally,
        );
        if (p) polygons.push(p);
      }
      return polygons.length ? [{ kind: "polygon", polygons }] : [];
    }
    case "GeometryCollection": {
      if (!Array.isArray(o.geometries)) throw new Error("a GeometryCollection has no geometries array");
      const out: ShapeGeometry[] = [];
      for (const m of o.geometries) {
        if (m === null) tally.add("null members of a GeometryCollection, left out");
        else for (const part of partsOf(m, tally)) out.push(part);
      }
      return out;
    }
    default:
      throw new Error(`a GeoJSON geometry has the unknown type "${String(o.type)}"`);
  }
}

/** The projected systems of the 2008 draft's crs names that are metre systems, by EPSG code. */
const METRE_SYSTEMS: Readonly<Record<string, string>> = {
  "3857": "WGS 84 / Pseudo-Mercator",
  "900913": "WGS 84 / Pseudo-Mercator",
  "3395": "WGS 84 / World Mercator",
  "27700": "OSGB 1936 / British National Grid",
  "2154": "RGF93 v1 / Lambert-93",
  "3035": "ETRS89-extended / LAEA Europe",
  "28992": "Amersfoort / RD New",
  "2056": "CH1903+ / LV95",
  "2193": "NZGD2000 / New Zealand Transverse Mercator 2000",
  "3413": "WGS 84 / NSIDC Sea Ice Polar Stereographic North",
  "3031": "WGS 84 / Antarctic Polar Stereographic",
};

/** The geographic systems of the 2008 draft's crs names that read as longitude and latitude. */
const GEOGRAPHIC_SYSTEMS: Readonly<Record<string, string>> = { "4326": "WGS 84", "4269": "NAD83", "4258": "ETRS89" };

/**
 * The coordinate system a 2008 `crs` member names: CRS84 and EPSG:4326 are longitude and latitude,
 * the metre systems of the table above and the UTM zones are projected in metres, and anything else
 * (a link, an unknown name) is not known, so null: the import then asks for the units.
 */
function crsOf(crs: unknown, tally: Tally): CoordinateSystem | null {
  if (crs === null || crs === undefined) return WGS84;
  if (typeof crs !== "object" || Array.isArray(crs)) throw new Error("a GeoJSON crs member isn't an object");
  const o = crs as Record<string, unknown>;
  if (o.type === "link") {
    tally.add("linked coordinate systems (the link is not followed; units asked on import)");
    return null;
  }
  const name = typeof (o.properties as Record<string, unknown> | undefined)?.name === "string" ? String((o.properties as Record<string, unknown>).name) : "";
  if (/CRS\s*:?\s*84$/i.test(name)) return WGS84;
  const code = /EPSG\W+(\d+)\s*$/i.exec(name)?.[1];
  if (code && GEOGRAPHIC_SYSTEMS[code]) return { name: GEOGRAPHIC_SYSTEMS[code], geographic: true, metresPerUnit: 1, unitName: "degree" };
  if (code && METRE_SYSTEMS[code]) return { name: METRE_SYSTEMS[code], geographic: false, metresPerUnit: 1, unitName: "metre" };
  if (code) {
    const n = Number(code);
    if ((n >= 32601 && n <= 32660) || (n >= 32701 && n <= 32760)) {
      const hemisphere = n < 32700 ? "N" : "S";
      const zone = n % 100;
      return { name: `WGS 84 / UTM zone ${zone}${hemisphere}`, geographic: false, metresPerUnit: 1, unitName: "metre" };
    }
    if (n >= 26901 && n <= 26923) return { name: `NAD83 / UTM zone ${n - 26900}N`, geographic: false, metresPerUnit: 1, unitName: "metre" };
    if (n >= 25828 && n <= 25838) return { name: `ETRS89 / UTM zone ${n - 25800}N`, geographic: false, metresPerUnit: 1, unitName: "metre" };
  }
  tally.add(`coordinate systems not known (${name || "unnamed"}; units asked on import)`);
  return null;
}

/**
 * A geometry's parts, or none when it is null or broken: a broken one is counted and its feature
 * left out, as GDAL leaves it out, so one bad feature does not refuse the file.
 */
function geometryParts(g: unknown, tally: Tally): ShapeGeometry[] {
  if (g === null || g === undefined) return [];
  try {
    return partsOf(g, tally);
  } catch (e) {
    tally.add(`features with an invalid geometry, left out (${e instanceof Error ? e.message : "unreadable"})`);
    return [];
  }
}

/** The geometry types RFC 7946 names. */
const GEOMETRY_TYPES = new Set(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"]);

/** One Feature: its geometry's records with its properties, and an id kept as a field. Null or broken geometry gives none. */
function featureRecords(f: unknown, tally: Tally): GeoRecord[] {
  if (typeof f !== "object" || f === null || Array.isArray(f)) throw new Error("a feature in a GeoJSON file isn't an object");
  const o = f as Record<string, unknown>;
  if (o.type !== "Feature") throw new Error(`a GeoJSON feature has the type "${String(o.type)}" instead of "Feature"`);
  // without a prototype, so a property named "__proto__" is a key like any other (Object.assign into {} would lose it)
  const props: Record<string, unknown> = Object.create(null);
  if (o.properties !== null && o.properties !== undefined) {
    if (typeof o.properties !== "object" || Array.isArray(o.properties)) throw new Error("a feature's properties aren't an object");
    Object.assign(props, o.properties);
  }
  if (o.id !== undefined && o.id !== null && !("id" in props)) props.id = o.id;
  return recordsOf(props, geometryParts(o.geometry, tally));
}

/**
 * The message for text that is not JSON. It is fixed here (not the engine's own JSON.parse wording, which differs by
 * engine), so the Rust reader in geojson.wasm gives the same message.
 */
const NOT_JSON = "it isn't GeoJSON: its text isn't JSON";

/** The text of a file as its JSON objects: one object, or one per record (text sequences and newline-delimited files). */
function documents(text: string): unknown[] {
  try {
    return [JSON.parse(text)];
  } catch {
    // one JSON text per line (RFC 8142's text sequences use the record separator, 0x1E, and a line end)
    const pieces = text
      .split(/[\x1e\n]/)
      .map((s) => s.trim())
      .filter((s) => s.length);
    const out: unknown[] = [];
    for (const piece of pieces) {
      try {
        out.push(JSON.parse(piece));
      } catch {
        throw new Error(NOT_JSON);
      }
    }
    if (!out.length) throw new Error(NOT_JSON);
    return out;
  }
}

/** Reads a GeoJSON file's text (a document, text sequences or newline-delimited records). */
export function readGeoJson(text: string, name: string): GeoJsonRead {
  const tally = new Tally();
  const docs = documents(text.replace(/^﻿/, ""));
  const records: GeoRecord[] = [];
  let features = 0;
  let noGeometry = 0;
  let crs: CoordinateSystem | null | undefined;
  for (const d of docs) {
    if (typeof d !== "object" || d === null || Array.isArray(d)) throw new Error("it isn't GeoJSON: a record isn't a JSON object");
    const o = d as Record<string, unknown>;
    if (o.type === "Topology") throw new Error("this is a TopoJSON file, which Rodeo doesn't read yet: export it to GeoJSON first");
    if (crs === undefined && o.crs !== undefined) crs = crsOf(o.crs, tally);
    if (o.type === "FeatureCollection") {
      if (!Array.isArray(o.features)) throw new Error("a FeatureCollection has no features array");
      for (const f of o.features) {
        features++;
        const got = featureRecords(f, tally);
        if (!got.length) noGeometry++;
        for (const r of got) records.push(r);
      }
    } else if (o.type === "Feature") {
      features++;
      const got = featureRecords(o, tally);
      if (!got.length) noGeometry++;
      for (const r of got) records.push(r);
    } else if (typeof o.type === "string" && GEOMETRY_TYPES.has(o.type)) {
      // a bare geometry, as a feature with no properties
      features++;
      const got = recordsOf({}, geometryParts(o, tally));
      if (!got.length) noGeometry++;
      for (const r of got) records.push(r);
    } else {
      throw new Error(`it isn't GeoJSON: the object's type is ${typeof o.type === "string" ? `"${o.type}"` : "missing"}`);
    }
  }
  const used = crs === undefined ? WGS84 : crs;
  const sets = shapefileSets(name, records, used);
  // a longitude and latitude system with numbers past its range is a projected file under the wrong name
  if (used?.geographic && sets.some((s) => s.bbox && (Math.abs(s.bbox.x0) > 180 || Math.abs(s.bbox.x1) > 180 || Math.abs(s.bbox.y0) > 90 || Math.abs(s.bbox.y1) > 90))) {
    tally.add("positions outside the longitude and latitude ranges (check the file's coordinate system)");
  }
  if (noGeometry) tally.add("features with no usable geometry, their attributes not imported", noGeometry);
  return { sets, features, noGeometry, notes: tally.lines };
}

/** The Shapefile sets of a GeoJSON file, for the GIS import. */
export function parseGeoJson(text: string, name: string): Shapefile[] {
  return readGeoJson(text, name).sets;
}
