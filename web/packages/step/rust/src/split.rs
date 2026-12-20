//! ../src/stepSplit.ts step for step: the DATA section's entities (parse), their references (refs_of), the batches a big
//! file is cut into (split_step_with_shapes), the product groupings of the whole file (shapes_of), and the file with the
//! GEOMETRIC_ITEM_SPECIFIC_USAGEs OpenCascade refuses left out (without_face_usages). The tables are the TypeScript's:
//! entity k's data in index order, ids as f64 (a digit run past 2^53 is inexact there too), and the same order of
//! visits, so the batches are the same bytes.

use std::collections::{HashMap, HashSet};

/// The entities that are solids or shells: each one's closure is kept in one batch whole.
pub const ITEMS: [&[u8]; 8] = [
    b"MANIFOLD_SOLID_BREP",
    b"BREP_WITH_VOIDS",
    b"FACETED_BREP",
    b"SHELL_BASED_SURFACE_MODEL",
    b"TRIANGULATED_FACE_SET",
    b"TESSELLATED_SOLID",
    b"TESSELLATED_SHELL",
    b"GEOMETRIC_SET",
];

const NEWLINE: &[u8] = b"\n";
const TAIL: &[u8] = b"\nENDSEC;\nEND-ISO-10303-21;\n";

pub fn is_digit(c: u8) -> bool {
    (48..=57).contains(&c)
}

pub fn is_word(c: u8) -> bool {
    is_digit(c) || (65..=90).contains(&c) || (97..=122).contains(&c) || c == 95
}

fn is_space(c: u8) -> bool {
    c <= 32
}

/// `bytes.subarray(a, b)` for the indices in range (an empty piece when a is past b).
pub fn sub(b: &[u8], a: usize, e: usize) -> &[u8] {
    let e = e.min(b.len());
    if a >= e {
        &b[0..0]
    } else {
        &b[a..e]
    }
}

/// Whether the bytes at `i` spell `word`.
fn spells(b: &[u8], i: usize, word: &[u8]) -> bool {
    i + word.len() <= b.len() && &b[i..i + word.len()] == word
}

