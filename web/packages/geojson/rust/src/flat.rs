//! Operation 2: readGeoJson (../src/read.ts) with a flat answer, which ../src/geojsonFlat.ts makes into read.ts's
//! GeoJsonRead to the bit. The text is read as its UTF-8 bytes (jb.rs), each feature's geometry goes straight into its
//! kind's lists of numbers, and each kind's attribute table into columns, so the answer is two typed arrays and one
//! string rather than an object for every vertex and value (and few values: on a small file the decoding of each one
//! was most of the call). Operations 0 and 1 (lib.rs) give the sets as objects; they read the same files to the same
//! sets, and stay as probes.
//!
//! The answer: `{fail}` for a file read.ts refuses (its message), else `{features, noGeometry, notes, crs, text, f, u}`.
//! `crs` is 0 for none (a system not known), 1 for WGS 84 (geo.ts's WGS84), else the system. `text` holds every field name and text value, each one a range of its UTF-16 units; `f` (Float64Array) and `u`
//! (Uint32Array) hold the sets, read in step. `u` starts with the number of sets (the kinds present: points, lines,
//! polygons, in that order); then for each set:
//! - u: its kind (0 points, 1 lines, 2 polygons), rows (its records: features with a part of this kind), vertices,
//!   counts, fields, and 1 when it has bounds; then its counts: for a point record its number of points; for a line
//!   record its number of parts, then each part's number of points; for a polygon record its number of polygons, then
//!   for each its outer ring's number of points, its number of holes and each hole's number of points;
//! - f: each vertex's x and y in order, then its bounds [x0, y0, x1, y1] if it has them;
//! - then for each field, f: its name's start and end in `text`, its type (0 "N", 1 "L", 2 "C"), its length and its
//!   decimals; and its column: for "N", in f, each row's number (NaN for null); for "L", in u, each row's 0 (false), 1
//!   (true) or 2 (null); for "C", in u, the number of entries in its table, each row's entry (0xffffffff for null),
//!   and each entry's start and end in `text`.

use crate::jb::{self, Doc, Ents, Fail, Items, J, V};
use crate::{around, crs_named, fail_value, to_str, u, Units, COORDINATES, GEOMETRY_TYPES, NOT_JSON, POSITION};
use rodeo_format::json;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};
use rodeo_shapefile::geo::{self, wgs84, Crs, Tally};
use std::collections::HashMap;
use std::hash::BuildHasherDefault;

/// Why a read stopped: a refusal (the message read.ts throws), or the input handed to the TypeScript.
enum Stop {
    Refuse(Units),
    Hand(&'static str),
}

type R<T> = Result<T, Stop>;

fn refuse<T>(s: &str) -> R<T> {
    Err(Stop::Refuse(u(s)))
}

/// One kind's records: their vertices and counts as the answer gives them, and each one's feature.
#[derive(Default)]
struct Kind {
    xy: Vec<f64>,
    n: Vec<u32>,
    /// the feature (an index into Reader::props) of each record
    recs: Vec<u32>,
    /// where the head of the feature being read sits in n, once the feature has a part of this kind
    open: Option<usize>,
}

impl Kind {
    /// The head of this feature's record of the kind, made with its first part.
    fn head(&mut self) -> usize {
        match self.open {
            Some(h) => h,
            None => {
                let h = self.n.len();
                self.n.push(0);
                self.open = Some(h);
                h
            }
        }
    }
}

/// A feature's attributes: its properties object (if any) and the id kept as a field (if any).
type Props<'a> = (Option<Ents<'a>>, Option<J<'a>>);

struct Reader<'a> {
    tally: Tally,
    kinds: [Kind; 3],
    props: Vec<Props<'a>>,
    /// the positions being read, before they are written to their kind (a line's, a polygon's rings)
    sxy: Vec<f64>,
    /// where each ring read into sxy ends (its index in sxy)
    ends: Vec<usize>,
    /// a ring's start and number of points, whether it is turned, and whether it is usable
    rings: Vec<(usize, usize, bool, bool)>,
}

