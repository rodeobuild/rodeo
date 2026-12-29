// Reads any file Rodeo reads into a drawing, without the editor. The format is taken from the file's
// extension, or sniffed from its first bytes when the name says none it reads, and read by the same
// readers the editor uses. Its objects are then placed on a blank drawing (place.ts), or, for a .vwx,
// a Revit and an Archicad file, the drawing is opened or built whole. The result is what the writers,
// the summary and the command line all take. No DOM.

import { archicadDrawing } from "../app/archicadImport.ts";
import { revitCensus, revitDrawing, revitGrids, revitLevels } from "../app/revitImport.ts";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { bytesSource } from "@rodeo.build/vwx/container";
import { type EditSession, openVwx } from "@rodeo.build/vwx";
import { isCompoundFile } from "@rodeo.build/codecs";
import { dxfCodePage, dxfTextDecoder, type DxfDrawing, isBinaryDxf } from "@rodeo.build/dxf/read";
import { parseDxf } from "@rodeo.build/dxf";
import { parseDwg } from "@rodeo.build/dwg/read";
import { parseDgn } from "@rodeo.build/dgn";
import { isDgnV8, readDgnV8 } from "@rodeo.build/dgn/dgnV8";
import { parseSvgFile } from "@rodeo.build/svg";
import { dwfDrawing } from "@rodeo.build/dwf/read";
import { readEmf, readWmf } from "@rodeo.build/emf";
import { isIfcJsonHead, parseAnyIfc } from "@rodeo.build/ifc/read";
import { type MeshFile, nearOrigin, toMap } from "@rodeo.build/vwx/meshFile";
import { jsonModelFormat, xmlModelFormat } from "../import/mesh.ts";
import { decodeText as objText } from "@rodeo.build/format";
import { openPdf, type PdfPage } from "@rodeo.build/pdf/read";
import "../app/pdfCMapFiles.ts";
import { chiefPlanRefusal } from "@rodeo.build/plan";
import { looksLikeRodeo, readEntry, readExtras, readRodeoIndex, readSettings } from "@rodeo.build/vwx/rodeoFile";
import { readerTrapped, readPlainWith, readWith, type RvtRead } from "@rodeo.build/rvt/rvtModel";
import { meshSolids } from "@rodeo.build/acis/solids";
import type { UsdFile } from "@rodeo.build/usd";
import { filesNamed } from "./beside.ts";
import { formatById, formatInfo, formatOfName, zipHoldsOneIfc, zipOneOpenable } from "./formats.ts";
import { libraries } from "./libs.ts";
import { cameInEmpty } from "../app/readerFailure.ts";
import { sniffPackaged } from "./packages.ts";
import { placeDxf, placeMesh, placePage, placeTextures } from "./place.ts";
import { looksLikeMcd, mcdSession } from "@rodeo.build/vwx/mcd";
import type { RhinoPrints } from "@rodeo.build/rhino/rhinoTrip";
import type { HeadlessDrawing, HeadlessSource, ReadOptions, Unit } from "./types.ts";
import { basisFiles } from "../app/basisLoader.ts";
import { dracoWasm } from "../app/dracoLoader.ts";
import { lazWasm } from "../app/lazLoader.ts";
import { movedNote } from "../app/mapOriginOf.ts";
import { withWasm } from "../app/formatWasm.ts";
import { drawingModules, readingModules, startDrawingModules } from "./modules.ts";

/** Receives each step of a read, as a short phrase without its dots. */
type Progress = (step: string) => void;

/** The biggest text DXF read whole (a browser's strings hold about 512 million characters). */
const MAX_WHOLE_DXF = 256 * 1024 * 1024;

/** The millimetres in one of each unit, for the units a file that doesn't say its own is read in. */
const UNIT_MM: Record<Unit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

/** Reads a file the converter reads as a drawing without the editor; throws with a plain reason when it can't. */
export async function readAny(bytes: Uint8Array, name: string, options: ReadOptions = {}): Promise<HeadlessDrawing> {
  const progress: Progress = options.progress ?? (() => {});
  // a Revit family or template has no project geometry to read, so it is refused by its name
  if (/\.(rfa|rte|rft)$/i.test(name)) throw new Error("it's a Revit family or template, whose geometry Rodeo doesn't read: convert a project (.rvt)");
  // a Chief Architect plan is refused by the version its first bytes name (@rodeo.build/plan); any other .plan keeps refuse()
  const chief = chiefPlanRefusal(name, bytes);
  if (chief) throw new Error(chief);
  // a plain .zip with one .ifc in it is that IFC, as an IFC-ZIP is; any other .zip holding one file Rodeo opens is read as that file
  const id = formatOfName(name) ?? sniff(bytes) ?? (/\.zip$/i.test(name) && zipHoldsOneIfc(bytes) ? "ifc" : null);
  if (!id && /\.zip$/i.test(name)) {
    const one = zipOneOpenable(name, bytes);
    // what the zip holds beside it is what the file finds beside it
    if (one) return readAny(one.bytes, one.name, { ...options, sibling: async (name) => one.beside.find((f) => f.name.toLowerCase() === name.toLowerCase())?.data() ?? null });
  }
  if (!id) refuse(name);
  // a drawing's own reader runs in vwx.wasm, so it is waited for; any other file is read while it comes, and placed with it
  if (id === "rodeo" || id === "vwx") await drawingModules(bytes.length);
  else {
    void startDrawingModules();
    await readingModules();
  }
  if (id === "rodeo") return rodeo(bytes, name, progress);
  const drawing = await readFormat(id, bytes, name, options, progress);
  // a file of any format but Vectorworks is kept as the drawing's source, as it was, until the drawing is written
  // in another format; a Vectorworks file is the drawing itself
  return id === "vwx" ? drawing : keep(drawing, id, name, bytes);
}

