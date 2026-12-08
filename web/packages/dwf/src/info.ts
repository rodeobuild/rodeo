// What Autodesk DWF and DWFx (the 2D and 3D sheet packages of Autodesk's viewers, DWF 6 as a text header and a ZIP, DWFx as an
// Open Packaging ZIP of XPS pages) are, without their reader: their extension, their versions with how far this package reads
// each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take
// it from here. DWF is read only: no version is written.

import { versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

/** The DWF and DWFx versions the reader takes: DWF 6 (its header "(DWF V06.00)" then a ZIP) and DWFx (an OPC ZIP of XPS pages). */
const DWF_VERSIONS: VersionRow[] = [
  versionRow("dwf", "DWF 6", 2004, "(DWF V06.00) then a ZIP package", "part", "no", "each 2D sheet (ePlot section, W2D stream) as a sheet layer: lines, polylines, circles, ellipses, fills, text, colours and layers; 6.00 and 6.20 files read; 3D sections (W3D, HSF), compressed W2D blocks and indexed colour maps not read; DWF 5.5 and older (text DWF) refused by version"),
  versionRow("dwfx", "DWFx", 2007, "OPC ZIP with XPS FixedPages", "part", "no", "each sheet's XPS paths, glyphs and canvases as a sheet layer; embedded fonts drawn in the default font, image brushes and gradients left out; a 3D-only DWFx refused"),
];

export const dwfSpec: FormatSpec = {
  id: "dwf",
  name: "DWF",
  long: "Autodesk DWF and DWFx sheets",
  extensions: ["dwf", "dwfx"],
  mime: "model/vnd.dwf",
  versions: DWF_VERSIONS,
  /**
   * DWF 6 by its header line "(DWF V" (the ZIP after it is not looked at). A DWFx is a ZIP like any other, so it is told apart by
   * its name's extension, not by its first bytes.
   */
  detect: (bytes) => bytes.length >= 6 && String.fromCharCode(...bytes.subarray(0, 6)) === "(DWF V",
};
