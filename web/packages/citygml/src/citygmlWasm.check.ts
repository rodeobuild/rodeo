// Checks citygml.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/citygml/src/citygmlWasm.check.ts </dev/null
// On the check's own buildings (citygml.check.ts's houses, openings, attributes, implicit geometry, CRS variants),
// on made-up CityGML files (every version, every city class, surface kind, container, href, orientation, opening,
// appearance, attribute form, implicit placement, point, line and CRS the reader handles, then the same files cut
// short and scrambled), on CITYGML_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/citygml, recursively),
// on one big file, timed, and on the routing of index.ts. Set CITYGML_WASM_FILES for more made-up files (default 1500).
// `npx tsx scripts/rust.ts check` makes sure citygml.wasm was built from the Rust as it is.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { differ, NO_WASM, type MeshModel, faceCount } from "@rodeo.build/format";
import { parseCityGml as parseCityGmlTs } from "./read.ts";
import { parseCityGml } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../citygml.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `citygml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and citygml.wasm's: a trap fails, rather than falling back */
function both(text: string): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parseCityGmlTs(text)), rust: run(() => wasm.strict(0, [text])) };
}

let compared = 0;
let firstDiff = "";
let worst = "";
const outcome = { models: 0, errors: 0, parts: 0, faces: 0, points: 0, lines: 0, skipped: 0 };
function compare(text: string, label: string): void {
  const { ts, rust } = both(text);
  compared++;
  const got = (ts as { model?: MeshModel }).model;
  if (got) {
    outcome.models++;
    outcome.parts += got.parts.length;
    outcome.faces += got.parts.reduce((n, p) => n + faceCount(p), 0);
    outcome.points += got.tree?.top.points?.length ?? 0;
    outcome.lines += got.tree?.top.lines?.length ?? 0;
    outcome.skipped += Object.values(got.skipped).reduce((n, c) => n + c, 0);
  } else outcome.errors++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}\n     in ${JSON.stringify(text.slice(0, 300))}`;
  if (d && !worst) worst = label;
}

// ---- the check's own buildings (copied from citygml.check.ts) --------------------------------------------------

const NS = (v: string): string =>
  `xmlns:core="http://www.opengis.net/citygml/${v}" xmlns:bldg="http://www.opengis.net/citygml/building/${v}" xmlns:app="http://www.opengis.net/citygml/appearance/${v}" xmlns:gml="http://www.opengis.net/gml" xmlns:xlink="http://www.w3.org/1999/xlink"`;

function ring(pos: string, v3: boolean): string {
  return v3
    ? `<gml:Ring><gml:curveMember><gml:Curve><gml:segments><gml:LineStringSegment><gml:posList srsDimension="3">${pos}</gml:posList></gml:LineStringSegment></gml:segments></gml:Curve></gml:curveMember></gml:Ring>`
    : `<gml:LinearRing><gml:posList srsDimension="3">${pos}</gml:posList></gml:LinearRing>`;
}
const polygon = (id: string, outer: string, holes: string[], v3: boolean): string =>
  `<gml:Polygon gml:id="${id}"><gml:exterior>${ring(outer, v3)}</gml:exterior>${holes.map((h) => `<gml:interior>${ring(h, v3)}</gml:interior>`).join("")}</gml:Polygon>`;
const member = (p: string): string => `<gml:surfaceMember>${p}</gml:surfaceMember>`;

