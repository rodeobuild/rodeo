// Colours a STEP file gives its styled items, read straight from the DATA section's text (no OpenCascade), and
// the conversion that turns occt-import-js's colours back into the file's own numbers. A STYLED_ITEM names a
// shape (a MANIFOLD_SOLID_BREP, an ADVANCED_FACE, ...) or a curve, and the styles it has; those lead through
// PRESENTATION_STYLE_ASSIGNMENT, SURFACE_STYLE_USAGE, SURFACE_SIDE_STYLE and the fill-area chain to a COLOUR_RGB
// or a DRAUGHTING_PRE_DEFINED_COLOUR. The reader follows the references to the first colour and gives the
// colour as the file wrote it. A complex instance (`#n=(A() B(...) STYLED_ITEM(...))`) holds each of its
// entities, so a styled item inside one is read too.
//
// occt-import-js gives each face's colour in linear light: it takes the file's numbers as sRGB and decodes them,
// so 0.827 comes out 0.65. srgbEncode undoes that, so import shows the colour the file says; the check
// (stepColours.check.ts) compares the two on the CAx-IF colour files.

/** One styled item: the entity it styles (its number, type and name), and the colour the file gives it (0..1, as written). */
export interface StyledColour {
  /** the number of the styled item's target, as in `#n` */
  readonly item: number;
  readonly itemType: string;
  readonly name: string;
  readonly color: readonly [number, number, number];
  /// an OVER_RIDING_STYLED_ITEM: it restyles one entity (a face) over the colour of the item it names
  readonly overriding: boolean;
}

/** One entity of an instance: its type and the text between its parentheses, strings kept. */
interface Sub {
  readonly type: string;
  readonly args: string;
}

/** The entities of an instance by number: a simple instance has one, a complex one has several. */
type Instances = Map<number, { subs: Sub[]; blank: string }[]>;

/** DRAUGHTING_PRE_DEFINED_COLOUR names, as STEP gives them, in 0..1. */
const NAMED: Record<string, [number, number, number]> = {
  black: [0, 0, 0],
  white: [1, 1, 1],
  red: [1, 0, 0],
  green: [0, 1, 0],
  blue: [0, 0, 1],
  yellow: [1, 1, 0],
  cyan: [0, 1, 1],
  magenta: [1, 0, 1],
};

/** A copy of text with each quoted string's inside blanked, so a quote's ';' or '#' or '(' can't be read as syntax. */
const blankStrings = (s: string): string => s.replace(/'(?:[^']|'')*'/g, (q) => "'" + " ".repeat(Math.max(0, q.length - 2)) + "'");

/**
 * The type name before the "(" at i: what /([A-Z][A-Z0-9_]*)\s*$/ finds in the text before i, scanned back from i (a
 * long body with many entities is not searched again for each one).
 */
function typeBefore(blank: string, i: number): string | null {
  let k = i;
  while (k > 0 && /\s/.test(blank[k - 1] as string)) k--;
  let p = k;
  while (p > 0 && /[A-Z0-9_]/.test(blank[p - 1] as string)) p--;
  while (p < k && !/[A-Z]/.test(blank[p] as string)) p++;
  return p < k ? blank.slice(p, k) : null;
}

/** The entities of an instance's body: `TYPE(args)`, or `(TYPE(args) TYPE2(args) ...)` for a complex instance. */
function subsOf(body: string): { subs: Sub[]; blank: string } {
  const blank = blankStrings(body);
  const base = blank.trimStart().startsWith("(") ? 1 : 0;
  const subs: Sub[] = [];
  const open: { type: string; start: number; depth: number }[] = [];
  let depth = 0;
  for (let i = 0; i < blank.length; i++) {
    const c = blank[i];
    if (c === "(") {
      if (depth === base) {
        const type = typeBefore(blank, i);
        if (type !== null) open.push({ type, start: i + 1, depth });
      }
      depth++;
    } else if (c === ")") {
      depth--;
      const top = open[open.length - 1];
      if (top && top.depth === depth) {
        open.pop();
        subs.push({ type: top.type, args: body.slice(top.start, i) });
      }
    }
  }
  return { subs, blank };
}

