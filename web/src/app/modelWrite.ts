// Writes a big 3MF, COLLADA, STEP or IGES export in a worker of its own (modelWrite.worker.ts), so the page stays live while the writer's
// WebAssembly writes the file: the page gathers the model and the worker writes it. Without a worker the page writes it as before.

import type { ColladaModel, ColladaVersion } from "@rodeo.build/collada";
import type { Model3D } from "@rodeo.build/format";
import { writeBrep, type BrepJob, type BrepResult } from "./brepWrite.ts";
import { exportAside, seedRandom, trianglesOf, workerWorthIt, writeInWorker, writeResultInWorker } from "./exportAside.ts";
import { preparedModules, withWasm } from "./formatWasm.ts";
import type { ModelWriteRequest } from "./modelWrite.worker.ts";

/** What a worker is sent to write: a 3MF's model and textures, or a COLLADA model. */
export type ModelWriteJob =
  | { readonly kind: "3mf"; readonly model: Model3D; readonly textures: readonly (readonly [number, Uint8Array])[] }
  | { readonly kind: "dae"; readonly model: ColladaModel; readonly version: ColladaVersion | undefined };

/**
 * The triangles from which a 3MF or COLLADA is written in a worker, per format (measured, redraw.md). 3MF: 22,000 triangles held the
 * page 17 ms and the worker adds 50 to 80% wall time; at 342,000 the page held 450 ms. COLLADA: 22,000 held it 11 to 17 ms, and at
 * 342,000 it held 67 ms while the worker added 30% wall time.
 */
export const MODEL_FROM_TRIANGLES = { "3mf": 50_000, dae: 300_000 } as const;

/** The file of a job as a Blob: written in a worker when one can start, else on the page. */
export async function writeModelFile(job: ModelWriteJob): Promise<Blob> {
  const seed = exportAside.seed;
  const onPage = async (): Promise<Blob> => {
    if (job.kind === "3mf") {
      const { export3mf } = await withWasm(import("@rodeo.build/3mf"), "3mf");
      if (seed !== null) seedRandom(seed);
      const images = new Map(job.textures);
      return new Blob([export3mf(job.model, (i) => images.get(i)) as BlobPart], { type: "model/3mf" });
    }
    const { exportColladaParts } = await withWasm(import("@rodeo.build/collada"), "collada");
    if (seed !== null) seedRandom(seed);
    return new Blob(exportColladaParts(job.model, undefined, job.version) as BlobPart[], { type: "model/vnd.collada+xml" });
  };
  // a small model is written on the page: the worker's start costs more than the page is held for
  if (!workerWorthIt(trianglesOf(job.model), MODEL_FROM_TRIANGLES[job.kind])) return onPage();
  return writeInWorker(
    () => new Worker(new URL("./modelWrite.worker.ts", import.meta.url), { type: "module" }),
    (worker) => {
      const request: ModelWriteRequest =
        job.kind === "3mf"
          ? { kind: "3mf", model: job.model, textures: job.textures, modules: preparedModules(["3mf"]), seed }
          : { kind: "dae", model: job.model, version: job.version, modules: preparedModules(["collada"]), seed };
      worker.postMessage(request);
    },
    onPage,
  );
}

/** The triangles from which a STEP or IGES is written in a worker (measured, redraw.md). */
export const BREP_FROM_TRIANGLES = 20_000;

/** A STEP or IGES file and what it holds: written in a worker for a big model when one can start, else on the page. */
export async function writeBrepFile(what: Omit<BrepJob, "now">): Promise<BrepResult> {
  if (exportAside.seed !== null) seedRandom(exportAside.seed);
  const job: BrepJob = { ...what, now: new Date() };
  const onPage = (): Promise<BrepResult> => writeBrep(job);
  if (!workerWorthIt(trianglesOf(job.model), BREP_FROM_TRIANGLES)) return onPage();
  return writeResultInWorker<BrepResult>(
    () => new Worker(new URL("./modelWrite.worker.ts", import.meta.url), { type: "module" }),
    (worker) => {
      const request: ModelWriteRequest = { kind: "brep", job, modules: preparedModules(["step"]) };
      worker.postMessage(request);
    },
    onPage,
  );
}
