// A building model as an import hands it to Rodeo, whatever file it came from (Revit through
// rvtBuilding.ts; Archicad and IFC to follow): its storeys, and on them its walls, slabs, openings,
// other objects and 2D drawing, each with its category, type and properties. Lengths are mm, z up,
// heights absolute (a storey's elevation is in them); plan points are { x, y }. app/buildingWrite.ts
// makes a Rodeo drawing of it: a story and design layer per storey, a class per category, a record
// format per property set, and the elements as Rodeo's own objects where Rodeo has them.

import type { Attributes, FillMapping, GradientStop, ImageTextureSpec, NewShape, Pt } from "./types.ts";
// Property and PropertySets live in @rodeo.build/format (format readers give them too).
import type { WallEndCut } from "./wallEnds.ts";
import { flatFaces, type FlatFaces, type Property, type PropertySets } from "@rodeo.build/format";
export type { Property, PropertySets };

export interface BuildingModel {
  /** the project's name, which the new drawing takes */
  name: string;
  /** the units the file was drawn in, so the drawing shows them */
  units: "mm" | "ftin";
  /** lowest first */
  storeys: Storey[];
  categories: Category[];
  materials: Material[];
  /** the pictures materials show as textures (Material.texture.image) */
  textures?: TextureImage[];
  walls: Wall[];
  slabs: Slab[];
  /** doors and windows, in a wall or standing alone */
  openings: Opening[];
  /** everything else with a body: columns, beams, roofs, stairs, furniture, fixtures, ducts... */
  objects: BuildingObject[];
  /** lights the building places (an Archicad lamp, say): each a light object on its storey, with or without a body */
  lights?: BuildingLight[];
  /** 2D drawing on a storey's plan, each shape with its own pen, fill and line type over its class's when given */
  drawing: { storey: number; category: number; shape: NewShape; attrs?: Partial<Attributes>; gradient?: DrawnGradient }[];
  /** rooms (a Revit room, an IFC space): each one a Space object on its storey, with its properties */
  rooms?: Room[];
  /** what was left out, by kind (plural: "stairs without a body"), with how many */
  skipped: Record<string, number>;
  /** what the reader said it approximated or couldn't read */
  notes: string[];
}

/** A 2D shape's gradient fill: its colour stops, laid by `map` (world mm), over the shape's own fill colours. */
export interface DrawnGradient {
  name: string;
  stops: GradientStop[];
  map: FillMapping;
}

export interface Storey {
  name: string;
  /** mm */
  elevation: number;
}

