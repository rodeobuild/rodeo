// File access: File System Access API when available, otherwise <input> and
// download fallbacks. Also installs window-wide drag and drop.

import { dxfCodePage, dxfTextDecoder, isBinaryDxf } from "@rodeo.build/dxf/read";
import { h } from "./dom.ts";
import { warmFormatsOfTypes, warmRecentFormats } from "./formatWarm.ts";
import { inMobileShell, shell, type Shell, type ShellEvents, type ShellFile, type ShellFilter } from "../platform/shell.ts";
import { asHandle, fileFor, picked, ShellHandle, shellFilters } from "./shellFiles.ts";
import { toast } from "./toast.ts";
import { askSaveFormat } from "./saveFormatDialog.ts";
import { type FileOut, type SaveFormat } from "./saveFormats.ts";
import { pickerSafe, type FilePickerType } from "./pickerTypes.ts";

export interface PickedFile {
  readonly name: string;
  /** the file itself, read a slice at a time as it opens (a large one could not be read whole) */
  readonly file: Blob;
  readonly handle: FileSystemFileHandle | null;
}

export type SaveTarget = { readonly kind: "handle"; readonly handle: FileSystemFileHandle } | { readonly kind: "download" };

interface FileSystemPickers {
  showOpenFilePicker?: (options?: { types?: FilePickerType[]; multiple?: boolean }) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options?: { suggestedName?: string; types?: FilePickerType[] }) => Promise<FileSystemFileHandle>;
}

const VWX_TYPES: FilePickerType[] = [
  { description: "Vectorworks drawing", accept: { "application/octet-stream": [".vwx"] } },
  { description: "Vectorworks template", accept: { "application/octet-stream": [".sta"] } },
];

/** A template is a drawing saved for starting others from: the same format, offered first. */
const TEMPLATE_TYPES: FilePickerType[] = [VWX_TYPES[1], VWX_TYPES[0]];

/** Rodeo's own file (docs/RODEO-FORMAT.md): what File › New makes and what Save writes by default. */
const RODEO_TYPES: FilePickerType[] = [{ description: "Rodeo drawing", accept: { "application/vnd.rodeo.drawing": [".rodeo"] } }];

