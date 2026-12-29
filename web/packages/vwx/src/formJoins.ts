// How a wall says which walls it is joined to (68's aux 110 and 116, and its breaks), for the walls Rodeo made, from 2026 on.
//
// Vectorworks doesn't work a join out from where walls lie: moving one, or giving it a cap, squares the end that no join is
// recorded for. Rodeo wrote none and a cap at every end, so walls that met came apart (a user's Vectorworks 2026). What is
// written here is what 112 joins of five files Vectorworks 2026 and 2027 saved hold (FORMAT.md §7, "Wall joins"):
//
//   - a join is in both walls: a 110 in each, naming the other wall and the other's number for the join
//   - the break at the end that meets has no cap (flags 0), the join's number, and how far each face runs past the end
//   - the wall met along its side has a break there as wide as the wall that meets it
//   - a wall meeting another's side has its line run on to the line of the wall it meets; what is drawn stops at the face
//   - walls on two layers may be joined too; Rodeo draws none closed against another layer's
//   - each break's cut is kept as a polyline (116), when Vectorworks has drawn the wall. Where no file shows how that is
//     made up (walls of unlike thickness, a line off the middle, a slanted tee) the join is left without, as walls
//     Vectorworks brought from an older year are
//
// Only walls that Rodeo drew closed against each other are joined. A wall Vectorworks saved, or holding anything of its
// making, keeps the joins it has.

