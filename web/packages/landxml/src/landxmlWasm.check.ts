// Checks landxml.wasm (the Rust in ../rust) against read.ts: the same MeshFile, or the same error, to the bit. Run from web/:
//   npx tsx packages/landxml/src/landxmlWasm.check.ts </dev/null
// On the files landxml.check.ts writes (in code), on LANDXML_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/landxml,
// recursively), on made-up LandXML files covering the elements, attributes and units the reader handles (LANDXML_WASM_ROUNDS
// rounds of 1,500, default 1; each also cut short and with bytes changed), on the cases the TypeScript fixes changed, and on
// one big TIN with an alignment and profile, timed TS vs wasm. `npx tsx scripts/rust.ts check` makes sure landxml.wasm was built
// from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { differ } from "@rodeo.build/format";
import { parseLandXml as parseLandXmlTs } from "./read.ts";
import { parseLandXml } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../landxml.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `landxml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's MeshFile or message, and landxml.wasm's: a trap fails, rather than falling back */
function both(text: string): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parseLandXmlTs(text)), rust: run(() => wasm.strict(0, [text])) };
}

let compared = 0;
let withModel = 0;
let differing = 0;
let firstDiff = "";
function compare(text: string, label: string): void {
  const { ts, rust } = both(text);
  compared++;
  if ((ts as { model?: unknown }).model !== undefined) withModel++;
  const d = differ(rust, ts);
  if (d) {
    differing++;
    if (!firstDiff) firstDiff = `${label}: ${d}\n     in ${JSON.stringify(text.slice(0, 300))}`;
  }
}

// ---- the check's own files: the ones landxml.check.ts writes -------------------------------------------------------

const NS = (v: string): string => `<LandXML xmlns="http://www.landxml.org/schema/LandXML-${v}" version="${v}">`;
const METRE = `<Metric linearUnit="meter" areaUnit="squareMeter"/>`;
const FOOT = `<Imperial linearUnit="USSurveyFoot" areaUnit="acre"/>`;
const tinFile = (units: string, version = "1.2"): string => `<?xml version="1.0"?>
${NS(version)}
<Units>${units}</Units>
<CoordinateSystem name="Test grid" epsgCode="27700"/>
<Surfaces><Surface name="Existing ground"><Definition surfType="TIN">
  <Pnts>
    <P id="1">1000 2000 10</P>
    <P id="2">1000 2010 11</P>
    <P id="3">1010 2010 12</P>
    <P id="4">1010 2000 13</P>
  </Pnts>
  <Faces><F>1 2 3</F><F>1 3 4</F><F i="true">1 2 4</F></Faces>
  <Breaklines><Breakline brkType="standard"><PntList3D>1000 2000 10 1000 2010 11 1010 2010 12</PntList3D></Breakline></Breaklines>
</Definition></Surface></Surfaces>
<CgPoints><CgPoint name="7" code="BM">1005 2005 10.5</CgPoint></CgPoints>
</LandXML>`;

const fixed: [string, string][] = [
  ["tin metres", tinFile(METRE)],
  ["tin feet", tinFile(FOOT)],
  ["tin 1.0", tinFile(METRE, "1.0")],
  ["v2.0 prefixed", `<?xml version="1.0"?>
<landxml:LandXML xmlns:landxml="http://www.landxml.org/schema/LandXML-2.0" version="2.0">
<landxml:Units><landxml:Imperial linearUnit="foot"/></landxml:Units>
<landxml:Surfaces><landxml:Surface name="Design"><landxml:Definition surfType="TIN">
<landxml:Pnts><landxml:P id="a">100 200 5</landxml:P><landxml:P id="b">100 210 6</landxml:P><landxml:P id="c">110 210 7</landxml:P></landxml:Pnts>
<landxml:Faces><landxml:F>a b c</landxml:F></landxml:Faces>
</landxml:Definition></landxml:Surface></landxml:Surfaces></landxml:LandXML>`],
  ["alignment chain", `<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Alignments><Alignment name="Road A">
  <CoordGeom>
    <Line><Start>1000 2000</Start><End>1000 2100</End></Line>
    <Curve rot="ccw" radius="100"><Center>1100 2100</Center><End>1100 2200</End></Curve>
  </CoordGeom>
