// What VRML and X3D (VRML 1.0 and 97, X3D as XML and in its classic text encoding) is, without its reader: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** The first 4 KB as Latin-1 text, a UTF-8 byte order mark dropped. */
const text = (bytes: Uint8Array): string => head(bytes, 4096).replace(/^\xEF\xBB\xBF/, "");

export const vrmlSpec: FormatSpec = {
  id: "wrl",
  name: "VRML",
  long: "VRML and X3D",
  extensions: ["wrl", "wrz", "x3d", "x3dv", "x3dz"],
  mime: "model/vrml",
  versions: [versionRow("vrml1", "VRML 1.0", 1994, "#VRML V1.0", "part", "no", "12 of 13 public scenes draw (faces, lines or points); an Inline reads the file picked with it; text left out"), versionRow("vrml97", "VRML 97 (2.0)", 1997, "#VRML V2.0", "part", "no", "3 of 3 public scenes; PROTO bodies expanded; textures and Inline files read when picked with the scene; ROUTEs left out"), versionRow("x3d3", "X3D 3.x", 2004, 'version="3.x"', "part", "no", "19 of 23 public files draw, XML and classic (3 have no geometry); X3D binary refused"), versionRow("x3d4", "X3D 4.0", 2023, 'version="4.0"', "part", "no", "3 public solids read once their lower-case tags are capitalised (refused as written); no 4.0-only node seen")],
  detect: (bytes) => /^\s*#(?:VRML V[12]\.0|X3D V)/.test(text(bytes)) || /^\s*(?:<\?[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<X3D[\s>/]/.test(text(bytes)),
};
