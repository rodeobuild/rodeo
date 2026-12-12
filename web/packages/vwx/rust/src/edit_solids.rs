//! edit.ts's 3D and list helpers, step for step (the same sums and products, in the same order): packStr, spliced,
//! placementIn3D, faceNormal, cornerUvs, insideLoop, boxSize, centreOf, onTriangles, insideRing. Probe operations 875 to 884
//! (src/vwxEditWasm.check.ts compares each with edit.ts to the bit).
//!
//! A JavaScript array read past its end is undefined: where a list is short, its missing numbers are read as NaN (the
//! arithmetic gives the same as undefined's), and a comparison with NaN is false, as with undefined. Where the TypeScript
//! would compare an undefined with `===` (cornerUvs), the list's missing item is kept apart (see `ne`).

use crate::dview;
use crate::edit_sweep::{cross3, dot3, len3, mitre_of, path_frames, sub3, V3};
use crate::types::{number_list, Affine, Pt};
use rodeo_format::js;
use rodeo_format::Value;

/// Item k of a list that may come packed (a plain number[] crosses as Nums, where `at` reads nothing) as an optional number:
/// None where the list is short or the item is null or undefined.
fn item_opt(v: &Value, k: usize) -> Option<f64> {
    match v {
        Value::Nums(n) => n.get(k).copied(),
        _ => crate::types::opt_num(v.at(k)),
    }
}

/// A box [x0, y0, x1, y1] from a list, or None for null (undefined) as edit.ts has it.
fn box4(v: &Value) -> Option<[f64; 4]> {
    match v {
        Value::Null | Value::Undefined => None,
        _ => {
            let n = number_list(v);
            Some([nan_at(&n, 0), nan_at(&n, 1), nan_at(&n, 2), nan_at(&n, 3)])
        }
    }
}

/// A list item read as a number: undefined (past the end) is NaN, as the arithmetic reads it.
fn nan_at(list: &[f64], i: isize) -> f64 {
    if i < 0 {
        return f64::NAN;
    }
    list.get(i as usize).copied().unwrap_or(f64::NAN)
}

/// packStr(s): the text's UTF-16 units, little-endian, after a u32 of their byte count (edit.ts's packStr).
pub fn pack_str(s: &str) -> Vec<u8> {
    let units: Vec<u16> = s.encode_utf16().collect();
    let mut out = Vec::with_capacity(4 + 2 * units.len());
    out.extend_from_slice(&((2 * units.len()) as u32).to_le_bytes());
    for u in units {
        out.extend_from_slice(&u.to_le_bytes());
    }
    out
}

/// spliced(list, start, count, items): `list` with the `count` items from `start` replaced by `items` (list.slice(0,
/// start).concat(items, list.slice(start + count))).
pub fn spliced(list: &[f64], start: f64, count: f64, items: &[f64]) -> Vec<f64> {
    let mut out = js::slice(list, 0.0, start);
    out.extend_from_slice(items);
    out.extend(js::slice(list, start + count, f64::INFINITY));
    out
}

/// placementIn3D(d, at): the height a symbol instance's or plug-in's 4 × 3 matrix at `at` raises what it holds by, when
/// it neither tilts nor stretches it (0 for none), else null (None). `at` is a whole, non-negative offset.
pub fn placement_in_3d(d: &[u8], at: usize) -> Result<Option<f64>, String> {
    if d.len() < at + 96 {
        return Ok(Some(0.0));
    }
    let m = |row: usize, col: usize| dview::f64(d, at + 24 * row + 8 * col);
    let (m02, m12, m20, m21, m22) = (m(0, 2)?, m(1, 2)?, m(2, 0)?, m(2, 1)?, m(2, 2)?);
    let flat = [m02, m12, m20, m21, m22 - 1.0].iter().all(|v| v.abs() <= 1e-12);
    let dz = m(3, 2)?;
    Ok(if flat && dz.is_finite() {
        Some(if dz.abs() <= 1e-12 { 0.0 } else { dz })
    } else {
        None
    })
}

/// faceNormal(corners): a face's unit normal (Newell's method), [0, 0, 1] for one with no area. `corners` are x, y, z
/// triples; a count that is not whole triples is the TypeScript's fractional walk, which the module leaves to it.
pub fn face_normal(corners: &[f64]) -> Option<[f64; 3]> {
    if corners.len() % 3 != 0 {
        return None;
    }
    let n = corners.len() / 3;
    let mut nrm = [0.0f64; 3];
    for i in 0..n {
        let a = 3 * i;
        let b = 3 * ((i + 1) % n);
        nrm[0] += (corners[a + 1] - corners[b + 1]) * (corners[a + 2] + corners[b + 2]);
        nrm[1] += (corners[a + 2] - corners[b + 2]) * (corners[a] + corners[b]);
        nrm[2] += (corners[a] - corners[b]) * (corners[a + 1] + corners[b + 1]);
    }
    let len = js::hypot3(nrm[0], nrm[1], nrm[2]);
    Some(if len > 0.0 { [nrm[0] / len, nrm[1] / len, nrm[2] / len] } else { [0.0, 0.0, 1.0] })
}

/// `a !== b` on a list item that may be missing (undefined): a missing item is never equal to a number.
fn ne(a: f64, b: Option<f64>) -> bool {
    match b {
        None => true,
        Some(b) => a != b,
    }
}

/// cornerUvs(face, uvs, piece): (u, v) at each of `piece`'s corners, each one of `face`'s, whose (u, v) are `uvs` (0 for a
/// corner that has none). A corner matched by no face's corner takes the last face's index, as the TypeScript's search runs
/// off the end.
pub fn corner_uvs(face: &[f64], uvs: &[f64], piece: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(2 * piece.len() / 3 + 2);
    let mut i = 0;
    while i < piece.len() {
        let mut k = 0;
        while k < face.len() && (ne(face[k], piece.get(i).copied()) || ne(face[k + 1], piece.get(i + 1).copied()) || ne(face[k + 2], piece.get(i + 2).copied())) {
            k += 3;
        }
        let at = (2 * k) / 3;
        out.push(js::at(uvs, at as f64).unwrap_or(0.0));
        out.push(js::at(uvs, (at + 1) as f64).unwrap_or(0.0));
        i += 3;
    }
    out
}

