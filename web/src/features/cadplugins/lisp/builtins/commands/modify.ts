// Editing commands: ERASE, MOVE, COPY, ROTATE, SCALE, MIRROR, OFFSET, ARRAY, CHANGE, CHPROP, EXPLODE,
// PEDIT, JOIN, FILLET, CHAMFER, SELECT, GROUP, BLOCK, INSERT. They act on objects by id through the
// GuestDoc (millimetres); points and lengths the program gives are drawing units, converted here.

import { sysvar, type V3 } from "../../host.ts";
import { turnAbout, type Ent, type GuestDoc, type NewEnt } from "../../../guestDoc.ts";
import { LispError } from "../../types.ts";
import {
  Cx,
  angleRad,
  crossLines,
  defCommand,
  degOf,
  dist2,
  keywordOf,
  lookOf,
  numberOf,
  penOf,
  pointOf,
  radOf,
  selectLoop,
  setSysvar,
  sub,
  textOf,
  turn2,
  type Answer,
  type Want,
} from "./engine.ts";

type Affine = ReturnType<typeof turnAbout>;

/** Scales about a point (mm). */
function scaleAbout(c: V3, s: number): Affine {
  return { a: s, b: 0, c: 0, d: s, e: (1 - s) * c[0], f: (1 - s) * c[1] };
}

/** Reflects across the line through p and q (mm). */
function mirrorAcross(p: V3, q: V3): Affine {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const a = 2 * ux * ux - 1;
  const b = 2 * ux * uy;
  const c = b;
  const d = 2 * uy * uy - 1;
  return { a, b, c, d, e: p[0] - (a * p[0] + c * p[1]), f: p[1] - (b * p[0] + d * p[1]) };
}

/** A point given in units, in millimetres (x and y, as the drawing takes them). */
function mmOf(cx: Cx, p: V3): V3 {
  return cx.toMm(p);
}

// ---- ERASE, MOVE, COPY ------------------------------------------------------------------------

defCommand("ERASE", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  cx.doc.erase(ids);
});

defCommand("MOVE", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const base = pointOf(yield { prompt: "Specify base point or displacement:", points: true });
  if (base === null) return;
  const to = pointOf(yield { prompt: "Specify second point of displacement or <use first point as displacement>:", points: true });
  const d = to === null ? base : sub(to, base);
  const m = mmOf(cx, d);
  if (ids.length) cx.doc.move(ids, m[0], m[1], m[2]);
});

defCommand("COPY", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  let ask: Answer = yield { prompt: "Specify base point or [Multiple]:", points: true, keywords: [["Multiple", "M"]] };
  if (keywordOf(ask) === "Multiple") ask = yield { prompt: "Specify base point:", points: true };
  const base = pointOf(ask);
  if (base === null) return;
  // every further point makes another copy; Enter ends the command
  for (;;) {
    const p = pointOf(yield { prompt: "Specify second point of displacement or [Exit/Undo]:", points: true });
    if (p === null) return;
    const m = mmOf(cx, sub(p, base));
    if (ids.length) cx.doc.copy(ids, m[0], m[1]);
  }
});

// ---- ROTATE, SCALE, MIRROR --------------------------------------------------------------------

defCommand("ROTATE", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const base = pointOf(yield { prompt: "Specify base point:", points: true });
  if (base === null) return;
  let copy = false;
  for (;;) {
    const a = yield { prompt: "Specify rotation angle or [Copy/Reference]:", numbers: true, points: true, keywords: [["Copy", "C"], ["Reference", "R"]] };
    if (a.kind === "enter") return;
    const kw = keywordOf(a);
    if (kw === "Copy") {
      copy = true;
      continue;
    }
    let deg: number;
    if (kw === "Reference") {
      const r1 = yield { prompt: "Specify the reference angle <0>:", numbers: true, points: true };
      const rn = numberOf(r1);
      let ref: number;
      if (rn !== null) ref = rn;
      else {
        const p1 = pointOf(r1);
        const p2 = pointOf(yield { prompt: "Specify second point:", points: true });
        if (p1 === null || p2 === null) return;
        ref = degOf(angleRad(p1, p2));
      }
      const nw = yield { prompt: "Specify the new angle:", numbers: true, points: true };
      const nn = numberOf(nw);
      let next: number;
      if (nn !== null) next = nn;
      else {
        const p = pointOf(nw);
        if (p === null) return;
        next = degOf(angleRad(base, p));
      }
      deg = next - ref;
    } else {
      const n = numberOf(a);
      if (n !== null) deg = n;
      else {
        const p = pointOf(a);
        if (p === null) return;
        deg = degOf(angleRad(base, p));
      }
    }
    const target = copy ? cx.doc.copy(ids) : ids;
    const b = mmOf(cx, base);
    if (target.length) cx.doc.transform(target, turnAbout({ x: b[0], y: b[1] }, deg));
    return;
  }
});

