// File > Import DXF… and Import DWG…: reads a DXF or DWG drawing and places its objects on the
// active layer, as one undo step. Each DXF or DWG layer becomes a class of the same name (an
// existing one is reused; a new one is hidden when its layer is off or frozen), the objects are
// grouped and the group is selected and zoomed to (the 3D surfaces in a group of their own, so plan
// shows them too). Objects keep their colour (the palette's
// nearest), weight and, in a drawing that has a line type to copy, their line type; solid hatches
// are filled and patterned ones are their strokes; 3D faces and meshes are filled meshes, and so
// are 3D solids, regions and bodies, which OpenCascade meshes (@rodeo.build/acis/solids). The parsing and
// the geometry are in packages/dxf/src/read.ts and packages/dwg/src/read.ts (which hands its objects to the same walker);
// this module does the session work and the summary. A drawing's external references
// (xrefs) are drawn from the files given for them: when one is not found, the user is asked for the
// files first (withXrefs).

import type { Attributes, NewShape } from "@rodeo.build/vwx";
import type { Pt } from "@rodeo.build/vwx/types";
import { letGoOfIdleMemory } from "@rodeo.build/format";
import { parseDgn } from "@rodeo.build/dgn";
import { isDgnV8, readDgnV8 } from "@rodeo.build/dgn/dgnV8";
import { parseSvgFile } from "@rodeo.build/svg";
import { parseHpgl } from "@rodeo.build/hpgl";
import { parseDwf } from "@rodeo.build/dwf";
import { dwgSource, dxfXrefSourceFor, parseDwg, xrefSourceFor, type DwgDrawing } from "@rodeo.build/dwg/read";
import { tJoined } from "./i18n.ts";
import { occtLib, releaseOcct } from "./occtLib.ts";
import { meshSolids } from "@rodeo.build/acis/solids";
import {
  dxfPlacements,
  dxfSource,
  type DxfXref,
  parseDxf,
  type DxfDrawing,
  type DxfShape,
  type DxfMesh,
  type DxfPlacement,
  type DxfStyle,
  type XrefSource,
} from "@rodeo.build/dxf/read";
import { attempt, fitToPage, selectionBounds, setActiveClass, setActiveLayer, setEditGroup, zoomToSelection } from "./commands.ts";
import { drawingIsEmpty, earlierMap, keepMap, movedFrom } from "./mapOrigin.ts";
import { mapPlace } from "@rodeo.build/vwx/meshFile";
import { h, nextPaint } from "./dom.ts";
import { fileIn } from "./ext.ts";
import { withWasm } from "./formatWasm.ts";
import { formatWarmed, noteFormatOpened, warmFormat } from "./formatWarm.ts";
import { pictureOf, type Picture } from "./images.ts";
import { WASM_MIN_ENTITY_BYTES } from "@rodeo.build/dxf";
import { setLayerProps } from "./raster/layerProps.ts";
import { needsCanvas, pictureCanvas, pictureFit, pictureOpacity, pictureShow, type PictureFit } from "@rodeo.build/vwx/pictureFit";
import { pickDgn, pickDwf, pickHpgl, pickSvg, pickDrawingFiles, pickDwg, pickDxf, readDxfText, type PickedDxf, type PickedFile } from "./fileio.ts";
import { keepAttributes, keepXdata, placeGroups, placeLights } from "./dxfExtras.ts";
import { placeLayoutSheets } from "./dxfLayouts.ts";
import { classRefsOf } from "./classRefs.ts";
import { addGradientFilled } from "./buildingWrite.ts";
import { lineStyles } from "./lineStyles.ts";
import { showLoading } from "./loading.ts";
import { showDialog } from "./menubar.ts";
import { colorMatcher, commitPage } from "./pdfImport.ts";
import { fillRingGroups } from "@rodeo.build/dxf/fillRings";
import { scaleFaces } from "@rodeo.build/dxf/scaleFaces";
import { pdfFilesIn, underlayPages, type PlacedUnderlay } from "./underlayPages.ts";
import { entityHeights, placeRaised, type Raised } from "../import/dxfHeights.ts";
import { placeSolidSymbols } from "../import/dxfSolidSymbols.ts";
import type { Scene } from "./scene.ts";
import { store } from "./state.ts";
import { errorMessage, toast } from "./toast.ts";
import type { View } from "./view.ts";

/** Pen weight units (mils) per millimetre. */
const MILS_PER_MM = 1000 / 25.4;

/** How an import may find the files of the external references a drawing needs. */
export interface ImportOptions {
  /** the other drawing files dropped with this one: a reference one of them is the file of is taken from it, without asking */
  readonly siblings?: readonly File[];
  /** false for an import that cannot ask (an agent's): the references not found are left out, and the toast names them */
  readonly ask?: boolean;
}

/** An external reference as its drawing names it, which is what a file is matched to. */
type XrefRef = Pick<DxfXref, "name" | "path">;

/** File > Import DXF…: asks for a .dxf file and imports it into the active layer; `imported` is told the file once it is read in. */
export async function importDxfFile(scene: Scene, view: View, imported?: (file: File) => void): Promise<void> {
  if (!readyToImport("DXF")) return;
  let picked: PickedDxf | null;
  // dxf.wasm warmed while the user chooses (formatWarm.ts), so even a small file is read in it from the first
  void warmFormat("dxf");
  try {
    picked = await pickDxf();
  } catch (err) {
    toast(`Could not open the file: ${errorMessage(err)}`);
    return;
  }
  if (!picked) return;
  await importDxfText(picked.file, picked.text, picked.name, scene, view, {});
  imported?.(picked.file instanceof File ? picked.file : new File([picked.file], picked.name));
}

/** A .dxf file dropped on the window: imported into the active layer like File > Import DXF…. */
export async function importDroppedDxf(file: File, scene: Scene, view: View, options: ImportOptions = {}): Promise<void> {
  if (!readyToImport("DXF")) return;
  let text: string[];
  try {
    text = await readDxfText(file);
  } catch (err) {
    toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    return;
  }
  await importDxfText(file, text, file.name, scene, view, options);
}

/** File > Import DWG…: asks for a .dwg file and imports it into the active layer; `imported` is told the file once it is read in. */
export async function importDwgFile(scene: Scene, view: View, imported?: (file: File) => void): Promise<void> {
  if (!readyToImport("DWG")) return;
  let picked: PickedFile | null;
  let bytes: Uint8Array;
  try {
    // dwg.wasm fetched and compiled while the user chooses (formatWarm.ts)
    void warmFormat("dwg");
    picked = await pickDwg();
    if (!picked) return;
    bytes = new Uint8Array(await picked.file.arrayBuffer());
  } catch (err) {
    toast(`Could not open the file: ${errorMessage(err)}`);
    return;
  }
  await importDwgBytes(bytes, picked.name, scene, view, {});
  imported?.(picked.file instanceof File ? picked.file : new File([picked.file], picked.name));
}

/** File > Import DGN… and Import SVG…: asks for a MicroStation .dgn or an SVG file and imports it into the active layer, as Import DWG… does a .dwg. */
export async function importDgnFile(scene: Scene, view: View, imported?: (file: File) => void, kind: "DGN" | "SVG" | "HPGL" | "DWF" = "DGN"): Promise<void> {
  if (!readyToImport(kind)) return;
  let picked: PickedFile | null;
  let bytes: Uint8Array;
  try {
    // the reader's module fetched and compiled while the user chooses (formatWarm.ts; DGN has none to fetch)
    if (kind !== "DGN") void warmFormat(kind.toLowerCase());
    picked = await (kind === "SVG" ? pickSvg() : kind === "HPGL" ? pickHpgl() : kind === "DWF" ? pickDwf() : pickDgn());
    if (!picked) return;
    bytes = new Uint8Array(await picked.file.arrayBuffer());
  } catch (err) {
    toast(`Could not open the file: ${errorMessage(err)}`);
    return;
  }
  await importDwgBytes(bytes, picked.name, scene, view, {});
  imported?.(picked.file instanceof File ? picked.file : new File([picked.file], picked.name));
}

