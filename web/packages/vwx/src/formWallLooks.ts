// How the walls Rodeo made look, as Vectorworks keeps it: the wall's own fill, each layer's name, and the texture of the whole,
// of its two sides and of each layer.
//
// Rodeo draws a wall by the polygons and solids in it, and leaves the wall's own record without a fill, which Vectorworks shows
// as a wall of none. In every wall Vectorworks saved whose layers are filled by the wall and not by class, the wall has a fill
// too. Its texture settings ("ttwr") have parts 3, 7 and 8 for the whole, the left and the right side, then one from 14 on
// for each layer, 0 where the layer has none; those of a layer's solid have the same parts, 3, 7 and 8 saying −5, −4 and −3
// (the wall's own) or the layer's texture. Rodeo wrote part 3 alone, so Vectorworks had no layer to colour (FORMAT.md §7).

import { addTableColors, readColorTable } from "./attrs.ts";
import { f64, i16, i32, setI32, setU16, setU32, u16 } from "./bytes.ts";
import { constant, DICTIONARY, maker } from "./formParts.ts";
import { type Form, type FormNode, tagOf, typeOf } from "./formTree.ts";
import { DEFAULT_COLOR } from "./model3d.ts";
import { readFormat, readValues, RECORD, RECORD_FORMAT, recordFormat } from "./params.ts";
import { Rec } from "./records.ts";
import { type NewPart, newTextureDict, OVERALL, readTextureParts, tailValues, TEXTURE_BY_CLASS } from "./texmap.ts";

const POLYGON = 5;
const WALL = 68;
const LAYERS = 69;
const SOLID = 84;

const HEAD = 0x50;
const NAME = 0x1a;
const FILL_COLOURS = 0x56;
const FILL = 0x64;
/** 1 on a wall drawn by its layers, 0 on one drawn whole: so on every wall of more than one layer in files of 2022 to 2027 (51) */
const BY_LAYER = 0x10a;
const BY_LAYER_YEAR = 2022;
/** which piece of a wall's plan a polygon is */
const PIECE = 0x63;
const WHOLE = 6;
const OF_LAYER = 1;

/** the layers (69) of 2026 and 2027: blocks from here, each with its name (63 letters and a zero), its edges and its texture */
const BLOCKS_YEAR = 2026;
const BLOCKS = 0x52;
const BLOCK = 296;
const NAME_LETTERS = 63;
const LEFT = 0x9a;
const RIGHT = 0xa2;
const BLOCK_TEXTURE = 0x124;

const [LEFT_SIDE, RIGHT_SIDE, FIRST_LAYER] = [7, 8, 14];
/** in a layer's solid: the wall's own texture, of the whole, its left and its right */
const [WALLS, WALLS_LEFT, WALLS_RIGHT] = [-5, -4, -3];
/** key 4 of a part as Vectorworks starts one: placed, and (the first layer's) not yet */
export const PLACED = 0xcd;
export const UNPLACED = 0x4c;

/** What a wall of layers says of itself in Rodeo (web/src/features/building/wallTypes.ts). */
const WALL_RECORD = "Rodeo Wall";

interface WallParts {
  readonly wall: FormNode;
  readonly layers: FormNode;
  readonly count: number;
  readonly wholes: readonly FormNode[];
  /** each layer's plan and solids */
  readonly plans: readonly (readonly FormNode[])[];
  readonly solids: readonly (readonly FormNode[])[];
}

/** Which layer a piece of a wall is of (its "dcep" record). */
function layerOf(n: FormNode): number {
  const at = n.aux.find((a) => typeOf(a.data) === DICTIONARY && tagOf(a.data) === "dcep");
  return at && at.data.length >= HEAD + 38 ? i32(at.data, HEAD + 34) : NaN;
}

const looks = (n: FormNode): FormNode | undefined => n.aux.find((a) => typeOf(a.data) === DICTIONARY && tagOf(a.data) === "ttwr");

function partsOf(wall: FormNode): WallParts | null {
  if (typeOf(wall.data) !== WALL) return null;
  const layers = wall.aux.find((a) => typeOf(a.data) === LAYERS);
  const count = layers ? u16(layers.data, HEAD) : 0;
  if (!layers || !count) return null;
  const of = (type: number, i: number): FormNode[] => wall.members.filter((m) => typeOf(m.data) === type && (type !== POLYGON || m.data[PIECE] === OF_LAYER) && layerOf(m) === i);
  const each = Array.from({ length: count }, (_, i) => i);
  return {
    wall,
    layers,
    count,
    wholes: wall.members.filter((m) => typeOf(m.data) === POLYGON && m.data[PIECE] === WHOLE),
    plans: each.map((i) => of(POLYGON, i)),
    solids: each.map((i) => of(SOLID, i)),
  };
}

/** Whether Rodeo made the wall and all that is drawn of it: one of its own GUIDs in 16 could be either's making. */
const ours = (w: WallParts): boolean => [w.wall, ...w.wholes, ...w.plans.flat(), ...w.solids.flat()].every((n) => ["rodeo", "either"].includes(maker(n.data)));

