//! geoShapes.ts's sums for georeferencing, step for step as the TypeScript (the same float operations in the same order, and
//! the js:: maths, so the same values to the bit). Module 20: op 2001 graticuleLines (the whole graticule: every line inside
//! the outline, in pieces; labels are left to the TypeScript, which formats them), 2002 clippedLine (what of a line lies
//! inside an outline), 2003 greatCirclePath, 2004 geodesic (Vincenty's inverse), 2005 destination (Vincenty's direct),
//! 2006 constrainedEnd, 2007 eastNorth, 2008 drawingToGeo, 2009 geoToDrawing (each over a flat list of points: one
//! call per gesture), 2014 projected, 2015 unprojected, 2016 drawingAtEastNorth (one point each: the single-point
//! functions of geoShapes.ts). A georef crosses as eight numbers: lat, lon, north, system (0 pseudo-mercator, 1 utm, 2 local),
//! zone, zone given (0 or 1), south, south given (0 or 1). The projections the graticule needs (tmForward, projected,
//! drawingToGeo, ...) are copied here from geoShapes.ts; the TypeScript's own copies stay there for its callers.
//! georefThrough stays in TypeScript (its result keeps the caller's keys). Non-finite numbers are handed back to the
//! TypeScript, and so is a great circle with a step count that is not a whole number from 0 to 100000 (the TypeScript
//! throws there). A graticule whose reach is not finite is refused (null) in both bodies, since its loops would not end.

use crate::points2;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::{point_in_polygon, P};
use std::cmp::Ordering;

const RAD: f64 = std::f64::consts::PI / 180.0;
const A: f64 = 6378137.0;
const F: f64 = 1.0 / 298.257223563;
const B: f64 = A * (1.0 - F);
const UTM_K: f64 = 0.9996;
const UTM_EAST: f64 = 500000.0;
const UTM_SOUTH: f64 = 10000000.0;
/** degrees of a graticule's reach sampled for a line */
const LINE_STEPS: usize = 64;
/** a graticule asks for no more lines than this */
const MAX_LINES: f64 = 500.0;
/** the most steps a great circle takes (the TypeScript refuses more) */
const MAX_PATH_STEPS: f64 = 100000.0;

const PSEUDO: u8 = 0;
const LOCAL: u8 = 2;

#[derive(Clone, Copy)]
struct Ll {
    lat: f64,
    lon: f64,
}

#[derive(Clone, Copy)]
struct Geo {
    lat: f64,
    lon: f64,
    north: f64,
    system: u8,
    zone: Option<f64>,
    south: Option<bool>,
}

/** The series constants of geoShapes.ts, computed the way it computes them (its n ** k is Math.pow). */
struct Consts {
    rect: f64,
    alpha: [f64; 4],
    beta: [f64; 4],
    delta: [f64; 4],
    stretch: f64,
}

/// The series constants, computed once (they are the same every call; a single point's call paid for them each time).
fn consts() -> &'static Consts {
    static K: std::sync::OnceLock<Consts> = std::sync::OnceLock::new();
    K.get_or_init(consts_now)
}

fn consts_now() -> Consts {
    let n = F / (2.0 - F);
    let p = |x: f64, k: f64| js::pow(x, k);
    let rect = (A / (1.0 + n)) * (1.0 + (n * n) / 4.0 + p(n, 4.0) / 64.0 + p(n, 6.0) / 256.0);
    let alpha = [
        n / 2.0 - (2.0 * n * n) / 3.0 + (5.0 * p(n, 3.0)) / 16.0 + (41.0 * p(n, 4.0)) / 180.0,
        (13.0 * n * n) / 48.0 - (3.0 * p(n, 3.0)) / 5.0 + (557.0 * p(n, 4.0)) / 1440.0,
        (61.0 * p(n, 3.0)) / 240.0 - (103.0 * p(n, 4.0)) / 140.0,
        (49561.0 * p(n, 4.0)) / 161280.0,
    ];
    let beta = [
        n / 2.0 - (2.0 * n * n) / 3.0 + (37.0 * p(n, 3.0)) / 96.0 - p(n, 4.0) / 360.0,
        (n * n) / 48.0 + p(n, 3.0) / 15.0 - (437.0 * p(n, 4.0)) / 1440.0,
        (17.0 * p(n, 3.0)) / 480.0 - (37.0 * p(n, 4.0)) / 840.0,
        (4397.0 * p(n, 4.0)) / 161280.0,
    ];
    let delta = [
        2.0 * n - (2.0 * n * n) / 3.0 - 2.0 * p(n, 3.0) + (116.0 * p(n, 4.0)) / 45.0,
        (7.0 * n * n) / 3.0 - (8.0 * p(n, 3.0)) / 5.0 - (227.0 * p(n, 4.0)) / 45.0,
        (56.0 * p(n, 3.0)) / 15.0 - (136.0 * p(n, 4.0)) / 35.0,
        (4279.0 * p(n, 4.0)) / 630.0,
    ];
    let stretch = (2.0 * n.sqrt()) / (1.0 + n);
    Consts { rect, alpha, beta, delta, stretch }
}

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

