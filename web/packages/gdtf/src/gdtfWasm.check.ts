// Checks gdtf.wasm against read.ts to the bit: parseGdtf and parseXml on a built-in fixture, on mutated copies of it
// (cut, scrambled, with markup and entities put in), on the public .gdtf files (GDTF_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/gdtf, every .gdtf under it), on a large fixture, and on routing (after
// wasm.use(null), index.ts gives read.ts's; with the module in use it gives the module's). Set GDTF_WASM_ROUNDS for more
// mutations. Run from web/: npx tsx packages/gdtf/src/gdtfWasm.check.ts </dev/null

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { parseGdtf as parseGdtfTs, parseXml as parseXmlTs } from "./read.ts";
import { parseGdtf, parseXml } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../gdtf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `gdtf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const enc = new TextEncoder();
const ROUNDS = Number(process.env.GDTF_WASM_ROUNDS ?? 1);
let compared = 0;
let handedOver = 0;
let firstDiff = "";
/** how the made-up files end: a fixture, or an error (by its text), so the coverage is visible */
const outcomes = new Map<string, number>();

type Run = { model: unknown } | { error: string } | { trap: string } | { handed: string };

function runTs(f: () => unknown): Run {
  try {
    return { model: f() };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function runWasm(op: number, input: unknown): Run {
  try {
    return { model: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    // a lone surrogate in an input is handed to the TypeScript by the slot (strict only throws it)
    if (e instanceof Error && e.message.includes("unpaired surrogate")) return { handed: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** compare one call: the TypeScript's function and the module's op on the same input */
function compare(what: string, tsRun: () => unknown, op: number, input: unknown): void {
  const ts = runTs(tsRun);
  const rust = runWasm(op, input);
  compared++;
  if ("handed" in rust) {
    handedOver++;
    return;
  }
  let d = "";
  if ("trap" in rust) d = `trapped: ${rust.trap}`;
  else if ("error" in ts || "error" in rust) {
    const a = "error" in ts ? ts.error : "(a result)";
    const b = "error" in rust ? rust.error : "(a result)";
    if (a !== b) d = `error text differs: TypeScript "${a}", module "${b}"`;
  } else d = differ(rust.model, (ts as { model: unknown }).model) ?? "";
  if (d) {
    failures++;
    firstDiff ||= `${d}\n     in ${what}`;
  }
  const kind = "error" in ts ? ts.error.replace(/\d+/g, "N").slice(0, 80) : "a fixture";
  outcomes.set(kind, (outcomes.get(kind) ?? 0) + 1);
}

// ---- the fixture ----------------------------------------------------------------------------------------------------

const BASE = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<GDTF DataVersion="1.1">
 <FixtureType Name="Probe" ShortName="PR" LongName="Probe Light" Manufacturer="Acme" Description="A &amp; B &#x41;" FixtureTypeID="0A1B" RefFT="" Thumbnail="">
  <AttributeDefinitions/>
  <Wheels><Wheel Name="Gobo1"><Slot Name="Open" Color="0.3127,0.329,100" MediaFileName="" /><Slot Name="Dots" MediaFileName="dots.png" /></Wheel></Wheels>
  <PhysicalDescriptions>
   <ColorSpace Mode="sRGB" />
   <Emitters><Emitter Name="White" Color="0.3127,0.329,8000" /><Emitter Name="Blank" /></Emitters>
   <Properties><Weight Value="12.5" /><PowerConsumption Value="250" /></Properties>
  </PhysicalDescriptions>
  <Models>
   <Model Name="Body" PrimitiveType="Cube" Length="0.2" Width="0.3" Height="0.4" />
   <Model Name="Head" PrimitiveType="Cylinder" Length="0.1" Width="0.1" Height="0.1" />
   <Model Name="Cone" File="Cone" Length="0" Width="0" Height="0.5" />
   <Model Name="Plate" PrimitiveType="Cube" Length="1" Width="1" />
  </Models>
  <Geometries>
   <Geometry Name="Body" Model="Body" Position="{1,0,0,0}{0,1,0,0.1}{0,0,1,0}{0,0,0,1}">
    <Geometry Name="Yoke" Model="Head" Position="{1,0,0,0}{0,1,0,0}{0,0,1,0.2}{0,0,0,1}">
     <Beam Name="Beam" LampType="Discharge" BeamType="Wash" BeamAngle="25" FieldAngle="30" BeamRadius="0.05" LuminousFlux="1000" ColorTemperature="6000" ColorRenderingIndex="80" PowerConsumption="90" Position="{1,0,0,0}{0,1,0,0}{0,0,1,0.1}{0,0,0,1}" />
    </Geometry>
    <GeometryReference Name="Ref" Geometry="Body" Position="{1,0,0,0.5}{0,1,0,0}{0,0,1,0}{0,0,0,1}"/>
   </Geometry>
   <Geometry Name="Glb" Model="Cone" Position="{1,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}"/>
   <Geometry Name="Gap" Model="Missing" Position="{1,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}"/>
   <Geometry Name="Bad" Model="Plate" Position="{1,0,0}"/>
  </Geometries>
  <DMXModes>
   <DMXMode Name="Standard" Geometry="Body">
    <DMXChannels>
     <DMXChannel Offset="1" DMXBreak="1" Geometry="Body"><LogicalChannel Attribute="Dimmer"/></DMXChannel>
     <DMXChannel Offset="2,3" DMXBreak="1" Geometry="Yoke" InitialFunction="Pan.Pan 1"><LogicalChannel Attribute="Pan"/></DMXChannel>
     <DMXChannel Offset="" DMXBreak="2"><LogicalChannel Attribute="Zoom"/></DMXChannel>
    </DMXChannels>
   </DMXMode>
   <DMXMode Name="Gap" Geometry="Body">
    <DMXChannels>
     <DMXChannel Offset="5" Geometry="Yoke"><LogicalChannel Attribute="Tilt"/></DMXChannel>
    </DMXChannels>
   </DMXMode>
  </DMXModes>
 </FixtureType>
</GDTF>`;

