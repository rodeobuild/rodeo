//! sun.ts in Rust, step for step (ops 1210 to 1216): where the sun is for a latitude, a day and a solar time, the
//! sunrise and sunset, the equation of time, the day of the year, and a Heliodon's parameters read and written.
//!
//!   1210 sunPlace(v)                    -> {dir: {x, y, z}, altitude, azimuth}
//!   1211 equationOfTime(dayOfYear)      -> Num
//!   1212 sunriseSunset(latitude, dayOfYear) -> {rise, set}
//!   1213 dayOfYear(month, day)          -> Num (Date.UTC in 2025, by integer day arithmetic; see day_of_year)
//!   1214 readHeliodonSun(fields)        -> HeliodonSun | null (fields is a Map of text, number and boolean)
//!   1215 heliodonFields(fields, next)   -> the parameter object (keys in TypeScript's order)
//!   1216 heliodonLight(sun)             -> number[] (three)
//!
//! Math's trigonometry goes through js:: (the engine's own functions), so the numbers are JavaScript's to the bit.
//! Anything the TypeScript reads by its own rules and the module does not (a value that is not a number or text where
//! a number is read, a month that is not a whole number from 1 to 12 in the Heliodon's fields) is handed over.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const PI: f64 = std::f64::consts::PI;
const HORIZON: f64 = -0.833;
const HELIODON_MONTHS: [&str; 12] = [
    "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
];

/// RAD = Math.PI / 180
fn rad() -> f64 {
    PI / 180.0
}

/// declination(dayOfYear) = -23.44 * RAD * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10))
fn declination(day_of_year: f64) -> f64 {
    -23.44 * rad() * js::cos(((2.0 * PI) / 365.0) * (day_of_year + 10.0))
}

/// sunPlace(v) with v = {latitude, dayOfYear, hour, north}
fn sun_place(latitude: f64, day_of_year: f64, hour: f64, north_deg: f64) -> SunPlace {
    let r = rad();
    let lat = latitude * r;
    let decl = declination(day_of_year);
    let hour_angle = 15.0 * r * (hour - 12.0);
    let sin_alt = js::sin(lat) * js::sin(decl) + js::cos(lat) * js::cos(decl) * js::cos(hour_angle);
    let alt = js::asin(js::max(-1.0, js::min(1.0, sin_alt)));
    let az = js::atan2(
        -js::sin(hour_angle) * js::cos(decl),
        js::sin(decl) * js::cos(lat) - js::cos(decl) * js::sin(lat) * js::cos(hour_angle),
    );
    let east = js::sin(az) * js::cos(alt);
    let north = js::cos(az) * js::cos(alt);
    let t = north_deg * r;
    SunPlace {
        x: east * js::cos(t) - north * js::sin(t),
        y: east * js::sin(t) + north * js::cos(t),
        z: js::sin(alt),
        altitude: alt / r,
        azimuth: js::rem(js::rem(az / r, 360.0) + 360.0, 360.0),
    }
}

struct SunPlace {
    x: f64,
    y: f64,
    z: f64,
    altitude: f64,
    azimuth: f64,
}

/// equationOfTime(dayOfYear), minutes
fn equation_of_time(day_of_year: f64) -> f64 {
    let b = (2.0 * PI * (day_of_year - 81.0)) / 364.0;
    9.87 * js::sin(2.0 * b) - 7.53 * js::cos(b) - 1.5 * js::sin(b)
}

/// sunriseSunset(latitude, dayOfYear): {rise, set}, hours of solar time
fn sunrise_sunset(latitude: f64, day_of_year: f64) -> (f64, f64) {
    let r = rad();
    let lat = latitude * r;
    let decl = declination(day_of_year);
    let cos = (js::sin(HORIZON * r) - js::sin(lat) * js::sin(decl)) / (js::cos(lat) * js::cos(decl));
    let half = js::acos(js::max(-1.0, js::min(1.0, cos))) / r / 15.0;
    (12.0 - half, 12.0 + half)
}