fn num(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => hand_off("a number is not finite"),
    }
}

fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    let n = v.nums().ok_or_else(|| to_typescript("expected a list of numbers"))?;
    if n.iter().all(|x| x.is_finite()) {
        Ok(n)
    } else {
        hand_off("a number is not finite")
    }
}

fn pts_of(v: &Value) -> Result<Vec<P>, String> {
    Ok(points2(v)?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect())
}

fn geo_in(v: &Value) -> Result<Geo, String> {
    let n = nums_of(v)?;
    if n.len() != 8 {
        return hand_off("a georef is eight numbers");
    }
    Ok(Geo {
        lat: n[0],
        lon: n[1],
        north: n[2],
        system: n[3] as u8,
        zone: if n[5] != 0.0 { Some(n[4]) } else { None },
        south: if n[7] != 0.0 { Some(n[6] != 0.0) } else { None },
    })
}

/** utmZone in geoShapes.ts. */
fn utm_zone(lon: f64) -> f64 {
    js::min(60.0, js::max(1.0, ((lon + 180.0) / 6.0).floor() + 1.0))
}

/** tmForward in geoShapes.ts: metres east and north on a transverse Mercator (Krüger's series). */
fn tm_forward(kc: &Consts, p: Ll, lon0: f64, k: f64, east: f64, north: f64) -> P {
    let phi = p.lat * RAD;
    let dl = (p.lon - lon0) * RAD;
    let t = js::sinh(js::atanh(js::sin(phi)) - kc.stretch * js::atanh(kc.stretch * js::sin(phi)));
    let xi0 = js::atan2(t, js::cos(dl));
    let eta0 = js::atanh(js::sin(dl) / (1.0 + t * t).sqrt());
    let (mut xi, mut eta) = (xi0, eta0);
    for (i, &a) in kc.alpha.iter().enumerate() {
        let j = 2.0 * (i as f64 + 1.0);
        xi += a * js::sin(j * xi0) * js::cosh(j * eta0);
        eta += a * js::cos(j * xi0) * js::sinh(j * eta0);
    }
    P { x: east + k * kc.rect * eta, y: north + k * kc.rect * xi }
}

/** tmInverse in geoShapes.ts. */
fn tm_inverse(kc: &Consts, p: P, lon0: f64, k: f64, east: f64, north: f64) -> Ll {
    let xi = (p.y - north) / (k * kc.rect);
    let eta = (p.x - east) / (k * kc.rect);
    let (mut xi0, mut eta0) = (xi, eta);
    for (i, &b) in kc.beta.iter().enumerate() {
        let j = 2.0 * (i as f64 + 1.0);
        xi0 -= b * js::sin(j * xi) * js::cosh(j * eta);
        eta0 -= b * js::cos(j * xi) * js::sinh(j * eta);
    }
    let chi = js::asin(js::sin(xi0) / js::cosh(eta0));
    let mut phi = chi;
    for (i, &d) in kc.delta.iter().enumerate() {
        phi += d * js::sin(2.0 * (i as f64 + 1.0) * chi);
    }
    Ll { lat: phi / RAD, lon: lon0 + js::atan2(js::sinh(eta0), js::cos(xi0)) / RAD }
}

/** projected in geoShapes.ts: metres east and north in the drawing's coordinate system. */
fn projected(kc: &Consts, g: &Geo, p: Ll) -> P {
    if g.system == PSEUDO {
        return P { x: A * p.lon * RAD, y: A * js::log(js::tan(std::f64::consts::PI / 4.0 + (p.lat * RAD) / 2.0)) };
    }
    if g.system == LOCAL {
        return tm_forward(kc, p, g.lon, 1.0, 0.0, 0.0);
    }
    let zone = g.zone.unwrap_or_else(|| utm_zone(g.lon));
    let south = g.south.unwrap_or(g.lat < 0.0);
    tm_forward(kc, p, zone * 6.0 - 183.0, UTM_K, UTM_EAST, if south { UTM_SOUTH } else { 0.0 })
}

