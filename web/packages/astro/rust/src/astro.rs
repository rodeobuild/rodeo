//! ../src/astro.ts in Rust, step for step (ops 1 to 21 for the per-instant functions, the scans as one call each).
//!
//!    1 sunPosition(ms)                          -> {lon, lat, ra, dec, km}
//!    2 moonPosition(ms)                         -> {lon, lat, ra, dec, km}
//!    3 siderealTime(ms)                         -> Num
//!    4 skyPlace(ra, dec, km, ms, lat, lon)      -> {altitude, azimuth, hourAngle} (km NaN: no parallax)
//!    5 sunSky(ms, lat, lon)                     -> {altitude, azimuth, hourAngle}
//!    6 moonSky(ms, lat, lon)                    -> {altitude, azimuth, hourAngle}
//!    7 equationOfTime(ms)                       -> Num
//!    8 moonPhase(ms)                            -> {angle, lit, age, name, waxing, km}
//!    9 phaseName(angle, near)                   -> Str (undefined for a NaN angle)
//!   10 utc(year, month, day, hours)             -> Num (Date.UTC by integer day arithmetic)
//!   11 dayOfYear(year, month, day)              -> Num
//!   12 daysInMonth(year, month)                 -> Num
//!   13 seasons(year)                            -> {march, june, september, december}
//!   14 phaseEvents(from, to)                    -> [{ms, quarter, name}]  (one scan, sorted as Array.prototype.sort)
//!   15 apsides(from, to)                        -> [{ms, kind, km}]
//!   16 sunPassage(from, lat, lon, horizon)      -> {rise, set, transit, transitAltitude, riseAzimuth, setAzimuth}
//!   17 moonPassage(from, lat, lon, hours)       -> the same
//!   18 sunDay(year, month, day, lat, lon, zone) -> {declination, equationOfTime, noon, noonAltitude}
//!   19 solarSky(declination, solarHour, lat)    -> {altitude, azimuth, hourAngle}
//!   20 rev(deg)                                 -> Num
//!   21 wrap180(deg)                             -> Num
//!
//! Math's trigonometry goes through js:: (the engine's own functions), so the numbers are JavaScript's to the bit. A
//! value that is not a number where a number is read is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const RAD: f64 = std::f64::consts::PI / 180.0;
const DAY_MS: f64 = 86_400_000.0;
const HOUR_MS: f64 = 3_600_000.0;
/// The mean synodic month, days.
pub const SYNODIC_DAYS: f64 = 29.530588853;
/// The moon's mean distance, km, and the Earth's equatorial radius, km.
pub const MOON_MEAN_KM: f64 = 384_400.0;
pub const EARTH_RADIUS_KM: f64 = 6378.14;
/// The sun's mean distance, km.
pub const AU_KM: f64 = 149_597_870.7;
pub const SUN_HORIZON: f64 = -0.833;
pub const MOON_HORIZON: f64 = 0.125;

const PHASE_NAMES: [&str; 8] = [
    "New Moon",
    "Waxing Crescent",
    "First Quarter",
    "Waxing Gibbous",
    "Full Moon",
    "Waning Gibbous",
    "Last Quarter",
    "Waning Crescent",
];

fn sin(deg: f64) -> f64 {
    js::sin(deg * RAD)
}

fn cos(deg: f64) -> f64 {
    js::cos(deg * RAD)
}

/// Math.atan2(y, x) / RAD
fn atan2(y: f64, x: f64) -> f64 {
    js::atan2(y, x) / RAD
}

/// Math.asin(Math.max(-1, Math.min(1, x))) / RAD
fn asin(x: f64) -> f64 {
    js::asin(js::max(-1.0, js::min(1.0, x))) / RAD
}

/// Math.acos(Math.max(-1, Math.min(1, x))) / RAD
fn acos(x: f64) -> f64 {
    js::acos(js::max(-1.0, js::min(1.0, x))) / RAD
}

/// ((deg % 360) + 360) % 360
pub fn rev(deg: f64) -> f64 {
    js::rem(js::rem(deg, 360.0) + 360.0, 360.0)
}

/// a > 180 ? a - 360 : a, of rev(deg)
pub fn wrap180(deg: f64) -> f64 {
    let a = rev(deg);
    if a > 180.0 {
        a - 360.0
    } else {
        a
    }
}

