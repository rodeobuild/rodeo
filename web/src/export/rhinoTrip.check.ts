// Checks the Rhino round trip (rhinoTrip.ts, export3dm's `over`) under Node, through the converter. Run from web/:
//   npx tsx src/export/rhinoTrip.check.ts
// A Rhino file is built in code: a meshed Brep box with a material, a meshed extrusion, meshes on two layers and
// one on a layer that is off, a red mesh, a NURBS curve, a point, a Brep Rodeo can't read (no render mesh), a
// block placed twice, a named view. Opened and written back unchanged, every object is the file's own, by its id,
// of its kind, and nothing is added. Then, in Rodeo, one mesh is deleted, one moved, one put in another class,
// one recoloured, the block placed a third time and a rectangle drawn: the deleted and moved ones leave the file
// (the moved one comes back where it went), the reclassed one keeps its id on the other layer, the recoloured one
// takes its colour from the object, the new placing refers to the file's block (no second definition), the
// rectangle is added, and everything else, the view and the material too, is as Rhino saved it. Written for
// Rhino 4, the file's extrusion goes as a polysurface. A file in metres is matched and written in metres. A
// twisted quad of a render mesh (a bow tie) is cut into both its triangles.

import rhino3dm from "rhino3dm";
import type { File3dm, Mesh, ObjectAttributes } from "rhino3dm";

/** rhino3dm's typings want an argument getBoundingBox doesn't take, and give a colour no channels. */
const boxOf = (g: unknown): { min: number[]; max: number[] } => (g as { getBoundingBox(): { min: number[]; max: number[] } }).getBoundingBox();
const rgbOf = (c: unknown): string => {
  const { r, g, b } = c as { r: number; g: number; b: number };
  return `${r},${g},${b}`;
};
import "../convert/node.ts";
import { readAny, writeAs } from "../convert/index.ts";
import { meshPieces } from "@rodeo.build/vwx/edit";
import { matchRhino, type RhinoPrint } from "@rodeo.build/rhino/rhinoTrip";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import type { HeadlessDrawing } from "../convert/types.ts";
import type { Rhino } from "@rodeo.build/rhino/read";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const rhino: Rhino = await rhino3dm();
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

// meshes handed to a face or an extrusion are its own from then on: kept referenced here so none is freed twice
const given: Mesh[] = [];

/** A mesh of quads, each four corners. */
function quads(faces: number[][][]): Mesh {
  const m = new rhino.Mesh();
  const v = m.vertices();
  for (const [a, b, c, d] of faces) m.faces().addQuadFace(v.add(a[0], a[1], a[2]), v.add(b[0], b[1], b[2]), v.add(c[0], c[1], c[2]), v.add(d[0], d[1], d[2]));
  m.normals().computeNormals();
  return m;
}

/** A box's six faces as quads. */
function boxFaces(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[][][] {
  return [
    [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
    [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]],
    [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]],
  ];
}

function attrs(name: string, layerIndex: number, more: (a: ObjectAttributes) => void = () => {}): ObjectAttributes {
  const a = new rhino.ObjectAttributes();
  a.name = name;
  a.layerIndex = layerIndex;
  more(a);
  return a;
}

