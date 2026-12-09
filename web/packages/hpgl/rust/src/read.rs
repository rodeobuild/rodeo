//! The HP-GL and HP-GL/2 reader, as ../../src/read.ts reads it: the command stream (`commands`), the PE encoded
//! polylines, the plotter state (`Plotter`), and the drawing it makes (`parse_hpgl`). Each function here is the one of
//! read.ts with the same name, in the same order of steps, with JavaScript's number and text rules (rodeo_format::js).
//! The drawing is built as Values in the same key order as the TypeScript's DxfDrawing, except that its `hiddenLayers`
//! Set is left to index.ts (a Set is not a Value), which adds it where the TypeScript has it.

use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;
use std::f64::consts::PI;
use std::rc::Rc;

/// One plotter unit (1/40 mm) in millimetres.
const MM_PER_PLU: f64 = 0.025;
const PLU_PER_MM: f64 = 40.0;
const PLU_PER_CM: f64 = 400.0;
const DEFAULT_P2: Pt = Pt { x: 10400.0, y: 7650.0 };
const DEFAULT_CHAR_W: f64 = 0.1875 * PLU_PER_CM;
const DEFAULT_CHAR_H: f64 = 0.27 * PLU_PER_CM;
const DEFAULT_CHORD: f64 = 5.0;
/// The pen colours by pen number (pens past 8 repeat), as read.ts's PALETTE.
const PALETTE: [u32; 8] = [0x000000, 0xff0000, 0x00ff00, 0xffff00, 0x0000ff, 0xff00ff, 0x00ffff, 0x000000];
/// read.ts's ARC_SEGMENTS_MAX (1 << 20): the most segments a sampled curve may have.
const ARC_SEGMENTS_MAX: f64 = 1048576.0;

const ESC: u8 = 27;
const SEMI: u8 = 59;
const ETX: u8 = 3;
const AT_SIGN: u8 = 64;
const NEWLINE: u8 = 10;
/// Bytes that may sit between an ESC sequence's letters and its end: , - ( ) + . : ; and space.
const ESC_PARAM: [u8; 9] = [44, 45, 40, 41, 43, 46, 58, 59, 32];

/// read.ts's KNOWN: the two-letter commands the reader acts on or deliberately counts.
fn is_known(name: &str) -> bool {
    matches!(
        name,
        "IN" | "DF" | "SP" | "NP" | "PU" | "PD" | "PA" | "PR" | "PE" | "CI" | "AA" | "AR" | "AT" | "RT" | "BZ" | "BR" | "CT"
            | "EA" | "ER" | "EW" | "EP" | "FP" | "FT" | "LB" | "LT" | "PW" | "WU" | "PC" | "SC" | "IP" | "IR" | "IW" | "RO"
            | "PG" | "RP" | "BP" | "NR" | "TR" | "MC" | "PP" | "PS" | "SI" | "SR" | "DI" | "DR" | "LO" | "ES" | "SL" | "SM"
            | "CA" | "WG" | "RA" | "RR" | "PM" | "DT" | "CS" | "RF"
    )
}

fn is_letter(c: u8) -> bool {
    c.is_ascii_alphabetic()
}

fn is_digit(c: u8) -> bool {
    c.is_ascii_digit()
}

fn upper(c: u8) -> u8 {
    c.to_ascii_uppercase()
}

fn find(b: &[u8], byte: u8, from: usize) -> Option<usize> {
    b.get(from..)?.iter().position(|&c| c == byte).map(|p| p + from)
}

/// One HP-GL command: its name (one or two upper-case letters, or none) and the raw bytes of its parameters.
#[derive(Clone, Copy)]
pub struct Command<'a> {
    nm: [u8; 2],
    len: usize,
    pub body: &'a [u8],
}

impl Command<'_> {
    /// The name as text: "" for a command with no letters, one letter, or two.
    pub fn name(&self) -> &str {
        std::str::from_utf8(&self.nm[..self.len]).unwrap_or("")
    }
}

/// Where the commands start: after the first "enter HP-GL/2 mode" sequence (ESC % [-] 0..3 B), else at the first byte.
fn entry_point(b: &[u8]) -> usize {
    let n = b.len();
    let mut next = find(b, ESC, 0);
    while let Some(i) = next {
        if i + 1 >= n {
            break;
        }
        if b[i + 1] == b'%' {
            let mut j = i + 2;
            if j < n && b[j] == b'-' {
                j += 1;
            }
            if j < n && (b'0'..=b'3').contains(&b[j]) && j + 1 < n && b[j + 1] == b'B' {
                return j + 2;
            }
        }
        next = find(b, ESC, i + 1);
    }
    0
}

/// The index after a run of parameter bytes (digits and the punctuation an escape takes).
fn skip_params(b: &[u8], mut j: usize) -> usize {
    while j < b.len() && (is_digit(b[j]) || ESC_PARAM.contains(&b[j])) {
        j += 1;
    }
    j
}

/// The index after the PCL escape sequence that starts at `i` (read.ts's skipEscape).
fn skip_escape(b: &[u8], i: usize) -> usize {
    let n = b.len();
    if i + 1 >= n {
        return n;
    }
    let kind = b[i + 1];
    if kind == b'%' {
        let mut j = i + 2;
        if j < n && b[j] == b'-' {
            j += 1;
        }
        while j < n && is_digit(b[j]) {
            j += 1;
        }
        if j < n && is_letter(b[j]) {
            j += 1;
        }
        return j;
    }
    if kind == b'E' {
        return i + 2;
    }
    let mut j = skip_params(b, i + 2);
    if j < n && is_letter(b[j]) {
        j += 1;
    }
    skip_params(b, j)
}

/// The index of the next letter, `;` or ESC at or after `j`, which ends a command's parameters.
fn body_end(b: &[u8], mut j: usize) -> usize {
    while j < b.len() && !is_letter(b[j]) && b[j] != SEMI && b[j] != ESC {
        j += 1;
    }
    j
}

