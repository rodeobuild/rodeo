// The wireframe of an IGES file: the curves, points and notes the file draws as lines, read by Rodeo's own reader
// (igesRead.ts), not through occt-import-js, which gives shapes and refuses a file with no shapes at all. Each
// curve is sampled into a polyline in the file's own units, placed by its directory transformation (a 124 matrix)
// and, for a subfigure instance (408), by the instance's scale and origin, then turned into millimetres.
//
// Drawn, from the top level of the file: 100 arcs, 102 composite curves (their parts chained into one line),
// 104 ellipses (other conics are left out), 106 linear paths (forms 1, 2, 11 and 12), 110 lines (form 0), 112
// cubic parametric splines (CTYPE 3), 116 points, 126 rational B-splines (evaluated), 212 notes (as texts, at
// their origin), and 408 subfigure instances (the definition's entities, each placed by the instance).
// Left out: a curve that bounds a surface (referenced by a 141, 142, 143 or 144, or a composite's part of one, or the
// curve of a solid's edge (504): occt draws those with the solid),
// an entity whose status's subordinate switch is 01 (physically dependent: the surface's own boundary curves,
// and a subfigure's entities, which only the instance draws), and everything not listed. The counts say what was
// drawn and what was left out, and why.

import { decodeLatin1Routed } from "./decodeLatin1Route.ts";
import { arcSamples, conicSamples, curveSamples, edgeList, hasParam, levelNamesOf, notesOfEntity, num, point, readIgesText, unitMillimetresOf, type IgesEntity, type IgesFile, type IgesNote } from "./igesRead.ts";

export type Point3 = [number, number, number];

/** A drawn polyline in the file's own units, with the level it is on (0 for none). */
interface Piece {
  readonly points: Point3[];
  readonly closed: boolean;
  readonly level: number;
}

/** What one entity draws, in the frame it is in: its lines, its points and its notes. */
interface Geometry {
  readonly lines: Piece[];
  readonly points: { at: Point3; level: number }[];
  readonly notes: { note: IgesNote; level: number }[];
}

/** A line of the wireframe in millimetres, as a MeshTree node's `lines` take it (x, y, z triples), on a class. */
export interface IgesWireLine {
  readonly points: number[];
  readonly closed: boolean;
  readonly tag?: string;
}

/** A point of the wireframe in millimetres (a 116 point), on a class. */
export interface IgesWirePoint {
  readonly at: number[];
  readonly tag?: string;
}

/** A note as text: its origin in millimetres, its height in millimetres and its rotation in degrees (counter-clockwise). */
export interface IgesWireText {
  readonly at: Point3;
  readonly text: string;
  readonly height: number;
  readonly width: number;
  readonly rotation: number;
  readonly tag?: string;
}

/** The wireframe of a file, in millimetres, with counts of what was drawn and what was left out. */
export interface IgesWire {
  readonly lines: IgesWireLine[];
  readonly points: IgesWirePoint[];
  readonly texts: IgesWireText[];
  /** millimetres per the file's unit (the flag, else the name) */
  readonly unitMm: number;
  /** entities drawn, by type, or by type and form (`106/11`) */
  readonly drawn: Record<string, number>;
  /** entities left out, by reason */
  readonly skipped: Record<string, number>;
}

/** A 124 transformation matrix: a row-major 3 by 3 rotation and a translation, in the file's units. */
interface Placement {
  readonly rotation: readonly number[];
  readonly translation: Point3;
}

/** The curve types a surface's boundary may be (the 141 and 142 boundary entities refer to these). */
const CURVES = new Set([100, 102, 104, 106, 110, 112, 126]);
/** The types the wireframe draws from the top level of the file. */
const DRAWN = new Set([100, 102, 104, 106, 110, 112, 116, 126, 212, 408]);
/** Recursion limit for subfigures placed in subfigures, and composites in composites. */
const MAX_DEPTH = 8;

const piece = (points: Point3[], level: number, closed = false): Piece => ({ points, closed, level });

function count(into: Record<string, number>, key: string): void {
  into[key] = (into[key] ?? 0) + 1;
}

