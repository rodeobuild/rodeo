//! weldShapes.ts's weldingSymbol, step for step (the same float operations in the same order as the TypeScript body):
//! module 23, op 2301, the whole symbol in one call. The TypeScript checks the size and the arrow's length first, writes
//! every string into one table and sends each string's length (UTF-16 units, as its width counts them). The module
//! answers each text as its index into that table, so the TypeScript rebuilds the texts.
//!
//! Input: standard (1 for ISO), layout (0 AWS, 1 symmetrical, 2 arrow below, 3 arrow above), stagger, arrowhead,
//! all-around, field (0 none, 1 top right, 2 top left, 3 bottom right, 4 bottom left), has reference, reference count,
//! s, tip x, tip y, shoulder x, shoulder y; then three side blocks (across, arrow side, other side), each 9 numbers:
//! present, glyph kind (0 fillet, 1 groove, 2 flange, 3 spot, 4 seam, 5 stud, 6 surfacing, 7 plug, 8 slot), its parameter
//! (groove symbol code 0 to 13, or 1 for a corner flange), contour (0 none, 1 flush, 2 convex, 3 concave), method on
//! (1 when the method is not U), penetration, before count, after count, beyond count. Then the table's lengths: for
//! each present side in that order, the filling (plug or slot, else ""), its before, after and beyond texts, its method
//! letter; then the reference notes; then "R".
//! Output: [outlines, lines, circles, filled, texts], the point counts of the outlines, lines and filled shapes, their
//! points, the circles (x, y, radius), the texts (x, y, height, justify (0 left, 1 centre, 2 right), table index).

use std::f64::consts::{FRAC_1_SQRT_2, PI};

use rodeo_format::js;
use rodeo_format::Value;

use crate::detail::{num_arg, P};

const GAP: f64 = 0.35;
const LEADING: f64 = 1.2;
const DASH_OFF: f64 = 0.4;
const DASH: f64 = 0.6;
const DASH_GAP: f64 = 0.3;
const ARC_STEPS: usize = 12;
const CHAR_WIDTH: f64 = 0.6;

const LEFT: u32 = 0;
const CENTRE: u32 = 1;
const RIGHT: u32 = 2;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** How wide a text of `chars` characters runs at height `h`. */
fn text_width(chars: f64, h: f64) -> f64 {
    chars * CHAR_WIDTH * h
}

#[derive(Clone, Copy, PartialEq)]
enum Glyph {
    Fillet,
    Groove(u32),
    Flange(bool),
    Spot,
    Seam,
    Stud,
    Surfacing,
    Plug,
    Slot,
}

/** A side placed on the line: what it says, the line its glyph stands on, which way it reaches, its shift, and across. */
struct Placed {
    glyph: Glyph,
    contour: u32,
    method_on: bool,
    penetration: bool,
    before: Vec<usize>,
    after: Vec<usize>,
    beyond: Vec<usize>,
    filling: usize,
    method: usize,
    base: f64,
    side: f64,
    shift: f64,
    across: bool,
}

/** A drawing being built: the table's index for each text, with its height and justification. */
#[derive(Default)]
struct Sketch {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
    texts: Vec<(P, usize, f64, u32)>,
}

/** The strings: each one's index in the table and its length (text widths count these). */
struct Table {
    chars: Vec<f64>,
    r: usize,
}

/** glyphSize(g, s): the glyph's width along the line and its reach away from it. */
fn glyph_size(g: Glyph, s: f64, t: &Table, filling: usize) -> (f64, f64) {
    match g {
        Glyph::Fillet => (s, s),
        Glyph::Flange(_) => (0.9 * s, s),
        Glyph::Spot | Glyph::Stud => (0.8 * s, 0.8 * s),
        Glyph::Seam => (1.1 * s, 0.8 * s),
        Glyph::Surfacing => (1.2 * s, 0.3 * s),
        Glyph::Plug | Glyph::Slot => (js::max(s, text_width(t.chars[filling], s) + 0.5 * s), LEADING * s),
        Glyph::Groove(code) => match code {
            0 => (0.0, 0.0),
            1 => (0.7 * s, s),
            2 => (0.55 * s, s),
            3 => (0.9 * s, s),
            4 => (0.8 * s, s),
            5 => (0.4 * s, s),
            6 => (0.6 * s, s),
            7 => (0.8 * s, s),
            8 => (s, s),
            9 | 10 => (0.8 * s, 0.4 * s),
            11 => (s, 0.5 * s),
            12 => (s, 0.6 * s),
            _ => (0.5 * s, 0.5 * s),
        },
    }
}

