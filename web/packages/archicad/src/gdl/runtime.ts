// What every part of the GDL interpreter shares: values, the coordinate stack the transformations
// (ADD, ROT, MUL, XFORM, ADD2…) push onto and DEL pops, the drawing state (pen, material, resolution…),
// where 3D bodies and 2D drawing go, and the table of commands. The interpreter (interp.ts) runs a
// Program and hands each "cmd" instruction to the command of its name; the command modules
// (prims3d*.ts, prims2d.ts, cuts.ts…) add their commands with registerCommands. Lengths are metres
// and angles degrees, as in GDL; the host (host.ts) turns a part's output into the drawing's units.

import type { Expr, LValue } from "./ast.ts";
import type { Binary3d } from "./binary.ts";

// ---- values ------------------------------------------------------------------------------------

/** A GDL value: numbers (GDL's booleans are numbers), strings, arrays and dictionaries. */
export type Value = number | string | GdlArray | GdlDict;

/**
 * An array, 1-based as in GDL. `cols` is 0 for a one-dimensional array; a two-dimensional one keeps
 * rows of `cols` values each in `data` row by row. A dynamic array (DIM a[]) grows when written past
 * its end; reading past the end gives 0.
 */
export interface GdlArray {
  readonly kind: "array";
  rows: number;
  cols: number;
  data: Value[];
  readonly dynamic: boolean;
}

export interface GdlDict {
  readonly kind: "dict";
  readonly map: Map<string, Value>;
}

export const isArray = (v: Value | undefined): v is GdlArray => typeof v === "object" && v !== null && v.kind === "array";
export const isDict = (v: Value | undefined): v is GdlDict => typeof v === "object" && v !== null && v.kind === "dict";

/** A value as a number: a string that reads as one is that number, anything else 0. */
export function num(v: Value | undefined): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** A value as a string: a number as GDL's STR would give it plainly. */
export function str(v: Value | undefined): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(Math.round(v * 1e6) / 1e6);
  return "";
}

// ---- the coordinate stack -----------------------------------------------------------------------

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

/** A 3×4 affine matrix, row-major: x' = m[0]x + m[1]y + m[2]z + m[3], and so on for y' (m[4..7]) and z' (m[8..11]). */
export type Mat = readonly number[];

export const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** a × b: b applied first, then a. */
export function mul(a: Mat, b: Mat): Mat {
  const r = new Array<number>(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      r[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + (j === 3 ? a[i * 4 + 3] : 0);
    }
  }
  return r;
}

export function apply(m: Mat, p: readonly number[]): Vec3 {
  const z = p[2] ?? 0;
  return [m[0] * p[0] + m[1] * p[1] + m[2] * z + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * z + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * z + m[11]];
}

/** A direction through m: its translation left out. */
export function applyDir(m: Mat, p: readonly number[]): Vec3 {
  const z = p[2] ?? 0;
  return [m[0] * p[0] + m[1] * p[1] + m[2] * z, m[4] * p[0] + m[5] * p[1] + m[6] * z, m[8] * p[0] + m[9] * p[1] + m[10] * z];
}

export function det(m: Mat): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

const rad = (deg: number): number => (deg * Math.PI) / 180;

export const translation = (x: number, y: number, z: number): Mat => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
export const scaling = (x: number, y: number, z: number): Mat => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
export function rotationX(deg: number): Mat {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0];
}
export function rotationY(deg: number): Mat {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0];
}
export function rotationZ(deg: number): Mat {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0];
}
/** ROT x, y, z, alpha: about the axis (x, y, z) through the origin, anticlockwise looking down it */
export function rotationAxis(x: number, y: number, z: number, deg: number): Mat {
  const l = Math.hypot(x, y, z) || 1;
  const [u, v, w] = [x / l, y / l, z / l];
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg)), t = 1 - c;
  return [t * u * u + c, t * u * v - s * w, t * u * w + s * v, 0, t * u * v + s * w, t * v * v + c, t * v * w - s * u, 0, t * u * w - s * v, t * v * w + s * u, t * w * w + c, 0];
}

/**
 * The transformations in effect: each ADD, ROT, MUL, XFORM (and ADD2, ROT2, MUL2) pushes one, which
 * applies before those pushed earlier, so ADDX 1 after ROTZ 90 moves along the turned x axis. DEL n
 * pops the last n; DEL TOP pops back to where the running script (or macro) began, which `base` marks.
 */
