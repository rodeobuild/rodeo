// Rigging's Straight Truss, Curved Truss, Lighting Pipe, Lighting Pipe Ladder, House Rigging Point,
// Hoist, Bridle and Mother Grid (rigShapes.ts). Vectorworks makes rigging objects of them, with
// loads and Braceworks calculations; these draw what they show in Top/Plan, as plain 2D objects
// grouped in the active class. Straight Truss, Curved Truss and Lighting Pipe also draw 3D at a
// Height (rigSolids.ts), grouped with their plan as a hybrid. Trims, rotations out of plan, weights,
// materials, connections, symbols from libraries, forces and Braceworks figures aren't drawn or kept.
//
// Straight Truss takes a drag or two clicks along it, Curved Truss a click with its arc's middle
// up the screen (a press dragged turns it toward the pointer) round the point, Lighting Pipe a
// clicked path as Railing/Fence does. Lighting Pipe Ladder drags a rectangle for a ladder lying
// flat, or, standing up, a drag from its middle along its face. House Rigging Point and Hoist take
// a click, or a press dragged to turn them, centred on the point. Bridle takes a click for its
// connection and one for each leg (a reversed one its legs first), Mother Grid its two ends and
// its connection. Rigging Load hangs a point load where it's clicked or lays a distributed load
// along a clicked path, labelled with its weights. Truss Junction, Base Plate and Truss Tower take
// a click (a press dragged turns them): a junction block, a plate on the layer, a tower standing on one.

import type { Pt } from "@rodeo.build/vwx";
import { ANGLE_STEP_DEG, dist, snapAngle } from "@rodeo.build/geom/geom";
import { pathLength } from "@rodeo.build/stage/cableShapes";
import { colorMatcher } from "../pdfImport.ts";
import {
  alongLine,
  basePlate,
  bridle,
  BRIDLE_LEGS,
  curvedTruss,
  distributedLoad,
  distributedWeights,
  flatLadder,
  formatPerLength,
  formatWeight,
  hoist,
  hoistOrigin,
  junction,
  type JunctionKind,
  tower,
  imperialUnits,
  lightingPipe,
  MAX_RUNGS,
  parseWeight,
  pointLoad,
  riggingPoint,
  standingLadder,
  straightTruss,
  straightTrussProblem,
  type BridleHeights,
  type BridleType,
  type CurvedTruss,
  type HoistPosition,
  type Ladder,
  type LadderGuide,
  type LadderVerticals,
  type Pipe,
  type PipeEnds,
  type StraightTruss,
  type TickKind,
  type TickOrigin,
  type TrussProfile,
  type TrussSection,
} from "@rodeo.build/stage/rigShapes";
import { store } from "../state.ts";
import { attempt, setEditGroup } from "../commands.ts";
import { arcPath, dashedStyle, placeRig, trussParts } from "../../features/theatre/rigging/draw.ts";
import { rigging } from "../../features/theatre/rigging/rigging.ts";
import { encodePath, F, parsePerLength, perLengthText, pipeKgPerM, weightText, type RigKind } from "../../features/theatre/rigging/fields.ts";
import type { RecordValue } from "@rodeo.build/vwx";
import { toolPrefs, type PrefField, type PrefValues } from "../toolPrefs.ts";
import { toast } from "../toast.ts";
import { BaseTool, modeForKey, type Painter, type PointerInfo, type ToolModes } from "../tools.ts";
import { formatLength } from "@rodeo.build/vwx/units";
import { countOn } from "@rodeo.build/stage/lightingDeviceShapes";
import { placedDrawing } from "./circulation.ts";
import { addHybrid } from "./solidTool.ts";
import { addPieces, CLICK_PX, layerScale, PlaceTool, preview, TwoPointTool, type Part } from "./detailing.ts";
import { markerParts } from "./markers.ts";
import { PathTool } from "./paths.ts";
import { junctionSolid, plateSolid, towerSolid } from "@rodeo.build/stage/rigSolids";
import { placedSolid } from "@rodeo.build/geom/solids3d";
import type { MarkerDrawing } from "@rodeo.build/stage/markerShapes";
import { startStageWasm } from "../stageWasm.ts";

/** a click puts a curved truss's middle up the screen: its own +y, a quarter turn from its +x */
const UP = Math.PI / 2;

type Options<T extends string> = readonly { readonly value: T; readonly label: string }[];
const pick = <T extends string>(list: Options<T>, v: string, fallback: T): T => list.find((o) => o.value === v)?.value ?? fallback;