/// Splits a plot file into its HP-GL commands (read.ts's hpglCommands): PE takes everything to `;`, LB to its
/// terminator (ETX unless DT changes it), PCL escapes and PJL lines are skipped, and other bytes are one unnamed
/// command each.
pub fn commands(b: &[u8]) -> Vec<Command<'_>> {
    let mut out = Vec::new();
    let n = b.len();
    let mut term = ETX;
    let mut i = entry_point(b);
    while i < n {
        let c = b[i];
        if c == ESC {
            i = skip_escape(b, i);
            continue;
        }
        if c <= 32 || c == SEMI {
            i += 1;
            continue;
        }
        if c == AT_SIGN && b[i..].starts_with(b"@PJL") {
            i = match find(b, NEWLINE, i) {
                Some(nl) => nl + 1,
                None => n,
            };
            continue;
        }
        if !is_letter(c) {
            let j = body_end(b, i + 1);
            out.push(Command { nm: [0, 0], len: 0, body: &b[i..j] });
            i = j;
            continue;
        }
        if i + 1 >= n || !is_letter(b[i + 1]) {
            out.push(Command { nm: [upper(c), 0], len: 1, body: &b[i + 1..i + 1] });
            i += 1;
            continue;
        }
        let nm = [upper(c), upper(b[i + 1])];
        let start = i + 2;
        if &nm == b"PE" {
            let j = find(b, SEMI, start).unwrap_or(n);
            out.push(Command { nm, len: 2, body: &b[start..j] });
            i = j;
        } else if &nm == b"LB" {
            let mut j = start;
            while j < n && b[j] != term {
                j += 1;
            }
            out.push(Command { nm, len: 2, body: &b[start..j] });
            i = j + 1;
        } else {
            let j = body_end(b, start);
            let body = &b[start..j];
            if &nm == b"DT" {
                term = if !body.is_empty() && body[0] > 32 { body[0] } else { ETX };
            }
            out.push(Command { nm, len: 2, body });
            i = j;
        }
    }
    out
}

/// The commands as the TypeScript gives them: an array of { name, body } with body a Uint8Array.
pub fn commands_value(b: &[u8]) -> Value {
    Value::Arr(
        commands(b)
            .iter()
            .map(|c| Obj::new().set("name", c.name()).set("body", c.body.to_vec()).into())
            .collect(),
    )
}

/// `Number(m[0])` for a matched token, which is ASCII.
fn number_of(token: &[u8]) -> f64 {
    std::str::from_utf8(token).map_or(f64::NAN, js::to_number)
}