export class Space {
  private readonly stack: Mat[] = [];
  private readonly products: Mat[] = [];
  /** where the running script's own transformations start (a macro starts above its caller's) */
  base = 0;

  constructor(private readonly root: Mat = IDENTITY) {}

  /** the product of everything pushed: local coordinates to the part's */
  get current(): Mat {
    return this.products.length ? this.products[this.products.length - 1] : this.root;
  }

  push(m: Mat): void {
    this.stack.push(m);
    this.products.push(mul(this.current, m));
  }

  /** DEL n; DEL n, begin (from the begin-th, 1-based, counted from the bottom of the running script) */
  del(n = 1, begin?: number): void {
    // NaN removes none (a NaN length throws in JavaScript); an absurd count is capped by the stack
    const count = Number.isNaN(n) ? 0 : Math.max(0, Math.min(Math.round(n), this.stack.length - this.base));
    if (begin === undefined) {
      this.stack.length -= count;
      this.products.length -= count;
      return;
    }
    // begin counts from 1 at the running script's first push; NaN is the first, and a begin past the stack's end
    // removes none (it used to grow `products` with holes, or splice from 0)
    const first = Number.isNaN(begin) ? 0 : Math.max(0, Math.round(begin) - 1);
    const from = this.base + Math.min(first, this.stack.length - this.base);
    this.stack.splice(from, count);
    this.rebuild(from);
  }

  delTop(): void {
    this.stack.length = this.base;
    this.products.length = this.base;
  }

  /** NTR(): how many the running script has pushed */
  ntr(): number {
    return this.stack.length - this.base;
  }

  /** the depth now, to come back to with restore (a macro's caller keeps its own) */
  depth(): number {
    return this.stack.length;
  }

  restore(depth: number): void {
    this.stack.length = Math.min(this.stack.length, depth);
    this.products.length = this.stack.length;
  }

  /** the whole stack as it stands, to put back with reset (a group's definition doesn't change the script's) */
  snapshot(): { stack: Mat[]; products: Mat[] } {
    return { stack: this.stack.slice(), products: this.products.slice() };
  }

  reset(s: { stack: readonly Mat[]; products: readonly Mat[] }): void {
    this.stack.splice(0, this.stack.length, ...s.stack);
    this.products.splice(0, this.products.length, ...s.products);
  }

  private rebuild(from: number): void {
    this.products.length = from;
    for (let i = from; i < this.stack.length; i++) this.products.push(mul(i ? this.products[i - 1] : this.root, this.stack[i]));
  }
}

// ---- the drawing state ---------------------------------------------------------------------------

/** What a body or a line is drawn with: GDL's current settings, which commands change. */
export interface DrawState {
  pen: number;
  /** a material (surface) attribute index; a name given by name is looked up by the host's `materialIndex` */
  material: number;
  lineType: number;
  fill: number;
  /** RESOL n: n segments to a full circle; TOLER d and RADIUS r1, r2 change how arcs are divided instead */
  resol: number;
  toler: number | null;
  radius: { min: number; max: number } | null;
  /** MODEL SOLID / SURFACE / WIRE */
  model: "solid" | "surface" | "wire";
  shadow: boolean;
  /** SET STYLE name, for TEXT2 */
  style: string;
}

export const defaultState = (): DrawState => ({ pen: 1, material: 0, lineType: 1, fill: 0, resol: 36, toler: null, radius: null, model: "solid", shadow: true, style: "" });

/** How many segments an arc of `angle` degrees and `radius` metres is divided into, as RESOL, TOLER or RADIUS say. */
export function arcSegments(state: DrawState, radius: number, angle: number): number {
  const turn = Math.abs(angle) / 360;
  let n: number;
  if (state.toler !== null && state.toler > 0 && radius > state.toler) n = Math.PI / Math.acos(1 - state.toler / radius);
  else if (state.radius) n = radius <= state.radius.min ? 6 : radius >= state.radius.max ? 36 : 6 + (30 * (radius - state.radius.min)) / (state.radius.max - state.radius.min);
  else n = Math.max(3, state.resol);
  const count = Math.max(1, Math.ceil(n * turn));
  // An infinite count (an infinite radius with TOLER, or an infinite RESOL) is no arc to divide: one segment. The loops
  // over the segments would otherwise never end. A finite count past MAX_ARC_SEGMENTS (a huge RESOL, or an arc of
  // millions of degrees) is cut to it: no drawing has an arc of that many segments, and the points would run out of memory.
  if (count === Infinity) return 1;
  return Math.min(count, MAX_ARC_SEGMENTS);
}

