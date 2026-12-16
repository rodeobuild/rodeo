// LandXML (.xml, the survey and road-design exchange format, versions 1.0, 1.1, 1.2 and 2.0), the reading
// side, no DOM. parseLandXml reads a file into a MeshFile: each TIN surface's points and faces become one
// part (a grid surface's quads become two triangles each; an invisible face is left out and counted); its
// Breakline and Boundary lines, and the CgPoints, come back in the tree as lines and points; alignments
// (lines, curves and spirals) and parcels and plan features become 2D shapes in millimetres. An alignment's
// design profile (ProfAlign with its PVIs and vertical curves, and ProfSurf) is drawn as 3D lines along the
// alignment's own path, on a group named after it; pipe networks are drawn as points at the structures and
// lines between them. Surveys, applications, projects and features are read into the warnings as text and
// their counts logged. A LandXML point's text is "northing easting elevation", so x is the second number and
// y the first: the model is z up with the north along y. Parts, lines and points stay in the file's own units
// (frame.mm says the size of one); the warnings say where the model's lower-left corner lies when the
// survey's coordinates are large, and nothing is moved.
//
// Tangent-form curves (a PI with a radius and directions, no Start, Center or End) are placed by their PI and
// tangent lengths. Spirals are clothoids integrated from their Start, heading at the PI, and their radii; a
// spiral whose computed end misses the file's End is drawn as its chords. A tangent curve's PI is read in the
// schema's order (northing, easting), or with the first number as x when the alignment's pieces only meet their
// stations that way, which the reader tests against each piece's staStart and length.

import type { NewShape } from "@rodeo.build/vwx/types";
import type { MeshFile, MeshTreeGroup } from "@rodeo.build/vwx/meshFile";
import type { MeshLine, MeshPart } from "@rodeo.build/format";
import { parseXml, type XmlNode } from "@rodeo.build/codecs";
import { FacesBuilder } from "@rodeo.build/format";

type Shapes = NonNullable<MeshFile["shapes"]>;

/** A point in the file's units: x east, y north, z up. */
interface Pt3 {
  x: number;
  y: number;
  z: number;
}

/** One alignment, parcel or plan feature segment: its geometry as the file gives it, resolved where it can be. */
interface Seg {
  kind: "Line" | "Curve" | "Spiral";
  start: Pt3 | null;
  end: Pt3 | null;
  center: Pt3 | null;
  pi: Pt3 | null;
  cw: boolean;
  /** the file's staStart and length for the piece, when it gives them (a chain's stations test its joins) */
  sta: number | null;
  len: number | null;
  /** a spiral's points: its clothoid when that meets the file's End, else its Start, PI and End as chords */
  spiral: "clothoid" | "chord" | null;
  path: Pt3[] | null;
  /** how far its Start lies from the end of the piece before it (0 when they meet, or there is none) */
  gap: number;
}

/** An arc in the file's units: its centre, radius, start angle and sweep in degrees (counter-clockwise, positive). */
interface Arc {
  cx: number;
  cy: number;
  radius: number;
  startAngle: number;
  sweepAngle: number;
}

/** A profile vertex: a PVI (len 0) or a vertical curve's PVI with its length, station and elevation in the file's units. */
interface Vertex {
  sta: number;
  elev: number;
  len: number;
}

const SUPPORTED = new Set(["1.0", "1.1", "1.2", "2.0"]);
/** The millimetres in one linear unit the file's Metric element may name. */
const METRIC_MM: Readonly<Record<string, number>> = { meter: 1000, millimeter: 1, centimeter: 10, kilometer: 1_000_000 };
/** The millimetres in one linear unit the file's Imperial element may name (a US survey foot is 1200/3937 m). */
const IMPERIAL_MM: Readonly<Record<string, number>> = { foot: 304.8, "international foot": 304.8, USSurveyFoot: 1_200_000 / 3937, inch: 25.4 };
/** How far, in the file's units, two pieces of a chain count as meeting (the file's numbers are rounded). */
const MEET = 0.01;
/** How far a computed clothoid's end may miss the file's End before the spiral is drawn as chords. */
const SPIRAL_MEET = 0.05;
/** The spacing, in the file's units, of the points a spiral or an alignment's path is sampled at. */
const STEP = 0.5;
/** The most points one clothoid or arc is sampled at: a longer one is drawn as chords or a coarser path, not a huge array. */
const MAX_SAMPLES = 10_000_000;

/** The element's name without its namespace prefix ("gml:posList" is "posList"). */
function local(name: string): string {
  const colon = name.indexOf(":");
  return colon < 0 ? name : name.slice(colon + 1);
}

/** The child elements of `node` with this name, namespace prefix ignored. */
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

/** A point's text, "northing easting elevation" as LandXML writes it (a missing elevation is 0). */
function pointOfText(text: string): Pt3 | null {
  const n = numbersOf(text);
  if (n.length < 2) return null;
  return { x: n[1], y: n[0], z: n[2] ?? 0 };
}

