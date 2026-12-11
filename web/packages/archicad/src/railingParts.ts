// Railing parts drawn from the railing's own data when their scripts draw nothing. Archicad's Rail 27,
// Railing Post 27, Railing Panel 27 and their relatives run their scripts, but for many parts the
// scripts draw no body: a rail or post needs the railing's path and height the script reads from its
// globals (railingGlobals.ts), and a panel's and a connection's outline is not decoded at all. What is
// drawn here, in the part's own frame (origin at its position, x turned by its angle, z up, z = 0 at
// its position's z, metres):
//   rail         the railing's path for its segment (railingGlobals' RAIL_POLYLINE_GEOMETRY, plan only), as a
//                section of the part's own size (ac_railWidth x ac_railHeight, round for iProfile 2), its top
//                at the rail height;
//   railing post a section (ac_postWidth x ac_postThickness, round for iProfile 2) from the floor to the rail
//                height, standing where its Symb is placed (a baluster along its segment), or at its segment's
//                start node when the Symb is at the origin;
//   railing panel a sheet ac_panelThickness thick between its segment's two nodes, from PANEL_BOTTOM up to the
//                rail height (a segment's panels that have no place of their own split its length evenly);
//   rail end and railing connection: a short piece of ac_railWidth x ac_railHeight at its rail's height on the
//                railing node that owns it (CONNECTION_LENGTH into its segment for an end, half back and half on
//                for a connection); one no node owns, centred on the railing node its Symb lies by;
//   railing finish a rail end's cap: a FINISH_THICKNESS plate of ac_railendWidth x ac_railendHeight on its end's
//                node, at its rail's height, facing out of the railing.
//
// Heights. Each segment stores its railing height and each rail and handrail its own (structure.ts
// heightAfterId); a rail's top is at its height, a post and a panel reach their segment's
// (railingPartHeight; Archicad's usual 1 m where the file gives none). The railing's placement z is its
// storey's level, not a height above the floor, so it is not used. The panel's bottom is the guess
// PANEL_BOTTOM, 0.1 m.
//
// Not drawn: a rail or panel whose segment has a node the file doesn't give (an attached vertex, which
// stores no point; Hillside House's first railing has one, and most of Grow's stair railings), nor a post
// there that has no place of its own; a post or panel that isn't owned by a railing,
// and a rail end or connection that no node owns and that has no railing node by its Symb.

import type { Body as GdlBody } from "./gdl/runtime.ts";
import { componentHeight, ownValue, panelShare, partHeight, railingGlobals, railingPartHeight } from "./railingGlobals.ts";
import type { PlacedObject } from "./libparts.ts";
import type { ArchicadRead } from "./read.ts";
import type { Point3, Railing } from "./structure.ts";

type V3 = [number, number, number];

/** The guessed height of a panel's bottom above the floor, metres. */
export const PANEL_BOTTOM = 0.1;
/** The length of a rail end or connection piece along its own x axis, metres. */
export const CONNECTION_LENGTH = 0.1;
/** The thickness of a railing finish (a rail end's cap), metres. */
export const FINISH_THICKNESS = 0.005;
/** A railing node within this distance (plan, metres) of a Symb is the node the part meets. */
const MEET = 0.1;
/** A section's width and height when the part carries none, metres. */
const DEFAULT_SECTION = 0.04;
/** A panel's thickness when the part carries none, metres. */
const DEFAULT_PANEL_THICKNESS = 0.01;

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => (len(a) > 0 ? scale(a, 1 / len(a)) : [0, 0, 0]);
const UP: V3 = [0, 0, 1];

/** A numeric parameter of the part, or null. */
function num(part: PlacedObject, name: string): number | null {
  const p = part.params.find((q) => q.name.toLowerCase() === name.toLowerCase());
  return p && typeof p.value === "number" && Number.isFinite(p.value) ? p.value : null;
}

/** The surface of the part's building material: its bmat parameter naming its kind (bmatPost, bmatPanel…), else its first bmat that is not a fixing's; 0 when none. */
function surfaceOf(read: ArchicadRead, part: PlacedObject, kind: string): number {
  const bmats = part.params.filter((p) => /^bmat/i.test(p.name) && typeof p.value === "number" && Number.isFinite(p.value));
  const pick = bmats.find((p) => p.name.toLowerCase().includes(kind)) ?? bmats.find((p) => !/fixing/i.test(p.name));
  if (!pick) return 0;
  const materials = read.attributes?.buildingMaterials ?? [];
  return materials.find((b) => b.index === pick.value)?.surface ?? 0;
}

