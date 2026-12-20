//! ../src/stepTessellated.ts in Rust: the tessellated geometry of a STEP file read from its text. An argument list is read
//! by a small parser into values (numbers, strings, `$`, references, enumerations and nested lists as the file wrote
//! them); a tessellated face's, surface set's or body's triangles are made in millimetres, and a curve set's or
//! polyline's points, for graphical PMI. Triangles are nine numbers each, lines are x, y, z triples flattened.

use crate::layers::{is, num_of, skip_ws, string_at, unpair, Ents, Stmt};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;
use std::rc::Rc;

/// One argument of an entity, as the file wrote it.
#[derive(Clone, Debug, PartialEq)]
pub enum Arg {
    Num(f64),
    Str(Vec<u8>),
    Null,
    Ref(f64),
    Enum(String),
    List(Vec<Arg>),
}

/// How deep argument lists may nest before the module gives the file to the TypeScript (a trap, not a change of result).
pub const MAX_NEST: u32 = 2000;

/// The entity types that hold tessellated faces, a solid or a shell's.
const TESSELLATED_BODY: [&str; 2] = ["TESSELLATED_SOLID", "TESSELLATED_SHELL"];
/// The entity types that are a tessellated face (its corners and triangles).
const TESSELLATED_FACE: [&str; 2] = ["COMPLEX_TRIANGULATED_FACE", "TRIANGULATED_FACE"];
/// The entity types that are a tessellated surface set.
const TESSELLATED_SURFACE: [&str; 2] = ["COMPLEX_TRIANGULATED_SURFACE_SET", "TRIANGULATED_SURFACE_SET"];
/// The types whose lines a PMI occurrence holds.
const LINE_HOLDERS: [&str; 7] = ["TESSELLATED_GEOMETRIC_SET", "TESSELLATED_ANNOTATION_OCCURRENCE", "ANNOTATION_OCCURRENCE", "ANNOTATION_CURVE_OCCURRENCE", "ANNOTATION_FILL_AREA_OCCURRENCE", "GEOMETRIC_CURVE_SET", "GEOMETRIC_SET"];

fn in_set(ty: &[u8], set: &[&str]) -> bool {
    set.iter().any(|s| is(ty, s))
}

/// A face's or surface's triangle as its three corner numbers, each possibly missing (a list too short has none).
pub type Tri3 = [Option<f64>; 3];

/// A face's triangles, each as nine numbers in millimetres, with the face's entity number.
#[derive(Clone, Debug)]
pub struct TessFace {
    pub id: f64,
    pub triangles: Vec<[f64; 9]>,
}

