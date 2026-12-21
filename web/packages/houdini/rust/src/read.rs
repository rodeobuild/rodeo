//! read.ts's readHoudiniGeo, step for step (read.ts says what each step is for): the same loops in the same order, the
//! same parts, keys and messages. Every number read from the file is handled as JavaScript handles it (rodeo_format::js):
//! a fraction, a negative or a number past an end is undefined where the TypeScript indexes with it.

use crate::binary::Binary;
use crate::flat::Faces;
use crate::tree::{at, fields, index_of_text, items, lossy, nn, num_or, numbers, str_of, strings_of, text_of, to_number, utf16, Fields, Json, MAX_DEPTH};
use rodeo_format::geometry::{triangulate, Point3 as Pt};
use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::{Obj, Value};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

/// read.ts's MAX_LOOSE_POINTS: the most points a file with no faces brings in as point clouds; past it, every n-th one.
const MAX_LOOSE_POINTS: f64 = CLOUD_POINTS_MAX;
/// Number.MAX_SAFE_INTEGER: past it no index is ever looked up, so a run's count is held to it.
const MAX_COUNT: f64 = 9007199254740991.0;

fn is_int(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

/// A JavaScript truthy number: not 0, -0 or NaN.
fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// `a[n]` of a list of numbers or points, for a number n read from the file: None where JavaScript gives undefined.
fn pick<T: Copy>(a: &[T], n: f64) -> Option<T> {
    if is_int(n) && n >= 0.0 && n < a.len() as f64 {
        Some(a[n as usize])
    } else {
        None
    }
}

/// `a[n]` by reference, as pick.
fn pick_ref<T>(a: &[T], n: f64) -> Option<&T> {
    if is_int(n) && n >= 0.0 && n < a.len() as f64 {
        Some(&a[n as usize])
    } else {
        None
    }
}

/// `obj[key]` counts keyed by text from the file, in the order they were first set (read.ts's skipped object).
#[derive(Default)]
struct Counts {
    order: Vec<(String, f64)>,
    at: HashMap<String, usize>,
}

impl Counts {
    fn set(&mut self, key: &str, n: f64) {
        match self.at.get(key) {
            Some(&i) => self.order[i].1 = n,
            None => {
                self.at.insert(key.to_string(), self.order.len());
                self.order.push((key.to_string(), n));
            }
        }
    }

    fn add(&mut self, key: &str, n: f64) {
        let cur = self.at.get(key).map_or(0.0, |&i| self.order[i].1);
        self.set(key, cur + n);
    }

    fn into_value(self) -> Value {
        Value::Obj(self.order.into_iter().map(|(k, n)| (k.into(), Value::Num(n))).collect())
    }
}

/// read.ts's Houdini type names as a message counts them.
fn kind_of(t: &str) -> String {
    let kind = match t {
        "Volume" => "volume",
        "VDB" => "VDB volume",
        "PackedGeometry" => "packed primitive",
        "PackedDisk" => "packed disk primitive",
        "PackedFragment" => "packed fragment",
        "AlembicRef" => "packed Alembic primitive",
        "PolySoup" => "polygon soup",
        "Sphere" => "sphere",
        "Tube" => "tube",
        "Circle" => "circle",
        "MetaBall" => "metaball",
        "MetaSQuad" => "metaball",
        "NURBCurve" => "NURBS curve",
        "BezierCurve" => "Bézier curve",
        "NURBMesh" => "NURBS surface",
        "BezierMesh" => "Bézier surface",
        "Mesh" => "mesh primitive",
        "Part" => "particle system",
        "Tetrahedron" => "tetrahedron",
        _ => return format!("{t} primitive"),
    };
    kind.to_string()
}

/// A polygon's corners as vertex numbers (f64, as the file gives them), whether it is closed, and its primitive number.
struct Poly {
    verts: Vec<f64>,
    closed: bool,
    index: f64,
}

/// A list of polygons, and how many polygons with no corners it held (flat: counted, not kept).
struct Prims {
    polys: Vec<Poly>,
    empty: f64,
}

/// A packed primitive: its detail's key, its pivot, its 3x3 transform (9 numbers) and the point its position is.
struct Packed {
    embedded: Vec<u16>,
    pivot: Vec<f64>,
    transform: Vec<f64>,
    point: f64,
    index: f64,
}

/// Adds a polygon that owns its vertices, failing once those hold more corners than the topology (read.ts's add).
/// A PolySoup's polygons share the topology's vertices and are pushed without this check.
fn push_poly(out: &mut Vec<Poly>, corners: &mut f64, cap: f64, p: Poly) -> Result<(), String> {
    *corners += p.verts.len() as f64;
    if *corners > cap {
        return Err(format!("the primitives use {} corners, more than the {} vertices the topology holds", s(*corners), s(cap)));
    }
    out.push(p);
    Ok(())
}

/// read.ts's soupPolygons: a polygon soup's polygons from its sides, counts and vertex lists.
fn soup_polygons(info: Option<&Json>, index: f64) -> Result<Prims, String> {
    let lists = items(info);
    if lists.len() < 3 {
        return Err("a polygon soup's polyinfo has no vertex list".to_string());
    }
    let sides = numbers(lists.first(), "a polygon soup's sides")?;
    let counts = numbers(lists.get(1), "a polygon soup's counts")?;
    let verts = numbers(lists.get(2), "a polygon soup's vertices")?;
    if sides.len() != counts.len() {
        return Err("a polygon soup's sides and counts differ in length".to_string());
    }
    let mut polys = Vec::new();
    let mut empty = 0.0;
    let mut at = 0.0f64;
    for b in 0..sides.len() {
        let n = sides[b];
        if !is_int(n) || n < 0.0 {
            return Err("a polygon soup's sides are not whole numbers".to_string());
        }
        let c = counts[b];
        let reps = if c > 0.0 { c.ceil() } else { 0.0 };
        if n == 0.0 {
            empty += reps;
            continue;
        }
        let mut k = 0.0;
        while k < reps {
            if at + n > verts.len() as f64 {
                return Err("a polygon soup's vertex list is shorter than its polygons".to_string());
            }
            polys.push(Poly { verts: verts[at as usize..(at + n) as usize].to_vec(), closed: true, index });
            at += n;
            k += 1.0;
        }
    }
    Ok(Prims { polys, empty })
}

/// read.ts's packedDiskKind: "packed disk primitive (.bgeo file)" for a file named .bgeo.
fn packed_disk_kind(params: &Fields) -> String {
    let file = str_of(at(params, "filename"));
    if let Some(dot) = file.rfind('.') {
        let ext = &file[dot + 1..];
        if !ext.is_empty() && ext.bytes().all(|c| c.is_ascii_alphanumeric()) {
            return format!("packed disk primitive (.{} file)", ext.to_ascii_lowercase());
        }
    }
    "packed disk primitive".to_string()
}

/// read.ts's packedRec: a packed primitive's record from its fields, or a packed disk counted by the file it names.
#[allow(clippy::too_many_arguments)]
fn packed_rec(
    params: &Fields,
    pivot: Option<&Json>,
    transform: &Json,
    vertex: Option<&Json>,
    number: f64,
    ty: &str,
    skipped: &mut Counts,
    packed: &mut Vec<Packed>,
) -> Result<(), String> {
    let m = numbers(Some(transform), "a packed primitive's transform")?;
    let pv = match nn(pivot) {
        Some(v) => numbers(Some(v), "a packed primitive's pivot")?,
        None => vec![0.0, 0.0, 0.0],
    };
    let point = num_or(vertex, 0.0);
    if ty == "PackedDisk" {
        skipped.add(&packed_disk_kind(params), 1.0);
        return Ok(());
    }
    let embedded = text_of(at(params, "embedded"));
    packed.push(Packed {
        embedded,
        pivot: if pv.len() == 3 { pv } else { vec![0.0, 0.0, 0.0] },
        transform: if m.len() == 9 { m } else { vec![1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0] },
        point,
        index: number,
    });
    Ok(())
}

/// read.ts's readPrimitives: the polygons of the file's primitive list, the packed primitives set aside, and the rest
/// counted by kind. `cap` is the most corners the primitives may hold between them.
fn read_primitives(top: &Fields, skipped: &mut Counts, packed: &mut Vec<Packed>, cap: f64) -> Result<Prims, String> {
    let empty_list = Json::Arr(Vec::new());
    let mut out: Vec<Poly> = Vec::new();
    let mut empty = 0.0;
    let mut corners = 0.0;
    let list = match at(top, "primitives") {
        Some(Json::Arr(l)) => l,
        _ => return Ok(Prims { polys: out, empty }),
    };
    let mut index = 0.0f64;
    for p in list {
        let pa = match p {
            Json::Arr(l) if l.len() >= 2 => l,
            _ => return Err("a primitive in the file is damaged".to_string()),
        };
        let head = fields(pa.first());
        let ty = str_of(at(&head, "type"));
        let body = pa.get(1);
        match ty.as_str() {
            "Poly" => {
                let d = fields(body);
                let verts = numbers(at(&d, "vertex"), "a Poly's vertex list")?;
                let closed = !matches!(at(&d, "closed"), Some(Json::Bool(false)));
                push_poly(&mut out, &mut corners, cap, Poly { verts, closed, index })?;
                index += 1.0;
            }
            "PolySoup" => {
                let d = fields(body);
                let soup = soup_polygons(at(&d, "polyinfo"), index)?;
                for q in soup.polys {
                    out.push(q);
                }
                empty += soup.empty;
                index += 1.0;
            }
            "PackedGeometry" | "PackedDisk" => {
                let d = fields(body);
                let transform = nn(at(&d, "transform")).unwrap_or(&empty_list);
                packed_rec(&fields(at(&d, "parameters")), at(&d, "pivot"), transform, at(&d, "vertex"), index, &ty, skipped, packed)?;
                index += 1.0;
            }
            "run" => {
                let run_type = str_of(at(&head, "runtype"));
                let field_names = strings_of(at(&head, "varyingfields"));
                let uniform = fields(at(&head, "uniformfields"));
                let vertex_at = index_of_text(&field_names, "vertex");
                if run_type == "PolySoup" && matches!(body, Some(Json::Arr(_))) {
                    // each item is one soup: its vertex list and its polyinfo, one primitive per item
                    let info_at = index_of_text(&field_names, "polyinfo");
                    for item in items(body) {
                        let fv = items(Some(item));
                        if info_at < 0 {
                            return Err("a polygon soup run has no polyinfo field".to_string());
                        }
                        let soup = soup_polygons(crate::tree::arr_at(fv, info_at), index)?;
                        for q in soup.polys {
                            out.push(q);
                        }
                        empty += soup.empty;
                        index += 1.0;
                    }
                    continue;
                }
                if (run_type == "PackedGeometry" || run_type == "PackedDisk") && matches!(body, Some(Json::Arr(_))) {
                    let params_at = index_of_text(&field_names, "parameters");
                    let transform_at = index_of_text(&field_names, "transform");
                    let vertex_run_at = index_of_text(&field_names, "vertex");
                    let uniform_pivot = at(&uniform, "pivot");
                    let uniform_transform = at(&uniform, "transform");
                    for item in items(body) {
                        let fv = items(Some(item));
                        let params = fields(crate::tree::arr_at(fv, params_at));
                        let transform_raw = if transform_at >= 0 { crate::tree::arr_at(fv, transform_at) } else { uniform_transform };
                        let transform = nn(transform_raw).unwrap_or(&empty_list);
                        let vertex = if vertex_run_at >= 0 { crate::tree::arr_at(fv, vertex_run_at) } else { None };
                        packed_rec(&params, uniform_pivot, transform, vertex, index, &run_type, skipped, packed)?;
                        index += 1.0;
                    }
                    continue;
                }
                if run_type != "Poly" || vertex_at < 0 || !matches!(body, Some(Json::Arr(_))) {
                    let n = match body {
                        Some(Json::Arr(l)) => l.len() as f64,
                        _ => 1.0,
                    };
                    let kind_name = if run_type.is_empty() { ty.clone() } else { run_type.clone() };
                    skipped.add(&kind_of(&kind_name), n);
                    index += n;
                    continue;
                }
                let closed = !matches!(at(&uniform, "closed"), Some(Json::Bool(false)));
                for item in items(body) {
                    let fv = items(Some(item));
                    let verts = numbers(crate::tree::arr_at(fv, vertex_at), "a run's vertex list")?;
                    push_poly(&mut out, &mut corners, cap, Poly { verts, closed, index })?;
                    index += 1.0;
                }
            }
            "Polygon_run" => {
                let d = fields(body);
                let nprim = num_or(at(&d, "nprimitives"), 0.0);
                let start = num_or(at(&d, "startvertex"), 0.0);
                // the corner counts as runs of (corners, times): nvertices_rle's pairs, or one run of 1 per nvertices entry
                let mut runs: Vec<(f64, f64)> = Vec::new();
                if d.has("nvertices_rle") {
                    let rle = numbers(at(&d, "nvertices_rle"), "nvertices_rle")?;
                    let mut i = 0;
                    while i + 1 < rle.len() {
                        runs.push((rle[i], rle[i + 1]));
                        i += 2;
                    }
                } else {
                    for n in numbers(at(&d, "nvertices"), "nvertices")? {
                        runs.push((n, 1.0));
                    }
                }
                // primitives are numbered 0 up to ceil(nprimitives); those past the counts have no corners
                let total = if nprim > 0.0 { nprim.ceil() } else { 0.0 };
                let mut produced = 0.0;
                let mut v = start;
                for (n, times) in runs {
                    if produced >= total {
                        break;
                    }
                    let reps = if times > 0.0 { times.ceil() } else { 0.0 };
                    let m = if n > 0.0 { n.ceil() } else { 0.0 };
                    if m == 0.0 {
                        let take = js::min(reps, total - produced);
                        empty += take;
                        index += take;
                        produced += take;
                        continue;
                    }
                    let mut k = 0.0;
                    while k < reps && produced < total {
                        if corners + m > cap {
                            return Err(format!("the primitives use {} corners, more than the {} vertices the topology holds", s(corners + m), s(cap)));
                        }
                        let mut verts = Vec::with_capacity(m as usize);
                        for _ in 0..(m as usize) {
                            verts.push(v);
                            v += 1.0;
                        }
                        push_poly(&mut out, &mut corners, cap, Poly { verts, closed: true, index })?;
                        index += 1.0;
                        k += 1.0;
                        produced += 1.0;
                    }
                }
                if produced < total {
                    empty += total - produced;
                    index += total - produced;
                }
            }
            _ => {
                if !ty.is_empty() {
                    skipped.add(&kind_of(&ty), 1.0);
                } else {
                    skipped.add("unnamed primitive", 1.0);
                }
                index += 1.0;
            }
        }
    }
    Ok(Prims { polys: out, empty })
}

/// A numeric list's values: `size` numbers per element, unpacked from pages when the file holds them so
/// (read.ts's numericValues).
fn numeric_values(m: &Fields, name: &str, count: f64) -> Result<(f64, Vec<f64>), String> {
    let size = num_or(at(m, "size"), 1.0);
    if !is_int(size) || size < 1.0 {
        return Err(format!("attribute \"{name}\" has a size that is not a whole number"));
    }
    if at(m, "rawpagedata").is_none() {
        let src = nn(at(m, "tuples")).or(nn(at(m, "arrays")));
        let data = match src {
            Some(v) => numbers(Some(v), &format!("the data of attribute \"{name}\""))?,
            None => Vec::new(),
        };
        if data.len() as f64 != count * size {
            return Err(format!("attribute \"{name}\" holds {} numbers, not {} x {}", data.len(), s(count), s(size)));
        }
        return Ok((size, data));
    }
    if !is_int(count) || count < 0.0 || count * size > 4294967295.0 {
        return Err(format!("attribute \"{name}\" has {} elements, which is not a count of numbers a list can hold", s(count)));
    }
    let mut ps = num_or(at(m, "pagesize"), count);
    if !truthy(ps) {
        ps = count;
    }
    if !truthy(ps) {
        ps = 1.0;
    }
    if !is_int(ps) || ps < 1.0 {
        return Err(format!("attribute \"{name}\" has a page size that is not a whole number"));
    }
    let packing: Vec<f64> = if at(m, "packing").is_some() {
        numbers(at(m, "packing"), &format!("the packing of \"{name}\""))?
    } else {
        vec![size]
    };
    for w in &packing {
        if !is_int(*w) || *w < 0.0 {
            return Err(format!("attribute \"{name}\" has a pack that is not a whole number of components"));
        }
    }
    let pack_total: f64 = packing.iter().fold(0.0, |a, b| a + b);
    if pack_total != size {
        return Err(format!("attribute \"{name}\" packs {} components into {}", s(pack_total), s(size)));
    }
    let pages_n: usize = if count > 0.0 { (count / ps).ceil() as usize } else { 0 };
    let mut flags = vec![false; packing.len() * pages_n];
    if let Some(Json::Arr(list)) = at(m, "constantpageflags") {
        if !list.is_empty() && matches!(list[0], Json::Arr(_)) {
            // one list per pack; an empty list leaves its pages unflagged
            for (pack, l) in list.iter().enumerate() {
                if let Json::Arr(page_flags) = l {
                    for (page, f) in page_flags.iter().enumerate() {
                        if pack < packing.len() && page < pages_n {
                            flags[pack * pages_n + page] = flag_of(f);
                        }
                    }
                }
            }
        } else {
            for (i, f) in list.iter().enumerate() {
                if i < flags.len() {
                    flags[i] = flag_of(f);
                }
            }
        }
    }
    let raw = match nn(at(m, "rawpagedata")) {
        Some(v) => numbers(Some(v), &format!("the pages of attribute \"{name}\""))?,
        None => Vec::new(),
    };
    let cnt = count as usize;
    let sz = size as usize;
    let psz = ps as usize;
    let mut data = vec![0.0f64; cnt * sz];
    let mut used = 0usize;
    for page in 0..pages_n {
        let base = page * psz;
        let n = psz.min(cnt - base);
        let mut comp = 0usize;
        for pack in 0..packing.len() {
            let width = packing[pack] as usize;
            let constant = flags[pack * pages_n + page];
            if constant {
                for c in 0..width {
                    let v = match raw.get(used + c) {
                        Some(v) => *v,
                        None => return Err(format!("the pages of attribute \"{name}\" end too soon")),
                    };
                    for el in 0..n {
                        data[(base + el) * sz + comp + c] = v;
                    }
                }
                used += width;
            } else {
                for el in 0..n {
                    for c in 0..width {
                        let v = match raw.get(used + el * width + c) {
                            Some(v) => *v,
                            None => return Err(format!("the pages of attribute \"{name}\" end too soon")),
                        };
                        data[(base + el) * sz + comp + c] = v;
                    }
                }
                used += width * n;
            }
            comp += width;
        }
    }
    if used != raw.len() {
        return Err(format!("the pages of attribute \"{name}\" hold {} numbers, {used} were used", raw.len()));
    }
    Ok((size, data))
}

/// read.ts's `constantpageflags` test: `f === true || Number(f) !== 0`.
fn flag_of(f: &Json) -> bool {
    matches!(f, Json::Bool(true)) || to_number(f) != 0.0
}

/// An attribute: its name, its size, its numbers, and for a string attribute its table.
struct Attr {
    name: Vec<u16>,
    size: f64,
    data: Vec<f64>,
    strings: Option<Vec<Vec<u16>>>,
}

/// read.ts's readAttr: an attribute as numbers, a string table, or a list of text or numbers per element; a dictionary
/// kind is None (counted as left out by the caller).
fn read_attr(a: &Json, scope: &str, count: f64) -> Result<Option<Attr>, String> {
    let la = match a {
        Json::Arr(l) if l.len() >= 2 => l,
        _ => return Err(format!("the {scope} attribute list is damaged")),
    };
    let meta = fields(la.first());
    let body = fields(la.get(1));
    let name = text_of(at(&meta, "name"));
    let ty = str_of(at(&meta, "type"));
    let nm = lossy(&name);
    if ty == "arraydata" {
        // one list of numbers per element, as the file writes the element's values
        for v in items(at(&body, "values")) {
            numbers(Some(v), &format!("an arraydata value of \"{nm}\""))?;
        }
        return Ok(Some(Attr { name, size: 1.0, data: Vec::new(), strings: None }));
    }
    if ty == "stringarray" {
        let table = strings_of(at(&body, "strings"));
        return Ok(Some(Attr { name, size: 1.0, data: Vec::new(), strings: Some(table) }));
    }
    if ty != "numeric" && ty != "string" {
        return Ok(None);
    }
    let is_string = ty == "string";
    let src = if is_string { at(&body, "indices") } else { nn(at(&body, "values")).or(at(&body, "indices")) };
    let numeric = fields(src);
    let (size, data) = numeric_values(&numeric, &nm, count)?;
    let strings = if is_string { Some(strings_of(at(&body, "strings"))) } else { None };
    Ok(Some(Attr { name, size, data, strings }))
}

/// A primitive group's or point group's members: half-open runs of numbers, sorted and merged.
fn members_of(mut runs: Vec<(f64, f64)>) -> Vec<(f64, f64)> {
    runs.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(Ordering::Equal));
    let mut out: Vec<(f64, f64)> = Vec::new();
    for (s0, e) in runs {
        match out.last_mut() {
            Some(last) if s0 <= last.1 => {
                if e > last.1 {
                    last.1 = e;
                }
            }
            _ => out.push((s0, e)),
        }
    }
    out
}