/** The railing whose parts include the part's owner element, or null. */
function railingOf(read: ArchicadRead, part: PlacedObject): Railing | null {
  const owner = part.owner;
  if (!owner) return null;
  return read.structure.railings.find((r) => ownValue(r.componentSegment, owner.guid) !== undefined || Object.values(r.parts).some((list) => list.includes(owner.guid))) ?? null;
}

/** A point's plan position in the part's frame: turned by the part's angle the other way. */
function toLocal(p: Point3, part: PlacedObject): [number, number] {
  const dx = p.x - part.position.x;
  const dy = p.y - part.position.y;
  const c = Math.cos(part.angle);
  const s = Math.sin(part.angle);
  return [c * dx + s * dy, -s * dx + c * dy];
}

/** A section's outline in its own (across, up) frame, centred on 0: a rectangle, or a 16-sided ellipse for a round one. */
function section(round: boolean, w: number, h: number): [number, number][] {
  if (round) return Array.from({ length: 16 }, (_, i) => [(w / 2) * Math.cos((i * Math.PI) / 8), (h / 2) * Math.sin((i * Math.PI) / 8)] as [number, number]);
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ];
}

/** Turns a polygon, if needed, so that its normal points the way `outward` says (Newell's normal). */
function orientTo(poly: V3[], outward: V3): V3[] {
  let n: V3 = [0, 0, 0];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    n = add(n, [(p[1] - q[1]) * (p[2] + q[2]), (p[2] - q[2]) * (p[0] + q[0]), (p[0] - q[0]) * (p[1] + q[1])]);
  }
  return dot(n, outward) < 0 ? poly.slice().reverse() : poly;
}

const centroid = (poly: readonly V3[]): V3 => scale(poly.reduce<V3>((s, p) => add(s, p), [0, 0, 0]), 1 / poly.length);

/**
 * A closed prism: the outline (across, up coordinates) swept from `a` to `b`, with both end caps; every
 * face counter-clockwise seen from outside. `across` and `up` are unit vectors square to the sweep.
 */
function sweep(outline: readonly [number, number][], a: V3, b: V3, across: V3, up: V3): V3[][] {
  const dir = sub(b, a);
  if (len(dir) < 1e-9 || outline.length < 3) return [];
  const d = unit(dir);
  const ring = (at: V3): V3[] => outline.map(([p, q]) => add(at, add(scale(across, p), scale(up, q))));
  const ra = ring(a);
  const rb = ring(b);
  const mid = scale(add(centroid(ra), centroid(rb)), 0.5);
  const faces: V3[][] = [orientTo(ra, scale(d, -1)), orientTo(rb, d)];
  for (let i = 0; i < ra.length; i++) {
    const j = (i + 1) % ra.length;
    const quad = [ra[i], ra[j], rb[j], rb[i]];
    faces.push(orientTo(quad, sub(centroid(quad), mid)));
  }
  return faces;
}

/** One closed body of the faces, in one surface. */
const body = (faces: V3[][], material: number): GdlBody[] => (faces.length ? [{ faces: faces.map((pts) => ({ pts, material })), closed: true }] : []);

/** The railing's node, if the file gives one, within MEET of a plan point, nearest first. */
function nodeNear(x: number, y: number, among: readonly (Point3 | null)[]): Point3 | null {
  let best: Point3 | null = null;
  let bestD = MEET;
  for (const n of among) {
    if (!n) continue;
    const d = Math.hypot(n.x - x, n.y - y);
    if (d <= bestD) (best = n), (bestD = d);
  }
  return best;
}

/** The segment k of a railing's part (its start node k, end node k+1), with both nodes the file gives; null otherwise. */
function segmentNodes(r: Railing, k: number): { a: Point3; b: Point3 } | null {
  const a = r.nodes[k];
  const b = r.nodes[k + 1];
  return a && b ? { a, b } : null;
}

/** The bodies of a railing part whose scripts draw nothing, in the part's frame (metres, z up, z = 0 at its position's z); [] when none can be drawn. */
export function railingPartBodies(read: ArchicadRead, part: PlacedObject): GdlBody[] {
  const kind = part.owner?.kind;
  if (kind === "rail") return rail(read, part);
  if (kind === "railing post") return post(read, part);
  if (kind === "railing panel") return panel(read, part);
  if (kind === "rail end" || kind === "railing connection") return connection(read, part);
  if (kind === "railing finish") return finish(read, part);
  return [];
}

