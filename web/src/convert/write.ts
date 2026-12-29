// Writes a drawing read by readAny in any format Rodeo writes (writeAs): the layers chosen, or the
// layers the format draws by default, then the writer's bytes and what the writer left out. Each 3D
// writer loads on first use, so a page's worker fetches only what the format needs. No DOM.

import { rodeoInMemory, type RodeoSourceInput } from "@rodeo.build/vwx/rodeoFile";
import { exportDxfParts } from "@rodeo.build/dxf/write";
import { pageEmf } from "@rodeo.build/emf/write";
import { pageEps } from "@rodeo.build/eps/write";
import { withWasm } from "../app/formatWasm.ts";
import { drawingModules } from "./modules.ts";
import { encodeParts } from "@rodeo.build/codecs";
import { layersPage, exportPdfAllScripts, paperScale } from "@rodeo.build/pdf/write";
import { loadPdfFonts } from "../app/pdfFonts.ts";
import { designShown, exportSvgParts } from "@rodeo.build/svg/write";
import { withHeldImages } from "@rodeo.build/vwx/held";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { cancelXt, drainXt, waitingXt } from "@rodeo.build/vwx/parasolid";
import { exportForAnyYear } from "@rodeo.build/vwx/oldYearExport";
import type { DxfVersion } from "@rodeo.build/dxf/write";
import type { PdfVersion } from "@rodeo.build/pdf/write";
import { formatById, formats, outputFormat } from "./formats.ts";
import { mapOriginOf, movedNote } from "../app/mapOriginOf.ts";
import { mapPlace } from "@rodeo.build/vwx/meshFile";
import { openVwx } from "@rodeo.build/vwx";
import { baseOf } from "../app/saveFormats.ts";
import { writeVersion } from "./versions.ts";
import { libraries } from "./libs.ts";
import type { HeadlessDrawing, HeadlessSource, WrittenFile, WriteOptions } from "./types.ts";

/** The app a Rodeo file says wrote it. */
const RODEO_APP = "Rodeo";

