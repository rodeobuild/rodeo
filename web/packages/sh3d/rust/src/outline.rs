//! sh3dOutline.ts in Rust: a door or window's cut-out shape (an SVG path in the model's unit square, y down) as its
//! subpaths' polygons (`path_outlines`), and the closed solid a polygon makes through a wall (`prism_triangles`).
//! Step for step, on UTF-16 units as the TypeScript indexes its string.

use crate::jsx::is_ws;
use rodeo_format::{earcut::earcut, js};

pub type Pt = [f64; 2];
pub type V3 = [f64; 3];

/// `/[\s,]/` on one UTF-16 unit.
fn is_sep(c: u16) -> bool {
    c == b',' as u16 || char::from_u32(c as u32).is_some_and(is_ws)
}

/// `/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/` at the start of `u`: its length in units, or None.
fn number_len(u: &[u16]) -> Option<usize> {
    let digit = |i: usize| u.get(i).is_some_and(|&c| (b'0' as u16..=b'9' as u16).contains(&c));
    let at = |i: usize, b: u8| u.get(i).is_some_and(|&c| c == b as u16);
    let mut p = 0;
    if at(p, b'+') || at(p, b'-') {
        p += 1;
    }
    if digit(p) {
        while digit(p) {
            p += 1;
        }
        if at(p, b'.') {
            p += 1;
        }
        while digit(p) {
            p += 1;
        }
    } else if at(p, b'.') && digit(p + 1) {
        p += 1;
        while digit(p) {
            p += 1;
        }
    } else {
        return None;
    }
    if at(p, b'e') || at(p, b'E') {
        let mut q = p + 1;
        if at(q, b'+') || at(q, b'-') {
            q += 1;
        }
        if digit(q) {
            while digit(q) {
                q += 1;
            }
            p = q;
        }
    }
    Some(p)
}