/** Whether a binary drawing file is a MicroStation design file, which comes in as a DWG does. */
export function isDgnName(name: string): boolean {
  return /\.dgn$/i.test(name);
}

/** Whether a drawing file is an HP-GL or HP-GL/2 plot file, which comes in as a DWG does. */
export function isHpglName(name: string): boolean {
  return /\.(plt|hpgl|hpg|hgl)$/i.test(name);
}

/** Whether a drawing file is an Autodesk DWF or DWFx sheet set, each sheet of which comes in as a DWG's layout does. */
export function isDwfName(name: string): boolean {
  return /\.dwfx?$/i.test(name);
}

/** Whether a drawing file is an SVG picture (or a gzipped one), which comes in as a DWG does. */
export function isSvgName(name: string): boolean {
  return /\.svgz?$/i.test(name);
}

/** What a drawing file read through readBinary is called, in messages and the undo step. */
function binaryKind(name: string): "DWG" | "DGN" | "SVG" | "HPGL" | "DWF" {
  return isDgnName(name) ? "DGN" : isSvgName(name) ? "SVG" : isHpglName(name) ? "HPGL" : isDwfName(name) ? "DWF" : "DWG";
}

/**
 * V8 design files read ahead of readBinary, which is synchronous: their reader (cadkit-wasm) loads
 * asynchronously, so readDwg reads them first and readBinary takes the drawing from here.
 */
const dgnV8Reads = new WeakMap<Uint8Array, DwgDrawing>();

/** Reads a V8 design file's bytes ahead of readBinary (a V7 file is read by readBinary itself), the loading bar showing meanwhile. */
async function readDgnAhead(bytes: Uint8Array, name: string): Promise<void> {
  if (!isDgnV8(bytes) || dgnV8Reads.has(bytes)) return;
  const done = showLoading(`Reading ${name}…`);
  try {
    await nextPaint();
    // cadkit gives a V8 drawing as a DXF, which dxf.wasm reads
    await withWasm(import("@rodeo.build/dxf"), "dxf").catch(() => undefined);
    const { drawing } = await readDgnV8(bytes);
    dgnV8Reads.set(bytes, { ...drawing, release: "MicroStation V8", space: "model", unreadable: {} });
  } finally {
    done();
  }
}

/**
 * A binary drawing file's bytes read into the walk's drawing: a DWG by the DWG reader, with the external
 * references given; a MicroStation V7 DGN by the DGN reader (@rodeo.build/dgn), which has no references and
 * only a model space. A V8 DGN is refused there, with what to do instead. `images` are the pictures given with
 * the file (an SVG's `image` elements and a DWG's IMAGEs look theirs up there, by upper-case file name).
 */
function readBinary(bytes: Uint8Array, name: string, xrefs?: ReadonlyMap<string, XrefSource>, images?: ReadonlyMap<string, Uint8Array>): DwgDrawing {
  // an SVG's lines, shapes, text and pictures, by the SVG reader (@rodeo.build/svg: svg.wasm once readDwg has handed it
  // over, read.ts otherwise, the same drawing either way); a .svgz is gzipped
  if (isSvgName(name)) return { ...parseSvgFile(bytes, images), release: "SVG", space: "model", unreadable: {} };
  // a plotter's pen strokes, in plotter units, each pen a layer (@rodeo.build/hpgl)
  if (isHpglName(name)) return { ...parseHpgl(bytes), release: "HP-GL", space: "model", unreadable: {} };
  // a DWF's or DWFx's sheets, each a layout placed as a sheet layer (@rodeo.build/dwf)
  if (isDwfName(name)) return { ...parseDwf(bytes), release: "DWF", space: "model", unreadable: {} };
  if (!isDgnName(name)) return parseDwg(bytes, xrefs, images);
  // a V8 file was read ahead by readDwg (readDgnAhead)
  const v8 = dgnV8Reads.get(bytes);
  if (v8) return v8;
  return { ...parseDgn(bytes), release: "MicroStation V7", space: "model", unreadable: {} };
}

/**
 * How a DWG xref file of the drawing `name` is read: for a DWG drawing, by dwg's xrefSourceFor (dwg.wasm's cache, when
 * parseDwg will read the drawing in the module); for the other drawings readBinary reads (SVG, HP-GL, DWF, DGN), none of
 * which read xrefs there, by dwgSource.
 */
function dwgSourceFor(bytes: Uint8Array, name: string): (file: Uint8Array) => XrefSource {
  if (isSvgName(name) || isHpglName(name) || isDwfName(name) || isDgnName(name)) return dwgSource;
  return (file) => xrefSourceFor(file, bytes);
}

/**
 * How a DXF xref file of the drawing `name` is read: for a DWG drawing, as one string by dwg's dxfXrefSourceFor (dwg.wasm's
 * cache of DXF files when parseDwg will read the drawing in the module; else dxfSource, which keeps the file, so the module
 * can read the drawing with it: a source read from pieces of text has no file, and the drawing stays in the TypeScript);
 * a binary DXF, text too long for one string, and the other drawings readBinary reads, by dxfSource of the pieces.
 */
function dxfSourceFor(bytes: Uint8Array, name: string): (text: string[]) => XrefSource {
  if (isSvgName(name) || isHpglName(name) || isDwfName(name) || isDgnName(name)) return dxfSource;
  return (text) => (isBinaryText(text) || text.reduce((n, piece) => n + piece.length, 0) > MAX_JOINED ? dxfSource(text) : dxfXrefSourceFor(text.join(""), bytes));
}

/** A .dwg file dropped on the window: imported into the active layer like File > Import DWG…. */
export async function importDroppedDwg(file: File, scene: Scene, view: View, options: ImportOptions = {}): Promise<void> {
  if (!readyToImport(binaryKind(file.name))) return;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    return;
  }
  await importDwgBytes(bytes, file.name, scene, view, options);
}

/** Imports a DWG file's bytes into the active layer, with the external references it needs; the outcome is shown in the selection and a toast. */
export async function importDwgBytes(bytes: Uint8Array, name: string, scene: Scene, view: View, options: ImportOptions = {}): Promise<void> {
  if (!readyToImport(binaryKind(name))) return;
  const images = await siblingImages(options.siblings);
  const drawing = await readDwg(bytes, name, images);
  if (!drawing) return;
  const read = await withXrefs(drawing, name, (xrefs) => readBinary(bytes, name, xrefs, images), options, dxfSourceFor(bytes, name), dwgSourceFor(bytes, name));
  if (read) await placeDwg(await withSolids(read.drawing, name), bytes, name, scene, view, read.missing, options.siblings);
}

/**
 * File > Open of a .dwg, or one dropped with no drawing open: read first, so a file that cannot be
 * read leaves no empty drawing behind, then imported into the new drawing `fresh` opens.
 */
export async function openDwgBytes(bytes: Uint8Array, name: string, fresh: () => Promise<void>, scene: Scene, view: View, options: ImportOptions = {}): Promise<void> {
  const images = await siblingImages(options.siblings);
  const drawing = await readDwg(bytes, name, images);
  if (!drawing) return;
  // the references are asked for before the new drawing opens, so Cancel opens nothing
  const read = await withXrefs(drawing, name, (xrefs) => readBinary(bytes, name, xrefs, images), options, dxfSourceFor(bytes, name), dwgSourceFor(bytes, name));
  if (!read) return;
  const meshed = await withSolids(read.drawing, name);
  const before = store.session;
  await fresh();
  if (!store.session || store.session === before) return;
  if (readyToImport(binaryKind(name))) await placeDwg(meshed, bytes, name, scene, view, read.missing, options.siblings);
}

