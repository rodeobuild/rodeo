// The dialogs of the Adjustments and Mode commands: each one's settings, their ranges and defaults
// as Photoshop's dialogs have them, and the maths it runs (the functions in tone.ts, colour.ts and
// mode.ts). index.ts's menu rows open these through run.ts, which is loaded only when one is used.

import type { CommandSpec } from "../run.ts";
import { background, foreground } from "../colors.ts";
import { hexOf, rgbOf } from "@rodeo.build/raster/types";
import { imageBox, targetImage } from "../pixels.ts";
import { lutAll } from "@rodeo.build/raster/adjust/color";
import { blackAndWhite, colorBalance, channelMixer, hueSaturation, photoFilter, replaceColor, selectiveColor, shadowsHighlights, vibrance, type Groups, type MixRow } from "@rodeo.build/raster/adjust/colour";
import { bitmapDiffusion, bitmapHalftone, bitmapPattern, bitmapThreshold, indexedColor, type DitherKind, type PaletteKind } from "./mode.ts";
import { brightnessContrast, exposureLut, gradientMap, levelsApply, curvesApply, posterize, threshold, type CurvesState, type LevelsState, type Stop } from "@rodeo.build/raster/adjust/tone";
import { groupedParam, type GroupedDef } from "./ui.ts";
import { levelsParam, thresholdParam } from "./levelsUi.ts";
import { curvesParam } from "./curvesUi.ts";

/** Photoshop's Photo Filter choices and their colours. */
const FILTERS: readonly [string, string, string][] = [
  ["warming85", "Warming Filter (85)", "#ec8a00"],
  ["warmingLBA", "Warming Filter (LBA)", "#fa9600"],
  ["warming81", "Warming Filter (81)", "#ebb113"],
  ["cooling80", "Cooling Filter (80)", "#006dff"],
  ["coolingLBB", "Cooling Filter (LBB)", "#005dff"],
  ["cooling82", "Cooling Filter (82)", "#00b5ff"],
  ["red", "Red", "#ea1a1a"],
  ["orange", "Orange", "#f38417"],
  ["yellow", "Yellow", "#f9e31c"],
  ["green", "Green", "#19c919"],
  ["cyan", "Cyan", "#1de9e9"],
  ["blue", "Blue", "#1d35ea"],
  ["violet", "Violet", "#9b1de9"],
  ["magenta", "Magenta", "#e31ae3"],
  ["sepia", "Sepia", "#ac7a33"],
  ["deepRed", "Deep Red", "#ff0000"],
  ["deepBlue", "Deep Blue", "#0022cd"],
  ["deepEmerald", "Deep Emerald", "#008c00"],
  ["deepYellow", "Deep Yellow", "#ffd500"],
  ["underwater", "Underwater", "#00c1b1"],
];

/** Gradient Map's gradients: colour stops from dark to light (Foreground to Background uses the colours). */
const GRADIENTS: readonly { readonly id: string; readonly label: string; readonly stops: readonly Stop[] }[] = [
  { id: "fgbg", label: "Foreground to Background", stops: [] },
  { id: "black", label: "Black", stops: [stop(0, "#000000"), stop(1, "#000000")] },
  { id: "white", label: "White", stops: [stop(0, "#ffffff"), stop(1, "#ffffff")] },
  { id: "violet", label: "Violet", stops: [stop(0, "#000000"), stop(0.5, "#7a2ec4"), stop(1, "#f0e0ff")] },
  { id: "orange", label: "Orange", stops: [stop(0, "#2a0a00"), stop(0.5, "#ff7f00"), stop(1, "#fff4e6")] },
  { id: "blue", label: "Blue", stops: [stop(0, "#0b0b40"), stop(0.5, "#2a5ed8"), stop(1, "#e6f4ff")] },
  { id: "red", label: "Red", stops: [stop(0, "#2a0000"), stop(0.5, "#d62a2a"), stop(1, "#ffe6e6")] },
  { id: "yellow", label: "Yellow", stops: [stop(0, "#2a2000"), stop(0.5, "#e8c02a"), stop(1, "#fffbe0")] },
  { id: "copper", label: "Copper", stops: [stop(0, "#000000"), stop(0.5, "#b87333"), stop(1, "#ffd0a0")] },
  { id: "chrome", label: "Chrome", stops: [stop(0, "#101010"), stop(0.4, "#8c9199"), stop(0.6, "#d8dde3"), stop(1, "#ffffff")] },
  {
    id: "spectrum",
    label: "Spectrum",
    stops: [stop(0, "#2a0080"), stop(0.2, "#0000ff"), stop(0.4, "#00ffff"), stop(0.6, "#00ff00"), stop(0.8, "#ffff00"), stop(1, "#ff0000")],
  },
];

