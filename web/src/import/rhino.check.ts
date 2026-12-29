// Checks the Rhino .3dm reader and writer under Node, with rhino3dm loaded from web/node_modules. Run from web/:
//   npx tsx src/import/rhino.check.ts
// A hand-built drawing (two design layers, two classes, three colours, a box, triangles and flat linework and
// text) is written and read back: each mesh comes back as a part with its faces in millimetres, its colour and
// its layer's path as its group; each line, polyline, circle, arc, ellipse, text and point comes back as a shape
// of its kind with its millimetre coordinates. Upright prisms (a box, a building round a courtyard, one with a
// corner on a straight run) are written as closed, capped extrusions that keep their faces as a closed render
// mesh; flat pieces (a triangle, a lawn round a pond, a path folding over itself, two pads, a ceiling facing
// down, a roof plane at 30°) as planar surfaces facing as they do, a surface for each part, the outline of the
// union where triangles overlap, read back from their render meshes at their areas; other pieces stay meshes,
// coplanar triangle pairs joined into quads and corners split at creases only; a fill's outline round a hole
// comes back as its two rings, without the cut. Files built in metres and inches read in millimetres. A Brep
// made in code has no render mesh and is counted without a mesher; with one (OpenCascade) it, an extrusion and a
// surface with no mesh, and a brep's faces without one beside one with, are meshed, a solid facing outwards at
// its volume, in a mirrored block too, and a file whose breps all have meshes never asks for one; a SubD's
// net subdivides round a cube to near its smooth surface, stays a cube with its edges creased, keeps an open
// net's corners, and a real Rhino SubD comes in as quads facing out, its points near Rhino's own surface; a
// block is placed by its transform and coloured by its instance; a mirrored block turns over; blocks nested past
// eight deep are left out; objects on hidden layers and hidden objects are counted, not read; bytes that aren't
// a 3DM file are refused.
//
// rhino3dm's typings differ from its runtime in places this check works round: BrepFace.setMesh takes the mesh
// first, the InstanceReference constructor takes its definition's id and a transform, and a material's diffuse
// colour is an object of 0..255 channels.

import rhino3dm from "rhino3dm";
import type { File3dm, GeometryBase, Hatch, InstanceReference, Mesh, ObjectAttributes, Transform, UnitSystem } from "rhino3dm";
import { enumValue, HIDDEN_TAG, linkedSourceOf, linkedWarnings, parse3dm, read3dm, RHINO_GREY, type Rhino } from "@rodeo.build/rhino/read";
import { bodyMesher } from "@rodeo.build/brep";
import { loadOcct } from "@rodeo.build/brep";
import { hatchStrokes, readHatchPatternNames, readHatchPatterns, readHatchRecords, type HatchPatternLine, type HatchRecord } from "@rodeo.build/rhino/rhinoHatch";
import { hatchRings, type HatchRing } from "@rodeo.build/rhino/rhinoHatchFill";
import fs from "node:fs";
import { RHINO_MESHING } from "@rodeo.build/rhino/rhinoBrep";
import { subdivide, subdLevels, type SubDNet } from "@rodeo.build/rhino/subd";
import { SUBD_BLOB } from "./subd.fixture.ts";
import { treeFaces, unfoldTree, faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";
import { type MeshFile, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { checkSymbolTrip, SYMBOL_MODEL } from "./symbols.fixture.ts";
import { export3dm, METRES_BEYOND_MM, reach, RHINO_DEFAULT, RHINO_VERSIONS, type RhinoVersion } from "@rodeo.build/rhino/write";
import type { FlatObject, Model3D } from "@rodeo.build/vwx/scene3d";
import type { BBox, NewShape, Pt, Shape, ShapeKind } from "@rodeo.build/vwx/types";
import { angularShapes, leaderShapes, linearShapes, ordinateShapes, radialShapes, type AnnotationPoints } from "@rodeo.build/rhino/rhinoAnnotation";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;
const nearPt = (p: Pt | undefined, x: number, y: number): boolean => !!p && near(p.x, x) && near(p.y, y);
const samePts = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => near(v, b[i]));

/** A face's corners: the same as `corners` (x, y, z each), the same way round, from any of them. */
const sameTurn = (face: readonly number[], corners: readonly number[]): boolean =>
  face.length === corners.length && Array.from({ length: corners.length / 3 }, (_, k) => k).some((k) => samePts([...face.slice(3 * k), ...face.slice(0, 3 * k)], corners));

/** Two triangles' corners, the same numbers in the same order. */
const sameTriangles = (faces: readonly number[][], tris: Float32Array): boolean =>
  faces.length === tris.length / 9 && faces.every((f, i) => samePts(f, Array.from(tris.subarray(9 * i, 9 * i + 9))));

const rhino: Rhino = await rhino3dm();
const SKIP_NO_MESH = "surface without a render mesh";
const MM_PER_PT = 25.4 / 72;

/** One triangle's corners, as a piece takes them. */
function tri(a: number[], b: number[], c: number[]): Float32Array {
  return new Float32Array([...a, ...b, ...c]);
}

/** The twelve triangles of an axis-aligned box. */
function boxTriangles(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  const quads = [
    [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]],
    [[x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]],
    [[x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]],
    [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]],
    [[x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y1, z0]],
    [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) out.push(...a, ...b, ...c, ...a, ...c, ...d);
  return new Float32Array(out);
}

/** A flat object's shape, with the fields a shape leaves out at their defaults. */
function shape(s: { kind: ShapeKind } & Partial<Shape>): Shape {
  return { points: [], closed: false, bbox: null as BBox | null, ...s };
}

/** A mesh of the given triangles' corners, as rhino3dm builds one. */
function meshOf(corners: number[][][]): Mesh {
  const m = new rhino.Mesh();
  const verts = m.vertices();
  const faces = m.faces();
  for (const [a, b, c] of corners) faces.addTriFace(verts.add(a[0], a[1], a[2]), verts.add(b[0], b[1], b[2]), verts.add(c[0], c[1], c[2]));
  return m;
}

/** Attributes with a name, a layer and an optional colour from the object. */
function attrs(props: { name?: string; layerIndex?: number; colour?: { r: number; g: number; b: number } }): ObjectAttributes {
  const a = new rhino.ObjectAttributes();
  if (props.name !== undefined) a.name = props.name;
  if (props.layerIndex !== undefined) a.layerIndex = props.layerIndex;
  if (props.colour) {
    a.colorSource = rhino.ObjectColorSource.ColorFromObject;
    a.objectColor = { ...props.colour, a: 255 };
  }
  return a;
}

/** A part by its name, or undefined. */
/** A face's area (its corners as flat x, y, z numbers), by Newell's sums. */
function faceArea(f: readonly number[]): number {
  let x = 0;
  let y = 0;
  let z = 0;
  const n = f.length / 3;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    x += (f[3 * i + 1] - f[3 * j + 1]) * (f[3 * i + 2] + f[3 * j + 2]);
    y += (f[3 * i + 2] - f[3 * j + 2]) * (f[3 * i] + f[3 * j]);
    z += (f[3 * i] - f[3 * j]) * (f[3 * i + 1] + f[3 * j + 1]);
  }
  return Math.hypot(x, y, z) / 2;
}

/** The geometry of the object named `name` in a written file, as rhino3dm reads it. */
function rawGeometry(bytes: Uint8Array, name: string): unknown {
  const f = rhino.File3dm.fromByteArray(bytes);
  for (let i = 0; i < f.objects().count; i++) {
    const o = f.objects().get(i);
    if (o.attributes().name === name) return o.geometry();
  }
  return null;
}

/** Every part a file read holds, its tree's placed. */
const partsOf = (out: MeshFile) => (out.tree ? unfoldTree(out.tree) : out.parts);
const partNamed = (out: MeshFile, name: string) => partsOf(out).filter((p) => p.name === name);
/** Every 2D shape at a file's top level and in its groups, in order. */
function shapesOf(out: MeshFile): NonNullable<MeshFile["shapes"]> {
  const all: NonNullable<MeshFile["shapes"]> = [...(out.shapes ?? [])];
  const walk = (n: MeshTreeNode): void => {
    all.push(...(n.shapes ?? []));
    n.groups.forEach(walk);
  };
  if (out.tree) walk(out.tree.top);
  return all;
}

/** Counts of what was left out, with zero for kinds not counted. */
const skipped = (out: MeshFile, kind: string): number => out.skipped[kind] ?? 0;

/** Every 3D point in a tree node, its groups included (a Rhino group holds its points as a group does its parts). */
const pointsIn = (node: MeshTreeNode): NonNullable<MeshTreeNode["points"]> => [...(node.points ?? []), ...node.groups.flatMap(pointsIn)];
const cloudsIn = (node: MeshTreeNode): NonNullable<MeshTreeNode["clouds"]> => [...(node.clouds ?? []), ...node.groups.flatMap(cloudsIn)];
const cloudPointsIn = (node: MeshTreeNode): number => cloudsIn(node).reduce((n, c) => n + c.xyz.length / 3, 0);

// ---- round trip -------------------------------------------------------------------------------------------

const model: Model3D = {
  layers: [
    {
      id: "ground",
      name: "Ground",
      elevation: 0,
      objects: [
        { id: "wall-a", name: "Wall A", className: "Walls", pieces: [{ color: "#ff0000", opacity: 1, triangles: boxTriangles(0, 0, 0, 4000, 200, 3000) }] },
        { id: "door", name: "Door", className: "Doors", pieces: [{ color: "#00ff00", opacity: 1, triangles: tri([100, 0, 0], [900, 0, 0], [900, 0, 2100]) }] },
      ],
    },
    {
      id: "upper",
      name: "Upper",
      elevation: 3000,
      objects: [
        {
          id: "wall-b",
          name: "Wall B",
          className: "Walls",
          pieces: [
            { color: "#0000ff", opacity: 1, triangles: tri([0, 0, 3000], [1000, 0, 3000], [1000, 0, 4000]) },
            { color: "#ffff00", opacity: 1, triangles: tri([0, 500, 3000], [1000, 500, 3000], [0, 500, 4000]) },
          ],
        },
      ],
    },
  ],
};

const FLAT_LINE_COLOUR = "#123456";
const flat: FlatObject[] = [
  { layerId: "ground", className: "Walls", z: 0, color: FLAT_LINE_COLOUR, scale: 1, shape: shape({ kind: "line", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] }) },
  { layerId: "ground", className: "Walls", z: 0, color: FLAT_LINE_COLOUR, scale: 1,
    shape: shape({ kind: "polygon", points: [{ x: 0, y: 2000 }, { x: 1000, y: 2000 }, { x: 1000, y: 3000 }], closed: true }) },
  { layerId: "ground", className: "Doors", z: 0, color: "#654321", scale: 1,
    shape: shape({ kind: "arc", center: { x: 5000, y: 5000 }, rx: 500, ry: 500, startAngle: 0, sweepAngle: 360 }) },
  { layerId: "ground", className: "Doors", z: 0, color: "#654321", scale: 1,
    shape: shape({ kind: "arc", center: { x: 0, y: 8000 }, rx: 300, ry: 300, startAngle: 0, sweepAngle: 90 }) },
  { layerId: "ground", className: "Doors", z: 0, color: "#654321", scale: 1,
    shape: shape({ kind: "arc", center: { x: 6000, y: 6000 }, rx: 800, ry: 400, startAngle: 0, sweepAngle: 180 }) },
  { layerId: "ground", className: "Walls", z: 0, color: "#000000", scale: 50, shape: shape({ kind: "text", anchor: { x: 100, y: 9000 }, text: "Level 1", textSize: 12 * MM_PER_PT * 50 }) },
  { layerId: "upper", className: "Walls", z: 3000, color: FLAT_LINE_COLOUR, scale: 1, shape: shape({ kind: "line", points: [{ x: 0, y: 0 }, { x: 0, y: 1000 }] }) },
  { layerId: "upper", className: "Walls", z: 3000, color: "#000000", scale: 1, shape: shape({ kind: "locus", points: [{ x: 50, y: 50 }] }) },
  { layerId: "roof", className: "None", z: 6000, color: "#aaaaaa", scale: 1, shape: shape({ kind: "line", points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }) },
  { layerId: "ground", className: "Walls", z: 0, color: "#000000", scale: 1, shape: shape({ kind: "text", anchor: { x: 0, y: 9500 }, text: "Note", textSize: 0.5 }) },
];
const layerNames = new Map([
  ["ground", "Ground"],
  ["upper", "Upper"],
  ["roof", "Roof"],
]);

const bytes = export3dm(model, flat, layerNames, rhino);
{
  // the objects in groups in a Rhino group named after each
  const grouped: Model3D = {
    layers: [
      {
        id: "g",
        name: "Ground",
        elevation: 0,
        objects: [
          { id: "A", name: "Sink", className: "None", groups: [{ id: "G", name: "Kitchen" }], pieces: [{ color: "#ff0000", opacity: 1, triangles: boxTriangles(0, 0, 0, 600, 600, 900) }] },
          { id: "B", name: "Hob", className: "None", groups: [{ id: "G", name: "Kitchen" }, { id: "C", name: "Cooking" }], pieces: [{ color: "#0000ff", opacity: 1, triangles: boxTriangles(700, 0, 0, 1300, 600, 900) }] },
          { id: "T", name: "Table", className: "None", pieces: [{ color: "#00ff00", opacity: 1, triangles: boxTriangles(2000, 0, 0, 3000, 900, 750) }] },
        ],
      },
    ],
  };
  const f = rhino.File3dm.fromByteArray(export3dm(grouped, [], new Map([["g", "Ground"]]), rhino));
  const groups = f.groups();
  const members = (name: string): number[] => {
    for (let i = 0; i < f.objects().count; i++) {
      const a = f.objects().get(i).attributes();
      if (a.name === name) return a.getGroupList() ?? [];
    }
    return [-1];
  };
  check(groups.count === 2 && groups.get(0).name === "Kitchen" && groups.get(1).name === "Cooking", "groups: two Rhino groups, Kitchen and Cooking");
  check(members("Sink").join() === "0" && members("Hob").join() === "0,1" && members("Table").length === 0, `groups: Sink in Kitchen, Hob in Kitchen and Cooking, Table in none (${members("Hob")})`);
  // read back: Kitchen a group of the Sink and the Hob (Cooking, a group of the Hob alone, is the Hob), the Table loose
  const top = parse3dm(export3dm(grouped, [], new Map([["g", "Ground"]]), rhino), rhino).tree?.top;
  const kitchen = top?.groups.find((g) => g.name === "Kitchen");
  check(
    !!top && top.groups.length === 1 && kitchen?.parts.map((p) => p.name).join() === "Sink,Hob" && kitchen.groups.length === 0 && top.parts.map((p) => p.name).join() === "Table",
    `groups read back: Kitchen holds the Sink and the Hob, the Table loose (${top?.groups.map((g) => `${g.name}: ${g.parts.map((p) => p.name)} ${g.groups.map((x) => x.name)}`)}; ${top?.parts.map((p) => p.name)})`,
  );
}
{
  // groups nested in a group: the larger holds the smaller, whatever order the file lists them in; two groups of the same objects are one
  const nested = fileWith((f) => {
    for (const name of ["Inner", "Outer", "Twin"]) {
      const g = new rhino.Group();
      g.name = name;
      f.groups().add(g);
    }
    const put = (name: string, groups: number[]): void => {
      const a = attrs({ name });
      for (const g of groups) a.addToGroup(g);
      f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), a);
    };
    put("Cup", [0, 1, 2]);
    put("Saucer", [0, 1, 2]);
    put("Tray", [1]);
    put("Spoon", []);
  });
  const top = parse3dm(nested, rhino).tree?.top;
  const outer = top?.groups[0];
  check(
    top?.groups.length === 1 && outer?.name === "Outer" && outer.parts.map((p) => p.name).join() === "Tray" && outer.groups.length === 1 &&
      outer.groups[0].name === "Inner" && outer.groups[0].parts.map((p) => p.name).join() === "Cup,Saucer" && top.parts.map((p) => p.name).join() === "Spoon",
    `nested groups: Outer holds Inner (the Cup and the Saucer, Twin being the same group) and the Tray; the Spoon loose (${JSON.stringify(top?.groups.map((g) => [g.name, g.parts.map((p) => p.name), g.groups.map((x) => x.name)]))})`,
  );
}
check(bytes instanceof Uint8Array && bytes.length > 0, `export writes ${bytes.length} bytes`);
const out = parse3dm(bytes, rhino);
check(out.frame?.mm === 1 && out.frame?.yUp === false, "round trip: frame is millimetres, z up");

