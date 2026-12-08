// What PDF (Adobe's Portable Document Format, ISO 32000) is, without its reader or writer: its extension, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const pdfSpec: FormatSpec = {
  id: "pdf",
  name: "PDF",
  long: "PDF",
  extensions: ["pdf"],
  mime: "application/pdf",
  writes: "1.6",
  versions: [
    versionRow("1.3", "PDF 1.3 (Acrobat 4)", 2000, "%PDF-1.3", "untested", "no", "the one public sample is a fragment with no root object, rightly refused; writing it would drop opacity"),
    versionRow("1.4", "PDF 1.4 (Acrobat 5)", 2001, "%PDF-1.4", "yes", "yes", "a page over 200 inches is scaled to fit"),
    versionRow("1.5", "PDF 1.5 (Acrobat 6)", 2003, "%PDF-1.5", "yes", "yes", "a page over 200 inches is scaled to fit"),
    versionRow("1.6", "PDF 1.6 (Acrobat 7)", 2004, "%PDF-1.6", "yes", "yes"),
    versionRow("a-1b", "PDF/A-1b", 2005, "pdfaid:part 1", "untested", "no"),
    versionRow("1.7", "PDF 1.7 (ISO 32000-1)", 2008, "%PDF-1.7", "yes", "yes"),
    versionRow("x-4", "PDF/X-4", 2008, "GTS_PDFXVersion", "untested", "no"),
    versionRow("a-2b", "PDF/A-2b", 2011, "pdfaid:part 2", "untested", "no"),
    versionRow("2.0", "PDF 2.0 (ISO 32000-2)", 2017, "%PDF-2.0", "yes", "no"),
  ],
  // a PDF's header may come after a few bytes of junk, within the first kilobyte
  detect: (bytes) => head(bytes, 1024).includes("%PDF-"),
};
