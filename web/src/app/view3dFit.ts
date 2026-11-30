/** Sizes the 3D view's fit and clip planes from the model, so a few-millimetre part frames as well as a building. */

/** The smallest radius the view will fit, in mm: a single point still gets a view round it. */
export const MIN_SCENE_RADIUS = 1;

/** Radius of the sphere round a box of this diagonal (mm), never under MIN_SCENE_RADIUS. */
export function sceneRadius(diagonal: number): number {
  return Math.max(diagonal / 2, MIN_SCENE_RADIUS);
}

/** Near and far clip distances for a scene of this radius; near follows the size, with only a hair of a floor. */
export function clipPlanes(radius: number): { near: number; far: number } {
  return { near: radius / 300, far: radius * 100 };
}
