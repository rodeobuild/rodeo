// @rodeo.build/brep: the neutral boundary-representation model CAD readers fill (brep.ts), and OpenCascade through
// occt-import-js to mesh STEP, IGES and BREP files (occt.ts). Not a format of its own: the format packages that read
// solids (STEP, IGES, ACIS, Rhino, the native CAD files) share it. brepStep.ts writes a neutral B-rep as an ISO 10303-21
// (STEP) text and meshes it through OpenCascade, for the readers that read B-reps themselves (ACIS, Rhino).

export type * from "./brep.ts";
export { loadOcct, type Occt, type OcctFace, type OcctLoader, type OcctMesh, type OcctNode, type OcctParams, type OcctResult } from "./occt.ts";
export { bodyMesher, brepToStep, meshBreps, writeBrep } from "./brepStep.ts";
export { wasm } from "./wasm.ts";