const wallA = partNamed(out, "Wall A");
const boxCorner = (f: readonly number[]): boolean =>
  f.every((v, i) => (i % 3 === 0 ? [0, 4000] : i % 3 === 1 ? [0, 200] : [0, 3000]).some((w) => near(v, w)));
check(
  wallA.length === 1 && faceCount(wallA[0]) === 6 && facesOf(wallA[0]).every((f) => f.length === 12 && boxCorner(f)) &&
    near(facesOf(wallA[0]).reduce((s, f) => s + faceArea(f), 0), 2 * (4000 * 200 + 4000 * 3000 + 200 * 3000), 1),
  "Wall A: 6 quads, the box's corners in mm, its whole surface",
);
{
  const g = rawGeometry(bytes, "Wall A");
  check(g instanceof rhino.Extrusion && g.isSolid && g.isCappedAtBottom && g.isCappedAtTop && g.profileCount === 1, "Wall A: written as a capped extrusion, a closed solid");
  const m = g instanceof rhino.Extrusion ? g.getMesh(rhino.MeshType.Any) : null;
  check(!!m && m.isClosed && m.normals().count === m.vertices().count, "Wall A: its render mesh closed, with a normal at each vertex");
  const doorGeo = rawGeometry(bytes, "Door");
  check(doorGeo instanceof rhino.Brep && doorGeo.faces().count === 1 && doorGeo.edges().count === 1, "Door: one flat triangle, written as a planar surface whose outline is one edge");
}
check(wallA.length === 1 && wallA[0].tag === "Ground::Walls", "Wall A: its layer's path (layer and class) as its tag");
check(
  wallA.length === 1 && wallA[0].color !== undefined && near(wallA[0].color.r, 1) && near(wallA[0].color.g, 0) && near(wallA[0].color.b, 0),
  "Wall A: red from its object",
);

const door = partNamed(out, "Door");
check(
  door.length === 1 && faceCount(door[0]) === 1 && sameTurn(facesOf(door[0])[0], [100, 0, 0, 900, 0, 0, 900, 0, 2100]),
  "Door: one face (its render mesh), its corners in mm, facing the same way",
);
check(door.length === 1 && door[0].tag === "Ground::Doors" && door[0].color !== undefined && near(door[0].color.g, 1), "Door: tag Ground::Doors, green");

const wallB = partNamed(out, "Wall B");
check(wallB.length === 2, "Wall B: one part per piece");
check(wallB.length === 2 && wallB.every((p) => p.tag === "Upper::Walls"), "Wall B: tag Upper::Walls for each piece");
check(
  wallB.length === 2 && wallB.some((p) => p.color && near(p.color.b, 1) && near(p.color.r, 0)) &&
    wallB.some((p) => p.color && near(p.color.r, 1) && near(p.color.g, 1) && near(p.color.b, 0)),
  "Wall B: blue and yellow pieces",
);

// the objects at a height (the upper layer's line and point, the roof's line) come back as the tree's lines and points
const sh = shapesOf(out);
const raisedOnes = flat.filter((o) => o.z !== 0).length;
check(sh.length === flat.length - raisedOnes, `round trip: ${flat.length} flat objects, ${raisedOnes} of them raised, read back as ${sh.length} shapes`);
const [line, poly, circle, quarter, ellipse, label, note] = sh;
const raisedLines = out.tree?.top.lines ?? [];
const upperLine = raisedLines.find((l) => l.points[2] === 3000);
const roofLine = raisedLines.find((l) => l.points[2] === 6000);
const locus = out.tree?.top.points?.find((p) => p.at[2] === 3000);
check(Object.keys(out.skipped).length === 0, "round trip: nothing left out");
check(line?.shape.kind === "line" && line.shape.kind === "line" && nearPt(line.shape.a, 0, 0) && nearPt(line.shape.b, 1000, 0), "line: its ends in mm");
// the writer gives a coloured object PlotColorFromDisplay, so it prints, and comes back, in the colour it shows
check(
  line?.tag === "Ground::Walls" && line.color !== undefined && near(line.color.r, 0x12 / 255) && near(line.color.g, 0x34 / 255) &&
    near(line.color.b, 0x56 / 255),
  "line: tag and colour (its print colour is its display colour)",
);
check(
  poly?.shape.kind === "polyline" && poly.shape.kind === "polyline" && poly.shape.closed && poly.shape.points.length === 3,
  "closed polygon: a closed polyline with its three corners",
);
check(poly?.shape.kind === "polyline" && nearPt(poly.shape.points[2], 1000, 3000), "closed polygon: last corner in mm");
check(
  circle?.shape.kind === "arc" && circle.shape.kind === "arc" && nearPt(circle.shape.center, 5000, 5000) && near(circle.shape.radius, 500) &&
    near(circle.shape.sweepAngle, 360),
  "full circle: arc of 360 degrees, radius in mm",
);
check(
  quarter?.shape.kind === "arc" && quarter.shape.kind === "arc" && nearPt(quarter.shape.center, 0, 8000) && near(quarter.shape.radius, 300) &&
    near(quarter.shape.sweepAngle, 90) && near(quarter.shape.startAngle, 0),
  "90 degree arc: start 0, sweep 90",
);
const ell = ellipse?.shape.kind === "polyline" ? ellipse.shape : null;
check(
  !!ell && !ell.closed && ell.points.length === 65 && nearPt(ell.points[0], 6800, 6000) && nearPt(ell.points[32], 6000, 6400) &&
    nearPt(ell.points[64], 5200, 6000),
  "elliptical arc: sampled polyline through its ends and quarter point",
);
check(
  label?.shape.kind === "text" && label.shape.kind === "text" && nearPt(label.shape.at, 100, 9000) && label.shape.text === "Level 1" &&
    label.points === 12 && near(label.shape.height, 12 * MM_PER_PT),
  "text: at its anchor, its text, 12 points (its 211.7 mm at 1:50) and the 1:1 height of 12 points",
);
check(
  !!upperLine && samePts(upperLine.points, [0, 0, 3000, 0, 1000, 3000]) && upperLine.tag === "Upper::Walls",
  "upper line: a 3D line at its layer's height 3000, tag Upper::Walls",
);
check(!!locus && samePts(locus.at, [50, 50, 3000]), "point: a 3D point at its place and height");
check(roofLine?.tag === "Roof::None", "flat-only layer: named from layerNames, sublayer None");
check(
  note?.shape.kind === "text" && note.points === 3,
  "a 0.5 mm text at 1:1 (1.4 points) reads back at 3 points: a text dot keeps whole sizes of 3 and up",
);

// ---- solids and clean faces -------------------------------------------------------------------------------

{
  // a building round a courtyard: the ring between its outline and the hole in two triangles a side
  const outer = [[0, 0], [20000, 0], [20000, 16000], [0, 16000]];
  const inner = [[6000, 5000], [14000, 5000], [14000, 11000], [6000, 11000]];
  const t: number[] = [];
  const z0 = 2500;
  const z1 = 8500;
  const up = (a: number[], b: number[], c: number[]): void => void t.push(a[0], a[1], z1, b[0], b[1], z1, c[0], c[1], z1, a[0], a[1], z0, c[0], c[1], z0, b[0], b[1], z0);
  const wall = (a: number[], b: number[]): void => void t.push(a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], z1, a[0], a[1], z0, b[0], b[1], z1, a[0], a[1], z1);
  for (let k = 0; k < 4; k++) {
    const [o0, o1, i0, i1] = [outer[k], outer[(k + 1) % 4], inner[k], inner[(k + 1) % 4]];
    up(o0, o1, i1);
    up(o0, i1, i0);
    wall(o0, o1);
    wall(i1, i0);
  }
  // a block with a corner on a straight run, its ends passing it in a flat sliver
  const run = [[0, 0], [2000, 0], [4000, 0], [4000, 2000], [0, 2000]];
  const s: number[] = [];
  for (const [a, b, c] of [[0, 1, 2], [0, 2, 3], [0, 3, 4]]) s.push(...[run[a], run[b], run[c]].flatMap((p) => [p[0], p[1], 3000]), ...[run[a], run[c], run[b]].flatMap((p) => [p[0], p[1], 0]));
  for (let k = 0; k < 5; k++) {
    const [a, b] = [run[k], run[(k + 1) % 5]];
    s.push(a[0], a[1], 0, b[0], b[1], 0, b[0], b[1], 3000, a[0], a[1], 0, b[0], b[1], 3000, a[0], a[1], 3000);
  }
  // a gable roof (two slopes meeting at 90° at the ridge) and a strip folded by 10°, neither a prism
  const roof = new Float32Array([
    ...[0, 0, 0, 4000, 0, 0, 4000, 1000, 1000, 0, 0, 0, 4000, 1000, 1000, 0, 1000, 1000],
    ...[0, 1000, 1000, 4000, 1000, 1000, 4000, 2000, 0, 0, 1000, 1000, 4000, 2000, 0, 0, 2000, 0],
  ]);
  const rise = 1000 * Math.tan((10 * Math.PI) / 180);
  const strip = new Float32Array([
    ...[0, 0, 0, 1000, 0, 0, 1000, 1000, 0, 0, 0, 0, 1000, 1000, 0, 0, 1000, 0],
    ...[1000, 0, 0, 2000, 0, rise, 2000, 1000, rise, 1000, 0, 0, 2000, 1000, rise, 1000, 1000, 0],
  ]);
  const piece = (triangles: Float32Array) => [{ color: "#808080", opacity: 1, triangles }];
  const solids: Model3D = {
    layers: [
      {
        id: "g",
        name: "Ground",
        elevation: 0,
        objects: [
          { id: "c", name: "Courtyard", className: "None", pieces: piece(new Float32Array(t)) },
          { id: "r", name: "Run", className: "None", pieces: piece(new Float32Array(s)) },
          { id: "roof", name: "Roof", className: "None", pieces: piece(roof) },
          { id: "strip", name: "Strip", className: "None", pieces: piece(strip) },
        ],
      },
    ],
  };
  const keyholed = shape({
    kind: "polygon",
    closed: true,
    // the outline, out along a cut to the hole, round it and back
    points: [[0, 0], [1000, 0], [1000, 1000], [400, 600], [600, 600], [600, 400], [400, 400], [400, 600], [1000, 1000], [0, 1000]].map(([x, y]) => ({ x, y })),
  });
  const solidBytes = export3dm(solids, [{ layerId: "g", className: "None", z: 0, color: "#000000", scale: 1, shape: keyholed }], new Map([["g", "Ground"]]), rhino);

  const court = rawGeometry(solidBytes, "Courtyard");
  const courtBrep = court instanceof rhino.Extrusion ? court.toBrep(true) : null;
  check(
    court instanceof rhino.Extrusion && court.profileCount === 2 && !!courtBrep && courtBrep.isSolid && courtBrep.faces().count === 10,
    "a courtyard: an extrusion of its outline and its hole, a closed solid of 10 faces",
  );
  const courtMesh = court instanceof rhino.Extrusion ? court.getMesh(rhino.MeshType.Any) : null;
  check(!!courtMesh && courtMesh.isClosed, "a courtyard: its render mesh closed");
  const courtPart = partNamed(parse3dm(solidBytes, rhino), "Courtyard");
  check(
    courtPart.length === 1 && near(facesOf(courtPart[0]).reduce((a, f) => a + faceArea(f), 0), 2 * (20000 * 16000 - 8000 * 6000) + (72000 + 28000) * 6000, 10),
    "a courtyard: reads back with its whole surface",
  );

  const runGeo = rawGeometry(solidBytes, "Run");
  const runBottom = runGeo instanceof rhino.Extrusion ? runGeo.profile3d(0, 0) : null;
  check(runGeo instanceof rhino.Extrusion && runBottom instanceof rhino.PolylineCurve && runBottom.pointCount === 5, "a corner on a straight run: an extrusion of 4 corners (5 points, closed), the run straightened");
  const runMesh = runGeo instanceof rhino.Extrusion ? runGeo.getMesh(rhino.MeshType.Any) : null;
  check(!!runMesh && runMesh.isClosed, "a corner on a straight run: its render mesh closed, the sliver kept");

  const roofMesh = rawGeometry(solidBytes, "Roof");
  check(
    roofMesh instanceof rhino.Mesh && roofMesh.faces().quadCount === 2 && roofMesh.faces().triangleCount === 0 && roofMesh.vertices().count === 8,
    "a gable roof: a mesh of 2 quads, the ridge's corners split (8 vertices)",
  );
  const stripMesh = rawGeometry(solidBytes, "Strip");
  check(
    stripMesh instanceof rhino.Mesh && stripMesh.faces().quadCount === 2 && stripMesh.vertices().count === 6 && stripMesh.normals().count === 6,
    "a strip folded by 10°: 2 quads sharing the fold's corners and their normals (6 vertices)",
  );
  const rings = shapesOf(parse3dm(solidBytes, rhino)).map((x) => x.shape).filter((x) => x.kind === "polyline" || x.kind === "polygon");
  check(
    rings.length === 2 && rings.every((x) => (x.kind === "polygon" || x.kind === "polyline") && x.points.length >= 4 && x.points.length <= 5),
    `a fill's outline round a hole: its two rings, without the cut (${rings.map((x) => ("points" in x ? x.points.length : 0)).join(", ")} points)`,
  );
}

