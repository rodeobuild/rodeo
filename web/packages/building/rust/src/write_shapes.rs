//! The pure geometry of src/writeShapes.ts (the building writer's), step for step (the same float operations in the same
//! order as the TypeScript bodies): op 4201 areas (every body's area, one call), 4202 boxUvs (a body's faces placed on its
//! texture), 4203 firstAlike (the first of a list of corner sets that lies alike with a candidate's, or -1), 4205 framesOf
//! (the turns an element may stand at, mirrored and not), 4206 ownBodies (a body's faces in its element's own frame) and
//! 4204 openingHoles (each opening's hole in its wall's elevation). Math's trig goes through js:: as the TypeScript's does.
//!
//! Inputs are Float64Arrays: a body's xyz with its starts (face offsets into that xyz); for areas, all bodies' xyz joined,
//! their starts joined with each body's offset added, and a count of starts per body. firstAlike's corner sets are packed
//! as: the body count, each body's length, then the numbers (a list packs the same way, its count first).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/** ALIKE in writeShapes.ts: how far apart two corners may lie (mm). */
const ALIKE: f64 = 1.0;

fn nums(v: &Value, what: &str) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| to_typescript(what))
}

/// areas(xyz, starts, meta): each body's area, Math.hypot(x, y, z) / 2 summed over its faces. The bodies' xyz are joined,
/// their starts joined with each body's offset added, and meta gives each body its count of starts and its count of numbers.
/// A number a body's own array does not hold (past its end, in a face that is not whole corners) is NaN, as undefined is.
fn areas(xyz: &[f64], starts: &[f64], meta: &[f64], out: &mut Vec<f64>) -> Result<(), String> {
    let (mut at, mut xo) = (0usize, 0usize);
    for pair in meta.chunks_exact(2) {
        let (n, m) = (pair[0] as usize, pair[1] as usize);
        let s = starts.get(at..at + n).ok_or_else(|| to_typescript("the bodies' starts do not read back"))?;
        let body_end = xo + m;
        let g = |i: usize| if i >= xo && i < body_end { xyz[i] } else { f64::NAN };
        at += n;
        let mut sum = 0.0;
        for i in 0..n.saturating_sub(1) {
            let base = s[i] as usize;
            let len = s[i + 1] as usize - base;
            let (mut x, mut y, mut z) = (0.0, 0.0, 0.0);
            let mut k = 0usize;
            while k + 2 < len {
                let a = base + k;
                let c = base + (k + 3) % len;
                x += (g(a + 1) - g(c + 1)) * (g(a + 2) + g(c + 2));
                y += (g(a + 2) - g(c + 2)) * (g(a) + g(c));
                z += (g(a) - g(c)) * (g(a + 1) + g(c + 1));
                k += 3;
            }
            sum += js::hypot3(x, y, z) / 2.0;
        }
        out.push(sum);
        xo = body_end;
    }
    Ok(())
}

/// boxUvs(xyz, starts, [width, height, rotation]): every face's (u, v) at each corner, two numbers a corner, faces in order.
fn box_uvs(xyz: &[f64], starts: &[f64], tex: &[f64], out: &mut Vec<f64>) {
    let (w, h, rot) = (tex[0], tex[1], tex[2]);
    let turn = (rot * std::f64::consts::PI) / 180.0;
    let (c, n) = (js::cos(turn), js::sin(turn));
    for i in 0..starts.len().saturating_sub(1) {
        let face = &xyz[starts[i] as usize..starts[i + 1] as usize];
        let len = face.len();
        // past the face's end a number is undefined in the TypeScript (NaN in its sums)
        let g = |i: usize| face.get(i).copied().unwrap_or(f64::NAN);
        let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
        let mut k = 0usize;
        while k + 2 < len {
            let j = (k + 3) % len;
            nx += (g(k + 1) - g(j + 1)) * (g(k + 2) + g(j + 2));
            ny += (g(k + 2) - g(j + 2)) * (g(k) + g(j));
            nz += (g(k) - g(j)) * (g(k + 1) + g(j + 1));
            k += 3;
        }
        let (ax, ay, az) = (nx.abs(), ny.abs(), nz.abs());
        let mut k = 0usize;
        while k + 2 < len {
            let (x, y, z) = (face[k], face[k + 1], face[k + 2]);
            // along and up the plane, read the right way round from the side the face looks out of
            let (a, b) = if az >= ax && az >= ay {
                (x, y)
            } else if ax >= ay {
                (if nx >= 0.0 { y } else { -y }, z)
            } else {
                (if ny >= 0.0 { -x } else { x }, z)
            };
            out.push((a * c + b * n) / w);
            out.push((b * c - a * n) / h);
            k += 3;
        }
    }
}