const change = (n: FormNode, f: (d: Uint8Array) => void): void => {
  n.data = n.data.slice();
  f(n.data);
};
const fillOf = (n: FormNode | undefined): number => (n ? i16(n.data, FILL) : 0);

/** The index of `colour` in the drawing's table, put there when it isn't. */
export function colourIndex(form: Form, colour: string): number | null {
  const table = form.document.find((n) => typeOf(n.data) === DICTIONARY && tagOf(n.data) === "NDCD");
  if (!table) return null;
  const at = readColorTable([new Rec(table.data)]).indexOf(colour);
  if (at >= 0) return at;
  const added = addTableColors(table.data, [colour]);
  if (!added) return null;
  table.data = added.data;
  return added.indices[0];
}

/**
 * Gives a wall with none the fill it is drawn with: its layer's when it has one alone, else plain, for its layers to lie on. A
 * layer's solid with none gets the colour Rodeo shows such a solid in.
 */
function settleFill({ wall, count, wholes, plans, solids }: WallParts, bare: () => number | null): void {
  const first = plans.flat().find((p) => fillOf(p));
  if (!fillOf(wall) && first) {
    change(wall, (d) => {
      setI32(d, FILL, count === 1 ? fillOf(first) : 1);
      if (count === 1) d.set(first.data.subarray(FILL_COLOURS, FILL_COLOURS + 4), FILL_COLOURS);
    });
  }
  // the whole's outline is the wall's
  const look = wall.data;
  for (const n of wholes) {
    if (n.data.subarray(FILL_COLOURS, FILL_COLOURS + 4).every((b, i) => b === look[FILL_COLOURS + i]) && fillOf(n) === fillOf(wall)) continue;
    change(n, (d) => {
      d.set(look.subarray(FILL_COLOURS, FILL_COLOURS + 4), FILL_COLOURS);
      setI32(d, FILL, fillOf(wall));
    });
  }
  solids.forEach((of, i) => {
    const fill = fillOf(plans[i][0]);
    for (const n of of) {
      const colour = !fillOf(n) && fill ? bare() : null;
      if (colour === null) continue;
      change(n, (d) => {
        setU16(d, FILL_COLOURS, colour);
        setU16(d, FILL_COLOURS + 2, colour);
        setI32(d, FILL, 1);
      });
    }
  });
}

/** The texture settings `had`, with the parts of `want` it hasn't. */
export function withParts(had: Uint8Array | undefined, type: number, want: readonly NewPart[]): FormNode {
  const now = had ? readTextureParts(had, type) : [];
  const flag = (p: (typeof now)[number]): number =>
    [p.initialized, p.flip, p.repeatH, p.repeatV, p.longestEdge, p.worldZ, p.mapType === "autoPlane", p.worldOrigin].reduce((sum, on, bit) => sum | (on ? 1 << bit : 0), 0);
  const rows = want.map((w) => {
    const p = now.find((q) => q.part === w.part);
    // a part that was never told anything is as Vectorworks starts one
    const kept = p && (p.texture > 0 || p.initialized);
    return kept ? { part: { part: p.part, texture: p.texture, flag: flag(p), mapping: p.mapping }, place: [p.offsetU, p.offsetV, p.scale, p.scale, (p.rotation * Math.PI) / 180, p.radius], axes: [...p.axes, ...p.origin] } : { part: w };
  });
  const none = [0, 0, 1, 1, 0, 1000];
  const still = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  return constant(
    newTextureDict(
      rows.map((r) => r.part),
      had ? tailValues(had) : [0],
      rows.map((r) => r.place ?? none),
      rows.map((r) => r.axes ?? still),
    ),
  );
}

function settleTextures(w: WallParts, year: number): void {
  const textures = w.solids.map((of) => {
    const dict = of[0] && looks(of[0]);
    return Math.max(0, (dict && readTextureParts(dict.data, SOLID).find((p) => p.part === OVERALL)?.texture) ?? 0);
  });
  const ofLayers = textures.map((texture, i): NewPart => ({ part: FIRST_LAYER + i, texture, flag: i === 0 && !texture ? UNPLACED : PLACED, mapping: 0 }));
  const settle = (n: FormNode, type: number, own: readonly [number, number, number]): void => {
    const dict = looks(n);
    if (dict && readTextureParts(dict.data, type).filter((p) => p.part >= FIRST_LAYER).length === w.count) return;
    const sides = [OVERALL, LEFT_SIDE, RIGHT_SIDE].map((part, i): NewPart => ({ part, texture: own[i], flag: PLACED, mapping: 0 }));
    const next = withParts(dict?.data, type, [...sides, ...ofLayers]);
    n.aux = dict ? n.aux.map((a) => (a === dict ? next : a)) : [...n.aux, next];
  };
  settle(w.wall, WALL, [TEXTURE_BY_CLASS, TEXTURE_BY_CLASS, TEXTURE_BY_CLASS]);
  w.solids.forEach((of, i) => {
    const t = textures[i];
    for (const n of of) settle(n, SOLID, t ? [t, t, t] : [WALLS, WALLS_LEFT, WALLS_RIGHT]);
  });
  if (year < BLOCKS_YEAR || w.layers.data.length !== BLOCKS + BLOCK * w.count + 2) return;
  if (textures.some((t, i) => t && !i32(w.layers.data, BLOCKS + BLOCK * i + BLOCK_TEXTURE)))
    change(w.layers, (d) => textures.forEach((t, i) => t && setU32(d, BLOCKS + BLOCK * i + BLOCK_TEXTURE, t)));
}

