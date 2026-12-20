// Checks parseDxf in dxf.wasm (operation 0, ../rust/src/walk.rs) against read.ts's parseDxf with no xref files given: the
// whole drawing (entities, meshes, solids, counts, views, hidden layers, xrefs, pictures, underlays, groups, lights, table
// records and the layouts' sheets), the same values to the bit, or the same error message. Run from web/:
//   npx tsx packages/dxf/src/dxfWalkWasm.check.ts </dev/null
// Made-up files (a seeded generator: every entity kind the walk reads, with styles, line types, layers, materials, extended
// data, extrusions and thickness, blocks inserted in arrays, nested, recursive and clipped, attributes, dimensions, REPEATs,
// hatches, pictures, lights, solids, layouts with paper entities and viewports), the same files cut short and with values
// changed, and every public sample under DXF_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/dxf, recursively),
// as bytes and as text. Then index.ts's parseDxf with the module in use against read.ts's, and the timings.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { drawingFromWasm, parseDxf as parseDxfRouted, parseDxfWasm } from "./index.ts";
import { type DxfDrawing, dxfSource, imageKey, parseDxf } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing one call ---------------------------------------------------------------------------------------------

const counts: Record<string, { compared: number; handed: number; diffs: number; errors: number }> = {};
let firstDiff = "";
const firstHanded: Record<string, string> = {};

/** The drawing as the module gives it: its hidden layers (a Set in read.ts) as an array, the layouts' too. */
function norm(d: DxfDrawing): unknown {
  const out: Record<string, unknown> = { ...d, hiddenLayers: [...d.hiddenLayers] };
  if (d.layouts) out.layouts = d.layouts.map((l) => ({ ...l, paper: { ...l.paper, hiddenLayers: [...l.paper.hiddenLayers] } }));
  return out;
}

/** The same file through operation 0 (the drawing as Values) and operation 7 (its entities flat, made into objects). */
function same(group: string, text: string | Uint8Array, images: ReadonlyMap<string, Uint8Array>): void {
  sameOp(group, text, images, 0);
  sameOp(`${group} (flat)`, text, images, 7);
}

function sameOp(group: string, text: string | Uint8Array, images: ReadonlyMap<string, Uint8Array>, op: 0 | 7): void {
  const c = (counts[group] ??= { compared: 0, handed: 0, diffs: 0, errors: 0 });
  let tsOut: { ok?: unknown; error?: string };
  try {
    tsOut = { ok: norm(parseDxf(text, new Map(), images)) };
  } catch (e) {
    tsOut = { error: (e as Error).message };
  }
  let rust: { ok?: unknown; error?: string; handed?: boolean };
  try {
    rust = { ok: op === 0 ? wasm.strict(0, [text, images]) : norm(drawingFromWasm(wasm.strict(7, [text, images, []]))) };
  } catch (e) {
    if (e instanceof HandedToTypeScript || /unpaired surrogate/.test((e as Error).message)) rust = { handed: true };
    else if (e instanceof WebAssembly.RuntimeError) rust = { error: `TRAP ${e.message}` };
    else rust = { error: (e as Error).message };
  }
  c.compared++;
  if (rust.handed) {
    c.handed++;
    firstHanded[group] ??= typeof text === "string" ? text.slice(0, 200) : `bytes(${text.length})`;
    return;
  }
  if (tsOut.error !== undefined) c.errors++;
  let d: string;
  if (tsOut.error !== undefined || rust.error !== undefined) {
    d = tsOut.error === rust.error ? "" : `error ${JSON.stringify(rust.error)} is not ${JSON.stringify(tsOut.error)}`;
  } else {
    d = differ(rust.ok, tsOut.ok);
  }
  if (d) {
    c.diffs++;
    if (!firstDiff) firstDiff = `${group}: ${d}`;
  }
}

// ---- a seeded generator -----------------------------------------------------------------------------------------------

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(20261209);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
const chance = (p: number): boolean => rand() < p;
/** How often a pattern hatch is drawn at a fine scale (millions of strokes, up to read.ts's MAX_PATTERN_WORK). */
let fine = 0.05;
/** True for the timing file: its hatches are solid, since a pattern over a made-up loop hundreds of units wide is millions of strokes. */
let timing = false;

type Pairs = [number, string][];
const ODD = ["abc", "", "  7  ", "-0", "NaN", "1e3", "1E-7", "1.5e400", "0x1F", "12abc"];
/** A coordinate: mostly a plain number, sometimes odd text. */
const co = (): string => (chance(0.97) ? String(int(-500, 500) / pick([1, 2, 4, 10])) : pick(ODD));
const small = (): string => (chance(0.95) ? String(int(1, 40) / pick([1, 2, 4])) : pick(ODD));
const xyz = (code: number, z = chance(0.3)): Pairs => [[code, co()], [code + 10, co()], ...(z ? ([[code + 20, co()]] as Pairs) : [])];
const emit = (ps: Pairs): string => ps.map(([c, v]) => `${c}\n${v}\n`).join("");
const section = (name: string, body: string): string => emit([[0, "SECTION"], [2, name]]) + body + emit([[0, "ENDSEC"]]);

