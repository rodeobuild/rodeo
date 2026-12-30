// Rodeo's stage objects: Stage Deck, Stage Plug, Stage Steps, Stage Ramp, Video Wall (LED), Television,
// Video Screen and Blended Screen. Each is a plug-in object like Rodeo Plant, placed by its tool or by
// Create Stage, Create Stair and Create Screen: its parameters are what Object Info shows and edits, and
// its plan and 3D are drawn again from them whenever one changes. The plans are the package's
// (stageShapes.ts, screenShapes.ts) and the 3D stands on them (stageLayout.ts, stageSolids.ts): a deck's
// block, or its top on legs; steps, a ramp and their railings; a screen with its support, projectors
// and cones. A video wall's 3D is one box round the whole array, not each module.
//
// A plug's outline is its path, which Reshape moves. How any of them is drawn and keeps its look is in
// stageObjectDraw.ts, its parameters in stageObjectFields.ts. The helpers that draw a plan's parts for
// a tool's preview live here too.

import type { EditSession, NewShape, ObjectInfo, PluginFieldSpec, Pt, RecordValue } from "@rodeo.build/vwx";
import { placed } from "@rodeo.build/stage/detailShapes";
import { blendedScreen, ledScreen, television, videoScreen, type LedScreen, type ScreenPlan } from "@rodeo.build/stage/screenShapes";
import { pieceSolid } from "@rodeo.build/stage/stageLayout";
import { stageDeck, stagePlug, stageRamp, stageSteps, type StagePlan, type StageStructure } from "@rodeo.build/stage/stageShapes";
import { blendedScreenBody, deckBody, rampBody, stepsBody, televisionBody, videoScreenBody } from "@rodeo.build/stage/stageSolids";
import { prism, type Solid } from "@rodeo.build/geom/solids3d";
import { frameOf, paramsOf, pathOf, type Params } from "@rodeo.build/site/landmarkRead";
import { landmarkDriver, type LandmarkKind } from "../../features/landmark/kinds.ts";
import { attempt, setEditGroup } from "../commands.ts";
import { followEdits, registerPluginDrivers } from "../ext.ts";
import { store } from "../state.ts";
import { startStageWasm } from "../stageWasm.ts";
import { placedDrawing } from "./circulation.ts";
import { freeName, type Part } from "./detailing.ts";
import { markerParts } from "./markers.ts";
import { addStagePlugin, arrowText, drawStageObject, growKept, keepStageLooks, toolLook, type StageDrawing, type StageLook } from "./stageObjectDraw.ts";
import {
  ARROWS,
  aspectRatio,
  BLENDED_SCREEN,
  BLENDED_SUPPORTS,
  blendFields,
  blendOf,
  choices,
  DECK_LATER,
  DECK_SHAPES,
  deckFields,
  deckLaterValues,
  deckOf,
  FEET,
  FEWER_LEGS,
  fewerLegsValues,
  FRAMES,
  LED_BASES,
  LED_SHAPES,
  LED_STRUCTURES,
  MOTORS,
  MULTIPLES,
  NO_LEGS,
  PITCH_FIELDS,
  plugFields,
  plugOf,
  PROFILES,
  PROJECTOR_ASPECTS,
  RAILS,
  RAMP_BASES,
  RAMP_STRUCTURES,
  rampFields,
  rampOf,
  rampPitch,
  REFERENCES,
  SCREEN_ASPECTS,
  SCREEN_TYPES,
  STAGE_DECK,
  STAGE_PLUG,
  STAGE_RAMP,
  STAGE_STEPS,
  TELEVISION,
  screenFields,
  screenOf,
  STEP_STRUCTURES,
  stepsFields,
  stepsOf,
  STRINGER_TYPES,
  STRUCTURES,
  SUPPORTS,
  TV_ASPECTS,
  TV_TYPES,
  tvFields,
  tvOf,
  VIDEO_SCREEN,
  VIDEO_WALL,
  wallFields,
  wallOf,
  withoutLegs,
  word,
  wordOf,
  type BlendSettings,
  type DeckSettings,
  type FewerLegs,
  type PlugSettings,
  type RampSettings,
  type ScreenSettings,
  type StepsSettings,
  type TvSettings,
  type WallSettings,
} from "./stageObjectFields.ts";

