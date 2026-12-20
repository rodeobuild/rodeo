// Checks the FBX reader and writer under Node. Run from web/:
//   npx tsx src/import/fbx.check.ts
//   BLENDER=/Applications/Blender.app/Contents/MacOS/Blender npx tsx src/import/fbx.check.ts
// A drawing (two layers; a box in two colours, a second box, and a slab on the upper layer) is
// exported and read back: names, colours, polygons, corner positions and volumes must match.
// Files written by hand here (7.4 and 7.5 binaries with zlib arrays, per-corner materials, UVs, an
// embedded picture, opacity and a hidden model; a 6.1 text file) are read and checked the same way.
// With FBX_SAMPLES set to the public folder, every file in it is read and printed as a row, with a
// text-versus-binary pair check; with BLENDER set too, Blender's polygon counts are compared.
// A hand-written ASCII file is read for its units, axes, transforms, materials and skipped kinds,
// and again with its front axis declared the other way round, which turns the faces round. With
// BLENDER set, Blender imports the drawing file and reports its objects, and Blender builds a scene
// (a cube under a moved, rotated empty; a UV sphere in two materials; a cylinder) and exports it at
// its defaults and with z up; parseFbx must read both to Blender's own faces, bounds and volumes.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportFbx } from "@rodeo.build/fbx/write";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { fbxRecords, HIDDEN_TAG, parseFbx, uvReader } from "@rodeo.build/fbx/read";
import { tessellateNurbsCurve, tessellateNurbsSurface } from "@rodeo.build/fbx/fbxNurbs";
import { readdirSync, statSync } from "node:fs";
import { checkSymbolTrip, SYMBOL_MODEL } from "./symbols.fixture.ts";
import { treeLines, unfoldTree, type MeshPart, faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";
import { type MeshFile } from "@rodeo.build/vwx/meshFile";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];
const near = (a: number, b: number, tol = 1e-4): boolean => Math.abs(a - b) <= tol;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The triangles of the named faces of a box (mm, z up), two per face, each turned to face out of the
 * box, as the 9 floats per triangle that a Model3D piece takes.
 */
function boxTriangles(lo: V3, hi: V3, faces: string[]): Float32Array {
  const [x0, y0, z0] = lo;
  const [x1, y1, z1] = hi;
  const rings: Record<string, V3[]> = {
    "-x": [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]],
    "+x": [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
    "-y": [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    "+y": [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]],
    "-z": [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
    "+z": [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
  };
  const out: number[] = [];
  for (const name of faces) {
    let ring = rings[name];
    const outward: V3 = [0, 0, 0];
    outward["xyz".indexOf(name[1])] = name[0] === "+" ? 1 : -1;
    if (dot(cross(sub(ring[1], ring[0]), sub(ring[2], ring[0])), outward) < 0) ring = ring.slice().reverse();
    for (const k of [0, 1, 2, 0, 2, 3]) out.push(...ring[k]);
  }
  return Float32Array.from(out);
}

/** Whether a flat list of corner numbers matches the wanted ones, to 1e-6. */
function fits3(got: number[] | undefined, want: number[]): boolean {
  return !!got && got.length === want.length && got.every((v, i) => near(v, want[i], 1e-6));
}

const ALL = ["-x", "+x", "-y", "+y", "-z", "+z"];
const RED = "#d62828";
const BLUE = "#1d4ed8";
const GREEN = "#00aa44";
const GREY = "#cccccc";
// the pure colours the hand-built files give
const PURE_RED = "#ff0000";
const PURE_BLUE = "#0000ff";
const PURE_GREEN = "#00ff00";

const drawing: Model3D = {
  layers: [
    {
      id: "walls",
      name: "Walls",
      elevation: 0,
      objects: [
        {
          id: "cube",
          name: "Cube",
          className: "Wall",
          pieces: [
            { color: RED, opacity: 1, triangles: boxTriangles([0, 0, 0], [1000, 1000, 1000], ["+z", "-z", "+x"]) },
            { color: BLUE, opacity: 1, triangles: boxTriangles([0, 0, 0], [1000, 1000, 1000], ["-x", "+y", "-y"]) },
          ],
        },
        {
          id: "pillar",
          name: "Pillar",
          className: "None",
          pieces: [{ color: GREEN, opacity: 0.5, triangles: boxTriangles([2000, 0, 0], [2500, 500, 3000], ALL) }],
        },
      ],
    },
    {
      id: "roof",
      name: "Roof",
      elevation: 3000,
      objects: [{ id: "slab", name: "Slab", className: "None", pieces: [{ color: GREY, opacity: 1, triangles: boxTriangles([0, 0, 3000], [3000, 3000, 3100], ALL) }] }],
    },
  ],
};

/** A parsed corner in millimetres, z up: the file's own units and axes through `frame`. */
function zupMm(p: number[], frame: { mm: number; yUp: boolean }): V3 {
  const [x, y, z] = [p[0] * frame.mm, p[1] * frame.mm, p[2] * frame.mm];
  return frame.yUp ? [x, -z, y] : [x, y, z];
}

/** Faces (flat corner lists) in mm, z up. */
function zupFaces(faces: number[][], frame: { mm: number; yUp: boolean }): V3[][] {
  return faces.map((f) => {
    const out: V3[] = [];
    for (let i = 0; i < f.length; i += 3) out.push(zupMm(f.slice(i, i + 3), frame));
    return out;
  });
}

/** The signed volume of closed faces (fan-triangulated), in the units of the corners cubed. */
function volumeOf(faces: V3[][]): number {
  let v = 0;
  for (const f of faces) {
    for (let k = 1; k + 1 < f.length; k++) v += dot(f[0], cross(f[k], f[k + 1])) / 6;
  }
  return v;
}

function boundsOf(faces: V3[][]): [V3, V3] {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const f of faces) {
    for (const p of f) {
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], p[i]);
        hi[i] = Math.max(hi[i], p[i]);
      }
    }
  }
  return [lo, hi];
}

/** The mesh's parts of one name, as faces (flat corner lists). */
function facesNamed(mesh: MeshFile, name: string): number[][] {
  return mesh.parts.filter((p) => p.name === name).flatMap((p) => facesOf(p));
}

// ---- round trip ---------------------------------------------------------------------------

const bytes = exportFbx(drawing, new Date("2026-11-01T10:00:00Z"));
const back = parseFbx(bytes);
const frame = back.frame!;
check(bytes.length > 27 + 16 + 120 && new TextDecoder().decode(bytes.subarray(0, 20)) === "Kaydara FBX Binary  ", "binary FBX header");
check(frame.mm === 10 && frame.yUp === true, "frame: centimetres (10 mm a unit), y up");
check(back.parts.map((p) => p.name).join(",") === "Cube,Cube,Pillar,Slab", `parts named after their objects (${back.parts.map((p) => p.name).join(", ")})`);
check(Object.keys(back.skipped).length === 0, "nothing skipped");

// the objects in groups: models of their own under a null named after each group
const grouped = exportFbx(
  {
    layers: [
      {
        id: "L1",
        name: "Ground",
        elevation: 0,
        objects: [
          { id: "A", name: "Sink", className: "None", groups: [{ id: "G", name: "Kitchen" }], pieces: drawing.layers[0].objects[1].pieces },
          { id: "B", name: "Hob", className: "None", groups: [{ id: "G", name: "Kitchen" }, { id: "C", name: "Cooking" }], pieces: drawing.layers[1].objects[0].pieces },
        ],
      },
    ],
  },
  new Date("2026-11-01T10:00:00Z"),
);
const gb = parseFbx(grouped);
const text = new TextDecoder("latin1").decode(grouped);
check(gb.parts.map((p) => p.name).join(",") === "Sink,Hob" && text.includes("Kitchen\x00\x01Model") && text.includes("Cooking\x00\x01Model"), `groups: Sink and Hob read back by name, Kitchen and Cooking models hold them (${gb.parts.map((p) => p.name)})`);
const hob = zupFaces(facesOfMaybe(gb.parts[1]) ?? [], gb.frame!);
const hobWant = drawing.layers[1].objects[0].pieces[0].triangles;
check(
  hob.length === hobWant.length / 9 && hob.every((f, t) => f.every((c, k) => c.every((v, a) => near(v, hobWant[9 * t + 3 * k + a], 1e-3)))),
  "groups: Hob's triangles in place through the groups' nulls",
);

const cubeParts = back.parts.filter((p) => p.name === "Cube");
const colourOk = (c: { r: number; g: number; b: number } | undefined, hex: string): boolean => {
  const n = parseInt(hex.slice(1), 16);
  return !!c && near(c.r, ((n >> 16) & 255) / 255, 1e-6) && near(c.g, ((n >> 8) & 255) / 255, 1e-6) && near(c.b, (n & 255) / 255, 1e-6);
};
check(cubeParts.length === 2 && colourOk(cubeParts[0].color, RED) && colourOk(cubeParts[1].color, BLUE), "Cube's two parts coloured red and blue");
check(back.parts.find((p) => p.name === "Pillar")?.color !== undefined && colourOk(back.parts.find((p) => p.name === "Pillar")!.color, GREEN), "Pillar coloured green");
check(colourOk(back.parts.find((p) => p.name === "Slab")?.color, GREY), "Slab coloured grey");

