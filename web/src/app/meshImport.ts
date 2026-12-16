// File > Import OBJ…, glTF…, 3DS…, STL…, IFC…, USD…, Rhino 3DM…, FBX…, Collada (SketchUp)…,
// Blender…, PLY…, 3MF…, SketchUp…, STEP…, IGES… and CAD Parts… (SolidWorks, Inventor, FreeCAD, Fusion 360, NX
// and Creo): a 3D model's parts as meshes on the active layer, in the
// active class, grouped, selected and zoomed to, as one undo step.
// OBJ, 3DS, STL and PLY files say nothing reliable of their units or which way is up, so the user
// says (metres, with y up for OBJ and z up for 3DS and PLY, as most are and as File > Export writes
// them; millimetres and z up for STL, as 3D printing has it); a glTF file is metres and y up by
// definition, and IFC, Rhino, FBX, Collada, Blender, 3MF, STEP and IGES files say their units and up axis.
// A SketchUp file is inches and z up whatever units its model shows. A USD file says its units per
// metre and up axis, and Vectorworks' Import USD Options can re-scale it, redefine its up axis and offset it.
// Coordinates are kept, so a model exported from here comes back where it was. An STL or USD model
// can come in as a symbol, as Vectorworks' Import as symbol does: its definition holds the meshes, an
// instance at the origin shows them where they were. A Rhino file's blocks, a Collada file's instanced
// nodes and an FBX file's models that share geometry come in as symbols, as a SketchUp file's components
// do: each definition made once and placed by each instance, keeping its name. A part with a colour
// keeps it exactly as its fill (added to the drawing's colours where it hasn't it), and a see-through
// one keeps its opacity. Parts are grouped by what holds them in the
// file (an IFC building storey, the prims under a USD file's default prim, a Rhino layer, a Collada
// scene node, a Blender collection, a SketchUp model's top-level groups and components), each group
// named after it. A SketchUp tag is a class of the same name, as a DXF layer is: an existing one is
// reused, otherwise one is made. A Rhino file's curves, text and points come in as 2D objects in plan,
// in their layer's group, pen coloured as in Rhino. A STEP or IGES file's assembly comes in as groups,
// each named after its node, with a mesh for each colour its shape's faces have. The reading is in
// import/; the readers of the newer formats (and Rhino's and OpenCascade's WebAssembly) load only when
// such a file is imported. A CAD part's file is converted to STEP first (@rodeo.build/mcad), then read as a
// STEP file is. New meshes copy their settings from one in the drawing, as Convert to Mesh
// does, or from the built-in one in a drawing that has none.