/// What the readers share: the file's entities, its length unit in millimetres, the points already read, and what was
/// left out by reason (in the order the reasons were first met).
pub struct TessCtx<'e, 't> {
    pub ents: &'e Ents<'t>,
    pub scale: f64,
    points: HashMap<u64, Option<Rc<Vec<[f64; 3]>>>>,
    pub skipped: Vec<(&'static str, u64)>,
}

/// A new context for one piece of a file.
pub fn tess_context<'e, 't>(ents: &'e Ents<'t>, scale: f64) -> TessCtx<'e, 't> {
    TessCtx { ents, scale, points: HashMap::new(), skipped: Vec::new() }
}

fn skip(ctx: &mut TessCtx, reason: &'static str) {
    match ctx.skipped.iter_mut().find(|(r, _)| *r == reason) {
        Some(entry) => entry.1 += 1,
        None => ctx.skipped.push((reason, 1)),
    }
}

#[inline]
fn is_digit(b: u8) -> bool {
    b.is_ascii_digit()
}

/// The reading of one value at `s[*p]`: a list, a string, a reference, an enumeration, a number, `$` or `*` (null).
/// An unknown character is stepped over as null.
fn value_at(s: &[u8], p: &mut usize, depth: u32) -> Arg {
    *p = skip_ws(s, *p);
    match s.get(*p).copied() {
        Some(b'(') => {
            if depth >= MAX_NEST {
                panic!("argument lists nested too deep for the module");
            }
            *p += 1;
            let mut list = Vec::new();
            loop {
                *p = skip_ws(s, *p);
                if *p >= s.len() {
                    break;
                }
                if s[*p] == b')' {
                    *p += 1;
                    break;
                }
                let before = *p;
                list.push(value_at(s, p, depth + 1));
                *p = skip_ws(s, *p);
                if s.get(*p) == Some(&b',') {
                    *p += 1;
                } else if *p == before {
                    *p += 1;
                }
            }
            return Arg::List(list);
        }
        Some(b'\'') => {
            return match string_at(s, *p) {
                None => {
                    *p = s.len();
                    Arg::Null
                }
                Some((content_end, end)) => {
                    let content = unpair(&s[*p + 1..content_end]);
                    *p = end;
                    Arg::Str(content)
                }
            };
        }
        Some(b'#') => {
            let mut k = *p + 1;
            while k < s.len() && is_digit(s[k]) {
                k += 1;
            }
            if k > *p + 1 {
                let r = num_of(&s[*p + 1..k]);
                *p = k;
                return Arg::Ref(r);
            }
        }
        Some(b'.') => {
            if let Some((end, name)) = enum_at(s, *p) {
                *p = end;
                return Arg::Enum(name);
            }
        }
        Some(b'$') | Some(b'*') => {
            *p += 1;
            return Arg::Null;
        }
        _ => {}
    }
    match number_at(s, *p) {
        Some(end) => {
            let v = num_of(&s[*p..end]);
            *p = end;
            Arg::Num(v)
        }
        None => {
            *p += 1;
            Arg::Null
        }
    }
}

/// `\.([A-Z_]+)\.` at `p`: where it ends, and the name.
fn enum_at(s: &[u8], p: usize) -> Option<(usize, String)> {
    let mut k = p + 1;
    while k < s.len() && (s[k].is_ascii_uppercase() || s[k] == b'_') {
        k += 1;
    }
    if k > p + 1 && s.get(k) == Some(&b'.') {
        let name = std::str::from_utf8(&s[p + 1..k]).unwrap_or("").to_string();
        Some((k + 1, name))
    } else {
        None
    }
}

/// `[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][-+]?\d+)?` at `p`: where it ends.
fn number_at(s: &[u8], p: usize) -> Option<usize> {
    let n = s.len();
    let mut k = p;
    if k < n && (s[k] == b'+' || s[k] == b'-') {
        k += 1;
    }
    if k < n && is_digit(s[k]) {
        while k < n && is_digit(s[k]) {
            k += 1;
        }
        if k < n && s[k] == b'.' {
            k += 1;
        }
        while k < n && is_digit(s[k]) {
            k += 1;
        }
    } else if k + 1 < n && s[k] == b'.' && is_digit(s[k + 1]) {
        k += 1;
        while k < n && is_digit(s[k]) {
            k += 1;
        }
    } else {
        return None;
    }
    if k < n && (s[k] == b'E' || s[k] == b'e') {
        let mut m = k + 1;
        if m < n && (s[m] == b'+' || s[m] == b'-') {
            m += 1;
        }
        if m < n && is_digit(s[m]) {
            while m < n && is_digit(s[m]) {
                m += 1;
            }
            k = m;
        }
    }
    Some(k)
}

/// An entity's arguments as values, in order: the text between its outer parentheses, read as the file wrote it (valuesOf).
pub fn values_of(args: &[u8]) -> Vec<Arg> {
    let mut p = 0;
    let mut out = Vec::new();
    loop {
        p = skip_ws(args, p);
        if p >= args.len() {
            break;
        }
        out.push(value_at(args, &mut p, 0));
        p = skip_ws(args, p);
        if args.get(p) == Some(&b',') {
            p += 1;
        } else if p < args.len() {
            break;
        }
    }
    out
}

/// A value as a list, or none (an empty one).
fn list_of(v: Option<&Arg>) -> &[Arg] {
    match v {
        Some(Arg::List(l)) => l,
        _ => &[],
    }
}

/// The reference a value is.
fn ref_of(v: Option<&Arg>) -> Option<f64> {
    match v {
        Some(Arg::Ref(r)) => Some(*r),
        _ => None,
    }
}

/// The three numbers of a tuple value, or None when it is not one.
fn tuple_of(v: Option<&Arg>) -> Option<[f64; 3]> {
    let l = list_of(v);
    if l.len() != 3 {
        return None;
    }
    let mut out = [0.0f64; 3];
    for (k, c) in l.iter().enumerate() {
        match c {
            Arg::Num(n) => out[k] = *n,
            _ => return None,
        }
    }
    Some(out)
}

/// A list's numbers, as numbers (the others dropped).
fn nums_of(l: &[Arg]) -> Vec<f64> {
    l.iter().filter_map(|x| if let Arg::Num(n) = x { Some(*n) } else { None }).collect()
}

/// The lists of integers a list of lists holds (intLists): each element's numbers; an element that is no list is empty.
fn int_lists(v: Option<&Arg>) -> Vec<Vec<f64>> {
    list_of(v).iter().map(|l| nums_of(list_of(Some(l)))).collect()
}

/// A COORDINATES_LIST's points in millimetres (or a list of CARTESIAN_POINTs') by entity number, cached; None when it is none.
fn points_of(ctx: &mut TessCtx, id: f64) -> Option<Rc<Vec<[f64; 3]>>> {
    let key = js::map_key(id);
    if let Some(known) = ctx.points.get(&key) {
        return known.clone();
    }
    let mut out = None;
    if let Some(e) = ctx.ents.get(id).copied() {
        if is(e.ty, "COORDINATES_LIST") {
            // COORDINATES_LIST(name, number of points, ((x, y, z), ...))
            let v = values_of(e.args);
            let mut pts = Vec::new();
            let mut ok = true;
            for t in list_of(v.get(2)) {
                match tuple_of(Some(t)) {
                    Some(p) => pts.push([p[0] * ctx.scale, p[1] * ctx.scale, p[2] * ctx.scale]),
                    None => {
                        ok = false;
                        break;
                    }
                }
            }
            if ok {
                out = Some(Rc::new(pts));
            }
        }
    }
    ctx.points.insert(key, out.clone());
    out
}

/// The corner of a face's index j (1-based): through its pnindex when it has one, else j itself.
fn corner_of(points: &[[f64; 3]], pnindex: &[f64], j: Option<f64>) -> Option<[f64; 3]> {
    let j = j?;
    let c = if pnindex.is_empty() { Some(j) } else { js::at(pnindex, j - 1.0) }?;
    js::at(points, c - 1.0)
}

/// Triangles from a face's strips and fans of corner numbers (a strip alternates its winding, a fan turns on its first corner).
fn triangles_of_strips(strips: &[Vec<f64>], fans: &[Vec<f64>]) -> Vec<Tri3> {
    let mut out = Vec::new();
    for s in strips {
        let mut k = 0;
        while k + 2 < s.len() {
            let (a, b, c) = (s[k], s[k + 1], s[k + 2]);
            out.push(if k % 2 == 0 { [Some(a), Some(b), Some(c)] } else { [Some(b), Some(a), Some(c)] });
            k += 1;
        }
    }
    for f in fans {
        let Some(&first) = f.first() else { continue };
        let mut k = 1;
        while k + 1 < f.len() {
            out.push([Some(first), Some(f[k]), Some(f[k + 1])]);
            k += 1;
        }
    }
    out
}

/// The triangles of an index list, one per list (TRIANGULATED_FACE's): a list's first three numbers.
fn tris_of_lists(lists: &[Vec<f64>]) -> Vec<Tri3> {
    lists.iter().map(|l| [l.first().copied(), l.get(1).copied(), l.get(2).copied()]).collect()
}

/// A face's triangles as corner positions: a triangle with a corner its points don't have is counted and dropped; one
/// with a corner repeated is of no area and dropped unsaid.
fn face_places(ctx: &mut TessCtx, points: &[[f64; 3]], pnindex: &[f64], index: &[Tri3]) -> Vec<[f64; 9]> {
    let mut tris = Vec::new();
    for &[a, b, c] in index {
        let pa = corner_of(points, pnindex, a);
        let pb = corner_of(points, pnindex, b);
        let pc = corner_of(points, pnindex, c);
        let (Some(pa), Some(pb), Some(pc)) = (pa, pb, pc) else {
            skip(ctx, "triangle with a corner its points don't have");
            continue;
        };
        if a == b || b == c || a == c {
            continue;
        }
        tris.push([pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]]);
    }
    tris
}

