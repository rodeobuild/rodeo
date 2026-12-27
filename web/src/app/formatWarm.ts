// Readies a format package's WebAssembly for its first call while the user is choosing: a picker, the File › Export
// submenu or an export dialog is open, or files are being dragged over the window. A module's first call pays for
// compiling the code it reaches (V8 compiles each function the first time it runs, on the thread that runs it): 1.6 to
// 5 ms on a tiny input in Chromium, more than the TypeScript takes, which kept small files and drawings in TypeScript.
// Warming runs the package's warm-up calls (WasmSlot.warmWith) over and over for WARM_HOT_MS (format's warmModule) on a
// worker's instance of the compiled module, whose code the page's instance shares, optimised code included (V8 optimises
// a function that has run a while, in the background, and keeps it with the compiled module); then once more here in an
// idle moment (0.7 to 1.1 ms: the engine's wrappers, wasm.ts's coders and the package's own TypeScript around the call),
// and marks the module hot (WasmSlot.hot). The package's gate then sends small inputs to the module too (WasmSlot.warm
// and hot: every size for KML and shapefiles, from 4 KB of entities for DXF, glTF every scene with a mesh, PLY binary and
// text from 27 numbers (2026-12-15), GeoJSON from 2,000 characters instead of 600,000). Measured in Chromium 156 (2026-12-14, a fresh
// browser a sample): a one-line DXF 0.09 ms warmed against 4.96 cold and the TypeScript's 1.16; one KML triangle 0.07
// against 1.57 and 0.20. In Node (fresh processes): GeoJSON's 10 features 0.25 ms warmed against 0.89 cold and read.ts's
// 0.92 (geojsonRoute.check.ts); glTF's one small mesh 0.20 ms warmed against 2.0 cold and the TypeScript's 0.36
// (gltfExportRoute.check.ts). CityJSON goes to its module at every size, warm or not; warming takes its first call on a
// small file from 4.5 ms to 0.24 (read.ts 9.7).
// STEP and IGES share step.wasm and one warm-up (write.ts), run while either export asks its options: one box 0.1 ms
// warmed against the TypeScript's 1.4 (STEP) and 0.2 against 2.0 (IGES); unwarmed, the module only wins from 20,000
// and 12,000 mesh numbers. IFC's writer warms while Export IFC asks its version: a public sample of 1,548 mesh numbers
// 0.83 ms warmed against 5.8 cold and the TypeScript's 4.6 (Node 22).
// Worksheets (CSV and TSV read and written, readWorksheetFile's CSV, the workbook export's number test) go to the
// module at every size once warm (the number test from 16 cells), from 800 to 10,000 rows cold: in Node 22
// (worksheetRoute.check.ts) 10 rows of CSV parse in 0.10 ms warmed against 0.14 cold and read.ts's 0.15, and a 10-row
// CSV file reads in 0.26 against read.ts's 0.43.
// The other readers' modules (PREPARED: PDF, Archicad, Revit, SVG, the mesh formats…) have no warm-up calls; they are
// only fetched and compiled ahead (formatWasm.ts's prepareModule), at the same moments and by the same rules: the formats
// opened lately while File > Open's picker is open or files are dragged in, the one a File > Import picker asks for, and
// the ones a dragged file's type names. withWasm then starts the package with that compiled module, and the Archicad and
// Revit import workers are handed it. In Chromium (2026-12-14, a fresh browser context a run, 1.5 s with the picker open,
// medians of 5), from the file chosen to the reader's answer, unwarmed against warmed: a 1 MB public DWG 357 ms against 38
// on a 50 Mbit/s line (47 against 37 served locally), a public PDF 387 against 25 (32 against 28), an 8 MB public Archicad
// project made into a drawing in its worker 885 against 426 (148 against 133). The warm-up takes 3.6 to 5.2 ms of the
// page's main thread in all (Chromium's TaskDuration), and no task over 50 ms: the fetch and compile run off it.
// vwx.wasm is warmed once a drawing is shown instead (warmDrawingReads, below): its reads of a held drawing need the
// drawing copied in too. The largest public Marionette sample's networks then take 8.0 ms on their first call in
// Chromium against the TypeScript's 85 and the unwarmed module's 20.

