//! @rodeo.build/gdtf's writer in Rust (../src/write.ts): the description.xml of a GDTF for an instrument type, the zip
//! that holds it, the GDTF date and the plain name, step for step, so the file is the TypeScript's to the bit. The
//! TypeScript gathers the type's fields and the clock's fields (the zip's time and date, as zipFiles reads them, and
//! the uuid's key, which is `gdtf:` and the type's JSON, as the TypeScript gives it).
//!
//! Operations: 2 gdtfXml(type, date) → text; 3 gdtfFile(type, date, time, zipDate) → bytes; 4 gdtfDate(ms) → text;
//! 5 plainName(name) → text.

use rodeo_codecs::zip::zip_files;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

type R<T> = Result<T, String>;

/// An instrument type as the TypeScript gives it (write.ts's GdtfType, with the uuid's key).
pub struct Ty<'a> {
    name: &'a str,
    key: &'a str,
    glyph: &'a str,
    footprint: f64,
    watts: f64,
    weight_kg: f64,
    beam_deg: f64,
    field_deg: f64,
    lumens: f64,
    mode: &'a str,
    uuid_key: &'a str,
}

/// The type's fields from the TypeScript's plain object.
fn ty(v: &Value) -> R<Ty<'_>> {
    let text = |k: &str| v.get(k).as_str().ok_or_else(|| to_typescript("a type field the module does not carry as text"));
    let number = |k: &str| v.get(k).as_f64().ok_or_else(|| to_typescript("a type field the module does not carry as a number"));
    Ok(Ty {
        name: text("name")?,
        key: text("key")?,
        glyph: text("glyph")?,
        footprint: number("footprint")?,
        watts: number("watts")?,
        weight_kg: number("weightKg")?,
        beam_deg: number("beamDeg")?,
        field_deg: number("fieldDeg")?,
        lumens: number("lumens")?,
        // a plan with no mode is the Default mode (the TypeScript always sends one)
        mode: v.get("mode").as_str().unwrap_or("Default"),
        uuid_key: text("uuidKey")?,
    })
}

/// A number as GDTF writes them, onto `out`: plain, to six places at most (`num` in write.ts: toFixed(6), read back,
/// printed as JavaScript prints it). `scratch` holds the fixed text on the way.
fn num_into(out: &mut String, n: f64, scratch: &mut String) {
    if n.is_finite() {
        scratch.clear();
        js::push_fixed(scratch, n, 6);
        js::push_num(out, js::to_number(scratch));
    } else {
        out.push('0');
    }
}

/// The text with &, <, > and " as entities, onto `out` (write.ts's esc, whose replaces run in that order, which comes
/// to one pass: the & of an entity written is never itself replaced).
fn esc_into(out: &mut String, text: &str) {
    let mut from = 0;
    for (i, b) in text.bytes().enumerate() {
        let entity = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            _ => continue,
        };
        out.push_str(&text[from..i]);
        out.push_str(entity);
        from = i + 1;
    }
    out.push_str(&text[from..]);
}

/// A whole number in decimal, onto `out`.
fn push_usize(out: &mut String, mut n: usize) {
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
    // only ASCII digits were written
    out.push_str(std::str::from_utf8(&digits[at..]).unwrap_or("0"));
}

/// A geometry's Position onto `out`: no turn, moved down by `z` metres.
fn down_into(out: &mut String, z: f64, scratch: &mut String) {
    out.push_str("{1,0,0,0}{0,1,0,0}{0,0,1,");
    num_into(out, -z, scratch);
    out.push_str("}{0,0,0,1}");
}

/// A UUID for a key onto `out`, the same each time: FNV-1a in four seeds over the key's UTF-16 units, as version 4 with
/// the RFC 4122 variant, upper case (`uuidFor`).
fn uuid_into(out: &mut String, key: &str) {
    let mut h: [u32; 4] = [0x811c_9dc5, 0x811c_9dc5 ^ 1, 0x811c_9dc5 ^ 2, 0x811c_9dc5 ^ 3];
    for unit in key.encode_utf16() {
        for x in h.iter_mut() {
            *x ^= unit as u32;
            *x = x.wrapping_mul(0x0100_0193);
        }
    }
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut hex = [0u8; 32];
    for (k, x) in h.iter().enumerate() {
        for d in 0..8 {
            hex[k * 8 + d] = HEX[((x >> (28 - 4 * d)) & 15) as usize];
        }
    }
    // the version digit is 4; the variant digit is the 17th's value with its top two bits set to 10
    let variant = (hex[16] as char).to_digit(16).unwrap_or(0);
    hex[12] = b'4';
    hex[16] = HEX[((variant & 0x3) | 0x8) as usize];
    let mut text = [0u8; 36];
    let mut at = 0;
    for (i, &c) in hex.iter().enumerate() {
        if matches!(i, 8 | 12 | 16 | 20) {
            text[at] = b'-';
            at += 1;
        }
        text[at] = c;
        at += 1;
    }
    out.push_str(std::str::from_utf8(&text).unwrap_or(""));
}

