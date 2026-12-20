// AutoCAD's view of a Rodeo drawing object: the DXF association lists that entget gives and entmake and
// entmod take, the colour index table, and the handles. A pure mapping: it reads the drawing only through
// the host's GuestDoc (needDoc), and it is imported by the entity family and by any other team that needs
// AutoCAD's names for what is drawn. Lengths and points are in drawing units and angles in radians on this
// side; GuestDoc has millimetres and degrees, so every value crosses through unit(it) and the turn helpers.

import type { Ent, EntLook, NewEnt, V3 } from "../guestDoc.ts";
import type { Interp } from "./eval.ts";
import { fromMm, needDoc, toMm, unit } from "./host.ts";
import { Cons, Ename, LispError, fromArray, num, point, toArray, type Val } from "./types.ts";
import {
  arcAngles,
  aciOf as aciOfPkg,
  cssOf as cssOfPkg,
  ellipseAxes,
  exactAci as exactAciPkg,
  parseCss as parseCssPkg,
} from "@rodeo.build/dxf/lispDxf";

export type { EntLook, NewEnt };

const TAU = 2 * Math.PI;

// ---- colours -----------------------------------------------------------------------------------

// The colour and angle maths (the index table, parseCss, cssOf, aciOf, exactAci, arcAngles, ellipseAxes) is in the dxf
// package (@rodeo.build/dxf/lispDxf: routed to dxf.wasm, with its TypeScript behind it). These wrappers keep AutoLISP's
// messages for a bad colour or index.

type Rgb = readonly [number, number, number];

/** Parses "#rrggbb" or "#rgb" (any case). */
export function parseCss(css: string): Rgb {
  const c = parseCssPkg(css);
  if (c === null) throw new LispError(`bad colour: ${css}`);
  return c;
}

/** The colour of an AutoCAD index colour (1 to 255), as "#rrggbb". 7 is "#000000", the light-background black. */
export function cssOf(aci: number): string {
  const css = cssOfPkg(aci);
  if (css === null) throw new LispError(`bad colour index: ${aci}`);
  return css;
}

/** The index colour nearest to a "#rrggbb" colour. #ffffff is 7 (white on a dark background, black on a light one). */
export function aciOf(css: string): number {
  const n = aciOfPkg(css);
  if (n === null) throw new LispError(`bad colour: ${css.toLowerCase()}`);
  return n;
}

/** The index colour exactly equal to a colour, or null when it is none of them. */
export function exactAci(css: string): number | null {
  const n = exactAciPkg(css);
  if (n === null && parseCssPkg(css.toLowerCase()) === null) throw new LispError(`bad colour: ${css.toLowerCase()}`);
  return n;
}

export { arcAngles, ellipseAxes } from "@rodeo.build/dxf/lispDxf";

// ---- entity names and handles -----------------------------------------------------------------

interface IdState {
  readonly names: Map<string, Ename>;
  readonly handles: Map<string, string>;
  readonly byHandle: Map<string, string>;
  next: number;
}

const states = new WeakMap<Interp, IdState>();

function state(it: Interp): IdState {
  let s = states.get(it);
  if (!s) {
    s = { names: new Map(), handles: new Map(), byHandle: new Map(), next: 0x1f0 };
    states.set(it, s);
  }
  return s;
}

/** The one Ename for a drawing object (or for an old-style polyline's vertex, "<id>#v<n>", or its SEQEND, "<id>#seqend"). */
export function enameFor(it: Interp, id: string): Ename {
  const s = state(it);
  let e = s.names.get(id);
  if (!e) {
    e = new Ename(id);
    s.names.set(id, e);
  }
  return e;
}

/** The handle of an object: a hex string, the same for as long as the object lives. */
export function handleFor(it: Interp, id: string): string {
  const s = state(it);
  let h = s.handles.get(id);
  if (h === undefined) {
    h = s.next.toString(16).toUpperCase();
    s.next++;
    s.handles.set(id, h);
    s.byHandle.set(h, id);
  }
  return h;
}

