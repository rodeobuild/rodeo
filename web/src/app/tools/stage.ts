// Event Design's Stage Deck, Stage Plug, Stage Steps, Stage Ramp and Rope and Stanchion
// (stageShapes.ts). The first four place Rodeo plug-in objects (stageObjects.ts): their parameters are
// in Object Info, and their plan and 3D are drawn again when one changes. Rope and Stanchion draws what
// Vectorworks' object draws in Top/Plan, as plain 2D objects grouped in the active class.
//
// A Stage Deck's Mode bar gives the insertion point (Centre, Corner or Edge Middle: the front-left
// corner or the middle of the front edge, the front toward the drag), and Click or Click and Rotate:
// the second click turns the deck toward the pointer.
//
// Stage Steps and Stage Ramp take a click, or a press dragged to turn them (Shift in 15° steps): steps
// or a ramp with the middle of their top (where they meet the stage) on the point, coming down toward
// the drag. A click alone faces them down the screen. Stage Plug and Rope and Stanchion click a path as
// Railing/Fence does: a plug's outline (closed even when ended open), a barrier's line.
//
// Legs and inside stringers stand out of sight under a deck or steps: they're drawn in the
// drawing's first dashed line type, and left out in a drawing without one (a deck-only
// structure's legs are loci, and Hide Deck shows a braced deck's legs and braces plainly).

import type { ObjectInfo, Pt } from "@rodeo.build/vwx";
import {
  MAX_LEGS,
  ropeAndStanchion,
  stageDeck,
  stagePlug,
  type DeckRail,
  type EndStanchions,
  type LegProfile,
  type Legs,
  type RampBasis,
  type RopeStanchion,
  type StageDeck,
  type StagePlan,
  type StageStructure,
  type StepStructure,
  type StringerKind,
  type StringerType,
  type TravelArrow,
} from "@rodeo.build/stage/stageShapes";
import { toast } from "../toast.ts";
import { toolPrefs, type PrefField, type PrefValues } from "../toolPrefs.ts";
import type { ToolModes } from "../tools.ts";
import { layerScale, PlaceTool, type Part } from "./detailing.ts";
import { addStageDeck, addStagePlug, addStageRamp, addStageSteps, placeStageObject, deckOf, NO_LEGS, PITCH_FIELDS, rampPitch, plugOf, RAIL_HEIGHT, rampOf, rampPlan, STAGE_DECK, STAGE_PLUG, STAGE_RAMP, STAGE_STEPS, stageParamsOf, stageParts, stepsOf, stepsPlan, type DeckSettings, type PlugSettings, type RampSettings, type StepsSettings } from "./stageObjects.ts";
import { PathTool } from "./paths.ts";

/** the UP or DN by steps' and ramps' arrows, on paper, mm */
const TEXT_MM = 2.5;
/** a drag points a deck's front (its own −y), a quarter turn from its +x; steps and ramps come down their own +x */
const FACING = Math.PI / 2;

type Options<T extends string> = readonly { readonly value: T; readonly label: string }[];
const pick = <T extends string>(list: Options<T>, v: string, fallback: T): T => list.find((o) => o.value === v)?.value ?? fallback;

const DECK_STRUCTURES: Options<StageStructure> = [
  { value: "simple", label: "Simple" },
  { value: "border", label: "Border" },
  { value: "deckOnly", label: "Deck Only" },
  { value: "legsBasic", label: "Legs-Basic" },
  { value: "legsBraced", label: "Legs-Braced" },
];
const LEG_PROFILES: Options<LegProfile> = [
  { value: "round", label: "Round" },
  { value: "square", label: "Square" },
  { value: "octagon", label: "Octagonal" },
];
const RAILS: Options<DeckRail> = [
  { value: "none", label: "None" },
  { value: "straight", label: "Straight" },
  { value: "toe", label: "Toe" },
  { value: "straightToe", label: "Straight + Toe" },
];
const STEP_STRUCTURES: Options<StepStructure> = [
  { value: "simple", label: "Simple" },
  { value: "solid", label: "Solid Free-Standing" },
  { value: "open", label: "Open Free-Standing" },
  { value: "frame", label: "Frame Free-Standing" },
  { value: "selfAdjusting", label: "Self-Adjusting" },
];
const STRINGER_TYPES: Options<StringerType> = [
  { value: "inside", label: "Inside (under the treads)" },
  { value: "outside", label: "Outside (beside the treads)" },
];
const ARROWS: Options<TravelArrow> = [
  { value: "none", label: "None" },
  { value: "up", label: "Up" },
  { value: "down", label: "Down" },
];
const RAMP_STRUCTURES: Options<"simple" | "legsBasic"> = [
  { value: "simple", label: "Simple" },
  { value: "legsBasic", label: "Legs-Basic" },
];
const RAMP_BASES: Options<RampBasis> = [
  { value: "rampLength", label: "Ramp Length" },
  { value: "floorLength", label: "Floor Length" },
  { value: "angle", label: "Pitch Angle" },
  { value: "ratio", label: "Pitch Ratio" },
  { value: "percent", label: "Pitch Percent" },
];
const STRINGERS: Options<StringerKind> = [
  { value: "belt", label: "Belt" },
  { value: "rope", label: "Rope" },
  { value: "chain", label: "Chain" },
];
const ENDS: Options<EndStanchions> = [
  { value: "both", label: "Both" },
  { value: "start", label: "Start" },
  { value: "end", label: "End" },
  { value: "none", label: "None" },
];

