// The layers of a STEP file, read from its text (no OpenCascade). occt-import-js (0.0.23) gives each mesh a name,
// a colour and its faces, but no layer: its WebAssembly holds OpenCascade's XCAF layer tool, and the JavaScript it
// exposes returns none of it (the result has only name, meshes, colours, faces and the assembly tree). So the
// file's own PRESENTATION_LAYER_ASSIGNMENT entities are read: each one's name, and the solids it holds. A solid
// is matched to its product through its shape representation, PRODUCT_DEFINITION_SHAPE, PRODUCT_DEFINITION,
// PRODUCT_DEFINITION_FORMATION and PRODUCT, and the product's name is the name occt gives the mesh of that solid.
//
// A product with one layer for all its solids gives each mesh that layer. One with solids on several layers (a
// Rodeo writer's file holds every body under one product) is matched by bounding box: the mesh's box against each
// solid's vertices, in millimetres. A file whose length unit Rodeo can't read as a metric one gives no boxes, so
// such a product's meshes stay untagged rather than guessed.

/** A box in millimetres: its lowest and highest corner. */
export interface Box {
  readonly lo: readonly [number, number, number];
  readonly hi: readonly [number, number, number];
}

/** A shape's entity (a solid or surface model) of one product: its number in the file, and the layer it is on (null for none). */
interface LayeredShape {
  readonly product: string;
  readonly shape: number;
  readonly layer: string | null;
}

/** A file's layers: the shapes each product holds, the entities they are read from, and the length of the file's unit in millimetres. */
export interface StepLayers {
  readonly shapes: readonly LayeredShape[];
  readonly ents: ReadonlyMap<number, Statement>;
  /** millimetres per unit of the file's length (null when the file's length unit is not metric) */
  readonly mmPerUnit: number | null;
  /** each shape's box, computed once when a product's meshes need it */
  readonly boxes: Map<number, Box | null>;
  /**
   * each shape's extreme vertices, in millimetres: for each axis the vertex with the least and the greatest value (up
   * to six points, fewer when one vertex is extreme on two axes), computed with its box
   */
  readonly extremes: Map<number, readonly (readonly [number, number, number])[]>;
}

/** One entity of the DATA section: its type ("" for a complex instance) and the text between its outer parentheses, strings kept. */
export interface Statement {
  readonly type: string;
  readonly args: string;
}

