//! Path data of read.ts (the Scan cursor, arcCenter, arcPt, parsePath, flatten, circleArc), step for step: every
//! command, arcs in centre form, cubic and quadratic curves, and the subpaths flattened.

use crate::geom::{apply_m, keeps_circles, DEG, M, P};
use crate::units::number_end;
use rodeo_format::js;

const TWO_PI: f64 = 2.0 * std::f64::consts::PI;

/// One segment: a line, a cubic curve, or an arc in centre form (parametric angles t1 to t1 + dt).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Op {
    L { p: P },
    C { p1: P, p2: P, p: P },
    A { cx: f64, cy: f64, rx: f64, ry: f64, phi: f64, t1: f64, dt: f64, p: P },
}

/// A subpath: where it starts, its segments, and whether it is closed.
#[derive(Clone, Debug, PartialEq)]
pub struct Sub {
    pub start: P,
    pub ops: Vec<Op>,
    pub closed: bool,
}

/// An arc in centre form: its centre, radii (after any scaling up), rotation in radians, and its parametric start and sweep.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ArcC {
    pub cx: f64,
    pub cy: f64,
    pub rx: f64,
    pub ry: f64,
    pub phi: f64,
    pub t1: f64,
    pub dt: f64,
}

/// A cursor over path data, for numbers and the arc flags (which may be written without separators). `s` is UTF-8 and
/// `i` a byte index; every character the cursor stops at is ASCII, so a byte index is a character boundary.
struct Scan<'a> {
    s: &'a str,
    i: usize,
}

impl<'a> Scan<'a> {
    fn done(&mut self) -> bool {
        self.skip_sep();
        self.i >= self.s.len()
    }

    /// Skips whitespace and commas (/[\s,]/).
    fn skip_sep(&mut self) {
        let b = self.s.as_bytes();
        while self.i < b.len() {
            if b[self.i] == b',' {
                self.i += 1;
                continue;
            }
            let n = js::space_at(b, self.i);
            if n == 0 {
                break;
            }
            self.i += n;
        }
    }

    fn num(&mut self) -> Option<f64> {
        self.skip_sep();
        let end = number_end(self.s.as_bytes(), self.i)?;
        let v = js::parse_float(&self.s[self.i..end]);
        self.i = end;
        Some(v)
    }

    /// The next k numbers (k at most 6), in a buffer on the stack; None when one is missing.
    fn nums(&mut self, k: usize) -> Option<[f64; 6]> {
        let mut out = [0.0; 6];
        for slot in out.iter_mut().take(k) {
            *slot = self.num()?;
        }
        Some(out)
    }

    fn flag(&mut self) -> Option<f64> {
        self.skip_sep();
        match self.s.as_bytes().get(self.i) {
            Some(b'0') => {
                self.i += 1;
                Some(0.0)
            }
            Some(b'1') => {
                self.i += 1;
                Some(1.0)
            }
            _ => None,
        }
    }
}

/// The centre form of an arc from its endpoints (SVG 1.1 F.6.5), or None when it is a straight line.
pub fn arc_center(p1: P, p2: P, rx_in: f64, ry_in: f64, phi_deg: f64, fa: f64, fs: f64) -> Option<ArcC> {
    let mut rx = rx_in.abs();
    let mut ry = ry_in.abs();
    if rx == 0.0 || ry == 0.0 {
        return None;
    }
    let phi = phi_deg * DEG;
    let c = js::cos(phi);
    let s = js::sin(phi);
    let dx = (p1.x - p2.x) / 2.0;
    let dy = (p1.y - p2.y) / 2.0;
    let x1p = c * dx + s * dy;
    let y1p = -s * dx + c * dy;
    // radii too small for the chord are scaled up to fit it
    let lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if lam > 1.0 {
        let k = lam.sqrt();
        rx *= k;
        ry *= k;
    }
    let rx2 = rx * rx;
    let ry2 = ry * ry;
    let num = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
    let den = rx2 * y1p * y1p + ry2 * x1p * x1p;
    let mut coef = if den == 0.0 { 0.0 } else { js::max(0.0, num / den).sqrt() };
    if fa == fs {
        coef = -coef;
    }
    let cxp = (coef * rx * y1p) / ry;
    let cyp = (-coef * ry * x1p) / rx;
    let cx = c * cxp - s * cyp + (p1.x + p2.x) / 2.0;
    let cy = s * cxp + c * cyp + (p1.y + p2.y) / 2.0;
    let ux = (x1p - cxp) / rx;
    let uy = (y1p - cyp) / ry;
    let vx = (-x1p - cxp) / rx;
    let vy = (-y1p - cyp) / ry;
    let t1 = js::atan2(uy, ux);
    let mut dt = js::atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    if fs == 0.0 && dt > 0.0 {
        dt -= TWO_PI;
    } else if fs == 1.0 && dt < 0.0 {
        dt += TWO_PI;
    }
    Some(ArcC { cx, cy, rx, ry, phi, t1, dt })
}