const legFields = (l: Pick<Legs, "diameter" | "profile" | "spacing">): PrefField[] => [
  { kind: "length", key: "legDiameter", label: "Leg Diameter", value: l.diameter },
  { kind: "choice", key: "legProfile", label: "Leg Profile", value: l.profile, options: LEG_PROFILES },
  { kind: "length", key: "spacing", label: "Reference Spacing", value: l.spacing },
];

const legsFrom = (v: PrefValues, structure: StageStructure, hideDeck = false): Legs => ({
  structure,
  diameter: v.num("legDiameter"),
  profile: pick(LEG_PROFILES, v.choice("legProfile"), "round"),
  spacing: v.num("spacing"),
  hideDeck,
});

const railFields = (r: { left: boolean; right: boolean; extraRails: number; rail: number }): PrefField[] => [
  { kind: "check", key: "left", label: "Show Left Railing", value: r.left },
  { kind: "check", key: "right", label: "Show Right Railing", value: r.right },
  { kind: "number", key: "extraRails", label: "Add'l Railings", value: r.extraRails, min: 0, max: 50, integer: true },
  { kind: "length", key: "rail", label: "Railing Height", value: r.rail },
];

const arrowFields = (arrow: TravelArrow, size: number): PrefField[] => [
  { kind: "choice", key: "arrow", label: "Draw Arrow", value: arrow, options: ARROWS },
  { kind: "length", key: "arrowSize", label: "Arrow Size", value: size },
];

/** Where a deck's insertion point is: its middle, its front-left corner, or the middle of its front edge (its front is its own −y). */
const INSERTIONS: Options<"centre" | "corner" | "edge"> = [
  { value: "centre", label: "Centre" },
  { value: "corner", label: "Corner" },
  { value: "edge", label: "Edge Middle" },
];
/** a click places a deck, a press dragged turning it (Click and Drag); or the second click turns it (Click and Rotate) */
const PLACEMENTS: Options<"click" | "rotate"> = [
  { value: "click", label: "Click" },
  { value: "rotate", label: "Click and Rotate" },
];

/** A deck's insertion point, in its own frame from its middle (the origin), for the plan's outline. */
function anchorOf(plan: StagePlan, insertion: "centre" | "corner" | "edge"): Pt {
  if (insertion === "centre") return { x: 0, y: 0 };
  const pts = plan.outlines.flat();
  const x0 = Math.min(...pts.map((p) => p.x));
  const x1 = Math.max(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y));
  return insertion === "corner" ? { x: x0, y: y0 } : { x: (x0 + x1) / 2, y: y0 };
}

export class StageDeckTool extends PlaceTool {
  readonly id = "stagedeck";
  readonly cursor = "crosshair";
  protected readonly label = "Stage Deck";

  protected readonly clickAngle = -FACING;
  private d: StageDeck = {
    shape: "rect",
    width: 2440,
    depth: 1220,
    radius: 1220,
    sweep: 180,
    rails: ["none", "none", "none", "none"],
    structure: "simple",
    diameter: 50,
    profile: "round",
    spacing: 1220,
    hideDeck: false,
  };
  /** the deck's stage height, top thickness and railing height, mm: its 3D */
  private height = 600;
  private top = 20;
  private rail = RAIL_HEIGHT;
  private insertion: "centre" | "corner" | "edge" = "centre";
  private placement: "click" | "rotate" = "click";

