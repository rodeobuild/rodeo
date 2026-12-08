// web-ifc for the editor and its page worker: the package reads IFC through web-ifc, and the browser finds its WebAssembly
// here, where Vite serves it from node_modules. Loaded only when an IFC file is opened or written.

import { ifcReader as loadIfc, releaseIfc } from "@rodeo.build/ifc/read";

/** web-ifc, loaded and initialised once; a failed load is tried again next time (see the package's ifcReader). */
export function ifcReader() {
  return loadIfc(() => new URL("../../node_modules/web-ifc/web-ifc.wasm", import.meta.url).href);
}

export { releaseIfc };
