// Reads a file for the chat viewer and makes what the viewer shows: the drawing's summary, the 3D
// picture's triangles and its plan as SVG text, and the file in another format when asked for.
// The converter page does this in a worker (web/src/convert/page/worker.ts). The viewer cannot start
// that worker: a chat host runs the viewer in a frame with an opaque origin, and a worker's script
// must come from the page's own origin. So the read runs on the viewer's page, with the same
// readers and the same writers. The triangle and plan helpers below are copies of the worker's,
// because the worker sets its own message handler when it is loaded, so it cannot be imported here.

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

/** The most triangles the 3D picture draws; a bigger model is cut short. */
const PREVIEW_TRIANGLES = 1_500_000;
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

/**
 * The model's triangles on the visible design layers, in millimetres with a colour per vertex; null
 * when there is nothing to draw. A hidden layer's model is not drawn; capped at PREVIEW_TRIANGLES.
 */
function previewMesh(drawing: HeadlessDrawing): PreviewMesh | null {
  const doc = drawing.session.doc;
  const shown = new Set(doc.layers().filter((l) => l.kind === "design" && l.visibility !== "hidden").map((l) => l.id));
  // a class that is hidden hides its pieces, as in the plan
  const hiddenClasses = new Set(doc.classes().filter((c) => c.visibility === "hidden").map((c) => c.index));
  const meshes = doc.model3d().filter((m) => shown.has(m.layerId) && !hiddenClasses.has(m.classIndex) && m.triangles.length >= 9);
  const total = meshes.reduce((n, m) => n + Math.floor(m.triangles.length / 9), 0);
  if (total === 0) return null;

  const count = Math.min(total, PREVIEW_TRIANGLES);
  const positions = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  let done = 0;
  for (const m of meshes) {
    if (done >= count) break;
    const n = Math.min(Math.floor(m.triangles.length / 9), count - done);
    positions.set(m.triangles.subarray(0, n * 9), done * 9);
    const [r, g, b] = rgbOf(m.color);
    for (let i = done * 9; i < (done + n) * 9; i += 3) {
      colors[i] = r;
      colors[i + 1] = g;
      colors[i + 2] = b;
    }
    done += n;
  }
  return { positions, colors, triangles: count, capped: total > count };
}

/** The red, green and blue of a CSS hex colour, 0 to 1; a light grey for one it can't read. */
function rgbOf(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.8, 0.8, 0.8];
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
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
