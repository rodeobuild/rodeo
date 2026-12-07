// Checks Paint Material's pure logic under Node on a blank drawing. Run from web/:
//   npx tsx src/features/building/paint/paint.check.ts
// What a click means (which setting, layer or part), the edits a paint makes, the eyedropper, and that
// undo puts each back. The photo textures' reading (textures.ts) needs a browser and is not checked here.

import { blankDrawing } from "../../../core/blank.ts";
import { openVwx, OVERALL, type EditSession, type Pt } from "../../../core/index.ts";
import { LIBRARY } from "../../render/library.data.ts";
import { buildingOf, buildingsIn, placeBuilding, placeOnRing, editBuilding } from "../engine.ts";
import { valuesOf } from "../kind.ts";
import "../kinds/index.ts";
import { buildingKind } from "../engine.ts";
import { parseLayers } from "../layers.ts";
import { MATERIALS, materialOf } from "../materials.ts";
import { retypeWall, STARTING_TYPES, templateOf, markWall, wallTypeOf, CUSTOM } from "../wallTypes.ts";
import {
  dressParts,
  distanceToTriangle,
  fieldDecision,
  fieldsWith,
  layerAcross,
  layerDecision,
  layersWith,
  materialFields,
  materialUnder,
  materialOfColour,
  materialsInUse,
  nearestMesh,
  paintBuilding,
  paintPlain,
  paintWallLayers,
  photoTextures,
  preparedTexture,
  sameColour,
  setPhotoTextures,
  setPreparedTexture,
  type MeshLike,
  type PaintDecision,
  type PaintPick,
} from "./paint.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
const isAuto = (d: PaintDecision): d is { auto: readonly PaintPick[] } => "auto" in d;
const optionsOf = (d: PaintDecision): readonly { label: string; pick: PaintPick }[] => ("options" in d ? d.options : []);
const picksOf = (d: PaintDecision): readonly PaintPick[] => (isAuto(d) ? d.auto : []);

// ---- the materials table's textures ----
{
  const ids = new Set(LIBRARY.map((e) => e.id));
  const textured = MATERIALS.filter((m) => m.texture);
  check(textured.length >= 19 && textured.every((m) => ids.has(m.texture!)), `${textured.length} materials name a photo, and every photo id is in the library`);
  check(textured.every((m) => m.textureSize === undefined || (m.textureSize >= 500 && m.textureSize <= 4000)), "each photo's repeat is 500 to 4000 mm");
  check(materialOf("Brick Red").texture === "red_brick" && materialOf("Brick Red").color === "#a4553f", "Brick Red's photo is red_brick, its colour unchanged");
}

// ---- geometry ----
{
  const a: [number, number, number] = [0, 0, 0];
  const b: [number, number, number] = [10, 0, 0];
  const c: [number, number, number] = [0, 10, 0];
  check(near(distanceToTriangle([2, 2, 5], a, b, c), 5), "a point above a triangle is its height away");
  check(near(distanceToTriangle([-3, 0, 0], a, b, c), 3), "a point beyond a corner is that far from the corner");
  check(near(distanceToTriangle([20, 0, 0], a, b, c), 10), "a point past an edge is the distance to the nearest point of the edge");
  check(near(distanceToTriangle([3, 3, 0], a, b, c), 0), "a point on the triangle is 0 away");
  const meshes: MeshLike[] = [
    { objectId: "x", color: "#000000", triangles: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]) },
    { objectId: "x", color: "#ff0000", triangles: new Float32Array([0, 0, 100, 10, 0, 100, 0, 10, 100]) },
    { objectId: "y", color: "#00ff00", triangles: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]) },
  ];
  const near1 = nearestMesh(meshes, "x", [1, 1, 98]);
  check(near1?.mesh.color === "#ff0000" && near1 !== null && near1.distance < 3, "the nearest mesh of an object is found by its distance, not the first");
  check(nearestMesh(meshes, "nothing", [0, 0, 0]) === null, "an object with no mesh has none");
  check(sameColour("#A4553F", "#a4553f") && materialOfColour("#a4553f")?.label === "Brick Red" && materialOfColour("#123456") === null, "a colour names its material, or none");
}

