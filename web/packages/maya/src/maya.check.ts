// Checks the Maya reader under Node. Run from web/:
//   npx tsx packages/maya/src/maya.check.ts
// Every file is built here from text or bytes the check writes: an ASCII scene (a cube as data with a reversed
// edge in a face, a polyCube with history, a transform with a rotate order, an instance under two transforms, two
// materials on one mesh, units, pivots, the primitives, a polyTweak and a transformGeometry, a hidden transform, the
// things that must fail) and a binary scene (a FOR4 file and the same as a FOR8 file, written as Maya's IFF
// chunks). MAYA_SAMPLES=<folder> also walks a folder of public Maya files, one row per file (its name, version,
// unit, nodes, meshes, triangles, and what was skipped by node type).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildMayaModel, mayaSceneOf, parseMaya } from "./read.ts";
import { parseMayaAscii } from "./mayaAscii.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

const ascii = (text: string): MeshFile => parseMaya(new TextEncoder().encode(text), "check.ma");
const triangles = (m: MeshFile): number => m.parts.reduce((s, p) => s + faceCount(p), 0);
const allCorners = (m: MeshFile): number[][] => m.parts.flatMap((p) => facesOf(p).flatMap((f) => [0, 1, 2].map((k) => f.slice(k * 3, k * 3 + 3))));
const bounds = (m: MeshFile): { lo: number[]; hi: number[] } => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const c of allCorners(m)) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], c[k]);
    hi[k] = Math.max(hi[k], c[k]);
  }
  return { lo, hi };
};
const area = (m: MeshFile): number =>
  m.parts.reduce((s, p) => s + facesOf(p).reduce((t, f) => {
    const [a, b, c] = [0, 1, 2].map((k) => f.slice(k * 3, k * 3 + 3));
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const x = u[1] * v[2] - u[2] * v[1];
    const y = u[2] * v[0] - u[0] * v[2];
    const z = u[0] * v[1] - u[1] * v[0];
    return t + Math.sqrt(x * x + y * y + z * z) / 2;
  }, 0), 0);

// ---- the cube as data: Maya's polyFaces, with a face that uses a reversed edge ----
const CUBE_VERTS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 4 ? 1 : -1, i & 2 ? 1 : -1, i & 1 ? 1 : -1]);
const CUBE_EDGES: [number, number][] = [];
for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) if (((a ^ b) & ((a ^ b) - 1)) === 0 && a ^ b) CUBE_EDGES.push([a, b]);
const CUBE_FACES = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
/** A face as Maya writes it: each edge is its index, or -(index + 1) when the face walks it backwards. */
function faceEdges(loop: number[]): number[] {
  return loop.map((u, k) => {
    const v = loop[(k + 1) % loop.length];
    const e = CUBE_EDGES.findIndex(([a, b]) => (a === Math.min(u, v) && b === Math.max(u, v)));
    if (e < 0) throw new Error("the cube's test faces are not loops");
    return u < v ? e : -(e + 1);
  });
}
const cubeText = (name: string, parent: string | null): string => `createNode transform -n "${parent ?? name}";
createNode mesh -n "${name}" -p "${parent ?? name}";
	setAttr -s 8 ".vt[0:7]"  ${CUBE_VERTS.flat().join(" ")};
	setAttr -s ${CUBE_EDGES.length} ".ed[0:${CUBE_EDGES.length - 1}]"  ${CUBE_EDGES.flatMap(([a, b]) => [a, b, 0]).join(" ")};
	setAttr -s 6 ".fc[0:5]" -type "polyFaces"
${CUBE_FACES.map((f) => `		f ${f.length} ${faceEdges(f).join(" ")}\n		mu 0 ${f.length} ${f.join(" ")}`).join("\n")};
`;

