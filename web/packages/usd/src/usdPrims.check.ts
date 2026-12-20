// Checks the USD prims the reader brings in as curves, points, instancers, material inputs, nested variants,
// capsules, planes, layer values and skeletons. Run from web/:
//   npx tsx packages/usd/src/usdPrims.check.ts
// Every case is a layer written in code, so the check needs no environment. The instancer's matrices are
// pxr's own (UsdGeomPointInstancer.ComputeInstanceTransformsAtTime, USD 26.11, run once for the layer below),
// and the plane's extents are pxr's (ComputeExtentFromPlugins). With USD_SAMPLES set to a folder, a row is
// printed for each .usda, .usd or .usdz in it: the parts, lines, points, symbols and instances it reads, and
// the Object Info sets of its first part. With USD_PXR_PYTHON set to a python with pxr, a layer's own values
// (customLayerData, time codes, sublayers) are written as crate and read back. What the checks do not prove:
// the curve shapes against a renderer (the evaluation is checked against the formulas' own endpoints and
// known points), and the NURBS against pxr (pxr has no evaluator here).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseUsd, parseUsda, type UsdFile } from "./read.ts";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) < tol;
const close = (a: readonly number[], b: readonly number[], tol = 1e-5): boolean => a.length === b.length && a.every((v, i) => near(v, b[i], tol));
const bounds = (flat: readonly number[]): [number[], number[]] => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < flat.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], flat[i + k]);
    hi[k] = Math.max(hi[k], flat[i + k]);
  }
  return [lo, hi];
};
const faceNormal = (f: number[]): number[] => {
  const e1 = [f[3] - f[0], f[4] - f[1], f[5] - f[2]];
  const e2 = [f[6] - f[0], f[7] - f[1], f[8] - f[2]];
  return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
};

// ---- curves and points ------------------------------------------------------------------------------

const curves = parseUsda(`#usda 1.0
def BasisCurves "Lin"
{
    int[] curveVertexCounts = [3]
    point3f[] points = [(0, 0, 0), (1, 0, 0), (2, 0, 0)]
    token type = "linear"
    color3f[] primvars:displayColor = [(1, 0, 0)]
}
def BasisCurves "Bez"
{
    int[] curveVertexCounts = [4]
    point3f[] points = [(0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)]
    token type = "cubic"
    token basis = "bezier"
    token wrap = "nonperiodic"
}
def BasisCurves "BSp"
{
    int[] curveVertexCounts = [4]
    point3f[] points = [(0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)]
    token type = "cubic"
    token basis = "bspline"
    token wrap = "nonperiodic"
}
def BasisCurves "Cat"
{
    int[] curveVertexCounts = [4]
    point3f[] points = [(0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)]
    token type = "cubic"
    token basis = "catmullRom"
    token wrap = "nonperiodic"
}
def BasisCurves "Loop"
{
    int[] curveVertexCounts = [3]
    point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
    token type = "linear"
    token wrap = "periodic"
}
def NurbsCurves "Nb"
{
    int[] curveVertexCounts = [4]
    int[] order = [4]
    double[] knots = [0, 0, 0, 0, 1, 1, 1, 1]
    point3f[] points = [(0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)]
}
def NurbsCurves "NbBad"
{
    int[] curveVertexCounts = [2]
    int[] order = [5]
    double[] knots = [0, 0, 0, 0, 0, 0, 0]
    point3f[] points = [(0, 0, 0), (1, 0, 0)]
}
def Points "Pts"
{
    point3f[] points = [(0, 0, 0), (5, 0, 0)]
    color3f[] primvars:displayColor = [(0, 1, 0), (0, 0, 1)]
}
`);
const lineOf = (name: string): { points: number[]; closed: boolean; tag?: string } => {
  const l = curves.tree?.top.lines?.find((x) => x.tag?.startsWith(name));
  return l ?? { points: [], closed: false };
};
const lines = curves.tree?.top.lines ?? [];
check(lines.length === 6 && curves.skipped["curve not read"] === 1, `six curves read, the one with order above its vertex count counted: ${lines.length} lines, skipped ${JSON.stringify(curves.skipped)}`);
const lin = lineOf("Lin");
check(lin.points.length === 9 && close(lin.points, [0, 0, 0, 1, 0, 0, 2, 0, 0]) && !lin.closed, "a linear curve is its vertices");
check(lin.tag === "Lin #ff0000" && curves.tags?.some((t) => t.name === "Lin #ff0000" && t.color?.r === 1) === true, "its displayColor is its class's colour");
const bez = lineOf("Bez");
check(bez.points.length === 27 && close(bez.points.slice(0, 3), [0, 0, 0]) && close(bez.points.slice(-3), [1, 0, 0]), "a nonperiodic cubic bezier runs from its first point to its last");
check(close(bez.points.slice(12, 15), [0.5, 0.75, 0]), `bezier at t = 0.5 is (p0 + 3p1 + 3p2 + p3) / 8: ${bez.points.slice(12, 15).join()}`);
const bsp = lineOf("BSp");
check(bsp.points.length === 123 && close(bsp.points.slice(0, 3), [0, 0, 0]) && close(bsp.points.slice(-3), [1, 0, 0]), "a nonperiodic B-spline starts and ends on its end points (repeated windows at each end)");
check(!close(bsp.points.slice(24, 27), [0, 1, 0]), "a B-spline does not pass through its inner points");
const cat = lineOf("Cat");
check(cat.points.length === 99 && close(cat.points.slice(0, 3), [0, 0, 0]) && close(cat.points.slice(-3), [1, 0, 0]), "a nonperiodic Catmull-Rom runs from its first point to its last");
check(close(cat.points.slice(24, 27), [0, 1, 0]), "a Catmull-Rom curve passes through its inner points (here (0, 1, 0))");
const loop = lineOf("Loop");
check(loop.closed && loop.points.length === 9, "a periodic linear curve is closed");
const nb = lineOf("Nb");
check(nb.points.length === 99 && close(nb.points.slice(0, 3), [0, 0, 0]) && close(nb.points.slice(-3), [1, 0, 0]), "a clamped NURBS (order 4, Bezier knots) runs from first to last point");
check(close(nb.points.slice(48, 51), [0.5, 0.75, 0]), `the NURBS at u = 0.5 is the Bezier midpoint: ${nb.points.slice(48, 51).join()}`);
const pts = curves.tree?.top.points ?? [];
check(pts.length === 2 && close(pts[1].at, [5, 0, 0]) && pts[0].tag === "Pts #00ff00" && pts[1].tag === "Pts #0000ff", "points at their places, each in its colour's class");
check(curves.parts.length === 0, "curves and points make no faces");

