// Checks the layers and tessellated geometry of step.wasm (the Rust in ../rust: layers.rs and tess.rs, probe ops 10 to 19)
// against stepLayers.ts and stepTessellated.ts, to the bit. Run from web/:
//   npx tsx packages/step/src/stepLayersWasm.check.ts </dev/null
// Made-up STEP texts (structured products, layers and tessellated bodies; random soup of every entity type with random
// arguments; mutants of both; the same cut short; argument lists nested past the module's limit) and every public sample
// in STEP_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/step, recursively), each read by every probe. Made-up
// numbers, placements and boxes go through ops 15 and 19. The largest sample is timed both ways.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { boxOfPositions, boxOfShape, extremesOfShape, layerOfMesh, layersOfStep, refsOf, statementsOf, stringsOf, type Box } from "./stepLayers.ts";
import { bodyFaces, faceTriangles, linesOf, placedLine, placedTriangles, subsOf, surfaceTriangles, tessContext, valuesOf } from "./stepTessellated.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../step.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("step.wasm did not start");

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

function report(ok: boolean, what: string): void {
  if (ok) return;
  failures++;
  if (!firstFail) firstFail = what;
  if (failures <= 20) console.log(`FAIL ${what}`);
}

/**
 * Compares op's result on input with the TypeScript's value, to the bit. With mayTrap (a file nested past the module's
 * stack), the module may give the file to the TypeScript instead: NO_WASM, which then reads the file as the TypeScript does.
 */
function same(op: number, what: string, ts: () => unknown, input: unknown[], mayTrap = false): void {
  probes++;
  counts[op] = (counts[op] ?? 0) + 1;
  let expected: unknown;
  try {
    expected = ts();
  } catch (e) {
    // the TypeScript gave up (a stack overflow on deep nesting): the module must give the file to it, not an answer
    const got = wasm.call(op, input);
    report(got === NO_WASM, `${what}: TypeScript threw ${(e as Error).name}, the module gave a value`);
    if (got === NO_WASM) handedOver++;
    return;
  }
  let got: unknown;
  if (mayTrap) {
    got = wasm.call(op, input);
    if (got === NO_WASM) {
      handedOver++;
      return;
    }
  } else {
    try {
      got = wasm.strict(op, input);
    } catch (e) {
      report(false, `${what}: the module threw ${(e as Error).message}`);
      return;
    }
  }
  const d = differ(expected, got);
  if (d) report(false, `${what}: ${d}`);
}

/** Waits for the module to be in use again (after a trap it restarts in the background). */
async function settle(): Promise<void> {
  for (let i = 0; i < 400 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 25));
}

type Rng = () => number;

/** A seeded generator (mulberry32), so a failure can be run again. */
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

function pick<T>(r: Rng, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)] as T;
}

function int(r: Rng, lo: number, hi: number): number {
  return lo + Math.floor(r() * (hi - lo + 1));
}