/** A DWG file's bytes read, or null when they cannot be (and a toast says why). */
async function readDwg(bytes: Uint8Array, name: string, images?: ReadonlyMap<string, Uint8Array>): Promise<DwgDrawing | null> {
  try {
    if (isDgnName(name)) {
      // a DGN reads in dgn.wasm once it has started (parseDgn, below, and a V8 file's meshes and views)
      await withWasm(import("@rodeo.build/dgn"), "dgn");
      await readDgnAhead(bytes, name);
    }
    // HP-GL reads in hpgl.wasm once it has started (parseHpgl, below, then runs there)
    if (isHpglName(name)) await withWasm(import("@rodeo.build/hpgl"), "hpgl");
    // a DWF or DWFx reads in dwf.wasm once it has started (parseDwf, below, then runs there)
    if (isDwfName(name)) await withWasm(import("@rodeo.build/dwf"), "dwf");
    // an SVG big enough for svg.wasm to be worth fetching reads there (a 1.5 MB file in 250 ms against 533)
    if (isSvgName(name) && bytes.length >= SVG_MODULE_BYTES) await withWasm(import("@rodeo.build/svg"), "svg");
    // a DWG reads whole in dwg.wasm (about three times faster from AutoCAD 2004 on), fetched the first time, or by the
    // TypeScript if it doesn't start
    if (!isSvgName(name) && !isHpglName(name) && !isDwfName(name) && !isDgnName(name)) await withWasm(import("@rodeo.build/dwg"), "dwg");
    return await whileShown(name, bytes.length, () => readBinary(bytes, name, undefined, images));
  } catch (err) {
    toast(`Could not read ${name}: ${errorMessage(err)}`);
    fileIn(bytes, name, errorMessage(err));
    return null;
  }
}

async function placeDwg(drawing: DwgDrawing, bytes: Uint8Array, name: string, scene: Scene, view: View, missing: readonly string[], siblings?: readonly File[]): Promise<void> {
  // a sheet with nothing in model space is read from its paper space, and the toast says so
  const from = drawing.space === "paper" ? " from its paper space" : "";
  // the pictures it shows (an SVG's images, given beside it or inside it)
  takePictures(drawing, siblings);
  const pictures = await fitPictures(drawing, await decodePictures(drawing));
  const views = await namedViewsOf(drawing);
  const placed = await placedUnderlays(drawing, siblings);
  if (await whileShown(name, bytes.length, () => placeDrawing(withoutOutlines(drawing, placed), name, `Import ${binaryKind(name)}`, scene, view, from, missing, pictures, views, null, placed))) fileIn(bytes, name);
  if (drawing.missingImages?.length) {
    const n = drawing.missingImages.length;
    toast(`${n === 1 ? "A picture" : `${n} pictures`} not found, drawn as ${n === 1 ? "its outline" : "outlines"}: drop the ${binaryKind(name)} with ${drawing.missingImages.map((f) => f.split(/[\\/]/).pop() ?? f).join(", ")}.`, "info");
  }
  underlayNote(drawing, placed);
}

/** What saves a drawing's named views (a DXF's VIEW table) as saved views, loaded only when it has some. */
async function namedViewsOf(drawing: DxfDrawing): Promise<NamedViews | null> {
  const named = drawing.views ?? [];
  if (!named.length) return null;
  const { placeNamedViews } = await import("./rhinoLayouts.ts");
  return (at) => placeNamedViews(at ? named.map((v) => ({ ...v, location: offMap(v.location, at), target: v.target && offMap(v.target, at) })) : named);
}

/** Saves a drawing's named views as saved views, off the map when the drawing was moved from `at` (metres); how many. */
type NamedViews = (at: readonly [number, number] | null) => number;

/** A point (millimetres) as it stands once the drawing is moved from `at` on the map (metres) to its origin. */
const offMap = (p: readonly [number, number, number], at: readonly [number, number]): [number, number, number] => [p[0] - at[0] * 1000, p[1] - at[1] * 1000, p[2]];

/**
 * A drawing with 3D in a map's coordinates, moved to the origin, where 3D is exact, or any beside an earlier import from
 * the same map, moved by as much as that one was. `ids` is what came in; where it was on the map (metres), or null left there.
 */
function bringNear(drawing: DxfDrawing, ids: readonly string[], drawn: boolean, scene: Scene, undo: string): readonly [number, number] | null {
  const has3d = drawing.meshes.length > 0 || !!drawing.solidSymbols?.length;
  const known = earlierMap(drawn);
  if (!has3d && !known) return null;
  const b = selectionBounds(scene);
  const at = b && mapPlace([b.x0, b.y0, b.x1, b.y1], known);
  if (!at || (!has3d && at !== known)) return null;
  return attempt(undo, (s) => s.followOn(() => s.moveObjects([...ids], -at[0] * 1000, -at[1] * 1000))) ? at : null;
}

/** A drawing's layouts with what their viewports look at moved from `at` on the map (metres), as the model was. */
function layoutsOffMap(drawing: DxfDrawing, [e, n]: readonly [number, number]): DxfDrawing {
  const off = <P extends { readonly x: number; readonly y: number }>(p: P): P => ({ ...p, x: p.x - e * 1000, y: p.y - n * 1000 });
  return {
    ...drawing,
    layouts: drawing.layouts?.map((l) => ({ ...l, viewports: l.viewports.map((v) => ({ ...v, at: off(v.at), ...(v.view3d ? { view3d: { ...v.view3d, target: off(v.view3d.target) } } : {}) })) })),
  };
}

/** SVG files from this many bytes up are read by svg.wasm (smaller ones read as fast in read.ts). */
const SVG_MODULE_BYTES = 256_000;

/** Files from this many bytes up show the loading bar while they are read and while they are placed. */
const SLOW_BYTES = 2_000_000;

/**
 * `work`'s result, the loading bar showing over the drawing meanwhile when the file of `bytes` is
 * big enough for the wait to be noticed. The work is synchronous, so the bar is painted first.
 */
async function whileShown<T>(name: string, bytes: number, work: () => T): Promise<T> {
  if (bytes < SLOW_BYTES) return work();
  const done = showLoading(`Reading ${name}…`);
  try {
    // what an earlier step read with has its memory back first (a big file's reader keeps hundreds of MB)
    await letGoOfIdleMemory();
    await nextPaint();
    return work();
  } finally {
    done();
  }
}

/** True when there is a drawing and an active layer to import into; otherwise says why. */
function readyToImport(kind: "DXF" | "DWG" | "DGN" | "SVG" | "HPGL" | "DWF"): boolean {
  if (!store.session) {
    toast(`Open a drawing before importing a ${kind} file.`, "info");
    return false;
  }
  if (store.activeLayerId === null) {
    toast(`Choose a layer to import the ${kind} file into.`, "info");
    return false;
  }
  return true;
}

/** The most characters of DXF text joined into one string for dxf.wasm (a browser's strings hold about 512 million). */
const MAX_JOINED = 256 * 1024 * 1024;

/** What reads a DXF file's text pieces (dxfReaderFor): the drawing, with the xref sources given, and an xref DXF file's source read the same way. */
interface DxfReader {
  read(xrefs: ReadonlyMap<string, XrefSource>, images: ReadonlyMap<string, Uint8Array>): DxfDrawing;
  source(text: string[]): XrefSource;
}