{
  const m = ascii(`//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
createNode standardSurface -n "std";
	setAttr ".bc" -type "float3" 0.2 0.4 0.6 ;
	setAttr ".opacity" -type "float3" 0.5 0.5 0.5 ;
createNode lambert -n "glass";
	setAttr ".c" -type "float3" 1 1 1 ;
	setAttr ".tc" -type "float3" 0.25 0.25 0.25 ;
createNode shadingEngine -n "stdSG";
createNode shadingEngine -n "glassSG";
connectAttr "std.oc" "stdSG.ss";
connectAttr "glass.oc" "glassSG.ss";
createNode transform -n "mat";
createNode mesh -n "matShape" -p "mat";
	setAttr ".vt[0:3]"  0 0 0 1 0 0 0 1 0 1 1 0;
	setAttr ".ed[0:4]"  0 1 0 1 2 0 2 0 0 1 3 0 3 2 0;
	setAttr -s 2 ".iog[0].og";
	setAttr ".iog[0].og[0].gcl" -type "componentList" 1 "f[0]";
	setAttr ".iog[0].og[1].gcl" -type "componentList" 1 "f[1]";
	setAttr ".fc[0:1]" -type "polyFaces" f 3 0 1 2 mu 0 3 0 1 2 f 3 3 -2 -1 mu 0 3 1 3 2;
connectAttr "matShape.iog.og[0]" "stdSG.dsm" -na;
connectAttr "matShape.iog.og[1]" "glassSG.dsm" -na;
createNode transform -n "ghost";
createNode mesh -n "ghostShape" -p "ghost";
	setAttr ".io" yes;
	setAttr ".vt[0:2]"  0 0 0 1 0 0 0 1 0;
	setAttr ".ed[0:2]"  0 1 0 1 2 0 2 0 0;
	setAttr ".fc[0]" -type "polyFaces" f 3 0 1 2 mu 0 3 0 1 2;
`);
  const std = m.parts.find((p) => p.name === "mat" && p.color && near(p.color.b, 0.6));
  check(std !== undefined && near(std.color?.r ?? -1, 0.2), "standardSurface: its base colour reaches the part");
  check(near(std?.opacity ?? -1, 0.5), `standardSurface: opacity 0.5 is a part opacity of 0.5 (got ${std?.opacity})`);
  const glass = m.parts.find((p) => p.color && near(p.color.r, 1) && near(p.color.b, 1));
  check(near(glass?.opacity ?? -1, 0.75), `lambert transparency 0.25 gives opacity 0.75 (got ${glass?.opacity})`);
  check(!m.parts.some((p) => p.name === "ghost" || p.name === "ghostShape"), "an intermediate object (io yes) is not drawn");
}

// ---- the header: version and unit from the statements a Maya file opens with ----
{
  const scene = mayaSceneOf(new TextEncoder().encode(`//Maya ASCII 2024 scene
requires maya "2024";
currentUnit -l centimeter -a degree -t film;
`), "h.ma");
  check(scene.version === "2024" && scene.units.linear === "centimeter" && scene.units.angle === "degree", "header: version 2024, centimetres, degrees");
}

// ---- units ----
for (const [unit, mm] of [["millimeter", 1], ["centimeter", 10], ["meter", 1000], ["inch", 25.4], ["foot", 304.8]] as const) {
  const m = ascii(`//Maya ASCII 2024 scene\ncurrentUnit -l ${unit} -a degree -t film;\n${cubeText("c", null)}`);
  check(m.frame?.mm === mm, `units: ${unit} is ${mm} millimetres (got ${m.frame?.mm})`);
}

