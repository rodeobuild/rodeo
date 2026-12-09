// Checks the file's objects and dxfSource of dxf.wasm (probe operations 60 to 69 in ../rust/src/source.rs) against the
// TypeScript: dxfSource whole (read.ts), each with* step alone (inDrawOrder, withUnderlays, withImages, withAcis, withClips,
// withMlineStyles), paperSourceOf, meshViewOf on each VIEW, and materialsOf with groupDefsOf, sunOf and materialOf. The
// same values to the bit, or the same error message. Run from web/:
//   npx tsx packages/dxf/src/dxfSourceWasm.check.ts </dev/null
// Made-up files (a seeded generator: SORTENTSTABLE draw orders, IMAGEDEF and underlay definitions, SPATIAL_FILTER clips
// through dictionaries, ACIS data in group 1 and 3 and in ACDSDATA, MLINE styles, GROUPs, SUNs, LAYOUTs with paper blocks
// and viewports, MATERIALs and VIEWs, with handles that point nowhere), the same files cut short and with values changed,
// and every public sample under DXF_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/dxf, recursively). A trap, a
// difference, or a message that differs fails. A hand-off to the TypeScript (HandedToTypeScript) is counted, not compared.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import {
  acdsOf,
  blocksOf,
  dxfSource,
  entriesOf,
  groupDefsOf,
  inDrawOrder,
  materialOf,
  materialsOf,
  meshViewOf,
  objectsByHandle,
  paperSourceOf,
  readPairs,
  sectionsOf,
  sunOf,
  tablesOf,
  withAcis,
  withClips,
  withImages,
  withMlineStyles,
  withUnderlays,
  type Entry,
  type PaperSource,
  type XrefSource,
} from "./read.ts";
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

const counts: Record<string, { compared: number; handed: number; diffs: number }> = {};
let firstDiff = "";
const firstHanded: Record<string, string> = {};

