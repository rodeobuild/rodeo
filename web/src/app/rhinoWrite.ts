// Writes a big Rhino (.3dm) export in a worker of its own (rhinoWrite.worker.ts), so the page stays live while rhino.wasm writes
// the file: the page hands over what the writer reads (the model, its 2D linework, the layer names, the file a drawing was opened
// from), copied, and the worker writes it. Without a worker the page writes it as before. Errors keep their messages.

import { export3dm, type RhinoOver, type RhinoVersion } from "@rodeo.build/rhino/write";
import { exportAside, seedRandom, trianglesOf, WORKER_FROM_TRIANGLES, writeInWorker } from "./exportAside.ts";
import { preparedModules } from "./formatWasm.ts";
import { releaseRhino, rhinoLib } from "./rhino3dm.ts";
import type { RhinoWriteRequest } from "./rhinoWrite.worker.ts";

const TYPE = "model/vnd.3dm";

/** What export3dm reads: the model (with its textures and views), the 2D linework, the layer names and the file it goes back over. */
export interface RhinoWriteJob {
  readonly model: Parameters<typeof export3dm>[0];
  readonly flat: Parameters<typeof export3dm>[1];
  readonly names: Parameters<typeof export3dm>[2];
  readonly version: RhinoVersion | undefined;
  readonly over: RhinoOver | undefined;
}

/** The .3dm file of a job as a Blob: written in a worker when one can start, else on the page (rhino.wasm, which the page loads). */
export async function write3dmFile(job: RhinoWriteJob): Promise<Blob> {
  const seed = exportAside.seed;
  const onPage = async (): Promise<Blob> => {
    const rhino = await rhinoLib();
    if (seed !== null) seedRandom(seed);
    try {
      return new Blob([export3dm(job.model, job.flat, job.names, rhino, job.version, job.over) as BlobPart], { type: TYPE });
    } finally {
      releaseRhino();
    }
  };
  // a small drawing is written on the page: the worker's start costs more than the page is held for
  if (!exportAside.on || typeof Worker !== "function" || trianglesOf(job.model) < WORKER_FROM_TRIANGLES) return onPage();
  return writeInWorker(
    new URL("./rhinoWrite.worker.ts", import.meta.url),
    (worker) => {
      const request: RhinoWriteRequest = { ...job, modules: preparedModules(["rhino"]), seed };
      worker.postMessage(request);
    },
    onPage,
  );
}
