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
//   second; aut30 1,375 against 1,504, 1,351 against 1,475. ger30.pln (233 MB) wins in Node (since the library parts went by index,
//   b60bcaebb: 1,506 against 2,094 first call, 1,295 against 1,824 warm). In the editor's worker in headless Chromium (2026-12-16, a dev server a side, three fresh pages a
//   side, the module in use on both; A at the 320 MB cap, B at 1 byte, which the step log's percentage steps confirm), ger30 is
//   routed 2,562 against 2,749 first import and 2,580 against 2,675 warm (it has no pictures; its module memory is 739 MB).
//   aut30 has no pictures either (560 MB): 1,662 against 1,904 first and 1,605 against 1,933 warm.
//   ac28jp.pla (287 MB) is routed too (320 MB cap). In a Chromium run before the cap moved it won (5,475 against 6,364 first,
//   4,938 against 6,415 warm, with its pictures) at 968 MiB of module memory. Operation 464 now copies the library's parts into
//   compact GSM files (the sections the parameters, scripts and runs read) and frees the library's content class and the embedded
//   class once they are read, so the picture finish (465) peaks at 739 MB natively and its memory is 848 MiB in Node (after 464
//   too). Chromium at that tip (25a021f10, the editor's worker, three fresh pages a side, the module in use on both, A at the 320
//   MB cap, B at 1 byte, the path confirmed from the step log), best / median ms: ac28jp first import 4,340 / 4,489 against 5,172 /
//   5,174, second 4,261 / 4,292 against 5,072 / 5,129; ger30 2,148 / 2,216 against 2,333 / 2,354, second 2,176 / 2,180 against
//   2,306 / 2,316; aut30 1,390 / 1,397 against 1,600 / 1,617, second 1,359 against 1,569. Next 18, 21 and 22 in docs/formats/pln.md.
//   The whole file is also held in memory to be sent, which the ranged read (readArchicad) never does.
// - a file whose packed library holds a picture an image fill or a surface's texture shows, when the program decodes pictures
//   (`pictures`: the editor's canvas, archicadPictures.ts), takes two calls on one run, as rvt's revitBuilding does with its IFC
//   text. Operation 464 answers the library's picture files (the bytes of each picture the fills and textures name:
//   imageColors.ts's libraryImages, the first of each name, in library order) and keeps its run in the module (the gathered
//   classes; rodeo_held counts it). The program decodes them (the browser's decoder; the average colours and the texture
//   images, as the TypeScript path does) and operation 465 finishes that run with them (`imageFills`: each fill's palette
//   colour, `textureImages`), the same model as archicadBuilding with the decoded pictures. The file is read once. A waiting
//   run is let go by the next 464. A picture whose name or MIME type is not well-formed UTF-16 is the TypeScript's. Without
//   pictures decoded (Node, the checks, the command line) the fills keep their background colours and the surfaces their
//   colours, with one call.
//
// Anything the module hands back (or a trap) answers null: the caller reads the file with readArchicad and archicadBuilding.

import { NO_WASM } from "@rodeo.build/format";
import type { TextureImage } from "@rodeo.build/vwx/building";
import type { LibraryPicture, ArchicadPictures } from "./model.ts";
import { type DrawOrder, setDrawOrder, sortByDrawOrder } from "@rodeo.build/vwx/drawOrder";
import { archicadModelOf, archicadNotes, type ArchicadDrawingItem, type ArchicadModel, type ArchicadView, type PaletteOf } from "./building.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { ARCHICAD_CLASSES } from "./read.ts";
import { wasm } from "./wasm.ts";

/** Files of fewer bytes than this are read in TypeScript (see above). 0: the module wins on every public project it is timed on. */
export const ROUTE_MIN_BYTES = 0;
/** Files past this many bytes are read in TypeScript (see above): 320 MB, past ac28jp (287 MB), whose module memory is 848 MiB after its pictures. */
export const ROUTE_MAX_BYTES = 320 * 1024 * 1024;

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
 * drawing's colours ([index, r, g, b, …], model.ts's paletteTable), whose nearest each pen takes as paletteOf gives it. `pictures`
 * is the program's decoder of the library's pictures (its `decoder`) and the drawing's `paletteOf` (the palette colour of a fill's
 * average colour): the pictures the module names are decoded by it, then the model is made with them (see above).
 * Null when the module is not in use or hands the file back.
 */
export async function archicadBuildingOfFile(file: Uint8Array, fileName: string, palette: readonly number[], pictures?: { decoder: ArchicadPictures; paletteOf: PaletteOf }): Promise<ArchicadModel | null> {
  if (!wasm.inUse()) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let m = wasm.call(464, { wanted: WANTED, file, palette, pictures: !!pictures }) as any;
  if (m === NO_WASM) return null;
  if (m.pictureFiles) {
    if (!pictures) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const files: { key: string; mime: string; bytes: Uint8Array; fill: boolean; texture: boolean }[] = m.pictureFiles;
    const fillFiles = new Map<string, LibraryPicture>(files.filter((f) => f.fill).map((f) => [f.key, { bytes: f.bytes, mime: f.mime }]));
    const textureFiles = new Map<string, LibraryPicture>(files.filter((f) => f.texture).map((f) => [f.key, { bytes: f.bytes, mime: f.mime }]));
    const imageColors = await pictures.decoder.imageFillColors(fillFiles);
    const textureImages = await pictures.decoder.surfaceTextureImages(textureFiles);
    const imageFills = [...imageColors].map(([key, c]) => ({ key, fill: pictures.paletteOf(c) }));
    const decoded = [...textureImages].map(([key, image]) => ({ key, image }));
    m = wasm.call(465, { imageFills, textureImages: decoded }) as any;
    if (m === NO_WASM || m.pictureFiles) return null;
  }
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
  return archicadModelOf(fileName, { storeys: m.storeys, categories, materials: d.materials, textures, walls, slabs, openings, objects, lights: m.lights ?? [], drawing, skipped: state.skipped, notes, views, cameras: d.cameras, lineCounts: state.lineCounts });
}