/// A point on an arc at parametric angle t.
pub fn arc_pt(op: &ArcC, t: f64) -> P {
    let c = js::cos(op.phi);
    let s = js::sin(op.phi);
    let ct = js::cos(t);
    let st = js::sin(t);
    P {
        x: op.cx + op.rx * c * ct - op.ry * s * st,
        y: op.cy + op.rx * s * ct + op.ry * c * st,
    }
}

/// The subpaths of path data. Every command is read, absolute and relative; reading stops at the first error and
/// keeps what came before, as SVG does. Arcs are kept in centre form, and an arc of no length is left out.
pub fn parse_path(d: &str) -> Vec<Sub> {
    let b = d.as_bytes();
    let mut sc = Scan { s: d, i: 0 };
    let mut subs: Vec<Sub> = Vec::new();
    // the open subpath, as its index in subs
    let mut sub: Option<usize> = None;
    let mut cur = P { x: 0.0, y: 0.0 };
    // the command letter; 0 is none yet
    let mut cmd: u8 = 0;
    let mut last_cubic: Option<P> = None;
    let mut last_quad: Option<P> = None;
    let mut started = false;
    loop {
        if sc.done() {
            break;
        }
        let ch = b[sc.i];
        if ch.is_ascii_alphabetic() {
            if !b"MmLlHhVvCcSsQqTtAaZz".contains(&ch) {
                break;
            }
            cmd = ch;
            sc.i += 1;
        } else if cmd == 0 || cmd == b'Z' || cmd == b'z' {
            break;
        }
        if !started && cmd != b'M' && cmd != b'm' {
            break;
        }
        started = true;
        let rel = cmd.is_ascii_lowercase();
        let up = cmd.to_ascii_uppercase();
        let at = |cur: P, x: f64, y: f64| -> P {
            if rel {
                P { x: cur.x + x, y: cur.y + y }
            } else {
                P { x, y }
            }
        };
        let mut cubic_ctrl: Option<P> = None;
        let mut quad_ctrl: Option<P> = None;
        // ensure(): the open subpath, or a new one from the current point
        let ensure = |subs: &mut Vec<Sub>, sub: &mut Option<usize>, cur: P| -> usize {
            if let Some(i) = *sub {
                if !subs[i].closed {
                    return i;
                }
            }
            subs.push(Sub { start: cur, ops: Vec::new(), closed: false });
            *sub = Some(subs.len() - 1);
            subs.len() - 1
        };
        match up {
            b'Z' => {
                // a Z closes the subpath and the current point goes back to its start
                if let Some(i) = sub {
                    subs[i].closed = true;
                    cur = subs[i].start;
                }
                sub = None;
            }
            b'M' => {
                let Some(a) = sc.nums(2) else { break };
                let p = at(cur, a[0], a[1]);
                subs.push(Sub { start: p, ops: Vec::new(), closed: false });
                sub = Some(subs.len() - 1);
                cur = p;
                cmd = if rel { b'l' } else { b'L' };
            }
            b'L' => {
                let Some(a) = sc.nums(2) else { break };
                let p = at(cur, a[0], a[1]);
                let i = ensure(&mut subs, &mut sub, cur);
                subs[i].ops.push(Op::L { p });
                cur = p;
            }
            b'H' => {
                let Some(a) = sc.nums(1) else { break };
                let p = P { x: if rel { cur.x + a[0] } else { a[0] }, y: cur.y };
                let i = ensure(&mut subs, &mut sub, cur);
                subs[i].ops.push(Op::L { p });
                cur = p;
            }
            b'V' => {
                let Some(a) = sc.nums(1) else { break };
                let p = P { x: cur.x, y: if rel { cur.y + a[0] } else { a[0] } };
                let i = ensure(&mut subs, &mut sub, cur);
                subs[i].ops.push(Op::L { p });
                cur = p;
            }
            b'C' | b'S' => {
                let Some(a) = sc.nums(if up == b'C' { 6 } else { 4 }) else { break };
                let c1 = if up == b'C' {
                    at(cur, a[0], a[1])
                } else if let Some(lc) = last_cubic {
                    P { x: 2.0 * cur.x - lc.x, y: 2.0 * cur.y - lc.y }
                } else {
                    cur
                };
                let rest = if up == b'C' { 2 } else { 0 };
                let c2 = at(cur, a[rest], a[rest + 1]);
                let p = at(cur, a[rest + 2], a[rest + 3]);
                let i = ensure(&mut subs, &mut sub, cur);
                subs[i].ops.push(Op::C { p1: c1, p2: c2, p });
                cur = p;
                cubic_ctrl = Some(c2);
            }
            b'Q' | b'T' => {
                let Some(a) = sc.nums(if up == b'Q' { 4 } else { 2 }) else { break };
                let q = if up == b'Q' {
                    at(cur, a[0], a[1])
                } else if let Some(lq) = last_quad {
                    P { x: 2.0 * cur.x - lq.x, y: 2.0 * cur.y - lq.y }
                } else {
                    cur
                };
                let p = if up == b'Q' { at(cur, a[2], a[3]) } else { at(cur, a[0], a[1]) };
                let c1 = P { x: cur.x + (2.0 / 3.0) * (q.x - cur.x), y: cur.y + (2.0 / 3.0) * (q.y - cur.y) };
                let c2 = P { x: p.x + (2.0 / 3.0) * (q.x - p.x), y: p.y + (2.0 / 3.0) * (q.y - p.y) };
                let i = ensure(&mut subs, &mut sub, cur);
                subs[i].ops.push(Op::C { p1: c1, p2: c2, p });
                cur = p;
                quad_ctrl = Some(q);
            }
            b'A' => {
                let rx = sc.num();
                let ry = sc.num();
                let rot = sc.num();
                let fa = sc.flag();
                let fs = sc.flag();
                let x = sc.num();
                let y = sc.num();
                let (Some(rx), Some(ry), Some(rot), Some(fa), Some(fs), Some(x), Some(y)) = (rx, ry, rot, fa, fs, x, y) else {
                    break;
                };
                let p = at(cur, x, y);
                if p.x != cur.x || p.y != cur.y {
                    let arc = arc_center(cur, p, rx, ry, rot, fa, fs);
                    let i = ensure(&mut subs, &mut sub, cur);
                    match arc {
                        Some(a) => subs[i].ops.push(Op::A { cx: a.cx, cy: a.cy, rx: a.rx, ry: a.ry, phi: a.phi, t1: a.t1, dt: a.dt, p }),
                        None => subs[i].ops.push(Op::L { p }),
                    }
                    cur = p;
                }
            }
            _ => {}
        }
        last_cubic = cubic_ctrl;
        last_quad = quad_ctrl;
    }
    subs.retain(|s| !s.ops.is_empty());
    subs
}

