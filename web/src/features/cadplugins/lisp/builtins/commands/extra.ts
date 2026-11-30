// Commands the (command ...) function did not have: the editing commands BREAK, TRIM, EXTEND, LENGTHEN,
// STRETCH, ALIGN, DIVIDE, MEASURE, MATCHPROP, DDEDIT, SCALETEXT, JUSTIFYTEXT; 3DMESH, DOUGHNUT and TRACE
// (the drawing ones); the layer commands LAYMCUR, LAYISO, LAYUNISO, LAYOFF, LAYON, LAYFRZ, LAYTHW, LAYLCK,
// LAYULK; the clipboard (COPYCLIP, CUTCLIP, PASTECLIP, COPYBASE); the one-answer settings (OSMODE and the
// rest of the sysvar-backed ones); the view and document commands, which take their answers and do what
// Rodeo does on its own (documented below); and a few that do nothing and say so.
//
// Not here, on purpose (left out, so the engine says "Unknown command"): BOUNDARY and BPOLY, PFACE,
// SKETCH, DDATTE and ATTEDIT (attributes), LAYMRG and LAYDEL, QSELECT, OOPS, REVCLOUD, WIPEOUT, MVIEW,
// MULTIPLE, REDO and MREDO, FIND, SPELL, TABLE, MLEADER, QLEADER and LEADER, ISOLATEOBJECTS, CORRESPROP,
// and the DIMxxx commands (commands/misc.ts already names those as not supported).
//
// Object geometry is read from GuestDoc (millimetres, plan x and y; z comes along from the object). A
// picked point is in AutoLISP units, so it goes through cx.toMm. Lengths typed by the program are in
// drawing units: cx.len(x) turns them into millimetres.

import { LispError, type Val } from "../../types.ts";
import type { Ent, EntLook, GuestDoc, NewEnt, V3 } from "../../../guestDoc.ts";
import type { Affine } from "../../../../../core/types.ts";
import type { Interp } from "../../eval.ts";
import { ensureSysvar, setSysvar, Cx, defCommand, keywordOf, lookOf, numberOf, pointOf, selectionIds, selectLoop, textOf, type Answer, type Kw, type Want } from "./engine.ts";

// ---- geometry in the plan (x and y) ----------------------------------------------------------------

const EPS = 1e-9;
const DEG = Math.PI / 180;

type Edge = { readonly kind: "seg"; readonly a: V3; readonly b: V3 } | { readonly kind: "arc"; readonly c: V3; readonly r: number; readonly start: number; readonly sweep: number };

const dot2 = (u: readonly number[], v: readonly number[]): number => (u[0] ?? 0) * (v[0] ?? 0) + (u[1] ?? 0) * (v[1] ?? 0);
const cross2 = (u: readonly number[], v: readonly number[]): number => (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0);
const sub3 = (a: readonly number[], b: readonly number[]): number[] => [(a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0)];
const dist = (a: readonly number[], b: readonly number[]): number => Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
/** The point at parameter t on the line a to b (z included). */
const along = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mod360 = (d: number): number => ((d % 360) + 360) % 360;
const angleDeg = (c: readonly number[], p: readonly number[]): number => mod360(Math.atan2((p[1] ?? 0) - (c[1] ?? 0), (p[0] ?? 0) - (c[0] ?? 0)) / DEG);
/** The point on a circle at an angle in degrees. */
const onCircle = (c: V3, r: number, deg: number): V3 => [c[0] + r * Math.cos(deg * DEG), c[1] + r * Math.sin(deg * DEG), c[2]];

/** The straight pieces and arcs an object is made of, for cutting and extending; null for other kinds. */
function edgesOf(e: Ent): Edge[] {
  if (e.kind === "line" && e.a && e.b) return [{ kind: "seg", a: e.a, b: e.b }];
  if (e.kind === "circle" && e.center && e.radius !== undefined) return [{ kind: "arc", c: e.center, r: e.radius, start: 0, sweep: 360 }];
  if (e.kind === "arc" && e.center && e.radius !== undefined) return [{ kind: "arc", c: e.center, r: e.radius, start: e.start ?? 0, sweep: e.sweep ?? 360 }];
  if (e.kind === "polyline" && e.points) {
    const pts = e.closed ? [...e.points, e.points[0] as V3] : e.points;
    const out: Edge[] = [];
    for (let i = 0; i + 1 < pts.length; i++) out.push({ kind: "seg", a: pts[i] as V3, b: pts[i + 1] as V3 });
    return out;
  }
  return [];
}

/**
 * Where the line a to b meets an edge, as parameters t on that line (a at 0, b at 1). A segment edge
 * counts where it is met within its own ends; an arc, where the meeting angle is on the arc.
 */
function hitsOnLine(a: V3, b: V3, edges: readonly Edge[]): number[] {
  const d = sub3(b, a);
  const out: number[] = [];
  for (const ed of edges) {
    if (ed.kind === "seg") {
      const e = sub3(ed.b, ed.a);
      const den = cross2(d, e);
      if (Math.abs(den) < EPS) continue;
      const w = sub3(ed.a, a);
      const t = cross2(w, e) / den; // along the line
      const u = cross2(w, d) / den; // along the edge
      if (u >= -EPS && u <= 1 + EPS) out.push(t);
    } else {
      const f = sub3(a, ed.c);
      const A = dot2(d, d);
      if (A < EPS) continue;
      const B = 2 * dot2(d, f);
      const C = dot2(f, f) - ed.r * ed.r;
      const disc = B * B - 4 * A * C;
      if (disc < -EPS) continue;
      const root = Math.sqrt(Math.max(0, disc));
      for (const t of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) {
        const p = along(a, b, t);
        const rel = mod360(angleDeg(ed.c, p) - ed.start);
        if (rel <= ed.sweep + 1e-7 || ed.sweep >= 360) out.push(t);
      }
    }
  }
  return out.sort((x, y) => x - y);
}

/** The parameter on line a to b of the point nearest p. */
function paramOf(a: V3, b: V3, p: readonly number[]): number {
  const d = sub3(b, a);
  const L2 = dot2(d, d);
  return L2 < EPS ? 0 : dot2(sub3(p, a), d) / L2;
}

