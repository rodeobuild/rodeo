// Checks sh3d.wasm (the Rust in ../rust) against read.ts: the same parts, cuts or error message, to the bit. Run from web/:
//   npx tsx packages/sh3d/src/sh3dWasm.check.ts </dev/null
// On homes made up here (every element, level, option and material the reader handles, models in OBJ, Collada and zips,
// textures present, absent and not images, and the same homes cut short and scrambled), on SH3D_SAMPLES (default:
// ~/Desktop/openvwx-scratch/version-samples/sh3d, recursively) with their sibling files, and on a big home, timed.
// SH3D_WASM_ROUNDS sets how many made-up homes per round (default 1500). `npx tsx scripts/rust.ts check` makes sure
// sh3d.wasm was built from the Rust as it is.

import { deflateSync } from "node:zlib";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { csgLimit } from "@rodeo.build/vwx/csg";
import { readSh3d as readSh3dTs, sh3dCuts as sh3dCutsTs } from "./read.ts";
import { readSh3d, sh3dCuts } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../sh3d.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `sh3d.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- zips and homes made up here ------------------------------------------------------------------------------------

/** A zip archive of stored entries (the reader reads it as any zip). */
function zipOf(files: Record<string, string | Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const body = typeof data === "string" ? enc.encode(data) : data;
    const nameBytes = enc.encode(name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, body.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, body.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local, body);
    centrals.push(central);
    offset += local.length + body.length;
  }
  const dirSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  const all = [...locals, ...centrals, end];
  const out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let p = 0;
  for (const a of all) {
    out.set(a, p);
    p += a.length;
  }
  return out;
}

/** A zip of deflated entries (the reader inflates them). */
function zipDeflated(name: string, data: string): Uint8Array {
  const raw = deflateSync(new TextEncoder().encode(data), { level: 9 }).subarray(2);
  const enc = new TextEncoder();
  const nameBytes = enc.encode(name);
  const local = new Uint8Array(30 + nameBytes.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(8, 8, true);
  lv.setUint32(18, raw.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  const central = new Uint8Array(46 + nameBytes.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(20, raw.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, nameBytes.length, true);
  central.set(nameBytes, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length + raw.length, true);
  const out = new Uint8Array(local.length + raw.length + central.length + end.length);
  out.set(local, 0);
  out.set(raw, local.length);
  out.set(central, local.length + raw.length);
  out.set(end, local.length + raw.length + central.length);
  return out;
}

const home = (body: string, attrs = "wallHeight='250.0'"): string => `<?xml version='1.0'?>\n<home version='5300' name='test' ${attrs}>\n${body}\n</home>\n`;
const boxObj = `v 0 0 0\nv 2 0 0\nv 2 1 0\nv 0 1 0\nv 0 0 4\nv 2 0 4\nv 2 1 4\nv 0 1 4\nf 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 4 8 5 1\n`;
const wedgeObj = `v 0 0 0\nv 0 1 0\nv 0 0 1\nv 2 0 0\nf 1 2 3\nf 1 4 2\nf 1 3 4\nf 2 4 3\n`;
const twoMatObj = `mtllib box2.mtl\nv 0 0 0\nv 2 0 0\nv 2 1 0\nv 0 1 0\nv 0 0 4\nv 2 0 4\nv 2 1 4\nv 0 1 4\ng a\nusemtl red\nf 1 2 3 4\nf 5 8 7 6\ng b\nusemtl grey\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 4 8 5 1\n`;
const twoMatMtl = `newmtl red\nKd 1 0 0\nnewmtl grey\nKd 0.5 0.5 0.5\n`;
const colladaBox = `<?xml version="1.0" encoding="UTF-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit meter="0.01" name="cm"/><up_axis>Y_UP</up_axis></asset>
<library_geometries><geometry id="g"><mesh>
<source id="pos"><float_array id="pa" count="24">0 0 0 2 0 0 2 1 0 0 1 0 0 0 4 2 0 4 2 1 4 0 1 4</float_array>
<technique_common><accessor count="8" source="#pa" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="vs"><input semantic="POSITION" source="#pos"/></vertices>
<triangles count="12" material="m1"><input semantic="VERTEX" source="#vs" offset="0"/><p>0 2 1 0 3 2 4 5 6 4 6 7 0 1 5 0 5 4 3 6 2 3 7 6 0 4 7 0 7 3 1 2 6 1 6 5</p></triangles>
</mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene id="s"><node id="n"><instance_geometry url="#g"><bind_material><technique_common><instance_material symbol="m1" target="#m1"/></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#s"/></scene>
</COLLADA>
`;
const colladaLines = colladaBox.replace("</mesh>", `<lines count="1" material="m1"><input semantic="VERTEX" source="#vs" offset="0"/><p>0 1</p></lines></mesh>`);
const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
const gifBytes = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0]);
const notImage = new TextEncoder().encode("plain text, not a picture");

// the pieces of the made-up homes: the model names the zip gives, each a kind of entry the reader reads
const MODELS: Record<string, string | Uint8Array> = {
  "box.obj": boxObj,
  "wedge.obj": wedgeObj,
  "twomat.obj": twoMatObj,
  "box2.mtl": twoMatMtl,
  "box.dae": colladaBox,
  "lines.dae": colladaLines,
  "sub/box.dae": colladaBox,
  "models/tex.png": pngBytes,
  "tex.gif": gifBytes,
  "note.txt": notImage,
};

// ---- the random parts of a made-up home -----------------------------------------------------------------------------

let seed = 7;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;

/** A number as the files give it, now and then a bad one (NaN, empty, a sign, a hex, a huge one). */
const numText = (base: number): string =>
  chance(0.04) ? pick(["", "abc", "NaN", "-0", "1e400", "0x10", "+3", " 2 ", "-1", "Infinity"]) : String(Math.round(base * (rand() * 2 - 0.5) * 100) / 100);
const attrsOf = (kv: Array<[string, string | undefined]>): string => kv.filter(([, v]) => v !== undefined).map(([k, v]) => `${k}='${v}'`).join(" ");
const ARGB = ["ff0000ff", "00ff0000", "80112233", "ffffffff", "0000aaff", "abc", "12345678", "00000000", "ZZZZZZZZ", ""];

/** A level element, in the home's order. */
function levelsOf(n: number): string {
  let out = "";
  for (let i = 0; i < n; i++) {
    out += `<level id='L${i}' name='${pick(["Ground", "First", "", "Roof"])}' elevation='${i * 300}' elevationIndex='${i}' floorThickness='${pick(["12", "0", "bad"])}' height='${pick(["250", "300", ""])}' ${chance(0.2) ? "viewable='false'" : ""} ${chance(0.1) ? "visible='false'" : ""}/>\n`;
  }
  return out;
}

const levelId = (n: number): string | undefined => (chance(0.5) ? undefined : pick([`L${int(Math.max(1, n))}`, "L9", "", "missing"]));

function wallEl(n: number): string {
  const xs = numText(800);
  const arc = chance(0.15) ? pick(["0.5", "-1.2", "3.14159", "6.283185307179586", "-6.5", "12.6", "1e9", "0", "7"]) : chance(0.1) ? "" : numText(1);
  return `<wall ${attrsOf([
    ["id", chance(0.9) ? `w${n}` : undefined],
    ["xStart", xs],
    ["yStart", numText(500)],
    ["xEnd", chance(0.05) ? xs : numText(800)],
    ["yEnd", numText(500)],
    ["thickness", chance(0.1) ? undefined : numText(15)],
    ["height", chance(0.7) ? numText(250) : undefined],
    ["heightAtEnd", chance(0.3) ? numText(200) : undefined],
    ["arcExtent", chance(0.4) ? arc : undefined],
    ["level", levelId(3)],
    ["leftSideColor", chance(0.3) ? pick(ARGB) : undefined],
    ["rightSideColor", chance(0.2) ? pick(ARGB) : undefined],
    ["topColor", chance(0.1) ? pick(ARGB) : undefined],
  ])}/>\n`;
}

const SHAPES = [
  "M0,0 v1 h1 v-1 z",
  "M0,0 L1,0 L1,1 L0,1 Z",
  "M0,0 L0.5,0 L0.5,0.6 A0.25,0.25 0 0 1 0,0.6 Z",
  "M0,0 C0.2,0 0.8,0 1,0 L1,1 Q0.5,1.4 0,1 Z",
  "M0,1 S0.3,0.2 0.6,1 T1,1 L1,0 Z",
  "M0.1,0.1 h0.8 v0.8 h-0.8 Z M0.3,0.3 h0.4 v0.4 h-0.4 Z",
  "M0,0 L1,0 L1,1 L0,1 M0,0 L1,1",
  "M0,0 L1,0",
  "<svg><path d='M0,0'/></svg>",
  "M0,0 L1 Q 0.5 2 0 1 z",
  "M0,0 A1,1 0 1 0 1,0 L 0 0",
  "M0,0 L 1,0 1,1 0,1 z x",
  "",
];

function openingEl(n: number): string {
  const kind = "doorOrWindow";
  const shape = chance(0.3) ? undefined : pick(SHAPES);
  const model = chance(0.85) ? pick(["box.obj", "wedge.obj", "lines.dae", "box.dae", "missing.obj", "tex.gif", ""]) : undefined;
  return `<${kind} ${attrsOf([
    ["name", `Door${n}`],
    ["model", model],
    ["x", numText(500)],
    ["y", numText(0)],
    ["angle", chance(0.6) ? pick(["0", "1.5707963267948966", "3.14159", "-0.5", "0.00001"]) : undefined],
    ["width", numText(90)],
    ["depth", numText(20)],
    ["height", numText(210)],
    ["elevation", chance(0.3) ? numText(10) : undefined],
    ["level", levelId(3)],
    ["cutOutShape", shape],
    ["wallCutOutOnBothSides", chance(0.2) ? "true" : undefined],
    ["wallLeft", chance(0.2) ? numText(0.1) : undefined],
    ["wallWidth", chance(0.2) ? pick(["1", "0.5", "0"]) : undefined],
    ["wallHeight", chance(0.2) ? pick(["0.8", "1", "0.2"]) : undefined],
    ["wallTop", chance(0.2) ? pick(["0", "0.2"]) : undefined],
    ["modelMirrored", chance(0.25) ? "true" : undefined],
    ["modelRotation", chance(0.2) ? pick(["1 0 0 0 1 0 0 0 1", "0 -1 0 1 0 0 0 0 1", "1 2 3", ""]) : undefined],
    ["visible", chance(0.05) ? "false" : undefined],
  ])}/>\n`;
}

function materialChild(): string {
  const tex = chance(0.4) ? `<texture name='${pick(["wood", ""])}' image='${pick(["models/tex.png", "tex.gif", "note.txt", "missing.png", "sub/../models/tex.png"])}' width='${pick(["100", "-1", "50"])}' height='${pick(["100", "-1"])}' scale='${pick(["1", "2", "0", "-3"])}' angle='${pick(["0", "0.5"])}' xOffset='${pick(["0", "10"])}' yOffset='${pick(["0", "5"])}' ${chance(0.3) ? "leftToRightOriented='false'" : ""}/>` : "";
  return `<material ${attrsOf([
    ["name", chance(0.9) ? pick(["red", "grey", "a", "wood", "Red"]) : undefined],
    ["color", chance(0.5) ? pick(ARGB) : undefined],
    ["shininess", chance(0.3) ? pick(["0.5", "", "x"]) : undefined],
  ])}>${tex}</material>\n`;
}

function pieceEl(n: number, depth: number): string {
  const model = chance(0.9) ? pick(["box.obj", "wedge.obj", "twomat.obj", "box.dae", "lines.dae", "sub/box.dae", "models/tex.png", "missing.3ds", "tex.gif", "archive.zip", ""]) : undefined;
  const children = Array.from({ length: int(3) }, () => materialChild()).join("");
  const inner = chance(0.15) && depth < 3 ? `<furnitureGroup name='G${n}' ${chance(0.3) ? "visible='false'" : ""}>${pieceEl(n * 10 + 1, depth + 1)}${pieceEl(n * 10 + 2, depth + 1)}</furnitureGroup>` : "";
  const piece = `<pieceOfFurniture ${attrsOf([
    ["name", `P${n}`],
    ["model", model],
    ["x", numText(400)],
    ["y", numText(300)],
    ["elevation", chance(0.2) ? numText(5) : undefined],
    ["angle", chance(0.6) ? pick(["0", "1.5707963267948966", "-0.7", "3.2"]) : undefined],
    ["width", chance(0.05) ? undefined : numText(100)],
    ["depth", numText(40)],
    ["height", numText(80)],
    ["level", levelId(3)],
    ["color", chance(0.2) ? pick(ARGB) : undefined],
    ["roll", chance(0.1) ? pick(["0.3", "1.2"]) : undefined],
    ["pitch", chance(0.1) ? pick(["0.2", "-1.5707963267948966"]) : undefined],
    ["modelMirrored", chance(0.2) ? "true" : undefined],
    ["modelRotation", chance(0.25) ? pick(["0 0 1 0 1 0 -1 0 0", "1 0 0 0 0.5 0 0 0 1", "0 0 0 0 0 0 0 0 0", "1 0 0 0 1 0 0 0 NaN", "1 0 0"]) : undefined],
    ["visible", chance(0.05) ? "false" : undefined],
    ["staircaseCutOutShape", chance(0.2) ? pick(SHAPES.concat(["false"])) : undefined],
  ])}>${children}</pieceOfFurniture>\n`;
  return piece + inner;
}

function roomEl(n: number): string {
  const count = pick([0, 1, 2, 3, 3, 4, 4, 5, 6]);
  let pts = "";
  for (let i = 0; i < count; i++) pts += `<point x='${numText(i % 2 ? 0 : 800)}' y='${numText(i < 2 ? 0 : 500)}'/>\n`;
  if (count > 2 && chance(0.4)) pts += `<point x='0' y='0'/>\n`;
  return `<room ${attrsOf([
    ["name", chance(0.8) ? `R${n}` : undefined],
    ["level", levelId(3)],
    ["floorColor", chance(0.3) ? pick(ARGB) : undefined],
    ["ceilingColor", chance(0.2) ? pick(ARGB) : undefined],
    ["floorVisible", chance(0.15) ? "false" : undefined],
    ["ceilingVisible", chance(0.15) ? "false" : undefined],
  ])}>\n${pts}</room>\n`;
}

function stairEl(n: number): string {
  return pieceEl(900 + n, 3).replace(/<pieceOfFurniture /, `<pieceOfFurniture staircaseCutOutShape='M0,0 L1,0 L1,1 L0,1 Z' `);
}

/** A made-up home: its Home.xml and the models it names, all in the zip (with some of its names missing). */
function madeHome(): Record<string, string | Uint8Array> {
  const nLevels = int(4);
  let body = levelsOf(nLevels);
  const walls = int(5);
  for (let i = 0; i < walls; i++) body += wallEl(i);
  const rooms = int(3);
  for (let i = 0; i < rooms; i++) body += roomEl(i);
  const openings = int(4);
  for (let i = 0; i < openings; i++) body += openingEl(i);
  const pieces = int(4);
  for (let i = 0; i < pieces; i++) body += pieceEl(i + 1, 0);
  const stairs = int(2);
  for (let i = 0; i < stairs; i++) body += stairEl(i);
  if (chance(0.3)) body += `<dimensionLine xStart='0' yStart='0' xEnd='1' yEnd='1'/><label x='0' y='0'>t</label>\n`;
  if (chance(0.3)) body += `<wall xStart='0' yStart='0' xEnd='100' yEnd='0' thickness='10'><baseboard thickness='1' height='2'/></wall>\n`;
  const attrs = pick(["wallHeight='250.0'", "wallHeight='bad'", "wallHeight='300'", ""]);
  const files: Record<string, string | Uint8Array> = { "Home.xml": home(body, attrs) };
  for (const [k, v] of Object.entries(MODELS)) if (chance(0.8)) files[k] = v;
  if (chance(0.3)) files["archive.zip"] = zipDeflated("inner/model.obj", boxObj);
  if (chance(0.1)) files["archive.zip"] = zipDeflated("inner/model.dae", colladaBox);
  if (chance(0.2)) files["Home"] = "\xac\xed\x00\x05";
  return files;
}

// ---- comparing ------------------------------------------------------------------------------------------------------

type Run = { v: unknown } | { error: string } | { trap: string };
function run(f: () => unknown): Run {
  try {
    return { v: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e instanceof Error ? e.message : String(e)) };
  }
}

let handedOver = 0;
let firstDiff = "";
let compared = 0;

/** read.ts's answer and sh3d.wasm's (strictly: a hand-over is counted, a trap or a refusal is a failure) for one input. */
function compare(what: string, input: Uint8Array, name: string, op: 0 | 1): void {
  const ts = run(() => (op === 0 ? readSh3dTs(input, name) : sh3dCutsTs(input, name)));
  let rust: Run;
  try {
    rust = run(() => wasm.strict(op, [input, name, csgLimit()]));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    throw e;
  }
  compared++;
  let d = "";
  if ("trap" in rust) d = `wasm trapped: ${rust.trap}`;
  else if ("error" in rust || "error" in ts) {
    if (!("error" in rust && "error" in ts && rust.error === ts.error)) d = `error: wasm ${"error" in rust ? JSON.stringify(rust.error) : "gave a model"} vs read.ts ${"error" in ts ? JSON.stringify(ts.error) : "gave a model"}`;
  } else if ("trap" in ts) d = `read.ts trapped: ${ts.trap}`;
  else d = differ(rust.v, ts.v);
  if (d && !firstDiff) firstDiff = `${what}: ${d}`;
  if (d) failures++;
}

// ---- the check's own homes ------------------------------------------------------------------------------------------

{
  const own = [
    zipOf({ "Home.xml": home("<wall id='w1' xStart='0' yStart='0' xEnd='500' yEnd='0' height='250' thickness='20'/>") }),
    zipOf({ "Home.xml": home("<wall id='w' xStart='0' yStart='0' xEnd='0' yEnd='0'/>") }),
    zipOf({ "Home.xml": home("<wall xStart='0' yStart='0' xEnd='500' yEnd='0' height='250' heightAtEnd='100' thickness='20'/>") }),
    zipOf({ "Home.xml": home("<wall xStart='0' yStart='0' xEnd='200' yEnd='0' arcExtent='3.141592653589793' thickness='20' height='250'/>") }),
    zipOf({ "Home.xml": home("<wall xStart='0' yStart='0' xEnd='200' yEnd='0' arcExtent='1e9' thickness='20'/>") }),
    zipOf({ "Home.xml": home(`<room name='r'><point x='0' y='0'/><point x='400' y='0'/><point x='400' y='300'/><point x='0' y='300'/></room>`) }),
    zipOf({ "Home.xml": home(`<pieceOfFurniture name='Box' model='m1' x='500' y='500' angle='0' width='100' depth='40' height='80'/>`), m1: boxObj }),
    zipOf({ "Home.xml": home(`<pieceOfFurniture name='Box' model='m1' x='500' y='500' width='100' depth='40' height='80' color='ff0000ff'/>`), m1: boxObj }),
    zipOf({ "Home.xml": home(`<pieceOfFurniture name='Sofa' model='twomat.obj' x='500' y='500' width='100' depth='40' height='80'><material name='grey' color='ff808080'/></pieceOfFurniture>`), "twomat.obj": twoMatObj, "box2.mtl": twoMatMtl }),
    zipOf({ "Home.xml": home(`<pieceOfFurniture name='C' model='box.dae' x='500' y='500' width='100' depth='40' height='80'/>`), "box.dae": colladaBox }),
    zipOf({ "Home.xml": home(`<pieceOfFurniture name='L' model='lines.dae' x='500' y='500' width='100' depth='40' height='80'/>`), "lines.dae": colladaLines }),
    zipOf({ "Home.xml": home("") }),
    zipOf({ "Home.xml": home("", "wallHeight='250'") + "x" }),
    zipOf({ Home: "\xac\xed\x00\x05" }),
    zipOf({ "chair.sh3f": "x" }),
    zipOf({}),
    new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]),
    new Uint8Array(0),
  ];
  const names = ["own.sh3d", "own.sh3d", "own.sh3d", "arc.sh3d", "bigarc.sh3d", "room.sh3d", "box.sh3d", "color.sh3d", "sofa.sh3d", "dae.sh3d", "lines.sh3d", "empty.sh3d", "junk.sh3d", "old.sh3d", "chair.sh3f", "nothing.sh3d", "short.sh3d", "empty.sh3d"];
  for (let i = 0; i < own.length; i++) {
    compare(`own ${i}`, own[i]!, names[i]!, 0);
    compare(`own cuts ${i}`, own[i]!, names[i]!, 1);
  }
  check(!firstDiff, `the check's own ${own.length} homes read the same, parts and cuts${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- made-up homes, whole, cut and scrambled ------------------------------------------------------------------------

