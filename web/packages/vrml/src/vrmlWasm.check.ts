// Checks vrml.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/vrml/src/vrmlWasm.check.ts </dev/null
// On scenes made up here (VRML 1.0, VRML97 and X3D classic text, X3D XML, PROTOs, USE, Inlines beside the scene, textures
// in data URIs, lines, points, extrusions, elevation grids and bad numbers), each whole, cut, line-dropped and scrambled;
// on the samples under VRML_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/wrl, recursively, each file read
// with the other files of its folder beside it); and on a big scene, timed. Set VRML_WASM_ROUNDS for more made-up scenes
// (default 1). `npx tsx scripts/rust.ts check` makes sure vrml.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parseVrml as parseVrmlTs } from "./read.ts";
import { parseVrml } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../vrml.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `vrml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Files = ReadonlyMap<string, Uint8Array> | undefined;

/** read.ts's model or message, and vrml.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, files: Files, name: string): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parseVrmlTs(file, files, name)), rust: run(() => wasm.strict(0, [file, files, name])) };
}

let compared = 0;
let modelled = 0;
let firstDiff = "";
function compare(file: Uint8Array, files: Files, name: string, label = ""): void {
  const { ts, rust } = both(file, files, name);
  compared++;
  if (typeof rust === "object" && rust !== null && "model" in rust) modelled++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label || name}: ${JSON.stringify(new TextDecoder().decode(file).slice(0, 300))}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---- the check's own scenes -------------------------------------------------------------------------------------

const CUBE_POINTS = "-1 -1 1, 1 -1 1, 1 1 1, -1 1 1, -1 -1 -1, 1 -1 -1, 1 1 -1, -1 1 -1";
const CUBE_INDEX = "0 1 2 3 -1, 4 7 6 5 -1, 0 4 5 1 -1, 1 5 6 2 -1, 2 6 7 3 -1, 3 7 4 0 -1";

const FIXED: string[] = [
  `#VRML V2.0 utf8
Transform { translation 1 2 3 children [
  Shape { appearance Appearance { material Material { diffuseColor 1 0 0 transparency 0.5 } }
    geometry IndexedFaceSet { coord Coordinate { point [ ${CUBE_POINTS} ] } coordIndex [ ${CUBE_INDEX} ] } } ] }
`,
  `#VRML V2.0 utf8
DEF A Shape { geometry Box { size 2 2 2 } }
Transform { translation 5 0 0 children [ USE A ] }
Transform { rotation 0 1 0 1.5708 children [ USE A ] }
`,
  `#VRML V2.0 utf8
PROTO Blob [ field SFColor c 0 0 1 field SFFloat r 1 ] {
  Shape { appearance Appearance { material Material { diffuseColor IS c } }
    geometry Sphere { radius IS r } } }
Blob { c 0 1 0 r 2 }
Blob { }
`,
  `#VRML V2.0 utf8
Shape { geometry Extrusion { crossSection [ 0 0, 1 0, 1 1, 0 1 ] spine [ 0 0 0, 0 0 1, 0 0 2 ] } }
Shape { geometry Cylinder { radius 0.5 height 2 } }
Shape { geometry Cone { bottomRadius 1 height 2 } }
Shape { geometry ElevationGrid { xDimension 3 zDimension 2 xSpacing 1 zSpacing 1 height [ 0 1 2 3 4 5 ] } }
`,
  `#VRML V2.0 utf8
Shape { geometry IndexedLineSet { coord Coordinate { point [ 0 0 0, 1 0 0, 1 1 0 ] } coordIndex [ 0 1 2 -1 ] } }
Shape { geometry PointSet { coord Coordinate { point [ 0 0 0, 2 0 0 ] } } }
`,
  `#VRML V2.0 utf8
Switch { whichChoice 1 choice [ Shape { geometry Box {} } Shape { geometry Sphere {} } ] }
LOD { level [ Shape { geometry Box {} } ] }
ROUTE A.x TO B.y
Inline { url "missing.wrl" }
`,
  `#VRML V2.0 utf8