/** A file read as `id` (not a Rodeo file) by the reader the editor uses for it. */
async function readFormat(id: string, bytes: Uint8Array, name: string, options: ReadOptions, progress: Progress): Promise<HeadlessDrawing> {
  switch (id) {
    case "vwx":
      return { session: openVwx(bytes, name), name, from: id, skipped: {}, notes: [] };
    case "rvt":
      return revit(bytes, name, progress);
    case "pln":
      return archicad(bytes, name, progress);
    case "dwg":
    case "dgn":
    case "dxf":
    case "svg":
    case "hpgl":
    case "dwf":
      return cad(id, bytes, name, options, progress);
    case "pdf":
      return pdf(bytes, name, options, progress);
    case "emf":
    case "wmf":
      return metafile(id, bytes, name, options, progress);
    case "mcd":
      return minicad(bytes, name, progress);
    default:
      return mesh(id, bytes, name, options, progress);
  }
}

/** A MiniCAD 7 drawing (.mcd, 1997): its layers at their scale and the objects packages/vwx/src/mcd.ts reads, made as a drawing. */
function minicad(bytes: Uint8Array, name: string, progress: Progress): HeadlessDrawing {
  progress("Reading the MiniCAD 7 drawing");
  const made = mcdSession(bytes, name);
  const notes = [`MiniCAD 7 drawing: ${made.read.layers.length} layers at their scale, ${made.added} objects made`];
  return { session: made.session, name, from: "mcd", skipped: made.read.skipped, notes };
}

/** A Rodeo file: its drawing opened from the model, and its sources kept as they were (docs/RODEO-FORMAT.md). */
async function rodeo(bytes: Uint8Array, name: string, progress: Progress): Promise<HeadlessDrawing> {
  progress("Reading the Rodeo file");
  const src = bytesSource(bytes);
  const index = await readRodeoIndex(src);
  const session = openVwx(await readEntry(src, index.model), name);
  const sources: HeadlessSource[] = [];
  for (const info of index.manifest.sources) {
    const entry = index.entries.get(info.path);
    if (!entry) throw new Error(`the kept file ${info.name} is missing from the Rodeo file`);
    sources.push({
      id: info.id,
      name: info.name,
      format: info.format,
      role: info.role,
      at: info.at,
      edited: info.edited,
      bytes: await readEntry(src, entry),
      extras: await readExtras(src, index, info),
    });
  }
  // a Rhino file is written back over its own bytes, as a Rhino file read from disk is
  const rhinoFile = sources.find((s) => s.format === "3dm" && s.extras?.["rhino-prints"] !== undefined);
  const rhino = rhinoFile ? { bytes: rhinoFile.bytes, prints: rhinoFile.extras?.["rhino-prints"] as RhinoPrints } : undefined;
  watchEdits(session, sources);
  const settings = await readSettings(src, index);
  return { session, name, from: "rodeo", skipped: {}, notes: [], ...(rhino ? { rhino } : {}), ...(sources.length ? { sources } : {}), ...(settings ? { settings } : {}) };
}

/** A read drawing with the file it came from kept as its one opened source; its Rhino prints are kept with it when it is a Rhino file. */
function keep(drawing: HeadlessDrawing, id: string, name: string, bytes: Uint8Array): HeadlessDrawing {
  const source: HeadlessSource = {
    id: "s1",
    name,
    format: id,
    role: "opened",
    at: new Date().toISOString(),
    edited: false,
    bytes,
    ...(drawing.rhino ? { extras: { "rhino-prints": drawing.rhino.prints } } : {}),
  };
  watchEdits(drawing.session, [source]);
  return { ...drawing, sources: [source] };
}

/** Marks each source edited at the drawing's first edit step: from then on it is no longer written back as it was. */
function watchEdits(session: EditSession, sources: readonly HeadlessSource[]): void {
  if (sources.length === 0) return;
  const off = session.onStep(() => {
    for (const s of sources) s.edited = true;
    off();
  });
}