defCommand("SCALE", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const base = pointOf(yield { prompt: "Specify base point:", points: true });
  if (base === null) return;
  let x: Answer = yield { prompt: "Specify scale factor or [Copy/Reference]:", numbers: true, points: true, keywords: [["Copy", "C"], ["Reference", "R"]] };
  let copy = false;
  if (keywordOf(x) === "Copy") {
    copy = true;
    x = yield { prompt: "Specify scale factor or [Reference]:", numbers: true, points: true, keywords: [["Reference", "R"]] };
  }
  let factor: number;
  if (keywordOf(x) === "Reference") {
    const oldLen = numberOf(yield { prompt: "Specify reference length <1>:", numbers: true });
    const newLen = numberOf(yield { prompt: "Specify new length:", numbers: true });
    if (oldLen === null || newLen === null || oldLen === 0) return;
    factor = newLen / oldLen;
  } else {
    const n = numberOf(x);
    if (n !== null) factor = n;
    else {
      const p = pointOf(x);
      if (p === null) return;
      factor = dist2(base, p);
    }
  }
  if (!(factor > 0)) throw new LispError("SCALE: the scale factor must be more than 0");
  const target = copy ? cx.doc.copy(ids) : ids;
  if (target.length) cx.doc.transform(target, scaleAbout(mmOf(cx, base), factor));
});

defCommand("MIRROR", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const p1 = pointOf(yield { prompt: "Specify first point of mirror line:", points: true });
  if (p1 === null) return;
  // a mirror line needs two different points: a second point on the first asks again, as AutoCAD does
  let p2: V3 | null = null;
  for (;;) {
    p2 = pointOf(yield { prompt: "Specify second point of mirror line:", points: true });
    if (p2 === null) return;
    if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) > 1e-9) break;
  }
  const del = keywordOf(yield { prompt: "Delete source objects? [Yes/No] <N>:", keywords: [["Yes", "Y"], ["No", "N"]] }) === "Yes";
  if (!ids.length) return;
  const made = cx.doc.copy(ids);
  cx.doc.transform(made, mirrorAcross(mmOf(cx, p1), mmOf(cx, p2)));
  if (del) cx.doc.erase(ids);
});

// ---- OFFSET -----------------------------------------------------------------------------------

/** The side of a directed segment a point lies on: +1 left, -1 right. */
function sideOf(a: readonly number[], b: readonly number[], p: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const cross = dx * ((p[1] ?? 0) - (a[1] ?? 0)) - dy * ((p[0] ?? 0) - (a[0] ?? 0));
  return cross >= 0 ? 1 : -1;
}

function distToSegment(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (((p[0] ?? 0) - (a[0] ?? 0)) * dx + ((p[1] ?? 0) - (a[1] ?? 0)) * dy) / l2));
  return Math.hypot((a[0] ?? 0) + t * dx - (p[0] ?? 0), (a[1] ?? 0) + t * dy - (p[1] ?? 0));
}

