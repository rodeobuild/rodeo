// Checks the placements, assemblies and colours of step.wasm (the Rust in ../rust: assembly.rs and colours.rs, probe ops 30
// to 39) against stepAssembly.ts and stepColours.ts, to the bit. Run from web/:
//   npx tsx packages/step/src/stepAssemblyWasm.check.ts </dev/null
// Made-up STEP texts (colours by RGB and by name, styles chained and overriding, complex instances, names with quotes and
// Object.prototype's keys, fan-out past the visit cap, cut short, values changed) and every public sample in STEP_SAMPLES
// (default ~/Desktop/openvwx-scratch/version-samples/step, recursively), and made-up numbers for srgbEncode.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { compose, layerOfPlacedBox, placedHitOf, placedOnOf, placedSolidBoxes, placedSolidsOf, productNameOfDefinition } from "./stepAssembly.ts";
import { srgbEncode, styledColours } from "./stepColours.ts";
import { type Box, layersOfStep, statementsOf } from "./stepLayers.ts";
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

function report(ok: boolean, what: string): void {
  if (ok) return;
  failures++;
  if (!firstFail) firstFail = what;
  if (failures <= 20) console.log(`FAIL ${what}`);
}

/**
 * Compares op's result on input with the TypeScript's value, to the bit. A module that gives NO_WASM hands the input to the
 * TypeScript (a trap, or a value it cannot give to the bit): counted, not compared.
 */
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

function pick<T>(r: Rng, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)] as T;
}

function int(r: Rng, lo: number, hi: number): number {
  return lo + Math.floor(r() * (hi - lo + 1));
}

const PRODUCT_PREFIX = "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));\nENDSEC;\nDATA;\n";
const PRODUCT_SUFFIX = "\nENDSEC;\nEND-ISO-10303-21;\n";

// ops 30 and 31: colours
const CNUMS = ["0", "1", "0.5", "-0", "-.25", "1E400", "1.2.3", "1e", "+", "-", "7.", "0.0031308", "1.0", "2.5E-1", "0.04045"];
const CNAMES = ["red", "BLUE", "Black", "constructor", "__proto__", "toString", "hasOwnProperty", "mauve", "", "x''y", "it''s", "Green ", "RED"];
const STRS = ["''", "'a'", "'it''s'", "'x;y'", "'#5'", "'(red)'", "'Part ''A'''", "'ENDSEC;'", "'/* not */'", "'red'", "'unclosed"];
const str = (r: Rng): string => pick(r, STRS);
const ref = (r: Rng, n: number): string => `#${int(r, 1, n + 2)}`;
const refs = (r: Rng, n: number): string => `(${Array.from({ length: int(r, 0, 4) }, () => ref(r, n)).join(",")})`;
const rgb = (r: Rng): string => `${str(r)},${pick(r, CNUMS)},${pick(r, CNUMS)},${pick(r, CNUMS)}`;

/** Made-up STEP text of styled items, colours and their styles, with the odd junk statement. */
function colourText(r: Rng, n: number): string {
  const lines: string[] = [];
  for (let k = 1; k <= n; k++) {
    const x = r();
    let body: string;
    if (x < 0.1) body = `COLOUR_RGB(${rgb(r)})`;
    else if (x < 0.16) body = `DRAUGHTING_PRE_DEFINED_COLOUR('${pick(r, CNAMES)}')`;
    else if (x < 0.3) body = `${pick(r, ["FILL_AREA_STYLE_COLOUR", "FILL_AREA_STYLE", "SURFACE_STYLE_FILL_AREA", "SURFACE_SIDE_STYLE", "SURFACE_STYLE_USAGE", "PRESENTATION_STYLE_ASSIGNMENT", "CURVE_STYLE", "FOO"])}(${str(r)},${refs(r, n)},${ref(r, n)})`;
    else if (x < 0.4) body = `STYLED_ITEM(${str(r)},${refs(r, n)},${ref(r, n)})`;
    else if (x < 0.45) body = `OVER_RIDING_STYLED_ITEM(${str(r)},${refs(r, n)},${ref(r, n)},${ref(r, n)})`;
    else if (x < 0.5) body = `(${pick(r, ["GEOMETRIC_REPRESENTATION_ITEM()", "LENGTH_UNIT()"])} STYLED_ITEM(${str(r)},${refs(r, n)},${ref(r, n)}) COLOUR_RGB(${rgb(r)}))`;
    else if (x < 0.56) body = `${pick(r, ["MANIFOLD_SOLID_BREP", "ADVANCED_FACE", "CURVE", "PRODUCT"])}(${str(r)},${refs(r, n)},${ref(r, n)})`;
    else if (x < 0.58) body = `JUNK(${str(r)}`;
    else body = `${pick(r, ["CARTESIAN_POINT", "AXIS2_PLACEMENT_3D", "PRESENTATION_LAYER_ASSIGNMENT", "SHAPE_REPRESENTATION"])}(${str(r)},${refs(r, n)},${ref(r, n)})`;
    lines.push(`#${k}=${body};`);
  }
  return lines.join("\n");
}