const LAYERS = ["0", "Walls", "walls", "Doors", "Off", "Frozen", "Dims", " Glass "];
const LTYPES = ["BYLAYER", "BYBLOCK", "DASHED", "Center", "CONTINUOUS", "NOPE", "HIDDEN"];
const PATHS = ["a.png", "C:\\pics\\B.JPG", "img/c.tif", "missing.png", "", "plan.pdf"];

interface Ctx {
  handles: string[];
  matH: string;
  imgDefH: string;
  pdfDefH: string;
  xdicH: string;
  mlineStyleH: string;
  blocks: string[];
}

let nextHandle = 0x100;
const h = (ctx: Ctx): string => {
  const x = (nextHandle++).toString(16).toUpperCase();
  ctx.handles.push(x);
  return x;
};

/** The groups every entity may have: handle, layer, colour, weight, line type, transparency, material, thickness, extrusion, data. */
function common(ctx: Ctx, kind: string): Pairs {
  const ps: Pairs = [[0, kind]];
  if (chance(0.9)) ps.push([5, h(ctx)]);
  if (chance(0.9)) ps.push([8, pick(LAYERS)]);
  if (chance(0.5)) ps.push([62, pick(["0", "1", "7", "256", "3", "250", "-2", "300", "x"])]);
  if (chance(0.15)) ps.push([420, pick(["16711680", "255", "-1", "65280", "x"])]);
  if (chance(0.3)) ps.push([370, pick(["-3", "-2", "-1", "0", "13", "50", "211"])]);
  if (chance(0.4)) ps.push([6, pick(LTYPES)]);
  if (chance(0.15)) ps.push([48, pick(["0.5", "2", "0", "-1"])]);
  if (chance(0.15)) ps.push([440, pick(["33554559", "33554432", "16777216", "33554687", "0", "x"])]);
  if (chance(0.15)) ps.push([347, chance(0.7) ? ctx.matH : pick(ctx.handles.concat(["ZZ"]))]);
  if (chance(0.03)) ps.push([60, "1"]);
  if (chance(0.06)) ps.push([67, "1"]);
  if (chance(0.15)) ps.push([39, pick(["2.5", "-3", "0", "10"])]);
  if (chance(0.15)) ps.push(...pick<Pairs>([[[210, "0"], [220, "0"], [230, "-1"]], [[210, "0.6"], [220, "0"], [230, "0.8"]], [[210, "0"], [220, "0"], [230, "1"]], [[210, "1"], [220, "0"], [230, "0"]]]));
  return ps;
}

const xdata = (): Pairs => (chance(0.1) ? [[1001, pick(["APP", "ACAD", "Rodeo"])], [1000, pick(["x", "y z"])], [1040, co()], [1070, "3"]] : []);

function polyVertices(n: number, bulges: boolean, widths: boolean): Pairs {
  const ps: Pairs = [];
  for (let i = 0; i < n; i++) {
    ps.push([10, co()], [20, co()]);
    if (widths && chance(0.3)) ps.push([40, small()], [41, small()]);
    if (bulges && chance(0.3)) ps.push([42, pick(["0.5", "-1", "0.25", "2", "0"])]);
  }
  return ps;
}

