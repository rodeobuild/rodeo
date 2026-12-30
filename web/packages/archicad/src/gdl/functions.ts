// GDL's built-in functions (ABS, STR, REQUEST, IND…). Each takes the interpreter's Runtime and its
// argument expressions rather than values, because some of them fill out-arguments (REQUEST, SPLIT)
// and some read a bare word as a keyword (IND(MATERIAL, "x")). Angles are degrees, as in GDL.

import type { Expr } from "./ast.ts";
import { isArray, isDict, num, str, textBlockSizes, type GdlArray, type Runtime, type Value } from "./runtime.ts";

/**
 * The host's answer to REQUEST(name, arg, …), or null to fall back to the built-in table. `outs` fills
 * the out-arguments in order (an undefined value leaves that one as it is); `input(i)` reads the i-th
 * argument after `arg`, for a request that takes more than one input (Profile_component_info's
 * component and field name).
 */
export type RequestHost = (name: string, arg: Value, outs: (values: readonly (Value | undefined)[]) => void, input: (i: number) => Value) => number | null;

/** What a function needs beyond the Runtime: the part's globals and the host's REQUEST answers. */
export interface FnEnv {
  readonly globals: ReadonlyMap<string, Value>;
  readonly request?: RequestHost;
  /** a library part's parameters with their defaults, for LIBRARYGLOBAL */
  readonly params?: (part: string) => readonly { readonly name: string; readonly value: Value }[] | null;
}

export type Fn = (rt: Runtime, args: readonly Expr[], env: FnEnv) => Value;

/** GDL's truth: a number is true unless 0, a string unless empty; arrays and dictionaries are true. */
export function truthy(v: Value): boolean {
  if (typeof v === "number") return v !== 0 && !Number.isNaN(v);
  if (typeof v === "string") return v !== "";
  return true;
}

/**
 * The deepest nesting copyValue copies. A value nested deeper is refused (the copy throws, and the
 * interpreter counts it as an error) rather than recursed into until the stack runs out, which came
 * at a depth that depended on the engine. No script nests anywhere near this far. The bound is well
 * under what the module's output decoder (format's wasm.ts, which recurses once per level) can take:
 * a value 999 levels deep overflowed the JavaScript stack there.
 */
export const MAX_VALUE_DEPTH = 100;

/** A copy of a value for assignment: arrays and dictionaries are copied member by member, so a copy never shares storage. */
export function copyValue(v: Value, depth = 0): Value {
  if (typeof v !== "object") return v;
  if (depth >= MAX_VALUE_DEPTH) throw new RangeError("a value nested past the module's limit");
  if (v.kind === "array") return { kind: "array", rows: v.rows, cols: v.cols, data: v.data.map((x) => copyValue(x, depth + 1)), dynamic: v.dynamic };
  return { kind: "dict", map: new Map([...v.map].map(([k, x]) => [k, copyValue(x, depth + 1)])) };
}

/** A numeric result, with NaN and infinities (a root of a negative, a tangent of a right angle) given as 0. */
const finite = (x: number): number => (Number.isFinite(x) ? x : 0);

const D = Math.PI / 180;

/** Stores a value into an out-argument when the argument is a variable, an element or a member; other expressions are left alone. */
function store(rt: Runtime, e: Expr | undefined, v: Value): void {
  if (e && e.k === "ref") rt.assign(e.ref, v);
}

const argNum = (rt: Runtime, args: readonly Expr[], i: number, dflt = 0): number => (i < args.length ? rt.number(args[i]) : dflt);
const argStr = (rt: Runtime, args: readonly Expr[], i: number, dflt = ""): string => (i < args.length ? rt.string(args[i]) : dflt);

/** The widest a formatted number is padded to: a width past it (STR(x, 1e9)) pads to this, not to the allocation it asks for. */
const MAX_FORMAT_WIDTH = 65536;