/** The parallel of an object at distance d (mm) on the side of `side` (mm), as a new object's shape; null when the kind isn't offset. */
function offsetShape(e: Ent, d: number, side: V3): NewEnt | null {
  if (e.kind === "line" && e.a && e.b) {
    const [a, b] = [e.a, e.b];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len === 0) return null;
    const nx = -dy / len;
    const ny = dx / len;
    const s = (side[0] - a[0]) * nx + (side[1] - a[1]) * ny >= 0 ? 1 : -1;
    const ox = nx * d * s;
    const oy = ny * d * s;
    return { kind: "line", a: [a[0] + ox, a[1] + oy, a[2]], b: [b[0] + ox, b[1] + oy, b[2]] };
  }
  if ((e.kind === "circle" || e.kind === "arc") && e.center && e.radius !== undefined) {
    const inside = dist2(side, e.center) < e.radius;
    const r = inside ? e.radius - d : e.radius + d;
    if (r <= 0) return null;
    if (e.kind === "circle") return { kind: "circle", center: e.center, radius: r };
    return { kind: "arc", center: e.center, radius: r, start: e.start ?? 0, sweep: e.sweep ?? 360 };
  }
  if (e.kind === "polyline" && e.points && e.points.length >= 2) {
    const pts = e.points;
    const n = pts.length;
    const closed = !!e.closed;
    const segs = closed ? n : n - 1;
    // the side is the one of the segment nearest the side point
    let best = Infinity;
    let s = 1;
    for (let i = 0; i < segs; i++) {
      const p = pts[i] as V3;
      const q = pts[(i + 1) % n] as V3;
      const dd = distToSegment(side, p, q);
      if (dd < best) {
        best = dd;
        s = sideOf(p, q, side);
      }
    }
    const dirs: { p: V3; ux: number; uy: number; nx: number; ny: number }[] = [];
    for (let i = 0; i < segs; i++) {
      const p = pts[i] as V3;
      const q = pts[(i + 1) % n] as V3;
      const len = dist2(p, q);
      if (len === 0) return null;
      const ux = (q[0] - p[0]) / len;
      const uy = (q[1] - p[1]) / len;
      dirs.push({ p, ux, uy, nx: -uy * s, ny: ux * s });
    }
    const out: V3[] = [];
    for (let i = 0; i < n; i++) {
      const prev = closed ? dirs[(i - 1 + segs) % segs] : dirs[i - 1];
      const next = closed ? dirs[i % segs] : dirs[i];
      const at = pts[i] as V3;
      if (!prev && next) out.push([at[0] + next.nx * d, at[1] + next.ny * d, at[2]]);
      else if (prev && !next) out.push([at[0] + prev.nx * d, at[1] + prev.ny * d, at[2]]);
      else if (prev && next) {
        const x = crossLines([at[0] + prev.nx * d, at[1] + prev.ny * d, at[2]], [prev.ux, prev.uy, 0], [at[0] + next.nx * d, at[1] + next.ny * d, at[2]], [next.ux, next.uy, 0]);
        out.push(x ?? [at[0] + next.nx * d, at[1] + next.ny * d, at[2]]);
      }
    }
    return { kind: "polyline", points: out, closed };
  }
  return null;
}

defCommand("OFFSET", [], async function* (cx) {
  const d = numberOf(yield { prompt: "Specify offset distance or [Through]:", numbers: true });
  if (d === null) return;
  for (;;) {
    const a = yield { prompt: "Select object to offset or <exit>:", entity: true };
    if (a.kind === "enter") return;
    if (a.kind !== "entity") throw new LispError("OFFSET: pick an object");
    const e = cx.doc.get(a.id);
    if (e === null) throw new LispError("OFFSET: that object is gone");
    const side = pointOf(yield { prompt: "Specify point on side to offset:", points: true });
    if (side === null) return;
    const shape = offsetShape(e, cx.len(d), mmOf(cx, side));
    if (shape === null) throw new LispError(`OFFSET: ${e.typeName} objects aren't supported yet`);
    cx.doc.add(shape, lookOf(e));
  }
});

// ---- ARRAY ------------------------------------------------------------------------------------

/** The centre (x, y) of the objects' bounds, mm. */
function centreOf(doc: GuestDoc, ids: readonly string[]): [number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const id of ids) {
    const b = doc.get(id)?.bounds;
    if (!b) continue;
    x0 = Math.min(x0, b[0]);
    y0 = Math.min(y0, b[1]);
    x1 = Math.max(x1, b[2]);
    y1 = Math.max(y1, b[3]);
  }
  return x0 === Infinity ? [0, 0] : [(x0 + x1) / 2, (y0 + y1) / 2];
}

