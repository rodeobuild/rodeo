// CityGML (.gml, and .xml whose root is CityModel), the OGC 3D city model format, versions 1.0, 2.0 and 3.0,
// the reading side, no DOM. parseCityGml reads a CityModel into a MeshModel in metres (in feet when the CRS
// names feet). Each city object's boundary surfaces become one part per surface kind, tagged with the kind
// (WallSurface, RoofSurface, GroundSurface, ClosureSurface ...); its windows and doors are a part each; any
// geometry with no surface kind (an LOD1 solid, a footprint) is classed by its normal, up as a roof, down as
// a ground, else a wall, for buildings, and by its class for everything else (vegetation, water, relief,
// furniture, roads). A polygon with holes is triangulated in its own plane. A member that refers to a
// polygon by xlink:href resolves it by gml:id, and an OrientableSurface with orientation "-" is flipped. An
// X3DMaterial's diffuseColor colours the polygons, or surfaces, its targets name. Positions in a geographic
// CRS (degrees, latitude then longitude) are converted to metres about the file's first position, an
// equirectangular approximation that the warnings say. ImplicitGeometry is placed by its matrix and reference
// point, its template's polygons flattened into parts. A polygon with a window or door in it has that opening cut
// out as a hole, so the window and its wall share no area. CityJSON is a different encoding, read by @rodeo.build/cityjson.

import earcut from "earcut";
import { treeTop, type MeshModel, type MeshLine, type MeshPart, faceCount, FacesBuilder } from "@rodeo.build/format";
import { parseXml, type XmlNode } from "@rodeo.build/codecs";

type Rgb = { r: number; g: number; b: number };
type Vertex = number[];

/** A polygon's rings in model coordinates (metres, or feet), its closing points dropped. */
export interface Ring {
  outer: Vertex[];
  holes: Vertex[][];
}

/** The classes of objects whose geometry with no surface kind is classed by its normal: a building's, bridge's or tunnel's parts. */
export const BUILDING_LIKE = new Set(["Building", "BuildingPart", "BuildingInstallation", "IntBuildingInstallation", "Room", "BuildingFurniture", "Bridge", "BridgePart", "BridgeInstallation", "BridgeConstructionElement", "Tunnel", "TunnelPart", "TunnelInstallation", "HollowSpace"]);

/** Every city class: an object is one of these, and a nested one is its own object within its parent's group. */
const CITY_CLASSES = new Set([
  ...BUILDING_LIKE,
  "BridgeRoom",
  "TransportationComplex",
  "Road",
  "Railway",
  "Track",
  "Square",
  "TrafficArea",
  "AuxiliaryTrafficArea",
  "SolitaryVegetationObject",
  "PlantCover",
  "VegetationObject",
  "WaterBody",
  "LandUse",
  "CityFurniture",
  "GenericCityObject",
  "ReliefFeature",
]);

/** The boundary surfaces a city object's solid is made of: each is one part's tag. */
const SURFACE_KINDS = new Set(["WallSurface", "RoofSurface", "GroundSurface", "ClosureSurface", "OuterCeilingSurface", "OuterFloorSurface", "InteriorWallSurface", "FloorSurface", "CeilingSurface", "WaterSurface", "WaterGroundSurface", "WaterClosureSurface"]);
const OPENINGS = new Set(["Window", "Door"]);
const POLYGONS = new Set(["Polygon", "Triangle"]);

/** Default colours by tag (0..1), used when the file's appearance gives none. */
export const COLOUR: Readonly<Record<string, Rgb>> = Object.assign(Object.create(null), {
  RoofSurface: { r: 0.6, g: 0.3, b: 0.22 },
  WallSurface: { r: 0.85, g: 0.85, b: 0.85 },
  GroundSurface: { r: 0.35, g: 0.35, b: 0.35 },
  ClosureSurface: { r: 0.7, g: 0.7, b: 0.7 },
  OuterCeilingSurface: { r: 0.8, g: 0.8, b: 0.8 },
  OuterFloorSurface: { r: 0.8, g: 0.8, b: 0.8 },
  Window: { r: 0.6, g: 0.8, b: 0.95 },
  Door: { r: 0.45, g: 0.3, b: 0.15 },
  SolitaryVegetationObject: { r: 0.3, g: 0.6, b: 0.25 },
  PlantCover: { r: 0.3, g: 0.6, b: 0.25 },
  VegetationObject: { r: 0.3, g: 0.6, b: 0.25 },
  WaterBody: { r: 0.2, g: 0.45, b: 0.75 },
  WaterSurface: { r: 0.2, g: 0.45, b: 0.75 },
  ReliefFeature: { r: 0.55, g: 0.5, b: 0.4 },
});

const EARTH_RADIUS = 6378137;

/** The element's name without its namespace prefix ("gml:posList" is "posList"). */
function local(name: string): string {
  const colon = name.indexOf(":");
  return colon < 0 ? name : name.slice(colon + 1);
}

