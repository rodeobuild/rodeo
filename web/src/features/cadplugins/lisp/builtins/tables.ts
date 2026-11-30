// The tables family of AutoLISP built-ins: symbol tables (tblsearch, tblnext, tblobjname), snvalid, the
// named-object dictionary (namedobjdict, dictsearch, dictnext, dictadd, dictremove, dictrename), the
// vlax-ldata functions, and the system variables (getvar, setvar and the variables themselves).
//
// Nothing here is saved in the drawing. The dictionaries and the vlax-ldata store live on the
// interpreter for as long as it runs. LAYER and BLOCK are read from the drawing. VPORT is the one
// "*Active" entry, sized by VIEWSIZE. STYLE, LTYPE, DIMSTYLE and APPID hold the entries AutoCAD's
// default template has; UCS and VIEW are empty.

import { defPlainSysvar, defSysvar, fromMm, needDoc, sysvar, unit } from "../host.ts";
import type { Interp } from "../eval.ts";
import { prin1 } from "../printer.ts";
import { Cons, Ename, LispError, Sym, T, checkArgs, cons, fromArray, point, pointVal, str, toArray, type Val } from "../types.ts";
import { aciOf } from "../dxf.ts";

const TABLE_NAMES = ["LAYER", "LTYPE", "STYLE", "BLOCK", "DIMSTYLE", "UCS", "VIEW", "VPORT", "APPID"];

interface Row {
  readonly name: string;
  readonly entry: Val;
}

/** An association list from (code value) pairs. */
function alist(pairs: [number, Val][]): Val {
  return fromArray(pairs.map(([code, v]) => cons(BigInt(code), v)));
}

/** The entries of one symbol table as the drawing (or AutoCAD's default template) has them. */
function tableRows(it: Interp, table: string): Row[] {
  const doc = it.host.doc;
  switch (table) {
    case "LAYER":
      return (doc?.layers() ?? []).map((l) => {
        const colour = l.pen ? aciOf(l.pen) : 7;
        return {
          name: l.name,
          entry: alist([
            [0, "LAYER"],
            [2, l.name],
            [70, l.visible ? 0n : 1n],
            [62, BigInt(l.visible ? colour : -colour)],
            [6, "Continuous"],
          ]),
        };
      });
    case "LTYPE":
      return [
        { name: "Continuous", entry: alist([[0, "LTYPE"], [2, "Continuous"], [70, 0n], [3, "Solid line"], [72, 65n], [73, 0n], [40, 0]]) },
        { name: "ByLayer", entry: alist([[0, "LTYPE"], [2, "ByLayer"], [70, 0n], [3, ""], [72, 65n], [73, 0n], [40, 0]]) },
        { name: "ByBlock", entry: alist([[0, "LTYPE"], [2, "ByBlock"], [70, 0n], [3, ""], [72, 65n], [73, 0n], [40, 0]]) },
      ];
    case "STYLE":
      return [{ name: "Standard", entry: alist([[0, "STYLE"], [2, "Standard"], [70, 0n], [40, 0], [41, 1], [50, 0], [71, 0n], [42, 2.5], [3, "txt"], [4, ""]]) }];
    case "BLOCK":
      return (doc?.blocks() ?? []).map((b) => ({ name: b.name, entry: alist([[0, "BLOCK"], [2, b.name], [70, 0n], [10, pointVal([0, 0, 0])]]) }));
    case "DIMSTYLE":
      return [{ name: "Standard", entry: alist([[0, "DIMSTYLE"], [2, "Standard"], [70, 0n]]) }];
    case "VPORT":
      return [
        {
          name: "*Active",
          entry: alist([
            [0, "VPORT"],
            [2, "*Active"],
            [70, 0n],
            [10, fromArray([0, 0])],
            [11, fromArray([1, 1])],
            [40, sysvar(it, "VIEWSIZE", 297)],
          ]),
        },
      ];
    case "APPID":
      return [{ name: "ACAD", entry: alist([[0, "APPID"], [2, "ACAD"], [70, 0n]]) }];
    default:
      return []; // UCS and VIEW: none in a drawing made here
  }
}

interface Dict {
  readonly id: string;
  readonly entries: Map<string, DictEntry>;
  cursor: number;
}

