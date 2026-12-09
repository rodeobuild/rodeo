//! The JavaScript built-ins the reader uses that rodeo-format does not carry: `new Date(ms).toISOString()` (a time in
//! Navisworks property tabs) with its RangeError, and the Adler-32 that ends each zlib stream.

/// `new Date(t).toISOString()`: the time clipped as the Date constructor clips it (NaN past 8.64e15 ms), then written as
/// YYYY-MM-DDTHH:mm:ss.sssZ, years past 9999 or before 0 with a sign and six digits. Past the clip, V8 throws
/// RangeError "Invalid time value".
pub fn iso_from_ms(t: f64) -> Result<String, String> {
    if !t.is_finite() || t.abs() > 8.64e15 {
        return Err("Invalid time value".into());
    }
    let ms = t.trunc() as i64;
    let days = ms.div_euclid(86_400_000);
    let in_day = ms.rem_euclid(86_400_000);
    let (year, month, day) = civil_from_days(days);
    let hour = in_day / 3_600_000;
    let minute = (in_day / 60_000) % 60;
    let second = (in_day / 1000) % 60;
    let millis = in_day % 1000;
    let year_text = if (0..=9999).contains(&year) {
        format!("{year:04}")
    } else if year < 0 {
        format!("-{:06}", -year)
    } else {
        format!("+{year:06}")
    };
    Ok(format!("{year_text}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z"))
}

/// The proleptic Gregorian date of a count of days since 1970-01-01 (Howard Hinnant's civil_from_days).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    (year, month, day)
}

/// The Adler-32 of bytes, as the zlib trailer holds it.
pub fn adler32(d: &[u8]) -> u32 {
    let mut a: u64 = 1;
    let mut b: u64 = 0;
    for chunk in d.chunks(5552) {
        for &x in chunk {
            a += x as u64;
            b += a;
        }
        a %= 65521;
        b %= 65521;
    }
    ((b << 16) | a) as u32
}
