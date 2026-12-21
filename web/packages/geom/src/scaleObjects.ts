// The arithmetic and the transform behind Modify > Scale Objects (src/app/scaleObjects.ts keeps its dialog): whether a number is a
// scale factor, the factor a Symmetric by Distance scale gives, the affine that scales about a centre, and the one edit step that
// scales a selection (and the text sizes in it). No DOM, no words: the dialog words the refusals. scaleAbout and distanceFactor
// run in geom.wasm (module 34, ops 3401 and 3402, rust/src/scale_objects.rs) once the module is handed over, and in TypeScript
// (...Ts) until then; both give the same values to the bit.

import type { Affine, EditSession, Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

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
// the fast lane's input (2026-12-21): the answer is one number, NaN for none (a factor is never NaN)
const DF_IN = new Float64Array(2);
export function distanceFactor(current: number, next: number): number | null {
  DF_IN[0] = current;
  DF_IN[1] = next;
  const out = wasm.fastNumber(3402, DF_IN);
  if (out !== NO_WASM) return Number.isNaN(out) ? null : out;
  return distanceFactorTs(current, next);
}
export function distanceFactorTs(current: number, next: number): number | null {
  if (!(current > 0) || !(next > 0)) return null;
  const f = next / current;
  return isFactor(f) ? f : null;
}

/**
 * The affine that scales by fx along x and fy along y about `centre`. The centre stays where it
 * is and every other point moves away from it (or in), as Vectorworks scales about the middle of
 * what is selected.
 */
const SCALE_IN = new Float64Array(4);
const SCALE_OUT = new Float64Array(6);
export function scaleAbout(fx: number, fy: number, centre: Pt): Affine {
  SCALE_IN[0] = fx;
  SCALE_IN[1] = fy;
  SCALE_IN[2] = centre.x;
  SCALE_IN[3] = centre.y;
  const k = wasm.fastInto(3401, SCALE_IN, SCALE_OUT);
  if (k < 0) return scaleAboutTs(fx, fy, centre);
  const r = SCALE_OUT;
  return { a: r[0]!, b: r[1]!, c: r[2]!, d: r[3]!, e: r[4]!, f: r[5]! };
}
export function scaleAboutTs(fx: number, fy: number, centre: Pt): Affine {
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
