// The PMI of a STEP file, read from its text (no OpenCascade). Graphical PMI (AP242's annotations: a
// TESSELLATED_ANNOTATION_OCCURRENCE, or an ANNOTATION_CURVE_OCCURRENCE, of TESSELLATED_CURVE_SETs or POLYLINEs) comes in
// as 3D polylines, tagged with the name of the annotation plane it is drawn on, else "PMI". The triangulated surfaces of
// an annotation (COMPLEX_TRIANGULATED_SURFACE_SET, TRIANGULATED_SURFACE_SET: a datum's or a dimension's arrow) come in as
// triangles on the same class. Values come in as data (Object Info sets, through a part's extras): a GEOMETRIC_TOLERANCE's
// name, kind, value and datums, a DIMENSIONAL_SIZE's or DIMENSIONAL_LOCATION's value (its SHAPE_DIMENSION_REPRESENTATION),
// a PROPERTY_DEFINITION's measures (e.g. the "pmi validation property" areas). Each length is in millimetres, from the
// unit its own measure names (an inch measure is converted). A product is found through the shape it is on: a
// PRODUCT_DEFINITION, its shape, or a SHAPE_ASPECT's of_shape. See docs/formats/step.md for what is not read.

import type { MeshLine } from "@rodeo.build/format";
import type { Property } from "@rodeo.build/vwx/building";
import { refsOf, stringsOf, type Statement, type StepLayers } from "./stepLayers.ts";
import { linesOf, subsOf, surfaceTriangles, tessContext, TESSELLATED_SURFACE, valuesOf, type Ref, type TessContext } from "./stepTessellated.ts";
import { productNameOfDefinition } from "./stepAssembly.ts";

/** The entities that are a graphical PMI annotation: each draws polylines through its item. */
export const OCCURRENCES: ReadonlySet<string> = new Set(["TESSELLATED_ANNOTATION_OCCURRENCE", "ANNOTATION_OCCURRENCE", "ANNOTATION_CURVE_OCCURRENCE", "ANNOTATION_FILL_AREA_OCCURRENCE"]);

/** The sets an annotation's surfaces and lines are held in, between the occurrence and the surface set itself. */
const HOLDERS = new Set(["TESSELLATED_GEOMETRIC_SET", "GEOMETRIC_SET", "GEOMETRIC_CURVE_SET"]);

/** The tag of a PMI line that its annotation plane gives no name to. */
const PMI_TAG = "PMI";

/**
 * The set a product's tolerances and dimensions (and its other properties) are kept in. Not "PMI": the import's PMI
 * class and group have that name, and a drawing's classes, groups and record formats share their names.
 */
const PMI_SET = "Tolerances and dimensions";

/** The sets a product's PMI values are kept in, by name (the Object Info sets a part shows). */
export type PmiSets = Record<string, Property[]>;

/** A triangulated surface of an annotation: its triangles in millimetres (nine numbers each), the annotation's name, the tag it is on. */
export interface PmiSurface {
  readonly tag: string;
  readonly name: string;
  readonly triangles: number[][];
  /** the entity number of the annotation occurrence it is drawn for (the file's own, the same in every batch) */
  readonly occurrence: number;
}

/** A polyline of an annotation, with the entity number of the annotation occurrence it is drawn for. */
export type PmiLine = MeshLine & { readonly occurrence: number };

/** Millimetres per SI unit prefix, as the AP242 SI_UNIT names it ($ is no prefix: a metre). */
const MM_PER_PREFIX: Record<string, number> = { $: 1000, ".MILLI.": 1, ".CENTI.": 10, ".DECI.": 100, ".KILO.": 1e6, ".MICRO.": 0.001, ".NANO.": 1e-6 };

/** The planes each annotation is drawn on, by the annotation's entity number: the ANNOTATION_PLANE's name, followed through its callouts (three levels). */
export function annotationPlanesOf(ents: StepLayers["ents"]): Map<number, string> {
  const planeOf = new Map<number, string>();
  for (const e of ents.values()) {
    if (e.type !== "ANNOTATION_PLANE") continue;
    const name = stringsOf(e.args)[0] ?? "";
    if (!name) continue;
    const seen = new Set<number>();
    const visit = (id: number, depth: number): void => {
      if (depth > 3 || seen.has(id)) return;
      seen.add(id);
      const x = ents.get(id);
      if (!x) return;
      if (OCCURRENCES.has(x.type)) {
        if (!planeOf.has(id)) planeOf.set(id, name);
        return;
      }
      for (const r of refsOf(x.args)) visit(r, depth + 1);
    };
    for (const r of refsOf(e.args)) visit(r, 0);
  }
  return planeOf;
}