/// A tessellated face's triangles in millimetres, or None when the entity is none the reader knows.
/// COMPLEX_TRIANGULATED_FACE(name, coordinates, pnmax, normals, geometric link, pnindex, triangle strips, triangle fans);
/// TRIANGULATED_FACE takes its triangles as one list of three corner numbers in the seventh place.
pub fn face_triangles(ctx: &mut TessCtx, id: f64) -> Option<Vec<[f64; 9]>> {
    let e = ctx.ents.get(id).copied()?;
    if !in_set(e.ty, &TESSELLATED_FACE) {
        return None;
    }
    let v = values_of(e.args);
    let points = ref_of(v.get(1)).and_then(|r| points_of(ctx, r));
    let Some(points) = points else {
        skip(ctx, "tessellated face with no coordinates");
        return Some(Vec::new());
    };
    let pnindex = nums_of(list_of(v.get(5)));
    if is(e.ty, "COMPLEX_TRIANGULATED_FACE") {
        let index = triangles_of_strips(&int_lists(v.get(6)), &int_lists(v.get(7)));
        Some(face_places(ctx, &points, &pnindex, &index))
    } else {
        Some(face_places(ctx, &points, &pnindex, &tris_of_lists(&int_lists(v.get(6)))))
    }
}

/// A tessellated surface set's triangles in millimetres, or None when the entity is none the reader knows.
/// COMPLEX_TRIANGULATED_SURFACE_SET(name, coordinates, pnmax, normals, pnindex, triangle strips, triangle fans); TRIANGULATED_SURFACE_SET
/// takes its triangles as one list of three corner numbers in the sixth place. No normals are read.
pub fn surface_triangles(ctx: &mut TessCtx, id: f64) -> Option<Vec<[f64; 9]>> {
    let e = ctx.ents.get(id).copied()?;
    if !in_set(e.ty, &TESSELLATED_SURFACE) {
        return None;
    }
    let v = values_of(e.args);
    let points = ref_of(v.get(1)).and_then(|r| points_of(ctx, r));
    let Some(points) = points else {
        skip(ctx, "tessellated surface with no coordinates");
        return Some(Vec::new());
    };
    let pnindex = nums_of(list_of(v.get(4)));
    if is(e.ty, "COMPLEX_TRIANGULATED_SURFACE_SET") {
        let index = triangles_of_strips(&int_lists(v.get(5)), &int_lists(v.get(6)));
        Some(face_places(ctx, &points, &pnindex, &index))
    } else {
        Some(face_places(ctx, &points, &pnindex, &tris_of_lists(&int_lists(v.get(5)))))
    }
}

