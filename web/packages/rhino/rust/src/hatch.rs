//! rhinoHatch.ts in Rust: a .3dm file's hatch records (readHatchRecords), its pattern table (readHatchPatterns) and a hatch's
//! pattern strokes (hatchStrokes), read from the file's own bytes step for step as the TypeScript. The chunk walk is
//! walk.rs's (unchecked, as the TypeScript's Walker), and a read past the data fails with the TypeScript's own check:
//! a hatch that doesn't read is left out, a file whose object table doesn't read gives no hatches at all.

use crate::walk::{self, f64_at, i32_at, u8_at, Chunk, Walk, R};
use rodeo_dxf::geom::Pt;
use rodeo_dxf::hatch::{pattern_strokes, PatternLine as DxfLine};
use rodeo_format::{js, Obj, Value};

const OBJECT_TABLE: u32 = 0x1000_0013;
/// the hatch pattern table, whose entries are the patterns (each a chunk holding its name)
const PATTERN_TABLE: u32 = 0x1000_0022;
/// a pattern name is at most this many characters
const MAX_NAME: i64 = 256;
const OBJECT_RECORD: u32 = 0x2000_0070;
const OPENNURBS_CLASS: u32 = 0x0002_7ffa;
const CLASS_UUID: u32 = 0x0002_7ffb;
const CLASS_DATA: u32 = 0x0002_fffc;
const CRC: u32 = 0x8000;
/// the anonymous chunk typecode (a 1.0 chunk with its CRC), which the archive-60 pattern records are written in
const ANONYMOUS_CHUNK: u32 = 0x4000_8000;
/// the model attributes chunk that a pattern or linetype record may hold
const MODEL_ATTRIBUTES: u32 = 0x4000_8002;
const HATCH_CLASS: &str = "0559733b-5332-49d1-a936-0532ac76ade5";
const POLYLINE_CLASS: &str = "4ed7d4e6-e947-11d3-bfe5-0010830122f0";
const LINE_CLASS: &str = "4ed7d4db-e947-11d3-bfe5-0010830122f0";
const ARC_CLASS: &str = "cf33be2a-09b4-11d4-bffb-0010830122f0";
/// the NURBS class ON_NurbsCurve has, and the id the samples' hatch loops are written with
const NURBS_CLASSES: [&str; 2] = ["4ed7d4dd-e947-11d3-bfe5-0010830122f0", "5eaf1119-0b51-11d4-bffe-0010830122f0"];
/// a loop count above this is a damaged record, not a hatch
const MAX_LOOPS: f64 = 100_000.0;
/// a pattern line's dash count above this is a damaged record
const MAX_DASHES: f64 = 1000.0;
/// an arc's samples are at most this far apart, in radians (5 degrees)
const ARC_STEP: f64 = std::f64::consts::PI / 36.0;
/// an arc sampled at more points than this is a damaged record (a sweep of about 5,000 radians): the TypeScript would
/// sample it for as long as the sweep is, so it is left out and counted, as an unreadable class is
const MAX_ARC_SAMPLES: f64 = 100_000.0;
/// a family whose lines would be closer than this many to a hatch's width is too fine to draw (left out and counted)
const MAX_FAMILY_LINES: f64 = 20_000.0;

/// whether a typecode is `want`, with or without the CRC bit
fn same(code: u32, want: u32) -> bool {
    (code | CRC) == (want | CRC)
}

/// A loop of a hatch: whether it is an outer boundary, and its points in plan.
#[derive(Clone)]
pub struct HLoop {
    pub outer: bool,
    pub points: Vec<[f64; 2]>,
}

/// A hatch record as the file keeps it.
pub struct HatchRec {
    pub origin: [f64; 3],
    pub pattern: f64,
    pub scale: f64,
    pub rotation: f64,
    pub base_point: [f64; 2],
    pub skipped: f64,
    pub loops: Vec<HLoop>,
}

/// One line family of a hatch pattern (ON_HatchLine).
#[derive(Clone)]
pub struct PLine {
    pub angle: f64,
    pub base: [f64; 2],
    pub offset: [f64; 2],
    pub dashes: Vec<f64>,
}

/// A hatch pattern table entry.
pub struct Pattern {
    pub index: f64,
    pub name: Value,
    pub fill_type: f64,
    pub lines: Option<Vec<PLine>>,
    pub always_model: Option<bool>,
}

