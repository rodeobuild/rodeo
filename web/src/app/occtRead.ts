// The OpenCascade reads of a file (STEP, IGES, BREP, ACIS, FreeCAD documents) made in one worker of their own
// (occtRead.worker.ts), so the page stays live for the whole read: a 5 MB STEP file took 1.5 s on the page, a
// frame of 1.1 s. The worker starts the same WebAssembly the page starts (formatWasm.ts's usePrepared and withWasm),
// reads the file to the same model and answers with its typed arrays transferred, not copied. Its progress reaches the
// import card. The worker ends after the read, which frees OpenCascade's memory.
//
// A browser without Workers, or a worker that fails to start, reads on the page as it always did (`onPage`). A reader's
// own failure comes back as the same message and is not read again; a worker the browser ends while it reads (out of
// memory) is reported as the engine reports a page's out-of-memory (rejection.ts).

import { preparedModules } from "./formatWasm.ts";

/** A read the worker makes: a STEP, IGES or BREP file, an ACIS file (SAT), or a FreeCAD document (FCStd). */
export type OccKind = "step" | "iges" | "brep" | "sat" | "fcstd";

/** What the worker is sent: the read, the file's bytes (a copy: the page keeps its own for a read on the page) and the modules to start. */
export interface OccRequest {
  readonly kind: OccKind;
  readonly bytes: Uint8Array;
  readonly modules: Readonly<Record<string, WebAssembly.Module>>;
}

/** What the worker answers: started once its handlers are set, progress while it reads, then the result or the reader's message. */
export type OccReply = { type: "started" } | { type: "progress"; text: string } | { type: "done"; result: unknown } | { type: "error"; message: string };

/** The worker did not start (no module, a failed import): the read is made on the page instead. */
export class OccWorkerNotStarted extends Error {
  name = "OccWorkerNotStarted";
}

/** The message a page gets for an out-of-memory read, as Chromium words it (rejection.ts recognises it). */
export const OCC_OUT_OF_MEMORY = "Array buffer allocation failed";

/**
 * Every ArrayBuffer under `value` (the typed arrays' buffers, once each), to be transferred with it. Plain objects and
 * arrays are walked; a value with no buffer of its own is left to the copy.
 */
export function buffersOf(value: unknown, into: Set<ArrayBuffer> = new Set(), seen: Set<object> = new Set()): ArrayBuffer[] {
  if (value === null || typeof value !== "object" || seen.has(value)) return [...into];
  seen.add(value);
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer) into.add(value.buffer);
    return [...into];
  }
  if (value instanceof ArrayBuffer) {
    into.add(value);
    return [...into];
  }
  for (const v of Object.values(value)) buffersOf(v, into, seen);
  return [...into];
}

/**
 * The read `job` made in a worker of its own: its result, or the reader's own error (the same message the page gives).
 * Rejects with OccWorkerNotStarted when no worker could start, so the caller reads on the page.
 */
export function readInWorker<T>(kind: OccKind, bytes: Uint8Array, progress?: (text: string) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let w: Worker;
    try {
      w = new Worker(new URL("./occtRead.worker.ts", import.meta.url), { type: "module" });
    } catch (err) {
      reject(new OccWorkerNotStarted(err instanceof Error ? err.message : String(err)));
      return;
    }
    let started = false;
    w.onmessage = (e: MessageEvent<OccReply>) => {
      const m = e.data;
      if (m.type === "started") {
        started = true;
      } else if (m.type === "progress") {
        progress?.(m.text);
      } else if (m.type === "done") {
        w.terminate();
        resolve(m.result as T);
      } else {
        w.terminate();
        reject(new Error(m.message));
      }
    };
    w.onerror = (e) => {
      w.terminate();
      if (!started) return reject(new OccWorkerNotStarted(e.message));
      reject(new Error(OCC_OUT_OF_MEMORY));
    };
    const request: OccRequest = { kind, bytes, modules: preparedModules(["step", "brep"]) };
    w.postMessage(request);
  });
}

/**
 * The read made in a worker, or `onPage` when a worker can't be started (no Worker, or it fails to start). A reader's own
 * error is thrown as it is: a read on the page would fail the same way, so it is not made again.
 */
export async function readOcc<T>(kind: OccKind, bytes: Uint8Array, onPage: () => Promise<T>, progress?: (text: string) => void): Promise<T> {
  if (typeof Worker === "undefined") return onPage();
  try {
    return await readInWorker<T>(kind, bytes, progress);
  } catch (err) {
    if (err instanceof OccWorkerNotStarted) return onPage();
    throw err;
  }
}