/** unprojected in geoShapes.ts: where metres east and north in the drawing's system are. */
fn unprojected(kc: &Consts, g: &Geo, p: P) -> Ll {
    if g.system == PSEUDO {
        return Ll { lat: (2.0 * js::atan(js::exp(p.y / A)) - std::f64::consts::PI / 2.0) / RAD, lon: p.x / A / RAD };
    }
    if g.system == LOCAL {
        return tm_inverse(kc, p, g.lon, 1.0, 0.0, 0.0);
    }
    let zone = g.zone.unwrap_or_else(|| utm_zone(g.lon));
    let south = g.south.unwrap_or(g.lat < 0.0);
    tm_inverse(kc, p, zone * 6.0 - 183.0, UTM_K, UTM_EAST, if south { UTM_SOUTH } else { 0.0 })
}

/// The georef's own frame: its origin's projection and the cosine and sine of its north. They depend on the georef alone,
/// so the last one is kept (a gesture or a batch asks many points of the same georef); the values are the same to the bit.
#[derive(Clone, Copy, PartialEq)]
struct Frame {
    lat: u64,
    lon: u64,
    north: u64,
    system: u8,
    zone: Option<u64>,
    south: Option<bool>,
}

thread_local! {
    static LAST_FRAME: std::cell::Cell<Option<(Frame, P, f64, f64)>> = const { std::cell::Cell::new(None) };
}

fn frame_of(kc: &Consts, g: &Geo) -> (P, f64, f64) {
    let key = Frame {
        lat: g.lat.to_bits(),
        lon: g.lon.to_bits(),
        north: g.north.to_bits(),
        system: g.system,
        zone: g.zone.map(f64::to_bits),
        south: g.south,
    };
    if let Some((k, o, c, s)) = LAST_FRAME.with(|f| f.get()) {
        if k == key {
            return (o, c, s);
        }
    }
    let o = projected(kc, g, Ll { lat: g.lat, lon: g.lon });
    let c = js::cos(g.north * RAD);
    let s = js::sin(g.north * RAD);
    LAST_FRAME.with(|f| f.set(Some((key, o, c, s))));
    (o, c, s)
}

/** eastNorth in geoShapes.ts: a drawing point's (mm) easting and northing. */
fn east_north(kc: &Consts, g: &Geo, p: P) -> P {
    let (o, c, s) = frame_of(kc, g);
    P { x: o.x + (p.x * c - p.y * s) / 1000.0, y: o.y + (p.x * s + p.y * c) / 1000.0 }
}

/** drawingAtEastNorth in geoShapes.ts. */
fn drawing_at_east_north(kc: &Consts, g: &Geo, en: P) -> P {
    let (o, c, s) = frame_of(kc, g);
    let e = (en.x - o.x) * 1000.0;
    let m = (en.y - o.y) * 1000.0;
    P { x: e * c + m * s, y: -e * s + m * c }
}

fn drawing_to_geo(kc: &Consts, g: &Geo, p: P) -> Ll {
    unprojected(kc, g, east_north(kc, g, p))
}

fn geo_to_drawing(kc: &Consts, g: &Geo, p: Ll) -> P {
    drawing_at_east_north(kc, g, projected(kc, g, p))
}

