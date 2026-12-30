// The parameters of Rodeo's stage objects (decks, plugs, steps, ramps, video walls, televisions and
// screens): the words Object Info shows for each value, the fields an object keeps, and what they read
// back as. Pure: no editor, DOM or drawing code, so checks can load it. stageObjects.ts draws the
// objects from these. Fields whose names start "__" are kept and not shown.

import type { PluginFieldSpec, RecordValue } from "@rodeo.build/vwx";
import type { Params } from "@rodeo.build/site/landmarkRead";
import type { BlendedScreen, Coverage, LedBase, LedBasis, LedScreen, LedShape, MultipleProjector, ScreenFeet, ScreenFrame, ScreenSupport, ScreenType, Television, TvType, VideoScreen, ZoneReference } from "@rodeo.build/stage/screenShapes";
import { rampFloorLength, type DeckRail, type LegProfile, type Legs, type RampBasis, type StageDeck, type StagePlan, type StageRamp, type StageSteps, type StageStructure, type StepStructure, type StringerType, type TravelArrow } from "@rodeo.build/stage/stageShapes";
import type { ScreenHeights } from "@rodeo.build/stage/stageSolids";

export const TEXT = 4;
export const BOOL = 2;
export const NUMBER = 3;
export const DIMENSION = 7;

// ---- the objects -----------------------------------------------------------------------------------

/** the plug-in names, which a drawing keeps */
export const STAGE_DECK = "Rodeo Stage Deck";
export const STAGE_PLUG = "Rodeo Stage Plug";
export const STAGE_STEPS = "Rodeo Stage Steps";
export const STAGE_RAMP = "Rodeo Stage Ramp";
export const VIDEO_WALL = "Rodeo Video Wall";
export const TELEVISION = "Rodeo Television";
export const VIDEO_SCREEN = "Rodeo Video Screen";
export const BLENDED_SCREEN = "Rodeo Blended Screen";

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

/** Which of a deck's or plug's legs Create Stage left out (legsLeftOut's text), and whether they still are. */
export interface FewerLegs {
  readonly out: string;
  readonly on: boolean;
}

/** what FewerLegs.out says of a piece too small for legs: it stands without them for as long as they don't fit */
export const NO_LEGS = "none";

/** the fields FewerLegs is kept in, as an object that has all its legs holds them */
export const FEWER_LEGS: readonly PluginFieldSpec[] = [
  { name: "minimize legs", type: BOOL, value: false },
  { name: "__legs", type: TEXT, value: "" },
];
export const fewerLegsValues = (f: FewerLegs | undefined): Record<string, RecordValue> => ({ "minimize legs": f?.on ?? false, __legs: f?.out ?? "" });
const fewerLegsOf = (p: Params): FewerLegs => ({ out: p.text("__legs"), on: p.flag("minimize legs") });

/** A plan's legs: their outlines under the deck, or their loci; the outlines themselves where the deck is hidden. */
function legsOf(plan: StagePlan): readonly unknown[] {
  if (plan.loci.length) return plan.loci;
  const under = plan.hidden.filter((pts) => pts.length > 2);
  return !under.length && plan.count ? plan.outlines : under;
}

/** Which of `full`'s legs `kept` (the same plan after minimizeLegs) went without, as text: how many it had, then their places in it. "" when it has them all. */
export function legsLeftOut(full: StagePlan, kept: StagePlan): string {
  const legs = legsOf(full);
  const have = new Set(legsOf(kept));
  const out = legs.flatMap((leg, i) => (have.has(leg) ? [] : [i]));
  return out.length ? `${legs.length}:${out.join(",")}` : "";
}

