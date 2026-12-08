// Converts a CAD part's file to STEP in a worker (nativeImport.worker.ts), so the seconds a SolidWorks
// conversion takes don't hold the page. One worker serves the conversions, one at a time. A worker whose
// module trapped can't convert again, so it is ended, and the next conversion starts another.

import type { XtReply, XtRequest } from "@rodeo.build/vwx/parasolid";
import type { CadConvert, Converted, NativeReply, NativeRequest, XtMeshStreams } from "@rodeo.build/mcad/read";
import { readerMessage, readerStoppedMessage } from "./readerFailure.ts";

let worker: Worker | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** A CAD part converted to STEP in a worker, one conversion at a time: the converter the readers take (@rodeo.build/mcad). */
export const convertInWorker: CadConvert = (format, bytes, name) => {
  const run = queue.then(() => convertOnce({ format, bytes, name }));
  queue = run.catch(() => undefined);
  return run;
};

/** One conversion in the worker: its answer, or the reason it failed. */
function convertOnce(req: NativeRequest): Promise<Converted> {
  return new Promise((resolve, reject) => {
    const w = (worker ??= new Worker(new URL("./nativeImport.worker.ts", import.meta.url), { type: "module" }));
    const end = (): void => {
      if (worker === w) worker = null;
      w.terminate();
    };
    w.onmessage = (e: MessageEvent<NativeReply>) => {
      const m = e.data;
      if (m.type === "done") return resolve(m.converted);
      if (m.trap) end();
      reject(new Error(m.trap ? readerStoppedMessage("CAD") : readerMessage("CAD", m.message)));
    };
    w.onerror = (e) => {
      end();
      reject(new Error(readerMessage("CAD", e.message)));
    };
    w.postMessage({ format: req.format, bytes: req.bytes, name: req.name } satisfies NativeRequest);
  });
}

/**
 * A Solid Edge part's Parasolid streams meshed in a worker of their own (parasolid.worker.ts, the one that meshes a
 * drawing's solids), ended once it answers; a stream it couldn't mesh is null.
 */
export const meshXtInWorker: XtMeshStreams = (streams) =>
  new Promise((resolve, reject) => {
    const w = new Worker(new URL("./parasolid.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<XtReply>) => {
      w.terminate();
      const m = e.data;
      if (m.type === "error") return reject(new Error(readerMessage("Parasolid", m.message)));
      const byId = new Map(m.results.map((r) => [r.id, r.triangles]));
      resolve(streams.map((_, id) => byId.get(id) ?? null));
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(readerMessage("Parasolid", e.message)));
    };
    w.postMessage({ jobs: streams.map((xt, id) => ({ id, xt: xt.slice() })) } satisfies XtRequest);
  });