function kidsNamed(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((c) => local(c.name) === name) : [];
}

function kid(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return kidsNamed(node, name)[0];
}

/** Every element at or under `node` (document order, `node` included) with this name. */
function every(node: XmlNode, name: string): XmlNode[] {
  const out: XmlNode[] = [];
  const todo: XmlNode[] = [node];
  for (let next = todo.pop(); next; next = todo.pop()) {
    if (local(next.name) === name) out.push(next);
    for (let i = next.children.length - 1; i >= 0; i--) todo.push(next.children[i]);
  }
  return out;
}

/** The numbers in a text, in order; a token that is not a number is left out. */
function numbersOf(text: string): number[] {
  const out: number[] = [];
  for (const s of text.split(/\s+/)) {
    if (s === "") continue;
    const v = Number(s);
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

const idOf = (el: XmlNode): string | undefined => el.attrs["gml:id"] ?? el.attrs.id;

/** The version the root names in its CityGML namespace (http://www.opengis.net/citygml/2.0 and so on). */
function versionOf(root: XmlNode): string {
  for (const [key, value] of Object.entries(root.attrs)) {
    if (!key.startsWith("xmlns")) continue;
    const m = /^https?:\/\/www\.opengis\.net\/citygml\/(1\.0|2\.0|3\.0)\/?$/.exec(value);
    if (m) return m[1];
  }
  return "unknown";
}

/** The class of a surface by its normal (z up): a roof faces up, a ground down, anything else is a wall. */
export function classByNormal(nz: number): string {
  if (nz > 0.5) return "RoofSurface";
  if (nz < -0.5) return "GroundSurface";
  return "WallSurface";
}

/**
 * Newell's normal of a ring, not normalised. Probe-only: citygml.wasm's op 2 gives the same values, but per call it is
 * slower (2.2 µs against 0.06 µs for a 12-point ring: the crossing costs more than the sum), so it is not routed.
 */
export function newell(ring: Vertex[]): [number, number, number] {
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

const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: number[]): number[] => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/**
 * A polygon's outer ring and holes as triangles, each face flat x, y, z corners. The triangles are wound as
 * the outer ring's normal says (flipped when `flip`), and triangulated in the ring's own plane by earcut.
 * Probe-only: citygml.wasm's op 1 gives the same triangles, but is slower per ring (5.6 µs against 3.9 µs for a 12-point
 * ring with a hole) and on 5,000 made-up rings (59 ms against 45 ms), so it is not routed.
 */
export function triangulate(ring: Ring, flip: boolean): number[][] {
  const n = unit(newell(ring.outer));
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return [];
  const helper = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(n, helper));
  const v = cross(n, u);
  const all: Vertex[] = [];
  const flat: number[] = [];
  const holeAt: number[] = [];
  const rings = [ring.outer, ...ring.holes];
  rings.forEach((r, i) => {
    if (i > 0) holeAt.push(all.length);
    for (const p of r) {
      all.push(p);
      flat.push(dot(p, u), dot(p, v));
    }
  });
  const tris = earcut(flat, holeAt.length ? holeAt : null, 2);
  const out: number[][] = [];
  for (let t = 0; t + 2 < tris.length; t += 3) {
    const a = all[tris[t]];
    let b = all[tris[t + 1]];
    let c = all[tris[t + 2]];
    const area = dot(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]), n);
    if (Math.abs(area) < 1e-12) continue;
    if (area < 0) [b, c] = [c, b];
    if (flip) [b, c] = [c, b];
    out.push([...a, ...b, ...c]);
  }
  return out;
}

/** The pos and posList elements at or under `el`, in document order. */
function positionElements(el: XmlNode): XmlNode[] {
  const out: XmlNode[] = [];
  const todo: XmlNode[] = [el];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const k = local(next.name);
    if (k === "pos" || k === "posList") out.push(next);
    for (let i = next.children.length - 1; i >= 0; i--) todo.push(next.children[i]);
  }
  return out;
}

/** The positions of a ring, in order, converted by `conv`; a closing point repeating the first is dropped. */
function positionsOf(el: XmlNode, conv: (raw: number[]) => Vertex): Vertex[] {
  const out: Vertex[] = [];
  for (const p of positionElements(el)) {
    const d = Number(p.attrs.srsDimension);
    const dim = Number.isFinite(d) && Number.isInteger(d) && d >= 1 ? d : 3;
    const n = numbersOf(p.text);
    for (let i = 0; i + dim - 1 < n.length; i += dim) out.push(conv(n.slice(i, i + dim)));
  }
  return out;
}

/** A ring's points with repeats (the closing point, and two in a row) taken out; null when fewer than three are left. */
export function cleanRing(pts: Vertex[]): Vertex[] | null {
  const out: Vertex[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1] || last[2] !== p[2]) out.push(p);
  }
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1] && out[0][2] === out[out.length - 1][2]) out.pop();
  return out.length >= 3 ? out : null;
}