/** The format of bytes whose name says none the converter reads: a Rodeo file, a PDF, a DWG, a glTF or a packaged format by its first bytes, else null. */
export function sniff(bytes: Uint8Array): string | null {
  if (looksLikeRodeo(bytes)) return "rodeo";
  // a MiniCAD 7 drawing (.mcd, 1997) by its signature (packages/vwx/src/mcd.ts)
  if (looksLikeMcd(bytes)) return "mcd";
  const head = String.fromCharCode(...bytes.subarray(0, 6));
  if (head.startsWith("%PDF")) return "pdf";
  if (head.startsWith("AC10")) return "dwg";
  if (head.startsWith("glTF")) return "glb";
  // a LandXML or CityGML model named .xml, by its root element, and a CityJSON one named .json, by its "type";
  // an IFC-JSON file named .json, by an IFC entity in it (isIfcJsonHead)
  const text = new TextDecoder().decode(bytes.subarray(0, 4096));
  // then the formats Rodeo takes from its packages, by the first bytes each package's spec looks for
  return jsonModelFormat(text) ?? (isIfcJsonHead(text) ? "ifc" : null) ?? xmlModelFormat(text) ?? sniffPackaged(bytes);
}

/** Throws the refusal for a file whose format the converter doesn't read, naming the extensions it does. */
function refuse(name: string): never {
  const dot = name.lastIndexOf(".");
  const kind = dot >= 0 ? `.${name.slice(dot + 1)} files` : "this kind of file";
  const list = formatInfo()
    .flatMap((f) => f.readExtensions)
    .map((e) => `.${e}`)
    .join(", ");
  throw new Error(`Rodeo doesn't read ${kind} (it reads ${list})`);
}

/** A building model's notes, said first when nothing of the building came in (`empty`). */
function emptyNote(empty: boolean, notes: readonly string[]): string[] {
  return empty ? ["no walls, floors or other elements came in", ...notes] : [...notes];
}

/** A Revit project, read through rvt-rs and built into a drawing as the editor builds one (revitImport.ts). */
async function revit(bytes: Uint8Array, name: string, progress: Progress): Promise<HeadlessDrawing> {
  if (!isCompoundFile(bytes)) throw new Error("this isn't a Revit file");
  progress("Loading the Revit reader");
  // the record grids are read in rvt.wasm and the saved meshes in gltf.wasm, as the editor's import worker reads them
  const [rvt] = await Promise.all([libraries().revit(), withWasm(import("@rodeo.build/rvt/wasm"), "rvt").catch(() => undefined), withWasm(import("@rodeo.build/gltf"), "gltf").catch(() => undefined)]);
  let read: RvtRead;
  let grids;
  let levels;
  // the model's IFC text, for holes in walls drawn as bodies (revitDrawing); a model read plain goes without
  let ifc: (() => string) | undefined;
  try {
    read = readWith(rvt, bytes, progress);
    const model = read.model;
    ifc = () => rvt.modelToIfcStep(model);
    // the Grid and Level records' census, read once for both (a second read of the file's records costs as much again)
    const census = revitCensus(rvt, bytes);
    grids = revitGrids(rvt, bytes, progress, census);
    levels = read.model.building_storeys.length ? undefined : revitLevels(rvt, bytes, progress, census);
  } catch (err) {
    if (!readerTrapped(err)) throw err;
    // the trapped reader is spent, and the plain read's model goes without the IFC outlines
    ifc = undefined;
    const again = libraries().revitAgain;
    if (!again) throw new Error("the Revit reader ran out of memory drawing this model's elements from the meshes Revit saved");
    read = readPlainWith(await again(), bytes, progress);
  }
  ifc = releaseBodies(read, ifc);
  const d = revitDrawing(read, name, progress, grids, levels, ifc);
  return { session: openVwx(d.bytes, name), name, from: "rvt", skipped: withFailed(d.skipped, d.written.failed), notes: emptyNote(cameInEmpty(d.written), d.notes) };
}

/**
 * A big model's saved bodies are dropped once its IFC text is taken. rvt-rs's glue gives each of their numbers as a small
 * JavaScript array (dosymep 2025: 1.6 million, 30 MB of glb), and each full collection while they are live costs ~80 ms
 * (the open spent ~2.4 s in those). So the IFC text, which reads the bodies, is made now rather than when a wall's hole
 * asks for it, and the building reads a solid shape only as a truth test (rvtBuilding.ts). The text is the same. A file
 * that never asks for it pays for it here (dosymep 2018, 2020, 2023: 1 to 2 s), which the drop still more than repays.
 * A text that can't be made throws where it would have, when asked.
 */
const BIG_BODIES_BYTES = 16 * 1024 * 1024;
function releaseBodies(read: RvtRead, ifc: (() => string) | undefined): (() => string) | undefined {
  if (!ifc || read.glb.length <= BIG_BODIES_BYTES) return ifc;
  let text: string | undefined;
  let failure: { error: unknown } | undefined;
  try {
    text = ifc();
  } catch (error) {
    failure = { error };
  }
  for (const e of read.model.entities) if (e.solid_shape) e.solid_shape = true;
  return () => {
    if (failure) throw failure.error;
    return text as string;
  };
}