</Alignment></Alignments>
</LandXML>`],
  ["curve cw", `<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Alignments><Alignment name="B"><CoordGeom>
  <Curve rot="cw" radius="100"><Start>1000 2100</Start><Center>1100 2100</Center><End>1100 2200</End></Curve>
</CoordGeom></Alignment></Alignments></LandXML>`],
  ["spiral chords", `<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Alignments><Alignment name="S"><CoordGeom>
  <Spiral rot="cw" spiType="clothoid" length="50"><Start>1000 2000</Start><PI>1050 2050</PI><End>1100 2100</End></Spiral>
</CoordGeom></Alignment></Alignments></LandXML>`],
  ["parcel and plan feature", `<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<CgPoints><CgPoint name="7">1005 2005 10.5</CgPoint></CgPoints>
<Parcels><Parcel name="Lot 1"><CoordGeom>
  <Line><Start>1000 2000</Start><End>1000 2010</End></Line>
  <Line><Start>1000 2010</Start><End>1010 2010</End></Line>
  <Line><Start>1010 2010</Start><End>1010 2000</End></Line>
  <Line><Start>1010 2000</Start><End>1000 2000</End></Line>
</CoordGeom></Parcel></Parcels>
<PlanFeatures><PlanFeature name="Kerb" code="KERB"><CoordGeom>
  <Line><Start pntRef="7"/><End>1005 2050</End></Line>
</CoordGeom></PlanFeature></PlanFeatures>
</LandXML>`],
  ["large coordinates", `<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Surfaces><Surface name="Big"><Definition surfType="TIN">
<Pnts><P id="1">5812345.2 512345.6 100</P><P id="2">5812355.2 512345.6 101</P><P id="3">5812345.2 512355.6 102</P></Pnts>
<Faces><F>1 2 3</F></Faces></Definition></Surface></Surfaces></LandXML>`],
  ["grid quad", `<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Surfaces><Surface name="G"><Definition surfType="grid">
  <Pnts><P id="1">0 0 1</P><P id="2">0 1000 2</P><P id="3">1000 1000 3</P><P id="4">1000 0 4</P></Pnts>
  <Faces><F>1 2 3 4</F></Faces></Definition></Surface></Surfaces></LandXML>`],
  ["tangent curve", `<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Alignments><Alignment name="T"><CoordGeom>
  <Curve rot="ccw" radius="100" dirStart="90" dirEnd="0" length="157.0796327"><PI>0 1000</PI></Curve>
  <Line dir="0" length="50"/>
</CoordGeom></Alignment></Alignments></LandXML>`],
  ["clothoid", `<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Alignments><Alignment name="C"><CoordGeom>
  <Spiral length="68.580216305" radiusEnd="179.000000001866" radiusStart="603.699999870538" rot="cw" spiType="clothoid">
    <Start>826464.131796623231 836457.635041371337</Start>
    <PI>826475.570933029987 836496.657586856512</PI>
    <End>826476.609943862073 836524.887874059845</End>
  </Spiral></CoordGeom></Alignment></Alignments></LandXML>`],
  ["profile", `<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Alignments><Alignment name="P" staStart="100"><CoordGeom>
  <Line><Start>0 0</Start><End>0 1000</End></Line></CoordGeom>
  <Profile name="PR"><ProfAlign name="PA"><PVI>100 10</PVI><ParaCurve length="200">600 20</ParaCurve><PVI>1100 10</PVI></ProfAlign></Profile>
</Alignment></Alignments></LandXML>`],
  ["pipes and surveys", `<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><PipeNetworks><PipeNetwork name="S"><Structs>
  <Struct name="MH1" elevSump="100"><Center>200 100</Center><Invert refPipe="P1" elev="100" flowDir="out"/></Struct>
  <Struct name="MH2" elevSump="98.5"><Center>200 200</Center><Invert refPipe="P1" elev="99" flowDir="in"/></Struct>
