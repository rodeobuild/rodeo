// Every mode of the Paint tool, in the order Photoshop's toolbox lists them.

import { BASIC_MODES } from "./basic.ts";
import type { PaintMode } from "./mode.ts";
import { RETOUCH_MODES } from "./retouch.ts";

export const PAINT_MODES: readonly PaintMode[] = [...BASIC_MODES, ...RETOUCH_MODES];

/** A mode by its id. */
export function paintMode(id: string): PaintMode | undefined {
  return PAINT_MODES.find((m) => m.id === id);
}