/// A class record: its UUID text (or "" when none), its data chunk, and where it ends.
struct ClassRec {
    id: String,
    data: Option<Chunk>,
    end: f64,
}

/// A cursor over a chunk's bytes, little-endian (the TypeScript's Cursor).
struct Cur<'a> {
    b: &'a [u8],
    at: f64,
}

impl Cur<'_> {
    fn byte(&mut self) -> R<u32> {
        let v = u8_at(self.b, self.at)? as u32;
        self.at += 1.0;
        Ok(v)
    }
    fn i32(&mut self) -> R<f64> {
        let v = i32_at(self.b, self.at)? as f64;
        self.at += 4.0;
        Ok(v)
    }
    fn f64(&mut self) -> R<f64> {
        let v = f64_at(self.b, self.at)?;
        self.at += 8.0;
        Ok(v)
    }
    fn doubles(&mut self, n: usize) -> R<Vec<f64>> {
        let mut out = Vec::with_capacity(n.min(64));
        for _ in 0..n {
            out.push(self.f64()?);
        }
        Ok(out)
    }
}

/// The chunks of [start, end) (the TypeScript's Walker.kids): a chunk past the range, or one that does not move on,
/// ends the walk; the end-of-table chunk is the last.
fn kids(w: &Walk, start: f64, end: f64) -> R<Vec<Chunk>> {
    let len_size = if w.wide { 8.0 } else { 4.0 };
    let mut out = Vec::new();
    let mut at = start;
    while at + 4.0 + len_size <= end {
        let c = w.chunk(at, false)?;
        if c.end > end || c.end <= at {
            break;
        }
        let stop = c.code == walk::END_OF_TABLE;
        out.push(c);
        if stop {
            break;
        }
        at = c.end;
    }
    Ok(out)
}

fn class_at(w: &Walk, at: f64) -> R<ClassRec> {
    let c = w.chunk(at, false)?;
    if !same(c.code, OPENNURBS_CLASS) {
        return Err("not a class record".into());
    }
    let sub = kids(w, c.start, c.body)?;
    let id = sub.iter().find(|x| same(x.code, CLASS_UUID));
    let id_text = match id {
        Some(x) => walk::uuid_at(w.b, x.start)?,
        None => String::new(),
    };
    let data = sub.iter().find(|x| same(x.code, CLASS_DATA)).copied();
    Ok(ClassRec { id: id_text, data, end: c.end })
}

/// The hatches of a .3dm file in the order its object table has them, each with its loops in plan. Empty when the
/// file's chunks don't read as expected; one hatch that doesn't read is left out alone.
pub fn read_hatch_records(b: &[u8]) -> Vec<HatchRec> {
    read(b).unwrap_or_default()
}

fn header_version(b: &[u8]) -> Option<f64> {
    if b.len() < 40 || &b[..24] != b"3D Geometry File Format " {
        return None;
    }
    let text = js::latin1(&b[24..32]);
    let v = js::parse_int(js::trim(&text), 10);
    if v.is_finite() {
        Some(v)
    } else {
        None
    }
}

fn read(b: &[u8]) -> R<Vec<HatchRec>> {
    let version = match header_version(b) {
        Some(v) => v,
        None => return Ok(Vec::new()),
    };
    let w = Walk::new(b, version >= 50.0);
    let mut out: Vec<HatchRec> = Vec::new();
    for table in kids(&w, 32.0, b.len() as f64)? {
        if !same(table.code, OBJECT_TABLE) {
            continue;
        }
        for record in kids(&w, table.start, table.body)? {
            if !same(record.code, OBJECT_RECORD) {
                continue;
            }
            let parts = kids(&w, record.start, record.body)?;
            let cls = match parts.iter().find(|x| same(x.code, OPENNURBS_CLASS)) {
                Some(c) => *c,
                None => continue,
            };
            let sub = kids(&w, cls.start, cls.body)?;
            let id = sub.iter().find(|x| same(x.code, CLASS_UUID));
            let data = sub.iter().find(|x| same(x.code, CLASS_DATA));
            let (id, data) = match (id, data) {
                (Some(i), Some(d)) => (*i, *d),
                _ => continue,
            };
            if walk::uuid_at(b, id.start)? != HATCH_CLASS {
                continue;
            }
            // one hatch that doesn't read is left out; the rest still come in
            if let Ok(Some(h)) = hatch(&w, data) {
                out.push(h);
            }
        }
    }
    Ok(out)
}

