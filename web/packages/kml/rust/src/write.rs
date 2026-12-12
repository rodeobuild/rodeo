//! The KML writer (../../src/write.ts) step for step: the document's text from what the TypeScript gathers. The names
//! and the places of the drawing are callbacks, so write.ts resolves them (each corner's longitude and latitude) and
//! hands over plain data: each object's triangles as nine numbers a triangle (longitude, latitude and height in metres
//! of its three corners, the offset already added); this writes the text.

use rodeo_format::js;

/// write.ts's escapeXml: & first, then the angle brackets and quotes.
fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

/// `String(Number(v.toFixed(places)))`, written from the digits toFixed gives (into `scratch`, reused).
///
/// The digits of a number with 15 significant digits or fewer, at least 1e-6 in size, read back as the same digits
/// (a decimal of up to 15 digits is the one nearest its double, and that double's shortest text is the decimal again),
/// with the trailing zeros taken off, and "-0" and "0.000" as "0". Any other text takes the general route.
fn fixed(out: &mut String, scratch: &mut String, v: f64, places: u32) {
    scratch.clear();
    js::push_fixed(scratch, v, places);
    let s = scratch.as_str();
    let (neg, body) = match s.strip_prefix('-') {
        Some(b) => (true, b),
        None => (false, s),
    };
    let (int, frac) = match body.find('.') {
        Some(i) => (&body[..i], &body[i + 1..]),
        None => (body, ""),
    };
    let plain = !int.is_empty() && int.bytes().all(|b| b.is_ascii_digit()) && frac.bytes().all(|b| b.is_ascii_digit());
    if plain {
        // toFixed's whole part has no leading zero, so "0" is the only whole part that can hold a zero digit
        let sig = if int == "0" { frac.trim_start_matches('0').len() } else { int.len() + frac.len() };
        if sig == 0 {
            out.push('0');
            return;
        }
        if sig <= 15 && !(int == "0" && frac.starts_with("000000")) {
            if neg {
                out.push('-');
            }
            out.push_str(int);
            let kept = frac.trim_end_matches('0');
            if !kept.is_empty() {
                out.push('.');
                out.push_str(kept);
            }
            return;
        }
    }
    out.push_str(&js::num_to_string(js::to_number(s)));
}

/// One object: its name, its style (an index into the document's styles), and its triangles, nine numbers each.
pub struct Object<'a> {
    pub name: &'a str,
    pub style: usize,
    pub triangles: &'a [f64],
}

/// One layer: its name and its objects, in the order they are placed.
pub struct Layer<'a> {
    pub name: &'a str,
    pub objects: Vec<Object<'a>>,
}

/// write.ts's kmlDocument: the styles (their colours, `aabbggrr`, in order: the style `c<index>`), then a folder for
/// each layer with a placemark for each object, and a polygon for each triangle, closed back to its first corner.
pub fn document(name: &str, styles: &[&str], layers: &[Layer]) -> String {
    let mut out = String::new();
    let mut scratch = String::with_capacity(32);
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<kml xmlns=\"http://www.opengis.net/kml/2.2\">\n<Document>\n");
    out.push_str(&format!("<name>{}</name>\n", escape_xml(name)));
    for (i, colour) in styles.iter().enumerate() {
        out.push_str(&format!(
            "<Style id=\"c{i}\"><LineStyle><width>0</width></LineStyle><PolyStyle><color>{colour}</color><outline>0</outline></PolyStyle></Style>\n"
        ));
    }
    for layer in layers {
        out.push_str(&format!("<Folder>\n<name>{}</name>\n", escape_xml(layer.name)));
        for o in &layer.objects {
            out.push_str(&format!(
                "<Placemark>\n<name>{}</name>\n<styleUrl>#c{}</styleUrl>\n<MultiGeometry>\n",
                escape_xml(o.name),
                o.style
            ));
            for t in o.triangles.chunks_exact(9) {
                out.push_str("<Polygon><altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>");
                push_ring(&mut out, &mut scratch, t);
                out.push_str("</coordinates></LinearRing></outerBoundaryIs></Polygon>\n");
            }
            out.push_str("</MultiGeometry>\n</Placemark>\n");
        }
        out.push_str("</Folder>\n");
    }
    out.push_str("</Document>\n</kml>\n");
    out
}

/// A triangle's ring: its corners as `lon,lat,height`, space-separated, and the first corner again.
fn push_ring(out: &mut String, scratch: &mut String, t: &[f64]) {
    for k in 0..4 {
        if k > 0 {
            out.push(' ');
        }
        let at = if k == 3 { 0 } else { 3 * k };
        fixed(out, scratch, t[at], 9);
        out.push(',');
        fixed(out, scratch, t[at + 1], 9);
        out.push(',');
        fixed(out, scratch, t[at + 2], 3);
    }
}
