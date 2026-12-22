// The worker a big 3MF, COLLADA, STEP or IGES export is written in (modelWrite.ts starts it): the page hands over the model it gathered (plain
// data, copied), the writer's WebAssembly writes the file, and the file comes back as a Blob. The worker ends after the write.

import type { ColladaModel, ColladaVersion } from "@rodeo.build/collada";
import type { Model3D } from "@rodeo.build/format";
import { seedRandom } from "./exportAside.ts";
import { writeBrep, type BrepJob, type BrepResult } from "./brepWrite.ts";
import { usePrepared, withWasm } from "./formatWasm.ts";

/** What the page gathered: the 3MF's model and its texture pictures, the COLLADA model built from the drawing, or a STEP's or IGES's solids. */
export type ModelWriteRequest =
  | { readonly kind: "3mf"; readonly model: Model3D; readonly textures: readonly (readonly [number, Uint8Array])[]; readonly modules: Readonly<Record<string, WebAssembly.Module>>; readonly seed: number | null }
  | { readonly kind: "dae"; readonly model: ColladaModel; readonly version: ColladaVersion | undefined; readonly modules: Readonly<Record<string, WebAssembly.Module>>; readonly seed: number | null }
  | { readonly kind: "brep"; readonly job: BrepJob; readonly modules: Readonly<Record<string, WebAssembly.Module>> };

/** `ready`: the worker's code has loaded, so what goes wrong after it is the drawing's, not the worker's. */
export type ModelWriteReply =
  | { readonly type: "ready" }
  | ({ readonly type: "done"; readonly blob: Blob } & Partial<Omit<BrepResult, "blob">>)
  | { readonly type: "error"; readonly name: string; readonly message: string; readonly stack?: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<ModelWriteRequest>) => void) | null; postMessage(message: ModelWriteReply): void };

scope.onmessage = async ({ data }) => {
  try {
    usePrepared(data.modules);
    if (data.kind === "3mf") {
      const { export3mf } = await withWasm(import("@rodeo.build/3mf"), "3mf");
      if (data.seed !== null) seedRandom(data.seed);
      const images = new Map(data.textures);
      const bytes = export3mf(data.model, (i) => images.get(i));
      scope.postMessage({ type: "done", blob: new Blob([bytes as BlobPart], { type: "model/3mf" }) });
    } else if (data.kind === "brep") {
      scope.postMessage({ type: "done", ...(await writeBrep(data.job)) });
    } else {
      const { exportColladaParts } = await withWasm(import("@rodeo.build/collada"), "collada");
      if (data.seed !== null) seedRandom(data.seed);
      scope.postMessage({ type: "done", blob: new Blob(exportColladaParts(data.model, undefined, data.version) as BlobPart[], { type: "model/vnd.collada+xml" }) });
    }
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    scope.postMessage({ type: "error", name: e.name, message: e.message, stack: e.stack });
  }
};
scope.postMessage({ type: "ready" });