function lookFor(e: Ent): EntLook {
  return { ...lookOf(e), space: e.space };
}

/** Gives a line's pieces: the first reshapes the object (keeping its id), the others are drawn with its look. */
function putPieces(doc: GuestDoc, id: string, e: Ent, pieces: readonly { a: V3; b: V3 }[]): void {
  if (pieces.length === 0) {
    doc.erase([id]);
    return;
  }
  const [first, ...rest] = pieces;
  if (first) doc.reshape(id, { kind: "line", a: first.a, b: first.b });
  for (const p of rest) doc.add({ kind: "line", a: p.a, b: p.b }, lookFor(e));
}

/** Points in plan distance from each other, for the intersections of a line's piece: lo to hi, both within 0 and 1. */
function linePieces(a: V3, b: V3, lo: number, hi: number): { a: V3; b: V3 }[] {
  const out: { a: V3; b: V3 }[] = [];
  if (lo > EPS) out.push({ a, b: along(a, b, lo) });
  if (hi < 1 - EPS) out.push({ a: along(a, b, hi), b });
  return out;
}

/** The window's test against an object's bounds: crossing, or wholly inside. */
function crossesWindow(bounds: readonly [number, number, number, number], w: readonly [number, number, number, number]): boolean {
  return !(bounds[2] < w[0] || bounds[0] > w[2] || bounds[3] < w[1] || bounds[1] > w[3]);
}

function insideWindow(bounds: readonly [number, number, number, number], w: readonly [number, number, number, number]): boolean {
  return bounds[0] >= w[0] && bounds[2] <= w[2] && bounds[1] >= w[1] && bounds[3] <= w[3];
}

const inBox = (p: readonly number[], w: readonly [number, number, number, number]): boolean => (p[0] ?? 0) >= w[0] && (p[0] ?? 0) <= w[2] && (p[1] ?? 0) >= w[1] && (p[1] ?? 0) <= w[3];

/** A window from two corners in millimetres, normalised. */
function windowOf(p: readonly number[], q: readonly number[]): [number, number, number, number] {
  return [Math.min(p[0] ?? 0, q[0] ?? 0), Math.min(p[1] ?? 0, q[1] ?? 0), Math.max(p[0] ?? 0, q[0] ?? 0), Math.max(p[1] ?? 0, q[1] ?? 0)];
}

// ---- the objects picked, read ----------------------------------------------------------------------

/** The object a pick names, read from the drawing; a LispError when there is none. */
function readObject(cx: Cx, id: string): Ent {
  const e = cx.doc.get(id);
  if (!e) throw new LispError("that object is gone");
  return e;
}

/** Cutting edges from a selection, as the edges of every object in it. */
function edgesFrom(cx: Cx, ids: readonly string[]): Edge[] {
  const out: Edge[] = [];
  for (const id of ids) {
    const e = cx.doc.get(id);
    if (e) out.push(...edgesOf(e));
  }
  return out;
}

/** The picked point of an entity answer, in millimetres; the origin when the object was given with no pick. */
function pickMm(cx: Cx, a: Answer): V3 {
  const p = pointOf(a);
  return p === null ? [0, 0, 0] : cx.toMm(p);
}

const notYet = (cmd: string, e: Ent): LispError => new LispError(`${cmd} isn't supported yet for ${e.typeName}`);

// ---- editing: BREAK ---------------------------------------------------------------------------------

defCommand("BREAK", [], async function* (cx) {
  const obj = yield { prompt: "Select object:", entity: true };
  if (obj.kind === "enter") return;
  const id = selectionOne(obj);
  const e = readObject(cx, id);
  let first = yield { prompt: "Specify second break point or [First point]:", points: true, keywords: [["First", "F"]] };
  if (keywordOf(first) === "First") first = yield { prompt: "Specify first break point:", points: true };
  const f1 = pointOf(first);
  if (f1 === null) return;
  const p1 = cx.toMm(f1);
  const p2raw = pointOf(yield { prompt: "Specify second break point:", points: true });
  const p2 = p2raw === null ? p1 : cx.toMm(p2raw);

  if (e.kind === "line" && e.a && e.b) {
    const t1 = clamp01(paramOf(e.a, e.b, p1));
    const t2 = clamp01(paramOf(e.a, e.b, p2));
    const lo = Math.min(t1, t2);
    const hi = Math.max(t1, t2);
    putPieces(cx.doc, id, e, linePieces(e.a, e.b, lo, hi));
    return;
  }
  if ((e.kind === "circle" || e.kind === "arc") && e.center && e.radius !== undefined) {
    const start = e.kind === "arc" ? (e.start ?? 0) : 0;
    const sweep = e.kind === "arc" ? (e.sweep ?? 360) : 360;
    const u1 = clampArc(angleDeg(e.center, p1) - start, sweep);
    const u2 = clampArc(angleDeg(e.center, p2) - start, sweep);
    const lo = Math.min(u1, u2);
    const hi = Math.max(u1, u2);
    const pieces: { start: number; sweep: number }[] = [];
    if (e.kind === "circle") {
      // the arc left when the removed part runs from the first point ccw to the second
      const a1 = angleDeg(e.center, p1);
      const a2 = angleDeg(e.center, p2);
      const left = mod360(a1 - a2);
      if (left > EPS) pieces.push({ start: a2, sweep: left });
    } else {
      if (lo > EPS) pieces.push({ start, sweep: lo });
      if (hi < sweep - EPS) pieces.push({ start: start + hi, sweep: sweep - hi });
    }
    if (pieces.length === 0) {
      cx.doc.erase([id]);
      return;
    }
    const [first1, ...rest] = pieces;
    const c = e.center;
    const r = e.radius;
    if (first1) cx.doc.reshape(id, { kind: "arc", center: c, radius: r, start: first1.start, sweep: first1.sweep });
    for (const p of rest) cx.doc.add({ kind: "arc", center: c, radius: r, start: p.start, sweep: p.sweep }, lookFor(e));
    return;
  }
  throw notYet("BREAK", e);
});

