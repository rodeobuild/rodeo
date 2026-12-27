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
//   run is let go by the next 464. The call says it comes back for its run (format's CallOptions.comesBack): a module past
//   1 GB is otherwise started again at once, and the run was lost, the file read again in TypeScript (a second big project in
//   the converter's one worker: ac28jp left the module at 1,254 MB on its second import). A picture whose name or MIME type is not well-formed UTF-16 is the TypeScript's. Without
//   pictures decoded (Node, the checks, the command line) the fills keep their background colours and the surfaces their
//   colours, with one call.
//
// Anything the module hands back (or a trap) answers null: the caller reads the file with readArchicad and archicadBuilding.

import { NO_WASM } from "@rodeo.build/format";
import type { TextureImage } from "@rodeo.build/vwx/building";
import type { LibraryPicture, ArchicadPictures } from "./model.ts";
import { type DrawOrder, setDrawOrder, sortByDrawOrder } from "@rodeo.build/vwx/drawOrder";
import { archicadModelOf, archicadNotes, type ArchicadDrawingItem, type ArchicadModel, type ArchicadView, type PaletteOf } from "./building.ts";
import { LIBPART_CLASSES, LIBPART_CONTENT_CLASS, readLibraryFiles } from "./libparts.ts";
import { objectsInFile } from "./objects.ts";
import { withPartPictures } from "./partPictures.ts";
import { ARCHICAD_CLASSES } from "./read.ts";
import { wasm } from "./wasm.ts";

/** Files of fewer bytes than this are read in TypeScript (see above). 0: the module wins on every public project it is timed on. */
export const ROUTE_MIN_BYTES = 0;
/** Files past this many bytes are read in TypeScript (see above): 320 MB, past ac28jp (287 MB), whose module memory is 848 MiB after its pictures. */
export const ROUTE_MAX_BYTES = 320 * 1024 * 1024;

/** The classes readArchicad gathers, as the module takes them. */
const WANTED = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];
/** The classes the project's library files are read from. */
const LIBRARY = new Set([...LIBPART_CLASSES, LIBPART_CONTENT_CLASS]);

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

type ViewItem = ArchicadView["items"][number];

/**
 * Archicad's own drawings of a view's elements (archicadViewDrawings) as the module packs them (../rust/src/building_drafting.rs,
 * Drawn): each item's kind and its attributes by number, a polygon's count of points or a hatch's of strokes in `counts`, and the items' numbers one after
 * another, in millimetres. They are most of what a project with sections and elevations draws (hundreds of thousands of items):
 * making, writing and dropping a Value for each took the module about 0.6 s on a project with 600,000, and four typed arrays a
 * view halve the answer.
 */
interface DrawnItems {
  readonly kinds: Uint8Array;
  readonly styles: Uint32Array;
  readonly counts: Uint32Array;
  readonly numbers: Float64Array;
}

/**
 * A view's items: the first `behind` of its `own` (the pictures behind the building), the packed drawings as archicadViewDrawings
 * makes them, then the rest of its own. The items of one pen share its attributes, as the TypeScript's lines do (penOf).
 */
function viewItems(drawn: DrawnItems, styles: readonly ViewItem["attrs"][], category: number, own: readonly ViewItem[], behind: number): ViewItem[] {
  const { kinds, styles: styleOf, counts, numbers: n } = drawn;
  const made = kinds.length;
  const items = new Array<ViewItem>(made + own.length);
  for (let i = 0; i < behind; i++) items[i] = own[i]!;
  let at = 0;
  let polygon = 0;
  for (let i = 0; i < made; i++) {
    const kind = kinds[i]!;
    let shape: ViewItem["shape"];
    if (kind === 0) {
      shape = { kind: "line", a: { x: n[at]!, y: n[at + 1]! }, b: { x: n[at + 2]!, y: n[at + 3]! } };
      at += 4;
    } else if (kind === 1) {
      shape = { kind: "arc", center: { x: n[at]!, y: n[at + 1]! }, radius: n[at + 2]!, startAngle: n[at + 3]!, sweepAngle: n[at + 4]! };
      at += 5;
    } else if (kind === 2) {
      shape = { kind: "arc", center: { x: n[at]!, y: n[at + 1]! }, radius: n[at + 2]!, radiusY: n[at + 3]!, startAngle: n[at + 4]!, sweepAngle: n[at + 5]! };
      at += 6;
    } else if (kind === 5) {
      // a hatch: each stroke's two ends, the joins between strokes hidden (building.ts's strokesShapes)
      const strokes = counts[polygon++]!;
      const points = new Array<{ x: number; y: number }>(2 * strokes);
      for (let k = 0; k < points.length; k++, at += 2) points[k] = { x: n[at]!, y: n[at + 1]! };
      const hidden = new Array<number>(Math.max(0, strokes - 1));
      for (let k = 0; k < hidden.length; k++) hidden[k] = 2 * k + 1;
      shape = { kind: "polyline", points, closed: false, ...(hidden.length ? { hidden } : {}) };
    } else {
      const count = counts[polygon++]!;
      const points = new Array<{ x: number; y: number }>(count);
      for (let k = 0; k < count; k++, at += 2) points[k] = { x: n[at]!, y: n[at + 1]! };
      shape = { kind: "polygon", points, closed: kind === 4 };
    }
    items[behind + i] = { category, shape, attrs: styles[styleOf[i]!] };
  }
  for (let i = behind; i < own.length; i++) items[made + i] = own[i]!;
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
  let m = wasm.call(464, { wanted: WANTED, file, palette, pictures: !!pictures }, { comesBack: true }) as any;
  if (m === NO_WASM) return null;
  if (m.pictureFiles) {
    if (!pictures) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const files: { key: string; mime: string; bytes: Uint8Array; fill: boolean; texture: boolean; cutOut?: boolean }[] = m.pictureFiles;
    const fillFiles = new Map<string, LibraryPicture>(files.filter((f) => f.fill).map((f) => [f.key, { bytes: f.bytes, mime: f.mime }]));
    const textureFiles = new Map<string, LibraryPicture>(files.filter((f) => f.texture).map((f) => [f.key, { bytes: f.bytes, mime: f.mime, ...(f.cutOut ? { cutOut: true } : {}) }]));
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
  // each view's own items take their drawing order; Archicad's own drawings of its elements, which have none, go under them
  const views: ArchicadView[] = (d.views as (ArchicadView & { drawn?: DrawnItems; behind?: number })[]).map((v, i) => {
    const own = ordered(v.items, m.viewOrders[i]);
    const { drawn, behind = 0, ...view } = v;
    return { ...view, items: drawn ? viewItems(drawn, d.drawnStyles, d.drawnCategory, own, behind) : own };
  });
  const notes = archicadNotes(state.approximated, categories, [walls, slabs, openings, objects], m.problems, d.textured, state.shownIn);
  sortByDrawOrder(drawing);
  const model = archicadModelOf(fileName, { storeys: m.storeys, categories, materials: d.materials, textures, walls, slabs, openings, objects, lights: m.lights ?? [], drawing, skipped: state.skipped, notes, views, cameras: d.cameras, lineCounts: state.lineCounts });
  return withPartPictures(model, () => readLibraryFiles(objectsInFile(file, LIBRARY)).files, pictures?.decoder);
}
