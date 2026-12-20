//! wallFramerShapes.ts's sums, step for step (the same float operations in the same order as the TypeScript's bodies):
//! op 1 frameWall (a wall's pieces, or why it can't be framed), 2 wallInfo (the wall's size, its uprights, its plates'
//! run and the sheets that cover it) and 3 countPieces (the pieces alike in kind and length, counted).
//!
//! The inputs are numbers only: openings as a Float64Array of (from, to, sill, head) in fours, pieces as one of
//! (kind, x0, x1, z0, z1) in fives where kind is the index in PIECE_LABEL's key order, and the class's options as a
//! number list (spacing, sheetWidth, sheetHeight, maxPlate, lumber size, lumber by, fireBlocking, doubleEnd, doubleTop,
//! doubleBottom, the flags 1 or 0). A value that is not finite, or a cut count that would run away, is handed back to
//! the TypeScript (to_typescript), which then does the work and says what it says.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

const EPS: f64 = 0.01;
/// The most cut pieces one run is taken to need before the TypeScript does it (Array.from's length in TypeScript).
const MAX_RUN: f64 = 1e7;

/// PIECE_LABEL's keys in their order: the kind index of each piece.
const KINDS: [&str; 9] = ["stud", "king", "jack", "cripple", "bottom", "top", "header", "sill", "block"];
const STUD: u8 = 0;
const KING: u8 = 1;
const JACK: u8 = 2;
const CRIPPLE: u8 = 3;
const BOTTOM: u8 = 4;
const TOP: u8 = 5;
const HEADER: u8 = 6;
const SILL: u8 = 7;
const BLOCK: u8 = 8;

/// UPRIGHT: the kinds cut up a wall, not along it.
fn upright(kind: u8) -> bool {
    kind == STUD || kind == KING || kind == JACK || kind == CRIPPLE
}

#[derive(Clone, Copy)]
struct Piece {
    kind: u8,
    x0: f64,
    x1: f64,
    z0: f64,
    z1: f64,
}

#[derive(Clone, Copy)]
struct Opening {
    from: f64,
    to: f64,
    sill: f64,
    head: f64,
}

struct Options {
    spacing: f64,
    sheet_width: f64,
    sheet_height: f64,
    max_plate: f64,
    lumber_size: f64,
    lumber_by: f64,
    fire_blocking: bool,
    double_end: bool,
    double_top: bool,
    double_bottom: bool,
}

enum Framed {
    Pieces(Vec<Piece>),
    Refused(&'static str),
}

fn hand_back(why: &str) -> String {
    to_typescript(why)
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a number is expected".to_string())
}

fn finite(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        Err(hand_back("a wall's number is not finite"))
    }
}

fn openings_of(v: &Value) -> Result<Vec<Opening>, String> {
    let n = v.nums().ok_or("the openings are a list of numbers")?;
    if n.len() % 4 != 0 {
        return Err("the openings come in fours".into());
    }
    finite(&n)?;
    Ok(n.chunks_exact(4).map(|c| Opening { from: c[0], to: c[1], sill: c[2], head: c[3] }).collect())
}

fn pieces_of(v: &Value) -> Result<Vec<Piece>, String> {
    let n = v.nums().ok_or("the pieces are a list of numbers")?;
    if n.len() % 5 != 0 {
        return Err("the pieces come in fives".into());
    }
    finite(&n)?;
    if n.chunks_exact(5).any(|c| !(c[0] >= 0.0 && c[0] <= 8.0 && c[0].fract() == 0.0)) {
        return Err("a piece's kind is not one of the kinds".into());
    }
    Ok(n.chunks_exact(5).map(|c| Piece { kind: c[0] as u8, x0: c[1], x1: c[2], z0: c[3], z1: c[4] }).collect())
}

