// A 3D model as the readers give it: parts (each a name and its faces, held flat as FlatFaces: every face's corners in
// the file's own units and axes, each part with its colour, opacity, texture and the tag it is on), the textures they
// show, the lights and cameras the file places, and what was left out. A file whose repeated parts are blocks or
// components comes as a tree of symbols instead. Every reader of a 3D format returns one, so a program can take any of
// them the same way.
//
// `S` is the type of the 2D objects a tree node may hold besides faces (lines, arcs and text, for a program that keeps
// 2D drawings); a reader that gives none leaves it `never`.

import type { FlatFaces } from "./flatFaces.ts";

export interface MeshPart extends FlatFaces {
  name: string;
  /**
   * the faces: `xyz` holds each face's corners, x, y, z triples, in the file's units and axes, one face after another,
   * and `starts` where each face begins in it (see flatFaces.ts; faceAt, facesOf read them)
   */
  /** 0..1 channels */
  color?: { r: number; g: number; b: number };
  /** what holds it in the file (an IFC building storey), to group it with the rest held there */
  group?: string;
  /** the tag it is on in the file (a SketchUp tag), the class it comes in */
  tag?: string;
  /** 0..1, where the file's material is see-through */
  opacity?: number;
  /** the texture its faces show, an index into MeshModel.textures, placed on each face by `uvs` */
  texture?: number;
  /**
   * with `texture`: (u, v) at each corner, one face after another, as fractions of the image across and up from its
   * lower left (corner k's are uvs[2k], uvs[2k + 1]); `uvStarts`, where a face's places do not follow its corners,
   * gives where each face begins in it (see FlatUvs in flatFaces.ts; faceUvsAt, uvsOf read them)
   */
  uvs?: Float64Array;
  uvStarts?: Uint32Array;
  /** a glTF part's node's own extras, as the file gives them (rvt-rs puts its element's index there) */
  extras?: unknown;
  /** the id of the file's object it is (a Rhino object's), for a writer that writes the file back over itself */
  source?: string;
  /**
   * the name of the material its faces use, as the file names it (a Collada material's `name` attribute, a 3DS material's
   * name), which a Sweet Home 3D piece's material child is matched against; unset when its faces use none or it is not one
   */
  material?: string;
}

/**
 * A part as a reader builds it, its faces and texture places one array each (number[][]), until it is done: flatPart
 * (flatFaces.ts) makes it a MeshPart, with the same numbers.
 */
export type MeshPartDraft = Omit<MeshPart, keyof FlatFaces | "uvs" | "uvStarts"> & { faces: number[][]; uvs?: number[][] };

/** An image textured parts show. */
export interface MeshTexture {
  /** the file's name for it (its material's) */
  name: string;
  image: Uint8Array;
  /** a WebP, GIF or BMP image comes in as a PNG */
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/bmp";
  /** how wide it is in the model, in the file's units */
  size: number;
  /**
   * its image's alpha cuts it out (a glTF MASK or BLEND material's base colour): the importer gives the texture an
   * image mask made from that alpha, which the 3D view cuts at half
   */
  cutout?: boolean;
  /**
   * with `cutout`, the picture's alpha (0 to 1) at or above which a pixel is kept, as a glTF MASK material's alphaCutoff
   * over its factor's alpha: the mask is then white or black, cut there. Absent (a BLEND material), the mask is the alpha itself
   */
  cutoff?: number;
  /**
   * recoloured to this colour (0..255 channels), as SketchUp colorizes a material's texture: by
   * the difference between it and the image's average colour in hue, lightness and saturation
   * ("shift"), or with every pixel taking its hue and saturation ("tint")
   */
  colorize?: { color: [number, number, number]; by: "shift" | "tint" };
}

export interface MeshModel<S = never> {
  parts: MeshPart[];
  /** what was left out, by kind (singular), with how many */
  skipped: Record<string, number>;
  /**
   * the units and up axis the file says it is in (millimetres per unit, and y up or z up), so the
   * import need not ask; left out when the file does not say (OBJ, 3DS, STL, PLY)
   */
  frame?: { mm: number; yUp: boolean };
  /**
   * the model as a tree whose repeated parts are symbols (a SketchUp file's components), in the
   * file's units, z up; its `parts` are then empty
   */
  tree?: MeshTree<S>;
  /** the images its parts' `texture` index */
  textures?: MeshTexture[];
  /** the tags the file hides, whose classes come in hidden */
  hiddenTags?: string[];
  /**
   * every tag the file has, in its order, with its colour where it gives one (a Rhino file's layers): each
   * gets a class, with or without objects on it, and a class made for one takes its colour as its pen
   */
  tags?: { name: string; color?: { r: number; g: number; b: number } }[];
  /** the name the group holding the whole model takes, in place of the file's name (a CAD part's file and app) */
  title?: string;
  /** what the reader could not convert or is unsure of, as the reader gives it; logged, not drawn */
  warnings?: string[];
  /** a Rhino file's named views and its model viewports, which the importer saves as views */
  views?: { readonly named: readonly MeshView[]; readonly model: readonly MeshView[] };
  /**
   * the section planes the file holds flat (a SketchUp level plane): each the importer makes a horizontal section
   * viewport of, at its height, looking down from above (`look` "down", its normal points up) or up from below ("up")
   */
  sections?: readonly MeshSection[];
  /** the lights the file places, which the importer makes light objects of (meshLights.ts) */
  lights?: MeshLight[];
  /**
   * where the point the model was moved to the origin lies in the file, in metres, x and y: a map's or
   * survey's model (LandXML, CityGML) whose numbers are kilometres from the origin (nearOrigin)
   */
  moved?: readonly [number, number];
  /**
   * where the file puts its origin on the Earth, in degrees, and true north's azimuth from its +y axis,
   * clockwise, in degrees, for a file that was placed (a SketchUp file's Add Location): the importer gives
   * a drawing opened from it that georeferencing (Document Settings > Georeferencing)
   */
  place?: { readonly latitude: number; readonly longitude: number; readonly north: number };
}