fn to_str_of(j: Option<J>) -> Units {
    to_str(j.map(|j| j.to_json()).as_ref())
}

impl<'a> Reader<'a> {
    /// One position: its first two numbers, longitude and latitude; a third is counted and not used.
    fn position(&mut self, v: Option<J<'a>>) -> R<(f64, f64)> {
        let Some(items) = v.and_then(J::items) else { return refuse(POSITION) };
        if items.len() < 2 {
            return refuse(POSITION);
        }
        let (Some(x), Some(y)) = (items.get(0).and_then(J::num), items.get(1).and_then(J::num)) else { return refuse(POSITION) };
        if !x.is_finite() || !y.is_finite() {
            return refuse(POSITION);
        }
        if items.len() > 2 {
            self.tally.add("positions with an altitude or a third value (not used in plan)", 1);
        }
        Ok((x, y))
    }

    /// A list of positions, read into sxy; a null member is left out and counted. The number read.
    fn positions(&mut self, v: Option<J<'a>>) -> R<usize> {
        let Some(items) = v.and_then(J::items) else { return refuse(COORDINATES) };
        let mut count = 0;
        for p in items.iter() {
            if p.is_null() {
                self.tally.add("null positions, left out", 1);
            } else {
                let (x, y) = self.position(Some(p))?;
                self.sxy.push(x);
                self.sxy.push(y);
                count += 1;
            }
        }
        Ok(count)
    }

    /// A line's positions read into sxy, or None (and nothing left in sxy) when it has fewer than two.
    fn line(&mut self, v: Option<J<'a>>) -> R<Option<usize>> {
        let from = self.sxy.len();
        let count = self.positions(v)?;
        if count < 2 {
            self.sxy.truncate(from);
            self.tally.add("lines with fewer than two positions, dropped", 1);
            return Ok(None);
        }
        Ok(Some(count))
    }

    /// Writes the points in sxy as part of this feature's point record.
    fn put_points(&mut self, count: usize) {
        let k = &mut self.kinds[0];
        let h = k.head();
        k.n[h] += count as u32;
        k.xy.extend_from_slice(&self.sxy);
        self.sxy.clear();
    }

    /// Writes the line in sxy as a part of this feature's line record.
    fn put_line(&mut self, count: usize) {
        let k = &mut self.kinds[1];
        let h = k.head();
        k.n[h] += 1;
        k.n.push(count as u32);
        k.xy.extend_from_slice(&self.sxy);
        self.sxy.clear();
    }

    /// Reads a polygon's rings (the null ones left out) into sxy.
    fn read_rings(&mut self, rings: Items<'a>) -> R<()> {
        self.ends.clear();
        for r in rings.iter() {
            if !r.is_null() {
                self.positions(Some(r))?;
                self.ends.push(self.sxy.len());
            }
        }
        Ok(())
    }

    /// geo.ts's polygonOf on the rings in sxy: the closing point left off, short rings dropped, the outer ring clockwise
    /// and the holes anticlockwise. Writes the polygon to this feature's polygon record, or nothing when its outer ring
    /// is unusable.
    fn polygon(&mut self) {
        self.rings.clear();
        let mut start = 0;
        for i in 0..self.ends.len() {
            let end = self.ends[i];
            let len = (end - start) / 2;
            let s = &self.sxy[start..end];
            let closed = len > 1 && s[0] == s[2 * len - 2] && s[1] == s[2 * len - 1];
            let pts = if closed {
                len - 1
            } else {
                if len > 0 {
                    self.tally.add("rings not closed in the file (closed by the reader)", 1);
                }
                len
            };
            if pts < 3 {
                self.tally.add("rings with fewer than four positions, dropped", 1);
                self.rings.push((start, 0, false, false));
            } else {
                // area2: twice the signed area, negative when the ring runs clockwise
                let mut a = 0.0;
                let mut j = pts - 1;
                for k in 0..pts {
                    a += (s[2 * j] - s[2 * k]) * (s[2 * j + 1] + s[2 * k + 1]);
                    j = k;
                }
                let want_negative = i == 0;
                let turned = (a < 0.0) != want_negative && a != 0.0;
                self.rings.push((start, pts, turned, true));
            }
            start = end;
        }
        if !self.rings.first().is_some_and(|r| r.3) {
            self.tally.add("polygons without a usable outer ring, dropped", 1);
            self.sxy.clear();
            return;
        }
        let k = &mut self.kinds[2];
        let h = k.head();
        k.n[h] += 1;
        let holes = self.rings[1..].iter().filter(|r| r.3).count();
        for (i, &(start, pts, turned, usable)) in self.rings.iter().enumerate() {
            if !usable {
                continue;
            }
            k.n.push(pts as u32);
            if i == 0 {
                k.n.push(holes as u32);
            }
            let s = &self.sxy[start..start + 2 * pts];
            if turned {
                for p in (0..pts).rev() {
                    k.xy.push(s[2 * p]);
                    k.xy.push(s[2 * p + 1]);
                }
            } else {
                k.xy.extend_from_slice(s);
            }
        }
        self.sxy.clear();
    }