/** arcPts(c, r, from, to): points along the arc round `c`. */
fn arc_pts(c: P, r: f64, from: f64, to: f64) -> Vec<P> {
    (0..=ARC_STEPS)
        .map(|i| {
            let t = from + ((to - from) * i as f64) / ARC_STEPS as f64;
            at(c.x + r * js::cos(t), c.y + r * js::sin(t))
        })
        .collect()
}

/** bowPts(a, b, bow): points along the arc from a to b bowing `bow` to the left of a→b. */
fn bow_pts(a: P, b: P, bow: f64) -> Vec<P> {
    let len = js::hypot(&[a.x - b.x, a.y - b.y]);
    if bow.abs() < 1e-9 || len == 0.0 {
        return vec![a, b];
    }
    let u = at((b.x - a.x) / len, (b.y - a.y) / len);
    let n = at(-u.y, u.x);
    (0..=ARC_STEPS)
        .map(|i| {
            let t = i as f64 / ARC_STEPS as f64;
            let off = 4.0 * bow * t * (1.0 - t);
            at(a.x + (b.x - a.x) * t + n.x * off, a.y + (b.y - a.y) * t + n.y * off)
        })
        .collect()
}

/** drawGlyph(into, g, x0, yb, side, s, across): the glyph's lines, circles, shapes and texts (the filling and R). */
fn draw_glyph(into: &mut Sketch, p: &Placed, x0: f64, s: f64, t: &Table) {
    let yb = p.base;
    let side = p.side;
    let (w, reach) = glyph_size(p.glyph, s, t, p.filling);
    let y = |k: f64| yb + side * k;
    let xc = x0 + w / 2.0;
    match p.glyph {
        Glyph::Fillet => {
            into.lines.push(vec![at(x0, yb), at(x0, y(s)), at(x0 + s, yb)]);
        }
        Glyph::Flange(corner) => {
            let r = 0.3 * s;
            let left = x0 + r;
            let right = x0 + w - r;
            let to_line = if side > 0.0 { -PI / 2.0 } else { PI / 2.0 };
            if corner {
                into.lines.push(vec![at(left, yb), at(left, y(s))]);
            } else {
                let mut v = arc_pts(at(left - r, y(r)), r, to_line, 0.0);
                v.push(at(left, y(s)));
                into.lines.push(v);
            }
            let mut v = arc_pts(at(right + r, y(r)), r, to_line, if side > 0.0 { -PI } else { PI });
            v.push(at(right, y(s)));
            into.lines.push(v);
        }
        Glyph::Spot | Glyph::Seam | Glyph::Stud => {
            let r = 0.4 * s;
            let c = at(xc, if p.across { yb } else { y(r) });
            into.circles.push((c, r));
            if p.glyph == Glyph::Seam {
                let half = w / 2.0;
                into.lines.push(vec![at(xc - half, c.y + 0.35 * r), at(xc + half, c.y + 0.35 * r)]);
                into.lines.push(vec![at(xc - half, c.y - 0.35 * r), at(xc + half, c.y - 0.35 * r)]);
            }
            if p.glyph == Glyph::Stud {
                let k = r * FRAC_1_SQRT_2;
                into.lines.push(vec![at(c.x - k, c.y - k), at(c.x + k, c.y + k)]);
                into.lines.push(vec![at(c.x - k, c.y + k), at(c.x + k, c.y - k)]);
            }
        }
        Glyph::Surfacing => {
            let r = w / 4.0;
            let start = if side > 0.0 { PI } else { -PI };
            into.lines.push(arc_pts(at(x0 + r, yb), r, start, 0.0));
            into.lines.push(arc_pts(at(x0 + 3.0 * r, yb), r, start, 0.0));
        }
        Glyph::Plug | Glyph::Slot => {
            into.outlines.push(vec![at(x0, yb), at(x0 + w, yb), at(x0 + w, y(reach)), at(x0, y(reach))]);
            if t.chars[p.filling] > 0.0 {
                into.texts.push((at(xc, y(reach / 2.0)), p.filling, s, CENTRE));
            }
        }
        Glyph::Groove(code) => match code {
            0 => {}
            1 => into.lines.push(vec![at(x0, y(s)), at(x0, yb), at(x0 + w, y(s))]),
            2 => {
                into.lines.push(vec![at(x0, yb), at(x0, y(s))]);
                into.lines.push(bow_pts(at(x0 + w, yb), at(x0 + w, y(s)), side * 0.35 * s));
            }
            3 => {
                into.lines.push(bow_pts(at(x0, yb), at(x0, y(s)), -side * 0.35 * s));
                into.lines.push(bow_pts(at(x0 + w, yb), at(x0 + w, y(s)), side * 0.35 * s));
            }
            4 => {
                into.lines.push(vec![at(x0, yb), at(x0 + 0.5 * s, y(s))]);
                into.lines.push(vec![at(x0 + 0.3 * s, yb), at(x0 + w, y(s))]);
            }
            5 => {
                into.lines.push(vec![at(x0, yb), at(x0, y(s))]);
                into.lines.push(vec![at(x0 + w, yb), at(x0 + w, y(s))]);
            }
            6 => {
                into.lines.push(vec![at(x0, yb), at(x0, y(s))]);
                into.lines.push(arc_pts(at(x0, y(s)), w, if side > 0.0 { -PI / 2.0 } else { PI / 2.0 }, 0.0));
            }
            7 => {
                let r = w / 2.0;
                let stem = s - r;
                into.lines.push(vec![at(xc, yb), at(xc, y(stem))]);
                into.lines.push(arc_pts(at(xc, y(s)), r, PI, if side > 0.0 { 2.0 * PI } else { 0.0 }));
            }
            8 => into.lines.push(vec![at(x0, y(s)), at(xc, yb), at(x0 + w, y(s))]),
            9 | 10 => {
                let half = arc_pts(at(xc, yb), w / 2.0, if side > 0.0 { 0.0 } else { PI }, if side > 0.0 { PI } else { 2.0 * PI });
                if code == 9 {
                    into.lines.push(half);
                } else {
                    into.filled.push(half);
                }
            }
            11..=13 => {
                into.outlines.push(vec![at(x0, yb), at(x0 + w, yb), at(x0 + w, y(reach)), at(x0, y(reach))]);
                if code == 12 {
                    into.texts.push((at(xc, y(reach / 2.0)), t.r, 0.5 * s, CENTRE));
                }
            }
            _ => {}
        },
    }
}

