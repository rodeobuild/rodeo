// The match of a drawing's objects to a Rhino file's prints (packages/rhino/src/rhinoTrip.ts's matchRhinoTs, op 66).
// The TypeScript flattens everything the match reads into typed arrays, once per export, and interns the strings (ids,
// tags, names, texts) as numbers, so equal strings are equal numbers. This module then runs the TypeScript's loops in its
// order: the prints of each kind sorted by js::sort_by, the binary search for where a match can start, the first match
// (a print on the class's layer wins), the blocks of the model's symbols, and the gone list. Every product and sum is
// taken in the TypeScript's order; Math.min, Math.max, Math.log2, Math.pow and Math.hypot are JavaScript's own.

use crate::walk::nums;
use rodeo_format::{js, Obj, Value};

const INF: f64 = f64::INFINITY;

/// Kinds, as the TypeScript numbers them: faces, path, arc, text, point, instance.
const FACES: i32 = 0;
const ARC: i32 = 2;
const TEXT: i32 = 3;
const INSTANCE: i32 = 5;
const KINDS: usize = 6;

/// `v[i]` as JavaScript reads it: past the end, undefined, which arithmetic makes NaN.
fn gf(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// An i32 array's value at `i`, or `dflt` past its end.
fn gi(v: &[i32], i: usize, dflt: i32) -> i32 {
    v.get(i).copied().unwrap_or(dflt)
}

fn f64s(v: &Value) -> &[f64] {
    match v {
        Value::F64s(x) => x,
        _ => &[],
    }
}

fn i32s(v: &Value) -> &[i32] {
    match v {
        Value::I32s(x) => x,
        _ => &[],
    }
}

/// rhinoTrip.ts's slack: four single-precision steps at the value's distance, and 1e-6 more.
fn slack(v: f64) -> f64 {
    let x = v.abs();
    if x > 0.0 {
        4.0 * js::pow(2.0, js::log2(x).floor() - 23.0) + 1e-6
    } else {
        1e-6
    }
}

/// closeBox: whether two boxes reach as far, each side within the first box's slack.
fn close_box(a: &[f64], b: &[f64]) -> bool {
    for k in 0..6 {
        if !((a[k] - b[k]).abs() <= slack(a[k])) {
            return false;
        }
    }
    true
}

/// closeArea: two areas the same within 0.2%.
fn close_area(a: f64, b: f64) -> bool {
    (a - b).abs() <= 2e-3 * js::max(a, b) + 1e-6
}

/// A file's print, as the TypeScript keeps it (the strings as codes).
struct Print {
    kind: i32,
    bx: [f64; 6],
    size: f64,
    more: f64,
    text: i32,
    tag: i32,
    sym: i32,
    matrix: Option<[f64; 12]>,
    eligible: bool,
}

/// A drawing object or 2D object to match (its box and area come from its pieces when it has a group).
struct Query {
    more: f64,
    text: i32,
    tag: i32,
    sym: i32,
    matrix: Option<[f64; 12]>,
}

/// piecesPrint over each group: the pieces of a group in order, their triangles' reach and area.
fn group_prints(tri: &[f64], piece_end: &[i32], group_pieces: &[i32]) -> (Vec<[f64; 6]>, Vec<f64>) {
    let mut boxes = Vec::with_capacity(group_pieces.len());
    let mut areas = Vec::with_capacity(group_pieces.len());
    let mut p = 0usize;
    for &count in group_pieces {
        let mut b = [INF, INF, INF, -INF, -INF, -INF];
        let mut area = 0.0;
        for _ in 0..count.max(0) {
            let s = if p == 0 { 0 } else { gi(piece_end, p - 1, 0).max(0) as usize };
            let e = gi(piece_end, p, 0).max(0) as usize;
            let mut g = s;
            // JavaScript's loop: each triangle whole within the piece (i + 8 < length), nine numbers a step
            while g + 8 < e {
                for c in 0..3 {
                    let x = gf(tri, g + 3 * c);
                    let y = gf(tri, g + 3 * c + 1);
                    let z = gf(tri, g + 3 * c + 2);
                    b[0] = js::min(b[0], x);
                    b[1] = js::min(b[1], y);
                    b[2] = js::min(b[2], z);
                    b[3] = js::max(b[3], x);
                    b[4] = js::max(b[4], y);
                    b[5] = js::max(b[5], z);
                }
                area += tri_area(tri, g, g + 3, g + 6);
                g += 9;
            }
            p += 1;
        }
        boxes.push(b);
        areas.push(area);
    }
    (boxes, areas)
}

/// triangleArea: the triangle whose corners start at a, b and c in `v`.
fn tri_area(v: &[f64], a: usize, b: usize, c: usize) -> f64 {
    let ux = gf(v, b) - gf(v, a);
    let uy = gf(v, b + 1) - gf(v, a + 1);
    let uz = gf(v, b + 2) - gf(v, a + 2);
    let wx = gf(v, c) - gf(v, a);
    let wy = gf(v, c + 1) - gf(v, a + 1);
    let wz = gf(v, c + 2) - gf(v, a + 2);
    js::hypot3(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2.0
}

/// rhinoTrip.ts's facesPrint over each group, operation 73: `flat` holds the groups' pieces one after another (each
/// piece a fan of points, x y z, as meshPieces makes it, before single precision), `lens` each piece's float count and
/// `groups` each group's piece count. Each piece is rounded to single precision (Math.fround); the answer per group is
/// its reach (x0, y0, z0, x1, y1, z1) and its area, as seven numbers.
pub fn print_groups_value(flat: &Value, lens: &Value, groups: &Value) -> Value {
    let all: Vec<f64> = nums(flat).iter().map(|&v| (v as f32) as f64).collect();
    let lens = nums(lens);
    let groups = nums(groups);
    let mut out = Vec::with_capacity(groups.len());
    let (mut at, mut piece) = (0usize, 0usize);
    for g in groups {
        let mut b = [INF, INF, INF, -INF, -INF, -INF];
        let mut area = 0.0;
        for _ in 0..(g.max(0.0) as usize) {
            let n = lens.get(piece).map_or(0, |&n| n.max(0.0) as usize);
            piece += 1;
            let start = at.min(all.len());
            let end = at.saturating_add(n).min(all.len());
            at = at.saturating_add(n);
            let c = &all[start..end];
            // JavaScript's loops: each corner of the fan's points (i + 2 < length), then each fan triangle after the first
            let mut i = 0;
            while i + 2 < c.len() {
                b[0] = js::min(b[0], c[i]);
                b[1] = js::min(b[1], c[i + 1]);
                b[2] = js::min(b[2], c[i + 2]);
                b[3] = js::max(b[3], c[i]);
                b[4] = js::max(b[4], c[i + 1]);
                b[5] = js::max(b[5], c[i + 2]);
                i += 3;
            }
            let mut i = 3;
            while i + 5 < c.len() {
                area += tri_area(c, 0, i, i + 3);
                i += 3;
            }
        }
        out.push(Value::Nums(vec![b[0], b[1], b[2], b[3], b[4], b[5], area]));
    }
    Value::Arr(out)
}

/// block_of: the drawing symbol's block code (the id of the file's block it is, null for none, undefined past the
/// model's symbols), as rhinoTrip.ts's `blocks[mine.symbol]`: -2 for undefined, -1 for null, else the id's code.
fn block_code(blocks: &[i32], sid_code: &[i32], sym: i32) -> i32 {
    if sym < 0 || sym as usize >= blocks.len() {
        return -2;
    }
    let b = blocks[sym as usize];
    if b < 0 {
        -1
    } else {
        gi(sid_code, b as usize, -2)
    }
}

/// same: whether a print of the drawing's matches one of the file's of the same kind.
fn same(p: &Print, mine: &Query, mbox: &[f64; 6], msize: f64) -> bool {
    if !close_box(&p.bx, mbox) {
        return false;
    }
    match p.kind {
        FACES => close_area(p.size, msize),
        ARC => (p.size - msize).abs() <= slack(p.size) && (p.more - mine.more).abs() <= 1e-6,
        TEXT => p.text == mine.text,
        INSTANCE => match (&p.matrix, &mine.matrix) {
            (Some(a), Some(b)) => (0..12).all(|k| (a[k] - b[k]).abs() <= if k >= 9 { slack(a[k]) } else { 1e-9 }),
            _ => false,
        },
        _ => true,
    }
}

/// matchRhinoTs in one call. Inputs, by position (all typed arrays; n is the count of prints, q of queries, m of model
/// symbols, s of the file's symbols, and g of groups):
///   0 tri F64s: every triangle coordinate of every group's pieces, in order
///   1 pieceEnd I32s: the end of each piece in tri (the start is the previous piece's end)
///   2 groupPieces I32s: how many pieces each group holds, in order
///   3 pKind I32s (n) 4 pBox F64s (6n) 5 pSize F64s (n) 6 pMore F64s (n) 7 pTag I32s (n) 8 pText I32s (n)
///   9 pSym I32s (n: the code of the print's symbol's id, -2 for undefined) 10 pMatrix F64s (12n)
///   11 pFlags I32s (n: bit 0 has a matrix, bit 1 eligible for gone)
///   12 sBox F64s (6s) 13 sHasBox I32s (s) 14 sArea F64s (s) 15 sParts I32s (s) 16 sName I32s (s)
///   17 sIdOk I32s (s: 1 when the id is non-empty) 18 sIdCode I32s (s)
///   19 mGroup I32s (m: the group of the symbol's parts, -1 for none) 20 mParts I32s (m) 21 mName I32s (m)
///   22 qKind I32s (q) 23 qBox F64s (6q) 24 qSize F64s (q) 25 qMore F64s (q) 26 qText I32s (q) 27 qTag I32s (q)
///   28 qSym I32s (q: the model symbol's index, -1 when undefined) 29 qMatrix F64s (12q) 30 qGroup I32s (q: -1 for none)
///   31 qFlags I32s (q: bit 0 has a matrix)
/// Output: match (I32s, per query: the print's index, or -1), gone (I32s: the prints taken out, in order),
/// blocks (I32s, per model symbol: the file's symbol's index, or -1).
pub fn match_rhino(input: &Value) -> Value {
    let tri = f64s(input.at(0));
    let piece_end = i32s(input.at(1));
    let group_pieces = i32s(input.at(2));
    let (gbox, garea) = group_prints(tri, piece_end, group_pieces);

    // the file's symbols
    let s_box = f64s(input.at(12));
    let s_has_box = i32s(input.at(13));
    let s_area = f64s(input.at(14));
    let s_parts = i32s(input.at(15));
    let s_name = i32s(input.at(16));
    let s_id_ok = i32s(input.at(17));
    let s_id_code = i32s(input.at(18));
    let s_n = s_id_ok.len();

    // the model's symbols: each block, the first of the file's with the same name, parts and reach (symbolBlock)
    let m_group = i32s(input.at(19));
    let m_parts = i32s(input.at(20));
    let m_name = i32s(input.at(21));
    let m_n = m_group.len();
    let mut blocks = vec![-1i32; m_n];
    for k in 0..m_n {
        let g = gi(m_group, k, -1);
        if g < 0 {
            continue;
        }
        let g = g as usize;
        let parts = gi(m_parts, k, 0);
        let name = gi(m_name, k, 0);
        for s in 0..s_n {
            if gi(s_id_ok, s, 0) == 0 || gi(s_has_box, s, 0) == 0 || gi(s_name, s, 0) != name || gi(s_parts, s, 0) != parts {
                continue;
            }
            let sb = [gf(s_box, 6 * s), gf(s_box, 6 * s + 1), gf(s_box, 6 * s + 2), gf(s_box, 6 * s + 3), gf(s_box, 6 * s + 4), gf(s_box, 6 * s + 5)];
            if close_box(&sb, &gbox[g]) && close_area(gf(s_area, s), garea[g]) {
                blocks[k] = s as i32;
                break;
            }
        }
    }

    // the prints, each with its box; per kind, the list in print order sorted by where each starts in x
    let p_kind = i32s(input.at(3));
    let p_box = f64s(input.at(4));
    let p_size = f64s(input.at(5));
    let p_more = f64s(input.at(6));
    let p_tag = i32s(input.at(7));
    let p_text = i32s(input.at(8));
    let p_sym = i32s(input.at(9));
    let p_matrix = f64s(input.at(10));
    let p_flags = i32s(input.at(11));
    let n = p_kind.len();
    let prints: Vec<Print> = (0..n)
        .map(|i| {
            let flags = gi(p_flags, i, 0);
            Print {
                kind: gi(p_kind, i, -1),
                bx: std::array::from_fn(|k| gf(p_box, 6 * i + k)),
                size: gf(p_size, i),
                more: gf(p_more, i),
                text: gi(p_text, i, -3),
                tag: gi(p_tag, i, -3),
                sym: gi(p_sym, i, -2),
                matrix: if flags & 1 != 0 { Some(std::array::from_fn(|k| gf(p_matrix, 12 * i + k))) } else { None },
                eligible: flags & 2 != 0,
            }
        })
        .collect();
    let mut by_kind: Vec<Vec<usize>> = vec![Vec::new(); KINDS];
    for (i, p) in prints.iter().enumerate() {
        if (0..KINDS as i32).contains(&p.kind) {
            by_kind[p.kind as usize].push(i);
        }
    }
    for list in by_kind.iter_mut() {
        js::sort_by(list, |a: &usize, b: &usize| prints[*a].bx[0] - prints[*b].bx[0]);
    }

    // the drawing's objects, matched in order
    let q_kind = i32s(input.at(22));
    let q_box = f64s(input.at(23));
    let q_size = f64s(input.at(24));
    let q_more = f64s(input.at(25));
    let q_text = i32s(input.at(26));
    let q_tag = i32s(input.at(27));
    let q_sym = i32s(input.at(28));
    let q_matrix = f64s(input.at(29));
    let q_group = i32s(input.at(30));
    let q_flags = i32s(input.at(31));
    let q_n = q_kind.len();
    let mut taken = vec![false; n];
    let mut matched = vec![-1i32; q_n];
    for q in 0..q_n {
        let kind = gi(q_kind, q, -1);
        if !(0..KINDS as i32).contains(&kind) {
            continue;
        }
        let group = gi(q_group, q, -1);
        let (mbox, msize) = if group >= 0 {
            (gbox[group as usize], garea[group as usize])
        } else {
            (std::array::from_fn(|k| gf(q_box, 6 * q + k)), gf(q_size, q))
        };
        let mine = Query {
            more: gf(q_more, q),
            text: gi(q_text, q, -3),
            tag: gi(q_tag, q, -3),
            sym: gi(q_sym, q, -1),
            matrix: if gi(q_flags, q, 0) & 1 != 0 { Some(std::array::from_fn(|k| gf(q_matrix, 12 * q + k))) } else { None },
        };
        let list = &by_kind[kind as usize];
        // the first that starts at least as far left as x can and still match
        let x = mbox[0];
        let reach = slack(x);
        let mut lo = 0usize;
        let mut hi = list.len();
        while lo < hi {
            let m = (lo + hi) >> 1;
            if prints[list[m]].bx[0] < x - reach {
                lo = m + 1;
            } else {
                hi = m;
            }
        }
        let want = if kind == INSTANCE { block_code(&blocks, s_id_code, mine.sym) } else { 0 };
        let mut first: Option<usize> = None;
        let mut k = lo;
        while k < list.len() && prints[list[k]].bx[0] <= x + reach {
            let pi = list[k];
            k += 1;
            let p = &prints[pi];
            if taken[pi] || !same(p, &mine, &mbox, msize) {
                continue;
            }
            // an instance is the file's only where its symbol is still the block it placed
            if kind == INSTANCE && want != p.sym {
                continue;
            }
            if first.is_none() {
                first = Some(pi);
            }
            if p.tag == mine.tag {
                first = Some(pi);
                break;
            }
        }
        if let Some(f) = first {
            taken[f] = true;
            matched[q] = f as i32;
        }
    }

    // gone: the file's objects that would show in the drawing and nothing matched
    let gone: Vec<i32> = (0..n).filter(|&i| !taken[i] && prints[i].eligible).map(|i| i as i32).collect();
    Obj::new().set("match", Value::I32s(matched)).set("gone", Value::I32s(gone)).set("blocks", Value::I32s(blocks)).into()
}