/** A number attribute: INF (or INFINITY) is Infinity; null when it is absent or not a number. */
function numberAttr(v: string | undefined): number | null {
  if (v === undefined || v.trim() === "") return null;
  if (/^\s*(\+?inf|infinity)\s*$/i.test(v)) return Infinity;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const mod360 = (v: number): number => ((v % 360) + 360) % 360;
const angleOf = (p: Pt3, c: Pt3): number => (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;
const dist = (a: Pt3, b: Pt3): number => Math.hypot(a.x - b.x, a.y - b.y);

/** The unit vector of an azimuth in degrees (clockwise from north, as LandXML's dir and dirStart attributes give it): x east, y north. */
function unitOf(az: number): { x: number; y: number } {
  const r = (az * Math.PI) / 180;
  return { x: Math.sin(r), y: Math.cos(r) };
}

function isTrue(v: string | undefined): boolean {
  return v === "true" || v === "1";
}

/**
 * The version a file names: its LandXML namespace (LandXML-1.2 and so on), else its version attribute.
 * A namespace with a version Rodeo does not read is refused by the caller.
 */
function versionOf(root: XmlNode): string {
  const ns = /LandXML-(\d+\.\d+)/.exec(root.attrs.xmlns ?? "");
  return ns?.[1] ?? root.attrs.version ?? "1.0";
}

/** The file's linear unit in millimetres, and its name; metres (with a warning) when the file names one Rodeo does not know. */
function unitsOf(root: XmlNode, warnings: string[]): { mm: number; label: string } {
  const units = every(root, "Units")[0];
  if (!units) {
    warnings.push("the file has no Units: metres assumed");
    return { mm: 1000, label: "metre" };
  }
  const metric = kid(units, "Metric");
  const imperial = kid(units, "Imperial");
  const el = metric ?? imperial;
  const table = metric ? METRIC_MM : IMPERIAL_MM;
  const label = el?.attrs.linearUnit ?? (metric ? "meter" : "foot");
  const mm = Object.hasOwn(table, label) ? table[label] : undefined;
  if (mm === undefined) {
    warnings.push(`linear unit "${label}" is not one Rodeo knows: metres assumed`);
    return { mm: 1000, label: "metre" };
  }
  return { mm, label };
}

/** The coordinate system the file names, as a warning (LandXML 1.1 on names it; 1.0 may name none). */
function coordinateSystemWarning(root: XmlNode, warnings: string[]): void {
  const cs = every(root, "CoordinateSystem")[0];
  if (!cs) {
    warnings.push("the file names no coordinate system");
    return;
  }
  const epsg = cs.attrs.epsgCode ? ` (EPSG:${cs.attrs.epsgCode})` : "";
  warnings.push(`coordinate system ${cs.attrs.name ?? "unnamed"}${epsg}, read as the file gives it`);
}

/** The first thing a segment's Start, End or Center element gives: its text's point, or the point it refers to by pntRef. */
function pointIn(el: XmlNode | undefined, byId: Map<string, Pt3>, byName: Map<string, Pt3>): Pt3 | null {
  if (!el) return null;
  const at = pointOfText(el.text);
  if (at) return at;
  const ref = el.attrs.pntRef;
  if (ref === undefined) return null;
  return byId.get(ref) ?? byName.get(ref) ?? null;
}

/** A PI's point: the schema's northing easting order, or with the first number as x (see the header). */
function piIn(el: XmlNode | undefined, byId: Map<string, Pt3>, byName: Map<string, Pt3>, piFirst: boolean): Pt3 | null {
  if (!piFirst) return pointIn(el, byId, byName);
  if (!el) return null;
  const n = numbersOf(el.text);
  if (n.length < 2) return pointIn(el, byId, byName);
  return { x: n[0], y: n[1], z: n[2] ?? 0 };
}

/** A tangent-form curve's start, end and centre, from its PI, radius and directions (or its length for the deflection). Null when it lacks them. */
function tangentCurve(
  pi: Pt3,
  radius: number,
  cw: boolean,
  dirStart: number | null,
  dirEnd: number | null,
  length: number | null,
): { start: Pt3; end: Pt3; center: Pt3 } | null {
  // the deflection in degrees: from the arc length when the file gives one, else from the two directions
  let delta: number | null = null;
  if (length !== null) delta = (length / radius) * (180 / Math.PI);
  else if (dirStart !== null && dirEnd !== null) delta = cw ? mod360(dirEnd - dirStart) : mod360(dirStart - dirEnd);
  if (delta === null || !(delta > 0 && delta < 180)) return null;
  let ds = dirStart;
  let de = dirEnd;
  if (ds === null) {
    if (de === null) return null;
    ds = cw ? de - delta : de + delta;
  }
  if (de === null) de = cw ? ds + delta : ds - delta;
  const t = radius * Math.tan((delta * Math.PI) / 360);
  const uS = unitOf(ds);
  const uE = unitOf(de);
  const start = { x: pi.x - t * uS.x, y: pi.y - t * uS.y, z: pi.z };
  const end = { x: pi.x + t * uE.x, y: pi.y + t * uE.y, z: pi.z };
  // the centre lies on the right of travel for a clockwise curve and on the left for a counter-clockwise one
  const n = cw ? { x: uS.y, y: -uS.x } : { x: -uS.y, y: uS.x };
  const center = { x: start.x + radius * n.x, y: start.y + radius * n.y, z: pi.z };
  return { start, end, center };
}

/**
 * A clothoid from `start` heading `head` (radians, counter-clockwise from east), `length` long, its curvature going
 * linearly from `kS` to `kE` (1 over the radius; negative for a clockwise curve), sampled every STEP.
 */
function clothoidPath(start: Pt3, head: number, length: number, kS: number, kE: number): Pt3[] {
  const n = Math.max(2, Math.ceil(length / STEP));
  const h = length / n;
  const out: Pt3[] = [{ ...start }];
  let x = start.x;
  let y = start.y;
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * h;
    const a = head + kS * s + ((kE - kS) * s * s) / (2 * length);
    x += h * Math.cos(a);
    y += h * Math.sin(a);
    out.push({ x, y, z: start.z });
  }
  return out;
}

/**
 * A CoordGeom's segments in order, with the PI's order it was read in. A segment with no Start takes the previous
 * segment's End, as a chain of lines and curves does in the file; a tangent curve takes its Start and End from its PI.
 */
function segmentsOf(cg: XmlNode, byId: Map<string, Pt3>, byName: Map<string, Pt3>, piFirst: boolean): Seg[] {
  const out: Seg[] = [];
  let prev: Pt3 | null = null;
  for (const el of cg.children) {
    const kind = local(el.name);
    if (kind !== "Line" && kind !== "Curve" && kind !== "Spiral") continue;
    const cw = el.attrs.rot === "cw";
    const radius = numberAttr(el.attrs.radius);
    const length = numberAttr(el.attrs.length);
    const givenStart = pointIn(kid(el, "Start"), byId, byName);
    const givenEnd = pointIn(kid(el, "End"), byId, byName);
    const givenCenter = pointIn(kid(el, "Center"), byId, byName);
    const pi = piIn(kid(el, "PI"), byId, byName, piFirst);
    let start: Pt3 | null = givenStart ?? prev;
    let end: Pt3 | null = givenEnd;
    let center: Pt3 | null = givenCenter;
    let spiral: Seg["spiral"] = null;
    let path: Pt3[] | null = null;
    if (kind === "Line") {
      const dir = numberAttr(el.attrs.dir);
      if (start && !end && dir !== null && length !== null) {
        const u = unitOf(dir);
        end = { x: start.x + length * u.x, y: start.y + length * u.y, z: start.z };
      }
    } else if (kind === "Curve") {
      if (pi && radius !== null && radius > 0 && (givenStart === null || givenEnd === null || givenCenter === null)) {
        const tan = tangentCurve(pi, radius, cw, numberAttr(el.attrs.dirStart), numberAttr(el.attrs.dirEnd), length);
        if (tan) {
          if (givenStart === null) start = tan.start;
          if (givenEnd === null) end = tan.end;
          if (givenCenter === null) center = tan.center;
        }
      }
    } else if (start && pi) {
      // a spiral's heading at its Start is the direction of its PI (its tangent runs through the PI); its curvature
      // runs from 1 over radiusStart to 1 over radiusEnd, clockwise curves negative
      const rs = numberAttr(el.attrs.radiusStart) ?? Infinity;
      const re = numberAttr(el.attrs.radiusEnd) ?? Infinity;
      const sign = cw ? -1 : 1;
      const kS = rs === Infinity ? 0 : sign / rs;
      const kE = re === Infinity ? 0 : sign / re;
      const head = Math.atan2(pi.y - start.y, pi.x - start.x);
      const total = length ?? null;
      if (total !== null && total > 0 && Math.ceil(total / STEP) <= MAX_SAMPLES) {
        const pts = clothoidPath(start, head, total, kS, kE);
        const last = pts[pts.length - 1];
        if (!givenEnd || dist(last, givenEnd) <= SPIRAL_MEET) {
          path = pts;
          spiral = "clothoid";
        }
      }
      if (!path && end) {
        path = [start, pi, end];
        spiral = "chord";
      }
    }
    const gap = start && prev ? dist(start, prev) : 0;
    out.push({
      kind,
      start,
      end,
      center,
      pi,
      cw,
      sta: numberAttr(el.attrs.staStart),
      len: length,
      spiral,
      path,
      gap,
    });
    prev = end ?? prev;
  }
  return out;
}

/** The PI order (first number as x or not) under which a CoordGeom's pieces meet their stations best; the schema's order unless the other one fits clearly better. */
function piOrderOf(cg: XmlNode, byId: Map<string, Pt3>, byName: Map<string, Pt3>): boolean {
  const score = (piFirst: boolean): number => {
    const segs = segmentsOf(cg, byId, byName, piFirst);
    let err = 0;
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1];
      const b = segs[i];
      if (!a.end || !b.start || a.sta === null || a.len === null || b.sta === null) continue;
      err += Math.abs(dist(a.end, b.start) - (b.sta - (a.sta + a.len)));
    }
    return err;
  };
  const schema = score(false);
  const swapped = score(true);
  return schema > MEET * 10 && swapped + MEET < schema;
}

