// Starts @rodeo.build/machine's WebAssembly (the holes, slots, hole patterns, screw threads and keyways) the first time a
// machine part is drawn, not at start-up. Until it is in, and if it never comes, the package's TypeScript does the work,
// to the same values.

import { withWasm } from "./formatWasm.ts";

let started = false;

/** Starts machine.wasm, once: called where a machine part is first drawn. */
export function startMachineWasm(): void {
  if (started) return;
  started = true;
  void withWasm(import("@rodeo.build/machine/wasm"), "machine").catch(() => undefined);
}