// every triangle comes back in its order, corner for corner, in millimetres z up
let positions = true;
const expected = [drawing.layers[0].objects[0].pieces[0], drawing.layers[0].objects[0].pieces[1], drawing.layers[0].objects[1].pieces[0], drawing.layers[1].objects[0].pieces[0]];
back.parts.forEach((part, k) => {
  const want = expected[k].triangles;
  const got = zupFaces(facesOf(part), frame);
  if (got.length !== want.length / 9) positions = false;
  got.forEach((f, t) => {
    for (let c = 0; c < 3; c++) for (let a = 0; a < 3; a++) if (!near(f[c][a], want[9 * t + 3 * c + a], 1e-3)) positions = false;
  });
});
check(positions, "every triangle's corners match the drawing (z up, mm)");
check(faceCount(back.parts[0]) === 6 && faceCount(back.parts[1]) === 6 && faceCount(back.parts[2]) === 12 && faceCount(back.parts[3]) === 12, "face counts: 6, 6, 12, 12");

const volumes = [
  ["Cube", 1e9],
  ["Pillar", 500 * 500 * 3000],
  ["Slab", 3000 * 3000 * 100],
] as const;
for (const [name, want] of volumes) {
  const v = volumeOf(zupFaces(facesNamed(back, name), frame));
  check(near(v, want, want * 1e-9), `${name} volume ${want} mm³, outward faces (${v})`);
}

// ---- symbols ------------------------------------------------------------------------------

const symbolFbx = exportFbx(SYMBOL_MODEL, new Date("2026-11-03T10:00:00Z"));
const symbolText = new TextDecoder("latin1").decode(symbolFbx);
check((symbolText.match(/\x00\x01Geometry/g) ?? []).length === 3, `symbols: one Geometry each for the Seat, the Leg and the Table, shared by every placing (${(symbolText.match(/\x00\x01Geometry/g) ?? []).length})`);
checkSymbolTrip("FBX", parseFbx(symbolFbx), check);

// ---- ASCII --------------------------------------------------------------------------------

/** The corners of a flat corner list in reverse order (a face turned round). */
function reverseCorners(flat: number[]): number[] {
  const out: number[] = [];
  for (let i = flat.length - 3; i >= 0; i -= 3) out.push(flat[i], flat[i + 1], flat[i + 2]);
  return out;
}

/** A quad and a triangle in ASCII FBX, in metres: a Z-up file with the model turned 90° about z and moved 2 m along x. */
function asciiFbx(frontSign: number): string {
  return `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UpAxis", "int", "Integer", "",2
		P: "UpAxisSign", "int", "Integer", "",1
		P: "FrontAxis", "int", "Integer", "",1
		P: "FrontAxisSign", "int", "Integer", "",${frontSign}
		P: "CoordAxis", "int", "Integer", "",0
		P: "CoordAxisSign", "int", "Integer", "",1
		P: "UnitScaleFactor", "double", "Number", "",100
	}
}
Objects:  {
	Geometry: 10, "Geometry::Quad", "Mesh" {
		Vertices: *15 {
			a: 0,0,0,1,0,0,1,1,0,0,1,0,0,0,1
		}
		PolygonVertexIndex: *7 {
			a: 0,1,2,-4,0,1,-5
		}
		LayerElementMaterial: 0 {
			Version: 101
			Name: ""
			MappingInformationType: "ByPolygon"
			ReferenceInformationType: "IndexToDirect"
			Materials: *2 {
				a: 0,1
			}
		}
	}
	Geometry: 11, "Geometry::Curve", "NurbsCurve" {
	}
	Geometry: 12, "Geometry::Line", "Line" {
	}
	Model: 20, "Model::Quad", "Mesh" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",2,0,0
			P: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,90
		}
	}
	Material: 30, "Material::Red", "" {
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",1,0,0
		}
	}
	Material: 31, "Material::Blue", "" {
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",0,0,1
		}
	}
}
Connections:  {
	C: "OO",10,20
	C: "OO",20,0
	C: "OO",30,20
	C: "OO",31,20
}
`;
}

const ascii = parseFbx(new TextEncoder().encode(asciiFbx(-1)));
check(ascii.frame?.mm === 1000 && ascii.frame?.yUp === false, "ASCII: 1000 mm a unit, z up");
check(ascii.skipped["curve or surface"] === 1 && ascii.skipped["line"] === 1 && Object.keys(ascii.skipped).length === 2, "ASCII: NURBS curve and line counted as skipped");
const quadRed = ascii.parts.find((p) => p.name === "Quad" && p.color?.r === 1);
const quadBlue = ascii.parts.find((p) => p.name === "Quad" && p.color?.b === 1);
// in the file's units (metres here: parts are not scaled), the quad turned about z and moved 2 along x
const wantRed = [2, 0, 0, 2, 1, 0, 1, 1, 0, 1, 0, 0];
const wantBlue = [2, 0, 0, 2, 1, 0, 2, 0, 1];
const fits = (got: number[] | undefined, want: number[]): boolean => !!got && got.length === want.length && got.every((v, i) => near(v, want[i], 1e-6));
check(ascii.parts.length === 2 && fits(facesOfMaybe(quadRed)[0], wantRed), "ASCII: quad placed by translation and rotation, red");
check(fits(facesOfMaybe(quadBlue)[0], wantBlue), "ASCII: triangle placed, blue (material index 1)");

// declared left-handed: the same place, the faces turned round
const mirrored = parseFbx(new TextEncoder().encode(asciiFbx(1)));
const turned = mirrored.parts.find((p) => p.name === "Quad" && p.color?.r === 1);
check(!!turned && fits(facesOf(turned)[0], reverseCorners(wantRed)), "ASCII: left-handed frame keeps the places and turns the faces round");

// lights: a spot under a model turned 90 degrees about x (its -Y aim becomes -z), a directional light under no turn
// (aim -Y), a light switched off by CastLight, and an area light (counted). Intensity is a percentage; the cone is in
// degrees (InnerAngle inside, OuterAngle outside), and the model's translation places the light
const lightText = `; FBX 7.4.0 project file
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
	}
}
Objects:  {
	Model: 10, "Model::Spot", "Light" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",5,6,7
			P: "Lcl Rotation", "Lcl Rotation", "", "A",90,0,0
		}
	}
	NodeAttribute: 11, "NodeAttribute::Spot", "Light" {
		Properties70:  {
			P: "LightType", "enum", "", "",2
			P: "Color", "Color", "", "A",1,0.5,0
			P: "Intensity", "Number", "", "A",250
			P: "InnerAngle", "double", "Number", "",20
			P: "OuterAngle", "double", "Number", "",40
		}
	}
	Model: 12, "Model::Sun", "Light" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",-1,0,0
		}
	}
	NodeAttribute: 13, "NodeAttribute::Sun", "Light" {
		Properties70:  {
			P: "LightType", "enum", "", "",1
			P: "CastLight", "bool", "", "",0
		}
	}
	Model: 14, "Model::Area", "Light" {
	}
	NodeAttribute: 15, "NodeAttribute::Area", "Light" {
		Properties70:  {
			P: "LightType", "enum", "", "",3
		}
	}
}
Connections:  {
	C: "OO",10,0
	C: "OO",11,10
	C: "OO",12,0
	C: "OO",13,12
	C: "OO",14,0
	C: "OO",15,14
}
`;
const lightFile = parseFbx(new TextEncoder().encode(lightText));
const ls = lightFile.lights ?? [];
const spotL = ls.find((l) => l.kind === "spot");
check(ls.length === 2 && lightFile.skipped["area light"] === 1, `lights: a spot and a directional read, the area light counted (${ls.length} read)`);
check(!!spotL && fits(spotL.at, [5, 6, 7]) && !!spotL.direction && fits(spotL.direction, [0, 0, -1]), `lights: a spot at its model's place, aimed along -Y turned by the model's 90 degrees about x (${spotL?.direction})`);
check(!!spotL && near(spotL.brightness, 2.5, 1e-9) && spotL.color?.r === 1 && near(spotL.color?.g ?? 0, 0.5, 1e-9) && spotL.name === "Spot", "lights: Intensity 250 is 2.5 (a percentage), colour and name read");
check(!!spotL && near(spotL.spread ?? 0, (40 * Math.PI) / 180, 1e-9) && near(spotL.beam ?? 0, (20 * Math.PI) / 180, 1e-9), "lights: OuterAngle 40 and InnerAngle 20 degrees become spread and beam in radians");
const sunL = ls.find((l) => l.kind === "directional");
check(!!sunL && fits(sunL.direction, [0, -1, 0]) && sunL.on === false && fits(sunL.at, [-1, 0, 0]), "lights: a directional light aims along its model's -Y, and CastLight 0 switches it off");

