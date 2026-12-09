//! ../src/tekla-profile.ts in Rust: a profile string's section (teklaSection), the plate thickness, the ear clipping,
//! the convex hull and a contour plate's outline. The names are matched by hand where the TypeScript matches them with
//! regular expressions; each pattern is one written out below, and a number in a name is read as JavaScript's Number.

use crate::sections::{AMERICAN_ANGLE, AMERICAN_CHANNEL, AMERICAN_I, EURO_I};
use rodeo_format::js::{self, num_to_string, to_number};
use rodeo_format::{Obj, Value};

/// Depth tolerance (mm) when an American metric name is matched to a table shape by depth and mass.
const DEPTH_TOLERANCE: f64 = 12.0;

pub type Pt = (f64, f64);

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Source {
    Table,
    Name,
    Rule,
}

impl Source {
    fn as_str(self) -> &'static str {
        match self {
            Source::Table => "table",
            Source::Name => "name",
            Source::Rule => "rule",
        }
    }
}

pub struct Section {
    pub outer: Vec<Pt>,
    pub inner: Option<Vec<Pt>>,
    pub family: &'static str,
    pub source: Source,
    pub width: f64,
    pub depth: f64,
}

fn rect(width: f64, depth: f64) -> Vec<Pt> {
    let hw = width / 2.0;
    let hd = depth / 2.0;
    vec![(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
}

fn i_shape(h: f64, b: f64, tw: f64, tf: f64) -> Vec<Pt> {
    let hb = b / 2.0;
    let ht = h / 2.0;
    let hw = tw / 2.0;
    vec![
        (-hb, -ht), (hb, -ht), (hb, -ht + tf), (hw, -ht + tf), (hw, ht - tf), (hb, ht - tf),
        (hb, ht), (-hb, ht), (-hb, ht - tf), (-hw, ht - tf), (-hw, -ht + tf), (-hb, -ht + tf),
    ]
}

fn channel(h: f64, b: f64, tw: f64, tf: f64) -> Vec<Pt> {
    let hb = b / 2.0;
    let ht = h / 2.0;
    vec![
        (-hb, -ht), (hb, -ht), (hb, -ht + tf), (-hb + tw, -ht + tf),
        (-hb + tw, ht - tf), (hb, ht - tf), (hb, ht), (-hb, ht),
    ]
}

fn angle(a: f64, b: f64, t: f64) -> Vec<Pt> {
    let cy = a / 2.0;
    let cz = b / 2.0;
    [(0.0, 0.0), (a, 0.0), (a, t), (t, t), (t, b), (0.0, b)]
        .iter()
        .map(|&(y, z)| (y - cy, z - cz))
        .collect()
}

fn circle(radius: f64) -> Vec<Pt> {
    let n = 24;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let a = (i as f64 / n as f64) * std::f64::consts::PI * 2.0;
        out.push((js::cos(a) * radius, js::sin(a) * radius));
    }
    out
}

/// { width, depth } of the points: y across, z along.
fn bounds(pts: &[Pt]) -> (f64, f64) {
    let (mut y0, mut y1, mut z0, mut z1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for &(y, z) in pts {
        y0 = js::min(y0, y);
        y1 = js::max(y1, y);
        z0 = js::min(z0, z);
        z1 = js::max(z1, z);
    }
    (y1 - y0, z1 - z0)
}

fn solid(family: &'static str, outer: Vec<Pt>, source: Source) -> Section {
    let (width, depth) = bounds(&outer);
    Section { outer, inner: None, family, source, width, depth }
}

fn hollow(family: &'static str, outer: Vec<Pt>, inner: Vec<Pt>, source: Source) -> Section {
    let (width, depth) = bounds(&outer);
    Section { outer, inner: Some(inner), family, source, width, depth }
}

/// A run of ASCII digits, then optionally a point and digits (`\d+(?:\.\d+)?`) at `i`: the number and where it ends.
fn number_at(s: &[u8], i: usize) -> Option<(f64, usize)> {
    let mut j = i;
    while j < s.len() && s[j].is_ascii_digit() {
        j += 1;
    }
    if j == i {
        return None;
    }
    if j + 1 < s.len() && s[j] == b'.' && s[j + 1].is_ascii_digit() {
        j += 1;
        while j < s.len() && s[j].is_ascii_digit() {
            j += 1;
        }
    }
    Some((to_number(std::str::from_utf8(&s[i..j]).unwrap_or("")), j))
}

/// `(\d+(?:\.\d+)?)` taking the whole of `s[i..end]` (then `end` must be where the number stops): Some(value) when it does.
fn number_to(s: &[u8], i: usize, end: usize) -> Option<f64> {
    match number_at(s, i) {
        Some((v, e)) if e == end => Some(v),
        _ => None,
    }
}

/// The name's numbers after a fixed prefix, separated by the given separator bytes, each a whole number, to the end
/// of the name: e.g. `L(num)[X*](num)(?:[X*](num))?$`, with the separator set `[X*]`. Returns the numbers in order.
fn numbers_to_end(s: &[u8], mut i: usize, seps: &[u8], min: usize, max: usize) -> Option<Vec<f64>> {
    let mut out = Vec::new();
    loop {
        let (v, e) = number_at(s, i)?;
        out.push(v);
        i = e;
        if i == s.len() {
            break;
        }
        if out.len() >= max || !seps.contains(&s[i]) {
            return None;
        }
        i += 1;
    }
    if out.len() < min {
        return None;
    }
    Some(out)
}

/// Whether the name starts with one of the prefixes, then how long it is: the first prefix that matches (in order).
fn prefix_of<'a>(s: &[u8], prefixes: &[&'a str]) -> Option<&'a str> {
    prefixes.iter().copied().find(|p| s.starts_with(p.as_bytes()))
}

