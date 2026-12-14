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

const starting = new Map<string, Promise<void>>();
const preparing = new Map<string, Promise<WebAssembly.Module | null>>();
/** The modules compiled here (or handed over), by package name. */
const prepared = new Map<string, WebAssembly.Module>();

async function moduleBytes(url: URL): Promise<BufferSource> {
  if (url.protocol === "file:") {
    // under Node (the command line, the checks): read beside the module, without bundling node:fs
    const fs = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule?.("node:fs") as { readFileSync(path: URL): Uint8Array<ArrayBuffer> } | undefined;
    if (!fs) throw new Error("no file system to read it from");
    return fs.readFileSync(url);
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.pathname}: ${r.status}`);
  return r.arrayBuffer();
}

/**
 * The format package `name`'s WebAssembly, fetched and compiled once here (WebAssembly.compile, off the calling thread where
 * the engine can); null for a package with no module. Rejects when it can't be fetched or compiled, and is tried again at the
 * next call then.
 */
export function prepareModule(name: string): Promise<WebAssembly.Module | null> {
  const given = prepared.get(name);
  if (given) return Promise.resolve(given);
  let p = preparing.get(name);
  if (!p) {
    const url = FORMAT_WASM[name];
    p = url
      ? moduleBytes(url())
          .then((bytes) => WebAssembly.compile(bytes))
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
        .catch((err: unknown) => console.warn(`${name} reads in TypeScript: its WebAssembly did not start:`, err));
      starting.set(name, start);
    }
    await start;
  }
  return m;
}