const NUMS = ["0", "1", "-2", "+3.", ".5", "-.25", "1E3", "1.5e-2", "-0", "0.0254", "25.4", "1E400", "2.5E+2", "7.", "12345678901234567890", "3.14159265358979", "1.2.3", "E5", "-", "+", "5E", "1e+", "-1E-400", "2.0E-3"];
const STRS = ["'a'", "'it''s'", "''", "'x;y'", "'(1,2)'", "'#5'", "'ENDSEC'", "'a''b''c'", "'LENGTH_UNIT()'", "'/* not */'"];
const LAYERS = ["A", "B", "", "it''s", "Layer 1", "Hidden", "x.y", "'"];
const NAMES = ["Part", "Assy ''A''", "P 1", "", "x", "Part", "Hole"];
const PREFIXES = ["$", ".MILLI.", ".CENTI.", ".DECI.", ".KILO.", ".MICRO.", ".NANO.", ".FOO.", ".KILO"];
const TYPES = [
  "PRESENTATION_LAYER_ASSIGNMENT", "SHAPE_DEFINITION_REPRESENTATION", "SHAPE_REPRESENTATION_RELATIONSHIP", "SHAPE_REPRESENTATION",
  "ADVANCED_BREP_SHAPE_REPRESENTATION", "MANIFOLD_SOLID_BREP", "FACETED_BREP", "BREP_WITH_VOIDS", "SHELL_BASED_SURFACE_MODEL",
  "CLOSED_SHELL", "VERTEX_POINT", "CARTESIAN_POINT", "PRODUCT", "PRODUCT_DEFINITION_FORMATION", "PRODUCT_DEFINITION",
  "PRODUCT_DEFINITION_SHAPE", "SI_UNIT", "CONVERSION_BASED_UNIT", "LENGTH_MEASURE_WITH_UNIT", "MEASURE_WITH_UNIT",
  "GLOBAL_UNIT_ASSIGNED_CONTEXT", "COORDINATES_LIST", "COMPLEX_TRIANGULATED_FACE", "TRIANGULATED_FACE",
  "COMPLEX_TRIANGULATED_SURFACE_SET", "TRIANGULATED_SURFACE_SET", "TESSELLATED_SOLID", "TESSELLATED_SHELL",
  "TESSELLATED_CURVE_SET", "POLYLINE", "TESSELLATED_GEOMETRIC_SET", "TESSELLATED_ANNOTATION_OCCURRENCE", "ANNOTATION_OCCURRENCE",
  "ANNOTATION_CURVE_OCCURRENCE", "ANNOTATION_FILL_AREA_OCCURRENCE", "GEOMETRIC_CURVE_SET", "GEOMETRIC_SET", "ADVANCED_FACE", "NAME_ATTRIBUTE", "X",
];

const num = (r: Rng): string => (r() < 0.5 ? pick(r, NUMS) : (r() * 200 - 100).toFixed(int(r, 0, 6)));
const ref = (r: Rng, n: number): string => `#${int(r, 1, n + 3)}`;
const refs = (r: Rng, n: number): string => `(${Array.from({ length: int(r, 0, 5) }, () => ref(r, n)).join(",")})`;
const ints = (r: Rng): string => `(${Array.from({ length: int(r, 0, 6) }, () => pick(r, ["0", "1", "2", "3", "4", "5", "7", "-1", "1.5", "99", "2.0"])).join(",")})`;
const lists = (r: Rng): string => `(${Array.from({ length: int(r, 0, 3) }, () => ints(r)).join(",")})`;
const tuples = (r: Rng): string => `(${Array.from({ length: int(r, 0, 5) }, () => (r() < 0.9 ? `(${num(r)},${num(r)},${num(r)})` : `(${num(r)},${num(r)})`)).join(",")})`;

/** Random argument text of an entity whose type has no template. */
function arg(r: Rng, n: number, depth: number): string {
  const x = r();
  if (x < 0.25) return ref(r, n);
  if (x < 0.4) return num(r);
  if (x < 0.5) return pick(r, STRS);
  if (x < 0.55) return pick(r, ["$", "*"]);
  if (x < 0.6) return pick(r, [".T.", ".F.", ".METRE.", ".MILLI.", ".x.", "._.", "..", ".A_B."]);
  if (x < 0.75 && depth < 3) return `(${Array.from({ length: int(r, 0, 4) }, () => arg(r, n, depth + 1)).join(",")})`;
  if (x < 0.8) return pick(r, ["#", "#x", "LENGTH_MEASURE(2.5)", "SI_UNIT($,.METRE.)", "(LENGTH_UNIT())"]);
  return ref(r, n);
}

