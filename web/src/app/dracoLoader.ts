// Google's Draco decoder for the editor: draco3d finds its WebAssembly file here, where Vite serves it from node_modules.
// Loaded only when a file has Draco geometry. Under Node it is undefined: draco3d finds its own file.

/** The URL of draco3d's WebAssembly decoder in the browser, or undefined under Node. */
export function dracoWasm(): string | undefined {
  if (typeof process !== "undefined" && process.versions?.node) return undefined;
  return new URL("../../node_modules/draco3d/draco_decoder.wasm", import.meta.url).href;
}