/** A polygon's exterior ring and its interior rings (holes), in model coordinates; null when it has no usable exterior. */
function ringOf(poly: XmlNode, conv: (raw: number[]) => Vertex): Ring | null {
  const ext = kid(poly, "exterior");
  if (!ext) return null;
  const outer = cleanRing(positionsOf(ext, conv));
  if (!outer) return null;
  const holes: Vertex[][] = [];
  for (const h of kidsNamed(poly, "interior")) {
    const hole = cleanRing(positionsOf(h, conv));
    if (hole) holes.push(hole);
  }
  return { outer, holes };
}

/** The name a city object gives itself (gml:name), else its gml:id, else its class. */
function nameOf(node: XmlNode, cls: string): string {
  const name = kid(node, "name")?.text.trim();
  return name || idOf(node) || cls;
}

/** A tree point's or line's coordinates in model units, from a position or a line list. */
function linePoints(el: XmlNode, conv: (raw: number[]) => Vertex): number[] | null {
  const pts = positionsOf(el, conv);
  if (pts.length < 2) return null;
  return pts.flat();
}

interface Bucket {
  name: string;
  group: string;
  tag: string;
  color?: Rgb;
  /** the object's attributes, as an Object Info set */
  extras?: unknown;
  /** the triangles, built flat as they are added */
  faces: FacesBuilder;
}

/** One Object Info property, as the importer reads a part's sets. */
interface Prop {
  name: string;
  kind: "text" | "number" | "boolean";
  value: string | number | boolean;
}

/** The state a file's objects are read into, shared by every object. */
interface Ctx {
  ids: Map<string, XmlNode>;
  colourOf: Map<string, Rgb>;
  buckets: Map<string, Bucket>;
  points: { at: number[]; tag?: string }[];
  lines: MeshLine[];
  used: Set<XmlNode>;
  skipped: Record<string, number>;
  counts: Record<string, number>;
  /** the coordinates converter for real geometry (CRS aware) */
  conv: (raw: number[]) => Vertex;
  /** whether the file's coordinates are degrees, which implicit geometry cannot be placed in */
  geographic: boolean;
  textures: number;
  implicit: number;
  /** openings cut out of their walls (each a hole in the wall polygon it lies in) */
  cut: number;
  /** each object's attributes as an Object Info set, by group and name */
  extrasOf: Map<string, unknown>;
}

const skip = (ctx: Ctx, kind: string, n = 1): void => {
  ctx.skipped[kind] = (ctx.skipped[kind] ?? 0) + n;
};

/**
 * The hole an opening makes in a polygon's plane: the opening's outer ring projected onto the polygon's plane, when
 * the opening lies in the polygon's face (within a quarter of the face's shorter side off its plane: a window set
 * into a wall, not one off it) and inside its outer ring. Null when it does not lie in the face.
 */
function holeOn(outer: Vertex[], cut: Vertex[]): Vertex[] | null {
  const n = unit(newell(outer));
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return null;
  const helper = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(n, helper));
  const v = cross(n, u);
  const o = outer[0];
  const poly2 = outer.map((p) => [dot(p, u), dot(p, v)]);
  let size = 0;
  for (const p of outer) for (const c of p) size = Math.max(size, Math.abs(c));
  const tol = size * 1e-9 + 1e-9;
  const ext = (k: number): number => poly2.reduce((m, q) => Math.max(m, q[k]), -Infinity) - poly2.reduce((m, q) => Math.min(m, q[k]), Infinity);
  const depthTol = 0.25 * Math.min(ext(0), ext(1));
  for (const p of cut) if (Math.abs(dot(n, [p[0] - o[0], p[1] - o[1], p[2] - o[2]])) > depthTol) return null;
  const projected = cut.map((p) => {
    const d = dot(n, [p[0] - o[0], p[1] - o[1], p[2] - o[2]]);
    return [p[0] - d * n[0], p[1] - d * n[1], p[2] - d * n[2]];
  });
  const inside = (x: number, y: number): boolean => {
    let inn = false;
    for (let i = 0, j = poly2.length - 1; i < poly2.length; j = i++) {
      const [xi, yi] = poly2[i];
      const [xj, yj] = poly2[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inn = !inn;
    }
    if (inn) return true;
    for (let i = 0, j = poly2.length - 1; i < poly2.length; j = i++) {
      const [xi, yi] = poly2[i];
      const [xj, yj] = poly2[j];
      const dx = xj - xi;
      const dy = yj - yi;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / len2)) : 0;
      if (Math.hypot(x - (xi + t * dx), y - (yi + t * dy)) <= tol) return true;
    }
    return false;
  };
  return projected.every((p) => inside(dot(p, u), dot(p, v))) ? projected : null;
}

