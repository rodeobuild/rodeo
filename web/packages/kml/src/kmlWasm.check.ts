// Checks kml.wasm, the KML and KMZ readers in Rust, against read.ts to the bit. Run from web/:
//   npx tsx packages/kml/src/kmlWasm.check.ts </dev/null
// Made-up files: KML documents of every shape (folders, every geometry kind and wrapper, gx:Track, models, ground
// overlays with their boxes and quads, ExtendedData with keys named "__proto__" and "constructor", coordinates of
// every odd kind, entities, CDATA, byte order marks), refused files and their messages, and KMZ archives (a doc.kml,
// other .kml files, duplicate names, folders, a __MACOSX copy, no KML at all). Then the public samples (the folder
// KML_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/kml), one timed big file, very deep files (the module
// traps, and the routed reader gives read.ts's answer), and the routing after wasm.use(null).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { decodeText, differ, NO_WASM } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { expandSets } from "@rodeo.build/shapefile";
import { parseKml as parseKmlTs, parseKmzPlacemarks as parseKmzTs, readKml as readKmlTs, readKmz as readKmzTs, type KmlRead } from "./read.ts";
import { parseKml, parseKmzPlacemarks, readKml, readKmz } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../kml.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `kml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ----------------------------------------------------------------------------------------------------

type Outcome = { ok: true; value: unknown } | { ok: false; message: string; trap: boolean };

function outcome(f: () => unknown): Outcome {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    const trap = e instanceof WebAssembly.RuntimeError;
    return { ok: false, message: e instanceof Error ? e.message : String(e), trap };
  }
}

/** "" when the Rust gives read.ts's value (or the same message), else what differs. A trap is a failure. */
function same(rust: () => unknown, ts: () => unknown): string {
  const t = outcome(ts);
  const r = outcome(rust);
  if (!r.ok && r.trap) return `trap: ${r.message}`;
  if (t.ok !== r.ok) return `ts ${t.ok ? "gave a value" : `threw "${t.message}"`}, rust ${r.ok ? "gave a value" : `threw "${r.message}"`}`;
  if (!t.ok && !r.ok) return t.message === r.message ? "" : `messages: ts "${t.message}", rust "${r.message}"`;
  if (!t.ok || !r.ok) return "";
  return differ(r.value, t.value) || "";
}

let compared = 0;
let firstDiff = "";
function compare(label: string, rust: () => unknown, ts: () => unknown): void {
  compared++;
  const d = same(rust, ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
  if (d) failures++;
}

/** The text as the module takes it (its UTF-8 bytes when well formed), as the routed reader passes it. */

function refusedBy(r: unknown): r is { fail: string } {
  return typeof r === "object" && r !== null && !Array.isArray(r) && "fail" in r;
}

/** The module's reading of a KML text, as readKml gives it. */
function rustRead(text: string, name: string): KmlRead {
  const r = wasm.strict(0, [text, name]) as KmlRead | { fail: string };
  if (refusedBy(r)) throw new Error(r.fail);
  expandSets(r.sets);
  return r;
}

/** The module's reading of a KMZ, as readKmz gives it. */
function rustKmz(data: Uint8Array, name: string): KmlRead {
  const r = wasm.strict(2, [data, name]) as KmlRead | { fail: string };
  if (refusedBy(r)) throw new Error(r.fail);
  expandSets(r.sets);
  return r;
}

/** A trapped instance restarts in the background: wait until it is back before the next call. */
async function settle(): Promise<void> {
  for (let i = 0; i < 1000 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 5));
}

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 9090;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;
const esc = (s: string): string => s.replace(/&(?!amp;|lt;)/g, "&amp;").replace(/</g, "&lt;");

const TUPLES = [
  "1,2", "1,2,3", " 1 , 2 ", "a,b", "1,", ",2", "1 2", "1,2 3,4 5", "", "NaN,1", "0x10,1", "﻿1,2", " 1,2 ", "1e2,-3.5",
  "181,91", "1,2,", "Infinity,1", "5,6 bad 7,8", "-122.4,37.8", "0.5,0.25,10", "  ", "1,2\t3,4", "9,9,,9",
];
const SEPS = [" ", "\n", "\t ", "  ", "\r\n"];

function coords(n = int(4)): string {
  return Array.from({ length: n }, () => pick(TUPLES)).join(pick(SEPS));
}

function geom(depth: number): string {
  switch (int(15)) {
    case 0:
      return `<Point><coordinates>${coords()}</coordinates></Point>`;
    case 1:
      return `<LineString><coordinates>${coords()}</coordinates></LineString>`;
    case 2:
      return `<LinearRing><coordinates>${coords()}</coordinates></LinearRing>`;
    case 3: {
      const inner = chance(0.5) ? `<innerBoundaryIs><LinearRing><coordinates>${coords(4)}</coordinates></LinearRing></innerBoundaryIs>` : "";
      return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(5)}</coordinates></LinearRing></outerBoundaryIs>${inner}</Polygon>`;
    }
    case 4:
      return `<Polygon><LinearRing><coordinates>${coords(4)}</coordinates></LinearRing></Polygon>`;
    case 5: {
      const coordsOne = Array.from({ length: int(4) }, () => `<gx:coord>${pick(["1 2", "1 2 3", "x y", "", " 3 4 ", "1", " 5 6"])}</gx:coord>`);
      return `<gx:Track>${coordsOne.join("")}</gx:Track>`;
    }
    case 6:
      return `<Model><Location><longitude>1</longitude></Location></Model>`;
    case 7:
      return depth > 0 ? `<MultiGeometry>${Array.from({ length: int(3) }, () => geom(depth - 1)).join("")}</MultiGeometry>` : `<Point><coordinates>1,2</coordinates></Point>`;
    case 8:
      return `<gx:MultiTrack><gx:Track><gx:coord>1 2</gx:coord><gx:coord>3 4 5</gx:coord></gx:Track></gx:MultiTrack>`;
    case 9:
      return `<MultiGeometry><Foo/></MultiGeometry>`;
    case 10:
      return "";
    case 11:
      return `<MultiPolygon><Polygon><outerBoundaryIs><LinearRing><coordinates>0,0 1,0 1,1 0,0</coordinates></LinearRing></outerBoundaryIs></Polygon></MultiPolygon>`;
    default:
      return `<Point><coordinates>${coords()}</coordinates></Point>`;
  }
}

