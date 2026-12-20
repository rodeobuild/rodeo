// Checks the gbXML reader under Node. Run from web/:
//   npx tsx packages/gbxml/src/gbxml.check.ts
// With GBXML_SAMPLES set to a folder, it also walks every .xml, .gbxml and .gbXML file in it (recursively) and prints
// one row per file: version, length unit, spaces, surfaces by type, openings, triangles, what was skipped, and two
// cross-checks made from the file's own numbers: each space's Area against the floor of its ShellGeometry, and each
// opening's triangulated area against its own Width times Height (rectangles only). The cross-checks read the XML
// with xml.ts, not with the reader, so they are a second reading. The buildings below are written here in code: a
// two-space building with a window cut from a wall, a rectangular surface and an opening given as a rectangle in its
// surface's own axes, a feet file, a construction with layers and its window type, UTF-16, and the files that must
// be refused or read with a skip.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { decodeGbXml, parseGbXml } from "./read.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { parseXml, type XmlNode } from "@rodeo.build/codecs";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** The area of a part's triangles, in the file's squared units (or mm² where the part holds mm). */
function areaOf(p: MeshPart | undefined): number {
  let total = 0;
  for (const f of facesOfMaybe(p) ?? []) {
    for (let t = 0; t + 8 < f.length; t += 9) {
      const ax = f[t + 3] - f[t];
      const ay = f[t + 4] - f[t + 1];
      const az = f[t + 5] - f[t + 2];
      const bx = f[t + 6] - f[t];
      const by = f[t + 7] - f[t + 1];
      const bz = f[t + 8] - f[t + 2];
      total += 0.5 * Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
    }
  }
  return total;
}

/** The number a part's property set gives under this name, or undefined. */
function propOf(p: MeshPart | undefined, set: string, name: string): string | number | boolean | undefined {
  const sets = (p?.extras as { ifc?: { psets?: Record<string, { name: string; value: string | number | boolean }[]> } } | undefined)?.ifc?.psets;
  return sets?.[set]?.find((x) => x.name === name)?.value;
}

const byName = (f: MeshFile, name: string): MeshPart | undefined => f.parts.find((p) => p.name === name);

// ---- a small gbXML in code -------------------------------------------------------------------------------------

/** A rectangle wall as a PolyLoop, its points in order (x y z triples). */
function loop(pts: number[][]): string {
  return `<PolyLoop>${pts.map((p) => `<CartesianPoint><Coordinate>${p[0]}</Coordinate><Coordinate>${p[1]}</Coordinate><Coordinate>${p[2]}</Coordinate></CartesianPoint>`).join("")}</PolyLoop>`;
}

/** A surface's rectangular geometry (corner, azimuth, tilt, width, height). */
function rect(o: number[], az: number, tilt: number, w: number, h: number): string {
  return `<RectangularGeometry><Azimuth>${az}</Azimuth><CartesianPoint><Coordinate>${o[0]}</Coordinate><Coordinate>${o[1]}</Coordinate><Coordinate>${o[2]}</Coordinate></CartesianPoint><Tilt>${tilt}</Tilt><Height>${h}</Height><Width>${w}</Width></RectangularGeometry>`;
}

/**
 * Two rooms side by side, 10 by 8 m each, 3 m high. The south wall of room A is 10 m by 3 m with a 2 m by 1 m window
 * cut in it (planar); the wall between A and B is interior; room A's roof is a rectangle given by its corner (the
 * rectangular geometry only, a roof sloping 30 degrees to the south); a shade is a free-standing panel; and room A's south wall takes a construction of two layers.
 */
