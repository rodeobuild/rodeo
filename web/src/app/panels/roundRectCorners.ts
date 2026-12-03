// Corner Type of a rounded rectangle, as Vectorworks' Object Info shows it. The file keeps the two
// corner diameters and no corner type (the samples read have none beyond them), so Symmetrical and
// Unconstrained are read from the diameters, equal or not. Proportional is kept here per object for
// this session only, with each diameter as a fraction of its side, so a resize can scale them.

export type CornerType = "symmetrical" | "proportional" | "unconstrained";

/** Vectorworks' own labels, in the order its pop-up lists them. */
export const CORNER_TYPES: readonly { value: CornerType; label: string }[] = [
  { value: "symmetrical", label: "Symmetrical" },
  { value: "proportional", label: "Proportional" },
  { value: "unconstrained", label: "Unconstrained" },
];

/** A corner type the file can't keep: Proportional with its fractions, or Unconstrained kept while the diameters are equal. */
type Kept = { type: "unconstrained" } | { type: "proportional"; fx: number; fy: number };

const kept = new Map<string, Kept>();

/** Equal to within 1e-9 of the larger, so rounding in the file doesn't make a symmetrical corner unconstrained. */
export function sameDiameters(dx: number, dy: number): boolean {
  return Math.abs(dx - dy) <= 1e-9 * Math.max(Math.abs(dx), Math.abs(dy));
}

/** A diameter kept between 0 and the side it spans. */
export function clampDiameter(v: number, side: number): number {
  return Math.min(Math.max(v, 0), Math.max(side, 0));
}

/** The corner type of an object with these diameters: a choice kept this session, else from the diameters. */
export function cornerTypeOf(id: string, dx: number, dy: number): CornerType {
  const k = kept.get(id);
  if (k) return k.type;
  return sameDiameters(dx, dy) ? "symmetrical" : "unconstrained";
}

/**
 * Records a corner type chosen in Object Info. Proportional takes the diameters as fractions of the
 * sides they are at now. Symmetrical isn't kept: equal diameters read as it, and the caller makes
 * them equal.
 */
export function chooseCornerType(id: string, type: CornerType, dx: number, dy: number, w: number, h: number): void {
  if (type === "symmetrical") kept.delete(id);
  else if (type === "unconstrained") kept.set(id, { type: "unconstrained" });
  else kept.set(id, { type: "proportional", fx: w > 0 ? dx / w : 0, fy: h > 0 ? dy / h : 0 });
}

/**
 * The diameters to write when Diam X or Diam Y is typed. Symmetrical sets both to the one value,
 * limited by the smaller side. Proportional refreshes its fractions to the new value.
 */
export function diametersForEdit(id: string, which: "x" | "y", v: number, dx: number, dy: number, w: number, h: number): { x: number; y: number } {
  const type = cornerTypeOf(id, dx, dy);
  if (type === "symmetrical") {
    const d = clampDiameter(v, Math.min(w, h));
    return { x: d, y: d };
  }
  const x = which === "x" ? clampDiameter(v, w) : clampDiameter(dx, w);
  const y = which === "y" ? clampDiameter(v, h) : clampDiameter(dy, h);
  if (type === "proportional") kept.set(id, { type: "proportional", fx: w > 0 ? x / w : 0, fy: h > 0 ? y / h : 0 });
  return { x, y };
}

/**
 * The diameters after the sides change to w by h. Proportional scales them with the sides,
 * symmetrical keeps one value (within the smaller side), unconstrained keeps each within its side.
 */
export function diametersAfterResize(id: string, dx: number, dy: number, w: number, h: number): { x: number; y: number } {
  const k = kept.get(id);
  if (k?.type === "proportional") return { x: clampDiameter(k.fx * w, w), y: clampDiameter(k.fy * h, h) };
  if (cornerTypeOf(id, dx, dy) === "symmetrical") {
    const d = clampDiameter(dx, Math.min(w, h));
    return { x: d, y: d };
  }
  return { x: clampDiameter(dx, w), y: clampDiameter(dy, h) };
}