/** An Archicad project, read by ranges and built into a drawing as the editor builds one (archicadImport.ts). */
async function archicad(bytes: Uint8Array, name: string, progress: Progress): Promise<HeadlessDrawing> {
  // the drafting is read with archicad.wasm when it starts, as the editor's import worker reads it
  await withWasm(import("@rodeo.build/archicad"), "archicad");
  const d = await archicadDrawing((offset, length) => Promise.resolve(bytes.subarray(offset, offset + length)), bytes.length, name, progress);
  return { session: openVwx(d.bytes, name), name, from: "pln", skipped: withFailed(d.skipped, d.written.failed), notes: emptyNote(d.reader !== undefined, d.notes) };
}

/** A DWG or DXF drawing: its objects placed on a blank drawing, in millimetres or feet and inches. */
async function cad(id: "dwg" | "dgn" | "dxf" | "svg" | "hpgl" | "dwf", bytes: Uint8Array, name: string, options: ReadOptions, progress: Progress): Promise<HeadlessDrawing> {
  progress("Reading the drawing");
  const notes: string[] = [];
  const unreadable: Record<string, number> = {};
  let drawing: DxfDrawing;
  if (id === "dwg") {
    // read whole in dwg.wasm, as the editor reads it
    await withWasm(import("@rodeo.build/dwg"), "dwg");
    const dwg = await withPictures(options, (images) => parseDwg(bytes, new Map(), images));
    notes.push(`saved by AutoCAD ${dwg.release}`);
    if (dwg.space === "paper") notes.push("read from its paper space, as its model space is empty");
    for (const [type, n] of Object.entries(dwg.unreadable)) unreadable[`unreadable ${type}`] = n;
    drawing = dwg;
  } else if (id === "dgn" && isDgnV8(bytes)) {
    // cadkit gives the drawing as a DXF, which dxf.wasm reads
    await withWasm(import("@rodeo.build/dxf/wasm"), "dxf").catch(() => undefined);
    // a V8 file (an OLE compound file) is read through cadkit-wasm, which loads only for one
    await withWasm(import("@rodeo.build/dgn/wasm"), "dgn");
    const v8 = await readDgnV8(bytes);
    drawing = v8.drawing;
    notes.push(`a MicroStation V8 design file${v8.info.revision !== null ? ` (revision ${v8.info.revision})` : ""}${v8.info.application ? `, saved by ${v8.info.application}` : ""}`);
  } else if (id === "dgn") {
    await withWasm(import("@rodeo.build/dgn/wasm"), "dgn");
    drawing = parseDgn(bytes);
    notes.push("a MicroStation V7 design file");
  } else if (id === "hpgl") {
    drawing = (await withWasm(import("@rodeo.build/hpgl"), "hpgl")).parseHpgl(bytes);
    notes.push("an HP-GL plot file");
  } else if (id === "dwf") {
    // the converter has no sheet layers to place, so the first sheet comes in as the model
    const dwf = (await withWasm(import("@rodeo.build/dwf"), "dwf")).readDwf(bytes);
    drawing = dwfDrawing(dwf, "model");
    notes.push(`a ${dwf.format === "dwfx" ? "DWFx" : "DWF"}${dwf.version ? ` ${dwf.version}` : ""} file`);
    if (dwf.pages.length > 1) notes.push(`its first sheet of ${dwf.pages.length}, "${dwf.pages[0].title}"`);
    if (dwf.threeD) notes.push(`${dwf.threeD} 3D ${dwf.threeD === 1 ? "section" : "sections"} not read`);
    notes.push(...dwf.notes);
  } else if (id === "svg") {
    await withWasm(import("@rodeo.build/svg/wasm"), "svg");
    drawing = await withPictures(options, (images) => parseSvgFile(bytes, images));
  } else {
    await withWasm(import("@rodeo.build/dxf/wasm"), "dxf");
    // read from its bytes, which the module takes whole; a text file too big for one string goes in pieces
    const whole = isBinaryDxf(bytes) || bytes.length <= MAX_WHOLE_DXF;
    drawing = await withPictures(options, (images) => parseDxf(whole ? bytes : dxfPieces(bytes), new Map(), images));
  }
  // a drawing whose model space is empty is read from a sheet's paper space, as the DWG reader does when it has no sheet;
  // the sheet's entities are already in millimetres about its centre
  if (drawing.entities.length === 0) {
    const sheet = drawing.layouts?.find((l) => l.paper.entities.length > 0);
    if (sheet) {
      notes.push("read from its paper space, as its model space is empty");
      drawing = { ...drawing, entities: sheet.paper.entities, mmPerUnit: 1, skipped: { ...drawing.skipped, ...sheet.paper.skipped } };
    }
  }
  if (drawing.solids.length > 0) {
    progress("Meshing the 3D solids");
    drawing = await meshSolids(drawing, () => libraries().occt());
    const simpler = drawing.simplified ?? 0;
    if (simpler > 0) notes.push(`${simpler} ${simpler === 1 ? "solid" : "solids"} simplified to keep the model light`);
  }
  notes.push(id === "dgn" ? "each MicroStation level is a class" : id === "svg" ? "each SVG layer is a class" : id === "hpgl" ? "each pen is a class" : id === "dwf" ? "each DWF layer is a class" : "each AutoCAD layer is a class");
  // the converter is given no external reference files, so those a drawing needs are left out and named
  const missing = drawing.xrefs.filter((x) => !x.found).map((x) => x.name);
  if (missing.length > 0) notes.push(`external references not found: ${missing.join(", ")}`);
  if (drawing.missingImages?.length) notes.push(`pictures not found, drawn as outlines: ${drawing.missingImages.map(baseName).join(", ")}`);
  // a drawing in feet or inches gets the same units, as the editor's import gives it a new drawing
  const units: "mm" | "ftin" = drawing.mmPerUnit === 25.4 || drawing.mmPerUnit === 304.8 ? "ftin" : "mm";
  const s = openVwx(blankDrawing(units));
  progress("Placing the objects");
  await drawingModules(bytes.length);
  const placed = placeDxf(s, designLayer(s), drawing);
  const skipped = { ...placed.skipped, ...unreadable };
  if (placed.count === 0) throw nothingDrawn(skipped);
  return { session: s, name, from: id, skipped, notes };
}