import { letGoOfIdleMemory, type WasmSlot } from "@rodeo.build/format";
import type { Model } from "@rodeo.build/vwx/model";
import type { WarmDrawing } from "@rodeo.build/vwx/warm";
import { prepareModule, withWasm } from "./formatWasm.ts";
import { warmRhinoAside } from "./rhinoRead.ts";
import type { WarmReply, WarmRequest } from "./formatWarm.worker.ts";

/** The packages whose modules can be warmed, by the name formatWasmUrls.ts gives each, and how each is loaded. */
const PACKAGES: Record<string, () => Promise<object>> = {
  dxf: () => import("@rodeo.build/dxf"),
  kml: () => import("@rodeo.build/kml"),
  shapefile: () => import("@rodeo.build/shapefile"),
  gltf: () => import("@rodeo.build/gltf"),
  ply: () => import("@rodeo.build/ply"),
  // the Collada reader's module and its writer's warm-up (op 4: write.ts), as PLY and glTF are (once in PREPARED)
  collada: () => import("@rodeo.build/collada"),
  // the DWG reader's module and its warm-up (op 3 on warm.ts's made-up drawing: read.ts), so a DWG of 32 KB or more, and one
  // with xrefs, reads in the module once chosen (before, only prepared: op 3 stayed cold, so below 2 MB, or with xrefs, the
  // TypeScript read it)
  dwg: () => import("@rodeo.build/dwg"),
  // the codecs' XML reads (parseXml op 600, decodeEntities op 601), which route only once warm: warmed at start (main.ts)
  codecs: () => import("@rodeo.build/codecs"),
  geojson: () => import("@rodeo.build/geojson"),
  cityjson: () => import("@rodeo.build/cityjson"),
  // the STEP and IGES writers (one module, one warm-up: write.ts)
  step: () => import("@rodeo.build/step"),
  // the Revit reader's readRevit (op 41: warm.ts's made-up families and projects) and revitBuilding (op 70: warm.ts's made-up
  // building read); a .rvt or .rfa warms it as "revit", which also prepares the modules its import worker is handed (PREPARED)
  rvt: () => import("@rodeo.build/rvt/warm"),
  // the IFC writer (its warm-up: write.ts)
  ifc: () => import("@rodeo.build/ifc/write"),
  // the SketchUp writer (its warm-up: write.ts; the 2017 export takes the module only once warm)
  skp: () => import("@rodeo.build/skp"),
  // the STL reader's and writers' module and its warm-up (write.ts: a made-up mesh through operations 1 to 3), so a model
  // read or written after the file is chosen runs compiled code, and the count's first call wins from 1,000 triangles
  stl: () => import("@rodeo.build/stl"),
  worksheet: () => import("@rodeo.build/worksheet"),
  // the GDTF file writer and reader (their warm-up: write.ts; the MVR export's gdtfFile, and parseGdtf once warm)
  gdtf: () => import("@rodeo.build/gdtf"),
  // the MVR reader (its rig read as a mesh, and the scene read for the placing)
  mvr: () => import("@rodeo.build/mvr"),
  // the EPS and EMF page writers (their warm-up: eps/src/write.ts, emf/src/write.ts; warmExports runs them when File >
  // Export opens), so the first Export EPSF or EMF finds its writer compiled and wins at every size
  // the SVG writer (its warm-up: svg/src/write.ts, op 40 on a made-up gather; warmExports runs it when File > Export opens),
  // under its own name: "svg" stays the reader, a PREPARED format a dragged or chosen .svg prepares
  svgWrite: () => import("@rodeo.build/svg/write"),
  // the DXF writer (its warm-up: dxf/src/write.ts, op 151 on warmWrite.ts's made-up gather; warmExports runs it when File >
  // Export opens), under its own name: "dxf" is the reader's (a picker or a dragged .dxf), whose warm-up runs both parts
  // once the package is loaded whole; this loads only the writer
  dxfWrite: () => import("@rodeo.build/dxf/write"),
  eps: () => import("@rodeo.build/eps/write"),
  emf: () => import("@rodeo.build/emf/write"),
  // the Sweet Home 3D reader's module, and its yUpModel (op 2, read.ts's warm-up: routed from 10,000 triangles, so the
  // module's start-up is paid here, before a model of that size is read)
  sh3d: () => import("@rodeo.build/sh3d"),
  // the FBX reader's module and its warm-up (index.ts: parseFbx, the editor's read, and operation 2 on a made-up mesh), so
  // an FBX read after the file is chosen runs compiled code (before, the module was only fetched and compiled ahead)
  fbx: () => import("@rodeo.build/fbx"),
  // the Allplan reader's module and its warm-up (index.ts: parseAllplan on warm.ts's made-up drawing), so a small .ndw read
  // after the file is chosen doesn't pay the first call's compile (cold, under about 10 prisms, the module lost about 1 ms)
  allplan: () => import("@rodeo.build/allplan"),
  // the raster module's warm-up (warm.ts: one made-up call per routed adjustment and selection op: desaturate, equalize,
  // gradient map, colour balance, polygon, colour range, gradientOf, transform, turn), so the first Adjustment or
  // selection on a picture runs compiled code
  raster: () => import("@rodeo.build/raster/warm"),
};