/** The TypeScript's result or message, and the module's on the same arguments (op, args as an array). */
function same(group: string, op: number, args: unknown[], ts: () => unknown): void {
  const c = (counts[group] ??= { compared: 0, handed: 0, diffs: 0 });
  let tsOut: { ok?: unknown; error?: string };
  try {
    tsOut = { ok: ts() };
  } catch (e) {
    tsOut = { error: (e as Error).message };
  }
  let rust: { ok?: unknown; error?: string; handed?: boolean };
  try {
    rust = { ok: wasm.strict(op, args) };
  } catch (e) {
    // a string with a lone surrogate cannot cross to WebAssembly: the module never sees it, as a hand-off
    if (e instanceof HandedToTypeScript || /unpaired surrogate/.test((e as Error).message)) rust = { handed: true };
    else if (e instanceof WebAssembly.RuntimeError) rust = { error: `TRAP ${e.message}` };
    else rust = { error: (e as Error).message };
  }
  c.compared++;
  if (rust.handed) {
    c.handed++;
    firstHanded[group] ??= JSON.stringify(args, (_k, v) => (v instanceof Uint8Array ? `bytes(${v.length})` : v)).slice(0, 300);
    return;
  }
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

// ---- the TypeScript side, in the module's shapes ----------------------------------------------------------------------

/** An entry as the module gives it: its type and pairs, and the fields the reading gave it, in that order. */
function entryNorm(e: Entry): Record<string, unknown> {
  const o: Record<string, unknown> = { type: e.type, pairs: e.pairs.map((p) => ({ code: p.code, value: p.value })) };
  if (e.data !== undefined) o.data = e.data;
  if (e.clip !== undefined) o.clip = e.clip.map((p) => ({ x: p.x, y: p.y }));
  if (e.mlineStyle !== undefined) o.mlineStyle = entryNorm(e.mlineStyle);
  return o;
}

function paperNorm(p: PaperSource): Record<string, unknown> {
  return {
    sheets: p.sheets.map((s) => ({
      name: s.name,
      tab: s.tab,
      paperMm: s.paperMm,
      width: s.width,
      height: s.height,
      entries: s.entries.map(entryNorm),
      viewports: s.viewports.map(entryNorm),
      layerNames: new Map(s.layerNames),
      ...(s.limits ? { limits: { min: { x: s.limits.min.x, y: s.limits.min.y }, max: { x: s.limits.max.x, y: s.limits.max.y } } } : {}),
    })),
    empty: p.empty,
    orphans: p.orphans,
  };
}

function sourceNorm(s: XrefSource): Record<string, unknown> {
  return {
    entities: s.entities.map(entryNorm),
    blocks: new Map([...s.blocks].map(([k, b]) => [k, { base: { x: b.base.x, y: b.base.y }, baseZ: b.baseZ, entries: b.entries.map(entryNorm) }])),
    tables: s.tables,
    insunits: s.insunits,
    xrefs: s.xrefs.map((x) => ({ name: x.name, path: x.path, overlay: x.overlay, base: { x: x.base.x, y: x.base.y } })),
    groups: s.groups ?? [],
    sun: s.sun ?? [],
    paper: s.paper ? paperNorm(s.paper) : undefined,
    materials: s.materials ?? new Map(),
  };
}

/** The file's sections, objects and table entries as the TypeScript reads them. */
function parts(text: string | Uint8Array) {
  const s = sectionsOf(readPairs(text));
  const objects = objectsByHandle(entriesOf(s.get("OBJECTS") ?? []));
  return { s, objects, entities: entriesOf(s.get("ENTITIES") ?? []), tables: entriesOf(s.get("TABLES") ?? []), acds: acdsOf(entriesOf(s.get("ACDSDATA") ?? [])) };
}

function stepTs(op: number, text: string | Uint8Array): unknown {
  const { objects, entities, acds } = parts(text);
  switch (op) {
    case 61:
      return inDrawOrder(entities, objects).map(entryNorm);
    case 62:
      return withUnderlays(entities, objects).map(entryNorm);
    case 63:
      return withImages(entities, objects).map(entryNorm);
    case 64:
      return withAcis(entities, acds).map(entryNorm);
    case 65:
      return withClips(entities, objects).map(entryNorm);
    case 66:
      return withMlineStyles(entities, objects).map(entryNorm);
    default:
      throw new Error(`no step ${op}`);
  }
}

function paperTs(text: string | Uint8Array): Record<string, unknown> {
  const { s, objects, entities, tables, acds } = parts(text);
  const blocks = blocksOf(withMlineStyles(withClips(withAcis(entriesOf(s.get("BLOCKS") ?? []), acds), objects), objects)).blocks;
  return paperNorm(paperSourceOf(objects, tables, entities, blocks, s.get("HEADER")));
}

function meshViewsTs(text: string | Uint8Array, mm: number): unknown {
  const { s } = parts(text);
  const tables = tablesOf(entriesOf(s.get("TABLES") ?? []), 1);
  return (tables.views ?? []).map((v) => meshViewOf(v, mm));
}

function materialsTs(text: string | Uint8Array): Record<string, unknown> {
  const { objects, entities, tables } = parts(text);
  const materials = materialsOf(objects);
  const layers = tablesOf(tables, 1).layers;
  const entityMaterials = entities.map((e) => {
    const name = (e.pairs.find((p) => p.code === 8)?.value ?? "").trim().toUpperCase();
    // the place has no ByBlock material, as the probe gives the module none
    return materialOf(e, layers.get(name), { byBlock: {} } as never, { materials } as never);
  });
  return {
    materials,
    groups: groupDefsOf(objects),
    sun: [...objects.values()].filter((o) => o.type === "SUN").map(sunOf),
    entityMaterials,
  };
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
const rand = prng(20261210);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));

