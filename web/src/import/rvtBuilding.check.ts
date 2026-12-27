// Checks the Revit model import under Node. Run from web/:
//   npx tsx src/import/rvtBuilding.check.ts
// A model made here as rvt-rs gives one (two levels; a wall by its centreline with layers, a
// door in it and a hole its edited profile cuts, one by its box only, a floor by its outline, a room, a table; parameters of each kind
// and an IFC property set), drawn by rvt-rs's own glTF, becomes the building model expected: walls
// along their lines, the door on its wall, the profile's hole in the wall's elevation, the floor's outline, the room's outline and name, the
// parameters in mm, m², degrees. Written into a blank drawing, saved and opened again, it holds a
// story and layer per level, a wall, extrude, mesh, polygon and text where each should be, and
// every element's parameters as records. With RVT_SAMPLES set to a folder of Revit projects (Autodesk's
// samples, fetched from revit.downloads.autodesk.com, never kept in this repository), each opens
// as a drawing with as many stories as levels, walls, every element made and its records attached.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { writeBuilding } from "../app/buildingWrite.ts";
import { facesOf, flatFaces } from "@rodeo.build/format";
import { revitDrawing } from "../app/revitImport.ts";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { allSpaces, F } from "@rodeo.build/vwx/space";
import { openVwx } from "@rodeo.build/vwx";
import type { Body, BuildingModel, BuildingObject } from "@rodeo.build/vwx/building";
import { cutVoids, entourage, prismTriangles, revitBuilding, revitBuildingTs, standInCar, standInPerson } from "@rodeo.build/rvt/rvtBuilding";
import { signedVolume, triangulateBody } from "@rodeo.build/rvt/rvtOpenings";
import { readCompoundFile } from "@rodeo.build/codecs";
import { gridsOfFile, type GridFile, type GridLine } from "@rodeo.build/rvt/rvtRecordGrids";
import { fullerGrids } from "@rodeo.build/rvt/rvtModelGrids";
import { withPlainWalls } from "@rodeo.build/rvt/rvtWalls";
import { readWith, type RvtEntity, type RvtModel } from "@rodeo.build/rvt/rvtModel";
import { type LevelFile, levelsOfFile } from "@rodeo.build/rvt/rvtRecordLevels";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number | undefined, b: number, slack = 0.5): boolean => a !== undefined && Math.abs(a - b) <= slack;

rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });

// ---- a model as rvt-rs reads one ------------------------------------------------------------------

const FT = 304.8;
const text = (name: string, value: string) => ({ name, value: { kind: "Text", value } });
const ents: RvtEntity[] = [
  // 0: a 200 mm wall by its centreline, 20 ft from (0, 0) east, two layers, 10 ft high
  {
    kind: "BuildingElement",
    ifc_type: "IFCWALL",
    name: "Basic Wall:Generic - 200mm:1001",
    storey_index: 0,
    location_feet: [10, 0, 0],
    rotation_radians: 0,
    extrusion: { width_feet: 20, depth_feet: 200 / FT, height_feet: 10 },
    material_layer_set_index: 0,
    property_set: {
      name: "Revit",
      properties: [
        text("BodySource", "partition_wall_centreline"),
        { name: "Thickness", value: { kind: "LengthFeet", value: 200 / FT } },
        text("Comments", "North wall"),
        { name: "Area", value: { kind: "AreaSquareFeet", value: 200 } },
        { name: "Volume", value: { kind: "VolumeCubicFeet", value: 100 } },
        { name: "Slope", value: { kind: "AngleRadians", value: Math.PI / 2 } },
        { name: "Layers", value: { kind: "CountValue", value: 2 } },
        { name: "Structural", value: { kind: "Boolean", value: false } },
      ],
    },
  },
  // 1: a wall known only by its box, 0.5 ft thick, running 12 ft north from (0, 0)
  {
    kind: "BuildingElement",
    ifc_type: "IFCWALL",
    name: "Basic Wall:Generic - 6\":1002",
    storey_index: 0,
    location_feet: [0, 6, 0],
    extrusion: { width_feet: 0.5, depth_feet: 12, height_feet: 10 },
    property_set: { name: "Revit", properties: [text("BodySource", "partition_element_record_bbox")] },
  },
  // 2: a floor 1 ft thick under the walls, by its outline
  {
    kind: "BuildingElement",
    ifc_type: "IFCSLAB",
    name: "Floor:Generic 300mm:1003",
    storey_index: 0,
    location_feet: [10, 6, -1],
    extrusion: {
      width_feet: 20,
      depth_feet: 12,
      height_feet: 1,
      profile_override: {
        ArbitraryClosed: {
          points: [
            [-10, -6],
            [10, -6],
            [10, 6],
            [-10, 6],
          ],
        },
      },
    },
  },
  // 3: a 3 ft door in wall 0, 5 ft along it
  {
    kind: "BuildingElement",
    ifc_type: "IFCDOOR",
    name: "Single-Flush:36\" x 84\":1004",
    storey_index: 0,
    host_element_index: 0,
    location_feet: [5, 0.05, 0],
    extrusion: { width_feet: 3, depth_feet: 0.4, height_feet: 7 },
  },
  // 4: a room, an L in plan, named by its IFC property set
  {
    kind: "BuildingElement",
    ifc_type: "IFCSPACE",
    name: "Room-1005",
    storey_index: 0,
    // Revit's room parameters: the number and the name, apart
    property_set: { name: "Revit", properties: [text("RoomNumber", "101"), text("RoomName", "Office")] },
    location_feet: [10, 6, 0],
    extrusion: {
      width_feet: 20,
      depth_feet: 12,
      height_feet: 9,
      profile_override: {
        ArbitraryClosed: {
          points: [
            [-10, -6],
            [10, -6],
            [10, 0],
            [0, 0],
            [0, 6],
            [-10, 6],
          ],
        },
      },
    },
  },
  // 5: a table on the upper level
  {
    kind: "BuildingElement",
    ifc_type: "IFCFURNITURE",
    name: "Table:1500 x 900mm:1006",
    storey_index: 1,
    location_feet: [8, 4, 10.5],
    extrusion: { width_feet: 5, depth_feet: 3, height_feet: 2.5 },
  },
  { kind: "ElementPropertySet", element: 0, set: { name: "Pset_WallCommon", properties: [{ name: "IsExternal", value: { kind: "Boolean", value: true } }] } },
  { kind: "ElementPropertySet", element: 4, set: { name: "Pset_SpaceCommon", properties: [{ name: "Reference", value: { kind: "Identifier", value: "Office 101" } }] } },
  { kind: "ElementPropertySet", element: 0, set: { name: "Constraints", properties: [{ name: "Base Constraint", value: { kind: "Label", value: "Level 1" } }] } },
  // the north wall's edited profile: a hole 2 ft wide and high, 6 to 8 ft from its middle along an
  // axis turned to run west, 7 ft up
  {
    kind: "WallProfileOpening",
    host: 0,
    tag: "1001",
    name: "Basic Wall:Generic - 200mm:1001",
    outline_feet: [
      [-6, 7],
      [-8, 7],
      [-8, 9],
      [-6, 9],
    ],
    axis_turn_radians: Math.PI,
    plane_offset_feet: 0,
    thickness_feet: 200 / FT,
  },
];
const model = {
  entities: ents,
  classifications: [],
  units: [],
  // out of order, as a file may list them
  building_storeys: [
    { name: "Level 2", elevation_feet: 10 },
    { name: "Level 1", elevation_feet: 0 },
  ],
  materials: [
    { name: "Brick", color_packed: 0x3050a0 },
    { name: "Plaster", color_packed: 0xf0f0f0 },
  ],
  material_layer_sets: [
    {
      name: "Generic - 200mm",
      layers: [
        { material_index: 0, thickness_feet: 150 / FT },
        { material_index: 1, thickness_feet: 50 / FT },
      ],
    },
  ],
  material_profile_sets: [],
  representation_maps: [],
} as unknown as RvtModel;
// the levels as the file lists them, so the elements' storey_index follows that order
ents.forEach((e) => {
  if (e.storey_index === 0) e.storey_index = 1;
  else if (e.storey_index === 1) e.storey_index = 0;
});

