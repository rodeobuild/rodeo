// The format packages' WebAssembly (their Rust: packages/RUST.md), started the first time each format is read.
// formatWasmUrls.ts, which scripts/rust.ts writes, says where each module is beside the bundle. Until one is in, and
// if it never comes, the package's TypeScript reads the file, to the same model.

import type { WasmSlot } from "@rodeo.build/format";
import { FORMAT_WASM } from "./formatWasmUrls.ts";

const starting = new Map<string, Promise<void>>();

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
 * The format package `name` (its dynamic import), once its WebAssembly is in use or has failed to start (its
 * TypeScript then reads). Use it where a package's reader is called: `(await withWasm(import("@rodeo.build/off"),
 * "off")).readOff(bytes, name)`. Packages not ported to Rust pass through.
 */
export async function withWasm<M extends object>(module: Promise<M>, name: string): Promise<M> {
  const m = await module;
  const slot = (m as { wasm?: WasmSlot }).wasm;
  const url = FORMAT_WASM[name];
  if (slot && url && !slot.inUse()) {
    let start = starting.get(name);
    if (!start) {
      start = moduleBytes(url())
        .then((bytes) => slot.use(bytes))
        .catch((err: unknown) => console.warn(`${name} reads in TypeScript: its WebAssembly did not start:`, err));
      starting.set(name, start);
    }
    await start;
  }
  return m;
}