/// The subpaths of a cut-out shape as polygons in its unit square, y down; None when the text is not a path.
pub fn path_outlines(d: &str) -> Option<Vec<Vec<Pt>>> {
    if d.contains(['<', '>']) || js::trim(d).is_empty() {
        return None;
    }
    let u: Vec<u16> = d.encode_utf16().collect();
    let n = u.len();
    let mut i = 0usize;
    let skip = |i: &mut usize| {
        while *i < n && is_sep(u[*i]) {
            *i += 1;
        }
    };
    let number = |i: &mut usize| -> Option<f64> {
        skip(i);
        let len = number_len(&u[*i..])?;
        let s = String::from_utf16_lossy(&u[*i..*i + len]);
        *i += len;
        Some(js::to_number(&s))
    };
    let flag = |i: &mut usize| -> Option<f64> {
        skip(i);
        let c = *u.get(*i)?;
        if c != b'0' as u16 && c != b'1' as u16 {
            return None;
        }
        *i += 1;
        Some(if c == b'1' as u16 { 1.0 } else { 0.0 })
    };
    let mut subpaths: Vec<Vec<Pt>> = Vec::new();
    let mut cur: Option<usize> = None;
    let (mut cx, mut cy, mut sx, mut sy) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let mut cmd: u16 = 0;
    let mut last_kind: u8 = 0; // 0 none, b'C', b'Q'
    let mut last_ctrl: Pt = [0.0, 0.0];
    let z_unit = b'z' as u16;
    let zz_unit = b'Z' as u16;
    loop {
        skip(&mut i);
        if i >= n {
            break;
        }
        let ch = u[i];
        let is_letter = (ch >= b'A' as u16 && ch <= b'Z' as u16) || (ch >= b'a' as u16 && ch <= b'z' as u16);
        if is_letter {
            cmd = ch;
            i += 1;
        } else if cmd == 0 || cmd == z_unit || cmd == zz_unit {
            return None;
        }
        let up = if (b'a' as u16..=b'z' as u16).contains(&cmd) { cmd - 32 } else { cmd };
        let rel = cmd != up;
        let c = char::from_u32(up as u32).unwrap_or('?');
        if c == 'Z' {
            cx = sx;
            cy = sy;
            cur = None;
            cmd = 0;
            last_kind = 0;
            continue;
        }
        if !"MLHVCSQTA".contains(c) {
            return None;
        }
        let count = match c {
            'H' | 'V' => 1,
            'M' | 'L' | 'T' => 2,
            'C' => 6,
            'S' | 'Q' => 4,
            _ => 7,
        };
        let mut p: Vec<f64> = Vec::with_capacity(count);
        for k in 0..count {
            let v = if c == 'A' && (k == 3 || k == 4) { flag(&mut i) } else { number(&mut i) };
            p.push(v?);
        }
        // a relative command's numbers are offsets from the current point, taken before it moves
        let xx = |v: f64, cx: f64| if rel { cx + v } else { v };
        match c {
            'M' => {
                let x = xx(p[0], cx);
                let y = if rel { cy + p[1] } else { p[1] };
                subpaths.push(vec![[x, y]]);
                cur = Some(subpaths.len() - 1);
                cx = x;
                cy = y;
                sx = x;
                sy = y;
                cmd = if rel { b'l' as u16 } else { b'L' as u16 }; // numbers after a move are line-tos
            }
            'L' => {
                let idx = cur?;
                let (x, y) = (xx(p[0], cx), if rel { cy + p[1] } else { p[1] });
                subpaths[idx].push([x, y]);
                cx = x;
                cy = y;
            }
            'H' => {
                let idx = cur?;
                let x = xx(p[0], cx);
                subpaths[idx].push([x, cy]);
                cx = x;
            }
            'V' => {
                let idx = cur?;
                let y = if rel { cy + p[0] } else { p[0] };
                subpaths[idx].push([cx, y]);
                cy = y;
            }
            'C' | 'S' => {
                let idx = cur?;
                let (x0, y0) = (cx, cy);
                let abs = |a: f64, b: f64| if rel { [cx + a, cy + b] } else { [a, b] };
                let c1: Pt = if c == 'C' {
                    abs(p[0], p[1])
                } else if last_kind == b'C' {
                    [2.0 * x0 - last_ctrl[0], 2.0 * y0 - last_ctrl[1]]
                } else {
                    [x0, y0]
                };
                let off = if c == 'C' { 2 } else { 0 };
                let c2 = abs(p[off], p[off + 1]);
                let e = abs(p[off + 2], p[off + 3]);
                for s in 1..=8 {
                    let t = s as f64 / 8.0;
                    let u_ = 1.0 - t;
                    let (x, y) = (
                        u_ * u_ * u_ * x0 + 3.0 * u_ * u_ * t * c1[0] + 3.0 * u_ * t * t * c2[0] + t * t * t * e[0],
                        u_ * u_ * u_ * y0 + 3.0 * u_ * u_ * t * c1[1] + 3.0 * u_ * t * t * c2[1] + t * t * t * e[1],
                    );
                    subpaths[idx].push([x, y]);
                    cx = x;
                    cy = y;
                }
                last_kind = b'C';
                last_ctrl = c2;
            }
            'Q' | 'T' => {
                let idx = cur?;
                let (x0, y0) = (cx, cy);
                let abs = |a: f64, b: f64| if rel { [cx + a, cy + b] } else { [a, b] };
                let c1: Pt = if c == 'Q' {
                    abs(p[0], p[1])
                } else if last_kind == b'Q' {
                    [2.0 * x0 - last_ctrl[0], 2.0 * y0 - last_ctrl[1]]
                } else {
                    [x0, y0]
                };
                let off = if c == 'Q' { 2 } else { 0 };
                let e = abs(p[off], p[off + 1]);
                for s in 1..=8 {
                    let t = s as f64 / 8.0;
                    let u_ = 1.0 - t;
                    let (x, y) = (u_ * u_ * x0 + 2.0 * u_ * t * c1[0] + t * t * e[0], u_ * u_ * y0 + 2.0 * u_ * t * c1[1] + t * t * e[1]);
                    subpaths[idx].push([x, y]);
                    cx = x;
                    cy = y;
                }
                last_kind = b'Q';
                last_ctrl = c1;
            }
            _ => {
                // 'A'
                let idx = cur?;
                let ex = if rel { cx + p[5] } else { p[5] };
                let ey = if rel { cy + p[6] } else { p[6] };
                for [x, y] in arc_points(cx, cy, p[0], p[1], p[2], p[3] == 1.0, p[4] == 1.0, ex, ey) {
                    subpaths[idx].push([x, y]);
                    cx = x;
                    cy = y;
                }
            }
        }
        if c != 'C' && c != 'S' && c != 'Q' && c != 'T' {
            last_kind = 0;
        }
    }
    let out: Vec<Vec<Pt>> = subpaths.into_iter().filter(|s| s.len() >= 3).collect();
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// The points an SVG elliptical arc runs through from (x1, y1) to (x2, y2), the end included (rotation phi in degrees),
/// in steps of 2.5 degrees.
#[allow(clippy::too_many_arguments)]
fn arc_points(x1: f64, y1: f64, rx0: f64, ry0: f64, phi_deg: f64, large: bool, sweep: bool, x2: f64, y2: f64) -> Vec<Pt> {
    if x1 == x2 && y1 == y2 {
        return Vec::new();
    }
    let mut rx = rx0.abs();
    let mut ry = ry0.abs();
    if rx == 0.0 || ry == 0.0 {
        return vec![[x2, y2]];
    }
    let phi = (phi_deg * std::f64::consts::PI) / 180.0;
    let cos_p = js::cos(phi);
    let sin_p = js::sin(phi);
    let dx = (x1 - x2) / 2.0;
    let dy = (y1 - y2) / 2.0;
    let x1p = cos_p * dx + sin_p * dy;
    let y1p = -sin_p * dx + cos_p * dy;
    let lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if lam > 1.0 {
        rx *= lam.sqrt();
        ry *= lam.sqrt();
    }
    let num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    let den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    let mut co = js::max(0.0, num / den).sqrt();
    if large == sweep {
        co = -co;
    }
    let cxp = (co * rx * y1p) / ry;
    let cyp = (-co * ry * x1p) / rx;
    let cx = cos_p * cxp - sin_p * cyp + (x1 + x2) / 2.0;
    let cy = sin_p * cxp + cos_p * cyp + (y1 + y2) / 2.0;
    let angle = |ux: f64, uy: f64, vx: f64, vy: f64| js::atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    let th1 = angle(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let mut dth = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if !sweep && dth > 0.0 {
        dth -= 2.0 * std::f64::consts::PI;
    }
    if sweep && dth < 0.0 {
        dth += 2.0 * std::f64::consts::PI;
    }
    let steps = js::max(4.0, (dth.abs() / (std::f64::consts::PI / 72.0)).ceil());
    let mut out: Vec<Pt> = Vec::new();
    let mut k = 1.0f64;
    while k <= steps {
        let t = th1 + (dth * k) / steps;
        out.push([
            cx + rx * js::cos(t) * cos_p - ry * js::sin(t) * sin_p,
            cy + rx * js::cos(t) * sin_p + ry * js::sin(t) * cos_p,
        ]);
        k += 1.0;
    }
    out
}

/// The closed solid through a polygon (a, z pairs in its own plane), from b = -half to b = +half across it. `at(a, b, z)`
/// gives a corner's 3D point. Triangles come as nine numbers each.
pub fn prism_triangles(poly: &[Pt], half: f64, at: &dyn Fn(f64, f64, f64) -> V3) -> Vec<[f64; 9]> {
    let mut ring: Vec<Pt> = poly.to_vec();
    if ring.len() > 1 && ring[0][0] == ring[ring.len() - 1][0] && ring[0][1] == ring[ring.len() - 1][1] {
        ring.pop();
    }
    let mut out: Vec<[f64; 9]> = Vec::new();
    let flat: Vec<f64> = ring.iter().flat_map(|p| [p[0], p[1]]).collect();
    let caps = earcut(&flat, &[], 2);
    let mut t = 0;
    while t + 2 < caps.len() {
        let (p, q, r) = (ring[caps[t]], ring[caps[t + 1]], ring[caps[t + 2]]);
        for b in [-half, half] {
            let (a1, a2, a3) = (at(p[0], b, p[1]), at(q[0], b, q[1]), at(r[0], b, r[1]));
            out.push([a1[0], a1[1], a1[2], a2[0], a2[1], a2[2], a3[0], a3[1], a3[2]]);
        }
        t += 3;
    }
    let m = ring.len();
    for k in 0..m {
        let p = ring[k];
        let q = ring[(k + 1) % m];
        let a = at(p[0], -half, p[1]);
        let b = at(q[0], -half, q[1]);
        let c = at(q[0], half, q[1]);
        let e = at(p[0], half, p[1]);
        out.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
        out.push([a[0], a[1], a[2], c[0], c[1], c[2], e[0], e[1], e[2]]);
    }
    out
}
