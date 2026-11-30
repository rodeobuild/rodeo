// Express Tools' AutoLISP library (the acet- functions in AutoCAD's Express folder), as far as the
// corpus calls them. Which ones: those that at least one public program calls, counted over the
// corpus (corpus/autocad/*.lsp). A name nobody calls is not added, and the names left out are listed in
// the report with the reason. Viewports, UCS switching, drawing-order and polyline-join engines are
// left out: Rodeo has no paper viewports, only the world UCS, and those engines are long programs of
// their own.
//
// Call shapes come from the way the corpus programs use them:
//   (acet-error-init (list (list "cmdecho" 0 "osmode" 0 ...) undo-flag cleanup))   ; or (acet-error-init nil)
//   (acet-error-restore)
//   (acet-sysvar-set (list "cmdecho" 0)) / (acet-sysvar-restore)
//   (acet-str-replace from to string), (acet-str-to-list delimiter string), (acet-str-format "%1 ..." arg)

import { checkArgs, Cons, Ename, LispError, PickSet, Subr, Sym, Usubr, list, num, point, pointVal, toArray, type Val } from "../types.ts";
import type { Interp } from "../eval.ts";
import { needDoc, needUi, type V3 } from "../host.ts";
import { prin1, princ } from "../printer.ts";

/** Calls a built-in by its name in the table, the same function a program would call. */
function call(it: Interp, name: string, args: Val[]): Promise<Val> {
  const f = it.get(name);
  if (f === null) throw new LispError(`no function definition: ${name}`);
  return it.apply(f, args);
}

function strArg(v: Val | undefined, fn: string): string {
  if (typeof v !== "string") throw new LispError(`bad argument type: stringp: ${prin1(v ?? null)} (${fn})`);
  return v;
}

/** The entity names in a selection set, or in a list of them. */
function enamesOf(v: Val, fn: string): string[] {
  if (v instanceof PickSet) return [...v.ids];
  return toArray(v).map((e) => {
    if (!(e instanceof Ename)) throw new LispError(`bad argument type: enamep: ${prin1(e)} (${fn})`);
    return e.id;
  });
}

/** The value of a DXF group in an entity list: (cdr (assoc code elist)). */
function assocCdr(code: number, elist: Val): Val {
  for (const item of toArray(elist, true)) {
    if (item instanceof Cons && Number(item.car) === code) return item.cdr;
  }
  return null;
}

/** A point's three numbers as a LISP point. */
function pv(p: readonly number[]): Val {
  return pointVal([p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]);
}

/** A flat list of name and value pairs (the form Express Tools' sysvar lists take). */
function pairsOf(v: Val): [string, Val][] {
  const items = toArray(v);
  const out: [string, Val][] = [];
  for (let i = 0; i + 1 < items.length; i += 2) out.push([strArg(items[i], "sysvar list"), items[i + 1] ?? null]);
  return out;
}

// ---- system variable saving -------------------------------------------------------------------------

interface Frame {
  readonly saved: [string, Val][];
  readonly undo: number | null;
  readonly cleanup: Val;
}

interface Progress {
  msg: string;
  range: number;
  at: number;
}

interface Stacks {
  readonly errors: Frame[];
  readonly sysvars: Frame[];
  /** marks of acet-undo-begin groups still open */
  readonly undo: number[];
  progress: Progress | null;
}

const FRAMES = new WeakMap<Interp, Stacks>();

function stacks(it: Interp): Stacks {
  let s = FRAMES.get(it);
  if (!s) {
    s = { errors: [], sysvars: [], undo: [], progress: null };
    FRAMES.set(it, s);
  }
  return s;
}

/** Sets each named variable to its new value (nil leaves it as it is) and returns what it was. */
async function setVars(it: Interp, pairs: [string, Val][]): Promise<[string, Val][]> {
  const saved: [string, Val][] = [];
  for (const [name, value] of pairs) {
    let old: Val;
    try {
      old = await call(it, "GETVAR", [name]);
    } catch {
      continue; // a variable this interpreter does not have is skipped, as Express Tools does
    }
    saved.push([name, old]);
    if (value !== null) await call(it, "SETVAR", [name, value]);
  }
  return saved;
}

