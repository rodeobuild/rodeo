// The PMI of a STEP file, read from its text (no OpenCascade). Graphical PMI (AP242's annotations: a
// TESSELLATED_ANNOTATION_OCCURRENCE, or an ANNOTATION_CURVE_OCCURRENCE, of TESSELLATED_CURVE_SETs or POLYLINEs) comes in
// as 3D polylines, tagged with the name of the annotation plane it is drawn on, else "PMI". Its values come in as data
// (Object Info sets, through a part's extras): a PROPERTY_DEFINITION's measures (its PROPERTY_DEFINITION_REPRESENTATION,
// e.g. the "pmi validation property" areas), and the names of the semantic PMI that names a shape (GEOMETRIC_TOLERANCE,
// DIMENSIONAL_SIZE). A product is found through the shape it is on: a PRODUCT_DEFINITION, its shape, or a SHAPE_ASPECT's
// of_shape. Only those are read; the values of a tolerance or a dimension are not traced (see docs/formats/step.md).

import type { MeshLine } from "./mesh.ts";
import type { Property } from "./building.ts";
import { refsOf, stringsOf, type Statement, type StepLayers } from "./stepLayers.ts";
import { linesOf, subsOf, tessContext } from "./stepTessellated.ts";
import { productNameOfDefinition } from "./stepAssembly.ts";

/** The entities that are a graphical PMI annotation: each draws polylines through its item. */
const OCCURRENCES = new Set(["TESSELLATED_ANNOTATION_OCCURRENCE", "ANNOTATION_OCCURRENCE", "ANNOTATION_CURVE_OCCURRENCE", "ANNOTATION_FILL_AREA_OCCURRENCE"]);

/** The tag of a PMI line that its annotation plane gives no name to. */
const PMI_TAG = "PMI";

/**
 * The set a product's tolerances and dimensions (and its other properties) are kept in. Not "PMI": the import's PMI
 * class and group have that name, and a drawing's classes, groups and record formats share their names.
 */
const PMI_SET = "Tolerances and dimensions";

/** The sets a product's PMI values are kept in, by name (the Object Info sets a part shows). */
export type PmiSets = Record<string, Property[]>;

/**
 * The graphical PMI of a file: each annotation's polylines in millimetres, in the file's frame, tagged with the name of the
 * ANNOTATION_PLANE it is drawn on (the planes' callouts are followed to the annotation), else "PMI".
 */
export function graphicalPmiOf(layers: StepLayers, ctxSkipped: Record<string, number>): MeshLine[] {
  const { ents } = layers;
  const ctx = tessContext(ents, layers.mmPerUnit ?? 1);
  // the plane each annotation is drawn on: an ANNOTATION_PLANE's name, reached from the plane through its callouts (three levels)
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
  const lines: MeshLine[] = [];
  for (const [id, e] of ents) {
    if (!OCCURRENCES.has(e.type)) continue;
    const tag = planeOf.get(id) ?? PMI_TAG;
    for (const points of linesOf(ctx, id)) lines.push({ points, closed: false, tag });
  }
  for (const [k, n] of Object.entries(ctx.skipped)) ctxSkipped[k] = (ctxSkipped[k] ?? 0) + n;
  return lines;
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

/** The product a definition or shape stands for: a PRODUCT_DEFINITION, a PRODUCT_DEFINITION_SHAPE's, or a SHAPE_ASPECT's of_shape's. */
function productOf(layers: StepLayers, id: number, depth = 0): string | null {
  const e = layers.ents.get(id);
  if (!e || depth > 2) return null;
  if (e.type === "PRODUCT_DEFINITION") return productNameOfDefinition(layers.ents, id);
  if (e.type === "PRODUCT_DEFINITION_SHAPE") {
    const d = refsOf(e.args)[0];
    return d === undefined ? null : productNameOfDefinition(layers.ents, d);
  }
  if (/SHAPE_ASPECT$/.test(e.type)) {
    const of = refsOf(e.args)[0];
    return of === undefined ? null : productOf(layers, of, depth + 1);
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

/**
 * The PMI values of a file as Object Info sets, by the product each belongs to. A PROPERTY_DEFINITION's measures (through its
 * PROPERTY_DEFINITION_REPRESENTATION) go to "Validation properties" when the definition is the validation one, else to "Tolerances and dimensions".
 * A GEOMETRIC_TOLERANCE and a DIMENSIONAL_SIZE go to "Tolerances and dimensions" as text, named by the shape they are on. What could not be
 * placed on a product is counted in `skipped`.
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
  const scale = layers.mmPerUnit ?? 1;
  const all = simpleEntities(layers);
  for (const e of all) {
    if (e.type === "GEOMETRIC_TOLERANCE" || e.type === "DIMENSIONAL_SIZE") {
      const name = stringsOf(e.args)[0] ?? "";
      const target = e.type === "GEOMETRIC_TOLERANCE" ? refsOf(e.args).at(-1) : refsOf(e.args)[0];
      const product = target === undefined ? null : productOf(layers, target);
      if (product === null) {
        count(`${e.type.toLowerCase().replace(/_/g, " ")} on no product`);
        continue;
      }
      const label = e.type === "GEOMETRIC_TOLERANCE" ? "Geometric tolerance" : "Dimensional size";
      const kind = e.type === "DIMENSIONAL_SIZE" ? (stringsOf(e.args)[1] ?? "") : "";
      put(product, PMI_SET, { name: label, kind: "text", value: [name, kind].filter((s) => s !== "").join(" ") || label });
    }
    if (e.type === "PROPERTY_DEFINITION_REPRESENTATION") {
      const [pd, rep] = refsOf(e.args);
      const def = pd === undefined ? undefined : layers.ents.get(pd);
      if (!def || def.type !== "PROPERTY_DEFINITION" || rep === undefined) {
        count("property representation not read");
        continue;
      }
      const pdName = stringsOf(def.args)[0] ?? "";
      const product = refsOf(def.args)[0] === undefined ? null : productOf(layers, refsOf(def.args)[0] as number);
      if (product === null) {
        count("property on no product");
        continue;
      }
      const set = /validation property/i.test(pdName) ? "Validation properties" : PMI_SET;
      const repE = layers.ents.get(rep);
      if (!repE) continue;
      // a representation's items, its last reference being its context
      for (const item of refsOf(repE.args).slice(0, -1)) {
        const m = layers.ents.get(item);
        if (m?.type !== "MEASURE_REPRESENTATION_ITEM") continue;
        const name = stringsOf(m.args)[0] || pdName || "Value";
        const prop = measureProperty(name, m.args, scale);
        if (prop) put(product, set, prop);
        else count("measure not read");
      }
    }
  }
  return out;
}
