// Checks the USD reader under Node. Run from web/:
//   npx tsx packages/usd/src/read.check.ts
// What write.ts writes reads back: the same faces at the same places, coloured, grouped by
// layer, from text and from a .usdz. A hand-written layer tries what other tools write:
// xformOps (translate, rotateXYZ, scale, a matrix, an inverted op, a reset), a reference inside
// the layer, a GeomSubset bound to its own material, a Cube, a left-handed mesh, an inactive and
// an invisible prim, metadata, dictionaries and variant sets passed over, centimetres and z up.
// A binary USD cut short is refused. With BLENDER set to Blender's binary
// (BLENDER=/Applications/Blender.app/Contents/MacOS/Blender), a scene Blender writes is read as
// .usda, as .usdc (binary) and as .usdz (binary inside), each the same; and binary USD that USD
// itself writes (the pxr inside Blender, USD 25.02 in Blender 4.4: every crate version from 0.4.0 to
// 0.12.0, its default being 0.9.0) holding every kind of value, compressed arrays, time samples,
// references, a payload (from 0.8.0) and variants reads the values written, and the scene the same as
// USD's own text of it; each file must carry the version asked for.
// Built in code: coordinates through a UsdTransform2d and a wrap mode, a texel scale counted as not
// applied, a time-sampled value read at its earliest sample (or at the default), a variant the prim
// selects, and a reference into a file of the package. With USD_PXR_PYTHON set to a python whose pxr
// writes crate 0.13.0 to 0.16.0 (the venv's pxr 26.11), those versions are written and read too, and
// a package of a binary layer that references a binary neighbour is packed by pxr and read.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { usdScene, usdzPackage } from "./write.ts";
import { parseUsd, parseUsda } from "./read.ts";
import { unzip } from "@rodeo.build/codecs";

const unzipNames = (bytes: Uint8Array): string[] => [...unzip(bytes).keys()];
import { readCrate } from "./usdc.ts";
import { faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) < tol;

// ---- what Export USD writes comes back ---------------------------------------------------------

const box = new Float32Array([0, 0, 1000, 1000, 0, 1000, 1000, 1000, 1000, 0, 0, 1000, 1000, 1000, 1000, 0, 1000, 1000]);
const tri = new Float32Array([4000, 0, 0, 5000, 0, 0, 5000, 0, 1000]);
const mesh = (objectId: string, layerId: string, triangles: Float32Array, color: string): Mesh3D => ({ objectId, layerId, classIndex: 0, triangles, edges: new Float32Array(), color, opacity: 1, texture: -1 });
const doc = {
  resources: () => [],
  object: (id: string) => ({ id, name: id, typeName: "Mesh", className: "None", layerId: id === "a" ? "L1" : "L2" }),
  layers: () => [
    { id: "L1", name: "Ground" },
    { id: "L2", name: "Roof" },
  ],
  records: () => [],
} as unknown as VwxDocument;
const scene = usdScene(doc, [mesh("a", "L1", box, "#ff0000"), mesh("b", "L2", tri, "#0000ff")], { organization: "layer", combine: false, records: false, textures: false });
const back = parseUsda(scene.text);
check(back.metersPerUnit === 1 && back.upAxis === "Y", "Export USD's metres and y up read back");
check(back.parts.length === 2 && back.parts.map((p) => faceCount(p)).join() === "2,1", "two parts, two faces and one");
check(back.parts[0].group === "Ground" && back.parts[1].group === "Roof", "grouped by the layer Xforms under the default prim");
check(!!back.parts[0].color && near(back.parts[0].color.r, 1) && near(back.parts[0].color.b, 0) && !!back.parts[1].color && near(back.parts[1].color.b, 1), "each part's material colour");
// the triangle's corners, y up in metres: (4, 0, 0), (5, 0, 0), (5, 1, 0)
const f = facesOf(back.parts[1])[0];
check(f.length === 9 && [4, 0, 0, 5, 0, 0, 5, 1, 0].every((v, i) => near(f[i], v)), "the corners where they were written");
const pkg = usdzPackage([["scene.usda", new TextEncoder().encode(scene.text)]]);
const fromPkg = parseUsd(pkg);
check(fromPkg.parts.length === 2 && facesOf(fromPkg.parts[1])[0].every((v, i) => near(v, f[i])), "the same from a .usdz");

// ---- what other tools write ---------------------------------------------------------------------

