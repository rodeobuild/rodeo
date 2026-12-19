// File-free export of the slices: Modify › Bitmap › Export Slices… asks whether every slice or only
// the user slices go, cuts each one from the flattened canvas (the active layer's pictures and
// shapes as the PSD export gathers them, hidden ones left out), writes each as a PNG named by the
// slice (an auto slice as "<file>_NN") and downloads them together as one .zip. The flattening is
// loaded when the row is chosen.

import { zipFiles } from "@rodeo.build/codecs";
import { h } from "../dom.ts";
import { downloadBlob } from "../fileio.ts";
import { showDialog } from "../menubar.ts";
import type { Row } from "../menu.ts";
import { errorMessage, toast } from "../toast.ts";
import { pngOf } from "./pixels.ts";
import { slicesNow } from "./sliceOverlay.ts";
import { cropRgba, defaultSliceName, sizeOf, uniqueNames } from "@rodeo.build/raster/sliceMath";
import { canvasPicture, fileBaseName, hasCanvas, sliceCanvas, userSlices } from "./sliceStore.ts";

/** A file name without the characters a file system refuses. */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim() || "Slice";
}

/** Asks which slices, then writes them as PNG files in one zip. */
export async function exportSlices(): Promise<void> {
  const c = sliceCanvas();
  if (!c || !canvasPicture()) {
    toast("There is no picture to slice.", "info");
    return;
  }
  const way = h(
    "select",
    { cls: "menu-dialog-input menu-dialog-select wide", attrs: { "aria-label": "Slices" } },
    h("option", { text: "All User and Auto Slices", attrs: { value: "all" } }),
    h("option", { text: "User Slices Only", attrs: { value: "user" } }),
  );
  const choice = await showDialog<{ userOnly: boolean }>({
    title: "Export Slices",
    okLabel: "Export",
    body: [h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Slices" }), way)],
    check: () => ({ value: { userOnly: way.value === "user" } }),
  });
  if (choice === null) return;
  try {
    const { gatherPsd } = await import("../../features/photoshop/gather.ts");
    const { compositeLayers } = await import("../../features/photoshop/psd/composite.ts");
    const doc = await gatherPsd();
    if (!doc || doc.width !== c.w || doc.height !== c.h) {
      toast("The picture could not be flattened for the slices.", "info");
      return;
    }
    const rgba = compositeLayers(c.w, c.h, doc.layers);
    const { numbered } = slicesNow(c);
    const wanted = numbered.filter((s) => !choice.userOnly || s.kind === "user");
    const base = fileBaseName();
    const named = new Map(userSlices().map((u) => [u.id, u.name] as const));
    const names = uniqueNames(wanted.map((s) => safeName(s.kind === "user" && s.id ? named.get(s.id) ?? "" : defaultSliceName(base, s.number))));
    const files: [string, Uint8Array][] = [];
    for (let i = 0; i < wanted.length; i++) {
      const rect = wanted[i].rect;
      const { w, h } = sizeOf(rect);
      files.push([`${names[i]}.png`, await pngOf({ width: w, height: h, data: cropRgba(rgba, c.w, rect) })]);
    }
    if (files.length === 0) {
      toast("There are no slices to export.", "info");
      return;
    }
    const zip = zipFiles(files, true);
    downloadBlob(`${base}-slices.zip`, new Blob([zip as BlobPart], { type: "application/zip" }));
    toast(`${files.length} slice${files.length === 1 ? "" : "s"} exported in ${base}-slices.zip.`, "info");
  } catch (err) {
    toast(`The export failed: ${errorMessage(err)}`);
  }
}

/** The rows of Modify › Bitmap this file adds. */
export function SLICE_ROWS(): Row[] {
  return [
    {
      label: "Export Slices…",
      enabled: () => hasCanvas(),
      why: () => (hasCanvas() ? null : "Open a picture first"),
      run: () => void exportSlices(),
    },
  ];
}