// ---- the primitives, from their attributes, with their counts and sizes ----
function primitive(type: string, attrs: string, shape = "p"): MeshFile {
  return ascii(`//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
createNode transform -n "${shape}";
createNode mesh -n "${shape}Shape" -p "${shape}";
createNode ${type} -n "${type}1";
${attrs}
connectAttr "${type}1.out" "${shape}Shape.i";
`);
}
{
  const sphere = primitive("polySphere", `	setAttr ".r" 1;\n	setAttr ".sa" 8;\n	setAttr ".sh" 6;`);
  check(triangles(sphere) === 80, `polySphere 8 by 6: 80 triangles (got ${triangles(sphere)})`);
  check(allCorners(sphere).every((c) => near(Math.hypot(...c), 1, 1e-9)), "polySphere: every corner is on the radius");
  const cyl = primitive("polyCylinder", `	setAttr ".r" 1;\n	setAttr ".h" 2;\n	setAttr ".sa" 8;`);
  check(triangles(cyl) === 28, `polyCylinder 8 sides with two n-gon caps: 28 triangles (got ${triangles(cyl)})`);
  const cone = primitive("polyCone", `	setAttr ".r" 1;\n	setAttr ".h" 2;\n	setAttr ".sa" 8;`);
  check(triangles(cone) === 14, `polyCone 8 sides and a base: 14 triangles (got ${triangles(cone)})`);
  const plane = primitive("polyPlane", `	setAttr ".w" 2;\n	setAttr ".h" 2;\n	setAttr ".sw" 2;\n	setAttr ".sh" 2;`);
  check(triangles(plane) === 8 && near(area(plane), 4), `polyPlane 2 by 2 in 2 by 2 quads: 8 triangles, area 4 (got ${triangles(plane)}, ${area(plane).toFixed(3)})`);
  const cube = primitive("polyCube", `	setAttr ".sw" 2;\n	setAttr ".sh" 2;\n	setAttr ".sd" 2;`);
  check(triangles(cube) === 48 && near(area(cube), 6), `polyCube 1 unit, subdivided 2 by 2 by 2: 48 triangles, surface 6 (got ${triangles(cube)}, ${area(cube).toFixed(3)})`);
  const torus = primitive("polyTorus", `	setAttr ".r" 1;\n	setAttr ".sr" 0.25;\n	setAttr ".sa" 8;\n	setAttr ".sh" 12;`);
  check(triangles(torus) === 192, `polyTorus 8 by 12: 192 triangles (got ${triangles(torus)})`);
}

// ---- a polyTweak moves its vertex, and a transformGeometry moves the whole mesh by its matrix ----
{
  const tweak = ascii(`//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
createNode transform -n "t";
createNode mesh -n "tShape" -p "t";
createNode polyPlane -n "polyPlane1";
	setAttr ".w" 1;
	setAttr ".h" 1;
createNode polyTweak -n "polyTweak1";
	setAttr ".tk[0]" -type "float3" 0 3 0 ;
connectAttr "polyPlane1.out" "polyTweak1.ip";
connectAttr "polyTweak1.out" "tShape.i";
`);
  const ys = allCorners(tweak).map((c) => c[1]);
  check(Math.max(...ys) === 3 && Math.min(...ys) === 0, `polyTweak: one vertex lifted 3 (y from ${Math.min(...ys)} to ${Math.max(...ys)})`);
  const moved = ascii(`//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
createNode transform -n "t";
createNode mesh -n "tShape" -p "t";
createNode polyPlane -n "polyPlane1";
	setAttr ".w" 1;
	setAttr ".h" 1;
createNode transformGeometry -n "transformGeometry1";
createNode fourByFourMatrix -n "fourByFourMatrix1";
	setAttr ".in30" 5;
	setAttr ".in31" 2;
connectAttr "fourByFourMatrix1.output" "transformGeometry1.txf";
connectAttr "polyPlane1.out" "transformGeometry1.ig";
connectAttr "transformGeometry1.og" "tShape.i";
`);
  const xs = allCorners(moved).map((c) => c[0]);
  const yy = allCorners(moved).map((c) => c[1]);
  check(near(Math.min(...xs), 4.5) && near(Math.max(...xs), 5.5) && near(Math.min(...yy), 2), `transformGeometry: the plane moved by (5, 2, 0) (x ${Math.min(...xs)}..${Math.max(...xs)}, y from ${Math.min(...yy)})`);
}

// ---- a hidden transform keeps its geometry and marks it hidden ----
{
  const m = ascii(`//Maya ASCII 2024 scene\ncurrentUnit -l centimeter -a degree -t film;\ncreateNode transform -n "hid";\n\tsetAttr ".v" no;\ncreateNode mesh -n "hidShape" -p "hid";\n\tsetAttr ".vt[0:2]"  0 0 0 1 0 0 0 1 0;\n\tsetAttr ".ed[0:2]"  0 1 0 1 2 0 2 0 0;\n\tsetAttr ".fc[0]" -type "polyFaces" f 3 0 1 2 mu 0 3 0 1 2;\n`);
  check(m.parts.length === 1 && m.parts[0].tag === "hidden" && m.hiddenTags?.includes("hidden") === true, "a hidden transform: its part is kept and tagged hidden");
}

