// What a kind of study is: a name, its settings (fields) and a builder that draws it from them. The
// settings are a plug-in object's parameters in the drawing, so a study saves with the file, shows in
// Object Info and is drawn again when one changes. A builder is pure: the same settings and context
// always give the same items, with no reading of the clock, the drawing or the window.

import type { RecordValue } from "@rodeo.build/vwx";
import type { Item } from "@rodeo.build/site/draw";
import { LOOKS, PALETTES, styleOf, type Look, type Style } from "@rodeo.build/site/style";

/**
 * A setting's kind. "date" is text "2026-06-21"; "time" is text "13:30" (24 hours); "layers" is a
 * list kept as JSON text that the editor shows as rows (ground.ts reads it).
 */
export type FieldType = "number" | "integer" | "bool" | "text" | "choice" | "date" | "time" | "layers";

export interface Choice {
  readonly value: string;
  readonly label: string;
}

export interface FieldDef {
  /** its name in the drawing's record: letters and digits, at most 20, never changed once shipped */
  readonly name: string;
  /** what Object Info and the editor call it */
  readonly label: string;
  readonly type: FieldType;
  /** its starting value: a number for number and integer, true or false for bool, text for the rest */
  readonly value: RecordValue;
  readonly choices?: readonly Choice[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** a heading the editor puts it under */
  readonly group?: string;
  /** a date that starts as today's when a study is made from the menu or the gallery (its `value` is what checks and previews use) */
  readonly today?: boolean;
  /** shown only while this is true of the settings */
  readonly when?: (v: Values) => boolean;
}

export type Family = "sun" | "moon" | "ground" | "climate";

export const FAMILIES: readonly { readonly key: Family; readonly label: string }[] = [
  { key: "sun", label: "Sun" },
  { key: "moon", label: "Moon and Tide" },
  { key: "ground", label: "Ground" },
  { key: "climate", label: "Climate" },
];

/** What a builder knows beyond its settings. */
export interface BuildContext {
  readonly style: Style;
  /** the Size setting: the diagram's main measure (its width, or its diameter), mm on paper */
  readonly size: number;
  /** the Title setting; "" asks for the study's own title */
  readonly title: string;
  /** the layer's scale (100 on a 1:100 layer): a length in the world is that many times its length on paper */
  readonly scale: number;
  /** the drawing's north, degrees counter-clockwise from up the page */
  readonly north: number;
  /** the model's faces for studies that read it (Shadow Plan): none in a preview with no drawing */
  readonly model?: ModelSource;
}

/** The drawing's 3D model as a study reads it, in paper mm about the study's origin (z up from the layer). */
export interface ModelSource {
  /** each object's triangles: 9 numbers a triangle */
  solids(): readonly { readonly id: string; readonly triangles: ArrayLike<number> }[];
}

export interface StudyKind {
  /** the plug-in's name in the drawing, starting "Rodeo ": never changed once shipped */
  readonly name: string;
  /** what menus and the gallery call it */
  readonly label: string;
  readonly family: Family;
  /** a few words under its name in the gallery */
  readonly blurb: string;
  /** its own settings, in the order Object Info lists them; the shared ones (COMMON) follow */
  readonly fields: readonly FieldDef[];
  /** the Size it starts with, mm on paper */
  readonly size: number;
  /** true when it reads the 3D model, so that it is drawn again when asked (Studies > Update) */
  readonly readsModel?: boolean;
  /** ways to animate it beyond changing one setting (animate.ts): a Shadow Plan's one shadow moving through the day */
  readonly sweeps?: (v: Values) => readonly Sweep[];
  build(v: Values, ctx: BuildContext): Item[];
}

/**
 * A way to animate a study: something that runs from one value to another, a frame for each step,
 * and the settings each step gives. A time runs in hours, a date in days, a number as it is.
 */
export interface Sweep {
  /** what tells it from the kind's other sweeps */
  readonly key: string;
  /** what the Animate window calls it */
  readonly label: string;
  readonly type: "time" | "date" | "number";
  /** where it starts and ends until the user says otherwise: "06:00", "2026-06-21" or a number */
  readonly from: RecordValue;
  readonly to: RecordValue;
  /** how many frames it starts with */
  readonly frames: number;
  /** go there and back again, so that a loop has no jump (pulling a block apart) */
  readonly bounce?: boolean;
  /** the settings of the frame at `at`: a time as "13:30", a date as "2026-06-21", or a number */
  apply(at: RecordValue): Record<string, RecordValue>;
  /** what a frame is labelled with, when that isn't its step as it stands (a lunar month's day and time) */
  caption?(at: RecordValue): string;
}

/** The settings every study has, after its own. */
export const COMMON: readonly FieldDef[] = [
  { name: "Look", label: "Look", type: "choice", value: "scientific", choices: LOOKS, group: "Look" },
  { name: "Palette", label: "Palette", type: "choice", value: "ink", choices: PALETTES.map((p) => ({ value: p.key, label: p.label })), group: "Look" },
  { name: "HandDrawn", label: "Hand-drawn", type: "bool", value: false, group: "Look" },
  { name: "Size", label: "Size (mm on paper)", type: "number", value: 120, min: 20, max: 2000, step: 5, group: "Look" },
  { name: "TextSize", label: "Text size (mm)", type: "number", value: 2.4, min: 1, max: 12, step: 0.2, group: "Look" },
  { name: "Title", label: "Title", type: "text", value: "", group: "Look" },
];

/** A kind's settings with the shared ones, as its record lists them. */
export function allFields(kind: StudyKind): readonly FieldDef[] {
  return [...kind.fields, ...COMMON.map((f) => (f.name === "Size" ? { ...f, value: kind.size } : f))];
}

export interface DateParts {
  readonly year: number;
  /** 1 to 12 */
  readonly month: number;
  readonly day: number;
}

/** A date from "2026-06-21" (or "21/6/2026", "2026/6/21"); null when it isn't one. */
export function parseDate(text: string): DateParts | null {
  const iso = /^\s*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s*$/.exec(text);
  const dmy = /^\s*(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\s*$/.exec(text);
  const [year, month, day] = iso ? [+iso[1], +iso[2], +iso[3]] : dmy ? [+dmy[3], +dmy[2], +dmy[1]] : [0, 0, 0];
  if (!year || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return { year, month, day };
}

/** Hours from "13:30", "1:30 pm" or "13.5"; null when it says no time. */
export function parseTime(text: string): number | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([AaPp])?\.?[Mm]?\.?\s*$/.exec(text);
  if (m) {
    let h = +m[1];
    if (m[3]) h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0);
    const hours = h + +(m[2] ?? 0) / 60;
    return hours <= 24 ? hours : null;
  }
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 24 ? n : null;
}

/** "2026-06-21" for a date. */
export function isoDate(d: DateParts): string {
  return `${String(d.year).padStart(4, "0")}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * A sweep through a lunar month from a study's date and clock time, stepping by hours, for kinds
 * that have both (the moon round its orbit, the sea's bulge following it): `extra` is set on every frame.
 */
export function lunarMonthSweep(v: Values, dateField: string, timeField: string, extra: Readonly<Record<string, RecordValue>> = {}): Sweep {
  const start = v.date(dateField);
  const startHours = v.time(timeField);
  const day0 = Date.UTC(start.year, start.month - 1, start.day);
  return {
    key: "lunar-month",
    label: "Through a lunar month",
    type: "number",
    from: 0,
    to: 29.5,
    frames: 60,
    apply(at) {
      const [date, time] = when(Number(at));
      return { ...extra, [dateField]: date, [timeField]: time };
    },
    caption(at) {
      const [date, time] = when(Number(at));
      const d = parseDate(date);
      return d ? `${d.day} ${MONTH_NAMES[d.month - 1]} ${d.year}, ${time}` : `${date} ${time}`;
    },
  };
  /** the date and clock time `days` after the study's own */
  function when(days: number): [string, string] {
    const hours = startHours + days * 24;
    const d = new Date(day0 + Math.floor(hours / 24) * 86_400_000);
    const h = Math.round((((hours % 24) + 24) % 24) * 60);
    return [isoDate({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }), `${String(Math.floor(h / 60) % 24).padStart(2, "0")}:${String(h % 60).padStart(2, "0")}`];
  }
}

/** A study's settings by name, read as what each is; a value missing or of the wrong sort reads as the field's starting value. */
export class Values {
  private readonly defs: ReadonlyMap<string, FieldDef>;

  constructor(
    fields: readonly FieldDef[],
    private readonly given: Readonly<Record<string, RecordValue>>,
  ) {
    this.defs = new Map(fields.map((f) => [f.name, f]));
  }

  private def(name: string): FieldDef {
    const d = this.defs.get(name);
    if (!d) throw new Error(`this study has no setting named "${name}"`);
    return d;
  }

  raw(name: string): RecordValue {
    const d = this.def(name);
    const v = this.given[name];
    return v === undefined || typeof v !== typeof d.value ? d.value : v;
  }

  /** a number, kept within the field's least and most */
  num(name: string): number {
    const d = this.def(name);
    const v = Number(this.raw(name));
    const n = Number.isFinite(v) ? v : Number(d.value);
    return Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, n));
  }

  int(name: string): number {
    return Math.round(this.num(name));
  }

  bool(name: string): boolean {
    return this.raw(name) === true;
  }

  str(name: string): string {
    return String(this.raw(name));
  }

  /** a choice's value: the field's starting one when what is kept isn't among its choices */
  pick(name: string): string {
    const d = this.def(name);
    const v = String(this.raw(name));
    return !d.choices || d.choices.some((c) => c.value === v) ? v : String(d.value);
  }

  date(name: string): DateParts {
    return parseDate(this.str(name)) ?? parseDate(String(this.def(name).value)) ?? { year: 2026, month: 6, day: 21 };
  }

  /** a time of day, hours */
  time(name: string): number {
    return parseTime(this.str(name)) ?? parseTime(String(this.def(name).value)) ?? 12;
  }

  /** every setting as its record holds it */
  all(): Record<string, RecordValue> {
    const out: Record<string, RecordValue> = {};
    for (const name of this.defs.keys()) out[name] = this.raw(name);
    return out;
  }
}

/** A kind's settings, `given` over its starting values. */
export function valuesOf(kind: StudyKind, given: Readonly<Record<string, RecordValue>> = {}): Values {
  return new Values(allFields(kind), given);
}

/** The context a kind's settings make for its builder, at a layer's scale and the drawing's north. */
export function contextOf(v: Values, scale = 1, north = 0, model?: ModelSource): BuildContext {
  return { style: styleOf(v.pick("Look") as Look, v.pick("Palette"), v.num("TextSize")), size: v.num("Size"), title: v.str("Title").trim(), scale, north, model };
}

/** The settings every study with a place has: where on Earth, and its clock. */
export function placeFields(group = "Place"): FieldDef[] {
  return [
    { name: "Place", label: "Place name", type: "text", value: "London", group },
    { name: "Latitude", label: "Latitude (°, north +)", type: "number", value: 51.5, min: -89.9, max: 89.9, step: 0.1, group },
    { name: "Longitude", label: "Longitude (°, east +)", type: "number", value: -0.13, min: -180, max: 180, step: 0.1, group },
    { name: "UtcOffset", label: "Clock ahead of UTC (h)", type: "number", value: 0, min: -12, max: 14, step: 0.5, group },
  ];
}

export interface PlaceValues {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  /** hours the place's clock is ahead of UTC */
  readonly zone: number;
}

/** The place a study with placeFields is set to. */
export function placeOf(v: Values): PlaceValues {
  return { name: v.str("Place").trim(), latitude: v.num("Latitude"), longitude: v.num("Longitude"), zone: v.num("UtcOffset") };
}