/** The placement a 124 entity gives, or null when the entity is not a 124 (the file's matrix pointer is then ignored). */
function placementOf(e: IgesEntity | undefined): Placement | null {
  if (!e || e.type !== 124) return null;
  const p = e.params.map((v) => num(v));
  return {
    rotation: [p[0] ?? 1, p[1] ?? 0, p[2] ?? 0, p[4] ?? 0, p[5] ?? 1, p[6] ?? 0, p[8] ?? 0, p[9] ?? 0, p[10] ?? 1],
    translation: [p[3] ?? 0, p[7] ?? 0, p[11] ?? 0],
  };
}

/** A point put through a placement: its rotation, then its translation. */
function place(pl: Placement, p: Point3): Point3 {
  const r = pl.rotation;
  const [x, y, z] = p;
  return [
    (r[0] as number) * x + (r[1] as number) * y + (r[2] as number) * z + pl.translation[0],
    (r[3] as number) * x + (r[4] as number) * y + (r[5] as number) * z + pl.translation[1],
    (r[6] as number) * x + (r[7] as number) * y + (r[8] as number) * z + pl.translation[2],
  ];
}

/** Every point of a geometry put through a function (a placement, or a subfigure's scale and origin). */
function mapGeometry(g: Geometry, fn: (p: Point3) => Point3): Geometry {
  return {
    lines: g.lines.map((l) => ({ ...l, points: l.points.map(fn) })),
    points: g.points.map((q) => ({ ...q, at: fn(q.at) })),
    notes: g.notes.map((n) => ({ ...n, note: { ...n.note, at: fn(n.note.at) } })),
  };
}

/** Whether a conic (104) is an ellipse or a circle, the only conics this reads (a parabola or hyperbola is left out). */
function isEllipse(e: IgesEntity): boolean {
  const [a, b, c] = [num(e.params[0]), num(e.params[1]), num(e.params[2])];
  return 4 * a * c - b * b > 0;
}

/**
 * A cubic parametric spline (112, CTYPE 3) sampled per segment. The header gives N segments, with N + 1 breakpoints
 * after it. Then come the coefficients a, b, c, d of each coordinate (x, then y, then z) for each segment, the
 * parameter running from the segment's start, and one more group after the last segment, which holds the curve's
 * end point (forIGES's 112-000: the ninth group starts where the eighth ends, at the last breakpoint). Checked on
 * that file. A planar spline gives two coordinates per group (8 values) and a space one three (12).
 */
export function cubicSplineSamples(e: IgesEntity, steps = 8): Point3[] | null {
  if (num(e.params[0]) !== 3) return null;
  const n = num(e.params[3]);
  if (!(Number.isInteger(n) && n >= 1)) return null;
  // the coefficients begin after the breakpoints: with no parameters there, no layout fits (and the loop below would
  // read N + 1 breakpoints past the data for a corrupt count)
  if (5 + n >= e.params.length) return null;
  const knots: number[] = [];
  for (let i = 0; i <= n; i++) knots.push(num(e.params[4 + i]));
  const rest = e.params.slice(4 + n + 1).map((v) => num(v));
  // with or without the end group
  const dims = rest.length === 12 * (n + 1) || rest.length === 12 * n ? 3 : rest.length === 8 * (n + 1) || rest.length === 8 * n ? 2 : 0;
  if (dims === 0) return null;
  const out: Point3[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = knots[i] as number;
    const span = (knots[i + 1] as number) - t0;
    const base = i * 4 * dims;
    for (let s = 0; s <= steps; s++) {
      if (i > 0 && s === 0) continue; // the joint is the previous segment's last point
      const u = (span * s) / steps;
      const c: number[] = [];
      for (let k = 0; k < 3; k++) {
        if (k >= dims) {
          c.push(0);
          continue;
        }
        const a = rest[base + 4 * k] as number;
        const b = rest[base + 4 * k + 1] as number;
        const cc = rest[base + 4 * k + 2] as number;
        const d = rest[base + 4 * k + 3] as number;
        c.push(a + b * u + cc * u * u + d * u * u * u);
      }
      out.push([c[0] as number, c[1] as number, c[2] as number]);
    }
  }
  return out;
}

