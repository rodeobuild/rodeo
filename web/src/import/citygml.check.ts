// Checks the CityGML reader under Node. Run from web/:
//   npx tsx src/import/citygml.check.ts
// With CITYGML_SAMPLES set to a folder, it also walks every .gml and .xml file in it (recursively) and prints
// one row per file: version, CRS, parts, triangles, tree points and lines, what was skipped and where the model
// lies. The buildings below are written here in code: a building of ground, roof, a wall with a hole, a wall
// that an xlink:href refers to in the LOD2 solid, a wall in the solid with no surface kind (classed by its
// normal), and a roof coloured by an appearance, in CityGML 1.0, 2.0 and 3.0 (the 3.0 polygon rings as GML 3.2
// writes them). Other checks: an OrientableSurface flipped, a TIN relief, an implicit geometry placed by its
// reference point, a point and a line, a geographic CRS converted to metres, feet, large coordinates, and the
// files that must be refused.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { nearOrigin, type MeshFile, type MeshPart } from "./mesh.ts";
import { parseCityGml } from "./citygml.ts";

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

/** Every part a file holds, at its top, in its tree and in the tree's groups. */
function allParts(f: MeshFile): MeshPart[] {
  const out: MeshPart[] = [...f.parts];
  const walk = (n: { parts: MeshPart[]; groups?: { parts: MeshPart[] }[] }): void => {
    out.push(...n.parts);
    for (const g of n.groups ?? []) walk(g);
  };
  if (f.tree) walk(f.tree.top);
  return out;
}
const partsOf = allParts;

