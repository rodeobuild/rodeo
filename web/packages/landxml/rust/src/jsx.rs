//! JavaScript behaviour the LandXML reader needs that rodeo_format's js.rs does not give: `Number.prototype.toLocaleString`
//! in the "en" locale with a maximum of fraction digits (the warnings' numbers are written with it).

/// `x.toLocaleString("en", { maximumFractionDigits })`: digits grouped in threes, the fraction rounded half away from zero
/// (ECMA-402's default halfExpand) from the number's shortest round-trip decimal, trailing zeros dropped. A negative
/// number keeps its minus sign even when it rounds to zero, and -0 is "-0", as Intl writes them; NaN is "NaN" and the
/// infinities are "∞" and "-∞".
pub fn to_locale_en(x: f64, max_frac: usize) -> String {
    if x.is_nan() {
        return "NaN".to_string();
    }
    let body = if x.is_infinite() { "∞".to_string() } else { digits_en(x.abs(), max_frac) };
    if x.is_sign_negative() {
        format!("-{body}")
    } else {
        body
    }
}

/// A non-negative finite number, grouped and rounded to `max_frac` fraction digits.
fn digits_en(a: f64, max_frac: usize) -> String {
    // the shortest round-trip digits, as "d.ddde±x": the digits, and the position of the decimal point (value = 0.digits × 10^point)
    let mut digits: Vec<u8> = Vec::new();
    let mut point: i64 = 0;
    if a != 0.0 {
        let text = format!("{a:e}");
        let (mantissa, exp) = text.split_once('e').unwrap_or((text.as_str(), "0"));
        digits = mantissa.bytes().filter(|b| *b != b'.').map(|b| b - b'0').collect();
        point = exp.parse::<i64>().unwrap_or(0) + 1;
    }
    let keep = point + max_frac as i64;
    if keep < 0 {
        digits.clear();
        point = 0;
    } else if digits.len() as i64 > keep {
        let round_up = digits[keep as usize] >= 5;
        digits.truncate(keep as usize);
        if round_up {
            let mut carry = true;
            let mut i = digits.len();
            while carry && i > 0 {
                i -= 1;
                if digits[i] == 9 {
                    digits[i] = 0;
                } else {
                    digits[i] += 1;
                    carry = false;
                }
            }
            if carry {
                digits.insert(0, 1);
                point += 1;
            }
        }
    }
    let mut int_part: Vec<u8> = Vec::new();
    let mut frac: Vec<u8> = Vec::new();
    if point <= 0 {
        int_part.push(b'0');
        frac.extend(std::iter::repeat(0u8).take((-point) as usize));
        frac.extend_from_slice(&digits);
    } else {
        for i in 0..point as usize {
            int_part.push(digits.get(i).map_or(b'0', |d| b'0' + d));
        }
        if (point as usize) < digits.len() {
            frac.extend_from_slice(&digits[point as usize..]);
        }
    }
    while frac.last() == Some(&0) {
        frac.pop();
    }
    let mut grouped = String::new();
    for (i, d) in int_part.iter().enumerate() {
        if i > 0 && (int_part.len() - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(*d as char);
    }
    if frac.is_empty() {
        return grouped;
    }
    let fraction: String = frac.iter().map(|d| (b'0' + d) as char).collect();
    format!("{grouped}.{fraction}")
}