/** Every instance of a file's DATA section, by number. */
function instancesOf(text: string): Instances {
  const out: Instances = new Map();
  const start = text.search(/^DATA\s*;/m);
  if (start < 0) return out;
  const end = text.indexOf("ENDSEC;", start);
  const data = text.slice(start, end < 0 ? undefined : end);
  // statements end at a semicolon outside a string
  const blanked = blankStrings(data);
  // a head with no ";" after it has none after any later head either, so the search ends there
  const re = /#(\d+)\s*=\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(blanked)) !== null) {
    const semi = blanked.indexOf(";", re.lastIndex);
    if (semi < 0) break;
    const id = Number(m[1]);
    const body = data.slice(m.index + m[0].indexOf("=") + 1, semi).trim();
    re.lastIndex = semi + 1;
    const parsed = subsOf(body);
    if (parsed.subs.length > 0) out.set(id, [parsed]);
  }
  return out;
}

/** The `#n` references in a text (strings are blanked by the caller). */
const refsIn = (text: string): number[] => [...text.matchAll(/#(\d+)/g)].map((r) => Number(r[1]));

/**
 * The first colour reached from an instance through its references, or null. A search visits at most its budget of
 * instances: a shared reference nested eight deep fans out, so a search past the budget gives up.
 */
function colourFrom(id: number, all: Instances, depth: number, budget: { left: number }): [number, number, number] | null {
  if (depth > 8 || budget.left <= 0) return null;
  budget.left--;
  const parts = all.get(id);
  if (!parts) return null;
  for (const part of parts)
    for (const sub of part.subs) {
      if (sub.type === "COLOUR_RGB") {
        const nums = /,\s*([-+0-9.Ee]+)\s*,\s*([-+0-9.Ee]+)\s*,\s*([-+0-9.Ee]+)\s*$/.exec(blankStrings(sub.args));
        if (nums) return [Number(nums[1]), Number(nums[2]), Number(nums[3])];
      }
      if (sub.type === "DRAUGHTING_PRE_DEFINED_COLOUR") {
        const name = /'([^']*)'/.exec(sub.args)?.[1]?.toLowerCase() ?? "";
        if (Object.hasOwn(NAMED, name)) return NAMED[name] as [number, number, number];
      }
    }
  for (const part of parts)
    for (const sub of part.subs) {
      for (const r of refsIn(blankStrings(sub.args))) {
        const c = colourFrom(r, all, depth + 1, budget);
        if (c) return c;
      }
    }
  return null;
}

/**
 * The colour of every styled item in a STEP file's text that reaches a colour, in file order: a STYLED_ITEM, or an
 * OVER_RIDING_STYLED_ITEM, which restyles one face of a body that a STYLED_ITEM already styles. Their argument
 * lists are the same: a name, the styles in a parenthesised list, then the styled entity. A styled item of no
 * colour is left out.
 */
export function styledColours(text: string): StyledColour[] {
  const all = instancesOf(text);
  const out: StyledColour[] = [];
  for (const [, parts] of all) {
    for (const part of parts)
      for (const sub of part.subs) {
        if (sub.type !== "STYLED_ITEM" && sub.type !== "OVER_RIDING_STYLED_ITEM") continue;
        const blank = blankStrings(sub.args);
        // the styles: the references in the first parenthesised list; the item: the first reference after it
        const open = blank.indexOf("(");
        if (open < 0) continue;
        let depth = 0;
        let close = -1;
        for (let i = open; i < blank.length && close < 0; i++) {
          if (blank[i] === "(") depth++;
          else if (blank[i] === ")" && --depth === 0) close = i;
        }
        if (close < 0) continue;
        const styles = refsIn(blank.slice(open, close));
        const item = refsIn(blank.slice(close))[0];
        if (item === undefined) continue;
        // the first of its styles that leads to a colour
        let color: [number, number, number] | null = null;
        for (const r of styles) {
          color = colourFrom(r, all, 0, { left: 8 * all.size + 1024 });
          if (color) break;
        }
        if (!color) continue;
        const targetSub = all.get(item)?.[0]?.subs[0];
        const name = targetSub ? /'((?:[^']|'')*)'/.exec(targetSub.args)?.[1]?.replace(/''/g, "'") ?? "" : "";
        out.push({ item, itemType: targetSub?.type ?? "", name, color, overriding: sub.type === "OVER_RIDING_STYLED_ITEM" });
      }
  }
  return out;
}

/**
 * The sRGB value of a linear-light channel: the inverse of the sRGB transfer function, which occt-import-js
 * applies to a file's colours. Values outside 0..1 are clamped first.
 */
export function srgbEncode(linear: number): number {
  const c = Math.min(1, Math.max(0, linear));
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
