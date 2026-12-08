// The converter's WebAssembly readers for the editor's own main thread, so File › Import › Import
// Resources… and the colour palette import can read any file Rodeo opens (a DWG's blocks, a SketchUp
// file's components, a Rhino file's materials…) without the converter page. They are the loaders the
// converter page's worker uses (convert/page/worker.ts), and each loads its WebAssembly only when a file
// of its format is read. This module is loaded by the commands that need it (a dynamic import), so the
// editor's first load doesn't grow.

import type { CadConvert } from "../import/native.ts";
import { ifcReader } from "../import/ifc.ts";
import { occtLib, releaseOcct } from "../import/occt.ts";
import { releaseRhino, rhinoLib } from "../import/rhino3dm.ts";
import { stopsAfterTrap } from "@rodeo.build/vwx/parasolid";
import { type EditSession, openVwx } from "@rodeo.build/vwx";
import { readAny } from "../convert/read.ts";
import { type Libraries, useLibraries } from "../convert/libs.ts";
import { convertInWorker } from "./nativeImport.ts";
import { browserRevit, browserRevitAgain } from "../import/rvtBrowser.ts";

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

/** The CAD parts' converter: the same worker the editor's own CAD imports use. */
const convertCad: CadConvert = convertInWorker;

let done = false;

/** Hands the converter its WebAssembly readers, once: a later call does nothing. */
export function ensureConvertLibraries(): void {
  if (done) return;
  done = true;
  const libraries: Libraries = {
    ifc: ifcReader,
    rhino: rhinoLib,
    releaseRhino,
    occt: occtLib,
    occtFresh: () => {
      releaseOcct();
      return occtLib();
    },
    convertCad,
    xt: once(async () => {
      const xt = await import("../../vendor/cadmpeg-xt/cadmpeg_xt.js");
      await xt.default({ module_or_path: new URL("../../vendor/cadmpeg-xt/cadmpeg_xt_bg.wasm", import.meta.url) });
      return stopsAfterTrap({ mesh: xt.xt_mesh, report: xt.xt_last_report });
    }),
    revit: browserRevit,
    revitAgain: browserRevitAgain,
  };
  useLibraries(libraries);
}

/**
 * The drawing a file's resources and colours come from, read without the editor's open: a .vwx or
 * .sta by openVwx, any other file the converter reads by readAny. Throws with a plain reason when the
 * file can't be read. The caller drops the session with dropSource when it is done with it.
 */
export async function sourceDrawing(bytes: Uint8Array, name: string): Promise<EditSession> {
  if (/\.(vwx|sta)$/i.test(name)) return openVwx(bytes, name);
  ensureConvertLibraries();
  return (await readAny(bytes, name)).session;
}