fn is_member(m: &[(f64, f64)], i: f64) -> bool {
    let mut lo: isize = 0;
    let mut hi: isize = m.len() as isize - 1;
    while lo <= hi {
        let mid = (lo + hi) >> 1;
        let (s0, e) = m[mid as usize];
        if i < s0 {
            hi = mid - 1;
        } else if i >= e {
            lo = mid + 1;
        } else {
            return true;
        }
    }
    false
}

/// A group: its name and the primitives (or points) it holds.
struct Group {
    name: Vec<u16>,
    members: Vec<(f64, f64)>,
}

/// read.ts's readGroups: the groups' members, by name; a group in a form the reader does not read is left out, with a warning.
fn read_groups(top: &Fields, warnings: &mut Vec<String>, key: &str) -> Result<Vec<Group>, String> {
    let mut groups = Vec::new();
    let list = match at(top, key) {
        Some(Json::Arr(l)) => l,
        _ => return Ok(groups),
    };
    for g in list {
        let ga = match g {
            Json::Arr(l) if l.len() >= 2 => l,
            _ => continue,
        };
        let meta = fields(ga.first());
        let sel_src = fields(ga.get(1));
        let sel = fields(at(&sel_src, "selection"));
        let name = str_of(at(&meta, "name"));
        let mut runs: Vec<(f64, f64)> = Vec::new();
        let unordered = at(&sel, "unordered");
        let enc = fields(unordered);
        let i8 = at(&enc, "i8");
        let rle = at(&enc, "boolRLE");
        let ordered = at(&sel, "ordered");
        if let Some(o) = ordered {
            // an ordered selection lists the primitive numbers in the group, not a flag for each primitive
            let ns = if matches!(o, Json::Arr(_)) { numbers(Some(o), &format!("the ordered selection of \"{name}\""))? } else { Vec::new() };
            for n in ns {
                if is_int(n) && n >= 0.0 {
                    runs.push((n, n + 1.0));
                }
            }
        } else if let Some(Json::Arr(list)) = i8 {
            for (i, x) in list.iter().enumerate() {
                let v = to_number(x);
                if v != 0.0 && !v.is_nan() {
                    runs.push((i as f64, i as f64 + 1.0));
                }
            }
        } else if let Some(Json::Arr(list)) = rle {
            // runs of (count, on): each count is a run of primitives, on or off, and the next run starts after it
            let mut at_ = 0.0f64;
            let mut i = 0;
            while i + 1 < list.len() {
                let count = js::min(to_number(&list[i]), MAX_COUNT);
                let on = matches!(list[i + 1], Json::Bool(true)) || to_number(&list[i + 1]) != 0.0;
                let n = if count > 0.0 { count.ceil() } else { 0.0 };
                if on && n > 0.0 {
                    runs.push((at_, at_ + n));
                }
                at_ += n;
                i += 2;
            }
        } else {
            warnings.push(format!("the primitive group \"{name}\" is written in a form the reader does not read: it is not drawn as a group"));
            continue;
        }
        groups.push(Group { name: text_of(at(&meta, "name")), members: members_of(runs) });
    }
    Ok(groups)
}

