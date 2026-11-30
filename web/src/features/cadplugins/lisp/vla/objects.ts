// THE VLA OBJECT MODEL: the ActiveX-style objects AutoCAD's Visual LISP names with vla-, vlax- and vlr-.
//
// Every kind of object is one entry in KINDS below: its properties (get, and put where AutoCAD allows
// it), its methods, the kind it extends, and (for a collection) its items. Nothing is registered one
// name at a time: the VLA- names are resolved when they are called, through the interpreter's fallback
// (see vla.ts), so a new member is one line in the right kind.
//
// Worked example: a property and a method on AcadCircle. Keys are the member name in capitals with no
// dashes or underscores (vla-get-Radius and vla-put-Radius both use RADIUS; vla-addLine uses ADDLINE).
//
//   AcadCircle: {
//     name: "AcadCircle", parent: "AcadEntity", objectName: "AcDbCircle",
//     props: {
//       RADIUS: {
//         get: (it, o) => num(needEnt(it, o).radius ?? 0) ..., // a plain LISP value, in AutoLISP units
//         put: (it, o, v) => reshapeWith(it, o, (e) => ({ ...e, radius: ... })), // drawn again through GuestDoc
//       },
//     },
//     methods: {
//       OFFSET: (it, o, a) => ...,   // (interp, object, arguments) -> LISP value (may be a Promise)
//     },
//   }
//
// Conventions:
//  - Lengths and points are in AutoLISP units: use `lispPoint` / `drawingPoint` and `lispLength` / `drawingLength`
//    (host.ts's unit, see there). GuestDoc works in millimetres and degrees.
//  - A property that AutoCAD keeps and Rodeo has no place for is kept in memory on the interpreter (`memory`),
//    and the kind's documentation says so. Nothing is written to the drawing for it.
//  - A method that cannot be done yet throws the AutoCAD-style error through `unsupported` (never a no-op).
//  - A collection gets Count and Item for free (from its `items`); `vlax-for` and `vlax-map-collection` use `items`.
//  - Objects hold their drawing id in `ref.id` (an object's ref is mutable: a reshape that draws the object
//    again changes it).

import type { Ent, EntLook, NewEnt, V3 } from "../../guestDoc.ts";
import { turnAbout } from "../../guestDoc.ts";
import type { Interp } from "../eval.ts";
import { aciOf, cssOf, dxfTypeOf, enameFor, handleFor, idForHandle, parseCss, renameId } from "../dxf.ts";
import { prin1 } from "../printer.ts";
import { fromMm, needDoc, needUi, toMm, unit, sysvar } from "../host.ts";
import { runCommandArgs } from "../builtins/commands/engine.ts";
import { distofValue, rtosText } from "../builtins/strings.ts";
import { Cons, Ename, LispError, PickSet, Sym, VlaObject, T, checkArgs, fromArray, num, pointVal, toArray, type Val } from "../types.ts";
import { asVariant, doubleArray, plain, pointOf, numbersOf } from "./variants.ts";
import { geoArea, geoLength, geoOfEnt, intersections, offsetGeo, polySegments, type Geo, type P3 } from "./curves.ts";

type Getter = (it: Interp, o: VlaObject) => Val;
type Putter = (it: Interp, o: VlaObject, v: Val) => void;
type Method = (it: Interp, o: VlaObject, a: Val[]) => Val | Promise<Val>;

export interface PropDef {
  readonly get?: Getter;
  readonly put?: Putter;
}

export interface KindDef {
  readonly name: string;
  /** the kind whose members this one also has */
  readonly parent?: string;
  /** what ObjectName gives for this kind */
  readonly objectName?: string;
  readonly props?: Readonly<Record<string, PropDef>>;
  readonly methods?: Readonly<Record<string, Method>>;
  /** for a collection: its items, as VLA objects */
  readonly items?: (it: Interp, o: VlaObject) => Val[];
}

/** The key a member is looked up by: its name in capitals with dashes and underscores taken out. */
export function memberKey(name: string): string {
  return name.replace(/[-_]/g, "").toUpperCase();
}

const KINDS: Record<string, KindDef> = {};

/** Adds a kind to the model. A name registered twice throws, as a built-in's does. */
export function defineKind(def: KindDef): void {
  if (KINDS[def.name]) throw new Error(`VLA kind defined twice: ${def.name}`);
  KINDS[def.name] = def;
}

function chain(kind: string): KindDef[] {
  const out: KindDef[] = [];
  for (let k: string | undefined = kind; k !== undefined; k = KINDS[k]?.parent) {
    const d = KINDS[k];
    if (!d) break;
    out.push(d);
  }
  return out;
}

/** A property of a kind (or of the kind it extends), with the collection's Count added for a collection. */
export function findProp(kind: string, k: string): PropDef | undefined {
  for (const d of chain(kind)) {
    const p = d.props?.[k];
    if (p) return p;
  }
  if (k === "COUNT" && itemsDef(kind)) return { get: (it, o) => BigInt(itemsOf(it, o).length) };
  return undefined;
}

/** A method of a kind (or of the kind it extends), with the collection's Item added for a collection. */
export function findMethod(kind: string, k: string): Method | undefined {
  for (const d of chain(kind)) {
    const m = d.methods?.[k];
    if (m) return m;
  }
  if (k === "ITEM" && itemsDef(kind)) return itemMethod;
  return undefined;
}

function itemsDef(kind: string): KindDef | undefined {
  return chain(kind).find((d) => d.items !== undefined);
}

/** The items of a collection object, as VLA objects. */
export function itemsOf(it: Interp, o: VlaObject): VlaObject[] {
  const d = itemsDef(o.kind);
  if (!d?.items) throw new LispError(`ActiveX Server returned the error: ${o.kind} is not a collection`);
  return d.items(it, o).filter((x): x is VlaObject => x instanceof VlaObject);
}

const itemMethod: Method = (it, o, a) => {
  checkArgs(a, 1);
  const items = itemsOf(it, o);
  const key = a[0] ?? null;
  if (typeof key === "bigint") {
    const item = items[Number(key)];
    if (!item) throw new LispError("ActiveX Server returned the error: Invalid index");
    return item;
  }
  if (typeof key === "string") {
    for (const item of items) {
      const name = findProp(item.kind, "NAME")?.get?.(it, item);
      if (typeof name === "string" && name.toUpperCase() === key.toUpperCase()) return item;
    }
    throw new LispError("ActiveX Server returned the error: Key not found");
  }
  throw new LispError(`bad argument type: stringp: ${prin1(key)}`);
};

// ---- per-interpreter state -----------------------------------------------------------------------

export interface VlaState {
  readonly app: VlaObject;
  readonly doc: VlaObject;
  /** what the model keeps in memory (the properties Rodeo has no place for), keyed by owner and member */
  readonly memory: Map<string, Val>;
  readonly objectNumbers: Map<string, bigint>;
  readonly numberObjects: Map<bigint, string>;
  nextNumber: bigint;
  /** selection sets by name */
  readonly sets: Map<string, string[]>;
  /** blocks being built with Blocks.Add: their entities so far, by block name */
  readonly pending: Map<string, string[]>;
  /** a block's insertion base in millimetres, by block name */
  readonly origins: Map<string, V3>;
  /** marks of StartUndoMark groups still open */
  readonly undo: number[];
  /** extended data kept in memory, by object id and application name */
  readonly xdata: Map<string, Map<string, Val>>;
  /** the keywords InitializeUserInput set for the next GetKeyword */
  keywords: string[];
}

const STATE = new WeakMap<Interp, VlaState>();

export function stateOf(it: Interp): VlaState {
  let s = STATE.get(it);
  if (!s) {
    s = {
      app: new VlaObject("AcadApplication", { app: true }),
      doc: new VlaObject("AcadDocument", { doc: true }),
      memory: new Map(),
      objectNumbers: new Map(),
      numberObjects: new Map(),
      nextNumber: 0x2a0000n,
      sets: new Map(),
      pending: new Map(),
      origins: new Map(),
      undo: [],
      xdata: new Map(),
      keywords: [],
    };
    STATE.set(it, s);
  }
  return s;
}

/** A value kept in memory for an owner (an object id, a layer name, or "app"/"doc"), or the fallback. */
export function memoryGet(it: Interp, owner: string, prop: string, fallback: Val): Val {
  const v = stateOf(it).memory.get(`${owner}\u0000${prop}`);
  return v === undefined ? fallback : v;
}

export function memorySet(it: Interp, owner: string, prop: string, v: Val): void {
  stateOf(it).memory.set(`${owner}\u0000${prop}`, v);
}

/** The AutoCAD ObjectID of a drawing object: a number kept for as long as the session runs. */
export function objectNumber(it: Interp, id: string): bigint {
  const s = stateOf(it);
  let n = s.objectNumbers.get(id);
  if (n === undefined) {
    n = s.nextNumber;
    s.nextNumber += 0x10n;
    s.objectNumbers.set(id, n);
    s.numberObjects.set(n, id);
  }
  return n;
}

// ---- shared helpers ------------------------------------------------------------------------------

/** The drawing id an object names (its ref's id), or an error for an object that is not a drawing object. */
export function idOf(o: VlaObject): string {
  const id = (o.ref as { id?: unknown }).id;
  if (typeof id !== "string") throw new LispError(`ActiveX Server returned the error: ${o.kind} is not a drawing object`);
  return id;
}

/** The drawing object's data, in millimetres (GuestDoc), or the error AutoCAD gives for an erased object. */
export function entOf(it: Interp, o: VlaObject): Ent {
  const ent = needDoc(it).get(idOf(o));
  if (!ent) throw new LispError("ActiveX Server returned the error: Object is erased");
  return ent;
}

/** A VLA object for a drawing object (the kind AutoCAD gives that kind of entity). */
export function entityObject(it: Interp, id: string): VlaObject {
  const ent = needDoc(it).get(id);
  return new VlaObject(ent ? kindOfEnt(ent) : "AcadEntity", { id });
}

export function kindOfEnt(ent: Ent): string {
  switch (ent.kind) {
    case "line":
      return "AcadLine";
    case "poly3d":
      return (ent.points?.length ?? 0) === 2 ? "AcadLine" : "Acad3DPolyline";
    case "circle":
      return "AcadCircle";
    case "arc":
      return "AcadArc";
    case "ellipse":
      return "AcadEllipse";
    case "polyline":
      return "AcadLWPolyline";
    case "text":
      return "AcadText";
    case "point":
    case "point3d":
      return "AcadPoint";
    case "insert":
      return "AcadBlockReference";
    case "solid":
      return "AcadSolid";
    default:
      return "AcadEntity";
  }
}

/** A point in AutoLISP units, from millimetres. */
export function lispPoint(it: Interp, p: readonly number[]): Val {
  return pointVal(fromMm(it, p));
}

/** A point in millimetres, from an AutoLISP value (2 or 3 numbers, plain or in a variant). */
export function drawingPoint(it: Interp, v: Val): V3 {
  return toMm(it, pointOf(v));
}