import { lineStyles } from "./lineStyles.ts";
import { placeMeshLights } from "./meshLights.ts";
import { shapeAttrs } from "../import/shapeAttrs.ts";
import type { Attributes, ImageTextureSpec, MeshNode, NewShape } from "@rodeo.build/vwx";
import { parseAnyIfc, type IfcExtras } from "@rodeo.build/ifc/read";
import { ifcReader, releaseIfc } from "./ifcLoader.ts";
import { IFC_WHOLE_SET, ifcIdentityProperties, ifcWholeProperties } from "@rodeo.build/ifc/ifcIdentity";
import { propertyRecords } from "./buildingWrite.ts";
import type { Property, PropertySets } from "@rodeo.build/vwx/building";
import { countOf, nearOrigin, shapeOnLayer, type MeshFile, type MeshTree, type MeshTreeGroup, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { jsonModelFormat, xmlModelFormat } from "../import/mesh.ts";
import { decodeText as objText, treeFaces, treeLines, type MeshPart, type MeshTexture, type MeshView, facesOf, uvsOfPart } from "@rodeo.build/format";
import { occtLib, releaseOcct } from "./occtLib.ts";
import { releaseRhino, rhinoLib } from "./rhino3dm.ts";
import type { Read3dmStep } from "@rodeo.build/rhino/read";
import type { UsdFile } from "@rodeo.build/usd";
import { attempt, setEditGroup, zoomToSelection } from "./commands.ts";
import { appContext, fileIn } from "./ext.ts";
import { h, nextPaint } from "./dom.ts";
import { learnedSpeed, learnSpeed, openMs, placeMs, readSpeed, SPEED } from "./importPace.ts";
import { showLoading, type Loading } from "./loading.ts";
import { showDialog } from "./menubar.ts";
import { reportFailure, note } from "./reports.ts";
import { previewPngs } from "./resourcePreview.ts";
import type { Scene } from "./scene.ts";
import { store } from "./state.ts";
import { mmPerPt } from "./textMenu.ts";
import { errorMessage, toast } from "./toast.ts";
import { formatLength, parseLength } from "@rodeo.build/vwx/units";
import type { View } from "./view.ts";
import { lazWasm } from "./lazLoader.ts";
import { withWasm } from "./formatWasm.ts";
import { warmFormat } from "./formatWarm.ts";
import { classRefsOf } from "./classRefs.ts";

/** A layer's paper scale (1 for 1:1), from the size a point takes on it. */
const layerScale = (layerId: string): number => mmPerPt(layerId) / (25.4 / 72);

/** The 3D formats File > Import reads. */
export type MeshImportFormat = "obj" | "gltf" | "3ds" | "stl" | "ifc" | "usd" | "3dm" | "fbx" | "dae" | "blend" | "ply" | "3mf" | "nwd" | "maya" | "jt" | "max" | "tekla" | "u3d" | "sh3d" | "lwo" | "houdini" | "rvm" | "c4d" | "abc" | "off" | "ac" | "x" | "ms3d" | "vox" | "3dtiles" | "i3s" | "skp" | "ndw" | "step" | "iges" | "brep" | "sat" | "native" | "wrl" | "amf" | "landxml" | "citygml" | "cityjson" | "gbxml" | "las" | "e57" | "gdtf";
type Format = MeshImportFormat;
/** Most meshes an import names after the file's objects: past it they stay unnamed, as each name takes one of the drawing's 65,535. */
const MAX_NAMED = 2000;
/** a mesh's object type */
const MESH_TYPE = 40;
/** faces and 2D objects from which placing a model shows the loading card, its bar running for as long as placing should take */
const BIG_PLACE = 100_000;
/** how long a reader's steps run between the frames that let the card show how far it has got (ms) */
const STEP_MS = 120;
/** how far along the bar opening a Rhino file in rhino3dm, before any object is read, takes it, and reading its objects */
const OPENED_AT = 0.1;
const READ_AT = 0.35;
/** how far along the bar meshing the breps a Rhino file keeps no render mesh for takes it, after reading its objects */
const MESHED_AT = 0.6;
/**
 * the share of a Rhino file's objects read before the card says how long is left. The faces still to
 * come are reckoned from those read so far, and a file's meshes often come before its curves (one of
 * 653,268 faces and 141,854 objects had read most of its faces in its first 11% of objects), so the
 * objects to come are taken to hold faces at the rate so far times the share read (see facesIn).
 */
const SAY_LEFT_FROM = 0.5;

/**
 * The faces a file holds, reckoned from `faces` in the `share` of its objects read: the objects still
 * to come taken to hold faces at the rate so far, times the share read. Half read, that is 1.5 times
 * the faces read (an even spread would have 2, all faces first 1); nine tenths read, 1.1 times.
 */
function facesIn(faces: number, share: number): number {
  return share >= 1 ? faces : faces * (2 - share);
}
/** the formats whose units and up axis the user gives before the file is read */
type Asks = "obj" | "3ds" | "stl" | "ply" | "abc" | "off" | "ac" | "x" | "ms3d" | "vox";
const ASKS: ReadonlySet<Format> = new Set<Format>(["obj", "3ds", "stl", "ply", "abc", "off", "ac", "x", "ms3d", "vox"]);
/** the formats that may take a while to read (a WebAssembly reader to load, or big files), which show a progress note */
const SLOW: ReadonlySet<Format> = new Set<Format>(["ifc", "3dm", "fbx", "dae", "blend", "3mf", "nwd", "maya", "jt", "max", "tekla", "u3d", "sh3d", "c4d", "rvm", "abc", "3dtiles", "i3s", "skp", "step", "iges", "brep", "sat", "native", "landxml", "citygml", "cityjson", "gbxml", "las", "e57", "gdtf"]);

const FORMAT_NAME: Record<Format, string> = {
  obj: "OBJ",
  gltf: "glTF",
  "3ds": "3DS",
  stl: "STL",
  ifc: "IFC",
  usd: "USD",
  "3dm": "Rhino 3DM",
  fbx: "FBX",
  dae: "Collada",
  blend: "Blender",
  ply: "PLY",
  "3mf": "3MF",
  nwd: "Navisworks",
  maya: "Maya",
  jt: "JT",
  max: "3ds Max",
  tekla: "Tekla",
  u3d: "3D PDF or U3D",
  sh3d: "Sweet Home 3D",
  lwo: "LightWave",
  houdini: "Houdini",
  rvm: "AVEVA RVM",
  c4d: "Cinema 4D",
  abc: "Alembic",
  off: "OFF",
  ac: "AC3D",
  x: "DirectX",
  ms3d: "MilkShape 3D",
  vox: "MagicaVoxel",
  "3dtiles": "3D Tiles",
  i3s: "Scene Layer Package",
  skp: "SketchUp",
  ndw: "Allplan",
  step: "STEP",
  brep: "OpenCascade BREP",
  iges: "IGES",
  sat: "ACIS",
  native: "CAD",
  wrl: "VRML or X3D",
  amf: "AMF",
  landxml: "LandXML",
  citygml: "CityGML",
  cityjson: "CityJSON",
  gbxml: "gbXML",
  las: "LAS",
  e57: "E57",
  gdtf: "GDTF",
};
/** "a glTF", "an OBJ": the article each name takes as it is said */
const A_FORMAT: Record<Format, string> = {
  obj: "an OBJ",
  gltf: "a glTF",
  "3ds": "a 3DS",
  stl: "an STL",
  ifc: "an IFC",
  usd: "a USD",
  "3dm": "a Rhino",
  fbx: "an FBX",
  dae: "a Collada",
  blend: "a Blender",
  ply: "a PLY",
  "3mf": "a 3MF",
  nwd: "a Navisworks",
  maya: "a Maya",
  jt: "a JT",
  max: "a 3ds Max",
  tekla: "a Tekla",
  u3d: "a 3D PDF or U3D",
  sh3d: "a Sweet Home 3D",
  lwo: "a LightWave",
  houdini: "a Houdini",
  rvm: "an AVEVA RVM",
  c4d: "a Cinema 4D",
  abc: "an Alembic",
  off: "an OFF",
  ac: "an AC3D",
  x: "a DirectX",
  ms3d: "a MilkShape 3D",
  vox: "a MagicaVoxel",
  "3dtiles": "a 3D Tiles",
  i3s: "a Scene Layer Package",
  skp: "a SketchUp",
  ndw: "an Allplan",
  step: "a STEP",
  brep: "an OpenCascade BREP",
  iges: "an IGES",
  sat: "an ACIS",
  native: "a CAD",
  wrl: "a VRML or X3D",
  amf: "an AMF",
  landxml: "a LandXML",
  citygml: "a CityGML",
  cityjson: "a CityJSON",
  gbxml: "a gbXML",
  las: "a LAS",
  e57: "an E57",
  gdtf: "a GDTF",
};
const ACCEPT: Record<Format, string> = {
  obj: ".obj,.mtl,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tga,.zip",
  gltf: ".glb,.gltf,.bin,.png,.jpg,.jpeg,.gif,.webp,.bmp,model/gltf-binary,model/gltf+json",
  "3ds": ".3ds,.png,.jpg,.jpeg,.gif,.bmp,.tga,.zip",
  stl: ".stl,model/stl",
  ifc: ".ifc,.ifczip,.ifcxml,.ifcjson,.json",
  usd: ".usd,.usda,.usdc,.usdz,model/vnd.usdz+zip",
  "3dm": ".3dm",
  fbx: ".fbx",
  dae: ".dae,.kmz,.zae,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tga,model/vnd.collada+xml,application/vnd.google-earth.kmz",
  blend: ".blend",
  ply: ".ply,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tga",
  "3mf": ".3mf,model/3mf",
  nwd: ".nwd,.nwc,.nwf",
  maya: ".ma,.mb",
  jt: ".jt",
  max: ".max",
  tekla: ".db1",
  u3d: ".u3d,.pdf,model/u3d,application/pdf",
  sh3d: ".sh3d,.sh3f,.sh3t,.sh3p",
  lwo: ".lwo,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tga",
  houdini: ".geo,.bgeo,.gz",
  rvm: ".rvm,.att",
  c4d: ".c4d",
  abc: ".abc",
  off: ".off",
  ac: ".ac,.acc,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tga",
  x: ".x,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tga",
  ms3d: ".ms3d,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tga",
  vox: ".vox",
  "3dtiles": ".b3dm,.i3dm,.pnts,.cmpt,.json,.zip,.glb,.bin,.png,.jpg,.jpeg,.webp,.ktx2",
  i3s: ".slpk",
  skp: ".skp",
  ndw: ".ndw,.cfg",
  step: ".stp,.step,model/step",
  brep: ".brep,.brp",
  iges: ".igs,.iges,model/iges",
  sat: ".sat,.sab",
  native: ".sldprt,.ipt,.fcstd,.f3d,.prt,.par,.psm,.catpart,.ics,.ad_prt,.ad_smp,.eprt,.pvz",
  wrl: ".wrl,.wrz,.x3d,.x3dv,.x3dz,.x3db,.png,.jpg,.jpeg,.gif,.tga,model/vrml,model/x3d+xml",
  amf: ".amf",
  // LandXML and CityGML files are most often plain .xml, told apart by their root element
  landxml: ".xml,.landxml",
  citygml: ".gml,.xml,.citygml",
  cityjson: ".city.json,.cityjson,.city.jsonl,.json,.jsonl",
  gbxml: ".xml,.gbxml",
  las: ".las,.laz",
  e57: ".e57",
  gdtf: ".gdtf",
};
/** each format's file names */
const EXTENSIONS: readonly [Format, RegExp][] = [
  ["obj", /\.obj$/i],
  ["gltf", /\.(glb|gltf)$/i],
  ["3ds", /\.3ds$/i],
  ["stl", /\.stl$/i],
  // an IFC-ZIP is read from its one .ifc; an IFC-XML is refused by name
  ["ifc", /\.ifc(zip|xml|json)?$/i],
  ["usd", /\.usd[acz]?$/i],
  ["3dm", /\.3dm$/i],
  ["fbx", /\.fbx$/i],
  ["dae", /\.(dae|kmz|zae)$/i],
  // Blender's numbered backups (.blend1, .blend2) are .blend files too
  ["blend", /\.blend\d*$/i],
  ["ply", /\.ply$/i],
  ["3mf", /\.3mf$/i],
  ["nwd", /\.(nwd|nwc|nwf)$/i],
  ["maya", /\.(ma|mb)$/i],
  ["jt", /\.jt$/i],
  ["max", /\.max$/i],
  ["tekla", /\.db1$/i],
  ["u3d", /\.u3d$/i],
  ["sh3d", /\.sh3[dftp]$/i],
  ["lwo", /\.lwo$/i],
  ["houdini", /\.(geo|bgeo)(\.gz)?$/i],
  ["rvm", /\.rvm$/i],
  ["c4d", /\.c4d$/i],
  ["abc", /\.abc$/i],
  ["off", /\.off$/i],
  ["ac", /\.acc?$/i],
  ["x", /\.x$/i],
  ["ms3d", /\.ms3d$/i],
  ["vox", /\.vox$/i],
  ["3dtiles", /\.(b3dm|i3dm|pnts|cmpt)$/i],
  ["i3s", /\.slpk$/i],
  // a lighting fixture's description: its 3D look is read, in the place each part hangs
  ["gdtf", /\.gdtf$/i],
  ["skp", /\.skp$/i],
  ["ndw", /\.ndw$/i],
  ["step", /\.(stp|step|stpz)$/i],
  ["brep", /\.(brep|brp)$/i],
  ["iges", /\.(igs|iges)$/i],
  ["sat", /\.(sat|sab)$/i],
  // a .prt is NX or Creo; cadmpeg tells them apart when it reads the file. Assemblies (.asm, .catproduct, .ad_asm,
  // .easm) are left out: no public one has been read (an Alibre assembly is refused), so they keep the assembly message
  ["native", /\.(sldprt|ipt|fcstd|f3d|prt|par|psm|catpart|ics|ad_prt|ad_smp|eprt|pvz)$/i],
  // an X3D binary file is refused by the reader, saying so
  ["wrl", /\.(wrl|wrz|x3d|x3dv|x3dz|x3db)$/i],
  ["amf", /\.amf$/i],
  ["landxml", /\.landxml$/i],
  ["citygml", /\.(gml|citygml)$/i],
  // a CityJSON file named plain .json is known by its "type" (app.ts drop, read.ts sniff)
  ["cityjson", /\.(city\.json|city\.jsonl|cityjson)$/i],
  ["gbxml", /\.gbxml$/i],
  ["las", /\.(las|laz)$/i],
  ["e57", /\.e57$/i],
];

/** "; moved to the origin from 366,970 m, 5,807,975 m" for a map's model moved near the origin (nearOrigin), else "". */
function movedFrom(model: MeshFile): string {
  if (!model.moved) return "";
  const m = (v: number): string => `${Math.round(v).toLocaleString("en")} m`;
  return `; its middle moved to the origin from x ${m(model.moved[0])}, y ${m(model.moved[1])}`;
}


/** OBJ units the dialog offers, in millimetres each. */
const UNITS: readonly { label: string; mm: number }[] = [
  { label: "Millimetres", mm: 1 },
  { label: "Centimetres", mm: 10 },
  { label: "Metres", mm: 1000 },
  { label: "Inches", mm: 25.4 },
  { label: "Feet", mm: 304.8 },
];
const MILLIMETRES = 0;
const METRES = 2;

/** the settings last used for the formats that ask */
const last: Record<Asks, { unit: number; yUp: boolean; symbol: boolean }> = {
  obj: { unit: METRES, yUp: true, symbol: false },
  "3ds": { unit: METRES, yUp: false, symbol: false },
  stl: { unit: MILLIMETRES, yUp: false, symbol: false },
  ply: { unit: METRES, yUp: false, symbol: false },
  abc: { unit: METRES, yUp: true, symbol: false },
  off: { unit: METRES, yUp: true, symbol: false },
  ac: { unit: METRES, yUp: true, symbol: false },
  x: { unit: METRES, yUp: true, symbol: false },
  ms3d: { unit: METRES, yUp: true, symbol: false },
  vox: { unit: METRES, yUp: false, symbol: false },
};

export { jsonModelFormat, xmlModelFormat };

/** The format a file's name says it is in, or null. */
export function meshFormat(name: string): Format | null {
  return EXTENSIONS.find(([, test]) => test.test(name))?.[0] ?? null;
}

/** Apps whose own files are closed or not read here, and what to export from each instead. (Revit's and Archicad's are read: revitFile.ts, plnImport.ts.) */
const ELSEWHERE: readonly [RegExp, string][] = [
  [/\.(sldasm|iam|asm|catproduct|ad_asm|easm)$/i, "Assemblies point at their part files, which don't come in with them. Open the parts, or export the assembly as STEP from its app, then import that"],
];

/** What to export instead, for a file from an app whose own format isn't read here (3ds Max…), or null. */
export function exportAdvice(name: string): string | null {
  return ELSEWHERE.find(([test]) => test.test(name))?.[1] ?? null;
}

/** True when there is a drawing, an active layer and a mesh to copy settings from; otherwise says why. */
function ready(format: Format): boolean {
  const s = store.session;
  if (!s) {
    toast(`Open a drawing before importing ${FORMAT_NAME[format]}.`, "info");
    return false;
  }
  if (store.activeLayerId === null) {
    toast(`Choose a layer to import the ${FORMAT_NAME[format]} model into.`, "info");
    return false;
  }
  if (!s.canAddMeshes()) {
    toast(`This drawing has no mesh to copy settings from yet, so ${A_FORMAT[format]} model can't be imported into it.`, "info");
    return false;
  }
  return true;
}

/**
 * File > Import OBJ…, glTF…, 3DS…, STL…, IFC…, USD…, Rhino 3DM…, FBX…, Collada…, Blender…, PLY…, 3MF…, SketchUp…, STEP…
 * or IGES…: asks for the file and imports it; `imported` is told the file once it is read in.
 */
export function importMeshFile(format: Format, scene: Scene, view: View, imported?: (file: File) => void): void {
  if (!ready(format)) return;
  // cityjson.wasm warmed while the user chooses (formatWarm.ts), so its first read pays no compiling
  if (format === "cityjson") void warmFormat("cityjson");
  // skp.wasm warmed while the user chooses: its location read (skpGeo.ts) and the writer, so the first import pays no compiling
  if (format === "skp") void warmFormat("skp");
  // an OBJ is picked with its .mtl libraries and pictures, or as a zip of them; a 3DS or PLY with its pictures; a .gltf with its .bin and pictures; a VRML or X3D file with its Inlines and pictures
  const withOthers = format === "obj" || format === "3ds" || format === "ply" || format === "gltf" || format === "wrl" || format === "ndw";
  const input = h("input", { attrs: { type: "file", accept: ACCEPT[format], ...(withOthers ? { multiple: "" } : {}) }, hidden: true });
  document.body.append(input);
  input.addEventListener("change", () => {
    const all = [...(input.files ?? [])];
    const file =
      (format === "obj" && all.find((f) => /\.(obj|zip)$/i.test(f.name))) ||
      (format === "3ds" && all.find((f) => /\.(3ds|zip)$/i.test(f.name))) ||
      (format === "ply" && all.find((f) => /\.ply$/i.test(f.name))) ||
      (format === "gltf" && all.find((f) => /\.(gltf|glb)$/i.test(f.name))) ||
      (format === "wrl" && all.find((f) => /\.(wrl|wrz|x3d|x3dv|x3dz|x3db)$/i.test(f.name))) ||
      (format === "ndw" && all.find((f) => /\.ndw$/i.test(f.name))) ||
      all[0];
    input.remove();
    if (file) void importMesh(file, scene, view, undefined, { siblings: all.filter((f) => f !== file), format }).then(() => imported?.(file));
  });
  input.addEventListener("cancel", () => input.remove());
  input.click();
}

/** What came with a model's file: the other files picked or dropped with it (an OBJ's .mtl and pictures), and its format when its name doesn't say (an OBJ zip). */
export interface MeshAlso {
  readonly siblings?: readonly File[];
  readonly format?: Format;
}

/** An OBJ, 3DS, STL, PLY or USD file's units, millimetres each, and which way is up; an STL or USD model as a symbol, a USD model moved by `offset` (mm, x, y and z in the drawing). */
export interface MeshUnits {
  readonly mm: number;
  readonly yUp: boolean;
  readonly symbol?: boolean;
  readonly offset?: readonly [number, number, number];
}

/**
 * The loading card a model's import shows: from the start while a slow format is read, else from when
 * a big model is placed; one card throughout, its bar and time left running across both (importPace.ts).
 */
interface ImportCard {
  /** the card, once one shows */
  card: Loading | null;
  /** when the import started */
  readonly start: number;
  /** how much slower than importPace's reckoning reading the file showed this machine to be; null when reading couldn't say */
  readSpeed: number | null;
}

/** how much slower than importPace's reckoning this machine is: as its last big placings showed, else as reading this file did */
function speedOf(c: ImportCard): number {
  return learnedSpeed() ?? c.readSpeed ?? SPEED;
}

/**
 * A reader's steps run to its result, the page let draw every STEP_MS so `watch` can show how far it
 * has got. The first step runs after a frame, so a card set just before shows first. `answer` gives the
 * reader what a step asks for (Rhino's reader, a mesher), passed to the next step.
 */
async function stepThrough<S, R, N = undefined>(steps: Generator<S, R, N | undefined>, watch?: (step: S) => void, answer?: (step: S) => Promise<N | undefined> | undefined): Promise<R> {
  try {
    await nextPaint();
    let drawn = performance.now();
    let reply: N | undefined;
    for (;;) {
      const step = steps.next(reply);
      if (step.done) return step.value;
      watch?.(step.value);
      reply = await answer?.(step.value);
      if (performance.now() - drawn >= STEP_MS) {
        await nextPaint();
        drawn = performance.now();
      }
    }
  } finally {
    // a step that threw (or a watch) leaves the reader to free what it holds
    steps.return(undefined as never);
  }
}

/**
 * What a Rhino file's reading shows on the card: the bar running to OPENED_AT while rhino3dm opens the
 * file, then on to READ_AT as its objects are read, saying how many of how many and, from SAY_LEFT_FROM
 * of them, the time left for the rest of the reading and for placing what the objects read so far say
 * the whole file holds. The bar goes by objects, not time: what the file holds is known only once read.
 */
function rhinoWatch(c: ImportCard, card: Loading, bytes: number): (step: Read3dmStep) => void {
  card.expect(openMs(bytes, speedOf(c)), OPENED_AT, null);
  let readFrom = 0;
  let meshFrom = 0;
  return (step) => {
    const now = performance.now();
    if (step.meshing) {
      // the breps saved without their render meshes, meshed one by one: the bar runs on to MESHED_AT
      const { done, of } = step.meshing;
      if (done === 0) {
        meshFrom = now;
        card.detail("Meshing the 3D solids");
      }
      const share = done / of;
      card.progress(Math.max(card.at(), READ_AT + (MESHED_AT - READ_AT) * share), share >= SAY_LEFT_FROM ? ((now - meshFrom) * (1 - share)) / share : null);
      return;
    }
    card.detail(`${step.objects.toLocaleString("en")} of ${step.of.toLocaleString("en")} objects`);
    if (step.objects === 0) {
      readFrom = now;
      card.progress(Math.max(card.at(), OPENED_AT), null);
      return;
    }
    const spent = now - readFrom;
    const share = step.objects / step.of;
    c.readSpeed = readSpeed(spent, step.faces, step.objects);
    const left = (spent * (1 - share)) / share + placeMs(facesIn(step.faces, share), step.of, speedOf(c));
    card.progress(Math.max(card.at(), OPENED_AT + (READ_AT - OPENED_AT) * share), share >= SAY_LEFT_FROM && c.readSpeed !== null ? left : null);
  };
}

/**
 * The card while a model of `faces` faces and `objects` other objects (meshes, lines, 2D objects) is
 * placed: shown for a big model or kept from its reading, saying how many faces, its bar and time left
 * running for as long as placing should take, as the page is still meanwhile. Resolves once the card
 * is drawn, with the time placing starts.
 */
async function placingCard(c: ImportCard, file: File, faces: number, objects: number): Promise<number> {
  const big = faces + objects >= BIG_PLACE;
  if (!c.card && !big) return performance.now();
  c.card ??= showLoading(`Placing ${file.name}…`);
  c.card.label(`Placing ${file.name}…`);
  if (big) {
    c.card.detail(countOf("face", faces));
    const ms = placeMs(faces, objects, speedOf(c));
    const spent = performance.now() - c.start;
    c.card.progress(Math.max(c.card.at(), spent / (spent + ms)), null);
    c.card.expect(ms);
  }
  await nextPaint();
  return performance.now();
}

/** Learns this machine's speed from a big placing that started at `from`. */
function placed(from: number, faces: number, objects: number): void {
  if (faces + objects >= BIG_PLACE) learnSpeed(performance.now() - from, faces, objects);
}

/** The file read as `format`, each reader of the newer formats loaded as it is first needed; a Rhino file's reading shows on `c`'s card. */
async function readModel(format: Format, name: string, bytes: Uint8Array, c?: ImportCard, siblings: readonly File[] = []): Promise<MeshFile> {
  const base = name.replace(/\.[^.]+$/, "");
  switch (format) {
    case "wrl": {
      // the Inlines, EXTERNPROTOs and pictures a VRML or X3D file names, picked or dropped beside it, by lower-case base name
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(wrl|wrz|x3d|x3dv|x3dz|png|jpe?g|gif|webp|bmp|tga)$/i.test(f.name)) files.set(f.name.toLowerCase(), new Uint8Array(await f.arrayBuffer()));
      return (await withWasm(import("@rodeo.build/vrml"), "vrml")).parseVrml(bytes, files, name);
    }
    case "amf":
      return (await withWasm(import("@rodeo.build/amf"), "amf")).parseAmf(bytes);
    // a survey's or a city's model, in its map's coordinates, moved near the origin (the toast says from where)
    case "landxml":
      return nearOrigin((await withWasm(import("@rodeo.build/landxml"), "landxml")).parseLandXml(new TextDecoder().decode(bytes)));
    case "citygml":
      return nearOrigin((await withWasm(import("@rodeo.build/citygml"), "citygml")).parseCityGml(new TextDecoder().decode(bytes)));
    case "cityjson":
      return nearOrigin((await withWasm(import("@rodeo.build/cityjson"), "cityjson")).parseCityJson(new TextDecoder().decode(bytes)));
    // an energy model's surfaces and openings; Revit writes it in UTF-16
    case "gbxml": {
      const { decodeGbXml, parseGbXml } = await withWasm(import("@rodeo.build/gbxml"), "gbxml");
      return nearOrigin(parseGbXml(decodeGbXml(bytes)));
    }
    // a scan's points, as 3D loci (at most 100,000, evenly through the file), a class per LAS classification
    case "las": {
      // a .laz (and a COPC file) is decoded first, with laz-perf (@rodeo.build/las), whose WebAssembly the editor locates
      const [{ readLasFile }, { cloudToMeshFile }] = await Promise.all([import("@rodeo.build/las"), import("@rodeo.build/vwx/pointcloud")]);
      return nearOrigin(cloudToMeshFile(await readLasFile(bytes, lazWasm())));
    }
    case "e57": {
      const [{ parseE57 }, { cloudToMeshFile }] = await Promise.all([withWasm(import("@rodeo.build/e57"), "e57"), import("@rodeo.build/vwx/pointcloud")]);
      return nearOrigin(cloudToMeshFile(parseE57(bytes)));
    }
    case "obj": {
      // a zip of the .obj with its .mtl and pictures, or the .obj with those picked or dropped beside it
      const { parseObj, parseObjZip } = await withWasm(import("@rodeo.build/obj"), "obj");
      if (/\.zip$/i.test(name)) return parseObjZip(bytes);
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(mtl|png|jpe?g|gif|webp|bmp|tga)$/i.test(f.name)) files.set(f.name, new Uint8Array(await f.arrayBuffer()));
      return parseObj(objText(bytes), files, name.replace(/\.obj$/i, ""));
    }
    case "gltf": {
      // a .gltf's buffers (.bin) and pictures, picked or dropped beside it, by lower-case base name
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(bin|png|jpe?g|gif|webp|bmp)$/i.test(f.name)) files.set(f.name.toLowerCase(), new Uint8Array(await f.arrayBuffer()));
      return (await withWasm(import("@rodeo.build/gltf"), "gltf")).parseGltf(bytes, files);
    }
    case "3ds": {
      // a zip of the .3ds and its pictures, or the .3ds with the pictures its materials map picked or dropped beside it, as an OBJ's are
      const threeds = await withWasm(import("@rodeo.build/3ds"), "3ds");
      if (/\.zip$/i.test(name)) return threeds.parse3dsZip(bytes);
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(png|jpe?g|gif|bmp|tga)$/i.test(f.name)) files.set(f.name, new Uint8Array(await f.arrayBuffer()));
      return threeds.parse3ds(bytes, files);
    }
    case "stl":
      return (await withWasm(import("@rodeo.build/stl"), "stl")).parseStl(bytes, base);
    // the readers that are WebAssembly are let go of after each file: their memory grows to hold it, and stays that size while they live
    case "ifc": {
      const reader = await ifcReader();
      try {
        return await parseAnyIfc(bytes, reader);
      } finally {
        releaseIfc();
      }
    }
    case "usd":
      return (await withWasm(import("@rodeo.build/usd"), "usd")).parseUsd(bytes);
    case "3dm": {
      // rhino.wasm reads the chunks rhino3dm does not give (pages, properties, linetypes, mappings), beside rhino3dm
      const [{ read3dm }, rhino] = await Promise.all([import("@rodeo.build/rhino/read"), rhinoLib(), withWasm(import("@rodeo.build/rhino/wasm"), "rhino")]);
      let meshing = false;
      try {
        return await stepThrough(read3dm(bytes, rhino, name), c?.card ? rhinoWatch(c, c.card, bytes.length) : undefined, async (step) => {
          // OpenCascade only for a file with breps saved without their render meshes (a Rhino 9 file's)
          if (step.meshing?.done !== 0) return undefined;
          meshing = true;
          const [{ bodyMesher }, { RHINO_MESHING }, occt] = await Promise.all([import("@rodeo.build/brep"), import("@rodeo.build/rhino/rhinoBrep"), occtLib()]);
          return bodyMesher(occt, RHINO_MESHING);
        });
      } finally {
        releaseRhino();
        if (meshing) releaseOcct();
      }
    }
    case "fbx":
      return (await withWasm(import("@rodeo.build/fbx"), "fbx")).parseFbx(bytes);
    case "dae": {
      const { decodeCollada, parseColladaFiles, parseKmz, parseZae } = await withWasm(import("@rodeo.build/collada"), "collada");
      // a .zae is a Collada package (its manifest names the .dae); a file's own encoding (UTF-16 too) is kept
      if (/\.zae$/i.test(name)) return parseZae(bytes);
      if (/\.kmz$/i.test(name)) return parseKmz(bytes);
      // a plain .dae's pictures, picked or dropped beside it, found by their file's base name in any case
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(png|jpe?g|gif|webp|bmp|tga)$/i.test(f.name)) files.set(f.name.toLowerCase(), new Uint8Array(await f.arrayBuffer()));
      return parseColladaFiles(decodeCollada(bytes), files);
    }
    case "blend":
      return (await withWasm(import("@rodeo.build/blend"), "blend")).parseBlend(bytes);
    case "ply": {
      // the picture its texture coordinates map, picked or dropped beside it
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(png|jpe?g|gif|webp|bmp|tga)$/i.test(f.name)) files.set(f.name.toLowerCase(), new Uint8Array(await f.arrayBuffer()));
      return (await withWasm(import("@rodeo.build/ply"), "ply")).parsePly(bytes, base, files);
    }
    case "3mf":
      return (await withWasm(import("@rodeo.build/3mf"), "3mf")).parse3mf(bytes);
    case "nwd":
      return (await withWasm(import("@rodeo.build/navisworks"), "navisworks")).navisworksModel(bytes, name);
    case "maya":
      return (await withWasm(import("@rodeo.build/maya"), "maya")).parseMaya(bytes, name);
    case "jt":
      return (await withWasm(import("@rodeo.build/jt"), "jt")).parseJt(bytes);
    case "max":
      return (await withWasm(import("@rodeo.build/max"), "max")).readMax(bytes, name);
    case "tekla":
      return (await withWasm(import("@rodeo.build/tekla"), "tekla")).readTekla(bytes, name);
    case "sh3d":
      return (await withWasm(import("@rodeo.build/sh3d"), "sh3d")).readSh3d(bytes, name);
    case "c4d":
      return (await withWasm(import("@rodeo.build/c4d"), "c4d")).readC4d(bytes, name);
    case "abc":
      return (await withWasm(import("@rodeo.build/alembic"), "alembic")).readAbc(bytes, name);
    case "off":
      return (await withWasm(import("@rodeo.build/off"), "off")).readOff(bytes, name);
    case "vox":
      return (await withWasm(import("@rodeo.build/vox"), "vox")).readVox(bytes, name);
    case "ac":
    case "x":
    case "ms3d": {
      // the model's pictures, picked or dropped beside it, found by base name
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(png|jpe?g|gif|webp|bmp|tga)$/i.test(f.name)) files.set(f.name, new Uint8Array(await f.arrayBuffer()));
      if (format === "ac") return (await withWasm(import("@rodeo.build/ac3d"), "ac3d")).readAc3d(bytes, name, files);
      if (format === "x") return (await withWasm(import("@rodeo.build/directx"), "directx")).readDirectX(bytes, name, files);
      return (await withWasm(import("@rodeo.build/ms3d"), "ms3d")).readMs3d(bytes, name, files);
    }
    case "3dtiles": {
      // a zip of a tileset's folder, or a tileset.json or a tile with the files it names picked or dropped beside it
      // 3D Tiles' module reads the tiles' glTF too
      const tiles = await withWasm(import("@rodeo.build/3dtiles"), "3dtiles");
      if (/\.zip$/i.test(name)) return tiles.readTiles3dZip(bytes, name);
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(b3dm|i3dm|pnts|cmpt|glb|gltf|bin|json|png|jpe?g|webp|ktx2)$/i.test(f.name)) files.set(f.name, new Uint8Array(await f.arrayBuffer()));
      return tiles.readTiles3d(bytes, name, files);
    }
    // an Esri scene layer package: a projected layer far from 0 is moved to the origin, as a survey is
    case "i3s":
      return nearOrigin((await import("@rodeo.build/i3s")).readI3s(bytes, name));
    case "lwo": {
      // the object's pictures, picked or dropped beside it, found by base name
      const files = new Map<string, Uint8Array>();
      for (const f of siblings) if (/\.(png|jpe?g|gif|webp|bmp|tga)$/i.test(f.name)) files.set(f.name, new Uint8Array(await f.arrayBuffer()));
      return (await withWasm(import("@rodeo.build/lwo"), "lwo")).readLwo(bytes, name, files);
    }
    case "houdini":
      return (await withWasm(import("@rodeo.build/houdini"), "houdini")).readHoudiniGeo(bytes, name);
    case "rvm": {
      // the attribute file (.att) beside it, picked or dropped with it, found by its base name in any case
      const att = siblings.find((f) => /\.att$/i.test(f.name) && f.name.replace(/\.att$/i, "").toLowerCase() === base.toLowerCase());
      return (await withWasm(import("@rodeo.build/rvm"), "rvm")).readRvm(bytes, name, att ? new Uint8Array(await att.arrayBuffer()) : undefined);
    }
    case "u3d": {
      // a U3D file, or a PDF's 3D model (its U3D streams); PDFs opened or dropped stay 2D drawings
      const u3d = await withWasm(import("@rodeo.build/u3d"), "u3d");
      const pdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
      return pdf ? u3d.parsePdf3d(bytes, name) : u3d.parseU3d(bytes);
    }
    case "gdtf":
      return (await withWasm(import("@rodeo.build/gdtf"), "gdtf")).parseGdtf(bytes).mesh;
    case "ndw": {
      // the project folder's animation.cfg, picked or dropped with the drawing, names the body colours
      const cfg = siblings.find((f) => /^animation\.cfg$/i.test(f.name));
      const allplan = await withWasm(import("@rodeo.build/allplan"), "allplan");
      const colours = cfg ? allplan.readColourTable(new Uint8Array(await cfg.arrayBuffer())) : undefined;
      return allplan.parseAllplan(bytes, colours);
    }
    case "skp":
      // skp.wasm reads the file's location settings (skpGeo.ts) once started; the TypeScript did it before (30 ms on the 2017 theater)
      // skp.wasm reads the file's location settings (skpGeo.ts) once started; the TypeScript did it before (30 ms on the 2017 theater)
      // skp.wasm reads the file's location settings (skpGeo.ts) once started; the TypeScript did it before (30 ms on the 2017 theater)
      return (await withWasm(import("@rodeo.build/skp"), "skp")).parseSkp(bytes);
    case "step":
    case "iges":
    case "brep": {
      const { readStep, readIges, readBrep } = await import("@rodeo.build/step/read");
      // each batch of a big STEP file is read by a fresh instance: the last one's memory stays while it lives
      const load = () => {
        releaseOcct();
        return occtLib();
      };
      const progress = (text: string): void => c?.card?.detail(text);
      try {
        if (format === "brep") return await readBrep(bytes, load, { progress });
        return format === "step" ? await readStep(bytes, load, { progress }) : await readIges(bytes, load);
      } finally {
        releaseOcct();
      }
    }
    // an ACIS file on its own: each body meshed by OpenCascade, as the ACIS solids inside DWG files are
    case "sat": {
      const { parseSat } = await import("@rodeo.build/acis/satFile");
      try {
        return await parseSat(bytes, () => occtLib());
      } finally {
        releaseOcct();
      }
    }
    case "native": {
      const [{ readNative }, { convertInWorker, meshXtInWorker }] = await Promise.all([import("@rodeo.build/mcad/read"), import("./nativeImport.ts")]);
      const load = () => {
        releaseOcct();
        return occtLib();
      };
      try {
        return await readNative(bytes, name, convertInWorker, load, meshXtInWorker);
      } finally {
        releaseOcct();
      }
    }
  }
}

