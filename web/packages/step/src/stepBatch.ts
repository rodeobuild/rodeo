// The text side of one STEP batch, as read.ts's readShapes takes it: the layers' table, the placed B-rep solids, the PMI
// sets by product, the tessellated bodies, the graphical PMI, the saved views and the draughting models each annotation is
// shown in, with the counts each adds to the skipped record (in the order it adds them). step.wasm's op 1 (../rust/src/batch.rs)
// gives all of it for one call once a program hands it the module; batchTextTs is the TypeScript of the same, and the fallback.

import { decodeLatin1, NO_WASM, triangleRows, FacesBuilder, type FlatFaces } from "@rodeo.build/format";
import type { MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { Property } from "@rodeo.build/vwx/building";
import { wasm } from "./wasm.ts";
import { layersOfStep, layerTableOf, type LayerTable, type LayerCand, type Box, type StepLayers } from "./stepLayers.ts";
import { placedSolidsOf, type PlacedFile, type PlacedSolid } from "./stepAssembly.ts";
import { graphicalPmiOf, graphicalPmiSurfacesOf, pmiKeyOf, pmiSetsOf, type PmiLine, type PmiSets, type PmiSurface } from "./stepPmi.ts";
import { savedViewsOf, shownInOf, type StepView } from "./stepViews.ts";
import { styledColours } from "./stepColours.ts";

/** A STEP piece's text that may hold more than B-rep solids and layers: tessellated geometry, PMI or its values. */
const STEP_MORE = /TESSELLATED|TRIANGULATED|COORDINATES_LIST|PRESENTATION_LAYER_ASSIGNMENT|ANNOTATION_|PROPERTY_DEFINITION|GEOMETRIC_TOLERANCE|DIMENSIONAL_SIZE|POLYLINE|CAMERA_MODEL_D3/;

/** A count a piece adds to the skipped record: its reason and how many. */
export type Skip = readonly [string, number];

type Rgb = { r: number; g: number; b: number };

/** A tessellated body as read.ts builds it into the tree: its path of groups, its name, its PMI key, its layer and its parts. */
export interface TessBody {
  readonly path: readonly string[];
  readonly name: string;
  readonly key: string;
  readonly layer: string | null;
  readonly parts: readonly { readonly color: Rgb | null; readonly faces: FlatFaces }[];
}

/** One batch's text side. */
export interface BatchText {
  /** the layers' table (layerOfMeshIn), or null when the batch's text has no layer assignments */
  readonly layers: LayerTable | null;
  /** the B-rep solids placed in the file's top frame, or null when the batch has no layers or no metric unit */
  readonly placed: readonly PlacedSolid[] | null;
  /** the PMI sets of each product, by its PMI key, or null when the batch has no layers */
  readonly products: ReadonlyMap<string, PmiSets> | null;
  /** what pmiSetsOf adds to the skipped record */
  readonly pmiSkipped: readonly Skip[];
  /** the tessellated bodies of the placed file (null when there is no placed file), with what they add to the skipped record */
  readonly tess: { readonly bodies: readonly TessBody[]; readonly count: number; readonly skipped: readonly Skip[] } | null;
  /** the graphical PMI's polylines and triangulated surfaces (before the batches' keys are compared) */
  readonly lines: readonly PmiLine[];
  readonly surfaces: readonly PmiSurface[];
  /** what graphicalPmiOf and graphicalPmiSurfacesOf add to the skipped record */
  readonly graphSkipped: readonly Skip[];
  /** the saved views (savedViewsOf) and what it adds to the skipped record */
  readonly views: readonly StepView[];
  readonly viewSkipped: readonly Skip[];
  /** shownInOf: each annotation occurrence with the draughting models it is shown in */
  readonly shownIn: readonly (readonly [number, readonly number[]])[];
}

/** The shape step.wasm's op 1 gives back (../rust/src/batch.rs), before it is made into a BatchText. */
interface WasmBatch {
  layers: [string, [string | null, Box | null][]][] | null;
  placed: PlacedSolid[] | null;
  products: [string, [string, Property[]][]][] | null;
  pmiSkipped: Skip[];
  tess: { bodies: { path: string[]; name: string; key: string; layer: string | null; parts: { color: number[] | null; faces: Float64Array }[] }[]; count: number; skipped: Skip[] } | null;
  lines: PmiLine[];
  surfaces: { tag: string; name: string; occurrence: number; triangles: Float64Array }[];
  graphSkipped: Skip[];
  views: StepView[];
  viewSkipped: Skip[];
  shownIn: [number, number[]][];
}

/** The batch's text side (readShapes): step.wasm's op 1 once a program hands it the module, else batchTextTs. */
export function batchTextOf(bytes: Uint8Array, shapes: boolean): BatchText {
  const r = wasm.call(1, [bytes, shapes]);
  return r === NO_WASM ? batchTextTs(bytes, shapes) : batchTextFrom(r as WasmBatch);
}

/** op 1 alone, for the checks: it throws where batchTextOf would fall back (no module, a trap, a hand-off to the TypeScript). */
export function batchTextWasm(bytes: Uint8Array, shapes: boolean): BatchText {
  return batchTextFrom(wasm.strict(1, [bytes, shapes]) as WasmBatch);
}

/** The TypeScript of batchTextOf, to the bit: the same pieces, read in the same order (the fallback, and what the module is checked against). */
export function batchTextTs(bytes: Uint8Array, shapes: boolean): BatchText {
  const text = decodeLatin1(bytes);
  const more = STEP_MORE.test(text);
  const layers: StepLayers | null = more || shapes ? layersOfStep(text) : null;
  const placed = layers ? placedSolidsOf(layers) : null;
  const pmiSkip: Record<string, number> = {};
  const products = layers ? pmiSetsOf(layers, pmiSkip) : null;
  const tess = placed ? tessOf(placed, text) : null;
  const graphSkip: Record<string, number> = {};
  const viewSkip: Record<string, number> = {};
  let lines: PmiLine[] = [];
  let surfaces: PmiSurface[] = [];
  let views: StepView[] = [];
  let shown: [number, number[]][] = [];
  if (layers) {
    lines = graphicalPmiOf(layers, graphSkip);
    surfaces = graphicalPmiSurfacesOf(layers, graphSkip);
    views = savedViewsOf(layers, viewSkip);
    const models = views.flatMap((v) => (v.draughtingModel !== undefined ? [v.draughtingModel] : []));
    shown = [...shownInOf(layers, models)].map(([o, at]) => [o, [...at]]);
  }
  return {
    layers: layers && text.includes("PRESENTATION_LAYER_ASSIGNMENT") ? layerTableOf(layers) : null,
    placed: placed ? placed.solids.filter((s) => s.kind === "brep") : null,
    products,
    pmiSkipped: entriesOf(pmiSkip),
    tess: tess && placed ? { bodies: tess.bodies, count: tess.count, skipped: [...placedSkipsOf(placed)] } : null,
    lines,
    surfaces,
    graphSkipped: entriesOf(graphSkip),
    views,
    viewSkipped: entriesOf(viewSkip),
    shownIn: shown,
  };
}

/** A record's entries, in the order its keys were first set. */
function entriesOf(rec: Record<string, number>): Skip[] {
  return Object.entries(rec);
}

/** What the placed file adds to the skipped record for its tessellated bodies: its own reasons, then the copies of solids. */
function placedSkipsOf(file: PlacedFile): Skip[] {
  const out: Skip[] = Object.entries(file.skipped);
  if (file.copies > 0) out.push(["tessellated copy of a solid", file.copies]);
  return out;
}

/** read.ts's tessellatedTreeOf as bodies: each tessellated body, its parts in the order their colours first appear, and the triangles counted. */
function tessOf(file: PlacedFile, text: string): { bodies: TessBody[]; count: number } {
  const solids = file.solids.filter((s) => s.kind === "tessellated");
  if (solids.length === 0) return { bodies: [], count: 0 };
  // a colour the file gives a body or one of its faces, as written (sRGB), by the entity it styles
  const colours = new Map<number, Rgb>();
  for (const c of styledColours(text)) colours.set(c.item, { r: c.color[0], g: c.color[1], b: c.color[2] });
  const bodies: TessBody[] = [];
  let count = 0;
  for (const body of solids) {
    const parts = new Map<string, { color: Rgb | null; faces: FacesBuilder }>();
    for (const face of body.faces ?? []) {
      const c = colours.get(face.id) ?? colours.get(body.shape);
      const key = c ? `${c.r},${c.g},${c.b}` : "";
      let part = parts.get(key);
      if (!part) {
        part = { color: c ?? null, faces: new FacesBuilder() };
        parts.set(key, part);
      }
      for (const t of face.triangles) {
        part.faces.add(t);
        count++;
      }
    }
    const built = [...parts.values()].map((p) => ({ color: p.color, faces: p.faces.done() }));
    bodies.push({ path: body.path, name: body.product || "Body", key: pmiKeyOf(body.product, body.definition), layer: body.layer, parts: built });
  }
  return { bodies, count };
}

/**
 * The tree of a batch's tessellated bodies (read.ts's tessellatedTreeOf node): each body in the groups its path names, its parts
 * named as its product, coloured, tagged with its layer and given its PMI sets from `products`. Null when there are no bodies.
 */
export function tessNodeOf(bodies: readonly TessBody[], products: ReadonlyMap<string, PmiSets> | null): MeshTreeNode | null {
  if (bodies.length === 0) return null;
  const top: MeshTreeNode = { parts: [], groups: [], instances: [] };
  for (const body of bodies) {
    let into = top;
    for (const name of body.path) {
      let group = into.groups.find((g) => g.name === name);
      if (!group) {
        group = { name, parts: [], groups: [], instances: [] };
        into.groups.push(group);
      }
      into = group;
    }
    const sets = products?.get(body.key);
    const extras = sets ? { extras: { step: { sets } } } : {};
    for (const p of body.parts) into.parts.push({ name: body.name, ...p.faces, ...(p.color ? { color: p.color } : {}), ...(body.layer ? { tag: body.layer } : {}), ...extras });
  }
  return top;
}

/** The flat triangles of a Float64Array (nine numbers each) as read.ts's faces: one array of nine numbers per triangle. */
function trianglesOf(flat: Float64Array): number[][] {
  return triangleRows(flat, true);
}

/**
 * A batch's triangles as the module gives them (nine numbers a triangle, one more run if the count is not whole), held
 * flat: the module's array is the corners as it is, and the starts are every ninth number (the same faces trianglesOf
 * makes, as one array of numbers each, without making them).
 */
function trianglesFlat(flat: Float64Array): FlatFaces {
  const n = flat.length;
  const count = Math.ceil(n / 9);
  const starts = new Uint32Array(count + 1);
  for (let i = 0; i <= count; i++) starts[i] = Math.min(9 * i, n);
  return { xyz: flat, starts };
}

/** step.wasm's op 1 made into a BatchText: the layers' table and the products as Maps, the bodies' triangles as arrays. */
function batchTextFrom(o: WasmBatch): BatchText {
  return {
    layers: o.layers === null ? null : new Map<string, LayerCand[]>(o.layers.map(([name, rows]) => [name, rows.map(([layer, box]) => ({ layer, box }))])),
    placed: o.placed,
    products: o.products === null ? null : new Map<string, PmiSets>(o.products.map(([key, sets]) => [key, Object.fromEntries(sets) as PmiSets])),
    pmiSkipped: o.pmiSkipped,
    tess:
      o.tess === null
        ? null
        : {
            bodies: o.tess.bodies.map((b) => ({
              path: b.path,
              name: b.name,
              key: b.key,
              layer: b.layer,
              parts: b.parts.map((p) => ({ color: p.color ? { r: p.color[0] as number, g: p.color[1] as number, b: p.color[2] as number } : null, faces: trianglesFlat(p.faces) })),
            })),
            count: o.tess.count,
            skipped: o.tess.skipped,
          },
    lines: o.lines,
    surfaces: o.surfaces.map((s) => ({ tag: s.tag, name: s.name, triangles: trianglesOf(s.triangles), occurrence: s.occurrence })),
    graphSkipped: o.graphSkipped,
    views: o.views,
    viewSkipped: o.viewSkipped,
    shownIn: o.shownIn,
  };
}