/**
 * How long a package's warm-up runs hot in its worker (warmModule's ms), where it is longer than the default (format's
 * WARM_HOT_MS, 20 ms). raster's whole-picture ops are large loops: V8 optimises them in the background, and a call that
 * starts before it has finished runs the compiled code. Measured 2026-12-19, 2048², Node: equalize's first call 175 ms
 * after 20 ms of warm-up, 91 ms after 1.5 s (its warm median 84 to 89); gradientMap 109 after 1 s, 67 after 2 s (against
 * the TypeScript's 75 to 79). The worker's time is off the page's thread; inWorker's wait is 10 s.
 */
const HOT_MS: Readonly<Record<string, number>> = { raster: 2000 };

/**
 * The readers whose modules are only fetched and compiled ahead (formatWasm.ts's prepareModule: no warm-up calls, the
 * package's code not loaded into the page), by format, with the modules each one's import starts (formatWasmUrls.ts's
 * names). A reader that runs in a worker (Archicad, Revit) is handed the page's compiled modules. Their first open
 * otherwise fetches and compiles them after the file is chosen: archicad.wasm is 2.7 MB, pdf.wasm 1.9, dwg.wasm 1.7.
 */
export const PREPARED: Readonly<Record<string, readonly string[]>> = {
  pdf: ["pdf"],
  archicad: ["archicad"],
  revit: ["rvt", "gltf"],
  svg: ["svg"],
  dwf: ["dwf"],
  hpgl: ["hpgl"],
  obj: ["obj"],
  "3ds": ["3ds"],
  "3mf": ["3mf"],
  blend: ["blend"],
  usd: ["usd"],
  rhino: ["rhino"],
  e57: ["e57"],
};

/** The package (or PREPARED format) each file extension is read by, for the formats warmed. */
const BY_EXTENSION: Record<string, string> = {
  dxf: "dxf",
  kml: "kml",
  kmz: "kml",
  shp: "shapefile",
  glb: "gltf",
  gltf: "gltf",
  ply: "ply",
  geojson: "geojson",
  geojsonl: "geojson",
  geojsons: "geojson",
  cityjson: "cityjson",
  csv: "worksheet",
  tsv: "worksheet",
  dif: "worksheet",
  slk: "worksheet",
  sylk: "worksheet",
  xlsx: "worksheet",
  xlsm: "worksheet",
  dwg: "dwg",
  pdf: "pdf",
  pln: "archicad",
  pla: "archicad",
  tpl: "archicad",
  rvt: "revit",
  rfa: "revit",
  svg: "svg",
  svgz: "svg",
  dwf: "dwf",
  dwfx: "dwf",
  plt: "hpgl",
  hpgl: "hpgl",
  hpg: "hpgl",
  hgl: "hpgl",
  sh3d: "sh3d",
  obj: "obj",
  fbx: "fbx",
  ndw: "allplan",
  stl: "stl",
  "3ds": "3ds",
  dae: "collada",
  skp: "skp",
  "3mf": "3mf",
  blend: "blend",
  usd: "usd",
  usda: "usd",
  usdc: "usd",
  usdz: "usd",
  "3dm": "rhino",
  e57: "e57",
};

