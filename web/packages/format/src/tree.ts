// Building a model's tree: the top of a file's tree from its parts, the instances placing its symbols and its 2D
// shapes, in groups by the name each one's `group` gives.

import type { MeshPart, MeshTreeGroup, MeshTreeInstance, MeshTreeNode } from "./mesh.ts";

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
