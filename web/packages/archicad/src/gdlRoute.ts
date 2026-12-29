// The placed library parts' runs (gdl/host.ts runPart) through the module (archicad.wasm, operation 480). The building
// model makes every run it needs from one call: the library goes over once, with every placed door, window, object and
// lamp, and each part's run comes back in that call's answer. Nothing is kept in the module between calls, so a module
// renewed in the background (after a trap, or past 64 MB) loses nothing. A part the module hands over runs in
// TypeScript, as does every part when no module is in use (routedRuns gives null then).

import { NO_WASM } from "@rodeo.build/format";
import type { ArchicadRead } from "./read.ts";
import { frameSetting, type GdlParam, type LibraryFile, type PlacedObject, type WallOpening } from "./libparts.ts";
import type { PartRun, Placeable } from "./gdl/host.ts";
import { PartMaterials, type DefinedMaterial } from "./gdl/runtime.ts";
import { wasm } from "./wasm.ts";

/** A PartRun as operation 480 gives it (no wall-clock time; materials as [index, look] pairs; warnings as [key, count] pairs). */
interface RunWire {
  bodies: PartRun["bodies"];
  plan: PartRun["plan"];
  warnings: [string, number][];
  place: number[];
  placeFlat: number[];
  file: string;
  via: PartRun["via"];
  has3d: boolean;
  materials: [number, DefinedMaterial][];
  random?: boolean;
  light?: [number, number, number] | null;
  wires?: PartRun["wires"];
}

/** The read's fields the library reads (host.ts makeLibrary): attributes, walls, library parts, Model View Options, objects, stairs, railings, curtain walls, materials. */
export function hostRead(arch: ArchicadRead): unknown {
  return {
    attributes: arch.attributes,
    walls: arch.construction.walls.map((w) => ({
      guid: w.guid,
      begin: [w.begin.x, w.begin.y],
      end: [w.end.x, w.end.y],
      thickness: w.thickness,
      centre: w.centre ? [w.centre.x, w.centre.y] : null,
      bottomOffset: w.bottomOffset,
      topFloor: w.topFloor,
      floor: w.floor,
      topOffset: w.topOffset,
      height: w.height,
    })),
    libraryParts: arch.libparts.libraryParts.map((lp) => ({ fileName: lp.fileName, content: lp.content, mainGuid: lp.mainGuid })),
    modelViewOptions: arch.modelViewOptions ?? new Map(),
    stairs: arch.structure.stairs.map(stairPick),
    railings: (arch.structure.railings ?? []).map(railPick),
    curtainWalls: (arch.structure.curtainWalls ?? []).map((w) => w.panels.map((p) => ({ guid: p.guid, polygon: p.polygon ? p.polygon.map((q) => [q.x, q.y, q.z]) : null }))),
    objects: arch.libparts.objects.map(objectPick),
    materials: (arch.attributes.buildingMaterials ?? []).map((b) => [b.index, b.surface ?? null]),
  };
}

function stairPick(s: ArchicadRead["structure"]["stairs"][number]): unknown {
  const pl = s.placement;
  return {
    placement: pl ? { origin: [pl.origin.x, pl.origin.y, pl.origin.z], matrix: [...pl.matrix] } : null,
    stepLines: s.stepLines.flatMap((l) => [l.a.x, l.a.y, l.b.x, l.b.y]),
    treads: [...s.treads],
    risers: [...s.risers],
    structures: [...s.structures],
    stringers: s.stringers,
    treadOutlines: s.treadOutlines?.map((o) => (o ? o.flatMap((p) => [p.x, p.y]) : null)),
    treadThickness: { ...s.treadThickness },
    riserThickness: { ...s.riserThickness },
    riserSlant: { ...s.riserSlant },
  };
}

function railPick(r: NonNullable<ArchicadRead["structure"]["railings"]>[number]): unknown {
  return {
    placed: r.placement !== null && r.placement !== undefined,
    nodes: r.nodes.map((n) => (n ? [n.x, n.y, n.z] : null)),
    componentSegment: { ...r.componentSegment },
    nodeParts: { ...(r.nodeParts ?? {}) },
    partRails: { ...(r.partRails ?? {}) },
    parts: { ...r.parts },
    segmentHeights: r.segmentHeights ? [...r.segmentHeights] : [],
    segmentRaises: r.segmentRaises ? [...r.segmentRaises] : [],
    railHeights: { ...(r.railHeights ?? {}) },
  };
}

