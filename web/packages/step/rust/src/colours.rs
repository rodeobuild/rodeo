//! stepColours.ts in Rust: styledColours (the colour of each styled item, read from the DATA section's bytes, a Latin-1
//! text as the TypeScript sees it) and srgbEncode. Each regex of the TypeScript is the same scan here, on the bytes.

use crate::layers::{find_sub, is, string_at, unpair, OrdMap};
use rodeo_format::js;

/// One styled item: the entity it styles (its number, type and name), and the colour the file gives it (0..1).
pub struct StyledColour {
    pub item: f64,
    pub item_type: String,
    pub name: String,
    pub color: [f64; 3],
    pub overriding: bool,
}

/// One entity of an instance: its type and the text between its parentheses (strings kept), both in the body.
#[derive(Clone, Copy)]
struct Sub<'a> {
    ty: &'a [u8],
    args: &'a [u8],
}

/// The instances of a file by number: the entities of each (a simple instance has one, a complex one has several).
type Instances<'a> = OrdMap<Vec<Sub<'a>>>;

/// colourFrom's budget: the instances one search may visit.
struct Budget {
    left: i64,
}

/// DRAUGHTING_PRE_DEFINED_COLOUR names, as STEP gives them, in 0..1.
fn named(name: &str) -> Option<[f64; 3]> {
    Some(match name {
        "black" => [0.0, 0.0, 0.0],
        "white" => [1.0, 1.0, 1.0],
        "red" => [1.0, 0.0, 0.0],
        "green" => [0.0, 1.0, 0.0],
        "blue" => [0.0, 0.0, 1.0],
        "yellow" => [1.0, 1.0, 0.0],
        "cyan" => [0.0, 1.0, 1.0],
        "magenta" => [1.0, 0.0, 1.0],
        _ => return None,
    })
}