const PROFILES: Options<TrussProfile> = [
  { value: "box", label: "Box" },
  { value: "triangle", label: "Triangle" },
  { value: "ladder", label: "Ladder" },
];
const LINE_TYPES: Options<"single" | "double"> = [
  { value: "single", label: "Single" },
  { value: "double", label: "Double" },
];
const ENDS: Options<PipeEnds> = [
  { value: "none", label: "None" },
  { value: "start", label: "Start" },
  { value: "end", label: "End" },
  { value: "both", label: "Both" },
];
const TICKS: Options<TickKind> = [
  { value: "none", label: "None" },
  { value: "line", label: "Line" },
  { value: "dot", label: "Dot" },
];
const ORIGINS: Options<TickOrigin> = [
  { value: "centre", label: "Center of Pipe" },
  { value: "split", label: "Split from Center" },
];
const VERTICALS: Options<LadderVerticals> = [
  { value: "both", label: "Both Sides" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
  { value: "none", label: "None" },
];
const GUIDES: Options<LadderGuide> = [
  { value: "centre", label: "Center" },
  { value: "inside", label: "Inside" },
  { value: "outside", label: "Outside" },
];
const POSITIONS: Options<HoistPosition> = [
  { value: "up", label: "Hoist Up" },
  { value: "down", label: "Hoist Down" },
  { value: "none", label: "Not Shown" },
];

/** A rigging object is placed as one plug-in object, one undo step, and selected. */
function placeRigging(label: string, kind: RigKind, at: Pt, turn: number, values: Record<string, RecordValue>): void {
  const layer = store.activeLayerId;
  if (!layer) return;
  const made = attempt(label, (s) => s.batch(() => placeRig(s, layer, kind, at, turn, values)));
  if (made) setEditGroup(null, [made.value]);
}

/** a truss section's record values */
const sectionValues = (t: TrussSection): Record<string, RecordValue> => ({
  [F.profile]: t.profile,
  [F.width]: t.width,
  [F.chord]: t.chord,
  [F.ladderBar]: t.ladderBar,
  [F.lacing]: t.lacing,
  [F.folding]: t.folding,
  [F.highlight]: t.highlight,
});

/** the drawing's units: lb when imperial */
const imperialNow = (): boolean => imperialUnits(store.session?.doc.info.units);
/** a weight typed in Preferences, kept with its unit; blank when it is blank or isn't one */
const weightKept = (typed: string): string => {
  const kg = parseWeight(typed, imperialNow());
  return kg === null ? "" : weightText(kg, /lb|#/i.test(typed) || (imperialNow() && !/kg/i.test(typed)));
};
/** a weight per length typed in Preferences, kept the same way */
const perLengthKept = (typed: string): string => {
  const kg = parsePerLength(typed, imperialNow());
  return kg === null ? "" : perLengthText(kg, /lb|#/i.test(typed) || (imperialNow() && !/kg/i.test(typed)));
};

/** a member's weight and maximum loads, as its Preferences give them */
interface MemberLoads {
  /** the weight per length, undefined until typed: the default */
  weight?: string;
  /** the maximum loads, blank for not given */
  maxPoint: string;
  maxSpread: string;
}
const PROFILE_KG_PER_M: Readonly<Record<TrussProfile, number>> = { box: 8, triangle: 6, ladder: 4 };
/** a truss's starting weight per length */
const profileWeight = (profile: TrussProfile): string => perLengthText(PROFILE_KG_PER_M[profile], imperialNow());
/** a pipe's starting weight per length: 3 kg/m at 48 mm, in proportion to its diameter */
const pipeWeight = (diameter: number): string => perLengthText(pipeKgPerM(diameter), imperialNow());
const loadFields = (l: MemberLoads, dflt: string, height: number): Record<string, RecordValue> => ({
  [F.height]: height,
  [F.weightPerM]: l.weight ?? dflt,
  [F.maxPoint]: l.maxPoint,
  [F.maxSpread]: l.maxSpread,
});
const loadPrefs = (l: MemberLoads, dflt: string): PrefField[] => [
  { kind: "text", key: "weight", label: "Weight per Length", value: l.weight ?? dflt },
  { kind: "text", key: "maxPoint", label: "Max Point Load", value: l.maxPoint },
  { kind: "text", key: "maxSpread", label: "Max Spread Load", value: l.maxSpread },
];
/** the loads typed; a weight left as `dflt` (or blank) stays the default, by profile or by diameter */
const readLoads = (v: PrefValues, l: MemberLoads, dflt: string): void => {
  const typed = perLengthKept(v.choice("weight"));
  l.weight = typed && typed !== dflt ? typed : undefined;
  l.maxPoint = weightKept(v.choice("maxPoint"));
  l.maxSpread = perLengthKept(v.choice("maxSpread"));
};

/** Two drawings' pieces together, as one: a tower's plan on its plate's. */
const joined = (a: MarkerDrawing, b: MarkerDrawing): MarkerDrawing => ({
  outlines: [...a.outlines, ...b.outlines],
  lines: [...a.lines, ...b.lines],
  circles: [...a.circles, ...b.circles],
  filled: [...a.filled, ...b.filled],
  texts: [...a.texts, ...b.texts],
});

/** the default height a truss, pipe or junction hangs its underside at, mm */
const HANG_MM = 6000;

const sectionFields = (t: TrussSection): PrefField[] => [
  { kind: "choice", key: "profile", label: "Profile", value: t.profile, options: PROFILES },
  { kind: "length", key: "width", label: "Width", value: t.width },
  { kind: "length", key: "chord", label: "Chord Width", value: t.chord },
  { kind: "length", key: "ladderBar", label: "Top Ladder Bar Diameter", value: t.ladderBar, zero: true },
  { kind: "length", key: "lacing", label: "Top Lacing Diameter", value: t.lacing, zero: true },
  { kind: "check", key: "folding", label: "Folding", value: t.folding },
  { kind: "check", key: "highlight", label: "Highlight", value: t.highlight },
];
const sectionFrom = (v: PrefValues): TrussSection => ({
  profile: pick(PROFILES, v.choice("profile"), "box"),
  width: v.num("width"),
  chord: v.num("chord"),
  ladderBar: v.num("ladderBar"),
  lacing: v.num("lacing"),
  folding: v.flag("folding"),
  highlight: v.flag("highlight"),
});

const TRUSS_NOTE =
  "The truss must be wider than three chord widths.";

export class StraightTrussTool extends TwoPointTool {
  readonly id = "trussstraight";
  readonly cursor = "crosshair";
  protected readonly label = "Straight Truss";
  private t: StraightTruss = { profile: "box", width: 290, chord: 51, ladderBar: 20, lacing: 16, folding: false, highlight: true, interval: 3000, ladderSpacing: 500, direction: false };
  private height = HANG_MM;
  private problem = "";
  private l: MemberLoads = { maxPoint: "", maxSpread: "" };

  async preferences(): Promise<void> {
    const t = this.t;
    const v = await toolPrefs(
      "Straight Truss Preferences",
      [
        ...sectionFields(t),
        { kind: "length", key: "interval", label: "Connection Interval", value: t.interval },
        { kind: "length", key: "spacing", label: "Ladder Bar Spacing", value: t.ladderSpacing },
        { kind: "check", key: "direction", label: "Show Direction", value: t.direction },
        { kind: "length", key: "height", label: "Height", value: this.height, zero: true },
        ...loadPrefs(this.l, profileWeight(t.profile)),
      ],
      `It runs from the first point to the second. ${TRUSS_NOTE}`,
    );
    if (!v) return;
    this.t = { ...sectionFrom(v), interval: v.num("interval"), ladderSpacing: v.num("spacing"), direction: v.flag("direction") };
    this.height = v.num("height");
    readLoads(v, this.l, profileWeight(t.profile));
  }

  hint(): string {
    return this.start() ? super.hint() : "Drag the truss, or click its start";
  }

  protected shapes(a: Pt, b: Pt): Part[] | null {
    startStageWasm();
    const plan = straightTruss(this.t, dist(a, b));
    if (typeof plan === "string") {
      this.problem = plan;
      return null;
    }
    return trussParts(plan, a, Math.atan2(b.y - a.y, b.x - a.x));
  }

  protected refusal(): string {
    startStageWasm();
    return this.problem || (straightTrussProblem(this.t, 1) ?? "Drag a longer truss.");
  }

  /** a Rodeo Truss object: its plan and 3D drawn from its record, along the line from the first point to the second */
  protected override add(_pieces: readonly (readonly Part[])[], a: Pt, b: Pt): void {
    const length = dist(a, b);
    placeRigging(this.label, "truss", a, (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI, {
      ...sectionValues(this.t),
      [F.name]: "",
      [F.interval]: this.t.interval,
      [F.ladderSpacing]: this.t.ladderSpacing,
      [F.direction]: this.t.direction,
      ...loadFields(this.l, profileWeight(this.t.profile), this.height),
      [F.path]: encodePath([{ x: 0, y: 0 }, { x: length, y: 0 }]),
    });
  }
}

export class CurvedTrussTool extends PlaceTool {
  readonly id = "trusscurved";
  readonly cursor = "crosshair";
  protected readonly label = "Curved Truss";
  protected readonly clickAngle = UP;
  private t: CurvedTruss = { profile: "box", width: 290, chord: 51, ladderBar: 20, lacing: 16, folding: false, highlight: true, diameter: 6000, totalArc: 180, segmentArc: 45, ladderArc: 7.5 };
  private height = HANG_MM;
  private last: { at: Pt; angle: number } | null = null;
  private l: MemberLoads = { maxPoint: "", maxSpread: "" };

  async preferences(): Promise<void> {
    const t = this.t;
    const v = await toolPrefs(
      "Curved Truss Preferences",
      [
        ...sectionFields(t),
        { kind: "length", key: "diameter", label: "Diameter", value: t.diameter },
        { kind: "number", key: "totalArc", label: "Total Arc", value: t.totalArc, min: 0, max: 360, unit: "°" },
        { kind: "number", key: "segmentArc", label: "Segment Arc", value: t.segmentArc, min: 0, max: 360, unit: "°" },
        { kind: "number", key: "ladderArc", label: "Ladder Spacing Arc", value: t.ladderArc, min: 0, max: 360, unit: "°" },
        { kind: "length", key: "height", label: "Height", value: this.height, zero: true },
        ...loadPrefs(this.l, profileWeight(t.profile)),
      ],
      `${TRUSS_NOTE} The Diameter must be more than twice the width.`,
    );
    if (!v) return;
    this.t = { ...sectionFrom(v), diameter: v.num("diameter"), totalArc: v.num("totalArc"), segmentArc: v.num("segmentArc"), ladderArc: v.num("ladderArc") };
    this.height = v.num("height");
    readLoads(v, this.l, profileWeight(t.profile));
  }

  hint(): string {
    return `${super.hint()} · the arc round the point, its middle toward the drag`;
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    startStageWasm();
    this.last = { at, angle };
    const plan = curvedTruss(this.t);
    return typeof plan === "string" ? null : trussParts(plan, at, angle - UP);
  }

  protected refusal(): string {
    startStageWasm();
    const plan = curvedTruss(this.t);
    return typeof plan === "string" ? plan : "The curved truss can't be drawn.";
  }

  /** a Rodeo Curved Truss object, turned as its plan is; its path is the arc's middle line */
  protected override place(_parts: readonly Part[]): void {
    const last = this.last;
    if (!last) return;
    placeRigging(this.label, "curved", last.at, ((last.angle - UP) * 180) / Math.PI, {
      ...sectionValues(this.t),
      [F.name]: "",
      [F.diameter]: this.t.diameter,
      [F.totalArc]: this.t.totalArc,
      [F.segmentArc]: this.t.segmentArc,
      [F.ladderArc]: this.t.ladderArc,
      ...loadFields(this.l, profileWeight(this.t.profile), this.height),
      [F.path]: encodePath(arcPath(this.t)),
    });
  }
}

export class LightingPipeTool extends PathTool {
  readonly id = "lightingpipe";
  protected readonly label = "Lighting Pipe";
  private p: Pipe = { double: true, diameter: 48, ends: "both", centreline: false, direction: false, ticks: "none", centers: 500, tickSize: 150, offset: 0, origin: "centre" };
  private height = HANG_MM;
  private l: MemberLoads = { maxPoint: "", maxSpread: "" };

  async preferences(): Promise<void> {
    const p = this.p;
    const v = await toolPrefs(
      "Lighting Pipe Preferences",
      [
        { kind: "choice", key: "lineType", label: "Line Type", value: p.double ? "double" : "single", options: LINE_TYPES },
        { kind: "length", key: "diameter", label: "Diameter", value: p.diameter },
        { kind: "choice", key: "ends", label: "End Marker", value: p.ends, options: ENDS },
        { kind: "check", key: "centreline", label: "Show Centerline Guide", value: p.centreline },
        { kind: "check", key: "direction", label: "Show Direction", value: p.direction },
        { kind: "choice", key: "ticks", label: "Display ticks as", value: p.ticks, options: TICKS },
        { kind: "length", key: "centers", label: "Centers", value: p.centers },
        { kind: "choice", key: "origin", label: "Origin", value: p.origin, options: ORIGINS },
        { kind: "length", key: "tickSize", label: "Size", value: p.tickSize },
        { kind: "length", key: "offset", label: "Offset", value: p.offset, zero: true, signed: true },
        { kind: "length", key: "height", label: "Height", value: this.height, zero: true },
        ...loadPrefs(this.l, pipeWeight(this.p.diameter)),
      ],
      "Click the pipe's path. A single line, or a double line the Diameter across (its centre line, with the guide shown, in the drawing's first dashed line type, left out in a drawing without one); an end marker is a bar across an open end four diameters long. Tick marks run every Centers from the middle of the whole pipe, or split either side of it, shifted by the Offset, as lines the Size long or dots the Size across. In 3D the pipe is a tube its Diameter across at the Height above the layer, grouped with its plan. Smooth corners, arc radii, gaps round the ticks, snap points, materials and weights aren't offered.",
    );
    if (!v) return;
    this.height = v.num("height");
    // a weight still the default for the old diameter follows the new one
    readLoads(v, this.l, pipeWeight(this.p.diameter));
    this.p = {
      double: v.choice("lineType") === "double",
      diameter: v.num("diameter"),
      ends: pick(ENDS, v.choice("ends"), "both"),
      centreline: v.flag("centreline"),
      direction: v.flag("direction"),
      ticks: pick(TICKS, v.choice("ticks"), "none"),
      centers: v.num("centers"),
      origin: pick(ORIGINS, v.choice("origin"), "centre"),
      tickSize: v.num("tickSize"),
      offset: v.num("offset"),
    };
  }

  protected startHint(): string {
    return "Click the pipe's start";
  }

  protected parts(points: Pt[], closed: boolean): Part[] | string {
    startStageWasm();
    const plan = lightingPipe(points, closed, this.p);
    if (typeof plan === "string") return plan;
    const dashed = dashedStyle();
    return [...markerParts(plan), ...(dashed === undefined ? [] : plan.hidden.map((pts): Part => ({ shape: { kind: "polyline", points: pts, closed: false }, attrs: { lineStyle: dashed } })))];
  }

  /** a Rodeo Pipe object: its plan and tube drawn from its record along the clicked path, its first point its insertion point */
  protected override finish(points: Pt[], closed: boolean): void {
    const origin = points[0];
    if (origin) {
      placeRigging(this.label, "pipe", origin, 0, {
        [F.name]: "",
        [F.lineType]: this.p.double ? "double" : "single",
        [F.diameter]: this.p.diameter,
        [F.ends]: this.p.ends,
        [F.centreline]: this.p.centreline,
        [F.direction]: this.p.direction,
        [F.ticks]: this.p.ticks,
        [F.centers]: this.p.centers,
        [F.origin]: this.p.origin,
        [F.tickSize]: this.p.tickSize,
        [F.offset]: this.p.offset,
        ...loadFields(this.l, pipeWeight(this.p.diameter), this.height),
        [F.path]: encodePath(points.map((p) => ({ x: p.x - origin.x, y: p.y - origin.y }))),
        [F.closed]: closed,
      });
    }
    this.added(points, closed);
  }
}

type LadderMode = "point" | "rect";

const LADDER_MODES: readonly { readonly id: LadderMode; readonly label: string }[] = [
  { id: "point", label: "Point Insertion" },
  { id: "rect", label: "Rectangle Insertion" },
];

export class PipeLadderTool extends TwoPointTool {
  readonly id = "pipeladder";
  readonly cursor = "crosshair";
  protected readonly label = "Lighting Pipe Ladder";
  private mode: LadderMode = "rect";
  private width = 1000;
  private l: Ladder = { rungs: 4, double: true, rungDiameter: 48, sideDiameter: 48, verticals: "both", guides: "centre" };
  private problem = "";

  modes(): readonly ToolModes[] {
    return [{ label: "Insertion", options: LADDER_MODES.map((m, i) => ({ id: m.id, label: m.label, key: String(i + 1) })), active: this.mode }];
  }

  setMode(id: string): void {
    const mode = LADDER_MODES.find((m) => m.id === id);
    if (mode) this.mode = mode.id;
  }

  async preferences(): Promise<void> {
    const l = this.l;
    const v = await toolPrefs(
      "Lighting Pipe Ladder Preferences",
      [
        { kind: "length", key: "width", label: "Width", value: this.width },
        { kind: "number", key: "rungs", label: "Number of Rungs", value: l.rungs, min: 1, max: MAX_RUNGS, integer: true },
        { kind: "choice", key: "lineType", label: "Line Type", value: l.double ? "double" : "single", options: LINE_TYPES },
        { kind: "length", key: "rungDiameter", label: "Rung Diameter", value: l.rungDiameter },
        { kind: "choice", key: "verticals", label: "Verticals", value: l.verticals, options: VERTICALS },
        { kind: "length", key: "sideDiameter", label: "Side Diameter", value: l.sideDiameter },
        { kind: "choice", key: "guides", label: "Guides", value: l.guides, options: GUIDES },
      ],
      "Rectangle Insertion lays the ladder flat. Point Insertion stands it up.",
    );
    if (!v) return;
    this.width = v.num("width");
    this.l = {
      rungs: v.num("rungs"),
      double: v.choice("lineType") === "double",
      rungDiameter: v.num("rungDiameter"),
      verticals: pick(VERTICALS, v.choice("verticals"), "both"),
      sideDiameter: v.num("sideDiameter"),
      guides: pick(GUIDES, v.choice("guides"), "centre"),
    };
  }

  hint(): string {
    if (this.start()) return super.hint();
    return this.mode === "rect" ? "Drag the ladder's rectangle, or click a corner" : "Drag from the ladder's middle along its face";
  }

  protected shapes(a: Pt, b: Pt): Part[] | null {
    startStageWasm();
    const plan = this.mode === "rect" ? flatLadder(a, b, this.l) : standingLadder(this.width, this.l);
    if (typeof plan === "string") {
      this.problem = plan;
      return null;
    }
    return this.mode === "rect" ? markerParts(plan) : markerParts(placedDrawing({ ...plan }, a, dist(a, b) > 0 ? Math.atan2(b.y - a.y, b.x - a.x) : 0));
  }

  protected refusal(): string {
    return this.problem || "Drag a larger ladder.";
  }
}

export class RiggingPointTool extends PlaceTool {
  readonly id = "rigpoint";
  readonly cursor = "crosshair";
  protected readonly label = "House Rigging Point";
  private size = 300;
  private name = "";
  private pointId = "";
  private showLabel = true;
  private capacity = "";
  private hoistWeight = "";
  private last: { at: Pt; angle: number } | null = null;

  async preferences(): Promise<void> {
    const v = await toolPrefs(
      "House Rigging Point Preferences",
      [
        { kind: "length", key: "size", label: "Size", value: this.size },
        { kind: "text", key: "name", label: "Name", value: this.name },
        { kind: "text", key: "id", label: "ID", value: this.pointId },
        { kind: "check", key: "label", label: "Show label", value: this.showLabel },
        { kind: "text", key: "capacity", label: "Capacity", value: this.capacity },
        { kind: "text", key: "hoistWeight", label: "Hoist Weight", value: this.hoistWeight },
      ],
      "Drag to turn it.",
    );
    if (!v) return;
    this.size = v.num("size");
    this.name = v.choice("name");
    this.pointId = v.choice("id");
    this.showLabel = v.flag("label");
    this.capacity = weightKept(v.choice("capacity"));
    this.hoistWeight = weightKept(v.choice("hoistWeight"));
  }

  hint(): string {
    return `${super.hint()} · centred on the point`;
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    startStageWasm();
    this.last = { at, angle };
    const plan = riggingPoint(this.size, this.showLabel ? [this.name, this.pointId] : []);
    return typeof plan === "string" ? null : markerParts(placedDrawing(plan, at, angle));
  }

  protected refusal(): string {
    return "Set a Size over 0.";
  }

  /** a Rodeo Rigging Point object, turned as its plan is */
  protected override place(_parts: readonly Part[]): void {
    const last = this.last;
    if (!last) return;
    placeRigging(this.label, "point", last.at, (last.angle * 180) / Math.PI, {
      [F.name]: this.name,
      [F.hoistId]: this.pointId,
      [F.size]: this.size,
      [F.showLabel]: this.showLabel,
      [F.capacity]: this.capacity,
      [F.hoistWeight]: this.hoistWeight,
    });
  }
}

/** a hoist's schematic across at a Hoist Symbol Scale of 1, mm */
const HOIST_SIZE = 500;

export class HoistTool extends PlaceTool {
  readonly id = "hoist";
  readonly cursor = "crosshair";
  protected readonly label = "Hoist";
  private scaleFactor = 1;
  private position: HoistPosition = "up";
  private hoistId = "H1";
  private showLabel = true;
  private measure = false;
  /** the Name of the hoist origin the measurement label measures from; blank for the drawing's origin */
  private origin = "";
  /** where that origin was found when last looked for */
  private originAt: Pt = { x: 0, y: 0 };
  private capacity = "";
  private hoistWeight = "";
  private last: { at: Pt; angle: number; x: number; y: number } | null = null;
  /** the ID the next hoist takes: its Hoist ID, or the next number free */
  private nextId = "";

  async preferences(): Promise<void> {
    const v = await toolPrefs(
      "Hoist Preferences",
      [
        { kind: "text", key: "id", label: "Hoist ID", value: this.hoistId },
        { kind: "choice", key: "position", label: "Hoist Position", value: this.position, options: POSITIONS },
        { kind: "number", key: "scale", label: "Hoist Symbol Scale", value: this.scaleFactor, min: 0.1, max: 20 },
        { kind: "check", key: "label", label: "Show label", value: this.showLabel },
        { kind: "check", key: "measure", label: "Show Measurement Label", value: this.measure },
        { kind: "text", key: "origin", label: "Origin", value: this.origin },
        { kind: "text", key: "capacity", label: "Capacity", value: this.capacity },
        { kind: "text", key: "hoistWeight", label: "Hoist Weight", value: this.hoistWeight },
      ],
      `Drag to turn it.`,
    );
    if (!v) return;
    this.capacity = weightKept(v.choice("capacity"));
    this.hoistWeight = weightKept(v.choice("hoistWeight"));
    this.hoistId = v.choice("id");
    this.position = pick(POSITIONS, v.choice("position"), "up");
    this.scaleFactor = v.num("scale");
    this.showLabel = v.flag("label");
    this.measure = v.flag("measure");
    this.origin = v.choice("origin").trim();
    this.findOrigin();
  }

  hint(): string {
    return `${super.hint()} · centred on the point`;
  }

  down(p: PointerInfo): void {
    if (this.measure && this.origin && !this.findOrigin()) toast(`No hoist origin is named "${this.origin}": measured from the drawing's origin.`, "info");
    super.down(p);
  }

  /** Looks up the named hoist origin; false when there's none (the drawing's origin stands in). */
  private findOrigin(): boolean {
    const at = this.origin ? hoistOriginAt(this.origin) : null;
    this.originAt = at ?? { x: 0, y: 0 };
    return at !== null;
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    startStageWasm();
    const units = store.session?.doc.info.units;
    const x = at.x - this.originAt.x;
    const y = at.y - this.originAt.y;
    const measure = this.measure ? [`X: ${formatLength(x, units)}`, `Y: ${formatLength(y, units)}`] : [];
    this.last = { at, angle, x, y };
    this.nextId = freeHoistId(this.hoistId);
    const plan = hoist(HOIST_SIZE * this.scaleFactor, this.position, this.showLabel ? this.nextId : "", measure);
    return typeof plan === "string" ? null : markerParts(placedDrawing(plan, at, angle));
  }

  protected refusal(): string {
    return "Set a Hoist Symbol Scale over 0.";
  }

  /** a Rodeo Hoist object, turned as its plan is, its measurement from the origin kept with it */
  protected override place(_parts: readonly Part[]): void {
    const last = this.last;
    if (!last) return;
    placeRigging(this.label, "hoist", last.at, (last.angle * 180) / Math.PI, {
      [F.name]: "",
      [F.hoistId]: this.nextId,
      [F.position]: this.position,
      [F.scale]: this.scaleFactor,
      [F.showLabel]: this.showLabel,
      [F.measure]: this.measure,
      [F.measureX]: last.x,
      [F.measureY]: last.y,
      [F.capacity]: this.capacity,
      [F.hoistWeight]: this.hoistWeight,
    });
  }
}

/** `id`, or when a hoist in the drawing has it, the next number free after it: H1, then H2. */
function freeHoistId(id: string): string {
  const taken = new Set(rigging().hoists.map((x) => x.hoistId));
  const m = /^(.*?)(\d+)$/.exec(id);
  if (!m || !taken.has(id)) return id;
  for (let n = Number(m[2]) + 1; ; n++) {
    const next = `${m[1]}${String(n).padStart(m[2]!.length, "0")}`;
    if (!taken.has(next)) return next;
  }
}

/** Where the hoist origin named `name` stands: the middle of the circle in the group of that name. */
function hoistOriginAt(name: string): Pt | null {
  const doc = store.session?.doc;
  if (!doc) return null;
  for (const layer of doc.layers()) {
    const objects = doc.objects(layer.id);
    const group = objects.find((o) => o.kind === "group" && o.name === name);
    if (!group) continue;
    for (const o of objects) {
      const c = o.parentId === group.id ? o.shape : null;
      if (c?.kind === "arc" && c.center && Math.abs(c.sweepAngle ?? 0) >= 360) return c.center;
    }
  }
  return null;
}

/** Whether a layer or an object already has `name`, as Vectorworks keeps names to one each. */
function nameTaken(name: string): boolean {
  const doc = store.session?.doc;
  if (!doc) return false;
  return doc.layers().some((l) => l.name === name || doc.objects(l.id).some((o) => o.name === name));
}

export class HoistOriginTool extends PlaceTool {
  readonly id = "hoistorigin";
  readonly cursor = "crosshair";
  protected readonly label = "Hoist Origin";
  private size = 500;
  private name = "Origin 1";
  private showLabel = true;
  private labelX = 0;
  private labelY = -400;

  async preferences(): Promise<void> {
    const v = await toolPrefs(
      "Hoist Origin Preferences",
      [
        { kind: "text", key: "name", label: "Name", value: this.name },
        { kind: "length", key: "size", label: "Size", value: this.size },
        { kind: "check", key: "label", label: "Show label in drawing", value: this.showLabel },
        { kind: "length", key: "labelX", label: "Label Offset X", value: this.labelX, zero: true, signed: true },
        { kind: "length", key: "labelY", label: "Label Offset Y", value: this.labelY, zero: true, signed: true },
      ],
      "Drag to turn it.",
    );
    if (!v) return;
    this.name = v.choice("name").trim();
    this.size = v.num("size");
    this.showLabel = v.flag("label");
    this.labelX = v.num("labelX");
    this.labelY = v.num("labelY");
  }

  hint(): string {
    return `${super.hint()} · centred on the point`;
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    startStageWasm();
    const plan = hoistOrigin(this.size, this.showLabel ? this.name : "", { x: this.labelX, y: this.labelY });
    return typeof plan === "string" ? null : markerParts(placedDrawing(plan, at, angle));
  }

  protected placeProblem(): string | null {
    if (!this.name) return "Give the hoist origin a Name: hoists find it by its name.";
    return nameTaken(this.name) ? `"${this.name}" is already taken. Use another Name.` : null;
  }

  protected objectName(): string {
    return this.name;
  }

  protected afterPlacing(): void {
    this.name = countOn(this.name, 1);
  }

  protected refusal(): string {
    return "Set a Size over 0.";
  }
}

/**
 * A tool placed by a set number of clicks, each previewed to the pointer, the last placing it;
 * Escape cancels.
 */
abstract class ClicksTool extends BaseTool {
  readonly cursor = "crosshair";
  protected abstract readonly label: string;
  protected points: Pt[] = [];
  private pointer: Pt | null = null;

  /** how many clicks place it */
  protected abstract clicks(): number;
  /** What the clicks so far (the pointer last, while previewing) draw, or why they can't. */
  protected abstract parts(points: Pt[], final: boolean): Part[] | string;

  snapFrom(): Pt | null {
    return this.points.at(-1) ?? null;
  }

  down(p: PointerInfo): void {
    this.points.push(p.pos);
    if (this.points.length < this.clicks()) return;
    const parts = this.parts(this.points, true);
    this.points = [];
    if (typeof parts === "string") toast(parts, "info");
    else addPieces(this.label, [parts]);
  }

  move(p: PointerInfo): void {
    this.pointer = p.pos;
  }

  cancel(): void {
    this.points = [];
  }

  key(e: KeyboardEvent): boolean {
    const mode = modeForKey(e, this.modes?.());
    if (mode) {
      this.setMode?.(mode);
      this.points = [];
      return true;
    }
    if (e.key !== "Escape" || this.points.length === 0) return false;
    this.points = [];
    return true;
  }

  overlay(g: Painter): void {
    if (!this.pointer || this.points.length === 0) return;
    const parts = this.parts([...this.points, this.pointer], false);
    if (typeof parts !== "string") preview(g, parts);
  }

  modes?(): readonly ToolModes[];
  setMode?(id: string): void;
}

const BRIDLE_TYPES: readonly { readonly id: BridleType; readonly label: string }[] = [
  { id: "two", label: "Two Leg Bridle" },
  { id: "three", label: "Three Leg Bridle" },
  { id: "reversed", label: "Reversed Two Leg Bridle" },
];
/** the default colours of a bridle's leg ends (legs 1, 2 and 3) and its connection */
const LEG_COLOURS = [
  { r: 1, g: 0, b: 1 },
  { r: 0, g: 0.8, b: 0 },
  { r: 1, g: 0, b: 0 },
] as const;
const CONNECTION_COLOUR = { r: 0, g: 0.4, b: 1 } as const;
/** a leg end's dot and the connection's square across, and the leg labels' height, on paper, mm */
const DOT_MM = 1.5;
const SQUARE_MM = 2;
const LEG_TEXT_MM = 2;
/** Vectorworks' centre justification and vertical centre */
const H_CENTRE = 2;
const V_CENTRE = 3;

export class BridleTool extends ClicksTool {
  readonly id = "bridle";
  protected readonly label = "Bridle";
  private type: BridleType = "two";
  private h: BridleHeights = { rigging: 12000, apex: 10000, trim: 7000 };
  private labels = true;
  private colours = true;

  modes(): readonly ToolModes[] {
    return [{ label: "Bridle", options: BRIDLE_TYPES.map((m, i) => ({ id: m.id, label: m.label, key: String(i + 1) })), active: this.type }];
  }

  setMode(id: string): void {
    const type = BRIDLE_TYPES.find((m) => m.id === id);
    if (type) this.type = type.id;
  }

  async preferences(): Promise<void> {
    const v = await toolPrefs(
      "Bridle Preferences",
      [
        { kind: "length", key: "rigging", label: "Rigging Point Height", value: this.h.rigging, zero: true, signed: true },
        { kind: "length", key: "apex", label: "Apex Height", value: this.h.apex, zero: true, signed: true },
        { kind: "length", key: "trim", label: "Trim Height", value: this.h.trim, zero: true, signed: true },
        { kind: "check", key: "labels", label: "Show Leg Labels", value: this.labels },
        { kind: "check", key: "colours", label: "Use default coloring", value: this.colours },
      ],
      `A bridle's first click is its connection on the truss, under its apex, the next ones each leg's rigging point; a reversed two leg bridle's first two clicks are its legs' points on the truss, the last its rigging point over its apex. Each leg is drawn from the apex to its point, a dot at its end (magenta, green and red with default coloring), a square at the connection; its label gives its length and angle from vertical, from how far it reaches and the heights: the rigging points at the Rigging Point Height, the apex at the Apex Height and the truss at the Trim Height, the down leg's length beside the connection. Bridle parts, baskets, hoists for down legs, forces, weights, reports and 3D aren't kept.`,
    );
    if (!v) return;
    this.h = { rigging: v.num("rigging"), apex: v.num("apex"), trim: v.num("trim") };
    this.labels = v.flag("labels");
    this.colours = v.flag("colours");
  }

  hint(): string {
    const n = this.points.length;
    if (this.type === "reversed") return n === 0 ? "Click leg 1's point on the truss · 1–3 type" : n === 1 ? "Click leg 2's point on the truss" : "Click the rigging point the bridle hangs from";
    return n === 0 ? "Click the bridle's connection point on the truss · 1–3 type" : `Click leg ${n}'s rigging point`;
  }

  protected clicks(): number {
    return BRIDLE_LEGS[this.type] + 1;
  }

  protected parts(points: Pt[], final: boolean): Part[] | string {
    startStageWasm();
    const scale = layerScale(this.env);
    if (scale === null) return "Make a design layer active to place a bridle.";
    const reversed = this.type === "reversed";
    const done = points.length === this.clicks();
    // while the legs are still being clicked, a reversed bridle previews its line along the truss
    if (reversed && !done) return [{ kind: "polyline", points, closed: false }];
    const apex = reversed ? points[points.length - 1] : points[0];
    const legs = reversed ? points.slice(0, -1) : points.slice(1);
    const lines = legs.map((to): Part => ({ kind: "line", a: apex, b: to }));
    if (!final && !done) return lines;
    const plan = bridle(this.type, apex, legs, this.h);
    if (typeof plan === "string") return final ? plan : lines;
    const match = colorMatcher();
    const ink = store.drawAttrs.penFore ?? 0;
    const fill = (colour: number) => ({ fillPattern: 1, fillFore: colour, fillBack: colour, penFore: colour, fillOpacity: 100 });
    const r = (DOT_MM / 2) * scale;
    const half = (SQUARE_MM / 2) * scale;
    const dots = plan.legs.map((leg, i): Part => ({ shape: { kind: "arc", center: leg.to, radius: r, startAngle: 0, sweepAngle: 360 }, attrs: fill(this.colours ? match(LEG_COLOURS[i]) : ink) }));
    const square: Part = {
      shape: { kind: "polygon", points: [{ x: apex.x - half, y: apex.y - half }, { x: apex.x + half, y: apex.y - half }, { x: apex.x + half, y: apex.y + half }, { x: apex.x - half, y: apex.y + half }], closed: true },
      attrs: fill(this.colours ? match(CONNECTION_COLOUR) : ink),
    };
    const units = store.session?.doc.info.units;
    const height = LEG_TEXT_MM * scale;
    const text = (x: number, y: number, value: string): Part => ({ kind: "text", at: { x, y }, text: value, height, hAlign: H_CENTRE, vAlign: V_CENTRE });
    const labels = this.labels
      ? [
          ...plan.legs.map((leg, i) => {
            const mid = { x: (apex.x + leg.to.x) / 2, y: (apex.y + leg.to.y) / 2 };
            const len = dist(apex, leg.to);
            // beside the leg's middle, a label's height off it on its left
            const off = { x: (-(leg.to.y - apex.y) / len) * height, y: ((leg.to.x - apex.x) / len) * height };
            return text(mid.x + off.x, mid.y + off.y, `Leg ${i + 1}: ${formatLength(leg.length, units)} · ${leg.angle.toFixed(1)}°`);
          }),
          text(apex.x, apex.y - half - height, `${reversed ? "Top leg" : "Down leg"}: ${formatLength(plan.single, units)}`),
        ]
      : [];
    return [...lines, ...dots, square, ...labels];
  }
}

const MOTHER_HOIST_SIZE = 500;

export class MotherGridTool extends ClicksTool {
  readonly id = "mothergrid";
  protected readonly label = "Mother Grid";
  private t: StraightTruss = { profile: "box", width: 290, chord: 51, ladderBar: 20, lacing: 16, folding: false, highlight: true, interval: 3000, ladderSpacing: 500, direction: false };

  async preferences(): Promise<void> {
    const t = this.t;
    const v = await toolPrefs(
      "Mother Grid Preferences",
      [...sectionFields(t), { kind: "length", key: "interval", label: "Connection Interval", value: t.interval }, { kind: "length", key: "spacing", label: "Ladder Bar Spacing", value: t.ladderSpacing }],
      `Click the start and end, then the connection point.`,
    );
    if (!v) return;
    this.t = { ...sectionFrom(v), interval: v.num("interval"), ladderSpacing: v.num("spacing"), direction: false };
  }

  hint(): string {
    const n = this.points.length;
    return n === 0 ? "Click the mother grid's start, its first hoist" : n === 1 ? "Click its end, the second hoist" : "Click the connection point, where the third hoist hangs";
  }

  protected clicks(): number {
    return 3;
  }

  protected parts(points: Pt[], final: boolean): Part[] | string {
    startStageWasm();
    const [a, b, c] = points;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const plan = straightTruss(this.t, dist(a, b));
    if (typeof plan === "string") return plan;
    const motor = (at: Pt): Part[] => {
      const h = hoist(MOTHER_HOIST_SIZE, "up", "", []);
      return typeof h === "string" ? [] : markerParts(placedDrawing(h, at, angle));
    };
    const parts = [...trussParts(plan, a, angle), ...motor(a), ...motor(b)];
    if (!c) return parts;
    const t = alongLine(a, b, c);
    if (!(t > 0 && t < 1)) return final ? "Click the connection point between the mother grid's ends." : parts;
    return [...parts, ...motor({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })];
  }
}

type LoadKind = "point" | "distributed";
type LabelTurn = "level" | "across" | "angled";
type Spread = "distributed" | "total";

const LOAD_KINDS: Options<LoadKind> = [
  { value: "point", label: "Point Load" },
  { value: "distributed", label: "Distributed Load" },
];
const LABEL_TURNS: Options<LabelTurn> = [
  { value: "level", label: "Non-Rotated" },
  { value: "across", label: "Perpendicular" },
  { value: "angled", label: "Angled" },
];
const SPREADS: Options<Spread> = [
  { value: "distributed", label: "Distributed Weight" },
  { value: "total", label: "Total Weight" },
];

/** a point load's circle across on paper, mm */
const LOAD_MM = 5;
/** mm in a point of text size */
const POINT_MM = 25.4 / 72;
/** a distributed load's line weight, mils */
const LOAD_WEIGHT = 70;
const LOAD_GREEN = { r: 0.2, g: 0.8, b: 0.2 };
const LOAD_YELLOW = { r: 1, g: 0.8, b: 0 };

/** A point load's label turn in degrees, for rigging running `rig` radians: level, across it or 45° to it, read left to right. */
function labelTurn(turn: LabelTurn, rig: number): number {
  if (turn === "level") return 0;
  const a = ((((rig * 180) / Math.PI + (turn === "across" ? 90 : 45)) % 360) + 360) % 360;
  return a > 90 && a <= 270 ? a - 180 : a > 270 ? a - 360 : a;
}

/**
 * Braceworks' Rigging Load. Point Load mode hangs a load where it's clicked: its generic circle
 * (green) with its legend over it and its label beside it, a press dragged along the rigging
 * turning the label across it (Perpendicular) or 45° to it (Angled). Distributed Load mode lays a
 * load along a clicked path, a heavy yellow line labelled with its weights and length.
 */
export class RiggingLoadTool extends PathTool {
  readonly id = "riggingload";
  protected readonly label = "Rigging Load";
  private kind: LoadKind = "point";
  private turn: LabelTurn = "level";
  private spread: Spread = "distributed";
  private loadName = "Load";
  private loadId = "";
  private category = "Light";
  private pointWeight = "50";
  private spreadWeight = "20";
  private legend = "";
  private showName = true;
  private showCategory = true;
  private showLabel = true;
  private textSize = 10;
  private press: { at: Pt; screen: Pt } | null = null;
  private pointer: PointerInfo | null = null;

  modes(): readonly ToolModes[] {
    const kinds = { label: "Load", options: LOAD_KINDS.map((k, i) => ({ id: k.value, label: k.label, key: String(i + 1) })), active: this.kind };
    return this.kind === "point"
      ? [kinds, { label: "Label", options: LABEL_TURNS.map((t, i) => ({ id: t.value, label: t.label, key: String(i + 3) })), active: this.turn }]
      : [kinds, { label: "Weight", options: SPREADS.map((s, i) => ({ id: s.value, label: s.label, key: String(i + 3) })), active: this.spread }];
  }

  setMode(id: string): void {
    const kind = pick(LOAD_KINDS, id, this.kind);
    if (kind !== this.kind) this.cancel();
    this.kind = kind;
    this.turn = pick(LABEL_TURNS, id, this.turn);
    this.spread = pick(SPREADS, id, this.spread);
  }

  async preferences(): Promise<void> {
    startStageWasm();
    const v = await toolPrefs(
      "Rigging Load Preferences",
      [
        { kind: "text", key: "name", label: "Load Name", value: this.loadName },
        { kind: "text", key: "id", label: "Load ID", value: this.loadId },
        { kind: "text", key: "category", label: "Load Category", value: this.category },
        { kind: "text", key: "point", label: "Point Load Weight", value: this.pointWeight },
        { kind: "text", key: "spread", label: "Distributed Load Weight", value: this.spreadWeight },
        { kind: "text", key: "legend", label: "Legend Entry", value: this.legend },
        { kind: "check", key: "showName", label: "Show Name", value: this.showName },
        { kind: "check", key: "showCategory", label: "Show Load Category", value: this.showCategory },
        { kind: "check", key: "showLabel", label: "Show Label", value: this.showLabel },
        { kind: "number", key: "text", label: "Text Size", value: this.textSize, min: 1, max: 200, unit: "pt" },
      ],
      `Weights are in pounds in an imperial drawing, kilograms otherwise, unless lb or kg follows them. Point Load mode: click where the load hangs, or press there and drag along the rigging to turn the label across it (Perpendicular) or 45° to it (Angled). It's drawn as a green circle ${LOAD_MM} mm across on paper, the Legend Entry over it, its label beside it: the name, weight and #ID, its category under them. Distributed Load mode: click the load's path along the rigging; a double-click or Enter ends it. Its weight is per foot or metre (500/10 spreads 500 over 10 of the drawing's units), or its whole weight in Total Weight mode. It's drawn as a heavy yellow line, labelled with its name, category, total weight, weight per length and length. Load sets, attaching to rigging objects, symbols, classes and Braceworks calculations aren't offered.`,
    );
    if (!v) return;
    this.loadName = v.choice("name");
    this.loadId = v.choice("id");
    this.category = v.choice("category");
    this.legend = v.choice("legend");
    this.showName = v.flag("showName");
    this.showCategory = v.flag("showCategory");
    this.showLabel = v.flag("showLabel");
    this.textSize = v.num("text");
    const imperial = imperialUnits(store.session?.doc.info.units);
    const point = v.choice("point");
    const spread = v.choice("spread");
    if (parseWeight(point, imperial) === null) toast("Point Load Weight: give a number, lb or kg. It's kept as it was.", "info");
    else this.pointWeight = point;
    if (typeof distributedWeights(spread, false, 1, store.session?.doc.info.units) === "string")
      toast("Distributed Load Weight: give a weight, or weight / length (500/10). It's kept as it was.", "info");
    else this.spreadWeight = spread;
  }

  hint(): string {
    if (this.kind === "distributed") return super.hint();
    return this.press ? `Release to place · drag along the rigging to turn · Shift ${ANGLE_STEP_DEG}°` : "Click where the load hangs, or drag along the rigging · 1–2 load, 3–5 label";
  }

  protected startHint(): string {
    return "Click the load's start along the rigging · 1–2 load, 3–4 weight";
  }

  snapFrom(): Pt | null {
    return this.kind === "point" ? (this.press?.at ?? null) : super.snapFrom();
  }

  down(p: PointerInfo): void {
    this.pointer = p;
    if (this.kind === "point") this.press = { at: p.pos, screen: p.screen };
    else super.down(p);
  }

  move(p: PointerInfo): void {
    this.pointer = p;
    super.move(p);
  }

  up(p: PointerInfo): void {
    const press = this.press;
    this.press = null;
    if (this.kind !== "point" || !press) return;
    const rig = this.rigAngle(press, p);
    const parts = this.pointParts(press.at, rig);
    if (typeof parts === "string") toast(parts, "info");
    else placeRigging(this.label, "load", press.at, (rig * 180) / Math.PI, this.loadValues("point", this.pointWeight, []));
  }

  /** a Rodeo Rigging Load object's record: its name, IDs, category, weight and how it is drawn */
  private loadValues(kind: "point" | "distributed", weight: string, path: readonly Pt[], closed = false): Record<string, RecordValue> {
    return {
      [F.name]: this.loadName,
      [F.loadId]: this.loadId,
      [F.category]: this.category,
      [F.loadKind]: kind,
      [F.turn]: this.turn,
      [F.weightMode]: this.spread === "total" ? "total" : "distributed",
      [F.loadWeight]: kind === "point" ? weightKept(weight) : weight,
      [F.legend]: this.legend,
      [F.showName]: this.showName,
      [F.showCategory]: this.showCategory,
      [F.showLabel]: this.showLabel,
      [F.textSize]: this.textSize,
      [F.path]: encodePath(path),
      [F.closed]: closed,
    };
  }

  /** a distributed load: a Rodeo Rigging Load along the clicked path, its first point its insertion point */
  protected override finish(points: Pt[], closed: boolean): void {
    const origin = points[0];
    if (origin) placeRigging(this.label, "load", origin, 0, this.loadValues("distributed", this.spreadWeight, points.map((p) => ({ x: p.x - origin.x, y: p.y - origin.y })), closed));
    this.added(points, closed);
  }

  cancel(): void {
    this.press = null;
    super.cancel();
  }

  key(e: KeyboardEvent): boolean {
    const mode = modeForKey(e, this.modes());
    if (mode) {
      this.setMode(mode);
      return true;
    }
    if (this.kind === "distributed") return super.key(e);
    if (e.key !== "Escape" || !this.press) return false;
    this.press = null;
    return true;
  }

  overlay(g: Painter): void {
    if (this.kind === "distributed") {
      super.overlay(g);
      return;
    }
    const p = this.pointer;
    if (!p) return;
    const parts = this.press ? this.pointParts(this.press.at, this.rigAngle(this.press, p)) : this.pointParts(p.pos, 0);
    if (typeof parts !== "string") preview(g, parts);
  }

  /** The way the rigging runs from a press dragged to `p`: left to right for a click, else toward the pointer (Shift: 15° steps). */
  private rigAngle(press: { at: Pt; screen: Pt }, p: PointerInfo): number {
    if (dist(p.screen, press.screen) <= CLICK_PX) return 0;
    const to = p.shift ? snapAngle(press.at, p.pos, ANGLE_STEP_DEG) : p.pos;
    return Math.atan2(to.y - press.at.y, to.x - press.at.x);
  }

  private textHeight(scale: number): number {
    return this.textSize * POINT_MM * scale;
  }

  /** A point load hung at `at` on rigging running `rig` radians, or why it can't be. */
  private pointParts(at: Pt, rig: number): Part[] | string {
    startStageWasm();
    const scale = layerScale(this.env);
    if (scale === null) return "Make a design layer active to place a load.";
    const imperial = imperialUnits(store.session?.doc.info.units);
    const kg = parseWeight(this.pointWeight, imperial);
    if (kg === null) return "Set the Point Load Weight in Preferences.";
    const first = [this.showName ? this.loadName.trim() : "", formatWeight(kg, imperial), this.loadId.trim() ? `#${this.loadId.trim()}` : ""].filter(Boolean).join(" ");
    const label = this.showLabel ? [first, this.showCategory ? this.category : ""] : [];
    const plan = placedDrawing(pointLoad(LOAD_MM * scale, this.legend, label, this.textHeight(scale), labelTurn(this.turn, rig)), at, 0);
    const green = colorMatcher()(LOAD_GREEN);
    const fill = { fillPattern: 1, fillFore: green, fillBack: green, fillOpacity: 100 };
    return [
      ...plan.circles.map((c): Part => ({ shape: { kind: "arc", center: c.center, radius: c.radius, startAngle: 0, sweepAngle: 360 }, attrs: fill })),
      ...markerParts({ ...plan, circles: [] }),
    ];
  }

  protected parts(points: Pt[], closed: boolean): Part[] | string {
    startStageWasm();
    const scale = layerScale(this.env);
    if (scale === null) return "Make a design layer active to place a load.";
    const units = store.session?.doc.info.units;
    const imperial = imperialUnits(units);
    const path = closed ? [...points, points[0]] : points;
    const length = pathLength(path);
    const w = distributedWeights(this.spreadWeight, this.spread === "total", length, units);
    if (typeof w === "string") return w;
    const label = this.showLabel
      ? [this.showName ? this.loadName : "", this.showCategory ? this.category : "", formatWeight(w.total, imperial), formatPerLength(w.perMm, imperial), formatLength(length, units)]
      : [];
    const plan = distributedLoad(path, label, this.textHeight(scale));
    if (typeof plan === "string") return plan;
    const line: Part = { shape: { kind: "polyline", points, closed }, attrs: { lineWeight: LOAD_WEIGHT, penFore: colorMatcher()(LOAD_YELLOW) } };
    return [line, ...markerParts({ ...plan, lines: [] })];
  }
}

const JUNCTIONS: Options<JunctionKind> = [
  { value: "corner", label: "2-Way Corner" },
  { value: "tee", label: "3-Way Tee" },
  { value: "cross", label: "4-Way Cross" },
  { value: "cube", label: "6-Way Cube" },
];

/** a junction, plate or tower's 3D and plan placed at a click, turned by the drag */
export class TrussJunctionTool extends PlaceTool {
  readonly id = "trussjunction";
  readonly cursor = "crosshair";
  protected readonly label = "Truss Junction";
  private kind: JunctionKind = "corner";
  private width = 290;
  private chord = 51;
  private height = HANG_MM;
  private last: { at: Pt; angle: number } | null = null;

  async preferences(): Promise<void> {
    const v = await toolPrefs(
      "Truss Junction Preferences",
      [
        { kind: "choice", key: "kind", label: "Junction", value: this.kind, options: JUNCTIONS },
        { kind: "length", key: "width", label: "Width", value: this.width },
        { kind: "length", key: "chord", label: "Chord Width", value: this.chord },
        { kind: "length", key: "height", label: "Height", value: this.height, zero: true },
      ],
    );
    if (!v) return;
    this.kind = pick(JUNCTIONS, v.choice("kind"), "corner");
    this.width = v.num("width");
    this.chord = v.num("chord");
    this.height = v.num("height");
  }

  hint(): string {
    return `${super.hint()} · centred on the point`;
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    startStageWasm();
    this.last = { at, angle };
    const plan = junction(this.kind, this.width, this.chord);
    return typeof plan === "string" ? null : markerParts(placedDrawing(plan, at, angle));
  }

  protected refusal(): string {
    startStageWasm();
    const plan = junction(this.kind, this.width, this.chord);
    return typeof plan === "string" ? plan : "The junction can't be drawn.";
  }

  protected override place(parts: readonly Part[]): void {
    const last = this.last;
    if (!last) return;
    const solid = junctionSolid(this.kind, this.width, this.chord, this.height);
    if (typeof solid === "string") {
      toast(solid, "info");
      return;
    }
    addHybrid(this.label, parts, placedSolid(solid, last.at, last.angle));
  }
}

/** a base plate on the layer, its size and thickness from its Preferences */
export class BasePlateTool extends PlaceTool {
  readonly id = "baseplate";
  readonly cursor = "crosshair";
  protected readonly label = "Base Plate";
  private size = 500;
  private thickness = 20;
  private last: { at: Pt; angle: number } | null = null;

  async preferences(): Promise<void> {
    const v = await toolPrefs(
      "Base Plate Preferences",
      [
        { kind: "length", key: "size", label: "Size", value: this.size },
        { kind: "length", key: "thickness", label: "Thickness", value: this.thickness },
      ],
    );
    if (!v) return;
    this.size = v.num("size");
    this.thickness = v.num("thickness");
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    startStageWasm();
    this.last = { at, angle };
    const plan = basePlate(this.size);
    return typeof plan === "string" ? null : markerParts(placedDrawing(plan, at, angle));
  }

  protected refusal(): string {
    return "Set the plate's Size over 0.";
  }

  protected override place(parts: readonly Part[]): void {
    const last = this.last;
    if (!last) return;
    const solid = plateSolid(this.size, this.thickness);
    if (typeof solid === "string") {
      toast(solid, "info");
      return;
    }
    addHybrid(this.label, parts, placedSolid(solid, last.at, last.angle));
  }
}

/** a tower of truss standing on a base plate: its section from its Preferences, up to its Height */
export class TrussTowerTool extends PlaceTool {
  readonly id = "trusstower";
  readonly cursor = "crosshair";
  protected readonly label = "Truss Tower";
  private t: TrussSection = { profile: "box", width: 290, chord: 51, ladderBar: 20, lacing: 16, folding: false, highlight: false };
  private height = 3000;
  private spacing = 500;
  private plateSize = 500;
  private thickness = 20;
  private last: { at: Pt; angle: number } | null = null;

  async preferences(): Promise<void> {
    const t = this.t;
    const v = await toolPrefs(
      "Truss Tower Preferences",
      [
        { kind: "length", key: "width", label: "Width", value: t.width },
        { kind: "length", key: "chord", label: "Chord Width", value: t.chord },
        { kind: "length", key: "ladderBar", label: "Ladder Bar Diameter", value: t.ladderBar, zero: true },
        { kind: "length", key: "lacing", label: "Lacing Diameter", value: t.lacing, zero: true },
        { kind: "length", key: "spacing", label: "Ladder Bar Spacing", value: this.spacing },
        { kind: "length", key: "height", label: "Height", value: this.height },
        { kind: "length", key: "plate", label: "Base Plate Size", value: this.plateSize },
        { kind: "length", key: "thickness", label: "Base Plate Thickness", value: this.thickness },
      ],
    );
    if (!v) return;
    this.t = { profile: "box", width: v.num("width"), chord: v.num("chord"), ladderBar: v.num("ladderBar"), lacing: v.num("lacing"), folding: false, highlight: false };
    this.spacing = v.num("spacing");
    this.height = v.num("height");
    this.plateSize = v.num("plate");
    this.thickness = v.num("thickness");
  }

  protected shapes(at: Pt, angle: number): Part[] | null {
    startStageWasm();
    this.last = { at, angle };
    const plate = basePlate(this.plateSize);
    const frame = tower(this.t);
    if (typeof plate === "string" || typeof frame === "string") return null;
    return markerParts(placedDrawing(joined(plate, frame), at, angle));
  }

  protected refusal(): string {
    startStageWasm();
    const frame = tower(this.t);
    return typeof frame === "string" ? frame : "Set the plate's Size over 0.";
  }

  protected override place(parts: readonly Part[]): void {
    const last = this.last;
    if (!last) return;
    const plate = plateSolid(this.plateSize, this.thickness);
    const stand = towerSolid(this.t, this.height, this.spacing, this.thickness);
    if (typeof plate === "string") {
      toast(plate, "info");
      return;
    }
    if (typeof stand === "string") {
      toast(stand, "info");
      return;
    }
    addHybrid(this.label, parts, placedSolid([...plate, ...stand], last.at, last.angle));
  }
}
