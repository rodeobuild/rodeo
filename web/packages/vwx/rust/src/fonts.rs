//! fonts.ts's `isNarrowFont`: `/narrow|condensed|compressed/i` on a font's name. The pattern has no `u` flag, so its
//! case folding is ASCII's: a non-ASCII letter never folds to one of these ASCII letters.

/// isNarrowFont: a font drawn narrower than its family's regular face (Arial Narrow, … Condensed). False for no name.
pub fn is_narrow_font(name: Option<&str>) -> bool {
    match name {
        None => false,
        Some(n) => {
            let lower = n.to_ascii_lowercase();
            ["narrow", "condensed", "compressed"].iter().any(|w| lower.contains(w))
        }
    }
}