// ---- build-ups: which layer a click means ----
{
  const layers = parseLayers("Brick | Brick Red | 102; Cavity | Mineral Wool | 100; Plasterboard | Plasterboard | 13; Stud | Softwood Framing | 89; Plasterboard | Plasterboard | 13");
  const plaster = materialOf("Plasterboard").color;
  const d = layerDecision(layers, plaster, 4);
  check(isAuto(d) && picksOf(d).length === 1 && picksOf(d)[0].kind === "layer" && (picksOf(d)[0] as { index: number }).index === 4, "two layers of one colour: the nearer one is the one changed");
  const d2 = layerDecision(layers, plaster, null);
  check(!isAuto(d2) && optionsOf(d2).length === layers.length + 1 && optionsOf(d2)[optionsOf(d2).length - 1].label === "All Layers", "two layers of one colour, not known which: a menu by name with All Layers");
  check(isAuto(layerDecision(layers, materialOf("Mineral Wool").color, null)), "a colour only one layer has picks that layer");
  // straight wall: from (0,0) to (6000,0), the way drawn to +x, so the left is +y
  const start = { x: 0, y: 0 } as Pt;
  const end = { x: 6000, y: 0 } as Pt;
  check(layerAcross(start, end, "Left", layers, { x: 3000, y: 150 }) === 0, "a click on the left face of a wall with its first layer on the left is the first layer");
  check(layerAcross(start, end, "Left", layers, { x: 3000, y: -150 }) === 4, "a click on the right face is the last layer");
  check(layerAcross(start, end, "Right", layers, { x: 3000, y: 150 }) === 4, "with the first layer on the right, the left face is the last layer");
  const fields = [
    { name: "TreadMat", label: "Tread Material", value: "Oak" },
    { name: "RiserMat", label: "Riser Material", value: "Painted Timber White" },
  ];
  const oak = materialOf("Oak").color;
  check(isAuto(fieldDecision(fields, oak)) && picksOf(fieldDecision(fields, oak)).length === 1, "a stair part shaded oak changes the one oak setting");
  check(!isAuto(fieldDecision(fields, null)) && optionsOf(fieldDecision(fields, null)).map((o) => o.label).join("|") === "Tread Material|Riser Material|All", "no part told: a menu of the settings by label and All");
  check(fieldsWith(fields, [{ kind: "all" }], materialOf("Stone")).RiserMat === "Stone" && fieldsWith(fields, [{ kind: "field", field: "TreadMat" }], materialOf("Stone")).RiserMat === undefined, "All sets every setting; one sets only its own");
  check(layersWith("A | Oak | 20; B | Brick Red | 100", [{ kind: "layer", index: 1 }], materialOf("Stone")) === "A | Oak | 20; B | Stone | 100", "a layer's text changes its own material only");
}

// ---- in a drawing ----
const s: EditSession = openVwx(blankDrawing("mm"), "paint.vwx");
const layer = s.doc.layers()[0].id;
const kinds = {
  slab: buildingKind("Rodeo Slab")!,
  column: buildingKind("Rodeo Column")!,
  stair: buildingKind("Rodeo Stair")!,
};
check(!!kinds.slab && !!kinds.column && !!kinds.stair, "the slab, column and stair kinds are registered");

const ring = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
const slab = s.batch(() => placeOnRing(s, layer, kinds.slab, ring, { Layers: "Finish | Oak | 20; Screed | Screed | 65; Slab | Concrete | 200" }));
const column = s.batch(() => placeBuilding(s, layer, kinds.column, { x: 9000, y: 0 }, 0));
const stair = s.batch(() => placeBuilding(s, layer, kinds.stair, { x: 0, y: 9000 }, 0));
s.batch(() => editBuilding(s, stair, { RailMat: "Walnut" }));

// slab: one material per layer
{
  const found = buildingOf(s, slab)!;
  check(materialFields(found.kind, found.values).length === 0 && typeof found.values.Layers === "string", "a slab has no material settings, its layers are its text");
  const picks: PaintPick[] = [{ kind: "layer", index: 1 }];
  s.batch(() => paintBuilding(s, slab, picks, materialOf("Stone")));
  const text = buildingOf(s, slab)!.values.Layers as string;
  const after = parseLayers(text);
  check(after.length === 3 && after[1].material === "Stone" && after[0].material === "Oak" && after[2].material === "Concrete" && after[1].thickness === 65, `painting the screed changes its layer and nothing else (${after.map((l) => l.material).join(", ")})`);
  const colours = new Set(s.doc.model3d().filter((m) => m.objectId === slab).map((m) => m.color.toLowerCase()));
  check(colours.has(materialOf("Stone").color.toLowerCase()) && !colours.has(materialOf("Screed").color.toLowerCase()), "the slab's 3D shows the new layer's colour");
  s.undo();
  check(parseLayers(buildingOf(s, slab)!.values.Layers as string)[1].material === "Screed", "one undo puts the screed's material back");
}

