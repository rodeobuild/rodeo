// Checks the CityJSON reader under Node. Run from web/:
//   npx tsx packages/cityjson/src/cityjson.check.ts
// With CITYJSON_SAMPLES set to a folder, it also walks every .json, .city.json and .jsonl file in it (recursively) and
// prints one row per file: version, objects by type, vertices, surfaces by kind, the bounding box after the transform,
// and what was skipped. The documents below are written here in code: a cube with a transform and semantic surfaces
// (1.1), a LoD1 box read at its highest LoD, a square with a hole and an extension object (1.0, no transform), a
// geometry instance placed by its matrix and reference point, points and lines, a material and a texture, degenerate
// rings, a geographic CRS, a CityJSONSeq, and the files that must be refused.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { MeshModel, MeshPart } from "@rodeo.build/format";
import { isCityJson, parseCityJson, readCityJson } from "./read.ts";
import { facesOfMaybe } from "@rodeo.build/format";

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

/** Every part a file holds, at its top and in its tree. */
function allParts(f: MeshModel): MeshPart[] {
  const out: MeshPart[] = [...f.parts];
  const walk = (n: { parts: MeshPart[]; groups?: { parts: MeshPart[] }[] }): void => {
    out.push(...n.parts);
    for (const g of n.groups ?? []) walk(g);
  };
  if (f.tree) walk(f.tree.top);
  return out;
}

/** The area of a part's triangles, in the file's squared units. */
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

/** The normal of a part's first triangle (not normalised), to see which way its faces point. */
function firstNormal(p: MeshPart | undefined): number[] {
  const f = facesOfMaybe(p)[0];
  if (!f) return [0, 0, 0];
  const ax = f[3] - f[0];
  const ay = f[4] - f[1];
  const az = f[5] - f[2];
  const bx = f[6] - f[0];
  const by = f[7] - f[1];
  const bz = f[8] - f[2];
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

/** The part of a file with this tag (the first one) and name. */
const byTag = (f: MeshModel, tag: string): MeshPart | undefined => allParts(f).find((p) => p.tag === tag);

/** The Object Info property named `name` in the part's "CityJSON attributes" set. */
function attribute(p: MeshPart | undefined, name: string): unknown {
  const extras = p?.extras as { ifc?: { psets?: Record<string, { name: string; value: unknown }[]> } } | undefined;
  return extras?.ifc?.psets?.["CityJSON attributes"]?.find((x) => x.name === name)?.value;
}

const doc = (d: unknown): string => JSON.stringify(d);

// 1. A cube with a transform (scale 0.5, translate 10 20 30), semantic surfaces, and attributes (CityJSON 1.1).
const cubeVerts = [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [0, 0, 4], [4, 0, 4], [4, 4, 4], [0, 4, 4]];
const cube = parseCityJson(
  doc({
    type: "CityJSON",
    version: "1.1",
    transform: { scale: [0.5, 0.5, 0.5], translate: [10, 20, 30] },
    CityObjects: {
      B1: {
        type: "Building",
        attributes: { name: "House", measuredHeight: 2.5, roofType: "gable" },
        geometry: [
          {
            type: "Solid",
            lod: "1.2",
            boundaries: [[[[0, 3, 2, 1]], [[4, 5, 6, 7]], [[0, 1, 5, 4]], [[1, 2, 6, 5]], [[2, 3, 7, 6]], [[3, 0, 4, 7]]]],
            semantics: { surfaces: [{ type: "GroundSurface" }, { type: "RoofSurface" }, { type: "WallSurface" }], values: [[0, 1, 2, 2, 2, 2]] },
          },
        ],
      },
    },
    vertices: cubeVerts,
  }),
);
const cubeStats = readCityJson(
  doc({
    type: "CityJSON",
    version: "1.1",
    transform: { scale: [0.5, 0.5, 0.5], translate: [10, 20, 30] },
    CityObjects: { B1: { type: "Building", geometry: [{ type: "Solid", lod: "1.2", boundaries: [[[[0, 3, 2, 1]], [[4, 5, 6, 7]], [[0, 1, 5, 4]], [[1, 2, 6, 5]], [[2, 3, 7, 6]], [[3, 0, 4, 7]]]], semantics: { surfaces: [{ type: "GroundSurface" }, { type: "RoofSurface" }, { type: "WallSurface" }], values: [[0, 1, 2, 2, 2, 2]] } }] } },
    vertices: cubeVerts,
  }),
).stats;
const ground = byTag(cube, "GroundSurface");
const roof = byTag(cube, "RoofSurface");
const walls = byTag(cube, "WallSurface");
check(cube.warnings?.[0] === "CityJSON 1.1", "cube: the version is named from the header");
check(allParts(cube).length === 3, "cube: three parts (ground, roof, wall), one per semantic kind");
check(near(areaOf(ground), 4) && near(areaOf(roof), 4) && near(areaOf(walls), 16), "cube: 2 m sides after the 0.5 scale (ground 4 m2, roof 4 m2, walls 16 m2)");
check(firstNormal(ground)[2] < 0 && firstNormal(roof)[2] > 0, "cube: the ground faces down and the roof up, as their rings run");
check(allParts(cube).every((p) => p.group === "House"), "cube: every part is grouped by the object's name");
check(cube.frame?.mm === 1000 && cube.frame.yUp === false, "cube: metres, z up");
check(near(cubeStats.bbox?.[0] ?? 0, 10) && near(cubeStats.bbox?.[3] ?? 0, 12) && near(cubeStats.bbox?.[5] ?? 0, 32), "cube: the bounding box after the transform runs 10 to 12 east, 30 to 32 up");
check(attribute(ground, "measuredHeight") === 2.5 && attribute(ground, "roofType") === "gable", "cube: the attributes are kept in the part's Object Info set (measuredHeight 2.5)");
check(cubeStats.semanticKinds.RoofSurface === 1 && cubeStats.semanticKinds.WallSurface === 4, "cube: the stats count the semantic kinds (1 roof, 4 walls)");

// 2. A LoD1 box and a LoD2.2 square of the same object: only the highest LoD is read; a square with a hole.
const lodFile = parseCityJson(
  doc({
    type: "CityJSON",
    version: "2.0",
    CityObjects: {
      L1: {
        type: "Building",
        geometry: [
          { type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2, 3]]] },
          { type: "MultiSurface", lod: "2.2", boundaries: [[[4, 5, 6, 7]]], semantics: { surfaces: [{ type: "RoofSurface" }], values: [0] } },
        ],
      },
    },
    vertices: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [0, 0, 3], [3, 0, 3], [3, 3, 3], [0, 3, 3]],
  }),
);
check(near(areaOf(byTag(lodFile, "RoofSurface")), 9), "LoD: the object's highest LoD (2.2, the 3 m square) is read, its roof 9 m2");
check(readCityJson(doc({ type: "CityJSON", version: "2.0", CityObjects: { L1: { type: "Building", geometry: [{ type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2, 3]]] }, { type: "MultiSurface", lod: 2.2, boundaries: [[[4, 5, 6]]] }] } }, vertices: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [0, 0, 3], [3, 0, 3], [3, 3, 3]] })).stats.lowerLod === 1, "LoD: the lower LoD geometry is counted, not read");

