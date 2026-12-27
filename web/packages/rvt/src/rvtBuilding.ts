// A Revit model, as rvt-rs reads it (rvtModel.ts), turned into the building model Rodeo imports
// (building.ts). rvt-rs places each element at its location (the middle of its plan box, at its
// foot), turned by its rotation about z, with a profile centred there and extruded up its height:
// a wall's profile runs its length along the wall (the longer side when its line wasn't decoded and
// only its box was) and its thickness across it, a floor's is its outline. Walls and floors become
// Rodeo's walls and slabs from those; everything else (and a wall or floor rvt-rs gives a body
// of another shape: curved, tapered, sloped) takes its body from rvt-rs's glTF, which draws each
// element's as rvt-rs's IFC export does. Rooms become rooms (outline, number, name, height and
// properties; app/buildingWrite.ts makes them Space objects). What rvt-rs
// couldn't decode is drawn as the element's box, see-through, and the notes say how many; a door or
// window in a wall is drawn as a plain panel in the wall instead, so its box never sticks out. An RPC
// tree, person or car (Revit's photo entourage, which keeps no geometry for it) is drawn as a plain
// trunk and crown, figure or car body filling its box instead, so a site's trees don't hide the
// building in 3D.

import type { Pt } from "@rodeo.build/vwx/types";
import { type Body, type BuildingModel, type BuildingObject, type Category, type Component, type Material, type Opening, type Property, type PropertySets, type Rgb, type Room, type Slab, type Wall } from "@rodeo.build/vwx/building";
import { fullerGrids } from "./rvtModelGrids.ts";
import type { GridFile } from "./rvtRecordGrids.ts";
import type { LevelFile } from "./rvtRecordLevels.ts";
import { parseGltf } from "@rodeo.build/gltf";
import { facesOf, flatFaces, NO_WASM, faceCount } from "@rodeo.build/format";
import { csgLimit } from "@rodeo.build/vwx/csg";
import { wasm } from "./wasm.ts";
import type { RvtEntity, RvtPropertySet, RvtRead, RvtValue } from "./rvtModel.ts";
import { wallBox, withPlainWalls } from "./rvtWalls.ts";
import earcut from "earcut";
import { type IfcOpening, type OpeningInWall, cutBodyWall, holeRays, ifcOpenings, openingBoxIn, outlineIn, signedVolume, subtractFrom, triangulateBody, wallFrameOf } from "./rvtOpenings.ts";

const FT = 304.8;

/** Revit's categories, by the IFC class rvt-rs files an element under (and the predefined type where it splits one). */
const CATEGORIES: Readonly<Record<string, string>> = {
  IFCWALL: "Walls",
  IFCCURTAINWALL: "Curtain Walls",
  IFCSLAB: "Floors",
  "IFCSLAB.ROOF": "Roofs",
  "IFCSLAB.LANDING": "Stairs",
  "IFCSLAB.BASESLAB": "Structural Foundations",
  IFCROOF: "Roofs",
  IFCDOOR: "Doors",
  IFCWINDOW: "Windows",
  IFCCOLUMN: "Columns",
  IFCBEAM: "Structural Framing",
  IFCMEMBER: "Structural Framing",
  "IFCMEMBER.MULLION": "Curtain Wall Mullions",
  "IFCMEMBER.STRINGER": "Stairs",
  IFCPLATE: "Curtain Panels",
  IFCFOOTING: "Structural Foundations",
  IFCSTAIR: "Stairs",
  IFCSTAIRFLIGHT: "Stairs",
  IFCRAMP: "Ramps",
  IFCRAILING: "Railings",
  IFCCOVERING: "Ceilings",
  "IFCCOVERING.INSULATION": "Insulation",
  IFCFURNITURE: "Furniture",
  IFCSYSTEMFURNITUREELEMENT: "Furniture Systems",
  IFCFLOWTERMINAL: "Plumbing Fixtures",
  IFCSANITARYTERMINAL: "Plumbing Fixtures",
  IFCWASTETERMINAL: "Plumbing Fixtures",
  IFCLIGHTFIXTURE: "Lighting Fixtures",
  IFCELECTRICAPPLIANCE: "Electrical Equipment",
  IFCAIRTERMINAL: "Air Terminals",
  IFCDUCTSEGMENT: "Ducts",
  IFCDUCTFITTING: "Duct Fittings",
  IFCPIPESEGMENT: "Pipes",
  IFCPIPEFITTING: "Pipe Fittings",
  IFCFIRESUPPRESSIONTERMINAL: "Sprinklers",
  IFCALARM: "Fire Alarm Devices",
  IFCTRANSPORTELEMENT: "Elevators",
  IFCSHADINGDEVICE: "Shading Devices",
  IFCREINFORCINGBAR: "Structural Rebar",
  IFCELEMENTASSEMBLY: "Assemblies",
  "IFCELEMENTASSEMBLY.BEAM_GRID": "Structural Beam Systems",
  "IFCELEMENTASSEMBLY.TRUSS": "Structural Trusses",
  "IFCCABLECARRIERSEGMENT.CONDUITSEGMENT": "Conduits",
  "IFCCABLECARRIERSEGMENT.CABLETRAYSEGMENT": "Cable Trays",
  IFCGEOGRAPHICELEMENT: "Site",
  IFCSPACE: "Rooms",
  "IFCSPACE.NOTDEFINED": "Spaces",
  IFCBUILDINGELEMENTPROXY: "Generic Models",
};

/** A category by its IFC key, own keys only (so "constructor" is no category). */
const ownCategory = (key: string): string | undefined => (Object.hasOwn(CATEGORIES, key) ? CATEGORIES[key] : undefined);

/** Whether a property name is one of the reading notes (Source, Resolved, Stream...) the parts list. */
export function readingNote(name: string): boolean {
  return READING_NOTE.test(name);
}

/** rvt-rs's own notes on how it read an element, which aren't the element's parameters. */
const READING_NOTE = /(Source|Resolved|Stream)$|^Join|ElementId$|^BoundingBox|^RevitClass$/;

/**
 * The grids of a file as the drawing shows them (rvtRecordGrids.ts): a "Grids" class with one line per
 * grid along its plan line and its name as text just past its end, on the lowest level (storey 0). Drawn
 * only when the read gave every grid the file holds (`complete`), so a half set never shows; a file
 * with some grids read and not all says so in the notes and draws none.
 */
export function gridDrawing(grids: GridFile, categories: Category[]): { drawing: BuildingModel["drawing"]; notes: string[] } {
  if (!grids.ids.length) return { drawing: [], notes: [] };
  if (!grids.complete) {
    return { drawing: [], notes: [`${grids.lines.length} of the file's ${grids.ids.length} grids read, so none are drawn: a set with some missing would mislead`] };
  }
  const category = categories.length;
  categories.push({ name: "Grids" });
  const drawing: BuildingModel["drawing"] = [];
  for (const g of grids.lines) {
    const a: Pt = { x: g.start[0] * FT, y: g.start[1] * FT };
    const b: Pt = { x: g.end[0] * FT, y: g.end[1] * FT };
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    drawing.push({ storey: 0, category, shape: { kind: "line", a, b } });
    drawing.push({ storey: 0, category, shape: { kind: "text", at: { x: b.x + dir.x * GRID_TAG_GAP, y: b.y + dir.y * GRID_TAG_GAP }, text: g.name, height: GRID_TAG_HEIGHT } });
  }
  return { drawing, notes: [] };
}

/** Where a grid's name sits past its end, mm, and how tall it is, mm. */
const GRID_TAG_GAP = 400;
const GRID_TAG_HEIGHT = 400;

/**
 * The storeys of a model: rvt-rs's building storeys when it gives any (2014 and 2015, and two 2022 projects);
 * otherwise the levels read from the records (their datum frames, else rvtRecordLevels.ts's layouts), lowest first, with a "Level 1" at zero
 * added when the read has no level at zero; otherwise one "Level 1" at zero, as before the records were read.
 * A read with two levels at one elevation is not trusted (layout A gives both 2022 projects' Level 2 at zero, where
 * rvt-rs has it at 4000 mm), so it gives the one "Level 1" too.
 */
