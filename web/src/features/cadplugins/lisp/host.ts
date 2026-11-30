// What the AutoLISP interpreter is given to work on, beyond the language itself: the open drawing
// (guestDoc.ts), the user (prompts, picks, alerts: the page's, or a scripted stand-in for checks), the
// files installed with the program, and AutoCAD's system variables. Every family of built-ins reads
// these through `it.host`; none of them touches the page or Rodeo's records itself.
//
// Units: an AutoLISP program works in drawing units, as in AutoCAD. The drawing view (GuestDoc) is in
// millimetres, so lengths and points are multiplied by `unit(it)` on the way in and divided on the way
// out (1 in a millimetre drawing, 25.4 in a feet-and-inches one). Angles are radians in AutoLISP and
// degrees in GuestDoc.

import type { GuestDoc, V3 } from "../guestDoc.ts";
import { LispError, type Val } from "./types.ts";
import type { Interp } from "./eval.ts";

export type { V3 };

/** What the user gave to a prompt. */
export type Answer<T> =
  | { readonly kind: "value"; readonly value: T }
  /** one of the keywords offered, spelled out in full as offered */
  | { readonly kind: "keyword"; readonly word: string }
  /** typed text that is neither a value nor a keyword; only given when `arbitrary` was asked for */
  | { readonly kind: "text"; readonly text: string }
  /** Enter, Space or a right-click with nothing typed */
  | { readonly kind: "enter" }
  /** Esc: the function that asked raises "Function cancelled" */
  | { readonly kind: "cancel" };

export interface Ask {
  /** the prompt as the program wrote it (it may start with "\n") */
  readonly prompt: string;
  /** the keywords initget set, each in full ("Yes", "No", "eXit"): the capitals are what may be typed short */
  readonly keywords?: readonly string[];
  /** also take any typed text and give it back as it is (initget's bit 128, and numbers typed to a point prompt) */
  readonly arbitrary?: boolean;
}

/** One line drawn over the drawing for a moment (grdraw, grvecs): millimetres, AutoCAD colour index, -1 for XOR ink. */
export interface TempLine {
  readonly a: V3;
  readonly b: V3;
  readonly color: number;
  readonly highlight?: boolean;
}

/** What grread hands back, before it is made into AutoLISP's list. */
export type InputEvent =
  | { readonly kind: "move"; readonly at: V3 }
  | { readonly kind: "pick"; readonly at: V3 }
  | { readonly kind: "key"; readonly code: number }
  | { readonly kind: "rightclick" }
  | { readonly kind: "cancel" };

/**
 * The user, as a running program asks. Points are millimetres on the active design layer. Every
 * method resolves; none rejects for Esc (that is the "cancel" answer).
 */
export interface LispUi {
  /** getpoint and getcorner, and the points of getdist, getangle and getorient: `from` draws a rubber band (a box for getcorner) */
  point(o: Ask & { readonly from?: V3; readonly band?: "line" | "box" }): Promise<Answer<V3>>;
  /** getstring, getint, getreal, getkword: the text typed, as typed. `spaces` lets a space be part of it (getstring's flag). */
  text(o: Ask & { readonly spaces: boolean }): Promise<Answer<string>>;
  /** entsel and nentsel: one object clicked, and where */
  entity(o: Ask & { readonly nested?: boolean }): Promise<Answer<{ readonly id: string; readonly at: V3 }>>;
  /** ssget with no mode, or with ":S" and ":E": objects picked by clicks and windows until Enter; `accept` is the filter list */
  entities(o: { readonly prompt?: string; readonly single?: boolean; readonly accept?: (id: string) => boolean }): Promise<Answer<readonly string[]>>;
  alert(text: string): Promise<void>;
  /** getfiled: the name of a file chosen to read (put in the program's files, see LispFiles) or a name to write to; null when cancelled */
  file(o: { readonly title: string; readonly initial: string; readonly ext: string; readonly save: boolean }): Promise<string | null>;
  /** acad_colordlg and acad_truecolordlg: an AutoCAD colour index (or a true colour as 0xRRGGBB when asked); null when cancelled */
  color(o: { readonly initial: number; readonly trueColor: boolean }): Promise<number | null>;
  /** grread: the next move, click or key. `track` asks for pointer moves too. */
  event(o: { readonly track: boolean }): Promise<InputEvent>;
  /** lines drawn over the drawing until `clear`, the next redraw, or the command's end */
  draw(lines: readonly TempLine[]): void;
  clear(): void;
  /** the status line's text (grtext, MODEMACRO); "" puts Rodeo's own back */
  status(text: string): void;
}

