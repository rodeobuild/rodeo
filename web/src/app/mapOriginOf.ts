// Where a drawing's origin lies on the map (mapOrigin.ts), as a .rodeo file and this browser hold it. No DOM.

/** `at`: x and y on the map, in metres. `whole`: the drawing is that one file, opened, so an export that can hold the map's coordinates puts them back. */
export interface MapOrigin {
  readonly at: readonly [number, number];
  readonly whole: boolean;
}

/** What is stored of one, checked; null for anything else. */
export function mapOriginOf(raw: unknown): MapOrigin | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { at, whole } = raw as { at?: unknown; whole?: unknown };
  if (!Array.isArray(at) || at.length !== 2 || !at.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  return { at: [at[0] as number, at[1] as number], whole: whole === true };
}

/** What the converter says of a drawing moved from there (metres) to the origin. */
export const movedNote = ([e, n]: readonly [number, number]): string => `moved to the origin from x ${Math.round(e).toLocaleString("en")} m, y ${Math.round(n).toLocaleString("en")} m`;
