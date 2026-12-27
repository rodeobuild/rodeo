// The worker an IFC export of a big drawing is written in (ifcWrite.ts starts it): ifc.wasm writes the gathered input the page
// made (gatherIfcForModule), and the file comes back as a Blob, which is cheap to hand over. The input comes in pieces: the head
// (everything but the entries), then the entries a few thousand at a time, so each copy the page makes is short; the write
// starts at the end message. The worker ends after the write.

import { writeGathered, type IfcEntryInput, type IfcInput } from "@rodeo.build/ifc/write";
import { usePrepared, withWasm } from "./formatWasm.ts";

/** What the page sends, in order: `head` once, `entries` any number of times, then `end`. */
export type IfcWriteRequest =
  | { readonly type: "begin"; readonly modules: Readonly<Record<string, WebAssembly.Module>>; readonly fileType: string }
  | { readonly type: "head"; readonly head: Omit<IfcInput, "entries"> }
  | { readonly type: "entries"; readonly entries: readonly IfcEntryInput[] }
  | { readonly type: "end" };

/** `ready`: the worker's code has loaded, so what goes wrong after it is the drawing's, not the worker's. */
export type IfcWriteReply =
  | { readonly type: "ready" }
  | { readonly type: "done"; readonly blob: Blob }
  | { readonly type: "error"; readonly name: string; readonly message: string; readonly stack?: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<IfcWriteRequest>) => void) | null; postMessage(message: IfcWriteReply): void };

let fileType = "";
let head: Omit<IfcInput, "entries"> | null = null;
let entries: IfcEntryInput[] = [];
/** ifc.wasm starting: the pieces arrive while it does, so the end waits for it (else the TypeScript writer would write). */
let starting: Promise<unknown> = Promise.resolve();

scope.onmessage = async ({ data }) => {
  try {
    if (data.type === "begin") {
      usePrepared(data.modules);
      fileType = data.fileType;
      starting = withWasm(import("@rodeo.build/ifc/wasm"), "ifc");
      await starting;
    } else if (data.type === "head") {
      head = data.head;
    } else if (data.type === "entries") {
      for (const e of data.entries) entries.push(e);
    } else {
      await starting;
      if (!head) throw new Error("the IFC write has no drawing");
      const input: IfcInput = { ...head, entries };
      // each piece leaves memory as a Blob of its own, and they join into one here, so the page is handed the file itself
      const pieces: Blob[] = [];
      writeGathered(input, (piece) => pieces.push(new Blob([piece])));
      head = null;
      entries = [];
      scope.postMessage({ type: "done", blob: new Blob(pieces, { type: fileType }) });
    }
  } catch (err) {
    head = null;
    entries = [];
    const e = err instanceof Error ? err : new Error(String(err));
    scope.postMessage({ type: "error", name: e.name, message: e.message, stack: e.stack });
  }
};
scope.postMessage({ type: "ready" });