</Structs><Pipes><Pipe name="P1" refStart="MH1" refEnd="MH2" length="100"><CircPipe diameter="300"/></Pipe></Pipes></PipeNetwork></PipeNetworks>
<Project name="Yard"/><Surveys><Survey><SurveyHeader name="Autumn"/></Survey></Surveys><Monuments><Monument name="M1"/></Monuments></LandXML>`],
  ["refused: not LandXML", `<?xml version="1.0"?><gml:FeatureCollection xmlns:gml="x"/>`],
  ["refused: version", NS("99.0").replace('version="99.0"', "") + "</LandXML>"],
  ["refused: not XML", "plain text"],
  ["empty", ""],
  // the cases the TypeScript fixes change: a unit label that is an Object prototype key, and huge geometry that ran out of memory
  ["unit constructor", `<?xml version="1.0"?>${NS("1.2")}<Units><Imperial linearUnit="constructor"/></Units></LandXML>`],
  ["unit __proto__", `<?xml version="1.0"?>${NS("1.2")}<Units><Metric linearUnit="__proto__"/></Units></LandXML>`],
  ["huge spiral", `<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Alignments><Alignment name="A"><CoordGeom><Spiral length="1e9" radiusStart="100" radiusEnd="INF" rot="cw"><Start>0 0</Start><PI>10 10</PI><End>5 5</End></Spiral></CoordGeom></Alignment></Alignments></LandXML>`],
  ["huge arc", `<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Alignments><Alignment name="A"><CoordGeom><Curve radius="1e12" length="1e12" rot="cw"><Start>0 0</Start><Center>0 -1e12</Center><End>1 1</End></Curve></CoordGeom></Alignment></Alignments></LandXML>`],
];
for (const [label, text] of fixed) compare(text, label);
console.log(`ok  ${fixed.length} files written in code (landxml.check.ts's and the TypeScript fixes' cases) compared`);

// ---- the public samples ---------------------------------------------------------------------------------------------

const samples = process.env.LANDXML_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/landxml`;
let sampleCount = 0;
if (existsSync(samples)) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).sort().flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : /\.xml$/i.test(name) ? [p] : [];
    });
  for (const file of walk(samples)) {
    const text = readFileSync(file, "utf8");
    compare(text, relative(samples, file));
    sampleCount++;
  }
}
console.log(`ok  ${sampleCount} public samples compared (${samples})`);

// ---- made-up files ---------------------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failure can be reproduced */
let seed = 0x4c616e64;
const rng = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
const chance = (p: number): boolean => rng() < p;
const int = (a: number, b: number): number => a + Math.floor(rng() * (b - a + 1));

/** a number as a file might write it: mostly plain decimals, sometimes the words and forms a file may hold */
const real = (): string =>
  chance(0.88)
    ? (rng() * 2000 - 500).toFixed(pick([0, 1, 2, 3]))
    : pick(["INF", "-INF", "+infinity", "NaN", "abc", "", "0x1F", "1e3", "-0", "1e400", "  12  ", "7.", ".5"]);
const pt = (): string => (chance(0.9) ? `${real()} ${real()}${chance(0.7) ? ` ${real()}` : ""}` : `${real()}`);
const ids = ["1", "2", "3", "4", "a", "b", "", "1", "x y"];
const attrOf = (name: string, values: readonly string[]): string => (chance(0.6) ? ` ${name}="${pick(values)}"` : "");

function pointsXml(): string {
  let s = "";
  for (let n = int(0, 6), i = 0; i < n; i++) s += `<P id="${pick(ids)}">${pt()}</P>`;
  return s;
}

function facesXml(): string {
  let s = "";
  for (let n = int(0, 4), i = 0; i < n; i++) {
    const count = pick([0, 1, 2, 3, 3, 3, 4, 4, 5]);
    const list = Array.from({ length: count }, () => pick([...ids, "zz"])).join(" ");
    s += `<F${attrOf("i", ["true", "1", "false", "0"])}>${list}</F>`;
  }
  return s;
}

