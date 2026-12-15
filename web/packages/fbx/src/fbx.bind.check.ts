// Checks that a skinned mesh is drawn at its bind pose (fbx.ts, the BindPose record and the Skin deformer), under
// Node. Run from web/:
//   npx tsx packages/fbx/src/fbx.bind.check.ts
// Two inline ASCII files hold the same triangle. In the first, its model is posed by its Lcl translation (0, 0, 5)
// and bound by a Skin deformer whose BindPose puts it at (4, 0, 0); in the second, the model is plain at (4, 0, 0).
// The skinned one must come back where the plain one does: the stored vertices are the bind shape, so the bind
// pose is where they are drawn. A third file, not skinned, must come back at its Lcl transform.

import { parseFbx } from "./read.ts";
import { facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A triangle in model 20 at Lcl translation `lcl`; `skin` adds a Skin deformer and a BindPose that places model 20 at `bind`. */
function scene(lcl: string, skin: boolean, bind = "4,0,0"): string {
  const [bx, by, bz] = bind.split(",").map(Number);
  const deformer = skin ? `	Deformer: 50, "Deformer::Skin", "Skin" {
		Version: 101
	}
	Pose: 60, "Pose::BindPose", "BindPose" {
		Type: "BindPose"
		Version: 100
		NbPoseNodes: 1
		PoseNode:  {
			Node: 20
			Matrix: *16 {
				a: 1,0,0,0,0,1,0,0,0,0,1,0,${bx},${by},${bz},1
			}
		}
	}
` : "";
  const link = skin ? `	C: "OO",50,10
` : "";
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
	Geometry: 10, "Geometry::Tri", "Mesh" {
		Vertices: *9 {
			a: 0,0,0,1,0,0,0,1,0
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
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
	Model: 20, "Model::Tri", "Mesh" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",${lcl}
		}
	}
${deformer}}
Connections:  {
	C: "OO",10,20
	C: "OO",20,0
${link}}
`;
}

/** The first face's corners, as numbers, from a read of the file. */
function corners(text: string): number[] | undefined {
  const m = parseFbx(new TextEncoder().encode(text));
  return facesOfMaybe(m.parts[0])[0];
}

const plain = corners(scene("4,0,0", false));
const skinned = corners(scene("0,0,5", true));
const posed = corners(scene("0,0,5", false));

check(!!plain && plain.length === 9, "a plain triangle at (4, 0, 0) reads three corners");
check(!!plain && !!skinned && skinned.length === 9 && skinned.every((v, i) => Math.abs(v - plain[i]) < 1e-9), "a skinned triangle is drawn at its bind pose (4, 0, 0), not at its Lcl (0, 0, 5)");
check(!!posed && !!plain && posed.length === 9 && posed.some((v, i) => Math.abs(v - plain[i]) > 1e-6), "the same triangle without a skin stays at its Lcl transform");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all fbx bind pose checks passed");