/// `replace(/X/g, "*")`
fn key_of(name: &str) -> String {
    name.replace('X', "*")
}

/// The European I rows: the name with its X's as stars, as the table keys them.
fn euro_i(name: &str) -> Option<[f64; 4]> {
    let key = key_of(name);
    EURO_I.iter().find(|r| r.0 == key).map(|r| [r.1, r.2, r.3, r.4])
}

/// American W or HP name (W250X73): the table shape with that depth (to 12 mm) and that mass (to the kg/m).
fn american_i(name: &str) -> Option<[f64; 4]> {
    let b = name.as_bytes();
    let fam = prefix_of(b, &["W", "HP"])?;
    let rest = &b[fam.len()..];
    let (depth, e) = number_at(rest, 0)?;
    if e >= rest.len() || !(rest[e] == b'X' || rest[e] == b'*') {
        return None;
    }
    let mass = number_to(rest, e + 1, rest.len())?;
    let mut best: Option<(f64, [f64; 4])> = None;
    for row in AMERICAN_I {
        if !row.0.starts_with(fam) {
            continue;
        }
        if !row.0.as_bytes().get(fam.len()).is_some_and(|c| c.is_ascii_digit()) {
            continue;
        }
        if js::round(row.5 * 1.48816) != js::round(mass) {
            continue;
        }
        let err = (row.1 - depth).abs();
        if err > DEPTH_TOLERANCE {
            continue;
        }
        if best.map_or(true, |(e0, _)| err < e0) {
            best = Some((err, [row.1, row.2, row.3, row.4]));
        }
    }
    best.map(|(_, r)| r)
}

/// American channel name (C10X15.3): not used for Tekla's cold-formed names (C100X40X17X2 has four numbers).
fn american_channel(name: &str) -> Option<[f64; 4]> {
    let b = name.as_bytes();
    if b.first() != Some(&b'C') {
        return None;
    }
    let (_, e) = number_at(b, 1)?;
    if e >= b.len() || !(b[e] == b'X' || b[e] == b'*') {
        return None;
    }
    let m1 = &name[1..e];
    number_to(b, e + 1, b.len())?;
    let m2s = &name[e + 1..];
    let depth = to_number(m1);
    let k1 = format!("C{m1}X{m2s}");
    let k2 = format!("C{}X{m2s}", num_to_string(depth));
    AMERICAN_CHANNEL.iter().find(|r| r.0 == k1 || r.0 == k2).map(|r| [r.1, r.2, r.3, r.4])
}

