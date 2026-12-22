// The worker a big drawing export is written in (drawingWrite.ts starts it). The page hands over the drawing's records and header,
// the document's info, and the job the export runs: the worker makes the drawing from them (new Model) and runs the same job
// (drawingRun.ts) as the page would, so the file is the same bytes. Only the file and the answers the page needs come back. The
// worker ends after the write.

import type { OpenedContainer } from "@rodeo.build/vwx/container";
import { Model } from "@rodeo.build/vwx/model";
import { setTurnSteps } from "@rodeo.build/vwx/model3d";
import { giveXt, type xtAnswers } from "@rodeo.build/vwx/parasolid";
import type { DocumentInfo } from "@rodeo.build/vwx/types";
import { type DrawingAnswer, type DrawingJob, runDrawingJob } from "./drawingRun.ts";
import { usePrepared, withWasm } from "./formatWasm.ts";

/** What the page gathered: the drawing's records and what makes it a Model, and the job. */
export interface DrawingRequest {
  readonly header: Uint8Array;
  readonly meta: Omit<DocumentInfo, "records" | "fileName">;
  readonly fileName: string;
  /** every record, in one message (structured clone copies each buffer once) */
  readonly records: Uint8Array[];
  /** the page's 3D conversion resolution (setTurnSteps) */
  readonly turnSteps: number;
  /** the Parasolid bodies the page has decoded, by record (parasolid.ts, xtAnswers) */
  readonly solids: ReturnType<typeof xtAnswers>;
  readonly hidden: readonly string[];
  readonly job: DrawingJob;
  readonly modules: Readonly<Record<string, WebAssembly.Module>>;
  readonly seed: number | null;
}

export type { DrawingAnswer };

const scope = self as unknown as { onmessage: ((e: MessageEvent<DrawingRequest>) => void) | null; postMessage(message: object): void };

scope.onmessage = async ({ data }) => {
  try {
    usePrepared(data.modules);
    // the drawing's helpers run in vwx.wasm, as on the page (the values are the same either way)
    await withWasm(import("@rodeo.build/vwx/wasm"), "vwx");
    setTurnSteps(data.turnSteps);
    giveXt(data.records, data.solids);
    const doc = new Model({ ...data.meta, header: data.header, records: data.records, held: null } as unknown as OpenedContainer, data.fileName);
    const answer = await runDrawingJob(doc, data.hidden, data.job, data.seed);
    scope.postMessage({ type: "done", ...answer });
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    scope.postMessage({ type: "error", name: e.name, message: e.message, stack: e.stack });
  }
};
scope.postMessage({ type: "ready" });