const text = `#usda 1.0
(
    """A test
    layer"""
    defaultPrim = "World"
    metersPerUnit = 0.01
    upAxis = "Z"
    customLayerData = { string creator = "hand { not a brace" }
)

def Xform "World" (
    kind = "assembly"
)
{
    def Xform "Moved"
    {
        double3 xformOp:translate = (100, 0, 0)
        float3 xformOp:rotateXYZ = (0, 0, 90)
        float3 xformOp:scale = (2, 2, 2)
        uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:rotateXYZ", "xformOp:scale"]

        def Mesh "Quad" (
            prepend apiSchemas = ["MaterialBindingAPI"]
        )
        {
            int[] faceVertexCounts = [4, 3]
            int[] faceVertexIndices = [0, 1, 2, 3, 0, 2, 4]
            point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (2, 2, 0)]
            color3f[] primvars:displayColor = [(0, 1, 0)] (
                interpolation = "constant"
            )
            rel material:binding = </World/Looks/Red>
            float3[] extent.timeSamples = { 0: [(0, 0, 0), (1, 1, 0)], 1: [(0, 0, 0), (1, 1, 0)] }

            def GeomSubset "Blue" (
                prepend apiSchemas = ["MaterialBindingAPI"]
            )
            {
                uniform token elementType = "face"
                uniform token familyName = "materialBind"
                int[] indices = [1]
                rel material:binding = </World/Looks/Blue>
            }
        }
    }

    def Xform "Matrix"
    {
        matrix4d xformOp:transform = ( (1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (10, 20, 30, 1) )
        uniform token[] xformOpOrder = ["xformOp:transform"]

        def Cube "Box"
        {
            double size = 4
        }
    }

    def Xform "Inverted"
    {
        double3 xformOp:translate = (5, 0, 0)
        uniform token[] xformOpOrder = ["!invert!xformOp:translate"]

        def Mesh "Left"
        {
            uniform token orientation = "leftHanded"
            int[] faceVertexCounts = [3]
            int[] faceVertexIndices = [0, 1, 2]
            point3f[] points = [(0, 0, 0), (0, 1, 0), (1, 0, 0)]
        }
    }

    def Xform "Copy" (
        prepend references = </World/Moved>
    )
    {
        double3 xformOp:translate = (0, 500, 0)
        uniform token[] xformOpOrder = ["xformOp:translate"]
    }

    def Xform "Reset"
    {
        double3 xformOp:translate = (1000, 0, 0)
        uniform token[] xformOpOrder = ["xformOp:translate"]
        def Xform "Child"
        {
            uniform token[] xformOpOrder = ["!resetXformStack!"]
            def Mesh "Here"
            {
                int[] faceVertexCounts = [3]
                int[] faceVertexIndices = [0, 1, 2]
                point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
            }
        }
    }

    def Mesh "Off" (
        active = false
    )
    {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
    }

    def Mesh "Hidden"
    {
        token visibility = "invisible"
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
    }

    def BasisCurves "Curve"
    {
    }

    def Xform "Variants" (
        variantSets = "look"
    )
    {
        variantSet "look" = {
            "a" {
                def Mesh "InVariant" {}
            }
        }
    }

    def Scope "Looks"
    {
        def Material "Red"
        {
            token outputs:surface.connect = </World/Looks/Red/Shader.outputs:surface>
            def Shader "Shader"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor = (1, 0, 0)
                token outputs:surface
            }
        }
        def Material "Blue"
        {
            token outputs:surface.connect = </World/Looks/Blue/Surface.outputs:surface>
            def Shader "Surface"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor = (0, 0, 1)
                token outputs:surface
            }
        }
    }
}
`;
const hand = parseUsda(text);
check(hand.metersPerUnit === 0.01 && hand.upAxis === "Z", "centimetres and z up, from the layer's metadata");
const byName = (n: string) => hand.parts.filter((p) => p.name === n);
check(hand.parts.map((p) => p.name).sort().join() === "Box,Here,Left,Quad,Quad,Quad_Blue,Quad_Blue", `the parts: ${hand.parts.map((p) => p.name).sort().join()}`);
const quad = byName("Quad")[0];
// scaled 2, turned 90° about z, moved 100 along x: (1, 0, 0) goes to (100, 2, 0)
check(faceCount(quad) === 1 && [100, 0, 0, 100, 2, 0, 98, 2, 0, 98, 0, 0].every((v, i) => near(facesOf(quad)[0][i], v)), "translate, rotateXYZ and scale, in xformOpOrder");
check(!!quad.color && near(quad.color.r, 1) && near(quad.color.g, 0), "the bound material's colour wins over displayColor");
const blue = byName("Quad_Blue")[0];
check(faceCount(blue) === 1 && !!blue.color && near(blue.color.b, 1), "the GeomSubset's face, in its own material");
const cube = byName("Box")[0];
check(faceCount(cube) === 6 && facesOf(cube).every((face) => face.length === 12) && Math.min(...facesOf(cube).flat().filter((_, i) => i % 3 === 0)) === 8 && Math.max(...facesOf(cube).flat().filter((_, i) => i % 3 === 2)) === 32, "a Cube of size 4 through a matrix's translation (10, 20, 30)");
const left = byName("Left")[0];
check([-4, 0, 0, -5, 1, 0, -5, 0, 0].every((v, i) => near(facesOf(left)[0][i], v)), "an inverted translate, and a left-handed face's corners reversed");
const copies = byName("Quad");
check(copies.length === 2 && near(facesOf(copies[1])[0][1], 500), "a reference inside the layer brings the prim's meshes, moved by its own transform");
check(byName("Here").length === 1 && near(facesOf(byName("Here")[0])[0][0], 0), "resetXformStack ignores the parents' transforms");
check(!hand.parts.some((p) => p.name === "Off" || p.name === "Hidden" || p.name === "InVariant"), "inactive, invisible and variant prims left out");
check(hand.skipped.curve === undefined && !hand.tree, "an empty BasisCurves prim (no curveVertexCounts) comes in as nothing, not counted");

// ---- the six rotate orders ------------------------------------------------------------------------
// A unit x and a unit y, under each rotate op with (30, 40, 50) degrees. The expected corners are
// where pxr (USD 25.02, inside Blender 4.4: UsdGeomXformCache, GetLocalToWorldTransform) puts them.
const rotateOrders: Record<string, number[]> = {
  rotateXYZ: [0.492404, 0.586824, -0.642788, -0.456826, 0.802872, 0.383022],
  rotateXZY: [0.492404, 0.766044, -0.413176, -0.186811, 0.55667, 0.809456],
  rotateYXZ: [0.246202, 0.793412, -0.55667, -0.663414, 0.55667, 0.5],
  rotateYZX: [0.492404, 0.829598, -0.263258, -0.766044, 0.55667, 0.321394],
  rotateZXY: [0.738606, 0.663414, -0.119764, -0.380236, 0.55667, 0.738606],
  rotateZYX: [0.492404, 0.870002, 0.025201, -0.586824, 0.310468, 0.747828],
};
const orderLayer = Object.keys(rotateOrders)
  .map(
    (op) => `def Xform "${op}" {
    float3 xformOp:${op} = (30, 40, 50)
    uniform token[] xformOpOrder = ["xformOp:${op}"]
    def Mesh "Tri" {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(1, 0, 0), (0, 1, 0), (0, 0, 0)]
    }
}`,
  )
  .join("\n");
const orders = parseUsda(`#usda 1.0\n${orderLayer}\n`);
// the parts come in the order the layer lists the orders
Object.entries(rotateOrders).forEach(([op, want], i) => {
  const got = facesOfMaybe(orders.parts[i])[0] ?? [];
  check(got.length === 9 && want.every((v, k) => near(got[k], v, 1e-5)), `${op}: the x and y corners where pxr puts them`);
});
check(orders.parts.length === 6, "a part for each of the six orders");