    /// read.ts's partsOf: the geometry's parts written to their kinds' records, a GeometryCollection's members in turn.
    fn parts(&mut self, g: J<'a>) -> R<()> {
        let Some(o) = g.ents() else { return refuse("a GeoJSON geometry isn't an object") };
        let c = o.member("coordinates");
        let ty = o.member("type");
        match ty.and_then(J::str) {
            Some(b"Point") => {
                let (x, y) = self.position(c)?;
                self.sxy.push(x);
                self.sxy.push(y);
                self.put_points(1);
            }
            Some(b"MultiPoint") => {
                let count = self.positions(c)?;
                if count > 0 {
                    self.put_points(count);
                }
            }
            Some(b"LineString") => {
                if let Some(count) = self.line(c)? {
                    self.put_line(count);
                }
            }
            Some(b"MultiLineString") => {
                let Some(lines) = c.and_then(J::items) else { return refuse("a MultiLineString's coordinates aren't an array") };
                for l in lines.iter() {
                    if l.is_null() {
                        continue;
                    }
                    if let Some(count) = self.line(Some(l))? {
                        self.put_line(count);
                    }
                }
            }
            Some(b"Polygon") => {
                let Some(rings) = c.and_then(J::items) else { return refuse("a Polygon's coordinates aren't an array") };
                self.read_rings(rings)?;
                self.polygon();
            }
            Some(b"MultiPolygon") => {
                let Some(polys) = c.and_then(J::items) else { return refuse("a MultiPolygon's coordinates aren't an array") };
                for poly in polys.iter() {
                    if poly.is_null() {
                        continue;
                    }
                    let Some(rings) = poly.items() else { return refuse("a MultiPolygon's polygon isn't an array of rings") };
                    self.read_rings(rings)?;
                    self.polygon();
                }
            }
            Some(b"GeometryCollection") => {
                let Some(members) = o.member("geometries").and_then(J::items) else { return refuse("a GeometryCollection has no geometries array") };
                for m in members.iter() {
                    if m.is_null() {
                        self.tally.add("null members of a GeometryCollection, left out", 1);
                    } else {
                        self.parts(m)?;
                    }
                }
            }
            _ => return Err(Stop::Refuse(around("a GeoJSON geometry has the unknown type \"", &to_str_of(ty), "\""))),
        }
        Ok(())
    }

    /// read.ts's geometryParts: the geometry's parts, or none when it is null or broken (a broken one counted, and
    /// whatever of it was written taken back).
    fn geometry(&mut self, g: Option<J<'a>>) -> R<()> {
        let Some(g) = g.filter(|g| !g.is_null()) else { return Ok(()) };
        let marks: [(usize, usize); 3] = std::array::from_fn(|k| (self.kinds[k].xy.len(), self.kinds[k].n.len()));
        match self.parts(g) {
            Ok(()) => Ok(()),
            Err(Stop::Refuse(m)) => {
                for (k, &(xy, n)) in self.kinds.iter_mut().zip(marks.iter()) {
                    k.xy.truncate(xy);
                    k.n.truncate(n);
                    k.open = None;
                }
                self.sxy.clear();
                self.tally.add(js::string_from_utf16(&around("features with an invalid geometry, left out (", &m, ")")), 1);
                Ok(())
            }
            Err(hand) => Err(hand),
        }
    }

