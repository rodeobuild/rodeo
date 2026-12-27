// The worker a Revit import runs in (revitFile.ts starts it): it loads rvt-rs's WebAssembly, reads
// the model, makes the drawing (revitImport.ts) and answers with its bytes, saying each step as it
// goes. Then, with the drawing open and elements in it still drawn as boxes, it loads the build of
// rvt-rs that has the slow last pass (vendor/rvt-rs-detail), reads the file again for the elements
// only that pass draws in full and, when there are any, answers with the drawing made again with them.

import init, * as rvt from "../../vendor/rvt-rs/rvt.js";
import { needSimd, withRetries } from "./rvtBrowser.ts";
import { loadCsgWasm } from "./csgWasm.ts";
import { usePrepared, withWasm } from "./formatWasm.ts";
import { leftAsBoxes, readDetailWith, readerTrapped, readPlainWith, readWith } from "@rodeo.build/rvt/rvtModel";
import { revitDrawing, revitLevels, type RevitGridsMessage, type RevitReply, type RevitRequest } from "./revitImport.ts";
import type { GridFile } from "@rodeo.build/rvt/rvtRecordGrids";
import type { RecordClassIds } from "@rodeo.build/rvt/rvtClassIds";

const post = (m: RevitReply, transfer: Transferable[] = []): void => self.postMessage(m, { transfer });
const say = (step: string): void => post({ type: "progress", step });

// the grids, when the page sends them: its grids worker (revitGrids.worker.ts) answers the page, which passes the answer on here
// (a worker started by a worker answers its messages only once that worker stops running, so the page starts it)
let gridsReady: ((grids: GridsAnswer) => void) | null = null;
/** the grids worker's answer: the grids and the census they were read from */
type GridsAnswer = { grids: GridFile | undefined; census?: RecordClassIds };

self.onmessage = async (e: MessageEvent<RevitRequest | RevitGridsMessage>) => {
  if ("type" in e.data) {
    gridsReady?.({ grids: e.data.grids, census: e.data.census });
    return;
  }
  let read;
  let levels;
  // the reader's instance, for how much memory it held when it stopped (4,096 MB is all a 32-bit one can)
  let wasm: { memory?: WebAssembly.Memory } | undefined;
  // a model read plain leaves its grids out, as it always did; else they are waited for where the drawing needs them
  const gridsOf = new Promise<GridsAnswer>((resolve) => (gridsReady = resolve));
  let grids: GridFile | undefined;
  // the census the grids were read from, for the levels below (undefined when the grids are not waited for)
  let census: RecordClassIds | undefined;
  try {
    // the format modules the page has compiled already (formatWarm.ts, main.ts), so they are not fetched and compiled again
    usePrepared(e.data.modules);
    say("Loading the Revit reader");
    needSimd();
    wasm = await withRetries(() => init({ module_or_path: new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url) }));
    // openings are cut from wall bodies with the booleans' WebAssembly, the records inflated with codecs' and the saved
    // meshes read with glTF's; the grids' and levels' partitions are inflated and searched with rvt's (a 56 MB partition's
    // grids in 1.4 s against 2.0)
    await Promise.all([
      loadCsgWasm(),
      withWasm(import("@rodeo.build/codecs"), "codecs").catch(() => undefined),
      withWasm(import("@rodeo.build/gltf"), "gltf").catch(() => undefined),
      withWasm(import("@rodeo.build/rvt/wasm"), "rvt").catch(() => undefined),
      // the drawing's plain mesh parts are made in one vwx call (op 925) of 32 faces or more: faster than the TypeScript
      // with the compile counted (RUST-COVERAGE, 2026-12-15)
      withWasm(import("@rodeo.build/vwx/wasm"), "vwx").catch(() => undefined),
    ]);
    read = e.data.plain ? readPlainWith(rvt, e.data.bytes, say) : readWith(rvt, e.data.bytes, say);
    // a model read plain is one the full read ran out of memory on: its grids are left out too; else the grids come from their worker
    if (!e.data.plain) say("Reading the grids");
    const answer = e.data.plain ? undefined : await gridsOf;
    grids = answer?.grids;
    census = answer?.census;
    // the records' levels are read only where rvt-rs gives no storeys (the 2016 to 2027 samples)
    levels = e.data.plain || read.model.building_storeys.length ? undefined : revitLevels(rvt, e.data.bytes, say, census);
    // the IFC openings' outlines for holes in walls drawn as bodies; not for a model read plain, which the full read ran out of memory on
    const model = read.model;
    const drawing = revitDrawing(read, e.data.name, say, grids, levels, e.data.plain ? undefined : () => rvt.modelToIfcStep(model));
    post({ type: "done", drawing }, [drawing.bytes.buffer]);
  } catch (err) {
    // a trapped reader is spent, and its memory stays taken while this worker lives: the caller starts another for the plain read
    const memoryMb = wasm?.memory ? Math.round(wasm.memory.buffer.byteLength / 1048576) : undefined;
    post({ type: "error", message: err instanceof Error ? err.message : String(err), trapped: readerTrapped(err) && !e.data.plain, ...(memoryMb !== undefined ? { memoryMb } : {}) });
    return;
  }
  // a model read plain was too big for the full read, so the slower one would fail the same way; and one with every
  // element drawn has nothing for it
  if (read.plain || !leftAsBoxes(read.model).size) {
    post({ type: "detail", drawing: null, count: 0 });
    return;
  }
  try {
    const detail = await import("../../vendor/rvt-rs-detail/rvt.js");
    await detail.default({ module_or_path: new URL("../../vendor/rvt-rs-detail/rvt_bg.wasm", import.meta.url) });
    const more = readDetailWith(detail, e.data.bytes, read, rvt);
    const drawing = more ? revitDrawing(more.read, e.data.name, undefined, grids, levels, () => rvt.modelToIfcStep(more.read.model)) : null;
    post({ type: "detail", drawing, count: more?.count ?? 0 }, drawing ? [drawing.bytes.buffer] : []);
  } catch {
    // the drawing as opened stands
    post({ type: "detail", drawing: null, count: 0 });
  }
};