interface DictEntry {
  /** the key as the program gave it */
  readonly key: string;
  readonly id: string;
  /** the xrecord's data (a list of (code . value) pairs), or null for an object reference */
  readonly data: Val;
  readonly ref: Ename | null;
}

interface TblState {
  /** the next row of each symbol table for tblnext */
  readonly cursor: Map<string, number>;
  readonly dicts: Map<string, Dict>;
  seq: number;
  readonly ldata: Map<string, Val>;
  /** MODEMACRO's text */
  modemacro: string;
}

const STATE = new WeakMap<Interp, TblState>();

function stateOf(it: Interp): TblState {
  let s = STATE.get(it);
  if (!s) {
    s = { cursor: new Map(), dicts: new Map([["dict:root", { id: "dict:root", entries: new Map(), cursor: 0 }]]), seq: 0, ldata: new Map(), modemacro: "" };
    STATE.set(it, s);
  }
  return s;
}

function tableName(v: Val | undefined, fn: string): string {
  const s = str(v ?? null, fn).toUpperCase();
  if (!TABLE_NAMES.includes(s)) throw new LispError(`${fn}: unknown table "${s}"`);
  return s;
}

/** The variable's value now, or its default: a variable a program sets keeps what it was set to. */
function withDefault(it: Interp, name: string, dflt: (i: Interp) => Val, readOnly = false): void {
  let stored: Val | undefined;
  const get = (i: Interp): Val => (stored !== undefined ? stored : dflt(i));
  defSysvar(it, name, readOnly ? { get } : { get, set: (_i, v) => void (stored = v) });
}

/** Whether the drawing is in a metric unit (millimetres, centimetres or metres): AutoCAD's metric defaults. */
function metric(it: Interp): boolean {
  const u = unit(it);
  return u === 1 || u === 10 || u === 1000;
}

const pick = (it: Interp, metricValue: Val, imperialValue: Val): Val => (metric(it) ? metricValue : imperialValue);

/** A drawing length in the program's units, for a value given in millimetres. */
function inUnits(it: Interp, mm: number): number {
  return fromMm(it, [mm, 0, 0])[0];
}

function basename(path: string): string {
  return path.replace(/\\/g, "/").split("/").pop() ?? path;
}

/** Julian day (AutoCAD's DATE) of a time. */
function julian(ms: number): number {
  return ms / 86400000 + 2440587.5;
}

/** AutoCAD's CDATE: yyyymmdd.hhmmssmmm in local time. */
function cdate(d: Date): number {
  const p = (n: number, w: number): string => String(n).padStart(w, "0");
  return Number(`${d.getFullYear()}${p(d.getMonth() + 1, 2)}${p(d.getDate(), 2)}.${p(d.getHours(), 2)}${p(d.getMinutes(), 2)}${p(d.getSeconds(), 2)}${p(d.getMilliseconds(), 3)}`);
}

/** The drawing's extents in drawing units (AutoCAD's default when there is nothing to draw). */
function extents(it: Interp): [Val, Val] {
  const boxes = (it.host.doc?.all("*", true) ?? []).map((e) => e.bounds).filter((b): b is readonly [number, number, number, number] => b !== null);
  if (boxes.length === 0) return [pointVal([1e20, 1e20, 1e20]), pointVal([-1e20, -1e20, -1e20])];
  const x0 = Math.min(...boxes.map((b) => b[0]));
  const y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[2]));
  const y1 = Math.max(...boxes.map((b) => b[3]));
  return [pointVal(fromMm(it, [x0, y0, 0])), pointVal(fromMm(it, [x1, y1, 0]))];
}

/** The insertion unit code AutoCAD keeps in INSUNITS, from the drawing's unit size in millimetres. */
function insUnits(it: Interp): bigint {
  const mm = unit(it);
  if (mm === 1) return 4n;
  if (mm === 25.4) return 1n;
  if (mm === 304.8) return 2n;
  if (mm === 10) return 5n;
  if (mm === 1000) return 6n;
  return 0n;
}

/** The kind a value's type is named as in setvar's messages. */
function kindOf(v: Val): "INT" | "REAL" | "STR" | "POINT" | "NIL" | "OTHER" {
  if (v === null) return "NIL";
  if (typeof v === "bigint") return "INT";
  if (typeof v === "number") return "REAL";
  if (typeof v === "string") return "STR";
  if (v instanceof Cons) return "POINT";
  return "OTHER";
}

