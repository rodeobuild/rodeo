
// The scene a Maya file holds, as its ASCII commands or its binary chunks give it, before any geometry is
// worked out (no DOM). mayaAscii.ts and mayaBinary.ts fill one in; maya.ts turns it into parts. A node is its
// type (createNode's type, or the binary form's type id), its name, the transforms it sits under (more than one
// for an instance: `parent -add -s`), and its attributes by name. An attribute's values are the numbers and
// words its command or chunk gives, with the index a `[start:end]` range starts at (the vertices of `.vt[0:7]`
// start at 0); a name that carries other indexes, such as `iog[0].og[1].gcl`, keeps them in the name.

/** One value of an attribute: a number, or a word or string (a file name, a polyFaces keyword). */
export type MayaValue = number | string;

/** The values one setAttr (or binary attribute chunk) gives: from `start` when the plug is a ranged array. */
export interface MayaAttr {
  start: number | null;
  values: MayaValue[];
}

export interface MayaNode {
  type: string;
  /** the node's name, without its path or namespace colon */
  name: string;
  /** the node's path: its parent's path and its name, joined by `|` (two nodes may share a name under different parents) */
  path: string;
  /** the transforms it is placed under, as names or paths: the first is its parent, the rest are instances (`parent -add -s`) */
  parents: string[];
  attrs: Map<string, MayaAttr[]>;
}

/** A plug connection: the source and destination, each as the node name and the attribute path on it. */
export interface MayaConnection {
  src: string;
  dst: string;
}

export interface MayaScene {
  format: "ascii" | "binary";
  /** the Maya version the header names, such as "2024" (or "8.0" in a binary file's VERS) */
  version: string | null;
  /** the file's own fileInfo key and value pairs, in order */
  fileInfo: [string, string][];
  /** the units the file's currentUnit (ASCII) or LUNI, AUNI and TUNI (binary) name */
  units: { linear: string | null; angle: string | null; time: string | null };
  /** nodes by path (a name is not unique in a file: two transforms may each hold a `pCube1`) */
  nodes: Map<string, MayaNode>;
  /** the nodes with each short name, in the order the file made them */
  byName: Map<string, MayaNode[]>;
  connections: MayaConnection[];
  /** the file references and plug-ins it names, as the file gives them */
  references: string[];
  requires: string[];
  /** commands and chunks the reader does not read, by name, with how many */
  unread: Record<string, number>;
  warnings: string[];
}

export function newScene(format: "ascii" | "binary"): MayaScene {
  return {
    format,
    version: null,
    fileInfo: [],
    units: { linear: null, angle: null, time: null },
    nodes: new Map(),
    byName: new Map(),
    connections: [],
    references: [],
    requires: [],
    unread: Object.create(null) as Record<string, number>,
    warnings: [],
  };
}

/** Counts one thing the reader did not read. */
export function countUnread(scene: MayaScene, what: string, n = 1): void {
  scene.unread[what] = (scene.unread[what] ?? 0) + n;
}

/**
 * A node's name as a plug or a path gives it: the last `|` part, with the namespace's leading colon taken off.
 *
 * TypeScript on purpose: findNode, nodeNamed, mayaAscii and read.ts call it once per node or plug, and a crossing per
 * call cost a 20,000-node read about 5 ms (op 3 was 63.9 against 6.9 ms over 200,000 names). The module's whole read
 * takes its short names inside the Rust (scene.rs short_name); op 3 stays for the check that keeps the two equal.
 */
export function shortName(name: string): string {
  return shortNameTs(name);
}

/** shortName in TypeScript (the reference the module is checked against). */
export function shortNameTs(name: string): string {
  const last = name.slice(name.lastIndexOf("|") + 1);
  return last.replace(/^:+/, "");
}

/**
 * The node a name or a path names: a path (`|group|pCube1`) is looked up whole; a bare name is the first node the
 * file made with that name. Undefined when the file holds no such node.
 */
export function findNode(scene: MayaScene, name: string): MayaNode | undefined {
  if (name === "") return undefined;
  if (name.includes("|")) {
    const whole = scene.nodes.get(`|${name.replace(/^\|+/, "")}`);
    if (whole) return whole;
  }
  return scene.byName.get(shortName(name))?.[0];
}

/** Makes a node under a parent (or at the top, with no parent), at the path its parent and name give. */
export function createNodeAt(scene: MayaScene, name: string, type: string, parent: string | null): MayaNode {
  const short = shortName(name);
  const up = parent ? findNode(scene, parent) : undefined;
  const path = up ? `${up.path}|${short}` : `|${short}`;
  const made = scene.nodes.get(path);
  if (made) {
    if (made.type === "unknown") made.type = type;
    return made;
  }
  const node: MayaNode = { type, name: short, path, parents: up ? [up.path] : parent ? [parent] : [], attrs: new Map() };
  scene.nodes.set(path, node);
  const same = scene.byName.get(short) ?? [];
  same.push(node);
  scene.byName.set(short, same);
  return node;
}

/** The node with this name, made when the file has not made it yet (a default node a `select -ne` names). */
export function nodeNamed(scene: MayaScene, name: string, type = "unknown"): MayaNode {
  const found = findNode(scene, name);
  if (found) {
    if (found.type === "unknown" && type !== "unknown") found.type = type;
    return found;
  }
  return createNodeAt(scene, name, type, null);
}

/** The key and start of an attribute path: `vt[0:41]` is `vt` from 0, `iog[0].og[1].gcl` keeps its name whole. */
export function attrKey(path: string): { key: string; start: number | null } {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\[(\d+)(?::\d+)?\]$/.exec(path);
  if (m) return { key: m[1], start: Number(m[2]) };
  return { key: path, start: null };
}

/** Adds values to an attribute of a node (a later range is added after the earlier ones). */
export function addAttr(node: MayaNode, path: string, values: MayaValue[]): void {
  const { key, start } = attrKey(path);
  const list = node.attrs.get(key) ?? [];
  list.push({ start, values });
  node.attrs.set(key, list);
}

/** All the values of an attribute, in the order they were given, each piece with its start index. */
export function attrPieces(node: MayaNode, key: string): MayaAttr[] {
  return node.attrs.get(key) ?? [];
}

/** The first number of an attribute, or the fallback when the file does not set it. */
export function numberAttr(node: MayaNode, key: string, fallback: number): number {
  for (const piece of attrPieces(node, key)) {
    const v = piece.values[0];
    if (typeof v === "number") return v;
  }
  return fallback;
}

/** The first word or string of an attribute, when the file gives one. */
export function wordAttr(node: MayaNode, key: string): string | null {
  for (const piece of attrPieces(node, key)) {
    const v = piece.values[0];
    if (typeof v === "string") return v;
  }
  return null;
}

/** Splits a plug as `node.attr.path`: the node's name or path as the file gives it, and the attribute path on it. */
export function plugOf(plug: string): { node: string; attr: string } {
  const dot = plug.indexOf(".");
  if (dot < 0) return { node: plug, attr: "" };
  return { node: plug.slice(0, dot), attr: plug.slice(dot + 1) };
}
