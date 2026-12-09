// Checks gbxml.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit, and the same
// decoded text. Run from web/:
//   npx tsx packages/gbxml/src/gbxmlWasm.check.ts </dev/null
// On gbXML texts made up here (lengths units and unknown ones, versions and none, prefixed and numbered element names,
// surfaces with polygons, rectangles, openings and window types, constructions with layers, shells for files with no
// surfaces, prototype names as attribute values, junk numbers and entities), the same texts cut and bit-flipped, and
// the same texts as UTF-8, UTF-16 and with a byte order mark, on GBXML_SAMPLES (default:
// ~/Desktop/openvwx-scratch/version-samples/gbxml, searched recursively), and on a 15,000-surface file, timed. Set
// GBXML_WASM_ROUNDS for more made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure gbxml.wasm was
// built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { decodeGbXml as decodeGbXmlTs, parseGbXml as parseGbXmlTs } from "./read.ts";
import { decodeGbXml, parseGbXml, wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../gbxml.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `gbxml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's result or message, and gbxml.wasm's: a trap fails, rather than falling back */
function run(f: () => unknown): unknown {
  try {
    return { model: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let models = 0;
let refused = 0;
let firstDiff = "";
function compareText(text: string): void {
  const ts = run(() => parseGbXmlTs(text));
  const rust = run(() => wasm.strict(1, [text]));
  compared++;
  if (ts && typeof ts === "object" && "model" in ts) models++;
  else refused++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${JSON.stringify(text.slice(0, 300))}`;
}
function compareBytes(file: Uint8Array): void {
  const ts = run(() => decodeGbXmlTs(file));
  const rust = run(() => wasm.strict(0, [file]));
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `decode: ${d}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const utf16 = (s: string, be: boolean, bom: boolean): Uint8Array => {
  const out = new Uint8Array((bom ? 2 : 0) + s.length * 2);
  let at = 0;
  if (bom) {
    out.set(be ? [0xfe, 0xff] : [0xff, 0xfe]);
    at = 2;
  }
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[at + 2 * i] = be ? c >> 8 : c & 0xff;
    out[at + 3 + 2 * i] = be ? c & 0xff : c >> 8;
  }
  return out;
};

// ---- the check's own files --------------------------------------------------------------------------------------

const SQUARE = `<PlanarGeometry><PolyLoop><CartesianPoint><Coordinate>0</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>4</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>4</Coordinate><Coordinate>0</Coordinate><Coordinate>3</Coordinate></CartesianPoint><CartesianPoint><Coordinate>0</Coordinate><Coordinate>0</Coordinate><Coordinate>3</Coordinate></CartesianPoint></PolyLoop></PlanarGeometry>`;
const HOLE = `<PlanarGeometry><PolyLoop><CartesianPoint><Coordinate>1</Coordinate><Coordinate>0</Coordinate><Coordinate>1</Coordinate></CartesianPoint><CartesianPoint><Coordinate>2</Coordinate><Coordinate>0</Coordinate><Coordinate>1</Coordinate></CartesianPoint><CartesianPoint><Coordinate>2</Coordinate><Coordinate>0</Coordinate><Coordinate>2</Coordinate></CartesianPoint><CartesianPoint><Coordinate>1</Coordinate><Coordinate>0</Coordinate><Coordinate>2</Coordinate></CartesianPoint></PolyLoop></PlanarGeometry>`;
const RECT = `<RectangularGeometry><Azimuth>180</Azimuth><Tilt>90</Tilt><CartesianPoint><Coordinate>0</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><Height>3</Height><Width>4</Width></RectangularGeometry>`;
const SHELL = `<ClosedShell><PolyLoop><CartesianPoint><Coordinate>0</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>5</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>5</Coordinate><Coordinate>6</Coordinate><Coordinate>0</Coordinate></CartesianPoint></PolyLoop></ClosedShell>`;
const HEAD = `<gbXML lengthUnit="Meters" version="6.01" xmlns="http://www.gbxml.org/schema"><Campus id="c"><Name>Test campus</Name><Location><Name>Somewhere</Name><Latitude>51.5</Latitude><Longitude>-0.1</Longitude><Elevation>12</Elevation></Location>`;
const TAIL = `</Campus></gbXML>`;
const SPACES = `<Building id="b" buildingType="Commercial"><Name>Block</Name><Area>100</Area><BuildingStorey id="f"/></Building><Space id="sp1"><Name>Room</Name></Space><Space id="sp2"/><Zone id="z"/><Schedule id="sc"/><Results id="r"/>`;
const CONS = `<Construction id="c1"><Name>Brick wall</Name><LayerId layerIdRef="l1"/><LayerId layerIdRef="l2"/><U-value>0.3</U-value></Construction><Layer id="l1"><MaterialId materialIdRef="m1"/></Layer><Layer id="l2"><MaterialId materialIdRef="m2"/></Layer><Material id="m1"><Name>Brick</Name><Thickness>0.1</Thickness><Conductivity>0.8</Conductivity><Density>1800</Density></Material><Material id="m2"><Thickness>0.05</Thickness><SpecificHeat>900</SpecificHeat><R-value>0.5</R-value></Material><WindowType id="w1"><Name>Double glazing</Name><U-value>1.4</U-value><SolarHeatGainCoeff>0.6</SolarHeatGainCoeff><Transmittance>0.7</Transmittance><Glaze/><Glaze/></WindowType>`;

const FIXED: string[] = [
  `${HEAD}${SPACES}${CONS}<Surface id="s1" surfaceType="ExteriorWall" constructionIdRef="c1" exposedToSun="true"><Name>Wall</Name><AdjacentSpaceId spaceIdRef="sp1"/>${SQUARE}<Opening id="o1" openingType="OperableWindow" windowTypeIdRef="w1">${HOLE}<U-value>2</U-value></Opening></Surface>${TAIL}`,
  `${HEAD}${SPACES}<Surface id="s2" surfaceType="Roof">${RECT}<Opening id="o2" openingType="Air"><RectangularGeometry><CartesianPoint><Coordinate>1</Coordinate><Coordinate>1</Coordinate><Coordinate>0</Coordinate></CartesianPoint><Height>1</Height><Width>1</Width></RectangularGeometry></Opening></Surface>${TAIL}`,
  `<gbXML lengthUnit="Feet" version="5.10"><Campus><Surface id="s3" surfaceType="Shade" constructionIdRef="missing"><gbxml:PlanarGeometry004 xmlns:gbxml="x">${SQUARE.slice(0, 0)}</gbxml:PlanarGeometry004></Surface><Surface surfaceType="InteriorWall">${SQUARE}</Surface></Campus></gbXML>`,
  `<gbXML lengthUnit="constructor" version="6.01"><Campus><Surface id="s4" surfaceType="__proto__">${SQUARE}</Surface><Surface id="s5" surfaceType="constructor">${SQUARE}</Surface><Surface id="s6" surfaceType="1">${SQUARE}</Surface></Campus></gbXML>`,
  `<gbXML lengthUnit="Inches"><Campus><Space id="sp1"><Name>Ground</Name><ShellGeometry>${SHELL}</ShellGeometry></Space><Space id="sp2"><ShellSurface surfaceType="Floor">${SQUARE}</ShellSurface></Space></Campus></gbXML>`,
  `<gbXML lengthUnit="Meters"><Campus><Space id="sp1"><PlanarGeometry>${SQUARE}</PlanarGeometry></Space></Campus></gbXML>`,
  `<?xml version="1.0"?><notgbxml lengthUnit="Meters"/>`,
  `<gbXML lengthUnit="Meters"><Campus>`,
  "",
  `﻿<gbXML lengthUnit="Millimeters" version="0.37"><Campus><Surface id="s" surfaceType="Floor"><PlanarGeometry><PolyLoop><CartesianPoint><Coordinate>1e3</Coordinate><Coordinate> 0x10 </Coordinate><Coordinate>NaN</Coordinate></CartesianPoint></PolyLoop></PlanarGeometry></Surface></Campus></gbXML>`,
  `<gbXML lengthUnit="Yards" version="6.01"><Campus><Surface id="s" surfaceType="Floor"><gbxml:PlanarGeometry007 xmlns:gbxml="x"><PolyLoop><CartesianPoint><Coordinate>0</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>3</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>3</Coordinate><Coordinate>3</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>0</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint></PolyLoop></gbxml:PlanarGeometry007></Surface></Campus></gbXML>`,
];
for (const t of FIXED) compareText(t);
for (const t of FIXED.slice(0, 3)) {
  compareBytes(enc(t));
  compareBytes(utf16(t, false, true));
  compareBytes(utf16(t, true, false));
}
check(!firstDiff, `the check's own files read the same (${FIXED.length}, and their encodings)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ----------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const NUMS = ["0", "1", "2.5", "-3", "10", "1e3", "0x1F", " 4.25 ", "NaN", "Infinity", "", "abc", "1,5", "-0", "3.14159"];
const num = (): string => (rand() < 0.1 ? pick(NUMS) : String(Math.round((rand() * 20 - 8) * 1000) / 1000));
const UNITS = ["Meters", "Feet", "Inches", "Millimeters", "Centimeters", "Kilometers", "Miles", "Yards", "", "furlongs", "constructor", "__proto__", "toString", "meters"];
const STYPES = ["ExteriorWall", "InteriorWall", "Roof", "UndergroundWall", "Floor", "Shade", "Shade", "1", "2", "constructor", "__proto__", "", "SlabOnGrade", "hasOwnProperty"];
const OTYPES = ["OperableWindow", "FixedWindow", "Door", "Air", "Skylight", "", "1", "toString", "Air"];
const ids = ["sp1", "sp2", "sp3", "missing", "", "c1", "ccc"];

/** A planar loop of 3 to 6 points, sometimes with a repeated or closing point, sometimes with a junk coordinate. */
function loop(): string {
  const n = 2 + int(5);
  const plane = pick(["xy", "xz", "yz", "tilted"]);
  const pts: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * (1 + int(3)), y = Math.sin(a) * (1 + int(3));
    const c = plane === "xy" ? [x, y, 0] : plane === "xz" ? [x, 0, y] : plane === "yz" ? [0, x, y] : [x, y, x * 0.5 + y * 0.25];
    const cs = c.map((v) => (rand() < 0.03 ? pick(["", "junk", "NaN"]) : String(v)));
    pts.push(`<CartesianPoint>${cs.map((v) => `<Coordinate>${v}</Coordinate>`).join("")}</CartesianPoint>`);
  }
  if (rand() < 0.2) pts.push(pts[0]!);
  if (rand() < 0.1) pts.push(pts[0]!, pts[1]!);
  return `<PolyLoop>${pts.join("")}</PolyLoop>`;
}