/** One entity's arguments: a template for the types that matter here, else random arguments. */
function argsOf(r: Rng, type: string, n: number): string {
  const c = () => ref(r, n);
  if (r() < 0.4) return Array.from({ length: int(r, 0, 4) }, () => arg(r, n, 0)).join(",");
  switch (type) {
    case "COORDINATES_LIST":
      return `'',${int(r, 0, 6)},${tuples(r)}`;
    case "COMPLEX_TRIANGULATED_FACE":
      return `'',${c()},${int(r, 0, 5)},$,$,${ints(r)},${lists(r)},${lists(r)}`;
    case "TRIANGULATED_FACE":
      return `'',${c()},${int(r, 0, 5)},$,$,${ints(r)},${lists(r)}`;
    case "COMPLEX_TRIANGULATED_SURFACE_SET":
      return `'',${c()},${int(r, 0, 5)},$,${ints(r)},${lists(r)},${lists(r)}`;
    case "TRIANGULATED_SURFACE_SET":
      return `'',${c()},${int(r, 0, 5)},$,${ints(r)},${lists(r)}`;
    case "TESSELLATED_SOLID":
    case "TESSELLATED_SHELL":
      return `'',${refs(r, n)},$`;
    case "TESSELLATED_CURVE_SET":
      return `'',${c()},${lists(r)}`;
    case "POLYLINE":
    case "TESSELLATED_GEOMETRIC_SET":
    case "GEOMETRIC_SET":
    case "GEOMETRIC_CURVE_SET":
      return `'',${refs(r, n)}`;
    case "TESSELLATED_ANNOTATION_OCCURRENCE":
    case "ANNOTATION_OCCURRENCE":
    case "ANNOTATION_CURVE_OCCURRENCE":
    case "ANNOTATION_FILL_AREA_OCCURRENCE":
      return `'',${refs(r, n)},${c()}`;
    case "CARTESIAN_POINT":
      return `'',${r() < 0.9 ? `(${num(r)},${num(r)},${num(r)})` : `(${num(r)},${num(r)})`}`;
    case "VERTEX_POINT":
      return `'',${c()}`;
    case "SHAPE_REPRESENTATION":
    case "ADVANCED_BREP_SHAPE_REPRESENTATION":
      return `'',${refs(r, n)},${c()}`;
    case "SHAPE_DEFINITION_REPRESENTATION":
      return `${c()},${c()}`;
    case "SHAPE_REPRESENTATION_RELATIONSHIP":
      return `'','',${c()},${c()}`;
    case "PRESENTATION_LAYER_ASSIGNMENT":
      return `'${pick(r, LAYERS)}',' ',${refs(r, n)}`;
    case "PRODUCT":
      return `'${pick(r, NAMES)}','${pick(r, NAMES)}','',(${c()})`;
    case "PRODUCT_DEFINITION_FORMATION":
      return `'','',${c()}`;
    case "PRODUCT_DEFINITION":
      return `'','',${c()},${c()}`;
    case "PRODUCT_DEFINITION_SHAPE":
      return `'','',${c()}`;
    case "SI_UNIT":
      return `${pick(r, PREFIXES)},.METRE.`;
    case "CONVERSION_BASED_UNIT":
      return `'INCH',${c()}`;
    case "LENGTH_MEASURE_WITH_UNIT":
    case "MEASURE_WITH_UNIT":
      return `LENGTH_MEASURE(${num(r)}),${c()}`;
    case "GLOBAL_UNIT_ASSIGNED_CONTEXT":
      return `${refs(r, n)}`;
    default:
      return Array.from({ length: int(r, 0, 4) }, () => arg(r, n, 0)).join(",");
  }
}

/** Random STEP text of `count` statements in the DATA section, with the odd complex instance and stray statement. */
function soup(r: Rng, count: number): string {
  const lines: string[] = [];
  for (let k = 1; k <= count; k++) {
    const x = r();
    if (x < 0.08) {
      // a complex instance: its entities one after another
      lines.push(`#${k}=(${pick(r, TYPES)}(${argsOf(r, "X", count)}) ${pick(r, ["LENGTH_UNIT()", "NAMED_UNIT(*)", "GEOMETRIC_REPRESENTATION_ITEM()", "TESSELLATED_CURVE_SET('',#2,((1,2,3)))"])}(${argsOf(r, "X", count)}));`);
    } else if (x < 0.1) {
      lines.push(`#${k}=(${pick(r, ["LENGTH_UNIT()", "NAMED_UNIT(*)"])} ${pick(r, ["SI_UNIT(.MILLI.,.METRE.)", "SI_UNIT($,.METRE.)", "SI_UNIT(.KILO.,.METRE.)"])});`);
    } else if (x < 0.12) {
      lines.push(`#${k}=${pick(r, ["JUNK('a;b')", "PRODUCT('p'", "X(1,2", "#7 ", "FOO()"])};`);
    } else {
      const type = pick(r, TYPES);
      lines.push(`#${k}=${type}(${argsOf(r, type, count)});`);
    }
  }
  return lines.join("\n");
}

