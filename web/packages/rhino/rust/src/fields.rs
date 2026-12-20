//! rhinoFields.ts in Rust: Rhino's text fields on a layout's page (fillFields, formatDate), step for step as the
//! TypeScript. A date comes in as its local components (year, month from 0, date, weekday from Sunday, hours, minutes,
//! seconds), read by the TypeScript from its Date, so the module never reads a clock or a time zone.

use rodeo_format::{js, Value};
use std::collections::HashMap;

/// What Rhino shows for a field it can't work out.
const UNKNOWN: &str = "####";
const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/// A local date and time: the getters of a JavaScript Date.
pub struct Components {
    pub year: f64,
    pub month: f64,
    pub date: f64,
    pub day: f64,
    pub hours: f64,
    pub minutes: f64,
    pub seconds: f64,
}

/// What a page's fields can be worked out from.
pub struct Ctx {
    pub document_text: HashMap<String, String>,
    pub page_name: String,
    pub page_number: f64,
    pub pages: f64,
    pub page_width: f64,
    pub page_height: f64,
    pub file_name: Option<String>,
    pub now: Components,
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

impl Ctx {
    /// The context from the TypeScript's FieldContext (documentText as a Map's entries).
    pub fn of(v: &Value) -> Ctx {
        let mut document_text: HashMap<String, String> = HashMap::new();
        for (k, val) in v.get("documentText").entries() {
            if let (Some(k), Some(val)) = (k.as_str(), val.as_str()) {
                document_text.insert(k.to_string(), val.to_string());
            }
        }
        let now = v.get("now");
        Ctx {
            document_text,
            page_name: v.get("pageName").as_str().unwrap_or("").to_string(),
            page_number: num(v.get("pageNumber")),
            pages: num(v.get("pages")),
            page_width: num(v.get("pageWidth")),
            page_height: num(v.get("pageHeight")),
            file_name: v.get("fileName").as_str().map(|s| s.to_string()),
            now: Components {
                year: num(now.get("year")),
                month: num(now.get("month")),
                date: num(now.get("date")),
                day: num(now.get("day")),
                hours: num(now.get("hours")),
                minutes: num(now.get("minutes")),
                seconds: num(now.get("seconds")),
            },
        }
    }
}

/// The batch (operation 69): every page's text fields filled in one call. Each job is [text, context] as fillFields takes
/// them, and the answers come back in the jobs' order. A text that is not a string is the lone-surrogate error.
pub fn fill_batch(jobs: &Value) -> Result<Value, String> {
    let mut out = Vec::new();
    for job in jobs.as_arr().unwrap_or(&[]) {
        let text = job.at(0).as_str().ok_or_else(|| rodeo_format::wasm::to_typescript("a text with a lone surrogate"))?;
        out.push(Value::Str(fill_fields(text, &Ctx::of(job.at(1)))));
    }
    Ok(Value::Arr(out))
}

/// `text` with each of Rhino's fields in it replaced by its value (the TypeScript's FIELD regex, scanned left to right).
pub fn fill_fields(text: &str, ctx: &Ctx) -> String {
    if !text.contains("%<") {
        return text.to_string();
    }
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '%' && i + 1 < chars.len() && chars[i + 1] == '<' {
            if let Some((end, name, raw)) = match_field(&chars, i) {
                out.push_str(&field_value(ctx, &name, &quoted(&raw)));
                i = end;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// `%<\s*([A-Za-z]+)\s*\(([^)]*)\)\s*>%` at `i`: the end, the name and the arguments' text, or None. Each part is
/// determined by the characters after it (a letter run, the first ")"), so there is one match or none.
fn match_field(c: &[char], i: usize) -> Option<(usize, String, String)> {
    let n = c.len();
    let skip = |mut j: usize| {
        while j < n && js::is_space(c[j]) {
            j += 1;
        }
        j
    };
    let mut j = skip(i + 2);
    let start = j;
    while j < n && c[j].is_ascii_alphabetic() {
        j += 1;
    }
    if j == start {
        return None;
    }
    let name: String = c[start..j].iter().collect();
    j = skip(j);
    if j >= n || c[j] != '(' {
        return None;
    }
    j += 1;
    let raw_start = j;
    while j < n && c[j] != ')' {
        j += 1;
    }
    if j >= n {
        return None;
    }
    let raw: String = c[raw_start..j].iter().collect();
    j = skip(j + 1);
    if j + 1 < n && c[j] == '>' && c[j + 1] == '%' {
        Some((j + 2, name, raw))
    } else {
        None
    }
}

/// The double-quoted strings of a field's arguments, in order (matchAll of /"([^"]*)"/g).
fn quoted(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = raw;
    while let Some(a) = rest.find('"') {
        let after = &rest[a + 1..];
        match after.find('"') {
            Some(b) => {
                out.push(after[..b].to_string());
                rest = &after[b + 1..];
            }
            None => break,
        }
    }
    out
}

fn field_value(ctx: &Ctx, name: &str, args: &[String]) -> String {
    let arg = |k: usize| args.get(k).map(|s| s.as_str());
    match name.to_ascii_lowercase().as_str() {
        "documenttext" => ctx.document_text.get(arg(0).unwrap_or("")).cloned().unwrap_or_else(|| UNKNOWN.to_string()),
        "date" => {
            let f = arg(0).filter(|s| !s.is_empty()).unwrap_or("d");
            format_date(&ctx.now, f)
        }
        "pagename" => ctx.page_name.clone(),
        "pagenumber" => js::num_to_string(ctx.page_number),
        "numpages" => js::num_to_string(ctx.pages),
        "pagewidth" => trimmed(ctx.page_width),
        "pageheight" => trimmed(ctx.page_height),
        "filename" => match &ctx.file_name {
            Some(n) if !n.is_empty() => file_name_field(n, args),
            _ => UNKNOWN.to_string(),
        },
        _ => UNKNOWN.to_string(),
    }
}

/// FileName("…"): the file's name; its options ask for no extension ("false" as the second).
fn file_name_field(name: &str, args: &[String]) -> String {
    let second = args.get(1).map(|s| s.as_str()).unwrap_or("true");
    let keep_extension = second.to_lowercase() != "false";
    if keep_extension {
        return name.to_string();
    }
    // name.replace(/\.[^.]+$/, ""): the last dot, when something follows it
    match name.rfind('.') {
        Some(p) if p + 1 < name.len() => name[..p].to_string(),
        _ => name.to_string(),
    }
}

/// A length with no more than two decimals, as a page size reads.
fn trimmed(n: f64) -> String {
    js::num_to_string(js::round(n * 100.0) / 100.0)
}

fn pad(n: f64, w: usize) -> String {
    let s = js::num_to_string(n);
    if s.len() >= w {
        s
    } else {
        format!("{}{}", "0".repeat(w - s.len()), s)
    }
}

/// The alternatives of the date pattern, in the regex's order (the first that matches at a position wins).
const TOKENS: [&str; 17] = ["yyyy", "yy", "MMMM", "MMM", "MM", "M", "dddd", "ddd", "dd", "d", "HH", "H", "hh", "h", "mm", "ss", "tt"];

/// A date in a .NET format string, in English: "MMMM d, yyyy", or "d", "D", "t", "T", "f" for the standard ones.
pub fn format_date(at: &Components, format: &str) -> String {
    let f = match format {
        "d" => "M/d/yyyy",
        "D" => "dddd, MMMM d, yyyy",
        "t" => "h:mm tt",
        "T" => "h:mm:ss tt",
        "f" => "dddd, MMMM d, yyyy h:mm tt",
        other => other,
    };
    let h12 = js::rem(at.hours, 12.0);
    let h12 = if h12 == 0.0 { 12.0 } else { h12 };
    let chars: Vec<char> = f.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    'scan: while i < chars.len() {
        for tok in TOKENS {
            let t: Vec<char> = tok.chars().collect();
            if chars[i..].starts_with(&t) {
                out.push_str(&token_value(tok, at, h12));
                i += t.len();
                continue 'scan;
            }
        }
        if chars[i] == '\'' {
            if let Some(rel) = chars[i + 1..].iter().position(|&c| c == '\'') {
                // a quoted run is written as it is
                out.extend(&chars[i + 1..i + 1 + rel]);
                i += rel + 2;
                continue 'scan;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn token_value(tok: &str, at: &Components, h12: f64) -> String {
    let month = at.month as usize;
    let day = at.day as usize;
    match tok {
        "yyyy" => js::num_to_string(at.year),
        "yy" => pad(js::rem(at.year, 100.0), 2),
        "MMMM" => MONTHS[month].to_string(),
        "MMM" => MONTHS[month][..3].to_string(),
        "MM" => pad(at.month + 1.0, 2),
        "M" => js::num_to_string(at.month + 1.0),
        "dddd" => DAYS[day].to_string(),
        "ddd" => DAYS[day][..3].to_string(),
        "dd" => pad(at.date, 2),
        "d" => js::num_to_string(at.date),
        "HH" => pad(at.hours, 2),
        "H" => js::num_to_string(at.hours),
        "hh" => pad(h12, 2),
        "h" => js::num_to_string(h12),
        "mm" => pad(at.minutes, 2),
        "ss" => pad(at.seconds, 2),
        // tt
        _ => (if at.hours < 12.0 { "AM" } else { "PM" }).to_string(),
    }
}