defCommand("ARRAY", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const kind = yield { prompt: "Enter array type [Rectangular/Polar] <R>:", keywords: [["Rectangular", "R"], ["Polar", "P"]] };
  if (kind.kind === "enter" || keywordOf(kind) === "Rectangular") {
    const rows = Math.round(numberOf(yield { prompt: "Enter the number of rows (---):", numbers: true }) ?? 1);
    const cols = Math.round(numberOf(yield { prompt: "Enter the number of columns (|||):", numbers: true }) ?? 1);
    const rowDist = numberOf(yield { prompt: "Specify the distance between rows (---):", numbers: true });
    const colDist = numberOf(yield { prompt: "Specify the distance between columns (|||):", numbers: true });
    if (rowDist === null || colDist === null) return;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (r === 0 && c === 0) continue;
        if (ids.length) cx.doc.copy(ids, cx.len(c * colDist), cx.len(r * rowDist));
      }
    }
    return;
  }
  if (keywordOf(kind) !== "Polar") throw new LispError("ARRAY: that type isn't supported yet");
  const centre = pointOf(yield { prompt: "Specify center point of array:", points: true });
  if (centre === null) return;
  const count = Math.round(numberOf(yield { prompt: "Enter the number of items in the array:", numbers: true }) ?? 0);
  if (count < 2) throw new LispError("ARRAY: there must be at least 2 items");
  const fill = numberOf(yield { prompt: "Specify the angle to fill (+=ccw, -=cw) <360>:", numbers: true }) ?? 360;
  const rotate = keywordOf(yield { prompt: "Rotate arrayed objects? [Yes/No] <Y>:", keywords: [["Yes", "Y"], ["No", "N"]] }) !== "No";
  const full = Math.abs(Math.abs(fill) - 360) < 1e-9;
  const step = full ? fill / count : fill / (count - 1);
  const c = mmOf(cx, centre);
  const mid = centreOf(cx.doc, ids);
  for (let k = 1; k < count; k++) {
    const deg = step * k;
    const made = cx.doc.copy(ids);
    if (rotate) cx.doc.transform(made, turnAbout({ x: c[0], y: c[1] }, deg));
    else {
      // the items keep their turn: each moves round the centre by the angle
      const r = radOf(deg);
      const vx = mid[0] - c[0];
      const vy = mid[1] - c[1];
      const nx = c[0] + vx * Math.cos(r) - vy * Math.sin(r);
      const ny = c[1] + vx * Math.sin(r) + vy * Math.cos(r);
      cx.doc.move(made, nx - mid[0], ny - mid[1], 0);
    }
  }
});

// ---- CHANGE, CHPROP ---------------------------------------------------------------------------

const PROPERTY_KW: readonly (readonly [string, string])[] = [
  ["Color", "C"],
  ["Layer", "LA"],
  ["LType", "LT"],
  ["Lweight", "LW"],
  ["Elevation", "E"],
];

async function* propertyLoop(cx: Cx, ids: readonly string[], prompt: string): AsyncGenerator<Want, void, Answer> {
  for (;;) {
    const a = yield { prompt, keywords: PROPERTY_KW };
    if (a.kind === "enter") return;
    const kw = keywordOf(a);
    if (kw === "Color") {
      const v = yield { prompt: "Enter new color:", text: true, numbers: true };
      const n = numberOf(v);
      const t = textOf(v);
      if (n === null && t === null) continue;
      if (ids.length) cx.doc.setLook(ids, { pen: penOf(n ?? t) });
    } else if (kw === "Layer") {
      const name = textOf(yield { prompt: "Enter new layer name:", text: true });
      if (name === null) continue;
      if (cx.doc.layer(name) === null) throw new LispError(`Layer "${name}" doesn't exist`);
      if (ids.length) cx.doc.setLook(ids, { layer: name });
    } else if (kw === "Lweight") {
      const v = yield { prompt: "Enter new lineweight:", text: true, numbers: true };
      const n = numberOf(v);
      if (n !== null && ids.length) cx.doc.setLook(ids, { weight: Math.max(0, n) });
    } else if (kw === "LType" || kw === "Elevation") {
      // accepted, not kept: Rodeo draws line types by its own styles and has no elevation property here
      yield { prompt: "Enter value:", text: true, numbers: true };
    } else throw new LispError("CHANGE: that property isn't supported yet");
  }
}

