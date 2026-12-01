// Builders for a filter dialog's settings (run.ts Param). Each choice's id is its label in lower
// case with the spaces as dashes ("Around Center" is "around-center"), so the maths compares ids.

import type { Param } from "../run.ts";

/** A number setting with a slider and a box. `unit` is shown after the box ("px", "%"). */
export function slider(id: string, label: string, min: number, max: number, value: number, unit?: string, step?: number): Param {
  return {
    kind: "slider",
    id,
    label,
    min,
    max,
    value,
    ...(unit ? { unit } : {}),
    ...(step !== undefined ? { step } : {}),
  };
}

/** A checkbox setting. */
export function check(id: string, label: string, value: boolean): Param {
  return { kind: "check", id, label, value };
}

/** A drop-down setting; `labels` are the options in order, `value` the default's label. */
export function choice(id: string, label: string, value: string, labels: readonly string[]): Param {
  return {
    kind: "choice",
    id,
    label,
    value: slug(value),
    options: labels.map((l) => ({ id: slug(l), label: l })),
  };
}

/** The id of a choice from its label: "Around Center" becomes "around-center". */
export function slug(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
