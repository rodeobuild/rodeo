// The formats Rodeo takes from its format packages (web/packages/<name>): each package's spec, which says what the
// format is, its versions and how its files are told apart, without loading its reader. The converter sniffs a file
// whose name says nothing by them, and `npx tsx scripts/packages.ts check` makes sure every package is listed here.
// The format table (formats.ts) and the version ledger (versions.ts) take each spec in their own order.

import { FORMATS } from "./formats.ts";
import type { FormatSpec } from "@rodeo.build/format";
import { threedsSpec } from "@rodeo.build/3ds/info";
import { colladaSpec } from "@rodeo.build/collada/info";
import { threemfSpec } from "@rodeo.build/3mf/info";
import { alembicSpec } from "@rodeo.build/alembic/info";
import { archicadSpec } from "@rodeo.build/archicad/info";
import { alibreSpec, catpartSpec, edrawingsSpec, f3dSpec, iptSpec, ironcadSpec, parSpec, plasticitySpec, prtSpec, pvzSpec, shaprSpec, sldprtSpec, xtSpec } from "@rodeo.build/mcad/info";
import { fcstdSpec } from "@rodeo.build/fcstd/info";
import { planSpec } from "@rodeo.build/plan/info";
import { citygmlSpec } from "@rodeo.build/citygml/info";
import { cityjsonSpec } from "@rodeo.build/cityjson/info";
import { houdiniSpec } from "@rodeo.build/houdini/info";
import { tiles3dSpec } from "@rodeo.build/3dtiles/info";
import { e57Spec } from "@rodeo.build/e57/info";
import { ptsSpec, ptxSpec, xyzSpec } from "@rodeo.build/ptx/info";
import { i3sSpec } from "@rodeo.build/i3s/info";
import { lasSpec } from "@rodeo.build/las/info";
import { ifcSpec } from "@rodeo.build/ifc/info";
import { vrmlSpec } from "@rodeo.build/vrml/info";
import { ac3dSpec } from "@rodeo.build/ac3d/info";
import { brepSpec, igesSpec, stepSpec } from "@rodeo.build/step/info";
import { amfSpec } from "@rodeo.build/amf/info";
import { scadSpec } from "@rodeo.build/scad/info";
import { directxSpec } from "@rodeo.build/directx/info";
import { dgnSpec } from "@rodeo.build/dgn/info";
import { dwfSpec } from "@rodeo.build/dwf/info";
import { dwgSpec } from "@rodeo.build/dwg/info";
import { dxfSpec } from "@rodeo.build/dxf/info";
import { hpglSpec } from "@rodeo.build/hpgl/info";
import { gdtfSpec } from "@rodeo.build/gdtf/info";
import { mvrSpec } from "@rodeo.build/mvr/info";
import { geojsonSpec } from "@rodeo.build/geojson/info";
import { kmlSpec } from "@rodeo.build/kml/info";
import { lwoSpec } from "@rodeo.build/lwo/info";
import { sh3dSpec } from "@rodeo.build/sh3d/info";
import { c4dSpec } from "@rodeo.build/c4d/info";
import { maxSpec } from "@rodeo.build/max/info";
import { mayaSpec } from "@rodeo.build/maya/info";
import { shapefileSpec } from "@rodeo.build/shapefile/info";
import { ms3dSpec } from "@rodeo.build/ms3d/info";
import { offSpec } from "@rodeo.build/off/info";
import { pdfSpec } from "@rodeo.build/pdf/info";
import { plySpec } from "@rodeo.build/ply/info";
import { rhinoSpec } from "@rodeo.build/rhino/info";
import { skpSpec } from "@rodeo.build/skp/info";
import { rvtSpec } from "@rodeo.build/rvt/info";
import { voxSpec } from "@rodeo.build/vox/info";
import { ghSpec } from "@rodeo.build/grasshopper/info";
import { gltfSpec } from "@rodeo.build/gltf/info";
import { vwpluginSpec } from "@rodeo.build/vwplugin/info";
import { objSpec } from "@rodeo.build/obj/info";
import { stlSpec } from "@rodeo.build/stl/info";
import { emfSpec, wmfSpec } from "@rodeo.build/emf/info";
import { epsSpec } from "@rodeo.build/eps/info";
import { svgSpec } from "@rodeo.build/svg/info";
import { satSpec } from "@rodeo.build/acis/info";
import { bcfSpec } from "@rodeo.build/bcf/info";
import { gbxmlSpec } from "@rodeo.build/gbxml/info";
import { landxmlSpec } from "@rodeo.build/landxml/info";
import { vwxSpec } from "@rodeo.build/vwx/info";
import { blendSpec } from "@rodeo.build/blend/info";
import { fbxSpec } from "@rodeo.build/fbx/info";
import { usdSpec } from "@rodeo.build/usd/info";
import { jtSpec } from "@rodeo.build/jt/info";
import { navisworksSpec } from "@rodeo.build/navisworks/info";
import { rvmSpec } from "@rodeo.build/rvm/info";
import { u3dSpec } from "@rodeo.build/u3d/info";
import { allplanSpec } from "@rodeo.build/allplan/info";
import { teklaSpec } from "@rodeo.build/tekla/info";

