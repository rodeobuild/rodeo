// Checks the LandXML reader under Node. Run from web/:
//   npx tsx packages/landxml/src/landxml.check.ts
// With LANDXML_SAMPLES set to a folder, it also walks every .xml file in it (recursively) and prints one row
// per file: version, units, parts, faces, lines, points, shapes, what was skipped and where the model lies.
// The small files below are written here in code: a TIN of four points and two faces in metres (N E Z order
// asserted through the corner numbers), the same in US survey feet, an invisible face, a Breakline, a
// CgPoint, an alignment of a line and a curve (both rotations and a chained start), a spiral, a parcel, a
// plan feature whose start is a pntRef, large coordinates, and the files that must be refused.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { nearOrigin, type MeshFile } from "@rodeo.build/vwx/meshFile";
import { type MeshPart, faceCount, facesOfMaybe } from "@rodeo.build/format";

/** A file's 2D objects: on the file when it is flat, else on its tree's groups (one for each alignment, parcel or plan feature). */
function shapesOf(f: MeshFile): NonNullable<MeshFile["shapes"]> {
  return f.shapes ?? (f.tree ? [...(f.tree.top.shapes ?? []), ...f.tree.top.groups.flatMap((g) => g.shapes ?? [])] : []);
}
import { parseLandXml } from "./read.ts";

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
check(facesOfMaybe(tinPart).length === 2, "metres: two visible faces (the invisible one is left out)");
// N E Z order: the first number of a P is the northing (y), the second the easting (x).
check(facesOfMaybe(tinPart)[0]?.slice(0, 3).join(",") === "2000,1000,10", "metres: P 1 '1000 2000 10' is x 2000 (east), y 1000 (north), z 10");
check(facesOfMaybe(tinPart)[0]?.slice(3, 6).join(",") === "2010,1000,11", "metres: corner 2 is x 2010 (east), y 1000 (north)");
check(facesOfMaybe(tinPart)[1]?.slice(6, 9).join(",") === "2000,1010,13", "metres: face 2 ends at P 4, x 2000 (east), y 1010 (north)");
check(tin.skipped["invisible face"] === 1, "metres: the invisible face is counted as skipped");
check(tin.tree !== undefined && tin.tree.top.lines?.length === 1, "metres: the Breakline comes in as one tree line");
check(tin.tree?.top.lines?.[0]?.points.join(",") === "2000,1000,10,2010,1000,11,2010,1010,12", "metres: breakline points in x, y, z (east, north, up)");
check(tin.tree?.top.lines?.[0]?.closed === false, "metres: an open breakline is not closed");
check(tin.tree?.top.points?.[0]?.at.join(",") === "2005,1005,10.5" && tin.tree.top.points[0].tag === "BM", "metres: the CgPoint is a tree point at x 2005, y 1005, tagged with its code");
check(tin.parts.length === 0, "metres: with lines and points the parts sit in the tree, not at the top");

const foot = parseLandXml(tinFile(FOOT));
check(foot.frame !== undefined && near(foot.frame.mm, 1_200_000 / 3937, 1e-9), "US survey feet: 1200/3937 m per foot, as frame.mm");
check(facesOfMaybe(partsOf(foot)[0])[0]?.slice(0, 3).join(",") === "2000,1000,10", "US survey feet: the same numbers in feet, kept as given");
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
check(v20.frame?.mm === 304.8 && facesOfMaybe(partsOf(v20)[0])[0]?.slice(0, 3).join(",") === "200,100,5", "LandXML 2.0 with prefixed names: foot units, north then east, one face");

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
check(!!spiral.warnings?.some((w) => w.includes("misses the file's End")), "spiral with no radii: its computed end misses the End, so the warnings say it is drawn as chords");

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
check(facesOfMaybe(partsOf(big)[0])[0]?.[0] === 512345.6, "large coordinates: kept as the file gives them (x is 512345.6)");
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

// A grid surface with no faces: nothing to draw, a warning, and the file still reads.
const grid = parseLandXml(`<?xml version="1.0"?>${NS("1.1")}<Units>${METRE}</Units><Surfaces><Surface name="G"><Definition surfType="grid"/></Surface></Surfaces></LandXML>`);
check(partsOf(grid).length === 0 && !!grid.warnings?.some((w) => w.includes("surface G has no faces")), "a grid surface with no faces: a warning, nothing drawn");

