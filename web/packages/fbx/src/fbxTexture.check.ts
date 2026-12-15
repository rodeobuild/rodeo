// Checks FBX texture placement (fbxTexture.ts) under Node. Run from web/:
//   npx tsx packages/fbx/src/fbxTexture.check.ts
// The map from a UV to the sampled texture coordinate is checked against the forward map (texture to UV) that
// ufbx builds (ufbx.c, ufbxi_get_texture_transform): a point moved by scaling about its pivot, turning about the
// rotation pivot and then moving by the translation, and the inverse of that. Inline ASCII FBX files check the
// reader: a textured quad with a translation and a scale, its UV set chosen by the texture's UVSet, and a clamped
// wrap that is counted. Nothing here reads a public file.

import { parseFbx } from "./read.ts";
import { isIdentityPlacement, uvToTextureMap, type TexturePlacement, type V3 } from "./fbxTexture.ts";
import { uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;
const pairNear = (got: [number, number] | undefined, want: [number, number], tol = 1e-9): boolean =>
  !!got && near(got[0], want[0], tol) && near(got[1], want[1], tol);

const ZERO: V3 = [0, 0, 0];
const ONE: V3 = [1, 1, 1];
const placement = (p: Partial<TexturePlacement>): TexturePlacement => ({
  translation: ZERO,
  rotation: ZERO,
  scaling: ONE,
  rotationPivot: ZERO,
  scalingPivot: ZERO,
  ...p,
});

/**
 * The texture-to-UV map written out as ufbx's rule states it: sp + S(p - sp), turned about rp, then moved by t. Its
 * inverse is what the reader samples at, so map(forward(p)) must give p back.
 */
function forward(p: TexturePlacement, x: number, y: number): [number, number] {
  const rad = (p.rotation[2] * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  // scale about the scaling pivot
  const sx = p.scalingPivot[0] + p.scaling[0] * (x - p.scalingPivot[0]);
  const sy = p.scalingPivot[1] + p.scaling[1] * (y - p.scalingPivot[1]);
  // turn about the rotation pivot (z only, the texture's plane)
  const rx = p.rotationPivot[0] + c * (sx - p.rotationPivot[0]) - s * (sy - p.rotationPivot[1]);
  const ry = p.rotationPivot[1] + s * (sx - p.rotationPivot[0]) + c * (sy - p.rotationPivot[1]);
  return [rx + p.translation[0], ry + p.translation[1]];
}

// ---- the map, on its own ------------------------------------------------------------------------

check(uvToTextureMap(placement({})) === undefined && isIdentityPlacement(placement({})), "identity placement: no map");

const moved = uvToTextureMap(placement({ translation: [0.25, 0.1, 0] }));
check(!!moved && pairNear(moved(1, 0), [0.75, -0.1]) && pairNear(moved(0.25, 0.1), [0, 0]), "translation: the picture sampled at the UV minus the translation");

const scaled = uvToTextureMap(placement({ scaling: [2, 1, 1] }));
check(!!scaled && pairNear(scaled(1, 0.5), [0.5, 0.5]) && pairNear(scaled(0, 0), [0, 0]), "scaling 2 in u: sampled at half the UV distance from the origin (ufbx's sense)");

// a turn of 90 degrees about z: a point (0, -1) of the texture lies at (1, 0) in UV
const turned = uvToTextureMap(placement({ rotation: [0, 0, 90] }));
check(!!turned && pairNear(turned(1, 0), [0, -1]), "rotation 90 about z: UV (1, 0) samples the texture at (0, -1)");

// pivots: scaling by 2 about (0.5, 0.5) keeps that point fixed
const pivoted = uvToTextureMap(placement({ scaling: [2, 2, 1], scalingPivot: [0.5, 0.5, 0] }));
check(!!pivoted && pairNear(pivoted(0.5, 0.5), [0.5, 0.5]) && pairNear(pivoted(1.5, 0.5), [1.0, 0.5]), "scaling about a pivot keeps the pivot fixed");

// the inverse of the forward map, for combined placements with and without pivots
const combos: TexturePlacement[] = [
  placement({ translation: [0.3, -0.2, 0], rotation: [0, 0, 45], scaling: [2, 0.5, 1] }),
  placement({ translation: [1, 2, 0], rotation: [0, 0, -30], scaling: [0.25, 3, 1], scalingPivot: [0.5, 0.25, 0], rotationPivot: [0.1, 0.9, 0] }),
  placement({ rotation: [0, 0, 180], scaling: [-1, 1, 1] }),
];
let roundOk = true;
for (const p of combos) {
  const map = uvToTextureMap(p);
  for (const [x, y] of [[0, 0], [0.2, 0.7], [-0.5, 1.3], [1, 1]] as const) {
    const back = map?.(...forward(p, x, y));
    if (!pairNear(back, [x, y], 1e-9)) roundOk = false;
  }
}
check(roundOk, "the map undoes the forward map for combined translations, turns, scales and pivots");

check(uvToTextureMap(placement({ scaling: [0, 1, 1] })) === undefined, "a zero scale cannot be inverted: no map");

// ---- the reader, on an inline ASCII FBX ---------------------------------------------------------

// a 1 x 1 PNG, so the texture has a picture the reader can use
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** One square (corners (0,0), (1,0), (1,1), (0,1)) with a textured material; the texture's Properties70 is `texProps`. */
function texturedSquare(texProps: string): string {
  return `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UpAxis", "int", "Integer", "",1
		P: "UpAxisSign", "int", "Integer", "",1
		P: "FrontAxis", "int", "Integer", "",2
		P: "FrontAxisSign", "int", "Integer", "",1
		P: "CoordAxis", "int", "Integer", "",0
		P: "CoordAxisSign", "int", "Integer", "",1
		P: "UnitScaleFactor", "double", "Number", "",1
	}
}
Objects:  {
	Geometry: 10, "Geometry::Square", "Mesh" {
		Vertices: *12 {
			a: 0,0,0,1,0,0,1,1,0,0,1,0
		}
		PolygonVertexIndex: *4 {
			a: 0,1,2,-4
		}
		LayerElementUV: 0 {
			Version: 101
			Name: "A"
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "Direct"
			UV: *8 {
				a: 0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5
			}
		}
		LayerElementUV: 1 {
			Version: 101
			Name: "B"
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "Direct"
			UV: *8 {
				a: 0,0,1,0,1,1,0,1
			}
		}
		LayerElementMaterial: 0 {
			Version: 101
			Name: ""
			MappingInformationType: "AllSame"
			ReferenceInformationType: "IndexToDirect"
			Materials: *1 {
				a: 0
			}
		}
	}
	Model: 20, "Model::Square", "Mesh" {
	}
	Material: 30, "Material::Picture", "" {
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",1,1,1
		}
	}
	Texture: 40, "Texture::Picture", "" {
		Type: "TextureVideoClip"
		Properties70:  {
${texProps}
		}
		Media: "Video::Picture"
	}
	Video: 41, "Video::Picture", "Clip" {
		Type: "Clip"
		Content: "${PNG_B64}"
	}
}
Connections:  {
	C: "OO",10,20
	C: "OO",20,0
	C: "OO",30,20
	C: "OP",40,30, "DiffuseColor"
	C: "OO",41,40
}
`;
}

const placedText = texturedSquare(
  `			P: "UVSet", "KString", "", "", "B"
			P: "Translation", "Vector", "", "A",0.25,0.1,0
			P: "Scaling", "Vector", "", "A",2,1,1`,
);
const placed = parseFbx(new TextEncoder().encode(placedText));
const square = placed.parts.find((p) => p.texture !== undefined);
// the corners' raw UVs of set B are (0,0), (1,0), (1,1), (0,1); each is sampled at ((u - 0.25) / 2, v - 0.1)
const wantUv = [-0.125, -0.1, 0.375, -0.1, 0.375, 0.9, -0.125, 0.9];
check(!!square && uvsOfPart(square)?.length === 1 && uvsOfPart(square)![0].length === 8 && uvsOfPart(square)![0].every((v, i) => near(v, wantUv[i], 1e-6)), "reader: the quad's UVs are set B, moved by the texture's translation and scaling");
check(!!placed.textures && placed.textures.length === 1, "reader: the textured square has its picture");

const clamped = parseFbx(new TextEncoder().encode(texturedSquare(`			P: "UVSet", "KString", "", "", "B"
			P: "WrapModeU", "enum", "", "",1`)));
check((clamped.skipped["texture clamped in the file, drawn repeated"] ?? 0) === 1, "reader: a clamped texture is counted once and drawn repeated");
const clampedPart = clamped.parts.find((p) => p.texture !== undefined);
check(!!clampedPart && (uvsOfPart(clampedPart)?.[0] ?? []).every((v, i) => near(v, [0, 0, 1, 0, 1, 1, 0, 1][i], 1e-9)), "reader: a clamped texture with no placement keeps its UVs (set B)");

const plain = parseFbx(new TextEncoder().encode(texturedSquare(`			P: "UVSet", "KString", "", "", "B"
			P: "WrapModeU", "enum", "", "",0`)));
const plainPart = plain.parts.find((p) => p.texture !== undefined);
check(!!plainPart && (uvsOfPart(plainPart)?.[0] ?? []).every((v, i) => near(v, [0, 0, 1, 0, 1, 1, 0, 1][i], 1e-9)), "reader: no placement and a repeating texture: the UVs are set B's, unmoved");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all fbx texture checks passed");