/// The colour's key for a part: its channels times 255, rounded (read.ts's keyOf).
fn key_of(c: [f64; 3]) -> String {
    format!("{},{},{}", s(js::round(c[0] * 255.0)), s(js::round(c[1] * 255.0)), s(js::round(c[2] * 255.0)))
}

/// The string of an attribute at index n of its data (read.ts's `strings[data[n] ?? -1] ?? ""`).
fn string_at(a: &Attr, n: f64) -> Vec<u16> {
    let idx = pick(&a.data, n).unwrap_or(-1.0);
    match &a.strings {
        Some(t) => pick_ref(t, idx).cloned().unwrap_or_default(),
        None => Vec::new(),
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Scope {
    Point,
    Vertex,
    Primitive,
}

/// read.ts's colourOf: a polygon's colour, the mean of its corners' Cd (or its own, for a primitive class).
fn colour_of(poly: &Poly, cd: Option<&Attr>, cd_class: Option<Scope>, point_of: &dyn Fn(f64) -> f64) -> Option<[f64; 3]> {
    let (cd, cls) = match (cd, cd_class) {
        (Some(c), Some(k)) => (c, k),
        _ => return None,
    };
    if cd.size < 3.0 {
        return None;
    }
    let size = cd.size;
    let ch = |i: f64| pick(&cd.data, i).unwrap_or(0.0);
    let (mut r, mut g, mut b, mut n) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    if cls == Scope::Primitive {
        r = ch(poly.index * size);
        g = ch(poly.index * size + 1.0);
        b = ch(poly.index * size + 2.0);
        n = 1.0;
    } else {
        for &v in &poly.verts {
            let at_ = if cls == Scope::Vertex { v } else { point_of(v) };
            r += ch(at_ * size);
            g += ch(at_ * size + 1.0);
            b += ch(at_ * size + 2.0);
            n += 1.0;
        }
    }
    if n == 0.0 {
        return None;
    }
    let clamp = |x: f64| js::min(1.0, js::max(0.0, x / n));
    Some([clamp(r), clamp(g), clamp(b)])
}

/// read.ts's baseName: the file's name without its folders and its .gz, .bgeo or .geo ending ("geometry" if none is left).
fn base_name(name: &str) -> String {
    let start = match name.rfind(['/', '\\']) {
        Some(i) => i + 1,
        None => 0,
    };
    let mut b = &name[start..];
    for suf in [".gz", ".bgeo", ".geo"] {
        if let Some(t) = strip_suffix_ci(b, suf) {
            b = t;
            break;
        }
    }
    for suf in [".bgeo", ".geo"] {
        if let Some(t) = strip_suffix_ci(b, suf) {
            b = t;
            break;
        }
    }
    if b.is_empty() {
        "geometry".to_string()
    } else {
        b.to_string()
    }
}

fn strip_suffix_ci<'a>(s_: &'a str, suf: &str) -> Option<&'a str> {
    let cut = s_.len().checked_sub(suf.len())?;
    if s_.is_char_boundary(cut) && s_[cut..].eq_ignore_ascii_case(suf) {
        Some(&s_[..cut])
    } else {
        None
    }
}

