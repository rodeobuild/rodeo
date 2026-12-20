// Starts @rodeo.build/agent's WebAssembly (the solids' closure, for the checks the agent's tools run on its model) the
// first time an agent's tools are made, not at start-up. Until it is in, and if it never comes, the package's
// TypeScript does the work, to the same values.

import { withWasm } from "../../app/formatWasm.ts";

let started = false;

/** Starts agent.wasm, once: called where an agent's tools are first made. */
export function startAgentWasm(): void {
  if (started) return;
  started = true;
  void withWasm(import("@rodeo.build/agent/wasm"), "agent").catch(() => undefined);
}
