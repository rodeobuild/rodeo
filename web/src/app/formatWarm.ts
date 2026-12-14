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

import type { WasmSlot } from "@rodeo.build/format";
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
