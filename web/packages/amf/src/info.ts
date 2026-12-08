// What AMF is (the Additive Manufacturing File Format of ISO/ASTM 52915, plain or zipped), without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** A zip archive whose first file is an .amf, as AMF files are often shipped. */
function zippedAmf(bytes: Uint8Array): boolean {
  if (head(bytes, 4) !== "PK\x03\x04" || bytes.length < 30) return false;
  const length = bytes[26]! | (bytes[27]! << 8);
  return /\.amf$/i.test(head(bytes, length, 30));
}

export const amfSpec: FormatSpec = {
  id: "amf",
  name: "AMF",
  long: "Additive Manufacturing File",
  extensions: ["amf"],
  mime: "application/x-amf",
  versions: [versionRow("1.1", "AMF 1.1", 2013, "<amf", "part", "no", "11 assimp files and Slic3r's read, zipped or plain; textures and curved triangles left out")],
  detect: (bytes) => zippedAmf(bytes) || /^\s*(?:<\?[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<amf[\s>/]/.test(head(bytes, 1024).replace(/^\xEF\xBB\xBF/, "")),
};
