// KML read (File > Import > Import Shapefile… takes .kml, and .kmz for its doc.kml): placemarks under
// their folders, with points, lines (LineString, LinearRing, gx:Track and gx:MultiTrack), polygons
// with their holes, and the MultiGeometry wrappers KML 2.2 and Google's gx: extensions allow, read
// into Shapefile sets, one per kind, the placemark's name, description, folder path, styleUrl and
// ExtendedData (Data and SchemaData) as the attribute table. Coordinates are WGS 84 longitude and
// latitude; a third value (altitude) is counted and not used in plan. Models are not read and are
// counted. Kept apart from the page so it runs in Node.

import { type GeoRecord, polygonOf, recordsOf, shapefileSets, Tally, WGS84 } from "@rodeo.build/shapefile";
import type { Pt } from "@rodeo.build/vwx";
import type { ShapeGeometry, Shapefile } from "@rodeo.build/shapefile";
import { parseXml, type XmlNode } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";

/** What a KML file reads to: its sets, its placemarks, those with no geometry, and what was not read. */
export interface KmlRead {
  sets: Shapefile[];
  /** placemarks read (each Placemark element) */
  features: number;
  /** placemarks with no geometry, left out of the sets */
  noGeometry: number;
  /** lines of what was not read, for the import's message */
  notes: string[];
}

/** An element's name without its namespace prefix ("gx:Track" is "Track"). */
function local(name: string): string {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(i + 1);
}

/** The child elements of `node` with this local name. */
function kids(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => local(c.name) === name);
}

/** The first child element with this local name, or undefined. */
function kid(node: XmlNode, name: string): XmlNode | undefined {
  return kids(node, name)[0];
}

/**
 * The positions of a coordinates text: tuples separated by whitespace, each longitude,latitude[,altitude].
 * A comma with spaces round it is one separator. A tuple that is not two numbers is counted and skipped.
 */
function positionsOf(text: string, tally: Tally): Pt[] {
  const out: Pt[] = [];
  for (const tuple of text.replace(/\s*,\s*/g, ",").split(/\s+/)) {
    if (!tuple) continue;
    const v = tuple.split(",");
    const x = Number(v[0]);
    const y = Number(v[1]);
    if (v.length < 2 || v[0] === "" || v[1] === "" || !Number.isFinite(x) || !Number.isFinite(y)) {
      tally.add("coordinate tuples that aren't two numbers, skipped");
      continue;
    }
    if (v.length > 2) tally.add("positions with an altitude or a third value (not used in plan)");
    out.push({ x, y });
  }
  return out;
}

/** A gx:coord's position: "longitude latitude [altitude]" with spaces between. */
function coordOf(text: string, tally: Tally): Pt | null {
  const v = text.trim().split(/\s+/);
  const x = Number(v[0]);
  const y = Number(v[1]);
  if (v.length < 2 || !Number.isFinite(x) || !Number.isFinite(y)) {
    tally.add("gx:coord values that aren't two numbers, skipped");
    return null;
  }
  if (v.length > 2) tally.add("positions with an altitude or a third value (not used in plan)");
  return { x, y };
}

/** A line's parts from its positions, or none when it has fewer than two. */
function linePart(pts: Pt[], tally: Tally): ShapeGeometry[] {
  if (pts.length < 2) {
    tally.add("lines with fewer than two positions, dropped");
    return [];
  }
  return [{ kind: "line", parts: [pts] }];
}

/** The shape parts of one geometry element, the wrappers' members flattened. */
function geometryParts(node: XmlNode, tally: Tally): ShapeGeometry[] {
  const name = local(node.name);
  switch (name) {
    case "Point": {
      const pts = positionsOf(kid(node, "coordinates")?.text ?? "", tally);
      return pts.length ? [{ kind: "point", points: pts }] : [];
    }
    case "LineString":
    case "LinearRing":
      // a ring on its own is drawn as a line, as Google Earth draws it
      return linePart(positionsOf(kid(node, "coordinates")?.text ?? "", tally), tally);
    case "Polygon": {
      const outerRing = kid(kid(node, "outerBoundaryIs") ?? node, "LinearRing");
      if (!outerRing) {
        tally.add("polygons with no outerBoundaryIs ring, dropped");
        return [];
      }
      const rings = [positionsOf(kid(outerRing, "coordinates")?.text ?? "", tally)];
      for (const inner of kids(node, "innerBoundaryIs")) {
        for (const r of kids(inner, "LinearRing")) rings.push(positionsOf(kid(r, "coordinates")?.text ?? "", tally));
      }
      const p = polygonOf(rings, tally);
      return p ? [{ kind: "polygon", polygons: [p] }] : [];
    }
    case "Track": {
      const pts = kids(node, "coord")
        .map((c) => coordOf(c.text, tally))
        .filter((p): p is Pt => p !== null);
      return linePart(pts, tally);
    }
    case "MultiGeometry":
    case "MultiTrack":
    case "MultiPoint":
    case "MultiLineString":
    case "MultiPolygon": {
      // the wrappers KML 2.2 and Google's own files use, their members read one by one
      const out: ShapeGeometry[] = [];
      for (const m of node.children) for (const part of geometryParts(m, tally)) out.push(part);
      return out;
    }
    case "Model":
      tally.add("models not read (placemarks with a model are left out)");
      return [];
    default:
      return [];
  }
}

/** The text of a child element, trimmed, or null when there is no such element. */
function textOf(node: XmlNode, name: string): string | null {
  const e = kid(node, name);
  return e ? e.text.trim() : null;
}