fn options_of(v: &Value) -> Result<Options, String> {
    let n = v.nums().ok_or("the options are a list of numbers")?;
    if n.len() != 10 {
        return Err("the options are ten numbers".into());
    }
    finite(&n)?;
    Ok(Options {
        spacing: n[0],
        sheet_width: n[1],
        sheet_height: n[2],
        max_plate: n[3],
        lumber_size: n[4],
        lumber_by: n[5],
        fire_blocking: n[6] != 0.0,
        double_end: n[7] != 0.0,
        double_top: n[8] != 0.0,
        double_bottom: n[9] != 0.0,
    })
}

/// wallFramerShapes' `put`: a piece only where it has some length in both directions.
fn put(out: &mut Vec<Piece>, kind: u8, x0: f64, x1: f64, z0: f64, z1: f64) {
    if x1 - x0 > EPS && z1 - z0 > EPS {
        out.push(Piece { kind, x0, x1, z0, z1 });
    }
}

/// `less`: [from, to] less the cuts, as stretches.
fn less(from: f64, to: f64, cuts: &[(f64, f64)]) -> Vec<(f64, f64)> {
    let mut out = vec![(from, to)];
    for &(c0, c1) in cuts {
        out = out
            .iter()
            .flat_map(|&(a, b)| -> Vec<(f64, f64)> {
                if c1 <= a || c0 >= b {
                    vec![(a, b)]
                } else {
                    [(a, js::min(b, c0)), (js::max(a, c1), b)].into_iter().filter(|&(x, y)| y - x > EPS).collect()
                }
            })
            .collect();
    }
    out
}

/// `lengths`: a stretch in lengths of at most `most`. None where the TypeScript's Array.from would not give a list
/// (a length that is not a whole count, or a run past MAX_RUN): the TypeScript does those.
fn lengths(a: f64, b: f64, most: f64) -> Option<Vec<(f64, f64)>> {
    let n = js::max(1.0, ((b - a) / most - 1e-9).ceil());
    if !n.is_finite() || n > MAX_RUN {
        return None;
    }
    Some((0..n as usize).map(|i| {
        let i = i as f64;
        (a + i * most, js::min(b, a + (i + 1.0) * most))
    }).collect())
}

/// `marks`: the stud marks the spacing apart from a, that fit in [a, b].
fn marks(a: f64, b: f64, t: f64, spacing: f64) -> Option<Vec<f64>> {
    let mut out = Vec::new();
    let mut k = ((a + t / 2.0) / spacing).ceil();
    while k * spacing <= b - t / 2.0 + EPS {
        out.push(k * spacing);
        if out.len() as f64 > MAX_RUN {
            return None;
        }
        k += 1.0;
    }
    Some(out)
}