const TWO_ROOMS = `<?xml version="1.0" encoding="UTF-8"?>
<gbXML xmlns="http://www.gbxml.org/schema" lengthUnit="Meters" areaUnit="SquareMeters" volumeUnit="CubicMeters" temperatureUnit="C" useSIUnitsForResults="true" version="6.01">
<Campus id="c1">
<Name>Test campus</Name>
<Location><Name>Testville</Name><Latitude>51.5</Latitude><Longitude>-0.1</Longitude><Elevation>10</Elevation></Location>
<Building id="b1" buildingType="Office">
<Name>Test building</Name>
<Area>60</Area>
<Space id="s1" zoneIdRef="z1" buildingStoreyIdRef="st1"><Name>Room A</Name><Area>60</Area><Volume>180</Volume>
<ShellGeometry id="sg1"><ClosedShell><PolyLoop><CartesianPoint><Coordinate>0</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>10</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>10</Coordinate><Coordinate>6</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>0</Coordinate><Coordinate>6</Coordinate><Coordinate>0</Coordinate></CartesianPoint></PolyLoop></ClosedShell></ShellGeometry>
</Space>
<Space id="s2" zoneIdRef="z2" buildingStoreyIdRef="st1"><Name>Room B</Name><Area>48</Area><Volume>144</Volume></Space>
</Building>
<BuildingStorey id="st1"><Name>Ground</Name><Level>0</Level></BuildingStorey>
<Surface id="w1" surfaceType="ExteriorWall" constructionIdRef="k1">
<Name>South wall</Name>
<AdjacentSpaceId spaceIdRef="s1"/>
<PlanarGeometry>${loop([[0, 0, 0], [10, 0, 0], [10, 0, 3], [0, 0, 3], [0, 0, 0]])}</PlanarGeometry>
<Opening id="op1" openingType="OperableWindow" windowTypeIdRef="wt1">
<Name>Window 1</Name>
<PlanarGeometry>${loop([[3, 0, 1], [5, 0, 1], [5, 0, 2], [3, 0, 2], [3, 0, 1]])}</PlanarGeometry>
</Opening>
</Surface>
<Surface id="iw1" surfaceType="InteriorWall">
<Name>Party wall</Name>
<AdjacentSpaceId spaceIdRef="s1"/>
<AdjacentSpaceId spaceIdRef="s2"/>
<PlanarGeometry>${loop([[10, 0, 0], [10, 6, 0], [10, 6, 3], [10, 0, 3], [10, 0, 0]])}</PlanarGeometry>
</Surface>
<Surface id="r1" surfaceType="Roof">
<Name>Roof A</Name>
<AdjacentSpaceId spaceIdRef="s1"/>
${rect([0, 0, 3], 180, 30, 10, 6)}
</Surface>
<Surface id="sh1" surfaceType="Shade">
<Name>Canopy</Name>
${rect([-2, 0, 3], 0, 90, 4, 1)}
</Surface>
<Construction id="k1"><Name>Cavity wall</Name><LayerId layerIdRef="l1"/><LayerId layerIdRef="l2"/><U-value>0.35</U-value></Construction>
<Layer id="l1"><MaterialId materialIdRef="m1"/></Layer>
<Layer id="l2"><MaterialId materialIdRef="m2"/></Layer>
<Material id="m1"><Name>Brick</Name><Thickness>0.1</Thickness><Conductivity>0.8</Conductivity><Density>1800</Density><SpecificHeat>840</SpecificHeat><R-value>0.12</R-value></Material>
<Material id="m2"><Name>Insulation</Name><Thickness>0.05</Thickness><Conductivity>0.04</Conductivity><Density>30</Density><SpecificHeat>1400</SpecificHeat><R-value>1.25</R-value></Material>
<WindowType id="wt1"><Name>Double glazed</Name><U-value>1.6</U-value><SolarHeatGainCoeff>0.4</SolarHeatGainCoeff><Transmittance>0.5</Transmittance><Glaze/></WindowType>
<Zone id="z1"><Name>Zone A</Name></Zone>
<Zone id="z2"><Name>Zone B</Name></Zone>
<Schedule id="sch1"><Name>Occupancy</Name></Schedule>
<DocumentHistory><ProgramInfo id="p1"><CompanyName>Test</CompanyName></ProgramInfo></DocumentHistory>
</Campus>
</gbXML>`;

/** The same building in feet (10 ft by 8 ft wall, 1 ft by 2 ft window cut in it). */
const FEET = `<gbXML lengthUnit="Feet" areaUnit="SquareFeet" volumeUnit="CubicFeet" version="5.10" xmlns="http://www.gbxml.org/schema">
<Campus id="c1"><Building id="b1"><Space id="s1"><Name>Room</Name></Space></Building>
<Surface id="w1" surfaceType="ExteriorWall" constructionIdRef="k1"><AdjacentSpaceId spaceIdRef="s1"/>
${rect([0, 0, 0], 0, 90, 10, 8)}
<PlanarGeometry>${loop([[0, 0, 0], [10, 0, 0], [10, 0, 8], [0, 0, 8], [0, 0, 0]])}</PlanarGeometry>
<Opening id="op1" openingType="FixedWindow"><PlanarGeometry>${loop([[2, 0, 2], [3, 0, 2], [3, 0, 4], [2, 0, 4], [2, 0, 2]])}</PlanarGeometry></Opening>
</Surface>
<Construction id="k1"><Name>Frame</Name></Construction>
</Campus></gbXML>`;