/// GDTF's beam kind for an instrument kind.
fn beam_type(glyph: &str) -> &'static str {
    if glyph == "ellipsoidal" || glyph == "moving" {
        "Spot"
    } else if glyph == "fresnel" {
        "Fresnel"
    } else {
        "Wash"
    }
}

/// GDTF's lamp kind, from the type's name: LED when it says so, a discharge lamp in a mover, else tungsten.
fn lamp_type(t: &Ty) -> &'static str {
    if has_led_word(t.name) {
        "LED"
    } else if t.glyph == "moving" {
        "Discharge"
    } else {
        "Tungsten"
    }
}

/// `/\bled\b/i`: "LED" as a word of its own, in any case. JavaScript's \b is between a word character (ASCII letters,
/// digits and _) and anything else, so the name's bytes are enough: a byte of a multi-byte character is never one.
fn has_led_word(name: &str) -> bool {
    let b = name.as_bytes();
    let is_word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    (0..b.len().saturating_sub(2)).any(|i| {
        b[i..i + 3].eq_ignore_ascii_case(b"led") && (i == 0 || !is_word(b[i - 1])) && (i + 3 == b.len() || !is_word(b[i + 3]))
    })
}

/// The body of a conventional kind, metres: length, width, height (the table in write.ts; an unknown kind is an ellipsoidal).
fn body(glyph: &str) -> [f64; 3] {
    match glyph {
        "fresnel" => [0.32, 0.32, 0.36],
        "par" => [0.27, 0.27, 0.4],
        "wash" => [0.45, 0.3, 0.3],
        _ => [0.3, 0.3, 0.7],
    }
}

const MOVER_BASE: [f64; 3] = [0.4, 0.32, 0.14];
const MOVER_YOKE: [f64; 3] = [0.36, 0.1, 0.34];
const MOVER_HEAD: [f64; 3] = [0.26, 0.26, 0.36];

/// A Model element onto `out`.
fn model_into(out: &mut String, name: &str, kind: &str, [l, w, h]: [f64; 3], scratch: &mut String) {
    out.push_str("<Model Name=\"");
    out.push_str(name);
    out.push_str("\" Length=\"");
    num_into(out, l, scratch);
    out.push_str("\" Width=\"");
    num_into(out, w, scratch);
    out.push_str("\" Height=\"");
    num_into(out, h, scratch);
    out.push_str("\" PrimitiveType=\"");
    out.push_str(kind);
    out.push_str("\" File=\"\" SVGOffsetX=\"0\" SVGOffsetY=\"0\" SVGSideOffsetX=\"0\" SVGSideOffsetY=\"0\" SVGFrontOffsetX=\"0\" SVGFrontOffsetY=\"0\"/>");
}

/// The Model elements onto `out`; gives the beam's height and the part on top (the part the mode's controls are on).
fn models_into(out: &mut String, t: &Ty, scratch: &mut String) -> (f64, &'static str) {
    if t.glyph == "moving" {
        let lens = MOVER_HEAD[0] * 0.8;
        model_into(out, "Base", "Base", MOVER_BASE, scratch);
        model_into(out, "Yoke", "Yoke", MOVER_YOKE, scratch);
        model_into(out, "Head", "Head", MOVER_HEAD, scratch);
        model_into(out, "Beam", "Cylinder", [lens, lens, 0.01], scratch);
        return (MOVER_HEAD[2] / 2.0, "Base");
    }
    let b = body(t.glyph);
    let lens = js::min(b[0], b[1]) * 0.8;
    model_into(out, "Body", "Conventional1_1", b, scratch);
    model_into(out, "Beam", "Cylinder", [lens, lens, 0.01], scratch);
    (b[2] / 2.0, "Body")
}

