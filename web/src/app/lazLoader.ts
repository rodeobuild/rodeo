// laz-perf for the editor: the LAZ decoder finds its WebAssembly file here, where Vite serves it from node_modules.
// Passed to readLasFile, loaded only when a LAZ file is opened. Under Node it is undefined: laz-perf finds its own file.

/** The URL of laz-perf's WebAssembly file in the browser, or undefined under Node. */
export function lazWasm(): string | undefined {
  if (typeof process !== "undefined" && process.versions?.node) return undefined;
  return new URL("../../node_modules/laz-perf/lib/web/laz-perf.wasm", import.meta.url).href;
}
