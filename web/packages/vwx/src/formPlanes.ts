// The plane each 2D object lies in, and what the objects that hold others hold.
//
// Every record's i32 at +0x32 is its plane (measured on 389 files Vectorworks 2020 to 2027 saved): 0 the Screen Plane,
// a layer's own name index (+0x1a of the layer) its Layer Plane, -1 the ground of the extrude or sweep whose profile it is,
// and -2147483648 + n another plane. A 2D object on a design layer lies in that layer's, one on a sheet layer or in a symbol
// or plug-in object has 0, and so has a 3D object. A record says what the objects in it are, too: 2D alone, 3D alone or
// both, with their bounds in 3D. A plug-in object is drawn flat on the screen in a 3D view by what this says.
//
// Rodeo wrote 0 for all of these, so everything it drew lay on the Screen Plane (December 2026). A file Vectorworks saved
// can hold objects on the Screen Plane, which are left there: Rodeo's own records are told from Vectorworks' by their GUIDs
// (maker, formParts.ts).

import { f64, i32, setF64, setI32, u16 } from "./bytes.ts";
import { drawnHere } from "./formOpenings.ts";
import { type Form, type FormNode, typeOf } from "./formTree.ts";
import { BOX_3D, maker, MAX, real, rectOf, union } from "./formParts.ts";
import { layerKindAt } from "./model.ts";

const NAME = 0x1a;
const PLANE = 0x32;
const LAYER = 31;
const GROUP = 11;
const INSTANCE = 15;
const DEFINITION = 16;
const DIMENSION = 63;
const PLUGIN = 86;
const MESH = 40;
const LOCUS_3D = 9;
/** a 3D locus's point */
const POINT = 0x66;
const POLYGON_3D = 25;
const DESIGN = 1;

export const SCREEN_PLANE = 0;
export const GROUND_PLANE = -1;

/** what a container's objects are, and the same of a symbol definition (+0xcd) or plug-in object (+0x155) as its record says it */
const FLAT = 1;
const SOLID = 2;
const HOLDS_AT: Readonly<Record<number, number>> = { [DEFINITION]: 0xcd, [PLUGIN]: 0x155 };
const HOLDS = [0, 0, 1, 2] as const;

/** Objects drawn in a plane: line, rectangle, oval, polygon, arc, text, rounded rectangle, image, locus, polyline, dimension. */
const FLAT_TYPES: ReadonlySet<number> = new Set([2, 3, 4, 5, 6, 10, 13, 14, 17, 18, 21, 56, DIMENSION]);
/** 3D locus, extrudes, sweep, meshes, wall, roof and slab, solids, NURBS. A light isn't one: genuine groups of lights have no bounds in 3D. */
const SOLID_TYPES: ReadonlySet<number> = new Set([LOCUS_3D, 24, POLYGON_3D, 34, 38, MESH, 68, 71, 83, 84, 95, 111, 113]);
/** what a 2D object is the profile of */
const PROFILED: ReadonlySet<number> = new Set([24, 34, 38]);

/** objects whose records say their bounds in 3D, highs then lows, and where their frame is in those that have one the bounds are in: three rows and an offset */
const BOXED: ReadonlySet<number> = new Set([24, POLYGON_3D, 34, 38, MESH, 84, PLUGIN]);
const FRAMES: Readonly<Record<number, number>> = { 24: 0xcc, 34: 0xcc, 38: 0xcc, [PLUGIN]: 0xf0, [INSTANCE]: 0x96 };

const planeOf = (d: Uint8Array): number => i32(d, PLANE);
function setPlane(n: FormNode, plane: number): void {
  if (planeOf(n.data) === plane) return;
  n.data = n.data.slice();
  setI32(n.data, PLANE, plane);
}

/** What each symbol definition and container holds, 2D objects, 3D ones or both. */
export class Contents {
  private readonly definitions = new Map<number, FormNode>();
  private readonly open = new Set<FormNode>();

  constructor(form: Form) {
    const find = (nodes: readonly FormNode[]): void => {
      for (const n of nodes) {
        if (typeOf(n.data) === DEFINITION) this.definitions.set(u16(n.data, NAME), n);
        else find(n.members);
      }
    };
    find(form.document);
  }

  private definitionOf(d: Uint8Array): FormNode | null {
    return this.definitions.get(u16(d, 0x8e)) ?? null;
  }

  holds(nodes: readonly FormNode[]): number {
    let k = 0;
    for (const n of nodes) {
      const type = typeOf(n.data);
      if (SOLID_TYPES.has(type)) k |= SOLID;
      else if (FLAT_TYPES.has(type)) k |= FLAT;
      else if (type === GROUP || type === PLUGIN) k |= this.holds(n.members);
      else if (type === INSTANCE) k |= this.within(this.definitionOf(n.data), (def) => this.holds(def.members), 0);
      if (k === (FLAT | SOLID)) break;
    }
    return k;
  }

