// Runs one placed part: finds its library part in the project's packed library, starts its variables
// from its PARD defaults and the placed element's own values, sets the globals Archicad sets for a
// running part, runs the master script and then the 3D or 2D one, and places what they drew. A
// window or door comes out in its own frame (x along the wall, y up, z into it, as window parts are
// drawn) and is placed in its wall; an object or lamp is placed by its position and turn. Nothing
// here draws: the commands do that (registered by their modules). The host answers REQUEST for the
// few it knows, and from the project's attributes for profiles and building materials
// (attributeRequests.ts); it serves MacroPart lookups from the same library, and counts what didn't run.
//
// Units: the Archicad reader gives metres and radians for placements, and GDL angles are degrees; the
// host converts. Bodies and plan items come out in the part's own frame in metres; `place` and
// `placeFlat` are the matrices that put them in the project (absolute metres: z is above project zero,
// the story's level included). The planner turns those into the building model's millimetres.

import type { Program } from "./ast.ts";
// Every command module, so a part run sees all of them (commands.ts is the planner's list).
import "./commands.ts";
import type { ArchicadRead } from "../read.ts";
import { gsmScript, openingStand, type GdlParam, type GsmFile, type LibraryFile, type LibPartUse, type PlacedObject, type WallOpening } from "../libparts.ts";
import { readPard, type PardParam } from "../pard.ts";
import { componentAngle, componentGlobals } from "../componentGlobals.ts";
import { wallTop } from "../construction.ts";
import { builtinComponent, railingGlobals } from "../railingGlobals.ts";
import { attributeRequests } from "./attributeRequests.ts";
import { copyValue, randomDraws, seedRandom, type RequestHost } from "./functions.ts";
import { run, type MacroPart, type RunOptions } from "./interp.ts";
import { readBinary3d, type Binary3d } from "./binary.ts";
import { parse } from "./parser.ts";
import { setProjectSource } from "./prims2d.ts";
import { Model3, PartMaterials, Plan2, Space, defaultState, mul, rotationZ, scaling, translation, type Body, type GdlArray, type Mat, type PlanItem, type Value, type Vec3, type Wire } from "./runtime.ts";

/** A body a part draws: the same faces and closed flag Model3 gives (metres, the part's own frame). */
export type Body3 = Body;

/**
 * A window's or door's 3D is drawn with x along the wall, y up and z into it; Archicad's plan puts
 * the same part with its plan y as -z and its height as y (a turn of 90 degrees about x). Its bodies
 * are turned to that frame before they are used, so the model and the plan projection agree.
 */
function toPlanFrame(b: Body3): Body3 {
  return {
    closed: b.closed,
    faces: b.faces.map((f) => ({ material: f.material, pts: f.pts.map(([x, y, z]): Vec3 => [x, -z, y]) })),
  };
}

/** A door's or window's line in the plan frame (as toPlanFrame turns its bodies). */
const wireToPlanFrame = (w: Wire): Wire => ({ pen: w.pen, pts: w.pts.map(([x, y, z]): Vec3 => [x, -z, y]) });

/** The result of running one part. */
export interface PartRun {
  /** its 3D bodies in the part's frame, metres */
  readonly bodies: Body3[];
  /** its plan drawing in the part's plan frame, metres */
  readonly plan: PlanItem[];
  /** the warnings the run counted: unknown commands, budget, macro depth, a REQUEST it could not answer */
  readonly warnings: Map<string, number>;
  /** wall-clock milliseconds the run took (parsing excluded when the script was parsed before) */
  readonly ms: number;
  /** the 3D frame into the project: local (x, y, z) → project, metres, z above project zero */
  readonly place: Mat;
  /** the plan frame into the project: local (x, y) → plan, metres */
  readonly placeFlat: Mat;
  /** the library part file the run used, and how it was found */
  readonly file: string;
  readonly via: "content" | "main" | "ancestry" | "name" | "builtin";
  /** whether the part has a 3D script of its own (a label's or a plan symbol's has none) */
  readonly has3d: boolean;
  /** the materials its 3D scripts defined, which faces whose material is PartMaterials.BASE or above are in */
  readonly materials: PartMaterials;
  /** whether its scripts drew random numbers (RND), seeded by the placed part: a tree's branches and leaves,
   *  so two placings with the same parameters still draw apart, as each does in Archicad */
  readonly random?: boolean;
  /** where the 3D script's first LIGHT command stood, in the part's frame (metres); null when it ran none (absent for a built-in part) */
  readonly light?: Vec3 | null;
  /** the lines its 3D script drew (LIN_, ARC, CIRCLE) in the part's frame, metres; left out when it drew none */
  readonly wires?: Wire[];
}