/** A gradient stop from a hex colour at place `at` (0–1). */
function stop(at: number, hex: string): Stop {
  const c = rgbOf(hex);
  return { at, r: c.r, g: c.g, b: c.b };
}

/** The drawing's target image box, read when a dialog opens (null with no image). */
function targetBox(): ReturnType<typeof imageBox> | null {
  const obj = targetImage();
  return obj ? imageBox(obj) : null;
}

/** Pixels per inch of the target as its picture has them, from the pixel width `w` and the box. */
function ppiOf(w: number, box: ReturnType<typeof imageBox> | null): number {
  return box && box.x1 > box.x0 ? (w / (box.x1 - box.x0)) * 25.4 : 300;
}

const slide = (key: string, label: string, min: number, max: number, value: number, unit?: string, step?: number) => ({ key, label, min, max, value, unit, step });

/** Brightness/Contrast… */
export function brightnessSpec(): CommandSpec {
  return {
    title: "Brightness/Contrast",
    remember: "brightness-contrast",
    params: [
      { kind: "slider", id: "brightness", label: "Brightness", min: -150, max: 150, value: 0 },
      { kind: "slider", id: "contrast", label: "Contrast", min: -50, max: 100, value: 0 },
      { kind: "check", id: "legacy", label: "Use Legacy", value: false },
    ],
    apply: (src, dst, v) => brightnessContrast(src, dst, v.brightness as number, v.contrast as number, v.legacy as boolean),
  };
}

/** Levels… */
export function levelsSpec(): CommandSpec {
  return {
    title: "Levels",
    params: [levelsParam()],
    apply: (src, dst, v) => levelsApply(src, dst, v.levels as LevelsState),
  };
}

/** Curves… */
export function curvesSpec(): CommandSpec {
  return {
    title: "Curves",
    params: [curvesParam()],
    apply: (src, dst, v) => curvesApply(src, dst, v.curves as CurvesState),
  };
}

/** Exposure… */
export function exposureSpec(): CommandSpec {
  return {
    title: "Exposure",
    remember: "exposure",
    params: [
      { kind: "slider", id: "exposure", label: "Exposure", min: -20, max: 20, step: 0.01, value: 0 },
      { kind: "slider", id: "offset", label: "Offset", min: -0.5, max: 0.5, step: 0.0001, value: 0 },
      { kind: "slider", id: "gamma", label: "Gamma Correction", min: 0.01, max: 9.99, step: 0.01, value: 1 },
    ],
    apply: (src, dst, v) => lutAll(src, dst, exposureLut(v.exposure as number, v.offset as number, v.gamma as number)),
  };
}

/** Vibrance… */
export function vibranceSpec(): CommandSpec {
  return {
    title: "Vibrance",
    remember: "vibrance",
    params: [
      { kind: "slider", id: "vibrance", label: "Vibrance", min: -100, max: 100, value: 0 },
      { kind: "slider", id: "saturation", label: "Saturation", min: -100, max: 100, value: 0 },
    ],
    apply: (src, dst, v) => vibrance(src, dst, v.vibrance as number, v.saturation as number),
  };
}

/** The Hue/Saturation groups: the Master, the six colour ranges, or Colorize. */
const HUE_SAT: GroupedDef = {
  choice: "Edit",
  first: "master",
  checks: [{ key: "colorize", label: "Colorize", value: false }],
  groups: (flags) =>
    flags.colorize
      ? [
          {
            id: "colorize",
            label: "Colorize",
            sliders: [slide("hue", "Hue", 0, 360, 0, "°"), slide("sat", "Saturation", 0, 100, 25, "%"), slide("light", "Lightness", -100, 100, 0, "%")],
          },
        ]
      : [
          {
            id: "master",
            label: "Master",
            sliders: [slide("hue", "Hue", -180, 180, 0, "°"), slide("sat", "Saturation", -100, 100, 0, "%"), slide("light", "Lightness", -100, 100, 0, "%")],
          },
          ...["reds", "yellows", "greens", "cyans", "blues", "magentas"].map((id) => ({
            id,
            label: id[0].toUpperCase() + id.slice(1),
            sliders: [slide("hue", "Hue", -180, 180, 0, "°"), slide("sat", "Saturation", -100, 100, 0, "%"), slide("light", "Lightness", -100, 100, 0, "%")],
          })),
        ],
};