/// Where `word` next starts at or after `from` as a word of its own on its left, or None.
fn find_word(b: &[u8], word: &[u8], from: usize) -> Option<usize> {
    let first = word[0];
    let mut i = from;
    while i < b.len() {
        let p = b[i..].iter().position(|&c| c == first)?;
        i += p;
        if (i == 0 || !is_word(b[i - 1])) && spells(b, i, word) {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn skip_space(b: &[u8], mut i: usize, end: usize) -> usize {
    while i < end && is_space(b[i]) {
        i += 1;
    }
    i
}

/// Where the string that opens at `i` ends (past its closing quote); a '' inside it is an escaped quote.
fn skip_string(b: &[u8], i: usize, end: usize) -> usize {
    let mut j = i + 1;
    while j < end {
        if b[j] == 39 {
            if b.get(j + 1) == Some(&39) {
                j += 2;
                continue;
            }
            return j + 1;
        }
        j += 1;
    }
    end
}

/// Where a comment that opens at `i` ends (past its `*/`), or `end`.
fn skip_comment(b: &[u8], i: usize, end: usize) -> usize {
    let mut j = i + 2;
    while j + 1 < end {
        if b[j] == 42 && b[j + 1] == 47 {
            return j + 2;
        }
        j += 1;
    }
    end
}

/// Where the DATA section's entities start: past `ENDSEC;` (the header's end) and the next `DATA [(...)];`.
fn data_start_of(b: &[u8]) -> Option<usize> {
    let n = b.len();
    let mut header = None;
    let mut from = 0;
    while let Some(i) = find_word(b, b"ENDSEC", from) {
        if b.get(skip_space(b, i + 6, n)) == Some(&59) {
            header = Some(i);
            break;
        }
        from = i + 1;
    }
    let header = header?;
    let mut from = header;
    while let Some(i) = find_word(b, b"DATA", from) {
        let mut j = skip_space(b, i + 4, n);
        let mut skip = false;
        if b.get(j) == Some(&40) {
            match b[j..].iter().position(|&c| c == 41) {
                None => skip = true,
                Some(p) => j = skip_space(b, j + p + 1, n),
            }
        }
        if !skip && b.get(j) == Some(&59) {
            return Some(j + 1);
        }
        from = i + 1;
    }
    None
}

/// The index of an entity by id: a table where the ids are dense enough, else a sorted search.
enum Index {
    Table { table: Vec<i32>, max: f64 },
    Sorted { order: Vec<usize> },
}

/// A STEP file's DATA section, its entities in file order, and what refers to what.
pub struct Data<'a> {
    pub bytes: &'a [u8],
    /// where the DATA section's entities start: the header is the bytes up to here
    pub data_start: usize,
    pub n: usize,
    pub ids: Vec<f64>,
    pub start: Vec<usize>,
    pub end: Vec<usize>,
    pub is_item: Vec<bool>,
    /// entity k's references to entities in the file, as indices, are adj[adj_start[k] .. adj_start[k + 1])
    pub adj_start: Vec<usize>,
    pub adj: Vec<usize>,
    index: Index,
}

impl Data<'_> {
    /// The index of the entity with this id, or None (the TypeScript's -1).
    pub fn index_of(&self, id: f64) -> Option<usize> {
        match &self.index {
            Index::Table { table, max } => {
                if id >= 0.0 && id <= *max {
                    let t = table[id as usize];
                    if t >= 0 {
                        Some(t as usize)
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
            Index::Sorted { order } => {
                let mut lo: isize = 0;
                let mut hi: isize = self.n as isize - 1;
                while lo <= hi {
                    let mid = (lo + hi) >> 1;
                    let k = order[mid as usize];
                    let v = self.ids[k];
                    if v == id {
                        return Some(k);
                    }
                    if v < id {
                        lo = mid + 1;
                    } else {
                        hi = mid - 1;
                    }
                }
                None
            }
        }
    }
}

/// A reference from an entity to another, with where it is and whether it sits in a list `( ... )` of its own.
#[derive(Clone, Copy)]
pub struct Ref {
    pub id: f64,
    pub at: usize,
    pub end: usize,
    pub in_list: bool,
}

/// The DATA section's entities. A statement that isn't an entity (ENDSEC; and the like) is passed over.
pub fn parse(b: &[u8]) -> Option<Data<'_>> {
    let data_start = data_start_of(b)?;
    let n = b.len();

    let mut ids: Vec<f64> = Vec::new();
    let mut start: Vec<usize> = Vec::new();
    let mut end: Vec<usize> = Vec::new();
    let mut items: Vec<bool> = Vec::new();
    let mut ref_start: Vec<usize> = Vec::new();
    let mut ref_ids: Vec<f64> = Vec::new();
    // stmt and self: -1 for none (the TypeScript's -1)
    let mut stmt: isize = -1;
    let mut own: f64 = -1.0;
    let mut item = false;
    let mut stmt_refs: usize = 0;
    let mut i = data_start;
    while i < n {
        let c = b[i];
        if c == 39 {
            if stmt < 0 {
                stmt = i as isize;
            }
            i = skip_string(b, i, n);
            continue;
        }
        if c == 47 && b.get(i + 1) == Some(&42) {
            i = skip_comment(b, i, n);
            continue;
        }
        if c == 59 {
            if stmt >= 0 && b[stmt as usize] == 35 && own >= 0.0 {
                ids.push(own);
                start.push(stmt as usize);
                end.push(i + 1);
                items.push(item);
                ref_start.push(stmt_refs);
                stmt_refs = ref_ids.len();
            } else {
                // a statement that isn't an entity keeps none of its references
                ref_ids.truncate(stmt_refs);
            }
            stmt = -1;
            own = -1.0;
            item = false;
            i += 1;
            continue;
        }
        if c == 35 {
            let mut j = i + 1;
            let mut id = 0.0f64;
            while j < n && is_digit(b[j]) {
                id = id * 10.0 + (b[j] - 48) as f64;
                j += 1;
            }
            if stmt < 0 {
                stmt = i as isize;
            }
            if i as isize == stmt {
                own = if j > i + 1 { id } else { -1.0 };
            } else if j > i + 1 {
                ref_ids.push(id);
            }
            i = j;
            continue;
        }
        if c > 32 {
            if stmt < 0 {
                stmt = i as isize;
            }
            if (65..=90).contains(&c) && (i == 0 || !is_word(b[i - 1])) {
                let mut j = i;
                while j < n && is_word(b[j]) {
                    j += 1;
                }
                if b.get(skip_space(b, j, n)) == Some(&40) && ITEMS.contains(&&b[i..j]) {
                    item = true;
                }
                i = j;
                continue;
            }
        }
        i += 1;
    }
    ref_start.push(stmt_refs);

    let count = ids.len();
    let mut max_id = 0.0f64;
    for &v in &ids {
        if v > max_id {
            max_id = v;
        }
    }
    let index = if max_id <= 4.0 * count as f64 + 1_000_000.0 {
        let mut table = vec![-1i32; max_id as usize + 1];
        for (k, &v) in ids.iter().enumerate() {
            table[v as usize] = k as i32;
        }
        Index::Table { table, max: max_id }
    } else {
        let mut order: Vec<usize> = (0..count).collect();
        // ids ascending, a repeated id's later entity first: a total order, so any correct sort gives the same one
        order.sort_by(|&a, &b| ids[a].partial_cmp(&ids[b]).unwrap_or(std::cmp::Ordering::Equal).then(b.cmp(&a)));
        Index::Sorted { order }
    };

    let mut data = Data {
        bytes: b,
        data_start,
        n: count,
        ids,
        start,
        end,
        is_item: items,
        adj_start: Vec::new(),
        adj: Vec::new(),
        index,
    };
    let mut adj_start = vec![0usize; count + 1];
    let mut adj: Vec<usize> = Vec::new();
    for k in 0..count {
        adj_start[k] = adj.len();
        for r in ref_start[k]..ref_start[k + 1] {
            if let Some(j) = data.index_of(ref_ids[r]) {
                adj.push(j);
            }
        }
    }
    adj_start[count] = adj.len();
    data.adj_start = adj_start;
    data.adj = adj;
    Some(data)
}

/// The references an entity makes, each marked as in a list (a bare `( ... )`) or not (an entity's own arguments).
pub fn refs_of(d: &Data, k: usize) -> Vec<Ref> {
    let b = d.bytes;
    let mut out = Vec::new();
    let mut stack: Vec<bool> = Vec::new();
    let mut prev: u8 = 0;
    let end = d.end[k];
    let mut i = d.start[k];
    while i < end {
        let c = b[i];
        if c == 39 {
            i = skip_string(b, i, end);
            prev = 39;
            continue;
        }
        if c == 47 && b.get(i + 1) == Some(&42) {
            i = skip_comment(b, i, end);
            continue;
        }
        if c == 40 {
            // a list opens after a comma, an equals sign or another bracket; an entity's arguments after its name
            stack.push(!is_word(prev));
            prev = c;
            i += 1;
            continue;
        }
        if c == 41 {
            stack.pop();
            prev = c;
            i += 1;
            continue;
        }
        if c == 35 {
            let mut j = i + 1;
            let mut id = 0.0f64;
            while j < end && is_digit(b[j]) {
                id = id * 10.0 + (b[j] - 48) as f64;
                j += 1;
            }
            if j > i + 1 && i != d.start[k] {
                out.push(Ref { id, at: i, end: j, in_list: stack.last() == Some(&true) });
            }
            prev = 48;
            i = j;
            continue;
        }
        if c > 32 {
            prev = c;
        }
        i += 1;
    }
    out
}

/// The byte at an index that may be negative or past the end (JavaScript's `bytes[i]`, undefined there).
fn byte_at(b: &[u8], i: i64) -> Option<u8> {
    if i >= 0 && (i as usize) < b.len() {
        Some(b[i as usize])
    } else {
        None
    }
}

/// TypedArray.prototype.fill(1, start, end) on `cut`: negative indices count from the end, and the range is clamped.
fn js_fill(cut: &mut [bool], start: i64, end: i64) {
    let len = cut.len() as i64;
    let rel = |v: i64| if v < 0 { (len + v).max(0) } else { v.min(len) };
    let (a, e) = (rel(start), rel(end));
    let mut x = a;
    while x < e {
        cut[x as usize] = true;
        x += 1;
    }
}

/// The entity's bytes with its references to `gone` removed from its lists (a removed reference takes its comma with it).
pub fn without_refs(d: &Data, k: usize, refs: &[Ref], gone: &dyn Fn(f64) -> bool) -> Vec<u8> {
    let s = d.start[k] as i64;
    let e = d.end[k] as i64;
    let b = d.bytes;
    let len = (e - s) as usize;
    let ws = |i: i64, step: i64| -> i64 {
        let mut j = i;
        while j >= s && j < e && is_space(b[j as usize]) {
            j += step;
        }
        j
    };
    let mut cut = vec![false; len];
    for r in refs {
        if !r.in_list || !gone(r.id) {
            continue;
        }
        let mut a = r.at as i64 - s;
        let mut bb = r.end as i64 - s;
        let after = ws(r.end as i64, 1);
        if byte_at(b, after) == Some(44) {
            bb = after + 1 - s;
        } else {
            let before = ws(r.at as i64 - 1, -1);
            if byte_at(b, before) == Some(44) {
                a = before - s;
            }
        }
        js_fill(&mut cut, a, bb);
    }
    let mut out = Vec::with_capacity(len);
    for x in 0..len {
        if !cut[x] {
            out.push(b[s as usize + x]);
        }
    }
    out
}

/// The number of `(\s*)` matches in the bytes read as Latin-1 (\s is ASCII whitespace and U+00A0 there).
fn empties(b: &[u8]) -> usize {
    let is_ws = |c: u8| (9..=13).contains(&c) || c == 32 || c == 0xa0;
    let mut count = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] == 40 {
            let mut j = i + 1;
            while j < b.len() && is_ws(b[j]) {
                j += 1;
            }
            if j < b.len() && b[j] == 41 {
                count += 1;
                i = j + 1;
                continue;
            }
        }
        i += 1;
    }
    count
}

/// Whether removing the entity's references to `gone` (without_refs) leaves one of its lists empty: a `()` that was not there.
fn empties_list(d: &Data, k: usize, gone: &dyn Fn(f64) -> bool) -> bool {
    let refs = refs_of(d, k);
    if !refs.iter().any(|r| r.in_list && gone(r.id)) {
        return false;
    }
    let before = empties(&d.bytes[d.start[k]..d.end[k]]);
    let after = empties(&without_refs(d, k, &refs, gone));
    after > before
}

/// The batches of a parsed file: each batch is the header, the solids and shells of the batch with what each refers to,
/// and the skeleton, each as bytes of the file.
fn split_data(bytes: &[u8], d: &Data, target: f64) -> Vec<Vec<u8>> {
    let n = d.n;
    let size = |k: usize| (d.end[k] - d.start[k]) as f64 + 1.0;
    let adj = &d.adj;
    let adj_start = &d.adj_start;

    // the entities `root` reaches that are not yet in `mark`; each is marked and listed. A solid or shell that an
    // earlier batch holds (`held`) is not taken again.
    let reach = |root: usize, mark: &mut [bool], held: &[bool], mut added: Option<&mut Vec<usize>>| -> f64 {
        let mut total = 0.0;
        let mut stack = vec![root];
        while let Some(k) = stack.pop() {
            if mark[k] || (k != root && held[k]) {
                continue;
            }
            mark[k] = true;
            if let Some(a) = added.as_mut() {
                a.push(k);
            }
            total += size(k);
            for r in adj_start[k]..adj_start[k + 1] {
                if !mark[adj[r]] {
                    stack.push(adj[r]);
                }
            }
        }
        total
    };

    let items: Vec<usize> = (0..n).filter(|&k| d.is_item[k]).collect();
    let mut under_items = vec![false; n];
    let none = vec![false; n];
    for &item in &items {
        reach(item, &mut under_items[..], &none[..], None);
    }
    let mut skeleton: Vec<usize> = Vec::new();
    let mut skeleton_size = 0.0;
    for k in 0..n {
        if under_items[k] {
            continue;
        }
        skeleton.push(k);
        skeleton_size += size(k);
    }

    // greedy: each solid or shell joins the batch as long as the batch stays within the target
    let budget = target - skeleton_size;
    let mut batches: Vec<Vec<usize>> = Vec::new();
    let mut placed = vec![false; n];
    let mut cur: Vec<usize> = Vec::new();
    let mut mark = vec![false; n];
    let mut cur_size = 0.0;
    for &item in &items {
        if placed[item] {
            continue;
        }
        let mut added: Vec<usize> = Vec::new();
        let mut add = reach(item, &mut mark[..], &placed[..], Some(&mut added));
        if cur_size + add > budget && !cur.is_empty() {
            batches.push(std::mem::take(&mut cur));
            cur_size = 0.0;
            mark = vec![false; n];
            added = Vec::new();
            add = reach(item, &mut mark[..], &placed[..], Some(&mut added));
        }
        cur.extend_from_slice(&added);
        cur_size += add;
        for &k in &added {
            if d.is_item[k] {
                placed[k] = true;
            }
        }
    }
    if !cur.is_empty() {
        batches.push(cur);
    }

    let header = sub(bytes, 0, d.data_start);
    let mut keep = vec![false; n];
    let misses_some = |keep: &[bool], k: usize| -> bool { (adj_start[k]..adj_start[k + 1]).any(|r| !keep[adj[r]]) };

    let mut out = Vec::with_capacity(batches.len());
    for closure in &batches {
        keep.iter_mut().for_each(|x| *x = false);
        for &k in &skeleton {
            keep[k] = true;
        }
        for &k in closure {
            keep[k] = true;
        }
        // what refers to a missing entity outside a list goes too, and what refers to that, until none does; so does
        // an entity whose list the batch empties
        let mut candidates: Vec<usize> = skeleton.clone();
        let mut changed = true;
        while changed {
            changed = false;
            for idx in 0..candidates.len() {
                let k = candidates[idx];
                if !keep[k] || !misses_some(&keep, k) {
                    continue;
                }
                let gone = |id: f64| matches!(d.index_of(id), Some(j) if !keep[j]);
                let refs = refs_of(d, k);
                if refs.iter().any(|r| !r.in_list && gone(r.id)) || empties_list(d, k, &gone) {
                    keep[k] = false;
                    changed = true;
                }
            }
            if !changed {
                break;
            }
            candidates = (0..n).filter(|&k| keep[k] && misses_some(&keep, k)).collect();
        }

        let mut pieces: Vec<u8> = Vec::with_capacity(header.len());
        pieces.extend_from_slice(header);
        for k in 0..n {
            if !keep[k] {
                continue;
            }
            pieces.extend_from_slice(NEWLINE);
            let gone = |id: f64| matches!(d.index_of(id), Some(j) if !keep[j]);
            let refs = if misses_some(&keep, k) { Some(refs_of(d, k)) } else { None };
            match refs {
                Some(refs) if refs.iter().any(|r| r.in_list && gone(r.id)) => {
                    pieces.extend_from_slice(&without_refs(d, k, &refs, &gone));
                }
                _ => pieces.extend_from_slice(sub(bytes, d.start[k], d.end[k])),
            }
        }
        pieces.extend_from_slice(TAIL);
        out.push(pieces);
    }
    out
}

/// The file cut into batches of about `target` bytes (a batch with one solid bigger than that is kept whole), and the
/// whole file's product groupings (shapes_of), from the same parse; None when the file is within `target`, or has no
/// solid or shell to split by. (splitStepWithShapes; `bytes.length <= target` is the caller's test.)
pub fn split_step_with_shapes(bytes: &[u8], target: f64) -> Option<(Vec<Vec<u8>>, ProductShapes)> {
    if bytes.len() as f64 <= target {
        return None;
    }
    let d = parse(bytes)?;
    if !d.is_item.iter().any(|&x| x) {
        return None;
    }
    let batches = split_data(bytes, &d, target);
    let shapes = shapes_of(&d);
    Some((batches, shapes))
}

/// The type word of entity k (its name after its `#n =`), empty for a complex entity whose statement opens with a bracket.
pub fn type_of<'a>(d: &Data<'a>, k: usize) -> &'a [u8] {
    let b = d.bytes;
    let end = d.end[k];
    let mut i = d.start[k];
    while i < end && b[i] != 61 {
        i += 1;
    }
    i = skip_space(b, i + 1, end);
    if i >= end {
        return &b[0..0];
    }
    let s = i;
    while i < end && is_word(b[i]) {
        i += 1;
    }
    &b[s..i]
}