function house(v: string, v3: boolean, srs = "urn:ogc:def:crs,crs:EPSG::25832", offset = [0, 0]): string {
  const [ox, oy] = offset;
  const shift = (pos: string): string => {
    const n = pos.trim().split(/\s+/).map(Number);
    const out: number[] = [];
    for (let i = 0; i < n.length; i += 3) out.push(n[i] + ox, n[i + 1] + oy, n[i + 2]);
    return out.join(" ");
  };
  const ground = shift("0 0 0 0 8 0 10 8 0 10 0 0 0 0 0");
  const roof = shift("0 0 6 10 0 6 10 8 6 0 8 6 0 0 6");
  const south = shift("0 0 0 10 0 0 10 0 6 0 0 6 0 0 0");
  const hole = shift("3 0 2 3 0 4 5 0 4 5 0 2 3 0 2");
  const east = shift("10 0 0 10 8 0 10 8 6 10 0 6 10 0 0");
  const north = shift("0 8 0 0 8 6 10 8 6 10 8 0 0 8 0");
  return `<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel ${NS(v)} srsName="${srs}">
<core:cityObjectMember>
<bldg:Building gml:id="B1">
  <gml:name>House</gml:name>
  <bldg:boundedBy><bldg:GroundSurface><bldg:lod2MultiSurface><gml:MultiSurface>${member(polygon("G1", ground, [], v3))}</gml:MultiSurface></bldg:lod2MultiSurface></bldg:GroundSurface></bldg:boundedBy>
  <bldg:boundedBy><bldg:RoofSurface><bldg:lod2MultiSurface><gml:MultiSurface>${member(polygon("R1", roof, [], v3))}</gml:MultiSurface></bldg:lod2MultiSurface></bldg:RoofSurface></bldg:boundedBy>
  <bldg:boundedBy><bldg:WallSurface><bldg:lod2MultiSurface><gml:MultiSurface>${member(polygon("W1", south, [hole], v3))}</gml:MultiSurface></bldg:lod2MultiSurface></bldg:WallSurface></bldg:boundedBy>
  <bldg:boundedBy><bldg:WallSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember xlink:href="#E1"/></gml:MultiSurface></bldg:lod2MultiSurface></bldg:WallSurface></bldg:boundedBy>
  <bldg:lod2Solid><gml:Solid><gml:exterior><gml:CompositeSurface>${member(polygon("E1", east, [], v3))}${member(polygon("N1", north, [], v3))}</gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod2Solid>
  <app:appearance><app:Appearance><app:surfaceDataMember><app:X3DMaterial><app:diffuseColor>1 0 0</app:diffuseColor><app:target uri="#R1"/></app:X3DMaterial></app:surfaceDataMember></app:Appearance></app:appearance>
</bldg:Building>
</core:cityObjectMember>
</core:CityModel>`;
}

function wallWithOpening(window: string | null): string {
  const wall = "0 0 0 10 0 0 10 0 3 0 0 3 0 0 0";
  const members = (window ?? "").split("|").map((pos) => `<gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">${pos}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember>`).join("");
  const win = window ? `<bldg:opening><bldg:Window gml:id="WIN"><bldg:lod3MultiSurface><gml:MultiSurface>${members}</gml:MultiSurface></bldg:lod3MultiSurface></bldg:Window></bldg:opening>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:gml="http://www.opengis.net/gml">
<core:cityObjectMember><bldg:Building gml:id="B">
<bldg:boundedBy><bldg:WallSurface gml:id="W"><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">${wall}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface>${win}</bldg:WallSurface></bldg:boundedBy>
</bldg:Building></core:cityObjectMember>
</core:CityModel>`;
}

const square = (z: number): string => `<gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>0 0 ${z} 1 0 ${z} 1 1 ${z} 0 1 ${z} 0 0 ${z}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>`;

