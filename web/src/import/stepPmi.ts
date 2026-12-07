// The PMI of a STEP file, read from its text (no OpenCascade). Graphical PMI (AP242's annotations: a
// TESSELLATED_ANNOTATION_OCCURRENCE, or an ANNOTATION_CURVE_OCCURRENCE, of TESSELLATED_CURVE_SETs or POLYLINEs) comes in
// as 3D polylines, tagged with the name of the annotation plane it is drawn on, else "PMI". The triangulated surfaces of
// an annotation (COMPLEX_TRIANGULATED_SURFACE_SET, TRIANGULATED_SURFACE_SET: a datum's or a dimension's arrow) come in as
// triangles on the same class. Values come in as data (Object Info sets, through a part's extras): a GEOMETRIC_TOLERANCE's
// name, kind, value and datums, a DIMENSIONAL_SIZE's or DIMENSIONAL_LOCATION's value (its SHAPE_DIMENSION_REPRESENTATION),
// a PROPERTY_DEFINITION's measures (e.g. the "pmi validation property" areas). Each length is in millimetres, from the
// unit its own measure names (an inch measure is converted). A product is found through the shape it is on: a
// PRODUCT_DEFINITION, its shape, or a SHAPE_ASPECT's of_shape. See docs/formats/step.md for what is not read.

import type { MeshLine } from "./mesh.ts";
import type { Property } from "./building.ts";
import { refsOf, stringsOf, type Statement, type StepLayers } from "./stepLayers.ts";
import { linesOf, subsOf, surfaceTriangles, tessContext, TESSELLATED_SURFACE, valuesOf, type Ref, type TessContext } from "./stepTessellated.ts";
import { productNameOfDefinition } from "./stepAssembly.ts";

/** The entities that are a graphical PMI annotation: each draws polylines through its item. */
const OCCURRENCES = new Set(["TESSELLATED_ANNOTATION_OCCURRENCE", "ANNOTATION_OCCURRENCE", "ANNOTATION_CURVE_OCCURRENCE", "ANNOTATION_FILL_AREA_OCCURRENCE"]);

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
}

/** Millimetres per SI unit prefix, as the AP242 SI_UNIT names it ($ is no prefix: a metre). */
const MM_PER_PREFIX: Record<string, number> = { $: 1000, ".MILLI.": 1, ".CENTI.": 10, ".DECI.": 100, ".KILO.": 1e6, ".MICRO.": 0.001, ".NANO.": 1e-6 };