/** AutoCAD's plain variables with their defaults (a fresh value each call: lists are made per interpreter). */
function plainVariables(): [string, Val, boolean][] {
  const p = (...xs: number[]): Val => fromArray(xs);
  return [
    ["CMDECHO", 1n, false],
    ["OSMODE", 4133n, false],
    ["BLIPMODE", 1n, false],
    ["ORTHOMODE", 0n, false],
    // CMDACTIVE is the command family's (command.ts): 1 while a command waits for more
    ["CMDNAMES", "", true],
    ["ERRNO", 0n, false],
    ["CECOLOR", "BYLAYER", false],
    ["CELTYPE", "ByLayer", false],
    ["TEXTSTYLE", "Standard", false],
    ["PICKBOX", 3n, false],
    ["LUPREC", 4n, false],
    ["LUNITS", 2n, false],
    ["AUNITS", 0n, false],
    ["AUPREC", 0n, false],
    ["APERTURE", 10n, false],
    ["HIGHLIGHT", 1n, false],
    ["ATTREQ", 1n, false],
    ["ATTDIA", 0n, false],
    ["FILEDIA", 1n, false],
    ["CMDDIA", 1n, false],
    ["EXPERT", 0n, false],
    ["REGENMODE", 1n, false],
    ["UCSFOLLOW", 0n, false],
    ["TILEMODE", 1n, false],
    ["CVPORT", 2n, false],
    ["CTAB", "Model", false],
    ["WORLDUCS", 1n, false],
    ["ELEVATION", 0, false],
    ["THICKNESS", 0, false],
    ["LTSCALE", 1, false],
    ["CELTSCALE", 1, false],
    ["PLINEWID", 0, false],
    ["FILLETRAD", 0, false],
    ["CHAMFERA", 0, false],
    ["CHAMFERB", 0, false],
    ["OFFSETDIST", -1, false],
    ["ANGBASE", 0, false],
    ["ANGDIR", 0n, false],
    ["SNAPANG", 0, false],
    ["SNAPMODE", 0n, false],
    ["SNAPUNIT", p(0.5, 0.5), false],
    ["GRIDMODE", 0n, false],
    ["COORDS", 2n, false],
    ["DYNMODE", 3n, false],
    ["PICKFIRST", 1n, false],
    ["PICKSTYLE", 1n, false],
    ["PDMODE", 0n, false],
    ["PDSIZE", 0, false],
    ["MIRRTEXT", 1n, false],
    ["NOMUTT", 0n, false],
    ["UNDOCTL", 5n, false],
    ["SDI", 0n, false],
    ["DBMOD", 0n, false],
    ["LISPSYS", 1n, false],
    ["SECURELOAD", 1n, false],
    ["TRUSTEDPATHS", "", false],
    ["TEMPPREFIX", "/tmp/", false],
    ["MYDOCUMENTSPREFIX", "/", true],
    ["DWGPREFIX", "/", true],
    ["LOGINNAME", "user", true],
    ["PLATFORM", "Rodeo", true],
    ["PRODUCT", "AutoCAD", true],
    ["PROGRAM", "acad", true],
    ["LOCALE", "ENU", true],
    ["ACADVER", "24.3s (LMS Tech)", true],
    ["LASTANGLE", 0, false],
    ["PERIMETER", 0, false],
    ["AREA", 0, false],
    ["DISTANCE", 0, false],
    ["LASTPOINT", p(0, 0, 0), false],
    ["SCREENSIZE", p(1280, 720), true],
    ["VIEWDIR", p(0, 0, 1), false],
    ["VSMIN", p(0, 0, 0), true],
    ["VSMAX", p(0, 0, 0), true],
    ["UCSXDIR", p(1, 0, 0), true],
    ["UCSYDIR", p(0, 1, 0), true],
    ["UCSORG", p(0, 0, 0), true],
    ["TDINDWG", 0, true],
    ["TDUSRTIMER", 0, false],
    ["TRACEWID", 0.05, false],
    ["MAXSORT", 200n, false],
    ["EXTNAMES", 1n, false],
    ["FLATLAND", 0n, false],
    ["SPLFRAME", 0n, false],
    ["PSTYLEMODE", 1n, false],
    ["HPNAME", "ANSI31", false],
    ["HPASSOC", 1n, false],
    ["HPGAPTOL", 10, false],
    ["LOGFILEMODE", 0n, false],
    ["LOGFILENAME", "", false],
    ["CPROFILE", "<<Default>>", false],
    ["MTFLAGS", 0n, false],
    ["TEXTEVAL", 0n, false],
    ["PEDITACCEPT", 0n, false],
    ["DIMSCALE", 1, false],
    ["DIMLFAC", 1, false],
    ["DIMSE1", 0n, false],
    ["DIMSE2", 0n, false],
    ["DIMTOH", 0n, false],
    ["DIMTIH", 0n, false],
    ["DIMTAD", 1n, false],
    ["DIMCLRD", 0n, false],
    ["DIMDEC", 4n, false],
    ["DIMSTYLE", "Standard", true],
    ["USERI1", 0n, false],
    ["USERI2", 0n, false],
    ["USERI3", 0n, false],
    ["USERI4", 0n, false],
    ["USERI5", 0n, false],
    ["USERR1", 0, false],
    ["USERR2", 0, false],
    ["USERR3", 0, false],
    ["USERR4", 0, false],
    ["USERR5", 0, false],
    ["USERS1", "", false],
    ["USERS2", "", false],
    ["USERS3", "", false],
    ["USERS4", "", false],
    ["USERS5", "", false],
    // More of AutoCAD's variables that the corpus reads or sets (defaults as a metric drawing starts with).
    ["PLINETYPE", 2n, false],
    ["LISPINIT", 1n, false],
    ["UNITMODE", 0n, false],
    ["UCSICON", 3n, false],
    ["LOGFILEPATH", "", false],
    ["QPMODE", 0n, false],
    ["QAFLAGS", 0n, false],
    ["TRIMMODE", 1n, false],
    ["CMLEADERSTYLE", "Standard", false],
    ["CELWEIGHT", -1n, false],
    ["EDGEMODE", 0n, false],
    ["INSBASE", p(0, 0, 0), false],
    ["PLINEGEN", 0n, false],
    ["LIMCHECK", 0n, false],
    ["FIELDDISPLAY", 1n, false],
    ["LWDISPLAY", 0n, false],
    ["DIMLWE", -2n, false],
    ["NAVBARDISPLAY", 1n, false],
    ["SRCHPATH", ".", false],
    ["SYSCODEPAGE", "ANSI_1252", false],
    ["DIMPOST", "", false],
    ["PROXYSHOW", 1n, false],
    ["CANNOSCALEVALUE", "1:1", false],
    ["LASTPROMPT", "", false],
    ["BACKGROUNDPLOT", 0n, false],
    ["DIMLWD", -2n, false],
    ["LAYERFILTERALERT", 2n, false],
    ["INSUNITSDEFTARGET", 0n, false],
    ["PAPERUPDATE", 0n, false],
    ["DIMADEC", 0n, false],
    ["HPBOUND", 1n, false],
    ["OSNAPNODELEGACY", 0n, false],
    ["OSNAPZ", 0n, false],
    ["EXPLMODE", 1n, false],
    ["SURFTAB2", 24n, false],
    ["VENDORNAME", "Autodesk", true],
    ["SURFTAB1", 6n, false],
    ["ACADPREFIX", "", false],
    ["LWUNITS", 0n, false],
    ["INSUNITSDEFSOURCE", 0n, false],
    ["CANNOSCALE", "1:1", true],
    ["XREFTYPE", 0n, false],
    ["HPMAXLINES", 1000000n, false],
    ["WORLDVIEW", 1n, false],
    ["INSNAME", "", true],
    ["PICKADD", 1n, false],
    ["DWGCODEPAGE", "ANSI_1252", false],
    ["RECOVERYMODE", 0n, false],
    ["HPANNOTATIVE", 0n, false],
    ["ISAVEBAK", 1n, false],
    ["AUTOSNAP", 63n, false],
    ["HPSEPARATE", 0n, false],
    ["LAYLOCKFADECTL", 50n, false],
    ["VIEWMODE", 0n, false],
    ["PROXYNOTICE", 1n, false],
    ["DWGTITLED", 0n, false],
    ["VIEWTWIST", 0, false],
    ["DIMCEN", 2.5, true],
    ["DIMFXLON", 0n, false],
    ["DONUTOD", 0, false],
    ["SELECTIONEFFECT", 1n, false],
    ["DIMLTEX1", "", false],
    ["HPSCALE", 1, false],
    ["PUBLISHALLSHEETS", 0n, false],
    ["ROAMABLEROOTPREFIX", "C:\\Users\\user\\AppData\\Roaming\\Autodesk\\", false],
    ["VPOINTX", 0, true],
    ["WSCURRENT", "2D Drafting", true],
    ["DIMBLK", "", false],
    ["POPUPS", 1n, false],
    ["ANNOAUTOSCALE", 0n, false],
    ["HPQUICKPREVIEW", 1n, false],
    ["DIMUPT", 0n, false],
    ["DYNPICOORDS", 0n, false],
    ["HPDRAWORDER", 0n, false],
    ["VPOINTY", 0, true],
    ["ERSTATE", 0n, false],
    ["HPANG", 0, false],
    ["DONUTID", 0, false],
    ["DIMTXSTY", "Standard", false],
    ["DIMTSZ", 0, false],
    ["LAYERMANAGERSTATE", 0n, false],
    ["PLINECONVERTMODE", 0n, false],
    ["MENUECHO", 0n, false],
    ["UCSNAME", "", false],
    ["DIMLTYPE", "", false],
    ["MENUNAME", "acad", false],
    ["HANDLES", 1n, false],
    ["STARTMODE", 0n, false],
    ["TARGET", p(0, 0, 0), false],
    ["DIMLTEX2", "", false],
    ["PELLIPSE", 0n, true],
    ["VPOINTZ", 1, true],
    ["HPLAYER", "", false],
    ["LASTPT3D", p(0, 0, 0), false],
    ["VTFPS", 0, false],
    ["SAVETIME", 10n, false],
    ["STARTUP", 0n, false],
    ["SHORTCUTMENU", 11n, false],
    ["DCTCUST", "", false],
    ["MENUBAR", 1n, false],
    ["SELECTIONPREVIEW", 3n, false],
    ["PICKAUTO", 1n, false],
    ["GRIPS", 1n, false],
    ["ZOOMFACTOR", 60n, false],
    ["NAVVCUBEDISPLAY", 3n, false],
    ["DIMTFILL", 0n, false],
    ["GRIPSIZE", 5n, false],
    ["FONTMAP", "", false],
    ["VTENABLE", 1n, false],
    ["DIMASSOC", 2n, false],
    ["MEASUREINIT", 1n, false],
    ["SELECTSIMILARMODE", 0n, true],
    ["DIMTOFL", 0n, false],
    ["OSOPTIONS", 0n, false],
    ["DIMTMOVE", 0n, false],
    ["PRESELECTIONEFFECT", 1n, false],
    ["ZOOMWHEEL", 0n, false],
    ["PICKDRAG", 0n, false],
    ["PUBLISHCOLLATE", 1n, false],
    ["DIMRND", 0, false],
    ["CURSORSIZE", 5n, false],
    ["VTDURATION", 750n, false],
    ["MBUTTONPAN", 1n, false],
  ];
}