const CUT_BASE = "<GDTF><FixtureType Name=\"Cut\"><Models><Model Name=\"A\" PrimitiveType=\"Cube\" Length=\"1\" Width=\"1\" Height=\"1\"/><Model Name=\"B\" PrimitiveType=\"Cu";

/** the description's bytes as a .gdtf file */
const gdtfOf = (xml: string): Uint8Array => zipFiles([["description.xml", enc.encode(xml)]]);

// ---- the built-in fixture and its routing --------------------------------------------------------------------------

const fixtureFile = gdtfOf(BASE);
compare("the built-in fixture", () => parseGdtfTs(fixtureFile), 0, [fixtureFile]);
compare("the built-in fixture as XML", () => parseXmlTs(BASE), 1, [BASE]);
check(compared >= 2, "the built-in fixture is compared");
const ARROWS = BASE.replace(/Name="([^"]+)"/g, 'Name="$1 -> > b"');
check(ARROWS !== BASE, "the built-in fixture has names to put a > in");
compare("names with a > in them", () => parseGdtfTs(gdtfOf(ARROWS)), 0, [gdtfOf(ARROWS)]);
compare("names with a > in them, as XML", () => parseXmlTs(ARROWS), 1, [ARROWS]);
compare("a cut description", () => parseGdtfTs(gdtfOf(CUT_BASE)), 0, [gdtfOf(CUT_BASE)]);
compare("a zip with no description", () => parseGdtfTs(zipFiles([["readme.txt", enc.encode("hi")]])), 0, [zipFiles([["readme.txt", enc.encode("hi")]])]);
compare("bytes that are not a zip", () => parseGdtfTs(enc.encode("not a zip at all")), 0, [enc.encode("not a zip at all")]);

// ---- mutated copies -------------------------------------------------------------------------------------------------

