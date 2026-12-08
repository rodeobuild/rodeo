// What HP-GL and HP-GL/2 (Hewlett-Packard's plotter language, the text of a .plt, .hpgl, .hpg or .hgl file, and the HP-GL/2 part of a
// PCL file) are, without their reader: their extensions, their versions with how far this package reads each, and how its files are
// told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here. HP-GL is read only.

import { versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

/** The HP-GL versions the reader takes: HP-GL (1977) and HP-GL/2 (1990), with the PE encoding of their polylines. */
const HPGL_VERSIONS: VersionRow[] = [
  versionRow("hpgl", "HP-GL", 1977, "IN;", "part", "no", "pen moves, PE encoded polylines, circles, arcs, labels and fills (solid), each pen a class; 23 public files read"),
  versionRow("hpgl2", "HP-GL/2", 1990, "ESC%-1B or BP", "part", "no", "the HP-GL/2 part of a PCL file too; pen widths and colours; hatch fills are drawn solid; 11 public files read"),
];

export const hpglSpec: FormatSpec = {
  id: "hpgl",
  name: "HPGL",
  long: "HP-GL plot file",
  extensions: ["plt", "hpgl", "hpg", "hgl"],
  mime: "application/vnd.hp-hpgl",
  versions: HPGL_VERSIONS,
  /**
   * An HP-GL file starts with its IN command (with no ESC prefix) or with a PCL universal exit (ESC %-1B, which precedes HP-GL/2 in
   * a PCL file). Other plot files have no first bytes of their own, so they are told apart by their extension.
   */
  detect: (bytes) => {
    const head = String.fromCharCode(...bytes.subarray(0, 16));
    return /^(?:\x1b%-?\d*[A-Z]|\s*IN;)/.test(head);
  },
};