  modes(): readonly ToolModes[] {
    return [
      { label: "Insertion", options: INSERTIONS.map((m, i) => ({ id: m.value, label: m.label, key: String(i + 1) })), active: this.insertion },
      { label: "Placement", options: PLACEMENTS.map((m, i) => ({ id: m.value, label: m.label, key: String(i + 1 + INSERTIONS.length) })), active: this.placement },
    ];
  }

  setMode(id: string): void {
    const insertion = INSERTIONS.find((m) => m.value === id);
    if (insertion) this.insertion = insertion.value;
    const placement = PLACEMENTS.find((m) => m.value === id);
    if (placement) this.placement = placement.value;
  }

  protected override clickThenTurn(): boolean {
    return this.placement === "rotate";
  }

  async preferences(): Promise<void> {
    const d = this.d;
    const rail = (key: string, label: string, i: number): PrefField => ({ kind: "choice", key, label, value: d.rails[i] ?? "none", options: RAILS });
    const v = await toolPrefs(
      "Stage Deck Preferences",
      [
        {
          kind: "choice",
          key: "shape",
          label: "Deck Shape",
          value: d.shape,
          options: [
            { value: "rect", label: "Rectangular" },
            { value: "round", label: "Round" },
          ],
        },
        { kind: "length", key: "width", label: "Width", value: d.width },
        { kind: "length", key: "depth", label: "Depth", value: d.depth },
        { kind: "length", key: "radius", label: "Radius", value: d.radius },
        { kind: "number", key: "sweep", label: "Sweep Angle", value: d.sweep, min: 1, max: 360, unit: "°" },
        { kind: "choice", key: "structure", label: "Structure", value: d.structure, options: DECK_STRUCTURES },
        { kind: "length", key: "height", label: "Stage Height", value: this.height },
        { kind: "length", key: "top", label: "Top Thickness", value: this.top },
        { kind: "check", key: "hideDeck", label: "Hide Deck (Legs-Braced)", value: d.hideDeck },
        ...legFields(d),
        rail("rail0", "Front / Start Radius Railing", 0),
        rail("rail1", "Right / Arc Railing", 1),
        rail("rail2", "Back / End Radius Railing", 2),
        rail("rail3", "Left Railing", 3),
        { kind: "length", key: "rail", label: "Railing Height", value: this.rail },
      ],
      `Legs stand no further apart than the Reference Spacing, up to ${MAX_LEGS}.`,
    );
    if (!v) return;
    const shape = v.choice("shape") === "round" ? "round" : "rect";
    const structure = pick(DECK_STRUCTURES, v.choice("structure"), "simple");
    this.height = v.num("height");
    this.top = v.num("top");
    this.rail = v.num("rail");
    this.d = {
      ...legsFrom(v, structure, v.flag("hideDeck")),
      shape,
      width: v.num("width"),
      depth: v.num("depth"),
      radius: v.num("radius"),
      sweep: v.num("sweep"),
      rails: [0, 1, 2, 3].map((i) => pick(RAILS, v.choice(`rail${i}`), "none")),
    };
  }

  /** Create Similar Object: new decks take this deck's parameters. */
  takeFrom(obj: ObjectInfo): boolean {
    const p = stageParamsOf(obj, STAGE_DECK);
    if (!p) return false;
    const { height, top, rail, fewer, ...d } = deckOf(p);
    // Create Stage's pieces too small for legs stand without them, which a deck drawn by hand can't
    this.d = fewer?.out === NO_LEGS && typeof stageDeck(d) === "string" ? { ...d, structure: "simple" } : d;
    this.height = height;
    this.top = top;
    this.rail = rail;
    return true;
  }

  hint(): string {
    const label = INSERTIONS.find((m) => m.value === this.insertion)!.label;
    return `${super.hint()} · ${label}`;
  }

  private settings(): DeckSettings {
    return { ...this.d, height: this.height, top: this.top, rail: this.rail };
  }

  /** The deck's middle for a click at `click` turned `turn` (before its own quarter turn): the insertion point's offset, turned with it, comes off the click. */
  private centreAt(click: Pt, turn: number, plan: StagePlan): Pt {
    const a = anchorOf(plan, this.insertion);
    const t = turn + FACING;
    const [c, s] = [Math.cos(t), Math.sin(t)];
    return { x: click.x - (a.x * c - a.y * s), y: click.y - (a.x * s + a.y * c) };
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    const plan = stageDeck(this.d);
    return typeof plan === "string" ? null : stageParts(plan, this.centreAt(at, angle, plan), angle + FACING);
  }

