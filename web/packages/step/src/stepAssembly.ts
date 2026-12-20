// Where each solid of a STEP assembly sits, read from the file's text (no OpenCascade). An assembly's parts are
// usages (NEXT_ASSEMBLY_USAGE_OCCURRENCE: the parent product's definition and the child's). Each usage is placed by
// a CONTEXT_DEPENDENT_SHAPE_REPRESENTATION whose representation relationship carries an ITEM_DEFINED_TRANSFORMATION:
// two axis placements, one in the child's representation and one in the parent's, the child's frame going to the
// parent's. Walking the usages down from the products nothing uses, each solid's box is carried to the top frame,
// in millimetres. A MAPPED_ITEM places the solids of its representation map the same way. occt-import-js applies these
// placements itself; this reading is what step.check.ts compares its parts with, and it gives each solid its layer.
//
// The rotation and translation are kept apart: a placement is `r` (nine numbers, the rotation's rows) and `t`
// (millimetres). A file whose length unit is not metric (stepLayers.ts's unit rule) gives no boxes.

import { boxOfPositions, boxOfShape, extremesOfShape, layersOfStep, refsOf, stringsOf, type Box, type StepLayers } from "./stepLayers.ts";
import { bodyFaces, isTessellatedBodyTs as isTessellatedBody, placedTriangles, tessContext, type TessContext, type TessFace } from "./stepTessellated.ts";

/** A list of a map's entry, made (and kept in the map) when it has none: appended to in place, not copied for each item. */
function listAt<K, V>(m: Map<K, V[]>, k: K): V[] {
  let list = m.get(k);
  if (!list) {
    list = [];
    m.set(k, list);
  }
  return list;
}

/**
 * Takes one of the placements a file may walk: an occurrence the walk reaches or a mapped item it follows. A product used
 * under several parents, or a map nested with repeats, reaches the same solids by every path, so a file can ask for more
 * than it holds; past a million (more solids than the editor opens) the rest is left out, and counted as a skip once.
 */
function takeWork(work: { left: number }, tctx: TessContext): boolean {
  if (work.left > 0) {
    work.left--;
    return true;
  }
  if (work.left === 0) {
    work.left = -1;
    tctx.skipped["assembly placements past the cap"] = (tctx.skipped["assembly placements past the cap"] ?? 0) + 1;
  }
  return false;
}

/** A rigid placement: a rotation (nine numbers, row by row) and a translation in millimetres. */
export interface Placement {
  readonly r: readonly number[];
  readonly t: readonly number[];
}

const IDENTITY: Placement = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };

/** `a` after `b`: a point p goes to a(b(p)). */
export function compose(a: Placement, b: Placement): Placement {
  const r = mat(a.r, b.r);
  const t = [0, 1, 2].map((i) => (a.r[3 * i] as number) * (b.t[0] as number) + (a.r[3 * i + 1] as number) * (b.t[1] as number) + (a.r[3 * i + 2] as number) * (b.t[2] as number) + (a.t[i] as number));
  return { r, t };
}

/** A placement's inverse. */
function inverse(p: Placement): Placement {
  const r = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => p.r[3 * j + i] as number));
  const t = [0, 1, 2].map((i) => -[0, 1, 2].reduce((s, j) => s + (r[3 * i + j] as number) * (p.t[j] as number), 0));
  return { r, t };
}

function mat(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) out.push([0, 1, 2].reduce((s, k) => s + (a[3 * i + k] as number) * (b[3 * k + j] as number), 0));
  return out;
}

/** The three numbers of a CARTESIAN_POINT or DIRECTION (its last parenthesised tuple), or null. */
function tupleOf(args: string | undefined): number[] | null {
  const xyz = args === undefined ? undefined : /\(([^()]*)\)\s*$/.exec(args)?.[1]?.split(",").map(Number);
  return xyz && xyz.length === 3 && xyz.every(Number.isFinite) ? xyz : null;
}

