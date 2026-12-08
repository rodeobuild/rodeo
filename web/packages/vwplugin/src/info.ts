// What a Vectorworks plug-in file is (the Plug-in Manager's menu command (.vsm), tool (.vst) and object (.vso), made
// with Vectorworks' own tools; SDK plug-ins (.vlb) are compiled code and are not these), without its reader: its
// extensions, its versions with how far this package reads each, and how its files are told apart. Rodeo's format
// table and version ledger take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** Whether `bytes` starts as a Vectorworks plug-in file does: the four bytes MCVS. */
export function isVwPlugin(bytes: Uint8Array): boolean {
  return bytes.length > 4 && head(bytes, 4) === "MCVS";
}

export const vwpluginSpec: FormatSpec = {
  id: "vwplugin",
  name: "Vectorworks plug-in",
  long: "Vectorworks plug-in (menu command, tool or object)",
  extensions: ["vsm", "vst", "vso"],
  mime: "application/octet-stream",
  versions: [
    versionRow("11", "Plug-in file version 11", undefined, "u16 11 at 0x86", "untested", "no", "the layout read at every version; no Vectorworks-written plug-in file is in the repository, so the offsets are unconfirmed"),
    versionRow("12", "Plug-in file version 12", undefined, "u16 12 at 0x86", "untested", "no", "read with the same layout as version 11; no sample named"),
    versionRow("13", "Plug-in file version 13", undefined, "u16 13 at 0x86", "untested", "no", "read with the same layout as version 11; no sample named"),
  ],
  detect: (bytes) => isVwPlugin(bytes),
};
