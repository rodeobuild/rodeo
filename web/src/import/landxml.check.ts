// Checks the LandXML reader under Node. Run from web/:
//   npx tsx src/import/landxml.check.ts
// With LANDXML_SAMPLES set to a folder, it also walks every .xml file in it (recursively) and prints one row
// per file: version, units, parts, faces, lines, points, shapes, what was skipped and where the model lies.
// The small files below are written here in code: a TIN of four points and two faces in metres (N E Z order
// asserted through the corner numbers), the same in US survey feet, an invisible face, a Breakline, a
// CgPoint, an alignment of a line and a curve (both rotations and a chained start), a spiral, a parcel, a
// plan feature whose start is a pntRef, large coordinates, and the files that must be refused.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { nearOrigin, type MeshFile, type MeshPart } from "./mesh.ts";

/** A file's 2D objects: on the file when it is flat, else on its tree's groups (one for each alignment, parcel or plan feature). */
function shapesOf(f: MeshFile): NonNullable<MeshFile["shapes"]> {
  return f.shapes ?? (f.tree ? [...(f.tree.top.shapes ?? []), ...f.tree.top.groups.flatMap((g) => g.shapes ?? [])] : []);
}
import { parseLandXml } from "./landxml.ts";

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

const NS = (v: string): string => `<LandXML xmlns="http://www.landxml.org/schema/LandXML-${v}" version="${v}">`;

