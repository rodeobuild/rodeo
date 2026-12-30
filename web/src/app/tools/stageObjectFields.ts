// The parameters of Rodeo's Stage Deck and Video Wall objects: the words Object Info shows for each
// value, the fields a deck or wall keeps, and what they read back as. Pure: no editor, DOM or drawing
// code, so checks can load it. stageObjects.ts draws the objects from these.

import type { PluginFieldSpec, RecordValue } from "@rodeo.build/vwx";
import type { Params } from "@rodeo.build/site/landmarkRead";
import type { LedBase, LedBasis, LedScreen, LedShape } from "@rodeo.build/stage/screenShapes";
import type { DeckRail, LegProfile, StageDeck, StageStructure } from "@rodeo.build/stage/stageShapes";

export const TEXT = 4;
export const BOOL = 2;
export const NUMBER = 3;
export const DIMENSION = 7;

// ---- the parameters --------------------------------------------------------------------------------

/** a popup's words and the values they stand for; the parameter keeps the word */
export type Words<T extends string> = readonly (readonly [string, T])[];

export const DECK_SHAPES: Words<"rect" | "round"> = [
  ["Rectangular", "rect"],
  ["Round", "round"],
];
export const STRUCTURES: Words<StageStructure> = [
  ["Simple", "simple"],
  ["Border", "border"],
  ["Deck Only", "deckOnly"],
  ["Legs-Basic", "legsBasic"],
  ["Legs-Braced", "legsBraced"],
];
export const PROFILES: Words<LegProfile> = [
  ["Round", "round"],
  ["Square", "square"],
  ["Octagonal", "octagon"],
];
export const RAILS: Words<DeckRail> = [
  ["None", "none"],
  ["Straight", "straight"],
  ["Toe", "toe"],
  ["Straight + Toe", "straightToe"],
];
export const LED_SHAPES: Words<LedShape> = [
  ["Tile Flat", "tileFlat"],
  ["Tile Cap", "tileCap"],
  ["Disk Flat", "diskFlat"],
  ["Disk Cap", "diskCap"],
  ["Tube", "tube"],
  ["Dome", "dome"],
];
export const LED_BASES: Words<LedBasis> = [
  ["Module Counts and Spacing", "countsSpacing"],
  ["Overall Dimensions and Spacing", "dimsSpacing"],
  ["Overall Dimensions and Module Counts", "dimsCounts"],
];
export const LED_STRUCTURES: Words<LedBase> = [
  ["Blocks", "blocks"],
  ["Frame", "frame"],
  ["Curtain", "curtain"],
  ["Web", "web"],
  ["Vert. Strips", "vertStrips"],
  ["Horiz. Strips", "horizStrips"],
  ["None", "none"],
];

export const word = <T extends string>(list: Words<T>, w: string, fallback: T): T => list.find(([label]) => label === w)?.[1] ?? fallback;
export const wordOf = <T extends string>(list: Words<T>, v: T): string => list.find(([, value]) => value === v)?.[0] ?? list[0][0];
export const choices = (list: Words<string>): string[] => list.map(([label]) => label);

/** A deck's parameters: its plan, and its 3D height and top. */
export interface DeckSettings extends StageDeck {
  readonly height: number;
  readonly top: number;
}

/** The fields a deck keeps, as the Stage Deck tool and Object Info read them. */
export function deckFields(d: DeckSettings): PluginFieldSpec[] {
  return [
    { name: "shape", type: TEXT, value: wordOf(DECK_SHAPES, d.shape) },
    { name: "width", type: DIMENSION, value: d.width },
    { name: "depth", type: DIMENSION, value: d.depth },
    { name: "radius", type: DIMENSION, value: d.radius },
    { name: "sweep", type: NUMBER, value: d.sweep },
    { name: "structure", type: TEXT, value: wordOf(STRUCTURES, d.structure) },
    { name: "stage height", type: DIMENSION, value: d.height },
    { name: "top thickness", type: DIMENSION, value: d.top },
    { name: "leg diameter", type: DIMENSION, value: d.diameter },
    { name: "leg profile", type: TEXT, value: wordOf(PROFILES, d.profile) },
    { name: "leg spacing", type: DIMENSION, value: d.spacing },
    { name: "hide deck", type: BOOL, value: d.hideDeck },
    { name: "rail front", type: TEXT, value: wordOf(RAILS, d.rails[0] ?? "none") },
    { name: "rail right", type: TEXT, value: wordOf(RAILS, d.rails[1] ?? "none") },
    { name: "rail back", type: TEXT, value: wordOf(RAILS, d.rails[2] ?? "none") },
    { name: "rail left", type: TEXT, value: wordOf(RAILS, d.rails[3] ?? "none") },
  ];
}

