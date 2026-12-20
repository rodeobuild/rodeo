//! ../src/igesRead.ts: an IGES file's text read without OpenCascade (the Global section, the directory entries, the
//! parameter lines joined and split at the delimiters), the unit factors, and the per-entity readers (arcs, conics,
//! splines, patches, the solids' shells, faces, loops, edges and vertices, notes, polylines, levels). Step for step.
//!
//! The text is the file's bytes, each one a character of windows-1252 (format's decodeLatin1, which the TypeScript
//! reads with too), so positions are byte positions and the parsing is on bytes; only the strings given back are
//! decoded. Where a count read from the file runs past the data, the TypeScript pushed zeros (or undefined) for
//! ever; here the loop stops where the data runs out, and the TypeScript does the same (see the fixes noted on each
//! function). A well-formed file reads the same.

use rodeo_format::js;
use rodeo_format::text::decode_latin1;
use std::collections::{HashMap, HashSet};

/// A point in the file's own units.
pub type P3 = [f64; 3];

/// A parameter as the file wrote it: a number, a Hollerith string's text, or null when empty (IgesParam).
#[derive(Clone, Debug, PartialEq)]
pub enum Param {
    Num(f64),
    Text(String),
    Null,
}

/// One directory entry with its parameters (IgesEntity). The numbers are as Number reads them, `|| 0` where the
/// TypeScript has it; the status is the 8 bytes of the first directory line's field 9.
#[derive(Clone, Debug)]
pub struct Entity {
    pub pointer: f64,
    pub typ: f64,
    pub form: f64,
    pub level: f64,
    pub colour: f64,
    pub status: [u8; 8],
    pub transform: f64,
    pub params: Vec<Param>,
}

/// The Global section's fields and the three values the reader needs (IgesGlobal).
#[derive(Clone, Debug)]
pub struct Global {
    pub fields: Vec<Param>,
    pub unit_flag: f64,
    pub unit_name: String,
    pub version: f64,
}

/// A read file (IgesFile): its entities in directory order (the TypeScript's Map, by pointer), and the pointers of
/// the entities with no parameter lines.
pub struct IgesFile {
    pub global: Global,
    pub entities: Vec<Entity>,
    index: HashMap<u64, usize>,
    pub missing: Vec<f64>,
}

impl IgesFile {
    /// `entities.get(pointer)`.
    pub fn get(&self, pointer: f64) -> Option<&Entity> {
        self.index.get(&js::map_key(pointer)).map(|&i| &self.entities[i])
    }
}

/// `params[i]` for a JavaScript index: None where it is undefined (a fraction, a negative number or past the end).
pub fn param(params: &[Param], i: f64) -> Option<&Param> {
    js::index_of(i, params.len()).map(|k| &params[k])
}

/// `num(params[i])`: the number there, 0 for anything else (undefined, text, null).
pub fn num_at(params: &[Param], i: f64) -> f64 {
    match param(params, i) {
        Some(Param::Num(n)) => *n,
        _ => 0.0,
    }
}

/// `str(params[i])`: the text there, "" for anything else.
pub fn str_at(params: &[Param], i: f64) -> &str {
    match param(params, i) {
        Some(Param::Text(s)) => s,
        _ => "",
    }
}

/// `point(params, at)`: three parameters from `at` (missing ones are 0).
pub fn point_at(params: &[Param], at: f64) -> P3 {
    [num_at(params, at), num_at(params, at + 1.0), num_at(params, at + 2.0)]
}

/// JavaScript's trim, on bytes: the white space that the windows-1252 text has (\t to \r, space and U+00A0).
fn is_space_byte(b: u8) -> bool {
    matches!(b, 9..=13 | 32 | 160)
}

/// `s.trim()` of bytes.
pub fn trim_bytes(b: &[u8]) -> &[u8] {
    let s = b.iter().position(|&c| !is_space_byte(c)).unwrap_or(b.len());
    let e = b.iter().rposition(|&c| !is_space_byte(c)).map_or(s, |i| i + 1);
    &b[s..e.max(s)]
}

/// The text of some bytes, as a string (ASCII bytes need no decoding).
fn with_text<R>(b: &[u8], f: impl FnOnce(&str) -> R) -> R {
    if b.is_ascii() {
        f(std::str::from_utf8(b).unwrap_or(""))
    } else {
        f(&decode_latin1(b))
    }
}

/// `Number(text)` of some bytes.
fn number_of(b: &[u8]) -> f64 {
    with_text(b, js::to_number)
}

/// Whether `t` matches /^[-+]?(\d+\.?\d*|\.\d+)([eEdD][-+]?\d+)?$/, by hand on its bytes.
fn is_number_text(t: &[u8]) -> bool {
    let n = t.len();
    let digit = |i: usize| i < n && t[i].is_ascii_digit();
    let mut i = 0;
    if i < n && (t[i] == b'+' || t[i] == b'-') {
        i += 1;
    }
    if digit(i) {
        while digit(i) {
            i += 1;
        }
        if i < n && t[i] == b'.' {
            i += 1;
            while digit(i) {
                i += 1;
            }
        }
    } else if i < n && t[i] == b'.' && digit(i + 1) {
        i += 1;
        while digit(i) {
            i += 1;
        }
    } else {
        return false;
    }
    if i < n && matches!(t[i], b'e' | b'E' | b'd' | b'D') {
        i += 1;
        if i < n && (t[i] == b'+' || t[i] == b'-') {
            i += 1;
        }
        if !digit(i) {
            return false;
        }
        while digit(i) {
            i += 1;
        }
    }
    i == n
}

