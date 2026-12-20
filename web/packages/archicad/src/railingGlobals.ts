// The globals Archicad hands a railing component part (Rail 27, Railing Post 27, Railing Panel 27
// and their macros, which are placed as Symbs owned by a railing) and the bodies of Archicad's
// built-in railing and curtain-wall parts, which have no GDL. Nothing here runs GDL.
//
// What the scripts read (the sample projects' lib/*.gdl, Hillside House and Villa Patio):
//
// Rail (owner kind "rail": VBElem::Rail, placed as Rail 27 / Rail 24 / Barra 23 / Built-In Rail).
//   RAIL_POLYLINE_GEOMETRY[n][5]: one row per vertex of the rail's path, in the part's own frame
//     (metres, the Symb's origin, x and y in plan, z up). Columns POLY3D_X=1, POLY3D_Y=2, POLY3D_Z=3,
//     POLY3D_PROJANGLE=4 (0 for a straight edge, the arc angle for a curved one), POLY3D_ROT=5.
//     Profiled Rail_m and Fixing Rail_m read it in convertPolyDatas and the edge loops.
//   RAIL_SEGMENT_FLAGS[n]: the segment number of each row (rows of one segment share it).
//   RAIL_CUTS[2][4]: the TUBE's virtual point before the start and after the end (cols 1-3; the end cuts
//     bisect the rail and the way to them) and the mitre flag (col 4; 0 = TUBE cut).
//   RAIL_DISCONNECTED_CUTS[][4]: cut planes at inner segment ends (0 for one segment).
//   RAIL_COMPONENTS[3]: FIXINGS, BEGCAP, ENDCAP (indices 1-3; the caps' edges shown or not).
//   RAIL_CONNECTING_POSTS_NUM and RAIL_CONNECTING_POSTS[n][POS_RATIO]: fixing positions along the rail.
//   RAIL_SLANT_ANGLE: the slant of the rail's plane (0 for level).
//   RAILING_REFLINE_DISTANCE[3]: the offset of the reference line from the element (Panel 3D_m uses
//     [1] + [2]; the post and rail scripts use the sign of [1] and [2] to turn their sections).
//   RAIL_TYPE: RAILING_TOPRAIL 1, RAILING_HANDRAIL 2, RAILING_RAIL 3 (constants in Rail 27).
//   Where the rail goes: the railing's path. structure.ts decodes the railing's nodes in order, and
//   its segments run node k to node k+1 (a node attached to another element has no point, so the
//   segments at it have none). A rail Symb's origin is the start node of its segment, moved by a
//   small offset: in Hillside House a rail and a connection sit 0.05 m before their node on both
//   axes (for example the rails at nodes (46.207, 8.737) and (46.207, 10.417) are Symbs at
//   (46.157, 8.687) and (46.157, 10.367)). The polyline is the segment's two nodes minus the Symb's
//   origin, turned by the Symb's angle the other way, so it lands on the nodes in world coordinates.
//   Its z is the node's z minus the Symb's z. The offset and the z are not explained by the file yet
//   (see the unknowns below); the rail's own height may not be the node's z.
//
// Railing Post (owner kind "railing post": VBElem::RailingPost; Railing Post 27, Railing Post 23,
// Poste Guarda-Corpo, Built-In Post).
//   RAILINGPOST_TOP_COORD[3]: the post's top as a vector from its base in its own frame. The post
//     script ends when it is zero (Profiled Post_m). The top is taken as the railing's height above
//     the post's base: the railing's placement origin z minus the Symb's z (see unknowns).
//   RAILINGPOST_CUTS[2][4]: the post's ends, each a point in its own frame past that end: the scripts
//     run a profiled post's tube from the first through its base and top to the second, and tilt a
//     fixing post's base plate by the first (Profiled Post_m, Fixing Post_m). A post cut square,
//     which is all that's known (the file's sloped ends aren't read), has them straight below its
//     base and above its top, a post's height off: (0, 0, -h) and (0, 0, 2h). Zeros leave a profiled
//     post no path, so it draws nothing.
//   RAILINGPOST_SEGMENT_CUTS[2][4]: the cut planes at the post's segments (zeros: no cut).
//   RAILINGPOST_TYPE: POST_POST 1, POST_INNERPOST 2, POST_BALUSTER 3 (constants in Railing Post 27).
//   RAILING_REFLINE_DISTANCE[3]: zeros.
//   Sample facts: almost every railing post Symb in the samples sits at the origin with the post's
//   own angle (placed.json shows position 0,0,0), so the post's place is not in its Symb. Its
//   globals depend only on its railing and the railing's height, not on where it stands.
//
// Railing Panel (owner kind "railing panel"): RAILINGPANEL_GEOMETRY, RAILINGPANEL_FLAGS,
//   RAILINGPANEL_SLANT_ANGLE, RAILINGPANEL_SKEW_ANGLE and RAILINGPANEL_TYPE are read by Panel 3D_m.
//   Their outline is not decoded yet, so no panel gets globals here. Panels are drawn as built-in
//   slabs when they are built-in, and not at all when they are GDL panels.
//
// Built-in railing and curtain-wall parts (Built-In Post, Built-In Rail, Built-In Panel, Built-In CW
// Panel, and Portuguese or other-language names of them) have no script. Their sizes are in their
// parameters: a post is ac_postWidth x ac_postThickness (0.04 in the samples), iProfile 1 rectangular,
// 2 round; a rail is ac_railWidth x ac_railHeight (round when iProfile is 2); a panel is
// ac_panelThickness thick. The body is set on the railing's path (the segment the Symb is at the
// start of), and the rail's height is its own or its segment's (partHeight).
//
// Unknowns (reported by railingGlobals.check.ts):
//   - heights are read: each segment's height, and each rail's and handrail's own (structure.ts
//     heightAfterId); a top rail, post or panel goes to its segment's height (RAIL_HEIGHT, 1 m, only
//     where the file gives none). The railing placement's z is its story's level (1.78 m in Hillside
//     House), not a height, and the nodes' z is 0.025 m (the railing's first node, Archicad's lead-in,
//     stands elsewhere; structure.ts leaves it out);
//   - the place of posts and of rails that sit at the origin (most built-in ones do): the segment
//     each one belongs to is not decoded per segment, so those get no path and no body;
//   - the panels' outlines and the rail arcs (projangle non-zero) are not decoded.
//
// Not here: the stair team's tread and riser globals (componentGlobals.ts).

