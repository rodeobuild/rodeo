// Starts @rodeo.build/building's WebAssembly (the roof face, the roof framer and the wall framer's sums) the first time a
// roof or wall is framed, not at start-up. Until it is in, and if it never comes, the package's TypeScript does the work,
// to the same values.

import { withWasm } from "./formatWasm.ts";
import { onRefitWarn } from "@rodeo.build/building/spaceRefit";

// a refit that fails says why in the console (the package itself has no console)
onRefitWarn((err) => console.warn(err));

let started = false;

/** Starts building.wasm, once: called where a wall or roof is first framed. */
export function startBuildingWasm(): void {
  if (started) return;
  started = true;
  void withWasm(import("@rodeo.build/building/wasm"), "building").catch(() => undefined);
}