/** The outer rings of the windows and doors under a boundary surface (their polygons, through any opening wrapper). */
function openingRings(ctx: Ctx, node: XmlNode): Vertex[][] {
  const out: Vertex[][] = [];
  const visit = (n: XmlNode): void => {
    for (const c of n.children) {
      const k = local(c.name);
      if (CITY_CLASSES.has(k) || SURFACE_KINDS.has(k)) continue;
      if (OPENINGS.has(k)) {
        polygonsUnder(ctx, c, false, false, (poly) => {
          const r = ringOf(poly, ctx.conv);
          if (r) out.push(r.outer);
        });
        continue;
      }
      visit(c);
    }
  };
  visit(node);
  return out;
}

/** Adds a polygon's faces to the bucket for its group, name, tag and colour. Openings lying in it are cut out as holes. */
function emitPolygon(ctx: Ctx, poly: XmlNode, flip: boolean, tag: string | null, surface: string | undefined, top: string, own: string, cls: string, conv: (raw: number[]) => Vertex, cutters: Vertex[][] = []): void {
  if (ctx.used.has(poly)) return;
  ctx.used.add(poly);
  const ring = ringOf(poly, conv);
  if (!ring) {
    skip(ctx, "polygon with no exterior");
    return;
  }
  // an opening modelled as a box gives its back face too (the same hole again) and its sides (no area once laid on
  // the wall): each hole is taken once, and only with an area, as earcut takes neither overlapping nor empty holes
  const area = (r: Vertex[]): number => Math.hypot(...newell(r)) / 2;
  const middle = (r: Vertex[]): number[] => [0, 1, 2].map((k) => r.reduce((s, p) => s + p[k], 0) / r.length);
  const wall = area(ring.outer);
  const taken: { a: number; m: number[] }[] = [];
  for (const cut of cutters) {
    const hole = holeOn(ring.outer, cut);
    if (!hole) continue;
    const a = area(hole);
    if (a <= wall * 1e-6) continue;
    const m = middle(hole);
    const near = Math.sqrt(a) * 0.01;
    if (taken.some((t) => Math.abs(t.a - a) <= a * 0.01 && Math.hypot(t.m[0] - m[0], t.m[1] - m[1], t.m[2] - m[2]) <= near)) continue;
    taken.push({ a, m });
    ring.holes.push(hole);
    ctx.cut++;
  }
  const faces = triangulate(ring, flip);
  if (faces.length === 0) {
    skip(ctx, "degenerate polygon");
    return;
  }
  let kind = tag ?? cls;
  if (tag === null) {
    const n = unit(newell(ring.outer));
    kind = classByNormal(flip ? -n[2] : n[2]);
  }
  const id = idOf(poly);
  const color = (id !== undefined ? ctx.colourOf.get(id) : undefined) ?? (surface !== undefined ? ctx.colourOf.get(surface) : undefined) ?? COLOUR[kind];
  const key = `${top}\u0001${own}\u0001${kind}\u0001${color ? `${color.r},${color.g},${color.b}` : ""}`;
  const extras = ctx.extrasOf.get(`${top}\u0001${own}`);
  const bucket = ctx.buckets.get(key) ?? { name: `${own} ${kind}`, group: top, tag: kind, ...(color ? { color } : {}), ...(extras !== undefined ? { extras } : {}), faces: new FacesBuilder() };
  for (const f of faces) bucket.faces.add(f);
  ctx.buckets.set(key, bucket);
}

/**
 * Calls `visit` with each polygon under `node`, following xlink:href references (resolved by gml:id) and
 * flipping under an OrientableSurface with orientation "-". With `skipOpenings`, a window's or door's
 * polygons are left out (they are their own parts).
 */
