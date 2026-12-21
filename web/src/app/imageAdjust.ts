// Vectorworks' image effects worked on a picture's pixels (imageEffects.ts is the dialog): the pixel maths is in
// @rodeo.build/psd (imageEffects.ts, psd.wasm once started), re-exported here. Auto-Level, which picks Exposure and
// Contrast from the picture, is there too: one pass over the picture when it is clicked.

export { applyEffects, isPlain, needsAlpha, NO_EFFECTS, type ImageEffects } from "@rodeo.build/psd/imageEffects";

/** Auto-Level: the Exposure and Contrast that stretch the picture's lightness (in @rodeo.build/psd, psd.wasm once started). */
export { autoLevel } from "@rodeo.build/psd/autoLevel";