/**
 * What reads a DXF file's text pieces: dxf.wasm on the text joined into one string, for a file that could have a cold
 * module's gate (WASM_MIN_ENTITY_BYTES, 88 KB of ENTITIES: a smaller file is no bigger than that, so it is read in TypeScript
 * without fetching the module), or any size once the module is warmed (formatWarm.ts: a picker or a drag warmed it, and
 * its gate then reads from 0 bytes of ENTITIES), that is not binary (a binary file's pieces are its bytes as Windows-1252) and
 * fits one string; read.ts's parseDxf on the pieces otherwise. The same drawing either way. Its xref DXF files are read the
 * same way: in the module (xrefSourceFor, read once there for the read with them) beside a drawing it reads, else read.ts's
 * dxfSource.
 */
async function dxfReaderFor(bytes: number, text: string[]): Promise<DxfReader> {
  const chars = text.reduce((n, piece) => n + piece.length, 0);
  // not warmed: the module is fetched only for a file as big as the cold gate's smallest ENTITIES section could be (the
  // module's parseDxf then applies the gate itself, on the ENTITIES size), so a smaller cold read stays in TypeScript
  if ((!formatWarmed("dxf") && bytes < WASM_MIN_ENTITY_BYTES) || chars > MAX_JOINED || isBinaryText(text)) {
    return { read: (xrefs, images) => parseDxf(text, xrefs, images), source: (t) => dxfSource(t) };
  }
  const dxf = await withWasm(import("@rodeo.build/dxf"), "dxf");
  const joined = text.join("");
  return {
    read: (xrefs, images) => dxf.parseDxf(joined, xrefs, images),
    source: (t) => (isBinaryText(t) || t.reduce((n, piece) => n + piece.length, 0) > MAX_JOINED ? dxfSource(t) : dxf.xrefSourceFor(t.join(""), joined)),
  };
}

/** Whether DXF text pieces are a binary DXF's bytes as Windows-1252 (readDxfText). */
function isBinaryText(text: readonly string[]): boolean {
  return text[0]?.startsWith("AutoCAD Binary DXF") ?? false;
}

/** Imports DXF text (read from `file`) into the active layer, with the external references it needs; the outcome is shown in the selection and a toast. */
async function importDxfText(file: Blob, text: string[], name: string, scene: Scene, view: View, options: ImportOptions): Promise<void> {
  // the pictures its IMAGEs show, picked or dropped with it, by upper-case file name
  const images = await siblingImages(options.siblings);
  noteFormatOpened(name);
  const reader = await dxfReaderFor(file.size, text);
  let drawing: DxfDrawing;
  try {
    drawing = await whileShown(name, file.size, () => reader.read(new Map(), images));
  } catch (err) {
    toast(`Could not read ${name}: ${errorMessage(err)}`);
    fileIn(file, name, errorMessage(err));
    return;
  }
  const read = await withXrefs(drawing, name, (xrefs) => reader.read(xrefs, images), options, reader.source);
  if (!read) return;
  const meshed = await withSolids(read.drawing, name);
  takePictures(meshed, options.siblings);
  const pictures = await fitPictures(meshed, await decodePictures(meshed));
  const views = await namedViewsOf(meshed);
  const placed = await placedUnderlays(meshed, options.siblings);
  if (await whileShown(name, file.size, () => placeDrawing(withoutOutlines(meshed, placed), name, "Import DXF", scene, view, "", read.missing, pictures, views, null, placed))) fileIn(file, name);
  if (meshed.missingImages?.length) {
    const n = meshed.missingImages.length;
    toast(`${n === 1 ? "A picture" : `${n} pictures`} not found, drawn as ${n === 1 ? "its outline" : "outlines"}: drop the DXF with ${meshed.missingImages.map((f) => f.split(/[\\/]/).pop() ?? f).join(", ")}.`, "info");
  }
  underlayNote(meshed, placed);
}

/** The files given beside a drawing that it took: its xrefs, the pictures it shows, the PDFs under it. */
const taken = new WeakSet<Blob>();

/** Whether a drawing read since took `file`, given beside it (one that didn't need it leaves it to open by itself). */
export function wasTaken(file: Blob): boolean {
  return taken.has(file);
}

/** Marks the pictures among `siblings` that `drawing` shows, in the model or on a sheet, as taken. */
function takePictures(drawing: DxfDrawing, siblings: readonly File[] | undefined): void {
  if (!siblings?.length) return;
  const shown = new Set<string>();
  for (const d of [drawing, ...(drawing.layouts ?? []).map((l) => l.paper)]) {
    for (const e of d.entities) if (e.shape.kind === "picture") shown.add(fileNameOf(e.shape.file).toUpperCase());
  }
  for (const f of siblings) if (shown.has(f.name.toUpperCase())) taken.add(f);
}

/** The pictures among `files`, by upper-case base name, as the DXF reader looks an IMAGE's file up. */
async function siblingImages(files: readonly File[] | undefined): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const f of files ?? []) if (/\.(png|jpe?g|gif|bmp|webp|tiff?)$/i.test(f.name)) out.set(f.name.toUpperCase(), new Uint8Array(await f.arrayBuffer()));
  return out;
}

/** Each IMAGE's picture as the drawing keeps it (PNG or JPEG, with its size in pixels); one the browser can't open is left out. */
async function decodePictures(drawing: DxfDrawing): Promise<Map<Uint8Array, Picture>> {
  const out = new Map<Uint8Array, Picture>();
  for (const e of drawing.entities) {
    if (e.shape.kind !== "picture" || out.has(e.shape.bytes)) continue;
    try {
      out.set(e.shape.bytes, await pictureOf(new Blob([new Uint8Array(e.shape.bytes)])));
    } catch {
      // drawn as its outline
    }
  }
  return out;
}

/** The part of a picture that shows, mirrored as it is placed; the picture itself when all of it shows unmirrored. */
async function cutPicture(pic: Picture, fit: PictureFit): Promise<Picture> {
  const { left, top, right, bottom } = fit.part;
  const whole = left <= 1e-9 && top <= 1e-9 && right >= 1 - 1e-9 && bottom >= 1 - 1e-9;
  if (whole && !fit.flipX && !fit.flipY) return pic;
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(pic.bytes)], { type: pic.mime }));
  try {
    const sx = left * bitmap.width;
    const sy = top * bitmap.height;
    const sw = (right - left) * bitmap.width;
    const sh = (bottom - top) * bitmap.height;
    const width = Math.max(1, Math.round(sw));
    const height = Math.max(1, Math.round(sh));
    const canvas = h("canvas", { attrs: { width: String(width), height: String(height) } });
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2D canvas");
    ctx.translate(fit.flipX ? width : 0, fit.flipY ? height : 0);
    ctx.scale(fit.flipX ? -1 : 1, fit.flipY ? -1 : 1);
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, pic.mime, 0.92));
    if (!blob) throw new Error("the picture could not be cut");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: pic.mime, width, height };
  } finally {
    bitmap.close();
  }
}

/**
 * A picture redrawn on a canvas at its angle, or cut to a clip that isn't a rectangle: the canvas covers the box the
 * picture is placed as, the picture is drawn into it with its pixels mapped to its corners (pictureCanvas), and the
 * clip is the canvas's clip path, so what lies outside it stays see-through. An inverted clip is the canvas's whole
 * rectangle with the boundary inside it, filled even-odd, so the picture shows outside the boundary. Null when nothing
 * shows.
 */
async function drawPicture(pic: Picture, corners: readonly Pt[], clip: readonly Pt[] | null, inverted = false): Promise<Picture | null> {
  const g = pictureCanvas(corners, clip, pic.width, pic.height, undefined, undefined, inverted);
  if (!g || g === "clipped away") return null;
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(pic.bytes)], { type: pic.mime }));
  try {
    const canvas = h("canvas", { attrs: { width: String(g.width), height: String(g.height) } });
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2D canvas");
    if (g.clip) {
      ctx.beginPath();
      if (g.inverted) {
        ctx.moveTo(0, 0);
        ctx.lineTo(g.width, 0);
        ctx.lineTo(g.width, g.height);
        ctx.lineTo(0, g.height);
        ctx.closePath();
      }
      g.clip.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.clip(g.inverted ? "evenodd" : "nonzero");
    }
    const [a, b, c, d, e, f] = g.affine;
    ctx.setTransform(a, b, c, d, e, f);
    ctx.drawImage(bitmap, 0, 0, pic.width, pic.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("the picture could not be drawn");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: "image/png", width: g.width, height: g.height };
  } finally {
    bitmap.close();
  }
}