Shape { appearance Appearance { texture PixelTexture { image 2 2 3 0xff0000 0x00ff00 0x0000ff 0xffffff } }
  geometry IndexedFaceSet { coord Coordinate { point [ 0 0 0, 1 0 0, 0 1 0 ] } coordIndex [ 0 1 2 -1 ]
    texCoord TextureCoordinate { point [ 0 0, 1 0, 0 1 ] } texCoordIndex [ 0 1 2 -1 ] } } }
`,
  `#VRML V2.0 utf8
Shape { appearance Appearance { texture ImageTexture { url "data:image/png;base64,iVBORw0KGgo=" } }
  geometry Box {} }
Shape { appearance Appearance { texture ImageTexture { url "nothere.png" } }
  geometry Box {} }
`,
  `#VRML V1.0 ascii
Separator {
  Translation { translation 1 0 0 }
  Material { diffuseColor [ 0 1 0 ] }
  Coordinate3 { point [ 0 0 0, 1 0 0, 0 1 0 ] }
  ShapeHints { vertexOrdering CLOCKWISE }
  IndexedFaceSet { coordIndex [ 0 1 2 -1 ] }
  Cube { width 2 height 2 depth 2 }
}
`,
  `#VRML V1.0 ascii
Separator { Translation { translation 0 0 5 } Sphere { radius 2 } }
Separator { Cylinder { parts ALL } }
`,
  `<?xml version="1.0" encoding="UTF-8"?>
