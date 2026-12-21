// Runs the 3D print check (@rodeo.build/agent/print3d) on the solids the 3D view shows, in a worker so
// the editor goes on while a large model is read; here on the page where a worker can't start.

import { printCheck, type PrintCheck, type PrintLimits, type PrintSolid } from "@rodeo.build/agent/print3d";
import type { Mesh3D } from "@rodeo.build/vwx/types";

export interface CheckRequest {
  readonly n: number;
  readonly solids: readonly PrintSolid[];
  readonly limits: PrintLimits;
}

export interface CheckReply {
  readonly n: number;
  readonly result?: PrintCheck;
  readonly error?: string;
}

/** Each top-level object's faces as one solid (a copy: they are handed to the worker). */
export function printSolids(meshes: readonly Mesh3D[]): PrintSolid[] {
  const byId = new Map<string, Float32Array[]>();
  for (const m of meshes) {
    if (!m.triangles.length) continue;
    const list = byId.get(m.objectId);
    if (list) list.push(m.triangles);
    else byId.set(m.objectId, [m.triangles]);
  }
  return [...byId].map(([id, lists]) => {
    const triangles = new Float32Array(lists.reduce((n, t) => n + t.length, 0));
    let at = 0;
    for (const t of lists) {
      triangles.set(t, at);
      at += t.length;
    }
    return { id, triangles };
  });
}

let worker: Worker | null = null;
let count = 0;
const waiting = new Map<number, { done: (c: PrintCheck) => void; fail: (e: Error) => void }>();

function start(): Worker {
  const w = new Worker(new URL("./print.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<CheckReply>) => {
    const job = waiting.get(e.data.n);
    waiting.delete(e.data.n);
    if (e.data.result) job?.done(e.data.result);
    else job?.fail(new Error(e.data.error ?? "the check stopped"));
  };
  w.onerror = () => {
    // it couldn't load, or ran out of memory: the next check starts another
    worker = null;
    w.terminate();
    for (const job of waiting.values()) job.fail(new Error("the model is too big to check on this device"));
    waiting.clear();
  };
  return w;
}

/** Checks `solids`; their faces are gone from here afterwards. */
export function runPrintCheck(solids: readonly PrintSolid[], limits: PrintLimits): Promise<PrintCheck> {
  try {
    worker ??= start();
  } catch {
    return Promise.resolve().then(() => printCheck(solids, limits));
  }
  const n = ++count;
  const w = worker;
  return new Promise((done, fail) => {
    waiting.set(n, { done, fail });
    const request: CheckRequest = { n, solids, limits };
    w.postMessage(request, solids.map((s) => s.triangles.buffer as ArrayBuffer));
  });
}