/** The pointers a surface boundary refers to: its curves (the 141 and 142 entities' curve parameters, a composite's parts). */
function boundaryRefs(f: IgesFile, e: IgesEntity): number[] {
  const p = e.params;
  const pick = (at: number[]): number[] => at.map((i) => num(p[i])).filter((v) => Number.isInteger(v) && v > 0 && f.entities.has(v) && (CURVES.has((f.entities.get(v) as IgesEntity).type) || [141, 142].includes((f.entities.get(v) as IgesEntity).type)));
  if (e.type === 102) return subfigureOrCompositeChildren(e, 0);
  if (e.type === 142) return pick([2, 3]); // BPTR (parameter-space curve) and CPTR (model-space curve)
  if (e.type === 141) return pick(p.map((_, i) => i).filter((i) => i >= 2));
  if (e.type === 143) return pick(p.map((_, i) => i).filter((i) => i >= 2));
  if (e.type === 144) {
    // the inner boundaries the count gives, and no more than the parameters hold (past them the pointers are 0)
    const inner = num(p[2]);
    return pick([3, ...Array.from({ length: Math.min(Math.max(0, inner), p.length) }, (_, i) => 4 + i)]);
  }
  return [];
}

/** A composite's parts (102: N, then the N pointers), or a subfigure definition's entities (308: depth, name, N, then the pointers). */
function subfigureOrCompositeChildren(e: IgesEntity, at: number): number[] {
  const n = num(e.params[at]);
  const out: number[] = [];
  for (let i = 1; i <= n; i++) {
    if (!hasParam(e.params, at + i)) break; // past the data the pointers are 0, which the filter drops anyway
    out.push(num(e.params[at + i]));
  }
  return out.filter((v) => Number.isInteger(v) && v > 0);
}

/** The entities a subfigure definition (308) places: its N pointers, from the fourth parameter. */
function definitionChildren(e: IgesEntity): number[] {
  const n = num(e.params[2]);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!hasParam(e.params, 3 + i)) break; // as subfigureOrCompositeChildren: the rest are 0, and dropped
    out.push(num(e.params[3 + i]));
  }
  return out.filter((v) => Number.isInteger(v) && v > 0);
}

/**
 * What one entity draws, in its own frame (before its directory transformation). `fallback` is the level of the
 * entity placing it, for a part that has none of its own (level 0).
 */