/// The faces of a tessellated body, each with its triangles, or None when the entity is none. A face's id is its own
/// entity number, so a colour the file gives a face can be found.
pub fn body_faces(ctx: &mut TessCtx, id: f64) -> Option<Vec<TessFace>> {
    let e = ctx.ents.get(id).copied()?;
    if !in_set(e.ty, &TESSELLATED_BODY) {
        return None;
    }
    let mut faces = Vec::new();
    let v = values_of(e.args);
    for item in list_of(v.get(1)) {
        let Some(r) = ref_of(Some(item)) else { continue };
        match face_triangles(ctx, r) {
            None => skip(ctx, "tessellated item not read"),
            Some(tris) => {
                if !tris.is_empty() {
                    faces.push(TessFace { id: r, triangles: tris });
                }
            }
        }
    }
    Some(faces)
}

/// A polyline's points in millimetres (x, y, z flattened) from a list of CARTESIAN_POINT references, or None when one
/// of them is not a point.
fn polyline_of_points(ctx: &TessCtx, refs: &[Arg]) -> Option<Vec<f64>> {
    let mut out = Vec::new();
    for r in refs {
        let p = match r {
            Arg::Ref(x) => ctx.ents.get(*x).copied(),
            _ => None,
        };
        let xyz = match p {
            Some(p) if is(p.ty, "CARTESIAN_POINT") => tuple_of(values_of(p.args).get(1)),
            _ => None,
        }?;
        out.extend(xyz.iter().map(|c| c * ctx.scale));
    }
    Some(out)
}

