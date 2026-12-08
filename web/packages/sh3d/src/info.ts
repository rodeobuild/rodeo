// What a Sweet Home 3D home is (a zip of a serialized Home and, since version 5.3, a Home.xml that describes it, with the
// furniture's models beside it), without its reader: its extension, its versions with how far this package reads each,
// and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts)
// take it from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

/** Whether a zip archive names a Home or Home.xml entry in its first or last 64 KB (its local or central directory). */
function zipWithHome(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) return false;
  const head = (at: number): string => {
    let s = "";
    for (let i = at; i < Math.min(bytes.length, at + 65536); i++) s += String.fromCharCode(bytes[i]!);
    return s;
  };
  const near = (at: number): boolean => /(^|[^\w.])Home(\.xml)?(?![\w.])/.test(head(at));
  return near(0) || (bytes.length > 65536 && near(bytes.length - 65536));
}

export const sh3dSpec: FormatSpec = {
  id: "sh3d",
  name: "Sweet Home 3D",
  long: "Sweet Home 3D home",
  extensions: ["sh3d"],
  mime: "application/octet-stream",
  versions: [
    versionRow("pre-5.3", "Sweet Home 3D before 5.3", undefined, "no Home.xml entry (only the serialized Home)", "no", "no", "refused: open it in a current Sweet Home 3D, save it, then import that"),
    versionRow("5300", "Sweet Home 3D 5.3 to 6.x", 2016, "<home version='5300'> in Home.xml", "part", "no", "six public example homes: walls, rooms with their floors and ceilings, levels, and furniture, doors, windows and lights with their models; dimensions, labels and polylines are counted"),
    versionRow("7400", "Sweet Home 3D 7.x", undefined, "<home version='7400'> in Home.xml", "part", "no", "six public gallery homes: as 5.3, plus pieces' pitch, roll and colours; baseboards are counted"),
  ],
  detect: (bytes) => zipWithHome(bytes),
};
