// The drawn rigging as the Load Check reads it (types.ts): Rodeo's truss, curved truss, pipe, hoist, rigging
// point and rigging load objects (fields.ts), and Vectorworks' Lighting Pipe objects as members. A member's or
// load's path is its record's local path placed by the object's own matrix (session.pluginMatrix: the images of
// its axes and its origin), so turns and mirrors come out right. A Vectorworks Lighting Pipe is read only where
// its drawn straight edges run from its origin to TotalLength (within 5 mm). Read once per change of the
// drawing, from every visible design layer.

import type { EditSession, ObjectInfo, Pt } from "@rodeo.build/vwx";
import { pathLength } from "@rodeo.build/stage/cableShapes";
import { distributedWeights, imperialUnits, parseWeight } from "@rodeo.build/stage/rigShapes";
import { perDrawing } from "../../../app/perDrawing.ts";
import type { Rigging, RigHoist, RigLoad, RigMember } from "./types.ts";
import { decodePath, F, parsePerLength, RIG, VW_PIPE, VW_PIPE_FIELD } from "./fields.ts";

/** how far a Lighting Pipe's drawn edges may be from its TotalLength or its origin, mm */
const PIPE_TOLERANCE_MM = 5;

/** a plug-in object's type number */
const PLUGIN = 86;

const EMPTY: Rigging = { members: [], hoists: [], loads: [] };

/** a plug-in object's placement as pluginMatrix gives it: the images of its x, y and z axes, then its origin */
type Placement = readonly number[];

/** a point in a plug-in object's own frame, in world plan coordinates */
function placeIn(m: Placement, p: Pt): Pt {
  return { x: m[9]! + p.x * m[0]! + p.y * m[3]!, y: m[10]! + p.x * m[1]! + p.y * m[4]! };
}

/** the record's named field, or undefined */
function fieldOf(rec: { readonly fields: readonly { readonly name: string; readonly value: unknown }[] }, name: string): unknown {
  return rec.fields.find((f) => f.name === name)?.value;
}

const textOf = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const numOf = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

/** a weight field's kg, 0 when it is blank or not a weight */
function kgOf(v: unknown, imperial: boolean): number {
  const kg = parseWeight(textOf(v), imperial);
  return kg === null ? 0 : kg;
}

/** a member's weight per length field in kg per metre, 0 when it is blank or not one */
const kgPerMOf = (v: unknown, imperial: boolean): number => parsePerLength(textOf(v), imperial) ?? 0;

/** a layer's objects by the object they are inside, made once per layer when a Lighting Pipe asks */
type Inside = () => ReadonlyMap<string, readonly ObjectInfo[]>;
function insideOf(all: readonly ObjectInfo[]): Inside {
  let map: Map<string, ObjectInfo[]> | null = null;
  return () => {
    if (map) return map;
    map = new Map();
    for (const c of all) {
      if (!c.parentId) continue;
      const list = map.get(c.parentId);
      if (list) list.push(c);
      else map.set(c.parentId, [c]);
    }
    return map;
  };
}

/** the objects inside `o`: its children, their children, and so on */
function descendants(inside: Inside, o: ObjectInfo): ObjectInfo[] {
  const out: ObjectInfo[] = [];
  const left = [o.id];
  for (let id = left.pop(); id !== undefined; id = left.pop())
    for (const c of inside().get(id) ?? []) {
      out.push(c);
      left.push(c.id);
    }
  return out;
}

/**
 * Vectorworks' Lighting Pipe: a straight path from its origin along its x axis, TotalLength long, where every
 * drawn edge running along it (the body's long edges, closed outlines included) starts at the origin and ends
 * at TotalLength, each within PIPE_TOLERANCE_MM. Null when any of them disagrees, or none runs along it.
 */