import type { GdlArray, Value } from "./gdl/runtime.ts";
import type { GdlParam, PlacedObject } from "./libparts.ts";
import type { ArchicadRead } from "./read.ts";
import type { Point3, Railing } from "./structure.ts";

type V3 = [number, number, number];

/** The rail constant RAILING_RAIL (Rail 27's RAIL_TYPE). */
const RAILING_RAIL = 3;
/** The post constant POST_POST (Railing Post 27's RAILINGPOST_TYPE). */
const POST_POST = 1;
/** The default thickness of a curtain-wall panel slab when the file stores none (metres). */
const CW_PANEL_THICKNESS = 0.02;

const zeros = (n: number): number[] => Array.from({ length: n }, () => 0);

/** An array of `rows` rows of `cols` values (cols 0 for a one-dimensional one), 1-based in GDL. */
function table(rows: number, cols: number, values: readonly number[]): GdlArray {
  return { kind: "array", rows, cols, data: [...values], dynamic: false };
}

/**
 * A per-GUID record's value for a key of its own: Object.hasOwn, so a key that names an Object.prototype member gives
 * nothing (the same fix as componentGlobals.ts's ownNumber; a GUID the file gives is hex, but a malformed one must not
 * read as a segment).
 */
export const ownValue = <T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined =>
  record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;

/** The railing whose parts include the part's owner element (or one of whose nodes owns it), or null. */
function railingOf(read: ArchicadRead, part: PlacedObject): Railing | null {
  const owner = part.owner;
  if (!owner) return null;
  return (
    read.structure.railings.find((r) => ownValue(r.componentSegment, owner.guid) !== undefined || ownValue(r.nodeParts, owner.guid) !== undefined || Object.values(r.parts).some((list) => list.includes(owner.guid))) ?? null
  );
}

/**
 * Whether a profiled rail names no profile of its own: ac_railProfileID −1, 0 or 1. Archicad leaves 1
 * (the template's first profile, a brick wall in every sample) or −1 on rails whose profile it keeps
 * elsewhere: their railings' section boxes have no room for it (M2V House's Traversa Profilata on the
 * stair, 1.1 m tall; Recreation Center's 2.7 m Guarda-Corpo em Perfil). Such a rail is drawn as a plain
 * rail of its size from the railing's data.
 */
export function staleRailProfile(part: PlacedObject): boolean {
  if (part.owner?.kind !== "rail") return false;
  const p = part.params.find((q) => q.name === "ac_railProfileID");
  return !!p && typeof p.value === "number" && Number.isFinite(p.value) && p.value <= 1;
}