// ---- the checks ------------------------------------------------------------------------------------------------

{
  const f = parseGbXml(TWO_ROOMS);
  check(f.frame?.mm === 1000 && f.frame?.yUp === false, "metres: frame is 1000 mm per unit, z up");
  check(f.title === "Test campus", "the campus's name is the model's title");
  check(f.warnings?.some((w) => w.startsWith("gbXML 6.01")) === true, "the version is in the warnings");

  const wall = byName(f, "South wall");
  check(!!wall && near(areaOf(wall), 30 - 2), `the wall with a window cut from it is 30 - 2 m² (got ${areaOf(wall)})`);
  check(wall?.tag === "ExteriorWall", "the wall is tagged by its surfaceType");
  check(wall?.group === "Room A", "the wall is grouped by its first AdjacentSpaceId's space name");
  check(near(Number(propOf(wall, "gbXML Surface", "Area")), 28 * 1e6, 1), "the wall's Area property is its area in mm² (28 m²)");
  check(propOf(wall, "gbXML Surface", "Construction") === "Cavity wall", "the wall's Construction property names its construction");

  const win = byName(f, "Window 1");
  check(!!win && near(areaOf(win), 2), `the window is its own part of 2 m² (got ${areaOf(win)})`);
  check(win?.tag === "OperableWindow" && win.group === "Room A", "the window is tagged by openingType and grouped with its surface");
  check(propOf(win, "gbXML Window Type", "U-value") === 1.6 && propOf(win, "gbXML Window Type", "Name") === "Double glazed", "the window type's U-value and name come in as its property set");

  const party = byName(f, "Party wall");
  check(!!party && near(areaOf(party), 18) && party.tag === "InteriorWall", "the interior wall is 6 m by 3 m, tagged InteriorWall");

  const roof = byName(f, "Roof A");
  check(!!roof && near(areaOf(roof), 60) && roof.tag === "Roof", "the sloped roof from its rectangular geometry alone is 10 m by 6 m (60 m²)");
  check(byName(f, "Canopy")?.group === "Shading", "a shade with no space is grouped as Shading");
  const attrName = parseGbXml(`<gbXML lengthUnit="Meters" version="0.37"><Campus id="c"><Construction id="k" Name="Brick wall"/><Surface id="x" surfaceType="ExteriorWall" constructionIdRef="k"><PlanarGeometry>${loop([[0, 0, 0], [1, 0, 0], [1, 0, 1]])}</PlanarGeometry></Surface></Campus></gbXML>`);
  check(propOf(attrName.parts[0], "gbXML Surface", "Construction") === "Brick wall" && (attrName.parts[0].extras as { ifc: { psets: Record<string, unknown> } }).ifc.psets["gbXML Construction"] !== undefined, "a Name given as an attribute (not an element) names its construction");
  check(byName(f, "Roof A")?.group === "Room A", "a roof's group is its first AdjacentSpaceId's space");

  const cons = propOf(wall, "gbXML Construction", "Layers");
  check(cons === "Brick / Insulation", `the construction lists its layers in order (got ${cons})`);
  check(near(Number(propOf(wall, "gbXML Construction", "Thickness")), 150), "the construction's thickness is the layers' sum, in mm (150)");
  check(near(Number(propOf(wall, "gbXML Layer 1", "Thickness")), 100) && propOf(wall, "gbXML Layer 2", "R-value") === 1.25, "each layer's material comes in as its own property set, thickness in mm");
  check(f.skipped && Object.keys(f.skipped).length === 0, "a clean file skips nothing");
  check(f.warnings?.some((w) => w.startsWith("not drawn:") && w.includes("Zone") && w.includes("Schedule")) === true, "zones and schedules are counted in the warnings, not drawn");
  check(f.warnings?.some((w) => w.includes("1 building(s), 1 storey(s), 2 space(s)")) === true, "the buildings, storeys and spaces are counted in the warnings");
}

