// @rodeo.build/format: what every Rodeo format package shares. The contract a package keeps (contract.ts), the 3D
// model its readers give (mesh.ts) and its writers take (scene.ts), and small helpers for files' text and polygons.
// No dependencies but earcut, and no DOM: it runs the same in a browser, a worker, Node, Deno or Bun.

export { head, versionRow, type FormatLib, type FormatSpec, type ReadOptions, type Support, type VersionRow, type WriteOptions } from "./contract.ts";
export type { MeshCloud, MeshLight, MeshLine, MeshModel, MeshPart, MeshPartDraft, MeshSection, MeshTexture, MeshTree, MeshTreeGroup, MeshTreeInstance, MeshTreeNode, MeshView } from "./mesh.ts";
export { CLOUD_POINTS_MAX, cloudStride } from "./mesh.ts";
export type { Model3D, ModelLayer, ModelObject, ModelPiece, ModelPoints, ModelSymbol } from "./scene.ts";
export { FacesBuilder, cornerCount, faceAt, faceCount, faceUvsAt, facesOf, facesOfMaybe, flatFaces, flatPart, flatUvs, uvsOf, uvsOfPart, type FlatFaces, type FlatUvs } from "./flatFaces.ts";
export { triangleRows, triangulate, triangulateHoles, type Point3, type Tri } from "./geometry.ts";
export { baseKey, decodeLatin1, decodeText } from "./text.ts";
export { det3, placementOf, treeClouds, treeFaces, treeLines, treeTop, unfoldTree, withoutClouds } from "./tree.ts";
export type { Property, PropertySets } from "./properties.ts";
export { decodeValue, differ, encodeValue, HandedToTypeScript, IDLE_RENEW_MS, letGoOfIdleMemory, letGoOfScratch, NO_WASM, WARM_HOT_MS, warmModule, wasmImports, wasmSlot, type CallOptions, type DecodeOptions, type WarmCalls, type WasmSlot } from "./wasm.ts";