// ---- textures, opacity and coordinates --------------------------------------------------------------
// A UsdUVTexture's PNG comes in from the package beside the layer, with the mesh's primvars:st per
// corner; the material's constant opacity comes in too. The PNG's bytes here are a signature and a
// few bytes: the reader keeps the image as it is, it doesn't decode it.
const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const textured = `#usda 1.0
(
    metersPerUnit = 1
    upAxis = "Y"
)

def Xform "Plate"
{
    def Mesh "Vertex"
    {
        int[] faceVertexCounts = [4]
        int[] faceVertexIndices = [0, 1, 2, 3]
        point3f[] points = [(0, 0, 0), (2, 0, 0), (2, 1, 0), (0, 1, 0)]
        texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
            interpolation = "vertex"
        )
        rel material:binding = </Plate/Looks/Glass>
    }

    def Mesh "Corners"
    {
        int[] faceVertexCounts = [4]
        int[] faceVertexIndices = [0, 1, 2, 3]
        point3f[] points = [(0, 0, 0), (2, 0, 0), (2, 1, 0), (0, 1, 0)]
        texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
            interpolation = "faceVarying"
        )
        int[] primvars:st:indices = [3, 2, 1, 0]
        rel material:binding = </Plate/Looks/Glass>
    }

    def Mesh "Loose"
    {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
        rel material:binding = </Plate/Looks/Film>
    }

    def Scope "Looks"
    {
        def Material "Glass"
        {
            token outputs:surface.connect = </Plate/Looks/Glass/Shader.outputs:surface>
            def Shader "Shader"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor.connect = </Plate/Looks/Glass/Tex.outputs:rgb>
                float inputs:opacity = 0.25
                token outputs:surface
            }
            def Shader "Tex"
            {
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @textures/tex.png@
                color3f inputs:fallback = (0.5, 0.25, 0.125)
                token outputs:rgb
            }
        }
        def Material "Film"
        {
            token outputs:surface.connect = </Plate/Looks/Film/Shader.outputs:surface>
            def Shader "Shader"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor.connect = </Plate/Looks/Film/Tex.outputs:rgb>
                float inputs:opacity = 1
                token outputs:surface
            }
            def Shader "Tex"
            {
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @textures/film.exr@
                token outputs:rgb
            }
        }
    }
}
`;
const pkgTex = parseUsd(usdzPackage([["plate.usda", new TextEncoder().encode(textured)], ["textures/tex.png", fakePng]]));
const tp = (n: string) => pkgTex.parts.find((p) => p.name === n);
check(pkgTex.textures?.length === 1 && pkgTex.textures[0].mime === "image/png" && pkgTex.textures[0].image.every((b, i) => b === fakePng[i]), "the package's PNG comes in as one texture, its bytes as they are");
check(near(pkgTex.textures?.[0].size ?? 0, 1), "a texture is one metre across: 1 file unit, the layer being in metres");
const vertexPart = tp("Vertex");
check(vertexPart?.texture === 0 && uvsOfPart(vertexPart)?.[0].join() === "0,0,1,0,1,1,0,1", `vertex coordinates per corner: ${uvsOfPart(vertexPart)?.[0].join()}`);
check(near(vertexPart?.opacity ?? 1, 0.25) && !!vertexPart?.color && near(vertexPart.color.r, 0.5) && near(vertexPart.color.b, 0.125), "the constant opacity and the texture's fallback colour");
const cornerPart = tp("Corners");
check(uvsOfPart(cornerPart)?.[0].join() === "0,1,1,1,1,0,0,0", `faceVarying coordinates through their indices: ${uvsOfPart(cornerPart)?.[0].join()}`);
const loose = tp("Loose");
check(loose?.texture === undefined && loose?.opacity === undefined, "an image that is not a PNG or JPEG leaves its part without a texture, and opacity 1 is no opacity");
check(pkgTex.skipped["texture image type"] === 1, "the EXR counted as left out");
const looseText = parseUsda(textured);
check(looseText.textures === undefined && looseText.parts.every((p) => p.texture === undefined) && looseText.skipped["texture outside the file"] === 2, `the same layer as text alone: the PNG is outside the file, counted once per part that binds it (${looseText.skipped["texture outside the file"]})`);

let refused = "";
try {
  parseUsd(new TextEncoder().encode("PXR-USDC\0\0\0\0"));
} catch (err) {
  refused = String(err);
}
check(/binary USD/.test(refused), "a binary USD cut short refused, saying so");

// ---- coordinates, time samples, variants and package references ----------------------------------

// a UsdUVTexture's coordinates go through its UsdTransform2d (scale 2 and 4, then a translation of
// half in u), then its wrap: clamp in u (so the u past 1 holds at 1), repeat in v (so 4 stays)
const uvLayer = (wrapS: string, extra = "") => `#usda 1.0
(
    defaultPrim = "Plate"
    metersPerUnit = 1
    upAxis = "Y"
)
def Xform "Plate"
{
    def Mesh "Quad"
    {
        int[] faceVertexCounts = [4]
        int[] faceVertexIndices = [0, 1, 2, 3]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
        texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
            interpolation = "vertex"
        )
        rel material:binding = </Plate/Mat>
    }
    def Material "Mat"
    {
        token outputs:surface.connect = </Plate/Mat/Surf.outputs:surface>
        def Shader "Surf"
        {
            uniform token info:id = "UsdPreviewSurface"
            token outputs:surface
            color3f inputs:diffuseColor.connect = </Plate/Mat/Tex.outputs:rgb>
        }
        def Shader "Tex"
        {
            uniform token info:id = "UsdUVTexture"
            asset inputs:file = @tex.png@
            float2 inputs:st.connect = </Plate/Mat/Scale.outputs:result>
            token inputs:wrapS = "${wrapS}"
            token inputs:wrapT = "repeat"
            ${extra}
            float3 outputs:rgb
        }
        def Shader "Scale"
        {
            uniform token info:id = "UsdTransform2d"
            float2 inputs:in.connect = </Plate/Mat/Reader.outputs:result>
            float2 inputs:scale = (2, 4)
            float2 inputs:translation = (0.5, 0)
            float2 outputs:result
        }
        def Shader "Reader"
        {
            uniform token info:id = "UsdPrimvarReader_float2"
            float2 outputs:result
        }
    }
}
`;
const uvPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);
const uvOf = (layer: string) => {
  const f = parseUsd(usdzPackage([["plate.usda", new TextEncoder().encode(layer)], ["tex.png", uvPng]]));
  return { f, uv: uvsOfPart(f.parts[0])?.[0] ?? [], skipped: f.skipped };
};
const clampRun = uvOf(uvLayer("clamp"));
check(clampRun.uv.length === 8 && [0.5, 0, 1, 0, 1, 4, 0.5, 4].every((v, i) => near(clampRun.uv[i], v)), `UsdTransform2d then clamp: ${clampRun.uv.join()}`);
const repeatRun = uvOf(uvLayer("repeat"));
check(repeatRun.uv.length === 8 && [0.5, 0, 2.5, 0, 2.5, 4, 0.5, 4].every((v, i) => near(repeatRun.uv[i], v)), `UsdTransform2d then repeat leaves u past 1: ${repeatRun.uv.join()}`);
const mirrorRun = uvOf(uvLayer("mirror"));
check(mirrorRun.uv.length === 8 && [0.5, 0, 0.5, 0, 0.5, 4, 0.5, 4].every((v, i) => near(mirrorRun.uv[i], v)), `mirror folds u 2.5 back to 0.5 (a period of 2): ${mirrorRun.uv.join()}`);
const scaledRun = uvOf(uvLayer("clamp", `float4 inputs:scale = (0.5, 0.5, 0.5, 1)`));
check(scaledRun.skipped["texture colour scale or bias"] === 1, "a texel scale is counted as not applied, its coordinates still read");

