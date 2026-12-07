// The formats the converter reads and writes, in one table. It is the source for formats(), the
// command line's formats listing and the converter page's format menu. PNG is not in it: the page
// makes PNG from the SVG on its own, since the core has no rasteriser.

import { RODEO_EXT, RODEO_MIME } from "../core/rodeoFile.ts";
import type { FormatInfo } from "./types.ts";

/** Every format the converter knows, in the order the lists show them. */
export const FORMATS: readonly FormatInfo[] = [
  // Rodeo's own file comes first: it is what File › New makes and what a save offers first
  { id: "rodeo", name: "Rodeo", long: "Rodeo drawing", readExtensions: [RODEO_EXT], writeExtensions: [RODEO_EXT], kind: "drawing", mime: RODEO_MIME },
  { id: "vwx", name: "Vectorworks", long: "Vectorworks drawing", readExtensions: ["vwx", "sta"], writeExtensions: ["vwx"], kind: "drawing", mime: "application/octet-stream" },
  { id: "dwg", name: "DWG", long: "AutoCAD DWG", readExtensions: ["dwg"], writeExtensions: [], kind: "2d", mime: "image/vnd.dwg" },
  { id: "dgn", name: "DGN", long: "MicroStation DGN", readExtensions: ["dgn"], writeExtensions: [], kind: "2d", mime: "application/octet-stream" },
  { id: "dxf", name: "DXF", long: "AutoCAD DXF", readExtensions: ["dxf"], writeExtensions: ["dxf"], kind: "2d", mime: "application/dxf" },
  { id: "pdf", name: "PDF", long: "PDF", readExtensions: ["pdf"], writeExtensions: ["pdf"], kind: "2d", mime: "application/pdf" },
  { id: "svg", name: "SVG", long: "SVG image", readExtensions: ["svg", "svgz"], writeExtensions: ["svg"], kind: "2d", mime: "image/svg+xml" },
  { id: "dwf", name: "DWF", long: "Autodesk DWF and DWFx sheets", readExtensions: ["dwf", "dwfx"], writeExtensions: [], kind: "2d", mime: "model/vnd.dwf" },
  { id: "hpgl", name: "HPGL", long: "HP-GL plot file", readExtensions: ["plt", "hpgl", "hpg", "hgl"], writeExtensions: [], kind: "2d", mime: "application/vnd.hp-hpgl" },
  { id: "eps", name: "EPS", long: "Encapsulated PostScript", readExtensions: [], writeExtensions: ["eps"], kind: "2d", mime: "application/postscript" },
  { id: "emf", name: "EMF", long: "Windows metafile", readExtensions: ["emf"], writeExtensions: ["emf"], kind: "2d", mime: "image/emf" },
  // an old (16-bit) metafile is read through the EMF player but is a format of its own, so a drawing opened from one is never kept as an EMF
  { id: "wmf", name: "WMF", long: "Windows metafile (16-bit)", readExtensions: ["wmf"], writeExtensions: [], kind: "2d", mime: "image/wmf" },
  { id: "rvt", name: "Revit", long: "Revit project", readExtensions: ["rvt"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "pln", name: "Archicad", long: "Archicad project", readExtensions: ["pln", "pla", "tpl"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "ndw", name: "Allplan", long: "Allplan drawing file", readExtensions: ["ndw"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "ifc", name: "IFC", long: "IFC (BIM)", readExtensions: ["ifc", "ifczip", "ifcxml", "ifcjson"], writeExtensions: ["ifc"], kind: "3d", mime: "application/x-step" },
  { id: "skp", name: "SketchUp", long: "SketchUp model", readExtensions: ["skp"], writeExtensions: ["skp"], kind: "3d", mime: "application/vnd.sketchup.skp" },
  { id: "3dm", name: "Rhino", long: "Rhino 3DM", readExtensions: ["3dm"], writeExtensions: ["3dm"], kind: "3d", mime: "model/vnd.3dm" },
  { id: "glb", name: "glTF", long: "glTF binary", readExtensions: ["glb", "gltf"], writeExtensions: ["glb"], kind: "3d", mime: "model/gltf-binary" },
  { id: "obj", name: "OBJ", long: "Wavefront OBJ", readExtensions: ["obj"], writeExtensions: ["obj"], kind: "3d", mime: "model/obj" },
  { id: "fbx", name: "FBX", long: "Autodesk FBX", readExtensions: ["fbx"], writeExtensions: ["fbx"], kind: "3d", mime: "application/octet-stream" },
  { id: "dae", name: "Collada", long: "Collada", readExtensions: ["dae", "kmz", "zae"], writeExtensions: ["dae"], kind: "3d", mime: "model/vnd.collada+xml" },
  { id: "stl", name: "STL", long: "STL (3D printing)", readExtensions: ["stl"], writeExtensions: ["stl"], kind: "3d", mime: "model/stl" },
  { id: "ply", name: "PLY", long: "PLY polygon file", readExtensions: ["ply"], writeExtensions: ["ply"], kind: "3d", mime: "application/octet-stream" },
  { id: "nwd", name: "Navisworks", long: "Navisworks cache or document", readExtensions: ["nwd", "nwc"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "maya", name: "Maya", long: "Autodesk Maya scene", readExtensions: ["ma", "mb"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "jt", name: "JT", long: "Siemens JT", readExtensions: ["jt"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "tekla", name: "Tekla", long: "Tekla Structures model", readExtensions: ["db1"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "sh3d", name: "Sweet Home 3D", long: "Sweet Home 3D home", readExtensions: ["sh3d"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "3dtiles", name: "3D Tiles", long: "3D Tiles tile", readExtensions: ["b3dm", "i3dm", "pnts", "cmpt"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "i3s", name: "I3S", long: "Esri I3S scene layer package", readExtensions: ["slpk"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "abc", name: "Alembic", long: "Alembic archive", readExtensions: ["abc"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "c4d", name: "Cinema 4D", long: "Cinema 4D scene", readExtensions: ["c4d"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "off", name: "OFF", long: "Object File Format (Geomview, Princeton)", readExtensions: ["off"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "ac", name: "AC3D", long: "AC3D model", readExtensions: ["ac", "acc"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "x", name: "DirectX", long: "DirectX .x mesh", readExtensions: ["x"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "ms3d", name: "MilkShape 3D", long: "MilkShape 3D model", readExtensions: ["ms3d"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "vox", name: "MagicaVoxel", long: "MagicaVoxel voxel model", readExtensions: ["vox"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "lwo", name: "LightWave", long: "LightWave 3D object", readExtensions: ["lwo"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "houdini", name: "Houdini", long: "Houdini geometry", readExtensions: ["geo", "bgeo"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "rvm", name: "AVEVA RVM", long: "AVEVA plant model (PDMS, E3D, Review)", readExtensions: ["rvm"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "u3d", name: "U3D", long: "Universal 3D (U3D) model", readExtensions: ["u3d"], writeExtensions: [], kind: "3d", mime: "model/u3d" },
  { id: "max", name: "3ds Max", long: "Autodesk 3ds Max scene", readExtensions: ["max"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "3mf", name: "3MF", long: "3D Manufacturing Format", readExtensions: ["3mf"], writeExtensions: ["3mf"], kind: "3d", mime: "model/3mf" },
  { id: "gdtf", name: "GDTF", long: "General Device Type Format (lighting fixtures)", readExtensions: ["gdtf"], writeExtensions: [], kind: "3d", mime: "application/zip" },
  { id: "3ds", name: "3DS", long: "3D Studio", readExtensions: ["3ds"], writeExtensions: ["3ds"], kind: "3d", mime: "application/x-3ds" },
  { id: "usdz", name: "USD", long: "Universal Scene Description", readExtensions: ["usdz", "usd", "usda", "usdc"], writeExtensions: ["usdz"], kind: "3d", mime: "model/vnd.usdz+zip" },
  { id: "blend", name: "Blender", long: "Blender file", readExtensions: ["blend"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "step", name: "STEP", long: "STEP", readExtensions: ["stp", "step", "stpz"], writeExtensions: ["stp", "step"], kind: "3d", mime: "model/step" },
  { id: "brep", name: "BREP", long: "OpenCascade BREP", readExtensions: ["brep", "brp"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "iges", name: "IGES", long: "IGES", readExtensions: ["igs", "iges"], writeExtensions: ["igs", "iges"], kind: "3d", mime: "model/iges" },
  { id: "sat", name: "ACIS", long: "ACIS solid (SAT and SAB)", readExtensions: ["sat", "sab"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "wrl", name: "VRML", long: "VRML and X3D", readExtensions: ["wrl", "wrz", "x3d", "x3dv", "x3dz"], writeExtensions: [], kind: "3d", mime: "model/vrml" },
  { id: "amf", name: "AMF", long: "Additive Manufacturing File", readExtensions: ["amf"], writeExtensions: [], kind: "3d", mime: "application/x-amf" },
  // LandXML, CityGML and gbXML files named .xml are known by their root element (read.ts sniff)
  { id: "landxml", name: "LandXML", long: "LandXML (surfaces, alignments, parcels)", readExtensions: ["landxml"], writeExtensions: [], kind: "3d", mime: "application/xml" },
  { id: "citygml", name: "CityGML", long: "CityGML city model", readExtensions: ["gml", "citygml"], writeExtensions: [], kind: "3d", mime: "application/gml+xml" },
  // a .city.json or .json CityJSON file is known by its "type" (read.ts sniff)
  { id: "cityjson", name: "CityJSON", long: "CityJSON city model (and CityJSONSeq)", readExtensions: ["cityjson"], writeExtensions: [], kind: "3d", mime: "application/city+json" },
  { id: "las", name: "LAS", long: "LAS point cloud", readExtensions: ["las", "laz"], writeExtensions: [], kind: "3d", mime: "application/vnd.las" },
  { id: "e57", name: "E57", long: "E57 point cloud", readExtensions: ["e57"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "gbxml", name: "gbXML", long: "gbXML energy model", readExtensions: ["gbxml"], writeExtensions: [], kind: "3d", mime: "application/xml" },
  { id: "cad", name: "CAD", long: "CAD part (SolidWorks, Inventor, FreeCAD, Fusion 360, NX, Creo, Solid Edge, CATIA, Alibre, IronCAD, eDrawings or Creo View)", readExtensions: ["sldprt", "ipt", "fcstd", "f3d", "prt", "par", "psm", "catpart", "ics", "ad_prt", "ad_smp", "eprt", "pvz"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
];

/** The ids of the formats that can be read and written, in table order. */
export function formats(): { read: string[]; write: string[] } {
  return {
    read: FORMATS.filter((f) => f.readExtensions.length > 0).map((f) => f.id),
    write: FORMATS.filter((f) => f.writeExtensions.length > 0).map((f) => f.id),
  };
}

/** Every format in the table, in its order. */
export function formatInfo(): readonly FormatInfo[] {
  return FORMATS;
}

/** The format with this id, or undefined. */
export function formatById(id: string): FormatInfo | undefined {
  return FORMATS.find((f) => f.id === id);
}

/** The id of the format a file name is read as, from its extension (any case), or null. A Blender backup (.blend1) is Blender. */
export function formatOfName(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (/^blend\d+$/.test(ext)) return "blend";
  return FORMATS.find((f) => f.readExtensions.includes(ext))?.id ?? null;
}

/**
 * The id of the format written for `what`: an id ("step"), an extension with or without its dot
 * ("stp", ".stp") or a file name ("out.stp"), in any case. Null for anything Rodeo doesn't write.
 */
export function outputFormat(what: string): string | null {
  const s = what.trim().toLowerCase();
  const writable = FORMATS.filter((f) => f.writeExtensions.length > 0);
  const byId = writable.find((f) => f.id === s);
  if (byId) return byId.id;
  const ext = s.slice(s.lastIndexOf(".") + 1);
  return writable.find((f) => f.writeExtensions.includes(ext))?.id ?? null;
}