const DWG_TYPES: FilePickerType[] = [{ description: "AutoCAD drawing", accept: { "application/acad": [".dwg"] } }];
const DGN_TYPES: FilePickerType[] = [{ description: "MicroStation drawing", accept: { "application/octet-stream": [".dgn"] } }];
const HPGL_TYPES: FilePickerType[] = [{ description: "HP-GL plot file", accept: { "application/vnd.hp-hpgl": [".plt", ".hpgl", ".hpg", ".hgl"] } }];
const DWF_TYPES: FilePickerType[] = [{ description: "DWF and DWFx sheets", accept: { "model/vnd.dwf": [".dwf", ".dwfx"] } }];
const SVG_TYPES: FilePickerType[] = [{ description: "SVG drawing", accept: { "image/svg+xml": [".svg", ".svgz"] } }];
/** File > Open takes pictures too: each opens as a new drawing with the picture placed (app.ts openPicture). */
const PICTURE_TYPES: FilePickerType[] = [
  { description: "Picture", accept: { "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"], "image/gif": [".gif"], "image/webp": [".webp"], "image/bmp": [".bmp"], "image/tiff": [".tif", ".tiff"], "image/heic": [".heic", ".heif"] } },
  // a Photoshop document opens as a drawing of its layers (features/photoshop)
  { description: "Photoshop document", accept: { "image/vnd.adobe.photoshop": [".psd", ".psb"] } },
];
/** File > Open also takes Revit files (revitFile.ts) and Archicad projects (plnImport.ts). */
const REVIT_TYPES: FilePickerType[] = [
  { description: "Revit project or family", accept: { "application/octet-stream": [".rvt", ".rfa", ".rte", ".rft"] } },
  { description: "Archicad project", accept: { "application/octet-stream": [".pln", ".pla", ".tpl"] } },
];
/** File > Open also takes every 3D model a drop takes (meshImport.ts EXTENSIONS), each into a new drawing. */
const MODEL_TYPES: FilePickerType[] = [
  { description: "Rhino model", accept: { "application/octet-stream": [".3dm"] } },
  { description: "SketchUp model", accept: { "application/octet-stream": [".skp"] } },
  { description: "Allplan drawing file", accept: { "application/octet-stream": [".ndw"] } },
  { description: "Navisworks model", accept: { "application/octet-stream": [".nwd", ".nwc", ".nwf"] } },
  { description: "Maya scene", accept: { "application/octet-stream": [".ma", ".mb"] } },
  { description: "JT model", accept: { "application/octet-stream": [".jt"] } },
  { description: "3ds Max scene", accept: { "application/octet-stream": [".max"] } },
  { description: "Tekla Structures model", accept: { "application/octet-stream": [".db1"] } },
  { description: "U3D model", accept: { "application/octet-stream": [".u3d"] } },
  { description: "Sweet Home 3D home", accept: { "application/octet-stream": [".sh3d"] } },
  { description: "LightWave object", accept: { "application/octet-stream": [".lwo"] } },
  { description: "Houdini geometry", accept: { "application/octet-stream": [".geo", ".bgeo", ".gz"] } },
  { description: "AVEVA plant model", accept: { "application/octet-stream": [".rvm", ".att"] } },
  { description: "Cinema 4D scene", accept: { "application/octet-stream": [".c4d"] } },
  { description: "Alembic archive", accept: { "application/octet-stream": [".abc"] } },
  { description: "OpenSCAD script", accept: { "text/plain": [".scad"] } },
  { description: "OFF mesh", accept: { "application/octet-stream": [".off"] } },
  { description: "AC3D model", accept: { "application/octet-stream": [".ac", ".acc"] } },
  { description: "DirectX mesh", accept: { "application/octet-stream": [".x"] } },
  { description: "MilkShape 3D model", accept: { "application/octet-stream": [".ms3d"] } },
  { description: "MagicaVoxel model", accept: { "application/octet-stream": [".vox"] } },
  { description: "Esri scene layer package", accept: { "application/octet-stream": [".slpk"] } },
  { description: "3D Tiles tile", accept: { "application/octet-stream": [".b3dm", ".i3dm", ".pnts", ".cmpt"] } },
  { description: "IFC model", accept: { "application/octet-stream": [".ifc", ".ifczip", ".ifcxml", ".ifcjson"] } },
  { description: "STEP or IGES model", accept: { "model/step": [".stp", ".step", ".stpz"], "model/iges": [".igs", ".iges"] } },
  { description: "OpenCascade BREP shape", accept: { "application/octet-stream": [".brep", ".brp"] } },
  { description: "CAD part", accept: { "application/octet-stream": [".sldprt", ".ipt", ".fcstd", ".f3d", ".prt", ".par", ".psm", ".catpart", ".ics", ".ad_prt", ".ad_smp", ".eprt", ".pvz", ".x_t", ".x_b", ".xmt_txt", ".xmt_bin", ".shapr", ".plasticity"] } },
  { description: "FBX, Collada or Google Earth model", accept: { "application/octet-stream": [".fbx", ".dae", ".kmz"] } },
  { description: "OBJ, glTF, 3DS, STL, PLY or 3MF model", accept: { "application/octet-stream": [".obj", ".glb", ".gltf", ".3ds", ".stl", ".ply", ".3mf"] } },
  { description: "USD or Blender model", accept: { "application/octet-stream": [".usd", ".usda", ".usdc", ".usdz", ".blend"] } },
  { description: "VRML, X3D or AMF model", accept: { "application/octet-stream": [".wrl", ".wrz", ".x3d", ".x3dv", ".x3dz", ".amf"] } },
  { description: "LandXML, CityGML or gbXML model", accept: { "application/xml": [".xml", ".landxml", ".gml", ".citygml", ".gbxml"] } },
  { description: "CityJSON model", accept: { "application/json": [".json", ".cityjson", ".jsonl"] } },
  { description: "Point cloud (LAS, E57, PTX, PTS, XYZ)", accept: { "application/octet-stream": [".las", ".laz", ".e57", ".ptx", ".pts", ".xyz", ".asc"] } },
  { description: "GDTF lighting fixture", accept: { "application/octet-stream": [".gdtf"] } },
  { description: "My Virtual Rig lighting scene", accept: { "application/zip": [".mvr"] } },
];
/** File > Open also takes what a drop imports into a drawing: each comes into a new one (app.ts openPicked). */
const IMPORT_TYPES: FilePickerType[] = [
  { description: "AutoCAD DXF", accept: { "application/dxf": [".dxf"] } },
  { description: "PDF", accept: { "application/pdf": [".pdf"] } },
  { description: "Windows metafile", accept: { "image/emf": [".emf"] } },
  { description: "Spreadsheet", accept: { "text/csv": [".csv", ".tsv", ".dif", ".slk", ".sylk", ".xlsx", ".xlsm"] } },
];
/** Everything File > Open (and the start screen's Open) takes. Exported for pickerTypes.check.ts. */
export const OPEN_TYPES: FilePickerType[] = [...RODEO_TYPES, ...VWX_TYPES, ...DWG_TYPES, ...DGN_TYPES, ...SVG_TYPES, ...HPGL_TYPES, ...DWF_TYPES, ...REVIT_TYPES, ...MODEL_TYPES, ...IMPORT_TYPES, ...PICTURE_TYPES];
/** New from Template takes any file File > Open takes: templates first (app.ts openTemplate). */
/** Hatch pattern and line type files, which Import Resources takes besides drawings. */
export const PATTERN_TYPES: FilePickerType[] = [{ description: "Hatch patterns and line types", accept: { "text/plain": [".pat", ".lin"] } }];
const TEMPLATE_OPEN_TYPES: FilePickerType[] = [...TEMPLATE_TYPES, ...OPEN_TYPES.filter((t) => !VWX_TYPES.includes(t))];