/// An embedded detail: its points (from P), the topology's point references, its polygons and its empty ones.
struct Detail {
    pts: Vec<Pt>,
    point_ref: Vec<f64>,
    polys: Vec<Poly>,
    empty: f64,
}

/// read.ts's embeddedDetails: each "gu:embeddedgeo" entry's key and tree, found by a walk (the last one for a key wins).
fn walk_details<'a>(x: Option<&'a Json>, out: &mut HashMap<Vec<u16>, &'a Json>) {
    if let Some(Json::Arr(l)) = x {
        if l.len() >= 3 && is_text(l.first(), "gu:embeddedgeo") {
            if let Json::Str(k) = &l[1] {
                out.insert(k.clone(), &l[2]);
                return;
            }
        }
        for y in l {
            walk_details(Some(y), out);
        }
    }
}

fn is_text(v: Option<&Json>, s_: &str) -> bool {
    crate::tree::is_text(v, s_)
}

/// read.ts's detailGeometry: one embedded detail read as geometry; its own skipped kinds go to `skipped`.
fn detail_geometry(tree: &Json, name: &str, skipped: &mut Counts) -> Result<Detail, String> {
    let d = fields(Some(tree));
    let dpc = num_or(at(&d, "pointcount"), 0.0);
    let topo = fields(at(&d, "topology"));
    let pr = fields(at(&topo, "pointref"));
    let point_ref = numbers(at(&pr, "indices"), "the detail's point references")?;
    let attrs = fields(at(&d, "attributes"));
    let mut p_attr: Option<Attr> = None;
    if let Some(Json::Arr(list)) = at(&attrs, "pointattributes") {
        for a in list {
            if let Some(x) = read_attr(a, "pointattributes", dpc)? {
                if x.name == utf16("P") {
                    p_attr = Some(x);
                }
            }
        }
    }
    let p = match p_attr {
        Some(x) if x.size >= 3.0 => x,
        _ => return Err(format!("{name}: an embedded packed detail has no point positions (P)")),
    };
    let psz = p.size as usize;
    let mut pts: Vec<Pt> = Vec::new();
    for i in 0..(dpc as usize) {
        pts.push([p.data[i * psz], p.data[i * psz + 1], p.data[i * psz + 2]]);
    }
    let mut inner = Counts::default();
    let prims = read_primitives(&d, &mut inner, &mut Vec::new(), point_ref.len() as f64)?;
    for (kind, n) in &inner.order {
        skipped.add(&format!("inside a packed primitive: {kind}"), *n);
    }
    Ok(Detail { pts, point_ref, polys: prims.polys, empty: prims.empty })
}

