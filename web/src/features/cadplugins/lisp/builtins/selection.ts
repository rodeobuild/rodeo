// The selection-set family of AutoLISP built-ins: ssget with its modes and filter lists, and the
// functions that work on a selection set (sslength, ssname, ssadd, ssdel, ssmemb, ssnamex, sssetfirst,
// ssgetfirst).
//
// A selection set is a PickSet of drawing object ids. Positions come from the program in drawing units
// and are converted with toMm. The window, crossing, polygon and fence modes test an object's BOUNDS box
// (the box its outline fits in), not its outline: partly, by bounds. A single point picks the topmost
// object whose box holds it.
//
// Filter lists are matched against the group codes entGroups() gives an object. That function is a
// stand-in for dxf.ts's entToDxf: replace its body with entToDxf once that exists.

import { needDoc, needUi, toMm, type V3 } from "../host.ts";
import type { Interp } from "../eval.ts";
import type { Ent } from "../../guestDoc.ts";
import { prin1 } from "../printer.ts";
import { entToDxf } from "../dxf.ts";
import { boxesCrossPolygon, boxesFenced, boxesInPolygon, boxesInWindow, boxesTouchWindow, type Box } from "@rodeo.build/geom/lispSelect";
import { Cons, Ename, LispError, PickSet, checkArgs, equalVals, fromArray, isNumeric, list, point, toArray, type Val } from "../types.ts";

const EPS = 1e-9;
const MODES =new Set(["", "X", "A", "P", "L", "I", "W", "C", "WP", "CP", "F"]);

/**
 * The group codes filters test, for one object: entToDxf's association list (dxf.ts), the first of each code.
 * One addition: an object drawn ByLayer has no group 62 in AutoCAD's list, and filters see it as 256.
 */
export function entGroups(it: Interp, e: Ent): Map<number, Val> {
  const g = new Map<number, Val>();
  for (let p: Val = entToDxf(it, e); p instanceof Cons; p = p.cdr) {
    const pr = p.car;
    if (pr instanceof Cons && typeof pr.car === "bigint" && !g.has(Number(pr.car))) g.set(Number(pr.car), pr.cdr);
  }
  if (e.penByLayer && !g.has(62)) g.set(62, 256n);
  return g;
}

// ---- filter lists ---------------------------------------------------------------------------------

type Test = { readonly k: "test"; readonly code: number; readonly value: Val; readonly op: string | null };
type Group = { readonly k: "group"; readonly op: "OR" | "AND" | "NOT" | "XOR"; readonly kids: Filter[] };
type Filter = Test | Group;

/** A filter list made into tests and logical groups; (-4 . "<OR") … (-4 . "OR>") and the other groups nest. */
function parseFilter(v: Val): Filter[] {
  const items = toArray(v);
  let pos = 0;
  const seq = (close: string | null): Filter[] => {
    const out: Filter[] = [];
    let op: string | null = null;
    while (pos < items.length) {
      const item = items[pos++];
      if (!(item instanceof Cons) || !isNumeric(item.car)) throw new LispError(`ssget: bad filter item ${prin1(item ?? null)}`);
      const code = Number(item.car);
      if (code === -4 && typeof item.cdr === "string") {
        const word = item.cdr.replace(/\s+/g, "").toUpperCase();
        if (close !== null && word === close) return out;
        const open = /^<(OR|AND|NOT|XOR)$/.exec(word);
        if (open) {
          const name = open[1] as Group["op"];
          out.push({ k: "group", op: name, kids: seq(`${name}>`) });
          continue;
        }
        if (/^(OR|AND|NOT|XOR)>$/.test(word)) throw new LispError(`ssget: bad filter list: ${word} has no opening`);
        op = word;
        continue;
      }
      out.push({ k: "test", code, value: item.cdr, op });
      op = null;
    }
    if (close !== null) throw new LispError(`ssget: bad filter list: no ${close}`);
    return out;
  };
  return seq(null);
}

const regexps = new Map<string, RegExp>();