/** The parsed scripts of one library part; a script that doesn't parse is null and its error is kept. */
export interface PartScripts {
  readonly master: Program | null;
  readonly script2d: Program | null;
  readonly script3d: Program | null;
  readonly errors: readonly string[];
}

/** One library part file of the project, with its parameters and (once asked) its parsed scripts. */
export interface LibFile {
  readonly fileName: string;
  /** the content object's GUID (the packed library's key) */
  readonly guid: string;
  readonly gsm: GsmFile;
  readonly bytes: Uint8Array;
  /** the packed library it came from (libparts.ts libraryOf), null when not known */
  readonly library: string | null;
  /** the PARD defaults in their order */
  readonly params: readonly PardParam[];
  /** the scripts, parsed on first call and kept */
  scripts(): PartScripts;
  /** its binary 3D model (the 3DBN section BINARY draws), read on first call and kept; null when it has none */
  binary(): Binary3d | null;
}

/** The project's library: every packed .gsm, indexed for finding a placed part's file. */
export interface Library {
  readonly read: ArchicadRead;
  readonly files: readonly LibFile[];
  /** the file a placed part uses, by the order content GUID → main GUID → ancestry → name */
  find(part: Placeable): { file: LibFile; via: PartRun["via"] } | null;
  /**
   * a macro by its file name, case-insensitive, with or without .gsm. A project can pack several
   * libraries with their own copies of the same macro (a library and an older migration library): the
   * copy in `from`, the calling part's library, is taken when there is one.
   */
  macro(name: string, from?: string | null): MacroPart | null;
  /** an attribute's index by its name (the project's surfaces, building materials, fills, line types, profiles) */
  attribute: NonNullable<RunOptions["attributeIndex"]>;
  /** the REQUESTs answered from the project's attributes (a profile's outline, a building material's surface) */
  attributeRequest: RequestHost;
}

/** What runPart takes: a placed door or window, or a placed object or lamp. */
export type Placeable = PlacedObject | WallOpening;

/** Extra inputs from the planner: globals that override the host's (the stair team's STAIR_* arrays, for one). */
export interface PartExtra {
  readonly globals?: Map<string, Value>;
}

/**
 * The instruction budget for each of a part's runs (its master with its 3D script, and its 2D one).
 * Archicad parts are short; this stops an endless script and leaves a fair share to every part.
 */
const PART_BUDGET = 20_000_000;

const lower = (s: string): string => s.toLowerCase();
const stripGsm = (s: string): string => s.replace(/\.gsm$/i, "");

