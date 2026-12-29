// Arcs and circles (type 6) as Vectorworks keeps them.
//
// All 6,334 arcs of 389 files Vectorworks 2021 to 2027 saved agree (FORMAT.md §4, type 6): the sweep at +0xc8 is never below
// zero (clockwise, as QuickDraw counts), +0x90 holds the point where it stops and +0xa0 the one where it starts, the box is
// that of what is drawn, with the centre too when the arc is filled, and the last two bytes say how much of a turn it is.
// Rodeo keeps an arc as it was drawn, either way round, with the whole circle's box and nothing in those bytes, and
// Vectorworks 2026 drew a door's 45° swing as the rest of the circle (December 2026).
//
// An ellipse, which Vectorworks keeps as an oval (type 4) and Rodeo as a type 6 with a box that isn't square, is left alone.

import { f64, setF64, setU16, u16 } from "./bytes.ts";
import { BOX, NO_RECT, real, type Rect, rectOf, union } from "./formParts.ts";
import { type Form, type FormNode, tagOf, typeOf } from "./formTree.ts";

const ARC = 6;
const GROUP = 11;
const PLUGIN = 86;
const MARKERS = 125;
/** the length of an arc's record from 2018 on */
const LENGTH = 0xd2;
const FILL = 0x64;
const STOP = 0x90;
const START = 0xa0;
const CENTRE = 0xb0;
const START_ANGLE = 0xc0;
const SWEEP = 0xc8;
const TURN = 0xd0;
const MATRIX = 0xf0;
const MARKER_AT = 0x50;
const MARKER_SIZE = 10;

const WHOLE = 0xc002;
const PART = 0x8003;
/** more than half a turn; at half a turn either is seen */
const MOST = 0x8002;

interface Arc {
  /** the centre, y first as in the record */
  readonly y: number;
  readonly x: number;
  readonly radius: number;
  /** QuickDraw's: degrees from 12 o'clock, clockwise */
  readonly start: number;
  readonly sweep: number;
}

const near = (a: number, b: number, size: number): boolean => Math.abs(a - b) <= 1e-6 * Math.max(size, 1);

/** The arc of a record, or null for an ellipse, or one with no size. */
function arcOf(d: Uint8Array): Arc | null {
  if (typeOf(d) !== ARC || d.length !== LENGTH) return null;
  const [y, x, start, sweep] = [f64(d, CENTRE), f64(d, CENTRE + 8), f64(d, START_ANGLE), f64(d, SWEEP)];
  const box = rectOf(d);
  if (box === NO_RECT || ![y, x, start, sweep].every(real) || sweep === 0) return null;
  const [left, top, right, bottom] = box;
  const size = Math.max(right - left, top - bottom) / 2;
  const round = near(right - left, top - bottom, size);
  const centred = near(left + right, 2 * x, size) && near(top + bottom, 2 * y, size);
  if (centred && !round) return null;
  if (Math.abs(sweep) >= 360) return centred && size > 0 ? { y, x, radius: size, start, sweep } : null;
  const ends = [STOP, START].map((at) => Math.hypot(f64(d, at) - y, f64(d, at + 8) - x));
  return ends[0] > 0 && ends.every(real) && near(ends[0], ends[1], ends[0]) ? { y, x, radius: ends[0], start, sweep } : null;
}

const pointAt = (a: Arc, degrees: number): readonly [y: number, x: number] => {
  const quarter = ((degrees % 360) + 360) % 360;
  // a quarter turn to the bit, so a box lies on the circle's own extremes
  const [c, s] = quarter === 0 ? [1, 0] : quarter === 90 ? [0, 1] : quarter === 180 ? [-1, 0] : quarter === 270 ? [0, -1] : [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return [a.y + a.radius * c, a.x + a.radius * s];
};

/** The box of what is drawn of an arc whose sweep isn't below zero. */
function drawn(a: Arc, filled: boolean): Rect {
  if (a.sweep >= 360) return [a.x - a.radius, a.y + a.radius, a.x + a.radius, a.y - a.radius];
  const points = [pointAt(a, a.start), pointAt(a, a.start + a.sweep)];
  if (filled) points.push([a.y, a.x]);
  for (let q = Math.ceil(a.start / 90) * 90; q <= a.start + a.sweep; q += 90) points.push(pointAt(a, q));
  const ys = points.map((p) => p[0]);
  const xs = points.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...ys), Math.max(...xs), Math.min(...ys)];
}

/** The same arc clockwise, from where Vectorworks starts one: between -270° and 180°. */
function clockwise(a: Arc): Arc {
  const sweep = Math.min(Math.abs(a.sweep), 360);
  let start = a.sweep < 0 ? a.start + a.sweep : a.start;
  if (start < -270 || start > 180) start = ((((start + 270) % 360) + 360) % 360) - 270;
  return { ...a, start, sweep };
}

