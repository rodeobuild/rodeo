//! splice.ts in Rust, step for step (ops 1220 to 1227): the spans and runs of a change to a record list, and how two
//! changes made against the same list combine. The functions that compare records by identity (changedSpan,
//! changedRuns) and the ones that splice arbitrary records (applyRuns, invertRuns) stay in TypeScript: a record is a
//! JavaScript object, and the module cannot tell two of them apart.
//!
//!   1220 spanOfRuns(runs, n)                 -> Span
//!   1221 joinSpans(a, b)                     -> Span
//!   1222 transformSplice(op, prior, opFirst) -> Splice | null
//!   1223 inOrder(runs)                       -> boolean
//!   1224 based(runs)                         -> Splice[]
//!   1225 sequenced(runs)                     -> Splice[]
//!   1226 joinRuns(a, b)                      -> Splice[]
//!   1227 transformRuns(op, prior, opFirst)   -> Splice[] | null
//!
//! A Splice is {start, del, add} and a Span is {s, eb, ea}; the module reads only those keys, so a value with any other
//! key, or a field that is not a number, is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// A field of a Splice or Span that the module can compute with: a number.
fn num(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a splice field that is not a number")),
    }
}

/// A splice's fields read in the TypeScript's order: start, del, add. Other keys are the TypeScript's.
#[derive(Clone)]
struct Splice {
    start: f64,
    del: f64,
    add: f64,
}

fn splice_of(v: &Value) -> R<Splice> {
    if let Value::Obj(kv) = v {
        if kv.iter().any(|(k, _)| !matches!(k.as_str(), "start" | "del" | "add")) {
            return Err(to_typescript("a splice with keys besides start, del and add"));
        }
    }
    Ok(Splice { start: num(v.get("start"))?, del: num(v.get("del"))?, add: num(v.get("add"))? })
}

fn splice_value(s: &Splice) -> Value {
    Obj::new().set("start", s.start).set("del", s.del).set("add", s.add).into()
}

fn runs_of(v: &Value) -> R<Vec<Splice>> {
    match v {
        Value::Arr(items) => items.iter().map(splice_of).collect(),
        _ => Err(to_typescript("runs that are not an array")),
    }
}

fn runs_value(runs: &[Splice]) -> Value {
    Value::Arr(runs.iter().map(splice_value).collect())
}

/// Span fields {s, eb, ea}
struct Span {
    s: f64,
    eb: f64,
    ea: f64,
}

fn span_of(v: &Value) -> R<Span> {
    if let Value::Obj(kv) = v {
        if kv.iter().any(|(k, _)| !matches!(k.as_str(), "s" | "eb" | "ea")) {
            return Err(to_typescript("a span with keys besides s, eb and ea"));
        }
    }
    Ok(Span { s: num(v.get("s"))?, eb: num(v.get("eb"))?, ea: num(v.get("ea"))? })
}

fn span_value(s: &Span) -> Value {
    Obj::new().set("s", s.s).set("eb", s.eb).set("ea", s.ea).into()
}

/// spanOfRuns(runs, n): the span `runs` (in order) change in a list of n items.
fn span_of_runs(runs: &[Splice], n: f64) -> Span {
    if runs.is_empty() {
        return Span { s: n, eb: n, ea: n };
    }
    let mut net = 0.0;
    for r in runs {
        net += r.add - r.del;
    }
    let last = &runs[runs.len() - 1];
    let eb = last.start + last.del;
    Span { s: runs[0].start, eb, ea: eb + net }
}

/// joinSpans(a, b): a span for two changes one after the other.
fn join_spans(a: &Span, b: &Span) -> Span {
    if a.s >= a.eb && a.s >= a.ea {
        return Span { s: b.s, eb: b.eb, ea: b.ea };
    }
    if b.s >= b.eb && b.s >= b.ea {
        return Span { s: a.s, eb: a.eb, ea: a.ea };
    }
    let end = js::max(a.ea, b.eb);
    Span { s: js::min(a.s, b.s), eb: end - a.ea + a.eb, ea: end - b.eb + b.ea }
}

/// priorFirst(op, prior, opFirst): whether prior goes before op; None where they touch the same records.
fn prior_first(op: &Splice, prior: &Splice, op_first: bool) -> Option<bool> {
    let o_end = op.start + op.del;
    let p_end = prior.start + prior.del;
    // overlapping spans, or an insertion strictly inside the other's span
    if js::max(op.start, prior.start) < js::min(o_end, p_end) {
        return None;
    }
    if op.del == 0.0 && prior.start < op.start && op.start < p_end {
        return None;
    }
    if prior.del == 0.0 && op.start < prior.start && prior.start < o_end {
        return None;
    }
    if op.start == prior.start {
        if op.del == 0.0 && prior.del == 0.0 {
            return Some(!op_first);
        }
        // a pure insertion at the start of a span goes before it
        return Some(prior.del == 0.0);
    }
    Some(prior.start < op.start)
}