/// The ON_Hatch record in a class's data: its plane, pattern scale and rotation, pattern index and loops.
fn hatch(w: &Walk, data: Chunk) -> R<Option<HatchRec>> {
    let mut c = Cur { b: w.b, at: data.start };
    let ver = c.byte()?;
    if ver >> 4 != 1 {
        return Ok(None);
    }
    // the minor version: 2 from archive 60 on, which adds the base point after the loops
    let minor = ver & 0x0f;
    // ON_Plane: origin, x, y, z axes (3 doubles each), then the plane equation (4 doubles)
    let plane = c.doubles(16)?;
    let scale = c.f64()?;
    let rotation = c.f64()?;
    let pattern = c.i32()?;
    let count = c.i32()?;
    if count < 0.0 || count > MAX_LOOPS {
        return Ok(None);
    }
    let mut loops: Vec<HLoop> = Vec::new();
    let mut skipped = 0.0;
    let origin = [plane[0], plane[1], plane[2]];
    let mut i = 0.0;
    while i < count {
        if c.byte()? >> 4 != 1 {
            return Ok(None);
        }
        let kind = c.i32()?;
        if kind != 0.0 && kind != 1.0 {
            return Ok(None);
        }
        let cls = class_at(w, c.at)?;
        c.at = cls.end;
        let local = match &cls.data {
            Some(d) => curve(w, &cls.id, *d)?,
            None => None,
        };
        match local {
            None => skipped += 1.0,
            // laid flat as the annotations are: the loop's own (u, v) from the plane origin, in plan
            Some(pts) => loops.push(HLoop { outer: kind == 0.0, points: pts.iter().map(|p| [origin[0] + p[0], origin[1] + p[1]]).collect() }),
        }
        i += 1.0;
    }
    // the base point (ON_Hatch::BasePoint2d) comes after the loops, from minor version 2
    let base_point = if minor >= 2 {
        let x = c.f64()?;
        [x, c.f64()?]
    } else {
        [0.0, 0.0]
    };
    Ok(Some(HatchRec { origin, pattern, scale, rotation, base_point, skipped, loops }))
}

/// A 2D curve's points in the hatch plane's own coordinates, sampled; None for a class this does not read.
fn curve(w: &Walk, id: &str, data: Chunk) -> R<Option<Vec<[f64; 2]>>> {
    let mut c = Cur { b: w.b, at: data.start };
    if id == POLYLINE_CLASS {
        // ON_PolylineCurve 1.0: points (3 doubles each), parameters (doubles), dimension (int)
        if c.byte()? >> 4 != 1 {
            return Ok(None);
        }
        let n = c.i32()?;
        let mut pts: Vec<[f64; 2]> = Vec::new();
        let mut i = 0.0;
        while i < n {
            let p = c.doubles(3)?;
            pts.push([p[0], p[1]]);
            i += 1.0;
        }
        return Ok(Some(pts));
    }
    if id == LINE_CLASS {
        // ON_LineCurve 1.0: from and to (3 doubles each), domain (2 doubles), dimension (int)
        if c.byte()? >> 4 != 1 {
            return Ok(None);
        }
        let from = c.doubles(3)?;
        let to = c.doubles(3)?;
        return Ok(Some(vec![[from[0], from[1]], [to[0], to[1]]]));
    }
    if id == ARC_CLASS {
        // ON_ArcCurve 1.0: the arc's plane (16 doubles), radius, angle interval (2), then domain and dimension
        if c.byte()? >> 4 != 1 {
            return Ok(None);
        }
        let plane = c.doubles(16)?;
        let radius = c.f64()?;
        let a0 = c.f64()?;
        let a1 = c.f64()?;
        let sweep = a1 - a0;
        let n = js::max(2.0, (sweep.abs() / ARC_STEP).ceil());
        if n > MAX_ARC_SAMPLES {
            return Ok(None);
        }
        let mut pts: Vec<[f64; 2]> = Vec::new();
        let mut i = 0.0;
        while i <= n {
            let a = a0 + (sweep * i) / n;
            let cs = js::cos(a) * radius;
            let sn = js::sin(a) * radius;
            // the arc's own x and y axes are at plane[3..5] and plane[6..8]
            pts.push([plane[0] + cs * plane[3] + sn * plane[6], plane[1] + cs * plane[4] + sn * plane[7]]);
            i += 1.0;
        }
        return Ok(Some(pts));
    }
    if NURBS_CLASSES.contains(&id) {
        return nurbs(&mut c);
    }
    Ok(None)
}

