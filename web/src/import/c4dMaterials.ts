// Cinema 4D materials and the texture tags that link them (.c4d): the standard material (Mmaterial, plug-in id 5703)
// and its colour channel, and the texture tag (Ttexture, 5616) that holds the link to one material. Ids from Maxon's
// public SDK headers, read from the GitHub copies: MATERIAL_COLOR_COLOR 2100 (mmaterial.h), TEXTURETAG_MATERIAL 1010
// (ttexture.h), and the plug-in ids 5703 and 5616 (ge_prepass.h).
//
// What the file holds, as far as the samples show (see docs/formats/c4d.md):
//   a material is a 5703 chunk. Its name is a STRING in a 110012 child; its colour is a VECTOR under key 2100 in a
//   parameter container (132) under a 110050 child. A texture tag sits in its object's wrapper (5154) and holds
//   key 1010 as a BaseLink: a 14-byte blob that starts "alias2" and is followed by an 8-byte identity. The identity
//   is written as raw bytes inside the material it names, so the link is found by searching the material's bytes.
// Nothing here is copied from another reader; the byte layout is worked out from the public sample scenes.

import type { C4dItem, C4dNode } from "./c4dWalk.ts";

export const MATERIAL_TYPE = 5703;
export const TEXTURE_TAG_TYPE = 5616;
const MATERIAL_COLOR_COLOR = 2100;
const TEXTURETAG_MATERIAL = 1010;
const WRAPPER = 5154;

export interface C4dMaterial {
  name: string;
  color: { r: number; g: number; b: number };
  /** the byte range of the material's chunk in the file, [from, to) */
  from: number;
  to: number;
}

/** The byte ranges of every node: a node runs to the start of its next sibling, or to its parent's end. */
function ranges(node: C4dNode, to: number, out: Map<C4dNode, { from: number; to: number }>) {
  out.set(node, { from: node.at, to });
  node.children.forEach((c, k) => ranges(c, node.children[k + 1]?.at ?? to, out));
}

/** The colour (0..1) a material holds under key 2100, or null when the material has no colour parameter. */
function colourOf(material: C4dNode): { r: number; g: number; b: number } | null {
  const visit = (n: C4dNode): { r: number; g: number; b: number } | null => {
    const it = n.items;
    for (let k = 0; k + 2 < it.length; k++) {
      const key = it[k], ty = it[k + 1], val = it[k + 2];
      if (key.kind === "i32" && key.value === MATERIAL_COLOR_COLOR && ty.kind === "i32" && ty.value === 23 && val.kind === "vec") {
        const [r, g, b] = val.value;
        return { r, g, b };
      }
    }
    for (const c of n.children) {
      const hit = visit(c);
      if (hit) return hit;
    }
    return null;
  };
  return visit(material);
}

/** The first STRING in the material's name record (110012), or "" when it has none. */
function nameOf(material: C4dNode): string {
  for (const c of material.children) {
    if (c.id !== 110012) continue;
    const s = c.items.find((x): x is Extract<C4dItem, { kind: "str" }> => x.kind === "str");
    if (s) return s.text;
  }
  return "";
}

/** The materials of a walked scene that carry a colour, with the byte range each one occupies. */
export function c4dMaterials(root: C4dNode): C4dMaterial[] {
  const r = new Map<C4dNode, { from: number; to: number }>();
  ranges(root, Number.MAX_SAFE_INTEGER, r);
  const out: C4dMaterial[] = [];
  const visit = (n: C4dNode) => {
    if (n.id === MATERIAL_TYPE) {
      const color = colourOf(n);
      const span = r.get(n);
      if (color && span) out.push({ name: nameOf(n), color, from: span.from, to: Math.min(span.to, Number.MAX_SAFE_INTEGER) });
    }
    n.children.forEach(visit);
  };
  visit(root);
  return out;
}

/** The identity a texture tag links to: the 8 bytes after "alias2" in its key 1010 BaseLink, or null. */
function linkIdentity(tag: C4dNode, bytes: Uint8Array): Uint8Array | null {
  for (const c of tag.children) {
    if (c.id !== 110050) continue;
    for (const p of c.children) {
      if (p.id !== 132) continue;
      const it = p.items;
      for (let k = 0; k + 2 < it.length; k++) {
        const key = it[k], ty = it[k + 1], val = it[k + 2];
        if (key.kind !== "i32" || key.value !== TEXTURETAG_MATERIAL || ty.kind !== "i32" || ty.value !== 133 || val.kind !== "blob") continue;
        // the blob: u32 length (14) then "alias2" and the 8 identity bytes
        const at = val.at + 5;
        if (val.length !== 14) return null;
        if (String.fromCharCode(...bytes.subarray(at, at + 6)) !== "alias2") return null;
        return bytes.subarray(at + 6, at + 14);
      }
    }
  }
  return null;
}

/**
 * Gives each object wrapper (5154) the colour of the material its texture tag links to. A tag's link is matched to
 * the material whose bytes hold the same 8-byte identity. Wrappers with no tag, or a tag that names no material read
 * here, are left out (their parts keep the default colour).
 */
export function c4dWrapperColours(root: C4dNode, bytes: Uint8Array, materials: C4dMaterial[]): Map<number, { r: number; g: number; b: number }> {
  const out = new Map<number, { r: number; g: number; b: number }>();
  if (!materials.length) return out;
  const visit = (n: C4dNode, wrapper: number | null) => {
    const here = n.id === WRAPPER ? n.at : wrapper;
    if (n.id === TEXTURE_TAG_TYPE && here !== null) {
      const id = linkIdentity(n, bytes);
      if (id) {
        const hit = materials.find((m) => indexOf(bytes, id, m.from, m.to) >= 0);
        if (hit && !out.has(here)) out.set(here, hit.color);
      }
    }
    n.children.forEach((c) => visit(c, here));
  };
  visit(root, null);
  return out;
}

/** The first offset of `needle` in bytes[from, to), or -1. */
function indexOf(bytes: Uint8Array, needle: Uint8Array, from: number, to: number): number {
  const end = Math.min(to, bytes.length) - needle.length;
  outer: for (let p = from; p <= end; p++) {
    for (let k = 0; k < needle.length; k++) if (bytes[p + k] !== needle[k]) continue outer;
    return p;
  }
  return -1;
}