// the RotationOrder counts only with RotationActive set, as Blender reads it: without the flag the turn is XYZ
const turnedBy = (extra: string): number[] => {
  const text = asciiFbx(-1).replace('P: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,90', `P: "Lcl Rotation", "Lcl Rotation", "", "A",30,40,50${extra}`);
  const quad = parseFbx(new TextEncoder().encode(text)).parts.find((p) => p.name === "Quad" && p.color?.r === 1);
  return facesOfMaybe(quad)[0] ?? [];
};
const xyzTurn = turnedBy("");
const zyxNoFlag = turnedBy('\n\t\t\tP: "RotationOrder", "enum", "", "",5');
const zyxFlag = turnedBy('\n\t\t\tP: "RotationOrder", "enum", "", "",5\n\t\t\tP: "RotationActive", "bool", "", "",1');
check(xyzTurn.length === 12 && zyxNoFlag.length === 12 && zyxNoFlag.every((v, i) => near(v, xyzTurn[i], 1e-9)), "ASCII: a RotationOrder without RotationActive is XYZ");
check(zyxFlag.length === 12 && !zyxFlag.every((v, i) => near(v, xyzTurn[i], 1e-6)), "ASCII: RotationOrder 5 with RotationActive turns the model ZYX");

let refused = "";
try {
  parseFbx(new TextEncoder().encode("hello, not an FBX file"));
} catch (e) {
  refused = (e as Error).message;
}
check(refused === "it isn't a binary or ASCII FBX file", "other files are refused");


// InheritType 1 (Normal), 0 (RrSs, componentwise scale) and 2 (Rrs, ignore the parent's scale) on a chain: Root (normal,
// scale 2, 1, 1, moved 1 along x) holds Scaled (componentwise, moved 1 along x, scale 1, 3, 1), which holds Probe22 (Rrs,
// moved 1 along y, scale 1, 1, 2) with a triangle (0,0,0), (1,0,0), (0,1,0). Its corners are at (3,3,0), (5,3,0), (3,4,0),
// as ufbx places them with its default inherit handling. Scaled moves by Root's scale; Probe22 takes the scale of the
// model Scaled takes its scale from (Root, not Scaled), and its own translation moves by Scaled's scale.
{
  const chain = parseFbx(new TextEncoder().encode(`; FBX 7.4.0 project file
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
	}
	Model: 20, "Model::Root", "Null" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",1,0,0
			P: "Lcl Scaling", "Lcl Scaling", "", "A",2,1,1
			P: "InheritType", "enum", "", "",1
		}
	}
	Model: 21, "Model::Scaled", "Null" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",1,0,0
			P: "Lcl Scaling", "Lcl Scaling", "", "A",1,3,1
			P: "InheritType", "enum", "", "",0
		}
	}
	Model: 22, "Model::Probe22", "Mesh" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",0,1,0
			P: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,2
			P: "InheritType", "enum", "", "",2
		}
	}
}
Connections:  {
	C: "OO",10,22
	C: "OO",22,21
	C: "OO",21,20
	C: "OO",20,0
}
`));
  const probe = chain.parts.find((p) => p.name === "Probe22");
  const want = [3, 3, 0, 5, 3, 0, 3, 4, 0];
  check(!!probe && facesOf(probe)[0].length === 9 && want.every((v, i) => near(facesOf(probe)[0][i], v, 1e-9)), `InheritType 1, 0 and 2 on a chain: the triangle's corners at (3,3,0), (5,3,0), (3,4,0) as ufbx places them`);
}

// ---- binary and FBX 6 files built here ---------------------------------------------------

// ---- built in code: binary FBX written by hand --------------------------------------------

// A record for the hand-written binary files: its name, its properties and the records inside it. The
// array properties are the ones a file carries: "ad" doubles and "ai" int32s, raw (encoding 0), or "zd"
// and "zi", deflated (encoding 1, as Blender and Maya write compressed arrays).
type Prop = { s: string } | { r: Uint8Array } | { i: number } | { d: number } | { ad: number[] } | { ai: number[] } | { zd: number[] } | { zi: number[] };
interface Rec {
  name: string;
  props?: Prop[];
  kids?: Rec[];
}

/** A hand-written FBX binary of `version`, with its records at the top level. */
function fbxBinary(version: number, top: Rec[]): Uint8Array {
  const wide = version >= 7500;
  const word = wide ? 8 : 4;
  const u32 = (n: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const prop = (p: Prop): Buffer => {
    if ("s" in p) return Buffer.concat([Buffer.from("S"), u32(Buffer.byteLength(p.s)), Buffer.from(p.s, "utf8")]);
    if ("r" in p) return Buffer.concat([Buffer.from("R"), u32(p.r.length), Buffer.from(p.r)]);
    if ("i" in p) {
      const b = Buffer.alloc(5);
      b.write("I");
      b.writeInt32LE(p.i, 1);
      return b;
    }
    if ("d" in p) {
      const b = Buffer.alloc(9);
      b.write("D");
      b.writeDoubleLE(p.d, 1);
      return b;
    }
    const isDouble = "ad" in p || "zd" in p;
    const values = "ad" in p ? p.ad : "zd" in p ? p.zd : "ai" in p ? p.ai : p.zi;
    const raw = Buffer.alloc(values.length * (isDouble ? 8 : 4));
    values.forEach((v, k) => (isDouble ? raw.writeDoubleLE(v, 8 * k) : raw.writeInt32LE(v, 4 * k)));
    const zipped = "zd" in p || "zi" in p;
    const data = zipped ? deflateSync(raw) : raw;
    return Buffer.concat([Buffer.from(isDouble ? "d" : "i"), u32(values.length), u32(zipped ? 1 : 0), u32(data.length), data]);
  };
  const nullRecord = Buffer.alloc(3 * word + 1);
  /** A record starting at byte `at`: its header, properties and records, the list ending in a null record. */
  const record = (r: Rec, at: number): Buffer => {
    const name = Buffer.from(r.name, "utf8");
    const props = Buffer.concat((r.props ?? []).map(prop));
    const headerLength = 3 * word + 1 + name.length;
    let childAt = at + headerLength + props.length;
    const kids: Buffer[] = [];
    for (const k of r.kids ?? []) {
      const b = record(k, childAt);
      kids.push(b);
      childAt += b.length;
    }
    const body = kids.length ? Buffer.concat([...kids, nullRecord]) : Buffer.alloc(0);
    const end = at + headerLength + props.length + body.length;
    const header = Buffer.alloc(headerLength);
    const put = (n: number, off: number): void => {
      if (wide) header.writeBigUInt64LE(BigInt(n), off);
      else header.writeUInt32LE(n, off);
    };
    put(end, 0);
    put(r.props?.length ?? 0, word);
    put(props.length, 2 * word);
    header.writeUInt8(name.length, 3 * word);
    name.copy(header, 3 * word + 1);
    return Buffer.concat([header, props, body]);
  };
  const magic = Buffer.concat([Buffer.from("Kaydara FBX Binary  \0\x1a\0", "latin1"), u32(version)]);
  const parts: Buffer[] = [magic];
  let at = magic.length;
  for (const r of top) {
    const b = record(r, at);
    parts.push(b);
    at += b.length;
  }
  parts.push(nullRecord);
  return new Uint8Array(Buffer.concat(parts));
}

/** A 7.x scene by hand: a textured, zlib-compressed quad with per-corner materials and UVs, a hidden model, and a 0.5 and 0.75 opacity material. */
const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
function handScene(version: number, mapping: "ByPolygonVertex" | "ByPolygon", uvMode: "indexed" | "vertex" = "indexed"): Uint8Array {
  const materials = mapping === "ByPolygonVertex" ? { ai: [0, 0, 0, 1, 1, 1] } : { ai: [0, 1] };
  return fbxBinary(version, [
    {
      name: "Objects",
      kids: [
        {
          name: "Geometry",
          props: [{ i: 1001 }, { s: "Quad\0\x01Geometry" }, { s: "Mesh" }],
          kids: [
            { name: "Vertices", props: [{ zd: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0] }] },
            { name: "PolygonVertexIndex", props: [{ zi: [0, 1, -3, 0, 2, -4] }] },
            {
              name: "LayerElementMaterial",
              props: [{ i: 0 }],
              kids: [
                { name: "MappingInformationType", props: [{ s: mapping }] },
                { name: "ReferenceInformationType", props: [{ s: "IndexToDirect" }] },
                { name: "Materials", props: [materials] },
              ],
            },
            {
              name: "LayerElementUV",
              props: [{ i: 0 }],
              kids: [
                { name: "Name", props: [{ s: "UVChannel_1" }] },
                // "indexed": one UV per corner through UVIndex; "vertex": one UV per vertex, Direct (the corners' vertices pick them)
                ...(uvMode === "indexed"
                  ? [
                      { name: "MappingInformationType", props: [{ s: "ByPolygonVertex" }] },
                      { name: "ReferenceInformationType", props: [{ s: "IndexToDirect" }] },
                      { name: "UV", props: [{ ad: [0, 0, 1, 0, 1, 1, 0, 1] }] },
                      { name: "UVIndex", props: [{ ai: [0, 1, 2, 0, 2, 3] }] },
                    ]
                  : [
                      { name: "MappingInformationType", props: [{ s: "ByVertice" }] },
                      { name: "ReferenceInformationType", props: [{ s: "Direct" }] },
                      { name: "UV", props: [{ ad: [0, 0, 1, 0, 1, 1, 0, 1] }] },
                    ]),
              ],
            },
          ],
        },
        { name: "Model", props: [{ i: 2001 }, { s: "Quad\0\x01Model" }, { s: "Mesh" }], kids: [{ name: "Properties70", kids: [{ name: "P", props: [{ s: "Visibility" }, { s: "Visibility" }, { s: "" }, { s: "A" }, { i: 1 }] }] }] },
        {
          name: "Geometry",
          props: [{ i: 1002 }, { s: "Hidden\0\x01Geometry" }, { s: "Mesh" }],
          kids: [
            { name: "Vertices", props: [{ ad: [0, 0, 0, 2, 0, 0, 0, 2, 0] }] },
            { name: "PolygonVertexIndex", props: [{ ai: [0, 1, -3] }] },
          ],
        },
        { name: "Model", props: [{ i: 2002 }, { s: "Hidden\0\x01Model" }, { s: "Mesh" }], kids: [{ name: "Properties70", kids: [{ name: "P", props: [{ s: "Visibility" }, { s: "Visibility" }, { s: "" }, { s: "A" }, { i: 0 }] }] }] },
        {
          name: "Material",
          props: [{ i: 3001 }, { s: "Red\0\x01Material" }, { s: "" }],
          kids: [{ name: "Properties70", kids: [
            { name: "P", props: [{ s: "DiffuseColor" }, { s: "Color" }, { s: "" }, { s: "A" }, { d: 1 }, { d: 0 }, { d: 0 }] },
            { name: "P", props: [{ s: "Opacity" }, { s: "double" }, { s: "Number" }, { s: "" }, { d: 0.5 }] },
          ] }],
        },
        {
          name: "Material",
          props: [{ i: 3002 }, { s: "Blue\0\x01Material" }, { s: "" }],
          kids: [{ name: "Properties70", kids: [
            { name: "P", props: [{ s: "DiffuseColor" }, { s: "Color" }, { s: "" }, { s: "A" }, { d: 0 }, { d: 0 }, { d: 1 }] },
            { name: "P", props: [{ s: "TransparencyFactor" }, { s: "double" }, { s: "Number" }, { s: "" }, { d: 0.25 }] },
          ] }],
        },
        { name: "Texture", props: [{ i: 4001 }, { s: "Tex\0\x01Texture" }, { s: "" }], kids: [{ name: "UVSet", props: [{ s: "UVChannel_1" }] }] },
        { name: "Video", props: [{ i: 5001 }, { s: "Clip\0\x01Video" }, { s: "Clip" }], kids: [{ name: "FileName", props: [{ s: "tex.png" }] }, { name: "Content", props: [{ r: PNG_BYTES }] }] },
      ],
    },
    {
      name: "Connections",
      kids: [
        { name: "C", props: [{ s: "OO" }, { i: 1001 }, { i: 2001 }] },
        { name: "C", props: [{ s: "OO" }, { i: 1002 }, { i: 2002 }] },
        { name: "C", props: [{ s: "OO" }, { i: 3001 }, { i: 2001 }] },
        { name: "C", props: [{ s: "OO" }, { i: 3002 }, { i: 2001 }] },
        { name: "C", props: [{ s: "OO" }, { i: 2001 }, { i: 0 }] },
        { name: "C", props: [{ s: "OO" }, { i: 2002 }, { i: 0 }] },
        { name: "C", props: [{ s: "OO" }, { i: 5001 }, { i: 4001 }] },
        { name: "C", props: [{ s: "OP" }, { i: 4001 }, { i: 3001 }, { s: "DiffuseColor" }] },
      ],
    },
  ]);
}