/** The plan without the legs `out` names; with all of them when it no longer has as many as when that was written. */
export function withoutLegs(plan: StagePlan, out: string): StagePlan {
  const m = /^(\d+):([\d,]+)$/.exec(out);
  const legs = legsOf(plan);
  if (!m || legs.length !== Number(m[1])) return plan;
  const drop = new Set(m[2].split(",").map((i) => legs[Number(i)]));
  const hidden = plan.hidden.filter((pts) => !drop.has(pts));
  const loci = plan.loci.filter((p) => !drop.has(p));
  const outlines = plan.outlines.filter((pts) => !drop.has(pts));
  return { ...plan, outlines, hidden, loci, count: legs.length - drop.size };
}

/** A deck's parameters: its plan, its 3D height and top, and its railings' height. */
export interface DeckSettings extends StageDeck {
  readonly height: number;
  readonly top: number;
  readonly rail: number;
  readonly fewer?: FewerLegs;
}

/** a railing's height above what it stands on, mm, when it is first placed, and on a deck from before decks kept one */
export const RAIL_HEIGHT = 1000;

/** the fields an older drawing's decks may lack, as such a deck has them, and a new deck's values for them */
export const DECK_LATER: readonly PluginFieldSpec[] = [...FEWER_LEGS, { name: "rail height", type: DIMENSION, value: RAIL_HEIGHT }];
export const deckLaterValues = (d: DeckSettings): Record<string, RecordValue> => ({ ...fewerLegsValues(d.fewer), "rail height": d.rail });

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
    rail: p.value("rail height") === undefined ? RAIL_HEIGHT : p.num("rail height"),
    fewer: fewerLegsOf(p),
  };
}

/** Fields' values by name, as a new object takes them. */
export const valuesOf = (fields: readonly PluginFieldSpec[]): Record<string, RecordValue> => Object.fromEntries(fields.map((f) => [f.name, f.value]));

/** A new deck's parameters, as the tool's settings give them. */
export function deckValues(d: DeckSettings): Record<string, RecordValue> {
  return valuesOf(deckFields(d));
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
  return valuesOf(wallFields(w));
}

// ---- a plug ----------------------------------------------------------------------------------------

/** A plug's parameters; its outline is its path. */
export interface PlugSettings extends Omit<Legs, "hideDeck"> {
  readonly height: number;
  readonly top: number;
  readonly fewer?: FewerLegs;
}

export function plugFields(d: PlugSettings): PluginFieldSpec[] {
  return [
    { name: "structure", type: TEXT, value: wordOf(STRUCTURES, d.structure) },
    { name: "stage height", type: DIMENSION, value: d.height },
    { name: "top thickness", type: DIMENSION, value: d.top },
    { name: "leg diameter", type: DIMENSION, value: d.diameter },
    { name: "leg profile", type: TEXT, value: wordOf(PROFILES, d.profile) },
    { name: "leg spacing", type: DIMENSION, value: d.spacing },
  ];
}

export function plugOf(p: Params): PlugSettings {
  return {
    structure: word(STRUCTURES, p.text("structure"), "simple"),
    height: p.num("stage height"),
    top: p.num("top thickness"),
    diameter: p.num("leg diameter"),
    profile: word(PROFILES, p.text("leg profile"), "round"),
    spacing: p.num("leg spacing"),
    fewer: fewerLegsOf(p),
  };
}

// ---- steps and ramps -------------------------------------------------------------------------------

export const STEP_STRUCTURES: Words<StepStructure> = [
  ["Simple", "simple"],
  ["Solid Free-Standing", "solid"],
  ["Open Free-Standing", "open"],
  ["Frame Free-Standing", "frame"],
  ["Self-Adjusting", "selfAdjusting"],
];
export const STRINGER_TYPES: Words<StringerType> = [
  ["Inside", "inside"],
  ["Outside", "outside"],
];
export const ARROWS: Words<TravelArrow> = [
  ["None", "none"],
  ["Up", "up"],
  ["Down", "down"],
];

/** Steps' parameters: their plan, the UP or DN's height apart (it follows the layer's scale), and their railings' height. */
export interface StepsSettings extends Omit<StageSteps, "textHeight"> {
  readonly rail: number;
}