/** A Placemark's attributes: its name, description, folder path and styleUrl, then its ExtendedData's values. */
function attributesOf(pm: XmlNode, folders: readonly string[]): Record<string, unknown> {
  // without a prototype, so a key named "__proto__" (from ExtendedData) is an ordinary key, not the prototype
  const props: Record<string, unknown> = Object.assign(Object.create(null), {
    name: textOf(pm, "name"),
    description: textOf(pm, "description"),
    folder: folders.length ? folders.join(" / ") : null,
    styleUrl: textOf(pm, "styleUrl"),
  });
  for (const ext of kids(pm, "ExtendedData")) {
    for (const d of kids(ext, "Data")) {
      const key = d.attrs.name;
      if (key) props[key] = textOf(d, "value") ?? "";
    }
    for (const schema of kids(ext, "SchemaData")) {
      for (const s of kids(schema, "SimpleData")) {
        const key = s.attrs.name;
        if (key) props[key] = s.text.trim();
      }
    }
  }
  return props;
}

/** Elements whose inside holds no placemarks to read, so they are not walked. */
const NOT_WALKED = new Set(["NetworkLink", "ScreenOverlay", "PhotoOverlay", "Style", "StyleMap", "Schema", "Region", "ExtendedData"]);

/**
 * A ground overlay's footprint on the ground: its LatLonBox (north, south, east, west, unrotated)
 * or its LatLonQuad's four corners, as a polygon. Null when it has neither. A rotation is counted.
 */
function footprintOf(node: XmlNode, tally: Tally): ShapeGeometry[] {
  const box = kid(node, "LatLonBox");
  if (box) {
    const v = ["west", "south", "east", "north"].map((n) => Number(textOf(box, n)));
    if (v.every((n) => Number.isFinite(n))) {
      const [w, s, e, n] = v;
      const ring = [
        { x: w, y: s },
        { x: e, y: s },
        { x: e, y: n },
        { x: w, y: n },
        { x: w, y: s },
      ];
      if (Number(textOf(box, "rotation") ?? 0) !== 0) tally.add("ground overlays with a rotation, read unrotated");
      const p = polygonOf([ring], tally);
      return p ? [{ kind: "polygon", polygons: [p] }] : [];
    }
  }
  const quad = kid(node, "LatLonQuad");
  if (quad) {
    const pts = positionsOf(kid(quad, "coordinates")?.text ?? "", tally);
    if (pts.length >= 4) {
      const p = polygonOf([[...pts.slice(0, 4), pts[0]]], tally);
      return p ? [{ kind: "polygon", polygons: [p] }] : [];
    }
  }
  tally.add("ground overlays with no footprint, left out");
  return [];
}

/** Reads a KML document's text: its placemarks under their folders, as Shapefile sets. */
export function readKml(text: string, name: string): KmlRead {
  const root = parseXml(text.replace(/^﻿/, ""));
  if (local(root.name) !== "kml") throw new Error(`this isn't a KML file: its root element is ${root.name}`);
  const tally = new Tally();
  const records: GeoRecord[] = [];
  let features = 0;
  let noGeometry = 0;
  // the elements still to walk, each with the folder names above it
  const todo: { node: XmlNode; folders: string[] }[] = [{ node: root, folders: [] }];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const { node, folders } = next;
    const L = local(node.name);
    if (L === "Placemark" || L === "GroundOverlay") {
      // a ground overlay is read as its footprint on the ground, as GDAL reads it
      features++;
      const parts: ShapeGeometry[] = [];
      if (L === "GroundOverlay") parts.push(...footprintOf(node, tally));
      else for (const g of node.children) for (const part of geometryParts(g, tally)) parts.push(part);
      if (!parts.length) noGeometry++;
      for (const r of recordsOf(attributesOf(node, folders), parts)) records.push(r);
      continue;
    }
    if (NOT_WALKED.has(L)) continue;
    // a Folder adds its name to the path; a Document and the other containers do not
    const folderName = textOf(node, "name");
    const path = L === "Folder" && folderName ? [...folders, folderName] : folders;
    for (let i = node.children.length - 1; i >= 0; i--) todo.push({ node: node.children[i], folders: path });
  }
  if (noGeometry) tally.add("placemarks with no geometry, their attributes not imported");
  return { sets: shapefileSets(name, records, WGS84), features, noGeometry, notes: tally.lines };
}

/** The Shapefile sets of a KML file, for the GIS import. */
export function parseKml(text: string, name: string): Shapefile[] {
  return readKml(text, name).sets;
}

/** The KML read from a KMZ: its doc.kml, or else the first .kml in it. */
export function readKmz(bytes: Uint8Array, name: string): KmlRead {
  const files = unzip(bytes);
  const names = [...files.keys()].filter((n) => !/(^|\/)__MACOSX\//.test(n) && !/\/$/.test(n));
  const pick = names.find((n) => /(^|\/)doc\.kml$/i.test(n)) ?? names.find((n) => /\.kml$/i.test(n));
  if (!pick) throw new Error("this KMZ has no KML file in it");
  const read = files.get(pick);
  if (!read) throw new Error("this KMZ's KML file can't be read");
  return readKml(new TextDecoder("utf-8").decode(read()), name);
}

/** The Shapefile sets of a KMZ's KML, for the GIS import. */
export function parseKmzPlacemarks(bytes: Uint8Array, name: string): Shapefile[] {
  return readKmz(bytes, name).sets;
}