/**
 * The graphical PMI of a file: each annotation's polylines in millimetres, in the file's frame, tagged with the name of the
 * ANNOTATION_PLANE it is drawn on (the planes' callouts are followed to the annotation), else "PMI".
 */
export function graphicalPmiOf(layers: StepLayers, ctxSkipped: Record<string, number>): PmiLine[] {
  const { ents } = layers;
  const ctx = tessContext(ents, layers.mmPerUnit ?? 1);
  const planeOf = annotationPlanesOf(ents);
  const lines: PmiLine[] = [];
  for (const [id, e] of ents) {
    if (!OCCURRENCES.has(e.type)) continue;
    const tag = planeOf.get(id) ?? PMI_TAG;
    for (const points of linesOf(ctx, id)) lines.push({ points, closed: false, tag, occurrence: id });
  }
  for (const [k, n] of Object.entries(ctx.skipped)) ctxSkipped[k] = (ctxSkipped[k] ?? 0) + n;
  return lines;
}

/**
 * The triangulated surfaces of a file's annotations, each with the plane its annotation is drawn on (or "PMI") and the
 * annotation's name. A surface set is reached from its annotation through the sets that hold it (followed to a depth of
 * 4); a surface no annotation holds is counted in `skipped` as "triangulated surface not on an annotation".
 */
export function graphicalPmiSurfacesOf(layers: StepLayers, ctxSkipped: Record<string, number>): PmiSurface[] {
  const { ents } = layers;
  const ctx: TessContext = tessContext(ents, layers.mmPerUnit ?? 1);
  const planeOf = annotationPlanesOf(ents);
  const out: PmiSurface[] = [];
  const seen = new Set<number>();
  for (const [id, e] of ents) {
    if (!OCCURRENCES.has(e.type)) continue;
    const tag = planeOf.get(id) ?? PMI_TAG;
    const name = stringsOf(e.args)[0] ?? "";
    const visit = (x: number, depth: number): void => {
      if (depth > 4) return;
      const s = ents.get(x);
      if (!s) return;
      if (TESSELLATED_SURFACE.has(s.type)) {
        if (seen.has(x)) return;
        seen.add(x);
        const triangles = surfaceTriangles(ctx, x) ?? [];
        if (triangles.length > 0) out.push({ tag, name, triangles, occurrence: id });
        return;
      }
      // a holder may be a complex instance (a REPOSITIONED_TESSELLATED_ITEM with its TESSELLATED_GEOMETRIC_SET): its holders are followed
      const kids = s.type === "" ? subsOf(s.args) : [s];
      for (const k of kids) if (HOLDERS.has(k.type)) for (const r of refsOf(k.args)) visit(r, depth + 1);
    };
    for (const r of refsOf(e.args)) visit(r, 0);
  }
  for (const [id, e] of ents) if (TESSELLATED_SURFACE.has(e.type) && !seen.has(id)) ctxSkipped["triangulated surface not on an annotation"] = (ctxSkipped["triangulated surface not on an annotation"] ?? 0) + 1;
  for (const [k, n] of Object.entries(ctx.skipped)) ctxSkipped[k] = (ctxSkipped[k] ?? 0) + n;
  return out;
}

/** The entities of a file's DATA as simple instances: a complex instance's entities are each one of them. */
export function simpleEntities(layers: StepLayers): Statement[] {
  const out: Statement[] = [];
  for (const e of layers.ents.values()) {
    if (e.type !== "") out.push(e);
    else out.push(...subsOf(e.args));
  }
  return out;
}

/**
 * The key a product's PMI sets are kept under: its name, or, when it has none, its PRODUCT_DEFINITION's entity number
 * (`#12`), so two unnamed products (NIST's FTC 9 has four, all named "") keep their own values. step.ts looks a part's sets
 * up with the same key, from the definition its solid belongs to.
 */
export function pmiKeyOf(name: string, definition: number): string {
  return name !== "" ? name : `#${definition}`;
}

