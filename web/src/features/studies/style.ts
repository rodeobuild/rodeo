// How a study looks: a look (how much it says: every measure, the essentials, or shapes alone) and a
// palette (its colours). A study's builder reads the Style made from the two, so one set of settings
// draws a scientific figure or an abstract one from the same data.

import { pen, type Pen } from "./draw.ts";

export type Look = "scientific" | "clean" | "abstract";

export const LOOKS: readonly { readonly value: Look; readonly label: string }[] = [
  { value: "scientific", label: "Scientific" },
  { value: "clean", label: "Clean" },
  { value: "abstract", label: "Abstract" },
];

export interface Palette {
  readonly key: string;
  readonly label: string;
  /** the colour of a panel behind the diagram, or null for none (it sits on the sheet as it is) */
  readonly paper: string | null;
  /** main lines and text */
  readonly ink: string;
  /** secondary lines and text */
  readonly soft: string;
  /** grids and guides */
  readonly faint: string;
  /** the data's main colour, then a second and third series */
  readonly accent: string;
  readonly second: string;
  readonly third: string;
  /** a pair of opposites: summer and winter, day and night, high and low */
  readonly warm: string;
  readonly cool: string;
  /** what is lit (the moon's face, daylight) and what is in shade (its dark side, night) */
  readonly light: string;
  readonly dark: string;
  readonly water: string;
  /** five steps from light to dark, for bands and ranges */
  readonly ramp: readonly [string, string, string, string, string];
  /** false when things with colours of their own (soils, rock) are drawn in the palette's tones instead */
  readonly natural: boolean;
}

export const PALETTES: readonly Palette[] = [
  { key: "ink", label: "Ink", paper: null, ink: "#1b1e23", soft: "#5c6570", faint: "#cfd4da", accent: "#e4572e", second: "#2563c9", third: "#2f9e6b", warm: "#f0a12b", cool: "#3b7bd6", light: "#fbf3d6", dark: "#2b303b", water: "#7fb7e6", ramp: ["#fde9c9", "#f9c97a", "#f0a12b", "#d9722a", "#a8431d"], natural: true },
  { key: "mono", label: "Mono", paper: null, ink: "#111111", soft: "#555555", faint: "#d0d0d0", accent: "#111111", second: "#555555", third: "#888888", warm: "#333333", cool: "#999999", light: "#ffffff", dark: "#222222", water: "#bdbdbd", ramp: ["#ededed", "#c8c8c8", "#9a9a9a", "#666666", "#333333"], natural: false },
  { key: "solar", label: "Solar", paper: null, ink: "#3a2a1c", soft: "#7a6652", faint: "#e3d6c5", accent: "#e8590c", second: "#f59f00", third: "#c2255c", warm: "#f08c00", cool: "#5c7cfa", light: "#fff3bf", dark: "#3b2f2f", water: "#74c0fc", ramp: ["#fff3bf", "#ffd43b", "#fd7e14", "#e03131", "#862e2e"], natural: true },
  { key: "night", label: "Night", paper: "#111827", ink: "#e8ecf4", soft: "#9aa6bd", faint: "#2c3a55", accent: "#f6c453", second: "#7cc4fa", third: "#c4a7f5", warm: "#f59e58", cool: "#6aa9f7", light: "#f5f1e3", dark: "#1f2a40", water: "#2b5f8a", ramp: ["#dbe7ff", "#9db9ee", "#5f86cf", "#35589f", "#1c2f5e"], natural: true },
  { key: "earth", label: "Earth", paper: null, ink: "#2e2a25", soft: "#6b6257", faint: "#d9d0c3", accent: "#b5562b", second: "#6b8f3a", third: "#3d6b8c", warm: "#d08c3c", cool: "#5b8fa8", light: "#f3ead8", dark: "#3a322b", water: "#6fa3c7", ramp: ["#f1e3c6", "#dcbd8a", "#c1935a", "#96673a", "#5f3f24"], natural: true },
  { key: "ocean", label: "Ocean", paper: null, ink: "#12303b", soft: "#4c6b78", faint: "#cbdde3", accent: "#0f8b8d", second: "#1c5d99", third: "#ef8354", warm: "#f4a259", cool: "#2a7fba", light: "#e9f5f5", dark: "#143642", water: "#5fb3d9", ramp: ["#d9f0f0", "#9fd8d8", "#4fb3b5", "#1f8587", "#0b5557"], natural: true },
  { key: "blueprint", label: "Blueprint", paper: "#1f4e8c", ink: "#ffffff", soft: "#c9dcf5", faint: "#3c6cab", accent: "#ffffff", second: "#ffd166", third: "#9fd3ff", warm: "#ffd166", cool: "#9fd3ff", light: "#ffffff", dark: "#163a69", water: "#9fd3ff", ramp: ["#ffffff", "#c9dcf5", "#8fb4e6", "#5a8bcd", "#2f66ad"], natural: false },
  { key: "pastel", label: "Pastel", paper: null, ink: "#4a4458", soft: "#857f96", faint: "#e4e0ee", accent: "#f28482", second: "#84a59d", third: "#f6bd60", warm: "#f5a88e", cool: "#8fb8f2", light: "#fff8e7", dark: "#5e5873", water: "#bde0fe", ramp: ["#fde2e4", "#fad2e1", "#f6bd60", "#f28482", "#b56576"], natural: true },
];

