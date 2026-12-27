// What the CAD parts are, without their readers: each program's extensions, its versions with how far this package reads
// each, and how its files are told apart. Rodeo's format table and version ledger (web/src/convert/versions.ts, formats.ts)
// take them from here. One package, thirteen formats: they share cadmpeg's readers (read.ts) and the STEP reader they read into.
//
// A format told only by its name (SolidWorks, Inventor, Fusion, NX and Creo parts) has no byte signature the reader checks
// before its module runs, so its detect is false: a file of those is taken by its extension, as before.

import { versionRow, type FormatSpec } from "@rodeo.build/format";
import { sniffOf } from "./sniff.ts";

const NAME_ONLY = (): boolean => false;
const BINARY = "application/octet-stream";

export const sldprtSpec: FormatSpec = {
  id: "sldprt",
  name: "SolidWorks part",
  long: "SolidWorks part",
  extensions: ["sldprt"],
  mime: BINARY,
  versions: [versionRow("any", "SolidWorks 2015 and newer", undefined, undefined, "part", "no", "the Parasolid body inside is read; which years is not measured")],
  detect: NAME_ONLY,
};

export const iptSpec: FormatSpec = {
  id: "ipt",
  name: "Inventor part",
  long: "Inventor part",
  extensions: ["ipt"],
  mime: BINARY,
  versions: [versionRow("any", "Inventor", undefined, undefined, "part", "no", "which years is not measured")],
  detect: NAME_ONLY,
};

export const f3dSpec: FormatSpec = {
  id: "f3d",
  name: "Fusion",
  long: "Fusion 360 part",
  extensions: ["f3d"],
  mime: BINARY,
  versions: [versionRow("any", "Fusion 360", undefined, undefined, "part", "no")],
  detect: NAME_ONLY,
};

export const prtSpec: FormatSpec = {
  id: "prt",
  name: "NX and Creo",
  long: "NX or Creo part",
  extensions: ["prt"],
  mime: BINARY,
  versions: [versionRow("any", "NX, Creo", undefined, undefined, "part", "no", "which releases is not measured")],
  detect: NAME_ONLY,
};

export const catpartSpec: FormatSpec = {
  id: "catpart",
  name: "CATIA",
  long: "CATIA part",
  extensions: ["catpart", "catproduct", "model"],
  mime: BINARY,
  versions: [
    versionRow("v4", "CATIA V4 (.model)", 1993, undefined, "no", "no"),
    versionRow(
      "v5",
      "CATIA V5",
      1998,
      "V5_CFV2",
      "part",
      "no",
      "a .CATPart is read through cadmpeg at its level 3: 14 public NIST parts, 11 saved by V5-6R2019 (release 29) and 3 by V5-6R2021 (release 31); one R2019 part comes in with 4 triangles and 693 warnings; .CATProduct assemblies are not read",
    ),
    versionRow("v6", "CATIA V6 and 3DEXPERIENCE", 2008, undefined, "no", "no"),
  ],
  /** a CATIA V5 container opens with its V5_CFV2 magic (sniff.ts) */
  detect: (bytes) => sniffOf("catia", bytes) === null,
};

export const parSpec: FormatSpec = {
  id: "par",
  name: "Solid Edge",
  long: "Solid Edge part",
  extensions: ["par", "asm", "psm"],
  mime: BINARY,
  versions: [
    versionRow("ST5", "Solid Edge ST5", 2013, "DocVersion2 release 105, Parasolid 25 partition (PARASOLID/STREAM0.P_B)", "part", "no", "one public part (Heart Ring, CC0) read through cadmpeg at its level 2, to its 25.5 mm size; other ST releases not tried; assemblies (.asm) are refused"),
    versionRow("2025", "Solid Edge 2025", 2025, "DocVersion2 release 225, Parasolid 37 partition (PARASOLID/STREAM0.P_B)", "part", "no", "nine public files (MIT): the six parts and two sheet metal parts read through cadmpeg at its level 2; the assembly is refused"),
    versionRow("2026", "Solid Edge 2026", 2026, "DocVersion2 release 226, Parasolid 38 transmit file (PARASOLID/STREAM0.X_B)", "part", "no", "29 public parts, one author's exercises: cadmpeg reads no solid from their transmit stream, so Rodeo's own Parasolid mesher meshes it (shape only, no colours or names); assemblies (.asm) are refused"),
  ],
  /** a Solid Edge file is a compound file with its JSitesList and PSMroots (or FamilyInfo and FOPublishData) streams (sniff.ts) */
  detect: (bytes) => sniffOf("solidedge", bytes) === null,
};

