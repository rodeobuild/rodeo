// Every retouching mode of the Paint tool, in the order Photoshop's toolbox lists them: the
// healing and repair modes, the stamps, the history brushes, and the tone and detail brushes.
// (Built by the retouch team; see mode.ts.)

import type { PaintMode } from "./mode.ts";
import { CLONE_MODES } from "./retouchClone.ts";
import { HEAL_MODES } from "./retouchHeal.ts";
import { ART_HISTORY } from "./retouchArt.ts";
import { TONE_MODES } from "./retouchTone.ts";

/** Photoshop's order: the healing tools, the Clone Stamp, Pattern Stamp, History Brush, Art History Brush, and the tone brushes. */
export const RETOUCH_MODES: readonly PaintMode[] = [...HEAL_MODES, ...CLONE_MODES, ART_HISTORY, ...TONE_MODES];