{
  // flat pieces: a lawn round a pond (the ring between them in two triangles a side), a path whose strip folds over
  // itself, two pads in one piece, a ceiling facing down and a roof plane at 30°
  const lawn: number[] = [];
  const outer = [[0, 0], [10000, 0], [10000, 10000], [0, 10000]];
  const pond = [[4000, 4000], [6000, 4000], [6000, 6000], [4000, 6000]];
  for (let k = 0; k < 4; k++) {
    const [o0, o1, i0, i1] = [outer[k], outer[(k + 1) % 4], pond[k], pond[(k + 1) % 4]];
    lawn.push(...[o0, o1, i1, o0, i1, i0].flatMap(([x, y]) => [x, y, 200]));
  }
  const square = (x: number, y: number, z: number, size: number, down = false): number[] => {
    const [a, b, c, d] = [[x, y], [x + size, y], [x + size, y + size], [x, y + size]].map(([px, py]) => [px, py, z]);
    return down ? [...a, ...c, ...b, ...a, ...d, ...c] : [...a, ...b, ...c, ...a, ...c, ...d];
  };
  // the square and a triangle over its corner: their union is 1,375,000 mm²
  const path = [...square(0, 0, 300, 1000), ...[500, 500, 300, 1500, 500, 300, 1500, 1500, 300]];
  const c30 = Math.cos(Math.PI / 6);
  const s30 = Math.sin(Math.PI / 6);
  const slope = [0, 0, 0, 4000, 0, 0, 4000, 3000 * c30, 3000 * s30, 0, 0, 0, 4000, 3000 * c30, 3000 * s30, 0, 3000 * c30, 3000 * s30];
  const piece = (triangles: number[]) => [{ color: "#3a8f3a", opacity: 1, triangles: new Float32Array(triangles) }];
  const flats: Model3D = {
    layers: [
      {
        id: "g",
        name: "Ground",
        elevation: 0,
        objects: [
          { id: "lawn", name: "Lawn", className: "None", pieces: piece(lawn) },
          { id: "path", name: "Path", className: "None", pieces: piece(path) },
          { id: "pads", name: "Pads", className: "None", pieces: piece([...square(0, 0, 0, 1000), ...square(3000, 0, 0, 1000)]) },
          { id: "ceiling", name: "Ceiling", className: "None", pieces: piece(square(0, 0, 3000, 2000, true)) },
          { id: "slope", name: "Slope", className: "None", pieces: piece(slope) },
        ],
      },
    ],
  };
  const flatBytes = export3dm(flats, [], new Map([["g", "Ground"]]), rhino);
  const read = parse3dm(flatBytes, rhino);
  /** Every object's geometry named `name`. */
  const named = (name: string): unknown[] => {
    const f = rhino.File3dm.fromByteArray(flatBytes);
    const out: unknown[] = [];
    for (let i = 0; i < f.objects().count; i++) if (f.objects().get(i).attributes().name === name) out.push(f.objects().get(i).geometry());
    return out;
  };
  /** The way a Brep's first face faces: its surface's normal, turned when the face is reversed. */
  const facing = (b: unknown): number[] | null => {
    if (!(b instanceof rhino.Brep)) return null;
    const face = b.faces().get(0) as unknown as { domain(d: number): number[]; normalAt(u: number, v: number): number[]; orientationIsReversed: boolean };
    const [u0, u1] = face.domain(0);
    const [v0, v1] = face.domain(1);
    const n = face.normalAt((u0 + u1) / 2, (v0 + v1) / 2);
    return face.orientationIsReversed ? n.map((x) => -x) : n;
  };
  const faces = (b: unknown): number => (b instanceof rhino.Brep ? b.faces().count : 0);
  const area = (name: string): number => partNamed(read, name).reduce((s, p) => s + facesOf(p).reduce((a, f) => a + faceArea(f), 0), 0);
  const meshed = (b: unknown): boolean => {
    if (!(b instanceof rhino.Brep)) return false;
    const m = (b.faces().get(0) as unknown as { getMesh(t: unknown): Mesh | null }).getMesh(rhino.MeshType.Any);
    return !!m && m.normals().count === m.vertices().count;
  };

  const [lawnGeo] = named("Lawn");
  const up = facing(lawnGeo);
  check(lawnGeo instanceof rhino.Brep && faces(lawnGeo) === 1 && lawnGeo.edges().count === 8 && lawnGeo.isValid, "a lawn round a pond: one planar face, its outline and the pond's (an edge a side), valid");
  check(!!up && near(up[2], 1) && meshed(lawnGeo), "a lawn round a pond: facing up, its render mesh with normals");
  check(near(area("Lawn"), 10000 * 10000 - 2000 * 2000, 1), `a lawn round a pond: reads back as its area less the pond's (${area("Lawn")})`);

  const [pathGeo] = named("Path");
  check(pathGeo instanceof rhino.Brep && faces(pathGeo) === 1 && pathGeo.edges().count === 1 && pathGeo.isValid, "a path folding over itself: one planar face, the outline of the union one edge");
  check(near(area("Path"), 1375000, 1), `a path folding over itself: reads back as the union's area (${area("Path")})`);

  const pads = named("Pads");
  check(pads.length === 2 && pads.every((b) => faces(b) === 1), "two pads in one piece: two planar surfaces, both named after it");

  const down = facing(named("Ceiling")[0]);
  check(!!down && near(down[2], -1), "a ceiling: a planar surface facing down, as its triangles do");

  const tilted = facing(named("Slope")[0]);
  check(!!tilted && near(tilted[1], -s30) && near(tilted[2], c30), "a roof plane at 30°: a planar surface facing up the slope's way");
  check(near(area("Slope"), 4000 * 3000, 1), `a roof plane at 30°: reads back at its area (${area("Slope")})`);
}

// ---- units ------------------------------------------------------------------------------------------------

/** A file in the given unit system: one triangle (its corners in file units) and one line from `from` to `to`. */
function unitFile(units: UnitSystem, triangle: number[][], from: number[], to: number[]): Uint8Array {
  const f = new rhino.File3dm();
  f.settings().modelUnitSystem = units;
  const m = meshOf([triangle]);
  f.objects().addMesh(m, attrs({ name: "Tri" }));
  f.objects().addLine(from, to, attrs({}));
  return f.toByteArray();
}

/** The first shape's end point b, when it is a line. */
function lineEnd(out: MeshFile): Pt | undefined {
  const s = shapesOf(out)[0]?.shape;
  return s?.kind === "line" ? s.b : undefined;
}

const metres = parse3dm(unitFile(rhino.UnitSystem.Meters, [[1, 0, 0], [3, 0, 0], [1, 2, 0]], [0, 0, 0], [1, 0, 0]), rhino);
check(metres.frame?.mm === 1000, "metres: frame is 1000 mm a unit");
check(sameTriangles(facesOf(partsOf(metres)[0]), tri([1, 0, 0], [3, 0, 0], [1, 2, 0])), "metres: the triangle's corners stay in file units");
check(nearPt(lineEnd(metres), 1000, 0), "metres: the 1 m line is 1000 mm long in plan");

const inches = parse3dm(unitFile(rhino.UnitSystem.Inches, [[1, 1, 1], [11, 1, 1], [1, 11, 1]], [0, 0, 0], [10, 0, 0]), rhino);
check(inches.frame !== undefined && near(inches.frame.mm, 25.4, 1e-9), "inches: frame is 25.4 mm a unit");
check(sameTriangles(facesOf(partsOf(inches)[0]), tri([1, 1, 1], [11, 1, 1], [1, 11, 1])), "inches: the triangle's corners stay in file units");
check(nearPt(lineEnd(inches), 254, 0), "inches: the 10 in line is 254 mm");

const none = parse3dm(unitFile(rhino.UnitSystem.None, [[0, 0, 0], [1, 0, 0], [0, 1, 0]], [0, 0, 0], [1, 0, 0]), rhino);
check(none.frame?.mm === 1, "no units: taken as millimetres");

// ---- Breps, extrusions and surfaces --------------------------------------------------------------------

/** A file holding one object, made by `add` from the file. */
function fileWith(add: (f: File3dm) => void): Uint8Array {
  const f = new rhino.File3dm();
  f.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;
  add(f);
  return f.toByteArray();
}

const boxBrep = () => rhino.Brep.createFromBoundingBox(new rhino.BoundingBox([0, 0, 0], [1, 1, 1]));

const bare = parse3dm(fileWith((f) => f.objects().addBrep(boxBrep(), attrs({ name: "Solid" }))), rhino);
check(partNamed(bare, "Solid").length === 0 && skipped(bare, SKIP_NO_MESH) === 1, "a Brep with no render mesh: counted, no part, no crash");

const partial = parse3dm(
  fileWith((f) => {
    const b = boxBrep();
    const face = b.faces().get(0);
    // rhino3dm's setMesh takes the mesh first, whatever its typings say
    (face as unknown as { setMesh(mesh: Mesh, type: unknown): boolean }).setMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), rhino.MeshType.Render);
    f.objects().addBrep(b, attrs({ name: "Partial" }));
  }),
  rhino,
);
check(partNamed(partial, "Partial").length === 1 && faceCount(partNamed(partial, "Partial")[0]) === 1, "a Brep with one face meshed: that face is a part");
check(skipped(partial, SKIP_NO_MESH) === 1, "a Brep with one face unmeshed: counted once");

const full = parse3dm(
  fileWith((f) => {
    const b = boxBrep();
    for (let i = 0; i < b.faces().count; i++) {
      const face = b.faces().get(i);
      (face as unknown as { setMesh(mesh: Mesh, type: unknown): boolean }).setMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), rhino.MeshType.Render);
    }
    f.objects().addBrep(b, attrs({ name: "Meshed" }));
  }),
  rhino,
);
check(
  partNamed(full, "Meshed").length === 1 && faceCount(partNamed(full, "Meshed")[0]) === 6 && skipped(full, SKIP_NO_MESH) === 0,
  "a Brep with every face meshed: six faces, nothing counted",
);

const extrusion = rhino.Extrusion.create(rhino.ArcCurve.createFromCircle(new rhino.Circle([0, 0, 0], 5)), 10, true);
check(!!extrusion && !extrusion.getMesh(rhino.MeshType.Any), "premise: a fresh extrusion has no render mesh");
const extBytes = fileWith((f) => f.objects().addExtrusion(extrusion, attrs({ name: "Cyl" })));
const ext = parse3dm(extBytes, rhino);
check(partNamed(ext, "Cyl").length === 0 && skipped(ext, SKIP_NO_MESH) === 1, "an extrusion with no render mesh: counted, no part");

// ---- breps without render meshes, meshed by OpenCascade ------------------------------------------------

/** The signed volume a part's faces close round, positive when they face outwards. */
function volumeOf(faces: readonly number[][]): number {
  let v = 0;
  for (const f of faces) {
    for (let k = 3; k + 5 < f.length; k += 3) {
      const [ax, ay, az] = f;
      const [bx, by, bz, cx, cy, cz] = f.slice(k, k + 6);
      v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    }
  }
  return v;
}

const mesher = bodyMesher(await loadOcct(), RHINO_MESHING);
const solidBox = partNamed(parse3dm(fileWith((f) => f.objects().addBrep(boxBrep(), attrs({ name: "Solid" }))), rhino, mesher), "Solid");
check(solidBox.length === 1 && facesOf(solidBox[0]).every((q) => q.length === 9) && near(volumeOf(facesOf(solidBox[0])), 1, 1e-6), `a Brep with no render mesh, meshed: triangles facing out round its volume (${solidBox[0] ? volumeOf(facesOf(solidBox[0])) : "no part"})`);

const partialMeshed = parse3dm(
  fileWith((f) => {
    const b = boxBrep();
    (b.faces().get(0) as unknown as { setMesh(mesh: Mesh, type: unknown): boolean }).setMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), rhino.MeshType.Render);
    f.objects().addBrep(b, attrs({ name: "Partial" }));
  }),
  rhino,
  mesher,
);
const partialPart = partNamed(partialMeshed, "Partial");
check(partialPart.length === 1 && faceCount(partialPart[0]) > 5 && samePts(facesOf(partialPart[0])[0], [0, 0, 0, 1, 0, 0, 0, 1, 0]) && skipped(partialMeshed, SKIP_NO_MESH) === 0, "a Brep with one face meshed: that face as saved, the other five meshed, one part");

const cyl = partNamed(parse3dm(extBytes, rhino, mesher), "Cyl");
check(cyl.length === 1 && near(volumeOf(facesOf(cyl[0])) / (Math.PI * 25 * 10), 1, 0.01), `an extrusion with no render mesh, meshed: a capped cylinder at its volume (${cyl[0] ? volumeOf(facesOf(cyl[0])).toFixed(1) : "no part"} of ${(Math.PI * 250).toFixed(1)})`);

const ballBytes = fileWith((f) => f.objects().addSurface(rhino.NurbsSurface.createFromSphere(new rhino.Sphere([0, 0, 0], 2)), attrs({ name: "Ball" })));
const ballNone = parse3dm(ballBytes, rhino);
check(partNamed(ballNone, "Ball").length === 0 && skipped(ballNone, SKIP_NO_MESH) === 1, "a surface on its own without a mesher: counted, no part");
const ball = partNamed(parse3dm(ballBytes, rhino, mesher), "Ball");
check(ball.length === 1 && near(Math.abs(volumeOf(facesOf(ball[0]))) / ((4 / 3) * Math.PI * 8), 1, 0.02), `a surface on its own (a sphere), meshed round its volume (${ball[0] ? volumeOf(facesOf(ball[0])).toFixed(2) : "no part"} of ${((4 / 3) * Math.PI * 8).toFixed(2)})`);