/** Colour texts, each read by ops 30, with its cut-short and value-changed variants. */
function colourCases(seed: number, count: number): void {
  const r = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const text = PRODUCT_PREFIX + colourText(r, int(r, 1, 50)) + PRODUCT_SUFFIX;
    probeColours(text, `colours ${seed}/${i}`);
    probeColours(text.slice(0, int(r, 0, text.length)), `colours ${seed}/${i} cut short`);
    probeColours(text.replace(/#(\d+)/g, (m, d: string) => (r() < 0.2 ? `#${Number(d) + int(r, 0, 3)}` : m)), `colours ${seed}/${i} values changed`);
  }
}

function probeColours(text: string, label: string): void {
  same(30, `${label} styledColours`, () => styledColours(text), [Buffer.from(text, "latin1")]);
}

// fan-out: a colour found through shared references nested eight deep, which the visit cap stops alike
function fanOutText(r: Rng): string {
  const body = ["#1=COLOUR_RGB('',0.2,0.4,0.6);"];
  const levels = int(r, 1, 10);
  const fan = int(r, 1, 12);
  for (let l = 0; l < levels; l++) {
    const kids = Array.from({ length: fan }, () => (l + 1 < levels ? `#${100 + l + 1}` : "#1")).join(",");
    body.push(`#${100 + l}=FILL_AREA_STYLE('',(${kids}));`);
  }
  body.push("#300=MANIFOLD_SOLID_BREP('p',#50);", `#301=STYLED_ITEM('',(#100),#300);`, "#302=STYLED_ITEM('',(#101,#100),#300);");
  return PRODUCT_PREFIX + body.join("\n") + PRODUCT_SUFFIX;
}
for (let i = 0; i < 60; i++) probeColours(fanOutText(mulberry32(700 + i)), `colour fan-out ${i}`);

// 300 chained styles, each naming the next twelve, four deep: every search stops at its cap, quickly (timed both ways)
{
  const body = ["#1=COLOUR_RGB('',0.2,0.4,0.6);"];
  for (let k = 0; k < 300; k++) {
    const kids = Array.from({ length: 12 }, (_, j) => (k + j + 1 < 300 ? `#${1000 + k + j + 1}` : "#1")).join(",");
    body.push(`#${1000 + k}=FILL_AREA_STYLE('',(${kids}));`);
  }
  for (let k = 0; k < 300; k++) body.push(`#${2000 + k}=STYLED_ITEM('',(#${1000 + k}),#1);`);
  const text = PRODUCT_PREFIX + body.join("\n") + PRODUCT_SUFFIX;
  probeColours(text, "colour fan-out 300 styles");
  const t0 = performance.now();
  styledColours(text);
  const tTs = performance.now() - t0;
  const t1 = performance.now();
  wasm.strict(30, [Buffer.from(text, "latin1")]);
  console.log(`time 300 chained styles: TypeScript ${tTs.toFixed(0)} ms, module ${(performance.now() - t1).toFixed(0)} ms`);
}

// srgbEncode on made-up numbers
{
  const r = mulberry32(31);
  const specials = [NaN, -0, 0, 1, Infinity, -Infinity, 0.0031308, 0.0031309, 0.5, 1e308, -1e-300, 2.5, 0.04045, 0.00313];
  for (let i = 0; i < 400; i++) {
    const nums = Array.from({ length: int(r, 0, 12) }, () => (r() < 0.3 ? pick(r, specials) : r() * 3 - 1));
    same(31, `srgbEncode ${i}`, () => nums.map((x) => srgbEncode(x)), [nums]);
  }
}

// assemblies: made-up products, usages, placements and layers, each read by ops 32 to 37 (and their queries)
const coverage = { solids: 0, tessellated: 0, on: 0, hit: 0, layer: 0 };
const VECTORS = ["(0.,0.,0.)", "(1.,0.,0.)", "(0.,1.,0.)", "(0.,0.,1.)", "(0.5,0.5,0.)", "(1.,1.,1.)", "(-1.,0.,0.)", "(1E400,0.,0.)", "(2.,-3.,0.25)", "(1.E-3,0.,1.)"];
const PNAMES = ["Part", "Assy ''A''", "", "constructor", "P 1", "__proto__", "Hole"];
function assemblyText(r: Rng): string {
  const n = int(r, 1, 7);
  const unit = pick(r, ["(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))", "(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT($,.METRE.))", "(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.KILO.,.METRE.))", "(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MICRO.,.METRE.))", "(LENGTH_UNIT() NAMED_UNIT(*))"]);
  const lines = [`#990=GLOBAL_UNIT_ASSIGNED_CONTEXT((#991));`, `#991=${unit};`];
  for (let p = 1; p <= n; p++) {
    const reps: string[] = [];
    const brepCount = int(r, 0, 2);
    for (let b = 0; b < brepCount; b++) {
      const vs = Array.from({ length: int(r, 1, 3) }, (_, v) => 1000 + 100 * p + 10 * b + v);
      for (const v of vs) lines.push(`#${v}=VERTEX_POINT('',#${v + 500});`, `#${v + 500}=CARTESIAN_POINT('',${pick(r, VECTORS)});`);
      lines.push(`#${600 + 10 * p + b}=${pick(r, ["MANIFOLD_SOLID_BREP", "FACETED_BREP", "BREP_WITH_VOIDS"])}('b${b}',${vs.map((v) => `#${v}`).join(",")},#1);`);
      reps.push(`#${600 + 10 * p + b}`);
    }
    if (r() < 0.5) {
      // a tessellated body: its coordinates, a triangle, and the solid
      const cc = 5000 + 10 * p;
      lines.push(`#${cc}=COORDINATES_LIST('',3,((0.,0.,0.),${pick(r, VECTORS)},${pick(r, VECTORS)}))`, `#${cc + 1}=TRIANGULATED_FACE('',#${cc},3,$,$,(1,2,3),((1,2,3)))`, `#${cc + 2}=TESSELLATED_SOLID('',(#${cc + 1}),$)`);
      reps.push(`#${cc + 2}`);
    }
    if (r() < 0.5) {
      lines.push(`#${2200 + p}=REPRESENTATION_MAP(#${800 + p},#${500 + int(r, 1, n)});`, `#${2300 + p}=MAPPED_ITEM('',#${2200 + p},#${800 + int(r, 1, n)});`);
      reps.push(`#${2300 + p}`);
    }
    lines.push(
      `#${100 + p}=PRODUCT_DEFINITION('design','',#${200 + p},#1);`,
      `#${200 + p}=PRODUCT_DEFINITION_FORMATION('','',#${300 + p});`,
      `#${300 + p}=PRODUCT('P${p}','${pick(r, PNAMES)}','',(#1));`,
      `#${400 + p}=PRODUCT_DEFINITION_SHAPE('','',#${100 + p});`,
      `#${850 + p}=CARTESIAN_POINT('',${pick(r, VECTORS)});`,
      `#${860 + p}=DIRECTION('',${pick(r, VECTORS)});`,
      `#${870 + p}=DIRECTION('',${pick(r, VECTORS)});`,
      `#${800 + p}=AXIS2_PLACEMENT_3D('',#${850 + p},#${860 + p},#${870 + p});`,
      `#${500 + p}=SHAPE_REPRESENTATION('',(${[...reps, `#${800 + p}`].join(",")}),#990);`,
      `#${p + 2400}=SHAPE_DEFINITION_REPRESENTATION(#${400 + p},#${500 + p});`,
    );
    if (brepCount > 0) lines.push(`#${2500 + p}=PRESENTATION_LAYER_ASSIGNMENT('${pick(r, ["L1", "Hidden", "it''s", ""])}','',(#${600 + 10 * p}));`);
  }
  // usages: parent to child, sometimes repeated, a cycle or a self-loop; each placed by an ITEM_DEFINED_TRANSFORMATION
  const usages = int(r, 0, 3 * n);
  for (let k = 0; k < usages; k++) {
    const parent = int(r, 1, n);
    const child = r() < 0.05 ? parent : int(r, 1, n);
    lines.push(
      `#${3000 + k}=NEXT_ASSEMBLY_USAGE_OCCURRENCE('${k}','','',#${100 + parent},#${100 + child},$);`,
      `#${3100 + k}=PRODUCT_DEFINITION_SHAPE('','',#${3000 + k});`,
      `#${3200 + k}=CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${3300 + k},#${3100 + k});`,
      `#${3300 + k}=REPRESENTATION_RELATIONSHIP('','',#${500 + child},#${500 + parent},#${3400 + k});`,
      `#${3400 + k}=ITEM_DEFINED_TRANSFORMATION('','',#${800 + child},#${pick(r, [800 + parent, 800 + int(r, 1, n), 9999])});`,
    );
    if (r() < 0.2) lines.push(`#${3500 + k}=SHAPE_REPRESENTATION_RELATIONSHIP('','',#${500 + child},#${500 + int(r, 1, n)});`);
  }
  // a fan of junk too: a missing reference, a stray statement, a string with a ';' in it
  lines.push(`#4000=JUNK('a;b',#${int(r, 1, 9999)});`, `#4001=(${pick(r, ["GEOMETRIC_REPRESENTATION_ITEM()", "LENGTH_UNIT()"])} PRESENTATION_LAYER_ASSIGNMENT('x',(#${600}))); `);
  return PRODUCT_PREFIX + lines.join("\n") + PRODUCT_SUFFIX;
}

/** Six numbers (lo, then hi) as a box. */
const boxOf = (q: number[]): Box => ({ lo: [q[0], q[1], q[2]] as [number, number, number], hi: [q[3], q[4], q[5]] as [number, number, number] });

/** The probes of one text: the file's placed solids, and queries built from them (boxes near each solid, points on its vertices). */
function assemblyProbes(text: string, label: string, r: Rng): void {
  const u8 = Buffer.from(text, "latin1");
  same(32, `${label} placedSolidBoxes`, () => placedSolidBoxes(text), [u8]);
  same(33, `${label} productNameOfDefinition`, () => {
    const ents = statementsOf(text);
    return [...ents].filter(([, e]) => e.type === "PRODUCT_DEFINITION").map(([id]) => [id, productNameOfDefinition(ents, id)]);
  }, [u8]);
  same(34, `${label} placedSolidsOf`, () => {
    const P = placedSolidsOf(layersOfStep(text));
    return P ? { solids: P.solids, copies: P.copies, skipped: { ...P.skipped } } : null;
  }, [u8]);
  const solids = placedSolidsOf(layersOfStep(text))?.solids ?? null;
  coverage.solids += solids?.length ?? 0;
  coverage.tessellated += solids?.filter((s) => s.kind === "tessellated").length ?? 0;
  const boxes: number[][] = [];
  const points: number[][] = [];
  for (const s of solids?.slice(0, 6) ?? []) {
    const c = [0, 1, 2].map((k) => ((s.box.lo[k] as number) + (s.box.hi[k] as number)) / 2);
    const d = 0.01 * (1 + int(r, 0, 3));
    boxes.push([...c.map((v) => v - d), ...c.map((v) => v + d)]);
    if (s.kind === "brep" && s.extremes) points.push(s.extremes.flat().concat(r() < 0.5 ? [0, 0] : []));
  }
  for (let i = 0; i < 6; i++) boxes.push(Array.from({ length: 6 }, () => pick(r, [0, 1, -1, 100, 0.5, NaN]) + r() * 2 - 1));
  for (let i = 0; i < 4; i++) points.push(Array.from({ length: int(r, 0, 9) }, () => r() * 10 - 5));
  // the TypeScript's solids, queried the same way (null when the unit is not metric)
  const P = (): typeof solids => placedSolidsOf(layersOfStep(text))?.solids ?? null;
  same(35, `${label} layerOfPlacedBox`, () => {
    const S = P();
    return S && boxes.map((q) => layerOfPlacedBox(S, boxOf(q)));
  }, [u8, boxes]);
  same(36, `${label} placedOnOf`, () => {
    const S = P();
    return S && points.map((pos) => placedOnOf(S, pos));
  }, [u8, points]);
  same(37, `${label} placedHitOf`, () => {
    const S = P();
    return S && boxes.map((q) => placedHitOf(S, boxOf(q)));
  }, [u8, boxes]);
  // how often the picks find something (so the probes are not all misses)
  if (solids) {
    coverage.on += points.filter((pos) => placedOnOf(solids, pos) !== undefined).length;
    for (const q of boxes) {
      const bx = boxOf(q);
      if (placedHitOf(solids, bx) !== undefined) coverage.hit++;
      if (layerOfPlacedBox(solids, bx) !== undefined) coverage.layer++;
    }
  }
}

for (let i = 0; i < 120; i++) assemblyProbes(assemblyText(mulberry32(500 + i)), `assembly ${i}`, mulberry32(900 + i));

// a usage fan-out: each product names the next one twelve times, six deep, with no solids: every walk counts, past the cap
{
  const lines = ["#990=GLOBAL_UNIT_ASSIGNED_CONTEXT((#991));", "#991=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));"];
  for (let p = 1; p <= 7; p++) {
    lines.push(`#${100 + p}=PRODUCT_DEFINITION('d','',#${200 + p},#1);`, `#${200 + p}=PRODUCT_DEFINITION_FORMATION('','',#${300 + p});`, `#${300 + p}=PRODUCT('P${p}','P${p}','',(#1));`);
    if (p < 7) for (let k = 0; k < 12; k++) lines.push(`#${3000 + 100 * p + k}=NEXT_ASSEMBLY_USAGE_OCCURRENCE('${k}','','',#${100 + p},#${101 + p},$);`);
  }
  const text = PRODUCT_PREFIX + lines.join("\n") + PRODUCT_SUFFIX;
  probeSection(text);
  const t0 = performance.now();
  const P = placedSolidsOf(layersOfStep(text));
  const tTs = performance.now() - t0;
  console.log(`time usage fan-out (12 wide, 6 deep): TypeScript ${tTs.toFixed(0)} ms, skipped ${JSON.stringify(P?.skipped)}`);
  const t1 = performance.now();
  wasm.strict(34, [Buffer.from(text, "latin1")]);
  console.log(`time usage fan-out: module ${(performance.now() - t1).toFixed(0)} ms`);
}
function probeSection(text: string): void {
  same(34, "usage fan-out placedSolidsOf", () => {
    const P = placedSolidsOf(layersOfStep(text));
    return P ? { solids: P.solids, copies: P.copies, skipped: { ...P.skipped } } : null;
  }, [Buffer.from(text, "latin1")]);
}

// compose on made-up placements: nine rotation numbers and three translation, twice
{
  const r = mulberry32(41);
  const specials = [NaN, -0, 0, 1, Infinity, -Infinity, 1e308, -1e-300, 2.5];
  const cases = Array.from({ length: 300 }, () => Array.from({ length: 24 }, () => (r() < 0.15 ? pick(r, specials) : r() * 4 - 2)));
  same(38, "compose", () => cases.map((q) => compose({ r: q.slice(0, 9), t: q.slice(9, 12) }, { r: q.slice(12, 21), t: q.slice(21, 24) })), [cases]);
}

// the made-up colour texts and the public samples
colourCases(1, 150);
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
  probeColours(text, label);
  probeColours(text.slice(0, Math.floor(text.length / 2)), `${label} cut short`);
  assemblyProbes(text, label, mulberry32(text.length));
  assemblyProbes(text.slice(0, Math.floor(text.length / 2)), `${label} cut short`, mulberry32(text.length + 1));
  await settle();
}

// timing on the largest sample: the placed solids and the colours, the TypeScript and the module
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
  time(`placedSolidsOf of ${largest.split("/").slice(-2).join("/")}`, () => placedSolidsOf(layersOfStep(text)), 34, [u8]);
  time("styledColours", () => styledColours(text), 30, [u8]);
}

console.log(`assemblies: ${coverage.solids} solids placed (${coverage.tessellated} tessellated), ${coverage.on} points found their solid, ${coverage.hit} boxes picked a solid, ${coverage.layer} boxes matched a layer`);
console.log(`${probes} probes (ops ${Object.entries(counts).map(([o, n]) => `${o}: ${n}`).join(", ")}), ${handedOver} given to the TypeScript, ${sampleFiles.length} public samples`);
console.log(`${failures === 0 ? "ok  " : "FAIL"} stepAssemblyWasm: ${failures === 0 ? "every probe the TypeScript's, to the bit" : `${failures} differences, first: ${firstFail}`}`);
if (failures > 0) process.exitCode = 1;