import { f64, setF64, setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import { attached, BOX, constant, dictionary, HEAD, maker, type Rect, real, rectOf, unpack } from "./formParts.ts";
import { type FormNode, tagOf, typeOf } from "./formTree.ts";
import type { Pt } from "./types.ts";
import { readWallBreaks, type WallBreak, type WallBreakList, type WallBreakSizes } from "./wallBreaks.ts";

const POLYGON = 5;
const GROUP = 11;
const INSTANCE = 15;
const POLYLINE = 21;
const DATA = 48;
const WALL = 68;
const LAYERS = 69;
const PLUGIN = 86;
const JOIN = 110;
const CUT = 116;

const NAME = 0x1a;
const CONTROL = 0x9e;
const TOP = 0xc7;
const BOTTOM = 0xcf;
/** which piece of a wall's plan a polygon is: 6 the whole wall's outline */
const PIECE = 0x63;
const OUTLINE = 6;

/** The first year whose files show a join. */
const OLDEST = 2026;
/** a wall's breaks in 2026 and 2027 */
const SIZES: WallBreakSizes = { cap: 607, half: 599, peak: NaN, symbolBase: 611, symbolPer: 88, comp69Base: 84, comp69Stride: 296 };
const LAYER_BLOCK = 0x54;
const LAYER_STRIDE = 296;

const HALF = 2;
const CAP = 4;
const CAPPED = 0x20;
/** a break in the wall's right side */
const RIGHT_SIDE = 0x80;

/** kinds of join */
const CORNER = 14;
const TEE = 15;
/** which of a wall's ends one is at */
const START = 1;
const END = 2;
const SIDE = -2;

/** what a break along a wall's side holds after its kind, up to its width */
const SIDE_BREAK = unpack("01(90)01(89)01(179)0102(45)01(25)01(17)01(25)01(61)010001ffff(14)01(3)01(7)");
const CUT_LOOK = unpack("02(3)0200010100010101000164640000000001(3)");
const NO_BOUNDS = unpack("54444d4405006c646f6d00000600(4)0c(9)");

const NEAR = 0.05;
const LEAST_TURN = Math.sin((10 * Math.PI) / 180);
const LEAST_TEE = Math.sin((15 * Math.PI) / 180);

interface Ends {
  readonly left: number;
  readonly right: number;
}

interface Wall {
  readonly node: FormNode;
  readonly list: WallBreakList;
  start: Pt;
  end: Pt;
  readonly u: Pt;
  length: number;
  /** across the wall from its line, to the left positive: its faces, and each edge of its layers from left to right */
  readonly edges: readonly number[];
  readonly left: number;
  readonly right: number;
  readonly core: number;
  readonly low: number;
  readonly high: number;
  /** how far its outline runs past its line's start and end on each face, along the wall */
  readonly cuts: Readonly<Record<1 | 2, Ends>>;
}

interface Meeting {
  readonly wall: Wall;
  readonly other: Wall;
  readonly kind: number;
  /** START, END or SIDE */
  readonly at: 1 | 2 | -2;
  /** whether it is the first of the two */
  readonly first: boolean;
  /** along the wall, for SIDE */
  off: number;
  readonly rightSide: boolean;
  /** how far each face runs past the end; for SIDE the width in `right` */
  readonly cut: Ends;
  /** the 116's points: x along the wall from the end or the break, y across it. null where no file shows them */
  readonly points: readonly Pt[] | null;
  /** for a tee whose cut is drawn: the edge the two walls share, from the meeting wall's left to its right */
  readonly edge: readonly [Pt, Pt] | null;
  partner: Meeting | null;
  number: number;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= NEAR;
const along = (w: Wall, p: Pt): number => (p.x - w.start.x) * w.u.x + (p.y - w.start.y) * w.u.y;
const across = (w: Wall, p: Pt): number => (p.y - w.start.y) * w.u.x - (p.x - w.start.x) * w.u.y;
const at = (w: Wall, s: number, t: number): Pt => ({ x: w.start.x + s * w.u.x - t * w.u.y, y: w.start.y + s * w.u.y + t * w.u.x });
const pointAt = (w: Wall, end: 1 | 2): Pt => (end === START ? w.start : w.end);
const overlap = (a: Wall, b: Wall): boolean => Math.min(a.high, b.high) - Math.max(a.low, b.low) > 1;

/** Whether anything in a wall is Vectorworks' own; what stands in it or is recorded of it isn't the wall's. */
function theirs(n: FormNode): boolean {
  if (maker(n.data) === "vectorworks") return true;
  return n.aux.some((a) => typeOf(a.data) !== DATA && theirs(a)) || n.members.some((m) => typeOf(m.data) !== PLUGIN && typeOf(m.data) !== INSTANCE && theirs(m));
}

/** The points of a wall's outlines. */
function outlineOf(n: FormNode): Pt[] {
  const out: Pt[] = [];
  for (const m of n.members) {
    const d = m.data;
    if (typeOf(d) !== POLYGON || d[PIECE] !== OUTLINE) continue;
    for (let i = 0; i < u16(d, 0x8e) && 0xa0 + 16 * i <= d.length; i++) out.push({ x: f64(d, 0x98 + 16 * i), y: f64(d, 0x90 + 16 * i) });
  }
  return out;
}

function readWall(n: FormNode): Wall | null {
  const d = n.data;
  const layers = n.aux.find((a) => typeOf(a.data) === LAYERS)?.data;
  if (!layers || d.length < 0x200) return null;
  const count = u16(layers, HEAD);
  if (count < 1 || layers.length < LAYER_BLOCK + LAYER_STRIDE * count) return null;
  const list = readWallBreaks(d, count, SIZES);
  if (!list) return null;
  const start = { x: f64(d, CONTROL + 8), y: f64(d, CONTROL) };
  const end = { x: f64(d, CONTROL + 24), y: f64(d, CONTROL + 16) };
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (!(length > 1 && real(length))) return null;
  const block = (i: number): number => LAYER_BLOCK + LAYER_STRIDE * i;
  const edges = [f64(layers, block(0) + 0x98), ...Array.from({ length: count }, (_, i) => f64(layers, block(i) + 0xa0))];
  const [left, right] = [edges[0], edges[count]];
  if (!(left - right > NEAR && real(left) && real(right))) return null;
  const core = Array.from({ length: count }, (_, i) => i).find((i) => u16(layers, block(i) + 0x80) !== 0) ?? 0;
  const u = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
  const wall = { node: n, list, start, end, u, length, edges, left, right, core, low: f64(d, BOTTOM), high: f64(d, TOP) };
  const cuts = { [START]: { left: Infinity, right: Infinity }, [END]: { left: -Infinity, right: -Infinity } };
  for (const p of outlineOf(n)) {
    const s = along(wall as unknown as Wall, p);
    const t = across(wall as unknown as Wall, p);
    for (const [side, face] of [["left", left], ["right", right]] as const) {
      if (!near(t, face)) continue;
      cuts[START][side] = Math.min(cuts[START][side], s);
      cuts[END][side] = Math.max(cuts[END][side], s - length);
    }
  }
  if (![START, END].every((e) => real(cuts[e as 1 | 2].left) && real(cuts[e as 1 | 2].right))) return null;
  return { ...wall, cuts };
}

// ---- which walls meet ------------------------------------------------------------------------------------------

/** A wall as one walks along it to the end `at`, or away from it: which way that goes, and its layers' edges from the left. */
function walked(w: Wall, end: 1 | 2, away: boolean): { u: Pt; edges: readonly number[] } {
  const forward = (end === END) !== away;
  return forward ? w : { u: { x: -w.u.x, y: -w.u.y }, edges: w.edges.map((e) => -e).reverse() };
}

/** How far past the end of a wall its line at `a` across it reaches the one at `b` across the other, whose direction is `turn` from it. */
const reach = (a: number, b: number, turn: { sin: number; cos: number }): number => (a * turn.cos - b) / turn.sin;
const turnOf = (a: Pt, b: Pt): { sin: number; cos: number } => ({ sin: a.x * b.y - a.y * b.x, cos: a.x * b.x + a.y * b.y });
const middle = (w: Wall): boolean => Math.abs(w.left + w.right) < 1e-6;

/** The cut of wall `w`, ending at `end`, whose layers' edges run `ends[i]` past it; `far` the furthest any of its faces reaches. */
function cutPoints(w: Wall, ends: readonly number[], far: number): Pt[] {
  const width = w.left - w.right;
  const last = w.edges.length - 1;
  return [{ x: far, y: width }, ...w.edges.map((y, i) => ({ x: ends[i], y })), { x: ends[last], y: w.edges[last] }, { x: far, y: -width }];
}

/** The two walls that end at one point and are cut against each other there, or null. */
function corner(a: Wall, aEnd: 1 | 2, b: Wall, bEnd: 1 | 2): [Meeting, Meeting] | null {
  if (!overlap(a, b)) return null;
  const side = (w: Wall, end: 1 | 2, o: Wall, oEnd: 1 | 2, first: boolean): Meeting | null => {
    const to = walked(w, end, false);
    const from = walked(o, oEnd, true);
    const turn = turnOf(to.u, from.u);
    if (Math.abs(turn.sin) < LEAST_TURN) return null;
    const outward = end === END ? 1 : -1;
    const meets = (e: number, f: number): number => outward * reach(e, f, turn);
    const last = to.edges.length - 1;
    const facing = [meets(to.edges[0], from.edges[0]), meets(to.edges[last], from.edges[from.edges.length - 1])];
    // the wall's own left first
    const own = (ends: readonly number[]): Ends => (end === END ? { left: ends[0], right: ends[1] } : { left: ends[1], right: ends[0] });
    const drawn = (c: Ends): boolean => near(w.cuts[end].left, c.left) && near(w.cuts[end].right, c.right);
    // walls of unlike thickness are cut where their faces cross, or, by the Wall tool, along the middle of the corner
    const crossing = own(facing);
    const mitre = own([meets(to.edges[0], to.edges[0]), meets(to.edges[last], to.edges[last])]);
    if (!drawn(crossing) && !drawn(mitre)) return null;
    const cut = drawn(crossing) ? crossing : mitre;
    // the same layers run round the corner; two walls laid toward each other name them from opposite sides, which no file here shows
    const alike = middle(w) && to.edges.length === from.edges.length && to.edges.every((e, i) => near(e, from.edges[i])) && (end !== oEnd || to.edges.length === 2);
    let points: Pt[] | null = null;
    if (alike) {
      const ends = to.edges.map((e, i) => meets(e, from.edges[i]));
      const all = [to.edges[0], to.edges[last]].flatMap((e) => [from.edges[0], from.edges[last]].map((f) => outward * meets(e, f)));
      points = cutPoints(w, end === END ? ends : [...ends].reverse(), outward * Math.max(...all));
    }
    return { wall: w, other: o, kind: CORNER, at: end, first, off: 0, rightSide: false, cut, points, edge: null, partner: null, number: 0 };
  };
  const one = side(a, aEnd, b, bEnd, true);
  const two = one && side(b, bEnd, a, aEnd, false);
  return two && [one, two];
}

/** Wall `a` ending on the side of `b` and cut along it, or null. */
function tee(a: Wall, aEnd: 1 | 2, b: Wall): [Meeting, Meeting] | null {
  if (!overlap(a, b)) return null;
  const turn = turnOf(b.u, a.u);
  if (Math.abs(turn.sin) < LEAST_TEE) return null;
  const p = pointAt(a, aEnd);
  // the side it comes from
  const fromLeft = across(b, pointAt(a, aEnd === START ? END : START)) > across(b, p);
  const face = fromLeft ? b.left : b.right;
  const t = across(b, p);
  if (!near(t, face) && !near(t, 0)) return null;
  const outward = aEnd === END ? 1 : -1;
  // where its line meets the other's
  const beyond = -t / turn.sin;
  if (outward * beyond < -NEAR) return null;
  const corners = [a.left, a.right].map((e, i) => {
    const cut = a.cuts[aEnd][i === 0 ? "left" : "right"];
    return at(a, (aEnd === END ? a.length : 0) + cut, e);
  });
  if (!corners.every((c) => near(across(b, c), face) && along(b, c) > NEAR && along(b, c) < b.length - NEAR)) return null;
  const off = along(b, p) + (beyond * turn.cos);
  const cut = { left: a.cuts[aEnd].left - beyond, right: a.cuts[aEnd].right - beyond };
  const [l, r] = corners.map((c) => along(b, c) - off);
  const square = Math.abs(turn.cos) < 1e-6 && middle(a) && middle(b) && a.edges.length === 2 && b.edges.length === 2 && a.low >= b.low - NEAR && a.high <= b.high + NEAR;
  const far = Math.max(Math.abs(b.left), Math.abs(b.right));
  const mine: Meeting = {
    wall: a, other: b, kind: TEE, at: aEnd, first: true, off: 0, rightSide: false, cut,
    points: square ? cutPoints(a, [cut.left, cut.right], outward * far) : null,
    edge: square ? [{ x: cut.left, y: a.left }, { x: cut.right, y: a.right }] : null,
    partner: null, number: 0,
  };
  const its: Meeting = {
    wall: b, other: a, kind: TEE, at: SIDE, first: false, off, rightSide: !fromLeft, cut: { left: 0, right: Math.abs(l - r) },
    points: square ? [l, l, r, r, r].map((x) => ({ x, y: face })) : null,
    edge: square ? [{ x: l, y: face }, { x: r, y: face }] : null,
    partner: null, number: 0,
  };
  return [mine, its];
}

/** The walls of one layer or group that meet, each pair as its two halves. */
function meetings(walls: readonly Wall[]): [Meeting, Meeting][] {
  const out: [Meeting, Meeting][] = [];
  const cells = new Map<string, { wall: Wall; end: 1 | 2; p: Pt }[]>();
  const ends = walls.flatMap((wall) => ([START, END] as const).map((end) => ({ wall, end, p: pointAt(wall, end) })));
  const cell = (p: Pt, dx: number, dy: number): string => `${Math.floor(p.x) + dx},${Math.floor(p.y) + dy}`;
  for (const e of ends) cells.set(cell(e.p, 0, 0), [...(cells.get(cell(e.p, 0, 0)) ?? []), e]);
  const taken = new Set<object>();
  for (const e of ends) {
    if (taken.has(e)) continue;
    const here = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].flatMap((dy) => cells.get(cell(e.p, dx, dy)) ?? [])).filter((o) => o.wall !== e.wall && Math.hypot(o.p.x - e.p.x, o.p.y - e.p.y) <= NEAR && overlap(o.wall, e.wall));
    if (here.length === 0) continue;
    taken.add(e);
    // three or more at a point are joined in twos, in an order no record of Rodeo's tells
    if (here.length > 1) continue;
    const pair = corner(e.wall, e.end, here[0].wall, here[0].end);
    if (!pair) continue;
    taken.add(here[0]);
    out.push(pair);
  }
  const boxes = walls.map((w) => {
    const half = Math.max(Math.abs(w.left), Math.abs(w.right)) + 1;
    return [Math.min(w.start.x, w.end.x) - half, Math.min(w.start.y, w.end.y) - half, Math.max(w.start.x, w.end.x) + half, Math.max(w.start.y, w.end.y) + half];
  });
  for (const e of ends) {
    if (taken.has(e)) continue;
    const met = walls.flatMap((w, i) => {
      const [x0, y0, x1, y1] = boxes[i];
      if (w === e.wall || e.p.x < x0 || e.p.x > x1 || e.p.y < y0 || e.p.y > y1) return [];
      const pair = tee(e.wall, e.end, w);
      return pair ? [pair] : [];
    });
    if (met.length === 1) out.push(met[0]);
  }
  return out;
}

