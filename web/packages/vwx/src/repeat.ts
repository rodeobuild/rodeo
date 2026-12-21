// How many triangles a part placed many times is drawn with (model3d.ts's forRepeat), apart from the 3D walk so an
// importer can count what its symbols will take in 3D before it makes them (packages/acis/src/solids.ts). The numbers
// are model3d_build.rs's too.

/** the most triangles one part takes over all its placements before it is drawn simpler */
export const REPEAT_BUDGET = 4_000_000;
/** the fewest triangles a simpler part keeps */
export const REPEAT_FLOOR = 48;

/**
 * The triangles a part of `n` triangles takes in 3D over `times` placements: all of them, or once that would be over
 * REPEAT_BUDGET, REPEAT_BUDGET / `times` each (REPEAT_FLOOR at the fewest), as forRepeat simplifies it. Simplifying may
 * keep a few more or fewer; this is the share it aims at.
 */
export function repeatTriangles(n: number, times: number): number {
  if (times <= 1 || n <= REPEAT_FLOOR || n * times <= REPEAT_BUDGET) return n * Math.max(1, times);
  return Math.min(n, Math.max(REPEAT_FLOOR, Math.floor(REPEAT_BUDGET / times))) * times;
}