// column: one material setting
{
  const found = buildingOf(s, column)!;
  const fields = materialFields(found.kind, found.values);
  check(fields.length === 1 && fields[0].label === "Material", "a column has one material setting");
  const before = found.values.Material;
  s.batch(() => paintBuilding(s, column, [{ kind: "field", field: "Material" }], materialOf("Brass")));
  check(buildingOf(s, column)!.values.Material === "Brass", "painting a column sets its material");
  s.undo();
  check(buildingOf(s, column)!.values.Material === before, "undo puts the column's material back");
}

// stair: several material settings
{
  const found = buildingOf(s, stair)!;
  const fields = materialFields(found.kind, found.values);
  const tread = fields.find((f) => f.name === "TreadMat")!;
  check(fields.length >= 3 && tread.value === "Oak" && found.values.RailMat === "Walnut", `a stair has several material settings (${fields.map((f) => f.label).join(", ")})`);
  const d = fieldDecision(fields, materialOf("Oak").color);
  check(isAuto(d) && picksOf(d).length === 1 && (picksOf(d)[0] as { field: string }).field === "TreadMat", "a click on an oak tread changes TreadMat only (RailMat is walnut)");
  const meshes = s.doc.model3d() as unknown as MeshLike[];
  const first = meshes.find((m) => m.objectId === stair)!;
  const p: [number, number, number] = [first.triangles[0], first.triangles[1], first.triangles[2]];
  const hit = nearestMesh(meshes, stair, p);
  check(!!hit && hit.distance < 1e-3 && hit.mesh.objectId === stair, "a point on a stair's part finds that part's mesh");
  const all = fieldDecision(fields, null);
  check(!isAuto(all) && optionsOf(all)[optionsOf(all).length - 1].label === "All", "a stair with no part told offers All");
  s.batch(() => paintBuilding(s, stair, [{ kind: "all" }], materialOf("Stone")));
  const now = buildingOf(s, stair)!.values;
  check(fields.every((f) => now[f.name] === "Stone"), "All changes every material setting of the stair");
  s.undo();
  check(buildingOf(s, stair)!.values.TreadMat === "Oak" && buildingOf(s, stair)!.values.RailMat === "Walnut", "one undo puts every stair setting back");
}

// a straight wall of a type: the layer changed, the wall kept, its door kept
{
  const cavity = STARTING_TYPES.find((t) => t.name === "Brick Cavity Wall")!;
  const wall = s.batch(() => {
    const id = s.addWall(layer, { x: 0, y: -20000 }, { x: 6000, y: -20000 }, templateOf(cavity.layers, 2700)!);
    markWall(s, id, cavity);
    return id;
  });
  const door = s.batch(() => s.addWallInsert(wall, "Door", [{ name: "DoorWidth", type: 7, value: 900 }], {}, { x: 2000, y: -20000 }, { x0: -450, x1: 450, z0: 0, z1: 2100 }));
  const type = wallTypeOf(s, wall)!;
  const layers = parseLayers(type.layers);
  const w0 = s.doc.wall(wall)!;
  const band = layerAcross(w0.start, w0.end, type.side, layers, { x: 3000, y: -20000 + layers.reduce((n, l) => n + l.thickness, 0) / 2 - 1 });
  check(band === 0, "the outer leaf of a cavity wall is the first layer");
  const next = s.batch(() => paintWallLayers(s, wall, [{ kind: "layer", index: band }], materialOf("Oak")));
  const t2 = wallTypeOf(s, next)!;
  check(s.doc.wall(next)!.thickness === w0.thickness && parseLayers(t2.layers)[0].material === "Oak" && t2.name === CUSTOM, `the clicked layer changes, the wall keeps its thickness and is custom (${w0.thickness} mm)`);
  check(s.wallInsertPlace(door)?.wall === next, "the door is still in the wall after the paint");
  check(s.doc.objects(layer).some((o) => o.id === next && s.doc.wall(o.id) !== null), "the remade wall is a wall in the drawing");
  s.undo();
  check(wallTypeOf(s, wall)?.layers === type.layers && s.wallInsertPlace(door)?.wall === wall, "one undo puts the wall, its layers and its door back");
  // the same wall, retyped at the start too: the type route still works
  retypeWall(s, wall, { name: "Stud Partition", layers: STARTING_TYPES.find((t) => t.name === "Stud Partition")!.layers });
}