function selectionOne(a: Answer): string {
  if (a.kind === "entity") return a.id;
  if (a.kind === "selection" && a.ids.length > 0) return a.ids[0] as string;
  throw new LispError("Object is not selectable");
}

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
/** An angle from an arc's start, folded to the arc: at its nearer end when it lies off the arc. */
function clampArc(rel: number, sweep: number): number {
  const u = mod360(rel);
  if (u <= sweep) return u;
  return u - sweep < 360 - u ? sweep : 0;
}

// ---- editing: TRIM and EXTEND (lines only as the target) ---------------------------------------------

/** The edges picked as cutting (or boundary) edges: a selection, then Enter. */
async function* cuttingEdges(cx: Cx, prompt: string): AsyncGenerator<Want, Edge[], Answer> {
  const ids = yield* selectLoop(cx, prompt);
  return edgesFrom(cx, ids);
}

defCommand("TRIM", [], async function* (cx) {
  const edges = yield* cuttingEdges(cx, "Select cutting edges:");
  for (;;) {
    const a = yield { prompt: "Select object to trim:", entity: true };
    if (a.kind === "enter") return;
    const id = selectionOne(a);
    const e = readObject(cx, id);
    if (e.kind !== "line" || !e.a || !e.b) throw notYet("TRIM", e);
    const p = pickMm(cx, a);
    const hits = hitsOnLine(e.a, e.b, edges).filter((t) => t > EPS && t < 1 - EPS);
    if (hits.length === 0) continue;
    const tp = paramOf(e.a, e.b, p);
    const lower = Math.max(0, ...hits.filter((t) => t < tp));
    const upper = Math.min(1, ...hits.filter((t) => t > tp));
    // the piece holding the pick goes; what is left on either side stays
    const keep: { a: V3; b: V3 }[] = [];
    if (lower > EPS) keep.push({ a: e.a, b: along(e.a, e.b, lower) });
    if (upper < 1 - EPS) keep.push({ a: along(e.a, e.b, upper), b: e.b });
    putPieces(cx.doc, id, e, keep);
  }
});

defCommand("EXTEND", [], async function* (cx) {
  const edges = yield* cuttingEdges(cx, "Select boundary edges:");
  for (;;) {
    const a = yield { prompt: "Select object to extend:", entity: true };
    if (a.kind === "enter") return;
    const id = selectionOne(a);
    const e = readObject(cx, id);
    if (e.kind !== "line" || !e.a || !e.b) throw notYet("EXTEND", e);
    const p = pickMm(cx, a);
    const hits = hitsOnLine(e.a, e.b, edges);
    const nearB = dist(p, e.b) <= dist(p, e.a);
    if (nearB) {
      const beyond = hits.filter((t) => t > 1 + EPS);
      if (beyond.length) cx.doc.reshape(id, { kind: "line", a: e.a, b: along(e.a, e.b, Math.min(...beyond)) });
    } else {
      const beyond = hits.filter((t) => t < -EPS);
      if (beyond.length) cx.doc.reshape(id, { kind: "line", a: along(e.a, e.b, Math.max(...beyond)), b: e.b });
    }
  }
});

// ---- editing: LENGTHEN (lines and arcs) ----------------------------------------------------------------

const LENGTHEN_KW: readonly Kw[] = [["DElta", "DE"], ["Percent", "P"], ["Total", "T"], ["DYnamic", "DY"]];

defCommand("LENGTHEN", [], async function* (cx) {
  const first = yield { prompt: "Select an object or [DElta/Percent/Total/DYnamic]:", entity: true, keywords: LENGTHEN_KW };
  if (first.kind === "enter") return;
  let mode = "";
  let value = 0;
  let target: Answer = first;
  const kw = keywordOf(first);
  if (kw !== null) {
    if (kw === "DYnamic") throw new LispError("LENGTHEN: DYnamic isn't supported yet");
    mode = kw;
    const n = numberOf(
      yield {
        prompt: mode === "Percent" ? "Enter percentage length <100.0000>:" : mode === "Total" ? "Specify total length <1.0000>:" : "Enter delta length <0.0000>:",
        numbers: true,
      },
    );
    value = n ?? (mode === "Percent" ? 100 : 0);
    target = yield { prompt: "Select an object to change:", entity: true };
  }
  for (;;) {
    if (target.kind === "enter") return;
    const id = selectionOne(target);
    const e = readObject(cx, id);
    const p = pickMm(cx, target);
    if (e.kind === "line" && e.a && e.b) {
      const L = dist(e.a, e.b);
      const next = newLength(mode, value, L, cx.len(value));
      if (L > EPS) {
        const k = next / L;
        const nearB = dist(p, e.b) <= dist(p, e.a);
        const f = nearB ? { a: e.a, b: along(e.a, e.b, k) } : { a: along(e.b, e.a, k), b: e.b };
        cx.doc.reshape(id, { kind: "line", a: f.a, b: f.b });
      }
    } else if (e.kind === "arc" && e.center && e.radius !== undefined) {
      const r = e.radius;
      const sweep = e.sweep ?? 360;
      const start = e.start ?? 0;
      const L = (r * sweep * DEG);
      const next = newLength(mode, value, L, cx.len(value));
      const dSweep = (next - L) / r / DEG;
      const nearEnd = dist(p, onCircle(e.center, r, start + sweep)) <= dist(p, onCircle(e.center, r, start));
      const ns = nearEnd ? start : start - dSweep;
      cx.doc.reshape(id, { kind: "arc", center: e.center, radius: r, start: ns, sweep: sweep + dSweep });
    } else {
      throw notYet("LENGTHEN", e);
    }
    target = yield { prompt: "Select an object to change or [Undo]:", entity: true };
  }
});

/** The new length for a LENGTHEN option: `value` in drawing units is `valueMm` in millimetres. */
function newLength(mode: string, value: number, L: number, valueMm: number): number {
  if (mode === "Percent") return (L * value) / 100;
  if (mode === "Total") return valueMm;
  return Math.max(0, L + valueMm);
}

// ---- editing: STRETCH -----------------------------------------------------------------------------------

