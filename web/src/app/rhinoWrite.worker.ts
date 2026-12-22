// The worker a big Rhino export is written in (rhinoWrite.ts starts it): rhino.wasm writes the drawing the page gathered (export3dm),
// and the file comes back as a Blob. The worker ends after the write, which frees rhino3dm's memory with it.

import { export3dm, type RhinoVersion } from "@rodeo.build/rhino/write";
import { usePrepared, withWasm } from "./formatWasm.ts";
import { seedRandom } from "./exportAside.ts";
import { releaseRhino, rhinoLib } from "./rhino3dm.ts";
import type { RhinoWriteJob } from "./rhinoWrite.ts";

export interface RhinoWriteRequest extends RhinoWriteJob {
  /** the page's compiled rhino.wasm (preparedModules) */
  readonly modules: Readonly<Record<string, WebAssembly.Module>>;
  /** the export checks' seed for the writer's random numbers (exportAside.seed), or null */
  readonly seed: number | null;
}

/** `ready`: the worker's code has loaded, so what goes wrong after it is the drawing's, not the worker's. */
export type RhinoWriteReply =
  | { readonly type: "ready" }
  | { readonly type: "done"; readonly blob: Blob }
  | { readonly type: "error"; readonly name: string; readonly message: string; readonly stack?: string };

const RHINO_TYPE = "model/vnd.3dm";

const scope = self as unknown as { onmessage: ((e: MessageEvent<RhinoWriteRequest>) => void) | null; postMessage(message: RhinoWriteReply): void };

scope.onmessage = async ({ data }) => {
  try {
    usePrepared(data.modules);
    const rhino = await rhinoLib();
    await withWasm(import("@rodeo.build/rhino/wasm"), "rhino");
    // seeded once the modules have loaded (their start-up draws no numbers the writer then gets), as on the page
    if (data.seed !== null) seedRandom(data.seed);
    try {
      const bytes = export3dm(data.model, data.flat, data.names, rhino, data.version as RhinoVersion | undefined, data.over);
      scope.postMessage({ type: "done", blob: new Blob([bytes as BlobPart], { type: RHINO_TYPE }) });
    } finally {
      releaseRhino();
    }
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    scope.postMessage({ type: "error", name: e.name, message: e.message, stack: e.stack });
  }
};
scope.postMessage({ type: "ready" });