/** A length in millimetres from AutoLISP units. */
export function drawingLength(it: Interp, v: Val): number {
  return num(plain(v)) * unit(it);
}

/** A length in AutoLISP units from millimetres. */
export function lispLength(it: Interp, mm: number): number {
  return mm / unit(it);
}

function rad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function deg(r: number): number {
  return (r * 180) / Math.PI;
}

const TAU = 2 * Math.PI;

function modTau(x: number): number {
  return ((x % TAU) + TAU) % TAU;
}

function flag(v: Val): boolean {
  return v !== null;
}

/** The unsupported method: AutoCAD's error for a member Rodeo does not have yet. */
function unsupported(name: string): Method {
  return () => {
    throw new LispError(`ActiveX Server returned the error: ${name} is not supported in Rodeo yet`);
  };
}

/** The AutoCAD colour index of a "#rrggbb" pen, or 0 for none. */
function aciOfPen(pen: string | null, byLayer: boolean): number {
  if (byLayer) return 256;
  if (pen === null) return 0;
  return aciOf(pen);
}

/** A new object's look: its layer, and pen, fill and weight as the source had them. */
function lookOf(e: Ent): EntLook {
  return {
    layer: e.layer,
    space: e.space,
    pen: e.penByLayer ? "bylayer" : e.pen,
    fill: e.fillByLayer ? "bylayer" : e.fill,
    weight: e.weight,
    name: e.name || undefined,
  };
}

/** The drawing object's geometry as NewEnt in millimetres: what reshaping starts from. */
function newFromEnt(e: Ent): NewEnt | null {
  const pt = (p: readonly number[] | undefined): V3 => [p?.[0] ?? 0, p?.[1] ?? 0, p?.[2] ?? 0];
  switch (e.kind) {
    case "line":
      return { kind: "line", a: pt(e.a), b: pt(e.b) };
    case "poly3d":
      if ((e.points?.length ?? 0) === 2) return { kind: "line", a: pt(e.points?.[0]), b: pt(e.points?.[1]) };
      return { kind: "poly3d", points: (e.points ?? []).map((p) => pt(p)), closed: e.closed ?? false };
    case "circle":
      return { kind: "circle", center: pt(e.center), radius: e.radius ?? 0 };
    case "arc":
      return { kind: "arc", center: pt(e.center), radius: e.radius ?? 0, start: e.start ?? 0, sweep: e.sweep ?? 360 };
    case "ellipse":
      return { kind: "ellipse", center: pt(e.center), radius: e.radius ?? 0, radiusY: e.radiusY ?? 0, start: e.start ?? 0, sweep: e.sweep ?? 360 };
    case "polyline":
      return { kind: "polyline", points: (e.points ?? []).map((p) => pt(p)), closed: e.closed ?? false };
    case "text":
      return { kind: "text", at: pt(e.at), text: e.text ?? "", height: e.height ?? 0, angle: e.angle ?? 0, hAlign: e.hAlign, vAlign: e.vAlign };
    case "point":
    case "point3d":
      return { kind: "point", at: pt(e.at) };
    case "insert":
      return { kind: "insert", block: e.block ?? "", at: pt(e.at), angle: e.angle ?? 0 };
    default:
      return null;
  }
}

/** Gives an object new geometry through GuestDoc.reshape, and follows it when the object is drawn again. */
export function reshapeWith(it: Interp, o: VlaObject, change: (e: NewEnt) => NewEnt): void {
  const doc = needDoc(it);
  const id = idOf(o);
  const ent = doc.get(id);
  if (!ent) throw new LispError("ActiveX Server returned the error: Object is erased");
  const cur = newFromEnt(ent);
  if (!cur) throw new LispError(`ActiveX Server returned the error: ${ent.kind} cannot be changed this way`);
  const nid = doc.reshape(id, change(cur));
  if (nid !== id) {
    renameId(it, id, nid);
    (o.ref as { id: string }).id = nid;
  }
}

/** Sets the look of one object (or the layer, colour or weight it has). */
function setLookOf(it: Interp, o: VlaObject, look: EntLook): void {
  needDoc(it).setLook([idOf(o)], look);
}

/** The entities of the space a space object names (model space: the active design space; paper: the first sheet). */
function spaceIdOf(it: Interp, o: VlaObject): string {
  const doc = needDoc(it);
  if (o.kind === "AcadPaperSpace") {
    const sheet = doc.spaces().find((s) => s.kind === "sheet");
    if (sheet) return sheet.id;
  }
  return doc.activeSpace();
}

/** Adds a new object for a space object, or for a block being built. */
function addTo(it: Interp, o: VlaObject, e: NewEnt, kind?: string): VlaObject {
  const doc = needDoc(it);
  if (o.kind === "AcadBlock") {
    const name = (o.ref as { name: string }).name;
    const list = stateOf(it).pending.get(name);
    if (!list) throw new LispError("ActiveX Server returned the error: Adding to a block that is already defined is not supported yet");
    const id = doc.add(e, { space: doc.activeSpace() });
    list.push(id);
    return kind ? new VlaObject(kind, { id }) : entityObject(it, id);
  }
  const id = doc.add(e, { space: spaceIdOf(it, o) });
  return kind ? new VlaObject(kind, { id }) : entityObject(it, id);
}

/** The ids of the drawing objects a list of VLA objects (or Enames) names. */
function idsOfArgs(v: Val): string[] {
  const p = plain(v);
  const items = p instanceof Cons ? toArray(p) : [];
  return items.map((x) => {
    if (x instanceof VlaObject) return idOf(x);
    if (x instanceof Ename) return x.id;
    throw new LispError(`bad argument type: vla-object: ${prin1(x)}`);
  });
}

/** Flattens a list of numbers, or of points, into the points they make (3 numbers each). */
function pointsFromFlat(v: Val, dims: 2 | 3): V3[] {
  const xs = numbersOf(v);
  if (xs === null) {
    return objectsOrPointList(v);
  }
  if (xs.length % dims !== 0) throw new LispError("bad argument type: point list");
  const out: V3[] = [];
  for (let i = 0; i < xs.length; i += dims) out.push([xs[i] ?? 0, xs[i + 1] ?? 0, dims === 3 ? (xs[i + 2] ?? 0) : 0]);
  return out;
}

function objectsOrPointList(v: Val): V3[] {
  const p = plain(v);
  if (!(p instanceof Cons)) return [];
  return toArray(p).map((x) => pointOf(x) as V3);
}

/** The memory-backed property: kept on the interpreter for an owner. */
let memPropSeq = 0;

/** A property kept in memory: each one has its own name, so two properties of one object never share a value. */
function memProp(key: (o: VlaObject) => string, fallback: Val): PropDef {
  const name = `p${++memPropSeq}`;
  return {
    get: (it, o) => memoryGet(it, key(o), name, fallback),
    put: (it, o, v) => memorySet(it, key(o), name, plain(v)),
  };
}

// ---- the sheets and models ------------------------------------------------------------------------

/** Each member that a memory name keeps, named after the property, for the stub objects. */
function stubProps(names: readonly [string, Val][], owner: (o: VlaObject) => string): Record<string, PropDef> {
  const out: Record<string, PropDef> = {};
  for (const [name, fallback] of names) {
    out[memberKey(name)] = {
      get: (it, o) => memoryGet(it, owner(o), name, fallback),
      put: (it, o, v) => memorySet(it, owner(o), name, plain(v)),
    };
  }
  return out;
}

const SPACE_METHODS: Record<string, Method> = {};