/// A field that is not Hollerith: a number when it is one (a D exponent is read as E, and the value must be finite),
/// else its text. `t` is already trimmed.
fn number_or_text(t: &[u8]) -> Param {
    if is_number_text(t) {
        let mut v = t.to_vec();
        if let Some(p) = v.iter().position(|&c| c == b'd' || c == b'D') {
            v[p] = b'E';
        }
        let n = number_of(&v);
        if n.is_finite() {
            return Param::Num(n);
        }
    }
    Param::Text(decode_latin1(t))
}

/// scanTo: the first parameter or record delimiter at or after `from`, or the record's length.
fn scan_to(record: &[u8], from: u64, pd: u8, rd: u8) -> u64 {
    let n = record.len() as u64;
    let mut j = from;
    while j < n && record[j as usize] != pd && record[j as usize] != rd {
        j += 1;
    }
    j
}

/// The fields of a record (fieldsOf): an nH string is taken whole, so a delimiter inside one does not split it; an
/// empty field is null. Splits on the parameter delimiter `pd`; the record delimiter `rd` ends the record.
/// A Hollerith count that runs past the string's end gives the text up to the next delimiter, as the TypeScript does.
pub fn fields_of(record: &[u8], pd: u8, rd: u8) -> Vec<Param> {
    let n = record.len() as u64;
    let mut out = Vec::new();
    let mut i: u64 = 0;
    loop {
        // a Hollerith string is its count, an H, then that many characters; spaces before the count are padding
        let mut k = i;
        while k < n && record[k as usize] == b' ' {
            k += 1;
        }
        let win = &record[k as usize..(k + 12).min(n) as usize];
        // /^(\d+)H/ on the next twelve characters: the digits, then an H right after them
        let digits = win.iter().take_while(|c| c.is_ascii_digit()).count();
        if digits >= 1 && digits < win.len() && win[digits] == b'H' {
            let count = win[..digits].iter().fold(0u64, |acc, &c| acc * 10 + (c - b'0') as u64);
            let start = k + digits as u64 + 1;
            let end = start + count;
            let mut after = end;
            while after < n && record[after as usize] == b' ' {
                after += 1;
            }
            let closed = after >= n || record[after as usize] == pd || record[after as usize] == rd;
            let stop = if closed { end } else { scan_to(record, start, pd, rd) };
            let from = start.min(n);
            let to = stop.min(n).max(from);
            out.push(Param::Text(decode_latin1(&record[from as usize..to as usize])));
            i = stop;
        } else {
            let mut j = i;
            while j < n && record[j as usize] != pd && record[j as usize] != rd {
                j += 1;
            }
            let t = trim_bytes(&record[i as usize..j as usize]);
            out.push(if t.is_empty() { Param::Null } else { number_or_text(t) });
            i = j;
        }
        if i >= n || record[i as usize] == rd {
            break;
        }
        i += 1;
    }
    out
}

/// The lines of a section (its letter in column 73), each with its 72 data columns. Splitting on \n alone gives the
/// same lines as the TypeScript's /\r?\n/: a carriage return before the newline is past column 72 or is not a letter.
fn section_lines<'a>(text: &'a [u8], letter: u8) -> Vec<&'a [u8]> {
    text.split(|&c| c == b'\n').filter(|l| l.len() >= 73 && l[72] == letter).map(|l| &l[..72]).collect()
}

