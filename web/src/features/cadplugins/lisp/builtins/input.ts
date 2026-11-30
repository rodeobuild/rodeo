// The input family of AutoLISP built-ins: the prompts that ask the user for a point, a number, text, a
// keyword or an object; the initget settings they read; and the dialogs and small helpers beside them.
// Everything the user is asked goes through LispUi (host.ts). Points the user gives are millimetres and
// are converted to drawing units here; points typed as text are already in drawing units.

import type { Interp } from "../eval.ts";
import { fromMm, needUi, sysvar, toMm, type V3 } from "../host.ts";
import { prin1, princ } from "../printer.ts";
import { Cons, Ename, LispError, checkArgs, fromArray, int, isTrue, num, point, pointVal, str, toArray, type Val } from "../types.ts";

type P3 = [number, number, number];

const CANCELLED = "Function cancelled";
/** AutoCAD gives up after this many bad answers to one prompt. */
const MAX_BAD = 20;
const TAU = 2 * Math.PI;

const NUM = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?";
const NUMBER_RE = new RegExp(`^${NUM}$`);
const INT_RE = /^[+-]?\d+$/;
const RECT_RE = new RegExp(`^(${NUM})\\s*,\\s*(${NUM})(?:\\s*,\\s*(${NUM}))?$`);
const POLAR_RE = new RegExp(`^(${NUM})\\s*<\\s*(${NUM})$`);

/** One word initget offered. */
interface Keyword {
  /** the word handed to the user interface to offer (for a localised pair, the local word) */
  readonly offered: string;
  /** lower-case spellings that match what is typed: the full word and its capitals */
  readonly typed: readonly string[];
  /** what the function returns for it */
  readonly returns: string;
}

interface InitState {
  readonly bits: number;
  readonly words: readonly Keyword[];
}

/** What a prompt gave back, in AutoLISP terms (points in drawing units). */
type Got =
  | { readonly k: "nil" }
  | { readonly k: "point"; readonly p: P3 }
  | { readonly k: "entity"; readonly id: string; readonly p: P3 }
  | { readonly k: "number"; readonly v: number }
  | { readonly k: "int"; readonly v: bigint }
  | { readonly k: "keyword"; readonly word: string }
  | { readonly k: "text"; readonly text: string };

/** A bad answer: the complaint is printed and the question asked again. */
interface Complaint {
  readonly complain: string;
}

type Step = Got | Complaint;

interface Pair {
  readonly from: P3;
  readonly to: P3;
}

const NONE: InitState = { bits: 0, words: [] };

/** initget applies to the next get* or entsel call only, so it waits here until that call takes it. */
const pending = new WeakMap<Interp, InitState>();
/** getcfg and setcfg keep their values here, for the interpreter's life. */
const configs = new WeakMap<Interp, Map<string, string>>();

function takeInit(it: Interp): InitState {
  const s = pending.get(it) ?? NONE;
  pending.delete(it);
  return s;
}

function spellings(word: string): string[] {
  const capitals = word.replace(/[^A-Z]/g, "").toLowerCase();
  return [word.toLowerCase(), capitals].filter((s) => s !== "");
}

/**
 * initget's keyword string. Words are separated by spaces. A word's capitals are its abbreviation. "LONG,ABBR"
 * is a long word with its own abbreviation. "Local1 Local2 _Global1 Global2" offers the local words and returns
 * the global word at the same place for each.
 */
export function parseKeywords(text: string): Keyword[] {
  const tokens = text.split(/\s+/).filter((t) => t !== "");
  const under = tokens.findIndex((t) => t.startsWith("_"));
  if (under > 0) {
    const locals = tokens.slice(0, under);
    const globals = tokens.slice(under).map((t, i) => (i === 0 ? t.slice(1) : t));
    return locals.flatMap((local, i) => {
      const returns = globals[i];
      return returns === undefined ? [] : [{ offered: local, typed: spellings(local), returns }];
    });
  }
  return tokens.map((raw) => {
    const t = raw.replace(/^_/, "");
    const comma = t.indexOf(",");
    if (comma > 0) {
      const long = t.slice(0, comma);
      const abbr = t.slice(comma + 1).toLowerCase();
      return { offered: long, typed: [long.toLowerCase(), abbr].filter((s) => s !== ""), returns: long };
    }
    return { offered: t, typed: spellings(t), returns: t };
  });
}

