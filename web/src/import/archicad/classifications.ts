// Archicad's classification systems and the classification item each element is filed under, read
// from the objects ./objects.ts gathers. A project's classification system (by default "ARCHICAD
// Classification", version "v 2.0") is one object: its name, its version, its web address, and a link
// to the root item of its tree. The items are objects of one class, a tree: each names its parent (a
// tag 12 link, one target) and its children (a tag 1 list), and the root's parent is none. Every wall,
// slab, roof, beam, column, stair, railing part, door, window and object of the samples holds a link
// (tag 11, one target) to the item it is classified as, and so does a building material (another link
// type). The layout was settled on two public Archicad files (Archicad 25 and 26, 2026-12-07): all 17
// walls of the first name the "Wall" item, and in the second 55 of 56 walls name "Wall" and one
// "Ceiling". It holds on Graphisoft's Archicad 25, 28 and 30 samples too, where every wall names an
// item in the project's own language. So the item is what the project set, not a fixed rule.
//
// The layout, as measured on the public samples (the same in both): the class GUID, the 23-byte
// object header (its last u32, at byte 35, is the length of the first section, which starts at 39),
// then the first section, which holds the name as a length-prefixed UTF-16 string (at payload byte
// 59 for an item; the system's name, version and address follow it, the version and address as
// strings too), then the links section (see linksOf). The item's name is found by scanning the first
// section for its first printable string, so a file whose name sits at another offset still reads.
//
// What is not read: the properties. A classification item lists the property definitions that apply to it
// (a tag 2 list of 19 for a wall item in the samples), and a property definition lists its groups and
// items, but the values an element holds for them are not located in the samples (see docs/formats/pln.md),
// so nothing here attaches a property to an element.

import { hex, u32, utf16At, type ObjectsByClass } from "./objects.ts";

/** Class GUIDs (hex as stored) of the classification objects. */
export const CLASSIFICATION_CLASSES = {
  /** a classification system (one per project): its name, version and address */
  system: "274c0f42b870c2439d9df74ef1ee9b47",
  /** a classification item: a node of a system's tree */
  item: "d1f9e19bd913ff45813e01c7846cd0c2",
} as const;

/** Link types (hex as stored) of the classification links. */
export const CLASSIFICATION_LINKS = {
  /** a system's link (tag 11, one target) to the root item of its tree */
  root: "ef0c8ae8c800d145ae1380c6616ad0f8",
  /** an item's link to its parent (tag 12, one target; none at the root) and to its children (tag 1, a list) */
  parent: "4e24798dbb352f4181482b4a8839159a",
  /** an element's link (tag 11, one target) to the item it is classified as */
  element: "2d0334958dda444cb42b6363688cafc6",
  /** a building material's link (tag 11, one target) to the item it is classified as */
  buildingMaterial: "1498a52f4d3d0040bf3f0f459dc3803a",
} as const;

/** A classification system: its name, version and address as the file gives them, and its root item. */
export interface ClassificationSystem {
  readonly guid: string;
  readonly name: string;
  readonly version: string;
  readonly url: string;
  /** the root item of its tree, or null when the system's link names none */
  readonly root: string | null;
}

/** One item of a system's tree. */
export interface ClassificationItem {
  readonly guid: string;
  readonly name: string;
  /** the parent item, or null at a system's root */
  readonly parent: string | null;
  /** the child items, in the file's order */
  readonly children: readonly string[];
  /** the system whose tree the item is in (found by walking up to the root), or null when no system's root is reached */
  readonly system: string | null;
}

/** What the file's classifications say. */
export interface Classifications {
  readonly systems: readonly ClassificationSystem[];
  /** every item, by GUID */
  readonly items: ReadonlyMap<string, ClassificationItem>;
  /** element GUID to the GUID of the item it is classified as (only items that were read) */
  readonly elements: ReadonlyMap<string, string>;
  /** building material GUID to the GUID of the item it is classified as (only items that were read) */
  readonly materials: ReadonlyMap<string, string>;
  /** item objects whose name could not be read, and links whose target is no item of the file */
  readonly skipped: { readonly items: number; readonly unresolved: number };
}

interface Link {
  readonly tag: number;
  readonly type: string;
  readonly targets: readonly string[];
}

/**
 * The links section of an object: a u32 length, u16 1, then entries until a 00 byte. An entry is a tag
 * byte, a link-type GUID and its targets (tag 11 or 12 one target, tag 01 or 02 a u32 count and that
 * many). Reads nothing past the object's end; a truncated section keeps the entries before it.
 */