defCommand("STRETCH", [], async function* (cx) {
  const chosen = new Set<string>();
  let win: [number, number, number, number] | null = null;
  for (;;) {
    const a = yield { prompt: "Select objects to stretch by window or polygon:", selection: true, keywords: [["Crossing", "C"], ["Last", "L"], ["Previous", "P"], "ALL"] };
    if (a.kind === "enter") break;
    if (keywordOf(a) === "Crossing") {
      const p = pointOf(yield { prompt: "Specify first corner:", points: true });
      const q = pointOf(yield { prompt: "Specify opposite corner:", points: true });
      if (p === null || q === null) continue;
      win = windowOf(cx.toMm(p), cx.toMm(q));
      for (const e of cx.doc.all()) if (e.bounds && crossesWindow(e.bounds, win)) chosen.add(e.id);
      continue;
    }
    for (const id of selectionIds(cx, a)) chosen.add(id);
  }
  const base = pointOf(yield { prompt: "Specify base point or displacement:", points: true });
  if (base === null) return;
  const second = pointOf(yield { prompt: "Specify second point of displacement:", points: true });
  if (second === null) return;
  const b = cx.toMm(base);
  const s = cx.toMm(second);
  const dx = s[0] - b[0];
  const dy = s[1] - b[1];
  for (const id of chosen) {
    const e = cx.doc.get(id);
    if (!e) continue;
    if (!win || (e.bounds && insideWindow(e.bounds, win))) {
      cx.doc.move([id], dx, dy);
      continue;
    }
    const w = win;
    const moved = (p: V3): V3 => (inBox(p, w) ? [p[0] + dx, p[1] + dy, p[2]] : p);
    if (e.kind === "line" && e.a && e.b) {
      cx.doc.reshape(id, { kind: "line", a: moved(e.a), b: moved(e.b) });
    } else if (e.kind === "polyline" && e.points) {
      cx.doc.reshape(id, { kind: "polyline", points: e.points.map(moved), closed: e.closed ?? false });
    } else if ((e.kind === "circle" || e.kind === "arc") && e.center && inBox(e.center, w)) {
      cx.doc.move([id], dx, dy);
    } else if ((e.kind === "text" || e.kind === "point" || e.kind === "insert") && e.at && inBox(e.at, w)) {
      cx.doc.move([id], dx, dy);
    }
  }
});

// ---- editing: ALIGN (2-point form) ------------------------------------------------------------------------

defCommand("ALIGN", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const p1 = pointOf(yield { prompt: "Specify first source point:", points: true });
  if (p1 === null) return;
  const q1 = pointOf(yield { prompt: "Specify first destination point:", points: true });
  if (q1 === null) return;
  const p2 = pointOf(yield { prompt: "Specify second source point:", points: true });
  if (p2 === null) return;
  const q2 = pointOf(yield { prompt: "Specify second destination point:", points: true });
  if (q2 === null) return;
  const third = yield { prompt: "Specify third source point or <continue>:", points: true };
  if (third.kind !== "enter") throw new LispError("ALIGN: the 3D alignment isn't supported yet");
  const scale = keywordOf(yield { prompt: "Scale objects based on alignment points? [Yes/No] <N>:", keywords: [["Yes", "Y"], ["No", "N"]] }) === "Yes";
  const P1 = cx.toMm(p1);
  const Q1 = cx.toMm(q1);
  const P2 = cx.toMm(p2);
  const Q2 = cx.toMm(q2);
  const vx = P2[0] - P1[0];
  const vy = P2[1] - P1[1];
  const wx = Q2[0] - Q1[0];
  const wy = Q2[1] - Q1[1];
  const lv = Math.hypot(vx, vy);
  if (lv < EPS) throw new LispError("ALIGN: the two source points are the same");
  const theta = Math.atan2(wy, wx) - Math.atan2(vy, vx);
  const k = scale ? Math.hypot(wx, wy) / lv : 1;
  const cs = k * Math.cos(theta);
  const sn = k * Math.sin(theta);
  // x' = a x + c y + e and y' = b x + d y + f
  const m: Affine = { a: cs, b: sn, c: -sn, d: cs, e: Q1[0] - (cs * P1[0] - sn * P1[1]), f: Q1[1] - (sn * P1[0] + cs * P1[1]) };
  cx.doc.transform(ids, m);
});

// ---- drawing points along an object: DIVIDE and MEASURE -----------------------------------------------------

/** An object's length and the point at a distance from its start (plan and z from the object). */
interface Path {
  readonly length: number;
  readonly closed: boolean;
  at(s: number): V3;
}

function pathOf(e: Ent): Path | null {
  if (e.kind === "line" && e.a && e.b) {
    const a = e.a;
    const b = e.b;
    const L = dist(a, b);
    return { length: L, closed: false, at: (s) => along(a, b, L < EPS ? 0 : s / L) };
  }
  if ((e.kind === "circle" || e.kind === "arc") && e.center && e.radius !== undefined) {
    const c = e.center;
    const r = e.radius;
    const start = e.kind === "arc" ? (e.start ?? 0) : 0;
    const sweep = e.kind === "arc" ? (e.sweep ?? 360) : 360;
    const L = r * sweep * DEG;
    return { length: L, closed: e.kind === "circle", at: (s) => onCircle(c, r, start + (L < EPS ? 0 : (s / L) * sweep)) };
  }
  if (e.kind === "polyline" && e.points && e.points.length > 1) {
    const pts = e.closed ? [...e.points, e.points[0] as V3] : e.points;
    const segs = pts.slice(1).map((q, i) => ({ a: pts[i] as V3, b: q, len: dist(pts[i] as V3, q) }));
    const total = segs.reduce((n, g) => n + g.len, 0);
    return {
      length: total,
      closed: !!e.closed,
      at: (s) => {
        let rest = s;
        for (const g of segs) {
          if (rest <= g.len || g === segs[segs.length - 1]) return along(g.a, g.b, g.len < EPS ? 0 : Math.min(1, rest / g.len));
          rest -= g.len;
        }
        return pts[0] as V3;
      },
    };
  }
  return null;
}

