// Checks 3mf.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/3mf/src/3mfWasm.check.ts </dev/null
// On 3MF packages made up here (objects, components, build items with transforms, base materials, colour groups,
// texture groups with PNG, JPEG, TGA and absent images, composites, multi-properties, beam lattices with clipping,
// slice stacks, the production extension's p:path, units and requiredextensions variants, zipped and duplicated
// parts, numbers that are not numbers), on the same packages cut short and scrambled, on the public 3MF files under
// THREEMF_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/3mf, walked recursively), and on a 3MF of about
// 320,000 triangles, timed. Set THREEMF_WASM_ROUNDS for more made-up packages (default 1).
// `npx tsx scripts/rust.ts check` makes sure 3mf.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { parse3mf as parse3mfTs } from "./read.ts";
import { parse3mf } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../3mf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `3mf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and 3mf.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parse3mfTs(file)), rust: run(() => wasm.strict(0, [file])) };
}

let compared = 0;
let models = 0;
const refusals = new Map<string, number>();
let firstDiff = "";
function compare(file: Uint8Array, label = ""): void {
  const { ts, rust } = both(file);
  compared++;
  if ((ts as { model?: unknown }).model !== undefined) models++;
  else {
    const why = String((ts as { error?: string; trap?: string }).error ?? (ts as { trap?: string }).trap ?? "?").replace(/\b\d+\b/g, "N");
    refusals.set(why, (refusals.get(why) ?? 0) + 1);
  }
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}${label ? ` (${label})` : ""}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const RELS = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const TGA = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0x18, 0x20, 0]);
/** a package: the root model part (with any extra model parts and other files) under the core namespace */
function pack(root: string, extra: [string, Uint8Array | string][] = []): Uint8Array {
  return zipFiles([
    ["_rels/.rels", enc(RELS)],
    ["3D/3dmodel.model", enc(root)],
    ...extra.map(([n, d]) => [n, typeof d === "string" ? enc(d) : d] as [string, Uint8Array]),
  ]);
}

// ---- the check's own packages (the 3mf.check.ts cases in brief) ----------------------------------------------------

const NS = `xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" xmlns:b="http://schemas.microsoft.com/3dmanufacturing/beamlattice/2017/02"`;
const MODEL = (unit: string | null, body: string, req = ""): string =>
  `<?xml version="1.0" encoding="UTF-8"?><model ${NS}${unit === null ? "" : ` unit="${unit}"`}${req ? ` requiredextensions="${req}"` : ""}>${body}</model>`;
const TRI = `<vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles>`;