/// The Beam element onto `out`: its angles, flux and power from the type, its lens at the bottom of the part that holds it.
fn beam_into(out: &mut String, t: &Ty, z: f64, scratch: &mut String) {
    let field = js::max(t.field_deg, t.beam_deg);
    let lamp = lamp_type(t);
    out.push_str("<Beam Name=\"Beam\" Model=\"Beam\" Position=\"");
    down_into(out, z, scratch);
    out.push_str("\" LampType=\"");
    out.push_str(lamp);
    out.push_str("\" PowerConsumption=\"");
    num_into(out, t.watts, scratch);
    out.push_str("\" LuminousFlux=\"");
    num_into(out, t.lumens, scratch);
    out.push_str("\" ColorTemperature=\"");
    out.push_str(if lamp == "Tungsten" { "3200" } else { "6000" });
    out.push_str("\" BeamAngle=\"");
    num_into(out, t.beam_deg, scratch);
    out.push_str("\" FieldAngle=\"");
    num_into(out, field, scratch);
    out.push_str("\" ThrowRatio=\"1\" RectangleRatio=\"1.7777\" BeamRadius=\"0.05\" BeamType=\"");
    out.push_str(beam_type(t.glyph));
    out.push_str("\" ColorRenderingIndex=\"100\"/>");
}

/// The Geometries element onto `out`: a conventional's body holding its beam, or a mover's base, yoke axis and head axis.
fn geometries_into(out: &mut String, t: &Ty, beam_z: f64, scratch: &mut String) {
    if t.glyph == "moving" {
        out.push_str("<Geometries><Geometry Name=\"Base\" Model=\"Base\" Position=\"");
        down_into(out, MOVER_BASE[2] / 2.0, scratch);
        out.push_str("\"><Axis Name=\"Yoke\" Model=\"Yoke\" Position=\"");
        down_into(out, MOVER_BASE[2] / 2.0 + MOVER_YOKE[2] / 2.0, scratch);
        out.push_str("\"><Axis Name=\"Head\" Model=\"Head\" Position=\"");
        down_into(out, MOVER_YOKE[2] / 2.0 + MOVER_HEAD[2] * 0.1, scratch);
        out.push_str("\">");
        beam_into(out, t, beam_z, scratch);
        out.push_str("</Axis></Axis></Geometry></Geometries>");
        return;
    }
    let b = body(t.glyph);
    out.push_str("<Geometries><Geometry Name=\"Body\" Model=\"Body\" Position=\"");
    down_into(out, b[2] / 2.0, scratch);
    out.push_str("\">");
    beam_into(out, t, beam_z, scratch);
    out.push_str("</Geometry></Geometries>");
}

/// One DMX channel of the mode, written onto `out`: 8 bits at `offset`, its one logical channel and function over the
/// whole range (the text of the TypeScript's channelXml). The attribute is Dimmer for the first, else Control<i>.
fn channel_into(out: &mut String, offset: usize, control: usize, geometry: &str, master: &str) {
    let attribute = |out: &mut String| {
        if control == 0 {
            out.push_str("Dimmer");
        } else {
            out.push_str("Control");
            push_usize(out, control);
        }
    };
    out.push_str("<DMXChannel DMXBreak=\"1\" Offset=\"");
    push_usize(out, offset);
    out.push_str("\" InitialFunction=\"");
    out.push_str(geometry);
    out.push('_');
    attribute(out);
    out.push('.');
    attribute(out);
    out.push('.');
    attribute(out);
    out.push_str("\" Highlight=\"None\" Geometry=\"");
    out.push_str(geometry);
    out.push_str("\"><LogicalChannel Attribute=\"");
    attribute(out);
    out.push_str("\" Snap=\"No\" Master=\"");
    out.push_str(master);
    out.push_str("\" MibFade=\"0\" DMXChangeTimeLimit=\"0\"><ChannelFunction Name=\"");
    attribute(out);
    out.push_str("\" Attribute=\"");
    attribute(out);
    out.push_str("\" OriginalAttribute=\"\" DMXFrom=\"0/1\" Default=\"0/1\" PhysicalFrom=\"0\" PhysicalTo=\"1\" RealFade=\"0\" RealAcceleration=\"0\"/></LogicalChannel></DMXChannel>");
}

