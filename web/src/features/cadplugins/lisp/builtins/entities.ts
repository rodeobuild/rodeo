// The entity family: entget, entmake, entmakex, entmod, entdel, entupd, entlast, entnext, handent and
// regapp. Objects are read and changed through GuestDoc only; the DXF mapping is in ../dxf.ts.

import { needDoc } from "../host.ts";
import type { Interp } from "../eval.ts";
import { prin1 } from "../printer.ts";
import {
  dxfToNew,
  dxfTypeOf,
  enameFor,
  entToDxf,
  firstOf,
  idForHandle,
  isOldPolyline,
  lookOf,
  lookupEnt,
  mmPoint,
  pairsOf,
  renameId,
  subId,
  vertexDxf,
  type Pair,
} from "../dxf.ts";
import { Cons, Ename, LispError, T, num, str, type Val } from "../types.ts";
import type { EntLook, NewEnt, V3 } from "../../guestDoc.ts";

/** The DXF type a list's type is taken as when it is changed onto an existing object (entmod): same geometry, other name. */
function sameShape(type: string): string {
  if (type === "MTEXT" || type === "ATTDEF" || type === "ATTRIB") return "TEXT";
  if (type === "SOLID" || type === "TRACE" || type === "3DFACE" || type === "SPLINE") return "LWPOLYLINE";
  return type;
}

/** A POLYLINE header whose VERTEX entries are still coming (entmake's sequence). */
interface Sequence {
  readonly look: EntLook;
  readonly closed: boolean;
  readonly points: V3[];
  readonly bulges: number[];
}

const sequences = new WeakMap<Interp, Sequence>();

function enameArg(v: Val): Ename {
  if (v instanceof Ename) return v;
  throw new LispError(`bad argument type: enamep: ${prin1(v)}`);
}

/** GuestDoc refuses some shapes with a plain error: AutoLISP sees it as its own. */
function guarded<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof LispError) throw e;
    throw new LispError(e instanceof Error ? e.message : String(e));
  }
}

/** The id of the object an Ename names, when it is still in the drawing (its own or a vertex's). */
function liveId(it: Interp, e: Ename): string | null {
  return lookupEnt(it, e.id) ? e.id : null;
}

/** The entity list of an Ename, or nil when it is gone. */
function entityList(it: Interp, e: Ename): Val {
  const found = lookupEnt(it, e.id);
  if (!found) return null;
  if (found.kind === "ent") return entToDxf(it, found.ent);
  if (found.kind === "vertex") return vertexDxf(it, found.owner, found.index);
  return vertexDxf(it, found.owner, "seqend");
}

/** Adds the object a list describes; its id. */
function makeOne(it: Interp, list: Val): string | null {
  const ps: readonly Pair[] = pairsOf(list);
  const t = firstOf(ps, 0);
  const type = typeof t === "string" ? t.toUpperCase() : "";
  const seq = sequences.get(it);
  if (type === "POLYLINE") {
    if (seq) throw new LispError("entmake: POLYLINE inside a POLYLINE sequence");
    const flags = firstOf(ps, 70);
    sequences.set(it, { look: lookOf(ps), closed: flags !== undefined && (num(flags) & 1) === 1, points: [], bulges: [] });
    return null;
  }
  if (type === "VERTEX") {
    if (!seq) throw new LispError("entmake: VERTEX without a POLYLINE");
    seq.points.push(mmPoint(it, firstOf(ps, 10), 10));
    const b = firstOf(ps, 42);
    seq.bulges.push(b === undefined ? 0 : num(b));
    return null;
  }
  if (type === "SEQEND") {
    if (!seq) throw new LispError("entmake: SEQEND without a POLYLINE");
    sequences.delete(it);
    if (seq.points.length < 2) throw new LispError("entmake: a POLYLINE needs two vertices");
    const ent: NewEnt = { kind: "polyline", points: seq.points, closed: seq.closed, bulges: seq.bulges };
    return guarded(() => needDoc(it).add(ent, seq.look));
  }
  if (seq) throw new LispError("entmake: a POLYLINE sequence must end with SEQEND");
  const { ent, look } = dxfToNew(it, list);
  return guarded(() => needDoc(it).add(ent, look));
}

/** The object after `id` among the top-level objects of its design layer, or null. */
function nextOnLayer(it: Interp, space: string, id: string): string | null {
  const list = needDoc(it).all(space);
  const i = list.findIndex((e) => e.id === id);
  if (i < 0 || i + 1 >= list.length) return null;
  return list[i + 1]?.id ?? null;
}

/** Moves each Ename that named `from` onto `to`: entmod gives an object a new id when GuestDoc had to draw it again. */
function follow(it: Interp, from: string, to: string): void {
  renameId(it, from, to);
}

