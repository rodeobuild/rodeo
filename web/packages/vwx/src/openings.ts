// What the parameters of a door or window say of one another, as Vectorworks keeps them.
//
// A Door or Window plug-in holds a size several times over (the leaf, the whole unit, the rough and the masonry opening,
// their areas and perimeters) and a door's kind twice: `Config`, the name it had until 2021, and `Configuration` with an
// operation. Rodeo reads one of each (building/doorWindowFields.ts). One changed without the others is a door that says it
// is two things, and Vectorworks draws the other one as soon as it is touched: a swing door became a barn door.
//
// Every rule here holds for each of the 49 doors and windows of the public files Vectorworks saved (2023, 2026 and 2027), and
// for 51 of private samples, custom windows among them (FORMAT.md, "Doors and windows"). What no such file shows is not
// written: see KINDS.

import type { RecordValue } from "./types.ts";

export interface FieldDefault {
  name: string;
  type: number;
  value: string | number | boolean;
}

export type OpeningKind = "Door" | "Window";

type Get = (field: string) => unknown;
type Values = Record<string, RecordValue>;

/**
 * A door's `Config` as `Configuration` says it, with the operation that goes with it where that is known. Not known, and so
 * left as they are: a pocket door's operation when it has two leaves, and the whole of Swing Double Acting, Swing Dutch,
 * Slider, Revolving, Opening and Cased Opening.
 */
const KINDS: Readonly<Record<string, readonly [configuration: string, field?: string, operation?: string]>> = {
  "Swing Simple": ["Swing", "SwingOperation", "Single"],
  "Swing Bi-part": ["Swing", "SwingOperation", "Bi-part"],
  "Barn Simple": ["Barn", "BarnOperation", "Inline"],
  "Barn Bypass": ["Barn", "BarnOperation", "Bypass"],
  "Bi-fold Simple": ["Folding", "FoldingOperation", "Bi-fold Single"],
  "Bi-fold Bi-part": ["Folding", "FoldingOperation", "Bi-fold Double Bi-part"],
  "Pocket Simple": ["Pocket"],
  "Pocket Bi-part": ["Pocket"],
  Overhead: ["Overhead"],
};
const CONFIGURATIONS: ReadonlySet<unknown> = new Set(Object.values(KINDS).map(([c]) => c));
const OPERATIONS: ReadonlySet<unknown> = new Set(Object.values(KINDS).flatMap(([, , o]) => (o ? [o] : [])));

const number = (get: Get, field: string): number => {
  const v = get(field);
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
};

/** A masonry opening is the rough opening made up to whole courses. */
const courses = (v: number, course: number): number => (course > 0 ? Math.ceil(v / course - 1e-9) * course : v);

/** A door's parameters that follow from the others, worked out; nothing for one with no leaf size. */
function doorValues(get: Get): Values {
  const out: Values = {};
  const kind = KINDS[String(get("Config"))];
  if (kind) {
    const [configuration, field, operation] = kind;
    const is = get("Configuration");
    // a configuration Rodeo has no name for is Vectorworks' own word on the door, whatever Config says
    if (is === configuration || is === "" || CONFIGURATIONS.has(is)) {
      out.Configuration = configuration;
      if (field && operation && (get(field) === "" || OPERATIONS.has(get(field)))) out[field] = operation;
    }
  }
  const [w, h, jamb, shim, course] = ["DoorWidth", "DoorHeight", "JambWidth", "ShimGap", "MasonMod"].map((f) => number(get, f));
  if (!(w > 0 && h > 0)) return out;
  out.ClearArea = w * h;
  out.ClearePerimater = 2 * (w + h);
  const reference = get("SizeReference");
  if (reference === "Leaf Size") [out.Width, out.Height] = [w, h];
  // how a transom adds to the height no file shows, nor what an opening with no door in it holds
  if (get("Transom") === true || get("Config") === "Opening") return out;
  const lights = get("SideLights") === true ? number(get, "LeftLiteWidth") + number(get, "RightLiteWidth") + 2 * number(get, "SLMullWidth") : 0;
  const [unitW, unitH] = [w + lights + 2 * jamb, h + jamb];
  const [roughW, roughH] = [unitW + 2 * shim, unitH + shim];
  if (reference === "Unit Size") [out.Width, out.Height] = [unitW, unitH];
  if (reference === "Rough Opening") [out.Width, out.Height] = [roughW, roughH];
  Object.assign(out, {
    ROWidth: roughW,
    ROHeight: roughH,
    MOWidth: courses(roughW, course),
    MOHeight: courses(roughH, course),
    RoughOpeningArea: roughW * roughH,
    RoughOpeningPerimater: 2 * (roughW + roughH),
    OverallArea: unitW * unitH,
    OverallPerimater: 2 * (unitW + unitH),
  });
  return out;
}