// the same scene in 7.4 and 7.5 (64-bit words), with per-corner and per-polygon materials
const redOk = (p: MeshPart | undefined): boolean => !!p && colourOk(p.color, PURE_RED) && p.opacity === 0.5 && p.texture === 0;
for (const version of [7400, 7500]) {
  for (const [mapping, uvMode] of [["ByPolygonVertex", "indexed"], ["ByPolygon", "indexed"], ["ByPolygonVertex", "vertex"]] as const) {
    const label = `FBX ${version} hand-built, ${mapping}, UV ${uvMode === "vertex" ? "ByVertice Direct" : "ByPolygonVertex IndexToDirect"}`;
    let hand: MeshFile | undefined;
    try {
      hand = parseFbx(handScene(version, mapping, uvMode));
    } catch (e) {
      check(false, `${label}: read (${(e as Error).message})`);
    }
    if (!hand) continue;
    const [red, blue, hidden] = hand.parts;
    check(hand.frame?.mm === 10 && hand.frame.yUp, `${label}: no unit record, so centimetres and y up`);
    check(hand.parts.length === 3 && facesOfMaybe(red).length === 1 && facesOfMaybe(blue).length === 1, `${label}: one face in each material (${hand.parts.length} parts)`);
    check(redOk(red) && fits3(facesOf(red)[0], [0, 0, 0, 1, 0, 0, 1, 1, 0]), `${label}: Red's triangle, zlib corners, colour 1 0 0, opacity 0.5, texture 0`);
    check(!!blue && fits3(facesOf(blue)[0], [0, 0, 0, 1, 1, 0, 0, 1, 0]) && colourOk(blue.color, PURE_BLUE) && blue.opacity === 0.75 && blue.texture === undefined, `${label}: Blue's triangle, colour 0 0 1, opacity 0.75 from TransparencyFactor, no texture`);
    check(!!uvsOfPart(red) && uvsOfPart(red)!.length === 1 && uvsOfPart(red)![0].every((v, i) => near(v, [0, 0, 1, 0, 1, 1][i], 1e-9)), `${label}: Red's UVs per corner (${uvsOfPart(red)?.[0]})`);
    const tex = hand.textures?.[0];
    check(hand.textures?.length === 1 && tex?.name === "Tex" && tex.mime === "image/png" && tex.size === 100 && tex.image.length === PNG_BYTES.length && tex.image.every((v, i) => v === PNG_BYTES[i]), `${label}: one PNG texture, embedded bytes, 1 m across (${tex?.size})`);
    check(!!hidden && hidden.tag === HIDDEN_TAG && !red?.tag && !blue?.tag && !!hand.hiddenTags?.includes(HIDDEN_TAG), `${label}: the hidden model's part is tagged and its class hidden`);
  }
}

// FBX 6.1 as text: the mesh in its Model, the properties in Properties60, a model's name and class in one string, and Hidden
const six = `; FBX 6.1.0 project file
Objects:  {
	Model: "Model::Cube", "Mesh" {
		Version: 232
		Properties60:  {
			Property: "Lcl Translation", "Lcl Translation", "A+", 1,0,0
			Property: "Visibility", "Visibility", "A+", 1
		}
		Vertices: 0,0,0,1,0,0,0,1,0,1,1,0
		PolygonVertexIndex: 0,1,3,-3
		LayerElementMaterial: 0 {
			MappingInformationType: "AllSame"
			ReferenceInformationType: "IndexToDirect"
			Materials: 0
		}
	}
	Material: "Material::Green", "" {
		Properties60:  {
			Property: "Diffuse", "ColorRGB", "", 0,1,0
			Property: "Opacity", "double", "", 0.5
		}
	}
	Model: "Model::Hidden", "Mesh" {
		Hidden: "True"
		Vertices: 0,0,0,1,0,0,0,1,0
		PolygonVertexIndex: 0,1,-3
	}
}
Connections:  {
	C: "OO","Model::Cube","Model::Scene"
	C: "OO","Material::Green","Model::Cube"
	C: "OO","Model::Hidden","Model::Scene"
}
`;
const sixMesh = parseFbx(new TextEncoder().encode(six));
const cube = sixMesh.parts.find((p) => p.name === "Cube");
check(sixMesh.parts.length === 2 && !!cube && faceCount(cube) === 1 && fits3(facesOf(cube)[0], [1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0]), "FBX 6.1 text: the Cube's quad, moved 1 along x, from its Model's own Vertices");
check(!!cube && colourOk(cube.color, PURE_GREEN) && cube.opacity === 0.5, "FBX 6.1 text: Diffuse from Properties60 and Opacity 0.5");
check(sixMesh.parts.find((p) => p.name === "Hidden")?.tag === HIDDEN_TAG, "FBX 6.1 text: a model with Hidden True is tagged hidden");