const glb = rvt.modelToGlb(model);
const m: BuildingModel = revitBuilding({ model, diagnostics: {}, glb }, "Test House.rvt");

check(m.name === "Test House", `the project takes the file's name when it has none of its own (${m.name})`);
check(m.units === "mm", `types sized in mm make a metric drawing (${m.units})`);
check(m.storeys.length === 2 && m.storeys[0].name === "Level 1" && near(m.storeys[1].elevation, 3048), `levels lowest first, in mm (${JSON.stringify(m.storeys)})`);

check(m.walls.length === 2, `both walls are walls (${m.walls.length})`);
const [north, west] = m.walls;
check(
  !!north && near(north.start.x, 0) && near(north.start.y, 0) && near(north.end.x, 6096) && near(north.end.y, 0) && near(north.thickness, 200) && near(north.height, 3048) && north.storey === 0,
  `the centreline wall runs (0, 0) to (6096, 0), 200 thick and 3048 high (${JSON.stringify(north && { s: north.start, e: north.end, t: north.thickness, h: north.height })})`,
);
const hole = north?.cutOuts?.[0] ?? [];
const [hx, hy] = [hole.map((p) => p.x), hole.map((p) => p.y)];
check(
  north?.cutOuts?.length === 1 && near(Math.min(...hx), 4876.8) && near(Math.max(...hx), 5486.4) && near(Math.min(...hy), 2133.6) && near(Math.max(...hy), 2743.2),
  `its profile's hole lies along it from its start, up from its foot (${JSON.stringify(hole)})`,
);
check(north?.components?.length === 2 && near(north.components[0].thickness, 150) && north.components[0].material === 0, "its layers are its components, outside first");
check(!!west && near(west.start.x, 0) && near(west.start.y, 0) && near(west.end.y, 3657.6) && near(west.thickness, 152.4), `the box wall runs along its long side (${JSON.stringify(west && { s: west.start, e: west.end, t: west.thickness })})`);

check(m.slabs.length === 1 && m.slabs[0].outline.length === 4 && near(m.slabs[0].bottom, -304.8) && near(m.slabs[0].thickness, 304.8), "the floor is a slab of its outline, 1 ft thick, under the level");
check(!!m.slabs[0] && near(m.slabs[0].outline[2].x, 6096) && near(m.slabs[0].outline[2].y, 3657.6), "its outline is placed at its location");

const door = m.openings[0];
check(m.openings.length === 1 && door.kind === "door" && door.wall === 0, "the door is set in its wall");
check(!!door && near(door.at.y, 0) && near(door.at.x, 1524) && near(door.width, 914.4, 1) && near(door.height, 2133.6), `on the wall's line, 3 ft wide (${JSON.stringify(door && { at: door.at, w: door.width })})`);
check((door?.bodies.length ?? 0) > 0, "and drawn by its own body");

check(m.objects.length === 1 && m.objects[0].storey === 1 && m.categories[m.objects[0].category].name === "Furniture", "the table is an object of Furniture on Level 2");
const room = m.rooms?.[0];
check(m.rooms?.length === 1 && room?.storey === 0 && room.outline.length === 6, "the room is a room on Level 1 with its L-shaped outline, not its box");
check(room?.name === "Office" && room.number === "101", `its name and number, from Revit's room parameters (${room?.name}, ${room?.number})`);
check(!!room && near(room.height, 9 * FT, 0.01), `its height from its extrusion, 9 ft (${room?.height})`);
check(!!room && room.properties.Revit?.some((p) => p.name === "RoomName") && room.properties.Pset_SpaceCommon?.[0]?.name === "Reference", "its properties kept, its IFC set's too");
check(m.drawing.length === 0, "and no 2D drawing stands in for it");
const phased = revitBuilding({ model, diagnostics: {}, glb, phases: [{ id: 1, name: "Existing" }, { id: 2, name: "New Construction" }] }, "Test House.rvt");
check(phased.notes.some((n) => n.startsWith("the project has 2 phases (Existing, New Construction); the drawing shows the last, New Construction")), "a project with phases says which one is drawn");
check(!m.notes.some((n) => n.includes("phases")), "and a project with one (or no) phase says nothing about them");
// without the room's own parameters, the whole room tag text is its name
const bare = revitBuilding({ model: { ...model, entities: model.entities.map((e) => (e.name === "Room-1005" ? { ...e, property_set: null } : e)) } as RvtModel, diagnostics: {}, glb }, "Test House.rvt");
check(bare.rooms?.[0]?.name === "Office 101" && bare.rooms[0].number === "", `without them the room's name is its whole text (${bare.rooms?.[0]?.name}, "${bare.rooms?.[0]?.number}")`);

const props = north?.properties ?? {};
const revit = Object.fromEntries((props.Revit ?? []).map((p) => [p.name, p]));
check(revit.Family?.value === "Basic Wall" && revit.Type?.value === "Generic - 200mm" && revit["Element ID"]?.value === 1001, "Family and Type come from the element's name, and its Element ID");
// the Element ID is the record's ElementId (type_guid) when it has one, else the name's number, else none
const idOf = (e: RvtEntity): unknown => {
  const one = revitBuilding({ model: { ...model, entities: [e] } as RvtModel, diagnostics: {}, glb }, "Test House.rvt");
  return one.walls[0]?.properties.Revit?.find((p) => p.name === "Element ID")?.value;
};
check(idOf({ ...ents[1], type_guid: "4242" }) === 4242, "an element's Element ID is its record's ElementId, not its name's number");
check(idOf({ ...ents[1], name: 'Basic Wall:Generic - 6"', type_guid: "1002" }) === 1002, "a name with no number still gets its record's ElementId");
check(idOf({ ...ents[1], name: 'Basic Wall:Generic - 6"', type_guid: null }) === undefined, "with neither a record's ElementId nor a number in the name, there is no Element ID");
check(idOf({ ...ents[0], type_guid: null }) === 1001, "without a record's ElementId the name's number is used");
check(revit.Comments?.value === "North wall" && !("BodySource" in revit), "parameters are kept and rvt-rs's reading notes left out");
check(revit.Thickness?.kind === "length" && near(revit.Thickness.value as number, 200), "a length is mm");
check(revit.Area?.kind === "area" && near(revit.Area.value as number, 200 * FT * FT, 1), "an area is mm²");
check(revit.Volume?.kind === "volume" && near(revit.Volume.value as number, 100 * FT ** 3, 10), "a volume is mm³");
check(revit.Slope?.kind === "angle" && near(revit.Slope.value as number, 90), "an angle is degrees");
check(revit.Layers?.kind === "integer" && revit.Structural?.value === false, "counts are whole numbers and yes/no stays yes/no");
check(props.Pset_WallCommon?.[0]?.value === true, "an IFC property set keeps its name");
check(props["Revit Constraints"]?.[0]?.value === "Level 1", "a Revit parameter group says it is Revit's");

// ---- into a drawing -----------------------------------------------------------------------------------

const made = revitDrawing({ model, diagnostics: {}, glb }, "Test House.rvt");
check(Object.keys(made.written.failed).length === 0, `every element is made (${JSON.stringify(made.written.failed)})`);
const doc = openVwx(made.bytes).doc;
const stories = doc.stories();
check(stories.length === 2 && near(stories.find((st) => st.name === "Level 2")?.elevation, 3048), `a story per level (${JSON.stringify(stories.map((s) => [s.name, s.elevation]))})`);
const layers = doc.layers().filter((l) => l.kind === "design");
check(layers.length === 2 && layers.every((l) => l.story !== null), `a design layer per level, on its story (${layers.map((l) => l.name).join(", ")})`);
const objects = layers.map((l) => doc.objects(l.id).filter((o) => !o.parentId));
const kinds = objects.map((list) => list.map((o) => o.typeName).sort());
check(kinds[0].filter((k) => k === "wall").length === 2, `Level 1 holds both walls (${kinds[0].join(", ")})`);
check(kinds[0].includes("extrude") && made.written.rooms === 1 && allSpaces(doc).length === 1, "the floor as an extrude, the room as a Space object");
check(allSpaces(doc)[0]?.text(F.name) === "Office" && allSpaces(doc)[0]?.text(F.number) === "101", "the Space holds the room's name and number");
check(kinds[1].length === 1, `Level 2 holds the table (${kinds[1].join(", ")})`);