/// The days from 1970-01-01 of a proleptic Gregorian date (month 1 to 12).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The proleptic Gregorian date (year, month 1 to 12, day) of a count of days from 1970-01-01.
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Date.UTC(year, month, day) with month counted from 0, as JavaScript reads it: a year from 0 to 99 is 1900 to 1999,
/// a month or day past its range carries over, and the result is NaN when it is not a time. Integer arithmetic on the
/// days; a value too big for it is handed to the TypeScript.
pub fn date_utc(year: f64, month: f64, day: f64) -> R<f64> {
    if !(year.is_finite() && month.is_finite() && day.is_finite()) {
        return Ok(f64::NAN);
    }
    let y = js::trunc(year);
    let m = js::trunc(month);
    let d = js::trunc(day);
    if y.abs() > 1e9 || m.abs() > 1e9 || d.abs() > 1e9 {
        return Err(to_typescript("a date past a billion years, months or days"));
    }
    let y = (if (0.0..=99.0).contains(&y) { y + 1900.0 } else { y }) as i64;
    let mi = m as i64;
    let year_carry = mi.div_euclid(12);
    let mon0 = mi.rem_euclid(12);
    let days = days_from_civil(y + year_carry, mon0 + 1, 1) + d as i64 - 1;
    let t = days as f64 * DAY_MS;
    if t.abs() > 8.64e15 {
        return Ok(f64::NAN);
    }
    Ok(t + 0.0)
}

/// Days since 2000 January 0.0 UT, the epoch of the elements below.
fn day_number(ms: f64) -> f64 {
    ms / DAY_MS + 2440587.5 - 2451543.5
}

/// The obliquity of the ecliptic at an instant.
fn obliquity(d: f64) -> f64 {
    23.4393 - 3.563e-7 * d
}

#[derive(Clone, Copy)]
pub struct Equatorial {
    pub lon: f64,
    pub lat: f64,
    pub ra: f64,
    pub dec: f64,
    pub km: f64,
}

impl Equatorial {
    pub fn value(&self) -> Value {
        Value::obj().set("lon", self.lon).set("lat", self.lat).set("ra", self.ra).set("dec", self.dec).set("km", self.km).into()
    }
}

/// {ra, dec} of equatorial(lon, lat, d)
fn equatorial(lon: f64, lat: f64, d: f64) -> (f64, f64) {
    let e = obliquity(d);
    let x = cos(lon) * cos(lat);
    let y = sin(lon) * cos(lat);
    let z = sin(lat);
    let ye = y * cos(e) - z * sin(e);
    let ze = y * sin(e) + z * cos(e);
    (rev(atan2(ye, x)), atan2(ze, js::hypot2(x, ye)))
}

/// The sun's mean anomaly M, argument of perihelion w, mean longitude L and eccentricity e.
struct SunElements {
    m: f64,
    w: f64,
    l: f64,
    e: f64,
}

fn sun_elements(d: f64) -> SunElements {
    let w = 282.9404 + 4.70935e-5 * d;
    let m = rev(356.047 + 0.9856002585 * d);
    SunElements { m, w, l: rev(m + w), e: 0.016709 - 1.151e-9 * d }
}

/// Where the sun is, seen from the Earth's centre.
pub fn sun_position(ms: f64) -> Equatorial {
    let d = day_number(ms);
    let s = sun_elements(d);
    let (m, w, e) = (s.m, s.w, s.e);
    let ee = m + (e / RAD) * sin(m) * (1.0 + e * cos(m));
    let xv = cos(ee) - e;
    let yv = (1.0 - e * e).sqrt() * sin(ee);
    let lon = rev(atan2(yv, xv) + w);
    let (ra, dec) = equatorial(lon, 0.0, d);
    Equatorial { lon, lat: 0.0, ra, dec, km: js::hypot2(xv, yv) * AU_KM }
}

