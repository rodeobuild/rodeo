//! gdtShapes' holeNote, step for step (the same float operations in the same order as the TypeScript body): module 22,
//! op 2202, the whole note in one call. The TypeScript keeps the number formatting (fmt, degrees) and the strings; a text's
//! width is its characters times CHAR_WIDTH times its height, so the module needs only each string's character count.
//! It answers each text as the tokens it is made of: 0 to 5 are the size's pieces and 6 to 11 the depth's (in the order
//! the TypeScript builds them: value, value plus top, value minus bottom, top, signed top, signed minus bottom), and 12 to
//! 17 the literals (the plus-minus sign, " - ", ":1", "X", the leader and the trailer). The TypeScript joins the tokens'
//! strings, which are its own 18 strings in the same order as the counts.
//!
//! Input: type (0 round, 1 square, 2 counterbore, 3 countersink, 4 conical, 5 flat, 6 depth), h, at x, at y, angle, leader
//! on (1 or 0), leader point x, y, leader left (1) or right (0), shoulder, depth on (1 when the depth is above 0), size
//! style and depth style (0 none, 1 single, 2 double, 3 limit1, 4 limit2), then the 18 characters counts.
//! Output: [lines, circles, filled, texts, line counts, filled counts, points (lines then filled), circles (x, y, radius),
//! texts (x, y, height, token count, tokens)]. The TypeScript rebuilds the objects.

use rodeo_format::js;
use rodeo_format::Value;

use crate::detail::{num_arg, P};

const CHAR_WIDTH: f64 = 0.6;
const SPACE: f64 = 0.3;
const STACK_TEXT: f64 = 0.7;
const STACK_OFF: f64 = 0.42;
const TIGHT: f64 = 0.05;
const NOTE_ARROW: f64 = 1.0;
const NOTE_ARROW_SIDE: f64 = 0.3;
const SHOULDER_GAP: f64 = 0.3;

/** Tokens: the pieces of the size (0 to 5) and of the depth (6 to 11), then the literals. */
const PLUS_MINUS: usize = 12;
const DASH: usize = 13;
const SUFFIX: usize = 14;
const X: usize = 15;
const LEADER: usize = 16;
const TRAILER: usize = 17;
const STRINGS: usize = 18;

#[derive(Clone, Copy)]
enum Shape {
    Depth,
    Square,
    Counterbore,
    Countersink,
    Conical,
    Flat,
}

impl Shape {
    /** lines(w, ...): its width in text heights and its polylines at the pen (x, 0), in text heights */
    fn spec(self) -> (f64, Vec<Vec<(f64, f64)>>) {
        match self {
            Shape::Depth => (0.8, vec![vec![(0.0, 0.45), (0.8, 0.45)], vec![(0.4, 0.45), (0.4, -0.45)], vec![(0.15, -0.1), (0.4, -0.45), (0.65, -0.1)]]),
            Shape::Square => (0.8, vec![vec![(0.0, -0.4), (0.8, -0.4), (0.8, 0.4), (0.0, 0.4), (0.0, -0.4)]]),
            Shape::Counterbore => (1.3, vec![vec![(0.0, 0.3), (0.0, -0.35), (1.3, -0.35), (1.3, 0.3)]]),
            Shape::Countersink => (1.3, vec![vec![(0.0, 0.35), (0.65, -0.35), (1.3, 0.35)]]),
            Shape::Conical => (2.0, vec![vec![(0.0, 0.0), (2.0, 0.0)], vec![(0.3, 0.4), (1.85, 0.0), (0.3, -0.4), (0.3, 0.4)]]),
            Shape::Flat => (1.8, vec![vec![(0.0, 0.3), (0.0, -0.3), (1.8, -0.3), (0.0, 0.3)]]),
        }
    }
}

enum Kind {
    Text(Vec<usize>),
    Stacked(Vec<usize>, Vec<usize>),
    Diameter,
    Shape(Shape),
}

/** What goes along the note: its gap before it and its width, in the order the TypeScript puts them. */
struct Item {
    gap: f64,
    width: f64,
    kind: Kind,
}

/** A drawing in the note's own terms: its left end's middle at the origin, x along the note, y up. */
#[derive(Default)]
struct Sketch {
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
    texts: Vec<(P, f64, Vec<usize>)>,
}

fn at0(x: f64, px: f64, py: f64, h: f64) -> P {
    P { x: x + px * h, y: py * h }
}

/** A text's rough width: its characters times CHAR_WIDTH, times its height. */
fn width(chars: f64, h: f64) -> f64 {
    chars * CHAR_WIDTH * h
}

struct Note<'a> {
    h: f64,
    chars: &'a [f64],
    items: Vec<Item>,
}

impl<'a> Note<'a> {
    fn tokens_chars(&self, tokens: &[usize]) -> f64 {
        tokens.iter().fold(0.0, |w, &t| w + self.chars[t])
    }