const PRODUCT_PREFIX = "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));\nENDSEC;\nDATA;\n";
const PRODUCT_SUFFIX = "\nENDSEC;\nEND-ISO-10303-21;\n";

/** A file of structured content: products with solids on layers, a length unit (SI or conversion-based), and tessellated bodies. */
function structured(r: Rng): string {
  const out: string[] = [];
  let id = 0;
  const add = (body: string): number => {
    id++;
    out.push(`#${id}=${body};`);
    return id;
  };
  // the length unit: an SI prefix, a conversion-based unit, or none
  const unitKind = r();
  let ctx: number;
  if (unitKind < 0.4) {
    const si = add(`(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(${pick(r, PREFIXES)},.METRE.))`);
    ctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${si})) REPRESENTATION_CONTEXT('',''))`);
  } else if (unitKind < 0.8) {
    const si = add(`SI_UNIT(${pick(r, PREFIXES)},.METRE.)`);
    const measure = add(`${pick(r, ["LENGTH_MEASURE_WITH_UNIT", "MEASURE_WITH_UNIT"])}(LENGTH_MEASURE(${pick(r, ["25.4", "0.0254", "1.0E-3", "2.54", "1E400", "-1", "3."])}),#${si})`);
    const inch = add(`(CONVERSION_BASED_UNIT('INCH',#${measure}) LENGTH_UNIT() NAMED_UNIT(*))`);
    ctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${inch})) REPRESENTATION_CONTEXT('',''))`);
  } else {
    ctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) REPRESENTATION_CONTEXT('',''))`);
    if (r() < 0.5) add(`SI_UNIT(${pick(r, PREFIXES)},.METRE.)`);
  }
  const rels: string[] = [];
  const nProducts = int(r, 1, 3);
  for (let p = 0; p < nProducts; p++) {
    const product = add(`PRODUCT('p${p}','${pick(r, NAMES)}','',(#${ctx}))`);
    const formation = add(`PRODUCT_DEFINITION_FORMATION('','',#${product})`);
    const definition = add(`PRODUCT_DEFINITION('','',#${formation},#${ctx})`);
    const shapeDef = add(`PRODUCT_DEFINITION_SHAPE('','',#${definition})`);
    const reps: number[] = [];
    const nSolids = int(r, 1, 4);
    for (let s = 0; s < nSolids; s++) {
      const verts: number[] = [];
      for (let v = 0; v < int(r, 1, 6); v++) {
        const cp = add(`CARTESIAN_POINT('',(${num(r)},${num(r)},${num(r)}))`);
        verts.push(add(`VERTEX_POINT('',#${cp})`));
      }
      const face = add(`ADVANCED_FACE('',(${verts.map((x) => `#${x}`).join(",")}),#${ctx},.T.)`);
      const shell = add(`CLOSED_SHELL('',(#${face}))`);
      const brep = add(`${pick(r, ["MANIFOLD_SOLID_BREP", "FACETED_BREP", "BREP_WITH_VOIDS", "SHELL_BASED_SURFACE_MODEL"])}('s${s}',#${shell})`);
      if (r() < 0.6) out.push(`#${++id}=PRESENTATION_LAYER_ASSIGNMENT('${pick(r, LAYERS)}','',(#${brep}));`);
      if (r() < 0.3) out.push(`#${++id}=PRESENTATION_LAYER_ASSIGNMENT('${pick(r, LAYERS)}','',(#${brep}));`);
      reps.push(add(`${pick(r, ["SHAPE_REPRESENTATION", "ADVANCED_BREP_SHAPE_REPRESENTATION"])}('',(#${brep}),#${ctx})`));
    }
    for (const rep of reps) rels.push(`#${++id}=SHAPE_DEFINITION_REPRESENTATION(#${shapeDef},#${rep});`);
    if (reps.length > 1 && r() < 0.5) rels.push(`#${++id}=SHAPE_REPRESENTATION_RELATIONSHIP('','',#${reps[0]},#${reps[1]});`);
    if (reps.length > 1 && r() < 0.3) rels.push(`#${++id}=SHAPE_REPRESENTATION_RELATIONSHIP('','',#${reps[reps.length - 1]},#${reps[0]});`);
  }
  // a Rodeo-style product: all its solids in one representation
  if (r() < 0.5) {
    const cp = add(`CARTESIAN_POINT('',(${num(r)},${num(r)},${num(r)}))`);
    const vp = add(`VERTEX_POINT('',#${cp})`);
    const b = add(`MANIFOLD_SOLID_BREP('',#${add(`CLOSED_SHELL('',(#${add(`ADVANCED_FACE('',(#${vp}),#${ctx},.T.)`)}))`)})`);
    rels.push(`#${++id}=PRESENTATION_LAYER_ASSIGNMENT('${pick(r, LAYERS)}','',(#${b}));`);
  }
  // tessellated geometry: coordinates, faces, sets and polylines, with and without a pnindex
  const nCoords = int(r, 0, 6);
  const coords = add(`COORDINATES_LIST('',${nCoords},(${Array.from({ length: nCoords }, () => `(${num(r)},${num(r)},${num(r)})`).join(",")}))`);
  const f1 = add(`COMPLEX_TRIANGULATED_FACE('',#${coords},${nCoords},$,$,(${Array.from({ length: int(r, 0, 5) }, () => int(r, 0, nCoords + 1)).join(",")}),((1,2,3,4),(2,3,4)),((1,3,2,4,5)))`);
  const f2 = add(`TRIANGULATED_FACE('',#${coords},3,$,$,(1,2,3),((1,2,3),(2,3,${int(r, 1, nCoords + 1)}),(1,2)))`);
  add(`TESSELLATED_SOLID('',(#${f1},#${f2},#${ctx}),$)`);
  add(`TESSELLATED_SHELL('',(#${f1}),$)`);
  const sset = add(`COMPLEX_TRIANGULATED_SURFACE_SET('',#${coords},${nCoords},$,(1,2,3,4),((1,2,3),(3,2,1,4)),((1,2,3)))`);
  add(`TRIANGULATED_SURFACE_SET('',#${coords},${nCoords},$,(1,2,3),((1,2,3),(2,3,4)))`);
  const curve = add(`TESSELLATED_CURVE_SET('',#${coords},((1,2,3),(2,4),(1,9),()))`);
  const pt = add(`CARTESIAN_POINT('',(${num(r)},${num(r)},${num(r)}))`);
  const poly = add(`POLYLINE('',(#${pt},#${pt},#${coords}))`);
  const tgs = add(`TESSELLATED_GEOMETRIC_SET('',(#${curve},#${poly},#${sset}))`);
  add(`ANNOTATION_OCCURRENCE('',(#${ctx}),#${tgs})`);
  add(`(GEOMETRIC_REPRESENTATION_ITEM() TESSELLATED_CURVE_SET('',#${coords},((1,2))) POLYLINE('',(#${pt},#${pt})))`);
  add(`GEOMETRIC_CURVE_SET('',(#${curve},#${poly}))`);
  add(`GEOMETRIC_SET('',(#${tgs}))`);
  if (r() < 0.5) out.push(`#${++id}=ANNOTATION_CURVE_OCCURRENCE('',#${poly},#${tgs});`);
  // shuffle some statements, so a relationship can come before the shapes it names
  const body = [...out, ...rels];
  if (r() < 0.5) body.reverse();
  return PRODUCT_PREFIX + body.join("\n") + PRODUCT_SUFFIX;
}

/** A random mutation of a text: a cut, a flipped character, a line dropped or doubled, a comment, a stray quote. */
function mutate(r: Rng, text: string): string {
  const at = Math.floor(r() * text.length);
  switch (int(r, 0, 9)) {
    case 0:
      return text.slice(0, at);
    case 1:
      return text.slice(0, at) + pick(r, [";", "(", ")", "'", "#", ",", ".", "$", "*", "/", "\n", " ", "\r"]) + text.slice(at + 1);
    case 2: {
      const lines = text.split("\n");
      lines.splice(int(r, 0, lines.length - 1), 1);
      return lines.join("\n");
    }
    case 3: {
      const lines = text.split("\n");
      const k = int(r, 0, lines.length - 1);
      lines.splice(k, 0, lines[k] ?? "");
      return lines.join("\n");
    }
    case 4:
      return text.slice(0, at) + "/* a comment */" + text.slice(at);
    case 5:
      return text.slice(0, at) + "/* unterminated" + text.slice(at);
    case 6:
      return text.slice(0, at) + "\nENDSEC;\n" + text.slice(at);
    case 7:
      return text.slice(0, at) + "'" + text.slice(at);
    case 8:
      return text.slice(0, at) + "\nDATA;\n" + text.slice(at);
    default:
      return text.slice(0, at) + "\r" + text.slice(at);
  }
}

/** The keys the box probe reads: every shape (a few hundred at most) and a spread of the other statements. */
function keysFor(text: string): number[] {
  const ents = statementsOf(text);
  const all = [...ents.keys()];
  const shapes = layersOfStep(text).shapes.map((s) => s.shape);
  const spread = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 150)) === 0);
  return [...new Set([...shapes.slice(0, 300), ...spread])];
}