/**
 * The 2D objects added in one add, in order, their ids; one the drawing can't hold (a line of no
 * length) is left out, its id null. A refused add is split in halves, so a few such objects cost
 * a few more adds, not one per object.
 */
function addAll(
  s: NonNullable<typeof store.session>,
  layerId: string,
  shapes: readonly NewShape[],
  attrs: readonly (Partial<Attributes> | undefined)[],
  classes: readonly number[],
): (string | null)[] {
  if (shapes.length === 0) return [];
  try {
    return s.addObjects(layerId, shapes, classes, attrs);
  } catch {
    if (shapes.length === 1) return [null];
    const half = shapes.length >> 1;
    return [
      ...addAll(s, layerId, shapes.slice(0, half), attrs.slice(0, half), classes.slice(0, half)),
      ...addAll(s, layerId, shapes.slice(half), attrs.slice(half), classes.slice(half)),
    ];
  }
}

/** Names the group `base`, else `base 2`, `base 3`… when another object, layer or class has the name. */
function nameGroup(s: NonNullable<typeof store.session>, id: string, base: string): void {
  for (let n = 1; n < 1000; n++) {
    try {
      s.setObjectName(id, n === 1 ? base : `${base} ${n}`);
      return;
    } catch {
      // taken: the next number
    }
  }
}