/** filletContour(into, d, x0, yb, side, s, h): a fillet's finish contour and the method's letter beyond it. */
fn fillet_contour(into: &mut Sketch, p: &Placed, x0: f64, s: f64, h: f64) {
    let yb = p.base;
    let side = p.side;
    let a = at(x0, yb + side * s);
    let b = at(x0 + s, yb);
    let n = at(FRAC_1_SQRT_2, side * FRAC_1_SQRT_2);
    let t = at(FRAC_1_SQRT_2, -side * FRAC_1_SQRT_2);
    let off = 0.35 * s;
    let inset = 0.1 * s;
    let pp = at(a.x + n.x * off + t.x * inset, a.y + n.y * off + t.y * inset);
    let q = at(b.x + n.x * off - t.x * inset, b.y + n.y * off - t.y * inset);
    let out = match p.contour {
        2 => 1.0,
        3 => -1.0,
        _ => 0.0,
    };
    into.lines.push(bow_pts(pp, q, out * side * 0.15 * s));
    if p.method_on {
        let m = at((a.x + b.x) / 2.0 + n.x * (off + 0.15 * s + 0.55 * h), (a.y + b.y) / 2.0 + n.y * (off + 0.15 * s + 0.55 * h));
        into.texts.push((m, p.method, h, CENTRE));
    }
}

fn flag(v: &Value) -> Result<bool, String> {
    Ok(num_arg(v, "a flag")? != 0.0)
}

fn point(input: &Value, i: usize) -> Result<P, String> {
    Ok(at(num_arg(input.at(i), "a coordinate")?, num_arg(input.at(i + 1), "a coordinate")?))
}

