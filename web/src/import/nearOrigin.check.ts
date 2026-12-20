// Checks nearOrigin, which moves a map's or survey's model about the origin when it lies far from it, on a CityGML
// building read by @rodeo.build/citygml. Run from web/:
//   npx tsx src/import/nearOrigin.check.ts

import { parseCityGml } from "@rodeo.build/citygml";
import { nearOrigin, type MeshFile } from "@rodeo.build/vwx/meshFile";
import { type MeshPart, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A CityGML 2.0 building of one 10 by 8 metre ground surface, its lower-left corner at (x, y). */
function ground(x: number, y: number): string {
  const pos = [0, 0, 0, 8, 10, 8, 10, 0, 0, 0].reduce<number[]>((out, v, i) => (i % 2 ? [...out, v + y, 0] : [...out, v + x]), []).join(" ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:gml="http://www.opengis.net/gml" srsName="urn:ogc:def:crs,crs:EPSG::25832">
<core:cityObjectMember><bldg:Building gml:id="B1"><bldg:boundedBy><bldg:GroundSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon gml:id="G1"><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">${pos}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:GroundSurface></bldg:boundedBy></bldg:Building></core:cityObjectMember>
</core:CityModel>`;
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
const xs = (f: MeshFile): number[] => facesOfMaybe(allParts(f).find((p) => p.tag === "GroundSurface")).flatMap((face) => face.filter((_, i) => i % 3 === 0)) ?? [];

const far = parseCityGml(ground(512345.6, 5812345.2));
check(Math.min(...xs(far)) === 512345.6, "the reader keeps the coordinates as they are");
// The plan extent's middle, rounded to a metre, goes to the origin, and `moved` says from where.
const moved = nearOrigin(far);
check(moved.moved?.[0] === 512351 && Math.abs(Math.min(...xs(moved)) - -5.4) < 1e-6, "the middle (512,351 m east) moved to 0, the ground from x -5.4");
check(nearOrigin(parseCityGml(ground(10, 20))).moved === undefined, "a model already near the origin is not moved");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all nearOrigin checks passed");