/**
 * A 3D model file (any format meshFormat knows), chosen or dropped on the window: imported into the
 * active layer. `units`, when given, answers what an OBJ, 3DS, STL, PLY, Alembic, OFF, AC3D, DirectX, MilkShape 3D, MagicaVoxel or USD import would ask (the
 * Agents panel).
 */
export async function importMesh(file: File, scene: Scene, view: View, units?: MeshUnits, also: MeshAlso = {}): Promise<void> {
  const format = also.format ?? meshFormat(file.name);
  if (!format || !ready(format)) return;
  let asked: MeshUnits | null = null;
  if (ASKS.has(format)) {
    asked = units ?? (await askUnits(format as Asks));
    if (!asked) return;
  }
  // a WebAssembly reader's first load and a large model's geometry take a while; the card stays while it is placed
  const c: ImportCard = { card: SLOW.has(format) ? showLoading(`Reading ${file.name}…`) : null, start: performance.now(), readSpeed: null };
  try {
    await importRead(file, format, asked, c, scene, view, units, also.siblings ?? []);
  } finally {
    c.card?.();
  }
}

/** importMesh once the units are asked: the file read, then placed, with `c`'s card showing how far it has got. */
async function importRead(file: File, format: Format, given: MeshUnits | null, c: ImportCard, scene: Scene, view: View, units: MeshUnits | undefined, siblings: readonly File[]): Promise<void> {
  let asked = given;
  let model: MeshFile;
  try {
    await nextPaint();
    model = await readModel(format, file.name, new Uint8Array(await file.arrayBuffer()), c, siblings);
    // what a converter could not convert: kept with the error reports, not drawn
    for (const w of model.warnings ?? []) note(`${file.name}: ${w}`);
  } catch (err) {
    c.card?.();
    c.card = null;
    toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    fileIn(file, file.name, errorMessage(err));
    return;
  }
  if (format === "usd") {
    // a USD file says its units and up axis, so the options are asked once it has been read
    c.card?.();
    c.card = null;
    asked = units ?? (await askUsd(model as UsdFile));
    if (!asked) return;
  }
  const layerId = store.activeLayerId;
  if (!layerId) return;
  if (model.tree) {
    await importTree(file, format, model, model.tree, layerId, scene, view, c);
    return;
  }

  // what the user said, else what the file says, else glTF's metres and y up
  const settings: MeshUnits = asked ?? model.frame ?? { mm: 1000, yUp: true };
  const { mm, yUp } = settings;
  const [dx, dy, dz] = settings.offset ?? [0, 0, 0];
  // y up turns into z up: (x, y, z) to (x, −z, y)
  const turnUp = (d: readonly [number, number, number]): [number, number, number] => (yUp ? [d[0], -d[2], d[1]] : [d[0], d[1], d[2]]);
  const placeAt = (p: readonly [number, number, number]): [number, number, number] => {
    const t = turnUp(p);
    return [t[0] * mm + dx, t[1] * mm + dy, t[2] * mm + dz];
  };
  const parts = model.parts.map((p) =>
    facesOf(p).map((f) => {
      const out = new Array<number>(f.length);
      for (let i = 0; i < f.length; i += 3) {
        out[i] = f[i] * mm + dx;
        out[i + 1] = (yUp ? -f[i + 2] : f[i + 1]) * mm + dy;
        out[i + 2] = (yUp ? f[i + 1] : f[i + 2]) * mm + dz;
      }
      return out;
    }),
  );
  const shapes = model.shapes ?? [];
  // textured parts (a glTF's, an OBJ's, a 3MF's) come in through the tree, the path that makes the drawing's
  // textures: the parts as they now stand, in millimetres and z up, in groups as the file holds them. A model
  // brought in as a symbol stays on this path, its textures left out.
  if (!settings.symbol && model.textures?.length && model.parts.some((p) => p.texture !== undefined)) {
    const top: MeshTreeNode = { parts: [], groups: [], instances: [], shapes: shapes.length ? shapes : undefined };
    const held = new Map<string, MeshTreeGroup>();
    model.parts.forEach((p, i) => {
      const part = { ...p, faces: parts[i] };
      if (!p.group) {
        top.parts.push(part);
        return;
      }
      let g = held.get(p.group);
      if (!g) held.set(p.group, (g = { name: p.group, parts: [], groups: [], instances: [] }));
      g.parts.push(part);
    });
    top.groups.push(...held.values());
    const lights = model.lights?.map((l) => ({ ...l, at: placeAt(l.at), ...(l.direction ? { direction: turnUp(l.direction) } : {}) }));
    const inMm: MeshFile = { ...model, parts: [], shapes: undefined, frame: { mm: 1, yUp: false }, textures: model.textures.map((t) => ({ ...t, size: t.size * mm })), ...(lights ? { lights } : {}) };
    await importTree(file, format, inMm, { symbols: [], top }, layerId, scene, view, c);
    return;
  }
  const skipped = { ...model.skipped };
  let lightCount = 0;
  const faces = parts.reduce((n, p) => n + p.length, 0);
  if (faces === 0 && shapes.length === 0 && !model.lights?.length) {
    toast(`Nothing to import in ${file.name}${leftOutOf(skipped)}.`, "info");
    fileIn(file, file.name, `nothing to import${leftOutOf(skipped)}`);
    return;
  }
  const drawAttrs = Object.keys(store.drawAttrs).length > 0 ? store.drawAttrs : undefined;
  const tagged = model.parts.some((p) => p.tag);
  // each mesh named after the file's object, unless there are so many the names would crowd the drawing's
  const names = model.parts.length <= MAX_NAMED ? model.parts.map((p) => p.name) : undefined;
  // the parts and 2D objects by what holds them in the file (IFC storeys, USD prims, Rhino layers, SketchUp groups), in the file's order
  const groups = new Map<string, { parts: number[]; shapes: number[] }>();
  const groupOf = (k: string): { parts: number[]; shapes: number[] } => {
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { parts: [], shapes: [] }));
    return g;
  };
  model.parts.forEach((p, i) => {
    if (parts[i].length) groupOf(p.group ?? "").parts.push(i);
  });
  shapes.forEach((sh, i) => groupOf(sh.group ?? "").shapes.push(i));
  const base = file.name.replace(/\.[^.]+$/, "") || FORMAT_NAME[format];
  const symbol = settings.symbol ? symbolName(base, `${FORMAT_NAME[format]} model`) : null;
  let flat = 0;
  // a model opened as a drawing of its own keeps the file's cameras (a glTF's) as saved views
  const alone = !!store.session && drawingIsEmpty(store.session);
  // a big model takes a while to place, with the page still: the card says so rather than a frozen page
  const placing = await placingCard(c, file, faces, model.parts.length + shapes.length);
  const r = attempt(`Import ${FORMAT_NAME[format]}`, (s) =>
    s.batch(() => {
      const classOf = tagClasses(s);
      const classes = tagged ? model.parts.map((p) => classOf(p.tag)) : undefined;
      // the file's colours exactly, added to the drawing's colour table where it hasn't them
      const colorOf = exactColors(s, [...model.parts.map((p) => p.color), ...shapes.flatMap((sh) => [sh.color, sh.fill ?? undefined])]);
      // a 2D object's line type as one of the drawing's, its dashes in millimetres scaled to paper by the layer's scale
      const styleOf = lineStyles(s, 1, s.doc.layers().find((l) => l.id === layerId)?.scale ?? 1);
      const printedStyleOf = lineStyles(s, 1, 1);
      const attrs = model.parts.map(attrsMaker(colorOf));
      let made: { count: number; top: string };
      // the group holding the whole import is named after the file, which exports then carry
      const outer = (ids: string[]): string => {
        const id = s.groupObjects(ids);
        nameGroup(s, id, base);
        return id;
      };
      if (faces === 0 && shapes.length === 0) {
        // a file of lights alone: the lights are what comes in
        const ids = symbol ? [] : placeMeshLights(s, layerId, model.lights ?? [], placeAt, turnUp, classOf, skipped);
        if (!ids.length) throw new Error("none of its lights could be placed");
        lightCount = ids.length;
        return { count: 0, top: ids.length < 2 ? (ids[0] as string) : outer(ids) };
      }
      if (shapes.length === 0 && groups.size >= 2) {
        const sets = [...groups].map(([name, g]) => ({
          name,
          parts: g.parts.map((i) => parts[i]),
          attrs: g.parts.map((i) => attrs[i]),
          classes: classes && g.parts.map((i) => classes[i]),
          names: names && g.parts.map((i) => names[i]),
        }));
        const { id, count } = s.addMeshGroups(layerId, sets, store.activeClassIndex);
        nameGroup(s, id, base);
        made = { count, top: id };
      } else if (shapes.length === 0) {
        const ids = s.addMeshes(layerId, parts, classes ?? store.activeClassIndex, attrs, names);
        made = { count: ids.length, top: ids.length < 2 ? ids[0] : outer(ids) };
      } else {
        // meshes and linework together: every mesh in one add and every 2D object in another, since
        // each add rewrites the drawing (one add per object took minutes on a file of 139,000
        // curves); then each group's objects grouped and named
        const held = [...groups.values()];
        const partAt = held.flatMap((g) => g.parts);
        const meshIds = partAt.length
          ? s.addMeshes(layerId, partAt.map((i) => parts[i]), classes ? partAt.map((i) => classes[i]) : store.activeClassIndex, partAt.map((i) => attrs[i]), names && partAt.map((i) => names[i]))
          : [];
        const shapeAt = held.flatMap((g) => g.shapes);
        const shapeIds = addAll(
          s,
          layerId,
          shapeAt.map((i) => {
            return shapeOnLayer(shapes[i], layerScale(layerId));
          }),
          shapeAt.map((i) => shapeAttrs(drawAttrs, colorOf, shapes[i], styleOf, printedStyleOf)),
          // each 2D object on the class its tag names (an IFC grid's, an annotation's type), as the parts are
          shapeAt.map((i) => classOf(shapes[i].tag)),
        );
        // each group's objects, in the file's order
        const byGroup: { name: string; ids: string[] }[] = [];
        let count = 0;
        let atMesh = 0;
        let atShape = 0;
        for (const [name, g] of groups) {
          const ids = meshIds.slice(atMesh, (atMesh += g.parts.length));
          for (const id of shapeIds.slice(atShape, (atShape += g.shapes.length))) {
            if (id) {
              ids.push(id);
              flat++;
            } else skipped["2D object"] = (skipped["2D object"] ?? 0) + 1;
          }
          count += ids.length;
          if (ids.length) byGroup.push({ name, ids });
        }
        // the groups made and named in one change too: one each took most of a minute on a file of 31 layers
        const several = byGroup.filter((g) => g.ids.length >= 2);
        const grouped = s.groupEach(
          several.map((g) => g.ids),
          several.map((g) => (groups.size >= 2 ? g.name : undefined)),
        );
        const groupOfSet = new Map(several.map((g, i) => [g, grouped[i]]));
        const tops = byGroup.map((g) => groupOfSet.get(g) ?? g.ids[0]);
        if (tops.length === 0) throw new Error("none of its objects could be added");
        made = { count, top: tops.length < 2 ? tops[0] : outer(tops) };
      }
      // each part's property sets (an IFC element's) as records on the mesh it made, in the same change; the meshes are
      // added in the groups' order whether or not 2D objects come with them, so they pair with the parts in that order
      if (!symbol) carryProperties(s, layerId, made.top, [...groups.values()].flatMap((g) => g.parts.map((i) => model.parts[i])));
      // the file's lights (a model brought in as a symbol leaves them out: a symbol holds no lights)
      if (!symbol && model.lights?.length) lightCount = placeMeshLights(s, layerId, model.lights, placeAt, turnUp, classOf, skipped).length;
      // as a symbol: its insertion point at the origin, so the instance stands where the model was
      return symbol ? { count: made.count, top: s.createSymbol([made.top], symbol, { x: 0, y: 0 }) } : made;
    }),
  );
  if (r) placed(placing, faces, model.parts.length + shapes.length);
  if (!r) {
    fileIn(file, file.name, "it could not be added to the drawing");
    return;
  }
  setEditGroup(null, [r.value.top]);
  zoomToSelection(scene, view);
  let views = 0;
  if (alone && model.views?.named.length) {
    try {
      // a 3DS file's cameras are read as if in metres and z up, as its parts are not: they take the unit, up axis and offset its parts were given
      const named = format === "3ds" ? model.views.named.map((v) => placedView(v, mm / 1000, yUp, [dx, dy, dz])) : model.views.named;
      views = (await (await import("./rhinoLayouts.ts")).placeLayouts({ ...model, views: { ...model.views, named }, pages: [] })).views;
    } catch (err) {
      reportFailure("import", err, { step: "named views" });
    }
  }
  const meshCount = r.value.count - flat;
  const said: string[] = [];
  if (meshCount > 0) said.push(`${meshCount} ${meshCount === 1 ? "mesh" : "meshes"}, ${faces.toLocaleString("en")} ${faces === 1 ? "face" : "faces"}`);
  if (flat > 0) said.push(`${flat} 2D ${flat === 1 ? "object" : "objects"}`);
  if (lightCount) said.push(countOf("light", lightCount));
  if (views) said.push(countOf("named view", views));
  const as = symbol ? ` as the symbol ${symbol}` : "";
  toast(`Imported ${file.name}${as}: ${said.join(", ")}${leftOutOf(skipped)}${movedFrom(model)}.`, "info");
  fileIn(file, file.name);
}