export function install(it: Interp): void {
  it.def("ENTGET", (a, me) => {
    if (a.length < 1 || a.length > 2) throw new LispError(a.length < 1 ? "too few arguments" : "too many arguments");
    // the application list is not read: no xdata is kept
    return entityList(me, enameArg(a[0] ?? null));
  });

  it.def("ENTMAKE", (a, me) => {
    if (a.length === 0) throw new LispError("entmake: starting a block definition isn't supported yet");
    if (a.length > 1) throw new LispError("too many arguments");
    if (!(a[0] instanceof Cons)) throw new LispError(`bad argument type: listp: ${prin1(a[0] ?? null)}`);
    makeOne(me, a[0]);
    return a[0];
  });

  it.def("ENTMAKEX", (a, me) => {
    if (a.length !== 1) throw new LispError(a.length < 1 ? "too few arguments" : "too many arguments");
    if (!(a[0] instanceof Cons)) throw new LispError(`bad argument type: listp: ${prin1(a[0] ?? null)}`);
    const id = makeOne(me, a[0]);
    return id === null ? null : enameFor(me, id);
  });

  it.def("ENTMOD", (a, me) => {
    if (a.length !== 1) throw new LispError(a.length < 1 ? "too few arguments" : "too many arguments");
    const list = a[0] ?? null;
    const ps = pairsOf(list);
    const en = ps.find((p) => p[0] === -1)?.[1];
    if (!(en instanceof Ename)) throw new LispError("entmod: the list has no entity name (group -1)");
    const found = lookupEnt(me, en.id);
    if (!found) throw new LispError("entmod: the entity is erased");
    if (found.kind !== "ent") throw new LispError("entmod: change the polyline itself, not its vertices");
    if (isOldPolyline(found.ent)) throw new LispError("entmod: polylines with vertices aren't supported yet");
    const want = firstOf(ps, 0);
    const wantType = typeof want === "string" ? want.toUpperCase() : "";
    if (sameShape(wantType) !== dxfTypeOf(found.ent)) throw new LispError("entmod: can't change the type of an entity");
    const { ent, look } = dxfToNew(me, list);
    const doc = needDoc(me);
    const id = en.id;
    const made = guarded(() => doc.reshape(id, ent));
    if (made !== id) follow(me, id, made);
    guarded(() => doc.setLook([made], look));
    return T;
  });

  it.def("ENTDEL", (a, me) => {
    if (a.length !== 1) throw new LispError(a.length < 1 ? "too few arguments" : "too many arguments");
    const e = enameArg(a[0] ?? null);
    const found = lookupEnt(me, e.id);
    if (!found) return null;
    if (found.kind !== "ent") throw new LispError("entdel: a polyline's vertices can't be erased one at a time");
    needDoc(me).erase([e.id]);
    return e;
  });

  it.def("ENTUPD", (a, me) => {
    if (a.length !== 1) throw new LispError(a.length < 1 ? "too few arguments" : "too many arguments");
    const e = enameArg(a[0] ?? null);
    return liveId(me, e) === null ? null : e;
  });

  it.def("ENTLAST", (_a, me) => {
    const list = needDoc(me).all();
    const last = list[list.length - 1];
    return last ? enameFor(me, last.id) : null;
  });

  it.def("ENTNEXT", (a, me) => {
    if (a.length > 1) throw new LispError("too many arguments");
    const doc = needDoc(me);
    if (a.length === 0) {
      const first = doc.all()[0];
      return first ? enameFor(me, first.id) : null;
    }
    const e = enameArg(a[0] ?? null);
    const found = lookupEnt(me, e.id);
    if (!found) return null;
    if (found.kind === "ent") {
      const ent = found.ent;
      if (isOldPolyline(ent)) {
        const n = ent.points?.length ?? 0;
        return enameFor(me, subId(ent.id, n > 0 ? 0 : "seqend"));
      }
      const next = nextOnLayer(me, ent.space, ent.id);
      return next === null ? null : enameFor(me, next);
    }
    if (found.kind === "vertex") {
      const n = found.owner.points?.length ?? 0;
      return enameFor(me, subId(found.owner.id, found.index + 1 < n ? found.index + 1 : "seqend"));
    }
    const next = nextOnLayer(me, found.owner.space, found.owner.id);
    return next === null ? null : enameFor(me, next);
  });

  it.def("HANDENT", (a, me) => {
    if (a.length !== 1) throw new LispError(a.length < 1 ? "too few arguments" : "too many arguments");
    const id = idForHandle(me, str(a[0] ?? null, "handent"));
    if (id === null || lookupEnt(me, id) === null) return null;
    return enameFor(me, id);
  });

  // No xdata is kept, so an application name is simply given back.
  it.def("REGAPP", (a) => {
    if (a.length !== 1) throw new LispError(a.length < 1 ? "too few arguments" : "too many arguments");
    return str(a[0] ?? null, "regapp");
  });
}