{
  // a point cloud coloured point by point makes at most 64 classes; the rest of its points go on no class, counted
  const n = 100;
  const pts = Array.from({ length: n }, (_, i) => `(${i}, 0, 0)`).join(", ");
  const cols = Array.from({ length: n }, (_, i) => `(${(i / n).toFixed(3)}, 0, 0)`).join(", ");
  const cloud = parseUsda(`#usda 1.0
def Points "Cloud"
{
    point3f[] points = [${pts}]
    color3f[] primvars:displayColor = [${cols}]
}
`);
  const top = cloud.tree?.top.points ?? [];
  const tagged = top.filter((q) => q.tag !== undefined).length;
  check(top.length === n && (cloud.tags?.length ?? 0) === 64 && tagged === 64, `per-point colours make 64 classes at most (${cloud.tags?.length} classes, ${tagged} of ${top.length} points on one)`);
  check(cloud.skipped["line or point on None (past 64 classes)"] === n - 64, "the points past them are counted");
}

// ---- instancers -------------------------------------------------------------------------------------

const instLayer = `#usda 1.0
def PointInstancer "Inst"
{
    point3f[] positions = [(1, 2, 3), (-4, 0.5, 7), (0, 0, 0)]
    quath[] orientations = [(0.5, 0.5, 0.5, 0.5), (1, 0, 0, 0), (1, 0, 0, 0)]
    float3[] scales = [(2, 3, 4), (1, 1, 1), (1, 1, 1)]
    int[] protoIndices = [0, 0, 0]
    int64[] invisibleIds = [2]
    rel prototypes = [</Inst/P>]
    def Cube "P"
    {
        double size = 1
    }
}
def Xform "Moved"
{
    double3 xformOp:translate = (10, 0, 0)
    uniform token[] xformOpOrder = ["xformOp:translate"]
    def PointInstancer "Inst2"
    {
        point3f[] positions = [(1, 0, 0)]
        int[] protoIndices = [0]
        rel prototypes = [</Moved/Inst2/P>]
        def Sphere "P"
        {
            double radius = 0.5
        }
    }
}
`;
const inst = parseUsda(instLayer);
const placed = inst.tree?.top.instances ?? [];
check(inst.parts.length === 0 && (inst.tree?.symbols.length ?? 0) === 2, "the prototypes are symbols, not drawn where they stand");
check(placed.length === 2 && placed.every((i) => i.symbol === 0), `the top instancer's instances placed, the invisible one left out: ${placed.length}`);
// pxr's transform for this instance (a 120 degree turn about (1, 1, 1), scale 2, 3, 4, then the translation), as
// the axes' images and the origin: x goes to y, y to z and z to x, scaled
const pxrFirst = [0, 2, 0, 0, 0, 3, 4, 0, 0, 1, 2, 3];
check(close(placed[0].matrix, pxrFirst, 1e-6), `instance 1 is pxr's transform: ${placed[0].matrix.map((v) => v.toFixed(5)).join(", ")}`);
check(close(placed[1].matrix, [1, 0, 0, 0, 1, 0, 0, 0, 1, -4, 0.5, 7]), "a plain translation with no orientation or scale");
// the second instancer is a child of "Moved", so it is a group of its own (named for it), and its instance is in there
const moved = inst.tree?.top.groups.flatMap((g) => g.instances).find((i) => i.symbol === 1);
check(!!moved && moved.symbol === 1 && close(moved.matrix.slice(9, 12), [11, 0, 0]), "under a prim moved 10 along x, the instance at (1, 0, 0) lands at (11, 0, 0)");
const protoParts = inst.tree?.symbols[0].content.parts ?? [];
check(protoParts.length === 1 && faceCount(protoParts[0]) === 6, "the prototype's cube is the symbol's content");