/**
 * A model whose repeated parts are symbols (a SketchUp file's components, a Rhino file's blocks, a
 * Collada file's instanced nodes, an FBX file's shared geometry) into the active layer:
 * its symbols made and placed, all in one group named after the file, selected and zoomed to, as
 * one undo step. The tree is z up, in the units its frame says.
 */
async function importTree(file: File, format: Format, model: MeshFile, tree: MeshTree, layerId: string, scene: Scene, view: View, c: ImportCard): Promise<void> {
  const mm = model.frame?.mm ?? 1;
  const faces = treeFaces(tree);
  const loose = treeLines(tree);
  if (faces === 0 && loose.lines === 0 && loose.points === 0 && loose.shapes === 0 && !model.lights?.length) {
    toast(`Nothing to import in ${file.name}${leftOutOf(model.skipped)}.`, "info");
    fileIn(file, file.name, `nothing to import${leftOutOf(model.skipped)}`);
    return;
  }
  // a model opened as a drawing of its own (nothing drawn yet) keeps its objects apart, each picked on its
  // own as in the program it came from; into a drawing with things in it, it comes as one group
  const alone = !!store.session && drawingIsEmpty(store.session);
  // its 3D views (the panes' Perspective) framed the drawing while it was empty: the model is framed when it comes in
  if (alone) appContext()?.view3d()?.frameNextModel();
  // a SketchUp part is a tag's and material's faces, not an object of the file's, so its meshes stay unnamed
  const meshParts = treeNodes(tree).reduce((k, n) => k + n.parts.length, 0);
  const named = format !== "skp" && meshParts <= MAX_NAMED;
  const drawAttrs = Object.keys(store.drawAttrs).length > 0 ? store.drawAttrs : undefined;
  const base = file.name.replace(/\.[^.]+$/, "") || FORMAT_NAME[format];
  const specs = await textureSpecs(model.textures ?? [], mm);
  let textures = 0;
  let lights = 0;
  const lightSkips: Record<string, number> = {};
  // a big model takes a while to place, with the page still: the card says so rather than a frozen page
  const objects = meshParts + loose.lines + loose.points + loose.shapes;
  const placing = await placingCard(c, file, faces, objects);
  const r = attempt(`Import ${FORMAT_NAME[format]}`, (s) =>
    s.batch(() => {
      const classOf = tagClasses(s);
      const colorOf = exactColors(s, [...treeColors(tree), ...(model.tags ?? []).map((t) => t.color)]);
      const styleOf = lineStyles(s, 1, s.doc.layers().find((l) => l.id === layerId)?.scale ?? 1);
      const printedStyleOf = lineStyles(s, 1, 1);
      fileTags(s, model, classOf, colorOf);
      const attrsOf = attrsMaker(colorOf);
      const textureOf = textureMaker(s, model.textures ?? [], specs);
      // each container in millimetres, its tags as classes, its images as textures; a matrix's
      // offset scales, its axes don't
      const node = (n: MeshTreeNode): MeshNode => ({
        parts: n.parts.map((p) => ({ xyz: p.xyz.map((v) => v * mm), starts: p.starts })),
        attrs: n.parts.map(attrsOf),
        classes: n.parts.map((p) => classOf(p.tag)),
        ...(named ? { names: n.parts.map((p) => p.name) } : {}),
        textures: n.parts.map((p) => (p.texture === undefined ? undefined : textureOf(p.texture))),
        uvs: n.parts.map((p) => uvsOfPart(p)),
        // a line with a colour, weight or dashes of its own (a Rhino curve in 3D) takes them as a 2D object does
        lines: (n.lines ?? []).map((q) => ({
          points: q.points.map((v) => v * mm),
          closed: q.closed,
          classIndex: classOf(q.tag),
          ...(q.color || q.weight !== undefined || q.lineType || q.printedLineType ? { attrs: shapeAttrs(undefined, colorOf, q, styleOf, printedStyleOf) } : {}),
        })),
        loci: (n.points ?? []).map((q) => ({ at: q.at.map((v) => v * mm), classIndex: classOf(q.tag) })),
        // 2D objects are in millimetres already; a text sized in points, or a mark at paper size, takes the layer's scale
        shapes: (n.shapes ?? []).map((sh) => ({
          shape: shapeOnLayer(sh, layerScale(layerId)),
          attrs: shapeAttrs(drawAttrs, colorOf, sh, styleOf, printedStyleOf),
          ...(sh.tag ? { classIndex: classOf(sh.tag) } : {}),
        })),
        groups: n.groups.map((g) => ({ ...node(g), name: g.name, ...(g.tag ? { classIndex: classOf(g.tag) } : {}) })),
        instances: n.instances.map((i) => ({
          symbol: i.symbol,
          matrix: i.matrix.map((v, k) => (k >= 9 ? v * mm : v)),
          ...(i.name ? { name: i.name } : {}),
          ...(i.tag ? { classIndex: classOf(i.tag) } : {}),
        })),
      });
      // a file of lights alone (a Collada scene of lamps): the lights are what comes in
      if (objects === 0) {
        const ids = placeMeshLights(s, layerId, model.lights ?? [], (p) => [p[0] * mm, p[1] * mm, p[2] * mm], (d) => [d[0], d[1], d[2]], classOf, lightSkips);
        if (!ids.length) throw new Error("none of its lights could be placed");
        lights = ids.length;
        return { id: ids[0] as string, ids, meshes: 0, instances: 0, lines: 0, loci: 0, flat: 0, symbols: [] as number[] };
      }
      const made = s.addMeshModel(
        layerId,
        { symbols: tree.symbols.map((x) => ({ name: x.name, content: node(x.content) })), top: node(tree.top) },
        store.activeClassIndex,
        { loose: alone },
      );
      // the group holding the whole import is named after the file (a CAD part's, with its app), which exports then carry
      if (!alone || made.ids.length === 1) nameGroup(s, made.id, model.title ?? base);
      // a tag the file hides hides the class made for it (a class the drawing had keeps its own visibility)
      for (const tag of model.hiddenTags ?? []) {
        const c = classOf.made(tag);
        if (c !== undefined) s.setClassVisibility(c, "hidden");
      }
      // each part's property sets (an IFC or STEP part's) as records on its mesh: the meshes are placed depth first, a
      // node's parts before its groups', so they pair with the tree's parts in that order (symbols' meshes aside)
      carryProperties(s, layerId, [made.id, ...made.ids], treeParts(tree.top));
      textures = textureOf.made();
      if (model.lights?.length) lights = placeMeshLights(s, layerId, model.lights, (p) => [p[0] * mm, p[1] * mm, p[2] * mm], (d) => [d[0], d[1], d[2]], classOf, lightSkips).length;
      return made;
    }),
  );
  if (r) placed(placing, faces, objects);
  if (!r) {
    fileIn(file, file.name, "it could not be added to the drawing");
    return;
  }
  // a Rhino file opened as a drawing of its own is exported back over itself, its objects kept as Rhino has them
  // where the drawing doesn't change them; curves that couldn't come in never count as deleted
  if (format === "3dm" && alone && store.session) {
    const [{ keepRhinoSource }, { rhinoPrints }] = await Promise.all([import("./rhinoSource.ts"), import("@rodeo.build/rhino/rhinoTrip")]);
    keepRhinoSource(store.session, file, rhinoPrints(model, { shapesStay: loose.shapes > r.value.flat }));
  }
  // a file placed on the Earth (a SketchUp file's Add Location) gives the drawing opened from it its place and
  // north, as Document Settings > Georeferencing keeps them, unless the drawing has a place of its own
  if (model.place && alone) {
    const { documentGeoref, setDocumentGeoref } = await import("./georef.ts");
    if (!documentGeoref()) setDocumentGeoref({ system: "local", lat: model.place.latitude, lon: model.place.longitude, north: model.place.north });
  }
  // a Rhino file's layouts as sheet layers with their details, its named views as saved views (rhinoLayouts.ts);
  // the page objects aren't in the model, so the round trip leaves them as Rhino saved them
  let layouts: { sheets: number; details: number; views: number; skipped: number } | null = null;
  if (alone && (model.pages?.length || model.views?.named.length)) {
    try {
      layouts = await (await import("./rhinoLayouts.ts")).placeLayouts(model);
    } catch (err) {
      reportFailure("import", err, { step: "Rhino layouts" });
    }
  }
  // fitted in the window; a model opened on its own is left unselected, so a click picks one thing
  setEditGroup(null, r.value.ids);
  zoomToSelection(scene, view);
  if (alone) setEditGroup(null, []);
  const { meshes, instances, lines, loci, flat, symbols } = r.value;
  const said = meshes ? [`${meshes.toLocaleString("en")} ${meshes === 1 ? "mesh" : "meshes"}, ${faces.toLocaleString("en")} ${faces === 1 ? "face" : "faces"}`] : [];
  if (lines) said.push(countOf("3D polygon", lines));
  if (loci) said.push(countOf("3D locus", loci));
  if (flat) said.push(countOf("2D object", flat));
  if (symbols.length) said.push(`${countOf("symbol", symbols.length)} placed ${instances.toLocaleString("en")} ${instances === 1 ? "time" : "times"}`);
  if (textures) said.push(countOf("texture", textures));
  if (lights) said.push(countOf("light", lights));
  if (layouts?.sheets) said.push(`${countOf("layout", layouts.sheets)} with ${countOf("detail", layouts.details)}`);
  if (layouts?.views) said.push(countOf("named view", layouts.views));
  const unread = specs.filter((x) => !x).length;
  const skipped: Record<string, number> = { ...model.skipped, ...lightSkips };
  if (unread) skipped["texture image the browser couldn't open"] = unread;
  if (layouts?.skipped) skipped["layout detail"] = layouts.skipped;
  // one the drawing has no template for
  if (loose.shapes > flat) skipped["2D object"] = (skipped["2D object"] ?? 0) + loose.shapes - flat;
  toast(`Imported ${file.name}: ${said.join(", ")}${leftOutOf(skipped)}${movedFrom(model)}.`, "info");
  fileIn(file, file.name);
}