/** Railings' and the travel arrow's fields, which steps and ramps both have. */
const runFields = (r: { left: boolean; right: boolean; extraRails: number; rail: number; arrow: TravelArrow; arrowSize: number }): PluginFieldSpec[] => [
  { name: "rail left", type: BOOL, value: r.left },
  { name: "rail right", type: BOOL, value: r.right },
  { name: "extra rails", type: NUMBER, value: r.extraRails },
  { name: "rail height", type: DIMENSION, value: r.rail },
  { name: "arrow", type: TEXT, value: wordOf(ARROWS, r.arrow) },
  { name: "arrow size", type: DIMENSION, value: r.arrowSize },
];
const runOf = (p: Params) => ({
  left: p.flag("rail left"),
  right: p.flag("rail right"),
  extraRails: p.num("extra rails"),
  rail: p.num("rail height"),
  arrow: word(ARROWS, p.text("arrow"), "none"),
  arrowSize: p.num("arrow size"),
});

export function stepsFields(s: StepsSettings): PluginFieldSpec[] {
  return [
    { name: "structure", type: TEXT, value: wordOf(STEP_STRUCTURES, s.structure) },
    { name: "stage height", type: DIMENSION, value: s.stageHeight },
    { name: "width", type: DIMENSION, value: s.width },
    { name: "steps", type: NUMBER, value: s.steps },
    { name: "top step", type: BOOL, value: s.topStep },
    { name: "step depth", type: DIMENSION, value: s.depth },
    { name: "stringer length", type: DIMENSION, value: s.stringerLength },
    { name: "stringer width", type: DIMENSION, value: s.stringerWidth },
    { name: "stringer type", type: TEXT, value: wordOf(STRINGER_TYPES, s.stringerType) },
    { name: "extra stringers", type: NUMBER, value: s.extraStringers },
    { name: "stringer indent", type: DIMENSION, value: s.indent },
    ...runFields(s),
  ];
}

export function stepsOf(p: Params): StepsSettings {
  return {
    structure: word(STEP_STRUCTURES, p.text("structure"), "simple"),
    stageHeight: p.num("stage height"),
    width: p.num("width"),
    steps: p.num("steps"),
    topStep: p.flag("top step"),
    depth: p.num("step depth"),
    stringerLength: p.num("stringer length"),
    stringerWidth: p.num("stringer width"),
    stringerType: word(STRINGER_TYPES, p.text("stringer type"), "inside"),
    extraStringers: p.num("extra stringers"),
    indent: p.num("stringer indent"),
    ...runOf(p),
  };
}

export const RAMP_STRUCTURES: Words<"simple" | "legsBasic"> = [
  ["Simple", "simple"],
  ["Legs-Basic", "legsBasic"],
];
export const RAMP_BASES: Words<RampBasis> = [
  ["Ramp Length", "rampLength"],
  ["Floor Length", "floorLength"],
  ["Pitch Angle", "angle"],
  ["Pitch Ratio", "ratio"],
  ["Pitch Percent", "percent"],
];
/** the field each basis is typed in */
export const PITCH_FIELDS: Record<RampBasis, string> = { rampLength: "ramp length", floorLength: "floor length", angle: "pitch angle", ratio: "pitch ratio", percent: "pitch percent" };

/** A ramp's parameters: its plan, its deck's thickness on legs and its railings' height. */
export interface RampSettings extends Omit<StageRamp, "textHeight"> {
  readonly thick: number;
  readonly rail: number;
}

/** A ramp's pitch each way it can be given, so changing which one is typed leaves the ramp as it is; 0s but for its own when it can't be drawn. */
export function rampPitch(r: Pick<StageRamp, "top" | "bottom" | "basis" | "value">): Record<string, number> {
  const run = rampFloorLength(r as StageRamp);
  const rise = r.top - r.bottom;
  const all =
    typeof run === "string"
      ? { rampLength: 0, floorLength: 0, angle: 0, ratio: 0, percent: 0 }
      : { rampLength: Math.hypot(run, rise), floorLength: run, angle: (Math.atan2(rise, run) * 180) / Math.PI, ratio: run / rise, percent: (rise * 100) / run };
  return Object.fromEntries(Object.entries({ ...all, [r.basis]: r.value }).map(([basis, v]) => [PITCH_FIELDS[basis as RampBasis], v]));
}