/**
 * Each IMAGE's picture as it is placed, by the IMAGE: a picture square to the axes is cut to its rectangle (cutPicture);
 * a turned one, or one whose clip isn't a rectangle, is redrawn on a canvas at its angle (drawPicture). One that can't be
 * placed or drawn is left out.
 */
async function fitPictures(drawing: DxfDrawing, pictures: ReadonlyMap<Uint8Array, Picture>): Promise<Map<DxfShape, Picture>> {
  const out = new Map<DxfShape, Picture>();
  for (const e of drawing.entities) {
    const s = e.shape;
    const pic = s.kind === "picture" ? pictures.get(s.bytes) : undefined;
    if (s.kind !== "picture" || !pic || out.has(s)) continue;
    const inverted = s.inverted === true;
    const fit = pictureFit(s.corners, s.clip, inverted);
    try {
      if (typeof fit === "object" && !fit.wholeForClip) out.set(s, await cutPicture(pic, fit));
      else if (needsCanvas(s.corners, s.clip, inverted)) {
        const drawn = await drawPicture(pic, s.corners, s.clip, inverted);
        if (drawn) out.set(s, drawn);
      }
    } catch {
      // drawn as its outline
    }
  }
  return out;
}

/**
 * The drawing with its 3D solids, regions and bodies meshed, the loading bar showing meanwhile.
 * OpenCascade loads the first time a drawing has solids; when it cannot, they are counted as left out.
 */
async function withSolids<T extends DxfDrawing>(drawing: T, name: string): Promise<T> {
  if (drawing.solids.length === 0) return drawing;
  const done = showLoading(`Meshing the 3D solids of ${name}…`);
  try {
    return await meshSolids(drawing, occtLib, (fraction) => done.progress(fraction));
  } catch {
    const skipped = { ...drawing.skipped };
    for (const solid of drawing.solids) skipped[solid.type] = (skipped[solid.type] ?? 0) + 1;
    return { ...drawing, skipped, solids: [] };
  } finally {
    // OpenCascade's memory has grown to hold the solids, and stays that size while it lives: it is let go of
    releaseOcct();
    done();
  }
}

/**
 * Places a read drawing's objects on the active layer as one undo step called `undo`; `from` ends
 * the toast's first words, and `missing` names the external references not found. False when there
 * was nowhere to place them or the step failed.
 */
