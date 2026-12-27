// The formats a drawing is saved in. A drawing's format is the extension its name ends in: one
// opened from house.3dm is a Rhino drawing, and Save writes a Rhino file back. Every format Rodeo
// writes (convert/formats.ts) can be saved to: the save dialog offers the drawing's own first, then
// Rodeo's own .rodeo file, then the rest in the table's order. A format Rodeo reads but doesn't write
// (DWG, Revit, Archicad…) is saved as a .rodeo file, which keeps the file it came from.

import { FORMATS, formatOfName } from "../convert/formats.ts";

/** A format a drawing can be saved in. */
export interface SaveFormat {
  /** the format's id, as convert/formats.ts names it ("vwx", "dxf", "3dm"…); a template is "vwx" too */
  readonly id: string;
  /** what the save dialog calls it ("Rhino 3DM") */
  readonly label: string;
  /** the extensions it is saved as, without the dot, the first the one a new file is given */
  readonly ext: readonly string[];
  readonly mime: string;
  /** whether the format holds the whole drawing (2D, 3D, sheets, records); the others hold what they can */
  readonly whole: boolean;
  /** whether it is a page or a picture of the drawing (PDF, SVG, EPS, EMF): Save As to one is a copy, and the window stays on the drawing */
  readonly page: boolean;
}

/** A template: a drawing saved for starting others from (File › New from Template). */
export const TEMPLATE_FORMAT: SaveFormat = { id: "vwx", label: "Vectorworks template", ext: ["sta"], mime: "application/octet-stream", whole: true, page: false };

/** The formats that are a page or a picture, not something to go on drawing in. */
const PAGES: ReadonlySet<string> = new Set(["pdf", "svg", "eps", "emf"]);

/** Every format a drawing is saved in, in the converter table's order. */
export const SAVE_FORMATS: readonly SaveFormat[] = FORMATS.filter((f) => f.writeExtensions.length > 0).map((f) => ({
  id: f.id,
  label: f.long,
  ext: f.writeExtensions,
  mime: f.mime,
  whole: f.kind === "drawing",
  page: PAGES.has(f.id),
}));

/** The extension a file name ends in, lower case and without the dot, or "" for none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The format a file of this name is saved in (by its extension), or null when Rodeo doesn't write it. A .sta is a template. */
export function saveFormatOf(name: string): SaveFormat | null {
  const ext = extensionOf(name);
  if (!ext) return null;
  if (TEMPLATE_FORMAT.ext.includes(ext)) return TEMPLATE_FORMAT;
  return SAVE_FORMATS.find((f) => f.ext.includes(ext)) ?? null;
}

/** Rodeo's own file, the format a drawing with no file of a format Rodeo writes is saved as. */
export const RODEO_FORMAT: SaveFormat = SAVE_FORMATS.find((f) => f.id === "rodeo")!;

/**
 * The format Save As starts on for a drawing named `name`: its own when Rodeo writes it, else a .rodeo file
 * (a drawing of a file Rodeo only reads, a DWG or a Revit project, keeps that file in it).
 */
export function defaultSaveFormat(name: string): SaveFormat {
  return saveFormatOf(name) ?? RODEO_FORMAT;
}

/**
 * The formats in the order a save dialog offers them: `first` first, then Rodeo's file, then the rest in
 * table order, the template last when `first` isn't one.
 */
export function saveFormatsFrom(first: SaveFormat): SaveFormat[] {
  const rest = SAVE_FORMATS.filter((f) => f !== first && f !== RODEO_FORMAT);
  return [first, ...(first === RODEO_FORMAT ? [] : [RODEO_FORMAT]), ...rest, ...(first === TEMPLATE_FORMAT ? [] : [TEMPLATE_FORMAT])];
}

/**
 * `name` with its extension made `format`'s ("house.3dm" as DXF is "house.dxf"). Only an extension
 * Rodeo reads or writes is replaced, so "my.house" becomes "my.house.dxf".
 */
export function nameIn(name: string, format: SaveFormat): string {
  const ext = extensionOf(name);
  // already that format's ("x.step" stays .step, not .stp)
  if (format.ext.includes(ext) && name.length > ext.length + 1) return name;
  return `${baseOf(name) || "Drawing"}.${format.ext[0]}`;
}

/** Extensions of the files the editor opens that the converter's table doesn't list: pictures, Photoshop, spreadsheets, Revit families. */
const OTHER_OPENED = new Set(["jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff", "heic", "heif", "psd", "psb", "csv", "tsv", "dif", "slk", "sylk", "xlsx", "xlsm", "rfa", "rte", "rft"]);

/** Whether Rodeo opens a file of this name, by its extension: every format the converter reads, a template, pictures, Photoshop files and spreadsheets. */
export function rodeoOpens(name: string): boolean {
  const ext = extensionOf(name);
  return ext !== "" && (OTHER_OPENED.has(ext) || formatOfName(name) !== null || TEMPLATE_FORMAT.ext.includes(ext));
}

/** `name` without an extension Rodeo reads or writes ("house" for "house.3dm"; "my.house" stays whole). */
export function baseOf(name: string): string {
  const ext = extensionOf(name);
  const known = ext !== "" && (OTHER_OPENED.has(ext) || formatOfName(name) !== null || saveFormatOf(name) !== null);
  return known ? name.slice(0, name.length - ext.length - 1) : name;
}

/**
 * Where a saved or exported file goes: downloaded (the Export menu), written where Save As chose,
 * or sent to a drive. Resolves once it is written; throws when it can't be.
 */
export type FileOut = (name: string, blob: Blob) => Promise<void>;

/**
 * The ids App.writeDrawingAs writes: one for each format in SAVE_FORMATS (saveFormats.check.ts keeps
 * the two in step). "vwx" covers the template too.
 */
export const WRITERS: readonly string[] = ["rodeo", "vwx", "dxf", "pdf", "svg", "eps", "emf", "ifc", "skp", "3dm", "glb", "obj", "fbx", "dae", "stl", "ply", "las", "3mf", "3ds", "usdz", "step", "iges"];