/// The file with each GEOMETRIC_ITEM_SPECIFIC_USAGE that names an ADVANCED_FACE as its definition left out. A usage that
/// something else refers to is kept. Only a file that also holds a DATUM_SYSTEM is parsed for them. Returns the bytes as
/// they are when there is none to leave out.
pub fn without_face_usages(bytes: &[u8]) -> Vec<u8> {
    if find_word(bytes, b"GEOMETRIC_ITEM_SPECIFIC_USAGE", 0).is_none() || find_word(bytes, b"DATUM_SYSTEM", 0).is_none() {
        return bytes.to_vec();
    }
    let Some(d) = parse(bytes) else {
        return bytes.to_vec();
    };
    let n = d.n;
    let mut referred = vec![false; n];
    for &r in &d.adj {
        referred[r] = true;
    }
    let mut cuts: Vec<usize> = Vec::new();
    for k in 0..n {
        if referred[k] || type_of(&d, k) != b"GEOMETRIC_ITEM_SPECIFIC_USAGE" {
            continue;
        }
        // item, representation and definition: the definition is the fifth argument, the last reference
        let refs = refs_of(&d, k);
        let Some(def) = refs.last().copied() else {
            continue;
        };
        if refs.len() != 3 || def.in_list {
            continue;
        }
        let Some(j) = d.index_of(def.id) else {
            continue;
        };
        if type_of(&d, j) != b"ADVANCED_FACE" {
            continue;
        }
        cuts.push(k);
    }
    if cuts.is_empty() {
        return bytes.to_vec();
    }
    let mut pieces: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut at = 0usize;
    for &k in &cuts {
        let s = d.start[k];
        let mut e = d.end[k];
        if bytes.get(e) == Some(&10) {
            e += 1;
        }
        pieces.extend_from_slice(sub(bytes, at, s));
        at = e;
    }
    pieces.extend_from_slice(sub(bytes, at, bytes.len()));
    pieces
}

