// Attributes the Rhino reader keeps beside an object's geometry, read through rhino3dm (no DOM): the order the
// file draws its objects in (display order: back, normal, front), the user strings of objects, layers and the
// document, the per-view colours a layer can take, and the name of a text's font. rhino.ts calls these as it reads.

import type { File3dm, Font } from "rhino3dm";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A user string: the key it is kept under and its value. */
export type UserString = [key: string, value: string];

/** A layer's colour in one view, where the view gives the layer its own (Rhino's per-viewport colour). */
export interface ViewLayerColour {
  /** the layer's full path, as the class it comes in on */
  readonly layer: string;
  /** the view's name */
  readonly view: string;
  /** 0 to 255 channels */
  readonly colour: { readonly r: number; readonly g: number; readonly b: number };
}

/** A rhino3dm table: how many entries it has, and each by index. */
interface Table<T> {
  readonly count: number;
  get(index: number): T;
}

/** Frees a rhino3dm object that has a delete (its memory is the wasm's), which the caller got and owns. */
function free(o: object | null | undefined): void {
  (o as { delete?: () => void } | null | undefined)?.delete?.();
}

/**
 * The user strings an object, layer or the document keeps, as key and value pairs in their order. Rhino's own keys,
 * which start with "$" (such as the original id of a block instance's object), are not the user's: they are left out
 * and counted in `internal`.
 */
export function userStringsOf(owner: { getUserStrings(): string[] }): { strings: UserString[]; internal: number } {
  const strings: UserString[] = [];
  let internal = 0;
  for (const pair of owner.getUserStrings() as unknown as unknown[]) {
    if (!Array.isArray(pair) || typeof pair[0] !== "string" || typeof pair[1] !== "string") continue;
    if (pair[0].startsWith("$")) internal++;
    else strings.push([pair[0], pair[1]]);
  }
  return { strings, internal };
}

/** The document's own user strings (its key and value pairs), in the file's order; the layout fields read the same table (rhinoFields.ts). */
export function documentStringsOf(file: File3dm): UserString[] {
  const out: UserString[] = [];
  try {
    // the table belongs to the file, which frees it
    const table = file.strings();
    for (let i = 0; i < table.count; i++) {
      const kv = table.get(i) as unknown;
      if (Array.isArray(kv) && typeof kv[0] === "string" && typeof kv[1] === "string") out.push([kv[0], kv[1]]);
    }
  } catch {
    // a file whose strings can't be read: none are given
  }
  return out;
}

/**
 * The file's objects' indexes in the order they are drawn: by display order (Rhino's back at -1, normal at 0, front
 * at 1), objects of one display order in the table's order. A file with no display orders gives the table's order.
 */
export function drawOrder(objects: Table<{ attributes(): { displayOrder: number } }>): number[] {
  const keys: { i: number; order: number }[] = [];
  for (let i = 0; i < objects.count; i++) {
    const o = objects.get(i);
    const a = o.attributes();
    keys.push({ i, order: a.displayOrder });
    free(a);
    free(o);
  }
  if (keys.every((k) => k.order === 0)) return keys.map((k) => k.i);
  return keys.sort((x, y) => x.order - y.order || x.i - y.i).map((k) => k.i);
}

/**
 * Each layer's colour in each view that gives it its own. rhino3dm gives a layer's colour for a view by the view's
 * viewport id and says nothing when the view has none, so a colour the same as the layer's own is left out. Per-view
 * visibility is not given by rhino3dm 8.35 and is not read.
 */
export function viewLayerColours(file: File3dm): ViewLayerColour[] {
  const out: ViewLayerColour[] = [];
  const views = file.views();
  const viewIds: { name: string; id: string }[] = [];
  for (let i = 0; i < views.count; i++) {
    // the view is the table's (deleting it crashes rhino3dm); its viewport is a copy
    const v = views.get(i);
    const vp = v.getViewport();
    viewIds.push({ name: v.name, id: String(vp.id) });
    free(vp);
  }
  if (viewIds.length === 0) return out;
  const layers = file.layers();
  for (let i = 0; i < layers.count; i++) {
    const l = layers.get(i);
    try {
      const own = l.color as { r: number; g: number; b: number } | undefined;
      for (const view of viewIds) {
        const c = l.perViewportColor(view.id) as { r: number; g: number; b: number } | null;
        if (!c || typeof c.r !== "number") continue;
        if (own && c.r === own.r && c.g === own.g && c.b === own.b) continue;
        out.push({ layer: l.fullPath, view: view.name, colour: { r: c.r, g: c.g, b: c.b } });
      }
    } finally {
      free(l);
    }
  }
  return out;
}

/** A text's font as a short name for the log: its family (or face), and bold or italic where it is. */
/** A text's font as a short name for the log (rhino.wasm's operation 62), or fontNameOfTs's where no module is in use. */
export function fontNameOf(f: Pick<Font, "quartetName" | "faceName" | "bold" | "italic">): string {
  const got = wasm.call(62, [f.quartetName ?? "", f.faceName ?? "", !!f.bold, !!f.italic]);
  return got === NO_WASM ? fontNameOfTs(f) : (got as string);
}

/** fontNameOf in TypeScript (the module's operation 62 is the same steps, rust/src/small.rs). */
export function fontNameOfTs(f: Pick<Font, "quartetName" | "faceName" | "bold" | "italic">): string {
  const family = f.quartetName || f.faceName || "no font name";
  return `font ${family}${f.bold ? " bold" : ""}${f.italic ? " italic" : ""}`;
}

