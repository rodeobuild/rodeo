// The global variables Archicad hands a stair component part at run time: the Tread, the Riser and
// (later) the stringers and railing parts, each placed as a Symb whose owner is the stair's element.
// Their 3D scripts draw from these arrays, not from their parameters, so without them a tread or riser
// draws nothing. This module computes them from the file's stair data (structure.ts) and the placed
// Symbs (libparts.ts). Nothing here runs GDL.
//
// The tread outline, STAIR_TREAD_GEOMETRY. Archicad's Tread script (Tread 27, 3DSC) reads
// STAIR_TREAD_GEOMETRY[i][1] and [2] as the x and y of vertex i in the part's own local coordinates
// (metres, origin where the Symb is placed, x along the tread, y into it), and [3] as an arc angle
// for the edge from vertex i to i+1 (0 for a straight edge). Its check "Check Tread Validity" ends
// the part when every vertex has the same x and y, so a placeholder tread is an outline of one point.
// The outline is closed: the last vertex is the first. For a straight rectangular tread it is
//   (w/2, g), (-w/2, g), (-w/2, 0), (w/2, 0), (w/2, g)
// with w the tread's width and g its going (depth). The tread's front edge, y = 0, is the step line
// it stands on; the back edge, y = g, is the next step line ahead of it. Both lines are the
// stair's step lines (StairSchemeGeometry, structure.ts), turned into plan coordinates by the
// stair's placement: plan = origin + [[m0, m3], [m1, m4]] · local, with m the 3x3 matrix as stored
// (row-major). A tread's Symb is placed at the middle of its front line, so the tread's frame is
// taken from the step lines: x along the line, y up the stair (treadFrame). The Symb's own angle
// is the frame's plan angle in every tread of the samples once the step lines are read from their
// ends (43 of Hillside's 43, 1,192 of Grow's 1,203 real treads; the box a step line's record starts
// with, read as its ends before, turned every line falling from left to right, a landing's above all).
// componentAngle gives the frame's plan angle, the one to place the part with.
//
// The outline. The scheme stores each tread's polygon, from its step line to the next (a landing's
// whatever its shape, a winder's), in the stair's local plan coordinates (Stair.treadOutlines), and a
// tread on such a line takes it, in its own frame (schemeTread): 1,186 of Grow's treads, 33 of
// Hillside's. A tread on a line with none (the top line) is the rectangle above: its line's width by
// the going to the next parallel line.
//
// The evidence. The Hillside House's 4th tread stores its own outline in its payload (VBElem::Tread,
// a 1392-byte object): five x,y pairs, 16 bytes apart, from byte 260 to byte 339, in exactly the
// order above (0.55 by 0.3 for a 1.1 m wide tread with a 0.3 m going). That is the evidence for the
// frame, the vertex order and the edge order. Placeholder treads (Symbs at the origin, well off the
// stair's step lines, with no outline in their payload) get the one-point outline that makes the
// Tread script end.
//
// STAIR_TREAD_FLAGS[i][1], the type of edge i (edge i runs from vertex i to i+1): 0 leading (the
// front, the step line), 1 trailing (the back), 2 left (-x), 3 right (+x), the constants the Tread
// script declares (TREAD_LEADINGEDGE and so on). For the rectangle the edges are trailing, left,
// leading, right, so the flags are 1, 2, 0, 3, with a fifth row the script never reads.
//
// TREAD_THICKNESS is stored per tread (structure.ts: an f64 13 bytes after the tread's ID,
// 0.05 in all four treads of the Hillside House stair); when it is not there the global is left out.
//
// The riser. STAIR_RISER_GEOMETRY is an open polyline along the riser's front edge, in the same frame
// as the tread it stands under: (-w/2, 0), (w/2, 0), w the width of the step line it stands on.
// RISER_HEIGHT is the height between this riser's tread and the tread on the step line below it (the
// tread Symbs' z, on step lines only); a riser with no tread below takes the stair's typical rise.
// RISER_THICKNESS and RISER_SLANT_ANGLE (75 degrees in Hillside) are stored per riser (structure.ts:
// partNumbers).
//
// The stair's own constants, added to every stair part's map: STAIR_NR_OF_RISERS (the stair's risers),
// STAIR_DEFAULT_RISER_HEIGHT and STAIR_DEFAULT_GOING_DEPTH (medians of the stair's tread levels and
// step-line spacing). The segment flags STAIR_TREAD_EXIST, STAIR_RISER_EXIST and STAIR_NOSING_EXIST
// are indexed by FLIGHT and LANDING, whose values are not in the scripts we have, so they are left out.
//
// The stringers. A stringer Symb is owned by one of the stair's structure objects (Stair.structures).
// Its path is one vertex per step line, at the end of that line on the side the stringer stands (the
// end nearer the Symb), at the level of the tread on that line, written in the Symb's own frame into
// STAIR_STRUCTURE_GEOMETRY (9 columns: X, Y, Z, angle, riser angle, riser heights under and above,
// tread thickness, tread gap; the layout of the scripts' COORD_* constants), with STAIR_STRUCTURE_FLAGS
// (3 columns: connection, polygon, edge; the last vertex is the trailing edge). Connection tables are
// zero (none stored), and STAIR_STRINGER_PATH_OFFSET is 0. The BEAM_* arrays are index constants the
// scripts define themselves (flightSupport_m), so they are not supplied. A stair with no tread on any
// line gets a flat path at the stringer's level; a stair with no step-line scheme gets no path (its
// stringers are counted apart in the check). Railings (RAIL_POLYLINE_GEOMETRY, posts, panels) are for
// the railings team and are not produced here.
//
// The segment flags STAIR_TREAD_EXIST, STAIR_NOSING_EXIST, STAIR_RISER_EXIST are 1-based [flight,
// landing] (GDL reference); the landing entries stay 0. STAIR_START_WITH_RISER and STAIR_END_WITH_RISER
// say whether a riser stands on the first or last step line.