/** The most segments one arc is divided into (see arcSegments). */
export const MAX_ARC_SEGMENTS = 1 << 20;

/**
 * The share of a triangulation's quadratic work charged to the budget: a polygon of n corners is charged n² / this,
 * rounded up (whole charges, so the TypeScript and the Rust, which sum them in different orders, count alike). Ear
 * clipping's inner step is far cheaper than an instruction, so a profile of tens of thousands of corners (a few seconds)
 * still draws while one of hundreds of thousands (minutes) is cut short.
 */
export const TRIANGULATE_SHARE = 64;

/**
 * A count cut to what the budget has room for: the least of `n` and the room left at `perUnit` charged each (at least
 * one unit, so a command that has no room left still makes its smallest body; the budget warning follows at the next
 * instruction). A NaN count stays NaN, as Math.min leaves it.
 */
export function fitCount(room: number, n: number, perUnit = 1): number {
  return Math.min(n, Math.max(1, Math.floor(room / Math.max(1, perUnit))));
}

// ---- 3D output -------------------------------------------------------------------------------------

/** A planar face: its corners in order, counter-clockwise seen from outside the body, and its material. */
export interface Face {
  readonly pts: Vec3[];
  readonly material: number;
}

/** A body a 3D command made: faces in the part's coordinates (the coordinate stack already applied). */
export interface Body {
  readonly faces: Face[];
  /** a closed solid (cuts and solid operations may treat it as one) rather than loose surfaces */
  readonly closed: boolean;
}

/** A line a 3D command drew (LIN_, ARC, CIRCLE): its points in the part's coordinates (metres), one after another, and its pen. */
export interface Wire {
  readonly pts: Vec3[];
  readonly pen: number;
}

/**
 * Where 3D commands put their bodies. A command builds its body in local coordinates and calls
 * `body`; this applies the coordinate stack (turning the faces round when it mirrors), then the cuts
 * in effect (cuts.ts sets `cut`), then puts it in the group being defined (GROUP … ENDGROUP) or in
 * the output.
 */
export class Model3 {
  readonly out: Body[] = [];
  /** groups by name; GROUP "x" … ENDGROUP fills one, PLACEGROUP puts one in the output */
  readonly groups = new Map<string, Body[]>();
  /** the groups being defined, innermost last */
  readonly defining: { name: string; bodies: Body[] }[] = [];
  /** set by cuts.ts: what the cuts in effect leave of a body (the body itself when there are none) */
  cut: (body: Body) => Body[] = (b) => [b];
  /** where each LIGHT command stood: the origin under the coordinate stack, in the part's frame (metres). A light draws no body. */
  readonly lights: Vec3[] = [];
  /** the lines drawn in 3D, which bound no body: apart from the bodies, so no cut's solid work or boolean meets them */
  readonly wires: Wire[] = [];
  /** set by cuts.ts: what the cuts in effect leave of a line from a to b, its pieces in order along it */
  cutLine: (a: Vec3, b: Vec3) => [Vec3, Vec3][] = (a, b) => [[a, b]];

  constructor(readonly space: Space) {}

  /**
   * Adds a line through points given in local coordinates, going on from the last one where it starts at its end in the same
   * pen. One drawn while a group is being defined is left out: a group is its bodies here.
   */
  wire(points: readonly (readonly number[])[], pen: number): void {
    if (this.defining.length) return;
    const m = this.space.current;
    const pts = points.map((p) => apply(m, p));
    for (let i = 0; i + 1 < pts.length; i++) {
      for (const [a, b] of this.cutLine(pts[i], pts[i + 1])) {
        const last = this.wires[this.wires.length - 1];
        const end = last?.pts[last.pts.length - 1];
        if (last && end && last.pen === pen && end[0] === a[0] && end[1] === a[1] && end[2] === a[2]) last.pts.push(b);
        else this.wires.push({ pts: [a, b], pen });
      }
    }
  }

  /** Adds a body given in local coordinates. */
  body(faces: readonly { pts: readonly (readonly number[])[]; material: number }[], closed: boolean): void {
    const m = this.space.current;
    const flip = det(m) < 0;
    const placed: Face[] = [];
    for (const f of faces) {
      if (f.pts.length < 3) continue;
      const pts = f.pts.map((p) => apply(m, p));
      if (flip) pts.reverse();
      placed.push({ pts, material: f.material });
    }
    if (placed.length) this.add({ faces: placed, closed });
  }