// ---- what a wall says of them ----------------------------------------------------------------------------------

/** What a wall already says of a join, to compare. */
const sayingOf = (kind: number, end: number, other: number, off: number, cut: Ends): string =>
  [kind, end, other, end === SIDE ? Math.round(off * 10) : 0, Math.round(cut.left * 10) || 0, Math.round(cut.right * 10) || 0].join(" ");

function said(w: Wall): string[] {
  const d = w.node.data;
  const out: string[] = [];
  const joins = w.node.aux.filter((a) => typeOf(a.data) === JOIN).map((a) => a.data);
  for (const b of w.list.breaks) {
    const number = u32(d, b.at + 16);
    if (!number) continue;
    const j = joins.find((x) => u16(x, HEAD) === number);
    if (!j) return ["?"];
    const tail = b.at + b.size;
    const cut = b.kind === HALF ? { left: 0, right: f64(d, tail - 8) } : { left: f64(d, tail - 8), right: f64(d, tail - 16) };
    out.push(sayingOf(u16(j, HEAD + 2), (u16(j, HEAD + 0x14) << 16) >> 16, u32(j, HEAD + 4), b.off, cut));
  }
  return joins.length === out.length ? out.sort() : ["?"];
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let to = 0;
  for (const p of parts) {
    out.set(p, to);
    to += p.length;
  }
  return out;
}

