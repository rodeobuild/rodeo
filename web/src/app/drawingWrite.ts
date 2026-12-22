// Writes a big drawing export in a worker of its own (drawingWrite.worker.ts), so the page stays live while the writer runs: the
// page sends the drawing's records (one message, copied once: structured clone) with the job's arguments, and the worker makes the
// drawing from them and runs the same job (drawingRun.ts). A drawing under the gate, one with parts still in its file (the worker
// has no copy of those), or a page with no worker, runs the job on the page. A worker that fails before it is ready has not
// started: the page runs the job then.

import { currentTurnSteps } from "@rodeo.build/vwx/model3d";
import { xtAnswers } from "@rodeo.build/vwx/parasolid";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { exportAside, writeResultInWorker } from "./exportAside.ts";
import { preparedModules } from "./formatWasm.ts";
import type { DrawingAnswer, DrawingJob } from "./drawingRun.ts";
import { runDrawingJob } from "./drawingRun.ts";
import type { DrawingRequest } from "./drawingWrite.worker.ts";

/**
 * A drawing with this many records or more is written in a worker. What the page was held for on public samples, by records:
 * SketchUp 0.5 s at 18,000, 1.5 s at 187,000 and 34 s at 1.3 million; EPS 650 ms, DXF 150 and OBJ 50 at 187,000, all three under
 * 20 at 22,000; EMF 280 ms, PDF and 3DS 50 at 187,000, and 1.5 s, 0.5 and 0.85 at 1.3 million. A worker holds it for one or two frames and adds 50 to 150 ms in all.
 */
export const DRAWING_FROM_RECORDS: Readonly<Record<DrawingJob["format"], number>> = { skp: 10_000, dxf: 50_000, eps: 50_000, obj: 100_000, emf: 100_000, "3ds": 300_000, pdf: 500_000 };

/** What a drawing's job takes besides the job: the objects hidden in the open drawing. */
export interface DrawingCall {
  readonly hidden: readonly string[];
  readonly job: DrawingJob;
}

/** What the Model holds beside its objects (container.ts): its header and records, its document info, and whether parts are still in its file. */
interface DrawingParts {
  readonly header: Uint8Array;
  readonly datas: readonly Uint8Array[];
  readonly info: { readonly fileName: string; readonly createdWith: string; readonly savedWith: string; readonly build: number; readonly units: string; readonly converted: DrawingRequest["meta"]["converted"] };
  holdsParts(): boolean;
}

/**
 * The job's answer for the drawing: written in a worker when the drawing is big enough and a worker can start, else on the page
 * (the same run either way). The page's drawing is a Model, whose records are what the worker is made from. The gate counts
 * records; `exportAside.minTriangles` (a check's override, 0 to force the worker, Infinity to keep it on the page) is in records too.
 */
export function drawingFile(doc: VwxDocument, call: DrawingCall): Promise<DrawingAnswer> {
  const seed = exportAside.seed;
  const parts = doc as unknown as DrawingParts;
  const onPage = () => runDrawingJob(doc, call.hidden, call.job, seed);
  const n = parts.datas.length;
  if (!exportAside.on || typeof Worker !== "function" || parts.holdsParts() || n < (exportAside.minTriangles ?? DRAWING_FROM_RECORDS[call.job.format])) return onPage();
  return writeResultInWorker(
    () => new Worker(new URL("./drawingWrite.worker.ts", import.meta.url), { type: "module" }),
    (worker) => {
      const request: DrawingRequest = {
        header: parts.header,
        meta: { createdWith: parts.info.createdWith, savedWith: parts.info.savedWith, build: parts.info.build, units: parts.info.units, converted: parts.info.converted },
        fileName: parts.info.fileName,
        records: [...parts.datas],
        // what the 3D is made with that isn't in the records: Preferences' resolution, and the solids decoded so far
        turnSteps: currentTurnSteps(),
        solids: xtAnswers(parts.datas),
        hidden: [...call.hidden],
        job: call.job,
        modules: preparedModules(["vwx", call.job.format]),
        seed,
      };
      worker.postMessage(request);
    },
    onPage,
  );
}