defCommand("DIVIDE", [], async function* (cx) {
  const obj = yield { prompt: "Select an object to divide:", entity: true };
  if (obj.kind === "enter") return;
  const e = readObject(cx, selectionOne(obj));
  const path = pathOf(e);
  if (!path) throw notYet("DIVIDE", e);
  const n = numberOf(yield { prompt: "Enter the number of segments or [Block]:", numbers: true });
  if (n === null || n < 2) return;
  const count = Math.floor(n);
  const ks = path.closed ? Array.from({ length: count }, (_, k) => k) : Array.from({ length: count - 1 }, (_, k) => k + 1);
  for (const k of ks) cx.emit({ kind: "point", at: path.at((k * path.length) / count) });
});

defCommand("MEASURE", [], async function* (cx) {
  const obj = yield { prompt: "Select an object to measure:", entity: true };
  if (obj.kind === "enter") return;
  const e = readObject(cx, selectionOne(obj));
  const path = pathOf(e);
  if (!path) throw notYet("MEASURE", e);
  const len = numberOf(yield { prompt: "Specify length of segment or [Block]:", numbers: true });
  if (len === null || len <= 0) return;
  const step = cx.len(len);
  for (let s = step; s < path.length - EPS; s += step) cx.emit({ kind: "point", at: path.at(s) });
});

// ---- 3DMESH, DOUGHNUT, TRACE ------------------------------------------------------------------------------

/** Two quads' worth of corners as the mesh face list takes them: x y z after one another. */
function quad(p: readonly V3[]): number[] {
  return p.flatMap((v) => [v[0], v[1], v[2]]);
}

defCommand("3DMESH", [], async function* (cx) {
  const m = numberOf(yield { prompt: "Enter size of mesh in M direction:", numbers: true });
  const n = numberOf(yield { prompt: "Enter size of mesh in N direction:", numbers: true });
  if (m === null || n === null) return;
  const M = Math.floor(m);
  const N = Math.floor(n);
  if (M < 2 || N < 2) throw new LispError("3DMESH: each size must be 2 or more");
  const grid: V3[][] = [];
  for (let i = 0; i < M; i++) {
    const row: V3[] = [];
    for (let j = 0; j < N; j++) {
      const p = pointOf(yield { prompt: `Enter location for vertex (${i}, ${j}):`, points: true });
      if (p === null) throw new LispError("3DMESH: the mesh needs every vertex");
      row.push(cx.toMm(p));
    }
    grid.push(row);
  }
  const faces: number[][] = [];
  for (let i = 0; i + 1 < M; i++) {
    for (let j = 0; j + 1 < N; j++) {
      const a = (grid[i] as V3[])[j] as V3;
      const b = (grid[i + 1] as V3[])[j] as V3;
      const c = (grid[i + 1] as V3[])[j + 1] as V3;
      const d = (grid[i] as V3[])[j + 1] as V3;
      faces.push(quad([a, b, c, d]));
    }
  }
  cx.emit({ kind: "mesh", faces } as NewEnt);
});

/** Segments a ring is drawn with: a doughnut is a ring of quads. */
const RING_SEGMENTS = 32;

defCommand("DOUGHNUT", [], async function* (cx) {
  const din = numberOf(yield { prompt: "Specify inside diameter of doughnut <0.5000>:", numbers: true }) ?? 0.5;
  const dout = numberOf(yield { prompt: "Specify outside diameter of doughnut <1.0000>:", numbers: true }) ?? 1;
  for (;;) {
    const p = pointOf(yield { prompt: "Specify center of doughnut or <exit>:", points: true });
    if (p === null) return;
    const c = cx.toMm(p);
    const ri = cx.len(din) / 2;
    const ro = cx.len(dout) / 2;
    const faces: number[][] = [];
    for (let k = 0; k < RING_SEGMENTS; k++) {
      const t0 = (k / RING_SEGMENTS) * 360;
      const t1 = ((k + 1) / RING_SEGMENTS) * 360;
      faces.push(quad([onCircle(c, ro, t0), onCircle(c, ro, t1), onCircle(c, ri, t1), onCircle(c, ri, t0)]));
    }
    cx.emit({ kind: "mesh", faces } as NewEnt);
  }
});

// TRACE: each segment between the points given is a flat band of the trace width (no mitred joins).
defCommand("TRACE", [], async function* (cx) {
  const w = numberOf(yield { prompt: "Specify trace width <0.0500>:", numbers: true }) ?? 0.05;
  const half = cx.len(w) / 2;
  let prev: V3 | null = null;
  for (;;) {
    const p = pointOf(yield { prompt: prev === null ? "Specify trace start point:" : "Specify next point:", points: true });
    if (p === null) return;
    const q = cx.toMm(p);
    if (prev !== null) {
      const dx = q[0] - prev[0];
      const dy = q[1] - prev[1];
      const L = Math.hypot(dx, dy);
      if (L > EPS) {
        const nx = (-dy / L) * half;
        const ny = (dx / L) * half;
        cx.emit({ kind: "mesh", faces: [quad([[prev[0] + nx, prev[1] + ny, prev[2]], [q[0] + nx, q[1] + ny, q[2]], [q[0] - nx, q[1] - ny, q[2]], [prev[0] - nx, prev[1] - ny, prev[2]]])] } as NewEnt);
      }
    }
    prev = q;
  }
});

// ---- text: DDEDIT, SCALETEXT, JUSTIFYTEXT ------------------------------------------------------------------------

defCommand("DDEDIT", ["TEXTEDIT"], async function* (cx) {
  const obj = yield { prompt: "Select an annotation object:", entity: true };
  if (obj.kind === "enter") return;
  const id = selectionOne(obj);
  const e = readObject(cx, id);
  if (e.kind !== "text") throw new LispError("DDEDIT: that object has no text to edit");
  const t = textOf(yield { prompt: "Enter new text:", text: true });
  if (t === null || t === "") return;
  cx.doc.reshape(id, { kind: "text", at: e.at ?? [0, 0, 0], text: t, height: e.height ?? 0, angle: e.angle ?? 0, hAlign: e.hAlign, vAlign: e.vAlign });
});