{
  // a block of a bare box, placed as it is and mirrored in x: both face outwards
  const bytes = fileWith((f) => {
    const idx = f.instanceDefinitions().add("Box", "", "", "", [0, 0, 0], [boxBrep()], [attrs({ name: "boxed" })]);
    const id = f.instanceDefinitions().get(idx).id;
    f.objects().addInstanceObject(instanceOf(id, rhino.Transform.translationXYZ(5, 0, 0)), new rhino.ObjectAttributes());
    f.objects().addInstanceObject(instanceOf(id, rhino.Transform.mirror([0, 0, 0], [1, 0, 0])), new rhino.ObjectAttributes());
  });
  const out = parse3dm(bytes, rhino, mesher);
  const boxed = partNamed(out, "boxed");
  check(boxed.length === 2 && boxed.every((p) => near(volumeOf(facesOf(p)), 1, 1e-6)), `a bare brep in a block, meshed: placed and mirrored, each facing out (${boxed.map((p) => volumeOf(facesOf(p)).toFixed(3))})`);
}

// ---- SubDs -----------------------------------------------------------------------------------------------

{
  // a cube's net, 2 across, each face counter-clockwise seen from outside
  const points = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
  const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const smooth = subdivide({ points, faces, creases: [], corners: new Set() }, 3);
  const v = volumeOf(smooth.faces.map((f) => f.flatMap((i) => [...smooth.points[i]])));
  check(smooth.faces.length === 6 * 64 && v > (4 / 3) * Math.PI * 0.5 && v < 8, `a cube's net, 3 levels: 384 quads facing out round a rounded volume inside the cube (${v.toFixed(3)})`);
  const edges: [number, number][] = [];
  for (const f of faces) for (let i = 0; i < 4; i++) if (f[i] < f[(i + 1) % 4]) edges.push([f[i], f[(i + 1) % 4]]);
  const sharp = subdivide({ points, faces, creases: edges, corners: new Set([0, 1, 2, 3, 4, 5, 6, 7]) }, 2);
  const vs = volumeOf(sharp.faces.map((f) => f.flatMap((i) => [...sharp.points[i]])));
  check(near(vs, 8, 1e-9), `a cube's net with every edge creased and every point a corner stays the cube (${vs})`);
  // one open quad: its border is a crease, and its corners (border points with no edge inside) stay put
  const open: SubDNet = { points: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]], faces: [[0, 1, 2, 3]], creases: [], corners: new Set() };
  const flat = subdivide(open, 2);
  check(samePts(flat.points.slice(0, 4).flat(), [0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0]) && flat.faces.length === 16, "an open net: its corners stay where they are, 16 quads at 2 levels");
  check(subdLevels(24 * 4, 24) === 3 && subdLevels(400_000, 100_000) === 0 && subdLevels(60_000, 15_000) === 1, "a net's levels: 3 for a small one, fewer as it grows");
}

{
  // a real Rhino SubD, written into a file and read back
  const subd = rhino.CommonObject.decode(SUBD_BLOB) as unknown as import("rhino3dm").SubD;
  // Rhino's own surface at each control point, to measure against
  const walk = (subd as unknown as { vertices(): { count: number; first(): { id: number; surfacePoint: number[] } | null; next(): { id: number; surfacePoint: number[] } | null } }).vertices();
  const limit: number[][] = [];
  let x = walk.first();
  for (let k = 0; k < walk.count && x; k++, x = walk.next()) limit.push([...x.surfacePoint]);
  const box = subd.getBoundingBox(true);
  const size = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
  const bytes = fileWith((f) => f.objects().add(subd, attrs({ name: "Blob" })));
  const read = parse3dm(bytes, rhino);
  const blob = partNamed(read, "Blob");
  check(blob.length === 1 && faceCount(blob[0]) === 24 * 64 && facesOf(blob[0]).every((q) => q.length === 12) && skipped(read, "subdivision surface") === 0, `a Rhino SubD: one part of 24 × 64 quads, nothing left out (${facesOfMaybe(blob[0]).length})`);
  check(!!blob[0] && volumeOf(facesOf(blob[0])) > 0, `a Rhino SubD: its quads face out (${blob[0] ? volumeOf(facesOf(blob[0])).toFixed(1) : "no part"})`);
  // the subdivided net's corners nearest each of Rhino's surface points: within half a per cent of its size
  const corners = facesOfMaybe(blob[0]).flatMap((q) => [q.slice(0, 3), q.slice(3, 6), q.slice(6, 9), q.slice(9, 12)]) ?? [];
  const worst = Math.max(...limit.map((p) => Math.min(...corners.map((c) => Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2])))));
  check(worst / size < 0.005, `a Rhino SubD: its points near Rhino's own surface (${((100 * worst) / size).toFixed(3)}% of its size at worst)`);
}

{
  // the mesher is asked for only by a file with breps that need it, once, before any is meshed
  const asked = (bytes: Uint8Array): number[] => {
    const steps = read3dm(bytes, rhino);
    const done: number[] = [];
    for (let step = steps.next(); !step.done; step = steps.next(step.value.meshing?.done === 0 ? mesher : undefined)) {
      if (step.value.meshing) done.push(step.value.meshing.done);
    }
    return done;
  };
  const meshed = fileWith((f) => {
    const b = boxBrep();
    for (let i = 0; i < b.faces().count; i++) (b.faces().get(i) as unknown as { setMesh(mesh: Mesh, type: unknown): boolean }).setMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), rhino.MeshType.Render);
    f.objects().addBrep(b, attrs({ name: "Meshed" }));
  });
  check(asked(meshed).length === 0, "a file whose breps all have render meshes never asks for a mesher");
  const two = fileWith((f) => {
    f.objects().addBrep(boxBrep(), attrs({ name: "A" }));
    f.objects().addBrep(boxBrep(), attrs({ name: "B" }));
  });
  check(asked(two).join() === "0,1", `two bare breps: the mesher asked for once, then each meshed in turn (${asked(two)})`);
}

// ---- symbols as blocks ----------------------------------------------------------------------------------

{
  const bytes = export3dm(SYMBOL_MODEL, [], new Map([["ground", "Ground"]]), rhino);
  const f = rhino.File3dm.fromByteArray(bytes);
  const defs = f.instanceDefinitions();
  const names = Array.from({ length: defs.count }, (_, i) => defs.get(i).name);
  check(names.join() === "Leg,Chair", `symbols: each definition written once as a block (${names})`);
  let refs = 0;
  for (let i = 0; i < f.objects().count; i++) {
    const o = f.objects().get(i);
    if (o.geometry() instanceof rhino.InstanceReference && !o.attributes().isInstanceDefinitionObject) refs++;
  }
  check(refs === 2, `symbols: the two Chairs written as block instances (${refs})`);
  checkSymbolTrip("3DM", parse3dm(bytes, rhino), check);
}

// ---- a site, in metres -----------------------------------------------------------------------------------

{
  // a model reaching past METRES_BEYOND_MM is written in metres, at 1 mm tolerance; a nearer one in millimetres
  const near0 = rhino.File3dm.fromByteArray(bytes).settings();
  check(near0.modelUnitSystem === rhino.UnitSystem.Millimeters && near(near0.modelAbsoluteTolerance, 0.001, 1e-12), "a building near the origin: millimetres, 0.001 mm");
  const far = METRES_BEYOND_MM + 50_000;
  const site: Model3D = {
    layers: [
      {
        id: "site",
        name: "Site",
        elevation: 0,
        objects: [
          { id: "b", name: "Building", className: "Buildings", pieces: [{ color: "#cccccc", opacity: 1, triangles: boxTriangles(far, 0, 2000, far + 10000, 8000, 8000) }] },
          { id: "p", name: "Pad", className: "Paths", pieces: [{ color: "#888888", opacity: 1, triangles: tri([-far, 0, 500], [-far + 4000, 0, 500], [-far, 3000, 500]) }] },
          // two triangles folded along their diagonal: a mesh
          { id: "g", name: "Ground", className: "Terrain", pieces: [{ color: "#9db57d", opacity: 1, triangles: new Float32Array([...tri([0, 0, 0], [far, 0, 1000], [0, far, 2000]), ...tri([far, 0, 1000], [far, far, 0], [0, far, 2000])]) }] },
        ],
      },
    ],
  };
  const lines: FlatObject[] = [
    { layerId: "site", className: "Terrain", z: 1500, color: "#000000", scale: 1, name: "1.50 m", shape: shape({ kind: "polyline", points: [{ x: 1000, y: 2000 }, { x: 30000, y: 40000 }, { x: 60000, y: 9000 }] }) },
    { layerId: "site", className: "Facilities", z: 0, color: "#000000", scale: 1, shape: shape({ kind: "arc", center: { x: 20000, y: -30000 }, rx: 5000, ry: 5000, startAngle: 0, sweepAngle: 360 }) },
    { layerId: "site", className: "Facilities", z: 0, color: "#000000", scale: 200, shape: shape({ kind: "text", anchor: { x: 20000, y: -30000 }, text: "Fountain", textSize: 12 * MM_PER_PT * 200 }) },
  ];
  check(reach(site, lines) === far + 10000 && reach(model, flat) < METRES_BEYOND_MM, `reach: the farthest coordinate (${reach(site, lines)})`);
  const siteBytes = export3dm(site, lines, new Map([["site", "Site"]]), rhino);
  const f = rhino.File3dm.fromByteArray(siteBytes);
  const settings = f.settings();
  check(settings.modelUnitSystem === rhino.UnitSystem.Meters && near(settings.modelAbsoluteTolerance, 0.001, 1e-12), "a site past 100 m: metres, 1 mm tolerance");
  const boxOf = (g: unknown): { min: number[]; max: number[] } | null => (g ? (g as { getBoundingBox(): { min: number[]; max: number[] } }).getBoundingBox() : null);
  const named = (name: string) => {
    for (let i = 0; i < f.objects().count; i++) if (f.objects().get(i).attributes().name === name) return f.objects().get(i).geometry();
    return null;
  };
  const building = named("Building");
  const bb = boxOf(building);
  check(
    building instanceof rhino.Extrusion && !!bb && samePts([...bb.min, ...bb.max], [far / 1000, 0, 2, far / 1000 + 10, 8, 8]),
    `a site: the building an extrusion in metres (${bb ? [...bb.min, ...bb.max].map((v) => +v.toFixed(3)) : "none"})`,
  );
  const pad = named("Pad");
  const pb = boxOf(pad);
  check(pad instanceof rhino.Brep && !!pb && samePts([...pb.min, ...pb.max], [-far / 1000, 0, 0.5, -far / 1000 + 4, 3, 0.5]), "a site: a flat piece a surface in metres");
  const ground = named("Ground");
  const gb = boxOf(ground);
  check(ground instanceof rhino.Mesh && !!gb && samePts([...gb.min, ...gb.max], [0, 0, 0, far / 1000, far / 1000, 2]), "a site: a mesh in metres");
  const contour = named("1.50 m");
  const pl = contour instanceof rhino.Curve ? (contour as unknown as { tryGetPolyline(): { count: number; get(i: number): number[] } }).tryGetPolyline() : null;
  check(!!pl && pl.count === 3 && samePts(pl.get(1), [30, 40, 1.5]), "a site: a named line at its own height, in metres");
  const read = parse3dm(siteBytes, rhino);
  check(read.frame?.mm === 1000, "a site: read back in metres");
  // a line through a corner at its level repeats the point: Rhino calls such a polyline bad, so the repeat goes
  const twice: FlatObject = { layerId: "site", className: "Terrain", z: 0, color: "#000000", scale: 1, name: "repeats",
    shape: shape({ kind: "polygon", closed: true, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 0 }] }) };
  const once = rhino.File3dm.fromByteArray(export3dm({ layers: [] }, [twice], new Map([["site", "Site"]]), rhino)).objects().get(0).geometry() as unknown as { isValid: boolean; pointCount: number };
  check(once.isValid && once.pointCount === 4, `a repeated point and a repeated closing point left out: a valid closed polyline of 3 corners (${once.pointCount} points)`);
  const circle = shapesOf(read).find((x) => x.shape.kind === "arc");
  check(!!circle, `a site: the circle comes back (${shapesOf(read).map((x) => x.shape.kind)})`);
  const text = shapesOf(read).find((x) => x.shape.kind === "text");
  check(!!text && text.points === 12, `a site: a text keeps its size in points (${text?.points})`);
  // blocks in a site: their geometry and where they go in metres
  const farLine: FlatObject = { layerId: "ground", className: "None", z: 0, color: "#000000", scale: 1, shape: shape({ kind: "line", points: [{ x: far, y: 0 }, { x: far + 1000, y: 0 }] }) };
  const symbolBytes = export3dm(SYMBOL_MODEL, [farLine], new Map([["ground", "Ground"]]), rhino);
  check(rhino.File3dm.fromByteArray(symbolBytes).settings().modelUnitSystem === rhino.UnitSystem.Meters, "symbols in a site: metres");
  checkSymbolTrip("3DM in metres", parse3dm(symbolBytes, rhino), check);
}

// ---- blocks --------------------------------------------------------------------------------------------

/** A block instance of definition `id`, through `xf`, as rhino3dm's InstanceReference takes it. */
function instanceOf(id: string, xf: Transform): InstanceReference {
  return new (rhino.InstanceReference as unknown as new (id: string, xf: Transform) => InstanceReference)(id, xf);
}

const blockFile = fileWith((f) => {
  const pin = new rhino.ObjectAttributes();
  pin.name = "member";
  pin.colorSource = rhino.ObjectColorSource.ColorFromParent;
  const pinIdx = f.instanceDefinitions().add("Pin", "", "", "", [0, 0, 0], [meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]])], [pin]);
  const pinDef = f.instanceDefinitions().get(pinIdx);
  const placed = instanceOf(pinDef.id, rhino.Transform.translationXYZ(100, 200, 0));
  const instance = new rhino.ObjectAttributes();
  instance.colorSource = rhino.ObjectColorSource.ColorFromObject;
  instance.objectColor = { r: 255, g: 136, b: 0, a: 255 };
  f.objects().addInstanceObject(placed, instance);

  // the same member, turned over by a mirror in x
  const mirrorIdx = f.instanceDefinitions().add("Mirror", "", "", "", [0, 0, 0], [meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]])], [attrs({ name: "member" })]);
  const mirrored = instanceOf(f.instanceDefinitions().get(mirrorIdx).id, rhino.Transform.mirror([0, 0, 0], [1, 0, 0]));
  f.objects().addInstanceObject(mirrored, new rhino.ObjectAttributes());
});
const blocks = parse3dm(blockFile, rhino);
const members = partNamed(blocks, "member");
check(members.length === 2, "blocks: each instance's member is a part (the definition itself is not drawn)");
const moved = members.find((p) => faceCount(p) === 1 && near(facesOf(p)[0][0], 100));
check(!!moved && samePts(facesOf(moved)[0], [100, 200, 0, 101, 200, 0, 100, 201, 0]), "blocks: the member is placed by its instance's transform");
check(
  !!moved && moved.color !== undefined && near(moved.color.r, 1) && near(moved.color.g, 136 / 255) && near(moved.color.b, 0),
  "blocks: the member takes its instance's colour",
);
const turned = members.find((p) => p !== moved);
check(!!turned && samePts(facesOf(turned)[0], [0, 1, 0, -1, 0, 0, 0, 0, 0]), "a mirrored block: mirrored in x, its faces turned over");

