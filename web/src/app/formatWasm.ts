// The format packages' WebAssembly (their Rust: packages/RUST.md), started the first time each format is read.
// formatWasmUrls.ts, which scripts/rust.ts writes, says where each module is beside the bundle. Until one is in, and
// if it never comes, the package's TypeScript reads the file, to the same model.
//
// A module is fetched and compiled once a page or worker (prepareModule), and that compiled module is what withWasm starts
// the package with: formatWarm.ts prepares the modules of the formats the user is about to open while a picker is open or
// files are dragged over the window, and the import workers (Archicad, Revit) are handed the page's compiled modules
// (preparedModules, usePrepared), so neither fetches nor compiles them again.

import type { WasmSlot } from "@rodeo.build/format";
import { FORMAT_WASM } from "./formatWasmUrls.ts";

/** Whether this is a worker rather than a page (or Node). */
const inWorker = typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === "function";

const starting = new Map<string, Promise<void>>();
const preparing = new Map<string, Promise<WebAssembly.Module | null>>();
/** The modules compiled here (or handed over), by package name. */
const prepared = new Map<string, WebAssembly.Module>();

/** Where the modules sit when they aren't beside their packages (the command line's bundle carries them in its own folder). */
let moduleDir: URL | null = null;

/** Reads every module, by its file name, from the folder at `dir` (a file: URL ending in a slash) from now on. */
export function useModuleDir(dir: URL): void {
  moduleDir = dir;
}

/** A module's bytes: fetched, or under Node read from its file. */
export async function moduleBytes(url: URL): Promise<BufferSource> {
  if (url.protocol === "file:") {
    const at = moduleDir ? new URL(url.pathname.slice(url.pathname.lastIndexOf("/") + 1), moduleDir) : url;
    // under Node (the command line, the checks): read beside the module, without bundling node:fs
    const fs = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule?.("node:fs") as { readFileSync(path: URL): Uint8Array<ArrayBuffer> } | undefined;
    if (!fs) throw new Error("no file system to read it from");
    return fs.readFileSync(at);
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.pathname}: ${r.status}`);
  return r.arrayBuffer();
}

/**
 * A module compiled from its URL: by compileStreaming on the fetch, where the page has it (Chromium keeps the compiled code
 * of a streamed module for its URL in the profile, so a later load's first call skips the compile: measured in headless
 * Chromium 2026-12-15, kml.wasm's first call 0.9 ms on a first load and 0.02 on the next, the compile 2.0 ms against 0.7
 * with the bytes); else from the bytes (under Node, or a server that doesn't send application/wasm).
 */
async function compileModule(url: URL): Promise<WebAssembly.Module> {
  if (url.protocol !== "file:" && typeof WebAssembly.compileStreaming === "function") {
    try {
      return await WebAssembly.compileStreaming(fetch(url));
    } catch {
      // refused (a response not served as application/wasm, or the fetch failed): the bytes below say what happens
    }
  }
  return WebAssembly.compile(await moduleBytes(url));
}

/**
 * The format package `name`'s WebAssembly, fetched and compiled once here (off the calling thread where the engine can);
 * null for a package with no module. Rejects when it can't be fetched or compiled, and is tried again at the next call then.
 */
export function prepareModule(name: string): Promise<WebAssembly.Module | null> {
  const given = prepared.get(name);
  if (given) return Promise.resolve(given);
  let p = preparing.get(name);
  if (!p) {
    const url = FORMAT_WASM[name];
    p = url
      ? compileModule(url())
          .then((module) => {
            prepared.set(name, module);
            return module;
          })
      : Promise.resolve(null);
    p.catch(() => preparing.delete(name));
    preparing.set(name, p);
  }
  return p;
}

/** The modules of the packages `names` compiled here already (a worker is handed them: usePrepared), by name. */
export function preparedModules(names: readonly string[]): Record<string, WebAssembly.Module> {
  const out: Record<string, WebAssembly.Module> = {};
  for (const name of names) {
    const module = prepared.get(name);
    if (module) out[name] = module;
  }
  return out;
}

/** Takes modules compiled elsewhere (preparedModules, sent to a worker) as this realm's, for withWasm to start with. */
export function usePrepared(modules: Readonly<Record<string, WebAssembly.Module>> | undefined): void {
  for (const [name, module] of Object.entries(modules ?? {})) if (module instanceof WebAssembly.Module && !prepared.has(name)) prepared.set(name, module);
}

/**
 * The format package `name` (its dynamic import), once its WebAssembly is in use or has failed to start (its
 * TypeScript then reads). Use it where a package's reader is called: `(await withWasm(import("@rodeo.build/off"),
 * "off")).readOff(bytes, name)`. Packages not ported to Rust pass through.
 */
export async function withWasm<M extends object>(module: Promise<M>, name: string): Promise<M> {
  const m = await module;
  const slot = (m as { wasm?: WasmSlot }).wasm;
  if (slot && name in FORMAT_WASM && !slot.inUse()) {
    let start = starting.get(name);
    if (!start) {
      start = prepareModule(name)
        .then((compiled) => {
          if (!compiled) throw new Error("no module");
          return slot.use(compiled);
        })
        .then(() => {
          // a page warms its modules while the user chooses (formatWarm.ts); nothing does in a worker, where a package that
          // takes its module only once warm (skp's writer, the codecs' XML) would stay in TypeScript for good
          if (inWorker) slot.warmHere();
        })
        .catch((err: unknown) => console.warn(`${name} reads in TypeScript: its WebAssembly did not start:`, err));
      starting.set(name, start);
    }
    await start;
  }
  return m;
}
