// What CityJSON (the JSON encoding of CityGML, 1.0 to 2.0, and CityJSONSeq) is, without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

/**
 * Whether a file's first text is CityJSON or CityJSONSeq: its "type" is "CityJSON" in the first 4 KB, or it opens with
 * "CityObjects", as a file written with sorted keys does (cjio's: its capital C sorts first, and its "type" can be a
 * megabyte in).
 */
export function isCityJsonText(start: string): boolean {
  const text = start.slice(0, 4096).replace(/^\uFEFF/, "");
  return /"type"\s*:\s*"CityJSON"\s*[,}]/.test(text) || /^\s*\{\s*"CityObjects"\s*:/.test(text);
}

export const cityjsonSpec: FormatSpec = {
  id: "cityjson",
  name: "CityJSON",
  long: "CityJSON city model (and CityJSONSeq)",
  extensions: ["cityjson"],
  mime: "application/city+json",
  versions: [versionRow("1.0", "CityJSON 1.0", 2019, '"version": "1.0"', "part", "no", "13 public files; each object's highest LoD, textures counted"), versionRow("1.1", "CityJSON 1.1", 2021, '"version": "1.1"', "part", "no", "14 public files, counts equal cjio's; textures counted"), versionRow("2.0", "CityJSON 2.0", 2023, '"version": "2.0"', "part", "no", "4 public files and a CityJSONSeq; textures counted")],
  detect: (bytes) => isCityJsonText(new TextDecoder().decode(bytes.subarray(0, 4096))),
};