function numbersXml(max: number): string {
  return Array.from({ length: int(0, max) }, () => real()).join(" ");
}

function surfaceXml(index: number): string {
  const name = chance(0.9) ? ` name="S${index}"` : "";
  if (chance(0.05)) return `<Surface${name}/>`;
  const def = chance(0.08) ? "<Definition/>" : `<Definition${attrOf("surfType", ["TIN", "tin", "GRID", "grid", "Solid", ""])}>
    <Pnts>${pointsXml()}</Pnts><Faces>${facesXml()}</Faces></Definition>`;
  const breakline = chance(0.5) ? `<Breakline>${chance(0.5) ? `<PntList3D>${numbersXml(12)}</PntList3D>` : `<PntList2D>${numbersXml(8)}</PntList2D>`}</Breakline>` : "";
  const boundary = chance(0.3) ? `<Boundary><PntList2D>1 2 3 4 1 2</PntList2D></Boundary>` : "";
  return `<Surface${name}>${def}${breakline}${boundary}</Surface>`;
}

function pieceXml(): string {
  const kind = pick(["Line", "Line", "Curve", "Curve", "Spiral"]);
  const startEl = chance(0.85) ? (chance(0.9) ? `<Start>${pt()}</Start>` : `<Start pntRef="${pick(ids)}"/>`) : "";
  const endEl = chance(0.85) ? `<End>${pt()}</End>` : "";
  if (kind === "Line") {
    return `<Line${attrOf("dir", ["0", "90", "-45", "360", "x"])}${attrOf("length", ["50", "10.5", "0"])}>${startEl}${chance(0.5) ? endEl : ""}</Line>`;
  }
  if (kind === "Curve") {
    const radius = pick(["100", "100", "25.5", "0", "-3", "INF", "x", "1e-3"]);
    const children = [chance(0.5) ? `<Center>${pt()}</Center>` : "", chance(0.6) ? startEl : "", chance(0.6) ? endEl : "", chance(0.5) ? `<PI>${pt()}</PI>` : ""];
    return `<Curve${attrOf("rot", ["cw", "ccw"])} radius="${radius}"${attrOf("dirStart", ["90", "0", "270", "45"])}${attrOf("dirEnd", ["0", "180", "300"])}${attrOf("length", ["157.08", "50", "0"])}>${children.join("")}</Curve>`;
  }
  return `<Spiral${attrOf("rot", ["cw", "ccw"])}${attrOf("length", ["50", "68.58", "0", "1e9"])}${attrOf("radiusStart", ["100", "603.7", "INF", "0"])}${attrOf("radiusEnd", ["179", "INF", "50"])}>${startEl}${chance(0.7) ? `<PI>${pt()}</PI>` : ""}${endEl}</Spiral>`;
}

function profileXml(): string {
  let s = "";
  for (let n = int(0, 5), i = 0; i < n; i++) {
    const kind = pick(["PVI", "PVI", "ParaCurve", "CircCurve"]);
    const sta = chance(0.9) ? `${int(-100, 2000)}` : real();
    s += kind === "PVI" ? `<PVI>${sta} ${real()}</PVI>` : `<${kind}${attrOf("length", ["200", "0", "50", "-5"])}>${sta} ${real()}</${kind}>`;
  }
  const profSurf = chance(0.4) ? `<ProfSurf><PntList2D>${numbersXml(14)}</PntList2D></ProfSurf>` : "";
  return `<Profile name="PR"><ProfAlign>${s}</ProfAlign>${profSurf}</Profile>`;
}

function alignmentsXml(): string {
  let s = "<Alignments>";
  for (let n = int(0, 2), i = 0; i < n; i++) {
    const pieces = Array.from({ length: int(0, 4) }, () => pieceXml()).join("\n");
    const profile = chance(0.4) ? profileXml() : "";
    s += `<Alignment${chance(0.9) ? ` name="A${i}"` : ""}${attrOf("staStart", ["0", "100", "-50", "x"])}><CoordGeom>${pieces}</CoordGeom>${profile}</Alignment>`;
  }
  return `${s}</Alignments>`;
}