/** One entity of the given kind (its trailing VERTEXes, ATTRIBs and SEQEND included). */
function entity(ctx: Ctx, kind: string): string {
  const ps = common(ctx, kind);
  switch (kind) {
    case "POINT":
      ps.push(...xyz(10, true));
      break;
    case "LINE":
    case "3DLINE":
      ps.push(...xyz(10, true), ...xyz(11, true));
      break;
    case "LWPOLYLINE": {
      const n = int(0, 7);
      ps.push([90, String(n)], [70, pick(["0", "1", "128", "129"])]);
      if (chance(0.3)) ps.push([43, pick(["0", "1.5", "4"])]);
      if (chance(0.2)) ps.push([38, co()]);
      ps.push(...polyVertices(n, true, true));
      break;
    }
    case "POLYLINE": {
      const flags = pick(["0", "1", "2", "4", "8", "9", "16", "64", "5", "6", "3"]);
      ps.push([66, "1"], [10, "0"], [20, "0"], [30, chance(0.3) ? co() : "0"], [70, flags]);
      if (chance(0.3)) ps.push([40, small()], [41, small()]);
      if (flags === "16" || flags === "64") ps.push([71, String(int(2, 4))], [72, String(int(2, 4))]);
      let out = emit([...ps, ...xdata()]);
      const n = int(0, 9);
      for (let i = 0; i < n; i++) {
        const v: Pairs = [[0, "VERTEX"], [8, pick(LAYERS)], ...xyz(10, true), [70, pick(["0", "0", "1", "8", "16", "32", "64", "128", "192", "0"])]];
        if (chance(0.3)) v.push([42, pick(["0.5", "-1", "0.25"])]);
        if (chance(0.2)) v.push([40, small()], [41, small()]);
        if (flags === "64" && chance(0.5)) v.push([71, String(int(-4, 6))], [72, String(int(-4, 6))], [73, String(int(-4, 6))], [74, String(int(-4, 6))]);
        out += emit(v);
      }
      return out + (chance(0.95) ? emit([[0, "SEQEND"]]) : "");
    }
    case "SOLID":
    case "TRACE":
      ps.push(...xyz(10), ...xyz(11), ...xyz(12), ...(chance(0.8) ? xyz(13) : []));
      break;
    case "3DFACE":
      ps.push(...xyz(10, true), ...xyz(11, true), ...xyz(12, true), ...(chance(0.8) ? xyz(13, true) : []));
      break;
    case "CIRCLE":
      ps.push(...xyz(10), [40, small()]);
      break;
    case "ARC":
      ps.push(...xyz(10), [40, small()], [50, String(int(-400, 400))], [51, String(int(-400, 400))]);
      break;
    case "ELLIPSE":
      ps.push(...xyz(10), ...xyz(11), [40, pick(["0.5", "1", "0.2", "2"])]);
      if (chance(0.6)) ps.push([41, String(int(0, 6))], [42, String(int(-1, 7))]);
      break;
    case "SPLINE": {
      const deg = int(1, 3);
      const nc = int(0, 6);
      const nk = chance(0.8) ? nc + deg + 1 : int(0, 8);
      ps.push([70, pick(["8", "9", "11", "0", "1"])], [71, String(deg)], [72, String(nk)], [73, String(nc)]);
      for (let i = 0; i < nk; i++) ps.push([40, String(i < deg + 1 ? 0 : i >= nk - deg - 1 ? 1 : (i - deg) / (nk - 2 * deg - 1 || 1))]);
      for (let i = 0; i < nc; i++) ps.push(...xyz(10, true));
      if (chance(0.3)) for (let i = 0; i < nc; i++) ps.push([41, pick(["1", "0.5", "2"])]);
      if (nc === 0 || chance(0.2)) {
        const nf = int(0, 5);
        ps.push([74, String(nf)]);
        for (let i = 0; i < nf; i++) ps.push(...xyz(11, true));
      }
      break;
    }
    case "HELIX":
      ps.push([90, "29"], [91, "63"], ...xyz(10, true), ...xyz(11, true), ...xyz(12, true), [40, small()], [41, small()], [42, small()], [290, pick(["1", "0"])], [280, "1"], [71, "3"], [72, "0"], [73, "0"]);
      break;
    case "RAY":
    case "XLINE":
      ps.push(...xyz(10), [11, pick(["1", "0", "-0.6"])], [21, pick(["0", "1", "0.8"])], [31, "0"]);
      break;
    case "TEXT":
      ps.push(...xyz(10), [40, small()], [1, pick(["Hello", "%%c50", "A\\PB", "", "%%uunder%%u", "\u00e9t\u00e9"])]);
      if (chance(0.4)) ps.push([50, String(int(0, 359))], [72, String(int(0, 5))], [73, String(int(0, 3))], ...xyz(11));
      if (chance(0.2)) ps.push([7, pick(["Standard", "Fancy", "none"])]);
      break;
    case "MTEXT":
      ps.push(...xyz(10), [40, small()], [71, String(int(1, 9))], [1, pick(["Line one\\Pline two", "{\\fArial|b1;Bold} plain", "\\C1;red\\Pnext", "plain", "", "\\S1/2;"])]);
      if (chance(0.4)) ps.push([41, small()], [50, String(int(0, 359))]);
      break;
    case "ATTDEF":
      ps.push(...xyz(10), [40, small()], [1, pick(["def", ""])], [3, pick(["Prompt?", ""])], [2, pick(["TAG", "Num", ""])], [70, pick(["0", "1", "2", "8"])]);
      if (chance(0.1)) ps.splice(ps.findIndex(([c]) => c === 2), 1);
      break;
    case "INSERT":
    case "ACAD_TABLE": {
      const name = chance(0.9) ? pick(ctx.blocks) : pick(["NOBLOCK", "xr", "XR"]);
      ps.push([2, name], ...xyz(10));
      if (chance(0.4)) ps.push([41, pick(["1", "2", "-1", "0.5"])], [42, pick(["1", "2", "-1", "0.5"])], [43, pick(["1", "3"])]);
      if (chance(0.4)) ps.push([50, String(int(-90, 360))]);
      if (kind === "ACAD_TABLE" && chance(0.5)) ps.push([11, "0.8"], [21, "0.6"], [31, "0"]);
      if (chance(0.1)) ps.push([70, String(int(1, 4))], [71, String(int(1, 3))], [44, small()], [45, small()]);
      if (kind === "INSERT" && chance(0.15)) ps.push([102, "{ACAD_XDICTIONARY"], [360, ctx.xdicH], [102, "}"]);
      const attribs = kind === "INSERT" && chance(0.3);
      if (attribs) ps.push([66, "1"]);
      let out = emit([...ps, ...xdata()]);
      if (attribs) {
        for (let i = int(0, 3); i > 0; i--) out += emit([[0, "ATTRIB"], [5, h(ctx)], [8, pick(LAYERS)], ...xyz(10), [40, small()], [1, pick(["val", "", "12"])], [2, pick(["TAG", "NUM"])], [70, pick(["0", "1", "0", "8"])], ...(chance(0.3) ? ([[62, "0"]] as Pairs) : [])]);
        out += emit([[0, "SEQEND"]]);
      }
      return out;
    }
    case "DIMENSION":
      ps.push([2, pick(["*D1", "*D2", "*NOPE"])], ...xyz(10), ...xyz(12, true), [70, pick(["0", "32", "33"])], [1, ""]);
      break;
    case "HATCH": {
      const solid = timing || chance(0.5);
      ps.push([10, "0"], [20, "0"], [30, chance(0.3) ? co() : "0"], [2, solid ? "SOLID" : pick(["ANSI31", "NET", "USER"])], [70, solid ? "1" : "0"], [71, "0"]);
      const loops = int(0, 2);
      ps.push([91, String(loops)]);
      for (let l = 0; l < loops; l++) {
        if (chance(0.6)) {
          const n = int(0, 5);
          ps.push([92, pick(["2", "3", "7"])], [72, pick(["0", "1"])], [73, "1"], [93, String(n)], ...polyVertices(n, true, false), [97, "0"]);
        } else {
          const n = int(0, 3);
          ps.push([92, pick(["1", "0", "5"])], [93, String(n)]);
          for (let k = 0; k < n; k++) {
            const t = pick(["1", "2", "3", "4", "9"]);
            ps.push([72, t]);
            if (t === "1") ps.push(...xyz(10), ...xyz(11));
            else if (t === "2") ps.push(...xyz(10), [40, small()], [50, String(int(0, 360))], [51, String(int(0, 360))], [73, pick(["1", "0"])]);
            else if (t === "3") ps.push(...xyz(10), ...xyz(11), [40, "0.5"], [50, "0"], [51, "180"], [73, "1"]);
            else if (t === "4") ps.push([94, "3"], [73, "0"], [74, "0"], [95, "7"], [96, "4"], ...[0, 0, 0, 0, 1, 1, 1].map((k): [number, string] => [40, String(k)]), ...polyVertices(4, false, false));
          }
          ps.push([97, "0"]);
        }
      }
      ps.push([75, "0"], [76, "1"]);
      if (!solid) {
        ps.push([52, String(int(0, 90))], [41, chance(fine) ? "0.001" : pick(["1", "0.5", "10"])], [77, "0"], [78, String(int(0, 2))]);
        for (let k = 0; k < 2; k++) ps.push([53, "45"], [43, "0"], [44, "0"], [45, "-0.1"], [46, "0.1"], [79, String(int(0, 2))], [49, "0.2"], [49, "-0.1"]);
      }
      ps.push([98, "0"]);
      if (chance(0.25)) ps.push([450, "1"], [451, "0"], [452, pick(["0", "1"])], [453, "2"], [460, "0.5"], [461, "0"], [462, "0.4"], [470, pick(["LINEAR", "CYLINDER", "SPHERICAL", "nope"])], [463, "0"], [63, "5"], [421, "255"], [463, "1"], [63, "2"], [421, "16776960"]);
      break;
    }
    case "LEADER": {
      const n = int(0, 4);
      ps.push([71, pick(["0", "1"])], [72, pick(["0", "1"])], [76, String(n)]);
      for (let i = 0; i < n; i++) ps.push(...xyz(10, true));
      break;
    }
    case "MLINE": {
      const nv = int(0, 4);
      ps.push([2, "STANDARD"], [340, ctx.mlineStyleH], [40, "1"], [70, pick(["0", "1", "2"])], [71, pick(["1", "3", "2"])], [72, String(nv)], [73, "2"], ...xyz(10, true), [210, "0"], [220, "0"], [230, "1"]);
      for (let i = 0; i < nv; i++) {
        ps.push(...xyz(11, true), [12, "1"], [22, "0"], [32, "0"], [13, "0"], [23, "1"], [33, "0"]);
        for (let e = 0; e < 2; e++) ps.push([74, "2"], [41, e === 0 ? "0.5" : "-0.5"], [41, "0"], [75, "0"]);
      }
      break;
    }
    case "TOLERANCE":
      ps.push([3, "Standard"], ...xyz(10, true), [1, pick(["{\\Fgdt;j}%%v0.1%%v%%vA", "{\\Fgdt;r}%%v0.05^J{\\Fgdt;p}", "", "x"])], [11, "1"], [21, "0"], [31, "0"]);
      break;
    case "IMAGE":
    case "WIPEOUT":
      ps.push(...xyz(10), [11, small()], [21, "0"], [31, "0"], [12, "0"], [22, small()], [32, "0"], [13, String(int(1, 64))], [23, String(int(1, 64))]);
      if (kind === "IMAGE") ps.push([340, chance(0.8) ? ctx.imgDefH : "ABBA"]);
      if (chance(0.5)) {
        const n = pick([2, 4, 5]);
        ps.push([71, n === 2 ? "1" : "2"], [91, String(n)]);
        for (let i = 0; i < n; i++) ps.push([14, String(int(-1, 40) - 0.5)], [24, String(int(-1, 40) - 0.5)]);
      }
      if (chance(0.3)) ps.push([281, String(int(0, 100))], [282, String(int(0, 100))], [283, String(int(0, 100))], [70, pick(["7", "15", "3"])]);
      break;
    case "PDFUNDERLAY":
    case "DWFUNDERLAY":
      ps.push([340, chance(0.8) ? ctx.pdfDefH : "ABBA"], ...xyz(10), [41, small()], [42, small()], [43, "1"], [50, String(int(0, 90))]);
      break;
    case "LIGHT":
      ps.push([1, pick(["Spot1", ""])], [70, pick(["1", "2", "3", "4"])], [290, pick(["1", "0"])], [40, small()], ...xyz(10, true), ...xyz(11, true), [63, pick(["0", "3", "256"])]);
      if (chance(0.3)) ps.push([421, "16744448"]);
      break;
    case "3DSOLID":
    case "REGION":
    case "BODY":
      if (chance(0.7)) ps.push([1, "400 0 1 0"], [1, "body $-1 $-1"], [1, "end"]);
      break;
    case "MESH": {
      const nv = int(0, 6);
      ps.push([71, "2"], [72, "0"], [91, "0"], [92, String(nv)]);
      for (let i = 0; i < nv; i++) ps.push(...xyz(10, true));
      const faces = [3, 0, 1, 2, 4, 0, 1, 2, 3].map((k) => String(k));
      ps.push([93, String(faces.length)], ...faces.map((f): [number, string] => [90, f]));
      break;
    }
    case "OLE2FRAME":
      ps.push([70, "2"], [90, "40"], [310, pick(["0123456789ABCDEF", "zz", "", "4F4C45"])]);
      break;
    default:
      // MULTILEADER, SECTIONOBJECT, an unknown kind: random groups
      for (let i = int(0, 8); i > 0; i--) ps.push([pick([10, 20, 30, 11, 21, 40, 41, 70, 90, 171, 172, 290, 300, 302, 340]), co()]);
  }
  return emit([...ps, ...xdata()]);
}