/** A segment list's path: its points in order (lines, arcs sampled finely, spirals' clothoids) and the distance along it to each point. */
function pathOf(segs: Seg[]): { pts: Pt3[]; cum: number[] } {
  const pts: Pt3[] = [];
  for (const seg of segs) {
    let piece: Pt3[] | null = null;
    if (seg.kind === "Line") piece = seg.start && seg.end ? [seg.start, seg.end] : null;
    else if (seg.kind === "Spiral") piece = seg.path;
    else {
      const arc = arcOf(seg);
      if (arc) piece = arcPoints(arc, Math.min(MAX_SAMPLES, Math.max(2, Math.ceil((arc.radius * Math.abs(arc.sweepAngle) * Math.PI) / 180 / STEP) + 1)));
    }
    if (!piece) continue;
    for (const p of piece) {
      const last = pts[pts.length - 1];
      if (!last || dist(p, last) > 0) pts.push(p);
    }
  }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, cum };
}

/** The point a distance along a path lies at (clamped to its ends). */
function pointAt(path: { pts: Pt3[]; cum: number[] }, d: number): Pt3 {
  const { pts, cum } = path;
  const total = cum[cum.length - 1];
  if (d <= 0) return pts[0];
  if (d >= total) return pts[pts.length - 1];
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const span = cum[hi] - cum[lo];
  const f = span > 0 ? (d - cum[lo]) / span : 0;
  return { x: pts[lo].x + f * (pts[hi].x - pts[lo].x), y: pts[lo].y + f * (pts[hi].y - pts[lo].y), z: pts[lo].z };
}