function setSpaceMethods(): void {
  const m = SPACE_METHODS;
  m.ADDLINE = (it, o, a) => {
    checkArgs(a, 2);
    return addTo(it, o, { kind: "line", a: drawingPoint(it, a[0] ?? null), b: drawingPoint(it, a[1] ?? null) });
  };
  m.ADDCIRCLE = (it, o, a) => {
    checkArgs(a, 2);
    return addTo(it, o, { kind: "circle", center: drawingPoint(it, a[0] ?? null), radius: drawingLength(it, a[1] ?? null) });
  };
  m.ADDARC = (it, o, a) => {
    checkArgs(a, 4);
    const start = num(plain(a[2] ?? null));
    const end = num(plain(a[3] ?? null));
    let sweep = modTau(end - start);
    if (sweep < 1e-12) sweep = TAU;
    return addTo(it, o, { kind: "arc", center: drawingPoint(it, a[0] ?? null), radius: drawingLength(it, a[1] ?? null), start: deg(start), sweep: deg(sweep) });
  };
  m.ADDELLIPSE = (it, o, a) => {
    checkArgs(a, 3);
    const major = pointOf(a[1] ?? null);
    const rx = Math.hypot(major[0], major[1]) * unit(it);
    const ratio = num(plain(a[2] ?? null));
    return addTo(it, o, { kind: "ellipse", center: drawingPoint(it, a[0] ?? null), radius: rx, radiusY: rx * ratio, rotation: deg(Math.atan2(major[1], major[0])) });
  };
  m.ADDLIGHTWEIGHTPOLYLINE = (it, o, a) => {
    checkArgs(a, 1);
    const xs = numbersOf(a[0] ?? null);
    if (xs === null || xs.length % 2 !== 0 || xs.length < 4) throw new LispError("bad argument type: list of x y pairs");
    const pts: V3[] = [];
    for (let i = 0; i < xs.length; i += 2) pts.push(toMm(it, [xs[i] ?? 0, xs[i + 1] ?? 0, 0]));
    return addTo(it, o, { kind: "polyline", points: pts, closed: false });
  };
  m.ADDPOLYLINE = (it, o, a) => {
    checkArgs(a, 1);
    const pts = pointsFromFlat(a[0] ?? null, 3).map((p) => toMm(it, p));
    if (pts.length < 2) throw new LispError("bad argument type: at least two vertices");
    if (pts.every((p) => Math.abs(p[2]) < 1e-9)) return addTo(it, o, { kind: "polyline", points: pts, closed: false });
    return addTo(it, o, { kind: "poly3d", points: pts, closed: false });
  };
  m.ADD3DPOLY = (it, o, a) => {
    checkArgs(a, 1);
    const pts = pointsFromFlat(a[0] ?? null, 3).map((p) => toMm(it, p));
    if (pts.length < 2) throw new LispError("bad argument type: at least two vertices");
    return addTo(it, o, { kind: "poly3d", points: pts, closed: false });
  };
  m.ADDTEXT = (it, o, a) => {
    checkArgs(a, 3);
    return addTo(it, o, { kind: "text", at: drawingPoint(it, a[1] ?? null), text: String(plain(a[0] ?? null)), height: drawingLength(it, a[2] ?? null) });
  };
  m.ADDMTEXT = (it, o, a) => {
    checkArgs(a, 3);
    const height = num(sysvar(it, "TEXTSIZE", 2.5)) * unit(it);
    return addTo(it, o, { kind: "text", at: drawingPoint(it, a[0] ?? null), text: String(plain(a[2] ?? null)), height }, "AcadMText");
  };
  m.ADDPOINT = (it, o, a) => {
    checkArgs(a, 1);
    return addTo(it, o, { kind: "point", at: drawingPoint(it, a[0] ?? null) });
  };
  m.ADDSPLINE = (it, o, a) => {
    checkArgs(a, 1, 3);
    const pts = pointsFromFlat(a[0] ?? null, 3).map((p) => toMm(it, p));
    if (pts.length < 2) throw new LispError("bad argument type: at least two points");
    return addTo(it, o, { kind: "polyline", points: pts, closed: false });
  };
  m.ADDSOLID = (it, o, a) => {
    checkArgs(a, 4);
    const [p1, p2, p3, p4] = a.map((v) => drawingPoint(it, v ?? null));
    return addTo(it, o, { kind: "polyline", points: [p1 as V3, p2 as V3, p4 as V3, p3 as V3], closed: true });
  };
  m.ADD3DFACE = (it, o, a) => {
    checkArgs(a, 3, 4);
    const pts = a.map((v) => drawingPoint(it, v ?? null));
    if (pts.length === 3) pts.push(pts[2] as V3);
    return addTo(it, o, { kind: "poly3d", points: pts, closed: true });
  };
  m.ADDBOX = (it, o, a) => {
    checkArgs(a, 4);
    const [x0, y0, z0] = pointOf(a[0] ?? null);
    const L = num(plain(a[1] ?? null));
    const W = num(plain(a[2] ?? null));
    const H = num(plain(a[3] ?? null));
    const c = (x: number, y: number, z: number): V3 => toMm(it, [x0 + x, y0 + y, z0 + z]);
    const faces = [
      [c(0, 0, 0), c(L, 0, 0), c(L, W, 0), c(0, W, 0)],
      [c(0, 0, H), c(0, W, H), c(L, W, H), c(L, 0, H)],
      [c(0, 0, 0), c(0, W, 0), c(0, W, H), c(0, 0, H)],
      [c(L, 0, 0), c(L, 0, H), c(L, W, H), c(L, W, 0)],
      [c(0, 0, 0), c(0, 0, H), c(L, 0, H), c(L, 0, 0)],
      [c(0, W, 0), c(L, W, 0), c(L, W, H), c(0, W, H)],
    ];
    return addTo(it, o, { kind: "mesh", faces: faces.map((f) => f.flat()) }, "AcadSolid");
  };
  m.ADDCYLINDER = (it, o, a) => {
    checkArgs(a, 3);
    return addTo(it, o, { kind: "mesh", faces: cylinderFaces(it, pointOf(a[0] ?? null), num(plain(a[1] ?? null)), num(plain(a[2] ?? null)), false) }, "AcadSolid");
  };
  m.ADDCONE = (it, o, a) => {
    checkArgs(a, 3);
    return addTo(it, o, { kind: "mesh", faces: cylinderFaces(it, pointOf(a[0] ?? null), num(plain(a[1] ?? null)), num(plain(a[2] ?? null)), true) }, "AcadSolid");
  };
  m.ADDSPHERE = (it, o, a) => {
    checkArgs(a, 2);
    const [cx, cy, cz] = pointOf(a[0] ?? null);
    const r = num(plain(a[1] ?? null));
    const faces: number[][] = [];
    const rings = 8;
    const segs = 16;
    const P = (i: number, j: number): V3 => {
      const lat = -Math.PI / 2 + (Math.PI * i) / rings;
      const lon = (TAU * j) / segs;
      return toMm(it, [cx + r * Math.cos(lat) * Math.cos(lon), cy + r * Math.cos(lat) * Math.sin(lon), cz + r * Math.sin(lat)]);
    };
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const f = dedupe([P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)]);
        if (f.length >= 3) faces.push(f.flat());
      }
    }
    return addTo(it, o, { kind: "mesh", faces }, "AcadSolid");
  };
  m.INSERTBLOCK = (it, o, a) => {
    checkArgs(a, 6);
    const name = String(plain(a[1] ?? null));
    for (const s of a.slice(2, 5)) if (Math.abs(num(plain(s ?? null)) - 1) > 1e-12) throw new LispError("ActiveX Server returned the error: InsertBlock scale is not supported yet");
    const doc = needDoc(it);
    const st = stateOf(it);
    if (st.pending.has(name)) flushBlock(it, name);
    if (!doc.blocks().some((b) => b.name.toLowerCase() === name.toLowerCase())) throw new LispError("ActiveX Server returned the error: Invalid block name");
    const id = doc.add({ kind: "insert", block: name, at: drawingPoint(it, a[0] ?? null), angle: deg(num(plain(a[5] ?? null))) }, { space: spaceIdOf(it, o) });
    return entityObject(it, id);
  };
  for (const name of ["ADDHATCH", "ADDREGION", "ADDRAY", "ADDXLINE", "ADDEXTRUDEDSOLID", "ADDDIMALIGNED", "ADDDIMANGULAR", "ADDDIMARC", "ADDDIMDIAMETER", "ADDDIMORDINATE", "ADDDIMRADIAL", "ADDDIMROTATED", "ADDLEADER", "ADDTABLE", "ADDMLINE", "ADDMLEADER", "ADDATTRIBUTE", "ADDMINSERT"]) {
    m[name] = unsupported(name.slice(3));
  }
}

function dedupe(pts: V3[]): V3[] {
  const out: V3[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.hypot(last[0] - p[0], last[1] - p[1], last[2] - p[2]) < 1e-9) continue;
    out.push(p);
  }
  if (out.length > 1) {
    const f = out[0] as V3;
    const l = out[out.length - 1] as V3;
    if (Math.hypot(f[0] - l[0], f[1] - l[1], f[2] - l[2]) < 1e-9) out.pop();
  }
  return out;
}

/** The faces of a cylinder (or a cone, with apex) standing on its base centre: sides as quads, caps as triangles. */
function cylinderFaces(it: Interp, base: number[], r: number, h: number, cone: boolean): number[][] {
  const N = 24;
  const [cx, cy, cz] = base as [number, number, number];
  const ring = (z: number): V3[] => {
    const out: V3[] = [];
    for (let j = 0; j < N; j++) {
      const t = (TAU * j) / N;
      out.push(toMm(it, [cx + r * Math.cos(t), cy + r * Math.sin(t), cz + z]));
    }
    return out;
  };
  const bottom = ring(0);
  const faces: number[][] = [];
  const centre0 = toMm(it, [cx, cy, cz]);
  const apex = toMm(it, [cx, cy, cz + h]);
  if (cone) {
    for (let j = 0; j < N; j++) faces.push([...(bottom[j] as V3), ...(bottom[(j + 1) % N] as V3), ...apex]);
  } else {
    const top = ring(h);
    const centre1 = toMm(it, [cx, cy, cz + h]);
    for (let j = 0; j < N; j++) {
      const k = (j + 1) % N;
      faces.push([...(bottom[j] as V3), ...(bottom[k] as V3), ...(top[k] as V3), ...(top[j] as V3)]);
      faces.push([...centre1, ...(top[j] as V3), ...(top[k] as V3)]);
    }
  }
  for (let j = 0; j < N; j++) faces.push([...centre0, ...(bottom[(j + 1) % N] as V3), ...(bottom[j] as V3)]);
  return faces;
}

/** Makes the block being built into a block definition, and puts an instance of it nowhere (the instance GuestDoc makes is erased). */
function flushBlock(it: Interp, name: string): void {
  const st = stateOf(it);
  const ids = st.pending.get(name) ?? [];
  if (ids.length === 0) throw new LispError("ActiveX Server returned the error: Block has no entities");
  const doc = needDoc(it);
  const base = st.origins.get(name) ?? [0, 0, 0];
  const instance = doc.makeBlock(ids, name, base);
  doc.erase([instance]);
  st.pending.delete(name);
}

/** Entities of a space (or the block's entities, once it is made). */
function spaceItems(it: Interp, o: VlaObject): Val[] {
  const doc = needDoc(it);
  if (o.kind === "AcadBlock") {
    const name = (o.ref as { name: string }).name;
    const pend = stateOf(it).pending.get(name);
    if (pend) return pend.map((id) => entityObject(it, id));
    const inst = doc.all("*").find((e) => e.kind === "insert" && (e.block ?? "").toLowerCase() === name.toLowerCase());
    return inst ? doc.children(inst.id).map((e) => entityObject(it, e.id)) : [];
  }
  const space = o.kind === "AcadPaperSpace" ? spaceIdOf(it, o) : doc.activeSpace();
  return doc.all(space).map((e) => entityObject(it, e.id));
}

// ---- entity members ------------------------------------------------------------------------------

/** The two end points of a straight entity, in millimetres. */
function endsMm(e: Ent): [V3, V3] {
  if (e.kind === "poly3d" && e.points && e.points.length >= 2) return [e.points[0] as V3, e.points[1] as V3];
  return [(e.a ?? [0, 0, 0]) as V3, (e.b ?? [0, 0, 0]) as V3];
}

function geoOf(it: Interp, o: VlaObject): Geo {
  const g = geoOfEnt(entOf(it, o), unit(it));
  if (g === null) throw new LispError("ActiveX Server returned the error: object has no curve");
  return g;
}

function entityCommon(): Record<string, PropDef> {
  return {
    OBJECTNAME: { get: (_it, o) => objectNameOf(o.kind) },
    HANDLE: { get: (it, o) => handleFor(it, idOf(o)) },
    OBJECTID: { get: (it, o) => objectNumber(it, idOf(o)) },
    OWNERID: {
      get: (it, o) => {
        const e = entOf(it, o);
        return objectNumber(it, e.parent ?? e.space);
      },
    },
    LAYER: {
      get: (it, o) => entOf(it, o).layer,
      put: (it, o, v) => setLookOf(it, o, { layer: str(v) }),
    },
    COLOR: {
      get: (it, o) => {
        const e = entOf(it, o);
        return BigInt(aciOfPen(e.pen, e.penByLayer));
      },
      put: (it, o, v) => {
        const n = Number(num(plain(v)));
        setLookOf(it, o, { pen: n === 256 || n === 0 ? "bylayer" : cssOf(n) });
      },
    },
    TRUECOLOR: {
      get: (it, o) => {
        const e = entOf(it, o);
        return colorObject(e.penByLayer ? null : e.pen, e.penByLayer);
      },
      put: (it, o, v) => {
        const c = plain(v);
        if (!(c instanceof VlaObject) || c.kind !== "AcadAcCmColor") throw new LispError("bad argument type: AcadAcCmColor");
        setLookOf(it, o, { pen: cssOfColor(c) });
      },
    },
    LINETYPE: memProp((o) => `e:${(o.ref as { id: string }).id}`, "ByLayer"),
    LINETYPESCALE: memProp((o) => `e:${(o.ref as { id: string }).id}`, 1),
    VISIBLE: { get: (it, o) => memoryGet(it, `e:${idOf(o)}`, "Visible", T), put: (it, o, v) => memorySet(it, `e:${idOf(o)}`, "Visible", plain(v)) },
    ENTITYTRANSPARENCY: memProp((o) => `e:${(o.ref as { id: string }).id}`, 0n),
    LINEWEIGHT: {
      get: (it, o) => BigInt(Math.round(entOf(it, o).weight * 100)),
      put: (it, o, v) => setLookOf(it, o, { weight: Number(num(plain(v))) / 100 }),
    },
    DOCUMENT: { get: (it) => stateOf(it).doc },
    APPLICATION: { get: (it) => stateOf(it).app },
    HASEXTENSIONDICTIONARY: { get: () => null },
    NORMAL: {
      get: () => pointVal([0, 0, 1]),
      put: (_it, _o, v) => {
        const n = pointOf(v);
        if (Math.abs(n[0]) > 1e-12 || Math.abs(n[1]) > 1e-12 || Math.abs(n[2] - 1) > 1e-12) throw new LispError("ActiveX Server returned the error: only the plan normal is supported in Rodeo");
      },
    },
    PLOTSTYLENAME: memProp((o) => `e:${idOf(o)}`, "ByLayer"),
  };
}