const KINDS = ["POINT", "LINE", "LINE", "3DLINE", "LWPOLYLINE", "LWPOLYLINE", "POLYLINE", "POLYLINE", "SOLID", "TRACE", "3DFACE", "CIRCLE", "ARC", "ARC", "ELLIPSE", "SPLINE", "HELIX", "RAY", "XLINE", "TEXT", "TEXT", "MTEXT", "INSERT", "INSERT", "INSERT", "ACAD_TABLE", "DIMENSION", "HATCH", "HATCH", "LEADER", "MLINE", "TOLERANCE", "IMAGE", "WIPEOUT", "PDFUNDERLAY", "DWFUNDERLAY", "LIGHT", "3DSOLID", "REGION", "MESH", "OLE2FRAME", "MULTILEADER", "SECTIONOBJECT", "WEIRD", "ATTRIB"];

/** A run of entities, sometimes inside a REPEAT. */
function entities(ctx: Ctx, n: number, inBlock: boolean, kinds = KINDS): string {
  let out = "";
  for (let i = 0; i < n; i++) {
    if (chance(0.03)) {
      out += emit([[0, "REPEAT"]]) + entities(ctx, int(0, 3), inBlock, kinds.filter((k) => k !== "INSERT")) + emit([[0, "ENDREP"], [70, String(int(1, 3))], [71, String(int(1, 3))], [40, small()], [41, small()]]);
      continue;
    }
    out += entity(ctx, chance(0.1) && inBlock ? "ATTDEF" : pick(kinds));
  }
  return out;
}