const FIXED: string[] = [
  house("1.0", false),
  house("2.0", false),
  house("3.0", true),
  house("2.0", false, "urn:ogc:def:crs,crs:EPSG::25832", [512345.6, 5812345.2]),
  house("2.0", false, "urn:ogc:def:crs:EPSG::2277 ft"),
  house("2.0", false, "EPSG:4326"),
  house("2.0", false, ""),
  house("2.0", false, "no crs here"),
  `<?xml version="1.0"?>
<core:CityModel ${NS("2.0")}>
<core:cityObjectMember><bldg:Building gml:id="B2"><bldg:lod0FootPrint><gml:MultiSurface><gml:surfaceMember><gml:OrientableSurface orientation="-"><gml:Polygon gml:id="F1"><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">0 0 0 1 0 0 0 1 0 0 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:OrientableSurface></gml:surfaceMember></gml:MultiSurface></bldg:lod0FootPrint></bldg:Building></core:cityObjectMember>
</core:CityModel>`,
  `<?xml version="1.0"?>
<core:CityModel ${NS("2.0")}>
<core:cityObjectMember><dem:ReliefFeature xmlns:dem="http://www.opengis.net/citygml/relief/2.0" gml:id="T1"><gml:name>Terrain</gml:name>
<dem:lod2 xmlns:dem="http://www.opengis.net/citygml/relief/2.0"><dem:TINRelief><dem:tin><gml:TriangulatedSurface><gml:trianglePatches>
<gml:Triangle><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">0 0 1 10 0 1 0 10 2 0 0 1</gml:posList></gml:LinearRing></gml:exterior></gml:Triangle>
<gml:Triangle><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">10 0 1 10 10 3 0 10 2 10 0 1</gml:posList></gml:LinearRing></gml:exterior></gml:Triangle>
</gml:trianglePatches></gml:TriangulatedSurface></dem:tin></dem:TINRelief></dem:lod2></dem:ReliefFeature></core:cityObjectMember></core:CityModel>`,
  `<?xml version="1.0"?>
<core:CityModel ${NS("2.0")}>
<core:cityObjectMember><frn:CityFurniture xmlns:frn="http://www.opengis.net/citygml/cityfurniture/2.0" gml:id="S1"><gml:name>Sign</gml:name>
<frn:lod1ImplicitRepresentation><core:ImplicitGeometry>
<core:transformationMatrix>1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1</core:transformationMatrix>
<core:referencePoint><gml:Point><gml:pos>100 200 0</gml:pos></gml:Point></core:referencePoint>
<core:relativeGMLGeometry><gml:MultiSurface><gml:surfaceMember><gml:Polygon gml:id="SQ"><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">0 0 0 1 0 0 1 1 0 0 1 0 0 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></core:relativeGMLGeometry>
</core:ImplicitGeometry></frn:lod1ImplicitRepresentation>
<frn:lod0Point><gml:Point><gml:pos>5 6 1</gml:pos></gml:Point></frn:lod0Point>
<frn:lod0Curve><gml:LineString><gml:posList srsDimension="3">0 0 0 1 1 0</gml:posList></gml:LineString></frn:lod0Curve>
</frn:CityFurniture></core:cityObjectMember></core:CityModel>`,
  `<?xml version="1.0"?>
<core:CityModel ${NS("2.0")} srsName="http://www.opengis.net/def/crs/EPSG/0/6697">
<core:cityObjectMember><bldg:Building gml:id="G1"><bldg:boundedBy><bldg:GroundSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon gml:id="GG"><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">52 13 0 52 13.001 0 52.001 13.001 0 52.001 13 0 52 13 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:GroundSurface></bldg:boundedBy></bldg:Building></core:cityObjectMember></core:CityModel>`,
  `{"type":"CityJSON","version":"2.0"}`,
  `<?xml version="1.0"?><gml:FeatureCollection xmlns:gml="x"/>`,
  wallWithOpening("2 0 1 4 0 1 4 0 2 2 0 2 2 0 1"),
  wallWithOpening("2 0.1 1 4 0.1 1 4 0.1 2 2 0.1 2 2 0.1 1"),
  wallWithOpening("2 1 1 4 1 1 4 1 2 2 1 2 2 1 1"),
  wallWithOpening("9 0 1 11 0 1 11 0 2 9 0 2 9 0 1"),
  wallWithOpening(null),
  wallWithOpening(
    [
      "2 0 1 4 0 1 4 0 2 2 0 2 2 0 1",
      "2 0.1 1 2 0.1 2 4 0.1 2 4 0.1 1 2 0.1 1",
      "2 0 1 2 0.1 1 4 0.1 1 4 0 1 2 0 1",
      "2 0 2 4 0 2 4 0.1 2 2 0.1 2 2 0 2",
      "2 0 1 2 0 2 2 0.1 2 2 0.1 1 2 0 1",
      "4 0 1 4 0.1 1 4 0.1 2 4 0 2 4 0 1",
    ].join("|"),
  ),
  `<?xml version="1.0"?>
<CityModel xmlns="http://www.opengis.net/citygml/2.0" xmlns:gml="http://www.opengis.net/gml" xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:gen="http://www.opengis.net/citygml/generics/2.0" xmlns:xAL="urn:oasis:names:tc:ciq:xsdschema:xAL:2.0">
<cityObjectMember><bldg:Building gml:id="B1"><gml:name>House</gml:name>
<gen:stringAttribute name="parcel"><gen:value>0042</gen:value></gen:stringAttribute>
<gen:intAttribute name="floors"><gen:value>3</gen:value></gen:intAttribute>
<gen:genericAttributeSet name="survey"><gen:doubleAttribute name="error"><gen:value>0.25</gen:value></gen:doubleAttribute></gen:genericAttributeSet>
<bldg:function codeSpace="x">1000</bldg:function><bldg:yearOfConstruction>1929</bldg:yearOfConstruction><bldg:measuredHeight uom="urn:adv:uom:m">9.5</bldg:measuredHeight>
<bldg:lod1Solid><gml:Solid><gml:exterior><gml:CompositeSurface><gml:surfaceMember>${square(0)}</gml:surfaceMember></gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod1Solid>
<bldg:address><Address><xalAddress><xAL:AddressDetails><xAL:Country><xAL:CountryName>Testland</xAL:CountryName><xAL:Locality><xAL:PostalCode><xAL:PostalCodeNumber>01234</xAL:PostalCodeNumber></xAL:PostalCode></xAL:Locality></xAL:Country></xAL:AddressDetails></xalAddress></Address></bldg:address>
</bldg:Building></cityObjectMember></CityModel>`,
  `<?xml version="1.0"?>
<CityModel xmlns="http://www.opengis.net/citygml/3.0" xmlns:core="http://www.opengis.net/citygml/3.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:bldg="http://www.opengis.net/citygml/building/3.0" xmlns:gen="http://www.opengis.net/citygml/generics/3.0" xmlns:con="http://www.opengis.net/citygml/construction/3.0">
<cityObjectMember><bldg:Building gml:id="B3">
<core:genericAttribute><gen:StringAttribute><gen:name>owner</gen:name><gen:value>city</gen:value></gen:StringAttribute></core:genericAttribute>
<core:genericAttribute><gen:MeasureAttribute><gen:name>depth</gen:name><gen:value uom="m">2.5</gen:value></gen:MeasureAttribute></core:genericAttribute>
<con:height><con:Height><con:highReference>highestRoofEdge</con:highReference><con:status>measured</con:status><con:value uom="m">11</con:value></con:Height></con:height>
<core:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember>${square(0)}</gml:surfaceMember></gml:MultiSurface></core:lod2MultiSurface>
<bldg:storeysAboveGround>5</bldg:storeysAboveGround>
</bldg:Building></cityObjectMember></CityModel>`,
];
for (const [i, t] of FIXED.entries()) compare(t, `fixed ${i}`);
check(!firstDiff, `the check's own buildings read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ----------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;

/** a coordinate as text: usually a number, sometimes a form Number reads differently, sometimes not a number */
const fmt = (x: number): string => pick([() => String(Math.round(x * 1000) / 1000), () => x.toFixed(int(4)), () => String(x), () => pick(["-0", "1e2", ".5", "+3", "0x1F", "NaN", "Infinity", "abc", "1,5", "1_0"])])();
type P3 = [number, number, number];
const add = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const posText = (pts: P3[], close: boolean): string => {
  const list = close ? [...pts, pts[0]] : pts;
  return list.map((p) => p.map(fmt).join(" ")).join(pick([" ", "  ", "\n", "\t "]));
};
function rect(o: P3, u: P3, v: P3): P3[] {
  return [o, add(o, u), add(add(o, u), v), add(o, v)];
}
const scaled = (f: number): P3 => [f * (int(9) + 1), f * (int(5) - 2), f * (int(7) - 3)];

const CLASSES = ["Building", "Building", "BuildingPart", "Room", "Bridge", "Tunnel", "Road", "WaterBody", "SolitaryVegetationObject", "GenericCityObject", "CityFurniture", "ReliefFeature", "LandUse", "TransportationComplex", "UnknownClass", "HollowSpace"];
const SURFACES = ["WallSurface", "WallSurface", "RoofSurface", "GroundSurface", "ClosureSurface", "OuterCeilingSurface", "InteriorWallSurface", "FloorSurface", "WaterSurface", "TrafficArea"];
const DIMS = ["3", "3", "3", "2", "-1", "0", "abc", "1.5", "", "Infinity", "4"];
const SRS = ["urn:ogc:def:crs,crs:EPSG::25832", "EPSG:28992", "urn:ogc:def:crs:EPSG::2277 ft", "http://www.opengis.net/def/crs/EPSG/0/6697", "EPSG:4326", "EPSG:4979", "EPSG:7415", "EPSG::5555/", "ft", "metres", "", "EPSG:123 feet", "EPSG:12345 foot", "urn:ogc:def:crs:EPSG:6.6:4326", "ftus EPSG:2249"];
const COLOURS = ["1 0 0", "0.2 0.4 0.6", "0 0", "0.1 0.2 0.3 0.4", "x y z", "", "-0 0 1"];

/** one city object with its surfaces, openings, implicit geometry and attributes */
function objectXml(v3: boolean, id: string, cls: string, dim: string, refs: string[], depth: number): string {
  const kids: string[] = [];
  const name = chance(0.6) ? `<gml:name>${pick(["House", "  Spaced  ", "Ärger", "", "a&amp;b", "Block 2"])}</gml:name>` : "";
  const attrs: string[] = [];
  if (chance(0.5)) attrs.push(`<gen:stringAttribute name="${pick(["parcel", "owner", "parcel", "zone code"])}"><gen:value>${pick(["0042", "text", " spaced ", "7"])}</gen:value></gen:stringAttribute>`);
  if (chance(0.4)) attrs.push(`<gen:intAttribute name="floors"><gen:value>${pick(["3", "05", "-2", "x"])}</gen:value></gen:intAttribute>`);
  if (chance(0.3)) attrs.push(`<gen:doubleAttribute name="err"><gen:value>${pick(["0.25", "1e3", "NaN"])}</gen:value></gen:doubleAttribute>`);
  if (chance(0.3)) attrs.push(`<gen:genericAttributeSet name="${pick(["survey", ""])}"><gen:dateAttribute name="when"><gen:value>2020-01-01</gen:value></gen:dateAttribute></gen:genericAttributeSet>`);
  if (chance(0.4)) attrs.push(`<bldg:class codeSpace="x">${pick(["1000", "2"])}</bldg:class>`);
  if (chance(0.4)) attrs.push(`<bldg:measuredHeight uom="${pick(["urn:adv:uom:m", "#m", "m", ""])}">${pick(["9.5", "10", "0012", "abc"])}</bldg:measuredHeight>`);
  if (chance(0.3)) attrs.push(`<bldg:storeysAboveGround>${pick(["5", "true", "1.5e2", "x"])}</bldg:storeysAboveGround>`);
  if (chance(0.3)) attrs.push(`<bldg:yearOfConstruction>${pick(["1929", "1929", "0"])}</bldg:yearOfConstruction>`);
  if (chance(0.25)) attrs.push(`<bldg:adr><Addr><city>Lo</city><no>12</no></Addr></bldg:adr>`);
  if (chance(0.2)) attrs.push(`<bldg:creationDate>2020-01-01</bldg:creationDate><bldg:flag>true</bldg:flag>`);
  if (chance(0.2)) attrs.push(`<bldg:nums>1</bldg:nums><bldg:nums>2</bldg:nums>`);
  kids.push(...attrs);
  const nSurf = int(5);
  const surfaceIds: string[] = [];
  for (let s = 0; s < nSurf; s++) {
    const kind = pick(SURFACES);
    const sid = `${id}-s${s}`;
    surfaceIds.push(sid);
    const members: string[] = [];
    const nPoly = 1 + int(3);
    for (let p = 0; p < nPoly; p++) {
      const pid = `${id}-p${s}-${p}`;
      refs.push(pid);
      const o = scaled(1);
      const u: P3 = pick([[4, 0, 0], [0, 3, 0], [2, 0, 0], [0, 0, 1], [-3, 0, 0]]);
      const w: P3 = pick([[0, 0, 3], [0, 4, 0], [0, 0, 2], [5, 5, 0], [0, 0, 0]]);
      const outer = rect(o, u, w);
      const holes: string[] = [];
      if (chance(0.2)) holes.push(posText(rect(add(o, [1, 0, 1]), [1, 0, 0], [0, 0, 1]), true));
      const flat = chance(0.3);
      const pts = flat ? outer.map((p) => [p[0], p[1], 0] as P3) : outer;
      const outerText = posText(pts, chance(0.5));
      let poly = polygon(pid, outerText, holes, v3);
      if (chance(0.05)) poly = `<gml:Polygon><gml:exterior>${ring("0 0 0 1 1 1", v3)}</gml:exterior></gml:Polygon>`;
      if (chance(0.04)) poly = `<gml:Polygon gml:id="${pid}"><gml:exterior>${ring("", v3)}</gml:exterior></gml:Polygon>`;
      if (chance(0.03)) poly = `<gml:Triangle gml:id="${pid}"><gml:exterior><gml:LinearRing><gml:posList>0 0 0 2 0 0 4 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Triangle>`;
      let mem: string;
      const r = rand();
      if (r < 0.08) mem = `<gml:surfaceMember xlink:href="#${pick([pid, "nope", refs[0] ?? pid])}"/>`;
      else if (r < 0.16) mem = `<gml:surfaceMember><gml:OrientableSurface orientation="-">${poly}</gml:OrientableSurface></gml:surfaceMember>`;
      else if (r < 0.2) mem = `<gml:surfaceMember><gml:OrientableSurface orientation="+">${poly}</gml:OrientableSurface></gml:surfaceMember>`;
      else mem = member(poly);
      members.push(mem);
      if (chance(0.2)) {
        // a window in the wall: the same plane (its y, or its z) as the polygon, sometimes off it
        const inner = rect(add(o, [1, 0, 1]), [1, 0, 0], [0, 0, 1]).map((q) => (chance(0.2) ? [q[0], q[1] + 1, q[2]] : q) as P3);
        const wpos = posText(inner, true);
        const winPolys = polygon(`${pid}-w`, wpos, [], v3);
        const wtag = pick(["Window", "Window", "Door"]);
        if (chance(0.5)) kids.push(`<bldg:opening><bldg:${wtag} gml:id="${pid}-wo"><bldg:lod3MultiSurface><gml:MultiSurface>${member(winPolys)}</gml:MultiSurface></bldg:lod3MultiSurface></bldg:${wtag}></bldg:opening>`);
        else members.push(`<${wtag === "Window" ? "bldg:Window" : "bldg:Door"} gml:id="${pid}-wd"><bldg:lod3MultiSurface><gml:MultiSurface>${member(winPolys)}</gml:MultiSurface></bldg:lod3MultiSurface></${wtag === "Window" ? "bldg:Window" : "bldg:Door"}>`);
      }
    }
    const style = rand();
    if (style < 0.45) kids.push(`<bldg:boundedBy><bldg:${kind} gml:id="${sid}"><bldg:lod2MultiSurface><gml:MultiSurface>${members.join("")}</gml:MultiSurface></bldg:lod2MultiSurface></bldg:${kind}></bldg:boundedBy>`);
    else if (style < 0.7) kids.push(`<bldg:lod2Solid><gml:Solid><gml:exterior><gml:CompositeSurface>${members.join("")}</gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod2Solid>`);
    else if (style < 0.85) kids.push(`<bldg:boundedBy><bldg:${kind} gml:id="${sid}">${members.join("")}</bldg:${kind}></bldg:boundedBy>`);
    else kids.push(`<bldg:lod1Solid><gml:Solid><gml:exterior><gml:CompositeSurface>${members.join("")}</gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod1Solid>`);
  }
  if (chance(0.25)) {
    const o = scaled(1);
    kids.push(`<frn:lod1ImplicitRepresentation><core:ImplicitGeometry>${chance(0.8) ? `<core:transformationMatrix>${Array.from({ length: chance(0.9) ? 16 : 15 }, (_, i) => (i % 5 === 0 ? "1" : "0")).join(" ")}</core:transformationMatrix>` : ""}${chance(0.8) ? `<core:referencePoint><gml:Point><gml:pos>${o.join(" ")}</gml:pos></gml:Point></core:referencePoint>` : ""}${chance(0.8) ? `<core:relativeGMLGeometry>${member(polygon(`${id}-im`, posText(rect([0, 0, 0], [1, 0, 0], [0, 1, 0]), true), [], v3))}</core:relativeGMLGeometry>` : `<core:libraryObject xlink:href="#x"/>`}</core:ImplicitGeometry></frn:lod1ImplicitRepresentation>`);
  }
  if (chance(0.25)) kids.push(`<frn:lod0Point><gml:Point><gml:pos>${fmt(3)} ${fmt(4)} ${fmt(1)}</gml:pos></gml:Point></frn:lod0Point>`);
  if (chance(0.25)) kids.push(`<frn:lod0Curve><gml:LineString><gml:posList srsDimension="${dim}">${posText([[0, 0, 0], [2, 1, 0], [3, 3, 1]], false)}</gml:posList></gml:LineString></frn:lod0Curve>`);
  if (chance(0.2)) kids.push(`<gml:Point><gml:pos srsDimension="2">1 2</gml:pos></gml:Point>`);
  if (depth < 2 && chance(0.3)) {
    const sub = `${id}-b`;
    kids.push(`<bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="${sub}">${objectXml(v3, sub, "BuildingPart", dim, refs, depth + 1)}</bldg:BuildingPart></bldg:consistsOfBuildingPart>`);
  }
  if (chance(0.25)) kids.push(`<core:cityObjectMember><bldg:Building gml:id="${id}-x">${objectXml(v3, `${id}-x`, "Building", dim, refs, depth + 1)}</bldg:Building></core:cityObjectMember>`);
  if (chance(0.15)) {
    const rr = chance(0.5) ? "<gml:Ring></gml:Ring>" : "";
    kids.push(rr);
  }
  if (surfaceIds.length && chance(0.4)) {
    const colours = COLOURS.map((c) => `<app:surfaceDataMember><app:X3DMaterial><app:diffuseColor>${c}</app:diffuseColor><app:target uri="#${pick([...refs, ...surfaceIds, "zz"])}"/></app:X3DMaterial></app:surfaceDataMember>`);
    kids.push(`<app:appearance><app:Appearance>${colours.slice(0, 1 + int(4)).join("")}</app:Appearance></app:appearance>`);
  }
  void cls;
  return `${name}${kids.join("\n")}`;
}