/// frameWall. Err is a hand-off to the TypeScript; Framed::Refused is the TypeScript's own message.
fn frame_wall(length: f64, height: f64, openings: &[Opening], o: &Options) -> Result<Framed, String> {
    let hand = || hand_back("a wall's run is too long to count here");
    let t = o.lumber_size;
    let (nb, nt) = (if o.double_bottom { 2.0 } else { 1.0 }, if o.double_top { 2.0 } else { 1.0 });
    let (zb, zt) = (nb * t, height - nt * t);
    let ends = (if o.double_end { 2.0 } else { 1.0 }) * t;
    if !(t > 0.0) || !(o.lumber_by > 0.0) {
        return Ok(Framed::Refused("Give the lumber a size over 0."));
    }
    if !(o.spacing > t) {
        return Ok(Framed::Refused("Set a Stud Spacing wider than a stud."));
    }
    if !(length >= 2.0 * ends + EPS) {
        return Ok(Framed::Refused("The wall is too short to frame."));
    }
    if !(zt - zb > t) {
        return Ok(Framed::Refused("The wall is too low to frame."));
    }
    // openings kept clear of the wall's ends and each other, with room for their header
    let mut sorted = openings.to_vec();
    sorted.sort_by(|a, b| {
        let d = a.from - b.from;
        if d < 0.0 {
            std::cmp::Ordering::Less
        } else if d > 0.0 {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    });
    let mut kept: Vec<Opening> = Vec::new();
    for op in sorted {
        let from = js::max(op.from, ends + 2.0 * t);
        let to = js::min(op.to, length - ends - 2.0 * t);
        let head = js::min(op.head, zt - t);
        let skip = to - from <= EPS
            || head <= js::max(op.sill, zb) + EPS
            || kept.last().map_or(false, |last| from - 2.0 * t < last.to + 2.0 * t);
        if skip {
            continue;
        }
        kept.push(Opening { from, to, sill: op.sill, head });
    }
    let mut pieces: Vec<Piece> = Vec::new();
    let doors: Vec<(f64, f64)> = kept.iter().filter(|op| op.sill <= zb + EPS).map(|op| (op.from, op.to)).collect();
    let nb_n = nb as usize;
    let nt_n = nt as usize;
    for k in 0..nb_n {
        for (a, b) in less(0.0, length, &doors) {
            for (x0, x1) in lengths(a, b, o.max_plate).ok_or_else(hand)? {
                put(&mut pieces, BOTTOM, x0, x1, k as f64 * t, (k as f64 + 1.0) * t);
            }
        }
    }
    for k in 0..nt_n {
        for (x0, x1) in lengths(0.0, length, o.max_plate).ok_or_else(hand)? {
            put(&mut pieces, TOP, x0, x1, height - (k as f64 + 1.0) * t, height - k as f64 * t);
        }
    }
    let mut x = 0.0;
    while x < ends - EPS {
        put(&mut pieces, STUD, x, x + t, zb, zt);
        put(&mut pieces, STUD, length - x - t, length - x, zb, zt);
        x += t;
    }
    for op in &kept {
        let top = js::min(op.head + 2.0 * o.lumber_by, zt);
        put(&mut pieces, KING, op.from - 2.0 * t, op.from - t, zb, zt);
        put(&mut pieces, KING, op.to + t, op.to + 2.0 * t, zb, zt);
        put(&mut pieces, JACK, op.from - t, op.from, zb, op.head);
        put(&mut pieces, JACK, op.to, op.to + t, zb, op.head);
        put(&mut pieces, HEADER, op.from - t, op.to + t, op.head, top);
        for m in marks(op.from, op.to, t, o.spacing).ok_or_else(hand)? {
            if zt - top > t / 2.0 {
                put(&mut pieces, CRIPPLE, m - t / 2.0, m + t / 2.0, top, zt);
            }
        }
        if op.sill > zb + EPS {
            put(&mut pieces, SILL, op.from, op.to, js::max(zb, op.sill - t), op.sill);
            for m in marks(op.from, op.to, t, o.spacing).ok_or_else(hand)? {
                if op.sill - t - zb > t / 2.0 {
                    put(&mut pieces, CRIPPLE, m - t / 2.0, m + t / 2.0, zb, op.sill - t);
                }
            }
        }
    }
    for m in marks(ends, length - ends, t, o.spacing).ok_or_else(hand)? {
        if m - t / 2.0 < ends - EPS || m + t / 2.0 > length - ends + EPS {
            continue;
        }
        if kept.iter().any(|op| m + t / 2.0 > op.from - 2.0 * t - EPS && m - t / 2.0 < op.to + 2.0 * t + EPS) {
            continue;
        }
        put(&mut pieces, STUD, m - t / 2.0, m + t / 2.0, zb, zt);
    }
    if o.fire_blocking {
        let at = if height > o.sheet_height + EPS { o.sheet_height } else { (zb + zt) / 2.0 };
        let (z0, z1) = (js::max(zb, at - t / 2.0), js::min(zt, at + t / 2.0));
        let mut uprights: Vec<Piece> = pieces
            .iter()
            .filter(|p| (p.kind == STUD || p.kind == KING) && p.z0 <= z0 + EPS && p.z1 >= z1 - EPS)
            .cloned()
            .collect();
        uprights.sort_by(|a, b| {
            let d = a.x0 - b.x0;
            if d < 0.0 {
                std::cmp::Ordering::Less
            } else if d > 0.0 {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        });
        for i in 0..uprights.len().saturating_sub(1) {
            let (x0, x1) = (uprights[i].x1, uprights[i + 1].x0);
            // none across an opening, where the jacks, header and sill stand
            if kept.iter().any(|op| x1 > op.from - t - EPS && x0 < op.to + t + EPS) {
                continue;
            }
            put(&mut pieces, BLOCK, x0, x1, z0, z1);
        }
    }
    Ok(Framed::Pieces(pieces))
}

fn piece_value(p: &Piece) -> Value {
    Value::from(Obj::new().set("kind", KINDS[p.kind as usize]).set("x0", p.x0).set("x1", p.x1).set("z0", p.z0).set("z1", p.z1))
}

/// piece_length: pieceLength, how long a piece is cut.
fn piece_length(p: &Piece) -> f64 {
    if upright(p.kind) {
        p.z1 - p.z0
    } else {
        p.x1 - p.x0
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // frameWall(length, height, openings, o): the pieces, or the TypeScript's message why not
        1 => {
            let length = num(input.at(0))?;
            let height = num(input.at(1))?;
            finite(&[length, height])?;
            let openings = openings_of(input.at(2))?;
            let o = options_of(input.at(3))?;
            Ok(match frame_wall(length, height, &openings, &o)? {
                Framed::Pieces(ps) => Value::Arr(ps.iter().map(piece_value).collect()),
                Framed::Refused(msg) => Value::from(msg),
            })
        }
        // wallInfo(length, height, openings, pieces, o)
        2 => {
            let length = num(input.at(0))?;
            let height = num(input.at(1))?;
            finite(&[length, height])?;
            let openings = openings_of(input.at(2))?;
            let pieces = pieces_of(input.at(3))?;
            let o = options_of(input.at(4))?;
            let mut holes = 0.0;
            for op in &openings {
                holes = holes + js::max(0.0, op.to - op.from) * js::max(0.0, op.head - op.sill);
            }
            let area = js::max(0.0, length * height - holes);
            let sheet = o.sheet_width * o.sheet_height;
            let mut studs = 0usize;
            let mut plates = 0.0;
            for p in &pieces {
                if upright(p.kind) {
                    studs += 1;
                }
            }
            for p in &pieces {
                if p.kind == BOTTOM || p.kind == TOP {
                    plates = plates + (p.x1 - p.x0);
                }
            }
            let sheets = if sheet > 0.0 { (area / sheet - 1e-9).ceil() } else { 0.0 };
            Ok(Value::from(
                Obj::new().set("length", length).set("height", height).set("area", area).set("studs", studs).set("plates", plates).set("sheets", sheets),
            ))
        }
        // countPieces(pieces): alike in kind and length (to the mm), in the order the kinds are framed
        3 => {
            let pieces = pieces_of(input.at(0))?;
            // (kind, length) -> row, rows kept in the order first met (a Map's insertion order)
            let mut rows: Vec<(u8, f64, f64)> = Vec::new();
            let mut index: HashMap<(u8, u64), usize> = HashMap::new();
            for p in &pieces {
                let length = js::round(piece_length(p));
                // -0 and 0 are one key (their text is "0")
                let key = (p.kind, (length + 0.0).to_bits());
                match index.get(&key) {
                    Some(&i) => {
                        rows[i].1 = length;
                        rows[i].2 += 1.0;
                    }
                    None => {
                        index.insert(key, rows.len());
                        rows.push((p.kind, length, 1.0));
                    }
                }
            }
            rows.sort_by(|a, b| {
                let k = (a.0 as i32) - (b.0 as i32);
                if k != 0 {
                    return k.cmp(&0);
                }
                let d = b.1 - a.1;
                if d < 0.0 {
                    std::cmp::Ordering::Less
                } else if d > 0.0 {
                    std::cmp::Ordering::Greater
                } else {
                    std::cmp::Ordering::Equal
                }
            });
            Ok(Value::Arr(
                rows.iter()
                    .map(|&(kind, length, count)| Value::from(Obj::new().set("kind", KINDS[kind as usize]).set("length", length).set("count", count)))
                    .collect(),
            ))
        }
        _ => Err(format!("no wall framer operation {own}")),
    }
}