export function rampFields(r: RampSettings): PluginFieldSpec[] {
  const pitch = rampPitch(r);
  return [
    { name: "structure", type: TEXT, value: wordOf(RAMP_STRUCTURES, r.structure) },
    { name: "top height", type: DIMENSION, value: r.top },
    { name: "bottom height", type: DIMENSION, value: r.bottom },
    { name: "width", type: DIMENSION, value: r.width },
    { name: "basis", type: TEXT, value: wordOf(RAMP_BASES, r.basis) },
    { name: "ramp length", type: DIMENSION, value: pitch["ramp length"] },
    { name: "floor length", type: DIMENSION, value: pitch["floor length"] },
    { name: "pitch angle", type: NUMBER, value: pitch["pitch angle"] },
    { name: "pitch ratio", type: NUMBER, value: pitch["pitch ratio"] },
    { name: "pitch percent", type: NUMBER, value: pitch["pitch percent"] },
    { name: "top thickness", type: DIMENSION, value: r.thick },
    { name: "leg diameter", type: DIMENSION, value: r.legs.diameter },
    { name: "leg profile", type: TEXT, value: wordOf(PROFILES, r.legs.profile) },
    { name: "leg spacing", type: DIMENSION, value: r.legs.spacing },
    ...runFields(r),
  ];
}

export function rampOf(p: Params): RampSettings {
  const structure = word(RAMP_STRUCTURES, p.text("structure"), "simple");
  const basis = word(RAMP_BASES, p.text("basis"), "ratio");
  return {
    structure,
    top: p.num("top height"),
    bottom: p.num("bottom height"),
    width: p.num("width"),
    basis,
    value: p.num(PITCH_FIELDS[basis]),
    legs: { structure, diameter: p.num("leg diameter"), profile: word(PROFILES, p.text("leg profile"), "round"), spacing: p.num("leg spacing"), hideDeck: false },
    thick: p.num("top thickness"),
    ...runOf(p),
  };
}

// ---- televisions and screens -----------------------------------------------------------------------

export const TV_TYPES: Words<TvType> = [
  ["Flat Panel", "flat"],
  ["CRT", "crt"],
  ["CRT Curved", "crtCurved"],
];
export const TV_ASPECTS: Words<"4:3" | "16:9"> = [
  ["4:3 (Standard)", "4:3"],
  ["16:9 (Wide screen)", "16:9"],
];
export const REFERENCES: Words<ZoneReference> = [
  ["Width", "width"],
  ["Height", "height"],
  ["Diagonal", "diagonal"],
];
export const SCREEN_TYPES: Words<ScreenType> = [
  ["Front Projection", "front"],
  ["Rear Projection", "rear"],
  ["LED Screen", "led"],
];
/** an image's width over its height; "" for one given its own height */
export const SCREEN_ASPECTS: Words<string> = [
  ["4:3", "1.3333"],
  ["16:10", "1.6"],
  ["16:9", "1.7778"],
  ["1.85:1", "1.85"],
  ["2.39:1", "2.39"],
  ["Custom", ""],
];
/** The width over height a SCREEN_ASPECTS value stands for. */
export const aspectRatio = (v: string): number => (v === "1.3333" ? 4 / 3 : v === "1.7778" ? 16 / 9 : Number(v));
export const FRAMES: Words<ScreenFrame> = [
  ["No Frame", "none"],
  ["Frame", "frame"],
  ["Border Only", "border"],
];
export const SUPPORTS: Words<ScreenSupport> = [
  ["None", "none"],
  ["Goalpost Legs", "goalpost"],
  ["Tripod", "tripod"],
  ["Roll-Down Case", "rollDown"],
  ["Roll-Up Case", "rollUp"],
];
/** the supports a blended screen's width can have */
export const BLENDED_SUPPORTS: Words<ScreenSupport> = SUPPORTS.filter(([, v]) => v === "none" || v === "goalpost" || v === "rollDown");
export const FEET: Words<ScreenFeet> = [
  ["Both", "both"],
  ["Front", "front"],
  ["Back", "back"],
  ["None", "none"],
];
export const MOTORS: Words<"left" | "right" | "none"> = [
  ["None", "none"],
  ["Left", "left"],
  ["Right", "right"],
];
export const PROJECTOR_ASPECTS: Words<string> = SCREEN_ASPECTS.slice(0, 3);
export const MULTIPLES: Words<MultipleProjector> = [
  ["Single", "single"],
  ["Stacked", "stacked"],
  ["Side-by-Side", "sideBySide"],
];