// ---- material inputs --------------------------------------------------------------------------------

const mats = parseUsda(`#usda 1.0
def Xform "Mdl"
{
    def Cube "Box"
    {
        double size = 2
        rel material:binding = </Mdl/Mats/Surf>
    }
    def Cube "Box2"
    {
        double size = 2
        rel material:binding = </Mdl/Mats/Mx>
    }
    def Scope "Mats"
    {
        def Material "Surf"
        {
            token outputs:surface.connect = </Mdl/Mats/Surf/Shader.outputs:surface>
            def Shader "Shader"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor = (0.2, 0.4, 0.6)
                float inputs:roughness = 0.3
                float inputs:metallic = 1
                color3f inputs:emissiveColor = (0, 0, 1)
                float inputs:ior = 1.5
                bool inputs:useSpecularWorkflow = false
                float3 inputs:normal.connect = </Mdl/Mats/Surf/Tex.outputs:rgb>
                token outputs:surface
            }
            def Shader "Tex"
            {
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @n.png@
                token outputs:rgb
            }
        }
        def Material "Mx"
        {
            token outputs:mtlx:surface.connect = </Mdl/Mats/Mx/Std.outputs:out>
            def Shader "Std"
            {
                uniform token info:id = "ND_standard_surface_surfaceshader"
            }
        }
    }
}
`);
const box = mats.parts.find((p) => p.name === "Box");
const psets = (p: { extras?: unknown } | undefined): Record<string, { name: string; value: unknown }[]> => ((p?.extras as { ifc?: { psets?: Record<string, { name: string; value: unknown }[]> } } | undefined)?.ifc?.psets ?? {});
const usdSet = psets(box)["USD material"] ?? [];
const valueOf = (n: string): unknown => usdSet.find((q) => q.name === n)?.value;
check(!!box?.color && near(box.color.r, 0.2) && near(box.color.b, 0.6), "the diffuse colour still comes in");
check(valueOf("material") === "/Mdl/Mats/Surf" && valueOf("roughness") === 0.3 && valueOf("metallic") === 1 && valueOf("ior") === 1.5, `roughness, metallic and ior as numbers: ${JSON.stringify(usdSet)}`);
check(valueOf("emissiveColor") === "0, 0, 1" && valueOf("useSpecularWorkflow") === false, "emissiveColor as text, useSpecularWorkflow as a boolean");
check(valueOf("normal") === "texture n.png", "a linked normal map named by its texture's file");
check(mats.skipped["shader ND_standard_surface_surfaceshader"] === 1, `a MaterialX shader counted by its id, once: ${JSON.stringify(mats.skipped)}`);
check(!psets(mats.parts.find((p) => p.name === "Box2"))["USD material"], "a material without a UsdPreviewSurface gives its part no USD material set");

// ---- nested and in-variant selections ---------------------------------------------------------------