/** The test file, its lengths in `unit` (millimetres, or metres at 1/1000), with the ids of its objects by name. */
function sourceFile(units: "mm" | "m"): { bytes: Uint8Array; ids: Map<string, string> } {
  const u = units === "m" ? 1 / 1000 : 1;
  const f: File3dm = new rhino.File3dm();
  f.settings().modelUnitSystem = units === "m" ? rhino.UnitSystem.Meters : rhino.UnitSystem.Millimeters;
  const layer = (name: string, visible = true): number => {
    const l = new rhino.Layer();
    l.name = name;
    l.visible = visible;
    return f.layers().add(l);
  };
  const walls = layer("Walls");
  layer("Glass");
  const off = layer("Off", false);
  const brick = new rhino.Material();
  brick.name = "Brick";
  f.materials().add(brick);
  const brickIndex = f.materials().count - 1;
  const view = new rhino.ViewInfo();
  view.name = "Kept view";
  f.views().add(view);
  const box = (x0: number, y0: number, x1: number, y1: number): number[][][] => boxFaces(x0 * u, y0 * u, 0, x1 * u, y1 * u, 1000 * u);
  const ids = new Map<string, string>();
  const keep = (name: string, id: string): void => void ids.set(name, id);

  // a Brep box, each face meshed as Rhino meshes it, with a material
  const brep = rhino.Brep.createFromBoundingBox(new rhino.BoundingBox([0, 0, 0], [1000 * u, 1000 * u, 1000 * u]));
  for (let i = 0; i < brep.faces().count; i++) {
    const face = brep.faces().get(i);
    const bb = boxOf(face);
    const [a, b] = [bb.min, bb.max];
    const flat = [0, 1, 2].find((k) => near(a[k], b[k]))!;
    const [p, q] = [0, 1, 2].filter((k) => k !== flat);
    const corner = (sp: number, sq: number): number[] => {
      const c = [a[0], a[1], a[2]];
      c[p] = sp ? b[p] : a[p];
      c[q] = sq ? b[q] : a[q];
      return c;
    };
    const m = quads([[corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]]);
    given.push(m);
    // rhino3dm's setMesh takes the mesh first, whatever its typings say
    (face as unknown as { setMesh(mesh: Mesh, type: unknown): boolean }).setMesh(m, rhino.MeshType.Render);
  }
  keep("Solid", f.objects().addBrep(brep, attrs("Solid", walls, (a) => {
    a.materialSource = rhino.ObjectMaterialSource.MaterialFromObject;
    a.materialIndex = brickIndex;
  })));

  // an extrusion with its render mesh
  const ext = rhino.Extrusion.create(new rhino.PolylineCurve([[2000 * u, 0, 0], [2500 * u, 0, 0], [2500 * u, 500 * u, 0], [2000 * u, 500 * u, 0], [2000 * u, 0, 0]] as never), 1000 * u, true);
  const extMesh = quads(boxFaces(2000 * u, 0, 0, 2500 * u, 500 * u, 1000 * u));
  given.push(extMesh);
  (ext as unknown as { setMesh(mesh: Mesh, type: unknown): boolean }).setMesh(extMesh, rhino.MeshType.Render);
  keep("Tube", f.objects().addExtrusion(ext, attrs("Tube", walls)));

  keep("Gone", f.objects().addMesh(quads(box(4000, 0, 4500, 500)), attrs("Gone", walls)));
  keep("Moved", f.objects().addMesh(quads(box(5000, 0, 5500, 500)), attrs("Moved", walls)));
  keep("Reclassed", f.objects().addMesh(quads(box(6000, 0, 6500, 500)), attrs("Reclassed", walls)));
  keep("Recoloured", f.objects().addMesh(quads(box(7000, 0, 7500, 500)), attrs("Recoloured", walls, (a) => {
    a.colorSource = rhino.ObjectColorSource.ColorFromObject;
    a.objectColor = { r: 255, g: 0, b: 0, a: 255 };
  })));
  keep("Off", f.objects().addMesh(quads(box(8000, 0, 8500, 500)), attrs("Off", off)));
  keep("Curve", f.objects().addCurve(rhino.NurbsCurve.create(false, 3, [[0, 2000 * u, 0], [700 * u, 2600 * u, 0], [1500 * u, 1900 * u, 0], [2300 * u, 2500 * u, 0]]), attrs("Curve", walls)));
  keep("Point", f.objects().addPoint([3000 * u, 2000 * u, 0], attrs("Point", walls)));
  keep("Unread", f.objects().addBrep(rhino.Brep.createFromBoundingBox(new rhino.BoundingBox([9000 * u, 0, 0], [9500 * u, 500 * u, 500 * u])), attrs("Unread", walls)));

  // a block of a box, placed twice
  const part = quads(boxFaces(0, 0, 0, 300 * u, 300 * u, 450 * u));
  const blockIndex = f.instanceDefinitions().add("Stool", "", "", "", [0, 0, 0], [part], [attrs("Stool part", walls)]);
  const block = f.instanceDefinitions().get(blockIndex).id;
  for (const [name, x] of [["Stool 1", 0], ["Stool 2", 1000]] as const) {
    const ref = new (rhino.InstanceReference as unknown as new (id: string, xf: unknown) => unknown)(block, rhino.Transform.translationXYZ(x * u, 4000 * u, 0));
    keep(name, f.objects().addInstanceObject(ref as never, attrs(name, walls)));
  }
  return { bytes: f.toByteArray(), ids };
}