/// How OpenCascade groups a STEP file's solids and shells, as a whole read gives them (step.ts names a batch's parts so).
/// `groups` holds each product definition whose shape is two or more representations that each hold a B-rep solid or
/// shell; `compound` holds each B-rep item whose representation holds two or more of them. Both in the TypeScript's
/// insertion order.
pub struct ProductShapes {
    pub groups: Vec<f64>,
    pub compound: Vec<f64>,
}

const BREP_ITEMS: [&[u8]; 4] = [b"MANIFOLD_SOLID_BREP", b"BREP_WITH_VOIDS", b"FACETED_BREP", b"SHELL_BASED_SURFACE_MODEL"];

/// The items of a representation that are placements and points, not shapes: AXIS2_PLACEMENT* and exactly CARTESIAN_POINT
/// and DIRECTION.
fn not_shape(t: &[u8]) -> bool {
    t.starts_with(b"AXIS2_PLACEMENT") || t == b"CARTESIAN_POINT" || t == b"DIRECTION"
}

/// A set of numbers that keeps its insertion order (a Set in the TypeScript).
struct OrderedSet {
    seen: HashSet<u64>,
    items: Vec<f64>,
}
impl OrderedSet {
    fn new() -> Self {
        OrderedSet { seen: HashSet::new(), items: Vec::new() }
    }
    fn insert(&mut self, v: f64) {
        if self.seen.insert(v.to_bits()) {
            self.items.push(v);
        }
    }
}