    /// Ends a feature: a record of each kind it has a part of. Whether it had any.
    fn close(&mut self, props: Props<'a>) -> bool {
        let at = self.props.len() as u32;
        let mut any = false;
        for k in self.kinds.iter_mut() {
            if k.open.take().is_some() {
                k.recs.push(at);
                any = true;
            }
        }
        if any {
            self.props.push(props);
        }
        any
    }

    /// read.ts's featureRecords: whether the Feature gave any record.
    fn feature(&mut self, f: J<'a>) -> R<bool> {
        let Some(o) = f.ents() else { return refuse("a feature in a GeoJSON file isn't an object") };
        let ty = o.member("type");
        if !ty.is_some_and(|t| t.is_str("Feature")) {
            return Err(Stop::Refuse(around("a GeoJSON feature has the type \"", &to_str_of(ty), "\" instead of \"Feature\"")));
        }
        let props = match o.member("properties") {
            Some(p) if !p.is_null() => match p.ents() {
                Some(e) => Some(e),
                None => return refuse("a feature's properties aren't an object"),
            },
            _ => None,
        };
        let id = o.member("id").filter(|id| !id.is_null() && !props.is_some_and(|p| p.has(b"id")));
        self.geometry(o.member("geometry"))?;
        Ok(self.close((props, id)))
    }

    /// read.ts's crsOf.
    fn crs_of(&mut self, c: J<'a>) -> R<Option<Crs>> {
        if c.is_null() {
            return Ok(Some(wgs84()));
        }
        let Some(o) = c.ents() else { return refuse("a GeoJSON crs member isn't an object") };
        if o.member("type").is_some_and(|t| t.is_str("link")) {
            self.tally.add("linked coordinate systems (the link is not followed; units asked on import)", 1);
            return Ok(None);
        }
        let name: Units = match o.member("properties").and_then(J::ents).and_then(|p| p.member("name")).and_then(J::str) {
            Some(s) => jb::units(s),
            None => Vec::new(),
        };
        Ok(crs_named(name, &mut self.tally))
    }
}

/// JavaScript's whitespace (String.prototype.trim's) as UTF-8: the character at the start of `b`, and its length.
fn space_at(b: &[u8]) -> Option<usize> {
    let s = match std::str::from_utf8(&b[..b.len().min(4)]) {
        Ok(s) => s,
        Err(e) => std::str::from_utf8(&b[..e.valid_up_to()]).unwrap_or(""),
    };
    let c = s.chars().next()?;
    js::is_space(c).then(|| c.len_utf8())
}

/// The same at the end of `b`.
fn space_before(b: &[u8]) -> Option<usize> {
    let mut start = b.len().checked_sub(1)?;
    while start > 0 && b.len() - start < 4 && (b[start] & 0xc0) == 0x80 {
        start -= 1;
    }
    let s = std::str::from_utf8(&b[start..]).ok()?;
    let c = s.chars().next_back()?;
    js::is_space(c).then(|| c.len_utf8())
}

/// String.prototype.trim on a piece of the text: its range.
fn trimmed(b: &[u8], mut from: usize, mut to: usize) -> (usize, usize) {
    while from < to {
        match space_at(&b[from..to]) {
            Some(n) => from += n,
            None => break,
        }
    }
    while to > from {
        match space_before(&b[from..to]) {
            Some(n) => to -= n,
            None => break,
        }
    }
    (from, to)
}