import type { GdlArray, Value } from "./gdl/runtime.ts";
import type { PlacedObject } from "./libparts.ts";
import type { ArchicadRead } from "./read.ts";
import { STRINGER_CUT, type Stair } from "./structure.ts";

interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/** Tolerance for "on the step line" and "ahead of it", in metres. */
const EPS = 0.02;

/** An array of `rows` rows of `cols` values (cols 0 for a one-dimensional one), 1-based in GDL. */
function table(rows: number, cols: number, values: readonly number[]): GdlArray {
  return { kind: "array", rows, cols, data: [...values], dynamic: false };
}

const dot = (p: Vec2, q: Vec2): number => p.x * q.x + p.y * q.y;
/** The distance from p to the segment a b. */
const toSegment = (p: Vec2, a: Vec2, b: Vec2): number => {
  const ab = { x: b.x - a.x, y: b.y - a.y };
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot({ x: p.x - a.x, y: p.y - a.y }, ab) / l2)) : 0;
  return Math.hypot(a.x + t * ab.x - p.x, a.y + t * ab.y - p.y);
};
const unit = (p: Vec2): Vec2 => {
  const l = Math.hypot(p.x, p.y);
  return { x: p.x / l, y: p.y / l };
};
/** A per-GUID record's number for a key of its own: Object.hasOwn, so a key that names an Object.prototype member gives nothing. */
const ownNumber = (record: Readonly<Record<string, number>>, key: string): number | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;
const median = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The stair an element belongs to: a tread, riser or structure object of it. */
function stairOf(read: ArchicadRead, guid: string): Stair | null {
  return read.structure.stairs.find((s) => s.treads.includes(guid) || s.risers.includes(guid) || s.structures.includes(guid)) ?? null;
}

/** A point of a stair's local plan in the plan (plan = origin + [[m0, m3], [m1, m4]] · local). */
function toPlan(stair: Stair, p: { readonly x: number; readonly y: number }): Vec2 {
  const placement = stair.placement!;
  const m = placement.matrix;
  return {
    x: placement.origin.x + m[0] * p.x + m[3] * p.y,
    y: placement.origin.y + m[1] * p.x + m[4] * p.y,
  };
}

/** The stair's step lines in plan, from its local ones and its placement. */
function stepsInPlan(stair: Stair): { a: Vec2; b: Vec2 }[] {
  return stair.stepLines.map((l) => ({ a: toPlan(stair, l.a), b: toPlan(stair, l.b) }));
}

/**
 * The part's frame in plan: its x along its step line, its y ahead (toward the next step line).
 * Taken from the step lines rather than from the Symb's angle, because the Symb's angle is not one
 * convention in every stair: most are the plan angle, some are turned by the stair's own angle, and
 * some are zero. Null when no step line lies at the part's origin or in its run.
 */
function treadFrame(steps: readonly { a: Vec2; b: Vec2 }[], origin: Vec2, symbolAngle: number): { ux: Vec2; uy: Vec2 } | null {
  const mids = steps.map((l) => ({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }));
  let k = -1;
  let best = Infinity;
  mids.forEach((mid, i) => {
    const d = Math.hypot(mid.x - origin.x, mid.y - origin.y);
    if (d < best && Math.hypot(steps[i].b.x - steps[i].a.x, steps[i].b.y - steps[i].a.y) >= EPS) {
      best = d;
      k = i;
    }
  });
  // A part farther than a step line's own run from any line's middle stands nowhere on the stair, unless it
  // stands on a line off its middle (Recreation Center's winding stair, whose lines widen to 3.5 m up it)
  if (k < 0 || best > 0.6) {
    const on = lineUnder(steps, origin);
    if (on < 0 || Math.hypot(steps[on].b.x - steps[on].a.x, steps[on].b.y - steps[on].a.y) < EPS) return null;
    k = on;
    best = 0;
  }
  const dir = unit({ x: steps[k].b.x - steps[k].a.x, y: steps[k].b.y - steps[k].a.y });
  const normal: Vec2 = { x: -dir.y, y: dir.x };
  const parallel = (i: number): boolean => {
    const other = unit({ x: steps[i].b.x - steps[i].a.x, y: steps[i].b.y - steps[i].a.y });
    return Math.abs(dot(other, dir)) > 0.99;
  };
  // Ahead is the way the stair climbs: the next step line in the scheme's order (bottom to top),
  // or, for the top line, the way from the one below. A part with no step line under its origin
  // has the line it sits before as its back edge.
  let side = 0;
  if (best >= EPS) side = Math.sign(dot({ x: mids[k].x - origin.x, y: mids[k].y - origin.y }, normal));
  else if (k + 1 < steps.length && parallel(k + 1)) side = Math.sign(dot({ x: mids[k + 1].x - mids[k].x, y: mids[k + 1].y - mids[k].y }, normal));
  else if (k - 1 >= 0 && parallel(k - 1)) side = -Math.sign(dot({ x: mids[k - 1].x - mids[k].x, y: mids[k - 1].y - mids[k].y }, normal));
  if (side === 0) side = dot(normal, { x: -Math.sin(symbolAngle), y: Math.cos(symbolAngle) }) >= 0 ? 1 : -1;
  const uy: Vec2 = { x: side * normal.x, y: side * normal.y };
  const ux: Vec2 = { x: uy.y, y: -uy.x };
  return { ux, uy };
}