/// Where the moon is, seen from the Earth's centre.
pub fn moon_position(ms: f64) -> Equatorial {
    let d = day_number(ms);
    let n = 125.1228 - 0.0529538083 * d;
    let i = 5.1454;
    let w = 318.0634 + 0.1643573223 * d;
    let a = 60.2666;
    let e = 0.0549;
    let m = rev(115.3654 + 13.0649929509 * d);
    let mut ee = m + (e / RAD) * sin(m) * (1.0 + e * cos(m));
    for _ in 0..6 {
        ee -= (ee - (e / RAD) * sin(ee) - m) / (1.0 - e * cos(ee));
    }
    let xv = a * (cos(ee) - e);
    let yv = a * (1.0 - e * e).sqrt() * sin(ee);
    let v = atan2(yv, xv);
    let mut r = js::hypot2(xv, yv);
    let xh = r * (cos(n) * cos(v + w) - sin(n) * sin(v + w) * cos(i));
    let yh = r * (sin(n) * cos(v + w) + cos(n) * sin(v + w) * cos(i));
    let zh = r * sin(v + w) * sin(i);
    let mut lon = atan2(yh, xh);
    let mut lat = atan2(zh, js::hypot2(xh, yh));
    // the main periodic terms: the sun's pull on the moon's orbit
    let s = sun_elements(d);
    let ms_ = s.m;
    let mm = m;
    let lm = rev(n + w + m);
    let dd = lm - s.l;
    let f = lm - n;
    lon += -1.274 * sin(mm - 2.0 * dd) + 0.658 * sin(2.0 * dd) - 0.186 * sin(ms_) - 0.059 * sin(2.0 * mm - 2.0 * dd) - 0.057 * sin(mm - 2.0 * dd + ms_)
        + 0.053 * sin(mm + 2.0 * dd)
        + 0.046 * sin(2.0 * dd - ms_)
        + 0.041 * sin(mm - ms_)
        - 0.035 * sin(dd)
        - 0.031 * sin(mm + ms_)
        - 0.015 * sin(2.0 * f - 2.0 * dd)
        + 0.011 * sin(mm - 4.0 * dd);
    lat += -0.173 * sin(f - 2.0 * dd) - 0.055 * sin(mm - f - 2.0 * dd) - 0.046 * sin(mm + f - 2.0 * dd) + 0.033 * sin(f + 2.0 * dd) + 0.017 * sin(2.0 * mm + f);
    r += -0.58 * cos(mm - 2.0 * dd) - 0.46 * cos(2.0 * dd);
    lon = rev(lon);
    let (ra, dec) = equatorial(lon, lat, d);
    Equatorial { lon, lat, ra, dec, km: r * EARTH_RADIUS_KM }
}

/// Greenwich mean sidereal time at an instant, degrees.
pub fn sidereal_time(ms: f64) -> f64 {
    let d = day_number(ms);
    let ut = js::rem(js::rem(ms, DAY_MS) + DAY_MS, DAY_MS) / HOUR_MS;
    rev(sun_elements((d - 0.5).floor() + 0.5 + ut / 24.0).l + 180.0 + ut * 15.0)
}

#[derive(Clone, Copy)]
pub struct SkyPlace {
    pub altitude: f64,
    pub azimuth: f64,
    pub hour_angle: f64,
}

impl SkyPlace {
    pub fn value(&self) -> Value {
        Value::obj().set("altitude", self.altitude).set("azimuth", self.azimuth).set("hourAngle", self.hour_angle).into()
    }
}

/// Where a body at (ra, dec, km) stands in the sky of a place at an instant (skyPlace). A NaN km gives no parallax, as
/// an undefined one does in the TypeScript.
pub fn sky_place(ra: f64, dec: f64, km: f64, ms: f64, latitude: f64, longitude: f64) -> SkyPlace {
    let ha = wrap180(sidereal_time(ms) + longitude - ra);
    // the latitude's sin and cos, each taken once (the same calls on the same number, so the same bits)
    let (sin_lat, cos_lat) = (sin(latitude), cos(latitude));
    let x = cos(ha) * cos(dec);
    let y = sin(ha) * cos(dec);
    let z = sin(dec);
    let xh = x * sin_lat - z * cos_lat;
    let zh = x * cos_lat + z * sin_lat;
    let mut altitude = asin(zh);
    if km < 1e7 {
        altitude -= asin(EARTH_RADIUS_KM / km) * cos(altitude);
    }
    SkyPlace { altitude, azimuth: rev(atan2(y, xh) + 180.0), hour_angle: ha }
}

pub fn sun_sky(ms: f64, latitude: f64, longitude: f64) -> SkyPlace {
    let eq = sun_position(ms);
    sky_place(eq.ra, eq.dec, eq.km, ms, latitude, longitude)
}

pub fn moon_sky(ms: f64, latitude: f64, longitude: f64) -> SkyPlace {
    let eq = moon_position(ms);
    sky_place(eq.ra, eq.dec, eq.km, ms, latitude, longitude)
}

/// The equation of time at an instant, minutes.
pub fn equation_of_time(ms: f64) -> f64 {
    let d = day_number(ms);
    wrap180(sun_elements(d).l - sun_position(ms).ra) * 4.0
}

