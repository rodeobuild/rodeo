// Checks usd.wasm (the Rust in ../rust) against read.ts: the same parts, or the same error, to the bit. Run from web/:
//   npx tsx packages/usd/src/usdWasm.check.ts </dev/null
// On text layers made up here (meshes, lights, curves, points, instancers, materials with textures, variants, references,
// dictionaries, time samples, names that are prototype keys), on binary layers cut and scrambled, on the public samples
// (USD_SAMPLES: default ~/Desktop/openvwx-scratch/version-samples/usd and .../usdz), and on a big mesh, timed.
// Set USD_WASM_ROUNDS for more made-up layers (default 1). `npx tsx scripts/rust.ts check` makes sure usd.wasm was built
// from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parseUsd as parseUsdTs, parseUsda as parseUsdaTs } from "./read.ts";
import { parseUsd, parseUsda } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../usd.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `usd.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's parts or message, and usd.wasm's: a trap fails, rather than falling back */
function run(f: () => unknown): unknown {
  try {
    return { parts: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
function note(d: string, where: string): void {
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

/** A binary or a usdz file: read.ts's parseUsd against usd.wasm's, through the exported wrapper with the module in use. */
function compareFile(file: Uint8Array, where: string): void {
  // each read gets its own plain Uint8Array: a Node Buffer's views come back as Buffers, and the comparison is of bytes
  const ts = run(() => parseUsdTs(new Uint8Array(file)));
  const rust = run(() => wasm.strict(0, [new Uint8Array(file)]));
  compared++;
  note(differ(rust, ts), where);
}

/** A text layer: read.ts's parseUsda against usd.wasm's (the layer with no asset function). */
function compareText(text: string, where: string): void {
  const ts = run(() => parseUsdaTs(text));
  const rust = run(() => wasm.strict(1, [text]));
  compared++;
  note(differ(rust, ts), where.slice(0, 400));
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---- the check's own layers -------------------------------------------------------------------------------------

const FIXED: string[] = [
  `#usda 1.0
