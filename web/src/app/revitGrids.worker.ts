// The grids of a Revit file, read in a worker of their own: revitImport.worker.ts starts it as it starts reading the model,
// so the grids' census of the file's records (rvt-rs's saved parameters, most of it) and the partitions' search run beside
// rvt-rs's read of the model, not after it. The same calls as revitGrids, so the same grids; the answer is the GridFile itself,
// which the structured clone carries as it is.

import init, * as rvt from "../../vendor/rvt-rs/rvt.js";
import { withRetries } from "./rvtBrowser.ts";
import { usePrepared, withWasm } from "./formatWasm.ts";
import { revitCensus, revitGrids } from "./revitImport.ts";
import type { RecordClassIds } from "@rodeo.build/rvt/rvtClassIds";
import type { GridFile } from "@rodeo.build/rvt/rvtRecordGrids";

export type GridsRequest = { bytes: Uint8Array; modules?: Record<string, WebAssembly.Module> };
export type GridsReply = { type: "grids"; grids: GridFile | undefined; census?: RecordClassIds };

self.onmessage = async (e: MessageEvent<GridsRequest>) => {
  let grids: GridFile | undefined;
  let census: RecordClassIds | undefined;
  try {
    usePrepared(e.data.modules);
    await withRetries(() => init({ module_or_path: new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url) }));
    await Promise.all([withWasm(import("@rodeo.build/codecs"), "codecs").catch(() => undefined), withWasm(import("@rodeo.build/rvt/wasm"), "rvt").catch(() => undefined)]);
    // the census of the Grid and Level records is read once, for the grids here and the levels in the model's worker
    census = revitCensus(rvt, e.data.bytes);
    grids = revitGrids(rvt, e.data.bytes, undefined, census);
  } catch {
    // the drawing is made without grids, as when they can't be read
    grids = undefined;
  }
  self.postMessage({ type: "grids", grids, census } satisfies GridsReply);
};