{
  // the rectangle and its opening given as the rectangle's own axes; the wall faces north (azimuth 0, tilt 90), so its
  // lower-left corner is the origin and it runs west along x
  const xml = `<gbXML lengthUnit="Meters" version="6.01" xmlns="http://www.gbxml.org/schema"><Campus id="c"><Building id="b"><Space id="s"><Name>R</Name></Space></Building>
<Surface id="w" surfaceType="ExteriorWall"><AdjacentSpaceId spaceIdRef="s"/>${rect([0, 0, 0], 0, 90, 10, 3)}
<Opening id="o" openingType="FixedWindow">${rect([1, 1, 0], 0, 90, 2, 1)}</Opening>
</Surface></Campus></gbXML>`;
  const f = parseGbXml(xml);
  const wall = byName(f, "w") ?? f.parts.find((p) => p.tag === "ExteriorWall");
  const win = f.parts.find((p) => p.tag === "FixedWindow");
  check(!!wall && near(areaOf(wall), 30 - 2), `a rectangle-only wall with a rectangle-only opening: 30 - 2 m² (got ${areaOf(wall)})`);
  check(!!win && near(areaOf(win), 2), `the opening given in its surface's axes is 2 m² (got ${areaOf(win)})`);
  const xs = wall ? facesOf(wall).flat().filter((_, i) => i % 3 === 0) : [];
  check(xs.length > 0 && Math.min(...xs) >= -10 - 1e-9 && Math.max(...xs) <= 1e-9, "the wall runs west from its corner (x from -10 to 0)");
}

{
  // a file in feet: the wall is 80 ft² less a 2 ft² window; the areas read in mm² (1 ft = 304.8 mm)
  const f = parseGbXml(FEET);
  check(f.frame?.mm === 304.8, "feet: frame is 304.8 mm per unit");
  const wall = f.parts.find((p) => p.tag === "ExteriorWall");
  check(!!wall && near(areaOf(wall), 78, 1e-6), `a 10 ft by 8 ft wall with a 1 ft by 2 ft window is 78 ft² in the model's own units (got ${areaOf(wall)})`);
  check(propOf(wall, "gbXML Surface", "Area") !== undefined && near(Number(propOf(wall, "gbXML Surface", "Area")), 78 * 304.8 * 304.8, 1), "its Area property is 78 ft² in mm²");
  check(f.warnings?.some((w) => w.startsWith("gbXML 5.10")) === true, "a 5.10 file names its version");
}

{
  // a file that says nothing of its length unit is read as metres, and the warnings say so
  const f = parseGbXml(`<gbXML version="7.03"><Campus id="c"><Building id="b"/></Campus></gbXML>`);
  check(f.frame?.mm === 1000 && (f.warnings ?? []).some((w) => w.includes("no lengthUnit")), "no lengthUnit: read as metres, and warned");
  const g = parseGbXml(`<gbXML lengthUnit="Cubits" version="7.03"><Campus id="c"/></gbXML>`);
  check(g.frame?.mm === 1000 && (g.warnings ?? []).some((w) => w.includes("Cubits")), "an unknown lengthUnit is read as metres, and warned");
  const yd = parseGbXml(`<gbXML lengthUnit="Yards" version="0.37"><Campus id="c"/></gbXML>`);
  check(yd.frame?.mm === 914.4, "yards: 914.4 mm per unit");
}

{
  // refusals
  check(throwsWith(() => parseGbXml("<html><body>hi</body></html>"), "it isn't a gbXML file: its root element is not gbXML"), "an HTML page is refused by name");
  check(throwsWith(() => parseGbXml("not xml <<<"), "it isn't a gbXML file"), "text that is not XML is refused as not gbXML");
  check(throwsWith(() => parseGbXml(""), "it isn't a gbXML file"), "an empty file is refused");
  check(throwsWith(() => parseGbXml(`<IfcProject/>`), "root element is not gbXML"), "another format's root is refused");
}