function uiWords(init: InitState): string[] {
  return init.words.map((w) => w.offered);
}

function matchWord(words: readonly Keyword[], typed: string): Keyword | undefined {
  const key = typed.trim().toLowerCase();
  if (key === "") return undefined;
  return words.find((w) => w.typed.includes(key));
}

/** The word the user interface gave back, as the program should see it. */
function keywordFromUi(init: InitState, word: string): string {
  return init.words.find((w) => w.offered === word)?.returns ?? word;
}

function gotVal(g: Got): Val {
  switch (g.k) {
    case "nil":
      return null;
    case "point":
      return pointVal(g.p);
    case "entity":
      return fromArray([new Ename(g.id), pointVal(g.p)]);
    case "number":
      return g.v;
    case "int":
      return BigInt.asIntN(32, g.v);
    case "keyword":
      return g.word;
    case "text":
      return g.text;
  }
}

/** Asks again after each bad answer, up to MAX_BAD times, then raises "Function cancelled". */
async function until(it: Interp, once: () => Promise<Step>): Promise<Got> {
  for (let bad = 0; ; ) {
    const s = await once();
    if (!("complain" in s)) return s;
    it.write(s.complain);
    if (++bad >= MAX_BAD) throw new LispError(CANCELLED);
  }
}

function numericComplaint(init: InitState, v: number): string | null {
  if (init.bits & 2 && v === 0) return "\nValue must be nonzero.";
  if (init.bits & 4 && v < 0) return "\nValue must be positive.";
  return null;
}

function numberStep(init: InitState, v: number): Step {
  const c = numericComplaint(init, v);
  return c === null ? { k: "number", v } : { complain: c };
}

function parseNumber(s: string): number | null {
  const t = s.trim();
  return NUMBER_RE.test(t) ? Number(t) : null;
}

function realSysvar(it: Interp, name: string, fallback: number): number {
  const v = sysvar(it, name, fallback);
  return typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : fallback;
}

function lastPoint(it: Interp): P3 {
  const v = sysvar(it, "LASTPOINT", null);
  if (v instanceof Cons) {
    try {
      return point(v);
    } catch {
      return [0, 0, 0];
    }
  }
  return [0, 0, 0];
}

function setLastPoint(it: Interp, p: P3): void {
  it.host.sysvars?.get("LASTPOINT")?.set?.(it, pointVal(p));
}

/**
 * A typed point: "x,y" or "x,y,z" (absolute), "@dx,dy" (from the base point, or from LASTPOINT when there is no
 * base point), "d<a" (absolute polar, a in degrees) and "@d<a" (relative polar). Coordinates are drawing units.
 */
function parsePointText(it: Interp, text: string, base: P3 | null): { p: P3; typedZ: boolean } | null {
  const s = text.trim();
  const rel = s.startsWith("@");
  const body = rel ? s.slice(1).trim() : s;
  const o: P3 = rel ? (base ?? lastPoint(it)) : [0, 0, 0];
  const r = RECT_RE.exec(body);
  if (r) {
    const x = Number(r[1]);
    const y = Number(r[2]);
    const hasZ = r[3] !== undefined;
    const z = hasZ ? Number(r[3]) : 0;
    if (!rel) return { p: [x, y, z], typedZ: hasZ };
    return { p: [o[0] + x, o[1] + y, hasZ ? o[2] + z : o[2]], typedZ: hasZ };
  }
  const q = POLAR_RE.exec(body);
  if (q) {
    const d = Number(q[1]);
    const a = (Number(q[2]) * Math.PI) / 180;
    return { p: [o[0] + d * Math.cos(a), o[1] + d * Math.sin(a), o[2]], typedZ: false };
  }
  return null;
}

interface PointAsk {
  readonly fn: string;
  readonly prompt: string;
  readonly init: InitState;
  /** the base point (drawing units): the rubber band starts here and "@" is relative to it */
  readonly base?: P3 | undefined;
  readonly band?: "line" | "box" | undefined;
  /** a typed number is given back as a number (getdist, getangle, getorient) */
  readonly numbers: boolean;
  readonly invalid: string;
}

