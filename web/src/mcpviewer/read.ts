// Reads a file for the chat viewer and makes what the viewer shows: the drawing's summary, the 3D
// picture's triangles and its plan as SVG text, and the file in another format when asked for.
// The converter page does this in a worker (web/src/convert/page/worker.ts). The viewer cannot start
// that worker: a chat host runs the viewer in a frame with an opaque origin, and a worker's script
// must come from the page's own origin. So the read runs on the viewer's page, with the same
// readers and the same writers. The triangles come from previewMesh.ts, as the worker's do; the plan helper below
// is a copy of the worker's, because the worker sets its own message handler when it is loaded, so it cannot be
// imported here.

import {
  describe,
  formatById,
  readAny,
  useLibraries,
  writeAs,
  type DrawingSummary,
  type HeadlessDrawing,
} from "../convert/index.ts";
import type { PreviewMesh } from "../convert/page/preview3d.ts";
import { previewMesh } from "../convert/page/previewMesh.ts";
import { withWasm } from "../app/formatWasm.ts";
import { ifcReader } from "../app/ifcLoader.ts";
import { convertInWorker } from "../app/nativeImport.ts";
import { cancelXt, stopsAfterTrap } from "@rodeo.build/vwx/parasolid";
import { occtLib, releaseOcct } from "../app/occtLib.ts";
import { releaseRhino, rhinoLib } from "../app/rhino3dm.ts";
import { browserRevit, browserRevitAgain } from "../app/rvtBrowser.ts";

/** The readers, loaded as the converter page loads them (worker.ts has the same list). */
useLibraries({
  ifc: ifcReader,
  rhino: rhinoLib,
  releaseRhino,
  occt: occtLib,
  occtFresh: () => {
    releaseOcct();
    return occtLib();
  },
  convertCad: convertInWorker,
  xt: once(async () => {
    const xt = await import("../../vendor/cadmpeg-xt/cadmpeg_xt.js");
    await xt.default({ module_or_path: new URL("../../vendor/cadmpeg-xt/cadmpeg_xt_bg.wasm", import.meta.url) });
    return stopsAfterTrap({ mesh: xt.xt_mesh, report: xt.xt_last_report });
  }),
  revit: browserRevit,
  revitAgain: browserRevitAgain,
});

/** The largest plan kept as text; a bigger one shows no plan (worker.ts has the same limit). */
const PLAN_BYTES = 64 * 1024 * 1024;

/** A file as the viewer holds it: the drawing (kept until release), what it holds, and what to show. */
export interface Reading {
  readonly drawing: HeadlessDrawing;
  readonly summary: DrawingSummary;
  readonly mesh: PreviewMesh | null;
  /** the plan as SVG text, or null when there is no plan or it is too large to keep */
  readonly plan: string | null;
}

/** Reads a file's bytes. `progress` gets the reader's steps. Throws with the reason when the file can't be read. */
export async function readFile(bytes: Uint8Array, name: string, progress: (step: string) => void): Promise<Reading> {
  // the preview's clustering runs in geom.wasm once it is in (not waited for: the TypeScript makes the preview until then)
  void withWasm(import("@rodeo.build/geom/wasm"), "geom").catch(() => undefined);
  const drawing = await readAny(bytes, name, { progress });
  const summary = describe(drawing);
  const mesh = previewMesh(drawing);
  const plan = await planSvg(drawing, summary);
  return { drawing, summary, mesh, plan };
}

/** Lets go of a reading's drawing: its solids still waiting for Parasolid faces go with it. */
export function release(reading: Reading): void {
  cancelXt(reading.drawing.session.doc);
}

/** The drawing in another format, as the converter writes it. */
export async function saveAs(reading: Reading, format: string): Promise<{ name: string; mime: string; bytes: Uint8Array }> {
  const made = await writeAs(reading.drawing, format, {});
  return { name: made.name, mime: made.mime, bytes: made.bytes };
}

/** The label a format is listed under, for a format id the converter writes. */
export function labelOf(format: string): string {
  return formatById(format)?.name ?? format;
}

/** The plan as SVG text, or null when there is no plan or it is too large to keep. */
async function planSvg(drawing: HeadlessDrawing, summary: DrawingSummary): Promise<string | null> {
  if (!summary.bounds2d) return null;
  try {
    const { bytes } = await writeAs(drawing, "svg");
    return bytes.byteLength > PLAN_BYTES ? null : new TextDecoder().decode(bytes);
  } catch {
    // a plan that won't draw is no reason to fail the read: the viewer shows no plan
    return null;
  }
}

/** Loads once and hands back the same thing after; a failed load is tried again next time. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null;
  return () => {
    loading ??= load().catch((err: unknown) => {
      loading = null;
      throw err;
    });
    return loading;
  };
}
