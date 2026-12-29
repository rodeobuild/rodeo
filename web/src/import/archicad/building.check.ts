// Checks turning a decoded Archicad file into a building model, under Node. Run from web/:
//   npx tsx src/import/archicad/building.check.ts
// A hand-made reading (two stories, a hotlinked module's story, a wall on its outside face with a
// door in it, a curved wall, a sloped roof, a slab with a hole, a column, an object, an element on
// a layer the file doesn't list, a hidden layer, floor plan lines and a fill with a hole, a line
// in a section, and a profiled wall whose cached outline Archicad left a bay off it) made into a
// model: storeys at their levels, the wall on its centreline at its heights, the door in it at its
// sill, the curved wall as a body, the profiled wall from its reference line, the roof's underside rising
// from its pivot line, the module's own copy not drawn, the section's line and an object placed in it in its view, the pens' colours and
// weights, the fill as one outline round its hole. Then the model is written into a blank drawing,
// saved and opened again. The end-to-end run on real files is app/archicadImport.check.ts.

import { facesOf, facesOfMaybe, flatFaces } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { mayHaveAlpha, solidPixels } from "../../app/archicadPictures.ts";
import { writeBuilding } from "../../app/buildingWrite.ts";
import type { ArchicadAttributes } from "@rodeo.build/archicad/attributes";
import { arcPoints, archicadBuilding, cutBodies, edgeChains, helperLayers, panelBox, panelPartBodies, panelSlab, revolvedFaces } from "@rodeo.build/archicad/building";
import { memberSection } from "@rodeo.build/archicad/bodies";
import { averageOf, imageFileKey, libraryImages } from "@rodeo.build/archicad/imageColors";
import { solidVolume } from "@rodeo.build/vwx/wallCut3d";
import type { Construction, Opening, Roof, Slab, Wall } from "@rodeo.build/archicad/construction";
import type { DraftArc, DraftFill, DraftLine, DraftText, DraftZone, Drafting } from "@rodeo.build/archicad/drafting";
import type { LibParts, PlacedObject, WallOpening } from "@rodeo.build/archicad/libparts";
import { BACK_NONE, BACK_OWN, BACK_WINDOW, type ViewDrawing } from "@rodeo.build/archicad/geometry";
import type { DrawnPictures } from "@rodeo.build/archicad/drawingPictures";
import type { PlacedDrawing } from "@rodeo.build/archicad/placedDrawings";
import { railingPartsOnTheirLine, type ArchicadRead } from "@rodeo.build/archicad/read";
import type { Beam, Column, Structure } from "@rodeo.build/archicad/structure";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number | undefined, b: number, slack = 0.01): boolean => a !== undefined && Math.abs(a - b) <= slack;

const F0 = "f0".repeat(16);
const F1 = "f1".repeat(16);
const FM = "fm".repeat(16);
const story = (guid: string, index: number, name: string, level: number) => ({ guid, index, name, level, height: 3, showOnSections: true });
const pen = (index: number, r: number, weight: number) => ({ index, color: { r, g: 0, b: 0 }, weight, description: "" });
const db = {
  database: "db",
  layerCombinations: [],
  pens: { tables: [], model: 1, modelPens: [pen(1, 0, 0.13), pen(5, 255, 0.5), pen(9, 128, 0.25)] },
  buildingMaterials: [],
  composites: [],
  profiles: [],
  fills: [
    { guid: "fill", index: 2, name: "Solid", kind: "solid", scaled: false, forCut: false, forDrafting: true, forCover: true, pattern: [], spacing: { x: 0, y: 0 }, angle: 0, percent: 1, lines: [], image: null },
    // lines 0.1 m apart with the model; and, turned upright, lines and dashes 1 mm apart on paper
    { guid: "lines", index: 3, name: "Lines", kind: "vectorial", scaled: true, forCut: false, forDrafting: true, forCover: true, pattern: [], spacing: { x: 0.1, y: 0.1 }, angle: 0, percent: 0, lines: [{ spacing: 1, angle: 0, offset: 0, origin: { x: 0, y: 0.5 }, dashes: [] }], image: null },
    { guid: "fade", index: 5, name: "Linear gradient", kind: "linear-gradient", scaled: false, forCut: false, forDrafting: true, forCover: true, pattern: [], spacing: { x: 0, y: 0 }, angle: 0, percent: 0, lines: [], image: null },
    // a running bond: a 0.4 m line, a half circle, a dot and a filled 0.1 m square per 0.5 m cell, rows offset by a quarter
    { guid: "bond", index: 6, name: "Bond", kind: "symbol", scaled: true, forCut: false, forDrafting: true, forCover: true, pattern: [], spacing: { x: 1, y: 1 }, angle: 0, percent: 0, lines: [], image: null, symbol: { x: { x: 0.5, y: 0 }, y: { x: 0.25, y: 0.5 }, dots: [{ x: 0.2, y: 0.2 }], lines: [[{ x: 0, y: 0.1 }, { x: 0.4, y: 0.1 }]], arcs: [{ from: { x: 0.1, y: 0.3 }, centre: { x: 0, y: 0.3 }, angle: Math.PI }], shapes: [{ points: new Float64Array([0.45, 0.35, 0.55, 0.35, 0.55, 0.45, 0.45, 0.45, 0.45, 0.35]), ends: new Uint32Array([5]), arcs: new Float64Array() }] } },
    { guid: "grass", index: 7, name: "Grass", kind: "image", scaled: true, forCut: false, forDrafting: true, forCover: true, pattern: [], spacing: { x: 0, y: 0 }, angle: 0, percent: 0, lines: [], image: "Grass 01" },
    { guid: "dashes", index: 4, name: "Dashes", kind: "vectorial", scaled: false, forCut: false, forDrafting: true, forCover: true, pattern: [], spacing: { x: 0.001, y: 0.001 }, angle: Math.PI / 2, percent: 0, lines: [{ spacing: 1, angle: 0, offset: 0, origin: { x: 0, y: 0.5 }, dashes: [0.5, 0.5] }], image: null },
  ],
  lineTypes: [],
  zoneCategories: [],
};
const attributes = {
  ...db,
  stories: [story(F0, 0, "Ground Floor", 0), story(F1, 1, "First Floor", 3)],
  layers: [
    { guid: "l1", index: 1, name: "Walls", hidden: false, locked: false, wireframe: false, intersectionGroup: 1 },
    { guid: "l2", index: 2, name: "Furniture", hidden: true, locked: false, wireframe: false, intersectionGroup: 1 },
  ],
  surfaces: [{ guid: "s1", index: 1, name: "Paint", color: { r: 255, g: 255, b: 255 }, ambient: 0, diffuse: 0, specular: 0, transparency: 0, shine: 0, transparencyAttenuation: 0, specularColor: { r: 0, g: 0, b: 0 }, emissionColor: { r: 0, g: 0, b: 0 }, emissionAttenuation: 0, fill: 0, texture: null }],
  modules: [{ ...db, database: "module", stories: [story(FM, 0, "Module Ground", 0)], layers: [], surfaces: [] }],
  geoLocation: null,
  problems: {},
} as unknown as ArchicadAttributes;

const square = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const poly = (...contours: { x: number; y: number }[][]) => ({ contours, arcs: [], vertexIds: contours.map((c) => c.map((_, k) => k)) });
const base = (guid: string, floor: string, story: number, layer: number) => ({ guid, id: guid.toUpperCase(), floor, story, layer, version: 29 as const });
const surface = { index: 1, overridden: false };
const wall = (guid: string, extra: Partial<Wall>): Wall =>
  ({
    ...base(guid, F1, 1, 1),
    begin: { x: 0, y: 0 },
    end: { x: 5, y: 0 },
    arcAngle: 0,
    centre: null,
    thickness: 0.3,
    endThickness: 0.3,
    bottomOffset: 0.1,
    height: 2.7,
    topOffset: 0,
    topFloor: null,
    referenceLocation: 0,
    referenceOffset: 0,
    flipped: false,
    // the reference line on the outside face, the wall to its right
    faces: { outside: 0, insideBegin: -0.3, insideEnd: -0.3 },
    profileType: 0,
    slantAlpha: Math.PI / 2,
    slantBeta: Math.PI / 2,
    structure: "basic",
    buildingMaterial: 0,
    composite: 0,
    profileObject: null,
    surfaces: [surface, surface, surface],
    footprint: poly(square(0, -0.3, 5, 0)),
    box: null,
    openings: [],
    gables: [],
    crops: [],
    polygon: null,
    ...extra,
  }) as Wall;
