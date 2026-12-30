// Rodeo's Stage Deck and Video Wall (LED) objects. A deck placed with the Stage Deck tool, and a tile
// array placed with the LED Screen tool or Create Screen, is a plug-in object like Rodeo Plant: its
// parameters are what Object Info shows and edits (type, size, structure, legs, railings, height), and
// its drawing is made again from them whenever one changes: the plan in 2D, and the 3D (a deck's block,
// or its top on legs; a wall's box over its footprint, from the Bottom Height up the Height). A tile
// array's 3D is one box round the whole array, not each module.
//
// The plan's parts are drawn at the object's origin and the object turned and moved by its own matrix,
// as Rodeo Plant's are. The stage and screen helpers that draw a plan's parts live here too, so the
// tools and these objects share them.

import type { EditSession, NewShape, Pt } from "@rodeo.build/vwx";
import { placed } from "@rodeo.build/stage/detailShapes";
import { ledScreen, type LedScreen, type ScreenPlan } from "@rodeo.build/stage/screenShapes";
import { pieceSolid } from "@rodeo.build/stage/stageLayout";
import { stageDeck, type StagePlan } from "@rodeo.build/stage/stageShapes";
import { prism, type Solid } from "@rodeo.build/geom/solids3d";
import { landmarkDriver, type LandmarkKind } from "../../features/landmark/kinds.ts";
import { registerPluginDrivers } from "../ext.ts";
import { store } from "../state.ts";
import { startStageWasm } from "../stageWasm.ts";
import { placedDrawing } from "./circulation.ts";
import { addPart, type Part } from "./detailing.ts";
import { markerParts } from "./markers.ts";
import { choices, DECK_SHAPES, deckFields, deckOf, deckValues, type DeckSettings, LED_BASES, LED_SHAPES, LED_STRUCTURES, PROFILES, RAILS, STRUCTURES, wallFields, wallOf, wallValues, type WallSettings } from "./stageObjectFields.ts";

export * from "./stageObjectFields.ts";

export const STAGE_DECK = "Rodeo Stage Deck";
export const VIDEO_WALL = "Rodeo Video Wall";

/** a wall's bottom above the floor, mm, when it is placed */
const WALL_BOTTOM = 1000;

