//! read.ts's draw-order helpers, on the records' handles: blockOrder (an entity in its block's order, the entities it does not
//! name after them in file order), chainOf (a block's entities along their next links) and inDrawOrder (AutoCAD's sort
//! handles from SORTENTSTABLE). The TypeScript works on Rec objects; these work on their handles, and give the positions
//! of the records in the list, which is what the caller maps back to its records. Step for step with the TypeScript.

use std::collections::{HashMap, HashSet};

use rodeo_format::js;

use crate::records::{BlockHeader, FMap};

/// chainOf: the handles of a block's entities along their next links, from its first to its last (R13 to R2000, where the
/// block header gives both ends). A link to an entity the reader does not hold stops the walk there.
pub fn chain_of(block: Option<&BlockHeader>, links: &FMap<f64>) -> Vec<f64> {
    let Some(block) = block else {
        return Vec::new();
    };
    if block.first == 0.0 {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut seen: HashSet<u64> = HashSet::new();
    let mut cur = block.first;
    while cur != 0.0 && !seen.contains(&js::map_key(cur)) {
        seen.insert(js::map_key(cur));
        out.push(cur);
        if cur == block.last {
            break;
        }
        match links.get(cur) {
            Some(&next) => cur = next,
            None => break,
        }
    }
    out
}

/// blockOrder over the handles of a list: the positions of its records in the block's order. The block's own owned list
/// (or, when it has none, its chain) gives the order of the handles it names; the records it does not name keep file order.
pub fn block_order(handles: &[f64], block: Option<&BlockHeader>, links: &FMap<f64>) -> Vec<usize> {
    let owned: Vec<f64> = match block {
        Some(b) if !b.owned.is_empty() => b.owned.clone(),
        _ => chain_of(block, links),
    };
    if owned.is_empty() {
        return (0..handles.len()).collect();
    }
    let mut by_handle: HashMap<u64, Vec<usize>> = HashMap::new();
    for (i, &h) in handles.iter().enumerate() {
        by_handle.entry(js::map_key(h)).or_default().push(i);
    }
    let mut out: Vec<usize> = Vec::with_capacity(handles.len());
    let mut seen: HashSet<u64> = HashSet::new();
    for handle in owned {
        let key = js::map_key(handle);
        if let Some(rs) = by_handle.get(&key) {
            if !seen.contains(&key) {
                seen.insert(key);
                out.extend(rs.iter().copied());
            }
        }
    }
    for (i, &h) in handles.iter().enumerate() {
        if !seen.contains(&js::map_key(h)) {
            out.push(i);
        }
    }
    out
}

/// inDrawOrder over the handles of a list: the positions in ascending sort handle, where the table gives one (a record
/// with no pair keeps its own handle). The sort is stable, so equal keys keep file order.
pub fn in_draw_order(handles: &[f64], table: Option<&FMap<f64>>) -> Vec<usize> {
    let Some(table) = table.filter(|t| !t.is_empty()) else {
        return (0..handles.len()).collect();
    };
    let mut items: Vec<(f64, usize)> = handles
        .iter()
        .enumerate()
        .map(|(index, &h)| (table.get(h).copied().unwrap_or(h), index))
        .collect();
    // a - b || index a - index b: a NaN difference counts as no difference, as the TypeScript's || does
    js::sort_by(&mut items, |a, b| {
        let d = a.0 - b.0;
        if d.is_nan() || d == 0.0 {
            a.1 as f64 - b.1 as f64
        } else {
            d
        }
    });
    items.into_iter().map(|(_, index)| index).collect()
}