/** The format a dragged file's type says it is, for the types that say (a drag shows the types, not the names). */
const BY_TYPE: Record<string, string> = { "application/pdf": "pdf", "image/svg+xml": "svg", "image/vnd.dwg": "dwg", "application/acad": "dwg", "application/x-dwg": "dwg", "model/stl": "stl", "model/obj": "obj", "model/vnd.collada+xml": "collada", "model/3mf": "3mf", "model/vnd.usdz+zip": "usd" };

const warming = new Map<string, Promise<boolean>>();
/** The packages warmFormat has finished warming. */
const warmed = new Set<string>();
/** A worker gets this long to answer before warming gives up on it (the module is then warmed by its first real call). */
const WORKER_WAIT_MS = 10_000;

/** Resolves when the page is idle (within half a second). */
function idle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 500 });
    else setTimeout(resolve, 0);
  });
}

/** Runs the warm-up calls on a worker's instance of `module`: whether they all ran. */
function inWorker(module: WebAssembly.Module, calls: [number, Uint8Array][], ms?: number): Promise<boolean> {
  if (typeof Worker !== "function") return Promise.resolve(false);
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./formatWarm.worker.ts", import.meta.url), { type: "module" });
    } catch {
      resolve(false);
      return;
    }
    const done = (ran: boolean): void => {
      clearTimeout(timer);
      worker.terminate();
      resolve(ran);
    };
    const timer = setTimeout(() => done(false), WORKER_WAIT_MS);
    worker.onmessage = (e: MessageEvent<WarmReply>) => done(e.data.ran);
    worker.onerror = () => done(false);
    const request: WarmRequest = ms === undefined ? { module, calls } : { module, calls, ms };
    worker.postMessage(request);
  });
}

/**
 * Starts the package `name`'s module (as withWasm does) and warms it, once: resolves true when its warm-up calls have run
 * on a worker and here. Never blocks the page for more than a ms or so in one go: the module is fetched and compiled
 * asynchronously, its calls compiled on the worker, and the calls run here (their code compiled by then) when idle.
 */
/**
 * The module a writer's warm-up starts, for the names that are not a module's own (formatWasmUrls.ts names the modules):
 * a writer warmed under its own name (so the reader's name stays the reader's) runs on its package's one module. Without
 * this, withWasm found no module named "svgWrite" and the warm-up gave up unless the module had been started already.
 */
const MODULE_OF: Readonly<Record<string, string>> = { svgWrite: "svg", dxfWrite: "dxf" };

export function warmFormat(name: string): Promise<boolean> {
  // a Rhino file's worker starts while it is chosen (rhinoRead.ts), so its code is loaded when the file is read
  if (name === "rhino") warmRhinoAside();
  // Revit: its reader's module warmed (as "rvt"), and the modules its import worker is handed prepared (as "revit")
  // (the warm-up is best effort: without a worker it gives false, and the module is still prepared)
  if (name === "revit") return Promise.all([warmFormat("rvt"), prepareFormat(name)]).then(([, prepared]) => prepared);
  const load = PACKAGES[name];
  if (!load) return PREPARED[name] ? prepareFormat(name) : Promise.resolve(false);
  let w = warming.get(name);
  if (!w) {
    w = (async () => {
      const slot = ((await withWasm(load(), MODULE_OF[name] ?? name)) as { wasm?: WasmSlot }).wasm;
      const module = slot?.module();
      if (!slot || !module) return false;
      await idle();
      const calls = slot.warmCalls();
      if (calls.length === 0 || !(await inWorker(module, calls, HOT_MS[name]))) return false;
      slot.markWarm(module, true);
      await idle();
      slot.warmHere();
      warmed.add(name);
      return true;
    })().catch(() => false);
    warming.set(name, w);
  }
  return w;
}