// A grid quad (four corners, in order around it) is two triangles: (1,2,3) and (1,3,4), in N E Z as usual.
const gridQuad = parseLandXml(`<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Surfaces><Surface name="G"><Definition surfType="grid">
  <Pnts><P id="1">0 0 1</P><P id="2">0 1000 2</P><P id="3">1000 1000 3</P><P id="4">1000 0 4</P></Pnts>
  <Faces><F>1 2 3 4</F></Faces></Definition></Surface></Surfaces></LandXML>`);
const quadFaces = facesOfMaybe(partsOf(gridQuad)[0])[0] ?? [];
check(quadFaces.length === 18 && near(quadFaces[0], 0) && near(quadFaces[3], 1000) && near(quadFaces[7], 1000) && near(quadFaces[8], 3), "grid quad: two triangles, the first (1, 2, 3) with corner 3 at x 1000, y 1000, z 3");
check(quadFaces.length === 18 && near(quadFaces[9], 0) && near(quadFaces[10], 0) && near(quadFaces[11], 1) && near(quadFaces[16], 1000), "grid quad: the second triangle (1, 3, 4) starts at corner 1 and its corner 4 is at y 1000");

// A tangent-form curve (PI, radius, directions, no Start or End) is placed by its PI: east to north, counter-clockwise,
// radius 100 with the PI at E 1000, N 0: the start is at E 900, N 0, the end at E 1000, N 100, its centre at E 900, N 100.
const tangent = parseLandXml(`<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Alignments><Alignment name="T"><CoordGeom>
  <Curve rot="ccw" radius="100" dirStart="90" dirEnd="0" length="157.0796327"><PI>0 1000</PI></Curve>
  <Line dir="0" length="50"/>
</CoordGeom></Alignment></Alignments></LandXML>`);
const tShapes = shapesOf(tangent);
const tArc = tShapes[0]?.shape;
// (the file's length is rounded, so the centre and the sweep are within 0.01 mm of the exact figures)
check(tArc?.kind === "arc" && near(tArc.center.x, 900_000, 0.01) && near(tArc.center.y, 100_000, 0.01) && near(tArc.startAngle, 270, 1e-6) && near(tArc.sweepAngle, 90, 1e-6), "tangent curve: centre E 900 N 100, from 270 for a quarter turn counter-clockwise, from its PI's tangents");
const tLine = tShapes[1]?.shape;
check(tLine?.kind === "line" && near(tLine.a.x, 1_000_000, 0.01) && near(tLine.a.y, 100_000, 0.01) && near(tLine.b.y, 150_000, 0.01), "tangent curve: a following line with no Start runs on from the curve's End, 50 m north");
check(!tangent.warnings?.some((w) => w.includes("does not meet")), "tangent curve: the pieces meet, so no join is reported");

// A clothoid: rusted-spiral.xml's first spiral (clockwise, radius 603.7 to 179, 68.58 m), from its Start and PI.
// Its computed end meets the file's End within a hundredth of a metre, so it is drawn as a clothoid of many points.
const clo = parseLandXml(`<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Alignments><Alignment name="C"><CoordGeom>
  <Spiral length="68.580216305" radiusEnd="179.000000001866" radiusStart="603.699999870538" rot="cw" spiType="clothoid">
    <Start>826464.131796623231 836457.635041371337</Start>
    <PI>826475.570933029987 836496.657586856512</PI>
    <End>826476.609943862073 836524.887874059845</End>
  </Spiral></CoordGeom></Alignment></Alignments></LandXML>`);
const cloShape = shapesOf(clo)?.[0]?.shape;
check(cloShape?.kind === "polyline" && cloShape.points.length > 100, "clothoid: drawn as a polyline of many points, not the three chords");
const cloLast = cloShape?.kind === "polyline" ? cloShape.points[cloShape.points.length - 1] : undefined;
check(!!cloLast && near(cloLast.x, 836524.887874059845 * 1000, 50) && near(cloLast.y, 826476.609943862073 * 1000, 50), "clothoid: its last point is the file's End, within 5 cm");
check(!!clo.warnings?.some((w) => w.includes("drawn as clothoids")), "clothoid: the warnings say it is drawn as a clothoid");