/** Makes the library of a project: the packed .gsm files (`files`, from readLibraryFiles) and the reader's catalogue (`read`). */
export function makeLibrary(read: ArchicadRead, files: readonly LibraryFile[]): Library {
  const libFiles: LibFile[] = [];
  const byContent = new Map<string, LibFile>();
  const byMain = new Map<string, LibFile>();
  const byRevision = new Map<string, LibFile>();
  const byAncestor = new Map<string, LibFile[]>();
  // every file of a name, in the library's order (several libraries can each pack one)
  const byName = new Map<string, LibFile[]>();
  const named = (name: string, from?: string | null): LibFile | undefined => {
    const all = byName.get(lower(name)) ?? byName.get(lower(stripGsm(name)));
    if (!all) return undefined;
    return (from ? all.find((f) => f.library === from) : undefined) ?? all[all.length - 1];
  };
  for (const f of files) {
    if (!f.gsm) continue;
    let cache: PartScripts | null = null;
    let bin: Binary3d | null | undefined;
    const lf: LibFile = {
      fileName: f.fileName,
      guid: f.guid,
      gsm: f.gsm,
      bytes: f.bytes,
      library: f.library ?? null,
      params: readPard(f.bytes, f.gsm),
      scripts: () => {
        if (cache) return cache;
        cache = scriptsOf(f.bytes, f.gsm!);
        return cache;
      },
      binary: () => {
        if (bin !== undefined) return bin;
        const sec = f.gsm!.sections.find((x) => x.name === "3DBN");
        bin = sec ? readBinary3d(f.bytes.subarray(sec.offset, sec.offset + sec.length)) : null;
        return bin;
      },
    };
    libFiles.push(lf);
    byContent.set(lower(f.guid), lf);
    byMain.set(lower(f.gsm.mainGuid), lf);
    byRevision.set(lower(f.gsm.revisionGuid), lf);
    for (const a of f.gsm.ancestry) {
      const k = lower(a);
      byAncestor.set(k, [...(byAncestor.get(k) ?? []), lf]);
    }
    for (const k of new Set([lower(f.fileName), lower(stripGsm(f.fileName))])) byName.set(k, [...(byName.get(k) ?? []), lf]);
  }
  // The catalogue gives each part file's content object, which is how a placed element finds its file.
  // Several packed libraries can each list a file of the same name: the one of the placed part's main GUID is it.
  const contentsOf = new Map<string, { main: string; content: string }[]>();
  for (const lp of read.libparts.libraryParts) {
    if (!lp.content) continue;
    const k = lower(lp.fileName);
    contentsOf.set(k, [...(contentsOf.get(k) ?? []), { main: lower(lp.mainGuid ?? ""), content: lower(lp.content) }]);
  }
  // A file of the same name but another main GUID is taken only when no file has the part's own: a project's embedded
  // library can hold its own part under a packed one's name.
  const contentOf = (fileName: string, main: string): string | undefined => {
    const all = contentsOf.get(lower(fileName));
    const own = all?.find((c) => c.main && c.main === lower(main));
    if (own) return own.content;
    return byMain.has(lower(main)) ? undefined : all?.[all.length - 1].content;
  };

  const macros = new Map<string, MacroPart | null>();
  const macroOf = (name: string, from?: string | null): MacroPart | null => {
    const key = `${from ?? ""}|${lower(name)}`;
    if (macros.has(key)) return macros.get(key) ?? null;
    const f = named(name, from);
    if (!f) {
      macros.set(key, null);
      return null;
    }
    const s = f.scripts();
    // A library-global part answers LIBRARYGLOBAL with the project's Model View Options where it keeps a value.
    const stored = read.modelViewOptions?.get(lower(stripGsm(f.fileName)));
    const params = f.params.map((p) => {
      const kept = stored?.find((x) => lower(x.name) === lower(p.name));
      const value = kept ? placedValue(kept) : p.value;
      return { name: p.name, value: sameShape(value, p.value) ? value : p.value };
    });
    const m: MacroPart = { name: stripGsm(f.fileName), master: s.master, script2d: s.script2d, script3d: s.script3d, params, binary: f.binary };
    macros.set(key, m);
    return m;
  };

  // the project's attributes by lower-case name, for scripts that name a material, fill or line type
  const at = read.attributes;
  const byName_ = <T extends { name: string; index: number }>(list: readonly T[]): Map<string, number> => new Map(list.map((x) => [x.name.trim().toLowerCase(), x.index]));
  const names = {
    material: byName_(at.surfaces),
    buildingMaterial: byName_(at.buildingMaterials),
    fill: byName_(at.fills),
    lineType: byName_(at.lineTypes),
    profile: byName_(at.profiles),
  };
  const surfaceOf = new Map(at.buildingMaterials.map((b) => [b.index, b.surface]));
  const attribute: Library["attribute"] = (kind, name) => {
    const key = name.trim().toLowerCase();
    if (kind === "buildingMaterialSurface") {
      const n = Number(key);
      const index = Number.isFinite(n) && key !== "" ? n : (names.buildingMaterial.get(key) ?? 0);
      return surfaceOf.get(index) ?? 0;
    }
    const table = (names as Record<string, Map<string, number> | undefined>)[kind];
    return table?.get(key) ?? 0;
  };

  return {
    read,
    files: libFiles,
    attribute,
    attributeRequest: attributeRequests(at),
    find(part) {
      const use: LibPartUse | null = part.libPart;
      if (!use) return null;
      const content = contentOf(use.fileName, use.mainGuid);
      const byC = content ? byContent.get(content) : undefined;
      if (byC) return { file: byC, via: "content" };
      const byM = byMain.get(lower(use.mainGuid)) ?? byRevision.get(lower(use.revisionGuid));
      if (byM) return { file: byM, via: "main" };
      // The part is made from its subtype: a file that lists the placed part's main GUID among its
      // ancestors is a part of that kind, and the subtype's own file is the parent to fall back on.
      const anc = (byAncestor.get(lower(use.mainGuid)) ?? [])[0] ?? byMain.get(lower(use.subtype));
      if (anc) return { file: anc, via: "ancestry" };
      const byN = named(use.fileName);
      if (byN) return { file: byN, via: "name" };
      return null;
    },
    macro: macroOf,
  };
}