/** Has a wall of more than one layer drawn layer by layer, each in its own fill and texture, and not all of it in the wall's. */
function settleByLayer({ wall, count }: WallParts, year: number): void {
  if (year >= BY_LAYER_YEAR && count > 1 && wall.data.length > BY_LAYER && !wall.data[BY_LAYER]) change(wall, (d) => (d[BY_LAYER] = 1));
}

/** The names of a wall's layers from its left, from what Rodeo keeps of its type ("Brick | Brick Red | 102; …", its first on `side`). */
function layerNames(w: WallParts, layers: string, side: string): string[] | null {
  const rows = layers.split(/[;\n]/).flatMap((row) => {
    const [name, material, thickness] = row.split("|").map((c) => c.trim());
    return Number(thickness) > 0 ? [{ name: name || material, thickness: Number(thickness) }] : [];
  });
  if (side === "Right") rows.reverse();
  const at = (i: number, k: number): number => f64(w.layers.data, BLOCKS + BLOCK * i + k);
  return rows.length === w.count && rows.every((r, i) => Math.abs(at(i, LEFT) - at(i, RIGHT) - r.thickness) < 0.01) ? rows.map((r) => r.name) : null;
}

function settleNames(w: WallParts, year: number, types: ReadonlyMap<number, Uint8Array>): void {
  if (year < BLOCKS_YEAR || w.layers.data.length !== BLOCKS + BLOCK * w.count + 2) return;
  const record = w.wall.aux.find((a) => typeOf(a.data) === RECORD && types.has(recordFormat(a.data)));
  const values = record && readValues(record.data, readFormat(types.get(recordFormat(record.data))!));
  if (!values) return;
  const said = (field: string): string => String(values.find((v) => v.name === field)?.value ?? "");
  const names = layerNames(w, said("Layers"), said("Side"));
  if (!names || names.every((_, i) => u16(w.layers.data, BLOCKS + BLOCK * i) !== 0)) return;
  change(w.layers, (d) =>
    names.forEach((name, i) => {
      if (u16(d, BLOCKS + BLOCK * i)) return;
      for (let k = 0; k < Math.min(name.length, NAME_LETTERS); k++) setU16(d, BLOCKS + BLOCK * i + 2 * k, name.charCodeAt(k));
    }),
  );
}

function eachWall(form: Form, f: (w: WallParts) => void): void {
  const visit = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      const w = partsOf(n);
      if (w) f(w);
      visit(n.members);
    }
  };
  visit(form.document);
  visit(form.layers);
}

/** Gives the walls Rodeo made the fill, textures and layers' names Vectorworks keeps of one. */
export function settleWallLooks(form: Form, names: ReadonlyMap<number, string>, year: number): void {
  const types = new Map<number, Uint8Array>();
  const find = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      if (typeOf(n.data) === RECORD_FORMAT && names.get(u16(n.data, NAME)) === WALL_RECORD) types.set(u16(n.data, NAME), n.data);
      find(n.aux);
      find(n.members);
    }
  };
  find(form.document);
  eachWall(form, (w) => {
    if (!ours(w)) return;
    settleFill(w, () => colourIndex(form, DEFAULT_COLOR));
    settleTextures(w, year);
    settleByLayer(w, year);
    settleNames(w, year, types);
  });
}

/** What is wrong with how the drawing's walls look. */
export function wallLookFaults(form: Form, year: number): string[] {
  const out = new Set<string>();
  eachWall(form, (w) => {
    // a wall of one layer may do without; its solid never does
    for (const n of [...(w.count > 1 ? [w.wall] : []), ...w.solids.flat()]) {
      const dict = looks(n);
      if (dict && readTextureParts(dict.data, typeOf(n.data)).filter((p) => p.part >= FIRST_LAYER).length !== w.count) out.add("a wall's textures don't have a part for each of its layers");
    }
    if (year >= BY_LAYER_YEAR && ours(w) && w.count > 1 && w.wall.data[BY_LAYER] !== 1) out.add("a wall of layers is drawn whole");
    // one filled by its class may have none
    if (ours(w) && w.plans.flat().some((p) => fillOf(p)) && [w.wall, ...w.solids.flat()].some((n) => !fillOf(n))) out.add("a wall of filled layers has no fill");
  });
  return [...out];
}