const NUM_TEXT = ["0", "1", "2", "-1", "2.5", "0.5", "100", "-37.25", "1e3", "1E-7", "abc", "", "  7  ", "-0", "NaN", "Infinity", "400", "255", "256", "0x1F", "12abc", "1.5e400", "3", "45"];
/** A value of a group: mostly a number, sometimes odd text. */
const num = (): string => (rand() < 0.75 ? String(int(-400, 400) / pick([1, 4, 10])) : pick(NUM_TEXT));
const handle = (): string => pick([int(1, 4095).toString(16).toUpperCase(), int(1, 4095).toString(16), " 1f ", "A1", "ff", "0", "3E8", "BAD", "10"]);
const hexHandle = (): string => int(1, 0xfff).toString(16).toUpperCase();
const PATHS = ["a.png", "C:\\x\\B.JPG", " ", "img/c.tif", "plan.pdf", "dwg/ref.dwf", "sheet.dgn", "", "zz"];
const EXTRA_CODES = [10, 20, 30, 11, 21, 31, 12, 22, 32, 17, 27, 36, 16, 26, 40, 41, 42, 44, 45, 50, 51, 60, 62, 63, 67, 68, 69, 70, 71, 72, 73, 91, 92, 94, 140, 290, 310, 320, 330, 340, 347, 420, 421, 49, 6, 48, 370, 1, 2, 3, 9, 100, 102, 360, 331, 5, 8, 0.0];

/** The text of a file's pairs: code and value on their own lines, as ASCII DXF has them. */
const emit = (ps: [number, string][]): string => ps.map(([c, v]) => `${c}\n${v}\n`).join("");
const section = (name: string, body: string): string => emit([[0, "SECTION"], [2, name]]) + body + emit([[0, "ENDSEC"]]);

/** Random group pairs for an entity, plus the pairs it is given. */
function entity(kind: string, given: [number, string][]): [number, string][] {
  const ps: [number, string][] = [[0, kind]];
  if (rand() < 0.9) ps.push([5, handle()]);
  if (rand() < 0.9) ps.push([8, pick(["0", "LAY1", "lay1", " 0 ", "Walls"])]);
  for (let k = int(0, 6); k > 0; k--) ps.push([pick(EXTRA_CODES), rand() < 0.1 ? "{ACAD_XDICTIONARY" : num()]);
  return [...ps, ...given];
}

/** SAT text for an ACIS entity: group 1 lines (plain or ciphered) or group 3 lines, or none. */
function satPairs(): [number, string][] {
  const plain = ["400 0 1 0", "asmheader 220", "body $-1 $-1", "  2 3", "end"];
  const ciphered = ["\u007f\u0090\u0088", "~", "\u0001 ?"];
  const options: [number, string][][] = [
    [],
    [[1, pick(plain)], [1, pick(plain)]],
    [[1, pick(ciphered)], [3, pick(plain)]],
    [[1, pick(ciphered)], [1, "\u00ff\u0100"], [3, "\uD83D\uDE00"]],
    [[3, "1"], [1, "x"], [3, "\u0080\u009f"]],
  ];
  return pick(options);
}