/** A whole file: header, tables, blocks, entities and objects. */
function makeFile(size = 1): string {
  const ctx: Ctx = { handles: [], matH: "", imgDefH: "", pdfDefH: "", xdicH: "", mlineStyleH: "", blocks: ["B1", "b1", "B2", "REC", "XR", "*T1"] };
  ctx.matH = h(ctx);
  ctx.imgDefH = h(ctx);
  ctx.pdfDefH = h(ctx);
  ctx.xdicH = h(ctx);
  ctx.mlineStyleH = h(ctx);
  const filterDictH = h(ctx);
  const filterH = h(ctx);
  const layoutBlockH = h(ctx);
  const groupDictH = h(ctx);

  const tables =
    emit([[0, "LTYPE"], [2, "DASHED"], [70, "0"], [72, "65"], [73, "2"], [40, "0.75"], [49, "0.5"], [74, "0"], [49, "-0.25"], [74, "0"]]) +
    emit([[0, "LTYPE"], [2, "CENTER"], [70, "0"], [72, "65"], [73, "4"], [40, "2"], [49, "1.25"], [49, "-0.25"], [49, "0.25"], [49, "-0.25"], ...(chance(0.3) ? ([[1001, "APP"], [1000, "lt"]] as Pairs) : [])]) +
    emit([[0, "LTYPE"], [2, "CONTINUOUS"], [70, "0"], [72, "65"], [73, "0"], [40, "0"]]) +
    LAYERS.map((name) =>
      emit([
        [0, "LAYER"],
        [5, h(ctx)],
        [2, name],
        [70, name === "Frozen" ? "1" : pick(["0", "0", "4"])],
        [62, name === "Off" ? "-5" : pick(["1", "7", "3", "256", "0"])],
        [6, pick(["DASHED", "CONTINUOUS", "Center", "NOPE"])],
        ...(chance(0.5) ? ([[370, pick(["-3", "25", "-1", "100"])]] as Pairs) : []),
        ...(chance(0.3) ? ([[347, ctx.matH]] as Pairs) : []),
        ...(chance(0.2) ? ([[420, "8421504"]] as Pairs) : []),
        ...(chance(0.2) ? ([[440, "33554559"]] as Pairs) : []),
        ...(chance(0.2) ? ([[1001, "APP"], [1000, "layer data"]] as Pairs) : []),
      ]),
    ).join("") +
    emit([[0, "STYLE"], [2, "Standard"], [70, "0"], [40, "0"], [41, "1"], [3, "arial.ttf"]]) +
    emit([[0, "STYLE"], [2, "Fancy"], [70, "0"], [40, "2.5"], [41, "0.8"], [3, "times.ttf"], [50, "15"]]) +
    (chance(0.3) ? emit([[0, "VIEW"], [2, "Plan"], [40, "100"], [41, "80"], [10, "5"], [20, "5"], [11, "0"], [21, "0"], [31, "1"], [12, "0"], [22, "0"], [32, "0"], [42, "50"], [50, "0"], [71, "0"]]) : "") +
    emit([[0, "BLOCK_RECORD"], [5, layoutBlockH], [2, "*Paper_Space"]]);

  const block = (name: string, flags: string, body: string): string =>
    emit([[0, "BLOCK"], [5, h(ctx)], [2, name], [70, flags], [10, co()], [20, co()], [30, chance(0.2) ? co() : "0"], ...(flags !== "0" ? ([[1, "xref.dwg"]] as Pairs) : [])]) + body + emit([[0, "ENDBLK"]]);
  let blocks = "";
  blocks += block("B1", "0", entities(ctx, int(1, 5), true, KINDS.filter((k) => k !== "INSERT" && k !== "ACAD_TABLE")));
  blocks += block("B2", "0", entities(ctx, int(1, 4), true) + emit([[0, "INSERT"], [2, "B1"], [8, "0"], [10, co()], [20, co()], [62, "0"], [6, "BYBLOCK"], [370, "-2"], [440, "16777216"], [347, "BYBLOCK"]]));
  blocks += block("REC", "0", emit([[0, "INSERT"], [2, "REC"], [8, "0"], [10, "1"], [20, "0"]]) + entities(ctx, int(0, 2), true, ["LINE", "CIRCLE"]));
  blocks += block("*D1", "1", entities(ctx, int(1, 4), true, ["LINE", "SOLID", "MTEXT", "POINT"]));
  blocks += block("*T1", "1", entities(ctx, int(1, 3), true, ["LINE", "MTEXT"]));
  if (chance(0.5)) blocks += block("XR", pick(["4", "12"]), "");
  blocks += emit([[0, "BLOCK"], [5, h(ctx)], [330, layoutBlockH], [2, "*Paper_Space"], [70, "0"], [10, "0"], [20, "0"]]) + emit([[0, "ENDBLK"]]);

  let ents = entities(ctx, Math.round(int(2, 30) * size), false);
  // a few paper-space entities, owned by the layout's block, and a viewport
  if (chance(0.5)) {
    ents += emit([...common(ctx, "LINE").filter(([c]) => c !== 67 && c !== 60), [67, "1"], [330, layoutBlockH], ...xyz(10), ...xyz(11)]);
    ents += emit([[0, "VIEWPORT"], [5, h(ctx)], [67, "1"], [330, layoutBlockH], [8, "0"], [10, "100"], [20, "80"], [40, "120"], [41, "90"], [68, "2"], [69, "2"], [12, "5"], [22, "5"], [45, "40"], [17, "0"], [27, "0"], [331, "Walls"]]);
  }

  const groupMembers = ctx.handles.filter(() => chance(0.05)).slice(0, 4);
  let objects =
    emit([[0, "DICTIONARY"], [5, h(ctx)], [3, "ACAD_GROUP"], [350, groupDictH]]) +
    emit([[0, "DICTIONARY"], [5, groupDictH], [3, "G1"], [350, h(ctx)]]) +
    emit([[0, "GROUP"], [5, ctx.handles[ctx.handles.length - 1]!], [300, "g"], ...groupMembers.map((x): [number, string] => [340, x])]) +
    emit([[0, "MATERIAL"], [5, ctx.matH], [1, pick(["Brick", "ByLayer", "ByBlock", "Global"])], [72, "1"], [3, chance(0.5) ? "brick.png" : ""]]) +
    emit([[0, "IMAGEDEF"], [5, ctx.imgDefH], [1, pick(PATHS)]]) +
    emit([[0, "PDFDEFINITION"], [5, ctx.pdfDefH], [1, "plan.pdf"], [2, "1"]]) +
    emit([[0, "MLINESTYLE"], [5, ctx.mlineStyleH], [2, "STANDARD"], [70, pick(["0", "16", "256", "512"])], [62, "256"], [71, "2"], [49, "0.5"], [62, "1"], [6, "BYLAYER"], [49, "-0.5"], [62, "5"], [6, "DASHED"]]) +
    emit([[0, "DICTIONARY"], [5, ctx.xdicH], [3, "ACAD_FILTER"], [350, filterDictH]]) +
    emit([[0, "DICTIONARY"], [5, filterDictH], [3, "SPATIAL"], [350, filterH]]) +
    emit([[0, "SPATIAL_FILTER"], [5, filterH], [100, "AcDbFilter"], ...pick<Pairs>([[[10, "-5"], [20, "-5"], [10, "5"], [20, "5"]], [[10, "0"], [20, "0"], [10, "8"], [20, "0"], [10, "4"], [20, "6"]], [[10, "1"], [20, "1"]]]), [71, "1"], [40, "1"]]);
  if (chance(0.6)) objects += emit([[0, "LAYOUT"], [5, h(ctx)], [100, "AcDbPlotSettings"], [44, "297"], [45, "210"], [100, "AcDbLayout"], [1, "Sheet 1"], [71, "1"], [330, layoutBlockH], [10, "0"], [20, "0"], [11, "297"], [21, "210"]]);
  if (chance(0.3)) objects += emit([[0, "SUN"], [5, h(ctx)], [290, "1"], [63, "7"], [40, "1"], [91, "2459000"], [92, "43200000"]]);

  const header = emit([[9, "$INSUNITS"], [70, pick(["1", "4", "6", "0", "99"])], [9, "$LTSCALE"], [40, pick(["1", "2", "0.5"])]]);
  return section("HEADER", header) + section("TABLES", tables) + section("BLOCKS", blocks) + section("ENTITIES", ents) + section("OBJECTS", objects) + emit([[0, "EOF"]]);
}

