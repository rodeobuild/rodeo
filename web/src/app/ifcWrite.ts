// Writes a big IFC export in a worker of its own (ifcWrite.worker.ts), so the page stays live while ifc.wasm writes the file:
// the page gathers what the writer reads (gatherIfcForModule, the same copy the page's own write would use) and sends it to the
// worker in pieces, a few thousand entries at a time with a yield between, so no copy holds the page for long. A drawing under the
// module's gate, or a page with no worker, is written on the page as before. The worker ends after the write.
// The writer's code is imported when an export runs, not with the editor's start-up script.

import type { IfcEntryInput, IfcInput, IfcVersion } from "@rodeo.build/ifc/write";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { exportAside, seedRandom, writeInWorker } from "./exportAside.ts";
import { preparedModules } from "./formatWasm.ts";
import { exportMap } from "./mapOrigin.ts";
import type { IfcWriteRequest } from "./ifcWrite.worker.ts";

const TYPE = "application/x-step";
/** Objects (entries, records and fields) copied to the worker in one message: about 15 ms of the page's copy. */
const OBJECTS_PER_PIECE = 100_000;

/**
 * The IFC file of the layers' drawing as a Blob: written in a worker when the module writes it and a worker can start, else on
 * the page (exportIfcParts). The drawing is gathered when this is called, so edits made afterwards are not in the file.
 */
export async function writeIfcFile(doc: VwxDocument, layers: ReadonlySet<string>, fileName: string, version: IfcVersion | undefined): Promise<Blob> {
  // a drawing opened from a file in a map's coordinates goes back to them, asked before the write takes its time
  const at = exportMap();
  const file = await written(doc, layers, fileName, version);
  return at ? (await import("@rodeo.build/ifc/site")).placeSiteBlob(file, at) : file;
}

async function written(doc: VwxDocument, layers: ReadonlySet<string>, fileName: string, version: IfcVersion | undefined): Promise<Blob> {
  const ifc = await import("@rodeo.build/ifc/write");
  const { partsBlob } = await import("@rodeo.build/codecs");
  const seed = exportAside.seed;
  if (seed !== null) seedRandom(seed);
  const onPage = (): Blob => partsBlob(ifc.exportIfcParts(doc, layers, fileName, undefined, version), TYPE);
  if (!exportAside.on || typeof Worker !== "function") return onPage();
  const input = ifc.gatherIfcForModule(doc, layers, fileName, new Date(), version ?? ifc.IFC_DEFAULT);
  // the TypeScript writer's drawings (and any the module is not warm for) stay on the page
  if (!input) return onPage();
  return writeInWorker(
    () => new Worker(new URL("./ifcWrite.worker.ts", import.meta.url), { type: "module" }),
    (worker) => send(worker, input),
    () => partsBlob(ifc.writeGathered(input), TYPE),
  );
}

/** Sends the gathered input to the worker: the head, then the entries in pieces with a yield between, then the end. */
async function send(worker: Worker, input: IfcInput): Promise<void> {
  const { entries, ...head } = input;
  const post = (m: IfcWriteRequest): void => worker.postMessage(m);
  post({ type: "begin", modules: preparedModules(["ifc"]), fileType: TYPE });
  post({ type: "head", head });
  let piece: IfcEntryInput[] = [];
  let records = 0;
  for (const entry of entries) {
    piece.push(entry);
    // what the copy costs: an entry, its records and their fields are each an object
    records += 1 + entry.records.reduce((n, r) => n + 1 + r.fields.length, 0);
    if (records >= OBJECTS_PER_PIECE) {
      post({ type: "entries", entries: piece });
      piece = [];
      records = 0;
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  if (piece.length) post({ type: "entries", entries: piece });
  post({ type: "end" });
}