(
    defaultPrim = "World"
    metersPerUnit = 0.01
    upAxis = "Y"
)
def Xform "World"
{
    def Mesh "Cube" (
        prepend apiSchemas = ["MaterialBindingAPI"]
    )
    {
        point3f[] points = [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1), (-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1)]
        int[] faceVertexCounts = [4, 4, 4, 4, 4, 4]
        int[] faceVertexIndices = [0, 1, 2, 3, 4, 7, 6, 5, 0, 4, 5, 1, 1, 5, 6, 2, 2, 6, 7, 3, 3, 7, 4, 0]
        color3f[] primvars:displayColor = [(0.8, 0.2, 0.1)]
        matrix4d xformOp:transform = ( (1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (2, 0, 0, 1) )
        uniform token[] xformOpOrder = ["xformOp:transform"]
        rel material:binding = </World/Mat>
    }
    def Sphere "Ball" { double radius = 0.5 }
    def Cylinder "Tube" { double radius = 0.3
        double height = 2
        token axis = "Z" }
    def Capsule "Pill" { double height = 1.5 }
    def Plane "Floor" { double width = 4
        double length = 3 }
    def Cone "Spike" { uniform token axis = "Y"
        double height = 1 }
    def Cube "Dimmed" (visibility = "invisible") { }
    def Scope "Holder" {
        def Mesh "Inner" { }
    }
    def Points "Dots" {
        point3f[] points = [(0, 0, 0), (1, 0, 0)]
        color3f[] primvars:displayColor = [(0, 1, 0), (0, 0, 1)]
    }
    def BasisCurves "Wire" {
        uniform token type = "linear"
        point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (2, 2, 2)]
        int[] curveVertexCounts = [4, 1]
    }
    def NurbsCurves "Spline" {
        int[] curveVertexCounts = [4]
        point3f[] points = [(0, 0, 0), (1, 2, 0), (2, 0, 0), (3, 2, 0)]
        double[] knots = [0, 0, 0, 0, 1, 1, 1, 1]
        int[] order = [4]
    }
    def PointInstancer "Crowd" {
        rel prototypes = [</World/Ball>]
        point3f[] positions = [(0, 0, 0), (3, 0, 0), (6, 0, 0)]
        int[] protoIndices = [0, 0, 0]
        quatf[] orientations = [(1, 0, 0, 0), (0.7071, 0, 0.7071, 0), (1, 0, 0, 0)]
        float3[] scales = [(1, 1, 1), (2, 2, 2), (1, 1, 1)]
        int64[] invisibleIds = [1]
    }
    def DistantLight "Sun" { float inputs:intensity = 2
        color3f inputs:color = (1, 0.9, 0.8)
        float3 xformOp:rotateXYZ = (-45, 30, 0)
        uniform token[] xformOpOrder = ["xformOp:rotateXYZ"] }
    def SphereLight "Bulb" { float inputs:intensity = 500
        float inputs:exposure = 1
        float inputs:shaping:cone:angle = 30
        float inputs:shaping:cone:softness = 0.2 }
    def DomeLight "Sky" { float inputs:intensity = 1 }
    def NurbsPatch "Surf" { }
    def Mesh "Clipped" {
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0), (1, 1, 0)]
        int[] faceVertexCounts = [4, 3]
        int[] faceVertexIndices = [0, 1, 3, 2, 0, 1, 9]
    }
}
def Material "Mat"
{
    token outputs:surface.connect = </World/Mat/Shader.outputs:surface>
    def Shader "Shader"
    {
        uniform token info:id = "UsdPreviewSurface"
        color3f inputs:diffuseColor.connect = </World/Mat/Tex.outputs:rgb>
        float inputs:roughness = 0.4
        float inputs:metallic = 0.1
        float inputs:opacity = 0.5
        token outputs:surface
    }
    def Shader "Tex"
    {
        uniform token info:id = "UsdUVTexture"
        asset inputs:file = @./skin.png@
        token inputs:wrapS = "repeat"
        token inputs:wrapT = "mirror"
        float4 inputs:fallback = (0.5, 0.5, 0.5, 1)
        token outputs:rgb
    }
}
`,
  `#usda 1.0
(
    customLayerData = {
        string doc = "made up"
        dictionary nested = { int n = 3 }
    }
    startTimeCode = 1
    endTimeCode = 24
)
def "Root" (
    variants = { string look = "red" }
    prepend variantSets = "look"
    references = @./other.usda@</Target>
)
{
    variantSet "look" = {
        "red" (
            doc = "red look"
        ) {
            color3f[] primvars:displayColor = [(1, 0, 0)]
            def Mesh "Body" {
                point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
                int[] faceVertexCounts = [3]
                int[] faceVertexIndices = [0, 1, 2]
            }
        }
        "blue" {
            color3f[] primvars:displayColor = [(0, 0, 1)]
        }
    }
    double3 xformOp:translate = (1, 2, 3)
    double3 xformOp:scale.timeSamples = { 1: (1, 1, 1), 24: (2, 2, 2) }
    uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:scale"]
    dictionary __proto__ = { string constructor = "x" }
    dictionary constructor = { int toString = 1 }
    string[] names = ["a", "b\\"c", "d\\\\e"]
    rel hidden = None
}
`,
  `#usda 1.0
def Mesh "Odd" (
    active = false
)
{
    point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0), (5, 5, 5)]
    int[] faceVertexCounts = [3, 0, 1, 4]
    int[] faceVertexIndices = [0, 1, 2, 9, 0, 1, 2, 3]
    texCoord2f[] primvars:st = [(0, 0), (1, 0), (0, 1)]
    token primvars:st:interpolation = "vertex"
    def GeomSubset "Part" {
        uniform token elementType = "face"
        uniform token familyName = "materialBind"
        int[] indices = [0, 2]
        rel material:binding = </Odd>
    }
}
`,
  "#usda 1.0\n",
  "#usdaX\n",
  "PXR-USDC",
  "",
  "#usda 1.0\ndef Mesh \"x\" {\n  point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]\n  int[] faceVertexCounts = [3]\n  int[] faceVertexIndices = [0, 1, 2]\n  double[] times.timeSamples = { 0: [1, 2], 2: [3, 4] }\n}\n",
  "#usda 1.0\ndef Mesh \"loop\" (\n  references = [@./a.usd@, </X>, @./b.usd@]\n)\n{\n}\n",
  "#usda 1.0\ndef \"Ref\" (\n  references = []\n)\n{\n}\n",
  "#usda 1.0\ndef \"Ref\" (\n  references = [(]\n)\n{\n}\n",
  "#usda 1.0\ndef \"Weird\" (\n  references = [=]\n)\n{\n}\n",
  "#usda 1.0\ndef Mesh \"Bad\"\n{\n  point3f[] points = [(0, 0\n}\n",
  "#usda 1.0\ndef Mesh \"Neg\"\n{\n  point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]\n  int[] faceVertexCounts = [3, -1]\n  int[] faceVertexIndices = [0, 1, 2]\n}\n",
];
for (const [i, t] of FIXED.entries()) compareText(t, `fixed ${i}`);
check(!firstDiff, `the check's own layers read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up layers ---------------------------------------------------------------------------------------------

