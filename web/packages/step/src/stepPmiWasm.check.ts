// Checks the PMI and saved views of step.wasm (the Rust in ../rust: pmi.rs and views.rs, probe ops 40 to 49) against
// stepPmi.ts and stepViews.ts, to the bit. Run from web/:
//   npx tsx packages/step/src/stepPmiWasm.check.ts </dev/null
// Made-up STEP texts built from fragments of every entity the PMI and view readers read (graphical PMI, dimensions with plus-minus
// limits, geometric tolerances of every kind with modifiers and datum systems, measures in each unit form, products, callouts linked
// to their elements, cameras with windows and draughting models), some shuffled, cut short and changed, and every public sample in
// STEP_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/step, recursively).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { layersOfStep, type Statement, type StepLayers } from "./stepLayers.ts";
import { subsOf } from "./stepTessellated.ts";
import {
  datumsOf,
  graphicalPmiOf,
  graphicalPmiSurfacesOf,
  lengthOf,
  measureOf,
  measureProperty,
  mmPerUnitOf,
  mmText,
  modifiersOf,
  OCCURRENCES,
  plusMinusTextOf,
  pmiKeyOf,
  pmiSetsOf,
  productOf,
  signedOf,
  toleranceKindOf,
} from "./stepPmi.ts";
import { pmiClassesOf, savedViewsOf, shownInOf } from "./stepViews.ts";
import { wasm } from "./wasm.ts";

const bytes = readFileSync(new URL("../step.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) {
  console.log("FAIL step.wasm does not start");
  process.exit(1);
}

let failures = 0;
let probes = 0;
let handedOver = 0;
let firstFail = "";
const counts: Record<string, number> = {};
const coverage = { texts: 0, lines: 0, surfaces: 0, products: 0, sets: 0, views: 0, classed: 0, skippedReasons: new Set<string>() };

function report(ok: boolean, what: string): void {
  if (ok) return;
  failures++;
  if (!firstFail) firstFail = what;
  if (failures <= 20) console.log(`FAIL ${what}`);
}

/** Compares op's result on input with the TypeScript's value, to the bit. A hand-off to the TypeScript is counted, not compared. */
function same(op: number, what: string, ts: () => unknown, input: unknown[]): void {
  probes++;
  counts[op] = (counts[op] ?? 0) + 1;
  let expected: unknown;
  try {
    expected = ts();
  } catch (e) {
    report(false, `${what}: TypeScript threw ${(e as Error).message}`);
    return;
  }
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    report(false, `${what}: the module threw ${(e as Error).message}`);
    return;
  }
  const d = differ(expected, got);
  if (d) report(false, `${what}: ${d}`);
}