/** The frame of an AXIS2_PLACEMENT_3D as a placement (origin in millimetres), or null when a part of it is missing. */
function frameOf(ents: StepLayers["ents"], id: number, mmPerUnit: number): Placement | null {
  const e = ents.get(id);
  if (e?.type !== "AXIS2_PLACEMENT_3D") return null;
  const [o, z, x] = refsOf(e.args);
  if (o === undefined || z === undefined || x === undefined) return null;
  const origin = tupleOf(ents.get(o)?.args);
  const zv = tupleOf(ents.get(z)?.args);
  const xv = tupleOf(ents.get(x)?.args);
  if (!origin || !zv || !xv) return null;
  const unit = (v: number[]): number[] => {
    const n = Math.hypot(v[0] as number, v[1] as number, v[2] as number);
    return n === 0 ? [0, 0, 0] : v.map((c) => c / n);
  };
  const zu = unit(zv);
  // the reference direction made square to the axis, then y is z crossed with x
  const dot = xv.reduce((s, c, i) => s + c * (zu[i] as number), 0);
  const xu = unit(xv.map((c, i) => c - dot * (zu[i] as number)));
  const yu = [(zu[1] as number) * (xu[2] as number) - (zu[2] as number) * (xu[1] as number), (zu[2] as number) * (xu[0] as number) - (zu[0] as number) * (xu[2] as number), (zu[0] as number) * (xu[1] as number) - (zu[1] as number) * (xu[0] as number)];
  // columns are x, y, z: the rotation takes the frame's axes to the world's
  const r = [0, 1, 2].flatMap((i) => [xu[i] as number, yu[i] as number, zu[i] as number]);
  return { r, t: origin.map((c) => c * mmPerUnit) };
}

/** A solid's box as the eight corners of a placement applied to it, as the box of those. */
function placedBox(b: Box, p: Placement): Box {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) {
    const corner = [c & 1 ? b.hi[0] : b.lo[0], c & 2 ? b.hi[1] : b.lo[1], c & 4 ? b.hi[2] : b.lo[2]];
    for (let i = 0; i < 3; i++) {
      const v = [0, 1, 2].reduce((s, k) => s + (p.r[3 * i + k] as number) * (corner[k] as number), 0) + (p.t[i] as number);
      lo[i] = Math.min(lo[i] as number, v);
      hi[i] = Math.max(hi[i] as number, v);
    }
  }
  return { lo: lo as [number, number, number], hi: hi as [number, number, number] };
}

/** A solid of the assembly as it sits in the top frame: its box in millimetres, the entity it is, and its layer (null for none). */
export interface PlacedSolid {
  readonly box: Box;
  readonly shape: number;
  readonly layer: string | null;
  /** a B-rep solid (occt meshes it) or a tessellated body (stepTessellated.ts reads its triangles, placed in `faces`) */
  readonly kind: "brep" | "tessellated";
  /** the product definition the solid's representation belongs to (its entity number) */
  readonly definition: number;
  /** the name of the product the solid's definition is (productNameOfDefinition), or "" when it has none */
  readonly product: string;
  /** the names of the products between the file's top product and the solid's own, outermost first (the assembly's groups) */
  readonly path: readonly string[];
  /** a tessellated body's faces, placed in the top frame, in millimetres (none for a B-rep solid) */
  readonly faces?: readonly TessFace[];
  /** a B-rep solid's extreme vertices (stepLayers.ts `extremesOfShape`), placed in the top frame, in millimetres */
  readonly extremes?: readonly (readonly [number, number, number])[];
  /** a B-rep solid's STEP entity type (MANIFOLD_SOLID_BREP, SHELL_BASED_SURFACE_MODEL, ...), as occt names the part it meshes */
  readonly type?: string;
}

/** An assembly's solids as they sit in the top frame, and how many tessellated bodies were left out as copies of a B-rep solid. */
export interface PlacedFile {
  readonly solids: PlacedSolid[];
  /** tessellated bodies of a product that also has a B-rep solid: the same body twice, so the B-rep one is kept */
  readonly copies: number;
  /** what the tessellated reader left out, by reason */
  readonly skipped: Record<string, number>;
}