/** Redraws a text in place of the old one (its height and justification cannot change in place). */
function replaceText(cx: Cx, id: string, e: Ent, fields: { at?: V3; height?: number; hAlign?: number; vAlign?: number }): void {
  cx.doc.add({ kind: "text", at: fields.at ?? e.at ?? [0, 0, 0], text: e.text ?? "", height: fields.height ?? e.height ?? 0, angle: e.angle ?? 0, hAlign: fields.hAlign ?? e.hAlign, vAlign: fields.vAlign ?? e.vAlign }, lookFor(e));
  cx.doc.erase([id]);
}

defCommand("SCALETEXT", [], async function* (cx) {
  const obj = yield { prompt: "Select objects:", entity: true };
  if (obj.kind === "enter") return;
  const id = selectionOne(obj);
  const e = readObject(cx, id);
  if (e.kind !== "text" || !e.at) throw new LispError("SCALETEXT: that object is not text");
  const base = pointOf(yield { prompt: "Specify base point:", points: true });
  const B = base === null ? e.at : cx.toMm(base);
  const k = numberOf(yield { prompt: "Specify new height or [Match object/Scale factor] <1.0000>:", numbers: true });
  if (k === null || k <= 0) return;
  const at: V3 = [B[0] + (e.at[0] - B[0]) * k, B[1] + (e.at[1] - B[1]) * k, e.at[2]];
  replaceText(cx, id, e, { at, height: (e.height ?? 0) * k });
});

const JUSTIFY_KW: readonly Kw[] = [["Left", "L"], ["Center", "C"], ["Right", "R"], "Middle", ["TopLeft", "TL"], ["TopCenter", "TC"], ["TopRight", "TR"], ["MiddleLeft", "ML"], ["MiddleCenter", "MC"], ["MiddleRight", "MR"], ["BottomLeft", "BL"], ["BottomCenter", "BC"], ["BottomRight", "BR"]];
/** The codes of each justification: [horizontal, vertical], as draw.ts's TEXT gives them. */
const JUSTIFY: Readonly<Record<string, readonly [number, number]>> = {
  Left: [1, 4],
  Center: [2, 4],
  Right: [3, 4],
  Middle: [2, 3],
  TopLeft: [1, 1],
  TopCenter: [2, 1],
  TopRight: [3, 1],
  MiddleLeft: [1, 3],
  MiddleCenter: [2, 3],
  MiddleRight: [3, 3],
  BottomLeft: [1, 5],
  BottomCenter: [2, 5],
  BottomRight: [3, 5],
};

defCommand("JUSTIFYTEXT", [], async function* (cx) {
  const obj = yield { prompt: "Select objects:", entity: true };
  if (obj.kind === "enter") return;
  const id = selectionOne(obj);
  const e = readObject(cx, id);
  if (e.kind !== "text") throw new LispError("JUSTIFYTEXT: that object is not text");
  const kw = keywordOf(yield { prompt: "Enter a justification option [Left/Center/Right/Middle/TopLeft/...] <Left>:", keywords: JUSTIFY_KW });
  if (kw === null) return;
  const code = JUSTIFY[kw];
  if (!code) return;
  replaceText(cx, id, e, { hAlign: code[0], vAlign: code[1] });
});

// ---- layers from objects: LAYMCUR, LAYISO, LAYUNISO, LAYOFF, LAYON, LAYFRZ, LAYTHW, LAYLCK, LAYULK ----------------

/** The layers in effect before LAYISO, to be put back by LAYUNISO. */
const ISO = new WeakMap<Interp, Map<string, boolean> | null>();

defCommand("LAYMCUR", [], async function* (cx) {
  const obj = yield { prompt: "Select object whose layer is to be current:", entity: true };
  if (obj.kind === "enter") return;
  cx.doc.setCurrentLayer(readObject(cx, selectionOne(obj)).layer);
});

/** The layers of the objects picked, with Enter ending the picks. */
async function* layersPicked(cx: Cx, prompt: string): AsyncGenerator<Want, Set<string>, Answer> {
  const ids = yield* selectLoop(cx, prompt);
  const names = new Set<string>();
  for (const id of ids) {
    const e = cx.doc.get(id);
    if (e) names.add(e.layer);
  }
  return names;
}

defCommand("LAYISO", [], async function* (cx) {
  const keep = yield* layersPicked(cx, "Select objects on the layers to isolate:");
  if (keep.size === 0) return;
  const doc = cx.doc;
  if (!ISO.get(cx.it)) {
    ISO.set(cx.it, new Map(doc.layers().map((l) => [l.name, l.visible] as const)));
  }
  for (const l of doc.layers()) doc.setLayer(l.name, { visible: keep.has(l.name) });
});

// LAYUNISO takes nothing: every layer goes back to how it was before LAYISO (all on when there was no LAYISO).
defCommand("LAYUNISO", [], async function* (cx) {
  const saved = ISO.get(cx.it);
  ISO.set(cx.it, null);
  for (const l of cx.doc.layers()) cx.doc.setLayer(l.name, { visible: saved?.get(l.name) ?? true });
});

/** Turns layers off, or back on: the objects picked name the layers; Enter with nothing picked turns every layer on (LAYON, LAYTHW). */
function layerSwitch(name: string, aliases: readonly string[], visible: boolean, allWhenEmpty: boolean): void {
  defCommand(name, aliases, async function* (cx) {
    const names = yield* layersPicked(cx, "Select objects:");
    if (names.size === 0) {
      if (allWhenEmpty) for (const l of cx.doc.layers()) cx.doc.setLayer(l.name, { visible: true });
      return;
    }
    for (const n of names) cx.doc.setLayer(n, { visible });
  });
}

layerSwitch("LAYOFF", [], false, false);
layerSwitch("LAYFRZ", [], false, false);
layerSwitch("LAYON", [], true, true);
layerSwitch("LAYTHW", [], true, true);

// Locks have no effect in Rodeo's classes; the picks are taken and nothing changes.
for (const name of ["LAYLCK", "LAYULK"]) {
  defCommand(name, [], async function* (cx) {
    yield* layersPicked(cx, "Select objects:");
  });
}