/** A wildcard pattern (* ? [abc] [!abc]) as a case-insensitive whole-string regular expression. Written here: strings.ts has none. */
function wildcardRegExp(p: string): RegExp {
  const cached = regexps.get(p);
  if (cached) return cached;
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p.charAt(i);
    if (c === "*") re += ".*";
    else if (c === "?") re += ".";
    else if (c === "[" && p.indexOf("]", i + 1) > i + 1) {
      const end = p.indexOf("]", i + 1);
      let body = p.slice(i + 1, end).replace(/[\\[\]]/g, "\\$&");
      if (body.startsWith("!")) body = `^${body.slice(1)}`;
      re += `[${body}]`;
      i = end;
    } else re += c.replace(/[.+^${}()|\\/[\]]/g, "\\$&");
  }
  const made = new RegExp(`^${re}$`, "i");
  regexps.set(p, made);
  return made;
}

/** One pattern: a leading ~ negates it. */
function wildcard(pattern: string, text: string): boolean {
  const neg = pattern.startsWith("~");
  const hit = wildcardRegExp(neg ? pattern.slice(1) : pattern).test(text);
  return hit !== neg;
}

function cmpNum(op: string, a: number, b: number): boolean {
  switch (op) {
    case "<":
      return a < b;
    case ">":
      return a > b;
    case "<=":
      return a <= b;
    case ">=":
      return a >= b;
    case "=":
      return Math.abs(a - b) <= 1e-9;
    case "/=":
    case "!=":
    case "<>":
      return Math.abs(a - b) > 1e-9;
    case "&":
      return (a & b) !== 0;
    case "&=":
      return (a & b) === b;
    default:
      throw new LispError(`ssget: bad filter test "${op}"`);
  }
}

function cmpStr(op: string, a: string, b: string): boolean {
  switch (op) {
    case "<":
      return a < b;
    case ">":
      return a > b;
    case "<=":
      return a <= b;
    case ">=":
      return a >= b;
    case "=":
      return a === b;
    case "/=":
    case "!=":
    case "<>":
      return a !== b;
    default:
      throw new LispError(`ssget: bad filter test "${op}" for text`);
  }
}

/** A plain test: wildcard patterns and comma lists for text, equality for numbers and points. */
function plainHolds(t: Val, have: Val): boolean {
  if (typeof t === "string") {
    if (typeof have === "string") return t.split(",").some((p) => wildcard(p, have));
    return isNumeric(have) && Number(t) === Number(have);
  }
  if (t instanceof Cons) return have instanceof Cons && equalVals(t, have, 1e-9);
  if (isNumeric(t)) return isNumeric(have) && equalVals(t, have);
  return false;
}

/** A relational test: "<" ">" "<=" ">=" "=" "/=" "<>" "*" "&" "&=", or per coordinate for points ("<,<,*"). */
function relHolds(op: string, have: Val, value: Val): boolean {
  if (op === "*") return true;
  if (have instanceof Cons || op.includes(",")) {
    if (!(have instanceof Cons)) return false;
    const hv = point(have);
    const ops = op.includes(",") ? op.split(",") : [op, op, op];
    const want = value instanceof Cons ? toArray(value) : [];
    for (let i = 0; i < ops.length; i++) {
      const oi = (ops[i] ?? "*").trim();
      if (oi === "" || oi === "*") continue;
      const w = want.length ? want[i] : value;
      if (w === undefined || !isNumeric(w)) continue;
      if (!cmpNum(oi, hv[i] ?? 0, Number(w))) return false;
    }
    return true;
  }
  if (isNumeric(have) && isNumeric(value)) return cmpNum(op, Number(have), Number(value));
  if (typeof have === "string" && typeof value === "string") return cmpStr(op, have.toUpperCase(), value.toUpperCase());
  return false;
}

function holds(f: Filter, g: Map<number, Val>): boolean {
  if (f.k === "group") {
    const r = f.kids.map((c) => holds(c, g));
    if (f.op === "OR") return r.some(Boolean);
    if (f.op === "AND") return r.every(Boolean);
    if (f.op === "XOR") return r.filter(Boolean).length === 1;
    return !r.every(Boolean); // NOT: none of the enclosed tests may all hold
  }
  const have = g.get(f.code);
  if (have === undefined) return false;
  return f.op === null ? plainHolds(f.value, have) : relHolds(f.op, have, f.value);
}