<X3D profile="Immersive" version="3.3"><head><unit category="length" conversionFactor="0.001"/></head>
<Scene><Transform translation="1 2 3"><Shape><Appearance><Material diffuseColor="0 0 1"/></Appearance>
<IndexedFaceSet coordIndex="0 1 2 -1"><Coordinate point="0 0 0 1 0 0 0 1 0"/></IndexedFaceSet></Shape></Transform></Scene></X3D>
`,
  `<?xml version="1.0"?><X3D><Scene><Shape DEF="a"><Box size="1 2 3"/></Shape><Shape USE="a"/></Scene></X3D>`,
  `<?xml version="1.0"?><x3d><Scene></Scene></x3d>`,
  `<?xml version="1.0"?><X3D><Scene><Shape><Box`,
  `not a scene at all`,
  ``,
  `#VRML V2.0 utf8\nShape { geometry IndexedFaceSet { coord Coordinate { point [ 0 0 0, 1 0 0, 0 1 0 ] } coordIndex [ 0 1 2 -0x10 ] } }\n`,
  `#VRML V2.0 utf8\nShape { geometry IndexedFaceSet { coord Coordinate { point [ 0 0 0, 1 0 0, 0 1 0 ] } coordIndex [ 0 1 1.5 -1 ] } }\n`,
  `#VRML V2.0 utf8\nDEF X Transform { children [ USE X ] }\n`,
];
for (const [i, t] of FIXED.entries()) compare(enc(t), undefined, `fixed ${i}.wrl`);
check(!firstDiff, `the check's own scenes read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up scenes ---------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const num = (): string =>
  pick([
    () => String(int(10)),
    () => (rand() * 20 - 10).toFixed(int(6)),
    () => "-0",
    () => "1e3",
    () => ".5",
    () => "-0x10",
    () => "0x1f",
    () => "+2",
    () => "1.5",
    () => "NaN",
    () => "1e400",
  ])();
const nums = (n: number): string => Array.from({ length: n }, () => num()).join(" ");
const idx = (n: number): string => Array.from({ length: n }, () => (rand() < 0.9 ? String(int(8)) : pick(["-1", "1.5", "99", "-0x2"]))).join(" ");

function shape(): string {
  const kind = pick(["ifs", "box", "sphere", "cyl", "cone", "ext", "elev", "lines", "points", "lineset", "dim", "strip", "fan", "qs", "tri"]);
  const geom: Record<string, () => string> = {
    ifs: () => `IndexedFaceSet { coord Coordinate { point [ ${nums(12)} ] } coordIndex [ ${idx(12)} ] colorPerVertex ${pick(["TRUE", "FALSE"])} color Color { color [ ${nums(9)} ] } colorIndex [ ${idx(4)} ] ccw ${pick(["TRUE", "FALSE"])} }`,
    box: () => `Box { size ${num()} ${num()} 2 }`,
    sphere: () => `Sphere { radius ${num()} }`,
    cyl: () => `Cylinder { radius 1 height ${num()} side ${pick(["TRUE", "FALSE"])} }`,
    cone: () => `Cone { bottomRadius ${num()} height 2 bottom FALSE }`,
    ext: () => `Extrusion { crossSection [ ${nums(2 * int(5))} ] spine [ ${nums(3 * int(5))} ] scale [ 1 1, 2 2 ] }`,
    elev: () => `ElevationGrid { xDimension ${int(4)} zDimension ${int(4)} height [ ${nums(int(12))} ] }`,
    lines: () => `IndexedLineSet { coord Coordinate { point [ ${nums(9)} ] } coordIndex [ ${idx(6)} ] color Color { color [ ${nums(6)} ] } }`,
    points: () => `PointSet { coord Coordinate { point [ ${nums(6)} ] } }`,
    lineset: () => `LineSet { coord Coordinate { point [ ${nums(9)} ] } vertexCount [ ${int(4)} ${int(4)} ] }`,
    dim: () => `IndexedFaceSet { coord Coordinate { point [ ${nums(9)} ] } coordIndex [ ${idx(4)} ] }`,
    strip: () => `IndexedTriangleStripSet { coord Coordinate { point [ ${nums(9)} ] } index [ ${idx(6)} -1 ${idx(4)} ] }`,
    fan: () => `TriangleFanSet { coord Coordinate { point [ ${nums(9)} ] } fanCount [ ${int(5)} ] }`,
    qs: () => `QuadSet { coord Coordinate { point [ ${nums(12)} ] } }`,
    tri: () => `IndexedTriangleSet { coord Coordinate { point [ ${nums(9)} ] } index [ ${idx(6)} ] }`,
  };
  const appearance = rand() < 0.6
    ? `appearance Appearance { material Material { diffuseColor ${pick(["0.2 0.4 0.6", "1 0 0", "-1 2 3"])} transparency ${pick(["0", "0.5", "1"])} } ${rand() < 0.3 ? `texture ImageTexture { url ${pick(['"a.png"', '"b.jpg"', '"data:image/png;base64,AAA="', '"data:image/gif;base64,AA"', '"missing.png"'])} }` : ""} ${rand() < 0.2 ? "textureTransform TextureTransform { scale 2 3 rotation 0.5 }" : ""} }`
    : "";
  return `Shape { ${appearance} geometry ${geom[kind]!()} }`;
}

function node(depth: number): string {
  if (depth > 3 || rand() < 0.35) return shape();
  const k = pick(["Transform", "Group", "Switch", "LOD", "DEF", "USE", "Inline", "Proto"]);
  if (k === "Transform") return `Transform { translation ${nums(3)} rotation ${nums(4)} scale ${nums(3)} children [ ${node(depth + 1)} ${node(depth + 1)} ] }`;
  if (k === "Group") return `Group { children [ ${node(depth + 1)} ] }`;
  if (k === "Switch") return `Switch { whichChoice ${int(3)} choice [ ${node(depth + 1)} ${node(depth + 1)} ] }`;
  if (k === "LOD") return `LOD { level [ ${node(depth + 1)} ] }`;
  if (k === "DEF") return `DEF N${int(4)} ${shape()}`;
  if (k === "USE") return `USE N${int(4)}`;
  if (k === "Inline") return `Inline { url ${pick(['"other.wrl"', '"self.wrl"', '"Missing.wrl"', '"deep.wrl"'])} }`;
  return `Blob { c ${nums(3)} r ${num()} }`;
}

const PROTO_DEF = `PROTO Blob [ field SFColor c 0 0 1 field SFFloat r 1 ] { Shape { appearance Appearance { material Material { diffuseColor IS c } } geometry Sphere { radius IS r } } }`;
const EXTERN = `EXTERNPROTO Ext [ field SFFloat r ] "other.wrl"`;

function scene(): string {
  const head = pick(["#VRML V2.0 utf8", "#X3D V3.3 utf8", "#VRML V1.0 ascii"]);
  if (head === "#VRML V1.0 ascii") {
    const body = Array.from({ length: 1 + int(3) }, () =>
      pick([
        `Separator { Translation { translation ${nums(3)} } Material { diffuseColor [ ${nums(3)}, ${nums(3)} ] } Coordinate3 { point [ ${nums(9)} ] } ShapeHints { vertexOrdering ${pick(["CLOCKWISE", "COUNTERCLOCKWISE"])} } IndexedFaceSet { coordIndex [ ${idx(8)} ] materialIndex [ 0 1 ] } }`,
        `Separator { MaterialBinding { value ${pick(["PER_FACE", "OVERALL", "PER_VERTEX"])} } Coordinate3 { point [ ${nums(9)} ] } PointSet { startIndex ${num()} numPoints ${int(4)} } }`,
        `Separator { Texture2 { filename ${pick(['"a.png"', '""'])} } TextureCoordinate2 { point [ ${nums(6)} ] } Cube { width 1 } }`,
        `Separator { Scale { scaleFactor ${nums(3)} } MatrixTransform { matrix [ ${nums(16)} ] } Cone { parts SIDES } }`,
        `WWWInline { name "other.wrl" }`,
      ]),
    );
    return `${head}\n${body.join("\n")}\n`;
  }
  const parts: string[] = [];
  if (rand() < 0.3) parts.push(PROTO_DEF);
  if (rand() < 0.2) parts.push(EXTERN);
  if (rand() < 0.3) parts.push(`UNIT length mm ${pick(["1000", "0.001", "2"])}`);
  const n = 1 + int(4);
  for (let i = 0; i < n; i++) parts.push(node(0));
  if (rand() < 0.2) parts.push(`Blob { c 1 0 0 }`);
  return `${head}\n${parts.join("\n")}\n`;
}

const xmlScene = (): string => {
  const shapeXml = (): string => {
    const kind = pick(["IndexedFaceSet", "Box", "Sphere", "Cylinder", "IndexedLineSet", "PointSet", "Extrusion"]);
    const attrs = kind === "IndexedFaceSet" ? `coordIndex="${idx(6)}"` : kind === "Box" ? `size="${num()} 2 1"` : kind === "Sphere" ? `radius="${num()}"` : "";
    const inner = kind === "IndexedFaceSet" || kind === "IndexedLineSet" || kind === "PointSet" ? `<Coordinate point="${nums(9)}"/>` : "";
    return `<Shape${rand() < 0.3 ? ` DEF="d${int(3)}"` : ""}><Appearance><Material diffuseColor="${nums(3)}"/>${rand() < 0.3 ? `<ImageTexture url='"x.png"'/>` : ""}</Appearance><${kind} ${attrs}>${inner}</${kind}></Shape>`;
  };
  const unit = rand() < 0.3 ? `<unit category="length" conversionFactor="${pick(["0.001", "2", "-1", "0"])}"/>` : "";
  return `<?xml version="1.0"?><X3D><head>${unit}</head><Scene><Transform translation="${nums(3)}">${shapeXml()}${shapeXml()}</Transform>${rand() < 0.3 ? `<Shape USE="d1"/>` : ""}</Scene></X3D>`;
};

function madeUp(): string {
  const r = rand();
  const base = r < 0.6 ? scene() : xmlScene();
  if (r > 0.9) return base.replace(/\d/, pick(["", "x", "9", "-"]));
  const q = rand();
  if (q < 0.1) return base.slice(0, int(base.length));
  if (q < 0.15) {
    const lines = base.split("\n");
    lines.splice(int(lines.length), 1);
    return lines.join("\n");
  }
  if (q < 0.2) {
    const pos = int(base.length);
    return base.slice(0, pos) + pick(["{", "}", "[", "]", '"', "#", ":", "-", "1e", "\\"])! + base.slice(pos);
  }
  return base;
}

const sibling = new Map<string, Uint8Array>([
  ["other.wrl", enc(`#VRML V2.0 utf8\nShape { geometry IndexedFaceSet { coord Coordinate { point [ 0 0 0 1 0 0 0 1 0 ] } coordIndex [ 0 1 2 -1 ] } }\n`)],
  ["self.wrl", enc(`#VRML V2.0 utf8\nInline { url "self.wrl" }\n`)],
  ["deep.wrl", enc(`#VRML V2.0 utf8\nInline { url "other.wrl" }\nTransform { children [ Shape { geometry Box {} } ] }\n`)],
]);