/** The file cut short or with values changed (a line replaced or dropped). */
function mutate(text: string): string {
  const r = rand();
  if (r < 0.2) return text.slice(0, int(0, text.length));
  const lines = text.split("\n");
  for (let k = int(1, 3); k > 0; k--) {
    const at = int(0, lines.length - 1);
    if (r < 0.45) lines.splice(at, 1);
    else if (r < 0.75) lines[at] = pick(["0", "-0", "ABC", "1e400", "", "  2  ", "340", "102", "{ACAD_XDICTIONARY", "INSERT", "SEQEND", "VERTEX", "B1", "NaN"]);
    else lines[at] = `${int(-5, 400)}`;
  }
  return lines.join("\n");
}

// ---- the checks -------------------------------------------------------------------------------------------------------

const picture = (n: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
const IMAGES = new Map(PATHS.filter((p) => p !== "missing.png" && p !== "").map((p, i) => [imageKey(p), picture(16 + i)]));

const MADE = 1500;
const made: string[] = [];
for (let i = 0; i < MADE; i++) made.push(makeFile());
// what the made-up files reach (read by the TypeScript): the branches the comparison has to cover
const reach = { read: 0, entities: 0, meshes: 0, solids: 0, layouts: 0, lights: 0, groups: 0, pictures: 0, clipped: 0, skippedKinds: new Set<string>() };
for (const text of made) {
  try {
    const d = parseDxf(text, new Map(), IMAGES);
    reach.read++;
    reach.entities += d.entities.length;
    reach.meshes += d.meshes.length;
    reach.solids += d.solids.length;
    reach.layouts += d.layouts?.length ?? 0;
    reach.lights += d.lights?.length ?? 0;
    reach.groups += (d.groups ?? []).reduce((n, g) => n + g.entities.length, 0);
    reach.pictures += d.entities.filter((e) => e.shape.kind === "picture").length;
    reach.clipped += d.entities.filter((e) => e.shape.kind === "picture" && "clip" in e.shape && e.shape.clip).length;
    for (const k of Object.keys(d.skipped)) reach.skippedKinds.add(k);
  } catch {
    // counted by the comparison
  }
}
console.log(`     made-up files reach: ${JSON.stringify({ ...reach, skippedKinds: [...reach.skippedKinds].sort().join(", ") })}`);
for (const text of made) same("made-up", text, IMAGES);
for (const text of made.slice(0, 300)) same("made-up bytes", new TextEncoder().encode(text), new Map());
let cuts = 0;
for (const text of made) {
  for (let k = 0; k < 2; k++) {
    cuts++;
    same("cut or changed", mutate(text), IMAGES);
  }
}

// by hand: no sections, an empty file, a recursive block, an insert of a missing block, an array past the copies
const hand = [
  "",
  "no sections here",
  "  0\nSECTION\n  2\nENTITIES\n  0\nENDSEC\n",
  "  0\nSECTION\n  2\nBLOCKS\n  0\nBLOCK\n  2\nA\n 10\n0\n 20\n0\n  0\nINSERT\n  2\nA\n 10\n1\n 20\n0\n  0\nLINE\n 10\n0\n 20\n0\n 11\n1\n 21\n1\n  0\nENDBLK\n  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n  0\nINSERT\n  2\nA\n 10\n0\n 20\n0\n  0\nINSERT\n  2\nNONE\n  0\nENDSEC\n  0\nEOF\n",
  "  0\nSECTION\n  2\nBLOCKS\n  0\nBLOCK\n  2\nA\n 10\n0\n 20\n0\n  0\nPOINT\n 10\n0\n 20\n0\n  0\nENDBLK\n  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n  0\nINSERT\n  2\nA\n 70\n4000\n 71\n3000\n  0\nENDSEC\n  0\nEOF\n",
];
for (const text of hand) same("hand-made", text, IMAGES);

// the public samples, as bytes and as text
function filesUnder(folder: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else if (/\.dxf$/i.test(name)) out.push(path);
  }
  return out;
}
const SAMPLES = process.env.DXF_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
const sampleFiles = existsSync(SAMPLES) ? filesUnder(SAMPLES) : [];
for (const file of sampleFiles) {
  const data = new Uint8Array(readFileSync(file));
  same("sample", data, new Map());
  same("sample text", new TextDecoder("utf-8", { fatal: false }).decode(data), new Map());
}

