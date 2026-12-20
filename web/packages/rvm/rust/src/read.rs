//! The AVEVA RVM reader (../src/read.ts): readRvm and parseRvmAtt, step for step, with JavaScript's own number and
//! text rules (rodeo_format::js). read.ts says what each step is for; this follows it line for line. Its order of
//! reads, its checks and its messages are the TypeScript's, and so are the keys of every object it gives back.

use rodeo_format::earcut::earcut;
use rodeo_format::geometry::triangulate;
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

type V3 = [f64; 3];
type Tri = [V3; 3];

/// The file's own .att text, as a string or as its bytes (decoded as UTF-8, as TextDecoder does).
#[derive(Clone, Copy)]
pub enum Att<'a> {
    Text(&'a str),
    Bytes(&'a [u8]),
}

/// AVEVA's name of each material number (rvmparser's Colorizer table: 1 to 64, then 206 to 255).
fn material_name(m: u32) -> Option<&'static str> {
    Some(match m {
        1 => "Black", 2 => "Red", 3 => "Orange", 4 => "Yellow",
        5 => "Green", 6 => "Cyan", 7 => "Blue", 8 => "Magenta",
        9 => "Brown", 10 => "White", 11 => "Salmon", 12 => "LightGrey",
        13 => "Grey", 14 => "Plum", 15 => "WhiteSmoke", 16 => "Maroon",
        17 => "SpringGreen", 18 => "Wheat", 19 => "Gold", 20 => "RoyalBlue",
        21 => "LightGold", 22 => "DeepPink", 23 => "ForestGreen", 24 => "BrightOrange",
        25 => "Ivory", 26 => "Chocolate", 27 => "SteelBlue", 28 => "White",
        29 => "Midnight", 30 => "NavyBlue", 31 => "Pink", 32 => "CoralRed",
        33 => "Black", 34 => "Red", 35 => "Orange", 36 => "Yellow",
        37 => "Green", 38 => "Cyan", 39 => "Blue", 40 => "Magenta",
        41 => "Brown", 42 => "White", 43 => "Salmon", 44 => "LightGrey",
        45 => "Grey", 46 => "Plum", 47 => "WhiteSmoke", 48 => "Maroon",
        49 => "SpringGreen", 50 => "Wheat", 51 => "Gold", 52 => "RoyalBlue",
        53 => "LightGold", 54 => "DeepPink", 55 => "ForestGreen", 56 => "BrightOrange",
        57 => "Ivory", 58 => "Chocolate", 59 => "SteelBlue", 60 => "White",
        61 => "Midnight", 62 => "NavyBlue", 63 => "Pink", 64 => "CoralRed",
        206 => "Black", 207 => "White", 208 => "WhiteSmoke", 209 => "Ivory",
        210 => "Grey", 211 => "LightGrey", 212 => "DarkGrey", 213 => "DarkSlate",
        214 => "Red", 215 => "BrightRed", 216 => "CoralRed", 217 => "Tomato",
        218 => "Plum", 219 => "DeepPink", 220 => "Pink", 221 => "Salmon",
        222 => "Orange", 223 => "BrightOrange", 224 => "OrangeRed", 225 => "Maroon",
        226 => "Yellow", 227 => "Gold", 228 => "LightYellow", 229 => "LightGold",
        230 => "YellowGreen", 231 => "SpringGreen", 232 => "Green", 233 => "ForestGreen",
        234 => "DarkGreen", 235 => "Cyan", 236 => "Turquoise", 237 => "Aquamarine",
        238 => "Blue", 239 => "RoyalBlue", 240 => "NavyBlue", 241 => "PowderBlue",
        242 => "Midnight", 243 => "SteelBlue", 244 => "Indigo", 245 => "Mauve",
        246 => "Violet", 247 => "Magenta", 248 => "Beige", 249 => "Wheat",
        250 => "Tan", 251 => "SandyBrown", 252 => "Brown", 253 => "Khaki",
        254 => "Chocolate", 255 => "DarkBrown",
        _ => return None,
    })
}

/// The colour of each name, 0xRRGGBB (the grey a file's top takes is Default).
fn name_rgb(name: &str) -> Option<u32> {
    Some(match name {
        "Aquamarine" => 0x75edc6, "Beige" => 0xf4f4db, "Black" => 0x000000, "Blue" => 0x0000cc,
        "BlueGrey" => 0x687c93, "BrightOrange" => 0xffa500, "BrightRed" => 0xff0000, "Brown" => 0xcc2b2b,
        "Chocolate" => 0xed7521, "CoralRed" => 0xcc5b44, "Cyan" => 0x00eded, "DarkBrown" => 0x8c4414,
        "DarkGreen" => 0x2d4f2d, "DarkGrey" => 0x518c8c, "DarkSlate" => 0x2d4f4f, "DeepPink" => 0xed1189,
        "ForestGreen" => 0x238e23, "Gold" => 0xedc933, "Green" => 0x00cc00, "Grey" => 0xa8a8a8,
        "Indigo" => 0x330066, "Ivory" => 0xedede0, "Khaki" => 0x9e9e5e, "LightGold" => 0xede8aa,
        "LightGrey" => 0xbfbfbf, "LightYellow" => 0xededd1, "Magenta" => 0xdd00dd, "Maroon" => 0x8e236b,
        "Mauve" => 0x660099, "Midnight" => 0x2d2d4f, "NavyBlue" => 0x00007f, "Orange" => 0xed9900,
        "OrangeRed" => 0xff7f00, "Pink" => 0xcc919e, "Plum" => 0x8c668c, "PowderBlue" => 0xafe0e5,
        "Red" => 0xcc0000, "RoyalBlue" => 0x4775ff, "Salmon" => 0xf97f70, "SandyBrown" => 0xf4a55e,
        "SpringGreen" => 0x00ff7f, "SteelBlue" => 0x4782b5, "Tan" => 0xdb9370, "Tomato" => 0xff6347,
        "Turquoise" => 0x00bfcc, "Violet" => 0xed82ed, "Wheat" => 0xf4ddb2, "White" => 0xffffff,
        "WhiteSmoke" => 0xf4f4f4, "Yellow" => 0xcccc00, "YellowGreen" => 0x99cc33,
        "Default" => 0x787878,
        _ => return None,
    })
}

