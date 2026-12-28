// The solid booleans the OpenSCAD reader is handed (@rodeo.build/scad): the editor's own, on csg.wasm once it is in.

import type { ScadBooleans } from "@rodeo.build/scad";
import { intersectMeshes, subtractMeshes, unionMeshes } from "@rodeo.build/vwx/csg";

export const scadBooleans: ScadBooleans = {
  union: (meshes) => unionMeshes(meshes)?.triangles ?? null,
  subtract: (from, cuts) => subtractMeshes(from, cuts)?.triangles ?? null,
  intersect: (meshes) => intersectMeshes(meshes)?.triangles ?? null,
};