async function restoreVars(it: Interp, saved: [string, Val][]): Promise<void> {
  for (const [name, old] of saved) {
    if (old !== null) await call(it, "SETVAR", [name, old]);
  }
}

/** Runs a cleanup given to acet-error-init: a function is applied, a form is evaluated, nil does nothing. */
async function runCleanup(it: Interp, c: Val): Promise<void> {
  if (c === null) return;
  const isLambda = c instanceof Cons && c.car instanceof Sym && c.car.name === "LAMBDA";
  if (c instanceof Subr || c instanceof Usubr || c instanceof Sym || isLambda) await it.apply(c, []);
  else if (c instanceof Cons) await it.eval(c);
}

// ---- the registrations ------------------------------------------------------------------------------

export function install(it: Interp): void {
  it.def("ACET-ERROR-INIT", async (args, me) => {
    checkArgs(args, 1);
    const cfg = toArray(args[0] ?? null);
    const sysList = cfg[0] ?? null;
    const undoFlag = cfg[1] ?? null;
    const cleanup = cfg[2] ?? null;
    const saved = await setVars(me, pairsOf(sysList));
    const doc = me.host.doc;
    const undo = undoFlag !== null && doc ? doc.beginUndo() : null;
    stacks(me).errors.push({ saved, undo, cleanup });
    return null;
  });

  it.def("ACET-ERROR-RESTORE", async (args, me) => {
    checkArgs(args, 0);
    const frame = stacks(me).errors.pop();
    if (!frame) return null;
    await restoreVars(me, frame.saved);
    if (frame.undo !== null) me.host.doc?.endUndo(frame.undo);
    await runCleanup(me, frame.cleanup);
    return null;
  });

  it.def("ACET-SYSVAR-SET", async (args, me) => {
    checkArgs(args, 1);
    const saved = await setVars(me, pairsOf(args[0] ?? null));
    stacks(me).sysvars.push({ saved, undo: null, cleanup: null });
    return null;
  });

  it.def("ACET-SYSVAR-RESTORE", async (args, me) => {
    checkArgs(args, 0);
    const frame = stacks(me).sysvars.pop();
    if (frame) await restoreVars(me, frame.saved);
    return null;
  });

  it.def("ACET-UNDO-BEGIN", (args, me) => {
    checkArgs(args, 0);
    if (!me.host.doc) return null;
    const mark = needDoc(me).beginUndo();
    stacks(me).undo.push(mark);
    return BigInt(mark);
  });
  it.def("ACET-UNDO-END", (args, me) => {
    checkArgs(args, 0);
    const mark = stacks(me).undo.pop();
    if (mark !== undefined && me.host.doc) needDoc(me).endUndo(mark);
    return null;
  });

  it.def("ACET-GETVAR", (args, me) => call(me, "GETVAR", args));
  it.def("ACET-SETVAR", (args, me) => call(me, "SETVAR", args));

  // Things Express Tools asks that Rodeo does not have: no spinner, no current paper viewport, no layer locks.
  it.def("ACET-SPINNER", () => null);
  it.def("ACET-CURRENTVIEWPORT-ENAME", () => null);
  it.def("ACET-LAYER-LOCKED", () => null);

  // ---- messages and progress --------------------------------------------------------------------------

  it.def("ACET-UI-MESSAGE", async (args, me) => {
    const text = args.map((a) => (typeof a === "string" ? a : princ(a ?? null))).join("");
    await needUi(me, "acet-ui-message").alert(text);
    return null;
  });

  it.def("ACET-UI-PROGRESS-INIT", (args, me) => {
    checkArgs(args, 1, 2);
    const msg = typeof args[0] === "string" ? args[0] : "Working";
    const range = Math.max(1, Number(args[1] ?? 100));
    stacks(me).progress = { msg, range, at: 0 };
    me.host.ui?.status(`${msg} 0%`);
    return null;
  });
  const advance = (it2: Interp, by: number): void => {
    const p = stacks(it2).progress;
    if (!p) return;
    p.at = Math.min(p.range, p.at + by);
    it2.host.ui?.status(`${p.msg} ${Math.round((100 * p.at) / p.range)}%`);
  };
  it.def("ACET-UI-PROGRESS-SAFE", (args, me) => {
    advance(me, Number(args[0] ?? 1));
    return null;
  });
  it.def("ACET-UI-PROGRESS-DONE", (_args, me) => {
    stacks(me).progress = null;
    me.host.ui?.status("");
    return null;
  });
  // (acet-ui-progress) ends the bar, (acet-ui-progress msg range) starts one, (acet-ui-progress n) moves it on.
  it.def("ACET-UI-PROGRESS", (args, me) => {
    if (args.length === 0) {
      stacks(me).progress = null;
      me.host.ui?.status("");
      return null;
    }
    if (typeof args[0] === "string" && args.length === 2) {
      stacks(me).progress = { msg: args[0], range: Math.max(1, Number(args[1])), at: 0 };
      me.host.ui?.status(`${args[0]} 0%`);
      return null;
    }
    advance(me, Number(args[0] ?? 0));
    return null;
  });

  // ---- strings -----------------------------------------------------------------------------------------

  // (acet-str-format "text %1 and %2" a b): %1..%9 take the arguments in turn, as princ gives them.
  it.def("ACET-STR-FORMAT", (args) => {
    const fmt = strArg(args[0], "acet-str-format");
    const rest = args.slice(1);
    return fmt.replace(/%([1-9])/g, (whole, digit: string) => {
      const v = rest[Number(digit) - 1];
      return v === undefined ? whole : typeof v === "string" ? v : princ(v);
    });
  });

  // (acet-str-replace from to string): every occurrence of `from`.
  it.def("ACET-STR-REPLACE", (args) => {
    checkArgs(args, 3);
    const from = strArg(args[0], "acet-str-replace");
    const to = strArg(args[1], "acet-str-replace");
    const s = strArg(args[2], "acet-str-replace");
    return from === "" ? s : s.split(from).join(to);
  });

  // (acet-str-to-list delimiter string): the pieces between delimiters, as a list of strings.
  it.def("ACET-STR-TO-LIST", (args) => {
    checkArgs(args, 2);
    const delim = strArg(args[0], "acet-str-to-list");
    const s = strArg(args[1], "acet-str-to-list");
    return list(...(delim === "" ? [s] : s.split(delim)));
  });

  // ---- lists ----------------------------------------------------------------------------------------------

  it.def("ACET-DXF", (args) => {
    checkArgs(args, 2);
    return assocCdr(Number(num(args[0] ?? null)), args[1] ?? null);
  });

  // (acet-list-flatten lst): every nested list spread into one.
  it.def("ACET-LIST-FLATTEN", (args) => {
    checkArgs(args, 1);
    const out: Val[] = [];
    const walk = (v: Val): void => {
      for (const x of toArray(v)) {
        if (x instanceof Cons) walk(x);
        else out.push(x);
      }
    };
    walk(args[0] ?? null);
    return list(...out);
  });

  // (acet-list-put-nth new lst n): the list with its nth item (from 0) replaced.
  it.def("ACET-LIST-PUT-NTH", (args) => {
    checkArgs(args, 3);
    const items = toArray(args[1] ?? null);
    const n = Number(num(args[2] ?? null));
    if (n < 0 || n >= items.length) throw new LispError("acet-list-put-nth: index out of range");
    items[n] = args[0] ?? null;
    return list(...items);
  });

  it.def("ACET-CALC-ROUND", (args) => {
    checkArgs(args, 2);
    const x = Number(num(args[0] ?? null));
    const g = Number(num(args[1] ?? null));
    return g === 0 ? x : Math.round(x / g) * g;
  });

  it.def("ACET-DTOR", (args) => {
    checkArgs(args, 1);
    return (Number(num(args[0] ?? null)) * Math.PI) / 180;
  });

  // ---- selection sets -----------------------------------------------------------------------------------

  // (acet-ss-to-list ss): the entity names in a selection set.
  it.def("ACET-SS-TO-LIST", (args) => {
    checkArgs(args, 1);
    return list(...enamesOf(args[0] ?? null, "acet-ss-to-list").map((id) => new Ename(id)));
  });
  // (acet-list-to-ss names): a selection set of the entity names in a list.
  it.def("ACET-LIST-TO-SS", (args) => {
    checkArgs(args, 1);
    return new PickSet(enamesOf(args[0] ?? null, "acet-list-to-ss"));
  });
  // (acet-ss-new [ename]): an empty selection set, or one holding the entity name given.
  it.def("ACET-SS-NEW", (args) => {
    checkArgs(args, 0, 1);
    const na = args[0] ?? null;
    return new PickSet(na instanceof Ename ? [na.id] : []);
  });

  // ---- geometry -----------------------------------------------------------------------------------------

  const pt = (v: Val | undefined): V3 => point(v ?? null) as unknown as V3;
  const vadd = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vsub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

  it.def("ACET-GEOM-MIDPOINT", (args) => {
    checkArgs(args, 2);
    const a = pt(args[0]);
    const b = pt(args[1]);
    return pv([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
  });
  it.def("ACET-GEOM-VECTOR-ADD", (args) => {
    checkArgs(args, 2);
    return pv(vadd(pt(args[0]), pt(args[1])));
  });
  it.def("ACET-GEOM-VECTOR-SCALE", (args) => {
    checkArgs(args, 2);
    const k = Number(num(args[1] ?? null));
    const v = pt(args[0]);
    return pv([v[0] * k, v[1] * k, v[2] * k]);
  });
  // (acet-geom-delta-vector p1 p2): the vector from p1 to p2.
  it.def("ACET-GEOM-DELTA-VECTOR", (args) => {
    checkArgs(args, 2);
    return pv(vsub(pt(args[1]), pt(args[0])));
  });
  it.def("ACET-GEOM-CROSS-PRODUCT", (args) => {
    checkArgs(args, 2);
    const a = pt(args[0]);
    const b = pt(args[1]);
    return pv([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]);
  });
  // (acet-geom-m-trans point from to): a point between coordinate systems; Rodeo has the world system only, so
  // the codes that name the UCS and the WCS give the same point (this goes through TRANS).
  it.def("ACET-GEOM-M-TRANS", (args, me) => call(me, "TRANS", [args[0] ?? null, args[1] ?? null, args[2] ?? null]));

  // (acet-geom-list-extents points): the two corners (min max) of the box round a list of points.
  it.def("ACET-GEOM-LIST-EXTENTS", (args) => {
    checkArgs(args, 1);
    const ps = toArray(args[0] ?? null).map((p) => pt(p));
    if (!ps.length) return null;
    const lo: V3 = [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.min(...ps.map((p) => p[2]))];
    const hi: V3 = [Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[2]))];
    return list(pv(lo), pv(hi));
  });

  // (acet-geom-vertex-list ename): the points of a line or a polyline; nil for anything else.
  it.def("ACET-GEOM-VERTEX-LIST", (args, me) => {
    checkArgs(args, 1);
    const na = args[0];
    if (!(na instanceof Ename)) throw new LispError(`bad argument type: enamep: ${prin1(na ?? null)} (acet-geom-vertex-list)`);
    const e = needDoc(me).get(na.id);
    if (!e) return null;
    if (e.kind === "line" && e.a && e.b) return list(pv(e.a), pv(e.b));
    if (e.kind === "polyline" && e.points) return list(...e.points.map((p) => pv(p)));
    return null;
  });

  // (acet-geom-textbox elist mode): the two corners of an object's extent, as points (lower left, upper right).
  it.def("ACET-GEOM-TEXTBOX", (args, me) => {
    checkArgs(args, 1, 2);
    const na = assocCdr(-1, args[0] ?? null);
    if (!(na instanceof Ename)) return null;
    const e = needDoc(me).get(na.id);
    const b = e?.bounds;
    if (!b) return null;
    return list(pv([b[0], b[1], 0]), pv([b[2], b[3], 0]));
  });

  // ---- files --------------------------------------------------------------------------------------------

  it.def("ACET-FILE-COPY", (args, me) => call(me, "VL-FILE-COPY", args));

}