const opening = (guid: string, host: string, extra: Partial<Opening>): Opening => ({
  ...base(guid, F1, 1, 1),
  host,
  database: null,
  shape: 1,
  width: 1,
  height: 1,
  anchor: 1,
  origin: { x: 0, y: 0, z: 0 },
  axisX: { x: 1, y: 0, z: 0 },
  axisY: { x: 0, y: 0, z: 1 },
  extrusion: { x: 0, y: 1, z: 0 },
  polygon: null,
  ...extra,
});
const construction: Construction = {
  walls: [
    wall("wall", {}),
    // a curved wall: a quarter circle about (10, 0)
    wall("curve", { begin: { x: 11, y: 0 }, end: { x: 10, y: 1 }, arcAngle: Math.PI / 2, centre: { x: 10, y: 0 }, footprint: poly(square(10, 0, 11, 1)) }),
    wall("module", { floor: FM }),
    wall("stray", { layer: 99, begin: { x: 0, y: 5 }, end: { x: 5, y: 5 } }),
    // the wall's continuation, drawn the other way: an opening placed on the wall past its end is cut here
    wall("beyond", { begin: { x: 9, y: 0 }, end: { x: 6, y: 0 } }),
    // a complex-profile wall Archicad cached no outline for
    wall("profiled", { structure: "profile", footprint: null, begin: { x: 0, y: 10 }, end: { x: 5, y: 10 } }),
    // a slanted wall (80°, as one of Jooste's), its inside face +y of its outside one: 2 m tall (its top on the story
    // above, 3 m up, less 1 m), so its top runs 2/tan 80° toward the outside face (-y); and one kept at 90°, upright
    wall("leaning", { begin: { x: 0, y: 30 }, end: { x: 3, y: 30 }, faces: { outside: 0, insideBegin: 0.2, insideEnd: 0.2 }, footprint: null, profileType: 1, slantAlpha: (80 * Math.PI) / 180, bottomOffset: 0, height: 2 }),
    wall("sips", { begin: { x: 0, y: 40 }, end: { x: 3, y: 40 }, footprint: null, profileType: 1, slantAlpha: Math.PI / 2 }),
    // a wall of no thickness with no outline stored (as ten in Graphisoft Japan's structural sample): left out, counted
    wall("plane", { begin: { x: 0, y: 50 }, end: { x: 4, y: 50 }, thickness: 0, endThickness: 0, footprint: null, polygon: null, faces: { outside: 0, insideBegin: 0, insideEnd: 0 } }),
    // a flipped profile wall whose outside face is 0.115 off its line: its profile (a gable, 4 m across, from 1 m
    // below its foot to 2 m above) runs from that face against its left normal (+y), so from y 20.115 to 16.115
    wall("gable", {
      structure: "profile", flipped: true, footprint: null, begin: { x: 0, y: 20 }, end: { x: 2, y: 20 }, faces: { outside: 0.115, insideBegin: -3.885, insideEnd: -3.885 },
      profileParts: [{ buildingMaterial: 1, fill: 1, fillPen: 1, fillBackgroundPen: -1, contours: [{ points: [{ x: 0, y: -1 }, { x: 4, y: -1 }, { x: 2, y: 2 }, { x: 0, y: -1 }], arcs: [] }] }],
    }),
    // one whose cached outline is a bay along from it (a copy moved without being redrawn)
    wall("drifted", { structure: "profile", footprint: poly(square(6, 11.7, 11, 12)), begin: { x: 0, y: 12 }, end: { x: 5, y: 12 } }),
  ],
  slabs: [
    {
      ...base("slab", F0, 0, 1),
      level: 0,
      referencePlane: 0,
      offsetFromTop: 0,
      thickness: 0.25,
      top: 0,
      outline: poly(square(0, 0, 4, 4), square(1, 1, 2, 2)),
      structure: "basic",
      buildingMaterial: 0,
      composite: 0,
      surfaces: { top: surface, bottom: surface, side: null },
      edges: [],
      box: null,
    } as Slab,
  ],
  // a hole in the wall from its foot, placed by the middle of its top; one past the wall's end; one
  // through the slab, placed by its middle from the slab's first corner; one across the slab's edge
  openings: [
    opening("hole", "wall", { anchor: 2, origin: { x: 1.5, y: 0, z: 2 }, width: 1, height: 2 }),
    opening("past", "wall", { anchor: 2, origin: { x: 7, y: 0, z: 2 }, width: 1, height: 2 }),
    opening("lost", "wall", { anchor: 2, origin: { x: 20, y: 0, z: 2 }, width: 1, height: 2 }),
    opening("shaft", "slab", { origin: { x: 3, y: 3, z: 0 }, axisY: { x: 0, y: 1, z: 0 }, extrusion: { x: 0, y: 0, z: 1 }, width: 0.5, height: 0.5 }),
    opening("notch", "slab", { origin: { x: 4, y: 0.5, z: 0 }, axisY: { x: 0, y: 1, z: 0 }, extrusion: { x: 0, y: 0, z: 1 }, width: 1, height: 0.4 }),
  ],
  roofs: [
    {
      ...base("roof", F0, 0, 1),
      thickness: 0.2,
      pivot: { begin: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      side: 1,
      slope: Math.PI / 6,
      level: 3,
      outline: poly(square(0, 0, 10, 5)),
      structure: "basic",
      buildingMaterial: 0,
      composite: 0,
      surfaces: [surface, surface],
      edges: [],
      openings: [],
    } as Roof,
    // a roof of no thickness (a plane the project keeps as a roof)
    {
      ...base("plane", F0, 0, 1),
      thickness: 0,
      pivot: { begin: { x: 0, y: 20 }, end: { x: 10, y: 20 } },
      side: 1,
      slope: 0.1,
      level: 3,
      outline: poly(square(0, 20, 10, 25)),
      structure: "basic",
      buildingMaterial: 0,
      composite: 0,
      surfaces: [surface, surface],
      edges: [],
      openings: [],
    } as Roof,
  ],
  meshes: [],
  // a morph of edges only (as Jooste's section outlines): a 1 m square at 2 m up, with a tail off one corner
  morphs: [
    {
      ...base("wire", F0, 0, 1),
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
      body: "wb",
      positions: new Float64Array([50, 50, 2, 51, 50, 2, 51, 51, 2, 50, 51, 2, 50, 52, 2]),
      triangles: new Uint32Array(0),
      triangleSurfaces: new Int32Array(0),
      edges: new Uint32Array([0, 1, 1, 2, 2, 3, 3, 0, 3, 4]),
      failedPolygons: 0,
    } as unknown as Construction["morphs"][number],
  ],
  shells: [],
  problems: {},
};
const structure = {
  beams: [
    {
      ...base("beam", F0, 0, 1),
      id: "OWNPROFILE",
      begin: { x: 0, y: 20 },
      end: { x: 4, y: 20 },
      level: 2,
      slant: 0,
      arc: 0,
      anchor: 4,
      mirrored: false,
      axis: null,
      // profile 93, which the project's attributes don't have: drawn from the segment's own copy, 0.24 m square
      segments: [{ guid: "bseg", section: { kind: "profile", profileObject: "p", profile: 93, parts: [{ buildingMaterial: 1, fill: 1, fillPen: 1, fillBackgroundPen: -1, contours: [{ points: [{ x: -0.12, y: -0.12 }, { x: 0.12, y: -0.12 }, { x: 0.12, y: 0.12 }, { x: -0.12, y: 0.12 }, { x: -0.12, y: -0.12 }], arcs: [] }] }] }, bounds: null, material: null, surface: 1 }],
    } as unknown as Beam,
    // a half-round beam, turning counter-clockwise from (0, 30) to (4, 30): round through (2, 28)
    {
      ...base("arcbeam", F0, 0, 1),
      begin: { x: 0, y: 30 }, end: { x: 4, y: 30 }, level: 2, slant: 0, arc: Math.PI, anchor: 4, axis: null,
      segments: [{ guid: "aseg", section: { kind: "rectangular", width: 0.2, height: 0.4 }, bounds: null, material: null, surface: 1 }],
    } as unknown as Beam,
  ],
  columns: [
    {
      ...base("column", F0, 0, 1),
      origin: { x: 2, y: 2 },
      bottomOffset: 0,
      topOffset: 0,
      topFloor: F1,
      storedHeight: 2,
      height: null,
      rotation: 0,
      slant: Math.PI / 2,
      slantDirection: 0,
      axis: null,
      anchor: 4,
      mirrored: false,
      segments: [{ guid: "seg", section: { kind: "rectangular", width: 0.3, height: 0.4 }, bounds: null, material: null, surface: 1 }],
    } as Column,
    // a column leaning as its 3D cache has it (3 m across for 4 m up), and one that keeps a slant but stands upright
    {
      ...base("lean", F0, 0, 1),
      origin: { x: 8, y: 8 }, bottomOffset: 0, topOffset: 0, topFloor: null, storedHeight: 0, height: 5, rotation: 0, slant: Math.atan2(4, 3), slantDirection: 0, anchor: 4, mirrored: false,
      axis: { begin: { x: 8, y: 8, z: 0 }, end: { x: 11, y: 8, z: 4 } },
      segments: [{ guid: "lseg", section: { kind: "circular", diameter: 0.2 }, bounds: null, material: null, surface: 1 }],
    } as Column,
    {
      ...base("post", F0, 0, 1),
      origin: { x: 9, y: 9 }, bottomOffset: 0, topOffset: 0, topFloor: null, storedHeight: 2, height: 2, rotation: 0, slant: (50 * Math.PI) / 180, slantDirection: 0, anchor: 4, mirrored: false,
      axis: { begin: { x: 9, y: 9, z: 0 }, end: { x: 9, y: 9, z: 2 } },
      segments: [{ guid: "pseg", section: { kind: "circular", diameter: 0.08 }, bounds: null, material: null, surface: 1 }],
    } as Column,
  ],
  curtainWalls: [],
  stairs: [],
  railings: [],
  problems: {},
} as unknown as Structure;
const placed = { group: null, database: null, libPart: { reference: "r", fileName: "Door.gsm", name: "Door 1", mainGuid: "", revisionGuid: "", subtype: "", library: "", userParams: null, currentParams: null, programParams: null }, params: [{ name: "gs_frame", type: "length", code: 2, value: 0.05, dims: null, flags: 0 }] };
const libparts = {
  doors: [
    {
      ...placed,
      guid: "door",
      floor: F1,
      layer: 0,
      id: "D1",
      wall: "wall",
      width: 0.9,
      height: 2.1,
      along: 2.5,
      sill: 0,
      head: 2.1,
      sillFrom: "story",
      mirrored: false,
      otherSide: false,
      refSide: false,
      anchor: 0,
      reveal: false,
      revealDepthFromSide: 0,
      revealDepthOffset: 0,
      jambDepthHead: 0,
      jambDepthSill: 0,
      jambDepth: 0,
      jambDepth2: 0,
      marker: null,
    } as WallOpening,
  ],
  // a window in the same wall that Archicad keeps on the story below, its sill measured from that story
  windows: [{ ...placed, guid: "low", floor: F0, layer: 0, id: "W0", wall: "wall", width: 0.6, height: 1, along: 1, sill: 3.5, head: 4.5, sillFrom: "story", mirrored: false, otherSide: false, refSide: false, anchor: 0, reveal: false, revealDepthFromSide: 0, revealDepthOffset: 0, jambDepthHead: 0, jambDepthSill: 0, jambDepth: 0, jambDepth2: 0, marker: null } as WallOpening],
  skylights: [],
  objects: [
    { ...placed, guid: "chair", floor: F0, layer: 2, id: "C1", position: { x: 1, y: 1, z: 0 }, angle: 0, mirrored: false, a: 0.5, b: 0.6, height: 0.9, owner: null } as PlacedObject,
    { ...placed, guid: "tree", database: "sec", floor: null, layer: 1, id: "TREE", position: { x: 40, y: 0, z: 0 }, angle: 0, mirrored: false, a: 2, b: 2, height: 5, owner: null } as PlacedObject,
    { ...placed, guid: "stamp", floor: null, layer: 1, id: "STAMP", position: { x: 1.5, y: 1.5, z: 0 }, angle: 0, mirrored: false, a: 1, b: 1, height: 0, owner: null } as PlacedObject,
    { ...placed, libPart: { ...placed.libPart, name: "Built-in Story Marker", subtype: "7A407B90-0000-0000-0000-000000000000" }, guid: "marker", floor: F0, layer: 1, id: "", position: { x: 0, y: 0, z: 0 }, angle: 0, mirrored: false, a: 0, b: 0, height: 0, owner: null } as PlacedObject,
    // a grid line's marker from Archicad's own library (not in the project), 1 × 1 as some are stored: its line
    // 10 m down from (60, 10), a bubble at its end only, on every story
    {
      ...placed, libPart: { ...placed.libPart, fileName: "Standard grid marker.gsm", name: "Standard grid marker", subtype: "31759AEF-8A25-4BAC-A237-48E1094B43E7" }, guid: "grid", floor: F0, layer: 1, id: "", position: { x: 60, y: 10, z: 0 }, angle: -Math.PI / 2, mirrored: false, a: 1, b: 1, height: 1, owner: null,
      params: [{ name: "AC_Length", value: 10 }, { name: "AC_MarkerSize", value: 10 }, { name: "AC_MarkerText_1", value: "B" }, { name: "AC_MarkerStart", value: false }, { name: "AC_MarkerEnd", value: true }, { name: "AC_StoryVisibility_i", value: 1 }].map((q) => ({ ...q, type: "length", code: 2, dims: null, flags: 0 })),
    } as unknown as PlacedObject,
    // a layout's drawing title, where it stands on its sheet
    { ...placed, libPart: { ...placed.libPart, name: "Built-in Drawing Title", subtype: "E861C53A-AE47-47A1-8AE8-D815C1B6E49A" }, guid: "title", floor: null, layer: 1, id: "", position: { x: 0.5, y: 1, z: 0 }, angle: 0, mirrored: false, a: 0.2, b: 0.05, height: 0, owner: null } as PlacedObject,
    // section A-A along x = 70 from y 10 to y -10, broken at y 0, and an elevation's marker
    ...[
      { guid: "sa", y: 10, mirrored: false },
      { guid: "sb", y: -10, mirrored: true },
      { guid: "sc", y: 0, mirrored: false },
    ].map(({ guid, y, mirrored }) => ({ ...placed, libPart: { ...placed.libPart, name: "Built-in Section Marker" }, params: [{ name: "AC_MarkerText_1", value: "A-A" }, { name: "AC_MarkerSize", value: 6 }], guid, floor: null, layer: 1, id: "", position: { x: 70, y, z: 0 }, angle: 0, mirrored, a: 1, b: 1, height: 0, owner: { kind: "section segment", guid: "secA" } }) as unknown as PlacedObject),
    { ...placed, libPart: { ...placed.libPart, name: "Built-in Elevation Marker" }, params: [{ name: "AC_MarkerText_1", value: "E-01" }], guid: "elev", floor: null, layer: 1, id: "", position: { x: 80, y: 0, z: 0 }, angle: 0, mirrored: false, a: 1, b: 1, height: 0, owner: { kind: "section segment", guid: "elevA" } } as unknown as PlacedObject,
    { ...placed, libPart: { ...placed.libPart, name: "Built-in Story Marker" }, guid: "smark", floor: null, layer: 1, id: "", position: { x: 0, y: 0, z: 0 }, angle: 0, mirrored: false, a: 2, b: 1, height: 0, owner: { kind: "section segment", guid: "elevA" } } as unknown as PlacedObject,
    { ...placed, guid: "panel", floor: null, layer: 2, id: "", position: { x: 0, y: 0, z: 0 }, angle: 0, mirrored: false, a: 1, b: 1, height: 1, owner: { kind: "railing post", guid: "r" } } as PlacedObject,
  ],
  lamps: [],
  libraryParts: [],
  problems: {},
} as unknown as LibParts;
const where = { story: 0, layer: 1, order: 0, sequence: 0, owner: "plan", ownerKind: "floorPlan" as const, floor: F0, group: null };
const flat = (...contours: { x: number; y: number }[][]) => ({
  points: Float64Array.from(contours.flatMap((c) => c.flatMap((p) => [p.x, p.y]))),
  ends: Uint32Array.from(contours.map((_, k) => contours.slice(0, k + 1).reduce((n, c) => n + c.length, 0))),
  arcs: new Float64Array(0),
});
const drafting = {
  databases: new Map([["sec", "section"]]),
  databaseNames: new Map(),
  sheets: new Map(),
  lines: [
    { ...where, guid: "line", pen: 5, lineType: 1, begin: { x: 0, y: 0 }, end: { x: 1, y: 0 } } as DraftLine,
    { ...where, guid: "cut", owner: "sec", ownerKind: "section", floor: null, pen: 5, lineType: 1, begin: { x: 0, y: 0 }, end: { x: 1, y: 0 } } as DraftLine,
  ],
  arcs: [],
  polylines: [],
  splines: [],
  fills: [
    {
      ...where,
      guid: "fill",
      id: "",
      shape: flat(square(0, 0, 4, 4), square(1, 1, 2, 2)),
      fill: 2,
      pen: 9,
      backgroundPen: -1,
      contourPen: 1,
      contourLineType: 1,
      contourShown: false,
      orientation: 0,
      origin: { x: 0, y: 0 },
      matrix: [1, 0, 0, 1],
      areaText: null,
    } as DraftFill,
    { ...where, guid: "hatch", id: "", shape: flat(square(10, 0, 11, 1)), fill: 3, pen: 9, backgroundPen: -1, contourPen: 1, contourLineType: 1, contourShown: false, orientation: 0, origin: { x: 0, y: 0 }, matrix: [1, 0, 0, 1], areaText: null } as DraftFill,
    // laid by its own axes, as Gino's are: from its right edge 0.15 m to its left
    { ...where, guid: "faded", id: "", shape: flat(square(30.85, 0, 31, 0.3)), fill: 5, pen: 9, backgroundPen: -1, contourPen: 1, contourLineType: 1, contourShown: false, orientation: 2, origin: { x: 31, y: 0.15 }, matrix: [-0.15, 0, 0, 1], areaText: null } as DraftFill,
    { ...where, guid: "bonded", id: "", shape: flat(square(40, 0, 41, 1)), fill: 6, pen: 9, backgroundPen: -1, contourPen: 1, contourLineType: 1, contourShown: false, orientation: 0, origin: { x: 0, y: 0 }, matrix: [1, 0, 0, 1], areaText: null } as DraftFill,
    { ...where, guid: "lawn", id: "", shape: flat(square(50, 0, 51, 1)), fill: 7, pen: 9, backgroundPen: 1, contourPen: 1, contourLineType: 1, contourShown: false, orientation: 0, origin: { x: 0, y: 0 }, matrix: [1, 0, 0, 1], areaText: null } as DraftFill,
    { ...where, guid: "dashed", id: "", shape: flat(square(20, 0, 21, 1)), fill: 4, pen: 9, backgroundPen: -1, contourPen: 1, contourLineType: 1, contourShown: false, orientation: 0, origin: { x: 0, y: 0 }, matrix: [1, 0, 0, 1], areaText: null } as DraftFill,
  ],
  texts: [],
  dimensions: [],
  levelDimensions: [],
  zones: [{ ...where, floor: F1, story: 1, guid: "zone", name: "Kitchen", number: "1", shape: flat(square(0, 0, 3, 3)), base: 0, height: 3, stamp: "stamp" } as DraftZone],
  cameras: [{ ...where, guid: "cam", name: "Panorama-1", eye: { x: 1, y: 2, z: 1.55 }, target: { x: 1, y: 7, z: 1.55 }, viewCone: 90 }],
  hotspots: [],
  groups: [],
  labels: [],
  problems: {},
} as unknown as Drafting;

const read: ArchicadRead = { attributes, construction, structure, drafting, libparts };
const palette = (c: { r: number }): number => c.r;
// the grass image's average colour, as imageFillColors finds it (by its name, any case)
const model = archicadBuilding(read, "House.pla", palette, new Map([["grass 01", { r: 77, g: 150, b: 60 }]]));

check(model.name === "House" && model.units === "mm", "named after the file, in millimetres");
check(model.storeys.length === 2 && model.storeys[1].elevation === 3000 && model.storeys[1].name === "First Floor", "stories become storeys at their levels");
{
  // the layer every project has, stored as one control character, and an element on no layer
  const own = archicadBuilding({ ...read, attributes: { ...attributes, layers: [{ ...attributes.layers[0], name: "\u0014" }, ...attributes.layers.slice(1)] } }, "Own.pla", palette).categories.map((c) => c.name);
  check(own[0] === "Archicad Layer" && !own.some((n) => /[\x00-\x1f]/.test(n)), `Archicad's own layer, which has no name in the file, is called what Archicad calls it (${JSON.stringify(own[0])})`);
}
check(model.categories[1]?.hidden === true && model.categories.some((c) => c.name === "Archicad Layer 99"), "a hidden layer's category starts hidden; an unlisted layer gets a category of its own");

{
  // a surface with a texture (its picture "Brick 01" in the library, 0.4 × 0.2 m, turned 15°) that the
  // walls' outside faces override to: the plain wall shows it, the curved wall's body is drawn in it,
  // and the picture goes into the model once; a picture not found leaves the surface its colour
  const brick = { ...attributes.surfaces[0], texture: { name: "Brick 01", width: 0.4, height: 0.2, rotation: 15, flags: 0 } };
  const faced = { ...construction, walls: construction.walls.map((w) => ({ ...w, surfaces: [{ index: 1, overridden: true }, w.surfaces[1], w.surfaces[2]] as typeof w.surfaces })) };
  const picture = { image: Uint8Array.of(1), mime: "image/png" as const, width: 8, height: 4, color: [150, 60, 40] as [number, number, number], previews: { large: Uint8Array.of(1), small: Uint8Array.of(1) } };
  const t = archicadBuilding({ ...read, attributes: { ...attributes, surfaces: [brick] }, construction: faced }, "Brick.pla", palette, undefined, new Map([["brick 01", picture]]));
  const plain = t.walls.find((w) => w.name === "WALL");
  const curved = t.objects.find((o) => o.name === "CURVE");
  check(t.textures?.length === 1 && t.textures[0] === picture, `the picture goes into the model once (${t.textures?.length})`);
  check(JSON.stringify(t.materials[0].texture) === JSON.stringify({ image: 0, width: 400, height: 200, rotation: 15 }), `its surface's material shows it at its size in mm, turned as the surface turns it (${JSON.stringify(t.materials[0].texture)})`);
  check(plain?.material === 0 && curved?.bodies.every((b) => b.material === 0) === true, `the plain wall and the curved wall's body are in it (${plain?.material}, ${curved?.bodies.map((b) => b.material)})`);
  check(t.notes.some((n) => /surface textures are laid/.test(n)), "a note says how the pictures are laid");
  const missing = archicadBuilding({ ...read, attributes: { ...attributes, surfaces: [brick] }, construction: faced }, "Brick.pla", palette, undefined, new Map());
  check(!missing.textures && !missing.materials[0].texture && missing.materials[0].color !== undefined, "a picture not found leaves its surface its colour");
}

{
  // every layer that holds elements hidden: those start shown, with a note, so the model doesn't open empty
  const allHidden = archicadBuilding({ ...read, attributes: { ...attributes, layers: [...attributes.layers, { ...attributes.layers[0], index: 99 }, { ...attributes.layers[0], index: 0 }].map((l) => ({ ...l, hidden: true })) } }, "Hidden.pla", palette);
  const used = new Set([...allHidden.walls, ...allHidden.objects].map((e) => e.category));
  check(
    [...used].every((i) => !allHidden.categories[i]?.hidden) && allHidden.notes.some((n) => /Every layer with model elements was hidden/.test(n)),
    "a file with every layer that holds elements hidden opens with those layers shown, and says so",
  );
  // only 2D drawing on the one layer showing: the model's layers still start shown
  const drawingOnly = archicadBuilding({ ...read, attributes: { ...attributes, layers: [...attributes.layers, { ...attributes.layers[0], index: 99 }, { ...attributes.layers[0], index: 0 }].map((l) => ({ ...l, hidden: true })).concat({ ...attributes.layers[0], index: 7, name: "Notes", hidden: false }) }, drafting: { ...drafting, lines: drafting.lines.map((l) => ({ ...l, layer: 7 })) } as Drafting }, "Notes.pla", palette);
  check(drawingOnly.notes.some((n) => /Every layer with model elements was hidden/.test(n)), "a layer of only 2D drawing showing doesn't keep the model's layers hidden");
  check(!model.notes.some((n) => /Every layer with model elements was hidden/.test(n)), "a file with a layer of elements showing keeps its hidden layers hidden");
}

const w = model.walls.find((x) => x.name === "WALL");
check(near(w?.start.y, -150) && near(w?.end.x, 5000) && near(w?.thickness, 300), "a wall drawn on its outside face sits on its centreline at its thickness");
check(near(w?.bottom, 3100) && near(w?.height, 2700) && w?.storey === 1, "the wall stands from its foot above its story to its height");
check(
  model.objects.some((o) => o.name === "CURVE" && facesOf(o.bodies[0]).length > 0),
  "a curved wall is a body of its outline",
);
const profiled = facesOfMaybe(model.objects.find((o) => o.name === "PROFILED")?.bodies[0]).flat() ?? [];
const ys = profiled.filter((_, i) => i % 3 === 1);
check(profiled.length > 0 && near(Math.min(...ys), 9700) && near(Math.max(...ys), 10000), "a profiled wall with no cached outline gets one from its reference line and faces");
{
  const f = facesOfMaybe(model.objects.find((o) => o.name === "LEANING")?.bodies[0]).flat() ?? [];
  const at = (k: number) => f.filter((_, i) => i % 3 === k);
  const run = 2000 / Math.tan((80 * Math.PI) / 180);
  check(f.length > 0 && near(Math.min(...at(1)), 30000 - run) && near(Math.max(...at(1)), 30200) && near(Math.max(...at(2)) - Math.min(...at(2)), 2000), `a slanted wall leans by its angle, toward its outside face under 90° (y ${Math.min(...at(1)).toFixed(1)}..${Math.max(...at(1)).toFixed(1)})`);
  check(model.walls.some((w) => w.name === "SIPS") && !model.notes.includes("slanted walls stand upright"), "one whose angle is upright is a plain wall");
}
{
  const g = model.objects.find((o) => o.name === "GABLE");
  const f = g?.bodies.flatMap((b) => facesOf(b).flat()) ?? [];
  const at = (k: number) => f.filter((_, i) => i % 3 === k);
  check(g?.bodies.length === 1 && near(Math.min(...at(1)), 16115) && near(Math.max(...at(1)), 20115) && near(Math.min(...at(2)), 3000 + 100 - 1000) && near(Math.max(...at(2)), 3000 + 100 + 2000) && near(Math.max(...at(0)), 2000), `a profile wall is its own profile along its line, from its outside face, up from its foot (y ${Math.min(...at(1))}..${Math.max(...at(1))}, z ${Math.min(...at(2))}..${Math.max(...at(2))})`);
}
const drifted = facesOfMaybe(model.objects.find((o) => o.name === "DRIFTED")?.bodies[0]).flat() ?? [];
const dxs = drifted.filter((_, i) => i % 3 === 0);
check(drifted.length > 0 && near(Math.min(...dxs), 0) && near(Math.max(...dxs), 5000), "a wall whose cached outline has drifted off it is drawn from its reference line");
check(!model.walls.some((x) => x.name === "MODULE") && !Object.keys(model.skipped).some((k) => k.includes("module")), "a hotlinked module's own copy isn't drawn or reported as left out");

const door = model.openings[0];
check(door?.kind === "door" && door.wall === model.walls.indexOf(w!) && near(door.at.x, 2500) && near(door.at.y, -150), "a door sits in its wall at its distance along it, on the centreline");
check(near(door?.sill, 3000) && near(door?.width, 900) && near(door?.height, 2100) && door?.category === w?.category, "the door's sill is above its story, and it takes its wall's layer when it has none");
{
  const low = model.openings.find((o) => o.name === "W0");
  check(near(low?.sill, 3500), `an opening kept on another story than its wall's stands above its own story (sill ${low?.sill})`);
}
check(door?.properties["Door 1"]?.some((p) => p.name === "gs_frame" && p.kind === "length" && near(p.value as number, 50)) ?? false, "its GDL parameters are its records, lengths in mm");

const slab = model.slabs[0];
check(near(slab?.bottom, -250) && near(slab?.thickness, 250) && slab?.holes?.length === 2, "a slab hangs from its top, its hole kept and its opening cut");
{
  const xs = (ring: { x: number; y: number }[]) => ring.map((p) => p.x);
  const shaft = slab?.holes?.find((h) => near(Math.min(...xs(h)), 2750));
  check(shaft !== undefined && near(Math.max(...xs(shaft)), 3250) && near(Math.min(...shaft.map((p) => p.y)), 2750), "a slab's opening is measured from its first corner, placed by its middle");
  check(slab?.outline.length === 8 && slab.outline.some((p) => near(p.x, 3500) && near(p.y, 700)), "an opening across a slab's edge notches it");
  const cut = w?.cutOuts?.[0] ?? [];
  check(w?.cutOuts?.length === 1 && near(Math.min(...xs(cut)), 1000) && near(Math.max(...xs(cut)), 2000) && near(Math.min(...cut.map((p) => p.y)), 0) && near(Math.max(...cut.map((p) => p.y)), 2000), "a wall's opening is cut along it from its start, up from its foot");
  check(model.skipped["openings beyond their wall's ends (not cut)"] === undefined && model.walls.every((x) => (x.cutOuts ?? []).every((c) => c.every((p) => p.x >= -1e-6))), "an opening past its wall's end with no wall in line there cuts nothing, as in Archicad, and isn't reported");
  const beyond = model.walls.find((x) => near(x.start.x, 9000));
  const bcut = beyond?.cutOuts?.[0] ?? [];
  check(beyond?.cutOuts?.length === 1 && near(Math.min(...xs(bcut)), 1500) && near(Math.max(...xs(bcut)), 2500) && near(Math.max(...bcut.map((p) => p.y)), 2000), "an opening past its wall's end is cut in the wall in line with it there, along that wall from its own start");
}

const roof = model.objects.find((o) => o.name === "ROOF");
const zs = facesOfMaybe(roof?.bodies[0]).flatMap((f) => f.filter((_, i) => i % 3 === 2)) ?? [];
const under = 3000 + Math.tan(Math.PI / 6) * 5000;
check(near(Math.min(...zs), 3000) && near(Math.max(...zs), under + 200 / Math.cos(Math.PI / 6)), "a roof's underside rises from its pivot line at its slope");

{
  const plane = facesOfMaybe(model.objects.find((o) => o.name === "PLANE")?.bodies[0]).flatMap((f) => f.filter((_, i) => i % 3 === 2)) ?? [];
  check(plane.length > 0 && model.notes.includes("roofs of no thickness are 1 mm thick") && !model.skipped["roofs with no outline"], "a roof of no thickness comes in a millimetre thick, and is said so");
}
// openings in the hosts with a body of their own: a flat roof's and a straight wall drawn as bodies are cut through
// (their outline swept through the whole body); a sloped roof's, a slanted wall's and a beam's stay whole and are counted
{
  const flat = { ...base("fr", F0, 0, 1), thickness: 0.2, pivot: { begin: { x: 0, y: 0 }, end: { x: 10, y: 0 } }, side: 1, slope: 0, level: 3, outline: poly(square(0, 0, 10, 5)), structure: "basic", buildingMaterial: 0, composite: 0, surfaces: [surface, surface], edges: [], openings: [] } as Roof;
  const sloped = { ...flat, guid: "sr", id: "SR", slope: 0.2, outline: poly(square(12, 0, 20, 5)) } as Roof;
  const bodyWall = wall("bw", { structure: "profile" });
  const slantedWall = wall("sw", { structure: "profile", profileType: 1, slantAlpha: 1.2, slantBeta: 1.2, footprint: null, begin: { x: 0, y: 4 }, end: { x: 5, y: 4 } });
  const holes = [
    // a 1 m hole in the wall's face, from 0.5 m to 1.5 m up its foot, x along it from its begin (2 m to 3 m)
    opening("hole-bw", "bw", { origin: { x: 2.5, y: 0, z: 1 }, axisX: { x: 1, y: 0, z: 0 }, axisY: { x: 0, y: 0, z: 1 }, extrusion: { x: 0, y: -1, z: 0 } }),
    // a 1 m square in the flat roof's plan from its lowest-numbered corner (0, 0): 2.5 to 3.5 m, 1.5 to 2.5 m
    opening("hole-fr", "fr", { origin: { x: 3, y: 2, z: 0 }, axisY: { x: 0, y: 1, z: 0 }, extrusion: { x: 0, y: 0, z: 1 } }),
    opening("hole-sr", "sr", { origin: { x: 16, y: 2, z: 0 }, axisY: { x: 0, y: 1, z: 0 }, extrusion: { x: 0, y: 0, z: 1 } }),
    opening("hole-sw", "sw", { origin: { x: 2.5, y: 4, z: 1 }, axisY: { x: 0, y: 0, z: 1 }, extrusion: { x: 0, y: -1, z: 0 } }),
    opening("hole-beam", "beam", { origin: { x: 2, y: 0, z: 1 } }),
  ];
  const build = (openings: Opening[]) =>
    archicadBuilding({ ...read, construction: { ...construction, walls: [bodyWall, slantedWall], roofs: [flat, sloped], slabs: [], openings } as Construction }, "Cut.pla", palette);
  const plain = build([]);
  const cut = build(holes);
  // a body's triangles (its faces are convex, fanned from their first corner)
  const triangles = (m: typeof cut, name: string): number[][][] =>
    (m.objects.find((o) => o.name === name)?.bodies ?? []).flatMap((b) =>
      facesOf(b).flatMap((f) => {
        const out: number[][][] = [];
        const n = f.length / 3;
        for (let k = 1; k + 1 < n; k++) out.push([[f[0], f[1], f[2]], [f[3 * k], f[3 * k + 1], f[3 * k + 2]], [f[3 * k + 3], f[3 * k + 4], f[3 * k + 5]]]);
        return out;
      }),
    );
  const normal = (t: number[][]): number[] => {
    const u = [t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]];
    const v = [t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]];
    return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  };
  const centre = (t: number[][]): number[] => [0, 1, 2].map((k) => (t[0][k] + t[1][k] + t[2][k]) / 3);
  // the projected area of the triangles facing along an axis, and how many facing along an axis have their middle inside a box
  const facing = (ts: number[][][], axis: number): number => ts.reduce((s, t) => s + Math.abs(normal(t)[axis]) / 2, 0);
  const inside = (ts: number[][][], lo: number[], hi: number[], axis: number): number =>
    ts.filter((t) => {
      const c = centre(t);
      const n = normal(t);
      return Math.abs(n[axis]) > 0.99 * Math.hypot(...n) && [0, 1, 2].every((k) => c[k] > lo[k] + 1 && c[k] < hi[k] - 1);
    }).length;
  const hasBoth = (m: typeof cut, name: string) => triangles(m, name).length > 0;
  check(hasBoth(plain, "BW") && hasBoth(plain, "FR") && hasBoth(plain, "SW"), "the body wall, the flat roof and the slanted wall are made");
  // the wall's two faces, 5 m by 2.7 m each: a metre-square hole through both takes 2 m² from them
  const wallBefore = facing(triangles(plain, "BW"), 1);
  const wallAfter = facing(triangles(cut, "BW"), 1);
  check(near(wallBefore, 27e6, 1e3) && near(wallAfter, 25e6, 1e3), `a body wall's opening is cut through it: its faces lose the hole, 2 m² (${wallBefore / 1e6} to ${wallAfter / 1e6} m²)`);
  check(inside(triangles(cut, "BW"), [2000, -1300, 3600], [3000, 1000, 4600], 1) === 0, "no face of the body wall is left inside the opening");
  // the roof's top and underside (3.2 m and 3 m) each lose the square: 50 m² to 49 m²
  const roofTop = (ts: number[][][], z: number) => ts.filter((t) => t.every((p) => near(p[2], z, 1))).reduce((s, t) => s + Math.abs(normal(t)[2]) / 2, 0);
  const topBefore = roofTop(triangles(plain, "FR"), 3200);
  const topAfter = roofTop(triangles(cut, "FR"), 3200);
  const undersideAfter = roofTop(triangles(cut, "FR"), 3000);
  check(near(topBefore, 50e6, 1e3) && near(topAfter, 49e6, 1e3) && near(undersideAfter, 49e6, 1e3), `a flat roof's opening is cut through the roof: its top and underside lose the 1 m² square (${topBefore / 1e6} to ${topAfter / 1e6} m²)`);
  check(inside(triangles(cut, "FR"), [2500, 1500, 2990], [3500, 2500, 3210], 2) === 0, "no face of the flat roof is left inside its opening");
  // the sloped roof, the slanted wall: unchanged, and their openings counted as not cut; the beam's too
  const same = (name: string) => JSON.stringify(triangles(plain, name)) === JSON.stringify(triangles(cut, name));
  check(same("SR") && same("SW"), "a sloped roof and a slanted wall with an opening are left whole");
  check(cut.skipped["openings in elements other than walls and slabs (not cut)"] === 2 && cut.skipped["openings in walls drawn as bodies (not cut)"] === 1, `the openings left whole are counted: the beam's and the sloped roof's, the slanted wall's (${JSON.stringify(cut.skipped)})`);
  check(plain.skipped["openings in elements other than walls and slabs (not cut)"] === undefined && plain.skipped["openings in walls drawn as bodies (not cut)"] === undefined, "no opening skipped when none is given");
}

