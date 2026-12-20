//! The SVG pictures of a building object (src/pictureSvg.ts), as building module 34: op 3401 planSvg (the plan drawing),
//! op 3402 solidsSvg (the solids seen from a view). Each TypeScript step is kept, in the same order, so the text matches
//! byte for byte: numbers are JavaScript's (`n` rounds to hundredths and writes them as String does), `Math` maths goes
//! through rodeo_format::js. The wire carries each object already resolved (see planWire and solidsSvg in pictureSvg.ts).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

/// n(v): String(Math.round(v * 100) / 100).
fn n(v: f64) -> String {
    js::num_to_string(js::round(v * 100.0) / 100.0)
}

/// esc: &, < and > as entities, & first.
fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

#[derive(Clone, Copy)]
struct Box2 {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

impl Box2 {
    fn empty() -> Box2 {
        Box2 { x0: f64::INFINITY, y0: f64::INFINITY, x1: f64::NEG_INFINITY, y1: f64::NEG_INFINITY }
    }
    fn grow(&mut self, x: f64, y: f64) {
        self.x0 = js::min(self.x0, x);
        self.y0 = js::min(self.y0, y);
        self.x1 = js::max(self.x1, x);
        self.y1 = js::max(self.y1, y);
    }
}

/// frame(body, b, width, title): the SVG element around the body, or the message when nothing was drawn.
fn frame(body: &str, b: Box2, width: f64, title: &str) -> String {
    if !b.x0.is_finite() {
        return format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"80\"><text x=\"10\" y=\"40\" font-family=\"sans-serif\">{}: nothing drawn</text></svg>",
            js::num_to_string(width),
            esc(title)
        );
    }
    let pad = js::max_of(&[b.x1 - b.x0, b.y1 - b.y0, 1.0]) * 0.06;
    let (w, h) = (b.x1 - b.x0 + 2.0 * pad, b.y1 - b.y0 + 2.0 * pad);
    let height = js::max(60.0, js::round((width * h) / w));
    let label = js::max(w, h) * 0.022;
    [
        format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"{} {} {} {}\">",
            js::num_to_string(width),
            js::num_to_string(height),
            n(b.x0 - pad),
            n(b.y0 - pad),
            n(w),
            n(h)
        ),
        format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"#ffffff\"/>", n(b.x0 - pad), n(b.y0 - pad), n(w), n(h)),
        body.to_string(),
        format!(
            "<text x=\"{}\" y=\"{}\" font-family=\"sans-serif\" font-size=\"{}\" fill=\"#888\">{}</text>",
            n(b.x0 - pad * 0.8),
            n(b.y0 - pad * 0.3),
            n(label),
            esc(title)
        ),
        "</svg>".to_string(),
    ]
    .join("\n")
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn txt(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

fn flag(v: &Value) -> bool {
    v.as_bool().unwrap_or(false)
}

/// A flat list of x, y pairs as points.
fn points(v: &Value) -> Vec<(f64, f64)> {
    let xy = v.nums().unwrap_or_default();
    xy.chunks_exact(2).map(|p| (p[0], p[1])).collect()
}

/// A piece of the picture: its text, given the hairline width (`hair`) once the whole drawing's extent is known.
type Piece = Box<dyn Fn(f64) -> String>;

/// planSvg: the wire's plan items (kinds 0 line, 1 polygon, 2 polyline, 3 arc, 4 text; null for a kind not drawn).
pub fn plan_svg(plan: &[Value], title: &str, width: f64) -> String {
    let mut b = Box2::empty();
    let mut items: Vec<Piece> = Vec::new();
    for p in plan {
        let kind = match p {
            Value::Arr(_) => num(p.at(0)) as i64,
            _ => continue,
        };
        // every piece but text: the pen, weight, fill and opacity, resolved
        let stroke = txt(p.at(1));
        let weight = num(p.at(2));
        let (fill, has_fill, opacity) = (txt(p.at(3)), flag(p.at(4)), num(p.at(5)));
        let opacity_attr = if has_fill { format!(" fill-opacity=\"{}\"", js::num_to_string(opacity)) } else { String::new() };
        let sw = move |hair: f64| n(hair * (weight / 0.18));
        match kind {
            0 => {
                let (ax, ay, bx, by) = (num(p.at(6)), num(p.at(7)), num(p.at(8)), num(p.at(9)));
                b.grow(ax, -ay);
                b.grow(bx, -by);
                items.push(Box::new(move |hair| {
                    format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"{}\" stroke-width=\"{}\"/>", n(ax), n(-ay), n(bx), n(-by), stroke, sw(hair))
                }));
            }
            1 => {
                let closed = flag(p.at(6));
                let pts = points(p.at(7));
                for &(x, y) in &pts {
                    b.grow(x, -y);
                }
                let mut d = pts.iter().enumerate().map(|(i, &(x, y))| format!("{}{} {}", if i > 0 { "L" } else { "M" }, n(x), n(-y))).collect::<Vec<_>>().join(" ");
                if closed {
                    d.push_str(" Z");
                }
                let paint = if closed { fill } else { "none".to_string() };
                items.push(Box::new(move |hair| {
                    format!("<path d=\"{}\" stroke=\"{}\" stroke-width=\"{}\" fill=\"{}\"{}/>", d, stroke, sw(hair), paint, opacity_attr)
                }));
            }
            2 => {
                let pts = points(p.at(3));
                let hidden = p.at(4).nums().unwrap_or_default();
                for &(x, y) in &pts {
                    b.grow(x, -y);
                }
                let d = pts
                    .iter()
                    .enumerate()
                    .map(|(i, &(x, y))| {
                        let skip = i > 0 && hidden.iter().any(|&h| h == (i - 1) as f64);
                        format!("{}{} {}", if i > 0 && !skip { "L" } else { "M" }, n(x), n(-y))
                    })
                    .collect::<Vec<_>>()
                    .join(" ");
                items.push(Box::new(move |hair| format!("<path d=\"{}\" stroke=\"{}\" stroke-width=\"{}\" fill=\"none\"/>", d, stroke, sw(hair))));
            }
            3 => {
                let (cx, cy, r) = (num(p.at(6)), num(p.at(7)), num(p.at(8)));
                let (start, sweep) = (num(p.at(9)), num(p.at(10)));
                b.grow(cx - r, -cy - r);
                b.grow(cx + r, -cy + r);
                if sweep.abs() >= 360.0 {
                    items.push(Box::new(move |hair| {
                        format!(
                            "<circle cx=\"{}\" cy=\"{}\" r=\"{}\" stroke=\"{}\" stroke-width=\"{}\" fill=\"{}\"{}/>",
                            n(cx),
                            n(-cy),
                            n(r),
                            stroke,
                            sw(hair),
                            fill,
                            opacity_attr
                        )
                    }));
                } else {
                    let at = move |deg: f64| format!("{} {}", n(cx + r * js::cos((deg * PI) / 180.0)), n(-cy - r * js::sin((deg * PI) / 180.0)));
                    let d = format!(
                        "M{} A{} {} 0 {} {} {}",
                        at(start),
                        n(r),
                        n(r),
                        if sweep.abs() > 180.0 { 1 } else { 0 },
                        if sweep > 0.0 { 0 } else { 1 },
                        at(start + sweep)
                    );
                    items.push(Box::new(move |hair| format!("<path d=\"{}\" stroke=\"{}\" stroke-width=\"{}\" fill=\"none\"/>", d, stroke, sw(hair))));
                }
            }
            4 => {
                // text: the pen (not the fill), the text, its height, the place, the alignment and the angle
                let pen = stroke;
                let text = txt(p.at(2));
                let height = num(p.at(3));
                let (ax, ay) = (num(p.at(4)), num(p.at(5)));
                let h_align = num(p.at(6));
                let angle = num(p.at(7));
                let w = js::utf16_len(&text) as f64 * height * 0.6;
                b.grow(ax - w / 2.0, -ay - height);
                b.grow(ax + w / 2.0, -ay + height);
                let anchor = if h_align == 1.0 {
                    "start"
                } else if h_align == 3.0 {
                    "end"
                } else {
                    "middle"
                };
                let turn = if angle != 0.0 && !angle.is_nan() {
                    format!(" transform=\"rotate({} {} {})\"", n(-angle), n(ax), n(-ay))
                } else {
                    String::new()
                };
                items.push(Box::new(move |_hair| {
                    format!(
                        "<text x=\"{}\" y=\"{}\" font-family=\"sans-serif\" font-size=\"{}\" text-anchor=\"{}\" fill=\"{}\"{}>{}</text>",
                        n(ax),
                        n(-ay + height * 0.35),
                        n(height),
                        anchor,
                        pen,
                        turn,
                        esc(&text)
                    )
                }));
            }
            _ => {}
        }
    }
    let hair = if b.x0.is_finite() { js::max_of(&[b.x1 - b.x0, b.y1 - b.y0, 1.0]) / 600.0 } else { 1.0 };
    let body = items.iter().map(|item| item(hair)).collect::<Vec<_>>().join("\n");
    frame(&body, b, width, title)
}