function ownGeometry(f: IgesFile, e: IgesEntity, depth: number, fallback: number, drawn: Record<string, number>, skipped: Record<string, number>): Geometry {
  const lines: Piece[] = [];
  const points: { at: Point3; level: number }[] = [];
  const notes: { note: IgesNote; level: number }[] = [];
  if (depth > MAX_DEPTH) {
    count(skipped, `nested too deep (${e.type})`);
    return { lines, points, notes };
  }
  const level = e.level || fallback;
  const key = e.type === 106 ? `106/${e.form}` : String(e.type);
  switch (e.type) {
    case 100: {
      lines.push(piece(arcSamples(e, 64), level));
      break;
    }
    case 104: {
      if (!isEllipse(e)) {
        count(skipped, "conic not an ellipse (104)");
        return { lines, points, notes };
      }
      lines.push(piece(conicSamples(e, 64), level));
      break;
    }
    case 110: {
      if (e.form !== 0) {
        count(skipped, `line form ${e.form} (110)`);
        return { lines, points, notes };
      }
      lines.push(piece([point(e.params, 0), point(e.params, 3)], level));
      break;
    }
    case 102: {
      // a composite's parts chain into one line; each part is drawn only through this composite
      const chained: Point3[] = [];
      for (const child of definitionOf(f, e)) {
        const cg = geometryOf(f, child, depth + 1, level, {}, skipped);
        for (const l of cg.lines) for (const q of l.points) chained.push(q);
      }
      if (chained.length < 2) {
        count(skipped, "composite with no curve (102)");
        return { lines, points, notes };
      }
      lines.push(piece(chained, level));
      break;
    }
    case 106: {
      if (e.form === 1 || e.form === 2 || e.form === 11) {
        // 2D points: the interpretation flag, N, the Z displacement, then N pairs
        const n = num(e.params[1]);
        const zt = num(e.params[2]);
        const pts: Point3[] = [];
        for (let i = 0; i < n; i++) {
          if (!hasParam(e.params, 3 + 2 * i)) break;
          pts.push([num(e.params[3 + 2 * i]), num(e.params[4 + 2 * i]), zt]);
        }
        if (pts.length < 2) return { lines, points, notes };
        lines.push(piece(pts, level));
      } else if (e.form === 12) {
        const n = num(e.params[1]);
        const pts: Point3[] = [];
        for (let i = 0; i < n; i++) {
          if (!hasParam(e.params, 2 + 3 * i)) break;
          pts.push(point(e.params, 2 + 3 * i));
        }
        if (pts.length < 2) return { lines, points, notes };
        lines.push(piece(pts, level));
      } else {
        count(skipped, `copious data form ${e.form} (106) not read`);
        return { lines, points, notes };
      }
      break;
    }
    case 112: {
      const pts = cubicSplineSamples(e);
      if (!pts) {
        count(skipped, `spline type ${num(e.params[0])} (112) not read`);
        return { lines, points, notes };
      }
      lines.push(piece(pts, level));
      break;
    }
    case 116: {
      points.push({ at: point(e.params, 0), level });
      break;
    }
    case 126: {
      const pts = curveSamples(e, 64);
      if (!pts) {
        count(skipped, "rational B-spline not readable (126)");
        return { lines, points, notes };
      }
      lines.push(piece(pts, level, num(e.params[3]) === 1));
      break;
    }
    case 212: {
      for (const note of notesOfEntity(e)) notes.push({ note, level });
      break;
    }
    case 408: {
      // a subfigure instance: the definition's entities, each scaled, then moved to the instance's origin
      const def = f.entities.get(num(e.params[0]));
      if (!def || def.type !== 308) {
        count(skipped, "instance of no subfigure (408)");
        return { lines, points, notes };
      }
      const s = num(e.params[4]) || 1;
      const origin: Point3 = [num(e.params[1]), num(e.params[2]), num(e.params[3])];
      const place2 = (p: Point3): Point3 => [s * p[0] + origin[0], s * p[1] + origin[1], s * p[2] + origin[2]];
      for (const child of definitionChildrenOf(f, def)) {
        const cg = mapGeometry(geometryOf(f, child, depth + 1, level, drawn, skipped), place2);
        for (const l of cg.lines) lines.push(l);
        for (const q of cg.points) points.push(q);
        for (const n of cg.notes) notes.push(n);
      }
      break;
    }
    default:
      return { lines, points, notes };
  }
  count(drawn, key);
  return { lines, points, notes };
}

/** The entities a composite (102) is made of, in order (its parts that exist in the file). */
function definitionOf(f: IgesFile, e: IgesEntity): IgesEntity[] {
  return subfigureOrCompositeChildren(e, 0).map((p) => f.entities.get(p)).filter((x): x is IgesEntity => x !== undefined);
}

/** The entities a subfigure definition places, in order. */
function definitionChildrenOf(f: IgesFile, def: IgesEntity): IgesEntity[] {
  return definitionChildren(def).map((p) => f.entities.get(p)).filter((x): x is IgesEntity => x !== undefined);
}

/** What one entity draws in the root frame: its own geometry put through its directory transformation (124). */
function geometryOf(f: IgesFile, e: IgesEntity, depth: number, fallback: number, drawn: Record<string, number>, skipped: Record<string, number>): Geometry {
  const g = ownGeometry(f, e, depth, fallback, drawn, skipped);
  const pl = placementOf(f.entities.get(e.transform));
  return pl ? mapGeometry(g, (p) => place(pl, p)) : g;
}

/**
 * The wireframe of a file (see the top of this file for what is drawn). `names` gives each level's name (the 406
 * form 3 definitions, as igesRead's levelNamesOf does); a level without one is called `Level n`, and level 0 is no class.
 */
