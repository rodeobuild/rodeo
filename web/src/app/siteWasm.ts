// Starts @rodeo.build/site's WebAssembly (the site surface, its grading, the terrain tiles and the clipping of site
// features) the first time a site feature runs, not at start-up. Until it is in, and if it never comes, the package's
// TypeScript does the work, to the same values.

import { withWasm } from "./formatWasm.ts";

let started = false;

/** Starts site.wasm, once: called where a site model, the site context or a landmark (its faces, areas, schedules) is first used. */
export function startSiteWasm(): void {
  if (started) return;
  started = true;
  // once in, its warm-up runs here in a moment of its own (warmHere), so the first landmark read is not the first call
  void withWasm(import("@rodeo.build/site/wasm"), "site")
    .then(() => import("@rodeo.build/site/wasm"))
    .then(({ wasm }) => setTimeout(() => wasm.warmHere(), 0))
    .catch(() => undefined);
}