/** A PDF's chosen page, placed at its scale on a blank millimetre drawing. */
async function pdf(bytes: Uint8Array, name: string, options: ReadOptions, progress: Progress): Promise<HeadlessDrawing> {
  progress("Reading the PDF");
  await withWasm(import("@rodeo.build/pdf/wasm"), "pdf");
  const file = await openPdf(bytes);
  const n = options.page ?? 1;
  if (!Number.isInteger(n) || n < 1 || n > file.pages) throw new Error(`the PDF has pages 1 to ${file.pages}`);
  const page = await file.page(n - 1);
  return await fromPage(page, name, "pdf", options.scale ?? 1, file.pages > 1 ? [`page ${n} of ${file.pages}`] : [], progress);
}

/** A metafile's page (an enhanced metafile, or an older .wmf), placed at its scale on a blank millimetre drawing. */
async function metafile(id: "emf" | "wmf", bytes: Uint8Array, name: string, options: ReadOptions, progress: Progress): Promise<HeadlessDrawing> {
  progress("Reading the drawing");
  await withWasm(import("@rodeo.build/emf/wasm"), "emf");
  return await fromPage(id === "wmf" ? readWmf(bytes) : readEmf(bytes), name, id, options.scale ?? 1, [], progress);
}

/**
 * A page of lines, fills and text placed on a blank millimetre drawing, or refused when nothing in it can be drawn.
 * The layer takes the scale the page is placed at, as Import PDF places a page at its layer's: the page's line weights
 * are paper weights, so on the blank drawing's 1:100 layer a page placed at 1:1 drew every line 100 times too thick.
 */
async function fromPage(page: PdfPage, name: string, from: string, scale: number, notes: string[], progress: Progress): Promise<HeadlessDrawing> {
  const s = openVwx(blankDrawing("mm"));
  progress("Placing the objects");
  await drawingModules(0);
  const layer = designLayer(s);
  s.setLayerScale(layer, scale);
  const placed = await placePage(s, layer, page, scale);
  if (placed.count === 0) throw nothingDrawn(placed.skipped);
  return { session: s, name, from, skipped: placed.skipped, notes };
}

/** A 3D model read by its format's reader and placed on a blank millimetre drawing as one model. */
async function mesh(id: string, bytes: Uint8Array, name: string, options: ReadOptions, progress: Progress): Promise<HeadlessDrawing> {
  const base = name.replace(/\.[^.]+$/, "") || (formatById(id)?.name ?? id);
  progress("Reading the model");
  const read = await readModel(id, name, base, bytes, await filesNamed(id, bytes, options.sibling), progress, options);
  const settings = settingsOf(id, read, options);
  // one in a map's coordinates comes to the origin, as the editor brings it (meshImport.ts); a Rhino file goes back over itself
  const model = id === "3dm" ? read : toMap(read, read.tree ? { mm: read.frame?.mm ?? 1, yUp: false } : settings);
  const s = openVwx(blankDrawing("mm"));
  progress("Placing the objects");
  await drawingModules(bytes.length);
  // the pictures the parts show, made one at a time before the drawing changes (a textured model keeps its textures)
  const specs = await placeTextures(model, settings);
  const placed = placeMesh(s, designLayer(s), model, settings, id !== "skp", id !== "3dm", specs);
  if (placed.count === 0) throw nothingDrawn(placed.skipped);
  // a Rhino file is written back over itself, keeping what the drawing hasn't changed as Rhino has it
  const rhino = id === "3dm" ? { bytes, prints: (await import("@rodeo.build/rhino/rhinoTrip")).rhinoPrints(model, { shapesStay: !!placed.skipped["2D object"] }) } : undefined;
  const notes = [...(model.warnings ?? [])];
  const { moved } = model;
  if (moved) notes.push(movedNote(moved));
  return { session: s, name, from: id, skipped: placed.skipped, notes, ...(moved ? { settings: { mapOrigin: { at: moved, whole: true } } } : {}), ...(rhino ? { rhino } : {}) };
}