/** A step line seen from a part: how far ahead (along uy), across (along ux) and its length, for the lines that run along the part's x. */
interface Line {
  readonly ahead: number;
  readonly across: number;
  readonly width: number;
}

function linesFrom(steps: readonly { a: Vec2; b: Vec2 }[], origin: Vec2, frame: { ux: Vec2; uy: Vec2 }): Line[] {
  return steps.flatMap((st) => {
    const len = Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y);
    if (len < EPS) return [];
    const dir = unit({ x: st.b.x - st.a.x, y: st.b.y - st.a.y });
    if (Math.abs(dot(dir, frame.ux)) < 0.99) return [];
    const mid: Vec2 = { x: (st.a.x + st.b.x) / 2 - origin.x, y: (st.a.y + st.b.y) / 2 - origin.y };
    return [{ ahead: dot(mid, frame.uy), across: dot(mid, frame.ux), width: len }];
  });
}

/**
 * The step line a part stands on (its middle at the origin); a bottom or top part can stand where the
 * scheme has no step line for it (a step line missing from the stair's scheme, found in Hillside's
 * stair STR-I-005), and then the run's own lines decide: the part takes the run's width (the mean of
 * its lines) and its front is the origin.
 */
function frontFrom(lines: readonly Line[]): Line | null {
  let front: Line | null = null;
  for (const l of lines) {
    if (Math.abs(l.ahead) > EPS || Math.abs(l.across) > EPS) continue;
    if (!front || Math.abs(l.ahead) + Math.abs(l.across) < Math.abs(front.ahead) + Math.abs(front.across)) front = l;
  }
  const run = lines.filter((l) => Math.abs(l.across) < EPS);
  if (!front && run.length > 0) {
    const minAhead = Math.min(...run.map((l) => l.ahead));
    const maxAhead = Math.max(...run.map((l) => l.ahead));
    if (minAhead - 0.5 <= 0 && 0 <= maxAhead + 0.5) front = { ahead: 0, across: 0, width: run.reduce((t, l) => t + l.width, 0) / run.length };
  }
  return front;
}

/** The tread Symbs of a stair that stand on one of its step lines (placeholders and off-scheme treads are left out). */
function treadSymbols(read: ArchicadRead, stair: Stair, steps: readonly { a: Vec2; b: Vec2 }[]): PlacedObject[] {
  const mids = steps.map((l) => ({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }));
  return partsOfStair(read, stair).treads.filter((o) => mids.some((m) => Math.hypot(m.x - o.position.x, m.y - o.position.y) < EPS));
}

/** Each read's stairs' placed treads and risers, found once a stair (by the library parts' list, which a read never changes). */
const STAIR_PARTS = new WeakMap<readonly PlacedObject[], WeakMap<Stair, StairParts>>();

type StairParts = { readonly treads: readonly PlacedObject[]; readonly risers: readonly PlacedObject[] };

/**
 * The library parts placed as a stair's treads and as its risers, in the read's order. componentGlobals runs
 * for every stair part's script and its macros (Grow: 6,734 times), and each looked through all the
 * project's library parts (35,029) twice.
 */
function partsOfStair(read: ArchicadRead, stair: Stair): StairParts {
  const objects = read.libparts.objects;
  let byStair = STAIR_PARTS.get(objects);
  if (!byStair) STAIR_PARTS.set(objects, (byStair = new WeakMap()));
  let parts = byStair.get(stair);
  if (!parts) {
    const ofStair = objects.filter((o) => o.owner?.kind === "stair part");
    parts = { treads: ofStair.filter((o) => stair.treads.includes(o.owner!.guid)), risers: ofStair.filter((o) => stair.risers.includes(o.owner!.guid)) };
    byStair.set(stair, parts);
  }
  return parts;
}

