// The formats the converter reads and writes, in one table. It is the source for formats(), the
// command line's formats listing and the converter page's format menu. PNG is not in it: the page
// makes PNG from the SVG on its own, since the core has no rasteriser.

import { RODEO_EXT, RODEO_MIME } from "@rodeo.build/vwx/rodeoFile";
import { unzip } from "@rodeo.build/codecs";
import type { FormatInfo } from "./types.ts";
import type { FormatSpec } from "@rodeo.build/format";
import { threedsSpec } from "@rodeo.build/3ds/info";
import { colladaSpec } from "@rodeo.build/collada/info";
import { gdtfSpec } from "@rodeo.build/gdtf/info";
import { mvrSpec } from "@rodeo.build/mvr/info";
import { sh3dSpec } from "@rodeo.build/sh3d/info";
import { c4dSpec } from "@rodeo.build/c4d/info";
import { maxSpec } from "@rodeo.build/max/info";
import { mayaSpec } from "@rodeo.build/maya/info";
import { threemfSpec } from "@rodeo.build/3mf/info";
import { allplanSpec } from "@rodeo.build/allplan/info";
import { teklaSpec } from "@rodeo.build/tekla/info";
import { tiles3dSpec } from "@rodeo.build/3dtiles/info";
import { e57Spec } from "@rodeo.build/e57/info";
import { ptsSpec, ptxSpec, xyzSpec } from "@rodeo.build/ptx/info";
import { i3sSpec } from "@rodeo.build/i3s/info";
import { lasSpec } from "@rodeo.build/las/info";
import { fbxSpec } from "@rodeo.build/fbx/info";
import { usdSpec } from "@rodeo.build/usd/info";
import { blendSpec } from "@rodeo.build/blend/info";
import { dgnSpec } from "@rodeo.build/dgn/info";
import { archicadSpec } from "@rodeo.build/archicad/info";
import { dwfSpec } from "@rodeo.build/dwf/info";
import { hpglSpec } from "@rodeo.build/hpgl/info";
import { dwgSpec } from "@rodeo.build/dwg/info";
import { ifcSpec } from "@rodeo.build/ifc/info";
import { alembicSpec } from "@rodeo.build/alembic/info";
import { citygmlSpec } from "@rodeo.build/citygml/info";
import { cityjsonSpec } from "@rodeo.build/cityjson/info";
import { pdfSpec } from "@rodeo.build/pdf/info";
import { houdiniSpec } from "@rodeo.build/houdini/info";
import { vrmlSpec } from "@rodeo.build/vrml/info";
import { ac3dSpec } from "@rodeo.build/ac3d/info";
import { amfSpec } from "@rodeo.build/amf/info";
import { scadSpec } from "@rodeo.build/scad/info";
import { directxSpec } from "@rodeo.build/directx/info";
import { lwoSpec } from "@rodeo.build/lwo/info";
import { ms3dSpec } from "@rodeo.build/ms3d/info";
import { offSpec } from "@rodeo.build/off/info";
import { plySpec } from "@rodeo.build/ply/info";
import { rhinoSpec } from "@rodeo.build/rhino/info";
import { skpSpec } from "@rodeo.build/skp/info";
import { voxSpec } from "@rodeo.build/vox/info";
import { gltfSpec } from "@rodeo.build/gltf/info";
import { objSpec } from "@rodeo.build/obj/info";
import { stlSpec } from "@rodeo.build/stl/info";
import { emfSpec, wmfSpec } from "@rodeo.build/emf/info";
import { epsSpec } from "@rodeo.build/eps/info";
import { svgSpec } from "@rodeo.build/svg/info";
import { satSpec } from "@rodeo.build/acis/info";
import { gbxmlSpec } from "@rodeo.build/gbxml/info";
import { landxmlSpec } from "@rodeo.build/landxml/info";
import { jtSpec } from "@rodeo.build/jt/info";
import { navisworksSpec } from "@rodeo.build/navisworks/info";
import { rvmSpec } from "@rodeo.build/rvm/info";
import { u3dSpec } from "@rodeo.build/u3d/info";

