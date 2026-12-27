// The worker an Archicad import runs in (plnImport.ts starts it): it reads the dropped file by
// ranges (itself, or through the page for a file the desktop app keeps on disk: rangePort.ts), makes
// the drawing (archicadImport.ts) and answers with its bytes, saying each step as it goes.

import { archicadDrawing, type ArchicadReply, type ArchicadRequest } from "./archicadImport.ts";
import type { ArchicadFacts } from "@rodeo.build/archicad/fileFacts";
import { rangeReader } from "./rangePort.ts";
import { loadCsgWasm } from "./csgWasm.ts";
import { usePrepared, withWasm } from "./formatWasm.ts";

const post = (m: ArchicadReply, transfer: Transferable[] = []): void => self.postMessage(m, { transfer });
const say = (step: string): void => post({ type: "progress", step });

self.onmessage = async (e: MessageEvent<ArchicadRequest>) => {
  const { source, name, modules } = e.data;
  try {
    // archicad.wasm as the page compiled it while the picker was open or the file was dragged in (formatWarm.ts), if it has
    usePrepared(modules);
    const { read, size } = rangeReader(source);
    // walls, slabs and library parts are cut by their openings with the booleans' WebAssembly, and the drafting is
    // read with archicad.wasm (packages/archicad/rust), or by the TypeScript if it doesn't start
    await Promise.all([loadCsgWasm(), withWasm(import("@rodeo.build/archicad"), "archicad").catch(() => undefined)]);
    const drawing = await archicadDrawing(read, size, name, say);
    post({ type: "done", drawing }, [drawing.bytes.buffer]);
  } catch (err) {
    const details = (err as { details?: ArchicadFacts } | null)?.details;
    post({ type: "error", message: err instanceof Error ? err.message : String(err), ...(details ? { details } : {}) });
  }
};