/// readIgesText: the file's text read into its Global values, entities and missing pointers. Errors where the
/// TypeScript throws (no Global section, no entities), with the same words.
pub fn read_iges_text(text: &[u8]) -> Result<IgesFile, String> {
    let mut g: Vec<u8> = Vec::new();
    for line in section_lines(text, b'G') {
        g.extend_from_slice(line);
    }
    if g.is_empty() {
        return Err("not an IGES file: no Global section".to_string());
    }
    // the first two Global fields are the delimiters, `1H,` and `1H;`; an empty pair (`,,`) means the defaults.
    // Each `.` in the TypeScript's patterns is any character but a line end.
    let any = |c: u8| c != b'\r' && c != b'\n';
    let pd = if g.len() >= 3 && g[0] == b'1' && g[1] == b'H' && any(g[2]) { g[2] } else { b',' };
    let rd = if g.len() >= 6 && g[0] == b'1' && g[1] == b'H' && any(g[2]) && g[3] == b'1' && g[4] == b'H' && any(g[5]) {
        g[5]
    } else {
        b';'
    };
    let fields = fields_of(&g, pd, rd);
    let to_num = |p: Option<&Param>| -> f64 {
        match p {
            None => f64::NAN,
            Some(Param::Num(n)) => *n,
            Some(Param::Null) => 0.0,
            Some(Param::Text(s)) => js::to_number(s),
        }
    };
    let unit_flag = to_num(fields.get(13));
    let version = to_num(fields.get(22));
    let unit_name = match fields.get(14) {
        Some(Param::Text(s)) => s.clone(),
        _ => String::new(),
    };
    let global = Global {
        unit_flag: if unit_flag.is_finite() { unit_flag } else { 0.0 },
        unit_name,
        version: if version.is_finite() { version } else { 0.0 },
        fields,
    };

    // the parameter lines of each entity, keyed by the directory pointer in columns 65 to 72
    let mut data: HashMap<u64, Vec<u8>> = HashMap::new();
    for line in section_lines(text, b'P') {
        let pointer = number_of(trim_bytes(&line[64..72]));
        data.entry(js::map_key(pointer)).or_default().extend_from_slice(&line[..64]);
    }
    // the directory: two lines per entity, nine 8-character fields each; the pointer is the first line's number
    let dir = section_lines(text, b'D');
    let field = |line: &[u8], n: usize| -> f64 { number_of(trim_bytes(&line[n * 8..n * 8 + 8])) };
    let or0 = |x: f64| if x == 0.0 || x.is_nan() { 0.0 } else { x };
    let mut entities = Vec::new();
    let mut index = HashMap::new();
    let mut missing = Vec::new();
    let mut k = 0;
    while k + 1 < dir.len() {
        let a = dir[k];
        let b = dir[k + 1];
        let pointer = (k + 1) as f64;
        let Some(record) = data.get(&js::map_key(pointer)) else {
            missing.push(pointer);
            k += 2;
            continue;
        };
        let params: Vec<Param> = fields_of(record, pd, rd).into_iter().skip(1).collect();
        let mut status = [0u8; 8];
        status.copy_from_slice(&a[64..72]);
        index.insert(js::map_key(pointer), entities.len());
        entities.push(Entity {
            pointer,
            typ: field(a, 0),
            form: or0(field(b, 4)),
            level: or0(field(a, 4)),
            colour: or0(field(b, 2)),
            status,
            transform: or0(field(a, 6)),
            params,
        });
        k += 2;
    }
    if entities.is_empty() {
        return Err("not an IGES file: no entities".to_string());
    }
    Ok(IgesFile { global, entities, index, missing })
}

/// unitMillimetres: the millimetres in one unit, from the name Global parameter 15 gives (1 when not listed).
pub fn unit_millimetres(name: &str) -> f64 {
    match name.to_ascii_uppercase().as_str() {
        "IN" | "INCH" => 25.4,
        "MM" => 1.0,
        "CM" => 10.0,
        "M" => 1000.0,
        "FT" | "FEET" => 304.8,
        "MI" => 1609344.0,
        "KM" => 1000000.0,
        "MIL" => 0.0254,
        "UM" => 0.001,
        "UIN" => 0.0000254,
        _ => 1.0,
    }
}

/// unitFlagMillimetres: the millimetres for a unit flag the spec gives (None for any other).
pub fn unit_flag_millimetres(flag: f64) -> Option<f64> {
    match flag {
        1.0 => Some(25.4),
        2.0 => Some(1.0),
        4.0 => Some(304.8),
        5.0 => Some(1609344.0),
        6.0 => Some(1000.0),
        7.0 => Some(1000000.0),
        8.0 => Some(0.0254),
        9.0 => Some(0.001),
        10.0 => Some(10.0),
        11.0 => Some(0.0000254),
        _ => None,
    }
}

/// unitMillimetresOf: the flag's millimetres, else the name's.
pub fn unit_millimetres_of(global: &Global) -> f64 {
    unit_flag_millimetres(global.unit_flag).unwrap_or_else(|| unit_millimetres(&global.unit_name))
}

/// A box grown by points (the TypeScript's lo and hi arrays, with Math.min and Math.max).
struct Extent {
    lo: P3,
    hi: P3,
}

impl Extent {
    fn new() -> Extent {
        Extent { lo: [f64::INFINITY; 3], hi: [f64::NEG_INFINITY; 3] }
    }
    fn take(&mut self, p: P3) {
        for k in 0..3 {
            self.lo[k] = js::min(self.lo[k], p[k]);
            self.hi[k] = js::max(self.hi[k], p[k]);
        }
    }
}

/// rawDiagonal: the diagonal of the box round the file's own points (lines, points, vertices, curve control points,
/// patch corners where there are no curves), in its own units. None when there are no points.
pub fn raw_diagonal(f: &IgesFile) -> Option<f64> {
    let has_curves = f.entities.iter().any(|e| e.typ == 126.0);
    let mut x = Extent::new();
    for e in &f.entities {
        if e.typ == 110.0 {
            x.take(point_at(&e.params, 0.0));
            x.take(point_at(&e.params, 3.0));
        } else if e.typ == 116.0 {
            x.take(point_at(&e.params, 0.0));
        } else if e.typ == 502.0 {
            for p in vertex_list(e) {
                x.take(p);
            }
        } else if e.typ == 126.0 {
            if let Some(pts) = curve_samples(e, 64).or_else(|| curve_points(e)) {
                for p in pts {
                    x.take(p);
                }
            }
        } else if e.typ == 100.0 {
            for p in arc_samples(e, 64) {
                x.take(p);
            }
        } else if e.typ == 104.0 {
            for p in conic_samples(e, 64) {
                x.take(p);
            }
        } else if e.typ == 128.0 && !has_curves {
            if let Some(pts) = patch_corners(e) {
                for p in pts {
                    x.take(p);
                }
            }
        }
    }
    if !x.lo[0].is_finite() {
        return None;
    }
    Some(js::hypot3(x.hi[0] - x.lo[0], x.hi[1] - x.lo[1], x.hi[2] - x.lo[2]))
}

