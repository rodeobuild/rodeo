// gbXML (.gbxml, and .xml whose root is gbXML), the Green Building XML energy model that Revit, Archicad,
// Vectorworks and OpenStudio write, the reading side, no DOM. parseGbXml reads a gbXML file into a MeshFile in
// the file's own length unit (its lengthUnit), z up. Each Surface is one part: its PlanarGeometry polygon
// (its RectangularGeometry when it has no polygon) triangulated, with its openings cut out as holes, tagged by
// its surfaceType (so each kind is a class) and grouped by the first AdjacentSpaceId's space (else "Shading"
// for a shade, else "Building"). Each Opening is a part of its own, tagged by its openingType. Constructions,
// layers, materials and window types come in as property sets on the parts that use them (under extras.ifc.psets,
// where Rodeo reads its records). A file with no Surface elements is read from its spaces' shells (ClosedShell,
// or the older AnalyticalShell's ShellSurface). Zones, schedules, systems and results are counted, not drawn.
// Numbered element names (PlanarGeometry004) that some exporters write are read as their plain names.

import earcut from "earcut";
import type { Property, PropertySets } from "@rodeo.build/vwx/building";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { parseXml, type XmlNode } from "@rodeo.build/codecs";
import { flatFaces, faceCount } from "@rodeo.build/format";

type V3 = number[];

/** Millimetres in each unit a gbXML lengthUnit names. */
const MM_PER_UNIT: Readonly<Record<string, number>> = {
  Kilometers: 1_000_000,
  Meters: 1000,
  Centimeters: 10,
  Millimeters: 1,
  Miles: 1_609_344,
  Yards: 914.4,
  Feet: 304.8,
  Inches: 25.4,
};

/** Elements read for their counts only: a zone, a system or a schedule is not drawn. */
const UNDRAWN = ["Zone", "AirLoop", "HydronicLoop", "Schedule", "DaySchedule", "WeekSchedule", "YearSchedule", "LightingSystem", "Results", "DocumentHistory"];

/** The element's name without its namespace prefix, and without the number an exporter adds to a repeated name. */
function base(name: string): string {
  const colon = name.indexOf(":");
  return (colon < 0 ? name : name.slice(colon + 1)).replace(/\d+$/, "");
}

/** The children of `node` whose base name is `name`, in order. */
function kids(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((c) => base(c.name) === name) : [];
}

function kid(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return kids(node, name)[0];
}

/** Every element at or under `node` (document order, `node` included) with this base name. */
function every(node: XmlNode, name: string): XmlNode[] {
  const out: XmlNode[] = [];
  const todo: XmlNode[] = [node];
  for (let next = todo.pop(); next; next = todo.pop()) {
    if (base(next.name) === name) out.push(next);
    for (let i = next.children.length - 1; i >= 0; i--) todo.push(next.children[i]);
  }
  return out;
}

/** The element's own text, trimmed. */
const textOf = (node: XmlNode | undefined): string => node?.text.trim() ?? "";

/** The element's own text as a number, or undefined when it is empty or not one. */
function numberOf(node: XmlNode | undefined): number | undefined {
  const t = textOf(node);
  if (t === "") return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : undefined;
}

/** A gbXML element's name: its own Name element, else its Name attribute (some exporters write it so), else its id, else the fallback. */
function nameOf(node: XmlNode, fallback: string): string {
  return textOf(kid(node, "Name")) || node.attrs.Name || node.attrs.id || fallback;
}

/** The points of a PolyLoop, in the file's units; null when a point has no three numbers. */
function loopOf(loop: XmlNode): V3[] | null {
  const out: V3[] = [];
  for (const cp of kids(loop, "CartesianPoint")) {
    const c = kids(cp, "Coordinate").map((k) => (textOf(k) === "" ? NaN : Number(textOf(k))));
    if (c.length < 3 || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || !Number.isFinite(c[2])) return null;
    out.push([c[0], c[1], c[2]]);
  }
  return out;
}

/** A ring's points with repeats (the closing point, two in a row) taken out; null when fewer than three are left. */
function cleanRing(pts: V3[]): V3[] | null {
  const out: V3[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1] || last[2] !== p[2]) out.push(p);
  }
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1] && out[0][2] === out[out.length - 1][2]) out.pop();
  return out.length >= 3 ? out : null;
}