const PIECES = ["<", ">", "&", "&amp;", "&#x0;", "&#99999999;", "\"", "'", "=", "/", " ", "<!--", "-->", "<?", "?>", "{", "}", "1", "-", "NaN", "\uD800", "\uDC00", "😀", "__proto__", "<Geometry/>", "</GDTF>", "<DMXMode/>"];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** a description cut, scrambled or with pieces of markup put in */
function mutate(rnd: () => number, base: string): string {
  let s = base;
  const edits = 1 + Math.floor(rnd() * 6);
  for (let k = 0; k < edits; k++) {
    const at = Math.floor(rnd() * s.length);
    const pick = rnd();
    if (pick < 0.3) s = s.slice(0, at) + s.slice(at + 1 + Math.floor(rnd() * 40));
    else if (pick < 0.6) s = s.slice(0, at) + PIECES[Math.floor(rnd() * PIECES.length)] + s.slice(at);
    else if (pick < 0.8) s = s.slice(0, at) + s.slice(at).replace(/"/, "'");
    else s = s.slice(0, Math.floor(rnd() * s.length));
  }
  return s;
}

const rnd = mulberry32(20261209);
for (let round = 0; round < ROUNDS; round++) {
  for (let i = 0; i < 400; i++) {
    const xml = mutate(rnd, BASE);
    const zip = gdtfOf(xml);
    compare(`mutated description ${round}.${i}`, () => parseGdtfTs(zip), 0, [zip]);
    compare(`mutated XML ${round}.${i}`, () => parseXmlTs(xml), 1, [xml]);
  }
}

// random bytes, one kind of damage each
for (let i = 0; i < 200; i++) {
  const n = 1 + Math.floor(rnd() * 300);
  const junk = new Uint8Array(n);
  for (let k = 0; k < n; k++) junk[k] = Math.floor(rnd() * 256);
  compare(`random bytes ${i}`, () => parseGdtfTs(junk), 0, [junk]);
}

console.log(`     ${compared} comparisons so far`);

// ---- the public .gdtf files -------------------------------------------------------------------------------------------

const SAMPLES = process.env.GDTF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/gdtf`;
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : name.toLowerCase().endsWith(".gdtf") ? [p] : [];
  });
}
if (existsSync(SAMPLES)) {
  const files = walk(SAMPLES).sort();
  for (const path of files) {
    const data = new Uint8Array(readFileSync(path));
    const name = path.slice(SAMPLES.length + 1);
    let t0 = performance.now();
    const ts = runTs(() => parseGdtfTs(data));
    const tsMs = performance.now() - t0;
    t0 = performance.now();
    const rust = runWasm(0, [data]);
    const rustMs = performance.now() - t0;
    compared++;
    if ("handed" in rust) {
      handedOver++;
      console.log(`     ${name}: handed to the TypeScript`);
      continue;
    }
    let d = "";
    if ("trap" in rust) d = `trapped: ${rust.trap}`;
    else if ("error" in ts || "error" in rust) {
      if (!("error" in ts && "error" in rust && ts.error === rust.error)) d = `error text differs: TypeScript "${"error" in ts ? ts.error : "(a fixture)"}", module "${"error" in rust ? rust.error : "(a fixture)"}"`;
    } else d = differ(rust.model, (ts as { model: unknown }).model) ?? "";
    if (d) {
      failures++;
      firstDiff ||= `${d}\n     in sample ${name}`;
    }
    const shown = "error" in ts ? `error: ${ts.error}` : `${(ts as { model: { mesh: { parts: unknown[] } } }).model.mesh.parts.length} parts`;
    check(d === "", `${name} (${statSync(path).size.toLocaleString("en")} bytes, ${shown}): ${Math.round(tsMs)} ms TypeScript, ${Math.round(rustMs)} ms module`);
  }
  console.log(`     ${files.length} public files under ${SAMPLES}`);
}

// ---- a large fixture, timed -----------------------------------------------------------------------------------------

{
  const modes = Array.from({ length: 40 }, (_, m) => `<DMXMode Name="M${m}" Geometry="Body">${Array.from({ length: 60 }, (_, c) => `<DMXChannel Offset="${c + 1}" DMXBreak="1" Geometry="Body"><LogicalChannel Attribute="A${c}"/></DMXChannel>`).join("")}</DMXMode>`).join("");
  const parts = Array.from({ length: 300 }, (_, i) => `<Geometry Name="G${i}" Model="Body" Position="{1,0,0,${i}}{0,1,0,0}{0,0,1,0}{0,0,0,1}"/>`).join("");
  const big = `<GDTF DataVersion="1.2"><FixtureType Name="Big"><Models><Model Name="Body" PrimitiveType="Cube" Length="0.2" Width="0.2" Height="0.2"/></Models><Geometries><Geometry Name="Body" Model="Body">${parts}</Geometry></Geometries><DMXModes>${modes}</DMXModes></FixtureType></GDTF>`;
  const file = gdtfOf(big);
  let t0 = performance.now();
  const ts = runTs(() => parseGdtfTs(file));
  const tsMs = performance.now() - t0;
  t0 = performance.now();
  const rust = runWasm(0, [file]);
  const rustMs = performance.now() - t0;
  const d = "model" in rust && "model" in ts ? differ(rust.model, ts.model) ?? "" : "error" in ts ? "" : "not a fixture";
  check(d === "", `large fixture (40 modes of 60 channels, 301 geometries, ${file.length.toLocaleString("en")} bytes): ${Math.round(tsMs)} ms TypeScript, ${Math.round(rustMs)} ms module`);
  if (d) {
    failures++;
    firstDiff ||= `${d}\n     in the large fixture`;
  }
}

// ---- routing: after wasm.use(null), index.ts gives read.ts's; with the module, the module's ---------------------------

await wasm.use(null);
check(!wasm.inUse(), "wasm.use(null) puts the module down");
check(differ(parseGdtf(fixtureFile), parseGdtfTs(fixtureFile)) === "", "index.ts's parseGdtf gives read.ts's fixture once the module is put down");
check(differ(parseXml(BASE), parseXmlTs(BASE)) === "", "index.ts's parseXml gives read.ts's tree once the module is put down");
await wasm.use(bytes);
check(wasm.inUse(), "the module is started again");
check(differ(parseGdtf(fixtureFile), parseGdtfTs(fixtureFile)) === "", "index.ts's parseGdtf gives read.ts's fixture with the module in use");
check(differ(parseXml(BASE), parseXmlTs(BASE)) === "", "index.ts's parseXml gives read.ts's tree with the module in use");

// the outcomes of the made-up files, most common first
for (const [kind, n] of [...outcomes].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`     ${n} x ${kind}`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);
console.log(`${compared} comparisons, ${handedOver} handed to the TypeScript`);
process.exit(failures ? 1 : 0);
