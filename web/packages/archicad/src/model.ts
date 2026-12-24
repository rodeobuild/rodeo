// The building model of an Archicad project (.pln, .pla, .tpl, Archicad 17 and later), read from the file's bytes or by ranges.
// The steps the editor's import runs before it writes the drawing: the file's objects decoded (read.ts), its image fills' and
// surfaces' pictures (decoded by the program, which has a canvas: `pictures`), and the building model (building.ts), with the
// colours of a blank millimetre drawing.
// Nothing is written here: the drawing is the editor's (or any program's) to make from the model.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { archicadBuilding, type ArchicadModel, type PaletteOf } from "./building.ts";
import { archicadBuildingOfFile, routesBuilding } from "./buildingRoute.ts";
import type { TextureImage } from "@rodeo.build/vwx/building";
import type { Rgb } from "./attributes.ts";
import { imageFillKeys, libraryImages, textureKeys } from "./imageColors.ts";
import { withPartPictures } from "./partPictures.ts";
import { isRof, type ReadRange } from "./pln.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { readArchicad } from "./read.ts";

/** A picture of the project's library: its bytes and MIME type (the files libraryImages finds). */
export interface LibraryPicture {
  bytes: Uint8Array;
  mime: string;
  /** its alpha cuts it out (a leaf, a photo tree): the texture image gets a mask where the picture is see-through at all */
  cutOut?: boolean;
}

/**
 * How a program decodes the project's pictures (a canvas's work; the editor's is web/src/app/archicadPictures.ts): each image
 * fill's average colour, from the library's picture the fill names, and each surface texture's picture, both by imageFileKey.
 * `files` are the library's pictures the fills (or the textures) name. Without a decoder the fills keep their background colours
 * and the surfaces their colours.
 */
export interface ArchicadPictures {
  imageFillColors(files: ReadonlyMap<string, LibraryPicture>): Promise<Map<string, Rgb>>;
  surfaceTextureImages(files: ReadonlyMap<string, LibraryPicture>): Promise<Map<string, TextureImage>>;
}

/** The drawing's palette colours, each as its index and its 0..255 channels. */
function paletteColours(s: EditSession): { index: number; r: number; g: number; b: number }[] {
  return s.doc
    .colors()
    .map((c) => {
      const m = /^#([0-9a-f]{6})/i.exec(c.css);
      return m ? { index: c.index, r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16) } : null;
    })
    .filter((c) => c !== null);
}

/** The drawing's palette as archicad.wasm takes it (buildingRoute.ts): [index, r, g, b] for each colour, in paletteOf's order. */
export function paletteTable(s: EditSession): number[] {
  const table = wasm.call(504, s.doc.colors().map((c) => ({ index: c.index, css: c.css })));
  return table === NO_WASM ? paletteTableTs(s) : (table as number[]);
}

/** paletteTable in TypeScript (the module's op 504 gives the same table; it is the fallback). */
export function paletteTableTs(s: EditSession): number[] {
  return paletteColours(s).flatMap((p) => [p.index, p.r, p.g, p.b]);
}

/** The drawing's palette colour nearest each colour asked for (0..255 channels). */
export function paletteOf(s: EditSession): PaletteOf {
  const palette = paletteColours(s);
  const seen = new Map<number, number>();
  return (c) => {
    const key = (c.r << 16) | (c.g << 8) | c.b;
    let best = seen.get(key);
    if (best === undefined) {
      let d = Infinity;
      best = 0;
      for (const p of palette) {
        const e = (p.r - c.r) ** 2 + (p.g - c.g) ** 2 + (p.b - c.b) ** 2;
        if (e < d) [d, best] = [e, p.index];
      }
      seen.set(key, best);
    }
    return best;
  };
}

/**
 * The building model of the Archicad file `fileName` of `size` bytes, read by `read` (a range of the file). `progress` hears
 * each step, and the percentage of the walk through the file; `pictures` decodes the pictures of image fills and textures. Throws
 * when the file is not an Archicad 17+ project.
 */
export async function readArchicadModel(read: ReadRange, size: number, fileName: string, progress?: (step: string) => void, pictures?: ArchicadPictures): Promise<ArchicadModel> {
  if (!isRof(await read(0, 8))) throw new Error("it isn't an Archicad 17 or later file");
  // a file the module's gate takes is made in one archicad.wasm call (buildingRoute.ts), the same model
  if (routesBuilding(size)) {
    progress?.("Reading the project");
    const routed = await archicadBuildingOfFile(await read(0, size), fileName, paletteTable(openVwx(blankDrawing("mm"))), pictures && { decoder: pictures, paletteOf: paletteOf(openVwx(blankDrawing("mm"))) });
    if (routed) return routed;
  }
  let shown = -1;
  const r = await readArchicad(
    read,
    size,
    (fraction) => {
      const percent = Math.floor(fraction * 100);
      if (percent !== shown) progress?.(`Reading the project (${(shown = percent)}%)`);
    },
    progress,
  );
  progress?.("Sorting the elements");
  const imageColors = (await pictures?.imageFillColors(libraryImages(r, imageFillKeys(r)))) ?? new Map<string, Rgb>();
  const textureImages = (await pictures?.surfaceTextureImages(libraryImages(r, textureKeys(r)))) ?? new Map<string, TextureImage>();
  return withPartPictures(archicadBuilding(r, fileName, paletteOf(openVwx(blankDrawing("mm"))), imageColors, textureImages), () => r.library ?? [], pictures);
}
