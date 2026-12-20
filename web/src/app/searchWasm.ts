// Starts @rodeo.build/search's WebAssembly (the fuzzy matcher of Search Everything) the first time the search is opened, not
// at start-up. Until it is in, and if it never comes, the package's TypeScript does the work, to the same values.

import { withWasm } from "./formatWasm.ts";

let started = false;

/** Starts search.wasm, once: called where Search Everything is first opened. */
export function startSearchWasm(): void {
  if (started) return;
  started = true;
  // once in, its warm-up runs here in a moment of its own (warmHere), so the first search is not the first call
  void withWasm(import("@rodeo.build/search/wasm"), "search")
    .then(() => import("@rodeo.build/search/wasm"))
    .then(({ wasm }) => setTimeout(() => wasm.warmHere(), 0))
    .catch(() => undefined);
}