/** What a written file holds: each object by id (its kind, layer, colour, material and box), its blocks, views and materials. */
function contents(bytes: Uint8Array) {
  const f = rhino.File3dm.fromByteArray(bytes);
  const objects = new Map<string, { kind: string; layer: string; color: string; colorFromObject: boolean; material: number; box: number[]; block?: string }>();
  const t = f.objects();
  for (let i = 0; i < t.count; i++) {
    const o = t.get(i);
    const a = o.attributes();
    const g = o.geometry();
    const bb = boxOf(g);
    objects.set(a.id, {
      kind: g.constructor.name,
      layer: f.layers().get(a.layerIndex)?.fullPath ?? "",
      color: rgbOf(a.objectColor),
      colorFromObject: a.colorSource === rhino.ObjectColorSource.ColorFromObject,
      material: a.materialIndex,
      box: [...bb.min, ...bb.max],
      ...(g instanceof rhino.InstanceReference ? { block: (g as unknown as { parentIdefId: string }).parentIdefId } : {}),
    });
  }
  const views: string[] = [];
  for (let i = 0; i < f.views().count; i++) views.push(f.views().get(i).name);
  const blocks: string[] = [];
  for (let i = 0; i < f.instanceDefinitions().count; i++) blocks.push(f.instanceDefinitions().get(i).id);
  return { objects, views, blocks, materials: f.materials().count, units: f.settings().modelUnitSystem };
}

const named = (d: HeadlessDrawing, name: string): string => {
  const doc = d.session.doc;
  for (const l of doc.layers()) for (const o of doc.objects(l.id)) if (o.name === name) return o.id;
  throw new Error(`no object is named ${name}`);
};

// ---- written back unchanged ---------------------------------------------------------------------------------

const source = sourceFile("mm");
const before = contents(source.bytes);
{
  const d = await readAny(source.bytes, "trip.3dm");
  check(!!d.rhino, "a Rhino file read by the converter keeps its bytes and its objects' prints");
  const out = contents((await writeAs(d, "3dm")).bytes);
  const lost = [...before.objects.keys()].filter((id) => !out.objects.has(id));
  check(lost.length === 0, `written back unchanged: every object of the file is there by its id (${lost.length} lost)`);
  check(out.objects.size === before.objects.size, `and nothing is added (${out.objects.size} objects for ${before.objects.size})`);
  check([...before.objects].every(([id, o]) => out.objects.get(id)?.kind === o.kind), "each is still the kind Rhino saved (Brep, extrusion, NURBS curve, point, block placing)");
  check(out.blocks.length === 1 && out.views.includes("Kept view") && out.materials === before.materials, "the block, the named view and the material are the file's own");
}

// ---- changed in Rodeo ---------------------------------------------------------------------------------------

{
  const d = await readAny(source.bytes, "trip.3dm");
  const s = d.session;
  const doc = s.doc;
  const layerId = doc.layers().find((l) => l.kind === "design")!.id;
  s.deleteObjects([named(d, "Gone")]);
  s.moveObjects([named(d, "Moved")], 0, 2000);
  const glass = doc.classes().find((c) => c.name === "Glass")?.index;
  check(glass !== undefined, "premise: the file's layers came in as classes");
  s.setObjectClass([named(d, "Reclassed")], glass!);
  const [blue] = s.addColors(["#0000ff"]);
  s.setAttributes([named(d, "Recoloured")], { fillPattern: 1, fillFore: blue, fillBack: blue });
  const stool = doc.symbolDefs().find((x) => x.name === "Stool");
  check(!!stool, "premise: the block came in as a symbol");
  s.insertSymbol(layerId, stool!.index, { x: 2000, y: 4000 });
  s.addObject(layerId, { kind: "rect", x0: 0, y0: 6000, x1: 800, y1: 6500 });

  const out = contents((await writeAs(d, "3dm")).bytes);
  const id = (name: string): string => source.ids.get(name)!;
  check(!out.objects.has(id("Gone")), "a mesh deleted in Rodeo leaves the file");
  check(!out.objects.has(id("Moved")), "a mesh moved in Rodeo leaves the file as it was…");
  const fresh = [...out.objects].filter(([k]) => !before.objects.has(k)).map(([, o]) => o);
  // a box is an upright prism, which Rodeo writes as an extrusion
  check(fresh.some((o) => o.kind === "Extrusion" && near(o.box[0], 5000, 1e-3) && near(o.box[1], 2000, 1e-3) && near(o.box[4], 2500, 1e-3)), "…and comes back where it was moved to");
  check(out.objects.get(id("Reclassed"))?.layer === "Glass", `a mesh put in another class keeps its id, on that class's layer (${out.objects.get(id("Reclassed"))?.layer})`);
  const recoloured = out.objects.get(id("Recoloured"));
  check(!!recoloured && recoloured.colorFromObject && recoloured.color === "0,0,255", `a recoloured mesh keeps its id and takes its colour from the object (${recoloured?.color})`);
  const placings = [...out.objects.values()].filter((o) => o.kind === "InstanceReference");
  check(out.blocks.length === 1 && placings.length === 3 && placings.every((o) => o.block === out.blocks[0]), `the symbol placed again in Rodeo places the file's block, no second definition (${out.blocks.length} blocks, ${placings.length} placings)`);
  check(out.objects.has(id("Stool 1")) && out.objects.has(id("Stool 2")), "the block's own placings are the file's");
  check(fresh.some((o) => /Curve/.test(o.kind) && near(o.box[0], 0, 1e-3) && near(o.box[1], 6000, 1e-3) && near(o.box[3], 800, 1e-3)), "a rectangle drawn in Rodeo is added");
  for (const name of ["Solid", "Tube", "Off", "Curve", "Point", "Unread"]) {
    const was = before.objects.get(id(name))!;
    const now = out.objects.get(id(name));
    check(!!now && now.kind === was.kind && now.layer === was.layer && now.material === was.material, `${name}: kept as Rhino saved it (${now?.kind ?? "gone"} on ${now?.layer ?? "-"})`);
  }
  check(out.views.includes("Kept view") && out.materials === before.materials, "the named view and the material stay");

  // Rhino 4 has no extrusions: the file's own goes as a polysurface
  const old = contents((await writeAs(d, "3dm", { version: "4" })).bytes);
  check(old.objects.get(id("Tube"))?.kind === "Brep" && ![...old.objects.values()].some((o) => o.kind === "Extrusion"), `for Rhino 4 the file's extrusion is a polysurface with its id (${old.objects.get(id("Tube"))?.kind})`);
}