/** a whole CityGML file of made-up buildings */
function madeUp(): string {
  const v = pick(["1.0", "2.0", "3.0"]);
  const v3 = v === "3.0" ? chance(0.7) : chance(0.2);
  const srs = pick(SRS);
  const dim = pick(DIMS);
  const head = `<?xml version="1.0" encoding="UTF-8"?>\n<core:CityModel ${NS(v)}${chance(0.9) ? ` srsName="${srs}"` : ""}${chance(0.05) ? ` xmlns:gen="http://www.opengis.net/citygml/generics/${v}" xmlns:frn="http://www.opengis.net/citygml/cityfurniture/${v}" xmlns:dem="x"` : ` xmlns:gen="http://www.opengis.net/citygml/generics/${v}" xmlns:frn="http://www.opengis.net/citygml/cityfurniture/${v}" xmlns:core2="http://www.opengis.net/citygml/${v}"`}>\n`;
  const env = chance(0.5) ? `<gml:boundedBy><gml:Envelope srsName="${srs}" srsDimension="${dim}"><gml:lowerCorner>0 0 0</gml:lowerCorner><gml:upperCorner>10 10 10</gml:upperCorner></gml:Envelope></gml:boundedBy>` : "";
  const members: string[] = [];
  const nObj = 1 + int(4);
  const refs: string[] = [];
  for (let i = 0; i < nObj; i++) {
    const cls = pick(CLASSES);
    const id = `O${i}`;
    const body = objectXml(v3, id, cls, dim, refs, 0);
    if (chance(0.1)) members.push(`<core:cityObjectMember><core:CityObjectGroup gml:id="G${i}"><core:groupMember><bldg:Building gml:id="${id}">${body}</bldg:Building></core:groupMember></core:CityObjectGroup></core:cityObjectMember>`);
    else members.push(`<core:cityObjectMember><bldg:${cls} gml:id="${id}">${body}</bldg:${cls}></core:cityObjectMember>`);
  }
  if (chance(0.1)) members.push(`<core:cityObjectMember><bldg:Building gml:id="B${int(9)}">junk<unclosed></core:cityObjectMember>`);
  return `${head}${env}${members.join("\n")}\n</core:CityModel>`;
}

