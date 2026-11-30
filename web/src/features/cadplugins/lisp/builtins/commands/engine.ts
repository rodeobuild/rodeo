// The engine of AutoCAD's command function: how a (command ...) call feeds a command its arguments.
//
// ADDING A COMMAND. A command is an async generator. Each `yield` asks the user (or the (command ...)
// call) for one argument and is resumed with the answer. Worked example, a POINT-drawing command:
//
//   defCommand("DOT", ["POINT"], async function* (cx) {
//     for (;;) {
//       const a = yield { prompt: "Specify a point:", points: true };   // one argument, typed or picked
//       const p = pointOf(a);                                            // the point, or null for Enter
//       if (p === null) return;                                          // Enter ends the command
//       cx.emit({ kind: "point", at: cx.toMm(p) });                      // drawn on the current layer and colour
//     }
//   });
//
// A `Want` says what the command accepts: points, numbers, text, an entity, a selection, and keywords
// (a keyword is [full, short] or a plain word: "Close" ; ["Undo", "U"]). The engine converts each
// argument to an `Answer`: "point" and "entity" positions are AutoLISP units (the drawing's unit, see
// host.ts), so run them through cx.toMm before drawing. A command's generator runs across as many
// (command ...) calls as the program makes; `(command)` with nothing cancels it.
//
// Helpers: `yield* selectLoop(cx, prompt)` collects a selection until Enter. `pointOf`, `numberOf`,
// `textOf`, `keywordOf` read an Answer. A command with nothing to draw simply returns.
//
// Names: defCommand's name and aliases are the AutoCAD names in upper case, without a leading _ . - '.
// Registration is global (the definitions hold no state; each interpreter gets its own through `cx.it`).

import { fromMm, needDoc, needUi, toMm, unit, defPlainSysvar, defSysvar, type LispUi, type V3 } from "../../host.ts";
import type { GuestDoc, EntLook, NewEnt } from "../../../guestDoc.ts";
import type { Interp } from "../../eval.ts";
import { prin1 } from "../../printer.ts";
import { Cons, Ename, LispError, PickSet, Usubr, pointVal, point as toPoint, isNumeric, type Val } from "../../types.ts";

export type { V3 };

/** A keyword the command accepts: its full word, or [full, short] when the short form differs. */
export type Kw = string | readonly [full: string, short: string];

export type ZoomKind = "extents" | "all" | "previous" | "window" | "center" | "scale" | "object" | "dynamic";

declare module "../../eval.ts" {
  interface LispHost {
    /** the page's real zoom (ZOOM, and VIEW on the page); a, b are millimetre points or numbers, see the kinds */
    zoom?: (kind: ZoomKind, a?: unknown, b?: unknown) => void;
    /** the objects of the last SELECT, for ssget's "P" */
    previousSelection?: string[];
  }
}

/** What the command asks for next. */
export interface Want {
  readonly prompt: string;
  readonly points?: boolean;
  readonly numbers?: boolean;
  readonly text?: boolean;
  readonly entity?: boolean;
  readonly selection?: boolean;
  readonly keywords?: readonly Kw[];
  /** a command's name typed here ends this command and starts that one (an option prompt that may end, as LAYER's) */
  readonly orCommand?: boolean;
}

/** What the command got: the argument as a point (AutoLISP units), a number, a keyword (full word), text, an entity, a selection, or Enter. */
export type Answer =
  | { readonly kind: "point"; readonly p: V3 }
  | { readonly kind: "number"; readonly n: number }
  | { readonly kind: "keyword"; readonly word: string }
  | { readonly kind: "text"; readonly s: string }
  | { readonly kind: "enter" }
  | { readonly kind: "entity"; readonly id: string; readonly at: V3 }
  | { readonly kind: "selection"; readonly ids: readonly string[] };

export type CommandImpl = (cx: Cx) => AsyncGenerator<Want, void, Answer>;

interface CommandDef {
  readonly name: string;
  readonly impl: CommandImpl;
}

const DEFS = new Map<string, CommandDef>();

