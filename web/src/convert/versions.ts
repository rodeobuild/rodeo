// The version ledger: every version of every file format Rodeo reads or writes, or means to, and
// how far each is supported. It is the one source for the versions an export offers (the editor's
// version picker, the command line's --as), and for docs/VERSIONS.md, which scripts/versions.ts
// writes from it. To add support for a version: make the reader or writer handle it, add a check,
// then change its row here and run `npx tsx scripts/versions.ts write`. A format with its own package
// (web/packages/<name>) keeps its rows in that package's info.ts, which this ledger takes as they are. No DOM.

import { vwxSpec } from "@rodeo.build/vwx/info";
import { ac3dSpec } from "@rodeo.build/ac3d/info";
import { amfSpec } from "@rodeo.build/amf/info";
import { directxSpec } from "@rodeo.build/directx/info";
import { geojsonSpec } from "@rodeo.build/geojson/info";
import { kmlSpec } from "@rodeo.build/kml/info";
import { lwoSpec } from "@rodeo.build/lwo/info";
import { shapefileSpec } from "@rodeo.build/shapefile/info";
import { ms3dSpec } from "@rodeo.build/ms3d/info";
import { offSpec } from "@rodeo.build/off/info";
import { plySpec } from "@rodeo.build/ply/info";
import { rhinoSpec } from "@rodeo.build/rhino/info";
import { skpSpec } from "@rodeo.build/skp/info";
import { archicadSpec } from "@rodeo.build/archicad/info";
import { rvtSpec } from "@rodeo.build/rvt/info";
import { voxSpec } from "@rodeo.build/vox/info";
import { gltfSpec } from "@rodeo.build/gltf/info";
import { objSpec } from "@rodeo.build/obj/info";
import { stlSpec } from "@rodeo.build/stl/info";
import { threedsSpec } from "@rodeo.build/3ds/info";
import { colladaSpec } from "@rodeo.build/collada/info";
import { gdtfSpec } from "@rodeo.build/gdtf/info";
import { sh3dSpec } from "@rodeo.build/sh3d/info";
import { c4dSpec } from "@rodeo.build/c4d/info";
import { maxSpec } from "@rodeo.build/max/info";
import { mayaSpec } from "@rodeo.build/maya/info";
import { threemfSpec } from "@rodeo.build/3mf/info";
import { tiles3dSpec } from "@rodeo.build/3dtiles/info";
import { e57Spec } from "@rodeo.build/e57/info";
import { i3sSpec } from "@rodeo.build/i3s/info";
import { lasSpec } from "@rodeo.build/las/info";
import { blendSpec } from "@rodeo.build/blend/info";
import { fbxSpec } from "@rodeo.build/fbx/info";
import { usdSpec } from "@rodeo.build/usd/info";
import { ifcSpec } from "@rodeo.build/ifc/info";
import { vrmlSpec } from "@rodeo.build/vrml/info";
import { alembicSpec } from "@rodeo.build/alembic/info";
import { houdiniSpec } from "@rodeo.build/houdini/info";
import { jtSpec } from "@rodeo.build/jt/info";
import { navisworksSpec } from "@rodeo.build/navisworks/info";
import { rvmSpec } from "@rodeo.build/rvm/info";
import { u3dSpec } from "@rodeo.build/u3d/info";
import { allplanSpec } from "@rodeo.build/allplan/info";
import { teklaSpec } from "@rodeo.build/tekla/info";
import { citygmlSpec } from "@rodeo.build/citygml/info";
import { cityjsonSpec } from "@rodeo.build/cityjson/info";
import { brepSpec, igesSpec, stepSpec } from "@rodeo.build/step/info";
import { pdfSpec } from "@rodeo.build/pdf/info";
import { dwgSpec } from "@rodeo.build/dwg/info";
import { dxfSpec } from "@rodeo.build/dxf/info";
import { dgnSpec } from "@rodeo.build/dgn/info";
import { dwfSpec } from "@rodeo.build/dwf/info";
import { hpglSpec } from "@rodeo.build/hpgl/info";
import { emfSpec, wmfSpec } from "@rodeo.build/emf/info";
import { epsSpec } from "@rodeo.build/eps/info";
import { svgSpec } from "@rodeo.build/svg/info";
import { satSpec } from "@rodeo.build/acis/info";
import { bcfSpec } from "@rodeo.build/bcf/info";
import { gbxmlSpec } from "@rodeo.build/gbxml/info";
import { landxmlSpec } from "@rodeo.build/landxml/info";
import { alibreSpec, catpartSpec, edrawingsSpec, f3dSpec, iptSpec, ironcadSpec, parSpec, prtSpec, pvzSpec, sldprtSpec } from "@rodeo.build/mcad/info";
import { fcstdSpec } from "@rodeo.build/fcstd/info";
import { planSpec } from "@rodeo.build/plan/info";