/// How many attributes the mode has, the dimmer first, then Control1, Control2 ... (`attributesOf`'s count).
fn attribute_count(footprint: f64) -> R<usize> {
    if !footprint.is_finite() {
        return Err(to_typescript("a footprint the module does not carry"));
    }
    let n = js::max(1.0, footprint.floor());
    // Array.from({ length: n }) counts NaN as nothing
    Ok(if n.is_nan() { 0 } else { n as usize })
}

/// The plain name GDTF's Name type takes (`plainName` in write.ts): a degree sign as "deg", dashes as "-", the other
/// characters outside its set dropped, the spaces run together and trimmed, "Instrument" for none.
pub fn plain_name(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    plain_name_into(&mut out, name);
    out
}

/// plain_name onto `out`. Its characters are letters, digits, space and . _ ( ) + -, so it needs no escaping in XML.
fn plain_name_into(out: &mut String, name: &str) {
    let start = out.len();
    // a space kept but not yet written: written before the next other character, so runs of spaces are one, and none
    // leads or trails
    let mut space = false;
    let mut keep = |out: &mut String, c: char| {
        if c == ' ' {
            space = out.len() > start;
        } else {
            if space {
                out.push(' ');
                space = false;
            }
            out.push(c);
        }
    };
    for c in name.chars() {
        match c {
            '°' => "deg".chars().for_each(|d| keep(out, d)),
            '–' | '—' => keep(out, '-'),
            c if c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '_' | '(' | ')' | '+' | '-') => keep(out, c),
            _ => {}
        }
    }
    if out.len() == start {
        out.push_str("Instrument");
    }
}

/// The description.xml of a GDTF for the type; `date` is the revision's (`gdtfXml` in write.ts). Written into one
/// String, with no String of its own for any part: the allocations and format! calls were most of the module's time.
pub fn gdtf_xml(t: &Ty, date: &str) -> R<String> {
    let n = attribute_count(t.footprint)?;
    let short = if t.key.is_empty() { t.name } else { t.key };
    let mode_channels = js::max(1.0, t.footprint.floor());
    let mut scratch = String::with_capacity(32);

    // the lines in order, each ended with a newline: the TypeScript joins its lines with "\n" and ends with an empty one,
    // so the text ends with one newline
    let mut out = String::with_capacity(js::min(n as f64, 1.0e6) as usize * 530 + 3072);
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\"?>\n");
    out.push_str("<GDTF DataVersion=\"1.2\">\n");
    out.push_str("<FixtureType Name=\"");
    plain_name_into(&mut out, t.name);
    out.push_str("\" ShortName=\"");
    plain_name_into(&mut out, short);
    out.push_str("\" LongName=\"");
    esc_into(&mut out, t.name);
    out.push_str("\" Manufacturer=\"Rodeo\" Description=\"A generic ");
    esc_into(&mut out, t.name);
    out.push_str(" from Rodeo's catalogue: typical figures, not a maker's data. Its mode's first channel is the dimmer; the others are numbered controls.");
    out.push_str("\" FixtureTypeID=\"");
    uuid_into(&mut out, t.uuid_key);
    out.push_str("\" Thumbnail=\"\" ThumbnailOffsetX=\"0\" ThumbnailOffsetY=\"0\" RefFT=\"\" CanHaveChildren=\"Yes\">\n");
    out.push_str("<AttributeDefinitions><ActivationGroups/><FeatureGroups>");
    out.push_str("<FeatureGroup Name=\"Dimmer\" Pretty=\"Dimmer\"><Feature Name=\"Dimmer\"/></FeatureGroup>");
    if n > 1 {
        out.push_str("<FeatureGroup Name=\"Control\" Pretty=\"Control\"><Feature Name=\"Control\"/></FeatureGroup>");
    }
    out.push_str("</FeatureGroups><Attributes>");
    out.push_str("<Attribute Name=\"Dimmer\" Pretty=\"Dim\" Feature=\"Dimmer.Dimmer\" PhysicalUnit=\"LuminousIntensity\"/>");
    for i in 1..n {
        out.push_str("<Attribute Name=\"Control");
        push_usize(&mut out, i);
        out.push_str("\" Pretty=\"Ctrl");
        push_usize(&mut out, i);
        out.push_str("\" Feature=\"Control.Control\" PhysicalUnit=\"None\"/>");
    }
    out.push_str("</Attributes></AttributeDefinitions>\n");
    out.push_str("<Wheels/>\n");
    out.push_str("<PhysicalDescriptions><Emitters/><Filters/><ColorSpace Mode=\"sRGB\"/><AdditionalColorSpaces/><Gamuts/><DMXProfiles/><CRIs/><Connectors/><Properties><OperatingTemperature Low=\"0\" High=\"40\"/><Weight Value=\"");
    num_into(&mut out, t.weight_kg, &mut scratch);
    out.push_str("\"/><LegHeight Value=\"0\"/></Properties></PhysicalDescriptions>\n");
    out.push_str("<Models>");
    let (beam_z, top) = models_into(&mut out, t, &mut scratch);
    out.push_str("</Models>\n");
    geometries_into(&mut out, t, beam_z, &mut scratch);
    out.push('\n');
    out.push_str("<DMXModes><DMXMode Name=\"");
    esc_into(&mut out, t.mode);
    out.push_str("\" Description=\"");
    js::push_num(&mut out, mode_channels);
    out.push_str(" channels\" Geometry=\"");
    out.push_str(top);
    out.push_str("\"><DMXChannels>");
    // the channels, the dimmer first (Beam and Grand), then each control on the top part (None)
    for i in 0..n {
        if i == 0 {
            channel_into(&mut out, 1, 0, "Beam", "Grand");
        } else {
            channel_into(&mut out, i + 1, i, top, "None");
        }
    }
    out.push_str("</DMXChannels><Relations/><FTMacros/></DMXMode></DMXModes>\n");
    out.push_str("<Revisions><Revision Text=\"Written by Rodeo\" Date=\"");
    esc_into(&mut out, date);
    out.push_str("\" UserID=\"0\" ModifiedBy=\"Rodeo\"/></Revisions>\n");
    out.push_str("<FTPresets/><Protocols/>\n");
    out.push_str("</FixtureType>\n");
    out.push_str("</GDTF>\n");
    Ok(out)
}