function placeDrawing(
  drawing: DxfDrawing,
  name: string,
  undo: string,
  scene: Scene,
  view: View,
  from: string,
  missing: readonly string[] = [],
  pictures: ReadonlyMap<DxfShape, Picture> = new Map(),
  namedViews: NamedViews | null = null,
  onSheet: string | null = null,
  underlays: readonly PlacedUnderlay[] = [],
): boolean {
  const session = store.session;
  // the picker is open while the user chooses, so the layer is read again here; a layout's paper goes on its sheet instead
  const layerId = onSheet ?? store.activeLayerId;
  if (!session || !layerId) return false;
  const drawn = !onSheet && !drawingIsEmpty(session);
  // file units to millimetres, which are the world units whatever the document's units are
  const scale = drawing.mmPerUnit;
  const placements = dxfPlacements(drawing, scale);
  // every fill's outline with its holes joined in, all of them in one call to dxf.wasm (fillRingGroups; the rings in order)
  const fills = fillRingGroups(placements.flatMap((p) => (p.rings ? [p.rings] : [])));
  const filledAt = new Map(placements.flatMap((p, e) => (p.rings ? [e] : [])).map((e, k) => [e, fills[k]] as const));
  const skipped: Record<string, number> = { ...drawing.skipped };
  const base: Partial<Attributes> = { ...store.drawAttrs };
  const colorOf = colorMatcher();
  const paletteOf = (rgb: number): number => colorOf({ r: ((rgb >> 16) & 255) / 255, g: ((rgb >> 8) & 255) / 255, b: (rgb & 255) / 255 });
  const layerScale = session.doc.layers().find((l) => l.id === layerId)?.scale ?? 1;

  // a drawing opened as its own (placed into an empty one) starts on the class of the layer the file was saved on
  const opening = !onSheet && !drawn;
  let openClass: number | undefined;
  const r = attempt(undo, (s) =>
    s.batch(() => {
      const classes = new Map<string, number>();
      let hiddenCount = 0;
      // a DXF or DWG layer is a class of the same name: an existing one is reused, otherwise one is made
      const classOf = (layer: string): number => {
        const known = classes.get(layer);
        if (known !== undefined) return known;
        const existing = classRefsOf(s.doc).find((c) => c.name.toLowerCase() === layer.toLowerCase());
        let index = existing?.index;
        if (index === undefined) {
          try {
            index = s.createClass(layer);
            // what is on a layer that is off or frozen stays out of sight, as in AutoCAD
            if (drawing.hiddenLayers.has(layer.toUpperCase())) s.setClassVisibility(index, "hidden");
          } catch {
            // the name is taken by a layer, symbol or line type: the objects use the active class
            index = store.activeClassIndex;
          }
        }
        classes.set(layer, index);
        return index;
      };
      const lineStyleOf = lineStyles(s, scale, layerScale);
      const attrsOf = (p: DxfPlacement): Partial<Attributes> => {
        const color = paletteOf(p.style.color);
        // a see-through entity (a DXF's transparency, an SVG's opacity) keeps it as its opacity, in per cent
        const opacity = Math.round((p.style.opacity ?? 1) * 100);
        if (p.filled) return { ...base, lineStyle: 0, fillPattern: 1, fillFore: color, fillBack: color, fillOpacity: opacity };
        const weight = p.style.weight !== null ? { lineWeight: Math.max(1, Math.round(p.style.weight * MILS_PER_MM)) } : {};
        const pen = p.text ? {} : { lineStyle: lineStyleOf(p.style.lineType), ...weight };
        return { ...base, ...pen, penFore: color, penOpacity: opacity, fillPattern: 0 };
      };
      const ids: string[] = [];
      const added = (p: DxfPlacement, n: number): void => {
        if (drawing.hiddenLayers.has(p.layer.toUpperCase())) hiddenCount += n;
      };
      // an object the document cannot hold is left out, like one the parser skipped
      const leftOut = (p: DxfPlacement): void => {
        skipped[p.type] = (skipped[p.type] ?? 0) + 1;
      };
      type Item = { p: DxfPlacement; entity: number; shape: NewShape; cls: number; attrs: Partial<Attributes>; id?: string };
      // each add rebuilds the document, so the objects go in as one add, each with its class and
      // attributes, in the file's order; when the document refuses an add, its two halves go in
      // apart, down to the one object it cannot hold, which is left out
      const place = (items: readonly Item[]): void => {
        if (items.length === 0) return;
        try {
          // one at a time: a drawing's ids can be too many arguments for a spread
          for (const [k, id] of s.addObjects(layerId, items.map((it) => it.shape), items.map((it) => it.cls), items.map((it) => it.attrs)).entries()) {
            ids.push(id);
            items[k].id = id;
          }
          for (const it of items) added(it.p, 1);
        } catch {
          if (items.length === 1) {
            leftOut(items[0].p);
            return;
          }
          const half = items.length >> 1;
          place(items.slice(0, half));
          place(items.slice(half));
        }
      };
      const items: Item[] = [];
      // a survey's points and 3D polylines at their heights (a sheet's paper is flat)
      const raised: Raised[] = [];
      for (const [entity, p] of placements.entries()) {
        let cls: number;
        let attrs: Partial<Attributes>;
        try {
          cls = classOf(p.layer);
          attrs = attrsOf(p);
        } catch {
          leftOut(p);
          continue;
        }
        const heights = onSheet ? null : entityHeights(drawing, entity);
        if (heights) {
          raised.push({ entity, heights, cls, attrs });
          continue;
        }
        // an IMAGE whose picture came with the file and lies square to the axes is the picture; a turned
        // one, or one the browser can't open, stays its outline and is counted
        if (p.picture) {
          const pic = pictures.get(p.picture.source);
          const { inverted } = p.picture;
          const fit = pictureFit(p.picture.corners, p.picture.clip, inverted);
          // a picture square to the axes is the picture, cut to its rectangle; a turned one, one whose clip isn't a
          // rectangle or an inverted clip is the picture drawn on a canvas (fitPictures) and placed as the box of its clip
          // (the whole picture's box for an inverted clip)
          const canvas = needsCanvas(p.picture.corners, p.picture.clip, inverted);
          if (pic && typeof fit === "object" && !canvas && s.canAdd("image")) {
            items.push({ p, entity, shape: { kind: "image", ...fit.show, bytes: pic.bytes, mime: pic.mime, width: pic.width, height: pic.height }, cls, attrs: {} });
            continue;
          }
          const show = canvas ? pictureShow(p.picture.corners, p.picture.clip, inverted) : null;
          if (fit === "clipped away" || show === "clipped away") {
            skipped["IMAGE clipped away"] = (skipped["IMAGE clipped away"] ?? 0) + 1;
            continue;
          }
          if (pic && show && s.canAdd("image")) {
            items.push({ p, entity, shape: { kind: "image", ...show, bytes: pic.bytes, mime: pic.mime, width: pic.width, height: pic.height }, cls, attrs: {} });
            continue;
          }
          const why = fit === "turned" ? "turned IMAGE (drawn as its outline)" : pic ? "IMAGE (drawing has no picture to copy)" : "IMAGE picture unreadable (drawn as its outline)";
          skipped[why] = (skipped[why] ?? 0) + 1;
        }
        // a text is made turned and justified about its anchor
        if (p.shape.kind === "text" && p.text) {
          items.push({ p, entity, shape: { ...p.shape, hAlign: p.text.hAlign, vAlign: p.text.vAlign, angle: p.text.angle }, cls, attrs });
          continue;
        }
        // a fill with holes is one polygon a ring, each joined to the holes inside it
        const shapes: NewShape[] = p.rings ? filledAt.get(entity)!.map((f) => ({ kind: "polygon", points: f.points, closed: true })) : [p.shape];
        for (const shape of shapes) items.push({ p, entity, shape, cls, attrs });
      }
      // a gradient fill goes in on its own, laid by its own map (addGradientFilled makes each set of
      // stops once for the whole import); the objects between them go in as one add, so the file's
      // order stays the drawing's
      const gradientsMade = new Map<string, number>();
      let run: Item[] = [];
      for (const it of items) {
        const g = it.p.style.gradient;
        if (!g) {
          run.push(it);
          continue;
        }
        place(run);
        run = [];
        const id = addGradientFilled(s, gradientsMade, layerId, it.shape, it.cls, it.attrs, g);
        if (id === null) {
          leftOut(it.p);
          continue;
        }
        it.id = id;
        ids.push(id);
        added(it.p, 1);
      }
      place(run);
      // the ones at a height go in after the plan drawing, and with the 3D surfaces: a group that holds plan drawing shows
      // only that from above
      const raisedIds: string[] = [];
      const raisedAt = placeRaised(s, layerId, drawing, raised, scale);
      raisedAt.forEach((id, k) => {
        const p = placements[raised[k].entity];
        if (id === undefined) return leftOut(p);
        raisedIds.push(id);
        added(p, 1);
      });
      // the objects made from each entity, for its GROUPs and its extended data
      const byEntity = new Map<number, string[]>();
      for (const it of items) if (it.id) byEntity.set(it.entity, [...(byEntity.get(it.entity) ?? []), it.id]);
      const inPlan = new Set(byEntity.keys());
      raisedAt.forEach((id, k) => id !== undefined && byEntity.set(raised[k].entity, [id]));
      const idsOf = (entity: number): readonly string[] => byEntity.get(entity) ?? [];
      keepXdata(s, drawing, idsOf);
      keepAttributes(s, drawing, idsOf);
      placeGroups(s, drawing, idsOf, ids);
      // a GROUP of nothing but points and lines at their heights is a group among them
      if (raisedIds.length) placeGroups(s, { ...drawing, groups: drawing.groups?.filter((g) => !g.entities.some((e) => inPlan.has(e))) }, idsOf, raisedIds);
      for (const id of placeLights(s, layerId, drawing, scale, classOf, skipped)) ids.push(id);
      // a faded picture (283) is see-through by 100 less its fade, as an underlay's page is, its pixels kept as they are
      const byFade = new Map<number, string[]>();
      for (const it of items) {
        const fade = it.p.picture?.fade ?? 0;
        if (it.id && it.shape.kind === "image" && fade > 0) byFade.set(fade, [...(byFade.get(fade) ?? []), it.id]);
      }
      for (const [fade, faded] of byFade) setLayerProps(s, faded, { opacity: Math.round(pictureOpacity(fade) * 100) });
      // texts take their style's font, one call a font
      const byFont = new Map<string, string[]>();
      for (const it of items) if (it.id && it.p.text?.font) byFont.set(it.p.text.font, [...(byFont.get(it.p.text.font) ?? []), it.id]);
      for (const [font, textIds] of byFont) {
        try {
          s.setTextStyle(textIds, { font });
        } catch {
          // a font the drawing can't take leaves the texts in its default
        }
      }
      // the 3D surfaces (3DFACE, polyface and polygon meshes, MESH, solids) are meshes, one per entity, filled in
      // their colour; they go in as one add, as the objects do, and a surface the document cannot hold
      // is left out
      const attrsByColor = new Map<string, Partial<Attributes>>();
      // the pen keeps the surface's colour; a surface in index 7 is filled light so its shape shows; one look a colour
      const surfaceAttrs = (style: DxfStyle, fillRgb: number | undefined): Partial<Attributes> => {
        const color = paletteOf(style.color);
        const fill = fillRgb !== undefined ? paletteOf(fillRgb) : color;
        const opacity = Math.round((style.opacity ?? 1) * 100);
        const key = `${color},${fill},${opacity}`;
        let attrs = attrsByColor.get(key);
        if (!attrs) {
          // the pen draws its outline from above in Top/Plan
          attrs = { ...base, penFore: color, penOpacity: opacity, fillPattern: 1, fillFore: fill, fillBack: fill, fillOpacity: opacity };
          attrsByColor.set(key, attrs);
        }
        return attrs;
      };
      const surfaces: { m: DxfMesh; cls: number; attrs: Partial<Attributes> }[] = [];
      for (const m of drawing.meshes) {
        try {
          surfaces.push({ m, cls: classOf(m.layer), attrs: surfaceAttrs(m.style, m.fill) });
        } catch {
          skipped[m.type] = (skipped[m.type] ?? 0) + 1;
        }
      }
      const meshIds: string[] = [...raisedIds];
      if (surfaces.length > 0) {
        // every surface's faces scaled into millimetres in one call (scaleNumbers in dxf.wasm; the TypeScript until it starts)
        const scaled = scaleFaces(surfaces.flatMap((it) => it.m.faces), scale);
        let at = 0;
        const parts = surfaces.map((it) => {
          const n = it.m.faces.length;
          const own = scaled.slice(at, at + n);
          at += n;
          return own;
        });
        try {
          for (const id of s.addMeshes(layerId, parts, surfaces.map((it) => it.cls), surfaces.map((it) => it.attrs))) meshIds.push(id);
          for (const it of surfaces) if (drawing.hiddenLayers.has(it.m.layer.toUpperCase())) hiddenCount++;
        } catch {
          // a batch the document refuses goes one surface at a time, to leave out just the ones it cannot hold
          surfaces.forEach((it, i) => {
            try {
              for (const id of s.addMeshes(layerId, [parts[i]], it.cls, it.attrs)) meshIds.push(id);
              if (drawing.hiddenLayers.has(it.m.layer.toUpperCase())) hiddenCount++;
            } catch {
              skipped[it.m.type] = (skipped[it.m.type] ?? 0) + 1;
            }
          });
        }
      }
      // a solid that several inserts place (one block's solid) is a symbol of its mesh, made once, with an instance for
      // each insert; the instances go with the 3D surfaces
      const solids = placeSolidSymbols(s, layerId, drawing.solidSymbols ?? [], scale, classOf, (symbol) => surfaceAttrs(symbol.style, symbol.fill), skipped);
      meshIds.push(...solids.ids);
      (drawing.solidSymbols ?? []).forEach((symbol, k) => {
        if (drawing.hiddenLayers.has(symbol.layer.toUpperCase())) hiddenCount += solids.placed[k];
      });
      // a group that holds plan drawing shows only that in Top/Plan, as a hybrid does, so the 3D surfaces
      // go in a group of their own beside the 2D objects' and are seen from above in plan too
      const groups = [ids, meshIds].filter((list) => list.length > 0).map((list) => (list.length < 2 ? list[0] : s.groupObjects(list)));
      // each PDF underlay's page goes on the class of its underlay's layer, grouped on its own
      const pageIds: string[] = [];
      for (const u of underlays) {
        let cls: number;
        try {
          cls = classOf(u.frame.layer);
        } catch {
          cls = store.activeClassIndex;
        }
        const made = commitPage(s, layerId, u.shapes, () => cls, u.k / 25.4 / layerScale);
        if (made.length === 0) continue;
        if (drawing.hiddenLayers.has(u.frame.layer.toUpperCase())) hiddenCount += made.length;
        pageIds.push(...made);
        groups.push(made.length < 2 ? made[0] : s.groupObjects(made));
      }
      if (opening && drawing.currentLayer !== undefined && !drawing.hiddenLayers.has(drawing.currentLayer.toUpperCase())) {
        const saved = drawing.currentLayer.toUpperCase();
        for (const [layer, index] of classes) if (layer.toUpperCase() === saved) openClass = index;
      }
      return { count: ids.length + meshIds.length + pageIds.length, hidden: hiddenCount, groups, symbols: solids.symbols };
    }),
  );
  if (!r) return false;
  if (openClass !== undefined) setActiveClass(openClass);

  const { count, hidden, groups, symbols } = r.value;
  // a sheet's paper is placed quietly: the model's selection and view stay as they are, and the layouts report once
  if (onSheet) return true;
  let at: readonly [number, number] | null = null;
  if (groups.length > 0) {
    setEditGroup(null, groups);
    at = bringNear(drawing, groups, drawn, scene, undo);
    zoomToSelection(scene, view);
  }
  const place = movedFrom(at, keepMap(at, !drawn));
  // the file's named views (a DXF's VIEW table) as saved views, once the drawing is in
  const views = namedViews?.(at) ?? 0;
  const kinds = Object.keys(skipped)
    .filter((k) => skipped[k] > 0)
    .sort();
  const left = kinds.reduce((n, k) => n + skipped[k], 0);
  const shown = hidden > 0 ? ` (${hidden} on layers that are off or frozen, in hidden classes)` : "";
  const alongside = [symbols > 0 ? `${symbols} ${symbols === 1 ? "symbol" : "symbols"}` : "", views > 0 ? `${views} named ${views === 1 ? "view" : "views"}` : ""].filter((said) => said !== "");
  const viewsSaid = alongside.length === 0 ? "" : alongside.length === 1 ? ` and ${alongside[0]}` : `, ${alongside[0]} and ${alongside[1]}`;
  // a file of sheets alone (a DWF, a DXF with an empty model) has nothing for the model: its sheets say what came in
  const sheetsOnly = count === 0 && (drawing.layouts?.length ?? 0) > 0;
  const head = sheetsOnly ? `Imported ${name}${from} as sheets` : count === 0 ? `Nothing imported from ${name}${from}` : `Imported ${count} ${count === 1 ? "object" : "objects"}${viewsSaid}${from}${shown}`;
  toast(`${left > 0 ? `${head}; skipped ${left} (${kinds.join(", ")})` : head}${place}`, "info");
  const simpler = drawing.simplified ?? 0;
  if (simpler > 0) toast(simpler === 1 ? "1 solid simplified to keep the model light" : `${simpler} solids simplified to keep the model light`, "info");
  if (missing.length > 0) toast(`${missing.length === 1 ? "External reference" : "External references"} not found: ${missing.join(", ")}`, "info");
  // the drawing's layouts (paper spaces) become sheets, each with its paper and viewports on the model placed here
  if (drawing.layouts?.length) {
    const made = placeLayoutSheets(at ? layoutsOffMap(drawing, at) : drawing, layerId, (layout, sheet) => placeDrawing(layout.paper, name, undo, scene, view, ` on the sheet "${layout.name}"`, [], new Map(), null, sheet));
    // a file of sheets alone is looked at on its first sheet, its page filling the window
    if (sheetsOnly && made.first) {
      setActiveLayer(made.first);
      fitToPage(scene, view);
    }
    if (made.sheets > 0) toast(sheetsMade(made), "info");
  }
  return true;
}