const column = model.objects.find((o) => o.name === "COLUMN");
const cz = facesOfMaybe(column?.bodies[0]).flatMap((f) => f.filter((_, i) => i % 3 === 2)) ?? [];
{
  const xs = (name: string, axis: number) => facesOfMaybe(model.objects.find((o) => o.name === name)?.bodies[0]).flatMap((f) => f.filter((_, i) => i % 3 === axis)) ?? [];
  const [lx, lz] = [xs("LEAN", 0), xs("LEAN", 2)];
  check(near(Math.max(...lz) - Math.min(...lz), 4000 + 200 * Math.cos(Math.atan2(4, 3)), 1) && near(Math.max(...lx), 11000 + 100 * Math.sin(Math.atan2(4, 3)), 1), `a leaning column runs along its cached axis (x to ${Math.max(...lx).toFixed(0)}, ${(Math.max(...lz) - Math.min(...lz)).toFixed(0)} tall)`);
  const px = xs("POST", 0);
  check(near(Math.max(...px) - Math.min(...px), 80, 1) && !model.notes.some((n) => n.includes("slanted columns")), "one that keeps a slant but stands upright in Archicad stands upright, with no note");
}
{
  const faces = model.objects.find((o) => o.name === "ARCBEAM")?.bodies.flatMap((b) => facesOf(b)) ?? [];
  const ys = faces.flatMap((f) => f.filter((_, i) => i % 3 === 1));
  const xs = faces.flatMap((f) => f.filter((_, i) => i % 3 === 0));
  check(faces.length > 0 && near(Math.min(...ys), 28000 - 100, 2) && near(Math.max(...ys), 30000, 10) && near(Math.min(...xs), -100, 1) && !model.notes.some((n) => n.includes("curved beams")), `a curved beam runs round its arc (y from ${Math.min(...ys).toFixed(0)}, x from ${Math.min(...xs).toFixed(0)})`);
  const pts = arcPoints([1000, 0, 0], [0, 1000, 500], Math.PI / 2);
  check(pts.length === 19 && pts.every((p) => near(Math.hypot(p[0], p[1]), 1000, 1e-6)) && near(pts[9][2], 250, 1e-9), "arc points: a quarter turn about the origin in 5° steps, rising evenly");
}
check(near(Math.max(...cz), 3000) && model.drawing.some((d) => d.shape.kind === "polygon" && d.shape.points.length === 4 && near(d.shape.points[0].x, 1850)), "a column linked to the story above reaches it, its section drawn in plan");