/// read.ts's documents: the text as one JSON value, or one per record of a text sequence.
fn documents(doc: &mut Doc) -> R<Vec<jb::Root>> {
    let text = doc_text(doc);
    match doc.parse(0, text.len()) {
        Ok(r) => return Ok(vec![r]),
        Err(Fail::TooDeep) => return Err(Stop::Hand("nested too deep")),
        Err(Fail::NotJson) => doc.clear(),
    }
    let mut out = Vec::new();
    let mut from = 0;
    for i in 0..=text.len() {
        if i < text.len() && text[i] != 0x1e && text[i] != b'\n' {
            continue;
        }
        let (a, b) = trimmed(text, from, i);
        from = i + 1;
        if a == b {
            continue;
        }
        match doc.parse(a, b) {
            Ok(r) => out.push(r),
            Err(Fail::TooDeep) => return Err(Stop::Hand("nested too deep")),
            Err(Fail::NotJson) => return refuse(NOT_JSON),
        }
    }
    if out.is_empty() {
        return refuse(NOT_JSON);
    }
    Ok(out)
}

fn doc_text<'t>(doc: &Doc<'t>) -> &'t [u8] {
    doc.text()
}

/// The text of the answer: names and values, each a range of UTF-16 units.
#[derive(Default)]
struct Text {
    bytes: Vec<u8>,
    units: u32,
}

impl Text {
    /// Adds a string (WTF-8): its start and end in units.
    fn push(&mut self, b: &[u8]) -> (u32, u32) {
        let start = self.units;
        self.bytes.extend_from_slice(b);
        self.units += jb::utf16_len(b) as u32;
        (start, self.units)
    }

    fn value(self) -> Value {
        match String::from_utf8(self.bytes) {
            Ok(s) => Value::Str(s),
            Err(e) => Value::Str16(jb::units(e.as_bytes())),
        }
    }
}

/// A column's table of distinct texts, each once in the answer's text.
#[derive(Default)]
struct Table {
    at: HashMap<u64, u32, BuildHasherDefault<jb::Fx>>,
    /// the next entry with the same hash (u32::MAX for none)
    next: Vec<u32>,
    /// each entry's bytes in Text::bytes, and its units' start and end
    spans: Vec<(usize, usize)>,
    units: Vec<u32>,
}

impl Table {
    fn clear(&mut self) {
        self.at.clear();
        self.next.clear();
        self.spans.clear();
        self.units.clear();
    }

    /// The entry of the text `b`, added if it is new. A small table is searched entry by entry, a big one by hash.
    fn entry(&mut self, text: &mut Text, b: &[u8]) -> u32 {
        let n = self.spans.len() as u32;
        if self.spans.len() < SMALL {
            if let Some(i) = self.spans.iter().position(|&(s, e)| &text.bytes[s..e] == b) {
                return i as u32;
            }
        } else {
            if self.at.is_empty() {
                for i in 0..self.spans.len() {
                    let (s, e) = self.spans[i];
                    let h = jb::hash_bytes(&text.bytes[s..e]);
                    self.next[i] = self.at.insert(h, i as u32).unwrap_or(u32::MAX);
                }
            }
            let h = jb::hash_bytes(b);
            let first = self.at.get(&h).copied();
            let mut i = first.unwrap_or(u32::MAX);
            while i != u32::MAX {
                let (s, e) = self.spans[i as usize];
                if &text.bytes[s..e] == b {
                    return i;
                }
                i = self.next[i as usize];
            }
            self.next.push(first.unwrap_or(u32::MAX));
            self.at.insert(h, n);
        }
        let s = text.bytes.len();
        let (us, ue) = text.push(b);
        self.spans.push((s, text.bytes.len()));
        self.units.push(us);
        self.units.push(ue);
        if self.next.len() < self.spans.len() {
            self.next.push(u32::MAX);
        }
        n
    }
}

/// Below this many entries (or keys) a table is searched one by one, with no hashing.
const SMALL: usize = 16;

