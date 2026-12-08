// What a Grasshopper definition is (Rhino's visual programming plug-in: a graph of components, parameters and
// special objects, saved as a binary .gh or as XML .ghx), without its reader: its extensions, its versions with how
// far this package reads each, and how its files are told apart. Rodeo's format table and version ledger take it from
// here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** A .ghx: XML whose root element is Archive, after an optional byte order mark, prolog and comments. A .gh is raw DEFLATE with no marker, so it is told by its extension only. */
function ghxArchive(bytes: Uint8Array): boolean {
  let text = head(bytes, 8192);
  if (text.startsWith("\xef\xbb\xbf")) text = text.slice(3);
  return /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<Archive[\s>/]/.test(text);
}

export const ghSpec: FormatSpec = {
  id: "gh",
  name: "Grasshopper",
  long: "Grasshopper definition (binary .gh, XML .ghx)",
  extensions: ["gh", "ghx"],
  mime: "application/octet-stream",
  versions: [
    versionRow("0.5", "Grasshopper 0.5 onward", 2008, undefined, "untested", "no", "no version marker in either file; the definitions checked read, with the plugin_version item kept and not compared; no sample file from Grasshopper is in the repository"),
    versionRow("wrm", "Explicit History .wrm (before 0.5)", undefined, undefined, "no", "no", "the sequential binary form that came before 0.5; not read"),
  ],
  detect: (bytes) => ghxArchive(bytes),
};