/** Whether an object passes a filter list (every top-level test holds). */
function passes(filters: readonly Filter[], g: Map<number, Val>): boolean {
  return filters.every((f) => holds(f, g));
}

function boxOf(e: Ent): Box | null {
  return e.bounds ? [e.bounds[0], e.bounds[1], e.bounds[2], e.bounds[3]] : null;
}

// ---- ssget ----------------------------------------------------------------------------------------

interface SelState {
  /** the set the last ssget made: what "P" gives */
  previous: PickSet | null;
}

const STATE = new WeakMap<Interp, SelState>();

function selState(it: Interp): SelState {
  let s = STATE.get(it);
  if (!s) {
    s = { previous: null };
    STATE.set(it, s);
  }
  return s;
}

/** A mode word (with ":S"-style modifiers): "_W" and "W" are the same, "_:S:E" and "_+.:E:S" are a pick. */
function parseMode(raw: string): { word: string; modifiers: string[] } {
  const parts = raw.trim().toUpperCase().split(":");
  const head = (parts[0] ?? "").replace(/^_/, "").replace(/^\+\./, "");
  if (!MODES.has(head)) throw new LispError(`ssget: invalid selection mode "${raw}"`);
  return { word: head, modifiers: parts.slice(1).filter((m) => m !== "") };
}

/** The points of a point list (for WP, CP and F), in millimetres. */
function pointsOf(it: Interp, v: Val | undefined): V3[] {
  if (v === undefined) throw new LispError("too few arguments");
  return toArray(v).map((p) => toMm(it, point(p)));
}