/// The field of key `k` among `keys`, searched one by one while there are few and by hash (`at`, made when first
/// needed) after.
fn field_of(keys: &[&[u8]], at: &mut HashMap<u64, u32, BuildHasherDefault<jb::Fx>>, k: &[u8]) -> Option<u32> {
    if keys.len() < SMALL {
        return keys.iter().position(|&x| x == k).map(|f| f as u32);
    }
    if at.is_empty() {
        for (i, &x) in keys.iter().enumerate() {
            at.entry(jb::hash_bytes(x)).or_insert(i as u32);
        }
    }
    match at.get(&jb::hash_bytes(k)) {
        None => None,
        Some(&f) if keys[f as usize] == k => Some(f),
        Some(_) => keys.iter().position(|&x| x == k).map(|f| f as u32),
    }
}

/// `Math.max` over numbers read in a loop, as geo.ts's maxOf.
fn max_of(m: f64, v: f64) -> f64 {
    if v > m {
        v
    } else {
        m
    }
}

/// The decimal places a number shows, as far as its text does (geo.ts's decimalsOf).
fn decimals_of(n: f64) -> f64 {
    let s = js::num_to_string(n);
    if s.contains('e') {
        return 15.0;
    }
    match s.find('.') {
        Some(i) => (s.len() - i - 1) as f64,
        None => 0.0,
    }
}

/// The text a value takes in a text field (geo.ts's asText): nested values as their JSON.
fn text_of(v: J, scratch: &mut Vec<u8>) {
    scratch.clear();
    match v.v() {
        V::Str(s) => scratch.extend_from_slice(s),
        V::Num(n) => scratch.extend_from_slice(js::num_to_string(n).as_bytes()),
        V::Bool(b) => scratch.extend_from_slice(if b { b"true" } else { b"false" }),
        V::Null => scratch.extend_from_slice(b"null"),
        V::Arr(_) | V::Obj(_) => {
            let mut out = Vec::new();
            json::stringify(&v.to_json(), &mut out);
            jb::wtf8(&out, scratch);
        }
    }
}