    /** put(width, draw, gap): the first item has no gap before it */
    fn put(&mut self, width: f64, kind: Kind, gap: Option<f64>) {
        let gap = gap.unwrap_or(SPACE * self.h);
        let gap = if self.items.is_empty() { 0.0 } else { gap };
        self.items.push(Item { gap, width, kind });
    }

    fn text(&mut self, tokens: &[usize], gap: Option<f64>) {
        let w = width(self.tokens_chars(tokens), self.h);
        self.put(w, Kind::Text(tokens.to_vec()), gap);
    }

    fn stacked(&mut self, upper: &[usize], lower: &[usize], gap: Option<f64>) {
        let sh = STACK_TEXT * self.h;
        let w = js::max(width(self.tokens_chars(upper), sh), width(self.tokens_chars(lower), sh));
        self.put(w, Kind::Stacked(upper.to_vec(), lower.to_vec()), gap);
    }

    fn shape(&mut self, s: Shape) {
        let (w, _) = s.spec();
        self.put(w * self.h, Kind::Shape(s), None);
    }

    fn diameter(&mut self) {
        self.put(1.1 * self.h, Kind::Diameter, None);
    }

    /** toleranced(v, write, closely, suffix): `side` 0 for the size, 1 for the depth; `style` as the module's codes */
    fn toleranced(&mut self, side: usize, style: u32, closely: bool, suffix: Option<usize>) {
        let h = self.h;
        let gap = if closely { Some(TIGHT * h) } else { None };
        let p = |j: usize| side * 6 + j;
        match style {
            0 => {
                let mut t = vec![p(0)];
                t.extend(suffix);
                self.text(&t, gap);
                return;
            }
            1 => {
                let mut t = vec![p(0), PLUS_MINUS, p(3)];
                t.extend(suffix);
                self.text(&t, gap);
                return;
            }
            2 => {
                self.text(&[p(0)], gap);
                self.stacked(&[p(4)], &[p(5)], Some(TIGHT * h));
            }
            3 => self.stacked(&[p(1)], &[p(2)], gap),
            4 => {
                let mut t = vec![p(2), DASH, p(1)];
                t.extend(suffix);
                self.text(&t, gap);
                return;
            }
            _ => {}
        }
        if let Some(s) = suffix {
            self.text(&[s], Some(TIGHT * h));
        }
    }

    fn depth_part(&mut self, on: bool, style: u32) {
        if !on {
            return;
        }
        self.shape(Shape::Depth);
        self.toleranced(1, style, false, None);
    }
}

/** Draws one item at pen position `x` into the sketch. */
fn draw(item: &Item, x: f64, h: f64, sk: &mut Sketch) {
    match &item.kind {
        Kind::Text(tokens) => sk.texts.push((P { x, y: 0.0 }, h, tokens.clone())),
        Kind::Stacked(upper, lower) => {
            sk.texts.push((P { x, y: STACK_OFF * h }, STACK_TEXT * h, upper.clone()));
            sk.texts.push((P { x, y: -STACK_OFF * h }, STACK_TEXT * h, lower.clone()));
        }
        Kind::Diameter => {
            let c = P { x: x + 0.55 * h, y: 0.0 };
            sk.circles.push((c, 0.4 * h));
            sk.lines.push(vec![at0(c.x, -0.5, -0.5, h), at0(c.x, 0.5, 0.5, h)]);
        }
        Kind::Shape(s) => {
            for poly in s.spec().1 {
                sk.lines.push(poly.iter().map(|&(px, py)| at0(x, px, py, h)).collect());
            }
        }
    }
}

fn flat_of(sk: &Sketch) -> Vec<f64> {
    let mut out = vec![sk.lines.len() as f64, sk.circles.len() as f64, sk.filled.len() as f64, sk.texts.len() as f64];
    for l in sk.lines.iter().chain(sk.filled.iter()) {
        out.push(l.len() as f64);
    }
    for l in sk.lines.iter().chain(sk.filled.iter()) {
        for p in l {
            out.push(p.x);
            out.push(p.y);
        }
    }
    for &(c, r) in &sk.circles {
        out.extend_from_slice(&[c.x, c.y, r]);
    }
    for (at, height, tokens) in &sk.texts {
        out.extend_from_slice(&[at.x, at.y, *height, tokens.len() as f64]);
        out.extend(tokens.iter().map(|&t| t as f64));
    }
    out
}

