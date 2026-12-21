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

/**
 * The perspective camera's near distance when the nearest thing drawn is `distance` away: the clip
 * near while the camera is close, and half that distance once it is further, so the depth buffer keeps
 * its precision (a flat face's depth steps grow with the square of the distance). Never past half the far plane.
 */
export function cameraNear(clip: { near: number; far: number }, distance: number): number {
  if (!Number.isFinite(distance)) return clip.near;
  return Math.min(Math.max(clip.near, distance / 2), clip.far / 2);
}