/** The outline of a geometry element's own polygon: its PlanarGeometry's PolyLoop, else a PolyLoop it holds. */
function planarOf(el: XmlNode | undefined): V3[] | null {
  const planar = kid(el, "PlanarGeometry");
  const loop = kid(planar, "PolyLoop") ?? kid(kid(el, "RectangularGeometry"), "PolyLoop");
  if (!loop) return null;
  const pts = loopOf(loop);
  return pts ? cleanRing(pts) : null;
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** Newell's normal of a ring, not normalised. */
function newell(ring: V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    x += (p[1] - q[1]) * (p[2] + q[2]);
    y += (p[2] - q[2]) * (p[0] + q[0]);
    z += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return [x, y, z];
}

/** Whether a 2D point is inside a 2D ring (even-odd, by ray casting). */
function insideRing(p: number[], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * A polygon with holes as triangles, each face flat x, y, z corners, wound with its outer ring's normal (Newell).
 * The holes are first moved onto the outer ring's plane, and a hole whose centre is not inside the outer ring
 * is left out (counted in `dropped`). Earcut triangulates in that plane.
 */
function triangulate(outer: V3[], holes: V3[][]): { faces: number[][]; dropped: number } {
  const n = unit(newell(outer));
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return { faces: [], dropped: holes.length };
  const helper: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(n, helper));
  const v = cross(n, u);
  const o = outer[0];
  const plane = (p: V3): V3 => {
    const d = dot(sub(p, o), n);
    return [p[0] - d * n[0], p[1] - d * n[1], p[2] - d * n[2]];
  };
  const outer2 = outer.map((p) => [dot(p, u), dot(p, v)]);
  const kept: V3[][] = [];
  let dropped = 0;
  for (const h of holes) {
    const hp = h.map(plane);
    const c = hp.reduce((s, p) => [s[0] + dot(p, u), s[1] + dot(p, v)], [0, 0]);
    if (insideRing([c[0] / hp.length, c[1] / hp.length], outer2)) kept.push(hp);
    else dropped++;
  }
  const all: V3[] = [...outer];
  const flat: number[] = outer.flatMap((p) => [dot(p, u), dot(p, v)]);
  const holeAt: number[] = [];
  for (const h of kept) {
    holeAt.push(all.length);
    for (const p of h) {
      all.push(p);
      flat.push(dot(p, u), dot(p, v));
    }
  }
  const tris = earcut(flat, holeAt.length ? holeAt : null, 2);
  const faces: number[][] = [];
  for (let t = 0; t + 2 < tris.length; t += 3) {
    const a = all[tris[t]];
    let b = all[tris[t + 1]];
    let c = all[tris[t + 2]];
    const area = dot(cross(sub(b, a), sub(c, a)), n);
    if (Math.abs(area) < 1e-12) continue;
    if (area < 0) [b, c] = [c, b];
    faces.push([...a, ...b, ...c]);
  }
  return { faces, dropped };
}

/** The area of triangles (9 numbers each), in the file's squared units. */
function areaOfFaces(faces: number[][]): number {
  let total = 0;
  for (const f of faces) {
    for (let t = 0; t + 8 < f.length; t += 9) {
      const a: V3 = [f[t], f[t + 1], f[t + 2]];
      const b: V3 = [f[t + 3], f[t + 4], f[t + 5]];
      const c: V3 = [f[t + 6], f[t + 7], f[t + 8]];
      const x = cross(sub(b, a), sub(c, a));
      total += 0.5 * Math.hypot(x[0], x[1], x[2]);
    }
  }
  return total;
}

/**
 * A rectangle's frame: its lower-left corner, the unit direction across its width and the unit direction up its
 * height, with the outward normal as right across x up (so the corners wind as the normal says). The azimuth
 * and tilt give the outward normal (see normalOf, checked against 11,000 planar polygons in the sample files).
 */
interface Frame {
  o: V3;
  w: V3;
  up: V3;
  width: number;
  height: number;
}

/**
 * The outward normal of a surface from its azimuth and tilt. gbXML's azimuth is a compass bearing of the
 * direction the surface faces: the sine part is east and the cosine part north, clockwise from north. A tilt of
 * 0 is a flat surface facing up, 90 a vertical one.
 */
function normalOf(azimuth: number, tilt: number): V3 {
  const a = (azimuth * Math.PI) / 180;
  const t = (tilt * Math.PI) / 180;
  return [Math.sin(t) * Math.sin(a), Math.sin(t) * Math.cos(a), Math.cos(t)];
}

/**
 * A rectangular geometry's frame, or undefined when it lacks its corner, width or height, or when it is flat
 * (a tilt of 0 or 180): a flat rectangle's direction across it is not given, so it is not guessed.
 * The corner is taken as the lower left. Some exporters write the centre instead (ChapelHill, Building Central,
 * 11 Jay Street in the samples); a rectangle is only a fallback for a surface with no planar polygon.
 */
function frameOf(rg: XmlNode | undefined): Frame | undefined {
  if (!rg) return undefined;
  const cp = kid(rg, "CartesianPoint");
  const c = kids(cp, "Coordinate").map(numberOf);
  const width = numberOf(kid(rg, "Width"));
  const height = numberOf(kid(rg, "Height"));
  if (!cp || c.length < 3 || c[0] === undefined || c[1] === undefined || c[2] === undefined || width === undefined || height === undefined) return undefined;
  const az = numberOf(kid(rg, "Azimuth")) ?? 0;
  const tilt = numberOf(kid(rg, "Tilt")) ?? 90;
  const n = normalOf(az, tilt);
  const z: V3 = [0, 0, 1];
  const upRaw = sub(z, [dot(z, n) * n[0], dot(z, n) * n[1], dot(z, n) * n[2]]);
  if (Math.hypot(upRaw[0], upRaw[1], upRaw[2]) < 1e-9) return undefined;
  const up = unit(upRaw);
  const w = unit(cross(up, n));
  return { o: [c[0], c[1], c[2]], w, up, width, height };
}

/** The corners of the rectangle at (x, y) in the frame's own axes, lower left first. */
function cornersOf(f: { o: V3; w: V3; up: V3 }, x: number, y: number, width: number, height: number): V3[] {
  const at = (a: number, b: number): V3 => [0, 1, 2].map((i) => f.o[i] + (x + a) * f.w[i] + (y + b) * f.up[i]) as V3;
  return [at(0, 0), at(width, 0), at(width, height), at(0, height)];
}

/** The layers' and materials' properties, and the construction's, by id. */
interface Lookup {
  constructions: Map<string, XmlNode>;
  layers: Map<string, XmlNode>;
  materials: Map<string, XmlNode>;
  windowTypes: Map<string, XmlNode>;
  spaces: Map<string, XmlNode>;
}

/** Property kinds with their values, in the record's order. */
const prop = (name: string, kind: Property["kind"], value: string | number | boolean): Property => ({ name, kind, value });

/** A number property when the element holds a number, else nothing. */
function numProp(el: XmlNode | undefined, name: string, kind: Property["kind"], scale = 1): Property[] {
  const v = numberOf(el);
  return v === undefined ? [] : [prop(name, kind, v * scale)];
}

/** The property sets a construction gives: its own set, and one for each layer's material. */
function constructionSets(id: string | undefined, lk: Lookup, mm: number): PropertySets {
  const out: PropertySets = {};
  const c = id !== undefined ? lk.constructions.get(id) : undefined;
  if (!c) return out;
  const layerIds = kids(c, "LayerId").map((l) => l.attrs.layerIdRef ?? "");
  const layerNames: string[] = [];
  let thickness = 0;
  layerIds.forEach((lid, i) => {
    const layer = lk.layers.get(lid);
    const matId = kid(layer, "MaterialId")?.attrs.materialIdRef ?? "";
    const mat = lk.materials.get(matId);
    const matName = mat ? nameOf(mat, matId) : lid;
    layerNames.push(matName);
    if (mat) {
      const t = numberOf(kid(mat, "Thickness"));
      if (t !== undefined) thickness += t * mm;
      const set: Property[] = [prop("Material", "text", matName), ...numProp(kid(mat, "Thickness"), "Thickness", "length", mm), ...numProp(kid(mat, "Conductivity"), "Conductivity", "number"), ...numProp(kid(mat, "Density"), "Density", "number"), ...numProp(kid(mat, "SpecificHeat"), "Specific heat", "number"), ...numProp(kid(mat, "R-value"), "R-value", "number")];
      out[`gbXML Layer ${i + 1}`] = set;
    }
  });
  out["gbXML Construction"] = [prop("Name", "text", nameOf(c, id ?? "")), prop("id", "text", id ?? ""), ...numProp(kid(c, "U-value"), "U-value", "number"), prop("Layers", "text", layerNames.join(" / ")), prop("Layer count", "integer", layerIds.length), prop("Thickness", "length", thickness)];
  return out;
}

/**
 * The text of a gbXML file's bytes: UTF-8, or UTF-16 (little or big endian, with its byte order mark or with
 * the `<` of its `<?xml` first, as Revit writes it). A UTF-16 file decoded as UTF-8 would not read at all.
 */
export function decodeGbXml(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  if (bytes[0] === 0x3c && bytes[1] === 0x00) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0x00 && bytes[1] === 0x3c) return new TextDecoder("utf-16be").decode(bytes);
  const utf8 = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  return new TextDecoder("utf-8").decode(bytes.subarray(utf8));
}

