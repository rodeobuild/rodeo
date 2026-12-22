// What a drawing export writes, as one job run on a drawing (a Model): the same code on the page and in the worker
// (drawingWrite.worker.ts), so a file is the same bytes whichever runs it. The page's drawing goes first through the objects it
// hides (withoutHiddenIds), as the exports always have. The page's own state the job needs (the layers, the paper scale, the file
// name) comes in the job; nothing else is read from the page.

import type { DxfVersion } from "@rodeo.build/dxf/write";
import type { SkpVersion } from "@rodeo.build/skp";
import type { FlatObject } from "@rodeo.build/vwx/scene3d";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { seedRandom } from "./exportAside.ts";
import { withHeldImages } from "@rodeo.build/vwx/held";
import { withWasm } from "./formatWasm.ts";
import { withoutHiddenIds } from "./withoutHiddenIds.ts";

/** One export: the format and the arguments its writer takes that the page knows. */
export type DrawingJob =
  | { readonly format: "skp"; readonly layers: readonly string[]; readonly version: string | undefined; readonly flat: FlatObject[] | null }
  | { readonly format: "dxf"; readonly version: string | undefined }
  | { readonly format: "eps"; readonly ids: readonly string[]; readonly scale: number; readonly name: string }
  | { readonly format: "obj"; readonly layers: readonly string[]; readonly name: string; readonly zip: boolean }

/** What a job answers: the file, and the counts and names the page's messages need. */
export interface DrawingAnswer {
  readonly blob: Blob;
  /** obj: the file's name (a zip when it holds the textures) */
  readonly name?: string;
  /** skp: pictures and texts the file leaves out */
  readonly texturesLeftOut?: number;
  readonly textsLeftOut?: number;
  /** dxf: the lights left out, by lights.ts's keys */
  readonly report?: Record<string, number>;
  /** eps: pictures and characters left out; `empty` when nothing is drawn on the layers */
  readonly imagesLeftOut?: number;
  readonly charactersLeftOut?: number;
  readonly empty?: boolean;
}

/** Runs `job` on `doc` (hidden objects taken out first), with the writer's random numbers seeded when `seed` is set. */
export async function runDrawingJob(doc: VwxDocument, hidden: readonly string[], job: DrawingJob, seed: number | null): Promise<DrawingAnswer> {
  const d = hidden.length ? withoutHiddenIds(doc, new Set(hidden)) : doc;
  switch (job.format) {
    case "skp": {
      const [{ exportSkp, wasm }, { flatOf }] = await Promise.all([withWasm(import("@rodeo.build/skp"), "skp"), import("@rodeo.build/vwx/scene3d")]);
      const layers = new Set(job.layers);
      // the writer takes its module only once warm (a millisecond), and a Save As that asked nothing hasn't warmed it. Not when a
      // check seeds the write: its page route then stays in the TypeScript, to compare with the worker's Rust (export-check.ts)
      if (seed === null && wasm.inUse()) wasm.warmHere();
      if (seed !== null) seedRandom(seed);
      const skp = exportSkp(d, layers, job.flat ?? flatOf(d, layers), job.version as SkpVersion | undefined);
      return { blob: new Blob([skp.bytes as BlobPart], { type: "application/vnd.sketchup.skp" }), texturesLeftOut: skp.texturesLeftOut, textsLeftOut: skp.textsLeftOut };
    }
    case "dxf": {
      const dxf = await withWasm(import("@rodeo.build/dxf/write"), "dxf");
      const { partsBlob } = await import("@rodeo.build/codecs");
      if (seed !== null) seedRandom(seed);
      const report: Record<string, number> = {};
      // a big drawing's pictures are read back from its file for the export (withHeldImages): none on a drawing the worker takes
      const parts = await withHeldImages(d, () => dxf.exportDxfParts(d, { version: job.version as DxfVersion | undefined, report }));
      return { blob: partsBlob(parts, "application/dxf"), report };
    }
    case "eps": {
      const { layersPage } = await import("@rodeo.build/pdf/write");
      const page = layersPage(d, job.ids, job.scale);
      if (!page) return { blob: new Blob([]), empty: true };
      await withWasm(import("@rodeo.build/eps"), "eps");
      const { pageEps } = await import("@rodeo.build/eps/write");
      const { partsBlob } = await import("@rodeo.build/codecs");
      const eps = pageEps(page, job.name);
      return { blob: partsBlob(eps.parts, "application/postscript"), imagesLeftOut: eps.imagesLeftOut, charactersLeftOut: eps.charactersLeftOut };
    }
    case "obj": {
      await withWasm(import("@rodeo.build/obj"), "obj");
      const { exportObjFile, exportObjParts } = await import("@rodeo.build/obj");
      const { partsBlob } = await import("@rodeo.build/codecs");
      const layers = new Set(job.layers);
      // a textured drawing downloads as a zip of the .obj, its .mtl and the images; written over a file (Save As), it is the plain .obj
      const o = job.zip ? exportObjFile(d, layers, job.name) : { name: `${job.name}.obj`, parts: exportObjParts(d, layers) };
      const blob = "zip" in o ? new Blob([o.zip as BlobPart], { type: "application/zip" }) : partsBlob(o.parts, "model/obj");
      return { blob, name: o.name };
    }
  }
}