// rvt-rs gives no storeys (as on the 2016 to 2027 samples): the storeys are the levels the records read, lowest
// first, and an element with no storey of its own goes to the highest one at or below its foot
const recordLevels: LevelFile = {
  records: 9,
  levels: [
    { id: 245423, name: "Level 2", elevation_feet: 10.170603674540683, offset: 0, layout: "B" },
    { id: 311, name: "Level 1", elevation_feet: 0, offset: 0, layout: "A" },
  ],
};
const heightOnly = { ...model, entities: ents.map((e) => ({ ...e, storey_index: null })), building_storeys: [] } as unknown as RvtModel;
const byRecords = revitBuilding({ model: heightOnly, diagnostics: {}, glb: rvt.modelToGlb(heightOnly) }, "Test House.rvt", undefined, recordLevels);
check(byRecords.storeys.map((s) => s.name).join(",") === "Level 1,Level 2" && near(byRecords.storeys[1].elevation, 3100), `the storeys are the levels read, lowest first (${JSON.stringify(byRecords.storeys)})`);
const tableRec = byRecords.objects.find((o) => byRecords.categories[o.category]?.name === "Furniture");
check(tableRec?.storey === 1 && byRecords.walls.every((w) => w.storey === 0), "the walls go to Level 1 and the table, at 3200 mm (10.5 ft, above Level 2 at 3100 mm), to Level 2");
check(byRecords.notes.some((n) => n.includes("2 levels read from the records")), `the import says how many levels it read (${byRecords.notes.join(" | ")})`);
const onlyUpper = revitBuilding({ model: heightOnly, diagnostics: {}, glb: rvt.modelToGlb(heightOnly) }, "Test House.rvt", undefined, { records: 9, levels: [recordLevels.levels[0]] });
check(onlyUpper.storeys.map((s) => s.name).join(",") === "Level 1,Level 2" && near(onlyUpper.storeys[0].elevation, 0), "a read with no level at zero gets a Level 1 at zero, as before");
// two levels read at one elevation (layout A's misread of the 2022 projects' Level 2): the read is not used
const clash = revitBuilding({ model: heightOnly, diagnostics: {}, glb: rvt.modelToGlb(heightOnly) }, "Test House.rvt", undefined, { records: 3, levels: [{ ...recordLevels.levels[0], name: "Level 1", elevation_feet: 0 }, { ...recordLevels.levels[0], name: "Level 2", elevation_feet: 0 }] });
check(clash.storeys.length === 1 && clash.storeys[0].name === "Level 1" && clash.notes.some((n) => n.includes("not used")), "two levels read at one elevation are not used: one Level 1 at zero, said so");
const noRecords = revitBuilding({ model: heightOnly, diagnostics: {}, glb: rvt.modelToGlb(heightOnly) }, "Test House.rvt", undefined, { records: 0, levels: [] });
check(noRecords.storeys.length === 1 && noRecords.storeys[0].name === "Level 1" && noRecords.notes.some((n) => n.includes("one Level 1 at zero")), "with no levels read, one Level 1 at zero, said so");
const recordDrawing = revitDrawing({ model: heightOnly, diagnostics: {}, glb: rvt.modelToGlb(heightOnly) }, "Test House.rvt", undefined, undefined, recordLevels);
const writtenStories = openVwx(recordDrawing.bytes).doc.stories();
check(writtenStories.map((st) => st.name).sort().join(",") === "Level 1,Level 2" && writtenStories.some((st) => st.name === "Level 2" && near(st.elevation, 3100)), `written, the drawing has a story per level read (${writtenStories.map((st) => st.name + "@" + st.elevation).join(", ")})`);
const classes = new Set(doc.classes().map((c) => c.name));
check(["Walls", "Floors", "Doors", "Rooms", "Furniture"].every((c) => classes.has(c)), "a class per category");
const wall = objects[0].find((o) => o.typeName === "wall");
const records = wall ? doc.records(wall.id) : [];
const fields = Object.fromEntries(records.flatMap((r) => r.fields.map((f) => [f.name, f.value])));
check(fields.Family === "Basic Wall" && fields["Element ID"] === 1001 && fields.Comments === "North wall", `the wall's parameters are its records (${records.length} records)`);
check(near(fields["Area (m²)"] as number, 200 * 0.3048 ** 2, 0.001) && near(fields["Volume (m³)"] as number, 100 * 0.3048 ** 3, 0.001), "areas and volumes in m², m³");
check(fields.IsExternal === true, "with its IFC property set's");
const table = objects[1][0];
check(!!table && doc.records(table.id).some((r) => r.fields.some((f) => f.value === "Table")), "the table's records too");

// ---- RPC entourage --------------------------------------------------------------------------------

const box = (w: number, d: number, h: number) => ({ width_feet: w, depth_feet: d, height_feet: h });
check(
  entourage("RPC Tree - Deciduous:Red Maple - 30':1", box(25, 25, 30)) === "tree" &&
    entourage("M_RPC Shrub:Barberry:2", box(3, 3, 3)) === "tree" &&
    entourage("RPC Female:Cathy:3", box(2.2, 2.2, 5.75)) === "person" &&
    entourage("M_RPC Beetle:M_RPC Beetle:4", box(13.5, 6, 5)) === "vehicle" &&
    entourage("Entourage-5", box(13.5, 6, 5)) === "vehicle" &&
    entourage("Entourage-6", box(2.2, 2.2, 5.75)) === "person" &&
    entourage("Entourage-7", box(4, 4, 4)) === null &&
    entourage("Table:Round:8", box(4, 4, 2.5)) === null,
  "RPC trees, people and cars are told by their names, else their boxes' shape",
);
for (const [what, bodies, [w, d, h]] of [
  ["person", standInPerson(678, 678, 1753), [678, 678, 1753]],
  ["car", standInCar(4126, 1834, 1510), [4126, 1834, 1510]],
] as const) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const b of bodies)
    for (const f of facesOf(b))
      for (let k = 0; k < f.length; k++) {
        lo[k % 3] = Math.min(lo[k % 3], f[k]);
        hi[k % 3] = Math.max(hi[k % 3], f[k]);
      }
  const inside = lo[0] >= -w / 2 - 1 && hi[0] <= w / 2 + 1 && lo[1] >= -d / 2 - 1 && hi[1] <= d / 2 + 1 && lo[2] >= -1 && hi[2] <= h + 1;
  const fills = near(lo[2], 0, 1) && near(hi[2], h, 1) && hi[0] - lo[0] > w * 0.5;
  check(inside && fills && bodies.every((b) => facesOf(b).every((f) => f.length >= 9 && f.length % 3 === 0)), `an RPC ${what} stands in its box, from its foot to its top (${lo.map(Math.round)} to ${hi.map(Math.round)})`);
}

// a stair drawn by its flight: the stair's own record, with no body, isn't a box drawn
{
  const record = (BodySource: string) => ({ name: "Revit", properties: [text("BodySource", BodySource)] });
  const stairs = {
    ...model,
    entities: [
      { kind: "BuildingElement", ifc_type: "IFCSTAIR", name: "Stair:Straight:2001", storey_index: 0, location_feet: [0, 0, 0], property_set: record("partition_element_record_bbox") },
      { kind: "BuildingElement", ifc_type: "IFCSTAIRFLIGHT", name: "Run:Straight:2002", storey_index: 0, location_feet: [0, 0, 0], extrusion: { width_feet: 3, depth_feet: 10, height_feet: 5 }, property_set: record("saved_graphics_mesh") },
      { kind: "BuildingElement", ifc_type: "IFCFURNITURE", name: "Chest:Low:2003", storey_index: 0, location_feet: [6, 0, 0], extrusion: { width_feet: 2, depth_feet: 2, height_feet: 3 }, property_set: record("partition_element_record_bbox") },
    ],
  } as unknown as RvtModel;
  const s = revitBuilding({ model: stairs, diagnostics: {}, glb: rvt.modelToGlb(stairs) }, "Stairs.rvt");
  const note = s.notes.find((n) => n.includes("bounding box"));
  check(note?.startsWith("1 element is drawn as its bounding box") === true, `a stair drawn by its flight isn't counted as a box, a chest known by its box is (${note})`);
  check(note?.endsWith("Revit's geometry for it isn't decoded yet") === true, "a box from the full read says Revit's geometry for it isn't decoded");
  // read plain after the full read ran out of memory: the same box says why it is one
  const plain = revitBuilding({ model: stairs, diagnostics: {}, glb: rvt.modelToGlb(stairs), plain: true }, "Stairs.rvt");
  const plainNote = plain.notes.find((n) => n.includes("bounding box"));
  check(
    plainNote?.endsWith("the model is too big to draw it from the meshes Revit saved in the 4 GB of memory the reader can use") === true,
    `a box from the plain read says the model was too big for the reader's memory (${plainNote})`,
  );
}

