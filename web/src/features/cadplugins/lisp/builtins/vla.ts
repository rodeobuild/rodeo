// The vla family of AutoLISP: the ActiveX layer of Visual LISP (vla-, vlax- and vlr- names).
//
// The object model is in ../vla/objects.ts (one table of kinds: add a member there). The vla- names are
// resolved when they are called: this family sets the interpreter's fallback, so `vla-get-foo`, `vla-put-foo`
// and `vla-bar` need no registration. Curve functions (vlax-curve-*) are in ../vla/curves.ts, variants and
// safearrays (vlax-make-variant, vlax-3d-point, ...) in ../vla/variants.ts.
//
// What is not here, and why: there is no COM, so vlax-create-object, vlax-get-object and
// vlax-get-or-create-object give nil (programs that talk to Excel or the shell get nil from them). Reactors are
// registered and can be listed and removed, and two kinds fire: command reactors and lisp reactors, when the
// command engine calls fireReactors (see that function). Registry values and blackboard variables live in
// memory on the interpreter and never leave the session.

import type { Interp } from "../eval.ts";
import { enameFor } from "../dxf.ts";
import { needDoc } from "../host.ts";
import { prin1 } from "../printer.ts";
import { Cons, Ename, LispError, LispExit, Subr, Sym, T, Usubr, VlaObject, checkArgs, fromArray, sym, toArray, type Val } from "../types.ts";
import { callMember, defineAllKinds, entityObject, findMethod, findProp, itemsOf, kindHasMethod, kindHasPut, kindHasProp, kindMembers, memberKey, stateOf } from "../vla/objects.ts";
import { installCurves } from "../vla/curves.ts";
import { asVariant, plain, install as installVariants } from "../vla/variants.ts";

// ---- reactors ------------------------------------------------------------------------------------

/** The reactor types vlr-*-reactor makes, and the events each kind is told about. */
const REACTOR_TYPES = [
  "vlr-object-reactor",
  "vlr-acdb-reactor",
  "vlr-command-reactor",
  "vlr-editor-reactor",
  "vlr-mouse-reactor",
  "vlr-dwg-reactor",
  "vlr-lisp-reactor",
  "vlr-sysvar-reactor",
  "vlr-linker-reactor",
  "vlr-docmanager-reactor",
  "vlr-miscellaneous-reactor",
] as const;

/** The events that fire: the command engine calls fireReactors with one of these. */
export const FIRED_EVENTS: Readonly<Record<string, readonly string[]>> = {
  "vlr-command-reactor": ["vlr-commandWillStart", "vlr-commandEnded", "vlr-commandCancelled", "vlr-unknownCommand"],
  "vlr-lisp-reactor": ["vlr-lispWillStart", "vlr-lispEnded"],
};

interface Reactor {
  readonly type: string;
  data: Val;
  callbacks: Val;
  readonly owners: VlaObject[];
  added: boolean;
  pers: boolean;
}

interface ReactorState {
  readonly all: Reactor[];
  notification: Val;
  current: string | null;
  readonly registry: Map<string, Map<string, Val>>;
  readonly blackboard: Map<string, Val>;
  readonly docVars: Map<string, Val>;
  readonly exports: Map<string, Val>;
  readonly added: Set<string>;
}

const REACTORS = new WeakMap<Interp, ReactorState>();

function reactorsOf(it: Interp): ReactorState {
  let s = REACTORS.get(it);
  if (!s) {
    s = { all: [], notification: null, current: null, registry: new Map(), blackboard: new Map(), docVars: new Map(), exports: new Map(), added: new Set() };
    REACTORS.set(it, s);
  }
  return s;
}

function reactorArg(v: Val | undefined): Reactor & { obj: VlaObject } {
  if (v instanceof VlaObject && v.kind === "VlrReactor") {
    const r = v.ref as Reactor;
    return Object.assign(r, { obj: v });
  }
  throw new LispError(`bad argument type: vlr-reactor: ${prin1(v ?? null)}`);
}