/** Every format the converter knows, in the order the lists show them. */
export const FORMATS: readonly FormatInfo[] = [
  // Rodeo's own file comes first: it is what File › New makes and what a save offers first
  { id: "rodeo", name: "Rodeo", long: "Rodeo drawing", readExtensions: [RODEO_EXT], writeExtensions: [RODEO_EXT], kind: "drawing", mime: RODEO_MIME },
  { id: "vwx", name: "Vectorworks", long: "Vectorworks drawing", readExtensions: ["vwx", "sta"], writeExtensions: ["vwx"], kind: "drawing", mime: "application/octet-stream" },
  fromSpec(dwgSpec, "2d"),
  fromSpec(dgnSpec, "2d"),
  { id: "dxf", name: "DXF", long: "AutoCAD DXF", readExtensions: ["dxf"], writeExtensions: ["dxf"], kind: "2d", mime: "application/dxf" },
  fromSpec(pdfSpec, "2d"),
  fromSpec(svgSpec, "2d"),
  fromSpec(dwfSpec, "2d"),
  fromSpec(hpglSpec, "2d"),
  fromSpec(epsSpec, "2d"),
  fromSpec(emfSpec, "2d"),
  // an old (16-bit) metafile is read through the EMF player but is a format of its own, so a drawing opened from one is never kept as an EMF
  fromSpec(wmfSpec, "2d"),
  { id: "rvt", name: "Revit", long: "Revit project", readExtensions: ["rvt"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  fromSpec(archicadSpec, "3d"),
  fromSpec(allplanSpec, "3d"),
  { ...fromSpec(ifcSpec, "3d"), readExtensions: ["ifc", "ifczip", "ifcxml", "ifcjson"], writeExtensions: ["ifc"] },
  fromSpec(skpSpec, "3d"),
  fromSpec(rhinoSpec, "3d"),
  { ...fromSpec(gltfSpec, "3d"), writeExtensions: ["glb"] },
  { ...fromSpec(objSpec, "3d"), writeExtensions: ["obj"] },
  fromSpec(fbxSpec, "3d"),
  { ...fromSpec(colladaSpec, "3d"), readExtensions: ["dae", "kmz", "zae"] },
  { ...fromSpec(stlSpec, "3d"), writeExtensions: ["stl"] },
  fromSpec(plySpec, "3d"),
  // the spec also names .nwf, a federation the reader refuses with the models it lists; the converter reads only .nwd and .nwc
  { id: "nwd", name: navisworksSpec.name, long: navisworksSpec.long, readExtensions: ["nwd", "nwc"], writeExtensions: [], kind: "3d", mime: navisworksSpec.mime },
  fromSpec(mayaSpec, "3d"),
  fromSpec(jtSpec, "3d"),
  fromSpec(teklaSpec, "3d"),
  fromSpec(sh3dSpec, "3d"),
  fromSpec(tiles3dSpec, "3d"),
  fromSpec(i3sSpec, "3d"),
  fromSpec(alembicSpec, "3d"),
  fromSpec(c4dSpec, "3d"),
  fromSpec(offSpec, "3d"),
  fromSpec(ac3dSpec, "3d"),
  fromSpec(directxSpec, "3d"),
  fromSpec(ms3dSpec, "3d"),
  fromSpec(voxSpec, "3d"),
  fromSpec(lwoSpec, "3d"),
  fromSpec(houdiniSpec, "3d"),
  fromSpec(rvmSpec, "3d"),
  // the spec also names .prc, a stream inside PDFs that the reader refuses; the converter reads only .u3d
  { id: "u3d", name: u3dSpec.name, long: u3dSpec.long, readExtensions: ["u3d"], writeExtensions: [], kind: "3d", mime: u3dSpec.mime },
  fromSpec(maxSpec, "3d"),
  fromSpec(threemfSpec, "3d"),
  fromSpec(gdtfSpec, "3d"),
  fromSpec(mvrSpec, "3d"),
  fromSpec(threedsSpec, "3d"),
  fromSpec(usdSpec, "3d"),
  fromSpec(blendSpec, "3d"),
  { id: "step", name: "STEP", long: "STEP", readExtensions: ["stp", "step", "stpz"], writeExtensions: ["stp", "step"], kind: "3d", mime: "model/step" },
  { id: "brep", name: "BREP", long: "OpenCascade BREP", readExtensions: ["brep", "brp"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
  { id: "iges", name: "IGES", long: "IGES", readExtensions: ["igs", "iges"], writeExtensions: ["igs", "iges"], kind: "3d", mime: "model/iges" },
  fromSpec(satSpec, "3d"),
  fromSpec(vrmlSpec, "3d"),
  fromSpec(amfSpec, "3d"),
  fromSpec(scadSpec, "3d"),
  // LandXML, CityGML and gbXML files named .xml are known by their root element (read.ts sniff)
  fromSpec(landxmlSpec, "3d"),
  fromSpec(citygmlSpec, "3d"),
  // a .city.json or .json CityJSON file is known by its "type" (read.ts sniff)
  fromSpec(cityjsonSpec, "3d"),
  fromSpec(lasSpec, "3d"),
  fromSpec(e57Spec, "3d"),
  fromSpec(ptxSpec, "3d"),
  fromSpec(ptsSpec, "3d"),
  fromSpec(xyzSpec, "3d"),
  fromSpec(gbxmlSpec, "3d"),
  { id: "cad", name: "CAD", long: "CAD part (SolidWorks, Inventor, FreeCAD, Fusion 360, NX, Creo, Solid Edge, CATIA, Alibre, IronCAD, eDrawings, Creo View, Parasolid, Shapr3D or Plasticity)", readExtensions: ["sldprt", "ipt", "fcstd", "f3d", "prt", "par", "psm", "catpart", "ics", "ad_prt", "ad_smp", "eprt", "pvz", "x_t", "x_b", "xmt_txt", "xmt_bin", "shapr", "plasticity"], writeExtensions: [], kind: "3d", mime: "application/octet-stream" },
];

/**
 * A row of the table from a format package's spec (web/packages/<name>/src/info.ts): read from its extensions when
 * any version reads, written as its first extension when the package writes it.
 */
function fromSpec(spec: FormatSpec, kind: FormatInfo["kind"]): FormatInfo {
  const reads = spec.versions.some((v) => v.read !== "no");
  return { id: spec.id, name: spec.name, long: spec.long, readExtensions: reads ? spec.extensions : [], writeExtensions: spec.writes ? spec.extensions.slice(0, 1) : [], kind, mime: spec.mime };
}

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

/** Pictures and PDFs a drawing or model is zipped with: they don't count against it. */
const SUPPORTING = /\.(jpe?g|png|gif|bmp|tiff?|webp|pdf)$/i;

/** A file in a zip by its own name, its folders left out; `data` inflates it when it is called. */
export interface Zipped {
  readonly name: string;
  readonly data: () => Uint8Array;
}

/** The files a plain .zip holds, not __MACOSX, dot files or folders. Empty when it isn't a zip. */
function zipFiles(bytes: Uint8Array): Zipped[] {
  try {
    const out: Zipped[] = [];
    for (const [path, data] of unzip(bytes)) {
      const parts = path.split("/");
      if (path.endsWith("/") || parts.some((p) => p === "__MACOSX" || p.startsWith("."))) continue;
      out.push({ name: parts[parts.length - 1]!, data });
    }
    return out;
  } catch {
    return [];
  }
}

/** The files a plain .zip holds that Rodeo opens by their names; only the one chosen is inflated. */
export function zipOpenable(bytes: Uint8Array): Zipped[] {
  return zipFiles(bytes).filter((f) => formatOfName(f.name) !== null);
}

/**
 * The one file a plain .zip holds that Rodeo opens, to be read under its own name, with the zip's other files, which it may
 * name (a .gltf's buffers and pictures, an .obj's .mtl); null when it holds none. Pictures and PDFs beside a drawing or
 * model don't count, so plan.dwg with its pictures is that drawing. Several drawings or models are refused in a sentence
 * that says how many (unzip it and open the one wanted).
 */
export function zipOneOpenable(name: string, bytes: Uint8Array): { name: string; bytes: Uint8Array; beside: Zipped[] } | null {
  const files = zipFiles(bytes);
  const open = files.filter((f) => formatOfName(f.name) !== null);
  const main = open.filter((f) => !SUPPORTING.test(f.name));
  const chosen = main.length === 1 ? main[0] : main.length === 0 && open.length === 1 ? open[0] : null;
  if (chosen) return { name: chosen.name, bytes: chosen.data(), beside: files.filter((f) => f !== chosen) };
  if (open.length === 0) return null;
  throw new Error(`${name} holds ${main.length || open.length} files Rodeo opens: unzip it and open the one you want.`);
}

/** A plain .zip holding exactly one .ifc file: the IFC reader reads it as that IFC (ifc/read.ts unzips an IFC-ZIP). */
export function zipHoldsOneIfc(bytes: Uint8Array): boolean {
  try {
    return [...unzip(bytes).keys()].filter((name) => /\.ifc$/i.test(name)).length === 1;
  } catch {
    return false;
  }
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