/**
 * Every solid of a STEP file's assembly, as its box in millimetres with the file's placements applied: one box per
 * occurrence, so a part used twice comes out twice. Null when the file's length unit is not metric.
 */
export function placedSolidBoxes(text: string): Box[] | null {
  return placedSolidsOf(layersOfStep(text))?.solids.filter((p) => p.kind === "brep").map((p) => p.box) ?? null;
}

/** The name of a product definition's product (PRODUCT_DEFINITION, its formation, then PRODUCT), or null when it has none. */
export function productNameOfDefinition(ents: ReadonlyMap<number, { type: string; args: string }>, definition: number): string | null {
  const pd = ents.get(definition);
  if (pd?.type !== "PRODUCT_DEFINITION") return null;
  const formation = ents.get(refsOf(pd.args)[0] ?? -1);
  if (!formation || !/^PRODUCT_DEFINITION_FORMATION/.test(formation.type)) return null;
  const product = ents.get(refsOf(formation.args)[0] ?? -1);
  return product?.type === "PRODUCT" ? (stringsOf(product.args)[1] ?? null) : null;
}

/**
 * The solids of an assembly, placed as placedSolidBoxes places them, each with its layer as the file's presentation
 * layer assignments give it (a solid of a product that carries a layer is tagged with it, however the product is named).
 * `layers` is the file's layers (layersOfStep), so the text is read once. Null when the unit is not metric.
 */