// 3. A square with a hole, an extension object, no transform (CityJSON 1.0).
const holed = parseCityJson(
  doc({
    type: "CityJSON",
    version: "1.0",
    CityObjects: { N1: { type: "+Noise", attributes: { "+noiseLevel": 55, "+source": "road" }, geometry: [{ type: "MultiSurface", lod: 2, boundaries: [[[0, 1, 2, 3], [4, 5, 6, 7]]] }] } },
    vertices: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [1, 1, 0], [2, 1, 0], [2, 2, 0], [1, 2, 0]],
  }),
);
const noise = byTag(holed, "+Noise");
check(near(areaOf(noise), 15), "holes: the square with a 1 m2 hole is 15 m2 (the hole triangulated out)");
check(holed.warnings?.[0] === "CityJSON 1.0" && holed.warnings.some((w) => w.includes("no transform")), "1.0: the version is named and the missing transform is said");
check(readCityJson(doc({ type: "CityJSON", version: "1.0", CityObjects: { N1: { type: "+Noise", attributes: {}, geometry: [{ type: "MultiSurface", lod: 2, boundaries: [[[0, 1, 2, 3], [4, 5, 6, 7]]] }] } }, vertices: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [1, 1, 0], [2, 1, 0], [2, 2, 0], [1, 2, 0]] })).stats.extensions.join() === "+Noise", "extensions: the +Noise type is listed and read by its geometry");
check(attribute(noise, "+noiseLevel") === 55 && attribute(noise, "+source") === "road", "extensions: the + attributes are kept in Object Info");

