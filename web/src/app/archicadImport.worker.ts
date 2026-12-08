// The worker an Archicad import runs in (plnImport.ts starts it): it reads the dropped file by
// ranges (itself, or through the page for a file the desktop app keeps on disk: rangePort.ts), makes
// the drawing (archicadImport.ts) and answers with its bytes, saying each step as it goes.

import { archicadDrawing, type ArchicadReply, type ArchicadRequest } from "./archicadImport.ts";
import { rangeReader } from "./rangePort.ts";
import { loadCsgWasm } from "./csgWasm.ts";

const post = (m: ArchicadReply, transfer: Transferable[] = []): void => self.postMessage(m, { transfer });
const say = (step: string): void => post({ type: "progress", step });

self.onmessage = async (e: MessageEvent<ArchicadRequest>) => {
  const { source, name } = e.data;
  try {
    const { read, size } = rangeReader(source);
    // walls, slabs and library parts are cut by their openings with the booleans' WebAssembly
    await loadCsgWasm();
    const drawing = await archicadDrawing(read, size, name, say);
    post({ type: "done", drawing }, [drawing.bytes.buffer]);
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