// Support (how far a version is supported in one direction) and VersionRow (one version of a format) are the
// format packages' own (@rodeo.build/format's contract.ts), so a package's versions drop into this ledger as they are.
export type { Support, VersionRow } from "@rodeo.build/format";
import { versionRow as row, type Support, type VersionRow } from "@rodeo.build/format";

/** A format and its versions, oldest first. */
export interface FormatVersions {
  /** the converter's format id (formats.ts) where it has one, else the format's usual extension */
  readonly format: string;
  /** "AutoCAD DWG" */
  readonly name: string;
  /** file extensions, without the dot */
  readonly extensions: readonly string[];
  /** which table of the ledger it is listed in */
  readonly group: "app" | "exchange" | "model" | "page";
  /** the id written when no version is asked for; absent when Rodeo doesn't write the format */
  readonly writes?: string;
  /** how to check a file of this format without the program that owns it */
  readonly check?: string;
  readonly versions: readonly VersionRow[];
}



/** A format with one version that matters: a single row. */
const single = (id: string, name: string, year: number | undefined, marker: string | undefined, read: Support, write: Support, note?: string): VersionRow[] => [row(id, name, year, marker, read, write, note)];

/** Every format in the ledger, in the order the document lists them. */
export const LEDGER: readonly FormatVersions[] = [
  // programs' own files
  { format: "rodeo", name: "Rodeo file (.rodeo)", extensions: ["rodeo"], group: "app", writes: "1", check: "unzip -t and Python's zipfile test the archive; rodeo.json is plain JSON (docs/RODEO-FORMAT.md)", versions: [row("1", "Rodeo file 1", 2026, '"version": 1', "yes", "yes", "the first version: the drawing and every file it came from, kept as they were")] },
  { format: "vwx", name: "Vectorworks", extensions: ["vwx", "mcd"], group: "app", check: "pair a file with Vectorworks' own save of it for another year (github.com/lkraider/vwx-rosetta) and compare records", versions: vwxSpec.versions },
  { format: "dwg", name: "AutoCAD DWG", extensions: ["dwg"], group: "app", check: "LibreDWG's dwgread, ODA File Converter", versions: dwgSpec.versions },
  { format: "rvt", name: "Revit", extensions: ["rvt", "rfa"], group: "app", versions: rvtSpec.versions },
  { format: "pln", name: "Archicad", extensions: ["pln", "pla", "tpl"], group: "app", versions: archicadSpec.versions },
  { format: "skp", name: "SketchUp", extensions: ["skp"], group: "app", writes: "2017", check: "skpwright's verify (github.com/hew3d/skpwright) reads a 2021-on file record by record and writes it back byte for byte; its mesh command lists the faces and edges", versions: skpSpec.versions },
  { format: "3dm", name: "Rhino", extensions: ["3dm"], group: "app", writes: "8", check: "rhino3dm (McNeel's openNURBS) writes each version itself, and reads the file back with its archive number", versions: rhinoSpec.versions },
  { format: "blend", name: "Blender", extensions: blendSpec.extensions, group: "app", check: "Blender itself, from the command line", versions: blendSpec.versions },
  { format: "sldprt", name: "SolidWorks part", extensions: ["sldprt"], group: "app", versions: sldprtSpec.versions },
  { format: "ipt", name: "Inventor part", extensions: ["ipt"], group: "app", versions: iptSpec.versions },
  { format: "f3d", name: "Fusion", extensions: ["f3d"], group: "app", versions: f3dSpec.versions },
  { format: "prt", name: "NX and Creo parts", extensions: ["prt"], group: "app", versions: prtSpec.versions },
  { format: "fcstd", name: "FreeCAD", extensions: ["fcstd"], group: "app", versions: fcstdSpec.versions },
  { format: "dgn", name: "MicroStation", extensions: ["dgn"], group: "app", versions: dgnSpec.versions },
  { format: "max", name: "3ds Max", extensions: maxSpec.extensions, group: "app", versions: maxSpec.versions },
  { format: "catpart", name: "CATIA", extensions: ["catpart", "catproduct", "model"], group: "app", versions: catpartSpec.versions },
  { format: "par", name: "Solid Edge", extensions: ["par", "asm", "psm"], group: "app", versions: parSpec.versions },
  { format: "alibre", name: "Alibre Design", extensions: ["ad_prt", "ad_smp", "ad_asm"], group: "app", versions: alibreSpec.versions },
  { format: "ironcad", name: "IronCAD", extensions: ["ics"], group: "app", versions: ironcadSpec.versions },
  { format: "edrawings", name: "eDrawings", extensions: ["eprt", "easm", "edrw"], group: "app", versions: edrawingsSpec.versions },
  { format: "pvz", name: "Creo View", extensions: ["pvz"], group: "app", versions: pvzSpec.versions },
  { format: "ndw", name: "Allplan", extensions: ["ndw"], group: "app", check: "the Open BIM Suite's Allplan reader (OpenAEC Foundation), which Rodeo's is ported from", versions: allplanSpec.versions },
  { format: "plan", name: "Chief Architect", extensions: ["plan"], group: "app", versions: planSpec.versions },
  { format: "nwd", name: "Navisworks", extensions: navisworksSpec.extensions, group: "app", versions: navisworksSpec.versions },
  { format: "3dtiles", name: "3D Tiles", extensions: tiles3dSpec.extensions, group: "model", versions: tiles3dSpec.versions },
  { format: "i3s", name: "I3S scene layer package", extensions: i3sSpec.extensions, group: "model", versions: i3sSpec.versions },
  { format: "abc", name: "Alembic", extensions: alembicSpec.extensions, group: "model", versions: alembicSpec.versions },
  { format: "off", name: "OFF", extensions: offSpec.extensions, group: "model", versions: offSpec.versions },
  { format: "ac", name: "AC3D", extensions: ac3dSpec.extensions, group: "model", versions: ac3dSpec.versions },
  { format: "x", name: "DirectX", extensions: directxSpec.extensions, group: "model", versions: directxSpec.versions },
  { format: "ms3d", name: "MilkShape 3D", extensions: ms3dSpec.extensions, group: "model", versions: ms3dSpec.versions },
  { format: "vox", name: "MagicaVoxel", extensions: voxSpec.extensions, group: "model", versions: voxSpec.versions },
  { format: "lwo", name: "LightWave 3D", extensions: lwoSpec.extensions, group: "model", versions: lwoSpec.versions },
  { format: "houdini", name: "Houdini", extensions: houdiniSpec.extensions, group: "model", versions: houdiniSpec.versions },
  { format: "rvm", name: "AVEVA RVM", extensions: rvmSpec.extensions, group: "model", versions: rvmSpec.versions },
  { format: "sh3d", name: "Sweet Home 3D", extensions: ["sh3d"], group: "app", versions: sh3dSpec.versions },
  { format: "tekla", name: "Tekla Structures", extensions: ["db1"], group: "app", versions: teklaSpec.versions },
  { format: "c4d", name: "Cinema 4D", extensions: c4dSpec.extensions, group: "app", versions: c4dSpec.versions },
  { format: "maya", name: "Maya", extensions: mayaSpec.extensions, group: "app", versions: mayaSpec.versions },
  // exchange formats
  { format: "dxf", name: "AutoCAD DXF", extensions: ["dxf"], group: "exchange", writes: dxfSpec.writes, check: "ezdxf's audit, LibreDWG, GDAL's ogrinfo", versions: dxfSpec.versions },
  { format: "ifc", name: "IFC", extensions: ["ifc"], group: "exchange", writes: "4", check: "IfcOpenShell's validate; the buildingSMART validation service", versions: ifcSpec.versions },
  { format: "step", name: "STEP", extensions: ["stp", "step"], group: "exchange", writes: "ap214", check: "OpenCascade reads it back (occt-import-js, and the OCP Python package), and each entity is checked against the schema's EXPRESS", versions: stepSpec.versions },
  { format: "brep", name: "OpenCascade BREP", extensions: brepSpec.extensions, group: "exchange", versions: brepSpec.versions },
  { format: "iges", name: "IGES", extensions: ["igs", "iges"], group: "exchange", writes: "5.3", check: "OpenCascade reads it back", versions: igesSpec.versions },
  { format: "x_t", name: "Parasolid", extensions: ["x_t", "x_b"], group: "exchange", versions: single("any", "Parasolid text and binary", undefined, undefined, "part", "no", "the bodies inside Vectorworks, SolidWorks and NX files are read; a .x_t file on its own isn't opened yet") },
  { format: "sat", name: "ACIS", extensions: satSpec.extensions, group: "exchange", versions: satSpec.versions },
  { format: "jt", name: "JT", extensions: jtSpec.extensions, group: "exchange", versions: jtSpec.versions },
  { format: "mvr", name: "My Virtual Rig", extensions: ["mvr"], group: "exchange", writes: "1.5", check: "mvr.xsd and gdtf.xsd (github.com/mvrdevelopment/tools) validate the scene and its GDTFs; pymvr and pygdtf (open-stage) read them", versions: [
      row("1.4", "MVR 1.4", undefined, 'verMajor="1" verMinor="4"', "part", "no", "two public files, 80 instruments: hanging point, unit, type, address, layer, and from the GDTF files inside each instrument's mode footprint, power, weight and beam"),
      row("1.5", "MVR 1.5", undefined, 'verMajor="1" verMinor="5"', "part", "part", "Stage's Import and Export MVR: each instrument's hanging point, unit, type, address and layer, with its mode footprint, power and beam from the GDTF files inside; export writes a GDTF per instrument type and passes the MVR and GDTF schemas and pymvr; its aim, trusses and other scene objects are left out; two public files read"),
      row("1.6", "MVR 1.6", 2023, 'verMajor="1" verMinor="6"', "untested", "no", "no 1.6 file tried"),
    ],
  },
  { format: "bcf", name: "BCF", extensions: bcfSpec.extensions, group: "exchange", check: "bcf.check reads buildingSMART's 72 public test files; their own snapshots are the ground truth for the cameras", versions: bcfSpec.versions },
  { format: "gdtf", name: "GDTF", extensions: ["gdtf"], group: "exchange", check: "gdtf.xsd (github.com/mvrdevelopment/tools) validates description.xml; pygdtf (open-stage) reads the file", versions: gdtfSpec.versions },
  { format: "shp", name: "ESRI Shapefile", extensions: ["shp"], group: "exchange", writes: shapefileSpec.writes, check: "pyshp (MIT) reads a written set back, its record counts and bounds; GDAL's ogrinfo does the same where it runs", versions: shapefileSpec.versions },
  { format: "geojson", name: "GeoJSON", extensions: geojsonSpec.extensions, group: "exchange", versions: geojsonSpec.versions },
  { format: "landxml", name: "LandXML", extensions: ["xml", "landxml"], group: "exchange", versions: landxmlSpec.versions },
  { format: "citygml", name: "CityGML", extensions: ["gml"], group: "exchange", versions: citygmlSpec.versions },
  { format: "cityjson", name: "CityJSON", extensions: ["json", "city.json", "city.jsonl"], group: "exchange", versions: cityjsonSpec.versions },
  { format: "gbxml", name: "gbXML", extensions: gbxmlSpec.extensions, group: "exchange", versions: gbxmlSpec.versions },
  { format: "dwf", name: "DWF", extensions: ["dwf", "dwfx"], group: "exchange", versions: dwfSpec.versions },
  // models
  { format: "fbx", name: "Autodesk FBX", extensions: fbxSpec.extensions, group: "model", writes: fbxSpec.writes, check: "Blender imports it from the command line", versions: fbxSpec.versions },
  { format: "dae", name: "Collada", extensions: ["dae", "zae", "kmz"], group: "model", writes: colladaSpec.writes, check: "xmllint against the Khronos schema; Blender", versions: colladaSpec.versions },
  { format: "glb", name: "glTF", extensions: gltfSpec.extensions, group: "model", writes: "2.0", check: "the Khronos glTF validator", versions: gltfSpec.versions },
  { format: "usdz", name: "USD", extensions: usdSpec.extensions, group: "model", writes: usdSpec.writes, check: "usdchecker", versions: usdSpec.versions },
  { format: "obj", name: "Wavefront OBJ", extensions: objSpec.extensions, group: "model", writes: "obj", check: "Blender imports the zip with its material, picture and UVs", versions: objSpec.versions },
  { format: "stl", name: "STL", extensions: stlSpec.extensions, group: "model", writes: "binary", check: "Blender imports it from the command line", versions: stlSpec.versions },
  { format: "ply", name: "PLY", extensions: plySpec.extensions, group: "model", writes: plySpec.writes, check: "Blender imports it from the command line", versions: plySpec.versions },
  { format: "3ds", name: "3D Studio", extensions: ["3ds"], group: "model", writes: threedsSpec.writes, versions: threedsSpec.versions },
  { format: "3mf", name: "3MF", extensions: threemfSpec.extensions, group: "model", writes: threemfSpec.writes, check: "lib3mf (the 3MF Consortium's reader) reads it in strict mode", versions: threemfSpec.versions },
  { format: "wrl", name: "VRML and X3D", extensions: vrmlSpec.extensions, group: "model", versions: vrmlSpec.versions },
  { format: "amf", name: "AMF", extensions: amfSpec.extensions, group: "model", versions: amfSpec.versions },
  { format: "u3d", name: "3D PDF", extensions: u3dSpec.extensions, group: "model", versions: u3dSpec.versions },
  { format: "e57", name: "E57 point cloud", extensions: e57Spec.extensions, group: "model", versions: e57Spec.versions },
  { format: "las", name: "LAS point cloud", extensions: lasSpec.extensions, group: "model", writes: lasSpec.writes, check: "laspy 2.7.0 reads it back, every position, intensity and class as Rodeo had them", versions: lasSpec.versions },
  // pages
  { format: "pdf", name: "PDF", extensions: ["pdf"], group: "page", writes: "1.6", check: "qpdf's check (through pikepdf), pdfinfo, and pdfium drawing each version's pages the same", versions: pdfSpec.versions },
  { format: "svg", name: "SVG", extensions: svgSpec.extensions, group: "page", writes: svgSpec.writes, versions: svgSpec.versions },
  { format: "eps", name: "Encapsulated PostScript", extensions: epsSpec.extensions, group: "page", writes: epsSpec.writes, check: "Ghostscript", versions: epsSpec.versions },
  { format: "wmf", name: "Windows metafile (16-bit)", extensions: wmfSpec.extensions, group: "page", versions: wmfSpec.versions },
  { format: "emf", name: "Windows metafile", extensions: emfSpec.extensions, group: "page", writes: emfSpec.writes, versions: emfSpec.versions },
  { format: "hpgl", name: "HPGL plot file", extensions: ["plt", "hpgl", "hpg", "hgl"], group: "page", versions: hpglSpec.versions },
  { format: "kml", name: "KML", extensions: kmlSpec.extensions, group: "exchange", writes: kmlSpec.writes, versions: kmlSpec.versions },
];