/** The object id a handle names, or null. */
export function idForHandle(it: Interp, handle: string): string | null {
  const h = handle.toUpperCase();
  const id = state(it).byHandle.get(h);
  return id ?? null;
}

/**
 * An object's id has changed (GuestDoc.reshape drew it again): every Ename that named the old id now names
 * the new one, and so do its handle and its vertices' names.
 */
export function renameId(it: Interp, from: string, to: string): void {
  if (from === to) return;
  const s = state(it);
  const keys = [...s.names.keys()].filter((k) => k === from || k.startsWith(from + "#"));
  for (const k of keys) {
    const e = s.names.get(k);
    s.names.delete(k);
    if (!e) continue;
    const nk = to + k.slice(from.length);
    (e as unknown as { id: string }).id = nk;
    s.names.set(nk, e);
  }
  const h = s.handles.get(from);
  if (h !== undefined) {
    s.handles.delete(from);
    s.handles.set(to, h);
    s.byHandle.set(h, to);
  }
}

// ---- reading the drawing -----------------------------------------------------------------------

/** The id of an old-style vertex or SEQEND: "<owner>#v<n>" or "<owner>#seqend". */
export function subId(owner: string, part: number | "seqend"): string {
  return part === "seqend" ? `${owner}#seqend` : `${owner}#v${part}`;
}

/** Splits a sub-entity id, or null when the id is an object's own. */
export function splitSub(id: string): { readonly base: string; readonly part: number | "seqend" } | null {
  const m = /^(.*)#(?:v(\d+)|(seqend))$/.exec(id);
  if (!m) return null;
  return { base: m[1] ?? "", part: m[3] ? "seqend" : Number(m[2]) };
}

export type Found =
  | { readonly kind: "ent"; readonly ent: Ent }
  | { readonly kind: "vertex"; readonly owner: Ent; readonly index: number }
  | { readonly kind: "seqend"; readonly owner: Ent };

/** Old-style POLYLINE: a 3D polyline of other than two points, written as a header with VERTEX entities and a SEQEND. */
export function isOldPolyline(ent: Ent): boolean {
  return ent.kind === "poly3d" && (ent.points?.length ?? 0) !== 2;
}

/** What an Ename names now: an object, a vertex of an old-style polyline, or its SEQEND; null when it is gone. */
export function lookupEnt(it: Interp, id: string): Found | null {
  const sub = splitSub(id);
  const doc = needDoc(it);
  const ent = doc.get(sub ? sub.base : id);
  if (!ent) return null;
  if (!sub) return { kind: "ent", ent };
  if (!isOldPolyline(ent)) return null;
  if (sub.part === "seqend") return { kind: "seqend", owner: ent };
  return sub.part < (ent.points?.length ?? 0) ? { kind: "vertex", owner: ent, index: sub.part } : null;
}

/** The DXF type name an object is written as. */
export function dxfTypeOf(ent: Ent): string {
  switch (ent.kind) {
    case "line":
      return "LINE";
    case "circle":
      return "CIRCLE";
    case "arc":
      return "ARC";
    case "ellipse":
      return "ELLIPSE";
    case "polyline":
      return "LWPOLYLINE";
    case "poly3d":
      return ent.points?.length === 2 ? "LINE" : "POLYLINE";
    case "text":
      return "TEXT";
    case "point":
    case "point3d":
      return "POINT";
    case "insert":
      return "INSERT";
    case "group":
      return "RODEO_GROUP";
    case "solid":
      return "3DSOLID";
    case "image":
      return "IMAGE";
    default:
      return "RODEO_" + ent.typeName.toUpperCase().replace(/\s+/g, "_");
  }
}

// ---- Rodeo to DXF --------------------------------------------------------------------------------

