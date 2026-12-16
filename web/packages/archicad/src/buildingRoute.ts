// The building model of a whole Archicad file in one archicad.wasm call (operation 464, ../rust/src/building_walls.rs): the
// file's bytes read by the crate's own readers, then archicadBuilding's stages (setup, walls, slabs, openings, roofs, meshes,
// morphs, shells, beams and columns, stairs and railings, archicadObjects with the placed parts' GDL runs, archicadDrafting),
// answering what archicadBuilding makes, the same to the bit (archicadBuildingRouteWasm.check.ts). It is routed only where it
// beats the TypeScript (readArchicad, then archicadBuilding, with the module's readers and runs), on the first call and warm:
//
// - files up to ROUTE_MAX_BYTES (the table is in docs/formats/pln.md, Next 18). Every public sample up to 124 MB is answered by
//   the module, the same model. Paired fresh-process timings (2026-12-16, load about 11, best of 5 a side): on the five public
//   8 to 15 MB projects the module wins its first call (82 to 160 against 95 to 183 ms) and its warm call (35 to 97 against 48
//   to 97 ms; DEMO ties warm), so ROUTE_MIN_BYTES is 0. No public Archicad file is under 1 MB to test smaller files.
//   Pavilion_Final.pla (124 MB) is 26% faster on its first call and 17% warm, aut30.pln (144 MB) 32% and 31% (Node, best of 3
//   fresh processes a side). In the editor's worker in headless Chromium (2026-12-16, three fresh pages a side, the same
//   archicad.wasm with and without the route) both still win: Pavilion 862 against 1,032 ms first import, 829 against 1,001 the
//   second; aut30 1,375 against 1,504, 1,351 against 1,475. ger30.pln (233 MB) wins in Node (1,768 against 1,984 first call,
//   1,547 against 1,751 warm) but loses in Chromium (2,349 against 2,193 first import, 2,324 against 2,194 the second), so the
//   cap is 160 MB until the routed path's browser cost is found (Next 18). ac28jp.pla (287 MB) is past it either way: its module
//   memory is 1.68 GB, past the 1 GB the module restarts at.
//   The whole file is also held in memory to be sent, which the ranged read (readArchicad) never does.
// - not a file whose packed library holds a picture an image fill or a surface's texture shows, when the program decodes
//   pictures (`pictures`: the editor's canvas, archicadPictures.ts): the module hands such a file back after reading its
//   attributes. Without pictures decoded (Node, the checks, the command line) the fills keep their background colours and the
//   surfaces their colours either way.
//
// Anything the module hands back (or a trap) answers null: the caller reads the file with readArchicad and archicadBuilding.

import { NO_WASM } from "@rodeo.build/format";
import type { TextureImage } from "@rodeo.build/vwx/building";
import { type DrawOrder, setDrawOrder, sortByDrawOrder } from "@rodeo.build/vwx/drawOrder";
import { archicadModelOf, archicadNotes, type ArchicadDrawingItem, type ArchicadModel, type ArchicadView } from "./building.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { ARCHICAD_CLASSES } from "./read.ts";
import { wasm } from "./wasm.ts";

/** Files of fewer bytes than this are read in TypeScript (see above). 0: the module wins on every public project it is timed on. */
export const ROUTE_MIN_BYTES = 0;
/** Files past this many bytes are read in TypeScript (see above): 160 MB, past aut30 and short of ger30, which loses in Chromium. */
export const ROUTE_MAX_BYTES = 160 * 1024 * 1024;

/** The classes readArchicad gathers, as the module takes them. */
const WANTED = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];

/** Whether a file of `size` bytes goes to the module (archicadBuildingOfFile) rather than readArchicad and archicadBuilding. */
export function routesBuilding(size: number): boolean {
  return wasm.inUse() && size >= ROUTE_MIN_BYTES && size <= ROUTE_MAX_BYTES;
}

/**
 * Gives each item the drawing order the module sent apart from it (three numbers an item: 1 and its level and sequence, or 0
 * for none), kept beside the item (setDrawOrder) as archicadBuilding's items have it.
 */
function ordered<T extends object>(items: T[], orders: Float64Array): T[] {
  for (let i = 0; i < items.length; i++) if (orders[3 * i] === 1) setDrawOrder(items[i]!, [orders[3 * i + 1]!, orders[3 * i + 2]!] as DrawOrder);
  return items;
}

/**
 * archicadBuilding's model of the whole Archicad file `file` (its bytes), named `fileName`, from the module; `palette` is the
 * drawing's colours ([index, r, g, b, …], model.ts's paletteTable), whose nearest each pen takes as paletteOf gives it, and
 * `pictures` says the caller decodes the library's pictures (a file whose library holds one it needs is then handed back).
 * Null when the module is not in use or hands the file back.
 */
export function archicadBuildingOfFile(file: Uint8Array, fileName: string, palette: readonly number[], pictures = false): ArchicadModel | null {
  if (!wasm.inUse()) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = wasm.call(464, { wanted: WANTED, file, palette, pictures }) as any;
  if (m === NO_WASM) return null;
  const d = m.drafting;
  const state = m.state;
  const categories = state.categories;
  const walls = m.walls;
  const slabs = m.slabs;
  const openings = m.openings;
  const objects = m.objects;
  const textures: TextureImage[] = d.textures;
  const drawing: ArchicadDrawingItem[] = [...m.drawing, ...ordered(d.drawing, m.drawingOrders)];
  const views: ArchicadView[] = d.views;
  views.forEach((v, i) => ordered(v.items, m.viewOrders[i]));
  const notes = archicadNotes(state.approximated, categories, [walls, slabs, openings, objects], m.problems, d.textured);
  sortByDrawOrder(drawing);
  return archicadModelOf(fileName, { storeys: m.storeys, categories, materials: d.materials, textures, walls, slabs, openings, objects, drawing, skipped: state.skipped, notes, views, cameras: d.cameras, lineCounts: state.lineCounts });
}