defCommand("CHANGE", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const a = yield { prompt: "Specify change point or [Properties]:", keywords: [["Properties", "P"]] };
  if (a.kind === "enter") return;
  if (keywordOf(a) !== "Properties") throw new LispError("CHANGE: only the Properties option is supported yet");
  yield* propertyLoop(cx, ids, "Enter property to change [Color/Layer/LType/Lweight/Elevation]:");
});

defCommand("CHPROP", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  yield* propertyLoop(cx, ids, "Enter property to change [Color/Layer/LType/Lweight/Elevation]:");
});

// ---- EXPLODE ----------------------------------------------------------------------------------

defCommand("EXPLODE", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  for (const id of ids) {
    const e = cx.doc.get(id);
    if (e === null) continue;
    if (e.kind === "group") {
      cx.doc.ungroup([id]);
    } else if (e.kind === "insert") {
      let out: string[] = [];
      try {
        out = cx.doc.ungroup([id]);
      } catch (err) {
        throw new LispError(`EXPLODE: ${err instanceof Error ? err.message : "that block can't be exploded"}`);
      }
      if (out.length === 0) throw new LispError("EXPLODE: that block can't be exploded");
    } else if (e.kind === "polyline" && e.points && e.points.length >= 2) {
      const pts = e.points;
      const n = pts.length;
      const segs = e.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        cx.doc.add({ kind: "line", a: pts[i] as V3, b: pts[(i + 1) % n] as V3 }, lookOf(e));
      }
      cx.doc.erase([id]);
    } else throw new LispError(`EXPLODE: ${e.kind} objects aren't supported yet`);
  }
});

// ---- PEDIT, JOIN ------------------------------------------------------------------------------

const PEDIT_MAIN: readonly (readonly [string, string])[] = [
  ["Close", "C"],
  ["Open", "O"],
  ["Join", "J"],
  ["Width", "W"],
  ["Exit", "X"],
];

/** The polyline with the given closed state; the id it has now. */
function setClosed(cx: Cx, id: string, closed: boolean): string {
  const e = cx.doc.get(id);
  if (e === null || e.kind !== "polyline" || !e.points) throw new LispError("PEDIT: that object isn't a polyline");
  return cx.doc.reshape(id, { kind: "polyline", points: [...e.points], closed });
}

/** Joins the open pieces (lines, open polylines) whose ends meet into one polyline on the target; its id. */
function joinPieces(cx: Cx, target: string, others: readonly string[]): string {
  const TOL = 1e-6;
  const pieceOf = (id: string): { id: string; pts: V3[] } | null => {
    const e = cx.doc.get(id);
    if (e === null) return null;
    if (e.kind === "line" && e.a && e.b) return { id, pts: [e.a, e.b] };
    if (e.kind === "polyline" && e.points && !e.closed && e.points.length >= 2) return { id, pts: [...e.points] };
    return null;
  };
  const first = pieceOf(target);
  if (first === null) return target;
  const pool = others.map(pieceOf).filter((p): p is { id: string; pts: V3[] } => p !== null && p.id !== target);
  let chain = first.pts;
  const used: string[] = [];
  const near = (p: V3, q: V3): boolean => dist2(p, q) <= TOL;
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of pool) {
      if (used.includes(p.id)) continue;
      const s = chain[0] as V3;
      const t = chain[chain.length - 1] as V3;
      const ps = p.pts[0] as V3;
      const pe = p.pts[p.pts.length - 1] as V3;
      if (near(t, ps)) chain = [...chain, ...p.pts.slice(1)];
      else if (near(t, pe)) chain = [...chain, ...p.pts.slice(0, -1).reverse()];
      else if (near(s, pe)) chain = [...p.pts.slice(0, -1), ...chain];
      else if (near(s, ps)) chain = [...p.pts.slice(1).reverse(), ...chain];
      else continue;
      used.push(p.id);
      grew = true;
    }
  }
  if (used.length === 0) return target;
  const closed = chain.length > 2 && near(chain[0] as V3, chain[chain.length - 1] as V3);
  const points = closed ? chain.slice(0, -1) : chain;
  const made = cx.doc.reshape(target, { kind: "polyline", points, closed });
  cx.doc.erase(used);
  return made;
}