/// insideLoop(p, loop): whether the point p = [u, z] is inside the loop of (u, z) pairs, by the even-odd rule.
pub fn inside_loop(p: &[f64], loop_: &[f64]) -> bool {
    let len = loop_.len() as isize;
    let mut inside = false;
    let mut i: isize = 0;
    let mut j: isize = len - 2;
    let (p0, p1) = (nan_at(p, 0), nan_at(p, 1));
    while i < len {
        let (xi, yi) = (nan_at(loop_, i), nan_at(loop_, i + 1));
        let (xj, yj) = (nan_at(loop_, j), nan_at(loop_, j + 1));
        if (yi > p1) != (yj > p1) && p0 < ((xj - xi) * (p1 - yi)) / (yj - yi) + xi {
            inside = !inside;
        }
        j = i;
        i += 2;
    }
    inside
}

/// boxSize(tris): the diagonal of the box round a list of triangles' corners (a flat list of numbers).
pub fn box_size(tris: &[f64]) -> f64 {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (i, &t) in tris.iter().enumerate() {
        lo[i % 3] = js::min(lo[i % 3], t);
        hi[i % 3] = js::max(hi[i % 3], t);
    }
    js::hypot3(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
}

/// centreOf(corners): the average of a face's corners (x y z triples, a flat list).
pub fn centre_of(corners: &[f64]) -> [f64; 3] {
    let n = corners.len() as f64 / 3.0;
    let mut c = [0.0f64; 3];
    for (i, &v) in corners.iter().enumerate() {
        c[i % 3] += v / n;
    }
    c
}

/// onTriangles(p, tris, eps): whether the point p lies on one of the triangles, within eps.
pub fn on_triangles(p: &[f64], tris: &[f64], eps: f64) -> bool {
    let p: V3 = [nan_at(p, 0), nan_at(p, 1), nan_at(p, 2)];
    let mut i = 0usize;
    while i + 8 < tris.len() {
        let a: V3 = [tris[i], tris[i + 1], tris[i + 2]];
        let b: V3 = [tris[i + 3], tris[i + 4], tris[i + 5]];
        let c: V3 = [tris[i + 6], tris[i + 7], tris[i + 8]];
        let n = cross3(sub3(b, a), sub3(c, a));
        let len = len3(n);
        if !(len > 0.0) || dot3(sub3(p, a), n).abs() > eps * len {
            i += 9;
            continue;
        }
        let edges = [(a, b), (b, c), (c, a)];
        let inside = edges.iter().all(|&(s, e)| dot3(cross3(sub3(e, s), sub3(p, s)), n) >= -eps * len * js::hypot3(sub3(e, s)[0], sub3(e, s)[1], sub3(e, s)[2]));
        if inside {
            return true;
        }
        i += 9;
    }
    false
}

/// insideRing(x, y, ring, tol): whether (x, y) is inside the flat ring of [x, y] points, or within `tol` of its edge.
pub fn inside_ring(x: f64, y: f64, ring: &[[f64; 2]], tol: f64) -> bool {
    let mut inside = false;
    let n = ring.len();
    let mut j: usize = n.wrapping_sub(1);
    let mut i = 0usize;
    while i < n {
        let [xi, yi] = ring[i];
        let [xj, yj] = if j < n { ring[j] } else { [f64::NAN, f64::NAN] };
        let dx = xi - xj;
        let dy = yi - yj;
        let den = dx * dx + dy * dy;
        let den = if den == 0.0 || den.is_nan() { 1.0 } else { den };
        let t = js::max(0.0, js::min(1.0, ((x - xj) * dx + (y - yj) * dy) / den));
        if js::hypot2(x - xj - t * dx, y - yj - t * dy) <= tol {
            return true;
        }
        if (yi > y) != (yj > y) && x < xj + ((y - yj) * dx) / dy {
            inside = !inside;
        }
        j = i;
        i += 1;
    }
    inside
}

/// The probe operations 875 to 884, one input array whose items are the helper's arguments in order.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let nums = |i: usize| -> Vec<f64> { number_list(arg(i)) };
    let out = match op {
        875 => match arg(0) {
            Value::Str(s) => Value::Bytes(pack_str(s)),
            _ => return Err("packStr: the text is not a string".into()),
        },
        876 => Value::Nums(spliced(&nums(0), crate::types::num(arg(1)), crate::types::num(arg(2)), &nums(3))),
        877 => {
            let at = whole_offset(arg(1))?;
            let d = arg(0).as_bytes().ok_or("placementIn3D: the record is not bytes")?;
            match placement_in_3d(d, at)? {
                Some(v) => Value::Num(v),
                None => Value::Null,
            }
        }
        878 => match face_normal(&nums(0)) {
            Some(n) => Value::Nums(n.to_vec()),
            None => return Err(rodeo_format::wasm::to_typescript("faceNormal of corners that are not whole triples")),
        },
        879 => Value::Nums(corner_uvs(&nums(0), &nums(1), &nums(2))),
        880 => Value::Bool(inside_loop(&nums(0), &nums(1))),
        881 => Value::Num(box_size(&nums(0))),
        882 => Value::Nums(centre_of(&nums(0)).to_vec()),
        883 => Value::Bool(on_triangles(&nums(0), &nums(1), crate::types::num(arg(2)))),
        884 => {
            let ring: Vec<[f64; 2]> = match arg(2) {
                Value::Arr(items) => items.iter().map(|p| {
                    let v = number_list(p);
                    [nan_at(&v, 0), nan_at(&v, 1)]
                }).collect(),
                _ => return Err("insideRing: the ring is not a list".into()),
            };
            Value::Bool(inside_ring(crate::types::num(arg(0)), crate::types::num(arg(1)), &ring, crate::types::num(arg(3))))
        }
        885 => Value::Nums(segmented(&nums(0), crate::types::truthy(arg(1)), crate::types::num(arg(2)), &nums(3))),
        886 => match inset_ring(&nums(0), crate::types::num(arg(1)))? {
            Some(r) => Value::Nums(r),
            None => Value::Null,
        },
        887 => Value::Str(to_base64(arg(0).as_bytes().ok_or("toBase64: not bytes")?)),
        888 => Value::Bytes(from_base64(arg(0).as_str().ok_or_else(|| rodeo_format::wasm::to_typescript("fromBase64: not a string"))?.as_bytes())?),
        889 => match union_box(box4(arg(0)), box4(arg(1))) {
            Some(b) => Value::Nums(b.to_vec()),
            None => Value::Null,
        },
        890 => {
            let mut d = arg(0).as_bytes().ok_or("writeGroupBox: not bytes")?.to_vec();
            write_group_box(&mut d, box4(arg(1)))?;
            Value::Bytes(d)
        }
        891 => {
            let get: [Option<f64>; 6] = std::array::from_fn(|k| item_opt(arg(0), k));
            let pts = camera_points_through(&get, &crate::types::Affine::from_value(arg(1)), crate::types::num(arg(2)));
            Value::Arr(pts.into_iter().map(|(k, v)| Value::Arr(vec![Value::Str(k), Value::Num(v)])).collect())
        }
        892 => {
            let parent = match arg(0) {
                Value::Null | Value::Undefined => None,
                v => Some((crate::types::num(v), arg(1).as_bytes().unwrap_or(&[]))),
            };
            Value::Str(format_list(parent))
        }
        893 => Value::Str(type_label(crate::types::num(arg(0)))),
        894 => {
            let list: Vec<(Vec<u8>, f64)> = crate::types::items(arg(0))
                .iter()
                .map(|e| Ok((e.at(0).as_bytes().ok_or("readTree: not bytes")?.to_vec(), crate::types::num(e.at(1)))))
                .collect::<Result<_, String>>()?;
            let (recs, parents) = read_tree(&list, crate::types::num(arg(1)))?;
            Value::Arr(vec![Value::Arr(recs.into_iter().map(Value::Bytes).collect()), Value::Nums(parents)])
        }
        895 => Value::Bytes(locus3d_record(crate::types::num(arg(0)), crate::types::num(arg(1)), crate::types::num(arg(2)), crate::types::num(arg(3)))?),
        896 => Value::Bytes(poly3d_record(
            arg(0).as_bytes().ok_or("poly3dRecord: head not bytes")?,
            &nums(1),
            crate::types::num(arg(2)),
            arg(3).as_bytes().ok_or("poly3dRecord: like not bytes")?,
            crate::types::truthy(arg(4)),
        )?),
        897 => Value::Nums(own_direction(arg(0).as_bytes().ok_or("ownDirection: not bytes")?, &nums(1))?),
        898 => Value::Num(visibility_code(arg(0).as_str().ok_or("visibilityCode: not a string")?)?),
        899 => {
            let path: Vec<[f64; 3]> = nums(0).chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect();
            match helix_points(&path, crate::types::truthy(arg(1)), crate::types::num(arg(2)), crate::types::num(arg(3)), crate::types::num(arg(4)), crate::types::num(arg(5)), crate::types::truthy(arg(6))) {
                Helix::Points(p) => Value::Nums(p),
                Helix::Message(m) => Value::Str(m.to_string()),
            }
        }
        900 => match half_space_box(&nums(0), crate::types::truthy(arg(1)), &nums(2)) {
            Ok(v) => Value::Nums(v),
            Err(m) => Value::Str(m),
        },
        901 => {
            let mut d = arg(0).as_bytes().ok_or("setViewportListName: not bytes")?.to_vec();
            set_viewport_list_name(&mut d, crate::types::num(arg(1)), crate::types::num(arg(2)))?;
            Value::Bytes(d)
        }
        902 => Value::Str(format_signature(arg(0).as_bytes().ok_or("formatSignature: not bytes")?)?),
        903 | 904 => {
            let texts: Vec<String> = crate::types::items(arg(0)).iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| rodeo_format::wasm::to_typescript("a clipboard record that is not text"))).collect::<Result<_, String>>()?;
            let refs: Vec<&[u8]> = texts.iter().map(|t| t.as_bytes()).collect();
            if op == 903 {
                let held = may_hold(&refs)?;
                Value::Arr(held.into_iter().map(Value::Bytes).collect())
            } else {
                let held = may_hold(&refs)?;
                let parts: Vec<&[u8]> = held.iter().map(|h| h.as_slice()).collect();
                Value::Bool(crate::held::any_held(&parts)?)
            }
        }
        905 => {
            let (recs, parents) = template_of(arg(0))?;
            Value::Arr(vec![Value::Arr(recs.into_iter().map(Value::Bytes).collect()), Value::Nums(parents)])
        }
        906 => match profile_ring_of(crate::types::num(arg(0)), arg(1).as_bytes().ok_or("profileRingOf: not bytes")?, owner_of(arg(2))?)? {
            Some(r) => Value::Nums(r),
            None => Value::Null,
        },
        907 => Value::Nums(corners_of(crate::types::num(arg(0)), arg(1).as_bytes().ok_or("cornersOf: not bytes")?)?),
        908 => Value::Bool(extrudable(crate::types::num(arg(0)), arg(1).as_bytes().ok_or("extrudable: not bytes")?)?),
        909 => match path_points_of(crate::types::num(arg(0)), arg(1).as_bytes().ok_or("pathPointsOf: not bytes")?, crate::types::num(arg(2)), owner_of(arg(3))?)? {
            Some((p, closed)) => Value::Arr(vec![Value::Nums(p), Value::Bool(closed)]),
            None => Value::Null,
        },
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}