const DEFAULT_COLOUR: u32 = 0x787878;
/** The greatest distance, in millimetres, that a curved primitive's flat facets may sit from its true surface. */
const SAG_MM: f64 = 0.5;
const MIN_SAMPLES: usize = 3;
const MAX_SAMPLES: usize = 720;
/// The most rings a sphere-based shape may have, as many as a ring's samples (read.ts's MAX_RINGS).
const MAX_RINGS: f64 = MAX_SAMPLES as f64;
const MAX_DEPTH: usize = 256;
const TWO_PI: f64 = 2.0 * std::f64::consts::PI;
const PI: f64 = std::f64::consts::PI;

/// How many of each primitive's numbers follow its matrix and bounding box, by kind (1 to 10).
fn params_by_kind(kind: u32) -> Option<usize> {
    Some(match kind {
        1 => 7, 2 => 3, 3 => 4, 4 => 3, 5 => 2, 6 => 2, 7 => 9, 8 => 2, 9 => 1, 10 => 2,
        _ => return None,
    })
}

fn kind_name(kind: u32) -> Option<&'static str> {
    Some(match kind {
        1 => "pyramid",
        2 => "box",
        3 => "rectangular torus",
        4 => "circular torus",
        5 => "elliptical dish",
        6 => "spherical dish",
        7 => "snout",
        8 => "cylinder",
        9 => "sphere",
        10 => "line",
        11 => "facet group",
        _ => return None,
    })
}

/// A group while it is read: its colour and transparency as they inherit, its parts by colour and transparency, its
/// lines and its groups.
struct Build {
    name: String,
    colour: u32,
    transparency: u32,
    parts: Vec<PartBuild>,
    /// (colour, transparency) to the index in `parts`: a lookup only, never iterated
    part_index: HashMap<(u32, u32), usize>,
    lines: Vec<[f64; 6]>,
    groups: Vec<Build>,
}

impl Build {
    fn new(name: &str, colour: u32, transparency: u32) -> Build {
        Build { name: name.to_string(), colour, transparency, parts: Vec::new(), part_index: HashMap::new(), lines: Vec::new(), groups: Vec::new() }
    }
}

/// A part's faces with the colour and opacity its group gave it; opacity is None when the part is opaque.
struct PartBuild {
    colour: u32,
    opacity: Option<f64>,
    faces: Vec<[f64; 9]>,
}