/**
 * Whether a rail, panel or baluster stands on a segment with no length in plan: a stair railing's
 * foot, where its reference line goes straight up from the floor to the first step. Archicad builds
 * no rail or infill there (M2V House's PARAPETTO railings: their section boxes end at the rails on
 * the stair), only the posts at its nodes.
 */
export function onUprightSegment(read: ArchicadRead, part: PlacedObject): boolean {
  const owner = part.owner?.guid;
  if (!owner || !/^(rail|railing panel|baluster)$/.test(part.owner?.kind ?? "")) return false;
  const r = railingOf(read, part);
  const k = ownValue(r?.componentSegment, owner);
  if (!r || k === undefined) return false;
  const a = r.nodes[k];
  const b = r.nodes[k + 1];
  return !!a && !!b && Math.hypot(b.x - a.x, b.y - a.y) < 1e-6;
}

/**
 * The height of a railing part's reference line above its story's level, in metres, at a plan point (metres):
 * the reference line runs through the railing's nodes at their z (Archicad's own section boxes of every
 * railing in Water Educational Center and Jooste House run from the story's level plus their nodes' z,
 * up to that plus their height), so a part on a segment of a stair's railing climbs with it, and one a node
 * owns stands at that node's height. The parts' Symbs are all at z 0 whatever their railing does. Null
 * for a part of no railing, or whose segment or node the file gives no point for.
 */
export function railingLine(read: ArchicadRead, part: PlacedObject): ((x: number, y: number) => number) | null {
  const owner = part.owner?.guid;
  const r = owner ? railingOf(read, part) : null;
  if (!r || !owner) return null;
  const k = ownValue(r.componentSegment, owner);
  if (k !== undefined) {
    const line = segmentLine(r, k);
    if (!line) return null;
    // a segment's raise lifts its parts off its nodes
    const up = r.segmentRaises?.[k] ?? 0;
    return up ? (x, y) => line(x, y) + up : line;
  }
  const n = ownValue(r.nodeParts, owner);
  const node = n !== undefined ? r.nodes[n] : null;
  // a node's rail end or connection, on the segment it ends (else the one it starts)
  const up = n !== undefined ? (r.segmentRaises?.[n - 1] ?? r.segmentRaises?.[n] ?? 0) : 0;
  return node ? () => node.z + up : null;
}

/** Segment k's reference line's height at a point, metres: its nodes' heights, held to its ends. */
function segmentLine(r: Railing, k: number): ((x: number, y: number) => number) | null {
  {
    const a = r.nodes[k];
    const b = r.nodes[k + 1];
    if (!a) return null;
    if (!b) return () => a.z;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    // a segment with no length in plan (a stair railing's foot, straight up) stands at its start
    if (l2 < 1e-12) return () => Math.min(a.z, b.z);
    // held to the segment: a part past its ends (a rail end, a post set in) takes the nearer node's height
    return (x, y) => a.z + Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)) * (b.z - a.z);
  }
}

/**
 * The height of a railing's top rail above its floor, metres, where the file gives none (each segment
 * stores its own, structure.ts heightAfterId): Archicad's usual 1 m.
 */
export const RAIL_HEIGHT = 1.0;

/**
 * A railing part's height above its reference line: a rail's or handrail's own, else its segment's
 * (a top rail, a post, a panel), else the railing's first segment's, else RAIL_HEIGHT.
 */
export function partHeight(r: Railing, part: PlacedObject): number {
  return componentHeight(r, part.owner?.guid);
}

/** A railing component's height above its reference line, by its GUID (see partHeight). */
export function componentHeight(r: Railing, guid: string | undefined): number {
  const own = guid ? ownValue(r.railHeights, guid) : undefined;
  if (own !== undefined) return own;
  const k = guid ? ownValue(r.componentSegment, guid) : undefined;
  const seg = k !== undefined ? r.segmentHeights?.[k] : null;
  return seg ?? r.segmentHeights?.find((h) => h !== null) ?? RAIL_HEIGHT;
}

/** A railing part's height for the part's railing (see partHeight), or RAIL_HEIGHT when it has none. */
export function railingPartHeight(read: ArchicadRead, part: PlacedObject): number {
  const r = railingOf(read, part);
  return r ? partHeight(r, part) : RAIL_HEIGHT;
}

/** The part's top above its floor, or null when its railing has no placement. */
function railingTop(r: Railing, part: PlacedObject): number | null {
  return r.placement ? partHeight(r, part) : null;
}

