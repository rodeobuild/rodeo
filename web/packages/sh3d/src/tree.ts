// treeFaces and treeLines (format's tree.ts: how many faces, lines, points and 2D objects a model's tree holds) in
// sh3d.wasm (operations 4 and 5, format's tree.rs). The editor counts a tree's faces and lines before it places it (the
// mesh import's importTree and the convert's placeMesh); with the module in use the tree crosses once and is counted there.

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

/** treeFaces: in sh3d.wasm when it is in use (and it does not hand the tree over), else format's treeFaces. */
export function treeFacesRouted<S>(tree: MeshTree<S>): number {
  const got = treeFacesInModule(tree, false);
  return got === NO_WASM ? treeFacesTs(tree) : got;
}

/** treeLines: in sh3d.wasm when it is in use (and it does not hand the tree over), else format's treeLines. */
export function treeLinesRouted<S>(tree: MeshTree<S>): TreeLineCounts {
  const got = treeLinesInModule(tree, false);
  return got === NO_WASM ? treeLinesTs(tree) : got;
}