// ---- properties: MATCHPROP (PAINTER), PROPERTIES, DDMODIFY, SETBYLAYER ---------------------------------------

defCommand("MATCHPROP", ["PAINTER"], async function* (cx) {
  const src = yield { prompt: "Select source object:", entity: true };
  if (src.kind === "enter") return;
  const s = readObject(cx, selectionOne(src));
  const ids = yield* selectLoop(cx, "Select destination object(s):");
  if (ids.length === 0) return;
  cx.doc.setLook(ids, { layer: s.layer, pen: s.penByLayer ? "bylayer" : s.pen, fill: s.fillByLayer ? "bylayer" : s.fill, weight: s.weight });
});

/** PROPERTIES and DDMODIFY open a dialog in AutoCAD; here the objects are taken and nothing changes. */
for (const name of ["PROPERTIES", "DDMODIFY"]) {
  defCommand(name, [], async function* (cx) {
    yield* selectLoop(cx, "Select objects:");
  });
}

defCommand("SETBYLAYER", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  for (const id of ids) {
    const e = cx.doc.get(id);
    if (!e) continue;
    cx.doc.setLook([id], { layer: e.layer, pen: "bylayer", fill: "bylayer", weight: cx.doc.layer(e.layer)?.weight ?? e.weight });
  }
});

// ---- the clipboard: COPYCLIP, CUTCLIP, PASTECLIP, COPYBASE ------------------------------------------------------

interface Clip {
  readonly items: { readonly e: NewEnt; readonly look: EntLook }[];
  readonly base: V3;
}

const CLIPS = new WeakMap<Interp, Clip>();
const ORIGIN: V3 = [0, 0, 0];

/** An object as the shape it is drawn from, when Rodeo can copy it; null otherwise. */
function newOf(e: Ent): NewEnt | null {
  switch (e.kind) {
    case "line":
      return e.a && e.b ? { kind: "line", a: e.a, b: e.b } : null;
    case "circle":
      return e.center && e.radius !== undefined ? { kind: "circle", center: e.center, radius: e.radius } : null;
    case "arc":
      return e.center && e.radius !== undefined ? { kind: "arc", center: e.center, radius: e.radius, start: e.start ?? 0, sweep: e.sweep ?? 360 } : null;
    case "ellipse":
      return e.center && e.radius !== undefined ? { kind: "ellipse", center: e.center, radius: e.radius, radiusY: e.radiusY ?? e.radius } : null;
    case "polyline":
      return e.points ? { kind: "polyline", points: e.points, closed: !!e.closed } : null;
    case "poly3d":
      return e.points ? { kind: "poly3d", points: e.points, closed: !!e.closed } : null;
    case "text":
      return e.at ? { kind: "text", at: e.at, text: e.text ?? "", height: e.height ?? 0, angle: e.angle, hAlign: e.hAlign, vAlign: e.vAlign } : null;
    case "point":
      return e.at ? { kind: "point", at: e.at } : null;
    case "insert":
      return e.at && e.block ? { kind: "insert", block: e.block, at: e.at, angle: e.angle } : null;
    default:
      return null;
  }
}

function copyToClip(cx: Cx, ids: readonly string[], base: V3): Clip {
  const items: Clip["items"][number][] = [];
  for (const id of ids) {
    const e = cx.doc.get(id);
    if (!e) continue;
    const n = newOf(e);
    if (n) items.push({ e: n, look: lookFor(e) });
  }
  const clip: Clip = { items, base };
  CLIPS.set(cx.it, clip);
  return clip;
}

/** The new shape moved by (dx, dy); the shapes that have no plan points are moved as they are. */
function movedNew(n: NewEnt, dx: number, dy: number): NewEnt {
  const mv = (p: V3): V3 => [p[0] + dx, p[1] + dy, p[2]];
  switch (n.kind) {
    case "line":
      return { ...n, a: mv(n.a), b: mv(n.b) };
    case "circle":
    case "arc":
    case "ellipse":
      return { ...n, center: mv(n.center) };
    case "polyline":
    case "poly3d":
      return { ...n, points: n.points.map(mv) };
    case "text":
    case "point":
    case "insert":
      return { ...n, at: mv(n.at) };
    default:
      return n;
  }
}

defCommand("COPYBASE", [], async function* (cx) {
  const base = pointOf(yield { prompt: "Specify base point:", points: true });
  if (base === null) return;
  const ids = yield* selectLoop(cx, "Select objects:");
  copyToClip(cx, ids, cx.toMm(base));
});

defCommand("COPYCLIP", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  copyToClip(cx, ids, CLIPS.get(cx.it)?.base ?? ORIGIN);
});

defCommand("CUTCLIP", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  copyToClip(cx, ids, CLIPS.get(cx.it)?.base ?? ORIGIN);
  if (ids.length) cx.doc.erase(ids);
});

defCommand("PASTECLIP", [], async function* (cx) {
  const at = pointOf(yield { prompt: "Specify insertion point:", points: true });
  const clip = CLIPS.get(cx.it);
  if (at === null || !clip) return;
  const p = cx.toMm(at);
  const dx = p[0] - clip.base[0];
  const dy = p[1] - clip.base[1];
  for (const it of clip.items) cx.doc.add(movedNew(it.e, dx, dy), it.look);
});

// ---- one-answer settings: the sysvar each command keeps -----------------------------------------------------