/** Every extension `types` take, for an <input>'s accept. */
function extensionsOf(types: readonly FilePickerType[]): string[] {
  return [...new Set(types.flatMap((t) => Object.values(t.accept).flat()))];
}

/**
 * The browser's picker shows one type at a time, the first by default, and greys out files of the
 * others: with several, a first type that takes them all lets any of them be picked straight away.
 */
function withAllFirst(types: FilePickerType[]): FilePickerType[] {
  return types.length > 1 ? [{ description: "All files Rodeo opens", accept: { "application/octet-stream": extensionsOf(types) } }, ...types] : types;
}

function pickers(): FileSystemPickers {
  return window as unknown as FileSystemPickers;
}

/**
 * The browser's open picker, or undefined where there is none. It is given only the extensions a
 * picker takes (pickerTypes.ts): one it refuses fails the whole call, for every format.
 */
function openPicker(): FileSystemPickers["showOpenFilePicker"] {
  const open = pickers().showOpenFilePicker?.bind(window);
  return open && ((options) => open({ ...options, types: options?.types && pickerSafe(options.types) }));
}

/** The browser's save picker, likewise. */
function savePicker(): FileSystemPickers["showSaveFilePicker"] {
  const save = pickers().showSaveFilePicker?.bind(window);
  return save && ((options) => save({ ...options, types: options?.types && pickerSafe(options.types) }));
}

/** Whether a picker refused what it was asked to list (not the user cancelling): the caller falls back to a plain file input. */
function isRefusal(err: unknown): boolean {
  return err instanceof TypeError;
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/**
 * Whether a save failed because the person called it off: on a phone or tablet the system asks where a
 * new file goes once it is written, and putting that sheet away ends the write as a cancelled picker.
 */
export function saveCancelled(err: unknown): boolean {
  return isAbort(err);
}

function pickWithInput(accept: string): Promise<PickedFile | null> {
  return new Promise((resolve) => {
    const input = h("input", { attrs: { type: "file", accept }, hidden: true });
    document.body.append(input);
    const finish = (): void => input.remove();
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      finish();
      if (!file) {
        resolve(null);
        return;
      }
      resolve({ name: file.name, file, handle: null });
    });
    input.addEventListener("cancel", () => {
      finish();
      resolve(null);
    });
    input.click();
  });
}