/** The product definition a definition or shape stands for, with its product's name ("" when it has none): a PRODUCT_DEFINITION, a PRODUCT_DEFINITION_SHAPE's, or a SHAPE_ASPECT's of_shape's. */
export function productOf(layers: StepLayers, id: number, depth = 0): { definition: number; name: string } | null {
  const e = layers.ents.get(id);
  if (!e || depth > 2) return null;
  if (e.type === "PRODUCT_DEFINITION") return { definition: id, name: productNameOfDefinition(layers.ents, id) ?? "" };
  if (e.type === "PRODUCT_DEFINITION_SHAPE") {
    const d = refsOf(e.args)[0];
    return d === undefined || layers.ents.get(d)?.type !== "PRODUCT_DEFINITION" ? null : { definition: d, name: productNameOfDefinition(layers.ents, d) ?? "" };
  }
  // a shape aspect (a datum, a datum target, a feature) is on the shape its of_shape names
  if (/SHAPE_ASPECT$|_FEATURE$|^DATUM$|DATUM_TARGET/.test(e.type)) {
    const of = refsOf(e.args)[0];
    return of === undefined ? null : productOf(layers, of, depth + 1);
  }
  // a tolerance or dimension (a simple one, or one inside a complex instance) is on the shape aspect it names: a property can be on one
  for (const k of e.type === "" ? subsOf(e.args) : [e]) {
    const v = valuesOf(k.args);
    const tolerance = k.type === "GEOMETRIC_TOLERANCE" || /_TOLERANCE$/.test(k.type);
    const at = tolerance ? v[3] : k.type === "DIMENSIONAL_SIZE" ? v[0] : k.type === "DIMENSIONAL_LOCATION" ? v[2] : undefined;
    const target = typeof at === "object" && at !== null && !Array.isArray(at) && "ref" in at ? (at as Ref).ref : undefined;
    if (target !== undefined) return productOf(layers, target, depth + 1);
  }
  return null;
}

/** A measure's value in the file's units as an Object Info property: lengths, areas and volumes in millimetres, angles in degrees. */
export function measureProperty(name: string, measure: string, scale: number): Property | null {
  const m = /([A-Z_]+_MEASURE)\(\s*([-+0-9.Ee]+)\s*\)/.exec(measure);
  if (!m) return null;
  const v = Number(m[2]);
  if (!Number.isFinite(v)) return null;
  switch (m[1]) {
    case "LENGTH_MEASURE":
      return { name, kind: "length", value: v * scale };
    case "AREA_MEASURE":
      return { name, kind: "area", value: v * scale * scale };
    case "VOLUME_MEASURE":
      return { name, kind: "volume", value: v * scale * scale * scale };
    case "PLANE_ANGLE_MEASURE":
      return { name, kind: "angle", value: (v * 180) / Math.PI };
    default:
      return { name, kind: "number", value: v };
  }
}

/** A measure with a unit as the file gives it: its type (LENGTH_MEASURE, ...), its value in that unit, the unit's entity number, and the item's name. */
interface Measure {
  readonly type: string;
  readonly value: number;
  readonly unit: number | undefined;
  readonly name: string;
}

/**
 * The MEASURE_WITH_UNIT of an entity (a simple LENGTH_MEASURE_WITH_UNIT, or a complex instance holding a MEASURE_WITH_UNIT), or
 * null when it has none. The name is the item's own (REPRESENTATION_ITEM's), "" when it has none.
 */
export function measureOf(ents: StepLayers["ents"], id: number): Measure | null {
  const e = ents.get(id);
  if (!e) return null;
  const parts = e.type === "" ? subsOf(e.args) : [e];
  const wu = parts.find((p) => p.type === "MEASURE_WITH_UNIT") ?? parts.find((p) => /_MEASURE_WITH_UNIT$/.test(p.type));
  if (!wu) return null;
  const m = /([A-Z_]+_MEASURE)\(\s*([-+0-9.Ee]+)\s*\)/.exec(wu.args);
  if (!m) return null;
  const value = Number(m[2]);
  if (!Number.isFinite(value)) return null;
  return { type: m[1] ?? "", value, unit: refsOf(wu.args)[0], name: stringsOf(e.args)[0] ?? "" };
}

/**
 * Millimetres per unit of a unit entity: an SI metre with its prefix, or a CONVERSION_BASED_UNIT (an inch) times the length
 * its conversion factor measures in its own unit. Null when the unit is none of these (a non-metric unit with no factor).
 */