/**
 * The elevation at a station on a profile: the grade lines between its vertices, and inside a vertical curve (its
 * length centred on its PVI) the parabola through its two grades. A circular vertical curve is drawn as a parabola
 * of the same length.
 */
function elevAt(v: Vertex[], g: number[], sta: number): number {
  for (let i = 0; i < v.length; i++) {
    const L = v[i].len;
    if (L <= 0 || sta < v[i].sta - L / 2 || sta > v[i].sta + L / 2) continue;
    const g1 = i > 0 ? g[i - 1] : g[i];
    const g2 = i < v.length - 1 ? g[i] : g[i - 1];
    const x = sta - v[i].sta;
    return v[i].elev + g1 * x + ((g2 - g1) * (x + L / 2) * (x + L / 2)) / (2 * L);
  }
  if (v.length === 1) return v[0].elev;
  if (sta <= v[0].sta) return v[0].elev + g[0] * (sta - v[0].sta);
  if (sta >= v[v.length - 1].sta) return v[v.length - 1].elev + g[v.length - 2] * (sta - v[v.length - 1].sta);
  let j = 0;
  while (j < v.length - 2 && v[j + 1].sta <= sta) j++;
  return v[j].elev + g[j] * (sta - v[j].sta);
}

/** A ProfAlign's vertices in station order (a vertex out of order is dropped and counted by the caller). */
function verticesOf(pa: XmlNode): { vertices: Vertex[]; dropped: number; circular: number } {
  const vertices: Vertex[] = [];
  let dropped = 0;
  let circular = 0;
  for (const el of pa.children) {
    const kind = local(el.name);
    if (kind !== "PVI" && kind !== "ParaCurve" && kind !== "CircCurve") continue;
    const n = numbersOf(el.text);
    if (n.length < 2) continue;
    if (kind === "CircCurve") circular++;
    const len = kind === "PVI" ? 0 : (numberAttr(el.attrs.length) ?? 0);
    const last = vertices[vertices.length - 1];
    if (last && n[0] <= last.sta) {
      dropped++;
      continue;
    }
    vertices.push({ sta: n[0], elev: n[1], len });
  }
  return { vertices, dropped, circular };
}

/** A LandXML line list (Breakline or Boundary): its PntList3D (north, east, elevation triples) or PntList2D, as flat x, y, z. */
function linePointsOf(el: XmlNode): number[] | null {
  const three = kid(el, "PntList3D");
  const list = three ?? kid(el, "PntList2D");
  if (!list) return null;
  const n = numbersOf(list.text);
  const step = three ? 3 : 2;
  const out: number[] = [];
  for (let i = 0; i + step - 1 < n.length; i += step) out.push(n[i + 1], n[i], three ? n[i + 2] : 0);
  return out.length >= 6 ? out : null;
}

/** Whether a flat x, y, z line returns to its first point (a boundary's outline). */
function closedLine(pts: number[]): boolean {
  const last = pts.length - 3;
  return pts.length >= 12 && pts[0] === pts[last] && pts[1] === pts[last + 1] && pts[2] === pts[last + 2];
}

function arcOf(seg: Seg): Arc | null {
  const { start, end, center } = seg;
  if (!start || !end || !center) return null;
  const radius = Math.hypot(start.x - center.x, start.y - center.y);
  if (!(radius > 0)) return null;
  const a0 = angleOf(start, center);
  const a1 = angleOf(end, center);
  let sweep = seg.cw ? mod360(a0 - a1) : mod360(a1 - a0);
  const startAngle = mod360(seg.cw ? a1 : a0);
  if (sweep === 0) sweep = 360;
  return { cx: center.x, cy: center.y, radius, startAngle, sweepAngle: sweep };
}

