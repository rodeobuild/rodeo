// What Archicad's project file (.pln, .pla and .tpl, Archicad 17 and later; and the older ones the reader refuses) is, without its
// reader: its extensions, its versions with how far this package reads each, and how its files are told apart. Rodeo's format table
// and version ledger (web/src/convert/formats.ts, versions.ts) take it from here. Archicad files are read only: no version is written.

import { head, versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

const ARCHICAD_VERSIONS: VersionRow[] = [
  ...([[8, 2002], [9, 2004], [10, 2006], [11, 2007], [12, 2008], [13, 2009], [14, 2010], [15, 2011], [16, 2012]] as const).map(([v, year]) => versionRow(String(v), `Archicad ${v}`, year, undefined, "no", "no", "refused, saying which Archicad saved the file; a trial copy's file, which Archicad enciphers and locks to the computer that saved it, is refused saying only that copy can open it (Graphisoft's public 8, 8.1 and 9 tutorial projects checked)")),
  ...[17, 18, 19, 20].map((v) => versionRow(String(v), `Archicad ${v}`, 1996 + v, undefined, "untested", "no")),
  versionRow("21", "Archicad 21", 2017, undefined, "part", "no", "one public file tried: its stories, layers, walls, slabs, columns, objects (33 placed with their library parts, and its 20 stair treads and risers placed as a flight, though not drawn) and two doors come in; its two doors' width and height agree with their own parameters (0.9 and 2.1 m); its four curtain walls come in with their frames, panels and segments (2026-12-08: 92 of the file's 104 frames belong to them, and their boxes lie on the walls' reference lines), drawn as frames and glass; its lines, polylines, texts, dimensions and groups come in (2026-12-27); its mesh, roofs and windows are not read yet, its stair is not drawn, and its parameter lists now read with their own layout"),
  versionRow("22", "Archicad 22", 2018, undefined, "part", "no", "a public test project saved back to 22 reads its walls, slab, openings, beams, layers, composites, profiles, objects and drafting as its 26 save does; 10 of its 12 columns are left out (their sections aren't read yet), its surfaces, building materials and fills aren't read, and its doors, windows and objects are boxes (their library parts aren't found)"),
  ...[23, 24].map((v) => versionRow(String(v), `Archicad ${v}`, 1996 + v, undefined, "yes", "no", `a public test project saved back to ${v} reads as its 26 save does, element for element (walls, slab, openings, beams, columns, objects and drafting); no roofs, meshes, stairs or curtain walls were in it`)),
  versionRow("25", "Archicad 25", 2021, undefined, "yes", "no"),
  versionRow("26", "Archicad 26", 2022, undefined, "yes", "no", "two public projects saved by 26 open whole (the walls, slabs, doors and windows, texts, dimensions, lines and polylines of the DEMO project of Packt's Archicad book); they hold no arcs, splines or fills, which are read as 26's lines are"),
  versionRow("27", "Archicad 27", 2023, undefined, "yes", "no"),
  versionRow("28", "Archicad 28", 2024, undefined, "yes", "no", "Graphisoft Japan's public 28 sample opens whole: every wall, slab, roof, beam, column, stair, railing and zone"),
  versionRow("29", "Archicad 29", 2025, undefined, "yes", "no"),
  versionRow("30", "Archicad 30", 2026, undefined, "part", "no", "Graphisoft's Austrian and German demo projects read whole under Node (the Austrian one: 256 walls, 93 slabs, 58 roofs, 12 meshes, 45 morphs). Their walls keep no footprint of their own: 73 Austrian walls keep it in a separate object, which is read; the others are drawn from their reference lines. Both close the test browser's page while opening, as the 301 MB Japanese 28 sample does"),
];

export const archicadSpec: FormatSpec = {
  id: "pln",
  name: "Archicad",
  long: "Archicad project",
  extensions: ["pln", "pla", "tpl"],
  mime: "application/octet-stream",
  versions: ARCHICAD_VERSIONS,
  /** An Archicad 17+ file starts "ROF FDB " (the signature the reader checks: pln.ts's isRof); the older files, which start "WW", "mm" or "MM", are not told apart here. */
  detect: (bytes) => head(bytes, 8) === "ROF FDB ",
};