export function storeysOf(model: RvtRead["model"], levels: LevelFile | undefined): { name: string; elevation_feet: number }[] {
  if (model.building_storeys.length) return model.building_storeys;
  const read = levels?.levels ?? [];
  if (!read.length || levelsClash(read)) return [{ name: "Level 1", elevation_feet: 0 }];
  const out = read.map((l) => ({ name: l.name, elevation_feet: l.elevation_feet }));
  if (!out.some((l) => Math.abs(l.elevation_feet) < 1e-6)) out.push({ name: "Level 1", elevation_feet: 0 });
  return out.sort((a, b) => a.elevation_feet - b.elevation_feet);
}

/** Whether two of the levels read sit at one elevation (within 1e-6 ft), which a project's levels never do. */
export function levelsClash(levels: readonly { elevation_feet: number }[]): boolean {
  const e = levels.map((l) => l.elevation_feet).sort((a, b) => a - b);
  return e.some((x, i) => i > 0 && Math.abs(x - e[i - 1]) < 1e-6);
}

/**
 * The building model of a Revit read, with the walls rvt-rs gives as bodies read back as plain walls where they are (rvtWalls.ts)
 * and a half-read set of grids filled from the model's own (rvtModelGrids.ts): both TypeScript only, before the module's step. `ifc` gives the IFC STEP text of the model (rvt-rs's modelToIfcStep),
 * read only when a wall drawn as a body needs an opening's outline to cut its hole; without it such a hole
 * is cut to the door's or window's own box. rvt.wasm's op 70 (revitBuildingWasm) gives the same model to the bit: it is routed
 * here (the module first, revitBuildingTs where no module is in use or the module hands the call over).
 * Chromium, production build, 3 fresh pages a side, the whole drop-to-opened import and the building step (medians, ms; routed / TypeScript):
 * 2022 ModelCreation 753 / 1,058 and 15 / 15; 2014 rst basic 738 / 1,158 and 38 / 45; 2024 magnetar 8,029 / 12,321 and 108 / 142;
 * 2025 dosymep 14,451 / 15,921 and 1,783 / 2,013; omar-studio-34 7,563 / 9,836 and 194 / 187 (the TypeScript's rounds spread 175 to
 * 341 ms, so the 4% is noise). See RUST-COVERAGE.md, the revitBuilding rows.
 */
export function revitBuilding(read: RvtRead, fileName: string, grids?: GridFile, levels?: LevelFile, ifc?: () => string): BuildingModel {
  const drawn = withPlainWalls(read);
  const all = fullerGrids(read.model, grids);
  const built = revitBuildingWasm(drawn, fileName, all, levels, ifc);
  return built === NO_WASM ? revitBuildingTs(drawn, fileName, all, levels, ifc) : built;
}

/**
 * revitBuilding in rvt.wasm (op 70), the same model to the bit as revitBuildingTs. Where the IFC text is first wanted the module
 * answers needIfc and keeps the run, and op 65 finishes that same run with the text (one read of the input, one pass over the
 * elements). NO_WASM where no module is in use or it hands the call over; revitBuilding then runs revitBuildingTs.
 * Its input is revitBuildingInput(read), not the read.
 */
export function revitBuildingWasm(read: RvtRead, fileName: string, grids?: GridFile, levels?: LevelFile, ifc?: () => string): BuildingModel | typeof NO_WASM {
  const first = wasm.call(70, revitBuildingArgs(read, fileName, grids, levels, ifc));
  if (first === NO_WASM || !(first as { needIfc?: boolean }).needIfc) return first as BuildingModel | typeof NO_WASM;
  return ifc ? (wasm.call(65, [ifc()]) as BuildingModel | typeof NO_WASM) : NO_WASM;
}

/** The input of op 70 (what revitBuildingWasm sends, and warm.ts's warm-up call): the cut read, the file's name, the records, and the IFC flag. */
export function revitBuildingArgs(read: RvtRead, fileName: string, grids?: GridFile, levels?: LevelFile, ifc?: () => string): unknown[] {
  return [revitBuildingInput(read), fileName, grids ?? null, levels ?? null, ifc ? null : "", csgLimit()];
}

/**
 * The read as op 70 is given it: the same read with only what the module reads. A solid_shape (rvt-rs's brep of an element,
 * most of the file's numbers) is read as a truth test only, so it goes as `true`; the diagnostics go as their warnings,
 * the only part read. Everything else is passed whole, so the module's answer is the TypeScript's (the check holds it to that).
 */
export function revitBuildingInput(read: RvtRead): RvtRead {
  const entities = read.model.entities.map((e) => (e.solid_shape ? { ...e, solid_shape: true } : e));
  return { ...read, model: { ...read.model, entities }, diagnostics: { warnings: read.diagnostics?.warnings } as RvtRead["diagnostics"] };
}

/** revitBuilding in TypeScript (what the module's op 70 is checked against). */
export function revitBuildingTs(read: RvtRead, fileName: string, grids?: GridFile, levels?: LevelFile, ifc?: () => string): BuildingModel {
  return revitBuildingVoidsTs(read, fileName, grids, levels, ifc).model;
}

/** revitBuildingVoids, and with it what became of each VoidOpening (cutVoids). rvt.wasm's op 71 is probe-only. */
export function revitBuildingVoids(read: RvtRead, fileName: string, grids?: GridFile, levels?: LevelFile, ifc?: () => string): { model: BuildingModel; voids: VoidRecord[] } {
  return revitBuildingVoidsTs(withPlainWalls(read), fileName, fullerGrids(read.model, grids), levels, ifc);
}