function readPointText(it: Interp, o: PointAsk, typed: string): Step {
  const kw = matchWord(o.init.words, typed);
  if (kw) return { k: "keyword", word: kw.returns };
  if (o.numbers) {
    const n = parseNumber(typed);
    if (n !== null) return { k: "number", v: n };
  }
  const p = parsePointText(it, typed, o.base ?? null);
  if (p && !(o.init.bits & 64 && p.typedZ)) return { k: "point", p: p.p };
  if (o.init.bits & 128) return { k: "text", text: typed };
  return { complain: o.invalid };
}

/** One question for a point. Points the user picks come in millimetres; typed text is read as drawing units. */
async function askPointOnce(it: Interp, o: PointAsk): Promise<Step> {
  const ans = await needUi(it, o.fn).point({
    prompt: o.prompt,
    keywords: uiWords(o.init),
    arbitrary: true,
    ...(o.base ? { from: toMm(it, o.base) } : {}),
    ...(o.base && o.band ? { band: o.band } : {}),
  });
  switch (ans.kind) {
    case "cancel":
      throw new LispError(CANCELLED);
    case "enter":
      return o.init.bits & 1 ? { complain: o.invalid } : { k: "nil" };
    case "keyword":
      return { k: "keyword", word: keywordFromUi(o.init, ans.word) };
    case "value":
      return { k: "point", p: fromMm(it, ans.value) };
    case "text":
      return readPointText(it, o, ans.text);
  }
}

/** Two points for getdist, getangle and getorient: from the base point to one point, or two points typed in turn. */
async function askPair(it: Interp, fn: string, init: InitState, prompt: string, base: P3 | undefined, numbers: boolean): Promise<Pair | Step> {
  const first = await askPointOnce(it, { fn, prompt, init, base, band: "line", numbers, invalid: "\nInvalid point." });
  if ("complain" in first || first.k !== "point") return first;
  setLastPoint(it, first.p);
  if (base) return { from: base, to: first.p };
  const second = await askPointOnce(it, { fn, prompt: "\nSecond point: ", init, base: first.p, band: "line", numbers: false, invalid: "\nInvalid point." });
  if ("complain" in second || second.k !== "point") return second;
  setLastPoint(it, second.p);
  return { from: first.p, to: second.p };
}