function vwPipePath(inside: Inside, o: ObjectInfo, m: Placement, total: number): Pt[] | null {
  const len = Math.hypot(m[0]!, m[1]!);
  if (!(len > 0)) return null;
  const u = { x: m[0]! / len, y: m[1]! / len };
  const org = { x: m[9]!, y: m[10]! };
  let edges = 0;
  for (const c of descendants(inside, o)) {
    const sh = c.shape;
    if (!sh || (sh.kind !== "line" && sh.kind !== "polyline") || sh.points.length < 2) continue;
    const pts = sh.closed ? [...sh.points, sh.points[0]!] : sh.points;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const el = Math.hypot(ex, ey);
      if (el < 1 || Math.abs((ex * u.x + ey * u.y) / el) < 0.999) continue;
      const pa = (a.x - org.x) * u.x + (a.y - org.y) * u.y;
      const pb = (b.x - org.x) * u.x + (b.y - org.y) * u.y;
      edges++;
      if (Math.abs(Math.min(pa, pb)) > PIPE_TOLERANCE_MM || Math.abs(Math.max(pa, pb) - total) > PIPE_TOLERANCE_MM) return null;
    }
  }
  return edges > 0 ? [org, { x: org.x + u.x * total, y: org.y + u.y * total }] : null;
}

function members(s: EditSession, layerId: string, elevation: number, imperial: boolean, out: RigMember[]): void {
  const doc = s.doc;
  const all = doc.objects(layerId);
  const inside = insideOf(all);
  for (const o of all) {
    if (o.type !== PLUGIN) continue;
    for (const rec of doc.records(o.id).filter((r) => r.parametric)) {
      if (rec.name === RIG.truss || rec.name === RIG.curved || rec.name === RIG.pipe) {
        const m = s.pluginMatrix(o.id);
        const local = decodePath(fieldOf(rec, F.path));
        if (local.length < 2) continue;
        const path = local.map((p) => placeIn(m, p));
        const pipe = rec.name === RIG.pipe;
        const diameter = numOf(fieldOf(rec, F.diameter));
        out.push({
          id: o.id,
          kind: pipe ? "pipe" : "truss",
          name: textOf(fieldOf(rec, F.name)).trim() || (o.name ?? "").trim(),
          path,
          straight: rec.name === RIG.truss || (pipe && path.length === 2),
          lengthMm: pathLength(path),
          widthMm: pipe ? diameter : numOf(fieldOf(rec, F.width)),
          // a pipe's Height is its centreline; the member's is its underside
          heightMm: pipe ? numOf(fieldOf(rec, F.height)) - diameter / 2 : numOf(fieldOf(rec, F.height)),
          kgPerM: kgPerMOf(fieldOf(rec, F.weightPerM), imperial),
          maxPointKg: kgOf(fieldOf(rec, F.maxPoint), imperial),
          maxSpreadKgPerM: kgPerMOf(fieldOf(rec, F.maxSpread), imperial),
        });
      } else if (rec.name === VW_PIPE) {
        const total = numOf(fieldOf(rec, VW_PIPE_FIELD.totalLength));
        if (!(total > 0)) continue;
        const m = s.pluginMatrix(o.id);
        const path = vwPipePath(inside, o, m, total);
        if (!path) continue;
        const diameter = numOf(fieldOf(rec, VW_PIPE_FIELD.diameter));
        out.push({
          id: o.id,
          kind: "pipe",
          name: textOf(fieldOf(rec, VW_PIPE_FIELD.name)).trim(),
          path,
          straight: true,
          lengthMm: total,
          widthMm: diameter,
          // its origin is its centreline (the placement's z above the layer), its underside a radius lower
          heightMm: elevation + m[11]! - diameter / 2,
          // Weight is grams: over TotalLength in mm, that's kg per metre
          kgPerM: numOf(fieldOf(rec, VW_PIPE_FIELD.weight)) / total,
          maxPointKg: 0,
          maxSpreadKgPerM: 0,
        });
      }
    }
  }
}