// NURBS surfaces, tessellated by fbxNurbs.ts. A bilinear unit square (order 2, knots 0 0 1 1) is one span in each
// direction: its triangles cover area 1 and stay in the square. A rational arc (order 3 in U, its weights as the
// fourth number of each point, a straight line in V) must sit on its radius, which only a rational evaluation gets
// right. FBX stores each point's x, y, z as they are and its weight apart (ufbx evaluates the same way).
{
  const w = Math.SQRT1_2;
  const bilinear = tessellateNurbsSurface({ order: [2, 2], dimensions: [2, 2], form: ["Open", "Open"], knots: [[0, 0, 1, 1], [0, 0, 1, 1]], points: [0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1], step: [2, 2] });
  let area = 0;
  let inside = true;
  for (let i = 0; i < bilinear.pvi.length; i += 3) {
    const c = [bilinear.pvi[i], bilinear.pvi[i + 1], ~bilinear.pvi[i + 2]];
    const p = c.map((k) => [bilinear.verts[3 * k], bilinear.verts[3 * k + 1], bilinear.verts[3 * k + 2]]);
    area += Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2;
    for (const q of p) if (q[0] < -1e-9 || q[0] > 1 + 1e-9 || q[1] < -1e-9 || q[1] > 1 + 1e-9) inside = false;
  }
  check(bilinear.pvi.length / 3 === 8 && near(area, 1, 1e-9) && inside, `NURBS bilinear square: 8 triangles, area ${area.toFixed(6)}, inside the square`);

  const arcPoints: number[] = [];
  for (const row of [0, 1]) {
    // the arc's three weighted control points: (1,0), (1,1) with weight √2/2, (0,1), each as x, y, z, then its weight w
    arcPoints.push(1, 0, row, 1, 1, 1, row, w, 0, 1, row, 1);
  }
  const arc = tessellateNurbsSurface({ order: [3, 2], dimensions: [3, 2], form: ["Open", "Open"], knots: [[0, 0, 0, 1, 1, 1], [0, 0, 1, 1]], points: arcPoints, step: [4, 2] });
  let radiusErr = 0;
  let zOk = true;
  for (let i = 0; i < arc.verts.length; i += 3) {
    radiusErr = Math.max(radiusErr, Math.abs(Math.hypot(arc.verts[i], arc.verts[i + 1]) - 1));
    if (arc.verts[i + 2] < -1e-12 || arc.verts[i + 2] > 1 + 1e-12) zOk = false;
  }
  check(radiusErr < 1e-9 && zOk, `NURBS rational arc: every sample on radius 1 (worst ${radiusErr.toExponential(2)}), z from 0 to 1`);

  // a rational NURBS curve (the same arc, one curve) samples on its radius and ends at its end points
  const arcCurve = tessellateNurbsCurve({ order: 3, form: "Open", knots: [0, 0, 0, 1, 1, 1], points: [1, 0, 0, 1, 1, 1, 0, w, 0, 1, 0, 1], step: 4 });
  const arcRadius = Math.max(...Array.from({ length: arcCurve.points.length / 3 }, (_, i) => Math.abs(Math.hypot(arcCurve.points[3 * i], arcCurve.points[3 * i + 1]) - 1)));
  const last = arcCurve.points.length - 3;
  check(arcRadius < 1e-9 && near(arcCurve.points[0], 1) && near(arcCurve.points[last], 0) && near(arcCurve.points[last + 1], 1) && !arcCurve.closed, `NURBS rational curve: samples on radius 1 (worst ${arcRadius.toExponential(2)}), from (1,0) to (0,1), open`);

  // a surface whose fields do not fit is refused with a message, not drawn
  let refused = "";
  try {
    tessellateNurbsSurface({ order: [2, 2], dimensions: [2, 2], form: ["Open", "Open"], knots: [[0, 0, 1], [0, 0, 1, 1]], points: [0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 1, 1, 1, 1, 0, 1] });
  } catch (e) {
    refused = (e as Error).message;
  }
  check(refused === "a surface's knot vector does not fit its control points", "NURBS: a knot vector of the wrong length is refused");

  // the same bilinear square written as a file: read with its material and drawn as triangles, with no skipped kinds
  const surfaceFile = (form: string): string => `; FBX 7.4.0 project file
Objects:  {
	Geometry: 1, "Geometry::Patch", "NurbsSurface" {
		Type: "NurbsSurface"
		NurbsSurfaceOrder: 2,2
		Dimensions: 2,2
		Step: 2,2
		Form: "${form}", "${form}"
		Points: *16 {
			a: 0,0,0,1,1,0,0,1,0,1,0,1,1,1,0,1
		}
		KnotVectorU: *4 {
			a: 0,0,1,1
		}
		KnotVectorV: *4 {
			a: 0,0,1,1
		}
	}
	Model: 2, "Model::Patch", "Mesh" {
		Version: 232
	}
}
Connections:  {
	C: "OO", 1, 2
	C: "OO", 2, 0
}
`;
  const patch = parseFbx(new TextEncoder().encode(surfaceFile("Open")));
  const patchFaces = patch.parts.reduce((n, p) => n + faceCount(p), 0);
  check(patchFaces === 8 && !patch.skipped["surface not read"] && !patch.skipped["curve or surface"], `NURBS surface in an ASCII file: ${patchFaces} triangles, nothing skipped`);
  const closed = parseFbx(new TextEncoder().encode(surfaceFile("Closed")));
  check(closed.skipped["surface not read"] === 1 && closed.parts.length === 0, "NURBS surface with a Closed form is counted as not read");
}

// NURBS curves and Line geometry of a model come in as the tree's lines, placed by the model's transform. A linear
// closed curve (order 2, knots 0 to 5, three points) runs through its points and back to the first, as ufbx's
// Closed form does: its last point is the first point again, so only the three points are samples.
{
  const closedTri = tessellateNurbsCurve({ order: 2, form: "Closed", knots: [0, 1, 2, 3, 4, 5], points: [0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1], step: 1 });
  check(closedTri.closed && closedTri.points.length === 9 && near(closedTri.points[3], 1) && near(closedTri.points[7], 1), "NURBS Closed curve: its three points, closed, wrapping back to the first");

  // a y-up file: a model moved 5 along x holds a straight curve (0,0,0) to (0,1,0), a Line (0,0,0), (2,0,0), (2,2,0) as one
  // segment, and a rational arc of radius 1 in the plane z = 0 from (1,0) to (0,1), with weights as the fourth number
  const tracks = parseFbx(new TextEncoder().encode(`; FBX 7.4.0 project file
Objects:  {
	Geometry: 10, "Geometry::Curve", "NurbsCurve" {
		Order: 2
		Dimension: 3
		Form: "Open"
		Rational: 0
		Points: *8 {
			a: 0,0,0,1,0,1,0,1
		}
		KnotVector: *4 {
			a: 0,0,1,1
		}
	}
	Geometry: 11, "Geometry::Line", "Line" {
		Points: *9 {
			a: 0,0,0,2,0,0,2,2,0
		}
		PointsIndex: *3 {
			a: 0,1,-3
		}
	}
	Geometry: 12, "Geometry::Arc", "NurbsCurve" {
		Order: 3
		Dimension: 3
		Form: "Open"
		Rational: 1
		Points: *12 {
			a: 1,0,0,1,1,1,0,${Math.SQRT1_2},0,1,0,1
		}
		KnotVector: *6 {
			a: 0,0,0,1,1,1
		}
	}
	Model: 20, "Model::Track", "Null" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",5,0,0
		}
	}
}
Connections:  {
	C: "OO",10,20
	C: "OO",11,20
	C: "OO",12,20
	C: "OO",20,0
}
`));
  const lines = tracks.tree?.top.lines ?? [];
  check(tracks.parts.length === 0 && lines.length === 3 && !Object.keys(tracks.skipped).length, `curves and a Line on a model come in as ${lines.length} tree lines, nothing skipped`);
  // y up in the file: (x, y, z) goes to (x, -z, y) in the tree, which is z up; the model's 5 along x is added first
  const at = (l: { points: number[] } | undefined, i: number): number[] => (l ? [l.points[3 * i], l.points[3 * i + 1], l.points[3 * i + 2]] : []);
  const curve = lines[0];
  check(curve && !curve.closed && fits3(at(curve, 0), [5, 0, 0]) && fits3(at(curve, curve.points.length / 3 - 1), [5, 0, 1]), "NURBS curve on a model: from (5,0,0) to (5,0,1) in the tree's z-up frame");
  const seg = lines[1];
  check(seg && seg.points.length === 9 && fits3(at(seg, 0), [5, 0, 0]) && fits3(at(seg, 1), [7, 0, 0]) && fits3(at(seg, 2), [7, 0, 2]), "Line segment on a model: (5,0,0), (7,0,0), (7,0,2)");
  const arc = lines[2];
  const arcRadius = arc ? Math.max(...Array.from({ length: arc.points.length / 3 }, (_, i) => Math.abs(Math.hypot(arc.points[3 * i] - 5, arc.points[3 * i + 2]) - 1))) : 1;
  check(arc && !arc.closed && arcRadius < 1e-9 && fits3(at(arc, 0), [6, 0, 0]) && fits3(at(arc, arc.points.length / 3 - 1), [5, 0, 1]), `rational arc on a model: on its radius (worst ${arcRadius.toExponential(2)}), from (6,0,0) to (5,0,1)`);
}

// ---- the public sample files (FBX_SAMPLES) -------------------------------------------------