export function palette(key: string): Palette {
  return PALETTES.find((p) => p.key === key) ?? PALETTES[0];
}

export interface Style {
  readonly look: Look;
  readonly pal: Palette;
  /** label size, then the small and title sizes, mm on paper */
  readonly text: number;
  readonly small: number;
  readonly title: number;
  /** grid lines; secondary lines; main lines; heavy lines; the data's own line */
  readonly hair: Pen;
  readonly thin: Pen;
  readonly line: Pen;
  readonly bold: Pen;
  readonly data: Pen;
  /** whether to draw any text at all (not in the abstract look) */
  readonly labels: boolean;
  /** whether to draw numbers: tick values, readings, units, the notes under a figure (the scientific look) */
  readonly numbers: boolean;
  /** whether to draw grids and scales (not in the abstract look), and their minor divisions (the scientific look) */
  readonly grid: boolean;
  readonly minor: boolean;
  /** how strong area fills are, 0 to 1: light washes in the scientific look, solid shapes in the abstract */
  readonly fills: number;
  /** what line widths are multiplied by */
  readonly weight: number;
}

/** The style a look, a palette and a label size make. */
export function styleOf(look: Look, palKey: string, textSize = 2.4): Style {
  const pal = palette(palKey);
  const weight = look === "abstract" ? 1.8 : look === "clean" ? 1.25 : 1;
  const text = Math.max(1, textSize);
  return {
    look,
    pal,
    text,
    small: text * 0.82,
    title: text * 1.7,
    hair: pen(pal.faint, 0.1 * weight),
    thin: pen(pal.soft, 0.13 * weight),
    line: pen(pal.ink, 0.25 * weight),
    bold: pen(pal.ink, 0.5 * weight),
    data: pen(pal.accent, 0.45 * weight),
    labels: look !== "abstract",
    numbers: look === "scientific",
    grid: look !== "abstract",
    minor: look === "scientific",
    fills: look === "abstract" ? 0.92 : look === "clean" ? 0.55 : 0.28,
    weight,
  };
}

function channels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexOf(r: number, g: number, b: number): string {
  const c = (v: number): string => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** The colour `t` of the way from `a` to `b` (0 is `a`, 1 is `b`). */
export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  return hexOf(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

/** A colour from the palette's ramp at `t`, 0 (light) to 1 (dark), blended between its five steps. */
export function ramp(pal: Palette, t: number): string {
  const x = Math.max(0, Math.min(1, t)) * 4;
  const i = Math.min(3, Math.floor(x));
  return mix(pal.ramp[i], pal.ramp[i + 1], x - i);
}

/**
 * A colour a thing has of its own (a soil's brown, a rock's grey) as the palette shows it: itself in a
 * natural palette, else a tone of the palette's ramp as dark as the colour is.
 */
export function tone(pal: Palette, natural: string): string {
  if (pal.natural) return natural;
  const [r, g, b] = channels(natural);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return ramp(pal, 1 - lum);
}

/** The colour of the page under the diagram: its panel, or white. */
export function ground(pal: Palette): string {
  return pal.paper ?? "#ffffff";
}