/** A part's property sets, where its reader gave them (an IFC element's, as `extras.ifc.psets`). */
function propertiesOf(p: MeshPart): PropertySets | undefined {
  // a STEP part's sets (its product's properties, validation properties and PMI) are shown as they are
  const stepSets = (p.extras as { step?: { sets?: PropertySets } } | undefined)?.step?.sets;
  if (stepSets) return { ...stepSets };
  // a reader's own property sets, shown as they are (an AVEVA group's .att attributes)
  const ownSets = (p.extras as { sets?: PropertySets } | undefined)?.sets;
  if (ownSets) return { ...ownSets };
  const ifc = (p.extras as { ifc?: Partial<IfcExtras> } | undefined)?.ifc;
  if (!ifc) return undefined;
  // first its identity, the GlobalId, class, name, description, ObjectType, PredefinedType and Tag (ifcIdentity.ts), which the
  // IFC writer takes back (packages/ifc/src/write.ts), so a model written out again names its elements as the file did and a BCF
  // issue's components can be found; a file's own set named "IFC" wins
  const own = ifc.psets ?? {};
  const sets: PropertySets = ifc.globalId && !("IFC" in own) ? { IFC: ifcIdentityProperties(ifc) } : {};
  // the whole the element is a part of when that whole has no body of its own (a roof's slabs, a stair's flights, a
  // curtain wall's panels), which the IFC writer writes back once as the whole with its parts under it
  if (ifc.whole && !(IFC_WHOLE_SET in own)) sets[IFC_WHOLE_SET] = ifcWholeProperties(ifc.whole);
  Object.assign(sets, own);
  // an IFC element's materials and classifications are relations, not property sets; they show the same way
  const named = (base: string): string => (base in sets ? `IFC ${base}` : base);
  // a few fixed fields, so every element's record has the same short form however many layers it has
  const material: Property[] = [];
  if (ifc.materialSet) material.push({ name: "Material set", kind: "text", value: ifc.materialSet });
  if (ifc.materials?.length) material.push({ name: "Materials", kind: "text", value: ifc.materials.join(", ") });
  if (ifc.layers?.length) {
    const mm = (v: number): string => `${+v.toFixed(1)} mm`;
    material.push({ name: "Layers", kind: "text", value: ifc.layers.map((l) => `${l.material} ${mm(l.thickness)}`).join("; ") });
    material.push({ name: "Thickness", kind: "length", value: ifc.layers.reduce((t, l) => t + l.thickness, 0) });
  }
  if (material.length) sets[named("Material")] = material;
  if (ifc.classifications?.length) {
    const seen = new Map<string, number>();
    sets[named("Classification")] = ifc.classifications.map((c) => {
      const base = c.system || "Classification";
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return { name: n > 1 ? `${base} ${n}` : base, kind: "text", value: c.name ? `${c.code} ${c.name}` : c.code };
    });
  }
  return Object.keys(sets).length ? sets : undefined;
}