// a window drawn as its box, in a wall: drawn as a plain panel in its wall (as wide and tall as the
// box along the wall, 10 mm thick across the wall's middle), so the box never sticks out; kept as its
// box off its wall or with no host. Its extent along the wall and its height, and its hole, are the
// same as its box gives either way.
{
  const same = { name: "Revit", properties: [text("BodySource", "partition_wall_centreline"), { name: "Thickness", value: { kind: "LengthFeet", value: 200 / FT } }] };
  const wall = (location: number[], rotation: number, extrusion: object) => ({
    kind: "BuildingElement",
    ifc_type: "IFCWALL",
    name: "Basic Wall:Generic - 200mm:3001",
    storey_index: 0,
    location_feet: location,
    rotation_radians: rotation,
    extrusion,
    property_set: same,
  });
  const window = (name: string, host: number | undefined, location: number[], extrusion: object) => ({
    kind: "BuildingElement",
    ifc_type: "IFCWINDOW",
    name,
    storey_index: 0,
    location_feet: location,
    ...(host === undefined ? {} : { host_element_index: host }),
    extrusion,
    property_set: { name: "Revit", properties: [text("BodySource", "partition_element_record_bbox")] },
  });
  const windowed = (hosts: (number | undefined)[]) =>
    ({
      ...model,
      entities: [
        wall([10, 0, 0], 0, { width_feet: 20, depth_feet: 200 / FT, height_feet: 10 }), // 0: along x
        wall([20, 6, 0], 0, { width_feet: 200 / FT, depth_feet: 12, height_feet: 10 }), // 1: along y
        wall([30, 6, 0], Math.PI / 4, { width_feet: 20, depth_feet: 200 / FT, height_feet: 10 }), // 2: at 45 degrees
        window('Fixed:36" x 84":3003', hosts[0], [5, 0, 0], { width_feet: 3, depth_feet: 1, height_feet: 7 }),
        window('Fixed:12" x 36":3004', hosts[1], [20, 3, 0], { width_feet: 1, depth_feet: 3, height_feet: 7 }),
        window('Fixed:36" x 84":3005', hosts[2], [30, 6, 0], { width_feet: 3, depth_feet: 1, height_feet: 7 }),
        window('Fixed:36" x 84":3006', hosts[3], [15, 3, 0], { width_feet: 3, depth_feet: 0.4, height_feet: 7 }),
        window('Fixed:36" x 84":3007', hosts[4], [25, 0, 0], { width_feet: 3, depth_feet: 1, height_feet: 7 }),
      ],
    }) as unknown as RvtModel;
  const build = (m: RvtModel) => revitBuilding({ model: m, diagnostics: {}, glb: rvt.modelToGlb(m) }, "Windows.rvt");
  const hostedM = build(windowed([0, 1, 2, 0, undefined]));
  const freeM = build(windowed([undefined, undefined, undefined, undefined, undefined]));
  const extent = (o: BuildingModel["openings"][number]) => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const b of o.bodies)
      for (const f of facesOf(b))
        for (let k = 0; k < f.length; k++) {
          lo[k % 3] = Math.min(lo[k % 3], f[k]);
          hi[k % 3] = Math.max(hi[k % 3], f[k]);
        }
    return { lo, hi };
  };
  const sameExtent = (a: { lo: number[]; hi: number[] }, b: { lo: number[]; hi: number[] }) => a.lo.every((v, k) => near(v, b.lo[k], 0.01)) && a.hi.every((v, k) => near(v, b.hi[k], 0.01));
  const [h, u] = [hostedM.openings, freeM.openings];
  const xWall = extent(h[0]);
  const yWall = extent(h[1]);
  const free = u.map(extent);
  check(
    h.length === 5 && h[0].wall === 0 && h[1].wall === 1 && h[2].wall === 2 && h[3].wall === 0 && h[4].wall === undefined,
    `the windows are set in their walls (${h.map((o) => o.wall ?? "none").join(", ")})`,
  );
  check(
    near(xWall.hi[1] - xWall.lo[1], 10, 0.01) && near((xWall.hi[1] + xWall.lo[1]) / 2, 0, 0.01),
    `a box in a wall along x is a 10 mm panel across the wall's middle (${(xWall.hi[1] - xWall.lo[1]).toFixed(1)} mm, centred on ${((xWall.hi[1] + xWall.lo[1]) / 2).toFixed(1)})`,
  );
  check(
    near(yWall.hi[0] - yWall.lo[0], 10, 0.01) && near((yWall.hi[0] + yWall.lo[0]) / 2, 6096, 0.01),
    `a box in a wall along y is a 10 mm panel across the wall's middle (${(yWall.hi[0] - yWall.lo[0]).toFixed(1)} mm, centred on ${((yWall.hi[0] + yWall.lo[0]) / 2).toFixed(1)})`,
  );
  // every panel stays inside its wall, whatever the wall's angle: no vertex past its faces
  const inside = (o: BuildingModel["openings"][number], wall: BuildingModel["walls"][number]) => {
    const dx = wall.end.x - wall.start.x;
    const dy = wall.end.y - wall.start.y;
    const len = Math.hypot(dx, dy);
    let worst = 0;
    for (const b of o.bodies)
      for (const f of facesOf(b))
        for (let k = 0; k < f.length; k += 3) worst = Math.max(worst, Math.abs((f[k] - wall.start.x) * (-dy / len) + (f[k + 1] - wall.start.y) * (dx / len)));
    return worst <= wall.thickness / 2 + 0.01;
  };
  check(
    [0, 1, 2, 3].every((k) => h[k].bodies.every((b) => !b.box && b.color) && inside(h[k], hostedM.walls[h[k].wall!])),
    "every window in a wall is a panel inside its wall's faces, at x, y, 45 degrees and in a wall it's a box in",
  );
  check(
    sameExtent({ lo: [xWall.lo[0], xWall.lo[2]], hi: [xWall.hi[0], xWall.hi[2]] }, { lo: [free[0].lo[0], free[0].lo[2]], hi: [free[0].hi[0], free[0].hi[2]] }) &&
      sameExtent({ lo: [yWall.lo[1], yWall.lo[2]], hi: [yWall.hi[1], yWall.hi[2]] }, { lo: [free[1].lo[1], free[1].lo[2]], hi: [free[1].hi[1], free[1].hi[2]] }),
    "and along the wall and up its height, the box is as it was",
  );
  // the hole is as long along its wall as its box is, which for a window whose box is thicker than the wall is its depth
  const alongBox = (k: number) => (k === 0 ? free[k].hi[0] - free[k].lo[0] : free[k].hi[1] - free[k].lo[1]);
  check(
    [0, 1].every((k) => near(h[k].width, alongBox(k), 0.01) && near(h[k].height, u[k].height, 0.01) && near(h[k].sill, u[k].sill, 0.01)),
    `the hole in its wall is as long along the wall as its box, and as high (${[0, 1].map((k) => h[k].width.toFixed(1)).join(", ")} mm)`,
  );
  check(
    h[4].wall === undefined && h[4].bodies.every((b) => b.box) && sameExtent(extent(h[4]), free[4]),
    "a box with no host wall keeps its box",
  );
  const panels = hostedM.notes.find((n) => n.includes("plain panel"));
  check(panels?.startsWith("4 doors and windows are drawn as a plain panel in their wall") === true, `four panels are counted in the notes (${panels})`);
}

// ---- see-through materials ---------------------------------------------------------------------------