/// A NURBS curve in the plane: order, control points (homogeneous when rational), and the knots without the first and last.
/// Sampled by de Boor's algorithm at every knot and between knots.
fn nurbs(c: &mut Cur) -> R<Option<Vec<[f64; 2]>>> {
    if c.byte()? >> 4 != 1 {
        return Ok(None);
    }
    let dim = c.i32()?;
    let rat = c.i32()?;
    let order = c.i32()?;
    let cv_count = c.i32()?;
    c.i32()?; // reserved
    c.i32()?; // reserved
    c.doubles(6)?; // the bounding box
    if dim != 2.0 || (rat != 0.0 && rat != 1.0) || order < 2.0 || cv_count < order || cv_count > MAX_LOOPS {
        return Ok(None);
    }
    let knot_count = c.i32()?;
    if knot_count != order + cv_count - 2.0 {
        return Ok(None);
    }
    let inner = c.doubles(knot_count as usize)?;
    if c.i32()? != cv_count {
        return Ok(None);
    }
    let size = (dim + rat) as usize;
    let mut cvs: Vec<Vec<f64>> = Vec::with_capacity((cv_count as usize).min(4096));
    for _ in 0..cv_count as usize {
        cvs.push(c.doubles(size)?);
    }
    let mut t: Vec<f64> = Vec::with_capacity(inner.len() + 2);
    t.push(inner[0]);
    t.extend_from_slice(&inner);
    t.push(inner[inner.len() - 1]);
    let p = (order - 1.0) as usize;
    let n = (cv_count - 1.0) as usize;
    let steps = if p >= 2 { 4.0 } else { 1.0 };
    // the distinct knots of the curve's domain, in order and sorted (a Set, then numbers)
    let mut seen: std::collections::HashSet<u64> = std::collections::HashSet::new();
    let mut distinct: Vec<f64> = Vec::new();
    for &k in &t[p..n + 2] {
        if seen.insert(js::map_key(k)) {
            distinct.push(k);
        }
    }
    js::sort_by(&mut distinct, |a, b| a - b);
    let mut samples: Vec<f64> = Vec::new();
    for i in 0..distinct.len().saturating_sub(1) {
        let mut j = 0.0;
        while j < steps {
            samples.push(distinct[i] + ((distinct[i + 1] - distinct[i]) * j) / steps);
            j += 1.0;
        }
    }
    samples.push(distinct[distinct.len() - 1]);
    let mut out: Vec<[f64; 2]> = Vec::with_capacity(samples.len());
    for &u in &samples {
        let mut k = p;
        while k < n && t[k + 1] <= u {
            k += 1;
        }
        // de Boor on the homogeneous control points of the span
        let mut d: Vec<Vec<f64>> = (0..=p).map(|j| cvs[j + k - p].clone()).collect();
        for r in 1..=p {
            for j in (r..=p).rev() {
                let i = j + k - p;
                let den = t[i + p + 1 - r] - t[i];
                let a = if den == 0.0 { 0.0 } else { (u - t[i]) / den };
                let next: Vec<f64> = d[j].iter().enumerate().map(|(m, &v)| (1.0 - a) * d[j - 1][m] + a * v).collect();
                d[j] = next;
            }
        }
        let q = &d[p];
        let w = if rat != 0.0 { q[dim as usize] } else { 1.0 };
        out.push([q[0] / w, q[1] / w]);
    }
    Ok(Some(out))
}

/// The names of a .3dm file's hatch patterns in the table's order (readHatchPatternNames' input: the patterns).
pub fn read_hatch_patterns(b: &[u8]) -> Vec<Pattern> {
    read_patterns(b).unwrap_or_default()
}

fn read_patterns(b: &[u8]) -> R<Vec<Pattern>> {
    let version = match header_version(b) {
        Some(v) => v,
        None => return Ok(Vec::new()),
    };
    let w = Walk::new(b, version >= 50.0);
    for table in kids(&w, 32.0, b.len() as f64)? {
        if !same(table.code, PATTERN_TABLE) {
            continue;
        }
        let mut out: Vec<Pattern> = Vec::new();
        for entry in kids(&w, table.start, table.body)? {
            if entry.code == walk::END_OF_TABLE {
                break;
            }
            let position = out.len() as f64;
            out.push(pattern_entry(b, &w, entry, position)?);
        }
        return Ok(out);
    }
    Ok(Vec::new())
}