/// A chunk's id, and the offset of the chunk after it.
struct Header {
    id: String,
    next: u32,
}

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn norm(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// A point through a primitive's matrix: the 3 by 4 matrix's columns, the first three numbers the x axis's image, then y, z and the origin.
fn xf(m: &[f64; 12], p: V3) -> V3 {
    [
        m[0] * p[0] + m[3] * p[1] + m[6] * p[2] + m[9],
        m[1] * p[0] + m[4] * p[1] + m[7] * p[2] + m[10],
        m[2] * p[0] + m[5] * p[1] + m[8] * p[2] + m[11],
    ]
}

/// The largest length of the matrix's three axes: the scale that sizes a curved primitive's facets.
fn matrix_scale(m: &[f64; 12]) -> f64 {
    js::max_of(&[js::hypot3(m[0], m[1], m[2]), js::hypot3(m[3], m[4], m[5]), js::hypot3(m[6], m[7], m[8])])
}

/// The number of facets for an arc of `arc` radians on a circle of `radius`, so that no facet sits further than SAG_MM from its arc.
fn arc_segments(arc: f64, radius: f64, scale: f64) -> usize {
    let r = radius.abs() * scale;
    let mut n = MIN_SAMPLES as f64;
    if r > SAG_MM {
        // a chord that subtends `step` sits sagitta r (1 - cos(step / 2)) from the arc
        let step = 2.0 * js::acos(1.0 - SAG_MM / r);
        n = (arc.abs() / step).ceil();
    }
    let n = if n.is_finite() { n } else { MIN_SAMPLES as f64 };
    js::min(MAX_SAMPLES as f64, js::max(MIN_SAMPLES as f64, n)) as usize
}

/// A triangle turned, if need be, so that its normal points the way `want` does.
fn orient_to(t: Tri, want: V3) -> Tri {
    let n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    if dot(n, want) < 0.0 {
        [t[0], t[2], t[1]]
    } else {
        t
    }
}

/// A convex ring's cap: a fan from its first point, each triangle facing `want`.
fn cap_fan(ring: &[V3], want: V3, out: &mut Vec<Tri>) {
    let mut i = 1;
    while i + 1 < ring.len() {
        out.push(orient_to([ring[0], ring[i], ring[i + 1]], want));
        i += 1;
    }
}

/// Two triangles for the quad a, b, c, d (in order around it).
fn quad(a: V3, b: V3, c: V3, d: V3) -> [Tri; 2] {
    [[a, b, c], [c, d, a]]
}

/// The rings of a sphere-based shape, zipped into triangles: each point of one ring with the nearest point of the next.
fn zip(a: &[V3], b: &[V3], out: &mut Vec<Tri>) {
    let na = a.len();
    let nb = b.len();
    // a ring with no points (a corrupt radius gives one) makes no triangles, as read.ts's zip does
    if na == 0 || nb == 0 {
        return;
    }
    let mut i = 0;
    let mut j = 0;
    while i < na || j < nb {
        if j >= nb || (i < na && ((i + 1) as f64) / (na as f64) <= ((j + 1) as f64) / (nb as f64)) {
            out.push([a[i], a[(i + 1) % na], b[j % nb]]);
            i += 1;
        } else {
            out.push([a[i % na], b[(j + 1) % nb], b[j % nb]]);
            j += 1;
        }
    }
}

/// Box: six faces, each a quad, from its lengths along x, y and z (centred on the origin).
fn box_shape(lx: f64, ly: f64, lz: f64) -> Vec<Tri> {
    let xp = lx / 2.0;
    let yp = ly / 2.0;
    let zp = lz / 2.0;
    let xm = -xp;
    let ym = -yp;
    let zm = -zp;
    let faces: [[V3; 4]; 6] = [
        [[xm, ym, zp], [xm, yp, zp], [xm, yp, zm], [xm, ym, zm]],
        [[xp, ym, zm], [xp, yp, zm], [xp, yp, zp], [xp, ym, zp]],
        [[xp, ym, zm], [xp, ym, zp], [xm, ym, zp], [xm, ym, zm]],
        [[xm, yp, zm], [xm, yp, zp], [xp, yp, zp], [xp, yp, zm]],
        [[xm, yp, zm], [xp, yp, zm], [xp, ym, zm], [xm, ym, zm]],
        [[xm, ym, zp], [xp, ym, zp], [xp, yp, zp], [xm, yp, zp]],
    ];
    let mut out = Vec::with_capacity(12);
    for f in faces {
        out.extend(quad(f[0], f[1], f[2], f[3]));
    }
    out
}

/// Pyramid: a frustum of a rectangle on a rectangle, its bottom and top centres moved by the offset, with its caps.
fn pyramid_shape(bottom: [f64; 2], top: [f64; 2], offset: [f64; 2], height: f64) -> Vec<Tri> {
    let bx = bottom[0] / 2.0;
    let by = bottom[1] / 2.0;
    let tx = top[0] / 2.0;
    let ty = top[1] / 2.0;
    let ox = offset[0] / 2.0;
    let oy = offset[1] / 2.0;
    let h2 = height / 2.0;
    let q0: [V3; 4] = [[-bx - ox, -by - oy, -h2], [bx - ox, -by - oy, -h2], [bx - ox, by - oy, -h2], [-bx - ox, by - oy, -h2]];
    let q1: [V3; 4] = [[-tx + ox, -ty + oy, h2], [tx + ox, -ty + oy, h2], [tx + ox, ty + oy, h2], [-tx + ox, ty + oy, h2]];
    let mut out = Vec::new();
    for i in 0..4 {
        let ii = (i + 1) & 3;
        out.extend(quad(q0[i], q0[ii], q1[ii], q1[i]));
    }
    out.extend(quad(q0[3], q0[2], q0[1], q0[0]));
    out.extend(quad(q1[0], q1[1], q1[2], q1[3]));
    out
}

/// Rectangular torus: a rectangle (radius from inner to outer, height) swept through the angle, with its two ends capped when open.
fn rectangular_torus_shape(inner: f64, outer: f64, height: f64, angle: f64, scale: f64) -> Vec<Tri> {
    let seg = arc_segments(angle, outer, scale);
    let h2 = height / 2.0;
    let section: [[f64; 2]; 4] = [[outer, -h2], [inner, -h2], [inner, h2], [outer, h2]];
    let at = |i: usize| -> [V3; 4] {
        let th = (angle * i as f64) / seg as f64;
        let c = js::cos(th);
        let s = js::sin(th);
        section.map(|[r, z]| [r * c, r * s, z])
    };
    let mut out = Vec::new();
    let mut prev = at(0);
    for i in 0..seg {
        let a = prev;
        let b = at(i + 1);
        for k in 0..4 {
            let kk = (k + 1) & 3;
            out.extend(quad(a[k], a[kk], b[kk], b[k]));
        }
        prev = b;
    }
    if angle < TWO_PI - 1e-9 {
        let first = at(0);
        let last = at(seg);
        let e = angle;
        out.push(orient_to([first[0], first[2], first[1]], [0.0, -1.0, 0.0]));
        out.push(orient_to([first[2], first[0], first[3]], [0.0, -1.0, 0.0]));
        out.push(orient_to([last[0], last[1], last[2]], [-js::sin(e), js::cos(e), 0.0]));
        out.push(orient_to([last[2], last[3], last[0]], [-js::sin(e), js::cos(e), 0.0]));
    }
    out
}

/// Circular torus: a circle of radius `radius` at `offset` from the axis, swept through the angle; a full turn has no caps.
fn circular_torus_shape(offset: f64, radius: f64, angle: f64, scale: f64) -> Vec<Tri> {
    let seg_l = arc_segments(angle, offset + radius, scale);
    let seg_s = arc_segments(TWO_PI, radius, scale);
    // the points on the grid of (u, v): u along the sweep (0..=seg_l), v around the circle (0..seg_s), each computed once
    let mut grid: Vec<V3> = Vec::with_capacity((seg_l + 1) * seg_s);
    for u in 0..=seg_l {
        for v in 0..seg_s {
            let th = (angle * u as f64) / seg_l as f64;
            let ph = (TWO_PI * v as f64) / seg_s as f64;
            let ring = radius * js::cos(ph) + offset;
            grid.push([ring * js::cos(th), ring * js::sin(th), radius * js::sin(ph)]);
        }
    }
    let point = |u: usize, v: usize| grid[u * seg_s + v];
    let mut out = Vec::new();
    for u in 0..seg_l {
        for v in 0..seg_s {
            out.extend(quad(point(u, v), point(u + 1, v), point(u + 1, (v + 1) % seg_s), point(u, (v + 1) % seg_s)));
        }
    }
    if angle < TWO_PI - 1e-9 {
        let ring0: Vec<V3> = (0..seg_s).map(|v| point(0, v)).collect();
        let ring_n: Vec<V3> = (0..seg_s).map(|v| point(seg_l, v)).collect();
        cap_fan(&ring0, [0.0, -1.0, 0.0], &mut out);
        cap_fan(&ring_n, [-js::sin(angle), js::cos(angle), 0.0], &mut out);
    }
    out
}

/// A surface of revolution about z from a sphere: `radius` the sphere's, `arc` the angle from its top pole, `shift` where its
/// centre lies, `scaleZ` how it is stretched up (an ellipsoid's height over its base radius). Used for an elliptical dish, a
/// spherical dish and a sphere; a dish's rim is left open, as rvmparser leaves it.
fn sphere_shape(radius: f64, arc_in: f64, shift: f64, scale_z_in: f64, scale: f64) -> Vec<Tri> {
    let scale_z = if scale_z_in.is_finite() { scale_z_in } else { 0.0 };
    let s = arc_segments(TWO_PI, radius, scale) as f64;
    let is_sphere = arc_in >= PI - 1e-3;
    let arc = if is_sphere { PI } else { arc_in };
    let count = ((scale_z * s * arc) / TWO_PI).floor();
    let rings = js::min(MAX_RINGS, js::max(3.0, if count.is_finite() { count } else { 0.0 }));
    let mut ring_pts: Vec<Vec<V3>> = Vec::new();
    let mut r = 0.0f64;
    while r < rings {
        let th = (arc * r) / (rings - 1.0);
        let w = js::sin(th);
        let z = radius * scale_z * js::cos(th) + shift;
        let mut n = js::max(3.0, (w * s).floor());
        if r == 0.0 || (is_sphere && r == rings - 1.0) {
            n = 1.0;
        }
        let mut ring: Vec<V3> = Vec::new();
        let mut i = 0.0f64;
        while i < n {
            let ph = (TWO_PI * i) / n;
            ring.push([radius * w * js::cos(ph), radius * w * js::sin(ph), z]);
            i += 1.0;
        }
        ring_pts.push(ring);
        r += 1.0;
    }
    let mut tris: Vec<Tri> = Vec::new();
    for k in 0..ring_pts.len().saturating_sub(1) {
        zip(&ring_pts[k], &ring_pts[k + 1], &mut tris);
    }
    // the facets face out of the centre: the majority of them decide the winding for the whole shape
    let centre: V3 = [0.0, 0.0, shift];
    let mut votes = 0.0f64;
    for t in &tris {
        let n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
        let c: V3 = [(t[0][0] + t[1][0] + t[2][0]) / 3.0, (t[0][1] + t[1][1] + t[2][1]) / 3.0, (t[0][2] + t[1][2] + t[2][2]) / 3.0];
        votes += js::sign(dot(n, sub(c, centre)));
    }
    if votes < 0.0 {
        tris.iter().map(|t| [t[0], t[2], t[1]]).collect()
    } else {
        tris
    }
}

/// Snout: a truncated cone whose two ends are offset and sheared, with its caps when they are closed.
fn snout_shape(rb: f64, rt: f64, height: f64, offset: [f64; 2], bshear: [f64; 2], tshear: [f64; 2], scale: f64) -> Vec<Tri> {
    let s = arc_segments(TWO_PI, js::max(rb, rt), scale);
    let h2 = height / 2.0;
    let ox = offset[0] / 2.0;
    let oy = offset[1] / 2.0;
    let mb = [js::tan(bshear[0]), js::tan(bshear[1])];
    let mt = [js::tan(tshear[0]), js::tan(tshear[1])];
    let mut bot: Vec<V3> = Vec::with_capacity(s);
    let mut top: Vec<V3> = Vec::with_capacity(s);
    for i in 0..s {
        let ph = (TWO_PI * i as f64) / s as f64;
        let x = rb * js::cos(ph);
        let y = rb * js::sin(ph);
        bot.push([x - ox, y - oy, -h2 + mb[0] * x + mb[1] * y]);
        let x = rt * js::cos(ph);
        let y = rt * js::sin(ph);
        top.push([x + ox, y + oy, h2 + mt[0] * x + mt[1] * y]);
    }
    let mut out = Vec::new();
    for i in 0..s {
        let ii = (i + 1) % s;
        out.extend(quad(bot[i], bot[ii], top[ii], top[i]));
    }
    let n0: V3 = [js::sin(bshear[0]) * js::cos(bshear[1]), js::sin(bshear[1]), -js::cos(bshear[0]) * js::cos(bshear[1])];
    let n1: V3 = [-js::sin(tshear[0]) * js::cos(tshear[1]), -js::sin(tshear[1]), js::cos(tshear[0]) * js::cos(tshear[1])];
    cap_fan(&bot, n0, &mut out);
    cap_fan(&top, n1, &mut out);
    out
}

/// Cylinder: a closed side and two caps, of radius and height, centred on the origin.
fn cylinder_shape(radius: f64, height: f64, scale: f64) -> Vec<Tri> {
    let s = arc_segments(TWO_PI, radius, scale);
    let h2 = height / 2.0;
    let mut bot: Vec<V3> = Vec::with_capacity(s);
    let mut top: Vec<V3> = Vec::with_capacity(s);
    for i in 0..s {
        let ph = (TWO_PI * i as f64) / s as f64;
        let x = radius * js::cos(ph);
        let y = radius * js::sin(ph);
        bot.push([x, y, -h2]);
        top.push([x, y, h2]);
    }
    let mut out = Vec::new();
    for i in 0..s {
        let ii = (i + 1) % s;
        out.extend(quad(bot[i], bot[ii], top[ii], top[i]));
    }
    cap_fan(&bot, [0.0, 0.0, -1.0], &mut out);
    cap_fan(&top, [0.0, 0.0, 1.0], &mut out);
    out
}

/// The triangles of one facet-group polygon, its contours in order (the first is the outer one): a fan or earcut, with holes by earcut.
fn polygon_tris(contours: &[Vec<V3>]) -> Vec<Tri> {
    let valid: Vec<&Vec<V3>> = contours.iter().filter(|c| c.len() >= 3).collect();
    if valid.is_empty() {
        return Vec::new();
    }
    // Newell's normal of the outer contour: the polygon's own winding, which the triangles are turned to
    let outer = valid[0];
    let mut nx = 0.0f64;
    let mut ny = 0.0f64;
    let mut nz = 0.0f64;
    for i in 0..outer.len() {
        let a = outer[i];
        let b = outer[(i + 1) % outer.len()];
        nx += (a[1] - b[1]) * (a[2] + b[2]);
        ny += (a[2] - b[2]) * (a[0] + b[0]);
        nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let want: V3 = [nx, ny, nz];
    let mut out = Vec::new();
    if valid.len() == 1 {
        for [i, j, k] in triangulate(outer) {
            out.push(orient_to([outer[i], outer[j], outer[k]], want));
        }
        return out;
    }
    // a polygon with holes: project onto the plane that loses the normal's largest axis, then earcut with the holes
    let drop = if nx.abs() >= ny.abs() && nx.abs() >= nz.abs() {
        0
    } else if ny.abs() >= nz.abs() {
        1
    } else {
        2
    };
    let keep: Vec<usize> = (0..3).filter(|&a| a != drop).collect();
    let mut flat: Vec<f64> = Vec::new();
    let mut holes: Vec<usize> = Vec::new();
    let mut all: Vec<V3> = Vec::new();
    for (ci, c) in valid.iter().enumerate() {
        if ci > 0 {
            holes.push(all.len());
        }
        for p in c.iter() {
            flat.push(p[keep[0]]);
            flat.push(p[keep[1]]);
            all.push(*p);
        }
    }
    let idx = earcut(&flat, &holes, 2);
    let mut t = 0;
    while t + 2 < idx.len() {
        out.push(orient_to([all[idx[t]], all[idx[t + 1]], all[idx[t + 2]]], want));
        t += 3;
    }
    out
}

/// One .att group's attributes, in the order they were first set (a key set again keeps its place, as in JavaScript).
#[derive(Default)]
struct Rec {
    items: Vec<(String, String)>,
    index: HashMap<String, usize>,
}

impl Rec {
    fn put(&mut self, key: &str, value: &str) {
        match self.index.get(key) {
            Some(&i) => self.items[i].1 = value.to_string(),
            None => {
                self.index.insert(key.to_string(), self.items.len());
                self.items.push((key.to_string(), value.to_string()));
            }
        }
    }
}

/// The .att file's groups by name, in the order their names were first met (a JavaScript Map).
#[derive(Default)]
struct Atts {
    names: Vec<String>,
    recs: Vec<Rec>,
    index: HashMap<String, usize>,
}

impl Atts {
    /// The record of a group name, made if there is none.
    fn record(&mut self, name: &str) -> usize {
        match self.index.get(name) {
            Some(&i) => i,
            None => {
                self.index.insert(name.to_string(), self.recs.len());
                self.names.push(name.to_string());
                self.recs.push(Rec::default());
                self.recs.len() - 1
            }
        }
    }

    fn get(&self, name: &str) -> Option<&Rec> {
        self.index.get(name).map(|&i| &self.recs[i])
    }
}

/// The attribute groups of an .att file's text (the header line is not read): groups as they are named, the attributes
/// each NEW ... END group gives, repeated groups merged. A key named __proto__ is kept as an own key, as read.ts defines it.
fn parse_atts(text: &str) -> Atts {
    let mut groups = Atts::default();
    // the record each open NEW names, or None for the header
    let mut stack: Vec<Option<usize>> = Vec::new();
    // the first line is the file's own header, not a group
    for raw in js::split_lines(text).into_iter().skip(1) {
        let line = js::trim_start(raw);
        if line.is_empty() {
            continue;
        }
        if line.len() >= 4 && line.starts_with("NEW") && matches!(line.as_bytes()[3], b' ' | b'\t') {
            let name = js::trim(&line[4..]);
            if name == "Header Information" {
                stack.push(None);
            } else {
                stack.push(Some(groups.record(name)));
            }
            continue;
        }
        if line.starts_with("END") {
            stack.pop();
            continue;
        }
        let top = stack.last().copied().flatten();
        for seg in js::trim_end(line).split("&end&") {
            let Some(at) = seg.find(":=") else {
                continue;
            };
            let key = js::trim(&seg[..at]);
            let mut value = js::trim(&seg[at + 2..]);
            if value.len() >= 2 && value.starts_with('\'') && value.ends_with('\'') {
                value = &value[1..value.len() - 1];
            }
            if let Some(i) = top {
                if !key.is_empty() {
                    groups.recs[i].put(key, value);
                }
            }
        }
    }
    groups
}

/// parseRvmAtt(text): the attribute groups as a Map from group name to its attributes object.
pub fn parse_rvm_att(text: &str) -> Value {
    let groups = parse_atts(text);
    Value::Map(
        groups
            .names
            .iter()
            .zip(groups.recs.iter())
            .map(|(name, rec)| {
                let obj = Value::Obj(rec.items.iter().map(|(k, v)| (k.clone().into(), Value::Str(v.clone()))).collect());
                (Value::Str(name.clone()), obj)
            })
            .collect(),
    )
}

/// An array index as JavaScript orders integer-like keys first: a canonical number below 2^32 - 1.
fn array_index(key: &str) -> Option<u64> {
    let b = key.as_bytes();
    if b.is_empty() || b.len() > 10 || !b.iter().all(u8::is_ascii_digit) {
        return None;
    }
    if b.len() > 1 && b[0] == b'0' {
        return None;
    }
    let n: u64 = key.parse().ok()?;
    (n < 4_294_967_295).then_some(n)
}

/// The order of an object's keys as Object.entries gives them: array indices ascending, then the rest in the order set.
fn entries_order(items: &[(String, String)]) -> Vec<usize> {
    let mut indices: Vec<(u64, usize)> = Vec::new();
    let mut rest: Vec<usize> = Vec::new();
    for (i, (k, _)) in items.iter().enumerate() {
        match array_index(k) {
            Some(n) => indices.push((n, i)),
            None => rest.push(i),
        }
    }
    indices.sort();
    indices.into_iter().map(|(_, i)| i).chain(rest).collect()
}

struct Reader<'a> {
    bytes: &'a [u8],
    name: &'a str,
    pos: usize,
    /// millimetres per unit of the file's world: 1000 when its matrices scale by 0.001 (metres), else 1
    mm_per_unit: f64,
    units_known: bool,
    warnings: Vec<String>,
    /// the count of each skipped kind, in the order first met (a JavaScript object's keys)
    skipped: Vec<(String, f64)>,
    unknown_materials: HashSet<u32>,
    colour_entries: usize,
}

impl<'a> Reader<'a> {
    fn new(bytes: &'a [u8], name: &'a str) -> Reader<'a> {
        Reader {
            bytes,
            name,
            pos: 0,
            mm_per_unit: 1.0,
            units_known: false,
            warnings: Vec::new(),
            skipped: Vec::new(),
            unknown_materials: HashSet::new(),
            colour_entries: 0,
        }
    }

    fn count_skip(&mut self, key: String) {
        match self.skipped.iter_mut().find(|(k, _)| *k == key) {
            Some(e) => e.1 += 1.0,
            None => self.skipped.push((key, 1.0)),
        }
    }

    fn need(&self, n: u64, what: &str) -> Result<(), String> {
        if self.pos as u64 + n > self.bytes.len() as u64 {
            return Err(format!("{} ends inside {}: it is not a whole RVM file", self.name, what));
        }
        Ok(())
    }

    fn u32(&mut self, what: &str) -> Result<u32, String> {
        self.need(4, what)?;
        let b = &self.bytes[self.pos..self.pos + 4];
        let v = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        self.pos += 4;
        Ok(v)
    }

    fn f32(&mut self, what: &str) -> Result<f64, String> {
        self.need(4, what)?;
        let b = &self.bytes[self.pos..self.pos + 4];
        let v = f32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        self.pos += 4;
        Ok(v as f64)
    }

    fn u8(&mut self, what: &str) -> Result<u8, String> {
        self.need(1, what)?;
        let v = self.bytes[self.pos];
        self.pos += 1;
        Ok(v)
    }

    fn skip(&mut self, n: u64, what: &str) -> Result<(), String> {
        self.need(n, what)?;
        self.pos += n as usize;
        Ok(())
    }

    /// A string: its length in 4-byte words, then the text (UTF-8, as HEAD's encoding says), which ends at its first NUL.
    fn str(&mut self, what: &str) -> Result<String, String> {
        let words = self.u32(what)?;
        let n = words as u64 * 4;
        self.need(n, what)?;
        let n = n as usize;
        let mut end = 0;
        while end < n && self.bytes[self.pos + end] != 0 {
            end += 1;
        }
        let text = js::decode_utf8(&self.bytes[self.pos..self.pos + end]);
        self.pos += n;
        Ok(text)
    }

    /// A chunk's header: its id (four letters, each after three zero bytes), the offset of the chunk after it, and a value.
    fn header(&mut self) -> Result<Header, String> {
        self.need(24, "a chunk header")?;
        let start = self.pos;
        let mut id = String::new();
        for i in 0..4 {
            let at = start + 4 * i;
            if self.bytes[at] != 0 || self.bytes[at + 1] != 0 || self.bytes[at + 2] != 0 {
                return Err(format!("{} is not an RVM file: a chunk id at byte {} is not four letters", self.name, start));
            }
            id.push(char::from(self.bytes[at + 3]));
        }
        self.pos = start + 16;
        let next = self.u32("a chunk header")?;
        self.u32("a chunk header")?;
        Ok(Header { id, next })
    }

    /// The chunk's body must end exactly where its header says the next chunk starts.
    fn verify(&self, h: &Header) -> Result<(), String> {
        if self.pos as u64 != h.next as u64 {
            return Err(format!("{}: after chunk {} the file is at byte {}, but the chunk says the next is at {}", self.name, h.id, self.pos, h.next));
        }
        Ok(())
    }

    fn read_head(&mut self, h: &Header) -> Result<(), String> {
        let version = self.u32("HEAD")?;
        self.str("HEAD")?;
        self.str("HEAD")?;
        self.str("HEAD")?;
        self.str("HEAD")?;
        if version >= 2 {
            self.str("HEAD")?;
        }
        self.verify(h)
    }

    fn read_modl(&mut self, h: &Header) -> Result<(), String> {
        self.u32("MODL")?;
        self.str("MODL")?;
        self.str("MODL")?;
        self.verify(h)
    }

    fn read_colr(&mut self, h: &Header) -> Result<(), String> {
        self.u32("COLR")?;
        self.u32("COLR")?;
        self.skip(4, "COLR")?;
        self.colour_entries += 1;
        self.verify(h)
    }

    /// The colour of a group whose material is `material`, or the parent's when it is 0 or not in the table.
    fn colour_of(&mut self, material: u32, parent_colour: u32) -> u32 {
        if material == 0 {
            return parent_colour;
        }
        match material_name(material).and_then(name_rgb) {
            Some(rgb) => rgb,
            None => {
                if self.unknown_materials.insert(material) {
                    self.warnings.push(format!("material {} is not in AVEVA's colour table: its groups take their parent's colour", material));
                }
                parent_colour
            }
        }
    }

    fn read_group(&mut self, h: &Header, parent_colour: u32, parent_transparency: u32, depth: usize) -> Result<Build, String> {
        if depth > MAX_DEPTH {
            return Err(format!("{}: groups are nested deeper than {} levels", self.name, MAX_DEPTH));
        }
        let version = self.u32("CNTB")?;
        let name = self.str("CNTB")?;
        self.skip(12, "CNTB")?;
        let material = self.u32("CNTB")?;
        let mut transparency = parent_transparency;
        if version > 2 {
            transparency = self.u8("CNTB")?.min(100) as u32;
            self.skip(3, "CNTB")?;
        }
        self.verify(h)?;
        let trimmed = js::trim(&name);
        let group_name = if trimmed.is_empty() { "group" } else { trimmed };
        let colour = self.colour_of(material, parent_colour);
        let mut node = Build::new(group_name, colour, transparency);
        let mut child = self.header()?;
        while child.id != "CNTE" {
            match child.id.as_str() {
                "CNTB" => {
                    let g = self.read_group(&child, node.colour, node.transparency, depth + 1)?;
                    node.groups.push(g);
                }
                "PRIM" | "OBST" | "INSU" => self.read_prim(&child, &mut node)?,
                _ => {
                    return Err(format!("{}: in group {}, chunk {} is not one the RVM reader knows", self.name, node.name, child.id));
                }
            }
            child = self.header()?;
        }
        self.u32("CNTE")?;
        self.verify(&child)?;
        Ok(node)
    }

    fn read_prim(&mut self, h: &Header, group: &mut Build) -> Result<(), String> {
        self.u32("a primitive")?; // the version: 1 in every sample
        let kind = self.u32("a primitive")?;
        let mut m = [0.0f64; 12];
        for v in m.iter_mut() {
            *v = self.f32("a primitive matrix")?;
        }
        for _ in 0..6 {
            self.f32("a primitive bounding box")?;
        }
        let mut transparency = group.transparency;
        if h.id == "OBST" || h.id == "INSU" {
            transparency = self.u8("a primitive")?.min(100) as u32;
            self.skip(3, "a primitive")?;
        }
        if !self.units_known {
            // the first primitive says what the world is in: its matrix's scale (0.001 for metres)
            self.units_known = true;
            self.mm_per_unit = if (matrix_scale(&m) - 0.001).abs() < 1e-6 { 1000.0 } else { 1.0 };
        }
        // the scale that sizes facets: the matrix's, in millimetres, so the tolerance SAG_MM is in millimetres
        let scale = matrix_scale(&m) * self.mm_per_unit;
        if kind == 10 {
            let a = self.f32("a line")?;
            let b = self.f32("a line")?;
            self.verify(h)?;
            let p = xf(&m, [a, 0.0, 0.0]);
            let q = xf(&m, [b, 0.0, 0.0]);
            group.lines.push([p[0], p[1], p[2], q[0], q[1], q[2]]);
            return Ok(());
        }
        let tris: Vec<Tri> = if kind == 11 {
            let t = self.read_facet_group()?;
            self.verify(h)?;
            t
        } else {
            let n = match params_by_kind(kind) {
                Some(n) => n,
                None => {
                    return Err(format!("{}: a primitive of kind {} is not in the RVM layout, so the file is refused", self.name, kind));
                }
            };
            let what = format!("a {}", kind_name(kind).unwrap_or("primitive"));
            let mut p: Vec<f64> = Vec::new();
            for _ in 0..n {
                p.push(self.f32(&what)?);
            }
            self.verify(h)?;
            shape_of(kind, &p, scale)
        };
        let kind_label = kind_name(kind).unwrap_or("primitive");
        if transparency >= 100 {
            self.count_skip(format!("{} fully transparent", kind_label));
            return Ok(());
        }
        let opacity = if transparency > 0 { Some(1.0 - (transparency as f64) / 100.0) } else { None };
        let key = (group.colour, transparency);
        let idx = match group.part_index.get(&key) {
            Some(&i) => i,
            None => {
                group.parts.push(PartBuild { colour: group.colour, opacity, faces: Vec::new() });
                let i = group.parts.len() - 1;
                group.part_index.insert(key, i);
                i
            }
        };
        let mut added = 0usize;
        for t in &tris {
            let a = xf(&m, t[0]);
            let b = xf(&m, t[1]);
            let c = xf(&m, t[2]);
            if norm(cross(sub(b, a), sub(c, a))) < 1e-9 {
                continue;
            }
            group.parts[idx].faces.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
            added += 1;
        }
        if added == 0 {
            self.count_skip(format!("{} with no area", kind_label));
        }
        Ok(())
    }

    /// A facet group: its polygons, each with its contours of vertices and normals, in the primitive's own frame.
    fn read_facet_group(&mut self) -> Result<Vec<Tri>, String> {
        let polygons = self.u32("a facet group")?;
        let mut out: Vec<Tri> = Vec::new();
        for _ in 0..polygons {
            let contours = self.u32("a facet group")?;
            let mut cs: Vec<Vec<V3>> = Vec::new();
            let mut bad = false;
            for _ in 0..contours {
                let n = self.u32("a facet group")?;
                let mut pts: Vec<V3> = Vec::new();
                for _ in 0..n {
                    let x = self.f32("a facet group")?;
                    let y = self.f32("a facet group")?;
                    let z = self.f32("a facet group")?;
                    self.skip(12, "a facet group")?;
                    if !(x.is_finite() && y.is_finite() && z.is_finite()) {
                        bad = true;
                    }
                    pts.push([x, y, z]);
                }
                cs.push(pts);
            }
            if bad {
                self.count_skip("facet polygon with a bad vertex".to_string());
                continue;
            }
            out.extend(polygon_tris(&cs));
        }
        Ok(out)
    }

    /// Reads the file from its HEAD to its END: the groups and primitives of the model, as the root build.
    fn read_file(&mut self) -> Result<Build, String> {
        let mut root = Build::new("", DEFAULT_COLOUR, 0);
        let h = self.header()?;
        if h.id != "HEAD" {
            return Err(format!("{} is not an RVM file: it opens with {}, not HEAD", self.name, h.id));
        }
        self.read_head(&h)?;
        let h = self.header()?;
        if h.id != "MODL" {
            return Err(format!("{}: after HEAD the chunk is {}, not MODL", self.name, h.id));
        }
        self.read_modl(&h)?;
        let mut ended = false;
        while self.pos < self.bytes.len() {
            let h = self.header()?;
            match h.id.as_str() {
                "CNTB" => {
                    let g = self.read_group(&h, root.colour, root.transparency, 1)?;
                    root.groups.push(g);
                }
                "PRIM" | "OBST" | "INSU" => self.read_prim(&h, &mut root)?,
                "COLR" => self.read_colr(&h)?,
                "CNTE" => {
                    self.u32("CNTE")?;
                    self.verify(&h)?;
                    self.warnings.push("a CNTE chunk sits outside any group: it is ignored".to_string());
                }
                "END:" => {
                    self.u32("END:")?;
                    self.verify(&h)?;
                    ended = true;
                }
                _ => {
                    return Err(format!("{}: unrecognised chunk {} at the top of the model", self.name, h.id));
                }
            }
            if ended {
                break;
            }
        }
        if !ended {
            self.warnings.push("the file has no END: chunk".to_string());
        }
        if self.colour_entries > 0 {
            let n = self.colour_entries;
            self.warnings.push(format!("{} colour table entr{} (COLR) read but not applied", n, if n == 1 { "y" } else { "ies" }));
        }
        Ok(root)
    }
}