const MADE_UP = Number(process.env.CITYGML_WASM_FILES ?? 1500);
let made = 0;
let t0 = performance.now();
for (let i = 0; i < MADE_UP; i++) {
  const text = madeUp();
  compare(text, `made-up ${i}`);
  made++;
  // the same file cut short, and scrambled
  compare(text.slice(0, Math.floor(rand() * text.length)), `cut ${i}`);
  const at = int(text.length);
  const scrambled = text.slice(0, at) + pick(["<", ">", "&", "\"", "/", " ", "0", "-", "+", "e", ".", "?", "\n", "x", "#", "&#xD800;", "&#x41;", "&bad;"]) + text.slice(at + 1);
  compare(scrambled, `scrambled ${i}`);
}
console.log(`  outcomes over ${compared} reads: ${outcome.models} models (${outcome.parts} parts, ${outcome.faces} triangles, ${outcome.points} points, ${outcome.lines} lines, ${outcome.skipped} skipped), ${outcome.errors} refused`);
check(!firstDiff, `made-up files: ${made} files, each whole, cut and scrambled (${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s)${firstDiff ? `\n     first difference, ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the public samples ------------------------------------------------------------------------------------------

const samples = process.env.CITYGML_SAMPLES ?? join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "citygml");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(gml|xml|citygml)$/i.test(name) ? [p] : [];
  });
