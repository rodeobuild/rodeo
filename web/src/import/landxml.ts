// LandXML (.xml, the survey and road-design exchange format, versions 1.0, 1.1, 1.2 and 2.0), the reading
// side, no DOM. parseLandXml reads a file into a MeshFile: each TIN surface's points and faces become one
// part (an invisible face is left out and counted); its Breakline and Boundary lines, and the CgPoints,
// come back in the tree as lines and points; alignments (lines, curves and spirals), parcels and plan
// features become 2D shapes in millimetres; profiles, cross-sections, pipe networks and surveys are logged
// or counted, not drawn. A LandXML point's text is "northing easting elevation", so x is the second number
// and y the first: the model is z up with the north along y. Parts, lines and points stay in the file's own
// units (frame.mm says the size of one); the warnings say where the model's lower-left corner lies when the
// survey's coordinates are large, and nothing is moved.

import type { NewShape } from "../core/types.ts";
import type { MeshFile, MeshLine, MeshPart, MeshTreeGroup } from "./mesh.ts";
import { parseXml, type XmlNode } from "./xml.ts";

type Shapes = NonNullable<MeshFile["shapes"]>;

/** A point in the file's units: x east, y north, z up. */
interface Pt3 {
  x: number;
  y: number;
  z: number;
}

/** One alignment or parcel segment's geometry as the file gives it, its points resolved where it can be. */
interface Seg {
  kind: "Line" | "Curve" | "Spiral";
  start: Pt3 | null;
  end: Pt3 | null;
  center: Pt3 | null;
  pi: Pt3 | null;
  cw: boolean;
}

/** An arc in the file's units: its centre, radius, start angle and sweep in degrees (counter-clockwise, positive). */
interface Arc {
  cx: number;
  cy: number;
  radius: number;
  startAngle: number;
  sweepAngle: number;
}

const SUPPORTED = new Set(["1.0", "1.1", "1.2", "2.0"]);
/** The millimetres in one linear unit the file's Metric element may name. */
const METRIC_MM: Readonly<Record<string, number>> = { meter: 1000, millimeter: 1, centimeter: 10, kilometer: 1_000_000 };
/** The millimetres in one linear unit the file's Imperial element may name (a US survey foot is 1200/3937 m). */
const IMPERIAL_MM: Readonly<Record<string, number>> = { foot: 304.8, "international foot": 304.8, USSurveyFoot: 1_200_000 / 3937, inch: 25.4 };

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