function rect(): string {
  return `<RectangularGeometry><Azimuth>${num()}</Azimuth><Tilt>${pick([num(), "90", "0", "180", "45"])}</Tilt><CartesianPoint><Coordinate>${num()}</Coordinate><Coordinate>${num()}</Coordinate><Coordinate>${num()}</Coordinate></CartesianPoint><Height>${num()}</Height><Width>${num()}</Width></RectangularGeometry>`;
}

function geometry(): string {
  const r = rand();
  if (r < 0.55) return `<PlanarGeometry>${loop()}</PlanarGeometry>`;
  if (r < 0.75) return rect();
  if (r < 0.85) return `${rect()}<PlanarGeometry>${loop()}</PlanarGeometry>`;
  return "";
}

function opening(k: number): string {
  const otype = pick(OTYPES);
  const geo = rand() < 0.5 ? `<PlanarGeometry>${loop()}</PlanarGeometry>` : rect();
  const win = rand() < 0.5 ? ` windowTypeIdRef="w1"` : rand() < 0.2 ? ` windowTypeIdRef="${pick(["missing", "w2"])}"` : "";
  return `<Opening id="o${k}" openingType="${otype}"${win}>${geo}<U-value>${num()}</U-value><SolarHeatGainCoeff>${num()}</SolarHeatGainCoeff></Opening>`;
}

