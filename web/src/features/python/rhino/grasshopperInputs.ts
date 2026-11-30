// The pure part of the Grasshopper panel (no DOM, checked under Node by grasshopperInputs.check.ts): what a person can set
// in a definition (its sliders, toggles, value lists, input panels and colour swatches, in canvas order and under their
// canvas groups), the value a value list's entry gives, and the Python the runner executes for one run of a definition.
// The Python runs lib/_gh/bake.py, which solves the definition and draws it; its report comes back on a line that starts
// with GHREPORT.

import type { GhDefinition, GhObject } from "../../../import/grasshopper/definition.ts";

export interface Rgba {
  readonly A: number;
  readonly R: number;
  readonly G: number;
  readonly B: number;
}

/** One thing a person can set. `id` is the object's id: the key an override is given under. */
export type GhInput =
  | { readonly kind: "slider"; readonly id: string; readonly name: string; readonly group: string | null;
      readonly min: number; readonly max: number; readonly value: number; readonly integer: boolean; readonly digits: number }
  | { readonly kind: "toggle"; readonly id: string; readonly name: string; readonly group: string | null; readonly value: boolean }
  | { readonly kind: "valuelist"; readonly id: string; readonly name: string; readonly group: string | null;
      readonly choices: readonly { readonly name: string; readonly expression: string }[]; readonly selected: number }
  | { readonly kind: "panel"; readonly id: string; readonly name: string; readonly group: string | null; readonly text: string }
  | { readonly kind: "colour"; readonly id: string; readonly name: string; readonly group: string | null; readonly colour: Rgba };

/** The canvas position of an object, top to bottom then left to right; objects with no position come last, in file order. */
function canvasOrder(a: GhObject, b: GhObject, ia: number, ib: number): number {
  if (a.at && b.at) return a.at.y - b.at.y || a.at.x - b.at.x || ia - ib;
  if (a.at) return -1;
  if (b.at) return 1;
  return ia - ib;
}

/**
 * The inputs of a definition, in canvas order. A slider is named by its nickname (or "Slider"); a panel counts as an
 * input only when nothing feeds it and it feeds something (its text is what those objects receive). Disabled objects
 * are left out, as they do not run. An object inside a canvas group gets that group's nickname as its `group`.
 */
export function inputsOf(def: GhDefinition): GhInput[] {
  const fed = new Set(def.wires.map((w) => w.from));
  const wired = new Set(def.wires.map((w) => w.to));
  const groupOf = new Map<string, string>();
  for (const g of def.groups) {
    const label = g.nickname || g.name || "Group";
    for (const m of g.members) if (!groupOf.has(m)) groupOf.set(m, label);
  }
  const order = def.objects.map((o, i) => ({ o, i })).sort((a, b) => canvasOrder(a.o, b.o, a.i, b.i));
  const out: GhInput[] = [];
  for (const { o } of order) {
    if (o.enabled === false) continue;
    const group = groupOf.get(o.id) ?? null;
    const name = o.nickname || "";
    if (o.kind === "slider" && o.slider) {
      const s = o.slider;
      out.push({ kind: "slider", id: o.id, name: name || "Slider", group, min: s.min, max: s.max, value: s.value,
        integer: s.integer, digits: s.digits });
    } else if (o.kind === "toggle") {
      out.push({ kind: "toggle", id: o.id, name: name || "Toggle", group, value: o.toggle === true });
    } else if (o.kind === "valuelist") {
      const choices = (o.choices ?? []).map((c) => ({ name: c.name, expression: c.expression }));
      out.push({ kind: "valuelist", id: o.id, name: name || "Value List", group, choices,
        selected: (o.choices ?? []).findIndex((c) => c.selected) });
    } else if (o.kind === "panel" && !wired.has(o.id) && fed.has(o.id)) {
      out.push({ kind: "panel", id: o.id, name: name || "Panel", group, text: o.text ?? "" });
    } else if (o.kind === "colour" && o.colour) {
      out.push({ kind: "colour", id: o.id, name: name || "Colour", group, colour: { ...o.colour } });
    }
  }
  return out;
}

/** The value a value list entry gives: a quoted expression is its text, a number is a number, else the text as written. */
export function valueOfChoice(expression: string): string | number {
  const s = expression.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1);
  const n = Number(s);
  return s !== "" && Number.isFinite(n) ? n : s;
}

/** A colour swatch's value as the override form the evaluator reads: {"colour": [A, R, G, B]}. */
export function colourOverride(c: Rgba): { colour: [number, number, number, number] } {
  return { colour: [c.A, c.R, c.G, c.B] };
}

/** A Python string literal for a text (JSON's escapes are Python's: backslashes, quotes and newlines are kept exact). */
export function pyString(text: string): string {
  return JSON.stringify(text);
}

/**
 * The Python the runner executes for one run: the definition (its JSON text) and the overrides, as Python string
 * literals decoded by json.loads, so no text in them is read as code. mode "outputs" solves and draws; "report"
 * only solves. The result is printed on a line that starts with GHREPORT.
 */
export function driverCode(defJson: string, overrides: Record<string, unknown>, mode: "outputs" | "report"): string {
  if (mode !== "outputs" && mode !== "report") throw new Error(`driverCode: mode must be "outputs" or "report", not ${String(mode)}`);
  return `import _gh.bake as b, json; print("GHREPORT " + json.dumps(b.run(json.loads(${pyString(defJson)}), overrides=json.loads(${pyString(JSON.stringify(overrides))}), mode=${pyString(mode)})))\n`;
}

/** The report line's JSON, from the lines a run printed (undefined when it printed none). */
export function reportOf(printed: readonly string[]): unknown {
  for (const line of printed) {
    for (const part of line.split("\n")) {
      if (part.startsWith("GHREPORT ")) return JSON.parse(part.slice("GHREPORT ".length));
    }
  }
  return undefined;
}