{
  // degenerate polygons and openings: each is skipped and counted, and the rest of the file still reads
  const xml = `<gbXML lengthUnit="Meters" version="7.03"><Campus id="c"><Building id="b"><Space id="s"><Name>R</Name></Space></Building>
<Surface id="good" surfaceType="ExteriorWall"><AdjacentSpaceId spaceIdRef="s"/>${loop([[0, 0, 0], [4, 0, 0], [4, 0, 2], [0, 0, 2]]).replace("<PolyLoop>", "<PlanarGeometry><PolyLoop>").replace("</PolyLoop>", "</PolyLoop></PlanarGeometry>")}
<Opening id="far" openingType="Door"><PlanarGeometry>${loop([[40, 0, 0], [41, 0, 0], [41, 0, 1], [40, 0, 1]])}</PlanarGeometry></Opening>
<Opening id="none" openingType="Window"/>
</Surface>
<Surface id="line" surfaceType="Floor"><PlanarGeometry>${loop([[0, 0, 0], [1, 0, 0], [2, 0, 0]])}</PlanarGeometry></Surface>
<Surface id="two" surfaceType="Floor"><PlanarGeometry><PolyLoop><CartesianPoint><Coordinate>0</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint><CartesianPoint><Coordinate>1</Coordinate><Coordinate>0</Coordinate><Coordinate>0</Coordinate></CartesianPoint></PolyLoop></PlanarGeometry></Surface>
<Surface id="nothing" surfaceType="Wall"/>
</Campus></gbXML>`;
  const f = parseGbXml(xml);
  check(f.skipped["opening not inside its surface"] === 1, "an opening outside its surface is dropped as a hole and counted");
  check(f.skipped["opening with no planar geometry"] === 1, "an opening with no geometry is counted");
  check(f.skipped["degenerate polygon"] === 1, "a collinear surface is counted as a degenerate polygon");
  check(f.skipped["surface with no geometry"] === 2, "a surface with two points or no geometry is counted, not drawn");
  check(f.parts.some((p) => p.tag === "ExteriorWall" && near(areaOf(p), 8)), "the good surface still reads, with its area kept whole (8 m²)");
  check(f.parts.some((p) => p.tag === "Door") && areaOf(f.parts.find((p) => p.tag === "Door")) > 0, "the opening outside its surface is still a part of its own");
}

{
  // a numbered element name (PlanarGeometry004) is read as its plain name
  const xml = `<gbXML lengthUnit="Meters" version="7.03"><Campus id="c"><Surface id="n" surfaceType="Ceiling"><PlanarGeometry004><PolyLoop>${loop([[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0]]).slice(10, -11)}</PolyLoop></PlanarGeometry004></Surface></Campus></gbXML>`;
  const f = parseGbXml(xml);
  check(f.parts.length === 1 && near(areaOf(f.parts[0]), 6), "a numbered element name (PlanarGeometry004) reads as PlanarGeometry");
}

{
  // no Surface elements: the spaces' shells are the surfaces, older AnalyticalShell form or ClosedShell
  const shell = `<gbXML lengthUnit="Feet" version="0.37"><Campus id="c"><Building id="b">
<Space id="s"><Name>Office</Name><ShellGeometry><AnalyticalShell><ShellSurface surfaceType="Ceiling"><PolyLoop>${loop([[0, 0, 9], [10, 0, 9], [10, 5, 9], [0, 5, 9]]).slice(10, -11)}</PolyLoop></ShellSurface></AnalyticalShell></ShellGeometry></Space>
</Building></Campus></gbXML>`;
  const f = parseGbXml(shell);
  check(f.parts.length === 1 && f.parts[0].group === "Office" && f.parts[0].tag === "Ceiling", "with no Surface, a space's analytical shell is read as its surface (grouped by the space)");
  check(f.warnings?.some((w) => w.includes("no Surface elements")) === true, "the file's shell reading is said in the warnings");
  check(near(areaOf(f.parts[0]), 50), `the shell's ceiling is 10 ft by 5 ft (got ${areaOf(f.parts[0])})`);
}

{
  // no Surface and no shell: a space's own PlanarGeometry is drawn as its floor outline
  const floor = `<gbXML lengthUnit="Meters" version="0.37"><Campus id="c"><Building id="b">
<Space id="s"><Name>Store</Name><PlanarGeometry>${loop([[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]])}</PlanarGeometry></Space>
</Building></Campus></gbXML>`;
  const f = parseGbXml(floor);
  check(f.parts.length === 1 && f.parts[0].group === "Store" && f.parts[0].tag === "SpaceFloor" && near(areaOf(f.parts[0]), 12), "with no Surface or shell, a space's PlanarGeometry comes in as its 4 m by 3 m floor");
}