const rounds = Number(process.env.VRML_WASM_ROUNDS ?? 1);
for (let k = 0; k < 3000 * rounds; k++) {
  const text = madeUp();
  const withFiles = rand() < 0.4;
  compare(enc(text), withFiles ? sibling : undefined, pick(["model.wrl", "", "日本.x3d", "deep.wrl"]), `made-up ${k}`);
}
check(!firstDiff, `${(3000 * rounds).toLocaleString("en")} made-up scenes, whole, cut, changed and scrambled, read the same (${modelled} of ${compared} gave a model)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples: each file with the others of its folder beside it ------------------------------------------------

const root = process.env.VRML_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/wrl`;
function walkFiles(dir: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkFiles(p, out);
    else if (/\.(wrl|x3d|x3dv|wrz|vrml)$/i.test(name)) out.push(p);
  }
}
if (existsSync(root)) {
  const found: string[] = [];
  walkFiles(root, found);
  let n = 0;
  for (const p of found) {
    const dir = p.slice(0, p.lastIndexOf("/"));
    const beside = new Map<string, Uint8Array>();
    for (const name of readdirSync(dir)) {
      const q = join(dir, name);
      if (!statSync(q).isDirectory()) beside.set(name.toLowerCase(), readFileSync(q));
    }
    compare(readFileSync(p), beside, p.slice(p.lastIndexOf("/") + 1), p);
    n++;
  }
  check(!firstDiff, `${n} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no VRML sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 250;
  const pts: string[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) pts.push(`${x / n} ${y / n} ${Math.sin(x / 9) * Math.cos(y / 7)}`);
  const index: string[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      index.push(`${a} ${a + 1} ${a + n + 2} -1`, `${a} ${a + n + 2} ${a + n + 1} -1`);
    }
  const big = enc(`#VRML V2.0 utf8
Transform { translation 1 2 3 children [ Shape { appearance Appearance { material Material { diffuseColor 0.4 0.5 0.6 } }
  geometry IndexedFaceSet { coord Coordinate { point [ ${pts.join(", ")} ] } coordIndex [ ${index.join(", ")} ] } } ] }
`);
  let t = performance.now();
  const ts = parseVrmlTs(big, undefined, "big");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = parseVrml(big, undefined, "big");
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB scene of ${(2 * n * n).toLocaleString("en")} faces reads the same: TypeScript ${tsMs.toFixed(0)} ms, vrml.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0), undefined, ""]) === NO_WASM && differ(parseVrml(enc(FIXED[0]!), undefined, "cube"), parseVrmlTs(enc(FIXED[0]!), undefined, "cube")) === "", "with no module, parseVrml is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
