// How the 3D view's own light falls on a face (Shaded and Textured, with no Heliodon sun placed): a
// sky brighter above than below, a side light that stays put in the model, and a weak lamp at the
// eye. With the lamp alone, two walls meeting at a corner seen square on are lit the same and read as
// one flat shape; the side light makes every wall of a square building a tone of its own, from
// wherever it is seen, and the levels add up to white and no more, so a white wall isn't burnt out.
// Shares here are of a face's own colour: 1 shows it as it is.

import type { Viz3D } from "./heliodon.ts";

export type Dir = readonly [number, number, number];

export interface ViewLight {
  /** what the sky gives a face turned straight up, and one turned straight down (a face between, between) */
  readonly up: number;
  readonly down: number;
  /** what the side light gives a face turned straight to it, none to one turned away */
  readonly side: number;
  /** what the sun gives a face turned straight to it: a lamp at the eye, or the Heliodon's */
  readonly sun: number;
}

/**
 * Where the side light comes from: the front, a little to the right. Twelve degrees off the front
 * keeps the four walls of a building square to the drawing's axes furthest from one another without
 * making those of one turned 45 degrees alike.
 */
const SIDE_ANGLE = (-78 * Math.PI) / 180;
export const SIDE_LIGHT: Dir = [Math.cos(SIDE_ANGLE), Math.sin(SIDE_ANGLE), 0];

/** following the view: the eye's lamp is weaker than the least the side light sets two adjoining walls apart, so turning never evens them out */
const VIEW: ViewLight = { up: 0.73, down: 0.27, side: 0.42, sun: 0.07 };
/** the Heliodon: a strong sun, with the sky low enough for its shadows to show */
const HELIODON: ViewLight = { up: 0.52, down: 0.31, side: 0.1, sun: 0.6 };
/** no sun: a stage at night has the ambient light alone, as much as the lights are balanced against */
const NIGHT: ViewLight = { up: 0.7, down: 0.44, side: 0, sun: 0 };
/** the eye's lamp once the ambient light is turned right down, so the model still shows */
const LAMP_ALONE = 0.8;

/** The view's light for the Visualization palette's sun and ambient light. */
export function viewLight(viz: Pick<Viz3D, "sun" | "ambient">): ViewLight {
  const base = viz.sun === "heliodon" ? HELIODON : viz.sun === "off" ? NIGHT : VIEW;
  const a = Math.max(0, viz.ambient);
  // less ambient light than usual leaves more to the lamp at the eye
  const lamp = viz.sun === "view" ? base.sun + (LAMP_ALONE - base.sun) * Math.max(0, 1 - a) : base.sun;
  return { up: base.up * a, down: base.down * a, side: base.side * a, sun: lamp };
}

const dot = (a: Dir, b: Dir): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The share of its colour a face with normal `n` shows in `light`, the sun shining from `sun` (both of length 1). */
export function faceLight(light: ViewLight, n: Dir, sun: Dir): number {
  const sky = light.down + ((light.up - light.down) * (n[2] + 1)) / 2;
  return sky + (light.side * (dot(n, SIDE_LIGHT) + 1)) / 2 + light.sun * Math.max(0, dot(n, sun));
}