export function mmPerUnitOf(ents: StepLayers["ents"], id: number, depth = 0): number | null {
  if (depth > 3) return null;
  const e = ents.get(id);
  if (!e) return null;
  const parts = e.type === "" ? subsOf(e.args) : [e];
  const conv = parts.find((p) => p.type === "CONVERSION_BASED_UNIT");
  if (conv) {
    const factor = measureOf(ents, refsOf(conv.args)[0] ?? -1);
    if (!factor || !/(^|_)LENGTH_MEASURE$/.test(factor.type) || factor.unit === undefined) return null;
    const base = mmPerUnitOf(ents, factor.unit, depth + 1);
    return base === null ? null : factor.value * base;
  }
  const si = parts.find((p) => p.type === "SI_UNIT");
  if (!si) return null;
  const prefix = /^(\$|\.[A-Z]+\.)\s*,\s*\.METRE\.$/.exec(si.args.trim());
  return prefix ? (MM_PER_PREFIX[prefix[1] ?? ""] ?? null) : null;
}

/**
 * A length measure as an Object Info length in millimetres, in the unit the measure names; a measure with no unit uses the
 * file's length unit. Null when its unit is not one mmPerUnitOf reads, or the measure is not a length.
 */
export function lengthOf(ents: StepLayers["ents"], m: Measure, fileScale: number, name: string): Property | null {
  // a length measure, or one of its subtypes (POSITIVE_LENGTH_MEASURE, as a tolerance's magnitude often is)
  if (!/(^|_)LENGTH_MEASURE$/.test(m.type)) return null;
  const mm = m.unit === undefined ? fileScale : mmPerUnitOf(ents, m.unit);
  if (mm === null) return null;
  return { name, kind: "length", value: Math.round(m.value * mm * 1e9) / 1e9 };
}

/** The datums a datum reference (a DATUM, a DATUM_REFERENCE_COMPARTMENT, a DATUM_SYSTEM) names, by their identification letters in order. */
export function datumsOf(ents: StepLayers["ents"], id: number, depth = 0): string[] {
  if (depth > 3) return [];
  const e = ents.get(id);
  if (!e) return [];
  if (e.type === "DATUM") {
    const letter = stringsOf(e.args).at(-1) ?? "";
    return letter === "" ? [] : [letter];
  }
  if (!/DATUM_SYSTEM$|DATUM_REFERENCE/.test(e.type)) return [];
  return refsOf(e.args).flatMap((r) => datumsOf(ents, r, depth + 1));
}

/** The kind of a geometric tolerance: its subtype's name, as the file writes it (POSITION_TOLERANCE gives "position"). */
export function toleranceKindOf(subs: readonly Statement[]): string | null {
  const sub = subs.find((s) => /_TOLERANCE$/.test(s.type) && !/GEOMETRIC_TOLERANCE$/.test(s.type));
  return sub ? sub.type.replace(/_TOLERANCE$/, "").replace(/_/g, " ").toLowerCase() : null;
}

/** The symbols of a tolerance's modifiers (Ⓜ, Ⓛ, F, T, SEP), in the order the file gives them; unknown modifier names are counted, not guessed. */
const MODIFIER_SYMBOL: Record<string, string> = {
  MAXIMUM_MATERIAL_REQUIREMENT: "Ⓜ",
  LEAST_MATERIAL_REQUIREMENT: "Ⓛ",
  FREE_STATE: "F",
  TANGENT_PLANE: "T",
  SEPARATE_REQUIREMENT: "SEP",
};