let sampleCount = 0;
try {
  for (const file of walk(samples)) {
    const name = relative(samples, file);
    const text = readFileSync(file, "utf8");
    compare(text, `sample ${name}`);
    sampleCount++;
  }
  check(!firstDiff, `public samples in ${samples}: ${sampleCount} files read the same${firstDiff ? `\n     ${firstDiff}` : ""}`);
} catch (e) {
  check(false, `the samples folder ${samples} could not be walked: ${(e as Error).message}`);
}
firstDiff = "";

// ---- one big file, timed (each run alone) -------------------------------------------------------------------------

function bigFile(n: number): string {
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 100) * 12;
    const y = Math.floor(i / 100) * 12;
    const box = (o: P3): P3[] => rect(o, [10, 0, 0], [0, 8, 0]);
    const s = (kind: string, pts: P3[], id: string): string =>
      `<bldg:boundedBy><bldg:${kind} gml:id="${id}"><bldg:lod2MultiSurface><gml:MultiSurface>${member(polygon(id, posText(pts, true), [], false))}</gml:MultiSurface></bldg:lod2MultiSurface></bldg:${kind}></bldg:boundedBy>`;
    parts.push(
      `<core:cityObjectMember><bldg:Building gml:id="B${i}"><gml:name>Block ${i}</gml:name><bldg:measuredHeight uom="m">${6 + (i % 5)}</bldg:measuredHeight>` +
        s("GroundSurface", box([x, y, 0]), `g${i}`) +
        s("RoofSurface", box([x, y, 6]), `r${i}`) +
        s("WallSurface", rect([x, y, 0], [10, 0, 0], [0, 0, 6]), `w${i}`) +
        s("WallSurface", rect([x + 10, y, 0], [0, 8, 0], [0, 0, 6]), `e${i}`) +
        s("WallSurface", rect([x, y + 8, 0], [10, 0, 0], [0, 0, 6]), `n${i}`) +
        s("WallSurface", rect([x, y, 0], [0, 8, 0], [0, 0, 6]), `s${i}`) +
        `</bldg:Building></core:cityObjectMember>`,
    );
  }
  return `<?xml version="1.0"?>\n<core:CityModel ${NS("2.0")} srsName="urn:ogc:def:crs,crs:EPSG::25832">\n${parts.join("\n")}\n</core:CityModel>`;
}
const BIG = bigFile(Number(process.env.CITYGML_BIG ?? 40000));
console.log(`big file: ${(BIG.length / 1e6).toFixed(1)} MB of CityGML, 40,000 buildings in the default run`);
let tsModel: MeshModel | undefined;
{
  const t = performance.now();
  tsModel = parseCityGmlTs(BIG);
  console.log(`  read.ts:       ${(performance.now() - t).toFixed(0)} ms`);
}
let rustModel: unknown;
{
  const t = performance.now();
  rustModel = wasm.strict(0, [BIG]);
  console.log(`  citygml.wasm:  ${(performance.now() - t).toFixed(0)} ms`);
}
const bigDiff = differ(rustModel, tsModel);
check(!bigDiff, `the big file reads the same${bigDiff ? `: ${bigDiff}` : ""}`);

// ---- routing: index.ts's parseCityGml gives read.ts's model with the module off --------------------------------------

await wasm.use(null);
const routedText = house("2.0", false);
check(wasm.call(0, [routedText]) === NO_WASM, "with the module off, the slot gives NO_WASM");
check(!differ(parseCityGml(routedText), parseCityGmlTs(routedText)), "with the module off, index.ts's parseCityGml gives read.ts's model");
check(!firstDiff, "every comparison in this run agreed");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