  /** Adds the deck as a Rodeo stage deck object (its parameters, its drawing and 3D), named as the next free Stage Deck name. */
  protected override place(_parts: readonly Part[]): void {
    const placing = this.placing;
    if (!placing) return;
    const plan = stageDeck(this.d);
    if (typeof plan === "string") {
      toast(plan, "info");
      return;
    }
    const centre = this.centreAt(placing.at, placing.angle, plan);
    const d = this.settings();
    placeStageObject(this.label, (s, layerId, name) => addStageDeck(s, layerId, centre, placing.angle + FACING, d, name));
  }

  protected refusal(): string {
    const plan = stageDeck(this.d);
    return typeof plan === "string" ? plan : "The stage deck can't be drawn.";
  }
}

export class StagePlugTool extends PathTool {
  readonly id = "stageplug";
  protected readonly label = "Stage Plug";
  private d: PlugSettings = { structure: "simple", height: 600, top: 20, diameter: 50, profile: "round", spacing: 1220 };

  async preferences(): Promise<void> {
    const v = await toolPrefs(
      "Stage Plug Preferences",
      [
        { kind: "choice", key: "structure", label: "Structure", value: this.d.structure, options: DECK_STRUCTURES.filter((s) => s.value !== "legsBraced") },
        { kind: "length", key: "height", label: "Stage Height", value: this.d.height },
        { kind: "length", key: "top", label: "Top Thickness", value: this.d.top },
        ...legFields(this.d),
      ],
      "The plug fills the outline clicked.",
    );
    if (!v) return;
    this.d = { ...legsFrom(v, pick(DECK_STRUCTURES, v.choice("structure"), "simple")), height: v.num("height"), top: v.num("top") };
  }

  /** Create Similar Object: new plugs take this plug's parameters; their outline is clicked. */
  takeFrom(obj: ObjectInfo): boolean {
    const p = stageParamsOf(obj, STAGE_PLUG);
    if (!p) return false;
    const { fewer, ...d } = plugOf(p);
    this.d = fewer?.out === NO_LEGS ? { ...d, structure: "simple" } : d;
    return true;
  }

  protected startHint(): string {
    return "Click the stage plug's first corner";
  }

  protected parts(points: Pt[]): Part[] | string {
    if (points.length < 3) return "Click three corners or more for the stage plug's outline.";
    const plan = stagePlug(points, { ...this.d, hideDeck: false });
    return typeof plan === "string" ? plan : stageParts(plan, { x: 0, y: 0 }, 0);
  }

  /** The plug is a Rodeo stage plug object, its outline the path clicked. */
  protected override finish(points: Pt[]): void {
    const parts = this.parts(points);
    if (typeof parts === "string") toast(parts, "info");
    else placeStageObject(this.label, (s, layerId, name) => addStagePlug(s, layerId, points, this.d, name));
  }
}

export class StageStepsTool extends PlaceTool {
  readonly id = "stagesteps";
  readonly cursor = "crosshair";
  protected readonly label = "Stage Steps";

  protected readonly clickAngle = -FACING;
  private s: StepsSettings = {
    structure: "simple",
    stageHeight: 1000,
    width: 1220,
    steps: 3,
    topStep: false,
    depth: 280,
    stringerLength: 1600,
    stringerWidth: 40,
    stringerType: "inside",
    extraStringers: 0,
    indent: 0,
    left: true,
    right: true,
    extraRails: 0,
    rail: RAIL_HEIGHT,
    arrow: "up",
    arrowSize: 150,
  };