/// A GDTF date for a moment in milliseconds: its UTC time to the second, as 2026-12-06T12:00:00 (`gdtfDate` in write.ts,
/// which is `toISOString` sliced to nineteen characters; a moment toISOString refuses is refused here too).
pub fn gdtf_date(ms: f64) -> R<String> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(to_typescript("a moment the module does not carry"));
    }
    let ms = ms as i64;
    let days = ms.div_euclid(86_400_000);
    let rem = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    let year = if (0..=9999).contains(&y) { format!("{y:04}") } else if y < 0 { format!("-{:06}", -y) } else { format!("+{y:06}") };
    let (hh, mm, ss) = (rem / 3_600_000, rem / 60_000 % 60, rem / 1000 % 60);
    let iso = format!("{year}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}");
    Ok(iso.chars().take(19).collect())
}

/// The civil date of a day count since 1970-01-01 (proleptic Gregorian).
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// The module's operations (see the crate's lib.rs): the file, its text, the date and the plain name.
pub fn call(op: u32, input: Value) -> R<Value> {
    match op {
        2 => {
            let t = ty(input.at(0))?;
            let date = input.at(1).as_str().ok_or_else(|| to_typescript("a date the module does not carry"))?;
            Ok(Value::Str(gdtf_xml(&t, date)?))
        }
        3 => {
            let t = ty(input.at(0))?;
            let date = input.at(1).as_str().ok_or_else(|| to_typescript("a date the module does not carry"))?;
            let time = js::to_uint32(input.at(2).as_f64().unwrap_or(0.0)) as u16;
            let zip_date = js::to_uint32(input.at(3).as_f64().unwrap_or(0.0)) as u16;
            let xml = gdtf_xml(&t, date)?;
            Ok(Value::Bytes(zip_files(&[("description.xml", xml.as_bytes())], false, time, zip_date)))
        }
        4 => Ok(Value::Str(gdtf_date(input.at(0).as_f64().unwrap_or(f64::NAN))?)),
        5 => Ok(Value::Str(plain_name(input.at(0).as_str().ok_or_else(|| to_typescript("a name the module does not carry"))?))),
        _ => Err(format!("no operation {op}")),
    }
}