/// Date.UTC(2025, month - 1, day) - Date.UTC(2025, 0, 1), in days, then `Math.round(. / 864e5) + 1`.
/// Date.UTC is whole-day arithmetic from the epoch: the month is folded into years (floor of month / 12), a fraction
/// of a day or month is cut (ToIntegerOrInfinity), and a time past 8.64e15 ms (1e8 days) is NaN (TimeClip). So the
/// whole-day count from 2025 is exact in integers; a month or day past 1e15 is the TypeScript's.
fn day_of_year(month: f64, day: f64) -> R<f64> {
    if !month.is_finite() || !day.is_finite() {
        return Ok(f64::NAN);
    }
    let m = month - 1.0;
    if m.abs() > 1e15 || day.abs() > 1e15 {
        return Err(to_typescript("a month or day past 1e15"));
    }
    let mi = m.trunc() as i64;
    let di = day.trunc() as i64;
    let year = 2025 + mi.div_euclid(12);
    let mon0 = mi.rem_euclid(12);
    let days = days_from_civil(year, mon0 + 1, 1) + di - 1;
    if days.abs() > 100_000_000 {
        return Ok(f64::NAN);
    }
    let jan1 = days_from_civil(2025, 1, 1);
    Ok((days - jan1) as f64 + 1.0)
}

/// Days from 1970-01-01 to the given civil date (Howard Hinnant's algorithm, proleptic Gregorian).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// clock(hours): "16:30", "4:05" (NaN where the hours are)
fn clock(hours: f64) -> String {
    let m = js::rem(js::round(js::rem(js::rem(hours, 24.0) + 24.0, 24.0) * 60.0), 1440.0);
    let h = js::num_to_string((m / 60.0).floor());
    let mins = js::num_to_string(js::rem(m, 60.0));
    let mins = if mins.len() < 2 { format!("0{mins}") } else { mins };
    format!("{h}:{mins}")
}

/// degrees(deg): "136° 17'", rounded to the minute
fn degrees(deg: f64) -> String {
    let a = js::round(deg.abs() * 60.0);
    let sign = if deg < 0.0 && a > 0.0 { "-" } else { "" };
    format!("{sign}{}° {}'", js::num_to_string((a / 60.0).floor()), js::num_to_string(js::rem(a, 60.0)))
}

/// readClock(text): /^\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/ on the text, hours (or None)
fn read_clock(text: &str) -> Option<f64> {
    let s = js::trim_start(text);
    let digits = s.bytes().take_while(|c| c.is_ascii_digit()).count();
    if !(digits == 1 || digits == 2) || s.as_bytes().get(digits) != Some(&b':') {
        return None;
    }
    let mins = s.get(digits + 1..digits + 3)?;
    if !mins.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let after = js::trim_start(&s[digits + 3..]);
    let ampm = after.get(0..2).map(|t| t.to_ascii_lowercase()).filter(|t| t == "am" || t == "pm");
    let h_raw = js::to_number(&s[..digits]);
    let mut h = js::rem(h_raw, if ampm.is_some() { 12.0 } else { 24.0 });
    if ampm.as_deref() == Some("pm") {
        h += 12.0;
    }
    Some(h + js::to_number(mins) / 60.0)
}

/// The text `String(v ?? "")` gives a Heliodon's field: text as it is, numbers and booleans as JavaScript writes them.
fn string_of(v: &Value) -> R<String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        Value::Num(n) => Ok(js::num_to_string(*n)),
        Value::Bool(b) => Ok(if *b { "true".into() } else { "false".into() }),
        Value::Undefined | Value::Null => Ok(String::new()),
        _ => Err(to_typescript("a field that is not text, a number or a boolean")),
    }
}

