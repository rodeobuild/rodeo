// Checks collada.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/collada/src/colladaWasm.check.ts </dev/null
// On Collada texts made up here (1.4.0, 1.4.1 and 1.5.0; every source, input, primitive, material, effect, texture
// form, transform, camera, light, controller and instance; decimal commas, bad counts and indices, data: URIs, TGA and
// absent pictures; the same texts cut and scrambled), on KMZ and ZAE packages made up here, on the Collada samples
// (default: ~/Desktop/openvwx-scratch/version-samples/collada, each with its folder's files beside it), on a 100,000-
// triangle file, timed, and with no module, through the package's own entry points. Set COLLADA_WASM_ROUNDS for more
// made-up texts (default 1500). `npx tsx scripts/rust.ts check` makes sure collada.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { baseKey, differ, NO_WASM } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { decodeCollada as decodeTs, parseCollada as parseTs, parseKmz as parseKmzTs, parseZae as parseZaeTs } from "./read.ts";
import { collada, decodeCollada, parseCollada, parseKmz, parseZae } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../collada.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `collada.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Files = Map<string, Uint8Array>;

/** read.ts's result or message, and collada.wasm's: a trap fails, rather than falling back */
function both(run: (impl: "ts" | "rust") => unknown): { ts: unknown; rust: unknown } {
  const go = (impl: "ts" | "rust"): unknown => {
    try {
      return { model: run(impl) };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: go("ts"), rust: go("rust") };
}

let compared = 0;
let firstDiff = "";
const outcomes = new Map<string, number>();

/** Compares read.ts and collada.wasm on a text (and its files, as the editor passes them). */
function compareText(text: string, files?: Files): void {
  const { ts, rust } = both((impl) =>
    impl === "ts"
      ? parseTs(text, files ? (p) => files.get(baseKey(p)) : undefined)
      : wasm.strict(1, [text, files ?? new Map()]),
  );
  record(ts, rust, `${text.length} characters, ${text.slice(0, 80).replace(/\s+/g, " ")}`);
}

function compareBytes(op: 0 | 2 | 3, input: Uint8Array): void {
  const { ts, rust } = both((impl) => {
    if (op === 0) return impl === "ts" ? decodeTs(input) : wasm.strict(0, [input]);
    if (op === 2) return impl === "ts" ? parseKmzTs(input) : wasm.strict(2, [input]);
    return impl === "ts" ? parseZaeTs(input) : wasm.strict(3, [input]);
  });
  record(ts, rust, `${input.length} bytes, op ${op}`);
}

function record(ts: unknown, rust: unknown, where: string): void {
  compared++;
  const kind = (ts as { model?: unknown }).model !== undefined ? "a model" : String((ts as { error?: string }).error ?? "trap").replace(/[0-9]+/g, "N");
  outcomes.set(kind, (outcomes.get(kind) ?? 0) + 1);
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---- the check's own texts -----------------------------------------------------------------------------------------

/** A 2 × 2 24-bit uncompressed TGA: a picture the reader decodes to a PNG. */
const TGA = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);

const CUBE = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit meter="0.01" name="centimeter"/><up_axis>Z_UP</up_axis></asset>
<library_images><image id="img1" name="tile"><init_from>tile.png</init_from></image></library_images>
<library_effects><effect id="e1"><profile_COMMON>
<newparam sid="s1"><surface type="2D"><init_from>img1</init_from></surface></newparam>
<newparam sid="s1s"><sampler2D><source>s1</source></sampler2D></newparam>
<technique sid="common"><phong><diffuse><texture texture="s1s" texcoord="CHANNEL1"/></diffuse>
<transparent opaque="RGB_ZERO"><color>0.5 0.5 0.5 1</color></transparent><transparency><float>0.5</float></transparency></phong></technique>
</profile_COMMON></effect>
<effect id="e2"><profile_COMMON><technique sid="common"><lambert><diffuse><color>0.2 0.4 0.8 1</color></diffuse></lambert></technique></profile_COMMON></effect></library_effects>
<library_materials><material id="m1" name="Brick"><instance_effect url="#e1"/></material><material id="m2"><instance_effect url="#e2"/></material></library_materials>
<library_geometries><geometry id="g1"><mesh>
<source id="p"><float_array id="pa" count="8">0 0 0 1 0 0 1 1 0 0 1 0 0 0 1 1 0 1 1 1 1 0 1 1 </float_array><technique_common><accessor count="8" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="t"><float_array id="ta" count="4">0 0 1 0 1 1 0 1</float_array><technique_common><accessor count="4" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>
<vertices id="v"><input semantic="POSITION" source="#p"/></vertices>
<polylist material="m1" count="6"><input semantic="VERTEX" source="#v" offset="0"/><input semantic="TEXCOORD" source="#t" offset="1" set="0"/><vcount>4 4 4 4 4 4</vcount><p>0 0 1 1 2 2 3 3 0 0 4 1 5 2 6 3 0 0 3 1 7 2 4 3 0 0 1 1 5 2 4 3 2 0 3 1 7 2 6 3 3 0 1 1 2 2 7 3 1 0 2 1 6 2 5 3</p></polylist>
</mesh></geometry>
<geometry id="g2"><mesh><source id="q"><float_array count="9">0 0 0 4 0 0 0 4 0</float_array><technique_common><accessor count="3" stride="3"><param name="X"/><param name="Y"/><param name="Z"/></accessor></technique_common></source><vertices id="qv"><input semantic="POSITION" source="#q"/></vertices><triangles material="m2" count="1"><input semantic="VERTEX" source="#qv" offset="0"/><p>0 1 2</p></triangles></mesh></geometry></library_geometries>
<library_cameras><camera id="cam1" name="Eye"><optics><technique_common><perspective><yfov>45</yfov><aspect_ratio>1.5</aspect_ratio><znear>0.1</znear></perspective></technique_common></optics></camera></library_cameras>
<library_lights><light id="l1"><technique_common><spot><color>1 0.5 0.25</color><falloff_angle>40</falloff_angle></spot></technique_common></light></library_lights>
<library_visual_scenes><visual_scene id="vs1" name="Scene">
<node id="top" name="SketchUp"><matrix>1 0 0 1 0 1 0 0 0 0 1 2 0 0 0 1</matrix>
<node id="box" name="Box"><translate>1 2 3</translate><rotate>0 0 1 90</rotate><scale>2 2 2</scale>
<instance_geometry url="#g1"><bind_material><technique_common><instance_material symbol="" target="#m1"><bind_vertex_input semantic="CHANNEL1" input_semantic="TEXCOORD" input_set="0"/></instance_material></technique_common></bind_material></instance_geometry></node>
<node id="tri"><instance_geometry url="#g2"><bind_material><technique_common><instance_material symbol="" target="#m2"/></technique_common></bind_material></instance_geometry><instance_camera url="#cam1"/><instance_light url="#l1"/></node>
</node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#vs1"/></scene>
</COLLADA>`;

