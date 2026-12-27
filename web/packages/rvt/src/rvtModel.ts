// A Revit model as rvt-rs reads it (rvt-rs, Apache-2.0, a Rust reader compiled to WebAssembly): its levels, elements with
// their geometry, materials and parameters, and a glTF of every element's body as rvt-rs draws it. The program loads the
// WebAssembly (16.8 MB) and passes the loaded module in, as a big model takes many seconds in the browser, so it runs in
// a worker. Lengths are feet, z up, as rvt-rs keeps them; rvtBuilding.ts turns the model into Rodeo's.

/** A parameter value as rvt-rs gives it. */
export interface RvtValue {
  kind: string;
  value: string | number | boolean;
}

export interface RvtPropertySet {
  name: string;
  properties: { name: string; value: RvtValue }[];
}

export type RvtProfile =
  | { Rectangle: { width_feet: number; depth_feet: number } }
  | { Circle: { radius_feet: number } }
  | { ArbitraryClosed: { points: [number, number][] } }
  | Record<string, unknown>;

export interface RvtExtrusion {
  width_feet: number;
  depth_feet: number;
  height_feet: number;
  profile_override?: RvtProfile | null;
}

/** One of rvt-rs's entities; `kind` says which, and only the fields Rodeo reads are typed. */
export interface RvtEntity {
  kind: string;
  ifc_type?: string;
  name?: string;
  type_guid?: string | null;
  predefined_type?: string | null;
  storey_index?: number | null;
  material_index?: number | null;
  material_layer_set_index?: number | null;
  property_set?: RvtPropertySet | null;
  location_feet?: [number, number, number] | null;
  rotation_radians?: number | null;
  extrusion?: RvtExtrusion | null;
  host_element_index?: number | null;
  solid_shape?: unknown;
  representation_map_index?: number | null;
  /** an ElementPropertySet's element and set */
  element?: number;
  set?: RvtPropertySet;
  /** an Aggregate's: the element that is a whole of others (a stair, a beam system), and those */
  whole?: number;
  parts?: number[];
  /** a VoidOpening's, HostedCutOpening's or WallProfileOpening's host, and its host's ElementId */
  host?: number;
  tag?: string;
  outline_feet?: [number, number][];
  depth_feet?: number;
  thickness_feet?: number;
  axis_turn_radians?: number;
  plane_offset_feet?: number;
}

export interface RvtModel {
  project_name?: string | null;
  entities: RvtEntity[];
  building_storeys: { name: string; elevation_feet: number }[];
  materials: { name: string; color_packed?: number | null; transparency?: number | null }[];
  material_layer_sets: { name: string; layers: { material_index: number; thickness_feet: number }[] }[];
}

export interface RvtDiagnostics {
  warnings?: string[];
  skipped?: { reason: string; count: number }[];
  [key: string]: unknown;
}

export interface RvtRead {
  model: RvtModel;
  diagnostics: RvtDiagnostics;
  /** every element's body, a node per element carrying its entity index in `extras` */
  glb: Uint8Array;
  /** read by readPlainWith: the elements only the meshes Revit saved would draw are boxes */
  plain?: boolean;
  /** the project's phases in the file's order; the last is the one read (rvt-rs's default) */
  phases?: { id: number; name?: string }[];
}

/**
 * The rvt-rs functions this package calls, as rvt-rs's own typings give them (its WebAssembly module, loaded by the
 * program: `openRvtBytesWithDiagnosticsModeAndOpenLimits`, `modelToGlb` and `modelToIfcStep`). The loaded module
 * itself is what the reader functions take.
 */
export interface RvtModule {
  openRvtBytesWithDiagnosticsModeAndOpenLimits(bytes: Uint8Array, mode: string, limits: any, progress?: Function | null): any;
  modelToGlb(model: any): Uint8Array;
  modelToIfcStep(model: any): string;
  savedParameters(bytes: Uint8Array, ids: Float64Array, limits: any): string;
  savedClassIds(bytes: Uint8Array, maxId: number, classes: string[], limits: any): string;
}

type Rvt = RvtModule;

/** Reads a Revit model with an initialised rvt-rs. */
export function readWith(rvt: Rvt, bytes: Uint8Array, progress?: (step: string) => void): RvtRead {
  progress?.("Reading the Revit model");
  // every element rvt-rs knows only by its box drawn from the mesh Revit saved for display (Revit 2015
  // to 2027: roofs, stair flights, furniture, mullions and the rest), else that box
  return open(rvt, bytes, "all", progress);
}