/** Entities that are solids or surface models in a shape representation: the ones a layer or a product holds. */
const SHAPE_TYPES = new Set(["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "SHELL_BASED_SURFACE_MODEL", "FACETED_BREP"]);

/** Each SI prefix's millimetres per metre-unit: the name `SI_UNIT(prefix, .METRE.)` gives, with $ for none (a metre). */
const MM_PER_PREFIX: Record<string, number> = { $: 1000, ".MILLI.": 1, ".CENTI.": 10, ".DECI.": 100, ".KILO.": 1e6, ".MICRO.": 0.001, ".NANO.": 1e-6 };

/** The statements of the DATA section, by their numbers. A comment is skipped, and ENDSEC ends the section. */
export function statementsOf(text: string): Map<number, Statement> {
  const out = new Map<number, Statement>();
  const dataAt = text.search(/^\s*DATA\s*;/m);
  let i = dataAt < 0 ? 0 : text.indexOf(";", dataAt) + 1;
  const blank = /\s*/y;
  const head = /#(\d+)\s*=\s*/y;
  // a comment is skipped only when a "*/" closes it: the last "*/" says whether one is left, so an unclosed "/*" is not searched for again
  const lastClose = text.lastIndexOf("*/");
  const skipBlank = (at: number): number => {
    blank.lastIndex = at;
    blank.exec(text);
    return blank.lastIndex;
  };
  const skipComments = (at: number): number => {
    let k = skipBlank(at);
    while (text.startsWith("/*", k) && lastClose >= k + 2) k = skipBlank(text.indexOf("*/", k + 2) + 2);
    return k;
  };
  while (i < text.length) {
    i = skipComments(i);
    if (i >= text.length || text.startsWith("ENDSEC", i)) break;
    head.lastIndex = i;
    const m = head.exec(text);
    if (!m) {
      // not an instance (a stray token): step over it to its end
      const semi = text.indexOf(";", i);
      if (semi < 0) break;
      i = semi + 1;
      continue;
    }
    const body = head.lastIndex;
    let j = body;
    while (j < text.length && text.charCodeAt(j) !== 59 /* ; */) {
      if (text.charCodeAt(j) === 39 /* ' */) {
        // a string: its quotes are doubled where they are inside it
        for (j++; j < text.length; j++) {
          if (text.charCodeAt(j) !== 39) continue;
          if (text.charCodeAt(j + 1) === 39) j++;
          else break;
        }
      }
      j++;
    }
    const s = text.slice(body, j).trim();
    const typed = /^([A-Z][A-Z0-9_]*)\s*\(/.exec(s);
    if (typed) out.set(Number(m[1]), { type: typed[1] as string, args: s.slice(typed[0].length, -1) });
    else if (s.startsWith("(") && s.endsWith(")")) out.set(Number(m[1]), { type: "", args: s.slice(1, -1) });
    i = j + 1;
  }
  return out;
}

/** The string literals of an argument list, with doubled quotes undone. */
export function stringsOf(args: string): string[] {
  return [...args.matchAll(/'((?:[^']|'')*)'/g)].map((m) => (m[1] ?? "").replace(/''/g, "'"));
}

/** The entity numbers an argument list refers to, in order. */
export function refsOf(args: string): number[] {
  return [...args.replace(/'(?:[^']|'')*'/g, "''").matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
}

/** The layers of a STEP file's text: which product each solid of it is, and the layer each is on. */
export function layersOfStep(text: string): StepLayers {
  const ents = statementsOf(text);
  const layerOf = new Map<number, string>();
  for (const e of ents.values()) {
    if (e.type !== "PRESENTATION_LAYER_ASSIGNMENT") continue;
    const name = stringsOf(e.args)[0] ?? "";
    for (const r of refsOf(e.args)) if (!layerOf.has(r)) layerOf.set(r, name);
  }
  // the product of each shape representation: its representation is the one a SHAPE_DEFINITION_REPRESENTATION names
  const productOfRep = new Map<number, string>();
  for (const e of ents.values()) {
    if (e.type !== "SHAPE_DEFINITION_REPRESENTATION") continue;
    const [shape, rep] = refsOf(e.args);
    const product = shape === undefined ? null : productOf(ents, shape);
    if (rep !== undefined && product !== null) productOfRep.set(rep, product);
  }
  // a representation related to another by SHAPE_REPRESENTATION_RELATIONSHIP (a Rodeo file's solids sit in one) is of the same product
  for (const e of ents.values()) {
    if (e.type !== "SHAPE_REPRESENTATION_RELATIONSHIP") continue;
    const [a, b] = refsOf(e.args);
    const pa = a === undefined ? undefined : productOfRep.get(a);
    const pb = b === undefined ? undefined : productOfRep.get(b);
    if (b !== undefined && pa !== undefined && pb === undefined) productOfRep.set(b, pa);
    if (a !== undefined && pb !== undefined && pa === undefined) productOfRep.set(a, pb);
  }
  const shapes: LayeredShape[] = [];
  for (const [rep, product] of productOfRep) {
    const e = ents.get(rep);
    if (!e || !/SHAPE_REPRESENTATION$/.test(e.type)) continue;
    // a shape representation's last reference is its context; the ones before it are the items
    const items = refsOf(e.args).slice(0, -1);
    for (const item of items) {
      const it = ents.get(item);
      if (it && SHAPE_TYPES.has(it.type)) shapes.push({ product, shape: item, layer: layerOf.get(item) ?? null });
    }
  }
  return { shapes, ents, mmPerUnit: mmPerLengthUnitOf(ents, text), boxes: new Map(), extremes: new Map() };
}

/** Millimetres per metre-unit of an SI_UNIT(prefix, .METRE.) entity's text, or null when it is none. */
function mmPerSiMetre(args: string | undefined): number | null {
  const unit = args === undefined ? null : /SI_UNIT\((\$|\.[A-Z]+\.),\s*\.METRE\.\)/.exec(args);
  return unit ? (MM_PER_PREFIX[unit[1] ?? ""] ?? null) : null;
}

/**
 * Millimetres per unit of the file's length: the length unit its GLOBAL_UNIT_ASSIGNED_CONTEXT names. An SI unit gives
 * its prefix's millimetres; a CONVERSION_BASED_UNIT (an inch, a foot: the files of CAD programs that work in inches
 * write their centimetre or millimetre as the base) gives its LENGTH_MEASURE times the millimetres of the unit it
 * converts. Falls back to the first SI metre in the text when the file has no such context. Null when none is metric.
 */
function mmPerLengthUnitOf(ents: ReadonlyMap<number, Statement>, text: string): number | null {
  for (const e of ents.values()) {
    const at = e.args.indexOf("GLOBAL_UNIT_ASSIGNED_CONTEXT");
    if (at < 0) continue;
    for (const u of refsOf(e.args.slice(at))) {
      const unit = ents.get(u);
      if (!unit || !/LENGTH_UNIT\(\)/.test(unit.args)) continue;
      if (!/CONVERSION_BASED_UNIT\(/.test(unit.args)) return mmPerSiMetre(unit.args);
      const measure = ents.get(refsOf(unit.args)[0] ?? -1);
      // the conversion factor: a LENGTH_MEASURE_WITH_UNIT, or a plain MEASURE_WITH_UNIT holding a LENGTH_MEASURE (as NIST's CTC 5 writes its inch)
      const value = measure && /^(LENGTH_)?MEASURE_WITH_UNIT$/.test(measure.type) ? /LENGTH_MEASURE\(\s*([-+0-9.Ee]+)\s*\)/.exec(measure.args)?.[1] : undefined;
      const base = measure ? mmPerSiMetre(ents.get(refsOf(measure.args)[0] ?? -1)?.args) : null;
      const factor = value === undefined ? NaN : Number(value);
      return base !== null && Number.isFinite(factor) ? factor * base : null;
    }
  }
  const unit = /SI_UNIT\((\$|\.[A-Z]+\.),\s*\.METRE\.\)/.exec(text);
  return unit ? (MM_PER_PREFIX[unit[1] ?? ""] ?? null) : null;
}

/** The product a shape definition belongs to: PRODUCT_DEFINITION_SHAPE, PRODUCT_DEFINITION, PRODUCT_DEFINITION_FORMATION, PRODUCT. */
function productOf(ents: ReadonlyMap<number, Statement>, definitionShape: number): string | null {
  const firstRef = (id: number | undefined, type: string): number | undefined => {
    const e = id === undefined ? undefined : ents.get(id);
    return e?.type === type ? refsOf(e.args)[0] : undefined;
  };
  const definition = firstRef(definitionShape, "PRODUCT_DEFINITION_SHAPE");
  const formation = firstRef(definition, "PRODUCT_DEFINITION");
  const product = firstRef(formation, "PRODUCT_DEFINITION_FORMATION");
  const e = product === undefined ? undefined : ents.get(product);
  if (e?.type !== "PRODUCT") return null;
  // PRODUCT(id, name, description, context): the name is the second string
  return stringsOf(e.args)[1] ?? null;
}

/**
 * The layer a mesh of the product `name` is on, given its box in millimetres: undefined when no layer settles it,
 * null when the solid is on none. A product with one solid, or with all its solids on one layer, settles it by
 * name; otherwise the box must match exactly one of its solids.
 */
export function layerOfMesh(layers: StepLayers, name: string, box: Box): string | null | undefined {
  const cands = layers.shapes.filter((s) => s.product === name);
  const first = cands[0];
  if (!first) return undefined;
  if (cands.every((c) => c.layer === first.layer)) return first.layer;
  const hits = cands.filter((c) => {
    const b = boxOfShape(layers, c.shape);
    return b !== null && boxesMatch(b, box);
  });
  return hits.length === 1 ? hits[0]?.layer : undefined;
}

/** One shape of a product as the layers' table keeps it: its layer, and its box in millimetres (null where no table asks for one). */
export interface LayerCand {
  readonly layer: string | null;
  readonly box: Box | null;
}

/** The layers' table of a file's products (what layerOfMeshIn reads of a StepLayers): each product's shapes, in the file's order. */
export type LayerTable = ReadonlyMap<string, readonly LayerCand[]>;

/**
 * The table layerOfMeshIn needs from `layers`: for each product, its shapes' layers, and each shape's box where its layers
 * differ (the only case that reads a box). Built from the same StepLayers as layerOfMesh reads, so the two agree.
 */
export function layerTableOf(layers: StepLayers): Map<string, LayerCand[]> {
  const table = new Map<string, LayerCand[]>();
  const shapeOf = new Map<LayerCand, number>();
  for (const s of layers.shapes) {
    let cands = table.get(s.product);
    if (!cands) table.set(s.product, (cands = []));
    const c: LayerCand = { layer: s.layer, box: null };
    cands.push(c);
    shapeOf.set(c, s.shape);
  }
  for (const cands of table.values()) {
    const first = cands[0] as LayerCand;
    if (cands.every((c) => c.layer === first.layer)) continue;
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i] as LayerCand;
      cands[i] = { layer: c.layer, box: boxOfShape(layers, shapeOf.get(c) as number) };
    }
  }
  return table;
}

/**
 * layerOfMesh on the table layerTableOf builds (for a batch's text read through step.wasm, which gives no whole StepLayers):
 * the same answer for every product and box.
 */
export function layerOfMeshIn(table: LayerTable, name: string, box: Box): string | null | undefined {
  const cands = table.get(name);
  const first = cands?.[0];
  if (!cands || !first) return undefined;
  if (cands.every((c) => c.layer === first.layer)) return first.layer;
  const hits = cands.filter((c) => c.box !== null && boxesMatch(c.box, box));
  return hits.length === 1 ? hits[0]?.layer : undefined;
}

/**
 * A shape's box in millimetres from the vertices it reaches (null when the file's unit is unknown or it has none). Its
 * extreme vertices are kept beside it (`extremesOfShape`).
 */
export function boxOfShape(layers: StepLayers, shape: number): Box | null {
  if (layers.boxes.has(shape)) return layers.boxes.get(shape) ?? null;
  const scale = layers.mmPerUnit;
  let box: Box | null = null;
  if (scale !== null) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const loAt: ([number, number, number] | null)[] = [null, null, null];
    const hiAt: ([number, number, number] | null)[] = [null, null, null];
    const seen = new Set<number>();
    const stack = [shape];
    while (stack.length > 0) {
      const id = stack.pop() as number;
      if (seen.has(id)) continue;
      seen.add(id);
      const e = layers.ents.get(id);
      if (!e) continue;
      if (e.type === "VERTEX_POINT") {
        const point = layers.ents.get(refsOf(e.args)[0] ?? -1);
        const xyz = point?.type === "CARTESIAN_POINT" ? /\(([^()]*)\)\s*$/.exec(point.args)?.[1]?.split(",").map(Number) : undefined;
        if (xyz && xyz.length === 3 && xyz.every(Number.isFinite)) {
          const at: [number, number, number] = [(xyz[0] as number) * scale, (xyz[1] as number) * scale, (xyz[2] as number) * scale];
          for (let k = 0; k < 3; k++) {
            if (at[k] < (lo[k] as number)) {
              lo[k] = at[k];
              loAt[k] = at;
            }
            if (at[k] > (hi[k] as number)) {
              hi[k] = at[k];
              hiAt[k] = at;
            }
          }
        }
        continue;
      }
      for (const r of refsOf(e.args)) stack.push(r);
    }
    if (Number.isFinite(lo[0])) {
      box = { lo: lo as [number, number, number], hi: hi as [number, number, number] };
      layers.extremes.set(shape, [...new Set([...loAt, ...hiAt].filter((p): p is [number, number, number] => p !== null))]);
    }
  }
  layers.boxes.set(shape, box);
  return box;
}

/** A shape's extreme vertices in millimetres (see `StepLayers.extremes`), none when it has no box. */
export function extremesOfShape(layers: StepLayers, shape: number): readonly (readonly [number, number, number])[] {
  boxOfShape(layers, shape);
  return layers.extremes.get(shape) ?? [];
}

/** Whether two boxes agree to within 1% of the first's diagonal, and 0.1 mm. */
function boxesMatch(a: Box, b: Box): boolean {
  const diag = Math.hypot(...[0, 1, 2].map((k) => (a.hi[k] as number) - (a.lo[k] as number)));
  const tol = 0.01 * diag + 0.1;
  return [0, 1, 2].every((k) => Math.abs((a.lo[k] as number) - (b.lo[k] as number)) <= tol && Math.abs((a.hi[k] as number) - (b.hi[k] as number)) <= tol);
}

/** A mesh's box from its vertices, given as x, y, z triples. */
export function boxOfPositions(pos: readonly number[]): Box {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], pos[i + k] as number);
      hi[k] = Math.max(hi[k], pos[i + k] as number);
    }
  return { lo, hi };
}
