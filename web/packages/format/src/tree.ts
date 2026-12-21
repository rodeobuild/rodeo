// A model's tree: building its top level from what a reader found, counting what it holds, unfolding its symbols into
// placed parts, and the placements (12 numbers: the images of x, y and z, then where the origin goes) that do it.

import type { MeshPart, MeshTree, MeshTreeGroup, MeshTreeInstance, MeshTreeNode } from "./mesh.ts";
import { faceCount, facesOf, flatFaces } from "./flatFaces.ts";

/**
 * The top of a model's tree: its parts, instances and shapes as they are when none names a group, else in one group
 * per name (in the order the names first come), with the ones naming none left at the top.
 */
export function treeTop<S extends { group?: string } = never>(
  parts: MeshPart[],
  instances: (MeshTreeInstance & { group?: string })[],
  shapes: S[] = [],
): MeshTreeNode<S> {
  const keys = new Set([...parts, ...instances, ...shapes].map((x) => x.group ?? ""));
  if (keys.size < 2) return { parts, groups: [], instances, ...(shapes.length ? { shapes } : {}) };
  const held = <T extends { group?: string }>(list: T[], name: string): T[] => list.filter((x) => (x.group ?? "") === name);
  const groups = [...keys]
    .filter((name) => name !== "")
    .map((name): MeshTreeGroup<S> => {
      const mine = held(shapes, name);
      return { name, parts: held(parts, name), groups: [], instances: held(instances, name), ...(mine.length ? { shapes: mine } : {}) };
    });
  const loose = held(shapes, "");
  return { parts: held(parts, ""), groups, instances: held(instances, ""), ...(loose.length ? { shapes: loose } : {}) };
}

/** How many faces a tree holds, each symbol's once. */
export function treeFaces<S>(tree: MeshTree<S>): number {
  const count = (n: MeshTreeNode<S>): number => n.parts.reduce((k, p) => k + faceCount(p), 0) + n.groups.reduce((k, g) => k + count(g), 0);
  return tree.symbols.reduce((k, s) => k + count(s.content), count(tree.top));
}

/** How many lines, points and 2D objects a tree holds, each symbol's once. */
export function treeLines<S>(tree: MeshTree<S>): { lines: number; points: number; shapes: number } {
  const out = { lines: 0, points: 0, shapes: 0 };
  const count = (n: MeshTreeNode<S>): void => {
    out.lines += n.lines?.length ?? 0;
    out.points += n.points?.length ?? 0;
    out.shapes += n.shapes?.length ?? 0;
    n.groups.forEach(count);
  };
  tree.symbols.forEach((s) => count(s.content));
  count(tree.top);
  return out;
}

/** How many point clouds a tree holds and how many points they have, each symbol's once. */
export function treeClouds<S>(tree: MeshTree<S>): { clouds: number; points: number } {
  const out = { clouds: 0, points: 0 };
  const count = (n: MeshTreeNode<S>): void => {
    for (const c of n.clouds ?? []) {
      out.clouds++;
      out.points += Math.floor(c.xyz.length / 3);
    }
    n.groups.forEach(count);
  };
  tree.symbols.forEach((s) => count(s.content));
  count(tree.top);
  return out;
}

/**
 * The tree with no point clouds, for what counts or carries the rest (a module that is handed a tree is never handed
 * a cloud's points): `tree` itself when it holds none, else a copy of each node, its lists shared.
 */
export function withoutClouds<S>(tree: MeshTree<S>): MeshTree<S> {
  if (treeClouds(tree).clouds === 0) return tree;
  const strip = <N extends MeshTreeNode<S>>(n: N): N => {
    const { clouds: _clouds, ...rest } = n;
    return { ...rest, groups: n.groups.map(strip) } as N;
  };
  return { ...tree, symbols: tree.symbols.map((x) => ({ ...x, content: strip(x.content) })), top: strip(tree.top) };
}

/**
 * A tree's parts as a file without symbols gives them: each placed through the instances holding it
 * (its corners in reverse where a placement mirrors), and grouped by the top-level group holding it.
 */
export function unfoldTree<S>(tree: MeshTree<S>): MeshPart[] {
  const out: MeshPart[] = [];
  const walk = (n: MeshTreeNode<S>, m: readonly number[] | null, group: string | undefined, depth: number): void => {
    const flip = m !== null && det3(m) < 0;
    for (const p of n.parts) {
      const faces = m ? facesOf(p).map((f) => placeCorners(f, m, flip)) : facesOf(p);
      out.push({ ...p, ...flatFaces(faces), ...(group !== undefined ? { group } : {}) });
    }
    for (const g of n.groups) walk(g, m, group ?? g.name, depth);
    for (const i of n.instances) {
      const s = tree.symbols[i.symbol];
      if (s && depth < tree.symbols.length) walk(s.content, m ? compose(m, i.matrix) : i.matrix, group, depth + 1);
    }
  };
  walk(tree.top, null, undefined, 0);
  return out;
}

/** The determinant of a placement's axes (12 numbers: the images of x, y and z, then the offset). */
export function det3(m: readonly number[]): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

/** a after b, both placements of 12 numbers: p -> a(b(p)). */
function compose(a: readonly number[], b: readonly number[]): number[] {
  const m = new Array<number>(12);
  for (let r = 0; r < 4; r++) {
    const [x, y, z] = [b[3 * r], b[3 * r + 1], b[3 * r + 2]];
    for (let k = 0; k < 3; k++) m[3 * r + k] = x * a[k] + y * a[3 + k] + z * a[6 + k] + (r === 3 ? a[9 + k] : 0);
  }
  return m;
}

/** A face's corners placed, in reverse order when `flip`. */
function placeCorners(f: readonly number[], m: readonly number[], flip: boolean): number[] {
  const n = f.length / 3;
  const out = new Array<number>(f.length);
  for (let i = 0; i < n; i++) {
    const j = 3 * (flip ? n - 1 - i : i);
    const [x, y, z] = [f[j], f[j + 1], f[j + 2]];
    out[3 * i] = x * m[0] + y * m[3] + z * m[6] + m[9];
    out[3 * i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
    out[3 * i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
  }
  return out;
}

/**
 * A row-major 4 × 4 (applied to column vectors, as Rhino, Collada and FBX keep them) as a tree
 * instance's 12 numbers: its columns, the images of x, y and z, then where the origin goes.
 */
export function placementOf(m: readonly number[]): number[] {
  return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10], m[3], m[7], m[11]];
}
