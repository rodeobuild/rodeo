// Readies a format package's WebAssembly for its first call while the user is choosing: a picker, the File › Export
// submenu or an export dialog is open, or files are being dragged over the window. A module's first call pays for
// compiling the code it reaches (V8 compiles each function the first time it runs, on the thread that runs it): 1.6 to
// 5 ms on a tiny input in Chromium, more than the TypeScript takes, which kept small files and drawings in TypeScript.
// Warming runs the package's warm-up calls (WasmSlot.warmWith) over and over for WARM_HOT_MS (format's warmModule) on a
// worker's instance of the compiled module, whose code the page's instance shares, optimised code included (V8 optimises
// a function that has run a while, in the background, and keeps it with the compiled module); then once more here in an
// idle moment (0.7 to 1.1 ms: the engine's wrappers, wasm.ts's coders and the package's own TypeScript around the call),
// and marks the module hot (WasmSlot.hot). The package's gate then sends small inputs to the module too (WasmSlot.warm
// and hot: every size for KML and shapefiles, from 4 KB of entities for DXF, glTF every scene with a mesh, PLY binary from
// 90 numbers and text from 180, GeoJSON from 2,000 characters instead of 600,000). Measured in Chromium 156 (2026-12-14, a fresh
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
// module at every size once warm (the number test from 800 cells), from 800 to 10,000 rows cold: in Node 22
// (worksheetRoute.check.ts) 10 rows of CSV parse in 0.10 ms warmed against 0.14 cold and read.ts's 0.15, and a 10-row
// CSV file reads in 0.26 against read.ts's 0.43.
// vwx.wasm is warmed once a drawing is shown instead (warmDrawingReads, below): its reads of a held drawing need the
// drawing copied in too. The largest public Marionette sample's networks then take 8.0 ms on their first call in
// Chromium against the TypeScript's 85 and the unwarmed module's 20.

import type { WasmSlot } from "@rodeo.build/format";
import type { Model } from "@rodeo.build/vwx/model";
import type { WarmDrawing } from "@rodeo.build/vwx/warm";
import { withWasm } from "./formatWasm.ts";
import type { WarmReply, WarmRequest } from "./formatWarm.worker.ts";

/** The packages whose modules can be warmed, by the name formatWasmUrls.ts gives each, and how each is loaded. */
const PACKAGES: Record<string, () => Promise<object>> = {
  dxf: () => import("@rodeo.build/dxf"),
  kml: () => import("@rodeo.build/kml"),
  shapefile: () => import("@rodeo.build/shapefile"),
  gltf: () => import("@rodeo.build/gltf"),
  ply: () => import("@rodeo.build/ply"),
  geojson: () => import("@rodeo.build/geojson"),
  cityjson: () => import("@rodeo.build/cityjson"),
  // the STEP and IGES writers (one module, one warm-up: write.ts)
  step: () => import("@rodeo.build/step"),
  // the IFC writer (its warm-up: write.ts)
  ifc: () => import("@rodeo.build/ifc/write"),
  worksheet: () => import("@rodeo.build/worksheet"),
};

/** The package each file extension is read by, for the formats PACKAGES warms. */
const BY_EXTENSION: Record<string, string> = { dxf: "dxf", kml: "kml", kmz: "kml", shp: "shapefile", glb: "gltf", gltf: "gltf", ply: "ply", geojson: "geojson", geojsonl: "geojson", geojsons: "geojson", cityjson: "cityjson", csv: "worksheet", tsv: "worksheet", dif: "worksheet", slk: "worksheet", sylk: "worksheet", xlsx: "worksheet", xlsm: "worksheet" };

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
function inWorker(module: WebAssembly.Module, calls: [number, Uint8Array][]): Promise<boolean> {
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
    const request: WarmRequest = { module, calls };
    worker.postMessage(request);
  });
}

/**
 * Starts the package `name`'s module (as withWasm does) and warms it, once: resolves true when its warm-up calls have run
 * on a worker and here. Never blocks the page for more than a ms or so in one go: the module is fetched and compiled
 * asynchronously, its calls compiled on the worker, and the calls run here (their code compiled by then) when idle.
 */
