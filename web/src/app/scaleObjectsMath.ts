// The arithmetic and the transform behind Modify > Scale Objects, kept apart from its dialog
// (scaleObjects.ts). The dialog imports the editor's screens and styles, which Node cannot load, so
// the check (scaleObjects.check.ts) runs these against a real edit session without them.

import type { Affine, EditSession, Pt } from "@rodeo.build/vwx";

/** Which of the dialog's three ways of giving the scale is in use. */
export type ScaleBy = "factor" | "axes" | "distance";

/**
 * A scale factor is a positive, finite number. Zero would flatten what it scales into a line or a
 * point, and a negative one would turn it inside out, so the dialog refuses both.
 */
export function isFactor(f: number): boolean {
  return Number.isFinite(f) && f > 0;
}

/**
 * Symmetric by Distance's factor: the New Distance over the Current Distance. Null when either
 * distance isn't more than 0, which leaves no factor to scale by.
 */
export function distanceFactor(current: number, next: number): number | null {
  if (!(current > 0) || !(next > 0)) return null;
  const f = next / current;
  return isFactor(f) ? f : null;
}

/**
 * The affine that scales by fx along x and fy along y about `centre`. The centre stays where it
 * is and every other point moves away from it (or in), as Vectorworks scales about the middle of
 * what is selected.
 */
export function scaleAbout(fx: number, fy: number, centre: Pt): Affine {
  return { a: fx, b: 0, c: 0, d: fy, e: centre.x * (1 - fx), f: centre.y * (1 - fy) };
}

/** What a scale does: the factors along each axis, the point it is about, and whether text sizes scale. */
export interface ScalePlan {
  readonly fx: number;
  readonly fy: number;
  readonly centre: Pt;
  /** Scale Text: when off, text only moves, keeping its size */
  readonly text: boolean;
}

/**
 * Scales `ids` (and the objects in any group among them) by the plan, as one edit step. Every
 * object goes through the same affine, so text moves with its anchor and keeps its size. With
 * Scale Text on, each text's size is multiplied by fx: Vectorworks scales text by one factor, and
 * for an asymmetric scale the X factor is the one it takes. Text in a group is sized too.
 */
export function scaleObjectsIn(s: EditSession, ids: readonly string[], plan: ScalePlan): void {
  if (!isFactor(plan.fx) || !isFactor(plan.fy)) throw new Error("scale factor must be a number more than 0");
  if (ids.length === 0 || (plan.fx === 1 && plan.fy === 1)) return;
  // the sizes are read before the move, so each text scales from the size it had
  const texts = plan.text && plan.fx !== 1 ? textSizes(s, ids) : [];
  // one batch, so the move and the size changes undo as one step
  s.batch(() => {
    s.transformObjects([...ids], scaleAbout(plan.fx, plan.fy, plan.centre));
    for (const t of texts) s.setTextStyle([t.id], { size: t.size * plan.fx });
  });
}

/**
 * The text objects among `ids`, and among the objects in their groups (at any depth), each with
 * the size it has now. A text is counted once even when its group and it are both listed.
 */
function textSizes(s: EditSession, ids: readonly string[]): { id: string; size: number }[] {
  // a group's objects are found by their parent; the layers are read once each
  const kids = new Map<string, string[]>();
  for (const layer of new Set(ids.map((id) => s.doc.object(id)?.layerId).filter((l): l is string => !!l))) {
    for (const o of s.doc.objects(layer)) {
      if (!o.parentId) continue;
      kids.set(o.parentId, [...(kids.get(o.parentId) ?? []), o.id]);
    }
  }
  const out: { id: string; size: number }[] = [];
  const seen = new Set<string>();
  const stack = [...ids];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const o = s.doc.object(id);
    if (!o) continue;
    const size = o.shape?.kind === "text" ? o.shape.textSize : undefined;
    if (size !== undefined && size > 0) out.push({ id, size });
    if (o.kind === "group") stack.push(...(kids.get(id) ?? []));
  }
  return out;
}