defCommand("PEDIT", [], async function* (cx) {
  const a = yield { prompt: "Select polyline or [Multiple]:", entity: true };
  if (a.kind !== "entity") return;
  let id = a.id;
  let pending: string | null = null;
  let e = cx.doc.get(id);
  if (e === null) return;
  if (e.kind !== "polyline") {
    // "Turn it into a polyline?": Y or Enter says yes; a main option given here counts as yes too
    const yn = yield {
      prompt: "Object is not a polyline. Do you want to turn it into one? <Y>",
      keywords: [["Yes", "Y"], ["No", "N"], ...PEDIT_MAIN],
    };
    const kw = keywordOf(yn);
    if (kw === "No") return;
    if (kw !== null && kw !== "Yes") pending = kw;
    if (e.kind !== "line" || !e.a || !e.b) throw new LispError("PEDIT: that object can't be turned into a polyline yet");
    id = cx.doc.reshape(id, { kind: "polyline", points: [e.a, e.b], closed: false });
    e = cx.doc.get(id);
    if (e === null) return;
  }
  for (;;) {
    let kw: string | null;
    if (pending !== null) {
      kw = pending;
      pending = null;
    } else {
      const ask = yield { prompt: "Enter an option [Close/Open/Join/Width/eXit] <X>:", keywords: PEDIT_MAIN };
      if (ask.kind === "enter") return;
      kw = keywordOf(ask);
      if (kw === null) throw new LispError("PEDIT: that option isn't supported yet");
    }
    if (kw === "Exit") return;
    if (kw === "Close") id = setClosed(cx, id, true);
    else if (kw === "Open") id = setClosed(cx, id, false);
    else if (kw === "Width") yield { prompt: "Specify new width for all segments:", numbers: true };
    else if (kw === "Join") {
      const more = yield* selectLoop(cx, "Select objects:");
      id = joinPieces(cx, id, more);
    } else throw new LispError(`PEDIT: ${kw} isn't supported yet`);
  }
});

defCommand("JOIN", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const target = ids[0];
  if (target === undefined) return;
  joinPieces(cx, target, ids.slice(1));
});

// ---- FILLET and CHAMFER -----------------------------------------------------------------------

/** Two lines meeting at a corner (mm): the corner, and each line's unit direction towards its picked side. */
interface Corner {
  readonly i: V3;
  readonly u1: V3;
  readonly u2: V3;
  readonly l1: { readonly id: string; readonly a: V3; readonly b: V3 };
  readonly l2: { readonly id: string; readonly a: V3; readonly b: V3 };
  readonly p1: V3;
  readonly p2: V3;
}

function cornerOf(cx: Cx, idA: string, idB: string, pickA: V3, pickB: V3): Corner {
  const ea = cx.doc.get(idA);
  const eb = cx.doc.get(idB);
  if (!ea || !eb || ea.kind !== "line" || eb.kind !== "line" || !ea.a || !ea.b || !eb.a || !eb.b) throw new LispError("FILLET and CHAMFER: pick two lines");
  const l1 = { id: idA, a: ea.a, b: ea.b };
  const l2 = { id: idB, a: eb.a, b: eb.b };
  const i = crossLines(l1.a, sub(l1.b, l1.a), l2.a, sub(l2.b, l2.a));
  if (i === null) throw new LispError("FILLET and CHAMFER: those lines don't meet");
  const dir = (l: { a: V3; b: V3 }, pick: V3): V3 => {
    const d = sub(l.b, l.a);
    const len = Math.hypot(d[0], d[1]);
    const u: V3 = [d[0] / len, d[1] / len, 0];
    const side = (pick[0] - i[0]) * u[0] + (pick[1] - i[1]) * u[1];
    return side >= 0 ? u : [-u[0], -u[1], 0];
  };
  const u1 = dir(l1, pickA);
  const u2 = dir(l2, pickB);
  return { i, u1, u2, l1, l2, p1: pickA, p2: pickB };
}