/// An offset the TypeScript computes as a whole, non-negative number; anything else is the TypeScript's to read.
fn whole_offset(v: &Value) -> Result<usize, String> {
    let n = crate::types::num(v);
    if n >= 0.0 && n.fract() == 0.0 && n <= 9.0e15 {
        Ok(n as usize)
    } else {
        Err(rodeo_format::wasm::to_typescript("an offset that is not a whole number"))
    }
}

/// segmented(points, closed, length, corners): a flattened outline in pieces about `length` long (edit.ts's segmented).
/// `points` are x, y, z triples and `corners` x, y pairs, both flat.
pub fn segmented(points: &[f64], closed: bool, length: f64, corners: &[f64]) -> Vec<f64> {
    let n = points.len() / 3;
    let pt = |i: usize| [points[3 * i], points[3 * i + 1], points[3 * i + 2]];
    let is_corner = |q: [f64; 3]| corners.chunks_exact(2).any(|c| js::hypot(&[c[0] - q[0], c[1] - q[1]]) <= 1e-6);
    if n == 0 {
        return Vec::new();
    }
    let mut kept: Vec<usize> = vec![0];
    let mut run = 0.0f64;
    for i in 1..n {
        let (a, b) = (pt(i - 1), pt(i));
        run += js::hypot(&[b[0] - a[0], b[1] - a[1]]);
        if run >= length || is_corner(pt(i)) || (!closed && i == n - 1) {
            kept.push(i);
            run = 0.0;
        }
    }
    let least = if closed { 3 } else { 2 };
    let picked: Vec<usize> = if kept.len() >= least { kept } else { (0..n).collect() };
    picked.iter().flat_map(|&i| pt(i)).collect()
}