/** A file of `n` block definitions, each holding the next, the last holding a mesh; the top instance is the first. */
function chainFile(n: number): Uint8Array {
  return fileWith((f) => {
    const noAttrs = new rhino.ObjectAttributes();
    let inner: string | null = null;
    for (let i = n; i >= 1; i--) {
      const geometry = inner === null ? [meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]])] : [instanceOf(inner, rhino.Transform.identity())];
      const at = new rhino.ObjectAttributes();
      at.name = i === n ? "deep" : `level ${i}`;
      const idx = f.instanceDefinitions().add(`Level ${i}`, "", "", "", [0, 0, 0], geometry, [at]);
      inner = f.instanceDefinitions().get(idx).id;
    }
    f.objects().addInstanceObject(instanceOf(inner ?? "", rhino.Transform.identity()), noAttrs);
  });
}
const eight = parse3dm(chainFile(8), rhino);
check(partNamed(eight, "deep").length === 1 && skipped(eight, "nested block") === 0, "blocks eight deep: read");
const nine = parse3dm(chainFile(9), rhino);
check(partNamed(nine, "deep").length === 0 && skipped(nine, "nested block") === 1, "blocks nine deep: the innermost left out and counted");

// ---- hidden things, colours from layers and materials --------------------------------------------------

const hiddenFile = fileWith((f) => {
  const off = new rhino.Layer();
  off.name = "Off";
  off.visible = false;
  const offIdx = f.layers().add(off);
  const offId = f.layers().get(offIdx).id;
  const child = new rhino.Layer();
  child.name = "Child";
  child.parentLayerId = offId;
  const childIdx = f.layers().add(child);

  const red = new rhino.Layer();
  red.name = "Red";
  red.color = { r: 255, g: 0, b: 0, a: 255 };
  const redIdx = f.layers().add(red);

  f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), attrs({ name: "On Off", layerIndex: offIdx }));
  f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), attrs({ name: "On Child", layerIndex: childIdx }));
  const invisible = attrs({ name: "Invisible", layerIndex: redIdx });
  invisible.visible = false;
  f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), invisible);

  // coloured by its layer
  const byLayer = attrs({ name: "Layer coloured", layerIndex: redIdx });
  byLayer.colorSource = rhino.ObjectColorSource.ColorFromLayer;
  f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), byLayer);

  // coloured by a material
  const mat = new rhino.Material();
  (mat as unknown as { diffuseColor: unknown }).diffuseColor = { r: 0, g: 128, b: 255, a: 255 };
  f.materials().add(mat);
  const byMaterial = attrs({ name: "Material coloured", layerIndex: redIdx });
  byMaterial.colorSource = rhino.ObjectColorSource.ColorFromMaterial;
  byMaterial.materialSource = rhino.ObjectMaterialSource.MaterialFromObject;
  byMaterial.materialIndex = 0;
  f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), byMaterial);
});
const hidden = parse3dm(hiddenFile, rhino);
check(
  partNamed(hidden, "On Off")[0]?.tag === "Off" && partNamed(hidden, "On Child")[0]?.tag === "Off::Child" &&
    hidden.hiddenTags?.slice().sort().join() === "Off,Off::Child",
  `objects on a layer that is off, and on a child of one, come in on their layers, listed hidden (${hidden.hiddenTags})`,
);
check(partNamed(hidden, "Invisible")[0]?.tag === HIDDEN_TAG && Object.keys(hidden.skipped).length === 0, `an object hidden on its own comes in shown, tagged ${HIDDEN_TAG}`);
const byLayerPart = partNamed(hidden, "Layer coloured")[0];
check(!!byLayerPart && byLayerPart.color !== undefined && near(byLayerPart.color.r, 1) && near(byLayerPart.color.g, 0), "colour from layer: the layer's red");
check(!!byLayerPart && byLayerPart.tag === "Red", "layer path as tag: the layer's name");
const byMaterialPart = partNamed(hidden, "Material coloured")[0];
check(
  !!byMaterialPart && byMaterialPart.color !== undefined && near(byMaterialPart.color.b, 1) && near(byMaterialPart.color.g, 128 / 255, 1e-2),
  "colour from material: its diffuse blue",
);

// ---- how faces look: render materials, their images, and black as grey --------------------------------

/** A 1 × 1 PNG. */
const PIXEL = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
/** A basic render material whose colour image Rhino projects by the model's coordinates onto the sides of a box (projection mode 4). */
const BOXED_XML =
  '<material instance-name="Boxed brick" instance-id="11111111-2222-3333-4444-555555555555" type-id="BA51C000-BA51-C000-BA51-C0BA51C00000" ' +
  'plug-in-id="16592D58-4A2F-401D-BF5E-3B87741C1B1B" render-engine-id="99999999-9999-9999-9999-999999999999"><parameters-v8/><simulation/>' +
  '<texture child-slot-name="bitmap-texture" instance-name="Brick" instance-id="66666666-7777-8888-9999-000000000000" type-id="57E0ED08-1907-4529-B01B-0C4A242455FD" ' +
  'type-name="rcm-basic-texture" plug-in-id="16592D58-4A2F-401D-BF5E-3B87741C1B1B" render-engine-id="99999999-9999-9999-9999-999999999999">' +
  '<parameters-v8><parameter type="int" name="rdk-texture-projection-mode">4</parameter></parameters-v8>' +
  '<parameters><rdk-texture-projection-mode type="int">4</rdk-texture-projection-mode></parameters></texture></material>';
const looks = parse3dm(
  fileWith((f) => {
    // a layer of Rhino's default black, its render material a see-through green
    const plain = new rhino.Layer();
    plain.name = "Plain";
    const plainIdx = f.layers().add(plain);
    const green = new rhino.Material();
    green.name = "Glass";
    (green as unknown as { diffuseColor: unknown }).diffuseColor = { r: 0, g: 200, b: 0, a: 255 };
    green.transparency = 0.25;
    f.materials().add(green);
    // an image saved in the file, named by the material as it was on another computer
    const image = rhino.EmbeddedFile.fromByteArray(PIXEL as unknown as string);
    image.fileName = "/Users/someone/textures/Brick.png";
    f.embeddedFiles().add(image);
    const brick = new rhino.Material();
    brick.name = "Brick";
    (brick as unknown as { diffuseColor: unknown }).diffuseColor = { r: 0, g: 0, b: 0, a: 255 };
    const tex = new rhino.Texture();
    tex.fileName = "D:\\old\\Brick.png";
    brick.setBitmapTexture(tex);
    f.materials().add(brick);
    // a material whose image isn't in the file
    const lost = new rhino.Material();
    lost.name = "Lost";
    (lost as unknown as { diffuseColor: unknown }).diffuseColor = { r: 10, g: 20, b: 30, a: 255 };
    const gone = new rhino.Texture();
    gone.fileName = "/elsewhere/Lost.png";
    lost.setBitmapTexture(gone);
    f.materials().add(lost);

    f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), attrs({ name: "Black", layerIndex: plainIdx }));
    const red = attrs({ name: "Red display, green material", layerIndex: plainIdx, colour: { r: 255, g: 0, b: 0 } });
    red.materialSource = rhino.ObjectMaterialSource.MaterialFromObject;
    red.materialIndex = 0;
    f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), red);
    const quad = new rhino.Mesh();
    const v = quad.vertices();
    const uv = quad.textureCoordinates();
    for (const [x, y] of [[0, 0], [2000, 0], [2000, 1000], [0, 1000]]) {
      v.add(x, y, 0);
      uv.add(x / 2000, y / 1000);
    }
    quad.faces().addQuadFace(0, 1, 2, 3);
    const wall = attrs({ name: "Brick wall", layerIndex: plainIdx });
    wall.materialSource = rhino.ObjectMaterialSource.MaterialFromObject;
    wall.materialIndex = 1;
    f.objects().addMesh(quad, wall);
    const shed = attrs({ name: "Shed", layerIndex: plainIdx });
    shed.materialSource = rhino.ObjectMaterialSource.MaterialFromObject;
    shed.materialIndex = 2;
    f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), shed);
    f.objects().addLine([0, 0, 0], [1, 0, 0], attrs({ layerIndex: plainIdx }));
    // material from parent on an object in no block: Rhino gives it its layer's material
    const glazed = new rhino.Layer();
    glazed.name = "Glazed";
    glazed.renderMaterialIndex = 0;
    const glazedIdx = f.layers().add(glazed);
    const pane = attrs({ name: "Pane from parent", layerIndex: glazedIdx });
    pane.materialSource = rhino.ObjectMaterialSource.MaterialFromParent;
    f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), pane);
    // a layer with nothing on it, in its own colour
    const setout = new rhino.Layer();
    setout.name = "Setout";
    (setout as unknown as { color: unknown }).color = { r: 255, g: 0, b: 255, a: 255 };
    f.layers().add(setout);
    // Rhino's Default layer: its objects come in on None
    const dflt = new rhino.Layer();
    dflt.name = "Default";
    (dflt as unknown as { color: unknown }).color = { r: 0, g: 0, b: 0, a: 255 };
    f.objects().addMesh(meshOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]), attrs({ name: "On Default", layerIndex: f.layers().add(dflt) }));
    // an image Rhino projects by the model's own coordinates onto the sides of a box (Planar (WCS box)), repeating every 2 units
    const boxed = new rhino.RenderMaterial();
    boxed.setXML(BOXED_XML);
    f.renderContent().add(boxed);
    const projected = new rhino.Material();
    projected.name = "Boxed brick";
    const boxTex = new rhino.Texture();
    boxTex.fileName = "/elsewhere/Brick.png";
    boxTex.repeat = [0.5, 0.5];
    projected.setBitmapTexture(boxTex);
    projected.renderMaterialInstanceId = boxed.id;
    f.materials().add(projected);
    const boxedQuad = (name: string, corners: number[][]): void => {
      const m = new rhino.Mesh();
      for (const [x, y, z] of corners) m.vertices().add(x, y, z);
      m.faces().addQuadFace(0, 1, 2, 3);
      const a = attrs({ name, layerIndex: plainIdx });
      a.materialSource = rhino.ObjectMaterialSource.MaterialFromObject;
      a.materialIndex = 3;
      f.objects().addMesh(m, a);
    };
    // a wall facing front, 4 wide and 2 high, and a floor 2 by 4
    boxedQuad("Boxed front", [[10, 0, 0], [14, 0, 0], [14, 0, 2], [10, 0, 2]]);
    boxedQuad("Boxed floor", [[10, 4, 0], [12, 4, 0], [12, 8, 0], [10, 8, 0]]);
  }),
  rhino,
);
const look = (name: string) => partNamed(looks, name)[0];
const sameRgb = (c: { r: number; g: number; b: number } | undefined, r: number, g: number, b: number): boolean => !!c && near(c.r, r, 1e-3) && near(c.g, g, 1e-3) && near(c.b, b, 1e-3);
check(sameRgb(look("Black")?.color, RHINO_GREY.r, RHINO_GREY.g, RHINO_GREY.b), "a face of Rhino's default black: grey");
check(
  sameRgb(look("Red display, green material")?.color, 0, 200 / 255, 0) && near(look("Red display, green material")?.opacity ?? 1, 0.75),
  "a render material: its colour over the display colour, and its see-through",
);
const wall = look("Brick wall");
check(
  wall?.texture === 0 && looks.textures?.length === 1 && looks.textures[0].name === "Brick" && looks.textures[0].mime === "image/png" &&
    looks.textures[0].image.length === PIXEL.length && sameRgb(wall.color, RHINO_GREY.r, RHINO_GREY.g, RHINO_GREY.b),
  `an image saved in the file, found by its name: the part shows it, grey under it where its material is black (${wall?.texture}, ${looks.textures?.map((t) => t.name)})`,
);
check(
  uvsOfPart(wall)?.length === 1 && samePts(uvsOfPart(wall)![0], [0, 0, 1, 0, 1, 1, 0, 1]),
  `each corner's place on the image, from the mesh's texture coordinates (${JSON.stringify(uvsOfPart(wall))})`,
);
check(
  look("Shed")?.texture === undefined && sameRgb(look("Shed")?.color, 10 / 255, 20 / 255, 30 / 255) && skipped(looks, "texture image not saved in the file") === 1,
  "an image the file doesn't hold: the material's colour, and counted",
);
check(sameRgb(shapesOf(looks)[0]?.color, 0, 0, 0), "a line on a black layer stays black");
const boxedFront = look("Boxed front");
const boxedFloor = look("Boxed floor");
check(
  boxedFront?.texture === 0 && samePts(uvsOfPart(boxedFront)?.[0] ?? [], [0, 0, 2, 0, 2, 1, 0, 1]) && samePts(uvsOfPart(boxedFloor)?.[0] ?? [], [0, 0, 1, 0, 1, 2, 0, 2]),
  `an image Rhino projects onto the sides of a box: across and up the side each face faces, a repeat every 2 units, whole repeats taken off (${JSON.stringify(uvsOfPart(boxedFront))} ${JSON.stringify(uvsOfPart(boxedFloor))})`,
);
const tagRow = (name: string) => looks.tags?.find((t) => t.name === name);
check(!!look("On Default") && look("On Default")?.tag === undefined, `an object on Rhino's Default layer comes in on None (${look("On Default")?.tag})`);
check(
  looks.tags?.map((t) => t.name).join() === "Plain,Glazed,Setout" && sameRgb(tagRow("Plain")?.color, 0, 0, 0) && sameRgb(tagRow("Setout")?.color, 1, 0, 1),
  `every layer listed in the file's order with its colour, one with nothing on it too (${JSON.stringify(looks.tags)})`,
);
check(
  sameRgb(look("Pane from parent")?.color, 0, 200 / 255, 0) && near(look("Pane from parent")?.opacity ?? 1, 0.75),
  `material from parent on an object in no block: its layer's material (${JSON.stringify(look("Pane from parent")?.color)})`,
);

// ---- no face cap: a mesh of more faces than any limit used to be refused, and now comes in whole ----