/** The line (a, b) cut at point t, keeping the part that holds the pick point. */
function trimLine(l: { a: V3; b: V3 }, t: V3, pick: V3): { a: V3; b: V3 } {
  const d = sub(l.b, l.a);
  const len2 = d[0] * d[0] + d[1] * d[1];
  const param = (p: V3): number => ((p[0] - l.a[0]) * d[0] + (p[1] - l.a[1]) * d[1]) / len2;
  return param(pick) > param(t) ? { a: t, b: l.b } : { a: l.a, b: t };
}

defCommand("FILLET", [], async function* (cx) {
  let radius = Number(sysvar(cx.it, "FILLETRAD", 0));
  let first: Answer;
  for (;;) {
    first = yield {
      prompt: "Select first object or [Polyline/Radius/Trim/Multiple]:",
      entity: true,
      keywords: [["Polyline", "P"], ["Radius", "R"], ["Trim", "T"], ["Multiple", "M"]],
    };
    if (first.kind === "enter") return;
    const kw = keywordOf(first);
    if (kw === "Radius") {
      const r = numberOf(yield { prompt: "Specify fillet radius <0.0000>:", numbers: true });
      if (r !== null) {
        radius = r;
        setSysvar(cx.it, "FILLETRAD", r);
      }
      continue;
    }
    if (kw !== null) throw new LispError(`FILLET: ${kw} isn't supported yet`);
    break;
  }
  if (first.kind !== "entity") return;
  const b = yield { prompt: "Select second object:", entity: true };
  if (b.kind !== "entity") return;
  const pa = mmOf(cx, first.at);
  const pb = mmOf(cx, b.at);
  const c = cornerOf(cx, first.id, b.id, pa, pb);
  const r = cx.len(radius);
  if (r === 0) {
    cx.doc.reshape(c.l1.id, { kind: "line", ...trimLine(c.l1, c.i, pa) });
    cx.doc.reshape(c.l2.id, { kind: "line", ...trimLine(c.l2, c.i, pb) });
    return;
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, c.u1[0] * c.u2[0] + c.u1[1] * c.u2[1])));
  if (theta < 1e-9 || Math.abs(theta - Math.PI) < 1e-9) throw new LispError("FILLET: those lines are parallel");
  const t = r / Math.tan(theta / 2);
  const t1: V3 = [c.i[0] + c.u1[0] * t, c.i[1] + c.u1[1] * t, c.i[2]];
  const t2: V3 = [c.i[0] + c.u2[0] * t, c.i[1] + c.u2[1] * t, c.i[2]];
  const bx = c.u1[0] + c.u2[0];
  const by = c.u1[1] + c.u2[1];
  const bl = Math.hypot(bx, by);
  const dC = r / Math.sin(theta / 2);
  const centre: V3 = [c.i[0] + (bx / bl) * dC, c.i[1] + (by / bl) * dC, c.i[2]];
  const s1 = angleRad(centre, t1);
  const s2 = angleRad(centre, t2);
  const d = turn2(s2 - s1);
  const arc = d <= Math.PI ? { start: s1, sweep: d } : { start: s2, sweep: turn2(s1 - s2) };
  cx.doc.reshape(c.l1.id, { kind: "line", ...trimLine(c.l1, t1, pa) });
  cx.doc.reshape(c.l2.id, { kind: "line", ...trimLine(c.l2, t2, pb) });
  const l1 = cx.doc.get(c.l1.id);
  cx.doc.add({ kind: "arc", center: centre, radius: r, start: degOf(arc.start), sweep: degOf(arc.sweep) }, l1 ? lookOf(l1) : cx.look());
});