const KEYS = ["name", "__proto__", "constructor", "0", "12", "a b", "é", "", "value", "toString"];
const VALUES = ["x", " y ", "", "&amp;", "1.5", " z", "<![CDATA[c<d>]]>"];

function extended(): string {
  const data = Array.from({ length: int(4) }, () => `<Data name="${pick(KEYS)}"><value>${pick(VALUES)}</value></Data>`).join("");
  const schema = chance(0.5) ? `<SchemaData schemaUrl="#s"><SimpleData name="${pick(KEYS)}">${pick(VALUES)}</SimpleData></SchemaData>` : "";
  return `<ExtendedData>${data}${schema}</ExtendedData>`;
}

function placemark(): string {
  const parts: string[] = [];
  if (chance(0.8)) parts.push(`<name>${pick(["a", "Tom &amp; Jerry", "  spaced  ", "<![CDATA[cd<x>]]>", "", " nb", "é"])}</name>`);
  if (chance(0.5)) parts.push(`<description>${pick(["d", "<![CDATA[<b>bold</b>]]>", "", " two words "])}</description>`);
  if (chance(0.4)) parts.push(`<styleUrl>#s${int(3)}</styleUrl>`);
  if (chance(0.5)) parts.push(extended());
  for (let i = 0, n = int(3); i < n; i++) parts.push(geom(2));
  return `<Placemark>${parts.join("")}</Placemark>`;
}

function groundOverlay(): string {
  const box = chance(0.6)
    ? `<LatLonBox><north>${pick(["2", "x", "", " 3 ", "1e1"])}</north><south>1</south><east>4</east>${chance(0.7) ? `<west>${pick(["0", "-4", "bad", ""])}</west>` : ""}${
        chance(0.3) ? `<rotation>${pick(["0", "12", "x", ""])}</rotation>` : ""
      }</LatLonBox>`
    : "";
  const quad = chance(0.3) ? `<LatLonQuad><coordinates>${pick(["0,0 1,0 1,1 0,1", "0,0 1,0 1,1", "0,0 1,0 1,1 0,1 0,0", "x"])}</coordinates></LatLonQuad>` : "";
  return `<GroundOverlay><name>g</name>${box}${quad}</GroundOverlay>`;
}