// a plain object: its fill takes the material's colour
{
  const rect = s.batch(() => {
    const [id] = s.addObjects(layer, [{ kind: "polygon", points: [{ x: 30000, y: 0 }, { x: 31000, y: 0 }, { x: 31000, y: 1000 }], closed: true, bbox: null } as never], undefined, [{}]);
    return id;
  });
  const before = s.doc.object(rect)!.attrs!.fillPattern;
  s.batch(() => paintPlain(s, rect, materialOf("Oak"), null));
  const a = s.doc.object(rect)!.attrs!;
  check(a.fillPattern === 1 && a.fillFore === a.fillBack && a.fillOpacity === 100, "a plain object takes the material's colour as a solid fill");
  const glass = materialOf("Glass");
  s.batch(() => paintPlain(s, rect, glass, null));
  check(s.doc.object(rect)!.attrs!.fillOpacity === 30, "a translucent material's opacity sets the fill's opacity");
  s.undo();
  s.undo();
  check(s.doc.object(rect)!.attrs!.fillPattern === before, "undo puts the plain object's fill back");
  s.batch(() => paintPlain(s, rect, materialOf("Oak"), null));
  check(materialUnder(s, rect, materialOf("Oak").color)?.label === "Oak" && materialUnder(s, rect, "#123456") === null, "the eyedropper reads a plain object's colour as its material, and an unknown colour as none");
}

// eyedropper on the slab and the column
{
  const colour = materialOf("Concrete").color;
  check(materialUnder(s, slab, colour)?.label === "Concrete", "the eyedropper on a slab's part reads its layer's material");
  check(materialUnder(s, column, null)?.label === "Brass" || materialUnder(s, column, null)?.label === materialOf(buildingOf(s, column)!.values.Material as string).label, "the eyedropper on a column reads its material setting");
  check(materialUnder(s, slab, null) === null, "a slab part with no colour told is not read");
}

// the photo rule: a part with a photo that isn't read yet asks for it and stays plain; with it read it takes it
{
  const made: string[] = [];
  const meshesMade: string[] = [];
  const fake = {
    doc: { resources: () => [{ kind: "texture", name: "Oak", index: 7 }] },
    setObjectTexture: (id: string, part: number, change: { texture?: number }) => made.push(`${id}:${part}:${change.texture}`),
    addImageTexture: (name: string) => {
      meshesMade.push(name);
      return 9;
    },
  } as unknown as EditSession;
  const parts = [{ material: "Oak" }, { material: "Concrete" }, { material: "Glass" }];
  const asked: string[] = [];
  setPhotoTextures(true);
  dressParts(fake, ["m1", "m2", "m3"], parts, (m) => asked.push(m.label));
  check(asked.join() === "Oak,Concrete" && made.length === 0, "a part whose photo isn't read asks for it (Concrete too) and is drawn plain");
  setPreparedTexture("Oak", { image: new Uint8Array([0]), mime: "image/jpeg", width: 1, height: 1, size: 1000, color: [0, 0, 0], previews: { large: new Uint8Array([0]), small: new Uint8Array([0]) } });
  dressParts(fake, ["m1", "m2", "m3"], parts, (m) => asked.push(m.label));
  check(made.join() === `m1:${OVERALL}:7` && asked.length === 3, "a part with its photo read takes it; the glass has none and is left alone");
  setPhotoTextures(false);
  check(photoTextures() === false && preparedTexture("Oak") !== undefined, "turning photos off keeps the read photo");
  const before = made.length;
  dressParts(fake, ["m1"], [{ material: "Oak" }], () => asked.push("again"));
  check(made.length === before, "with photos off nothing is put on");
  setPhotoTextures(true);
  void meshesMade;
}

// the drawing's materials in use
{
  const used = materialsInUse(s).map((m) => m.label);
  check(used.includes("Oak") && used.includes("Concrete") && used.includes("Walnut") && used.includes("Stud Partition") === false, `the drawing's materials in use are listed once each (${used.join(", ")})`);
  check(new Set(used).size === used.length, "no material is listed twice");
}

// saved and reopened
{
  const again = openVwx(s.doc.toBytes(), "paint.vwx");
  const found = buildingsIn(again).find((b) => b.kind.name === "Rodeo Stair");
  check(!!found && valuesOf(found.kind, buildingOf(again, found.id)!.values).text("RailMat") === "Walnut", "a painted stair saves and reopens with its materials");
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