/** The file read as `id` by the reader the editor uses for it (meshImport.ts readModel); the WebAssembly readers load when first needed. */
export async function readModel(id: string, name: string, base: string, bytes: Uint8Array, files: ReadonlyMap<string, Uint8Array>, progress: Progress, options: ReadOptions): Promise<MeshFile> {
  switch (id) {
    case "obj":
      return (await withWasm(import("@rodeo.build/obj"), "obj")).parseObj(objText(bytes), files, base);
    case "glb":
      return (await withWasm(import("@rodeo.build/gltf"), "gltf")).readGltf(bytes, files, dracoWasm(), basisFiles);
    case "3ds":
      return (await withWasm(import("@rodeo.build/3ds"), "3ds")).parse3ds(bytes, files);
    case "stl":
      return (await withWasm(import("@rodeo.build/stl"), "stl")).parseStl(bytes, base);
    case "ifc":
      progress("Loading the IFC reader");
      // the file's property lines are read in ifc.wasm in one pass (ifcProperties.ts); web-ifc reads the rest
      await withWasm(import("@rodeo.build/ifc/wasm"), "ifc");
      return parseAnyIfc(bytes, await libraries().ifc());
    case "usdz":
      return usdWithFiles(bytes, options);
    case "3dm": {
      progress("Loading the Rhino reader");
      const [{ read3dmAll }, rhino] = await Promise.all([import("@rodeo.build/rhino/read"), libraries().rhino(), withWasm(import("@rodeo.build/rhino/wasm"), "rhino")]);
      // OpenCascade only for a file with breps saved without their render meshes (a Rhino 9 file's)
      try {
        return await read3dmAll(bytes, rhino, name, async () => {
          progress("Meshing the 3D solids");
          const [{ bodyMesher }, { RHINO_MESHING }, occt] = await Promise.all([import("@rodeo.build/brep"), import("@rodeo.build/rhino/rhinoBrep"), libraries().occt()]);
          return bodyMesher(occt, RHINO_MESHING);
        });
      } finally {
        libraries().releaseRhino();
      }
    }
    case "fbx":
      return (await withWasm(import("@rodeo.build/fbx"), "fbx")).parseFbx(bytes);
    case "dae": {
      const { decodeCollada, parseColladaFiles, parseKmz, parseZae } = await withWasm(import("@rodeo.build/collada"), "collada");
      return /\.zae$/i.test(name) ? parseZae(bytes) : /\.kmz$/i.test(name) ? parseKmz(bytes) : parseColladaFiles(decodeCollada(bytes), files);
    }
    case "blend":
      return (await withWasm(import("@rodeo.build/blend"), "blend")).parseBlend(bytes);
    case "ply":
      return (await withWasm(import("@rodeo.build/ply"), "ply")).parsePly(bytes, base, files);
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
    case "u3d":
      return (await withWasm(import("@rodeo.build/u3d"), "u3d")).parseU3d(bytes);
    case "sh3d":
      return (await withWasm(import("@rodeo.build/sh3d"), "sh3d")).readSh3d(bytes, name);
    case "lwo":
      return (await withWasm(import("@rodeo.build/lwo"), "lwo")).readLwo(bytes, name, files);
    case "houdini":
      return (await withWasm(import("@rodeo.build/houdini"), "houdini")).readHoudiniGeo(bytes, name);
    case "rvm":
      return (await withWasm(import("@rodeo.build/rvm"), "rvm")).readRvm(bytes, name);
    case "c4d":
      return (await withWasm(import("@rodeo.build/c4d"), "c4d")).readC4d(bytes, name);
    case "abc":
      return (await withWasm(import("@rodeo.build/alembic"), "alembic")).readAbc(bytes, name);
    case "off":
      return (await withWasm(import("@rodeo.build/off"), "off")).readOff(bytes, name);
    case "ac":
      return (await withWasm(import("@rodeo.build/ac3d"), "ac3d")).readAc3d(bytes, name, files);
    case "x":
      return (await withWasm(import("@rodeo.build/directx"), "directx")).readDirectX(bytes, name, files);
    case "ms3d":
      return (await withWasm(import("@rodeo.build/ms3d"), "ms3d")).readMs3d(bytes, name, files);
    case "vox":
      return (await withWasm(import("@rodeo.build/vox"), "vox")).readVox(bytes, name);
    case "3dtiles":
      return (await withWasm(import("@rodeo.build/3dtiles"), "3dtiles")).readTiles3dFile(bytes, name, undefined, dracoWasm());
    case "i3s":
      return nearOrigin(await (await withWasm(import("@rodeo.build/i3s"), "i3s")).readI3sFile(bytes, name, dracoWasm()));
    case "gdtf":
      return (await withWasm(import("@rodeo.build/gdtf"), "gdtf")).parseGdtf(bytes).mesh;
    case "mvr":
      return (await import("@rodeo.build/mvr")).mvrMesh(bytes);
    case "ndw":
      return (await withWasm(import("@rodeo.build/allplan"), "allplan")).parseAllplan(bytes);
    case "skp":
      return (await withWasm(import("@rodeo.build/skp"), "skp")).parseSkp(bytes);
    case "step":
    case "iges":
    case "brep": {
      progress("Loading the STEP and IGES reader");
      const [{ readStep, readIges, readBrep }] = await Promise.all([import("@rodeo.build/step/read"), withWasm(import("@rodeo.build/step/wasm"), "step"), withWasm(import("@rodeo.build/brep"), "brep")]);
      const load = () => libraries().occtFresh();
      if (id === "brep") return readBrep(bytes, load);
      return id === "step" ? readStep(bytes, load) : readIges(bytes, load);
    }
    case "sat": {
      progress("Loading the OpenCascade reader");
      const [{ parseSat }] = await Promise.all([import("@rodeo.build/acis/satFile"), withWasm(import("@rodeo.build/acis"), "acis")]);
      return parseSat(bytes, () => libraries().occtFresh());
    }
    case "wrl":
      return (await withWasm(import("@rodeo.build/vrml"), "vrml")).parseVrml(bytes, files, name);
    case "scad": {
      const [{ parseScad }, { scadBooleans }, { loadCsgWasm }] = await Promise.all([import("@rodeo.build/scad"), import("../app/scadBooleans.ts"), import("../app/csgWasm.ts")]);
      await loadCsgWasm();
      return parseScad(bytes, scadBooleans);
    }
    case "amf":
      return (await withWasm(import("@rodeo.build/amf"), "amf")).parseAmf(bytes);
    // a survey's or a city's model, moved from its map's coordinates to lie about the origin
    case "landxml":
      return nearOrigin((await withWasm(import("@rodeo.build/landxml"), "landxml")).parseLandXml(new TextDecoder().decode(bytes)));
    case "citygml":
      return nearOrigin((await withWasm(import("@rodeo.build/citygml"), "citygml")).parseCityGml(new TextDecoder().decode(bytes)));
    case "cityjson":
      return nearOrigin((await withWasm(import("@rodeo.build/cityjson"), "cityjson")).parseCityJson(new TextDecoder().decode(bytes)));
    case "gbxml": {
      const { decodeGbXml, parseGbXml } = await withWasm(import("@rodeo.build/gbxml"), "gbxml");
      return nearOrigin(parseGbXml(decodeGbXml(bytes)));
    }
    case "las": {
      // a .laz (and a COPC file) is decoded first, with laz-perf (@rodeo.build/las), whose WebAssembly the editor locates
      const [{ readLasFile }, { cloudToMeshFile }] = await Promise.all([withWasm(import("@rodeo.build/las"), "las"), import("@rodeo.build/vwx/pointcloud")]);
      return nearOrigin(cloudToMeshFile(await readLasFile(bytes, lazWasm())));
    }
    case "e57": {
      const [{ parseE57 }, { cloudToMeshFile }] = await Promise.all([withWasm(import("@rodeo.build/e57"), "e57"), import("@rodeo.build/vwx/pointcloud")]);
      return nearOrigin(cloudToMeshFile(parseE57(bytes)));
    }
    // text clouds: PTX (scans through their matrices), PTS and XYZ, metres
    case "ptx":
    case "pts":
    case "xyz": {
      const [ptx, { cloudToMeshFile }] = await Promise.all([import("@rodeo.build/ptx"), import("@rodeo.build/vwx/pointcloud")]);
      const cloud = id === "ptx" ? ptx.parsePtx(bytes) : id === "pts" ? ptx.parsePts(bytes) : ptx.parseXyz(bytes);
      return nearOrigin(cloudToMeshFile(cloud));
    }
    case "cad": {
      progress("Loading the CAD reader");
      const [{ readNative }, { meshJobs }] = await Promise.all([import("@rodeo.build/mcad/read"), import("@rodeo.build/vwx/parasolid"), withWasm(import("@rodeo.build/mcad"), "mcad")]);
      // a Solid Edge part's Parasolid transmit streams, meshed where the Parasolid mesher runs
      const xt = libraries().xt;
      const meshXt = xt ? async (streams: readonly Uint8Array[]) => meshJobs(streams.map((s, id) => ({ id, xt: s })), await xt()).map((r) => r.triangles) : undefined;
      return readNative(bytes, name, libraries().convertCad, () => libraries().occtFresh(), meshXt);
    }
    default:
      throw new Error(`Rodeo doesn't read ${id}`);
  }
}