/// read.ts's numbers(body): `body`'s text matched with /[+-]?(?:\d+\.?\d*|\.\d+)/g, each as a number, into `out`.
fn numbers_into(b: &[u8], out: &mut Vec<f64>) {
    out.clear();
    let n = b.len();
    let mut i = 0;
    while i < n {
        let start = i;
        let mut j = i;
        if b[j] == b'+' || b[j] == b'-' {
            j += 1;
        }
        if j < n && is_digit(b[j]) {
            while j < n && is_digit(b[j]) {
                j += 1;
            }
            if j < n && b[j] == b'.' {
                j += 1;
                while j < n && is_digit(b[j]) {
                    j += 1;
                }
            }
        } else if j + 1 < n && b[j] == b'.' && is_digit(b[j + 1]) {
            j += 1;
            while j < n && is_digit(b[j]) {
                j += 1;
            }
        } else {
            i = start + 1;
            continue;
        }
        out.push(number_of(&b[start..j]));
        i = j;
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Pt {
    x: f64,
    y: f64,
}

fn pt_value(p: Pt) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

/// The sides of the plot window IW, in plotter units, with x0 <= x1 and y0 <= y1.
#[derive(Clone, Copy)]
struct Window {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

/// The mapping from user units to plotter units (before the page turn): x' = sx * x + ox, y' = sy * y + oy.
#[derive(Clone, Copy)]
struct Mapping {
    sx: f64,
    sy: f64,
    ox: f64,
    oy: f64,
}

const IDENTITY: Mapping = Mapping { sx: 1.0, sy: 1.0, ox: 0.0, oy: 0.0 };

fn same(a: Pt, b: Pt) -> bool {
    (a.x - b.x).abs() < 1e-9 && (a.y - b.y).abs() < 1e-9
}

/// The part of segment a to b inside the window (Liang and Barsky), or None when none of it is.
fn clip_segment(a: Pt, b: Pt, w: &Window) -> Option<(Pt, Pt)> {
    let mut t0 = 0.0;
    let mut t1 = 1.0;
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let p = [-dx, dx, -dy, dy];
    let q = [a.x - w.x0, w.x1 - a.x, a.y - w.y0, w.y1 - a.y];
    for k in 0..4 {
        if p[k] == 0.0 {
            if q[k] < 0.0 {
                return None;
            }
            continue;
        }
        let r = q[k] / p[k];
        if p[k] < 0.0 {
            if r > t1 {
                return None;
            }
            if r > t0 {
                t0 = r;
            }
        } else {
            if r < t0 {
                return None;
            }
            if r < t1 {
                t1 = r;
            }
        }
    }
    Some((Pt { x: a.x + t0 * dx, y: a.y + t0 * dy }, Pt { x: a.x + t1 * dx, y: a.y + t1 * dy }))
}

/// A run of points cut into the pieces inside the window (read.ts's clipRun).
fn clip_run(points: &[Pt], w: &Window) -> Vec<Vec<Pt>> {
    let mut pieces: Vec<Vec<Pt>> = Vec::new();
    let mut cur: Option<usize> = None;
    for k in 1..points.len() {
        let Some((s0, s1)) = clip_segment(points[k - 1], points[k], w) else {
            cur = None;
            continue;
        };
        match cur {
            Some(ci) if pieces[ci].last().is_some_and(|&l| same(l, s0)) => pieces[ci].push(s1),
            _ => {
                pieces.push(vec![s0, s1]);
                cur = Some(pieces.len() - 1);
            }
        }
    }
    pieces
}

/// A drawn shape, as read.ts's DxfShape.
enum Shape {
    Polyline { points: Vec<Pt>, closed: bool },
    Arc { center: Pt, radius: f64, start: f64, sweep: f64 },
    Text { at: Pt, text: String, height: f64, rotation: f64, h: f64, v: f64 },
    Fill { rings: Vec<Vec<Pt>> },
}

/// Whether a shape's box touches the window (a text is its point), read.ts's touches.
fn touches(shape: &Shape, w: &Window) -> bool {
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    let mut add = |p: Pt| {
        x0 = js::min(x0, p.x);
        y0 = js::min(y0, p.y);
        x1 = js::max(x1, p.x);
        y1 = js::max(y1, p.y);
    };
    match shape {
        Shape::Text { at, .. } => add(*at),
        Shape::Arc { center, radius, .. } => {
            add(Pt { x: center.x - radius, y: center.y - radius });
            add(Pt { x: center.x + radius, y: center.y + radius });
        }
        Shape::Polyline { points, .. } => points.iter().for_each(|&p| add(p)),
        Shape::Fill { rings } => rings.iter().for_each(|r| r.iter().for_each(|&p| add(p))),
    }
    x1 >= w.x0 && x0 <= w.x1 && y1 >= w.y0 && y0 <= w.y1
}

/// The sampled points of an arc (or a circle) in user units, from a start angle through a sweep, at most `chord`
/// degrees apart. None when the sweep needs more than ARC_SEGMENTS_MAX segments (read.ts's sampleArc).
fn sample_arc(center: Pt, radius: f64, start: f64, sweep: f64, chord: f64) -> Option<Vec<Pt>> {
    let step = js::min(180.0, js::max(0.5, chord));
    let count = js::max(1.0, js::round(sweep.abs() / step));
    if !(count <= ARC_SEGMENTS_MAX) {
        return None;
    }
    let n = count as usize;
    let mut out = Vec::new();
    for k in 0..=n {
        let a = ((start + (sweep * k as f64) / count) * PI) / 180.0;
        out.push(Pt { x: center.x + radius * js::cos(a), y: center.y + radius * js::sin(a) });
    }
    Some(out)
}

/// Turns a plot point a quarter turn counter-clockwise, `turns` times, about the origin.
fn turn(p: Pt, turns: f64) -> Pt {
    match js::rem(js::rem(turns, 4.0) + 4.0, 4.0) {
        t if t == 1.0 => Pt { x: -p.y, y: p.x },
        t if t == 2.0 => Pt { x: -p.x, y: -p.y },
        t if t == 3.0 => Pt { x: p.y, y: -p.x },
        _ => p,
    }
}

/// The pen's style as an entity carries it (read.ts's styleOf): the colour, the width (None for null) and the line type.
#[derive(Clone)]
struct LineType {
    name: String,
    dash: f64,
}

struct Entity {
    ty: &'static str,
    pen: f64,
    shape: Shape,
    color: u32,
    weight: Option<f64>,
    line: Option<Rc<LineType>>,
}

/// The state of one plot as its commands run, and what it has drawn (read.ts's Plotter).
struct Plotter {
    entities: Vec<Entity>,
    /// the counts in insertion order, and where each key sits
    skipped: Vec<(String, f64)>,
    index: HashMap<String, usize>,
    keybuf: String,
    pen: f64,
    parked: bool,
    down: bool,
    absolute: bool,
    pos: Pt,
    p1: Pt,
    p2: Pt,
    map: Mapping,
    turns: f64,
    win: Option<Window>,
    line_type: Option<Rc<LineType>>,
    dir_run: f64,
    dir_rise: f64,
    char_w: f64,
    char_h: f64,
    label_h: f64,
    label_v: f64,
    chord: f64,
    colours: HashMap<u64, u32>,
    widths: HashMap<u64, f64>,
    default_width: Option<f64>,
    width_of_diagonal: bool,
    run: Option<Vec<Pt>>,
    poly: Option<Vec<Vec<Pt>>>,
    poly_cur: Option<Vec<Pt>>,
    poly_done: Vec<Vec<Pt>>,
    page: f64,
}

impl Plotter {
    fn new() -> Plotter {
        Plotter {
            entities: Vec::new(),
            skipped: Vec::new(),
            index: HashMap::new(),
            keybuf: String::new(),
            pen: 1.0,
            parked: false,
            down: false,
            absolute: true,
            pos: Pt { x: 0.0, y: 0.0 },
            p1: Pt { x: 0.0, y: 0.0 },
            p2: DEFAULT_P2,
            map: IDENTITY,
            turns: 0.0,
            win: None,
            line_type: None,
            dir_run: 1.0,
            dir_rise: 0.0,
            char_w: DEFAULT_CHAR_W,
            char_h: DEFAULT_CHAR_H,
            label_h: 1.0,
            label_v: 2.0,
            chord: DEFAULT_CHORD,
            colours: HashMap::new(),
            widths: HashMap::new(),
            default_width: None,
            width_of_diagonal: false,
            run: None,
            poly: None,
            poly_cur: None,
            poly_done: Vec::new(),
            page: 1.0,
        }
    }

    fn count(&mut self, key: &str) {
        if let Some(&i) = self.index.get(key) {
            self.skipped[i].1 += 1.0;
        } else {
            self.index.insert(key.to_string(), self.skipped.len());
            self.skipped.push((key.to_string(), 1.0));
        }
    }

    /// Counts the key made by joining `parts`, without a new String for a key already counted.
    fn count_parts(&mut self, parts: &[&str]) {
        let mut key = std::mem::take(&mut self.keybuf);
        key.clear();
        for p in parts {
            key.push_str(p);
        }
        self.count(&key);
        self.keybuf = key;
    }

    /// Runs one command (read.ts's exec). `a` is the reusable buffer of its numbers.
    fn exec(&mut self, c: &Command, a: &mut Vec<f64>) {
        let name = c.name();
        if name != "PE" && name != "LB" {
            numbers_into(c.body, a);
        }
        match name {
            "" => self.count("(text)"),
            "IN" => self.reset(),
            "DT" => {}
            "BP" | "EC" | "NR" | "CO" | "OA" | "OC" | "OD" | "OE" | "OF" | "OG" | "OH" | "OI" | "OL" | "OO" | "OP" | "OS"
            | "OT" | "OW" => {}
            "DF" => self.defaults(),
            "SP" => {
                let n = if !a.is_empty() { js::trunc(a[0]) } else { 0.0 };
                self.select_pen(n, true);
            }
            "NP" | "PS" | "ES" | "CT" => {}
            "PU" => {
                self.down = false;
                self.move_all(a, false);
            }
            "PD" => {
                self.down = true;
                self.move_all(a, true);
            }
            "PA" => {
                self.absolute = true;
                let down = self.down;
                self.move_all(a, down);
            }
            "PR" => {
                self.absolute = false;
                let down = self.down;
                self.move_all(a, down);
            }
            "PE" => self.polyline(c.body),
            "PC" => {
                if a.len() >= 4 {
                    self.colour(js::trunc(a[0]), a[1], a[2], a[3]);
                }
            }
            "PW" => {
                if !a.is_empty() {
                    let pen = if a.len() > 1 { Some(js::trunc(a[1])) } else { None };
                    self.width(a[0], pen);
                }
            }
            "WU" => self.width_of_diagonal = !a.is_empty() && a[0] == 0.0,
            "LT" => self.line_type_of(a),
            "SC" => self.scaling(a),
            "IP" => self.points(a, false),
            "IR" => self.points(a, true),
            "IW" => self.window(a),
            "RO" => {
                if !a.is_empty() && [0.0, 90.0, 180.0, 270.0].contains(&a[0]) {
                    self.turns = a[0] / 90.0;
                } else {
                    self.count("RO");
                }
            }
            "CI" => self.circle(a),
            "AA" | "AR" => self.arc(a, name == "AR"),
            "EA" | "ER" => self.rectangle(a, name == "ER", false),
            "RA" | "RR" => self.rectangle(a, name == "RR", true),
            "EW" | "WG" => self.wedge(a, name == "WG"),
            "PM" => self.polygon_mode(if !a.is_empty() { js::trunc(a[0]) } else { 0.0 }),
            "FT" => {}
            "EP" => self.emit_outlines(),
            "FP" => self.emit_fill(),
            "SI" => {
                if a.len() >= 2 {
                    self.char_w = a[0] * PLU_PER_CM;
                    self.char_h = a[1] * PLU_PER_CM;
                } else {
                    self.char_w = DEFAULT_CHAR_W;
                    self.char_h = DEFAULT_CHAR_H;
                }
            }
            "SR" => {
                let across = (self.p2.x - self.p1.x).abs();
                let up = (self.p2.y - self.p1.y).abs();
                self.char_w = (across * if a.len() >= 2 { a[0] } else { 0.75 }) / 100.0;
                self.char_h = (up * if a.len() >= 2 { a[1] } else { 1.5 }) / 100.0;
            }
            "DI" | "DR" => {
                self.dir_run = if a.len() >= 2 { a[0] } else { 1.0 };
                self.dir_rise = if a.len() >= 2 { a[1] } else { 0.0 };
            }
            "LO" => self.label_origin(if !a.is_empty() { js::trunc(a[0]) } else { 1.0 }),
            "LB" => self.label(c.body),
            "PG" | "RP" => {
                self.flush_run();
                self.page += 1.0;
            }
            other => self.count(other),
        }
    }

    /// Ends the last pen-down run, and any polygon left open (read.ts's finish).
    fn finish(&mut self) {
        self.flush_run();
        self.break_poly();
        if self.poly.is_some() {
            self.count("PM (polygon never ended)");
        }
    }

    fn reset(&mut self) {
        self.pen = 1.0;
        self.down = false;
        self.absolute = true;
        self.p1 = Pt { x: 0.0, y: 0.0 };
        self.p2 = DEFAULT_P2;
        self.map = IDENTITY;
        self.turns = 0.0;
        self.win = None;
        self.colours.clear();
        self.widths.clear();
        self.default_width = None;
        self.width_of_diagonal = false;
        self.defaults();
    }

    /// The settings DF also restores: line type, character size and direction, label origin, chord.
    fn defaults(&mut self) {
        self.flush_run();
        self.down = false;
        self.absolute = true;
        self.line_type = None;
        self.dir_run = 1.0;
        self.dir_rise = 0.0;
        self.char_w = DEFAULT_CHAR_W;
        self.char_h = DEFAULT_CHAR_H;
        self.label_h = 1.0;
        self.label_v = 2.0;
        self.chord = DEFAULT_CHORD;
    }

    fn select_pen(&mut self, n: f64, park: bool) {
        self.flush_run();
        self.pen = n;
        self.parked = park && n == 0.0;
        if self.parked {
            self.down = false;
        }
    }

    /// (colour, width, line type) of a pen's entities at this moment.
    fn style_of(&self, pen: f64) -> (u32, Option<f64>, Option<Rc<LineType>>) {
        let key = js::map_key(pen);
        let weight = self.widths.get(&key).copied().or(self.default_width);
        // a pen that is not a number (an infinite one) has no palette slot: it is black
        let slot = if pen.is_finite() { PALETTE[js::rem(js::rem(pen - 1.0, 8.0) + 8.0, 8.0) as usize] } else { PALETTE[0] };
        let color = self.colours.get(&key).copied().unwrap_or(slot);
        (color, weight, self.line_type.clone())
    }

    /// Adds an entity in the pen's layer, unless it is off the drawn page or outside IW.
    fn emit(&mut self, ty: &'static str, shape: Shape, pen: f64) {
        if self.parked {
            return;
        }
        if self.page > 1.0 {
            let page = s(self.page);
            self.count_parts(&[ty, " (page ", page.as_str(), ")"]);
            return;
        }
        if let Some(w) = self.win {
            if !touches(&shape, &w) {
                self.count_parts(&[ty, " outside IW"]);
                return;
            }
        }
        let (color, weight, line) = self.style_of(pen);
        self.entities.push(Entity { ty, pen, shape, color, weight, line });
    }

    fn flush_run(&mut self) {
        let Some(r) = self.run.take() else {
            return;
        };
        if r.len() < 2 {
            return;
        }
        let pen = self.pen;
        let pieces = match self.win {
            Some(w) => clip_run(&r, &w),
            None => vec![r],
        };
        for p in pieces {
            if p.len() >= 2 {
                self.emit("PD", Shape::Polyline { points: p, closed: false }, pen);
            }
        }
    }

    /// The plot point for a user point, through the mapping and the turn.
    fn plot_at(&self, x: f64, y: f64) -> Pt {
        turn(Pt { x: self.map.sx * x + self.map.ox, y: self.map.sy * y + self.map.oy }, self.turns)
    }

    /// The plot vector for a user vector: the mapping's scale only, then the turn.
    fn plot_vec(&self, dx: f64, dy: f64) -> Pt {
        turn(Pt { x: self.map.sx * dx, y: self.map.sy * dy }, self.turns)
    }

    /// The user point for a plot point, the inverse of plot_at.
    fn user_at(&self, p: Pt) -> Pt {
        let t = turn(p, 4.0 - js::rem(js::rem(self.turns, 4.0) + 4.0, 4.0));
        let sx = if self.map.sx == 0.0 { 1.0 } else { self.map.sx };
        let sy = if self.map.sy == 0.0 { 1.0 } else { self.map.sy };
        Pt { x: (t.x - self.map.ox) / sx, y: (t.y - self.map.oy) / sy }
    }

    /// Whether the mapping scales x and y alike, so a circle stays a circle.
    fn isotropic(&self) -> bool {
        let a = self.map.sx.abs();
        let b = self.map.sy.abs();
        (a - b).abs() <= 1e-9 * js::max(js::max(a, b), 1.0)
    }

    fn offset(&self, p: Pt, v: Pt) -> Pt {
        Pt { x: p.x + v.x, y: p.y + v.y }
    }

    /// Moves the pen to a point in plot units: a run grows when the pen is down, and a pen-up move ends it.
    fn move_to(&mut self, target: Pt, down: bool) {
        if self.poly.is_some() {
            if down {
                if self.poly_cur.is_none() {
                    self.poly_cur = Some(vec![self.pos]);
                }
                if let Some(cur) = self.poly_cur.as_mut() {
                    cur.push(target);
                }
            } else {
                self.break_poly();
            }
            self.pos = target;
            return;
        }
        if down && !self.parked {
            if self.run.is_none() {
                self.run = Some(vec![self.pos]);
            }
            if let Some(r) = self.run.as_mut() {
                r.push(target);
            }
        } else {
            self.flush_run();
        }
        self.pos = target;
    }

    /// Moves to each pair of parameters: absolute or relative, as PA and PR set it.
    fn move_all(&mut self, a: &[f64], down: bool) {
        for k in 0..a.len() / 2 {
            let t = self.target(a[2 * k], a[2 * k + 1]);
            self.move_to(t, down);
        }
    }

    /// The plot point a coordinate pair names: absolute, or relative to the pen position.
    fn target(&self, x: f64, y: f64) -> Pt {
        if self.absolute {
            self.plot_at(x, y)
        } else {
            let v = self.plot_vec(x, y);
            self.offset(self.pos, v)
        }
    }

    fn break_poly(&mut self) {
        if let Some(cur) = self.poly_cur.take() {
            if cur.len() >= 2 {
                if let Some(poly) = self.poly.as_mut() {
                    poly.push(cur);
                }
            }
        }
    }

    fn polygon_mode(&mut self, n: f64) {
        if n == 0.0 {
            self.flush_run();
            self.poly = Some(Vec::new());
            self.poly_cur = None;
        } else if n == 1.0 {
            self.break_poly();
        } else if n == 2.0 && self.poly.is_some() {
            self.break_poly();
            self.poly_done = self.poly.take().unwrap_or_default();
        }
    }

    fn emit_fill(&mut self) {
        let rings = std::mem::take(&mut self.poly_done);
        if !rings.is_empty() {
            let pen = self.pen;
            self.emit("FP", Shape::Fill { rings }, pen);
        }
    }

    fn emit_outlines(&mut self) {
        let rings = std::mem::take(&mut self.poly_done);
        let pen = self.pen;
        for r in rings {
            self.emit("EP", Shape::Polyline { points: r, closed: true }, pen);
        }
    }

    /// The colour PC gives: percentages (0 to 100) when every value is in that range, else 0 to 255.
    fn colour(&mut self, pen: f64, r: f64, g: f64, b: f64) {
        self.flush_run();
        let k = if js::max(js::max(r, g), b) > 100.0 { 1.0 } else { 2.55 };
        let c = |v: f64| js::min(255.0, js::max(0.0, js::round(v * k)));
        let rgb = ((c(r) as u32) << 16) | ((c(g) as u32) << 8) | (c(b) as u32);
        self.colours.insert(js::map_key(pen), rgb);
    }

    fn width(&mut self, w: f64, pen: Option<f64>) {
        self.flush_run();
        let mm = if self.width_of_diagonal {
            w * js::hypot2(self.p2.x - self.p1.x, self.p2.y - self.p1.y) * MM_PER_PLU
        } else {
            w
        };
        match pen {
            None => {
                self.widths.clear();
                self.default_width = Some(mm);
            }
            Some(p) => {
                self.widths.insert(js::map_key(p), mm);
            }
        }
    }

    fn line_type_of(&mut self, a: &[f64]) {
        self.flush_run();
        if a.is_empty() || a[0] == 0.0 {
            self.line_type = None;
            return;
        }
        let dash = (if a.len() > 1 { a[1] } else { 4.0 }) * PLU_PER_MM;
        self.line_type = Some(Rc::new(LineType { name: format!("HP-GL LT {}", s(js::trunc(a[0]))), dash }));
    }

    /// SC: the user window (xmin, xmax, ymin, ymax) maps onto the plotting area P1 to P2, anisotropic or isotropic.
    fn scaling(&mut self, a: &[f64]) {
        if a.is_empty() {
            self.map = IDENTITY;
            return;
        }
        if a.len() < 4 {
            return;
        }
        let ty = if a.len() > 4 { js::trunc(a[4]) } else { 0.0 };
        if ty == 2.0 {
            self.count("SC type 2");
            return;
        }
        let (xmin, xmax, ymin, ymax) = (a[0], a[1], a[2], a[3]);
        let size_x = self.p2.x - self.p1.x;
        let size_y = self.p2.y - self.p1.y;
        let dx = xmax - xmin;
        let dy = ymax - ymin;
        let mut sx = if dx.abs() > 1e-9 { size_x / dx } else { 1.0 };
        let mut sy = if dy.abs() > 1e-9 { size_y / dy } else { 1.0 };
        if ty == 1.0 {
            let m = js::min(sx.abs(), sy.abs());
            let gx = if sx == 0.0 || sx.is_nan() { 1.0 } else { sx };
            let gy = if sy == 0.0 || sy.is_nan() { 1.0 } else { sy };
            sx = js::sign(gx) * m;
            sy = js::sign(gy) * m;
            let left = (if a.len() > 5 { js::min(100.0, js::max(0.0, a[5])) } else { 50.0 }) / 100.0;
            let bottom = (if a.len() > 6 { js::min(100.0, js::max(0.0, a[6])) } else { 50.0 }) / 100.0;
            let off_x = (size_x - dx * sx) * left;
            let off_y = (size_y - dy * sy) * bottom;
            self.map = Mapping { sx, sy, ox: self.p1.x + off_x - xmin * sx, oy: self.p1.y + off_y - ymin * sy };
            return;
        }
        self.map = Mapping { sx, sy, ox: self.p1.x - xmin * sx, oy: self.p1.y - ymin * sy };
    }

    /// IP (points P1 and P2 in plotter units) and IR (the same as percentages of the page).
    fn points(&mut self, a: &[f64], percent: bool) {
        if a.is_empty() {
            self.p1 = Pt { x: 0.0, y: 0.0 };
            self.p2 = DEFAULT_P2;
            self.map = IDENTITY;
            return;
        }
        let at = |x: f64, y: f64| {
            if percent {
                Pt { x: (x * DEFAULT_P2.x) / 100.0, y: (y * DEFAULT_P2.y) / 100.0 }
            } else {
                Pt { x, y }
            }
        };
        if a.len() >= 4 {
            self.p1 = at(a[0], a[1]);
            self.p2 = at(a[2], a[3]);
        } else if a.len() >= 2 {
            // one point moves P1 and keeps the span
            let span = Pt { x: self.p2.x - self.p1.x, y: self.p2.y - self.p1.y };
            self.p1 = at(a[0], a[1]);
            self.p2 = Pt { x: self.p1.x + span.x, y: self.p1.y + span.y };
        }
    }

    fn window(&mut self, a: &[f64]) {
        if a.len() < 4 {
            self.win = None;
            return;
        }
        self.win = Some(Window {
            x0: js::min(a[0], a[2]),
            y0: js::min(a[1], a[3]),
            x1: js::max(a[0], a[2]),
            y1: js::max(a[1], a[3]),
        });
    }

    /// LO: the label origin's cell, numbered 1 to 9 from the bottom left (read.ts's labelOrigin).
    fn label_origin(&mut self, n0: f64) {
        let n = if n0.is_finite() { n0 } else { 1.0 };
        let col = js::rem(js::rem(n - 1.0, 3.0) + 3.0, 3.0);
        let row = (js::rem(js::rem(n - 1.0, 9.0) + 9.0, 9.0) / 3.0).floor();
        self.label_h = [1.0, 2.0, 3.0][col as usize];
        self.label_v = [5.0, 3.0, 1.0][row as usize];
    }

    /// LB: the text, drawn from the pen position along the direction, which the pen then moves past.
    fn label(&mut self, body: &[u8]) {
        self.flush_run();
        let d = turn(Pt { x: self.dir_run, y: self.dir_rise }, self.turns);
        let len0 = js::hypot2(d.x, d.y);
        let len = if len0 == 0.0 || len0.is_nan() { 1.0 } else { len0 };
        let u = Pt { x: d.x / len, y: d.y / len };
        let deg = (js::atan2(u.y, u.x) * 180.0) / PI;
        if !body.is_empty() {
            let pen = self.pen;
            let shape = Shape::Text {
                at: self.pos,
                text: js::latin1(body),
                height: self.char_h,
                rotation: deg,
                h: self.label_h,
                v: self.label_v,
            };
            self.emit("LB", shape, pen);
        }
        let adv = self.char_w * body.len() as f64;
        self.pos = Pt { x: self.pos.x + u.x * adv, y: self.pos.y + u.y * adv };
    }

    /// CI: a circle about the pen position, which stays where it is.
    fn circle(&mut self, a: &[f64]) {
        if a.is_empty() || self.parked {
            return;
        }
        self.flush_run();
        let r = a[0];
        if self.poly.is_some() {
            self.count("CI in polygon mode");
            return;
        }
        let pen = self.pen;
        if self.isotropic() {
            let radius = (r * self.map.sx).abs();
            let center = self.pos;
            self.emit("CI", Shape::Arc { center, radius, start: 0.0, sweep: 360.0 }, pen);
        } else {
            let chord = if a.len() > 1 { a[1] } else { self.chord };
            // a full turn at 0.5 degrees or more is at most 720 segments, so the sample is never None here
            if let Some(pts) = sample_arc(self.user_at(self.pos), r, 0.0, 360.0, chord) {
                let points = pts.iter().map(|&p| self.plot_at(p.x, p.y)).collect();
                self.emit("CI", Shape::Polyline { points, closed: true }, pen);
            }
        }
    }

    /// The points of a curve from the pen position through a sweep, about `centre` (plot units), sampled in user units.
    fn sampled_arc(&self, centre: Pt, sweep: f64, chord: f64) -> Option<Vec<Pt>> {
        let uc = self.user_at(centre);
        let us = self.user_at(self.pos);
        let ur = js::hypot2(us.x - uc.x, us.y - uc.y);
        let start = (js::atan2(us.y - uc.y, us.x - uc.x) * 180.0) / PI;
        let pts = sample_arc(uc, ur, start, sweep, chord)?;
        Some(pts.into_iter().map(|p| self.plot_at(p.x, p.y)).collect())
    }

    /// AA (centre absolute) and AR (centre relative to the pen): an arc from the pen position, through a sweep.
    fn arc(&mut self, a: &[f64], relative: bool) {
        if a.len() < 3 {
            return;
        }
        let sweep = a[2];
        let chord = if a.len() > 3 { a[3] } else { self.chord };
        let centre = if relative {
            let v = self.plot_vec(a[0], a[1]);
            self.offset(self.pos, v)
        } else {
            self.plot_at(a[0], a[1])
        };
        let v = Pt { x: self.pos.x - centre.x, y: self.pos.y - centre.y };
        let r = js::hypot2(v.x, v.y);
        let start = (js::atan2(v.y, v.x) * 180.0) / PI;
        // a mirror (a negative scale) turns the sweep the other way round
        let mirror = if self.map.sx * self.map.sy < 0.0 { -1.0 } else { 1.0 };
        let end_angle = ((start + sweep * mirror) * PI) / 180.0;
        let end = Pt { x: centre.x + r * js::cos(end_angle), y: centre.y + r * js::sin(end_angle) };
        if self.poly.is_some() {
            // inside a polygon the curve is part of its outline, so it is sampled into the subpath
            match self.sampled_arc(centre, sweep, chord) {
                Some(pts) => {
                    if self.poly_cur.is_none() {
                        self.poly_cur = Some(vec![self.pos]);
                    }
                    if let Some(cur) = self.poly_cur.as_mut() {
                        cur.extend_from_slice(&pts[1..]);
                    }
                    self.pos = pts[pts.len() - 1];
                }
                None => {
                    self.count("AA (sweep too long)");
                    self.pos = end;
                }
            }
            return;
        }
        if self.down && !self.parked {
            self.flush_run();
            let pen = self.pen;
            if self.isotropic() {
                self.emit("AA", Shape::Arc { center: centre, radius: r, start, sweep: sweep * mirror }, pen);
            } else {
                match self.sampled_arc(centre, sweep, chord) {
                    Some(points) => self.emit("AA", Shape::Polyline { points, closed: false }, pen),
                    None => self.count("AA (sweep too long)"),
                }
            }
            self.pos = end;
            return;
        }
        self.move_to(end, false);
    }

    /// EA and ER (edges) and RA and RR (filled): a rectangle between the pen position and the given corner.
    fn rectangle(&mut self, a: &[f64], relative: bool, filled: bool) {
        if a.len() < 2 {
            return;
        }
        let corner = if relative {
            let v = self.plot_vec(a[0], a[1]);
            Pt { x: self.pos.x + v.x, y: self.pos.y + v.y }
        } else {
            self.plot_at(a[0], a[1])
        };
        let ring = vec![self.pos, Pt { x: corner.x, y: self.pos.y }, corner, Pt { x: self.pos.x, y: corner.y }];
        let ty = if filled {
            if relative {
                "RR"
            } else {
                "RA"
            }
        } else if relative {
            "ER"
        } else {
            "EA"
        };
        let pen = self.pen;
        if filled {
            self.emit(ty, Shape::Fill { rings: vec![ring] }, pen);
        } else {
            self.emit(ty, Shape::Polyline { points: ring, closed: true }, pen);
        }
    }

    /// EW (edge) and WG (filled): a wedge from the pen position, its radius in user units.
    fn wedge(&mut self, a: &[f64], filled: bool) {
        if a.len() < 3 {
            return;
        }
        let uc = self.user_at(self.pos);
        let chord = if a.len() > 3 { a[3] } else { self.chord };
        let Some(sampled) = sample_arc(uc, a[0], a[1], a[2], chord) else {
            self.count(if filled { "WG (sweep too long)" } else { "EW (sweep too long)" });
            return;
        };
        let mut ring = vec![self.pos];
        ring.extend(sampled.iter().map(|&p| self.plot_at(p.x, p.y)));
        let pen = self.pen;
        if filled {
            self.emit("WG", Shape::Fill { rings: vec![ring] }, pen);
        } else {
            self.emit("EW", Shape::Polyline { points: ring, closed: true }, pen);
        }
    }

    /// PE: a polyline encoded in ASCII (see pe_decode). Its points are relative to the pen unless `=` makes the next
    /// one absolute; `<` lifts the pen for its first point; `>` gives the fraction bits; `7` selects base 32; `:`
    /// selects a pen (read.ts's polyline).
    fn polyline(&mut self, body: &[u8]) {
        let bytes: Vec<u8> = body.iter().copied().filter(|&c| c > 32).collect();
        let mut base = 64.0;
        let mut frac = 0.0;
        let mut abs_next = false;
        let mut lift_next = false;
        let mut queue: Vec<(f64, f64)> = Vec::new();
        let mut values: Vec<f64> = Vec::new();
        let mut factors: Vec<f64> = Vec::new();
        let mut i = 0;
        while i < bytes.len() {
            let c = bytes[i];
            if c == 58 || c == 60 || c == 62 || c == 61 || c == 55 {
                i += 1;
                if c == 58 {
                    i = pe_decode(&bytes, i, 0.0, base, 1, &mut values, &mut factors);
                    if !values.is_empty() {
                        self.select_pen(js::trunc(values[0]), false);
                    }
                    push_pairs(&mut queue, &values, 1);
                } else if c == 60 {
                    lift_next = true;
                } else if c == 62 {
                    i = pe_decode(&bytes, i, 0.0, base, 1, &mut values, &mut factors);
                    frac = if !values.is_empty() { js::trunc(values[0]) } else { 0.0 };
                    push_pairs(&mut queue, &values, 1);
                } else if c == 61 {
                    abs_next = true;
                } else {
                    base = 32.0;
                }
            } else {
                let next = pe_decode(&bytes, i, frac, base, usize::MAX, &mut values, &mut factors);
                if next == i {
                    // a byte that is neither a number nor a control: skipped, and counted
                    self.count("PE (stray byte)");
                    i += 1;
                    continue;
                }
                i = next;
                push_pairs(&mut queue, &values, 0);
            }
            self.flush_pe(&mut queue, &mut abs_next, &mut lift_next);
        }
        self.flush_pe(&mut queue, &mut abs_next, &mut lift_next);
    }

    /// Plots the PE points queued by one token (read.ts's flush inside polyline).
    fn flush_pe(&mut self, queue: &mut Vec<(f64, f64)>, abs_next: &mut bool, lift_next: &mut bool) {
        if queue.is_empty() {
            return;
        }
        let mut first = true;
        for &(x, y) in queue.iter() {
            // only the group's first point is absolute (when `=` came before it), and only it can be the lifted move
            let target = if first && *abs_next {
                self.plot_at(x, y)
            } else {
                let v = self.plot_vec(x, y);
                self.offset(self.pos, v)
            };
            self.move_to(target, !(first && *lift_next));
            first = false;
        }
        self.down = !(*lift_next && queue.len() == 1);
        *abs_next = false;
        *lift_next = false;
        queue.clear();
    }

}

/// The drawing as read.ts's DxfDrawing, without its hiddenLayers Set (index.ts adds it): the keys in its order.
fn drawing(entities: Vec<Value>, skipped: Obj) -> Value {
    Obj::new()
        .set("entities", Value::Arr(entities))
        .set("meshes", Value::Arr(Vec::new()))
        .set("solids", Value::Arr(Vec::new()))
        .set("skipped", skipped)
        .set("mmPerUnit", MM_PER_PLU)
        .set("xrefs", Value::Arr(Vec::new()))
        .into()
}

fn push_pairs(out: &mut Vec<(f64, f64)>, values: &[f64], from: usize) {
    let mut k = from;
    while k + 1 < values.len() {
        out.push((values[k], values[k + 1]));
        k += 2;
    }
}

/// Decodes the PE numbers from `start` (read.ts's peDecode): each value is groups of bytes, the last one in the
/// terminator range (191 to 254 in base 64, 95 to 126 in base 32), the first of each at least 63. The bits are the
/// zigzag of the value, and `frac` fraction bits scale it. A byte below 63 ends the list; `max` stops it after that
/// many values. Returns the index where it stopped, the values in `values`.
fn pe_decode(
    b: &[u8],
    start: usize,
    frac: f64,
    base: f64,
    max: usize,
    values: &mut Vec<f64>,
    factors: &mut Vec<f64>,
) -> usize {
    values.clear();
    factors.clear();
    let terminator: u8 = if base == 64.0 { 191 } else { 95 };
    let div = js::pow(2.0, frac);
    // JavaScript's truth for a number: not 0, not NaN
    let scaled = frac != 0.0 && !frac.is_nan();
    let mut i = start;
    while i < b.len() {
        let v = b[i];
        if v < 63 {
            return i;
        }
        if v >= terminator {
            factors.push((v - terminator) as f64);
            let mut x = 0.0;
            for k in (0..factors.len()).rev() {
                x = x * base + factors[k];
            }
            factors.clear();
            if js::rem(x, 2.0) == 1.0 {
                x = -(x - 1.0);
            }
            x /= 2.0;
            values.push(if scaled { x / div } else { x });
            if values.len() >= max {
                return i + 1;
            }
        } else {
            factors.push((v - 63) as f64);
        }
        i += 1;
    }
    b.len()
}

/// Reads an HP-GL or HP-GL/2 plot file into the DxfDrawing's value (read.ts's parseHpgl, without hiddenLayers).
/// A file with no HP-GL command in it is refused; a command this reader does not understand is counted in
/// `skipped` by its name, never a crash.
pub fn parse_hpgl(bytes: &[u8]) -> Result<Value, String> {
    let cmds = commands(bytes);
    let known = cmds.iter().filter(|c| is_known(c.name())).count();
    if known == 0 || known * 2 < cmds.len() {
        return Err("it isn't an HP-GL plot file: no HP-GL command was found where one should be".to_string());
    }
    let mut p = Plotter::new();
    let mut a = Vec::new();
    for c in &cmds {
        p.exec(c, &mut a);
    }
    p.finish();
    let entities: Vec<Value> = p.entities.iter().map(entity_value).collect();
    let mut skipped = Obj::new();
    for (k, v) in &p.skipped {
        skipped.put(k.clone(), *v);
    }
    Ok(drawing(entities, skipped))
}

fn entity_value(e: &Entity) -> Value {
    let shape = match &e.shape {
        Shape::Polyline { points, closed } => Obj::new()
            .set("kind", "polyline")
            .set("points", Value::Arr(points.iter().map(|&p| pt_value(p)).collect()))
            .set("closed", *closed),
        Shape::Arc { center, radius, start, sweep } => Obj::new()
            .set("kind", "arc")
            .set("center", pt_value(*center))
            .set("radius", *radius)
            .set("startAngle", *start)
            .set("sweepAngle", *sweep),
        Shape::Text { at, text, height, rotation, h, v } => Obj::new()
            .set("kind", "text")
            .set("at", pt_value(*at))
            .set("text", text.as_str())
            .set("height", *height)
            .set("rotation", *rotation)
            .set("hAlign", *h)
            .set("vAlign", *v),
        Shape::Fill { rings } => Obj::new().set("kind", "fill").set(
            "rings",
            Value::Arr(rings.iter().map(|r| Value::Arr(r.iter().map(|&p| pt_value(p)).collect())).collect()),
        ),
    };
    let weight = match e.weight {
        Some(w) => Value::Num(w),
        None => Value::Null,
    };
    let line = match &e.line {
        Some(lt) => Obj::new().set("name", lt.name.as_str()).set("dashes", vec![lt.dash, lt.dash]).into(),
        None => Value::Null,
    };
    let style = Obj::new().set("color", e.color as f64).set("weight", weight).set("lineType", line);
    Obj::new()
        .set("type", e.ty)
        .set("layer", format!("Pen {}", s(e.pen)))
        .set("shape", shape)
        .set("style", style)
        .into()
}