const vars = parseUsda(`#usda 1.0
def Xform "Model" (
    variantSets = "look"
    variants = { string look = "red" }
)
{
    variantSet "look" = {
        "red" {
            def Scope "Mats"
            {
                def Material "Red"
                {
                    token outputs:surface.connect = </Model{look=red}Mats/Red/Shader.outputs:surface>
                    def Shader "Shader"
                    {
                        uniform token info:id = "UsdPreviewSurface"
                        color3f inputs:diffuseColor = (1, 0, 0)
                    }
                }
            }
            def Mesh "Box"
            {
                int[] faceVertexCounts = [3]
                int[] faceVertexIndices = [0, 1, 2]
                point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
                rel material:binding = </Model{look=red}Mats/Red>
            }
            def Mesh "Gem" (
                variants = { string finish = "gloss" }
            )
            {
                int[] faceVertexCounts = [3]
                int[] faceVertexIndices = [0, 1, 2]
                point3f[] points = [(0, 0, 0), (0, 0, 1), (0, 1, 0)]
                variantSet "finish" = {
                    "gloss" {
                        color3f primvars:displayColor = (0, 1, 0)
                    }
                    "matte" {
                        color3f primvars:displayColor = (0, 0, 1)
                    }
                }
            }
        }
    }
}
`);
const vbox = vars.parts.find((p) => p.name === "Box");
check(!!vbox?.color && near(vbox.color.r, 1) && near(vbox.color.g, 0), "a material bound inside the selected variant is found by its path");
const gem = vars.parts.find((p) => p.name === "Gem");
check(!!gem?.color && near(gem.color.g, 1) && near(gem.color.b, 0), "a set nested in a picked variant is applied from its own selection");

// ---- capsules and planes ----------------------------------------------------------------------------

const prims = parseUsda(`#usda 1.0
def Capsule "Cap"
{
    double radius = 1
    double height = 2
    uniform token axis = "Z"
}
def Plane "PX"
{
    double width = 4
    double length = 2
    uniform token axis = "X"
}
def Plane "PY"
{
    double width = 4
    double length = 2
    uniform token axis = "Y"
}
def Plane "PZ"
{
    double width = 4
    double length = 2
    uniform token axis = "Z"
}
`);
const cap = prims.parts.find((p) => p.name === "Cap");
const capAll = facesOfMaybe(cap).flat() ?? [];
const [clo, chi] = bounds(capAll);
check(!!cap && close(clo, [-1, -1, -2], 1e-9) && close(chi, [1, 1, 2], 1e-9), `a capsule of radius 1 and height 2 (its caps round to 3 units along z): ${clo.join()} to ${chi.join()}`);
check(!prims.skipped.capsule && !prims.skipped.plane, "capsules and planes are drawn, not counted");
const planeOf = (n: string) => prims.parts.find((p) => p.name === n);
const pxAll = facesOfMaybe(planeOf("PX")).flat() ?? [];
const [pxl, pxh] = bounds(pxAll);
check(close(pxl, [0, -1, -2], 1e-9) && close(pxh, [0, 1, 2], 1e-9), `pxr's extents for an X plane: its width along z, length along y: ${pxl.join()} to ${pxh.join()}`);
const [pyl, pyh] = bounds(facesOfMaybe(planeOf("PY")).flat() ?? []);
check(close(pyl, [-2, 0, -1], 1e-9) && close(pyh, [2, 0, 1], 1e-9), "pxr's extents for a Y plane: width along x, length along z");
const [pzl, pzh] = bounds(facesOfMaybe(planeOf("PZ")).flat() ?? []);
check(close(pzl, [-2, -1, 0], 1e-9) && close(pzh, [2, 1, 0], 1e-9), "pxr's extents for a Z plane: width along x, length along y");
const nZ = faceNormal(facesOf(planeOf("PZ")!)[0]);
const nY = faceNormal(facesOf(planeOf("PY")!)[0]);
const nX = faceNormal(facesOf(planeOf("PX")!)[0]);
check(nZ[2] > 0 && nY[1] > 0 && nX[0] > 0, `each plane's normal points along its axis: ${nX.map((v) => v.toFixed(1))}, ${nY.map((v) => v.toFixed(1))}, ${nZ.map((v) => v.toFixed(1))}`);

// ---- layer values and sublayers ---------------------------------------------------------------------

