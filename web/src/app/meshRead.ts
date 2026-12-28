// Reads a model file with one of meshReaders.ts's readers, in a worker of its own when the file is big enough for its
// reading to hold the page. The model comes back without a copy of its numbers, and the reader's memory goes when the
// worker ends, half a minute after its last file. Where a worker can't start, the page reads the file itself, as it does a small one.

import { csgWasmInUse } from "@rodeo.build/vwx/csg";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { preparedModules, prepareModule } from "./formatWasm.ts";
import type { MeshReadReply, MeshReadRequest } from "./meshRead.worker.ts";
import { readMesh, type MeshReader } from "./meshReaders.ts";

/** Files of this many bytes or more are read in the worker. */
export const ASIDE_FROM = 1 << 20;

/** The worker didn't start: nothing has been said of the file yet. */
class NotStarted extends Error {}

export async function readMeshAside(format: string, reader: MeshReader, file: File, siblings: readonly File[]): Promise<MeshFile> {
  // what is beside it counts too: a small .gltf can name a large .bin
  let size = file.size;
  if (reader.beside) for (const f of siblings) if (reader.beside.like.test(f.name)) size += f.size;
  if ((size >= ASIDE_FROM || reader.aside) && typeof Worker === "function") {
    try {
      return await inWorker(format, reader, file, siblings);
    } catch (err) {
      if (!(err instanceof NotStarted)) throw err;
      console.warn(`${format} is read on the page: its worker did not start`);
    }
  }
  return readMesh(reader, file, file.name, siblings);
}

/** How long a worker that has answered is kept for the next file, whose read then finds its code compiled (ms). */
const KEEP_MS = 30_000;

/** The worker kept from the last read, and what ends it. */
let kept: { readonly worker: Worker; readonly ends: ReturnType<typeof setTimeout> } | null = null;

/** The kept worker, or a new one (null where none can be made); a read under way has its own, so two files are read at once. */
function takeWorker(): { worker: Worker; ready: boolean } | null {
  if (kept) {
    clearTimeout(kept.ends);
    const { worker } = kept;
    kept = null;
    return { worker, ready: true };
  }
  try {
    return { worker: new Worker(new URL("./meshRead.worker.ts", import.meta.url), { type: "module" }), ready: false };
  } catch {
    return null;
  }
}

function keep(worker: Worker): void {
  if (kept) return worker.terminate();
  worker.onmessage = worker.onerror = worker.onmessageerror = null;
  kept = {
    worker,
    ends: setTimeout(() => {
      kept = null;
      worker.terminate();
    }, KEEP_MS),
  };
}

function inWorker(format: string, reader: MeshReader, file: File, siblings: readonly File[]): Promise<MeshFile> {
  return new Promise((resolve, reject) => {
    const taken = takeWorker();
    if (!taken) return reject(new NotStarted());
    const { worker } = taken;
    let { ready } = taken;
    const fail = (err: Error): void => {
      worker.terminate();
      reject(err);
    };
    worker.onmessage = (e: MessageEvent<MeshReadReply>) => {
      const m = e.data;
      if (m.type === "ready") {
        ready = true;
      } else if (m.type === "done") {
        keep(worker);
        resolve(m.model);
      } else {
        // the reader's own error, as the page would have had it; a reader that stopped is not used again
        const err = new Error(m.message);
        err.name = m.name;
        if (m.stack) err.stack = m.stack;
        fail(err);
      }
    };
    worker.onerror = (e) => fail(ready ? new Error(e.message || "The file is too big to read here.") : new NotStarted());
    worker.onmessageerror = () => fail(new NotStarted());
    // the module compiles off this thread while the worker loads, and is kept for the next file
    const names = ["codecs", ...(reader.module ? [reader.module] : [])];
    void Promise.allSettled(names.map((n) => prepareModule(n))).then(() => {
      const request: MeshReadRequest = { format, file, name: file.name, siblings, modules: preparedModules(names), csg: csgWasmInUse() };
      try {
        worker.postMessage(request);
      } catch {
        fail(new NotStarted());
      }
    });
  });
}