  /** The bounds in 3D of `nodes`' 3D objects, lows then highs, of those that say theirs; null when none does. */
  box(nodes: readonly FormNode[]): number[] | null {
    const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const n of nodes) {
      const type = typeOf(n.data);
      const frame = FRAMES[type];
      const own =
        type === GROUP ? this.box(n.members) : type === INSTANCE ? this.within(this.definitionOf(n.data), (def) => this.box(def.members), null) : type === LOCUS_3D ? pointIn(n.data) : BOXED.has(type) ? boxIn(n.data) : null;
      const box = own && frame ? framed(own, n.data, frame) : own;
      if (!box) continue;
      for (let k = 0; k < 3; k++) {
        out[k] = Math.min(out[k], box[k]);
        out[k + 3] = Math.max(out[k + 3], box[k + 3]);
      }
    }
    return Number.isFinite(out[0]) ? out : null;
  }

  private within<T>(def: FormNode | null, read: (def: FormNode) => T, none: T): T {
    if (!def || this.open.has(def)) return none;
    this.open.add(def);
    const out = read(def);
    this.open.delete(def);
    return out;
  }
}

/** The box of a 3D locus: its point, twice. */
function pointIn(d: Uint8Array): number[] | null {
  const p = [0, 1, 2].map((i) => f64(d, POINT + 8 * i));
  return p.every(real) ? [...p, ...p] : null;
}

/** A 3D object's own box, lows then highs. */
function boxIn(d: Uint8Array): number[] | null {
  if (d.length < BOX_3D + 48) return null;
  const v = [0, 1, 2, 3, 4, 5].map((i) => f64(d, BOX_3D + 8 * i));
  return v.every(real) && v[0] >= v[3] && v[1] >= v[4] && v[2] >= v[5] ? [v[3], v[4], v[5], v[0], v[1], v[2]] : null;
}

/** The box round `box` as the frame at `at` of its record places it. */
function framed(box: readonly number[], d: Uint8Array, at: number): number[] {
  const m = Array.from({ length: 12 }, (_, i) => f64(d, at + 8 * i));
  if (!m.every(real)) return box.slice();
  const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) {
    const p = [box[c & 1 ? 3 : 0], box[c & 2 ? 4 : 1], box[c & 4 ? 5 : 2]];
    for (let k = 0; k < 3; k++) {
      const v = p[0] * m[k] + p[1] * m[3 + k] + p[2] * m[6 + k] + m[9 + k];
      out[k] = Math.min(out[k], v);
      out[k + 3] = Math.max(out[k + 3], v);
    }
  }
  return out;
}

const noBox = (d: Uint8Array): boolean => d.length >= BOX_3D + 48 && f64(d, BOX_3D) === -MAX;

/** Whether a record that says what it holds says it of something else: 3D objects of a plug-in object said to have none. */
const saysFlat = (d: Uint8Array, holds: number): boolean => (holds & SOLID) !== 0 && d[HOLDS_AT[typeOf(d)]] === 0;

/** The box of a plug-in object's drawing in its own frame: from 2023 on, in all 13,145 here that draw something in 2D but two, and in none that don't. */
const OWN_BOX = 0xcc;
const OWN_BOX_YEAR = 2023;
const lacksOwnBox = (n: FormNode): boolean => n.data.length >= OWN_BOX + 32 && f64(n.data, OWN_BOX) === -MAX && drawnHere(n);
function writeOwnBox(n: FormNode): void {
  const [left, top, right, bottom] = union(n.members.map((m) => rectOf(m.data)));
  if (![left, top, right, bottom].every(real)) return;
  n.data = n.data.slice();
  [top, left, bottom, right].forEach((v, i) => setF64(n.data, OWN_BOX + 8 * i, v));
}

/** Has the records of plug-in objects, symbols and groups say what is in them, and where in 3D it is. */
function settleContents(nodes: readonly FormNode[], contents: Contents, year: number): void {
  for (const n of nodes) {
    const type = typeOf(n.data);
    if (n.members.length) settleContents(n.members, contents, year);
    if (n.aux.length) settleContents(n.aux, contents, year);
    if (type !== PLUGIN && type !== GROUP && type !== DEFINITION) continue;
    if (type === PLUGIN && year >= OWN_BOX_YEAR && lacksOwnBox(n) && contents.holds(n.members) & FLAT) writeOwnBox(n);
    if (!noBox(n.data) || (type !== PLUGIN && maker(n.data) !== "rodeo")) continue;
    const holds = contents.holds(n.members);
    if (!(holds & SOLID)) continue;
    const box = contents.box(n.members);
    n.data = n.data.slice();
    const at = HOLDS_AT[type];
    if (at !== undefined && saysFlat(n.data, holds)) n.data[at] = HOLDS[holds];
    if (box) [box[3], box[4], box[5], box[0], box[1], box[2]].forEach((v, i) => setF64(n.data, BOX_3D + 8 * i, v));
  }
}