/// The polylines an entity draws, in millimetres (each as x, y, z triples flattened), or none when it draws none the
/// reader knows: a TESSELLATED_CURVE_SET, a POLYLINE, or a set or occurrence holding those, followed to a depth of 4.
/// A complex instance is read as its entities, each followed the same way.
pub fn lines_of(ctx: &mut TessCtx, id: f64, depth: u32) -> Vec<Vec<f64>> {
    let mut budget = Budget { left: 8 * ctx.ents.len() as i64 + 1024 };
    lines_of_id(ctx, id, depth, &mut budget)
}

/// One call's visits left (linesOf's budget).
struct Budget {
    left: i64,
}

fn lines_of_id(ctx: &mut TessCtx, id: f64, depth: u32, budget: &mut Budget) -> Vec<Vec<f64>> {
    match ctx.ents.get(id).copied() {
        Some(e) => lines_of_statement(ctx, e, depth, budget),
        None => Vec::new(),
    }
}

fn lines_of_statement<'t>(ctx: &mut TessCtx<'_, 't>, e: Stmt<'t>, depth: u32, budget: &mut Budget) -> Vec<Vec<f64>> {
    if depth > 4 {
        return Vec::new();
    }
    if budget.left <= 0 {
        if budget.left == 0 {
            skip(ctx, "tessellated lines past the visit cap");
        }
        budget.left = -1;
        return Vec::new();
    }
    budget.left -= 1;
    if e.ty.is_empty() {
        let mut out = Vec::new();
        for sub in subs_of(e.args) {
            out.extend(lines_of_statement(ctx, sub, depth + 1, budget));
        }
        return out;
    }
    let v = values_of(e.args);
    if is(e.ty, "TESSELLATED_CURVE_SET") {
        let Some(pts) = ref_of(v.get(1)).and_then(|r| points_of(ctx, r)) else {
            skip(ctx, "tessellated curve with no coordinates");
            return Vec::new();
        };
        let mut out = Vec::new();
        for run in int_lists(v.get(2)) {
            let mut flat: Vec<f64> = Vec::new();
            for i in run {
                match js::index_of(i - 1.0, pts.len()) {
                    Some(k) => flat.extend_from_slice(&pts[k]),
                    None => skip(ctx, "tessellated curve point out of range"),
                }
            }
            if flat.len() >= 6 {
                out.push(flat);
            }
        }
        return out;
    }
    if is(e.ty, "POLYLINE") {
        let Some(flat) = polyline_of_points(ctx, list_of(v.get(1))) else {
            skip(ctx, "polyline with a point it can't read");
            return Vec::new();
        };
        return if flat.len() >= 6 { vec![flat] } else { Vec::new() };
    }
    if !in_set(e.ty, &LINE_HOLDERS) {
        return Vec::new();
    }
    // a set holds its items as a list (the first list of its arguments); an occurrence holds its item after its styles
    let kids: Vec<Option<f64>> = if is(e.ty, "TESSELLATED_GEOMETRIC_SET") || is(e.ty, "GEOMETRIC_SET") || is(e.ty, "GEOMETRIC_CURVE_SET") {
        list_of(v.iter().find(|x| matches!(x, Arg::List(_)))).iter().map(|k| ref_of(Some(k))).collect()
    } else {
        vec![ref_of(v.get(2))]
    };
    let mut out = Vec::new();
    for r in kids.into_iter().flatten() {
        out.extend(lines_of_id(ctx, r, depth + 1, budget));
    }
    out
}

