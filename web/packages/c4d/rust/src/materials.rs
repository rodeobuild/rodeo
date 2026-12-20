//! c4dMaterials.ts: the standard materials that carry a colour (5703), and the texture tags (5616) that link each
//! object wrapper (5154) to one of them by the 8 identity bytes its link holds, found inside the material's bytes.

use crate::walk::{Item, Walk};
use std::collections::HashMap;

pub const MATERIAL_TYPE: u32 = 5703;
pub const TEXTURE_TAG_TYPE: u32 = 5616;
const TEXTURETAG_MATERIAL: i32 = 1010;
const WRAPPER: u32 = 5154;

/// C4dMaterial: its name, its colour (0..1, r g b), and the byte range of its chunk in the file, [from, to).
pub struct Material {
    pub name: String,
    pub color: [f64; 3],
    pub from: usize,
    pub to: usize,
}

/// ranges(): each node's byte range, a node running to the start of its next sibling, or to its parent's end.
/// Indexed by node.
fn ranges(w: &Walk, node: usize, to: usize, out: &mut [(usize, usize)]) {
    out[node] = (w.nodes[node].at, to);
    let kids = w.kids(node);
    for k in 0..kids.len() {
        let next_to = match kids.get(k + 1) {
            Some(&n) => w.nodes[n].at,
            None => to,
        };
        ranges(w, kids[k], next_to, out);
    }
}

/// colourOf(): the colour a material holds under key 2100, or None.
fn colour_of(w: &Walk, n: usize) -> Option<[f64; 3]> {
    let it = &w.nodes[n].items;
    if it.len() >= 3 {
        for k in 0..it.len() - 2 {
            if let (Item::I32 { value: 2100, .. }, Item::I32 { value: 23, .. }, Item::Vec3 { value, .. }) = (&it[k], &it[k + 1], &it[k + 2]) {
                return Some(*value);
            }
        }
    }
    for &c in w.kids(n) {
        if let Some(hit) = colour_of(w, c) {
            return Some(hit);
        }
    }
    None
}

/// nameOf(): the first STRING in the material's name record (110012), or "" when it has none.
fn name_of(w: &Walk, material: usize) -> String {
    for &c in w.kids(material) {
        if w.nodes[c].id != 110012 {
            continue;
        }
        if let Some(s) = w.first_str(c) {
            return s.to_string();
        }
    }
    String::new()
}

fn collect(w: &Walk, n: usize, r: &[(usize, usize)], out: &mut Vec<Material>) {
    if w.nodes[n].id == MATERIAL_TYPE {
        if let Some(color) = colour_of(w, n) {
            let (from, to) = r[n];
            out.push(Material { name: name_of(w, n), color, from, to });
        }
    }
    for &c in w.kids(n) {
        collect(w, c, r, out);
    }
}

/// c4dMaterials(): the materials of a walked scene that carry a colour, in file order, with their byte ranges.
pub fn materials(w: &Walk) -> Vec<Material> {
    let mut r = vec![(0usize, 0usize); w.nodes.len()];
    ranges(w, w.root, usize::MAX, &mut r);
    let mut out = Vec::new();
    collect(w, w.root, &r, &mut out);
    out
}

/// linkIdentity(): the 8 bytes after "alias2" in a texture tag's key 1010 BaseLink, or None.
fn link_identity(w: &Walk, tag: usize, bytes: &[u8]) -> Option<Vec<u8>> {
    for &c in w.kids(tag) {
        if w.nodes[c].id != 110050 {
            continue;
        }
        for &p in w.kids(c) {
            if w.nodes[p].id != 132 {
                continue;
            }
            let it = &w.nodes[p].items;
            if it.len() < 3 {
                continue;
            }
            for k in 0..it.len() - 2 {
                let (Item::I32 { value: key, .. }, Item::I32 { value: 133, .. }, Item::Blob { length, at }) = (&it[k], &it[k + 1], &it[k + 2]) else {
                    continue;
                };
                if *key != TEXTURETAG_MATERIAL {
                    continue;
                }
                // the blob: u32 length (14) then "alias2" and the 8 identity bytes
                if *length != 14 {
                    return None;
                }
                let at = at + 5;
                if at + 6 > bytes.len() {
                    return None;
                }
                if &bytes[at..at + 6] != b"alias2" {
                    return None;
                }
                let end = (at + 14).min(bytes.len());
                return Some(bytes[at + 6..end].to_vec());
            }
        }
    }
    None
}

/// indexOf(): the first offset of `needle` in bytes[from, to), or -1.
fn index_of(bytes: &[u8], needle: &[u8], from: usize, to: usize) -> i64 {
    let end = to.min(bytes.len()) as i64 - needle.len() as i64;
    let mut p = from as i64;
    while p <= end {
        let q = p as usize;
        if needle.iter().enumerate().all(|(k, &x)| bytes[q + k] == x) {
            return p;
        }
        p += 1;
    }
    -1
}

fn wrapper_visit(
    w: &Walk,
    n: usize,
    wrapper: Option<i64>,
    bytes: &[u8],
    materials: &[Material],
    out: &mut HashMap<i64, [f64; 3]>,
) {
    let here = if w.nodes[n].id == WRAPPER { Some(w.nodes[n].at as i64) } else { wrapper };
    if w.nodes[n].id == TEXTURE_TAG_TYPE {
        if let Some(h) = here {
            if let Some(id) = link_identity(w, n, bytes) {
                let hit = materials.iter().find(|m| index_of(bytes, &id, m.from, m.to) >= 0);
                if let Some(m) = hit {
                    if !out.contains_key(&h) {
                        out.insert(h, m.color);
                    }
                }
            }
        }
    }
    for &c in w.kids(n) {
        wrapper_visit(w, c, here, bytes, materials, out);
    }
}

/// c4dWrapperColours(): each object wrapper's colour, from the material its texture tag links to. Keyed by the
/// wrapper's offset. Read by key only, never iterated.
pub fn wrapper_colours(w: &Walk, bytes: &[u8], materials: &[Material]) -> HashMap<i64, [f64; 3]> {
    let mut out = HashMap::new();
    if materials.is_empty() {
        return out;
    }
    wrapper_visit(w, w.root, None, bytes, materials, &mut out);
    out
}