/// A subpath as points in its own units: its curves sampled, an arc every 5.6 degrees (flatten).
pub fn flatten(sub: &Sub) -> Vec<P> {
    let mut out: Vec<P> = vec![sub.start];
    let mut c = sub.start;
    for op in &sub.ops {
        match *op {
            Op::L { p } => out.push(p),
            Op::C { p1, p2, p } => {
                for i in 1..=16 {
                    let t = i as f64 / 16.0;
                    let u = 1.0 - t;
                    out.push(P {
                        x: u * u * u * c.x + 3.0 * u * u * t * p1.x + 3.0 * u * t * t * p2.x + t * t * t * p.x,
                        y: u * u * u * c.y + 3.0 * u * u * t * p1.y + 3.0 * u * t * t * p2.y + t * t * t * p.y,
                    });
                }
            }
            Op::A { cx, cy, rx, ry, phi, t1, dt, p } => {
                let arc = ArcC { cx, cy, rx, ry, phi, t1, dt };
                let n = js::max(2.0, (dt.abs() / (std::f64::consts::PI / 32.0)).ceil());
                let mut i = 1.0;
                while i <= n {
                    out.push(if i == n { p } else { arc_pt(&arc, t1 + (dt * i) / n) });
                    i += 1.0;
                }
            }
        }
        c = match *op {
            Op::L { p } | Op::C { p, .. } | Op::A { p, .. } => p,
        };
    }
    out
}

/// A subpath that is one whole arc (a circle, or one arc segment) as an arc in the drawing's units (centre, radius,
/// start angle and sweep in degrees, counter-clockwise), when the transform keeps it a circle. None otherwise.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CircleArc {
    pub center: P,
    pub radius: f64,
    pub start: f64,
    pub sweep: f64,
}

pub fn circle_arc(sub: &Sub, m: M) -> Option<CircleArc> {
    if sub.ops.len() != 1 {
        return None;
    }
    let Op::A { cx, cy, rx, ry, phi, t1, dt, .. } = sub.ops[0] else {
        return None;
    };
    if dt == 0.0 {
        return None;
    }
    if (rx - ry).abs() > 1e-9 * js::max(rx, ry) || !keeps_circles(m) {
        return None;
    }
    let op = ArcC { cx, cy, rx, ry, phi, t1, dt };
    let center = apply_m(m, cx, cy);
    let radius = rx * js::hypot2(m[0], m[1]);
    let first = arc_pt(&op, t1);
    let p0 = apply_m(m, first.x, first.y);
    let start = js::rem(js::atan2(p0.y - center.y, p0.x - center.x) / DEG + 360.0, 360.0);
    let sign = if m[0] * m[3] - m[1] * m[2] < 0.0 { -1.0 } else { 1.0 };
    Some(CircleArc { center, radius, start, sweep: (sign * dt) / DEG })
}