/** What the drawing's layouts came in as, each clause a text of its own so a language can have it. */
function sheetsMade(made: { sheets: number; viewports: number; tilted: number; clipped: number }): string {
  const viewports = made.viewports === 1 ? "1 viewport" : `${made.viewports} viewports`;
  const one = made.sheets === 1;
  const parts = [made.viewports > 0 ? (one ? `Made ${made.sheets} sheet with ${viewports}` : `Made ${made.sheets} sheets with ${viewports}`) : one ? `Made ${made.sheets} sheet` : `Made ${made.sheets} sheets`];
  if (made.tilted > 0) parts.push(made.tilted === 1 ? `${made.tilted} view in 3D is drawn as a plan` : `${made.tilted} views in 3D are drawn as plans`);
  if (made.clipped > 0) parts.push(made.clipped === 1 ? `${made.clipped} viewport's clip shape couldn't be read` : `${made.clipped} viewports' clip shapes couldn't be read`);
  return parts.length > 1 ? tJoined(parts) : parts[0]!;
}

/**
 * Reads a drawing `name` with the files of its external references (xrefs). The dropped files in
 * `options.siblings` that the references name are used without asking; any others are asked for,
 * unless `ask` is false. Choose Files… reads the files picked and reads the drawing with them,
 * Import Without Them reads it without the rest, and Cancel stops the import (null). Resolves the
 * drawing read, and the names of the references still not found. A read that fails says so, as
 * a plain read does, and is null.
 */
