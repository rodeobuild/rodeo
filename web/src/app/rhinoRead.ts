// Reads a big Rhino (.3dm) file in a worker of its own (rhinoRead.worker.ts), so the page stays live while rhino3dm opens and
// reads it: each reading step is passed to `watch`, which shows it on the import card as the page's own read did. The model
// comes back with its numbers transferred. The worker is started when a Rhino file is being chosen or dropped (warmRhinoAside,
// from formatWarm.ts), so its code is loaded by the time the file is read; after a read it is kept for 30 s for the next file,
// and then ends, which frees rhino3dm's and OpenCascade's memory. Where a worker can't start, nothing has been read and the
// caller reads on the page (null); a file the reader refuses throws its own message, as the page's read would.

import type { Read3dmStep, RhinoMeshFile } from "@rodeo.build/rhino/read";
import { preparedModules, prepareModule } from "./formatWasm.ts";
import type { RhinoReadReply, RhinoReadRequest } from "./rhinoRead.worker.ts";

/** Files of this many bytes or more are read in the worker (as meshRead.ts's are). */
const ASIDE_FROM = 1 << 20;

/** How long a worker is kept for the next file, whose read then finds its code loaded (as meshRead.ts's is). */
const KEEP_MS = 30_000;

/** A worker whose code has loaded and that waits for a file: the warm one, or one a read has kept. */
let kept: { readonly worker: Worker; readonly ends: ReturnType<typeof setTimeout> } | null = null;

/** Keeps `worker` for the next read: its handlers are cleared while it waits, and an error ends it. */
function keep(worker: Worker): void {
  if (kept) return worker.terminate();
  worker.onmessage = null;
  worker.onmessageerror = null;
  worker.onerror = () => {
    if (kept?.worker === worker) kept = null;
    worker.terminate();
  };
  kept = {
    worker,
    ends: setTimeout(() => {
      kept = null;
      worker.terminate();
    }, KEEP_MS),
  };
}

/** The kept worker, if there is one (its keep timer cleared): it is then the caller's. */
function take(): Worker | null {
  if (!kept) return null;
  clearTimeout(kept.ends);
  const { worker } = kept;
  kept = null;
  return worker;
}

/**
 * Starts a worker for a Rhino file that is being chosen or dropped, so its code is loaded when the file is read. Nothing is
 * read: the worker waits, kept, and a read that comes takes it. A browser without Workers, or one that won't start, does nothing.
 */
export function warmRhinoAside(): void {
  if (kept || typeof Worker !== "function") return;
  let worker: Worker;
  try {
    worker = new Worker(new URL("./rhinoRead.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return;
  }
  worker.onmessage = (e: MessageEvent<RhinoReadReply>) => {
    if (e.data.type !== "ready") return;
    worker.onmessage = null;
    keep(worker);
  };
  worker.onerror = () => worker.terminate();
}

/**
 * The model of a Rhino file read in a worker, with `watch` told each reading step; null when the file is small or no worker
 * can start (the caller reads it on the page).
 */
export function readRhinoAside(file: File, watch?: (step: Read3dmStep) => void): Promise<RhinoMeshFile | null> {
  if (file.size < ASIDE_FROM || typeof Worker !== "function") return Promise.resolve(null);
  let worker = take();
  // a kept worker has its code loaded already
  let ready = worker !== null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./rhinoRead.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return Promise.resolve(null);
    }
  }
  const w = worker;
  return new Promise<RhinoMeshFile | null>((resolve, reject) => {
    // a read that ends keeps its worker for the next file; one that fails is ended
    const end = (): void => w.terminate();
    w.onmessage = (e: MessageEvent<RhinoReadReply>) => {
      const m = e.data;
      if (m.type === "ready") {
        ready = true;
      } else if (m.type === "step") {
        watch?.(m.step);
      } else if (m.type === "done") {
        keep(w);
        resolve(m.model);
      } else {
        end();
        const err = new Error(m.message);
        err.name = m.name;
        if (m.stack) err.stack = m.stack;
        reject(err);
      }
    };
    const notStarted = (): void => {
      end();
      resolve(null);
    };
    // until its code has loaded, a worker that fails has not started: the page reads the file (null)
    w.onerror = (e) => {
      if (!ready) return notStarted();
      end();
      reject(new Error(e.message || "The file is too big to read here."));
    };
    w.onmessageerror = notStarted;
    // rhino.wasm compiles off this thread while the worker loads (the page's compiled module is handed over)
    prepareModule("rhino").then(
      (module) => {
        const request: RhinoReadRequest = { file, name: file.name, modules: preparedModules(module ? ["rhino"] : []) };
        try {
          w.postMessage(request);
        } catch {
          notStarted();
        }
      },
      notStarted,
    );
  });
}