/**
 * Fetches and compiles the modules a PREPARED format's reader starts with, once, in an idle moment: resolves true when they
 * are compiled. The fetch and WebAssembly.compile are asynchronous, so the page is never held up more than a moment.
 */
function prepareFormat(name: string): Promise<boolean> {
  let w = warming.get(name);
  if (!w) {
    w = (async () => {
      await idle();
      const modules = await Promise.all((PREPARED[name] ?? []).map((m) => prepareModule(m)));
      if (!modules.every((m) => m instanceof WebAssembly.Module)) return false;
      warmed.add(name);
      return true;
    })().catch(() => {
      warming.delete(name);
      return false;
    });
    warming.set(name, w);
  }
  return w;
}

/** The format a file of this name is warmed as (its PACKAGES or PREPARED name), if any. */
export function formatOfFile(fileName: string): string | undefined {
  return packageOf(fileName);
}

/** The modules (formatWasmUrls.ts's names) warming the format `name` fetches and compiles, or warms with its calls. */
export function modulesOfFormat(name: string): readonly string[] {
  return PACKAGES[name] ? [name] : (PREPARED[name] ?? []);
}

/** Warms the readers of the formats dragged files' types name (BY_TYPE), as files come in over the window. */
export function warmFormatsOfTypes(types: readonly string[]): void {
  for (const t of types) {
    const name = BY_TYPE[t.toLowerCase()];
    if (name) void warmFormat(name);
  }
}

/** Whether the package `name`'s module has been warmed (warmFormat has finished). */
export function formatWarmed(name: string): boolean {
  return warmed.has(name);
}

/**
 * Warms the model writers that have a module, for File › Export's submenu opening: glTF, whose export asks nothing
 * before it writes (so has no dialog to warm during), PLY and Collada, and the EPS and EMF page writers.
 */
export function warmExports(): void {
  void warmFormat("gltf");
  void warmFormat("ply");
  void warmFormat("collada");
  void warmFormat("eps");
  void warmFormat("emf");
  void warmFormat("svgWrite");
  void warmFormat("dxfWrite");
}

/** Warms the package that reads a file of this name, if it is one PACKAGES warms. */
export function warmFormatOf(fileName: string): void {
  const name = packageOf(fileName);
  if (name) void warmFormat(name);
}

function packageOf(fileName: string): string | undefined {
  // CityJSON by its double extension (a bare .json may be GeoJSON, CityJSON or neither, so it warms nothing)
  if (/\.city\.jsonl?$/i.test(fileName)) return "cityjson";
  const ext = /\.([^./\\]+)$/.exec(fileName)?.[1]?.toLowerCase();
  return ext ? BY_EXTENSION[ext] : undefined;
}

const RECENT_KEY = "openvwx.recentFormats";
const RECENT_MAX = 3;

/** Notes that a file of this name was opened or imported, so a later picker or drag warms its reader (warmRecentFormats). */
export function noteFormatOpened(fileName: string): void {
  const name = packageOf(fileName);
  if (!name) return;
  try {
    const recent = recentFormats().filter((n) => n !== name);
    recent.unshift(name);
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent.slice(0, RECENT_MAX)));
  } catch {
    // no storage: nothing is warmed ahead
  }
}

function recentFormats(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && (n in PACKAGES || n in PREPARED)) : [];
  } catch {
    return [];
  }
}

/**
 * Warms the readers of the formats the user has opened lately (noteFormatOpened), for a moment a file is about to come
 * in: File > Open's picker, or files dragged over the window. Nothing for a user who has opened none of them.
 */
export function warmRecentFormats(): void {
  for (const name of recentFormats()) void warmFormat(name);
}

/**
 * The formats the start screen warms at idle (warmStartFormats): the three most recent (noteFormatOpened), or, for a user
 * with none, vwx, dwg and dxf, the readers of what most files are.
 */
export function startFormats(): readonly string[] {
  const recent = recentFormats();
  return recent.length > 0 ? recent : ["vwx", "dwg", "dxf"];
}