/// Number(v) of a field
fn number_of(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        Value::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
        Value::Undefined => Ok(f64::NAN),
        Value::Null => Ok(0.0),
        Value::Str(s) => Ok(js::to_number(s)),
        _ => Err(to_typescript("a field that is not text, a number or a boolean")),
    }
}

/// A plain number read where the TypeScript does arithmetic on it: a number, or undefined (NaN).
fn num_of(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

/// /GMT\s*([+-])(\d{1,2}):(\d{2})/ searched in the text: (sign, hours, minutes) of the first match, or None.
fn zone_of(text: &str) -> Option<(f64, f64, f64)> {
    for (i, _) in text.match_indices("GMT") {
        let rest = js::trim_start(&text[i + 3..]);
        let sign = match rest.as_bytes().first() {
            Some(b'+') => 1.0,
            Some(b'-') => -1.0,
            _ => continue,
        };
        let rest = &rest[1..];
        let digits = rest.bytes().take_while(|c| c.is_ascii_digit()).count();
        if !(digits == 1 || digits == 2) || rest.as_bytes().get(digits) != Some(&b':') {
            continue;
        }
        let Some(mins) = rest.get(digits + 1..digits + 3) else { continue };
        if !mins.bytes().all(|c| c.is_ascii_digit()) {
            continue;
        }
        return Some((sign, js::to_number(&rest[..digits]), js::to_number(mins)));
    }
    None
}

/// clockAhead(f, longitude, day): hours a Heliodon's clock runs ahead of solar time
fn clock_ahead(f: &Value, longitude: f64, day: f64) -> R<f64> {
    let std_meridian = string_of(f.get("StdMeridian"))?;
    let meridian = match zone_of(&std_meridian) {
        Some((sign, h, m)) => sign * (h + m / 60.0) * 15.0,
        None => longitude,
    };
    let daylight = if matches!(f.get("DaylightSavings"), Value::Bool(true)) { 1.0 } else { 0.0 };
    Ok((meridian - longitude) / 15.0 - equation_of_time(day) / 60.0 + daylight)
}

fn is_solar(f: &Value) -> bool {
    !matches!(f.get("UseSolarTime"), Value::Bool(false))
}

/// readHeliodonSun(f): the sun the Heliodon's fields name, or null
fn read_heliodon_sun(f: &Value) -> R<Value> {
    let lat = f.get("__Latitude");
    let lon = f.get("__Longitude");
    let month_name = string_of(f.get("Month"))?;
    let month = HELIODON_MONTHS.iter().position(|&n| n == month_name).map_or(0, |i| i + 1);
    let day = number_of(f.get("Day"))?;
    let time = read_clock(&string_of(f.get("Time"))?);
    let (Value::Num(lat), Value::Num(lon), Some(time)) = (lat, lon, time) else { return Ok(Value::Null) };
    if month == 0 || !(day >= 1.0 && day <= 31.0) {
        return Ok(Value::Null);
    }
    let latitude = if matches!(f.get("__NorthSouth"), Value::Str(s) if s == "S") { -*lat } else { *lat };
    let longitude = if matches!(f.get("__EastWest"), Value::Str(s) if s == "W") { -*lon } else { *lon };
    let n = day_of_year(month as f64, day)?;
    let solar = is_solar(f);
    let ahead = clock_ahead(f, longitude, n)?;
    let hour = if solar { time } else { time - ahead };
    let place = sun_place(latitude, n, hour, 0.0);
    let (rise, set) = sunrise_sunset(latitude, n);
    Ok(Value::obj()
        .set("latitude", latitude)
        .set("longitude", longitude)
        .set("month", month as f64)
        .set("day", day)
        .set("hour", hour)
        .set("solar", solar)
        .set("zone", string_of(f.get("StdMeridian"))?)
        .set("daylightSaving", matches!(f.get("DaylightSavings"), Value::Bool(true)))
        .set("altitude", place.altitude)
        .set("azimuth", place.azimuth)
        .set("sunrise", clock(rise + ahead))
        .set("sunset", clock(set + ahead))
        .into())
}

/// heliodonFields(f, next): the parameters a Heliodon set to `next` has
fn heliodon_fields(f: &Value, next: &Value) -> R<Value> {
    let lon = match f.get("__Longitude") {
        Value::Num(n) => *n,
        _ => 0.0,
    };
    let longitude = lon * if matches!(f.get("__EastWest"), Value::Str(s) if s == "W") { -1.0 } else { 1.0 };
    let latitude = num_of(next.get("latitude"))?;
    let month = num_of(next.get("month"))?;
    let day = num_of(next.get("day"))?;
    let hour = num_of(next.get("hour"))?;
    // MONTHS[month - 1]: a whole month from 1 to 12, else the TypeScript's undefined
    if !(month >= 1.0 && month <= 12.0 && month.fract() == 0.0) {
        return Err(to_typescript("a month that is not a whole number from 1 to 12"));
    }
    let n = day_of_year(month, day)?;
    let ahead = clock_ahead(f, longitude, n)?;
    let solar = is_solar(f);
    let place = sun_place(latitude, n, hour, 0.0);
    let (rise, set) = sunrise_sunset(latitude, n);
    let az = place.azimuth;
    let minutes = js::rem(js::round(js::rem(js::rem(hour, 24.0) + 24.0, 24.0) * 60.0), 1440.0);
    let south_or_north = if latitude < 0.0 { "S" } else { "N" };
    let az_text = format!(
        "{} [{}]",
        degrees(az),
        if az <= 180.0 { format!("{} east", degrees(az)) } else { format!("{} west", degrees(360.0 - az)) }
    );
    Ok(Value::obj()
        .set("__Latitude", latitude.abs())
        .set("__NorthSouth", south_or_north)
        .set("Month", HELIODON_MONTHS[month as usize - 1])
        .set("Day", js::num_to_string(day))
        .set("Time", clock(if solar { hour } else { hour + ahead }))
        .set("SolarTime", clock(hour))
        .set("SolarAltitude", format!("{} ", degrees(place.altitude)))
        .set("SolarAzimuth", az_text)
        .set("Sunrise", clock(rise + ahead))
        .set("Sunset", clock(set + ahead))
        .set("__C4DHours", (minutes / 60.0).floor())
        .set("__C4DMinutes", js::rem(minutes, 60.0))
        .set("__C4DDay", day)
        .set("__C4DMonth", month)
        .into())
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1210 => {
            let v = input.at(0);
            let p = sun_place(num_of(v.get("latitude"))?, num_of(v.get("dayOfYear"))?, num_of(v.get("hour"))?, num_of(v.get("north"))?);
            Ok(Value::obj()
                .set("dir", Value::obj().set("x", p.x).set("y", p.y).set("z", p.z))
                .set("altitude", p.altitude)
                .set("azimuth", p.azimuth)
                .into())
        }
        1211 => Ok(Value::Num(equation_of_time(num_of(input.at(0))?))),
        1212 => {
            let (rise, set) = sunrise_sunset(num_of(input.at(0))?, num_of(input.at(1))?);
            Ok(Value::obj().set("rise", rise).set("set", set).into())
        }
        1213 => Ok(Value::Num(day_of_year(num_of(input.at(0))?, num_of(input.at(1))?)?)),
        1214 => read_heliodon_sun(input.at(0)),
        1215 => heliodon_fields(input.at(0), input.at(1)),
        1216 => {
            let s = input.at(0);
            let alt = num_of(s.get("altitude"))?;
            let az = num_of(s.get("azimuth"))?;
            let r = rad();
            let alt = js::max(0.0, alt) * r;
            let az = az * r;
            Ok(Value::Nums(vec![-js::sin(az) * js::cos(alt), -js::cos(az) * js::cos(alt), -js::sin(alt)]))
        }
        _ => Err(format!("no operation {op}")),
    }
}
