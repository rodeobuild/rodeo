// Tool preferences: the dialog the mode bar's Preferences button opens, as each
// Vectorworks tool has one. A tool lists its settings as fields; lengths are
// shown and typed in the document's units and come back in millimetres (a length
// left as shown comes back exactly as it was, not rounded to what was shown).

import { h } from "./dom.ts";
import { showDialog } from "./menubar.ts";
import { ownLayout } from "./ownLayout.ts";
import { screenTip } from "./screenTips.ts";
import { store } from "./state.ts";
import { formatLengthValue, lengthSuffix, parseLength } from "@rodeo.build/vwx/units";

/** a choice with a name longer than this many characters is a wide one: a narrow field would cut it off */
const PHRASE = 13;

interface FieldBase {
  readonly key: string;
  readonly label: string;
  /** shown only while the choice `key` is at `is`; hidden, it keeps the value it came with and isn't checked */
  readonly shownIf?: { readonly key: string; readonly is: string };
}

/** A length greater than 0 (or 0 too, with `zero`; any, with `signed`), in mm. */
interface LengthField extends FieldBase {
  readonly kind: "length";
  readonly value: number;
  readonly zero?: boolean;
  readonly signed?: boolean;
}

/** A plain number from `min` to `max`. */
interface NumberField extends FieldBase {
  readonly kind: "number";
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly integer?: boolean;
  readonly unit?: string;
}

interface CheckField extends FieldBase {
  readonly kind: "check";
  readonly value: boolean;
}

/** Text, empty allowed: a marker's number or a label. */
interface TextField extends FieldBase {
  readonly kind: "text";
  readonly value: string;
  /** what an empty field stands for, shown in it faintly */
  readonly placeholder?: string;
}