/** The layer queries: each product's candidates' boxes (exact and nudged), and some made-up boxes. */
function queriesFor(text: string, r: Rng): [string, Box][] {
  const L = layersOfStep(text);
  const out: [string, Box][] = [];
  const names = [...new Set(L.shapes.map((s) => s.product))].slice(0, 12);
  for (const name of names) {
    for (const s of L.shapes.filter((x) => x.product === name).slice(0, 6)) {
      const b = boxOfShape(L, s.shape);
      if (b) {
        out.push([name, b]);
        out.push([name, { lo: [b.lo[0] + 0.05, b.lo[1], b.lo[2]], hi: [b.hi[0], b.hi[1] - 0.2, b.hi[2]] }]);
      }
    }
    const far = int(r, -100, 100);
    out.push([name, { lo: [far, 0, 0], hi: [far + 10, 10, 10] }]);
  }
  out.push(["", { lo: [0, 0, 0], hi: [1, 1, 1] }]);
  return out;
}

/** Runs every text-based probe on one text. */
function probeText(text: string, label: string, r: Rng, scale: number): void {
  const u8 = Buffer.from(text, "latin1");
  same(10, `${label} statementsOf`, () => [...statementsOf(text)].map(([k, s]) => [k, s.type, s.args]), [u8]);
  same(11, `${label} stringsOf and refsOf`, () => [...statementsOf(text)].map(([k, s]) => [k, stringsOf(s.args), refsOf(s.args)]), [u8]);
  same(12, `${label} layersOfStep`, () => {
    const L = layersOfStep(text);
    return { shapes: L.shapes.map((s) => [s.product, s.shape, s.layer]), mm: L.mmPerUnit };
  }, [u8]);
  const keys = keysFor(text);
  same(13, `${label} boxOfShape and extremesOfShape`, () => {
    const L = layersOfStep(text);
    return keys.map((k) => {
      const b = boxOfShape(L, k);
      return [k, b ? { lo: [...b.lo], hi: [...b.hi] } : null, extremesOfShape(L, k).map((p) => [...p])];
    });
  }, [u8, keys]);
  const queries = queriesFor(text, r);
  same(14, `${label} layerOfMesh`, () => {
    const L = layersOfStep(text);
    return queries.map(([name, b]) => layerOfMesh(L, name, b));
  }, [u8, queries.map(([name, b]) => [Buffer.from(name, "latin1"), [...b.lo, ...b.hi]])]);
  same(16, `${label} valuesOf`, () => [...statementsOf(text)].map(([k, s]) => [k, valuesOf(s.args)]), [u8]);
  same(17, `${label} subsOf`, () => [...statementsOf(text)].map(([k, s]) => [k, subsOf(s.args).map((x) => [x.type, x.args])]), [u8]);
  same(18, `${label} faces, surfaces, bodies and lines`, () => {
    const ents = statementsOf(text);
    const ctx = tessContext(ents, scale);
    const rows = [...ents.keys()].map((k) => {
      const faces = faceTriangles(ctx, k);
      const surf = surfaceTriangles(ctx, k);
      const bodies = bodyFaces(ctx, k);
      const lines = linesOf(ctx, k);
      return [k, faces, surf, bodies ? bodies.map((f) => ({ id: f.id, triangles: f.triangles })) : null, lines];
    });
    return { rows, skipped: Object.entries(ctx.skipped) };
  }, [u8, scale]);
}