let seed = 9091;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const num = (): string => pick([() => String(int(10)), () => (rand() * 20 - 10).toFixed(int(6)), () => pick(["-0", "1e3", ".5", "NaN", "inf", "1.5e-3", "-2"])])();
const NAMES = ["Mesh", "Cube", "Sphere", "Cylinder", "Cone", "Capsule", "Plane", "BasisCurves", "NurbsCurves", "Points", "PointInstancer", "SphereLight", "DistantLight", "DomeLight", "NurbsPatch", "Skeleton", "Material", "Shader", "Scope", "Xform", "GeomSubset"];
const KEYS = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", "length", "0", "10", "x"];

function madeUpLayer(): string {
  const lines: string[] = ["#usda 1.0"];
  if (rand() < 0.6) lines.push(`(\n    defaultPrim = "${pick(["World", "Missing", "constructor"])}"\n    metersPerUnit = ${pick(["0.01", "1", "0", "-1", "2.5"])}\n    upAxis = "${pick(["Y", "Z", "X"])}"\n)`);
  const nPrims = 1 + int(4);
  for (let p = 0; p < nPrims; p++) {
    const ty = pick(NAMES);
    const nm = pick(["World", "Thing", "constructor", `p${int(5)}`]);
    lines.push(`def ${ty} "${nm}" {`);
    const nv = 3 + int(8);
    const pts = Array.from({ length: nv }, () => `(${num()}, ${num()}, ${num()})`).join(", ");
    if (rand() < 0.8) lines.push(`  point3f[] points = [${pts}]`);
    if (rand() < 0.7) lines.push(`  int[] faceVertexCounts = [${Array.from({ length: 1 + int(4) }, () => pick(["3", "4", "0", "5", "-1"])).join(", ")}]`);
    if (rand() < 0.7) lines.push(`  int[] faceVertexIndices = [${Array.from({ length: 4 + int(10) }, () => (rand() < 0.1 ? num() : String(int(nv + 2)))).join(", ")}]`);
    if (rand() < 0.5) lines.push(`  color3f[] primvars:displayColor = [(${num()}, ${num()}, ${num()})]`);
    if (rand() < 0.3) lines.push(`  double radius = ${num()}`);
    if (rand() < 0.3) lines.push(`  token axis = "${pick(["X", "Y", "Z", "W"])}"`);
    if (rand() < 0.3) lines.push(`  matrix4d xformOp:transform = ( (1, 0, 0, 0), (0, ${num()}, 0, 0), (0, 0, 1, 0), (${num()}, 0, 0, 1) )`);
    if (rand() < 0.3) lines.push(`  uniform token[] xformOpOrder = ["${pick(["xformOp:transform", "!resetXformStack!", "!invert!xformOp:transform", "xformOp:rotateZ", "xformOp:orient"])}", "xformOp:translate"]`);
    if (rand() < 0.3) lines.push(`  float3 xformOp:rotateXYZ = (${num()}, ${num()}, ${num()})`);
    if (rand() < 0.3) lines.push(`  quatf xformOp:orient = (${pick(["1", "0.5", "0"])}, ${num()}, ${num()}, ${num()})`);
    if (rand() < 0.3) lines.push(`  rel material:binding = <${pick(["/World/M", "/M", "/missing", "constructor"])}>`);
    if (rand() < 0.2) lines.push(`  ${pick(KEYS)} = { ${pick(KEYS)} = ${num()} }`);
    if (rand() < 0.2) lines.push(`  dictionary ${pick(KEYS)} = { string ${pick(KEYS)} = "${pick(["a", "b c", "d"])}" }`);
    if (rand() < 0.2) lines.push(`  double times.timeSamples = { ${int(5)}: ${num()}, ${int(5)}: ${num()} }`);
    if (rand() < 0.2) lines.push(`  asset inputs:file = @${pick(["./a.png", "./b.jpg", "./c.exr", "./missing.png"])}@`);
    if (rand() < 0.2) lines.push(`  int[] invisibleIds = [${num()}, 1]`);
    if (rand() < 0.2) lines.push(`  int[] protoIndices = [${num()}, 0]`);
    if (rand() < 0.2) lines.push(`  rel prototypes = [</World/Thing>]`);
    if (rand() < 0.2) lines.push(`  int[] order = [${pick(["3", "4", "1", "2.5", "0", "9"])}]`);
    if (rand() < 0.2) lines.push(`  double[] knots = [${Array.from({ length: 3 + int(8) }, () => String(int(6))).join(", ")}]`);
    if (rand() < 0.2) lines.push(`  int[] curveVertexCounts = [${Array.from({ length: 1 + int(3) }, () => String(2 + int(5))).join(", ")}]`);
    if (rand() < 0.2) lines.push(`  def Scope "Child" { }`);
    lines.push("}");
  }
  let text = lines.join("\n") + "\n";
  const r = rand();
  if (r < 0.08) text = text.slice(0, int(text.length));
  else if (r < 0.12) text = text.replace(/\d/, pick(["", "x", "9", "-", "("]));
  else if (r < 0.14) text = text.replace("{", pick(["{{", "", "[", "("]));
  return text;
}