export function wireOf(f: IgesFile, names: ReadonlyMap<number, string> = new Map()): IgesWire {
  const unitMm = unitMillimetresOf(f.global);
  const drawn: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  const tagOf = (level: number): string | undefined => (level === 0 ? undefined : names.get(level) ?? `Level ${level}`);

  // the curves a surface's boundary uses (and a composite's parts of them), the definitions' entities and the
  // composites' parts: each is drawn only through its use
  const bounding = new Set<number>();
  const queue: number[] = [];
  for (const e of f.entities.values()) if (e.type === 141 || e.type === 142 || e.type === 143 || e.type === 144) for (const r of boundaryRefs(f, e)) queue.push(r);
  // a solid's edge list (504) names the curves of its edges: those are the solid's outline, which occt draws with it
  for (const e of f.entities.values()) if (e.type === 504) for (const ed of edgeList(e)) queue.push(ed.curve);
  while (queue.length > 0) {
    const p = queue.pop() as number;
    if (bounding.has(p)) continue;
    const t = f.entities.get(p);
    if (!t) continue;
    bounding.add(p);
    for (const r of boundaryRefs(f, t)) queue.push(r);
  }
  const definitions = new Set<number>();
  const consumed = new Set<number>();
  for (const e of f.entities.values()) {
    if (e.type === 308) for (const c of definitionChildren(e)) definitions.add(c);
    if (e.type === 102) for (const c of subfigureOrCompositeChildren(e, 0)) consumed.add(c);
  }

  const lines: IgesWireLine[] = [];
  const points: IgesWirePoint[] = [];
  const texts: IgesWireText[] = [];
  const toMm = (p: Point3): Point3 => [p[0] * unitMm, p[1] * unitMm, p[2] * unitMm];
  for (const e of f.entities.values()) {
    if (e.type === 124 || e.type === 308) continue; // placements and definitions: drawn through their uses
    if (definitions.has(e.pointer) || consumed.has(e.pointer)) continue;
    if (!DRAWN.has(e.type)) continue;
    if (bounding.has(e.pointer)) {
      count(skipped, `surface boundary (${e.type})`);
      continue;
    }
    if (e.status.slice(2, 4) === "01") {
      count(skipped, `physically dependent (${e.type})`);
      continue;
    }
    const g = geometryOf(f, e, 0, 0, drawn, skipped);
    for (const l of g.lines) {
      if (l.points.length < 2) continue;
      lines.push({ points: l.points.flatMap(toMm), closed: l.closed, tag: tagOf(l.level) });
    }
    for (const q of g.points) points.push({ at: [...toMm(q.at)], tag: tagOf(q.level) });
    for (const { note, level } of g.notes) {
      texts.push({ at: toMm(note.at), text: note.text, height: note.height * unitMm, width: note.width * unitMm, rotation: (note.rotation * 180) / Math.PI, tag: tagOf(level) });
    }
  }
  return { lines, points, texts, unitMm, drawn, skipped };
}

/** The wireframe's texts as MeshFile.shapes take them: flat in plan (a note's z is left out, and counted by the caller if it matters). */
export function textShapesOf(w: IgesWire): { shape: { kind: "text"; at: { x: number; y: number }; text: string; height: number; angle: number }; tag?: string }[] {
  return w.texts.map((t) => ({ shape: { kind: "text" as const, at: { x: t.at[0], y: t.at[1] }, text: t.text, height: t.height, angle: t.rotation }, tag: t.tag }));
}

/**
 * The wireframe of an IGES file's bytes, read by Rodeo's own reader (the level names from its LEVELDEF entities);
 * null when the bytes are not an IGES file the reader can read. For the import (step.ts readIges), which uses it for
 * a file that occt-import-js refuses (no shapes) or that has curves beside its shapes.
 */
export function wireOfBytes(bytes: Uint8Array): IgesWire | null {
  try {
    const f = readIgesText(decodeLatin1Routed(bytes));
    return wireOf(f, levelNamesOf(f));
  } catch {
    return null;
  }
}