/** One seeded batch of made-up texts, each read by every probe. */
function madeUp(seed: number, count: number, kind: string): void {
  const r = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const text = kind === "structured" ? structured(r) : kind === "soup" ? PRODUCT_PREFIX + soup(r, int(r, 1, 40)) + PRODUCT_SUFFIX : mutate(r, structured(r));
    const scale = pick(r, [1, 25.4, 0.001, 1000, 0.1, 3.7]);
    probeText(text, `${kind} ${seed}/${i}`, r, scale);
  }
}

// ops 15 and 19: positions, boxes and placements
{
  const r = mulberry32(7);
  const specials = [NaN, -0, 0, Infinity, -Infinity, 1e308, -1e-300, 2.5];
  const num = () => (r() < 0.1 ? pick(r, specials) : (r() * 2000 - 1000));
  for (let i = 0; i < 400; i++) {
    const pos = Array.from({ length: int(r, 0, 30) }, num);
    same(15, `boxOfPositions ${i}`, () => boxOfPositions(pos), [pos]);
  }
  for (let i = 0; i < 400; i++) {
    const tris = Array.from({ length: 9 * int(r, 0, 6) }, num);
    const line = Array.from({ length: int(r, 0, 20) }, num);
    const rr = Array.from({ length: 9 }, num);
    const t = Array.from({ length: 3 }, num);
    const tsTris: number[][] = [];
    for (let k = 0; k < tris.length; k += 9) tsTris.push(tris.slice(k, k + 9));
    same(19, `placed ${i}`, () => ({ tris: placedTriangles(tsTris, { r: rr, t }), line: placedLine(line, { r: rr, t }) }), [tris, line, rr, t]);
  }
}

