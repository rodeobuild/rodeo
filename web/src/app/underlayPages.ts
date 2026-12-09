// The PDF underlays of a DXF or DWG drawing, drawn in place: each underlay's PDF is one of the files dropped or
// picked with the drawing (matched by base name, as the drawing's pictures are), its named page is read with the
// PDF reader, and its shapes are made at the underlay's frame (import/underlayFrame.ts). An underlay whose PDF
// is not given, whose page is not in the file, or whose normal is not up, is not drawn here: the drawing keeps
// its clip outline and the note says which PDFs to import.

import type { DxfDrawing, DxfUnderlayFrame } from "@rodeo.build/dxf/read";
import { openPdf, type PdfFile, type PdfPage } from "@rodeo.build/pdf/read";
import type { PageShapes } from "../import/pdfPage.ts";
import { framePageShapes, pointScale } from "../import/underlayFrame.ts";
import { fillShapes } from "./pdfImport.ts";
import { withWasm } from "./formatWasm.ts";

/** One underlay's page, made into shapes at its frame, in world millimetres and clipped. */
export interface PlacedUnderlay {
  readonly frame: DxfUnderlayFrame;
  readonly shapes: PageShapes;
  /** world units per page point (for the dashes' paper size) */
  readonly k: number;
}

/** The PDF files among the dropped files, by upper-case base name. */
export function pdfFilesIn(files: readonly File[] | undefined): Map<string, File> {
  const out = new Map<string, File>();
  for (const f of files ?? []) if (/\.pdf$/i.test(f.name)) out.set(f.name.toUpperCase(), f);
  return out;
}

/** The file name at the end of a path, which may use either slash. */
function baseName(path: string): string {
  return path.trim().split(/[\\/]/).pop() ?? "";
}

/**
 * The underlays of `drawing` whose page can be drawn, given the PDFs `pdfs` (by upper-case name): each returned
 * with its shapes (`can` says whether the drawing takes texts and pictures). Frames without a PDF, without the page, or not upright are left out, and nothing is read from a
 * PDF that no underlay uses.
 */
export async function underlayPages(drawing: DxfDrawing, pdfs: ReadonlyMap<string, File>, mmPerUnit: number, can: { text: boolean; pictures: boolean }): Promise<PlacedUnderlay[]> {
  const out: PlacedUnderlay[] = [];
  const opened = new Map<string, PdfFile>();
  for (const frame of drawing.underlayFrames ?? []) {
    if (!frame.upright) continue;
    const file = pdfs.get(baseName(frame.file).toUpperCase());
    if (!file) continue;
    try {
      const key = file.name.toUpperCase();
      let pdf = opened.get(key);
      if (!pdf) {
        await withWasm(import("@rodeo.build/pdf/wasm"), "pdf");
        pdf = await openPdf(new Uint8Array(await file.arrayBuffer()));
        opened.set(key, pdf);
      }
      // the page is named by its number, from 1; a name that is not a number is the first page
      const n = parseInt(frame.page, 10);
      const index = Number.isFinite(n) && n >= 1 ? n - 1 : 0;
      if (index >= pdf.pages) continue;
      const page: PdfPage = await pdf.page(index);
      const shapes = await framePageShapes(page, frame, mmPerUnit, fillShapes, { lines: true, text: can.text, pictures: can.pictures });
      out.push({ frame, shapes, k: pointScale(frame, mmPerUnit) });
    } catch {
      // not drawn: the outline stays, and the note names the file
    }
  }
  return out;
}
