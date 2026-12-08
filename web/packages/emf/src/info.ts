// What the Windows metafiles are, without their readers and writer: EMF (enhanced, with its EMF+ records) and WMF (the 16-bit
// format), their extensions, their versions with how far this package reads and writes each, and how their files are told apart.
// Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take them from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const emfSpec: FormatSpec = {
  id: "emf",
  name: "EMF",
  long: "Windows metafile",
  extensions: ["emf"],
  mime: "image/emf",
  writes: "emf",
  versions: [versionRow("emf", "EMF", 1993, undefined, "yes", "part"), versionRow("emf+", "EMF+", 2001, undefined, "part", "no", "an EMF+ only file plays its EMF+ records: fills, lines, paths, curves, text, PNG and JPEG pictures, clips and saved states; a dual file draws its GDI records, or its EMF+ ones when the GDI records draw nothing; gradient brushes are drawn in their mean colour, and an embedded metafile and custom line caps are left out; 86 public files read")],
  // an EMF record of type 1 (EMR_HEADER) whose signature " EMF" sits at byte 40
  detect: (bytes) => head(bytes, 4) === "\x01\x00\x00\x00" && head(bytes, 4, 40) === " EMF",
};

export const wmfSpec: FormatSpec = {
  id: "wmf",
  name: "WMF",
  long: "Windows metafile (16-bit)",
  extensions: ["wmf"],
  mime: "image/wmf",
  versions: [versionRow("wmf", "WMF", 1990, undefined, "part", "no", "26 of 27 public files read through the EMF player (placeable and bare headers); the 27th is not a WMF")],
  // a placeable header (the Aldus key, D7 CD C6 9A), or a bare one: a memory type of 1 or 2 and a header of 9 words
  detect: (bytes) => head(bytes, 4) === "\xD7\xCD\xC6\x9A" || ((bytes[0] === 1 || bytes[0] === 2) && bytes[1] === 0 && bytes[2] === 9 && bytes[3] === 0),
};