// argument lists nested deeper than the module reads in its stack: the module gives the file to the TypeScript (no answer)
for (const depth of [10, 500, 1999, 2001, 2600]) {
  const text = PRODUCT_PREFIX + `#1=FOO(${"(".repeat(depth)}1${")".repeat(depth)});\n#2=COORDINATES_LIST('',1,((1,2,3)));` + PRODUCT_SUFFIX;
  const u8 = Buffer.from(text, "latin1");
  same(16, `nested ${depth} valuesOf`, () => [...statementsOf(text)].map(([k, s]) => [k, valuesOf(s.args)]), [u8], depth > 2000);
  await settle();
}

// fan-out: sets naming sets several times, nested past the four levels linesOf follows; the visit cap stops each one alike
function fanOutText(r: Rng): string {
  const levels = int(r, 1, 6);
  const fan = int(r, 1, 12);
  const body = ["#1=COORDINATES_LIST('',3,((0.,0.,0.),(1.,0.,0.),(1.,1.,0.)));", "#2=TESSELLATED_CURVE_SET('',#1,((1,2,3)));"];
  for (let l = 0; l < levels; l++) {
    const kids = Array.from({ length: fan }, () => (l + 1 < levels ? `#${100 + l + 1}` : "#2")).join(",");
    body.push(`#${100 + l}=${pick(r, ["TESSELLATED_GEOMETRIC_SET", "GEOMETRIC_CURVE_SET", "GEOMETRIC_SET"])}('',(${kids}));`);
  }
  for (let root = 0; root < int(r, 1, 3); root++) body.push(`#${200 + root}=TESSELLATED_GEOMETRIC_SET('',(#100,#100,#100));`);
  return PRODUCT_PREFIX + body.join("\n") + PRODUCT_SUFFIX;
}
for (let i = 0; i < 80; i++) probeText(fanOutText(mulberry32(900 + i)), `fan-out ${i}`, mulberry32(i), 1);