/** What an element is, as its file groups it (a Revit category, an Archicad layer): a class in Rodeo. */
export interface Category {
  name: string;
  /** 0..1 channels; the class's fill when given */
  color?: Rgb;
  /** hidden in the file (an Archicad layer turned off): the class starts hidden */
  hidden?: boolean;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Material {
  name: string;
  color?: Rgb;
  /** 0 opaque .. 1 clear */
  transparency?: number;
  /** the picture it shows: an index into BuildingModel.textures, one copy of it `width` × `height` mm, turned `rotation` degrees */
  texture?: { image: number; width: number; height: number; rotation: number };
}

/** The material a wall's or slab's faces show: its own, else its outside (top) layer's. */
export function faceMaterial(e: Pick<Wall | Slab, "material" | "components">): number | undefined {
  return e.material ?? e.components?.[0]?.material;
}

/** A picture to make a texture of: addImageTexture's image less its size, which each material gives. */
export type TextureImage = Omit<ImageTextureSpec, "size">;

interface Element {
  storey: number;
  category: number;
  /** the element's own name or mark; may be "" */
  name: string;
  /** its type ("Basic Wall: Generic 200mm"); may be "" */
  type: string;
  properties: PropertySets;
  /** a material for the whole element */
  material?: number;
}

/** A layer of a wall or slab, outside (or top) first. */
export interface Component {
  material?: number;
  /** mm */
  thickness: number;
  name?: string;
}

export interface Wall extends Element {
  /** the centreline's ends */
  start: Pt;
  end: Pt;
  /** a curved wall bulges by this much at its middle, to the left of start → end; 0 or absent is straight */
  bulge?: number;
  thickness: number;
  /** absolute z of its foot and its height above that */
  bottom: number;
  height: number;
  components?: Component[];
  /** holes through it its file gives as outlines (an edited elevation profile): x along its line from `start`, y up from its foot */
  cutOuts?: Pt[][];
  /** its start and end as the walls it meets there cut them (wallEnds.ts); square when left out */
  ends?: [WallEndCut[], WallEndCut[]];
}

export interface Slab extends Element {
  /** its outline in plan, counter-clockwise or not */
  outline: Pt[];
  /** holes through it */
  holes?: Pt[][];
  /** absolute z of its underside */
  bottom: number;
  thickness: number;
  components?: Component[];
  /** the materials its edges and its underside show, where they aren't its top's (faceMaterial) */
  sides?: number;
  underside?: number;
}

/** A body: its faces flat (x, y, z corner triples in mm, absolute z; `xyz` and `starts` as format's FlatFaces). */
export interface Body extends FlatFaces {
  color?: Rgb;
  /** how much of what is behind it is hidden, 0..100 (glass is less than 100); solid when left out */
  opacity?: number;
  /** only the box round the element: its own shape wasn't read, so it is drawn see-through */
  box?: boolean;
  /** the material it is drawn in, when it has one (its picture, where the material has a texture) */
  material?: number;
  /** a picture of its own by the reader's key, one copy of it `width` × `height` mm, cut out by its alpha or not: laid on it when the picture is found */
  picture?: { key: string; width: number; height: number; cutOut: boolean };
  /** each face's place on the material's picture, (u, v) a corner as fractions of one copy; laid by the plane each face looks out of when left out */
  uvs?: number[][];
}

/**
 * A body given with its faces one array a face (a wasm module's answer, which still gives them so): the same numbers made
 * flat, with its other keys in their order and `xyz`, `starts` where `faces` stood.
 */
export function bodyOfFaces(b: { faces: number[][] } & Record<string, unknown>): Body {
  const { faces, ...rest } = b;
  return { ...flatFaces(faces), ...rest } as unknown as Body;
}

/** Where an element's own frame lies: its origin (mm, absolute z) and its turn about z (radians, anticlockwise). */
export interface Placement {
  at: { x: number; y: number; z: number };
  turn: number;
}

/** A line of an element in 3D, drawn as a 3D polygon: its points (x, y, z triples, mm, absolute z), closed or open, with its own pen when given. */
export interface BodyLine {
  points: number[];
  closed: boolean;
  attrs?: Partial<Attributes>;
}

/**
 * An element that may be one of many of its type (a Revit family's type): those sharing `typeKey`,
 * each with its `placement`, whose bodies are alike in their own frames are made one symbol, named
 * for the key, placed for each.
 */
interface Typed {
  typeKey?: string;
  placement?: Placement;
}

export interface Opening extends Element, Typed {
  kind: "door" | "window";
  /** the wall it is set in (an index into walls), when it is in one */
  wall?: number;
  /** its middle in plan, on its wall's line when it is in one */
  at: Pt;
  /** across its opening, its height, and the absolute z of its sill (a door's foot) */
  width: number;
  height: number;
  sill: number;
  /** its own body: frame, leaf, glass */
  bodies: Body[];
  /** the lines drawn with it (glazing bars drawn as lines, the way it opens) */
  lines?: BodyLine[];
}

export interface BuildingObject extends Element, Typed {
  bodies: Body[];
  /** its lines: an element drawn only by its edges (a morph with no faces), or what a library part draws besides its bodies */
  lines?: BodyLine[];
}

/**
 * A light of the building: a point light at `at` (mm, absolute z), on its storey, in its category's class, named `name`.
 * `color` is 0 to 1 a channel, `brightness` 1 being 100 %.
 */
export interface BuildingLight {
  storey: number;
  category: number;
  name: string;
  on: boolean;
  color: { r: number; g: number; b: number };
  brightness: number;
  at: { x: number; y: number; z: number };
  kind: "point";
}

/** A room: its outline in plan at its storey's floor, its name and number (either may be ""), and its clear height, mm (0 when the file gives none). */
export interface Room {
  storey: number;
  category: number;
  /** its outline in plan, mm, counter-clockwise or not */
  outline: Pt[];
  name: string;
  number: string;
  height: number;
  properties: PropertySets;
}