const chair = model.objects.find((o) => o.name === "C1");
check(chair?.bodies[0].box === true && model.skipped["stair and railing parts whose scripts drew nothing"] === 1, "an object with no library part in the file is the see-through box of its size; a generated part that drew nothing is counted");

const line = model.drawing.find((d) => d.shape.kind === "line" && d.attrs?.penFore === 255);
check(line?.attrs?.lineWeight === Math.round(0.5 / 0.0254), "a plan line has its pen's colour and weight");
{
  // a plan line in a dashed line type takes its dashes (lineTypes.ts), in its own view too; a solid type gives none
  const dashedType = { guid: "dash", index: 1, name: "Dashed", kind: "dashed", scaled: false, defineScale: 1, period: 6, height: 0, segments: [{ start: 0, length: 4 }], symbol: null };
  const dashed = archicadBuilding({ ...read, attributes: { ...attributes, lineTypes: [dashedType] } as unknown as ArchicadAttributes }, "Dashes.pla", palette);
  const dashedLine = dashed.drawing.find((d) => d.shape.kind === "line" && d.attrs?.penFore === 255);
  check(JSON.stringify(dashedLine?.lineType) === JSON.stringify({ name: "Dashed", dashes: [4, -2], scaled: false }), "a plan line in a dashed line type carries its dashes: 4 mm, a 2 mm gap");
  const dashedSection = dashed.views.flatMap((v) => v.items).find((i) => i.shape.kind === "line");
  check(dashedSection?.lineType?.name === "Dashed", "a section's line in a dashed line type carries its dashes too");
  check(dashed.lineCounts.dashed >= 2 && dashed.lineCounts.symbols === 0, "the model counts the dashed lines it gave a style");
  check(!line?.lineType && model.lineCounts.dashed === 0, "a plan line whose line type is solid, or missing, has no dashes");
}
{
  // a symbol line type with no runs (a zigzag) on the two 1 m lines: each gets its symbols, 4 periods of 2 pieces at 1:100 (282.22 mm
  // a period), beside it, and its own line is left out where they are drawn; the piece count and the notes say so
  const zig = { guid: "zig", index: 9, name: "Zigzag", kind: "symbol", scaled: false, defineScale: 100, period: 2.8222222328186, height: 2.8222222328186, segments: [], symbol: { items: [{ kind: "segment", from: { x: 0, y: 0 }, to: { x: 1.4111, y: -1.4111 } }, { kind: "segment", from: { x: 1.4111, y: -1.4111 }, to: { x: 2.8222, y: 0 } }], unread: 0 } };
  const zigRead = { ...read, drafting: { ...drafting, lines: drafting.lines.map((l) => ({ ...l, lineType: 9 })) } as Drafting };
  const zigged = archicadBuilding({ ...zigRead, attributes: { ...attributes, lineTypes: [zig] } as unknown as ArchicadAttributes }, "Zigzag.pla", palette);
  const pieces = [...zigged.drawing, ...zigged.views.flatMap((v) => v.items)].filter((d) => d.symbol === true);
  const plain = [...zigged.drawing, ...zigged.views.flatMap((v) => v.items)].filter((d) => d.shape.kind === "line" && d.attrs?.penFore === 255 && !d.symbol);
  check(pieces.length === 16 && pieces.every((d) => d.shape.kind === "line" && d.attrs?.penFore === 255), `two 1 m zigzag lines give 8 pieces each, in the line's pen (${pieces.length})`);
  check(zigged.lineCounts.symbolLines === 2 && zigged.lineCounts.symbolPieces === 16, "the model counts the lines it laid symbols on, and the pieces");
  check(plain.length === 0, "a symbol line type with no runs leaves its own line out where its symbols are drawn");
  check(zigged.notes.some((n) => n.startsWith("symbol line types: symbols drawn")) && !zigged.notes.some((n) => /symbols left out/.test(n)), "the notes say the symbols are drawn, not left out");
  // the piece nearest the plan line's start is turned with it: its first piece runs from the start of the 1 m line to 141 mm across
  const first = pieces.find((d) => d.shape.kind === "line" && Math.abs(d.shape.a.x) < 1e-6 && Math.abs(d.shape.a.y) < 1e-6);
  check(first?.shape.kind === "line" && near(first.shape.b.x, 141.11, 0.01) && near(first.shape.b.y, -141.11, 0.01), "the first piece reaches 141 mm across the line from its start");
  // a type with an item kind not read keeps its own line, and its drawn symbols go beside it
  const partly = { ...zig, symbol: { ...zig.symbol, unread: 1 } };
  const partlyDrawn = archicadBuilding({ ...zigRead, attributes: { ...attributes, lineTypes: [partly] } as unknown as ArchicadAttributes }, "Partly.pla", palette);
  const kept = [...partlyDrawn.drawing, ...partlyDrawn.views.flatMap((v) => v.items)].filter((d) => d.shape.kind === "line" && d.attrs?.penFore === 255 && !d.symbol);
  check(kept.length === 2 && partlyDrawn.lineCounts.symbolPieces === 16, "a symbol type with an item kind not read keeps its line, with the pieces it does draw beside it");
  // a line's pieces are drawn right after it, in the drawing's order (they share the line's level and sequence)
  const lineIdx = partlyDrawn.drawing.flatMap((d, i) => (d.shape.kind === "line" && d.attrs?.penFore === 255 && !d.symbol ? [i] : []));
  check(lineIdx.length === 1 && lineIdx.every((i) => partlyDrawn.drawing.slice(i + 1, i + 9).every((d) => d.symbol === true)), "a symbol line's pieces stay right after their line in the drawing (the plan line's eight)");
}
{
  // drawing order (packages/vwx/src/drawOrder.ts sortByDrawOrder): a drafting item is drawn by its element's level (1 to 14), then by its sequence
  // number, wherever the lists give it: a fill at level 5 is under the lines at 6 and 9, a level's lines go by sequence, and
  // a line at level 9 comes last although the lines are listed first
  const at = (o: number, s: number) => ({ order: o, sequence: s });
  const seg = (y: number) => ({ begin: { x: 0, y }, end: { x: 1, y } });
  const ordered = {
    ...drafting,
    lines: [
      { ...where, ...at(9, 2), guid: "hi", pen: 5, lineType: 1, ...seg(5) },
      { ...where, ...at(6, 7), guid: "late", pen: 5, lineType: 1, ...seg(6) },
      { ...where, ...at(6, 3), guid: "early", pen: 5, lineType: 1, ...seg(7) },
    ] as DraftLine[],
    fills: [{ ...drafting.fills[0], ...at(5, 1), guid: "under" }] as DraftFill[],
  } as Drafting;
  const sorted = archicadBuilding({ ...read, drafting: ordered }, "Order.pla", palette);
  const at2 = (pred: (d: (typeof sorted.drawing)[number]) => boolean) => sorted.drawing.findIndex(pred);
  const fillAt = at2((d) => d.shape.kind === "polygon" && d.attrs?.fillPattern === 1);
  const lineAt = (y: number) => at2((d) => d.shape.kind === "line" && near(d.shape.a.y, y * 1000));
  check(fillAt >= 0 && fillAt < lineAt(7) && lineAt(7) < lineAt(6) && lineAt(6) < lineAt(5), "a fill of level 5 is drawn under the lines of levels 6 and 9; a level's lines go by sequence, and level 9 comes last");
  // the equal-level case and the tie-break: the first line of a level keeps the place the list gives it when sequences are equal
  const same = archicadBuilding({ ...read, drafting: { ...drafting, lines: [{ ...where, ...at(6, 4), guid: "a", pen: 5, lineType: 1, ...seg(1) }, { ...where, ...at(6, 4), guid: "b", pen: 5, lineType: 1, ...seg(2) }] as DraftLine[], fills: [] } as Drafting } as ArchicadRead, "Same.pla", palette);
  const ys = same.drawing.flatMap((d) => (d.shape.kind === "line" && (near(d.shape.a.y, 1000) || near(d.shape.a.y, 2000)) ? [d.shape.a.y] : []));
  check(ys.length === 2 && near(ys[0], 1000) && near(ys[1], 2000), "lines with equal level and sequence keep the list's order");
}
check(model.views.length === 1 && model.views[0].name === "Section 1" && !model.views[0].sheet && model.views[0].items.length === 2, "a section's line goes on the section's own layer");
{
  const arc = { ...where, guid: "oval", pen: 5, lineType: 1, center: { x: 90, y: 0 }, radius: 2, axisAngle: 0, ratio: 0.5, beginAngle: 0, endAngle: 0, reflected: false, whole: true } as DraftArc;
  const oval = archicadBuilding({ ...read, drafting: { ...drafting, arcs: [arc] } } as ArchicadRead, "Oval.pla", palette).drawing.find((d) => d.shape.kind === "arc" && near(d.shape.center.x, 90000))?.shape;
  check(oval?.kind === "arc" && near(oval.radius, 2000) && near(oval.radiusY, 1000), "an ellipse is as long and as wide as its first and second radius");
}
{
  // Archicad's text sizes are its capitals' height, and an Arial capital is 35 pixels tall in a font of 48: each text's font is 48/35 of its size
  const word = (guid: string, size: number, onPaper: boolean, on: object): DraftText =>
    ({ ...where, guid, content: guid, onPaper, paragraphs: [{ from: 0, count: guid.length, justify: "left", spacing: -1 }], runs: [{ from: 0, count: guid.length, font: "Arial", size, pen: 5, style: 0 }], point: { x: 1, y: 1 }, anchorSide: 0, anchorHeight: 2, angle: 0, width: 1, height: 1, ...on }) as DraftText;
  const layout = { owner: "lay", ownerKind: "layout", floor: null, story: null };
  const texts = [word("plan", 2.5, true, {}), word("model", 0.25, false, {}), word("sheet", 3, true, layout), word("title", 0.002, false, layout)];
  const dimension = { ...where, guid: "dim", linePoint: { x: 0, y: 0 }, direction: { x: 1, y: 0 }, points: [0, 2].map((x) => ({ guid: `p${x}`, point: { x, y: 0 }, onLine: { x, y: 0 }, element: null })) };
  const level = { ...where, guid: "level", point: { x: 0, y: 0 }, level: 1.5, levelFloor: null, element: null };
  const m = archicadBuilding({ ...read, drafting: { ...drafting, databases: new Map([...drafting.databases, ["lay", "layout"]]), texts, dimensions: [dimension], levelDimensions: [level] } as unknown as Drafting } as ArchicadRead, "Texts.pla", palette);
  const sized = new Map([...m.drawing, ...m.views.flatMap((v) => v.items)].flatMap((d) => (d.shape.kind === "text" ? [[d.shape.text, d.shape.height] as const] : [])));
  const is = (text: string, mm: number): boolean => near(sized.get(text), (mm * 48) / 35);
  check(is("plan", 250) && is("sheet", 3), `a text's font is 48/35 of its size on paper, at its drawing's scale (${sized.get("plan")}, ${sized.get("sheet")})`);
  check(is("model", 250) && is("title", 2), `a text sized in metres of its drawing is that size there, whatever its scale (${sized.get("model")}, ${sized.get("title")})`);
  // a text 4 mm wide on the plan at 1:100 is 400 mm there, and one 0.03 m wide on a layout 30 mm
  const hung = (justify: string, anchorSide: number, anchorHeight: number, on: object = {}) => {
    const one = { ...word("hung", 2.5, true, {}), paragraphs: [{ from: 0, count: 4, justify, spacing: -1 }], anchorSide, anchorHeight, width: 4, ...on };
    const made = archicadBuilding({ ...read, drafting: { ...drafting, databases: new Map([...drafting.databases, ["lay", "layout"]]), texts: [one] } as unknown as Drafting } as ArchicadRead, "Hung.pla", palette);
    const shape = [...made.drawing, ...made.views.flatMap((v) => v.items)].map((d) => d.shape).find((s) => s.kind === "text" && s.text === "hung");
    return shape?.kind === "text" ? [Math.round(shape.at.x * 1000) / 1000, Math.round(shape.at.y * 1000) / 1000, shape.hAlign, shape.vAlign].join() : "none";
  };
  const own = [hung("left", 0, 2), hung("center", 1, 1), hung("right", 2, 0)];
  check(own.join(" ") === "1000,1000,1,1 1000,1000,2,3 1000,1000,3,5", `a text hangs from its anchor: its top left, its middle, its bottom right (${own.join(" ")})`);
  const across = [hung("center", 0, 2), hung("right", 0, 2), hung("left", 2, 1), hung("center", 2, 0), hung("full", 1, 2)];
  check(across.join(" ") === "1200,1000,2,1 1400,1000,3,1 600,1000,1,3 800,1000,2,5 800,1000,1,1", `a text's lines start, centre and end in its box, whichever side its anchor is (${across.join(" ")})`);
  const turned = [hung("center", 0, 2, { angle: Math.PI / 2 }), hung("right", 0, 2, { ...layout, onPaper: false, width: 0.03 })];
  check(turned.join(" ") === "1000,1200,2,1 1030,1000,3,1", `a turned text's box is turned with it, and a layout's is in metres (${turned.join(" ")})`);
  check(is("2000", 200) && is("+1.50", 200) && is("B", 250) && is("A-A", 250), `dimensions', levels' and markers' texts are sized alike (${["2000", "+1.50", "B", "A-A"].map((k) => sized.get(k)).join()})`);
}
{
  // Archicad's own drawings in a view (geometry.ts): each fill's colour, the palette here being a colour's red. Fill 8 is empty, 9 is 25 % solid
  const kinds = [...attributes.fills, { ...attributes.fills[0], index: 8, name: "Empty", kind: "empty" as const, percent: 0 }, { ...attributes.fills[0], index: 9, name: "25 %", percent: 0.25 }];
  // [fill, pen, background, stored red]: pens 1, 5 and 9 have reds 0, 255 and 128
  const drawnIn = (id: string, fills: readonly (readonly [number, number, number, number])[], hidden = false): ViewDrawing => ({
    id, element: null, view: "sec", viewKind: "section", holder: null, group: null, origin: { x: 0, y: 0 }, box: null, scale: 50,
    lines: Float64Array.of(0, 0, 1, 0), linePens: Uint16Array.of(1), arcs: new Float64Array(0), arcPens: new Uint16Array(0),
    polylines: { points: new Float64Array(0), starts: Uint32Array.of(0), pens: new Uint16Array(0) },
    fills: {
      points: Float64Array.from(fills.flatMap(() => [0, 0, 1, 0, 1, 1])), contourStarts: Uint32Array.from([...fills, 0].map((_, i) => 3 * i)), fillContours: Uint32Array.from([...fills, 0].map((_, i) => i)),
      pens: Uint16Array.from(fills.map((f) => f[1])), fills: Uint16Array.from(fills.map((f) => f[0])), backgrounds: Uint16Array.from(fills.map((f) => f[2])), rgb: Uint8Array.from(fills.flatMap((f) => [f[3], 0, 0])),
      patternOf: new Uint32Array(fills.length), patterns: new Float64Array(0),
    },
    hotspots: new Float64Array(0), frame: null, hidden, texts: 0,
  });
  const drawings = [
    drawnIn("a", [[8, 1, BACK_OWN, 200], [8, 1, BACK_NONE, 200], [8, 1, 9, 200], [8, 1, BACK_WINDOW, 200]]),
    drawnIn("b", [[2, 9, BACK_OWN, 200], [3, 1, 5, 0], [9, 1, BACK_NONE, 0], [9, 1, BACK_OWN, 200], [2, 77, BACK_NONE, 0]]),
  ];
  const drawnOf = (list: readonly ViewDrawing[]) => archicadBuilding({ ...read, attributes: { ...attributes, fills: kinds }, geometry: { drawings: list, byElement: new Map(), problems: {} } } as ArchicadRead, "Views.pla", palette).views.find((v) => v.name === "Section 1")!.items;
  const all = drawnOf(drawings);
  const items = all.filter((i) => i.shape.kind !== "polyline").slice(0, 9);
  const looks = items.slice(0, 7).map((i) => `${i.attrs?.fillBack}${i.attrs?.fillOpacity === undefined ? "" : ` at ${i.attrs.fillOpacity} %`}`);
  check(looks.slice(0, 3).join() === "200,128,255", `an empty fill in a view is its background: the colour it stores, a pen's, or the window's white, and nothing over a transparent one (${looks.join()})`);
  check(looks[3] === "128" && looks[4] === "255", "a solid fill in a view is its pen's colour, a hatch its background pen's");
  check(looks[5] === "0 at 25 %" && looks[6] === "150", "a 25 % fill in a view is see-through over a transparent background, and mixed with one that shows");
  check(items.slice(0, 7).every((i) => i.shape.kind === "polygon") && items.slice(7).every((i) => i.shape.kind === "line"), "every drawing's fills are under every drawing's lines");
  // pictures pasted in the view: a sky at a picture's own level or lower is behind the building, one brought to the front over it
  const pasted = (order: number, sequence: number) => ({ guid: `p${sequence}`, owner: "sec", ownerKind: "section", order, layer: 1, story: null, floor: null, group: null, sequence, x0: 0, y0: 0, x1: 4, y1: 3, data: "d", image: { mime: "image/png", bytes: Uint8Array.of(sequence), width: 4, height: 3 } });
  const skies = archicadBuilding({ ...read, pictures: { placed: [pasted(14, 1), pasted(5, 3), pasted(5, 2), pasted(1, 4)], problems: 0 }, geometry: { drawings, byElement: new Map(), problems: {} } } as unknown as ArchicadRead, "Skies.pla", palette).views.find((v) => v.name === "Section 1")!.items;
  const stack = skies.map((i) => (i.shape.kind === "image" ? i.shape.bytes[0] : "-")).join("");
  check(/^423-+1-*$/.test(stack), `pictures behind the building go under Archicad's drawing of it, by level and sequence, one in front over it (${stack})`);
  const other = drawnIn("c", [[8, 1, BACK_OWN, 77]], true);
  const has77 = (list: readonly ViewDrawing[]) => drawnOf(list).some((i) => i.attrs?.fillBack === 77);
  check(!has77([other, ...drawings]) && drawnOf([other, ...drawings]).length === drawnOf(drawings).length, "a drawing its view doesn't show is left out");
  check(has77([other]), "a view that shows none of its drawings keeps them");
  // a schedule's drawings are the pictures in its rows, and its lines what is drawn on them: neither is a view's
  const listed = archicadBuilding({
    ...read,
    drafting: { ...drafting, databases: new Map([["sec", "section"], ["ies", "iesCommon"], ["ies2", "iesCommon"]]), lines: [...drafting.lines, { ...drafting.lines[1], guid: "row", owner: "ies", ownerKind: "iesCommon" }] } as Drafting,
    geometry: { drawings: [...drawings, { ...drawnIn("p", [[8, 1, BACK_OWN, 200]]), view: "ies", viewKind: "schedule" }], byElement: new Map(), problems: {} },
  } as ArchicadRead, "Schedules.pla", palette);
  check(listed.views.length === 1 && listed.views[0].name === "Section 1" && listed.skipped.schedules === 2 && model.skipped.schedules === undefined, "a schedule's pictures of elements make no view, and the schedules are counted as left out");
  const over = all.findIndex((i) => i.shape.kind === "polyline");
  check(all[over - 1]?.attrs?.fillBack === 255 && all[over]?.attrs?.penFore === 0 && all[over].attrs?.fillPattern === 0 && all[over + 1]?.shape.kind === "polygon", "a hatch in a view is over its own background, in its pen");
  // hatches over a rectangle 1 m by 0.2 m, standing 3 m along and 0.3 m up: [fill, its pattern's flags, origin and vectors, or none]
  const strokesOf = (fill: number, pattern?: readonly number[]) => {
    const g = drawnIn("h", [[fill, 1, BACK_NONE, 0]]);
    const fills = { ...g.fills, points: Float64Array.of(3, 0.3, 4, 0.3, 4, 0.5, 3, 0.5), contourStarts: Uint32Array.of(0, 4), patternOf: Uint32Array.of(pattern ? 1 : 0), patterns: Float64Array.from(pattern ?? []) };
    const own = drawnOf([{ ...g, fills }]);
    const shape = own.find((i) => i.shape.kind === "polyline")?.shape;
    const p = shape?.kind === "polyline" ? shape.points : [];
    const text = (q: { x: number; y: number }): string => `${Math.round(q.x * 10) / 10} ${Math.round(q.y * 10) / 10}`;
    const lengths = own.flatMap((i) => (i.shape.kind === "polyline" ? [i.shape.points.length / 2] : []));
    return { lengths, list: new Set(p.flatMap((q, i) => (i % 2 ? [] : [`${text(q)} ${text(p[i + 1])}`]))), polygons: own.filter((i) => i.shape.kind === "polygon" && i.attrs?.fillBack === 0).length };
  };
  const level = strokesOf(3);
  check(level.list.size === 2 && level.list.has("3000 350 4000 350") && level.list.has("3000 450 4000 450"), `a hatch in a view runs from the view's origin, over a transparent fill too (${[...level.list].join("; ")})`);
  const paper = strokesOf(4);
  check([...paper.list].every((t) => (Number(t.split(" ")[0]) - 50) % 100 === 0) && paper.list.size === 20, `a hatch sized on paper is drawn at the view's scale (${paper.list.size})`);
  const own = strokesOf(3, [0, 3, 0.32, 1, 0, 0, 1]);
  check(own.list.size === 2 && own.list.has("3000 370 4000 370"), `a hatch with its own origin runs from it (${[...own.list].join("; ")})`);
  // the bond's cell is 0.5 m high, with a line 0.1 m up it, 0.4 m long, and a square
  const skin = strokesOf(6, [33, 3, 0.3, 1, 0, 0, 0.2]);
  check(skin.list.has("3000 340 3400 340") && skin.list.has("3500 340 3900 340") && skin.polygons > 0, "a symbol fill sized to a skin has one cell across it, as wide as it was");
  const even = strokesOf(6, [97, 3, 0.3, 1, 0, 0, 0.2]);
  check(even.list.has("3000 340 3160 340") && even.list.has("3200 340 3360 340"), "in proportion, its width follows its height");
  const wide = strokesOf(6, [16, 3, 0.3, 1, 0, 0, 1]);
  check(wide.list.has("3000 400 3800 400"), "sized by its width, its cell is as wide as its X vector is long");
  const dense = strokesOf(3, [0, 3, 0.3, 1, 0, 0, 0.0001]).lengths;
  check(dense.length === 2 && dense[0] === 16000 && Math.abs(dense[1]! - 4000) <= 1, `a hatch of more strokes than one polyline can hold in a drawing is several (${dense.join()})`);
}
{
  // the drawings placed on layouts: a story's plan at 1:50 with a layer combination, and the section turned a quarter, on a layout and its master
  const clip = { points: Float64Array.of(0.1, 0.1, 0.3, 0.1, 0.3, 0.2, 0.1, 0.2), ends: Uint32Array.of(4), arcs: new Float64Array(0) };
  const put = (over: Partial<PlacedDrawing>): PlacedDrawing => ({ guid: "d", owner: "lay", ownerKind: "layout", order: 5, layer: 1, sequence: 1, name: "", x: 0.2, y: 0.15, box: [0.1, 0.1, 0.3, 0.2], clip, scale: 0.02, magnification: 1, angle: 0, anchor: 5, model: [0, 0, 10, 5], view: { name: "Ground Floor", layerCombination: "Plans", kind: "STOR", source: null, floor: F0 }, ...over });
  const section = { name: "Section 1", layerCombination: "", kind: "SECT", source: "sec", floor: null };
  const placedDrawings = {
    placed: [
      put({ sequence: 2 }),
      put({ owner: "master", ownerKind: "masterLayout", name: "Key", anchor: 0, scale: 0.01, angle: Math.PI / 2, view: section }),
      put({ box: [0.1, 0.1, 0.1508, 0.1508], x: 0.1254, y: 0.1254, view: section, scale: 0.1 }),
      put({ view: { ...section, kind: "IESV", source: "list" } }),
      put({ view: { ...section, kind: "PERS", source: null } }),
      put({ view: null }),
    ],
    problems: 0,
  };
  const combination = { guid: "c", index: 1, name: "Plans", layers: [{ layer: 1, hidden: false, locked: false, wireframe: false, intersectionGroup: 1 }, { layer: 2, hidden: true, locked: false, wireframe: false, intersectionGroup: 1 }] };
  const databases = new Map([["sec", "section"], ["lay", "layout"], ["master", "masterLayout"]]);
  const sheets = new Map([["lay", { number: "A.01", name: "Plan", master: "master" }]]);
  const laid = archicadBuilding({ ...read, attributes: { ...attributes, layerCombinations: [combination] }, drafting: { ...drafting, databases, sheets, databaseNames: new Map([["lay", "A.01 Plan"], ["master", "A3"]]) } as Drafting, placedDrawings } as ArchicadRead, "Layouts.pla", palette);
  const sheet = laid.views.find((v) => v.name === "A.01 Plan");
  const [key, first, plan] = sheet?.drawings ?? [];
  const at = (p: { x: number; y: number } | undefined, x: number, y: number): boolean => !!p && near(p.x, x) && near(p.y, y);
  check(sheet?.sheet === true && sheet.drawings?.length === 3 && laid.views.find((v) => v.name === "A3")?.drawings?.length === 1, "a layout shows its master layout's drawings, then its own by their drawing order");
  check(plan?.storey === 0 && plan.scale === 50 && at(plan.at, 5000, 2500) && plan.box.x0 === 100 && plan.outline === undefined && plan.hidden?.join() === "1", "a story's plan at 1:50, its middle in the middle of its frame, without the layers its combination hides");
  check(key?.view === laid.views.findIndex((v) => v.name === "Section 1") && key.name === "Key" && key.scale === 100 && at(key.at, 0, 0) && key.hidden === undefined, "a section anchored by its own origin, turned, by the view it shows");
  check(first?.unsized === 5 && plan?.unsized === undefined, "a frame Archicad hasn't fitted to its drawing yet is marked");
  check(laid.views.find((v) => v.name === "Section 1")?.scale === 100, "a view is drawn for the scale of the first drawing placed of it");
  check(laid.skipped["schedules and indexes on layouts"] === 1 && laid.skipped["3D views on layouts"] === 1 && laid.skipped["placed drawings whose view isn't drawn"] === 1, "a schedule with no picture, a 3D view and a drawing with no view are left out and counted");
  // the same schedule placed twice, cropped the second time, by two pictures of it; one whose picture isn't among those read; an
  // index with an autotext in it; a 3D view, on the master layout, magnified; a PDF page with no view; and an add-on's view whose
  // picture shows nothing
  const black = { r: 0, g: 0, b: 0 };
  const pen = { color: black, weight: 0.25 };
  const table = { widths: [40, 60], heights: [10, 10], rows: [[{ text: "Doors", justify: "center" as const }, null], [{ text: "D-01", justify: "left" as const }, { text: "900", justify: "right" as const }]], merges: [[0, 0, 0, 1] as [number, number, number, number]] };
  const png = Uint8Array.of(1, 2, 3);
  const mark = { corner: [0.001, -0.008] as const, along: [0.098, 0] as const, up: [0, 0.006] as const, size: 3, color: black, justify: "left" as const };
  const drawingPictures: DrawnPictures = {
    drawings: [
      {
        guid: "pic1",
        kind: "IESV",
        name: "Door List",
        marks: [
          { kind: "fill" as const, shape: { points: Float64Array.of(0, 0, 0.1, 0, 0.1, -0.01, 0, -0.01), ends: Uint32Array.of(4), arcs: new Float64Array(0) }, color: { r: 200, g: 200, b: 200 }, opacity: 50 },
          { kind: "path" as const, points: Float64Array.of(0, -0.01, 0.1, -0.01), pen, line: "Dashed" },
          { kind: "path" as const, points: Float64Array.of(0, 0, 0.1, 0, 0.1, -0.02, 0, -0.02, 0, 0), pen, line: null },
          { kind: "arc" as const, arc: Float64Array.of(0.05, -0.015, 0.004, 1, 0, 0, Math.PI / 2), reflected: true, pen, line: null },
          { kind: "text" as const, text: "Doors", lines: ["Doors"], justify: "center" as const, corner: [0.001, -0.008] as const, along: [0.098, 0] as const, up: [0, 0.006] as const, size: 3, color: black },
        ],
        table,
      },
      { guid: "pic4", kind: "TOCV", name: "Sheets", marks: ["<PROJECTNAME> <NOTONE>", "<NOTES>", "Plot <autotext-SITE-1> <autotext-SITE-2>"].map((text) => ({ kind: "text", text, lines: [text], ...mark })), table },
      { guid: "pic5", kind: "PERS", name: "Bird", marks: [{ kind: "image", box: Float64Array.of(0, 0, 0.4, 0.3), bytes: png, mime: "image/png", width: 40, height: 30 }], table: null },
      {
        guid: "pic6",
        kind: "",
        name: "plan.pdf",
        marks: [
          { kind: "pdf", box: Float64Array.of(-0.2, -0.1, 0.2, 0.1), bytes: png },
          { kind: "curve", shape: { points: Float64Array.of(0, 0, 0.1, 0), ends: Uint32Array.of(2), arcs: Float64Array.of(0, 1, Math.PI) }, pen, line: null },
        ],
        table: null,
      },
      { guid: "pic7", kind: "APIM", name: "Empty", marks: [], table: null },
    ],
    shownBy: new Map([["pic1", "pic1"], ["pic2", "pic1"], ["pic4", "pic4"], ["pic5", "pic5"], ["pic6", "pic6"], ["pic7", "pic7"]]),
    problems: 0,
  };
  const list = { ...section, name: "Door List", kind: "IESV", source: null };
  const listed = {
    placed: [
      put({ view: list, picture: "pic1", scale: 1, anchor: 1, x: 0.1, y: 0.2, model: [0, -0.02, 0.1, 0] }),
      put({ sequence: 2, view: list, picture: "pic2", scale: 1, magnification: 0.5, anchor: 1, x: 0.1, y: 0.2, model: [0, -0.02, 0.1, 0] }),
      put({ view: list, picture: "pic3" }),
      put({ sequence: 3, view: { ...list, name: "Sheets", kind: "TOCV" }, picture: "pic4", scale: 1 }),
      put({ owner: "master", ownerKind: "masterLayout", view: { ...list, name: "Bird", kind: "PERS", layerCombination: "Plans" }, picture: "pic5", scale: 1, magnification: 2, model: [0, 0, 0.4, 0.3] }),
      put({ sequence: 4, view: null, file: "plan.pdf", picture: "pic6", scale: 1, model: [-0.2, -0.1, 0.2, 0.1] }),
      put({ sequence: 5, view: { ...list, name: "Empty", kind: "APIM" }, picture: "pic7" }),
    ],
    problems: 0,
  };
  const dashes = { guid: "dash", index: 1, name: "Dashed", kind: "dashed", scaled: false, defineScale: 1, period: 6, height: 0, segments: [{ start: 0, length: 4 }], symbol: null };
  const shown = archicadBuilding({ ...read, attributes: { ...attributes, lineTypes: [dashes], layerCombinations: [combination] } as unknown as ArchicadAttributes, drafting: { ...drafting, databases: new Map([...databases, ["ies1", "iesCommon"], ["ies2", "iesCommon"], ["ies3", "iesCommon"]]), sheets, databaseNames: new Map([["lay", "A.01 Plan"], ["master", "A3"]]) } as Drafting, placedDrawings: listed, drawingPictures, planInfo: { project: new Map([["PROJECTNAME", "House"], ["NOTES", ""], ["autotext-SITE-1", "12/3"]]), saved: null } } as unknown as ArchicadRead, "Schedules.pla", palette);
  const at0 = shown.views.findIndex((v) => v.name === "Door List");
  const door = shown.views[at0];
  const onSheet = shown.views.find((v) => v.name === "A.01 Plan")?.drawings ?? [];
  const placedOn = onSheet.filter((v) => v.name === "Door List");
  check( door?.name === "Door List" && door.scale === 1 && !door.sheet && door.table === table, "a schedule on a layout is one view at its size on paper, with its table");
  check(placedOn.length === 2 && placedOn.every((v) => v.view === at0) && placedOn[0]!.scale === 1 && placedOn[1]!.scale === 2, `each drawing of it shows that view, at its own scale (${placedOn.map((v) => v.scale).join()})`);
  const kinds = door?.items.map((i) => i.shape.kind).join() ?? "";
  const bow = door?.items.find((i) => i.shape.kind === "arc")?.shape;
  const title = door?.items.find((i) => i.shape.kind === "text")?.shape;
  check(kinds === "polygon,polygon,arc,line,text" && door?.items[0]?.attrs?.fillOpacity === 50 && !!door?.items[3]?.lineType, `its fills and solid lines, then its dashed lines and texts (${kinds})`);
  check(bow?.kind === "arc" && near(bow.center.x, 50) && near(bow.center.y, -15) && near(bow.startAngle, 0) && near(bow.sweepAngle, -270), `an arc stored clockwise runs the long way round (${bow?.kind === "arc" ? `${bow.startAngle} ${bow.sweepAngle}` : "none"})`);
  check(title?.kind === "text" && title.text === "Doors" && near(title.at.x, 50) && near(title.at.y, -5) && title.height === 3 && title.hAlign === 2, "a text stands in the middle of its box, by its side");
  const seen = (name: string) => ({ view: shown.views.find((v) => v.name === name), on: onSheet.filter((v) => v.name === name) });
  const [index, bird, pdf] = [seen("Sheets"), seen("Bird"), seen("plan.pdf")];
  const autotext = index.view?.items[0]?.shape;
  check(index.on.length === 1 && index.view?.table === table && autotext?.kind === "text" && !autotext.text.includes("<PROJECTNAME>") && autotext.text.includes("<NOTONE>"), `an index is a view with its table, the project's autotexts in it filled (${autotext?.kind === "text" ? autotext.text : "none"})`);
  const words = index.view?.items.map((i) => (i.shape.kind === "text" ? i.shape.text : "none")) ?? [];
  check(words.length === 2 && words[1] === "Plot 12/3 <autotext-SITE-2>", `a custom field's key fills too, one the project doesn't hold stays, and a text with nothing left in it goes (${words.join(" | ")})`);
  const [shot] = bird.view?.files ?? [];
  check(bird.on.length === 1 && bird.on[0]!.scale === 0.5 && bird.on[0]!.hidden === undefined && shot?.bytes === png && [shot.x0, shot.y0, shot.x1, shot.y1].join() === "0,0,400,300" && shot.width === 40, "a 3D view is a view with its picture in it, on the layout from its master, with no layers to hide");
  const [page] = pdf.view?.files ?? [];
  const bent = pdf.view?.items[0]?.shape;
  check(pdf.on.length === 1 && page?.mime === "application/pdf" && [page.x0, page.y0, page.x1, page.y1].join() === "-200,-100,200,100" && bent?.kind === "polygon" && bent.points.length > 4, `a PDF placed from a file has a view of its own; a line with an arc is drawn round it (${bent?.kind === "polygon" ? bent.points.length : "none"} points)`);
  check(!shown.views.some((v) => v.name === "Empty") && shown.skipped["placed drawings whose view isn't drawn"] === 1, "a drawing whose picture shows nothing is counted as left out");
  check(shown.skipped.schedules === 2 && shown.skipped["schedules and indexes on layouts"] === 1, `the schedules brought in aren't counted as left out (${shown.skipped.schedules}, ${shown.skipped["schedules and indexes on layouts"]})`);
}
check(!model.objects.some((o) => o.name === "STAMP") && model.drawing.some((d) => d.storey === 1 && d.shape.kind === "text" && d.shape.text.startsWith("Kitchen")), "a zone's stamp, which the file puts on no story, isn't an object on the ground story; the zone is labelled on its own story");
check(model.cameras.length === 1 && model.cameras[0].eye.join() === "1000,2000,1550" && model.cameras[0].viewCone === 90 && model.notes.some((n) => n.startsWith("cameras are saved views")), "a camera is kept in mm for a saved view, and said so");
{
  // a louvre bay's frames (Grow's): its sides and rails, with slats reaching past it; a level panel; frames out of one plane
  const P = (x: number, y: number, z: number) => ({ x, y, z });
  const bay = panelBox([P(0, 0, 0), P(0.05, 0, 0), P(0.05, 0, 0), P(0.05, 0, 0.3), P(0, 0, 0.3), P(0.05, 0, 0.3), P(-0.03, 0, 0.1), P(0.04, 0, 0.1)]);
  const flat = panelBox([P(0, 0, 2), P(1, 0, 2), P(1, 0.5, 2), P(0, 0.5, 2)]);
  const bent = panelBox([P(0, 0, 0), P(1, 0, 0), P(1, 0.5, 1), P(0, 0.5, 1)]);
  const extent = (b: typeof bay) => (b ? [Math.min(...b.map((p) => p.x)), Math.max(...b.map((p) => p.x)), Math.min(...b.map((p) => p.z)), Math.max(...b.map((p) => p.z))].map((v) => +v.toFixed(3)).join() : "none");
  check(extent(bay) === "-0.03,0.05,0,0.3" && bay!.every((p) => near(p.y, 0)) && !!flat && flat.every((p) => near(p.z, 2)) && bent === null, `a panel whose frames don't close is the rectangle they span, in their plane (${extent(bay)}; level ${!!flat}; bent ${bent})`);
}
{
  // a CW Window's leaf, drawn in its panel's plane (x along, y up, z to the back: its face 40 mm in front): on a curtain
  // wall running +x with its front to the left, one with its front to the right, and one drawn the other way
  const run = { bodies: [{ closed: false, faces: [{ material: 1, pts: [[0, 0, -0.04], [0.6, 0, -0.04], [0.6, 1.45, -0.04], [0, 1.45, -0.04]] as [number, number, number][] }] }] };
  const panel = [{ x: 0.6, y: 0.035, z: 1 }, { x: 0, y: 0.035, z: 1 }, { x: 0, y: 0.035, z: 2.45 }, { x: 0.6, y: 0.035, z: 2.45 }];
  const span = (b: ReturnType<typeof panelPartBodies>) => {
    const v = b.flatMap((x) => facesOf(x).flat());
    return [0, 1, 2].map((k) => v.filter((_, i) => i % 3 === k)).map((a) => `${Math.round(Math.min(...a))}..${Math.round(Math.max(...a))}`).join(" ");
  };
  const ahead = span(panelPartBodies(run, panel, { x: 1, y: 0 }, false, () => ({})));
  const flipped = span(panelPartBodies(run, panel, { x: 1, y: 0 }, true, () => ({})));
  const back = span(panelPartBodies(run, panel, { x: -1, y: 0 }, false, () => ({})));
  const sloped = panelPartBodies(run, [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, { x: 0, y: 1, z: 1 }], { x: 1, y: 0 }, false, () => ({}));
  check(ahead === "0..600 75..75 1000..2450" && flipped === "0..600 -5..-5 1000..2450" && back === flipped && !sloped.length, `a curtain wall panel's own part stands in its panel facing the wall's front, whichever way the wall runs; a sloped panel is left plain (${ahead}; ${flipped}; ${back})`);
}
{
  // a window cut through a leaning wall: 4 m long, 200 thick, 3 m high, leaning 600 over its height; a 1 × 1.2 m hole
  const faces = memberSection([0, 0, 0], [4000, 0, 0], [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 800, y: 3000 }, { x: 600, y: 3000 }], []);
  const whole = solidVolume(facesTriangles(faces));
  const cut = cutBodies([{ ...flatFaces(faces) }], { start: { x: 0, y: 0 }, u: { x: 1, y: 0 } }, [{ a0: 1000, a1: 2000, z0: 900, z1: 2100 }]);
  const left = cut ? solidVolume(facesOf(cut[0]).flat()) : NaN;
  check(near(whole, 4000 * 200 * 3000, 1) && near(whole - left, 1000 * 1200 * 200, 1000), `a window is cut through a leaning wall, as through an upright one (${(whole / 1e9).toFixed(3)} → ${(left / 1e9).toFixed(3)} m³)`);
}
{
  // a railing's post kept with a storey's height (Grow's top floors, a hotlinked module's storey) goes onto its railing's
  // line, at the plan's origin or placed; a stair's part keeps its height
  const at = (kind: string, x: number, z: number) => ({ guid: kind + x, owner: { kind, guid: "c" + kind + x }, position: { x, y: 0, z } }) as unknown as PlacedObject;
  const out = railingPartsOnTheirLine({ objects: [at("railing post", 0, 3.2), at("railing post", 5, 3.2), at("tread", 0, 3.2)] } as unknown as LibParts).objects;
  check(out[0].position.z === 0 && out[1].position.z === 0 && out[2].position.z === 3.2, "a railing part loses its stored height, at the plan's origin or placed; a stair's part keeps its");
}
check(model.skipped["walls of no thickness"] === 1 && !model.walls.some((x) => near(x.start.y, 50000)) && !model.objects.some((o) => o.bodies.some((b) => facesOf(b).some((f) => f.some((v, i) => i % 3 === 1 && near(v, 50000))))), `a wall of no thickness and no outline is left out and counted, not made (${JSON.stringify(model.skipped)})`);
check(model.skipped["story markers"] === 2 && !model.skipped["objects of no size"], `a story marker of no size that draws nothing is counted as one (with a section's, which is drawn in its view) (${JSON.stringify(model.skipped)})`);
{
  const beam = model.objects.find((o) => o.name === "OWNPROFILE")?.bodies.flatMap((x) => facesOf(x).flat()) ?? [];
  const bz = beam.filter((_, i) => i % 3 === 2);
  check(beam.length > 0 && near(Math.max(...bz) - Math.min(...bz), 240) && !model.skipped["beams with no section"], "a beam whose profile the project no longer has is drawn from its segment's own copy");
}
check(!model.objects.some((o) => o.name === "TREE") && model.views[0].items.some((it) => it.shape.kind === "polygon" && near(it.shape.points[0].x, 40000)), "an object placed in a section is its outline there, not in the model");
const fill = model.drawing.find((d) => d.shape.kind === "polygon" && d.attrs?.fillPattern === 1);
check(fill?.shape.kind === "polygon" && fill.shape.points.length === 10 && fill.attrs?.fillFore === 128, "a fill with a hole is one outline round it, in its pen's colour");
{
  // a vectorial fill's hatch: one polyline through its dashes, the joins hidden, in its pen
  const strokes = (x0: number) => {
    const h = model.drawing.find((d) => d.shape.kind === "polyline" && d.shape.points.length && Math.abs(d.shape.points[0].x - x0) < 1000);
    if (h?.shape.kind !== "polyline") return null;
    const pts = h.shape.points;
    const segs = Array.from({ length: pts.length / 2 }, (_, i) => [pts[2 * i], pts[2 * i + 1]]);
    return { segs, hidden: h.shape.hidden ?? [], pen: h.attrs?.penFore };
  };
  const lines = strokes(10000);
  check(
    !!lines && lines.segs.length === 10 && lines.segs.every(([a, b]) => near(a.y, b.y) && near(Math.abs(b.x - a.x), 1000) && near((a.y - 50) % 100, 0)) && lines.hidden.length === 9,
    "a hatch sized with the model draws its lines across its fill, 0.1 m apart from its origin",
  );
  const dashes = strokes(20000);
  check(
    !!dashes && dashes.segs.length === 100 && dashes.segs.every(([a, b]) => near(a.x, b.x) && near(Math.abs(b.y - a.y), 50) && near((a.x - 20050) % 100, 0)),
    "a hatch sized on paper is drawn at the plan's scale, turned by its angle, cut to its dashes",
  );
  const bond = strokes(40000);
  const has = (x0: number, y0: number, x1: number, y1: number) => !!bond?.segs.some(([a, b]) => near(a.x, x0) && near(a.y, y0) && near(b.x, x1) && near(b.y, y1));
  check(
    !!bond && has(40000, 100, 40400, 100) && has(40250, 600, 40650, 600) && has(40750, 600, 41000, 600) && has(40200, 200, 40225, 200) &&
      bond.segs.every(([a, b]) => [a, b].every((p) => p.x > 40000 - 1e-6 && p.x < 41000 + 1e-6 && p.y > -1e-6 && p.y < 1000 + 1e-6)) &&
      bond.segs.some(([a]) => near(Math.hypot(a.x - 40000, a.y - 300), 100) && a.y > 300.5),
    "a symbol fill repeats its lines, arcs and dots along its cell axes, cut to the fill",
  );
  const squares = model.drawing
    .filter((o) => o.shape.kind === "polygon" && o.attrs?.fillPattern === 1 && o.attrs.fillFore === 128 && o.shape.points.every((p) => p.x > 39999))
    .map((o) => (o.shape.kind === "polygon" ? o.shape.points : []))
    .map((pts) => [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))]);
  const square = (x0: number, y0: number, x1: number, y1: number) => squares.some((b) => near(b[0], x0) && near(b[1], y0) && near(b[2], x1) && near(b[3], y1));
  check(
    square(40450, 350, 40550, 450) && square(40950, 350, 41000, 450) && square(40700, 850, 40800, 950) && squares.every((b) => b[0] >= 40000 - 1e-6 && b[2] <= 41000 + 1e-6 && b[1] >= -1e-6 && b[3] <= 1000 + 1e-6),
    "a symbol fill's filled shapes are filled in its pen along its cell axes, cut where they cross the fill's outline",
  );
  check(!model.notes.some((n) => /background colour/.test(n)), "vectorial, symbol, gradient and image fills aren't counted as drawn by their background");
  const lawn = model.drawing.find((o) => o.shape.kind === "polygon" && o.attrs?.fillPattern === 1 && o.shape.points.some((p) => near(p.x, 50000)) && o.shape.points.some((p) => near(p.x, 51000)));
  check(lawn?.attrs?.fillFore === 77 && lawn.attrs.fillBack === 77 && model.notes.some((n) => /image fills are their image's average colour/.test(n)), "an image fill is its image's average colour");
  const avg = averageOf(new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 0, 0]));
  check(avg?.r === 128 && avg.g === 0 && avg.b === 128 && averageOf(new Uint8Array([9, 9, 9, 0])) === null, "an image's average colour weighs each pixel by its opacity");
  const faded = model.drawing.find((d) => d.gradient);
  check(
    !!faded?.gradient && near(faded.gradient.map.origin.x, 31000) && near(faded.gradient.map.u.x, 30850) && faded.gradient.map.shape === 1 && faded.gradient.stops.length === 2 && faded.gradient.stops[1].opacity === 0,
    "a gradient fill keeps its gradient: from its origin along its own x axis, its pen's colour to clear (no background pen)",
  );
}

