// Writes a big IFC export in a worker of its own (ifcWrite.worker.ts), so the page stays live while ifc.wasm writes the file:
// the page gathers what the writer reads (gatherIfcForModule, the same copy the page's own write would use) and sends it to the
// worker in pieces, a few thousand entries at a time with a yield between, so no copy holds the page for long. A drawing under the
// module's gate, or a page with no worker, is written on the page as before. The worker ends after the write.

import { exportIfcParts, gatherIfcForModule, IFC_DEFAULT, writeGathered, type IfcEntryInput, type IfcInput, type IfcVersion } from "@rodeo.build/ifc/write";
import { partsBlob } from "@rodeo.build/codecs";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { preparedModules } from "./formatWasm.ts";
import { exportAside, seedRandom, writeInWorker } from "./exportAside.ts";
import type { IfcWriteRequest } from "./ifcWrite.worker.ts";

const TYPE = "application/x-step";
/** Objects (entries, records and fields) copied to the worker in one message: about 15 ms of the page's copy. */
const OBJECTS_PER_PIECE = 100_000;

/**
 * The IFC file of the layers' drawing as a Blob: written in a worker when the module writes it and a worker can start, else on
 * the page (exportIfcParts). The drawing is gathered when this is called, so edits made afterwards are not in the file.
 */
export async function writeIfcFile(doc: VwxDocument, layers: ReadonlySet<string>, fileName: string, version: IfcVersion | undefined): Promise<Blob> {
  const seed = exportAside.seed;
  if (seed !== null) seedRandom(seed);
  const onPage = (): Blob => partsBlob(exportIfcParts(doc, layers, fileName, undefined, version), TYPE);
  if (!exportAside.on || typeof Worker !== "function") return onPage();
  const input = gatherIfcForModule(doc, layers, fileName, new Date(), version ?? IFC_DEFAULT);
  // the TypeScript writer's drawings (and any the module is not warm for) stay on the page
  if (!input) return onPage();
  return writeInWorker(new URL("./ifcWrite.worker.ts", import.meta.url), (worker) => send(worker, input), () => partsBlob(writeGathered(input), TYPE));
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