/** revitBuildingVoids in TypeScript (what the module's op 71 is checked against). */
export function revitBuildingVoidsTs(read: RvtRead, fileName: string, grids?: GridFile, levels?: LevelFile, ifc?: () => string): { model: BuildingModel; voids: VoidRecord[] } {
  const { model } = read;
  const ents = model.entities;
  const notes: string[] = [];
  const skipped: Record<string, number> = {};
  const skip = (kind: string): void => {
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  };

  const storeys = storeysOf(model, levels).map((s, i) => ({ name: s.name || `Level ${i + 1}`, elevation: s.elevation_feet * FT, from: i }));
  if (!model.building_storeys.length && levels) {
    // the storeys read from the records: say how many of the file's levels were read, as the grids' note does
    const read = levels?.levels.length ?? 0;
    const records = levels?.records ?? 0;
    if (read && levelsClash(levels.levels)) notes.push(`${read} levels read from the records, two of them at one elevation, so they are not used: one Level 1 at zero`);
    else if (read) notes.push(`${read} ${read === 1 ? "level" : "levels"} read from the records (${levels!.levels.map((l) => `${l.name} at ${(l.elevation_feet * 304.8 / 1000).toFixed(3)} m`).join(", ")}) of the file's ${records} Level records; the rest are not read`);
    else notes.push(`no level read from the records (${records} ${records === 1 ? "Level record" : "Level records"} in the file): one Level 1 at zero`);
  }
  storeys.sort((a, b) => a.elevation - b.elevation);
  const storeyOf = new Map(storeys.map((s, i) => [s.from, i]));
  /** an element's storey: its own, else the highest at or below its foot */
  const storey = (e: RvtEntity, z: number): number => {
    const own = e.storey_index != null ? storeyOf.get(e.storey_index) : undefined;
    if (own !== undefined) return own;
    let best = 0;
    storeys.forEach((s, i) => {
      if (s.elevation <= z + 1) best = i;
    });
    return best;
  };

  const materials: Material[] = model.materials.map((m) => ({
    name: m.name,
    ...(m.color_packed != null ? { color: packed(m.color_packed) } : {}),
    ...(m.transparency ? { transparency: Math.min(1, Math.max(0, m.transparency)) } : {}),
  }));

  const categories: Category[] = [];
  const categoryIndex = new Map<string, number>();
  const category = (e: RvtEntity): number => {
    const ifc = e.ifc_type ?? "";
    const name = ownCategory(`${ifc}.${e.predefined_type ?? ""}`) ?? ownCategory(ifc) ?? (ifc ? title(ifc.replace(/^IFC/, "")) : "Other");
    let i = categoryIndex.get(name);
    if (i === undefined) {
      i = categories.length;
      categories.push({ name });
      categoryIndex.set(name, i);
    }
    return i;
  };

  // the element's parameters, and the IFC property sets rvt-rs files for it
  const extraSets = new Map<number, RvtPropertySet[]>();
  for (const e of ents) if (e.kind === "ElementPropertySet" && e.element !== undefined && e.set) (extraSets.get(e.element) ?? extraSets.set(e.element, []).get(e.element)!).push(e.set);
  const propertiesOf = (e: RvtEntity, i: number): PropertySets => {
    const sets: PropertySets = {};
    const [family, type] = splitName(e.name ?? "");
    const revit: Property[] = [];
    if (family) revit.push({ name: "Family", kind: "text", value: family });
    if (type) revit.push({ name: "Type", kind: "text", value: type });
    const id = elementId(e);
    if (id) revit.push({ name: "Element ID", kind: "integer", value: Number(id) });
    for (const p of e.property_set?.properties ?? []) {
      if (READING_NOTE.test(p.name) || p.name === "FamilyName" || p.name === "TypeName") continue;
      const v = property(p.name, p.value);
      if (v) revit.push(v);
    }
    if (revit.length) sets.Revit = revit;
    // IFC's own sets keep their names; Revit's parameter groups ("Constraints", "Phasing") say they are Revit's
    for (const s of extraSets.get(i) ?? []) {
      const props = s.properties.map((p) => property(p.name, p.value)).filter((p) => p !== null);
      const name = /^(Pset|Qto)_/.test(s.name) ? s.name : `Revit ${s.name}`;
      if (props.length) sets[name] = [...(sets[name] ?? []), ...props];
    }
    return sets;
  };

  // each element's body as rvt-rs draws it: glTF metres, y up, into mm, z up
  const bodies = new Map<number, Body[]>();
  for (const part of parseGltf(read.glb, undefined, true).parts) {
    const index = (part.extras as { entityIndex?: number } | undefined)?.entityIndex;
    if (index === undefined || !faceCount(part)) continue;
    // the part's faces are held flat (xyz, starts): its corners made as rvt-rs draws them (glTF y up in metres into mm, z up)
    const { xyz, starts } = part;
    const flat = new Float64Array(xyz.length);
    for (let k = 0; k < xyz.length; k += 3) {
      flat[k] = xyz[k] * 1000;
      flat[k + 1] = -xyz[k + 2] * 1000;
      flat[k + 2] = xyz[k + 1] * 1000;
    }
    (bodies.get(index) ?? bodies.set(index, []).get(index)!).push({
      xyz: flat,
      starts,
      ...(part.color ? { color: part.color } : {}),
      // glass and the like: how see-through the file's material is (Body's opacity is out of 100)
      ...(part.opacity !== undefined ? { opacity: Math.round(100 * part.opacity) } : {}),
    });
  }

  const walls: Wall[] = [];
  const wallOf = new Map<number, number>();
  const slabs: Slab[] = [];
  /** the slab each floor entity became, by entity index (a VoidOpening's host may be one) */
  const slabOf = new Map<number, number>();
  const openings: Opening[] = [];
  /** each opening's host as rvt-rs gives it, an entity index */
  const hostOf: (number | undefined)[] = [];
  const objects: BuildingObject[] = [];
  /** the object each entity became, by entity index (a VoidOpening's host may be one drawn as a body) */
  const objectOf = new Map<number, number>();
  const rooms: Room[] = [];
  let boxes = 0;
  const standIns = { tree: 0, person: 0, vehicle: 0, panel: 0 };
  const flights = ents.some((e) => e.ifc_type === "IFCSTAIRFLIGHT");
  // a sloped glazing's panels, a beam system's beams: the elements that are drawn by their parts
  const wholes = new Set<number>();
  for (const e of ents) if (e.kind === "Aggregate" && e.whole !== undefined && e.parts?.some((p) => bodies.has(p))) wholes.add(e.whole);

  // the doors and windows hosted by a wall (rvt-rs's host), and the holes they make in a wall drawn as a
  // body (not a Rodeo wall): the wall's body is cut by each where it has no hole already (rvtOpenings.ts)
  const hostedBy = new Map<number, number[]>();
  ents.forEach((e, i) => {
    if (e.kind !== "BuildingElement" || (e.ifc_type !== "IFCDOOR" && e.ifc_type !== "IFCWINDOW") || e.host_element_index == null) return;
    if (ents[e.host_element_index]?.ifc_type !== "IFCWALL") return;
    (hostedBy.get(e.host_element_index) ?? hostedBy.set(e.host_element_index, []).get(e.host_element_index)!).push(i);
  });
  const holes = { holed: 0, cut: 0, fromIfc: 0, failed: 0, partly: 0, noBody: 0 };
  let outlines: Map<string, IfcOpening> | undefined;
  /** the IFC opening of a door or window, by its Element ID; the IFC text is read the first time one is wanted */
  const outlineOf = (id: string): IfcOpening | undefined => {
    if (!outlines) {
      // an IFC text that can't be made or read leaves each hole to the door's or window's own box
      try {
        outlines = ifc ? new Map(ifcOpenings(ifc()).openings.map((o) => [o.element, o])) : new Map();
      } catch {
        outlines = new Map();
      }
    }
    return outlines.get(id);
  };
  /** a wall drawn as a body, with each door or window in it cut as a hole where its body has none */
  const holesIn = (wall: number, e: RvtEntity, drawn: Body[], boxed: boolean): Body[] => {
    const doors = hostedBy.get(wall);
    if (!doors) return drawn;
    const frame = boxed ? null : wallFrameOf(e);
    // no frame, or no body drawn for the wall: nothing to cut its doors and windows from
    if (!frame || !drawn.length) {
      holes.noBody += doors.length;
      return drawn;
    }
    const openings: OpeningInWall[] = [];
    const wallTris = drawn.flatMap((b) => triangulateBody(b));
    for (const d of doors) {
      // a door or window with no body of its own has no box to cut
      const box = openingBoxIn(frame, (bodies.get(d) ?? []).flatMap((b) => facesOf(b)));
      if (!box) {
        holes.noBody++;
        continue;
      }
      // the IFC text is read only for an opening the wall's body stops (cutBodyWall would leave the others alone)
      const stopped = holeRays(wallTris, frame, box).every((r) => r !== 0);
      const outline = stopped ? outlineOf(splitName(ents[d].name ?? "")[2]) : undefined;
      openings.push(outline ? { box, cutter: outlineIn(frame, outline), fromIfc: true } : { box, cutter: box, fromIfc: false });
    }
    const r = cutBodyWall(drawn, frame, openings);
    holes.holed += r.holed;
    holes.cut += r.cut;
    holes.fromIfc += r.fromIfc;
    holes.failed += r.failed;
    holes.partly += r.partly;
    return r.bodies;
  };

  ents.forEach((e, i) => {
    if (e.kind !== "BuildingElement") return;
    const props = e.property_set?.properties ?? [];
    const source = props.find((p) => p.name === "BodySource")?.value.value;
    // a floor or ceiling drawn from its sketch profile keeps the record box's BodySource
    const profiled = props.some((p) => p.name === "ProfileResolved" && p.value.value === true);
    const loc = e.location_feet;
    const z = (loc?.[2] ?? 0) * FT;
    const base = {
      storey: storey(e, z),
      category: category(e),
      name: "",
      type: splitName(e.name ?? "")[1],
      properties: propertiesOf(e, i),
      ...(e.material_index != null && materials[e.material_index] ? { material: e.material_index } : {}),
    };
    // a room is drawn as its outline and name, never as its box
    const boxed = typeof source === "string" && /bbox|box/.test(source) && !profiled && e.ifc_type !== "IFCSPACE";
    if (boxed) boxes++;
    const ex = e.extrusion;
    const turn = e.rotation_radians ?? 0;
    const placed = (x: number, y: number): Pt => ({
      x: ((loc?.[0] ?? 0) + x * Math.cos(turn) - y * Math.sin(turn)) * FT,
      y: ((loc?.[1] ?? 0) + x * Math.sin(turn) + y * Math.cos(turn)) * FT,
    });

    const straight = e.solid_shape ? null : wallBox(e);
    if (straight) {
      const { alongX, length, thickness, height } = straight;
      const half = length / 2;
      wallOf.set(i, walls.length);
      walls.push({
        ...base,
        start: alongX ? placed(-half, 0) : placed(0, -half),
        end: alongX ? placed(half, 0) : placed(0, half),
        thickness: thickness * FT,
        bottom: z,
        height: height * FT,
        ...componentsOf(e, model.material_layer_sets, thickness),
      });
      return;
    }

    // a pile cap known only by its box is no slab: it is drawn as that box
    if (e.ifc_type === "IFCSLAB" && ex && loc && !e.solid_shape && e.predefined_type !== "ROOF" && !(boxed && e.predefined_type === "BASESLAB")) {
      const outline = profileOutline(ex.profile_override, ex.width_feet, ex.depth_feet);
      if (outline) {
        slabOf.set(i, slabs.length);
        slabs.push({ ...base, outline: outline.map(([x, y]) => placed(x, y)), bottom: z, thickness: ex.height_feet * FT, ...componentsOf(e, model.material_layer_sets, ex.height_feet) });
        return;
      }
    }

    if (e.ifc_type === "IFCSPACE") {
      // a room: its outline in plan (its profile, else the box round its body) and its name, not a body filling it
      const profile = ex && loc ? profileOutline(ex.profile_override, ex.width_feet, ex.depth_feet) : null;
      const b = bodies.get(i);
      const box = b ? planBox(b) : null;
      const outline = profile
        ? profile.map(([x, y]) => placed(x, y))
        : box && [
            { x: box.x0, y: box.y0 },
            { x: box.x1, y: box.y0 },
            { x: box.x1, y: box.y1 },
            { x: box.x0, y: box.y1 },
          ];
      if (outline) {
        const { number, name } = roomNames(e, extraSets.get(i));
        rooms.push({ storey: base.storey, category: base.category, outline, name, number, height: ex && ex.height_feet > 0 ? ex.height_feet * FT : 0, properties: base.properties });
      } else skip("rooms without an outline");
      return;
    }

    // an opening is the hole in its host, not a body of its own
    if (e.ifc_type === "IFCOPENINGELEMENT") return;
    const kind = boxed ? entourage(e.name ?? "", ex) : null;
    const stood =
      kind === "tree"
        ? standInTree(bodies.get(i) ?? [])
        : kind && ex && loc
          ? (kind === "person" ? standInPerson : standInCar)(ex.width_feet * FT, ex.depth_feet * FT, ex.height_feet * FT).map((b) => ({
              ...b,
              ...flatFaces(facesOf(b).map((f) => {
                const out: number[] = [];
                for (let k = 0; k < f.length; k += 3) {
                  const at = placed(f[k] / FT, f[k + 1] / FT);
                  out.push(at.x, at.y, z + f[k + 2]);
                }
                return out;
              })),
            }))
          : null;
    if (stood && kind) {
      boxes--;
      standIns[kind]++;
    }
    const own = stood ?? (boxed ? bodies.get(i)?.map((b) => ({ ...b, box: true })) : bodies.get(i));
    if (!own?.length) {
      // nothing is drawn for it, so no box either
      if (boxed) boxes--;
      // curtain walls are drawn by their panels and mullions, a stair by its flights and landings, and any other whole by its parts
      if (e.ifc_type !== "IFCCURTAINWALL" && !(e.ifc_type === "IFCSTAIR" && flights) && !wholes.has(i)) skip(`${categories[base.category].name.toLowerCase()} without a body`);
      return;
    }

    // its family and type, and where its own frame lies, so those alike can be one symbol
    const [family, type] = splitName(e.name ?? "");
    const typeKey = [family, type].filter(Boolean).join(": ");
    const typed = typeKey && loc && !boxed ? { typeKey, placement: { at: { x: loc[0] * FT, y: loc[1] * FT, z }, turn } } : {};
    if ((e.ifc_type === "IFCDOOR" || e.ifc_type === "IFCWINDOW") && ex && loc) {
      hostOf.push(e.host_element_index ?? undefined);
      openings.push({ ...base, ...typed, kind: e.ifc_type === "IFCDOOR" ? "door" : "window", at: placed(0, 0), width: ex.width_feet * FT, height: ex.height_feet * FT, sill: z, bodies: own });
      return;
    }
    objectOf.set(i, objects.length);
    objects.push({ ...base, ...typed, bodies: e.ifc_type === "IFCWALL" ? holesIn(i, e, own, boxed) : own });
  });

  // a door or window in a wall: the opening it cuts, which is what of its body lies within the
  // wall's thickness (its frame; not the trim on the wall's faces, nor a sill jutting out below)
  // doors and windows whose host wall is drawn as a body (a solid shape, an arc or a taper) and not as a
  // wall take their holes from that body (holesIn, above), so they are left out here
  openings.forEach((o, k) => {
    const host = hostOf[k];
    const w = host !== undefined ? wallOf.get(host) : undefined;
    if (w === undefined) return;
    const wall = walls[w];
    const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    const u = { x: (wall.end.x - wall.start.x) / len, y: (wall.end.y - wall.start.y) / len };
    // the corners within the wall's thickness; a box thicker than its wall has none, and its whole extent counts
    const corners: { along: number; z: number; inWall: boolean }[] = [];
    for (const b of o.bodies)
      for (const f of facesOf(b))
        for (let i = 0; i < f.length; i += 3) {
          const dx = f[i] - wall.start.x;
          const dy = f[i + 1] - wall.start.y;
          corners.push({ along: dx * u.x + dy * u.y, z: f[i + 2], inWall: Math.abs(dy * u.x - dx * u.y) <= wall.thickness / 2 + 1 });
        }
    const within = corners.some((c) => c.inWall) ? corners.filter((c) => c.inWall) : corners;
    let a0 = Infinity;
    let a1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const c of within) {
      a0 = Math.min(a0, c.along);
      a1 = Math.max(a1, c.along);
      z0 = Math.min(z0, c.z);
      z1 = Math.max(z1, c.z);
    }
    // else as rvt-rs sizes it, about its middle
    if (!(a1 > a0 && z1 > z0)) {
      const along = (o.at.x - wall.start.x) * u.x + (o.at.y - wall.start.y) * u.y;
      [a0, a1, z0, z1] = [along - o.width / 2, along + o.width / 2, o.sill, o.sill + o.height];
    }
    o.wall = w;
    o.at = { x: wall.start.x + u.x * ((a0 + a1) / 2), y: wall.start.y + u.y * ((a0 + a1) / 2) };
    o.width = a1 - a0;
    o.sill = z0;
    o.height = z1 - z0;
  });
  // a door or window drawn as its box is drawn as a plain panel in its wall instead, so the box never
  // sticks out of the wall (a box is often deeper than its wall, as a door's frame or its plan box is)
  openings.forEach((o) => {
    if (o.wall === undefined || !o.bodies.some((b) => b.box) || !(o.height > 0)) return;
    o.bodies = panelIn(o, walls[o.wall]);
    standIns.panel++;
    boxes--;
  });

  // a wall's edited elevation profile (WallProfileOpening), and each opening Revit cuts in a wall
  // (WallCutOpening, which names its host wall): the holes they cut, outlines in the wall's plane
  // along its axis from where the wall is placed (its middle) and up from its foot. A cut whose
  // plane lies off the wall (its depth across the wall, centred on the plane's offset from the
  // wall's middle, doesn't reach into it), or whose axis doesn't run along its wall, or whose wall
  // isn't drawn as a Rodeo wall, is not cut and is counted in the notes.
  let cutsLeft = 0;
  for (const e of ents) {
    if (e.kind !== "WallProfileOpening" && e.kind !== "WallCutOpening") continue;
    if (!e.outline_feet || e.outline_feet.length < 3) continue;
    const w = e.host !== undefined ? wallOf.get(e.host) : undefined;
    const host = e.host !== undefined ? ents[e.host] : undefined;
    if (w === undefined || !host?.location_feet) {
      cutsLeft++;
      continue;
    }
    const wall = walls[w];
    const placed = host.location_feet;
    const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    const u = { x: (wall.end.x - wall.start.x) / len, y: (wall.end.y - wall.start.y) / len };
    const turn = (host.rotation_radians ?? 0) + (e.axis_turn_radians ?? 0);
    // its axis along the wall's line, either way; across it the outline isn't the wall's
    const way = Math.cos(turn) * u.x + Math.sin(turn) * u.y;
    // the wall's half thickness and the cut's, in ft: the cut's plane may sit off the wall's middle by up to both
    const half = wall.thickness / FT / 2;
    const off = Math.abs(e.plane_offset_feet ?? 0);
    if (Math.abs(Math.abs(way) - 1) > 1e-3 || off > half + (e.thickness_feet ?? 0) / 2 + 1e-3) {
      cutsLeft++;
      continue;
    }
    const from = (placed[0] * FT - wall.start.x) * u.x + (placed[1] * FT - wall.start.y) * u.y;
    (wall.cutOuts ??= []).push(e.outline_feet.map(([a, z]) => ({ x: from + Math.sign(way) * a * FT, y: z * FT })));
  }
  // the doors and windows in walls drawn as bodies: a hole already in the body, a hole cut in it, or none (and why)
  const n = (k: number, one: string, many: string): string => `${k.toLocaleString("en")} ${k === 1 ? one : many}`;
  if (holes.holed) notes.push(`${n(holes.holed, "door or window stands", "doors and windows stand")} in a wall drawn as a body whose body already has ${holes.holed === 1 ? "its hole" : "their holes"}`);
  if (holes.cut) notes.push(`${n(holes.cut, "hole", "holes")} cut in walls drawn as bodies, ${holes.fromIfc.toLocaleString("en")} from the opening's outline in IFC and ${(holes.cut - holes.fromIfc).toLocaleString("en")} from the door's or window's own box`);
  const unholed = holes.failed + holes.partly + holes.noBody;
  if (unholed) notes.push(`${n(unholed, "door or window", "doors and windows")} in walls drawn as bodies ${unholed === 1 ? "has" : "have"} no hole cut: ${[holes.noBody && `${holes.noBody.toLocaleString("en")} with no body drawn for it or its wall`, holes.partly && `${holes.partly.toLocaleString("en")} where the wall's body is part open`, holes.failed && `${holes.failed.toLocaleString("en")} where the cut failed, so the wall is drawn as it was`].filter(Boolean).join("; ")}`);
  if (cutsLeft) notes.push(`${cutsLeft} wall ${cutsLeft === 1 ? "opening is" : "openings are"} not cut: ${cutsLeft === 1 ? "it lies" : "they lie"} across the wall, or in a wall not drawn as a Rodeo wall`);
  // each VoidOpening (a stair well, a shaft, a roof opening) is a hole through the floor, roof or other object it is
  // hosted by, outlined in the host's own plan (cutVoids). A host drawn as a Rodeo slab takes it as a hole. A host
  // drawn as a body is cut only where its body is solid under the outline: a body already open there (Revit's saved
  // mesh has the hole) is left as it is, and so is one open in part.
  const voids = cutVoids(ents, slabs, objects, slabOf, objectOf, wallOf);
  const count = (outcome: VoidOutcome): number => voids.filter((r) => r.outcome === outcome).length;
  const slabN = count("slab");
  const bodyN = count("body");
  const cut = slabN + bodyN;
  if (cut) {
    notes.push(`${cut.toLocaleString("en")} ${cut === 1 ? "opening" : "openings"} in floors, roofs or other objects ${cut === 1 ? "is" : "are"} cut out of ${cut === 1 ? "its host" : "their hosts"}: ${slabN.toLocaleString("en")} in slabs and ${bodyN.toLocaleString("en")} through bodies`);
  }
  // a void Revit's own body already has open needs no word: it is drawn as Revit drew it
  const left = voids.length - cut - count("already open");
  if (left) {
    const why = [
      count("part open") && `${count("part open").toLocaleString("en")} where the body is open in part, so left whole`,
      count("outside") && `${count("outside").toLocaleString("en")} lie partly outside their host or outside its body`,
      count("box") && `${count("box").toLocaleString("en")} ${count("box") === 1 ? "is" : "are"} in a host drawn as a box`,
      count("failed") && `${count("failed").toLocaleString("en")} where the cut failed, so the host is drawn as it was`,
      count("wall") && `${count("wall").toLocaleString("en")} ${count("wall") === 1 ? "is" : "are"} in a wall, which takes only its wall openings`,
      count("no host") && `${count("no host").toLocaleString("en")} with no host drawn`,
    ].filter(Boolean);
    notes.push(`${left.toLocaleString("en")} ${left === 1 ? "opening" : "openings"} in floors, roofs or other objects ${left === 1 ? "is" : "are"} not cut: ${why.join("; ")}`);
  }

  if (boxes) {
    const why = read.plain
      ? `the model is too big to draw ${boxes === 1 ? "it" : "them"} from the meshes Revit saved in the 4 GB of memory the reader can use`
      : `Revit's geometry for ${boxes === 1 ? "it" : "them"} isn't decoded yet`;
    notes.push(`${boxes.toLocaleString("en")} element${boxes === 1 ? " is" : "s are"} drawn as ${boxes === 1 ? "its" : "their"} bounding box${boxes === 1 ? "" : "es"}, see-through: ${why}`);
  }
  const { tree: trees, person: people, vehicle: vehicles, panel: panels } = standIns;
  if (trees) notes.push(`${trees.toLocaleString("en")} RPC tree${trees === 1 ? " is" : "s are"} drawn as a plain trunk and crown, their size: Revit keeps no model of ${trees === 1 ? "it" : "them"}`);
  if (people) notes.push(`${people.toLocaleString("en")} RPC ${people === 1 ? "person is" : "people are"} drawn as a plain figure, ${people === 1 ? "its" : "their"} size: Revit keeps no model of ${people === 1 ? "it" : "them"}`);
  if (vehicles) notes.push(`${vehicles.toLocaleString("en")} RPC vehicle${vehicles === 1 ? " is" : "s are"} drawn as a plain car body, ${vehicles === 1 ? "its" : "their"} size: Revit keeps no model of ${vehicles === 1 ? "it" : "them"}`);
  if (panels) notes.push(`${panels.toLocaleString("en")} ${panels === 1 ? "door or window is" : "doors and windows are"} drawn as a plain panel in ${panels === 1 ? "its" : "their"} wall: Revit's geometry for ${panels === 1 ? "it" : "them"} isn't decoded yet`);
  for (const w of read.diagnostics.warnings ?? []) if (/not read whole|resource limit/i.test(w)) notes.push(w);
  // a project with several phases draws its last one, as rvt-rs's default does, and leaves out what
  // only the others hold (Revit's Existing elements, when the last is New Construction)
  const phases = (read.phases ?? []).map((p) => p.name || `phase ${p.id}`);
  if (phases.length > 1) notes.push(`the project has ${phases.length} phases (${phases.join(", ")}); the drawing shows the last, ${phases[phases.length - 1]}, and leaves out what exists only in the others`);

  const gridsShown = grids ? gridDrawing(grids, categories) : { drawing: [], notes: [] };
  notes.push(...gridsShown.notes);

  return {
    voids,
    model: {
      name: model.project_name?.trim() || fileName.replace(/\.[^.]+$/, ""),
      units: imperial(ents) ? "ftin" : "mm",
      storeys: storeys.map(({ name, elevation }) => ({ name, elevation })),
      categories,
      materials,
      walls,
      slabs,
      openings,
      objects,
      drawing: gridsShown.drawing,
      rooms,
      skipped,
      notes,
    },
  };
}