/** A file of `format` made from `drawing`: the bytes, the name (base name and extension), the mime type and the notes. */
export async function writeAs(drawing: HeadlessDrawing, format: string, options: WriteOptions = {}): Promise<WrittenFile> {
  const id = outputFormat(format);
  const info = id ? formatById(id) : undefined;
  if (!id || !info) throw new Error(`Rodeo doesn't write ${format} (it writes ${formats().write.join(", ")})`);

  const base = (options.baseName ?? drawing.name.replace(/\.[^.]+$/, "")).replace(/[\\/:*?"<>|]+/g, "-") || "drawing";
  const name = `${base}.${info.writeExtensions[0]}`;
  // a file opened in this format and not changed since is written back as it was, unless what is written is changed
  const kept = keptSource(drawing, id, options);
  if (kept) return { bytes: kept.bytes, name, mime: info.mime, notes: ["written as the file it was opened from, unchanged"] };
  await drawingModules(0);
  const doc = drawing.session.doc;
  const ids = options.layers ? resolveLayers(doc, options.layers) : undefined;
  const notes: string[] = [];
  // the version asked for, as the format's own id; a version Rodeo doesn't write stops here
  const version = writeVersion(id, options.version);
  const bytes = await writeBytes(id, drawing, ids, options, base, name, notes, version);
  return { bytes, name, mime: info.mime, notes };
}

/**
 * The file the drawing was opened from in `id`, when it is still as it was opened and is asked for as it is (no
 * layers, version or DXF layers chosen, which would change what is written); else undefined.
 */
function keptSource(drawing: HeadlessDrawing, id: string, options: WriteOptions): HeadlessSource | undefined {
  if (options.layers !== undefined || options.version !== undefined || options.dxfLayers !== undefined) return undefined;
  const source = drawing.sources?.find((s) => s.role === "opened" && s.format === id && !s.edited);
  // an IFC source goes back as it is only when it is IFC-SPF: an IFC-ZIP, IFC-XML or IFC-JSON one would be a zip,
  // XML or JSON in a file named .ifc, so the drawing is written instead
  if (source && id === "ifc" && !/^\s*ISO-10303-21/.test(new TextDecoder().decode(source.bytes.subarray(0, 64)).replace(/^\ufeff/, ""))) return undefined;
  return source;
}

/** The layers the keys name: by id, then name, then sheet title, then name ignoring case. Throws for one that isn't a layer. */
function resolveLayers(doc: VwxDocument, keys: readonly string[]): string[] {
  const layers = doc.layers();
  return keys.map((key) => {
    const hit =
      layers.find((l) => l.id === key) ??
      layers.find((l) => l.name === key) ??
      layers.find((l) => l.title !== "" && l.title === key) ??
      layers.find((l) => l.name.toLowerCase() === key.toLowerCase());
    if (!hit) throw new Error(`no layer is called "${key}" (the layers are ${layers.map((l) => l.name).join(", ")})`);
    return hit.id;
  });
}

/** A format that holds no pictures: the drawing's image textures are noted as left out, as the SketchUp writer notes its colour. */
function leftOutPictures(doc: VwxDocument, notes: string[], format: string): void {
  const n = doc.resources().filter((r) => r.kind === "texture" && r.image).length;
  if (n > 0) notes.push(`${counted(n, "texture")} left out (${format} holds no pictures)`);
}

/** Pluralises a count of things for a note: "1 image", "2 images". */
function counted(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

/** The bytes of the format `id`; `ids` are the layers chosen (undefined for the default); notes gets what was left out. */
async function writeBytes(
  id: string,
  drawing: HeadlessDrawing,
  ids: string[] | undefined,
  options: WriteOptions,
  base: string,
  name: string,
  notes: string[],
  version: string | undefined,
): Promise<Uint8Array> {
  const doc = drawing.session.doc;
  switch (id) {
    case "vwx": {
      if (version === undefined) return doc.toVectorworksBytes();
      // saved as it is, then made the file Vectorworks of that year saves
      const older = exportForAnyYear(doc.toVectorworksBytes(null, Number(version)), Number(version));
      notes.push(...older.notes);
      return older.bytes;
    }
    case "rodeo":
      return rodeoBytes(drawing);
    case "pdf":
      await withWasm(import("@rodeo.build/pdf/wasm"), "pdf");
      return withHeldImages(doc, () => exportPdfAllScripts(doc, { ...(ids ? { layerIds: ids } : {}), version: version as PdfVersion | undefined, notes, title: baseOf(doc.info.fileName) }, loadPdfFonts));
    case "svg":
      await withWasm(import("@rodeo.build/svg"), "svg");
      return withHeldImages(doc, () => {
        const shown = ids ?? designShown(doc);
        // a placed PDF page is a picture here once it has been drawn, which needs a page's or a worker's canvas
        const undrawn = shown.reduce((n, layerId) => n + doc.objects(layerId).filter((o) => o.shape?.page && !o.shape.image).length, 0);
        if (undrawn > 0) notes.push(`${counted(undrawn, "picture")} left out (a PDF page)`);
        return encodeParts(exportSvgParts(doc, shown));
      });
    case "dxf": {
      await withWasm(import("@rodeo.build/dxf/wasm"), "dxf");
      const fromCad = drawing.from === "dwg" || drawing.from === "dxf";
      const layersFrom = options.dxfLayers ?? (fromCad ? "classes" : "layers");
      const report: Record<string, number> = {};
      const parts = exportDxfParts(doc, { layerIds: ids, layersFrom, version: version as DxfVersion | undefined, report });
      for (const [why, n] of Object.entries(report)) notes.push(`${n} × ${why}`);
      // a drawing read in a map's coordinates goes back to them
      const map = ids ? null : mapOriginOf(drawing.settings?.mapOrigin);
      return encodeParts(map?.whole ? (await import("@rodeo.build/dxf/onMap")).dxfOnMap(parts, map.at) : parts);
    }
    case "eps":
    case "emf": {
      // a page at the scale of the first layer, as Export EPSF takes it
      const shown = ids ?? designShown(doc);
      const first = doc.layers().find((l) => l.id === shown[0]);
      const page = await withHeldImages(doc, () => layersPage(doc, shown, first ? paperScale(first) : 1));
      if (!page) throw new Error("nothing is drawn on the layers chosen");
      if (id === "eps") {
        await withWasm(import("@rodeo.build/eps"), "eps");
        const eps = pageEps(page, base);
        if (eps.imagesLeftOut > 0) notes.push(`${counted(eps.imagesLeftOut, "image")} left out`);
        if (eps.charactersLeftOut > 0) notes.push(`${counted(eps.charactersLeftOut, "character")} of text left out`);
        return encodeParts(eps.parts);
      }
      await withWasm(import("@rodeo.build/emf"), "emf");
      const emf = pageEmf(page, base);
      if (emf.imagesLeftOut > 0) notes.push(`${counted(emf.imagesLeftOut, "image")} left out`);
      return emf.bytes;
    }
    default:
      return model3dBytes(id, drawing, ids ?? designShown(doc), name, base, notes, version);
  }
}

/** The drawing as a Rodeo file: its model as the drawing writes it, and each file it came from, kept as it was (rodeoFile.ts). */
async function rodeoBytes(drawing: HeadlessDrawing): Promise<Uint8Array> {
  const doc = drawing.session.doc;
  const sources: RodeoSourceInput[] = (drawing.sources ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    format: s.format,
    role: s.role,
    at: s.at,
    edited: s.edited,
    data: s.bytes,
    ...(s.extras ? { extras: s.extras } : {}),
  }));
  const { sink } = await rodeoInMemory({ app: RODEO_APP, model: (s) => doc.write(s), sources, settings: drawing.settings });
  return sink.bytes();
}

/**
 * Gives the solids whose edges don't make their faces the faces of their Parasolid data, where the
 * reader has cadmpeg (the command line and a page's converter do). Without it they keep the faces
 * their edges make, and notes says how many.
 */
async function parasolidFaces(doc: VwxDocument, notes: string[]): Promise<void> {
  // building the 3D is what finds the solids waiting
  doc.model3d();
  const waiting = waitingXt();
  if (!waiting) return;
  const solids = (n: number): string => `${n} ${n === 1 ? "solid shows" : "solids show"} the faces their edges make`;
  const load = libraries().xt;
  if (!load) {
    cancelXt();
    notes.push(`${solids(waiting)}: the Parasolid reader is not available`);
    return;
  }
  try {
    drainXt(await load());
  } catch (err) {
    // cadmpeg failed to load, or trapped on a body and can't go on: the bodies not yet meshed keep their edges' faces
    const left = waitingXt() || waiting;
    cancelXt();
    notes.push(`${solids(left)}: the Parasolid reader stopped (${err instanceof Error ? err.message : String(err)})`);
  }
}

/** Where on the map the 3D on these layers lies, for one far from the origin (mapPlace); else null. */
function placeOf(doc: VwxDocument, layers: ReadonlySet<string>): readonly [number, number] | null {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { layerId, triangles: t } of doc.model3d()) {
    if (!layers.has(layerId)) continue;
    for (let i = 0; i < t.length; i += 3) {
      if (t[i] < b[0]) b[0] = t[i];
      if (t[i] > b[2]) b[2] = t[i];
      if (t[i + 1] < b[1]) b[1] = t[i + 1];
      if (t[i + 1] > b[3]) b[3] = t[i + 1];
    }
  }
  return b[0] <= b[2] ? mapPlace(b) : null;
}