/** The stair's typical rise (between distinct tread levels) and going (between step lines), or null when the stair has none. */
function stairDefaults(steps: readonly { a: Vec2; b: Vec2 }[], treads: readonly PlacedObject[]): { rise: number; going: number } | null {
  // A level that is not finite is left out: the sort's comparator gives NaN for it, so it would move the other levels.
  const levels = [...new Set(treads.map((t) => Math.round(t.position.z * 1e4)).filter(Number.isFinite))].sort((a, b) => a - b).map((v) => v / 1e4);
  const rises = levels.slice(1).map((z, i) => z - levels[i]).filter((d) => d > 0.01);
  const mids = steps.map((l) => ({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }));
  const spacing = mids.slice(1).map((m, i) => Math.hypot(m.x - mids[i].x, m.y - mids[i].y)).filter((d) => d > EPS);
  if (rises.length === 0 || spacing.length === 0) return null;
  return { rise: median(rises), going: median(spacing) };
}

/**
 * The rise from the tread on the step line below a riser's to the riser's own tread, or null when
 * either tread is missing (or the riser is on the first line, which has none below).
 */
function riserRise(treads: readonly PlacedObject[], steps: readonly { a: Vec2; b: Vec2 }[], origin: Vec2): number | null {
  const mids = steps.map((l) => ({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }));
  let k = -1;
  let bd = Infinity;
  mids.forEach((m, i) => {
    const d = Math.hypot(m.x - origin.x, m.y - origin.y);
    if (d < bd) (bd = d), (k = i);
  });
  if (k < 1 || bd > EPS) return null;
  const onLine = (p: Vec2): PlacedObject | undefined => treads.find((t) => Math.hypot(t.position.x - p.x, t.position.y - p.y) < EPS);
  const own = onLine(mids[k]);
  const below = onLine(mids[k - 1]);
  if (!own || !below) return null;
  const rise = own.position.z - below.position.z;
  return rise > 0.01 ? rise : null;
}

/**
 * A tread or riser Symb Archicad keeps unused: at the plan origin, on none of its stair's step lines
 * (Grow has 138 of each, Hillside 20 treads). Archicad draws nothing for them (the one-point outline
 * ends the part's script), so they are no loss.
 */
export function unusedStairSlot(read: ArchicadRead, part: PlacedObject): boolean {
  const owner = part.owner;
  if (!owner || owner.kind !== "stair part" || Math.hypot(part.position.x, part.position.y) > 1e-9) return false;
  const stair = stairOf(read, owner.guid);
  if (!stair || !stair.placement || !(stair.treads.includes(owner.guid) || stair.risers.includes(owner.guid))) return false;
  return treadFrame(stepsInPlan(stair), { x: 0, y: 0 }, part.angle) === null;
}

/** The plan angle of a stair part's frame (its x along the step lines, its y ahead), for placing the part; null when it isn't a tread or riser on a stair we read. */
export function componentAngle(read: ArchicadRead, part: PlacedObject): number | null {
  const owner = part.owner;
  if (!owner || owner.kind !== "stair part") return null;
  const stair = stairOf(read, owner.guid);
  if (!stair || !stair.placement) return null;
  const frame = treadFrame(stepsInPlan(stair), { x: part.position.x, y: part.position.y }, part.angle);
  return frame ? Math.atan2(frame.ux.y, frame.ux.x) : null;
}

/**
 * The globals of a stair part: a tread's outline, edge flags and thickness, a riser's front edge,
 * height, thickness and slant, and the stair's own constants on every part; null for a part that
 * isn't of a stair we read.
 */
export function componentGlobals(read: ArchicadRead, part: PlacedObject): Map<string, Value> | null {
  const owner = part.owner;
  if (!owner || owner.kind !== "stair part") return null;
  const stair = stairOf(read, owner.guid);
  if (!stair || !stair.placement) return null;

  const steps = stepsInPlan(stair);
  const origin: Vec2 = { x: part.position.x, y: part.position.y };
  const treads = treadSymbols(read, stair, steps);
  const out = new Map<string, Value>();

  out.set("STAIR_NR_OF_RISERS", stair.risers.length);
  const risers = partsOfStair(read, stair).risers;
  // the treads' levels give the rise, else the risers' own (a winding stair's treads stand off its step lines' middles)
  const defaults = stairDefaults(steps, treads) ?? stairDefaults(steps, risers.filter((o) => Math.hypot(o.position.x, o.position.y) > 1e-9));
  if (defaults) {
    out.set("STAIR_DEFAULT_RISER_HEIGHT", defaults.rise);
    out.set("STAIR_DEFAULT_GOING_DEPTH", defaults.going);
  }
  // Segment flags, indexed 1 = flight, 2 = landing (GDL reference, stair parameters). A stair with
  // treads or risers on its step lines has them in flights; the landing entries stay 0 (the scheme
  // does not mark landing segments in what is read here).
  const onLine = (k: number, list: readonly PlacedObject[]): boolean => {
    const l = steps[k];
    if (!l) return false;
    const mid = { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 };
    return list.some((o) => Math.hypot(o.position.x - mid.x, o.position.y - mid.y) < EPS);
  };
  out.set("STAIR_TREAD_EXIST", table(2, 0, [treads.length > 0 ? 1 : 0, 0]));
  out.set("STAIR_NOSING_EXIST", table(2, 0, [treads.length > 0 ? 1 : 0, 0]));
  out.set("STAIR_RISER_EXIST", table(2, 0, [risers.length > 0 ? 1 : 0, 0]));
  out.set("STAIR_START_WITH_RISER", onLine(0, risers) ? 1 : 0);
  out.set("STAIR_END_WITH_RISER", onLine(steps.length - 1, risers) ? 1 : 0);

  if (stair.treads.includes(owner.guid)) treadGlobals(stair, owner.guid, steps, origin, part.angle, out);
  else if (stair.risers.includes(owner.guid)) riserGlobals(stair, owner.guid, steps, origin, part.angle, treads, defaults, out);
  else if (stair.structures.includes(owner.guid)) stringerGlobals(stair, steps, part, treads, out);
  return out;
}

