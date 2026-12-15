//! @rodeo.build/gdtf's writer in Rust (../src/write.ts): the description.xml of a GDTF for an instrument type, the zip
//! that holds it, the GDTF date and the plain name, step for step, so the file is the TypeScript's to the bit. The
//! TypeScript gathers the type's fields and the clock's fields (the zip's time and date, as zipFiles reads them, and
//! the uuid's key, which is `gdtf:` and the type's JSON, as the TypeScript gives it).
//!
//! Operations: 2 gdtfXml(type, date) → text; 3 gdtfFile(type, date, time, zipDate) → bytes; 4 gdtfDate(ms) → text;
//! 5 plainName(name) → text.

use rodeo_codecs::zip::zip_files;
use std::fmt::Write;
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
        uuid_key: text("uuidKey")?,
    })
}

/// A number as GDTF writes them: plain, to six places at most (`num` in write.ts).
fn num(n: f64) -> String {
    if n.is_finite() {
        js::num_to_string(js::to_number(&js::to_fixed(n, 6)))
    } else {
        "0".into()
    }
}

fn esc(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// A geometry's Position: no turn, moved down by `z` metres.
fn down(z: f64) -> String {
    format!("{{1,0,0,0}}{{0,1,0,0}}{{0,0,1,{}}}{{0,0,0,1}}", num(-z))
}

/// A UUID for a key, the same each time: FNV-1a in four seeds, as version 4 with the RFC 4122 variant (`uuidFor`).
fn uuid_for(key: &str) -> String {
    let mut hex = String::new();
    for seed in 0u32..4 {
        let mut h: u32 = 0x811c_9dc5 ^ seed;
        for unit in key.encode_utf16() {
            h ^= unit as u32;
            h = h.wrapping_mul(0x0100_0193);
        }
        hex.push_str(&format!("{h:08x}"));
    }
    // the variant digit is the 17th character's value, with its top two bits set to 10
    let variant = js::parse_int(&hex[16..17], 16) as u32;
    let v = format!("{}4{}{:x}{}", &hex[..12], &hex[13..16], (variant & 0x3) | 0x8, &hex[17..]);
    format!("{}-{}-{}-{}-{}", &v[..8], &v[8..12], &v[12..16], &v[16..20], &v[20..32]).to_uppercase()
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

/// `/\bled\b/i`: "LED" as a word of its own, in any case.
fn has_led_word(name: &str) -> bool {
    let chars: Vec<char> = name.chars().collect();
    let is_word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    for i in 0..chars.len().saturating_sub(2) {
        let end = i + 3;
        if chars[i..end].iter().collect::<String>().eq_ignore_ascii_case("led")
            && (i == 0 || !is_word(chars[i - 1]))
            && (end == chars.len() || !is_word(chars[end]))
        {
            return true;
        }
    }
    false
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

fn model(name: &str, kind: &str, [l, w, h]: [f64; 3]) -> String {
    format!(
        "<Model Name=\"{name}\" Length=\"{}\" Width=\"{}\" Height=\"{}\" PrimitiveType=\"{kind}\" File=\"\" SVGOffsetX=\"0\" SVGOffsetY=\"0\" SVGSideOffsetX=\"0\" SVGSideOffsetY=\"0\" SVGFrontOffsetX=\"0\" SVGFrontOffsetY=\"0\"/>",
        num(l),
        num(w),
        num(h)
    )
}

/// The Model elements, the lens the beam is drawn as, the beam's height, the part on top, and the part it hangs from.
struct Models {
    xml: String,
    beam_z: f64,
    top: &'static str,
}

fn models_xml(t: &Ty) -> Models {
    if t.glyph == "moving" {
        let lens = MOVER_HEAD[0] * 0.8;
        let xml = [
            model("Base", "Base", MOVER_BASE),
            model("Yoke", "Yoke", MOVER_YOKE),
            model("Head", "Head", MOVER_HEAD),
            model("Beam", "Cylinder", [lens, lens, 0.01]),
        ]
        .concat();
        return Models { xml, beam_z: MOVER_HEAD[2] / 2.0, top: "Base" };
    }
    let b = body(t.glyph);
    let lens = js::min(b[0], b[1]) * 0.8;
    let xml = [model("Body", "Conventional1_1", b), model("Beam", "Cylinder", [lens, lens, 0.01])].concat();
    Models { xml, beam_z: b[2] / 2.0, top: "Body" }
}

/// The Beam element: its angles, flux and power from the type, its lens at the bottom of the part that holds it.
fn beam_xml(t: &Ty, z: f64) -> String {
    let field = js::max(t.field_deg, t.beam_deg);
    let lamp = lamp_type(t);
    let colour_temp = if lamp == "Tungsten" { "3200" } else { "6000" };
    format!(
        "<Beam Name=\"Beam\" Model=\"Beam\" Position=\"{}\" LampType=\"{lamp}\" PowerConsumption=\"{}\" LuminousFlux=\"{}\" ColorTemperature=\"{colour_temp}\" BeamAngle=\"{}\" FieldAngle=\"{}\" ThrowRatio=\"1\" RectangleRatio=\"1.7777\" BeamRadius=\"0.05\" BeamType=\"{}\" ColorRenderingIndex=\"100\"/>",
        down(z),
        num(t.watts),
        num(t.lumens),
        num(t.beam_deg),
        num(field),
        beam_type(t.glyph)
    )
}

/// The Geometries element: a conventional's body holding its beam, or a mover's base, yoke axis and head axis.
fn geometries_xml(t: &Ty, m: &Models) -> String {
    if t.glyph == "moving" {
        let head = format!("<Axis Name=\"Head\" Model=\"Head\" Position=\"{}\">{}</Axis>", down(MOVER_YOKE[2] / 2.0 + MOVER_HEAD[2] * 0.1), beam_xml(t, m.beam_z));
        let yoke = format!("<Axis Name=\"Yoke\" Model=\"Yoke\" Position=\"{}\">{head}</Axis>", down(MOVER_BASE[2] / 2.0 + MOVER_YOKE[2] / 2.0));
        return format!("<Geometries><Geometry Name=\"Base\" Model=\"Base\" Position=\"{}\">{yoke}</Geometry></Geometries>", down(MOVER_BASE[2] / 2.0));
    }
    let b = body(t.glyph);
    format!("<Geometries><Geometry Name=\"Body\" Model=\"Body\" Position=\"{}\">{}</Geometry></Geometries>", down(b[2] / 2.0), beam_xml(t, m.beam_z))
}

/// One DMX channel of the mode, written onto `out`: 8 bits at `offset`, its one logical channel and function over the
/// whole range (the text of the TypeScript's channelXml, with no String of its own per channel).
fn channel_into(out: &mut String, offset: usize, attribute: &str, geometry: &str, master: &str) {
    out.push_str("<DMXChannel DMXBreak=\"1\" Offset=\"");
    let _ = write!(out, "{offset}");
    out.push_str("\" InitialFunction=\"");
    out.push_str(geometry);
    out.push('_');
    out.push_str(attribute);
    out.push('.');
    out.push_str(attribute);
    out.push('.');
    out.push_str(attribute);
    out.push_str("\" Highlight=\"None\" Geometry=\"");
    out.push_str(geometry);
    out.push_str("\"><LogicalChannel Attribute=\"");
    out.push_str(attribute);
    out.push_str("\" Snap=\"No\" Master=\"");
    out.push_str(master);
    out.push_str("\" MibFade=\"0\" DMXChangeTimeLimit=\"0\"><ChannelFunction Name=\"");
    out.push_str(attribute);
    out.push_str("\" Attribute=\"");
    out.push_str(attribute);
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
    let mut out = String::new();
    for c in name.replace('°', "deg").replace(['–', '—'], "-").chars() {
        if c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '_' | '(' | ')' | '+' | '-') {
            out.push(c);
        }
    }
    let collapsed = out.split(' ').filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        "Instrument".into()
    } else {
        collapsed
    }
}

/// The description.xml of a GDTF for the type; `date` is the revision's (`gdtfXml` in write.ts).
pub fn gdtf_xml(t: &Ty, date: &str) -> R<String> {
    let n = attribute_count(t.footprint)?;
    let m = models_xml(t);
    let top = m.top;
    let mut attribute_defs = String::from("<Attribute Name=\"Dimmer\" Pretty=\"Dim\" Feature=\"Dimmer.Dimmer\" PhysicalUnit=\"LuminousIntensity\"/>");
    for i in 1..n {
        let _ = write!(attribute_defs, "<Attribute Name=\"Control{i}\" Pretty=\"Ctrl{i}\" Feature=\"Control.Control\" PhysicalUnit=\"None\"/>");
    }
    let mut features = String::from("<FeatureGroup Name=\"Dimmer\" Pretty=\"Dimmer\"><Feature Name=\"Dimmer\"/></FeatureGroup>");
    if n > 1 {
        features.push_str("<FeatureGroup Name=\"Control\" Pretty=\"Control\"><Feature Name=\"Control\"/></FeatureGroup>");
    }
    let description = format!(
        "A generic {} from Rodeo's catalogue: typical figures, not a maker's data. Its mode's first channel is the dimmer; the others are numbered controls.",
        t.name
    );
    let short = if t.key.is_empty() { t.name } else { t.key };
    let mode_channels = js::max(1.0, t.footprint.floor());

    // the lines in order, each ended with a newline: the TypeScript joins its lines with "\n" and ends with an empty one,
    // so the text ends with one newline. The channels are written straight into the text, not into a String of their own.
    let mut out = String::with_capacity(js::min(n as f64, 1.0e6) as usize * 430 + 2048);
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\"?>\n");
    out.push_str("<GDTF DataVersion=\"1.2\">\n");
    out.push_str("<FixtureType Name=\"");
    out.push_str(&esc(&plain_name(t.name)));
    out.push_str("\" ShortName=\"");
    out.push_str(&esc(&plain_name(short)));
    out.push_str("\" LongName=\"");
    out.push_str(&esc(t.name));
    out.push_str("\" Manufacturer=\"Rodeo\" Description=\"");
    out.push_str(&esc(&description));
    out.push_str("\" FixtureTypeID=\"");
    out.push_str(&uuid_for(t.uuid_key));
    out.push_str("\" Thumbnail=\"\" ThumbnailOffsetX=\"0\" ThumbnailOffsetY=\"0\" RefFT=\"\" CanHaveChildren=\"Yes\">\n");
    out.push_str("<AttributeDefinitions><ActivationGroups/><FeatureGroups>");
    out.push_str(&features);
    out.push_str("</FeatureGroups><Attributes>");
    out.push_str(&attribute_defs);
    out.push_str("</Attributes></AttributeDefinitions>\n");
    out.push_str("<Wheels/>\n");
    out.push_str("<PhysicalDescriptions><Emitters/><Filters/><ColorSpace Mode=\"sRGB\"/><AdditionalColorSpaces/><Gamuts/><DMXProfiles/><CRIs/><Connectors/><Properties><OperatingTemperature Low=\"0\" High=\"40\"/><Weight Value=\"");
    out.push_str(&num(t.weight_kg));
    out.push_str("\"/><LegHeight Value=\"0\"/></Properties></PhysicalDescriptions>\n");
    out.push_str("<Models>");
    out.push_str(&m.xml);
    out.push_str("</Models>\n");
    out.push_str(&geometries_xml(t, &m));
    out.push('\n');
    out.push_str("<DMXModes><DMXMode Name=\"Default\" Description=\"");
    out.push_str(&js::num_to_string(mode_channels));
    out.push_str(" channels\" Geometry=\"");
    out.push_str(top);
    out.push_str("\"><DMXChannels>");
    // the channels, the dimmer first (Beam and Grand), then each control on the top part (None)
    let mut name = String::new();
    for i in 0..n {
        name.clear();
        if i == 0 {
            name.push_str("Dimmer");
        } else {
            let _ = write!(name, "Control{i}");
        }
        if name == "Dimmer" {
            channel_into(&mut out, i + 1, &name, "Beam", "Grand");
        } else {
            channel_into(&mut out, i + 1, &name, top, "None");
        }
    }
    out.push_str("</DMXChannels><Relations/><FTMacros/></DMXMode></DMXModes>\n");
    out.push_str("<Revisions><Revision Text=\"Written by Rodeo\" Date=\"");
    out.push_str(&esc(date));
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