/** clippedLine in geoShapes.ts: what of a line lies inside an outline, in pieces. */
fn clipped_line(points: &[P], boundary: &[P]) -> Vec<Vec<P>> {
    let mut pieces: Vec<Vec<P>> = Vec::new();
    let mut open = false;
    for i in 0..points.len().saturating_sub(1) {
        let (p, q) = (points[i], points[i + 1]);
        let d = P { x: q.x - p.x, y: q.y - p.y };
        let mut cuts: Vec<f64> = vec![0.0, 1.0];
        for (k, &a) in boundary.iter().enumerate() {
            let b = boundary[(k + 1) % boundary.len()];
            let e = P { x: b.x - a.x, y: b.y - a.y };
            let det = d.x * e.y - d.y * e.x;
            if det.abs() < 1e-12 {
                continue;
            }
            let o = P { x: a.x - p.x, y: a.y - p.y };
            let t = (o.x * e.y - o.y * e.x) / det;
            let r = (o.x * d.y - o.y * d.x) / det;
            if t > 0.0 && t < 1.0 && r >= 0.0 && r <= 1.0 {
                cuts.push(t);
            }
        }
        cuts.sort_by(|x, y| x.partial_cmp(y).unwrap_or(Ordering::Equal));
        let at = |t: f64| P { x: p.x + d.x * t, y: p.y + d.y * t };
        for c in 0..cuts.len() - 1 {
            let (t0, t1) = (cuts[c], cuts[c + 1]);
            if t1 - t0 < 1e-9 {
                continue;
            }
            if point_in_polygon(at((t0 + t1) / 2.0), boundary) {
                if open {
                    if let Some(last) = pieces.last_mut() {
                        last.push(at(t1));
                    }
                } else {
                    pieces.push(vec![at(t0), at(t1)]);
                    open = true;
                }
            } else {
                open = false;
            }
        }
    }
    pieces
}

/** The graticule's parts: its start, its steps and its major count (the labels are the TypeScript's). */
struct Grat {
    lat: f64,
    lon: f64,
    step_lat: f64,
    step_lon: f64,
    major_every: f64,
}

struct Piece {
    meridian: bool,
    major: bool,
    value: f64,
    pts: Vec<P>,
}

/** graticuleLines in geoShapes.ts: the lines inside the outline, in pieces; None when it would take too many lines. */
fn graticule_lines(kc: &Consts, g: &Geo, boundary: &[P], t: &Grat) -> Option<Vec<Piece>> {
    // the outline's reach on the globe, from points along its edges
    let mut places: Vec<Ll> = Vec::new();
    for (i, &a) in boundary.iter().enumerate() {
        let b = boundary[(i + 1) % boundary.len()];
        for k in 0..16 {
            let kf = k as f64;
            places.push(drawing_to_geo(kc, g, P { x: a.x + ((b.x - a.x) * kf) / 16.0, y: a.y + ((b.y - a.y) * kf) / 16.0 }));
        }
    }
    let lats: Vec<f64> = places.iter().map(|p| p.lat).collect();
    let lons: Vec<f64> = places.iter().map(|p| p.lon).collect();
    let (lat0, lat1) = (js::min_of(&lats), js::max_of(&lats));
    let (lon0, lon1) = (js::min_of(&lons), js::max_of(&lons));
    let each_lon = [((lon0 - t.lon) / t.step_lon).ceil(), ((lon1 - t.lon) / t.step_lon).floor()];
    let each_lat = [((lat0 - t.lat) / t.step_lat).ceil(), ((lat1 - t.lat) / t.step_lat).floor()];
    // an outline whose reach is not a number (or is infinite) would loop without end in the TypeScript: refused in both
    if !places.is_empty() && !each_lon.iter().chain(each_lat.iter()).all(|x| x.is_finite()) {
        return None;
    }
    if each_lon[1] - each_lon[0] + each_lat[1] - each_lat[0] > MAX_LINES {
        return None;
    }
    let mut out: Vec<Piece> = Vec::new();
    let mut add = |meridian: bool, k: f64| {
        let value = if meridian { t.lon + k * t.step_lon } else { t.lat + k * t.step_lat };
        let mut line: Vec<P> = Vec::with_capacity(LINE_STEPS + 1);
        for i in 0..=LINE_STEPS {
            let f = i as f64 / LINE_STEPS as f64;
            let target = if meridian {
                Ll { lat: lat0 + (lat1 - lat0) * f, lon: value }
            } else {
                Ll { lat: value, lon: lon0 + (lon1 - lon0) * f }
            };
            line.push(geo_to_drawing(kc, g, target));
        }
        let major = ((k % t.major_every) + t.major_every) % t.major_every == 0.0;
        for pts in clipped_line(&line, boundary) {
            out.push(Piece { meridian, major, value, pts });
        }
    };
    let mut k = each_lon[0];
    while k <= each_lon[1] {
        add(true, k);
        k += 1.0;
    }
    let mut k = each_lat[0];
    while k <= each_lat[1] {
        add(false, k);
        k += 1.0;
    }
    Some(out)
}

