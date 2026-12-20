// @rodeo.build/pdf: reads and writes PDF. The reader (openPdf) finds a file's pages and draws each into vector paths,
// text and pictures; the writer (exportPdf) makes PDF 1.4 to 1.7 from a drawing, one page per layer or saved view.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { pdfSpec } from "./info.ts";
import { openPdf, type PdfFile } from "./read.ts";
import { exportPdf, type PdfVersion } from "./write.ts";

export { pdfSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { openPdf, type PdfFile, type PdfPage } from "./read.ts";
export { exportPdf, PDF_DEFAULT, PDF_VERSIONS, type PdfOptions, type PdfVersion, type PdfView } from "./write.ts";

/**
 * The format with its reader (the file's pages, read from the bytes: a promise, as the reader streams the file's
 * objects) and its writer (a PDF from a drawing, in options.version, which is 1.4 to 1.7).
 */
export const pdf: FormatLib<Promise<PdfFile>, VwxDocument> = {
  ...pdfSpec,
  read: (bytes) => openPdf(bytes),
  write: (doc, options) => exportPdf(doc, { version: options?.version as PdfVersion | undefined }),
};