/** The owner objects a program gave: one object, a list of them, or nil (no owner: the application's). */
function ownersArg(v: Val | undefined): VlaObject[] {
  if (v === null || v === undefined) return [];
  if (v instanceof VlaObject) return [v];
  if (v instanceof Cons) return toArray(v).filter((x): x is VlaObject => x instanceof VlaObject);
  return [];
}

function keywordOf(type: string): Val {
  return sym(`:${type.toUpperCase()}`);
}

function newReactor(type: string, owner: Val | undefined, data: Val, callbacks: Val): VlaObject {
  const r: Reactor = { type, data, callbacks, owners: ownersArg(owner), added: false, pers: false };
  return new VlaObject("VlrReactor", r);
}

/** The callbacks an alist names for one event, as a function value, or null. */
function callbackFor(callbacks: Val, event: string): Val {
  for (const pair of toArray(callbacks, true)) {
    if (!(pair instanceof Cons) || !(pair.car instanceof Sym)) continue;
    if (pair.car.name === event.toUpperCase() || pair.car.name === `:${event.toUpperCase()}`) return pair.cdr;
  }
  return null;
}

/**
 * Tells the command reactors and lisp reactors added to the session about an event. The command engine
 * calls this (commands/engine.ts): with "vlr-command-reactor" and vlr-commandWillStart / vlr-commandEnded /
 * vlr-commandCancelled / vlr-unknownCommand, and with "vlr-lisp-reactor" and vlr-lispWillStart / vlr-lispEnded.
 * args is the list the callback gets as its second argument (the command name, or the name and the new one).
 * A reactor's callback that fails writes its error to the console and the others still run.
 */
export async function fireReactors(it: Interp, type: string, event: string, args: Val[]): Promise<void> {
  const s = reactorsOf(it);
  for (const r of [...s.all]) {
    if (!r.added || r.type.toUpperCase() !== type.toUpperCase()) continue;
    const fn = callbackFor(r.callbacks, event);
    if (fn === null) continue;
    const prev = s.current;
    s.current = event;
    try {
      const obj = new VlaObject("VlrReactor", r);
      await it.apply(fn, [obj, fromArray(args)]);
    } catch (e) {
      if (!(e instanceof LispError)) throw e;
      it.write(`${e.message}\n`);
    } finally {
      s.current = prev;
    }
  }
}

// ---- helpers -------------------------------------------------------------------------------------

/** A member name from a symbol or a string. */
function nameArg(v: Val | undefined, fn: string): string {
  if (v instanceof Sym) return v.name;
  if (typeof v === "string") return v;
  throw new LispError(`${fn}: bad argument type: stringp or symbolp: ${prin1(v ?? null)}`);
}

function objectArg(v: Val | undefined): VlaObject {
  if (v instanceof VlaObject) return v;
  throw new LispError(`bad argument type: vla-object: ${prin1(v ?? null)}`);
}

function bool(v: boolean): Val {
  return v ? T : null;
}

/** The drawing id of an Ename or VLA object (a drawing object), or null. */
function idOfArg(v: Val | undefined): string | null {
  if (v instanceof Ename) return v.id;
  if (v instanceof VlaObject) {
    const id = (v.ref as { id?: unknown }).id;
    return typeof id === "string" ? id : null;
  }
  return null;
}

// ---- constants -----------------------------------------------------------------------------------

const VLAX_CONSTANTS: readonly [string, number][] = [
  ["VLAX-VBEMPTY", 0],
  ["VLAX-VBNULL", 1],
  ["VLAX-VBINTEGER", 2],
  ["VLAX-VBLONG", 3],
  ["VLAX-VBSINGLE", 4],
  ["VLAX-VBDOUBLE", 5],
  ["VLAX-VBSTRING", 8],
  ["VLAX-VBOBJECT", 9],
  ["VLAX-VBBOOLEAN", 11],
  ["VLAX-VBVARIANT", 12],
  ["VLAX-VBARRAY", 8192],
];