/// unitCorrection: the factor that brings occt's extent to the file's own units, and the unit occt applied (if any).
pub fn unit_correction(seen: f64, raw: f64, expected: f64) -> (f64, Option<f64>) {
    let ratio = seen / raw;
    let close = |a: f64, b: f64| (a / b - 1.0).abs() <= 0.03;
    if !ratio.is_finite() || ratio <= 0.0 {
        return (1.0, None);
    }
    if close(ratio, expected) {
        return (1.0, None);
    }
    const TABLE: [f64; 10] = [25.4, 1.0, 304.8, 1609344.0, 1000.0, 1000000.0, 0.0254, 0.001, 10.0, 0.0000254];
    match TABLE.iter().copied().find(|&u| close(ratio, u)) {
        None => (1.0, None),
        Some(u) => (expected / u, Some(u)),
    }
}

/// lineEnds: a 110 line's two ends.
pub fn line_ends(e: &Entity) -> Option<[P3; 2]> {
    if e.typ == 110.0 {
        Some([point_at(&e.params, 0.0), point_at(&e.params, 3.0)])
    } else {
        None
    }
}

/// curvePoints: a 126 curve's K + 1 control points. The TypeScript pushed zeros for points past the data; here the
/// list stops where the data runs out (a well-formed curve has all its points, so reads the same).
pub fn curve_points(e: &Entity) -> Option<Vec<P3>> {
    if e.typ != 126.0 {
        return None;
    }
    let k = num_at(&e.params, 0.0);
    let m = num_at(&e.params, 1.0);
    // K, M, PROP1 to PROP4, then the knots (K + M + 2), the weights (K + 1), then the points (K + 1 triples)
    let points_at = 6.0 + (k + m + 2.0) + (k + 1.0);
    let mut out = Vec::new();
    let mut i = 0.0;
    while i <= k {
        let at = points_at + 3.0 * i;
        if js::index_of(at, e.params.len()).is_none() {
            break;
        }
        out.push(point_at(&e.params, at));
        i += 1.0;
    }
    Some(out)
}

/// arcSamples: points along a circular arc (100), in its own plane, anticlockwise from its start.
pub fn arc_samples(e: &Entity, steps: usize) -> Vec<P3> {
    let p = |i: f64| num_at(&e.params, i);
    let (zt, cx, cy, sx, sy, ex, ey) = (p(0.0), p(1.0), p(2.0), p(3.0), p(4.0), p(5.0), p(6.0));
    let r = js::hypot2(sx - cx, sy - cy);
    if !(r > 0.0) {
        return vec![[cx, cy, zt]];
    }
    let a0 = js::atan2(sy - cy, sx - cx);
    let mut sweep = js::atan2(ey - cy, ex - cx) - a0;
    if sweep <= 1e-9 {
        sweep += 2.0 * std::f64::consts::PI;
    }
    (0..=steps)
        .map(|i| {
            let a = a0 + (sweep * i as f64) / steps as f64;
            [cx + r * js::cos(a), cy + r * js::sin(a), zt]
        })
        .collect()
}

/// conicSamples: points along a conic arc (104); an ellipse is followed round, a parabola or hyperbola gives its ends.
pub fn conic_samples(e: &Entity, steps: usize) -> Vec<P3> {
    let p = |i: f64| num_at(&e.params, i);
    let (a_, b_, c_, d_, e_, f_, zt) = (p(0.0), p(1.0), p(2.0), p(3.0), p(4.0), p(5.0), p(6.0));
    let (sx, sy, ex, ey) = (p(7.0), p(8.0), p(9.0), p(10.0));
    let ends = vec![[sx, sy, zt], [ex, ey, zt]];
    let det = 4.0 * a_ * c_ - b_ * b_;
    if !(det > 0.0) {
        return ends;
    }
    // the centre, where the gradient is zero, and the constant about it
    let x0 = (b_ * e_ - 2.0 * c_ * d_) / det;
    let y0 = (b_ * d_ - 2.0 * a_ * e_) / det;
    let f = f_ + (d_ * x0 + e_ * y0) / 2.0;
    let turn = 0.5 * js::atan2(b_, a_ - c_);
    let (c, s1) = (js::cos(turn), js::sin(turn));
    let l1 = a_ * c * c + b_ * s1 * c + c_ * s1 * s1;
    let l2 = a_ * s1 * s1 - b_ * s1 * c + c_ * c * c;
    if !(-f / l1 > 0.0 && -f / l2 > 0.0) {
        return ends;
    }
    let (a, b) = ((-f / l1).sqrt(), (-f / l2).sqrt());
    let angle_of = |x: f64, y: f64| {
        let dx = x - x0;
        let dy = y - y0;
        js::atan2((-dx * s1 + dy * c) / b, (dx * c + dy * s1) / a)
    };
    let t0 = angle_of(sx, sy);
    let mut sweep = angle_of(ex, ey) - t0;
    if sweep <= 1e-9 {
        sweep += 2.0 * std::f64::consts::PI;
    }
    (0..=steps)
        .map(|i| {
            let t = t0 + (sweep * i as f64) / steps as f64;
            let (u, v) = (a * js::cos(t), b * js::sin(t));
            [x0 + u * c - v * s1, y0 + u * s1 + v * c, zt]
        })
        .collect()
}

