// treeFaces and treeLines (format's tree.ts: how many faces, lines, points and 2D objects a model's tree holds) in
// sh3d.wasm (operations 4 and 5, format's tree.rs), kept for parity and checked to the bit (treeCountWasm.check.ts). The
// editor's routed counts (the mesh import's importTree and the convert's placeMesh) are the TypeScript's: a count reads a
// length per part and node, and the module would need the whole tree crossed first, every part's corners with it
// (2026-12-21: 500 trees, TypeScript 0.73 ms against 9.85 ms routed). Nothing the bridge can do makes copying a model
// cheaper than reading its lengths where they are, so the counts stay TypeScript (docs/port/import.md, Resolved).

import { NO_WASM, treeFaces as treeFacesTs, treeLines as treeLinesTs, type MeshTree } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type TreeLineCounts = { lines: number; points: number; shapes: number };

/** treeFaces in sh3d.wasm (operation 4): strict throws when the module is not in use or hands the tree over, else NO_WASM. */
export function treeFacesInModule<S>(tree: MeshTree<S>, strict: boolean): number | typeof NO_WASM {
  return strict ? (wasm.strict(4, tree) as number) : (wasm.call(4, tree) as number | typeof NO_WASM);
}

/** treeLines in sh3d.wasm (operation 5): strict throws when the module is not in use or hands the tree over, else NO_WASM. */
export function treeLinesInModule<S>(tree: MeshTree<S>, strict: boolean): TreeLineCounts | typeof NO_WASM {
  return strict ? (wasm.strict(5, tree) as TreeLineCounts) : (wasm.call(5, tree) as TreeLineCounts | typeof NO_WASM);
}

/** treeFaces for the editor: format's treeFaces (see the top of this file for why not the module). */
export function treeFacesRouted<S>(tree: MeshTree<S>): number {
  return treeFacesTs(tree);
}

/** treeLines for the editor: format's treeLines (see the top of this file for why not the module). */
export function treeLinesRouted<S>(tree: MeshTree<S>): TreeLineCounts {
  return treeLinesTs(tree);
}