const rounds = Number(process.env.SH3D_WASM_ROUNDS ?? 1500);
let made = 0;
for (let k = 0; k < rounds; k++) {
  const files = madeHome();
  const whole = zipOf(files);
  made++;
  compare(`made ${k}`, whole, "made.sh3d", 0);
  if (k % 3 === 0) compare(`made cuts ${k}`, whole, "made.sh3d", 1);
  // the same bytes cut short, and with a byte changed
  const cutAt = int(whole.length);
  compare(`cut ${k}`, whole.subarray(0, cutAt), "cut.sh3d", 0);
  const scrambled = whole.slice();
  for (let s = 0; s < 1 + int(4); s++) scrambled[int(scrambled.length)] = int(256);
  compare(`scrambled ${k}`, scrambled, "scrambled.sh3d", 0);
}
check(!firstDiff, `${made.toLocaleString("en")} made-up homes, whole, cut short and scrambled, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the sample homes, with their folders -----------------------------------------------------------------------------

const samples = process.env.SH3D_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/sh3d");
function sh3dFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...sh3dFiles(p));
    else if (/\.sh3d$/i.test(n)) out.push(p);
  }
  return out;
}
let sampleCount = 0;
for (const p of sh3dFiles(samples)) {
  const input = new Uint8Array(readFileSync(p));
  const name = p.split("/").pop() ?? p;
  compare(`sample ${name}`, input, name, 0);
  compare(`sample cuts ${name}`, input, name, 1);
  sampleCount++;
  console.log(`  read ${name}`);
}
check(!firstDiff, `${sampleCount} sample homes (${samples}) read the same, parts and cuts${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- one big home, timed alone ----------------------------------------------------------------------------------------

{
  // 400 walls in a grid with 4 doors each, and 60 pieces of a 20,000-triangle model (a box of 10,000 faces, many parts)
  let grid = "";
  for (let i = 0; i < 400; i++) {
    const x = (i % 20) * 700;
    const y = Math.floor(i / 20) * 700;
    grid += `<wall id='g${i}' xStart='${x}' yStart='${y}' xEnd='${x + 600}' yEnd='${y}' thickness='15' height='250'/>\n`;
    for (let d = 0; d < 4; d++) grid += `<doorOrWindow name='D' model='box.obj' x='${x + 100 + d * 120}' y='${y}' angle='0' width='80' depth='15' height='210' cutOutShape='M0,0 v1 h1 v-1 z'/>\n`;
  }
  let bigObj = "";
  const side = 100;
  for (let j = 0; j <= side; j++) for (let i = 0; i <= side; i++) bigObj += `v ${i} ${j} ${Math.sin(i * 0.7) * Math.cos(j * 0.3)}\n`;
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    const a = j * (side + 1) + i + 1;
    bigObj += `f ${a} ${a + 1} ${a + side + 2}\nf ${a} ${a + side + 2} ${a + side + 1}\n`;
  }
  let pieces = "";
  for (let i = 0; i < 60; i++) pieces += `<pieceOfFurniture name='F${i}' model='big.obj' x='${(i % 10) * 200}' y='${Math.floor(i / 10) * 200}' angle='${i * 0.1}' width='100' depth='100' height='100'/>\n`;
  const big = zipOf({ "Home.xml": home(grid + pieces), "box.obj": boxObj, "big.obj": bigObj });
  const timeOf = (f: () => unknown): { ms: number; out: unknown } => {
    const t0 = performance.now();
    const out = f();
    return { ms: performance.now() - t0, out };
  };
  const tsRun = timeOf(() => readSh3dTs(big, "big.sh3d"));
  const rustRun = timeOf(() => wasm.strict(0, [big, "big.sh3d", csgLimit()]));
  console.log(`  big home (${big.length.toLocaleString("en")} bytes, ${tsRun.out ? (tsRun.out as { parts: unknown[] }).parts.length : 0} parts): read.ts ${tsRun.ms.toFixed(0)} ms, sh3d.wasm ${rustRun.ms.toFixed(0)} ms`);
  const d = differ(rustRun.out, tsRun.out);
  check(d === "", `big home reads the same${d ? `: ${d}` : ""}`);
}

// ---- routing: with no module in use, index.ts gives read.ts's answers ------------------------------------------------

await wasm.use(null);
{
  const probe = zipOf({ "Home.xml": home("<wall id='w1' xStart='0' yStart='0' xEnd='500' yEnd='0' height='250' thickness='20'/>") });
  check(!wasm.inUse(), "no module in use after wasm.use(null)");
  check(differ(readSh3d(probe, "r.sh3d"), readSh3dTs(probe, "r.sh3d")) === "", "index.ts's readSh3d gives read.ts's answer with no module");
  check(differ(sh3dCuts(probe, "r.sh3d"), sh3dCutsTs(probe, "r.sh3d")) === "", "index.ts's sh3dCuts gives read.ts's answer with no module");
}
await wasm.use(bytes);
check(differ(readSh3d(zipOf({ "Home.xml": home("<wall id='w1' xStart='0' yStart='0' xEnd='500' yEnd='0' thickness='20'/>") }), "r.sh3d"), readSh3dTs(zipOf({ "Home.xml": home("<wall id='w1' xStart='0' yStart='0' xEnd='500' yEnd='0' thickness='20'/>") }), "r.sh3d")) === "", "index.ts's readSh3d gives the same with the module in use");

console.log(`  ${compared.toLocaleString("en")} inputs compared, ${handedOver} handed to read.ts`);
check(failures === 0, `${failures} differ${failures === 1 ? "s" : ""} from read.ts`);
if (failures) process.exit(1);
