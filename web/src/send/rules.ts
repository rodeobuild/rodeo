// Send a file: the rules the server (server/src/send.ts, sendPages.ts) and the pages (web/src/send)
// share. Pure: no DOM and no Node, so the server can import it as it is (server/Dockerfile copies it).
// send/check.ts holds the extension list to the converter's own table (web/src/convert/formats.ts).

/**
 * Kinds the converter reads that a send does not take: documents and pictures anyone can already
 * pass round, which a public link on this site would mostly be used to host for other ends.
 */
export const NOT_SENT: readonly string[] = ["pdf", "svg", "svgz"];

/**
 * The extensions a send takes: every extension the converter reads but NOT_SENT's, lower case,
 * without the dot. A file with any other name is refused before it is uploaded. Kept as a list here
 * because the server can't load the converter's table (its readers are browser packages).
 */
export const SEND_EXTENSIONS: readonly string[] = [
  "3dm", "3ds", "3mf", "abc", "ac", "acc", "ad_prt", "ad_smp", "amf", "asc", "b3dm", "bgeo", "blend", "brep", "brp", "c4d",
  "catpart", "citygml", "cityjson", "cmpt", "dae", "db1", "dgn", "dwf", "dwfx", "dwg", "dxf", "e57", "emf", "eprt",
  "f3d", "fbx", "fcstd", "gbxml", "gdtf", "geo", "glb", "gltf", "gml", "hgl", "hpg", "hpgl", "i3dm", "ics", "ifc",
  "ifcjson", "ifcxml", "ifczip", "iges", "igs", "ipt", "jt", "kmz", "landxml", "las", "laz", "lwo", "ma", "max", "mb",
  "ms3d", "mvr", "ndw", "nwc", "nwd", "obj", "off", "par", "pla", "plasticity", "pln", "plt", "ply", "pnts", "prt", "psm", "pts",
  "ptx", "pvz", "rodeo", "rvm", "rvt", "sab", "sat", "scad", "sh3d", "shapr", "skp", "sldprt", "slpk", "sta", "step", "stl", "stp",
  "stpz", "tpl", "u3d", "usd", "usda", "usdc", "usdz", "vox", "vwx", "wmf", "wrl", "wrz", "x", "x3d", "x3dv", "x3dz",
  "x_b", "x_t", "xmt_bin", "xmt_txt", "xyz", "zae",
];

/** The Work Like looks a link page offers as "Open as" chips, in View › Work Like's order (web/src/app/looks/looks.ts). */
export const SEND_LOOKS: readonly { readonly id: string; readonly name: string }[] = [
  { id: "rodeo", name: "Rodeo" },
  { id: "archicad", name: "Archicad" },
  { id: "autocad", name: "AutoCAD" },
  { id: "illustrator", name: "Illustrator" },
  { id: "photoshop", name: "Photoshop" },
  { id: "revit", name: "Revit" },
  { id: "rhino", name: "Rhino" },
  { id: "sketchup", name: "SketchUp" },
  { id: "vectorworks", name: "Vectorworks" },
];

/** A send's token: 22 or more URL-safe characters (a 16-byte id is 22). */
export const SEND_TOKEN = /^[A-Za-z0-9_-]{22,64}$/;

/** The shortest password a send may have. */
export const PASSWORD_MIN = 6;
/** The longest password, in characters. */
export const PASSWORD_MAX = 200;

/** The extension of a file name, lower case, without the dot ("" when it has none). */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** Whether a file name is one a send takes. */
export function sendable(name: string): boolean {
  return SEND_EXTENSIONS.includes(extensionOf(name));
}

/** The look ids that are real Work Like looks. */
export function isLookId(id: string): boolean {
  return SEND_LOOKS.some((l) => l.id === id);
}