/** unitOf in geoShapes.ts. */
fn unit_of(p: Ll) -> [f64; 3] {
    let phi = p.lat * RAD;
    let l = p.lon * RAD;
    [js::cos(phi) * js::cos(l), js::cos(phi) * js::sin(l), js::sin(phi)]
}

/** constrainedEnd in geoShapes.ts: None where the two points are the same (the TypeScript returns b itself). */
fn constrained_end(a: P, b: P) -> Option<P> {
    let d = js::hypot(&[b.x - a.x, b.y - a.y]);
    if d == 0.0 {
        return None;
    }
    let angle = js::atan2(b.y - a.y, b.x - a.x) / RAD;
    let mut best = 0.0;
    let mut k = -180.0;
    while k <= 180.0 {
        if !(k % 30.0 != 0.0 && k % 45.0 != 0.0) && (k - angle).abs() < (best - angle).abs() {
            best = k;
        }
        k += 15.0;
    }
    let r = (d * js::cos((best - angle) * RAD)) / 1.0;
    Some(P { x: a.x + r * js::cos(best * RAD), y: a.y + r * js::sin(best * RAD) })
}

/** greatCirclePath in geoShapes.ts: the places along the great circle, ends included; two ends when they are the same place. */
fn great_circle_path(a: Ll, b: Ll, steps: f64) -> Result<Vec<Ll>, String> {
    let u = unit_of(a);
    let v = unit_of(b);
    let angle = js::acos(js::min(1.0, js::max(-1.0, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])));
    if angle < 1e-12 {
        return Ok(vec![a, b]);
    }
    if !(steps >= 0.0 && steps.fract() == 0.0 && steps <= MAX_PATH_STEPS) {
        return hand_off("a great circle takes a whole number of steps");
    }
    let mut out: Vec<Ll> = Vec::with_capacity(steps as usize + 1);
    let mut i = 0.0;
    while i <= steps {
        let t = i / steps;
        let p = js::sin((1.0 - t) * angle) / js::sin(angle);
        let q = js::sin(t * angle) / js::sin(angle);
        let w = [p * u[0] + q * v[0], p * u[1] + q * v[1], p * u[2] + q * v[2]];
        out.push(Ll { lat: js::atan2(w[2], js::hypot(&[w[0], w[1]])) / RAD, lon: js::atan2(w[1], w[0]) / RAD });
        i += 1.0;
    }
    out[0] = a;
    let last = steps as usize;
    out[last] = b;
    Ok(out)
}

/** geodesic in geoShapes.ts: Vincenty's inverse, distance (m), azimuth and arrival (degrees). */
fn geodesic(a: Ll, b: Ll) -> [f64; 3] {
    let l = (b.lon - a.lon) * RAD;
    let u1 = js::atan((1.0 - F) * js::tan(a.lat * RAD));
    let u2 = js::atan((1.0 - F) * js::tan(b.lat * RAD));
    let (s_u1, c_u1, s_u2, c_u2) = (js::sin(u1), js::cos(u1), js::sin(u2), js::cos(u2));
    let mut lambda = l;
    for _ in 0..200 {
        let sl = js::sin(lambda);
        let cl = js::cos(lambda);
        let sin_sigma = js::hypot(&[c_u2 * sl, c_u1 * s_u2 - s_u1 * c_u2 * cl]);
        if sin_sigma == 0.0 {
            return [0.0, 0.0, 0.0];
        }
        let cos_sigma = s_u1 * s_u2 + c_u1 * c_u2 * cl;
        let sigma = js::atan2(sin_sigma, cos_sigma);
        let sin_alpha = (c_u1 * c_u2 * sl) / sin_sigma;
        let cos2_alpha = 1.0 - sin_alpha * sin_alpha;
        let cos2_mid = if cos2_alpha == 0.0 { 0.0 } else { cos_sigma - (2.0 * s_u1 * s_u2) / cos2_alpha };
        let c = (F / 16.0) * cos2_alpha * (4.0 + F * (4.0 - 3.0 * cos2_alpha));
        let next = l + (1.0 - c) * F * sin_alpha * (sigma + c * sin_sigma * (cos2_mid + c * cos_sigma * (-1.0 + 2.0 * cos2_mid * cos2_mid)));
        if (next - lambda).abs() < 1e-12 {
            let u2sq = (cos2_alpha * (A * A - B * B)) / (B * B);
            let aa = 1.0 + (u2sq / 16384.0) * (4096.0 + u2sq * (-768.0 + u2sq * (320.0 - 175.0 * u2sq)));
            let bb = (u2sq / 1024.0) * (256.0 + u2sq * (-128.0 + u2sq * (74.0 - 47.0 * u2sq)));
            let d_sigma = bb
                * sin_sigma
                * (cos2_mid + (bb / 4.0) * (cos_sigma * (-1.0 + 2.0 * cos2_mid * cos2_mid) - (bb / 6.0) * cos2_mid * (-3.0 + 4.0 * sin_sigma * sin_sigma) * (-3.0 + 4.0 * cos2_mid * cos2_mid)));
            let az = js::atan2(c_u2 * js::sin(next), c_u1 * s_u2 - s_u1 * c_u2 * js::cos(next)) / RAD;
            let end = js::atan2(c_u1 * js::sin(next), -s_u1 * c_u2 + c_u1 * s_u2 * js::cos(next)) / RAD;
            return [B * aa * (sigma - d_sigma), (az + 360.0) % 360.0, (end + 360.0) % 360.0];
        }
        lambda = next;
    }
    let (va, vb) = (unit_of(a), unit_of(b));
    let angle = js::atan2(
        js::hypot(&[va[1] * vb[2] - va[2] * vb[1], va[2] * vb[0] - va[0] * vb[2], va[0] * vb[1] - va[1] * vb[0]]),
        va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2],
    );
    let az = js::atan2(js::sin(l) * js::cos(b.lat * RAD), js::cos(a.lat * RAD) * js::sin(b.lat * RAD) - js::sin(a.lat * RAD) * js::cos(b.lat * RAD) * js::cos(l)) / RAD;
    [angle * ((2.0 * A + B) / 3.0), (az + 360.0) % 360.0, (az + 360.0) % 360.0]
}