function landxmlText(): string {
  const v = pick(["1.0", "1.1", "1.2", "2.0", "99.0"]);
  const head = chance(0.85) ? `<?xml version="1.0"?>\n` : "";
  const ns = pick([`xmlns="http://www.landxml.org/schema/LandXML-${v}" version="${v}"`, `version="${v}"`, `xmlns="http://www.landxml.org/schema/LandXML-${v}"`, ""]);
  const units = chance(0.9)
    ? `<Units>${pick([
        `<Metric linearUnit="meter"/>`,
        `<Metric linearUnit="millimeter"/>`,
        `<Metric linearUnit="centimeter"/>`,
        `<Metric linearUnit="kilometer"/>`,
        `<Metric/>`,
        `<Imperial linearUnit="foot"/>`,
        `<Imperial linearUnit="international foot"/>`,
        `<Imperial linearUnit="USSurveyFoot"/>`,
        `<Imperial linearUnit="inch"/>`,
        `<Imperial linearUnit="constructor"/>`,
        `<Metric linearUnit="furlong"/>`,
        `<Imperial linearUnit="__proto__"/>`,
      ])}</Units>`
    : "";
  const cs = chance(0.5) ? `<CoordinateSystem${attrOf("name", ["Grid", "", "Local"])}${attrOf("epsgCode", ["27700", "", "2193"])}/>` : "";
  const surfaces = chance(0.6) ? `<Surfaces>${Array.from({ length: int(0, 3) }, (_, i) => surfaceXml(i)).join("")}</Surfaces>` : "";
  const cg = chance(0.4) ? `<CgPoints>${Array.from({ length: int(0, 3) }, () => `<CgPoint${attrOf("name", ["7", "8", "a", "__proto__"])}${attrOf("oID", ["1", "2", "7"])}${attrOf("code", ["BM", "TP", ""])}>${pt()}</CgPoint>`).join("")}</CgPoints>` : "";
  const align = chance(0.7) ? alignmentsXml() : "";
  const parcels = chance(0.3) ? `<Parcels><Parcel${chance(0.8) ? ' name="L"' : ""}><CoordGeom>${Array.from({ length: int(0, 5) }, () => pieceXml()).join("")}</CoordGeom></Parcel></Parcels>` : "";
  const features = chance(0.3) ? `<PlanFeatures><PlanFeature name="F"${attrOf("code", ["KERB", "POLE"])}><CoordGeom>${Array.from({ length: int(0, 3) }, () => pieceXml()).join("")}</CoordGeom></PlanFeature></PlanFeatures>` : "";
  const pipes = chance(0.25)
    ? `<PipeNetworks><PipeNetwork name="N"><Structs>${Array.from({ length: int(0, 3) }, (_, i) => `<Struct name="MH${i}"${attrOf("elevSump", ["100", "98.5", "x"])}><Center>${pt()}</Center><Invert refPipe="P1" elev="${real()}"/></Struct>`).join("")}</Structs><Pipes>${Array.from({ length: int(0, 2) }, () => `<Pipe name="P1" refStart="${pick(["MH0", "MH1", "zz"])}" refEnd="${pick(["MH1", "MH2"])}"/>`).join("")}</Pipes></PipeNetwork></PipeNetworks>`
    : "";
  const misc = [
    chance(0.2) ? `<Application name="App"${attrOf("version", ["1.0", ""])}/>` : "",
    chance(0.2) ? `<Project name="Yard"/>` : "",
    chance(0.2) ? `<Feature name="Drain"${attrOf("code", ["DR", ""])}/>` : "",
    chance(0.2) ? `<Survey><SurveyHeader name="Spring"/><Instrument name="TS1"/><RawObservation/></Survey>` : "",
    chance(0.2) ? `<Monument name="M1"/>` : "",
    chance(0.15) ? `<CrossSect/>` : "",
  ].join("");
  return `${head}<LandXML ${ns}>${units}${cs}${surfaces}${cg}${align}${parcels}${features}${pipes}${misc}</LandXML>`;
}