for (const [group, c] of Object.entries(counts)) {
  console.log(`     ${group}: ${c.compared} compared (${c.errors} refused by both), ${c.handed} handed to the TypeScript, ${c.diffs} different`);
  if (c.diffs > 0) failures++;
}
console.log(`     inputs: ${MADE} made-up files, ${cuts} cut or changed, ${hand.length} by hand, ${sampleFiles.length} samples`);
for (const [group, example] of Object.entries(firstHanded)) console.log(`     first hand-off in ${group}: ${JSON.stringify(example)}`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);
check(failures === 0, "parseDxf in the module agrees with read.ts's on every input");

// ---- index.ts's parseDxfWasm (operation 7, the flat path) gives read.ts's drawing -----------------------------------

let routed = 0;
let routedDiffs = 0;
let routedHanded = 0;
for (const text of [...made.slice(0, 200), ...sampleFiles.slice(0, 40).map((f) => new Uint8Array(readFileSync(f)))]) {
  let a: unknown;
  let b: unknown;
  try {
    const d = parseDxfWasm(text, new Map(), IMAGES);
    if (d === NO_WASM) {
      // a file the module hands to the TypeScript (a code page only the engine decodes): counted, not compared
      routed++;
      routedHanded++;
      continue;
    } else {
      if (!(d.hiddenLayers instanceof Set) || (d.layouts ?? []).some((l) => !(l.paper.hiddenLayers instanceof Set))) routedDiffs++;
      a = norm(d);
    }
  } catch (e) {
    a = `error ${(e as Error).message}`;
  }
  try {
    b = norm(parseDxf(text, new Map(), IMAGES));
  } catch (e) {
    b = `error ${(e as Error).message}`;
  }
  routed++;
  if (differ(a, b)) routedDiffs++;
}
check(routedDiffs === 0, `parseDxfWasm (flat) gives read.ts's drawing, with hidden layers as Sets (${routed - routedHanded} files compared, ${routedHanded} handed to the TypeScript)`);