/** The module's operation (op 2202): the input and output as the module's comment says. */
pub fn call(input: &Value) -> Result<Value, String> {
    let ty = num_arg(input.at(0), "the type")? as u32;
    let h = num_arg(input.at(1), "the text height")?;
    let anchor = P { x: num_arg(input.at(2), "the x")?, y: num_arg(input.at(3), "the y")? };
    let angle = num_arg(input.at(4), "the angle")?;
    let leader_on = num_arg(input.at(5), "the leader")? != 0.0;
    let point = P { x: num_arg(input.at(6), "the leader point x")?, y: num_arg(input.at(7), "the leader point y")? };
    let left = num_arg(input.at(8), "the leader side")? != 0.0;
    let shoulder = num_arg(input.at(9), "the shoulder")?;
    let depth_on = num_arg(input.at(10), "the depth flag")? != 0.0;
    let size_style = num_arg(input.at(11), "the size style")? as u32;
    let depth_style = num_arg(input.at(12), "the depth style")? as u32;
    let chars: Vec<f64> = (0..STRINGS).map(|i| num_arg(input.at(13 + i), "a characters count")).collect::<Result<_, _>>()?;
    if !(h > 0.0) {
        return Ok(Value::Null);
    }

    let mut note = Note { h, chars: &chars, items: Vec::new() };
    if chars[LEADER] > 0.0 {
        note.text(&[LEADER], None);
    }
    match ty {
        0 => {
            note.diameter();
            note.toleranced(0, size_style, true, None);
            note.depth_part(depth_on, depth_style);
        }
        1 => {
            note.shape(Shape::Square);
            note.toleranced(0, size_style, false, None);
            note.depth_part(depth_on, depth_style);
        }
        2 => {
            note.shape(Shape::Counterbore);
            note.diameter();
            note.toleranced(0, size_style, true, None);
            note.depth_part(depth_on, depth_style);
        }
        3 => {
            note.shape(Shape::Countersink);
            note.diameter();
            note.toleranced(0, size_style, true, None);
            note.text(&[X], None);
            note.toleranced(1, depth_style, false, None);
        }
        4 => {
            note.shape(Shape::Conical);
            note.toleranced(0, size_style, false, Some(SUFFIX));
        }
        5 => {
            note.shape(Shape::Flat);
            note.toleranced(0, size_style, false, Some(SUFFIX));
        }
        6 => {
            note.shape(Shape::Depth);
            note.toleranced(1, depth_style, false, None);
        }
        _ => return Err(format!("no hole note type {ty}")),
    }
    if chars[TRAILER] > 0.0 {
        note.text(&[TRAILER], None);
    }
    let items = note.items;

    let mut sk = Sketch::default();
    let total = items.iter().fold(0.0, |w, it| w + it.gap + it.width);
    // with a leader the note sits past its shoulder, `anchor` being where the shoulder meets the leader
    let start = if !leader_on {
        0.0
    } else if left {
        shoulder + SHOULDER_GAP * h
    } else {
        -(shoulder + SHOULDER_GAP * h + total)
    };
    let mut x = start;
    for it in &items {
        x += it.gap;
        draw(it, x, h, &mut sk);
        x += it.width;
    }
    if leader_on {
        // the arrow's point in the note's own terms
        let d = P { x: point.x - anchor.x, y: point.y - anchor.y };
        let tip = P {
            x: d.x * js::cos(-angle) - d.y * js::sin(-angle),
            y: d.x * js::sin(-angle) + d.y * js::cos(-angle),
        };
        let end = if left { shoulder } else { -shoulder };
        sk.lines.push(vec![P { x: end, y: 0.0 }, P { x: 0.0, y: 0.0 }]);
        let len = js::hypot(&[tip.x, tip.y]);
        if len > 0.0 {
            let u = P { x: tip.x / len, y: tip.y / len };
            let back = js::min(NOTE_ARROW * h, len);
            let base = P { x: tip.x - u.x * back, y: tip.y - u.y * back };
            let side = NOTE_ARROW_SIDE * h * (back / (NOTE_ARROW * h));
            sk.lines.push(vec![P { x: 0.0, y: 0.0 }, base]);
            sk.filled.push(vec![tip, P { x: base.x - u.y * side, y: base.y + u.x * side }, P { x: base.x + u.y * side, y: base.y - u.x * side }]);
        }
    }

    // placed in the drawing: turned `angle`, its left end's middle at `anchor`
    let c = js::cos(angle);
    let s = js::sin(angle);
    let place = |p: P| P { x: anchor.x + p.x * c - p.y * s, y: anchor.y + p.x * s + p.y * c };
    let placed = Sketch {
        lines: sk.lines.iter().map(|l| l.iter().map(|&p| place(p)).collect()).collect(),
        circles: sk.circles.iter().map(|&(center, r)| (place(center), r)).collect(),
        filled: sk.filled.iter().map(|l| l.iter().map(|&p| place(p)).collect()).collect(),
        texts: sk.texts.iter().map(|(at, height, tokens)| (place(*at), *height, tokens.clone())).collect(),
    };
    Ok(Value::from(flat_of(&placed)))
}