/**
 * The segment a component belongs to, found through its owner chain (structure.ts walks the component
 * record up to its pattern and segment): the segment's start node k and end node k+1, both known;
 * null when the chain doesn't reach a segment whose nodes are both there.
 */
function segmentOf(r: Railing, part: PlacedObject): { k: number; a: Point3; b: Point3 } | null {
  const owner = part.owner;
  const k = owner ? ownValue(r.componentSegment, owner.guid) : undefined;
  if (k === undefined) return null;
  const a = r.nodes[k];
  const b = r.nodes[k + 1];
  return a && b ? { k, a, b } : null;
}

/** A railing point in the part's frame: plan turned by the Symb's angle the other way, z relative to the Symb. */
function toLocal(p: Point3, part: PlacedObject): V3 {
  const dx = p.x - part.position.x;
  const dy = p.y - part.position.y;
  const c = Math.cos(part.angle);
  const s = Math.sin(part.angle);
  return [c * dx + s * dy, -s * dx + c * dy, p.z - part.position.z];
}

/** A numeric parameter of the part, or null. */
function num(part: PlacedObject, name: string): number | null {
  const p: GdlParam | undefined = part.params.find((q) => q.name === name);
  return p && typeof p.value === "number" && Number.isFinite(p.value) ? p.value : null;
}

/**
 * Globals for a railing component part (rail, post), by upper-case name; null for anything else, or
 * for a rail whose path can't be found. Arrays are in the part's local coordinates (see the header).
 * Panels get none yet.
 */
export function railingGlobals(read: ArchicadRead, part: PlacedObject): Map<string, Value> | null {
  const kind = part.owner?.kind;
  if (kind !== "rail" && kind !== "railing post") return null;
  const r = railingOf(read, part);
  if (!r) return null;
  const out = new Map<string, Value>();

  if (kind === "rail") {
    const seg = segmentOf(r, part);
    if (!seg) return null;
    // the rail at the railing's top: its nodes' z is a hair above the floor, not the rail's height
    const zc = partHeight(r, part) - part.position.z;
    const a = toLocal(seg.a, part);
    const b = toLocal(seg.b, part);
    a[2] = zc;
    b[2] = zc;
    // Two rows, one edge: the rail runs straight from its start node to its end node.
    out.set("RAIL_POLYLINE_GEOMETRY", table(2, 5, [a[0], a[1], a[2], 0, 0, b[0], b[1], b[2], 0, 0]));
    out.set("RAIL_SEGMENT_FLAGS", table(2, 0, [1, 1]));
    // the tube's virtual points before its start and after its end (Profiled Rail_m puts RAIL_CUTS[1] and [2]
    // first and last in its TUBE): on the rail's own line, so both ends are cut square. Zeros put them at the
    // part's origin, which skewed the ends' cuts into a 2 m tall box round the rail.
    out.set("RAIL_CUTS", table(2, 4, [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2], 0, 2 * b[0] - a[0], 2 * b[1] - a[1], 2 * b[2] - a[2], 0]));
    out.set("RAIL_DISCONNECTED_CUTS", table(2, 4, zeros(8)));
    out.set("RAIL_COMPONENTS", table(3, 0, [0, 0, 0]));
    out.set("RAIL_CONNECTING_POSTS_NUM", 0);
    out.set("RAIL_SLANT_ANGLE", 0);
    out.set("RAILING_REFLINE_DISTANCE", table(3, 0, [0, 0, 0]));
    out.set("RAIL_TYPE", RAILING_RAIL);
    return out;
  }

  // A post needs only its railing's height: its top is that height above its base.
  const top = railingTop(r, part);
  if (top === null) return null;
  const height = top - part.position.z;
  out.set("RAILINGPOST_TOP_COORD", table(3, 0, [0, 0, height]));
  out.set("RAILINGPOST_CUTS", table(2, 4, [0, 0, -height, 0, 0, 0, 2 * height, 0]));
  out.set("RAILINGPOST_SEGMENT_CUTS", table(2, 4, zeros(8)));
  out.set("RAILINGPOST_TYPE", POST_POST);
  out.set("RAILING_REFLINE_DISTANCE", table(3, 0, [0, 0, 0]));
  return out;
}

// ---- bodies ----------------------------------------------------------------------------------------

/** Newell's normal of a polygon: its direction is the one counter-clockwise seen from. */
function newell(poly: readonly V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    x += (p[1] - q[1]) * (p[2] + q[2]);
    y += (p[2] - q[2]) * (p[0] + q[0]);
    z += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return [x, y, z];
}