/// The entities of a complex instance's text (`A(...) B(...)`), each as a statement at depth 0 (strings skipped) (subsOf).
pub fn subs_of(args: &[u8]) -> Vec<Stmt<'_>> {
    let n = args.len();
    let mut out = Vec::new();
    let mut depth: i64 = 0;
    let mut ty: &[u8] = &[];
    let mut start = 0usize;
    let mut k = 0usize;
    while k < n {
        let c = args[k];
        if c == b'\'' {
            k += 1;
            while k < n {
                if args[k] != b'\'' {
                    k += 1;
                } else if k + 1 < n && args[k + 1] == b'\'' {
                    k += 2;
                } else {
                    break;
                }
            }
            k += 1;
            continue;
        }
        if c == b'(' {
            if depth == 0 {
                ty = type_before(args, k);
                start = k + 1;
            }
            depth += 1;
        } else if c == b')' {
            depth -= 1;
            if depth == 0 && !ty.is_empty() {
                out.push(Stmt { ty, args: &args[start.min(k)..k] });
                ty = &[];
            }
        }
        k += 1;
    }
    out
}

/// The type a "(" at `k` follows: the last `[A-Z][A-Z0-9_]*` before it, within the 48 characters before it, with
/// whitespace between (/([A-Z][A-Z0-9_]*)\s*$/ on the window before `k`); empty when there is none.
fn type_before(args: &[u8], k: usize) -> &[u8] {
    let w = &args[k.saturating_sub(48)..k];
    let mut e = w.len();
    while e > 0 && js::is_space(w[e - 1] as char) {
        e -= 1;
    }
    let mut r = e;
    while r > 0 && (w[r - 1].is_ascii_uppercase() || w[r - 1].is_ascii_digit() || w[r - 1] == b'_') {
        r -= 1;
    }
    match w[r..e].iter().position(|b| b.is_ascii_uppercase()) {
        Some(x) => &w[r + x..e],
        None => &[],
    }
}

/// A placement applied to triangles (nine numbers each): every corner goes to r times it plus t (placedTriangles).
/// `r` is the rotation (nine numbers, row by row) and `t` the translation (three).
pub fn placed_triangles(tris: &[[f64; 9]], r: &[f64], t: &[f64]) -> Vec<[f64; 9]> {
    tris.iter()
        .map(|tri| {
            let mut out = [0.0f64; 9];
            let mut o = 0;
            for c in 0..3 {
                let x = tri[3 * c];
                let y = tri[3 * c + 1];
                let z = tri[3 * c + 2];
                for i in 0..3 {
                    out[o] = at_or_nan(r, 3 * i) * x + at_or_nan(r, 3 * i + 1) * y + at_or_nan(r, 3 * i + 2) * z + at_or_nan(t, i);
                    o += 1;
                }
            }
            out
        })
        .collect()
}

/// A polyline's points with a placement applied, in the same flat x, y, z form (placedLine).
pub fn placed_line(line: &[f64], r: &[f64], t: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(line.len());
    let mut k = 0;
    while k + 2 < line.len() {
        let (x, y, z) = (line[k], line[k + 1], line[k + 2]);
        for i in 0..3 {
            out.push(at_or_nan(r, 3 * i) * x + at_or_nan(r, 3 * i + 1) * y + at_or_nan(r, 3 * i + 2) * z + at_or_nan(t, i));
        }
        k += 3;
    }
    out
}

/// `a[i]` read as a number: NaN where JavaScript gives undefined (and so does arithmetic with it).
fn at_or_nan(a: &[f64], i: usize) -> f64 {
    a.get(i).copied().unwrap_or(f64::NAN)
}

/// An argument value as JavaScript sees it: a number, a string, null, `{ ref }`, `{ enum }` or an array.
pub fn arg_value(a: &Arg) -> Value {
    match a {
        Arg::Num(n) => Value::Num(*n),
        Arg::Str(s) => Value::Str(js::latin1(s)),
        Arg::Null => Value::Null,
        Arg::Ref(r) => Value::Obj(Obj::new().set("ref", *r).0),
        Arg::Enum(e) => Value::Obj(Obj::new().set("enum", e.as_str()).0),
        Arg::List(l) => Value::Arr(l.iter().map(arg_value).collect()),
    }
}