const ALL_OPS = [
  CUBE,
  CUBE.replace('version="1.4.1"', 'version="1.5.0"').replace("Z_UP", "X_UP"),
  CUBE.replace("<up_axis>Z_UP</up_axis>", "").replace("<unit meter=\"0.01\" name=\"centimeter\"/>", ""),
  CUBE.replace(/<library_images>[\s\S]*?<\/library_images>/, "").replace(/<library_effects>[\s\S]*?<\/library_effects>/, ""),
  "<COLLADA><library_geometries/></COLLADA>",
  "<NOTCOLLADA/>",
  "<COLLADA><asset><up_axis>Z_UP</up_axis></asset></COLLADA>",
  '<COLLADA><visual_scene id="a"/></COLLADA>',
  "<COLLADA><library_visual_scenes><visual_scene id=\"a\"><node><lookat>0 0 0 1 0 0 0 0 1</lookat><skew>45 0 1 0 1 0 0</skew><skew>45 0 1 0 0 1 0</skew></node></visual_scene></library_visual_scenes><scene><instance_visual_scene url=\"#a\"/></scene></COLLADA>",
  "<COLLADA><library_visual_scenes><visual_scene id=\"a\"><node><lines><source/></lines></node></visual_scene></library_visual_scenes></COLLADA>",
];
for (const t of ALL_OPS) compareText(t);
const images: Files = new Map([["tile.png", PNG], ["tile.tga", TGA]]);
compareText(CUBE, images);
compareText(CUBE, new Map([["tile.png", JPG]]));
compareText(CUBE, new Map());
check(!firstDiff, `the check's own texts read the same (${ALL_OPS.length + 2})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up texts -------------------------------------------------------------------------------------------------

let seed = 1234;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;
const NUMS = ["0", "1", "-1", "0.5", "2", "1e3", "NaN", "abc", "0,5", "1,5,2", "-0", ".25", "3.0", "Infinity", "", "1,2,3"];
const num = (): string => (chance(0.93) ? (rand() * 4 - 2).toFixed(3) : pick(NUMS));
const floats = (n: number): string => Array.from({ length: n }, num).join(pick([" ", "  ", "\n"]));
const names = ["Box", "Wall", "", "a b", "x&amp;y", "日本", "tile", "SketchUp"];

function sourceOf(id: string, count: number, axes: string[], stride: number): string {
  const params = axes.map((a) => (chance(0.9) ? `<param name="${a}" type="float"/>` : `<param type="float"/>`)).join("");
  const values = floats(count * stride + pick([0, 0, 0, -1, 2]));
  return `<source id="${id}"><float_array id="${id}-a" count="${pick([count, count, count, count * 2, 0])}">${values}</float_array><technique_common><accessor count="${count}" stride="${stride}"${pick(["", "", ' offset="0"', ' offset="1"', ' offset="x"'])} source="#${id}-a">${params}</accessor></technique_common></source>`;
}

function primitive(g: number, nv: number): string {
  const kind = pick(["triangles", "polylist", "polygons", "tristrips", "trifans", "lines", "linestrips", "polylist", "triangles"]);
  const inputs = [`<input semantic="VERTEX" source="#v${g}" offset="0"/>`];
  if (chance(0.7)) inputs.push(`<input semantic="TEXCOORD" source="#t${g}" offset="1" set="${pick(["0", "0", "1", "x"])}"/>`);
  if (chance(0.3)) inputs.push(`<input semantic="COLOR" source="#c${g}" offset="${inputs.length}"${pick(["", ' set="1"'])}/>`);
  const stride = inputs.length;
  const idx = (n: number): string => Array.from({ length: n }, () => (chance(0.04) ? pick(["-1", String(nv), "1.5", "x"]) : String(int(nv + 1)))).join(" ");
  const mat = pick(["", ' material="m1"', ' material="m2"', ' material="zz"']);
  const body = (): string => {
    switch (kind) {
      case "triangles": {
        const count = int(5);
        return `<triangles${mat} count="${pick([String(count), String(count), "x", "2.5", ""])}">${inputs.join("")}<p>${idx(count * 3 * stride + pick([0, 0, -1, 1]))}</p></triangles>`;
      }
      case "polylist": {
        const vc = Array.from({ length: int(4) + 1 }, () => pick([3, 3, 4, 2, 0, 5, 1000, 3.7]));
        const total = vc.reduce((a, b) => a + Math.max(0, Math.floor(b)), 0);
        return `<polylist${mat}>${inputs.join("")}<vcount>${vc.join(" ")}</vcount><p>${idx(total * stride + pick([0, 0, -2]))}</p></polylist>`;
      }
      case "polygons": {
        const polys = Array.from({ length: int(3) + 1 }, () => {
          const n = pick([3, 4, 5, 6, 2]);
          if (chance(0.25)) return `<ph><p>${idx(n * stride)}</p><h>${idx(3 * stride)}</h></ph>`;
          return `<p>${idx(n * stride)}</p>`;
        });
        return `<polygons${mat}>${inputs.join("")}${polys.join("")}</polygons>`;
      }
      case "tristrips":
      case "trifans":
      case "linestrips":
        return `<${kind}${mat}>${inputs.join("")}${Array.from({ length: int(3) + 1 }, () => `<p>${idx(int(7) * stride)}</p>`).join("")}</${kind}>`;
      default:
        return `<lines${mat}>${inputs.join("")}<p>${idx(int(8) * stride)}</p></lines>`;
    }
  };
  return body();
}

function geometry(g: number): string {
  const nv = 2 + int(7);
  const vsrc = sourceOf(`p${g}`, nv, pick([["X", "Y", "Z"], ["X", "Y", "Z"], ["X", "Y"], []]), pick([3, 3, 3, 4]));
  const tsrc = sourceOf(`t${g}`, nv, pick([["S", "T"], ["U", "V"], ["S"]]), 2);
  const csrc = sourceOf(`c${g}`, nv, pick([["R", "G", "B"], ["R", "G", "B", "A"], ["R", "G"]]), pick([3, 4]));
  const inputs = `<input semantic="POSITION" source="#p${g}"/>${chance(0.2) ? `<input semantic="COLOR" source="#c${g}"/>` : ""}`;
  const prims = Array.from({ length: int(4) }, () => primitive(g, nv)).join("");
  const curve = chance(0.05) ? `<spline/>` : "";
  return `<geometry id="g${g}" name="G${g}">${chance(0.9) ? `<mesh>${vsrc}${tsrc}${csrc}<vertices id="v${g}">${inputs}</vertices>${prims}${curve}</mesh>` : `<spline/>`}</geometry>`;
}

const TRANSFORMS = [
  () => `<matrix>${Array.from({ length: 16 }, num).join(" ")}</matrix>`,
  () => `<matrix>1 0 0 ${num()} 0 1 0 ${num()} 0 0 1 ${num()} 0 0 0 1</matrix>`,
  () => `<translate>${num()} ${num()} ${num()}</translate>`,
  () => `<rotate>${pick(["0 0 1", "1 0 0", "0 0 0", "1 1 1"])} ${pick(["90", "45", "-30", "0", "NaN"])}</rotate>`,
  () => `<scale>${pick(["1 1 1", "2 -1 0.5", "0 0 0", "3 3"])}</scale>`,
  () => `<lookat>${pick(["0 0 5 0 0 0 0 1 0", "0 0 0 0 0 0 0 1 0", "1 2 3 4 5 6 0 0 0", "0 0 5 0 0 0 0 0 1", "1 2 3"])}</lookat>`,
  () => `<skew>${pick(["45 0 1 0 1 0 0", "30 1 0 0 0 1 0", "95 0 0 1 1 0 0", "10 1 1 0 1 -1 0"])}</skew>`,
];

function node(depth: number, id: { n: number }, ncomp: number): string {
  const me = id.n++;
  const transforms = Array.from({ length: int(3) }, () => pick(TRANSFORMS)()).join("");
  const kids: string[] = [];
  for (let k = int(4); k > 0; k--) {
    const r = rand();
    if (r < 0.25) kids.push(`<instance_geometry url="#g${int(ncomp + 1)}"><bind_material><technique_common><instance_material symbol="${pick(["", "", "a", "zz"])}" target="#${pick(["m1", "m2", "m3"])}"><bind_vertex_input semantic="CHANNEL1" input_semantic="TEXCOORD" input_set="${pick(["0", "1"])}"/></instance_material></technique_common></bind_material></instance_geometry>`);
    else if (r < 0.35) kids.push(`<instance_node url="#n${int(ncomp + 4)}"/>`);
    else if (r < 0.4) kids.push(`<instance_camera url="#${pick(["cam1", "cam2", "nope"])}"/>`);
    else if (r < 0.45) kids.push(`<instance_light url="#${pick(["l1", "l2", "l3", "nope"])}"/>`);
    else if (r < 0.5) kids.push(`<instance_controller url="#${pick(["ctl1", "ctl2", "nope"])}"/>`);
    else if (r < 0.7 && depth < 3) kids.push(node(depth + 1, id, ncomp));
    else kids.push(`<instance_geometry url="#g${int(ncomp + 1)}"/>`);
  }
  return `<node id="n${me}" name="${pick(names)}">${transforms}${kids.join("")}</node>`;
}

function controllers(): string {
  const morph = `<controller id="ctl1"><morph source="#g${pick([0, 1])}" method="${pick(["NORMALIZED", "RELATIVE", "other"])}"><source id="mn"><IDREF_array count="2">g0 g1</IDREF_array></source><source id="mw"><float_array count="2">${pick(["0.5 0.5", "0.2 0.9", "x 1", "1"])}</float_array></source><targets><input semantic="MORPH_TARGET" source="#mn"/><input semantic="MORPH_WEIGHT" source="#mw"/></targets></morph></controller>`;
  const skin = `<controller id="ctl2"><skin source="#g${pick([0, 1])}"><bind_shape_matrix>${chance(0.5) ? "1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1" : "1 2 3"}</bind_shape_matrix></skin></controller>`;
  return chance(0.8) ? morph + (chance(0.7) ? skin : "") : skin;
}

/** A made-up Collada text: random sources, primitives, materials, images, cameras, lights, controllers and a scene. */
function madeUp(): string {
  const ver = pick(["1.4.0", "1.4.1", "1.5.0"]);
  const asset = `<asset>${chance(0.5) ? `<unit meter="${pick(["0.001", "0.0254", "1", "0", "-1", "abc", "2.5", ""])}"/>` : ""}${chance(0.6) ? `<up_axis>${pick(["Y_UP", "Z_UP", "X_UP", "y_up", "bogus", " Z_UP "])}</up_axis>` : ""}</asset>`;
  const images = `<library_images>${["img1", "img2", "img3"]
    .map((id) => `<image id="${id}" name="${pick(["", "tex", "x y"])}"><init_from>${pick(["tile.png", "file:///tile.tga", "file://tile.TGA", "tile.jpg", "data:image/png;base64,iVBORw0KGgo=", "data:image/jpeg,raw", "data:text/plain;base64,aGk=", "data:image/gif;base64,R0lG", "sub/%7Eme.png", "missing.png", "%E0%A4.png", "tile.constructor", "tile.__proto__", ""])}</init_from></image>`)
    .join("")}</library_images>`;
  const effects = `<library_effects>${["e1", "e2"]
    .map((id) => {
      const surface = chance(0.8) ? `<newparam sid="s1"><surface type="2D"><init_from>${pick(["img1", "img2", "img3", "nope", ""])}</init_from></surface></newparam>` : "";
      const sampler = chance(0.8) ? `<newparam sid="s1s"><sampler2D><source>${pick(["s1", "s1", "nosuch"])}</source></sampler2D></newparam>` : "";
      const shading = pick(["phong", "lambert", "blinn", "constant", "other"]);
      const diffuse = chance(0.5) ? `<diffuse><texture texture="s1s" texcoord="${pick(["CHANNEL1", "CHANNEL2", ""])}"/></diffuse>` : `<diffuse><color>${num()} ${num()} ${num()}${chance(0.5) ? ` ${num()}` : ""}</color></diffuse>`;
      const transparent = chance(0.6) ? `<transparent${pick(["", ' opaque="RGB_ZERO"', ' opaque="A_ZERO"', ' opaque="RGB_ONE"', ' opaque="A_ONE"', ' opaque="x"'])}><color>${num()} ${num()} ${num()} ${num()}</color></transparent><transparency><float>${pick(["0.5", "0", "1", "x", "2"])}</float></transparency>` : "";
      return `<effect id="${id}"><profile_COMMON>${surface}${sampler}<technique sid="common"><${shading}>${diffuse}${transparent}</${shading}></technique></profile_COMMON></effect>`;
    })
    .join("")}</library_effects>`;
  const materials = `<library_materials><material id="m1" name="Mat1"><instance_effect url="#e1"/></material><material id="m2"${chance(0.5) ? ' name="Two"' : ""}><instance_effect url="#e2"/></material></library_materials>`;
  const ngeom = 1 + int(3);
  const geoms = `<library_geometries>${Array.from({ length: ngeom }, (_, g) => geometry(g)).join("")}</library_geometries>`;
  const cams = chance(0.6) ? `<library_cameras><camera id="cam1" name="Eye"><optics><technique_common>${chance(0.6) ? `<perspective>${chance(0.7) ? `<xfov>${pick(["60", "x", "0"])}</xfov>` : ""}${chance(0.7) ? `<yfov>${pick(["45", "-1", "1e3"])}</yfov>` : ""}<aspect_ratio>${pick(["1.5", "0", "x", "2"])}</aspect_ratio><znear>${pick(["0.1", "1", "x"])}</znear></perspective>` : `<orthographic><xmag>${pick(["2", "x", "0"])}</xmag><ymag>${pick(["1", "3"])}</ymag></orthographic>`}</technique_common></optics></camera></library_cameras>` : "";
  const lights = chance(0.6) ? `<library_lights><light id="l1"><technique_common>${pick(["<point>", "<spot>", "<directional>", "<ambient>"])}<color>${num()} ${num()} ${num()}</color><falloff_angle>${pick(["40", "0", "x", "120"])}</falloff_angle>${pick(["</point>", "</spot>", "</directional>", "</ambient>"])}</technique_common></light><light id="l2"/></library_lights>` : "";
  const cs = chance(0.5) ? controllers() : "";
  const id = { n: 0 };
  const top = Array.from({ length: 1 + int(2) }, () => node(0, id, ngeom)).join("");
  const vs = `<library_visual_scenes><visual_scene id="vs1" name="Scene">${top}</visual_scene></library_visual_scenes>`;
  const scene = chance(0.9) ? `<scene><instance_visual_scene url="#${pick(["vs1", "vs1", "nope", ""])}"/></scene>` : "";
  const root = `<COLLADA${chance(0.9) ? ' xmlns="http://www.collada.org/2005/11/COLLADASchema"' : ""} version="${ver}">${asset}${images}${effects}${materials}${geoms}${cams}${lights}${cs ? `<library_controllers>${cs}</library_controllers>` : ""}${vs}${scene}</COLLADA>`;
  return root;
}

/** A made-up text cut short, scrambled, or with its digits changed. */
function damaged(text: string): string {
  const r = rand();
  if (r < 0.2) return text.slice(0, int(text.length));
  if (r < 0.35) return text.replace(/[0-9]/, pick(["", "x", "9", "-", ",", "."]));
  if (r < 0.45) return text.replace(/<\/[a-z_]+>/, "");
  if (r < 0.5) return text.replace(/<node /, "<node  ");
  return text;
}

const rounds = Number(process.env.COLLADA_WASM_ROUNDS ?? 1500);
const made: Files = new Map([["tile.png", PNG], ["tile.tga", TGA], ["tile.jpg", JPG], ["sub", PNG]]);
for (let k = 0; k < rounds; k++) {
  const text = madeUp();
  compareText(text, chance(0.5) ? made : undefined);
  compareText(damaged(text), chance(0.5) ? made : undefined);
}
check(!firstDiff, `${rounds.toLocaleString("en")} made-up texts, whole and damaged, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- packages (KMZ and ZAE) made up here ----------------------------------------------------------------------------

const pkgTexts = [CUBE, madeUp(), madeUp()];
for (let k = 0; k < 120; k++) {
  const model = pick(pkgTexts);
  const dir = pick(["", "models/", "a/b/"]);
  const files: [string, Uint8Array][] = [[`${dir}model.dae`, enc(model)], ["tex/tile.tga", TGA], ["tile.png", PNG], ["notes.txt", enc("hi")]];
  if (chance(0.5)) files.push(["META-INF/manifest.xml", enc(`<manifest><dae_root>${pick([dir + "model.dae", "./" + dir + "model.dae", "/" + dir + "model.dae", "missing.dae", "", "a/../" + dir + "model.dae"])}</dae_root></manifest>`)]);
  if (chance(0.5)) files.push(["doc.kml", enc(`<kml><Placemark><Model><Link><href>${pick([dir + "model.dae", "./" + dir + "model.dae", "missing.dae", "MODELS/MODEL.DAE", ""])}</href></Link></Model></Placemark></kml>`)]);
  const zip = zipFiles(files, chance(0.5));
  compareBytes(2, zip);
  compareBytes(3, zip);
  compareBytes(2, chance(0.5) ? damaged(model) as unknown as Uint8Array && zip.slice(0, int(zip.length)) : zip.slice(0, int(zip.length)));
  compareBytes(3, zip.slice(0, int(zip.length)));
}
for (const t of [CUBE, madeUp()]) {
  compareBytes(0, enc(t));
  compareBytes(0, new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array(Array.from(t, (c) => c.charCodeAt(0))).buffer)]));
  compareBytes(0, new Uint8Array([0xfe, 0xff, ...Array.from(t).flatMap((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255])]));
  compareBytes(0, new Uint8Array([0xef, 0xbb, 0xbf, ...enc(t)]));
  compareBytes(0, enc(t).slice(0, int(t.length)));
}
compareBytes(0, new Uint8Array([0xff, 0xfe, 0x3c, 0xd8, 0x00]));
check(!firstDiff, `packages and encodings read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples -------------------------------------------------------------------------------------------------------

const sampleRoot = process.env.COLLADA_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/collada`;
let sampleCount = 0;
if (existsSync(sampleRoot)) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  const all = walk(sampleRoot);
  for (const path of all) {
    if (!/\.(dae|zae|kmz)$/i.test(path)) continue;
    const folder = path.slice(0, path.lastIndexOf("/"));
    const siblings: Files = new Map();
    for (const f of readdirSync(folder)) {
      const p = join(folder, f);
      if (statSync(p).isFile()) siblings.set(baseKey(f), readFileSync(p));
    }
    const data = readFileSync(path);
    if (/\.dae$/i.test(path)) compareText(new TextDecoder().decode(data), siblings);
    compareBytes(/\.zae$/i.test(path) ? 3 : /\.kmz$/i.test(path) ? 2 : 0, data);
    sampleCount++;
  }
  check(!firstDiff, `${sampleCount} Collada samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no Collada sample folder; samples not compared");

// ---- one big file, timed (each run alone) ------------------------------------------------------------------------------

{
  const n = 220;
  const rows: string[] = [];
  const pos: string[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) pos.push(`${x / n} ${y / n} ${(Math.sin(x / 9) * Math.cos(y / 7)).toFixed(6)}`);
  const col: string[] = [];
  for (let i = 0; i < (n + 1) * (n + 1); i++) col.push(`${((i * 7) % 10) / 10} 0.5 0.25`);
  const tex: string[] = [];
  for (let i = 0; i < (n + 1) * (n + 1); i++) tex.push(`${(i % (n + 1)) / n} ${Math.floor(i / (n + 1)) / n}`);
  const idx: string[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      idx.push(`${a} ${a} ${a + 1} ${a + 1} ${a + n + 2} ${a + n + 2} ${a + n + 1} ${a + n + 1}`);
    }
  rows.push(
    `<COLLADA version="1.4.1"><asset><unit meter="0.001"/><up_axis>Y_UP</up_axis></asset>`,
    `<library_geometries><geometry id="big"><mesh>`,
    `<source id="p"><float_array count="${pos.length * 3}">${pos.join(" ")}</float_array><technique_common><accessor count="${pos.length}" stride="3"><param name="X"/><param name="Y"/><param name="Z"/></accessor></technique_common></source>`,
    `<source id="c"><float_array count="${col.length * 3}">${col.join(" ")}</float_array><technique_common><accessor count="${col.length}" stride="3"><param name="R"/><param name="G"/><param name="B"/></accessor></technique_common></source>`,
    `<source id="t"><float_array count="${tex.length * 2}">${tex.join(" ")}</float_array><technique_common><accessor count="${tex.length}" stride="2"><param name="S"/><param name="T"/></accessor></technique_common></source>`,
    `<vertices id="v"><input semantic="POSITION" source="#p"/></vertices>`,
    `<polylist count="${n * n}"><input semantic="VERTEX" source="#v" offset="0"/><input semantic="COLOR" source="#c" offset="0"/><input semantic="TEXCOORD" source="#t" offset="0" set="0"/>`,
    `<vcount>${Array.from({ length: n * n }, () => 4).join(" ")}</vcount><p>${idx.join(" ")}</p></polylist>`,
    `</mesh></geometry></library_geometries>`,
    `<library_visual_scenes><visual_scene id="vs"><node name="Big"><instance_geometry url="#big"/></node></visual_scene></library_visual_scenes>`,
    `<scene><instance_visual_scene url="#vs"/></scene></COLLADA>`,
  );
  const big = enc(rows.join("\n"));
  let t = performance.now();
  const ts = parseTs(new TextDecoder().decode(big));
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(1, [new TextDecoder().decode(big), new Map()]);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB mesh of ${(n * n).toLocaleString("en")} quads reads the same: TypeScript ${tsMs.toFixed(0)} ms, collada.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing -------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0)]) === NO_WASM && wasm.call(1, [CUBE, new Map()]) === NO_WASM, "with no module, the wasm slot gives NO_WASM");
check(decodeCollada(enc(CUBE)) === decodeTs(enc(CUBE)), "with no module, decodeCollada is read.ts's");
check(differ(parseCollada(CUBE, (p) => images.get(baseKey(p))), parseTs(CUBE, (p) => images.get(baseKey(p)))) === "", "with no module, parseCollada is read.ts's");
check(differ(collada.read!(enc(CUBE), { name: "cube.dae", files: images } as never), parseTs(CUBE, (p) => images.get(baseKey(p)))) === "", "with no module, the format's reader is read.ts's");
await wasm.use(bytes);
check(differ(collada.read!(enc(CUBE), { name: "cube.dae", files: images } as never), parseTs(CUBE, (p) => images.get(baseKey(p)))) === "", "with the module, the format's reader gives read.ts's model");
const pkg = zipFiles([["model.dae", enc(CUBE)], ["tile.tga", TGA]]);
check(differ(parseZae(pkg), parseZaeTs(pkg)) === "" && differ(parseKmz(pkg), parseKmzTs(pkg)) === "", "parseZae and parseKmz through the routed entry points agree with read.ts");

console.log(`\n${compared.toLocaleString("en")} inputs compared`);
console.log([...outcomes].map(([k, v]) => `  ${v.toLocaleString("en")} ${k}`).join("\n"));
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