/**
 * Parses a part's scripts. Archicad compiles the master script in front of the 2D and the 3D script as
 * one program, so the 3D script may GOSUB a subroutine the master holds, and a master that ends with
 * `if GLOB_SCRIPT_TYPE = 3 then goto "MasterEnd"` … `"MasterEnd":` falls through into it: script2d and
 * script3d are compiled the same way. Each one that fails is null, and its error is kept for the warnings.
 */
function scriptsOf(bytes: Uint8Array, gsm: GsmFile): PartScripts {
  const errors: string[] = [];
  const master = gsmScript(bytes, gsm, "1DSC");
  const compile = (section: string, text: string | null): Program | null => {
    if (text === null) return null;
    try {
      return parse(text);
    } catch (e) {
      errors.push(`${section}: ${(e as Error).message}`);
      return null;
    }
  };
  const withMaster = (section: string): Program | null => {
    const own = gsmScript(bytes, gsm, section);
    return own === null ? null : compile(section, master === null ? own : `${master}\n${own}`);
  };
  return { master: compile("1DSC", master), script2d: withMaster("2DSC"), script3d: withMaster("3DSC"), errors };
}

/** Whether a stored value can stand for a default: a number for a number, a string for a string, an array for an array. */
function sameShape(v: Value, d: Value): boolean {
  if (typeof d === "number" || typeof d === "string") return typeof v === typeof d;
  return typeof v === "object" && typeof d === "object" && v.kind === d.kind;
}

/** A GDL value from a placed parameter (booleans as 0 or 1, arrays with their dims). */
function placedValue(p: GdlParam): Value {
  const v = p.value;
  if (typeof v === "number" || typeof v === "string") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null) return 0;
  const data: Value[] = (v as readonly (number | string | boolean)[]).map((x) => (typeof x === "boolean" ? (x ? 1 : 0) : x));
  const arr: GdlArray = { kind: "array", rows: p.dims ? p.dims[0] : data.length, cols: p.dims ? p.dims[1] : 0, data, dynamic: false };
  return arr;
}

/** The request answers the host knows; anything else falls back to the interpreter's table. */
function answerRequest(file: LibFile, partName: string, name: string, outs: (values: readonly Value[]) => void): number | null {
  switch (name.toUpperCase()) {
    case "NAME_OF_MAIN":
      outs([partName]);
      return 1;
    case "ID_OF_MAIN":
      outs([file.gsm.mainGuid]);
      return 1;
    case "WORKING_LENGTH_UNIT":
      // Metres, the unit every length here is given in.
      return 1;
    default:
      return null;
  }
}