export function modifiersOf(sub: Statement | undefined): { symbols: string[]; unread: number } {
  if (!sub) return { symbols: [], unread: 0 };
  // the modifiers are the enumerations after the name and description strings (those are quoted, so they are taken out first)
  const enums = [...sub.args.replace(/'[^']*'/g, "").matchAll(/\.([A-Z_]+)\./g)].map((m) => m[1] ?? "");
  const symbols: string[] = [];
  let unread = 0;
  for (const name of enums) {
    const symbol = MODIFIER_SYMBOL[name];
    if (symbol === undefined) unread += 1;
    else symbols.push(symbol);
  }
  return { symbols, unread };
}

/** A number as a signed string for a plus-minus limit: "+0.1", "−0.05" (a true minus sign), "+0" for zero. */
export function signedOf(n: number): string {
  const digits = String(Math.round(Math.abs(n) * 1e6) / 1e6);
  return n < 0 ? `−${digits}` : `+${digits}`;
}

/**
 * The limits of a PLUS_MINUS_TOLERANCE, as text: a TOLERANCE_VALUE(lower, upper) of two lengths becomes "+upper/−lower" in
 * millimetres ("+0.1/−0.05"); a LIMITS_AND_FITS(form, zone, grade, source) becomes "fit" and its non-empty strings ("fit G6 hole").
 * Null when the range is neither, or a length is not read.
 */
export function plusMinusTextOf(layers: StepLayers, range: number, scale: number): string | null {
  const { ents } = layers;
  const e = ents.get(range);
  if (!e) return null;
  const parts = e.type === "" ? subsOf(e.args) : [e];
  const fit = parts.find((p) => p.type === "LIMITS_AND_FITS");
  if (fit) {
    // a fit is written as a drawing writes it: the form variance and the grade run together when the grade is a number ("G" and "6" are "G6"),
    // then the zone variance, then the source; the strings are taken in the entity's order
    const [form = "", zone = "", grade = "", source = ""] = stringsOf(fit.args);
    const formGrade = /^\d+$/.test(grade) ? `${form}${grade}` : [form, grade].filter((x) => x !== "").join(" ");
    const text = [formGrade, zone, source].filter((x) => x !== "").join(" ");
    return text === "" ? null : `fit ${text}`;
  }
  const tv = parts.find((p) => p.type === "TOLERANCE_VALUE");
  if (!tv) return null;
  const [lo, hi] = refsOf(tv.args);
  const lower = lo === undefined ? null : measureOf(ents, lo);
  const upper = hi === undefined ? null : measureOf(ents, hi);
  const lp = lower ? lengthOf(ents, lower, scale, "") : null;
  const up = upper ? lengthOf(ents, upper, scale, "") : null;
  if (!lp || !up) return null;
  return `${signedOf(up.value as number)}/${signedOf(lp.value as number)}`;
}

/** A length property's value as text in millimetres ("0.2032 mm"), or null when there is none. */
export function mmText(p: Property | null): string | null {
  return p && typeof p.value === "number" ? `${Math.round(p.value * 1e6) / 1e6} mm` : null;
}

/**
 * The PMI values of a file as Object Info sets, by the product each belongs to. A PROPERTY_DEFINITION's measures (through its
 * PROPERTY_DEFINITION_REPRESENTATION) go to "Validation properties" when the definition is the validation one, else to "Tolerances and dimensions".
 * Each GEOMETRIC_TOLERANCE is one numbered line, "Tolerance N": its name, kind, value in mm, modifiers and datums ("Position.9:
 * position 0.2032 mm Ⓜ | A|B"); each DIMENSIONAL_SIZE or DIMENSIONAL_LOCATION is "Dimension N": its name, the lengths of its
 * SHAPE_DIMENSION_REPRESENTATION in mm and its plus-minus limits ("diameter: 25.4 mm +0.1/−0.05"). The sets are keyed by product (pmiKeyOf).
 * What could not be placed or read is counted in `skipped`.
 */
export function pmiSetsOf(layers: StepLayers, skipped: Record<string, number>): Map<string, PmiSets> {
  const out = new Map<string, PmiSets>();
  const count = (reason: string): void => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  };
  const put = (product: string, set: string, prop: Property): void => {
    const sets = out.get(product) ?? {};
    sets[set] = [...(sets[set] ?? []), prop];
    out.set(product, sets);
  };
  const { ents } = layers;
  const scale = layers.mmPerUnit ?? 1;
  // a dimension's representation: each DIMENSIONAL_CHARACTERISTIC_REPRESENTATION gives its dimension's SHAPE_DIMENSION_REPRESENTATION
  const repOf = new Map<number, number>();
  for (const e of ents.values()) {
    if (e.type !== "DIMENSIONAL_CHARACTERISTIC_REPRESENTATION") continue;
    const [dim, rep] = refsOf(e.args);
    if (dim !== undefined && rep !== undefined) repOf.set(dim, rep);
  }
  // each tolerance and dimension is one line of its product's set, numbered there ("Tolerance 3", "Dimension 12"): Object Info keeps
  // one value per field name, so a product's many tolerances would otherwise leave only the last one's
  const numbered = new Map<string, number>();
  const putItem = (product: string, label: "Tolerance" | "Dimension", value: string): void => {
    const key = `${product}\n${label}`;
    const n = (numbered.get(key) ?? 0) + 1;
    numbered.set(key, n);
    put(product, PMI_SET, { name: `${label} ${n}`, kind: "text", value });
  };
  // a PLUS_MINUS_TOLERANCE(range, dimension) gives its dimension's limits, written on the dimension's line
  const limitsOf = new Map<number, string[]>();
  for (const e of ents.values()) {
    if (e.type !== "PLUS_MINUS_TOLERANCE") continue;
    const [range, dim] = refsOf(e.args);
    if (range === undefined || dim === undefined) {
      count("plus-minus tolerance on no product");
      continue;
    }
    const text = plusMinusTextOf(layers, range, scale);
    if (text === null) count("plus-minus tolerance not read");
    else limitsOf.set(dim, [...(limitsOf.get(dim) ?? []), text]);
  }
  // the tolerances and dimensions, each on its entity (a complex instance's entities are read with their siblings)
  for (const [id, e] of ents) {
    const subs = e.type === "" ? subsOf(e.args) : [e];
    for (const s of subs) {
      // a tolerance with modifiers is GEOMETRIC_TOLERANCE_WITH_MODIFIERS (a subtype: alone, or as a complex instance's part with
      // GEOMETRIC_TOLERANCE beside it, which is then not read twice)
      const withMods = subs.find((x) => x.type === "GEOMETRIC_TOLERANCE_WITH_MODIFIERS");
      const isTolerance = s.type === "GEOMETRIC_TOLERANCE_WITH_MODIFIERS" || (s.type === "GEOMETRIC_TOLERANCE" && withMods === undefined);
      if (isTolerance) {
        // GEOMETRIC_TOLERANCE(name, description, magnitude, the shape aspect it is on), with a modifiers list after those four: a
        // complex instance's name and values are on its plain GEOMETRIC_TOLERANCE part, its modifiers on the modifiers part
        const base = subs.find((x) => x.type === "GEOMETRIC_TOLERANCE") ?? s;
        const v = valuesOf(base.args);
        const target = (v[3] as Ref | null | undefined)?.ref;
        const found = target === undefined ? null : productOf(layers, target);
        if (!found) {
          count("geometric tolerance on no product");
          continue;
        }
        // read as a feature control frame: "Position.9: position 0.2032 mm Ⓜ | A|B"
        const name = stringsOf(base.args)[0] || "Geometric tolerance";
        const words: string[] = [];
        const kind = toleranceKindOf(subs);
        if (kind) words.push(kind);
        const magnitude = (v[2] as Ref | null | undefined)?.ref;
        const m = magnitude === undefined ? null : measureOf(ents, magnitude);
        const value = m ? mmText(lengthOf(ents, m, scale, "")) : null;
        if (value) words.push(value);
        else count("tolerance value not read");
        const modifiers = modifiersOf(withMods ?? (s.type === "GEOMETRIC_TOLERANCE_WITH_MODIFIERS" ? s : undefined));
        if (modifiers.unread > 0) count("tolerance modifier not read");
        words.push(...modifiers.symbols);
        const withDatums = subs.find((x) => x.type === "GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE");
        const letters = [...new Set(refsOf(withDatums?.args ?? "").flatMap((r) => datumsOf(ents, r)))];
        putItem(pmiKeyOf(found.name, found.definition), "Tolerance", `${name}: ${words.join(" ")}${letters.length > 0 ? ` | ${letters.join("|")}` : ""}`);
      }
      if (s.type === "DIMENSIONAL_SIZE" || s.type === "DIMENSIONAL_LOCATION") {
        // DIMENSIONAL_SIZE(applies_to, name); DIMENSIONAL_LOCATION(name, description, relating, related)
        const isLocation = s.type === "DIMENSIONAL_LOCATION";
        const v = valuesOf(s.args);
        const target = ((isLocation ? v[2] : v[0]) as Ref | null | undefined)?.ref;
        const label = isLocation ? "Dimensional location" : "Dimensional size";
        const limits = limitsOf.get(id) ?? [];
        limitsOf.delete(id);
        const found = target === undefined ? null : productOf(layers, target);
        if (!found) {
          count(`${label.toLowerCase()} on no product`);
          for (const _ of limits) count("plus-minus tolerance on no product");
          continue;
        }
        // read as the drawing writes it: "diameter: 25.4 mm +0.1/−0.05"; an item named other than the nominal value keeps its name
        const words: string[] = [];
        const sdr = ents.get(repOf.get(id) ?? -1);
        if (!sdr || sdr.type !== "SHAPE_DIMENSION_REPRESENTATION") count(`${label.toLowerCase()} with no value`);
        // a representation's items, its last reference being its context
        else
          for (const item of refsOf(sdr.args).slice(0, -1)) {
            const m = measureOf(ents, item);
            const length = m ? mmText(lengthOf(ents, m, scale, "")) : null;
            if (m && length) {
              words.push(m.name && m.name !== "nominal value" ? `${m.name} ${length}` : length);
              continue;
            }
            // a dimensional note is text (DESCRIPTIVE_REPRESENTATION_ITEM('name', 'the note')), kept as its words
            const note = (ents.get(item)?.type === "" ? subsOf(ents.get(item)?.args ?? "") : [ents.get(item)]).find((x) => x?.type === "DESCRIPTIVE_REPRESENTATION_ITEM");
            const said = note ? stringsOf(note.args) : [];
            if (said.length >= 2) words.push(said[1] ?? "");
            else count("dimension value not read");
          }
        const name = stringsOf(s.args)[0] || label;
        const body = [words.join(", "), ...limits].filter((w) => w !== "").join(" ");
        putItem(pmiKeyOf(found.name, found.definition), "Dimension", body === "" ? name : `${name}: ${body}`);
      }
    }
  }
  // limits on something other than a dimension read here
  for (const limits of limitsOf.values()) for (const _ of limits) count("plus-minus tolerance on no product");
  // each callout's PMI elements: the definitions of the DRAUGHTING_MODEL_ITEM_ASSOCIATIONs whose identified_item is the callout
  const linkedTo = new Map<number, number[]>();
  for (const x of simpleEntities(layers)) {
    if (!x.type.startsWith("DRAUGHTING_MODEL_ITEM_ASSOCIATION")) continue;
    const [definition, , identified] = refsOf(x.args);
    if (definition === undefined || identified === undefined) continue;
    linkedTo.set(identified, [...(linkedTo.get(identified) ?? []), definition]);
  }
  // the callouts each annotation occurrence is in (a DRAUGHTING_CALLOUT lists its occurrences as its contents)
  const calloutOf = new Map<number, number[]>();
  for (const [id, e] of ents) {
    if (e.type !== "DRAUGHTING_CALLOUT") continue;
    for (const r of refsOf(e.args)) calloutOf.set(r, [...(calloutOf.get(r) ?? []), id]);
  }
  // a callout link's values are read after the element's own, so a value the element already holds is not taken twice
  const links: { found: { definition: number; name: string }; pdName: string; rep: number; callout: string }[] = [];
  const putValues = (found: { definition: number; name: string }, pdName: string, rep: number, callout: string): void => {
    const product = pmiKeyOf(found.name, found.definition);
    const set = /validation property/i.test(pdName) ? "Validation properties" : PMI_SET;
    const repE = ents.get(rep);
    if (!repE) return;
    // a representation's items, its last reference being its context
    for (const item of refsOf(repE.args).slice(0, -1)) {
      const m = ents.get(item);
      if (m?.type !== "MEASURE_REPRESENTATION_ITEM") continue;
      const name = stringsOf(m.args)[0] || pdName || "Value";
      const prop = measureProperty(name, m.args, scale);
      if (!prop) {
        count("measure not read");
        continue;
      }
      if (callout === "") {
        put(product, set, prop);
        continue;
      }
      // a callout carries its own presentation measures too (a polyline's length, a tessellated area): they describe the drawing,
      // not the element. Only the affected geometry (the element's area or curve length, CAx-IF section 10.1.3.1) is the element's.
      if (!AFFECTED_GEOMETRY.has(prop.name)) {
        count("callout measure of its presentation");
        continue;
      }
      const held = out.get(product)?.[set] ?? [];
      if (held.some((p) => p.kind === prop.kind && p.value === prop.value && (p.name === prop.name || p.name.startsWith(`${prop.name} (`)))) continue;
      put(product, set, { ...prop, name: `${prop.name} (${callout})` });
    }
  };
  for (const e of simpleEntities(layers)) {
    if (e.type !== "PROPERTY_DEFINITION_REPRESENTATION") continue;
    const [pd, rep] = refsOf(e.args);
    const def = pd === undefined ? undefined : ents.get(pd);
    if (!def || def.type !== "PROPERTY_DEFINITION" || rep === undefined) {
      count("property representation not read");
      continue;
    }
    const pdName = stringsOf(def.args)[0] ?? "";
    const target = refsOf(def.args)[0];
    // a validation property on a callout link (CHARACTERIZED_ITEM_WITHIN_REPRESENTATION) is read through the callout to its element
    if (target !== undefined && ents.get(target)?.type === "CHARACTERIZED_ITEM_WITHIN_REPRESENTATION") {
      const link = calloutLinkOf(layers, target, linkedTo, calloutOf);
      if (link.elements === 0) count("callout with no tolerance or dimension behind it");
      else if (!link.product) count("callout element on no product");
      else links.push({ found: link.product, pdName, rep, callout: link.name });
      continue;
    }
    const found = target === undefined ? null : productOf(layers, target);
    if (!found) {
      // a saved view (MODEL_GEOMETRIC_VIEW) is not on a product: it is counted apart
      const type = target === undefined ? "" : layers.ents.get(target)?.type ?? "";
      count(/CHARACTERIZED|VIEW|DRAUGHTING/.test(type) ? "annotation or view link" : "property on no product");
      continue;
    }
    putValues(found, pdName, rep, "");
  }
  for (const l of links) putValues(l.found, l.pdName, l.rep, l.callout);
  return out;
}