/** A rail: the railing's path for its segment, from railingGlobals, as a section along it with its top at the rail height. */
function rail(read: ArchicadRead, part: PlacedObject): GdlBody[] {
  const g = railingGlobals(read, part);
  const poly = g?.get("RAIL_POLYLINE_GEOMETRY");
  if (!poly || typeof poly !== "object" || poly.kind !== "array" || poly.rows < 2) return [];
  const cols = poly.cols || 1;
  const at = (r: number): [number, number] => [Number(poly.data[r * cols]), Number(poly.data[r * cols + 1])];
  const [ax, ay] = at(0);
  const [bx, by] = at(poly.rows - 1);
  if (![ax, ay, bx, by].every(Number.isFinite)) return [];
  const w = num(part, "ac_railWidth") ?? DEFAULT_SECTION;
  const h = num(part, "ac_railHeight") ?? w;
  if (!(w > 0) || !(h > 0)) return [];
  const zc = railingPartHeight(read, part) - h / 2;
  const a: V3 = [ax, ay, zc];
  const b: V3 = [bx, by, zc];
  const across = unit(cross(sub(b, a), UP));
  const faces = sweep(section(num(part, "iProfile") === 2, w, h), a, b, across, UP);
  return body(faces, surfaceOf(read, part, "rail"));
}

/** A railing post or baluster: a section from the floor to the rail height, standing where its Symb is placed (at its segment's start node when that is the origin). */
function post(read: ArchicadRead, part: PlacedObject): GdlBody[] {
  const owner = part.owner;
  const r = railingOf(read, part);
  const k = r && owner ? ownValue(r.componentSegment, owner.guid) : undefined;
  if (!r || k === undefined) return [];
  // a post or baluster whose Symb has a place stands there (along its segment, or on a node), whatever the file gives
  // of the segment's nodes (a node attached to a stair or slab stores no point); one at the origin, at its
  // segment's start node
  const atOrigin = Math.hypot(part.position.x, part.position.y) < 1e-9;
  const seg = atOrigin ? segmentNodes(r, k) : null;
  if (atOrigin && !seg) return [];
  const [x, y] = seg ? toLocal(seg.a, part) : [0, 0];
  const w = num(part, "ac_postWidth") ?? num(part, "ac_postThickness") ?? DEFAULT_SECTION;
  const t = num(part, "ac_postThickness") ?? w;
  if (!(w > 0) || !(t > 0)) return [];
  const faces = sweep(section(num(part, "iProfile") === 2, w, t), [x, y, 0], [x, y, railingPartHeight(read, part)], [1, 0, 0], [0, 1, 0]);
  return body(faces, surfaceOf(read, part, "post"));
}

/** A railing panel: a sheet between its segment's two nodes, from PANEL_BOTTOM to the rail height. */
function panel(read: ArchicadRead, part: PlacedObject): GdlBody[] {
  const owner = part.owner;
  const r = railingOf(read, part);
  const k = r && owner ? ownValue(r.componentSegment, owner.guid) : undefined;
  if (!r || k === undefined) return [];
  const seg = segmentNodes(r, k);
  if (!seg) return [];
  // its share of the segment among the segment's panels (panelShare)
  const share = panelShare(part, read.libparts.objects.filter((q) => q.owner?.kind === "railing panel" && ownValue(r.componentSegment, q.owner.guid) === k), seg.a, seg.b);
  const [ax, ay] = toLocal(seg.a, part);
  const [bx, by] = toLocal(seg.b, part);
  const p0: V3 = [ax + (bx - ax) * share[0], ay + (by - ay) * share[0], 0];
  const p1: V3 = [ax + (bx - ax) * share[1], ay + (by - ay) * share[1], 0];
  const thick = num(part, "ac_panelThickness") ?? DEFAULT_PANEL_THICKNESS;
  const top = railingPartHeight(read, part);
  if (!(thick > 0) || !(top > PANEL_BOTTOM)) return [];
  const across = unit(cross(sub(p1, p0), UP));
  const outline: [number, number][] = [
    [-thick / 2, PANEL_BOTTOM],
    [thick / 2, PANEL_BOTTOM],
    [thick / 2, top],
    [-thick / 2, top],
  ];
  return body(sweep(outline, p0, p1, across, UP), surfaceOf(read, part, "panel"));
}

/**
 * A rail end or a railing connection: a short piece of its rail's section at its rail's height on the railing
 * node that owns it (Railing.nodeParts), whatever place its Symb was given (Water Educational Center's are
 * kilometres off, by the lead-in), along the railing there: an end runs CONNECTION_LENGTH into its segment, a
 * connection half of it back along the segment it joins and half on along the next. One that no node owns sits
 * on the railing node its Symb lies by (within MEET), along its own x axis.
 */