{
  // a section's line through its markers, bubbles with its ID at its ends; an elevation's bubble; on every story's plan
  const onPlan = (storey: number) => model.drawing.filter((d) => d.storey === storey);
  const line = model.drawing.find((d) => d.shape.kind === "polyline" && d.shape.points.length === 3 && near(d.shape.points[0].x, 70000));
  check(line?.shape.kind === "polyline" && line.shape.points.map((p) => p.y).join() === "10000,0,-10000", "a section's line runs through its markers in order, start to end");
  const ids = (storey: number) => onPlan(storey).filter((d) => d.shape.kind === "text" && /^(A-A|E-01)$/.test(d.shape.text)).length;
  check(ids(0) === 3 && ids(1) === 3, "its ID stands at both its ends, an elevation's once, on every story's plan");
  check(onPlan(0).some((d) => d.shape.kind === "arc" && near(d.shape.radius, 300) && near(d.shape.center.y, 10000)), "its bubble is its marker's size at the plan's scale");
  check(!model.skipped["section markers"] && model.skipped["story markers"] >= 1, "sections' markers are drawn; their story markers (drawn in their views) aren't");
}

// written into a drawing and opened again
const s = openVwx(blankDrawing("mm"));
const written = writeBuilding(s, model);
const again = openVwx(s.doc.toBytes(), "again.vwx");
const designs = again.doc.layers().filter((l) => l.kind === "design");
const count = designs.reduce((n, l) => n + again.doc.objects(l.id).length, 0);
check(written.walls === 4 && written.slabs === 1 && written.openings === 2 && designs.length >= 2 && count > 0, `written and opened again (${written.walls} walls, ${written.objects} other, ${written.drawing} 2D; ${count} objects)`);
{
  const wire = model.objects.find((o) => o.name === "WIRE");
  const loop = wire?.lines?.find((l) => l.closed);
  check(wire?.bodies.length === 0 && wire.lines?.length === 2 && loop?.points.length === 12 && loop.points[2] === 2000 && !model.skipped["morphs with no body"], `a morph of edges only is its edges as 3D polygons, a closed one round its loop (${wire?.lines?.map((l) => l.points.length / 3 + (l.closed ? " closed" : "")).join(", ")})`);
  const t = edgeChains([0, 1, 1, 2, 1, 3]);
  check(t.length === 3 && t.every((c) => c.points.length === 2 && !c.closed), "edge chains stop where three edges meet");
}
{
  const at = (k: number) => model.drawing.filter((d) => d.storey === k);
  const lines = at(0).filter((d) => d.shape.kind === "line" && near(d.shape.a.x, 60000) && near(d.shape.b.y, 0));
  const bubble = at(0).find((d) => d.shape.kind === "arc" && near(d.shape.center.x, 60000));
  const label = at(1).find((d) => d.shape.kind === "text" && d.shape.text === "B");
  check(lines.length === 1 && bubble?.shape.kind === "arc" && near(bubble.shape.radius, 500) && near(bubble.shape.center.y, -500) && !!label && !model.objects.some((o) => o.type === "Standard grid marker"), "a grid marker from Archicad's library is its line and end bubble (1 m across at 1:100) on every story, not a box");
}
check(!model.objects.some((o) => o.type === "Built-in Drawing Title") && model.skipped["drawing titles"] === 1, "a layout's drawing title isn't put in the model");
check(Object.keys(written.failed).length === 0, `nothing failed to be made (${JSON.stringify(written.failed)})`);