// 4. A geometry instance: a 1 m square template, placed at its reference point with a matrix of 2 (a 2 m square).
const inst = parseCityJson(
  doc({
    type: "CityJSON",
    version: "2.0",
    CityObjects: { T1: { type: "SolitaryVegetationObject", geometry: [{ type: "GeometryInstance", template: 0, boundaries: [0], transformationMatrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] }] } },
    vertices: [[5, 6, 1]],
    "geometry-templates": { templates: [{ type: "MultiSurface", lod: 2, boundaries: [[[0, 1, 2, 3]]] }], "vertices-templates": [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]] },
  }),
);
const instPart = byTag(inst, "SolitaryVegetationObject");
const instXs = (facesOfMaybe(instPart) ?? []).flatMap((f) => f.filter((_, i) => i % 3 === 0));
check(near(areaOf(instPart), 4), "instance: the template's 1 m square placed at 2 m is 4 m2");
check(Math.min(...instXs) === 5 && Math.max(...instXs) === 7, "instance: the square sits from the reference point (x 5 to 7)");
check(readCityJson(doc({ type: "CityJSON", version: "2.0", CityObjects: { T1: { type: "SolitaryVegetationObject", geometry: [{ type: "GeometryInstance", template: 0, boundaries: [0] }] } }, vertices: [[5, 6, 1]], "geometry-templates": { templates: [{ type: "MultiSurface", lod: 2, boundaries: [[[0, 1, 2, 3]]] }], "vertices-templates": [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]] } })).stats.instances === 1, "instance: counted in the stats");

// 5. Points and lines, tagged with their class, in the tree.
const pl = parseCityJson(
  doc({
    type: "CityJSON",
    version: "2.0",
    CityObjects: { F1: { type: "CityFurniture", geometry: [{ type: "MultiPoint", lod: 1, boundaries: [0] }, { type: "MultiLineString", lod: 1, boundaries: [[1, 2]] }] } },
    vertices: [[5, 6, 1], [0, 0, 0], [10, 0, 0]],
  }),
);
check(pl.tree?.top.points?.length === 1 && pl.tree.top.points[0].tag === "CityFurniture", "points: a MultiPoint is a tree point tagged CityFurniture");
check(pl.tree?.top.lines?.length === 1 && pl.tree.top.lines[0].points.length === 6, "lines: a MultiLineString is a tree line of two points");

// 6. Appearance: a material's diffuse colour on the roof, a texture counted, a degenerate ring skipped.
const app = readCityJson(
  doc({
    type: "CityJSON",
    version: "2.0",
    appearance: { materials: [{ diffuseColor: [1, 0, 0] }], "default-theme-material": "irradiation" },
    CityObjects: {
      M1: {
        type: "Building",
        geometry: [
          {
            type: "MultiSurface",
            lod: 2,
            boundaries: [[[0, 1, 2]], [[0, 2, 3]], [[0, 0, 0]]],
            semantics: { surfaces: [{ type: "RoofSurface" }], values: [0, 0, null] },
            material: { irradiation: { values: [0, 0, null] } },
            texture: { winter: { values: [[[0, 1, 2]], [[0, 2, 3]], [[0, 0, 0]]] } },
          },
        ],
      },
    },
    vertices: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]],
  }),
);
const red = app.mesh.parts.find((p) => p.tag === "RoofSurface");
check(red?.color?.r === 1 && red.color.g === 0 && red.color.b === 0, "appearance: the material's diffuse colour (1 0 0) colours the roof");
check(app.stats.textures === 1 && near(areaOf(red), 4), "appearance: a textured geometry is counted (not read); the roof is its 4 m2 of polygons");
check((app.mesh.skipped["polygon with no exterior"] ?? 0) >= 1, "degenerate: a ring of one point is skipped and counted");

// 7. A geographic CRS: a 0.001 degree step in latitude is about 111.3 m north.
const geo = readCityJson(
  doc({
    type: "CityJSON",
    version: "2.0",
    metadata: { referenceSystem: "https://www.opengis.net/def/crs/EPSG/0/4326" },
    CityObjects: { G1: { type: "Building", geometry: [{ type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2, 3]]] }] } },
    vertices: [[52, 5, 0], [52.001, 5, 0], [52.001, 5.001, 0], [52, 5.001, 0]],
  }),
);
const geoExtent = geo.stats.bbox ?? [0, 0, 0, 0, 0, 0];
check(geo.mesh.warnings?.some((w) => w.includes("is geographic (degrees)")) === true, "CRS: a geographic EPSG code is said to be converted");
check(geoExtent[0] === 52 && geoExtent[1] === 5, "CRS: the bounding box before conversion is the file's degrees (the reader keeps them in stats)");
const geoYs = (facesOfMaybe(geo.mesh.parts[0]) ?? []).flatMap((f) => f.filter((_, i) => i % 3 === 1));
check(Math.abs(Math.max(...geoYs) - 111.319) < 0.6 && Math.min(...geoYs) === 0, "CRS: 0.001 degree of latitude is about 111.3 m north of the first vertex");