/** How thick a door's or window's panel is, mm: thin, and no thicker than its wall. */
const PANEL_THICKNESS = 10;
/** A door's or window's panel: a pale glass blue. */
const PANEL_COLOUR = { r: 0.62, g: 0.76, b: 0.86 };

/**
 * A plain panel in a door's or window's wall, for the box it fell back to: as wide and as tall as its
 * opening (its sill up to its head), centred across the wall's middle, so it stays inside the wall.
 * `o.at` lies on the wall's line, and `o.width` and `o.sill` / `o.height` are set by the wall pass.
 */
export function panelIn(o: Opening, wall: Wall): Body[] {
  const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  const u = { x: (wall.end.x - wall.start.x) / len, y: (wall.end.y - wall.start.y) / len };
  const n = { x: -u.y, y: u.x };
  const half = o.width / 2;
  const across = Math.min(PANEL_THICKNESS, wall.thickness) / 2;
  // the corners run along the wall and then across it, so the ring is anticlockwise as prism() takes it
  const at = (a: number, b: number): [number, number] => [o.at.x + u.x * a + n.x * b, o.at.y + u.y * a + n.y * b];
  const ring = [at(-half, -across), at(half, -across), at(half, across), at(-half, across)];
  return [{ ...flatFaces(prism(ring, o.sill, o.sill + o.height)), color: PANEL_COLOUR }];
}

