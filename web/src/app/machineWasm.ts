// Starts @rodeo.build/machine's WebAssembly (holes, threads, gears, pulleys, chains, bearings, shafts, fasteners and the
// rest) the first time a machine part is drawn or the shaft dialog opens, not at start-up. Until it is in, and if it never comes, the package's TypeScript does the work,
// to the same values.

import { withWasm } from "./formatWasm.ts";

let started = false;

/** Starts machine.wasm, once: called where a machine part is first drawn and when the shaft dialog opens (its preview redraws the shaft at every change). */
export function startMachineWasm(): void {
  if (started) return;
  started = true;
  void withWasm(import("@rodeo.build/machine/wasm"), "machine").catch(() => undefined);
}