/** A straight flight's stringer as a flat band: its outline along the flight and up (metres from the part's origin's level), at `at` from the part's origin in plan, running along `dir`, `width` thick away from the flight. */
export interface StringerBand {
  readonly at: Vec2;
  readonly dir: Vec2;
  readonly side: 1 | -1;
  readonly width: number;
  readonly outline: readonly [number, number][];
}

/**
 * The band of a straight flight's stringer (structure.ts, FlightStringer), or null for a part that isn't one. Its top
 * edge runs `offset` above the line through its first and last treads' front edges and its bottom edge `thickness` below
 * that, both square to the slope. Its foot is cut level with the floor its flight starts on (horizontal), or stands
 * upright on it as deep as the band (upright); its head runs level at its last tread's height, as deep as the band, to
 * the path's end (level), or is cut level there (horizontal); any other cut is upright at the path's end. Checked on
 * Jooste House's and Hillside House's eight stringers against Archicad's sections and elevations.
 */
export function stringerBand(read: ArchicadRead, part: PlacedObject): StringerBand | null {
  const owner = part.owner;
  if (!owner || owner.kind !== "stair part") return null;
  const stair = stairOf(read, owner.guid);
  if (!stair || !stair.placement || !stair.stringers || !Object.hasOwn(stair.stringers, owner.guid)) return null;
  const s = stair.stringers[owner.guid];
  const treads = partsOfStair(read, stair).treads;
  const first = treads.find((t) => t.owner!.guid === s.first);
  const last = treads.find((t) => t.owner!.guid === s.last);
  if (!first || !last) return null;
  const a = toPlan(stair, s.from);
  const b = toPlan(stair, s.to);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > EPS)) return null;
  const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  // along the flight from its first tread's front edge
  const along = (p: Vec2): number => dot({ x: p.x - first.position.x, y: p.y - first.position.y }, dir);
  const s0 = along(a);
  const s1 = along(b);
  const run = along(last.position);
  const rise = last.position.z - first.position.z;
  if (!(run > EPS && rise > EPS)) return null;
  const k = rise / run;
  const c = Math.hypot(1, k);
  const z0 = first.position.z - part.position.z + s.offset * c;
  const depth = s.thickness * c;
  const upper = (t: number): number => z0 + k * t;
  const lower = (t: number): number => z0 + k * t - depth;
  const upperAt = (z: number): number => (z - z0) / k;
  const lowerAt = (z: number): number => (z - z0 + depth) / k;

  const outline: [number, number][] = [];
  const steps = stepsInPlan(stair);
  const step = stairDefaults(steps, treadSymbols(read, stair, steps))?.rise;
  const floor = step === undefined ? null : first.position.z - part.position.z - step - s.drop;
  if (s.start === STRINGER_CUT.horizontal && floor !== null) outline.push([upperAt(floor), floor], [lowerAt(floor), floor]);
  else if (s.start === STRINGER_CUT.upright && floor !== null && lower(s0 + s.thickness) > floor) outline.push([s0, upper(s0)], [s0, floor], [s0 + s.thickness, floor], [s0 + s.thickness, lower(s0 + s.thickness)]);
  else outline.push([s0, upper(s0)], [s0, lower(s0)]);
  const top = last.position.z - part.position.z;
  if (s.end === STRINGER_CUT.level && upperAt(top) < s1 && lowerAt(top - s.thickness) < s1) outline.push([lowerAt(top - s.thickness), top - s.thickness], [s1, top - s.thickness], [s1, top], [upperAt(top), top]);
  else if (s.end === STRINGER_CUT.horizontal) outline.push([lowerAt(top), top], [upperAt(top), top]);
  else outline.push([s1, lower(s1)], [s1, upper(s1)]);
  // the path's own line, at the first tread's front edge
  const at = { x: a.x - dir.x * s0 - part.position.x, y: a.y - dir.y * s0 - part.position.y };
  return { at, dir, side: s.side, width: s.width, outline };
}

