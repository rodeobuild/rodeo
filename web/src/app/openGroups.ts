// Several files handed over at once: opened together in the file manager, or dropped on the window. Each one opens,
// except those that only belong to another: an OBJ's .mtl and pictures, a glTF's .bin, a shapefile's .dbf. By name
// alone, so nothing is read before its turn comes.

import { MESH_READERS, type MeshReader } from "./meshReaders.ts";

/** One of the files to open, with those of the others its reader may take. */
export interface Opening<T> {
  readonly file: T;
  readonly beside: readonly T[];
}

const PICTURE = /\.(png|jpe?g|gif|bmp|webp|tiff?)$/i;
/** A drawing that refers to others by name: xrefs, pictures and PDF underlays. */
const REFERS = /\.(dwg|dxf|dgn)$/i;
const REFERRED = /\.(dwg|dxf|pdf|png|jpe?g|gif|bmp|webp|tiff?)$/i;
const SHAPEFILE_PARTS = /\.(dbf|shx|prj|cpg|qpj|sbn|sbx|qix|shp\.xml)$/i;
const TILES = /\.(b3dm|i3dm|pnts|cmpt)$/i;

const stem = (name: string, end: RegExp): string => name.replace(end, "").toLowerCase();

/** A 3D model's format by its file's name, or null (meshImport.ts, meshFormat). */
type FormatOf = (name: string) => string | null;

/** Whether `lead`'s reader may take `other`: "its" when that is all `other` is for, "refers" when it opens by itself as well. */
function takes(lead: string, other: string, tileset: boolean, meshFormat: FormatOf): "its" | "refers" | null {
  if (REFERS.test(lead)) return REFERRED.test(other) ? "refers" : null;
  if (/\.svgz?$/i.test(lead)) return PICTURE.test(other) ? "refers" : null;
  if (/\.shp$/i.test(lead)) return SHAPEFILE_PARTS.test(other) && stem(other, SHAPEFILE_PARTS) === stem(lead, /\.shp$/i) ? "its" : null;
  const format = meshFormat(lead);
  // a tileset.json and its tiles are one model, which the .json opens
  if (tileset && /\.json$/i.test(lead)) return MESH_READERS["3dtiles"].beside.like.test(other) ? "its" : null;
  if (tileset && format === "3dtiles") return null;
  const reader: MeshReader | undefined = format && format in MESH_READERS ? MESH_READERS[format as keyof typeof MESH_READERS] : undefined;
  if (!reader?.beside?.like.test(other)) return null;
  // (a VRML world is taken by the one that inlines it, and is a model too)
  return meshFormat(other) ? "refers" : "its";
}

/**
 * What to open of `files`, in the order given, but for pictures and PDFs that a drawing among them may refer to: those
 * come last, so that one it used needn't open again (dxfImport.ts, wasTaken).
 */
export function openingsOf<T extends { readonly name: string }>(files: readonly T[], meshFormat: FormatOf): Opening<T>[] {
  const tileset = files.some((f) => TILES.test(f.name)) && files.some((f) => /\.json$/i.test(f.name));
  const taken = (lead: T, other: T): "its" | "refers" | null => (lead === other ? null : takes(lead.name, other.name, tileset, meshFormat));
  const open = files.filter((f) => !files.some((lead) => taken(lead, f) === "its"));
  const later = (f: T): boolean => (PICTURE.test(f.name) || /\.pdf$/i.test(f.name)) && open.some((lead) => taken(lead, f) === "refers");
  return [...open.filter((f) => !later(f)), ...open.filter(later)].map((file) => ({ file, beside: files.filter((f) => taken(file, f)) }));
}