export const alibreSpec: FormatSpec = {
  id: "alibre",
  name: "Alibre Design",
  long: "Alibre Design part",
  extensions: ["ad_prt", "ad_smp", "ad_asm"],
  mime: BINARY,
  versions: [
    versionRow("28", "Alibre Design 28", undefined, undefined, "part", "no", "the 18 public 28.1.1 parts and sheet-metal parts read through cadmpeg, at its level 4; assemblies (.AD_ASM) are refused; other releases not tried"),
  ],
  /** an Alibre file is a compound file with its STEP_DATA and SAB_DATA or CONSTITUENTS streams (sniff.ts) */
  detect: (bytes) => sniffOf("alibre", bytes) === null,
};

export const ironcadSpec: FormatSpec = {
  id: "ironcad",
  name: "IronCAD",
  long: "IronCAD part",
  extensions: ["ics"],
  mime: BINARY,
  versions: [
    versionRow("2025", "IronCAD 2025", 2025, undefined, "part", "no", "the 11 public 2025 PU1 SP2 files read through cadmpeg (parts and assemblies, Parasolid and ACIS bodies), at its level 3; other releases not tried"),
  ],
  /** an IronCAD file is a compound file with its Brep Data, Shape Data and Document Data streams (sniff.ts) */
  detect: (bytes) => sniffOf("ironcad", bytes) === null,
};

export const edrawingsSpec: FormatSpec = {
  id: "edrawings",
  name: "eDrawings",
  long: "eDrawings part",
  extensions: ["eprt", "easm", "edrw"],
  mime: BINARY,
  versions: [
    versionRow("any", "eDrawings", undefined, undefined, "untested", "no", "parts (.eprt) are read through cadmpeg, but no public file has been tried; assemblies and drawings are not read"),
  ],
  /** an eDrawings file is a ZIP package with its eModel member (sniff.ts) */
  detect: (bytes) => sniffOf("edrawings", bytes) === null,
};

export const pvzSpec: FormatSpec = {
  id: "pvz",
  name: "Creo View",
  long: "Creo View file",
  extensions: ["pvz"],
  mime: BINARY,
  versions: [versionRow("any", "Creo View", undefined, undefined, "untested", "no", "read through cadmpeg, but no public file has been tried")],
  /** a Creo View file is a ZIP package with a .pvs structure member (sniff.ts) */
  detect: (bytes) => sniffOf("pvz", bytes) === null,
};

/** The banner every Parasolid transmit file with a header opens with: its character set, written out. */
const XT_BANNER = "**ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export const xtSpec: FormatSpec = {
  id: "x_t",
  name: "Parasolid",
  long: "Parasolid file",
  extensions: ["x_t", "x_b", "xmt_txt", "xmt_bin"],
  mime: BINARY,
  versions: [versionRow("any", "Parasolid text and binary", undefined, undefined, "part", "no", "read through cadmpeg: binary bodies such as SolidWorks, NX and Onshape write; some text files come in empty and are refused")],
  detect: (bytes) => [...XT_BANNER].every((c, i) => bytes[i] === c.charCodeAt(0)),
};

export const shaprSpec: FormatSpec = {
  id: "shapr",
  name: "Shapr3D",
  long: "Shapr3D file",
  extensions: ["shapr"],
  mime: BINARY,
  versions: [versionRow("any", "Shapr3D", undefined, undefined, "untested", "no", "its bodies are read through cadmpeg, at its level 4, but no public file has been tried")],
  /** a Shapr3D file is a ZIP package with its workspace database, or that database alone (sniff.ts); a database alone could be anyone's, so only the package is told by its bytes */
  detect: (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b && sniffOf("shapr3d", bytes) === null,
};

export const plasticitySpec: FormatSpec = {
  id: "plasticity",
  name: "Plasticity",
  long: "Plasticity file",
  extensions: ["plasticity"],
  mime: BINARY,
  versions: [versionRow("any", "Plasticity", undefined, undefined, "untested", "no", "its bodies are read through cadmpeg, but no public file has been tried")],
  /** a Plasticity file opens with its name (sniff.ts) */
  detect: (bytes) => sniffOf("plasticity", bytes) === null,
};

/** The specs this package holds, in the order the ledger lists them. */
export const CAD_SPECS: readonly FormatSpec[] = [sldprtSpec, iptSpec, f3dSpec, prtSpec, catpartSpec, parSpec, alibreSpec, ironcadSpec, edrawingsSpec, pvzSpec, xtSpec, shaprSpec, plasticitySpec];