function pair(code: number, v: Val): Cons {
  return new Cons(BigInt(code), v);
}

function ptPair(code: number, p: readonly number[]): Cons {
  return pair(code, fromArray([p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]));
}

const radOf = (deg: number): number => (deg * Math.PI) / 180;
const normRad = (r: number): number => ((r % TAU) + TAU) % TAU;

/** AutoCAD's vertical text justification (group 73) for Rodeo's vAlign. */
function v73(v: number): number {
  switch (v) {
    case 1:
      return 3;
    case 3:
      return 2;
    case 5:
      return 1;
    default:
      return 0;
  }
}

/** The colour groups: 62 for an index colour, 420 as well when the colour is not one of them; none when ByLayer. */
function colourPairs(ent: Ent): Cons[] {
  if (ent.penByLayer || ent.pen === null) return [];
  const css = ent.pen.toLowerCase();
  const exact = exactAci(css);
  const out = [pair(62, BigInt(exact ?? aciOf(css)))];
  if (exact === null) out.push(pair(420, BigInt(parseInt(css.slice(1), 16))));
  return out;
}

/**
 * An object as AutoCAD's association list (what entget gives): group -1 is its Ename, and the geometry is in
 * drawing units and radians. Old-style polylines give the header only; their vertices come from vertexDxf.
 */
export function entToDxf(it: Interp, ent: Ent): Val {
  const k = unit(it);
  const len = (mm: number): number => mm / k;
  const pt = (p: readonly number[]): number[] => [...fromMm(it, p)];
  const out: Val[] = [pair(-1, enameFor(it, ent.id)), pair(0, dxfTypeOf(ent))];
  if (ent.parent) out.push(pair(330, enameFor(it, ent.parent)));
  out.push(pair(5, handleFor(it, ent.id)), pair(100, "AcDbEntity"), pair(67, 0n), pair(410, "Model"), pair(8, ent.layer));
  out.push(...colourPairs(ent));
  if (ent.weight > 0) out.push(pair(370, BigInt(Math.round(ent.weight * 100))));
  switch (ent.kind) {
    case "line":
      out.push(pair(100, "AcDbLine"), ptPair(10, pt(ent.a ?? [0, 0, 0])), ptPair(11, pt(ent.b ?? [0, 0, 0])));
      break;
    case "circle":
      out.push(pair(100, "AcDbCircle"), ptPair(10, pt(ent.center ?? [0, 0, 0])), pair(40, len(ent.radius ?? 0)));
      break;
    case "arc": {
      const a = arcAngles(ent.start ?? 0, ent.sweep ?? 360);
      out.push(pair(100, "AcDbCircle"), ptPair(10, pt(ent.center ?? [0, 0, 0])), pair(40, len(ent.radius ?? 0)));
      out.push(pair(100, "AcDbArc"), pair(50, a.start), pair(51, a.end));
      break;
    }
    case "ellipse": {
      const e = ellipseAxes(ent.radius ?? 0, ent.radiusY ?? ent.radius ?? 0, ent.start ?? 0, ent.sweep ?? 360);
      const major = [len(e.major[0]), len(e.major[1]), 0];
      out.push(pair(100, "AcDbEllipse"), ptPair(10, pt(ent.center ?? [0, 0, 0])), ptPair(11, major));
      out.push(pair(40, e.ratio), pair(41, e.start), pair(42, e.end));
      break;
    }
    case "polyline": {
      const pts = ent.points ?? [];
      out.push(pair(100, "AcDbPolyline"), pair(90, BigInt(pts.length)), pair(70, ent.closed ? 1n : 0n), pair(43, 0));
      out.push(pair(38, 0));
      for (const p of pts) out.push(pair(10, fromArray([len(p[0]), len(p[1])])), pair(40, 0), pair(41, 0), pair(42, 0));
      break;
    }
    case "poly3d": {
      const pts = ent.points ?? [];
      if (pts.length === 2) {
        out.push(pair(100, "AcDbLine"), ptPair(10, pt(pts[0] ?? [0, 0, 0])), ptPair(11, pt(pts[1] ?? [0, 0, 0])));
      } else {
        out.push(pair(100, "AcDb3dPolyline"), pair(66, 1n), ptPair(10, [0, 0, 0]), pair(70, ent.closed ? 9n : 8n));
      }
      break;
    }
    case "text":
      out.push(pair(100, "AcDbText"), ptPair(10, pt(ent.at ?? [0, 0, 0])), pair(40, len(ent.height ?? 0)), pair(1, ent.text ?? ""));
      out.push(pair(50, radOf(ent.angle ?? 0)), pair(7, "Standard"));
      out.push(pair(72, BigInt(Math.max(0, (ent.hAlign ?? 1) - 1))), pair(73, BigInt(v73(ent.vAlign ?? 1))), ptPair(11, pt(ent.at ?? [0, 0, 0])));
      break;
    case "point":
    case "point3d":
      out.push(pair(100, "AcDbPoint"), ptPair(10, pt(ent.at ?? [0, 0, 0])));
      break;
    case "insert":
      out.push(pair(100, "AcDbBlockReference"), pair(2, ent.block ?? ""), ptPair(10, pt(ent.at ?? [0, 0, 0])));
      out.push(pair(41, 1), pair(42, 1), pair(43, 1), pair(50, radOf(ent.angle ?? 0)));
      break;
    case "group":
      out.push(pair(2, ent.name));
      break;
    default:
      break;
  }
  if (ent.kind !== "poly3d" || (ent.points?.length ?? 0) === 2) out.push(ptPair(210, [0, 0, 1]));
  return fromArray(out);
}