/** The globals Archicad sets for a part being run, from its story and its placement. */
function globalsFor(part: Placeable, lib: Library, file: LibFile, context: 2 | 3, extra: PartExtra | undefined, angle: number): Map<string, Value> {
  const g = new Map<string, Value>();
  const isOpening = "wall" in part;
  const story = (() => {
    const id = part.floor;
    const stories = lib.read.attributes.stories;
    return (id && stories.find((s) => s.guid === id)) || stories.find((s) => s.index === 0) || null;
  })();
  const level = story ? story.level : 0;
  const height = story ? story.height : 0;
  const z = isOpening ? (part as WallOpening).sill : (part as PlacedObject).position.z;
  const mirrored = part.mirrored;
  // Archicad's view and script settings for a 3D or a plan run: the context tells the scripts which.
  g.set("GLOB_CONTEXT", context);
  g.set("GLOB_SCRIPT_TYPE", context === 3 ? 3 : 2);
  g.set("GLOB_VIEW_TYPE", context === 3 ? 3 : 1);
  g.set("GLOB_MODPAR_NAME", stripGsm(file.fileName));
  g.set("GLOB_SCALE", 100);
  g.set("GLOB_NORTH_DIR", 0);
  g.set("GLOB_FRAME_NR", -1);
  g.set("GLOB_FEEDBACK_MODE", 0);
  g.set("GLOB_DRAWING_BGD_PEN", 0);
  g.set("GLOB_HSTORY_ELEV", level);
  g.set("GLOB_CSTORY_ELEV", level);
  g.set("GLOB_HSTORY_HEIGHT", height);
  g.set("GLOB_CSTORY_HEIGHT", height);
  g.set("GLOB_ELEVATION", level + z);
  // Project position: unknown to the host, so zero; the planner's extra globals can set it.
  for (const k of ["GLOB_PROJECT_LONGITUDE", "GLOB_PROJECT_LATITUDE", "GLOB_PROJECT_ALTITUDE", "GLOB_EYEPOS_X", "GLOB_EYEPOS_Y", "GLOB_EYEPOS_Z", "GLOB_TARGPOS_X", "GLOB_TARGPOS_Y", "GLOB_TARGPOS_Z", "GLOB_SUN_AZIMUTH", "GLOB_SUN_ALTITUDE", "GLOB_PREVIEW_MODE", "GLOB_UI_BUTTON_ID", "GLOB_INTGUID", "GLOB_STRUCTURE_DISPLAY", "GLOB_DIAGNOSTICS_MODE", "GLOB_SEO_TOOL_MODE", "GLOB_CUTPLANES_INFO", "GLOB_ISSUE_SCHEME", "GLOB_CHANGE_SCHEME", "GLOB_ID", "GLOB_ELEM_TYPE", "GLOB_MVO_STAIR_FLOOR_PLAN_OPT", "GLOB_MVO_STAIR_FLOOR_PLAN_COMP", "GLOB_MVO_CWFRAME_DETLEVEL", "GLOB_MVO_CWACC_DETLEVEL", "GLOB_MVO_CWPANEL_DETLEVEL", "GLOB_MVO_CWJUNCT_DETLEVEL", "GLOB_MVO_RAILING_PLAN_COMP", "GLOB_FILL_INDEX_BACKGROUND", "GLOB_UI_BUTTON_ID", "GLOB_PROJECT_DATE"]) g.set(k, 0);
  // The symbol: where it stands, its turn and mirror, and its pens and fills (the defaults of a new symbol).
  const obj = isOpening ? null : (part as PlacedObject);
  g.set("SYMB_POS_X", obj ? obj.position.x : 0);
  g.set("SYMB_POS_Y", obj ? obj.position.y : 0);
  g.set("SYMB_POS_Z", obj ? obj.position.z : 0);
  g.set("SYMB_POS_Z_TEMP", obj ? obj.position.z : 0);
  g.set("SYMB_ROTANGLE", obj ? (angle * 180) / Math.PI : 0);
  g.set("SYMB_MIRRORED", mirrored ? 1 : 0);
  g.set("SYMB_VIEW_PEN", 1);
  g.set("SYMB_SECT_PEN", 1);
  g.set("SYMB_LINETYPE", 1);
  g.set("SYMB_FILL", 1);
  g.set("SYMB_FILL_PEN", 1);
  g.set("SYMB_FBGD_PEN", 0);
  if (obj) {
    g.set("SYMB_A_SIZE", obj.a);
    g.set("SYMB_B_SIZE", obj.b);
    g.set("SYMB_Z_SIZE", obj.height ?? 0);
  }
  if (isOpening) {
    const w = part as WallOpening;
    const wall = w.wall ? lib.read.construction.walls.find((x) => x.guid === w.wall) : undefined;
    // The wall the opening is in: its thickness and height, and one skin of its own (no layers are read).
    g.set("WALL_THICKNESS", wall ? wall.thickness : 0.2);
    // The wall's height is its top above its bottom: a top-linked wall's stored height is stale or 0, so the top comes from its story.
    const levelOf = (floor: string): number | undefined => lib.read.attributes.stories.find((x) => x.guid === floor)?.level;
    g.set("WALL_HEIGHT", wall ? wallTop(wall, levelOf) - wall.bottomOffset : 2.8);
    g.set("WALL_INCL", 0);
    g.set("WALL_DIRECTION", 0);
    g.set("WALL_MAT_A", 1);
    g.set("WALL_MAT_B", 1);
    g.set("WALL_MAT_EDGE", 1);
    g.set("WALL_SKINS_NUMBER", 1);
    // Archicad's wall drawing settings (a curved wall's resolution, its line and pens).
    g.set("WALL_RESOL", 36);
    g.set("WALL_LINETYPE", 1);
    g.set("WALL_SECT_PEN", 1);
    g.set("WALL_VIEW_PEN", 1);
    g.set("WALL_FILL", 1);
    g.set("WALL_HUNG", 0);
    g.set("WALL_CAB", 0);
    g.set("WALL_MOUNT", 0);
    const skins: GdlArray = { kind: "array", rows: 1, cols: 0, data: [wall ? wall.thickness : 0.2], dynamic: false };
    g.set("WALL_SKINS_PARAMS", skins);
    // The opening's own reveal and jambs, as the reader gives them. WIDO_SILL is the frame's depth in
    // from the face it opens to (the reveal's depth), not its height: that is WIDO_SILL_HEIGHT.
    g.set("WIDO_SILL", w.revealDepthFromSide);
    g.set("WIDO_SILL_HEIGHT", w.sill);
    const stand = openingStand(w, wall ? wall.thickness : 0.2);
    g.set("WIDO_REVEAL_SIDE", stand.revealSide ? 1 : 0);
    g.set("WIDO_REVEAL_ON", w.reveal ? 1 : 0);
    g.set("WIDO_ORIG_DIST", widoOrigDist(w, wall));
    g.set("WIDO_RIGHT_JAMB", w.jambDepth);
    g.set("WIDO_LEFT_JAMB", w.jambDepth2);
    g.set("WIDO_HEAD_DEPTH", w.jambDepthHead);
    g.set("WIDO_THRES_DEPTH", w.jambDepthSill);
    g.set("WIDO_ORIENTATION", 0);
    g.set("WIDO_FRAME_THICKNESS", stand.frame);
    g.set("WIDO_SUBFL_THICKNESS", 0);
  }
  if (extra?.globals) for (const [k, v] of extra.globals) g.set(k.toUpperCase(), v);
  return g;
}