/**
 * The property sets of `placed` (the parts with faces, in the order their meshes were made) as records on
 * those meshes, the ones in the group `top` holds, in document order. Nothing is attached when the meshes
 * can't be paired with the parts one to one.
 */
function carryProperties(s: NonNullable<typeof store.session>, layerId: string, top: string | readonly string[], placed: readonly MeshPart[]): void {
  const sets = placed.map(propertiesOf);
  if (!sets.some(Boolean)) return;
  const tops = new Set(typeof top === "string" ? [top] : top);
  const inTop = (id: string | null): boolean => {
    for (let at = id; at; at = s.doc.object(at)?.parentId ?? null) if (tops.has(at)) return true;
    return false;
  };
  const meshes = s.doc.objects(layerId).filter((o) => o.type === MESH_TYPE && (tops.has(o.id) || inTop(o.parentId)));
  if (meshes.length !== placed.length) return;
  const records = propertyRecords(s, sets.filter((x): x is PropertySets => !!x), false);
  meshes.forEach((m, i) => {
    const set = sets[i];
    if (set) records.carry(m.id, set);
  });
  records.attach();
}

/** Whether no layer of the drawing holds anything yet (a drawing just made for the file being opened). */
function drawingIsEmpty(s: NonNullable<typeof store.session>): boolean {
  return s.doc.layers().every((l) => s.doc.objects(l.id).length === 0);
}

/** A tree node's parts, depth first: its own, then each group's in order (the order addMeshModel places them). */
function treeParts(n: MeshTreeNode): MeshPart[] {
  return [...n.parts, ...n.groups.flatMap(treeParts)];
}

/** Every container of a tree, each symbol's once. */
function treeNodes(tree: MeshTree): MeshTreeNode[] {
  const out: MeshTreeNode[] = [];
  const walk = (n: MeshTreeNode): void => {
    out.push(n);
    n.groups.forEach(walk);
  };
  tree.symbols.forEach((x) => walk(x.content));
  walk(tree.top);
  return out;
}

/** the squares a texture's previews are drawn in */
const TEXTURE_PREVIEWS = [
  { width: 256, height: 256 },
  { width: 64, height: 64 },
];

/** An image (PNG or JPEG bytes) as addImageTexture takes it, `mm` wide; null when the browser can't open it. */
export async function imageTextureSpec(image: Uint8Array, mime: "image/png" | "image/jpeg", mm: number): Promise<ImageTextureSpec | null> {
  const [spec] = await textureSpecs([{ name: "", image, mime, size: 1 }], mm);
  return spec;
}

/** Each image as addImageTexture takes it, its width in millimetres, recoloured where it is colorized; null for one the browser can't open. */
async function textureSpecs(textures: readonly MeshTexture[], mm: number): Promise<(ImageTextureSpec | null)[]> {
  return Promise.all(
    textures.map(async (t) => {
      try {
        let bitmap = await createImageBitmap(new Blob([t.image as BlobPart], { type: t.mime }));
        let image = t.image;
        // a texture its alpha cuts out takes a mask of that alpha (none when the image is opaque throughout)
        const mask = t.cutout ? await alphaMask(bitmap, t.cutoff) : undefined;
        // a drawing keeps PNG and JPEG: a WebP, GIF or BMP comes in as a PNG
        const mime = t.mime === "image/jpeg" ? "image/jpeg" : "image/png";
        if (t.mime !== mime) image = await encoded(bitmap, mime);
        if (t.colorize) {
          image = await colorized(bitmap, mime, t.colorize);
          bitmap.close();
          bitmap = await createImageBitmap(new Blob([image as BlobPart], { type: mime }));
        }
        const { width, height } = bitmap;
        // the whole image fitted in each square, as the Resources tiles show a texture
        const pngs = previewPngs(TEXTURE_PREVIEWS, (c, w, h) => {
          const g = c.getContext("2d")!;
          g.clearRect(0, 0, w, h);
          const k = Math.min(w / width, h / height);
          g.drawImage(bitmap, (w - width * k) / 2, (h - height * k) / 2, width * k, height * k);
        });
        const color = averageColor(bitmap);
        bitmap.close();
        return { image, mime, width, height, size: t.size * mm, color, previews: { large: pngs.get(256)!, small: pngs.get(64)! }, ...(mask ? { mask } : {}) };
      } catch {
        return null;
      }
    }),
  );
}

/**
 * An image's alpha as a texture's mask: a PNG its size, white where the image is solid, black where it is clear and
 * grey between; with a `cutoff` (0 to 1), white where the alpha reaches it and black below, so the mask cuts where the
 * file says. Undefined when no pixel is cut (every one opaque, or at or above the cutoff), or the browser can't encode it.
 */
async function alphaMask(bitmap: ImageBitmap, cutoff?: number): Promise<ImageTextureSpec["mask"] | undefined> {
  const { width, height } = bitmap;
  const c = h("canvas", { attrs: { width: String(width), height: String(height) } });
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return undefined;
  g.drawImage(bitmap, 0, 0);
  const px = g.getImageData(0, 0, width, height);
  const d = px.data;
  // the alpha at or above which a pixel is kept: 255 for a plain mask (any see-through pixel counts), the cutoff's otherwise
  const keep = cutoff === undefined ? 255 : Math.max(0, Math.min(255, Math.round(cutoff * 255)));
  let clear = false;
  for (let i = 3; i < d.length && !clear; i += 4) clear = d[i] < keep;
  if (!clear) return undefined;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    d[i] = d[i + 1] = d[i + 2] = cutoff === undefined ? a : a >= keep ? 255 : 0;
    d[i + 3] = 255;
  }
  g.putImageData(px, 0, 0);
  const blob = await new Promise<Blob | null>((done) => c.toBlob(done, "image/png"));
  return blob ? { image: new Uint8Array(await blob.arrayBuffer()), mime: "image/png", width, height } : undefined;
}

/** An image encoded as a PNG or JPEG. */
async function encoded(bitmap: ImageBitmap, mime: ImageTextureSpec["mime"]): Promise<Uint8Array> {
  const c = h("canvas", { attrs: { width: String(bitmap.width), height: String(bitmap.height) } });
  c.getContext("2d")!.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((done) => c.toBlob(done, mime, 0.92));
  if (!blob) throw new Error("the texture couldn't be encoded");
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * An image recoloured as SketchUp colorizes a texture, encoded as it was: each pixel's hue, lightness
 * and saturation moved by the difference between the colour's and the image's average ("shift"), or
 * its hue and saturation the colour's and its lightness moved so ("tint").
 */
async function colorized(bitmap: ImageBitmap, mime: ImageTextureSpec["mime"], how: NonNullable<MeshTexture["colorize"]>): Promise<Uint8Array> {
  const { width, height } = bitmap;
  const c = h("canvas", { attrs: { width: String(width), height: String(height) } });
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(bitmap, 0, 0);
  const data = g.getImageData(0, 0, width, height);
  const px = data.data;
  const [th, tl, ts] = hls(...how.color);
  const [ah, al, as] = hls(...averageColor(bitmap));
  for (let i = 0; i < px.length; i += 4) {
    const [ph, pl, ps] = hls(px[i], px[i + 1], px[i + 2]);
    const l = clamp01(pl + tl - al);
    const [r, gg, b] = how.by === "tint" ? rgb(th, l, ts) : rgb(ph + th - ah, l, clamp01(ps + ts - as));
    px[i] = r;
    px[i + 1] = gg;
    px[i + 2] = b;
  }
  g.putImageData(data, 0, 0);
  const blob = await new Promise<Blob | null>((done) => c.toBlob(done, mime, 0.92));
  if (!blob) throw new Error("the recoloured texture couldn't be encoded");
  return new Uint8Array(await blob.arrayBuffer());
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 0..255 channels as hue (0..1, round), lightness and saturation (0..1) */
function hls(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const l = (hi + lo) / 2;
  const d = hi - lo;
  if (d === 0) return [0, l, 0];
  const s = l > 0.5 ? d / (2 - hi - lo) : d / (hi + lo);
  const hue = hi === r ? (g - b) / d + (g < b ? 6 : 0) : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue / 6, l, s];
}

/** hls's inverse, the hue taken round */
function rgb(hue: number, l: number, s: number): [number, number, number] {
  hue -= Math.floor(hue);
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    t -= Math.floor(t);
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255);
  };
  return [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)];
}

/** An image's average colour, from it drawn 16 pixels across, its see-through pixels counting for less. */
function averageColor(bitmap: ImageBitmap): [number, number, number] {
  const c = h("canvas", { attrs: { width: "16", height: "16" } });
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, 16, 16);
  const px = g.getImageData(0, 0, 16, 16).data;
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    for (let k = 0; k < 3; k++) sum[k] += px[i + k] * a;
    sum[3] += a;
  }
  return sum[3] ? [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]] : [128, 128, 128];
}

/**
 * Each image as one of the drawing's textures, made the first time a part shows it and named after
 * the file's material ("Brick 2" where "Brick" is taken); undefined for one that couldn't be made,
 * whose parts keep their colour. `made()` counts those made.
 */
function textureMaker(s: NonNullable<typeof store.session>, textures: readonly MeshTexture[], specs: readonly (ImageTextureSpec | null)[]): ((k: number) => number | undefined) & { made(): number } {
  const done = new Map<number, number | undefined>();
  const taken = new Set([...s.doc.layers().map((l) => l.name), ...classRefsOf(s.doc).map((c) => c.name), ...s.doc.resources().map((r) => r.name)]);
  const of = (k: number): number | undefined => {
    if (done.has(k)) return done.get(k);
    const spec = specs[k];
    let index: number | undefined;
    if (spec) {
      const base = textures[k].name.trim() || "Texture";
      let name = base;
      for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
      taken.add(name);
      try {
        index = s.addImageTexture(name, spec);
      } catch {
        index = undefined;
      }
    }
    done.set(k, index);
    return index;
  };
  return Object.assign(of, { made: () => [...done.values()].filter((x) => x !== undefined).length });
}

/** A part's attributes: the drawing's own, filled with the part's colour (its index by `colorOf`) where it has one. */
function attrsMaker(colorOf: (c: NonNullable<MeshPart["color"]>) => number): (p: MeshPart) => Partial<Attributes> | undefined {
  const drawAttrs = Object.keys(store.drawAttrs).length > 0 ? store.drawAttrs : undefined;
  return (p) => {
    if (!p.color) return drawAttrs;
    const c = colorOf(p.color);
    return { ...drawAttrs, fillPattern: 1, fillFore: c, fillBack: c, fillOpacity: Math.round(100 * (p.opacity ?? 1)) };
  };
}

/**
 * A tag's class: one of the same name, reused, otherwise made; the active class for no tag, or when
 * the name is taken by a layer, symbol or line type. `made(tag)` is the class made for a tag, if one was.
 */
function tagClasses(s: NonNullable<typeof store.session>): ((tag: string | undefined) => number) & { made(tag: string): number | undefined } {
  const known = new Map<string, number>();
  const made = new Map<string, number>();
  const of = (tag: string | undefined): number => {
    if (!tag) return store.activeClassIndex;
    let index = known.get(tag) ?? classRefsOf(s.doc).find((c) => c.name.toLowerCase() === tag.toLowerCase())?.index;
    if (index === undefined) {
      try {
        index = s.createClass(tag);
        made.set(tag, index);
      } catch {
        index = store.activeClassIndex;
      }
    }
    known.set(tag, index);
    return index;
  };
  return Object.assign(of, { made: (tag: string) => made.get(tag) });
}