/// Equal or unequal angle by its legs and thickness (Tekla L102X102X9.5), within 2.5 mm a leg and 0.6 mm thick.
fn american_angle(a: f64, b: f64, t: f64) -> Option<[f64; 3]> {
    let mut best: Option<(f64, [f64; 3])> = None;
    for row in AMERICAN_ANGLE {
        let (ra, rb, rt) = (row.1, row.2, row.3);
        let straight = (ra - a).abs() <= 2.5 && (rb - b).abs() <= 2.5;
        let swapped = (ra - b).abs() <= 2.5 && (rb - a).abs() <= 2.5;
        if !(straight || swapped) || (rt - t).abs() > 0.6 {
            continue;
        }
        let err = (ra - a).abs() + (rb - b).abs() + (rt - t).abs();
        if best.map_or(true, |(e0, _)| err < e0) {
            best = Some((err, [ra, rb, rt]));
        }
    }
    best.map(|(_, r)| r)
}

/// A profile string's section, or None when this reader has no rule or table for it (the caller counts it).
pub fn section(profile: &str) -> Option<Section> {
    let norm: String = js::trim(profile).to_uppercase().chars().filter(|&c| !js::is_space(c)).collect();
    if norm.is_empty() {
        return None;
    }
    let name = norm.as_str();
    let b = name.as_bytes();

    // I sections from the tables
    if let Some(eu) = euro_i(name) {
        return Some(solid("I", i_shape(eu[0], eu[1], eu[2], eu[3]), Source::Table));
    }
    if let Some(am) = american_i(name) {
        return Some(solid("I", i_shape(am[0], am[1], am[2], am[3]), Source::Table));
    }
    if let Some(ch) = american_channel(name) {
        return Some(solid("C", channel(ch[0], ch[1], ch[2], ch[3]), Source::Table));
    }

    // I sections with no table shape: the depth is the name's first number
    // /^(W|HP)(\d+(?:\.\d+)?)[X*]/
    if let Some(fam) = prefix_of(b, &["W", "HP"]) {
        if let Some((h, e)) = number_at(b, fam.len()) {
            if e < b.len() && (b[e] == b'X' || b[e] == b'*') {
                return Some(solid("I", i_shape(h, h, h * 0.035, h * 0.055), Source::Rule));
            }
        }
    }
    // /^(HEA|HEB|HEM|UC)(\d+(?:\.\d+)?)$/
    if let Some(p) = prefix_of(b, &["HEA", "HEB", "HEM", "UC"]) {
        if let Some(h) = number_to(b, p.len(), b.len()) {
            return Some(solid("I", i_shape(h, h, h * 0.04, h * 0.07), Source::Rule));
        }
    }
    // /^(IPE|IPN|UB)(\d+(?:\.\d+)?)$/
    if let Some(p) = prefix_of(b, &["IPE", "IPN", "UB"]) {
        if let Some(h) = number_to(b, p.len(), b.len()) {
            return Some(solid("I", i_shape(h, h * 0.5, h * 0.04, h * 0.07), Source::Rule));
        }
    }
    // channels: /^(UPN|PFC|C)(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?))?$/
    if let Some(p) = prefix_of(b, &["UPN", "PFC", "C"]) {
        if let Some(nums) = numbers_to_end(b, p.len(), b"X", 1, 4) {
            if nums.len() == 4 {
                let (h, bw, t) = (nums[0], nums[1], nums[3]);
                return Some(solid("C", channel(h, bw, t, t), Source::Rule));
            }
            if nums.len() == 1 {
                let h = nums[0];
                return Some(solid("C", channel(h, h * 0.4, h * 0.06, h * 0.1), Source::Rule));
            }
        }
    }
    // angles: /^L(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)(?:[X*](\d+(?:\.\d+)?))?$/
    if b.first() == Some(&b'L') {
        if let Some(nums) = numbers_to_end(b, 1, b"X*", 2, 3) {
            let a = nums[0];
            let bb = nums[1];
            let has_t = nums.len() == 3;
            let t = if has_t { nums[2] } else { bb * 0.1 };
            if let Some(tab) = american_angle(a, bb, t) {
                return Some(solid("L", angle(tab[0], tab[1], tab[2]), Source::Table));
            }
            return Some(solid("L", angle(a, bb, t), if has_t { Source::Name } else { Source::Rule }));
        }
    }
    // flat plates: /^(?:PLT|PL|FL|BL)(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)$/
    if let Some(p) = prefix_of(b, &["PLT", "PL", "FL", "BL"]) {
        if let Some(nums) = numbers_to_end(b, p.len(), b"X*", 2, 2) {
            let (t, w) = (nums[0], nums[1]);
            return Some(solid("PL", rect(w, t), Source::Name));
        }
    }
    // hollow rectangular: /^(RHS|SHS|HSS|BOX)(\d+(?:\.\d+)?)\*(\d+(?:\.\d+)?)(?:\*(\d+(?:\.\d+)?))?$/
    if let Some(p) = prefix_of(b, &["RHS", "SHS", "HSS", "BOX"]) {
        if let Some(nums) = numbers_to_end(b, p.len(), b"*", 2, 3) {
            let first = nums[0];
            let second = nums[1];
            let (bb, h, t) = if nums.len() == 3 { (first, second, nums[2]) } else { (first, first, second) };
            if bb <= 2.0 * t || h <= 2.0 * t {
                return None;
            }
            return Some(hollow("BOX", rect(bb, h), rect(bb - 2.0 * t, h - 2.0 * t), Source::Name));
        }
    }
    // round hollow: /^(CHS|PD|TUBE|RO)(\d+(?:\.\d+)?)\*(\d+(?:\.\d+)?)$/
    if let Some(p) = prefix_of(b, &["CHS", "PD", "TUBE", "RO"]) {
        if let Some(nums) = numbers_to_end(b, p.len(), b"*", 2, 2) {
            let (d, t) = (nums[0], nums[1]);
            if d <= 2.0 * t {
                return None;
            }
            return Some(hollow("TUBE", circle(d / 2.0), circle(d / 2.0 - t), Source::Name));
        }
    }
    // round bars: /^(?:ROD|RD|D)(\d+(?:\.\d+)?)$/
    if let Some(p) = prefix_of(b, &["ROD", "RD", "D"]) {
        if let Some(d) = number_to(b, p.len(), b.len()) {
            return Some(solid("ROUND", circle(d / 2.0), Source::Name));
        }
    }
    None
}