function linksOf(d: Uint8Array): Link[] {
  const out: Link[] = [];
  let p = 39 + u32(d, 35);
  if (p + 6 > d.length) return out;
  const end = Math.min(d.length, p + 4 + u32(d, p));
  p += 6;
  while (p < end) {
    const tag = d[p++];
    if (tag === 0 || p + 16 > end) break;
    const type = hex(d, p, 16);
    p += 16;
    let n = 1;
    if (tag === 0x01 || tag === 0x02) {
      if (p + 4 > end) break;
      n = u32(d, p);
      p += 4;
    } else if (tag !== 0x11 && tag !== 0x12) break;
    if (p + 16 * n > end) break;
    const targets: string[] = [];
    for (let i = 0; i < n; i++, p += 16) targets.push(hex(d, p, 16));
    out.push({ tag, type, targets });
  }
  return out;
}

/** True when every character of the text is printable (a control character would show the string is not one). */
function printable(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 32) return false;
  return true;
}

/**
 * The first printable, non-empty string of the first section (scanned from byte 39 to the first 80 bytes),
 * with where it ends, or null when there is none.
 */
function nameOf(d: Uint8Array): { text: string; end: number } | null {
  const first = 39 + u32(d, 35);
  for (let p = 39; p < Math.min(first, 80); p++) {
    const s = utf16At(d, p);
    if (s && s.text !== "" && printable(s.text)) return s;
  }
  return null;
}

/**
 * The strings of an object's first section from `from` to `limit`, in order: each a length-prefixed UTF-16
 * string that is printable. An empty string (count 0) is passed over. At most `max` strings.
 */
function textsFrom(d: Uint8Array, from: number, limit: number, max: number): string[] {
  const out: string[] = [];
  let p = from;
  while (p < limit && out.length < max) {
    const s = utf16At(d, p);
    if (s && (s.text === "" || printable(s.text))) {
      if (s.text !== "") out.push(s.text);
      p = s.end;
    } else p++;
  }
  return out;
}

/** The link entries of one tag and type, their targets in order. */
function targetsWith(links: readonly Link[], tag: number, type: string): string[] {
  const out: string[] = [];
  for (const l of links) if (l.tag === tag && l.type === type) out.push(...l.targets);
  return out;
}

/** Reads the classification systems, their items and the classification of every element and building material in the objects given. */
export function readClassifications(objects: ObjectsByClass): Classifications {
  // the items first: a name, and the parent and children links, kept where both ends are read
  const named = new Map<string, { name: string; parent: string | null; children: string[] }>();
  let skippedItems = 0;
  for (const o of objects.get(CLASSIFICATION_CLASSES.item) ?? []) {
    const name = nameOf(o.data);
    if (!name) {
      skippedItems++;
      continue;
    }
    const links = linksOf(o.data);
    named.set(o.guid, {
      name: name.text,
      parent: targetsWith(links, 0x12, CLASSIFICATION_LINKS.parent)[0] ?? null,
      children: targetsWith(links, 0x01, CLASSIFICATION_LINKS.parent),
    });
  }
  const items = new Map<string, ClassificationItem>();
  for (const [guid, n] of named) {
    items.set(guid, {
      guid,
      name: n.name,
      parent: n.parent !== null && named.has(n.parent) ? n.parent : null,
      children: n.children.filter((c) => named.has(c)),
      system: null,
    });
  }

  // the systems: name, then version and address as the next strings of the first section
  const systems: ClassificationSystem[] = [];
  for (const o of objects.get(CLASSIFICATION_CLASSES.system) ?? []) {
    const name = nameOf(o.data);
    if (!name) continue;
    const limit = 39 + u32(o.data, 35);
    const rest = textsFrom(o.data, name.end, limit, 2);
    const root = targetsWith(linksOf(o.data), 0x11, CLASSIFICATION_LINKS.root)[0] ?? null;
    systems.push({
      guid: o.guid,
      name: name.text,
      version: rest[0] ?? "",
      url: rest[1] ?? "",
      root: root !== null && items.has(root) ? root : null,
    });
  }

  // each item's system: the system whose root is the top of the item's chain of parents
  const systemOfRoot = new Map<string, string>();
  for (const s of systems) if (s.root !== null) systemOfRoot.set(s.root, s.guid);
  for (const [guid, item] of items) {
    let top = guid;
    for (let n = 0; n < 1000; n++) {
      const parent = items.get(top)?.parent;
      if (!parent) break;
      top = parent;
    }
    items.set(guid, { ...item, system: systemOfRoot.get(top) ?? null });
  }

  // the classification of each element and building material: a tag 11 link to one item
  const elements = new Map<string, string>();
  const materials = new Map<string, string>();
  let unresolved = 0;
  for (const list of objects.values()) {
    for (const o of list) {
      if (o.data.length < 39) continue;
      for (const l of linksOf(o.data)) {
        if (l.tag !== 0x11 || (l.type !== CLASSIFICATION_LINKS.element && l.type !== CLASSIFICATION_LINKS.buildingMaterial)) continue;
        const target = l.targets[0];
        if (!items.has(target)) {
          unresolved++;
          continue;
        }
        (l.type === CLASSIFICATION_LINKS.element ? elements : materials).set(o.guid, target);
      }
    }
  }

  return { systems, items, elements, materials, skipped: { items: skippedItems, unresolved } };
}
