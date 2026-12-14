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
    // the same rules as on the text, read by byte positions: no search for the point, no trim, no second copy
    let b = s.as_bytes();
    let neg = b.first() == Some(&b'-');
    let start = neg as usize;
    let dot = b[start..].iter().position(|&c| c == b'.').map(|i| start + i);
    let (int_end, frac_start) = match dot {
        Some(d) => (d, d + 1),
        None => (b.len(), b.len()),
    };
    let int = &b[start..int_end];
    let frac = &b[frac_start..];
    let plain = !int.is_empty() && int.iter().all(u8::is_ascii_digit) && frac.iter().all(u8::is_ascii_digit);
    if plain {
        // toFixed's whole part has no leading zero, so "0" is the only whole part that can hold a zero digit
        let zero_whole = int == b"0";
        let sig = if zero_whole { frac.iter().skip_while(|&&c| c == b'0').count() } else { int.len() + frac.len() };
        if sig == 0 {
            out.push('0');
            return;
        }
        if sig <= 15 && !(zero_whole && frac.starts_with(b"000000")) {
            if neg {
                out.push('-');
            }
            out.push_str(&s[start..int_end]);
            let kept_end = frac_start + frac.iter().rposition(|&c| c != b'0').map_or(0, |i| i + 1);
            if kept_end > frac_start {
                out.push('.');
                out.push_str(&s[frac_start..kept_end]);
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
    // written by pushes, not format!: the formatting machinery is not compiled on a fresh instance's first call
    out.push_str("<name>");
    out.push_str(&escape_xml(name));
    out.push_str("</name>\n");
    for (i, colour) in styles.iter().enumerate() {
        out.push_str("<Style id=\"c");
        push_index(&mut out, i);
        out.push_str("\"><LineStyle><width>0</width></LineStyle><PolyStyle><color>");
        out.push_str(colour);
        out.push_str("</color><outline>0</outline></PolyStyle></Style>\n");
    }
    for layer in layers {
        out.push_str("<Folder>\n<name>");
        out.push_str(&escape_xml(layer.name));
        out.push_str("</name>\n");
        for o in &layer.objects {
            out.push_str("<Placemark>\n<name>");
            out.push_str(&escape_xml(o.name));
            out.push_str("</name>\n<styleUrl>#c");
            push_index(&mut out, o.style);
            out.push_str("</styleUrl>\n<MultiGeometry>\n");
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

/// An index in decimal (no leading zeros, 0 as "0"), pushed digit by digit.
fn push_index(out: &mut String, mut n: usize) {
    let mut digits = [0u8; 20];
    let mut at = digits.len();
    loop {
        at -= 1;
        digits[at] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    for &d in &digits[at..] {
        out.push(char::from(d));
    }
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