/// The name of a phase angle: the four principal phases within `near` degrees, else the stretch between. None where
/// the TypeScript would index past its names (a NaN angle).
pub fn phase_name(angle: f64, near: f64) -> Option<&'static str> {
    let a = rev(angle);
    for k in 0..4 {
        let kf = k as f64;
        if wrap180(a - kf * 90.0).abs() <= near {
            return Some(PHASE_NAMES[k * 2]);
        }
    }
    let idx = (a / 90.0).floor() * 2.0 + 1.0;
    if idx.is_finite() && idx >= 0.0 && idx < 8.0 {
        Some(PHASE_NAMES[idx as usize])
    } else {
        None
    }
}

/// The moon's phase angle at an instant: moonPhase(ms).angle.
fn phase_angle(ms: f64) -> f64 {
    let m = moon_position(ms);
    let s = sun_position(ms);
    rev(m.lon - s.lon)
}

pub struct MoonPhase {
    pub angle: f64,
    pub lit: f64,
    pub age: f64,
    pub name: Option<&'static str>,
    pub waxing: bool,
    pub km: f64,
}

pub fn moon_phase(ms: f64) -> MoonPhase {
    let m = moon_position(ms);
    let s = sun_position(ms);
    let angle = rev(m.lon - s.lon);
    let elongation = acos(cos(m.lon - s.lon) * cos(m.lat));
    MoonPhase {
        angle,
        lit: (1.0 - cos(elongation)) / 2.0,
        age: (angle / 360.0) * SYNODIC_DAYS,
        name: phase_name(angle, 6.1),
        waxing: angle < 180.0,
        km: m.km,
    }
}