/// The triangles of a shape of a primitive kind (2 to 9; a facet group and a line are read apart), in its own frame.
fn shape_of(kind: u32, p: &[f64], scale: f64) -> Vec<Tri> {
    match kind {
        1 => pyramid_shape([p[0], p[1]], [p[2], p[3]], [p[4], p[5]], p[6]),
        2 => box_shape(p[0], p[1], p[2]),
        3 => rectangular_torus_shape(p[0], p[1], p[2], p[3], scale),
        4 => circular_torus_shape(p[0], p[1], p[2], scale),
        5 => sphere_shape(p[0], PI / 2.0, 0.0, p[1] / p[0], scale),
        6 => {
            let rc = p[0];
            let h = p[1];
            let rs = (rc * rc + h * h) / (2.0 * h);
            let mut arc = js::asin(js::min(1.0, js::max(-1.0, rc / rs)));
            if rc < h {
                arc = PI - arc;
            }
            sphere_shape(rs, arc, h - rs, 1.0, scale)
        }
        7 => snout_shape(p[0], p[1], p[2], [p[3], p[4]], [p[5], p[6]], [p[7], p[8]], scale),
        8 => cylinder_shape(p[0], p[1], scale),
        9 => sphere_shape(p[0] / 2.0, PI, 0.0, 1.0, scale),
        _ => Vec::new(),
    }
}