function container(depth: number): string {
  const out: string[] = [];
  for (let i = 0, n = int(4); i < n; i++) {
    switch (int(7)) {
      case 0:
      case 1:
        out.push(placemark());
        break;
      case 2:
        out.push(`<Folder>${chance(0.7) ? `<name>${pick(["F1", "F 2 ", "", "A &amp; B"])}</name>` : ""}${depth > 0 ? container(depth - 1) : ""}</Folder>`);
        break;
      case 3:
        out.push(groundOverlay());
        break;
      case 4:
        out.push(`<NetworkLink><Link><href>x</href></Link></NetworkLink>`);
        break;
      case 5:
        out.push(`<Document><name>d</name>${depth > 0 ? container(depth - 1) : ""}</Document>`);
        break;
      default:
        out.push(`<Style id="s"><IconStyle/></Style>`);
    }
  }
  return out.join("");
}

/** One KML file: its text and the name it is read under. */
function document(): { text: string; name: string } {
  const name = pick(["route", "a.b", "", "Lines"]);
  const body = container(2);
  const head = pick(['<?xml version="1.0" encoding="UTF-8"?>', "", "﻿", "﻿﻿"]);
  const root = pick([`<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">`, "<kml>"]);
  const whole = `${head}${root}<Document>${body}</Document></kml>`;
  switch (int(16)) {
    case 0:
      return { text: `${whole.slice(0, int(whole.length))}`, name };
    case 1:
      return { text: `<gpx><wpt/></gpx>`, name };
    case 2:
      return { text: pick(["", "hello", "<kml>", "<kml></Kml>", "<a><b></a>"]), name };
    case 3:
      return { text: `<kml><Placemark><name>${esc("a < b")}</name></Placemark></kml>`, name };
    default:
      return { text: whole, name };
  }
}

const DOCUMENTS = Number(process.env.KML_WASM_DOCUMENTS ?? 2000);
for (let k = 0; k < DOCUMENTS; k++) {
  const { text, name } = document();
  compare(`document ${k}`, () => rustRead(text, name), () => readKmlTs(text, name));
  if (k % 4 === 0) {
    compare(`parse ${k}`, () => {
      const r = wasm.strict(1, [text, name]) as unknown;
      if (refusedBy(r)) throw new Error(r.fail);
      return expandSets(r);
    }, () => parseKmlTs(text, name));
  }
}
check(true, `${DOCUMENTS.toLocaleString("en")} made-up KML files read the same (sets, counts, notes or refusals), and their sets parse the same`);

// ---- KMZ archives --------------------------------------------------------------------------------------------------

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const KML_TEXT = `<kml><Document><Placemark><name>p</name><Point><coordinates>1,2</coordinates></Point></Placemark></Document></kml>`;
const OTHER_TEXT = `<kml><Placemark><LineString><coordinates>0,0 1,1</coordinates></LineString></Placemark></kml>`;
const KMZS: [string, [string, Uint8Array][]][] = [
  ["doc only", [["doc.kml", enc(KML_TEXT)]]],
  ["doc in a folder with a name", [["files/x.png", enc("png")], ["sub/doc.kml", enc(KML_TEXT)], ["other.kml", enc(OTHER_TEXT)]]],
  ["other kml, no doc", [["route.kml", enc(OTHER_TEXT)], ["a/b.KML", enc(KML_TEXT)]]],
  ["macos copy", [["__MACOSX/doc.kml", enc(OTHER_TEXT)], ["doc.kml", enc(KML_TEXT)]]],
  ["no kml", [["readme.txt", enc("nothing")]]],
  ["BOM and a bad char", [["doc.kml", new Uint8Array([0xef, 0xbb, 0xbf, ...enc(KML_TEXT), 0xff])]]],
  ["empty kml", [["doc.kml", new Uint8Array(0)]]],
];
for (const [label, entries] of KMZS) {
  const data = zipFiles(entries);
  for (const name of ["route", "a.b"]) {
    compare(`kmz ${label} ${name}`, () => rustKmz(data, name), () => readKmzTs(data, name));
  }
}
// the module reads an archive's names as a Map would (the last entry of a name wins, first place kept)
{
  const data = zipFiles([["a.kml", enc(OTHER_TEXT)], ["doc.kml", enc(OTHER_TEXT)], ["doc.kml", enc(KML_TEXT)]]);
  compare("kmz with a repeated name", () => rustKmz(data, "twice"), () => readKmzTs(data, "twice"));
}
compare("kmz that is not a zip", () => rustKmz(enc("not a zip"), "x"), () => readKmzTs(enc("not a zip"), "x"));
check(true, `${KMZS.length * 2 + 2} KMZ comparisons (archives of several shapes, a repeated name, a file that is not a zip)`);

