// The 3D formats whose reader needs only the file and what was picked or dropped beside it: no question to ask, no
// library the page keeps, no progress to show. Each is one call, so it runs the same on the page and in the reading
// worker (meshRead.worker.ts, started by meshRead.ts for a file big enough to hold the page while it is read). Each
// package loads, and its WebAssembly starts, the first time its format is read.

import { decodeText as objText } from "@rodeo.build/format";
import { nearOrigin, type MeshFile } from "@rodeo.build/vwx/meshFile";
import { loadCsgWasm } from "./csgWasm.ts";
import { basisFiles } from "./basisLoader.ts";
import { dracoWasm } from "./dracoLoader.ts";
import { withWasm } from "./formatWasm.ts";

export interface MeshReader {
  /** the package's WebAssembly (formatWasmUrls.ts), which the page hands the worker once it is compiled */
  readonly module?: string;
  /** the files beside it the reader takes (an OBJ's .mtl, pictures), by name, or by name in lower case */
  readonly beside?: { readonly like: RegExp; readonly lower?: boolean };
  /** it cuts solids, so how many triangles it takes on follows whether csg.wasm is in */
  readonly cuts?: true;
  /** a small file can take long, so it is read off the page whatever its size */
  readonly aside?: true;
  read(bytes: Uint8Array, name: string, files: Map<string, Uint8Array>): Promise<MeshFile>;
}

const PICTURES = /\.(png|jpe?g|gif|webp|bmp|tga)$/i;
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const isZip = (name: string): boolean => /\.zip$/i.test(name);
/** The text point-cloud readers (packages/ptx) and the point cloud's mesh, loaded when a PTX, PTS or XYZ file is read. */
async function cloudMesh(): Promise<{ cloud: (bytes: Uint8Array, id: "ptx" | "pts" | "xyz") => MeshFile }> {
  const [ptx, { cloudToMeshFile }] = await Promise.all([import("@rodeo.build/ptx"), import("@rodeo.build/vwx/pointcloud")]);
  const read = { ptx: ptx.parsePtx, pts: ptx.parsePts, xyz: ptx.parseXyz };
  return { cloud: (bytes, id) => cloudToMeshFile(read[id](bytes)) };
}