{
  // encodings: UTF-16 in both byte orders and a byte order mark on UTF-8 read as the same model
  const utf8Bytes = new TextEncoder().encode(TWO_ROOMS);
  const le = new Uint8Array([0xff, 0xfe, ...Buffer.from(TWO_ROOMS, "utf16le")]);
  const be = new Uint8Array([0xfe, 0xff, ...Buffer.from(TWO_ROOMS, "utf16le").swap16()]);
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(TWO_ROOMS)]);
  check(decodeGbXml(le) === TWO_ROOMS && decodeGbXml(be) === TWO_ROOMS, "UTF-16 with a byte order mark decodes to the same text, both byte orders");
  check(decodeGbXml(bom) === TWO_ROOMS && decodeGbXml(utf8Bytes) === TWO_ROOMS, "UTF-8 with a byte order mark decodes without it");
  const plain16 = new Uint8Array(Buffer.from(TWO_ROOMS, "utf16le"));
  check(decodeGbXml(plain16) === TWO_ROOMS, "UTF-16 with no byte order mark, starting with <, decodes too");
  check(parseGbXml(decodeGbXml(le)).parts.length === parseGbXml(TWO_ROOMS).parts.length, "a UTF-16 file reads the same parts as its UTF-8 copy");
}

// ---- the sample walk (GBXML_SAMPLES) ---------------------------------------------------------------------------

/** Every gbXML file under a folder, recursively. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(xml|gbxml)$/i.test(e)) out.push(p);
  }
  return out;
}

/** The cross-checks, from the XML itself: a space's Area against its shell's floor, and an opening's area against its Width times Height. */
function crossChecks(root: XmlNode, areaToM2: number, lengthToM: number): { spaces: string; openings: string } {
  const base = (n: string): string => n.replace(/\d+$/, "");
  const every = (n: XmlNode, name: string): XmlNode[] => {
    const out: XmlNode[] = [];
    const todo: XmlNode[] = [n];
    for (let x = todo.pop(); x; x = todo.pop()) {
      if (base(x.name) === name) out.push(x);
      for (let i = x.children.length - 1; i >= 0; i--) todo.push(x.children[i]);
    }
    return out;
  };
  const kid = (n: XmlNode | undefined, name: string): XmlNode | undefined => n?.children.find((c) => base(c.name) === name);
  const kids = (n: XmlNode | undefined, name: string): XmlNode[] => (n ? n.children.filter((c) => base(c.name) === name) : []);
  const num = (n: XmlNode | undefined): number => (n ? Number(n.text.trim()) : NaN);
  const areaOfLoop = (pts: number[][]): number => {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      x += (p[1] - q[1]) * (p[2] + q[2]);
      y += (p[2] - q[2]) * (p[0] + q[0]);
      z += (p[0] - q[0]) * (p[1] + q[1]);
    }
    return 0.5 * Math.hypot(x, y, z);
  };
  const pointsOf = (pl: XmlNode): number[][] => kids(pl, "CartesianPoint").map((cp) => kids(cp, "Coordinate").map(num));
  // spaces: Area against the floor (the lowest horizontal shell polygon whose normal faces down)
  const ratios: number[] = [];
  for (const s of every(root, "Space")) {
    const area = num(kid(s, "Area")) * areaToM2;
    if (!Number.isFinite(area) || area <= 0) continue;
    const shells = every(s, "ClosedShell").flatMap((c) => kids(c, "PolyLoop")).map(pointsOf).filter((p) => p.length >= 3);
    if (!shells.length) continue;
    const floors = shells.filter((p) => p.every((q) => near(q[2], p[0][2], 1e-6)) && areaOfLoop(p) > 0).map((p) => ({ p, z: p[0][2] }));
    const low = Math.min(...floors.map((f) => f.z));
    const floorArea = floors.filter((f) => near(f.z, low, 1e-6)).reduce((t, f) => t + areaOfLoop(f.p), 0) * lengthToM * lengthToM;
    if (floorArea > 0) ratios.push(floorArea / area);
  }
  ratios.sort((a, b) => a - b);
  const spaces = ratios.length ? `${ratios.length} space(s), floor/Area median ${ratios[Math.floor(ratios.length / 2)].toFixed(3)} (min ${ratios[0].toFixed(3)}, max ${ratios[ratios.length - 1].toFixed(3)})` : "none to compare";
  // openings: triangulated area is the planar polygon's; the rectangle's Width times Height is its own number
  const orat: number[] = [];
  for (const o of every(root, "Opening")) {
    const rg = kid(o, "RectangularGeometry");
    const pl = kid(kid(o, "PlanarGeometry"), "PolyLoop");
    if (!rg || !pl) continue;
    const w = num(kid(rg, "Width"));
    const h = num(kid(rg, "Height"));
    if (!Number.isFinite(w) || !Number.isFinite(h) || w * h <= 0) continue;
    const pts = pointsOf(pl);
    const uniq = pts.filter((p, i) => !(p[0] === pts[(i + pts.length - 1) % pts.length][0] && p[1] === pts[(i + pts.length - 1) % pts.length][1] && p[2] === pts[(i + pts.length - 1) % pts.length][2]));
    if (uniq.length !== 4) continue;
    orat.push(areaOfLoop(uniq) / (w * h));
  }
  orat.sort((a, b) => a - b);
  const openings = orat.length ? `${orat.length} opening(s), polygon/(Width x Height) median ${orat[Math.floor(orat.length / 2)].toFixed(3)} (min ${orat[0].toFixed(3)}, max ${orat[orat.length - 1].toFixed(3)})` : "none to compare";
  return { spaces, openings };
}