/// The section as the TypeScript object: { outer, inner?, family, source, width, depth }.
pub fn section_value(s: &Section) -> Value {
    let pts = |v: &[Pt]| Value::Arr(v.iter().map(|&(y, z)| Value::Nums(vec![y, z])).collect());
    Obj::new()
        .set("outer", pts(&s.outer))
        .set_opt("inner", s.inner.as_deref().map(pts))
        .set("family", s.family)
        .set("source", s.source.as_str())
        .set("width", s.width)
        .set("depth", s.depth)
        .into()
}

/// plateThickness: the first number after a PLT, PL, FL, BL or CH prefix (PL10 and CH10X170 are 10).
pub fn plate_thickness(profile: &str) -> Option<f64> {
    let norm: String = js::trim(profile).to_uppercase().chars().filter(|&c| !js::is_space(c)).collect();
    let b = norm.as_bytes();
    let p = prefix_of(b, &["PLT", "PL", "FL", "BL", "CH"])?;
    number_at(b, p.len()).map(|(v, _)| v)
}

/// A simple polygon's triangles as index triples, by ear clipping (counter-clockwise input).
pub fn ear_clip(pts: &[Pt]) -> Vec<[usize; 3]> {
    let mut idx: Vec<usize> = (0..pts.len()).collect();
    let mut tris: Vec<[usize; 3]> = Vec::new();
    let cross = |o: usize, a: usize, b: usize| (pts[a].0 - pts[o].0) * (pts[b].1 - pts[o].1) - (pts[a].1 - pts[o].1) * (pts[b].0 - pts[o].0);
    let mut guard = 0usize;
    while idx.len() > 3 {
        if guard >= 10000 {
            break;
        }
        guard += 1;
        let mut clipped = false;
        let len = idx.len();
        for k in 0..len {
            let a = idx[(k + len - 1) % len];
            let b = idx[k];
            let c = idx[(k + 1) % len];
            if cross(a, b, c) <= 0.0 {
                continue;
            }
            let mut inside = false;
            for &p in &idx {
                if p == a || p == b || p == c {
                    continue;
                }
                let d1 = cross(a, b, p);
                let d2 = cross(b, c, p);
                let d3 = cross(c, a, p);
                if d1 >= 0.0 && d2 >= 0.0 && d3 >= 0.0 {
                    inside = true;
                    break;
                }
            }
            if inside {
                continue;
            }
            tris.push([a, b, c]);
            idx.remove(k);
            clipped = true;
            break;
        }
        if !clipped {
            break;
        }
    }
    if idx.len() == 3 {
        tris.push([idx[0], idx[1], idx[2]]);
    }
    tris
}