fn number_list(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

fn colour_obj(colour: u32) -> Obj {
    Obj::new()
        .set("r", ((colour >> 16) & 255) as f64 / 255.0)
        .set("g", ((colour >> 8) & 255) as f64 / 255.0)
        .set("b", (colour & 255) as f64 / 255.0)
}

fn lines_value(lines: &[[f64; 6]]) -> Value {
    Value::Arr(lines.iter().map(|l| Obj::new().set("points", number_list(l)).set("closed", false).into()).collect())
}

/// A part of a group, as MeshPart: its name, its faces flat (xyz, and starts), colour, opacity and (when its group has attributes) its extras.
fn part_value(p: &PartBuild, name: &str, extras: Option<Obj>) -> Obj {
    let mut xyz: Vec<f64> = Vec::with_capacity(p.faces.len() * 9);
    let mut starts: Vec<u32> = Vec::with_capacity(p.faces.len() + 1);
    for (k, f) in p.faces.iter().enumerate() {
        starts.push((9 * k) as u32);
        xyz.extend_from_slice(f);
    }
    starts.push(xyz.len() as u32);
    Obj::new()
        .set("name", name)
        .set("xyz", Value::F64s(xyz))
        .set("starts", Value::U32s(starts))
        .set("color", colour_obj(p.colour))
        .set_opt("opacity", p.opacity)
        .set_opt("extras", extras)
}

/// The tree from a group: each group with its parts, lines and children, attributes from its .att group, empty groups left out.
fn finish(b: &Build, atts: &Atts, matched: &mut HashSet<String>) -> Option<Obj> {
    let groups: Vec<Value> = b.groups.iter().filter_map(|g| finish(g, atts, matched)).map(Value::from).collect();
    let parts: Vec<&PartBuild> = b.parts.iter().filter(|p| !p.faces.is_empty()).collect();
    if parts.is_empty() && b.lines.is_empty() && groups.is_empty() {
        return None;
    }
    let mut node = Obj::new().set("name", b.name.as_str());
    // the group's own parts carry its attributes, so Object Info shows the element's attributes on its pieces
    let own = atts.get(&b.name);
    let extras: Option<Obj> = own.map(|rec| {
        let attrs: Vec<Value> = entries_order(&rec.items)
            .into_iter()
            .map(|i| Obj::new().set("name", rec.items[i].0.as_str()).set("kind", "text").set("value", rec.items[i].1.as_str()).into())
            .collect();
        let sets = Obj::new().set("AVEVA attributes", Value::Arr(attrs));
        Obj::new().set("sets", sets)
    });
    let part_values: Vec<Value> = parts.iter().map(|p| part_value(p, &b.name, extras.clone())).map(Value::from).collect();
    node = node.set("parts", Value::Arr(part_values)).set("groups", Value::Arr(groups)).set("instances", Value::Arr(Vec::new()));
    if !b.lines.is_empty() {
        node = node.set("lines", lines_value(&b.lines));
    }
    if let Some(rec) = own {
        let attrs: Vec<(rodeo_format::value::Key, Value)> = rec.items.iter().map(|(k, v)| (k.clone().into(), Value::Str(v.clone()))).collect();
        node = node.set("attributes", Value::Obj(attrs));
        matched.insert(b.name.clone());
    }
    Some(node)
}

/// Reads an AVEVA RVM model (PDMS, E3D or Review) into a tree of its groups, in millimetres, z up, as readRvm does.
/// `att` is the .att attribute file beside it, text or its bytes. Refuses a file that is not an RVM, a text RVM, a
/// chunk the offsets do not fit and a primitive kind the layout does not have.
pub fn read_rvm(bytes: &[u8], name: &str, att: Option<Att>) -> Result<Value, String> {
    let mut reader = Reader::new(bytes, name);
    if bytes.len() >= 4 && bytes[0] == 0x48 && bytes[1] == 0x45 && bytes[2] == 0x41 && bytes[3] == 0x44 {
        return Err(format!("{} is a text RVM (it opens with the word HEAD, not a binary chunk): Rodeo reads the binary RVM layout only", name));
    }
    let top = reader.read_file()?;
    let atts = match att {
        None => Atts::default(),
        Some(Att::Text(t)) => parse_atts(t),
        Some(Att::Bytes(b)) => parse_atts(&js::decode_utf8(b)),
    };
    let mut matched: HashSet<String> = HashSet::new();
    let groups: Vec<Value> = top.groups.iter().filter_map(|g| finish(g, &atts, &mut matched)).map(Value::from).collect();
    let top_parts: Vec<Value> = top.parts.iter().filter(|p| !p.faces.is_empty()).map(|p| part_value(p, &top.name, None)).map(Value::from).collect();
    let mut node = Obj::new().set("parts", Value::Arr(top_parts)).set("groups", Value::Arr(groups)).set("instances", Value::Arr(Vec::new()));
    if !top.lines.is_empty() {
        node = node.set("lines", lines_value(&top.lines));
    }
    let mut warnings = std::mem::take(&mut reader.warnings);
    if att.is_some() {
        let unmatched = atts.names.iter().filter(|k| !matched.contains(k.as_str())).count();
        if unmatched > 0 {
            warnings.push(format!("{} attribute group{} in the .att file match no group of the model", unmatched, if unmatched == 1 { "" } else { "s" }));
        }
    }
    let skipped = Value::Obj(reader.skipped.iter().map(|(k, n)| (k.clone().into(), Value::Num(*n))).collect());
    let mut result = Obj::new()
        .set("parts", Value::Arr(Vec::new()))
        .set("skipped", skipped)
        .set("frame", Obj::new().set("mm", reader.mm_per_unit).set("yUp", false))
        .set("tree", Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", node));
    if !warnings.is_empty() {
        result = result.set("warnings", warnings);
    }
    Ok(result.into())
}
