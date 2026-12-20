// Starts raster's warm-up (formatWarm's warmFormat("raster"), with its own hot time: HOT_MS) the first time picture work is
// likely: most drawings never touch the picture tools, and the warm-up costs worker time for 2 s. Called from the places
// that make picture work likely (the drawing shown with a picture in it, a picture selected, the Bitmap menu opened, a
// picture tool chosen, the Photoshop look chosen); once per page, by the flag below.

import type { VwxDocument } from "@rodeo.build/vwx";
import { warmFormat } from "./formatWarm.ts";

/** The tools of the Bitmap set (toolbar.ts): choosing one of them is picture work. */
export const PICTURE_TOOLS: ReadonlySet<string> = new Set(["pxselect", "paint", "pxcrop"]);

let started = false;
/** Above 0 while code reads menu rows without a person opening them (search's command list): no warm-up then. */
let reading = 0;

/** Starts raster's warm-up, once per page. */
export function warmPictures(): void {
  if (started || reading > 0) return;
  started = true;
  void warmFormat("raster");
}

/** Whether a drawing holds a picture (an image object) on any layer: the drawing shown with one starts the warm-up. */
export function holdsPictures(doc: VwxDocument): boolean {
  return doc.layers().some((l) => doc.objects(l.id).some((o) => doc.object(o.id)?.shape?.kind === "image"));
}

/** Runs `read` without starting the warm-up: for walks over the menus (the Bitmap submenu builds its rows on reading). */
export function readingMenus<T>(read: () => T): T {
  reading++;
  try {
    return read();
  } finally {
    reading--;
  }
}