/** The affected-geometry measures a callout's validation property may carry: the area or curve length of the geometry the element applies to. */
const AFFECTED_GEOMETRY = new Set(["affected area", "affected curve length"]);

/** The kinds of PMI element a callout presents: a dimension, a tolerance (any *_TOLERANCE), a datum feature or a datum target. */
const PMI_ELEMENT = /^(DIMENSIONAL_SIZE|DIMENSIONAL_LOCATION|DATUM_FEATURE|PLACED_DATUM_TARGET_FEATURE|GEOMETRIC_TOLERANCE|[A-Z_]+_TOLERANCE)$/;

/**
 * The PMI element a draughting callout presents, with the product it is on. Following the CAx-IF Recommended Practices (AP242 PMI,
 * version 4.1, 2024-06-20): the link from a semantic element to its presentation is a DRAUGHTING_MODEL_ITEM_ASSOCIATION (or its
 * _WITH_PLACEHOLDER subtype) whose definition is the element and whose identified_item is the presentation, a DRAUGHTING_CALLOUT or an
 * annotation occurrence (section 7.3, Table 16). The characterized item may be either: an occurrence is found through the callout that holds
 * it. A definition that is a tolerance, a dimension or a datum is an element; a shape aspect that only gives the geometry, or a text note's
 * property, is not. A callout with no element behind it is an annotation only. `linkedTo` maps a presentation to the definitions of the
 * associations that name it, and `calloutOf` maps an annotation occurrence to the callouts that hold it.
 */
export function calloutLinkOf(layers: StepLayers, link: number, linkedTo: ReadonlyMap<number, readonly number[]>, calloutOf: ReadonlyMap<number, readonly number[]>): { name: string; elements: number; product: { definition: number; name: string } | null } {
  const { ents } = layers;
  const item = refsOf(ents.get(link)?.args ?? "")[0];
  const itemE = item === undefined ? undefined : ents.get(item);
  const holders = itemE?.type === "DRAUGHTING_CALLOUT" || item === undefined ? [] : (calloutOf.get(item) ?? []);
  const presentations = item === undefined ? [] : [item, ...holders];
  const name = stringsOf(itemE?.args ?? "")[0] ?? "";
  const elements = [...new Set(presentations.flatMap((p) => linkedTo.get(p) ?? []))].filter((id) => {
    const d = ents.get(id);
    if (!d) return false;
    const kinds = d.type === "" ? subsOf(d.args).map((s) => s.type) : [d.type];
    return kinds.some((k) => PMI_ELEMENT.test(k));
  });
  let product: { definition: number; name: string } | null = null;
  for (const id of elements) {
    product = productOf(layers, id);
    if (product) break;
  }
  return { name, elements: elements.length, product };
}