// a few hundred sets, each naming the next twelve, four deep: every one stops at the cap, quickly (timed both ways)
{
  const body = ["#1=COORDINATES_LIST('',3,((0.,0.,0.),(1.,0.,0.),(1.,1.,0.)));", "#2=TESSELLATED_CURVE_SET('',#1,((1,2,3)));"];
  for (let k = 0; k < 300; k++) {
    const kids = Array.from({ length: 12 }, (_, j) => (k + j + 1 < 300 ? `#${1000 + k + j + 1}` : "#2")).join(",");
    body.push(`#${1000 + k}=TESSELLATED_GEOMETRIC_SET('',(${kids}));`);
  }
  const text = PRODUCT_PREFIX + body.join("\n") + PRODUCT_SUFFIX;
  probeText(text, "fan-out 300 sets", mulberry32(5), 1);
  const u8 = Buffer.from(text, "latin1");
  const ents = statementsOf(text);
  const ctx = tessContext(ents, 1);
  const t0 = performance.now();
  for (const k of ents.keys()) linesOf(ctx, k);
  const tTs = performance.now() - t0;
  const t1 = performance.now();
  wasm.strict(18, [u8, 1]);
  console.log(`time fan-out of 300 sets: TypeScript ${tTs.toFixed(0)} ms, module ${(performance.now() - t1).toFixed(0)} ms`);
}

// a text with many unclosed "/*" at statement boundaries (each once quadratic in statementsOf) and no "*/" at all
{
  const text = PRODUCT_PREFIX + Array.from({ length: 20000 }, (_, k) => `#${k + 1}=CARTESIAN_POINT('',(${k}.,0.,0.));\n/* open ${k};`).join("\n") + PRODUCT_SUFFIX;
  const u8 = Buffer.from(text, "latin1");
  const t0 = performance.now();
  const ts = statementsOf(text);
  const tTs = performance.now() - t0;
  same(10, "unclosed comments statementsOf", () => [...ts].map(([k, s]) => [k, s.type, s.args]), [u8]);
  console.log(`time 20,000 unclosed comments statementsOf: TypeScript ${tTs.toFixed(0)} ms`);
}

// the made-up texts
madeUp(1, 150, "structured");
madeUp(2, 150, "soup");
madeUp(3, 200, "mutated");
await settle();

// the public samples: every probe on each, the largest timed both ways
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
let largest = { path: "", size: 0 };
for (const path of sampleFiles) {
  const size = statSync(path).size;
  if (size > largest.size) largest = { path, size };
  const text = readFileSync(path).toString("latin1");
  const r = mulberry32(size);
  const L = layersOfStep(text);
  probeText(text, path.split("/").slice(-2).join("/"), r, L.mmPerUnit ?? 1);
  await settle();
}

// timing on the largest sample: the TypeScript and the module, op by op
if (largest.size > 0) {
  const text = readFileSync(largest.path).toString("latin1");
  const u8 = Buffer.from(text, "latin1");
  const time = (label: string, ts: () => unknown, op: number, input: unknown[]): void => {
    const t0 = performance.now();
    ts();
    const tTs = performance.now() - t0;
    const t1 = performance.now();
    wasm.strict(op, input);
    const tRs = performance.now() - t1;
    console.log(`time ${label}: TypeScript ${tTs.toFixed(0)} ms, module ${tRs.toFixed(0)} ms`);
  };
  const L = layersOfStep(text);
  time("statementsOf", () => statementsOf(text), 10, [u8]);
  time("layersOfStep", () => layersOfStep(text), 12, [u8]);
  time("valuesOf of every statement", () => [...statementsOf(text)].map(([k, s]) => [k, valuesOf(s.args)]), 16, [u8]);
  time("tessellated of every statement", () => {
    const ents = statementsOf(text);
    const ctx = tessContext(ents, L.mmPerUnit ?? 1);
    for (const k of ents.keys()) {
      faceTriangles(ctx, k);
      surfaceTriangles(ctx, k);
      bodyFaces(ctx, k);
      linesOf(ctx, k);
    }
  }, 18, [u8, L.mmPerUnit ?? 1]);
}

console.log(`${probes} probes (ops ${Object.entries(counts).map(([o, n]) => `${o}: ${n}`).join(", ")}), ${handedOver} given to the TypeScript (nested past the limit), ${sampleFiles.length} public samples`);
console.log(`${failures === 0 ? "ok  " : "FAIL"} stepLayersWasm: ${failures === 0 ? "every probe the TypeScript's, to the bit" : `${failures} differences, first: ${firstFail}`}`);
if (failures > 0) process.exitCode = 1;
