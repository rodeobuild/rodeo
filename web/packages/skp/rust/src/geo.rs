//! skpGeo.ts, step for step: a SketchUp file's location and shadow settings, read from the bytes of both containers
//! (a classic file's CShadowInfo record, and a VFF file's shadow block inside model.dat), and skpGeoreference. Numbers
//! go through JavaScript's own rules (rodeo_format::js); the zip through codecs' unzip, as the TypeScript does.

use rodeo_codecs::unzip::unzip;
use rodeo_format::{js, Obj, Value};

/// 180 / Math.PI
const DEG: f64 = 180.0 / std::f64::consts::PI;
const UTF16_MARK: [u8; 3] = [0xff, 0xfe, 0xff];
const VFF_CONTAINER: u16 = 26000;
const VFF_FIRST: u16 = 26001;
const VFF_LAST: u16 = 26016;
/// SketchUp's default location (the Boulder, CO one its new models start at, and two older ones), and how near a
/// location must be to one of them to count as one
const SKETCHUP_DEFAULTS: [(f64, f64); 4] = [(-105.2421, 40.0183), (-105.242139, 40.018309), (-105.283, 40.017), (0.0, 0.0)];
const DEFAULT_TOLERANCE: f64 = 0.001;

/// What a file's shadow record says, before it is described (read.ts's `Raw`).
struct Raw {
    /// the shadow time, in seconds from the Unix epoch (a u32 in both containers)
    time: f64,
    daylight_saving: bool,
    city: Value,
    country: Value,
    longitude: f64,
    latitude: f64,
    time_zone: f64,
    north_azimuth: f64,
    light: f64,
    dark: f64,
    use_sun: bool,
}

fn u16_at(b: &[u8], p: usize) -> u16 {
    u16::from_le_bytes([b[p], b[p + 1]])
}

fn u32_at(b: &[u8], p: usize) -> u32 {
    u32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]])
}

fn f64_of(b: &[u8]) -> f64 {
    f64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]])
}

fn f64_at(b: &[u8], p: usize) -> f64 {
    f64_of(&b[p..p + 8])
}

/// A UTF-16LE string written as the classic archive writes it: the marker, a count (a byte, or 0xFF then a 16-bit
/// count, or 0xFFFF after that one then a 32-bit one), then the code units. Gives the units and where the string ends.
fn utf16_at(b: &[u8], pos: usize) -> Option<(Vec<u16>, usize)> {
    if pos + 4 > b.len() || b[pos..pos + 3] != UTF16_MARK {
        return None;
    }
    let mut count = b[pos + 3] as u64;
    let mut p = pos + 4;
    if count == 0xff {
        if p + 2 > b.len() {
            return None;
        }
        count = u16_at(b, p) as u64;
        p += 2;
        if count == 0xffff {
            if p + 4 > b.len() {
                return None;
            }
            count = u32_at(b, p) as u64;
            p += 4;
        }
    }
    let end = p as u64 + 2 * count;
    if end > b.len() as u64 || count > 16384 {
        return None;
    }
    let units = (0..count as usize).map(|i| u16_at(b, p + 2 * i)).collect();
    Some((units, end as usize))
}

