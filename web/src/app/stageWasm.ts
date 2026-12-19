// Starts @rodeo.build/stage's WebAssembly (the detail shapes, the stage and its layout, the wash plan and the lighting
// devices' maths) the first time a stage, a detail or a wash is built, not at start-up. Until it is in, and if it never
// comes, the package's TypeScript does the work, to the same values.

import { withWasm } from "./formatWasm.ts";

let started = false;

/** Starts stage.wasm, once: called where a stage, a detail or a wash is first built. */
export function startStageWasm(): void {
  if (started) return;
  started = true;
  void withWasm(import("@rodeo.build/stage/wasm"), "stage").catch(() => undefined);
}