export function placedSolidsOf(layers: StepLayers): PlacedFile | null {
  const scale = layers.mmPerUnit;
  if (scale === null) return null;
  const { ents } = layers;
  const layerOfShape = new Map<number, string | null>(layers.shapes.map((s) => [s.shape, s.layer]));
  // every entity a presentation layer holds, tessellated bodies included (the B-rep ones are in layerOfShape too)
  const layerOfItem = new Map<number, string>();
  for (const e of ents.values()) {
    if (e.type !== "PRESENTATION_LAYER_ASSIGNMENT") continue;
    const name = stringsOf(e.args)[0] ?? "";
    for (const r of refsOf(e.args)) if (!layerOfItem.has(r)) layerOfItem.set(r, name);
  }
  const tctx = tessContext(ents, scale);
  // the definition and the product names above the one being walked, set by the walk below for solidsIn
  let here: { definition: number; product: string; path: readonly string[] } = { definition: 0, product: "", path: [] };
  // a product definition's shape representation, and the representations related to it by a shape relationship
  const repOfDefinition = new Map<number, number>();
  const definitionOfShape = new Map<number, number>();
  const shapeOfDefinition = new Map<number, number>();
  const linked = new Map<number, number[]>();
  const link = (a: number, b: number): void => {
    listAt(linked, a).push(b);
    listAt(linked, b).push(a);
  };
  const usages: { parent: number; child: number; nauo: number }[] = [];
  const placementOf = new Map<number, Placement>();
  const cdsrOfShape = new Map<number, number>();
  for (const [id, e] of ents) {
    if (e.type === "PRODUCT_DEFINITION_SHAPE" && refsOf(e.args)[0] !== undefined) {
      definitionOfShape.set(id, refsOf(e.args)[0] as number);
      shapeOfDefinition.set(refsOf(e.args)[0] as number, id);
    }
    if (e.type === "NEXT_ASSEMBLY_USAGE_OCCURRENCE") {
      const [parent, child] = refsOf(e.args);
      if (parent !== undefined && child !== undefined) usages.push({ parent, child, nauo: id });
    }
    if (e.type === "SHAPE_REPRESENTATION_RELATIONSHIP") {
      const [a, b] = refsOf(e.args);
      if (a !== undefined && b !== undefined) link(a, b);
    }
    if (e.type === "CONTEXT_DEPENDENT_SHAPE_REPRESENTATION") {
      const [rel, shape] = refsOf(e.args);
      if (rel !== undefined && shape !== undefined) cdsrOfShape.set(shape, rel);
    }
  }
  for (const e of ents.values()) {
    if (e.type !== "SHAPE_DEFINITION_REPRESENTATION") continue;
    const [shape, rep] = refsOf(e.args);
    const def = shape === undefined ? undefined : definitionOfShape.get(shape);
    if (def !== undefined && rep !== undefined && !repOfDefinition.has(def)) repOfDefinition.set(def, rep);
  }
  // a usage's placement: the relationship's two frames, the child's (first) taken to the parent's (second)
  for (const u of usages) {
    const pds = shapeOfDefinition.get(u.nauo);
    const rel = pds === undefined ? undefined : cdsrOfShape.get(pds);
    const complex = rel === undefined ? undefined : ents.get(rel);
    if (!complex) continue;
    // the relationship's refs: its two representations, then the ITEM_DEFINED_TRANSFORMATION
    const idt = refsOf(complex.args)[2];
    const item = idt === undefined ? undefined : ents.get(idt);
    if (item?.type !== "ITEM_DEFINED_TRANSFORMATION") continue;
    const [p1, p2] = refsOf(item.args);
    if (p1 === undefined || p2 === undefined) continue;
    const f1 = frameOf(ents, p1, scale);
    const f2 = frameOf(ents, p2, scale);
    if (f1 && f2) placementOf.set(u.nauo, compose(f2, inverse(f1)));
  }
  const children = new Map<number, { child: number; placement: Placement }[]>();
  const childIds = new Set<number>();
  for (const u of usages) {
    childIds.add(u.child);
    listAt(children, u.parent).push({ child: u.child, placement: placementOf.get(u.nauo) ?? IDENTITY });
  }
  const out: PlacedSolid[] = [];
  const onPath = new Set<number>();
  const work = { left: 1_000_000 };
  // a representation's solids, placed by `acc` (its own axis placement applies first). A MAPPED_ITEM places the
  // solids of its REPRESENTATION_MAP's mapped representation: the map's origin goes to the item's target frame, so a
  // point of the mapped representation goes to target(origin^-1(p)). The map is followed to a depth of 8.
  const solidsIn = (rep: number, acc: Placement, depth: number): void => {
    const e = ents.get(rep);
    if (!e || !/SHAPE_REPRESENTATION$/.test(e.type) || depth > 8) return;
    if (!takeWork(work, tctx)) return;
    // a representation's own axis placement puts its solids in its frame (occt applies it too)
    const items = refsOf(e.args).slice(0, -1);
    const axis = items.map((i) => ents.get(i)).findIndex((it) => it?.type === "AXIS2_PLACEMENT_3D");
    const frame = axis >= 0 ? frameOf(ents, items[axis] as number, scale) : null;
    const at = frame ? compose(acc, frame) : acc;
    for (const item of items) {
      const it = ents.get(item);
      if (it?.type === "MAPPED_ITEM") {
        const [map, target] = refsOf(it.args);
        const m = map === undefined ? undefined : ents.get(map);
        if (m?.type !== "REPRESENTATION_MAP" || target === undefined) continue;
        const [origin, mapped] = refsOf(m.args);
        const o = origin === undefined ? null : frameOf(ents, origin, scale);
        const t = frameOf(ents, target, scale);
        if (o && t && mapped !== undefined) solidsIn(mapped, compose(at, compose(t, inverse(o))), depth + 1);
        continue;
      }
      if (!it || (it.type !== "MANIFOLD_SOLID_BREP" && it.type !== "BREP_WITH_VOIDS" && it.type !== "SHELL_BASED_SURFACE_MODEL" && it.type !== "FACETED_BREP" && !isTessellatedBody(it.type))) continue;
      if (it && isTessellatedBody(it.type)) {
        // a tessellated body: its faces placed as the body's B-rep would be, and its box from their corners
        const faces = (bodyFaces(tctx, item) ?? []).map((f) => ({ id: f.id, triangles: placedTriangles(f.triangles, at) }));
        if (faces.length === 0) continue;
        out.push({ box: boxOfTriangles(faces), shape: item, layer: layerOfItem.get(item) ?? null, kind: "tessellated", definition: here.definition, product: here.product, path: here.path, faces });
        continue;
      }
      const b = boxOfShape(layers, item);
      if (b) {
        const extremes = extremesOfShape(layers, item).map((q) => [0, 1, 2].map((i) => [0, 1, 2].reduce((sum, k) => sum + (at.r[3 * i + k] as number) * (q[k] as number), 0) + (at.t[i] as number)) as [number, number, number]);
        out.push({ box: placedBox(b, at), shape: item, layer: layerOfShape.get(item) ?? null, kind: "brep", definition: here.definition, product: here.product, path: here.path, extremes, type: it.type });
      }
    }
  };
  // `chain` is the product names from the file's top product down to this definition, its own name last: a solid's
  // product is the last, and its groups are the names between (the top product's and its own are not groups, as occt's tree has none)
  const walk = (definition: number, acc: Placement, chain: readonly string[]): void => {
    if (onPath.has(definition) || onPath.size > 64) return;
    if (!takeWork(work, tctx)) return;
    onPath.add(definition);
    const rep = repOfDefinition.get(definition);
    if (rep !== undefined) {
      here = { definition, product: chain[chain.length - 1] ?? "", path: chain.slice(1, -1) };
      for (const r of [rep, ...(linked.get(rep) ?? [])]) solidsIn(r, acc, 0);
    }
    for (const c of children.get(definition) ?? []) walk(c.child, compose(acc, c.placement), [...chain, productNameOfDefinition(ents, c.child) ?? ""]);
    onPath.delete(definition);
  };
  for (const root of new Set([...children.keys(), ...repOfDefinition.keys()])) if (!childIds.has(root)) walk(root, IDENTITY, [productNameOfDefinition(ents, root) ?? ""]);
  // a tessellated body of a product that also has a B-rep solid is the same body twice: the B-rep one is kept
  const brepDefinitions = new Set(out.filter((p) => p.kind === "brep").map((p) => p.definition));
  const solids = out.filter((p) => p.kind === "brep" || !brepDefinitions.has(p.definition));
  return { solids, copies: out.length - solids.length, skipped: tctx.skipped };
}