function treadGlobals(stair: Stair, guid: string, steps: readonly { a: Vec2; b: Vec2 }[], origin: Vec2, angle: number, out: Map<string, Value>): void {
  const zero = Array.from({ length: 15 }, () => 0);
  const placeholder = (): void => {
    // A tread Archicad doesn't draw: one point repeated, which the Tread script takes as no tread.
    out.set("STAIR_TREAD_GEOMETRY", table(5, 3, zero));
    out.set("STAIR_TREAD_FLAGS", table(5, 1, [0, 0, 0, 0, 0]));
  };
  const frame = treadFrame(steps, origin, angle);
  if (!frame) return placeholder();
  const thickness = ownNumber(stair.treadThickness, guid);
  if (thickness !== undefined) out.set("TREAD_THICKNESS", thickness);
  if (schemeTread(stair, steps, origin, frame, out)) return;
  const lines = linesFrom(steps, origin, frame);
  const front = frontFrom(lines);
  if (!front) return onLineTread(steps, origin, frame, lines, out) || winderTread(steps, origin, frame, out) ? undefined : placeholder();

  // The going is the distance to the next step line ahead; a top tread with none ahead takes the
  // spacing to the one behind it.
  const ahead = lines.filter((l) => l.ahead > EPS).sort((p, q) => p.ahead - q.ahead)[0];
  const behind = lines.filter((l) => l.ahead < -EPS).sort((p, q) => q.ahead - p.ahead)[0];
  // A winder, whose next line turns: the polygon between the two lines.
  if (!ahead && winderTread(steps, origin, frame, out)) return;
  const going = ahead ? ahead.ahead - front.ahead : behind ? front.ahead - behind.ahead : null;
  if (going === null || going < EPS) return placeholder();

  const w = front.width / 2;
  const g = going;
  // Vertices (x, y, arc): right-back, left-back, left-front, right-front, closed.
  out.set("STAIR_TREAD_GEOMETRY", table(5, 3, [w, g, 0, -w, g, 0, -w, 0, 0, w, 0, 0, w, g, 0]));
  // Edge types: 1 trailing (back), 2 left (-x), 0 leading (front), 3 right (+x), and an unread fifth row.
  out.set("STAIR_TREAD_FLAGS", table(5, 1, [1, 2, 0, 3, 0]));
}

/**
 * A tread on its step line but off the line's middle, with no outline in the scheme (the top line of
 * a stair whose lines taper): the rectangle between the line's own ends, as deep as the spacing to the
 * line behind or ahead. False when the part isn't on a line.
 */
function onLineTread(steps: readonly { a: Vec2; b: Vec2 }[], origin: Vec2, frame: { ux: Vec2; uy: Vec2 }, lines: readonly Line[], out: Map<string, Value>): boolean {
  const k = lineUnder(steps, origin);
  if (k < 0) return false;
  const [x0, x1] = [steps[k].a, steps[k].b].map((e) => dot({ x: e.x - origin.x, y: e.y - origin.y }, frame.ux)).sort((p, q) => p - q);
  const ahead = lines.filter((l) => l.ahead > EPS).sort((p, q) => p.ahead - q.ahead)[0];
  const behind = lines.filter((l) => l.ahead < -EPS).sort((p, q) => q.ahead - p.ahead)[0];
  const g = ahead ? ahead.ahead : behind ? -behind.ahead : 0;
  if (!(g > EPS) || !(x1 - x0 > EPS)) return false;
  out.set("STAIR_TREAD_GEOMETRY", table(5, 3, [x1, g, 0, x0, g, 0, x0, 0, 0, x1, 0, 0, x1, g, 0]));
  out.set("STAIR_TREAD_FLAGS", table(5, 1, [1, 2, 0, 3, 0]));
  return true;
}

/** The step line a part stands on: its middle, or (in some stairs) a point along it, at the part's origin; -1 for none. */
function lineUnder(steps: readonly { a: Vec2; b: Vec2 }[], origin: Vec2): number {
  let k = -1;
  let best = EPS;
  steps.forEach((l, i) => {
    const d = toSegment(origin, l.a, l.b);
    if (d < best) (best = d), (k = i);
  });
  return k;
}

/**
 * The tread on a step line whose outline the scheme stores (Stair.treadOutlines): that polygon, from
 * this line to the next, in the part's frame, counter-clockwise from the trailing edge's first vertex,
 * closed, with each edge's type (leading on this line, trailing on the next, left or right by its
 * side). A landing's tread, whose line has no parallel line ahead, is drawn so. False when the part
 * isn't on a line with one.
 */
function schemeTread(stair: Stair, steps: readonly { a: Vec2; b: Vec2 }[], origin: Vec2, frame: { ux: Vec2; uy: Vec2 }, out: Map<string, Value>): boolean {
  const k = lineUnder(steps, origin);
  const local = k >= 0 ? stair.treadOutlines?.[k] : null;
  if (!local || local.length < 3 || !steps[k + 1]) return false;
  const placement = stair.placement!;
  const m = placement.matrix;
  return polygonTread(
    local.map((p) => ({ x: placement.origin.x + m[0] * p.x + m[3] * p.y, y: placement.origin.y + m[1] * p.x + m[4] * p.y })),
    steps,
    k,
    origin,
    frame,
    out,
  );
}