/// geo.ts's fieldsOf on a kind's records, written to the answer's numbers (f) and whole numbers (u) as the head of this
/// file says: the number of fields.
fn table<'a>(recs: &[u32], props: &[Props<'a>], text: &mut Text, f: &mut Vec<f64>, u: &mut Vec<u32>) -> usize {
    // the keys in first-seen order, and each one's present values (row, value)
    let mut keys: Vec<&'a [u8]> = Vec::new();
    let mut at: HashMap<u64, u32, BuildHasherDefault<jb::Fx>> = HashMap::default();
    let mut cols: Vec<Vec<(u32, J<'a>)>> = Vec::new();
    // the field the key at each place of the last record was: most records have the same keys in the same order
    let mut last: Vec<u32> = Vec::new();
    let mut field = |k: &'a [u8], place: usize, keys: &mut Vec<&'a [u8]>, cols: &mut Vec<Vec<(u32, J<'a>)>>| -> usize {
        if let Some(&f) = last.get(place) {
            if keys[f as usize] == k {
                return f as usize;
            }
        }
        let f = match field_of(keys, &mut at, k) {
            Some(f) => f,
            None => {
                let f = keys.len() as u32;
                keys.push(k);
                cols.push(Vec::new());
                if !at.is_empty() {
                    at.entry(jb::hash_bytes(k)).or_insert(f);
                }
                f
            }
        };
        if place < last.len() {
            last[place] = f;
        } else {
            last.push(f);
        }
        f as usize
    };
    for (row, &fi) in recs.iter().enumerate() {
        let (p, id) = props[fi as usize];
        let mut place = 0;
        if let Some(p) = p {
            for (k, v) in p.iter() {
                let f = field(k, place, &mut keys, &mut cols);
                place += 1;
                if !v.is_null() {
                    cols[f].push((row as u32, v));
                }
            }
        }
        if let Some(id) = id {
            let f = field(b"id", place, &mut keys, &mut cols);
            cols[f].push((row as u32, id));
        }
    }
    let rows = recs.len();
    let mut scratch: Vec<u8> = Vec::new();
    let mut t = Table::default();
    for (j, k) in keys.iter().enumerate() {
        let (ns, ne) = text.push(k);
        let values = &cols[j];
        if !values.is_empty() && values.iter().all(|(_, v)| v.num().is_some_and(f64::is_finite)) {
            let integers = values.iter().all(|(_, v)| v.num().is_some_and(|n| n.trunc() == n));
            let decimals = if integers { 0.0 } else { js::min(15.0, values.iter().fold(f64::NEG_INFINITY, |m, (_, v)| max_of(m, decimals_of(v.num().unwrap_or(0.0))))) };
            let at = f.len();
            f.extend_from_slice(&[ns as f64, ne as f64, 0.0, 0.0, decimals]);
            let col = f.len();
            f.resize(col + rows, f64::NAN);
            let mut length = f64::NEG_INFINITY;
            for &(row, v) in values {
                let n = v.num().unwrap_or(f64::NAN);
                f[col + row as usize] = n;
                let len = if integers { js::num_to_string(n).len() } else { js::to_fixed(n, decimals as u32).len() };
                length = max_of(length, len as f64);
            }
            f[at + 3] = js::max(1.0, length);
        } else if !values.is_empty() && values.iter().all(|(_, v)| matches!(v.v(), V::Bool(_))) {
            f.extend_from_slice(&[ns as f64, ne as f64, 1.0, 1.0, 0.0]);
            let col = u.len();
            u.resize(col + rows, 2);
            for &(row, v) in values {
                u[col + row as usize] = matches!(v.v(), V::Bool(true)) as u32;
            }
        } else {
            t.clear();
            let head = u.len();
            u.push(0);
            let col = u.len();
            u.resize(col + rows, u32::MAX);
            let mut length = 0usize;
            for &(row, v) in values {
                let e = if let Some(s) = v.str() {
                    t.entry(text, s)
                } else {
                    text_of(v, &mut scratch);
                    t.entry(text, &scratch)
                };
                u[col + row as usize] = e;
                length = length.max((t.units[2 * e as usize + 1] - t.units[2 * e as usize]) as usize);
            }
            u[head] = t.spans.len() as u32;
            u.extend_from_slice(&t.units);
            f.extend_from_slice(&[ns as f64, ne as f64, 2.0, js::max(1.0, length as f64), 0.0]);
        }
    }
    keys.len()
}

/// A kind's bounds (geo.ts's boundsOf): every vertex of points and lines, the outer rings of polygons.
fn bounds(kind: usize, k: &Kind) -> Option<[f64; 4]> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut grow = |xy: &[f64]| {
        for p in xy.chunks_exact(2) {
            x0 = js::min(x0, p[0]);
            y0 = js::min(y0, p[1]);
            x1 = js::max(x1, p[0]);
            y1 = js::max(y1, p[1]);
        }
    };
    if kind < 2 {
        grow(&k.xy);
    } else {
        let (mut j, mut v) = (0, 0);
        for _ in 0..k.recs.len() {
            let polys = k.n[j];
            j += 1;
            for _ in 0..polys {
                let outer = k.n[j] as usize;
                let holes = k.n[j + 1] as usize;
                grow(&k.xy[2 * v..2 * (v + outer)]);
                v += outer;
                for h in 0..holes {
                    v += k.n[j + 2 + h] as usize;
                }
                j += 2 + holes;
            }
        }
    }
    if x0.is_finite() {
        Some([x0, y0, x1, y1])
    } else {
        None
    }
}

/// Operation 2: the file's text (UTF-8) to the flat answer.
pub fn read_flat(text: &[u8]) -> Result<Value, String> {
    match read(text) {
        Ok(v) => Ok(v),
        Err(Stop::Refuse(m)) => Ok(fail_value(m)),
        Err(Stop::Hand(why)) => Err(to_typescript(why)),
    }
}