/**
 * Asks the user for a .vwx (or .sta template) file, templates first when `template`. With `all`
 * (File > Open, the start screen's Open) any file Rodeo opens can be picked: a drawing, a DWG, a
 * Revit or Archicad file, a 3D model, a DXF, PDF or spreadsheet, a picture. Resolves null when the
 * picker is cancelled.
 */
export async function pickFile(template = false, all = false, more: readonly FilePickerType[] = []): Promise<PickedFile | null> {
  const sh = shell();
  // the types the picker offers, and the extensions an <input> takes for them
  const types = [...(template ? TEMPLATE_OPEN_TYPES : all ? OPEN_TYPES : [...RODEO_TYPES, ...VWX_TYPES, ...DWG_TYPES, ...PICTURE_TYPES]), ...more];
  if (sh) {
    const [ref] = await sh.call("file_pick_open", { filters: shellFilters(types), multiple: false });
    return ref ? await picked(ref) : null;
  }
  const open = openPicker();
  if (!open) return pickWithInput(extensionsOf(types).join(","));
  try {
    // templates stay first for New from Template; File > Open starts on every file it takes
    const [handle] = await open({ types: template ? types : withAllFirst(types), multiple: false });
    if (!handle) return null;
    const file = await handle.getFile();
    return { name: file.name, file, handle };
  } catch (err) {
    if (isAbort(err)) return null;
    if (isRefusal(err)) return pickWithInput(extensionsOf(types).join(","));
    throw err;
  }
}

/** Asks the user for a .dwg file. Resolves null when the picker is cancelled. */
export function pickDwg(): Promise<PickedFile | null> {
  return pickBinaryDrawing(DWG_TYPES, ".dwg");
}

/** Asks the user for a MicroStation .dgn file. Resolves null when the picker is cancelled. */
export function pickDgn(): Promise<PickedFile | null> {
  return pickBinaryDrawing(DGN_TYPES, ".dgn");
}

/** File > Import DWF…: an Autodesk DWF 6 or DWFx sheet set. */
export function pickDwf(): Promise<PickedFile | null> {
  return pickBinaryDrawing(DWF_TYPES, ".dwf,.dwfx");
}

/** File > Import HPGL…: an HP-GL or HP-GL/2 plot file. */
export function pickHpgl(): Promise<PickedFile | null> {
  return pickBinaryDrawing(HPGL_TYPES, ".plt,.hpgl,.hpg,.hgl");
}

/** File > Import SVG…: an SVG picture, read as a drawing of lines, shapes and text. */
export function pickSvg(): Promise<PickedFile | null> {
  return pickBinaryDrawing(SVG_TYPES, ".svg,.svgz,image/svg+xml");
}

/** Asks the user for one file of `types` (`accept` for the plain file input). Resolves null when the picker is cancelled. */
async function pickBinaryDrawing(types: FilePickerType[], accept: string): Promise<PickedFile | null> {
  const sh = shell();
  if (sh) {
    const [ref] = await sh.call("file_pick_open", { filters: shellFilters(types), multiple: false });
    if (!ref) return null;
    return { name: ref.name, file: await fileFor(ref), handle: null };
  }
  const open = openPicker();
  if (!open) return pickWithInput(accept);
  try {
    const [handle] = await open({ types, multiple: false });
    if (!handle) return null;
    const file = await handle.getFile();
    return { name: file.name, file, handle: null };
  } catch (err) {
    if (isAbort(err)) return null;
    if (isRefusal(err)) return pickWithInput(accept);
    throw err;
  }
}

/** A DXF file read as text, in pieces (see readDxfText). */
export interface PickedDxf {
  readonly name: string;
  readonly text: string[];
  readonly file: Blob;
}

const DXF_TYPES: FilePickerType[] = [{ description: "AutoCAD DXF drawing", accept: { "application/dxf": [".dxf"] } }];