const rounds = Number(process.env.USD_WASM_ROUNDS ?? 1);
for (let k = 0; k < 1500 * rounds; k++) compareText(madeUpLayer(), `made-up layer ${k}`);
check(!firstDiff, `${(1500 * rounds).toLocaleString("en")} made-up text layers, whole, cut and scrambled, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- odd tokens ---------------------------------------------------------------------------------------------------

// The module reads a text of plain ASCII with no backslash where it lies, any other as UTF-16 units (layer.rs, tokenize_plain
// and tokenize16). Pieces that start, end or break tokens are put into layers anywhere; each is read as it is, and again
// with a comment at its end that has a backslash or a letter past ASCII in it, which changes nothing but the way it is read.
{
  const ODD = [
    '"', "'", '"""', "'''", '""', "@", "@@@", "@@", "<", ">", "#", "# a 'comment' \"\n", "+", "-", ".", "..", "-.", "+.5", "5.", "1.2.3", "1e", "1e+", "1E-3", "-inf", "+INF", "-Inf",
    "-nan", "nan", "+n", "-i", "-I2", "infinity", "-infinity", "1".repeat(63), "1".repeat(64), "1".repeat(65), `0.${"3".repeat(70)}`, `${"9".repeat(62)}e1`, "\t", "\r\n", "\n", ";", "&", "a:b.c:d", "_x", "9a", "\u0000", "\u007f",
    '"""a "quoted" \'word\'"""', "'a\"b'", "@./a b.png@", "@@@a@b@@@", "</A/B.c>", "< >", "(", ")", "[", "]", "{", "}", "=", ",",
  ];
  let different = 0;
  let same = 0;
  const count = 6000 * rounds;
  for (let k = 0; k < count; k++) {
    let text = madeUpLayer();
    for (let n = 1 + int(3); n > 0; n--) {
      const at = 9 + int(text.length - 9);
      text = text.slice(0, at) + pick(["", " "]) + pick(ODD) + pick(["", " "]) + text.slice(at + (rand() < 0.3 ? int(4) : 0));
    }
    if (rand() < 0.2) text += pick(ODD);
    compareText(text, `odd tokens ${k}: ${text}`);
    const units = `${text}\n${pick(["# \\", "# \u00e9"])}`;
    // (a quote left open takes the comment into its string, so the TypeScript says which should read alike)
    if (differ(run(() => parseUsdaTs(`${text}\n`)), run(() => parseUsdaTs(units)))) continue;
    same++;
    if (differ(run(() => wasm.strict(1, [`${text}\n`])), run(() => wasm.strict(1, [units])))) different++;
  }
  check(!firstDiff, `${count.toLocaleString("en")} layers with odd tokens read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  check(different === 0 && same > count / 2, `${same.toLocaleString("en")} of them the same read where they lie and as UTF-16 units (${different} differ)`);
  firstDiff = "";
}

