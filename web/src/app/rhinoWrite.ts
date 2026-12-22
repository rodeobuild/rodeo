// Writes a big Rhino (.3dm) export in a worker of its own (rhinoWrite.worker.ts), so the page stays live while rhino.wasm writes
// the file: the page hands over what the writer reads (the model, its 2D linework, the layer names, the file a drawing was opened
// from), copied, and the worker writes it. Without a worker the page writes it as before. Errors keep their messages.
// The writer's code is imported when an export runs, not with the editor's start-up script.

import type { export3dm as Export3dm, RhinoOver, RhinoVersion } from "@rodeo.build/rhino/write";
import { exportAside, seedRandom, trianglesOf, workerWorthIt, writeInWorker } from "./exportAside.ts";
import { preparedModules } from "./formatWasm.ts";
import { releaseRhino, rhinoLib } from "./rhino3dm.ts";
import type { RhinoWriteRequest } from "./rhinoWrite.worker.ts";

const TYPE = "model/vnd.3dm";

/** What export3dm reads: the model (with its textures and views), the 2D linework, the layer names and the file it goes back over. */
export interface RhinoWriteJob {
  readonly model: Parameters<typeof Export3dm>[0];
  readonly flat: Parameters<typeof Export3dm>[1];
  readonly names: Parameters<typeof Export3dm>[2];
  readonly version: RhinoVersion | undefined;
  readonly over: RhinoOver | undefined;
}

/** The .3dm file of a job as a Blob: written in a worker when one can start, else on the page (rhino.wasm, which the page loads). */
export async function write3dmFile(job: RhinoWriteJob): Promise<Blob> {
  const seed = exportAside.seed;
  const onPage = async (): Promise<Blob> => {
    const { export3dm: write } = await import("@rodeo.build/rhino/write");
    const rhino = await rhinoLib();
    if (seed !== null) seedRandom(seed);
    try {
      return new Blob([write(job.model, job.flat, job.names, rhino, job.version, job.over) as BlobPart], { type: TYPE });
    } finally {
      releaseRhino();
    }
  };
  // a small drawing is written on the page: the worker's start costs more than the page is held for
  if (!workerWorthIt(trianglesOf(job.model), RHINO_FROM_TRIANGLES)) return onPage();
  return writeInWorker(
    () => new Worker(new URL("./rhinoWrite.worker.ts", import.meta.url), { type: "module" }),
    (worker) => {
      const request: RhinoWriteRequest = { ...job, modules: preparedModules(["rhino"]), seed };
      worker.postMessage(request);
    },
    onPage,
  );
}

/**
 * The triangles from which a 3DM is written in a worker. Measured (redraw.md): 18,000 to 22,000 triangles held the page 83 to 450 ms,
 * and 1,170 held it 17 ms, so 15,000 sits between them.
 */
export const RHINO_FROM_TRIANGLES = 15_000;