// Glass: a glTF material that blends gives its body how opaque it is, as Revit's material says; one that doesn't is solid.
{
  /** the glTF with every material blended at `alpha` */
  const blended = (from: Uint8Array, alpha: number): Uint8Array => {
    const dv = new DataView(from.buffer, from.byteOffset, from.byteLength);
    const end = 20 + dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(from.subarray(20, end))) as { materials: { alphaMode?: string; pbrMetallicRoughness: { baseColorFactor: number[] } }[] };
    for (const mat of json.materials) {
      mat.alphaMode = "BLEND";
      mat.pbrMetallicRoughness.baseColorFactor[3] = alpha;
    }
    const text = new TextEncoder().encode(JSON.stringify(json));
    const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
    padded.set(text);
    const out = new Uint8Array(20 + padded.length + from.length - end);
    out.set(from.subarray(0, 20));
    out.set(padded, 20);
    out.set(from.subarray(end), 20 + padded.length);
    const head = new DataView(out.buffer);
    head.setUint32(8, out.length, true);
    head.setUint32(12, padded.length, true);
    return out;
  };
  const bodiesOf = (b: BuildingModel) => [...b.openings, ...b.objects].flatMap((o) => o.bodies).filter((b) => !b.box);
  const glass = { model, diagnostics: {}, glb: blended(glb, 0.100000024) };
  const clear = bodiesOf(revitBuilding(glass, "Test House.rvt"));
  check(clear.length > 0 && clear.some((b) => b.opacity === 10), `a body in a material 0.9 see-through is 10% opaque (${clear.map((b) => b.opacity ?? "solid").join(", ")})`);
  check(JSON.stringify(clear) === JSON.stringify(bodiesOf(revitBuildingTs(withPlainWalls(glass), "Test House.rvt"))), "the TypeScript gives the same");
  const solidOnes = bodiesOf(revitBuilding({ model, diagnostics: {}, glb: blended(glb, 1) }, "Test House.rvt"));
  check(solidOnes.length === clear.length && solidOnes.every((b) => b.opacity === undefined), "a body in a material with no transparency has no opacity of its own");
}

// ---- grids drawn -------------------------------------------------------------------------------------

// A grid is drawn as its plan line in mm, with its name just past the end the record gives last, on
// the lowest level, in a "Grids" class; only when the read has every grid of the file.
{
  const grid = (id: number, name: string, start: [number, number], end: [number, number]): GridLine => ({
    id,
    name,
    offset: 0,
    start,
    end,
    z_feet: [0, 30],
    direction: [end[0] - start[0] || 0, end[1] - start[1] || 0] as [number, number],
  });
  const lines = [grid(1, "2", [-4938.1 / FT, 7776.6 / FT], [-4938.1 / FT, -7339.1 / FT]), grid(2, "A", [-13352.9 / FT, 2798.7 / FT], [15661.7 / FT, 2798.7 / FT])];
  const complete: GridFile = { ids: [1, 2], lines, complete: true, failed: 0 };
  const withGrids = revitBuilding({ model, diagnostics: {}, glb }, "Test House.rvt", complete);
  const gridClass = withGrids.categories.findIndex((c) => c.name === "Grids");
  const shapes = withGrids.drawing.map((d) => d.shape);
  check(gridClass >= 0 && withGrids.drawing.every((d) => d.category === gridClass && d.storey === 0), "the grids are drawn in a Grids class, on the lowest level");
  check(withGrids.drawing.length === 4 && shapes[0].kind === "line" && shapes[1].kind === "text" && shapes[1].text === "2", "each grid is a line and its name as text, two grids in four entries");
  const first = shapes[0];
  check(first.kind === "line" && near(first.a.x, -4938.1, 0.1) && near(first.b.y, -7339.1, 0.1) && near(first.a.y, 7776.6, 0.1), "the line runs from the record's start to its end, in mm");
  const tag = shapes[1];
  check(tag.kind === "text" && near(tag.at.x, -4938.1, 0.1) && near(tag.at.y, -7339.1 - 400, 0.1), "the name sits 400 mm past the grid's end");
  check(withGrids.notes.every((n) => !n.includes("grids read")), "a file with every grid read says nothing about grids in its notes");

  // part of a file's grids read: none drawn, and the note says so
  const part: GridFile = { ids: [1, 2, 3], lines, complete: false, failed: 0 };
  const partial = revitBuilding({ model, diagnostics: {}, glb }, "Test House.rvt", part);
  check(partial.drawing.length === 0 && partial.categories.every((c) => c.name !== "Grids"), "a file with some of its grids read draws none");
  check(partial.notes.some((n) => n === "2 of the file's 3 grids read, so none are drawn: a set with some missing would mislead"), "and says so in its notes, with how many of how many");

  // a file with no grid records: nothing drawn, nothing said
  const none: GridFile = { ids: [], lines: [], complete: false, failed: 0 };
  const bare2 = revitBuilding({ model, diagnostics: {}, glb }, "Test House.rvt", none);
  check(bare2.drawing.length === 0 && !bare2.notes.some((n) => n.includes("grids read")), "a file with no grid records draws nothing and says nothing of grids");

  // rvt-rs's own Grid entities, one for each storey with the lines that cross it, fill a set the records gave in part
  type Axis = { name: string; start_feet: [number, number]; end_feet: [number, number]; through_feet?: [number, number]; same_sense: boolean };
  const axis = (name: string, x: number, through_feet?: [number, number]): Axis => ({ name, start_feet: [x, 0], end_feet: [x, 30], ...(through_feet ? { through_feet } : {}), same_sense: true });
  const withModel = (axes: Axis[][], read?: GridFile) =>
    revitBuilding({ model: { ...model, entities: [...model.entities, ...[0, 1].map((storey) => ({ kind: "Grid", storey, name: "Default Grid", axes }) as RvtEntity)] }, diagnostics: {}, glb }, "Test House.rvt", read);
  const names = (b: BuildingModel) => b.drawing.flatMap((d) => (d.shape.kind === "text" ? [d.shape.text] : [])).sort().join(" ");
  const filled = withModel([[axis("2", 5), axis("3", 15)], [axis("A", 25)]], part);
  check(names(filled) === "2 3 A" && filled.drawing.length === 6 && !filled.notes.some((n) => n.includes("grids read")), `the model's own lines fill a half-read set, each once however many storeys it crosses (${names(filled)})`);
  const second = filled.drawing.find((d) => d.shape.kind === "line")?.shape;
  check(second?.kind === "line" && near(second.a.x, -4938.1, 0.1), "a line the records gave too is drawn as they gave it");
  check(names(withModel([[axis("2", 5), axis("3", 15)]])) === "2 3", "with no grids read from the records at all, the model's are drawn");
  const short = withModel([[axis("2", 5)], [axis("A", 25)]], part);
  check(short.drawing.length === 0 && short.notes.includes("2 of the file's 3 grids read, so none are drawn: a set with some missing would mislead"), "a set still short of the file's Grid records stays undrawn");
  const curved = withModel([[axis("2", 5), axis("3", 15, [18, 15])]]);
  check(curved.drawing.length === 0 && curved.notes.some((n) => n.startsWith("1 of the file's 2 grids read")), "and so does one with a line that is an arc");
}

// ---- openings cut in walls ----------------------------------------------------------------------------