/** A flat section plane a file holds: its name, its height in millimetres (z up) and the way it looks. */
export interface MeshSection {
  readonly name: string;
  readonly height: number;
  readonly look: "down" | "up";
}

/** A camera read from a file, in millimetres, z up. */
export interface MeshView {
  readonly name: string;
  readonly projection: "parallel" | "perspective";
  readonly location: readonly [number, number, number];
  /** unit vectors: the way it looks, its up and its right */
  readonly direction: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly right: readonly [number, number, number];
  /** the view's edges across and up from its axis on its near plane, and the near distance (a parallel view's are its extent) */
  readonly frustum: { readonly left: number; readonly right: number; readonly bottom: number; readonly top: number; readonly near: number };
  /** the point it looks at, when the file gives one */
  readonly target: readonly [number, number, number] | null;
  /** classes the view shows and hides when it is opened, by name (a STEP saved view shows only its own PMI); the others are left as they are */
  readonly classes?: Readonly<Record<string, "visible" | "hidden">>;
}

/** What one container holds in a MeshTree: its own faces, by tag and colour, its groups and the symbols it places. */
export interface MeshTreeNode<S = never> {
  parts: MeshPart[];
  groups: MeshTreeGroup<S>[];
  instances: MeshTreeInstance[];
  /** lines no face uses (a SketchUp file's loose edges and guides), each through its points, x, y, z triples */
  lines?: MeshLine[];
  /** points (a SketchUp file's guide points), each x, y, z */
  points?: { at: number[]; tag?: string }[];
  /** point clouds (a scan's points, a PLY file of vertices alone), each one object of many points */
  clouds?: MeshCloud[];
  /** 2D objects (a Rhino file's curves and text), as MeshFile.shapes has them: in millimetres, whatever the tree's units */
  shapes?: S[];
}

/**
 * A point cloud as a reader gives it: many points held packed, which the importer makes one object of (a point-cloud
 * object) rather than an object a point. Each point's x, y and z are in the file's units and axes, as a part's corners
 * are; colour, intensity and classification are there when the file has them, one entry (three for colour) a point.
 */
export interface MeshCloud {
  /** the file's name for it (a Rhino object's), if any */
  name?: string;
  /** the tag it is on, the class it comes in (a LAS classification's name) */
  tag?: string;
  /** x, y, z per point */
  xyz: Float64Array;
  /** 0..255, three per point */
  rgb?: Uint8Array;
  /** 0..65535, as LAS and E57 keep it */
  intensity?: Uint16Array;
  /** LAS classification codes */
  classification?: Uint8Array;
}

/**
 * The most points a reader brings in from one file's clouds: past it, a cloud keeps 1 in n points, evenly through the
 * file, with a warning. Each point costs about 18 bytes in the drawing and 15 in the 3D view, all of it outside the
 * JavaScript heap, and about 3 times as much while the file is being read; at this many a browser tab holds the file
 * and the cloud (see docs/formats/las.md, Memory).
 */
export const CLOUD_POINTS_MAX = 40_000_000;

/** The 1-in-n stride that keeps at most `max` of `n` points (1 when they all fit). */
export function cloudStride(n: number, max = CLOUD_POINTS_MAX): number {
  return Math.max(1, Math.ceil(n / max));
}

export interface MeshLine {
  points: number[];
  closed: boolean;
  /** the tag it is on, the class it comes in */
  tag?: string;
  /** its pen colour, weight on paper (mm) and dashes, as a 2D object's (MeshFile.shapes); left out, the drawing's own */
  color?: { r: number; g: number; b: number };
  weight?: number;
  lineType?: { name: string; dashes: number[] };
  printedLineType?: { name: string; dashes: readonly number[] };
}

export interface MeshTreeGroup<S = never> extends MeshTreeNode<S> {
  name: string;
  /** the tag it is on, the class it comes in */
  tag?: string;
}

export interface MeshTreeInstance {
  /** index into MeshTree.symbols */
  symbol: number;
  /** the images of the x, y and z axes, then where the symbol's origin goes, in the file's units */
  matrix: number[];
  name?: string;
  tag?: string;
  /** the id of the file's object placing it (a Rhino block instance's) */
  source?: string;
}

/** A model whose repeated parts are symbols, each placing only ones before it. */
export interface MeshTree<S = never> {
  /** each with the id of the file's definition it is, where it has one (a Rhino block's) */
  symbols: { name: string; content: MeshTreeNode<S>; source?: string }[];
  top: MeshTreeNode<S>;
}

/**
 * A light the file places, in the file's units and up axis as its parts are (so it moves, turns and scales with them):
 * a point light, a spot shining along its direction, or a directional (distant, sun-like) light shining along it.
 */
export interface MeshLight {
  kind: "point" | "spot" | "directional";
  name?: string;
  /** false for a light switched off in the file */
  on: boolean;
  /** its brightness as a factor, 1 being 100 % */
  brightness: number;
  at: [number, number, number];
  /** where a spot or directional light shines (any length but 0) */
  direction?: [number, number, number];
  /** its colour, 0 to 1 a channel (white when left out) */
  color?: { r: number; g: number; b: number };
  /** a spot's cone, full angles in radians: full brightness within `beam`, nothing beyond `spread` */
  spread?: number;
  beam?: number;
  /** the class it goes in, as a part's */
  tag?: string;
}