/**
 * Warms startFormats() once the start screen is up and the page idle (never before the first paint): the modules are
 * compiled and warmed before the user drops or picks a file, so its read runs warm (the cold route only while a warm-up
 * is still running). warmFormat keeps one promise per format, so a format warmed or being warmed is not warmed again.
 */
export function warmStartFormats(): void {
  void idle().then(() => {
    for (const name of startFormats()) void (name === "vwx" ? warmVwx() : warmFormat(name));
  });
}

// ---- a drawing's reads in vwx.wasm ----------------------------------------------------------------------------------
//
// vwx.wasm reads a drawing it holds (the Model's mirror, HeldMirror) faster than the TypeScript warm, but its first call
// compiles the code it reaches (1.5 to 5 ms), which kept those reads in TypeScript. Once a drawing is shown, in idle
// moments: vwx's made-up drawing is made a few edits at a time (warm.ts's makeWarmDrawing, about 20 ms in all, 0.5 to 4
// a step), its warm-up calls run on a worker's instance of the module (WARM_HOT_MS) and once here (warmHere), then in a
// moment of its own the edits a held copy keeps its tree through, each followed by a read (warmEdits: op 705's patch and
// shift paths, about 7 ms), and the module is marked warm and hot; once a page. Then, for a drawing with Marionette formats, the module is given a copy
// of it a piece at a time (Model.heldMirrorInSteps, HELD_STEP_BYTES a piece) and builds its tree (HeldMirror.build), so
// marionette.ts's gates send it the Marionette reads (vwxWarmRoute.check.ts has the numbers). Nothing runs while the
// drawing is being opened or drawn, a step never starts with less than IDLE_SPARE_MS of an idle moment left (but the
// first of each moment), and a drawing put behind another stops being copied (what was sent is let go). The copy waits
// for true idle moments (no timeout), and a drawing of more than QUIET_COPY_BYTES of records is copied only in moments
// that start with QUIET_MS free (the page doing nothing): the module's memory grows as it takes the copy, and V8 counts
// that growth, so about every 64 MB of it brings a full collection of the page's heap within a piece (31 ms with an
// 84 MB heap for the largest public sample, 51 MB of records, twice; 4.5 ms once for one of 25 MB; none at 15 MB).
//
// After edits. An edit sends the module only the records it changed (Model.rebuild → HeldMirror.sync, op 705: 0.01 to
// 0.03 ms in the module), and the module lets go of its tree and Doc of the drawing then (held_doc.rs keeps the old one
// aside, to be freed by the next build, so the edit doesn't pay for freeing it). Until the tree is built again the
// Marionette reads go to the TypeScript, and the first held export (PDF, SVG, DXF, the EPSF and metafile page) or
// recalculateWorksheets in the module builds it in its own call. So the drawing's edits are followed (warmDrawingReads
// listens to its session): once none has come for REBUILD_QUIET_MS, the tree is built again in an idle moment with room
// for it (BUILD_ROOM_MS, or half as much again as its last build took), for any drawing the module holds a copy of (the
// Marionette warm-up's, or an export's), and a Marionette drawing whose copy was let go (a change it couldn't follow, or
// the drawing put behind while being copied) is copied again as at first. An edit that comes first puts it off to the
// next quiet spell; nothing runs for a drawing behind another, and an edit costs only a counter and a timer.

/** About how much of a drawing's records one idle step sends to the module (HeldMirror.opening). */
const HELD_STEP_BYTES = 2 * 1024 * 1024;
/** A step starts only with at least this much of an idle moment left (ms), but for the first of each moment. */
const IDLE_SPARE_MS = 4;
/** Records past which a drawing is copied only in idle moments with QUIET_MS free at their start. */
const QUIET_COPY_BYTES = 16 * 1024 * 1024;
const QUIET_MS = 40;
/** The tree is built in an idle moment with at least this much room (ms), or half as much again as its last build took. */
const BUILD_ROOM_MS = 12;
/** An idle moment has at most 50 ms: a build never asks for more room than this. */
const BUILD_ROOM_MAX_MS = 45;
/** Before a drawing's first build here, its build is reckoned at this much a record (ms; 40 µs a thousand measured). */
const BUILD_MS_PER_RECORD = 0.00006;
/** How long after the last edit the tree is built again (ms). */
export const REBUILD_QUIET_MS = 500;

