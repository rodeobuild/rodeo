//! fuzzy.ts's fuzzyMatch, step for step, run over a whole list of texts at once (op 1, fuzzyMatchEach): the same six tiers
//! and their bands, the same scores to the bit, and the same ranges. Indexes are UTF-16 units, as JavaScript counts a string:
//! the text's own units for the ranges and the position tests, the lower-cased text's units for the searches, exactly as
//! the TypeScript mixes them. Both lower-case with lowerOf, which keeps the text's length (a dotted capital I becomes "i"),
//! so the two kinds of index line up; a word start past the end of the text is still handed over, but cannot happen.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

// the separator between the parts of a menu label
const PART_SEPARATOR: u16 = 0x203a;
// how many word starts the first query character of a scattered match is tried from
const MAX_STARTS: usize = 8;
// the bands (BAND in fuzzy.ts)
const EXACT: f64 = 7000.0;
const LAST_PART: f64 = 6000.0;
const WORD_RUN: f64 = 5000.0;
const WORDS: f64 = 4000.0;
const INITIALS: f64 = 3500.0;
const INSIDE: f64 = 3000.0;
const SCATTERED: f64 = 2000.0;

/// A match: its score and its [start, end) ranges of the text, in UTF-16 units.
#[derive(Clone, Debug)]
pub struct Match {
    pub score: f64,
    pub ranges: Vec<(usize, usize)>,
}

type Res<T> = Result<T, String>;

fn hand(why: &str) -> String {
    to_typescript(why)
}

fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// lowerOf(s): s lower-cased, kept the same length in UTF-16 units, so an index into it is an index into s. İ (U+0130)
/// lower-cases to "i" and a combining dot (U+0307), the one character whose lower case is longer; it keeps only the "i".
fn lower_of(s: &str) -> String {
    let lower = s.to_lowercase();
    // the common case: the same number of units, counted without making them
    if lower.encode_utf16().count() == s.encode_utf16().count() {
        return lower;
    }
    let s16 = units(s);
    let l16 = units(&lower);
    let mut out: Vec<u16> = Vec::with_capacity(s16.len());
    let mut j = 0;
    for &u in &s16 {
        if u == 0x130 {
            out.push(0x69);
            j += 2;
        } else {
            out.push(l16[j]);
            j += 1;
        }
    }
    String::from_utf16(&out).unwrap_or(lower)
}

// SEPARATORS, unit by unit: the same eighteen characters (a match, not a walk of the string for every unit)
fn is_sep(u: u16) -> bool {
    matches!(u, 0x20 | 0x09 | 0x203a | 0x2d | 0x5f | 0x2f | 0x2e | 0x2c | 0x3a | 0x3b | 0x28 | 0x29 | 0x5b | 0x5d | 0x26 | 0x2b | 0x27 | 0x22)
}

fn char_of(u: u16) -> Option<char> {
    char::from_u32(u as u32)
}

// u === u.toLowerCase(); a lone surrogate is its own lower case
fn is_lower(u: u16) -> bool {
    match char_of(u) {
        None => true,
        Some(c) => {
            let mut it = c.to_lowercase();
            it.next() == Some(c) && it.next().is_none()
        }
    }
}

// u !== u.toUpperCase(); a lone surrogate is its own upper case
fn is_upper_differs(u: u16) -> bool {
    match char_of(u) {
        None => false,
        Some(c) => {
            let mut it = c.to_uppercase();
            !(it.next() == Some(c) && it.next().is_none())
        }
    }
}

// isWordStart(text, i): Err where the TypeScript would read an undefined character and throw
fn is_word_start(text: &[u16], i: usize) -> Res<bool> {
    if i == 0 {
        return Ok(true);
    }
    let prev = match text.get(i - 1) {
        Some(&p) => p,
        None => return Err(hand("a word start past the end of the text")),
    };
    if is_sep(prev) {
        return Ok(true);
    }
    if !(is_lower(prev) && is_upper_differs(prev)) {
        return Ok(false);
    }
    match text.get(i) {
        Some(&cur) => Ok(!is_lower(cur)),
        None => Err(hand("a word start past the end of the text")),
    }
}

