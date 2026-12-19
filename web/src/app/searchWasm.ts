// Starts @rodeo.build/search's WebAssembly (the fuzzy matcher of Search Everything) the first time the search is opened, not
// at start-up. Until it is in, and if it never comes, the package's TypeScript does the work, to the same values.

import { withWasm } from "./formatWasm.ts";

let started = false;

/** Starts search.wasm, once: called where Search Everything is first opened. */
export function startSearchWasm(): void {
  if (started) return;
  started = true;
  void withWasm(import("@rodeo.build/search/wasm"), "search").catch(() => undefined);
}