/** The placed element's own parameters over the PARD defaults: the variables a part's scripts start with. */
function variablesFor(file: LibFile, part: Placeable): Map<string, Value> {
  const vars = new Map<string, Value>();
  for (const p of file.params) vars.set(p.name.toUpperCase(), copyValue(p.value));
  for (const p of part.params) vars.set(p.name.toUpperCase(), copyValue(placedValue(p)));
  return vars;
}

/** The plan frame of an opening (openingStand): its scripts' origin, their x along the wall (before any mirroring) and their z, into the wall. */
interface OpeningFrame {
  readonly ux: number;
  readonly uy: number;
  readonly nx: number;
  readonly ny: number;
  readonly ox: number;
  readonly oy: number;
}

function openingFrame(part: WallOpening, wall: { begin: { x: number; y: number }; end: { x: number; y: number }; thickness: number } | undefined): OpeningFrame | null {
  if (!wall) return null;
  const dx = wall.end.x - wall.begin.x;
  const dy = wall.end.y - wall.begin.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return null;
  const ux = dx / len;
  const uy = dy / len;
  const stand = openingStand(part, wall.thickness);
  // Into the wall is the way the scripts' z runs, against their plan y.
  const nx = uy * stand.y;
  const ny = -ux * stand.y;
  const cx = wall.begin.x + ux * part.along;
  const cy = wall.begin.y + uy * part.along;
  // The origin is `depth` inside the face the reveal is measured from, half a wall thickness off the centreline.
  const off = stand.face * (wall.thickness / 2 - stand.depth);
  return { ux: ux * stand.y, uy: uy * stand.y, nx, ny, ox: cx - uy * off, oy: cy + ux * off };
}

/**
 * WIDO_ORIG_DIST is a curved wall's radius, not a position along the wall: the scripts take a wall to
 * be curved when it is non-zero (CasingEnable, GS Window Functions) and then use its size as the
 * curve's radius. A straight wall gives 0. A curved one gives the distance from the wall's curve centre
 * to the opening's origin, negative when the wall is convex from outside (its centre lies on the
 * into-the-wall side).
 */