/** The ledger's entry for a format id, or undefined. */
export function versionsOf(format: string): FormatVersions | undefined {
  return LEDGER.find((f) => f.format === format);
}

/** The versions of a format that Rodeo writes, newest first; empty when it writes none. */
export function writeVersions(format: string): VersionRow[] {
  const entry = versionsOf(format);
  return entry ? entry.versions.filter((v) => v.write !== "no").reverse() : [];
}

/** The id of the version written when none is asked for, or undefined when the format isn't written. */
export function defaultWrite(format: string): string | undefined {
  return versionsOf(format)?.writes;
}

/**
 * The id of the version `asked` names for writing `format`: its id or its marker, in any case
 * ("2000", "AC1015", "ifc2x3"). Undefined when nothing was asked. Throws for a version Rodeo
 * doesn't write, naming the ones it does.
 */
export function writeVersion(format: string, asked: string | undefined): string | undefined {
  if (asked === undefined || asked.trim() === "") return undefined;
  const want = asked.trim().toLowerCase();
  const offered = writeVersions(format);
  const hit = offered.find((v) => v.id.toLowerCase() === want) ?? offered.find((v) => v.marker?.toLowerCase() === want);
  if (hit) return hit.id;
  const name = versionsOf(format)?.name ?? format;
  if (offered.length === 0) throw new Error(`Rodeo doesn't write ${name}`);
  throw new Error(`Rodeo doesn't write ${name} version ${asked} (it writes ${offered.map((v) => v.id).reverse().join(", ")})`);
}