/** A placed element as the component and railing readers read it in the read's objects: owner, position, angle, library file, parameters as numbers. */
function objectPick(o: PlacedObject): unknown {
  return {
    owner: o.owner ? [o.owner.kind, o.owner.guid] : null,
    pos: [o.position.x, o.position.y, o.position.z],
    angle: o.angle,
    lib: o.libPart ? { fileName: o.libPart.fileName, subtype: o.libPart.subtype } : null,
    params: o.params.map((p) => [p.name, typeof p.value === "number" && Number.isFinite(p.value) ? p.value : null]),
  };
}

/** A placed part as the host's input: its own fields, its GDL parameters, and its numbers for the readers. */
export function recordOf(o: Placeable): unknown {
  const opening = "wall" in o;
  const params = o.params;
  const base = {
    opening,
    guid: o.guid,
    floor: o.floor,
    libPart: o.libPart ? { fileName: o.libPart.fileName, mainGuid: o.libPart.mainGuid, revisionGuid: o.libPart.revisionGuid, subtype: o.libPart.subtype } : null,
    lib: o.libPart ? { fileName: o.libPart.fileName, subtype: o.libPart.subtype } : null,
    gdlParams: params.map((p) => ({ name: p.name, value: p.value, dims: p.dims })),
    params: params.map((p) => [p.name, typeof p.value === "number" && Number.isFinite(p.value) ? p.value : null]),
    mirrored: o.mirrored,
  };
  if (opening) {
    const w = o as WallOpening;
    return {
      ...base,
      owner: null,
      pos: null,
      angle: 0,
      a: 0,
      b: 0,
      height: w.height,
      wall: w.wall,
      width: w.width,
      along: w.along,
      anchor: w.anchor,
      sill: w.sill,
      otherSide: w.otherSide,
      refSide: w.refSide,
      ...frameOfWire(params),
      reveal: w.reveal,
      revealDepthFromSide: w.revealDepthFromSide,
      jambDepth: w.jambDepth,
      jambDepth2: w.jambDepth2,
      jambDepthHead: w.jambDepthHead,
      jambDepthSill: w.jambDepthSill,
    };
  }
  const obj = o as PlacedObject;
  return {
    ...base,
    owner: obj.owner ? [obj.owner.kind, obj.owner.guid] : null,
    pos: [obj.position.x, obj.position.y, obj.position.z],
    angle: obj.angle,
    a: obj.a,
    b: obj.b,
    height: obj.height,
  };
}

/** What an opening's part says of its frame's thickness, for the module. */
function frameOfWire(params: readonly GdlParam[]): { frame: number; frameAsWall: boolean } {
  const f = frameSetting(params);
  return { frame: f.thickness, frameAsWall: f.asWall };
}

/** A run as the TypeScript makes it (its time is not kept: no part of the building model reads it). */
function runOfWire(v: RunWire): PartRun {
  return {
    bodies: v.bodies,
    plan: v.plan,
    warnings: new Map(v.warnings),
    ms: 0,
    place: v.place,
    placeFlat: v.placeFlat,
    file: v.file,
    via: v.via,
    has3d: v.has3d,
    materials: PartMaterials.fromDefined(v.materials.map(([, m]) => m)),
    ...(v.random !== undefined ? { random: v.random } : {}),
    ...(v.light !== undefined ? { light: v.light } : {}),
    ...(v.wires ? { wires: v.wires } : {}),
  };
}

/**
 * The runs of the given placed parts, by part: a PartRun (or null where runPart gives null), or "ts" where the part runs in
 * TypeScript (the module hands it over). Null when no module is in use or it fails: then every part runs in TypeScript.
 * `files` are the project's library files; only those that are library parts (gsm) go over, as makeLibrary takes them.
 */
export function routedRuns(read: ArchicadRead, files: readonly LibraryFile[], parts: readonly Placeable[]): Map<Placeable, PartRun | null | "ts"> | null {
  let out: unknown;
  try {
    out = wasm.call(480, {
      read: hostRead(read),
      files: files.filter((f) => f.gsm).map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })),
      parts: parts.map(recordOf),
    });
  } catch {
    return null;
  }
  if (out === NO_WASM || !Array.isArray(out) || out.length !== parts.length) return null;
  const runs = new Map<Placeable, PartRun | null | "ts">();
  parts.forEach((p, i) => {
    const v = out[i] as RunWire | null | { handedOver: true };
    runs.set(p, v === null ? null : "handedOver" in v ? "ts" : runOfWire(v));
  });
  return runs;
}
