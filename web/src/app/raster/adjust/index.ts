// Modify › Bitmap › Adjustments, Mode and the Auto commands. The rows are small; each one loads its
// dialog (specs.ts) or its maths (tone.ts, mode.ts) only when it runs, so the menus stay light. Every
// row is off with no image selected, and says so.

import type { Row } from "../../menu.ts";
import type { CommandSpec } from "../run.ts";
import type { Raster } from "@rodeo.build/raster/types";
import { targetImage } from "../pixels.ts";

/** Off unless one image is selected: the reason says what to do. */
const onImage = {
  enabled: (): boolean => targetImage() !== null,
  why: (): string | null => (targetImage() ? null : "Select an image first"),
} as const;

/** Opens a command's dialog on the target image; `load` brings in its spec. */
async function dialog(load: () => Promise<CommandSpec>): Promise<void> {
  const [R, spec] = await Promise.all([import("../run.ts"), load()]);
  await R.runDialog(spec);
}

/** Runs a command with no dialog on the target image, as one undo step named `title`. */
async function now(title: string, load: () => Promise<(src: Raster, dst: Raster) => void>): Promise<void> {
  const [R, fn] = await Promise.all([import("../run.ts"), load()]);
  await R.runNow(title, (src, dst) => fn(src, dst));
}

/** A row that opens a dialog. */
/** A row's key in the picture tools' sense ("Bitmap › Levels…"), joined so the text finder doesn't take it for words. */
function sensed(label: string): string {
  return ["Bitmap", label].join(" › ");
}

function dialogRow(label: string, load: () => Promise<CommandSpec>): Row {
  // keyed in the Bitmap sense: "Levels…" here is the picture's tones, not a building's (i18n.ts)
  return { label, i18n: sensed(label), ...onImage, run: () => void dialog(load) };
}

/** A row that runs a command at once. */
function nowRow(label: string, title: string, load: () => Promise<(src: Raster, dst: Raster) => void>): Row {
  return { label, i18n: sensed(label), ...onImage, run: () => void now(title, load) };
}

/** Modify › Bitmap › Adjustments (the rows the Photoshop look places in Image › Adjustments). */
export function ADJUST_ROWS(): Row[] {
  const specs = () => import("./specs.ts");
  const tone = () => import("@rodeo.build/raster/adjust/tone");
  return [
    dialogRow("Brightness/Contrast…", () => specs().then((s) => s.brightnessSpec())),
    dialogRow("Levels…", () => specs().then((s) => s.levelsSpec())),
    dialogRow("Curves…", () => specs().then((s) => s.curvesSpec())),
    dialogRow("Exposure…", () => specs().then((s) => s.exposureSpec())),
    "-",
    dialogRow("Vibrance…", () => specs().then((s) => s.vibranceSpec())),
    dialogRow("Hue/Saturation…", () => specs().then((s) => s.hueSatSpec())),
    dialogRow("Color Balance…", () => specs().then((s) => s.colorBalanceSpec())),
    dialogRow("Black & White…", () => specs().then((s) => s.blackWhiteSpec())),
    dialogRow("Photo Filter…", () => specs().then((s) => s.photoFilterSpec())),
    dialogRow("Channel Mixer…", () => specs().then((s) => s.channelMixerSpec())),
    "-",
    nowRow("Invert", "Invert", () => tone().then((t) => t.invert)),
    dialogRow("Posterize…", () => specs().then((s) => s.posterizeSpec())),
    dialogRow("Threshold…", () => specs().then((s) => s.thresholdSpec())),
    dialogRow("Gradient Map…", () => specs().then((s) => s.gradientMapSpec())),
    dialogRow("Selective Color…", () => specs().then((s) => s.selectiveColorSpec())),
    "-",
    dialogRow("Shadows/Highlights…", () => specs().then((s) => s.shadowsSpec())),
    "-",
    nowRow("Desaturate", "Desaturate", () => tone().then((t) => t.desaturate)),
    dialogRow("Replace Color…", () => specs().then((s) => s.replaceColorSpec())),
    nowRow("Equalize", "Equalize", () => tone().then((t) => t.equalize)),
  ];
}

/** Modify › Bitmap › Mode: Bitmap…, Grayscale, Indexed Color… and RGB Color. */
export function MODE_ROWS(): Row[] {
  const specs = () => import("./specs.ts");
  const tone = () => import("@rodeo.build/raster/adjust/tone");
  return [
    dialogRow("Bitmap…", () => specs().then((s) => s.bitmapSpec())),
    nowRow("Grayscale", "Grayscale", () => tone().then((t) => t.grayscale)),
    dialogRow("Indexed Color…", () => specs().then((s) => s.indexedSpec())),
    // the picture is already RGB: the row is there as Photoshop lists it, and does nothing
    { label: "RGB Color", ...onImage, run: () => undefined },
  ];
}

/** Modify › Bitmap › Auto Tone, Auto Contrast and Auto Color. */
export function AUTO_ROWS(): Row[] {
  const tone = () => import("@rodeo.build/raster/adjust/tone");
  return [
    nowRow("Auto Tone", "Auto Tone", () => tone().then((t) => t.autoTone)),
    nowRow("Auto Contrast", "Auto Contrast", () => tone().then((t) => t.autoContrast)),
    nowRow("Auto Color", "Auto Color", () => tone().then((t) => t.autoColor)),
  ];
}