/// curveSamples: a rational B-spline (126) evaluated at steps + 1 values across its domain, by de Boor on homogeneous
/// coordinates. None where the TypeScript gives null, and where it would fail on the data: a degree that is not an
/// integer from 0 to K (the TypeScript read past its points there), or knots, weights or points the data does not have.
pub fn curve_samples(e: &Entity, steps: usize) -> Option<Vec<P3>> {
    let pts = curve_points(e)?;
    if e.typ != 126.0 {
        return None;
    }
    let k = num_at(&e.params, 0.0);
    let deg = num_at(&e.params, 1.0);
    if !(deg.trunc() == deg && deg >= 0.0 && deg <= k) {
        return None;
    }
    let expected = if k >= 0.0 { k.floor() + 1.0 } else { 0.0 };
    if pts.len() as f64 != expected {
        return None;
    }
    let kk = k as usize;
    let dd = deg as usize;
    let mut knots: Vec<f64> = Vec::new();
    let mut i = 0.0;
    while i < k + deg + 2.0 {
        param(&e.params, 6.0 + i)?;
        knots.push(num_at(&e.params, 6.0 + i));
        i += 1.0;
    }
    let weights_at = 6.0 + knots.len() as f64;
    let mut weights: Vec<f64> = Vec::new();
    for i in 0..pts.len() {
        param(&e.params, weights_at + i as f64)?;
        weights.push(num_at(&e.params, weights_at + i as f64));
    }
    let lo = knots[dd];
    let hi = knots[kk + 1];
    if !(hi > lo) {
        return None;
    }
    let mut out = Vec::new();
    for s in 0..=steps {
        let t = if s == steps { hi - 1e-12 } else { lo + ((hi - lo) * s as f64) / steps as f64 };
        // the span: the knot interval t falls in, from the degree's knot up to the last control point's
        let mut span = dd;
        while span < kk && knots[span + 1] <= t {
            span += 1;
        }
        // de Boor on homogeneous coordinates (weight times point, and the weight)
        let mut d: Vec<[f64; 4]> = Vec::with_capacity(dd + 1);
        for j in 0..=dd {
            let i = span - dd + j;
            let w = weights[i];
            let p = pts[i];
            d.push([p[0] * w, p[1] * w, p[2] * w, w]);
        }
        for r in 1..=dd {
            for j in (r..=dd).rev() {
                let i = span - dd + j;
                let den = knots[i + dd - r + 1] - knots[i];
                let a = if den == 0.0 { 0.0 } else { (t - knots[i]) / den };
                let dp = d[j - 1];
                for c in 0..4 {
                    d[j][c] = (1.0 - a) * dp[c] + a * d[j][c];
                }
            }
        }
        let h = d[dd];
        let wt = h[3];
        if wt == 0.0 {
            continue;
        }
        out.push([h[0] / wt, h[1] / wt, h[2] / wt]);
    }
    Some(out)
}

/// patchCorners: a 128 patch's four corners in model space (its control points at the corners).
pub fn patch_corners(e: &Entity) -> Option<Vec<P3>> {
    if e.typ != 128.0 {
        return None;
    }
    let k1 = num_at(&e.params, 0.0);
    let k2 = num_at(&e.params, 1.0);
    let m1 = num_at(&e.params, 2.0);
    let m2 = num_at(&e.params, 3.0);
    // K1, K2, M1, M2, PROP1 to PROP5, the knots in each direction, the weights, then the points row by row
    let knots1 = k1 + m1 + 2.0;
    let knots2 = k2 + m2 + 2.0;
    let weights_at = 4.0 + 5.0 + knots1 + knots2;
    let points_at = weights_at + (k1 + 1.0) * (k2 + 1.0);
    let cp = |i: f64, j: f64| point_at(&e.params, points_at + 3.0 * (i * (k2 + 1.0) + j));
    Some(vec![cp(0.0, 0.0), cp(k1, 0.0), cp(k1, k2), cp(0.0, k2)])
}

/// vertexList: a 502 entity's vertices (1-based by the 504 and 508 entries: entry i is vertices[i - 1]). Stops where
/// the data runs out.
pub fn vertex_list(e: &Entity) -> Vec<P3> {
    let n = num_at(&e.params, 0.0);
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < n {
        let at = 1.0 + 3.0 * i;
        if js::index_of(at, e.params.len()).is_none() {
            break;
        }
        out.push(point_at(&e.params, at));
        i += 1.0;
    }
    out
}

/// `vertexList(e)[j]`, for a number j, without building the list (the same vertex, the same undefined).
pub fn vertex_at(e: &Entity, j: f64) -> Option<P3> {
    let n = num_at(&e.params, 0.0);
    if !(j.trunc() == j && j >= 0.0 && j < n) {
        return None;
    }
    let at = 1.0 + 3.0 * j;
    js::index_of(at, e.params.len())?;
    Some(point_at(&e.params, at))
}

/// One edge of a 504 edge list: the curve's pointer, and each end as a vertex list pointer and a 1-based index.
#[derive(Clone, Copy, Debug)]
pub struct Edge {
    pub curve: f64,
    pub start: f64,
    pub start_index: f64,
    pub end: f64,
    pub end_index: f64,
}