/** The planes each annotation is drawn on, by the annotation's entity number: the ANNOTATION_PLANE's name, followed through its callouts (three levels). */
function annotationPlanesOf(ents: StepLayers["ents"]): Map<number, string> {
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
export function graphicalPmiOf(layers: StepLayers, ctxSkipped: Record<string, number>): MeshLine[] {
  const { ents } = layers;
  const ctx = tessContext(ents, layers.mmPerUnit ?? 1);
  const planeOf = annotationPlanesOf(ents);
  const lines: MeshLine[] = [];
  for (const [id, e] of ents) {
    if (!OCCURRENCES.has(e.type)) continue;
    const tag = planeOf.get(id) ?? PMI_TAG;
    for (const points of linesOf(ctx, id)) lines.push({ points, closed: false, tag });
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
        if (triangles.length > 0) out.push({ tag, name, triangles });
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
function simpleEntities(layers: StepLayers): Statement[] {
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
function productOf(layers: StepLayers, id: number, depth = 0): { definition: number; name: string } | null {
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
function measureProperty(name: string, measure: string, scale: number): Property | null {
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
function measureOf(ents: StepLayers["ents"], id: number): Measure | null {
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
function mmPerUnitOf(ents: StepLayers["ents"], id: number, depth = 0): number | null {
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
function lengthOf(ents: StepLayers["ents"], m: Measure, fileScale: number, name: string): Property | null {
  // a length measure, or one of its subtypes (POSITIVE_LENGTH_MEASURE, as a tolerance's magnitude often is)
  if (!/(^|_)LENGTH_MEASURE$/.test(m.type)) return null;
  const mm = m.unit === undefined ? fileScale : mmPerUnitOf(ents, m.unit);
  if (mm === null) return null;
  return { name, kind: "length", value: Math.round(m.value * mm * 1e9) / 1e9 };
}

/** The datums a datum reference (a DATUM, a DATUM_REFERENCE_COMPARTMENT, a DATUM_SYSTEM) names, by their identification letters in order. */
function datumsOf(ents: StepLayers["ents"], id: number, depth = 0): string[] {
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
function toleranceKindOf(subs: readonly Statement[]): string | null {
  const sub = subs.find((s) => /_TOLERANCE$/.test(s.type) && !/GEOMETRIC_TOLERANCE$/.test(s.type));
  return sub ? sub.type.replace(/_TOLERANCE$/, "").replace(/_/g, " ").toLowerCase() : null;
}

/**
 * The PMI values of a file as Object Info sets, by the product each belongs to. A PROPERTY_DEFINITION's measures (through its
 * PROPERTY_DEFINITION_REPRESENTATION) go to "Validation properties" when the definition is the validation one, else to "Tolerances and dimensions".
 * A GEOMETRIC_TOLERANCE is named, with its kind, its value (its magnitude's length) and its datums (A|B|C); a DIMENSIONAL_SIZE or
 * DIMENSIONAL_LOCATION is named, with each length of its SHAPE_DIMENSION_REPRESENTATION. The sets are keyed by product (pmiKeyOf).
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
  // the tolerances and dimensions, each on its entity (a complex instance's entities are read with their siblings)
  for (const [id, e] of ents) {
    const subs = e.type === "" ? subsOf(e.args) : [e];
    for (const s of subs) {
      if (s.type === "GEOMETRIC_TOLERANCE") {
        // GEOMETRIC_TOLERANCE(name, description, magnitude, the shape aspect it is on)
        const v = valuesOf(s.args);
        const target = (v[3] as Ref | null | undefined)?.ref;
        const found = target === undefined ? null : productOf(layers, target);
        if (!found) {
          count("geometric tolerance on no product");
          continue;
        }
        const product = pmiKeyOf(found.name, found.definition);
        const name = stringsOf(s.args)[0] ?? "";
        put(product, PMI_SET, { name: "Geometric tolerance", kind: "text", value: name || "Geometric tolerance" });
        const kind = toleranceKindOf(subs);
        if (kind) put(product, PMI_SET, { name: "Tolerance kind", kind: "text", value: kind });
        const magnitude = (v[2] as Ref | null | undefined)?.ref;
        if (magnitude !== undefined) {
          const m = measureOf(ents, magnitude);
          const prop = m ? lengthOf(ents, m, scale, "Tolerance value") : null;
          if (prop) put(product, PMI_SET, prop);
          else count("tolerance value not read");
        }
        const withDatums = subs.find((x) => x.type === "GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE");
        const letters = [...new Set(refsOf(withDatums?.args ?? "").flatMap((r) => datumsOf(ents, r)))];
        if (letters.length > 0) put(product, PMI_SET, { name: "Datums", kind: "text", value: letters.join("|") });
      }
      if (s.type === "DIMENSIONAL_SIZE" || s.type === "DIMENSIONAL_LOCATION") {
        // DIMENSIONAL_SIZE(applies_to, name); DIMENSIONAL_LOCATION(name, description, relating, related)
        const isLocation = s.type === "DIMENSIONAL_LOCATION";
        const v = valuesOf(s.args);
        const target = ((isLocation ? v[2] : v[0]) as Ref | null | undefined)?.ref;
        const label = isLocation ? "Dimensional location" : "Dimensional size";
        const found = target === undefined ? null : productOf(layers, target);
        if (!found) {
          count(`${label.toLowerCase()} on no product`);
          continue;
        }
        const product = pmiKeyOf(found.name, found.definition);
        put(product, PMI_SET, { name: label, kind: "text", value: stringsOf(s.args)[0] || label });
        const sdr = ents.get(repOf.get(id) ?? -1);
        if (!sdr || sdr.type !== "SHAPE_DIMENSION_REPRESENTATION") {
          count(`${label.toLowerCase()} with no value`);
          continue;
        }
        // a representation's items, its last reference being its context
        for (const item of refsOf(sdr.args).slice(0, -1)) {
          const m = measureOf(ents, item);
          const prop = m ? lengthOf(ents, m, scale, m.name || "Value") : null;
          if (prop) {
            put(product, PMI_SET, prop);
            continue;
          }
          // a dimensional note is text (DESCRIPTIVE_REPRESENTATION_ITEM('name', 'the note')), kept as text
          const note = (ents.get(item)?.type === "" ? subsOf(ents.get(item)?.args ?? "") : [ents.get(item)]).find((x) => x?.type === "DESCRIPTIVE_REPRESENTATION_ITEM");
          const words = note ? stringsOf(note.args) : [];
          if (words.length >= 2) put(product, PMI_SET, { name: words[0] || "Note", kind: "text", value: words[1] ?? "" });
          else count("dimension value not read");
        }
      }
    }
  }
  for (const e of simpleEntities(layers)) {
    if (e.type !== "PROPERTY_DEFINITION_REPRESENTATION") continue;
    const [pd, rep] = refsOf(e.args);
    const def = pd === undefined ? undefined : ents.get(pd);
    if (!def || def.type !== "PROPERTY_DEFINITION" || rep === undefined) {
      count("property representation not read");
      continue;
    }
    const pdName = stringsOf(def.args)[0] ?? "";
    const found = refsOf(def.args)[0] === undefined ? null : productOf(layers, refsOf(def.args)[0] as number);
    if (!found) {
      // a callout's link to its representation, and a view, are not on a product: they are counted apart
      const target = refsOf(def.args)[0];
      const type = target === undefined ? "" : layers.ents.get(target)?.type ?? "";
      count(/CHARACTERIZED|VIEW|DRAUGHTING/.test(type) ? "annotation or view link" : "property on no product");
      continue;
    }
    const product = pmiKeyOf(found.name, found.definition);
    const set = /validation property/i.test(pdName) ? "Validation properties" : PMI_SET;
    const repE = ents.get(rep);
    if (!repE) continue;
    // a representation's items, its last reference being its context
    for (const item of refsOf(repE.args).slice(0, -1)) {
      const m = ents.get(item);
      if (m?.type !== "MEASURE_REPRESENTATION_ITEM") continue;
      const name = stringsOf(m.args)[0] || pdName || "Value";
      const prop = measureProperty(name, m.args, scale);
      if (prop) put(product, set, prop);
      else count("measure not read");
    }
  }
  return out;
}