/** The deck's settings as its parameters hold them. */
export function deckOf(p: Params): DeckSettings {
  const structure = word(STRUCTURES, p.text("structure"), "simple");
  return {
    shape: word(DECK_SHAPES, p.text("shape"), "rect"),
    width: p.num("width"),
    depth: p.num("depth"),
    radius: p.num("radius"),
    sweep: p.num("sweep"),
    rails: [p.text("rail front"), p.text("rail right"), p.text("rail back"), p.text("rail left")].map((w) => word(RAILS, w, "none")),
    structure,
    diameter: p.num("leg diameter"),
    profile: word(PROFILES, p.text("leg profile"), "round"),
    spacing: p.num("leg spacing"),
    hideDeck: p.flag("hide deck"),
    height: p.num("stage height"),
    top: p.num("top thickness"),
  };
}

/** A new deck's parameters, as the tool's settings give them. */
export function deckValues(d: DeckSettings): Record<string, RecordValue> {
  return Object.fromEntries(deckFields(d).map((f) => [f.name, f.value]));
}

/** The LED wall's settings: its tile array, and its box's bottom and height, mm. */
export interface WallSettings {
  readonly led: LedScreen;
  readonly bottom: number;
  readonly height: number;
}

export function wallFields(w: WallSettings): PluginFieldSpec[] {
  const l = w.led;
  return [
    { name: "shape", type: TEXT, value: wordOf(LED_SHAPES, l.shape) },
    { name: "module width", type: DIMENSION, value: l.width },
    { name: "cap depth", type: DIMENSION, value: l.capDepth },
    { name: "tube orientation", type: TEXT, value: l.tubeVertical ? "Vertical" : "Horizontal" },
    { name: "tube length", type: DIMENSION, value: l.tubeLength },
    { name: "build basis", type: TEXT, value: wordOf(LED_BASES, l.basis) },
    { name: "array width", type: DIMENSION, value: l.arrayWidth },
    { name: "horizontal spacing", type: DIMENSION, value: l.spacing },
    { name: "horizontal count", type: NUMBER, value: l.count },
    { name: "base structure", type: TEXT, value: wordOf(LED_STRUCTURES, l.base) },
    { name: "bottom height", type: DIMENSION, value: w.bottom },
    { name: "height", type: DIMENSION, value: w.height },
  ];
}

export function wallOf(p: Params): WallSettings {
  return {
    led: {
      shape: word(LED_SHAPES, p.text("shape"), "tileFlat"),
      width: p.num("module width"),
      capDepth: p.num("cap depth"),
      tubeVertical: p.text("tube orientation") !== "Horizontal",
      tubeLength: p.num("tube length"),
      basis: word(LED_BASES, p.text("build basis"), "countsSpacing"),
      arrayWidth: p.num("array width"),
      spacing: p.num("horizontal spacing"),
      count: p.num("horizontal count"),
      base: word(LED_STRUCTURES, p.text("base structure"), "frame"),
    },
    bottom: p.num("bottom height"),
    height: p.num("height"),
  };
}

/** A new wall's parameters, as the tool's settings give them. */
export function wallValues(w: WallSettings): Record<string, RecordValue> {
  return Object.fromEntries(wallFields(w).map((f) => [f.name, f.value]));
}

/** The 16:9 height of a wall `width` wide, mm: what a new wall's Height is. */
export const wallHeight = (width: number): number => (width * 9) / 16;