export * from "./stageObjectFields.ts";
export type { StageLook } from "./stageObjectDraw.ts";

/** The parameters of a stage object of the drawing, for a tool to take (Create Similar Object); null when `obj` isn't one of `plugin`. */
export function stageParamsOf(obj: ObjectInfo, plugin: string): Params | null {
  return store.session ? paramsOf(store.session.doc, obj.id, plugin) : null;
}

/** a screen's or television's underside above the floor, mm, when it is placed */
export const SCREEN_BOTTOM = 1000;

/** A new wall of these modules: its bottom at SCREEN_BOTTOM, and as high as 16:9 makes it for the width the modules come to. */
export function newWall(led: LedScreen): WallSettings {
  const plan = ledScreen(led);
  const xs = typeof plan === "string" ? [] : plan.outlines.flat().map((p) => p.x);
  const width = xs.length ? Math.max(...xs) - Math.min(...xs) : led.arrayWidth;
  return { led, bottom: SCREEN_BOTTOM, height: (width * 9) / 16 };
}

/** The plan's parts placed at `at`, turned by `angle` (radians): what shows, what's under it dashed, and the loci. */
export function stageParts(plan: StagePlan, at: Pt, angle: number): Part[] {
  startStageWasm();
  const dashed = store.session?.doc.lineTypes().find((t) => t.dashes.length > 0);
  const place = (pts: readonly Pt[]): Pt[] => placed(pts, at, angle);
  const hidden = (pts: Pt[]): Part => {
    const shape: NewShape = pts.length > 2 ? { kind: "polygon", points: place(pts), closed: true } : { kind: "polyline", points: place(pts), closed: false };
    return { shape, attrs: { lineStyle: dashed!.style } };
  };
  return [
    ...markerParts(placedDrawing(plan, at, angle)),
    ...(dashed ? plan.hidden.map(hidden) : []),
    ...plan.loci.map((p): Part => ({ kind: "locus", at: place([p])[0] })),
  ];
}

/** A screen plan's parts placed at `at`, turned by `angle`: its own, and its coverage zone unfilled. */
export function screenParts(plan: ScreenPlan, at: Pt, angle: number): Part[] {
  return [
    ...markerParts(placedDrawing(plan, at, angle)),
    ...plan.zone.map((z): Part => ({ shape: { kind: "polygon", points: placed(z, at, angle), closed: true }, attrs: { fillPattern: 0 } })),
  ];
}

// ---- what each draws, from its settings ---------------------------------------------------------------

/** What a plan or solid is, or the message it came with, thrown for whoever set what it can't draw. */
function made<T>(v: T | string): T {
  if (typeof v === "string") throw new Error(v);
  return v;
}

/**
 * A deck's or plug's plan: `plan` draws it with a structure. One Create Stage took legs from goes
 * without them, and one it made too small for legs stands without for as long as they don't fit.
 */
function standing(plan: (structure: StageStructure) => StagePlan | string, d: { structure: StageStructure; fewer?: FewerLegs }): StagePlan {
  const out = d.fewer?.out ?? "";
  const legged = plan(d.structure);
  const full = made(typeof legged === "string" && out === NO_LEGS ? plan("simple") : legged);
  return d.fewer?.on ? withoutLegs(full, out) : full;
}

function deckDrawing(d: DeckSettings): StageDrawing {
  const plan = (hideDeck: boolean): StagePlan => standing((structure) => stageDeck({ ...d, structure, hideDeck }), d);
  const shown = plan(false);
  return { plan: d.hideDeck ? plan(true) : shown, solid: made(deckBody(d, shown, d.height, d.top, d.rail)) };
}