/** A Revit element's name, "Family:Type:id", in its parts ("" where it has none). */
export function splitName(name: string): [string, string, string] {
  const parts = name.split(":");
  const id = parts.length >= 2 && /^\d+$/.test(parts[parts.length - 1]) ? parts.pop()! : "";
  if (parts.length >= 2) return [parts[0], parts.slice(1).join(":"), id];
  return ["", parts[0] ?? "", id];
}

/**
 * An element's Element ID: the ElementId rvt-rs reads from its record (type_guid, which is the id in
 * decimal; it matches the number at the end of the name on every element of the 2014 to 2027
 * samples), else the number at the end of its name, "" when neither is a number.
 */
export function elementId(e: RvtEntity): string {
  if (e.type_guid && /^\d+$/.test(String(e.type_guid))) return String(e.type_guid);
  return splitName(e.name ?? "")[2];
}

/** True when the project's types are sized in feet and inches ("36\" x 84\"", "13 5/8\" Rainscreen") rather than millimetres: rvt-rs doesn't say which units the project shows. */
export function imperial(ents: readonly RvtEntity[]): boolean {
  let inches = 0;
  let mm = 0;
  for (const e of ents) {
    if (e.kind !== "BuildingElement") continue;
    const type = splitName(e.name ?? "")[1];
    if (/\d"|\d'|\d+\/\d+"/.test(type)) inches++;
    else if (/\d\s?mm\b/i.test(type)) mm++;
  }
  return inches > mm;
}

