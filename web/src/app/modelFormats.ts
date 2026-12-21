// The 3D formats File > Export offers, with the names its menu shows. The writers are in the format packages.

/**
 * The formats File > Export writes the 3D model in: OBJ in @rodeo.build/obj, glTF in @rodeo.build/gltf, IFC in
 * packages/ifc/src/write.ts, 3DS in @rodeo.build/3ds, Rhino 3DM in @rodeo.build/rhino/write, FBX in @rodeo.build/fbx,
 * Collada in @rodeo.build/collada, PLY in the @rodeo.build/ply package, 3MF in the @rodeo.build/3mf package and
 * SketchUp in @rodeo.build/skp, LAS (point clouds alone) in @rodeo.build/las (STEP and IGES, which ask first, in packages/step/src/write.ts and packages/step/src/igesWrite.ts).
 */
export type ModelFormat = "obj" | "glb" | "ifc" | "3ds" | "3dm" | "fbx" | "dae" | "ply" | "3mf" | "skp" | "las";
export const MODEL_FORMAT_NAMES: Record<ModelFormat, string> = {
  obj: "OBJ",
  glb: "glTF",
  ifc: "IFC",
  "3ds": "3DS",
  "3dm": "Rhino 3DM",
  fbx: "FBX",
  dae: "Collada",
  ply: "PLY",
  "3mf": "3MF",
  skp: "SketchUp",
  las: "LAS",
};