const layer = parseUsda(`#usda 1.0
(
    customLayerData = {
        string key = "value"
        int count = 5
        dictionary nested = {
            string inner = "x"
        }
    }
    documentation = "docs here"
    comment = "hello"
    endTimeCode = 100
    startTimeCode = 1
    timeCodesPerSecond = 24
    subLayers = [
        @sub.usd@,
        @other.usd@
    ]
)
def Scope "S"
{
}
`);
const lset = layer.layerSets?.["USD layer"] ?? [];
const lv = (n: string) => lset.find((q) => q.name === n)?.value;
check(lv("startTimeCode") === 1 && lv("endTimeCode") === 100 && lv("timeCodesPerSecond") === 24, "the time codes as numbers");
check(lv("customLayerData.key") === "value" && lv("customLayerData.count") === 5 && lv("customLayerData.nested.inner") === "x", "customLayerData's keys, nested ones dotted");
check(lv("documentation") === "docs here" && lv("comment") === "hello", "documentation and comment as text");
check(layer.skipped.sublayer === 2, "each sublayer counted, none composed");

// ---- skeletons --------------------------------------------------------------------------------------

const rig = parseUsda(`#usda 1.0
def SkelRoot "Rig"
{
    def Skeleton "Skel"
    {
        uniform matrix4d[] bindTransforms = [(1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)]
        uniform token[] joints = ["J"]
    }
    def Mesh "Body"
    {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
        matrix4d primvars:skel:geomBindTransform = ((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (5, 0, 0, 1))
        rel skel:skeleton = </Rig/Skel>
    }
    def SkelAnimation "Anim"
    {
        uniform token[] joints = ["J"]
    }
}
`);
const body = rig.parts.find((p) => p.name === "Body");
check(!!body && near(bounds(facesOf(body).flat())[0][0], 5), "a skinned mesh at its bind pose: its geomBindTransform moves its points to the skeleton's space");
check(rig.skipped.skeleton === 1 && rig.skipped.animation === 1, `a skeleton and an animation counted: ${JSON.stringify(rig.skipped)}`);

// ---- public files (USD_SAMPLES) ----------------------------------------------------------------------

const samples = process.env.USD_SAMPLES;
if (samples) {
  for (const name of readdirSync(samples).filter((n) => /\.usd[acz]?$/i.test(n)).sort()) {
    try {
      const bytes = new Uint8Array(readFileSync(join(samples, name)));
      const r: UsdFile = parseUsd(bytes);
      const t = r.tree;
      const first = r.parts[0] ?? t?.top.parts[0] ?? t?.symbols[0]?.content.parts[0];
      const sets = Object.keys((first?.extras as { ifc?: { psets?: object } } | undefined)?.ifc?.psets ?? {});
      console.log(`row ${name}: parts ${r.parts.length}, tree lines ${t?.top.lines?.length ?? 0}, points ${t?.top.points?.length ?? 0}, symbols ${t?.symbols.length ?? 0}, instances ${t?.top.instances.length ?? 0}, skipped ${JSON.stringify(r.skipped)}, first part's sets [${sets.join(", ")}], layer sets ${Object.keys(r.layerSets ?? {}).join(", ") || "none"}`);
    } catch (e) {
      console.log(`row ${name}: not read: ${(e as Error).message}`);
    }
  }
}

// ---- layer values from a crate (USD_PXR_PYTHON) -------------------------------------------------------

const pxr = process.env.USD_PXR_PYTHON;
if (pxr) {
  const dir = mkdtempSync(join(tmpdir(), "usdprims-"));
  try {
    const src = join(dir, "layer.usda");
    const crate = join(dir, "layer.usdc");
    writeFileSync(src, `#usda 1.0
(
    customLayerData = {
        string key = "value"
        int count = 5
    }
    endTimeCode = 100
    startTimeCode = 1
    subLayers = [@sub.usd@]
)
def Scope "S"
{
}
`);
    execFileSync(pxr, ["-I", "-c", `from pxr import Sdf; Sdf.Layer.FindOrOpen(${JSON.stringify(src)}).Export(${JSON.stringify(crate)})`], { stdio: "ignore" });
    const c = parseUsd(new Uint8Array(readFileSync(crate)));
    const cs = c.layerSets?.["USD layer"] ?? [];
    const cv = (n: string) => cs.find((q) => q.name === n)?.value;
    check(cv("customLayerData.key") === "value" && cv("customLayerData.count") === 5, "a pxr crate's customLayerData read back");
    check(cv("startTimeCode") === 1 && cv("endTimeCode") === 100 && c.skipped.sublayer === 1, "a pxr crate's time codes read back, its sublayer counted");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(failures === 0 ? "all checks passed" : `${failures} failed`);
if (failures > 0) process.exit(1);