/** The files a program reads and writes: those installed with it, and those it writes while it runs. */
export interface LispFiles {
  /** a file's text by the name the program gave (a path, or a bare name looked for among the installed files, whatever its case); null when there is none */
  read(name: string): string | null;
  /** keeps a file the program wrote; the page offers it as a download when the command ends */
  write(name: string, text: string): void;
  /** the full name `name` is found under (findfile), or null */
  find(name: string): string | null;
  /** the names of the files, for vl-directory-files */
  list(): readonly string[];
  /** takes a file away (vl-file-delete); false when there was none. Left out by a host that keeps no files. */
  remove?(name: string): boolean;
  /** gives a file another name (vl-file-rename); false when there was none, or the new name is taken */
  rename?(from: string, to: string): boolean;
}

/** One system variable: what getvar gives and what setvar does. A variable with no `set` is read-only. */
export interface SysVar {
  get(it: Interp): Val;
  set?(it: Interp, v: Val): void;
}

declare module "./eval.ts" {
  interface LispHost {
    /** the open drawing; left out when none is open */
    doc?: GuestDoc;
    ui?: LispUi;
    files?: LispFiles;
    /** AutoCAD's system variables by upper-case name (builtins/tables.ts fills them in) */
    sysvars?: Map<string, SysVar>;
  }
}

/** The drawing, or AutoCAD's own error when there is none. */
export function needDoc(it: Interp): GuestDoc {
  const doc = it.host.doc;
  if (!doc) throw new LispError("no drawing is open");
  return doc;
}

/** The user, or an error naming the function that needs one (a program run with nobody to ask). */
export function needUi(it: Interp, fn: string): LispUi {
  const ui = it.host.ui;
  if (!ui) throw new LispError(`${fn}: there is nobody to ask`);
  return ui;
}

/** Millimetres in one drawing unit. */
export function unit(it: Interp): number {
  return it.host.doc?.units().mm ?? 1;
}

/** A point in drawing units as millimetres, and back. */
export function toMm(it: Interp, p: readonly number[]): V3 {
  const k = unit(it);
  return [(p[0] ?? 0) * k, (p[1] ?? 0) * k, (p[2] ?? 0) * k];
}

export function fromMm(it: Interp, p: readonly number[]): [number, number, number] {
  const k = unit(it);
  return [(p[0] ?? 0) / k, (p[1] ?? 0) / k, (p[2] ?? 0) / k];
}

/** Registers a system variable; a second registration of a name throws, as a built-in's does. */
export function defSysvar(it: Interp, name: string, v: SysVar): void {
  const vars = (it.host.sysvars ??= new Map());
  const key = name.toUpperCase();
  if (vars.has(key)) throw new Error(`system variable defined twice: ${key}`);
  vars.set(key, v);
}

/** A plain variable that keeps what it is set to (most of AutoCAD's), starting at `initial`. */
export function defPlainSysvar(it: Interp, name: string, initial: Val, readOnly = false): void {
  let value = initial;
  defSysvar(it, name, readOnly ? { get: () => value } : { get: () => value, set: (_it, v) => (value = v) });
}

/** A system variable's value now, or `fallback` when no family has defined it. */
export function sysvar(it: Interp, name: string, fallback: Val = null): Val {
  const v = it.host.sysvars?.get(name.toUpperCase());
  return v ? v.get(it) : fallback;
}