function surface(k: number): string {
  const stype = pick(STYPES);
  const cid = pick(["c1", "c1", "missing", ""]);
  const exposed = rand() < 0.4 ? ` exposedToSun="${pick(["true", "false", "", "yes"])}"` : "";
  const name = rand() < 0.5 ? `<Name>${pick(["Wall &amp; door", "W", "", "日本"])}</Name>` : "";
  const adj = rand() < 0.8 ? `<AdjacentSpaceId spaceIdRef="${pick(ids)}"/>` : "";
  const openings = Array.from({ length: int(3) === 0 ? 0 : int(3) }, (_, i) => opening(i)).join("");
  const sid = rand() < 0.05 ? "" : ` id="s${k}"`;
  const tag = rand() < 0.05 ? "gbxml:Surface" : "Surface";
  const open = tag === "Surface" ? `<Surface${sid} surfaceType="${stype}" constructionIdRef="${cid}"${exposed}>` : `<gbxml:Surface xmlns:gbxml="x"${sid} surfaceType="${stype}">`;
  return `${open}${name}${adj}${geometry()}${openings}${tag === "Surface" ? "</Surface>" : "</gbxml:Surface>"}`;
}

function shellFile(): string {
  const sp = Array.from({ length: 1 + int(3) }, (_, i) => {
    const parts = [`<Space id="sp${i}"><Name>Space ${i}</Name>`];
    if (rand() < 0.5) parts.push(`<ShellGeometry>${rand() < 0.5 ? SHELL : `<ClosedShell>${loop()}</ClosedShell>`}</ShellGeometry>`);
    if (rand() < 0.5) parts.push(`<ShellSurface surfaceType="${pick(["Floor", "Roof", "1", "__proto__", ""])}">${loop()}</ShellSurface>`);
    if (rand() < 0.3) parts.push(`<PlanarGeometry>${loop()}</PlanarGeometry>`);
    parts.push("</Space>");
    return parts.join("");
  }).join("");
  return `<gbXML lengthUnit="${pick(UNITS)}" version="${pick(["0.37", "6.01", "", "7.03"])}"><Campus>${sp}${rand() < 0.3 ? "<ShellOpening/>" : ""}</Campus></gbXML>`;
}