// ---- a file in metres ---------------------------------------------------------------------------------------

{
  const metres = sourceFile("m");
  const d = await readAny(metres.bytes, "metres.3dm");
  d.session.moveObjects([named(d, "Moved")], 0, 2000);
  const out = contents((await writeAs(d, "3dm")).bytes);
  const id = (name: string): string => metres.ids.get(name)!;
  check(out.units === rhino.UnitSystem.Meters, "a file in metres is written in metres");
  check(["Solid", "Tube", "Gone", "Reclassed", "Curve", "Point", "Stool 1"].every((n) => out.objects.has(id(n))), "its objects are matched at their metre coordinates");
  const theirs = new Set(contents(metres.bytes).objects.keys());
  const moved = [...out.objects].find(([k, o]) => !theirs.has(k) && o.kind === "Extrusion")?.[1];
  check(!out.objects.has(id("Moved")) && !!moved && near(moved.box[1], 2, 1e-6) && near(moved.box[4], 2.5, 1e-6), `the moved mesh goes back in metres (${moved?.box[1]} m)`);
}

// ---- twins on two layers ------------------------------------------------------------------------------------

{
  // the same triangle on two layers, as Make2D draws a line both visible and hidden: each object of the drawing is
  // matched to the one on its own class's layer, whatever order either comes in
  const triangle = new Float32Array([0, 0, 0, 1000, 0, 0, 0, 1000, 0]);
  const print = (id: string, tag: string): RhinoPrint => ({ id, kind: "faces", box: [0, 0, 0, 1000, 1000, 0], size: 500000, tag });
  const object = (id: string, className: string) => ({ id, name: id, className, pieces: [{ color: "#808080", opacity: 1, triangles: triangle }] });
  const model = { layers: [{ id: "l", name: "Design", objects: [object("hidden one", "Hidden"), object("visible one", "Visible")] }] } as unknown as Model3D;
  const match = matchRhino({ objects: [print("V", "Visible"), print("H", "Hidden")], symbols: [] }, model, []);
  check(match.kept.get("hidden one")?.id === "H" && match.kept.get("visible one")?.id === "V" && match.gone.length === 0, "twins on two layers are each matched to the one on their own layer");
}

// ---- a twisted quad -----------------------------------------------------------------------------------------

{
  // corners 1 and 2 swapped round a square, lifted so the quad twists, as a Rhino render mesh has where a surface
  // turns: once unevenly (it faces a way, but earcut keeps one lobe), once evenly (its lobes cancel, facing no way)
  for (const [what, bowTie] of [
    ["an uneven bow-tie quad", [0, 0, 0, 1, 1, 0.3, 1, 0, 0, 0, 1.4, 0.1]],
    ["an even bow-tie quad", [0, 0, 0, 1, 1, 0.3, 1, 0, 0, 0, 1, 0.3]],
  ] as const) {
    const pieces = meshPieces([...bowTie]);
    const want = [[...bowTie.slice(0, 9)], [...bowTie.slice(0, 3), ...bowTie.slice(6, 12)]];
    check(pieces.length === 2 && pieces.every((p, i) => p.join() === want[i].join()), `${what} is cut into both its triangles, 0-1-2 and 0-2-3 as Rhino draws it (${pieces.map((p) => p.length / 3).join(", ")} corners)`);
  }
  const square = meshPieces([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  check(square.length === 1 && square[0].length === 12, "a flat convex quad stays one piece");
}

given.length = 0;
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