/** A file: header variables, tables, blocks, entities and objects, some of each linked by handle, with the odd and missing ones too. */
function makeFile(): string {
  const handles: string[] = [];
  const h = (): string => {
    const x = hexHandle();
    handles.push(x);
    return x;
  };
  const anyHandle = (): string => (handles.length > 0 && rand() < 0.7 ? pick(handles) : handle());

  // OBJECTS first, so entities and tables can name them
  const objects: string[] = [];
  const matH = h();
  const groupDictH = h();
  const groupH = h();
  h(); // a handle no object takes
  const imgDefH = h();
  const pdfDefH = h();
  const mlineStyleH = h();
  const sunH = h();
  const filterDictH = h();
  const filterH = h();
  const xdicH = h();
  const rootH = h();
  const layoutBlockHs = [h(), h()];
  const solidH = h();
  if (rand() < 0.95) objects.push(emit([[0, "DICTIONARY"], [5, rootH], [3, "ACAD_GROUP"], [350, rand() < 0.9 ? groupDictH : handle()], [3, "ACAD_LAYOUT"], [350, h()]]));
  objects.push(emit([[0, "DICTIONARY"], [5, groupDictH], [3, "Grp A"], [350, rand() < 0.9 ? groupH : anyHandle()], [3, "Grp B"], [360, anyHandle()]]));
  objects.push(emit([[0, "GROUP"], [5, groupH], [300, "G"], ...Array.from({ length: int(0, 4) }, () => [340, anyHandle()] as [number, string])]));
  if (rand() < 0.8) objects.push(emit([[0, "SORTENTSTABLE"], [5, h()], ...Array.from({ length: int(0, 5) }, () => [[331, anyHandle()], [5, anyHandle()]] as [number, string][]).flat()]));
  if (rand() < 0.7) objects.push(emit([[0, "IMAGEDEF"], [5, imgDefH], [1, pick(PATHS)]]));
  if (rand() < 0.5) objects.push(emit([[0, pick(["PDFDEFINITION", "DWFDEFINITION", "DGNDEFINITION", "PDFDEFINITION"])], [5, pdfDefH], [1, pick(PATHS)], [2, pick(["Sheet1", "", " p2 "])]]));
  if (rand() < 0.6) objects.push(emit([[0, "MLINESTYLE"], [5, mlineStyleH], [2, "STD"], [70, num()], [49, num()], [62, num()], [6, "BYLAYER"], [420, num()], [49, num()], [6, "DASHED"]]));
  if (rand() < 0.6) objects.push(emit([[0, "SUN"], [5, sunH], [63, num()], [421, num()], [290, num()], [40, num()], [91, num()], [92, num()]]));
  if (rand() < 0.7) objects.push(emit([[0, "MATERIAL"], [5, matH], [1, pick(["Brick", "ByLayer", "ByBlock", "Global", " Glass "])], [3, pick(PATHS)], [71, num()], [72, num()], [91, num()], [140, num()]]));
  if (rand() < 0.95) objects.push(emit([[0, "DICTIONARY"], [5, xdicH], [3, "ACAD_FILTER"], [350, filterDictH], [3, "ACAD_XREC_ROUNDTRIP"], [360, h()]]));
  if (rand() < 0.95) objects.push(emit([[0, "DICTIONARY"], [5, filterDictH], [3, "SPATIAL"], [350, filterH]]));
  if (rand() < 0.95) {
    const fin = (): string => (rand() < 0.85 ? String(int(-60, 60)) : num());
    const corners = Array.from({ length: pick([0, 2, 2, 2, 3, 4]) }, () => [[10, fin()], [20, fin()]] as [number, string][]).flat();
    objects.push(emit([[0, "SPATIAL_FILTER"], [5, filterH], [102, "{ACAD_XDICTIONARY"], [360, xdicH], [102, "}"], [100, "AcDbFilter"], ...corners, [71, pick(["1", "0", "x"])], [40, "1"]]));
  }
  if (rand() < 0.4) objects.push(emit([[0, "DICTIONARY"], [5, h()], [3, "ACAD_XREC_ROUNDTRIP"], [350, h()]]));
  if (rand() < 0.4) objects.push(emit([[0, "XRECORD"], [5, anyHandle()], [1, pick(["ACAD_INVERTEDCLIP_ROUNDTRIP", "x"])]]));
  for (const lh of layoutBlockHs) {
    if (rand() < 0.85) {
      objects.push(
        emit([
          [0, "LAYOUT"],
          [5, h()],
          ...(rand() < 0.5 ? ([[100, "AcDbPlotSettings"], [1, "PageName"]] as [number, string][]) : []),
          [100, "AcDbLayout"],
          [1, pick(["Layout1", "Model", "model", " Sheet ", "Layout2"])],
          [330, rand() < 0.9 ? lh : anyHandle()],
          [71, num()],
          [72, num()],
          [73, num()],
          [44, num()],
          [45, num()],
          [10, num()],
          [20, num()],
          [11, num()],
          [21, num()],
        ]),
      );
    }
  }
  if (rand() < 0.8) objects.push(emit([[0, "ACDSDATA_HEAD"], [5, h()]]));
  if (rand() < 0.8) objects.push(emit([[0, "XRECORD"], [5, h()], [330, solidH]]));

  // TABLES: layers with materials, views, block records (the layouts' paper blocks among them)
  const tables: string[] = [];
  for (let k = int(0, 4); k > 0; k--) tables.push(emit([[0, "LAYER"], [5, h()], [2, pick(["0", "Walls", "walls", " Glass "])], [62, num()], [370, num()], [347, rand() < 0.7 ? matH : anyHandle()], [70, num()], [420, num()]]));
  for (let k = int(0, 3); k > 0; k--) {
    const nm = pick(["Top", "TOP", "*Paper_Space", "*Paper_Space0", "Front", "*model_space"]);
    tables.push(emit([[0, "BLOCK_RECORD"], [5, rand() < 0.8 ? pick(layoutBlockHs) : h()], [2, nm]]));
  }
  for (let k = int(0, 3); k > 0; k--) tables.push(emit([[0, "VIEW"], [2, pick(["Plan", "Front", "3D", "Plan"])], [40, num()], [41, num()], [10, num()], [20, num()], [11, num()], [21, num()], [31, num()], [12, num()], [22, num()], [32, num()], [42, num()], [50, num()], [71, num()]]));
  const tablesBody = tables.map((t) => t).join("");

  // BLOCKS: plain blocks, xrefs (70 with 4 or 8) and an odd entity or two
  const blocks: string[] = [];
  for (let k = int(0, 3); k > 0; k--) {
    const flags = pick(["0", "4", "8", "12", "1"]);
    const inner: [number, string][][] = [];
    for (let j = int(0, 3); j > 0; j--) inner.push(entity(pick(["LINE", "INSERT", "IMAGE", "3DSOLID", "MLINE", "PDFUNDERLAY"]), [[340, anyHandle()], ...satPairs()]));
    blocks.push(emit([[0, "BLOCK"], [5, h()], [2, pick(["B1", "b1", "*Paper_Space", "XR", "Odd"])], [70, flags], [1, pick(PATHS)], [10, num()], [20, num()], [30, num()]]) + inner.map(emit).join("") + emit([[0, "ENDBLK"]]));
  }

  // ENTITIES: a mix of every kind the slice reads, with paper-space ones owned by layout blocks
  const ents: string[] = [];
  const kinds = ["LINE", "INSERT", "INSERT", "INSERT", "IMAGE", "PDFUNDERLAY", "DWFUNDERLAY", "DGNUNDERLAY", "MLINE", "MLINE", "3DSOLID", "REGION", "BODY", "SURFACE", "VIEWPORT", "VIEWPORT", "ATTRIB", "VERTEX", "SEQEND", "TEXT", "LWPOLYLINE", "CIRCLE", "PLANESURFACE", "NURBSURFACE"];
  for (let k = int(0, 12); k > 0; k--) {
    const kind = rand() < 0.03 ? pick(["LEADER", "MULTILEADER"]) : pick(kinds);
    const given: [number, string][] = [];
    if (rand() < 0.5) given.push([340, rand() < 0.8 ? pick([imgDefH, pdfDefH, mlineStyleH, solidH, anyHandle()]) : handle()]);
    if (rand() < 0.3) given.push([347, rand() < 0.6 ? matH : anyHandle()]);
    if (rand() < 0.3) given.push([102, "{ACAD_XDICTIONARY"], [360, rand() < 0.7 ? xdicH : anyHandle()]);
    if (kind === "VIEWPORT") {
      // mostly shown (status and sizes above zero), so the sheets get viewports
      const shown = () => (rand() < 0.8 ? String(int(1, 300)) : num());
      given.push([68, rand() < 0.8 ? String(int(1, 3)) : num()], [69, pick(["1", "2", "-1", "0", "3", "2"])], [41, shown()], [45, shown()], [40, shown()], [12, num()], [22, num()], [17, num()], [27, num()], [16, num()], [26, num()], [36, rand() < 0.8 ? "1" : num()], [51, num()], [331, handle()]);
    }
    if (kind === "INSERT" && rand() < 0.6) given.push([102, "{ACAD_XDICTIONARY"], [360, xdicH], [102, "}"]);
    if (rand() < 0.4) given.push([67, "1"], [330, pick(layoutBlockHs)]);
    if (kind === "MLINE" && rand() < 0.5) given.push([340, mlineStyleH]);
    if (rand() < 0.4) given.push(...satPairs());
    ents.push(emit(entity(kind, given)));
  }

  // ACDSDATA: records with an ASM_Data column of hex, sometimes split or odd
  const acds: string[] = [];
  for (let k = int(0, 3); k > 0; k--) {
    const hex = Array.from({ length: int(0, 4) }, () => pick(["0A1F", "ff", "zz", "1", "", "2A3b", "4"]));
    acds.push(emit([[0, "ACDSRECORD"], [2, pick(["ASM_Data", "Other"])], [320, rand() < 0.8 ? solidH : anyHandle()], ...hex.map((x): [number, string] => [310, x])]));
  }

  const headerVars = emit([[9, "$INSUNITS"], [70, pick(["1", "4", "0", "99"])]]) + (rand() < 0.5 ? emit([[9, "$LTSCALE"], [40, num()]]) : "") + (rand() < 0.5 ? emit([[9, "$PLIMMIN"], [10, num()], [20, num()]]) : "") + (rand() < 0.5 ? emit([[9, "$PLIMMAX"], [10, num()], [20, num()]]) : "");
  let out = emit([[0, "SECTION"], [2, "HEADER"]]) + headerVars + emit([[0, "ENDSEC"]]);
  if (rand() < 0.95) out += section("TABLES", tablesBody + emit([[0, "ENDTAB"]]));
  if (rand() < 0.9) out += section("BLOCKS", blocks.join(""));
  if (rand() < 0.95) out += section("ENTITIES", ents.join(""));
  if (rand() < 0.9) out += section("OBJECTS", objects.join(""));
  if (rand() < 0.5) out += section("ACDSDATA", acds.join(""));
  return out + emit([[0, "EOF"]]);
}