// ---- what the file says that Rodeo does not draw is counted, not dropped ----
{
  const m = ascii(`//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
fileInfo "url" "http://example.test/a;b";
createNode nurbsSurface -n "nurbsShape";
createNode polyExtrudeFace -n "polyExtrudeFace1";
createNode transform -n "ex";
createNode mesh -n "exShape" -p "ex";
connectAttr "polyExtrudeFace1.out" "exShape.i";
createNode file -n "file1";
	setAttr ".ftn" -type "string" "tex/brick.jpg";
`);
  check(m.skipped["nurbs surface"] === 1, "NURBS: a nurbs surface is counted in skipped");
  check(m.skipped["polyExtrudeFace"] === 1, "a modifier with no evaluation is counted by its type");
  check((m.warnings ?? []).some((w) => w.includes("tex/brick.jpg")), "a file texture is named in the warnings, not read");
  const scene = mayaSceneOf(new TextEncoder().encode(`//Maya ASCII 2024 scene
fileInfo "url" "http://example.test/a;b";
`), "x.ma");
  check(scene.fileInfo[0]?.[1] === "http://example.test/a;b", "a string keeps its ';' and '//' (the splitter reads strings whole)");
}

// ---- what must be refused ----
check(throwsWith(() => parseMaya(new TextEncoder().encode("hello world, not a scene"), "x.ma"), "is not a Maya file"), "a text that is not Maya is refused by name");
check(throwsWith(() => parseMaya(new Uint8Array([0x46, 0x4f, 0x52, 0x34, 0, 0, 0, 200, 0x4d]), "cut.mb"), "cut short"), "a binary file cut short is refused");

// ---- the binary reader: Maya's IFF chunks written here, FOR4 (32-bit) and FOR8 (64-bit) ----
function be32(n: number): number[] {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}
function be64(n: number): number[] {
  return [0, 0, 0, 0, ...be32(n)];
}
function f64(x: number): number[] {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, x, false);
  return [...new Uint8Array(b.buffer)];
}
function f32(x: number): number[] {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, x, false);
  return [...new Uint8Array(b.buffer)];
}
const str = (s: string): number[] => [...new TextEncoder().encode(s), 0];
const tagBytes = (t: string): number[] => [...t].map((c) => c.charCodeAt(0));
/** A binary file: a group or a chunk. Chunk data pads to 4 bytes (FOR4) or 8 (FOR8), and groups pad the same way. */
function writer(wide: boolean) {
  const align = wide ? 8 : 4;
  const sizeOf = (n: number): number[] => (wide ? be64(n) : be32(n));
  const pad = (n: number): number[] => new Array((align - (n % align)) % align).fill(0);
  const chunk = (tag: string, data: number[]): number[] => [...tagBytes(tag), ...(wide ? [0, 0, 0, 0] : []), ...sizeOf(data.length), ...data, ...pad(data.length)];
  const group = (tag: string, form: string, children: number[][]): number[] => {
    const body = [...tagBytes(form), ...children.flat()];
    return [...tagBytes(tag), ...(wide ? [0, 0, 0, 0] : []), ...sizeOf(body.length), ...body, ...pad(body.length)];
  };
  return { chunk, group };
}
function binaryScene(wide: boolean): Uint8Array {
  const { chunk, group } = writer(wide);
  const head = group("FOR" + (wide ? "8" : "4"), "HEAD", [
    chunk("VERS", str("2016")),
    chunk("LUNI", str("mm")),
    chunk("FINF", str("product") .concat(str("Maya 2016"))),
  ]);
  // a transform named grp, moved by (5, 0, 0)
  const grp = group("FOR" + (wide ? "8" : "4"), "XFRM", [
    chunk("CREA", [0x0c, ...str("grp")]),
    chunk("DBL3", [...str("t"), 0x20, ...f64(5), ...f64(0), ...f64(0)]),
  ]);
  // a mesh under grp that takes its input from polyCube1
  const shape = group("FOR" + (wide ? "8" : "4"), "DMSH", [
    chunk("CREA", [0x04, ...str("meshShape"), ...str("grp")]),
    chunk("FLGS", [...str("v"), 0x20]),
  ]);
  // polyCube1: 2 wide, 1 high (its default), 2 deep
  const cube = group("FOR" + (wide ? "8" : "4"), "PCUB", [
    chunk("CREA", [0x00, ...str("polyCube1")]),
    chunk("DBLE", [...str("w"), 0x24, ...f64(2)]),
    chunk("DBLE", [...str("d"), 0x24, ...f64(2)]),
  ]);
  // a blinn material (red) on the mesh's one shading group
  const mat = group("FOR" + (wide ? "8" : "4"), "RBLN", [
    chunk("CREA", [0x00, ...str("blinn1")]),
    chunk("FLT3", [...str("c"), 0x20, ...f32(1), ...f32(0), ...f32(0)]),
  ]);
  const sg = group("FOR" + (wide ? "8" : "4"), "SHAD", [chunk("CREA", [0x00, ...str("blinn1SG")])]);
  const links = group("FOR" + (wide ? "8" : "4"), "CONN", [
    chunk("CWFL", [0x00, ...str("polyCube1.out"), ...str("meshShape.i")]),
    chunk("CWFL", [0x01, ...str("meshShape.iog"), ...str("blinn1SG.dsm")]),
    chunk("CWFL", [0x00, ...str("blinn1.oc"), ...str("blinn1SG.ss")]),
  ]);
  const conn = group("LIS" + (wide ? "8" : "4"), "CONS", [links]);
  const top = group("FOR" + (wide ? "8" : "4"), "Maya", [head, grp, shape, cube, mat, sg, conn]);
  return new Uint8Array(top);
}