/** One vertex of an old-style polyline, or its SEQEND, as the entity list entget gives. */
export function vertexDxf(it: Interp, owner: Ent, index: number | "seqend"): Val {
  const id = subId(owner.id, index);
  const out: Val[] = [pair(-1, enameFor(it, id))];
  if (index === "seqend") {
    out.push(pair(0, "SEQEND"), pair(330, enameFor(it, owner.id)), pair(5, handleFor(it, id)), pair(100, "AcDbEntity"), pair(8, owner.layer));
    return fromArray(out);
  }
  const p = owner.points?.[index] ?? [0, 0, 0];
  const q = fromMm(it, p);
  out.push(pair(0, "VERTEX"), pair(330, enameFor(it, owner.id)), pair(5, handleFor(it, id)), pair(100, "AcDbEntity"), pair(8, owner.layer));
  out.push(pair(100, "AcDbVertex"), pair(100, "AcDb3dPolylineVertex"), ptPair(10, [q[0], q[1], q[2]]), pair(70, 32n));
  return fromArray(out);
}

// ---- DXF to Rodeo --------------------------------------------------------------------------------

export type Pair = readonly [number, Val];

/** A list's groups in order, as [code, value] pairs. */
export function pairsOf(list: Val): Pair[] {
  return toArray(list).map((p) => {
    if (!(p instanceof Cons) || typeof p.car !== "bigint") throw new LispError("bad entity list");
    return [Number(p.car), p.cdr] as const;
  });
}

export function firstOf(ps: readonly Pair[], code: number): Val | undefined {
  return ps.find((p) => p[0] === code)?.[1];
}

export function allOf(ps: readonly Pair[], code: number): Val[] {
  return ps.filter((p) => p[0] === code).map((p) => p[1]);
}

/** Group 70's bit 1: closed. Absent means open. */
function closedFlag(ps: readonly Pair[]): boolean {
  const f = firstOf(ps, 70);
  return f !== undefined && (num(f) & 1) === 1;
}

/** A group's number, or the error AutoLISP gives for a value of the wrong kind. */
function numOf(v: Val | undefined, code: number): number {
  if (v === undefined) throw new LispError(`entmake: group ${code} is missing`);
  return num(v);
}