  async preferences(): Promise<void> {
    const s = this.s;
    const v = await toolPrefs(
      "Stage Steps Preferences",
      [
        { kind: "choice", key: "structure", label: "Structure", value: s.structure, options: STEP_STRUCTURES },
        { kind: "length", key: "height", label: "Stage Height", value: s.stageHeight },
        { kind: "length", key: "width", label: "Step Unit Width", value: s.width },
        { kind: "number", key: "steps", label: "Number of Steps", value: s.steps, min: 1, max: 200, integer: true },
        { kind: "check", key: "topStep", label: "Add Top Step at Stage Height", value: s.topStep },
        { kind: "length", key: "depth", label: "Single Step Depth", value: s.depth },
        { kind: "length", key: "stringerLength", label: "Stringer Length (self-adjusting)", value: s.stringerLength },
        { kind: "length", key: "stringerWidth", label: "Stringer Width", value: s.stringerWidth },
        { kind: "choice", key: "stringerType", label: "Stringer Type (open)", value: s.stringerType, options: STRINGER_TYPES },
        { kind: "number", key: "extraStringers", label: "Add'l Stringers (open, inside)", value: s.extraStringers, min: 0, max: 50, integer: true },
        { kind: "length", key: "indent", label: "Side Stringer Indent", value: s.indent, zero: true },
        ...arrowFields(s.arrow, s.arrowSize),
        ...railFields(s),
      ],
    );
    if (!v) return;
    this.s = {
      structure: pick(STEP_STRUCTURES, v.choice("structure"), "simple"),
      stageHeight: v.num("height"),
      width: v.num("width"),
      steps: v.num("steps"),
      topStep: v.flag("topStep"),
      depth: v.num("depth"),
      stringerLength: v.num("stringerLength"),
      stringerWidth: v.num("stringerWidth"),
      stringerType: pick(STRINGER_TYPES, v.choice("stringerType"), "inside"),
      extraStringers: v.num("extraStringers"),
      indent: v.num("indent"),
      left: v.flag("left"),
      right: v.flag("right"),
      extraRails: v.num("extraRails"),
      rail: v.num("rail"),
      arrow: pick(ARROWS, v.choice("arrow"), "up"),
      arrowSize: v.num("arrowSize"),
    };
  }

  hint(): string {
    return `${super.hint()} · the top's middle on the point, coming down toward the drag`;
  }

  /** Create Similar Object: new steps take these steps' parameters. */
  takeFrom(obj: ObjectInfo): boolean {
    const p = stageParamsOf(obj, STAGE_STEPS);
    if (p) this.s = stepsOf(p);
    return p !== null;
  }

  private steps(): StagePlan | string {
    return stepsPlan(this.s, TEXT_MM * (layerScale(this.env) ?? 1));
  }

  /** Adds the steps as a Rodeo stage steps object: its parameters, its plan and its 3D. */
  protected override place(_parts: readonly Part[]): void {
    const placing = this.placing;
    if (placing) placeStageObject(this.label, (s, layerId, name) => addStageSteps(s, layerId, placing.at, placing.angle, this.s, name));
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    const plan = this.steps();
    return typeof plan === "string" ? null : stageParts(plan, at, angle);
  }

  protected refusal(): string {
    const plan = this.steps();
    return typeof plan === "string" ? plan : "The stage steps can't be drawn.";
  }
}

export class StageRampTool extends PlaceTool {
  readonly id = "stageramp";
  readonly cursor = "crosshair";
  protected readonly label = "Stage Ramp";

  protected readonly clickAngle = -FACING;
  private r: RampSettings = {
    structure: "simple",
    top: 600,
    bottom: 0,
    width: 1220,
    basis: "ratio",
    value: 12,
    legs: { structure: "legsBasic", diameter: 50, profile: "round", spacing: 1220, hideDeck: false },
    left: true,
    right: true,
    extraRails: 0,
    thick: 20,
    rail: RAIL_HEIGHT,
    arrow: "up",
    arrowSize: 300,
  };

  async preferences(): Promise<void> {
    const r = this.r;
    // the pitch every way it can be given, so choosing another starts from the same ramp
    const pitch = rampPitch(r);
    const pitchField = ({ value: basis, label }: (typeof RAMP_BASES)[number]): PrefField => {
      const key = PITCH_FIELDS[basis];
      const shownIf = { key: "basis", is: basis };
      // the two lengths are in the drawing's units, as every length here is
      if (basis === "rampLength" || basis === "floorLength") return { kind: "length", key, label, value: pitch[key], shownIf };
      const value = basis === r.basis ? pitch[key] : Math.round(pitch[key] * 100) / 100;
      return { kind: "number", key, label, value, min: 0, max: 1e7, unit: basis === "angle" ? "°" : basis === "percent" ? "%" : "", shownIf };
    };
    const v = await toolPrefs(
      "Stage Ramp Preferences",
      [
        { kind: "choice", key: "structure", label: "Structure", value: r.structure, options: RAMP_STRUCTURES },
        { kind: "length", key: "top", label: "Top Height", value: r.top, zero: true, signed: true },
        { kind: "length", key: "bottom", label: "Bottom Height", value: r.bottom, zero: true, signed: true },
        { kind: "length", key: "width", label: "Width", value: r.width },
        { kind: "choice", key: "basis", label: "Create Based On", value: r.basis, options: RAMP_BASES },
        ...RAMP_BASES.map(pitchField),
        { kind: "length", key: "thick", label: "Top Thickness", value: r.thick },
        ...legFields(r.legs),
        ...arrowFields(r.arrow, r.arrowSize),
        ...railFields(r),
      ],
    );
    if (!v) return;
    const structure = pick(RAMP_STRUCTURES, v.choice("structure"), "simple");
    const basis = pick(RAMP_BASES, v.choice("basis"), "ratio");
    this.r = {
      structure,
      top: v.num("top"),
      bottom: v.num("bottom"),
      width: v.num("width"),
      basis,
      value: v.num(PITCH_FIELDS[basis]),
      legs: legsFrom(v, "legsBasic"),
      thick: v.num("thick"),
      left: v.flag("left"),
      right: v.flag("right"),
      extraRails: v.num("extraRails"),
      rail: v.num("rail"),
      arrow: pick(ARROWS, v.choice("arrow"), "up"),
      arrowSize: v.num("arrowSize"),
    };
  }