/** The file cut short or with values changed (a handle or number replaced, a line dropped). */
function mutate(text: string): string {
  const r = rand();
  if (r < 0.25) return text.slice(0, int(0, text.length));
  const lines = text.split("\n");
  const at = int(0, lines.length - 1);
  if (r < 0.5) lines.splice(at, 1);
  else if (r < 0.75) lines[at] = pick(["0", "-0", "ABC", "1e400", "", "\uD800", "  2  ", "340", "102", "{ACAD_XDICTIONARY"]);
  else lines[at] = `${int(0, 400)}`;
  return lines.join("\n");
}

// ---- the checks -------------------------------------------------------------------------------------------------------

const MM = [1, 25.4, 0.001];
function runAll(group: string, text: string | Uint8Array): void {
  same(`${group} dxfSource`, 60, [text], () => sourceNorm(dxfSource(text)));
  for (const op of [61, 62, 63, 64, 65, 66]) same(`${group} step ${op}`, op, [text], () => stepTs(op, text));
  same(`${group} paperSourceOf`, 67, [text], () => paperTs(text));
  for (const mm of MM) same(`${group} meshViewOf`, 68, [text, mm], () => meshViewsTs(text, mm));
  same(`${group} materialsOf`, 69, [text], () => materialsTs(text));
}