function dist3(a: P3, b: P3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

function normalizeAngle(x: number): number {
  return ((x % TAU) + TAU) % TAU;
}

function angBase(it: Interp): number {
  return realSysvar(it, "ANGBASE", 0);
}

/** The optional base point and the prompt, in either order AutoLISP allows: (base prompt), (prompt) or (nil prompt). */
function baseAndPrompt(a: readonly Val[]): { base: P3 | undefined; prompt: string } {
  let rest: readonly Val[] = a;
  let base: P3 | undefined;
  if (rest.length > 0 && typeof rest[0] !== "string") {
    if (rest[0] !== null) base = point(rest[0]);
    rest = rest.slice(1);
  }
  return { base, prompt: promptOf(rest) };
}

function promptOf(a: readonly Val[]): string {
  return a.length > 0 && a[0] !== null ? str(a[0], "prompt") : "";
}

async function pointCommand(it: Interp, a: Val[], fn: string, band: "line" | "box"): Promise<Val> {
  checkArgs(a, 0, 2);
  const init = takeInit(it);
  const { base, prompt } = baseAndPrompt(a);
  const g = await until(it, () => askPointOnce(it, { fn, prompt, init, base, band, numbers: false, invalid: "\nInvalid point." }));
  if (g.k === "point") setLastPoint(it, g.p);
  return gotVal(g);
}

async function angleCommand(it: Interp, a: Val[], fn: string, relative: boolean): Promise<Val> {
  checkArgs(a, 0, 2);
  const init = takeInit(it);
  const { base, prompt } = baseAndPrompt(a);
  const g = await until(it, async () => {
    const r = await askPair(it, fn, init, prompt, base, true);
    if ("from" in r) {
      const raw = Math.atan2(r.to[1] - r.from[1], r.to[0] - r.from[0]);
      return numberStep(init, normalizeAngle(relative ? raw - angBase(it) : raw));
    }
    if ("complain" in r || r.k !== "number") return r;
    // a typed angle is in degrees (AUNITS 0), measured as the user sees it
    return numberStep(init, (r.v * Math.PI) / 180);
  });
  return gotVal(g);
}

/** Reads a line of text for getint, getreal and getkword: the keyword, or the text as typed. */
async function readText(it: Interp, fn: string, init: InitState, prompt: string, spaces: boolean, invalid: string): Promise<Step> {
  const ans = await needUi(it, fn).text({ prompt, keywords: uiWords(init), spaces });
  switch (ans.kind) {
    case "cancel":
      throw new LispError(CANCELLED);
    case "enter":
      return init.bits & 1 ? { complain: invalid } : { k: "nil" };
    case "keyword":
      return { k: "keyword", word: keywordFromUi(init, ans.word) };
    case "value":
      return textStep(init, ans.value);
    case "text":
      return textStep(init, ans.text);
  }
}

function textStep(init: InitState, typed: string): Step {
  const kw = matchWord(init.words, typed);
  return kw ? { k: "keyword", word: kw.returns } : { k: "text", text: typed };
}

/** The axes of an object coordinate system with normal n, by AutoCAD's arbitrary axis algorithm. */
function ocsAxes(n: V3): [V3, V3, V3] {
  const len = Math.hypot(n[0], n[1], n[2]);
  const nn: V3 = [n[0] / len, n[1] / len, n[2] / len];
  const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const small = Math.abs(nn[0]) < 1 / 64 && Math.abs(nn[1]) < 1 / 64;
  const ax0 = cross(small ? [0, 1, 0] : [0, 0, 1], nn);
  const al = Math.hypot(ax0[0], ax0[1], ax0[2]);
  const ax: V3 = [ax0[0] / al, ax0[1] / al, ax0[2] / al];
  return [ax, cross(nn, ax), nn];
}

function ocsToWorld(p: V3, n: V3): V3 {
  const [ax, ay, nn] = ocsAxes(n);
  const at = (i: number): number => ax[i] * p[0] + ay[i] * p[1] + nn[i] * p[2];
  return [at(0), at(1), at(2)];
}

function worldToOcs(p: V3, n: V3): V3 {
  const [ax, ay, nn] = ocsAxes(n);
  return [p[0] * ax[0] + p[1] * ax[1] + p[2] * ax[2], p[0] * ay[0] + p[1] * ay[1] + p[2] * ay[2], p[0] * nn[0] + p[1] * nn[1] + p[2] * nn[2]];
}

export function install(it: Interp): void {
  it.def("INITGET", (a, me) => {
    checkArgs(a, 0, 2);
    // (initget bits), (initget "words") and (initget bits "words") are all written
    const only = a.length === 1 && typeof a[0] === "string";
    const bits = !only && a.length > 0 && a[0] !== null ? Number(int(a[0], "initget")) : 0;
    const text = only ? a[0] : a.length > 1 ? a[1] : null;
    const words = text !== null && text !== undefined ? parseKeywords(str(text, "initget")) : [];
    pending.set(me, { bits, words });
    return null;
  });

  it.def("GETPOINT", (a, me) => pointCommand(me, a, "getpoint", "line"));
  it.def("GETCORNER", (a, me) => pointCommand(me, a, "getcorner", "box"));

  it.def("GETDIST", async (a, me) => {
    checkArgs(a, 0, 2);
    const init = takeInit(me);
    const { base, prompt } = baseAndPrompt(a);
    const g = await until(me, async () => {
      const r = await askPair(me, "getdist", init, prompt, base, true);
      if ("from" in r) return numberStep(init, dist3(r.from, r.to));
      if ("complain" in r || r.k !== "number") return r;
      return numberStep(init, r.v);
    });
    return gotVal(g);
  });

  it.def("GETANGLE", (a, me) => angleCommand(me, a, "getangle", true));
  it.def("GETORIENT", (a, me) => angleCommand(me, a, "getorient", false));

  it.def("GETINT", async (a, me) => {
    checkArgs(a, 0, 1);
    const init = takeInit(me);
    const prompt = promptOf(a);
    const invalid = "\nRequires an integer value.";
    const g = await until(me, async () => {
      const r = await readText(me, "getint", init, prompt, false, invalid);
      if ("complain" in r || r.k !== "text") return r;
      const t = r.text.trim();
      if (INT_RE.test(t)) {
        const v = BigInt(t);
        const c = numericComplaint(init, Number(v));
        return c === null ? { k: "int", v } : { complain: c };
      }
      return init.bits & 128 ? r : { complain: invalid };
    });
    return gotVal(g);
  });

  it.def("GETREAL", async (a, me) => {
    checkArgs(a, 0, 1);
    const init = takeInit(me);
    const prompt = promptOf(a);
    const invalid = "\nRequires numeric value.";
    const g = await until(me, async () => {
      const r = await readText(me, "getreal", init, prompt, false, invalid);
      if ("complain" in r || r.k !== "text") return r;
      const n = parseNumber(r.text);
      if (n !== null) return numberStep(init, n);
      return init.bits & 128 ? r : { complain: invalid };
    });
    return gotVal(g);
  });

  it.def("GETSTRING", async (a, me) => {
    checkArgs(a, 0, 2);
    takeInit(me);
    let rest: readonly Val[] = a;
    let spaces = false;
    if (rest.length > 0 && typeof rest[0] !== "string") {
      spaces = isTrue(rest[0]);
      rest = rest.slice(1);
    }
    const prompt = promptOf(rest);
    // getstring takes no keywords; an empty answer is "", not nil
    const ans = await needUi(me, "getstring").text({ prompt, keywords: [], spaces });
    const firstWord = (s: string): string => s.replace(/^ +/, "").split(" ")[0] ?? "";
    switch (ans.kind) {
      case "cancel":
        throw new LispError(CANCELLED);
      case "enter":
        return "";
      case "keyword":
        return ans.word;
      case "value":
        return spaces ? ans.value : firstWord(ans.value);
      case "text":
        return spaces ? ans.text : firstWord(ans.text);
    }
  });

  it.def("GETKWORD", async (a, me) => {
    checkArgs(a, 0, 1);
    const init = takeInit(me);
    const prompt = promptOf(a);
    const invalid = "\nInvalid option keyword.";
    const g = await until(me, async () => {
      const r = await readText(me, "getkword", init, prompt, false, invalid);
      if ("complain" in r || r.k !== "text") return r;
      return init.bits & 128 ? r : { complain: invalid };
    });
    return gotVal(g);
  });

  it.def("ENTSEL", (a, me) => entityCommand(me, a, "entsel"));
  it.def("NENTSEL", (a, me) => entityCommand(me, a, "nentsel"));
  it.def("NENTSELP", (a, me) => entityCommand(me, a, "nentselp"));

  it.def("ALERT", async (a, me) => {
    checkArgs(a, 1);
    await needUi(me, "alert").alert(str(a[0], "alert"));
    return null;
  });

  it.def("GETFILED", async (a, me) => {
    checkArgs(a, 4);
    const ui = needUi(me, "getfiled");
    const title = str(a[0], "getfiled");
    const initial = a[1] === null ? "" : str(a[1], "getfiled");
    const ext = a[2] === null ? "" : str(a[2], "getfiled");
    const flags = Number(int(a[3], "getfiled"));
    const name = await ui.file({ title, initial, ext, save: (flags & 1) !== 0 });
    return name ?? null;
  });

  it.def("ACAD_COLORDLG", async (a, me) => {
    checkArgs(a, 1, 2);
    const picked = await needUi(me, "acad_colordlg").color({ initial: num(a[0]), trueColor: false });
    return picked === null ? null : BigInt(Math.trunc(picked));
  });

  it.def("ACAD_TRUECOLORDLG", async (a, me) => {
    checkArgs(a, 1);
    const picked = await needUi(me, "acad_truecolordlg").color({ initial: num(a[0]), trueColor: true });
    return picked === null ? null : BigInt(Math.trunc(picked));
  });

  it.def("ACAD_HELPDLG", () => null);
  it.def("HELP", () => null);

  it.def("MENUCMD", (a, me) => {
    checkArgs(a, 1);
    const s = str(a[0], "menucmd");
    if (!s.startsWith("M=")) return null;
    // Only $(getvar,NAME) is worked out; other DIESEL codes give "".
    return s.slice(2).replace(/\$\(([^)]*)\)/g, (_m, body: string) => {
      const [fn = "", ...rest] = body.split(",");
      if (fn.trim().toLowerCase() !== "getvar") return "";
      const v = sysvar(me, rest.join(",").trim().toUpperCase(), null);
      return v === null ? "" : princ(v);
    });
  });

  it.def("OSNAP", (a) => {
    checkArgs(a, 2);
    str(a[1], "osnap");
    return a[0] === null ? null : pointVal(point(a[0]));
  });

  it.def("TRANS", (a) => {
    checkArgs(a, 3, 4);
    // Rodeo has the world coordinate system only: 0 (WCS), 1 (UCS) and 2 (DCS) are all the world, an entity's
    // coordinate system is the world too, and a vector is an object coordinate system given by its normal.
    const system = (code: Val | undefined): V3 | null => {
      if (code instanceof Ename || code === 0n || code === 1n || code === 2n || code === 3n) return null;
      if (code instanceof Cons) {
        const n = point(code);
        if (n.every((c) => Number.isFinite(c)) && Math.hypot(...n) > 0) return n;
      }
      throw new LispError(`bad coordinate system: ${prin1(code ?? null)}`);
    };
    const from = system(a[1]);
    const to = system(a[2]);
    if (a[0] === null) return null;
    const p = point(a[0]);
    const world = from === null ? p : ocsToWorld(p, from);
    const out = to === null ? world : worldToOcs(world, to);
    return pointVal([out[0], out[1], out[2]]);
  });

  it.def("TEXTBOX", (a) => {
    checkArgs(a, 1);
    let text = "";
    let height: number | null = null;
    for (const item of toArray(a[0])) {
      if (!(item instanceof Cons) || typeof item.car !== "bigint") continue;
      if (item.car === 1n && typeof item.cdr === "string") text = item.cdr;
      if (item.car === 40n && (typeof item.cdr === "number" || typeof item.cdr === "bigint")) height = Number(item.cdr);
    }
    const h = height ?? 2.5;
    return fromArray([pointVal([0, 0, 0]), pointVal([0.6 * h * text.length, h, 0])]);
  });

  it.def("GETCFG", (a, me) => {
    checkArgs(a, 1);
    return configMap(me).get(str(a[0], "getcfg")) ?? null;
  });
  it.def("SETCFG", (a, me) => {
    checkArgs(a, 2);
    const key = str(a[0], "setcfg");
    if (a[1] === null) configMap(me).delete(key);
    else configMap(me).set(key, str(a[1], "setcfg"));
    return a[1];
  });
}

function configMap(it: Interp): Map<string, string> {
  let m = configs.get(it);
  if (!m) {
    m = new Map();
    configs.set(it, m);
  }
  return m;
}

/** entsel, nentsel and nentselp: one object clicked, and where. */
async function entityCommand(it: Interp, a: Val[], fn: string): Promise<Val> {
  const init = takeInit(it);
  const prompt = a.length > 0 && typeof a[0] === "string" ? a[0] : "";
  const g = await until(it, async (): Promise<Step> => {
    const ans = await needUi(it, fn).entity({ prompt, keywords: uiWords(init) });
    switch (ans.kind) {
      case "cancel":
        throw new LispError(CANCELLED);
      case "enter":
        return init.bits & 1 ? { complain: "\nInvalid selection." } : { k: "nil" };
      case "keyword":
        return { k: "keyword", word: keywordFromUi(init, ans.word) };
      case "value":
        return { k: "entity", id: ans.value.id, p: fromMm(it, ans.value.at) };
      case "text": {
        // typed text that is not a keyword is a miss: nil
        const kw = matchWord(init.words, ans.text);
        return kw ? { k: "keyword", word: kw.returns } : { k: "nil" };
      }
    }
  });
  return gotVal(g);
}