/** a file cut short at a random point, and one with a few of its characters changed */
function cutOf(text: string): string {
  return text.slice(0, int(0, text.length));
}
function changedOf(text: string): string {
  const chars = `<>/"&=0 9.eE-\n`;
  const out = text.split("");
  for (let n = int(1, 3), i = 0; i < n && out.length; i++) out[int(0, out.length - 1)] = pick([...chars]);
  return out.join("");
}

const ROUNDS = Number(process.env.LANDXML_WASM_ROUNDS ?? 1);
const made = ROUNDS * 1500;
for (let i = 0; i < made; i++) {
  const text = landxmlText();
  compare(text, `made-up ${i}`);
  compare(cutOf(text), `made-up cut ${i}`);
  compare(changedOf(text), `made-up changed ${i}`);
}
console.log(`ok  ${made * 3} made-up files compared (whole, cut short and changed, ${ROUNDS} round(s) of 1,500)`);

// ---- one big file, timed ----------------------------------------------------------------------------------------------

/** a TIN of a 300 x 300 grid of points (about 179,000 faces), an alignment of 5,000 lines and a profile of 2,000 vertices */
function bigText(): string {
  const n = 300;
  const pts: string[] = [];
  const faces: string[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) pts.push(`<P id="${r * n + c + 1}">${(r * 10).toFixed(2)} ${(c * 10).toFixed(2)} ${(((r * 7 + c * 3) % 50) / 10).toFixed(2)}</P>`);
  for (let r = 0; r + 1 < n; r++)
    for (let c = 0; c + 1 < n; c++) {
      const a = r * n + c + 1;
      const b = a + 1;
      const d = a + n;
      const e = d + 1;
      faces.push(`<F>${a} ${b} ${e}</F><F>${a} ${e} ${d}</F>`);
    }
  const lines: string[] = [];
  for (let i = 0; i < 5000; i++) lines.push(`<Line><Start>${i} 0</Start><End>${i + 1} 5</End></Line>`);
  const profile = Array.from({ length: 2000 }, (_, i) => `<PVI>${i * 10} ${(i % 17) * 0.3}</PVI>`).join("");
  return `<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units>
<Surfaces><Surface name="Big"><Definition surfType="TIN"><Pnts>${pts.join("")}</Pnts><Faces>${faces.join("")}</Faces></Definition></Surface></Surfaces>
<Alignments><Alignment name="Road" staStart="0"><CoordGeom>${lines.join("")}</CoordGeom><Profile name="PR"><ProfAlign>${profile}</ProfAlign></Profile></Alignment></Alignments></LandXML>`;
}

const big = bigText();
let t0 = performance.now();
void parseLandXmlTs(big);
const tsMs = performance.now() - t0;
t0 = performance.now();
void wasm.strict(0, [big]);
const rustMs = performance.now() - t0;
console.log(`big file (${(big.length / 1e6).toFixed(1)} MB): TS ${tsMs.toFixed(0)} ms, wasm ${rustMs.toFixed(0)} ms`);
check(rustMs < tsMs, `the wasm reads the big file faster than the TypeScript (${rustMs.toFixed(0)} ms against ${tsMs.toFixed(0)} ms)`);
const bigTs = parseLandXmlTs(big);
const bigRust = wasm.strict(0, [big]);
const bigDiff = differ(bigRust, bigTs);
check(!bigDiff, `the big file's model is the same to the bit${bigDiff ? `: ${bigDiff}` : ""}`);

// ---- routing: index.ts gives read.ts's model once the module is taken away ----------------------------------------------

await wasm.use(null);
check(!wasm.inUse(), "wasm.use(null) takes the module away");
const routed = differ(parseLandXml(tinFile(METRE)), parseLandXmlTs(tinFile(METRE)));
check(!routed, "index.ts's parseLandXml gives read.ts's model without the module");

console.log(`${compared} files compared (${withModel} gave a model), ${differing} differing${firstDiff ? `\nfirst difference: ${firstDiff}` : ""}`);
if (differing) failures++;
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
