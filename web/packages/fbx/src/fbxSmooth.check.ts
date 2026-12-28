// Meshes an FBX file shows smoothed, on small files made up here: read.ts and fbx.wasm subdivide them the same, to the
// numbers Catmull-Clark gives by hand. Run from web/: npx tsx packages/fbx/src/fbxSmooth.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { parseFbx as parseFbxTs } from "./read.ts";
import { wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../fbx.wasm", import.meta.url)));

/** read.ts's model, checked to be fbx.wasm's too */
function read(text: string, what: string): ReturnType<typeof parseFbxTs> {
  const file = new TextEncoder().encode(text);
  const ts = parseFbxTs(file);
  const d = differ(wasm.strict(0, [file]), ts);
  check(!d, `${what}: the module reads it as the TypeScript does${d ? ` (${d})` : ""}`);
  return ts;
}

interface Smooth {
  smoothness?: number;
  level?: number;
  rule?: number;
}

/** A mesh in FBX 7 text: its vertices, its polygons and what smoothing it asks for, with more records and connections. */
function file(vertices: readonly number[], polygons: readonly (readonly number[])[], smooth: Smooth | null, layers = "", objects = "", links = ""): string {
  const pvi = polygons.flatMap((p) => p.map((v, i) => (i === p.length - 1 ? -v - 1 : v)));
  const asked = smooth ? `\t\tSmoothness: ${smooth.smoothness ?? 3}\n\t\tPreviewDivisionLevels: ${smooth.level ?? 1}\n\t\tBoundaryRule: ${smooth.rule ?? 1}\n` : "";
  return `; FBX 7.4.0 project file\nObjects:  {\n\tGeometry: 1, "Geometry::G", "Mesh" {\n${asked}\t\tVertices: ${vertices.join(",")}\n\t\tPolygonVertexIndex: ${pvi.join(",")}\n${layers}\t}\n\tModel: 2, "Model::M", "Mesh" {\n\t}\n${objects}}\nConnections:  {\n\tC: "OO",1,2\n${links}}\n`;
}

// a cube of side 2 about the origin, its quads wound outward
const cube = [-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1];
const sides = [
  [0, 3, 2, 1],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [2, 3, 7, 6],
  [1, 2, 6, 5],
  [0, 4, 7, 3],
];

const facesOf = (m: ReturnType<typeof parseFbxTs>): number => m.parts.reduce((n, p) => n + p.starts.length - 1, 0);
const has = (m: ReturnType<typeof parseFbxTs>, x: number, y: number, z: number): boolean =>
  m.parts.some((p) => {
    for (let k = 0; k < p.xyz.length; k += 3) if (Math.abs(p.xyz[k] - x) + Math.abs(p.xyz[k + 1] - y) + Math.abs(p.xyz[k + 2] - z) < 1e-12) return true;
    return false;
  });

{
  const m = read(file(cube, sides, { level: 1 }), "a smoothed cube at level 1");
  check(facesOf(m) === 24, `24 faces (${facesOf(m)})`);
  // a corner goes to (F + 2R) / 3 = 5/9, an edge's point to (ends + face points) / 4 = 3/4, a face's stays its centre
  check(has(m, 5 / 9, 5 / 9, 5 / 9) && has(m, 0.75, 0.75, 0) && has(m, 1, 0, 0), "its corner, edge and face points are where the hand puts them");
}
{
  const m = read(file(cube, sides, { level: 2, smoothness: 2 }), "the same at level 2");
  check(facesOf(m) === 96, `96 faces (${facesOf(m)})`);
  check(has(m, 55 / 108, 55 / 108, 55 / 108), "its corner is at 55/108");
}
for (const [what, smooth] of [
  ["with no smoothing", null],
  ["with Smoothness 1, its hull", { smoothness: 1 }],
  ["with boundary rule 0, as ZBrush writes it", { rule: 0 }],
  ["at level 0", { level: 0 }],
] as const) {
  const m = read(file(cube, sides, smooth), `the cube ${what}`);
  check(facesOf(m) === 6 && has(m, 1, 1, 1), `stays its cage (${facesOf(m)})`);
}

const creases = (edges: readonly number[], values: readonly number[], points?: readonly number[]): string =>
  `\t\tEdges: ${edges.join(",")}\n\t\tLayerElementEdgeCrease: 0 {\n\t\t\tEdgeCrease: ${values.join(",")}\n\t\t}\n` +
  (points ? `\t\tLayerElementVertexCrease: 0 {\n\t\t\tVertexCrease: ${points.join(",")}\n\t\t}\n` : "");
{
  // every place in the polygon list names an edge: all creased fully, the cube stays a cube
  const all = Array.from({ length: 24 }, (_, i) => i);
  const m = read(file(cube, sides, { level: 2 }, creases(all, all.map(() => 1))), "a cube with every edge creased");
  check(facesOf(m) === 96 && has(m, 1, 1, 1) && has(m, 1, 1, 0), "keeps its corners and edges");
  // one point creased 0.05: half a level of sharpness, halfway from the smooth place to the corner
  const half = read(file(cube, sides, { level: 1 }, creases([], [], [0.05, 0, 0, 0, 0, 0, 0, 0])), "a cube with one point creased by half a level");
  check(has(half, -7 / 9, -7 / 9, -7 / 9) && has(half, 5 / 9, 5 / 9, 5 / 9), "goes halfway back to that corner");
  // the last corner of a polygon names the edge back to its first: the bottom face's four edges, sharp
  const bottom = read(file(cube, sides, { level: 1 }, creases([0, 1, 2, 3], [1, 1, 1, 1])), "a cube creased round one face");
  check(has(bottom, -0.75, -0.75, -1) && has(bottom, 0, -1, -1), "keeps that face's edges in its plane");
}

const plane = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
{
  const kept = read(file(plane, [[0, 1, 2, 3]], { rule: 1 }), "a plane with its corners kept");
  check(facesOf(kept) === 4 && has(kept, -1, -1, 0), "keeps them");
  const round = read(file(plane, [[0, 1, 2, 3]], { rule: 2 }), "a plane with a smooth border");
  check(has(round, -0.75, -0.75, 0) && has(round, 0, -1, 0), "rounds them to 3/4");
}
{
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSgAAAABJRU5ErkJggg==";
  const uv = `\t\tLayerElementUV: 0 {\n\t\t\tName: "a"\n\t\t\tMappingInformationType: "ByPolygonVertex"\n\t\t\tReferenceInformationType: "Direct"\n\t\t\tUV: 0,0,1,0,1,1,0,1\n\t\t}\n\t\tLayerElementMaterial: 0 {\n\t\t\tMappingInformationType: "AllSame"\n\t\t\tMaterials: 0\n\t\t}\n`;
  const objects = `\tMaterial: 3, "Material::m", "" {\n\t}\n\tTexture: 4, "Texture::t", "" {\n\t}\n\tVideo: 5, "Video::v", "Clip" {\n\t\tContent: ,"${png}"\n\t}\n`;
  const links = `\tC: "OO",3,2\n\tC: "OP",4,3, "DiffuseColor"\n\tC: "OO",5,4\n`;
  const m = read(file(plane, [[0, 1, 2, 3]], { level: 1 }, uv, objects, links), "a smoothed textured plane");
  const flat = [...(m.parts[0]?.uvs ?? [])];
  check(flat.length === 32 && flat.slice(0, 8).join(",") === "0,0,0.5,0,0.5,0.5,0,0.5", `its texture is split with it (${flat.slice(0, 8)})`);
}
{
  // 76,000 quads are 304,000 sides: more than a level may make, so the mesh stays its cage
  const many = Array.from({ length: 76_000 }, () => [0, 1, 2, 3]);
  const m = read(file(plane, many, { level: 2 }), "a mesh too big to smooth");
  check(facesOf(m) === 76_000 && m.skipped["smooth mesh kept as its cage"] === 1, `stays its cage and says so (${facesOf(m)}, ${JSON.stringify(m.skipped)})`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