/**
 * A winder's tread with no outline in the scheme (Grow's ESCADA 04, whose lines fan out round two corners):
 * the polygon from its line to the next, its ends joined along the stair's sides; where a side turns a corner
 * between them, the corner is where that side's edges before and after meet (the edge from the line below's
 * end to this line's, and from the next line's end to the one after's). False when the part isn't on a line
 * with one after it.
 */
function winderTread(steps: readonly { a: Vec2; b: Vec2 }[], origin: Vec2, frame: { ux: Vec2; uy: Vec2 }, out: Map<string, Value>): boolean {
  const k = lineUnder(steps, origin);
  if (k < 0 || !steps[k + 1]) return false;
  const corner = (end: "a" | "b"): Vec2[] => {
    const p = steps[k - 1]?.[end];
    const q = steps[k][end];
    const r = steps[k + 1][end];
    const t = steps[k + 2]?.[end];
    if (!p || !t) return [];
    const d1 = { x: q.x - p.x, y: q.y - p.y };
    const d2 = { x: r.x - t.x, y: r.y - t.y };
    const den = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(den) < 1e-9 * Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y)) return [];
    const u = ((t.x - p.x) * d2.y - (t.y - p.y) * d2.x) / den;
    const v = ((t.x - p.x) * d1.y - (t.y - p.y) * d1.x) / den;
    const c = { x: p.x + u * d1.x, y: p.y + u * d1.y };
    // beyond this line's end going on, and beyond the next line's end coming back, and near them
    return u > 1 + 1e-6 && v > 1 + 1e-6 && Math.hypot(c.x - q.x, c.y - q.y) < 2 * Math.hypot(r.x - q.x, r.y - q.y) + 0.5 ? [c] : [];
  };
  const l = steps[k];
  const n = steps[k + 1];
  return polygonTread([l.a, ...corner("a"), n.a, n.b, ...corner("b"), l.b], steps, k, origin, frame, out);
}

/** A tread from line k to line k + 1 as a polygon in plan (see schemeTread). */
function polygonTread(plan: readonly Vec2[], steps: readonly { a: Vec2; b: Vec2 }[], k: number, origin: Vec2, frame: { ux: Vec2; uy: Vec2 }, out: Map<string, Value>): boolean {
  const fromPlan = (p: Vec2): Vec2 => {
    const d = { x: p.x - origin.x, y: p.y - origin.y };
    return { x: dot(d, frame.ux), y: dot(d, frame.uy) };
  };
  let pts = plan.map(fromPlan).filter((p, i, all) => Math.hypot(p.x - all[(i + 1) % all.length].x, p.y - all[(i + 1) % all.length].y) > 1e-6);
  if (pts.length < 3) return false;
  let area = 0;
  for (let i = 0; i < pts.length; i++) area += pts[i].x * pts[(i + 1) % pts.length].y - pts[(i + 1) % pts.length].x * pts[i].y;
  if (Math.abs(area) < 1e-9) return false;
  if (area < 0) pts = [...pts].reverse();
  const ends = (l: { a: Vec2; b: Vec2 }): Vec2[] => [fromPlan(l.a), fromPlan(l.b)];
  const front = ends(steps[k]);
  const back = ends(steps[k + 1]);
  const at = (p: Vec2, line: readonly Vec2[]): boolean => line.some((e) => Math.hypot(p.x - e.x, p.y - e.y) < 1e-3);
  const type = (ps: readonly Vec2[], i: number): number => {
    const p = ps[i];
    const q = ps[(i + 1) % ps.length];
    if (at(p, front) && at(q, front)) return 0;
    if (at(p, back) && at(q, back)) return 1;
    return (p.x + q.x) / 2 < 0 ? 2 : 3;
  };
  const start = Math.max(0, pts.findIndex((_, i) => type(pts, i) === 1));
  pts = [...pts.slice(start), ...pts.slice(0, start)];
  const flags = pts.map((_, i) => type(pts, i));
  out.set("STAIR_TREAD_GEOMETRY", table(pts.length + 1, 3, [...pts, pts[0]].flatMap((p) => [p.x, p.y, 0])));
  out.set("STAIR_TREAD_FLAGS", table(pts.length + 1, 1, [...flags, 0]));
  return true;
}