/** destination in geoShapes.ts: Vincenty's direct, where a distance (m) along an azimuth (degrees) from a place ends. */
fn destination(a: Ll, azimuth: f64, distance: f64) -> Ll {
    let alpha = azimuth * RAD;
    let u1 = js::atan((1.0 - F) * js::tan(a.lat * RAD));
    let (s_u1, c_u1) = (js::sin(u1), js::cos(u1));
    let sigma1 = js::atan2(js::tan(u1), js::cos(alpha));
    let sin_alpha = c_u1 * js::sin(alpha);
    let cos2_alpha = 1.0 - sin_alpha * sin_alpha;
    let u2sq = (cos2_alpha * (A * A - B * B)) / (B * B);
    let aa = 1.0 + (u2sq / 16384.0) * (4096.0 + u2sq * (-768.0 + u2sq * (320.0 - 175.0 * u2sq)));
    let bb = (u2sq / 1024.0) * (256.0 + u2sq * (-128.0 + u2sq * (74.0 - 47.0 * u2sq)));
    let mut sigma = distance / (B * aa);
    let mut cos2_mid = 0.0;
    for _ in 0..100 {
        cos2_mid = js::cos(2.0 * sigma1 + sigma);
        let s = js::sin(sigma);
        let c = js::cos(sigma);
        let d_sigma = bb * s * (cos2_mid + (bb / 4.0) * (c * (-1.0 + 2.0 * cos2_mid * cos2_mid) - (bb / 6.0) * cos2_mid * (-3.0 + 4.0 * s * s) * (-3.0 + 4.0 * cos2_mid * cos2_mid)));
        let next = distance / (B * aa) + d_sigma;
        if (next - sigma).abs() < 1e-12 {
            sigma = next;
            break;
        }
        sigma = next;
    }
    let s = js::sin(sigma);
    let c = js::cos(sigma);
    let x = s_u1 * s - c_u1 * c * js::cos(alpha);
    let lat = js::atan2(s_u1 * c + c_u1 * s * js::cos(alpha), (1.0 - F) * js::hypot(&[sin_alpha, x]));
    let lambda = js::atan2(s * js::sin(alpha), c_u1 * c - s_u1 * s * js::cos(alpha));
    let cc = (F / 16.0) * cos2_alpha * (4.0 + F * (4.0 - 3.0 * cos2_alpha));
    let l = lambda - (1.0 - cc) * F * sin_alpha * (sigma + cc * s * (cos2_mid + cc * c * (-1.0 + 2.0 * cos2_mid * cos2_mid)));
    Ll { lat: lat / RAD, lon: a.lon + l / RAD }
}