/** Hue/Saturation… */
export function hueSatSpec(): CommandSpec {
  return { title: "Hue/Saturation", params: [groupedParam("hs", HUE_SAT)], apply: (src, dst, v) => hueSaturation(src, dst, v.hs as Groups) };
}

/** The Color Balance groups: the three tones, each with its three shifts. */
const BALANCE: GroupedDef = {
  choice: "Tone Balance",
  first: "midtones",
  checks: [{ key: "preserve", label: "Preserve Luminosity", value: true }],
  groups: () =>
    ["shadows", "midtones", "highlights"].map((id) => ({
      id,
      label: id[0].toUpperCase() + id.slice(1),
      sliders: [slide("cr", "Cyan–Red", -100, 100, 0), slide("mg", "Magenta–Green", -100, 100, 0), slide("yb", "Yellow–Blue", -100, 100, 0)],
    })),
};

/** Color Balance… */
export function colorBalanceSpec(): CommandSpec {
  return { title: "Color Balance", params: [groupedParam("cb", BALANCE)], apply: (src, dst, v) => colorBalance(src, dst, v.cb as Groups) };
}

/** Black & White… */
export function blackWhiteSpec(): CommandSpec {
  return {
    title: "Black & White",
    remember: "black-white",
    params: [
      { kind: "slider", id: "reds", label: "Reds", min: -200, max: 300, value: 40, unit: "%" },
      { kind: "slider", id: "yellows", label: "Yellows", min: -200, max: 300, value: 60, unit: "%" },
      { kind: "slider", id: "greens", label: "Greens", min: -200, max: 300, value: 40, unit: "%" },
      { kind: "slider", id: "cyans", label: "Cyans", min: -200, max: 300, value: 60, unit: "%" },
      { kind: "slider", id: "blues", label: "Blues", min: -200, max: 300, value: 20, unit: "%" },
      { kind: "slider", id: "magentas", label: "Magentas", min: -200, max: 300, value: 80, unit: "%" },
      { kind: "check", id: "tint", label: "Tint", value: false },
      { kind: "slider", id: "hue", label: "Hue", min: 0, max: 360, value: 42, unit: "°" },
      { kind: "slider", id: "saturation", label: "Saturation", min: 0, max: 100, value: 20, unit: "%" },
    ],
    apply: (src, dst, v) =>
      blackAndWhite(
        src,
        dst,
        ["reds", "yellows", "greens", "cyans", "blues", "magentas"].map((k) => v[k] as number),
        v.tint as boolean,
        v.hue as number,
        v.saturation as number,
      ),
  };
}

/** Photo Filter… */
export function photoFilterSpec(): CommandSpec {
  const options = [...FILTERS.map(([id, label]) => ({ id, label })), { id: "color", label: "Color" }];
  return {
    title: "Photo Filter",
    remember: "photo-filter",
    params: [
      { kind: "choice", id: "filter", label: "Filter", value: "warming85", options },
      { kind: "color", id: "color", label: "Color", value: "#ec8a00" },
      { kind: "slider", id: "density", label: "Density", min: 1, max: 100, value: 25, unit: "%" },
      { kind: "check", id: "preserve", label: "Preserve Luminosity", value: true },
    ],
    apply: (src, dst, v) => {
      const pick = FILTERS.find(([id]) => id === v.filter);
      const hex = v.filter === "color" ? (v.color as string) : pick ? pick[2] : "#ec8a00";
      const c = rgbOf(hex);
      photoFilter(src, dst, [c.r, c.g, c.b], (v.density as number) / 100, v.preserve as boolean);
    },
  };
}

