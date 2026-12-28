// The converter page's worker: it reads and writes files with the converter (convert/index.ts), one
// request at a time, using the browser's copies of the WebAssembly readers. A read keeps its drawing
// here under the read's id, so a write or a drop names the drawing by that id. Bytes come in and go
// out as transferred buffers, never copied, and nothing is sent anywhere.

import {
  describe,
  formatById,
  type DrawingSummary,
  type HeadlessDrawing,
  readAny,
  useLibraries,
  writeAs,
  type Unit,
} from "../index.ts";
import { ifcReader } from "../../app/ifcLoader.ts";
import { convertInWorker } from "../../app/nativeImport.ts";
import { cancelXt, stopsAfterTrap } from "@rodeo.build/vwx/parasolid";
import { occtLib, releaseOcct } from "../../app/occtLib.ts";
import { releaseRhino, rhinoLib } from "../../app/rhino3dm.ts";
import type { PreviewMesh } from "./preview3d.ts";
import { previewMesh } from "./previewMesh.ts";
import { withWasm } from "../../app/formatWasm.ts";
import { browserRevit, browserRevitAgain } from "../../app/rvtBrowser.ts";
// PDF pages placed in a drawing are drawn for what is written (setPageDrawer)
import "../../app/placedPages.ts";

// The preview's clustering and placing run in geom.wasm (module 73): started here without waiting, so a small file's
// preview is not held up by the download; until it is in use the TypeScript makes the preview.
void withWasm(import("@rodeo.build/geom/wasm"), "geom").catch(() => undefined);

/**
 * What the page sends the worker. `id` is a read's id (the drawing it makes), or the drawing a write or drop is for.
 * A peek reads converted bytes back the way a read does, but keeps no drawing: it is the check that an output opens.
 */
export type ToWorker =
  | { type: "read"; id: number; name: string; bytes: Uint8Array; options: { units?: Unit; yUp?: boolean }; beside?: readonly File[] }
  | { type: "write"; id: number; format: string; version?: string }
  | { type: "peek"; id: number; name: string; bytes: Uint8Array }
  | { type: "drop"; id: number };

/** What the worker answers. A read or a write answers with the id it was sent with. */
export type FromWorker =
  | { type: "progress"; id: number; step: string }
  | { type: "read"; id: number; summary: DrawingSummary; svg: string | null; mesh: PreviewMesh | null }
  | { type: "peeked"; id: number; summary: DrawingSummary; svg: string | null; mesh: PreviewMesh | null }
  | { type: "written"; id: number; name: string; mime: string; bytes: Uint8Array; notes: string[] }
  | { type: "error"; id: number; message: string };

/**
 * The largest plan kept as text; a bigger one shows no plan. A drawing of many design layers runs to 25 MB of plan
 * (a sheet's viewports, drawn in full, run to over 200 MB, so a sheet is not drawn as the plan).
 */
const PLAN_BYTES = 64 * 1024 * 1024;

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

// The browser's readers: each WebAssembly module loads from its own file, as the editor's loaders do.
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
    const xt = await import("../../../vendor/cadmpeg-xt/cadmpeg_xt.js");
    await xt.default({ module_or_path: new URL("../../../vendor/cadmpeg-xt/cadmpeg_xt_bg.wasm", import.meta.url) });
    return stopsAfterTrap({ mesh: xt.xt_mesh, report: xt.xt_last_report });
  }),
  revit: browserRevit,
  revitAgain: browserRevitAgain,
});

const drawings = new Map<number, HeadlessDrawing>();
// Messages run one at a time, in order, so a write always finds the drawing its read made.
let chain: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<ToWorker>) => {
  chain = chain.then(() => handle(e.data));
};

/** Posts an answer, handing the buffers over rather than copying them. */
function post(m: FromWorker, transfer: Transferable[] = []): void {
  self.postMessage(m, { transfer });
}