/** Points along an arc, `n` of them including both ends. */
function arcPoints(arc: Arc, n: number): Pt3[] {
  const out: Pt3[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((arc.startAngle + (arc.sweepAngle * i) / (n - 1)) * Math.PI) / 180;
    out.push({ x: arc.cx + arc.radius * Math.cos(a), y: arc.cy + arc.radius * Math.sin(a), z: 0 });
  }
  return out;
}

/** The points a segment runs through, for a parcel's outline: its ends, or sampled along a curve (a spiral's points). */
function outlineOf(seg: Seg): Pt3[] | null {
  if (seg.kind === "Spiral") return seg.path;
  if (seg.kind === "Line") return seg.start && seg.end ? [seg.start, seg.end] : null;
  const arc = arcOf(seg);
  if (!arc) return null;
  return arcPoints(arc, Math.max(2, Math.ceil(Math.abs(arc.sweepAngle) / 5) + 1));
}

/**
 * Reads a LandXML file (any version Rodeo reads) into a MeshFile in the file's units: parts for the TIN and grid
 * surfaces, the tree's lines and points (breaklines, boundaries, profiles, pipes), and 2D shapes in millimetres for
 * alignments, parcels and plan features.
 * Throws an Error for a file whose root is not LandXML or whose version is not one of 1.0, 1.1, 1.2 and 2.0.
 */