function riserGlobals(
  stair: Stair,
  guid: string,
  steps: readonly { a: Vec2; b: Vec2 }[],
  origin: Vec2,
  angle: number,
  treads: readonly PlacedObject[],
  defaults: { rise: number; going: number } | null,
  out: Map<string, Value>,
): void {
  const frame = treadFrame(steps, origin, angle);
  const front = frame ? frontFrom(linesFrom(steps, origin, frame)) : null;
  // a riser on its line but off the line's middle (a stair whose lines taper: Stacked Tower's run
  // 2 cm further off at each line) runs between that line's own ends
  const on = frame && !front ? lineUnder(steps, origin) : -1;
  if (frame && front) {
    const w = front.width / 2;
    out.set("STAIR_RISER_GEOMETRY", table(2, 3, [-w, 0, 0, w, 0, 0]));
  } else if (frame && on >= 0) {
    const ends = [steps[on].a, steps[on].b].map((e) => dot({ x: e.x - origin.x, y: e.y - origin.y }, frame.ux)).sort((p, q) => p - q);
    out.set("STAIR_RISER_GEOMETRY", table(2, 3, [ends[0], 0, 0, ends[1], 0, 0]));
  } else {
    // A riser Archicad doesn't draw: one point repeated, which the Riser script takes as no riser.
    out.set("STAIR_RISER_GEOMETRY", table(2, 3, [0, 0, 0, 0, 0, 0]));
  }
  const rise = riserRise(treads, steps, origin);
  const height = rise ?? defaults?.rise;
  if (height !== undefined) out.set("RISER_HEIGHT", height);
  const thickness = ownNumber(stair.riserThickness, guid);
  if (thickness !== undefined) out.set("RISER_THICKNESS", thickness);
  const slant = ownNumber(stair.riserSlant, guid);
  if (slant !== undefined) out.set("RISER_SLANT_ANGLE", slant);
}

/**
 * A stringer's path: one vertex per step line, at the end of that line on the side the stringer
 * stands, at the level of the tread on it (a landing's, or any line without a tread, takes the
 * nearest level known on the stair). The path is written in the stringer Symb's own frame, as the
 * scripts draw it: STAIR_STRUCTURE_GEOMETRY (columns X, Y, Z, angle, riser angle, riser heights
 * under and above, tread thickness, tread gap), STAIR_STRUCTURE_FLAGS (connection, polygon, edge;
 * the last vertex is the trailing edge the scripts look for), the connection tables (none stored)
 * and STAIR_STRINGER_PATH_OFFSET (0: the path runs at the tread level).
 */
function stringerGlobals(stair: Stair, steps: readonly { a: Vec2; b: Vec2 }[], part: PlacedObject, treads: readonly PlacedObject[], out: Map<string, Value>): void {
  if (steps.length < 2) return;
  const origin: Vec2 = { x: part.position.x, y: part.position.y };
  const dist = (ps: readonly Vec2[]): number => ps.reduce((t, p) => t + Math.hypot(p.x - origin.x, p.y - origin.y), 0) / ps.length;
  const aEnds = steps.map((l) => l.a);
  const bEnds = steps.map((l) => l.b);
  const ends = dist(aEnds) <= dist(bEnds) ? aEnds : bEnds;

  // The level at each step line: the tread on it, else the nearest line that has one.
  const treadAt = steps.map((l) => {
    const mid = { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 };
    return treads.find((tt) => Math.hypot(tt.position.x - mid.x, tt.position.y - mid.y) < EPS) ?? null;
  });
  const levels: (number | null)[] = treadAt.map((t) => (t ? t.position.z : null));
  const known = levels.flatMap((z, i) => (z === null ? [] : [i]));
  // A stair with no tread on any line gets a flat path at the stringer's own level.
  const filled = known.length === 0 ? levels.map(() => part.position.z) : levels.map((z, i) => {
    if (z !== null) return z;
    const near = known.reduce((best, k) => (Math.abs(k - i) < Math.abs(best - i) ? k : best), known[0]);
    return levels[near]!;
  });

  // Into the stringer's frame: x and y along and across its Symb, z above it.
  const c = Math.cos(part.angle);
  const sn = Math.sin(part.angle);
  const local = ends.map((p, i) => {
    const dx = p.x - origin.x;
    const dy = p.y - origin.y;
    return { x: c * dx + sn * dy, y: -sn * dx + c * dy, z: filled[i] - part.position.z };
  });
  const riserSlant = Object.values(stair.riserSlant)[0] ?? Math.PI / 2;
  const geometry: number[] = [];
  local.forEach((p, i) => {
    const rise = i + 1 < local.length ? local[i + 1].z - p.z : i > 0 ? p.z - local[i - 1].z : 0;
    const tread = treadAt[i];
    const thick = tread?.owner ? (ownNumber(stair.treadThickness, tread.owner.guid) ?? 0) : 0;
    geometry.push(p.x, p.y, p.z, 0, riserSlant, 0, Math.max(0, rise), thick, 0);
  });
  const n = local.length;
  const flags: number[] = [];
  for (let i = 0; i < n; i++) flags.push(0, 0, i === n - 1 ? 1 : 0);
  out.set("STAIR_STRUCTURE_GEOMETRY", table(n, 9, geometry));
  out.set("STAIR_STRUCTURE_FLAGS", table(n, 3, flags));
  out.set("STAIR_STRUCTURE_CONN_FLAGS", table(2, 3, [0, 0, 0, 0, 0, 0]));
  out.set("STAIR_STRUCTURE_CONN_OFFSETS", table(2, 6, Array.from({ length: 12 }, () => 0)));
  out.set("STAIR_STRINGER_PATH_OFFSET", 0);
}