// what each element is painted in: its own surface only where that overrides, else its building material's
{
  const surfaceOf = (index: number, name: string) => ({ ...attributes.surfaces[0], guid: `s${index}`, index, name });
  const painted = {
    ...attributes,
    surfaces: [surfaceOf(1, "Paint"), surfaceOf(2, "Tiles"), surfaceOf(3, "Glass")],
    buildingMaterials: [{ guid: "bm5", index: 5, name: "Clay", surface: 2 }],
    composites: [{ guid: "c4", index: 4, name: "Layers", skins: [{ buildingMaterial: 5, thickness: 0.2 }] }],
  } as unknown as ArchicadAttributes;
  const roofOf = (id: string, overridden: boolean, extra: Partial<Roof> = {}) =>
    ({ ...base(id, F0, 0, 1), thickness: 0.2, pivot: { begin: { x: 0, y: 0 }, end: { x: 10, y: 0 } }, side: 1, slope: 0, level: 3, outline: poly(square(0, 0, 10, 5)), structure: "basic", buildingMaterial: 5, composite: 0, surfaces: [{ index: 1, overridden }, surface], edges: [], openings: [], ...extra }) as unknown as Roof;
  const meshOf = (id: string, overridden: [boolean, boolean]) =>
    ({ ...base(id, F0, 0, 1), level: 0, skirt: 1, outline: [square(20, 0, 24, 4).map((q) => ({ ...q, z: 0 }))], outlinePolygon: poly(square(20, 0, 24, 4)), points: [], ridges: [], surfaces: [1, 3], overridden, buildingMaterial: 5, box: null }) as unknown as Construction["meshes"][number];
  const morph = { ...base("morph", F0, 0, 1), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], body: "mb", positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), triangles: new Uint32Array([0, 2, 1, 0, 1, 3]), triangleSurfaces: new Int32Array([1, -1]), buildingMaterial: 5, edges: new Uint32Array(0), failedPolygons: 0 } as unknown as Construction["morphs"][number];
  const shellOf = (id: string, overridden: boolean) =>
    ({ ...base(id, F0, 0, 1), thickness: 0.2, origin: null, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], structure: "basic", buildingMaterial: 5, composite: 0, surfaces: [{ index: 1, overridden }, surface], revolved: { profile: [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 0 }], closed: true, angle: 2 * Math.PI, segments: 4 } }) as unknown as Construction["shells"][number];
  const beamOf = (id: string, own: number | null) => {
    const square4 = [{ x: -0.1, y: -0.1 }, { x: 0.1, y: -0.1 }, { x: 0.1, y: 0.1 }, { x: -0.1, y: 0.1 }, { x: -0.1, y: -0.1 }];
    const part = { buildingMaterial: 5, fill: 1, fillPen: 1, fillBackgroundPen: -1, contours: [{ points: square4, arcs: [] }] };
    return { ...base(id, F0, 0, 1), begin: { x: 0, y: 30 }, end: { x: 4, y: 30 }, level: 2, slant: 0, arc: 0, anchor: 4, axis: null, segments: [{ guid: `${id}s`, section: { kind: "profile", profileObject: "p", profile: null, parts: [part] }, bounds: null, material: null, surface: own }] } as unknown as Beam;
  };
  // a curtain wall 2 m long and 3 m high: a frame whose part overrides its surface, one whose part doesn't, and one with
  // neither a part nor a body, 0.2 m wide by default; a panel of 20 mm glass set 50 mm in from its frames' axes, one with
  // no part and one whose frames leave it no room
  const up = (x: number, guid: string, body: boolean, width = 0.05) =>
    ({ guid, segment: "cs", axis: { begin: { x, y: 0, z: 0 }, end: { x, y: 0, z: 3 } }, bounds: { min: { x, y: 0, z: 0 }, max: { x, y: 0, z: 3 } }, boundsOfBody: body, section: { width, depthFrom: -0.05, depthTo: 0.05 }, template: null });
  const sheet = (guid: string) => ({ guid, segments: ["cs"], frames: ["f1", "f2"], polygon: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 0, z: 3 }, { x: 0, y: 0, z: 3 }], template: null });
  const curtain = { ...base("cw", F0, 0, 1), segments: [{ guid: "cs", begin: { x: 0, y: 0, z: 0 }, end: { x: 2, y: 0, z: 0 } }], frames: [up(0, "f1", true), up(2, "f2", true), up(1, "f3", false, 0.2)], panels: [sheet("p1"), sheet("p2"), sheet("p3")] } as unknown as Structure["curtainWalls"][number];
  const partOf = (kind: string, guid: string, params: Record<string, unknown>) => ({ ...placed, guid: `${guid}part`, floor: null, layer: 1, id: "", position: { x: 0, y: 0, z: 0 }, angle: 0, mirrored: false, a: 1, b: 1, height: 1, owner: { kind, guid }, params: Object.entries(params).map(([name, value]) => ({ name, type: "length", code: 2, value, dims: null, flags: 0 })) }) as unknown as PlacedObject;
  const axes = [0, 0, 2, 0, 2, 3, 0, 3, 0, 0];
  const glass = { bOverrideOutSurf: true, outsideSurface: 3, panelBMat: 5, ac_thickness: 0.02, AC_FrameAxisCoords: axes, AC_PanelCoords: [0.05, 0.05, 1.95, 0.05, 1.95, 2.95, 0.05, 2.95, 0.05, 0.05] };
  const parts = [
    partOf("curtain wall frame", "f1", { bOverrideSurface: true, matFrame: 1, ac_CWFrameBuildMat: 5 }),
    partOf("curtain wall frame", "f2", { bOverrideSurface: false, matFrame: 1, ac_CWFrameBuildMat: 5 }),
    partOf("curtain wall panel", "p1", glass),
    partOf("curtain wall panel", "p3", { ...glass, AC_PanelCoords: [0, 0] }),
  ];
  const build = (withParts: boolean, wallOf = curtain, library?: []) =>
    archicadBuilding(
      {
        ...read,
        library,
        attributes: painted,
        construction: { ...construction, walls: [], slabs: [], openings: [], roofs: [roofOf("bare", false), roofOf("clad", true), roofOf("layered", false, { structure: "composite", composite: 4 } as Partial<Roof>)], meshes: [meshOf("ground", [true, false]), meshOf("lawn", [false, false])], morphs: [morph], shells: [shellOf("dome", false), shellOf("cap", true)] },
        structure: { ...structure, beams: [beamOf("timber", null), beamOf("boxed", 1)], columns: [], curtainWalls: [wallOf] },
        libparts: { ...libparts, doors: [], windows: [], objects: withParts ? parts : [] },
      } as unknown as ArchicadRead,
      "Painted.pla",
      palette,
    );
  const m = build(true);
  const inWhat = (of: typeof m, id: string) => (of.objects.find((o) => o.name === id)?.bodies ?? []).map((b) => (b.material === undefined ? "none" : of.materials[b.material].name)).join();
  const rows: [string, string, string][] = [
    ["BARE", "Tiles", "a roof whose surface doesn't override shows its building material's"],
    ["CLAD", "Paint", "a roof whose surface overrides shows that"],
    ["LAYERED", "Tiles", "a composite roof whose surface doesn't override shows its first skin's"],
    ["GROUND", "Paint,Tiles", "a mesh's top overrides, its sides show the building material's"],
    ["LAWN", "Tiles", "a mesh neither of whose surfaces overrides is one body in its building material's"],
    ["MORPH", "Paint,Tiles", "a morph's faces each show their own surface or the building material's"],
    ["DOME", "Tiles", "a shell whose surface doesn't override shows its building material's"],
    ["CAP", "Paint", "a shell whose surface overrides shows that"],
    ["TIMBER", "Tiles", "a profiled beam with no surface of its own shows its profile's"],
    ["BOXED", "Paint", "a profiled beam with a surface of its own shows that"],
    ["CW", "Paint,Tiles,Glass", "a curtain wall's frames and panels show their own parts' surfaces"],
  ];
  for (const [id, want, what] of rows) check(inWhat(m, id) === want, `${what} (${inWhat(m, id)})`);
  check(m.objects.find((o) => o.name === "CLAD")?.material !== m.objects.find((o) => o.name === "BARE")?.material, "and a roof's own material is the one it shows");
  const wallBodies = (of: typeof m) => of.objects.find((o) => o.name === "CW")?.bodies ?? [];
  const spans = (b: Parameters<typeof facesOf>[0]) => [0, 1, 2].map((k) => facesOf(b).flatMap((f) => f.filter((_, i) => i % 3 === k))).map((v) => `${Math.round(Math.min(...v))}..${Math.round(Math.max(...v))}`).join(" ");
  const counts = wallBodies(m).map((b) => facesOf(b).length).join();
  check(counts === "6,6,6", `a frame with no part and no body, a panel with no part and one its frames leave no room aren't drawn (${counts} faces)`);
  check(spans(wallBodies(m)[2]) === "50..1950 -10..10 50..2950", `a panel is its part's outline, half its thickness either side of its frames' axes (${spans(wallBodies(m)[2])})`);
  // in an archive, which packs its libraries, the placed parts are drawn too: not these, their curtain wall has drawn them
  const packed = build(true, curtain, []);
  check(wallBodies(packed).length === 3 && packed.objects.length === m.objects.length, `a panel its curtain wall draws isn't drawn again as a placed part (${packed.objects.length} objects, ${m.objects.length} without a library)`);
  // Archicad 21, whose frames all have bodies and whose parts aren't read: every panel as it was
  const old = build(false, { ...curtain, frames: curtain.frames.map((f) => ({ ...f, boundsOfBody: true })) });
  const drawn = wallBodies(old).map((b) => `${b.material ?? "plain"}:${facesOf(b).length}`).join();
  check(wallBodies(old).length === 2 && facesOf(wallBodies(old)[0]).length === 18 && facesOf(wallBodies(old)[1]).length >= 3, `a curtain wall whose parts the file doesn't give keeps every frame and panel (${drawn})`);
  // a panel leaning back on a wall that runs toward -x, and one whose axes aren't its corners' size
  const params = (partOf("curtain wall panel", "x", glass) as PlacedObject).params;
  const lean = panelSlab(params, [{ x: 5, y: 1, z: 0 }, { x: 3, y: 1, z: 0 }, { x: 3, y: 1 + 3 * Math.sin(0.3), z: 3 * Math.cos(0.3) }, { x: 5, y: 1 + 3 * Math.sin(0.3), z: 3 * Math.cos(0.3) }], { x: -1, y: 0 });
  const volume = lean ? solidVolume(facesTriangles(lean)) : 0;
  check(!!lean && near(volume, 1900 * 2900 * 20, 1), `a leaning panel is as thick as an upright one (${(volume / 1e9).toFixed(4)} m³)`);
  check(panelSlab(params, [{ x: 0, y: 0, z: 0 }, { x: 1.5, y: 0, z: 0 }, { x: 1.5, y: 0, z: 3 }, { x: 0, y: 0, z: 3 }], { x: 1, y: 0 }) === null, "a panel whose axes aren't the size of its corners has no slab");
}
// a revolved shell: a closed profile turned about its local z, through its matrix
{
  const matrix = [1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 0.5];
  const profile = [
    { x: 0, y: 1 },
    { x: 1, y: 1 },
    { x: 1, y: 0 },
    { x: 0, y: 0 },
  ];
  const whole = revolvedFaces({ matrix, revolved: { profile, closed: true, angle: 2 * Math.PI, segments: 4 } }, 3000);
  const zs = (whole ?? []).flatMap((f) => f.filter((_, i) => i % 3 === 2));
  const xs = (whole ?? []).flatMap((f) => f.filter((_, i) => i % 3 === 0));
  check(whole?.length === 12 && Math.min(...zs) === 3500 && Math.max(...zs) === 4500 && Math.max(...xs) === 11000 && Math.min(...xs) === 9000, `a revolved shell: a body round its axis in its frame (${whole?.length} faces)`);
  check(whole!.filter((f) => f.length === 9).length === 8, "a revolved shell: its corners on the axis make triangles, not quads");
  const half = revolvedFaces({ matrix, revolved: { profile, closed: true, angle: Math.PI, segments: 4 } }, 0);
  check(half?.length === 6 + 2, `a part-revolved shell is capped at both ends (${half?.length} faces)`);
}