/// georefThrough in geoShapes.ts: six passes bring the drawing point to `place`, keeping the system and the angle (a
/// local system's meridian goes with the origin, so it is found by going round). Returns the final lat and lon.
fn georef_through(kc: &Consts, g: &Geo, at: P, place: Ll) -> Ll {
    let rad = std::f64::consts::PI / 180.0;
    let c = js::cos(g.north * rad);
    let s = js::sin(g.north * rad);
    let offset = P { x: (at.x * c - at.y * s) / 1000.0, y: (at.x * s + at.y * c) / 1000.0 };
    let mut out = Geo { lat: place.lat, lon: place.lon, ..*g };
    for _ in 0..6 {
        let en = projected(kc, &out, place);
        let u = unprojected(kc, &out, P { x: en.x - offset.x, y: en.y - offset.y });
        out.lat = u.lat;
        out.lon = u.lon;
    }
    Ll { lat: out.lat, lon: out.lon }
}

fn ll_of(lat: f64, lon: f64) -> Ll {
    Ll { lat, lon }
}

fn pieces_value(pieces: &[Piece]) -> Value {
    let mut f = vec![pieces.len() as f64];
    for p in pieces {
        f.extend_from_slice(&[p.meridian as u8 as f64, p.major as u8 as f64, p.value, p.pts.len() as f64]);
        f.extend(p.pts.iter().flat_map(|q| [q.x, q.y]));
    }
    Value::F64s(f)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let g = geo_in(input.at(0))?;
            let boundary = pts_of(input.at(1))?;
            let n = nums_of(input.at(2))?;
            if n.len() != 5 {
                return hand_off("the graticule is five numbers");
            }
            let t = Grat { lat: n[0], lon: n[1], step_lat: n[2], step_lon: n[3], major_every: n[4] };
            let kc = consts();
            Ok(match graticule_lines(&kc, &g, &boundary, &t) {
                Some(pieces) => pieces_value(&pieces),
                None => Value::Null,
            })
        }
        2 => {
            let points = pts_of(input.at(0))?;
            let boundary = pts_of(input.at(1))?;
            let mut f = vec![];
            let pieces = clipped_line(&points, &boundary);
            f.push(pieces.len() as f64);
            for p in &pieces {
                f.push(p.len() as f64);
                f.extend(p.iter().flat_map(|q| [q.x, q.y]));
            }
            Ok(Value::F64s(f))
        }
        3 => {
            let (a, b) = (ll_of(num(input.at(0))?, num(input.at(1))?), ll_of(num(input.at(2))?, num(input.at(3))?));
            let steps = num(input.at(4))?;
            let path = great_circle_path(a, b, steps)?;
            Ok(Value::F64s(path.iter().flat_map(|p| [p.lat, p.lon]).collect()))
        }
        4 => {
            let (a, b) = (ll_of(num(input.at(0))?, num(input.at(1))?), ll_of(num(input.at(2))?, num(input.at(3))?));
            Ok(Value::F64s(geodesic(a, b).to_vec()))
        }
        5 => {
            let a = ll_of(num(input.at(0))?, num(input.at(1))?);
            let d = destination(a, num(input.at(2))?, num(input.at(3))?);
            Ok(Value::F64s(vec![d.lat, d.lon]))
        }
        6 => {
            let (a, b) = (P { x: num(input.at(0))?, y: num(input.at(1))? }, P { x: num(input.at(2))?, y: num(input.at(3))? });
            Ok(match constrained_end(a, b) {
                Some(p) => Value::F64s(vec![p.x, p.y]),
                None => Value::F64s(vec![]),
            })
        }
        7 => {
            let g = geo_in(input.at(0))?;
            let pts = nums_of(input.at(1))?;
            let kc = consts();
            let mut out = Vec::with_capacity(pts.len());
            for q in pts.chunks_exact(2) {
                let e = east_north(&kc, &g, P { x: q[0], y: q[1] });
                out.push(e.x);
                out.push(e.y);
            }
            Ok(Value::F64s(out))
        }
        8 => {
            let g = geo_in(input.at(0))?;
            let pts = nums_of(input.at(1))?;
            let kc = consts();
            let mut out = Vec::with_capacity(pts.len());
            for q in pts.chunks_exact(2) {
                let l = drawing_to_geo(&kc, &g, P { x: q[0], y: q[1] });
                out.push(l.lat);
                out.push(l.lon);
            }
            Ok(Value::F64s(out))
        }
        9 => {
            let g = geo_in(input.at(0))?;
            let pts = nums_of(input.at(1))?;
            let kc = consts();
            let mut out = Vec::with_capacity(pts.len());
            for q in pts.chunks_exact(2) {
                let d = geo_to_drawing(&kc, &g, Ll { lat: q[0], lon: q[1] });
                out.push(d.x);
                out.push(d.y);
            }
            Ok(Value::F64s(out))
        }
        // georefThrough(georef, at, place): the georef that puts drawing point `at` at `place`, the six passes in one
        // call; returns the final georef's lat and lon (the TypeScript keeps the caller's other keys)
        13 => {
            let g = geo_in(input.at(0))?;
            let at = nums_of(input.at(1))?;
            let place = nums_of(input.at(2))?;
            if at.len() != 2 || place.len() != 2 {
                return hand_off("a point and a place are two numbers each");
            }
            let kc = consts();
            let l = georef_through(&kc, &g, P { x: at[0], y: at[1] }, Ll { lat: place[0], lon: place[1] });
            Ok(Value::F64s(vec![l.lat, l.lon]))
        }
        // projected(georef, place): a place's metres east and north in the drawing's system (one point of 2009's maths)
        14 => {
            let g = geo_in(input.at(0))?;
            let q = nums_of(input.at(1))?;
            if q.len() != 2 {
                return hand_off("a place is two numbers");
            }
            let kc = consts();
            let p = projected(&kc, &g, Ll { lat: q[0], lon: q[1] });
            Ok(Value::F64s(vec![p.x, p.y]))
        }
        // unprojected(georef, point): the place of a point of the drawing's system's metres (one point of 2008's maths)
        15 => {
            let g = geo_in(input.at(0))?;
            let q = nums_of(input.at(1))?;
            if q.len() != 2 {
                return hand_off("a point is two numbers");
            }
            let kc = consts();
            let l = unprojected(&kc, &g, P { x: q[0], y: q[1] });
            Ok(Value::F64s(vec![l.lat, l.lon]))
        }
        // drawingAtEastNorth(georef, en): the drawing point at an easting and northing (one point of 2009's maths)
        16 => {
            let g = geo_in(input.at(0))?;
            let q = nums_of(input.at(1))?;
            if q.len() != 2 {
                return hand_off("a point is two numbers");
            }
            let kc = consts();
            let p = drawing_at_east_north(&kc, &g, P { x: q[0], y: q[1] });
            Ok(Value::F64s(vec![p.x, p.y]))
        }
        _ => Err(format!("no geo operation {own}")),
    }
}

