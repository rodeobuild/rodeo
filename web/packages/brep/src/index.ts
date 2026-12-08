// @rodeo.build/brep: the neutral boundary-representation model CAD readers fill (brep.ts), and OpenCascade through
// occt-import-js to mesh STEP, IGES and BREP files (occt.ts). Not a format of its own: the format packages that read
// solids (STEP, IGES, ACIS, Rhino, the native CAD files) share it.

export type * from "./brep.ts";
export { loadOcct, type Occt, type OcctFace, type OcctLoader, type OcctMesh, type OcctNode, type OcctParams, type OcctResult } from "./occt.ts";