/**
 * The units and up axis a 3D file is placed with. OBJ, 3DS, STL, PLY, Alembic, OFF, AC3D, DirectX, MilkShape 3D and
 * MagicaVoxel don't say theirs, so the options give them (OBJ, Alembic, OFF, AC3D, DirectX and MilkShape 3D are metres
 * with y up, STL millimetres with z up, 3DS, PLY and MagicaVoxel
 * metres with z up);
 * a USD file says its own; the rest say theirs, or are glTF's metres with y up.
 */
function settingsOf(id: string, model: MeshFile, options: ReadOptions): { mm: number; yUp: boolean } {
  switch (id) {
    case "obj":
    case "abc":
    case "off":
    case "ac":
    case "x":
    case "ms3d":
      return { mm: UNIT_MM[options.units ?? "m"], yUp: options.yUp ?? true };
    case "3ds":
    case "ply":
    case "vox":
      return { mm: UNIT_MM[options.units ?? "m"], yUp: options.yUp ?? false };
    case "stl":
      return { mm: UNIT_MM[options.units ?? "mm"], yUp: options.yUp ?? false };
    case "usdz": {
      const usd = model as UsdFile;
      return { mm: usd.metersPerUnit * 1000, yUp: usd.upAxis === "Y" };
    }
    default:
      return model.frame ?? { mm: 1000, yUp: true };
  }
}

