// Checks maya.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit, from each file
// three ways: parseMaya (operation 0); mayaSceneOf's scene (operation 1, sent flat and made into the scene by
// mayaFlat.ts, its byName holding the very nodes of its nodes); and buildMayaModel of read.ts's scene (operation 2, the
// scene sent flat by mayaFlat.ts's flatOfScene, probe-only). Run from web/:
//   node --expose-gc --import tsx packages/maya/src/mayaWasm.check.ts </dev/null
// On the files maya.check.ts builds (its ASCII scenes and its FOR4 and FOR8 binary scenes), on made-up .ma texts
// (createNode, setAttr with every value kind, connectAttr, parent, select, primitives with random attributes, meshes
// with face lists and tweaks), on every .ma and .mb under MAYA_SAMPLES (default: ~/Desktop/openvwx-scratch/
// version-samples/maya; files over 100 MB are skipped and counted), on each of those and of the built binary files
// cut short and with bytes changed, on made-up binary scenes (every chunk kind the reader counts as unread too) whole,
// cut and changed, and on a 500,000-triangle plane, timed. MAYA_WASM_ROUNDS scales the made-up texts and the variants
// (default 1). Then scenes changed so flatOfScene must refuse them (or may send them), and routing: mayaSceneOf's gate,
// and with no module handed over, index.ts's parseMaya and mayaSceneOf are read.ts's.
// `npx tsx scripts/rust.ts check` makes sure maya.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, facesOf } from "@rodeo.build/format";
import { buildMayaModel as buildMayaModelTs, mayaSceneOf as mayaSceneOfTs, parseMaya as parseMayaTs } from "./read.ts";
import { mayaSceneOf, mayaSceneRouted, MODULE_MIN_BYTES, MODULE_MIN_BYTES_BINARY, parseMaya } from "./index.ts";
import { flatOfScene, sceneOfFlat, type FlatScene } from "./mayaFlat.ts";
import type { MayaScene } from "./mayaScene.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../maya.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `maya.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and maya.wasm's: a trap fails, rather than falling back */
function run(f: () => unknown): unknown {
  try {
    return { model: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let models = 0;
let errors = 0;
let firstDiff = "";
let variantsFailed = 0;
function compare(file: Uint8Array, name: string): void {
  const ts = run(() => parseMayaTs(file, name));
  const rust = run(() => wasm.strict(0, [file, name]));
  compared++;
  if ("model" in (ts as object)) models++;
  else errors++;
  // and the scene (operation 1, flat, made into the scene by mayaFlat.ts), whose byName holds the nodes of its nodes
  const tsScene = run(() => mayaSceneOfTs(file, name));
  const rustScene = run(() => sceneOfFlat(wasm.strict(1, [file, name]) as FlatScene));
  const shared = (r: unknown): boolean => {
    const s = (r as { model?: MayaScene }).model;
    return !s || [...s.byName.values()].every((list) => list.every((n) => s.nodes.get(n.path) === n));
  };
  // and the model of read.ts's scene built in the module (operation 2, the scene sent flat by mayaFlat.ts)
  const scene = (tsScene as { model?: MayaScene }).model;
  let built = "";
  if (scene) {
    const flat = flatOfScene(scene);
    if (!flat) built = "built: mayaSceneOf's scene was not sent flat";
    else built = differ(run(() => wasm.strict(2, [flat, name])), run(() => buildMayaModelTs(scene, name)), "built");
  }
  const d = differ(rust, ts) || differ(rustScene, tsScene, "scene") || (shared(rustScene) ? "" : "scene: byName does not hold the nodes of nodes") || built;
  if (d) {
    variantsFailed++;
    if (!firstDiff) firstDiff = `${d}\n     in ${name} (${file.length} bytes)`;
  }
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// the comparison itself can fail: a file read under two names gives two models (its warnings name the file)
{
  const empty = enc("//Maya ASCII 2024 scene\ncurrentUnit -l centimeter;\n");
  check(differ(run(() => parseMayaTs(empty, "one.ma")), run(() => parseMayaTs(empty, "two.ma"))) !== "", "the comparison can fail: a file read under two names differs");
}

// ---- maya.check.ts's own files ------------------------------------------------------------------------------------

const CUBE_VERTS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 4 ? 1 : -1, i & 2 ? 1 : -1, i & 1 ? 1 : -1]);
const CUBE_EDGES: [number, number][] = [];
for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) if (((a ^ b) & ((a ^ b) - 1)) === 0 && a ^ b) CUBE_EDGES.push([a, b]);
const CUBE_FACES = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
function faceEdges(loop: number[]): number[] {
  return loop.map((u, k) => {
    const v = loop[(k + 1) % loop.length];
    const e = CUBE_EDGES.findIndex(([a, b]) => a === Math.min(u, v) && b === Math.max(u, v));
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

const fixedAscii: string[] = [
  `//Maya ASCII 2024 scene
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
`,
  `//Maya ASCII 2024 scene
requires maya "2024";
currentUnit -l centimeter -a degree -t film;
`,
  ...["millimeter", "centimeter", "meter", "inch", "foot", "parsec", ""].map((unit) => `//Maya ASCII 2024 scene\ncurrentUnit -l ${unit} -a degree -t film;\n${cubeText("c", null)}`),
  ...(["sphere", "cylinder", "cone", "plane", "cube", "torus"] as const).map((k) => primitive(k)),
  `//Maya ASCII 2024 scene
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
`,
  `//Maya ASCII 2024 scene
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
`,
  `//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
fileInfo "url" "http://example.test/a;b";
createNode nurbsSurface -n "nurbsShape";
createNode polyExtrudeFace -n "polyExtrudeFace1";
createNode transform -n "ex";
createNode mesh -n "exShape" -p "ex";
connectAttr "polyExtrudeFace1.out" "exShape.i";
createNode file -n "file1";
	setAttr ".ftn" -type "string" "tex/brick.jpg";
`,
  `//Maya ASCII 2024 scene\ncurrentUnit -l centimeter -a degree -t film;\ncreateNode transform -n "hid";\n\tsetAttr ".v" no;\ncreateNode mesh -n "hidShape" -p "hid";\n\tsetAttr ".vt[0:2]"  0 0 0 1 0 0 0 1 0;\n\tsetAttr ".ed[0:2]"  0 1 0 1 2 0 2 0 0;\n\tsetAttr ".fc[0]" -type "polyFaces" f 3 0 1 2 mu 0 3 0 1 2;\n`,
  // node types named as Object.prototype's keys: `skipped` counts each from 0, in both (no inherited property answers)
  `//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
createNode constructor -n "k1";
createNode mesh -n "m1";
connectAttr "k1.out" "m1.i";
createNode __proto__ -n "k2";
createNode mesh -n "m2";
connectAttr "k2.out" "m2.i";
createNode constructor -n "k3";
createNode mesh -n "m3";
connectAttr "k3.out" "m3.i";
createNode toString -n "k4";
createNode mesh -n "m4";
connectAttr "k4.out" "m4.i";
createNode mesh -n "m5";
`,
  "hello world, not a scene",
  "",
  "// only a comment\n",
  "//Maya ASCII 2024 scene\n;;;\n",
];

/** A primitive of the named kind, fed to a mesh, with attributes that differ from the defaults. */
function primitive(kind: "sphere" | "cylinder" | "cone" | "plane" | "cube" | "torus"): string {
  const map: Record<string, [string, string]> = {
    sphere: ["polySphere", `\tsetAttr ".r" 1;\n\tsetAttr ".sa" 8;\n\tsetAttr ".sh" 6;`],
    cylinder: ["polyCylinder", `\tsetAttr ".r" 1;\n\tsetAttr ".h" 2;\n\tsetAttr ".sa" 8;`],
    cone: ["polyCone", `\tsetAttr ".r" 1;\n\tsetAttr ".h" 2;\n\tsetAttr ".sa" 8;`],
    plane: ["polyPlane", `\tsetAttr ".w" 2;\n\tsetAttr ".h" 2;\n\tsetAttr ".sw" 2;\n\tsetAttr ".sh" 2;`],
    cube: ["polyCube", `\tsetAttr ".sw" 2;\n\tsetAttr ".sh" 2;\n\tsetAttr ".sd" 2;`],
    torus: ["polyTorus", `\tsetAttr ".r" 1;\n\tsetAttr ".sr" 0.25;\n\tsetAttr ".sa" 8;\n\tsetAttr ".sh" 12;`],
  };
  const [type, attrs] = map[kind]!;
  return `//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
createNode transform -n "p";
createNode mesh -n "pShape" -p "p";
createNode ${type} -n "${type}1";
${attrs}
connectAttr "${type}1.out" "pShape.i";
`;
}

// The binary scenes, as maya.check.ts writes them: FOR4 (32-bit) and FOR8 (64-bit) chunks.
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
  const head = group("FOR" + (wide ? "8" : "4"), "HEAD", [chunk("VERS", str("2016")), chunk("LUNI", str("mm")), chunk("FINF", str("product").concat(str("Maya 2016")))]);
  const grp = group("FOR" + (wide ? "8" : "4"), "XFRM", [chunk("CREA", [0x0c, ...str("grp")]), chunk("DBL3", [...str("t"), 0x20, ...f64(5), ...f64(0), ...f64(0)])]);
  const shape = group("FOR" + (wide ? "8" : "4"), "DMSH", [chunk("CREA", [0x04, ...str("meshShape"), ...str("grp")]), chunk("FLGS", [...str("v"), 0x20])]);
  const cube = group("FOR" + (wide ? "8" : "4"), "PCUB", [chunk("CREA", [0x00, ...str("polyCube1")]), chunk("DBLE", [...str("w"), 0x24, ...f64(2)]), chunk("DBLE", [...str("d"), 0x24, ...f64(2)])]);
  const mat = group("FOR" + (wide ? "8" : "4"), "RBLN", [chunk("CREA", [0x00, ...str("blinn1")]), chunk("FLT3", [...str("c"), 0x20, ...f32(1), ...f32(0), ...f32(0)])]);
  const sg = group("FOR" + (wide ? "8" : "4"), "SHAD", [chunk("CREA", [0x00, ...str("blinn1SG")])]);
  const links = group("FOR" + (wide ? "8" : "4"), "CONN", [
    chunk("CWFL", [0x00, ...str("polyCube1.out"), ...str("meshShape.i")]),
    chunk("CWFL", [0x01, ...str("meshShape.iog"), ...str("blinn1SG.dsm")]),
    chunk("CWFL", [0x00, ...str("blinn1.oc"), ...str("blinn1SG.ss")]),
  ]);
  const conn = group("LIS" + (wide ? "8" : "4"), "CONS", [links]);
  return new Uint8Array(group("FOR" + (wide ? "8" : "4"), "Maya", [head, grp, shape, cube, mat, sg, conn]));
}

for (const text of fixedAscii) compare(enc(text), "fixed.ma");
for (const wide of [false, true]) compare(binaryScene(wide), wide ? "FOR8.mb" : "FOR4.mb");
const fixedNames = fixedAscii.length + 2;
check(variantsFailed === 0, `maya.check.ts's own files read the same (${fixedNames} texts and binary scenes)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
variantsFailed = 0;

// ---- made-up .ma texts ------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const TYPES = ["transform", "transform", "mesh", "mesh", "mesh", "polyCube", "polySphere", "polyCylinder", "polyCone", "polyPlane", "polyTorus", "polyTweak", "polyTweakUV", "transformGeometry", "fourByFourMatrix", "lambert", "blinn", "standardSurface", "shadingEngine", "shadingEngine", "file", "nurbsSurface", "polyExtrudeFace", "constructor", "__proto__", "toString", "valueOf", "groupParts", "unknownThing", "polyNormal"];
const NAMES = ["a", "b", "c", "grp", "pCube1", "shape", "sg", "mat", "polyCube1", "x|y", "ns:n", "constructor", "hasOwnProperty", "shadingEngine1", "polyPlane1", "meshShape", "日本", "t"];
const ATTRS = ["t", "r", "s", "jo", "rp", "sp", "rpt", "spt", "sh", "ra", "ro", "v", "io", "w", "h", "d", "r", "sr", "sc", "vt[0:5]", "vt[3:7]", "vt[1]", "ed[0:2]", "ed[2:4]", "fc[0:1]", "fc[0]", "tk[2]", "tk[0:3]", "pt[0:3]", "in00", "in30", "in11", "in33", "c", "bc", "tc", "opacity", "ftn", "dsm", "ss", "iog[0].og[0].gcl", "iog[0].og[1].gcl", "iog", "out", "i", "ip", "inMesh", "ig", "txf", "output", "in01", "sw", "sa", "sd"];
const UNIT_POOL = ["mm", "cm", "centimeter", "meter", "inch", "foot", "yard", "mile", "km", "parsec", "", "millimeter", "ft", "constructor", "toString", "__proto__", "valueOf"];
/** the attributes that are subdivision counts or angles, given small whole numbers (a random big one would make a huge mesh) */
const SMALL_ATTRS = new Set(["sw", "sh", "sd", "sa", "sc", "ro", "io", "v"]);

const quote = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function randValue(attr: string): string {
  if (SMALL_ATTRS.has(attr) || attr === "sh") return String(attr === "v" || attr === "io" ? pick(["yes", "no", "0", "1"]) : attr === "ro" ? int(7) : 1 + int(6));
  return pick<() => string>([
    () => String(int(10)),
    () => (rand() * 20 - 10).toFixed(int(6)),
    () => pick(["-0", "1e3", "1e-3", ".5", "0x10", "NaN", "Infinity", "-Infinity", "abc", "1_0", "+2", "2e1"]),
    () => pick(["yes", "no", "on", "off"]),
    () => quote(pick(["abc", "a b", "tex/brick.jpg", "", "x\\ny", 'q\\"r', "日本", "a;b", "//not", "f 3 0 1 2"])),
    () => pick(["float3", "polyFaces", "componentList", "string", "double3", "mesh"]),
    () => `"f[${int(4)}:${int(6)}]"`,
    () => `"f[${int(4)}]"`,
    () => `"f[${int(4)}"`,
  ])();
}

/** A polyFaces list: each face a count and its edges (signed), then a `mu` set; sometimes holes and junk. */
function polyFaces(nEdges: number): string {
  const parts: string[] = [];
  const faces = 1 + int(4);
  for (let f = 0; f < faces; f++) {
    // a negative count (a tenth of the time) ends the face list, so the rest is read as junk
    const n = rand() < 0.1 ? -1 - int(3) : int(5);
    parts.push("f", String(n));
    for (let k = 0; k < n; k++) parts.push(String(int(nEdges + 2) - (rand() < 0.3 ? nEdges : 0)));
    if (rand() < 0.15) {
      const holes = rand() < 0.1 ? -1 - int(2) : int(3);
      parts.push("h", String(holes), ...Array.from({ length: Math.max(0, holes) }, () => String(int(nEdges + 2))));
    }
    if (rand() < 0.5) {
      const mu = rand() < 0.1 ? -1 - int(2) : n;
      parts.push("mu", "0", String(mu), ...Array.from({ length: Math.max(0, mu) }, () => String(int(4))));
    }
    if (rand() < 0.05) parts.push(pick(["x", "mf", "mh", "Infinity", "NaN"]));
  }
  return parts.join(" ");
}

function madeUpMa(): string {
  const lines: string[] = [];
  if (rand() < 0.8) lines.push(`//Maya ASCII ${pick(["2024", "2019.2", "2016", "8.0", "2022x"])} scene`);
  if (rand() < 0.1) lines.push("// stray comment");
  if (rand() < 0.4) lines.push(`requires maya "${pick(["2024", "2018", ""])}";`, `requires "mtoa" "3.1";`);
  if (rand() < 0.5) lines.push(`currentUnit -l ${quote(pick(UNIT_POOL))} -a ${pick(["degree", "radian", "rad", ""])} -t film;`);
  if (rand() < 0.2) lines.push(`fileInfo "product" ${quote("Maya 2024")};`);
  const created: string[] = [];
  const n = 6 + int(30);
  for (let s = 0; s < n; s++) {
    const r = rand();
    if (r < 0.2) {
      const type = pick(TYPES);
      const name = pick(NAMES);
      const parent = rand() < 0.5 && created.length ? pick(created) : null;
      created.push(name);
      lines.push(`createNode ${type}${rand() < 0.9 ? ` -n ${quote(name)}` : ""}${parent ? ` -p ${quote(parent)}` : ""};`);
    } else if (r < 0.55) {
      const attr = pick(ATTRS);
      const flag = rand() < 0.3 ? ` -type ${quote(pick(["float3", "string", "polyFaces", "componentList"]))}` : "";
      const count = 1 + int(4);
      let values: string;
      if (attr.startsWith("vt") || attr.startsWith("tk") || attr.startsWith("pt")) {
        values = Array.from({ length: 3 * count }, () => (rand() < 0.1 ? randValue("t") : String(rand() * 4 - 1))).join(" ");
      } else if (attr.startsWith("ed")) {
        values = Array.from({ length: 3 * count }, (_, k) => (k % 3 === 2 ? "0" : String(int(6)))).join(" ");
      } else if (attr.startsWith("fc")) {
        values = polyFaces(4 + int(4));
      } else if (attr.startsWith("iog") && rand() < 0.5) {
        values = `${1 + int(3)} ${quote(`f[${int(4)}:${int(5)}]`)}`;
      } else {
        values = Array.from({ length: 1 + int(3) }, () => randValue(attr)).join(" ");
      }
      const plug = rand() < 0.2 && created.length ? `.${attr}` : `${quote(created.length ? pick(created) : "a")}.${attr}`;
      lines.push(`\tsetAttr${rand() < 0.2 ? ` -s ${count}` : ""}${flag} ${plug} ${values};`);
    } else if (r < 0.7 && created.length) {
      const a = pick(created) + pick([".out", ".oc", ".output", ".iog.og[0]", ".iog", ".ig", ".txf", ""]);
      const b = pick(created) + pick([".i", ".ip", ".inMesh", ".dsm", ".ss", ".ig", ".txf", ".c", ""]);
      lines.push(`connectAttr ${quote(a)} ${quote(b)}${rand() < 0.3 ? " -na" : ""};`);
    } else if (r < 0.76 && created.length) {
      const k = rand();
      if (k < 0.4) lines.push(`parent -add -s ${quote(pick(created))} ${quote(pick(created))};`);
      else if (k < 0.8) lines.push(`parent ${quote(pick(created))} ${quote(pick(created))};`);
      else lines.push(`parent -add ${quote(pick(created))};`);
    } else if (r < 0.82 && created.length) {
      lines.push(`select -ne ${quote(pick(created))};`);
    } else if (r < 0.86) {
      lines.push(rand() < 0.5 ? `file -r "ref/${pick(["a", "b"])}.ma";` : `file ${quote("tex.png")};`);
    } else if (r < 0.9) {
      lines.push(`// ${pick(["comment", "x;y", "日本語"])}`);
    } else if (r < 0.93) {
      lines.push(`setAttr -s ${int(3)} ".iog[0].og";`);
    } else if (r < 0.96) {
      lines.push(`${pick(["select", "unknownCmd", "rename", "setAttr"])} ${quote(pick(NAMES))} ${randValue("q")};`);
    } else {
      lines.push(`createNode ${pick(["polyCube", "polySphere", "polyCylinder", "polyCone", "polyPlane", "polyTorus"])} -n ${quote(`prim${s}`)};`);
      lines.push(`\tsetAttr ".${pick(["sw", "sh", "sd", "sa", "r", "h", "w", "d", "sr"])}" ${randValue("sa")};`);
      if (created.length) lines.push(`connectAttr ${quote(`prim${s}.out`)} ${quote(`${pick(created)}.i`)};`);
    }
  }
  let text = lines.join("\n") + "\n";
  if (rand() < 0.1) text = "﻿" + text;
  return text;
}

const rounds = Number(process.env.MAYA_WASM_ROUNDS ?? 1);
const MADE_UP = 3000 * rounds;
for (let k = 0; k < MADE_UP; k++) compare(enc(madeUpMa()), `made-up ${k}.ma`);
check(variantsFailed === 0, `${MADE_UP.toLocaleString("en")} made-up .ma texts read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
variantsFailed = 0;

// ---- variants: cut short, and bytes changed (with '-', so a count can go negative: both must end the face list) ----

const CHANGES = "abcXYZ0123456789 \n\t\";|[]:.yesnof-";
function variants(file: Uint8Array, name: string, count: number, ascii: boolean): void {
  for (let k = 0; k < count; k++) {
    const r = rand();
    if (r < 0.4) {
      compare(file.slice(0, int(file.length + 1)), `${name} cut`);
    } else {
      const out = new Uint8Array(file);
      const changes = 1 + int(4);
      for (let c = 0; c < changes; c++) {
        const at = int(out.length);
        out[at] = ascii ? CHANGES.charCodeAt(int(CHANGES.length)) : int(256);
      }
      compare(out, `${name} changed`);
    }
  }
}

const samples = process.env.MAYA_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/maya`;
const sampleFiles: { path: string; name: string; size: number }[] = [];
let oversize = 0;
const walk = (dir: string): void => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ma|mb)$/i.test(f)) {
      if (statSync(p).size > 100 * 1024 * 1024) oversize++;
      else sampleFiles.push({ path: p, name: p.slice(samples.length + 1), size: statSync(p).size });
    }
  }
};
if (existsSync(samples)) walk(samples);
console.log(`${sampleFiles.length} sample file(s) under ${samples}; ${oversize} over 100 MB skipped`);
for (const s of sampleFiles) compare(new Uint8Array(readFileSync(s.path)), s.name);
check(variantsFailed === 0, `${sampleFiles.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
variantsFailed = 0;

for (const s of sampleFiles) {
  const bytes = new Uint8Array(readFileSync(s.path));
  variants(bytes, s.name, 8 * rounds, /\.ma$/i.test(s.name));
}
for (const wide of [false, true]) variants(binaryScene(wide), wide ? "FOR8.mb" : "FOR4.mb", 300 * rounds, false);

// made-up binary scenes: node groups of known and unknown type ids, every attribute chunk type and unknown ones, chunks
// before a node's name, groups inside nodes, header chunks known and not, connections with an empty plug, SLCT and FREF
// groups, top-level chunks that are not groups; whole, cut and changed
function madeUpMb(): Uint8Array {
  const wide = rand() < 0.5;
  const { chunk, group } = writer(wide);
  const FOR = "FOR" + (wide ? "8" : "4");
  const LIS = "LIS" + (wide ? "8" : "4");
  const kids: number[][] = [];
  if (rand() < 0.9) {
    const head: number[][] = [];
    for (let k = int(6); k > 0; k--) {
      const tag = pick(["VERS", "LUNI", "TUNI", "AUNI", "FINF", "PLUG", "UVER", "MADE", "CHNG", "ICON", "INFO", "OBJN", "INCL", "SYSI", "ZZZZ"]);
      head.push(chunk(tag, tag === "FINF" || tag === "PLUG" ? str(pick(NAMES)).concat(str(pick(UNIT_POOL))) : str(pick(["2016", "cm", "deg", "film", "", "日本"]))));
    }
    kids.push(group(FOR, "HEAD", head));
  }
  const made: string[] = [];
  for (let n = 1 + int(12); n > 0; n--) {
    const r = rand();
    if (r < 0.65) {
      const form = pick(["XFRM", "DMSH", "PCUB", "RBLN", "SHAD", "PPLN", "LMBT", "ZQQQ", "Maya", "SLCT", "CONS"]);
      const body: number[][] = [];
      if (rand() < 0.15) body.push(chunk(pick(["DBLE", "FLT3"]), [...str("t"), 0, ...f64(1)]));
      if (rand() < 0.9) {
        const name = pick(NAMES);
        made.push(name);
        body.push(chunk("CREA", [0, ...str(rand() < 0.05 ? "" : name), ...(rand() < 0.4 && made.length ? str(pick(made)) : [])]));
      }
      for (let a = int(6); a > 0; a--) {
        const tag = pick(["DBLE", "DBL2", "DBL3", "CMPD", "FLT2", "FLT3", "STR ", "FLGS", "ATTR", "SLCT", "MESH", "INT3"]);
        const name = pick(ATTRS);
        const vals = tag === "STR " ? str(pick(NAMES)) : tag.startsWith("FLT") ? Array.from({ length: int(4) }, () => f32(rand() * 9 - 3)).flat() : Array.from({ length: int(4) }, () => f64(rand() < 0.1 ? NaN : rand() * 9 - 3)).flat();
        body.push(chunk(tag, [...str(rand() < 0.05 ? "" : name), 0x20, ...vals, ...(rand() < 0.2 ? [1, 2, 3] : [])]));
      }
      if (rand() < 0.1) body.push(group(FOR, "XFRM", [chunk("CREA", [0, ...str("inner")])]));
      kids.push(group(FOR, form, body));
    } else if (r < 0.8) {
      const conns: number[][] = [];
      for (let c = 1 + int(4); c > 0; c--) conns.push(chunk(pick(["CWFL", "CONN"]), [0, ...str(rand() < 0.1 ? "" : `${pick(NAMES)}.out`), ...str(rand() < 0.1 ? "" : `${pick(NAMES)}.i`)]));
      kids.push(rand() < 0.5 ? group(LIS, "CONS", [group(FOR, "CONN", conns)]) : group(FOR, "CONN", conns));
    } else if (r < 0.9) {
      kids.push(group(FOR, "SLCT", [chunk("SLCT", [...new TextEncoder().encode(pick(NAMES)), 0, 0]), chunk("DBL3", [...str("t"), 0x20, ...f64(1), ...f64(2), ...f64(3)]), chunk("FLGS", [0])]));
    } else if (r < 0.95) {
      kids.push(group(FOR, "FREF", [chunk(pick(["FREF", "FRDI", "XXXX"]), str(`ref/${pick(NAMES)}.mb`))]));
    } else {
      kids.push(chunk(pick(["PLUG", "ZZZZ"]), str("x")));
    }
  }
  return new Uint8Array(group(FOR, "Maya", kids));
}
for (let k = 0; k < 600 * rounds; k++) {
  const file = madeUpMb();
  compare(file, `made-up ${k}.mb`);
  variants(file, `made-up ${k}.mb`, 2, false);
}
check(variantsFailed === 0, `the samples and the built binary files, cut and changed, read the same (${compared.toLocaleString("en")} read so far)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
variantsFailed = 0;

// ---- big, timed ---------------------------------------------------------------------------------------------------

{
  const big = enc(`//Maya ASCII 2024 scene
currentUnit -l centimeter -a degree -t film;
createNode transform -n "big";
createNode mesh -n "bigShape" -p "big";
createNode polyPlane -n "polyPlane1";
	setAttr ".sw" 500;
	setAttr ".sh" 500;
connectAttr "polyPlane1.out" "bigShape.i";
`);
  let t = performance.now();
  const ts = parseMayaTs(big, "big.ma");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(0, [big, "big.ma"]);
  const rustMs = performance.now() - t;
  const faces = ts.parts.reduce((s, p) => s + facesOf(p).length, 0);
  check(differ(rust, ts) === "", `a plane of ${faces.toLocaleString("en")} triangles reads the same: TypeScript ${tsMs.toFixed(0)} ms, maya.wasm ${rustMs.toFixed(0)} ms`);
}
const biggest = [...sampleFiles].sort((a, b) => b.size - a.size)[0];
if (biggest) {
  const bytes = new Uint8Array(readFileSync(biggest.path));
  let t = performance.now();
  parseMayaTs(bytes, biggest.name);
  const tsMs = performance.now() - t;
  t = performance.now();
  wasm.strict(0, [bytes, biggest.name]);
  const rustMs = performance.now() - t;
  console.log(`     the biggest sample (${biggest.name}, ${biggest.size.toLocaleString("en")} bytes): TypeScript ${tsMs.toFixed(1)} ms, maya.wasm ${rustMs.toFixed(1)} ms`);
}

// ---- scenes not as mayaSceneOf makes them --------------------------------------------------------------------------

// flatOfScene refuses what the module could not be handed as it is (operation 2 would read it otherwise than read.ts),
// and sends a scene changed in ways the module reads alike
{
  const fresh = (): MayaScene => mayaSceneOfTs(enc(fixedAscii[0]!), "x.ma");
  const first = (s: MayaScene) => [...s.nodes.values()][0]!;
  const changes: [string, (s: MayaScene) => void, boolean][] = [
    ["a node keyed other than by its path", (s) => { const n = first(s); s.nodes.delete(n.path); s.nodes.set("|elsewhere", n); }, false],
    ["byName naming a node that is not the first of its name", (s) => { const n = first(s); s.byName.set(n.name, [{ ...n }]); }, false],
    ["byName missing a name", (s) => { s.byName.delete(first(s).name); }, false],
    ["a value that is neither a number nor a text", (s) => { [...first(s).attrs.values()][0]![0]!.values.push(true as unknown as number); }, false],
    ["a NaN start", (s) => { [...first(s).attrs.values()][0]![0]!.start = NaN; }, false],
    ["an undefined linear unit", (s) => { (s.units as { linear: unknown }).linear = undefined; }, false],
    ["a byName entry with no nodes", (s) => { s.byName.set("nobody", []); }, true],
    ["an undefined angle unit", (s) => { (s.units as { angle: unknown }).angle = undefined; }, true],
    ["a warning and a reference added", (s) => { s.warnings.push("w"); s.references.push("r.ma"); }, true],
  ];
  for (const [what, change, sent] of changes) {
    const s = fresh();
    change(s);
    const flat = flatOfScene(s);
    const ok = sent ? flat !== null && differ(run(() => wasm.strict(2, [flat, "x.ma"])), run(() => buildMayaModelTs(s, "x.ma"))) === "" : flat === null;
    check(ok, `${what}: ${sent ? "sent, and built as read.ts builds it" : "not sent"}`);
  }
}

// ---- routing ---------------------------------------------------------------------------------------------------------

{
  const small = enc(fixedAscii[0]!);
  check(!mayaSceneRouted(small) && differ(mayaSceneOf(small, "x.ma"), mayaSceneOfTs(small, "x.ma")) === "", "mayaSceneOf reads a file under the gate in read.ts");
  const big = enc(`//Maya ASCII 2024 scene\n${"createNode transform -n \"t\";\n\tsetAttr \".t\" -type \"double3\" 1 2 3 ;\n".repeat(5000)}`);
  check(mayaSceneRouted(big) && differ(mayaSceneOf(big, "x.ma"), mayaSceneOfTs(big, "x.ma")) === "", `mayaSceneOf reads ASCII of ${MODULE_MIN_BYTES.toLocaleString("en")} bytes and more in the module, to read.ts's scene`);
  // a binary scene of MODULE_MIN_BYTES_BINARY and more: routed, and read to read.ts's scene (binary was kept in read.ts
  // until scene.rs's held texts made the module's scene win warm)
  const bigBin = binaryBig();
  check(mayaSceneRouted(bigBin) && differ(mayaSceneOf(bigBin, "x.mb"), mayaSceneOfTs(bigBin, "x.mb")) === "", `mayaSceneOf reads binary of ${MODULE_MIN_BYTES_BINARY.toLocaleString("en")} bytes and more in the module, to read.ts's scene`);
  const smallBin = binaryScene(true);
  check(!mayaSceneRouted(smallBin) && differ(mayaSceneOf(smallBin, "x.mb"), mayaSceneOfTs(smallBin, "x.mb")) === "", "mayaSceneOf reads a binary file under the gate in read.ts");
}

/** A wide binary scene of transforms, MODULE_MIN_BYTES_BINARY long and more. */
function binaryBig(): Uint8Array {
  const { chunk, group } = writer(true);
  const kids: number[][] = [group("FOR8", "HEAD", [chunk("VERS", str("2016")), chunk("LUNI", str("mm"))])];
  let size = 0;
  for (let i = 0; size < MODULE_MIN_BYTES_BINARY; i++) {
    const k = group("FOR8", "XFRM", [chunk("CREA", [0x0c, ...str(`grp${i}`)]), chunk("DBL3", [...str("t"), 0x20, ...f64(i), ...f64(0.5), ...f64(0)])]);
    kids.push(k);
    size += k.length;
  }
  return new Uint8Array(group("FOR8", "Maya", kids));
}

await wasm.use(null);
{
  const big = enc(`//Maya ASCII 2024 scene\n${"createNode transform -n \"t\";\n".repeat(10000)}`);
  check(differ(mayaSceneOf(big, "x.ma"), mayaSceneOfTs(big, "x.ma")) === "", "with no module, index.ts's mayaSceneOf is read.ts's");
}
{
  const text = enc(fixedAscii[0]!);
  check(wasm.call(0, [text, "x.ma"]) === NO_WASM && !wasm.inUse(), "with no module handed over, the slot gives NO_WASM");
  check(differ(parseMaya(text, "x.ma"), parseMayaTs(text, "x.ma")) === "", "with no module, index.ts's parseMaya is read.ts's");
  const bin = binaryScene(true);
  check(differ(parseMaya(bin, "x.mb"), parseMayaTs(bin, "x.mb")) === "", "with no module, index.ts's parseMaya is read.ts's on a binary file");
}

console.log(`\n${compared.toLocaleString("en")} files compared: ${models.toLocaleString("en")} read to a model, ${errors.toLocaleString("en")} refused with an error`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