async function withXrefs<T extends DxfDrawing>(
  first: T,
  name: string,
  read: (xrefs: ReadonlyMap<string, XrefSource>) => T,
  options: ImportOptions,
  dxfSourceOf: (text: string[]) => XrefSource = dxfSource,
  dwgSourceOf: (bytes: Uint8Array) => XrefSource = dwgSource,
): Promise<{ drawing: T; missing: string[] } | null> {
  try {
    let files = siblingFiles(options.siblings);
    let sources = await sourcesFor(first.xrefs, files, dxfSourceOf, dwgSourceOf);
    let drawing = sources.size > 0 ? read(sources) : first;
    if (options.ask !== false) {
      while (drawing.xrefs.some((x) => !x.found)) {
        const choice = await askForXrefs(drawing.xrefs.filter((x) => !x.found));
        if (choice === null) return null;
        if (choice === "skip") break;
        const picked = await pickDrawingFiles();
        // a picker that is cancelled asks again
        if (!picked) continue;
        files = [...files, ...picked];
        sources = await sourcesFor(first.xrefs, files, dxfSourceOf, dwgSourceOf);
        drawing = read(sources);
        break;
      }
    }
    return { drawing, missing: missingXrefs(drawing, sources) };
  } catch (err) {
    toast(`Could not read ${name}: ${errorMessage(err)}`);
    return null;
  }
}

/** Asks for the files of the external references that are missing: Choose Files… picks them, Import Without Them leaves them out, and Cancel stops the import. */
function askForXrefs(missing: readonly DxfXref[]): Promise<"choose" | "skip" | null> {
  let skip = false;
  const without = h("button", { cls: "btn", text: "Import Without Them", attrs: { type: "button" } });
  without.addEventListener("click", () => {
    skip = true;
    without.form?.requestSubmit();
  });
  return showDialog<"choose" | "skip">({
    title: "External References",
    okLabel: "Choose Files…",
    body: [
      h("p", { cls: "menu-dialog-text", text: "Choose their files, or import without them." }),
      // the names as the drawing has them, and "no file given" on its own so it is translated
      h("ul", {}, ...missing.map((x) => {
        const file = fileNameOf(x.path);
        return h("li", {}, h("span", { text: x.name, attrs: { translate: "no" } }), " (", file ? h("span", { text: file, attrs: { translate: "no" } }) : "no file given", ")");
      })),
      without,
    ],
    check: () => ({ value: skip ? "skip" : "choose" }),
  });
}

/** The dropped files that are drawings, as picked files: the candidates for a reference. */
function siblingFiles(files: readonly File[] | undefined): PickedFile[] {
  return (files ?? []).filter((f) => /\.(dwg|dxf)$/i.test(f.name)).map((file) => ({ name: file.name, file, handle: null }));
}

/**
 * The xref sources for the references: each one (and those the files it names use, in turn) is given
 * the file that its path ends with, or else one named as the reference is, with a drawing's extension.
 * A file that cannot be read is said so, and its references stay not found.
 */
async function sourcesFor(
  refs: readonly XrefRef[],
  files: readonly PickedFile[],
  dxfSourceOf: (text: string[]) => XrefSource,
  dwgSourceOf: (bytes: Uint8Array) => XrefSource,
): Promise<Map<string, XrefSource>> {
  const out = new Map<string, XrefSource>();
  const queue = [...refs];
  for (let ref = queue.pop(); ref !== undefined; ref = queue.pop()) {
    const key = ref.name.toUpperCase();
    const file = out.has(key) ? undefined : fileFor(files, ref);
    if (!file) continue;
    try {
      const source = await sourceOf(file, dxfSourceOf, dwgSourceOf);
      taken.add(file.file);
      out.set(key, source);
      queue.push(...source.xrefs);
    } catch (err) {
      toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    }
  }
  return out;
}

/** The picked file an external reference is for: the one its path ends with, else one named as the reference is, with a drawing's extension. */
function fileFor(files: readonly PickedFile[], ref: XrefRef): PickedFile | undefined {
  const named = fileNameOf(ref.path).toLowerCase();
  const byPath = named === "" ? undefined : files.find((f) => f.name.toLowerCase() === named);
  if (byPath) return byPath;
  const stem = ref.name.toLowerCase();
  return files.find((f) => /\.(dwg|dxf)$/i.test(f.name) && f.name.replace(/\.(dwg|dxf)$/i, "").toLowerCase() === stem);
}

/**
 * A picked file read as an xref's source: a DXF as text (by `dxfSourceOf`) and anything else as a DWG (by `dwgSourceOf`),
 * each by the reader of the drawing it is for, so a module reading that drawing takes the file from its cache.
 */
async function sourceOf(picked: PickedFile, dxfSourceOf: (text: string[]) => XrefSource, dwgSourceOf: (bytes: Uint8Array) => XrefSource): Promise<XrefSource> {
  if (/\.dxf$/i.test(picked.name)) return dxfSourceOf(await readDxfText(picked.file));
  return dwgSourceOf(new Uint8Array(await picked.file.arrayBuffer()));
}

/** The file name at the end of a path, which may use either slash. */
function fileNameOf(path: string): string {
  return path.trim().split(/[\\/]/).pop() ?? "";
}

/** The external references not found: the drawing's own, and those that the files it uses name and were not given. */
function missingXrefs(drawing: DxfDrawing, sources: ReadonlyMap<string, XrefSource>): string[] {
  const names = new Map<string, string>();
  for (const x of drawing.xrefs) if (!x.found) names.set(x.name.toUpperCase(), x.name);
  for (const s of sources.values()) {
    for (const x of s.xrefs) if (!x.overlay && !sources.has(x.name.toUpperCase())) names.set(x.name.toUpperCase(), x.name);
  }
  return [...names.values()];
}

/** The PDF underlays of a drawing whose page can be drawn: the PDFs dropped with it, read and made into shapes. */
async function placedUnderlays(drawing: DxfDrawing, siblings: readonly File[] | undefined): Promise<PlacedUnderlay[]> {
  if (!drawing.underlayFrames?.length) return [];
  const session = store.session;
  const pdfs = pdfFilesIn(siblings);
  const placed = await underlayPages(drawing, pdfs, drawing.mmPerUnit, { text: session?.canAdd("text") ?? false, pictures: session?.canAdd("image") ?? false });
  for (const { frame } of placed) {
    const pdf = pdfs.get(fileNameOf(frame.file).toUpperCase());
    if (pdf) taken.add(pdf);
  }
  return placed;
}

/** The drawing without the clip outlines of the underlays whose pages are drawn (the pages take their place). */
function withoutOutlines<T extends DxfDrawing>(drawing: T, placed: readonly PlacedUnderlay[]): T {
  if (placed.length === 0) return drawing;
  const outlines = new Set(placed.map((p) => p.frame.outline).filter((o) => o !== null));
  const skipped = { ...drawing.skipped, PDFUNDERLAY: Math.max(0, (drawing.skipped.PDFUNDERLAY ?? 0) - placed.length) };
  return { ...drawing, entities: drawing.entities.filter((e) => !outlines.has(e.shape)), skipped };
}

/**
 * PDF underlays are drawn in place when their PDF came with the drawing (placed); the rest stay as their clip
 * outlines, and the note names the PDFs to open with the drawing for their pages.
 */
function underlayNote(drawing: DxfDrawing, placed: readonly PlacedUnderlay[]): void {
  if (placed.length > 0) toast(`${placed.length === 1 ? "A PDF underlay's page is" : `${placed.length} PDF underlay pages are`} drawn in place.`, "info");
  const done = new Set(placed.map((p) => (p.frame.file.split(/[\\/]/).pop() ?? p.frame.file).toUpperCase()));
  const files = [...new Set((drawing.underlays ?? []).map((f) => f.split(/[\\/]/).pop() ?? f))].filter((f) => /\.pdf$/i.test(f) && !done.has(f.toUpperCase()));
  if (files.length === 0) return;
  const one = files.length === 1;
  toast(`${one ? "A PDF underlay is drawn as its outline" : `${files.length} PDF underlays are drawn as outlines`}: open ${files.join(", ")} to see ${one ? "its page" : "their pages"}.`, "info");
}