const coverageFields = (z: Coverage): PluginFieldSpec[] => [
  { name: "coverage zone", type: BOOL, value: z.show },
  { name: "zone reference", type: TEXT, value: wordOf(REFERENCES, z.reference) },
  { name: "zone angle", type: NUMBER, value: z.maxAngle },
  { name: "zone near", type: NUMBER, value: z.near },
  { name: "zone far", type: NUMBER, value: z.far },
];
const coverageOf = (p: Params): Coverage => ({
  show: p.flag("coverage zone"),
  reference: word(REFERENCES, p.text("zone reference"), "width"),
  maxAngle: p.num("zone angle"),
  near: p.num("zone near"),
  far: p.num("zone far"),
});

/** A television's parameters, and its underside above the floor. */
export interface TvSettings {
  readonly tv: Television;
  readonly bottom: number;
}

export function tvFields({ tv, bottom }: TvSettings): PluginFieldSpec[] {
  return [
    { name: "tv type", type: TEXT, value: wordOf(TV_TYPES, tv.type) },
    { name: "aspect", type: TEXT, value: wordOf(TV_ASPECTS, tv.aspect > 1.5 ? "16:9" : "4:3") },
    { name: "size", type: DIMENSION, value: tv.diagonal },
    { name: "bottom height", type: DIMENSION, value: bottom },
    { name: "stand", type: BOOL, value: tv.stand },
    ...coverageFields(tv.coverage),
  ];
}

export function tvOf(p: Params): TvSettings {
  const aspect = word(TV_ASPECTS, p.text("aspect"), "16:9") === "4:3" ? 4 / 3 : 16 / 9;
  return { tv: { type: word(TV_TYPES, p.text("tv type"), "flat"), aspect, diagonal: p.num("size"), stand: p.flag("stand"), coverage: coverageOf(p) }, bottom: p.num("bottom height") };
}

/** The fields a video screen and a blended screen's screen both have. */
const panelFields = (s: VideoScreen, h: ScreenHeights): PluginFieldSpec[] => [
  { name: "screen type", type: TEXT, value: wordOf(SCREEN_TYPES, s.type) },
  { name: "width", type: DIMENSION, value: s.width },
  { name: "height", type: DIMENSION, value: s.height },
  { name: "bottom height", type: DIMENSION, value: h.bottom },
  { name: "frame", type: TEXT, value: wordOf(FRAMES, s.frame) },
  { name: "border left", type: DIMENSION, value: s.borderLeft },
  { name: "border right", type: DIMENSION, value: s.borderRight },
  { name: "border top", type: DIMENSION, value: h.borderTop },
  { name: "border bottom", type: DIMENSION, value: h.borderBottom },
  { name: "frame depth", type: DIMENSION, value: s.frameDepth },
  { name: "support", type: TEXT, value: wordOf(SUPPORTS, s.support) },
  { name: "feet", type: TEXT, value: wordOf(FEET, s.feet) },
  { name: "case depth", type: DIMENSION, value: s.caseDepth },
  { name: "case motor", type: TEXT, value: wordOf(MOTORS, s.motor) },
  { name: "centerline", type: BOOL, value: s.centreline },
  ...coverageFields(s.coverage),
];
const panelOf = (p: Params): Omit<VideoScreen, "projector" | "cone" | "throwRatio"> => ({
  type: word(SCREEN_TYPES, p.text("screen type"), "front"),
  width: p.num("width"),
  height: p.num("height"),
  frame: word(FRAMES, p.text("frame"), "none"),
  borderLeft: p.num("border left"),
  borderRight: p.num("border right"),
  frameDepth: p.num("frame depth"),
  support: word(SUPPORTS, p.text("support"), "none"),
  feet: word(FEET, p.text("feet"), "both"),
  caseDepth: p.num("case depth"),
  motor: word(MOTORS, p.text("case motor"), "none"),
  centreline: p.flag("centerline"),
  coverage: coverageOf(p),
});
const heightsOf = (p: Params): ScreenHeights => ({ bottom: p.num("bottom height"), borderTop: p.num("border top"), borderBottom: p.num("border bottom") });