/// edgeList: a 504 edge list's edges. Stops where the data runs out.
pub fn edge_list(e: &Entity) -> Vec<Edge> {
    let n = num_at(&e.params, 0.0);
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < n {
        let at = 1.0 + 5.0 * i;
        if js::index_of(at, e.params.len()).is_none() {
            break;
        }
        out.push(Edge {
            curve: num_at(&e.params, at),
            start: num_at(&e.params, at + 1.0),
            start_index: num_at(&e.params, at + 2.0),
            end: num_at(&e.params, at + 3.0),
            end_index: num_at(&e.params, at + 4.0),
        });
        i += 1.0;
    }
    out
}

/// `edgeList(e)[j]`, for a number j, without building the list.
pub fn edge_at(e: &Entity, j: f64) -> Option<Edge> {
    let n = num_at(&e.params, 0.0);
    if !(j.trunc() == j && j >= 0.0 && j < n) {
        return None;
    }
    let at = 1.0 + 5.0 * j;
    js::index_of(at, e.params.len())?;
    Some(Edge {
        curve: num_at(&e.params, at),
        start: num_at(&e.params, at + 1.0),
        start_index: num_at(&e.params, at + 2.0),
        end: num_at(&e.params, at + 3.0),
        end_index: num_at(&e.params, at + 4.0),
    })
}

/// One use of an edge in a 508 loop.
#[derive(Clone, Copy, Debug)]
pub struct LoopEdge {
    pub list: f64,
    pub index: f64,
    pub forward: bool,
}

/// loopEdges: a 508 loop's edges, in order (each entry is TYPE, the edge list's pointer, the edge's 1-based index,
/// its orientation, and a count of parameter-space curves, each two values, that the writer leaves at 0). Stops where
/// the data runs out, and where an entry does not move on (a count below -2 in a corrupt loop).
pub fn loop_edges(e: &Entity) -> Vec<LoopEdge> {
    let n = num_at(&e.params, 0.0);
    let mut out = Vec::new();
    let mut at = 1.0;
    let mut i = 0.0;
    while i < n {
        if js::index_of(at, e.params.len()).is_none() {
            break;
        }
        out.push(LoopEdge { list: num_at(&e.params, at + 1.0), index: num_at(&e.params, at + 2.0), forward: num_at(&e.params, at + 3.0) == 1.0 });
        let step = 5.0 + 2.0 * num_at(&e.params, at + 4.0);
        if !(step > 0.0) {
            break;
        }
        at += step;
        i += 1.0;
    }
    out
}

/// nameOf: a 406 property's name (form 15): a count of one, then the name.
pub fn name_of(f: &IgesFile, pointer: f64) -> String {
    match f.get(pointer) {
        Some(e) if e.typ == 406.0 && e.form == 15.0 => str_at(&e.params, 1.0).to_string(),
        _ => String::new(),
    }
}

/// colourOf: a 314 colour definition's colour, 0 to 1, from its percentages.
pub fn colour_of(f: &IgesFile, pointer: f64) -> Option<P3> {
    let e = f.get(pointer)?;
    if e.typ != 314.0 {
        return None;
    }
    Some([num_at(&e.params, 0.0) / 100.0, num_at(&e.params, 1.0) / 100.0, num_at(&e.params, 2.0) / 100.0])
}

/// propertiesAt: the property pointers in an entity's optional part, which follows its fixed parameters at `at`: an
/// associativity count, then the property count and the pointers. Stops where the data runs out.
pub fn properties_at(e: &Entity, at: f64) -> Vec<f64> {
    let assoc = num_at(&e.params, at);
    let count = num_at(&e.params, at + 1.0 + assoc);
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < count {
        let idx = at + 2.0 + assoc + i;
        if js::index_of(idx, e.params.len()).is_none() {
            break;
        }
        out.push(num_at(&e.params, idx));
        i += 1.0;
    }
    out
}

/// A body's colour from its directory colour pointer (negative in the writer's form), or None.
pub fn colour_from_directory(f: &IgesFile, colour: f64) -> Option<P3> {
    if colour < 0.0 {
        colour_of(f, -colour)
    } else {
        None
    }
}

/// The first non-empty name among an entity's properties ("" for none): `props.map(nameOf).find(s => s !== "") ?? ""`.
fn first_name(f: &IgesFile, props: &[f64]) -> String {
    props.iter().map(|&p| name_of(f, p)).find(|s| !s.is_empty()).unwrap_or_default()
}

/// A loop's points, in the order it runs: the start (or the end, when it runs the edge backwards) of each edge.
fn loop_points(f: &IgesFile, lp: &Entity) -> Vec<P3> {
    let mut out = Vec::new();
    for us in loop_edges(lp) {
        let Some(list) = f.get(us.list).filter(|l| l.typ == 504.0) else {
            return Vec::new();
        };
        let Some(edge) = edge_at(list, us.index - 1.0) else {
            return Vec::new();
        };
        let (Some(from), Some(to)) = (f.get(edge.start), f.get(edge.end)) else {
            return Vec::new();
        };
        if from.typ != 502.0 || to.typ != 502.0 {
            return Vec::new();
        }
        let at = if us.forward { vertex_at(from, edge.start_index - 1.0) } else { vertex_at(to, edge.end_index - 1.0) };
        if let Some(p) = at {
            out.push(p);
        }
    }
    out
}