// ---- binary layers, cut and scrambled ----------------------------------------------------------------------------

const SAMPLE_ROOT = process.env.USD_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples`;
const usdcFolder = join(SAMPLE_ROOT, "usd");
const usdzFolder = join(SAMPLE_ROOT, "usdz");
const samples: { name: string; bytes: Uint8Array }[] = [];
for (const folder of [usdcFolder, usdzFolder]) {
  if (!existsSync(folder)) continue;
  for (const f of readdirSync(folder, { recursive: true }).map(String).sort()) {
    if (/\.usd[acz]?$/i.test(f)) samples.push({ name: f, bytes: readFileSync(join(folder, f)) });
  }
}
const crate = samples.find((s) => s.bytes.length > 8 && new TextDecoder().decode(s.bytes.subarray(0, 8)) === "PXR-USDC");
if (crate) {
  for (let k = 0; k < 600; k++) {
    const b = new Uint8Array(crate.bytes);
    const cut = k % 3 === 0;
    const cutAt = int(b.length);
    const file = cut ? b.slice(0, cutAt) : b;
    if (!cut) for (let s = 0; s < 1 + int(6); s++) b[int(b.length)] = int(256);
    compareFile(cut ? file : b, `${crate.name} scrambled ${k}`);
  }
  check(!firstDiff, `${crate.name} cut and scrambled 600 ways read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no binary USD sample; cut and scrambled files not compared");

// ---- public samples ---------------------------------------------------------------------------------------------

if (samples.length) {
  for (const s of samples) compareFile(s.bytes, s.name);
  check(!firstDiff, `${samples.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no USD sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 160;
  const pts: string[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) pts.push(`(${x / n}, ${y / n}, ${(Math.sin(x / 9) * Math.cos(y / 7)).toFixed(6)})`);
  const counts: string[] = [];
  const idx: string[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      counts.push("4");
      idx.push(String(a), String(a + 1), String(a + n + 2), String(a + n + 1));
    }
  const big = `#usda 1.0\n(\n    metersPerUnit = 0.01\n)\ndef Mesh "Big"\n{\n  point3f[] points = [${pts.join(", ")}]\n  int[] faceVertexCounts = [${counts.join(", ")}]\n  int[] faceVertexIndices = [${idx.join(", ")}]\n}\n`;
  let t = performance.now();
  const ts = parseUsdaTs(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(1, [big]);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB layer of ${(n * n).toLocaleString("en")} faces reads the same: TypeScript ${tsMs.toFixed(0)} ms, usd.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const probe = enc(FIXED[0]!);
check(wasm.call(0, [probe]) === NO_WASM && wasm.call(1, [FIXED[0]!]) === NO_WASM, "with no module, the wrappers give NO_WASM");
check(differ(parseUsd(probe), parseUsdTs(probe)) === "" && differ(parseUsda(FIXED[0]!), parseUsdaTs(FIXED[0]!)) === "", "with no module, parseUsd and parseUsda are read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