for (const wide of [false, true]) {
  const label = wide ? "FOR8" : "FOR4";
  const bytes = binaryScene(wide);
  const m = parseMaya(bytes, `${label}.mb`);
  const s = mayaSceneOf(bytes, `${label}.mb`);
  check(s.format === "binary" && s.version === "2016" && s.units.linear === "mm", `${label} binary: its header (version 2016, millimetres)`);
  check(triangles(m) === 12, `${label} binary: the cube from polyCube1 is 12 triangles (got ${triangles(m)})`);
  const b = bounds(m);
  check(near(b.lo[0], 4) && near(b.hi[0], 6) && near(b.hi[2], 1) && near(b.hi[1], 0.5), `${label} binary: 2 wide, 1 high, 2 deep, moved to x 4..6 (lo ${b.lo.map((v) => v.toFixed(3))}, hi ${b.hi.map((v) => v.toFixed(3))})`);
  check(m.parts[0]?.color?.r === 1 && m.parts[0]?.color?.g === 0, `${label} binary: the blinn colour (red) reaches its part`);
  check(m.frame?.mm === 1, `${label} binary: the frame is 1 millimetre a unit`);
}

// ---- the same reader on the public files, when MAYA_SAMPLES names a folder ----
const samples = process.env.MAYA_SAMPLES;
if (samples) {
  console.log("file\tversion\tunit\tnodes\tmeshes\tparts\ttriangles\tskipped\tunread");
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(ma|mb)$/i.test(f) ? [p] : [];
  });
  for (const file of walk(samples)) {
    const name = file.slice(samples.length + 1);
    try {
      const bytes = new Uint8Array(readFileSync(file));
      const scene = mayaSceneOf(bytes, name);
      const m = buildMayaModel(scene, name);
      const meshes = [...scene.nodes.values()].filter((n) => n.type === "mesh").length;
      const sk = Object.entries(m.skipped).map(([k, v]) => `${k}:${v}`).join(",") || "-";
      const un = Object.entries(scene.unread).map(([k, v]) => `${k}:${v}`).slice(0, 3).join(",") || "-";
      console.log(`${name}\t${scene.version ?? "-"}\t${scene.units.linear ?? "-"}\t${scene.nodes.size}\t${meshes}\t${m.parts.length}\t${triangles(m)}\t${sk}\t${un}`);
    } catch (e) {
      console.log(`${name}\tERROR ${(e as Error).message}`);
    }
  }
}

void ({} as MeshPart);
void parseMayaAscii;
console.log(failures === 0 ? "\nall Maya checks passed" : `\n${failures} Maya check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