/** The record of a cut, named `name`. */
function cutRecord(name: number, points: readonly Pt[], edge: readonly [Pt, Pt] | null, low: number, high: number, u: Pt, corner: boolean): FormNode {
  const body = new Uint8Array(0x40 + 36 * points.length);
  body.set(CUT_LOOK);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  [Math.max(...ys), Math.min(...xs), Math.min(...ys), Math.max(...xs)].forEach((v, i) => setF64(body, BOX - HEAD + 8 * i, v));
  body.set([1, 1], 0x3c);
  setU16(body, 0x3e, points.length);
  points.forEach((p, i) => {
    setF64(body, 0x40 + 36 * i, p.y);
    setF64(body, 0x48 + 36 * i, p.x);
  });
  // the wall's right face, before the point it has twice
  if (corner) body[0x40 + 36 * (points.length - 3) + 16] = 0x80;
  const out = attached(CUT, body);
  out.data[0x1f] = 0;
  setU16(out.data, NAME, name);
  out.aux = [constant(NO_BOUNDS)];
  if (edge) out.aux.push(edgeRecord(edge, low, high, u));
  return out;
}

const FAR = 1e100;

/** The edge a tee's two walls share ("ndle"): its ends at the foot and the top, twice, and a point never set, turned as the wall is. */
function edgeRecord([a, b]: readonly [Pt, Pt], low: number, high: number, u: Pt): FormNode {
  const body = new Uint8Array(282);
  body.set(unpack("54444d4405006e646c6501000401000001000c(9)16000100"));
  let to = 34;
  const point = (x: number, y: number, z: number): void => {
    [x, y, z].forEach((v, i) => setF64(body, to + 8 * i, v));
    to += 24;
  };
  for (let twice = 0; twice < 2; twice++) for (const z of [low, high]) for (const p of [a, b]) point(p.x, p.y, z);
  to += 2;
  for (let twice = 0; twice < 2; twice++) point(FAR * (u.x - u.y), FAR * (u.y + u.x), 0);
  return constant(body);
}

