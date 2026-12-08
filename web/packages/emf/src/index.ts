// @rodeo.build/emf: reads and writes Windows enhanced metafiles (EMF, with its EMF+ records) and reads 16-bit Windows metafiles (WMF):
// the paths, text, clips, bitmaps and pictures each draws, as the page of a PDF reader (PdfPage), and writes an EMF of a page.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib, WriteOptions } from "@rodeo.build/format";
import type { DrawnPage } from "@rodeo.build/pdf/write";
import { emfSpec, wmfSpec } from "./info.ts";
import { readEmf, type EmfPage } from "./read.ts";
import { readWmf } from "./wmfRead.ts";
import { pageEmf } from "./write.ts";

export { emfSpec, wmfSpec } from "./info.ts";
export { readEmf, type EmfPage, type EmfText } from "./read.ts";
export { readWmf } from "./wmfRead.ts";
export { pageEmf, type Emf } from "./write.ts";

/** The EMF format: its reader (the page the metafile draws) and its writer (an EMF of a page, titled by `title`). */
export const emf: FormatLib<EmfPage, DrawnPage> = {
  ...emfSpec,
  read: (bytes) => readEmf(bytes),
  write: (page, options?: WriteOptions & { readonly title?: string }) => pageEmf(page, options?.title ?? "").bytes,
};

/** The WMF format, read only: its reader gives the page the metafile draws, as for EMF. */
export const wmf: FormatLib<EmfPage> = {
  ...wmfSpec,
  read: (bytes) => readWmf(bytes),
};