/** A point in drawing units from a list, as millimetres. */
export function mmPoint(it: Interp, v: Val | undefined, code: number): V3 {
  if (v === undefined) throw new LispError(`entmake: group ${code} is missing`);
  return toMm(it, point(v));
}

/** The look a list asks for: its layer, colour and line weight. Colour absent means ByLayer, as AutoCAD has it. */
export function lookOf(ps: readonly Pair[]): EntLook {
  const layer = firstOf(ps, 8);
  const rgb = firstOf(ps, 420);
  const idx = firstOf(ps, 62);
  const w = firstOf(ps, 370);
  let pen: string | undefined;
  if (rgb !== undefined) pen = "#" + num(rgb).toString(16).padStart(6, "0");
  else if (idx === undefined) pen = "bylayer";
  else {
    const n = num(idx);
    if (n === 256) pen = "bylayer";
    else if (n >= 1 && n <= 255) pen = cssOf(n);
  }
  const weight = w !== undefined && num(w) >= 0 ? num(w) / 100 : undefined;
  return {
    ...(typeof layer === "string" ? { layer } : {}),
    ...(pen !== undefined ? { pen } : {}),
    ...(weight !== undefined ? { weight } : {}),
  };
}

/** The attachment of a TEXT or MTEXT from AutoCAD's codes: Rodeo's hAlign and vAlign. */
function textAlign(h: number, v: number): { readonly hAlign: number; readonly vAlign: number } {
  // 72: 0 left, 1 centre, 2 right; 3 to 5 (aligned, middle, fit) are taken as centre
  const hAlign = h === 2 ? 3 : h === 1 || h >= 3 ? 2 : 1;
  const vAlign = v === 3 ? 1 : v === 2 ? 3 : v === 1 ? 5 : 4;
  return { hAlign, vAlign };
}

/** MTEXT text as plain text: paragraph breaks become newlines and formatting codes are dropped; escaped characters are kept. */
export function plainMtext(raw: string): string {
  // escaped backslashes and braces are set aside first, so the group braces that go are only the real ones
  const BS = "\u0003";
  const LB = "\u0001";
  const RB = "\u0002";
  const body = raw
    .replace(/\\\\/g, BS)
    .replace(/\\\{/g, LB)
    .replace(/\\\}/g, RB)
    .replace(/\\P/g, "\n")
    .replace(/\\S([^;]*);/g, (_m, x: string) => x.replace(/[\^#]/, "/"))
    .replace(/\\[A-Za-z][^;\\]*;/g, "")
    .replace(/\\[LlOoKk]/g, "")
    .replace(/\\~/g, " ")
    .replace(/[{}]/g, "");
  return body.replace(new RegExp(BS, "g"), "\\").replace(new RegExp(LB, "g"), "{").replace(new RegExp(RB, "g"), "}");
}

/**
 * A sweep in radians from a start to an end, counter-clockwise. The same angle, or one within a millionth of
 * a turn of none (a whole turn written to 8 decimals, say 6.28318531, is a little over 2 pi), is a whole turn.
 */
function sweepOf(from: number, to: number): number {
  if (Math.abs(to - from) < 1e-9) return TAU;
  const s = (((to - from) % TAU) + TAU) % TAU;
  return s < 1e-6 || TAU - s < 1e-6 ? TAU : s;
}

/** The points an entity list gives for a shape with corners (codes 10 to 13), with repeated corners taken out. */
function corners(it: Interp, ps: readonly Pair[], order: readonly number[]): V3[] {
  const pts: V3[] = [];
  for (const c of order) {
    const v = firstOf(ps, 10 + c);
    if (v !== undefined) pts.push(mmPoint(it, v, 10 + c));
  }
  const out: V3[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1] || last[2] !== p[2]) out.push(p);
  }
  while (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) out.pop();
    else break;
  }
  return out;
}