/** Steps' settings as their plan takes them, the arrow's text `textHeight` high. */
export const stepsPlan = (s: StepsSettings, textHeight: number): StagePlan | string => stageSteps({ ...s, textHeight });
export const rampPlan = (r: RampSettings, textHeight: number): StagePlan | string => stageRamp({ ...r, textHeight });

/** The box round a plan's outlines, as one 3D solid from `bottom` up `height`. */
function footprint(plan: ScreenPlan, bottom: number, height: number): Solid {
  const pts = plan.outlines.flat();
  if (!pts.length) throw new Error("The video wall has no outline to stand.");
  const x0 = Math.min(...pts.map((p) => p.x));
  const x1 = Math.max(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y));
  const y1 = Math.max(...pts.map((p) => p.y));
  return prism([[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]], bottom, bottom + height);
}

export function drawStageDeck(s: EditSession, id: string, layerId: string, d: DeckSettings): void {
  growKept(s, id, DECK_LATER);
  drawStageObject(s, id, layerId, deckDrawing(d));
}

/** Draws a plug on its path, which it holds already. */
function drawStagePlug(s: EditSession, id: string, layerId: string, d: PlugSettings): void {
  const path = pathOf(s.doc, id);
  if (!path) throw new Error("The stage plug has lost its outline.");
  const outline = path.map(frameOf(s.doc, id).toLocal);
  if (!(d.height > 0)) throw new Error("Set the Stage Height over 0.");
  const plan = standing((structure) => stagePlug(outline, { ...d, structure, hideDeck: false }), d);
  drawStageObject(s, id, layerId, { plan, solid: pieceSolid(plan.outlines[0], plan, d.structure, d.height, d.top) });
}

function drawStageSteps(s: EditSession, id: string, layerId: string, d: StepsSettings): void {
  const plan = made(stepsPlan(d, arrowText(s, layerId)));
  drawStageObject(s, id, layerId, { plan, solid: made(stepsBody({ ...d, textHeight: 0 }, plan, d.rail)) });
}

function drawStageRamp(s: EditSession, id: string, layerId: string, d: RampSettings): void {
  const plan = made(rampPlan(d, arrowText(s, layerId)));
  drawStageObject(s, id, layerId, { plan, solid: made(rampBody({ ...d, textHeight: 0 }, plan, d.thick, d.rail)) });
}

export function drawVideoWall(s: EditSession, id: string, layerId: string, w: WallSettings): void {
  const plan = made(ledScreen(w.led));
  drawStageObject(s, id, layerId, { plan, solid: footprint(plan, w.bottom, w.height) });
}

const drawTelevision = (s: EditSession, id: string, layerId: string, d: TvSettings): void =>
  drawStageObject(s, id, layerId, { plan: made(television(d.tv)), solid: made(televisionBody(d.tv, d.bottom)) });

const drawVideoScreen = (s: EditSession, id: string, layerId: string, d: ScreenSettings): void =>
  drawStageObject(s, id, layerId, { plan: made(videoScreen(d.screen)), ...videoScreenBody(d.screen, d.heights) });

const drawBlendedScreen = (s: EditSession, id: string, layerId: string, d: BlendSettings): void =>
  drawStageObject(s, id, layerId, { plan: made(blendedScreen(d.blend)), ...blendedScreenBody(d.blend, d.heights) });

// ---- placing them -------------------------------------------------------------------------------------

/**
 * Adds one at `at`, turned `angle` radians, in the tool's look or the one given; its id. With name null it
 * is left to be named, as many added at once are together (setObjectNames).
 */
type Add<T> = (s: EditSession, layerId: string, at: Pt, angle: number, d: T, name: string | null, look?: StageLook) => string;

const adder =
  <T>(plugin: string, fields: (d: T) => PluginFieldSpec[], draw: (s: EditSession, id: string, layerId: string, d: T) => void, later: readonly PluginFieldSpec[] = [], values?: (d: T) => Record<string, RecordValue>): Add<T> =>
  (s, layerId, at, angle, d, name, look = toolLook()) => {
    const id = addStagePlugin(s, layerId, plugin, fields(d), at, angle, look, later, values?.(d));
    draw(s, id, layerId, d);
    if (name !== null) s.setObjectName(id, name);
    return id;
  };