/// shade(hex, k): the colour at k times its brightness, as rgb().
fn shade(hex: &str, k: f64) -> String {
    let v = js::to_int32(js::parse_int(&js::slice_str(hex, 1.0, 7.0), 16));
    let c = |x: f64| js::max(0.0, js::min(255.0, js::round(x * k)));
    format!(
        "rgb({},{},{})",
        js::num_to_string(c(((v >> 16) & 255) as f64)),
        js::num_to_string(c(((v >> 8) & 255) as f64)),
        js::num_to_string(c((v & 255) as f64))
    )
}

type P3 = [f64; 3];

fn dot(p: &[f64], q: &[f64]) -> f64 {
    p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
}

/// One face drawn: its depth, its outline on the picture and its colour, the path written once the hairline is known.
struct Drawn {
    depth: f64,
    pts: Vec<(f64, f64)>,
    color: String,
    opacity: f64,
    shade_k: f64,
}

/// solidsSvg: the wire's parts ([colour, opacity, faces]) seen from the view (az and el in degrees) with its label.
pub fn solids_svg(input: &Value) -> String {
    let (az, el) = (num(input.at(1)), num(input.at(2)));
    let label = txt(input.at(3));
    let width = num(input.at(4));
    let (a, e) = ((az * PI) / 180.0, (el * PI) / 180.0);
    // toward the eye, to its right, and up the picture
    let d: P3 = [js::cos(e) * js::cos(a), js::cos(e) * js::sin(a), js::sin(e)];
    let r: P3 = [-js::sin(a), js::cos(a), 0.0];
    let u: P3 = [-js::sin(e) * js::cos(a), -js::sin(e) * js::sin(a), js::cos(e)];
    let light: P3 = [0.35, -0.5, 0.8];
    let light_len = js::hypot3(light[0], light[1], light[2]);
    let mut drawn: Vec<Drawn> = Vec::new();
    let mut b = Box2::empty();
    for part in input.at(0).as_arr().unwrap_or(&[]) {
        let color = txt(part.at(0));
        let opacity = match part.at(1).as_f64() {
            Some(v) => v,
            None => 1.0,
        };
        let clear = opacity < 1.0;
        for f in part.at(2).as_arr().unwrap_or(&[]) {
            let f = f.nums().unwrap_or_default();
            let mut corners: Vec<P3> = Vec::new();
            let mut i = 0;
            while i + 2 < f.len() {
                corners.push([f[i], f[i + 1], f[i + 2]]);
                i += 3;
            }
            if corners.len() < 3 {
                continue;
            }
            // Newell's normal: sound for any flat polygon
            let mut normal = [0.0f64; 3];
            for (i, p) in corners.iter().enumerate() {
                let q = corners[(i + 1) % corners.len()];
                normal[0] += (p[1] - q[1]) * (p[2] + q[2]);
                normal[1] += (p[2] - q[2]) * (p[0] + q[0]);
                normal[2] += (p[0] - q[0]) * (p[1] + q[1]);
            }
            let len = js::hypot3(normal[0], normal[1], normal[2]);
            if len < 1e-9 {
                continue;
            }
            let unit: P3 = [normal[0] / len, normal[1] / len, normal[2] / len];
            if !clear && dot(&unit, &d) <= 1e-6 {
                continue;
            }
            let pts: Vec<(f64, f64)> = corners.iter().map(|p| (dot(p, &r), -dot(p, &u))).collect();
            for &(x, y) in &pts {
                b.grow(x, y);
            }
            let k = 0.55 + 0.45 * js::max(0.0, dot(&unit, &light) / light_len);
            let depth = corners.iter().fold(0.0, |sum, p| sum + dot(p, &d)) / corners.len() as f64;
            drawn.push(Drawn { depth, pts, color: color.clone(), opacity, shade_k: k });
        }
    }
    js::sort_by(&mut drawn, |p, q| p.depth - q.depth);
    let hair = if b.x0.is_finite() { js::max_of(&[b.x1 - b.x0, b.y1 - b.y0, 1.0]) / 900.0 } else { 1.0 };
    let body = drawn
        .iter()
        .map(|x| {
            let path = x.pts.iter().enumerate().map(|(i, &(px, py))| format!("{}{} {}", if i > 0 { "L" } else { "M" }, n(px), n(py))).collect::<Vec<_>>().join(" ");
            format!(
                "<path d=\"{} Z\" fill=\"{}\" fill-opacity=\"{}\" stroke=\"#2b2b2b\" stroke-width=\"{}\" stroke-linejoin=\"round\"/>",
                path,
                shade(&x.color, x.shade_k),
                js::num_to_string(x.opacity),
                n(hair)
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    frame(&body, b, width, &label)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // planSvg(plan, title, width)
        1 => {
            let plan = input.at(0).as_arr().unwrap_or(&[]);
            Ok(Value::Str(plan_svg(plan, &txt(input.at(1)), num(input.at(2)))))
        }
        // solidsSvg(parts, az, el, label, width)
        2 => Ok(Value::Str(solids_svg(input))),
        _ => Err(format!("no operation {own} in picture svg")),
    }
}