/** The one-answer settings: the name, the sysvar it sets (null: none kept), the sysvar's default, and the prompt. */
const SETTINGS: readonly [name: string, sysvar: string | null, initial: Val, prompt: string][] = [
  ["OSMODE", "OSMODE", 0n, "Enter new value for OSMODE:"],
  ["BLIPMODE", "BLIPMODE", 1n, "Enter mode [ON/OFF] <On>:"],
  ["FILL", "FILLMODE", 1n, "Enter mode [ON/OFF] <On>:"],
  ["QTEXT", "QTEXTMODE", 0n, "Enter mode [ON/OFF] <Off>:"],
  ["DRAGMODE", "DRAGMODE", 2n, "Enter drag mode [ON/OFF/Auto] <Auto>:"],
  ["APERTURE", "APERTURE", 10n, "Enter object snap target height <10>:"],
  ["FILEDIA", "FILEDIA", 1n, "Enter new value for FILEDIA <1>:"],
  ["TILEMODE", "TILEMODE", 1n, "Enter new value for TILEMODE <1>:"],
  ["CECOLOR", "CECOLOR", "BYLAYER", "Enter new value for CECOLOR <BYLAYER>:"],
  ["UCSICON", null, "ON", "Enter an option [ON/OFF/All/Noorigin/ORigin] <ON>:"],
  ["BASE", null, null, "Specify base point:"],
  ["ELEV", null, 0, "Specify new default elevation <0.0000>:"],
  ["PLAN", null, null, "Enter an option [Current UCS/Ucs/World] <Current>:"],
  ["VPOINT", null, null, "Specify a view point or [Rotate] <display compass and tripod>:"],
  ["SHADEMODE", null, null, "Enter an option [2D/3D/Hidden/Realistic/Conceptual] <2D>:"],
  ["VSCURRENT", null, null, "Enter an option [2D Wireframe/Wireframe/Hidden/Realistic/Conceptual/Shaded/Shaded with edges/Shades of grey/Sketchy/X-ray/Other] <Current>:"],
  ["VISUALSTYLES", null, null, "Enter an option [2D Wireframe/Wireframe/Hidden/Realistic/Conceptual/Shaded/Shaded with edges/Shades of grey/Sketchy/X-ray/Other] <Current>:"],
  ["VIEWRES", null, null, "Do you want fast zooms? [Yes/No] <Y>:"],
];

function settingValue(a: Answer): Val {
  if (a.kind === "keyword") return a.word.toUpperCase() === "ON" ? 1n : a.word.toUpperCase() === "OFF" ? 0n : a.word;
  if (a.kind === "number") return Number.isInteger(a.n) ? BigInt(a.n) : a.n;
  if (a.kind === "text") return a.s;
  return null;
}

for (const [name, sysvar, , prompt] of SETTINGS) {
  defCommand(name, [], async function* (cx) {
    const a = yield { prompt, numbers: true, text: true, points: name === "BASE", keywords: [["On", "ON"], ["Off", "OFF"]], orCommand: true };
    if (a.kind === "enter") return;
    if (sysvar !== null) setSysvar(cx.it, sysvar, settingValue(a));
  });
}

// ---- views, documents and the things Rodeo does on its own -----------------------------------------------------

/** The named views VIEW keeps for the session (a view is not drawn in Rodeo, so restoring one changes nothing). */
const VIEWS = new WeakMap<Interp, Set<string>>();

defCommand("VIEW", [], async function* (cx) {
  const views = VIEWS.get(cx.it) ?? new Set<string>();
  VIEWS.set(cx.it, views);
  for (;;) {
    const a = yield { prompt: "Enter an option [?/Delete/Restore/Save/Window]:", text: true, keywords: [["?", "?"], "Delete", "Restore", "Save", "Window"], orCommand: true };
    if (a.kind === "enter") return;
    const kw = keywordOf(a);
    if (kw === "?") continue;
    if (kw === null || kw === "Window") continue;
    const name = textOf(yield { prompt: "Enter view name to " + kw.toLowerCase() + ":", text: true });
    if (name === null || name === "") continue;
    if (kw === "Save") views.add(name.toUpperCase());
    if (kw === "Delete") views.delete(name.toUpperCase());
  }
});

/** Document and file commands: each takes its answers and says that Rodeo's own File menu does this. */
const DOCUMENT_COMMANDS = ["NEW", "OPEN", "CLOSE", "QUIT", "EXIT", "RECOVER", "AUDIT", "XREF", "IMAGE", "EXPORT", "DXFOUT", "DXFIN", "PLOT", "PUBLISH", "MENULOAD", "SETVER", "DVIEW", "VPORTS"];

for (const name of DOCUMENT_COMMANDS) {
  defCommand(name, [], async function* (cx) {
    cx.it.write(`${name}: Rodeo's own File menu does this. Nothing was done here.\n`);
    for (;;) {
      const a = yield { prompt: `Enter an option for ${name} (Enter to finish):`, text: true, points: true, numbers: true, orCommand: true };
      if (a.kind === "enter") return;
    }
  });
}

// Commands with no prompt that do nothing here: the view is not 3D and the drawing is never regenerated.
for (const name of ["HIDE", "RENDER", "3DORBIT", "MSPACE", "PSPACE", "MODEL"]) {
  defCommand(name, [], async function* (cx) {
    cx.it.write(`${name}: Rodeo draws every change as it is made. Nothing was done here.\n`);
  });
}

defCommand("TIME", [], async function* (cx) {
  cx.it.write(`${new Date().toString()}\n`);
});
defCommand("STATUS", [], async function* (cx) {
  cx.it.write("Rodeo: no drawing status report is kept for programs.\n");
});
defCommand("ABOUT", [], async function* (cx) {
  cx.it.write("Rodeo: a browser CAD editor. AutoLISP here runs on Rodeo's own interpreter.\n");
});

// LAYOUT: only the option that sets the current sheet is taken; the others are not supported.
defCommand("LAYOUT", [], async function* () {
  const a = yield { prompt: "Enter an option [Copy/Delete/New/Template/Rename/SaveAs/Set/?]:", text: true, keywords: [["Copy", "C"], ["Delete", "D"], ["New", "N"], ["Template", "T"], ["Rename", "R"], ["SaveAs", "SA"], ["Set", "S"], "?"] };
  if (a.kind === "enter") return;
  const kw = keywordOf(a);
  if (kw === "Set") {
    yield { prompt: "Enter name of layout to set current:", text: true };
    return;
  }
  if (kw === "?") return;
  throw new LispError(`LAYOUT: ${kw ?? "that option"} isn't supported yet`);
});

/**
 * Registers the sysvars the settings keep, where no other family has them. Called by command.ts's install,
 * after the other command families (so an existing sysvar is never replaced).
 */
export function installExtra(it: Interp): void {
  for (const [, sysvar, initial] of SETTINGS) {
    if (sysvar !== null) ensureSysvar(it, sysvar, initial as Val);
  }
}