/** A number with its width (padded on the left) and fraction digits. */
function formatNumber(x: number, width: number | null, precision: number | null, zeroPad: boolean): string {
  let s: string;
  if (precision === null) s = str(x);
  else s = x.toFixed(Math.min(20, Math.max(0, Math.round(precision))));
  if (width !== null && s.length < width) s = s.padStart(Math.min(MAX_FORMAT_WIDTH, Math.round(width)), zeroPad ? "0" : " ");
  return s;
}

/** The requests the host need not answer: sensible defaults for an ArchiCAD session with nothing selected. */
const BUILTIN_REQUESTS: Record<string, { value: Value; outs: Value[] }> = {
  NAME_OF_PROGRAM: { value: 1, outs: ["ArchiCAD"] },
  PROGRAM_VERSION: { value: 2700, outs: [] },
  ARCHICAD_VERSION: { value: 2700, outs: [] },
  NAME_OF_LISTED: { value: 1, outs: [""] },
  STORY: { value: 0, outs: [] },
  HOME_STORY: { value: 0, outs: [] },
  WINDOW_DOOR_SHOW_DIM: { value: 0, outs: [] },
  CONSTR_FILLS_DISPLAY: { value: 6, outs: [] },
  VIEW_ROTANGLE: { value: 0, outs: [] },
  HEIGHT_OF_STYLE: { value: 0.1, outs: [] },
  NAME_OF_MATERIAL: { value: 1, outs: [""] },
  NAME_OF_FILL: { value: 1, outs: [""] },
  LINETYPE_NAME: { value: 1, outs: [""] },
  PEN_OF_RGB: { value: 1, outs: [] },
  RGB_OF_MATERIAL: { value: 1, outs: [0, 0, 0] },
  ASSOCLP_PARVALUE: { value: 0, outs: [] },
  ASSOCLP_NAME: { value: 1, outs: [""] },
  ZONE_RELATIONS: { value: 0, outs: [] },
  MATCHING_PROPERTIES: { value: 0, outs: [] },
  NAME_OF_PLAN: { value: 1, outs: [""] },
  NAME_OF_MAIN: { value: 1, outs: [""] },
  MODEL_VIEW_OPTION: { value: 0, outs: [] },
  // the project's unit formats, as STR takes them: metric, two decimals (zone stamps write areas with them)
  AREA_DIMENSION: { value: 1, outs: ["%.2sqm"] },
  CALC_AREA_UNIT: { value: 1, outs: ["%.2sqm"] },
  CALC_LENGTH_UNIT: { value: 1, outs: ["%.2m"] },
  CALC_VOLUME_UNIT: { value: 1, outs: ["%.2cum"] },
  LINEAR_DIMENSION: { value: 1, outs: ["%.2m"] },
  LEVEL_DIMENSION: { value: 1, outs: ["%.2m"] },
};

/** REQUEST(name, arg, outs…): the host answers first; then the built-in table; anything else is 0 with a warning. */
function request(rt: Runtime, args: readonly Expr[], env: FnEnv): Value {
  const name = argStr(rt, args, 0);
  // The second argument is the input, and the rest are the out-arguments. A lone second argument that
  // is a variable is taken as an out-argument, as in REQUEST("Name_of_program", n).
  const lone = args.length === 2 && args[1].k === "ref";
  const arg: Value = args.length >= 2 && !lone ? rt.value(args[1]) : 0;
  const outExprs = lone ? [args[1]] : args.slice(2);
  const outs = (values: readonly (Value | undefined)[]): void => {
    outExprs.forEach((e, i) => {
      const v = i < values.length ? values[i] : undefined;
      if (v !== undefined) store(rt, e, v);
    });
  };
  const input = (i: number): Value => (i < outExprs.length ? rt.value(outExprs[i]) : 0);
  // TEXTBLOCK_INFO (block; out width, height): the size of a text block the part defined, in mm on paper
  if (name.toUpperCase() === "TEXTBLOCK_INFO") {
    const size = textBlockSizes.get(rt.plan)?.get(str(arg).toUpperCase());
    if (size) {
      outs([size.width, size.height]);
      return 2;
    }
  }
  const answer = env.request?.(name, arg, outs, input) ?? null;
  if (answer !== null) return answer;
  const builtin = BUILTIN_REQUESTS[name.toUpperCase()];
  if (builtin) {
    outs(builtin.outs);
    return builtin.value;
  }
  rt.warn(`request ${name}`);
  return 0;
}