/// One pattern table entry: decoded in full, or, when its layout does not read, by its name alone.
fn pattern_entry(b: &[u8], w: &Walk, entry: Chunk, position: f64) -> R<Pattern> {
    if let Ok(Some(p)) = pattern_record(b, w, entry) {
        return Ok(p);
    }
    Ok(Pattern { index: position, name: first_name(b, entry.start, entry.body)?, fill_type: -1.0, lines: None, always_model: None })
}

/// A pattern record: a class wrapper whose data holds the pattern. From archive 60 the data is a 1.0 chunk with the
/// component's attributes, then the fill type, the description and a chunk of lines; before 60 a 1.2 record of the same
/// fields with each line written inline. None when the record has no class data.
fn pattern_record(b: &[u8], w: &Walk, entry: Chunk) -> R<Option<Pattern>> {
    let cls = match kids(w, entry.start, entry.body)?.into_iter().find(|x| same(x.code, OPENNURBS_CLASS)) {
        Some(c) => c,
        None => return Ok(None),
    };
    let data = match kids(w, cls.start, cls.body)?.into_iter().find(|x| same(x.code, CLASS_DATA)) {
        Some(d) => d,
        None => return Ok(None),
    };
    if js::dataview_u32(b, data.start)? == ANONYMOUS_CHUNK {
        // archive 60 on: a 1.0 chunk (its version is 8 bytes of two ints), holding the attributes chunk first
        let anon = w.chunk(data.start, false)?;
        let attr = w.chunk(anon.start + 8.0, false)?;
        // the attributes come in two layouts: the status bytes of a model attributes chunk (archive 90, and linetypes),
        // or the older chunk of a version, the attribute bits, the id, the index and the name
        let (index, name) = if same(attr.code, MODEL_ATTRIBUTES) {
            let (index, name, _) = crate::linetype::component_attributes(b, attr.start + 8.0)?;
            (index, name)
        } else {
            let index = i32_at(b, attr.start + 8.0 + 4.0 + 16.0)? as f64;
            let (name, _) = w_string(b, attr.start + 8.0 + 4.0 + 16.0 + 4.0)?;
            (index, name)
        };
        let mut at = attr.end;
        let fill_type = i32_at(b, at)? as f64;
        at += 4.0;
        at = w_string(b, at)?.1;
        let big = w.chunk(at, false)?;
        // the lines chunk: a count, then one 1.0 chunk per line
        let mut lines: Vec<PLine> = Vec::new();
        if fill_type == 1.0 {
            for l in kids(w, big.start + 4.0, big.body)? {
                lines.push(line_at(b, l.start + 8.0)?.0);
            }
        }
        // archive 90 adds the pattern's unit system and the flag after the lines chunk; two bytes between them are those fields
        let flag = if anon.body - big.end == 2.0 { Some(u8_at(b, big.end + 1.0)? == 1) } else { None };
        return Ok(Some(Pattern { index, name, fill_type, lines: if fill_type == 1.0 { Some(lines) } else { None }, always_model: flag }));
    }
    // before archive 60: a 1.2 record, with the lines inline, each a version byte then its fields
    let mut at = data.start + 1.0;
    let index = i32_at(b, at)? as f64;
    at += 4.0;
    let fill_type = i32_at(b, at)? as f64;
    at += 4.0;
    let (name, name_end) = w_string(b, at)?;
    at = w_string(b, name_end)?.1;
    if fill_type != 1.0 {
        return Ok(Some(Pattern { index, name, fill_type, lines: None, always_model: None }));
    }
    let count = i32_at(b, at)? as f64;
    at += 4.0;
    let mut lines: Vec<PLine> = Vec::new();
    let mut i = 0.0;
    while i < count {
        // the line's own version byte, then the same fields as the 1.0 chunk
        let (line, end) = line_at(b, at + 1.0)?;
        at = end;
        lines.push(line);
        i += 1.0;
    }
    Ok(Some(Pattern { index, name, fill_type, lines: Some(lines), always_model: None }))
}