/**
 * readWith with only the doors and windows drawn from the meshes Revit saved, every other element
 * it knows only by its box left as that box: the read that is left when readWith traps. A Revit
 * 2026 model under 200 MB filled the WebAssembly's whole 4 GB drawing its boxed elements from
 * their saved meshes and stopped after two minutes; read this way it took 25 seconds. `rvt` must not be the instance that trapped: a trapped one is spent.
 */
export function readPlainWith(rvt: Rvt, bytes: Uint8Array, progress?: (step: string) => void): RvtRead {
  progress?.("Reading the Revit model again, with fewer of its meshes");
  return { ...open(rvt, bytes, "doors", progress), plain: true };
}

function open(rvt: Rvt, bytes: Uint8Array, savedMeshes: "all" | "doors", progress?: (step: string) => void): RvtRead {
  // savedProvenance: false, the editor reads nothing an element's source JSON or record digest carries
  const result = rvt.openRvtBytesWithDiagnosticsModeAndOpenLimits(bytes, "scaffold", { savedMeshes, largeModel: bytes.length > 256 * 1024 * 1024, savedProvenance: false }) as {
    model: RvtModel;
    diagnostics: RvtDiagnostics;
    phases?: { id: number; name?: string }[];
  };
  progress?.("Building the elements' geometry");
  const glb = rvt.modelToGlb(result.model);
  return { model: result.model, diagnostics: result.diagnostics, glb, phases: result.phases ?? [] };
}

/**
 * Whether `err` is rvt-rs stopping on a fault in its WebAssembly (its 4 GB of memory ran out, which it
 * can't report as an error): the instance that threw it is spent, and readPlainWith on another one
 * may still read the file.
 */
export function readerTrapped(err: unknown): boolean {
  return typeof WebAssembly !== "undefined" && err instanceof WebAssembly.RuntimeError;
}

/**
 * The elements (their places in the list) drawn as no more than the box of their record: not a floor or roof whose
 * sketch is in that box, a room, or a stair or roof its parts draw. rvtBuilding.ts draws these see-through and says how
 * many there are; only their second read (readDetailWith) could draw them.
 */
export function leftAsBoxes(model: RvtModel): Set<number> {
  const wholes = new Set(model.entities.map((e) => (e.kind === "Aggregate" ? e.whole : undefined)));
  const boxes = new Set<number>();
  model.entities.forEach((e, i) => {
    const props = e.property_set?.properties ?? [];
    if (!/box/.test(String(props.find((p) => p.name === "BodySource")?.value.value ?? ""))) return;
    if (e.ifc_type === "IFCSPACE" || !e.extrusion || wholes.has(i) || props.some((p) => p.name === "ProfileResolved" && p.value.value === true)) return;
    boxes.add(i);
  });
  return boxes;
}

/**
 * `read` with the elements rvt-rs could draw in full only by its slow last pass (a spiral railing,
 * an appliance, a door) in place of the boxes it gave them, or null when there are none. `rvt` is
 * the build with that pass (vendor/rvt-rs-detail), which reads the file `bytes` again, so it runs
 * after the drawing is open; a model too large to read twice isn't, nor one with no box left in it
 * (leftAsBoxes: the second read of a 17 MB file takes 40 seconds, and most have none). `glbWith` is
 * the build that read `read` and draws the model again: the detail build is an older rvt-rs, whose
 * glTF writer draws some of the newer one's bodies differently.
 */
export function readDetailWith(
  rvt: Pick<Rvt, "openRvtBytesWithDiagnosticsModeAndOpenLimits" | "modelToGlb">,
  bytes: Uint8Array,
  read: RvtRead,
  glbWith: Pick<Rvt, "modelToGlb"> = rvt,
): { read: RvtRead; count: number } | null {
  const boxes = leftAsBoxes(read.model);
  if (!boxes.size || bytes.length > 256 * 1024 * 1024) return null;
  const result = rvt.openRvtBytesWithDiagnosticsModeAndOpenLimits(bytes, "scaffold", { savedMeshes: "all", thirdPass: "only" }) as {
    replaced: { element_id: string; entity: RvtEntity }[];
  };
  const better = new Map(result.replaced.map((r) => [r.element_id, r.entity]));
  let count = 0;
  const entities = read.model.entities.map((e, i) => {
    // only in place of a box: an element the opening build already drew in full keeps its body
    const b = e.type_guid && boxes.has(i) ? better.get(e.type_guid) : undefined;
    if (b) count++;
    return b ?? e;
  });
  if (!count) return null;
  const model = { ...read.model, entities };
  return { read: { model, diagnostics: read.diagnostics, glb: glbWith.modelToGlb(model) }, count };
}