/**
 * An entity list (as entmake and entmod take it) as the drawing's new shape and look. Lengths and points come
 * in drawing units and are made millimetres; angles are radians. Old-style POLYLINE sequences are gathered by
 * entities.ts, since they span several lists.
 */
export function dxfToNew(it: Interp, list: Val): { ent: NewEnt; look: EntLook } {
  const ps = pairsOf(list);
  const t = firstOf(ps, 0);
  if (typeof t !== "string") throw new LispError("entmake: the list has no entity type (group 0)");
  const type = t.toUpperCase();
  const ext = firstOf(ps, 210);
  if (ext !== undefined) {
    const e = point(ext);
    if (e[0] !== 0 || e[1] !== 0 || e[2] !== 1) throw new LispError("entmake: extrusion directions aren't supported yet");
  }
  const k = unit(it);
  const look = lookOf(ps);
  const len = (v: Val | undefined, code: number): number => numOf(v, code) * k;
  let ent: NewEnt;
  switch (type) {
    case "LINE":
      ent = { kind: "line", a: mmPoint(it, firstOf(ps, 10), 10), b: mmPoint(it, firstOf(ps, 11), 11) };
      break;
    case "CIRCLE": {
      const r = len(firstOf(ps, 40), 40);
      if (r <= 0) throw new LispError("entmake: CIRCLE radius must be positive");
      ent = { kind: "circle", center: mmPoint(it, firstOf(ps, 10), 10), radius: r };
      break;
    }
    case "ARC": {
      const center = mmPoint(it, firstOf(ps, 10), 10);
      const a0 = numOf(firstOf(ps, 50), 50);
      const a1 = numOf(firstOf(ps, 51), 51);
      const sweep = sweepOf(a0, a1);
      ent = { kind: "arc", center, radius: len(firstOf(ps, 40), 40), start: normRad(a0) * (180 / Math.PI), sweep: sweep * (180 / Math.PI) };
      break;
    }
    case "ELLIPSE": {
      const center = mmPoint(it, firstOf(ps, 10), 10);
      const major = point(firstOf(ps, 11) ?? fromArray([1, 0, 0]));
      const mlen = Math.hypot(major[0], major[1]) * k;
      const ratio = numOf(firstOf(ps, 40), 40);
      const s = numOf(firstOf(ps, 41), 41);
      const e = numOf(firstOf(ps, 42), 42);
      const span = sweepOf(s, e);
      const full = span >= TAU - 1e-9;
      ent = {
        kind: "ellipse",
        center,
        radius: mlen,
        radiusY: mlen * ratio,
        rotation: Math.atan2(major[1], major[0]) * (180 / Math.PI),
        start: full ? 0 : normRad(s) * (180 / Math.PI),
        sweep: full ? 360 : span * (180 / Math.PI),
      };
      break;
    }
    case "LWPOLYLINE": {
      const elev = firstOf(ps, 38) !== undefined ? numOf(firstOf(ps, 38), 38) : 0;
      const points: V3[] = [];
      const bulges: number[] = [];
      for (const [code, v] of ps) {
        if (code === 10) {
          const p = point(v);
          points.push(toMm(it, [p[0], p[1], elev]));
          bulges.push(0);
        } else if (code === 42 && points.length > 0) bulges[bulges.length - 1] = num(v);
      }
      if (points.length < 2) throw new LispError("entmake: LWPOLYLINE needs two vertices");
      const closed = closedFlag(ps);
      ent = { kind: "polyline", points, closed, bulges };
      break;
    }
    case "SOLID":
    case "TRACE": {
      const pts = corners(it, ps, [0, 1, 3, 2]);
      if (pts.length < 2) throw new LispError(`entmake: ${type} needs three corners`);
      ent = { kind: "polyline", points: pts, closed: true, bulges: [] };
      break;
    }
    case "3DFACE": {
      const pts = corners(it, ps, [0, 1, 2, 3]);
      if (pts.length < 2) throw new LispError("entmake: 3DFACE needs three corners");
      ent = { kind: "polyline", points: pts, closed: true, bulges: [] };
      break;
    }
    case "POINT":
      ent = { kind: "point", at: mmPoint(it, firstOf(ps, 10), 10) };
      break;
    case "INSERT": {
      const name = firstOf(ps, 2);
      if (typeof name !== "string") throw new LispError("entmake: INSERT needs a block name (group 2)");
      const blocks = needDoc(it).blocks();
      const block = blocks.find((b) => b.name.toLowerCase() === name.toLowerCase());
      if (!block) throw new LispError(`entmake: no block named ${name}`);
      for (const code of [41, 42, 43]) {
        const v = firstOf(ps, code);
        if (v !== undefined && num(v) !== 1) throw new LispError("entmake: INSERT scales other than 1 aren't supported yet");
      }
      const rot = firstOf(ps, 50);
      ent = { kind: "insert", block: block.name, at: mmPoint(it, firstOf(ps, 10), 10), angle: rot === undefined ? 0 : num(rot) * (180 / Math.PI) };
      break;
    }
    case "TEXT":
    case "ATTDEF":
    case "ATTRIB": {
      const text = firstOf(ps, 1);
      const h = firstOf(ps, 72);
      const v = firstOf(ps, 73);
      const hv = textAlign(h === undefined ? 0 : num(h), v === undefined ? 0 : num(v));
      const useAlign = (h !== undefined && num(h) !== 0) || (v !== undefined && num(v) !== 0);
      const at = useAlign && firstOf(ps, 11) !== undefined ? mmPoint(it, firstOf(ps, 11), 11) : mmPoint(it, firstOf(ps, 10), 10);
      const rot = firstOf(ps, 50);
      ent = {
        kind: "text",
        at,
        text: typeof text === "string" ? text : "",
        height: len(firstOf(ps, 40), 40),
        angle: rot === undefined ? 0 : num(rot) * (180 / Math.PI),
        hAlign: hv.hAlign,
        vAlign: hv.vAlign,
      };
      break;
    }
    case "MTEXT": {
      // group 3 chunks come first (each up to 250 characters), then the last group 1 chunk
      const chunks: string[] = [];
      for (const [code, v] of ps) if (code === 3 && typeof v === "string") chunks.push(v);
      for (const [code, v] of ps) if (code === 1 && typeof v === "string") chunks.push(v);
      const a = firstOf(ps, 71);
      const att = a === undefined ? 1 : num(a);
      const hAlign = ((att - 1) % 3) + 1;
      const vAlign = att <= 3 ? 1 : att <= 6 ? 3 : 5;
      const rot = firstOf(ps, 50);
      ent = {
        kind: "text",
        at: mmPoint(it, firstOf(ps, 10), 10),
        text: plainMtext(chunks.join("")),
        height: len(firstOf(ps, 40), 40),
        angle: rot === undefined ? 0 : num(rot) * (180 / Math.PI),
        hAlign,
        vAlign,
      };
      break;
    }
    case "SPLINE": {
      const fit = allOf(ps, 11);
      const ctl = fit.length ? fit : allOf(ps, 10);
      const pts = ctl.map((p) => mmPoint(it, p, fit.length ? 11 : 10));
      if (pts.length < 2) throw new LispError("entmake: SPLINE needs points");
      const closed = closedFlag(ps);
      ent = { kind: "polyline", points: pts, closed, bulges: [] };
      break;
    }
    case "POLYLINE":
    case "VERTEX":
    case "SEQEND":
      throw new LispError(`entmake: ${type} is only made as a sequence (POLYLINE, its VERTEX entries, then SEQEND)`);
    default:
      throw new LispError(`entmake: ${type} isn't supported yet`);
  }
  return { ent, look };
}