// lastPartStart(text): where the last part of a "Menu › Item" label starts (0 with no separator)
fn last_part_start(text: &[u16]) -> usize {
    let at = match text.iter().rposition(|&u| u == PART_SEPARATOR) {
        None => return 0,
        Some(a) => a,
    };
    let mut i = at + 1;
    while i < text.len() && text[i] == 0x20 {
        i += 1;
    }
    i
}

// fold(s): case, spacing and a trailing ellipsis folded away, for the equality tiers
fn fold(s: &str) -> String {
    fold_lower(&lower_of(s))
}

// fold(s) given lower_of(s)
fn fold_lower(lower: &str) -> String {
    let mut collapsed = String::with_capacity(lower.len());
    let mut in_space = false;
    for c in lower.chars() {
        if js::is_space(c) {
            if !in_space {
                collapsed.push(' ');
            }
            in_space = true;
        } else {
            collapsed.push(c);
            in_space = false;
        }
    }
    let t = js::trim(&collapsed);
    let t = t.strip_suffix('\u{2026}').or_else(|| t.strip_suffix("...")).unwrap_or(t);
    js::trim(t).to_string()
}

// indexOf(needle, from) over UTF-16 units
fn index_of_from(hay: &[u16], needle: &[u16], from: usize) -> Option<usize> {
    if needle.is_empty() {
        return Some(from.min(hay.len()));
    }
    if needle.len() > hay.len() {
        return None;
    }
    (from..=hay.len() - needle.len()).find(|&i| hay[i..i + needle.len()] == *needle)
}

// consecutive indexes merged into [start, end) ranges (rangesOf)
fn ranges_of(at: &[usize]) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    for &i in at {
        match out.last_mut() {
            Some(last) if last.1 == i => last.1 = i + 1,
            _ => out.push((i, i + 1)),
        }
    }
    out
}

fn keep_best(best: &mut Option<Match>, score: f64, ranges: Vec<(usize, usize)>) {
    if best.as_ref().map_or(true, |b| score > b.score) {
        *best = Some(Match { score, ranges });
    }
}

// tier 7: the whole text is the query (`folded` is fold(text), `fold_q` fold(the query), both worked out once)
fn exact_tier(folded: &str, fold_q: &str, tl: usize) -> Option<Match> {
    if folded != fold_q {
        return None;
    }
    Some(Match { score: EXACT, ranges: vec![(0, tl)] })
}

// tier 6: the last part of a menu label is the query. With no separator the last part is the whole text, whose fold
// is `folded` already (the text is valid UTF-16, so the lossy conversion of the whole text is the text).
fn last_part_tier(folded: &str, fold_q: &str, text16: &[u16]) -> Option<Match> {
    let start = last_part_start(text16);
    let tail_folded: String;
    let f: &str = if start == 0 {
        folded
    } else {
        tail_folded = fold(&String::from_utf16_lossy(&text16[start..]));
        &tail_folded
    };
    if f != fold_q {
        return None;
    }
    let tl = text16.len();
    Some(Match { score: LAST_PART + (200.0 - tl as f64).max(0.0), ranges: vec![(start, tl)] })
}

// tier 5: the query, unbroken, starts a word
fn word_run_tier(q: &[u16], lower: &[u16], text: &[u16]) -> Res<Option<Match>> {
    let mut best: Option<Match> = None;
    let tl = text.len();
    let last_start = last_part_start(text);
    let mut at = index_of_from(lower, q, 0);
    while let Some(i) = at {
        if is_word_start(text, i)? {
            let end = i + q.len();
            let mut score = WORD_RUN + (200.0 - tl as f64).max(0.0);
            if i == 0 {
                score += 300.0;
            } else if i == last_start {
                score += 200.0;
            }
            if end == tl || (end < tl && is_sep(text[end])) {
                score += 100.0;
            }
            keep_best(&mut best, score, vec![(i, end)]);
        }
        at = index_of_from(lower, q, i + 1);
    }
    Ok(best)
}

