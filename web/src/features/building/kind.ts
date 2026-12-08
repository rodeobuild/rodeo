// What a kind of building object is: a name, its settings (fields) and a builder that draws it in
// plan and in 3D from them. The settings are a plug-in object's parameters in the drawing, so the
// object saves with the file, shows in Object Info, goes into schedules and is drawn again when one
// changes. A builder is pure: the same settings and context always give the same result.

import type { Pt, RecordValue } from "../../core/index.ts";
import type { Built } from "./kit.ts";
import { MATERIALS } from "./materials.ts";

/**
 * A setting's kind. "length" is millimetres, shown and typed in the drawing's units. "material" is a
 * popup of the materials table (or of `choices` when the field gives some). "info" is text the
 * builder works out (Built.data), shown but not typed. "hidden" is text Object Info doesn't list
 * (an outline kept as JSON).
 */
export type FieldType = "length" | "number" | "integer" | "bool" | "text" | "choice" | "material" | "info" | "hidden";

export interface Choice {
  readonly value: string;
  readonly label: string;
}

export interface FieldDef {
  /** its name in the drawing's record: letters and digits, at most 20, never changed once shipped */
  readonly name: string;
  /** what Object Info and the tool's preferences call it */
  readonly label: string;
  readonly type: FieldType;
  /** its starting value: a number for length, number and integer, true or false for bool, text for the rest */
  readonly value: RecordValue;
  readonly choices?: readonly Choice[];
  readonly min?: number;
  readonly max?: number;
  /** a heading Object Info puts it under */
  readonly group?: string;
  /** shown only while this is true of the settings */
  readonly when?: (v: Values) => boolean;
}

/** A kind's settings, read by name. */
export interface Values {
  num(name: string): number;
  bool(name: string): boolean;
  text(name: string): string;
  /** a "hidden" field's JSON, or `fallback` when it isn't sound */
  json<T>(name: string, fallback: T): T;
  all(): Record<string, RecordValue>;
}

/** What a builder knows beyond its settings. */
export interface BuildContext {
  /** the layer's scale (50 on a 1:50 layer): text `h` mm tall on paper is `h * scale` in the world */
  readonly scale: number;
  /** a length as the drawing's units show it ("2.4 m", "7'10\"") */
  len(mm: number): string;
  /** an area as the drawing's units show it */
  area(mm2: number): string;
  /** a volume as the drawing's units show it */
  volume(mm3: number): string;
}

/** How the tool placed a new object, for the settings that follow from it (BuildingKind.from). */
export type Gesture =
  | { readonly kind: "point" }
  /** a drag from its start along it: the object is turned along the drag */
  | { readonly kind: "linear"; readonly length: number }
  /** a drag across it, from its insertion corner: width along x and height along y, either may be negative */
  | { readonly kind: "rect"; readonly width: number; readonly height: number }
  /** clicks at its corners, the first at the origin */
  | { readonly kind: "path"; readonly points: readonly Pt[]; readonly closed: boolean };

export interface BuildingKind {
  /** the plug-in's name in the drawing, starting "Rodeo ": never changed once shipped */
  readonly name: string;
  /** what menus, the tool and Object Info call it */
  readonly label: string;
  /** a few words on what it is */
  readonly blurb: string;
  /** how its tool places one: a click (a drag turns it), a drag along it, a drag across it, or clicks at its corners */
  readonly place: "point" | "linear" | "rect" | "path";
  /** for "path": whether the corners close into an outline, and the fewest it takes */
  readonly closed?: boolean;
  readonly minPoints?: number;
  /** for "path": the most corners it takes, when it takes only so many (a curved wall's three): the tool places it at the last */
  readonly maxPoints?: number;
  /** the "hidden" field that keeps its corners as JSON `[{x, y}, …]` in its own frame, which the Reshape tool moves */
  readonly pathField?: string;
  /** its layers (a text field named "Layers") take top and bottom offsets and stand side by side: a wall's */
  readonly layerOffsets?: boolean;
  readonly fields: readonly FieldDef[];
  /** the settings a placing gesture gives (a dragged length, the corners clicked) */
  from?(g: Gesture, v: Values): Record<string, RecordValue>;
  /** why these settings can't be drawn, in a sentence for the user, or null */
  problem?(v: Values): string | null;
  /**
   * Settings that follow from a change the user made (a stair's riser count from a new height),
   * given the settings after the change and the names changed; they are written with it.
   */
  follow?(v: Values, changed: readonly string[]): Record<string, RecordValue>;
  build(v: Values, ctx: BuildContext): Built;
}

/** A kind's settings with `given` over their starting values. */
export function valuesOf(kind: BuildingKind, given: Readonly<Record<string, RecordValue>> = {}): Values {
  const all: Record<string, RecordValue> = {};
  for (const f of kind.fields) {
    const g = given[f.name];
    all[f.name] = g !== undefined && typeof g === typeof f.value ? g : f.value;
  }
  return {
    num: (name) => (typeof all[name] === "number" && Number.isFinite(all[name]) ? (all[name] as number) : 0),
    bool: (name) => all[name] === true,
    text: (name) => (all[name] === undefined ? "" : String(all[name])),
    json<T>(name: string, fallback: T): T {
      try {
        const parsed = JSON.parse(String(all[name] ?? "")) as T;
        return parsed === null || parsed === undefined ? fallback : parsed;
      } catch {
        return fallback;
      }
    },
    all: () => ({ ...all }),
  };
}

/** A field's choices: its own, or every material for a "material" field with none. */
export function choicesOf(f: FieldDef): readonly Choice[] | undefined {
  if (f.choices) return f.choices;
  return f.type === "material" ? MATERIALS.map((m) => ({ value: m.label, label: m.label })) : undefined;
}

// ---- shorthand for field lists ----

type Extra = Partial<Pick<FieldDef, "min" | "max" | "group" | "when" | "choices">>;
export const length = (name: string, label: string, value: number, extra: Extra = {}): FieldDef => ({ name, label, type: "length", value, min: 0, ...extra });
export const number = (name: string, label: string, value: number, extra: Extra = {}): FieldDef => ({ name, label, type: "number", value, ...extra });
export const integer = (name: string, label: string, value: number, extra: Extra = {}): FieldDef => ({ name, label, type: "integer", value, ...extra });
export const bool = (name: string, label: string, value: boolean, extra: Extra = {}): FieldDef => ({ name, label, type: "bool", value, ...extra });
export const text = (name: string, label: string, value = "", extra: Extra = {}): FieldDef => ({ name, label, type: "text", value, ...extra });
/** A popup: `options` are the values kept, shown as they are. */
export const choice = (name: string, label: string, value: string, options: readonly string[], extra: Extra = {}): FieldDef => ({ name, label, type: "choice", value, choices: options.map((o) => ({ value: o, label: o })), ...extra });
export const material = (name: string, label: string, value: string, extra: Extra = {}): FieldDef => ({ name, label, type: "material", value, ...extra });
export const info = (name: string, label: string, extra: Extra = {}): FieldDef => ({ name, label, type: "info", value: "", ...extra });
export const hidden = (name: string, value = ""): FieldDef => ({ name, label: name, type: "hidden", value });