type VwxWarm = typeof import("@rodeo.build/vwx/warm");

/**
 * Resolves in an idle moment with its deadline (within half a second, or with `patient` whenever there is one), or null
 * where the browser has no idle callbacks.
 */
function idleSlice(patient = false): Promise<IdleDeadline | null> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback((d) => resolve(d), patient ? undefined : { timeout: 500 });
    else setTimeout(() => resolve(null), 0);
  });
}

/** Whether the idle moment has room for another step. */
function roomLeft(deadline: IdleDeadline | null): boolean {
  return !!deadline && deadline.timeRemaining() > IDLE_SPARE_MS;
}

let vwxWarming: Promise<VwxWarm | null> | null = null;

/** Warms vwx.wasm's held-drawing reads (once a page): vwx's warm.ts once warmed, else null. */
function warmVwx(): Promise<VwxWarm | null> {
  vwxWarming ??= (async () => {
    const m = await withWasm(import("@rodeo.build/vwx/warm"), "vwx");
    const module = m.wasm.module();
    if (!module) return null;
    const steps = m.makeWarmDrawing();
    let drawing: WarmDrawing | undefined;
    while (!drawing) {
      const deadline = await idleSlice();
      do {
        const r = steps.next();
        if (r.done) drawing = r.value;
      } while (!drawing && roomLeft(deadline));
    }
    await idleSlice();
    const calls = m.wasm.warmCalls();
    if (calls.length === 0 || !(await inWorker(module, calls))) return null;
    m.wasm.markWarm(module, true);
    await idleSlice();
    m.warmHere(drawing);
    // the edits the module's copy keeps its tree through, in a moment of their own
    await idleSlice();
    m.warmEdits(drawing);
    warmed.add("vwx");
    return m;
  })().catch(() => null);
  return vwxWarming;
}

/** What warmDrawingReads takes of a drawing's session: its Model, and its edits. */
export interface DrawingSession {
  readonly doc: object;
  onChange(listener: () => void): () => void;
}

/** A drawing warmDrawingReads follows. */
interface Follow {
  readonly model: Model;
  /** whether the drawing is the one in front (as the last warmDrawingReads for it was told) */
  shown: () => boolean;
  /** the edits made to it so far, and when the last came (performance.now) */
  edits: number;
  last: number;
  /** the quiet spell's timer, while one runs */
  timer: ReturnType<typeof setTimeout> | null;
  /** whether ready() is running, and whether to run it again when it ends (the drawing shown again meanwhile) */
  running: boolean;
  again: boolean;
  /** the module turned its copy down (too big, or a piece refused): not asked again */
  refused: boolean;
  /** how long its tree's last build here took (ms), 0 before the first */
  buildMs: number;
  unlisten: () => void;
}

const follows = new WeakMap<object, Follow>();

/**
 * Readies vwx.wasm for a drawing just shown (`session`'s Model), in idle moments after its first frame: the module warmed
 * (once a page), and, for a drawing with Marionette formats, given a copy of the drawing with its tree built. From then
 * on its edits are followed: the tree of a drawing the module holds is built again once they stop (REBUILD_QUIET_MS).
 * `shown` says whether the drawing is still the one in front: copying stops (and lets go) when it isn't, and nothing is
 * built for it until it is shown again (this called again).
 */
export function warmDrawingReads(session: DrawingSession, shown: () => boolean): void {
  const doc = session.doc;
  let f = follows.get(doc);
  if (f) f.shown = shown;
  else {
    const made: Follow = { model: doc as Model, shown, edits: 0, last: 0, timer: null, running: false, again: false, refused: false, buildMs: 0, unlisten: () => undefined };
    made.unlisten = session.onChange(() => edited(made));
    follows.set(doc, made);
    f = made;
  }
  start(f);
}