const many: number[][][] = [];
for (let i = 0; i < 1_100_000; i++) many.push([[i, 0, 0], [i, 1, 0], [i, 0, 1]]);
const whole = parse3dm(fileWith((f) => f.objects().addMesh(meshOf(many), attrs({ name: "Many" }))), rhino);
const wholeFaces = whole.tree ? treeFaces(whole.tree) : whole.parts.reduce((n, p) => n + faceCount(p), 0);
check(wholeFaces === many.length, `a mesh of ${many.length} faces comes in whole (${wholeFaces})`);

// ---- not a 3DM file ------------------------------------------------------------------------------------

let refused = "";
try {
  parse3dm(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), rhino);
} catch (e) {
  refused = e instanceof Error ? e.message : String(e);
}
check(refused === "it isn't a Rhino 3DM file", "bytes that aren't a 3DM file are refused");

// ---- writing for an older Rhino: each version's archive number, and the model read back from it ----
{
  /** the archive number openNURBS gives each Rhino version's files */
  const ARCHIVE: Record<RhinoVersion, number> = { "2": 2, "3": 3, "4": 4, "5": 50, "6": 60, "7": 70, "8": 80 };
  const count = (o: MeshFile): { parts: number; faces: number; shapes: number } => {
    const parts = partsOf(o);
    return { parts: parts.length, faces: parts.reduce((n, p) => n + faceCount(p), 0), shapes: shapesOf(o).length };
  };
  const newest = count(parse3dm(bytes, rhino));
  check(RHINO_DEFAULT === RHINO_VERSIONS[RHINO_VERSIONS.length - 1], "the newest version is the one written when none is asked for");
  for (const version of RHINO_VERSIONS) {
    const old = export3dm(model, flat, layerNames, rhino, version);
    const file = rhino.File3dm.fromByteArray(old);
    check(file.archiveVersion === ARCHIVE[version], `Rhino ${version}: the file says archive ${ARCHIVE[version]} (${file.archiveVersion})`);
    const back = count(parse3dm(old, rhino));
    check(back.parts === newest.parts && back.shapes === newest.shapes, `Rhino ${version}: ${back.parts} parts and ${back.shapes} 2D objects read back (${newest.parts}, ${newest.shapes})`);
    // Rhino 4 and older have no extrusion object, so a prism goes as its mesh: the same solid, read back as triangles
    if (Number(version) >= 5) check(back.faces === newest.faces, `Rhino ${version}: ${back.faces} faces read back (${newest.faces})`);
    else check(back.faces >= newest.faces, `Rhino ${version}: no faces lost (${back.faces} for ${newest.faces}, prisms as meshes)`);
  }
  let refusedVersion = "";
  try {
    export3dm(model, flat, layerNames, rhino, "1" as RhinoVersion);
  } catch (e) {
    refusedVersion = e instanceof Error ? e.message : String(e);
  }
  check(refusedVersion === "Rodeo doesn't write Rhino 1 (it writes 2, 3, 4, 5, 6, 7, 8)", "a version Rhino can't be written in is refused");
}