export const addStageDeck = adder(STAGE_DECK, deckFields, drawStageDeck, DECK_LATER, deckLaterValues);
export const addStageSteps = adder(STAGE_STEPS, stepsFields, drawStageSteps);
export const addStageRamp = adder(STAGE_RAMP, rampFields, drawStageRamp);
export const addVideoWall = adder(VIDEO_WALL, wallFields, drawVideoWall);
export const addTelevision = adder(TELEVISION, tvFields, drawTelevision);
export const addVideoScreen = adder(VIDEO_SCREEN, screenFields, drawVideoScreen);
export const addBlendedScreen = adder(BLENDED_SCREEN, blendFields, drawBlendedScreen);

/** Where a plug filling `outline` has its insertion point: the middle of the outline's box. */
export function plugCentre(outline: readonly Pt[]): Pt {
  const [xs, ys] = [outline.map((p) => p.x), outline.map((p) => p.y)];
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/** Adds a plug filling `outline`, its corners on the layer, as the others are added. */
export function addStagePlug(s: EditSession, layerId: string, outline: readonly Pt[], d: PlugSettings, name: string | null, look: StageLook = toolLook()): string {
  const at = plugCentre(outline);
  const id = addStagePlugin(s, layerId, STAGE_PLUG, plugFields(d), at, 0, look, FEWER_LEGS, fewerLegsValues(d.fewer));
  s.setPluginPath(id, s.addObject(layerId, { kind: "polygon", points: outline.map((p) => ({ x: p.x - at.x, y: p.y - at.y })), closed: true }, look.classIndex));
  drawStagePlug(s, id, layerId, d);
  if (name !== null) s.setObjectName(id, name);
  return id;
}

/** Places the object `add` makes on the active layer, named the next free `label`, as one undo step, and selects it. */
export function placeStageObject(label: string, add: (s: EditSession, layerId: string, name: string) => string): void {
  const layerId = store.activeLayerId;
  if (!layerId) return;
  const r = attempt(label, (s) => s.batch(() => add(s, layerId, freeName(label))));
  if (r) setEditGroup(null, [r.value]);
}

// ---- Object Info --------------------------------------------------------------------------------------

/** A kind whose every parameter draws it again: `draws` is every field its groups list. */
const kindOf = (k: Omit<LandmarkKind, "resets" | "draws">): LandmarkKind => ({ ...k, resets: true, draws: k.groups.flatMap((g) => g.fields) });
type Value = (field: string) => RecordValue | undefined;
const on = (value: Value, field: string): boolean => value(field) === true;

const legged = (value: Value): boolean => value("structure") === "Legs-Basic" || value("structure") === "Legs-Braced";
/** Whether a deck's or plug's structure uses a field; undefined for one that isn't about its structure. */
function structureApplies(field: string, value: Value): boolean | undefined {
  const solid = value("structure") === "Simple" || value("structure") === "Border";
  if (field === "top thickness" || field === "leg spacing") return !solid;
  if (field === "leg diameter" || field === "leg profile") return legged(value);
  if (field === "minimize legs") return !solid && /^\d+:/.test(String(value("__legs") ?? ""));
  return undefined;
}

const STRUCTURE_LABELS = {
  structure: "Structure",
  "stage height": "Stage Height",
  "top thickness": "Top Thickness",
  "leg diameter": "Leg Diameter",
  "leg profile": "Leg Profile",
  "leg spacing": "Reference Spacing",
  "minimize legs": "Minimize Leg Count",
};

const DECK_KIND = kindOf({
  name: STAGE_DECK,
  groups: [
    { title: "Deck", fields: ["shape", "width", "depth", "radius", "sweep"] },
    { title: "Structure", fields: ["structure", "stage height", "top thickness", "hide deck"] },
    { title: "Legs", fields: ["leg diameter", "leg profile", "leg spacing", "minimize legs"] },
    { title: "Railings", fields: ["rail front", "rail right", "rail back", "rail left", "rail height"] },
  ],
  applies(field, value) {
    const round = value("shape") === "Round";
    if (field === "radius" || field === "sweep") return round;
    if (field === "width" || field === "depth" || field === "rail left") return !round;
    if (field === "hide deck") return value("structure") === "Legs-Braced";
    if (field === "rail height") return ["rail front", "rail right", "rail back", ...(round ? [] : ["rail left"])].some((side) => String(value(side) ?? "").startsWith("Straight"));
    return structureApplies(field, value) ?? true;
  },
  labels: {
    ...STRUCTURE_LABELS,
    shape: "Deck Shape",
    width: "Width",
    depth: "Depth",
    radius: "Radius",
    sweep: "Sweep Angle",
    "hide deck": "Hide Deck",
    "rail front": "Front / Start Radius Railing",
    "rail right": "Right / Arc Railing",
    "rail back": "Back / End Radius Railing",
    "rail left": "Left Railing",
    "rail height": "Railing Height",
  },
  choices: {
    shape: choices(DECK_SHAPES),
    structure: choices(STRUCTURES),
    "leg profile": choices(PROFILES),
    "rail front": choices(RAILS),
    "rail right": choices(RAILS),
    "rail back": choices(RAILS),
    "rail left": choices(RAILS),
  },
  redraw: (s, p) => drawStageDeck(s, p.id, p.layerId, deckOf(p)),
});

const PLUG_KIND = kindOf({
  name: STAGE_PLUG,
  path: { closed: true },
  groups: [
    { title: "Structure", fields: ["structure", "stage height", "top thickness"] },
    { title: "Legs", fields: ["leg diameter", "leg profile", "leg spacing", "minimize legs"] },
  ],
  applies: (field, value) => structureApplies(field, value) ?? true,
  labels: STRUCTURE_LABELS,
  choices: { structure: choices(STRUCTURES.filter(([, v]) => v !== "legsBraced")), "leg profile": choices(PROFILES) },
  redraw: (s, p) => drawStagePlug(s, p.id, p.layerId, plugOf(p)),
});

const RUN_LABELS = {
  "rail left": "Show Left Railing",
  "rail right": "Show Right Railing",
  "extra rails": "Add'l Railings",
  "rail height": "Railing Height",
  arrow: "Draw Arrow",
  "arrow size": "Arrow Size",
};
const RUN_GROUPS = [
  { title: "Railings", fields: ["rail left", "rail right", "extra rails", "rail height"] },
  { title: "Arrow", fields: ["arrow", "arrow size"] },
];
function runApplies(field: string, value: Value): boolean | undefined {
  if (field === "extra rails") return on(value, "rail left") && on(value, "rail right");
  if (field === "rail height") return on(value, "rail left") || on(value, "rail right");
  if (field === "arrow size") return value("arrow") !== "None";
  return undefined;
}

const STEPS_KIND = kindOf({
  name: STAGE_STEPS,
  groups: [
    { title: "Steps", fields: ["structure", "stage height", "width", "steps", "top step", "step depth"] },
    { title: "Stringers", fields: ["stringer length", "stringer width", "stringer type", "extra stringers", "stringer indent"] },
    ...RUN_GROUPS,
  ],
  applies(field, value) {
    const adjusting = value("structure") === "Self-Adjusting";
    const open = value("structure") === "Open Free-Standing";
    if (field === "step depth") return !adjusting;
    if (field === "stringer length") return adjusting;
    if (field === "stringer width") return adjusting || open;
    if (field === "stringer type") return open;
    if (field === "extra stringers" || field === "stringer indent") return open && value("stringer type") !== "Outside";
    return runApplies(field, value) ?? true;
  },
  labels: {
    ...RUN_LABELS,
    structure: "Structure",
    "stage height": "Stage Height",
    width: "Step Unit Width",
    steps: "Number of Steps",
    "top step": "Add Top Step",
    "step depth": "Single Step Depth",
    "stringer length": "Stringer Length",
    "stringer width": "Stringer Width",
    "stringer type": "Stringer Type",
    "extra stringers": "Add'l Stringers",
    "stringer indent": "Side Stringer Indent",
  },
  choices: { structure: choices(STEP_STRUCTURES), "stringer type": choices(STRINGER_TYPES), arrow: choices(ARROWS) },
  redraw: (s, p) => drawStageSteps(s, p.id, p.layerId, stepsOf(p)),
});

/** Sets the fields of `values` that differ from what the object has. */
function setFields(s: EditSession, p: Params, values: Readonly<Record<string, RecordValue>>): void {
  for (const [field, value] of Object.entries(values)) if (p.value(field) !== value) s.setRecordField(p.id, p.format, field, value);
}

/** An object's parameters with `values` over them. */
const over = (p: Params, values: Readonly<Record<string, RecordValue>>): Params => {
  const set = new Map(Object.entries(values).map(([k, v]): [string, RecordValue] => [k.toLowerCase(), v]));
  const value = (field: string): RecordValue | undefined => set.get(field.toLowerCase()) ?? p.value(field);
  return { ...p, value, num: (f) => Number(value(f)) || 0, text: (f) => String(value(f) ?? ""), flag: (f) => value(f) === true };
};

const RAMP_KIND = kindOf({
  name: STAGE_RAMP,
  groups: [
    { title: "Ramp", fields: ["structure", "top height", "bottom height", "width", "basis", ...Object.values(PITCH_FIELDS), "top thickness"] },
    { title: "Legs", fields: ["leg diameter", "leg profile", "leg spacing"] },
    ...RUN_GROUPS,
  ],
  applies(field, value) {
    const basis = Object.entries(PITCH_FIELDS).find(([, f]) => f === field)?.[0];
    if (basis) return word(RAMP_BASES, String(value("basis") ?? ""), "ratio") === basis;
    if (field === "top thickness" || field.startsWith("leg ")) return value("structure") === "Legs-Basic";
    return runApplies(field, value) ?? true;
  },
  labels: {
    ...STRUCTURE_LABELS,
    ...RUN_LABELS,
    "top height": "Top Height",
    "bottom height": "Bottom Height",
    width: "Width",
    basis: "Create Based On",
    "ramp length": "Ramp Length",
    "floor length": "Floor Length",
    "pitch angle": "Pitch Angle",
    "pitch ratio": "Pitch Ratio",
    "pitch percent": "Pitch Percent",
  },
  choices: { structure: choices(RAMP_STRUCTURES), basis: choices(RAMP_BASES), "leg profile": choices(PROFILES), arrow: choices(ARROWS) },
  // the pitch is kept every way it can be typed, so choosing another leaves the ramp as it is
  follow: (s, before, values) => {
    const now = over(before, values);
    const set = rampOf(now);
    if (typeof rampPlan(set, 0) !== "string") setFields(s, now, rampPitch(set));
  },
  redraw: (s, p) => drawStageRamp(s, p.id, p.layerId, rampOf(p)),
});

const WALL_KIND = kindOf({
  name: VIDEO_WALL,
  groups: [
    { title: "Modules", fields: ["shape", "module width", "cap depth", "tube orientation", "tube length"] },
    { title: "Array", fields: ["build basis", "array width", "horizontal spacing", "horizontal count", "base structure"] },
    { title: "Height", fields: ["bottom height", "height"] },
  ],
  applies(field, value) {
    const shape = value("shape");
    const basis = value("build basis");
    if (field === "cap depth") return shape === "Tile Cap" || shape === "Disk Cap";
    if (field === "tube orientation" || field === "tube length") return shape === "Tube";
    if (field === "array width") return basis !== "Module Counts and Spacing";
    if (field === "horizontal spacing") return basis !== "Overall Dimensions and Module Counts";
    if (field === "horizontal count") return basis !== "Overall Dimensions and Spacing";
    return true;
  },
  labels: {
    shape: "Module Shape",
    "module width": "Module Width",
    "cap depth": "Cap Depth",
    "tube orientation": "Tube Orientation",
    "tube length": "Tube Length",
    "build basis": "Build Array Based On",
    "array width": "Array Width",
    "horizontal spacing": "Horizontal Spacing",
    "horizontal count": "Horizontal Count",
    "base structure": "Base Structure",
    "bottom height": "Bottom Height",
    height: "Height",
  },
  choices: {
    shape: choices(LED_SHAPES),
    "tube orientation": ["Vertical", "Horizontal"],
    "build basis": choices(LED_BASES),
    "base structure": choices(LED_STRUCTURES),
  },
  redraw: (s, p) => drawVideoWall(s, p.id, p.layerId, wallOf(p)),
});

const ZONE_GROUP = { title: "Coverage Zone", fields: ["coverage zone", "zone reference", "zone angle", "zone near", "zone far"] };
const ZONE_LABELS = {
  "coverage zone": "Show Coverage Zone",
  "zone reference": "Zone Reference",
  "zone angle": "Max Horiz. Angle",
  "zone near": "Near Multiplier",
  "zone far": "Far Multiplier",
};
const zoneApplies = (field: string, value: Value): boolean => !field.startsWith("zone ") || on(value, "coverage zone");

const TV_KIND = kindOf({
  name: TELEVISION,
  groups: [{ title: "Television", fields: ["tv type", "aspect", "size", "bottom height", "stand"] }, ZONE_GROUP],
  applies(field, value) {
    if (field === "stand") return value("tv type") === "Flat Panel";
    if (field === "aspect") return value("tv type") !== "CRT Curved";
    return zoneApplies(field, value);
  },
  labels: { ...ZONE_LABELS, "tv type": "TV Type", aspect: "Screen Aspect", size: "Size (diagonal)", "bottom height": "Bottom Height", stand: "Add Adjustable Stand" },
  choices: { "tv type": choices(TV_TYPES), aspect: choices(TV_ASPECTS), "zone reference": choices(REFERENCES) },
  // a curved CRT is 4:3 alone
  follow: (s, before, values) => {
    if (values["tv type"] === "CRT Curved") setFields(s, over(before, values), { aspect: wordOf(TV_ASPECTS, "4:3") });
  },
  redraw: (s, p) => drawTelevision(s, p.id, p.layerId, tvOf(p)),
});

const PANEL_GROUPS = [
  { title: "Frame", fields: ["frame", "border left", "border right", "border top", "border bottom", "frame depth"] },
  { title: "Support", fields: ["support", "feet", "case depth", "case motor"] },
];
const PANEL_LABELS = {
  ...ZONE_LABELS,
  "screen type": "Screen Type",
  width: "Width (image)",
  height: "Height (image)",
  "bottom height": "Bottom Height",
  centerline: "Show Centerline",
  frame: "Frame",
  "border left": "Border Width Left",
  "border right": "Border Width Right",
  "border top": "Border Width Top",
  "border bottom": "Border Width Bottom",
  "frame depth": "Frame Depth",
  support: "Screen Support",
  feet: "Show Feet",
  "case depth": "Case Depth",
  "case motor": "Case Motor",
  "throw ratio": "Throw Ratio",
};
const PANEL_CHOICES = { frame: choices(FRAMES), feet: choices(FEET), "case motor": choices(MOTORS), "zone reference": choices(REFERENCES) };
function panelApplies(field: string, value: Value): boolean {
  if (field.startsWith("border ")) return value("frame") !== "No Frame";
  if (field === "frame depth") return value("frame") === "Frame";
  if (field === "feet") return value("support") === "Goalpost Legs";
  if (field.startsWith("case ")) return value("support") === "Roll-Down Case" || value("support") === "Roll-Up Case";
  return zoneApplies(field, value);
}

const SCREEN_KIND = kindOf({
  name: VIDEO_SCREEN,
  groups: [{ title: "Screen", fields: ["screen type", "aspect", "width", "height", "bottom height", "centerline"] }, ...PANEL_GROUPS, { title: "Projector", fields: ["projector", "cone", "throw ratio"] }, ZONE_GROUP],
  applies(field, value) {
    const projected = value("screen type") !== "LED Screen";
    if (field === "projector" || field === "cone") return projected;
    if (field === "throw ratio") return projected && (on(value, "projector") || on(value, "cone"));
    return panelApplies(field, value);
  },
  labels: { ...PANEL_LABELS, aspect: "Aspect", projector: "Show Projector", cone: "Show Projection Cone" },
  choices: { ...PANEL_CHOICES, "screen type": choices(SCREEN_TYPES), aspect: choices(SCREEN_ASPECTS), support: choices(SUPPORTS) },
  // the height keeps to the aspect, and one typed is an aspect of its own
  follow: (s, before, values) => {
    const now = over(before, values);
    if ("height" in values && !("aspect" in values)) return setFields(s, now, { aspect: "Custom" });
    const aspect = word(SCREEN_ASPECTS, now.text("aspect"), "");
    if (aspect && ("aspect" in values || "width" in values)) setFields(s, now, { height: now.num("width") / aspectRatio(aspect) });
  },
  redraw: (s, p) => drawVideoScreen(s, p.id, p.layerId, screenOf(p)),
});

const BLEND_KIND = kindOf({
  name: BLENDED_SCREEN,
  groups: [
    { title: "Screen", fields: ["screen type", "width", "height", "bottom height", "centerline"] },
    ...PANEL_GROUPS,
    { title: "Projectors", fields: ["projectors", "projector aspect", "overshoot", "areas", "throw ratio", "multiple", "horizontal space", "cones", "area centerlines"] },
    ZONE_GROUP,
  ],
  applies(field, value) {
    if (field === "horizontal space") return on(value, "projectors") && value("multiple") === "Side-by-Side";
    if (["projector aspect", "overshoot", "areas", "throw ratio", "multiple", "cones", "area centerlines"].includes(field)) return on(value, "projectors");
    return panelApplies(field, value);
  },
  labels: {
    ...PANEL_LABELS,
    projectors: "Show Projectors",
    "projector aspect": "Projector Aspect",
    overshoot: "Overshoot %",
    areas: "Area Horiz. Count",
    multiple: "Multiple Projector",
    "horizontal space": "Horiz Space",
    cones: "Show Projection Cones",
    "area centerlines": "Show Centerline (Area)",
  },
  choices: {
    ...PANEL_CHOICES,
    "screen type": choices(SCREEN_TYPES.filter(([, v]) => v !== "led")),
    support: choices(BLENDED_SUPPORTS),
    "projector aspect": choices(PROJECTOR_ASPECTS),
    multiple: choices(MULTIPLES),
  },
  redraw: (s, p) => drawBlendedScreen(s, p.id, p.layerId, blendOf(p)),
});

const KINDS = [DECK_KIND, PLUG_KIND, STEPS_KIND, RAMP_KIND, WALL_KIND, TV_KIND, SCREEN_KIND, BLEND_KIND];

// Object Info's parameters are read by the same driver Landmark's objects use (features/landmark/kinds.ts).
let drivers: ReturnType<typeof landmarkDriver>[] | null = null;
registerPluginDrivers(() => (drivers ??= KINDS.map(landmarkDriver)));

/** Draws a stage object again as its parameters have it. */
export function redrawStageObject(s: EditSession, id: string, name: string): void {
  const p = paramsOf(s.doc, id, name);
  if (p) KINDS.find((k) => k.name === name)?.redraw?.(s, p);
}

const NAMES: ReadonlySet<string> = new Set(KINDS.map((k) => k.name));
// one given other attributes or another class is drawn in them, in the same undo step
followEdits((s, edit) => keepStageLooks(s, edit.ids, NAMES, redrawStageObject));