export function install(it: Interp): void {
  it.def("SSGET", async (a, me) => {
    const st = selState(me);
    let i = 0;
    let word = "";
    let modifiers: string[] = [];
    let at: V3 | null = null;
    if (typeof a[0] === "string") {
      const m = parseMode(a[0]);
      word = m.word;
      modifiers = m.modifiers;
      i = 1;
    } else if (a[0] instanceof Cons && isNumeric(a[0].car)) {
      word = "PT";
      at = toMm(me, point(a[0]));
      i = 1;
    } else if (a[0] === null) i = 1;

    let box: Box | null = null;
    let poly: V3[] = [];
    if (word === "W" || word === "C") {
      const p1 = a[i];
      const p2 = a[i + 1];
      if (p1 === undefined || p2 === undefined) throw new LispError("too few arguments");
      const u = toMm(me, point(p1));
      const v = toMm(me, point(p2));
      box = [Math.min(u[0], v[0]), Math.min(u[1], v[1]), Math.max(u[0], v[0]), Math.max(u[1], v[1])];
      i += 2;
    } else if (word === "WP" || word === "CP" || word === "F") {
      poly = pointsOf(me, a[i]);
      i += 1;
      if (poly.length < (word === "F" ? 2 : 3)) throw new LispError("ssget: bad point list");
    }

    const rest = a.slice(i);
    if (rest.length > 1) throw new LispError("too many arguments");
    const filters = rest.length === 0 || rest[0] === null || rest[0] === undefined ? null : parseFilter(rest[0]);
    const doc = needDoc(me);
    const ok = (e: Ent): boolean => filters === null || passes(filters, entGroups(me, e));
    const fromIds = (ids: readonly string[]): Ent[] => ids.map((id) => doc.get(id)).filter((e): e is Ent => e !== null && ok(e));

    let found: Ent[];
    if (word === "") {
      const ui = needUi(me, "ssget");
      const single = modifiers.includes("S");
      const got = await ui.entities({
        prompt: "\nSelect objects: ",
        single,
        accept: (id) => {
          const e = doc.get(id);
          return e !== null && ok(e);
        },
      });
      if (got.kind === "cancel") throw new LispError("Function cancelled");
      if (got.kind !== "value") return null;
      found = fromIds(got.value);
      if (single) found = found.slice(0, 1);
    } else if (word === "X" || word === "A") {
      found = doc.all("*", true).filter(ok);
    } else if (word === "L") {
      const all = doc.all(doc.activeSpace(), true);
      const last = all[all.length - 1];
      found = last && ok(last) ? [last] : [];
    } else if (word === "I") {
      found = fromIds(doc.selection());
    } else if (word === "P") {
      if (st.previous === null) return null;
      found = fromIds(st.previous.ids);
    } else {
      const all = doc.all(doc.activeSpace(), true);
      // the box modes: one call over every object's box (lispSelect), then the filter for the hits
      const pick = (flags: boolean[]): Ent[] => all.filter((e, i) => flags[i] === true && ok(e));
      const boxes = all.map(boxOf);
      const polyXY = poly.map((q): [number, number] => [q[0], q[1]]);
      if (word === "W" && box) found = pick(boxesInWindow(boxes, box));
      else if (word === "C" && box) found = pick(boxesTouchWindow(boxes, box));
      else if (word === "WP") found = pick(boxesInPolygon(boxes, polyXY));
      else if (word === "CP") found = pick(boxesCrossPolygon(boxes, polyXY));
      else if (word === "F") found = pick(boxesFenced(boxes, polyXY));
      else if (word === "PT" && at) {
        const x = at[0];
        const y = at[1];
        const hit = [...all].reverse().find((e) => {
          const b = boxOf(e);
          return b !== null && x >= b[0] - EPS && x <= b[2] + EPS && y >= b[1] - EPS && y <= b[3] + EPS && ok(e);
        });
        found = hit ? [hit] : [];
      } else found = [];
    }

    if (found.length === 0) return null;
    const set = new PickSet(found.map((e) => e.id));
    st.previous = set;
    return set;
  });

  it.def("SSLENGTH", (a) => {
    checkArgs(a, 1);
    return BigInt(setOf(a[0]).ids.length);
  });

  it.def("SSNAME", (a) => {
    checkArgs(a, 2);
    const set = setOf(a[0]);
    const raw = a[1];
    if (!isNumeric(raw)) throw new LispError(`bad argument type: numberp: ${prin1(raw ?? null)}`);
    const n = Math.trunc(Number(raw));
    if (n < 0 || n >= set.ids.length) return null;
    return new Ename(set.ids[n] as string);
  });

  it.def("SSADD", (a) => {
    checkArgs(a, 0, 2);
    if (a.length === 0) return new PickSet([]);
    const e = enameOf(a[0]);
    if (a.length === 1) return new PickSet([e.id]);
    const set = setOf(a[1]);
    if (!set.ids.includes(e.id)) set.ids.push(e.id);
    return set;
  });

  it.def("SSDEL", (a) => {
    checkArgs(a, 2);
    const e = enameOf(a[0]);
    const set = setOf(a[1]);
    const at = set.ids.indexOf(e.id);
    if (at < 0) return null;
    set.ids.splice(at, 1);
    return set;
  });

  it.def("SSMEMB", (a) => {
    checkArgs(a, 2);
    const e = enameOf(a[0]);
    return setOf(a[1]).ids.includes(e.id) ? e : null;
  });

  it.def("SSNAMEX", (a) => {
    checkArgs(a, 1);
    return fromArray(setOf(a[0]).ids.map((id) => list(0n, new Ename(id), 0n)));
  });

  it.def("SSSETFIRST", (a, me) => {
    checkArgs(a, 2);
    const doc = needDoc(me);
    doc.select(a[1] === null ? [] : setOf(a[1]).ids);
    return a[1] ?? null;
  });

  it.def("SSGETFIRST", (a, me) => {
    checkArgs(a, 0);
    const sel = needDoc(me).selection();
    return fromArray([null, sel.length ? new PickSet(sel) : null]);
  });
}

function setOf(v: Val | undefined): PickSet {
  if (v instanceof PickSet) return v;
  throw new LispError(`bad argument type: pickset: ${prin1(v ?? null)}`);
}

function enameOf(v: Val | undefined): Ename {
  if (v instanceof Ename) return v;
  throw new LispError(`bad argument type: enamep: ${prin1(v ?? null)}`);
}