/** How much of a DXF file is read and decoded at a time, in bytes. */
const DXF_PIECE = 8 * 1024 * 1024;

/**
 * A DXF file's text in pieces, as UTF-8 when its bytes are valid UTF-8, else as Windows-1252 (older files
 * often are). Each piece is decoded from a slice of the file, so a file bigger than a string can hold
 * still opens: the DXF reader takes the pieces one after another (parseDxf, dxfSource).
 */
export async function readDxfText(file: Blob): Promise<string[]> {
  // a binary DXF goes through as Windows-1252, a character a byte, which the reader turns back into its bytes
  if (isBinaryDxf(new Uint8Array(await file.slice(0, 32).arrayBuffer()))) return decodeDxfPieces(file, "windows-1252");
  try {
    return await decodeDxfPieces(file, "utf-8");
  } catch {
    // not UTF-8: a drawing before AutoCAD 2007, in the code page its header names (Shift-JIS, GBK, Windows-1251…)
    const head = new Uint8Array(await file.slice(0, DXF_PIECE).arrayBuffer());
    return decodeDxfPieces(file, dxfCodePage(head) ?? "windows-1252");
  }
}

async function decodeDxfPieces(file: Blob, encoding: string): Promise<string[]> {
  const decoder = dxfTextDecoder(encoding, encoding === "utf-8");
  const pieces: string[] = [];
  for (let at = 0; at < file.size; at += DXF_PIECE) {
    const bytes = new Uint8Array(await file.slice(at, at + DXF_PIECE).arrayBuffer());
    pieces.push(decoder.decode(bytes, { stream: true }));
  }
  pieces.push(decoder.decode());
  return pieces;
}

function pickDxfWithInput(): Promise<PickedDxf | null> {
  return new Promise((resolve, reject) => {
    const input = h("input", { attrs: { type: "file", accept: ".dxf" }, hidden: true });
    document.body.append(input);
    const finish = (): void => input.remove();
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      finish();
      if (!file) {
        resolve(null);
        return;
      }
      readDxfText(file).then((text) => resolve({ name: file.name, text, file }), reject);
    });
    input.addEventListener("cancel", () => {
      finish();
      resolve(null);
    });
    input.click();
  });
}

/** Asks the user for a .dxf file. Resolves null when the picker is cancelled. */
export async function pickDxf(): Promise<PickedDxf | null> {
  const sh = shell();
  if (sh) {
    const [ref] = await sh.call("file_pick_open", { filters: shellFilters(DXF_TYPES), multiple: false });
    if (!ref) return null;
    const file = await fileFor(ref);
    return { name: file.name, text: await readDxfText(file), file };
  }
  const open = openPicker();
  if (!open) return pickDxfWithInput();
  try {
    const [handle] = await open({ types: DXF_TYPES, multiple: false });
    if (!handle) return null;
    const file = await handle.getFile();
    return { name: file.name, text: await readDxfText(file), file };
  } catch (err) {
    if (isAbort(err)) return null;
    throw err;
  }
}

function pickFilesWithInput(accept: string): Promise<PickedFile[] | null> {
  return new Promise((resolve) => {
    const input = h("input", { attrs: { type: "file", accept, multiple: "" }, hidden: true });
    document.body.append(input);
    const finish = (): void => input.remove();
    input.addEventListener("change", () => {
      const files = Array.from(input.files ?? []);
      finish();
      resolve(files.length > 0 ? files.map((file) => ({ name: file.name, file, handle: null })) : null);
    });
    input.addEventListener("cancel", () => {
      finish();
      resolve(null);
    });
    input.click();
  });
}