export function warmFormat(name: string): Promise<boolean> {
  const load = PACKAGES[name];
  if (!load) return Promise.resolve(false);
  let w = warming.get(name);
  if (!w) {
    w = (async () => {
      const slot = ((await withWasm(load(), name)) as { wasm?: WasmSlot }).wasm;
      const module = slot?.module();
      if (!slot || !module) return false;
      await idle();
      const calls = slot.warmCalls();
      if (calls.length === 0 || !(await inWorker(module, calls))) return false;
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

/** Whether the package `name`'s module has been warmed (warmFormat has finished). */
export function formatWarmed(name: string): boolean {
  return warmed.has(name);
}

/**
 * Warms the model writers that have a module, for File › Export's submenu opening: glTF, whose export asks nothing
 * before it writes (so has no dialog to warm during), and PLY.
 */
export function warmExports(): void {
  void warmFormat("gltf");
  void warmFormat("ply");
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
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && n in PACKAGES) : [];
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

// ---- a drawing's reads in vwx.wasm ----------------------------------------------------------------------------------
//
// vwx.wasm reads a drawing it holds (the Model's mirror, HeldMirror) faster than the TypeScript warm, but its first call
// compiles the code it reaches (1.5 to 5 ms), which kept those reads in TypeScript. Once a drawing is shown, in idle
// moments: vwx's made-up drawing is made a few edits at a time (warm.ts's makeWarmDrawing, about 20 ms in all, 0.5 to 4
// a step), its warm-up calls run on a worker's instance of the module (WARM_HOT_MS) and once here (warmHere), and the
// module is marked warm and hot; once a page. Then, for a drawing with Marionette formats, the module is given a copy
// of it a piece at a time (Model.heldMirrorInSteps, HELD_STEP_BYTES a piece) and builds its tree (HeldMirror.build), so
// marionette.ts's gates send it the Marionette reads (vwxWarmRoute.check.ts has the numbers). Nothing runs while the
// drawing is being opened or drawn, a step never starts with less than IDLE_SPARE_MS of an idle moment left (but the
// first of each moment), and a drawing put behind another stops being copied (what was sent is let go). The copy waits
// for true idle moments (no timeout), and a drawing of more than QUIET_COPY_BYTES of records is copied only in moments
// that start with QUIET_MS free (the page doing nothing): the module's memory grows as it takes the copy, and V8 counts
// that growth, so about every 64 MB of it brings a full collection of the page's heap within a piece (31 ms with an
// 84 MB heap for the largest public sample, 51 MB of records, twice; 4.5 ms once for one of 25 MB; none at 15 MB).

/** About how much of a drawing's records one idle step sends to the module (HeldMirror.opening). */
const HELD_STEP_BYTES = 2 * 1024 * 1024;
/** A step starts only with at least this much of an idle moment left (ms), but for the first of each moment. */
const IDLE_SPARE_MS = 4;
/** Records past which a drawing is copied only in idle moments with QUIET_MS free at their start. */
const QUIET_COPY_BYTES = 16 * 1024 * 1024;
const QUIET_MS = 40;
/** The tree is built in the first of BUILD_TRIES idle moments with this much room (ms), or the last. */
const BUILD_ROOM_MS = 12;
const BUILD_TRIES = 10;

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
    warmed.add("vwx");
    return m;
  })().catch(() => null);
  return vwxWarming;
}

/** The drawings warmDrawingReads has readied, or is readying. */
const readied = new WeakSet<object>();

/**
 * Readies vwx.wasm for a drawing just shown (`doc`, its session's Model), in idle moments after its first frame: the
 * module warmed (once a page), and, for a drawing with Marionette formats, given a copy of the drawing with its tree built.
 * `shown` says whether the drawing is still the one in front: copying stops (and lets go) when it isn't.
 */
export function warmDrawingReads(doc: object, shown: () => boolean): void {
  void (async () => {
    if (typeof requestAnimationFrame === "function") await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const m = await warmVwx();
    const model = doc as Model;
    if (!m || readied.has(doc) || !shown() || typeof model.heldMirrorInSteps !== "function" || !m.hasMarionetteFormats(model)) return;
    readied.add(doc);
    const opening = model.heldMirrorInSteps(HELD_STEP_BYTES);
    if (!opening) return;
    let bytes = 0;
    for (const d of model.datas) bytes += d.length;
    const startRoom = bytes > QUIET_COPY_BYTES ? QUIET_MS : 0;
    for (;;) {
      let deadline = await idleSlice(true);
      while (startRoom && deadline && deadline.timeRemaining() < startRoom && shown()) deadline = await idleSlice(true);
      if (!shown()) {
        opening.cancel();
        readied.delete(doc);
        return;
      }
      let open: boolean | undefined;
      do open = opening.step();
      while (open === undefined && roomLeft(deadline));
      if (open === false) return;
      if (open) break;
    }
    // the tree is one call (0.1 to 7.5 ms on the public samples): made in an idle moment with room for it, or the last tried
    let deadline = await idleSlice(true);
    for (let tries = 1; tries < BUILD_TRIES && deadline && deadline.timeRemaining() < BUILD_ROOM_MS; tries++) deadline = await idleSlice(true);
    if (shown()) model.heldMirrorIfOpen()?.build();
  })().catch(() => undefined);
}

/** Lets vwx.wasm drop its copy of a drawing being closed (Model.dropMirror), if it has one. */
export function dropDrawingReads(doc: object): void {
  (doc as Partial<Pick<Model, "dropMirror">>).dropMirror?.();
}