/** The Channel Mixer outputs: Red, Green, Blue, or Gray when Monochrome. */
const MIXER: GroupedDef = {
  choice: "Output Channel",
  first: "red",
  checks: [{ key: "mono", label: "Monochrome", value: false }],
  groups: (flags) =>
    flags.mono
      ? [{ id: "gray", label: "Gray", sliders: mixSliders(40, 40, 20) }]
      : [
          { id: "red", label: "Red", sliders: mixSliders(100, 0, 0) },
          { id: "green", label: "Green", sliders: mixSliders(0, 100, 0) },
          { id: "blue", label: "Blue", sliders: mixSliders(0, 0, 100) },
        ],
};

/** Channel Mixer's sliders for one output: its Red, Green and Blue and Constant. */
function mixSliders(r: number, g: number, b: number): readonly ReturnType<typeof slide>[] {
  return [slide("r", "Red", -200, 200, r, "%"), slide("g", "Green", -200, 200, g, "%"), slide("b", "Blue", -200, 200, b, "%"), slide("k", "Constant", -200, 200, 0, "%")];
}

/** Channel Mixer… */
export function channelMixerSpec(): CommandSpec {
  return {
    title: "Channel Mixer",
    params: [groupedParam("cm", MIXER)],
    apply: (src, dst, v) => {
      const st = v.cm as Groups;
      const row = (id: string): MixRow => {
        const d = st.data[id];
        return { r: d.r, g: d.g, b: d.b, k: d.k };
      };
      const rows = st.flags.mono ? [row("gray")] : [row("red"), row("green"), row("blue")];
      channelMixer(src, dst, rows, st.flags.mono);
    },
  };
}

/** Posterize… */
export function posterizeSpec(): CommandSpec {
  return {
    title: "Posterize",
    remember: "posterize",
    params: [{ kind: "slider", id: "levels", label: "Levels", i18n: "Bitmap › Posterize › Levels", min: 2, max: 255, value: 4 }],
    apply: (src, dst, v) => posterize(src, dst, v.levels as number),
  };
}

/** Threshold… */
export function thresholdSpec(): CommandSpec {
  return { title: "Threshold", params: [thresholdParam()], apply: (src, dst, v) => threshold(src, dst, v.level as number) };
}

/** Gradient Map… */
export function gradientMapSpec(): CommandSpec {
  const fg = foreground();
  const bg = background();
  return {
    title: "Gradient Map",
    remember: "gradient-map",
    params: [
      { kind: "choice", id: "gradient", label: "Gradient", value: "fgbg", options: GRADIENTS.map((g) => ({ id: g.id, label: g.label })) },
      { kind: "check", id: "reverse", label: "Reverse", value: false },
      { kind: "check", id: "dither", label: "Dither", value: false },
    ],
    apply: (src, dst, v) => {
      const g = GRADIENTS.find((x) => x.id === v.gradient) ?? GRADIENTS[0];
      const stops = g.id === "fgbg" ? [{ at: 0, ...fg }, { at: 1, ...bg }] : g.stops;
      gradientMap(src, dst, stops, v.reverse as boolean, v.dither as boolean);
    },
  };
}

/** The Selective Color ranges: nine, each with Cyan, Magenta, Yellow and Black. */
const SELECTIVE: GroupedDef = {
  choice: "Colors",
  first: "reds",
  checks: [],
  groups: () =>
    ["Reds", "Yellows", "Greens", "Cyans", "Blues", "Magentas", "Whites", "Neutrals", "Blacks"].map((label) => ({
      id: label.toLowerCase(),
      label,
      sliders: [slide("c", "Cyan", -100, 100, 0, "%"), slide("m", "Magenta", -100, 100, 0, "%"), slide("y", "Yellow", -100, 100, 0, "%"), slide("k", "Black", -100, 100, 0, "%")],
    })),
};

/** Selective Color… */
export function selectiveColorSpec(): CommandSpec {
  return {
    title: "Selective Color",
    remember: "selective-color",
    params: [
      { kind: "choice", id: "method", label: "Method", value: "relative", options: [{ id: "relative", label: "Relative" }, { id: "absolute", label: "Absolute" }] },
      groupedParam("sc", SELECTIVE),
    ],
    apply: (src, dst, v) => selectiveColor(src, dst, (v.sc as Groups).data, v.method === "absolute"),
  };
}