/** Which layers meet which ("ndoc"): the core's first, then the rest in their order. */
function pairsRecord(kind: number, first: boolean, layers: number, core: number): FormNode {
  const body = new Uint8Array(40 + 12 * layers);
  body.set(unpack("54444d4405006e646f630100(4)01000c(9)1000"));
  setU32(body, 12, 18 + 12 * layers);
  setU16(body, 30, layers);
  const order = [core, ...Array.from({ length: layers }, (_, i) => i).filter((i) => i !== core)];
  order.forEach((layer, i) => {
    const to = 32 + 12 * i;
    body[to + 3] = first ? 0 : 1;
    setU16(body, to + 4, kind);
    setU16(body, to + 6, layer);
    setU16(body, to + 8, layer);
  });
  return constant(body);
}

function joinRecord(m: Meeting): FormNode {
  const body = new Uint8Array(40);
  setU16(body, 0, m.number);
  setU16(body, 2, m.kind);
  setU32(body, 4, u16(m.other.node.data, NAME));
  setU32(body, 8, m.partner!.number);
  setU16(body, 0x12, m.first ? 1 : 2);
  setU16(body, 0x14, m.at & 0xffff);
  const out = attached(JOIN, body);
  out.data.fill(0, 0x38, 0x48);
  if (m.points) out.aux = [pairsRecord(m.kind, m.first, m.wall.edges.length - 1, m.wall.core)];
  return out;
}