/**
 * A class for each tag the file lists, in its order, so a Rhino file's empty layers are there too; one made
 * for it takes the tag's colour as its pen (a new class copies the one before it, so it is always set).
 */
function fileTags(
  s: NonNullable<typeof store.session>,
  model: MeshFile,
  classOf: ((tag: string | undefined) => number) & { made(tag: string): number | undefined },
  colorOf: (c: NonNullable<MeshPart["color"]>) => number,
): void {
  for (const { name, color } of fileOrder(s, model.tags ?? [])) {
    const index = classOf(name);
    if (!color || classOf.made(name) !== index) continue;
    const penFore = colorOf(color);
    if (classRefsOf(s.doc).find((c) => c.index === index)?.attrs?.penFore !== penFore) s.setClassAttributes(index, { penFore });
  }
}

/**
 * The order to make a file's classes in so they list in its order: a new class goes in before the drawing's
 * last one, so in a drawing with only None the last is made first and stays last, the rest going in before it.
 */
function fileOrder<T>(s: NonNullable<typeof store.session>, tags: readonly T[]): readonly T[] {
  return classRefsOf(s.doc).length <= 1 && tags.length > 1 ? [tags[tags.length - 1], ...tags.slice(0, -1)] : tags;
}

/** "#rrggbb" for a file's colour (channels 0..1). */
function hex(c: { r: number; g: number; b: number }): string {
  return "#" + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
}

/**
 * The colour index for each of a file's colours, exactly: the drawing's colour where it has it,
 * else one added to its colour table (a step of `s`'s batch). Called with every colour the import uses.
 */
function exactColors(s: NonNullable<typeof store.session>, colors: readonly (MeshPart["color"] | undefined)[]): (c: NonNullable<MeshPart["color"]>) => number {
  const css = [...new Set(colors.flatMap((c) => (c ? [hex(c)] : [])))];
  const indices = s.addColors(css);
  return (c) => indices[css.indexOf(hex(c))];
}

/** Every part's, 2D object's and line's colour (pen and fill) in a tree, each symbol's once. */
function treeColors(tree: MeshTree): MeshPart["color"][] {
  return treeNodes(tree).flatMap((n) => [...n.parts.map((p) => p.color), ...(n.shapes ?? []).flatMap((sh) => [sh.color, sh.fill ?? undefined]), ...(n.lines ?? []).map((q) => q.color)]);
}

/**
 * A view read in metres and z up, placed as the parts are: scaled by `k` (the chosen millimetres per unit over
 * 1000), turned z up from y up when the file is y up, and moved by the offset the parts are moved by.
 */
function placedView(v: MeshView, k: number, yUp: boolean, offset: readonly [number, number, number]): MeshView {
  const turn = (p: readonly [number, number, number]): [number, number, number] => (yUp ? [p[0], -p[2], p[1]] : [p[0], p[1], p[2]]);
  const at = (p: readonly [number, number, number]): [number, number, number] => {
    const t = turn(p);
    return [t[0] * k + offset[0], t[1] * k + offset[1], t[2] * k + offset[2]];
  };
  const f = v.frustum;
  return {
    ...v,
    location: at(v.location),
    target: v.target ? at(v.target) : null,
    direction: turn(v.direction),
    up: turn(v.up),
    right: turn(v.right),
    frustum: v.projection === "parallel" ? { left: f.left * k, right: f.right * k, bottom: f.bottom * k, top: f.top * k, near: f.near * k } : f,
  };
}

/** "; left out 3 lines, 1 point" for what a file left out, or "" when nothing was. */
function leftOutOf(skipped: Record<string, number>): string {
  const left = Object.entries(skipped).filter(([, n]) => n > 0);
  return left.length ? `; left out ${left.map(([kind, n]) => countOf(kind, n)).join(", ")}` : "";
}

/** `base`, or `base-2`, `base-3`… when the drawing has a symbol of that name. */
function symbolName(base: string, fallback: string): string {
  const taken = new Set(store.session?.doc.symbolDefs().map((d) => d.name) ?? []);
  const name = base.trim() || fallback;
  let out = name;
  for (let n = 2; taken.has(out); n++) out = `${name}-${n}`;
  return out;
}

/** An OBJ, 3DS, STL, PLY, Alembic, OFF, AC3D, DirectX, MilkShape 3D or MagicaVoxel file's units and which way is up; for STL, whether it comes in as a symbol. */
function askUnits(format: Asks): Promise<MeshUnits | null> {
  const unit = h(
    "select",
    { cls: "menu-dialog-input menu-dialog-select", attrs: { "aria-label": "Units" } },
    ...UNITS.map((u, i) => h("option", { value: String(i), text: u.label })),
  );
  unit.value = String(last[format].unit);
  const yUp = h("input", { attrs: { type: "checkbox" }, checked: last[format].yUp });
  const symbol = h("input", { attrs: { type: "checkbox" }, checked: last[format].symbol });
  return showDialog<MeshUnits>({
    title: `Import ${FORMAT_NAME[format]}`,
    okLabel: "Import",
    body: [
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Units" }), unit),
      h("label", { cls: "menu-dialog-check" }, yUp, h("span", { text: "Y axis is up" })),
      ...(format === "stl" ? [h("label", { cls: "menu-dialog-check" }, symbol, h("span", { text: "Import as symbol" }))] : []),
      h("p", {
        cls: "muted",
        text:
          format === "obj"
            ? `Each object or group becomes a mesh on the active layer (one per material), at the model's own coordinates; several are grouped. Pick the .mtl and pictures with the .obj, or a zip of them, for its materials and textures.`
            : format === "stl"
              ? `Each solid becomes a mesh on the active layer, at the model's own coordinates; several are grouped. As a symbol, the definition holds them and an instance at the origin shows them where they were. `
              : format === "ply"
                ? `The model becomes a mesh on the active layer (one per vertex colour, coloured so), at its own coordinates; several are grouped. A point cloud, with no faces, comes in as points. `
                : format === "3ds"
                  ? `Each object becomes a mesh on the active layer (one per material), at the model's own coordinates; several are grouped. Pick the pictures with the .3ds, or a zip of them, for its textures.`
                  : format === "vox"
                    ? `One voxel is one unit. The model becomes meshes on the active layer, one per colour.`
                    : format === "abc"
                      ? `Alembic files don't say their units. Each mesh comes in on the active layer at its first frame, grouped as in the file.`
                      : format === "off"
                        ? `OFF files don't say their units or which way is up. The model becomes a mesh on the active layer.`
                        : format === "ac" || format === "x" || format === "ms3d"
                          ? `Each object becomes a mesh on the active layer (one per material), at the model's own coordinates. Pick its pictures with it for its textures.`
                          : `Each object becomes a mesh on the active layer (one per material), at the model's own coordinates; several are grouped.`,
      }),
    ],
    check: () => {
      const i = Number(unit.value);
      const asSymbol = format === "stl" && symbol.checked;
      if (asSymbol && !store.session?.canCreateSymbols()) {
        return { error: "This drawing has no symbol to copy settings from yet, so the model can't come in as a symbol.", focus: symbol };
      }
      last[format] = { unit: i, yUp: yUp.checked, symbol: asSymbol };
      return { value: { mm: UNITS[i].mm, yUp: yUp.checked, symbol: asSymbol } };
    },
  });
}

/** the USD settings last used, beyond what the file says */
let lastUsd = { symbol: false, rescale: false, unitsPerMeter: 1, offset: false, upAxis: false, yUp: true };

/** Vectorworks' Import USD Options: as a symbol, re-scaled units per metre, an offset and a redefined up axis, over what `usd` says. */
function askUsd(usd: UsdFile): Promise<MeshUnits | null> {
  const units = store.session?.doc.info.units;
  const check = (label: string, on: boolean): HTMLInputElement => h("input", { attrs: { type: "checkbox", "aria-label": label }, checked: on });
  const input = (label: string, value: string): HTMLInputElement => h("input", { cls: "menu-dialog-input", value, attrs: { type: "text", "aria-label": label, spellcheck: "false" } });
  const fileUnits = Number((1 / usd.metersPerUnit).toPrecision(6));
  const symbol = check("Import as symbol", lastUsd.symbol);
  const rescale = check("Re-scale units per meter", lastUsd.rescale);
  const perMeter = input("Units per meter", String(lastUsd.rescale ? lastUsd.unitsPerMeter : fileUnits));
  const offset = check("Offset imported model", lastUsd.offset);
  const [ox, oy, oz] = ["X", "Y", "Z"].map((a) => input(`Offset ${a}`, formatLength(0, units)));
  const redefine = check("Redefine up axis", lastUsd.upAxis);
  const up = h("select", { cls: "menu-dialog-input menu-dialog-select", attrs: { "aria-label": "Up axis" } }, h("option", { value: "Y", text: "Y" }), h("option", { value: "Z", text: "Z" }));
  up.value = (lastUsd.upAxis ? lastUsd.yUp : usd.upAxis === "Y") ? "Y" : "Z";
  const follow = (): void => {
    perMeter.disabled = !rescale.checked;
    for (const o of [ox, oy, oz]) o.disabled = !offset.checked;
    up.disabled = !redefine.checked;
  };
  for (const c of [rescale, offset, redefine]) c.addEventListener("change", follow);
  follow();
  const row = (box: HTMLInputElement, label: string): HTMLElement => h("label", { cls: "menu-dialog-check" }, box, h("span", { text: label }));
  const field = (label: string, control: HTMLElement): HTMLElement => h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: label }), control);
  return showDialog<MeshUnits>({
    title: "Import USD",
    okLabel: "Import",
    body: [
      row(symbol, "Import as symbol"),
      row(rescale, "Re-scale units per meter"),
      field("Units per meter", perMeter),
      row(offset, "Offset imported model"),
      field("X", ox),
      field("Y", oy),
      field("Z", oz),
      row(redefine, "Redefine up axis"),
      field("Up axis", up),
      h("p", {
        cls: "muted",
        text: `The file says ${fileUnits} units per metre, ${usd.upAxis} up. Each mesh comes in on the active layer and class, grouped by the prims that hold them; diffuse colours are kept, textures left out. `,
      }),
    ],
    check: () => {
      const per = rescale.checked ? Number(perMeter.value.trim()) : fileUnits;
      if (!(per > 0) || !Number.isFinite(per)) return { error: "Enter the units per meter, a number above 0.", focus: perMeter };
      const at: number[] = [];
      for (const o of [ox, oy, oz]) {
        const v = offset.checked ? parseLength(o.value, units) : 0;
        if (v === null) return { error: "Enter the offset as lengths.", focus: o };
        at.push(v);
      }
      if (symbol.checked && !store.session?.canCreateSymbols()) {
        return { error: "This drawing has no symbol to copy settings from yet, so the model can't come in as a symbol.", focus: symbol };
      }
      const yUp = redefine.checked ? up.value === "Y" : usd.upAxis === "Y";
      lastUsd = { symbol: symbol.checked, rescale: rescale.checked, unitsPerMeter: per, offset: offset.checked, upAxis: redefine.checked, yUp };
      return { value: { mm: 1000 / per, yUp, symbol: symbol.checked, offset: [at[0], at[1], at[2]] } };
    },
  });
}