  /** Adds a body already in the part's coordinates (a placed group, a cut's result). */
  add(body: Body): void {
    for (const b of this.cut(body)) (this.defining.length ? this.defining[this.defining.length - 1].bodies : this.out).push(b);
  }
}

// ---- 2D output -------------------------------------------------------------------------------------

/** What a 2D command drew, in the part's plan coordinates (the coordinate stack already applied). */
export type PlanItem =
  | { readonly k: "line"; readonly a: Vec2; readonly b: Vec2; readonly pen: number; readonly lineType: number }
  /** an arc or a full circle (from 0 to 360) about `c`, anticlockwise from `from` to `to` degrees */
  | { readonly k: "arc"; readonly c: Vec2; readonly r: number; readonly from: number; readonly to: number; readonly pen: number; readonly lineType: number }
  /**
   * A polygon: its contours (the first the outline, the rest holes), each a closed ring of points with
   * arcs already divided; `edges` says per contour which edges are drawn (false where GDL's mask or
   * status hides one); fill is drawn where `fill` is set.
   */
  | {
      readonly k: "poly";
      readonly contours: Vec2[][];
      readonly edges: boolean[][];
      readonly pen: number;
      readonly lineType: number;
      readonly fill: { readonly pattern: number; readonly pen: number; readonly background: number } | null;
    }
  | {
      readonly k: "text";
      readonly at: Vec2;
      readonly text: string;
      readonly angle: number;
      readonly style: string;
      readonly pen: number;
      /** where `at` is on the text, as GDL numbers it: 1–3 top left to right, 4–6 middle, 7–9 bottom (from its style or text block) */
      readonly anchor?: number;
      /** its height in mm on paper, from its style */
      readonly size?: number;
    };

/** Where 2D commands put what they draw; `space` maps their local coordinates to the plan's. */
/** The text blocks a part's TEXTBLOCK commands defined, by upper-case name: their size in mm on paper (REQUEST TEXTBLOCK_INFO). */
export const textBlockSizes = new WeakMap<Plan2, Map<string, { readonly width: number; readonly height: number }>>();

export class Plan2 {
  readonly out: PlanItem[] = [];
  constructor(readonly space: Space) {}

  /** a point given in local coordinates, in the plan's */
  at(x: number, y: number): Vec2 {
    const p = apply(this.space.current, [x, y, 0]);
    return [p[0], p[1]];
  }

  /** how much the current transformation turns, in degrees, and whether it mirrors (for arcs and texts) */
  turn(): { angle: number; mirrored: boolean; scale: number } {
    const m = this.space.current;
    return { angle: (Math.atan2(m[4], m[0]) * 180) / Math.PI, mirrored: m[0] * m[5] - m[1] * m[4] < 0, scale: Math.hypot(m[0], m[4]) };
  }
}

// ---- running a script ------------------------------------------------------------------------------

/** A material a part's scripts define (DEFINE MATERIAL): its surface colour (0..1 each), its transparency (0..1), and whether a texture paints it, one whose alpha cuts it out. */
export interface DefinedMaterial {
  readonly rgb: readonly [number, number, number];
  readonly transparency: number;
  readonly textured: boolean;
  readonly cutOut: boolean;
  /** the picture that paints it, where its texture names one that can be found (DefinedPicture) */
  readonly picture?: DefinedPicture;
}

/**
 * A picture a script's texture shows. `key` is a file's name in the library, or for a picture packed in the library part
 * itself, given by its number, "<the part's file name>#<number>". One copy of it is `width` × `height` metres.
 */
export interface DefinedPicture {
  readonly key: string;
  readonly width: number;
  readonly height: number;
}

/**
 * The materials and textures a part's scripts define (macros' too), by name. Their indices lie above
 * any attribute index (from BASE), so a face's material says whether it is the project's surface or
 * one of these.
 */
export class PartMaterials {
  static readonly BASE = 1_000_000;
  private readonly list: DefinedMaterial[] = [];
  private readonly names = new Map<string, number>();
  private readonly textures = new Map<string, { index: number; mask: number }>();
  private readonly masks: number[] = [];
  private readonly pictures: (DefinedPicture | undefined)[] = [];
  /** how many macros deep the running script is: a picture's number is one of the running file's own, known for the part's */
  macros = 0;

  /** `file` is the library part's file name, whose own pictures its scripts give by number */
  constructor(readonly file = "") {}

  /** The materials of a run the module made (its defined materials in their order, from BASE), for get: no names or textures, which a finished run doesn't read. */
  static fromDefined(list: readonly DefinedMaterial[]): PartMaterials {
    const m = new PartMaterials();
    m.list.push(...list);
    return m;
  }