/// Finds where `f` crosses zero going up between `a` and `b`, to a second.
fn bisect(f: impl Fn(f64) -> f64, a: f64, b: f64) -> f64 {
    let mut lo = a;
    let mut hi = b;
    while hi - lo > 1000.0 {
        let mid = (lo + hi) / 2.0;
        if f(mid) < 0.0 {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    (lo + hi) / 2.0
}

/// The new moons, quarters and full moons from `from` up to `to` (phaseEvents): one scan, sorted by instant.
fn phase_events(from: f64, to: f64) -> Vec<(f64, usize)> {
    let step = 6.0 * HOUR_MS;
    let mut out: Vec<(f64, usize)> = Vec::new();
    let mut prev = phase_angle(from);
    let mut t = from;
    while t < to {
        let end = js::min(to, t + step);
        let next = phase_angle(end);
        for q in 0..4usize {
            let target = q as f64 * 90.0;
            // the angle only grows, by about 3 degrees a step: a crossing is the target lying between the two
            if wrap180(prev - target) < 0.0 && wrap180(next - target) >= 0.0 && wrap180(prev - target).abs() < 20.0 {
                out.push((bisect(|ms| wrap180(phase_angle(ms) - target), t, end), q));
            }
        }
        prev = next;
        t += step;
    }
    js::sort_by(&mut out, |a, b| a.0 - b.0);
    out
}

fn phase_events_value(from: f64, to: f64) -> Value {
    Value::Arr(
        phase_events(from, to)
            .into_iter()
            .map(|(ms, q)| Value::obj().set("ms", ms).set("quarter", q as f64).set("name", PHASE_NAMES[q * 2]).into())
            .collect(),
    )
}

/// The moon's perigees and apogees from `from` up to `to` (apsides): one scan, in order.
fn apsides(from: f64, to: f64) -> Vec<(f64, &'static str, f64)> {
    let step = 6.0 * HOUR_MS;
    let km = |ms: f64| moon_position(ms).km;
    // the rate of change of the distance, which is zero at an apsis
    let rate = |ms: f64| km(ms + 600_000.0) - km(ms - 600_000.0);
    let mut out = Vec::new();
    let mut prev = rate(from);
    let mut t = from;
    while t < to {
        let end = js::min(to, t + step);
        let next = rate(end);
        if prev < 0.0 && next >= 0.0 {
            let ms = bisect(rate, t, end);
            out.push((ms, "perigee", km(ms)));
        } else if prev > 0.0 && next <= 0.0 {
            let ms = bisect(|x| -rate(x), t, end);
            out.push((ms, "apogee", km(ms)));
        }
        prev = next;
        t += step;
    }
    out
}

fn apsides_value(from: f64, to: f64) -> Value {
    Value::Arr(apsides(from, to).into_iter().map(|(ms, kind, km)| Value::obj().set("ms", ms).set("kind", Value::Str(kind.to_string())).set("km", km).into()).collect())
}

pub struct Passage {
    pub rise: Option<f64>,
    pub set: Option<f64>,
    pub transit: f64,
    pub transit_altitude: f64,
    pub rise_azimuth: Option<f64>,
    pub set_azimuth: Option<f64>,
}

impl Passage {
    fn value(&self) -> Value {
        let opt = |v: Option<f64>| match v {
            Some(x) => Value::Num(x),
            None => Value::Null,
        };
        Value::obj()
            .set("rise", opt(self.rise))
            .set("set", opt(self.set))
            .set("transit", self.transit)
            .set("transitAltitude", self.transit_altitude)
            .set("riseAzimuth", opt(self.rise_azimuth))
            .set("setAzimuth", opt(self.set_azimuth))
            .into()
    }
}

/// A body's first rising and setting and its highest stand in the `hours` after `from` (passage, with its sky function).
pub fn passage(sky: impl Fn(f64) -> SkyPlace, from: f64, hours: f64, horizon: f64) -> Passage {
    let step = 600_000.0;
    let to = from + hours * HOUR_MS;
    let mut rise: Option<f64> = None;
    let mut set: Option<f64> = None;
    let mut transit = from;
    let mut best = f64::NEG_INFINITY;
    let mut prev = sky(from).altitude - horizon;
    if prev + horizon > best {
        best = prev + horizon;
    }
    let mut t = from;
    while t < to {
        let end = js::min(to, t + step);
        let next = sky(end).altitude - horizon;
        if rise.is_none() && prev < 0.0 && next >= 0.0 {
            rise = Some(bisect(|ms| sky(ms).altitude - horizon, t, end));
        }
        if set.is_none() && prev >= 0.0 && next < 0.0 {
            set = Some(bisect(|ms| horizon - sky(ms).altitude, t, end));
        }
        if next + horizon > best {
            best = next + horizon;
            transit = end;
        }
        prev = next;
        t += step;
    }
    // the highest stand to a few seconds: where the altitude stops rising, around the best sample
    let lo = js::max(from, transit - step);
    let hi = js::min(to, transit + step);
    let slope = |ms: f64| sky(ms + 30_000.0).altitude - sky(ms - 30_000.0).altitude;
    if slope(lo) > 0.0 && slope(hi) < 0.0 {
        transit = bisect(|ms| -slope(ms), lo, hi);
    }
    Passage {
        rise,
        set,
        transit,
        transit_altitude: sky(transit).altitude,
        rise_azimuth: rise.map(|r| sky(r).azimuth),
        set_azimuth: set.map(|s| sky(s).azimuth),
    }
}

/// sunPassage(from, latitude, longitude, horizon): 24 hours, with the sun's sky.
pub fn sun_passage(from: f64, latitude: f64, longitude: f64, horizon: f64) -> Passage {
    passage(|ms| sun_sky(ms, latitude, longitude), from, 24.0, horizon)
}

/// moonPassage(from, latitude, longitude, hours), with the moon's sky.
pub fn moon_passage(from: f64, latitude: f64, longitude: f64, hours: f64) -> Passage {
    passage(|ms| moon_sky(ms, latitude, longitude), from, hours, MOON_HORIZON)
}

/// The Date.UTC-based instant (utc): year, month 1 to 12, day, and hours past its midnight.
pub fn utc(year: f64, month: f64, day: f64, hours: f64) -> R<f64> {
    Ok(date_utc(year, month - 1.0, day)? + hours * HOUR_MS)
}

/// The days in a month of a year (daysInMonth): the last day of the month, as getUTCDate reads it.
pub fn days_in_month(year: f64, month: f64) -> R<f64> {
    let t = date_utc(year, month, 0.0)?;
    if !t.is_finite() {
        return Ok(f64::NAN);
    }
    let days = (t / DAY_MS).floor() as i64;
    Ok(civil_from_days(days).2 as f64)
}

/// The day of the year, 1 for 1 January (dayOfYear).
pub fn day_of_year(year: f64, month: f64, day: f64) -> R<f64> {
    let a = date_utc(year, month - 1.0, day)?;
    let b = date_utc(year, 0.0, 1.0)?;
    Ok(js::round((a - b) / DAY_MS) + 1.0)
}

/// The instants of a year's two equinoxes and two solstices (seasons), by a bisection each.
fn seasons(year: f64) -> R<[f64; 4]> {
    let at = |target: f64, month: f64| -> R<f64> {
        let from = utc(year, month, 10.0, 0.0)?;
        Ok(bisect(|ms| wrap180(sun_position(ms).lon - target), from, from + 20.0 * DAY_MS))
    };
    Ok([at(0.0, 3.0)?, at(90.0, 6.0)?, at(180.0, 9.0)?, at(270.0, 12.0)?])
}

/// sunDay's values at a place by the clock of a time zone `zone` hours ahead of UTC.
pub fn sun_day(year: f64, month: f64, day: f64, latitude: f64, longitude: f64, zone: f64) -> R<(f64, f64, f64, f64)> {
    let noon_utc = utc(year, month, day, 12.0 - zone)?;
    let dec = sun_position(noon_utc).dec;
    let eot = equation_of_time(noon_utc);
    let noon = 12.0 - eot / 60.0 - (longitude - zone * 15.0) / 15.0;
    let noon_altitude = 90.0 - (latitude - dec).abs();
    Ok((dec, eot, noon, noon_altitude))
}

/// The sun's altitude and azimuth at a place from its declination and the solar time (solarSky).
pub fn solar_sky(declination: f64, solar_hour: f64, latitude: f64) -> SkyPlace {
    let ha = 15.0 * (solar_hour - 12.0);
    let altitude = asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(ha));
    let azimuth = rev(atan2(-sin(ha) * cos(declination), sin(declination) * cos(latitude) - cos(declination) * sin(latitude) * cos(ha)));
    SkyPlace { altitude, azimuth, hour_angle: ha }
}

fn num(input: &Value, i: usize) -> R<f64> {
    match input.at(i) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

/// A moon phase as the module gives it: {angle, lit, age, name, waxing, km} (name undefined for a NaN angle).
pub fn moon_phase_value(p: MoonPhase) -> Value {
    Value::obj()
        .set("angle", p.angle)
        .set("lit", p.lit)
        .set("age", p.age)
        .set("name", p.name.map_or(Value::Undefined, |n| Value::Str(n.to_string())))
        .set("waxing", Value::Bool(p.waxing))
        .set("km", p.km)
        .into()
}

pub fn sky_value(s: SkyPlace) -> Value {
    s.value()
}

fn sun_day_value(v: (f64, f64, f64, f64)) -> Value {
    Value::obj().set("declination", v.0).set("equationOfTime", v.1).set("noon", v.2).set("noonAltitude", v.3).into()
}

/// The module's operations (see the top of this file).
pub fn call(op: u32, input: &Value) -> R<Value> {
    Ok(match op {
        1 => sun_position(num(input, 0)?).value(),
        2 => moon_position(num(input, 0)?).value(),
        3 => Value::Num(sidereal_time(num(input, 0)?)),
        4 => sky_value(sky_place(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, num(input, 4)?, num(input, 5)?)),
        5 => sky_value(sun_sky(num(input, 0)?, num(input, 1)?, num(input, 2)?)),
        6 => sky_value(moon_sky(num(input, 0)?, num(input, 1)?, num(input, 2)?)),
        7 => Value::Num(equation_of_time(num(input, 0)?)),
        8 => moon_phase_value(moon_phase(num(input, 0)?)),
        9 => phase_name(num(input, 0)?, num(input, 1)?).map_or(Value::Undefined, |n| Value::Str(n.to_string())),
        10 => Value::Num(utc(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?)?),
        11 => Value::Num(day_of_year(num(input, 0)?, num(input, 1)?, num(input, 2)?)?),
        12 => Value::Num(days_in_month(num(input, 0)?, num(input, 1)?)?),
        13 => {
            let [march, june, september, december] = seasons(num(input, 0)?)?;
            Value::obj().set("march", march).set("june", june).set("september", september).set("december", december).into()
        }
        14 => phase_events_value(num(input, 0)?, num(input, 1)?),
        15 => apsides_value(num(input, 0)?, num(input, 1)?),
        16 => sun_passage(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?).value(),
        17 => moon_passage(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?).value(),
        18 => sun_day_value(sun_day(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, num(input, 4)?, num(input, 5)?)?),
        19 => sky_value(solar_sky(num(input, 0)?, num(input, 1)?, num(input, 2)?)),
        20 => Value::Num(rev(num(input, 0)?)),
        21 => Value::Num(wrap180(num(input, 0)?)),
        _ => return Err(format!("no operation {op}")),
    })
}