/** The id of the drawing's first design layer, where the readers put what they read. */
function designLayer(s: EditSession): string {
  const layer = s.doc.layers().find((l) => l.kind === "design");
  if (!layer) throw new Error("the drawing has no design layer");
  return layer.id;
}

/**
 * A drawing read with the pictures it names that lie beside it. It is read once with none; when it names pictures
 * and the options can find files beside the input, those found are given and it is read again (so a drawing with
 * no pictures, or none of whose pictures are there, is read once).
 */
async function withPictures<D extends { readonly missingImages?: readonly string[] }>(
  options: ReadOptions,
  read: (images: ReadonlyMap<string, Uint8Array>) => D,
): Promise<D> {
  const first = read(new Map());
  if (!options.sibling || !first.missingImages?.length) return first;
  const images = new Map<string, Uint8Array>();
  for (const file of first.missingImages) {
    const key = baseName(file).toUpperCase();
    if (key === "" || images.has(key)) continue;
    const bytes = await options.sibling(baseName(file));
    if (bytes) images.set(key, bytes);
  }
  return images.size > 0 ? read(images) : first;
}

/**
 * A USD file read with the other files it names that lie beside it, its pictures and the layers it references. A binary
 * layer's names are packed, so the reader says which it missed; a layer found may name more, so it is asked again.
 */
async function usdWithFiles(bytes: Uint8Array, options: ReadOptions): Promise<MeshFile> {
  const usd = await withWasm(import("@rodeo.build/usd"), "usd");
  let read = usd.parseUsd(bytes);
  if (!options.sibling) return read;
  const files = new Map<string, Uint8Array>();
  const asked = new Set<string>();
  for (let more = true; more; ) {
    more = false;
    for (const name of read.missingFiles ?? []) {
      if (asked.has(name)) continue;
      asked.add(name);
      const found = await options.sibling(baseName(name));
      if (!found) continue;
      files.set(name, found);
      more = true;
    }
    if (more) read = usd.parseUsd(bytes, files);
  }
  return read;
}

/** A path's last part, by either kind of slash. */
function baseName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? "").trim();
}

/**
 * A DXF file's text in pieces: UTF-8 when the bytes are valid UTF-8, else Windows-1252, as the editor reads
 * it (app/fileio.ts). Each piece is decoded from a slice of the bytes, so a file bigger than a string can
 * hold is read without its text ever being one string.
 */
function dxfPieces(bytes: Uint8Array): Generator<string> {
  // not UTF-8: a drawing before AutoCAD 2007, in the code page its header names
  return decodePieces(bytes, isUtf8(bytes) ? "utf-8" : (dxfCodePage(bytes) ?? "windows-1252"));
}

/** True when the bytes are valid UTF-8, read a slice at a time. */
function isUtf8(bytes: Uint8Array): boolean {
  try {
    for (const _piece of decodePieces(bytes, "utf-8")) void _piece;
    return true;
  } catch {
    return false;
  }
}

/** The bytes decoded a slice at a time, in one encoding. */
function* decodePieces(bytes: Uint8Array, encoding: string): Generator<string> {
  const decoder = dxfTextDecoder(encoding, encoding === "utf-8");
  const SLICE = 8 * 1024 * 1024;
  for (let at = 0; at < bytes.length; at += SLICE) yield decoder.decode(bytes.subarray(at, at + SLICE), { stream: true });
  yield decoder.decode();
}

/** A reader's skipped counts with what the writer couldn't make, each as "couldn't make <kind>". */
function withFailed(skipped: Record<string, number>, failed: Record<string, number>): Record<string, number> {
  const out = { ...skipped };
  for (const [kind, n] of Object.entries(failed)) out[`couldn't make ${kind}`] = n;
  return out;
}

/** The error for a file whose drawing holds nothing Rodeo can draw, naming what the reader left out. */
function nothingDrawn(skipped: Record<string, number>): Error {
  const left = Object.entries(skipped)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => `${kind} ${n}`);
  return new Error(`there's nothing in it Rodeo can draw${left.length ? ` (left out: ${left.join(", ")})` : ""}`);
}