/** AutoCAD's enumeration constants. Only the values this file is sure of are set; the rest are left undefined (see the report). */
const AC_CONSTANTS: readonly [string, number][] = [
  ["acRed", 1],
  ["acYellow", 2],
  ["acGreen", 3],
  ["acCyan", 4],
  ["acBlue", 5],
  ["acMagenta", 6],
  ["acWhite", 7],
  ["acByBlock", 0],
  ["acByLayer", 256],
  ["acAlignmentLeft", 0],
  ["acAlignmentCenter", 1],
  ["acAlignmentRight", 2],
  ["acAlignmentAligned", 3],
  ["acAlignmentMiddle", 4],
  ["acAlignmentFit", 5],
  ["acAlignmentTopLeft", 6],
  ["acAlignmentTopCenter", 7],
  ["acAlignmentTopRight", 8],
  ["acAlignmentMiddleLeft", 9],
  ["acAlignmentMiddleCenter", 10],
  ["acAlignmentMiddleRight", 11],
  ["acAlignmentBottomLeft", 12],
  ["acAlignmentBottomCenter", 13],
  ["acAlignmentBottomRight", 14],
  ["acAttachmentPointTopLeft", 1],
  ["acAttachmentPointTopCenter", 2],
  ["acAttachmentPointTopRight", 3],
  ["acAttachmentPointMiddleLeft", 4],
  ["acAttachmentPointMiddleCenter", 5],
  ["acAttachmentPointMiddleRight", 6],
  ["acAttachmentPointBottomLeft", 7],
  ["acAttachmentPointBottomCenter", 8],
  ["acAttachmentPointBottomRight", 9],
  ["acPaperSpace", 0],
  ["acModelSpace", 1],
  ["acExtendNone", 0],
  ["acExtendThisEntity", 1],
  ["acExtendOtherEntity", 2],
  ["acExtendBoth", 3],
  ["acLnWtByBlock", 0],
  ["acLnWtByLayer", -1],
  ["acSelectionSetAll", 5],
  ["acScientific", 1],
  ["acDecimal", 2],
  ["acEngineering", 3],
  ["acArchitectural", 4],
  ["acFractional", 5],
];

// ---- install -------------------------------------------------------------------------------------