/** A Revit colour as rvt-rs packs it: red in the low byte. */
export function packed(c: number): Rgb {
  return { r: (c & 0xff) / 255, g: ((c >> 8) & 0xff) / 255, b: ((c >> 16) & 0xff) / 255 };
}

export function title(s: string): string {
  return s.charAt(0) + s.slice(1).toLowerCase();
}

/** A parameter as a property; lengths, areas and volumes from feet into mm. */
export function property(name: string, v: RvtValue): Property | null {
  const k = v.kind;
  const value = v.value;
  if (typeof value === "boolean") return { name, kind: "boolean", value };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (/Length/i.test(k)) return { name, kind: "length", value: value * FT };
    if (/Area/i.test(k)) return { name, kind: "area", value: value * FT * FT };
    if (/Volume/i.test(k)) return { name, kind: "volume", value: value * FT * FT * FT };
    if (/Angle/i.test(k)) return { name, kind: "angle", value: /Radian/i.test(k) ? (value * 180) / Math.PI : value };
    if (/Integer|Count/i.test(k)) return { name, kind: "integer", value: Math.round(value) };
    return { name, kind: "number", value };
  }
  if (typeof value === "string") return value.trim() ? { name, kind: "text", value } : null;
  return null;
}

/** A profile's outline, around its own origin, ft. */
export function profileOutline(p: unknown, width: number, depth: number): [number, number][] | null {
  const closed = (p as { ArbitraryClosed?: { points?: [number, number][] } } | null | undefined)?.ArbitraryClosed?.points;
  if (closed && closed.length >= 3) return closed;
  if (p && !(p as { Rectangle?: unknown }).Rectangle) return null;
  const w = (p as { Rectangle?: { width_feet: number; depth_feet: number } } | null)?.Rectangle?.width_feet ?? width;
  const d = (p as { Rectangle?: { width_feet: number; depth_feet: number } } | null)?.Rectangle?.depth_feet ?? depth;
  if (!(w > 0 && d > 0)) return null;
  return [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ];
}

/** A wall's or floor's layers when they add up to its thickness (ft), outside first. */
export function componentsOf(e: RvtEntity, sets: { layers: { material_index: number; thickness_feet: number }[] }[], thickness: number): { components?: Component[] } {
  const set = e.material_layer_set_index != null ? sets[e.material_layer_set_index] : undefined;
  if (!set?.layers.length) return {};
  const sum = set.layers.reduce((s, l) => s + l.thickness_feet, 0);
  if (Math.abs(sum - thickness) > 0.01) return {};
  return { components: set.layers.map((l) => ({ material: l.material_index, thickness: l.thickness_feet * FT })) };
}

/** The plan box round some bodies' faces. */
export function planBox(bodies: readonly Body[]): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of bodies)
    for (const f of facesOf(b))
      for (let k = 0; k < f.length; k += 3) {
        x0 = Math.min(x0, f[k]);
        x1 = Math.max(x1, f[k]);
        y0 = Math.min(y0, f[k + 1]);
        y1 = Math.max(y1, f[k + 1]);
      }
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/**
 * A room's number and name: Revit's RoomNumber and RoomName parameters, each on its own when both are
 * there; else the whole text Revit shows in a room tag (the IFC Reference "Master Bedroom 206", or the
 * element's name) as the name, with no number.
 */
export function roomNames(e: RvtEntity, sets: RvtPropertySet[] | undefined): { number: string; name: string } {
  const text = (p: { name: string; value: { value: unknown } }[] | undefined, field: string): string => {
    const v = p?.find((x) => x.name === field)?.value.value;
    return typeof v === "string" ? v.trim() : "";
  };
  const own = e.property_set?.properties;
  const number = text(own, "RoomNumber");
  const name = text(own, "RoomName");
  if (number && name) return { number, name };
  const reference = text(sets?.flatMap((s) => s.properties), "Reference");
  return { number: "", name: reference || name || number || splitName(e.name ?? "")[1] };
}

/** RPC entourage: Revit's photo trees, people and cars, which carry no geometry ("M_RPC" in metric
 * libraries; rvt-rs names one it has no type for "Entourage-<id>"). */
const RPC = /(^|[^a-z])RPC\b|^Entourage\b/i;
/** The trees of Revit's older library, drawn with model lines alone, which rvt-rs gives as a box. */
const LINE_TREE = /^(M_)?(Tree|Shrub)\b/i;
const RPC_TREE = /\b(tree|plant|shrub|bush|palm|conifer|deciduous|evergreen)/i;
const RPC_PERSON = /\b(male|female|man|woman|people|person|child|kid|boy|girl)\b/i;
const RPC_VEHICLE = /\b(beetle|car|truck|van|bus|suv|sedan|vehicle|jeep|taxi|lorry|pickup)\b/i;

/** What an RPC element stands for, from its name, else its box's shape (feet): a person stands
 * taller than wide, a vehicle is long and low. */
export function entourage(name: string, ex: { width_feet: number; depth_feet: number; height_feet: number } | null | undefined): "tree" | "person" | "vehicle" | null {
  if (LINE_TREE.test(name)) return "tree";
  if (!RPC.test(name)) return null;
  if (RPC_TREE.test(name)) return "tree";
  if (!ex) return null;
  if (RPC_PERSON.test(name)) return "person";
  if (RPC_VEHICLE.test(name)) return "vehicle";
  const [w, d, h] = [ex.width_feet, ex.depth_feet, ex.height_feet];
  if (h > 3.5 && h < 8 && Math.max(w, d) < h / 1.5) return "person";
  if (Math.max(w, d) > 8 && h < Math.max(w, d) / 2) return "vehicle";
  return null;
}

/** What became of one VoidOpening: a hole in its host, the host already open there, or a reason it is left whole. */
export type VoidOutcome = "slab" | "body" | "already open" | "part open" | "outside" | "failed" | "box" | "wall" | "no host";

/** One VoidOpening with an outline: its entity, its tag, what became of it, and for a body host its rays and its cut. */
export interface VoidRecord {
  /** the entity index */
  entity: number;
  tag: string;
  outcome: VoidOutcome;
  /** vertical rays cast through the outline (a body host only), and how many hit the host's body */
  rays: number;
  hits: number;
  /** a body host the outline lies in: the volume the prism takes out of the body, and the prism's, mm³ */
  removed?: number;
  prism?: number;
}

/** The share of a void's rays that must hit a body for the body to count as solid under it: all of them. */
const VOID_SOLID = 1;

/** The rays of a void lie in its outline shrunk to this share of its size about its middle, so none is on its edge. */
const VOID_INSET = 0.9;

/** Whether a point lies in the plan of a triangle soup (its nine-number triangles, any z). */
export function coveredInPlan(tris: readonly number[], p: Pt): boolean {
  for (let k = 0; k + 8 < tris.length; k += 9) {
    const [ax, ay, bx, by, cx, cy] = [tris[k], tris[k + 1], tris[k + 3], tris[k + 4], tris[k + 6], tris[k + 7]];
    const d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (d === 0) continue;
    const u = ((p.x - ax) * (cy - ay) - (cx - ax) * (p.y - ay)) / d;
    const v = ((bx - ax) * (p.y - ay) - (p.x - ax) * (by - ay)) / d;
    if (u >= 0 && v >= 0 && u + v <= 1) return true;
  }
  return false;
}