/// The packed sets (corner sets, or a list of them): the count, each set's length, then the numbers. Returns the sets as slices of the input.
fn unpack(flat: &[f64]) -> Result<Vec<&[f64]>, String> {
    let bad = || to_typescript("a corner set is not packed as the module reads it");
    let count = *flat.first().ok_or_else(bad)? as usize;
    if flat.len() < 1 + count {
        return Err(bad());
    }
    let mut at = 1 + count;
    let mut sets = Vec::new();
    for i in 0..count {
        let len = flat[1 + i] as usize;
        if at + len > flat.len() {
            return Err(bad());
        }
        sets.push(&flat[at..at + len]);
        at += len;
    }
    Ok(sets)
}

/// firstAlike(corners, list): the index of the first set of `list` alike with `corners`, or -1.
fn first_alike(corners: &[f64], list: &[f64]) -> Result<Value, String> {
    let mine = unpack(corners)?;
    let sets = unpack(list)?;
    for (index, theirs_flat) in sets.iter().enumerate() {
        let theirs = unpack(theirs_flat)?;
        if alike(&mine, &theirs) {
            return Ok(Value::from(index as f64));
        }
    }
    Ok(Value::from(-1.0))
}

/// alikeCornersTs: the same bodies, body by body, each corner within ALIKE; a NaN corner is never alike.
fn alike(a: &[&[f64]], b: &[&[f64]]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    for (x, y) in a.iter().zip(b.iter()) {
        if x.len() != y.len() {
            return false;
        }
        for (p, q) in x.iter().zip(y.iter()) {
            if !((p - q).abs() <= ALIKE) {
                return false;
            }
        }
    }
    true
}

/// framesOf(ownTurn, hasSquare, square): the turns, each as a pair with its mirror (0 or 1), not mirrored first.
fn frames(a: &[f64]) -> Result<Value, String> {
    let (own, has_square, square) = (a[0], a[1] == 1.0, a[2]);
    let mut turns: Vec<f64> = vec![own];
    let froms: Vec<f64> = if has_square { vec![own, square] } else { vec![own] };
    for from in froms {
        for k in 0..4 {
            let t = from + (k as f64 * std::f64::consts::PI) / 2.0;
            if !turns.iter().any(|&u| js::atan2(js::sin(t - u), js::cos(t - u)).abs() < 1e-6) {
                turns.push(t);
            }
        }
    }
    let mut out: Vec<f64> = Vec::new();
    for mirror in [0.0, 1.0] {
        for &turn in &turns {
            out.push(turn);
            out.push(mirror);
        }
    }
    Ok(Value::Nums(out))
}

/// ownBodies(xyz, starts, [at.x, at.y, at.z, turn, mirror]): the body's corners turned back into its own frame.
fn own_bodies(xyz: &[f64], starts: &[f64], frame: &[f64]) -> Result<Value, String> {
    let (atx, aty, atz, turn, mirror) = (frame[0], frame[1], frame[2], frame[3], frame[4]);
    let (c, n, m) = (js::cos(turn), js::sin(turn), if mirror == 1.0 { -1.0 } else { 1.0 });
    let mut out = vec![0.0f64; xyz.len()];
    for i in 0..starts.len().saturating_sub(1) {
        let end = starts[i + 1] as usize;
        let mut k = starts[i] as usize;
        while k + 2 < end {
            let (dx, dy) = (xyz[k] - atx, xyz[k + 1] - aty);
            out[k] = m * (dx * c + dy * n);
            out[k + 1] = dy * c - dx * n;
            out[k + 2] = xyz[k + 2] - atz;
            k += 3;
        }
    }
    Ok(Value::F64s(out))
}

/// openingHoles(packed): ten numbers an opening (its wall's start and end x, y, its foot, its place x, y, width, height and
/// sill). Nine out an opening: 1 and its four corners, or 0 and zeros where it has no hole.
fn opening_holes(p: &[f64]) -> Result<Value, String> {
    if p.len() % 10 != 0 {
        return Err(to_typescript("an opening is ten numbers"));
    }
    let mut out: Vec<f64> = Vec::new();
    for o in p.chunks_exact(10) {
        let (sx, sy, ex, ey, wall_bottom, atx, aty, width, height, sill) = (o[0], o[1], o[2], o[3], o[4], o[5], o[6], o[7], o[8], o[9]);
        let len = js::hypot(&[ex - sx, ey - sy]);
        if !(len > 0.0 && width > 0.0 && height > 0.0) {
            out.extend_from_slice(&[0.0; 9]);
            continue;
        }
        let along = ((atx - sx) * (ex - sx) + (aty - sy) * (ey - sy)) / len;
        let (x0, x1, y0, y1) = (along - width / 2.0, along + width / 2.0, sill - wall_bottom, sill - wall_bottom + height);
        out.extend_from_slice(&[1.0, x0, y0, x1, y0, x1, y1, x0, y1]);
    }
    Ok(Value::Nums(out))
}