function polygonsUnder(ctx: Ctx, node: XmlNode, flip: boolean, skipOpenings: boolean, visit: (poly: XmlNode, flip: boolean) => void, depth = 0): void {
  if (depth > 40) return;
  for (const c of node.children) {
    const k = local(c.name);
    if (CITY_CLASSES.has(k) || (skipOpenings && (k === "opening" || OPENINGS.has(k)))) continue;
    const f = k === "OrientableSurface" && c.attrs.orientation === "-" ? !flip : flip;
    const href = c.attrs["xlink:href"] ?? c.attrs.href;
    const target = href !== undefined ? ctx.ids.get(href.replace(/^#/, "")) : undefined;
    if (href !== undefined && !target) {
      skip(ctx, "reference to a polygon not in the file");
      continue;
    }
    const at = target ?? c;
    if (POLYGONS.has(local(at.name))) visit(at, f);
    else polygonsUnder(ctx, at, f, skipOpenings, visit, depth + 1);
  }
}

/** Pass two: the polygons, points and lines of an object not taken as a surface, opening or implicit geometry. */
function leftoverUnder(ctx: Ctx, node: XmlNode, flip: boolean, depth: number, visit: (poly: XmlNode, flip: boolean) => void, onPoint: (pos: XmlNode) => void, onLine: (el: XmlNode) => void): void {
  if (depth > 40) return;
  for (const c of node.children) {
    const k = local(c.name);
    if (CITY_CLASSES.has(k) || k === "ImplicitGeometry") continue;
    const f = k === "OrientableSurface" && c.attrs.orientation === "-" ? !flip : flip;
    const href = c.attrs["xlink:href"] ?? c.attrs.href;
    const target = href !== undefined ? ctx.ids.get(href.replace(/^#/, "")) : undefined;
    const at = target ?? c;
    const atName = local(at.name);
    if (POLYGONS.has(atName)) visit(at, f);
    else if (atName === "Point") onPoint(at);
    else if (atName === "LineString") onLine(at);
    else leftoverUnder(ctx, at, f, depth + 1, visit, onPoint, onLine);
  }
}

/** Elements that hold geometry or other objects, never an attribute: a child holding one of these is passed over. */
const NOT_ATTRIBUTES = new Set([
  ...CITY_CLASSES,
  ...SURFACE_KINDS,
  ...OPENINGS,
  ...POLYGONS,
  "LinearRing", "Ring", "posList", "pos", "coordinates", "Envelope", "Point", "LineString", "Curve", "Surface", "Solid", "Shell",
  "MultiSurface", "MultiCurve", "MultiPoint", "MultiSolid", "CompositeSurface", "CompositeSolid", "CompositeCurve",
  "TriangulatedSurface", "TIN", "OrientableSurface", "ImplicitGeometry", "appearance", "appearanceMember", "Appearance",
]);
/** Code-list values (a building's class, function and usage) stay text even when they look like numbers. */
const CODES = new Set(["class", "function", "usage", "roofType"]);
/** Generic attribute elements, CityGML 1 and 2 (lower case, the name an attribute) and 3 (upper case, the name a child), to the kind they hold. */
const GENERIC: Readonly<Record<string, Prop["kind"]>> = Object.assign(Object.create(null), {
  stringAttribute: "text", intAttribute: "number", doubleAttribute: "number", dateAttribute: "text", uriAttribute: "text", measureAttribute: "number",
  StringAttribute: "text", IntAttribute: "number", DoubleAttribute: "number", DateAttribute: "text", UriAttribute: "text", MeasureAttribute: "number", CodeAttribute: "text",
});
const MAX_ATTRIBUTES = 200;

/** Whether an element holds geometry, an object or an appearance anywhere inside it. */
function holdsGeometry(node: XmlNode): boolean {
  for (const c of node.children) {
    const k = local(c.name);
    if (NOT_ATTRIBUTES.has(k) || k.startsWith("lod") || holdsGeometry(c)) return true;
  }
  return false;
}

/** A unit for a property name: "m" from uom="m", "#m", "urn:adv:uom:m" or "urn:ogc:def:uom:UCUM::m"; none when the element gives none. */
function uomOf(el: XmlNode | undefined): string {
  const u = el?.attrs.uom?.trim().split(/[#:]/).filter(Boolean).pop();
  return u ? ` (${u})` : "";
}

/**
 * A city object's own attributes, as Object Info properties: its plain values (class, function, usage, measuredHeight,
 * yearOfConstruction, storeysAboveGround, description, creationDate…), its generic attributes (CityGML 1/2
 * gen:stringAttribute name="…" and generic attribute sets; CityGML 3 core:genericAttribute around a gen:StringAttribute
 * with a name and value) and any other structured value (an xAL address, an external reference, an ADE's records) as
 * its leaves, each named by the value and the leaf. Its name, geometry, appearance and nested objects are not attributes. A name met twice
 * keeps both values, joined with "; ".
 */
function attributesOf(node: XmlNode): Prop[] {
  const out: Prop[] = [];
  const at = new Map<string, number>();
  const add = (name: string, kind: Prop["kind"], raw: string): void => {
    const text = raw.trim();
    if (!text || out.length >= MAX_ATTRIBUTES) return;
    let value: string | number | boolean = text;
    if (kind === "number" && /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(text)) value = Number(text);
    else if (kind === "boolean" && /^(true|false|1|0)$/i.test(text)) value = /^(true|1)$/i.test(text);
    else kind = "text";
    const seen = at.get(name);
    if (seen !== undefined) {
      const prev = out[seen];
      out[seen] = { name, kind: "text", value: `${prev.value}; ${text}` };
      return;
    }
    at.set(name, out.length);
    out.push({ name, kind, value });
  };
  /** A plain value's kind from its text: a number (not a code or a zero-led number) or text. */
  const plainKind = (k: string, el: XmlNode): Prop["kind"] => {
    if (CODES.has(k) || el.attrs.codeSpace !== undefined) return "text";
    const t = el.text.trim();
    if (/^(true|false)$/.test(t)) return "boolean";
    return /^0\d/.test(t) ? "text" : "number";
  };
  const generic = (el: XmlNode, prefix: string): void => {
    const k = local(el.name);
    const kind = GENERIC[k];
    if (kind) {
      const name = el.attrs.name ?? kid(el, "name")?.text.trim();
      const v = kid(el, "value");
      if (name && v) add(`${prefix}${name}${uomOf(v)}`, kind, v.text);
      return;
    }
    if (k === "genericAttributeSet" || k === "GenericAttributeSet") {
      const set = el.attrs.name ?? kid(el, "name")?.text.trim() ?? "set";
      for (const c of el.children) {
        const ck = local(c.name);
        if (ck === "name") continue;
        if (ck === "genericAttribute" || ck === "value") for (const g of c.children) generic(g, `${prefix}${set}.`);
        else generic(c, `${prefix}${set}.`);
      }
    }
  };
  /** A structured value's leaves, each named by the value and the leaf (address.PostalCodeNumber), wrappers left out; text unless measured. */
  const leaves = (el: XmlNode, prefix: string): void => {
    if (!el.children.length) {
      const uom = uomOf(el);
      add(`${prefix}.${local(el.name)}${uom}`, uom ? "number" : "text", el.text);
      return;
    }
    for (const c of el.children) leaves(c, prefix);
  };
  for (const c of node.children) {
    const k = local(c.name);
    if (k === "name" || k.startsWith("lod") || NOT_ATTRIBUTES.has(k)) continue;
    if (GENERIC[k] || k === "genericAttributeSet") {
      generic(c, "");
      continue;
    }
    if (k === "genericAttribute") {
      for (const g of c.children) generic(g, "");
      continue;
    }
    if (!c.children.length) {
      add(`${k}${uomOf(c)}`, plainKind(k, c), c.text);
      continue;
    }
    if (!holdsGeometry(c)) leaves(c, k);
  }
  return out;
}

/** Reads one city object (and, within it, its nested objects) into the context's buckets. */
function processObject(ctx: Ctx, node: XmlNode, group: string | undefined): void {
  const cls = local(node.name);
  const own = nameOf(node, cls);
  const top = group ?? own;
  ctx.counts[cls] = (ctx.counts[cls] ?? 0) + 1;
  const buildingLike = BUILDING_LIKE.has(cls);
  const ownKey = `${top}\u0001${own}`;
  if (!ctx.extrasOf.has(ownKey)) {
    const props = attributesOf(node);
    if (props.length) ctx.extrasOf.set(ownKey, { ifc: { psets: { "CityGML attributes": props } } });
  }

  // Pass one: boundary surfaces (each a tag of its own), windows and doors (their own parts), implicit geometry.
  const pass1 = (n: XmlNode): void => {
    for (const c of n.children) {
      const k = local(c.name);
      if (CITY_CLASSES.has(k)) continue;
      if (SURFACE_KINDS.has(k)) {
        const surface = idOf(c);
        const cutters = openingRings(ctx, c);
        polygonsUnder(ctx, c, false, true, (poly, f) => emitPolygon(ctx, poly, f, k, surface, top, own, cls, ctx.conv, cutters));
        windows(c);
        continue;
      }
      if (OPENINGS.has(k)) {
        const surface = idOf(c);
        polygonsUnder(ctx, c, false, false, (poly, f) => emitPolygon(ctx, poly, f, k, surface, top, own, cls, ctx.conv));
        continue;
      }
      if (k === "ImplicitGeometry") {
        implicit(ctx, c, top, own, cls);
        continue;
      }
      pass1(c);
    }
  };
  const windows = (n: XmlNode): void => {
    for (const c of n.children) {
      const k = local(c.name);
      if (CITY_CLASSES.has(k) || SURFACE_KINDS.has(k)) continue;
      if (OPENINGS.has(k)) {
        polygonsUnder(ctx, c, false, false, (poly, f) => emitPolygon(ctx, poly, f, k, idOf(c), top, own, cls, ctx.conv));
        continue;
      }
      windows(c);
    }
  };
  pass1(node);

  // Pass two: whatever is left (an LOD1 solid, a footprint, a point, a line), classed by its normal for a building and by its class otherwise.
  const tagFor: string | null = buildingLike ? null : cls;
  leftoverUnder(
    ctx,
    node,
    false,
    0,
    (poly, f) => emitPolygon(ctx, poly, f, tagFor, undefined, top, own, cls, ctx.conv),
    (pos) => {
      const at = positionsOf(pos, ctx.conv)[0];
      if (at) ctx.points.push({ at, tag: cls });
    },
    (el) => {
      const pts = linePoints(el, ctx.conv);
      if (pts) ctx.lines.push({ points: pts, closed: false, tag: cls });
    },
  );

  // Nested objects (a building's parts, a road's traffic areas) are objects of their own, in this group.
  const nested = (n: XmlNode): XmlNode[] => {
    const out: XmlNode[] = [];
    for (const c of n.children) {
      if (CITY_CLASSES.has(local(c.name))) out.push(c);
      else out.push(...nested(c));
    }
    return out;
  };
  for (const child of nested(node)) processObject(ctx, child, top);
}

/**
 * ImplicitGeometry: its template (relativeGMLGeometry) placed by transformationMatrix (row-major 4x4) and
 * referencePoint, the template's polygons flattened into parts. A library object (not inline) is counted.
 */
function implicit(ctx: Ctx, el: XmlNode, top: string, own: string, cls: string): void {
  ctx.implicit++;
  if (ctx.geographic) {
    skip(ctx, "implicit geometry in degrees");
    return;
  }
  const rel = kid(el, "relativeGMLGeometry");
  if (!rel) {
    skip(ctx, "implicit geometry from a library object");
    return;
  }
  const m = numbersOf(kid(el, "transformationMatrix")?.text ?? "");
  const matrix = m.length === 16 ? m : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const refEl = kid(el, "referencePoint");
  const ref = (refEl ? positionsOf(refEl, (raw) => raw)[0] : undefined) ?? [0, 0, 0];
  const place = (raw: number[]): Vertex => {
    const x = raw[0] ?? 0;
    const y = raw[1] ?? 0;
    const z = raw[2] ?? 0;
    return [
      matrix[0] * x + matrix[1] * y + matrix[2] * z + matrix[3] + ref[0],
      matrix[4] * x + matrix[5] * y + matrix[6] * z + matrix[7] + ref[1],
      matrix[8] * x + matrix[9] * y + matrix[10] * z + matrix[11] + ref[2],
    ];
  };
  polygonsUnder(ctx, rel, false, false, (poly, f) => emitPolygon(ctx, poly, f, cls, undefined, top, own, cls, place));
}

/**
 * Reads a CityGML file (versions 1.0, 2.0 and 3.0) into a MeshModel: parts for the city objects' surfaces, the
 * tree's points and lines, the file's units and CRS in the warnings. Throws an Error for CityJSON, for a file
 * whose root is not CityModel.
 */
export function parseCityGml(text: string): MeshModel {
  if (/^\s*\{/.test(text)) throw new Error("this is a CityJSON file (JSON), not CityGML: it is read by the CityJSON reader (parseCityJson)");
  const root = parseXml(text);
  if (local(root.name) !== "CityModel") throw new Error("it isn't a CityGML file: its root element is not CityModel");
  const version = versionOf(root);
  const warnings: string[] = [version === "unknown" ? "CityGML (no version in the namespace)" : `CityGML ${version}`];

  // Every element once: the gml:id map for href references, the first CRS name and the first position.
  const all: XmlNode[] = [];
  const todo: XmlNode[] = [root];
  for (let next = todo.pop(); next; next = todo.pop()) {
    all.push(next);
    for (let i = next.children.length - 1; i >= 0; i--) todo.push(next.children[i]);
  }
  const ids = new Map<string, XmlNode>();
  let srs: string | undefined;
  let srsDim: string | undefined;
  for (const el of all) {
    const id = idOf(el);
    if (id !== undefined && !ids.has(id)) ids.set(id, el);
    if (srs === undefined && el.attrs.srsName !== undefined) srs = el.attrs.srsName;
    if (srsDim === undefined && local(el.name) === "Envelope" && el.attrs.srsDimension !== undefined) srsDim = el.attrs.srsDimension;
  }
  let firstPos: number[] | null = null;
  for (const el of all) {
    if (local(el.name) !== "pos" && local(el.name) !== "posList") continue;
    const n = numbersOf(el.text);
    if (n.length >= 2) {
      firstPos = n;
      break;
    }
  }

  // The CRS: a geographic one (EPSG 4000 to 4999, or 6697 and 4979) is in degrees; one that names feet is in feet.
  const crs = srs ?? "";
  const epsg = /EPSG[:/](?:[\d.]*[:/])?(\d{4,5})/i.exec(crs)?.[1];
  const code = epsg !== undefined ? Number(epsg) : undefined;
  const geographic = code !== undefined && ((code >= 4000 && code < 5000) || code === 6697 || code === 4979);
  const feet = /\bft\b|\bfeet\b|\bfoot\b|ftus/i.test(crs);
  const lat0 = firstPos && geographic ? firstPos[0] : 0;
  const lon0 = firstPos && geographic ? firstPos[1] : 0;
  const rad = Math.PI / 180;
  const conv = (raw: number[]): Vertex => {
    if (!geographic) return [raw[0] ?? 0, raw[1] ?? 0, raw[2] ?? 0];
    const lat = raw[0] ?? 0;
    const lon = raw[1] ?? 0;
    return [EARTH_RADIUS * (lon - lon0) * rad * Math.cos(lat0 * rad), EARTH_RADIUS * (lat - lat0) * rad, raw[2] ?? 0];
  };
  const mm = feet ? 304.8 : 1000;
  if (!crs) warnings.push("no srsName: coordinates read as metres, projected");
  else if (geographic) warnings.push(`CRS ${crs} is geographic (degrees): converted to metres about the first position, an equirectangular approximation good to a few kilometres`);
  else if (feet) warnings.push(`CRS ${crs} is in feet: kept in feet (1 foot = 304.8 mm)`);
  else warnings.push(`CRS ${crs}: read as easting then northing, in metres`);
  if (srsDim === "2") warnings.push("the envelope has 2D positions: heights read as 0 where the positions have only two numbers");

  // Colours: an X3DMaterial's diffuseColor colours the polygons or surfaces its targets name (the first one for a target).
  const colourOf = new Map<string, Rgb>();
  for (const sdm of every(root, "surfaceDataMember")) {
    const mat = every(sdm, "X3DMaterial")[0];
    const rgb = numbersOf(kid(mat, "diffuseColor")?.text ?? "");
    if (!mat || rgb.length < 3) continue;
    const color = { r: rgb[0], g: rgb[1], b: rgb[2] };
    for (const t of every(sdm, "target")) {
      const uri = t.attrs.uri?.replace(/^#/, "");
      if (uri !== undefined && !colourOf.has(uri)) colourOf.set(uri, color);
    }
  }

  const ctx: Ctx = {
    ids,
    colourOf,
    buckets: new Map(),
    points: [],
    lines: [],
    used: new Set(),
    skipped: Object.create(null),
    counts: Object.create(null),
    conv,
    geographic,
    textures: 0,
    implicit: 0,
    cut: 0,
    extrasOf: new Map(),
  };
  ctx.textures = every(root, "ParameterizedTexture").length + every(root, "GeoreferencedTexture").length;
  if (ctx.textures) skip(ctx, "texture", ctx.textures);

  // The city objects: each member of a cityObjectMember, whatever its class (an application's own class, such
  // as an ADE's, is read by its geometry), with its nested objects. A city object group holds no geometry.
  for (const member of every(root, "cityObjectMember")) {
    for (const c of member.children) {
      if (local(c.name) !== "CityObjectGroup") processObject(ctx, c, undefined);
    }
  }

  const objects = Object.entries(ctx.counts);
  if (objects.length) warnings.push(`read: ${objects.map(([k, n]) => `${n.toLocaleString("en")} ${k}`).join(", ")}`);
  else warnings.push("the file holds no city objects Rodeo reads");
  if (ctx.implicit) warnings.push(`${ctx.implicit} implicit geometr${ctx.implicit === 1 ? "y" : "ies"} read`);
  if (ctx.textures) warnings.push(`${ctx.textures} texture(s) not read: the surfaces take their colour from the appearance's diffuse colour`);
  if (ctx.cut) warnings.push(`${ctx.cut} opening(s) cut out of their walls: a window or door and its wall share no area`);

  // The parts, grouped by the object that holds them (the top-level one for a nested part).
  const parts: MeshPart[] = [...ctx.buckets.values()].map((b) => ({ name: b.name, ...b.faces.done(), tag: b.tag, group: b.group, ...(b.color ? { color: b.color } : {}), ...(b.extras !== undefined ? { extras: b.extras } : {}) }));
  const nFaces = parts.reduce((n, p) => n + faceCount(p), 0);
  warnings.push(`${nFaces.toLocaleString("en")} triangle(s) in ${parts.length} part(s)`);

  // Where the model lies: the lower-left corner in metres, and the offset that would bring it to the origin.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const see = (x: number, y: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const p of parts) for (let i = 0; i + 2 < p.xyz.length; i += 3) see(p.xyz[i], p.xyz[i + 1]);
  for (const l of ctx.lines) for (let i = 0; i + 2 < l.points.length; i += 3) see(l.points[i], l.points[i + 1]);
  for (const p of ctx.points) see(p.at[0], p.at[1]);
  if (minX !== Infinity) {
    const m = mm / 1000;
    const unitName = feet ? "feet" : "metres";
    const lowE = minX * m;
    const lowN = minY * m;
    warnings.push(
      `extent ${((maxX - minX) * m).toLocaleString("en", { maximumFractionDigits: 1 })} m east by ${((maxY - minY) * m).toLocaleString("en", { maximumFractionDigits: 1 })} m north; lower-left corner at E ${lowE.toLocaleString("en", { maximumFractionDigits: 3 })} m, N ${lowN.toLocaleString("en", { maximumFractionDigits: 3 })} m`,
    );
    if (Math.abs(lowE) >= 10000 || Math.abs(lowN) >= 10000) {
      warnings.push(
        `city coordinates are large: the file's own origin is far from zero (in ${unitName}). The reader keeps them; the import moves the model's middle to the origin (nearOrigin in mesh.ts). The lower-left corner alone would shift by E ${(-lowE).toLocaleString("en", { maximumFractionDigits: 3 })} m and N ${(-lowN).toLocaleString("en", { maximumFractionDigits: 3 })} m`,
      );
    }
  }

  const out: MeshModel = { parts: [], skipped: { ...ctx.skipped }, frame: { mm, yUp: false }, warnings };
  if (ctx.lines.length || ctx.points.length) {
    const top = treeTop(parts, []);
    out.tree = { symbols: [], top: { ...top, ...(ctx.lines.length ? { lines: ctx.lines } : {}), ...(ctx.points.length ? { points: ctx.points } : {}) } };
  } else {
    out.parts = parts;
  }
  return out;
}