// A wall 20 ft long along x from (0, 0), 6 in thick, 10 ft high, and four openings Revit cuts in it: an
// outline 2 ft wide and 7 ft high, 1 ft either side of its middle (the hole at 9 to 11 ft), a cut across
// the wall (its plane 3 ft off the wall's middle), one whose axis runs across the wall, and a floor
// opening (VoidOpening) that Rodeo does not cut. A second wall drawn as a solid shape takes a door.
const cutWall = (): Record<string, unknown> => ({
  kind: "BuildingElement",
  ifc_type: "IFCWALL",
  name: "Basic Wall:Generic - 6\":2001",
  storey_index: 0,
  location_feet: [10, 0, 0],
  rotation_radians: 0,
  extrusion: { width_feet: 20, depth_feet: 0.5, height_feet: 10 },
  property_set: { name: "Revit", properties: [{ name: "BodySource", value: { kind: "Text", value: "partition_wall_centreline" } }, { name: "Thickness", value: { kind: "LengthFeet", value: 0.5 } }] },
});
const cutEnts = [
  cutWall(),
  { kind: "WallCutOpening", host: 0, number: 1, reference_from: 0, recess: false, quantities: true, tag: "3001", name: "Basic Wall:Generic - 6\":2001", outline_feet: [[-1, 0], [1, 0], [1, 7], [-1, 7]], axis_turn_radians: 0, plane_offset_feet: 0, thickness_feet: 0.5 },
  { kind: "WallCutOpening", host: 0, number: 1, reference_from: 0, recess: false, quantities: true, tag: "3002", name: "Basic Wall:Generic - 6\":2001", outline_feet: [[-1, 0], [1, 0], [1, 7], [-1, 7]], axis_turn_radians: 0, plane_offset_feet: 3, thickness_feet: 0.5 },
  { kind: "WallCutOpening", host: 0, number: 1, reference_from: 0, recess: false, quantities: true, tag: "3003", name: "Basic Wall:Generic - 6\":2001", outline_feet: [[-1, 0], [1, 0], [1, 7], [-1, 7]], axis_turn_radians: Math.PI / 2, plane_offset_feet: 0, thickness_feet: 0.5 },
  { kind: "VoidOpening", host: 0, number: 1, tag: "3004", name: "Floor:Generic 300mm:3004", cutter_global_id: "0", reference_from: 0, depth_feet: 0.5, thickness_feet: 0.5, plane_offset_feet: 0, axis_turn_radians: 0, outline_feet: [[0, 0], [2, 0], [2, 2]] },
];
const cutModel = (entities: unknown[]): RvtModel =>
  ({ entities, classifications: [], units: [], building_storeys: [{ name: "Level 1", elevation_feet: 0 }], materials: [], material_layer_sets: [], material_profile_sets: [], representation_maps: [] }) as unknown as RvtModel;
const cutRead = cutModel(cutEnts as unknown as RvtEntity[]);
const cutB = revitBuilding({ model: cutRead, diagnostics: {}, glb: rvt.modelToGlb(cutRead) }, "Cut.rvt");
const holeOf = cutB.walls[0]?.cutOuts?.[0] ?? [];
check(cutB.walls.length === 1 && cutB.walls[0].cutOuts?.length === 1, "the wall takes the one cut that lies in it: the across, the turned and the floor opening are not holes");
check(holeOf.length === 4 && near(Math.min(...holeOf.map((p) => p.x)), 2743.2) && near(Math.max(...holeOf.map((p) => p.x)), 3352.8) && near(Math.max(...holeOf.map((p) => p.y)), 2133.6), `its hole runs 9 to 11 ft along the wall, 7 ft high from its foot (${JSON.stringify(holeOf)})`);
check(cutB.notes.includes("2 wall openings are not cut: they lie across the wall, or in a wall not drawn as a Rodeo wall"), "the two cuts that don't lie in the wall are counted in the notes");
check(cutB.notes.includes("1 opening in floors, roofs or other objects is not cut: 1 is in a wall, which takes only its wall openings"), `the floor opening, hosted by the wall, is counted in the notes (${cutB.notes.join(" | ")})`);

// ---- openings Revit cuts in floors and roofs (VoidOpening) --------------------------------------------

// Floors and roofs with a void each: a 20 by 12 ft slab (drawn as a Rodeo slab, by its outline) with a 2 ft square void
// inside it and one hanging off its left edge; a 20 by 12 ft roof (drawn as a body) with the same square void inside it.
const voidSlab = (name: string, x: number): Record<string, unknown> => ({
  kind: "BuildingElement",
  ifc_type: "IFCSLAB",
  name,
  storey_index: 0,
  location_feet: [x, 6, -1],
  rotation_radians: 0,
  extrusion: { width_feet: 20, depth_feet: 12, height_feet: 1 },
});
const voidRoof = (): Record<string, unknown> => ({
  kind: "BuildingElement",
  ifc_type: "IFCSLAB",
  predefined_type: "ROOF",
  name: "Roof:Generic 300mm:5003",
  storey_index: 0,
  location_feet: [10, 6, 0],
  rotation_radians: 0,
  extrusion: { width_feet: 20, depth_feet: 12, height_feet: 1 },
});
const square = (x0: number, y0: number, s: number): [number, number][] => [
  [x0, y0],
  [x0 + s, y0],
  [x0 + s, y0 + s],
  [x0, y0 + s],
];
const voidOf = (host: number, outline: [number, number][], tag: string): Record<string, unknown> => ({ kind: "VoidOpening", host, tag, name: "Floor:Generic 300mm:" + tag, outline_feet: outline, depth_feet: 1, reference_from: 0 });
const voidEnts = [
  voidSlab("Floor:Generic 300mm:5001", 10), // 0: the slab with the square void inside it
  voidSlab("Floor:Generic 300mm:5002", 10), // 1: the slab with the void off its edge
  voidRoof(), // 2: the roof, drawn as a body
  voidOf(0, square(0, 0, 2), "6001"), // inside slab 0: its corner at (0, 0) of the slab's own frame, two feet square
  voidOf(1, square(-11, 0, 2), "6002"), // off slab 1's left edge: from -11 to -9 ft in its frame, the slab from -10 to 10
  voidOf(2, square(0, 0, 2), "6003"), // inside the roof's body
  voidOf(2, square(-11, 0, 2), "6004"), // off the roof's left edge
];
const voidRead = cutModel(voidEnts as unknown as RvtEntity[]);
// rvt-rs cuts the openings out of the bodies it draws, but for a body past its work limit: a glTF made without the
// openings (they are last, so the others keep their places) stands for one it left whole, which Rodeo cuts itself
const voidWhole = rvt.modelToGlb(cutModel(voidEnts.filter((e) => e.kind !== "VoidOpening") as unknown as RvtEntity[]));
const voidB = revitBuilding({ model: voidRead, diagnostics: {}, glb: voidWhole }, "Voids.rvt");
const [slab0, slab1] = voidB.slabs;
const polyArea = (ring: { x: number; y: number }[]): number => Math.abs(ring.reduce((s, p, i) => s + p.x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * p.y, 0)) / 2;
const slabArea = (s: { outline: { x: number; y: number }[]; holes?: { x: number; y: number }[][] }) => polyArea(s.outline) - (s.holes ?? []).reduce((n, h) => n + polyArea(h), 0);
check(voidB.slabs.length === 2 && slab0?.holes?.length === 1 && slab1?.holes === undefined, "a slab with a void inside takes it as one hole; a slab with a void off its edge takes none");
check(near(slab0 && polyArea(slab0.holes![0]), 4 * FT * FT, 1) && near(slabArea(slab0), 20 * 12 * FT * FT - 4 * FT * FT, 1), `the slab's area is less by the square's: ${(slabArea(slab0) / FT / FT).toFixed(2)} ft² of 240 ft² (the square 4 ft²)`);
const hole0 = slab0.holes![0];
check(near(Math.min(...hole0.map((p) => p.x)), 10 * FT, 0.5) && near(Math.min(...hole0.map((p) => p.y)), 6 * FT, 0.5), "the hole sits where its outline is placed: from the host's location, in mm");
check(voidB.notes.includes("2 openings in floors, roofs or other objects are cut out of their hosts: 1 in slabs and 1 through bodies"), `the notes say how many voids are cut (${voidB.notes.filter((n) => /openings in floors/.test(n)).join(" | ")})`);
const roof = voidB.objects.find((o) => voidB.categories[o.category]?.name === "Roofs");
const roofVol = (bodies: Body[]) => Math.abs(signedVolume(bodies.flatMap((b) => triangulateBody(b))));
const roofBefore = revitBuilding({ model: cutModel([voidRoof()] as unknown as RvtEntity[]), diagnostics: {}, glb: rvt.modelToGlb(cutModel([voidRoof()] as unknown as RvtEntity[])) }, "Roof.rvt").objects[0];
check(!!roof && !!roofBefore && roof.bodies.length > 0, "the roof is drawn as a body");
if (roof && roofBefore) {
  const drop = roofVol(roofBefore.bodies) - roofVol(roof.bodies);
  check(near(drop / (FT * FT * FT), 4, 0.05), `the roof's volume is less by the square's prism: ${(drop / (FT * FT * FT)).toFixed(3)} ft³ of 4 ft³ (the square through its 1 ft depth)`);
}
check(voidB.notes.includes("2 openings in floors, roofs or other objects are not cut: 2 lie partly outside their host or outside its body"), "the two voids hanging off a slab's or roof's edge are left whole and counted");
const voidCut = revitBuilding({ model: voidRead, diagnostics: {}, glb: rvt.modelToGlb(voidRead) }, "Voids.rvt");
const roofCut = voidCut.objects.find((o) => voidCut.categories[o.category]?.name === "Roofs");
if (roofCut && roofBefore) {
  const drop = roofVol(roofBefore.bodies) - roofVol(roofCut.bodies);
  check(near(drop / (FT * FT * FT), 6, 0.05), `with the reader's own cuts the roof is less by both squares, the one off its edge by the half that is in it: ${(drop / (FT * FT * FT)).toFixed(3)} ft³ of 6 ft³`);
}
check(voidCut.notes.includes("1 opening in floors, roofs or other objects is cut out of its host: 1 in slabs and 0 through bodies") && voidCut.notes.includes("1 opening in floors, roofs or other objects is not cut: 1 lie partly outside their host or outside its body"), `and only the slabs' voids are counted then (${voidCut.notes.filter((n) => /openings? in floors/.test(n)).join(" | ")})`);

