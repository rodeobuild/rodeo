// The odds and ends of AutoLISP: functions old programs call that have nothing to do here (memory,
// compiler and ARX loading, VLX, dialogs), the names that load other code on demand (autoload and its
// stub), property access by entity name (getpropertyvalue and its family), the layer-state functions
// (a layer state is kept in memory for the session), and a few helpers (fnsplitl, xdsize, menugroup).
//
// Where AutoCAD's behaviour is not known from a source here, the comment at the function says what was
// assumed; the report to the planner lists the same. Nothing here runs ARX, VLX or VBA code: those
// are answered with AutoCAD's own failure, or with nil where AutoCAD answers nil for "not loaded".

import { checkArgs, Cons, Ename, LispError, SafeArray, T, Usubr, Variant, VlaObject, list, sym, toArray, type Val } from "../types.ts";
import type { Interp } from "../eval.ts";
import { needDoc } from "../host.ts";
import { findProp, memberKey } from "../vla/objects.ts";
import { prin1 } from "../printer.ts";

/** Calls a built-in by its name in the table (the same function the program would call). */
function call(it: Interp, name: string, args: Val[]): Promise<Val> {
  const f = it.get(name);
  if (f === null) throw new LispError(`no function definition: ${name}`);
  return it.apply(f, args);
}

/** The string argument at `i`, checked the way AutoCAD checks it. */
function textArg(args: Val[], i: number, fn: string): string {
  const v = args[i];
  if (typeof v !== "string") throw new LispError(`bad argument type: stringp: ${prin1(v ?? null)} (${fn})`);
  return v;
}

// ---- functions that do nothing here ---------------------------------------------------------------

/**
 * Old programs call these for their side effects on AutoCAD's memory, compiler and loaders. Each
 * returns nil, which is what AutoCAD returns when nothing is loaded or there is nothing to do.
 */
const NIL_FUNCTIONS = [
  "VMON", // memory-monitor switch (AutoCAD's old debug switch)
  "GC", // garbage collection: the interpreter has none to run
  "MEM", // memory report: none kept here
  "EXPAND", // heap growth: nothing to grow
  "ALLOC", // allocation size: nothing to size
  "VL-LOAD-ALL", // loading every VLX: none can be loaded
  "VL-LIST-LOADED-VLX", // no VLX is loaded
  "VL-UNLOAD-VLX", // no VLX to unload
  "VL-VLX-LOADED-P", // no VLX is loaded
  "VL-ARX-IMPORT", // no ARX application to import
  "VLISP-COMPILE", // compiling to a .fas: not supported, reported as nil like AutoCAD's "nothing done"
  "ACDIMENABLEUPDATE", // dimension update switch: dimensions are not in this interpreter
  "TABLET", // no tablet
  "SETVIEW", // no saved view state to set
  "ADS", // ADS application entry: none
  "INITDIA", // the dialog-initialisation flag: dialogs run on Rodeo's own user interface
  "INITCOMMANDVERSION", // command-version switch: nothing to version
  "STARTAPP", // starting a program: cannot be done here
  "VL-GET-RESOURCE", // no resource files
  "XUNLOAD", // no XLOAD'ed application to unload
  "ARXUNLOAD", // no ARX application to unload
];

/** The functions that answer T: the AutoCAD settings and hooks old programs set. */
const T_FUNCTIONS = ["VL-ACAD-DEFUN", "VL-ACAD-UNDEFUN", "ACAD-PUSH-DBMOD", "ACAD-POP-DBMOD", "SETFUNHELP"];

// ---- loading other code ---------------------------------------------------------------------------

/** ARXLOAD and XLOAD: an ARX application cannot run here. The second argument, when given, is the answer on failure. */
function arxLoader(message: string): (args: Val[]) => Val {
  return (args) => {
    checkArgs(args, 1, 2);
    if (args.length === 2) return args[1] ?? null;
    throw new LispError(message);
  };
}

/**
 * The stub autoload defines for each command: it loads the file (through LOAD, so the interpreter's
 * own loader is used) and then runs the command the file defines. The stub is a user function, so a
 * (command "NAME") call runs it through the command engine like any user command. The helper below is
 * the stub's body. Its name is an internal one; it shows in the ledger of built-in names.
 */