const MADE = 600;
const made: string[] = [];
for (let i = 0; i < MADE; i++) made.push(makeFile());
// what the made-up files reach (read by the TypeScript): the branches the comparison has to cover
const reach = { clips: 0, acis: 0, mlineStyles: 0, sheets: 0, sheetViewports: 0, groups: 0, suns: 0, materials: 0, views: 0, images: 0, underlays: 0, xrefs: 0, redrawn: 0, paperEntries: 0 };
for (const text of made) {
  let s: XrefSource;
  try {
    s = dxfSource(text);
  } catch {
    continue;
  }
  const all = [...s.entities, ...[...s.blocks.values()].flatMap((b) => b.entries)];
  reach.clips += all.filter((e) => e.clip !== undefined).length;
  reach.acis += all.filter((e) => e.data !== undefined).length;
  reach.mlineStyles += all.filter((e) => e.mlineStyle !== undefined).length;
  reach.images += all.filter((e) => e.type === "IMAGE" && e.pairs.some((p) => p.code === 1)).length;
  reach.underlays += all.filter((e) => /UNDERLAY$/.test(e.type) && e.pairs.some((p) => p.code === 1)).length;
  reach.sheets += s.paper?.sheets.length ?? 0;
  reach.sheetViewports += (s.paper?.sheets ?? []).reduce((n, sh) => n + sh.viewports.length, 0);
  reach.paperEntries += (s.paper?.sheets ?? []).reduce((n, sh) => n + sh.entries.length, 0);
  reach.groups += s.groups?.length ?? 0;
  reach.suns += s.sun?.length ?? 0;
  reach.materials += s.materials?.size ?? 0;
  reach.views += s.tables.views?.length ?? 0;
  reach.xrefs += s.xrefs.length;
  const raw = parts(text).entities;
  reach.redrawn += s.entities.length !== raw.length || s.entities.some((e, i) => e.type !== raw[i]!.type || e.pairs.length !== raw[i]!.pairs.length) ? 1 : 0;
}
console.log(`     made-up files reach: ${JSON.stringify(reach)}`);
for (const text of made) runAll("made-up", text);
let cuts = 0;
for (const text of made) {
  for (let k = 0; k < 2; k++) {
    const cut = mutate(text);
    cuts++;
    runAll("cut or changed", cut);
  }
}