// 8. A CityJSONSeq: a header and two features, each with its own vertices, read as one file.
const seq = readCityJson(
  [
    doc({ type: "CityJSON", version: "2.0", transform: { scale: [1, 1, 1], translate: [100, 200, 0] } }),
    doc({ type: "CityJSONFeature", id: "A", CityObjects: { A: { type: "Building", geometry: [{ type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2]]] }] } }, vertices: [[0, 0, 0], [3, 0, 0], [3, 4, 0]] }),
    doc({ type: "CityJSONFeature", id: "B", CityObjects: { B: { type: "Building", geometry: [{ type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2, 3]]] }] } }, vertices: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]] }),
  ].join("\n"),
);
check(seq.stats.seq === true && seq.stats.objectsByType.Building === 2, "seq: a header and two features read as two buildings");
check(near(areaOf(seq.mesh.parts[0]) + areaOf(seq.mesh.parts[1]), 6 + 4) && seq.mesh.warnings?.[0]?.includes("CityJSONSeq") === true, "seq: the triangle (6 m2) and the square (4 m2) both read, the header's transform applied");
check(seq.stats.bbox?.[0] === 100 && seq.stats.bbox?.[1] === 200, "seq: the header's translate moves both features (lower-left at 100, 200)");
check(isCityJson(doc({ type: "CityJSON", version: "1.1" })) && isCityJson(`{"type": "CityJSON"}`) && !isCityJson("<CityModel/>") && !isCityJson(`{"type":"FeatureCollection"}`), "detection: a CityJSON head is told apart from CityGML and GeoJSON");
check(isCityJson(`{"CityObjects":{"b1":{"type":"Building"}},"appearance":{}`) && !isCityJson(`{"features":[],"type":"FeatureCollection"}`), "detection: a file written with sorted keys, whose \"type\" is far in, is known by its opening \"CityObjects\"");

// 9. The files that must be refused.
check(throwsWith(() => parseCityJson(`{"type":"FeatureCollection"}`), "it isn't CityJSON"), "refused: a GeoJSON object is not CityJSON");
check(throwsWith(() => parseCityJson("not json at all"), "it isn't CityJSON"), "refused: text that is not JSON");
check(throwsWith(() => parseCityJson("[1,2]"), "it isn't CityJSON"), "refused: a JSON array");
const pyramid = parseCityJson(doc({ type: "CityJSON", version: "2.0", CityObjects: { X: { type: "Building", geometry: [{ type: "Pyramid", lod: 1 }, { type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2]]] }] } }, vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] }));
check(pyramid.skipped["geometry of type Pyramid not read"] === 1 && pyramid.parts.length === 1, "a geometry type Rodeo does not know is skipped and counted; the rest of the object is read");

// With CITYJSON_SAMPLES: one row per file (version, objects, surfaces, vertices, bounding box, skipped).
const folder = process.env.CITYJSON_SAMPLES;
if (folder) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : /\.(json|jsonl)$/i.test(name) ? [p] : [];
    });
  for (const file of walk(folder)) {
    const name = relative(folder, file);
    try {
      const r = readCityJson(readFileSync(file, "utf8"));
      const f = r.mesh;
      const kinds = Object.entries(r.stats.surfacesByKind).map(([k, n]) => `${k} ${n}`).join(", ");
      const objects = Object.entries(r.stats.objectsByType).map(([k, n]) => `${k} ${n}`).join(", ");
      const bbox = r.stats.bbox?.map((v) => Number(v.toFixed(3))).join(" ") ?? "none";
      console.log(`${name}: ${f.warnings?.[0] ?? ""}; objects: ${objects}; surfaces: ${kinds}; vertices ${r.stats.vertices}; bbox ${bbox}; triangles ${r.stats.triangles}; skipped ${JSON.stringify(f.skipped)}`);
    } catch (e) {
      console.log(`${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