// how doors and windows stand in their wall: a made-up part whose script draws its frame off its middle, 0.2 m along (0.3 where
// its reveal is behind the frame), its frame's thickness into the wall, as high as its reveal is deep above 1 m
{
  const script = new TextEncoder().encode("LET w = 0.2\nIF WIDO_REVEAL_SIDE THEN w = 0.3\nBLOCK w, 1 + WIDO_SILL, WIDO_FRAME_THICKNESS\n");
  const bytes = new Uint8Array(16 + script.length);
  bytes.set(script, 16);
  const file = { guid: "f", fileName: "Door.gsm", mime: "", bytes, gsm: { version: 43, signature: "GDLX", mainGuid: "", revisionGuid: "", ancestry: [], sections: [{ name: "3DSC", offset: 0, length: bytes.length }] } };
  const params = [{ name: "gs_frame_thk", type: "length", code: 2, value: 0.06, dims: null, flags: 0 }];
  const put = (guid: string, over: object): WallOpening => ({ ...libparts.doors[0], params, along: 2.5, revealDepthFromSide: 0.1, guid, id: guid, ...over }) as WallOpening;
  const doors = [
    put("right", {}),
    put("left", { refSide: true }),
    put("turned", { otherSide: true, refSide: true }),
    put("turnedRight", { otherSide: true }),
    put("mirrored", { mirrored: true }),
    put("anchored", { anchor: -1 }),
    put("deep", { revealDepthFromSide: 0.12 }),
  ];
  const m = archicadBuilding({ ...read, library: [file], libparts: { ...libparts, doors, windows: [] } } as unknown as ArchicadRead, "House.pla", palette, new Map());
  /** a door's body: along the wall from its middle, across it (its faces at 0 and -300), and up from its sill */
  const box = (k: number): string => {
    const pts = facesOf(m.openings[k]!.bodies![0]!).flat();
    const span = (a: number, off: number): string => {
      const v = pts.filter((_, i) => i % 3 === a).map((x) => Math.round(x - off));
      return `${Math.min(...v)}..${Math.max(...v)}`;
    };
    return `${span(0, 2500)} ${span(1, 0)} ${span(2, m.openings[k]!.sill)}`;
  };
  check(box(0) === "-200..0 -200..-140 0..1100", `a frame whose reveal is measured from the wall's right face, and that opens to it, starts its reveal's depth inside it (${box(0)})`);
  check(box(1) === "-300..0 -160..-100 0..1100", `measured from the left face, it still faces right and starts as far inside the left one (${box(1)})`);
  check(box(2) === "0..200 -160..-100 0..1100", `turned round, its start and its way along the wall turn with it (${box(2)})`);
  check(box(3) === "0..300 -200..-140 0..1100", `turned round and measured from the right face (${box(3)})`);
  check(box(4) === "0..200 -200..-140 0..1100", `mirrored, it is flipped along the wall only (${box(4)})`);
  check(box(5) === box(0), `the anchor doesn't move it: its distance is its middle's (${box(5)})`);
  check(box(6) === "-200..0 -180..-120 0..1120", `another reveal is another run of its scripts (${box(6)})`);
}