/// The fast lane (2026-12-21), op 4201 areas: the input is the body count, each body's pair of counts (its starts, its
/// numbers), then every body's starts (its body offset added) and then all the numbers joined. The same values as areas.
fn areas_fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    let Some((&count, rest)) = input.split_first() else { return false };
    if !(count >= 0.0 && count * 2.0 <= rest.len() as f64) {
        return false;
    }
    let (meta, tail) = rest.split_at(count as usize * 2);
    let n_starts: f64 = meta.chunks_exact(2).map(|p| p[0]).sum();
    let n_xyz: f64 = meta.chunks_exact(2).map(|p| p[1]).sum();
    if tail.len() as f64 != n_starts + n_xyz {
        return false;
    }
    let (starts, xyz) = tail.split_at(n_starts as usize);
    areas(xyz, starts, meta, out).is_ok()
}

/// The fast lane, op 4202 boxUvs: the input is the texture's width, height and rotation, the count of starts, the starts and
/// then the body's numbers. A body whose starts do not lie within its numbers is left to the general operation.
fn box_uvs_fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.len() < 4 || !(input[3] >= 0.0 && input[3] <= (input.len() - 4) as f64) {
        return false;
    }
    let s = input[3] as usize;
    let (starts, xyz) = (&input[4..4 + s], &input[4 + s..]);
    let within = |v: f64| v >= 0.0 && v <= xyz.len() as f64;
    if !starts.iter().all(|&v| within(v)) || starts.windows(2).any(|w| w[1] < w[0]) {
        return false;
    }
    box_uvs(xyz, starts, &input[0..3], out);
    true
}

/// The fast lane (rodeo_format::wasm::fast_call): areas (op 1) and boxUvs (op 2), which give the same numbers as the general
/// operations, or false for an input they have no fast form for.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 => areas_fast(input, out),
        2 => box_uvs_fast(input, out),
        _ => false,
    }
}

/// The module's operations: op 1 areas, 2 boxUvs, 3 firstAlike, 5 framesOf, 6 ownBodies, 4 openingHoles.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let xyz = nums(&input.at(0), "the bodies' corners are a list of numbers")?;
            let starts = nums(&input.at(1), "the bodies' starts are a list of numbers")?;
            let meta = nums(&input.at(2), "the bodies' counts are a list of numbers")?;
            let mut out: Vec<f64> = Vec::new();
            areas(&xyz, &starts, &meta, &mut out)?;
            Ok(Value::Nums(out))
        }
        2 => {
            let xyz = nums(&input.at(0), "a body's corners are a list of numbers")?;
            let starts = nums(&input.at(1), "a body's starts are a list of numbers")?;
            let tex = nums(&input.at(2), "a texture is three numbers")?;
            if tex.len() != 3 {
                return Err(to_typescript("a texture is three numbers"));
            }
            let mut out: Vec<f64> = Vec::new();
            box_uvs(&xyz, &starts, &tex, &mut out);
            Ok(Value::Nums(out))
        }
        3 => first_alike(&nums(&input.at(0), "a corner set is a list of numbers")?, &nums(&input.at(1), "a list of corner sets is a list of numbers")?),
        4 => opening_holes(&nums(&input.at(0), "the openings are a list of numbers")?),
        5 => {
            let a = nums(&input.at(0), "a frame's turn is a number")?;
            if a.len() != 3 {
                return Err(to_typescript("a frame's turn is three numbers"));
            }
            frames(&a)
        }
        6 => {
            let xyz = nums(&input.at(0), "a body's corners are a list of numbers")?;
            let starts = nums(&input.at(1), "a body's starts are a list of numbers")?;
            let frame = nums(&input.at(2), "a frame is five numbers")?;
            if frame.len() != 5 {
                return Err(to_typescript("a frame is five numbers"));
            }
            own_bodies(&xyz, &starts, &frame)
        }
        _ => Err(format!("no operation {own}")),
    }
}