/// The members of the file's own points as the tree gives them, in x, y, z (turned z up, as read.ts's turn).
fn turn(v: &[f64]) -> Vec<f64> {
    let mut o = vec![0.0; v.len()];
    let mut i = 0;
    while i + 2 < v.len() {
        o[i] = v[i];
        o[i + 1] = -v[i + 2];
        o[i + 2] = v[i + 1];
        i += 3;
    }
    o
}

fn color_value(c: [f64; 3]) -> Value {
    Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2]).into()
}

struct Item {
    name: Vec<u16>,
    colour: Option<[f64; 3]>,
    tris: Faces,
}

struct Part {
    name: Vec<u16>,
    faces: Faces,
    color: Option<[f64; 3]>,
    sum: Option<[f64; 3]>,
    n: Option<f64>,
}

/// The parts as the MeshModel's `parts`, in order, each its faces flat (xyz and starts); `turned` gives their faces turned
/// z up (the tree's parts). The parts are moved in, so a turned part's faces are made once.
fn part_values(parts: Vec<Part>, turned: bool) -> Value {
    Value::Arr(
        parts
            .into_iter()
            .map(|p| {
                let xyz = if turned { turn(&p.faces.xyz) } else { p.faces.xyz };
                let mut o = Obj::new().set("name", js::string_from_utf16(&p.name)).set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(p.faces.starts));
                if let Some(c) = p.color {
                    o = o.set("color", color_value(c));
                }
                o.into()
            })
            .collect(),
    )
}