// Hatch loops. A hatch record is built by hand, byte by byte, as openNURBS writes it: a plane at (100, 200), pattern 3,
// an outer polyline (a 10 mm square), an arc hole (radius 2 at (5, 5)) and a loop of a class the reader leaves out.
// readHatchRecords reads it back with the loops in plan.
{
  const enc = (bytes: ArrayBuffer): number[] => [...new Uint8Array(bytes)];
  const u32 = (n: number): number[] => {
    const d = new DataView(new ArrayBuffer(4));
    d.setUint32(0, n, true);
    return enc(d.buffer);
  };
  const i32 = (n: number): number[] => {
    const d = new DataView(new ArrayBuffer(4));
    d.setInt32(0, n, true);
    return enc(d.buffer);
  };
  const f64s = (ns: number[]): number[] => {
    const d = new DataView(new ArrayBuffer(8 * ns.length));
    ns.forEach((n, i) => d.setFloat64(8 * i, n, true));
    return enc(d.buffer);
  };
  const chunkOf = (code: number, body: number[]): number[] => [...u32(code), ...i32(body.length), ...body];
  // a class's data chunk carries the CRC bit (0x0002fffc), so its body ends in four checksum bytes
  const dataChunk = (body: number[]): number[] => chunkOf(0x2fffc, [...body, 0, 0, 0, 0]);
  const uuidBytes = (id: string): number[] => {
    const hex = id.replace(/-/g, "");
    const d = new DataView(new ArrayBuffer(16));
    d.setUint32(0, parseInt(hex.slice(0, 8), 16), true);
    d.setUint16(4, parseInt(hex.slice(8, 12), 16), true);
    d.setUint16(6, parseInt(hex.slice(12, 16), 16), true);
    for (let i = 0; i < 8; i++) d.setUint8(8 + i, parseInt(hex.slice(16 + 2 * i, 18 + 2 * i), 16));
    return enc(d.buffer);
  };
  const classRecord = (id: string, data: number[]): number[] => chunkOf(0x27ffa, [...chunkOf(0x27ffb, uuidBytes(id)), ...dataChunk(data)]);
  const HATCH = "0559733b-5332-49d1-a936-0532ac76ade5";
  const POLY = "4ed7d4e6-e947-11d3-bfe5-0010830122f0";
  const ARC = "cf33be2a-09b4-11d4-bffb-0010830122f0";
  const UNKNOWN = "00000000-0000-0000-0000-000000000000";
  const plane = (o: number[]): number[] => [...o, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0];
  const square = [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0];
  const polyData = [0x10, ...i32(4), ...f64s(square), ...i32(4), ...f64s([0, 1, 2, 3]), ...i32(2)];
  const arcData = [0x10, ...f64s([...plane([5, 5, 0]), 2, 0, 2 * Math.PI, 0, 2 * Math.PI]), ...i32(2)];
  const loops = [
    [0x11, ...i32(0), ...classRecord(POLY, polyData)],
    [0x11, ...i32(1), ...classRecord(ARC, arcData)],
    [0x11, ...i32(1), ...classRecord(UNKNOWN, [1, 2, 3, 4])],
  ];
  const hatchData = [0x12, ...f64s(plane([100, 200, 0])), ...f64s([1, 0]), ...i32(3), ...i32(loops.length), ...loops.flat(), ...f64s([0, 0])];
  const header = [...new TextEncoder().encode("3D Geometry File Format "), ...new TextEncoder().encode("4       ")];
  const file = Uint8Array.from([...header, ...chunkOf(0x10000013, chunkOf(0x20000070, classRecord(HATCH, hatchData)))]);
  const recs = readHatchRecords(file);
  check(recs.length === 1, "a hand-built hatch record reads back as one hatch");
  const rec = recs[0];
  check(rec !== undefined && rec.pattern === 3 && rec.skippedLoops === 1 && rec.loops.length === 2, "the hatch's pattern is 3, one loop of an unknown class is left out and two loops read");
  if (rec) {
    const [outer, hole] = rec.loops;
    const xs = outer.points.map((p) => p[0]);
    const ys = outer.points.map((p) => p[1]);
    check(outer.outer && near(Math.min(...xs), 100) && near(Math.max(...xs), 110) && near(Math.min(...ys), 200) && near(Math.max(...ys), 210), "the outer loop is the 10 mm square at the plane's origin (100, 200) in plan");
    const hx = hole.points.map((p) => p[0]);
    const hy = hole.points.map((p) => p[1]);
    check(!hole.outer && near(Math.min(...hx), 103, 0.01) && near(Math.max(...hx), 107, 0.01) && near(Math.min(...hy), 203, 0.01) && near(Math.max(...hy), 207, 0.01), "the arc hole is radius 2 about (105, 205), sampled every 5 degrees");
  }

  // Hatch pattern names: the pattern table's entries in order, each an ON_wString (its length, then UTF-16 with a zero).
  {
    const u32 = (n: number): number[] => [...new Uint8Array(Uint32Array.of(n).buffer)];
    const i32 = (n: number): number[] => [...new Uint8Array(Int32Array.of(n).buffer)];
    const wide = (t: string): number[] => {
      const units = [...t].map((c) => c.charCodeAt(0));
      units.push(0);
      return [...u32(units.length), ...units.flatMap((u) => [u & 0xff, u >> 8])];
    };
    const chunk = (code: number, body: number[]): number[] => [...u32(code), ...i32(body.length), ...body];
    const entry = (name: string): number[] => chunk(0x20008077, [...u32(0), ...wide(name), 0, 0, 0, 0]);
    const table = chunk(0x10000022, [...entry("Solid"), ...entry("Hatch1"), ...u32(0xffffffff), ...i32(0)]);
    const header = [...new TextEncoder().encode("3D Geometry File Format "), ...new TextEncoder().encode("4       ")];
    const names = readHatchPatternNames(Uint8Array.from([...header, ...table]));
    check(names.join("|") === "Solid|Hatch1", `pattern table: its entries read as their names in order (${names.join("|") || "none"})`);
    check(readHatchPatternNames(Uint8Array.from([...header])).length === 0, "pattern table: a file with none gives no names");
  }

  // Hatch pattern lines: a pattern record built by hand in both layouts (archive 60 on: 1.0 chunks with the attributes,
  // the lines in chunks of their own; before 60: a 1.2 record with each line inline), then the cut of its lines to a
  // hatch's loops (hatchStrokes), checked by the geometry it must make: line counts, their direction, dashes and holes.
  {
    const u32 = (n: number): number[] => [...new Uint8Array(Uint32Array.of(n).buffer)];
    const i32 = (n: number): number[] => [...new Uint8Array(Int32Array.of(n).buffer)];
    const i64 = (n: number): number[] => [...new Uint8Array(BigInt64Array.of(BigInt(n)).buffer)];
    const f64s = (ns: readonly number[]): number[] => [...new Uint8Array(Float64Array.from(ns).buffer)];
    const wide = (t: string): number[] => {
      const units = [...t].map((c) => c.charCodeAt(0));
      units.push(0);
      return [...u32(units.length), ...units.flatMap((u) => [u & 0xff, u >> 8])];
    };
    const withCrc = (body: number[]): number[] => [...body, 0, 0, 0, 0];
    const chunkW = (code: number, body: number[]): number[] => [...u32(code), ...i64(body.length), ...body];
    const chunkN = (code: number, body: number[]): number[] => [...u32(code), ...i32(body.length), ...body];
    const uuid0 = new Array(16).fill(0);
    const line = (a: number, base: number[], offset: number[], dashes: number[]): HatchPatternLine => ({ angle: a, base: [base[0], base[1]], offset: [offset[0], offset[1]], dashes });
    const ANON = 0x40008000;
    // archive 70: each line a 1.0 chunk (its version two ints), the lines chunk its count and the lines
    const lineW = (l: HatchPatternLine): number[] =>
      chunkW(ANON, withCrc([...i32(1), ...i32(0), ...f64s([l.angle, ...l.base, ...l.offset]), ...i32(l.dashes.length), ...f64s(l.dashes)]));
    const recordW = (index: number, name: string, fill: number, lines: HatchPatternLine[]): number[] => {
      const attr = chunkW(ANON, withCrc([...i32(1), ...i32(0), ...u32(13), ...uuid0, ...i32(index), ...wide(name)]));
      const linesChunk = chunkW(ANON, withCrc([...i32(lines.length), ...lines.flatMap(lineW)]));
      const pattern = chunkW(ANON, withCrc([...i32(1), ...i32(0), ...attr, ...i32(fill), ...wide(""), ...linesChunk]));
      const data = chunkW(0x2fffc, withCrc(pattern));
      const cls = chunkW(0x27ffa, [...chunkW(0x2fffb, withCrc(uuid0)), ...data]);
      return chunkW(0x20008077, withCrc(cls));
    };
    const header7 = [...new TextEncoder().encode("3D Geometry File Format "), ...new TextEncoder().encode("      70")];
    const tableW = chunkW(0x10000022, [
      ...recordW(0, "Solid", 0, []),
      ...recordW(5, "Grid", 1, [line(0, [0, 0], [0, 0.25], []), line(Math.PI / 2, [0.5, 0], [0, 0.25], [1, -1])]),
      ...u32(0xffffffff),
      ...i64(0),
    ]);
    const parsedW = readHatchPatterns(Uint8Array.from([...header7, ...tableW]));
    check(parsedW.length === 2 && parsedW[0].name === "Solid" && parsedW[0].fillType === 0 && parsedW[0].lines === null, "pattern lines (archive 7): a Solid entry is a solid fill with no lines");
    const grid = parsedW[1];
    check(grid?.index === 5 && grid.name === "Grid" && grid.fillType === 1 && grid.lines?.length === 2, "pattern lines (archive 7): Grid is index 5, a lines pattern of two lines");
    check(
      !!grid?.lines && near(grid.lines[1].angle, Math.PI / 2) && near(grid.lines[1].base[0], 0.5) && near(grid.lines[1].offset[1], 0.25) && grid.lines[1].dashes.join(",") === "1,-1" && grid.lines[0].dashes.length === 0,
      "pattern lines (archive 7): each line's angle, base, offset and dashes read as written",
    );
    // archive 4: a 1.2 record, each line inline (a version byte, then its fields, no chunk framing)
    const narrowLine = (l: HatchPatternLine): number[] => [0x11, ...f64s([l.angle, ...l.base, ...l.offset]), ...i32(l.dashes.length), ...f64s(l.dashes)];
    const wstr = (t: string): number[] => wide(t);
    const recordN = (index: number, name: string, fill: number, lines: HatchPatternLine[]): number[] => {
      const data = chunkN(0x2fffc, withCrc([0x12, ...i32(index), ...i32(fill), ...wstr(name), ...wstr(""), ...(fill === 1 ? [...i32(lines.length), ...lines.flatMap(narrowLine)] : []), ...uuid0]));
      const cls = chunkN(0x27ffa, [...chunkN(0x2fffb, withCrc(uuid0)), ...data]);
      return chunkN(0x20008077, withCrc(cls));
    };
    const header4 = [...new TextEncoder().encode("3D Geometry File Format "), ...new TextEncoder().encode("4       ")];
    const tableN = chunkN(0x10000022, [...recordN(2, "Squares", 1, [line(0, [0, 0], [0, 0.25], [0.25, -0.25]), line(Math.PI / 2, [0, 0], [0, 0.25], [0.25, -0.25])]), ...u32(0xffffffff), ...i32(0)]);
    const squares = readHatchPatterns(Uint8Array.from([...header4, ...tableN]))[0];
    check(squares?.index === 2 && squares.name === "Squares" && squares.lines?.length === 2 && squares.lines[1].dashes.join(",") === "0.25,-0.25", "pattern lines (archive 4): Squares is index 2, its two lines with their dashes");

    // the cut: a 10 mm square at (100, 200) with a 4 mm hole at (103, 203), and a horizontal family spaced 1 mm
    const sq = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const hatch = (scale: number, rotation: number): HatchRecord => ({
      origin: [100, 200, 0],
      pattern: 5,
      scale,
      rotation,
      basePoint: [0, 0],
      skippedLoops: 0,
      loops: [
        { outer: true, points: sq(100, 200, 110, 210) },
        { outer: false, points: sq(103, 203, 107, 207) },
      ],
    });
    const horizontal = (scale: number): ReturnType<typeof hatchStrokes> => hatchStrokes(hatch(scale, 0), [line(0, [0, 0], [0, 1], [])]);
    const h1 = horizontal(1);
    check(h1.tooFine === 0 && h1.segments.length >= 10 && h1.segments.length <= 24, `the cut: a horizontal family 1 mm apart over a 10 mm square gives its lines (${h1.segments.length} strokes)`);
    check(h1.segments.every(([a, b]) => near(a.y, b.y, 1e-6)), "the cut: a horizontal family's strokes are horizontal");
    check(h1.segments.every(([a, b]) => !(a.x > 103.01 && a.x < 106.99 && a.y > 203.01 && a.y < 206.99 && b.x > 103.01 && b.x < 106.99 && b.y > 203.01 && b.y < 206.99)), "the cut: no stroke runs through the hole, which stays open");
    const h2 = horizontal(2);
    check(h2.segments.length >= 4 && h2.segments.length < h1.segments.length, `the cut: a pattern scale of 2 spaces the lines twice as far (${h2.segments.length} strokes, was ${h1.segments.length})`);
    const turned = hatchStrokes(hatch(1, Math.PI / 2), [line(0, [0, 0], [0, 1], [])]);
    check(turned.segments.length > 0 && turned.segments.every(([a, b]) => near(a.x, b.x, 1e-6)), "the cut: a hatch rotated a quarter turn turns its horizontal family vertical");
    const dashed = hatchStrokes(hatch(1, 0), [line(0, [0, 0], [0, 1], [1, -1])]);
    check(dashed.segments.length > 0 && dashed.segments.every(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y) <= 1 + 1e-6), "the cut: dashes of 1 mm and gaps of 1 mm cut the strokes to 1 mm pieces");
    const fine = hatchStrokes(hatch(1, 0), [line(0, [0, 0], [0, 1e-6], [])]);
    check(fine.tooFine === 1 && fine.segments.length === 0, "the cut: a family too close to draw is left out and counted");
  }

  // Hatch fills: each outer loop is one ring, its holes joined to it by hidden bridge edges. The nonzero winding of the
  // ring is 1 inside the outer loop and 0 inside each hole, whichever way the hole is wound.
  {
    const sq = (x0: number, y0: number, x1: number, y1: number, ccw = true): [number, number][] => {
      const p: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      return ccw ? p : p.reverse();
    };
    const winding = (r: HatchRing, x: number, y: number): number => {
      let w = 0;
      const n = r.points.length;
      for (let i = 0; i < n; i++) {
        const a = r.points[i];
        const b = r.points[(i + 1) % n];
        const cross = (b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1]);
        if (a[1] <= y && b[1] > y && cross > 0) w++;
        else if (a[1] > y && b[1] <= y && cross < 0) w--;
      }
      return w;
    };
    const loop = (outer: boolean, points: [number, number][]) => ({ outer, points });
    const one = hatchRings([loop(true, sq(0, 0, 10, 10)), loop(false, sq(2, 2, 4, 4))]);
    check(one.length === 1 && one[0].outer && one[0].hidden.length === 2, "a hatch with one hole: one ring, with its two bridge edges hidden");
    check(one.length === 1 && winding(one[0], 1, 1) === 1 && winding(one[0], 3, 3) === 0 && winding(one[0], 8, 8) === 1 && winding(one[0], 12, 12) === 0, "a hole wound the same way as its outer is still left open (winding 0 inside it)");
    const cw = hatchRings([loop(true, sq(0, 0, 10, 10)), loop(false, sq(2, 2, 4, 4, false))]);
    check(cw.length === 1 && winding(cw[0], 3, 3) === 0 && winding(cw[0], 1, 1) === 1, "a hole already wound against its outer: the same winding");
    const two = hatchRings([loop(true, sq(0, 0, 10, 10)), loop(false, sq(2, 2, 4, 4)), loop(false, sq(6, 6, 8, 8, false))]);
    check(two.length === 1 && two[0].hidden.length === 4 && winding(two[0], 3, 3) === 0 && winding(two[0], 7, 7) === 0 && winding(two[0], 5, 5) === 1, "two holes in one outer: one ring with four hidden bridge edges, both holes open");
    const loose = hatchRings([loop(true, sq(0, 0, 10, 10)), loop(false, sq(20, 20, 22, 22))]);
    check(loose.length === 2 && loose[0].outer && !loose[1].outer && loose[1].hidden.length === 0, "a hole no outer loop holds is a ring of its own, an outline (not outer)");
    const plain = hatchRings([loop(true, sq(0, 0, 10, 10))]);
    check(plain.length === 1 && plain[0].hidden.length === 0 && plain[0].points.length === 4, "a hatch with no holes: its outer loop as it is");
  }

  // Open curves and fills: an open line, an open polyline and a closed polyline, as Rhino saves them. An open curve
  // gets no fill (null, an outline); a closed one keeps the drawing's own (no fill key at all).
  {
    const doc = new rhino.File3dm();
    doc.objects().addCurve(new rhino.LineCurve([0, 0, 0], [1000, 0, 0]), attrs({}));
    doc.objects().addCurve(new rhino.PolylineCurve([[0, 2000, 0], [1000, 2000, 0], [1000, 3000, 0]]), attrs({}));
    doc.objects().addCurve(new rhino.PolylineCurve([[0, 4000, 0], [1000, 4000, 0], [1000, 5000, 0], [0, 4000, 0]]), attrs({}));
    const sh = shapesOf(parse3dm(doc.toByteArray(), rhino));
    check(sh.length === 3, `open and closed curves: three shapes (got ${sh.length})`);
    const [ln, open, closed] = sh;
    check(ln?.fill === null && open?.fill === null && closed !== undefined && !("fill" in closed), "an open line and an open polyline get fill null; a closed polyline keeps the drawing's fill (no fill key)");
  }

  // Linked blocks: rhino3dm 8.35 can't create one, and no public file of the 180 in version-samples/3dm has one, so
  // the decision is checked on the update types rhino3dm names, with the file's own enum values (0 to 3).
  {
    const t = rhino.InstanceDefinitionUpdateType;
    const v = enumValue;
    const linkedTypes = [v(t.LinkedAndEmbedded), v(t.Linked)];
    check(v(t.Static) === 0 && v(t.Embedded) === 1 && v(t.LinkedAndEmbedded) === 2 && v(t.Linked) === 3, "rhino3dm's update types are 0 static, 1 embedded, 2 linked and embedded, 3 linked");
    check(linkedSourceOf(v(t.Linked), linkedTypes, "Doors/std door.3dm", 0) === "Doors/std door.3dm", "a linked block with no objects names its source file");
    check(linkedSourceOf(v(t.LinkedAndEmbedded), linkedTypes, "Doors/std door.3dm", 0) === "Doors/std door.3dm", "a linked and embedded block with no objects here names its file too");
    check(linkedSourceOf(v(t.Linked), linkedTypes, "Doors/std door.3dm", 4) === null, "a linked block whose objects are in the file is read from them, not named");
    check(linkedSourceOf(v(t.Embedded), linkedTypes, "Doors/std door.3dm", 0) === null, "an embedded block with no objects is not a linked one");
    check(linkedSourceOf(v(t.Static), linkedTypes, "", 0) === null, "a static block with no objects and no source is left out");
    check(linkedSourceOf(v(t.Linked), linkedTypes, "   ", 0) === null, "a linked block with a blank source name names no file");
    const warned = linkedWarnings(new Map([["Doors/std door.3dm", ["Door", "Door", "Window"]]]));
    check(warned.length === 1 && warned[0].includes('"Doors/std door.3dm", which is not in this file') && warned[0].includes("Door, Window") && warned[0].endsWith("they come in empty"), "two linked blocks needing one file give one warning that names the file and the blocks");
    check(linkedWarnings(new Map([["a.3dm", ["Door"]]]))[0].endsWith("so it comes in empty"), "a single linked block's warning says it comes in empty");
  }

  // Curves and points off the plane z = 0 come in as the tree's lines and points, with their heights in the file's units;
  // flat ones stay 2D shapes in plan. The inches file checks that its heights stay in its own units, as its shapes do not.
  {
    const f = new rhino.File3dm();
    f.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;
    f.objects().addLine([0, 0, 5], [10, 0, 5], attrs({ name: "Raised" }));
    f.objects().addLine([0, 0, 0], [1, 0, 0], attrs({ name: "Flat" }));
    f.objects().addPolyline([[0, 0, 0], [4, 0, 0], [4, 3, 2]], attrs({ name: "Bent" }));
    f.objects().addPoint([1, 2, 3], attrs({ name: "Up" }));
    f.objects().addPoint([1, 2, 0], attrs({ name: "Ground" }));
    const out = parse3dm(f.toByteArray(), rhino);
    const top = out.tree!.top;
    const lines = top.lines ?? [];
    check(lines.length === 2 && samePts(lines[0].points, [0, 0, 5, 10, 0, 5]) && samePts(lines[1].points, [0, 0, 0, 4, 0, 0, 4, 3, 2]), "a 3D line and a bent polyline come in as lines with their heights kept");
    check(lines.every((l) => l.closed === false), "an open 3D line and polyline are open lines");
    const flatShapes = shapesOf(out);
    check(flatShapes.some((x) => x.shape.kind === "line" && nearPt(x.shape.a, 0, 0) && nearPt(x.shape.b, 1, 0)), "the flat line is a 1 mm line in plan");
    check(!flatShapes.some((x) => x.shape.kind === "polyline" && x.shape.points.length === 3), "the bent polyline is not a shape in plan");
    const pts = top.points ?? [];
    check(pts.length === 1 && samePts(pts[0].at, [1, 2, 3]), "a point 3 mm up comes in as a 3D point");
    check(flatShapes.some((x) => x.shape.kind === "locus" && nearPt(x.shape.at, 1, 2)), "a point on the ground stays a locus in plan");
    const cloud = new rhino.PointCloud();
    cloud.addRangePointsColors([[0, 0, 0], [1, 2, 3], [-4, 5, 6]], [{ r: 255, g: 0, b: 0, a: 255 }, { r: 0, g: 255, b: 0, a: 255 }, { r: 10, g: 20, b: 30, a: 255 }]);
    const cf = new rhino.File3dm();
    cf.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;
    cf.objects().add(cloud, attrs({ name: "Cloud" }));
    const cloudOut = parse3dm(cf.toByteArray(), rhino);
    const one = cloudOut.tree!.top.clouds ?? [];
    check(one.length === 1 && one[0].xyz.length === 9 && samePts([...one[0].xyz.subarray(6)], [-4, 5, 6]) && skipped(cloudOut, "point cloud") === 0 && !cloudOut.tree!.top.points?.length, "a point cloud of three points comes in as one cloud of three points, none left out");
    check(one[0]?.name === "Cloud" && [...(one[0]?.rgb ?? [])].join() === "255,0,0,0,255,0,10,20,30", "the cloud keeps its name and its points' colours");
    const big = new rhino.PointCloud();
    big.addRangePoints(Array.from({ length: 250_000 }, (_, i) => [i, 0, 1]));
    const bf = new rhino.File3dm();
    bf.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;
    bf.objects().add(big, attrs({ name: "Scan" }));
    const bigOut = parse3dm(bf.toByteArray(), rhino);
    const kept = bigOut.tree!.top.clouds ?? [];
    check(kept.length === 1 && kept[0].xyz.length === 750_000 && samePts([...kept[0].xyz.subarray(3, 6)], [1, 0, 1]) && !(bigOut.warnings ?? []).some((w) => w.includes("kept 1 in")), "a 250,000-point cloud comes in whole, as one cloud");

    const inch = new rhino.File3dm();
    inch.settings().modelUnitSystem = rhino.UnitSystem.Inches;
    inch.objects().addLine([0, 0, 1], [10, 0, 1], attrs({ name: "Raised" }));
    const inchOut = parse3dm(inch.toByteArray(), rhino);
    check(inchOut.frame !== undefined && near(inchOut.frame.mm, 25.4, 1e-9) && samePts(inchOut.tree!.top.lines?.[0]?.points ?? [], [0, 0, 1, 10, 0, 1]), "an inch file's raised line keeps its heights in inches, the tree's units");
  }

  // Dimensions and leaders, built from known points (no file needed): a 8.81 linear dimension, a 12.98 ordinate, an R4.29
  // radius, a 90° angle and a two-line leader. Each must read its own number, with two arrowheads on a dimension line
  // and the text placed; the public V4 file (RHINO_SAMPLES, below) has the same four dimensions and must read the same.
  {
    const style = { arrow: 0.5, extensionOffset: 0.5, extensionExtension: 1, textHeight: 2, textGap: 0.5, leaderArrow: 0.5, landing: 2, hasLanding: true, fileMm: 1, displayMm: null, lengthFactor: 1 };
    const xy = { x: [1, 0] as [number, number], y: [0, 1] as [number, number] };
    const texts = (shapes: NewShape[]): string[] => shapes.flatMap((s) => (s.kind === "text" ? [s.text] : []));
    const arrows = (shapes: NewShape[]): number => shapes.filter((s) => s.kind === "polygon" && s.closed).length;
    const lin = linearShapes({ defpt1: { X: 0, Y: 0 }, defpt2: { X: 8.81, Y: 0 }, dimline: { X: 0, Y: -3 } }, xy, style, 1);
    check(texts(lin).join("|") === "8.81" && arrows(lin) === 2, "a linear dimension of 8.81 reads 8.81 with an arrowhead at each end");
    const ord = ordinateShapes({ basept: { X: 0, Y: 0 }, defpt: { X: 3, Y: 12.98 }, leaderpt: { X: 5, Y: 14 } } as AnnotationPoints, style, 1);
    check(texts(ord).join("|") === "12.98", "an ordinate dimension of 12.98 reads 12.98");
    const rad = radialShapes({ centerpt: { X: 0, Y: 0 }, radiuspt: { X: 4.29, Y: 0 }, textpt: { X: 6, Y: 2 } } as AnnotationPoints, style, 1);
    check(texts(rad).join("|") === "R4.29" && arrows(rad) === 1, "a radius of 4.29 reads R4.29 with one arrowhead on the circle");
    const ang = angularShapes({ centerpt: { X: 0, Y: 0 }, arrowpt1: { X: 10, Y: 0 }, arrowpt2: { X: 0, Y: 10 }, dimline: { X: 7, Y: 7 } } as AnnotationPoints, style, 1);
    check(texts(ang).join("|") === "90°", "a right angle reads 90°");
    const ld = leaderShapes([{ X: 0, Y: 0 }, { X: 5, Y: 5 }, { X: 10, Y: 5 }], "Note", style, 1);
    check(texts(ld).join("|") === "Note" && ld.some((s) => s.kind === "polyline" || s.kind === "line"), "a leader of two segments reads its text and has its line");
  }

  // Public files, when RHINO_SAMPLES names the folder of openNURBS examples (version-samples/3dm): V4's hatch is a
  // polyline, so its loops must match rhino3dm's bounding box exactly; V7's hatches are NURBS loops, which must lie
  // inside rhino3dm's box (its box is the control hull, which holds the curve).
  const dir = process.env.RHINO_SAMPLES;
  if (dir) {
    const boxesOf = (bytes: Uint8Array): { pattern: number; bb: number[] }[] => {
      const f3 = rhino.File3dm.fromByteArray(bytes);
      const objs = f3.objects();
      const out: { pattern: number; bb: number[] }[] = [];
      for (let i = 0; i < objs.count; i++) {
        const g = objs.get(i).geometry() as unknown as GeometryBase;
        if (g instanceof rhino.Hatch) {
          const bb = g.getBoundingBox(true);
          out.push({ pattern: g.patternIndex, bb: [bb.min[0], bb.max[0], bb.min[1], bb.max[1], bb.min[2], bb.max[2]] });
        }
      }
      return out;
    };
    const v4 = new Uint8Array(fs.readFileSync(`${dir}/V4/v4_example_file.3dm`));
    const v4box = boxesOf(v4);
    const v4rec = readHatchRecords(v4);
    check(v4box.length === 1 && v4rec.length === 1 && v4rec[0].pattern === v4box[0].pattern, "V4: its one hatch reads back with rhino3dm's pattern");
    const v4pts = v4rec[0].loops.flatMap((l) => l.points);
    const b4 = v4box[0].bb;
    check(
      v4pts.length > 0 &&
        near(Math.min(...v4pts.map((p) => p[0])), b4[0], 0.01) &&
        near(Math.max(...v4pts.map((p) => p[0])), b4[1], 0.01) &&
        near(Math.min(...v4pts.map((p) => p[1])), b4[2], 0.01) &&
        near(Math.max(...v4pts.map((p) => p[1])), b4[3], 0.01),
      "V4: the hatch loops' box is rhino3dm's box",
    );
    const v7 = new Uint8Array(fs.readFileSync(`${dir}/V7/v7_rhino_logo_annotations.3dm`));
    const v7box = boxesOf(v7);
    const v7rec = readHatchRecords(v7);
    check(v7box.length === 7 && v7rec.length === 7, "V7: all seven hatches read back, in the file's order");
    // the plane runs x along world x and y along world z, so a loop's (x, y) is rhino3dm's (x, z)
    const inside = v7rec.every((r, i) =>
      r.loops.flatMap((l) => l.points).every((p) => p[0] >= v7box[i].bb[0] - 0.05 && p[0] <= v7box[i].bb[1] + 0.05 && p[1] >= v7box[i].bb[4] - 0.05 && p[1] <= v7box[i].bb[5] + 0.05),
    );
    check(inside, "V7: every hatch loop lies in rhino3dm's box (x and z)");

    // the pattern table and the hatches' scale, rotation and base point against rhino3dm's own reads: the base point is
    // origin + x·(plane x axis) + y·(plane y axis) in rhino3dm, so the record's (x, y) must give rhino3dm's point
    const hatchesOf = (bytes: Uint8Array): { pattern: number; scale: number; rotation: number; base: number[]; origin: number[]; xa: number[]; ya: number[] }[] => {
      const f3 = rhino.File3dm.fromByteArray(bytes);
      const objs = f3.objects();
      const out: ReturnType<typeof hatchesOf> = [];
      for (let i = 0; i < objs.count; i++) {
        const g = objs.get(i).geometry() as unknown as Hatch;
        if (g instanceof rhino.Hatch) {
          const pl = g.plane as unknown as { origin: number[]; xAxis: number[]; yAxis: number[] };
          out.push({ pattern: g.patternIndex, scale: g.patternScale, rotation: g.patternRotation, base: [...g.basePoint], origin: [...pl.origin], xa: [...pl.xAxis], ya: [...pl.yAxis] });
        }
      }
      return out;
    };
    const v7pat = readHatchPatterns(v7);
    check(v7pat.map((p) => p.name).join("|") === "Solid|Hatch1|Hatch2|Hatch3|HatchDash|Grid|Grid60|Plus|Squares", "V7: its pattern table reads Solid, Hatch1 to 3, HatchDash, Grid, Grid60, Plus and Squares in order");
    check(v7pat.every((p) => p.fillType === (p.name === "Solid" ? 0 : 1) && (p.name === "Solid" || (p.lines?.length ?? 0) > 0)), "V7: each pattern's fill type is Solid or Lines, and every line pattern has its lines");
    const v7h = hatchesOf(v7);
    check(v7h.length === v7rec.length && v7h.every((h, i) => {
      const r = v7rec[i];
      const bx = r.basePoint[0];
      const by = r.basePoint[1];
      const want = [0, 1, 2].map((k) => h.origin[k] + bx * h.xa[k] + by * h.ya[k]);
      return h.pattern === r.pattern && near(h.scale, r.scale) && near(h.rotation, r.rotation) && samePts(h.base, want);
    }), "V7: every hatch's pattern, scale, rotation and base point match rhino3dm's");
    // the line patterns cut to their loops: every hatch of a lines pattern has strokes, and none is too fine to draw
    const cuts = v7rec.map((r) => {
      const def = v7pat.find((p) => p.index === r.pattern);
      return def?.lines ? hatchStrokes(r, def.lines) : null;
    });
    check(cuts.every((c) => c === null || (c.segments.length > 0 && c.tooFine === 0)), "V7: every hatch of a lines pattern comes in as strokes (none too fine)");
    const v4pat = readHatchPatterns(v4);
    check(v4pat.map((p) => `${p.name}:${p.lines?.length ?? "-"}`).join("|") === "Grid:2|Hatch1:1|Squares:2", "V4: its pattern table reads Grid (2 lines), Hatch1 (1) and Squares (2)");
    const v4cut = hatchStrokes(v4rec[0], v4pat.find((p) => p.index === v4rec[0].pattern)?.lines ?? []);
    check(v4cut.segments.length > 0 && v4cut.tooFine === 0, `V4: its Squares hatch comes in as ${v4cut.segments.length} strokes`);

    // plot weights: V8's caps and joins file has three polylines weighted 2 mm on the object (its text and the rest are the default pen)
    const weightsOf = (node: MeshTreeNode): number[] => [
      ...(node.shapes ?? []).flatMap((x) => (x.weight !== undefined ? [x.weight] : [])),
      ...node.groups.flatMap(weightsOf),
    ];
    const v8caps = parse3dm(new Uint8Array(fs.readFileSync(`${dir}/V8/v8_caps_and_joins.3dm`)), rhino);
    check(weightsOf(v8caps.tree!.top).join(",") === "2,2,2", `V8 caps and joins: its three polylines weighted 2 mm come in with that weight (got ${weightsOf(v8caps.tree!.top).join(",") || "none"})`);

    // Plot weights: an object's own weight, a layer's, and none (the default pen, Rhino's 0) come in as the shape's weight.
{
  const weighted = parse3dm(
    fileWith((f) => {
      const own = attrs({ name: "Own" });
      own.plotWeightSource = rhino.ObjectPlotWeightSource.PlotWeightFromObject;
      own.plotWeight = 0.5;
      f.objects().addLine([0, 0, 0], [10, 0, 0], own);
      const lay = new rhino.Layer();
      lay.name = "Thin";
      lay.plotWeight = 0.35;
      const li = f.layers().add(lay);
      const byLayer = attrs({ name: "ByLayer", layerIndex: li });
      byLayer.plotWeightSource = rhino.ObjectPlotWeightSource.PlotWeightFromLayer;
      f.objects().addLine([0, 5, 0], [10, 5, 0], byLayer);
      const dflt = attrs({ name: "Default" });
      dflt.plotWeightSource = rhino.ObjectPlotWeightSource.PlotWeightFromObject;
      dflt.plotWeight = 0;
      f.objects().addLine([0, 9, 0], [10, 9, 0], dflt);
    }),
    rhino,
  );
  const lines = (weighted.tree?.top.shapes ?? []).flatMap((x) => (x.shape.kind === "line" ? [{ y: x.shape.a.y, w: x.weight }] : []));
  const at = (y: number): number | undefined => lines.find((l) => near(l.y, y))?.w;
  check(at(0) === 0.5 && at(5) === 0.35 && at(9) === undefined, `plot weights: an object's own 0.5 mm, its layer's 0.35 mm, and the default pen left out (got ${at(0)}, ${at(5)}, ${at(9)})`);
}

// V4's example file has a linear 8.81, an ordinate 12.98, a radius R4.29 and a 90° angle; the whole reader must
    // put each of those texts in plan (counted from the tree's top and its groups, not from any symbol).
    const v4file = parse3dm(v4, rhino);
    const planTexts = (node: MeshTreeNode): string[] => [
      ...(node.shapes ?? []).flatMap((x) => (x.shape.kind === "text" ? [x.shape.text] : [])),
      ...node.groups.flatMap(planTexts),
    ];
    const got = planTexts(v4file.tree!.top);
    const want = ["8.81", "12.98", "R4.29", "90°"];
    check(want.every((w) => got.includes(w)), `V4: its dimensions read ${want.join(", ")} (got ${got.join(", ") || "none"})`);
    check(v4file.tree!.top.shapes?.some((x) => x.shape.kind === "polygon" && x.shape.closed) === true, "V4: dimension arrowheads come in as closed shapes");

    // Public files with raised geometry: V6's my_curves has four lines off z = 0 and V7's my_points two points off it.
    const v6 = parse3dm(new Uint8Array(fs.readFileSync(`${dir}/V6/my_curves.3dm`)), rhino);
    const v6lines = v6.tree!.top.lines ?? [];
    check(v6lines.length === 4 && v6lines.every((l) => l.points.some((z, i) => i % 3 === 2 && Math.abs(z) > 1e-9)), "V6 my_curves: its four 3D lines come in as lines with heights");
    const v7pt = parse3dm(new Uint8Array(fs.readFileSync(`${dir}/V7/v7_my_points.3dm`)), rhino);
    const v7pts = pointsIn(v7pt.tree!.top);
    check(v7pts.length === 2 && v7pts.every((p) => Math.abs(p.at[2]) > 1e-9) && cloudPointsIn(v7pt.tree!.top) === 3, "V7 my_points: its two raised points come in as 3D points and its cloud of three raised points as a cloud");
    // V8's selective clipping file has three point clouds of 92 points each, and three raised points; none are hidden
    const v8 = parse3dm(new Uint8Array(fs.readFileSync(`${dir}/V8/v8_selective_clipping.3dm`)), rhino);
    check(pointsIn(v8.tree!.top).length === 3 && cloudsIn(v8.tree!.top).length === 3 && cloudPointsIn(v8.tree!.top) === 3 * 92 && skipped(v8, "point cloud") === 0, "V8 selective clipping: its three point clouds (92 points each) and three points all come in");
    // joint_polyline_lap (openNURBS-style file from a public GitHub repository, MIT): its object linetype lookups used to trap
    // rhino3dm after the first deletion of a looked-up linetype, and the file failed to read. Now it reads, with the six
    // linetypes, and every object's lookup is answered (the "linetype not read" log line counts the ones that trapped).
    const jpl = parse3dm(new Uint8Array(fs.readFileSync(`${dir}/github-osi/60_gramaziokohler__joint_polyline_lap.3dm`)), rhino);
    check((jpl.linetypes ?? []).length === 6 && (jpl.shapes ?? []).length + (jpl.tree?.top.shapes ?? []).length > 0 && !(jpl.logged ?? {})["linetype not read (rhino3dm stopped on its lookup)"], "joint_polyline_lap: reads with its six linetypes and no object linetype lookup trapping");
    // its 28 polylines off the plane z = 0 come in as the tree's 3D lines, and each keeps its DashDot linetype and colour
    // its texts are in the model at their styles' annotation scale: "later_beam_origin" is 1 mm high at a scale of 5
    const texts: { text: string; height: number }[] = [];
    const walkTexts = (n: import("@rodeo.build/vwx/meshFile").MeshTreeNode): void => {
      for (const x of n.shapes ?? []) if (x.shape.kind === "text") texts.push({ text: x.shape.text, height: x.shape.height });
      n.groups.forEach(walkTexts);
    };
    if (jpl.tree) {
      walkTexts(jpl.tree.top);
      jpl.tree.symbols.forEach((x) => walkTexts(x.content));
    }
    for (const x of jpl.shapes ?? []) if (x.shape.kind === "text") texts.push({ text: x.shape.text, height: x.shape.height });
    const scaled = texts.find((t) => t.text === "later_beam_origin");
    check(!!scaled && near(scaled.height, 5), `joint_polyline_lap: a model text is its height times its style's annotation scale (got ${scaled?.height})`);
    const lines3d: import("@rodeo.build/format").MeshLine[] = [];
    const walkLines = (n: import("@rodeo.build/vwx/meshFile").MeshTreeNode): void => {
      lines3d.push(...(n.lines ?? []));
      n.groups.forEach(walkLines);
    };
    if (jpl.tree) {
      walkLines(jpl.tree.top);
      jpl.tree.symbols.forEach((x) => walkLines(x.content));
    } else lines3d.push(...((jpl as { lines?: import("@rodeo.build/format").MeshLine[] }).lines ?? []));
    const dashed = lines3d.filter((l) => (l.lineType ?? l.printedLineType)?.name === "DashDot");
    check(lines3d.length === 28 && dashed.length === 28 && lines3d.every((l) => l.color), `joint_polyline_lap: its 28 3D polylines keep DashDot and their colour (${dashed.length} of ${lines3d.length} dashed)`);
  }
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