/**
 * Reads a gbXML file into a MeshFile: parts for the surfaces and openings, in the file's length unit (z up).
 * Throws an Error when the file does not read as XML or its root is not gbXML.
 */
export function parseGbXml(text: string): MeshFile {
  let root: XmlNode;
  try {
    root = parseXml(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (e) {
    throw new Error(`it isn't a gbXML file: ${e instanceof Error ? e.message : "it does not read as XML"}`);
  }
  if (base(root.name) !== "gbXML") throw new Error("it isn't a gbXML file: its root element is not gbXML");

  const warnings: string[] = [];
  const skipped: Record<string, number> = {};
  const skip = (kind: string, n = 1): void => {
    skipped[kind] = (skipped[kind] ?? 0) + n;
  };
  // surfaces whose openings fill them (a curtain wall that is all glass): drawn whole, the opening over them
  let filled = 0;

  // The units: the file's own lengthUnit, in millimetres; a file without a known one is read as metres, and said so.
  const lengthUnit = root.attrs.lengthUnit ?? "";
  let mm = Object.hasOwn(MM_PER_UNIT, lengthUnit) ? MM_PER_UNIT[lengthUnit] : undefined;
  if (mm === undefined) {
    mm = 1000;
    warnings.push(lengthUnit ? `lengthUnit "${lengthUnit}" is not a gbXML length unit: read as metres` : "no lengthUnit: read as metres");
  }
  const version = root.attrs.version;
  warnings.push(version ? `gbXML ${version}` : "gbXML with no version attribute (an older file: read by its tags)");
  warnings.push(`lengths in ${lengthUnit || "metres"} (${mm} mm each)`);

  const campus = every(root, "Campus")[0];
  const campusName = campus ? textOf(kid(campus, "Name")) : "";
  const location = every(root, "Location")[0];
  if (location) {
    const lat = textOf(kid(location, "Latitude"));
    const lon = textOf(kid(location, "Longitude"));
    const place = textOf(kid(location, "Name")) || textOf(kid(location, "ZipcodeOrPostalCode"));
    const elevation = textOf(kid(location, "Elevation"));
    const parts = [place, lat && `latitude ${lat}`, lon && `longitude ${lon}`, elevation && `elevation ${elevation}`].filter(Boolean);
    if (parts.length) warnings.push(`location: ${parts.join(", ")} (the file's own numbers; the model is not placed on the map)`);
  }

  const lk: Lookup = { constructions: new Map(), layers: new Map(), materials: new Map(), windowTypes: new Map(), spaces: new Map() };
  for (const [key, list] of [
    ["constructions", every(root, "Construction")],
    ["layers", every(root, "Layer")],
    ["materials", every(root, "Material")],
    ["windowTypes", every(root, "WindowType")],
    ["spaces", every(root, "Space")],
  ] as const) {
    for (const el of list) if (el.attrs.id !== undefined && !lk[key].has(el.attrs.id)) lk[key].set(el.attrs.id, el);
  }
  const spaceName = (id: string | undefined): string | undefined => {
    if (id === undefined) return undefined;
    const s = lk.spaces.get(id);
    return s ? nameOf(s, id) : undefined;
  };

  const buildingList = every(root, "Building").map((b) => {
    const type = b.attrs.buildingType ?? "";
    const area = textOf(kid(b, "Area"));
    return `${nameOf(b, "Building")}${type ? ` (${type})` : ""}${area ? `, Area ${area}` : ""}`;
  });
  const buildings = buildingList.length;
  const storeys = every(root, "BuildingStorey").length;
  const undrawn = UNDRAWN.map((k) => [k, every(root, k).length] as const).filter(([, n]) => n > 0).map(([k, n]) => `${n.toLocaleString("en")} ${k}`);

  const parts: MeshPart[] = [];
  const kindCounts: Record<string, number> = Object.create(null);
  let openingCount = 0;
  const surfaces = every(root, "Surface");

  for (const s of surfaces) {
    const type = s.attrs.surfaceType ?? "Surface";
    const id = s.attrs.id;
    const first = kid(s, "AdjacentSpaceId")?.attrs.spaceIdRef;
    const group = (first !== undefined ? spaceName(first) ?? first : undefined) ?? (type === "Shade" ? "Shading" : "Building");
    const name = nameOf(s, type);
    kindCounts[type] = (kindCounts[type] ?? 0) + 1;

    // the outline: its planar polygon, or its rectangle when it has none
    const rg = kid(s, "RectangularGeometry");
    const frame = frameOf(rg);
    const outer = planarOf(s) ?? (frame ? cleanRing(cornersOf(frame, 0, 0, frame.width, frame.height)) : null);

    // its openings: each a hole in the surface, and a part of its own
    const holes: V3[][] = [];
    const openingParts: MeshPart[] = [];
    for (const o of kids(s, "Opening")) {
      openingCount++;
      let ring = planarOf(o);
      if (!ring && frame) {
        // an opening's rectangle is in its surface's own axes, from the surface's lower-left corner
        const oRg = kid(o, "RectangularGeometry");
        const ro = frameOf(oRg);
        const lc = kids(kid(oRg, "CartesianPoint"), "Coordinate").map(numberOf);
        if (ro && lc[0] !== undefined && lc[1] !== undefined) ring = cleanRing(cornersOf(frame, lc[0], lc[1], ro.width, ro.height));
      }
      if (!ring) {
        skip("opening with no planar geometry");
        continue;
      }
      const oType = o.attrs.openingType ?? "Opening";
      const oTri = triangulate(ring, []);
      if (oTri.faces.length === 0) {
        skip("degenerate opening");
        continue;
      }
      // an Air opening is an air path between spaces, not a gap: it is a part of its own and cuts nothing (it often
      // lies over the whole of its surface, which would leave the surface with no face)
      if (oType !== "Air") holes.push(ring);
      const oSets: PropertySets = {};
      const oWin = o.attrs.windowTypeIdRef;
      const wt = oWin !== undefined ? lk.windowTypes.get(oWin) : undefined;
      oSets["gbXML Opening"] = [prop("id", "text", o.attrs.id ?? ""), prop("openingType", "text", oType), prop("Surface", "text", name), prop("Area", "area", areaOfFaces(oTri.faces) * mm * mm), ...numProp(kid(o, "U-value"), "U-value", "number"), ...numProp(kid(o, "SolarHeatGainCoeff"), "Solar heat gain coefficient", "number")];
      if (wt) {
        oSets["gbXML Window Type"] = [prop("Name", "text", nameOf(wt, oWin ?? "")), prop("id", "text", oWin ?? ""), ...numProp(kid(wt, "U-value"), "U-value", "number"), ...numProp(kid(wt, "SolarHeatGainCoeff"), "Solar heat gain coefficient", "number"), ...numProp(kid(wt, "Transmittance"), "Transmittance", "number"), prop("Glazing layers", "integer", kids(wt, "Glaze").length)];
      }
      openingParts.push({ name: nameOf(o, oType), ...flatFaces(oTri.faces), group, tag: oType, extras: { ifc: { psets: oSets } } });
    }

    // the surface itself, with the holes its openings make; its openings are parts whether or not it has an outline
    if (!outer) {
      skip("surface with no geometry");
    } else {
      let tri = triangulate(outer, holes);
      if (tri.dropped) skip("opening not inside its surface", tri.dropped);
      if (tri.faces.length === 0 && holes.length) {
        // the holes swallow the surface (an opening as big as its surface): the surface is drawn whole
        tri = triangulate(outer, []);
        filled++;
      }
      if (tri.faces.length === 0) {
        skip("degenerate polygon");
      } else {
        const sets: PropertySets = {};
        const cId = s.attrs.constructionIdRef;
        const c = cId !== undefined ? lk.constructions.get(cId) : undefined;
        sets["gbXML Surface"] = [
          prop("id", "text", id ?? ""),
          prop("surfaceType", "text", type),
          prop("Space", "text", first !== undefined ? spaceName(first) ?? first : ""),
          prop("Construction", "text", c ? nameOf(c, cId ?? "") : cId ?? ""),
          ...(rg ? [prop("Tilt", "angle", numberOf(kid(rg, "Tilt")) ?? 90), prop("Azimuth", "angle", numberOf(kid(rg, "Azimuth")) ?? 0)] : []),
          prop("Area", "area", areaOfFaces(tri.faces) * mm * mm),
        ];
        if (s.attrs.exposedToSun !== undefined) sets["gbXML Surface"].push(prop("Exposed to sun", "boolean", s.attrs.exposedToSun === "true"));
        Object.assign(sets, constructionSets(cId, lk, mm));
        parts.push({ name, ...flatFaces(tri.faces), group, tag: type, extras: { ifc: { psets: sets } } });
      }
    }
    parts.push(...openingParts);
  }

  // A file with no Surface elements: its spaces' shells are the surfaces (the older AnalyticalShell's ShellSurface, or a ClosedShell).
  if (surfaces.length === 0) {
    let shells = 0;
    for (const space of lk.spaces.values()) {
      const sname = nameOf(space, "Space");
      const shellSurfaces = every(space, "ShellSurface");
      const loops: { loop: XmlNode; tag: string }[] = [];
      if (shellSurfaces.length) {
        for (const ss of shellSurfaces) for (const loop of kids(ss, "PolyLoop")) loops.push({ loop, tag: ss.attrs.surfaceType ?? "ShellSurface" });
      } else {
        for (const shell of every(space, "ClosedShell")) for (const loop of kids(shell, "PolyLoop")) loops.push({ loop, tag: "ShellSurface" });
      }
      // a space with no shell either: its own PlanarGeometry is its floor outline
      if (!loops.length) for (const loop of kids(kid(space, "PlanarGeometry"), "PolyLoop")) loops.push({ loop, tag: "SpaceFloor" });
      for (const { loop, tag } of loops) {
        const ring = loopOf(loop);
        const clean = ring ? cleanRing(ring) : null;
        if (!clean) {
          skip("degenerate polygon");
          continue;
        }
        const t = triangulate(clean, []);
        if (!t.faces.length) {
          skip("degenerate polygon");
          continue;
        }
        shells++;
        kindCounts[tag] = (kindCounts[tag] ?? 0) + 1;
        parts.push({ name: `${sname} ${tag}`, ...flatFaces(t.faces), group: sname, tag, extras: { ifc: { psets: { "gbXML Surface": [prop("surfaceType", "text", tag), prop("Space", "text", sname), prop("Area", "area", areaOfFaces(t.faces) * mm * mm)] } } } });
      }
    }
    if (shells) warnings.push(`no Surface elements: ${shells} polygon(s) read from the spaces' shells or floor outlines`);
    if (every(root, "ShellOpening").length) skip("shell opening with no surface to cut", every(root, "ShellOpening").length);
  }

  const byType = Object.entries(kindCounts).map(([k, n]) => `${n.toLocaleString("en")} ${k}`);
  warnings.push(`read: ${surfaces.length.toLocaleString("en")} Surface element(s), ${openingCount.toLocaleString("en")} Opening(s); by type: ${byType.join(", ") || "none"}`);
  warnings.push(`${buildings} building(s), ${storeys} storey(s), ${lk.spaces.size} space(s)${buildingList.length ? `: ${buildingList.join("; ")}` : ""}`);
  if (undrawn.length) warnings.push(`not drawn: ${undrawn.join(", ")}`);
  if (filled) warnings.push(`${filled.toLocaleString("en")} surface(s) filled by their openings: each drawn whole, its opening a part over it`);
  const nFaces = parts.reduce((n, p) => n + faceCount(p), 0);
  warnings.push(`${nFaces.toLocaleString("en")} triangle(s) in ${parts.length} part(s)`);

  const out: MeshFile = { parts, skipped, frame: { mm, yUp: false }, warnings };
  if (campusName) out.title = campusName;
  return out;
}