// ---- the public samples -------------------------------------------------------------------------------------------

const SAMPLES = process.env.KML_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/kml");
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(kml|kmz)$/i.test(entry)) out.push(p);
  }
  return out;
}
let sampleCount = 0;
try {
  for (const file of filesUnder(SAMPLES).sort()) {
    const name = basename(file).replace(/\.[^.]+$/, "") || "KML";
    sampleCount++;
    if (/\.kmz$/i.test(file)) {
      const data = new Uint8Array(readFileSync(file));
      compare(`sample ${file}`, () => rustKmz(data, name), () => readKmzTs(data, name));
    } else {
      const text = decodeText(readFileSync(file));
      compare(`sample ${file}`, () => rustRead(text, name), () => readKmlTs(text, name));
    }
  }
  check(true, `${sampleCount.toLocaleString("en")} sample files under ${SAMPLES} read the same`);
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  check(true, `no sample folder at ${SAMPLES} (set KML_SAMPLES to test the public samples)`);
}

// ---- a big file, timed --------------------------------------------------------------------------------------------

{
  const marks: string[] = [];
  for (let i = 0; i < 100_000; i++) marks.push(`<Placemark><name>p${i}</name><ExtendedData><Data name="id"><value>${i}</value></Data></ExtendedData><Point><coordinates>${i % 400},${Math.floor(i / 400)}</coordinates></Point></Placemark>`);
  const text = `<kml><Document>${marks.join("")}</Document></kml>`;
  let t = performance.now();
  const ts = readKmlTs(text, "big");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rs = rustRead(text, "big");
  const rustMs = performance.now() - t;
  const d = differ(rs, ts) || "";
  check(!d, `a ${(text.length / 1e6).toFixed(1)} MB file of 100,000 placemarks reads the same: TypeScript ${tsMs.toFixed(0)} ms, kml.wasm ${rustMs.toFixed(0)} ms${d ? `: ${d}` : ""}`);
}

// ---- very deep files: the module traps, and the routed reader gives read.ts's answer ------------------------------

for (const depth of [10_000, 100_000]) {
  const deepFolders = `<kml><Document>${"<Folder>".repeat(depth)}<Placemark><name>deep</name><Point><coordinates>1,2</coordinates></Point></Placemark>${"</Folder>".repeat(depth)}</Document></kml>`;
  const deepWrappers = `<kml><Placemark><MultiGeometry>${"<MultiGeometry>".repeat(depth)}<Point><coordinates>1,2</coordinates></Point>${"</MultiGeometry>".repeat(depth)}</MultiGeometry></Placemark></kml>`;
  for (const [label, text] of [["folders", deepFolders], ["wrappers", deepWrappers]] as const) {
    let trapped = false;
    try {
      wasm.strict(0, [text, "deep"]);
    } catch (e) {
      trapped = e instanceof WebAssembly.RuntimeError || e instanceof RangeError;
    }
    await settle();
    // 10,000 nested folders fit the module's stack (its walk is not recursive), so it reads them; the rest must trap
    const expectTrap = !(label === "folders" && depth === 10_000);
    check(
      trapped === expectTrap,
      `${label} nested ${depth.toLocaleString("en")} deep: ${expectTrap ? "the module throws (RuntimeError or RangeError)" : "the module reads it, as the stack holds it, and gives read.ts's answer below"}`,
    );
    compare(`deep ${label} ${depth}`, () => readKml(text, "deep"), () => readKmlTs(text, "deep"));
    await settle();
  }
}

// ---- without the module ------------------------------------------------------------------------------------------

await wasm.use(null);
{
  const { text, name } = document();
  check(wasm.call(0, [text, name]) === NO_WASM && !differ(readKml(text, name), readKmlTs(text, name)), "with no module, the routed readKml is read.ts's");
  const data = zipFiles([["doc.kml", enc(KML_TEXT)]]);
  check(wasm.call(2, [data, "z"]) === NO_WASM && !differ(readKmz(data, "z"), readKmzTs(data, "z")), "with no module, the routed readKmz is read.ts's");
  check(!differ(parseKml(KML_TEXT, "p"), parseKmlTs(KML_TEXT, "p")) && !differ(parseKmzPlacemarks(data, "p"), parseKmzTs(data, "p")), "with no module, the routed parseKml and parseKmzPlacemarks are read.ts's");
}

console.log(`\n${compared.toLocaleString("en")} comparisons`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