/** SPLIT(text, separator, outs…): fills the out-arguments with the pieces (or a dynamic array with them) and returns their count. */
function split(rt: Runtime, args: readonly Expr[]): Value {
  const text = argStr(rt, args, 0);
  const sep = argStr(rt, args, 1);
  const pieces = sep === "" ? [...text] : text.split(sep);
  const outExprs = args.slice(2);
  // A lone array variable takes all the pieces as its elements, the way GDL fills an array argument.
  if (outExprs.length === 1 && outExprs[0].k === "ref" && outExprs[0].ref.path.length === 0) {
    const cur = rt.value(outExprs[0]);
    if (isArray(cur)) {
      const arr: GdlArray = { kind: "array", rows: pieces.length, cols: 0, data: pieces, dynamic: cur.dynamic };
      rt.assign(outExprs[0].ref, arr);
      return pieces.length;
    }
  }
  outExprs.forEach((e, i) => store(rt, e, i < pieces.length ? pieces[i] : ""));
  return pieces.length;
}

/** VARDIM1/VARDIM2: the sizes of an array's rows and columns; 0 for anything that is not an array. */
const varDim = (which: 1 | 2): Fn => (rt, args) => {
  if (!args.length) return 0;
  const v = rt.value(args[0]);
  if (!isArray(v)) return 0;
  if (which === 1) return v.cols > 0 ? v.rows : v.data.length;
  return v.cols;
};

/** Finds a function by its name, or by the name without its {n} version suffix when there is no entry for that version. */
function lookup(name: string): Fn | undefined {
  return functions.get(name) ?? functions.get(name.replace(/\{[^}]*\}$/, ""));
}

/** Calls a built-in function by name; undefined when there is none. */
export function callFunction(name: string, rt: Runtime, args: readonly Expr[], env: FnEnv): Value | undefined {
  const f = lookup(name);
  return f ? f(rt, args, env) : undefined;
}

export const functions = new Map<string, Fn>();
function def(names: string[], f: Fn): void {
  for (const n of names) functions.set(n, f);
}

const mathOne = (f: (x: number) => number): Fn => (rt, args) => finite(f(argNum(rt, args, 0)));

// RND draws from a generator seeded per run (seedRandom), so a part draws the same each time a file is
// opened: Archicad's own RND varies between regenerations, but an import that differs run to run can't
// be checked or compared.
let rngState = 0x9e3779b9;
let rngDraws = 0;

/** How many numbers RND has drawn so far: a run that drew any looks different placed to placed. */
export function randomDraws(): number {
  return rngDraws;
}

/** Seed RND for a run, from a string (a part's GUID and drawing). */
export function seedRandom(seed: string): void {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  rngState = h >>> 0 || 1;
}