/// insetRing(ring, d): a counter-clockwise ring (flat x, y pairs) with each side moved d inward, its corners mitred; None
/// where a side turns round or the ring crosses itself (edit.ts's insetRing).
pub fn inset_ring(ring: &[f64], d: f64) -> Result<Option<Vec<f64>>, String> {
    if ring.len() % 2 != 0 {
        return Err(rodeo_format::wasm::to_typescript("a ring of an odd count of numbers"));
    }
    let n = ring.len() / 2;
    if n == 0 {
        return Ok(Some(Vec::new()));
    }
    let x = |i: usize| ring[2 * (i % n)];
    let y = |i: usize| ring[2 * (i % n) + 1];
    let normals: Vec<[f64; 2]> = (0..n)
        .map(|i| {
            let (dx, dy) = (x(i + 1) - x(i), y(i + 1) - y(i));
            let len = js::hypot(&[dx, dy]);
            [-dy / len, dx / len]
        })
        .collect();
    let mut out: Vec<f64> = Vec::with_capacity(2 * n);
    for i in 0..n {
        let (a, b) = (normals[(i + n - 1) % n], normals[i]);
        let k = 1.0 + a[0] * b[0] + a[1] * b[1];
        if k < 1e-9 {
            return Ok(None);
        }
        out.push(x(i) + (d * (a[0] + b[0])) / k);
        out.push(y(i) + (d * (a[1] + b[1])) / k);
    }
    let ox = |i: usize| out[2 * (i % n)];
    let oy = |i: usize| out[2 * (i % n) + 1];
    for i in 0..n {
        if (ox(i + 1) - ox(i)) * (x(i + 1) - x(i)) + (oy(i + 1) - oy(i)) * (y(i + 1) - y(i)) <= 0.0 {
            return Ok(None);
        }
    }
    let cross = |ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64| (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    for i in 0..n {
        for j in i + 2..n {
            if i == 0 && j == n - 1 {
                continue;
            }
            let (p, q, r, s) = (i, i + 1, j, j + 1);
            let d1 = cross(ox(r), oy(r), ox(s), oy(s), ox(p), oy(p));
            let d2 = cross(ox(r), oy(r), ox(s), oy(s), ox(q), oy(q));
            let d3 = cross(ox(p), oy(p), ox(q), oy(q), ox(r), oy(r));
            let d4 = cross(ox(p), oy(p), ox(q), oy(q), ox(s), oy(s));
            if d1 * d2 < 0.0 && d3 * d4 < 0.0 {
                return Ok(None);
            }
        }
    }
    Ok(Some(out))
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// toBase64(d): btoa over the bytes (edit.ts's toBase64): standard alphabet, padded.
pub fn to_base64(d: &[u8]) -> String {
    let mut out = String::with_capacity(4 * d.len().div_ceil(3));
    for c in d.chunks(3) {
        let b = [c[0], *c.get(1).unwrap_or(&0), *c.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}

/// fromBase64(s): atob's forgiving decode (whitespace dropped, padding optional, anything else a failure), as edit.ts's
/// fromBase64 reads it; a failure is the clipboard's damage message.
pub fn from_base64(s: &[u8]) -> Result<Vec<u8>, String> {
    let damaged = || "clipboard data is damaged".to_string();
    let mut v: Vec<u8> = s.iter().copied().filter(|&c| !matches!(c, b'\t' | b'\n' | 0x0c | b'\r' | b' ')).collect();
    if v.len() % 4 == 0 {
        if v.ends_with(b"==") {
            v.truncate(v.len() - 2);
        } else if v.ends_with(b"=") {
            v.pop();
        }
    }
    if v.len() % 4 == 1 {
        return Err(damaged());
    }
    let mut out = Vec::with_capacity(v.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for &c in &v {
        let val = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err(damaged()),
        } as u32;
        acc = ((acc << 6) | val) & 0x00ff_ffff;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Ok(out)
}

/// unionBox(a, b) on boxes [x0, y0, x1, y1] (edit.ts's unionBox): a missing box is the other one.
pub fn union_box(a: Option<[f64; 4]>, b: Option<[f64; 4]>) -> Option<[f64; 4]> {
    match (a, b) {
        (None, b) => b,
        (a, None) => a,
        (Some(a), Some(b)) => Some([js::min(a[0], b[0]), js::min(a[1], b[1]), js::max(a[2], b[2]), js::max(a[3], b[3])]),
    }
}

/// writeGroupBox(d, box): a group's cached bounds at +0x68 and its 3D box at +0x9c (edit.ts's writeGroupBox).
pub fn write_group_box(d: &mut [u8], bx: Option<[f64; 4]>) -> Result<(), String> {
    let want = match bx {
        Some(b) => [b[3], b[0], b[1], b[2]],
        None => [-f64::MAX, f64::MAX, f64::MAX, -f64::MAX],
    };
    for (i, v) in want.iter().enumerate() {
        dview::set_f64(d, 0x68 + 8 * i, *v)?;
    }
    if let Some(b) = bx {
        if dview::f64(d, 0x9c)?.abs() < 1e300 {
            dview::set_f64(d, 0x9c, b[2])?;
            dview::set_f64(d, 0xa4, b[3])?;
            dview::set_f64(d, 0xb4, b[0])?;
            dview::set_f64(d, 0xbc, b[1])?;
        }
    }
    Ok(())
}

/// cameraPointsThrough(get, m, dz): the camera's and look-to points' entries, `get` giving each of the six values (x, y,
/// z for the camera then for the look-to point) or None, through m in plan and raised by dz. Entries in edit.ts's order.
pub fn camera_points_through(get: &[Option<f64>; 6], m: &Affine, dz: f64) -> Vec<(String, f64)> {
    let mut out = Vec::new();
    for (k, point) in ["__Point3DCamera", "__Point3DLookTo"].iter().enumerate() {
        let (x, y, z) = (get[3 * k], get[3 * k + 1], get[3 * k + 2]);
        if let (Some(x), Some(y)) = (x, y) {
            let q = crate::affine::apply_affine(m, Pt { x, y });
            out.push((format!("{point}X"), q.x));
            out.push((format!("{point}Y"), q.y));
        }
        if let Some(z) = z {
            if dz != 0.0 {
                out.push((format!("{point}Z"), z + dz));
            }
        }
    }
    out
}

/// formatList(r): the kind of list a record format sits in, from its parent's type and first 0x54 bytes (edit.ts).
pub fn format_list(parent: Option<(f64, &[u8])>) -> String {
    match parent {
        None => String::new(),
        Some((76.0, data)) if data.len() >= 0x54 => {
            let tag: String = data[0x50..0x54].iter().map(|&b| b as char).collect();
            format!("76 {tag}")
        }
        Some((t, _)) => js::num_to_string(t),
    }
}

/// typeLabel(type): the name of an object type, or "type-N" (edit.ts's typeLabel).
pub fn type_label(t: f64) -> String {
    let name = match t {
        2.0 => "line",
        3.0 => "rectangle",
        5.0 => "polygon",
        6.0 => "arc",
        10.0 => "text",
        11.0 => "group",
        13.0 => "rounded rectangle",
        14.0 => "image",
        15.0 => "symbol",
        9.0 => "3D locus",
        17.0 => "locus",
        21.0 => "polyline",
        24.0 => "extrude",
        25.0 => "3D polygon",
        34.0 => "sweep",
        38.0 => "multiple extrude",
        40.0 => "mesh",
        63.0 => "dimension",
        68.0 => "wall",
        71.0 => "slab",
        81.0 => "light",
        84.0 => "solid",
        86.0 => "plug-in",
        113.0 => "generic solid",
        114.0 => "3D body",
        122.0 => "viewport",
        18.0 => "worksheet",
        _ => return format!("type-{}", js::num_to_string(t)),
    };
    name.to_string()
}

/// readTree(list, root): records in pre-order as (bytes, parent) pairs, the first of type `root` (edit.ts's readTree).
pub fn read_tree(list: &[(Vec<u8>, f64)], root: f64) -> Result<(Vec<Vec<u8>>, Vec<f64>), String> {
    let damaged = || "texture data is damaged".to_string();
    if list.is_empty() {
        return Err(damaged());
    }
    let mut recs: Vec<Vec<u8>> = Vec::with_capacity(list.len());
    let mut parents: Vec<f64> = Vec::with_capacity(list.len());
    let mut stack: Vec<usize> = Vec::new();
    for (i, (d, parent)) in list.iter().enumerate() {
        let root_slot = *parent == -1.0;
        if d.len() < 0x50 || dview::u64(d, 0)? != d.len() as u64 || (i == 0) != root_slot {
            return Err(damaged());
        }
        while let Some(&top) = stack.last() {
            if top as f64 == *parent {
                break;
            }
            stack.pop();
        }
        if i > 0 && stack.is_empty() {
            return Err(damaged());
        }
        stack.push(i);
        recs.push(d.clone());
        parents.push(*parent);
    }
    if recs[0][0x19] as f64 != root {
        return Err(damaged());
    }
    Ok((recs, parents))
}

/// locus3dRecord(x, y, z, cls): a new 3D locus record (edit.ts's locus3dRecord).
pub fn locus3d_record(x: f64, y: f64, z: f64, cls: f64) -> Result<Vec<u8>, String> {
    const LEN: usize = 0x66 + 24;
    let mut d = vec![0u8; LEN];
    dview::set_u64(&mut d, 0, LEN as u64)?;
    d[0x19] = 9;
    d[0x1f] = 0x40;
    dview::set_u32(&mut d, 0x20, js::to_uint32(cls))?;
    d[0x38] = 1;
    d[0x50..0x65].copy_from_slice(&[2, 0, 0, 0, 2, 0, 1, 1, 0, 1, 1, 1, 0, 1, 0x64, 0x64, 0, 0, 0, 0, 1]);
    for (k, v) in [x, y, z].into_iter().enumerate() {
        dview::set_f64(&mut d, LEN - 24 + 8 * k, v)?;
    }
    Ok(d)
}

/// poly3dRecord(head, face, like, closed): a 3D polygon round `face` (flat x, y, z triples), with `head`'s bytes first and
/// the class and attribute bytes of `like` (edit.ts's poly3dRecord).
pub fn poly3d_record(head: &[u8], face: &[f64], like_class: f64, like_data: &[u8], closed: bool) -> Result<Vec<u8>, String> {
    if face.len() % 3 != 0 {
        return Err(rodeo_format::wasm::to_typescript("a 3D polygon of corners that are not whole triples"));
    }
    let n = face.len() / 3;
    let mut d = vec![0u8; 0xd2 + 24 * n];
    if head.len() > d.len() {
        return Err("offset is out of bounds".into());
    }
    d[..head.len()].copy_from_slice(head);
    dview::set_u64(&mut d, 0, (0xd2 + 24 * n) as u64)?;
    dview::set_u64(&mut d, 0x10, 0)?;
    dview::set_u16(&mut d, 0x1a, 0)?;
    dview::set_u32(&mut d, 0x20, js::to_uint32(like_class))?;
    if like_data.len() >= 0x68 {
        dview::set_u16(&mut d, 0x24, dview::u16(like_data, 0x24)?)?;
        d[0x50..0x68].copy_from_slice(&like_data[0x50..0x68]);
    }
    d[0x8d] = u8::from(closed);
    dview::set_u16(&mut d, 0xd0, js::to_uint32(n as f64) as u16)?;
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for i in 0..n {
        for k in 0..3 {
            let v = face[3 * i + k];
            dview::set_f64(&mut d, 0xd2 + 24 * i + 8 * k, v)?;
            lo[k] = js::min(lo[k], v);
            hi[k] = js::max(hi[k], v);
        }
    }
    if d[0x19] != 9 {
        dview::set_f64(&mut d, 0x68, hi[1])?;
        dview::set_f64(&mut d, 0x70, lo[0])?;
        dview::set_f64(&mut d, 0x78, lo[1])?;
        dview::set_f64(&mut d, 0x80, hi[0])?;
    }
    for (i, v) in hi.iter().chain(lo.iter()).enumerate() {
        dview::set_f64(&mut d, 0x9c + 8 * i, *v)?;
    }
    Ok(d)
}

/// ownDirection(d, dir): a light's direction in a plug-in object's own frame (edit.ts's ownDirection).
pub fn own_direction(d: &[u8], dir: &[f64]) -> Result<Vec<f64>, String> {
    if !(dir.len() == 3 && dir.iter().all(|v| v.is_finite()) && js::hypot(dir) > 0.0) {
        return Err("a light's direction is three numbers, not all 0".into());
    }
    if d.len() < 0xf0 + 72 {
        return Ok(dir.to_vec());
    }
    let mut m = [0.0f64; 9];
    for (i, v) in m.iter_mut().enumerate() {
        *v = dview::f64(d, 0xf0 + 8 * i)?;
    }
    let [a, b, c, e, f, g, h, i, j] = m;
    let det = a * (f * j - g * i) - b * (e * j - g * h) + c * (e * i - f * h);
    if !(det.abs() > 1e-12) {
        return Err("this object's placement can't be turned back".into());
    }
    let inv = [
        (f * j - g * i) / det,
        (c * i - b * j) / det,
        (b * g - c * f) / det,
        (g * h - e * j) / det,
        (a * j - c * h) / det,
        (c * e - a * g) / det,
        (e * i - f * h) / det,
        (b * h - a * i) / det,
        (a * f - b * e) / det,
    ];
    Ok((0..3).map(|r| inv[r] * dir[0] + inv[3 + r] * dir[1] + inv[6 + r] * dir[2]).collect())
}

/// visibilityCode(v): a visibility's stored code (edit.ts's visibilityCode over model.ts's VIS_CODE).
pub fn visibility_code(v: &str) -> Result<f64, String> {
    match v {
        "visible" => Ok(0.0),
        "hidden" => Ok(-1.0),
        "grayed" => Ok(2.0),
        _ => Err(format!("no visibility \"{v}\": it is \"visible\", \"hidden\" or \"grayed\"")),
    }
}

/// helixPoints(path, closed, turns, r0, r1, startAngle, reverse): the coil's points (flat x, y, z), or the message the
/// TypeScript returns instead (edit.ts's helixPoints).
pub enum Helix {
    Points(Vec<f64>),
    Message(&'static str),
}

pub fn helix_points(path: &[V3], closed: bool, turns: f64, r0: f64, r1: f64, start_angle: f64, reverse: bool) -> Helix {
    const HELIX_STEPS: f64 = 48.0;
    const MAX_HELIX_POINTS: f64 = 20000.0;
    let m = path.len();
    let pf = path_frames(path, closed, true);
    let segs = pf.segs;
    let (dirs, total) = (&pf.dirs, pf.total);
    let runs: Vec<f64> = (0..segs).map(|j| js::hypot(&sub3(path[(j + 1) % m], path[j]))).collect();
    let steps = (turns * HELIX_STEPS).ceil();
    let counts: Vec<f64> = runs.iter().map(|&len| js::max(1.0, ((steps * len) / total).ceil())).collect();
    if counts.iter().fold(1.0, |a, b| a + b) > MAX_HELIX_POINTS {
        return Helix::Message("that needs more than 20,000 points; try fewer turns");
    }
    let sign = if reverse { 1.0 } else { -1.0 };
    let a0 = (start_angle * std::f64::consts::PI) / 180.0;
    let mut out: Vec<f64> = Vec::new();
    for j in 0..segs {
        let d = dirs[j];
        let (right, up) = (pf.frames[j].0, pf.frames[j].1);
        let start = mitre_of(dirs, closed, j);
        let end = mitre_of(dirs, closed, (j + 1) % m);
        if !(dot3(d, start) > 0.05 && dot3(d, end) > 0.05) {
            return Helix::Message("the path turns back on itself too sharply to coil round");
        }
        let mut q = if j == 0 { 0.0 } else { 1.0 };
        while q <= counts[j] {
            let s = pf.lengths[j] + (runs[j] * q) / counts[j];
            let a = a0 + (sign * 2.0 * std::f64::consts::PI * turns * s) / total;
            let r = r0 + ((r1 - r0) * s) / total;
            let w: V3 = [0, 1, 2].map(|k| r * (js::cos(a) * right[k] + js::sin(a) * up[k]));
            let from = -dot3(w, start) / dot3(d, start);
            let to = runs[j] - dot3(w, end) / dot3(d, end);
            let along = from + ((to - from) * q) / counts[j];
            for k in 0..3 {
                out.push(path[j][k] + d[k] * along + w[k]);
            }
            q += 1.0;
        }
    }
    Helix::Points(out)
}

/// halfSpaceBox(poly, reverse, solid): the box of the solid's half on the side the 3D polygon cuts, as triangles (flat
/// x, y, z), or the message the TypeScript returns (edit.ts's halfSpaceBox). `poly` and `solid` are flat triples.
pub fn half_space_box(poly: &[f64], reverse: bool, solid: &[f64]) -> Result<Vec<f64>, String> {
    let pt = |i: usize| [poly[3 * i], poly[3 * i + 1], poly[3 * i + 2]];
    let n_pts = poly.len() / 3;
    let mut nrm = [0.0f64; 3];
    for i in 0..n_pts {
        let (a, b) = (pt(i), pt((i + 1) % n_pts));
        nrm[0] += (a[1] - b[1]) * (a[2] + b[2]);
        nrm[1] += (a[2] - b[2]) * (a[0] + b[0]);
        nrm[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let msg = |m: &str| Err(m.to_string());
    if !(js::hypot3(nrm[0], nrm[1], nrm[2]) > 0.0) {
        return msg("the 3D polygon has no area");
    }
    let unit = |a: V3| {
        let l = js::hypot3(a[0], a[1], a[2]);
        [a[0] / l, a[1] / l, a[2] / l]
    };
    let flipped = if reverse { [-nrm[0], -nrm[1], -nrm[2]] } else { nrm };
    let n = unit(flipped);
    let u = unit(cross3(if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] }, n));
    let v = cross3(n, u);
    let o = pt(0);
    let size = js::max(js::max(1.0, box_size(poly)), box_size(solid));
    let tol = 1e-6 * size;
    if (0..n_pts).any(|i| dot3(sub3(pt(i), o), n).abs() > tol) {
        return msg("the 3D polygon isn't flat");
    }
    let ring: Vec<[f64; 2]> = (0..n_pts).map(|i| [dot3(sub3(pt(i), o), u), dot3(sub3(pt(i), o), v)]).collect();
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for t in solid.chunks_exact(3) {
        let q = sub3([t[0], t[1], t[2]], o);
        let at = [dot3(q, u), dot3(q, v), dot3(q, n)];
        if !inside_ring(at[0], at[1], &ring, tol) {
            return msg("the 3D polygon must be larger than the solid, covering all of it seen square to the polygon");
        }
        for k in 0..3 {
            lo[k] = js::min(lo[k], at[k]);
            hi[k] = js::max(hi[k], at[k]);
        }
    }
    if hi[2] <= tol {
        return msg("none of the solid is on the side the 3D polygon cuts away (try Reverse Direction)");
    }
    if lo[2] >= -tol {
        return msg("all of the solid is on the side the 3D polygon cuts away (try Reverse Direction)");
    }
    let m = 0.1 * size;
    let span = [[lo[0] - m, hi[0] + m], [lo[1] - m, hi[1] + m], [0.0, hi[2] + m]];
    let corner = |i: usize, j: usize, k: usize| -> V3 {
        [0, 1, 2].map(|c| o[c] + span[0][i] * u[c] + span[1][j] * v[c] + span[2][k] * n[c])
    };
    const SIDES: [[[usize; 3]; 4]; 6] = [
        [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
        [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
        [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
        [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
        [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
        [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    ];
    let mut out = Vec::with_capacity(108);
    for q in SIDES {
        for idx in [q[0], q[1], q[2], q[0], q[2], q[3]] {
            let c = corner(idx[0], idx[1], idx[2]);
            out.extend_from_slice(&c);
        }
    }
    Ok(out)
}

/// setViewportListName(d, k, name): entry k of a viewport's list takes the name index (edit.ts's setViewportListName).
pub fn set_viewport_list_name(d: &mut [u8], k: f64, name: f64) -> Result<(), String> {
    if let Some((at, layers, classes)) = crate::geometry::viewport_list_at(d)? {
        if k < (layers + classes) as f64 {
            if !(k >= 0.0 && k.fract() == 0.0) {
                return Err(rodeo_format::wasm::to_typescript("an entry that is not a whole, non-negative number"));
            }
            let at_entry = crate::geometry::viewport_entry_at(at, k as usize);
            dview::set_u16(d, at_entry, (js::to_uint32(name) & 0xffff) as u16)?;
        }
    }
    Ok(())
}

/// formatSignature(d): the JSON of [parametric, [type, off] per field] (edit.ts's formatSignature).
pub fn format_signature(d: &[u8]) -> Result<String, String> {
    let f = crate::params::read_format(d)?;
    let num = |v: f64| if v.is_finite() { js::num_to_string(v) } else { "null".to_string() };
    let fields: Vec<String> = f.fields.iter().map(|x| format!("[{},{}]", num(x.ty as f64), num(x.off as f64))).collect();
    Ok(format!("[{},[{}]]", f.parametric, fields.join(",")))
}

/// mayHold(records): the copied records (base64 text) whose type is a body or a picture, decoded (edit.ts's mayHold).
pub fn may_hold(records: &[&[u8]]) -> Result<Vec<Vec<u8>>, String> {
    let mut out = Vec::new();
    for r in records {
        let head = from_base64(&r[..r.len().min(36)])?;
        let ty = *head.get(0x19).unwrap_or(&0);
        if ty == 114 || ty == 14 {
            out.push(from_base64(r)?);
        }
    }
    Ok(out)
}

/// A record of a shape: the record's type and data, as geometry's decode reads them.
fn shape_rec(ty: f64, data: &[u8]) -> crate::geometry::Rec<'_> {
    crate::geometry::Rec { ty, data, children: Vec::new(), parent: None }
}

/// The same record with its parent's type and data (the owner: a rectangle in an extrude's profile reads the extrude's
/// 3D box through `rec.parent`, geometry's rect_frame_in). None when the record has no parent.
fn shape_rec_owned<'a>(ty: f64, data: &'a [u8], owner: Option<(f64, &'a [u8])>) -> crate::geometry::Rec<'a> {
    let parent = owner.map(|(oty, odata)| Box::new(crate::geometry::Rec { ty: oty, data: odata, children: Vec::new(), parent: None }));
    crate::geometry::Rec { ty, data, children: Vec::new(), parent }
}

/// A probe's owner argument: null for a record with no parent, else [type, bytes] of its parent (edit.ts's `r.parent`).
pub fn owner_of(v: &Value) -> Result<Option<(f64, &[u8])>, String> {
    if matches!(v, Value::Null | Value::Undefined) {
        return Ok(None);
    }
    let bytes = v.at(1).as_bytes().ok_or("owner: not bytes")?;
    Ok(Some((crate::types::num(v.at(0)), bytes)))
}

/// profileRingOf(r): a closed 2D shape's outline, flat xy, counter-clockwise (edit.ts's profileRingOf). `owner` is the
/// record's parent, as `[type, bytes]`, or None.
pub fn profile_ring_of(ty: f64, data: &[u8], owner: Option<(f64, &[u8])>) -> Result<Option<Vec<f64>>, String> {
    let rec = shape_rec_owned(ty, data, owner);
    let Some(s) = crate::geometry::decode_shape(&rec)? else { return Ok(None) };
    let mut xy: Vec<f64> = Vec::new();
    if ty == 6.0 {
        let (center, rx) = match (s.center, s.rx) {
            (Some(c), Some(r)) if r != 0.0 && !r.is_nan() => (c, r),
            _ => return Ok(None),
        };
        if s.sweep_angle.unwrap_or(0.0).abs() < 360.0 {
            return Ok(None);
        }
        let ry = s.ry.unwrap_or(rx);
        for i in 0..48 {
            let t = std::f64::consts::PI * i as f64 / 24.0;
            xy.push(center.x + rx * js::cos(t));
            xy.push(center.y + ry * js::sin(t));
        }
    } else {
        let Some(points) = s.points else { return Err(rodeo_format::wasm::to_typescript("a shape with no points")) };
        for p in points {
            let n = xy.len();
            if n == 0 || js::hypot(&[xy[n - 2] - p.x, xy[n - 1] - p.y]) > 1e-9 {
                xy.push(p.x);
                xy.push(p.y);
            }
        }
        while xy.len() > 2 && js::hypot(&[xy[0] - xy[xy.len() - 2], xy[1] - xy[xy.len() - 1]]) <= 1e-9 {
            xy.truncate(xy.len() - 2);
        }
    }
    if xy.len() < 6 || !xy.iter().all(|v| v.is_finite()) {
        return Ok(None);
    }
    let len = xy.len();
    let mut area = 0.0f64;
    for i in (0..len).step_by(2) {
        area += xy[i] * xy[(i + 3) % len] - xy[(i + 2) % len] * xy[i + 1];
    }
    if !(area.abs() > 1e-9) {
        return Ok(None);
    }
    if area > 0.0 {
        return Ok(Some(xy));
    }
    let mut out = Vec::with_capacity(len);
    for i in (0..len).step_by(2).rev() {
        out.push(xy[i]);
        out.push(xy[i + 1]);
    }
    Ok(Some(out))
}

/// cornersOf(r): a polyline's corner vertices, flat xy (edit.ts's cornersOf).
pub fn corners_of(ty: f64, data: &[u8]) -> Result<Vec<f64>, String> {
    let rec = shape_rec(ty, data);
    let s = crate::geometry::decode_shape(&rec)?;
    Ok(match s {
        Some(s) if ty == 21.0 => match s.vertices {
            Some(vs) => vs.iter().filter(|v| v.kind == "corner").flat_map(|v| [v.p.x, v.p.y]).collect(),
            None => Vec::new(),
        },
        _ => Vec::new(),
    })
}

/// extrudable(r): whether a closed 2D shape can be extruded (edit.ts's extrudable).
pub fn extrudable(ty: f64, data: &[u8]) -> Result<bool, String> {
    if ![3.0, 13.0, 5.0, 21.0, 6.0].contains(&ty) {
        return Ok(false);
    }
    let rec = shape_rec(ty, data);
    let Some(s) = crate::geometry::decode_shape(&rec)? else { return Ok(false) };
    if s.bbox.is_none() {
        return Ok(false);
    }
    if ty == 6.0 {
        return Ok(s.sweep_angle.unwrap_or(0.0).abs() >= 360.0);
    }
    match s.points {
        Some(p) => Ok(p.len() >= 3),
        None => Err(rodeo_format::wasm::to_typescript("a shape with no points")),
    }
}

/// pathPointsOf(r, z): a path's points (flat x, y, z) and whether it closes, or None (edit.ts's pathPointsOf).
pub fn path_points_of(ty: f64, data: &[u8], z: f64, owner: Option<(f64, &[u8])>) -> Result<Option<(Vec<f64>, bool)>, String> {
    const LOCUS3D: f64 = 9.0;
    const LOCUS3D_AT: usize = 0x66;
    const LOCUS3D_LENGTH: usize = LOCUS3D_AT + 24;
    const POLY3D: f64 = 25.0;
    let mut points: Vec<[f64; 3]> = Vec::new();
    let mut closed: bool;
    if ty == LOCUS3D {
        if data.len() < LOCUS3D_LENGTH {
            return Ok(None);
        }
        let p = [dview::f64(data, LOCUS3D_LENGTH - 24)?, dview::f64(data, LOCUS3D_LENGTH - 16)?, dview::f64(data, LOCUS3D_LENGTH - 8)?];
        return Ok(Some((p.to_vec(), false)));
    }
    if ty == POLY3D {
        let n = if data.len() >= 0xd2 { dview::u16(data, 0xd0)? as usize } else { 0 };
        if 0xd2 + 24 * n > data.len() {
            return Ok(None);
        }
        for i in 0..n {
            let at = 0xd2 + 24 * i;
            points.push([dview::f64(data, at)?, dview::f64(data, at + 8)?, dview::f64(data, at + 16)?]);
        }
        closed = data.get(0x8d).is_none_or(|&b| b != 0);
    } else {
        let rec = shape_rec_owned(ty, data, owner);
        let Some(s) = crate::geometry::decode_shape(&rec)? else { return Ok(None) };
        if ty == 6.0 {
            let (center, rx) = match (s.center, s.rx) {
                (Some(c), Some(r)) if r != 0.0 && !r.is_nan() => (c, r),
                _ => return Ok(None),
            };
            let sweep = s.sweep_angle.unwrap_or(0.0);
            closed = sweep.abs() >= 360.0;
            let steps = js::max(2.0, ((if closed { 360.0 } else { sweep }).abs() / 7.5).ceil());
            let ry = s.ry.unwrap_or(rx);
            let count = if closed { steps } else { steps + 1.0 };
            let mut i = 0.0f64;
            while i < count {
                let turn = if closed { 360.0 * js::sign(sweep) } else { sweep };
                let t = (((s.start_angle.unwrap_or(0.0)) + (turn * i) / steps) * std::f64::consts::PI) / 180.0;
                points.push([center.x + rx * js::cos(t), center.y + ry * js::sin(t), z]);
                i += 1.0;
            }
        } else if [2.0, 3.0, 13.0, 5.0, 21.0].contains(&ty) {
            let Some(ps) = s.points else { return Err(rodeo_format::wasm::to_typescript("a shape with no points")) };
            points = ps.iter().map(|p| [p.x, p.y, z]).collect();
            closed = ty == 3.0 || ty == 13.0 || s.closed;
        } else {
            return Ok(None);
        }
    }
    let same = |a: [f64; 3], b: [f64; 3]| js::hypot3(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 1e-6;
    let kept: Vec<[f64; 3]> = points
        .iter()
        .enumerate()
        .filter(|(i, p)| p.iter().all(|v| v.is_finite()) && (*i == 0 || !same(**p, points[i - 1])))
        .map(|(_, p)| *p)
        .collect();
    let mut kept = kept;
    if kept.len() > 2 && same(kept[0], kept[kept.len() - 1]) {
        kept.pop();
        closed = true;
    }
    if kept.len() >= 2 {
        let c = closed && kept.len() >= 3;
        Ok(Some((kept.iter().flatten().copied().collect(), c)))
    } else {
        Ok(None)
    }
}

/// templateOf(rec): the records of a tree in pre-order, each parent's index, leaving out the children `skip` flags
/// (edit.ts's templateOf). A node is `[bytes, skip, [children...]]`; the root's skip is not read.
pub fn template_of(root: &Value) -> Result<(Vec<Vec<u8>>, Vec<f64>), String> {
    let mut recs: Vec<Vec<u8>> = Vec::new();
    let mut parents: Vec<f64> = Vec::new();
    let mut stack: Vec<(&Value, f64)> = vec![(root, -1.0)];
    while let Some((node, parent)) = stack.pop() {
        let me = recs.len();
        recs.push(node.at(0).as_bytes().ok_or("templateOf: a record is not bytes")?.to_vec());
        parents.push(parent);
        let kids = crate::types::items(node.at(2));
        for c in kids.iter().rev() {
            if !crate::types::truthy(c.at(1)) {
                stack.push((c, me as f64));
            }
        }
    }
    Ok((recs, parents))
}