export const MESH_READERS = {
  // the Inlines, EXTERNPROTOs and pictures a VRML or X3D file names
  wrl: {
    module: "vrml",
    beside: { like: /\.(wrl|wrz|x3d|x3dv|x3dz|png|jpe?g|gif|webp|bmp|tga)$/i, lower: true },
    read: async (bytes, name, files) => (await withWasm(import("@rodeo.build/vrml"), "vrml")).parseVrml(bytes, files, name),
  },
  // a script, whose solids are cut and joined as it runs
  scad: {
    cuts: true,
    aside: true,
    read: async (bytes) => {
      const [{ parseScad }, { scadBooleans }] = await Promise.all([import("@rodeo.build/scad"), import("./scadBooleans.ts"), loadCsgWasm()]);
      return parseScad(bytes, scadBooleans);
    },
  },
  amf: { module: "amf", read: async (bytes) => (await withWasm(import("@rodeo.build/amf"), "amf")).parseAmf(bytes) },
  // a survey's or a city's model, in its map's coordinates, moved near the origin (the toast says from where)
  landxml: { module: "landxml", read: async (bytes) => nearOrigin((await withWasm(import("@rodeo.build/landxml"), "landxml")).parseLandXml(text(bytes))) },
  citygml: { module: "citygml", read: async (bytes) => nearOrigin((await withWasm(import("@rodeo.build/citygml"), "citygml")).parseCityGml(text(bytes))) },
  cityjson: { module: "cityjson", read: async (bytes) => nearOrigin((await withWasm(import("@rodeo.build/cityjson"), "cityjson")).parseCityJson(text(bytes))) },
  // an energy model's surfaces and openings; Revit writes it in UTF-16
  gbxml: {
    module: "gbxml",
    read: async (bytes) => {
      const { decodeGbXml, parseGbXml } = await withWasm(import("@rodeo.build/gbxml"), "gbxml");
      return nearOrigin(parseGbXml(decodeGbXml(bytes)));
    },
  },
  // a zip of the .obj with its .mtl and pictures, or the .obj with those beside it
  obj: {
    module: "obj",
    beside: { like: /\.(mtl|png|jpe?g|gif|webp|bmp|tga)$/i },
    read: async (bytes, name, files) => {
      const { parseObj, parseObjZip } = await withWasm(import("@rodeo.build/obj"), "obj");
      return isZip(name) ? parseObjZip(bytes) : parseObj(objText(bytes), files, name.replace(/\.obj$/i, ""));
    },
  },
  // a .gltf's buffers (.bin) and pictures
  gltf: {
    module: "gltf",
    beside: { like: /\.(bin|png|jpe?g|gif|webp|bmp|ktx2)$/i, lower: true },
    read: async (bytes, _name, files) => (await withWasm(import("@rodeo.build/gltf"), "gltf")).readGltf(bytes, files, dracoWasm(), basisFiles),
  },
  // a zip of the .3ds and its pictures, or the .3ds with the pictures its materials map beside it, as an OBJ's are
  "3ds": {
    module: "3ds",
    beside: { like: /\.(png|jpe?g|gif|bmp|tga)$/i },
    read: async (bytes, name, files) => {
      const threeds = await withWasm(import("@rodeo.build/3ds"), "3ds");
      return isZip(name) ? threeds.parse3dsZip(bytes) : threeds.parse3ds(bytes, files);
    },
  },
  stl: { module: "stl", read: async (bytes, name) => (await withWasm(import("@rodeo.build/stl"), "stl")).parseStl(bytes, name.replace(/\.[^.]+$/, "")) },
  usd: { module: "usd", read: async (bytes, _name, files) => (await withWasm(import("@rodeo.build/usd"), "usd")).parseUsd(bytes, files) },
  fbx: { module: "fbx", read: async (bytes) => (await withWasm(import("@rodeo.build/fbx"), "fbx")).parseFbx(bytes) },
  // a .zae is a Collada package (its manifest names the .dae); a file's own encoding (UTF-16 too) is kept; a plain .dae
  // has its pictures beside it, found by their file's base name in any case
  dae: {
    module: "collada",
    beside: { like: PICTURES, lower: true },
    read: async (bytes, name, files) => {
      const { decodeCollada, parseColladaFiles, parseKmz, parseZae } = await withWasm(import("@rodeo.build/collada"), "collada");
      if (/\.zae$/i.test(name)) return parseZae(bytes);
      if (/\.kmz$/i.test(name)) return parseKmz(bytes);
      return parseColladaFiles(decodeCollada(bytes), files);
    },
  },
  blend: { module: "blend", read: async (bytes) => (await withWasm(import("@rodeo.build/blend"), "blend")).parseBlend(bytes) },
  // the picture its texture coordinates map, beside it
  ply: {
    module: "ply",
    beside: { like: PICTURES, lower: true },
    read: async (bytes, name, files) => (await withWasm(import("@rodeo.build/ply"), "ply")).parsePly(bytes, name.replace(/\.[^.]+$/, ""), files),
  },
  "3mf": { module: "3mf", read: async (bytes) => (await withWasm(import("@rodeo.build/3mf"), "3mf")).parse3mf(bytes) },
  nwd: { module: "navisworks", read: async (bytes, name) => (await withWasm(import("@rodeo.build/navisworks"), "navisworks")).navisworksModel(bytes, name) },
  maya: { module: "maya", read: async (bytes, name) => (await withWasm(import("@rodeo.build/maya"), "maya")).parseMaya(bytes, name) },
  jt: { module: "jt", read: async (bytes) => (await withWasm(import("@rodeo.build/jt"), "jt")).parseJt(bytes) },
  max: { module: "max", read: async (bytes, name) => (await withWasm(import("@rodeo.build/max"), "max")).readMax(bytes, name) },
  tekla: { module: "tekla", read: async (bytes, name) => (await withWasm(import("@rodeo.build/tekla"), "tekla")).readTekla(bytes, name) },
  sh3d: { module: "sh3d", cuts: true, read: async (bytes, name) => (await withWasm(import("@rodeo.build/sh3d"), "sh3d")).readSh3d(bytes, name) },
  c4d: { module: "c4d", read: async (bytes, name) => (await withWasm(import("@rodeo.build/c4d"), "c4d")).readC4d(bytes, name) },
  abc: { module: "alembic", read: async (bytes, name) => (await withWasm(import("@rodeo.build/alembic"), "alembic")).readAbc(bytes, name) },
  off: { module: "off", read: async (bytes, name) => (await withWasm(import("@rodeo.build/off"), "off")).readOff(bytes, name) },
  vox: { module: "vox", read: async (bytes, name) => (await withWasm(import("@rodeo.build/vox"), "vox")).readVox(bytes, name) },
  // the model's pictures, found by base name
  ac: { module: "ac3d", beside: { like: PICTURES }, read: async (bytes, name, files) => (await withWasm(import("@rodeo.build/ac3d"), "ac3d")).readAc3d(bytes, name, files) },
  x: { module: "directx", beside: { like: PICTURES }, read: async (bytes, name, files) => (await withWasm(import("@rodeo.build/directx"), "directx")).readDirectX(bytes, name, files) },
  ms3d: { module: "ms3d", beside: { like: PICTURES }, read: async (bytes, name, files) => (await withWasm(import("@rodeo.build/ms3d"), "ms3d")).readMs3d(bytes, name, files) },
  // a zip of a tileset's folder, or a tileset.json or a tile with the files it names; its module reads the tiles' glTF too
  "3dtiles": {
    module: "3dtiles",
    beside: { like: /\.(b3dm|i3dm|pnts|cmpt|glb|gltf|bin|json|png|jpe?g|webp|ktx2)$/i },
    read: async (bytes, name, files) => (await withWasm(import("@rodeo.build/3dtiles"), "3dtiles")).readTiles3dFile(bytes, name, files, dracoWasm()),
  },
  lwo: { module: "lwo", beside: { like: PICTURES }, read: async (bytes, name, files) => (await withWasm(import("@rodeo.build/lwo"), "lwo")).readLwo(bytes, name, files) },
  houdini: { module: "houdini", read: async (bytes, name) => (await withWasm(import("@rodeo.build/houdini"), "houdini")).readHoudiniGeo(bytes, name) },
  // a U3D file, or a PDF's 3D model (its U3D streams); PDFs opened or dropped stay 2D drawings
  u3d: {
    module: "u3d",
    read: async (bytes, name) => {
      const u3d = await withWasm(import("@rodeo.build/u3d"), "u3d");
      const pdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
      return pdf ? u3d.parsePdf3d(bytes, name) : u3d.parseU3d(bytes);
    },
  },
  gdtf: { module: "gdtf", read: async (bytes) => (await withWasm(import("@rodeo.build/gdtf"), "gdtf")).parseGdtf(bytes).mesh },
  // skp.wasm reads the file's location settings (skpGeo.ts) once started; the TypeScript did it before (30 ms on the 2017 theater)
  skp: { module: "skp", read: async (bytes) => (await withWasm(import("@rodeo.build/skp"), "skp")).parseSkp(bytes) },
  // a scan's points, as a point-cloud object per class, each in a class of its own
  e57: {
    module: "e57",
    read: async (bytes) => {
      const [{ parseE57 }, { cloudToMeshFile }] = await Promise.all([withWasm(import("@rodeo.build/e57"), "e57"), import("@rodeo.build/vwx/pointcloud")]);
      return nearOrigin(cloudToMeshFile(parseE57(bytes)));
    },
  },
  // text clouds: PTX (every scan through its matrix), PTS and XYZ, read in pieces (packages/ptx), in metres
  ptx: { read: async (bytes) => nearOrigin((await cloudMesh()).cloud(bytes, "ptx")) },
  pts: { read: async (bytes) => nearOrigin((await cloudMesh()).cloud(bytes, "pts")) },
  xyz: { read: async (bytes) => nearOrigin((await cloudMesh()).cloud(bytes, "xyz")) },
  // a scan's points, a LAS file's, or a LAZ's (laz-perf decodes it, its WebAssembly found where Vite serves it: lazLoader.ts), as a point-cloud object per class
  las: {
    read: async (bytes) => {
      const [{ readLasFile }, { cloudToMeshFile }, { lazWasm }] = await Promise.all([import("@rodeo.build/las"), import("@rodeo.build/vwx/pointcloud"), import("./lazLoader.ts")]);
      return nearOrigin(cloudToMeshFile(await readLasFile(bytes, lazWasm())));
    },
  },
  // an Esri scene layer package: a projected layer far from 0 is moved to the origin, as a survey is
  i3s: { read: async (bytes, name) => nearOrigin(await (await import("@rodeo.build/i3s")).readI3sFile(bytes, name, dracoWasm())) },
  // the attribute file (.att) beside it, found by its base name in any case
  rvm: {
    module: "rvm",
    beside: { like: /\.att$/i, lower: true },
    read: async (bytes, name, files) => (await withWasm(import("@rodeo.build/rvm"), "rvm")).readRvm(bytes, name, files.get(`${name.replace(/\.[^.]+$/, "").toLowerCase()}.att`)),
  },
  // the project folder's animation.cfg, beside the drawing, names the body colours
  ndw: {
    module: "allplan",
    beside: { like: /^animation\.cfg$/i, lower: true },
    read: async (bytes, _name, files) => {
      const allplan = await withWasm(import("@rodeo.build/allplan"), "allplan");
      const cfg = files.get("animation.cfg");
      return allplan.parseAllplan(bytes, cfg ? allplan.readColourTable(cfg) : undefined);
    },
  },
  // web-ifc reads the file for this one, and is let go of after each: its memory grows to hold the file, and stays that size
  ifc: {
    module: "ifc",
    read: async (bytes) => {
      const [{ parseAnyIfc }, { ifcReader, releaseIfc }] = await Promise.all([import("@rodeo.build/ifc/read"), import("./ifcLoader.ts"), withWasm(import("@rodeo.build/ifc/wasm"), "ifc")]);
      try {
        return await parseAnyIfc(bytes, await ifcReader());
      } finally {
        releaseIfc();
      }
    },
  },
} satisfies Record<string, MeshReader>;

/** The reader for `format`, when it is one of these. */
export function meshReader(format: string): MeshReader | null {
  return Object.hasOwn(MESH_READERS, format) ? (MESH_READERS as Record<string, MeshReader>)[format]! : null;
}

/** The model of `file`, with those of `siblings` its reader takes. */
export async function readMesh(reader: MeshReader, file: Blob, name: string, siblings: readonly File[]): Promise<MeshFile> {
  const { beside } = reader;
  const files = new Map<string, Uint8Array>();
  if (beside) for (const f of siblings) if (beside.like.test(f.name)) files.set(beside.lower ? f.name.toLowerCase() : f.name, new Uint8Array(await f.arrayBuffer()));
  return reader.read(new Uint8Array(await file.arrayBuffer()), name, files);
}