/// A copy with each quoted string's inside blanked (blankStrings).
fn blank_strings(s: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'\'' {
            if let Some((_, end)) = string_at(s, i) {
                out.push(b'\'');
                out.extend(std::iter::repeat_n(b' ', end - i - 2));
                out.push(b'\'');
                i = end;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

/// The type name before the "(" at `i`: what `/([A-Z][A-Z0-9_]*)\s*$/` finds in the text before `i`, as a range.
fn type_before(blank: &[u8], i: usize) -> Option<(usize, usize)> {
    let mut k = i;
    while k > 0 && js::is_space(blank[k - 1] as char) {
        k -= 1;
    }
    let mut p = k;
    while p > 0 && (blank[p - 1].is_ascii_uppercase() || blank[p - 1].is_ascii_digit() || blank[p - 1] == b'_') {
        p -= 1;
    }
    while p < k && !blank[p].is_ascii_uppercase() {
        p += 1;
    }
    (p < k).then_some((p, k))
}

/// The entities of an instance's body (subsOf): `TYPE(args)`, or `(TYPE(args) TYPE2(args) ...)` for a complex instance.
fn subs_of(body: &[u8]) -> Vec<Sub<'_>> {
    let blank = blank_strings(body);
    let first = blank.iter().find(|&&b| !js::is_space(b as char));
    let base: i64 = i64::from(first == Some(&b'('));
    let mut subs = Vec::new();
    // (type range, start of the args, depth)
    let mut open: Vec<((usize, usize), usize, i64)> = Vec::new();
    let mut depth: i64 = 0;
    for i in 0..blank.len() {
        let c = blank[i];
        if c == b'(' {
            if depth == base {
                if let Some(range) = type_before(&blank, i) {
                    open.push((range, i + 1, depth));
                }
            }
            depth += 1;
        } else if c == b')' {
            depth -= 1;
            if let Some(&(_, _, top_depth)) = open.last() {
                if top_depth == depth {
                    let ((p, k), start, _) = open.pop().unwrap_or(((0, 0), 0, 0));
                    subs.push(Sub { ty: &body[p..k], args: &body[start..i] });
                }
            }
        }
    }
    subs
}

fn is_line_break(b: u8) -> bool {
    b == b'\n' || b == b'\r'
}

/// The first position of `needle` in `s` at or after `from`.
fn find(s: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    find_sub(s, needle, from)
}

/// Every instance of a file's DATA section, by number (instancesOf).
fn instances_of(text: &[u8]) -> Instances<'_> {
    let mut out = Instances::new();
    // /^DATA\s*;/m: DATA at the start of a line, then whitespace and a semicolon
    let mut start = None;
    for p in 0..text.len() {
        if (p == 0 || is_line_break(text[p - 1])) && text[p..].starts_with(b"DATA") {
            let mut q = p + 4;
            while q < text.len() && js::is_space(text[q] as char) {
                q += 1;
            }
            if q < text.len() && text[q] == b';' {
                start = Some(p);
                break;
            }
        }
    }
    let Some(start) = start else { return out };
    let end = find(text, b"ENDSEC;", start).unwrap_or(text.len());
    let data = &text[start..end];
    let blanked = blank_strings(data);
    let n = blanked.len();
    let mut i = 0;
    while i < n {
        // #(\d+)\s*=\s*: the next head
        if blanked[i] != b'#' {
            i += 1;
            continue;
        }
        let mut k = i + 1;
        while k < n && blanked[k].is_ascii_digit() {
            k += 1;
        }
        if k == i + 1 {
            i += 1;
            continue;
        }
        let digits = i + 1..k;
        let mut e = k;
        while e < n && js::is_space(blanked[e] as char) {
            e += 1;
        }
        if e >= n || blanked[e] != b'=' {
            i += 1;
            continue;
        }
        let eq = e;
        e += 1;
        while e < n && js::is_space(blanked[e] as char) {
            e += 1;
        }
        // a head with no ";" after it has none after any later head either, so the search ends there
        let Some(semi) = find(&blanked, b";", e) else { break };
        let id = js::to_number(&js::latin1(&blanked[digits]));
        let body = trim_bytes(&data[eq + 1..semi]);
        let subs = subs_of(body);
        if !subs.is_empty() {
            out.set(id, subs);
        }
        i = semi + 1;
    }
    out
}

/// JavaScript's trim on bytes.
fn trim_bytes(s: &[u8]) -> &[u8] {
    let mut a = 0;
    let mut b = s.len();
    while a < b && js::is_space(s[a] as char) {
        a += 1;
    }
    while b > a && js::is_space(s[b - 1] as char) {
        b -= 1;
    }
    &s[a..b]
}

/// The `#n` references in a text (refsIn: `/#(\d+)/g`).
fn refs_in(text: &[u8]) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < text.len() {
        if text[i] == b'#' {
            let mut k = i + 1;
            while k < text.len() && text[k].is_ascii_digit() {
                k += 1;
            }
            if k > i + 1 {
                out.push(js::to_number(&js::latin1(&text[i + 1..k])));
                i = k;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// The three numbers of a COLOUR_RGB's arguments: `/,\s*(N1)\s*,\s*(N2)\s*,\s*(N3)\s*$/` on the blanked text, where N is
/// a run of `-+0-9.Ee`. The match ends at the text's end, so the numbers are read back from there.
fn rgb_numbers(s: &[u8]) -> Option<[f64; 3]> {
    let is_number = |b: u8| b.is_ascii_digit() || matches!(b, b'-' | b'+' | b'.' | b'E' | b'e');
    let skip_back = |mut k: usize| {
        while k > 0 && js::is_space(s[k - 1] as char) {
            k -= 1;
        }
        k
    };
    let mut k = s.len();
    let mut spans = [(0usize, 0usize); 3];
    for slot in (0..3).rev() {
        k = skip_back(k);
        let end = k;
        while k > 0 && is_number(s[k - 1]) {
            k -= 1;
        }
        if k == end {
            return None;
        }
        spans[slot] = (k, end);
        k = skip_back(k);
        if k == 0 || s[k - 1] != b',' {
            return None;
        }
        k -= 1;
    }
    Some(spans.map(|(a, b)| js::to_number(&js::latin1(&s[a..b]))))
}

/// The first colour reached from an instance through its references (colourFrom), or None. A search visits at most its
/// budget of instances, and no more than eight levels down.
fn colour_from(id: f64, all: &Instances, depth: u32, budget: &mut Budget) -> Option<[f64; 3]> {
    if depth > 8 || budget.left <= 0 {
        return None;
    }
    budget.left -= 1;
    let subs = all.get(id)?;
    for sub in subs {
        if is(sub.ty, "COLOUR_RGB") {
            if let Some(c) = rgb_numbers(&blank_strings(sub.args)) {
                return Some(c);
            }
        }
        if is(sub.ty, "DRAUGHTING_PRE_DEFINED_COLOUR") {
            // /'([^']*)'/ on the arguments, lowercased (a name that is none gives no colour)
            if let Some(p) = sub.args.iter().position(|&b| b == b'\'') {
                if let Some(q) = sub.args[p + 1..].iter().position(|&b| b == b'\'') {
                    let name = js::latin1(&sub.args[p + 1..p + 1 + q]).to_lowercase();
                    if let Some(c) = named(&name) {
                        return Some(c);
                    }
                }
            }
        }
    }
    for sub in subs {
        for r in refs_in(&blank_strings(sub.args)) {
            if let Some(c) = colour_from(r, all, depth + 1, budget) {
                return Some(c);
            }
        }
    }
    None
}

/// The colour of every styled item of a file's text that reaches a colour, in file order (styledColours).
pub fn styled_colours(text: &[u8]) -> Vec<StyledColour> {
    let all = instances_of(text);
    let mut out = Vec::new();
    for (_, subs) in all.iter() {
        for sub in subs {
            let overriding = is(sub.ty, "OVER_RIDING_STYLED_ITEM");
            if !overriding && !is(sub.ty, "STYLED_ITEM") {
                continue;
            }
            let blank = blank_strings(sub.args);
            // the styles: the references in the first parenthesised list; the item: the first reference after it
            let Some(open) = blank.iter().position(|&b| b == b'(') else { continue };
            let mut depth: i64 = 0;
            let mut close = None;
            for (i, &b) in blank.iter().enumerate().skip(open) {
                if close.is_some() {
                    break;
                }
                if b == b'(' {
                    depth += 1;
                } else if b == b')' {
                    depth -= 1;
                    if depth == 0 {
                        close = Some(i);
                    }
                }
            }
            let Some(close) = close else { continue };
            let styles = refs_in(&blank[open..close]);
            let Some(&item) = refs_in(&blank[close..]).first() else { continue };
            let mut color = None;
            for r in styles {
                let mut budget = Budget { left: 8 * all.len() as i64 + 1024 };
                color = colour_from(r, &all, 0, &mut budget);
                if color.is_some() {
                    break;
                }
            }
            let Some(color) = color else { continue };
            let target = all.get(item).and_then(|s| s.first());
            let (item_type, name) = match target {
                Some(t) => {
                    // /'((?:[^']|'')*)'/ on the target's arguments
                    let name = match (0..t.args.len()).filter(|&p| t.args[p] == b'\'').find_map(|p| string_at(t.args, p).map(|(c, _)| (p, c))) {
                        Some((p, c)) => js::latin1(&unpair(&t.args[p + 1..c])),
                        None => String::new(),
                    };
                    (js::latin1(t.ty), name)
                }
                None => (String::new(), String::new()),
            };
            out.push(StyledColour { item, item_type, name, color, overriding });
        }
    }
    out
}

/// The sRGB value of a linear-light channel (srgbEncode): the inverse of the sRGB transfer function.
pub fn srgb_encode(linear: f64) -> f64 {
    let c = js::min(1.0, js::max(0.0, linear));
    if c <= 0.0031308 {
        12.92 * c
    } else {
        1.055 * js::pow(c, 1.0 / 2.4) - 0.055
    }
}