/** A box round the corners of a set of faces' triangles (nine numbers each), in millimetres. */
function boxOfTriangles(faces: readonly TessFace[]): Box {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const f of faces)
    for (const t of f.triangles)
      for (let k = 0; k < 9; k++) {
        const a = k % 3;
        lo[a] = Math.min(lo[a] as number, t[k] as number);
        hi[a] = Math.max(hi[a] as number, t[k] as number);
      }
  return { lo: lo as [number, number, number], hi: hi as [number, number, number] };
}

/**
 * The layer of a mesh, matched to the placed solid it is by its box's centre (within half a millimetre, or 0.5% of
 * the box's diagonal). Undefined when no solid is there or the solids it matches are on different layers.
 */
export function layerOfPlacedBox(placed: readonly PlacedSolid[], box: Box): string | null | undefined {
  const centre = (b: Box): number[] => [0, 1, 2].map((k) => ((b.lo[k] as number) + (b.hi[k] as number)) / 2);
  const c = centre(box);
  const diag = Math.hypot(...[0, 1, 2].map((k) => (box.hi[k] as number) - (box.lo[k] as number)));
  const tol = Math.max(0.5, 0.005 * diag);
  const hits = placed.filter((p) => centre(p.box).every((v, k) => Math.abs(v - (c[k] as number)) <= tol));
  const first = hits[0];
  if (!first) return undefined;
  return hits.every((h) => h.layer === first.layer) ? first.layer : undefined;
}