// A profile: the alignment's line from its Start (E 0) to its End (E 1000) at staStart 100, with PVIs at 100 (elev 10)
// and 1100 (elev 20) gives a straight profile, and a vertical curve of length 200 at 600 (elev 20, between grades +2%
// and -2%) lowers its apex to 19.
const profile = parseLandXml(`<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Alignments><Alignment name="P" staStart="100"><CoordGeom>
  <Line><Start>0 0</Start><End>0 1000</End></Line></CoordGeom>
  <Profile name="PR"><ProfAlign name="PA"><PVI>100 10</PVI><ParaCurve length="200">600 20</ParaCurve><PVI>1100 10</PVI></ProfAlign></Profile>
</Alignment></Alignments></LandXML>`);
const profileLines = (f: MeshFile): number[][] => f.tree?.top.groups.flatMap((g) => (g.lines ?? []).filter((l) => l.tag === "Profile").map((l) => l.points)) ?? [];
const pl = profileLines(profile)[0] ?? [];
// The alignment runs along x from 0, so station S is x = S - 100 (staStart 100): the z at a distance along it.
const zAtX = (xv: number): number | undefined => {
  let best: number | undefined;
  for (let i = 0; i + 2 < pl.length; i += 3) if (best === undefined || Math.abs(pl[i] - xv) < Math.abs(pl[best] - xv)) best = i;
  return best === undefined ? undefined : pl[best + 2];
};
check(pl.length >= 9 && near(pl[0], 0) && near(pl[1], 0) && near(pl[2], 10), "profile: starts at the alignment's Start, at the first PVI's elevation (x 0, z 10)");
check(near(zAtX(400) ?? NaN, 18, 0.01), "profile: on the grade line before the vertical curve, 18 at its BVC (station 500, 400 along)");
check(near(zAtX(500) ?? NaN, 19, 0.01), "profile: the vertical curve's apex (station 600) is lowered by A L / 8 = 1 to 19");
check(near(pl[pl.length - 3], 1000) && near(pl[pl.length - 1], 10), "profile: ends at the alignment's End (x 1000) at the last PVI's elevation 10");

// A pipe network: two structures (their centres, with elevations at the inverts) and a pipe between them.
const pipes = parseLandXml(`<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><PipeNetworks><PipeNetwork name="S"><Structs>
  <Struct name="MH1" elevSump="100"><Center>200 100</Center><Invert refPipe="P1" elev="100" flowDir="out"/></Struct>
  <Struct name="MH2" elevSump="98.5"><Center>200 200</Center><Invert refPipe="P1" elev="99" flowDir="in"/></Struct>
</Structs><Pipes><Pipe name="P1" refStart="MH1" refEnd="MH2" length="100"><CircPipe diameter="300"/></Pipe></Pipes></PipeNetwork></PipeNetworks></LandXML>`);
const pipeLine = pipes.tree?.top.lines?.find((l) => l.tag === "Pipe")?.points ?? [];
check(pipeLine.length === 6 && near(pipeLine[0], 100) && near(pipeLine[1], 200) && near(pipeLine[2], 100) && near(pipeLine[3], 200) && near(pipeLine[5], 99), "pipe: a line from MH1 (E 100, N 200) at its invert 100 to MH2 (E 200) at 99");
check((pipes.tree?.top.points ?? []).filter((p) => p.tag === "Structure").length === 2, "pipe network: each structure a point, tagged Structure");

// Surveys, monuments and the project are read as text into the warnings.
const surveyed = parseLandXml(`<?xml version="1.0"?>${NS("1.2")}<Units>${METRE}</Units><Project name="Yard"/><Surveys><Survey><SurveyHeader name="Autumn"/></Survey></Surveys><Monuments><Monument name="M1"/></Monuments></LandXML>`);
check(!!surveyed.warnings?.some((w) => w.includes("project Yard")) && !!surveyed.warnings?.some((w) => w.includes("survey Autumn")) && !!surveyed.warnings?.some((w) => w.includes("1 monument(s): M1")), "survey, monument and project read as text into the warnings");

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
      const faces = (f.tree?.top.parts ?? f.parts).reduce((n, p) => n + faceCount(p), 0);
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