const FIXED: [string, string, [string, Uint8Array | string][]?][] = [
  ["simple", MODEL("millimeter", `<resources><object id="1" type="model"><mesh>${TRI}</mesh></object></resources><build><item objectid="1"/></build>`)],
  [
    "components and transforms",
    MODEL(
      "inch",
      `<resources><object id="1"><mesh>${TRI}</mesh></object><object id="2"><components><component objectid="1" transform="0 1 0 0 -1 0 0 0 0 0 1 0 5 0 0 1"/><component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object></resources><build><item objectid="2" transform="1 0 0 0 0 1 0 0 0 0 1 0 10 0 0 1"/><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/></build>`,
    ),
  ],
  [
    "base materials and colour groups",
    MODEL(
      "centimeter",
      `<resources><m:colorgroup id="5"><m:color color="#FF0000FF"/><m:color color="#00FF0080"/></m:colorgroup><basematerials id="6"><base name="a" displaycolor="#0000FFFF"/><base name="b" displaycolor="#FFFFFF40"/></basematerials><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2" pid="5" p1="0" p2="1" p3="0"/><triangle v1="2" v2="1" v3="0" pid="6" p1="1"/></triangles></mesh></object></resources><build><item objectid="1"/></build>`,
    ),
  ],
  [
    "textures in files, absent and TGA",
    MODEL(
      "millimeter",
      `<resources><m:texture2d id="3" path="/3D/Texture/a.png" contenttype="image/png"/><m:texture2d id="4" path="/3D/Texture/b.jpg" contenttype="image/jpeg"/><m:texture2d id="7" path="/3D/Texture/c.tga" contenttype="image/x-tga"/><m:texture2d id="8" path="/3D/Texture/gone.png" contenttype="image/png"/><m:texture2dgroup id="9" texid="3"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="1"/></m:texture2dgroup><m:texture2dgroup id="10" texid="8"><m:tex2coord u="0.5" v="0.5"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="1"/></m:texture2dgroup><object id="1"><mesh>${TRI.replace('<triangle v1="0" v2="1" v3="2"/>', '<triangle v1="0" v2="1" v3="2" pid="9" p1="0" p2="1" p3="2"/>')}</mesh></object><object id="2"><mesh>${TRI.replace('<triangle v1="0" v2="1" v3="2"/>', '<triangle v1="0" v2="1" v3="2" pid="10" p1="0" p2="1" p3="2"/>')}</mesh></object></resources><build><item objectid="1"/><item objectid="2"/></build>`,
    ),
    [
      ["3D/Texture/a.png", PNG],
      ["3D/Texture/b.jpg", JPG],
      ["3D/Texture/c.tga", TGA],
    ],
  ],
  [
    "beam lattice with clipping, balls and a slice stack",
    MODEL(
      "millimeter",
      `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="2" y="0" z="0"/><vertex x="0" y="2" z="0"/><vertex x="0" y="0" z="2"/></vertices><triangles/><b:beamlattice radius="0.2" minlength="0.01" ballmode="mixed" ballradius="0.3" clippingmode="inside" clippingmesh="2"><b:beams><b:beam v1="0" v2="1" r1="0.2" r2="0.1" cap1="sphere" cap2="hemisphere"/><b:beam v1="1" v2="2"/></b:beams><b:balls><b:ball vindex="3" r="0.4"/></b:balls></b:beamlattice></mesh></object><object id="2" type="model"><mesh><vertices><vertex x="-1" y="-1" z="-1"/><vertex x="3" y="-1" z="-1"/><vertex x="-1" y="3" z="-1"/><vertex x="-1" y="-1" z="3"/></vertices><triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="0" v2="3" v3="2"/></triangles></mesh></object><object id="3"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build>`,
    ),
  ],
  ["unit and requiredextensions variants", MODEL("parsec", `<resources><object id="1"><mesh>${TRI}</mesh></object></resources><build><item objectid="1"/></build>`, "m:tex2coord p")],
  ["no unit, no build", MODEL(null, `<resources><object id="1"><mesh>${TRI}</mesh></object></resources>`)],
  ["production path into a second part", MODEL("millimeter", `<resources><object id="1" type="model"><components><component p:path="/3D/other.model" objectid="4"/></components></object></resources><build><item objectid="1"/></build>`), [["3D/other.model", MODEL("millimeter", `<resources><object id="4"><mesh>${TRI}</mesh></object></resources>`)]]],
  ["a support object and a surface", MODEL("millimeter", `<resources><object id="1" type="support"><mesh>${TRI}</mesh></object><object id="2" type="surface"><mesh>${TRI}</mesh></object></resources><build><item objectid="1"/><item objectid="2"/></build>`)],
  ["no root relationship", "<nope/>"],
  ["not a zip", "not a zip at all"],
  ["empty", ""],
];
const FIXED_BYTES: Uint8Array[] = FIXED.map(([name, root, extra]) =>
  name === "not a zip" ? enc(root) : name === "empty" ? new Uint8Array(0) : name === "no root relationship" ? zipFiles([["x.txt", enc("y")]]) : pack(root, extra),
);
for (const [i, b] of FIXED_BYTES.entries()) compare(b, `fixed ${FIXED[i]![0]}`);
check(!firstDiff, `the check's own packages read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up packages -------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const maybe = (p: number, s: string): string => (rand() < p ? s : "");
/** a number as a file might write it: mostly plain, sometimes odd text */
const num = (): string =>
  pick([
    () => String(int(10)),
    () => (rand() * 20 - 10).toFixed(int(6)),
    () => String(rand() * 1e-3),
    () => pick(["-0", "1e3", ".5", "0x10", "NaN", "Infinity", "abc", "1_0", "", " 2 ", "+2", "1e400", "-", "3."]),
  ])();
const UNITS = ["millimeter", "inch", "micron", "foot", "meter", "centimeter", "constructor", "toString", "__proto__", "", "parsec", "hasOwnProperty", "MILLIMETER"];
const REQ = ["", "", "m", "p b", "b", "t", "m p b s", "unknown"];
const COLOUR = (): string => pick([`#${int(0xffffff).toString(16).padStart(6, "0")}`, `#${int(0xffffffff).toString(16).padStart(8, "0")}`, "#GG0000", "red", "#FF"]);

function vertex(): string {
  return `<vertex x="${num()}" y="${num()}" z="${num()}"/>`;
}

function triangle(nv: number, pids: string[]): string {
  const v = (): string => (rand() < 0.04 ? pick(["", "x", "-1", "1.5", String(nv), "00", " 1 "]) : String(int(nv)));
  const pid = pids.length && rand() < 0.5 ? ` pid="${pick(pids)}"` : "";
  const p = pid && rand() < 0.8 ? ` p1="${int(3)}" p2="${int(3)}" p3="${pick(["", "0", "9", "x"])}"` : "";
  return `<triangle v1="${v()}" v2="${v()}" v3="${v()}"${pid}${p}/>`;
}

function beamLattice(nv: number): string {
  const beams = Array.from({ length: int(4) }, () => `<b:beam v1="${int(nv)}" v2="${int(nv)}"${maybe(0.4, ` r1="${num()}"`)}${maybe(0.4, ` r2="${num()}"`)}${maybe(0.3, ` cap1="${pick(["sphere", "hemisphere", "flat", "none", "x"])}"`)}${maybe(0.3, ` cap2="${pick(["sphere", "flat"])}"`)}/>`).join("");
  const balls = Array.from({ length: int(3) }, () => `<b:ball vindex="${int(nv)}"${maybe(0.7, ` r="${num()}"`)}/>`).join("");
  const attrs = [
    maybe(0.8, ` radius="${num()}"`),
    maybe(0.3, ` minlength="${num()}"`),
    maybe(0.3, ` ballmode="${pick(["none", "mixed", "all", "x"])}"`),
    maybe(0.3, ` ballradius="${num()}"`),
    maybe(0.5, ` clippingmode="${pick(["inside", "outside", "none", "x"])}"`),
    maybe(0.5, ` clippingmesh="${pick(["2", "3", "1", "9"])}"`),
    maybe(0.3, ` representationmesh="${pick(["2", "3", "1"])}"`),
  ].join("");
  return `<b:beamlattice${attrs}>${maybe(0.9, `<b:beams>${beams}</b:beams>`)}${maybe(0.6, `<b:balls>${balls}</b:balls>`)}${maybe(0.1, "<b:ends/>")}</b:beamlattice>`;
}

function mesh(pids: string[]): string {
  const nv = 1 + int(5);
  const verts = Array.from({ length: nv }, () => vertex()).join("");
  const tris = Array.from({ length: int(4) }, () => triangle(nv, pids)).join("");
  return `<mesh><vertices>${verts}</vertices><triangles>${tris}</triangles>${maybe(0.3, beamLattice(nv))}${maybe(0.1, `<slicestack id="${pick(["11", "x"])}"/>`)}</mesh>`;
}

function madeUp(): { root: string; extra: [string, Uint8Array | string][] } {
  const resources: string[] = [];
  const pids: string[] = [];
  const ids: string[] = [];
  if (rand() < 0.5) {
    const id = pick(["5", "6", "x", "12"]);
    pids.push(id);
    resources.push(`<m:colorgroup id="${id}">${Array.from({ length: int(3) }, () => `<m:color color="${COLOUR()}"/>`).join("")}</m:colorgroup>`);
  }
  if (rand() < 0.4) {
    const id = pick(["6", "7"]);
    pids.push(id);
    resources.push(`<basematerials id="${id}">${Array.from({ length: int(3) }, (_, i) => `<base name="m${i}"${maybe(0.9, ` displaycolor="${COLOUR()}"`)}/>`).join("")}</basematerials>`);
  }
  const extra: [string, Uint8Array | string][] = [];
  if (rand() < 0.5) {
    const tid = pick(["3", "4", "8"]);
    const path = pick(["/3D/Texture/a.png", "/3D/Texture/b.jpg", "/3D/Texture/c.tga", "/3D/Texture/gone.png", "3D/Texture/a.png"]);
    resources.push(`<m:texture2d id="${tid}" path="${path}" contenttype="${pick(["image/png", "image/jpeg", "image/x-tga", "text/plain"])}"/>`);
    if (rand() < 0.7) extra.push([pick(["3D/Texture/a.png", "3D/Texture/b.jpg", "3D/Texture/c.tga"]), pick([PNG, JPG, TGA, enc("text")])]);
    pids.push("9");
    resources.push(`<m:texture2dgroup id="9" texid="${tid}">${Array.from({ length: 1 + int(3) }, () => `<m:tex2coord u="${num()}" v="${num()}"/>`).join("")}</m:texture2dgroup>`);
  }
  if (rand() < 0.3) {
    pids.push("13");
    resources.push(`<m:compositematerials id="13" matid="6" matindices="0 1 ${pick(["0", "x", "9"])}"><m:composite values="0.5 0.5"/></m:compositematerials>`);
  }
  if (rand() < 0.3) {
    pids.push("14");
    resources.push(`<m:multiproperties id="14" pids="5 6" blendmethods="mix"><m:multi pindices="0 1"/><m:multi pindices="${pick(["1 0", "0 0", "x y"])}"/></m:multiproperties>`);
  }
  const nObj = 1 + int(3);
  for (let o = 0; o < nObj; o++) {
    const id = rand() < 0.85 ? String(10 + o) : pick(["1", "x", "2"]);
    ids.push(id);
    const type = rand() < 0.85 ? "model" : pick(["support", "surface", "other", ""]);
    const body = rand() < 0.9 ? mesh(pids) : "";
    const comps = rand() < 0.4 ? `<components>${Array.from({ length: 1 + int(2) }, () => `<component${maybe(0.3, ` p:path="${pick(["/3D/other.model", "/3D/nope.model"])}"`)} objectid="${pick([...ids, "10", "11", "missing"])}"${maybe(0.6, ` transform="${Array.from({ length: 12 }, num).join(" ")}"`)}/>`).join("")}</components>` : "";
    const ext = maybe(0.3, `<metadata name="x">${pick(["a", ""])}</metadata>`);
    resources.push(`<object id="${id}"${rand() < 0.8 ? ` type="${type}"` : ""}${maybe(0.3, ` name="${pick(["Part", " Part ", ""])}"`)}${maybe(0.3, ` pid="${pick(pids)}"`)}${maybe(0.3, ` pindex="${pick(["0", "1", "x"])}"`)}>${body}${comps}${ext}</object>`);
  }
  const builds = Array.from({ length: 1 + int(3) }, () =>
    `<item objectid="${rand() < 0.9 ? pick(ids) : "missing"}"${maybe(0.7, ` transform="${Array.from({ length: 12 }, num).join(" ")}"`)}${maybe(0.3, ` partnumber="${pick(["a", "b"])}"`)}/>`,
  ).join("");
  const root = MODEL(
    rand() < 0.6 ? null : pick(UNITS),
    `<resources>${resources.join("")}</resources><build>${builds}</build>`,
    rand() < 0.5 ? "" : pick(REQ),
  );
  if (rand() < 0.3) extra.push(["3D/other.model", MODEL("millimeter", `<resources><object id="1"><mesh>${mesh(pids)}</mesh></object></resources>`)]);
  return { root: rand() < 0.1 ? root.replace("<model", "<m:model") : root, extra };
}

const rounds = Number(process.env.THREEMF_WASM_ROUNDS ?? 1);
for (let k = 0; k < 3000 * rounds; k++) {
  const { root, extra } = madeUp();
  const r = rand();
  const file = r < 0.8 ? pack(root, extra) : r < 0.9 ? zipFiles([["readme.txt", enc("x")], ["3D/3dmodel.model", enc(root)], ["3d/3DMODEL.model", enc("<nope/>")]], r < 0.95) : enc(root);
  compare(file, `made-up ${k}`);
  // the same package cut short, and scrambled inside its root part
  const cut = pack(root.slice(0, int(root.length + 1)), extra);
  compare(cut, `cut ${k}`);
  const at = int(root.length);
  compare(pack(root.slice(0, at) + pick(["<", ">", "&", "\u0000", "x", "/", "\"", "#", "<!--", "<![CDATA["]) + root.slice(at + 1), extra), `scrambled ${k}`);
}
check(!firstDiff, `${(3000 * rounds).toLocaleString("en")} made-up packages, whole, cut and scrambled, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the public files: THREEMF_SAMPLES (default below), walked recursively -----------------------------------------

const folder = process.env.THREEMF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/3mf`;
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.3mf$/i.test(n) ? [p] : [];
  });