/**
 * The B-rep solid a mesh is, by the solid's own vertices: occt cuts every edge at its end vertices, so the mesh of a solid
 * has a point at each vertex the solid has. The solid whose extreme vertices (`PlacedSolid.extremes`, up to six) all lie
 * on points of the mesh (`pos`, x, y, z triples in millimetres), within 0.01 mm or a millionth of the mesh's size. When
 * several do (a solid touching this one has its vertices on its mesh), the one whose box centre is nearest, if near and
 * clearly nearest. Unlike a box's centre alone this holds for a solid whose curved faces reach past its vertices.
 */
export function placedOnOf(placed: readonly PlacedSolid[], pos: readonly number[]): PlacedSolid | undefined {
  if (pos.length < 3) return undefined;
  const box = boxOfPositions(pos);
  const diag = Math.hypot(...[0, 1, 2].map((k) => (box.hi[k] as number) - (box.lo[k] as number)));
  const tol = Math.max(0.01, 1e-6 * diag);
  const inside = (q: readonly number[]): boolean => [0, 1, 2].every((k) => (q[k] as number) >= (box.lo[k] as number) - tol && (q[k] as number) <= (box.hi[k] as number) + tol);
  const candidates = placed.filter((p) => p.kind === "brep" && (p.extremes?.length ?? 0) > 0 && p.extremes!.every(inside));
  if (candidates.length === 0) return undefined;
  // the mesh's points in cells of 2 tol, so a vertex is looked for among the points of its cell and the cells beside it
  const cell = 2 * tol;
  const keyOf = (x: number, y: number, z: number): number => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) | 0;
  const grid = new Map<number, number[]>();
  for (let i = 0; i + 2 < pos.length; i += 3) {
    const key = keyOf(Math.floor((pos[i] as number) / cell), Math.floor((pos[i + 1] as number) / cell), Math.floor((pos[i + 2] as number) / cell));
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  }
  const onMesh = (q: readonly number[]): boolean => {
    const c = [0, 1, 2].map((k) => Math.floor((q[k] as number) / cell));
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const i of grid.get(keyOf((c[0] as number) + dx, (c[1] as number) + dy, (c[2] as number) + dz)) ?? [])
            if ([0, 1, 2].every((k) => Math.abs((pos[i + k] as number) - (q[k] as number)) <= tol)) return true;
    return false;
  };
  const hits = candidates.filter((p) => p.extremes!.every(onMesh));
  if (hits.length <= 1) return hits[0];
  // a solid that touches this one (a pin in its hole) has its vertices on this mesh too: of those, the solid whose box
  // centre is nearest the mesh's, when it is near (5% of the mesh's diagonal) and the next is further off
  const centre = (b: Box): number[] => [0, 1, 2].map((k) => ((b.lo[k] as number) + (b.hi[k] as number)) / 2);
  const c = centre(box);
  const off = (p: PlacedSolid): number => Math.max(...centre(p.box).map((v, k) => Math.abs(v - (c[k] as number))));
  const ranked = [...hits].sort((a, b) => off(a) - off(b));
  const [first, second] = ranked as [PlacedSolid, PlacedSolid];
  return off(first) <= Math.max(0.5, 0.05 * diag) && off(second) - off(first) > tol ? first : undefined;
}

/**
 * The B-rep solid a mesh is, by where it sits: the placed solid whose centre the mesh's box centre matches (within half a
 * millimetre, or 0.5% of the box's diagonal), when exactly one solid does. Its product's name is how the mesh is named.
 */
export function placedHitOf(placed: readonly PlacedSolid[], box: Box): PlacedSolid | undefined {
  const centre = (b: Box): number[] => [0, 1, 2].map((k) => ((b.lo[k] as number) + (b.hi[k] as number)) / 2);
  const c = centre(box);
  const diag = Math.hypot(...[0, 1, 2].map((k) => (box.hi[k] as number) - (box.lo[k] as number)));
  const tol = Math.max(0.5, 0.005 * diag);
  const hits = placed.filter((p) => p.kind === "brep" && centre(p.box).every((v, k) => Math.abs(v - (c[k] as number)) <= tol));
  return hits.length === 1 ? hits[0] : undefined;
}
