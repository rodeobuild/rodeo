// What a 3ds Max scene (.max, an OLE compound file with a Scene stream) is, without its reader: its extension, its
// releases with how far this package reads each, and how its files are told apart. Rodeo's format table and version
// ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Whether the bytes hold a name in UTF-16LE, as an OLE directory entry stores its stream names. */
function holdsName(bytes: Uint8Array, name: string): boolean {
  const pattern = [...name].flatMap((c) => [c.charCodeAt(0), 0]);
  for (let i = 0; i + pattern.length <= bytes.length; i++) {
    if (bytes[i] !== pattern[0]) continue;
    let j = 1;
    while (j < pattern.length && bytes[i + j] === pattern[j]) j++;
    if (j === pattern.length) return true;
  }
  return false;
}

export const maxSpec: FormatSpec = {
  id: "max",
  name: "3ds Max",
  long: "Autodesk 3ds Max scene",
  extensions: ["max"],
  mime: "application/octet-stream",
  versions: [
    versionRow("9", "3ds Max 9", 2006, "3ds max Version: 9.0 in the document summary", "part", "no", "one public file read: its Line splines as polylines through their knots, placed by their nodes; Plane primitives, Bevel and Extrude left out and counted"),
    versionRow("2012", "3ds Max 2012", 2011, "3ds Max Version: 14.00", "part", "no", "one public file read: a Text spline's outline; its Bevel left out and counted"),
    versionRow("2013", "3ds Max 2013 to 2021", 2012, "Version 15.00 to 23.00", "untested", "no", "no public file of these years tried"),
    versionRow("2022", "3ds Max 2022", 2021, "3ds Max Version: 24.00", "part", "no", "one public file read: 43 Editable Poly objects placed by their Position/Rotation/Scale controllers, matching the author's render; Physical materials, modifiers, lights and cameras left out"),
    versionRow("2023", "3ds Max 2023 and newer", 2022, "Version 25.00 and up", "untested", "no", "no public file tried"),
  ],
  // an OLE compound file (its signature in the first eight bytes) whose directory names a Scene stream and a
  // ClassDirectory stream; the names are searched whole, since the directory can sit anywhere in the file
  detect: (bytes) => bytes.length >= 512 && OLE_SIGNATURE.every((b, i) => bytes[i] === b) && holdsName(bytes, "ClassDirectory") && holdsName(bytes, "Scene"),
};