function objectNameOf(kind: string): string {
  for (let k: string | undefined = kind; k !== undefined; k = KINDS[k]?.parent) {
    const o = KINDS[k]?.objectName;
    if (o !== undefined) return o;
  }
  return "AcDbEntity";
}

/** A TrueColor object (AcCmColor) from a pen, or a default one. */
function colorObject(pen: string | null, byLayer: boolean): VlaObject {
  if (byLayer || pen === null) return new VlaObject("AcadAcCmColor", { index: byLayer ? 256 : 0, rgb: null });
  const rgb = parseCss(pen);
  return new VlaObject("AcadAcCmColor", { index: aciOf(pen), rgb: [...rgb] });
}

function cssOfColor(c: VlaObject): string {
  const ref = c.ref as { index: number; rgb: number[] | null };
  if (ref.rgb) return "#" + ref.rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
  return cssOf(ref.index);
}

function str(v: Val): string {
  const p = plain(v);
  if (typeof p === "string") return p;
  throw new LispError(`bad argument type: stringp: ${prin1(p)}`);
}

/** The Ename a drawing object is known by (one per object). */
export function enameOf(it: Interp, o: VlaObject): Ename {
  return enameFor(it, idOf(o));
}

export function defineEntityKinds(): void {
  setSpaceMethods();
  const common = entityCommon();
  const entityMethods: Record<string, Method> = {
    DELETE: (it, o) => {
      needDoc(it).erase([idOf(o)]);
      return null;
    },
    ERASE: (it, o) => {
      needDoc(it).erase([idOf(o)]);
      return null;
    },
    COPY: (it, o) => {
      const [id] = needDoc(it).copy([idOf(o)]);
      return id === undefined ? null : entityObject(it, id);
    },
    MOVE: (it, o, a) => {
      checkArgs(a, 2);
      const from = drawingPoint(it, a[0] ?? null);
      const to = drawingPoint(it, a[1] ?? null);
      needDoc(it).move([idOf(o)], to[0] - from[0], to[1] - from[1], to[2] - from[2]);
      return null;
    },
    ROTATE: (it, o, a) => {
      checkArgs(a, 2);
      const base = drawingPoint(it, a[0] ?? null);
      needDoc(it).transform([idOf(o)], turnAbout({ x: base[0], y: base[1] }, deg(num(plain(a[1] ?? null)))));
      return null;
    },
    SCALEENTITY: (it, o, a) => {
      checkArgs(a, 2);
      const base = drawingPoint(it, a[0] ?? null);
      const k = num(plain(a[1] ?? null));
      needDoc(it).transform([idOf(o)], { a: k, b: 0, c: 0, d: k, e: base[0] - base[0] * k, f: base[1] - base[1] * k });
      return null;
    },
    MIRROR: (it, o, a) => {
      checkArgs(a, 2);
      const p1 = drawingPoint(it, a[0] ?? null);
      const p2 = drawingPoint(it, a[1] ?? null);
      const doc = needDoc(it);
      const [copy] = doc.copy([idOf(o)]);
      if (copy === undefined) return null;
      const t = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
      const c2 = Math.cos(2 * t);
      const s2 = Math.sin(2 * t);
      doc.transform([copy], { a: c2, b: s2, c: s2, d: -c2, e: p1[0] - (c2 * p1[0] + s2 * p1[1]), f: p1[1] - (s2 * p1[0] - c2 * p1[1]) });
      return entityObject(it, copy);
    },
    TRANSFORMBY: (it, o, a) => {
      checkArgs(a, 1);
      const rows = plain(a[0] ?? null);
      const m = toArray(rows as Val).map((r) => numbersOf(r) ?? []);
      if (m.length !== 4 || m.some((r) => r.length !== 4)) throw new LispError("bad argument type: 4x4 matrix");
      const k = unit(it);
      const r = (i: number, j: number): number => m[i]?.[j] ?? 0;
      if (Math.abs(r(2, 2) - 1) > 1e-9 || Math.abs(r(2, 0)) + Math.abs(r(2, 1)) + Math.abs(r(0, 2)) + Math.abs(r(1, 2)) + Math.abs(r(2, 3)) > 1e-9) {
        throw new LispError("ActiveX Server returned the error: TransformBy: only plan transforms are supported in Rodeo");
      }
      needDoc(it).transform([idOf(o)], { a: r(0, 0), b: r(1, 0), c: r(0, 1), d: r(1, 1), e: r(0, 3) * k, f: r(1, 3) * k });
      return null;
    },
    GETBOUNDINGBOX: (it, o, a) => {
      checkArgs(a, 2);
      const e = entOf(it, o);
      if (!e.bounds) throw new LispError("ActiveX Server returned the error: object has no bounds");
      const [x0, y0, x1, y1] = e.bounds;
      const zs = e.points && e.points.length > 0 ? e.points.map((p) => p[2] ?? 0) : [0];
      const z0 = Math.min(...zs);
      const z1 = Math.max(...zs);
      const lo = fromMm(it, [x0, y0, z0]);
      const hi = fromMm(it, [x1, y1, z1]);
      const set = (s: Val, v: [number, number, number]): void => {
        if (!(s instanceof Sym)) throw new LispError(`bad argument type: symbol: ${prin1(s)}`);
        it.set(s.name, doubleArray(v));
      };
      set(a[0] ?? null, lo);
      set(a[1] ?? null, hi);
      return null;
    },
    HIGHLIGHT: () => null,
    UPDATE: () => null,
    INTERSECTWITH: (it, o, a) => {
      checkArgs(a, 1, 2);
      const other = a[0];
      if (!(other instanceof VlaObject)) throw new LispError(`bad argument type: vla-object: ${prin1(other ?? null)}`);
      const opt = a.length === 2 ? Number(num(plain(a[1] ?? null))) : 0;
      const g1 = geoOf(it, o);
      const g2 = geoOf(it, other);
      const pts = intersections(g1, g2, (opt & 1) !== 0, (opt & 2) !== 0);
      return fromArray(pts.flatMap((p) => [p[0], p[1], p[2]]));
    },
    OFFSET: (it, o, a) => {
      checkArgs(a, 1);
      const d = drawingLength(it, a[0] ?? null);
      const e = entOf(it, o);
      const g = geoOf(it, o);
      const off = offsetGeo(g, d / unit(it));
      if (!off) throw new LispError("ActiveX Server returned the error: Offset makes no curve");
      const doc = needDoc(it);
      const look = lookOf(e);
      const made = toNewEnts(it, off);
      return fromArray(made.map((ne) => entityObject(it, doc.add(ne, look))));
    },
    GETXDATA: (it, o, a) => {
      checkArgs(a, 3);
      const app = str(a[0] ?? null);
      const data = stateOf(it).xdata.get(idOf(o))?.get(app.toUpperCase()) ?? null;
      const pair = data instanceof Cons ? data : null;
      if (a[1] instanceof Sym) it.set(a[1].name, pair ? pair.car : null);
      if (a[2] instanceof Sym) it.set(a[2].name, pair ? pair.cdr : null);
      return null;
    },
    SETXDATA: (it, o, a) => {
      checkArgs(a, 2);
      const id = idOf(o);
      const per = stateOf(it).xdata.get(id) ?? new Map<string, Val>();
      stateOf(it).xdata.set(id, per);
      per.set("", fromArray([plain(a[0] ?? null), plain(a[1] ?? null)]));
      return null;
    },
    GETEXTENSIONDICTIONARY: unsupported("GetExtensionDictionary"),
    EXPLODE: unsupported("Explode"),
  };

  defineKind({ name: "AcadEntity", objectName: "AcDbEntity", props: common, methods: entityMethods });

  defineKind({
    name: "AcadLine",
    parent: "AcadEntity",
    objectName: "AcDbLine",
    props: {
      STARTPOINT: {
        get: (it, o) => lispPoint(it, endsMm(entOf(it, o))[0]),
        put: (it, o, v) => {
          const p = drawingPoint(it, v);
          reshapeWith(it, o, (e) => (e.kind === "line" ? { ...e, a: p } : e));
        },
      },
      ENDPOINT: {
        get: (it, o) => lispPoint(it, endsMm(entOf(it, o))[1]),
        put: (it, o, v) => {
          const p = drawingPoint(it, v);
          reshapeWith(it, o, (e) => (e.kind === "line" ? { ...e, b: p } : e));
        },
      },
      LENGTH: { get: (it, o) => lispLength(it, Math.hypot(...vecOf(endsMm(entOf(it, o)))) ) },
      ANGLE: {
        get: (it, o) => {
          const [a, b] = endsMm(entOf(it, o));
          return modTau(Math.atan2(b[1] - a[1], b[0] - a[0]));
        },
      },
      DELTA: {
        get: (it, o) => {
          const [a, b] = endsMm(entOf(it, o));
          return lispPoint(it, [b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
        },
      },
    },
  });

  defineKind({
    name: "AcadCircle",
    parent: "AcadEntity",
    objectName: "AcDbCircle",
    props: {
      CENTER: {
        get: (it, o) => lispPoint(it, entOf(it, o).center ?? [0, 0, 0]),
        put: (it, o, v) => {
          const c = drawingPoint(it, v);
          reshapeWith(it, o, (e) => (e.kind === "circle" ? { ...e, center: c } : e));
        },
      },
      RADIUS: {
        get: (it, o) => lispLength(it, entOf(it, o).radius ?? 0),
        put: (it, o, v) => {
          const r = drawingLength(it, v);
          reshapeWith(it, o, (e) => (e.kind === "circle" ? { ...e, radius: r } : e));
        },
      },
      DIAMETER: { get: (it, o) => lispLength(it, 2 * (entOf(it, o).radius ?? 0)) },
      AREA: { get: (it, o) => geoArea(geoOf(it, o)) },
      CIRCUMFERENCE: { get: (it, o) => geoLength(geoOf(it, o)) },
    },
  });

  defineKind({
    name: "AcadArc",
    parent: "AcadEntity",
    objectName: "AcDbArc",
    props: {
      CENTER: {
        get: (it, o) => lispPoint(it, entOf(it, o).center ?? [0, 0, 0]),
        put: (it, o, v) => {
          const c = drawingPoint(it, v);
          reshapeWith(it, o, (e) => (e.kind === "arc" ? { ...e, center: c } : e));
        },
      },
      RADIUS: {
        get: (it, o) => lispLength(it, entOf(it, o).radius ?? 0),
        put: (it, o, v) => {
          const r = drawingLength(it, v);
          reshapeWith(it, o, (e) => (e.kind === "arc" ? { ...e, radius: r } : e));
        },
      },
      STARTANGLE: {
        get: (it, o) => rad(entOf(it, o).start ?? 0),
        put: (it, o, v) => {
          const s = num(plain(v));
          reshapeWith(it, o, (e) => {
            if (e.kind !== "arc") return e;
            const end = rad(e.start) + rad(e.sweep);
            const sweep = modTau(end - s) || TAU;
            return { ...e, start: deg(s), sweep: deg(sweep) };
          });
        },
      },
      ENDANGLE: {
        get: (it, o) => modTau(rad(entOf(it, o).start ?? 0) + rad(entOf(it, o).sweep ?? 360)),
        put: (it, o, v) => {
          const end = num(plain(v));
          reshapeWith(it, o, (e) => {
            if (e.kind !== "arc") return e;
            const sweep = modTau(end - rad(e.start)) || TAU;
            return { ...e, sweep: deg(sweep) };
          });
        },
      },
      STARTPOINT: { get: (it, o) => endOfArc(it, o, false) },
      ENDPOINT: { get: (it, o) => endOfArc(it, o, true) },
      ARCLENGTH: { get: (it, o) => geoLength(geoOf(it, o)) },
      TOTALANGLE: { get: (it, o) => rad(entOf(it, o).sweep ?? 360) },
      AREA: {
        get: (it, o) => {
          const e = entOf(it, o);
          const r = (e.radius ?? 0) / unit(it);
          return (r * r * rad(e.sweep ?? 360)) / 2;
        },
      },
    },
  });

  defineKind({
    name: "AcadEllipse",
    parent: "AcadEntity",
    objectName: "AcDbEllipse",
    props: {
      CENTER: { get: (it, o) => lispPoint(it, entOf(it, o).center ?? [0, 0, 0]) },
      MAJORAXIS: { get: (it, o) => lispPoint(it, [entOf(it, o).radius ?? 0, 0, 0]) },
      MINORAXIS: { get: (it, o) => lispPoint(it, [0, entOf(it, o).radiusY ?? 0, 0]) },
      MAJORRADIUS: { get: (it, o) => lispLength(it, Math.max(entOf(it, o).radius ?? 0, entOf(it, o).radiusY ?? 0)) },
      MINORRADIUS: { get: (it, o) => lispLength(it, Math.min(entOf(it, o).radius ?? 0, entOf(it, o).radiusY ?? 0)) },
      RADIUSRATIO: {
        get: (it, o) => {
          const e = entOf(it, o);
          const a = e.radius ?? 0;
          const b = e.radiusY ?? a;
          return a === 0 ? 0 : Math.min(a, b) / Math.max(a, b);
        },
      },
      STARTANGLE: { get: (it, o) => rad(entOf(it, o).start ?? 0) },
      ENDANGLE: { get: (it, o) => modTau(rad(entOf(it, o).start ?? 0) + rad(entOf(it, o).sweep ?? 360)) },
      AREA: {
        get: (it, o) => {
          const e = entOf(it, o);
          const a = (e.radius ?? 0) / unit(it);
          const b = (e.radiusY ?? 0) / unit(it);
          return Math.PI * a * b * ((e.sweep ?? 360) / 360);
        },
      },
    },
  });

  const polyProps = (threeD: boolean): Record<string, PropDef> => ({
    COORDINATES: {
      get: (it, o) =>
        fromArray(
          (entOf(it, o).points ?? []).flatMap((p) => {
            const q = fromMm(it, [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]);
            return threeD ? [q[0], q[1], q[2]] : [q[0], q[1]];
          }),
        ),
      put: (it, o, v) => {
        const pts = pointsFromFlat(v, threeD ? 3 : 2).map((p) => toMm(it, p));
        reshapeWith(it, o, (e) => (e.kind === "polyline" || e.kind === "poly3d" ? { ...e, points: pts } : e));
      },
    },
    COORDINATE: { get: (it, o) => nthCoord(it, o, 0) },
    CLOSED: {
      get: (it, o) => (entOf(it, o).closed ? T : null),
      put: (it, o, v) => {
        const closed = flag(plain(v));
        reshapeWith(it, o, (e) => (e.kind === "polyline" || e.kind === "poly3d" ? { ...e, closed } : e));
      },
    },
    LENGTH: { get: (it, o) => geoLength(geoOf(it, o)) },
    NUMBEROFVERTICES: { get: (it, o) => BigInt(entOf(it, o).points?.length ?? 0) },
    CONSTANTWIDTH: memProp((o) => `e:${idOf(o)}`, 0),
    ELEVATION: memProp((o) => `e:${idOf(o)}`, 0),
  });
  const polyMethods = (threeD: boolean): Record<string, Method> => ({
    ADDVERTEX: (it, o, a) => {
      checkArgs(a, 2);
      const idx = Number(num(plain(a[0] ?? null)));
      const p = toMm(it, pointOf(a[1] ?? null));
      reshapeWith(it, o, (e) => {
        if (e.kind !== "polyline" && e.kind !== "poly3d") return e;
        const pts = [...e.points];
        pts.splice(Math.max(0, Math.min(idx, pts.length)), 0, p);
        return { ...e, points: pts };
      });
      return null;
    },
    APPENDVERTEX: (it, o, a) => {
      checkArgs(a, 1);
      const p = toMm(it, pointOf(a[0] ?? null));
      reshapeWith(it, o, (e) => (e.kind === "polyline" || e.kind === "poly3d" ? { ...e, points: [...e.points, p] } : e));
      return null;
    },
    COORDINATE: (it, o, a) => {
      checkArgs(a, 1);
      return nthCoord(it, o, Number(num(plain(a[0] ?? null))), threeD);
    },
    GETBULGE: (it, o, a) => {
      checkArgs(a, 1);
      entOf(it, o);
      return 0;
    },
    SETBULGE: () => {
      throw new LispError("ActiveX Server returned the error: Rodeo keeps curved polylines as points, so a bulge cannot be set");
    },
    EXPLODE: (it, o) => {
      const e = entOf(it, o);
      const g = geoOf(it, o);
      const doc = needDoc(it);
      const look = lookOf(e);
      const out: VlaObject[] = [];
      for (const [p, q] of polySegments(g.kind === "poly" ? g.pts : [], g.kind === "poly" ? g.closed : false)) {
        const id = doc.add({ kind: "line", a: toMm(it, p), b: toMm(it, q) }, look);
        out.push(entityObject(it, id));
      }
      doc.erase([idOf(o)]);
      return fromArray(out);
    },
  });

  defineKind({
    name: "AcadLWPolyline",
    parent: "AcadEntity",
    objectName: "AcDbPolyline",
    props: polyProps(false),
    methods: polyMethods(false),
  });
  defineKind({
    name: "AcadPolyline",
    parent: "AcadLWPolyline",
    objectName: "AcDb2dPolyline",
    props: { COORDINATES: polyProps(true).COORDINATES as PropDef },
    methods: { COORDINATE: polyMethods(true).COORDINATE as Method },
  });
  defineKind({
    name: "Acad3DPolyline",
    parent: "AcadEntity",
    objectName: "AcDb3dPolyline",
    props: polyProps(true),
    methods: polyMethods(true),
  });

  const textProps = (): Record<string, PropDef> => ({
    TEXTSTRING: {
      get: (it, o) => entOf(it, o).text ?? "",
      put: (it, o, v) => {
        const t = str(v);
        reshapeWith(it, o, (e) => (e.kind === "text" ? { ...e, text: t } : e));
      },
    },
    INSERTIONPOINT: {
      get: (it, o) => lispPoint(it, entOf(it, o).at ?? [0, 0, 0]),
      put: (it, o, v) => {
        const p = drawingPoint(it, v);
        reshapeWith(it, o, (e) => (e.kind === "text" || e.kind === "point" || e.kind === "insert" ? { ...e, at: p } : e));
      },
    },
    TEXTALIGNMENTPOINT: {
      get: (it, o) => lispPoint(it, entOf(it, o).at ?? [0, 0, 0]),
      put: (it, o, v) => {
        const p = drawingPoint(it, v);
        reshapeWith(it, o, (e) => (e.kind === "text" ? { ...e, at: p } : e));
      },
    },
    HEIGHT: {
      get: (it, o) => lispLength(it, entOf(it, o).height ?? 0),
      put: () => {
        throw new LispError("not supported: the height of a text cannot be changed in this drawing");
      },
    },
    ROTATION: {
      get: (it, o) => rad(entOf(it, o).angle ?? 0),
      put: (it, o, v) => {
        const r = deg(num(plain(v)));
        reshapeWith(it, o, (e) => (e.kind === "text" ? { ...e, angle: r } : e));
      },
    },
    ALIGNMENT: {
      get: (it, o) => BigInt(Math.max(0, (entOf(it, o).hAlign ?? 1) - 1)),
      put: (it, o, v) => {
        const h = Number(num(plain(v))) + 1;
        reshapeWith(it, o, (e) => (e.kind === "text" && h >= 1 && h <= 3 ? { ...e, hAlign: h } : e));
      },
    },
    STYLENAME: memProp((o) => `e:${idOf(o)}`, "Standard"),
    SCALEFACTOR: { get: () => 1 },
    OBLIQUEANGLE: memProp((o) => `e:${idOf(o)}`, 0),
    WIDTH: memProp((o) => `e:${idOf(o)}`, 0),
    ATTACHMENTPOINT: memProp((o) => `e:${idOf(o)}`, 1n),
  });
  defineKind({ name: "AcadText", parent: "AcadEntity", objectName: "AcDbText", props: textProps() });
  defineKind({ name: "AcadMText", parent: "AcadText", objectName: "AcDbMText" });

  defineKind({
    name: "AcadPoint",
    parent: "AcadEntity",
    objectName: "AcDbPoint",
    props: {
      COORDINATES: {
        get: (it, o) => lispPoint(it, entOf(it, o).at ?? [0, 0, 0]),
        put: (it, o, v) => {
          const p = drawingPoint(it, v);
          reshapeWith(it, o, (e) => (e.kind === "point" ? { ...e, at: p } : e));
        },
      },
    },
  });

  defineKind({
    name: "AcadBlockReference",
    parent: "AcadEntity",
    objectName: "AcDbBlockReference",
    props: {
      NAME: { get: (it, o) => entOf(it, o).block ?? "" },
      EFFECTIVENAME: { get: (it, o) => entOf(it, o).block ?? "" },
      INSERTIONPOINT: {
        get: (it, o) => lispPoint(it, entOf(it, o).at ?? [0, 0, 0]),
        put: (it, o, v) => {
          const p = drawingPoint(it, v);
          reshapeWith(it, o, (e) => (e.kind === "insert" ? { ...e, at: p } : e));
        },
      },
      ROTATION: {
        get: (it, o) => rad(entOf(it, o).angle ?? 0),
        put: (it, o, v) => {
          const r = deg(num(plain(v)));
          reshapeWith(it, o, (e) => (e.kind === "insert" ? { ...e, angle: r } : e));
        },
      },
      XSCALEFACTOR: { get: () => 1 },
      YSCALEFACTOR: { get: () => 1 },
      ZSCALEFACTOR: { get: () => 1 },
      HASATTRIBUTES: { get: () => null },
      ISDYNAMICBLOCK: { get: () => null },
    },
    methods: {
      GETATTRIBUTES: () => fromArray([]),
      EXPLODE: unsupported("Explode of a block"),
    },
  });

  defineKind({
    name: "AcadSolid",
    parent: "AcadEntity",
    objectName: "AcDb3dSolid",
  });

  defineKind({
    name: "AcadHatch",
    parent: "AcadEntity",
    objectName: "AcDbHatch",
    props: { PATTERNNAME: { get: () => "" } },
  });
}

function vecOf(ends: [V3, V3]): [number, number, number] {
  return [ends[1][0] - ends[0][0], ends[1][1] - ends[0][1], ends[1][2] - ends[0][2]];
}

function endOfArc(it: Interp, o: VlaObject, end: boolean): Val {
  const e = entOf(it, o);
  const c = e.center ?? [0, 0, 0];
  const r = e.radius ?? 0;
  const a = rad(e.start ?? 0) + (end ? rad(e.sweep ?? 360) : 0);
  return lispPoint(it, [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2] ?? 0]);
}

function nthCoord(it: Interp, o: VlaObject, i: number, threeD = false): Val {
  const e = entOf(it, o);
  const p = e.points?.[i];
  if (!p) throw new LispError("ActiveX Server returned the error: Invalid index");
  return threeD ? lispPoint(it, p) : pointVal([fromMm(it, p)[0], fromMm(it, p)[1], 0]);
}

/** New drawing objects for a curve (in AutoLISP units): what Offset draws. */
function toNewEnts(it: Interp, g: Geo): NewEnt[] {
  const k = unit(it);
  const m = (p: P3): V3 => [p[0] * k, p[1] * k, p[2] * k];
  switch (g.kind) {
    case "line":
      return [{ kind: "line", a: m(g.a), b: m(g.b) }];
    case "arc":
      if (g.sweep >= TAU - 1e-9) return [{ kind: "circle", center: m(g.c), radius: g.r * k }];
      return [{ kind: "arc", center: m(g.c), radius: g.r * k, start: deg(g.t0), sweep: deg(g.sweep) }];
    case "poly":
      return [{ kind: "polyline", points: g.pts.map(m), closed: g.closed }];
  }
}

// ---- collections, documents and the application --------------------------------------------------

function layerObject(name: string): VlaObject {
  return new VlaObject("AcadLayer", { name });
}

function layerName(o: VlaObject): string {
  return (o.ref as { name: string }).name;
}

function layerOf(it: Interp, o: VlaObject): { name: string; index: number; visible: boolean; pen: string | null; weight: number; count: number } {
  const l = needDoc(it).layer(layerName(o));
  if (!l) throw new LispError("ActiveX Server returned the error: Object is erased");
  return l;
}

function namedObject(kind: string, name: string): VlaObject {
  return new VlaObject(kind, { name });
}

function nameOf(o: VlaObject): string {
  return (o.ref as { name: string }).name;
}

function selectionIds(it: Interp, o: VlaObject): string[] {
  const r = o.ref as { name: string; pickfirst?: boolean };
  if (r.pickfirst) return [...needDoc(it).selection()];
  return stateOf(it).sets.get(r.name) ?? [];
}

/** A selection (filter) in SSGET's form: the list of pairs (code . value) the two variant arrays make. */
function filterList(ftype: Val, fdata: Val): Val {
  const codes = numbersOf(ftype) ?? [];
  const vals = toArray(plain(fdata) ?? null);
  return fromArray(codes.map((c, i) => new Cons(BigInt(c), plain(vals[i] ?? null))));
}

function filterCodes(ftype: Val): number[] {
  return numbersOf(ftype) ?? [];
}

export function defineDocumentKinds(): void {
  const appProps: Record<string, PropDef> = {
    ACTIVEDOCUMENT: { get: (it) => stateOf(it).doc },
    DOCUMENTS: { get: () => new VlaObject("AcadDocuments", {}) },
    NAME: { get: () => "Rodeo" },
    CAPTION: { get: () => "Rodeo" },
    FULLNAME: { get: () => "Rodeo" },
    PATH: { get: () => "" },
    VERSION: { get: () => "24.3" },
    VISIBLE: memProp(() => "app", T),
    PREFERENCES: { get: () => new VlaObject("AcadPreferences", {}) },
  };
  const zoom = (it: Interp, kind: "extents" | "all" | "previous" | "window" | "center" | "scale", a?: unknown, b?: unknown): void => {
    it.host.zoom?.(kind, a, b);
  };
  defineKind({
    name: "AcadApplication",
    props: appProps,
    methods: {
      GETINTERFACEOBJECT: () => null,
      UPDATE: () => null,
      EVAL: async (it, _o, a) => {
        checkArgs(a, 1);
        return it.evalText(str(a[0] ?? null));
      },
      ZOOMEXTENTS: (it) => (zoom(it, "extents"), null),
      ZOOMALL: (it) => (zoom(it, "all"), null),
      ZOOMPREVIOUS: (it) => (zoom(it, "previous"), null),
      ZOOMWINDOW: (it, _o, a) => {
        checkArgs(a, 2);
        zoom(it, "window", drawingPoint(it, a[0] ?? null), drawingPoint(it, a[1] ?? null));
        return null;
      },
      ZOOMCENTER: (it, _o, a) => {
        checkArgs(a, 2);
        zoom(it, "center", drawingPoint(it, a[0] ?? null), num(plain(a[1] ?? null)));
        return null;
      },
      ZOOMSCALED: (it, _o, a) => {
        checkArgs(a, 2);
        zoom(it, "scale", num(plain(a[1] ?? null)));
        return null;
      },
    },
  });

  defineKind({
    name: "AcadDocuments",
    items: (it) => [stateOf(it).doc],
    methods: { ITEM: (it, _o, a) => (a.length === 1 ? stateOf(it).doc : null) },
  });

  defineKind({
    name: "AcadPreferences",
    props: {
      FILES: { get: () => new VlaObject("AcadPreferencesStub", { group: "Files" }) },
      DISPLAY: { get: () => new VlaObject("AcadPreferencesStub", { group: "Display" }) },
      DRAFTING: { get: () => new VlaObject("AcadPreferencesStub", { group: "Drafting" }) },
      OPENSAVE: { get: () => new VlaObject("AcadPreferencesStub", { group: "OpenSave" }) },
      OUTPUT: { get: () => new VlaObject("AcadPreferencesStub", { group: "Output" }) },
      PROFILE: { get: () => new VlaObject("AcadPreferencesStub", { group: "Profile" }) },
      SELECTION: { get: () => new VlaObject("AcadPreferencesStub", { group: "Selection" }) },
      SYSTEM: { get: () => new VlaObject("AcadPreferencesStub", { group: "System" }) },
      USER: { get: () => new VlaObject("AcadPreferencesStub", { group: "User" }) },
    },
  });
  defineKind({
    name: "AcadPreferencesStub",
    props: stubProps(
      [
        ["SupportPath", ""],
        ["TempFilePath", ""],
        ["ShowScrollBars", T],
        ["LayoutCreateViewport", T],
      ],
      (o) => `pref:${(o.ref as { group: string }).group}`,
    ),
  });

  defineKind({
    name: "AcadDocument",
    props: {
      APPLICATION: { get: (it) => stateOf(it).app },
      NAME: { get: (it) => docName(it) },
      FULLNAME: { get: (it) => docName(it) },
      PATH: { get: () => "" },
      SAVED: { get: () => T },
      ACTIVELAYER: {
        get: (it) => layerObject(needDoc(it).currentLayer()),
        put: (it, _o, v) => {
          const l = plain(v);
          if (!(l instanceof VlaObject) || l.kind !== "AcadLayer") throw new LispError("bad argument type: vla-object: AcadLayer");
          needDoc(it).setCurrentLayer(nameOf(l));
        },
      },
      ACTIVESPACE: { get: () => 1n, put: () => undefined },
      ACTIVELINETYPE: memProp(() => "doc", "ByLayer"),
      ACTIVETEXTSTYLE: memProp(() => "doc", "Standard"),
      ACTIVEDIMSTYLE: memProp(() => "doc", "Standard"),
      ACTIVEUCS: { get: () => new VlaObject("AcadUCS", { name: "" }) },
      ACTIVELAYOUT: { get: () => new VlaObject("AcadLayout", { name: "Model" }) },
      MODELSPACE: { get: () => new VlaObject("AcadModelSpace", {}) },
      PAPERSPACE: { get: () => new VlaObject("AcadPaperSpace", {}) },
      LAYERS: { get: () => new VlaObject("AcadLayers", {}) },
      BLOCKS: { get: () => new VlaObject("AcadBlocks", {}) },
      LINETYPES: { get: () => new VlaObject("AcadLinetypes", {}) },
      TEXTSTYLES: { get: () => new VlaObject("AcadTextStyles", {}) },
      DIMSTYLES: { get: () => new VlaObject("AcadDimStyles", {}) },
      DICTIONARIES: { get: () => new VlaObject("AcadDictionaries", {}) },
      SELECTIONSETS: { get: () => new VlaObject("AcadSelectionSets", {}) },
      LAYOUTS: { get: () => new VlaObject("AcadLayouts", {}) },
      VIEWPORTS: { get: () => new VlaObject("AcadViewports", {}) },
      UTILITY: { get: () => new VlaObject("AcadUtility", {}) },
      DATABASE: { get: () => new VlaObject("AcadDatabase", {}) },
      PICKFIRSTSELECTIONSET: { get: () => new VlaObject("AcadSelectionSet", { name: "PickFirst", pickfirst: true }) },
    },
    methods: {
      GETVARIABLE: (it, _o, a) => {
        checkArgs(a, 1);
        const name = str(a[0] ?? null).toUpperCase();
        const v = it.host.sysvars?.get(name);
        if (!v) throw new LispError("ActiveX Server returned the error: Unknown system variable name");
        return v.get(it);
      },
      SETVARIABLE: (it, _o, a) => {
        checkArgs(a, 2);
        const name = str(a[0] ?? null).toUpperCase();
        const v = it.host.sysvars?.get(name);
        if (!v) throw new LispError("ActiveX Server returned the error: Unknown system variable name");
        if (!v.set) throw new LispError("ActiveX Server returned the error: System variable is read-only");
        v.set(it, plain(a[1] ?? null));
        return null;
      },
      STARTUNDOMARK: (it) => {
        const s = stateOf(it);
        s.undo.push(needDoc(it).beginUndo());
        return null;
      },
      ENDUNDOMARK: (it) => {
        const s = stateOf(it);
        const mark = s.undo.pop();
        if (mark === undefined) throw new LispError("ActiveX Server returned the error: No undo mark is open");
        needDoc(it).endUndo(mark);
        return null;
      },
      REGEN: () => null,
      SAVE: () => null,
      SAVEAS: () => null,
      PURGEALL: () => null,
      SENDCOMMAND: async (it, _o, a) => {
        checkArgs(a, 1);
        const words = str(a[0] ?? null).split(/\s+/).filter((w) => w !== "");
        await runCommandArgs(it, words, false);
        return null;
      },
      HANDLETOOBJECT: (it, _o, a) => {
        checkArgs(a, 1);
        const id = idForHandle(it, str(a[0] ?? null));
        return id === null ? null : entityObject(it, id);
      },
      OBJECTIDTOOBJECT: (it, _o, a) => {
        checkArgs(a, 1);
        const id = stateOf(it).numberObjects.get(BigInt(num(plain(a[0] ?? null))));
        return id === undefined ? null : entityObject(it, id);
      },
      COPYOBJECTS: (it, _o, a) => {
        checkArgs(a, 1, 2);
        const doc = needDoc(it);
        return fromArray(idsOfArgs(a[0] ?? null).flatMap((id) => doc.copy([id]).map((n) => entityObject(it, n))));
      },
      GETEXTENSIONDICTIONARY: unsupported("GetExtensionDictionary"),
    },
  });

  defineKind({
    name: "AcadDatabase",
    props: { APPLICATION: { get: (it) => stateOf(it).app }, NAME: { get: (it) => docName(it) } },
  });

  defineKind({
    name: "AcadUtility",
    methods: utilityMethods(),
  });

  defineKind({
    name: "AcadUCS",
    props: { NAME: { get: (_it, o) => nameOf(o) } },
  });

  // Model and paper space, and the blocks: the same members.
  defineKind({
    name: "AcadModelSpace",
    items: (it, o) => spaceItems(it, o),
    props: { NAME: { get: () => "Model" } },
    methods: SPACE_METHODS,
  });
  defineKind({
    name: "AcadPaperSpace",
    items: (it, o) => spaceItems(it, o),
    props: { NAME: { get: () => "Paper" } },
    methods: SPACE_METHODS,
  });
  defineKind({
    name: "AcadBlock",
    items: (it, o) => spaceItems(it, o),
    props: {
      NAME: { get: (_it, o) => nameOf(o) },
      ORIGIN: {
        get: (it, o) => lispPoint(it, stateOf(it).origins.get(nameOf(o)) ?? [0, 0, 0]),
        put: (it, o, v) => {
          stateOf(it).origins.set(nameOf(o), drawingPoint(it, v));
        },
      },
      ISXREF: { get: () => null },
      ISLAYOUT: { get: () => null },
      ISDYNAMICBLOCK: { get: () => null },
    },
    methods: SPACE_METHODS,
  });

  defineKind({
    name: "AcadBlocks",
    items: (it) => {
      const doc = needDoc(it);
      const names = new Set<string>();
      const out: Val[] = [];
      for (const b of doc.blocks()) {
        names.add(b.name);
        out.push(namedObject("AcadBlock", b.name));
      }
      for (const name of stateOf(it).pending.keys()) if (!names.has(name)) out.push(namedObject("AcadBlock", name));
      return out;
    },
    methods: {
      ADD: (it, _o, a) => {
        checkArgs(a, 2);
        const name = str(a[1] ?? null);
        const doc = needDoc(it);
        if (doc.blocks().some((b) => b.name.toLowerCase() === name.toLowerCase()) || stateOf(it).pending.has(name)) {
          throw new LispError("ActiveX Server returned the error: Key already exists");
        }
        stateOf(it).pending.set(name, []);
        stateOf(it).origins.set(name, drawingPoint(it, a[0] ?? null));
        return namedObject("AcadBlock", name);
      },
    },
  });

  defineKind({
    name: "AcadLayers",
    items: (it) => needDoc(it).layers().map((l) => layerObject(l.name)),
    methods: {
      ADD: (it, _o, a) => {
        checkArgs(a, 1);
        const name = str(a[0] ?? null);
        const doc = needDoc(it);
        if (doc.layer(name)) throw new LispError("ActiveX Server returned the error: Key already exists");
        doc.ensureLayer(name);
        return layerObject(name);
      },
    },
  });

  defineKind({
    name: "AcadLayer",
    props: {
      NAME: {
        get: (_it, o) => layerName(o),
        put: (it, o, v) => {
          const to = str(v);
          needDoc(it).setLayer(layerName(o), { rename: to });
          (o.ref as { name: string }).name = to;
        },
      },
      COLOR: {
        get: (it, o) => BigInt(layerOf(it, o).pen === null ? 0 : aciOf(layerOf(it, o).pen ?? "#ffffff")),
        put: (it, o, v) => {
          const css = cssOf(Number(num(plain(v))));
          needDoc(it).setLayer(layerName(o), { pen: css });
        },
      },
      TRUECOLOR: {
        get: (it, o) => {
          const p = layerOf(it, o).pen;
          return colorObject(p, false);
        },
        put: (it, o, v) => {
          const c = plain(v);
          if (!(c instanceof VlaObject) || c.kind !== "AcadAcCmColor") throw new LispError("bad argument type: AcadAcCmColor");
          needDoc(it).setLayer(layerName(o), { pen: cssOfColor(c) });
        },
      },
      LAYERON: {
        get: (it, o) => (layerOf(it, o).visible ? T : null),
        put: (it, o, v) => needDoc(it).setLayer(layerName(o), { visible: flag(plain(v)) }),
      },
      FREEZE: {
        get: (it, o) => memoryGet(it, `l:${layerName(o)}`, "Freeze", null),
        put: (it, o, v) => {
          const frozen = flag(plain(v));
          memorySet(it, `l:${layerName(o)}`, "Freeze", frozen ? T : null);
          needDoc(it).setLayer(layerName(o), { visible: !frozen });
        },
      },
      LOCK: { get: (it, o) => memoryGet(it, `l:${layerName(o)}`, "Lock", null), put: (it, o, v) => memorySet(it, `l:${layerName(o)}`, "Lock", flag(plain(v)) ? T : null) },
      PLOTTABLE: { get: (it, o) => memoryGet(it, `l:${layerName(o)}`, "Plottable", T), put: (it, o, v) => memorySet(it, `l:${layerName(o)}`, "Plottable", flag(plain(v)) ? T : null) },
      DESCRIPTION: memProp((o) => `l:${layerName(o)}`, ""),
      LINETYPE: memProp((o) => `l:${layerName(o)}`, "Continuous"),
      LINEWEIGHT: {
        get: (it, o) => BigInt(Math.round(layerOf(it, o).weight * 100)),
        put: (it, o, v) => needDoc(it).setLayer(layerName(o), { weight: Number(num(plain(v))) / 100 }),
      },
    },
    methods: {
      DELETE: unsupported("Delete a layer"),
    },
  });

  defineKind({
    name: "AcadLinetypes",
    items: () => ["ByBlock", "ByLayer", "Continuous"].map((n) => namedObject("AcadLinetype", n)),
  });
  defineKind({ name: "AcadLinetype", props: { NAME: { get: (_it, o) => nameOf(o) }, DESCRIPTION: { get: () => "" } } });

  defineKind({
    name: "AcadTextStyles",
    items: () => [namedObject("AcadTextStyle", "Standard")],
  });
  defineKind({
    name: "AcadTextStyle",
    props: {
      NAME: { get: (_it, o) => nameOf(o) },
      FONTFILE: { get: () => "" },
      HEIGHT: { get: () => 0 },
      WIDTHFACTOR: { get: () => 1 },
    },
  });

  defineKind({
    name: "AcadDimStyles",
    items: () => [namedObject("AcadDimStyle", "Standard")],
  });
  defineKind({ name: "AcadDimStyle", props: { NAME: { get: (_it, o) => nameOf(o) } } });

  defineKind({ name: "AcadDictionaries", items: () => [] });
  defineKind({ name: "AcadDictionary", props: { NAME: { get: (_it, o) => nameOf(o) } } });

  defineKind({ name: "AcadViewports", items: () => [] });

  defineKind({
    name: "AcadLayouts",
    items: (it) => [namedObject("AcadLayout", "Model"), ...needDoc(it).spaces().filter((s) => s.kind === "sheet").map((s) => namedObject("AcadLayout", s.name))],
  });
  defineKind({
    name: "AcadLayout",
    props: {
      NAME: { get: (_it, o) => nameOf(o) },
      MODELTYPE: { get: (_it, o) => (nameOf(o) === "Model" ? T : null) },
    },
  });

  defineKind({
    name: "AcadSelectionSets",
    items: (it) => [...stateOf(it).sets.keys()].map((n) => namedObject("AcadSelectionSet", n)),
    methods: {
      ADD: (it, _o, a) => {
        checkArgs(a, 1);
        const name = str(a[0] ?? null);
        const s = stateOf(it);
        if (s.sets.has(name)) throw new LispError("ActiveX Server returned the error: Key already exists");
        s.sets.set(name, []);
        return namedObject("AcadSelectionSet", name);
      },
    },
  });

  defineKind({
    name: "AcadSelectionSet",
    items: (it, o) => selectionIds(it, o).map((id) => entityObject(it, id)),
    props: {
      NAME: { get: (_it, o) => nameOf(o) },
    },
    methods: {
      SELECT: async (it, o, a) => {
        checkArgs(a, 1, 5);
        const mode = Number(num(plain(a[0] ?? null)));
        const word = ({ 0: "W", 1: "C", 2: "P", 3: "L", 5: "X" } as Record<number, string>)[mode];
        if (word === undefined) throw new LispError("ActiveX Server returned the error: selection mode is not supported in Rodeo yet");
        const args: Val[] = [word];
        // window and crossing take two points before the filter; the others take the filter first
        const boxed = word === "W" || word === "C";
        if (boxed) args.push(lispPoint(it, drawingPoint(it, a[1] ?? null)), lispPoint(it, drawingPoint(it, a[2] ?? null)));
        const ft = boxed ? a[3] ?? null : a[1] ?? null;
        const fd = boxed ? a[4] ?? null : a[2] ?? null;
        if (ft !== null && fd !== null) args.push(filterList(ft, fd));
        const r = await it.apply(it.get("SSGET"), args);
        const ids = r instanceof PickSet ? [...r.ids] : [];
        stateOf(it).sets.set(nameOf(o), ids);
        return null;
      },
      SELECTONSCREEN: async (it, o, a) => {
        const codes = a.length >= 1 ? filterCodes(a[0] ?? null) : [];
        const types = codes.includes(0) ? toArray(plain(a[1] ?? null) ?? null) : null;
        const names = types ? (types as Val[]).map((t) => String(t)) : null;
        const ui = needUi(it, "vla-selectonscreen");
        const ans = await ui.entities({ prompt: "Select objects:", accept: names ? (id) => { const e = needDoc(it).get(id); return e !== null && names.includes(dxfTypeOf(e)); } : undefined });
        if (ans.kind === "cancel") throw new LispError("Function cancelled");
        stateOf(it).sets.set(nameOf(o), ans.kind === "value" ? [...ans.value] : []);
        return null;
      },
      ADDITEMS: (it, o, a) => {
        checkArgs(a, 1);
        const cur = stateOf(it).sets.get(nameOf(o)) ?? [];
        for (const id of idsOfArgs(a[0] ?? null)) if (!cur.includes(id)) cur.push(id);
        stateOf(it).sets.set(nameOf(o), cur);
        return null;
      },
      REMOVEITEMS: (it, o, a) => {
        checkArgs(a, 1);
        const drop = new Set(idsOfArgs(a[0] ?? null));
        stateOf(it).sets.set(nameOf(o), (stateOf(it).sets.get(nameOf(o)) ?? []).filter((id) => !drop.has(id)));
        return null;
      },
      CLEAR: (it, o) => {
        stateOf(it).sets.set(nameOf(o), []);
        return null;
      },
      DELETE: (it, o) => {
        stateOf(it).sets.delete(nameOf(o));
        return null;
      },
    },
  });
}

function docName(it: Interp): string {
  return needDoc(it).s.doc.info.fileName || "Drawing";
}

function utilityMethods(): Record<string, Method> {
  const sym2 = (v: Val | undefined): Sym | null => (v instanceof Sym ? v : null);
  const picked = (ans: { kind: string }): void => {
    if (ans.kind === "cancel") throw new LispError("Function cancelled");
  };
  return {
    GETPOINT: async (it, _o, a) => {
      const target = sym2(a[0]);
      const prompt = String(plain((target ? a[1] : a[0]) ?? null) ?? "");
      const ans = await needUi(it, "vla-getpoint").point({ prompt: prompt || "Specify point:" });
      picked(ans);
      const p = ans.kind === "value" ? lispPoint(it, ans.value) : null;
      if (target) it.set(target.name, p === null ? null : asVariant(p));
      return p;
    },
    GETSTRING: async (it, _o, a) => {
      const spaces = flag(plain(a[0] ?? null));
      const ans = await needUi(it, "vla-getstring").text({ prompt: String(plain(a[1] ?? null) ?? ""), spaces });
      picked(ans);
      if (ans.kind === "value") return String(ans.value);
      if (ans.kind === "text" || ans.kind === "keyword") return ans.kind === "text" ? ans.text : ans.word;
      return "";
    },
    GETINTEGER: async (it, _o, a) => {
      const ans = await needUi(it, "vla-getinteger").text({ prompt: String(plain(a[0] ?? null) ?? ""), spaces: false });
      picked(ans);
      const t = ans.kind === "text" ? ans.text : ans.kind === "keyword" ? ans.word : "";
      return /^-?\d+$/.test(t.trim()) ? BigInt(t.trim()) : null;
    },
    GETREAL: async (it, _o, a) => {
      const ans = await needUi(it, "vla-getreal").text({ prompt: String(plain(a[0] ?? null) ?? ""), spaces: false });
      picked(ans);
      const t = ans.kind === "text" ? ans.text : ans.kind === "keyword" ? ans.word : "";
      const n = Number(t.trim());
      return t.trim() !== "" && Number.isFinite(n) ? n : null;
    },
    GETKEYWORD: async (it, _o, a) => {
      const ans = await needUi(it, "vla-getkeyword").text({ prompt: String(plain(a[0] ?? null) ?? ""), keywords: stateOf(it).keywords, spaces: false });
      picked(ans);
      if (ans.kind === "keyword") return ans.word;
      if (ans.kind === "text") return ans.text;
      return null;
    },
    GETENTITY: async (it, _o, a) => {
      const ans = await needUi(it, "vla-getentity").entity({ prompt: String(plain(a[2] ?? null) ?? "Select object:") });
      picked(ans);
      if (ans.kind !== "value") return null;
      const obj = entityObject(it, ans.value.id);
      if (a[0] instanceof Sym) it.set(a[0].name, obj);
      if (a[1] instanceof Sym) it.set(a[1].name, asVariant(lispPoint(it, ans.value.at)));
      return null;
    },
    INITIALIZEUSERINPUT: (it, _o, a) => {
      const words = String(plain(a[1] ?? null) ?? "").split(" ").filter((w) => w !== "");
      stateOf(it).keywords = words;
      return null;
    },
    PROMPT: (it, _o, a) => {
      it.write(String(plain(a[0] ?? null) ?? ""));
      return null;
    },
    POLARPOINT: (_it, _o, a) => {
      checkArgs(a, 3);
      const p = pointOf(a[0] ?? null);
      const ang = num(plain(a[1] ?? null));
      const d = num(plain(a[2] ?? null));
      return pointVal([p[0] + d * Math.cos(ang), p[1] + d * Math.sin(ang), p[2]]);
    },
    ANGLETOREAL: (_it, _o, a) => {
      checkArgs(a, 2);
      const v = distofValue(str(a[0] ?? null), 2);
      if (v === null) throw new LispError("ActiveX Server returned the error: Invalid angle");
      const unitCode = Number(num(plain(a[1] ?? null)));
      return unitCode === 2 ? (v * Math.PI) / 200 : unitCode === 3 ? v : (v * Math.PI) / 180;
    },
    REALTOSTRING: (_it, _o, a) => {
      checkArgs(a, 2, 3);
      const mode = Number(num(plain(a[1] ?? null)));
      const prec = a.length === 3 ? Number(num(plain(a[2] ?? null))) : 4;
      return rtosText(num(plain(a[0] ?? null)), mode >= 1 && mode <= 5 ? mode : 2, prec, false);
    },
    DISTANCETOREAL: (_it, _o, a) => {
      checkArgs(a, 2);
      const v = distofValue(str(a[0] ?? null), Number(num(plain(a[1] ?? null))));
      return v === null ? null : v;
    },
    ANGLEFROMXAXIS: (_it, _o, a) => {
      checkArgs(a, 2);
      const p = pointOf(a[0] ?? null);
      const q = pointOf(a[1] ?? null);
      return modTau(Math.atan2(q[1] - p[1], q[0] - p[0]));
    },
    TRANSLATECOORDINATES: (_it, _o, a) => a[0] ?? null,
  };
}

// ---- the fallback: VLA- names resolved on their object ----------------------------------------------

/** Calls a member the way vla-get-, vla-put- and vla-<method> name it. */
export async function callMember(it: Interp, name: string, args: Val[]): Promise<Val> {
  const up = name.toUpperCase();
  const rest = up.slice(4);
  if (args.length === 0) throw new LispError("too few arguments");
  const o = args[0];
  if (!(o instanceof VlaObject)) throw new LispError(`bad argument type: vla-object: ${prin1(o ?? null)}`);
  if (rest.startsWith("GET-")) {
    const pname = memberKey(rest.slice(4));
    const prop = findProp(o.kind, pname);
    if (prop?.get) {
      if (args.length !== 1) throw new LispError("too many arguments");
      return prop.get(it, o);
    }
    const m = findMethod(o.kind, memberKey(rest));
    if (m) return await m(it, o, args.slice(1));
    throw unknownName(rest.slice(4));
  }
  if (rest.startsWith("PUT-")) {
    const prop = findProp(o.kind, memberKey(rest.slice(4)));
    if (!prop) throw unknownName(rest.slice(4));
    if (!prop.put) throw new LispError("ActiveX Server returned the error: Property is read-only");
    if (args.length !== 2) throw new LispError(args.length < 2 ? "too few arguments" : "too many arguments");
    prop.put(it, o, args[1] ?? null);
    return null;
  }
  const m = findMethod(o.kind, memberKey(rest));
  if (m) return await m(it, o, args.slice(1));
  const prop = findProp(o.kind, memberKey(rest));
  if (prop?.get) {
    if (args.length !== 1) throw new LispError("too many arguments");
    return prop.get(it, o);
  }
  throw unknownName(rest);
}

function unknownName(name: string): LispError {
  return new LispError(`ActiveX Server returned the error: unknown name: ${name.replace(/-/g, "").toUpperCase()}`);
}

/** Whether a VLA- name exists for the kind of this object (vlax-property-available-p and vlax-method-applicable-p). */
export function kindHasProp(kind: string, name: string): boolean {
  return findProp(kind, memberKey(name)) !== undefined;
}

export function kindHasMethod(kind: string, name: string): boolean {
  return findMethod(kind, memberKey(name)) !== undefined;
}

export function kindHasPut(kind: string, name: string): boolean {
  return findProp(kind, memberKey(name))?.put !== undefined;
}

/** The member names a kind has, for vlax-dump-object. */
export function kindMembers(kind: string): { props: string[]; methods: string[] } {
  const props = new Set<string>();
  const methods = new Set<string>();
  for (const d of chain(kind)) {
    for (const k of Object.keys(d.props ?? {})) props.add(k);
    for (const k of Object.keys(d.methods ?? {})) methods.add(k);
  }
  if (itemsDef(kind)) {
    props.add("COUNT");
    methods.add("ITEM");
  }
  return { props: [...props].sort(), methods: [...methods].sort() };
}

/** The set of kinds the model knows, for checks and for the report. */
export function allKinds(): string[] {
  return Object.keys(KINDS).sort();
}

/** The VLA kinds a list of values ends up as: a VlaObject's kind, or nil. */
export function kindOf(v: Val): string | null {
  return v instanceof VlaObject ? v.kind : null;
}

/** The entity id a VLA object or an Ename names (when it names a drawing object), or null. */
export function idOfAny(v: Val): string | null {
  if (v instanceof Ename) return v.id;
  if (v instanceof VlaObject) {
    const id = (v.ref as { id?: unknown }).id;
    return typeof id === "string" ? id : null;
  }
  return null;
}

let defined = false;

/** Defines every kind once per process (the kinds are shared by all interpreters). Called by vla.ts's install. */
export function defineAllKinds(): void {
  if (defined) return;
  defined = true;
  defineEntityKinds();
  defineDocumentKinds();
}
