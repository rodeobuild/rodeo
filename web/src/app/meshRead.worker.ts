// The worker a big model file is read in (meshRead.ts starts it, and keeps it a while for the next file): it reads the file itself, so the page
// never holds its bytes, with the reader the page would use (meshReaders.ts) and the modules the page has compiled, and
// hands the model over without copying its numbers. It gives its readers' memory back after each file.

import { letGoOfIdleMemory } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { loadCsgWasm } from "./csgWasm.ts";
import { usePrepared, withWasm } from "./formatWasm.ts";
import { meshReader, readMesh } from "./meshReaders.ts";
import { buffersOf } from "./transfer.ts";

export interface MeshReadRequest {
  readonly format: string;
  readonly file: Blob;
  readonly name: string;
  readonly siblings: readonly File[];
  /** the page's compiled modules (preparedModules) */
  readonly modules: Readonly<Record<string, WebAssembly.Module>>;
  /** csg.wasm is in on the page */
  readonly csg: boolean;
}

/** `ready`: the worker's code has loaded, so what goes wrong after it is the file's, not the worker's. */
export type MeshReadReply = { readonly type: "ready" } | { readonly type: "done"; readonly model: MeshFile } | { readonly type: "error"; readonly name: string; readonly message: string; readonly stack?: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<MeshReadRequest>) => void) | null; postMessage(message: MeshReadReply, transfer?: Transferable[]): void };

scope.onmessage = async ({ data }) => {
  try {
    const reader = meshReader(data.format)!;
    usePrepared(data.modules);
    // what the page's readers have by now: the shared unpacking module, and the solids' cuts
    await Promise.all([withWasm(import("@rodeo.build/codecs"), "codecs").catch(() => undefined), reader.cuts && data.csg ? loadCsgWasm() : undefined]);
    const model = await readMesh(reader, data.file, data.name, data.siblings);
    scope.postMessage({ type: "done", model }, buffersOf(model));
    await letGoOfIdleMemory();
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    scope.postMessage({ type: "error", name: e.name, message: e.message, stack: e.stack });
  }
};
scope.postMessage({ type: "ready" });