  define(name: string, m: DefinedMaterial): number {
    const index = PartMaterials.BASE + this.list.length;
    this.list.push(m);
    this.names.set(name.trim().toLowerCase(), index);
    return index;
  }
  index(name: string): number | undefined {
    return this.names.get(name.trim().toLowerCase());
  }
  get(index: number): DefinedMaterial | undefined {
    return index >= PartMaterials.BASE ? this.list[index - PartMaterials.BASE] : undefined;
  }
  /** DEFINE TEXTURE: its index (from 1) and its mask (bit 1: its picture's alpha cuts it out) */
  defineTexture(name: string, mask: number, picture?: DefinedPicture): number {
    const index = this.masks.length + 1;
    this.masks.push(mask);
    this.pictures.push(picture);
    this.textures.set(name.trim().toLowerCase(), { index, mask });
    return index;
  }
  textureIndex(name: string): number | undefined {
    return this.textures.get(name.trim().toLowerCase())?.index;
  }
  textureMask(index: number): number | undefined {
    return this.masks[index - 1];
  }
  texturePicture(index: number): DefinedPicture | undefined {
    return this.pictures[index - 1];
  }
}

/** Which script is running: the master script runs before each of the others. */
export type ScriptKind = "master" | "2d" | "3d" | "parameter";

/**
 * What a command sees of the running script. The interpreter makes it; commands read their
 * arguments through it.
 */
export interface Runtime {
  readonly script: ScriptKind;
  readonly space: Space;
  readonly model: Model3;
  readonly plan: Plan2;
  readonly state: DrawState;
  /** the materials and textures the part's scripts define */
  readonly materials: PartMaterials;
  /** evaluates an argument */
  value(e: Expr): Value;
  /** an argument as a number / a string */
  number(e: Expr): number;
  string(e: Expr): string;
  /**
   * The arguments from `from` on as numbers, with any array argument spread into its values (GDL lets
   * an array stand for the list of its elements: PRISM_ n, h, arr). A command reads its coordinate
   * list with this.
   */
  numbers(args: readonly Expr[], from?: number): number[];
  /** a bare word argument's name (SOLID in MODEL SOLID), or null when it is an expression */
  keyword(e: Expr): string | null;
  /** whether an argument names a key, element or variable that is there (HASKEY) */
  has?(e: Expr): boolean;
  /** stores into a variable, an array element or a dictionary member */
  assign(target: LValue, v: Value): void;
  /** the PUT/GET buffer (PUT, GET(n), USE(n), NSP) */
  readonly buffer: Value[];
  /** a material, fill, line type or style given by name, as an attribute index (0 when unknown) */
  /**
   * An attribute's index by its name; "buildingMaterialSurface" takes a building material's name or
   * index and gives the surface it is drawn in (what BUILDING_MATERIAL sets). 0 when there is none.
   */
  attributeIndex(kind: "material" | "texture" | "fill" | "lineType" | "pen" | "style" | "profile" | "buildingMaterial" | "buildingMaterialSurface", name: string): number;
  /** something the interpreter didn't do (an unknown command, a bad argument): counted, not thrown */
  warn(what: string): void;
  /**
   * Charges the budget for arc points made: the segments an arc is divided into (arcSegments' count).
   * A count that is not finite charges nothing.
   */
  spend(n: number): void;
  /**
   * The budget left: instructions the run has yet to spend. A command that makes points or faces caps its counts by it
   * (fitCount) before it makes them, so a script past its budget gets a body cut short, never an out-of-memory.
   */
  room(): number;
  /** the running part's binary 3D model, for BINARY (absent or null when it has none) */
  readonly binary?: () => Binary3d | null;
}

/** A command: reads its arguments through the runtime and draws or changes state. */
export type Command = (rt: Runtime, args: readonly Expr[]) => void;

const commands = new Map<string, Command>();

/** Adds commands by name (upper-case, with any {n} suffix: "PRISM_", "CUTPLANE{2}"). A module calls it once when loaded. */
export function registerCommands(table: Record<string, Command>): void {
  for (const [name, fn] of Object.entries(table)) commands.set(name.toUpperCase(), fn);
}

export function commandOf(name: string): Command | undefined {
  return commands.get(name);
}

/** Every registered command's name, upper case, in registration order (the Rust port's list: gdl/ts_commands.rs). */
export function commandNames(): string[] {
  return [...commands.keys()];
}