// ---- a drawing with an xref (the module reads the xref file again, as dxfSource reads it) ---------------------------------

{
  const site = "  0\nSECTION\n  2\nHEADER\n  9\n$INSUNITS\n 70\n4\n  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n  8\n0\n 10\n0\n 20\n0\n 11\n5\n 21\n5\n  0\nPOINT\n  8\nA\n 10\n1\n 20\n2\n  0\nCIRCLE\n  8\n0\n 10\n3\n 20\n3\n 40\n2\n  0\nENDSEC\n  0\nEOF\n";
  const main = [
    "  0", "SECTION", "  2", "HEADER", "  9", "$INSUNITS", " 70", "4", "  0", "ENDSEC",
    "  0", "SECTION", "  2", "BLOCKS", "  0", "BLOCK", "  8", "0", "  2", "SITE", " 70", "4", " 10", "5", " 20", "5", " 30", "0", "  1", "site.dxf", "  0", "ENDBLK", "  0", "ENDSEC",
    "  0", "SECTION", "  2", "ENTITIES",
    "  0", "INSERT", "  8", "0", "  2", "SITE", " 10", "0", " 20", "0", " 30", "0", " 41", "2", " 42", "1", " 50", "30",
    "  0", "INSERT", "  8", "A", "  2", "SITE", " 10", "40", " 20", "0", " 30", "0", " 41", "1", " 42", "1", " 50", "0",
    "  0", "LINE", "  8", "A", " 10", "0", " 20", "0", " 30", "0", " 11", "9", " 21", "9", " 31", "0",
    "  0", "ENDSEC", "  0", "EOF",
  ].join("\n") + "\n";
  const xrefs = new Map([["SITE", dxfSource(site)]]);
  let xrefDiffs = 0;
  const d = parseDxfWasm(main, xrefs, new Map());
  if (d === NO_WASM) xrefDiffs++;
  else if (differ(norm(d), norm(parseDxf(main, xrefs, new Map())))) xrefDiffs++;
  check(xrefDiffs === 0 && d !== NO_WASM, "parseDxfWasm (flat) with an xref file gives read.ts's drawing");
}

// ---- timings ------------------------------------------------------------------------------------------------------------

function best(f: () => unknown, runs = 5): number {
  let t = Infinity;
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    f();
    t = Math.min(t, performance.now() - s);
  }
  return t;
}
fine = 0;
timing = true;
const big = makeFile(4000);
const largest = sampleFiles.map((f) => ({ f, n: statSync(f).size })).sort((x, y) => y.n - x.n)[0];
// the routed parseDxf (over WASM_MIN_ENTITY_BYTES, so the module) gives read.ts's drawing on the big file too
{
  const routedBig = norm(parseDxfRouted(big, new Map(), new Map()));
  const tsBig = norm(parseDxf(big, new Map(), new Map()));
  check(!differ(routedBig, tsBig), `the routed parseDxf on a ${(big.length / 1e6).toFixed(1)} MB file gives read.ts's drawing`);
}

const timed: [string, string | Uint8Array][] = [[`a made-up file of ${(big.length / 1e6).toFixed(1)} MB`, big]];
if (largest) timed.push([`the largest sample (${(largest.n / 1e6).toFixed(1)} MB)`, new Uint8Array(readFileSync(largest.f))]);
for (const [what, text] of timed) {
  const ts = best(() => parseDxf(text, new Map(), new Map()));
  if (parseDxfWasm(text, new Map(), new Map()) === NO_WASM) {
    console.log(`     ${what}: read.ts ${ts.toFixed(0)} ms, handed to the TypeScript by the module`);
    continue;
  }
  const rust = best(() => parseDxfWasm(text, new Map(), new Map()));
  console.log(`     ${what}: read.ts ${ts.toFixed(0)} ms, the module (flat) ${rust.toFixed(0)} ms`);
}

if (failures > 0) process.exitCode = 1;