const mod360 = (v: number): number => ((v % 360) + 360) % 360;
const angleOf = (p: Pt3, c: Pt3): number => (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;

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
  const mm = table[label];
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

/** The first thing a segment's Start, End, Center or PI element gives: its text's point, or the point it refers to by pntRef. */
function pointIn(el: XmlNode | undefined, byId: Map<string, Pt3>, byName: Map<string, Pt3>): Pt3 | null {
  if (!el) return null;
  const at = pointOfText(el.text);
  if (at) return at;
  const ref = el.attrs.pntRef;
  if (ref === undefined) return null;
  return byId.get(ref) ?? byName.get(ref) ?? null;
}

/**
 * A CoordGeom's segments in order. A segment with no Start takes the previous segment's End, as a chain of
 * lines and curves does in the file.
 */
function segmentsOf(cg: XmlNode, byId: Map<string, Pt3>, byName: Map<string, Pt3>): Seg[] {
  const out: Seg[] = [];
  let prev: Pt3 | null = null;
  for (const el of cg.children) {
    const kind = local(el.name);
    if (kind !== "Line" && kind !== "Curve" && kind !== "Spiral") continue;
    const start = pointIn(kid(el, "Start"), byId, byName) ?? prev;
    const end = pointIn(kid(el, "End"), byId, byName);
    out.push({
      kind,
      start,
      end,
      center: pointIn(kid(el, "Center"), byId, byName),
      pi: pointIn(kid(el, "PI"), byId, byName),
      cw: el.attrs.rot === "cw",
    });
    prev = end ?? prev;
  }
  return out;
}

/**
 * A curve's arc, counter-clockwise: a clockwise curve from Start to End is the same arc walked from End back to
 * Start. Null when the curve lacks its Start, Center or End.
 */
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

/** Points along an arc, one per five degrees and at least its ends. */
function arcPoints(arc: Arc): Pt3[] {
  const n = Math.max(2, Math.ceil(Math.abs(arc.sweepAngle) / 5) + 1);
  const out: Pt3[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((arc.startAngle + (arc.sweepAngle * i) / (n - 1)) * Math.PI) / 180;
    out.push({ x: arc.cx + arc.radius * Math.cos(a), y: arc.cy + arc.radius * Math.sin(a), z: 0 });
  }
  return out;
}

/** The points a segment runs through, for a parcel's outline: its ends, or sampled along a curve (a spiral is its Start, PI and End). */
function outlineOf(seg: Seg): Pt3[] | null {
  if (seg.kind === "Spiral") return seg.start && seg.pi && seg.end ? [seg.start, seg.pi, seg.end] : null;
  if (seg.kind === "Line") return seg.start && seg.end ? [seg.start, seg.end] : null;
  const arc = arcOf(seg);
  return arc ? arcPoints(arc) : null;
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

/**
 * Reads a LandXML file (any version Rodeo reads) into a MeshFile in the file's units: parts for the TIN surfaces,
 * the tree's lines and points, and 2D shapes in millimetres for alignments, parcels and plan features.
 * Throws an Error for a file whose root is not LandXML or whose version is not one of 1.0, 1.1, 1.2 and 2.0.
 */
export function parseLandXml(text: string): MeshFile {
  const root = parseXml(text);
  if (local(root.name) !== "LandXML") throw new Error("it isn't a LandXML file: its root element is not LandXML");
  const version = versionOf(root);
  if (!SUPPORTED.has(version)) throw new Error(`LandXML version ${version} is not one Rodeo reads (1.0, 1.1, 1.2 and 2.0)`);

  const warnings: string[] = [`LandXML ${version}`];
  const skipped: Record<string, number> = {};
  const skip = (kind: string, n = 1): void => {
    skipped[kind] = (skipped[kind] ?? 0) + n;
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

  // TIN surfaces: one part each, its Breaklines and Boundaries as lines.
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
    const surfType = def.attrs.surfType ?? "TIN";
    if (surfType !== "TIN") {
      skip(`${surfType} surface`);
      return;
    }
    const own = new Map<string, Pt3>();
    for (const p of every(def, "P")) {
      const pt = pointOfText(p.text);
      if (pt && p.attrs.id !== undefined) own.set(p.attrs.id, pt);
    }
    const faces: number[][] = [];
    for (const f of every(def, "F")) {
      if (isTrue(f.attrs.i)) {
        skip("invisible face");
        continue;
      }
      const ids = f.text.trim().split(/\s+/);
      if (ids.length !== 3) {
        skip("face that is not a triangle");
        continue;
      }
      const corners = ids.map((id) => own.get(id));
      if (corners.some((c) => c === undefined)) {
        skip("face with an unknown point");
        continue;
      }
      faces.push(corners.flatMap((c) => (c ? [c.x, c.y, c.z] : [])));
    }
    if (faces.length) parts.push({ name, faces, tag: "Surface" });
    else warnings.push(`surface ${name} has no faces`);
  });

  // Alignments: lines and arcs as shapes; a spiral as its Start, PI and End joined by straight lines.
  let spirals = 0;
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
          spirals++;
        } else skip("spiral with no Start, PI or End");
      }
    }
  };

  for (const al of every(root, "Alignment")) {
    const name = al.attrs.name ?? "Alignment";
    for (const cg of kidsNamed(al, "CoordGeom")) drawSegments(segmentsOf(cg, byId, byName), name, "Alignment");
  }
  if (spirals) warnings.push(`${spirals} spiral(s) drawn as straight lines through Start, PI and End: the transition is not curved`);

  // Plan features: their lines and arcs, tagged with the feature's code.
  for (const pf of every(root, "PlanFeature")) {
    const name = pf.attrs.name ?? "PlanFeature";
    const code = pf.attrs.code ?? "PlanFeature";
    for (const cg of kidsNamed(pf, "CoordGeom")) drawSegments(segmentsOf(cg, byId, byName), name, code);
  }

  // Parcels: each boundary as one closed polyline (its curves sampled).
  for (const pa of every(root, "Parcel")) {
    const name = pa.attrs.name ?? "Parcel";
    const outline: Pt3[] = [];
    for (const cg of kidsNamed(pa, "CoordGeom")) {
      for (const seg of segmentsOf(cg, byId, byName)) {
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

  // Profiles and cross-sections are logged, not drawn.
  const alignProfiles = every(root, "ProfAlign");
  if (alignProfiles.length) {
    const pvis = alignProfiles.reduce((n, pa) => n + kidsNamed(pa, "PVI").length, 0);
    warnings.push(`${alignProfiles.length} vertical alignment(s) with ${pvis} PVI(s): logged, not drawn`);
  }
  const sections = every(root, "CrossSect").length;
  if (sections) warnings.push(`${sections} cross-section(s): logged, not drawn`);
  const pipes = every(root, "PipeNetwork").length;
  if (pipes) skip("pipe network", pipes);
  const surveys = every(root, "Survey").length;
  if (surveys) skip("survey", surveys);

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
  for (const p of parts) for (const f of p.faces) for (let i = 0; i + 2 < f.length; i += 3) see(f[i], f[i + 1]);
  for (const l of lines) for (let i = 0; i + 2 < l.points.length; i += 3) see(l.points[i], l.points[i + 1]);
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

  const out: MeshFile = { parts: [], skipped, frame: { mm: k, yUp: false }, warnings };
  if (lines.length || points.length) {
    // the import takes a tree's 2D objects from its nodes, not from the file: each alignment's, parcel's and
    // plan feature's in a group named after it, as the flat path groups them
    const held = new Map<string, MeshTreeGroup>();
    for (const sh of shapes) {
      const name = sh.group ?? "";
      let g = held.get(name);
      if (!g) held.set(name, (g = { name, parts: [], groups: [], instances: [], shapes: [] }));
      g.shapes?.push(sh);
    }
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