/// read.ts's readHoudiniGeo: the mesh of a Houdini geometry file, or the message read.ts throws.
pub fn read_houdini_geo(bytes: &[u8], name: &str) -> Result<Value, String> {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".sc") || lower.ends_with(".lzma") || lower.ends_with(".lz4") || lower.ends_with(".bgeo.sc") || lower.ends_with(".bgeo.lzma") {
        return Err(format!("{name} is compressed in a form Rodeo does not read (Blosc .sc or LZMA): re-save it from Houdini as .bgeo or .geo"));
    }
    let inflated;
    let data: &[u8] = if bytes.len() > 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        inflated = rodeo_codecs::gzip::gunzip(bytes)?;
        &inflated
    } else {
        bytes
    };
    let root = read_tree(data, name)?;
    if !matches!(root, Json::Arr(_)) {
        return Err(format!("{name} is not a Houdini geometry file: its top level is not a list"));
    }
    let top = fields(Some(&root));

    let version = text_of(at(&top, "fileversion"));
    let major = to_number_str(&lossy(&version));
    if version.is_empty() || !major.is_finite() {
        return Err(format!("{name} has no fileversion: it is not a Houdini geometry file"));
    }
    let point_count = num_or(at(&top, "pointcount"), 0.0);
    let vertex_count = num_or(at(&top, "vertexcount"), 0.0);
    let prim_count = num_or(at(&top, "primitivecount"), 0.0);

    let mut skipped = Counts::default();
    let mut warnings: Vec<String> = Vec::new();

    let topo = fields(at(&top, "topology"));
    let pr = fields(at(&topo, "pointref"));
    let point_ref = numbers(at(&pr, "indices"), "the topology's point references")?;
    if (point_ref.len() as f64) < vertex_count {
        return Err(format!("{name} lists {} vertices but its topology has {}", s(vertex_count), point_ref.len()));
    }

    // attributes, by scope: 0 point, 1 vertex, 2 primitive
    let mut attrs: [HashMap<Vec<u16>, Attr>; 3] = Default::default();
    let attr_lists = fields(at(&top, "attributes"));
    let scopes: [(&str, usize, f64); 3] = [("pointattributes", 0, point_count), ("vertexattributes", 1, vertex_count), ("primitiveattributes", 2, prim_count)];
    for (key, slot, count) in scopes {
        let list = match at(&attr_lists, key) {
            Some(Json::Arr(l)) => l,
            _ => continue,
        };
        for a in list {
            match read_attr(a, key, count)? {
                Some(x) if !x.name.is_empty() => {
                    attrs[slot].insert(x.name.clone(), x);
                }
                _ => {
                    // a dictionary attribute (dict, dictarray): its layout is not decoded, so it is counted as left out
                    if let Json::Arr(la) = a {
                        let t = str_of(at(&fields(la.first()), "type"));
                        if !t.is_empty() {
                            skipped.add(&format!("{t} attribute"), 1.0);
                        }
                    }
                }
            }
        }
    }

    let p_attr = match attrs[0].get(&utf16("P")) {
        Some(x) if x.size >= 3.0 => x,
        _ => return Err(format!("{name} has no point positions (P): it is not a mesh")),
    };
    let psz = p_attr.size as usize;
    let mut pts: Vec<Pt> = Vec::new();
    for i in 0..(point_count as usize) {
        let x = p_attr.data[i * psz];
        let y = p_attr.data[i * psz + 1];
        let z = p_attr.data[i * psz + 2];
        let w = if psz >= 4 { p_attr.data[i * psz + 3] } else { 1.0 };
        pts.push(if truthy(w) && w != 1.0 { [x / w, y / w, z / w] } else { [x, y, z] });
    }

    let mut packed: Vec<Packed> = Vec::new();
    let prims = read_primitives(&top, &mut skipped, &mut packed, point_ref.len() as f64)?;
    let groups = read_groups(&top, &mut warnings, "primitivegroups")?;
    let point_groups = read_groups(&top, &mut warnings, "pointgroups")?;

    let mat_prim = attrs[2].get(&utf16("shop_materialpath"));
    let mat_vert = attrs[1].get(&utf16("shop_materialpath"));
    let mat_attr = mat_prim.or(mat_vert);
    let mat_scope = if mat_prim.is_some() {
        Some(Scope::Primitive)
    } else if mat_vert.is_some() {
        Some(Scope::Vertex)
    } else {
        None
    };
    let cd_v = attrs[1].get(&utf16("Cd"));
    let cd_p = attrs[0].get(&utf16("Cd"));
    let cd_pr = attrs[2].get(&utf16("Cd"));
    let (cd, cd_class) = if cd_v.is_some() {
        (cd_v, Some(Scope::Vertex))
    } else if cd_p.is_some() {
        (cd_p, Some(Scope::Point))
    } else if cd_pr.is_some() {
        (cd_pr, Some(Scope::Primitive))
    } else {
        (None, None)
    };
    let point_of = |v: f64| pick(&point_ref, v).unwrap_or(0.0);

    let file_base = base_name(name);
    let mut items: Vec<Item> = Vec::new();
    // an open polygon is a curve: a 3D polyline through its points
    let mut lines: Vec<Vec<f64>> = Vec::new();
    let mut flat = prims.empty;
    for poly in &prims.polys {
        if !poly.closed {
            if poly.verts.len() < 2 {
                flat += 1.0;
                continue;
            }
            let mut at_: Vec<f64> = Vec::new();
            for &v in &poly.verts {
                let p = point_of(v);
                let q = match pick_ref(&pts, p) {
                    Some(q) => *q,
                    None => return Err(format!("{name}: primitive {} uses point {}, but the file has {} points", s(poly.index), s(p), pts.len())),
                };
                at_.extend_from_slice(&q);
            }
            lines.push(at_);
            continue;
        }
        if poly.verts.len() < 3 {
            flat += 1.0;
            continue;
        }
        let mut corners: Vec<Pt> = Vec::with_capacity(poly.verts.len());
        for &v in &poly.verts {
            let p = point_of(v);
            match pick_ref(&pts, p) {
                Some(q) => corners.push(*q),
                None => return Err(format!("{name}: primitive {} uses point {}, but the file has {} points", s(poly.index), s(p), pts.len())),
            }
        }
        let tris = triangulate(&corners);
        if tris.is_empty() {
            flat += 1.0;
            continue;
        }
        let mut mat: Vec<u16> = Vec::new();
        match (mat_scope, mat_attr) {
            (Some(Scope::Primitive), Some(ma)) => mat = string_at(ma, poly.index),
            (Some(Scope::Vertex), Some(ma)) => mat = string_at(ma, poly.verts[0]),
            _ => {}
        }
        let group = groups.iter().find(|g| is_member(&g.members, poly.index)).map(|g| g.name.clone()).unwrap_or_default();
        let part_name = if !mat.is_empty() {
            mat
        } else if !group.is_empty() {
            group
        } else {
            file_base.encode_utf16().collect()
        };
        let colour = colour_of(poly, cd, cd_class, &point_of);
        let mut faces = Faces::new();
        for t in &tris {
            let mut f = [0.0; 9];
            for (k, &c) in t.iter().enumerate() {
                f[3 * k..3 * k + 3].copy_from_slice(&corners[c]);
            }
            faces.push(&f);
        }
        items.push(Item { name: part_name, colour, tris: faces });
    }

    // packed primitives: the embedded detail's closed polygons, placed by the packed primitive's own point, pivot and 3x3
    let mut details_by_key: HashMap<Vec<u16>, &Json> = HashMap::new();
    walk_details(at(&top, "sharedprimitivedata"), &mut details_by_key);
    let mut detail_cache: HashMap<Vec<u16>, Option<usize>> = HashMap::new();
    let mut details: Vec<Detail> = Vec::new();
    for pk in &packed {
        let idx = match detail_cache.get(&pk.embedded) {
            Some(x) => *x,
            None => {
                let got = match details_by_key.get(&pk.embedded) {
                    None => None,
                    Some(tree) => {
                        details.push(detail_geometry(tree, name, &mut skipped)?);
                        Some(details.len() - 1)
                    }
                };
                detail_cache.insert(pk.embedded.clone(), got);
                got
            }
        };
        let di = match idx {
            Some(di) => di,
            None => {
                skipped.add("packed primitive with no embedded geometry", 1.0);
                continue;
            }
        };
        let detail = &details[di];
        let anchor = match pick_ref(&pts, point_of(pk.point)) {
            Some(a) => *a,
            None => return Err(format!("{name}: a packed primitive uses point {}, but the file has {} points", s(point_of(pk.point)), pts.len())),
        };
        let m = &pk.transform;
        let pivot = &pk.pivot;
        let place = |x: Pt| -> Pt {
            let d0 = x[0] - pivot[0];
            let d1 = x[1] - pivot[1];
            let d2 = x[2] - pivot[2];
            [
                anchor[0] + d0 * m[0] + d1 * m[3] + d2 * m[6],
                anchor[1] + d0 * m[1] + d1 * m[4] + d2 * m[7],
                anchor[2] + d0 * m[2] + d1 * m[5] + d2 * m[8],
            ]
        };
        let group = groups.iter().find(|g| is_member(&g.members, pk.index)).map(|g| g.name.clone()).unwrap_or_default();
        flat += detail.empty;
        for poly in &detail.polys {
            if !poly.closed {
                flat += 1.0;
                continue;
            }
            if poly.verts.len() < 3 {
                flat += 1.0;
                continue;
            }
            let corners: Vec<Pt> = poly
                .verts
                .iter()
                .map(|&v| {
                    let p = pick(&detail.point_ref, v).unwrap_or(-1.0);
                    place(pick(&detail.pts, p).unwrap_or([0.0, 0.0, 0.0]))
                })
                .collect();
            let tris = triangulate(&corners);
            if tris.is_empty() {
                flat += 1.0;
                continue;
            }
            let mut faces = Faces::new();
            for t in &tris {
                let mut f = [0.0; 9];
                for (k, &c) in t.iter().enumerate() {
                    f[3 * k..3 * k + 3].copy_from_slice(&corners[c]);
                }
                faces.push(&f);
            }
            items.push(Item { name: if group.is_empty() { file_base.encode_utf16().collect() } else { group.clone() }, colour: None, tris: faces });
        }
    }
    if truthy(flat) {
        skipped.set("flat polygon", flat);
    }

    // in a file of points alone, the points no vertex uses come in as point clouds, one for each first point group they
    // are in (in the order the groups' first points come), coloured by the points' Cd
    let mut used = vec![false; pts.len()];
    for &p in &point_ref {
        if is_int(p) && p >= 0.0 && p < pts.len() as f64 {
            used[p as usize] = true;
        }
    }
    let mut tag_of = vec![-1i32; pts.len()];
    let mut tags: Vec<Vec<u16>> = Vec::new();
    let mut counts: Vec<f64> = Vec::new();
    let mut loose_count = 0.0;
    let mut i = 0usize;
    while i < pts.len() && items.is_empty() && lines.is_empty() {
        if !used[i] {
            let tag = point_groups.iter().find(|g| is_member(&g.members, i as f64)).map(|g| g.name.clone()).unwrap_or_default();
            let t = match tags.iter().position(|x| *x == tag) {
                Some(t) => t,
                None => {
                    tags.push(tag);
                    counts.push(0.0);
                    tags.len() - 1
                }
            };
            tag_of[i] = t as i32;
            counts[t] += 1.0;
            loose_count += 1.0;
        }
        i += 1;
    }
    let stride = cloud_stride(loose_count, MAX_LOOSE_POINTS);
    if stride > 1.0 {
        warnings.push(format!("kept 1 in {} of the {} points", s(stride), grouped(&s(loose_count))));
    }
    let cd_of = cd_p.filter(|a| a.size >= 3.0);
    let mut clouds: Vec<(Vec<f64>, Option<Vec<u8>>)> = counts
        .iter()
        .map(|&n| {
            let kept = (n / stride).ceil() as usize;
            (Vec::with_capacity(kept * 3), cd_of.map(|_| Vec::with_capacity(kept * 3)))
        })
        .collect();
    let mut seen = vec![0.0f64; tags.len()];
    for (i, p) in pts.iter().enumerate() {
        let t = tag_of[i];
        if t < 0 {
            continue;
        }
        let t = t as usize;
        let k = seen[t];
        seen[t] += 1.0;
        if k % stride != 0.0 {
            continue;
        }
        let (xyz, rgb) = &mut clouds[t];
        // Houdini's y up turned z up, (x, y, z) to (x, −z, y), as the tree's lines are
        xyz.extend_from_slice(&[p[0], -p[2], p[1]]);
        if let (Some(rgb), Some(cd)) = (rgb.as_mut(), cd_of) {
            for a in 0..3 {
                let x = pick(&cd.data, i as f64 * cd.size + a as f64).unwrap_or(0.0);
                // Math.round(Math.min(1, Math.max(0, x)) * 255) stored in a Uint8Array: NaN stores 0
                let c = js::round(js::min(1.0, js::max(0.0, x)) * 255.0);
                rgb.push(if c.is_nan() { 0 } else { c as u8 });
            }
        }
    }

    // parts: one per name, split by colour while the colours stay few
    let mut colour_keys: HashSet<String> = HashSet::new();
    for it in &items {
        if let Some(c) = it.colour {
            colour_keys.insert(key_of(c));
        }
    }
    let split = colour_keys.len() <= 256;
    if !split && !colour_keys.is_empty() {
        warnings.push(format!("{} colours in Cd are averaged into one colour per part", colour_keys.len()));
    }
    let mut parts: Vec<Part> = Vec::new();
    let mut part_at: HashMap<Vec<u16>, usize> = HashMap::new();
    for it in items {
        let colour = it.colour;
        let tl = it.tris.len() as f64;
        let key: Vec<u16> = if split || colour.is_none() {
            let mut k = it.name.clone();
            k.extend(format!("|{}", colour.map(key_of).unwrap_or_default()).encode_utf16());
            k
        } else {
            it.name.clone()
        };
        let idx = match part_at.get(&key) {
            Some(&i) => i,
            None => {
                parts.push(Part { name: it.name.clone(), faces: Faces::new(), color: None, sum: None, n: None });
                part_at.insert(key, parts.len() - 1);
                parts.len() - 1
            }
        };
        let part = &mut parts[idx];
        part.faces.append(it.tris);
        match colour {
            Some(c) if !split => {
                let sum = part.sum.get_or_insert([0.0, 0.0, 0.0]);
                sum[0] += c[0] * tl;
                sum[1] += c[1] * tl;
                sum[2] += c[2] * tl;
                part.n = Some(part.n.unwrap_or(0.0) + tl);
            }
            Some(c) => part.color = Some(c),
            None => {}
        }
    }
    for part in parts.iter_mut() {
        if let (Some(sum), Some(n)) = (part.sum, part.n) {
            if truthy(n) {
                part.color = Some([sum[0] / n, sum[1] / n, sum[2] / n]);
            }
        }
    }

    let mut warnings_value = Vec::new();
    for w in &warnings {
        warnings_value.push(Value::from(w.as_str()));
    }

    if lines.is_empty() && clouds.is_empty() {
        let mut result = Obj::new()
            .set("parts", part_values(parts, false))
            .set("skipped", skipped.into_value())
            .set("frame", Obj::new().set("mm", 1000.0).set("yUp", true));
        if !warnings_value.is_empty() {
            result.put("warnings", Value::Arr(warnings_value));
        }
        return Ok(result.into());
    }

    // with curves or loose points the file comes as a tree, which is z up: Houdini's y up is turned, (x, y, z) to (x, −z, y)
    let mut top_obj = Obj::new()
        .set("parts", part_values(parts, true))
        .set("groups", Value::Arr(Vec::new()))
        .set("instances", Value::Arr(Vec::new()));
    if !lines.is_empty() {
        let ls: Vec<Value> = lines
            .iter()
            .map(|l| Obj::new().set("points", Value::Nums(turn(l))).set("closed", false).into())
            .collect();
        top_obj.put("lines", Value::Arr(ls));
    }
    if !clouds.is_empty() {
        let cs: Vec<Value> = clouds
            .into_iter()
            .zip(tags.iter())
            .map(|((xyz, rgb), tag)| {
                let mut o = Obj::new().set("xyz", Value::F64s(xyz));
                if let Some(v) = rgb {
                    o.put("rgb", Value::Bytes(v));
                }
                if !tag.is_empty() {
                    o.put("tag", js::string_from_utf16(tag));
                }
                let name: Vec<u16> = if tag.is_empty() { file_base.encode_utf16().collect() } else { tag.clone() };
                o.set("name", js::string_from_utf16(&name)).into()
            })
            .collect();
        top_obj.put("clouds", Value::Arr(cs));
    }
    let tree = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top_obj);
    let mut result = Obj::new()
        .set("parts", Value::Arr(Vec::new()))
        .set("tree", tree)
        .set("skipped", skipped.into_value())
        .set("frame", Obj::new().set("mm", 1000.0).set("yUp", false));
    if !warnings_value.is_empty() {
        result.put("warnings", Value::Arr(warnings_value));
    }
    Ok(result.into())
}

