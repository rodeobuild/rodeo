// A 3D model as the exchange writers take it: layers holding objects, each object its pieces of one colour and opacity,
// in millimetres with z up. Writers that place blocks can take symbols too: each definition once, in its own frame, and
// each instance as a symbol and a matrix. Keeping writers on these plain lists lets them run and be checked without
// the program that made the model. Rodeo makes one from a drawing (web/packages/vwx/src/scene3d.ts, modelOf).

export interface ModelPiece {
  /** CSS hex, "#rrggbb" */
  color: string;
  /** 0..1 */
  opacity: number;
  /** 9 floats (three x, y, z corners) per triangle, counter-clockwise seen from outside; mm, z up */
  triangles: Float32Array;
  /** the texture (an index the writer is given pictures by) the piece shows by `uvs`, when it places one itself */
  texture?: number;
  /** (u, v) at each triangle corner, 6 per triangle, fractions of the image, v up (Mesh3D.uvs) */
  uvs?: Float32Array;
}

export interface ModelObject {
  /** the object's id, unique in the model */
  id: string;
  /** its own name, else its kind ("Wall", "Extrude"); not unique */
  name: string;
  /** the class it is in ("None" when unnamed) */
  className: string;
  /** the groups it is in, the top-level one first, which writers that nest objects put it in */
  groups?: readonly { id: string; name: string }[];
  pieces: ModelPiece[];
  /**
   * when it is a symbol instance: the symbol it places (an index into Model3D.symbols) and how, 12
   * numbers: the images of the x, y and z axes, then where the symbol's origin goes (mm),
   * p' = x·r0 + y·r1 + z·r2 + t; its pieces are then empty
   */
  instance?: { symbol: number; matrix: readonly number[] };
}

/** A symbol definition, written once: what it holds in its own frame, as a layer holds its objects. */
export interface ModelSymbol {
  /** unique in the model */
  name: string;
  /** its objects, some placing symbols before it in Model3D.symbols */
  objects: ModelObject[];
}

export interface ModelLayer {
  /** the layer's id */
  id: string;
  /** not unique, may be empty */
  name: string;
  /** mm; the objects' z already includes it */
  elevation: number;
  objects: ModelObject[];
}

export interface Model3D {
  layers: ModelLayer[];
  /** the symbols the objects place, each placing only ones before it (none when the model was made without them) */
  symbols?: ModelSymbol[];
}