/// The ON_HatchLine fields from `at` (its angle): angle, base point, offset, then the dash count and the dashes; the end after them.
fn line_at(b: &[u8], at: f64) -> R<(PLine, f64)> {
    let angle = f64_at(b, at)?;
    let base = [f64_at(b, at + 8.0)?, f64_at(b, at + 16.0)?];
    let offset = [f64_at(b, at + 24.0)?, f64_at(b, at + 32.0)?];
    let n = i32_at(b, at + 40.0)? as f64;
    if n < 0.0 || n > MAX_DASHES {
        return Err("a hatch line with too many dashes".into());
    }
    let mut dashes = Vec::new();
    let mut i = 0.0;
    while i < n {
        dashes.push(f64_at(b, at + 44.0 + 8.0 * i)?);
        i += 1.0;
    }
    Ok((PLine { angle, base, offset, dashes }, at + 44.0 + 8.0 * n))
}

/// An ON_wString at `at`: its length in UTF-16 units (the zero included), then the units; the text and the end.
fn w_string(b: &[u8], at: f64) -> R<(Value, f64)> {
    let n = i32_at(b, at)? as i64;
    if !(0..=MAX_NAME).contains(&n) {
        return Err("a string of the wrong length".into());
    }
    let mut units: Vec<u16> = Vec::new();
    for i in 0..(n - 1).max(0) {
        units.push(js::dataview_u16(b, at + 4.0 + 2.0 * i as f64)?);
    }
    Ok((js::string_from_utf16(&units), at + 4.0 + 2.0 * n as f64))
}

/// The first string in a pattern entry that is a length (two to 256) followed by that many UTF-16 units of printable
/// text ending in a zero: a pattern's name. "" when none.
fn first_name(b: &[u8], start: f64, end: f64) -> R<Value> {
    let mut at = start;
    while at + 4.0 <= end {
        let n = js::dataview_u32(b, at)? as f64;
        if n < 2.0 || n > MAX_NAME as f64 || at + 4.0 + 2.0 * n > end {
            at += 1.0;
            continue;
        }
        let mut units: Vec<u16> = Vec::new();
        for i in 0..n as usize {
            units.push(js::dataview_u16(b, at + 4.0 + 2.0 * i as f64)?);
        }
        let last = units[units.len() - 1];
        if last != 0 || !units[..units.len() - 1].iter().all(|&u| (0x20..0x7f).contains(&u)) {
            at += 1.0;
            continue;
        }
        return Ok(Value::Str(units[..units.len() - 1].iter().map(|&u| u as u8 as char).collect()));
    }
    Ok(Value::Str(String::new()))
}

/// A hatch's pattern lines cut to its loops (even-odd), as strokes in plan in the file's units; the cutting is dxf's
/// pattern_strokes. Each family is placed the way Rhino draws it; a family whose lines would be too fine is left out.
pub fn hatch_strokes(rec: &HatchRec, lines: &[PLine]) -> (Vec<[Pt; 2]>, f64) {
    let rings: Vec<Vec<Pt>> = rec.loops.iter().map(|l| l.points.iter().map(|p| Pt { x: p[0], y: p[1] }).collect()).collect();
    let mut lo = Pt { x: f64::INFINITY, y: f64::INFINITY };
    let mut hi = Pt { x: f64::NEG_INFINITY, y: f64::NEG_INFINITY };
    for r in &rings {
        for p in r {
            lo = Pt { x: js::min(lo.x, p.x), y: js::min(lo.y, p.y) };
            hi = Pt { x: js::max(hi.x, p.x), y: js::max(hi.y, p.y) };
        }
    }
    let across = js::hypot2(hi.x - lo.x, hi.y - lo.y);
    let s = rec.scale;
    let r = rec.rotation;
    let turn = |x: f64, y: f64, by: f64| -> Pt { Pt { x: s * (js::cos(by) * x - js::sin(by) * y), y: s * (js::sin(by) * x + js::cos(by) * y) } };
    let anchor = Pt { x: rec.origin[0] + rec.base_point[0], y: rec.origin[1] + rec.base_point[1] };
    let mut families: Vec<DxfLine> = Vec::new();
    let mut too_fine = 0.0;
    for line in lines {
        let angle = line.angle + r;
        let step = (s * line.offset[1]).abs();
        if step > 0.0 && across / step > MAX_FAMILY_LINES {
            too_fine += 1.0;
            continue;
        }
        let base = turn(line.base[0], line.base[1], r);
        let offset = turn(line.offset[0], line.offset[1], angle);
        families.push(DxfLine {
            angle: (angle * 180.0) / std::f64::consts::PI,
            base: Pt { x: anchor.x + base.x, y: anchor.y + base.y },
            offset,
            dashes: line.dashes.iter().map(|d| d * s).collect(),
        });
    }
    let segments = pattern_strokes(&rings, &families).unwrap_or_default();
    (segments, too_fine)
}