/** Every packaged format's spec, by a key of its own (a package with several formats, as @rodeo.build/mcad, lists each). */
export const PACKAGE_SPECS: Readonly<Record<string, FormatSpec>> = {
  "3ds": threedsSpec,
  "3dtiles": tiles3dSpec,
  "3mf": threemfSpec,
  ac3d: ac3dSpec,
  acis: satSpec,
  alembic: alembicSpec,
  archicad: archicadSpec,
  alibre: alibreSpec,
  allplan: allplanSpec,
  amf: amfSpec,
  scad: scadSpec,
  bcf: bcfSpec,
  blend: blendSpec,
  brep: brepSpec,
  c4d: c4dSpec,
  citygml: citygmlSpec,
  cityjson: cityjsonSpec,
  catpart: catpartSpec,
  collada: colladaSpec,
  dgn: dgnSpec,
  directx: directxSpec,
  dwf: dwfSpec,
  dwg: dwgSpec,
  dxf: dxfSpec,
  e57: e57Spec,
  ptx: ptxSpec,
  pts: ptsSpec,
  xyz: xyzSpec,
  edrawings: edrawingsSpec,
  emf: emfSpec,
  eps: epsSpec,
  f3d: f3dSpec,
  fcstd: fcstdSpec,
  fbx: fbxSpec,
  gbxml: gbxmlSpec,
  gdtf: gdtfSpec,
  mvr: mvrSpec,
  geojson: geojsonSpec,
  gh: ghSpec,
  gltf: gltfSpec,
  houdini: houdiniSpec,
  hpgl: hpglSpec,
  iges: igesSpec,
  i3s: i3sSpec,
  ifc: ifcSpec,
  ipt: iptSpec,
  ironcad: ironcadSpec,
  jt: jtSpec,
  kml: kmlSpec,
  landxml: landxmlSpec,
  las: lasSpec,
  lwo: lwoSpec,
  max: maxSpec,
  maya: mayaSpec,
  ms3d: ms3dSpec,
  navisworks: navisworksSpec,
  obj: objSpec,
  off: offSpec,
  par: parSpec,
  pdf: pdfSpec,
  plan: planSpec,
  plasticity: plasticitySpec,
  x_t: xtSpec,
  ply: plySpec,
  prt: prtSpec,
  pvz: pvzSpec,
  rhino: rhinoSpec,
  rvm: rvmSpec,
  rvt: rvtSpec,
  step: stepSpec,
  sh3d: sh3dSpec,
  shapefile: shapefileSpec,
  shapr: shaprSpec,
  skp: skpSpec,
  sldprt: sldprtSpec,
  stl: stlSpec,
  svg: svgSpec,
  tekla: teklaSpec,
  u3d: u3dSpec,
  usd: usdSpec,
  vox: voxSpec,
  vrml: vrmlSpec,
  vwplugin: vwpluginSpec,
  vwx: vwxSpec,
  wmf: wmfSpec,
};

/**
 * The converter's format (its row in formats.ts) of a packaged format these bytes are, by their first bytes, or null.
 * A package's format the converter doesn't read (BCF, Grasshopper, a Vectorworks plug-in, EPS) is passed over, and one
 * it reads under another row (SolidWorks and the other CAD parts are its "cad") takes that row's id.
 */
export function sniffPackaged(bytes: Uint8Array): string | null {
  for (const spec of Object.values(PACKAGE_SPECS)) {
    const row = FORMATS.find((f) => f.id === spec.id && f.readExtensions.length > 0) ?? FORMATS.find((f) => f.readExtensions.some((e) => spec.extensions.includes(e)));
    if (row && spec.detect(bytes)) return row.id;
  }
  return null;
}
