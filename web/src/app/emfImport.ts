// File > Import > Import Metafile…: places a Windows metafile (.emf, or the older .wmf) on the active layer
// as vector objects, as Import PDF places a page: its line work and fills as lines and polygons in
// the drawing's nearest colours at their line weights, its text as text objects, grouped and
// centred in the view at the picture's size at the chosen scale, in one undo step. The reading is
// in @rodeo.build/emf (emf.wasm for a big EMF, read.ts otherwise), with its pictures, hatch brushes as lines, clipping, and each text's face, bold and italic.

import { readEmf } from "@rodeo.build/emf";
import { readWmf } from "@rodeo.build/emf/wmfRead";
import type { PdfPage } from "@rodeo.build/pdf/read";
import { h, nextPaint } from "./dom.ts";
import { fileIn } from "./ext.ts";
import { withWasm } from "./formatWasm.ts";
import { askPage, layerScale, place, ready } from "./pdfImport.ts";
import type { Scene } from "./scene.ts";
import { errorMessage, toast } from "./toast.ts";
import type { View } from "./view.ts";

/**
 * EMF files from this many bytes up are read by emf.wasm (a 50,000-record EMF in 57 ms against 82, an EMF+ file of
 * 30,601 records in 614 ms against 2,805); a WMF stays in the TypeScript, which is faster at it.
 */
const EMF_MODULE_BYTES = 128_000;

/** Whether `name` is a metafile (.emf or .wmf). */
export function isMetafile(name: string): boolean {
  return /\.[ew]mf$/i.test(name);
}

/** File > Import > Import Metafile…: asks for an EMF file and imports it; `imported` is told the file once it is read in. */
export function importMetafileFile(scene: Scene, view: View, imported?: (file: File) => void): void {
  if (!ready("metafile")) return;
  const input = h("input", { attrs: { type: "file", accept: ".emf,.wmf,image/emf,image/x-emf,image/wmf,image/x-wmf" }, hidden: true });
  document.body.append(input);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (file) void importMetafile(file, scene, view).then(() => imported?.(file));
  });
  input.addEventListener("cancel", () => input.remove());
  input.click();
}

/** A metafile dropped on the window, or chosen: asks at what scale, then imports it. */
export async function importMetafile(file: File, scene: Scene, view: View): Promise<void> {
  if (!ready("metafile")) return;
  let page: PdfPage;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const wmf = /\.wmf$/i.test(file.name);
    if (!wmf && bytes.length >= EMF_MODULE_BYTES) await withWasm(import("@rodeo.build/emf"), "emf");
    page = wmf ? readWmf(bytes) : readEmf(bytes);
  } catch (err) {
    toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    fileIn(file, file.name, errorMessage(err));
    return;
  }
  const choice = await askPage(1, layerScale(), "Import Metafile", "The picture is placed at its size at this scale, centred in the view, as a group.");
  if (!choice) return;
  await nextPaint();
  await place(page, choice, file.name, "Import Metafile", scene, view);
  fileIn(file, file.name);
}
