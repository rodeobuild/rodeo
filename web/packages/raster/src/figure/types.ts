// A figure to design clothes on: a person's outline in everyday proportions, drawn as clean lines on a
// picture layer of its own, locked, with a clear layer above it to paint the costume on. The agents
// place one and read its landmarks (where the shoulders, waist, knees… fall) to draw clothes that fit.

/** Which way the figure faces: towards the viewer, away, or in profile facing right. */
export type FigureView = "front" | "back" | "side";
/** How it stands: straight, or mid-stride as on a runway (weight on one leg, hips and shoulders tilted). */
export type FigurePose = "standing" | "walking";
/** Its build (seven and a half heads tall either way). */
export type FigureBody = "woman" | "man";

export interface FigureOptions {
  readonly view: FigureView;
  /** "walking" draws as "standing" in the side view */
  readonly pose: FigurePose;
  readonly body: FigureBody;
  /** the figure's height, head to sole, as a percentage of the canvas's height (10–100) */
  readonly heightPct: number;
  /** the line colour, "#rrggbb" */
  readonly color: string;
  /** dashed centre-front, bust, waist and hip lines */
  readonly guides: boolean;
  /** where the figure's middle goes, in canvas pixels; the canvas's middle when not given */
  readonly center?: { readonly x: number; readonly y: number };
  /** also make a clear layer above it, selected, to paint on (true by default) */
  readonly addLayer?: boolean;
}

export const FIGURE_DEFAULTS: FigureOptions = { view: "front", pose: "standing", body: "woman", heightPct: 90, color: "#7a7a7a", guides: true };

/**
 * Named points of a figure, in canvas pixels (x right, y down). "left" and "right" are as the picture
 * shows them (left = smaller x), not the person's own. Every view has: head_top, chin, neck_base,
 * shoulder_left, shoulder_right, bust_left, bust_right, waist_left, waist_right, hip_left, hip_right,
 * crotch, knee_left, knee_right, ankle_left, ankle_right, elbow_left, elbow_right, wrist_left,
 * wrist_right, center_waist. The side view's left and right points are the back and the front
 * (it faces right), and it adds bust_front, bust_back, waist_front, waist_back, hip_front, hip_back.
 */
export type FigureLandmarks = Readonly<Record<string, { readonly x: number; readonly y: number }>>;

/** A placed figure: its picture layer's id, the clear layer's id above it (null when none was made), and its landmarks. */
export interface PlacedFigure {
  readonly id: string;
  readonly layerId: string | null;
  readonly landmarks: FigureLandmarks;
  readonly options: FigureOptions;
}

/** The record a figure layer carries (its options), so its landmarks can be worked out again. */
export const FIGURE_FORMAT = "Rodeo Figure";