// tier 4: each word of the query starts a word of the text, in order (two or more words)
fn words_tier(words: &[Vec<u16>], lower: &[u16], text: &[u16]) -> Res<Option<Match>> {
    if words.len() < 2 {
        return Ok(None);
    }
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    let mut pos = 0;
    for w in words {
        let mut found: Option<usize> = None;
        let mut at = index_of_from(lower, w, pos);
        while let Some(i) = at {
            if is_word_start(text, i)? {
                found = Some(i);
                break;
            }
            at = index_of_from(lower, w, i + 1);
        }
        let a = match found {
            None => return Ok(None),
            Some(a) => a,
        };
        ranges.push((a, a + w.len()));
        pos = a + w.len();
    }
    let tl = text.len();
    let first = ranges[0].0;
    let mut score = WORDS + (200.0 - tl as f64).max(0.0);
    if first == 0 {
        score += 300.0;
    } else if first == last_part_start(text) {
        score += 200.0;
    }
    Ok(Some(Match { score, ranges }))
}

// tier 3.5: the query as initials, each character at a word start, in order (words between may be passed over)
fn initials_tier(q: &[u16], lower: &[u16], text: &[u16]) -> Res<Option<Match>> {
    if q.len() < 2 {
        return Ok(None);
    }
    let mut starts: Vec<usize> = Vec::new();
    for i in 0..text.len() {
        if !is_sep(text[i]) && is_word_start(text, i)? {
            starts.push(i);
        }
    }
    let tl = text.len() as f64;
    let mut best: Option<Match> = None;
    for w in 0..starts.len() {
        if lower.get(starts[w]) != Some(&q[0]) {
            continue;
        }
        let mut at = vec![starts[w]];
        let mut next = w + 1;
        for &qk in &q[1..] {
            while next < starts.len() && lower.get(starts[next]) != Some(&qk) {
                next += 1;
            }
            if next == starts.len() {
                break;
            }
            at.push(starts[next]);
            next += 1;
        }
        if at.len() < q.len() {
            continue;
        }
        let skipped = (next - w - q.len()) as f64;
        let score = INITIALS + (200.0 - tl).max(0.0) - 40.0 * skipped + if w == 0 { 100.0 } else { 0.0 };
        keep_best(&mut best, score, ranges_of(&at));
    }
    Ok(best)
}

// tier 3: the query, unbroken, occurs inside a word (three characters or more)
fn inside_tier(q: &[u16], lower: &[u16], text: &[u16]) -> Option<Match> {
    if q.len() < 3 {
        return None;
    }
    let tl = text.len();
    let mut best: Option<Match> = None;
    let mut at = index_of_from(lower, q, 0);
    while let Some(i) = at {
        let end = i + q.len();
        let mut score = INSIDE + (200.0 - tl as f64).max(0.0);
        if end == tl || (end < tl && is_sep(text[end])) {
            score += 100.0;
        }
        keep_best(&mut best, score, vec![(i, end)]);
        at = index_of_from(lower, q, i + 1);
    }
    best
}

// alignScattered(q, lower, text, start): each character takes the next occurrence
fn align_scattered(q: &[u16], lower: &[u16], text: &[u16], start: usize) -> Res<Option<Match>> {
    let mut at = vec![start];
    let mut from = start + 1;
    for &qk in &q[1..] {
        match index_of_from(lower, &[qk], from) {
            None => return Ok(None),
            Some(i) => {
                at.push(i);
                from = i + 1;
            }
        }
    }
    let span = at[at.len() - 1] - at[0] + 1;
    if span > 4 * q.len() {
        return Ok(None);
    }
    let mut hits = 0usize;
    for k in 0..at.len() {
        if is_word_start(text, at[k])? || (k > 0 && at[k] == at[k - 1] + 1) {
            hits += 1;
        }
    }
    if q.len() >= 3 && hits * 2 < q.len() {
        return Ok(None);
    }
    let score = SCATTERED
        + 400.0 * (hits as f64 / q.len() as f64)
        + 200.0 * (q.len() as f64 / span as f64)
        + if at[0] == 0 { 100.0 } else { 0.0 }
        + (100.0 - text.len() as f64).max(0.0);
    Ok(Some(Match { score, ranges: ranges_of(&at) }))
}