/** Runs a wall's line on by `by` past `end`, to the line of the wall it meets. */
function runOn(w: Wall, end: 1 | 2, by: number): void {
  const p = pointAt(w, end);
  const to = { x: p.x + by * w.u.x, y: p.y + by * w.u.y };
  const n = w.node;
  setF64(n.data, CONTROL + (end === START ? 0 : 16), to.y);
  setF64(n.data, CONTROL + (end === START ? 8 : 24), to.x);
  if (end === START) {
    // everything along the wall is measured from its start
    for (const b of w.list.breaks) if (b.kind !== CAP) setF64(n.data, b.at, b.off - by);
    w.start = to;
  } else w.end = to;
  w.length = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
  const around = ([l, t, r, b]: Rect): Rect => [Math.min(l, to.x), Math.max(t, to.y), Math.max(r, to.x), Math.min(b, to.y)];
  const put = (d: Uint8Array, [l, t, r, b]: Rect): void => [t, l, b, r].forEach((v, i) => setF64(d, BOX + 8 * i, v));
  const rect = around(rectOf(n.data));
  if (rect.every(real)) {
    put(n.data, rect);
    n.aux = n.aux.map((a) => (tagOf(a.data) === "ldom" ? dictionary("ldom", [[2, rect]]) : a));
  }
  const line = n.members.find((m) => typeOf(m.data) === POLYLINE && m.data.length === 0xd8 && u16(m.data, 0x8e) === 2);
  if (!line) return;
  line.data = line.data.slice();
  [w.start, w.end].forEach((q, i) => {
    setF64(line.data, 0x90 + 36 * i, q.y);
    setF64(line.data, 0x98 + 36 * i, q.x);
  });
  const ends: Rect = [Math.min(w.start.x, w.end.x), Math.max(w.start.y, w.end.y), Math.max(w.start.x, w.end.x), Math.min(w.start.y, w.end.y)];
  put(line.data, ends);
  line.aux = line.aux.map((a) => (tagOf(a.data) === "ldom" ? dictionary("ldom", [[0, ends]]) : a));
}