/// The product groupings of a parsed file (shapesOfData): one pass over its entities for their types, then the few that matter.
pub fn shapes_of(d: &Data) -> ProductShapes {
    let mut groups = OrderedSet::new();
    let mut compound = OrderedSet::new();
    // each PRODUCT_DEFINITION_SHAPE's definition, by its own entity number; the shape definition representations; the
    // representations related by a SHAPE_REPRESENTATION_RELATIONSHIP; and the shape representations
    let mut definition_of_shape: HashMap<u64, f64> = HashMap::new();
    let mut shape_reps: Vec<(f64, f64)> = Vec::new();
    let mut linked: HashMap<u64, Vec<f64>> = HashMap::new();
    let mut reps: Vec<usize> = Vec::new();
    for k in 0..d.n {
        let t = type_of(d, k);
        if t == b"PRODUCT_DEFINITION_SHAPE" {
            if let Some(first) = refs_of(d, k).first() {
                definition_of_shape.insert(d.ids[k].to_bits(), first.id);
            }
        } else if t == b"SHAPE_DEFINITION_REPRESENTATION" {
            let refs = refs_of(d, k);
            if refs.len() >= 2 {
                shape_reps.push((refs[0].id, refs[1].id));
            }
        } else if t == b"SHAPE_REPRESENTATION_RELATIONSHIP" {
            let refs = refs_of(d, k);
            if refs.len() < 2 {
                continue;
            }
            let (a, bb) = (refs[0].id, refs[1].id);
            linked.entry(a.to_bits()).or_default().push(bb);
            linked.entry(bb.to_bits()).or_default().push(a);
        } else if t.ends_with(b"SHAPE_REPRESENTATION") {
            reps.push(k);
        }
    }
    // the representations of each definition, in the order the definitions first appear
    let mut order: Vec<f64> = Vec::new();
    let mut reps_of: HashMap<u64, OrderedSet> = HashMap::new();
    for &(shape, rep) in &shape_reps {
        let Some(&definition) = definition_of_shape.get(&shape.to_bits()) else {
            continue;
        };
        let entry = reps_of.entry(definition.to_bits()).or_insert_with(|| {
            order.push(definition);
            OrderedSet::new()
        });
        entry.insert(rep);
    }
    // each representation's B-rep items, and whether it holds any shape at all
    let mut shape_in: HashSet<u64> = HashSet::new();
    for &k in &reps {
        let mut items: Vec<f64> = Vec::new();
        let mut shape = false;
        for r in refs_of(d, k) {
            if !r.in_list {
                continue;
            }
            let Some(at) = d.index_of(r.id) else {
                continue;
            };
            let t = type_of(d, at);
            if BREP_ITEMS.contains(&t) {
                items.push(r.id);
            }
            if !not_shape(t) {
                shape = true;
            }
        }
        if shape {
            shape_in.insert(d.ids[k].to_bits());
        }
        if items.len() >= 2 {
            for id in items {
                compound.insert(id);
            }
        }
    }
    for definition in &order {
        let own = &reps_of[&definition.to_bits()];
        let mut all: HashSet<u64> = HashSet::new();
        for &rep in &own.items {
            all.insert(rep.to_bits());
            for &other in linked.get(&rep.to_bits()).map(|v| v.as_slice()).unwrap_or(&[]) {
                all.insert(other.to_bits());
            }
        }
        let with_shape = all.iter().filter(|b| shape_in.contains(*b)).count();
        if with_shape >= 2 {
            groups.insert(*definition);
        }
    }
    ProductShapes { groups: groups.items, compound: compound.items }
}

/// The product groupings of a whole STEP file (productShapesOf), from its bytes.
pub fn product_shapes_of(bytes: &[u8]) -> ProductShapes {
    match parse(bytes) {
        Some(d) => shapes_of(&d),
        None => ProductShapes { groups: Vec::new(), compound: Vec::new() },
    }
}
