// A saved view's clip cube (Visualization's clip cube): on or off, and its box as fractions of the model's box along
// each axis, as the 3D view keeps it. A view saved in 3D, or in 2D with the cube on, sets the cube as it was when it opens; one
// saved in 2D with the cube off leaves it as it is, and so does an older saved view. Pure, so its Node check runs it.

export interface SavedClip {
  readonly on: boolean;
  readonly x: readonly [number, number];
  readonly y: readonly [number, number];
  readonly z: readonly [number, number];
}

const range = (v: unknown): v is readonly [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && Number.isFinite(n));

/** A clip a file or the store holds, as a saved view keeps it; undefined when the raw value is not one. */
export function parseSavedClip(raw: unknown): SavedClip | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.on !== "boolean" || !range(r.x) || !range(r.y) || !range(r.z)) return undefined;
  return { on: r.on, x: [r.x[0], r.x[1]], y: [r.y[0], r.y[1]], z: [r.z[0], r.z[1]] };
}

/** A copy of the cube's state, so a saved view does not share the store's arrays. */
export function clipOf(c: { readonly on: boolean; readonly x: readonly [number, number]; readonly y: readonly [number, number]; readonly z: readonly [number, number] }): SavedClip {
  return { on: c.on, x: [c.x[0], c.x[1]], y: [c.y[0], c.y[1]], z: [c.z[0], c.z[1]] };
}