// time samples: the value at the earliest sample, unless the attribute has a default
const sampled = parseUsda(`#usda 1.0
def Xform "Sampled"
{
    double3 xformOp:translate.timeSamples = { 2: (4, 5, 6), 1: (1, 2, 3), }
    uniform token[] xformOpOrder = ["xformOp:translate"]
    def Cube "Box" { double size = 2 }
}
def Xform "Defaulted"
{
    double3 xformOp:translate = (10, 0, 0)
    double3 xformOp:translate.timeSamples = { 1: (1, 2, 3) }
    uniform token[] xformOpOrder = ["xformOp:translate"]
    def Cube "Box" { double size = 2 }
}
`);
const xmin = (f: { starts: Uint32Array; xyz: Float64Array }) => Math.min(...facesOf(f).flat().filter((_, i) => i % 3 === 0));
const sBox = sampled.parts.filter((p) => p.group === "Sampled" || p.name === "Box");
check(sBox.length === 2 && near(xmin(sBox[0]), 0) && near(Math.max(...facesOf(sBox[0]).flat().filter((_, i) => i % 3 === 1)), 3), `time samples: the earliest sample (1, 2, 3) places the box, min x ${xmin(sBox[0])}`);
check(sBox.length === 2 && near(xmin(sBox[1]), 9), `a default beats the samples: min x ${xmin(sBox[1])}`);

// variants: the one each prim selects comes in; a set with no selection leaves its variants out
const variants = parseUsda(`#usda 1.0
def Xform "Vars" (
    variantSets = ["look"]
    variants = { string look = "b" }
)
{
    variantSet "look" = {
        "a" {
            def Cube "InA" { double size = 1 }
        }
        "b" (
            doc = "the second look"
        ) {
            def Cube "InB" { double size = 3 }
        }
    }
    def Cube "Own" { double size = 1 }
}
def Xform "Unset"
{
    variantSet "look" = {
        "a" {
            def Cube "Loose" { double size = 1 }
        }
    }
}
`);
const vnames = variants.parts.map((p) => p.name).sort().join();
check(vnames === "InB,Own", `the selected variant comes in, the other and an unselected set's stay out: ${vnames}`);

// package references: a prim of another file in the package, its transform and its default prim
const lib = `#usda 1.0
(
    defaultPrim = "Lib"
)
def Xform "Lib"
{
    def Cube "Brick" { double size = 2 }
}
`;
const world = `#usda 1.0
(
    defaultPrim = "World"
)
def Xform "World"
{
    def Xform "Moved" (
        references = @./lib.usda@</Lib>
    )
    {
        double3 xformOp:translate = (5, 0, 0)
        uniform token[] xformOpOrder = ["xformOp:translate"]
    }
    def Xform "ByDefault" (
        references = @lib.usda@
    )
    {
    }
    def Xform "Missing" (
        references = @gone.usda@</Nothing>
    )
    {
    }
}
`;
const refd = parseUsd(usdzPackage([["main.usda", new TextEncoder().encode(world)], ["lib.usda", new TextEncoder().encode(lib)]]));
const bricks = refd.parts.filter((p) => p.name === "Brick").map((p) => xmin(p)).sort((a, b) => a - b);
check(refd.parts.length === 2 && bricks.length === 2 && near(bricks[0], -1) && near(bricks[1], 4), `a reference into the package: the brick in the moved prim (min x 4) and the default prim's (min x -1): ${bricks.join()}`);
check(refd.skipped["reference to another file"] === 1, "a reference to a file the package does not hold is counted, not read");

// ---- what Blender writes ------------------------------------------------------------------------