/**
 * Vertical rays through a grid inside a void's outline, inset from its edge (the grid lies in the outline shrunk
 * to 90 % about its middle), and how many of them hit the body: a ray hits where a triangle of the body covers its
 * point in plan. A body already open under the outline is hit by none of them; a solid one by all.
 */
export function voidRays(bodies: readonly Body[], ring: readonly Pt[], shrink = VOID_INSET): { rays: number; hits: number } {
  const c = { x: ring.reduce((s, p) => s + p.x, 0) / ring.length, y: ring.reduce((s, p) => s + p.y, 0) / ring.length };
  const inset = ring.map((p) => ({ x: c.x + (p.x - c.x) * shrink, y: c.y + (p.y - c.y) * shrink }));
  const [x0, x1] = [minOf(inset.map((p) => p.x)), maxOf(inset.map((p) => p.x))];
  const [y0, y1] = [minOf(inset.map((p) => p.y)), maxOf(inset.map((p) => p.y))];
  const N = 8;
  const pts: Pt[] = [];
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const p = { x: x0 + ((i + 0.5) / N) * (x1 - x0), y: y0 + ((j + 0.5) / N) * (y1 - y0) };
      if (inRing(p, inset)) pts.push(p);
    }
  if (!pts.length) pts.push(c);
  const tris = bodies.flatMap((b) => triangulateBody(b));
  return { rays: pts.length, hits: pts.filter((p) => coveredInPlan(tris, p)).length };
}

/**
 * Each VoidOpening with an outline, and what becomes of it (see VoidOutcome). A slab host takes the outline as a
 * hole in its slab (`holes`), when the outline lies in the slab and meets no other hole. A body host is cut through
 * its whole height only where its body is solid under the outline (VOID_SOLID of the rays hit); an open one is left
 * as it is, and so is one open in part. The cut is worked out for every body host the outline lies in, so its
 * volume is reported, and kept only where the body is solid. Bodies and slabs are changed in place.
 */
export function cutVoids(
  ents: readonly RvtEntity[],
  slabs: Slab[],
  objects: BuildingObject[],
  slabOf: ReadonlyMap<number, number>,
  objectOf: ReadonlyMap<number, number>,
  wallOf: ReadonlyMap<number, number>,
): VoidRecord[] {
  const out: VoidRecord[] = [];
  ents.forEach((e, entity) => {
    if (e.kind !== "VoidOpening" || !e.outline_feet || e.outline_feet.length < 3) return;
    const rec = (outcome: VoidOutcome, extra: Partial<VoidRecord> = {}): void => {
      out.push({ entity, tag: e.tag ?? "", outcome, rays: 0, hits: 0, ...extra });
    };
    const host = e.host !== undefined ? ents[e.host] : undefined;
    if (e.host !== undefined && wallOf.has(e.host)) return rec("wall");
    if (e.host === undefined || !host?.location_feet) return rec("no host");
    const ring = voidOutline(host, e.outline_feet);
    const s = slabOf.get(e.host);
    if (s !== undefined) {
      const slab = slabs[s];
      if (!ringInside(ring, slab.outline)) return rec("outside");
      // two holes in one slab that overlap are not a hole each
      if ((slab.holes ?? []).some((h) => ring.some((p) => inRing(p, h)) || h.some((p) => inRing(p, ring)))) return rec("failed");
      slab.holes = [...(slab.holes ?? []), ring];
      return rec("slab");
    }
    const o = objectOf.get(e.host);
    if (o === undefined) return rec("no host");
    const obj = objects[o];
    if (obj.bodies.some((b) => b.box)) return rec("box");
    const plan = planBox(obj.bodies);
    if (!plan) return rec("outside");
    const { rays, hits } = voidRays(obj.bodies, ring);
    // the reader cuts the openings out of the bodies it draws, one hanging off the body's edge too
    if (hits > 0 && !ring.every((p) => p.x >= plan.x0 - 1 && p.x <= plan.x1 + 1 && p.y >= plan.y0 - 1 && p.y <= plan.y1 + 1)) return rec("outside");
    // a body already open under the outline (Revit's saved mesh has the hole) or open in part is not cut at all
    if (hits === 0) return rec("already open", { rays, hits });
    if (hits < rays * VOID_SOLID) return rec("part open", { rays, hits });
    const zs = obj.bodies.flatMap((b) => facesOf(b).flatMap((f) => f.filter((_, k) => k % 3 === 2)));
    const cutter = prismTriangles(ring, minOf(zs) - VOID_MARGIN, maxOf(zs) + VOID_MARGIN);
    const next = subtractFrom(obj.bodies, cutter);
    const prism = Math.abs(signedVolume(cutter));
    if (!next) return rec("failed", { rays, hits, prism });
    // what the cut takes out must be a part of the prism, and more than nothing: a hole that met no body took none
    const removed = signedVolume(obj.bodies.flatMap((b) => triangulateBody(b))) - signedVolume(next.flatMap((b) => triangulateBody(b)));
    const extra = { rays, hits, removed, prism };
    if (!(removed > 0)) return rec("outside", extra);
    if (removed > prism * 1.001 + 1) return rec("failed", extra);
    obj.bodies = next;
    return rec("body", extra);
  });
  return out;
}

/** How far, mm, a void's cut runs above and below its host's body, so the cut's faces don't coincide with the body's. */
const VOID_MARGIN = 10;

/** Math.min and Math.max of a list, folded: a spread of a long list throws past the call-stack limit. */
const minOf = (xs: readonly number[]): number => xs.reduce((m, x) => Math.min(m, x), Infinity);
const maxOf = (xs: readonly number[]): number => xs.reduce((m, x) => Math.max(m, x), -Infinity);

/** A VoidOpening's outline in plan, mm: its host's own frame, from the host's location and turned by its rotation. */
export function voidOutline(host: RvtEntity, outline: readonly [number, number][]): Pt[] {
  const [lx, ly] = host.location_feet ?? [0, 0];
  const turn = host.rotation_radians ?? 0;
  return outline.map(([x, y]) => ({
    x: (lx + x * Math.cos(turn) - y * Math.sin(turn)) * FT,
    y: (ly + x * Math.sin(turn) + y * Math.cos(turn)) * FT,
  }));
}