/** Runs one request. */
async function handle(m: ToWorker): Promise<void> {
  switch (m.type) {
    case "drop": {
      // its solids still waiting for their Parasolid faces go with it
      const drawing = drawings.get(m.id);
      if (drawing) cancelXt(drawing.session.doc);
      drawings.delete(m.id);
      return;
    }
    case "read":
      return read(m);
    case "peek":
      return peek(m);
    case "write":
      return write(m);
  }
}

/**
 * Reads converted bytes back, as a read does, and answers with the summary and previews. The drawing
 * is not kept: it is dropped as soon as its previews are made, so a check costs no memory after.
 */
async function peek(m: Extract<ToWorker, { type: "peek" }>): Promise<void> {
  let drawing: HeadlessDrawing | null = null;
  try {
    drawing = await readAny(m.bytes, m.name);
    const summary = describe(drawing);
    const mesh = previewMesh(drawing);
    const svg = await planSvg(drawing, summary);
    post({ type: "peeked", id: m.id, summary, svg, mesh }, buffersOf(mesh));
  } catch (err) {
    post({ type: "error", id: m.id, message: `Could not read ${m.name} back: ${messageOf(err)}` });
  } finally {
    if (drawing) cancelXt(drawing.session.doc);
  }
}

/** Reads a file into a drawing kept under the request's id, and answers with its summary and previews. */
async function read(m: Extract<ToWorker, { type: "read" }>): Promise<void> {
  try {
    const drawing = await readAny(m.bytes, m.name, {
      ...m.options,
      sibling: async (name) => {
        const file = m.beside?.find((f) => f.name.toLowerCase() === name.toLowerCase());
        return file ? new Uint8Array(await file.arrayBuffer()) : null;
      },
      progress: (step) => post({ type: "progress", id: m.id, step }),
    });
    drawings.set(m.id, drawing);
    const summary = describe(drawing);
    const mesh = previewMesh(drawing);
    const svg = await planSvg(drawing, summary);
    post({ type: "read", id: m.id, summary, svg, mesh }, buffersOf(mesh));
  } catch (err) {
    drawings.delete(m.id);
    post({ type: "error", id: m.id, message: `Could not read ${m.name}: ${messageOf(err)}` });
  }
}

/** Writes the drawing a read made in the requested format (and version, when one is asked for), and answers with the file. */
async function write(m: Extract<ToWorker, { type: "write" }>): Promise<void> {
  const label = formatById(m.format)?.name ?? m.format;
  try {
    const drawing = drawings.get(m.id);
    if (!drawing) throw new Error("the file isn't read any more");
    const made = await writeAs(drawing, m.format, m.version === undefined ? {} : { version: m.version });
    // a view on a larger buffer is copied, so the transfer moves only the file
    const bytes = made.bytes.byteOffset === 0 && made.bytes.byteLength === made.bytes.buffer.byteLength ? made.bytes : made.bytes.slice();
    post({ type: "written", id: m.id, name: made.name, mime: made.mime, bytes, notes: [...made.notes] }, [bytes.buffer]);
  } catch (err) {
    post({ type: "error", id: m.id, message: `Could not convert to ${label}: ${messageOf(err)}` });
  }
}

/**
 * The plan as SVG text, or null when there is no plan or it is too large to keep. The plan is the design layers the
 * SVG writer draws by default: the shown ones, or every design layer when none is shown.
 */
async function planSvg(drawing: HeadlessDrawing, summary: DrawingSummary): Promise<string | null> {
  if (!summary.bounds2d) return null;
  try {
    const { bytes } = await writeAs(drawing, "svg");
    return bytes.byteLength > PLAN_BYTES ? null : new TextDecoder().decode(bytes);
  } catch {
    // a plan that won't draw is no reason to fail the read: the page shows no plan
    return null;
  }
}

/** The preview's arrays, moved to the page rather than copied. */
function buffersOf(mesh: PreviewMesh | null): ArrayBuffer[] {
  if (!mesh) return [];
  const out = [mesh.positions.buffer, mesh.colors.buffer];
  if (mesh.points) out.push(mesh.points.buffer);
  if (mesh.pointColors) out.push(mesh.pointColors.buffer);
  return out as ArrayBuffer[];
}

/** The text of an error, whatever was thrown. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
