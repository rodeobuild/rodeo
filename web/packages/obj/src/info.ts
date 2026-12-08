// What Wavefront OBJ is, without its reader: its extensions, its versions with how far this package reads and writes
// each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts,
// versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** The words an OBJ line starts with. */
const KEYWORD = /^(?:v|vt|vn|vp|f|l|p|o|g|s|mtllib|usemtl|cstype|deg|curv|curv2|surf|parm|trim|hole|end)\s/;

/**
 * Whether text is an OBJ by its first 4 KB: its first line that is not blank or a comment starts with an OBJ keyword,
 * and a vertex (v and three numbers) is there. OBJ has no magic, so this is a likely answer, not a sure one.
 */
function objText(bytes: Uint8Array): boolean {
  const text = head(bytes, 4096).replace(/^\xEF\xBB\xBF/, "");
  const first = text.split(/\r?\n/).find((l) => l.trim() !== "" && !l.trimStart().startsWith("#"));
  return first !== undefined && KEYWORD.test(first.trimStart()) && /^v\s+[-+\d.eE]+\s+[-+\d.eE]+\s+[-+\d.eE]+/m.test(text);
}

export const objSpec: FormatSpec = {
  id: "obj",
  name: "OBJ",
  long: "Wavefront OBJ",
  extensions: ["obj"],
  mime: "model/obj",
  versions: [
    versionRow("obj", "OBJ", 1990, undefined, "yes", "no", "the format has one version; materials, colours, textures, lines, points and free-form curves and surfaces are read, from the text or a zip of it with its .mtl and pictures"),
  ],
  detect: (bytes) => objText(bytes),
};