function madeUp(): string {
  if (rand() < 0.15) return shellFile();
  const version = rand() < 0.1 ? "" : pick(["0.37", "5.10", "6.01", "7.03"]);
  const unit = pick(UNITS);
  const root = pick(["gbXML", "gbXML", "gbxml:gbXML"]);
  const head = `${rand() < 0.2 ? `<?xml version="1.0" encoding="UTF-8"?>` : ""}<${root} lengthUnit="${unit}"${version ? ` version="${version}"` : ""} xmlns="http://www.gbxml.org/schema">`;
  const campus = `<Campus id="c">${rand() < 0.6 ? `<Name>${pick(["Campus", "", "Uni & Co"])}</Name>` : ""}${rand() < 0.4 ? `<Location><Name>${pick(["Town", ""])}</Name><ZipcodeOrPostalCode>${pick(["AB1", ""])}</ZipcodeOrPostalCode><Latitude>${num()}</Latitude><Elevation>${num()}</Elevation></Location>` : ""}`;
  const spaces = Array.from({ length: int(3) }, (_, i) => `<Space id="${pick(["sp1", "sp2", `sp${i}`])}">${rand() < 0.7 ? `<Name>Room ${i}</Name>` : ""}</Space>`).join("");
  const buildings = rand() < 0.5 ? `<Building id="b" buildingType="${pick(["Commercial", "", "Office"])}"><Name>B</Name><Area>${num()}</Area></Building><BuildingStorey id="f"/>` : "";
  const extras = rand() < 0.3 ? `<Zone id="z"/><Schedule id="sc"/><Results/><DocumentHistory/><AirLoop/>` : "";
  const surfaces = Array.from({ length: int(7) }, (_, k) => surface(k)).join("");
  const cons = rand() < 0.6 ? CONS : "";
  return `${head}${campus}${spaces}${buildings}${extras}${cons}${surfaces}</Campus></${root}>`;
}

/** The same text cut short, or with a character changed. */
function damaged(t: string): string {
  const r = rand();
  if (r < 0.4) return t.slice(0, int(t.length + 1));
  const at = int(t.length + 1);
  return t.slice(0, at) + pick(["<", ">", "&", "\"", "x", "\u0000", "1", "/"]) + t.slice(at + 1);
}