/** A new wall of these modules: its bottom at WALL_BOTTOM, and as high as 16:9 makes it for the width the modules come to. */
export function newWall(led: LedScreen): WallSettings {
  const plan = ledScreen(led);
  const xs = typeof plan === "string" ? [] : plan.outlines.flat().map((p) => p.x);
  const width = xs.length ? Math.max(...xs) - Math.min(...xs) : led.arrayWidth;
  return { led, bottom: WALL_BOTTOM, height: (width * 9) / 16 };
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

// ---- drawing ----------------------------------------------------------------------------------------

const withClass = (part: Part, classIndex: number | undefined): Part => ("shape" in part ? { ...part, classIndex } : { shape: part, classIndex });

/** Draws a deck's plan and 3D in the plug-in object `id`, replacing its drawing. */
export function drawStageDeck(s: EditSession, id: string, layerId: string, d: DeckSettings): void {
  const plan = stageDeck(d);
  if (typeof plan === "string") throw new Error(plan);
  const classIndex = s.doc.object(id)?.classIndex ?? undefined;
  const ids = stageParts(plan, { x: 0, y: 0 }, 0).map((part) => addPart(s, layerId, withClass(part, classIndex)));
  const [mesh] = s.addMeshes(layerId, [pieceSolid(plan.outlines[0], plan, d.structure, d.height, d.top)], classIndex, { ...store.drawAttrs });
  s.setPluginDrawing(id, [...ids, mesh]);
}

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

/** Draws a video wall's plan and its box in the plug-in object `id`, replacing its drawing. */
export function drawVideoWall(s: EditSession, id: string, layerId: string, w: WallSettings): void {
  const plan = ledScreen(w.led);
  if (typeof plan === "string") throw new Error(plan);
  const classIndex = s.doc.object(id)?.classIndex ?? undefined;
  const ids = screenParts(plan, { x: 0, y: 0 }, 0).map((part) => addPart(s, layerId, withClass(part, classIndex)));
  const [mesh] = s.addMeshes(layerId, [footprint(plan, w.bottom, w.height)], classIndex, { ...store.drawAttrs });
  s.setPluginDrawing(id, [...ids, mesh]);
}

/** Adds a deck as a plug-in object at `centre`, turned `angle` radians, in the active class, named `name`. */
export function addStageDeck(s: EditSession, layerId: string, centre: Pt, angle: number, d: DeckSettings, name: string): string {
  const fields = deckFields(d);
  const id = s.addPluginObject(layerId, STAGE_DECK, fields, deckValues(d), centre, (angle * 180) / Math.PI, store.activeClassIndex);
  drawStageDeck(s, id, layerId, d);
  s.setObjectName(id, name);
  return id;
}

/** Adds a video wall as a plug-in object at `at`, turned `angle` radians, in the active class, named `name`. */
export function addVideoWall(s: EditSession, layerId: string, at: Pt, angle: number, w: WallSettings, name: string): string {
  const id = s.addPluginObject(layerId, VIDEO_WALL, wallFields(w), wallValues(w), at, (angle * 180) / Math.PI, store.activeClassIndex);
  drawVideoWall(s, id, layerId, w);
  s.setObjectName(id, name);
  return id;
}

// ---- Object Info -------------------------------------------------------------------------------------

/** every deck parameter: a change to any of them draws the deck again */
const DECK_FIELD_NAMES = ["shape", "width", "depth", "radius", "sweep", "structure", "stage height", "top thickness", "leg diameter", "leg profile", "leg spacing", "hide deck", "rail front", "rail right", "rail back", "rail left"];

const DECK_KIND: LandmarkKind = {
  name: STAGE_DECK,
  groups: [
    { title: "Deck", fields: ["shape", "width", "depth", "radius", "sweep"] },
    { title: "Structure", fields: ["structure", "stage height", "top thickness", "hide deck"] },
    { title: "Legs", fields: ["leg diameter", "leg profile", "leg spacing"] },
    { title: "Railings", fields: ["rail front", "rail right", "rail back", "rail left"] },
  ],
  resets: true,
  applies(field, value) {
    const round = value("shape") === "Round";
    const structure = value("structure");
    if (field === "radius" || field === "sweep") return round;
    if (field === "width" || field === "depth" || field === "rail left") return !round;
    if (field === "hide deck") return structure === "Legs-Braced";
    if (field === "top thickness") return structure !== "Simple" && structure !== "Border";
    if (field === "leg diameter" || field === "leg profile") return structure === "Legs-Basic" || structure === "Legs-Braced";
    if (field === "leg spacing") return structure !== "Simple" && structure !== "Border";
    return true;
  },
  labels: {
    shape: "Deck Shape",
    width: "Width",
    depth: "Depth",
    radius: "Radius",
    sweep: "Sweep Angle",
    structure: "Structure",
    "stage height": "Stage Height",
    "top thickness": "Top Thickness",
    "hide deck": "Hide Deck (Legs-Braced)",
    "leg diameter": "Leg Diameter",
    "leg profile": "Leg Profile",
    "leg spacing": "Reference Spacing",
    "rail front": "Front / Start Radius Railing",
    "rail right": "Right / Arc Railing",
    "rail back": "Back / End Radius Railing",
    "rail left": "Left Railing",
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
  draws: DECK_FIELD_NAMES,
  redraw: (s, p) => drawStageDeck(s, p.id, p.layerId, deckOf(p)),
};

const WALL_KIND: LandmarkKind = {
  name: VIDEO_WALL,
  groups: [
    { title: "Modules", fields: ["shape", "module width", "cap depth", "tube orientation", "tube length"] },
    { title: "Array", fields: ["build basis", "array width", "horizontal spacing", "horizontal count", "base structure"] },
    { title: "Height", fields: ["bottom height", "height"] },
  ],
  resets: true,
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
  draws: ["shape", "module width", "cap depth", "tube orientation", "tube length", "build basis", "array width", "horizontal spacing", "horizontal count", "base structure", "bottom height", "height"],
  redraw: (s, p) => drawVideoWall(s, p.id, p.layerId, wallOf(p)),
};

// Object Info's parameters are read by the same driver Landmark's objects use (features/landmark/kinds.ts).
registerPluginDrivers(() => [landmarkDriver(DECK_KIND), landmarkDriver(WALL_KIND)]);