/** The area of a part's triangles, in the file's squared units. */
function areaOf(p: MeshPart | undefined): number {
  let total = 0;
  for (const f of p?.faces ?? []) {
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

/** The normal of a part's first triangle (not normalised), to see which way its faces point. */
function firstNormal(p: MeshPart | undefined): number[] {
  const f = p?.faces[0];
  if (!f) return [0, 0, 0];
  const ax = f[3] - f[0];
  const ay = f[4] - f[1];
  const az = f[5] - f[2];
  const bx = f[6] - f[0];
  const by = f[7] - f[1];
  const bz = f[8] - f[2];
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

const NS = (v: string): string => `xmlns:core="http://www.opengis.net/citygml/${v}" xmlns:bldg="http://www.opengis.net/citygml/building/${v}" xmlns:app="http://www.opengis.net/citygml/appearance/${v}" xmlns:gml="http://www.opengis.net/gml" xmlns:xlink="http://www.w3.org/1999/xlink"`;

/** A GML ring: the GML 3.1 LinearRing, or the GML 3.2 Ring that CityGML 3.0 files use (curveMember, segments, posList). */
function ring(pos: string, v3: boolean): string {
  return v3
    ? `<gml:Ring><gml:curveMember><gml:Curve><gml:segments><gml:LineStringSegment><gml:posList srsDimension="3">${pos}</gml:posList></gml:LineStringSegment></gml:segments></gml:Curve></gml:curveMember></gml:Ring>`
    : `<gml:LinearRing><gml:posList srsDimension="3">${pos}</gml:posList></gml:LinearRing>`;
}
const polygon = (id: string, outer: string, holes: string[], v3: boolean): string =>
  `<gml:Polygon gml:id="${id}"><gml:exterior>${ring(outer, v3)}</gml:exterior>${holes.map((h) => `<gml:interior>${ring(h, v3)}</gml:interior>`).join("")}</gml:Polygon>`;
const member = (p: string): string => `<gml:surfaceMember>${p}</gml:surfaceMember>`;

/** A 10 by 8 by 6 metre house: ground, roof (coloured red by the appearance), a south wall with a hole, an east wall by xlink, and an unclassed north wall. */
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

// The house in each version: the same numbers, and the same parts.
for (const [v, v3] of [
  ["1.0", false],
  ["2.0", false],
  ["3.0", true],
] as const) {
  const f = parseCityGml(house(v, v3));
  const parts = partsOf(f);
  const ground = parts.find((p) => p.tag === "GroundSurface");
  const roof = parts.find((p) => p.tag === "RoofSurface");
  const wall = parts.find((p) => p.tag === "WallSurface");
  check(f.warnings?.[0] === `CityGML ${v}`, `CityGML ${v}: the version is named from the namespace`);
  check(parts.length === 3, `CityGML ${v}: three parts (ground, roof, wall), one per surface kind`);
  check(near(areaOf(ground), 80), `CityGML ${v}: the ground is 80 m2`);
  check(near(areaOf(roof), 80), `CityGML ${v}: the roof is 80 m2`);
  // The south wall is 60 m2 less its 4 m2 hole, the east wall 48 m2, the unclassed north wall 60 m2.
  check(near(areaOf(wall), 164, 1e-4), `CityGML ${v}: the walls total 164 m2 (the hole cut out, the xlink'd east wall and the unclassed north wall included)`);
  check(roof?.color?.r === 1 && roof.color.g === 0 && roof.color.b === 0, `CityGML ${v}: the appearance's diffuse colour colours the roof red`);
  check(parts.every((p) => p.group === "House"), `CityGML ${v}: every part is grouped by the building's name`);
  check(f.frame?.mm === 1000 && f.frame.yUp === false, `CityGML ${v}: metres, z up`);
  check(f.skipped["reference to a polygon not in the file"] === undefined, `CityGML ${v}: the xlink'd polygon resolves (none unresolved)`);
  // Face direction: the roof's faces point up (its normal is +z), the ground's down.
  check(firstNormal(roof)[2] > 0, `CityGML ${v}: the roof faces up`);
  check(firstNormal(ground)[2] < 0, `CityGML ${v}: the ground faces down (its ring runs clockwise from above)`);
}

// Positions of a building far from zero: the offset is named, and the reader moves nothing (the import's nearOrigin does).
const far = parseCityGml(house("2.0", false, "urn:ogc:def:crs,crs:EPSG::25832", [512345.6, 5812345.2]));
check(far.warnings?.some((w) => w.includes("lower-left corner at E 512,345.6 m, N 5,812,345.2 m")) === true, "far from zero: the lower-left corner is named in metres");
check(far.warnings?.some((w) => w.includes("city coordinates are large") && w.includes("E -512,345.6 m")) === true, "far from zero: a warning suggests the offset");
const farXs = partsOf(far).find((p) => p.tag === "GroundSurface")?.faces.flatMap((f) => f.filter((_, i) => i % 3 === 0)) ?? [];
check(Math.min(...farXs) === 512345.6 && Math.max(...farXs) === 512355.6, "far from zero: the coordinates are kept as they are (east 512345.6 to 512355.6)");
// The import's nearOrigin moves the plan extent's middle, rounded to a metre, to the origin and says from where.
const moved = nearOrigin(far);
const nearXs = partsOf(moved).find((p) => p.tag === "GroundSurface")?.faces.flatMap((f) => f.filter((_, i) => i % 3 === 0)) ?? [];
check(moved.moved?.[0] === 512351 && Math.abs(Math.min(...nearXs) - -5.4) < 1e-6, "near the origin: the middle (512,351 m east) moved to 0, the ground from x -5.4");
check(nearOrigin(parseCityGml(house("2.0", false, "urn:ogc:def:crs,crs:EPSG::25832", [10, 20]))).moved === undefined, "near the origin: a model already near it is not moved");

// An OrientableSurface with orientation "-" flips its polygon: a triangle counter-clockwise from above is read facing down.
const flipped = parseCityGml(`<?xml version="1.0"?>
<core:CityModel ${NS("2.0")}>
<core:cityObjectMember><bldg:Building gml:id="B2"><bldg:lod0FootPrint><gml:MultiSurface><gml:surfaceMember><gml:OrientableSurface orientation="-"><gml:Polygon gml:id="F1"><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">0 0 0 1 0 0 0 1 0 0 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:OrientableSurface></gml:surfaceMember></gml:MultiSurface></bldg:lod0FootPrint></bldg:Building></core:cityObjectMember></core:CityModel>`);
const flippedPart = partsOf(flipped)[0];
check(flippedPart?.tag === "GroundSurface" && firstNormal(flippedPart)[2] < 0, "OrientableSurface '-': the flipped triangle faces down and is classed as a ground");

// A TIN relief: two triangles in a TriangulatedSurface, tagged with the relief's class.
const relief = parseCityGml(`<?xml version="1.0"?>
<core:CityModel ${NS("2.0")}>
<core:cityObjectMember><dem:ReliefFeature xmlns:dem="http://www.opengis.net/citygml/relief/2.0" gml:id="T1"><gml:name>Terrain</gml:name>
<dem:lod2 xmlns:dem="http://www.opengis.net/citygml/relief/2.0"><dem:TINRelief><dem:tin><gml:TriangulatedSurface><gml:trianglePatches>
<gml:Triangle><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">0 0 1 10 0 1 0 10 2 0 0 1</gml:posList></gml:LinearRing></gml:exterior></gml:Triangle>
<gml:Triangle><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">10 0 1 10 10 3 0 10 2 10 0 1</gml:posList></gml:LinearRing></gml:exterior></gml:Triangle>
</gml:trianglePatches></gml:TriangulatedSurface></dem:tin></dem:TINRelief></dem:lod2></dem:ReliefFeature></core:cityObjectMember></core:CityModel>`);
const reliefPart = partsOf(relief)[0];
// The triangles are not flat: the first is (0,0,1), (10,0,1), (0,10,2), about 50.25 m2; the second (10,0,1), (10,10,3), (0,10,2), about 51.23 m2.
check(reliefPart?.tag === "ReliefFeature" && reliefPart.faces.length === 2 && near(areaOf(reliefPart), 0.5 * Math.sqrt(10100) + 0.5 * Math.sqrt(10500), 1e-6), "TIN relief: two triangles (50.25 m2 and 51.23 m2), tagged ReliefFeature");

// An implicit geometry: a unit square placed at the reference point 100, 200, 0, with its matrix the identity.
const implicitFile = parseCityGml(`<?xml version="1.0"?>
<core:CityModel ${NS("2.0")}>
<core:cityObjectMember><frn:CityFurniture xmlns:frn="http://www.opengis.net/citygml/cityfurniture/2.0" gml:id="S1"><gml:name>Sign</gml:name>
<frn:lod1ImplicitRepresentation><core:ImplicitGeometry>
<core:transformationMatrix>1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1</core:transformationMatrix>
<core:referencePoint><gml:Point><gml:pos>100 200 0</gml:pos></gml:Point></core:referencePoint>
<core:relativeGMLGeometry><gml:MultiSurface><gml:surfaceMember><gml:Polygon gml:id="SQ"><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">0 0 0 1 0 0 1 1 0 0 1 0 0 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></core:relativeGMLGeometry>
</core:ImplicitGeometry></frn:lod1ImplicitRepresentation>
<frn:lod0Point><gml:Point><gml:pos>5 6 1</gml:pos></gml:Point></frn:lod0Point>
<frn:lod0Curve><gml:LineString><gml:posList srsDimension="3">0 0 0 1 1 0</gml:posList></gml:LineString></frn:lod0Curve>
</frn:CityFurniture></core:cityObjectMember></core:CityModel>`);
const sign = partsOf(implicitFile)[0];
const xs = sign?.faces.flatMap((f) => f.filter((_, i) => i % 3 === 0)) ?? [];
check(sign?.tag === "CityFurniture" && Math.min(...xs) === 100 && Math.max(...xs) === 101, "implicit geometry: the template's square sits at x 100 to 101 (its reference point)");
check(implicitFile.tree?.top.points?.[0]?.at.join(",") === "5,6,1" && implicitFile.tree?.top.lines?.[0]?.points.length === 6, "furniture: a point and a line come in the tree, tagged CityFurniture");
check(implicitFile.tree?.top.points?.[0]?.tag === "CityFurniture", "furniture: the point is tagged with its class");

// A geographic CRS: 0.001 degrees of latitude and longitude at 52 degrees north, converted to metres about the first position.
const geo = parseCityGml(`<?xml version="1.0"?>
<core:CityModel ${NS("2.0")} srsName="http://www.opengis.net/def/crs/EPSG/0/6697">
<core:cityObjectMember><bldg:Building gml:id="G1"><bldg:boundedBy><bldg:GroundSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon gml:id="GG"><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">52 13 0 52 13.001 0 52.001 13.001 0 52.001 13 0 52 13 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:GroundSurface></bldg:boundedBy></bldg:Building></core:cityObjectMember></core:CityModel>`);
const geoGround = partsOf(geo)[0];
const expected = 0.001 * (Math.PI / 180) * 6378137 * (0.001 * (Math.PI / 180) * 6378137 * Math.cos((52 * Math.PI) / 180));
check(near(areaOf(geoGround), expected, expected * 0.01), "geographic: the square is about 111 m by 68 m (within 1 per cent of the equirectangular area)");
const geoXs = geoGround?.faces.flatMap((f) => f.filter((_, i) => i % 3 === 0)) ?? [];
const geoYs = geoGround?.faces.flatMap((f) => f.filter((_, i) => i % 3 === 1)) ?? [];
check(near(Math.min(...geoXs), 0, 1e-6) && near(Math.min(...geoYs), 0, 1e-6), "geographic: the first position is the origin");
check(!!geo.warnings?.some((w) => w.includes("geographic (degrees)")), "geographic: the warnings say the coordinates were converted");

// Feet: a CRS that names feet is kept in feet, with the frame saying so.
const ft = parseCityGml(house("2.0", false, "urn:ogc:def:crs:EPSG::2277 ft"));
check(ft.frame?.mm === 304.8 && near(areaOf(partsOf(ft).find((p) => p.tag === "GroundSurface")), 80), "feet: the frame is 304.8 mm and the areas are kept in feet");

// Refusals: CityJSON, and a root that is not a CityModel.
check(throwsWith(() => parseCityGml(`{"type":"CityJSON","version":"2.0"}`), "this is a CityJSON file"), "CityJSON is refused with a clear message");
check(throwsWith(() => parseCityGml(`<?xml version="1.0"?><gml:FeatureCollection xmlns:gml="x"/>`), "isn't a CityGML file"), "a non-CityModel root is refused");

// Real files, when a folder is given.
// Openings: a window or door in a wall is cut out of the wall as a hole, so the two share no area. A 10 m by 3 m wall
// (CityGML 2.0, the window as the wall's opening) with a 2 m by 1 m window inside it: the wall is 28 m2 and the window
// 2 m2. A window out of the wall's plane, or one that sticks out of it, cuts nothing.
function wallWithOpening(window: string | null): string {
  const wall = "0 0 0 10 0 0 10 0 3 0 0 3 0 0 0";
  // the window's polygons, "|" between them
  const members = (window ?? "").split("|").map((pos) => `<gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">${pos}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember>`).join("");
  const win = window ? `<bldg:opening><bldg:Window gml:id="WIN"><bldg:lod3MultiSurface><gml:MultiSurface>${members}</gml:MultiSurface></bldg:lod3MultiSurface></bldg:Window></bldg:opening>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:gml="http://www.opengis.net/gml">
<core:cityObjectMember><bldg:Building gml:id="B">
<bldg:boundedBy><bldg:WallSurface gml:id="W"><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">${wall}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface>${win}</bldg:WallSurface></bldg:boundedBy>
</bldg:Building></core:cityObjectMember>
</core:CityModel>`;
}
const inside = parseCityGml(wallWithOpening("2 0 1 4 0 1 4 0 2 2 0 2 2 0 1"));
const wallCut = allParts(inside).find((p) => p.tag === "WallSurface");
const winPart = allParts(inside).find((p) => p.tag === "Window");
check(near(areaOf(wallCut), 28, 1e-6), "openings: the wall is 28 m2 with the 2 m2 window cut out of it");
check(near(areaOf(winPart), 2, 1e-6), "openings: the window is still its own part, 2 m2");
check(inside.warnings?.some((w) => w.startsWith("1 opening(s) cut")) === true, "openings: the warnings name the one opening cut");
const inset = parseCityGml(wallWithOpening("2 0.1 1 4 0.1 1 4 0.1 2 2 0.1 2 2 0.1 1"));
check(near(areaOf(allParts(inset).find((p) => p.tag === "WallSurface")), 28, 1e-6), "openings: a window set 0.1 m into the wall is cut out of it too (wall 28 m2, its hole projected onto the wall)");
const outOfPlane = parseCityGml(wallWithOpening("2 1 1 4 1 1 4 1 2 2 1 2 2 1 1"));
check(near(areaOf(allParts(outOfPlane).find((p) => p.tag === "WallSurface")), 30, 1e-6), "openings: a window out of the wall's plane cuts nothing (wall 30 m2)");
const sticksOut = parseCityGml(wallWithOpening("9 0 1 11 0 1 11 0 2 9 0 2 9 0 1"));
check(near(areaOf(allParts(sticksOut).find((p) => p.tag === "WallSurface")), 30, 1e-6), "openings: a window that sticks out of the wall cuts nothing (wall 30 m2)");
check(near(areaOf(allParts(parseCityGml(wallWithOpening(null))).find((p) => p.tag === "WallSurface")), 30, 1e-6), "openings: a wall with no opening is 30 m2");
// a window modelled as a box 0.1 m deep: its front and back lie on the wall (one hole, not two) and its four sides have
// no area there (no hole)
const box = [
  "2 0 1 4 0 1 4 0 2 2 0 2 2 0 1",
  "2 0.1 1 2 0.1 2 4 0.1 2 4 0.1 1 2 0.1 1",
  "2 0 1 2 0.1 1 4 0.1 1 4 0 1 2 0 1",
  "2 0 2 4 0 2 4 0.1 2 2 0.1 2 2 0 2",
  "2 0 1 2 0 2 2 0.1 2 2 0.1 1 2 0 1",
  "4 0 1 4 0.1 1 4 0.1 2 4 0 2 4 0 1",
].join("|");
const boxed = parseCityGml(wallWithOpening(box));
check(near(areaOf(allParts(boxed).find((p) => p.tag === "WallSurface")), 28, 1e-6) && boxed.warnings?.some((w) => w.startsWith("1 opening(s) cut")) === true, `openings: a box window cuts one 2 m2 hole: its back face is the same hole and its sides have no area on the wall (wall ${areaOf(allParts(boxed).find((p) => p.tag === "WallSurface")).toFixed(3)} m2)`);

// Attributes: a building's own values, generic attributes (2.0 by name="", 3.0 by a name child, a set) and an address, in Object Info.
const square = (z: number): string => `<gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>0 0 ${z} 1 0 ${z} 1 1 ${z} 0 1 ${z} 0 0 ${z}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>`;
const attributed2 = `<?xml version="1.0"?>
<CityModel xmlns="http://www.opengis.net/citygml/2.0" xmlns:gml="http://www.opengis.net/gml" xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:gen="http://www.opengis.net/citygml/generics/2.0" xmlns:xAL="urn:oasis:names:tc:ciq:xsdschema:xAL:2.0">
<cityObjectMember><bldg:Building gml:id="B1"><gml:name>House</gml:name>
<gen:stringAttribute name="parcel"><gen:value>0042</gen:value></gen:stringAttribute>
<gen:intAttribute name="floors"><gen:value>3</gen:value></gen:intAttribute>
<gen:genericAttributeSet name="survey"><gen:doubleAttribute name="error"><gen:value>0.25</gen:value></gen:doubleAttribute></gen:genericAttributeSet>
<bldg:function codeSpace="x">1000</bldg:function><bldg:yearOfConstruction>1929</bldg:yearOfConstruction><bldg:measuredHeight uom="urn:adv:uom:m">9.5</bldg:measuredHeight>
<bldg:lod1Solid><gml:Solid><gml:exterior><gml:CompositeSurface><gml:surfaceMember>${square(0)}</gml:surfaceMember></gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod1Solid>
<bldg:address><Address><xalAddress><xAL:AddressDetails><xAL:Country><xAL:CountryName>Testland</xAL:CountryName><xAL:Locality><xAL:PostalCode><xAL:PostalCodeNumber>01234</xAL:PostalCodeNumber></xAL:PostalCode></xAL:Locality></xAL:Country></xAL:AddressDetails></xalAddress></Address></bldg:address>
</bldg:Building></cityObjectMember></CityModel>`;
const attrsOf = (f: MeshFile): Record<string, unknown> => {
  const props = (allParts(f)[0]?.extras as { ifc?: { psets?: Record<string, { name: string; value: unknown }[]> } } | undefined)?.ifc?.psets?.["CityGML attributes"] ?? [];
  return Object.fromEntries(props.map((p) => [p.name, p.value]));
};
const a2 = attrsOf(parseCityGml(attributed2));
check(a2.parcel === "0042" && a2.floors === 3 && a2["survey.error"] === 0.25, `attributes 2.0: generic string kept as text, int and set double as numbers (${JSON.stringify(a2)})`);
check(a2.function === "1000" && a2.yearOfConstruction === 1929 && a2["measuredHeight (m)"] === 9.5, "attributes 2.0: a code stays text, a year and a measured height (unit from a URN) are numbers");
check(a2["address.CountryName"] === "Testland" && a2["address.PostalCodeNumber"] === "01234" && !("name" in a2) && !Object.keys(a2).some((k) => k.startsWith("lod")), "attributes 2.0: the address by its leaves (a postcode stays text), no name or geometry");
const attributed3 = `<?xml version="1.0"?>
<CityModel xmlns="http://www.opengis.net/citygml/3.0" xmlns:core="http://www.opengis.net/citygml/3.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:bldg="http://www.opengis.net/citygml/building/3.0" xmlns:gen="http://www.opengis.net/citygml/generics/3.0" xmlns:con="http://www.opengis.net/citygml/construction/3.0">
<cityObjectMember><bldg:Building gml:id="B3">
<core:genericAttribute><gen:StringAttribute><gen:name>owner</gen:name><gen:value>city</gen:value></gen:StringAttribute></core:genericAttribute>
<core:genericAttribute><gen:MeasureAttribute><gen:name>depth</gen:name><gen:value uom="m">2.5</gen:value></gen:MeasureAttribute></core:genericAttribute>
<con:height><con:Height><con:highReference>highestRoofEdge</con:highReference><con:status>measured</con:status><con:value uom="m">11</con:value></con:Height></con:height>
<core:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember>${square(0)}</gml:surfaceMember></gml:MultiSurface></core:lod2MultiSurface>
<bldg:storeysAboveGround>5</bldg:storeysAboveGround>
</bldg:Building></cityObjectMember></CityModel>`;
const a3 = attrsOf(parseCityGml(attributed3));
check(a3.owner === "city" && a3["depth (m)"] === 2.5 && a3["height.value (m)"] === 11 && a3["height.status"] === "measured" && a3.storeysAboveGround === 5, `attributes 3.0: generic attributes by their name child, the height by its leaves (${JSON.stringify(a3)})`);

const folder = process.env.CITYGML_SAMPLES;
if (folder) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : /\.(gml|xml|citygml)$/i.test(name) ? [p] : [];
    });
  for (const file of walk(folder)) {
    const name = relative(folder, file);
    try {
      const f = parseCityGml(readFileSync(file, "utf8"));
      const parts = partsOf(f);
      const faces = parts.reduce((n, p) => n + p.faces.length, 0);
      const version = f.warnings?.[0] ?? "";
      const crs = f.warnings?.find((w) => w.startsWith("CRS ") || w.startsWith("no srsName")) ?? "no CRS";
      const read = f.warnings?.find((w) => w.startsWith("read:")) ?? "";
      const extent = f.warnings?.find((w) => w.startsWith("extent")) ?? "no extent";
      const points = f.tree?.top.points?.length ?? 0;
      const lines = f.tree?.top.lines?.length ?? 0;
      console.log(`${name}: ${version}; ${crs}; ${read}; parts ${parts.length}; triangles ${faces}; points ${points}; lines ${lines}; skipped ${JSON.stringify(f.skipped)}; ${extent}`);
    } catch (e) {
      console.log(`${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