/// The zip's start (its first local file header) from `from` on
fn find_zip(b: &[u8], from: usize) -> Option<usize> {
    let mut i = from;
    while i + 4 <= b.len() {
        if b[i] == 0x50 && b[i + 1] == 0x4b && b[i + 2] == 3 && b[i + 3] == 4 {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// Where the UTF-16 marker's first byte sits from `from` on
fn find_mark(b: &[u8], from: usize) -> Option<usize> {
    let mut i = from;
    while i + 3 <= b.len() {
        if b[i..i + 3] == UTF16_MARK {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// The classic CShadowInfo record: a daylight-saving byte, then the shadow time (a u32 just before it), then the city
/// and country strings and the fixed fields. A candidate is taken only when every field is in range.
fn classic_location(b: &[u8]) -> Option<Raw> {
    let mut found = find_mark(b, 0);
    while let Some(at) = found {
        if let Some(raw) = classic_at(b, at) {
            return Some(raw);
        }
        found = find_mark(b, at + 1);
    }
    None
}

fn classic_at(b: &[u8], at: usize) -> Option<Raw> {
    if at < 5 || at + 70 > b.len() {
        return None;
    }
    let dst = b[at - 1];
    if dst > 1 {
        return None;
    }
    let (city, city_end) = utf16_at(b, at)?;
    if city.len() > 128 {
        return None;
    }
    let (country, e) = utf16_at(b, city_end)?;
    if country.len() > 128 || e + 63 > b.len() {
        return None;
    }
    let longitude = f64_at(b, e);
    let latitude = f64_at(b, e + 8);
    let time_zone = f64_at(b, e + 16);
    // the first two of the north vector's three fields: the sine and the cosine of θ
    let sine = f64_at(b, e + 24);
    let cosine = f64_at(b, e + 32);
    let norm = js::hypot2(sine, cosine);
    let use_sun = b[e + 60];
    let light = u32_at(b, e + 52);
    let dark = u32_at(b, e + 56);
    let finite = [longitude, latitude, time_zone, sine, cosine].iter().all(|x| x.is_finite());
    let valid = finite
        && longitude >= -180.5
        && longitude <= 180.5
        && latitude >= -90.5
        && latitude <= 90.5
        && time_zone >= -24.5
        && time_zone <= 24.5
        && norm >= 0.99
        && norm <= 1.01
        && b[e + 48] <= 1
        && b[e + 49] <= 1
        && b[e + 50] <= 1
        && b[e + 51] <= 1
        && use_sun <= 1
        && light <= 100
        && dark <= 100
        && u16_at(b, e + 61) == 0;
    if !valid {
        return None;
    }
    Some(Raw {
        time: u32_at(b, at - 5) as f64,
        daylight_saving: dst != 0,
        city: js::string_from_utf16(&city),
        country: js::string_from_utf16(&country),
        longitude,
        latitude,
        time_zone,
        north_azimuth: js::atan2(sine, cosine) * DEG,
        light: light as f64,
        dark: dark as f64,
        use_sun: use_sun != 0,
    })
}

/// The VFF shadow block: a container (26000) of tagged records, each a u16 tag, a u32 length and its payload. The
/// container is found by its own header, and taken only when its records fill it exactly.
fn vff_location(d: &[u8]) -> Option<Raw> {
    let len = d.len() as u64;
    for at in 0..d.len() {
        if at + 6 > d.len() {
            break;
        }
        if u16_at(d, at) != VFF_CONTAINER {
            continue;
        }
        let size = u32_at(d, at + 2) as u64;
        let end = at as u64 + 6 + size;
        if size < 16 || end > len {
            continue;
        }
        let end = end as usize;
        // the last (start, length) with each tag: a tag set twice keeps its last payload, as a Map does
        let mut fields: [Option<(usize, usize)>; 16] = [None; 16];
        let mut p = at + 6;
        let mut ok = true;
        while p + 6 <= end {
            let tag = u16_at(d, p);
            let n = u32_at(d, p + 2) as u64;
            if p as u64 + 6 + n > end as u64 || !(VFF_FIRST..=VFF_LAST).contains(&tag) {
                ok = false;
                break;
            }
            fields[(tag - VFF_FIRST) as usize] = Some((p + 6, n as usize));
            p += 6 + n as usize;
        }
        if !ok || p != end || fields[slot(26005)].is_none() || fields[slot(26006)].is_none() {
            continue;
        }
        let field = |tag: u16| -> Option<&[u8]> { fields[slot(tag)].map(|(s, n)| &d[s..s + n]) };
        let num = |tag: u16, width: usize| -> Option<f64> {
            let f = field(tag)?;
            if f.len() != width {
                return None;
            }
            Some(match width {
                8 => f64_of(f),
                4 => u32::from_le_bytes([f[0], f[1], f[2], f[3]]) as f64,
                _ => f[0] as f64,
            })
        };
        let text = |tag: u16| -> Value { Value::Str(js::decode_utf8(field(tag).unwrap_or(&[]))) };
        let north = match field(26008) {
            Some(f) if f.len() == 24 => f,
            _ => continue,
        };
        let n0 = f64_of(&north[0..8]);
        let n8 = f64_of(&north[8..16]);
        let time = num(26001, 4);
        let longitude = num(26005, 8);
        let latitude = num(26006, 8);
        let time_zone = num(26007, 8).unwrap_or(0.0);
        let light = num(26014, 4).unwrap_or(0.0);
        let dark = num(26015, 4).unwrap_or(0.0);
        let use_sun = num(26016, 1).unwrap_or(0.0);
        let dst = num(26002, 1).unwrap_or(0.0);
        let (Some(time), Some(longitude), Some(latitude)) = (time, longitude, latitude) else {
            continue;
        };
        if ![longitude, latitude, time_zone, n0, n8].iter().all(|x| x.is_finite()) {
            continue;
        }
        if longitude.abs() > 180.5 || latitude.abs() > 90.5 || time_zone.abs() > 24.5 {
            continue;
        }
        return Some(Raw {
            time,
            daylight_saving: dst != 0.0,
            city: text(26003),
            country: text(26004),
            longitude,
            latitude,
            time_zone,
            north_azimuth: js::atan2(n0, n8) * DEG,
            light,
            dark,
            use_sun: use_sun != 0.0,
        });
    }
    None
}

/// The slot of a VFF tag in the fields table
fn slot(tag: u16) -> usize {
    (tag - VFF_FIRST) as usize
}

/// Days since 1970-01-01 to the civil (year, month, day), in the proleptic Gregorian calendar
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// read.ts's describe: the record as SkpLocation, keys in the TypeScript's order
fn describe(format: &'static str, r: Raw) -> Value {
    let secs = r.time as u64;
    let (year, month, day) = civil_from_days((secs / 86_400) as i64);
    let rem = secs % 86_400;
    let placed = !SKETCHUP_DEFAULTS.iter().any(|&(lon, lat)| {
        (r.longitude - lon).abs() <= DEFAULT_TOLERANCE && (r.latitude - lat).abs() <= DEFAULT_TOLERANCE
    });
    let shadow_time = Obj::new()
        .set("year", year as f64)
        .set("month", month as f64)
        .set("day", day as f64)
        .set("hour", (rem / 3600) as f64)
        .set("minute", ((rem % 3600) / 60) as f64)
        .set("second", (rem % 60) as f64);
    Obj::new()
        .set("format", format)
        .set("latitude", r.latitude)
        .set("longitude", r.longitude)
        .set("timeZone", r.time_zone)
        .set("city", r.city)
        .set("country", r.country)
        .set("shadowTime", shadow_time)
        .set("daylightSaving", r.daylight_saving)
        .set("northAzimuth", r.north_azimuth)
        .set("lightPercent", r.light)
        .set("darkPercent", r.dark)
        .set("useSunForAllShading", r.use_sun)
        .set("placed", placed)
        .into()
}

/// readSkpLocation(bytes): the location and shadow settings a SketchUp file carries, or null when it has none it can read.
pub fn read_skp_location(b: &[u8]) -> Value {
    let title: Vec<u16> = "SketchUp Model".encode_utf16().collect();
    let Some((head, head_end)) = utf16_at(b, 0) else {
        return Value::Null;
    };
    if head != title {
        return Value::Null;
    }
    // the header's version (its end is where the zip search starts, or the head's end when there is none)
    let from = utf16_at(b, head_end).map_or(head_end, |(_, end)| end);
    // a file that holds a zip after its header is a VFF file (SketchUp 2021 on), whose records are model.dat. A damaged
    // zip gives no VFF record and the classic scan follows.
    if let Some(zip) = find_zip(b, from) {
        if let Ok(archive) = unzip(&b[zip..]) {
            if let Ok(dat) = archive.read("model.dat") {
                if let Some(raw) = vff_location(&dat) {
                    return describe("vff", raw);
                }
            }
        }
    }
    match classic_location(b) {
        Some(raw) => describe("classic", raw),
        None => Value::Null,
    }
}

/// skpGeoreference(loc): the drawing's place on the Earth, or null where the file was never placed. `loc` is the
/// SkpLocation read from readSkpLocation.
pub fn skp_georeference(loc: &Value) -> Value {
    if !crate::views::truthy(loc.get("placed")) {
        return Value::Null;
    }
    Obj::new()
        .set("latitude", loc.get("latitude").clone())
        .set("longitude", loc.get("longitude").clone())
        .set("north", loc.get("northAzimuth").clone())
        .into()
}