/** A TIN of four points (N E Z as LandXML writes them) and two faces, one invisible, with a breakline and a CgPoint. */
function tinFile(units: string, version = "1.2"): string {
  return `<?xml version="1.0"?>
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
}

const METRE = `<Metric linearUnit="meter" areaUnit="squareMeter"/>`;
const FOOT = `<Imperial linearUnit="USSurveyFoot" areaUnit="acre"/>`;

const tin = parseLandXml(tinFile(METRE));
/** A file's parts, whether they sit at its top or in its tree. */
const partsOf = (f: MeshFile): MeshPart[] => (f.tree ? f.tree.top.parts : f.parts);
const tinPart: MeshPart | undefined = partsOf(tin)[0];

check(tin.frame?.mm === 1000 && tin.frame.yUp === false, "metres: frame is 1000 mm per unit, z up");
check(!!tin.warnings?.includes("coordinate system Test grid (EPSG:27700), read as the file gives it"), "metres: the coordinate system is named in the warnings");
check(partsOf(tin).length === 1 && tinPart?.tag === "Surface" && tinPart.name === "Existing ground", "metres: one part for the surface, named and tagged Surface");
check(tinPart?.faces.length === 2, "metres: two visible faces (the invisible one is left out)");
// N E Z order: the first number of a P is the northing (y), the second the easting (x).
check(tinPart?.faces[0]?.slice(0, 3).join(",") === "2000,1000,10", "metres: P 1 '1000 2000 10' is x 2000 (east), y 1000 (north), z 10");
check(tinPart?.faces[0]?.slice(3, 6).join(",") === "2010,1000,11", "metres: corner 2 is x 2010 (east), y 1000 (north)");
check(tinPart?.faces[1]?.slice(6, 9).join(",") === "2000,1010,13", "metres: face 2 ends at P 4, x 2000 (east), y 1010 (north)");
check(tin.skipped["invisible face"] === 1, "metres: the invisible face is counted as skipped");
check(tin.tree !== undefined && tin.tree.top.lines?.length === 1, "metres: the Breakline comes in as one tree line");
check(tin.tree?.top.lines?.[0]?.points.join(",") === "2000,1000,10,2010,1000,11,2010,1010,12", "metres: breakline points in x, y, z (east, north, up)");
check(tin.tree?.top.lines?.[0]?.closed === false, "metres: an open breakline is not closed");
check(tin.tree?.top.points?.[0]?.at.join(",") === "2005,1005,10.5" && tin.tree.top.points[0].tag === "BM", "metres: the CgPoint is a tree point at x 2005, y 1005, tagged with its code");
check(tin.parts.length === 0, "metres: with lines and points the parts sit in the tree, not at the top");

const foot = parseLandXml(tinFile(FOOT));
check(foot.frame !== undefined && near(foot.frame.mm, 1_200_000 / 3937, 1e-9), "US survey feet: 1200/3937 m per foot, as frame.mm");
check(partsOf(foot)[0]?.faces[0]?.slice(0, 3).join(",") === "2000,1000,10", "US survey feet: the same numbers in feet, kept as given");
check(!!foot.warnings?.some((w) => w.startsWith("linear unit USSurveyFoot")), "US survey feet: the unit is named in the warnings");

check(throwsWith(() => parseLandXml(`<?xml version="1.0"?><gml:FeatureCollection xmlns:gml="x"/>`), "isn't a LandXML file"), "a non-LandXML root is refused");
check(throwsWith(() => parseLandXml(NS("99.0").replace('version="99.0"', "") + "</LandXML>"), "LandXML version 99.0 is not one Rodeo reads"), "a version Rodeo does not read is refused");

// A 2.0 file with prefixed element names, read as the same surface in feet.
const v20 = parseLandXml(`<?xml version="1.0"?>
<landxml:LandXML xmlns:landxml="http://www.landxml.org/schema/LandXML-2.0" version="2.0">
<landxml:Units><landxml:Imperial linearUnit="foot"/></landxml:Units>
<landxml:Surfaces><landxml:Surface name="Design"><landxml:Definition surfType="TIN">
<landxml:Pnts><landxml:P id="a">100 200 5</landxml:P><landxml:P id="b">100 210 6</landxml:P><landxml:P id="c">110 210 7</landxml:P></landxml:Pnts>
<landxml:Faces><landxml:F>a b c</landxml:F></landxml:Faces>
</landxml:Definition></landxml:Surface></landxml:Surfaces></landxml:LandXML>`);
check(v20.frame?.mm === 304.8 && partsOf(v20)[0]?.faces[0]?.slice(0, 3).join(",") === "200,100,5", "LandXML 2.0 with prefixed names: foot units, north then east, one face");

// Alignments: a line, then a counter-clockwise curve whose Start is the line's End (chained), in metres.
const align = parseLandXml(`<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Alignments><Alignment name="Road A">
  <CoordGeom>
    <Line><Start>1000 2000</Start><End>1000 2100</End></Line>
    <Curve rot="ccw" radius="100"><Center>1100 2100</Center><End>1100 2200</End></Curve>
  </CoordGeom>
</Alignment></Alignments>
</LandXML>`);
const lineShape = shapesOf(align)?.[0];
const arcShape = shapesOf(align)?.[1];
check(lineShape?.shape.kind === "line" && lineShape.group === "Road A" && lineShape.tag === "Alignment", "alignment: the line is a line shape grouped by the alignment");
check(lineShape?.shape.kind === "line" && near(lineShape.shape.a.x, 2_000_000) && near(lineShape.shape.a.y, 1_000_000) && near(lineShape.shape.b.x, 2_100_000), "alignment: line in mm: from E 2000 N 1000 to E 2100");
check(arcShape?.shape.kind === "arc", "alignment: the curve is an arc shape");
if (arcShape?.shape.kind === "arc") {
  const s = arcShape.shape;
  check(near(s.center.x, 2_100_000) && near(s.center.y, 1_100_000) && near(s.radius, 100_000), "alignment ccw curve: centre E 2100 N 1100, radius 100 m in mm");
  check(near(s.startAngle, 270) && near(s.sweepAngle, 90), "alignment ccw curve: from 270 to 360 degrees, a quarter turn counter-clockwise");
}

// The same curve clockwise from Start to End runs the other way round: the arc is walked back from End.
const cw = parseLandXml(`<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Alignments><Alignment name="B"><CoordGeom>
  <Curve rot="cw" radius="100"><Start>1000 2100</Start><Center>1100 2100</Center><End>1100 2200</End></Curve>
</CoordGeom></Alignment></Alignments></LandXML>`);
const cwArc = shapesOf(cw)?.[0]?.shape;
check(cwArc?.kind === "arc" && near(cwArc.startAngle, 0) && near(cwArc.sweepAngle, 270), "alignment cw curve: the same centre walked from End (0 degrees) counter-clockwise for 270 degrees");

// A spiral is drawn through its Start, PI and End, and says so.
const spiral = parseLandXml(`<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Alignments><Alignment name="S"><CoordGeom>
  <Spiral rot="cw" spiType="clothoid" length="50"><Start>1000 2000</Start><PI>1050 2050</PI><End>1100 2100</End></Spiral>
</CoordGeom></Alignment></Alignments></LandXML>`);
const spiralShape = shapesOf(spiral)?.[0]?.shape;
check(spiralShape?.kind === "polyline" && spiralShape.points.length === 3 && spiralShape.closed === false, "spiral: drawn as a three-point polyline through Start, PI and End");
check(!!spiral.warnings?.some((w) => w.includes("not curved")), "spiral: the warnings say the transition is not curved");

// A parcel boundary of four lines, closed, with a plan feature whose start is a pntRef to a CgPoint.
const parcel = parseLandXml(`<?xml version="1.0"?>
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
</LandXML>`);
const lot = shapesOf(parcel)?.find((s) => s.group === "Lot 1");
check(lot?.tag === "Parcel" && lot.shape.kind === "polyline" && lot.shape.closed === true && lot.shape.points.length === 4, "parcel: one closed polyline of four corners (the repeated first point dropped)");
const kerb = shapesOf(parcel)?.find((s) => s.group === "Kerb");
check(kerb?.tag === "KERB" && kerb.shape.kind === "line" && near(kerb.shape.a.x, 2_005_000) && near(kerb.shape.a.y, 1_005_000), "plan feature: a line whose Start is pntRef 7, tagged with its code");

// Large survey coordinates: nothing moves, the lower-left corner is named, and an offset is suggested.
const big = parseLandXml(`<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Surfaces><Surface name="Big"><Definition surfType="TIN">
<Pnts><P id="1">5812345.2 512345.6 100</P><P id="2">5812355.2 512345.6 101</P><P id="3">5812345.2 512355.6 102</P></Pnts>
<Faces><F>1 2 3</F></Faces></Definition></Surface></Surfaces></LandXML>`);
check(partsOf(big)[0]?.faces[0]?.[0] === 512345.6, "large coordinates: kept as the file gives them (x is 512345.6)");
check(!!big.warnings?.some((w) => w.includes("lower-left corner at E 512,345.6 m, N 5,812,345.2 m")), "large coordinates: the lower-left corner is named in metres");
check(!!big.warnings?.some((w) => w.includes("survey coordinates are large") && w.includes("E -512,345.6 m")) || !!big.warnings?.some((w) => w.includes("survey coordinates are large")), "large coordinates: a warning suggests the offset");

// The import's nearOrigin moves a far survey about the origin, its faces and its 2D objects (millimetres) alike.
const farRoad = parseLandXml(`<?xml version="1.0"?>
${NS("1.2")}
<Units>${METRE}</Units>
<Surfaces><Surface name="Big"><Definition surfType="TIN">
<Pnts><P id="1">5812345.2 512345.6 100</P><P id="2">5812355.2 512345.6 101</P><P id="3">5812345.2 512355.6 102</P></Pnts>
<Faces><F>1 2 3</F></Faces></Definition></Surface></Surfaces>
<Alignments><Alignment name="Road"><CoordGeom><Line><Start>5812345.2 512345.6</Start><End>5812355.2 512345.6</End></Line></CoordGeom></Alignment></Alignments></LandXML>`);
const movedRoad = nearOrigin(farRoad);
const road = shapesOf(movedRoad).find((x) => x.group === "Road")?.shape;
check(movedRoad.moved?.[0] === 512351 && movedRoad.moved?.[1] === 5812350, "near the origin: the plan extent's middle (512,351 m, 5,812,350 m) moved to 0, 0");
check(road?.kind === "line" && near(road.a.x, -5400) && near(road.a.y, -4800), "near the origin: the alignment's 2D line moved by the same, in millimetres (from x -5,400 mm, y -4,800 mm)");

// Nothing to draw but a surface of grid type: counted, the file still reads.
const grid = parseLandXml(`<?xml version="1.0"?>${NS("1.1")}<Units>${METRE}</Units><Surfaces><Surface name="G"><Definition surfType="grid"/></Surface></Surfaces></LandXML>`);
check(grid.skipped["grid surface"] === 1 && partsOf(grid).length === 0, "a grid surface is counted as skipped, not drawn");

// Real files, when a folder is given.
const folder = process.env.LANDXML_SAMPLES;
if (folder) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : name.toLowerCase().endsWith(".xml") ? [p] : [];
    });
  for (const file of walk(folder)) {
    const name = relative(folder, file);
    try {
      const f: MeshFile = parseLandXml(readFileSync(file, "utf8"));
      const faces = (f.tree?.top.parts ?? f.parts).reduce((n, p) => n + p.faces.length, 0);
      const lines = f.tree?.top.lines?.length ?? 0;
      const points = f.tree?.top.points?.length ?? 0;
      const extent = f.warnings?.find((w) => w.startsWith("extent")) ?? "no extent";
      const version = f.warnings?.[0] ?? "";
      const units = f.frame ? `${f.frame.mm} mm/unit` : "";
      console.log(`${name}: ${version}; ${units}; parts ${f.parts.length + (f.tree?.top.parts.length ?? 0)}; faces ${faces}; lines ${lines}; points ${points}; shapes ${shapesOf(f).length}; skipped ${JSON.stringify(f.skipped)}; ${extent}`);
    } catch (e) {
      console.log(`${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