/** An edit: counted and timed. The quiet spell's timer is set by the first edit and moved on only when it fires. */
function edited(f: Follow): void {
  f.edits++;
  f.last = performance.now();
  if (f.timer === null && !f.running) f.timer = setTimeout(() => quiet(f), REBUILD_QUIET_MS);
}

function quiet(f: Follow): void {
  f.timer = null;
  const left = f.last + REBUILD_QUIET_MS - performance.now();
  if (left > 1) f.timer = setTimeout(() => quiet(f), left);
  else start(f);
}

function start(f: Follow): void {
  if (follows.get(f.model) !== f) return;
  if (f.running) {
    f.again = true;
    return;
  }
  f.running = true;
  const since = f.edits;
  void ready(f, since)
    .catch(() => undefined)
    .then(() => {
      f.running = false;
      if (f.again) {
        f.again = false;
        start(f);
      } else if (f.edits !== since && f.timer === null) f.timer = setTimeout(() => quiet(f), Math.max(1, f.last + REBUILD_QUIET_MS - performance.now()));
    });
}

/**
 * The module warmed; the drawing copied into it when it has Marionette formats and isn't held; and the tree of a held
 * drawing built. Each in idle moments; stops when the drawing is put behind, or (before the build) once an edit comes
 * after the first `since`.
 */
async function ready(f: Follow, since: number): Promise<void> {
  if (typeof requestAnimationFrame === "function") await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const m = await warmVwx();
  const model = f.model;
  if (!m || !f.shown() || typeof model.heldMirrorInSteps !== "function") return;
  if (!model.heldMirrorIfOpen() && (f.refused || !m.hasMarionetteFormats(model) || !(await copy(f)))) return;
  // the tree is one call (0.1 to 7.5 ms on the public samples, the old one freed first): made in an idle moment with room for it
  for (;;) {
    const held = model.heldMirrorIfOpen();
    if (!held || held.built) return;
    const room = Math.min(BUILD_ROOM_MAX_MS, Math.max(BUILD_ROOM_MS, 1.5 * (f.buildMs || model.recs.length * BUILD_MS_PER_RECORD)));
    const deadline = await idleSlice(true);
    if (f.edits !== since || !f.shown()) return;
    if (!deadline || deadline.timeRemaining() >= room) {
      const t = performance.now();
      model.heldMirrorIfOpen()?.build();
      f.buildMs = performance.now() - t;
      return;
    }
  }
}

/** Copies the drawing into the module a piece at a time in idle moments: whether the module holds it now. */
async function copy(f: Follow): Promise<boolean> {
  const model = f.model;
  // what opening the file grew the module by is given back first: once it holds the copy it can't be (300 MB for a 50 MB file)
  await letGoOfIdleMemory();
  if (!f.shown()) return false;
  const opening = model.heldMirrorInSteps(HELD_STEP_BYTES);
  if (!opening) {
    f.refused = true;
    return false;
  }
  let bytes = 0;
  for (const d of model.datas) bytes += d.length;
  const startRoom = bytes > QUIET_COPY_BYTES ? QUIET_MS : 0;
  for (;;) {
    let deadline = await idleSlice(true);
    while (startRoom && deadline && deadline.timeRemaining() < startRoom && f.shown()) deadline = await idleSlice(true);
    if (!f.shown()) {
      opening.cancel();
      return false;
    }
    let open: boolean | undefined;
    do open = opening.step();
    while (open === undefined && roomLeft(deadline));
    if (open === false) f.refused = true;
    if (open !== undefined) return open;
  }
}

/** Stops following a drawing being closed, and lets vwx.wasm drop its copy of it (Model.dropMirror), if it has one. */
export function dropDrawingReads(doc: object): void {
  const f = follows.get(doc);
  if (f) {
    follows.delete(doc);
    f.unlisten();
    if (f.timer !== null) clearTimeout(f.timer);
    f.timer = null;
    f.shown = () => false;
  }
  (doc as Partial<Pick<Model, "dropMirror">>).dropMirror?.();
}