fn read(text: &[u8]) -> R<Value> {
    let text = text.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(text);
    let mut doc = Doc::new(text);
    let roots = documents(&mut doc)?;
    let doc = &doc;
    let mut r = Reader { tally: Tally::new(), kinds: Default::default(), props: Vec::new(), sxy: Vec::new(), ends: Vec::new(), rings: Vec::new() };
    let mut features = 0usize;
    let mut no_geometry = 0usize;
    // None: no crs member seen yet; Some(None): a crs that is not known
    let mut crs: Option<Option<Crs>> = None;
    for &root in &roots {
        let d = doc.at(root);
        let Some(o) = d.ents() else { return refuse("it isn't GeoJSON: a record isn't a JSON object") };
        let ty = o.member("type");
        let t = ty.and_then(J::str);
        if t == Some(b"Topology") {
            return refuse("this is a TopoJSON file, which Rodeo doesn't read yet: export it to GeoJSON first");
        }
        if crs.is_none() {
            if let Some(c) = o.member("crs") {
                crs = Some(r.crs_of(c)?);
            }
        }
        if t == Some(b"FeatureCollection") {
            let Some(list) = o.member("features").and_then(J::items) else { return refuse("a FeatureCollection has no features array") };
            for f in list.iter() {
                features += 1;
                if !r.feature(f)? {
                    no_geometry += 1;
                }
            }
        } else if t == Some(b"Feature") {
            features += 1;
            if !r.feature(d)? {
                no_geometry += 1;
            }
        } else if t.is_some_and(|t| GEOMETRY_TYPES.iter().any(|g| g.as_bytes() == t)) {
            // a bare geometry, as a feature with no properties
            features += 1;
            r.geometry(Some(d))?;
            if !r.close((None, None)) {
                no_geometry += 1;
            }
        } else {
            let msg = match t {
                Some(t) => around("it isn't GeoJSON: the object's type is \"", &jb::units(t), "\""),
                None => u("it isn't GeoJSON: the object's type is missing"),
            };
            return Err(Stop::Refuse(msg));
        }
    }
    let used: Option<Crs> = match crs {
        None => Some(wgs84()),
        Some(c) => c,
    };
    let mut answer = Text::default();
    let mut f: Vec<f64> = Vec::new();
    let mut u: Vec<u32> = vec![0];
    let mut outside = false;
    let Reader { kinds, props, mut tally, .. } = r;
    for (kind, k) in kinds.into_iter().enumerate() {
        if k.recs.is_empty() {
            continue;
        }
        u[0] += 1;
        let bbox = bounds(kind, &k);
        if let Some(b) = bbox {
            outside |= b[0].abs() > 180.0 || b[2].abs() > 180.0 || b[1].abs() > 90.0 || b[3].abs() > 90.0;
        }
        let head = u.len();
        u.extend_from_slice(&[kind as u32, k.recs.len() as u32, (k.xy.len() / 2) as u32, k.n.len() as u32, 0, bbox.is_some() as u32]);
        u.extend_from_slice(&k.n);
        f.extend_from_slice(&k.xy);
        if let Some(b) = bbox {
            f.extend_from_slice(&b);
        }
        u[head + 4] = table(&k.recs, &props, &mut answer, &mut f, &mut u) as u32;
    }
    // a longitude and latitude system with numbers past its range is a projected file under the wrong name
    if used.as_ref().is_some_and(|c| c.geographic) && outside {
        tally.add("positions outside the longitude and latitude ranges (check the file's coordinate system)", 1);
    }
    if no_geometry > 0 {
        tally.add("features with no usable geometry, their attributes not imported", no_geometry as u64);
    }
    Ok(Obj::new()
        .set("features", features as f64)
        .set("noGeometry", no_geometry as f64)
        .set("notes", Value::Arr(tally.lines()))
        // 0 for none, 1 for WGS 84 as geo.ts's WGS84 is (the TypeScript uses that object), else the system
        .set("crs", match &used {
            None => Value::Num(0.0),
            Some(c) if *c == wgs84() => Value::Num(1.0),
            Some(c) => geo::crs_value(c),
        })
        .set("text", answer.value())
        .set("f", Value::F64s(f))
        .set("u", Value::U32s(u))
        .into())
}
