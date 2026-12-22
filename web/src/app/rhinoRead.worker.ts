// The worker a big Rhino file is read in (rhinoRead.ts starts it): rhino3dm and rhino.wasm read the file as the page
// would (read3dm, the same steps), the breps saved without render meshes are meshed here by OpenCascade, and the model
// comes back with its numbers transferred. Each step of the reading is posted so the page's card shows it, as it did
// when the page read the file. The worker ends after the read, which frees rhino3dm's and OpenCascade's memory with it.

import { read3dm, type Read3dmStep, type RhinoMeshFile } from "@rodeo.build/rhino/read";
import { usePrepared, withWasm } from "./formatWasm.ts";
import { rhinoLib, releaseRhino } from "./rhino3dm.ts";
import { occtLib, releaseOcct } from "./occtLib.ts";
import { buffersOf } from "./transfer.ts";

export interface RhinoReadRequest {
  /** the file itself: the worker reads its bytes, so the page never holds a copy */
  readonly file: Blob;
  readonly name: string;
  /** the page's compiled rhino.wasm (preparedModules) */
  readonly modules: Readonly<Record<string, WebAssembly.Module>>;
}

/** `ready`: the worker's code has loaded, so what goes wrong after it is the file's, not the worker's. */
export type RhinoReadReply =
  | { readonly type: "ready" }
  | { readonly type: "step"; readonly step: Read3dmStep }
  | { readonly type: "done"; readonly model: RhinoMeshFile }
  | { readonly type: "error"; readonly name: string; readonly message: string; readonly stack?: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<RhinoReadRequest>) => void) | null; postMessage(message: RhinoReadReply, transfer?: Transferable[]): void };

scope.onmessage = async ({ data }) => {
  let meshing = false;
  try {
    usePrepared(data.modules);
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    const rhino = await rhinoLib();
    await withWasm(import("@rodeo.build/rhino/wasm"), "rhino");
    const model = await (async () => {
      try {
        const steps = read3dm(bytes, rhino, data.name);
        let reply: unknown;
        for (;;) {
          const step = steps.next(reply as never);
          if (step.done) return step.value;
          scope.postMessage({ type: "step", step: step.value });
          reply = undefined;
          // OpenCascade only for a file with breps saved without their render meshes (a Rhino 9 file's)
          if (step.value.meshing?.done === 0) {
            meshing = true;
            const [{ bodyMesher }, { RHINO_MESHING }, occt] = await Promise.all([import("@rodeo.build/brep"), import("@rodeo.build/rhino/rhinoBrep"), occtLib()]);
            reply = bodyMesher(occt, RHINO_MESHING);
          }
        }
      } finally {
        releaseRhino();
        if (meshing) releaseOcct();
      }
    })();
    scope.postMessage({ type: "done", model }, buffersOf(model));
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    scope.postMessage({ type: "error", name: e.name, message: e.message, stack: e.stack });
  }
};
scope.postMessage({ type: "ready" });