  hint(): string {
    return `${super.hint()} · the top's middle on the point, coming down toward the drag`;
  }

  /** Create Similar Object: new ramps take this ramp's parameters. */
  takeFrom(obj: ObjectInfo): boolean {
    const p = stageParamsOf(obj, STAGE_RAMP);
    if (p) this.r = rampOf(p);
    return p !== null;
  }

  private ramp(): StagePlan | string {
    return rampPlan(this.r, TEXT_MM * (layerScale(this.env) ?? 1));
  }

  /** Adds the ramp as a Rodeo stage ramp object: its parameters, its plan and its 3D. */
  protected override place(_parts: readonly Part[]): void {
    const placing = this.placing;
    if (placing) placeStageObject(this.label, (s, layerId, name) => addStageRamp(s, layerId, placing.at, placing.angle, this.r, name));
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    const plan = this.ramp();
    return typeof plan === "string" ? null : stageParts(plan, at, angle);
  }

  protected refusal(): string {
    const plan = this.ramp();
    return typeof plan === "string" ? plan : "The stage ramp can't be drawn.";
  }
}

export class RopeStanchionTool extends PathTool {
  readonly id = "ropestanchion";
  protected readonly label = "Rope and Stanchion";
  private r: RopeStanchion = {
    postDiameter: 63,
    base: "round",
    baseWidth: 350,
    stringer: "belt",
    stringerLength: 2000,
    ropeDiameter: 38,
    linkLength: 50,
    idealSpacing: 1500,
    ends: "both",
  };

  async preferences(): Promise<void> {
    const r = this.r;
    const v = await toolPrefs(
      "Rope and Stanchion Preferences",
      [
        { kind: "length", key: "post", label: "Post Diameter", value: r.postDiameter },
        {
          kind: "choice",
          key: "base",
          label: "Base Type",
          value: r.base,
          options: [
            { value: "round", label: "Round" },
            { value: "square", label: "Square" },
          ],
        },
        { kind: "length", key: "baseWidth", label: "Base Width", value: r.baseWidth },
        { kind: "choice", key: "stringer", label: "Stringer Type", value: r.stringer, options: STRINGERS },
        { kind: "length", key: "length", label: "Belt/Rope/Chain Length", value: r.stringerLength },
        { kind: "length", key: "rope", label: "Rope Diameter", value: r.ropeDiameter },
        { kind: "length", key: "link", label: "Single Link Length", value: r.linkLength },
        { kind: "length", key: "spacing", label: "Ideal Spacing", value: r.idealSpacing },
        { kind: "choice", key: "ends", label: "End Stanchions", value: r.ends, options: ENDS },
      ],
      `Stanchions no further apart than Ideal Spacing.`,
    );
    if (!v) return;
    this.r = {
      postDiameter: v.num("post"),
      base: v.choice("base") === "square" ? "square" : "round",
      baseWidth: v.num("baseWidth"),
      stringer: pick(STRINGERS, v.choice("stringer"), "belt"),
      stringerLength: v.num("length"),
      ropeDiameter: v.num("rope"),
      linkLength: v.num("link"),
      idealSpacing: v.num("spacing"),
      ends: pick(ENDS, v.choice("ends"), "both"),
    };
  }

  protected startHint(): string {
    return "Click the barrier's start";
  }

  protected parts(points: Pt[], closed: boolean): Part[] | string {
    const plan = ropeAndStanchion(points, closed, this.r);
    return typeof plan === "string" ? plan : stageParts(plan, { x: 0, y: 0 }, 0);
  }
}