/// Number(text) for the version's first part.
fn to_number_str(t: &str) -> f64 {
    let first = t.split('.').next().unwrap_or("");
    js::to_number(first)
}

/// readTree: the tree of a .geo (JSON text) or .bgeo (binary JSON) file, from its bytes.
fn read_tree(bytes: &[u8], name: &str) -> Result<Json, String> {
    if bytes.len() >= 5 && bytes[0] == 0x7f {
        if &bytes[1..5] == b"NSJb" {
            return Binary::new(bytes, true).top();
        }
        if &bytes[1..5] == b"bJSN" {
            return Binary::new(bytes, false).top();
        }
        return Err(format!("{name} starts with the byte 0x7f but not the binary JSON magic: it is not a Houdini .bgeo file"));
    }
    let head = &bytes[..bytes.len().min(12)];
    if head.starts_with(b"PGEOMETRY") || head.starts_with(b"Bgeo") {
        return Err(format!(
            "{name} is in the classic Houdini format (Houdini 12 and older, PGEOMETRY or Bgeo): open it in Houdini 13 or later and save it as .geo or .bgeo"
        ));
    }
    // a valid UTF-8 file is read in place; a damaged one is decoded as the TextDecoder does
    let decoded: std::borrow::Cow<str> = match std::str::from_utf8(bytes) {
        Ok(s) => std::borrow::Cow::Borrowed(s),
        Err(_) => std::borrow::Cow::Owned(js::decode_utf8(bytes)),
    };
    let text: &str = decoded.strip_prefix('\u{feff}').unwrap_or(&decoded);
    let parsed = match crate::jsx::parse(text) {
        Some(t) => t,
        None => return Err(format!("{name} is not a Houdini geometry file: it is neither JSON text (.geo) nor binary JSON (.bgeo)")),
    };
    // past the safe depth the module traps, and read.ts reads the file (as it did before the port)
    if crate::jsx::depth(&parsed) > MAX_DEPTH {
        panic!("{name} nests lists and maps deeper than {MAX_DEPTH} levels");
    }
    Ok(parsed)
}

/// `n.toLocaleString("en")` for a whole number's text: its digits in threes.
fn grouped(digits: &str) -> String {
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// mesh.ts's CLOUD_POINTS_MAX: the most points a reader brings in from one file's clouds; past it, 1 in n. Each reader of
/// clouds holds its own copy (not rodeo-format), so a change to it rebuilds only their modules.
const CLOUD_POINTS_MAX: f64 = 40_000_000.0;

/// mesh.ts's cloudStride: the 1-in-n stride that keeps at most `max` of `n` points (1 when they all fit).
fn cloud_stride(n: f64, max: f64) -> f64 {
    rodeo_format::js::max(1.0, (n / max).ceil())
}
