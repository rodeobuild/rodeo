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

/// `String(Number(v.toFixed(places)))`.
fn fixed(out: &mut String, v: f64, places: u32) {
    out.push_str(&js::num_to_string(js::to_number(&js::to_fixed(v, places))));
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
                push_ring(&mut out, t);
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
fn push_ring(out: &mut String, t: &[f64]) {
    for k in 0..4 {
        if k > 0 {
            out.push(' ');
        }
        let at = if k == 3 { 0 } else { 3 * k };
        fixed(out, t[at], 9);
        out.push(',');
        fixed(out, t[at + 1], 9);
        out.push(',');
        fixed(out, t[at + 2], 3);
    }
}
