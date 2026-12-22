// Writes a big 3MF or COLLADA export in a worker of its own (modelWrite.worker.ts), so the page stays live while the writer's
// WebAssembly writes the file: the page gathers the model and the worker writes it. Without a worker the page writes it as before.

import type { ColladaModel, ColladaVersion } from "@rodeo.build/collada";
import type { Model3D } from "@rodeo.build/format";
import { exportAside, seedRandom, trianglesOf, WORKER_FROM_TRIANGLES, writeInWorker } from "./exportAside.ts";
import { preparedModules, withWasm } from "./formatWasm.ts";
import type { ModelWriteRequest } from "./modelWrite.worker.ts";

/** What a worker is sent to write: a 3MF's model and textures, or a COLLADA model. */
export type ModelWriteJob =
  | { readonly kind: "3mf"; readonly model: Model3D; readonly textures: readonly (readonly [number, Uint8Array])[] }
  | { readonly kind: "dae"; readonly model: ColladaModel; readonly version: ColladaVersion | undefined };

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
  if (!exportAside.on || typeof Worker !== "function" || trianglesOf(job.model) < WORKER_FROM_TRIANGLES) return onPage();
  return writeInWorker(
    new URL("./modelWrite.worker.ts", import.meta.url),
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