if (existsSync(folder)) {
  const files = walk(folder).sort();
  for (const f of files) compare(new Uint8Array(readFileSync(f)), f.slice(folder.length + 1));
  check(!firstDiff, `${files.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no 3MF sample folder; samples not compared");
firstDiff = "";

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 400;
  const rows: string[] = [`<?xml version="1.0"?><model ${NS} unit="inch"><resources><object id="1"><mesh><vertices>`];
  for (let y = 0; y <= n; y++)
    for (let x = 0; x <= n; x++) rows.push(`<vertex x="${x / n}" y="${y / n}" z="${(Math.sin(x / 9) * Math.cos(y / 7)).toFixed(6)}"/>`);
  rows.push(`</vertices><triangles>`);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      rows.push(`<triangle v1="${a}" v2="${a + 1}" v3="${a + n + 2}"/>`, `<triangle v1="${a}" v2="${a + n + 2}" v3="${a + n + 1}"/>`);
    }
  rows.push(`</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`);
  const big = pack(rows.join("\n"));
  let t = performance.now();
  const ts = parse3mfTs(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = parse3mf(big);
  const rustMs = performance.now() - t;
  const faces = ts.parts.reduce((s, p) => s + faceCount(p), 0);
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB 3MF of ${faces.toLocaleString("en")} triangles reads the same: TypeScript ${tsMs.toFixed(0)} ms, 3mf.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0)]) === NO_WASM && differ(parse3mf(FIXED_BYTES[0]!), parse3mfTs(FIXED_BYTES[0]!)) === "", "with no module, parse3mf is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared, ${models.toLocaleString("en")} read as models, the rest refused`);
for (const [why, n] of [...refusals].sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`     ${n.toLocaleString("en")} refused: ${why}`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