fn signed_area(pts: &[Pt]) -> f64 {
    let mut s = 0.0;
    for i in 0..pts.len() {
        let (x0, y0) = pts[i];
        let (x1, y1) = pts[(i + 1) % pts.len()];
        s += x0 * y1 - x1 * y0;
    }
    s / 2.0
}

/// The convex hull, counter-clockwise (Andrew's monotone chain).
pub fn convex_hull(points: &[Pt]) -> Vec<Pt> {
    let mut p: Vec<Pt> = points.to_vec();
    // a[0]-b[0] || a[1]-b[1], JavaScript's `||`: a zero (or NaN) first difference falls to the second
    p.sort_by(|a, b| {
        let d = a.0 - b.0;
        let d = if d == 0.0 || d.is_nan() { a.1 - b.1 } else { d };
        if d < 0.0 {
            std::cmp::Ordering::Less
        } else if d > 0.0 {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    });
    let cross = |o: Pt, a: Pt, b: Pt| (a.0 - o.0) * (b.1 - o.1) - (a.1 - o.1) * (b.0 - o.0);
    let mut lower: Vec<Pt> = Vec::new();
    for &q in &p {
        while lower.len() >= 2 && cross(lower[lower.len() - 2], lower[lower.len() - 1], q) <= 0.0 {
            lower.pop();
        }
        lower.push(q);
    }
    let mut upper: Vec<Pt> = Vec::new();
    for &q in p.iter().rev() {
        while upper.len() >= 2 && cross(upper[upper.len() - 2], upper[upper.len() - 1], q) <= 0.0 {
            upper.pop();
        }
        upper.push(q);
    }
    lower.pop();
    upper.pop();
    lower.extend(upper);
    lower
}

/// A contour plate's outline from its persisted corner points, counter-clockwise (see the TypeScript's notes).
pub fn contour_outline(points: &[Pt]) -> Option<Vec<Pt>> {
    let mut uniq: Vec<Pt> = Vec::new();
    for &q in points {
        let keep = match uniq.last() {
            None => true,
            Some(last) => (last.0 - q.0).abs() > 1e-6 || (last.1 - q.1).abs() > 1e-6,
        };
        if keep {
            uniq.push(q);
        }
    }
    if uniq.len() > 1 {
        let (f, l) = (uniq[0], uniq[uniq.len() - 1]);
        if (f.0 - l.0).abs() < 1e-6 && (f.1 - l.1).abs() < 1e-6 {
            uniq.pop();
        }
    }
    if uniq.len() < 3 {
        return None;
    }
    let hull = convex_hull(&uniq);
    let hull_area = signed_area(&hull).abs();
    if hull_area < 1e-6 {
        return None;
    }
    let given = signed_area(&uniq).abs();
    let outline = if given > 0.99 * hull_area { uniq } else { hull };
    if signed_area(&outline) < 0.0 {
        Some(outline.into_iter().rev().collect())
    } else {
        Some(outline)
    }
}