export function parseLandXml(text: string): MeshFile {
  const root = parseXml(text);
  if (local(root.name) !== "LandXML") throw new Error("it isn't a LandXML file: its root element is not LandXML");
  const version = versionOf(root);
  if (!SUPPORTED.has(version)) throw new Error(`LandXML version ${version} is not one Rodeo reads (1.0, 1.1, 1.2 and 2.0)`);

  const warnings: string[] = [`LandXML ${version}`];
  const skipped = new Map<string, number>();
  const skip = (kind: string, n = 1): void => {
    skipped.set(kind, (skipped.get(kind) ?? 0) + n);
  };
  const { mm: k, label } = unitsOf(root, warnings);
  warnings.push(`linear unit ${label} (1 unit = ${k} mm)`);
  coordinateSystemWarning(root, warnings);

  // Points named anywhere in the file: P ids (in Pnts) and CgPoint oIDs by id, CgPoint names by name.
  const byId = new Map<string, Pt3>();
  const byName = new Map<string, Pt3>();
  for (const p of every(root, "P")) {
    const pt = pointOfText(p.text);
    const id = p.attrs.id;
    if (pt && id !== undefined && !byId.has(id)) byId.set(id, pt);
  }

  const parts: MeshPart[] = [];
  const lines: MeshLine[] = [];
  const points: { at: number[]; tag?: string }[] = [];
  const shapes: Shapes = [];
  // profile lines, each alignment's on its own group
  const profileLines = new Map<string, MeshLine[]>();

  // Survey points: each CgPoint is a tree point, tagged with its code (the class it comes in).
  for (const c of every(root, "CgPoint")) {
    const pt = pointOfText(c.text);
    if (!pt) {
      skip("survey point with no coordinates");
      continue;
    }
    if (c.attrs.oID !== undefined && !byId.has(c.attrs.oID)) byId.set(c.attrs.oID, pt);
    if (c.attrs.name !== undefined && !byName.has(c.attrs.name)) byName.set(c.attrs.name, pt);
    points.push({ at: [pt.x, pt.y, pt.z], tag: c.attrs.code ?? "CgPoint" });
  }

  // TIN and grid surfaces: one part each, its Breaklines and Boundaries as lines.
  every(root, "Surface").forEach((surf, index) => {
    const name = surf.attrs.name ?? `Surface ${index + 1}`;
    // Breaklines and boundaries are read from the whole surface: some files hold them beside the Definition.
    for (const b of every(surf, "Breakline")) {
      const pts = linePointsOf(b);
      if (pts) lines.push({ points: pts, closed: false, tag: "Breakline" });
    }
    for (const b of every(surf, "Boundary")) {
      const pts = linePointsOf(b);
      if (pts) lines.push({ points: pts, closed: closedLine(pts), tag: "Boundary" });
    }
    const def = kid(surf, "Definition");
    if (!def) {
      warnings.push(`surface ${name} has no definition`);
      return;
    }
    // a TIN's faces are three points, a grid's four (its quads, split into two triangles each)
    const surfType = (def.attrs.surfType ?? "TIN").toUpperCase();
    if (surfType !== "TIN" && surfType !== "GRID") {
      skip(`${def.attrs.surfType} surface`);
      return;
    }
    const corners = surfType === "GRID" ? 4 : 3;
    const own = new Map<string, Pt3>();
    for (const p of every(def, "P")) {
      const pt = pointOfText(p.text);
      if (pt && p.attrs.id !== undefined) own.set(p.attrs.id, pt);
    }
    const faces = new FacesBuilder();
    for (const f of every(def, "F")) {
      if (isTrue(f.attrs.i)) {
        skip("invisible face");
        continue;
      }
      const ids = f.text.trim().split(/\s+/);
      if (ids.length !== corners) {
        skip(corners === 4 ? "face that is not a quad" : "face that is not a triangle");
        continue;
      }
      const pts = ids.map((id) => own.get(id));
      if (pts.some((c) => c === undefined)) {
        skip("face with an unknown point");
        continue;
      }
      // a triangle, or a quad as its two triangles (0 1 2, then 0 2 3), each corner written straight into the faces
      const put = (c: Pt3 | undefined): void => {
        if (c) faces.corner(c.x, c.y, c.z);
      };
      faces.face();
      put(pts[0]);
      put(pts[1]);
      put(pts[2]);
      if (corners !== 3) {
        put(pts[0]);
        put(pts[2]);
        put(pts[3]);
      }
    }
    if (faces.faces) parts.push({ name, ...faces.done(), tag: "Surface" });
    else warnings.push(`surface ${name} has no faces`);
  });

  // Alignments: lines and arcs as shapes, spirals as clothoids (or chords), and their design profile as 3D lines.
  let clothoids = 0;
  let chordSpirals = 0;
  let joins = 0;
  let worstJoin = 0;
  let swappedPis = 0;
  let profiles = 0;
  let circular = 0;
  let groundProfiles = 0;
  let profileDropped = 0;
  const toMm = (p: { x: number; y: number }): { x: number; y: number } => ({ x: p.x * k, y: p.y * k });
  const drawSegments = (segs: Seg[], group: string, tag: string): void => {
    for (const seg of segs) {
      if (seg.kind === "Line") {
        if (seg.start && seg.end) shapes.push({ shape: { kind: "line", a: toMm(seg.start), b: toMm(seg.end) }, group, tag });
        else skip("line with no coordinates");
      } else if (seg.kind === "Curve") {
        const arc = arcOf(seg);
        if (arc) {
          const shape: NewShape = { kind: "arc", center: toMm({ x: arc.cx, y: arc.cy }), radius: arc.radius * k, startAngle: arc.startAngle, sweepAngle: arc.sweepAngle };
          shapes.push({ shape, group, tag });
        } else skip("curve with no Start, Center or End");
      } else {
        const pts = outlineOf(seg);
        if (pts) {
          shapes.push({ shape: { kind: "polyline", points: pts.map(toMm), closed: false }, group, tag });
          if (seg.spiral === "clothoid") clothoids++;
          else chordSpirals++;
        } else skip("spiral with no Start, PI or End");
      }
    }
  };

  for (const al of every(root, "Alignment")) {
    const name = al.attrs.name ?? "Alignment";
    const segs: Seg[] = [];
    for (const cg of kidsNamed(al, "CoordGeom")) {
      const piFirst = piOrderOf(cg, byId, byName);
      if (piFirst) swappedPis++;
      const own = segmentsOf(cg, byId, byName, piFirst);
      for (const s of own) {
        if (s.gap > MEET) {
          joins++;
          worstJoin = Math.max(worstJoin, s.gap);
        }
      }
      for (const s of own) segs.push(s);
      drawSegments(own, name, "Alignment");
    }
    // the profiles, along this alignment's path from its staStart
    const sta0 = numberAttr(al.attrs.staStart) ?? 0;
    const path = pathOf(segs);
    const total = path.cum[path.cum.length - 1] ?? 0;
    if (!path.pts.length || total <= 0) continue;
    const onGroup = (ls: MeshLine[]): void => {
      const held = profileLines.get(name);
      if (held) for (const l of ls) held.push(l);
      else profileLines.set(name, ls);
    };
    for (const pr of every(al, "Profile")) {
      for (const pa of kidsNamed(pr, "ProfAlign")) {
        const { vertices, dropped, circular: circ } = verticesOf(pa);
        profileDropped += dropped;
        circular += circ;
        if (vertices.length < 2) continue;
        const g: number[] = [];
        for (let i = 0; i + 1 < vertices.length; i++) g.push((vertices[i + 1].elev - vertices[i].elev) / (vertices[i + 1].sta - vertices[i].sta));
        const from = Math.max(vertices[0].sta, sta0);
        const to = Math.min(vertices[vertices.length - 1].sta, sta0 + total);
        if (to <= from) continue;
        // a sample every metre (at least), with the ends of each vertical curve in it
        const step = Math.max((to - from) / 3000, 1000 / k);
        const stations: number[] = [];
        for (let s = from; s <= to; ) {
          stations.push(s);
          const next = s + step;
          if (next === s) break;
          s = next;
        }
        for (const v of vertices) {
          if (v.len > 0) for (const s of [v.sta - v.len / 2, v.sta + v.len / 2]) if (s > from && s < to) stations.push(s);
        }
        stations.sort((a, b) => a - b);
        const flat: number[] = [];
        for (const s of stations) {
          const p = pointAt(path, s - sta0);
          flat.push(p.x, p.y, elevAt(vertices, g, s));
        }
        if (flat.length >= 6) onGroup([{ points: flat, closed: false, tag: "Profile" }]);
        profiles++;
      }
      for (const ps of kidsNamed(pr, "ProfSurf")) {
        const n = numbersOf(kid(ps, "PntList2D")?.text ?? "");
        const flat: number[] = [];
        for (let i = 0; i + 1 < n.length; i += 2) {
          const s = n[i];
          if (s < sta0 || s > sta0 + total) continue;
          const p = pointAt(path, s - sta0);
          flat.push(p.x, p.y, n[i + 1]);
        }
        if (flat.length >= 6) {
          onGroup([{ points: flat, closed: false, tag: "ProfSurf" }]);
          groundProfiles++;
        }
      }
    }
  }
  if (clothoids) warnings.push(`${clothoids} spiral(s) drawn as clothoids, integrated from their Start and PI and their radii`);
  if (chordSpirals) warnings.push(`${chordSpirals} spiral(s) whose computed end misses the file's End, drawn as straight lines through Start, PI and End`);
  if (swappedPis) warnings.push(`${swappedPis} alignment(s) read with the PI's first number as x: their pieces meet their stations that way, not in the schema's northing easting order`);
  if (joins) {
    const m = (worstJoin * k) / 1000;
    warnings.push(
      `${joins} join(s) where a piece's start does not meet the piece before (largest ${worstJoin.toLocaleString("en", { maximumFractionDigits: 3 })} units, ${m.toLocaleString("en", { maximumFractionDigits: 1 })} m): the file has no element between them, so nothing is drawn across the gap`,
    );
  }
  if (profiles) warnings.push(`${profiles} vertical profile(s) drawn as 3D lines along their alignment (${circular} circular vertical curve(s) drawn as parabolas of the same length)`);
  if (groundProfiles) warnings.push(`${groundProfiles} ground profile(s) drawn as 3D lines along their alignment`);
  if (profileDropped) warnings.push(`${profileDropped} profile vertex/vertices out of station order, left out`);

  // Plan features: their lines and arcs, tagged with the feature's code.
  for (const pf of every(root, "PlanFeature")) {
    const name = pf.attrs.name ?? "PlanFeature";
    const code = pf.attrs.code ?? "PlanFeature";
    for (const cg of kidsNamed(pf, "CoordGeom")) drawSegments(segmentsOf(cg, byId, byName, false), name, code);
  }

  // Parcels: each boundary as one closed polyline (its curves sampled).
  for (const pa of every(root, "Parcel")) {
    const name = pa.attrs.name ?? "Parcel";
    const outline: Pt3[] = [];
    for (const cg of kidsNamed(pa, "CoordGeom")) {
      for (const seg of segmentsOf(cg, byId, byName, false)) {
        const pts = outlineOf(seg);
        if (!pts) {
          skip("parcel segment with no coordinates");
          continue;
        }
        for (const p of pts) {
          const last = outline[outline.length - 1];
          if (!last || last.x !== p.x || last.y !== p.y) outline.push(p);
        }
      }
    }
    const first = outline[0];
    const lastPt = outline[outline.length - 1];
    if (first && lastPt && outline.length > 1 && first.x === lastPt.x && first.y === lastPt.y) outline.pop();
    if (outline.length >= 3) shapes.push({ shape: { kind: "polyline", points: outline.map(toMm), closed: true }, group: name, tag: "Parcel" });
    else skip("parcel with no outline");
  }

  // Pipe networks: each structure a point at its centre (at its sump), each pipe a line between its two structures
  // at the inverts the structures give it. Diameters and names have no place in the tree's nodes yet (see the report).
  for (const pn of every(root, "PipeNetwork")) {
    const structs = new Map<string, { at: Pt3; inverts: Map<string, number> }>();
    for (const st of every(pn, "Struct")) {
      const c = pointOfText(kid(st, "Center")?.text ?? "");
      if (!c) {
        skip("structure with no centre");
        continue;
      }
      const sump = numberAttr(st.attrs.elevSump) ?? numberAttr(st.attrs.elevRim) ?? 0;
      const at = { x: c.x, y: c.y, z: sump };
      const inverts = new Map<string, number>();
      for (const inv of kidsNamed(st, "Invert")) {
        const e = numberAttr(inv.attrs.elev);
        if (inv.attrs.refPipe !== undefined && e !== null) inverts.set(inv.attrs.refPipe, e);
      }
      points.push({ at: [at.x, at.y, at.z], tag: "Structure" });
      if (st.attrs.name !== undefined) structs.set(st.attrs.name, { at, inverts });
    }
    for (const pipe of every(pn, "Pipe")) {
      const a = structs.get(pipe.attrs.refStart ?? "");
      const b = structs.get(pipe.attrs.refEnd ?? "");
      if (!a || !b) {
        skip("pipe with no structure at an end");
        continue;
      }
      const pname = pipe.attrs.name ?? "";
      const za = a.inverts.get(pname) ?? a.at.z;
      const zb = b.inverts.get(pname) ?? b.at.z;
      lines.push({ points: [a.at.x, a.at.y, za, b.at.x, b.at.y, zb], closed: false, tag: "Pipe" });
    }
    warnings.push(`pipe network ${pn.attrs.name ?? "unnamed"}: ${every(pn, "Struct").length} structure(s), ${every(pn, "Pipe").length} pipe(s) drawn`);
  }

  const sections = every(root, "CrossSect").length;
  if (sections) warnings.push(`${sections} cross-section(s): logged, not drawn`);

  // Surveys, monuments, applications, projects and features: read as text into the warnings, not drawn.
  for (const a of kidsNamed(root, "Application")) warnings.push(`application ${a.attrs.name ?? "unnamed"} ${a.attrs.version ?? ""}`.trim());
  for (const p of kidsNamed(root, "Project")) warnings.push(`project ${p.attrs.name ?? "unnamed"}`);
  for (const f of kidsNamed(root, "Feature")) warnings.push(`feature ${f.attrs.name ?? "unnamed"}${f.attrs.code !== undefined ? ` (code ${f.attrs.code})` : ""}`);
  const surveys = every(root, "Survey");
  if (surveys.length) {
    skip("survey", surveys.length);
    for (const sv of surveys) {
      const hdr = kid(sv, "SurveyHeader");
      const raw = every(sv, "RawObservation").length;
      const inst = every(sv, "Instrument").map((i) => i.attrs.name ?? "unnamed");
      const head = hdr?.attrs.name ? ` ${hdr.attrs.name}` : "";
      warnings.push(`survey${head}: ${raw} raw observation(s), ${inst.length} instrument(s)${inst.length ? ` (${inst.slice(0, 5).join(", ")})` : ""}, not drawn`);
    }
  }
  const monuments = every(root, "Monument");
  if (monuments.length) {
    const names = monuments.map((m) => m.attrs.name ?? "unnamed");
    warnings.push(`${monuments.length} monument(s): ${names.slice(0, 8).join(", ")}${names.length > 8 ? ", ..." : ""}, not drawn`);
  }

  // Where the model lies: the lower-left corner over every part, line, point and shape, in metres.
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
  const profileAll: MeshLine[] = [];
  for (const ls of profileLines.values()) for (const l of ls) profileAll.push(l);
  for (const p of parts) for (let i = 0; i + 2 < p.xyz.length; i += 3) see(p.xyz[i], p.xyz[i + 1]);
  for (const l of lines.concat(profileAll)) for (let i = 0; i + 2 < l.points.length; i += 3) see(l.points[i], l.points[i + 1]);
  for (const p of points) see(p.at[0], p.at[1]);
  for (const s of shapes) for (const q of shapeEnds(s.shape)) see(q.x / k, q.y / k);
  if (minX !== Infinity) {
    const m = k / 1000;
    const lowE = minX * m;
    const lowN = minY * m;
    const extent = `${((maxX - minX) * m).toLocaleString("en", { maximumFractionDigits: 1 })} m east by ${((maxY - minY) * m).toLocaleString("en", { maximumFractionDigits: 1 })} m north`;
    warnings.push(`extent ${extent}; lower-left corner at E ${lowE.toLocaleString("en", { maximumFractionDigits: 3 })} m, N ${lowN.toLocaleString("en", { maximumFractionDigits: 3 })} m`);
    if (Math.abs(lowE) >= 10000 || Math.abs(lowN) >= 10000) {
      warnings.push(
        `survey coordinates are large: the file's own origin is far from zero. The reader keeps them; the import moves the model's middle to the origin (nearOrigin in mesh.ts). The lower-left corner alone would shift by E ${(-lowE).toLocaleString("en", { maximumFractionDigits: 3 })} m and N ${(-lowN).toLocaleString("en", { maximumFractionDigits: 3 })} m`,
      );
    }
  }

  const out: MeshFile = { parts: [], skipped: Object.fromEntries(skipped), frame: { mm: k, yUp: false }, warnings };
  if (lines.length || points.length || profileLines.size) {
    // the import takes a tree's 2D objects from its nodes, not from the file: each alignment's, parcel's and
    // plan feature's in a group named after it, as the flat path groups them; a profile's lines sit in its alignment's group
    const held = new Map<string, MeshTreeGroup>();
    const groupOf = (name: string): MeshTreeGroup => {
      let g = held.get(name);
      if (!g) held.set(name, (g = { name, parts: [], groups: [], instances: [], shapes: [] }));
      return g;
    };
    for (const sh of shapes) groupOf(sh.group ?? "").shapes?.push(sh);
    for (const [name, ls] of profileLines) groupOf(name).lines = ls;
    out.tree = { symbols: [], top: { parts, groups: [...held.values()], instances: [], ...(lines.length ? { lines } : {}), ...(points.length ? { points } : {}) } };
  } else {
    out.parts = parts;
    if (shapes.length) out.shapes = shapes;
  }
  return out;
}

/** Every point a shape holds, for the bounds (an arc's centre; a line's and polyline's points). */
function shapeEnds(shape: NewShape): { x: number; y: number }[] {
  switch (shape.kind) {
    case "line":
      return [shape.a, shape.b];
    case "polyline":
      return shape.points;
    case "arc":
      return [shape.center];
    default:
      return [];
  }
}
