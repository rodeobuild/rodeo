//! fonts.ts's `isNarrowFont`: `/narrow|condensed|compressed|\bcond\b|cn(?:oul)? bt\b/i` on a font's name. The pattern has no
//! `u` flag, so its case folding is ASCII's (a non-ASCII letter never folds to one of these ASCII letters) and a word is
//! ASCII letters, digits and underscores.

/// Whether `w` is in `s` with no word character after it, nor before it when `whole`.
fn ends_word(s: &str, w: &str, whole: bool) -> bool {
    let word = |b: Option<&u8>| b.is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_');
    let bytes = s.as_bytes();
    s.match_indices(w).any(|(i, _)| !word(bytes.get(i + w.len())) && !(whole && i > 0 && word(bytes.get(i - 1))))
}

/// isNarrowFont: a font drawn narrower than its family's regular face (Arial Narrow, … Condensed, … Cn BT). False for no name.
pub fn is_narrow_font(name: Option<&str>) -> bool {
    match name {
        None => false,
        Some(n) => {
            let lower = n.to_ascii_lowercase();
            ["narrow", "condensed", "compressed"].iter().any(|w| lower.contains(w))
                || ends_word(&lower, "cond", true)
                || ends_word(&lower, "cn bt", false)
                || ends_word(&lower, "cnoul bt", false)
        }
    }
}