/** The layer plane of `layer`'s own 2D objects: none on a sheet layer. */
const planeOfLayer = (layer: FormNode): number => (layer.data[layerKindAt(layer.data)] === DESIGN ? u16(layer.data, NAME) : SCREEN_PLANE);

/** Which of the drawing's records Rodeo made. Groups and symbols whose GUIDs don't tell aren't taken for its own: Vectorworks' own have planes of more than one kind. */
function madeHere(form: Form): (d: Uint8Array) => boolean {
  const flat = { rodeo: 0, vectorworks: 0, either: 0, neither: 0 };
  const count = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      if (FLAT_TYPES.has(typeOf(n.data)) && planeOf(n.data) === SCREEN_PLANE) flat[maker(n.data)]++;
      if (typeOf(n.data) === GROUP) count(n.members);
    }
  };
  for (const layer of form.layers) if (typeOf(layer.data) === LAYER && planeOfLayer(layer) > 0) count(layer.members);
  // a drawing from before 2018 has GUIDs of no version, one in 64 of which looks like Rodeo's by chance
  const rodeo = flat.neither === 0 || flat.rodeo > flat.neither / 8;
  // and one in 16 of anyone's looks like both: Rodeo's, where Vectorworks left nothing on the Screen Plane
  const either = rodeo && flat.vectorworks === 0 && flat.neither === 0;
  return (d) => {
    const who = maker(d);
    return who === "rodeo" ? rodeo : who === "either" && either && typeOf(d) !== GROUP && typeOf(d) !== INSTANCE;
  };
}

/** Puts what Rodeo drew, or moved to another layer, in the plane of the layer it is on. */
export function settlePlanes(form: Form, year: number): void {
  const contents = new Contents(form);
  settleContents(form.document, contents, year);
  settleContents(form.layers, contents, year);
  const ours = madeHere(form);

  /** objects on a layer whose plane is `own`, or in a group or dimension on it */
  const onLayer = (nodes: readonly FormNode[], own: number, inDimension: boolean): void => {
    for (const n of nodes) {
      const type = typeOf(n.data);
      const plane = planeOf(n.data);
      const group = type === GROUP;
      if (FLAT_TYPES.has(type) || group || type === INSTANCE || type === PLUGIN) {
        const flat = FLAT_TYPES.has(type) || (group ? !inDimension && contents.holds(n.members) === FLAT : type === INSTANCE ? contents.holds([n]) === FLAT : n.data[HOLDS_AT[PLUGIN]] === 0);
        const wants = flat ? own : SCREEN_PLANE;
        // another layer's, where a group's in a genuine file may be too; or one Rodeo left as the object was made
        if ((plane > 0 && plane !== own && !group) || ((plane >= GROUND_PLANE && plane !== wants) && ours(n.data))) setPlane(n, wants);
      }
      if (group || type === DIMENSION) onLayer(n.members, own, type === DIMENSION);
      else inObject(n, false);
    }
  };
  /** what an object holds: the profile of an extrude on its ground, and nothing in a layer's plane */
  const inObject = (n: FormNode, inPlugin: boolean): void => {
    const type = typeOf(n.data);
    const profiled = PROFILED.has(type);
    for (const m of n.members) {
      const plane = planeOf(m.data);
      if (FLAT_TYPES.has(typeOf(m.data)) && (plane > 0 || (profiled && !inPlugin && plane === SCREEN_PLANE && ours(m.data)))) setPlane(m, profiled && !inPlugin ? GROUND_PLANE : SCREEN_PLANE);
      inObject(m, inPlugin || type === PLUGIN);
    }
  };
  for (const layer of form.layers) if (typeOf(layer.data) === LAYER) onLayer(layer.members, planeOfLayer(layer), false);
  for (const n of form.document) inObject(n, false);
}

/** What is wrong with the planes of a drawing's objects, and with what the ones that hold others say of them. */
export function planeFaults(form: Form): string[] {
  const out = new Set<string>();
  const contents = new Contents(form);
  const ours = madeHere(form);
  const onLayer = (nodes: readonly FormNode[], own: number): void => {
    for (const n of nodes) {
      const type = typeOf(n.data);
      const plane = planeOf(n.data);
      if (plane > 0 && plane !== own && type !== GROUP) out.add(`an object of type ${type} lies in the plane of a layer it isn't on`);
      if (FLAT_TYPES.has(type) && own > 0 && plane === SCREEN_PLANE && ours(n.data)) out.add(`an object of type ${type} lies on the Screen Plane`);
      if (type === GROUP || type === DIMENSION) onLayer(n.members, own);
    }
  };
  for (const layer of form.layers) if (typeOf(layer.data) === LAYER) onLayer(layer.members, planeOfLayer(layer));
  const each = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      if (typeOf(n.data) === PLUGIN && contents.holds(n.members) & SOLID && (noBox(n.data) || saysFlat(n.data, SOLID))) out.add("a plug-in object with 3D objects says it has none");
      each(n.aux);
      each(n.members);
    }
  };
  each(form.document);
  each(form.layers);
  return [...out];
}
