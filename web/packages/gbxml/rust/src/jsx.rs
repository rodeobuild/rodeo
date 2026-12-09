//! JavaScript's own rules the reader leans on: `n.toLocaleString("en")` for a count, and the order Object.entries
//! gives a plain object's keys (the whole numbers first, ascending, then the rest in the order they were set).

/// `n.toLocaleString("en")` for a whole count: its digits in threes with commas, "1,234,567".
pub fn locale_en(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3);
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// Whether a key is an array index (a canonical whole number below 2^32 - 1): JavaScript lists those first.
fn index_of_key(key: &str) -> Option<u64> {
    let b = key.as_bytes();
    if b.is_empty() || b.len() > 10 || !b.iter().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if b.len() > 1 && b[0] == b'0' {
        return None;
    }
    let v: u64 = key.parse().ok()?;
    if v < 4_294_967_295 {
        Some(v)
    } else {
        None
    }
}

/// Object.entries of a plain object whose keys were set in `entries` order: array-index keys ascending, then the rest in
/// the order they were first set.
pub fn entries_in_js_order(entries: &[(String, usize)]) -> Vec<(String, usize)> {
    let mut indexed: Vec<(u64, &(String, usize))> = Vec::new();
    let mut named: Vec<(String, usize)> = Vec::new();
    for e in entries {
        match index_of_key(&e.0) {
            Some(i) => indexed.push((i, e)),
            None => named.push(e.clone()),
        }
    }
    indexed.sort_by_key(|(i, _)| *i);
    let mut out: Vec<(String, usize)> = indexed.into_iter().map(|(_, e)| e.clone()).collect();
    out.extend(named);
    out
}