/** The next number in [0, 1) (mulberry32). */
function random(): number {
  rngDraws++;
  rngState = (rngState + 0x6d2b79f5) >>> 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

def(["ABS"], mathOne(Math.abs));
def(["CEIL"], mathOne(Math.ceil));
// INT takes the floor, so INT(-1.23) is -2, as the reference gives it.
def(["INT"], mathOne(Math.floor));
def(["FRA"], mathOne((x) => x - Math.floor(x)));
def(["ROUND_INT"], mathOne(Math.round));
def(["SGN"], mathOne(Math.sign));
def(["SQR"], mathOne(Math.sqrt));
def(["EXP"], mathOne(Math.exp));
def(["LOG"], mathOne(Math.log));
def(["LGT"], mathOne(Math.log10));
def(["SIN"], mathOne((x) => Math.sin(x * D)));
def(["COS"], mathOne((x) => Math.cos(x * D)));
def(["TAN"], mathOne((x) => Math.tan(x * D)));
def(["ASN"], mathOne((x) => Math.asin(x) / D));
def(["ACS"], mathOne((x) => Math.acos(x) / D));
def(["ATN"], mathOne((x) => Math.atan(x) / D));
def(["PI"], () => Math.PI);
def(["RND"], (rt, args) => random() * argNum(rt, args, 0));
// A reduce, not Math.min(...xs): a spread list past the engine's argument limit throws on a long array.
def(["MIN"], (rt, args) => {
  const xs = rt.numbers(args);
  return xs.length ? xs.reduce((a, b) => Math.min(a, b)) : 0;
});
def(["MAX"], (rt, args) => {
  const xs = rt.numbers(args);
  return xs.length ? xs.reduce((a, b) => Math.max(a, b)) : 0;
});

// Bits are counted from 0 here; the reference's examples do not settle the numbering (see the report).
def(["BITTEST"], (rt, args) => (((Math.floor(argNum(rt, args, 0)) >> Math.floor(argNum(rt, args, 1))) & 1) === 1 ? 1 : 0));
def(["BITSET"], (rt, args) => {
  const x = Math.floor(argNum(rt, args, 0));
  const bit = 1 << Math.floor(argNum(rt, args, 1));
  // The third argument picks the value of the bit: 0 clears it, anything else (the default) sets it.
  const on = args.length < 3 || argNum(rt, args, 2) !== 0;
  return on ? x | bit : x & ~bit;
});

def(["STR", "STR{2}"], (rt, args) => {
  if (!args.length) return "";
  const first = rt.value(args[0]);
  // STR("%…", x) formats x; STR(x, width, precision) formats x by its numbers. A format's conversion
  // letters (m, cm, ffi) are read past and left out: the value comes out as a plain number.
  if (typeof first === "string" && first.startsWith("%") && args.length >= 2) {
    const v = rt.value(args[1]);
    if (typeof v === "string") return v;
    const m = /^%(0?)(\d*)(?:\.(\d*))?/.exec(first);
    if (!m) return str(v);
    const width = m[2] ? Number(m[2]) : null;
    const precision = m[3] !== undefined ? (m[3] === "" ? 0 : Number(m[3])) : null;
    return formatNumber(num(v), width, precision, m[1] === "0");
  }
  if (typeof first === "string") return first;
  const width = args.length >= 2 ? rt.number(args[1]) : null;
  const precision = args.length >= 3 ? rt.number(args[2]) : null;
  return formatNumber(num(first), width, precision, false);
});

def(["STRLEN"], (rt, args) => argStr(rt, args, 0).length);
// _(`text`): a text of the part that Archicad 29 shows in the user's language; here it is the text as the script has it.
def(["_"], (rt, args) => (args.length ? rt.value(args[0]) : ""));
def(["STRSTR"], (rt, args) => {
  const text = argStr(rt, args, 0);
  const sub = argStr(rt, args, 1);
  // The third argument is 1 for a case-insensitive search, and 0 or unset for a case-sensitive one.
  const ci = args.length >= 3 && argNum(rt, args, 2) !== 0;
  const at = ci ? text.toLowerCase().indexOf(sub.toLowerCase()) : text.indexOf(sub);
  return at < 0 ? 0 : at + 1;
});
def(["STRSUB"], (rt, args) => {
  const text = argStr(rt, args, 0);
  const start = Math.max(1, Math.floor(argNum(rt, args, 1, 1)));
  const len = args.length >= 3 ? Math.max(0, Math.floor(argNum(rt, args, 2))) : text.length;
  return text.substr(start - 1, len);
});
def(["STRTOLOWER"], (rt, args) => argStr(rt, args, 0).toLowerCase());
def(["STRTOUPPER"], (rt, args) => argStr(rt, args, 0).toUpperCase());
def(["SPLIT"], (rt, args) => split(rt, args));
// STW: the width of a text in metres, approximated as 0.6 of the height per character, at the 0.1 m height the defaults give.
def(["STW"], (rt, args) => argStr(rt, args, 0).length * 0.6 * 0.1);

def(["VARDIM1"], varDim(1));
def(["VARDIM2"], varDim(2));
// VARTYPE: 1 for a number, 2 for a string, 3 for an array, 4 for a dictionary (the reference's codes are not in reach; see the report).
def(["VARTYPE"], (rt, args) => {
  const v = args.length ? rt.value(args[0]) : 0;
  if (typeof v === "number") return 1;
  if (typeof v === "string") return 2;
  return isArray(v) ? 3 : isDict(v) ? 4 : 0;
});
// HASKEY(dictionary.key): whether the key is there, however deep the path and whether it ends in a key or an array's
// element. A key given as text after the dictionary is taken too; no script seen writes it so.
def(["HASKEY"], (rt, args) => {
  if (args.length === 1) return rt.has?.(args[0]) ? 1 : 0;
  const v = args.length ? rt.value(args[0]) : 0;
  if (!isDict(v)) return 0;
  return v.map.has(argStr(rt, args, 1).toUpperCase()) ? 1 : 0;
});
def(["NTR"], (rt) => rt.space.ntr());
// NSP: how many values the PUT buffer holds.
def(["NSP"], (rt) => rt.buffer.length);
// GET(n) and USE(n): the first n values of the PUT buffer, as an array that an argument list spreads
// (PRISM_ n, h, GET(NSP) gives the rows PUT stored). GET takes them out of the buffer; USE leaves them.
function buffered(rt: Runtime, args: readonly Expr[], take: boolean): Value {
  const n = Math.max(0, Math.min(rt.buffer.length, Math.floor(argNum(rt, args, 0, rt.buffer.length))));
  const data = take ? rt.buffer.splice(0, n) : rt.buffer.slice(0, n);
  // one value is a plain value, so x = GET(1) stores it as it was put
  if (data.length === 1) return data[0];
  return { kind: "array", rows: data.length, cols: 0, data, dynamic: true };
}
def(["GET"], (rt, args) => buffered(rt, args, true));
def(["USE"], (rt, args) => buffered(rt, args, false));

// IND(kind, name): the attribute's index by its kind keyword and name; a texture is one the part's
// scripts defined (DEFINE TEXTURE).
def(["IND"], (rt, args) => {
  const kindWord = args.length ? (rt.keyword(args[0]) ?? rt.string(args[0])).toUpperCase() : "";
  const name = args.length >= 2 ? rt.string(args[1]) : "";
  const kinds: Record<string, Parameters<Runtime["attributeIndex"]>[0]> = {
    MATERIAL: "material",
    TEXTURE: "texture",
    FILL: "fill",
    LINE_TYPE: "lineType",
    STYLE: "style",
    PEN: "pen",
    PROFILE: "profile",
    BUILDING_MATERIAL: "buildingMaterial",
  };
  const kind = kinds[kindWord];
  return kind ? rt.attributeIndex(kind, name) : 0;
});

def(["REQUEST", "REQUEST{2}"], request);
// LIBRARYGLOBAL(object, parameter, out): a Library Global object's setting: the project's Model View
// Options where it keeps one (the host puts them in the part's parameters, archicad/modelViewOptions.ts),
// else the part's default (the door and window macros turn 3D off when there is no answer).
def(["LIBRARYGLOBAL"], (rt, args, env) => {
  const params = env.params?.(argStr(rt, args, 0));
  const name = argStr(rt, args, 1).toLowerCase();
  const p = params?.find((x) => x.name.toLowerCase() === name);
  if (!p) return 0;
  store(rt, args[2], p.value);
  return 1;
});
def(["APPLICATION_QUERY", "REFERENCE_COLLISION_DETECTION"], () => 0);
def(["PARVALUE_DESCRIPTION"], () => "");