// a wall drawn as a body is not a Rodeo wall, so a door in it is not a Rodeo wall's hole: its hole is cut in the body, and the notes say so
// a curved wall (its body source says so) is drawn as a body, not as a Rodeo wall
const bodyWall = { ...cutWall(), property_set: { name: "Revit", properties: [{ name: "BodySource", value: { kind: "Text", value: "arc_wall_centreline" } }] } };
const bodyDoor = { kind: "BuildingElement", ifc_type: "IFCDOOR", name: "Single-Flush:800 x 2100:4001", storey_index: 0, location_feet: [5, 0, 0], rotation_radians: 0, extrusion: { width_feet: 3, depth_feet: 0.5, height_feet: 7 }, host_element_index: 0 };
const bodyRead = cutModel([bodyWall, bodyDoor] as unknown as RvtEntity[]);
// the wall's body left whole by rvt-rs (its glTF made with the door bound to no wall), and cut by it
const bodyWhole = rvt.modelToGlb(cutModel([bodyWall, { ...bodyDoor, host_element_index: null }] as unknown as RvtEntity[]));
const bodyB = revitBuilding({ model: bodyRead, diagnostics: {}, glb: bodyWhole }, "Body.rvt");
check(bodyB.walls.length === 0 && bodyB.openings.length === 1 && bodyB.openings[0].wall === undefined, "a door in a wall drawn as a solid shape is set with no wall to cut");
check(bodyB.notes.includes("1 hole cut in walls drawn as bodies, 0 from the opening's outline in IFC and 1 from the door's or window's own box"), `and the notes count the hole cut in it, from the door's own box (${bodyB.notes.join(" | ")})`);
const bodyCut = revitBuilding({ model: bodyRead, diagnostics: {}, glb: rvt.modelToGlb(bodyRead) }, "Body.rvt");
check(bodyCut.notes.includes("1 door or window stands in a wall drawn as a body whose body already has its hole"), `and a wall the reader cut itself is left as it is (${bodyCut.notes.join(" | ")})`);