const rounds = Number(process.env.GBXML_WASM_ROUNDS ?? 1);
const made = 1200 * rounds;
const t0 = performance.now();
for (let k = 0; k < made; k++) {
  const text = madeUp();
  compareText(text);
  compareText(damaged(text));
  compareText(damaged(text));
  const r = rand();
  const file = r < 0.7 ? enc(text) : r < 0.85 ? enc(`﻿${text}`) : utf16(text, r < 0.92, r < 0.95);
  compareBytes(file);
}
check(!firstDiff, `${(made * 4).toLocaleString("en")} made-up files, whole, cut and bit-flipped, and their bytes, read the same (${models.toLocaleString("en")} read as models, ${refused.toLocaleString("en")} refused) (${((performance.now() - t0) / 1000).toFixed(1)} s)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ----------------------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const folder = process.env.GBXML_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/gbxml`;
if (existsSync(folder)) {
  const files = walk(folder).filter((p) => /\.(xml|gbxml|gbxmlx)$/i.test(p)).sort();
  const t1 = performance.now();
  for (const f of files) {
    const b = new Uint8Array(readFileSync(f));
    compareBytes(b);
    compareText(decodeGbXmlTs(b));
  }
  check(!firstDiff, `${files.length} samples read the same (${((performance.now() - t1) / 1000).toFixed(1)} s)${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no gbXML sample folder; samples not compared");
firstDiff = "";

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 15000;
  const surfaces: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 150) * 5, y = Math.floor(i / 150) * 5;
    surfaces.push(`<Surface id="s${i}" surfaceType="${i % 3 ? "ExteriorWall" : "Roof"}" constructionIdRef="c1"><AdjacentSpaceId spaceIdRef="sp${i % 40}"/><PlanarGeometry><PolyLoop><CartesianPoint><Coordinate>${x}</Coordinate><Coordinate>${y}</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>${x + 4}</Coordinate><Coordinate>${y}</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>${x + 4}</Coordinate><Coordinate>${y}</Coordinate><Coordinate>3</Coordinate></CartesianPoint><CartesianPoint><Coordinate>${x}</Coordinate><Coordinate>${y}</Coordinate><Coordinate>3</Coordinate></CartesianPoint></PolyLoop></PlanarGeometry><Opening id="o${i}" openingType="OperableWindow" windowTypeIdRef="w1"><RectangularGeometry><CartesianPoint><Coordinate>1</Coordinate><Coordinate>1</Coordinate><Coordinate>0</Coordinate></CartesianPoint><Height>1</Height><Width>1</Width></RectangularGeometry></Opening></Surface>`);
  }
  const spaces = Array.from({ length: 40 }, (_, i) => `<Space id="sp${i}"><Name>Room ${i}</Name></Space>`).join("");
  const big = `<gbXML lengthUnit="Feet" version="6.01"><Campus>${CONS}${spaces}${surfaces.join("")}</Campus></gbXML>`;
  let t = performance.now();
  const ts = parseGbXmlTs(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = parseGbXml(big);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB file of ${n.toLocaleString("en")} surfaces reads the same: TypeScript ${tsMs.toFixed(0)} ms, gbxml.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

{
  // a lone surrogate is read in TypeScript (Rust reads text as UTF-8), and the same either way
  const lone = `<gbXML lengthUnit="Meters" version="6.01"><Campus><Name>A\uD800B</Name></Campus></gbXML>`;
  check(differ(parseGbXml(lone), parseGbXmlTs(lone)) === "", "a text with a lone surrogate reads the same as read.ts");
}

await wasm.use(null);
check(wasm.call(1, [FIXED[0]!]) === NO_WASM && differ(parseGbXml(FIXED[0]!), parseGbXmlTs(FIXED[0]!)) === "", "with no module, parseGbXml is read.ts's");
check(wasm.call(0, [enc("x")]) === NO_WASM && decodeGbXml(enc("abc")) === "abc", "with no module, decodeGbXml is read.ts's");

console.log(`\n${compared.toLocaleString("en")} comparisons`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