/** Asks the user for several .dwg or .dxf files at once, such as the external references a drawing needs. Resolves null when the picker is cancelled. */
export async function pickDrawingFiles(): Promise<PickedFile[] | null> {
  const sh = shell();
  if (sh) {
    const refs = await sh.call("file_pick_open", { filters: shellFilters([...DWG_TYPES, ...DXF_TYPES]), multiple: true });
    if (refs.length === 0) return null;
    return await Promise.all(refs.map(async (ref) => ({ name: ref.name, file: await fileFor(ref), handle: null })));
  }
  const open = openPicker();
  if (!open) return pickFilesWithInput(".dwg,.dxf");
  try {
    const handles = await open({ types: [...DWG_TYPES, ...DXF_TYPES], multiple: true });
    if (handles.length === 0) return null;
    return await Promise.all(
      handles.map(async (handle) => {
        const file = await handle.getFile();
        return { name: file.name, file, handle: null };
      }),
    );
  } catch (err) {
    if (isAbort(err)) return null;
    throw err;
  }
}

/** The file type a save picker lists for `format`: its label, and the extensions it is saved as. */
function saveType(format: SaveFormat): FilePickerType {
  return { description: format.label, accept: { [format.mime]: format.ext.map((e) => "." + e) } };
}

/**
 * Chooses where a file is saved: the picker lists `formats` in the order given, the first the one it
 * starts on. Resolves with the handle chosen, or null when cancelled. Where the browser has no save
 * picker it resolves with a download instead, and the caller asks which format to save in.
 *
 * A phone or tablet has no save dialog: the name and format are asked here, in a dialog under `title`,
 * and the system asks where the file goes once it is written ("Save to Files"). The handle is the file
 * there from then on, so the next Save goes back to it.
 */
export async function chooseSaveTarget(suggestedName: string, formats: readonly SaveFormat[], title = "Save As"): Promise<SaveTarget | null> {
  const types = formats.map(saveType);
  const sh = shell();
  if (sh) {
    let name = suggestedName;
    if (inMobileShell()) {
      const choice = await askSaveFormat(title, suggestedName, formats);
      if (!choice) return null;
      name = choice.name;
    }
    const ref = await sh.call("file_pick_save", { suggestedName: name, filters: shellFilters(types) });
    return ref ? { kind: "handle", handle: asHandle(new ShellHandle(ref)) } : null;
  }
  const save = savePicker();
  if (!save) return { kind: "download" };
  try {
    const handle = await save({ suggestedName, types });
    return { kind: "handle", handle };
  } catch (err) {
    if (isAbort(err)) return null;
    if (isRefusal(err)) return { kind: "download" };
    throw err;
  }
}

export async function writeHandle(handle: FileSystemFileHandle, bytes: Uint8Array): Promise<void> {
  const out = await handle.createWritable();
  try {
    await out.write(new Uint8Array(bytes));
    await out.close();
  } catch (err) {
    await out.abort().catch(() => undefined);
    throw err;
  }
}

/** The size of each piece a save in the desktop app reads a blob in and writes out. */
const SAVE_PIECE = 8 << 20;

/**
 * Asks where to save a file in the desktop app, then writes the blob there a piece at a time, so a
 * big export is never copied whole. Cancelled leaves nothing; a failure says so and leaves no
 * half-written file in place (the shell commits a write only when it is closed).
 *
 * On a phone or tablet the file is written first and then handed to the share sheet (Save to Files,
 * AirDrop, Mail, another app); putting the sheet away is a cancel.
 */
