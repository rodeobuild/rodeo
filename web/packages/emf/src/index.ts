// @rodeo.build/emf: reads and writes Windows enhanced metafiles (EMF, with its EMF+ records) and reads 16-bit Windows metafiles (WMF):
// the paths, text, clips, bitmaps and pictures each draws, as the page of a PDF reader (PdfPage), and writes an EMF of a page.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { NO_WASM, type FormatLib, type WriteOptions } from "@rodeo.build/format";
import type { DrawnPage } from "@rodeo.build/pdf/write";
import { emfSpec, wmfSpec } from "./info.ts";
import { readEmf, type EmfPage } from "./read.ts";
import { readWmf as readWmfTs } from "./wmfRead.ts";
import { wasm } from "./wasm.ts";
import { pageEmf } from "./write.ts";

export { emfSpec, wmfSpec } from "./info.ts";
export { readEmf, type EmfPage, type EmfText } from "./read.ts";
export { wasm } from "./wasm.ts";
export { pageEmf, type Emf } from "./write.ts";

/** A Windows metafile's page: read in emf.wasm when `wasm` has the module, else in TypeScript; the same page either way. */
export function readWmf(bytes: Uint8Array): EmfPage {
  const page = wasm.call(1, [bytes]);
  return page === NO_WASM ? readWmfTs(bytes) : (page as EmfPage);
}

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