function connection(read: ArchicadRead, part: PlacedObject): GdlBody[] {
  const w = num(part, "ac_railWidth") ?? DEFAULT_SECTION;
  const h = num(part, "ac_railHeight") ?? w;
  if (!(w > 0) || !(h > 0)) return [];
  const outline = section(num(part, "iProfile") === 2, w, h);
  const material = surfaceOf(read, part, "rail");
  const owned = nodeOwning(read, part);
  if (owned) {
    const { r, k, node } = owned;
    const rail = ownValue(r.partRails, part.owner!.guid);
    const zc = (rail ? componentHeight(r, rail) : partHeight(r, part)) - h / 2;
    const [nx, ny] = toLocal(node, part);
    const at: V3 = [nx, ny, zc];
    // the plan direction from node i to node j, turned into the part's frame
    const along = (i: number, j: number): V3 | null => {
      const a = r.nodes[i];
      const b = r.nodes[j];
      if (!a || !b || Math.hypot(b.x - a.x, b.y - a.y) < 1e-9) return null;
      const [ax, ay] = toLocal(a, part);
      const [bx, by] = toLocal(b, part);
      return unit([bx - ax, by - ay, 0]);
    };
    const back = k > 0 ? along(k, k - 1) : null;
    const on = k + 1 < r.nodes.length ? along(k, k + 1) : null;
    const half = CONNECTION_LENGTH / 2;
    const piece = (d: V3, length: number): GdlBody[] => body(sweep(outline, at, add(at, scale(d, length)), unit(cross(d, UP)), UP), material);
    if (part.owner!.kind === "rail end") return piece(on ?? back ?? [1, 0, 0], CONNECTION_LENGTH);
    return back && on ? [...piece(back, half), ...piece(on, half)] : piece(on ?? back ?? [1, 0, 0], half);
  }
  const nodes = read.structure.railings.flatMap((r) => r.nodes);
  const node = nodeNear(part.position.x, part.position.y, nodes);
  if (!node) return [];
  const [nx, ny] = toLocal(node, part);
  const zc = railingPartHeight(read, part) - h / 2;
  const a: V3 = [nx - CONNECTION_LENGTH / 2, ny, zc];
  const b: V3 = [nx + CONNECTION_LENGTH / 2, ny, zc];
  return body(sweep(outline, a, b, [0, 1, 0], UP), material);
}

/**
 * A railing finish, a rail end's cap: a plate FINISH_THICKNESS thick of its own section (ac_railendWidth x
 * ac_railendHeight) on the node its rail end sits on, at its rail's height, facing out of the railing.
 */
function finish(read: ArchicadRead, part: PlacedObject): GdlBody[] {
  const owned = nodeOwning(read, part);
  if (!owned) return [];
  const { r, k, node } = owned;
  const w = num(part, "ac_railendWidth") ?? num(part, "ac_railWidth") ?? DEFAULT_SECTION;
  const h = num(part, "ac_railendHeight") ?? num(part, "ac_railHeight") ?? w;
  if (!(w > 0) || !(h > 0)) return [];
  const rail = ownValue(r.partRails, part.owner!.guid);
  const zc = (rail ? componentHeight(r, rail) : partHeight(r, part)) - h / 2;
  const [nx, ny] = toLocal(node, part);
  const at: V3 = [nx, ny, zc];
  // out of the railing: away from the next node (or from the one before, at the railing's last node)
  const other = r.nodes[k + 1] ?? r.nodes[k - 1];
  let out: V3 = [1, 0, 0];
  if (other && Math.hypot(other.x - node.x, other.y - node.y) > 1e-9) {
    const [ox, oy] = toLocal(other, part);
    out = unit([nx - ox, ny - oy, 0]);
  }
  return body(sweep(section(num(part, "iProfile") === 2, w, h), at, add(at, scale(out, FINISH_THICKNESS)), unit(cross(out, UP)), UP), surfaceOf(read, part, "rail"));
}

/** The railing and node that own a rail end or connection (Railing.nodeParts), when the node has a point. */
function nodeOwning(read: ArchicadRead, part: PlacedObject): { r: Railing; k: number; node: Point3 } | null {
  const owner = part.owner;
  if (!owner) return null;
  for (const r of read.structure.railings) {
    const k = ownValue(r.nodeParts, owner.guid);
    const node = k !== undefined ? r.nodes[k] : null;
    if (k !== undefined && node) return { r, k, node };
  }
  return null;
}
