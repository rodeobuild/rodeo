// Writes a STEP or IGES file from the model the page gathered: called in modelWrite.worker.ts for a big model, on the page for
// a small one or without a worker (modelWrite.ts's writeBrepFile).

import { partsBlob } from "@rodeo.build/codecs";
import type { StepVersion } from "@rodeo.build/step/write";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { withWasm } from "./formatWasm.ts";

export interface BrepJob {
  readonly format: "step" | "iges";
  readonly model: Model3D;
  /** Export Solid as Trimmed Surfaces */
  readonly trimmed: boolean;
  /** the drawing's name, written in the file */
  readonly base: string;
  /** the time written in the file */
  readonly now: Date;
  readonly version?: StepVersion | undefined;
}

/** The file, and what it holds. */
export interface BrepResult {
  readonly blob: Blob;
  readonly solids: number;
  readonly surfaces: number;
  readonly faces: number;
}

export async function writeBrep(job: BrepJob): Promise<BrepResult> {
  // step.wasm, which writes both (TypeScript if it doesn't start)
  await withWasm(import("@rodeo.build/step"), "step");
  if (job.format === "iges") {
    const { exportIges } = await import("@rodeo.build/step/igesWrite");
    const r = exportIges(job.model, job.trimmed, job.base, job.now);
    return { blob: new Blob([r.bytes as BlobPart], { type: "model/iges" }), solids: r.solids, surfaces: r.surfaces, faces: r.faces };
  }
  const { exportStep } = await import("@rodeo.build/step/write");
  const r = exportStep(job.model, job.trimmed, job.base, job.now, job.version);
  return { blob: partsBlob(r.parts, "model/step"), solids: r.solids, surfaces: r.surfaces, faces: r.faces };
}