async function saveWithDialog(sh: Shell, name: string, blob: Blob): Promise<void> {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
  const filters: ShellFilter[] = extension ? [{ name: `${extension.toUpperCase()} file`, extensions: [extension] }] : [];
  const share = inMobileShell();
  let ref: ShellFile | null;
  try {
    ref = await sh.call("file_pick_save", { suggestedName: name, filters, share });
  } catch (err) {
    toast(`Could not save ${name}: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  if (!ref) return;
  const handle = new ShellHandle(ref);
  let out: Awaited<ReturnType<ShellHandle["createWritable"]>> | null = null;
  try {
    out = await handle.createWritable();
    for (let at = 0; at < blob.size; at += SAVE_PIECE) {
      await out.write(new Uint8Array(await blob.slice(at, at + SAVE_PIECE).arrayBuffer()));
    }
    await out.close();
  } catch (err) {
    await out?.abort().catch(() => undefined);
    // the share sheet was put away: nothing was sent, and nothing needs saying
    if (isAbort(err)) return;
    toast(`Could not save ${ref.name}: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  // the share sheet has said where the file went
  if (!share) toast(`Saved ${ref.name}`, "info");
}

/**
 * Saves a file the user downloads: a browser downloads it, the desktop app asks where to save it
 * (saveWithDialog). The desktop save runs on after this returns, so a caller that marks a drawing
 * saved on return marks it before the bytes are written.
 */
export function downloadBlob(name: string, blob: Blob): void {
  const sh = shell();
  if (sh) {
    void saveWithDialog(sh, name, blob);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = h("a", { attrs: { href: url, download: name }, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves a file as downloadBlob does, as the seam every file written out goes through (FileOut). */
export const download: FileOut = async (name, blob) => downloadBlob(name, blob);

/** A drop's file handle, in browsers that hand one over (it is asked for during the drop). */
interface HandleItem {
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
}

/** A file handed to the page, read when its turn to open comes. */
export interface HandedFile {
  readonly name: string;
  /** the file, when it is at hand already (one dropped in a browser) */
  readonly file?: File;
  load(): Promise<{ readonly file: File; readonly handle: FileSystemFileHandle | null }>;
}

/** How files came: "dropped" on the window, or "opened" from outside it (a double click in the file manager). */
export type HandedHow = "dropped" | "opened";

/**
 * Calls onFiles with the files dropped together anywhere in the window, each with its handle where the
 * browser offers one, and in the desktop app with those the system hands over too. Shows the drop overlay
 * while dragging.
 */
export function installFileDrop(onFiles: (files: readonly HandedFile[], how: HandedHow) => void): void {
  const overlay = document.getElementById("drop-overlay");
  let depth = 0;
  const carriesFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const setOverlay = (on: boolean): void => {
    overlay?.classList.toggle("on", on);
  };
  window.addEventListener("dragenter", (e) => {
    if (!carriesFiles(e)) return;
    // files coming in: the readers of the formats the user opens, and of the types the files say they are, are warmed while
    // they drag (formatWarm.ts)
    if (depth++ === 0) {
      warmRecentFormats();
      warmFormatsOfTypes(Array.from(e.dataTransfer?.items ?? [], (item) => item.type));
    }
    setOverlay(true);
  });
  window.addEventListener("dragleave", (e) => {
    if (!carriesFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) setOverlay(false);
  });
  window.addEventListener("dragover", (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });
  window.addEventListener("drop", (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    depth = 0;
    setOverlay(false);
    // the handles are asked for now, all of them: once the event is over the browser gives none
    const handles = [...(e.dataTransfer?.items ?? [])]
      .filter((item) => item.kind === "file")
      .map((item) => ((item as DataTransferItem & HandleItem).getAsFileSystemHandle?.() ?? Promise.resolve(null)).catch(() => null));
    const files = [...(e.dataTransfer?.files ?? [])].map((file, i): HandedFile => ({
      name: file.name,
      file,
      load: async () => {
        const handle = await handles[i];
        return { file, handle: handle?.kind === "file" && handle.name === file.name ? (handle as FileSystemFileHandle) : null };
      },
    }));
    if (files.length) onFiles(files, "dropped");
  });

  const sh = shell();
  if (!sh) return;
  // in the desktop app the shell says when files are dragged over the window, and hands over the
  // files a double click, a drop on the icon or a second launch names
  sh.on("drag", (on) => {
    if (on) warmRecentFormats();
    setOverlay(on);
  });
  const deliver = (refs: ShellEvents["open"]): void => {
    if (!refs.length) return;
    const files = refs.map(({ dropped: _, ...ref }): HandedFile => ({ name: ref.name, load: () => picked(ref) }));
    onFiles(files, refs.some((ref) => ref.dropped) ? "dropped" : "opened");
  };
  sh.on("open", deliver);
  // the files the app was started with, or handed over before the page was ready: after the listener above
  sh.call("pending_take", {}).then(deliver, (err: unknown) => console.error(err));
}