function widoOrigDist(part: WallOpening, wall: { begin: { x: number; y: number }; end: { x: number; y: number }; thickness: number; centre: { x: number; y: number } | null } | undefined): number {
  if (!wall?.centre) return 0;
  const f = openingFrame(part, wall);
  if (!f) return 0;
  const dx = wall.centre.x - f.ox;
  const dy = wall.centre.y - f.oy;
  const r = Math.hypot(dx, dy);
  return dx * f.nx + dy * f.ny > 0 ? -r : r;
}

/** Where a door or a window stands: the centre of its opening on its wall's line, the wall's direction and into-the-wall normal. */
function openingMat(part: WallOpening, wall: { begin: { x: number; y: number }; end: { x: number; y: number }; thickness: number } | undefined, story: number, plan: boolean): Mat | null {
  const f = openingFrame(part, wall);
  if (!f) return null;
  const { ux, uy, nx, ny, ox, oy } = f;
  const xs = part.mirrored ? -1 : 1;
  const z = story + part.sill;
  // The part's bodies are in the plan frame (x along the wall, y = -z the plan's y, height = y, see
  // toPlanFrame), so its plan y is the wall's out-of-face direction, reversed from into the wall.
  if (plan) return [ux * xs, -nx, 0, ox, uy * xs, -ny, 0, oy, 0, 0, 0, 0];
  return [ux * xs, -nx, 0, ox, uy * xs, -ny, 0, oy, 0, 0, 1, z];
}

/** A copy of a variable map, the arrays and dictionaries copied too. */
function copyVars(vars: Map<string, Value>): Map<string, Value> {
  const out = new Map<string, Value>();
  for (const [k, v] of vars) out.set(k, copyValue(v));
  return out;
}