function normName(s: string): string {
  return s.replace(/^['_.-]+/, "").toUpperCase();
}

/** Registers a command by its AutoCAD name and aliases. A name registered twice throws. */
export function defCommand(name: string, aliases: readonly string[], impl: CommandImpl): void {
  const def: CommandDef = { name: normName(name), impl };
  for (const k of [name, ...aliases].map(normName)) {
    if (DEFS.has(k)) throw new Error(`AutoCAD command defined twice: ${k}`);
    DEFS.set(k, def);
  }
}

// ---- per-interpreter state --------------------------------------------------------------------

export interface CmdState {
  /** the command in progress, if any */
  active: Session | null;
  /** the last point entered, AutoLISP units (LASTPOINT) */
  last: V3 | null;
  /** the colour new objects get, as an EntLook pen: "bylayer" or "#rrggbb" */
  pen: string;
  /** CECOLOR as the program reads it */
  penText: string;
  /** marks of UNDO BEGIN groups still open */
  undoMarks: number[];
}

const STATES = new WeakMap<Interp, CmdState>();

export function stateOf(it: Interp): CmdState {
  let st = STATES.get(it);
  if (!st) {
    st = { active: null, last: null, pen: "bylayer", penText: "BYLAYER", undoMarks: [] };
    STATES.set(it, st);
  }
  return st;
}

export function hasSysvar(it: Interp, name: string): boolean {
  return it.host.sysvars?.has(name.toUpperCase()) ?? false;
}

/** Sets a system variable through its own setter when one is registered (a read-only one is left as it is). */
export function setSysvar(it: Interp, name: string, v: Val): void {
  it.host.sysvars?.get(name.toUpperCase())?.set?.(it, v);
}

/** Registers a plain system variable unless another family already has it. */
export function ensureSysvar(it: Interp, name: string, initial: Val): void {
  if (!hasSysvar(it, name)) defPlainSysvar(it, name, initial);
}

/** Registers a system variable with its own getter and setter unless another family already has it. */
export function ensureDynamicSysvar(it: Interp, name: string, get: () => Val, set?: (v: Val) => void): void {
  if (!hasSysvar(it, name)) defSysvar(it, name, set ? { get: () => get(), set: (_it, v) => set(v) } : { get: () => get() });
}

// ---- colours -----------------------------------------------------------------------------------

const ACI: Readonly<Record<number, string>> = { 1: "#ff0000", 2: "#ffff00", 3: "#00ff00", 4: "#00ffff", 5: "#0000ff", 6: "#ff00ff", 7: "#ffffff", 8: "#808080", 9: "#c0c0c0" };
const COLOUR_NAMES: Readonly<Record<string, number>> = { red: 1, yellow: 2, green: 3, cyan: 4, blue: 5, magenta: 6, white: 7 };

function aciPen(n: number): string {
  if (n === 0) return "bylayer";
  const css = ACI[n];
  if (css === undefined) throw new LispError(`Colour ${n} isn't supported yet`);
  return css;
}

/** An AutoCAD colour (number, name, "r,g,b" or "#rrggbb") as an EntLook pen: "bylayer" or a css colour. */
export function penOf(v: Val): string {
  if (v === null) return "bylayer";
  if (typeof v === "bigint" || typeof v === "number") return aciPen(Number(v));
  if (typeof v !== "string") throw new LispError(`bad argument type: stringp: ${prin1(v)}`);
  const t = v.trim().toLowerCase();
  if (t === "bylayer" || t === "byblock") return "bylayer";
  if (/^\d+$/.test(t)) return aciPen(Number(t));
  if (t in COLOUR_NAMES) return aciPen(COLOUR_NAMES[t] ?? 0);
  if (/^#[0-9a-f]{6}$/.test(t)) return t;
  const parts = t.split(",").map((x) => x.trim());
  if (parts.length === 3 && parts.every((x) => /^\d+$/.test(x) && Number(x) <= 255)) {
    return "#" + parts.map((x) => Number(x).toString(16).padStart(2, "0")).join("");
  }
  throw new LispError(`Unknown colour: ${v}`);
}

// ---- parsing typed values ------------------------------------------------------------------------

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** A typed number, or null. */
export function numText(s: string): number | null {
  const t = s.trim();
  return NUMBER.test(t) ? Number(t) : null;
}

/** "x,y", "x,y,z", "@dx,dy", "dist<angle" (degrees), "@dist<angle": relative ones from `last`. Units. */
export function parseCoord(s: string, last: V3): V3 | null {
  let t = s.trim();
  const rel = t.startsWith("@");
  if (rel) t = t.slice(1);
  const base: V3 = rel ? last : [0, 0, 0];
  const polar = /^(.+)<(.+)$/.exec(t);
  if (polar) {
    const d = numText(polar[1] ?? "");
    const a = numText(polar[2] ?? "");
    if (d === null || a === null) return null;
    const r = (a * Math.PI) / 180;
    return [base[0] + d * Math.cos(r), base[1] + d * Math.sin(r), base[2]];
  }
  const parts = t.split(",").map(numText);
  if ((parts.length !== 2 && parts.length !== 3) || parts.some((v) => v === null)) return null;
  const [x, y, z = 0] = parts as number[];
  return [base[0] + x, base[1] + y, rel ? base[2] + z : z];
}

export function matchKeyword(kws: readonly Kw[], typed: string): string | null {
  const t = typed.trim().replace(/^_+/, "").toUpperCase();
  if (t === "") return null;
  for (const k of kws) {
    const full = typeof k === "string" ? k : k[0];
    const short = typeof k === "string" ? k : k[1];
    if (full.toUpperCase() === t || short.toUpperCase() === t) return full;
  }
  return null;
}

// ---- answers -----------------------------------------------------------------------------------

/** The point of an answer (a point, or an entity's pick point), or null. */
export function pointOf(a: Answer): V3 | null {
  if (a.kind === "point") return a.p;
  if (a.kind === "entity") return a.at;
  return null;
}

export function numberOf(a: Answer): number | null {
  return a.kind === "number" ? a.n : null;
}

export function textOf(a: Answer): string | null {
  return a.kind === "text" ? a.s : null;
}

export function keywordOf(a: Answer): string | null {
  return a.kind === "keyword" ? a.word : null;
}

/** The objects an answer names for a selection: an entity, a selection, or the keywords Last, Previous and ALL. */
export function selectionIds(cx: Cx, a: Answer): string[] {
  if (a.kind === "entity") return [a.id];
  if (a.kind === "selection") return [...a.ids];
  if (a.kind === "keyword") {
    if (a.word === "Last") {
      const all = cx.doc.all();
      const last = all[all.length - 1];
      return last ? [last.id] : [];
    }
    if (a.word === "Previous") return [...(cx.it.host.previousSelection ?? [])];
    if (a.word === "ALL") return cx.doc.all().map((e) => e.id);
  }
  return [];
}

/** The options of an object-selection prompt, as AutoCAD spells them (each in full, with its short form). */
export const SELECTION_KEYWORDS: readonly Kw[] = [
  ["Last", "L"],
  ["Previous", "P"],
  "ALL",
  ["Window", "W"],
  ["Crossing", "C"],
  "BOX",
  ["WPolygon", "WP"],
  ["CPolygon", "CP"],
  ["Fence", "F"],
  ["Auto", "AU"],
  ["Single", "SI"],
  ["Multiple", "M"],
  ["Remove", "R"],
  ["Add", "A"],
  ["Undo", "U"],
  ["Group", "G"],
  ["Pick", "\\"],
];

/** The objects whose bounds a point touches (AutoCAD's pick box, 2 mm), smallest first: the one a pick at the point selects. */
function pickAt(cx: Cx, p: V3): string[] {
  const [x, y] = cx.toMm(p);
  const tol = 2;
  return cx.doc
    .all()
    .filter((e) => e.bounds !== null && e.bounds[0] - tol <= x && x <= e.bounds[2] + tol && e.bounds[1] - tol <= y && y <= e.bounds[3] + tol)
    .sort((a, b) => boxArea(a.bounds) - boxArea(b.bounds))
    .slice(0, 1)
    .map((e) => e.id);
}

function boxArea(b: readonly [number, number, number, number] | null): number {
  return b === null ? Infinity : (b[2] - b[0]) * (b[3] - b[1]);
}

/** Whether a segment (in millimetres) touches a box: an end inside, or a crossing of one of the box's sides. */
function segmentTouches(a: readonly [number, number], b: readonly [number, number], box: readonly [number, number, number, number]): boolean {
  const [x0, y0, x1, y1] = box;
  const inside = (p: readonly [number, number]) => x0 <= p[0] && p[0] <= x1 && y0 <= p[1] && p[1] <= y1;
  if (inside(a) || inside(b)) return true;
  const cross = (p1: readonly [number, number], p2: readonly [number, number], p3: readonly [number, number], p4: readonly [number, number]) => {
    const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
    if (d === 0) return false;
    const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
    const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1;
  };
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const;
  for (let i = 0; i < 4; i++) if (cross(a, b, corners[i], corners[(i + 1) % 4])) return true;
  return false;
}

/**
 * The objects a window (inside) or crossing (touching) selection takes. A polygon or a fence is taken by its
 * bounding box for a window or crossing polygon, and by its segments for a fence (approximate for curves).
 */
function regionIds(cx: Cx, kind: "window" | "crossing" | "fence", pts: readonly V3[]): string[] {
  const mm = pts.map((p) => cx.toMm(p));
  const xs = mm.map((p) => p[0]);
  const ys = mm.map((p) => p[1]);
  const box: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return cx.doc
    .all()
    .filter((e) => {
      const b = e.bounds;
      if (b === null) return false;
      if (kind === "window") return box[0] <= b[0] && b[2] <= box[2] && box[1] <= b[1] && b[3] <= box[3];
      if (kind === "crossing") return !(b[2] < box[0] || b[0] > box[2] || b[3] < box[1] || b[1] > box[3]);
      for (let i = 0; i + 1 < mm.length; i++) if (segmentTouches([mm[i][0], mm[i][1]], [mm[i + 1][0], mm[i + 1][1]], b)) return true;
      return false;
    })
    .map((e) => e.id);
}

/** Asks for objects until Enter; the ids chosen. Picks, corners, polygons, fences, and the options AutoCAD gives the prompt. */
export async function* selectLoop(cx: Cx, prompt: string): AsyncGenerator<Want, string[], Answer> {
  const ids: string[] = [];
  let removing = false;
  let single = false;
  const take = (found: readonly string[]): void => {
    for (const id of found) {
      if (removing) {
        const at = ids.indexOf(id);
        if (at >= 0) ids.splice(at, 1);
      } else if (!ids.includes(id)) ids.push(id);
    }
  };
  for (;;) {
    const a = yield { prompt, selection: true, points: true, keywords: SELECTION_KEYWORDS };
    if (a.kind === "enter") return ids;
    if (a.kind === "point") {
      take(pickAt(cx, a.p));
    } else if (a.kind !== "keyword") {
      ids.push(...selectionIds(cx, a));
      continue;
    } else {
      switch (a.word) {
        case "Window":
        case "Crossing":
        case "BOX": {
          const p1 = yield { prompt: "Specify first corner:", points: true };
          const p2 = yield { prompt: "Specify opposite corner:", points: true };
          if (p1.kind !== "point" || p2.kind !== "point") break;
          // BOX: a window when the second corner is to the right of the first, otherwise a crossing
          const window = a.word === "Window" || (a.word === "BOX" && p2.p[0] >= p1.p[0]);
          take(regionIds(cx, window ? "window" : "crossing", [p1.p, p2.p]));
          break;
        }
        case "WPolygon":
        case "CPolygon":
        case "Fence": {
          const pts: V3[] = [];
          for (;;) {
            const q = yield { prompt: a.word === "Fence" ? "Specify fence point:" : "Specify polygon point:", points: true };
            if (q.kind === "enter") break;
            if (q.kind === "point") pts.push(q.p);
          }
          if (pts.length >= 2) take(regionIds(cx, a.word === "Fence" ? "fence" : a.word === "WPolygon" ? "window" : "crossing", pts));
          break;
        }
        case "Remove":
          removing = true;
          break;
        case "Add":
          removing = false;
          break;
        case "Undo":
          ids.pop();
          break;
        case "Single":
          single = true;
          break;
        case "Auto":
        case "Multiple":
        case "Group":
        case "Pick":
          break;
        default:
          ids.push(...selectionIds(cx, a));
      }
    }
    if (single && ids.length > 0) return ids;
  }
}

function setPoint(cx: Cx, p: V3): Answer {
  cx.st.last = p;
  setSysvar(cx.it, "LASTPOINT", pointVal([p[0], p[1], p[2]]));
  return { kind: "point", p };
}

function fromString(cx: Cx, want: Want, s: string): Answer {
  if (want.keywords) {
    const w = matchKeyword(want.keywords, s);
    if (w !== null) return { kind: "keyword", word: w };
  }
  if (want.entity || (want.selection && !want.points)) throw invalid(want, s);
  if (want.numbers) {
    const n = numText(s);
    if (n !== null) return { kind: "number", n };
  }
  if (want.points) {
    const p = parseCoord(s, cx.st.last ?? [0, 0, 0]);
    if (p !== null) return setPoint(cx, p);
  }
  if (want.text) return { kind: "text", s };
  throw invalid(want, s);
}

function invalid(want: Want, s: string): LispError {
  return new LispError(`Invalid input "${s}" for: ${want.prompt.trim()}`);
}

function fromValue(cx: Cx, want: Want, raw: Val): Answer {
  if (raw === null) return { kind: "enter" };
  if (typeof raw === "string") return raw === "" ? { kind: "enter" } : fromString(cx, want, raw);
  if (raw instanceof Ename) {
    if (want.selection) return { kind: "selection", ids: [raw.id] };
    if (want.entity) return { kind: "entity", id: raw.id, at: [0, 0, 0] };
    throw invalid(want, prin1(raw));
  }
  if (raw instanceof PickSet) {
    if (want.selection) return { kind: "selection", ids: [...raw.ids] };
    throw invalid(want, prin1(raw));
  }
  if (raw instanceof Cons && raw.car instanceof Ename && (want.entity || want.selection)) {
    const cdr = raw.cdr;
    const at = cdr instanceof Cons && !isNumeric(cdr.car) ? toPoint(cdr.car) : toPoint(cdr);
    return { kind: "entity", id: raw.car.id, at: fromMmPoint(cx, at) };
  }
  if (raw instanceof Cons) {
    if (!want.points) throw invalid(want, prin1(raw));
    return setPoint(cx, toPoint(raw));
  }
  if (isNumeric(raw)) {
    if (want.numbers) return { kind: "number", n: Number(raw) };
    if (want.text) return { kind: "text", s: String(raw) };
    throw invalid(want, prin1(raw));
  }
  throw invalid(want, prin1(raw));
}

/** A point given in millimetres by the page, as AutoLISP units. */
function fromMmPoint(cx: Cx, p: readonly number[]): V3 {
  const [x, y, z] = fromMm(cx.it, p);
  return [x, y, z];
}

/** The user answers a `pause` in place of an argument. */
async function askUser(cx: Cx, want: Want): Promise<Answer> {
  const ui: LispUi = needUi(cx.it, "command");
  const keywords = want.keywords?.map((k) => (typeof k === "string" ? k : k[0]));
  let a: { kind: string; value?: unknown; word?: string; text?: string };
  if (want.selection) {
    const r = await ui.entities({ prompt: want.prompt });
    a = r;
    if (r.kind === "value") return { kind: "selection", ids: [...(r.value as readonly string[])] };
  } else if (want.entity) {
    const r = await ui.entity({ prompt: want.prompt, keywords });
    a = r;
    if (r.kind === "value") {
      const v = r.value as { id: string; at: V3 };
      return { kind: "entity", id: v.id, at: fromMmPoint(cx, v.at) };
    }
  } else if (want.points) {
    const r = await ui.point({ prompt: want.prompt, keywords, arbitrary: !!(want.numbers || want.text) });
    a = r;
    if (r.kind === "value") return setPoint(cx, fromMmPoint(cx, r.value as V3));
  } else {
    const r = await ui.text({ prompt: want.prompt, keywords, spaces: false });
    a = r;
  }
  if (a.kind === "cancel") throw new LispError("Function cancelled");
  if (a.kind === "enter") return { kind: "enter" };
  if (a.kind === "keyword") return { kind: "keyword", word: String(a.word) };
  if (a.kind === "text") return fromValueText(cx, want, String(a.text));
  throw new LispError("Function cancelled");
}

function fromValueText(cx: Cx, want: Want, s: string): Answer {
  return s === "" ? { kind: "enter" } : fromString(cx, want, s);
}

/** The answer for one argument. */
export async function answerFor(cx: Cx, want: Want, raw: Val): Promise<Answer> {
  if (typeof raw === "string" && raw === PAUSE) return askUser(cx, want);
  return fromValue(cx, want, raw);
}

/** The value AutoLISP's PAUSE variable holds: an argument with this value asks the user. */
export const PAUSE = "\\";

// ---- the drawing side of a command ---------------------------------------------------------------

/** What a command works with: the interpreter, the drawing, the last point and the colour. */
export class Cx {
  readonly st: CmdState;

  constructor(readonly it: Interp) {
    this.st = stateOf(it);
  }

  /** The drawing; the error AutoCAD gives when there is none. */
  get doc(): GuestDoc {
    return needDoc(this.it);
  }

  /** Drawing units to millimetres: a point, or a length from `len`. */
  toMm(p: readonly number[]): V3 {
    return toMm(this.it, p);
  }

  len(x: number): number {
    return x * unit(this.it);
  }

  /** The current layer and colour: what new objects are drawn with. */
  look(): EntLook {
    return { layer: this.doc.currentLayer(), pen: this.st.pen };
  }

  /** Draws one object on the current layer and in the current colour; its id. */
  emit(e: NewEnt, over: EntLook = {}): string {
    return this.doc.add(e, { ...this.look(), ...over });
  }

  /** The last point, or null. */
  last(): V3 | null {
    return this.st.last;
  }
}

// ---- sessions ------------------------------------------------------------------------------------

/** A command in progress: its generator, and the argument it waits for. */
export class Session {
  private gen: AsyncGenerator<Want, void, Answer> | null;
  private want: Want | null = null;
  done = false;

  constructor(
    readonly name: string,
    impl: CommandImpl,
    readonly cx: Cx,
  ) {
    this.gen = impl(cx);
  }

  /** Runs the command up to its first question. */
  async start(): Promise<void> {
    await this.advance(this.gen!.next());
  }

  /** Gives the command its next argument. */
  async feed(raw: Val): Promise<void> {
    if (this.want === null || this.gen === null) throw new LispError(`${this.name}: nothing is asking for this argument`);
    const answer = await answerFor(this.cx, this.want, raw);
    await this.advance(this.gen.next(answer));
  }

  /** Stops the command where it is (the (command) call with nothing, and Esc). */
  async cancel(): Promise<void> {
    if (this.done || this.gen === null) return;
    this.done = true;
    this.want = null;
    const g = this.gen;
    this.gen = null;
    await g.return(undefined);
  }

  /** What the command is waiting for, or null. */
  get waiting(): Want | null {
    return this.want;
  }

  private async advance(p: Promise<IteratorResult<Want, void>>): Promise<void> {
    const r = await p;
    if (r.done) {
      this.done = true;
      this.want = null;
      this.gen = null;
    } else this.want = r.value;
  }
}

function setActiveVar(it: Interp, on: boolean): void {
  setSysvar(it, "CMDACTIVE", on ? 1n : 0n);
}

async function endActive(it: Interp): Promise<void> {
  const st = stateOf(it);
  const s = st.active;
  st.active = null;
  setActiveVar(it, false);
  if (s) await s.cancel();
}

/** Ends a command a program left waiting (as Esc would), so the next command starts clean. For hosts that run many programs in turn. */
export async function abandonPending(it: Interp): Promise<void> {
  await endActive(it);
}

async function startNamed(it: Interp, raw: string): Promise<void> {
  const st = stateOf(it);
  const name = normName(raw);
  if (name === "") return;
  const def = DEFS.get(name);
  if (def === undefined) {
    const user = it.get(`C:${name}`);
    if (user instanceof Usubr) {
      await it.callCommand(name);
      return;
    }
    throw new LispError(`Unknown command "${name}". Press F1 for help.`);
  }
  const session = new Session(def.name, def.impl, new Cx(it));
  st.active = session;
  setActiveVar(it, true);
  try {
    await session.start();
  } catch (e) {
    st.active = null;
    setActiveVar(it, false);
    throw e;
  }
  if (session.done) {
    st.active = null;
    setActiveVar(it, false);
  }
}

/**
 * Runs what one (command ...) call gives: the name of a command, then its arguments, one by one. A
 * command that is still waiting when the arguments run out stays in progress for the next call.
 * `(command)` with nothing cancels the command in progress. With `strict` (command-s, vl-cmdf's
 * whole-command form) a command still waiting at the end is cancelled and raises an error.
 */
export async function runCommandArgs(it: Interp, args: readonly Val[], strict: boolean): Promise<void> {
  const st = stateOf(it);
  if (args.length === 0) {
    await endActive(it);
    return;
  }
  for (const raw of args) {
    if (st.active === null) {
      if (raw === null || raw === "") continue;
      if (typeof raw !== "string") throw new LispError(`bad argument type: stringp: ${prin1(raw)}`);
      await startNamed(it, raw);
    } else {
      const s = st.active;
      const want = s.waiting;
      if (want !== null && want.orCommand && typeof raw === "string" && !(want.keywords && matchKeyword(want.keywords, raw)) && DEFS.has(normName(raw))) {
        await endActive(it);
        await startNamed(it, raw);
        continue;
      }
      try {
        await s.feed(raw);
      } catch (e) {
        await endActive(it);
        throw e;
      }
      if (s.done) {
        st.active = null;
        setActiveVar(it, false);
      }
    }
  }
  if (strict && st.active !== null) {
    const name = st.active.name;
    await endActive(it);
    throw new LispError(`command-s: ${name} is not finished`);
  }
}

// ---- plane geometry (x and y; z comes along with the first point where it is needed) -----------

export const sub = (a: readonly number[], b: readonly number[]): V3 => [(a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0)];
export const add = (a: readonly number[], b: readonly number[]): V3 => [(a[0] ?? 0) + (b[0] ?? 0), (a[1] ?? 0) + (b[1] ?? 0), (a[2] ?? 0) + (b[2] ?? 0)];
export const mul = (a: readonly number[], k: number): V3 => [(a[0] ?? 0) * k, (a[1] ?? 0) * k, (a[2] ?? 0) * k];
export const dist2 = (a: readonly number[], b: readonly number[]): number => Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
/** Angle of b seen from a, radians counter-clockwise from +x. */
export const angleRad = (a: readonly number[], b: readonly number[]): number => Math.atan2((b[1] ?? 0) - (a[1] ?? 0), (b[0] ?? 0) - (a[0] ?? 0));
export const degOf = (r: number): number => (r * 180) / Math.PI;
export const radOf = (d: number): number => (d * Math.PI) / 180;
/** An angle folded into [0, 2π). */
export const turn2 = (r: number): number => ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

/** The centre of the circle through three points (their z is taken from the first), or null when they are in a line. */
export function circumcentre(a: readonly number[], b: readonly number[], c: readonly number[]): V3 | null {
  const ax = a[0] ?? 0;
  const ay = a[1] ?? 0;
  const bx = b[0] ?? 0;
  const by = b[1] ?? 0;
  const cx = c[0] ?? 0;
  const cy = c[1] ?? 0;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  return [(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d, a[2] ?? 0];
}

/** Where two infinite lines (point + direction) cross, or null when they are parallel. */
export function crossLines(p: readonly number[], u: readonly number[], q: readonly number[], v: readonly number[]): V3 | null {
  const den = (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0);
  if (Math.abs(den) < 1e-12) return null;
  const dx = (q[0] ?? 0) - (p[0] ?? 0);
  const dy = (q[1] ?? 0) - (p[1] ?? 0);
  const t = (dx * (v[1] ?? 0) - dy * (v[0] ?? 0)) / den;
  return [(p[0] ?? 0) + t * (u[0] ?? 0), (p[1] ?? 0) + t * (u[1] ?? 0), p[2] ?? 0];
}

/** The entity a pick named, with its look, for a command that makes a new object from it. */
export function lookOf(e: { readonly layer: string; readonly penByLayer: boolean; readonly pen: string | null; readonly fillByLayer: boolean; readonly fill: string | null; readonly weight: number }): EntLook {
  return {
    layer: e.layer,
    pen: e.penByLayer ? "bylayer" : e.pen,
    fill: e.fillByLayer ? "bylayer" : e.fill,
    weight: e.weight,
  };
}
