// What GDTF (General Device Type Format, the zip of a lighting fixture's description.xml and its 3D models) is, without its
// reader: its extension, its versions with how far this package reads each (1.2 files are written only inside an MVR
// export, so no version is written on its own), and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/**
 * Whether a zip archive names a description.xml in its first or last 64 KB (its local or central directory). The name may be
 * followed by anything: a local header's name runs straight into the file's bytes, which may begin with a letter.
 */
function zipWithDescription(bytes: Uint8Array): boolean {
  if (head(bytes, 4) !== "PK\x03\x04") return false;
  const near = (at: number): boolean => /(^|[^\w.])description\.xml/i.test(head(bytes, 65536, at));
  return near(0) || (bytes.length > 65536 && near(bytes.length - 65536));
}

export const gdtfSpec: FormatSpec = {
  id: "gdtf",
  name: "GDTF",
  long: "General Device Type Format (lighting fixtures)",
  extensions: ["gdtf"],
  mime: "application/zip",
  versions: [
    versionRow("1.0", "GDTF 1.0", undefined, 'DataVersion="1.0"', "part", "no", "the fixture's 3D look from its 3DS and glTF models, scaled to the sizes the description gives; 3 public files read, one stored with bzip2 is refused"),
    versionRow("1.1", "GDTF 1.1", undefined, 'DataVersion="1.1"', "part", "no", "the 3D look, modes, footprints, beams, power and weight; 8 public files read"),
    versionRow("1.2", "GDTF 1.2", 2022, 'DataVersion="1.2"', "part", "no", "as 1.1; 2 public files read. Not saved on its own; written only inside an MVR export, one generic file per instrument type (one mode, a primitive body, beam, power and weight), valid against gdtf.xsd and read by pygdtf"),
  ],
  detect: (bytes) => zipWithDescription(bytes),
};