export function install(it: Interp): void {
  defineAllKinds();
  installVariants(it);
  installCurves(it);

  // The VLA- names resolve on their object. Each name gets one Subr, kept for the rest of the session.
  const resolved = new Map<string, Subr>();
  it.fallback = (name: string): Subr | undefined => {
    const up = name.toUpperCase();
    if (!up.startsWith("VLA-")) return undefined;
    let f = resolved.get(up);
    if (f === undefined) {
      f = new Subr(up, (args, me) => callMember(me, up, args));
      resolved.set(up, f);
    }
    return f;
  };

  it.def("VL-LOAD-COM", () => null);

  it.def("VLAX-GET-ACAD-OBJECT", () => stateOf(it).app);
  it.def("VLAX-ENAME->VLA-OBJECT", (a, me) => {
    checkArgs(a, 1);
    const e = a[0];
    if (!(e instanceof Ename)) throw new LispError(`bad argument type: enamep: ${prin1(e ?? null)}`);
    return needDoc(me).get(e.id) ? entityObject(me, e.id) : null;
  });
  it.def("VLAX-VLA-OBJECT->ENAME", (a, me) => {
    checkArgs(a, 1);
    const id = idOfArg(a[0]);
    return id !== null && a[0] instanceof VlaObject && needDoc(me).get(id) ? enameFor(me, id) : null;
  });

  it.def("VLAX-GET", (a) => {
    checkArgs(a, 2, 3);
    const o = objectArg(a[0]);
    const prop = findProp(o.kind, memberKey(nameArg(a[1], "vlax-get")));
    if (!prop?.get) throw new LispError(`ActiveX Server returned the error: unknown name: ${nameArg(a[1], "vlax-get").toUpperCase()}`);
    return asVariant(prop.get(it, o));
  });
  it.def("VLAX-PUT", (a) => {
    checkArgs(a, 3);
    const o = objectArg(a[0]);
    const name = nameArg(a[1], "vlax-put");
    const prop = findProp(o.kind, memberKey(name));
    if (!prop) throw new LispError(`ActiveX Server returned the error: unknown name: ${name.toUpperCase()}`);
    if (!prop.put) throw new LispError("ActiveX Server returned the error: Property is read-only");
    prop.put(it, o, plain(a[2] ?? null));
    return null;
  });
  it.def("VLAX-GET-PROPERTY", (a) => {
    checkArgs(a, 2, 3);
    const o = objectArg(a[0]);
    const name = nameArg(a[1], "vlax-get-property");
    const prop = findProp(o.kind, memberKey(name));
    if (!prop?.get) throw new LispError(`ActiveX Server returned the error: unknown name: ${name.toUpperCase()}`);
    return asVariant(prop.get(it, o));
  });
  it.def("VLAX-PUT-PROPERTY", (a) => {
    checkArgs(a, 3);
    const o = objectArg(a[0]);
    const name = nameArg(a[1], "vlax-put-property");
    const prop = findProp(o.kind, memberKey(name));
    if (!prop) throw new LispError(`ActiveX Server returned the error: unknown name: ${name.toUpperCase()}`);
    if (!prop.put) throw new LispError("ActiveX Server returned the error: Property is read-only");
    prop.put(it, o, plain(a[2] ?? null));
    return null;
  });
  it.def("VLAX-INVOKE", async (a) => {
    if (a.length < 2) throw new LispError("too few arguments");
    const o = objectArg(a[0]);
    const name = nameArg(a[1], "vlax-invoke");
    const m = findMethod(o.kind, memberKey(name));
    if (!m) throw new LispError(`ActiveX Server returned the error: unknown name: ${name.toUpperCase()}`);
    return m(it, o, a.slice(2).map((v) => plain(v ?? null)));
  });
  it.def("VLAX-INVOKE-METHOD", async (a) => {
    if (a.length < 2) throw new LispError("too few arguments");
    const o = objectArg(a[0]);
    const name = nameArg(a[1], "vlax-invoke-method");
    const m = findMethod(o.kind, memberKey(name));
    if (!m) throw new LispError(`ActiveX Server returned the error: unknown name: ${name.toUpperCase()}`);
    return asVariant(await m(it, o, a.slice(2).map((v) => plain(v ?? null))));
  });
  it.def("VLAX-PROPERTY-AVAILABLE-P", (a) => {
    checkArgs(a, 2, 3);
    const o = objectArg(a[0]);
    const name = nameArg(a[1], "vlax-property-available-p");
    const ok = a.length === 3 && a[2] !== null ? kindHasPut(o.kind, name) : kindHasProp(o.kind, name);
    return bool(ok);
  });
  it.def("VLAX-METHOD-APPLICABLE-P", (a) => {
    checkArgs(a, 2);
    return bool(kindHasMethod(objectArg(a[0]).kind, nameArg(a[1], "vlax-method-applicable-p")));
  });
  it.def("VLAX-RELEASE-OBJECT", () => null);
  it.def("VLAX-OBJECT-RELEASED-P", () => null);
  it.def("VLAX-ERASED-P", (a, me) => {
    checkArgs(a, 1);
    const v = a[0];
    if (v instanceof Ename) return bool(!needDoc(me).get(v.id));
    if (v instanceof VlaObject) {
      const id = idOfArg(v);
      return id === null ? null : bool(!needDoc(me).get(id));
    }
    throw new LispError(`bad argument type: vla-object: ${prin1(v ?? null)}`);
  });
  it.def("VLAX-WRITE-ENABLED-P", () => T);
  it.def("VLAX-READ-ENABLED-P", () => T);
  it.def("VLAX-TYPEINFO-AVAILABLE-P", () => T);
  it.def("VLAX-IMPORT-TYPE-LIBRARY", () => null);
  it.def("VLAX-CREATE-OBJECT", () => null);
  it.def("VLAX-GET-OBJECT", () => null);
  it.def("VLAX-GET-OR-CREATE-OBJECT", () => null);

  it.def("VLAX-DUMP-OBJECT", (a) => {
    checkArgs(a, 1, 2);
    const o = objectArg(a[0]);
    const members = kindMembers(o.kind);
    it.write(`Dump of ${o.kind}\n`);
    for (const p of members.props) {
      let text: string;
      try {
        text = prin1(findProp(o.kind, p)?.get?.(it, o) ?? null);
      } catch (e) {
        text = e instanceof LispError ? `(${e.message})` : "?";
      }
      it.write(`  ${p}: ${text}\n`);
    }
    if (a.length === 2 && a[1] !== null) {
      for (const m of members.methods) it.write(`  ${m}()\n`);
    }
    return null;
  });

  it.defSpecial("VLAX-FOR", async (f, me) => {
    if (f.length < 2 || !(f[0] instanceof Sym)) throw new LispError("bad argument type: symbolp");
    const name = (f[0] as Sym).name;
    const coll = await me.eval(f[1] ?? null);
    const o = objectArg(coll);
    for (const item of itemsOf(me, o)) {
      me.set(name, item);
      for (const form of f.slice(2)) await me.eval(form);
    }
    return null;
  });
  it.def("VLAX-MAP-COLLECTION", async (a, me) => {
    checkArgs(a, 2);
    const o = objectArg(a[0]);
    for (const item of itemsOf(me, o)) await me.apply(a[1] ?? null, [item]);
    return null;
  });

  it.def("VLAX-PRODUCT-KEY", () => "Software\\Autodesk\\AutoCAD\\R24.3\\ACAD-0001:409");
  it.def("VLAX-MACHINE-PRODUCT-KEY", () => "Software\\Autodesk\\AutoCAD\\R24.3\\ACAD-0001:409");
  it.def("VLAX-USER-PRODUCT-KEY", () => "Software\\Autodesk\\AutoCAD\\R24.3\\ACAD-0001:409");

  it.def("VLAX-ADD-CMD", (a) => {
    checkArgs(a, 2, 3);
    const name = nameArg(a[0], "vlax-add-cmd").toUpperCase();
    const handler = a[1] ?? null;
    const fn = new Usubr(`C:${name}`, [], [], [fromArray([handler])]);
    tableOf(it).set(`C:${name}`, fn);
    return T;
  });
  it.def("VLAX-REMOVE-CMD", (a) => {
    checkArgs(a, 1);
    const key = `C:${nameArg(a[0] ?? null, "vlax-remove-cmd").toUpperCase()}`;
    const had = tableOf(it).get(key) instanceof Usubr;
    if (had) tableOf(it).delete(key);
    return bool(had);
  });

  // The registry: values kept for the session only.
  it.def("VL-REGISTRY-READ", (a) => {
    checkArgs(a, 1, 2);
    const key = String(plain(a[0] ?? null) ?? "");
    const name = a.length === 2 ? String(plain(a[1] ?? null) ?? "") : "";
    return reactorsOf(it).registry.get(key)?.get(name) ?? null;
  });
  it.def("VL-REGISTRY-WRITE", (a) => {
    checkArgs(a, 2, 3);
    const key = String(plain(a[0] ?? null) ?? "");
    const [name, value] = a.length === 3 ? [String(plain(a[1] ?? null) ?? ""), a[2] ?? null] : ["", a[1] ?? null];
    const reg = reactorsOf(it).registry;
    const vals = reg.get(key) ?? new Map<string, Val>();
    vals.set(name, plain(value));
    reg.set(key, vals);
    return T;
  });
  it.def("VL-REGISTRY-DELETE", (a) => {
    checkArgs(a, 1, 2);
    const key = String(plain(a[0] ?? null) ?? "");
    const reg = reactorsOf(it).registry;
    if (a.length === 2) {
      const vals = reg.get(key);
      const name = String(plain(a[1] ?? null) ?? "");
      return bool(vals !== undefined && vals.delete(name));
    }
    return bool(reg.delete(key));
  });
  it.def("VL-REGISTRY-DESCENDENTS", (a) => {
    checkArgs(a, 1, 3);
    const key = String(plain(a[0] ?? null) ?? "");
    const prefix = `${key}\\`;
    const names = new Set<string>();
    for (const k of reactorsOf(it).registry.keys()) {
      if (!k.startsWith(prefix)) continue;
      const next = k.slice(prefix.length).split("\\")[0];
      if (next) names.add(next);
    }
    return fromArray([...names].sort());
  });

  // The blackboard and the document variables: kept in memory for the session.
  it.def("VL-BB-REF", (a) => {
    checkArgs(a, 1);
    return reactorsOf(it).blackboard.get(symName(a[0] ?? null)) ?? null;
  });
  it.def("VL-BB-SET", (a) => {
    checkArgs(a, 2);
    const v = plain(a[1] ?? null);
    reactorsOf(it).blackboard.set(symName(a[0] ?? null), v);
    return v;
  });
  it.def("VL-PROPAGATE", (a) => {
    checkArgs(a, 1);
    return it.get(symName(a[0] ?? null));
  });
  it.def("VL-DOC-SET", (a) => {
    checkArgs(a, 2);
    const v = plain(a[1] ?? null);
    reactorsOf(it).docVars.set(symName(a[0] ?? null), v);
    return v;
  });
  it.def("VL-DOC-REF", (a) => {
    checkArgs(a, 1);
    return reactorsOf(it).docVars.get(symName(a[0] ?? null)) ?? null;
  });
  it.def("VL-DOC-EXPORT", (a) => {
    checkArgs(a, 1);
    const handle = `export:${symName(a[0] ?? null)}`;
    reactorsOf(it).exports.set(handle, it.get(symName(a[0] ?? null)));
    return handle;
  });
  it.def("VL-DOC-IMPORT", (a) => {
    checkArgs(a, 1);
    return reactorsOf(it).exports.get(String(plain(a[0] ?? null) ?? "")) ?? null;
  });

  it.def("VL-EXIT-WITH-ERROR", (a) => {
    checkArgs(a, 1);
    it.write(`${String(plain(a[0] ?? null) ?? "")}\n`);
    throw new LispError("quit / exit abort");
  });
  it.def("VL-EXIT-WITH-VALUE", (a) => {
    checkArgs(a, 1);
    throw new LispExit(a[0] ?? null);
  });

  // Reactors: making one keeps it; vlr-add makes it take effect.
  for (const type of REACTOR_TYPES) {
    it.def(type, (a) => {
      checkArgs(a, 2, 3);
      // (owner callbacks) for most types; (owners data callbacks) for the object and acdb types
      if (a.length === 2) return newReactor(type, a[0] ?? null, null, a[1] ?? null);
      return newReactor(type, a[0] ?? null, a[1] ?? null, a[2] ?? null);
    });
  }
  it.def("VLR-ADD", (a) => {
    checkArgs(a, 1);
    const r = reactorArg(a[0] ?? null);
    if (!r.added) {
      r.added = true;
      reactorsOf(it).all.push(r);
    }
    return T;
  });
  it.def("VLR-REMOVE", (a) => {
    checkArgs(a, 1);
    const r = reactorArg(a[0] ?? null);
    const s = reactorsOf(it);
    const was = r.added;
    r.added = false;
    s.all.splice(0, s.all.length, ...s.all.filter((x) => x !== r));
    return bool(was);
  });
  it.def("VLR-REMOVE-ALL", (a) => {
    checkArgs(a, 0, 1);
    const s = reactorsOf(it);
    const type = a.length === 1 && a[0] instanceof Sym ? a[0].name.replace(/^:/, "").toLowerCase() : null;
    for (const r of s.all) if (type === null || r.type === type) r.added = false;
    s.all.splice(0, s.all.length, ...s.all.filter((r) => type !== null && r.type !== type));
    return null;
  });
  it.def("VLR-REACTORS", (a) => {
    checkArgs(a, 0, 1);
    const s = reactorsOf(it);
    const owner = a[0] ?? null;
    const mine = s.all.filter((r) => owner === null || r.owners.some((o) => owner instanceof VlaObject && sameOwner(o, owner)));
    const byType = new Map<string, Val[]>();
    for (const r of mine) {
      const list = byType.get(r.type) ?? [];
      list.push(new VlaObject("VlrReactor", r));
      byType.set(r.type, list);
    }
    return fromArray([...byType].map(([t, list]) => new Cons(keywordOf(t), fromArray(list))));
  });
  it.def("VLR-DATA", (a) => {
    checkArgs(a, 1);
    return reactorArg(a[0] ?? null).data;
  });
  it.def("VLR-DATA-SET", (a) => {
    checkArgs(a, 2);
    const r = reactorArg(a[0] ?? null);
    r.data = a[1] ?? null;
    return r.data;
  });
  it.def("VLR-OWNERS", (a) => {
    checkArgs(a, 1);
    return fromArray([...reactorArg(a[0] ?? null).owners]);
  });
  it.def("VLR-OWNER-ADD", (a) => {
    checkArgs(a, 2);
    const r = reactorArg(a[0] ?? null);
    const o = objectArg(a[1] ?? null);
    if (!r.owners.some((x) => sameOwner(x, o))) r.owners.push(o);
    return null;
  });
  it.def("VLR-OWNER-REMOVE", (a) => {
    checkArgs(a, 2);
    const r = reactorArg(a[0] ?? null);
    const o = objectArg(a[1] ?? null);
    const i = r.owners.findIndex((x) => sameOwner(x, o));
    if (i >= 0) r.owners.splice(i, 1);
    return bool(i >= 0);
  });
  it.def("VLR-REACTIONS", (a) => {
    checkArgs(a, 1);
    return reactorArg(a[0] ?? null).callbacks;
  });
  it.def("VLR-REACTION-SET", (a) => {
    checkArgs(a, 2);
    const r = reactorArg(a[0] ?? null);
    r.callbacks = a[1] ?? null;
    return r.callbacks;
  });
  it.def("VLR-TYPE", (a) => {
    checkArgs(a, 1);
    return keywordOf(reactorArg(a[0] ?? null).type);
  });
  it.def("VLR-TYPES", () => fromArray(REACTOR_TYPES.map((t) => keywordOf(t))));
  it.def("VLR-ADDED-P", (a) => {
    checkArgs(a, 1, 2);
    return bool(reactorArg(a[0] ?? null).added);
  });
  it.def("VLR-PERS", (a) => {
    checkArgs(a, 1);
    const r = reactorArg(a[0] ?? null);
    r.pers = true;
    return a[0] ?? null;
  });
  it.def("VLR-PERS-P", (a) => {
    checkArgs(a, 1);
    return bool(reactorArg(a[0] ?? null).pers);
  });
  it.def("VLR-PERS-RELEASE", (a) => {
    checkArgs(a, 1);
    const r = reactorArg(a[0] ?? null);
    const was = r.pers;
    r.pers = false;
    return bool(was);
  });
  it.def("VLR-SET-NOTIFICATION", (a) => {
    checkArgs(a, 1);
    reactorsOf(it).notification = plain(a[0] ?? null);
    return null;
  });
  it.def("VLR-NOTIFICATION", () => reactorsOf(it).notification);
  it.def("VLR-CURRENT-REACTION-NAME", () => {
    const n = reactorsOf(it).current;
    return n === null ? null : sym(`:${n.toUpperCase()}`);
  });
  it.def("VLR-BEEP-REACTION", () => null);
  it.def("VLR-TRACE-REACTION", () => null);

  // The constants.
  for (const [name, v] of VLAX_CONSTANTS) it.set(name, BigInt(v));
  for (const name of [":VLAX-TRUE", ":VLAX-FALSE", ":VLAX-NULL"]) it.set(name, sym(name));
  for (const [name, v] of AC_CONSTANTS) it.set(name, BigInt(v));
}

function symName(v: Val): string {
  if (v instanceof Sym) return v.name;
  if (typeof v === "string") return v.toUpperCase();
  throw new LispError(`bad argument type: symbolp: ${prin1(v)}`);
}

function sameOwner(a: VlaObject, b: VlaObject): boolean {
  return a.kind === b.kind && idOfArg(a) === idOfArg(b) && (a.ref as { name?: string }).name === (b.ref as { name?: string }).name;
}

/** The interpreter's own table, for the commands that vlax-add-cmd defines. */
function tableOf(it: Interp): Map<string, Val> {
  return it.table;
}