/** Whether a point lies inside a plan ring (even-odd, so a ring with holes is not handled: callers give simple rings). */
export function inRing(p: Pt, ring: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Whether a closed plan ring lies inside an outer one: every corner inside, and no edge of the two crossing. */
export function ringInside(ring: readonly Pt[], outer: readonly Pt[]): boolean {
  if (!ring.every((p) => inRing(p, outer))) return false;
  const cross = (a: Pt, b: Pt, c: Pt, d: Pt): boolean => {
    const o = (p: Pt, q: Pt, r: Pt): number => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
  };
  for (let i = 0; i < ring.length; i++)
    for (let j = 0; j < outer.length; j++) if (cross(ring[i], ring[(i + 1) % ring.length], outer[j], outer[(j + 1) % outer.length])) return false;
  return true;
}

/**
 * A prism between two heights over a plan ring (mm, any simple polygon), as a closed triangle soup: its top and
 * bottom faces are earcut and face out, its sides are quads on the ring's edges.
 */
export function prismTriangles(ring: readonly Pt[], z0: number, z1: number): number[] {
  const area = (a: Pt, b: Pt, c: Pt): number => (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  const tri = earcut(
    ring.flatMap((p) => [p.x, p.y]),
    undefined,
    2,
  );
  const out: number[] = [];
  const at = (p: Pt, z: number): number[] => [p.x, p.y, z];
  for (let k = 0; k + 2 < tri.length; k += 3) {
    // counter-clockwise seen from above, so its top faces up; its bottom is the same corners the other way
    const [a, b, c] = area(ring[tri[k]], ring[tri[k + 1]], ring[tri[k + 2]]) > 0 ? [tri[k], tri[k + 1], tri[k + 2]] : [tri[k], tri[k + 2], tri[k + 1]];
    out.push(...at(ring[a], z1), ...at(ring[b], z1), ...at(ring[c], z1), ...at(ring[a], z0), ...at(ring[c], z0), ...at(ring[b], z0));
  }
  // the sides, on an anticlockwise ring: each edge's quad faces out to its right
  let twice = 0;
  for (let k = 0; k < ring.length; k++) twice += ring[k].x * ring[(k + 1) % ring.length].y - ring[(k + 1) % ring.length].x * ring[k].y;
  const ccw = twice > 0 ? ring : [...ring].reverse();
  for (let k = 0; k < ccw.length; k++) {
    const p = ccw[k];
    const q = ccw[(k + 1) % ccw.length];
    out.push(...at(p, z0), ...at(q, z0), ...at(q, z1), ...at(p, z0), ...at(q, z1), ...at(p, z1));
  }
  return out;
}

/** A prism up z between two heights, its plan a convex ring of (x, y) corners anticlockwise. */
export function prism(ring: readonly (readonly [number, number])[], z0: number, z1: number): number[][] {
  const n = ring.length;
  const sides = ring.map(([x, y], k) => {
    const [u, v] = ring[(k + 1) % n];
    return [x, y, z0, u, v, z0, u, v, z1, x, y, z1];
  });
  return [[...ring].reverse().flatMap(([x, y]) => [x, y, z0]), ring.flatMap(([x, y]) => [x, y, z1]), ...sides];
}

/** An ellipse's corners about (cx, cy). */
export const ellipse = (cx: number, cy: number, rx: number, ry: number, n = 10): [number, number][] =>
  Array.from({ length: n }, (_, k) => [cx + rx * Math.cos((2 * Math.PI * k) / n), cy + ry * Math.sin((2 * Math.PI * k) / n)]);

/** An RPC person as a plain figure filling its box (mm, about the box's foot): legs, a body and arms
 * as prisms, a head as a stack of rings. In the box's own frame, z up from its foot. */
export function standInPerson(w: number, d: number, h: number): Body[] {
  const s = Math.min(w, d, h / 2.4) / 2;
  const leg = h * 0.05;
  const clothes = [
    ...prism(ellipse(-leg * 1.2, 0, leg, leg * 1.1, 8), 0, h * 0.48),
    ...prism(ellipse(leg * 1.2, 0, leg, leg * 1.1, 8), 0, h * 0.48),
    ...prism(ellipse(0, 0, Math.min(s, h * 0.13), Math.min(s, h * 0.13) * 0.6), h * 0.46, h * 0.82),
    ...[-1, 1].flatMap((side) => prism(ellipse(side * Math.min(s, h * 0.13) * 1.2, 0, h * 0.035, h * 0.035, 6), h * 0.5, h * 0.8)),
  ];
  // the head: a sphere of rings about its middle
  const r = h * 0.065;
  const zc = h - r;
  const RINGS = 4;
  const rings = Array.from({ length: RINGS + 1 }, (_, j) => {
    const a = -Math.PI / 2 + (Math.PI * j) / RINGS;
    return ellipse(0, 0, r * Math.cos(a), r * Math.cos(a), 8).map(([x, y]) => [x, y, zc + r * Math.sin(a)]);
  });
  const head: number[][] = [];
  for (let j = 0; j < RINGS; j++)
    for (let k = 0; k < 8; k++) {
      const [a, b, c, e] = [rings[j][k], rings[j][(k + 1) % 8], rings[j + 1][(k + 1) % 8], rings[j + 1][k]];
      head.push(j === 0 ? [...a, ...c, ...e] : j === RINGS - 1 ? [...a, ...b, ...c] : [...a, ...b, ...c, ...e]);
    }
  return [
    { ...flatFaces(clothes), color: { r: 0.36, g: 0.42, b: 0.52 } },
    { ...flatFaces(head), color: { r: 0.78, g: 0.64, b: 0.52 } },
  ];
}

/** An RPC vehicle as a plain car filling its box (mm, about the box's foot), its length along x: a
 * body and a narrower cabin, each a side profile run across, on four wheels. */
export function standInCar(l: number, w: number, h: number): Body[] {
  // a convex side profile (x along the car, z up) run across y from -half to half
  const across = (profile: readonly (readonly [number, number])[], half: number): number[][] => {
    const n = profile.length;
    const sides = profile.map(([x, z], k) => {
      const [u, v] = profile[(k + 1) % n];
      return [x, half, z, u, half, v, u, -half, v, x, -half, z];
    });
    return [profile.flatMap(([x, z]) => [x, -half, z]), [...profile].reverse().flatMap(([x, z]) => [x, half, z]), ...sides];
  };
  const r = Math.min(h * 0.22, l * 0.12);
  const body = across(
    [[-l / 2, r * 0.9], [l / 2, r * 0.9], [l / 2, h * 0.45], [l * 0.45, h * 0.58], [-l * 0.45, h * 0.6], [-l / 2, h * 0.5]],
    w * 0.47,
  );
  const cabin = across([[l * 0.25, h * 0.58], [l * 0.05, h], [-l * 0.3, h], [-l * 0.42, h * 0.6]], w * 0.42);
  // a wheel: a ring in x-z run across y, at each corner
  const wheel = (cx: number, cy: number): number[][] =>
    across(ellipse(cx, r, r, r, 12), w * 0.07).map((f) => f.map((c, k) => (k % 3 === 1 ? c + cy : c)));
  const wheels = [-1, 1].flatMap((sx) => [-1, 1].flatMap((sy) => wheel(sx * l * 0.32, sy * w * 0.4)));
  return [
    { ...flatFaces([...body, ...cabin]), color: { r: 0.55, g: 0.58, b: 0.62 } },
    { ...flatFaces(wheels), color: { r: 0.18, g: 0.18, b: 0.2 } },
  ];
}

/** A plain tree filling the box round `bodies` (mm, z up): a trunk up the middle and a crown above it; null with no box. */
export function standInTree(bodies: readonly Body[]): Body[] | null {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const b of bodies)
    for (const f of facesOf(b))
      for (let k = 0; k < f.length; k++) {
        lo[k % 3] = Math.min(lo[k % 3], f[k]);
        hi[k % 3] = Math.max(hi[k % 3], f[k]);
      }
  const [w, d, h] = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  if (!(w > 0 && d > 0 && h > 0)) return null;
  const cx = (lo[0] + hi[0]) / 2;
  const cy = (lo[1] + hi[1]) / 2;
  const SIDES = 8;
  const ring = (rx: number, ry: number, z: number): number[][] =>
    Array.from({ length: SIDES }, (_, k) => [cx + rx * Math.cos((2 * Math.PI * k) / SIDES), cy + ry * Math.sin((2 * Math.PI * k) / SIDES), z]);
  // the trunk: an eighth of the crown's width, up to a third of the height
  const r = Math.max(75, Math.min(w, d) / 16);
  const top = lo[2] + h / 3;
  const foot = ring(r, r, lo[2]);
  const head = ring(r, r, top);
  const trunk = foot.map((p, k) => [...p, ...foot[(k + 1) % SIDES], ...head[(k + 1) % SIDES], ...head[k]]);
  // the crown: an ellipsoid from a quarter of the height up, its rings' corners joined in quads
  const zc = lo[2] + (h * 5) / 8;
  const rz = (h * 3) / 8;
  const RINGS = 6;
  const rings = Array.from({ length: RINGS + 1 }, (_, j) => {
    const a = -Math.PI / 2 + (Math.PI * j) / RINGS;
    return ring((w / 2) * Math.cos(a), (d / 2) * Math.cos(a), zc + rz * Math.sin(a));
  });
  const crown: number[][] = [];
  for (let j = 0; j < RINGS; j++)
    for (let k = 0; k < SIDES; k++) {
      const [a, b, c, e] = [rings[j][k], rings[j][(k + 1) % SIDES], rings[j + 1][(k + 1) % SIDES], rings[j + 1][k]];
      // the poles' rings are points: a triangle there
      crown.push(j === 0 ? [...a, ...c, ...e] : j === RINGS - 1 ? [...a, ...b, ...c] : [...a, ...b, ...c, ...e]);
    }
  return [
    { ...flatFaces(trunk), color: { r: 0.42, g: 0.31, b: 0.2 } },
    { ...flatFaces(crown), color: { r: 0.36, g: 0.55, b: 0.28 } },
  ];
}