/** The module's operation (op 2301): the input and output as the module's comment says. */
pub fn call(input: &Value) -> Result<Value, String> {
    let iso = flag(input.at(0))?;
    let layout = num_arg(input.at(1), "the layout")? as u32;
    let stagger = flag(input.at(2))?;
    let arrowhead = flag(input.at(3))?;
    let all_around = flag(input.at(4))?;
    let field = num_arg(input.at(5), "the field")? as u32;
    let has_ref = flag(input.at(6))?;
    let n_ref = num_arg(input.at(7), "the reference count")? as usize;
    let s = num_arg(input.at(8), "the size")?;
    let tip = point(input, 9)?;
    let shoulder = point(input, 11)?;
    let h = s;
    if !(s > 0.0) {
        return Ok(Value::Null);
    }
    let g = GAP * h;
    let off = DASH_OFF * h;

    // the side blocks, each 9 numbers: present, kind, parameter, contour, method on, penetration, before, after, beyond
    let mut blocks: Vec<[f64; 9]> = Vec::new();
    for b in 0..3 {
        let mut block = [0.0; 9];
        for (k, v) in block.iter_mut().enumerate() {
            *v = num_arg(input.at(13 + b * 9 + k), "a side")?;
        }
        blocks.push(block);
    }
    // the table's lengths, as one array after the blocks
    let counts: Vec<f64> = input.at(40).nums().ok_or_else(|| "the text lengths are a list".to_string())?;

    // the table: each present side's filling, before, after, beyond and method, then the reference notes, then "R"
    let mut cursor = 0usize;
    let mut sides: Vec<(usize, [f64; 9], Vec<usize>, Vec<usize>, Vec<usize>, usize, usize)> = Vec::new();
    for (idx, b) in blocks.iter().enumerate() {
        if b[0] == 0.0 {
            continue;
        }
        let (nb, na, ny) = (b[6] as usize, b[7] as usize, b[8] as usize);
        let filling = cursor;
        cursor += 1;
        let before: Vec<usize> = (cursor..cursor + nb).collect();
        cursor += nb;
        let after: Vec<usize> = (cursor..cursor + na).collect();
        cursor += na;
        let beyond: Vec<usize> = (cursor..cursor + ny).collect();
        cursor += ny;
        let method = cursor;
        cursor += 1;
        sides.push((idx, *b, before, after, beyond, filling, method));
    }
    let refs: Vec<usize> = (cursor..cursor + n_ref).collect();
    cursor += n_ref;
    let r = cursor;
    cursor += 1;
    if cursor != counts.len() {
        return Err(format!("the text table has {} entries, the input {}", cursor, counts.len()));
    }
    let table = Table { chars: counts.clone(), r };

    // the placed sides, in the TypeScript's order: across, arrow side, other side
    let (arrow_way, other_base) = match layout {
        2 => (-1.0, off),
        3 => (1.0, -off),
        _ => (-1.0, 0.0),
    };
    let other_shift = if stagger && !iso { s } else { 0.0 };
    let mut placed: Vec<Placed> = Vec::new();
    for (idx, b, before, after, beyond, filling, method) in sides {
        let (base, side, shift, across) = match idx {
            0 => (0.0, 1.0, 0.0, true),
            1 => (0.0, arrow_way, 0.0, false),
            _ => (other_base, if arrow_way == -1.0 { 1.0 } else { -1.0 }, other_shift, false),
        };
        let glyph = match b[1] as u32 {
            0 => Glyph::Fillet,
            1 => Glyph::Groove(b[2] as u32),
            2 => Glyph::Flange(b[2] != 0.0),
            3 => Glyph::Spot,
            4 => Glyph::Seam,
            5 => Glyph::Stud,
            6 => Glyph::Surfacing,
            7 => Glyph::Plug,
            _ => Glyph::Slot,
        };
        placed.push(Placed {
            glyph,
            contour: b[3] as u32,
            method_on: b[4] != 0.0,
            penetration: b[5] != 0.0,
            before,
            after,
            beyond,
            filling,
            method,
            base,
            side,
            shift,
            across,
        });
    }

    let mut into = Sketch::default();
    let mut min_x = 0.0f64;
    let mut max_x = 0.0f64;
    let reach = |min_x: &mut f64, max_x: &mut f64, x0: f64, x1: f64| {
        *min_x = js::min(*min_x, x0);
        *max_x = js::max(*max_x, x1);
    };

    // the after texts line up across the sides, piece by piece, with ISO's stagger mark between the first two
    let after_extra = |p: &Placed| -> f64 {
        if p.glyph != Glyph::Fillet || p.contour == 0 {
            0.0
        } else {
            0.5 * s + if p.method_on { 0.6 * h } else { 0.0 }
        }
    };
    let mut after_at: Vec<f64> = Vec::new();
    let pieces = placed.iter().fold(0.0f64, |m, p| js::max(m, p.after.len() as f64)) as usize;
    let z_mark = stagger && iso && placed.iter().any(|p| p.after.len() > 1 && table.chars[p.after[1]] > 0.0);
    let z_reach = off + LEADING * h;
    let mut x = placed
        .iter()
        .fold(0.0f64, |m, p| js::max(m, glyph_size(p.glyph, s, &table, p.filling).0 + g + after_extra(p)));
    for k in 0..pieces {
        if k > 0 {
            x += g;
        }
        after_at.push(x);
        let w = placed.iter().fold(0.0f64, |m, p| {
            let c = p.after.get(k).map(|&i| table.chars[i]).unwrap_or(0.0);
            js::max(m, text_width(c, h))
        });
        x += w;
        if z_mark && k == 0 {
            x += g;
            into.lines.push(vec![at(x - 0.3 * h, z_reach), at(x, z_reach), at(x, -z_reach), at(x + 0.3 * h, -z_reach)]);
        }
    }

    for p in &placed {
        let (gw, gr) = glyph_size(p.glyph, s, &table, p.filling);
        let x0 = p.shift;
        let text_y = if p.across { 0.6 * h } else { p.base + p.side * 0.6 * h };
        draw_glyph(&mut into, p, x0, s, &table);
        reach(&mut min_x, &mut max_x, x0, x0 + gw);
        let before: Vec<usize> = p.before.iter().copied().filter(|&i| table.chars[i] > 0.0).collect();
        let k_side = if p.across { 1.0 } else { p.side };
        for (i, &t) in before.iter().enumerate() {
            let a = at(x0 - g, text_y + k_side * i as f64 * LEADING * h);
            into.texts.push((a, t, h, RIGHT));
            reach(&mut min_x, &mut max_x, a.x - text_width(table.chars[t], h), a.x);
        }
        for (k, &t) in p.after.iter().enumerate() {
            if table.chars[t] <= 0.0 {
                continue;
            }
            let a = at(after_at[k] + p.shift, text_y);
            into.texts.push((a, t, h, LEFT));
            reach(&mut min_x, &mut max_x, a.x, a.x + text_width(table.chars[t], h));
        }
        // beyond the glyph and clear of the texts beside it: the texts, then the contour and the method's letter
        let way = if p.across { -1.0 } else { p.side };
        let beside = !before.is_empty() || p.after.iter().any(|&t| table.chars[t] > 0.0);
        let band = if beside {
            0.6 * h + (js::max(1.0, before.len() as f64) - 1.0) * LEADING * h + 0.5 * h
        } else {
            0.0
        };
        let mut far = if p.across { -gr / 2.0 } else { p.base + p.side * js::max(gr, band) };
        let xc = x0 + gw / 2.0;
        for &t in &p.beyond {
            if table.chars[t] <= 0.0 {
                continue;
            }
            let a = at(xc, far + way * (0.15 * h + 0.5 * h));
            into.texts.push((a, t, h, CENTRE));
            let tw = text_width(table.chars[t], h) / 2.0;
            reach(&mut min_x, &mut max_x, xc - tw, xc + tw);
            far = a.y + way * 0.5 * h;
        }
        if p.contour != 0 {
            if p.glyph == Glyph::Fillet {
                fillet_contour(&mut into, p, x0, s, h);
                reach(&mut min_x, &mut max_x, x0, x0 + 1.6 * s);
            } else {
                let half = js::max(gw, 0.8 * s) / 2.0;
                let yc = far + way * 0.3 * h;
                let bow = if p.contour == 1 {
                    0.0
                } else {
                    (if p.contour == 2 { 1.0 } else { -1.0 }) * way * 0.15 * s
                };
                into.lines.push(bow_pts(at(xc - half, yc), at(xc + half, yc), bow));
                reach(&mut min_x, &mut max_x, xc - half, xc + half);
                if p.method_on {
                    into.texts.push((at(xc, yc + way * (0.2 * s + 0.6 * h)), p.method, h, CENTRE));
                }
            }
        }
        if p.penetration {
            let rr = 0.4 * s;
            into.filled.push(arc_pts(at(xc, 0.0), rr, if p.side > 0.0 { PI } else { 0.0 }, if p.side > 0.0 { 2.0 * PI } else { PI }));
        }
    }

    // the reference line, room left at each end, at least four symbols long
    let mut l0 = min_x - g;
    let mut l1 = max_x + g;
    if l1 - l0 < 4.0 * s {
        let grow = (4.0 * s - (l1 - l0)) / 2.0;
        l0 -= grow;
        l1 += grow;
    }
    let arrow_right = tip.x >= shoulder.x;
    // a flag or all-around circle at the shoulder wants room from the texts
    if all_around || field != 0 {
        if arrow_right {
            l1 += 0.6 * s;
        } else {
            l0 -= 0.6 * s;
        }
    }
    let dx = shoulder.x - if arrow_right { l1 } else { l0 };
    let dy = shoulder.y;
    let mv = |p: P| at(p.x + dx, p.y + dy);

    // the drawing: the placed pieces moved, then the reference line, ISO's dashes, the arrow, the field flag and the tail
    let mut out = Sketch::default();
    out.outlines = into.outlines.iter().map(|pts| pts.iter().map(|&p| mv(p)).collect()).collect();
    out.lines = into.lines.iter().map(|pts| pts.iter().map(|&p| mv(p)).collect()).collect();
    out.circles = into.circles.iter().map(|&(c, rr)| (mv(c), rr)).collect();
    out.filled = into.filled.iter().map(|pts| pts.iter().map(|&p| mv(p)).collect()).collect();
    out.texts = into.texts.iter().map(|&(a, t, ht, j)| (mv(a), t, ht, j)).collect();
    out.lines.push(vec![mv(at(l0, 0.0)), mv(at(l1, 0.0))]);
    // ISO's identification line, dashed, on the other side's side of the continuous one
    let across_present = placed.iter().any(|p| p.across);
    if iso && (layout == 2 || layout == 3) && !across_present {
        let yd = other_base;
        let mut x0 = l0;
        while x0 < l1 - DASH_GAP * s {
            out.lines.push(vec![mv(at(x0, yd)), mv(at(js::min(l1, x0 + DASH * s), yd))]);
            x0 += (DASH + DASH_GAP) * s;
        }
    }
    // the arrow from the shoulder to the joint
    let len = js::hypot(&[tip.x - shoulder.x, tip.y - shoulder.y]);
    let u = at((tip.x - shoulder.x) / len, (tip.y - shoulder.y) / len);
    if arrowhead {
        let back = at(tip.x - u.x * s, tip.y - u.y * s);
        let half = s / 5.0;
        out.filled.push(vec![tip, at(back.x - u.y * half, back.y + u.x * half), at(back.x + u.y * half, back.y - u.x * half)]);
        out.lines.push(vec![shoulder, back]);
    } else {
        out.lines.push(vec![shoulder, tip]);
    }
    if all_around {
        out.circles.push((shoulder, 0.4 * s));
    }
    if field != 0 {
        let up = if field == 1 || field == 2 { 1.0 } else { -1.0 };
        let right = if field == 1 || field == 3 { 1.0 } else { -1.0 };
        let top = at(shoulder.x, shoulder.y + up * 1.6 * s);
        out.lines.push(vec![shoulder, top]);
        out.filled.push(vec![top, at(top.x, top.y - up * 0.6 * s), at(top.x + right * 0.8 * s, top.y - up * 0.3 * s)]);
    }
    // the tail at the line's far end, its note beyond the fork
    if has_ref {
        let left = arrow_right;
        let xe = if left { l0 } else { l1 };
        let out1 = if left { -1.0 } else { 1.0 };
        out.lines.push(vec![mv(at(xe + out1 * s, s)), mv(at(xe, 0.0)), mv(at(xe + out1 * s, -s))]);
        let notes: Vec<usize> = refs.iter().copied().filter(|&i| table.chars[i] > 0.0).collect();
        for (i, &t) in notes.iter().enumerate() {
            let y = ((notes.len() as f64 - 1.0) / 2.0 - i as f64) * LEADING * h;
            let j = if left { RIGHT } else { LEFT };
            out.texts.push((mv(at(xe + out1 * (s + g), y)), t, h, j));
        }
    }

    // the flat answer
    let mut flat = vec![out.outlines.len() as f64, out.lines.len() as f64, out.circles.len() as f64, out.filled.len() as f64, out.texts.len() as f64];
    for l in out.outlines.iter().chain(out.lines.iter()).chain(out.filled.iter()) {
        flat.push(l.len() as f64);
    }
    for l in out.outlines.iter().chain(out.lines.iter()).chain(out.filled.iter()) {
        for p in l {
            flat.push(p.x);
            flat.push(p.y);
        }
    }
    for &(c, rr) in &out.circles {
        flat.extend_from_slice(&[c.x, c.y, rr]);
    }
    for &(a, t, ht, j) in &out.texts {
        flat.extend_from_slice(&[a.x, a.y, ht, j as f64, t as f64]);
    }
    Ok(Value::from(flat))
}
