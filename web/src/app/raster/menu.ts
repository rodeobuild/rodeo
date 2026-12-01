// Modify › Bitmap: Rodeo's menu of the bitmap commands, which the Photoshop look spreads over its
// Image, Layer, Select, Filter and Edit menus by these rows' paths. Each part's rows come from the
// file that does the work, so each team owns its own rows. They are built as arrays, never as a
// function of rows, so that Work Like can find each row by its path ("Modify › Bitmap ›
// Adjustments › Levels…"); a row's state is read by its own enabled/checked functions.

import type { Row } from "../menu.ts";
import { ADJUST_ROWS, AUTO_ROWS, MODE_ROWS } from "./adjust/index.ts";
import { FILTER_ROWS } from "./filters/index.ts";
import { IMAGE_ROWS } from "./image.ts";
import { LAYER_ROWS } from "./layers.ts";
import { PIXEL_EDIT_ROWS, SELECT_ROWS } from "./select/menu.ts";
import { SLICE_ROWS } from "./sliceExport.ts";

/** The rows of Modify › Bitmap. */
export function bitmapMenuRows(): Row[] {
  const sel = SELECT_ROWS();
  return [
    ...LAYER_ROWS(),
    "-",
    ...IMAGE_ROWS(),
    "-",
    { label: "Mode", items: MODE_ROWS() },
    { label: "Adjustments", items: ADJUST_ROWS() },
    ...AUTO_ROWS(),
    "-",
    { label: "Filter", items: FILTER_ROWS() },
    "-",
    { label: "Pixel Selection", items: sel },
    ...PIXEL_EDIT_ROWS(),
    "-",
    ...SLICE_ROWS(),
  ];
}