/// A hatch record as the TypeScript's HatchRecord.
pub fn record_value(h: &HatchRec) -> Value {
    Obj::new()
        .set("origin", Value::Nums(h.origin.to_vec()))
        .set("pattern", h.pattern)
        .set("scale", h.scale)
        .set("rotation", h.rotation)
        .set("basePoint", Value::Nums(h.base_point.to_vec()))
        .set("skippedLoops", h.skipped)
        .set("loops", Value::Arr(h.loops.iter().map(loop_value).collect()))
        .into()
}

fn loop_value(l: &HLoop) -> Value {
    Obj::new()
        .set("outer", l.outer)
        .set("points", Value::Arr(l.points.iter().map(|p| Value::Nums(p.to_vec())).collect()))
        .into()
}

/// A pattern table entry as the TypeScript's HatchPattern.
pub fn pattern_value(p: &Pattern) -> Value {
    let lines = match &p.lines {
        None => Value::Null,
        Some(ls) => Value::Arr(
            ls.iter()
                .map(|l| {
                    Obj::new()
                        .set("angle", l.angle)
                        .set("base", Value::Nums(l.base.to_vec()))
                        .set("offset", Value::Nums(l.offset.to_vec()))
                        .set("dashes", Value::Nums(l.dashes.clone()))
                        .into()
                })
                .collect(),
        ),
    };
    Obj::new()
        .set("index", p.index)
        .set("name", p.name.clone())
        .set("fillType", p.fill_type)
        .set("lines", lines)
        .set("alwaysModelDistances", match p.always_model {
            Some(b) => Value::Bool(b),
            None => Value::Null,
        })
        .into()
}

/// hatchStrokes' result as the TypeScript's { segments, tooFine }.
pub fn strokes_value(segments: &[[Pt; 2]], too_fine: f64) -> Value {
    Obj::new()
        .set("segments", Value::Arr(segments.iter().map(|s| Value::Arr(s.iter().map(|p| Obj::new().set("x", p.x).set("y", p.y).into()).collect())).collect()))
        .set("tooFine", too_fine)
        .into()
}

/// A hatch record from the TypeScript's HatchRecord (the input of hatchStrokes).
pub fn record_of(v: &Value) -> HatchRec {
    let nums = |x: &Value| walk::nums(x);
    let o = nums(v.get("origin"));
    let bp = nums(v.get("basePoint"));
    HatchRec {
        origin: [o.first().copied().unwrap_or(f64::NAN), o.get(1).copied().unwrap_or(f64::NAN), o.get(2).copied().unwrap_or(f64::NAN)],
        pattern: v.get("pattern").as_f64().unwrap_or(f64::NAN),
        scale: v.get("scale").as_f64().unwrap_or(f64::NAN),
        rotation: v.get("rotation").as_f64().unwrap_or(f64::NAN),
        base_point: [bp.first().copied().unwrap_or(f64::NAN), bp.get(1).copied().unwrap_or(f64::NAN)],
        skipped: v.get("skippedLoops").as_f64().unwrap_or(f64::NAN),
        loops: v
            .get("loops")
            .as_arr()
            .unwrap_or(&[])
            .iter()
            .map(|l| HLoop { outer: matches!(l.get("outer"), Value::Bool(true)), points: walk::nums_pairs(l.get("points")) })
            .collect(),
    }
}

/// The pattern lines from the TypeScript's PatternLine[] (the input of hatchStrokes).
pub fn lines_of(v: &Value) -> Vec<PLine> {
    v.as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|l| {
            let base = walk::nums(l.get("base"));
            let offset = walk::nums(l.get("offset"));
            PLine {
                angle: l.get("angle").as_f64().unwrap_or(f64::NAN),
                base: [base.first().copied().unwrap_or(f64::NAN), base.get(1).copied().unwrap_or(f64::NAN)],
                offset: [offset.first().copied().unwrap_or(f64::NAN), offset.get(1).copied().unwrap_or(f64::NAN)],
                dashes: walk::nums(l.get("dashes")),
            }
        })
        .collect()
}