const areaUnitFactor = (u: string | undefined): number => (u === "SquareFeet" ? 0.09290304 : u === "SquareMeters" ? 1 : 1);
const lengthToMetres = (u: string | undefined): number => (u === "Feet" ? 0.3048 : u === "Inches" ? 0.0254 : u === "Yards" ? 0.9144 : u === "Millimeters" ? 0.001 : u === "Centimeters" ? 0.01 : u === "Kilometers" ? 1000 : u === "Miles" ? 1609.344 : 1);

const dir = process.env.GBXML_SAMPLES;
if (dir) {
  console.log("file\tversion\tlength\tspaces(groups)\tsurfaces by type\topenings\ttriangles\tskipped\tcross-check: spaces\tcross-check: openings");
  for (const path of filesUnder(dir)) {
    const name = path.slice(dir.length + 1);
    try {
      const text = decodeGbXml(readFileSync(path));
      const f = parseGbXml(text);
      const root = parseXml(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
      const version = root.attrs.version ?? "none";
      const surfaces: Record<string, number> = {};
      let openings = 0;
      let faces = 0;
      for (const p of f.parts) {
        faces += faceCount(p);
        const isOpening = (p.extras as { ifc?: { psets?: Record<string, unknown> } } | undefined)?.ifc?.psets?.["gbXML Opening"] !== undefined;
        if (isOpening) openings++;
        else surfaces[p.tag ?? "?"] = (surfaces[p.tag ?? "?"] ?? 0) + 1;
      }
      const groups = new Set(f.parts.map((p) => p.group ?? "")).size;
      const kinds = Object.entries(surfaces).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}:${n}`).join(" ");
      const skipped = Object.entries(f.skipped).map(([k, n]) => `${k}=${n}`).join("; ") || "none";
      const unit = root.attrs.lengthUnit ?? "(none)";
      const cc = crossChecks(root, areaUnitFactor(root.attrs.areaUnit), lengthToMetres(root.attrs.lengthUnit));
      const spacesCount = (f.warnings ?? []).find((w) => /space\(s\)$/.test(w))?.split(",").pop()?.trim() ?? "";
      console.log([name, version, unit, `${spacesCount} / ${groups} groups`, kinds || "none", String(openings), String(faces), skipped, cc.spaces, cc.openings].join("\t"));
    } catch (e) {
      console.log(`${name}\tFAILED\t${e instanceof Error ? e.message : String(e)}`);
      failures++;
    }
  }
}

console.log(failures ? `${failures} failure(s)` : "all gbXML checks passed");
if (failures) process.exit(1);