/// A solid's face: its outer loop's points, its outward flag and its colour.
#[derive(Clone, Debug)]
pub struct IgesFace {
    pub loop_points: Vec<P3>,
    pub outward: bool,
    pub colour: Option<P3>,
}

/// A solid (186) of the file: its pointer, level, name, colour and faces.
#[derive(Clone, Debug)]
pub struct IgesSolid {
    pub pointer: f64,
    pub level: f64,
    pub name: String,
    pub colour: Option<P3>,
    pub faces: Vec<IgesFace>,
}

/// solidsOf: each 186 with its shell (514) and each face (510) with its outer loop (508). The face loop stops where
/// the shell's faces run out (the TypeScript went on over the missing ones, finding none).
pub fn solids_of(f: &IgesFile) -> Vec<IgesSolid> {
    let mut out = Vec::new();
    for e in &f.entities {
        if e.typ != 186.0 {
            continue;
        }
        let Some(shell) = f.get(num_at(&e.params, 0.0)).filter(|s| s.typ == 514.0) else {
            continue;
        };
        let mut faces = Vec::new();
        let n = num_at(&shell.params, 0.0);
        let mut i = 0.0;
        while i < n {
            let face_at = 1.0 + 2.0 * i;
            if js::index_of(face_at, shell.params.len()).is_none() {
                break;
            }
            let face_pointer = num_at(&shell.params, face_at);
            let outward = num_at(&shell.params, 2.0 + 2.0 * i) == 1.0;
            i += 1.0;
            let Some(face) = f.get(face_pointer).filter(|x| x.typ == 510.0) else {
                continue;
            };
            let Some(lp) = f.get(num_at(&face.params, 3.0)).filter(|x| x.typ == 508.0) else {
                continue;
            };
            faces.push(IgesFace { loop_points: loop_points(f, lp), outward, colour: colour_from_directory(f, face.colour) });
        }
        // the 186's fixed parameters are the shell, the shell flag and the void count; two more per void shell
        let voids = num_at(&e.params, 2.0);
        let props = properties_at(e, 3.0 + 2.0 * voids);
        out.push(IgesSolid { pointer: e.pointer, level: e.level, name: first_name(f, &props), colour: colour_from_directory(f, e.colour), faces });
    }
    out
}

/// A trimmed surface (144) of the file: its pointer, level, name, colour, the patch's corners and the outline.
#[derive(Clone, Debug)]
pub struct IgesTrimmed {
    pub pointer: f64,
    pub level: f64,
    pub name: String,
    pub colour: Option<P3>,
    pub corners: Vec<P3>,
    pub outline: Vec<P3>,
}

/// trimmedOf: each 144 with its patch (128), its outer boundary (142) and that curve in model space (126).
pub fn trimmed_of(f: &IgesFile) -> Vec<IgesTrimmed> {
    let mut out = Vec::new();
    for e in &f.entities {
        if e.typ != 144.0 {
            continue;
        }
        let patch = f.get(num_at(&e.params, 0.0));
        let n2 = num_at(&e.params, 2.0);
        let bound = f.get(num_at(&e.params, 3.0));
        let (Some(patch), Some(bound)) = (patch, bound) else {
            continue;
        };
        if patch.typ != 128.0 || bound.typ != 142.0 {
            continue;
        }
        let outline = f.get(num_at(&bound.params, 3.0)).and_then(curve_points);
        let Some(outline) = outline else {
            continue;
        };
        let props = properties_at(e, 4.0 + n2);
        out.push(IgesTrimmed {
            pointer: e.pointer,
            level: e.level,
            name: first_name(f, &props),
            colour: colour_from_directory(f, e.colour),
            corners: patch_corners(patch).unwrap_or_default(),
            outline,
        });
    }
    out
}

/// A general note (212) string: its entity's pointer and level, its origin, height, width, angle and rotation, and text.
#[derive(Clone, Debug)]
pub struct IgesNote {
    pub pointer: f64,
    pub level: f64,
    pub at: P3,
    pub height: f64,
    pub width: f64,
    pub angle: f64,
    pub rotation: f64,
    pub text: String,
}

/// notesOf: the general notes of every entity in the file, in order.
pub fn notes_of(f: &IgesFile) -> Vec<IgesNote> {
    let mut out = Vec::new();
    for e in &f.entities {
        out.extend(notes_of_entity(e));
    }
    out
}

/// notesOfEntity: one note entity's strings. A block past the data is empty (and left out), so the loop stops there.
pub fn notes_of_entity(e: &Entity) -> Vec<IgesNote> {
    let mut out = Vec::new();
    if e.typ != 212.0 {
        return out;
    }
    let strings = js::max(1.0, num_at(&e.params, 0.0));
    let mut i = 0.0;
    while i < strings {
        let s = 1.0 + 12.0 * i;
        if js::index_of(s, e.params.len()).is_none() {
            break;
        }
        let text = str_at(&e.params, s + 11.0);
        if !(text.is_empty() && num_at(&e.params, s) == 0.0) {
            out.push(IgesNote {
                pointer: e.pointer,
                level: e.level,
                at: [num_at(&e.params, s + 8.0), num_at(&e.params, s + 9.0), num_at(&e.params, s + 10.0)],
                height: num_at(&e.params, s + 2.0),
                width: num_at(&e.params, s + 1.0),
                angle: num_at(&e.params, s + 4.0),
                rotation: num_at(&e.params, s + 5.0),
                text: text.to_string(),
            });
        }
        i += 1.0;
    }
    out
}