/** Writes a wall's breaks and joins again, its joins being `own`. */
function rewrite(w: Wall, own: readonly Meeting[], fresh: () => number): void {
  const n = w.node;
  const d = n.data;
  const head = d.subarray(0, w.list.countAt);
  const cuts = new Map(own.filter((m) => m.points).map((m) => [m, fresh()] as const));
  const say = (block: Uint8Array, m: Meeting): void => {
    setU32(block, 12, cuts.get(m) ?? 0);
    setU32(block, 16, m.number);
  };
  const ends = (b: WallBreak, end: 1 | 2): Uint8Array => {
    const block = d.slice(b.at, b.at + b.size);
    const m = own.find((o) => o.at === end);
    if (!m && !u32(block, 16)) return block;
    setU16(block, 8, m ? 0 : CAPPED);
    setU32(block, 12, 0);
    setU32(block, 16, 0);
    setF64(block, block.length - 16, m ? m.cut.right : 0);
    setF64(block, block.length - 8, m ? m.cut.left : 0);
    if (m) say(block, m);
    return block;
  };
  const sides = own.filter((m) => m.at === SIDE).map((m) => {
    const block = new Uint8Array(SIZES.half + 4);
    setF64(block, 0, m.off);
    setU16(block, 8, m.rightSide ? RIGHT_SIDE : 0);
    block[10] = HALF;
    say(block, m);
    block.set(SIDE_BREAK, 24);
    setF64(block, block.length - 8, m.cut.right);
    return { off: m.off, block };
  });
  const breaks = w.list.breaks;
  const inner = breaks.filter((b) => b.kind !== CAP && !(b.kind === HALF && u32(d, b.at + 16))).map((b) => ({ off: f64(d, b.at), block: d.slice(b.at, b.at + b.size) }));
  const all = [ends(breaks[0], START), ...[...inner, ...sides].sort((a, b) => a.off - b.off).map((b) => b.block), ends(breaks[breaks.length - 1], END)];
  const count = new Uint8Array(2);
  setU16(count, 0, all.length);
  n.data = joined([head, count, ...all]);
  setU64(n.data, 0, BigInt(n.data.length));
  const records = [...own].sort((a, b) => b.number - a.number).flatMap((m) => {
    const name = cuts.get(m);
    const tall = m.kind === TEE ? (m.first ? w : m.other) : w;
    return [...(name === undefined ? [] : [cutRecord(name, m.points!, m.edge, tall.low, tall.high, w.u, m.at !== SIDE)]), joinRecord(m)];
  });
  const rest = n.aux.filter((a) => typeOf(a.data) !== JOIN && typeOf(a.data) !== CUT);
  const after = rest.findIndex((a) => typeOf(a.data) === GROUP) + 1;
  n.aux = [...rest.slice(0, after), ...records, ...rest.slice(after)];
}

/** Records the joins of the walls Rodeo made in one list of objects. `names` are those of all the drawing's walls. */
function joinWalls(nodes: readonly FormNode[], names: ReadonlySet<number>, fresh: () => number): void {
  const walls = nodes.flatMap((n) => (typeOf(n.data) === WALL && !theirs(n) ? readWall(n) ?? [] : []));
  if (!walls.length) return;
  // a wall joined to one that isn't among them was joined in Vectorworks
  const partners = (w: Wall): number[] => w.node.aux.filter((a) => typeOf(a.data) === JOIN).map((a) => u32(a.data, HEAD + 4)).filter((k) => names.has(k));
  let loose = walls;
  for (let before = Infinity; loose.length < before; ) {
    before = loose.length;
    const among = new Set(loose.map((w) => u16(w.node.data, NAME)));
    loose = loose.filter((w) => partners(w).every((k) => among.has(k)));
  }
  const pairs = meetings(loose);
  const own = new Map<Wall, Meeting[]>(loose.map((w) => [w, []]));
  for (const [a, b] of pairs) {
    a.partner = b;
    b.partner = a;
    for (const m of [a, b]) {
      own.get(m.wall)!.push(m);
      m.number = own.get(m.wall)!.length;
    }
  }
  const nameOf = (w: Wall): number => u16(w.node.data, NAME);
  const holds = (w: Wall): boolean => {
    const wants = own.get(w)!.map((m) => sayingOf(m.kind, m.at, nameOf(m.other), m.off, m.cut)).sort();
    const says = said(w);
    return wants.length === says.length && wants.every((s, i) => s === says[i]);
  };
  if (loose.every(holds)) return;
  for (const w of loose) {
    if (!own.get(w)!.length && !w.node.aux.some((a) => typeOf(a.data) === JOIN)) continue;
    w.node.data = w.node.data.slice();
    if (!nameOf(w)) setU16(w.node.data, NAME, fresh());
  }
  for (const [m] of pairs) {
    if (m.kind !== TEE) continue;
    const by = -across(m.other, pointAt(m.wall, m.at as 1 | 2)) / turnOf(m.other.u, m.wall.u).sin;
    if (Math.abs(by) <= 1e-9) continue;
    runOn(m.wall, m.at as 1 | 2, by);
    if (m.at === START) for (const o of own.get(m.wall)!) if (o.at === SIDE) o.off -= by;
  }
  for (const w of loose) if (own.get(w)!.length || w.node.aux.some((a) => typeOf(a.data) === JOIN)) rewrite(w, own.get(w)!, fresh);
}