/** Waits for the module to be in use again (after a trap it restarts in the background). */
async function settle(): Promise<void> {
  for (let i = 0; i < 400 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 25));
}

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
const int = (r: Rng, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const chance = (r: Rng, p: number): boolean => r() < p;

/** A STEP number as the file writes it, in the forms the readers take (and a few they refuse). */
function num(r: Rng): string {
  switch (int(r, 0, 11)) {
    case 0:
      return (int(r, -300, 300) / 100).toString();
    case 1:
      return `${int(r, 0, 50)}.`;
    case 2:
      return `${(r() * 10).toFixed(4)}E${int(r, -4, 3)}`;
    case 3:
      return `-${(r() * 3).toFixed(3)}`;
    case 4:
      return `+${int(r, 1, 40)}`;
    case 5:
      return `.${int(r, 1, 99)}`;
    case 6:
      return `${int(r, 1, 200)}`;
    case 7:
      return `1.${int(r, 0, 9)}E+${int(r, 0, 2)}`;
    case 8:
      return (r() * 50).toFixed(6);
    case 9:
      return `${int(r, 1, 9)}.E-${int(r, 0, 4)}`;
    case 10:
      return "x";
    default:
      return `${int(r, 1, 30)}`;
  }
}

/** A string literal, with the quotes the file doubles. */
function str(r: Rng, words: readonly string[]): string {
  return `'${pick(r, words).replace(/'/g, "''")}'`;
}

const NAMES = ["Bracket", "", "Plate 2", "it's", "Position.9", "A", "B", "diameter", "nominal value", "affected area", "validation property", "affected curve length", "area", "view 1", "Front"];

/** The entities of one made-up file, numbered as they are made. */
class Doc {
  readonly lines: string[] = [];
  private next = 1;
  readonly ids: number[] = [];
  add(body: string): number {
    const id = this.next++;
    this.lines.push(`#${id}=${body};`);
    this.ids.push(id);
    return id;
  }
  /** a reference to one of the entities made so far, or an unknown one now and then */
  any(r: Rng): string {
    if (this.ids.length === 0 || chance(r, 0.05)) return `#${int(r, 1, this.next + 3)}`;
    return `#${pick(r, this.ids)}`;
  }
}

function point(d: Doc, r: Rng): number {
  if (chance(r, 0.2)) return d.add(`DIRECTION('',(${num(r)},${num(r)}))`);
  return d.add(`CARTESIAN_POINT('',(${num(r)},${num(r)},${num(r)}))`);
}

function direction(d: Doc, r: Rng): number {
  return d.add(`DIRECTION('',(${num(r)},${num(r)},${num(r)}))`);
}

/** A length as a measure with the unit, in the forms the readers take: simple, complex with a name, or a non-length. */
function lengthMeasure(d: Doc, r: Rng, unit: number, value = num(r)): number {
  switch (int(r, 0, 9)) {
    case 0:
      return d.add(`(LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(${value}),#${unit}) REPRESENTATION_ITEM('nominal value'))`);
    case 1:
      return d.add(`MEASURE_WITH_UNIT(LENGTH_MEASURE(${value}),#${unit})`);
    case 2:
      return d.add(`LENGTH_MEASURE_WITH_UNIT(POSITIVE_LENGTH_MEASURE(${value}),#${unit})`);
    case 3:
      return d.add(`(REPRESENTATION_ITEM('${pick(r, NAMES)}') LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(${value}),#${unit}))`);
    case 4:
      return d.add(`AREA_MEASURE_WITH_UNIT(AREA_MEASURE(${value}),#${unit})`);
    case 5:
      return d.add(`LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(${value}),${d.any(r)})`);
    default:
      return d.add(`LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(${value}),#${unit})`);
  }
}

/** The unit: an SI length with a prefix, or an inch (a conversion from a millimetre measure), or a noise reference. */
function unitOf(d: Doc, r: Rng): number {
  const si = d.add(`SI_UNIT(${pick(r, [".MILLI.", "$", ".CENTI.", ".DECI.", ".KILO.", ".MICRO.", ".NANO.", ".PICO."])},.METRE.)`);
  if (chance(r, 0.25)) {
    const factor = d.add(`LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(${pick(r, ["25.4", "2.54E1", "1", "0.0254", "x"])}),#${si})`);
    return d.add(`(CONVERSION_BASED_UNIT('INCH',#${factor}) LENGTH_UNIT() NAMED_UNIT(*))`);
  }
  if (chance(r, 0.1)) return d.add(`SI_UNIT(.MILLI.,.GRAM.)`);
  return si;
}

/** The product chain: a product, its formation, definition, shape, and a shape aspect of the shape. */
function product(d: Doc, r: Rng, ctx: number): { pd: number; pds: number } {
  const p = d.add(`PRODUCT(${str(r, NAMES)},'','',(#${ctx}))`);
  const pdf = d.add(`PRODUCT_DEFINITION_FORMATION('','',#${p})`);
  const pd = d.add(`PRODUCT_DEFINITION('${pick(r, ["1", "", "2"])}','',#${pdf},#${ctx})`);
  const pds = d.add(`PRODUCT_DEFINITION_SHAPE('','',#${chance(r, 0.9) ? pd : d.any(r).slice(1)})`);
  return { pd, pds };
}

/** A shape aspect of a shape (or of a shape aspect, one level down). */
function shapeAspect(d: Doc, r: Rng, pds: number, pd: number): number {
  switch (int(r, 0, 7)) {
    case 0:
      return d.add(`SHAPE_ASPECT(${str(r, NAMES)},'',#${pd},.T.)`);
    case 1:
      return d.add(`DATUM(${str(r, NAMES)},'',#${pds},.F.,'${pick(r, ["A", "B", "", "C"])}')`);
    case 2:
      return d.add(`DATUM_FEATURE('f','',#${pds},.T.)`);
    case 3:
      return d.add(`PLACED_DATUM_TARGET_FEATURE('t','',#${pds},.T.)`);
    case 4:
      return d.add(`SHAPE_ASPECT('nested','',#${d.add(`SHAPE_ASPECT('inner','',#${pds},.T.)`)},.T.)`);
    case 5:
      return d.add(`SHAPE_ASPECT('x','',#${pds},.T.)`);
    default:
      return d.add(`SHAPE_ASPECT('y','',#${d.any(r).slice(1)},.T.)`);
  }
}

/** Datums: a DATUM with its letter, a compartment, a datum system. */
function datumSystem(d: Doc, r: Rng, pds: number): number {
  const datum = d.add(`DATUM('${pick(r, ["A", "B", "", "C", "It''s"])}','',#${pds},.F.,'${pick(r, ["A", "B", "C", ""])}')`);
  const drc = d.add(`DATUM_REFERENCE_COMPARTMENT('c','',#${datum},1)`);
  if (chance(r, 0.3)) d.add(`DATUM_REFERENCE_COMPARTMENT('d','',#${drc},2)`);
  return d.add(`DATUM_SYSTEM('sys',(#${drc}${chance(r, 0.5) ? `,#${datum}` : ""}))`);
}

const TOLERANCE_KINDS = ["POSITION_TOLERANCE", "FLATNESS_TOLERANCE", "CIRCULARITY_TOLERANCE", "ANGULARITY_TOLERANCE", "PARALLELISM_TOLERANCE", "GEOMETRIC_TOLERANCE", "CIRCULAR_RUNOUT_TOLERANCE", "TOTAL_RUNOUT_TOLERANCE"];
const MODIFIERS = [".MAXIMUM_MATERIAL_REQUIREMENT.", ".LEAST_MATERIAL_REQUIREMENT.", ".FREE_STATE.", ".TANGENT_PLANE.", ".SEPARATE_REQUIREMENT.", ".UNKNOWN_MODIFIER."];

/** A geometric tolerance on a shape aspect: simple, or complex with its modifiers, datum references and kind. */
function tolerance(d: Doc, r: Rng, sa: number, unit: number, ds: number): number {
  const kind = pick(r, TOLERANCE_KINDS);
  const mag = lengthMeasure(d, r, unit, pick(r, ["0.2032", "0.1", "-0.05", "1E-3", "x", "0"]));
  const name = pick(r, ["Position.9", "Flatness.1", "", "It''s", "Tol"]);
  if (chance(r, 0.4)) return d.add(`${kind}('${name}','',#${mag},#${sa})`);
  const mods = Array.from({ length: int(r, 0, 3) }, () => pick(r, MODIFIERS)).join(",");
  const parts = [`GEOMETRIC_TOLERANCE('${name}','',#${mag},#${sa})`];
  if (chance(r, 0.7)) parts.push(`GEOMETRIC_TOLERANCE_WITH_MODIFIERS((${mods}))`);
  if (chance(r, 0.7)) parts.push(`GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE((#${ds}))`);
  if (kind !== "GEOMETRIC_TOLERANCE") parts.push(`${kind}()`);
  return d.add(`(${parts.join(" ")})`);
}

/** A dimension on a shape aspect, its representation and its plus-minus limits (when it has them). */
function dimension(d: Doc, r: Rng, sa: number, unit: number, ctx: number): number {
  const size = chance(r, 0.6);
  const dim = size ? d.add(`DIMENSIONAL_SIZE(#${sa},'${pick(r, ["diameter", "", "nominal value", "It''s"])}')`) : d.add(`DIMENSIONAL_LOCATION('loc','',#${sa},#${d.any(r).slice(1)})`);
  const items: string[] = [];
  for (let i = int(r, 0, 2); i > 0; i--) {
    if (chance(r, 0.2)) items.push(`#${d.add(`DESCRIPTIVE_REPRESENTATION_ITEM('note',${str(r, ["the note", "x", "two words"])})`)}`);
    else items.push(`#${lengthMeasure(d, r, unit)}`);
  }
  const sdrKind = chance(r, 0.85) ? "SHAPE_DIMENSION_REPRESENTATION" : "REPRESENTATION";
  const sdr = d.add(`${sdrKind}((${items.join(",")}),#${ctx})`);
  d.add(`DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(#${dim},#${sdr})`);
  if (chance(r, 0.6)) {
    const range = chance(r, 0.6)
      ? d.add(`TOLERANCE_VALUE(#${lengthMeasure(d, r, unit, pick(r, ["-0.05", "0", "x"]))},#${lengthMeasure(d, r, unit, pick(r, ["0.1", "1.5", "-2"]))})`)
      : d.add(`LIMITS_AND_FITS(${str(r, ["G", "H", "", "F"])},${str(r, ["", "a", "b"])},${str(r, ["6", "7", "", "x"])},${str(r, ["ISO 286", "", "src"])})`);
    d.add(`PLUS_MINUS_TOLERANCE(#${range},#${dim})`);
  }
  return dim;
}

/** A property of a product's shape, its measure in the unit, and (sometimes) a callout's link to an element. */
function property(d: Doc, r: Rng, pds: number, unit: number, ctx: number, element?: number): void {
  const target = element !== undefined && chance(r, 0.5) ? calloutLink(d, r, element) : pds;
  const pd = d.add(`PROPERTY_DEFINITION(${str(r, ["validation property", "tolerance", "Validation Property", "area"])},'',#${target})`);
  const items: string[] = [];
  for (let i = int(r, 1, 2); i > 0; i--) {
    const measure = pick(r, ["AREA_MEASURE", "LENGTH_MEASURE", "VOLUME_MEASURE", "PLANE_ANGLE_MEASURE", "POSITIVE_LENGTH_MEASURE", "NUMBER_MEASURE"]);
    items.push(`#${d.add(`MEASURE_REPRESENTATION_ITEM(${str(r, NAMES)},${measure}(${num(r)}),#${unit})`)}`);
  }
  const rep = d.add(`REPRESENTATION('rep',(${items.join(",")}),#${ctx})`);
  d.add(`PROPERTY_DEFINITION_REPRESENTATION(#${pd},#${rep})`);
}

/** A callout that presents an element, linked to it by an association, and the link that carries the property. */
function calloutLink(d: Doc, r: Rng, element: number): number {
  const occ = annotation(d, r);
  const callout = d.add(`DRAUGHTING_CALLOUT(${str(r, NAMES)},(#${occ}))`);
  d.add(`DRAUGHTING_MODEL_ITEM_ASSOCIATION${chance(r, 0.2) ? "_WITH_PLACEHOLDER" : ""}('','',#${element},#${d.any(r).slice(1)},#${callout})`);
  return d.add(`CHARACTERIZED_ITEM_WITHIN_REPRESENTATION('',#${callout},#${d.any(r).slice(1)})`);
}

/** A graphical annotation occurrence: polylines, a curve set, a surface, a fill area. */
function annotation(d: Doc, r: Rng): number {
  const n = int(r, 1, 4);
  const pts = Array.from({ length: n }, () => `(${num(r)},${num(r)},${num(r)})`).join(",");
  const coords = d.add(`COORDINATES_LIST('',${n},(${pts}))`);
  const curve = d.add(`TESSELLATED_CURVE_SET('',#${coords},((1,2,3),(${int(r, 1, n)},${int(r, 1, n)})))`);
  const polyline = d.add(`POLYLINE('',(${Array.from({ length: 2 }, () => `#${point(d, r)}`).join(",")}))`);
  const surf = d.add(`COMPLEX_TRIANGULATED_SURFACE_SET('arrow',#${coords},3,$,(1,2,3,4),((1,2,3),(2,3,4)),((1,3,4)))`);
  const tri = d.add(`TRIANGULATED_SURFACE_SET('tri',#${coords},3,$,(1,2,3),((1,2,3)))`);
  const holder = d.add(`TESSELLATED_GEOMETRIC_SET('',(#${curve},#${polyline}))`);
  const surfHolder = d.add(chance(r, 0.5) ? `TESSELLATED_GEOMETRIC_SET('',(#${surf},#${tri}))` : `(REPOSITIONED_TESSELLATED_ITEM('',#${coords}) TESSELLATED_GEOMETRIC_SET('',(#${surf})))`);
  const fill = d.add(`ANNOTATION_FILL_AREA_OCCURRENCE('arrow',(#${ctx0(d)}),#${surfHolder})`);
  const occ = d.add(
    pick(r, [
      `TESSELLATED_ANNOTATION_OCCURRENCE('${pick(r, NAMES)}',(#${ctx0(d)}),#${holder})`,
      `ANNOTATION_CURVE_OCCURRENCE('${pick(r, NAMES)}',(#${ctx0(d)}),#${curve})`,
      `ANNOTATION_OCCURRENCE('${pick(r, NAMES)}',(#${ctx0(d)}),#${holder})`,
      `TESSELLATED_ANNOTATION_OCCURRENCE('${pick(r, NAMES)}',(#${ctx0(d)}),#${holder})`,
    ]),
  );
  void fill;
  return occ;
}

/** A context entity the other fragments can point at (the first one made, else a new one). */
function ctx0(d: Doc): number {
  return d.ids[0] ?? d.add("GEOMETRIC_REPRESENTATION_CONTEXT(3)");
}

/** A plane with its callouts, and a draughting model that shows them with a camera. */
function view(d: Doc, r: Rng, ctx: number, unit: number, element?: number): void {
  const origin = point(d, r);
  const axis = chance(r, 0.9) ? direction(d, r) : (d.add(`AXIS2_PLACEMENT_2D('',#${origin},$)`), direction(d, r));
  const refdir = chance(r, 0.7) ? `#${direction(d, r)}` : "$";
  const frame = d.add(`AXIS2_PLACEMENT_3D('${pick(r, ["", "frame"])}',#${origin},#${axis},${refdir})`);
  const pp = point(d, r);
  const placement = chance(r, 0.7) ? d.add(`AXIS2_PLACEMENT_${pick(r, ["2", "3"])}D('',#${point(d, r)},$)`) : "$";
  const win = d.add(`PLANAR_BOX('',${pick(r, ["30", "20.5", "-1", "x", "1E2"])},${pick(r, ["12", "0.5", "-3", "2"])},${placement === "$" ? "$" : `#${placement}`})`);
  const dist = pick(r, ["500.", "100.", "-3.", "x", "1.E2", "2"]);
  const vol = d.add(`VIEW_VOLUME(.${pick(r, ["PARALLEL", "CENTRAL", "PARALLEL", "BAD"])}.,#${pp},${dist},$,$,$,$,$,#${win})`);
  const camKind = chance(r, 0.85) ? "CAMERA_MODEL_D3" : "CAMERA_MODEL_D3_WITH_HLHSR";
  const cam = chance(r, 0.9) ? d.add(`${camKind}(${str(r, ["Top", "Front", "", "Iso view", " spaced "])},#${frame},#${vol})`) : d.add(`${camKind}('bad',#${d.any(r).slice(1)},#${vol})`);
  const items = [`#${cam}`];
  if (element !== undefined) items.push(`#${calloutLink(d, r, element)}`);
  if (chance(r, 0.5)) items.push(`#${annotation(d, r)}`);
  const plane = d.add(`ANNOTATION_PLANE(${str(r, ["Plane A", "", "Plane B"])},$,(#${items[items.length - 1]}))`);
  items.push(`#${plane}`);
  const dm = d.add(`DRAUGHTING_MODEL(${str(r, ["MBD_A", "", "MBD_B", "MBD_C"])},(${items.join(",")}),#${ctx})`);
  if (chance(r, 0.6)) d.add(`MODEL_GEOMETRIC_VIEW(${str(r, ["Top", "", "Iso"])},'',#${cam},#${dm})`);
  else d.add(`(CHARACTERIZED_ITEM_WITHIN_REPRESENTATION(${str(r, ["Front", "", "Side"])},'',#${cam},#${dm}) DEFAULT_MODEL_GEOMETRIC_VIEW('x',$))`);
  void unit;
}

/** A random entity with random arguments: noise the readers must skip or read without trouble. */
function noise(d: Doc, r: Rng): void {
  const types = ["CARTESIAN_POINT", "DIRECTION", "MEASURE_REPRESENTATION_ITEM", "PROPERTY_DEFINITION", "GEOMETRIC_TOLERANCE", "DIMENSIONAL_SIZE", "PLUS_MINUS_TOLERANCE", "TOLERANCE_VALUE", "DRAUGHTING_CALLOUT", "CAMERA_MODEL_D3", "VIEW_VOLUME", "PLANAR_BOX", "SHAPE_ASPECT", "MODEL_GEOMETRIC_VIEW", "DRAUGHTING_MODEL", "ANNOTATION_PLANE", "PRODUCT_DEFINITION_SHAPE", "SI_UNIT", "CONVERSION_BASED_UNIT", "FOO", "TESSELLATED_CURVE_SET", "POLYLINE", "LIMITS_AND_FITS", "DATUM", "DESCRIPTIVE_REPRESENTATION_ITEM"];
  const tokens = (): string => {
    const k = int(r, 0, 7);
    if (k === 0) return `'${pick(r, NAMES).replace(/'/g, "''")}'`;
    if (k === 1) return num(r);
    if (k === 2) return d.any(r);
    if (k === 3) return pick(r, [".T.", ".CENTRAL.", ".MAXIMUM_MATERIAL_REQUIREMENT.", "$", "*", ".ENUM_x."]);
    if (k === 4) return `(${Array.from({ length: int(r, 0, 3) }, () => d.any(r)).join(",")})`;
    if (k === 5) return `(${num(r)},${num(r)},${num(r)})`;
    return `${pick(r, types)}(${num(r)})`;
  };
  d.add(`${pick(r, types)}(${Array.from({ length: int(r, 0, 4) }, tokens).join(",")})`);
}

/** One made-up file: a unit, products, tolerances, dimensions, properties, annotations, views and noise, in a random order. */
function buildText(r: Rng): string {
  const d = new Doc();
  const ctx = d.add("GEOMETRIC_REPRESENTATION_CONTEXT(3)");
  const unit = unitOf(d, r);
  const parts: { pd: number; pds: number }[] = [];
  for (let i = int(r, 1, 3); i > 0; i--) parts.push(product(d, r, ctx));
  for (let i = int(r, 2, 9); i > 0; i--) {
    const { pd, pds } = pick(r, parts);
    const sa = shapeAspect(d, r, pds, pd);
    const k = int(r, 0, 9);
    if (k <= 2) tolerance(d, r, sa, unit, datumSystem(d, r, pds));
    else if (k <= 4) dimension(d, r, sa, unit, ctx);
    else if (k === 5) property(d, r, pds, unit, ctx);
    else if (k === 6) annotationOnElement(d, r, sa, pds, unit, ctx);
    else if (k === 7) view(d, r, ctx, unit, sa);
    else if (k === 8) annotation(d, r);
    else noise(d, r);
  }
  for (let i = int(r, 0, 4); i > 0; i--) noise(d, r);
  const body = [...d.lines];
  if (chance(r, 0.4)) for (let i = body.length - 1; i > 0; i--) {
    const j = int(r, 0, i);
    [body[i], body[j]] = [body[j] as string, body[i] as string];
  }
  return [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('made up'),'2;1');",
    "FILE_NAME('made.stp','',(''),(''),'','','');",
    "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 3 1 4 }'));",
    "ENDSEC;",
    "DATA;",
    ...body,
    "ENDSEC;",
    "END-ISO-10303-21;",
  ].join("\n");
}

/** A callout on a dimension, a tolerance or a datum: the element it presents, with the annotation it shows. */
function annotationOnElement(d: Doc, r: Rng, sa: number, pds: number, unit: number, ctx: number): void {
  const element = chance(r, 0.5) ? tolerance(d, r, sa, unit, datumSystem(d, r, pds)) : dimension(d, r, sa, unit, ctx);
  property(d, r, pds, unit, ctx, element);
}

// ---- the comparisons ----

/** The probes of one file's layers: graphical PMI, its surfaces, the PMI sets, the views and the classes, and the helpers of each statement. */
function probeFile(text: string, label: string, r: Rng): void {
  const u8 = Buffer.from(text, "latin1");
  const layers: StepLayers = layersOfStep(text);
  const scale = layers.mmPerUnit ?? 1;

  // graphical PMI: the lines, and the surfaces
  const skG: Record<string, number> = {};
  const lines = graphicalPmiOf(layers, skG);
  same(40, `${label} graphicalPmiOf`, () => ({ lines, skipped: Object.entries(skG) }), [u8]);
  const skS: Record<string, number> = {};
  const surfaces = graphicalPmiSurfacesOf(layers, skS);
  same(41, `${label} graphicalPmiSurfacesOf`, () => ({ surfaces, skipped: Object.entries(skS) }), [u8]);
  coverage.lines += lines.length;
  coverage.surfaces += surfaces.length;

  // the PMI sets by product
  const skP: Record<string, number> = {};
  const sets = pmiSetsOf(layers, skP);
  same(43, `${label} pmiSetsOf`, () => ({ products: [...sets].map(([p, s]) => [p, Object.entries(s)]), skipped: Object.entries(skP) }), [u8]);
  coverage.products += sets.size;
  coverage.sets += [...sets.values()].reduce((n, s) => n + Object.keys(s).length, 0);
  for (const k of Object.keys(skP)) coverage.skippedReasons.add(k);

  // the saved views and the classes they show
  const skV: Record<string, number> = {};
  const views = savedViewsOf(layers, skV);
  same(47, `${label} savedViewsOf`, () => ({ views, skipped: Object.entries(skV) }), [u8]);
  const models = [...layers.ents.keys()];
  const shown = shownInOf(layers, models);
  same(48, `${label} shownInOf`, () => [...shown].map(([o, s]) => [o, [...s]]), [u8]);
  const occurrences = [...layers.ents.entries()].filter(([, e]) => OCCURRENCES.has(e.type)).map(([id]) => id);
  const classes = pmiClassesOf(views, shown, occurrences);
  same(49, `${label} pmiClassesOf`, () => ({ classOf: [...classes.classOf], views: classes.views }), [u8]);
  coverage.views += views.length;
  if (classes.classOf.size > 0) coverage.classed++;

  // the helpers of every statement
  same(44, `${label} helpers`, () => helperRows(layers, scale), [u8]);

  // a measure and the signed text of some numbers, made up
  const measures = [...layers.ents.values()].map((e) => e.args).filter((a) => /_MEASURE\(/.test(a)).slice(0, 8);
  for (const m of measures) {
    const name = pick(r, ["", "n", "affected area"]);
    same(45, `${label} measureProperty`, () => measureProperty(name, m, scale), [Buffer.from(m, "latin1"), name, scale]);
  }
  const nums = Array.from({ length: int(r, 1, 6) }, () => (r() - 0.5) * pick(r, [1, 1000, 1e-6, 25.4]));
  same(46, `${label} signedOf`, () => nums.map((n) => [signedOf(n), mmText({ name: "", kind: "length", value: n })]), [nums]);
  const keyName = pick(r, ["", "Bracket", "#7"]);
  const keyDef = int(r, 1, 999);
  same(42, `${label} pmiKeyOf`, () => pmiKeyOf(keyName, keyDef), [keyName, keyDef]);
}

/** Each statement's helpers, as the module gives them: [id, measureOf, mmPerUnitOf, datumsOf, productOf, plusMinusTextOf, tolerance kind, modifiers, measureProperty, length, its text]. */
function helperRows(layers: StepLayers, scale: number): unknown[] {
  const rows: unknown[] = [];
  for (const [id, e] of layers.ents) {
    const m = measureOf(layers.ents, id);
    const length = m ? lengthOf(layers.ents, m, scale, "") : null;
    const parts: Statement[] = e.type === "" ? subsOf(e.args) : [e];
    rows.push([
      id,
      m,
      mmPerUnitOf(layers.ents, id),
      datumsOf(layers.ents, id),
      productOf(layers, id),
      plusMinusTextOf(layers, id, scale),
      toleranceKindOf(parts),
      modifiersOf(e),
      measureProperty("n", e.args, scale),
      length,
      mmText(length),
    ]);
  }
  return rows;
}

// ---- the made-up texts, and the public samples ----

function mutate(text: string, r: Rng): string {
  let out = text;
  for (let i = int(r, 1, 4); i > 0 && out.length > 0; i--) {
    const at = int(r, 0, out.length - 1);
    out = out.slice(0, at) + pick(r, ["#", "(", ")", "'", "$", ",", "9", "-", "E", " ", "."]) + out.slice(at + 1);
  }
  return out;
}

const N_TEXTS = Number(process.env.STEP_PMI_TEXTS ?? 400);
for (let i = 0; i < N_TEXTS; i++) {
  const r = mulberry32(0x5eed + i * 7919);
  const text = buildText(r);
  coverage.texts++;
  probeFile(text, `made-up ${i}`, r);
  if (i % 4 === 0) probeFile(text.slice(0, Math.floor((text.length * (0.3 + 0.6 * r())))), `made-up ${i} cut short`, r);
  if (i % 3 === 0) probeFile(mutate(text, r), `made-up ${i} changed`, r);
  if (i % 50 === 0) await settle();
}
await settle();

const samples = process.env.STEP_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/step");
function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(stp|step|p21|stpx)$/i.test(name)) out.push(p);
  }
  return out;
}
let sampleFiles: string[] = [];
try {
  sampleFiles = walk(samples, []).sort();
} catch {
  sampleFiles = [];
}
for (const path of sampleFiles) {
  const text = readFileSync(path).toString("latin1");
  const label = path.split("/").slice(-2).join("/");
  const r = mulberry32(text.length);
  probeFile(text, label, r);
  probeFile(text.slice(0, Math.floor(text.length / 2)), `${label} cut short`, r);
  await settle();
}

// timing on the largest sample: the graphical PMI and the PMI sets, the views, the TypeScript and the module
if (sampleFiles.length > 0) {
  const largest = sampleFiles.reduce((a, b) => (statSync(b).size > statSync(a).size ? b : a));
  const text = readFileSync(largest).toString("latin1");
  const u8 = Buffer.from(text, "latin1");
  const time = (label: string, ts: () => unknown, op: number, input: unknown[]): void => {
    const t0 = performance.now();
    ts();
    const tTs = performance.now() - t0;
    const t1 = performance.now();
    wasm.strict(op, input);
    console.log(`time ${label}: TypeScript ${tTs.toFixed(0)} ms, module ${(performance.now() - t1).toFixed(0)} ms`);
  };
  time(`pmiSetsOf of ${largest.split("/").slice(-2).join("/")}`, () => pmiSetsOf(layersOfStep(text), {}), 43, [u8]);
  time("graphicalPmiOf", () => graphicalPmiOf(layersOfStep(text), {}), 40, [u8]);
  time("savedViewsOf", () => savedViewsOf(layersOfStep(text), {}), 47, [u8]);
}

console.log(`coverage: ${coverage.texts} made-up texts, ${coverage.lines} polylines, ${coverage.surfaces} triangulated surfaces, ${coverage.products} products with ${coverage.sets} sets, ${coverage.views} saved views, ${coverage.classed} files with classes, ${coverage.skippedReasons.size} skipped reasons (${[...coverage.skippedReasons].sort().join("; ")}), ${sampleFiles.length} public samples`);
console.log(`${probes} probes (ops ${Object.entries(counts).map(([o, n]) => `${o}: ${n}`).join(", ")}), ${handedOver} given to the TypeScript`);
console.log(`${failures === 0 ? "ok  " : "FAIL"} stepPmiWasm: ${failures === 0 ? "every probe the TypeScript's, to the bit" : `${failures} differences, first: ${firstFail}`}`);
if (failures > 0) process.exitCode = 1;
