// What AutoCAD DWG (the drawing file of AutoCAD and its clones, binary, of every release from 1.0 to 2018) is, without its
// reader: its extension, its versions with how far this package reads each, and how its files are told apart. Rodeo's format
// table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here. DWG is read only: no version is written.

import { acadVersions } from "@rodeo.build/dxf/info";
import { head, type FormatSpec, type Support } from "@rodeo.build/format";

/** The DWG versions the reader takes: Release 13 on. Each read its sample files (LibreDWG's test data). */
const DWG_READ = new Set(["AC1012", "AC1014", "AC1015", "AC1018", "AC1021", "AC1024", "AC1027", "AC1032"]);
/** The releases before R13 the reader takes (dwgOld.ts), each checked against LibreDWG's sample files and their DXF twins. */
const DWG_OLD = new Set(["AC1.40", "AC2.10", "AC1002", "AC1003", "AC1004", "AC1006", "AC1009"]);
/** What a DWG version's note says. */
const DWG_OLD_NOTE: Record<string, string> = {
  "r1.4": "matches its LibreDWG text dump by type, order and coordinates; layers, header variables and one FFFF record not read",
  "r2.10": "matches its DXF twins; REPEAT arrays not expanded, and the 130-byte text style's font not checked",
  "r2.5": "read as 2.6 is; no public file seen, so only a file built in the check",
  "r2.6": "matches its DXF twin; dimensions other than aligned are not read",
  r9: "entities.dwg matches its DXF twin in full (its JUMP record is the second polyline's header); text styles read; dimensions read as 2.6's are; views and most header variables not read",
  r10: "entities.dwg matches its DXF twin in full (its JUMP record is the second polyline's header); text styles read; dimensions read as 2.6's are; views and most header variables not read",
  r12: "matches its DXF twin object for object; text styles read; dimensions read as 2.6's are; views and most header variables not read",
};

export const dwgSpec: FormatSpec = {
  id: "dwg",
  name: "DWG",
  long: "AutoCAD DWG",
  extensions: ["dwg"],
  mime: "image/vnd.dwg",
  versions: acadVersions(
    (code: string): Support => (DWG_READ.has(code) ? "yes" : DWG_OLD.has(code) ? "part" : "no"),
    () => "no",
    (id) => DWG_OLD_NOTE[id],
  ),
  /** the bytes start "AC10" (the release code the header names from R13 on) */
  detect: (bytes) => head(bytes, 4) === "AC10",
};