/** how many sashes one of a custom window's lists of sizes holds before it goes on in the next */
const LIST = 16;
/** a custom window's fixed pane in its three lists of operations */
const FIXED = { CustSashOp: "1", CustomSashConfiguration: "2", CustomSashOperation: "16" };

/** A window's parameters that follow from the others. */
function windowValues(get: Get): Values {
  const out: Values = {};
  const operation = get("SashOperation");
  const empty = operation === "Opening";
  if (typeof operation === "string" && operation !== "") {
    out.Configuration = operation;
    if (!empty) out.CustomSash = operation === "Custom";
  }
  const [jamb, shim, course, sash] = ["JambWidth", "ShimGap", "MasonMod", "SashWidth"].map((f) => number(get, f));
  // Rodeo's window is its whole unit; one measured by its rough opening has the gaps round it too
  const rough = get("SizeReference") === "Rough Opening" ? 2 * shim : 0;
  const [w, h] = [number(get, "Width") - rough, number(get, "Height") - rough];
  const [clearW, clearH] = [w - 2 * jamb, h - 2 * jamb];
  if (!(clearW > 0 && clearH > 0) || get("Transom") === true) return out;
  Object.assign(out, {
    OverallWidth: w,
    OverallHeight: h,
    RoughOpenWIdth: w + 2 * shim,
    RoughOpenHeight: h + 2 * shim,
    MasonOpenWIdth: courses(w + 2 * shim, course),
    MasonOpenHeight: courses(h + 2 * shim, course),
    RoughOpeningArea: (w + 2 * shim) * (h + 2 * shim),
    RoughOpeningPerimater: 2 * (w + h + 4 * shim),
    OverallArea: w * h,
    OverallPerimater: 2 * (w + h),
    ClearArea: empty ? 0 : clearW * clearH,
    ClearePerimater: empty ? 0 : 2 * (clearW + clearH),
  });
  if (!empty) Object.assign(out, { CustSashWidth: clearW, CustSashHeight: clearH });
  if (operation === "Casement") {
    const [glassW, glassH] = [clearW - 2 * sash, clearH - 2 * sash];
    if (glassW > 0 && glassH > 0) Object.assign(out, { NGA2: glassW * glassH, NGAPerimeter: 2 * (glassW + glassH), OperableSashLen: 2 * (clearW + clearH) });
  }
  if (operation === "Custom" && get("CustSashOpPopup") === "Fixed Glass") Object.assign(out, fixedPanes(get, clearW, clearH) ?? {});
  return out;
}

/**
 * The lists of a custom window: a value for each pane, by its columns and rows. The panes are fixed ones unless the lists
 * already say what each is, as Vectorworks' own do. Null where they don't fit.
 */
function fixedPanes(get: Get, clearW: number, clearH: number): Values | null {
  const [cols, rows] = [number(get, "Cols"), number(get, "Rows")];
  const panes = cols * rows;
  if (!(Number.isInteger(cols) && Number.isInteger(rows) && panes >= 1 && panes <= 4 * LIST)) return null;
  const mullion = number(get, "CustMullWidth");
  const [w, h] = [(clearW - (cols - 1) * mullion) / cols, (clearH - (rows - 1) * mullion) / rows];
  if (!(w > 0 && h > 0)) return null;
  const all = (value: string, n = panes): string => `${value};`.repeat(Math.max(0, n));
  const out: Values = {};
  ["", "2", "3", "4"].forEach((part, i) => {
    const n = Math.min(LIST, panes - i * LIST);
    out[`CustSashWdth${part}`] = all(w.toFixed(6), n);
    out[`CustSashHght${part}`] = all(h.toFixed(6), n);
  });
  const said = String(get("CustSashOp") ?? "");
  if (said.split(";").length - 1 === panes && said !== all(FIXED.CustSashOp)) return out;
  for (const [field, value] of Object.entries(FIXED)) out[field] = all(value);
  return Object.assign(out, {
    CustSashLock: all("false"),
    CustMuntins: all("false"),
    CustSashUnequal: all("false"),
    CustSashScaleFactor: all("0.250000"),
    CustSashSliderOp: all("0"),
    CustSashLouvers: all("false"),
    NGA2: panes * w * h,
    NGAPerimeter: panes * 2 * (w + h),
    OperableSashLen: 0,
  });
}

/** The parameters of a door or window that follow from the ones Rodeo reads, by name: what they are to hold for it to say one thing. */
export function openingValues(kind: OpeningKind, get: Get): Values {
  return kind === "Door" ? doorValues(get) : windowValues(get);
}

/** What of a door's or window's record `held` (its parameters by name) is to change for it to say one thing. */
export function openingChanges(kind: OpeningKind, held: Readonly<Record<string, RecordValue>>): Values {
  return Object.fromEntries(Object.entries(openingValues(kind, (f) => held[f])).filter(([f, v]) => Object.hasOwn(held, f) && typeof held[f] === typeof v && held[f] !== v));
}