/** Shadows/Highlights… */
export function shadowsSpec(): CommandSpec {
  return {
    title: "Shadows/Highlights",
    remember: "shadows-highlights",
    params: [
      { kind: "slider", id: "shadows", label: "Shadows Amount", min: 0, max: 100, value: 35, unit: "%" },
      { kind: "slider", id: "highlights", label: "Highlights Amount", min: 0, max: 100, value: 0, unit: "%" },
      { kind: "slider", id: "radius", label: "Radius", min: 0, max: 2500, value: 30, unit: "px" },
    ],
    apply: (src, dst, v) => shadowsHighlights(src, dst, v.shadows as number, v.highlights as number, v.radius as number),
  };
}

/** Replace Color… */
export function replaceColorSpec(): CommandSpec {
  return {
    title: "Replace Color",
    params: [
      { kind: "color", id: "color", label: "Color", value: hexOf(foreground()) },
      { kind: "slider", id: "fuzziness", label: "Fuzziness", min: 0, max: 200, value: 40 },
      { kind: "slider", id: "hue", label: "Hue", min: -180, max: 180, value: 0, unit: "°" },
      { kind: "slider", id: "saturation", label: "Saturation", min: -100, max: 100, value: 0, unit: "%" },
      { kind: "slider", id: "lightness", label: "Lightness", min: -100, max: 100, value: 0, unit: "%" },
    ],
    apply: (src, dst, v) => {
      const c = rgbOf(v.color as string);
      replaceColor(src, dst, [c.r, c.g, c.b], v.fuzziness as number, v.hue as number, v.saturation as number, v.lightness as number);
    },
  };
}

/** Modify › Bitmap › Mode › Bitmap…: one of four methods, each black and white. */
export function bitmapSpec(): CommandSpec {
  const box = targetBox();
  return {
    title: "Bitmap",
    remember: "bitmap",
    params: [
      {
        kind: "choice",
        id: "method",
        label: "Method",
        value: "threshold",
        options: [
          { id: "threshold", label: "50% Threshold" },
          { id: "pattern", label: "Pattern Dither" },
          { id: "diffusion", label: "Diffusion Dither" },
          { id: "halftone", label: "Halftone Screen" },
        ],
      },
      { kind: "slider", id: "frequency", label: "Frequency", min: 1, max: 400, step: 0.1, value: 10, unit: "lpi" },
      { kind: "slider", id: "angle", label: "Angle", min: 0, max: 360, value: 45, unit: "°" },
      { kind: "choice", id: "shape", label: "Shape", value: "round", options: [{ id: "round", label: "Round" }, { id: "line", label: "Line" }] },
    ],
    apply: (src, dst, v) => {
      if (v.method === "pattern") bitmapPattern(src, dst);
      else if (v.method === "diffusion") bitmapDiffusion(src, dst);
      else if (v.method === "halftone") bitmapHalftone(src, dst, v.frequency as number, v.angle as number, v.shape === "line" ? "line" : "round", ppiOf(src.width, box));
      else bitmapThreshold(src, dst);
    },
  };
}

/** Modify › Bitmap › Mode › Indexed Color…: a palette of 2–256 colours, dithered. */
export function indexedSpec(): CommandSpec {
  return {
    title: "Indexed Color",
    remember: "indexed-color",
    params: [
      {
        kind: "choice",
        id: "palette",
        label: "Palette",
        value: "local",
        options: [
          { id: "local", label: "Local (Perceptual)" },
          { id: "web", label: "Web" },
          { id: "uniform", label: "Uniform" },
        ],
      },
      { kind: "slider", id: "colors", label: "Colors", min: 2, max: 256, value: 256 },
      {
        kind: "choice",
        id: "dither",
        label: "Dither",
        value: "diffusion",
        options: [
          { id: "none", label: "None" },
          { id: "diffusion", label: "Diffusion" },
          { id: "pattern", label: "Pattern" },
        ],
      },
      { kind: "slider", id: "amount", label: "Amount", min: 0, max: 100, value: 75, unit: "%" },
    ],
    apply: (src, dst, v) => indexedColor(src, dst, v.palette as PaletteKind, v.colors as number, v.dither as DitherKind, v.amount as number),
  };
}