/** The bytes of a 3D format's file, from the model on the layers `layers`; notes gets what was left out. */
async function model3dBytes(
  id: string,
  drawing: HeadlessDrawing,
  layers: readonly string[],
  name: string,
  base: string,
  notes: string[],
  version: string | undefined,
): Promise<Uint8Array> {
  const doc = drawing.session.doc;
  const set = new Set(layers);
  const scene3d = await import("@rodeo.build/vwx/scene3d");
  await parasolidFaces(doc, notes);
  // 3D kilometres from the origin (a DWG's in a map's coordinates) is written from a copy moved to it, where it is exact
  const at = drawing.settings?.mapOrigin || drawing.rhino ? null : placeOf(doc, set);
  if (at) {
    const near = openVwx(doc.toVectorworksBytes(), doc.info.fileName);
    const { views, designLayerViewports, unmovable } = near.drawingMoveBlockers();
    if (!views && !designLayerViewports && !unmovable.size) {
      near.moveDrawing(-at[0] * 1000, -at[1] * 1000);
      notes.push(movedNote(at));
      return model3dBytes(id, { ...drawing, session: near, settings: { ...drawing.settings, mapOrigin: { at, whole: true } } }, layers, name, base, notes, version);
    }
  }
  // 2D linework goes to a Rhino file as curves and to a SketchUp file as edges; every other 3D format needs a solid or a mesh
  const flat = id === "3dm" || id === "skp" ? scene3d.flatOf(doc, set) : [];
  // a point cloud goes to the formats that hold points (PLY, glTF, LAS), and only it to LAS
  const clouds = id === "ply" || id === "glb" || id === "las" ? doc.pointClouds().some((c) => set.has(c.layerId)) : false;
  const has3d = id !== "las" && doc.model3d().some((m) => set.has(m.layerId) && m.triangles.length >= 9);
  if (!has3d && !clouds && flat.length === 0) throw new Error(id === "las" ? "there are no point clouds on the design layers chosen" : "there are no 3D objects on the design layers chosen");

  switch (id) {
    case "ifc": {
      const [{ exportIfcParts }] = await Promise.all([import("@rodeo.build/ifc/write"), withWasm(import("@rodeo.build/ifc/wasm"), "ifc")]);
      const file = encodeParts(exportIfcParts(doc, set, name, undefined, version as import("@rodeo.build/ifc/write").IfcVersion | undefined));
      // a drawing read in a map's coordinates goes back to them
      const map = mapOriginOf(drawing.settings?.mapOrigin);
      return map?.whole ? (await import("@rodeo.build/ifc/site")).placeSite(file, map.at) : file;
    }
    case "glb": {
      const { exportGlb } = await withWasm(import("@rodeo.build/gltf"), "gltf");
      return exportGlb(doc, set);
    }
    case "obj": {
      const { exportObjParts } = await withWasm(import("@rodeo.build/obj"), "obj");
      return encodeParts(exportObjParts(doc, set));
    }
    case "stl": {
      const { exportStlAsciiParts, exportStlBinary, stlMeshes } = await withWasm(import("@rodeo.build/stl"), "stl");
      leftOutPictures(doc, notes, "STL");
      // "ascii" is the text form, which some slicers and scripts want; binary is a fifth of its size
      return version === "ascii" ? encodeParts(exportStlAsciiParts(stlMeshes(doc, set), base)) : exportStlBinary(stlMeshes(doc, set));
    }
    case "ply": {
      const { exportPly } = await withWasm(import("@rodeo.build/ply"), "ply");
      leftOutPictures(doc, notes, "PLY");
      return exportPly(scene3d.modelOf(doc, set, false, true), version as import("@rodeo.build/ply").PlyVersion | undefined);
    }
    case "las": {
      const { exportLas } = await withWasm(import("@rodeo.build/las"), "las");
      leftOutPictures(doc, notes, "LAS");
      return exportLas(scene3d.modelOf(doc, set, false, true));
    }
    case "3mf": {
      const { export3mf } = await withWasm(import("@rodeo.build/3mf"), "3mf");
      const textures = new Map(doc.resources().filter((r) => r.kind === "texture" && r.image).map((r) => [r.index, r.image] as const));
      return export3mf(scene3d.modelOf(doc, set, true), (i) => textures.get(i));
    }
    case "3ds": {
      const { export3ds } = await withWasm(import("@rodeo.build/3ds"), "3ds");
      return export3ds(doc, set);
    }
    case "fbx": {
      leftOutPictures(doc, notes, "FBX");
      const [{ exportFbx }] = await Promise.all([import("@rodeo.build/fbx/write"), withWasm(import("@rodeo.build/fbx/wasm"), "fbx")]);
      return exportFbx(scene3d.modelOf(doc, set, true), undefined, version as import("@rodeo.build/fbx/write").FbxVersion | undefined);
    }
    case "dae": {
      const { colladaModelOf, exportColladaParts } = await withWasm(import("@rodeo.build/collada"), "collada");
      return encodeParts(exportColladaParts(colladaModelOf(scene3d.modelOf(doc, set, true), doc), undefined, version as import("@rodeo.build/collada").ColladaVersion | undefined));
    }
    case "3dm": {
      const [{ export3dm, rhinoTexturesOf }] = await Promise.all([import("@rodeo.build/rhino/write"), withWasm(import("@rodeo.build/rhino/wasm"), "rhino")]);
      const layerNames = new Map(doc.layers().map((l): [string, string] => [l.id, l.name]));
      const rhinoVersion = version as import("@rodeo.build/rhino/write").RhinoVersion | undefined;
      // a Rhino older than 5 has no extrusions, so its file says so
      if (rhinoVersion !== undefined && Number(rhinoVersion) < 5) notes.push(`Rhino ${rhinoVersion} has no extrusion objects: extruded solids are written as meshes`);
      // a drawing read from a Rhino file goes back over that file
      const over = drawing.rhino ? { ...drawing.rhino, every: scene3d.flatOf(doc, set, true) } : undefined;
      try {
        return export3dm({ ...scene3d.modelOf(doc, set, true), textures: rhinoTexturesOf(doc) }, flat, layerNames, await libraries().rhino(), rhinoVersion, over);
      } finally {
        libraries().releaseRhino();
      }
    }
    case "skp": {
      const { exportSkp, wasm } = await withWasm(import("@rodeo.build/skp"), "skp");
      // the SketchUp writer takes the module only once its warm-up has run (skp's write.ts), about a millisecond
      if (wasm.inUse()) wasm.warmHere();
      const skp = exportSkp(doc, set, flat, version as import("@rodeo.build/skp").SkpVersion | undefined);
      if (skp.texturesLeftOut > 0) notes.push(`${counted(skp.texturesLeftOut, "texture")} written as colour`);
      if (skp.textsLeftOut > 0) notes.push(`${counted(skp.textsLeftOut, "text")} left out`);
      return skp.bytes;
    }
    case "step": {
      const [{ exportStep }] = await Promise.all([import("@rodeo.build/step/write"), withWasm(import("@rodeo.build/step"), "step")]);
      leftOutPictures(doc, notes, "STEP");
      const stepVersion = version as import("@rodeo.build/step/write").StepVersion | undefined;
      if (stepVersion === "ap203") notes.push("AP203 has no colours or layers: the solids are written without them");
      return encodeParts(exportStep(scene3d.modelOf(doc, set), false, baseOf(name), undefined, stepVersion).parts);
    }
    case "iges": {
      const [{ exportIges }] = await Promise.all([import("@rodeo.build/step/igesWrite"), withWasm(import("@rodeo.build/step"), "step")]);
      leftOutPictures(doc, notes, "IGES");
      return exportIges(scene3d.modelOf(doc, set), false, baseOf(name)).bytes;
    }
    case "usdz": {
      const { usdScene, usdzPackage } = await withWasm(import("@rodeo.build/usd"), "usd");
      const scene = usdScene(doc, doc.model3d().filter((m) => set.has(m.layerId)), { organization: "layer", combine: false, records: true, textures: true }, base);
      if (scene.texturesLeftOut > 0) notes.push(`${counted(scene.texturesLeftOut, "texture")} written as colour`);
      const files: (readonly [string, Uint8Array])[] = [[`${base}.usda`, encodeParts(scene.parts)], ...scene.files];
      return usdzPackage(files);
    }
    default:
      throw new Error(`Rodeo doesn't write ${id}`);
  }
}