/// A linear path (106 forms 11 and 12) of the file: its pointer, level and points.
#[derive(Clone, Debug)]
pub struct IgesPolyline {
    pub pointer: f64,
    pub level: f64,
    pub points: Vec<P3>,
}

/// polylinesOf: the linear paths (106 forms 11 and 12). Stops where the points run out.
pub fn polylines_of(f: &IgesFile) -> Vec<IgesPolyline> {
    let mut out = Vec::new();
    for e in &f.entities {
        if e.typ != 106.0 || (e.form != 11.0 && e.form != 12.0) {
            continue;
        }
        let n = num_at(&e.params, 1.0);
        let mut points = Vec::new();
        let mut i = 0.0;
        if e.form == 11.0 {
            let zt = num_at(&e.params, 2.0);
            while i < n {
                let at = 3.0 + 2.0 * i;
                if js::index_of(at, e.params.len()).is_none() {
                    break;
                }
                points.push([num_at(&e.params, at), num_at(&e.params, at + 1.0), zt]);
                i += 1.0;
            }
        } else {
            while i < n {
                let at = 2.0 + 3.0 * i;
                if js::index_of(at, e.params.len()).is_none() {
                    break;
                }
                points.push(point_at(&e.params, at));
                i += 1.0;
            }
        }
        out.push(IgesPolyline { pointer: e.pointer, level: e.level, points });
    }
    out
}

/// A solid or trimmed surface with its name, level and box (in the file's units).
#[derive(Clone, Debug)]
pub struct IgesLevelled {
    pub name: String,
    pub level: f64,
    pub lo: P3,
    pub hi: P3,
}

/// The box of some points (null for none), as Math.min and Math.max grow it.
fn boxed(pts: &[P3]) -> Option<(P3, P3)> {
    if pts.is_empty() {
        return None;
    }
    let mut x = Extent::new();
    for p in pts {
        x.take(*p);
    }
    Some((x.lo, x.hi))
}

/// levelledOf: the file's solids (by their faces' corners) and trimmed surfaces (by their outlines), with names and levels.
pub fn levelled_of(f: &IgesFile) -> Vec<IgesLevelled> {
    let mut out = Vec::new();
    for s in solids_of(f) {
        let pts: Vec<P3> = s.faces.iter().flat_map(|fc| fc.loop_points.iter().copied()).collect();
        if let Some((lo, hi)) = boxed(&pts) {
            out.push(IgesLevelled { name: s.name.clone(), level: s.level, lo, hi });
        }
    }
    for t in trimmed_of(f) {
        if let Some((lo, hi)) = boxed(&t.outline) {
            out.push(IgesLevelled { name: t.name.clone(), level: t.level, lo, hi });
        }
    }
    out
}

/// levelOfPart: the level of a part read from the file, by its name's entity when one has it, else by its box (in
/// millimetres). None when no entity settles it, or the entities it could be disagree.
pub fn level_of_part(levels: &[IgesLevelled], unit_mm: f64, name: &str, lo: P3, hi: P3) -> Option<f64> {
    let named: Vec<&IgesLevelled> = if name.is_empty() { Vec::new() } else { levels.iter().filter(|l| l.name == name).collect() };
    let pool: Vec<&IgesLevelled> = if !named.is_empty() { named.clone() } else { levels.iter().filter(|l| l.name.is_empty()).collect() };
    if pool.is_empty() {
        return None;
    }
    if !named.is_empty() && named.iter().all(|l| l.level == named[0].level) {
        return Some(named[0].level);
    }
    let diag = js::hypot3(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    let tol = 0.01 * diag + 0.1;
    let hits: Vec<&IgesLevelled> = pool
        .into_iter()
        .filter(|l| (0..3).all(|k| (l.lo[k] * unit_mm - lo[k]).abs() <= tol && (l.hi[k] * unit_mm - hi[k]).abs() <= tol))
        .collect();
    let distinct: HashSet<u64> = hits.iter().map(|h| js::map_key(h.level)).collect();
    if !hits.is_empty() && distinct.len() == 1 {
        Some(hits[0].level)
    } else {
        None
    }
}

/// levelNamesOf: the names of the file's levels, from its 406 form 3 entities: a count of two, then the level's
/// number and its name. A Map in the TypeScript (a repeated number keeps its first place and takes the later name),
/// given here as its entries in order.
pub fn level_names_of(f: &IgesFile) -> Vec<(f64, String)> {
    let mut out: Vec<(f64, String)> = Vec::new();
    let mut at: HashMap<u64, usize> = HashMap::new();
    for e in &f.entities {
        if e.typ != 406.0 || e.form != 3.0 {
            continue;
        }
        let n = num_at(&e.params, 1.0);
        let name = str_at(&e.params, 2.0);
        if !name.is_empty() && num_at(&e.params, 0.0) == 2.0 {
            match at.get(&js::map_key(n)) {
                Some(&i) => out[i].1 = name.to_string(),
                None => {
                    at.insert(js::map_key(n), out.len());
                    out.push((n, name.to_string()));
                }
            }
        }
    }
    out
}
