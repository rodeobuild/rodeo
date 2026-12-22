// The worker an OpenCascade read runs in (occtRead.ts starts it): it starts the WebAssembly the page starts, reads the file
// as the page would (the same readers, the same load) and answers with the model, its typed arrays transferred. It answers
// the page's progress as it goes and ends after the read, which frees OpenCascade's memory with it.

import { readBrep, readIges, readStep } from "@rodeo.build/step/read";
import { parseSat } from "@rodeo.build/acis/satFile";
import { readFcstd } from "@rodeo.build/fcstd";
import { usePrepared, withWasm } from "./formatWasm.ts";
import { occtLib, releaseOcct } from "./occtLib.ts";
import type { OccReply, OccRequest } from "./occtRead.ts";
import { buffersOf } from "./transfer.ts";

const post = (m: OccReply, transfer: Transferable[] = []): void => self.postMessage(m, { transfer });

// the page's own load: a fresh OpenCascade for each batch of a big file (the last one's memory stays while it lives)
const load = () => {
  releaseOcct();
  return occtLib();
};

self.onmessage = async (e: MessageEvent<OccRequest>) => {
  const { kind, bytes, modules } = e.data;
  try {
    usePrepared(modules);
    if (kind === "step" || kind === "iges" || kind === "brep") {
      await withWasm(import("@rodeo.build/step"), "step").catch(() => undefined);
    }
    const progress = (text: string): void => post({ type: "progress", text });
    let result: unknown;
    try {
      if (kind === "brep") result = await readBrep(bytes, load, { progress });
      else if (kind === "step") result = await readStep(bytes, load, { progress });
      else if (kind === "iges") result = await readIges(bytes, load);
      else if (kind === "sat") result = await parseSat(bytes, () => occtLib());
      else result = await readFcstd(bytes, load);
    } finally {
      releaseOcct();
    }
    post({ type: "done", result }, buffersOf(result));
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};

post({ type: "started" });