const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** The polygon turned, if needed, so that its normal points the way `outward` says. */
function orientTo(poly: V3[], outward: V3): V3[] {
  return dot3(newell(poly), outward) < 0 ? poly.slice().reverse() : poly;
}

const centroid = (poly: readonly V3[]): V3 => scale3(poly.reduce<V3>((s, p) => add3(s, p), [0, 0, 0]), 1 / poly.length);

/**
 * A prism: the profile (p across, q up, in the frame `across`, `up`) swept from point `a` to `b`,
 * with both end caps. Every face counter-clockwise seen from outside.
 */
function prism(profile: readonly (readonly [number, number])[], a: V3, b: V3, across: V3, up: V3): number[][][] {
  const dir = sub3(b, a);
  const len = Math.hypot(...dir);
  if (len < 1e-9 || profile.length < 3) return [];
  const d = unit3(dir);
  const ring = (at: V3): V3[] => profile.map(([p, q]) => add3(at, add3(scale3(across, p), scale3(up, q))));
  const ra = ring(a);
  const rb = ring(b);
  const axisA = centroid(ra);
  const axisB = centroid(rb);
  const axisMid = scale3(add3(axisA, axisB), 0.5);
  const faces: V3[][] = [orientTo(ra, scale3(d, -1)), orientTo(rb, d)];
  for (let i = 0; i < ra.length; i++) {
    const j = (i + 1) % ra.length;
    const quad = [ra[i], ra[j], rb[j], rb[i]];
    faces.push(orientTo(quad, sub3(centroid(quad), axisMid)));
  }
  return faces.map((f) => f.map((p) => [p[0], p[1], p[2]]));
}

/** A slab of thickness `t` on a planar polygon, both faces fanned from the first corner (for convex outlines). */
function slab(poly: readonly V3[], t: number): number[][][] {
  const n = unit3(newell(poly));
  if (Math.hypot(...n) < 1e-9 || poly.length < 3) return [];
  const front = poly.map((p) => add3(p, scale3(n, t / 2)));
  const back = poly.map((p) => add3(p, scale3(n, -t / 2)));
  const mid = centroid(poly);
  const faces: V3[][] = [];
  for (let i = 1; i + 1 < poly.length; i++) {
    faces.push(orientTo([front[0], front[i], front[i + 1]], n));
    faces.push(orientTo([back[0], back[i], back[i + 1]], scale3(n, -1)));
  }
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    const quad = [back[i], back[j], front[j], front[i]];
    faces.push(orientTo(quad, sub3(centroid(quad), mid)));
  }
  return faces.map((f) => f.map((p) => [p[0], p[1], p[2]]));
}

/** A rectangle or a 16-sided circle in the profile's (across, up) frame, centred on 0. */
function profileOf(round: boolean, w: number, h: number): [number, number][] {
  if (round) return Array.from({ length: 16 }, (_, i) => [(w / 2) * Math.cos((i * 2 * Math.PI) / 16), (w / 2) * Math.sin((i * 2 * Math.PI) / 16)] as [number, number]);
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ];
}

/** The curtain-wall panel's outline in the part's frame, when its curtain wall stores one. */
function cwPanelOutline(read: ArchicadRead, part: PlacedObject): V3[] | null {
  const owner = part.owner;
  if (!owner) return null;
  for (const cw of read.structure.curtainWalls) {
    const panel = cw.panels.find((p) => p.guid === owner.guid);
    if (panel && panel.polygon && panel.polygon.length >= 3) return panel.polygon.map((p) => toLocal(p, part));
  }
  return null;
}

/**
 * A railing panel's share of its segment from a (0) to b (1), among the segment's panels `all`: the
 * panels with no place of their own (at the origin) split it evenly in file order; a placed panel runs
 * from where it stands to where the next placed one stands (the last to the segment's end).
 */