// a few by hand: the SORTENTSTABLE order, the paper sheets with and without layouts, an empty file, text with no sections
const hand = [
  "  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n  5\nA\n  0\nLINE\n  5\n1F\n  0\nENDSEC\n  0\nEOF\n",
  "  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n  5\n10\n  0\nENDSEC\n  0\nSECTION\n  2\nOBJECTS\n  0\nSORTENTSTABLE\n  5\nFF\n331\n10\n  5\n2\n  0\nENDSEC\n  0\nEOF\n",
  "  0\nSECTION\n  2\nHEADER\n  9\n$PLIMMAX\n 10\n420\n 20\n297\n  9\n$PLIMMIN\n 10\n0\n 20\n0\n  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n  0\nVIEWPORT\n  5\n3\n  8\n0\n 67\n1\n330\nB\n 68\n1\n 69\n2\n 41\n100\n 45\n50\n  0\nENDSEC\n  0\nEOF\n",
  "",
  "no sections here",
  "  0\nSECTION\n  2\nENTITIES\n  0\nENDSEC\n",
];
for (const text of hand) runAll("hand-made", text);

// the public samples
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
  runAll("sample", data);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(data);
  runAll("sample text", text);
}

// ---- report -------------------------------------------------------------------------------------------------------------

for (const [group, c] of Object.entries(counts)) {
  console.log(`     ${group}: ${c.compared} compared, ${c.handed} handed to the TypeScript, ${c.diffs} different`);
  if (c.diffs > 0) failures++;
}
console.log(`     inputs: ${MADE} made-up files, ${cuts} cut or changed, ${hand.length} by hand, ${sampleFiles.length} samples`);
for (const [group, example] of Object.entries(firstHanded)) console.log(`     first hand-off in ${group}: ${example}`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);
check(failures === 0, `dxfSource and the file's objects (ops 60 to 69) agree with the TypeScript on every input`);
if (failures > 0) process.exitCode = 1;