function hoistsAndLoads(s: EditSession, layerId: string, imperial: boolean, hoists: RigHoist[], loads: RigLoad[]): void {
  const doc = s.doc;
  const units = doc.info.units;
  for (const o of doc.objects(layerId)) {
    if (o.type !== PLUGIN) continue;
    for (const rec of doc.records(o.id).filter((r) => r.parametric)) {
      if (rec.name === RIG.hoist || rec.name === RIG.point) {
        const m = s.pluginMatrix(o.id);
        hoists.push({
          id: o.id,
          hoistId: textOf(fieldOf(rec, F.hoistId)).trim(),
          at: { x: m[9]!, y: m[10]! },
          capacityKg: kgOf(fieldOf(rec, F.capacity), imperial),
          ownKg: kgOf(fieldOf(rec, F.hoistWeight), imperial),
        });
      } else if (rec.name === RIG.load) {
        const m = s.pluginMatrix(o.id);
        const kind = textOf(fieldOf(rec, F.loadKind));
        const local = decodePath(fieldOf(rec, F.path));
        const closed = fieldOf(rec, F.closed) === true;
        const shut = closed && local.length ? [...local, local[0]!] : local;
        const path = kind === "distributed" && shut.length >= 2 ? shut.map((p) => placeIn(m, p)) : [{ x: m[9]!, y: m[10]! }];
        const text = textOf(fieldOf(rec, F.loadWeight));
        let kg = 0;
        if (kind === "distributed") {
          const w = distributedWeights(text, textOf(fieldOf(rec, F.weightMode)) === "total", pathLength(path), units);
          kg = typeof w === "string" ? 0 : w.total;
        } else kg = kgOf(text, imperial);
        loads.push({
          id: o.id,
          name: textOf(fieldOf(rec, F.name)).trim(),
          loadId: textOf(fieldOf(rec, F.loadId)).trim(),
          category: textOf(fieldOf(rec, F.category)).trim(),
          path,
          kg,
        });
      }
    }
  }
}

function read(s: EditSession): Rigging {
  const imperial = imperialUnits(s.doc.info.units);
  const out: Rigging = { members: [], hoists: [], loads: [] };
  for (const layer of s.doc.layers()) {
    if (layer.kind !== "design" || layer.visibility !== "visible") continue;
    members(s, layer.id, layer.elevation ?? 0, imperial, out.members as RigMember[]);
    hoistsAndLoads(s, layer.id, imperial, out.hoists as RigHoist[], out.loads as RigLoad[]);
  }
  return out;
}

const riggingOf = perDrawing((s): Rigging => read(s));

/** The drawn rigging of drawing `s`: its members, hoists and loads, read once per change of it. */
export function riggingIn(s: EditSession): Rigging {
  return riggingOf(s);
}

let sessionOf: () => EditSession | null = () => null;

/** Installs where the open drawing is read from; the editor does it at start (host.ts). */
export function setRiggingSource(f: () => EditSession | null): void {
  sessionOf = f;
}

/** The drawn rigging of the open drawing: its members, hoists and loads (empty with no drawing open). */
export function rigging(): Rigging {
  const s = sessionOf();
  return s ? riggingOf(s) : EMPTY;
}

/** how far from a truss's or pipe's edge a light placed near it still hangs on it, mm */
const HANG_REACH_MM = 150;

/** The truss or pipe a light placed at `p` hangs on, or null: the nearest in plan of those in reach. */
export function memberAt(p: Pt): RigMember | null {
  let best: RigMember | null = null;
  let least = Infinity;
  for (const m of rigging().members) {
    for (let i = 0; i + 1 < m.path.length; i++) {
      const a = m.path[i]!;
      const b = m.path[i + 1]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
      const d = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
      if (d <= m.widthMm / 2 + HANG_REACH_MM && d < least) {
        least = d;
        best = m;
      }
    }
  }
  return best;
}