export function install(it: Interp): void {
  for (const [name, value, readOnly] of plainVariables()) defPlainSysvar(it, name, value, readOnly);

  // Variables with a default that depends on the drawing's units (metric or feet and inches).
  withDefault(it, "TEXTSIZE", (i) => pick(i, 2.5, 0.2));
  withDefault(it, "DIMTXT", (i) => pick(i, 2.5, 0.18));
  withDefault(it, "DIMASZ", (i) => pick(i, 2.5, 0.18));
  withDefault(it, "DIMEXO", (i) => pick(i, 0.625, 0.0625));
  withDefault(it, "DIMEXE", (i) => pick(i, 1.25, 0.18));
  withDefault(it, "DIMGAP", (i) => pick(i, 0.625, 0.09));
  withDefault(it, "DIMZIN", (i) => pick(i, 8n, 0n));
  withDefault(it, "MEASUREMENT", (i) => pick(i, 1n, 0n));
  withDefault(it, "INSUNITS", (i) => insUnits(i));
  withDefault(it, "VIEWSIZE", (i) => inUnits(i, 297));
  withDefault(it, "VIEWCTR", (i) => fromArray(fromMm(i, [210, 148.5, 0]).slice(0, 2)));
  withDefault(it, "LIMMIN", () => fromArray([0, 0]));
  withDefault(it, "LIMMAX", (i) => fromArray(metric(i) ? [420, 297] : [12, 9]));

  // Live variables: they read or change the drawing.
  defSysvar(it, "CLAYER", {
    get: (i) => i.host.doc?.currentLayer() ?? "0",
    set: (i, v) => {
      const doc = needDoc(i);
      const name = str(v, "setvar");
      if (!doc.layer(name)) throw new LispError(`AutoCAD variable setting rejected: "CLAYER" "${name}" is not a layer in this drawing`);
      doc.setCurrentLayer(name);
    },
  });
  defSysvar(it, "DWGNAME", { get: (i) => (i.host.doc ? basename(i.host.doc.s.doc.info.fileName) : "Drawing1.dwg") });
  defSysvar(it, "EXTMIN", { get: (i) => extents(i)[0] });
  defSysvar(it, "EXTMAX", { get: (i) => extents(i)[1] });
  defSysvar(it, "CDATE", { get: () => cdate(new Date()) });
  defSysvar(it, "DATE", { get: () => julian(Date.now()) });
  defSysvar(it, "MILLISECS", { get: () => BigInt(new Date().getMilliseconds()) });
  defSysvar(it, "TDUPDATE", { get: () => julian(Date.now()) });
  defPlainSysvar(it, "TDCREATE", julian(Date.now()), true);
  defSysvar(it, "MODEMACRO", {
    get: (i) => stateOf(i).modemacro,
    set: (i, v) => {
      const text = str(v, "setvar");
      stateOf(i).modemacro = text;
      i.host.ui?.status(text);
    },
  });

  it.def("GETVAR", (a, me) => {
    checkArgs(a, 1);
    const v = me.host.sysvars?.get(varName(a[0], "getvar"));
    return v ? v.get(me) : null;
  });

  it.def("SETVAR", (a, me) => {
    checkArgs(a, 2);
    const name = varName(a[0], "setvar");
    const v = me.host.sysvars?.get(name);
    if (!v) throw new LispError(`AutoCAD variable setting rejected: "${name}" is not a system variable`);
    if (!v.set) throw new LispError(`AutoCAD variable setting rejected: "${name}" is read-only`);
    const want = kindOf(v.get(me));
    let value = a[1] ?? null;
    const got = kindOf(value);
    if (want === "REAL" && got === "INT") value = Number(value);
    else if (want === "POINT" && got === "POINT") point(value);
    else if (want !== got) throw new LispError(`AutoCAD variable setting rejected: "${name}" takes ${want === "POINT" ? "point" : want} values`);
    v.set(me, value);
    return value;
  });

  it.def("TBLSEARCH", (a, me) => {
    checkArgs(a, 2, 3);
    const table = tableName(a[0], "tblsearch");
    const want = str(a[1] ?? null, "tblsearch").toUpperCase();
    const rows = tableRows(me, table);
    const at = rows.findIndex((r) => r.name.toUpperCase() === want);
    if (at < 0) return null;
    if (a.length === 3 && a[2] !== null) stateOf(me).cursor.set(table, at + 1);
    return rows[at]?.entry ?? null;
  });

  it.def("TBLNEXT", (a, me) => {
    checkArgs(a, 1, 2);
    const table = tableName(a[0], "tblnext");
    const st = stateOf(me);
    const rows = tableRows(me, table);
    const at = a.length === 2 && a[1] !== null ? 0 : (st.cursor.get(table) ?? 0);
    if (at >= rows.length) {
      st.cursor.delete(table);
      return null;
    }
    st.cursor.set(table, at + 1);
    return rows[at]?.entry ?? null;
  });

  it.def("TBLOBJNAME", (a, me) => {
    checkArgs(a, 2);
    const table = tableName(a[0], "tblobjname");
    const want = str(a[1] ?? null, "tblobjname").toUpperCase();
    const row = tableRows(me, table).find((r) => r.name.toUpperCase() === want);
    return row ? new Ename(`table:${table}:${row.name}`) : null;
  });

  it.def("SNVALID", (a) => {
    checkArgs(a, 1, 2);
    const s = str(a[0] ?? null, "snvalid");
    if (s === "" || s.length > 255) return null;
    return s.replace(/[<>/\\":;?*|=,`]/g, "_");
  });

  it.def("NAMEDOBJDICT", () => new Ename("dict:root"));

  it.def("DICTSEARCH", (a, me) => {
    checkArgs(a, 2, 3);
    const d = dictOf(me, a[0], "dictsearch");
    const key = str(a[1] ?? null, "dictsearch").toUpperCase();
    const e = d.entries.get(key);
    if (!e) return null;
    if (a.length === 3 && a[2] !== null) d.cursor = [...d.entries.keys()].indexOf(key) + 1;
    return entryAlist(e);
  });

  it.def("DICTNEXT", (a, me) => {
    checkArgs(a, 1, 2);
    const d = dictOf(me, a[0], "dictnext");
    if (a.length === 2 && a[1] !== null) d.cursor = 0;
    const list = [...d.entries.values()];
    if (d.cursor >= list.length) {
      d.cursor = 0;
      return null;
    }
    const e = list[d.cursor] as DictEntry;
    d.cursor += 1;
    return entryAlist(e);
  });

  it.def("DICTADD", (a, me) => {
    checkArgs(a, 3);
    const d = dictOf(me, a[0], "dictadd");
    const key = str(a[1] ?? null, "dictadd");
    if (d.entries.has(key.toUpperCase())) return null;
    const obj = a[2] ?? null;
    const st = stateOf(me);
    st.seq += 1;
    const id = `xrec:${st.seq}`;
    if (obj instanceof Ename) d.entries.set(key.toUpperCase(), { key, id, data: null, ref: obj });
    else if (obj instanceof Cons) d.entries.set(key.toUpperCase(), { key, id, data: obj, ref: null });
    else throw new LispError(`bad argument type: consp: ${prin1(obj)}`);
    return T;
  });

  it.def("DICTREMOVE", (a, me) => {
    checkArgs(a, 2);
    const d = dictOf(me, a[0], "dictremove");
    return d.entries.delete(str(a[1] ?? null, "dictremove").toUpperCase()) ? T : null;
  });

  it.def("DICTRENAME", (a, me) => {
    checkArgs(a, 3);
    const d = dictOf(me, a[0], "dictrename");
    const from = str(a[1] ?? null, "dictrename").toUpperCase();
    const to = str(a[2] ?? null, "dictrename");
    const e = d.entries.get(from);
    if (!e || d.entries.has(to.toUpperCase())) return null;
    d.entries.delete(from);
    d.entries.set(to.toUpperCase(), { ...e, key: to });
    return T;
  });

  it.def("VLAX-LDATA-PUT", (a, me) => {
    checkArgs(a, 2);
    const k = str(a[0] ?? null, "vlax-ldata-put");
    stateOf(me).ldata.set(k, a[1] ?? null);
    return a[1] ?? null;
  });

  it.def("VLAX-LDATA-GET", (a, me) => {
    checkArgs(a, 1, 2);
    const st = stateOf(me);
    const k = str(a[0] ?? null, "vlax-ldata-get");
    return st.ldata.has(k) ? (st.ldata.get(k) ?? null) : (a[1] ?? null);
  });

  it.def("VLAX-LDATA-DELETE", (a, me) => {
    checkArgs(a, 1);
    return stateOf(me).ldata.delete(str(a[0] ?? null, "vlax-ldata-delete")) ? T : null;
  });

  it.def("VLAX-LDATA-LIST", (_a, me) => fromArray([...stateOf(me).ldata].map(([k, v]) => cons(k, v))));

}

/** A system variable's name: AutoLISP takes it as a string or as a symbol ('CMDECHO), in any case. */
function varName(v: Val | undefined, fn: string): string {
  if (v instanceof Sym) return v.name.toUpperCase();
  return str(v ?? null, fn).toUpperCase();
}
function dictOf(it: Interp, v: Val | undefined, fn: string): Dict {
  const e = v instanceof Ename ? v : null;
  const d = e ? stateOf(it).dicts.get(e.id) : undefined;
  if (!d) throw new LispError(`${fn}: bad argument type: dictionary: ${prin1(v ?? null)}`);
  return d;
}

/** The association list dictsearch and dictnext give for an entry. */
function entryAlist(e: DictEntry): Val {
  if (e.ref) return fromArray([cons(-1n, e.ref), cons(0n, "ENTITY")]);
  return fromArray([cons(-1n, new Ename(e.id)), cons(0n, "XRECORD"), ...toArray(e.data)]);
}