defCommand("CHAMFER", [], async function* (cx) {
  let d1 = 0;
  let d2 = 0;
  let first: Answer;
  for (;;) {
    first = yield {
      prompt: "Select first line or [Polyline/Distance/Angle/Trim/Method/Multiple]:",
      entity: true,
      keywords: [["Polyline", "P"], ["Distance", "D"], ["Angle", "A"], ["Trim", "T"], ["Method", "M"], ["Multiple", "U"]],
    };
    if (first.kind === "enter") return;
    const kw = keywordOf(first);
    if (kw === "Distance") {
      d1 = numberOf(yield { prompt: "Specify first chamfer distance <0.0000>:", numbers: true }) ?? d1;
      d2 = numberOf(yield { prompt: "Specify second chamfer distance <0.0000>:", numbers: true }) ?? d2;
      continue;
    }
    if (kw !== null) throw new LispError(`CHAMFER: ${kw} isn't supported yet`);
    break;
  }
  if (first.kind !== "entity") return;
  const b = yield { prompt: "Select second line:", entity: true };
  if (b.kind !== "entity") return;
  const c = cornerOf(cx, first.id, b.id, mmOf(cx, first.at), mmOf(cx, b.at));
  const k1 = cx.len(d1);
  const k2 = cx.len(d2);
  const q1: V3 = [c.i[0] + c.u1[0] * k1, c.i[1] + c.u1[1] * k1, c.i[2]];
  const q2: V3 = [c.i[0] + c.u2[0] * k2, c.i[1] + c.u2[1] * k2, c.i[2]];
  cx.doc.reshape(c.l1.id, { kind: "line", ...trimLine(c.l1, k1 > 0 ? q1 : c.i, c.p1) });
  cx.doc.reshape(c.l2.id, { kind: "line", ...trimLine(c.l2, k2 > 0 ? q2 : c.i, c.p2) });
  if (k1 > 0 && k2 > 0) {
    const l1 = cx.doc.get(c.l1.id);
    cx.doc.add({ kind: "line", a: q1, b: q2 }, l1 ? lookOf(l1) : cx.look());
  }
});

// ---- SELECT, GROUP ----------------------------------------------------------------------------

defCommand("SELECT", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  cx.it.host.previousSelection = [...ids];
  cx.doc.select(ids);
});

defCommand("GROUP", [], async function* (cx) {
  const opt = yield { prompt: "Enter an option [Create]:", keywords: [["Create", "C"]] };
  if (keywordOf(opt) !== "Create") throw new LispError("GROUP: only Create is supported yet");
  const name = textOf(yield { prompt: "Enter a group name:", text: true });
  yield { prompt: "Enter a group description:", text: true };
  const ids = yield* selectLoop(cx, "Select objects:");
  if (ids.length === 0) return;
  const gid = cx.doc.group(ids);
  if (name) cx.doc.setLook([gid], { name });
});

// ---- BLOCK, INSERT ----------------------------------------------------------------------------

defCommand("BLOCK", [], async function* (cx) {
  const name = textOf(yield { prompt: "Enter block name:", text: true });
  if (!name) return;
  const base = pointOf(yield { prompt: "Specify insertion base point:", points: true });
  if (base === null) return;
  const ids = yield* selectLoop(cx, "Select objects:");
  if (ids.length === 0) return;
  // AutoCAD leaves no instance behind: the objects become the definition
  const instance = cx.doc.makeBlock(ids, name, mmOf(cx, base));
  cx.doc.erase([instance]);
});

defCommand("INSERT", [], async function* (cx) {
  const name = textOf(yield { prompt: "Enter block name or [?]:", text: true });
  if (!name) return;
  const at = pointOf(yield { prompt: "Specify insertion point:", points: true });
  if (at === null) return;
  const sx = numberOf(yield { prompt: "Enter X scale factor, specify opposite corner, or [Corner/XYZ] <1>:", numbers: true }) ?? 1;
  const sy = numberOf(yield { prompt: "Enter Y scale factor <use X scale factor>:", numbers: true }) ?? sx;
  if (sx !== 1 || sy !== 1) throw new LispError("INSERT: scaled inserts aren't supported yet");
  const r = yield { prompt: "Specify rotation angle <0>:", numbers: true, points: true };
  const deg = numberOf(r) ?? (pointOf(r) !== null ? degOf(angleRad(at, pointOf(r) as V3)) : 0);
  try {
    cx.emit({ kind: "insert", block: name, at: mmOf(cx, at), angle: deg });
  } catch (err) {
    throw new LispError(`INSERT: ${err instanceof Error ? err.message : "the block can't be placed"}`);
  }
});