/// The fast lane (lib.rs `fast`): the one-point forms, ops 2007 to 2009 and 2014 to 2016, with the georef's eight numbers
/// then the point's two (input length 10, the TypeScript's flatGeo then the point). The same functions as the general
/// call, so the answers are the same to the bit; a non-finite number is left to the TypeScript (false).
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.len() != 10 || !input.iter().all(|x| x.is_finite()) {
        return false;
    }
    let g = Geo {
        lat: input[0],
        lon: input[1],
        north: input[2],
        system: input[3] as u8,
        zone: if input[5] != 0.0 { Some(input[4]) } else { None },
        south: if input[7] != 0.0 { Some(input[6] != 0.0) } else { None },
    };
    let (a, b) = (input[8], input[9]);
    let kc = consts();
    match op {
        2007 => {
            let e = east_north(kc, &g, P { x: a, y: b });
            out.extend_from_slice(&[e.x, e.y]);
        }
        2008 => {
            let l = drawing_to_geo(kc, &g, P { x: a, y: b });
            out.extend_from_slice(&[l.lat, l.lon]);
        }
        2009 => {
            let d = geo_to_drawing(kc, &g, Ll { lat: a, lon: b });
            out.extend_from_slice(&[d.x, d.y]);
        }
        2014 => {
            let p = projected(kc, &g, Ll { lat: a, lon: b });
            out.extend_from_slice(&[p.x, p.y]);
        }
        2015 => {
            let l = unprojected(kc, &g, P { x: a, y: b });
            out.extend_from_slice(&[l.lat, l.lon]);
        }
        2016 => {
            let p = drawing_at_east_north(kc, &g, P { x: a, y: b });
            out.extend_from_slice(&[p.x, p.y]);
        }
        _ => return false,
    }
    true
}