/** A placed object's or lamp's turn about the vertical and its mirror. */
export function objectTurn(angle: number, mirrored: boolean): Mat {
  return mul(rotationZ((angle * 180) / Math.PI), mirrored ? scaling(-1, 1, 1) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
}

/** The placement of a placed object or lamp: its position, its turn about the vertical, its mirror. */
function objectMat(o: PlacedObject, plan: boolean, angle: number): Mat {
  return mul(translation(o.position.x, o.position.y, plan ? 0 : o.position.z), objectTurn(angle, o.mirrored));
}

/**
 * Runs one placed part and returns what it drew, or null when its library part isn't in the project
 * or its scripts don't parse. The master script runs first, then the 3D (or the 2D) script with its
 * variables; a part with no 3D script draws only its plan, and the reverse.
 */
export function runPart(lib: Library, part: Placeable, extra?: PartExtra): PartRun | null {
  const t0 = performance.now();
  const found = lib.find(part);
  const isOpening = "wall" in part;
  // A stair or railing part gets its globals from the stair team's and railing team's readers.
  const owned = !isOpening && (part as PlacedObject).owner ? mergeOwned(lib, part as PlacedObject, extra) : extra;
  // A tread's true plan angle when its stair gives one; the Symb's own angle otherwise.
  const angle = !isOpening ? (componentAngle(lib.read, part as PlacedObject) ?? (part as PlacedObject).angle) : 0;
  const scripts = found?.file.scripts();
  if (!found || !scripts || (!scripts.master && !scripts.script3d && !scripts.script2d)) {
    // No GDL: Archicad's built-in railing and curtain-wall parts are drawn from their own geometry.
    if (isOpening) return null;
    const faces = builtinComponent(lib.read, part as PlacedObject);
    if (!faces) return null;
    const bodies: Body3[] = faces.map((f) => ({ closed: true, faces: f.faces.map((pts) => ({ material: f.material ?? 0, pts: pts.map(([x, y, z]): Vec3 => [x, y, z]) })) }));
    return { bodies, plan: [], warnings: new Map(), ms: performance.now() - t0, place: objectMat(part as PlacedObject, false, angle), placeFlat: objectMat(part as PlacedObject, true, angle), file: "built-in", via: "builtin", has3d: true, materials: new PartMaterials(), light: null };
  }
  const { file, via } = found;
  const warnings = new Map<string, number>();
  for (const e of scripts.errors) warnings.set(`parse ${e.slice(0, 80)}`, (warnings.get(`parse ${e.slice(0, 80)}`) ?? 0) + 1);
  const merged = owned;

  const vars = variablesFor(file, part);
  const partName = stripGsm(file.fileName);
  const wall = isOpening && (part as WallOpening).wall ? lib.read.construction.walls.find((x) => x.guid === (part as WallOpening).wall) : undefined;

  // One drawing: the part's script for the drawing with its master in front (see scriptsOf), run as that
  // drawing, so the macros it calls run their script of the same kind.
  const drawing = (context: 2 | 3, kind: "3d" | "2d", stateVars: Map<string, Value>): { bodies: Body3[]; plan: PlanItem[]; materials: PartMaterials; lights: Vec3[]; wires: Wire[] } => {
    const bodies: Body3[] = [];
    const materials = new PartMaterials(file.fileName);
    const plan: PlanItem[] = [];
    const lights: Vec3[] = [];
    const wires: Wire[] = [];
    const budget = { left: PART_BUDGET };
    seedRandom(`${part.guid} ${kind}`);
    // PROJECT2 in a plan draws the part's 3D; it runs the 3D again from the variables the part started with.
    const start = copyVars(stateVars);
    // the drawing's script holds the master in front of it; with no such script only the master runs
    for (const prog of [(kind === "3d" ? scripts.script3d : scripts.script2d) ?? scripts.master]) {
      if (!prog) continue;
      const space = new Space();
      const model = new Model3(space);
      const planOut = new Plan2(space);
      if (kind === "2d") setProjectSource(planOut, () => (scripts.script3d ? drawing(3, "3d", copyVars(start)).bodies : []));
      const opts = {
        script: kind,
        vars: stateVars,
        globals: globalsFor(part, lib, file, context, merged, angle),
        space,
        model,
        plan: planOut,
        state: defaultState(),
        buffer: [] as Value[],
        // the macros it calls, and theirs, come from its own library where that packs them
        macro: (name: string) => lib.macro(name, file.library),
        binary: file.binary,
        attributeIndex: lib.attribute,
        materials,
        request: ((name, arg, outs, input) => answerRequest(file, partName, name, outs) ?? lib.attributeRequest(name, arg, outs, input)) satisfies RequestHost,
        budget,
        warnings,
      };
      run(prog, opts as RunOptions);
      bodies.push(...(kind === "3d" && isOpening ? model.out.map(toPlanFrame) : model.out));
      plan.push(...planOut.out);
      lights.push(...model.lights);
      for (const w of model.wires) wires.push(kind === "3d" && isOpening ? wireToPlanFrame(w) : w);
    }
    return { bodies, plan, materials, lights, wires };
  };

  // Each drawing starts from the parameters, not from what the other one left in the variables.
  const draws = randomDraws();
  const three = drawing(3, "3d", copyVars(vars));
  const two = drawing(2, "2d", copyVars(vars));
  const random = randomDraws() > draws;

  const place = isOpening
    ? openingMat(part as WallOpening, wall, storyLevel(lib, part), false) ?? identity3()
    : objectMat(part as PlacedObject, false, angle);
  const placeFlat = isOpening
    ? openingMat(part as WallOpening, wall, storyLevel(lib, part), true) ?? identity3()
    : objectMat(part as PlacedObject, true, angle);
  if (isOpening && !wall) warnings.set("opening without its wall", (warnings.get("opening without its wall") ?? 0) + 1);

  return {
    bodies: three.bodies,
    plan: two.plan,
    warnings,
    ms: performance.now() - t0,
    place,
    placeFlat,
    file: file.fileName,
    via,
    has3d: scripts.script3d !== null,
    materials: three.materials,
    random,
    light: three.lights[0] ?? null,
    ...(three.wires.length ? { wires: three.wires } : {}),
  };
}

/** The extra globals of a stair or railing part, the planner's first; null when there are none. */
function mergeOwned(lib: Library, part: PlacedObject, extra: PartExtra | undefined): PartExtra | undefined {
  const own = componentGlobals(lib.read, part) ?? railingGlobals(lib.read, part);
  if (!own) return extra;
  const globals = new Map<string, Value>(own);
  if (extra?.globals) for (const [k, v] of extra.globals) globals.set(k, v);
  return { globals };
}

/** The level of the story a part is on (0 when it has none). */
function storyLevel(lib: Library, part: Placeable): number {
  const id = part.floor;
  const stories = lib.read.attributes.stories;
  const s = (id && stories.find((x) => x.guid === id)) || null;
  return s ? s.level : 0;
}

const identity3 = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