const AUTOLOAD_HELPER = "RODEO:AUTOLOAD-RUN";

function installAutoload(it: Interp): void {
  it.def(AUTOLOAD_HELPER, async (args, me) => {
    const file = textArg(args, 0, "autoload");
    const name = textArg(args, 1, "autoload");
    const key = `C:${name}`;
    const stub = me.table.get(key);
    await me.eval(list(sym("LOAD"), file));
    const real = me.table.get(key);
    if (real === undefined || real === null || real === stub) throw new LispError(`autoload: ${file} does not define ${key}`);
    return me.apply(real, []);
  });
}

/** (autoload "file" '("CMD1" "CMD2")): each C:CMD becomes a stub that loads the file on first use. Returns nil. */
function autoloadFn(it: Interp, args: Val[]): Val {
  checkArgs(args, 2);
  const file = textArg(args, 0, "autoload");
  const names = toArray(args[1] ?? null);
  for (const n of names) {
    const name = textArg([n], 0, "autoload").toUpperCase();
    const body: Val[] = [list(sym(AUTOLOAD_HELPER), file, name)];
    it.table.set(`C:${name}`, new Usubr(`C:${name}`, [], [], body));
  }
  return null;
}

// ---- property access by entity name ---------------------------------------------------------------

/** The VLA object for an entity name, through the same function a program would call. */
async function vlaOf(it: Interp, ename: Val): Promise<VlaObject> {
  if (!(ename instanceof Ename)) throw new LispError(`bad argument type: enamep: ${prin1(ename)}`);
  const o = await call(it, "VLAX-ENAME->VLA-OBJECT", [ename]);
  if (!(o instanceof VlaObject)) throw new LispError("bad argument type: vla-object");
  return o;
}

/** The properties dumpallproperties lists, the common ones an entity has. */
const COMMON_PROPERTIES = ["Layer", "Color", "Linetype", "Lineweight", "Visible", "StartPoint", "EndPoint", "Center", "Radius", "Length", "Area", "Closed", "Position", "Height", "Rotation", "TextString"];

// ---- layer states -------------------------------------------------------------------------------

interface LayerState {
  readonly layers: Map<string, { visible: boolean; pen: string | null }>;
}

const STATES = new WeakMap<Interp, Map<string, LayerState>>();

function statesOf(it: Interp): Map<string, LayerState> {
  let m = STATES.get(it);
  if (!m) {
    m = new Map();
    STATES.set(it, m);
  }
  return m;
}

function layerStateName(args: Val[], fn: string): string {
  const v = args[0];
  if (typeof v !== "string") throw new LispError(`bad argument type: stringp: ${prin1(v ?? null)} (${fn})`);
  return v.toUpperCase();
}

// ---- registration -------------------------------------------------------------------------------