const blender = process.env.BLENDER;
if (blender) {
  const dir = mkdtempSync(join(tmpdir(), "usd-read-"));
  try {
    const script = [
      "import bpy, sys",
      "bpy.ops.wm.read_factory_settings(use_empty=True)",
      "bpy.ops.mesh.primitive_cube_add(size=2, location=(3, 0, 1))",
      "cube = bpy.context.object",
      "red = bpy.data.materials.new('Red'); red.use_nodes = True",
      "red.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (1, 0, 0, 1)",
      "blue = bpy.data.materials.new('Blue'); blue.use_nodes = True",
      "blue.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0, 0, 1, 1)",
      "cube.data.materials.append(red); cube.data.materials.append(blue)",
      "cube.data.polygons[0].material_index = 1",
      "bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=(0, 0, 0))",
      "bpy.context.object.rotation_euler = (0, 0, 0.5)",
      `bpy.ops.wm.usd_export(filepath='${dir}/b.usda')`,
      `bpy.ops.wm.usd_export(filepath='${dir}/b.usdc')`,
      `bpy.ops.wm.usd_export(filepath='${dir}/b.usdz')`,
    ].join("\n");
    writeFileSync(join(dir, "make.py"), script);
    execFileSync(blender, ["-b", "--factory-startup", "--python", join(dir, "make.py")], { stdio: "ignore" });
    const a = parseUsd(readFileSync(join(dir, "b.usda")));
    const faces = a.parts.reduce((n, p) => n + faceCount(p), 0);
    console.log("     Blender's usda:", JSON.stringify({ parts: a.parts.map((p) => [p.name, faceCount(p), p.color ? [p.color.r, p.color.g, p.color.b].map((c) => Math.round(c * 100) / 100) : null]), units: a.metersPerUnit, up: a.upAxis, skipped: a.skipped }));
    // a cube's 6 faces and a UV sphere's 32 × 16 rings: 512 faces
    check(faces === 6 + 512, `Blender's cube and sphere: ${faces} faces`);
    const red = a.parts.find((p) => p.color && near(p.color.r, 1, 1e-3) && near(p.color.b, 0, 1e-3));
    const blueParts = a.parts.find((p) => p.color && near(p.color.b, 1, 1e-3) && near(p.color.r, 0, 1e-3));
    check(facesOfMaybe(red).length === 5 && facesOfMaybe(blueParts).length === 1, "the cube's two materials, five faces red and one blue");
    const xs = red ? facesOf(red).flat().filter((_, i) => i % 3 === 0) : [];
    check(xs.length > 0 && near(Math.min(...xs), 2, 1e-4) && near(Math.max(...xs), 4, 1e-4), "the cube where Blender put it, x from 2 to 4");
    // the same scene in binary, alone and packed into a .usdz
    for (const name of ["b.usdc", "b.usdz"]) {
      const b = parseUsd(readFileSync(join(dir, name)));
      // Blender doesn't keep the order of its root prims from one export to the next
      const named = new Map(a.parts.map((p) => [p.name, p]));
      const same =
        b.parts.length === a.parts.length &&
        b.metersPerUnit === a.metersPerUnit &&
        b.upAxis === a.upAxis &&
        b.parts.every((p) => {
          const q = named.get(p.name);
          return !!q && p.name === q.name && faceCount(p) === faceCount(q) && facesOf(p).every((f, j) => f.length === facesOf(q)[j].length && f.every((v, k) => near(v, facesOf(q)[j][k], 1e-4))) && JSON.stringify(p.color) === JSON.stringify(q.color);
        });
      check(same, `Blender's ${name} read the same as its .usda`);
    }
  } catch (err) {
    check(false, `Blender's files: ${String(err).slice(0, 200)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- binary USD of each kind, written by USD itself (the pxr inside Blender, or USD_PXR_PYTHON's own pxr) ----

// USD_PXR_PYTHON=/path/to/venv/bin/python runs the same writer with a pxr that writes crate 0.13.0 to 0.16.0 too
const pxrPython = process.env.USD_PXR_PYTHON;
if (blender || pxrPython) {
  const dir = mkdtempSync(join(tmpdir(), "usdc-read-"));
  try {
    const script = [
      "import sys",
      "from pxr import Usd, UsdGeom, Sdf, Gf",
      "out = sys.argv[-1]",
      "stage = Usd.Stage.CreateNew(out)",
      "UsdGeom.SetStageMetersPerUnit(stage, 0.001); UsdGeom.SetStageUpAxis(stage, 'Z')",
      "world = UsdGeom.Xform.Define(stage, '/World'); stage.SetDefaultPrim(world.GetPrim())",
      // a 40 × 40 grid, its indexes long enough to be compressed
      "n = 40",
      "grid = UsdGeom.Mesh.Define(stage, '/World/Grid')",
      "grid.CreatePointsAttr([Gf.Vec3f(x, y, 0) for y in range(n + 1) for x in range(n + 1)])",
      "grid.CreateFaceVertexCountsAttr([4] * (n * n))",
      "grid.CreateFaceVertexIndicesAttr([i for y in range(n) for x in range(n) for i in (y*(n+1)+x, y*(n+1)+x+1, y*(n+1)+x+n+2, y*(n+1)+x+n+1)])",
      "grid.CreateDisplayColorAttr([Gf.Vec3f(0.25, 0.5, 1)])",
      "grid.AddTranslateOp().Set(Gf.Vec3d(100.5, 0, 0)); grid.AddOrientOp().Set(Gf.Quatf(0.70710677, 0, 0, 0.70710677)); grid.AddScaleOp().Set(Gf.Vec3f(2, 2, 2))",
      // time samples, a diagonal matrix (inlined) and a full one
      "moving = UsdGeom.Xform.Define(stage, '/World/Moving'); op = moving.AddTranslateOp(); op.Set(Gf.Vec3d(1, 2, 3), 1.0); op.Set(Gf.Vec3d(4, 5, 6), 2.0)",
      "UsdGeom.Cube.Define(stage, '/World/Moving/Box').CreateSizeAttr(4.0)",
      "UsdGeom.Xform.Define(stage, '/World/Scaled').AddTransformOp().Set(Gf.Matrix4d(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1))",
      "UsdGeom.Cube.Define(stage, '/World/Scaled/Box')",
      "UsdGeom.Xform.Define(stage, '/World/Moved').AddTransformOp().Set(Gf.Matrix4d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10.25, 20, 30, 1))",
      "UsdGeom.Cube.Define(stage, '/World/Moved/Box')",
      // a reference inside the layer, one to another file, a payload, a class and an inactive prim
      "stage.CreateClassPrim('/Proto'); UsdGeom.Cube.Define(stage, '/Proto/Box').CreateSizeAttr(6.0)",
      "ref = stage.DefinePrim('/World/Ref', 'Xform'); ref.GetReferences().AddInternalReference('/Proto')",
      "stage.DefinePrim('/World/Far', 'Xform').GetReferences().AddReference('other.usd')",
      // (a payload needs crate 0.8.0, which USD writes instead of an older version asked for, so those go without)
      "import os",
      "if os.environ.get('USD_WRITE_NEW_USDC_FILES_AS_VERSION') not in ('0.4.0', '0.5.0', '0.6.0', '0.7.0'): stage.DefinePrim('/World/Later', 'Xform').GetPayloads().AddPayload('later.usd')",
      "off = UsdGeom.Cube.Define(stage, '/World/Off'); off.GetPrim().SetActive(False)",
      // values of every kind, on a prim of their own
      "v = stage.DefinePrim('/World/Values')",
      "T = Sdf.ValueTypeNames",
      "for name, t, val in [",
      "  ('lut', T.FloatArray, [0.5, 0.25] * 32), ('whole', T.FloatArray, [float(i) for i in range(64)]),",
      "  ('dbl', T.DoubleArray, [i * 0.1 for i in range(64)]), ('dblLut', T.DoubleArray, [0.1, 0.2] * 20),",
      "  ('halfs', T.HalfArray, [1.5] * 32), ('big', T.Int64Array, [0, 2**40, -5] * 8),",
      "  ('small', T.IntArray, [3, -1, 7]), ('many', T.IntArray, list(range(-50, 50, 3))),",
      "  ('q', T.Quatf, Gf.Quatf(0.5, 0.25, -0.5, 1)), ('qd', T.Quatd, Gf.Quatd(0.5, 0.25, -0.5, 1)),",
      "  ('d', T.Double, 0.1), ('dHalf', T.Double, 0.5), ('i', T.Int, -7), ('b', T.Bool, True),",
      "  ('t', T.Token, 'tok'), ('s', T.String, 'a string'), ('a', T.Asset, Sdf.AssetPath('tex/a.png')),",
      "  ('ts', T.TokenArray, ['x', 'y']), ('ss', T.StringArray, ['one', 'two']),",
      "  ('v2', T.Float2Array, [Gf.Vec2f(0.5, 1.25)] * 20), ('h3', T.Half3, Gf.Vec3h(0.5, 1.5, -2.5)),",
      "  ('m', T.Matrix4d, Gf.Matrix4d(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16))]:",
      "  v.CreateAttribute(name, t).Set(val)",
      "v.SetCustomDataByKey('note', 'passed over'); v.SetCustomDataByKey('n', 3)",
      "vs = v.GetVariantSets().AddVariantSet('look'); vs.AddVariant('a'); vs.SetVariantSelection('a')",
      "with vs.GetVariantEditContext(): stage.DefinePrim('/World/Values/InVariant', 'Cube')",
      "stage.GetRootLayer().Save()",
      "stage.GetRootLayer().Export(out[:-1] + 'a')",
    ].join("\n");
    writeFileSync(join(dir, "make.py"), script);
    const expected: Record<string, unknown> = {
      lut: Array.from({ length: 64 }, (_, i) => (i % 2 ? 0.25 : 0.5)),
      whole: Array.from({ length: 64 }, (_, i) => i),
      dbl: Array.from({ length: 64 }, (_, i) => i * 0.1),
      dblLut: Array.from({ length: 40 }, (_, i) => (i % 2 ? 0.2 : 0.1)),
      halfs: Array(32).fill(1.5),
      big: Array.from({ length: 24 }, (_, i) => [0, 2 ** 40, -5][i % 3]),
      small: [3, -1, 7],
      many: Array.from({ length: 34 }, (_, i) => -50 + 3 * i),
      q: [0.5, 0.25, -0.5, 1],
      qd: [0.5, 0.25, -0.5, 1],
      d: 0.1,
      dHalf: 0.5,
      i: -7,
      b: true,
      t: "tok",
      s: "a string",
      a: { asset: "tex/a.png" },
      ts: ["x", "y"],
      ss: ["one", "two"],
      v2: Array(20).fill([0.5, 1.25]),
      h3: [0.5, 1.5, -2.5],
      m: [
        [1, 2, 3, 4],
        [5, 6, 7, 8],
        [9, 10, 11, 12],
        [13, 14, 15, 16],
      ],
    };
    const same = (a: unknown, b: unknown): boolean =>
      typeof a === "number" && typeof b === "number"
        ? a === b || near(a, b, 1e-6)
        : Array.isArray(a) && Array.isArray(b)
          ? a.length === b.length && a.every((x, i) => same(x, b[i]))
          : JSON.stringify(a) === JSON.stringify(b);
    const versions = pxrPython ? ["0.13.0", "0.14.0", "0.15.0", "0.16.0", "0.4.0", "0.9.0", ""] : ["0.4.0", "0.5.0", "0.6.0", "0.7.0", "0.8.0", "", "0.10.0", "0.11.0", "0.12.0"];
    for (const version of versions) {
      rmSync(join(dir, "v.usdc"), { force: true });
      const env = version ? { ...process.env, USD_WRITE_NEW_USDC_FILES_AS_VERSION: version } : process.env;
      const args = pxrPython ? ["-I", join(dir, "make.py"), join(dir, "v.usdc")] : ["-b", "--factory-startup", "--python", join(dir, "make.py"), "--", join(dir, "v.usdc")];
      execFileSync(pxrPython ?? blender ?? "", args, { stdio: "ignore", env });
      const bytes = readFileSync(join(dir, "v.usdc"));
      const written = `${bytes[8]}.${bytes[9]}.${bytes[10]}`;
      check(!version || written === version, `crate ${version || "default"}: USD wrote it as ${written}`);
      const layer = readCrate(bytes);
      const values = layer.prims.find((p) => p.name === "World")?.children.find((p) => p.name === "Values");
      const wrong = Object.entries(expected).filter(([k, want]) => !same(values?.attrs.get(k), want));
      check(!!values && wrong.length === 0, `crate ${written}: every kind of value${wrong.length ? `; wrong: ${wrong.map(([k]) => `${k}=${JSON.stringify(values?.attrs.get(k))?.slice(0, 80)}`).join(", ")}` : ""}`);
      check(layer.prims.map((p) => `${p.spec} ${p.name}`).join() === "def World,class Proto", `crate ${written}: the root prims and their specifiers`);
      const fromBinary = parseUsd(bytes);
      const fromText = parseUsda(readFileSync(join(dir, "v.usda"), "utf8"));
      const sameScene =
        fromBinary.parts.length === fromText.parts.length &&
        fromBinary.metersPerUnit === fromText.metersPerUnit &&
        fromBinary.upAxis === fromText.upAxis &&
        JSON.stringify(fromBinary.skipped) === JSON.stringify(fromText.skipped) &&
        fromBinary.parts.every((p, i) => p.name === fromText.parts[i].name && same(facesOf(p), facesOf(fromText.parts[i])) && JSON.stringify(p.color) === JSON.stringify(fromText.parts[i].color));
      check(sameScene, `crate ${written}: the scene reads the same as USD's own text of it (${fromBinary.parts.map((p) => `${p.name} ${faceCount(p)}`).join(", ")}; left out ${JSON.stringify(fromBinary.skipped)})`);
      const grid = fromBinary.parts.find((p) => p.name === "Grid");
      const gx = grid ? facesOf(grid).flat().filter((_, i) => i % 3 === 0) : [];
      const gy = grid ? facesOf(grid).flat().filter((_, i) => i % 3 === 1) : [];
      check(facesOfMaybe(grid).length === 1600 && near(Math.min(...gx), 20.5, 1e-3) && near(Math.max(...gx), 100.5, 1e-3) && near(Math.min(...gy), 0, 1e-3) && near(Math.max(...gy), 80, 1e-3), `crate ${written}: the grid turned a quarter about z, doubled and moved`);
      check(fromBinary.metersPerUnit === 0.001 && fromBinary.upAxis === "Z", `crate ${written}: millimetres and z up`);
      // the box moved by a time sample with no default: its first sample (1, 2, 3) places it, size 4
      const moved = fromBinary.parts.filter((p) => p.name === "Box").map((p) => Math.min(...facesOf(p).flat().filter((_, i) => i % 3 === 0)));
      check(moved.some((x) => near(x, -1, 1e-4)), `crate ${written}: a time-sampled translate with no default reads its first sample (${moved.join()})`);
      check(fromBinary.parts.some((p) => p.name === "InVariant") && fromText.parts.some((p) => p.name === "InVariant"), `crate ${written}: the variant the stage selects comes in, binary and text`);
    }
  } catch (err) {
    check(false, `binary USD from pxr: ${String(err).slice(0, 300)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// a binary layer that references a binary layer of its own package, written and packed by pxr
if (pxrPython) {
  const dir = mkdtempSync(join(tmpdir(), "usdz-ref-"));
  try {
    const script = [
      "import sys, os",
      "from pxr import Usd, UsdGeom, UsdUtils",
      "out = sys.argv[-1]",
      "d = os.path.dirname(out)",
      "lib = Usd.Stage.CreateNew(os.path.join(d, 'lib.usdc'))",
      "UsdGeom.Xform.Define(lib, '/Lib'); UsdGeom.Cube.Define(lib, '/Lib/Brick').CreateSizeAttr(2.0)",
      "lib.SetDefaultPrim(lib.GetPrimAtPath('/Lib')); lib.GetRootLayer().Save()",
      "main = Usd.Stage.CreateNew(os.path.join(d, 'main.usdc'))",
      "w = UsdGeom.Xform.Define(main, '/World'); main.SetDefaultPrim(w.GetPrim())",
      "m = UsdGeom.Xform.Define(main, '/World/Moved'); m.AddTranslateOp().Set((5.0, 0.0, 0.0))",
      "m.GetPrim().GetReferences().AddReference('./lib.usdc', '/Lib')",
      "main.GetRootLayer().Save()",
      "UsdUtils.CreateNewUsdzPackage(os.path.join(d, 'main.usdc'), out)",
    ].join("\n");
    writeFileSync(join(dir, "make.py"), script);
    const pkgPath = join(dir, "ref.usdz");
    execFileSync(pxrPython, ["-I", join(dir, "make.py"), pkgPath], { stdio: "ignore" });
    const names = unzipNames(readFileSync(pkgPath));
    const f = parseUsd(new Uint8Array(readFileSync(pkgPath)));
    const brick = f.parts.find((p) => p.name === "Brick");
    const bx = brick ? Math.min(...facesOf(brick).flat().filter((_, i) => i % 3 === 0)) : NaN;
    check(!!brick && near(bx, 4, 1e-4), `a binary layer in a package references its binary neighbour: Brick from x 4 (${names.join(", ")}; ${bx})`);
  } catch (err) {
    check(false, `binary reference in a package: ${String(err).slice(0, 200)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- lights (UsdLux) ---------------------------------------------------------------------------
// A DistantLight is directional, a SphereLight a point light, and a light with a ShapingAPI cone a
// spot (a sphere, disk, rect or cylinder). Positions and directions go through the transforms of
// the prims they sit under, turned and not scaled; the brightness is the intensity times 2 to the
// exposure, taken as the factor when 10 or less. A DomeLight and a cone-less disk are counted.
const LIGHT_LAYER = `#usda 1.0
(
    defaultPrim = "World"
    upAxis = "Y"
    metersPerUnit = 1
)

def Xform "World"
{
    def Xform "Turned"
    {
        double3 xformOp:translate = (100, 0, 0)
        float xformOp:rotateX = 90
        uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:rotateX"]

        def DistantLight "Sun"
        {
            float inputs:intensity = 5
        }

        def SphereLight "Bulb"
        {
            double3 xformOp:translate = (0, 0, 10)
            uniform token[] xformOpOrder = ["xformOp:translate"]
            color3f inputs:color = (1, 0.5, 0)
        }
    }

    def Xform "Scaled"
    {
        double3 xformOp:scale = (3, 3, 3)
        uniform token[] xformOpOrder = ["xformOp:scale"]

        def DistantLight "Scaled_sun"
        {
        }

        def SphereLight "Pin"
        {
            double3 xformOp:translate = (1, 0, 0)
            uniform token[] xformOpOrder = ["xformOp:translate"]
        }
    }

    def SphereLight "Spot" (
        prepend apiSchemas = ["ShapingAPI"]
    )
    {
        float inputs:intensity = 4
        float inputs:exposure = 1
        float inputs:shaping:cone:angle = 30
        float inputs:shaping:cone:softness = 0.25
        color3f inputs:color = (1, 0.5, 0)
    }

    def SphereLight "Bright"
    {
        float inputs:intensity = 20
    }

    def SphereLight "Off"
    {
        float inputs:intensity = 0
    }

    def DiskLight "Cone"
    {
        float inputs:shaping:cone:angle = 45
    }

    def DomeLight "Sky"
    {
    }

    def DiskLight "Plain"
    {
    }

    def DistantLight "Hidden"
    {
        token visibility = "invisible"
    }
}
`;
const lightLayer = parseUsda(LIGHT_LAYER);
const lightNamed = (name: string) => lightLayer.lights?.find((l) => l.name === name);
const lightsOf = lightLayer.lights ?? [];
check(lightsOf.length === 8, `eight lights read, the dome, the cone-less disk and the hidden light left out: ${lightsOf.map((l) => l.name).join()}`);
check(lightLayer.skipped["ambient light"] === 1 && lightLayer.skipped["area light"] === 1, `the dome counted as ambient, the plain disk as an area light: ${JSON.stringify(lightLayer.skipped)}`);
const sun = lightNamed("Sun");
// Turned moves 100 along x after turning 90 about x: the distant light's -z turns to +y
check(sun?.kind === "directional" && !!sun.direction && near(sun.at[0], 100) && near(sun.direction[1], 1) && near(sun.direction[2], 0), `a distant light turned by its parent: at (${sun?.at.join()}), direction (${sun?.direction?.join()})`);
check(sun?.brightness === 5 && sun.on, "intensity 5 is the factor (10 or less)");
const bulb = lightNamed("Bulb");
// the sphere light 10 along the turned z: y goes to -10
check(bulb?.kind === "point" && near(bulb.at[0], 100) && near(bulb.at[1], -10) && near(bulb.at[2], 0), `a point light under the turned and moved prim: (${bulb?.at.join()})`);
check(!!bulb?.color && near(bulb.color.r, 1) && near(bulb.color.g, 0.5) && near(bulb.color.b, 0), "its colour as the file gives it");
const scaledSun = lightNamed("Scaled_sun");
check(!!scaledSun?.direction && near(scaledSun.direction[2], -1) && near(Math.hypot(...scaledSun.direction), 1), "a distant light under a scale 3 keeps its direction unit length");
check(near(lightNamed("Pin")?.at[0] ?? 0, 3), "a point 1 along x under a scale 3 lands at 3");
const spot = lightNamed("Spot");
// a 30 degree half angle is a 60 degree spread (pi/3); its softness 0.25 leaves a beam of three quarters of it
check(spot?.kind === "spot" && near(spot.spread ?? 0, Math.PI / 3, 1e-9) && near(spot.beam ?? 0, (Math.PI / 3) * 0.75, 1e-9), `a ShapingAPI cone: spread ${spot?.spread}, beam ${spot?.beam}`);
check(!!spot?.direction && near(spot.direction[2], -1) && spot.brightness === 8, `intensity 4 times 2 to the exposure 1 gives 8 (brightness ${spot?.brightness})`);
check(lightNamed("Bright")?.brightness === 1, "intensity 20 is not a factor: 1");
check(lightNamed("Off")?.on === false, "intensity 0 is a light switched off");
const cone = lightNamed("Cone");
check(cone?.kind === "spot" && near(cone.spread ?? 0, Math.PI / 2, 1e-9) && near(cone.beam ?? 0, Math.PI / 2, 1e-9), "a disk light with a cone is a spot at its centre, softness 0 keeping the full beam");
// the same layer as binary, written by USD itself when USD_PXR_PYTHON is set
if (pxrPython) {
  const dir = mkdtempSync(join(tmpdir(), "usd-lights-"));
  try {
    const script = join(dir, "export.py");
    writeFileSync(script, "import sys\nfrom pxr import Usd\nUsd.Stage.Open(sys.argv[1]).Export(sys.argv[2])\n");
    writeFileSync(join(dir, "lights.usda"), LIGHT_LAYER);
    execFileSync(pxrPython, ["-I", script, join(dir, "lights.usda"), join(dir, "lights.usdc")], { stdio: "ignore" });
    const crate = parseUsd(new Uint8Array(readFileSync(join(dir, "lights.usdc"))));
    const same = JSON.stringify(crate.lights) === JSON.stringify(lightsOf);
    check(same && crate.skipped["ambient light"] === 1, "the same lights from binary USD that pxr writes");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- a folder of real files: USD_SAMPLES=/path npx tsx packages/usd/src/read.check.ts --------------------
// Walks the folder for .usd, .usda, .usdc and .usdz files and prints a row for each: what it reads
// and what it leaves out. A file that is refused counts as a failure.
const samples = process.env.USD_SAMPLES;
if (samples) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : /\.usd[acz]?$/i.test(name) ? [path] : [];
    });
  for (const path of walk(samples).sort()) {
    const name = path.slice(samples.length + 1);
    try {
      const bytes = readFileSync(path);
      if (/\.usdz$/i.test(name) && (bytes[0] !== 0x50 || bytes[1] !== 0x4b)) {
        console.log(`row ${name}: skipped, not a package (it does not start PK: ${bytes.subarray(0, 8).toString("latin1").replace(/[^ -~]/g, ".")})`);
        continue;
      }
      const file = parseUsd(new Uint8Array(bytes));
      const faces = file.parts.reduce((n, p) => n + faceCount(p), 0);
      const textured = file.parts.filter((p) => p.texture !== undefined).length;
      const opaque = file.parts.filter((p) => p.opacity !== undefined).length;
      const head = bytes.subarray(0, 8).toString("latin1").replace(/\0/g, "");
      console.log(`row ${name}: ${head.startsWith("PK") ? "usdz" : head.startsWith("PXR-USDC") ? `crate ${bytes[8]}.${bytes[9]}.${bytes[10]}` : "text"}; ${file.parts.length} parts, ${faces} faces, ${textured} textured, ${opaque} with opacity, ${file.textures?.length ?? 0} images, ${file.lights?.length ?? 0} lights; left out ${JSON.stringify(file.skipped)}`);
      check(file.parts.length > 0 || Object.keys(file.skipped).length > 0, `${name} reads`);
    } catch (err) {
      check(false, `${name}: ${String(err).slice(0, 200)}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