interface ChoiceField extends FieldBase {
  readonly kind: "choice";
  /** for long option names; a choice with one option is shown disabled */
  readonly wide?: boolean;
  /** why it is shown disabled, as a screen tip on its row: what to do first ("Make a dashed line type first") */
  readonly why?: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

/** A colour, #rrggbb, read back with choice(). */
interface ColorField extends FieldBase {
  readonly kind: "color";
  readonly value: string;
}

/** A heading over the fields after it, up to the next heading: a group of fields. It holds no value. */
interface HeadingField extends FieldBase {
  readonly kind: "heading";
}

/** How a preferences dialog is laid out. `columns`: its groups side by side on a wide screen, so a long form needs no scrolling. */
export interface PrefOptions {
  readonly columns?: boolean;
}

export type PrefField = LengthField | NumberField | CheckField | TextField | ChoiceField | ColorField | HeadingField;

/** The values a preferences dialog returned, by field key. */
export interface PrefValues {
  num(key: string): number;
  flag(key: string): boolean;
  /** a choice's value or a text field's text */
  choice(key: string): string;
}

type Read = { readonly value: number | boolean | string } | { readonly error: string; readonly focus: HTMLElement };

/**
 * Opens `title`'s preferences with `fields`; resolves to the values entered, or null when cancelled.
 * A heading starts a group: its fields sit under it, and a group's heading is a hairline's width apart from the one before.
 */
export async function toolPrefs(
  title: string,
  fields: readonly PrefField[],
  note?: string | ((v: PrefValues) => string),
  opts: PrefOptions = {},
): Promise<PrefValues | null> {
  const units = store.session?.doc.info.units;
  // every field's row, for the note to follow as they change
  const rows: HTMLElement[] = [];
  // what the box shows: each group's heading and fields together, or a field before any heading alone
  const body: HTMLElement[] = [];
  let group: HTMLElement | null = null;
  const rowOf = new Map<string, HTMLElement>();
  let key = "";
  const place = (row: HTMLElement): void => {
    rows.push(row);
    rowOf.set(key, row);
    if (group) group.append(row);
    else body.push(row);
  };
  const reads = new Map<string, () => Read>();
  for (const f of fields) {
    key = f.key;
    if (f.kind === "heading") {
      group = h("div", { cls: "menu-dialog-group-box" }, h("div", { cls: "menu-dialog-title menu-dialog-heading menu-dialog-group", text: f.label }));
      body.push(group);
      continue;
    }
    if (f.kind === "check") {
      const input = h("input", { checked: f.value, attrs: { type: "checkbox" } });
      place(h("label", { cls: "menu-dialog-check" }, input, f.label));
      reads.set(f.key, () => ({ value: input.checked }));
      continue;
    }
    if (f.kind === "choice") {
      const select = h(
        "select",
        { cls: `menu-dialog-input menu-dialog-select${f.wide || (ownLayout() && f.options.some((o) => o.label.length > PHRASE)) ? " wide" : ""}`, attrs: { "aria-label": f.label } },
        ...f.options.map((o) => h("option", { value: o.value, text: o.label })),
      );
      select.value = f.value;
      // one option is shown, not offered: the person sees which one they get
      select.disabled = f.options.length === 1;
      const row = field(f.label, select, "");
      // a reason for the grey: a tip on the row, so hovering the label says what to do
      if (ownLayout() && select.disabled && f.why) screenTip(row, () => ({ title: f.why ?? "" }));
      place(row);
      reads.set(f.key, () => ({ value: select.value }));
      continue;
    }
    if (f.kind === "color") {
      const input = h("input", { cls: "menu-dialog-input", value: f.value, attrs: { type: "color", "aria-label": f.label, style: "width: 64px; padding: 2px" } });
      place(field(f.label, input, ""));
      reads.set(f.key, () => ({ value: input.value }));
      continue;
    }
    if (f.kind === "text") {
      // a name is typed in full: on a finger it takes the choice lists' width (touch.css)
      const input = h("input", { cls: "menu-dialog-input prefs-text", value: f.value, attrs: { type: "text", "aria-label": f.label, ...(f.placeholder ? { placeholder: f.placeholder } : {}) } });
      place(field(f.label, input, ""));
      reads.set(f.key, () => ({ value: input.value.trim() }));
      continue;
    }
    const shown = f.kind === "length" ? formatLengthValue(f.value, units) : String(f.value);
    const input = h("input", { cls: "menu-dialog-input", value: shown, attrs: { type: "text", inputmode: "decimal", "aria-label": f.label } });
    place(field(f.label, input, f.kind === "length" ? lengthSuffix(units) : (f.unit ?? "")));
    reads.set(f.key, () => (f.kind === "length" ? (input.value === shown ? { value: f.value } : readLength(f, input, units)) : readNumber(f, input)));
  }
  for (const f of fields) {
    if (!f.shownIf) continue;
    const { is } = f.shownIf;
    const by = rowOf.get(f.shownIf.key)?.querySelector("select");
    const row = rowOf.get(f.key);
    const read = reads.get(f.key);
    if (!by || !row || !read || f.kind === "heading") continue;
    const follow = (): void => void (row.style.display = by.value === is ? "" : "none");
    by.addEventListener("change", follow);
    follow();
    reads.set(f.key, () => (by.value === is ? read() : { value: f.value }));
  }
  // in Rodeo's own layout a long form's groups sit side by side on a wide screen (frameDialogs.css)
  // (the note flows with the groups, so the columns end level and the box keeps to the window)
  const columns = opts.columns && ownLayout() && body.length > 1;
  const asValues = (values: Map<string, number | boolean | string>): PrefValues => ({
    num: (key) => Number(values.get(key)),
    flag: (key) => values.get(key) === true,
    choice: (key) => String(values.get(key) ?? ""),
  });
  const noteEl = note ? h("p", { cls: "muted", text: typeof note === "string" ? note : "" }) : null;
  if (typeof note === "function" && noteEl) {
    // a note worked out from the fields follows them as they change
    const refresh = (): void => {
      const out = new Map<string, number | boolean | string>();
      for (const [key, read] of reads) {
        const r = read();
        if ("error" in r) return;
        out.set(key, r.value);
      }
      noteEl.textContent = note(asValues(out));
    };
    refresh();
    for (const r of rows) {
      r.addEventListener("input", refresh);
      r.addEventListener("change", refresh);
    }
  }
  const values = await showDialog<Map<string, number | boolean | string>>({
    title,
    // the button says what it does where the title does ("Export DXF")
    okLabel: ownLayout() && title.startsWith("Export ") ? "Export" : "OK",
    cls: columns ? "tp-cols" : undefined,
    body: columns ? [h("div", { cls: "menu-dialog-cols" }, ...body, ...(noteEl ? [noteEl] : []))] : [...body, noteEl].filter((r): r is HTMLElement => r !== null),
    check: () => {
      const out = new Map<string, number | boolean | string>();
      for (const [key, read] of reads) {
        const r = read();
        if ("error" in r) return r;
        out.set(key, r.value);
      }
      return { value: out };
    },
  });
  if (!values) return null;
  return asValues(values);
}

/**
 * A group of a dialog's fields under its heading, for a dialog built by hand (frameDialogs.css draws the hairline
 * and gaps). In a Work Like layout the group is a plain box with no heading: those layouts keep their own words.
 */
export function dialogGroup(title: string, ...kids: Node[]): HTMLElement {
  if (!ownLayout() || title === "") return h("div", { cls: "menu-dialog-group-box" }, ...kids);
  return h("div", { cls: "menu-dialog-group-box" }, h("div", { cls: "menu-dialog-title menu-dialog-heading menu-dialog-group", text: title }), ...kids);
}

function field(label: string, input: HTMLElement, unit: string): HTMLElement {
  return h(
    "label",
    { cls: "menu-dialog-field" },
    h("span", { cls: "menu-dialog-label", text: label }),
    input,
    unit ? h("span", { cls: "menu-dialog-unit", text: unit }) : null,
  );
}

function readLength(f: LengthField, input: HTMLInputElement, units: string | undefined): Read {
  const mm = parseLength(input.value, units);
  if (mm !== null && (mm > 0 || (f.zero && mm === 0) || f.signed)) return { value: mm };
  return { error: `${f.label}: enter a length${f.signed ? "" : f.zero ? " of 0 or more" : " greater than 0"}.`, focus: input };
}

function readNumber(f: NumberField, input: HTMLInputElement): Read {
  const text = input.value.trim().replace(",", ".");
  const n = Number(text);
  const ok = text !== "" && Number.isFinite(n) && n >= f.min && n <= f.max && (!f.integer || Number.isInteger(n));
  if (ok) return { value: n };
  const what = f.integer ? "a whole number" : "a number";
  return { error: `${f.label}: enter ${what} from ${f.min} to ${f.max}.`, focus: input };
}