// a body host (a floor, roof or shading device drawn as a body) is cut only where its body is solid under the void: a
// solid plate is cut, a body already open under the void (Revit's saved mesh has the hole) is left as it is, and a body
// open in part under it is left whole (cutVoids: the rays through the outline, inset from its edge)
{
  // a box as faces, one triangle each (nine numbers)
  const box = (x0: number, y0: number, x1: number, y1: number): number[][] => {
    const flat = prismTriangles([{ x: x0 * FT, y: y0 * FT }, { x: x1 * FT, y: y0 * FT }, { x: x1 * FT, y: y1 * FT }, { x: x0 * FT, y: y1 * FT }], 0, FT);
    return Array.from({ length: flat.length / 9 }, (_, k) => flat.slice(9 * k, 9 * k + 9));
  };
  // a 20 by 12 ft plate; the same plate with a 10 by 6 ft opening in it (from (5, 3) to (15, 9) ft), made of four pieces
  const plate = [{ ...flatFaces(box(0, 0, 20, 12)) }];
  const frame = [{ ...flatFaces(box(0, 0, 20, 3)) }, { ...flatFaces(box(0, 9, 20, 12)) }, { ...flatFaces(box(0, 3, 5, 9)) }, { ...flatFaces(box(15, 3, 20, 9)) }];
  const voidOver = (x0: number, y0: number, x1: number, y1: number, tag: string) => ({ kind: "VoidOpening", host: 0, tag, outline_feet: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
  const hostEnt = { kind: "BuildingElement", location_feet: [0, 0, 0], rotation_radians: 0 };
  const run = (bodies: Body[], voids: unknown[]) => {
    const obj = { bodies, storey: 0, category: 0, name: "", type: "", properties: {} };
    const recs = cutVoids([hostEnt, ...voids] as unknown as RvtEntity[], [], [obj as unknown as BuildingObject], new Map(), new Map([[0, 0]]), new Map());
    return { recs, obj };
  };
  const volOf = (bs: Body[]) => Math.abs(signedVolume(bs.flatMap((b) => triangulateBody(b))));

  const solid = run(plate, [voidOver(1, 1, 3, 3, "7001")]);
  check(solid.recs[0]?.outcome === "body" && solid.recs[0].hits === solid.recs[0].rays, `a void over solid plate is cut (${solid.recs[0]?.hits}/${solid.recs[0]?.rays} rays hit)`);
  const drop = volOf(plate) - volOf(solid.obj.bodies);
  check(near(drop / (FT * FT * FT), 4, 0.05), `the plate's volume is less by the 2 ft square through its 1 ft depth: ${(drop / (FT * FT * FT)).toFixed(3)} ft³ of 4`);

  const open = run(frame, [voidOver(7, 4, 9, 6, "7002")]);
  check(open.recs[0]?.outcome === "already open" && open.recs[0].hits === 0, `a void inside a body's opening is already open in Revit's body (${open.recs[0]?.hits}/${open.recs[0]?.rays} rays hit)`);
  check(open.obj.bodies === frame && volOf(open.obj.bodies) === volOf(frame), "and that body is left as it was");

  const part = run(frame, [voidOver(4, 4, 6, 6, "7003")]);
  check(part.recs[0]?.outcome === "part open" && part.recs[0].hits > 0 && part.recs[0].hits < part.recs[0].rays, `a void half over solid and half over the opening is part open, so left whole (${part.recs[0]?.hits}/${part.recs[0]?.rays} rays hit)`);
  check(part.obj.bodies === frame, "and that body is left as it was");

  const off = run(plate, [voidOver(19, 1, 21, 3, "7004")]);
  check(off.recs[0]?.outcome === "outside" && off.obj.bodies === plate, "a void hanging off a body's edge is left whole, and counted as outside");
}

// ---- Revit's own projects ----------------------------------------------------------------------------

/** The rst samples' levels, mm, as their datum frames give them (rvtLevelFrames.ts) in every year that reads them. */
const RST_LEVELS: Record<string, number> = {
  "FOUNDATION-2700": -2700, Foundation: -1200, "Level Lower": -550, "Level 1": 0, "Ref Beam system": 2439, "Level 2": 3000, "Top of Parapet": 6000, "Roof Level": 9000,
};

/** The public projects with doors and windows in their walls (2026-12-07): walls, doors and windows read, holes they and the wall cuts make. */
const OPENING_HOLES: Record<string, { walls: number; openings: number; doorHoles: number; cutHoles: number; inBody: number }> = {
  "2018-dosymep_rac_basic_sample_project.rvt": { walls: 46, openings: 33, doorHoles: 22, cutHoles: 44, inBody: 4 },
  "2020-dosymep_rac_advanced_sample_project.rvt": { walls: 143, openings: 124, doorHoles: 107, cutHoles: 34, inBody: 0 },
  "2023-dosymep_rac_basic_sample_project.rvt": { walls: 46, openings: 33, doorHoles: 22, cutHoles: 44, inBody: 4 },
  "2025-dosymep_rac_basic_sample_project.rvt": { walls: 46, openings: 33, doorHoles: 22, cutHoles: 41, inBody: 4 },
  "magnetar_2024_Core_Interior.rvt": { walls: 360, openings: 138, doorHoles: 138, cutHoles: 1, inBody: 0 },
};

const samples = process.env.RVT_SAMPLES;
if (samples) {
  const names = readdirSync(samples)
    .filter((n) => /\.rvt$/i.test(n))
    .sort();
  check(names.length > 0, `RVT_SAMPLES holds Revit projects (${names.length})`);
  for (const name of names) {
    const t0 = performance.now();
    try {
      const bytes = new Uint8Array(readFileSync(join(samples, name)));
      const read = readWith(rvt, bytes);
      const t1 = performance.now();
      // every Element ID the import gives is the ElementId of a record in the file (type_guid)
      const recordIds = new Set(read.model.entities.filter((e) => e.kind === "BuildingElement" && e.type_guid).map((e) => String(e.type_guid)));
      const built = revitBuilding(read, name);
      // the grids: all of them drawn as the read lines when the read has every one, none (and a note) when it has some
      // as the building step takes them: the records' grids, filled from the model's own where they are not all read
      const grids = fullerGrids(read.model, gridsOfFile(rvt, bytes, readCompoundFile))!;
      const withGrids = revitBuilding(read, name, grids);
      // the levels read from the records (rvt-rs gives no storeys on the 2016 to 2027 samples): each becomes a storey
      const tl0 = performance.now();
      const levelFile = levelsOfFile(rvt, bytes, readCompoundFile);
      const levelMs = Math.round(performance.now() - tl0);
      const built2 = revitBuilding(read, name, undefined, levelFile);
      if (!read.model.building_storeys.length) {
        const zeroRead = levelFile.levels.some((l) => l.elevation_feet === 0);
        const expected = levelFile.levels.length ? levelFile.levels.length + (zeroRead ? 0 : 1) : 1;
        const atZero = built2.storeys.find((s) => near(s.elevation, 0));
        check(built2.storeys.length === expected && atZero?.name === "Level 1", `${name}: ${built2.storeys.length} storeys from the ${levelFile.levels.length} levels read of ${levelFile.records} Level records, Level 1 at zero (${built2.storeys.map((s) => `${s.name} ${Math.round(s.elevation)}`).join(", ")})`);
        // the rst samples are one project saved in each year: a level read in any year is at the same height
        if (name.includes("rst_basic")) {
          const off = built2.storeys.filter((s) => RST_LEVELS[s.name] === undefined || !near(s.elevation, RST_LEVELS[s.name]));
          check(off.length === 0, `${name}: every level read is at its height in the other years (${off.map((s) => `${s.name} ${Math.round(s.elevation)}`).join(", ") || "all"})`);
        }
        if (name.startsWith("2024-")) {
          const l2 = built2.storeys.find((s) => s.name === "Level 2");
          check(built2.storeys.length === 8 && near(l2?.elevation, 3000), `${name}: its 8 levels are storeys, Level 2 at 3000 mm (its datum frame)`);
        }
      } else {
        check(built2.storeys.length === built.storeys.length, `${name}: rvt-rs's storeys stand, the records unused`);
      }
      const gridShapes = withGrids.drawing.filter((d) => withGrids.categories[d.category]?.name === "Grids");
      if (grids.ids.length === 0) check(gridShapes.length === 0, `${name}: no grid records, no grids drawn`);
      else if (grids.complete) {
        const lines = gridShapes.filter((d) => d.shape.kind === "line").map((d) => d.shape);
        const tags = gridShapes.filter((d) => d.shape.kind === "text").map((d) => d.shape);
        const right = grids.lines.every((g, i) => {
          const l = lines[i];
          const t = tags[i];
          return l?.kind === "line" && t?.kind === "text" && near(l.a.x, g.start[0] * FT, 0.5) && near(l.a.y, g.start[1] * FT, 0.5) && near(l.b.x, g.end[0] * FT, 0.5) && near(l.b.y, g.end[1] * FT, 0.5) && t.text === g.name;
        });
        check(lines.length === grids.lines.length && tags.length === grids.lines.length && right, `${name}: its ${grids.lines.length} grids drawn as the read lines, each with its name`);
        // written into a drawing, the grids add two 2D objects each (line and name) and nothing else changes
        // (the model's own grids are left off to compare: the building step draws them unasked)
        const plainWritten = writeBuilding(openVwx(blankDrawing(built.units)), { ...built, drawing: built.drawing.filter((d) => built.categories[d.category]?.name !== "Grids") });
        const gridWritten = writeBuilding(openVwx(blankDrawing(withGrids.units)), withGrids);
        check(gridWritten.drawing - plainWritten.drawing === 2 * grids.lines.length && gridWritten.walls === plainWritten.walls && gridWritten.layers.length === plainWritten.layers.length, `${name}: written, the grids add ${2 * grids.lines.length} 2D objects and nothing else changes`);
      } else {
        check(gridShapes.length === 0 && withGrids.notes.some((n) => n.includes("none are drawn")), `${name}: ${grids.lines.length} of ${grids.ids.length} grids read, none drawn, said so`);
      }
      const ids = [...built.walls, ...built.slabs, ...built.openings, ...built.objects, ...(built.rooms ?? [])].map((o) => o.properties.Revit?.find((p) => p.name === "Element ID")?.value);
      check(ids.every((v) => recordIds.has(String(v))) && ids.filter((v) => v !== undefined).length > 0 === (recordIds.size > 0), `${name}: ${ids.filter((v) => v !== undefined).length} Element IDs, each a record's ElementId`);
      // the openings in walls: a door or window in a Rodeo wall takes its hole, and each wall cut that lies in its wall
      // is a hole too (rvt-rs's WallCutOpening and WallProfileOpening); the counts are the ones the public files give
      const doorHoles = built.openings.filter((o) => o.wall !== undefined).length;
      const cutHoles = built.walls.reduce((n, w) => n + (w.cutOuts?.length ?? 0), 0);
      const hostedInWall = read.model.entities.filter((e) => e.kind === "BuildingElement" && (e.ifc_type === "IFCDOOR" || e.ifc_type === "IFCWINDOW") && e.host_element_index != null && read.model.entities[e.host_element_index]?.ifc_type === "IFCWALL").length;
      const expected = OPENING_HOLES[name];
      if (expected) {
        check(built.walls.length === expected.walls && built.openings.length === expected.openings && doorHoles === expected.doorHoles && cutHoles === expected.cutHoles && hostedInWall - doorHoles === expected.inBody, `${name}: ${built.walls.length} walls, ${built.openings.length} doors and windows, ${doorHoles} holes for them (of ${hostedInWall} hosted by a wall), ${cutHoles} wall cuts holed (${built.notes.filter((n) => /not cut|stand in/.test(n)).join("; ") || "none left out"})`);
      }
      const d = revitDrawing(read, name, undefined, undefined, levelFile);
      const t2 = performance.now();
      const back = openVwx(d.bytes).doc;
      const tops = back.layers().flatMap((l) => back.objects(l.id).filter((o) => !o.parentId));
      const walls = tops.filter((o) => o.typeName === "wall").length;
      const withRecords = tops.filter((o) => back.records(o.id).length > 0).length;
      const w = d.written;
      const elements = w.walls + w.slabs + w.openings + w.objects;
      check(
        back.stories().length === w.layers.length && walls === w.walls && allSpaces(back).length === w.rooms && withRecords >= elements && Object.keys(w.failed).length === 0,
        `${name}: ${w.layers.length} levels, ${w.walls} walls, ${w.slabs} floors, ${w.openings} doors and windows, ${w.objects} others (${w.symbols} symbols), ${w.drawing} 2D, ${w.rooms} rooms; ${withRecords} with records; ` +
          `read ${Math.round(t1 - t0)} ms, levels ${levelMs} ms, made ${Math.round(t2 - t1)} ms, ${(d.bytes.length / 1048576).toFixed(1)} MB${Object.keys(w.failed).length ? `; failed ${JSON.stringify(w.failed)}` : ""}`,
      );
    } catch (err) {
      check(false, `${name}: opens (${err instanceof Error ? err.message : String(err)})`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exitCode = 1;