/** A video screen's parameters: `aspect` one of SCREEN_ASPECTS' values, which its height follows ("" for a height of its own). */
export interface ScreenSettings {
  readonly screen: VideoScreen;
  readonly aspect: string;
  readonly heights: ScreenHeights;
}

export function screenFields({ screen: s, aspect, heights }: ScreenSettings): PluginFieldSpec[] {
  return [
    ...panelFields(s, heights),
    { name: "aspect", type: TEXT, value: wordOf(SCREEN_ASPECTS, aspect) },
    { name: "projector", type: BOOL, value: s.projector },
    { name: "cone", type: BOOL, value: s.cone },
    { name: "throw ratio", type: NUMBER, value: s.throwRatio },
  ];
}

export function screenOf(p: Params): ScreenSettings {
  return {
    screen: { ...panelOf(p), projector: p.flag("projector"), cone: p.flag("cone"), throwRatio: p.num("throw ratio") },
    aspect: word(SCREEN_ASPECTS, p.text("aspect"), ""),
    heights: heightsOf(p),
  };
}

/** A blended screen's parameters. */
export interface BlendSettings {
  readonly blend: BlendedScreen;
  readonly heights: ScreenHeights;
}

export function blendFields({ blend: b, heights }: BlendSettings): PluginFieldSpec[] {
  const aspect = PROJECTOR_ASPECTS.find(([, v]) => Math.abs(Number(v) - b.projectorAspect) < 0.01)?.[1] ?? "1.7778";
  return [
    ...panelFields(b.screen, heights),
    { name: "projectors", type: BOOL, value: b.projectors },
    { name: "projector aspect", type: TEXT, value: wordOf(PROJECTOR_ASPECTS, aspect) },
    { name: "overshoot", type: NUMBER, value: b.overshoot },
    { name: "areas", type: NUMBER, value: b.areas },
    { name: "throw ratio", type: NUMBER, value: b.throwRatio },
    { name: "multiple", type: TEXT, value: wordOf(MULTIPLES, b.multiple) },
    { name: "horizontal space", type: DIMENSION, value: b.horizSpace },
    { name: "cones", type: BOOL, value: b.cones },
    { name: "area centerlines", type: BOOL, value: b.centrelines },
  ];
}

export function blendOf(p: Params): BlendSettings {
  return {
    blend: {
      screen: { ...panelOf(p), projector: false, cone: false, throwRatio: p.num("throw ratio") },
      projectorAspect: aspectRatio(word(PROJECTOR_ASPECTS, p.text("projector aspect"), "1.7778")),
      overshoot: p.num("overshoot"),
      areas: p.num("areas"),
      throwRatio: p.num("throw ratio"),
      projectors: p.flag("projectors"),
      multiple: word(MULTIPLES, p.text("multiple"), "single"),
      horizSpace: p.num("horizontal space"),
      cones: p.flag("cones"),
      centrelines: p.flag("area centerlines"),
    },
    heights: heightsOf(p),
  };
}