/** Whether a record says its arc as Vectorworks does. */
function holds(d: Uint8Array, a: Arc): boolean {
  if (a.sweep < 0) return false;
  const part = u16(d, TURN);
  if (a.sweep >= 359.999) return part === WHOLE;
  if (part !== (a.sweep < 180 ? PART : MOST) && !(near(a.sweep, 180, 180) && part === PART)) return false;
  const [stop, start, box] = [pointAt(a, a.start + a.sweep), pointAt(a, a.start), rectOf(d)];
  const at = (p: readonly [number, number], to: number): boolean => near(f64(d, to), p[0], a.radius) && near(f64(d, to + 8), p[1], a.radius);
  if (!at(stop, STOP) || !at(start, START)) return false;
  return sameRect(box, drawn(a, u16(d, FILL) !== 0), a.radius);
}

const sameRect = (a: Rect, b: Rect, size: number): boolean => a.every((v, i) => near(v, b[i], size));
const writeRect = (d: Uint8Array, r: Rect): void => [r[1], r[0], r[3], r[2]].forEach((v, i) => setF64(d, BOX + 8 * i, v));

function settle(n: FormNode): boolean {
  const was = arcOf(n.data);
  if (!was || holds(n.data, was)) return false;
  const a = clockwise(was);
  const d = n.data.slice();
  const [stop, start] = [pointAt(a, a.start + a.sweep), pointAt(a, a.start)];
  setF64(d, STOP, stop[0]);
  setF64(d, STOP + 8, stop[1]);
  setF64(d, START, start[0]);
  setF64(d, START + 8, start[1]);
  setF64(d, START_ANGLE, a.start);
  setF64(d, SWEEP, a.sweep);
  setU16(d, TURN, a.sweep >= 360 ? WHOLE : a.sweep <= 180 ? PART : MOST);
  writeRect(d, drawn(a, u16(d, FILL) !== 0));
  n.data = d;
  // turned round, its first point is its last: so are the arrows there
  if (was.sweep < 0 && a.sweep < 360)
    for (const m of n.aux) {
      if (typeOf(m.data) !== MARKERS || m.data.length < MARKER_AT + 2 * MARKER_SIZE) continue;
      const first = m.data.slice(MARKER_AT, MARKER_AT + MARKER_SIZE);
      m.data = m.data.slice();
      m.data.copyWithin(MARKER_AT, MARKER_AT + MARKER_SIZE, MARKER_AT + 2 * MARKER_SIZE);
      m.data.set(first, MARKER_AT + MARKER_SIZE);
    }
  return true;
}

/** A box in a plug-in object's own frame, as the object is placed. */
function placed(d: Uint8Array, r: Rect): Rect {
  const m = [0, 1, 3, 4, 9, 10].map((i) => f64(d, MATRIX + 8 * i));
  if (r === NO_RECT || !m.every(real)) return NO_RECT;
  return union(
    [r[0], r[2]].flatMap((x) =>
      [r[1], r[3]].map((y): Rect => {
        const [px, py] = [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
        return [px, py, px, py];
      }),
    ),
  );
}

/** Writes `to` over the rectangle `from` in what an object says of its bounds. */
function rebound(n: FormNode, from: Rect, to: Rect): void {
  for (const a of n.aux) {
    if (tagOf(a.data) !== "ldom") continue;
    for (let at = MARKER_AT; at + 32 <= a.data.length; at++) {
      if (!from.every((v, i) => f64(a.data, at + 8 * i) === v)) continue;
      a.data = a.data.slice();
      to.forEach((v, i) => setF64(a.data, at + 8 * i, v));
    }
  }
}

/** Settles the arcs among `nodes`; a group or plug-in object whose box went round the whole circle takes the drawn part's. */
function settleIn(nodes: readonly FormNode[]): boolean {
  let any = false;
  for (const n of nodes) {
    const type = typeOf(n.data);
    if (type === ARC) any = settle(n) || any;
    if (n.aux.length) settleIn(n.aux);
    if (!n.members.length) continue;
    const boxes = (): Rect => union(n.members.map((m) => rectOf(m.data)));
    const plugin = type === PLUGIN;
    const was = plugin || type === GROUP ? boxes() : NO_RECT;
    if (!settleIn(n.members) || was === NO_RECT) continue;
    const own = rectOf(n.data);
    const now = boxes();
    const before = plugin ? placed(n.data, was) : was;
    if (own === NO_RECT || !sameRect(own, before, Math.max(before[2] - before[0], before[1] - before[3]))) continue;
    n.data = n.data.slice();
    writeRect(n.data, plugin ? placed(n.data, now) : now);
    rebound(n, plugin ? was : own, now);
    any = true;
  }
  return any;
}

/** Has every arc of the drawing said as Vectorworks says it. */
export function settleArcs(form: Form): void {
  settleIn(form.document);
  settleIn(form.layers);
}

/** What is wrong with how the drawing's arcs are said. */
export function arcFaults(form: Form): string[] {
  let wrong = false;
  const look = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      const a = arcOf(n.data);
      if (a && !holds(n.data, a)) wrong = true;
      look(n.aux);
      look(n.members);
    }
  };
  look(form.document);
  look(form.layers);
  return wrong ? ["an arc is not said as Vectorworks says one"] : [];
}