// With FBX_SAMPLES set to a folder, every .fbx under it (the version-samples folders: one per version and
// form, each file written by another program) is read, and one row per file says its version (from the
// file's FBXVersion, or the binary header), its kind (binary or ASCII), how many parts and faces it
// came to, what was skipped and how many records of each kind it holds. A refusal is a row too; a file
// that should read and does not is a FAIL.
const samples = process.env.FBX_SAMPLES;
if (samples) {
  // ByVertice UVs with Direct references, on the 3ds Max blob (6.1 binary and ASCII): each vertex's UV is the
  // list's entry for that vertex, whichever corner of a polygon asks for it
  // the Maya NURBS sphere (rational, periodic in V): every vertex on the sphere of radius 1 about the origin
  for (const [rel, tol] of [["7500_ascii/maya_nurbs_surface_sphere_7500_ascii.fbx", 1e-3], ["7500_ascii/maya_nurbs_low_sphere_7500_ascii.fbx", 0.06]] as const) {
    const sphere = parseFbx(new Uint8Array(readFileSync(join(samples, rel))));
    let worst = 0;
    for (const part of sphere.parts) for (const f of facesOf(part)) for (let i = 0; i < f.length; i += 3) worst = Math.max(worst, Math.abs(Math.hypot(f[i], f[i + 1], f[i + 2]) - 1));
    check(sphere.parts.length === 1 && worst < tol, `${rel}: NURBS sphere, every corner within ${tol} of radius 1 (worst ${worst.toFixed(5)})`);
  }
  // three.js's NURBS file: five curves (open, closed, open, periodic, periodic) that come in as the tree's lines. Their
  // points match ufbx's own evaluation, which dumped the first point of its first curve at (10, 20, 0) in the file's y-up frame
  {
    const three = parseFbx(new Uint8Array(readFileSync(join(samples, "7200_ascii/threejs_nurbs.fbx"))));
    const tl = three.tree?.top.lines ?? [];
    const closedRow = tl.map((l) => l.closed).join(",");
    check(tl.length === 5 && closedRow === "false,true,false,true,true" && fits3([tl[0].points[0], tl[0].points[1], tl[0].points[2]], [10, 0, 20]), `7200_ascii/threejs_nurbs.fbx: ${tl.length} NURBS curves as lines, closed ${closedRow}, first at (10, 0, 20)`);
  }
  // Maya's three circles (Open, Closed and Periodic NURBS curves, not rational, so only roughly round): three lines with
  // the closed flags Open, Closed, Periodic in that order; the Open one starts at the top of the circle, (0, 1, 0) here
  // (ufbx puts its first point at (0, 0, -1) in the file's y-up frame, which the tree's z-up frame turns to (0, 1, 0))
  {
    const circles = parseFbx(new Uint8Array(readFileSync(join(samples, "7700_ascii/ufbx_maya_nurbs_curve_form_7700_ascii.fbx"))));
    const cl = circles.tree?.top.lines ?? [];
    check(cl.length === 3 && cl.map((l) => l.closed).join(",") === "false,true,true" && fits3([cl[0]?.points[0], cl[0]?.points[1], cl[0]?.points[2]], [0, 1, 0]), `7700_ascii/ufbx_maya_nurbs_curve_form_7700_ascii.fbx: Open, Closed and Periodic circles as 3 lines, the Open one from (0, 1, 0)`);
  }
  const blobNames = ["6100_binary/max2009_blob_6100_binary.fbx", "6100_ascii/max2009_blob_6100_ascii.fbx"];
  for (const rel of blobNames) {
    const path = join(samples, rel);
    let layers: Array<{ name: string; children: any[]; props: any[] }> = [];
    try {
      const walkTree = (list: any[]): void => {
        for (const n of list) {
          if (n.name === "LayerElementUV") layers.push(n);
          if (n.children?.length) walkTree(n.children);
        }
      };
      walkTree(fbxRecords(new Uint8Array(readFileSync(path))));
    } catch (e) {
      check(false, `${rel}: records read (${(e as Error).message})`);
      continue;
    }
    const byVertice = layers.filter((l) => l.children.some((c: any) => c.name === "MappingInformationType" && c.props[0] === "ByVertice"));
    const direct = byVertice.filter((l) => l.children.some((c: any) => c.name === "ReferenceInformationType" && c.props[0] === "Direct"));
    let agree = 0;
    let total = 0;
    for (const l of direct) {
      // a list is one array property (7.x) or one property per value (FBX 6)
      const uvRec = l.children.find((c: any) => c.name === "UV");
      const uvs = (uvRec?.props[0] instanceof Float64Array ? uvRec.props[0] : Float64Array.from(uvRec?.props ?? [], Number)) as Float64Array;
      const read = uvReader(l);
      for (let v = 0; v < uvs.length / 2; v++) {
        total++;
        const [u, w] = read(0, v);
        if (u === uvs[2 * v] && w === uvs[2 * v + 1]) agree++;
      }
    }
    check(direct.length > 0 && agree === total && total > 0, `${rel}: ByVertice Direct UVs read per vertex (${agree} of ${total} vertices, ${direct.length} layers)`);
  }
  // MotionBuilder's lights: four points (intensity 50, 150 and 200 give 0.5, 1.5 and 2; no intensity is 1) and five spots,
  // the last aimed 45 degrees down (its model turned -45 about y as well as 90 about x and 180 about z)
  {
    const mb = parseFbx(new Uint8Array(readFileSync(join(samples, "7700_ascii/motionbuilder_lights_7700_ascii.fbx"))));
    const lights = mb.lights ?? [];
    const kinds = lights.map((l) => l.kind).join(",");
    const last = lights[8];
    check(kinds === "point,point,point,point,spot,spot,spot,spot,spot", `7700_ascii/motionbuilder_lights_7700_ascii.fbx: four points and five spots read (${kinds})`);
    check(near(lights[1]?.brightness ?? 0, 0.5) && near(lights[2]?.brightness ?? 0, 1.5) && near(lights[3]?.brightness ?? 0, 2) && near(lights[0]?.brightness ?? 0, 1), "motionbuilder lights: intensities 50, 150, 200 and none are 0.5, 1.5, 2 and 1");
    check(!!last && fits3([last.at[0], last.at[1], last.at[2]], [100, 0, 100]) && !!last.direction && near(last.direction[0], -Math.SQRT1_2, 1e-4) && near(last.direction[2], -Math.SQRT1_2, 1e-4), `motionbuilder SpotLook: at (100, 0, 100), aimed (-1, 0, -1)/root 2 (${last?.direction})`);
  }
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir).sort()) {
      const path = join(dir, e);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.fbx$/i.test(e)) files.push(path);
    }
  };
  walk(samples);
  // files that are meant to be refused (none yet)
  const refusals = new Set<string>();
  for (const path of files) {
    const name = path.slice(samples.length + 1);
    const bytes = new Uint8Array(readFileSync(path));
    const binary = new TextDecoder().decode(bytes.subarray(0, 20)) === "Kaydara FBX Binary  ";
    const version = binary ? String(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(23, true)) : String(fbxRecords(bytes).find((n) => n.name === "FBXHeaderExtension")?.children.find((c) => c.name === "FBXVersion")?.props[0] ?? "?");
    try {
      const mesh = parseFbx(bytes);
      const faces = mesh.parts.reduce((n, p) => n + faceCount(p), 0);
      const skipped = Object.entries(mesh.skipped).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
      const records = fbxRecords(bytes).find((n) => n.name === "Objects")?.children.map((c) => c.name) ?? [];
      const seeing = [
        mesh.tree && treeLines(mesh.tree).lines && `lines ${treeLines(mesh.tree).lines}`,
        mesh.parts.filter((p) => p.opacity !== undefined).length && `transparent ${mesh.parts.filter((p) => p.opacity !== undefined).length}`,
        mesh.textures?.length && `textures ${mesh.textures.length}`,
        mesh.parts.filter((p) => p.tag === HIDDEN_TAG).length && `hidden ${mesh.parts.filter((p) => p.tag === HIDDEN_TAG).length}`,
        mesh.lights?.length && `lights ${mesh.lights.length} (${mesh.lights.map((l) => l.kind).join(", ")})`,
      ].filter(Boolean).join(", ");
      console.log(`row ${name} | ${version} ${binary ? "binary" : "ASCII"} | parts ${mesh.parts.length} faces ${faces} | skipped ${skipped} | objects ${records.length}${seeing ? ` | ${seeing}` : ""}`);
      if (mesh.tree) console.log(`row ${name} | symbols ${mesh.tree.symbols.length}`);
    } catch (e) {
      const message = (e as Error).message;
      console.log(`row ${name} | ${version} ${binary ? "binary" : "ASCII"} | refused: ${message}`);
      if (!refusals.has(name)) failures++;
    }
  }
  console.log(`${files.length} file(s) read from ${samples}`);

  // the same model in a text and a binary file of one version (ufbx's marvelous quad, Blender's ball, Maya's cube): each
  // reads to the same faces, bounds and volume, which checks the text reader and the zlib arrays against the binary ones
  const pairs: [string, string][] = [
    ["6100_ascii/ufbx_blender_279_ball_6100_ascii.fbx", "7400_binary/ufbx_blender_279_ball_7400_binary.fbx"],
    ["7100_ascii/ufbx_maya_cube_7100_ascii.fbx", "7100_binary/ufbx_maya_cube_7100_binary.fbx"],
    ["7200_ascii/ufbx_marvelous_quad_7200_ascii.fbx", "7200_binary/ufbx_marvelous_quad_7200_binary.fbx"],
    ["7300_ascii/assimp_2013_ASCII_cube_with_2UVs.fbx", "7300_binary/assimp_2013_BINARY_cube_with_2UVs.fbx"],
    ["7700_ascii/ufbx_marvelous_quad_7700_ascii.fbx", "7700_binary/ufbx_marvelous_quad_7700_binary.fbx"],
  ];
  const summary = (path: string): { faces: number; volume: number; lo: V3; hi: V3 } => {
    const m = parseFbx(new Uint8Array(readFileSync(join(samples, path))));
    const faces = zupFaces(m.parts.flatMap((p) => facesOf(p)), m.frame!);
    const [lo, hi] = boundsOf(faces);
    return { faces: faces.length, volume: volumeOf(faces), lo, hi };
  };
  for (const [a, b] of pairs) {
    // the two files' sizes may differ (the 6.1 text has no unit record and its scaling is its own), so each is
    // compared in units of its own extent: the shape, which is what the check is about
    const sa = summary(a);
    const sb = summary(b);
    const extent = (x: typeof sa): number => Math.max(...[0, 1, 2].map((i) => x.hi[i] - x.lo[i]));
    const ka = extent(sa);
    const kb = extent(sb);
    const norm = (x: typeof sa, k: number) => ({ volume: x.volume / k ** 3, lo: x.lo.map((v) => v / k), hi: x.hi.map((v) => v / k) });
    const na = norm(sa, ka);
    const nb = norm(sb, kb);
    const same = sa.faces === sb.faces && near(na.volume, nb.volume, Math.max(1e-9, Math.abs(nb.volume)) * 1e-6) && [0, 1, 2].every((i) => near(na.lo[i], nb.lo[i], 1e-6) && near(na.hi[i], nb.hi[i], 1e-6));
    check(same, `pair ${a.split("/")[0]} text vs ${b.split("/")[0]} binary: ${sa.faces} and ${sb.faces} faces, same shape (extents ${ka.toFixed(3)} and ${kb.toFixed(3)} in the files' units)`);
  }

  // with BLENDER set, Blender imports each file and reports its mesh polygons, which the rows above are compared with
  const blenderPath = process.env.BLENDER;
  if (blenderPath) {
    const dir = mkdtempSync(join(tmpdir(), "rodeo-fbx-samples-"));
    try {
      const listing = join(dir, "files.json");
      writeFileSync(listing, JSON.stringify(files));
      const script = join(dir, "polygons.py");
      writeFileSync(
        script,
        `import bpy, sys, json
argv = sys.argv[sys.argv.index("--") + 1:]
files = json.load(open(argv[0]))
out = {}
for path in files:
    try:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.fbx(filepath=path)
        meshes = [o for o in bpy.data.objects if o.type == 'MESH']
        out[path] = {"objects": len(meshes), "polygons": sum(len(o.data.polygons) for o in meshes)}
    except Exception as e:
        out[path] = {"error": str(e)[:120]}
print("JSON " + json.dumps(out))
`,
      );
      const out = execFileSync(blenderPath, ["--background", "--factory-startup", "--python", script, "--", listing], { encoding: "utf8", maxBuffer: 1 << 26, timeout: 900_000 });
      const line = out.split("\n").find((l) => l.startsWith("JSON "));
      const blender: Record<string, { objects?: number; polygons?: number; error?: string }> = line ? JSON.parse(line.slice(5)) : {};
      for (const path of files) {
        const b = blender[path];
        const name = path.slice(samples.length + 1);
        let ours = "refused";
        try {
          ours = String(parseFbx(new Uint8Array(readFileSync(path))).parts.reduce((n, p) => n + faceCount(p), 0));
        } catch {
          // a refusal is shown as "refused" in the row above
        }
        // Blender reads binary files from 7.1 on; it refuses the 6.1 and the ASCII ones here, which are shown as not compared
        if (b && b.polygons !== undefined) check(ours === String(b.polygons), `Blender ${name}: ${ours} faces, Blender ${b.polygons} polygons in ${b.objects} mesh objects`);
        else console.log(`n/a  Blender ${name}: not compared (${b?.error ? b.error.slice(0, 70) : "no mesh"})`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

// ---- Blender ------------------------------------------------------------------------------

/** The line Blender prints its JSON on, parsed. */
function blenderJson(out: string): Record<string, any> {
  const line = out.split("\n").find((l) => l.startsWith("JSON "));
  if (!line) throw new Error("Blender printed no JSON");
  return JSON.parse(line.slice(5));
}

/** A Blender script that imports argv[1] as argv[0] ("fbx", "dae") and prints each mesh object's name, world bounds, volume and how many objects share its mesh. */
const BLENDER_OBJECTS = `import bpy, sys, json
argv = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
if argv[0] == "fbx":
    bpy.ops.import_scene.fbx(filepath=argv[1])
else:
    bpy.ops.wm.collada_import(filepath=argv[1])
bpy.context.view_layer.update()
out = []
for o in bpy.data.objects:
    if o.type != 'MESH':
        continue
    m = o.matrix_world
    pts = [m @ v.co for v in o.data.vertices]
    total = 0.0
    for poly in o.data.polygons:
        vs = [m @ o.data.vertices[i].co for i in poly.vertices]
        for k in range(1, len(vs) - 1):
            total += vs[0].dot(vs[k].cross(vs[k + 1])) / 6.0
    out.append({"name": o.name, "mesh": o.data.name, "users": o.data.users, "volume": total,
                "min": [min(p[i] for p in pts) for i in range(3)], "max": [max(p[i] for p in pts) for i in range(3)]})
print("JSON " + json.dumps(out))
`;

const BLENDER = process.env.BLENDER;
if (!BLENDER) {
  console.log("skip Blender checks: set BLENDER to the Blender executable to run them");
} else {
  const dir = mkdtempSync(join(tmpdir(), "rodeo-fbx-"));
  const run = (script: string, args: string[]): string => {
    const path = join(dir, `${Math.random().toString(36).slice(2)}.py`);
    writeFileSync(path, script);
    return execFileSync(BLENDER, ["--background", "--factory-startup", "--python", path, "--", ...args], { encoding: "utf8", maxBuffer: 1 << 26, timeout: 600_000 });
  };
  try {
    // (a) Blender reads our file
    const ours = join(dir, "rodeo.fbx");
    writeFileSync(ours, bytes);
    const imported = blenderJson(
      run(
        `import bpy, sys, json
argv = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=argv[0])
bpy.context.view_layer.update()
def volume(o):
    m = o.matrix_world
    total = 0.0
    for poly in o.data.polygons:
        vs = [m @ o.data.vertices[i].co for i in poly.vertices]
        for k in range(1, len(vs) - 1):
            total += vs[0].dot(vs[k].cross(vs[k + 1])) / 6.0
    return total
out = {}
for o in bpy.data.objects:
    if o.type != 'MESH':
        continue
    pts = [o.matrix_world @ v.co for v in o.data.vertices]
    mats = []
    for s in o.material_slots:
        m = s.material
        if m is None:
            continue
        base = None
        if m.node_tree:
            for n in m.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED':
                    base = list(n.inputs[0].default_value)[:3]
        mats.append({"diffuse": list(m.diffuse_color)[:3], "base": base})
    out[o.name] = {"vertices": len(o.data.vertices), "polygons": len(o.data.polygons),
                   "min": [min(p[i] for p in pts) for i in range(3)], "max": [max(p[i] for p in pts) for i in range(3)],
                   "volume": volume(o), "materials": mats}
print("JSON " + json.dumps(out))
`,
        [ours],
      ),
    );
    const want: Record<string, { polygons: number; vertices: number; min: V3; max: V3; volume: number; colours: string[] }> = {
      Cube: { polygons: 12, vertices: 8, min: [0, 0, 0], max: [1, 1, 1], volume: 1, colours: [RED, BLUE] },
      Pillar: { polygons: 12, vertices: 8, min: [2, 0, 0], max: [2.5, 0.5, 3], volume: 0.75, colours: [GREEN] },
      Slab: { polygons: 12, vertices: 8, min: [0, 0, 3], max: [3, 3, 3.1], volume: 0.9, colours: [GREY] },
    };
    for (const [name, w] of Object.entries(want)) {
      const got = imported[name];
      check(!!got, `Blender imports ${name}`);
      if (!got) continue;
      check(got.polygons === w.polygons && got.vertices === w.vertices, `Blender ${name}: ${got.polygons} polygons, ${got.vertices} vertices`);
      const bounds = [0, 1, 2].every((i) => near(got.min[i], w.min[i], 1e-4) && near(got.max[i], w.max[i], 1e-4));
      check(bounds, `Blender ${name}: bounds ${JSON.stringify(got.min)} to ${JSON.stringify(got.max)} m`);
      check(near(got.volume, w.volume, 1e-4), `Blender ${name}: volume ${got.volume.toFixed(4)} m³, outward`);
      const hexRgb = (h: string): number[] => [((parseInt(h.slice(1), 16) >> 16) & 255) / 255, ((parseInt(h.slice(1), 16) >> 8) & 255) / 255, (parseInt(h.slice(1), 16) & 255) / 255];
      const seen = (got.materials as { diffuse: number[]; base: number[] | null }[]).map((m) => m.base ?? m.diffuse);
      const colours = w.colours.every((h) => seen.some((c) => hexRgb(h).every((v, i) => near(c[i], v, 0.01))));
      check(colours, `Blender ${name}: diffuse colours ${w.colours.join(", ")}`);
    }

    // (b) Blender writes files, and parseFbx reads them as Blender's own scene
    const built = blenderJson(
      run(
        `import bpy, sys, json, os
argv = sys.argv[sys.argv.index("--") + 1:]
outdir = argv[0]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.object.empty_add(type='PLAIN_AXES', location=(3, -2, 1), rotation=(0.2, 0.3, 0.5))
holder = bpy.context.active_object
holder.name = "Holder"
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0))
cube = bpy.context.active_object
cube.name = "Cube"
cube.scale = (1, 2, 0.5)
cube.rotation_mode = 'ZYX'
cube.rotation_euler = (0.1, 0.4, 0.7)
cube.parent = holder
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=1, location=(-4, 0, 0))
sphere = bpy.context.active_object
sphere.name = "Sphere"
def material(name, rgb):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.diffuse_color = (rgb[0], rgb[1], rgb[2], 1.0)
    for n in m.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED':
            n.inputs[0].default_value = (rgb[0], rgb[1], rgb[2], 1.0)
    return m
sphere.data.materials.append(material("Red", (0.8, 0.1, 0.1)))
sphere.data.materials.append(material("Blue", (0.1, 0.2, 0.9)))
for p in sphere.data.polygons:
    p.material_index = 1 if p.center.z > 0 else 0
bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.5, depth=2, location=(0, 4, 0))
cyl = bpy.context.active_object
cyl.name = "Cylinder"
bpy.context.view_layer.update()
def volume(o):
    m = o.matrix_world
    total = 0.0
    for poly in o.data.polygons:
        vs = [m @ o.data.vertices[i].co for i in poly.vertices]
        for k in range(1, len(vs) - 1):
            total += vs[0].dot(vs[k].cross(vs[k + 1])) / 6.0
    return total
out = {}
for o in bpy.data.objects:
    if o.type != 'MESH':
        continue
    pts = [o.matrix_world @ v.co for v in o.data.vertices]
    slots = []
    for i, s in enumerate(o.material_slots):
        base = list(s.material.node_tree.nodes[0].inputs[0].default_value)[:3] if s.material and s.material.node_tree else None
        slots.append({"colour": base, "faces": sum(1 for p in o.data.polygons if p.material_index == i)})
    out[o.name] = {"polygons": len(o.data.polygons), "min": [min(p[i] for p in pts) for i in range(3)],
                   "max": [max(p[i] for p in pts) for i in range(3)], "volume": volume(o), "slots": slots}
bpy.ops.export_scene.fbx(filepath=os.path.join(outdir, "default.fbx"))
bpy.ops.export_scene.fbx(filepath=os.path.join(outdir, "zup.fbx"), axis_up='Z', axis_forward='Y')
print("JSON " + json.dumps(out))
`,
        [dir],
      ),
    );
    for (const [file, label] of [
      ["default.fbx", "default export"],
      ["zup.fbx", "z-up export"],
    ] as const) {
      const mesh = parseFbx(readFileSync(join(dir, file)));
      const f = mesh.frame!;
      for (const [name, w] of Object.entries(built as Record<string, any>)) {
        const faces = zupFaces(facesNamed(mesh, name), f);
        check(faces.length === w.polygons, `Blender ${label}: ${name} has ${w.polygons} faces (${faces.length})`);
        const [lo, hi] = boundsOf(faces);
        const bounds = [0, 1, 2].every((i) => near(lo[i] / 1000, w.min[i], 1e-5) && near(hi[i] / 1000, w.max[i], 1e-5));
        check(bounds, `Blender ${label}: ${name} bounds match (${lo.map((v) => (v / 1000).toFixed(3)).join(", ")} to ${hi.map((v) => (v / 1000).toFixed(3)).join(", ")} m)`);
        const v = volumeOf(faces) / 1e9;
        check(near(v, w.volume, Math.max(1e-6, Math.abs(w.volume) * 1e-4)), `Blender ${label}: ${name} volume ${v.toFixed(4)} m³ (Blender ${w.volume.toFixed(4)})`);
        for (const [i, slot] of (w.slots as { colour: number[]; faces: number }[]).entries()) {
          const got = mesh.parts.filter((p) => p.name === name && p.color && near(p.color.r, slot.colour[0], 1e-4) && near(p.color.g, slot.colour[1], 1e-4) && near(p.color.b, slot.colour[2], 1e-4));
          const count = got.reduce((n, p) => n + faceCount(p), 0);
          if (w.slots.length > 1) check(count === slot.faces, `Blender ${label}: ${name} slot ${i} colour ${slot.colour.map((c: number) => c.toFixed(1)).join(",")} has ${slot.faces} faces (${count})`);
        }
      }
    }

    // (c) Blender reads our symbols as linked duplicates: each placing its own object, all sharing one mesh
    const symbolPath = join(dir, "symbols.fbx");
    writeFileSync(symbolPath, symbolFbx);
    const linked = blenderJson(run(BLENDER_OBJECTS, ["fbx", symbolPath]));
    const seats = linked.filter((o: any) => o.name.startsWith("Seat"));
    const legs = linked.filter((o: any) => o.name.startsWith("Leg"));
    check(seats.length === 2 && seats.every((o: any) => o.users === 2) && legs.length === 4 && legs.every((o: any) => o.users === 4), `Blender symbols: two Seats share one mesh, four Legs another (${linked.map((o: any) => `${o.name}×${o.users}`)})`);
    // Blender keeps a mirrored object's mesh as it is and turns its faces when it draws it, so its volume through the world matrix is negative
    const seatAt = (min: V3, max: V3, volume: number): boolean =>
      seats.some((o: any) => [0, 1, 2].every((i) => near(o.min[i], min[i], 1e-5) && near(o.max[i], max[i], 1e-5)) && near(o.volume, volume, 1e-6));
    check(seatAt([1.5, 1, 0.7], [2, 1.5, 0.75], 0.0125) && seatAt([4.5, 0, 0.4], [5, 0.5, 0.45], -0.0125), `Blender symbols: the turned and the mirrored Chair's Seats where they were, the mirrored one by its scale (${JSON.stringify(seats.map((o: any) => o.min))})`);

    // (d) Blender's linked duplicates come back as one symbol placed each time
    const dupes = blenderJson(
      run(
        `import bpy, sys, json, os
argv = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0))
crate = bpy.context.active_object
crate.name = "Crate"
crate.data.name = "CrateMesh"
placed = [("Crate turned", (3, 1, 0), (0, 0, 0.6), (1, 1, 1)), ("Crate mirrored", (-2, 2, 1), (0, 0, 0), (-1, 1, 1))]
for name, at, turn, scale in placed:
    o = crate.copy()
    o.name = name
    o.location = at
    o.rotation_euler = turn
    o.scale = scale
    bpy.context.collection.objects.link(o)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -3, 0))
bpy.context.active_object.name = "Loner"
bpy.context.view_layer.update()
out = []
for o in bpy.data.objects:
    pts = [o.matrix_world @ v.co for v in o.data.vertices]
    out.append({"name": o.name, "min": [min(p[i] for p in pts) for i in range(3)], "max": [max(p[i] for p in pts) for i in range(3)]})
bpy.ops.export_scene.fbx(filepath=argv[0])
print("JSON " + json.dumps(out))
`,
        [join(dir, "dupes.fbx")],
      ),
    );
    const dupesBack = parseFbx(readFileSync(join(dir, "dupes.fbx")));
    const dt = dupesBack.tree;
    const crates = dt ? dt.top.instances : [];
    check(!!dt && dt.symbols.length === 1 && dt.symbols[0].name === "CrateMesh" && crates.length === 3, `Blender linked duplicates: one symbol, named after the shared mesh, placed three times (${dt?.symbols.map((x) => x.name)}, ${crates.length})`);
    check(crates.every((i) => i.name?.startsWith("Crate")) && dt?.top.parts.length === 1 && dt.top.parts[0].name === "Loner", "Blender linked duplicates: each instance named after its object, the lone cube a mesh");
    for (const want of dupes as { name: string; min: V3; max: V3 }[]) {
      const i = crates.find((x) => x.name === want.name);
      const faces = dt && i ? unfoldTree({ symbols: dt.symbols, top: { parts: [], groups: [], instances: [i] } }).flatMap((p) => facesOf(p)) : facesOfMaybe(dt?.top.parts.find((p) => p.name === want.name)) ?? [];
      const mm = dupesBack.frame!.mm;
      const zf = faces.map((f) => Array.from({ length: f.length / 3 }, (_, k): V3 => [f[3 * k] * mm, f[3 * k + 1] * mm, f[3 * k + 2] * mm]));
      const [lo, hi] = boundsOf(zf);
      const v = volumeOf(zf) / 1e9;
      check(
        faces.length === 6 && [0, 1, 2].every((k) => near(lo[k] / 1000, want.min[k], 1e-5) && near(hi[k] / 1000, want.max[k], 1e-5)) && near(v, 1, 1e-6),
        `Blender linked duplicates: ${want.name} where Blender has it, facing out (volume ${v.toFixed(4)} m³)`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
