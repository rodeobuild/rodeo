// The order of a click's pick-through list (hittest.ts pickAllObjects), as plain data: where a door or window
// in its gap goes among the objects under the click. Pure: no scene, no DOM, checked by pickOrder.check.ts.

/**
 * `found` (topmost first) with `opening` put in: above the first object that is ground (a floor, or a wall) for the
 * click, which is where pickInLayer offers a door or window in its gap; below anything that stands over that ground.
 * An opening already in the list stays where it is. Returns a new list.
 */
export function withOpening<T>(found: readonly T[], opening: T | null, isGround: (o: T) => boolean): T[] {
  if (opening === null || found.includes(opening)) return [...found];
  const at = found.findIndex(isGround);
  if (at < 0) return [...found, opening];
  return [...found.slice(0, at), opening, ...found.slice(at)];
}
