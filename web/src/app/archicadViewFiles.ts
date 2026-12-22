// The pictures and PDF pages an Archicad drawing shows (ArchicadView.files: a 3D view as Archicad last drew it, a picture or a
// PDF placed on a layout), on the drawing's layer under its own lines and texts: a PNG or JPEG as it is, a TIFF made a PNG
// (import/tiffPicture.ts), a PDF's page as shapes, as Import PDF makes them. They are read before the drawing is changed
// (reading a page waits for its fonts and pictures) and put in with the rest. No DOM.

import type { ArchicadView, ArchicadViewFile } from "@rodeo.build/archicad/building";
import type { EditSession, NewShape } from "@rodeo.build/vwx";
import { pageMapWorld, type PageMap } from "@rodeo.build/pdf/pageWorld";
import { addPage } from "../import/addPage.ts";
import type { PageShapes } from "../import/pdfPage.ts";
import { tiffPng } from "../import/tiffPicture.ts";
import { withWasm } from "./formatWasm.ts";

/** The most shapes a PDF's page is drawn with: one of more (a survey, a scatter of points) is left out, so that it can't make the project slow to open. */
const MAX_PAGE_SHAPES = 100_000;

/** A file read, to be put on its view's layer (in millimetres), or null for one that can't be. */
type ReadFile = { readonly picture: NewShape } | { readonly page: PageShapes; readonly k: number } | null;

const MM_PER_INCH = 25.4;

async function readFile(s: EditSession, f: ArchicadViewFile): Promise<ReadFile> {
  if (f.mime === "application/pdf") {
    const [{ openPdf }, { pageShapes }, { fillShapesFirst }] = await Promise.all([withWasm(import("@rodeo.build/pdf/read"), "pdf"), import("../import/pdfPage.ts"), import("@rodeo.build/pdf/fillShapes")]);
    const page = await (await openPdf(f.bytes)).page(0);
    if (!(page.width > 0) || page.paths.length + page.texts.length > MAX_PAGE_SHAPES) return null;
    const k = (f.x1 - f.x0) / page.width;
    const map: PageMap = { kind: "offset", ox: f.x0, oy: f.y0, k };
    return { page: await pageShapes(page, { world: pageMapWorld(map), map, k, lines: true, text: s.canAdd("text"), pictures: s.canAdd("image"), fillRings: fillShapesFirst }), k };
  }
  if (!s.canAdd("image")) return null;
  const at = { kind: "image", x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1 } as const;
  if (f.mime === "image/png" || f.mime === "image/jpeg") return { picture: { ...at, bytes: f.bytes, mime: f.mime, width: f.width, height: f.height } };
  const tiff = f.mime === "image/tiff" ? await tiffPng(f.bytes) : null;
  return tiff && { picture: { ...at, ...tiff, mime: "image/png" } };
}

/** Each view's files read, by the view; one that can't be is null. `progress` hears that they are being read. */
export async function readViewFiles(s: EditSession, views: readonly ArchicadView[], progress?: () => void): Promise<Map<ArchicadView, ReadFile[]>> {
  const out = new Map<ArchicadView, ReadFile[]>();
  for (const view of views) {
    if (!view.files?.length) continue;
    if (!out.size) progress?.();
    const read: ReadFile[] = [];
    for (const f of view.files) read.push(await readFile(s, f).catch(() => null));
    out.set(view, read);
  }
  return out;
}

/** The files read put on `layer`, drawn at 1:`scale`, all of them in class `cls`: how many objects were made, and how many files weren't. */
export function addViewFiles(s: EditSession, layer: string, scale: number, files: readonly ReadFile[], cls: number | undefined): { made: number; failed: number } {
  let made = 0;
  let failed = 0;
  for (const f of files) {
    try {
      if (!f) failed++;
      else if ("picture" in f) made += s.addObjects(layer, [f.picture], cls, [{}]).length;
      // a page's dashes are in its points: k mm of the view each, on paper at the view's scale
      else if (f.page.shapes.length) made += addPage(s, layer, f.page, () => cls, f.k / MM_PER_INCH / scale).length;
    } catch {
      failed++;
    }
  }
  return { made, failed };
}