/// transformSplice(op, prior, opFirst): op rewritten to apply after prior; None where they touch the same records.
fn transform_splice(op: &Splice, prior: &Splice, op_first: bool) -> Option<Splice> {
    match prior_first(op, prior, op_first)? {
        true => Some(Splice { start: op.start + prior.add - prior.del, del: op.del, add: op.add }),
        false => Some(op.clone()),
    }
}

/// inOrder(runs): each run starts at or after the records the one before it put in.
fn in_order(runs: &[Splice]) -> bool {
    for i in 1..runs.len() {
        if runs[i].start < runs[i - 1].start + runs[i - 1].add {
            return false;
        }
    }
    true
}

/// based(runs): in-order runs with each start where it is in the list before any of them applies.
fn based(runs: &[Splice]) -> Vec<Splice> {
    let mut net = 0.0;
    runs.iter()
        .map(|r| {
            let b = Splice { start: r.start - net, del: r.del, add: r.add };
            net += r.add - r.del;
            b
        })
        .collect()
}

/// sequenced(runs): the inverse of based.
fn sequenced(runs: &[Splice]) -> Vec<Splice> {
    let mut net = 0.0;
    runs.iter()
        .map(|r| {
            let s = Splice { start: r.start + net, del: r.del, add: r.add };
            net += r.add - r.del;
            s
        })
        .collect()
}

/// joinRuns(a, b): two in-order changes of the same list, as one change in order.
fn join_runs(a: &[Splice], b: &[Splice]) -> Vec<Splice> {
    let mut all = based(a);
    all.extend(based(b));
    // at one place, an insertion goes before what is taken out there
    js::sort_by(&mut all, |x, y| {
        let c = x.start - y.start;
        if c != 0.0 && !c.is_nan() {
            c
        } else {
            x.del - y.del
        }
    });
    sequenced(&all)
}

/// transformRuns(op, prior, opFirst): the runs of op rewritten to apply after those of prior; None where they touch.
fn transform_runs(op: &[Splice], prior: &[Splice], op_first: bool) -> Option<Vec<Splice>> {
    let o = based(op);
    let p = based(prior);
    let mut out = Vec::with_capacity(o.len());
    // the prior runs before the current one of op (a prefix, as both are in order) and what they add
    let mut k = 0;
    let mut shift = 0.0;
    let mut net = 0.0;
    for x in &o {
        // a prior run after x leaves every later one after it too, untouched
        while k < p.len() {
            let first = prior_first(x, &p[k], op_first)?;
            if !first {
                break;
            }
            shift += p[k].add - p[k].del;
            k += 1;
        }
        out.push(Splice { start: x.start + shift + net, del: x.del, add: x.add });
        net += x.add - x.del;
    }
    Some(out)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1220 => {
            let runs = runs_of(input.at(0))?;
            let n = num(input.at(1))?;
            Ok(span_value(&span_of_runs(&runs, n)))
        }
        1221 => Ok(span_value(&join_spans(&span_of(input.at(0))?, &span_of(input.at(1))?))),
        1222 => {
            let op_s = splice_of(input.at(0))?;
            let prior_s = splice_of(input.at(1))?;
            let op_first = matches!(input.at(2), Value::Bool(true));
            Ok(match transform_splice(&op_s, &prior_s, op_first) {
                Some(s) => splice_value(&s),
                None => Value::Null,
            })
        }
        1223 => Ok(Value::Bool(in_order(&runs_of(input.at(0))?))),
        1224 => Ok(runs_value(&based(&runs_of(input.at(0))?))),
        1225 => Ok(runs_value(&sequenced(&runs_of(input.at(0))?))),
        1226 => Ok(runs_value(&join_runs(&runs_of(input.at(0))?, &runs_of(input.at(1))?))),
        1227 => {
            let op_runs = runs_of(input.at(0))?;
            let prior = runs_of(input.at(1))?;
            let op_first = matches!(input.at(2), Value::Bool(true));
            Ok(match transform_runs(&op_runs, &prior, op_first) {
                Some(out) => runs_value(&out),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {op}")),
    }
}