// skylights: each is drawn by its library part's scripts from the middle of its lower edge, turned by its azimuth, and its hole
// is cut in its roof, flat or pitched, with its upper and lower edges as its part sets them
{
  const script = new TextEncoder().encode("ADDX -A/2\nBLOCK A, B, 0.1\n");
  const bytes = new Uint8Array(16 + script.length);
  bytes.set(script, 16);
  const file = { guid: "f", fileName: "Rooflight.gsm", mime: "", bytes, gsm: { version: 43, signature: "GDLX", mainGuid: "", revisionGuid: "", ancestry: [], sections: [{ name: "3DSC", offset: 0, length: bytes.length }] } };
  const flat = { ...base("fr", F0, 0, 1), thickness: 0.2, pivot: { begin: { x: 0, y: 0 }, end: { x: 10, y: 0 } }, side: 1, slope: 0, level: 3, outline: poly(square(0, 0, 10, 5)), structure: "basic", buildingMaterial: 0, composite: 0, surfaces: [surface, surface], edges: [], openings: [] } as Roof;
  const pitched = { ...flat, slope: 0.2 } as Roof;
  const param = (name: string, value: unknown) => ({ name, type: "length", code: 2, value, dims: null, flags: 0 });
  const light = (over: object, set: Record<string, unknown> = {}) => {
    const own = { width: 1, height: 2, ...over } as { width: number; height: number };
    return { ...placed, guid: "sky", id: "SKY", floor: F0, layer: 1, libPart: { ...placed.libPart, fileName: "Rooflight.gsm", name: "Rooflight" }, params: [param("A", own.width), param("B", own.height), ...Object.entries(set).map(([k, v]) => param(k, v))], roof: "fr", mirrored: false, otherSide: false, position: { x: 3, y: 1 }, level: 3.2, azimuth: 0, pitch: 0, ...own };
  };
  const build = (roof: Roof, skylights: unknown[]) =>
    archicadBuilding({ ...read, library: [file], construction: { ...construction, walls: [], slabs: [], openings: [], roofs: [roof] }, libparts: { ...libparts, doors: [], windows: [], skylights } } as unknown as ArchicadRead, "House.pla", palette, new Map());
  /** the roof's volume, m³ */
  const volume = (m: ReturnType<typeof build>): number =>
    (m.objects.find((o) => o.name === "FR")?.bodies ?? []).flatMap((b) => facesOf(b)).reduce((sum, f) => {
      for (let k = 1; k + 1 < f.length / 3; k++) {
        const [a, b, c] = [f.slice(0, 3), f.slice(3 * k, 3 * k + 3), f.slice(3 * k + 3, 3 * k + 6)];
        sum += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6e9;
      }
      return sum;
    }, 0);
  const box = (m: ReturnType<typeof build>): string => {
    const pts = facesOf(m.openings[0]!.bodies![0]!).flat();
    return [0, 1, 2].map((a) => pts.filter((_, i) => i % 3 === a).map((x) => Math.round(x))).map((v) => `${Math.min(...v)}..${Math.max(...v)}`).join(" ");
  };
  const one = build(flat, [light({})]);
  check(near(volume(build(flat, [])), 10, 1e-6) && near(volume(one), 9.6, 1e-6), `a skylight is a hole through its flat roof, 1 m by 2 m of 0.2 m (${volume(one).toFixed(4)} m³ left of 10)`);
  check(box(one) === "2500..3500 1000..3000 3200..3300" && !one.openings[0]!.bodies![0]!.box, `it is drawn by its own scripts, on the roof's top (${box(one)})`);
  const turned = build(flat, [light({ azimuth: Math.PI / 2 })]);
  check(box(turned) === "1000..3000 500..1500 3200..3300" && near(volume(turned), 9.6, 1e-6), `turned a quarter, it and its hole run the other way (${box(turned)})`);
  const top = 3 + Math.tan(0.2) + 0.2 / Math.cos(0.2);
  const [whole, square2, plumb] = [[], [light({ level: top, pitch: 0.2 })], [light({ level: top, pitch: 0.2 }, { AC_edge_upper_type: 0, AC_edge_lower_type: 1 })]].map((list) => volume(build(pitched, list)));
  check(near(whole! - square2!, 0.4, 1e-6), `in a pitched roof its hole is cut square to the roof (${(whole! - square2!).toFixed(5)} m³)`);
  check(near(whole! - plumb!, 0.4 - 0.02 * Math.tan(0.2), 1e-6), `a plumb upper edge takes the hole in under it (${(whole! - plumb!).toFixed(5)} m³)`);
  const meeting = build(flat, [light({ height: 0.2 }, { AC_edge_upper_type: 3, AC_edge_upper_angle: 135, AC_edge_lower_type: 3, AC_edge_lower_angle: 135 })]);
  check(near(volume(meeting), 10 - 0.01, 1e-6), `edges that meet inside the roof end there (${volume(meeting).toFixed(4)} m³)`);
  const shallow = build(flat, [light({}, { AC_Custom_3D_Hole: true, gs_hole_outside_depth: 0.5, gs_hole_edge_upper_depth: 0.05, gs_hole_edge_lower_depth: 0.05 })]);
  check(near(volume(shallow), 9.9, 1e-6), `a hole of a set depth goes no deeper (${volume(shallow).toFixed(4)} m³)`);
  const lost = build(flat, [light({ roof: "shell" })]);
  check(near(volume(lost), 10, 1e-6) && lost.openings.length === 1 && lost.skipped["openings in elements other than walls and slabs (not cut)"] === 1, "a skylight in anything but a roof cuts nothing, and is counted");
}

// a texture's alpha cuts its surface out only where the surface uses it for that (flags 1 and 8), not for its bumps or shine
{
  const textured = (name: string, flags: number) => ({ name, texture: { name, width: 1, height: 1, rotation: 0, flags } });
  const picture = (name: string) => ({ fileName: `${name}.png`, mime: "image/png", bytes: new Uint8Array(1) });
  const names = ["leaves", "zinc", "bricks"];
  const images = libraryImages({ attributes: { surfaces: [textured("leaves", 0xffff1019), textured("zinc", 0xffff1081), textured("bricks", 0xffff1000)] }, library: names.map(picture) } as unknown as ArchicadRead, new Set(names.map(imageFileKey)));
  const cut = names.map((n) => images.get(imageFileKey(n))?.cutOut ?? false);
  check(images.size === 3 && cut.join() === "true,false,false", `leaves are cut out by their picture's alpha, zinc that uses it for its shine is solid (${cut.join(", ")})`);

  // and a solid one keeps the colours it holds, not those under its alpha
  const px = new Uint8ClampedArray([181, 188, 191, 90, 200, 200, 200, 255, 0, 0, 0, 0]);
  const had = solidPixels(px, { r: 190, g: 194, b: 195 });
  check(had && [...px].join() === "181,188,191,255,200,200,200,255,190,194,195,255", `a solid picture's alpha leaves its colours alone (${[...px].join(" ")})`);
  check(!solidPixels(new Uint8ClampedArray([1, 2, 3, 255]), { r: 0, g: 0, b: 0 }), "a picture without an alpha is left as it is");
  const png = (type: number) => ({ mime: "image/png", bytes: Uint8Array.from({ length: 26 }, (_, i) => (i === 25 ? type : 0)) });
  check(mayHaveAlpha(png(6)) && mayHaveAlpha(png(3)) && !mayHaveAlpha(png(2)) && !mayHaveAlpha({ mime: "image/jpeg", bytes: new Uint8Array(26) }), "a PNG's header says whether it can have an alpha");
}

// where a beam's and a column's section stands on its line or point: by its anchor, either way round, and a profile by its
// own origin (Archicad's own sections draw them so; the reader's cache has the height the wrong way round)
{
  const rect = { kind: "rectangular", width: 0.2, height: 0.4 };
  // an L: 0 to 0.3 m across and 0.1 m down to 0.5 m up
  const corner = [{ x: 0, y: -0.1 }, { x: 0.3, y: -0.1 }, { x: 0.3, y: 0 }, { x: 0.1, y: 0 }, { x: 0.1, y: 0.5 }, { x: 0, y: 0.5 }, { x: 0, y: -0.1 }];
  const profile = { kind: "profile", profileObject: "p", profile: null, parts: [{ buildingMaterial: 1, fill: 1, fillPen: 1, fillBackgroundPen: -1, contours: [{ points: corner, arcs: [] }] }] };
  const member = (section: unknown) => [{ guid: "s", section, bounds: null, material: null, surface: 1 }];
  const beamAt = (id: string, section: unknown, anchor: number, mirrored: boolean, axis: unknown = null) =>
    ({ ...base(id, F0, 0, 1), begin: { x: 0, y: 30 }, end: { x: 4, y: 30 }, level: 2, slant: 0, arc: 0, anchor, mirrored, axis, segments: member(section) }) as unknown as Beam;
  const columnAt = (id: string, section: unknown, anchor: number, mirrored: boolean, rotation = 0, axis: unknown = null) =>
    ({ ...base(id, F0, 0, 1), origin: { x: 5, y: 5 }, bottomOffset: 0, topOffset: 0, topFloor: null, storedHeight: 2, height: 2, rotation, slant: Math.PI / 2, slantDirection: 0, axis, anchor, mirrored, segments: member(section) }) as unknown as Column;
  const line = (x: number, y: number) => ({ begin: { x, y, z: 0 }, end: { x, y, z: 2 } });
  const m = archicadBuilding(
    {
      ...read,
      construction: { ...construction, walls: [], slabs: [], openings: [], roofs: [], meshes: [], morphs: [], shells: [] },
      structure: {
        ...structure,
        curtainWalls: [],
        beams: [beamAt("hung", rect, 1, false), beamAt("stood", rect, 7, false), beamAt("mid", rect, 4, false), beamAt("left", rect, 0, false), beamAt("leftm", rect, 0, true), beamAt("right", rect, 8, false), beamAt("ell", profile, 1, false), beamAt("ellm", profile, 7, true), beamAt("cached", rect, 0, false, { begin: { x: 0, y: 29.9, z: 1.8 }, end: { x: 4, y: 29.9, z: 1.8 } })],
        columns: [columnAt("cmid", rect, 4, false), columnAt("cright", rect, 5, false), columnAt("crightm", rect, 5, true), columnAt("cback", rect, 1, false), columnAt("cturned", rect, 1, false, Math.PI / 2), columnAt("cell", profile, 5, false), columnAt("cellm", profile, 5, true), columnAt("ccached", rect, 5, false, 0, line(4.9, 5))],
      },
      libparts: { ...libparts, doors: [], windows: [], objects: [] },
    } as unknown as ArchicadRead,
    "Members.pla",
    palette,
  );
  const span = (id: string): string => {
    const f = m.objects.find((o) => o.name === id.toUpperCase())?.bodies.flatMap((b) => facesOf(b).flat()) ?? [];
    const of = (k: number) => { const v = f.filter((_, i) => i % 3 === k); return `${Math.round(Math.min(...v))}..${Math.round(Math.max(...v))}`; };
    return id.startsWith("c") && id !== "cached" ? `${of(0)} ${of(1)}` : `${of(1)} ${of(2)}`;
  };
  const rows: [string, string, string][] = [
    ["hung", "29900..30100 1600..2000", "a beam held by its top's middle hangs under its line"],
    ["stood", "29900..30100 2000..2400", "one held by its foot's middle stands on it"],
    ["mid", "29900..30100 1800..2200", "one held by its middle is about it"],
    ["left", "29800..30000 1600..2000", "one held by its top left hangs to the right of its line"],
    ["leftm", "30000..30200 1600..2000", "and to the left when mirrored"],
    ["right", "30000..30200 2000..2400", "one held by its foot's right stands to the left"],
    ["ell", "29700..30000 1900..2500", "a profiled beam has its profile's origin on the line, its x to the right"],
    ["ellm", "30000..30300 1900..2500", "and to the left when mirrored, whatever its anchor"],
    ["cached", "29800..30000 1600..2000", "a beam with a cached middle line runs along it"],
    ["cmid", "4900..5100 4800..5200", "a column held by its middle is about its point"],
    ["cright", "4800..5000 4800..5200", "one held by its right is to the left of it"],
    ["crightm", "5000..5200 4800..5200", "and to the right when mirrored"],
    ["cback", "4900..5100 4600..5000", "one held by its back is in front of it"],
    ["cturned", "5000..5400 4900..5100", "and turns about it"],
    ["cell", "5000..5300 4900..5500", "a profiled column has its profile's origin on its point"],
    ["cellm", "4700..5000 4900..5500", "and its x the other way when mirrored"],
    ["ccached", "4800..5000 4800..5200", "a column with a cached middle stands on it"],
  ];
  for (const [id, wanted, what] of rows) check(span(id) === wanted, `${what} (${span(id)})`);
  const plan = m.drawing.map((d) => (d.shape.kind === "polygon" ? d.shape.points : [])).filter((p) => p.length === 4);
  check(plan.some((p) => near(Math.min(...p.map((q) => q.x)), 4800) && near(Math.max(...p.map((q) => q.x)), 5000)), "a column's outline in plan is where its body is");
}

// a project saved with every layer showing: a layer no working combination shows, and one whose elements only double another's
{
  // forty walls on layer 0; a second roof over the first (cut smaller), each on its layer; a massing volume; a lone tree
  const wall = (i: number): number[] => [i * 1000, 0, i * 1000 + 900, 300, 3000];
  const used = [...Array.from({ length: 40 }, () => 0), 1, 2, 3, 4];
  const names = [...Array.from({ length: 40 }, () => "WAL"), "RFC-1", "RFC-1", "MASS", "TREE"];
  const places = [...Array.from({ length: 40 }, (_, i) => wall(i)), [0, 0, 9000, 5000, 6000], [100, 0, 8900, 5000, 6000], [0, 0, 40000, 300, 6000], [-5000, 0, -4000, 1000, 7000]].flat();
  // how many combinations show each layer: the first roof 9, the second 3, the massing none, the tree 1
  const hides = helperLayers(used, [9, 9, 3, 0, 1], { names, places });
  check([...hides].sort().join() === "2,3", `the doubled roof's layer and the massing's start hidden, the tree's doesn't (${hides.join(", ")})`);
  const moved = places.slice();
  moved[5 * 41 + 4] = 6500;
  check(helperLayers(used, [9, 9, 3, 1, 1], { names, places: moved }).length === 0, "a roof at another height is no copy, and a layer some combination shows stays");
  check(helperLayers(used, [0, 9, 9, 9, 9], { names, places }).length === 0, "nothing is hidden when it would be most of the building");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");

/** A body's faces (each convex, here) as triangles, 9 numbers each. */
function facesTriangles(faces: readonly number[][]): number[] {
  const out: number[] = [];
  for (const f of faces) for (let i = 3; i + 5 < f.length; i += 3) out.push(f[0], f[1], f[2], f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5]);
  return out;
}