/** Records which of the drawing's walls are joined to which. `fresh` gives a name index no record has. */
export function completeJoins(form: { document: readonly FormNode[]; layers: readonly FormNode[] }, year: number, fresh: () => number): void {
  if (year < OLDEST) return;
  const lists: (readonly FormNode[])[] = [];
  const names = new Set<number>();
  const visit = (nodes: readonly FormNode[]): void => {
    let walls = 0;
    for (const n of nodes) {
      if (typeOf(n.data) !== WALL) visit(n.members);
      else if (++walls) names.add(u16(n.data, NAME));
    }
    if (walls > 0) lists.push(nodes);
  };
  visit(form.document);
  visit(form.layers);
  for (const nodes of lists) joinWalls(nodes, names, fresh);
}

/** What is wrong with what the drawing's walls say of their joins. */
export function joinFaults(form: { document: readonly FormNode[]; layers: readonly FormNode[] }, year: number): string[] {
  const out = new Set<string>();
  const walls = new Map<number, FormNode>();
  const all: FormNode[] = [];
  const visit = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      if (typeOf(n.data) !== WALL) visit(n.members);
      else {
        all.push(n);
        walls.set(u16(n.data, NAME), n);
      }
    }
  };
  visit(form.document);
  visit(form.layers);
  const joinsOf = (n: FormNode): Uint8Array[] => n.aux.filter((a) => typeOf(a.data) === JOIN).map((a) => a.data);
  for (const n of all) {
    const joins = joinsOf(n);
    const name = u16(n.data, NAME);
    for (const j of joins) {
      const kind = u16(j, HEAD + 2);
      if (kind !== CORNER && kind !== TEE) continue;
      const other = walls.get(u32(j, HEAD + 4));
      const back = other && joinsOf(other).find((o) => u16(o, HEAD) === u32(j, HEAD + 8));
      if (!name || !back || u32(back, HEAD + 4) !== name || u16(back, HEAD + 2) !== kind || u32(back, HEAD + 8) !== u16(j, HEAD)) out.add("a wall is joined to one that isn't joined to it");
    }
    const layers = n.aux.find((a) => typeOf(a.data) === LAYERS)?.data;
    const list = year >= OLDEST && layers ? readWallBreaks(n.data, u16(layers, HEAD), SIZES) : null;
    for (const b of list?.breaks ?? []) {
      const [cut, number] = [u32(n.data, b.at + 12), u32(n.data, b.at + 16)];
      if (number && !joins.some((j) => u16(j, HEAD) === number) && !theirs(n)) out.add("a wall's break names a join the wall hasn't");
      if (cut && !n.aux.some((a) => typeOf(a.data) === CUT && u16(a.data, NAME) === cut)) out.add("a wall's break names a cut the wall hasn't");
      if (number && b.kind === CAP && b.flags & CAPPED) out.add("a wall has a cap where it is joined");
    }
  }
  return [...out];
}
