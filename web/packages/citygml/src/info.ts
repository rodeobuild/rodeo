// What CityGML (the OGC's city model in GML, 1.0, 2.0 and 3.0) is, without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** The first 4 KB as Latin-1 text, a UTF-8 byte order mark dropped. */
const text = (bytes: Uint8Array): string => head(bytes, 4096).replace(/^\xEF\xBB\xBF/, "");

export const citygmlSpec: FormatSpec = {
  id: "citygml",
  name: "CityGML",
  long: "CityGML city model",
  extensions: ["gml", "citygml"],
  mime: "application/gml+xml",
  versions: [versionRow("1.0", "CityGML 1.0", 2008, "citygml/1.0", "part", "no", "four public files: buildings LoD1 and LoD2, relief; textures counted"), versionRow("2.0", "CityGML 2.0", 2012, "citygml/2.0", "part", "no", "six public files, LoD2 to LoD4 and an ADE; library implicit geometry counted"), versionRow("3.0", "CityGML 3.0", 2021, "citygml/3.0", "part", "no", "five public files; classes past buildings unchecked")],
  detect: (bytes) => /^\s*(?:<\?[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?CityModel[\s/>]/.test(text(bytes).replace(/\0/g, "").replace(/^[\xFE\xFF\xEF\xBB\xBF]+/, "")),
};