export function panelShare(part: PlacedObject, all: readonly PlacedObject[], a: Point3, b: Point3): [number, number] {
  const placedAt = (q: PlacedObject): boolean => Math.hypot(q.position.x, q.position.y) >= 1e-9;
  if (!placedAt(part)) {
    const placeless = all.filter((q) => !placedAt(q));
    const i = placeless.indexOf(part);
    return i < 0 ? [0, 1] : [i / placeless.length, (i + 1) / placeless.length];
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const along = (q: PlacedObject): number => (len2 > 0 ? Math.min(1, Math.max(0, ((q.position.x - a.x) * dx + (q.position.y - a.y) * dy) / len2)) : 0);
  const placed = all.filter(placedAt);
  const t = along(part);
  const next = placed.map(along).filter((u) => u > t + 1e-6).reduce((m, u) => Math.min(m, u), 1);
  return placed.length > 1 && next > t ? [t, next] : [0, 1];
}

/** The parts of the same railing segment that are built-in, of the same kind, in file order. */
function siblings(read: ArchicadRead, part: PlacedObject, r: Railing, k: number): PlacedObject[] {
  return read.libparts.objects.filter((q) => q.owner?.kind === part.owner?.kind && q.libPart?.fileName === part.libPart?.fileName && (ownValue(r.componentSegment, q.owner!.guid) === k));
}

/**
 * Bodies for Archicad's built-in railing and curtain-wall parts, which have no GDL: faces in metres
 * in the part's local coordinates (counter-clockwise from outside, closed), one body each. Null for a
 * part that is not one of these or whose place and sizes can't be found.
 *
 * A part stored at the origin has no place of its own in the file (its Symb is at 0,0 and its record
 * holds no position), so its body is laid in the project's frame on its segment: the local frame of
 * an origin Symb is the project's, so the segment's nodes are used as they are. A post stands at the
 * segment's start node; a panel takes its share of the segment (panelShare).
 */
export function builtinComponent(read: ArchicadRead, part: PlacedObject): { faces: number[][][]; material?: number }[] | null {
  const kind = part.owner?.kind;
  if (kind === "curtain wall panel") {
    const outline = cwPanelOutline(read, part);
    if (!outline) return null;
    return [{ faces: slab(outline, CW_PANEL_THICKNESS) }];
  }
  if (kind !== "railing post" && kind !== "rail" && kind !== "rail end" && kind !== "railing panel") return null;
  const r = railingOf(read, part);
  const top = r ? railingTop(r, part) : null;
  const round = num(part, "iProfile") === 2;
  const seg = r ? segmentOf(r, part) : null;
  const atOrigin = Math.hypot(part.position.x, part.position.y) < 1e-9;

  if (kind === "railing post") {
    const w = num(part, "ac_postWidth") ?? num(part, "ac_postThickness");
    const t = num(part, "ac_postThickness") ?? w;
    const height = top !== null ? top - part.position.z : num(part, "ZZYZX");
    if (w === null || t === null || height === null || height <= 0) return null;
    const base: V3 = seg && atOrigin ? toLocal(seg.a, part) : [0, 0, 0];
    base[2] = 0;
    return [{ faces: prism(profileOf(round, w, t), base, add3(base, [0, 0, height]), [1, 0, 0], [0, 1, 0]) }];
  }

  if (kind === "railing panel") {
    const thick = num(part, "ac_panelThickness");
    if (thick === null || !seg || top === null || !r) return null;
    const a = toLocal(seg.a, part);
    const b = toLocal(seg.b, part);
    // The panel's share of the segment (panelShare)
    const [t0, t1] = panelShare(part, siblings(read, part, r, seg.k), seg.a, seg.b);
    const p0: V3 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0, 0];
    const p1: V3 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1, 0];
    const across = unit3(cross3(sub3(b, a), [0, 0, 1]));
    const h = top - part.position.z;
    return [{ faces: prism([[-thick / 2, 0], [thick / 2, 0], [thick / 2, h], [-thick / 2, h]], p0, p1, across, [0, 0, 1]) }];
  }

  // A rail (or its end): the profile swept along its segment at the railing's height, or along its
  // length parameter at the origin when no segment is found.
  const w = num(part, "ac_railWidth");
  const h = num(part, "ac_railHeight") ?? w;
  if (w === null || h === null || w <= 0) return null;
  const zc = top !== null ? top - part.position.z : 0;
  if (seg) {
    const a = toLocal(seg.a, part);
    const b = toLocal(seg.b, part);
    const dir: V3 = [b[0] - a[0], b[1] - a[1], 0];
    const across = unit3(cross3(dir, [0, 0, 1]));
    // A rail end is a short piece at the segment's start, as wide as its section.
    const end: V3 = kind === "rail end" ? add3([a[0], a[1], zc], scale3(unit3(dir), w)) : [b[0], b[1], zc];
    return [{ faces: prism(profileOf(round, w, h), [a[0], a[1], zc], end, across, [0, 0, 1]) }];
  }
  return null;
}