// tier 2: the query's characters in order, scattered
fn scattered_tier(q: &[u16], lower: &[u16], text: &[u16]) -> Res<Option<Match>> {
    let mut best: Option<Match> = None;
    let mut tried = 0usize;
    let mut start = 0usize;
    while start < lower.len() && tried < MAX_STARTS {
        if lower[start] == q[0] && is_word_start(text, start)? {
            tried += 1;
            if let Some(m) = align_scattered(q, lower, text, start)? {
                if best.as_ref().map_or(true, |b| m.score > b.score) {
                    best = Some(m);
                }
            }
        }
        start += 1;
    }
    Ok(best)
}

/// The query, worked out once for a list of texts: its lower case, its fold (the equality tiers compare with it), its
/// units without spaces, and its words as units.
pub struct Prepared {
    q: Vec<u16>,
    words: Vec<Vec<u16>>,
    fold: String,
}

pub fn prepare(query: &str) -> Prepared {
    let lower_query = lower_of(query);
    let q_string: String = lower_query.chars().filter(|&c| !js::is_space(c)).collect();
    let q = units(&q_string);
    let words: Vec<Vec<u16>> = lower_query.split(js::is_space).filter(|w| !w.is_empty()).map(units).collect();
    Prepared { q, words, fold: fold(&lower_query) }
}

/// fuzzyMatch(query, text): the best tier's match, or None.
pub fn fuzzy_match(query: &str, text: &str) -> Res<Option<Match>> {
    match_prepared(&prepare(query), text)
}

/// fuzzyMatch(query, text) for a query prepared with `prepare`: the same answer, with the query's work done once.
pub fn match_prepared(p: &Prepared, text: &str) -> Res<Option<Match>> {
    let (q, words) = (&p.q, &p.words);
    if q.is_empty() {
        return Ok(Some(Match { score: 0.0, ranges: Vec::new() }));
    }
    let text16 = units(text);
    // the same length as text16: the tiers search lower and test word starts and ranges in text16 at the same index
    let lower_text = lower_of(text);
    let lower = units(&lower_text);
    let folded = fold_lower(&lower_text);
    let tiers: [Option<Match>; 7] = [
        exact_tier(&folded, &p.fold, text16.len()),
        last_part_tier(&folded, &p.fold, &text16),
        word_run_tier(q, &lower, &text16)?,
        words_tier(words, &lower, &text16)?,
        initials_tier(q, &lower, &text16)?,
        inside_tier(q, &lower, &text16),
        scattered_tier(q, &lower, &text16)?,
    ];
    let mut best: Option<Match> = None;
    for m in tiers.into_iter().flatten() {
        if best.as_ref().map_or(true, |b| m.score > b.score) {
            best = Some(m);
        }
    }
    Ok(best)
}

/// Operation 1, fuzzyMatchEach(query, texts): one number run for the whole list, in order. Each text gives -1 for no
/// match, or its range count n, its score, then n pairs of start and end.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let query = match input.at(0).as_str() {
                Some(s) => s,
                None => return Err(hand("the query is a string")),
            };
            let texts = match input.at(1).as_arr() {
                Some(a) => a,
                None => return Err(hand("the texts are a list")),
            };
            let prepared = prepare(query);
            let mut out: Vec<f64> = Vec::with_capacity(texts.len() * 4);
            for v in texts {
                let text = match v.as_str() {
                    Some(s) => s,
                    None => return Err(hand("a text is a string")),
                };
                match match_prepared(&prepared, text)? {
                    None => out.push(-1.0),
                    Some(m) => {
                        out.push(m.ranges.len() as f64);
                        out.push(m.score);
                        for (s, e) in m.ranges {
                            out.push(s as f64);
                            out.push(e as f64);
                        }
                    }
                }
            }
            Ok(Value::F64s(out))
        }
        _ => Err(format!("no fuzzy operation {own}")),
    }
}