export function install(it: Interp): void {
  // (layoutlist) and the rest of the registrations below are each made once.
  for (const name of NIL_FUNCTIONS) it.def(name, () => null);
  for (const name of T_FUNCTIONS) it.def(name, () => T);

  it.def("ARXLOAD", arxLoader("ARXLOAD failed"));
  it.def("XLOAD", arxLoader("XLOAD failed"));
  it.def("ARX", () => null);

  installAutoload(it);
  it.def("AUTOLOAD", (args) => autoloadFn(it, args));
  it.def("AUTOXLOAD", (args) => autoloadFn(it, args));
  it.def("AUTOARXLOAD", (args) => autoloadFn(it, args));

  it.def("VL-VBALOAD", () => {
    throw new LispError("VL-VBALOAD: VBA can't run in Rodeo");
  });
  it.def("VL-VBARUN", () => {
    throw new LispError("VL-VBARUN: VBA can't run in Rodeo");
  });

  // (layoutlist): the names of the drawing's sheets in tab order; nil when there are none.
  it.def("LAYOUTLIST", (args, me) => {
    checkArgs(args, 0);
    const names = needDoc(me)
      .spaces()
      .filter((s) => s.kind === "sheet")
      .map((s) => s.name);
    return names.length ? list(...names) : null;
  });

  // (getcname "name"): the command's name as the program gives it, upper case; a leading underscore is kept.
  it.def("GETCNAME", (args) => {
    checkArgs(args, 1);
    const s = textArg(args, 0, "getcname");
    return s.startsWith("_") ? `_${s.slice(1).toUpperCase()}` : s.toUpperCase();
  });

  // (fnsplitl "path"): (drive directory name extension), the directory keeping its trailing separator.
  it.def("FNSPLITL", (args) => {
    checkArgs(args, 1);
    const p = textArg(args, 0, "fnsplitl");
    const drive = /^[A-Za-z]:/.exec(p)?.[0] ?? "";
    const rest = p.slice(drive.length);
    const cut = Math.max(rest.lastIndexOf("\\"), rest.lastIndexOf("/"));
    const dir = rest.slice(0, cut + 1);
    const file = rest.slice(cut + 1);
    const dot = file.lastIndexOf(".");
    const name = dot > 0 ? file.slice(0, dot) : file;
    const ext = dot > 0 ? file.slice(dot) : "";
    return list(drive, dir, name, ext);
  });

  // Old names of the vlax functions (AutoCAD's own names are vlax-variant-value and vlax-safearray->list).
  it.def("VARIANT-VALUE", (args, me) => call(me, "VLAX-VARIANT-VALUE", args));
  it.def("SAFEARRAY-VALUE", (args, me) => call(me, "VLAX-SAFEARRAY->LIST", args));

  // Property access by name (AutoCAD 2012 and later). Each goes through the VLA object of the entity.
  // The value as a plain AutoLISP value: a variant is opened, and a safe array (a point) becomes a list.
  // (Assumed: AutoCAD's getpropertyvalue gives the value, not the variant.)
  it.def("GETPROPERTYVALUE", async (args, me) => {
    checkArgs(args, 2);
    const o = await vlaOf(me, args[0] ?? null);
    let v = await call(me, "VLAX-GET", [o, textArg(args, 1, "getpropertyvalue")]);
    if (v instanceof Variant) v = await call(me, "VLAX-VARIANT-VALUE", [v]);
    if (v instanceof SafeArray) v = await call(me, "VLAX-SAFEARRAY->LIST", [v]);
    return v;
  });
  it.def("SETPROPERTYVALUE", async (args, me) => {
    checkArgs(args, 3);
    const o = await vlaOf(me, args[0] ?? null);
    await call(me, "VLAX-PUT", [o, textArg(args, 1, "setpropertyvalue"), args[2] ?? null]);
    return args[2] ?? null;
  });
  // T when the property has no setter (or the entity's kind has no such property, which is an error as it is in AutoCAD).
  it.def("ISPROPERTYREADONLY", async (args, me) => {
    checkArgs(args, 2);
    const o = await vlaOf(me, args[0] ?? null);
    const prop = textArg(args, 1, "ispropertyreadonly");
    const def = findProp(o.kind, memberKey(prop));
    if (def === undefined) throw new LispError(`ispropertyreadonly: no property ${prop}`);
    return def.put === undefined ? T : null;
  });
  it.def("DUMPALLPROPERTIES", async (args, me) => {
    checkArgs(args, 1);
    const o = await vlaOf(me, args[0] ?? null);
    const lines: string[] = [];
    for (const p of COMMON_PROPERTIES) {
      if (findProp(o.kind, memberKey(p)) === undefined) continue;
      const v = await call(me, "VLAX-GET", [o, p]).catch(() => null);
      lines.push(`${p}: ${prin1(v)}`);
    }
    me.write(lines.join("\n") + "\n");
    return null;
  });

  // Layer states: the visibility and colour of every layer, remembered under a name for this session.
  it.def("LAYERSTATE-SAVE", (args, me) => {
    checkArgs(args, 1, 3);
    const name = layerStateName(args, "layerstate-save");
    const layers = new Map<string, { visible: boolean; pen: string | null }>();
    for (const l of needDoc(me).layers()) layers.set(l.name, { visible: l.visible, pen: l.pen });
    statesOf(me).set(name, { layers });
    return T;
  });
  it.def("LAYERSTATE-RESTORE", (args, me) => {
    checkArgs(args, 1, 3);
    const state = statesOf(me).get(layerStateName(args, "layerstate-restore"));
    if (!state) return null;
    const doc = needDoc(me);
    for (const [layer, saved] of state.layers) {
      if (!doc.layer(layer)) continue;
      doc.setLayer(layer, saved.pen === null ? { visible: saved.visible } : { visible: saved.visible, pen: saved.pen });
    }
    return T;
  });
  it.def("LAYERSTATE-DELETE", (args, me) => {
    checkArgs(args, 1);
    return statesOf(me).delete(layerStateName(args, "layerstate-delete")) ? T : null;
  });
  it.def("LAYERSTATE-HAS", (args, me) => {
    checkArgs(args, 1);
    return statesOf(me).has(layerStateName(args, "layerstate-has")) ? T : null;
  });
  it.def("LAYERSTATE-GETNAMES", (_args, me) => {
    const names = [...statesOf(me).keys()].sort();
    return names.length ? list(...names) : null;
  });
  it.def("LAYERSTATE-GETLAYERS", (args, me) => {
    checkArgs(args, 1);
    const state = statesOf(me).get(layerStateName(args, "layerstate-getlayers"));
    return state && state.layers.size ? list(...state.layers.keys()) : null;
  });
  it.def("LAYERSTATE-RENAME", (args, me) => {
    checkArgs(args, 2);
    const from = layerStateName(args, "layerstate-rename");
    const to = layerStateName([args[1] ?? null], "layerstate-rename");
    const m = statesOf(me);
    const state = m.get(from);
    if (!state || m.has(to)) return null;
    m.delete(from);
    m.set(to, state);
    return T;
  });

  // (xdroom ename): the bytes of extended data an entity may still hold; AutoCAD's limit per entity.
  it.def("XDROOM", (args) => {
    checkArgs(args, 1);
    return 16383n;
  });
  // (xdsize xdata): a size in bytes for an extended-data list, estimated: 4 for an integer, 8 for a real,
  // 24 for a point, the length plus one for a string, and each list's contents plus its code.
  it.def("XDSIZE", (args) => {
    checkArgs(args, 1);
    const size = (v: Val): number => {
      if (v === null) return 0;
      if (typeof v === "bigint") return 4;
      if (typeof v === "number") return 8;
      if (typeof v === "string") return v.length + 1;
      if (v instanceof Cons) return toArray(v, true).reduce<number>((n, x) => n + size(x), 0) + 2;
      return 8;
    };
    return BigInt(size(args[0] ?? null));
  });

  // (menugroup "name"): the name when that menu group is loaded. Rodeo has only its own, named ACAD.
  it.def("MENUGROUP", (args) => {
    checkArgs(args, 1);
    const name = textArg(args, 0, "menugroup");
    return name.toUpperCase() === "ACAD" ? name : null;
  });

  // (vl-file-systime "file"): the file's time as a list of numbers (year, month, day of week, day, hour,
  // minute, second, millisecond, the Windows system-time order). Rodeo keeps no file times: the
  // current time is given, as the task asked. nil when the file is not there.
  it.def("VL-FILE-SYSTIME", (args, me) => {
    checkArgs(args, 1);
    const name = textArg(args, 0, "vl-file-systime");
    if (!me.host.files?.find(name)) return null;
    const d = new Date();
    return list(
      BigInt(d.getFullYear()),
      BigInt(d.getMonth() + 1),
      BigInt(d.getDay()),
      BigInt(d.getDate()),
      BigInt(d.getHours()),
      BigInt(d.getMinutes()),
      BigInt(d.getSeconds()),
      BigInt(d.getMilliseconds()),
    );
  });

  // (ai_abort app message): the ai_utils helper a program calls on failure: it ends the program with the message.
  it.def("AI_ABORT", (args) => {
    const msg = args[1];
    throw new LispError(typeof msg === "string" && msg !== "" ? msg : "Function cancelled");
  });

}
