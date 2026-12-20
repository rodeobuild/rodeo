//! read.ts's functions (types 0, 2, 3 and 4) and the PostScript calculator, step for step (../src/read.ts:
//! numbersOf, bitsAt, psProgram, runPs, decodeFunctionStreams, evalFunctionSync, evalFunction, prepareFunctionOutputs,
//! functionOutputs). The TypeScript's fixes (its accidents, where a malformed function read differently or threw) are
//! in read.ts too: an odd-length Domain or Range, a Size that isn't a whole number, a calculator whose stack or nesting
//! runs away, and an if-else whose condition isn't a boolean or a number.

use crate::file::{is_hand, stream_id, Dict, Obj, Reader, Stream};
use rodeo_format::js;
use std::collections::HashMap;
use std::rc::Rc;

/// read.ts's num(o, dflt): a finite number, else the default.
pub fn num(o: &Obj, dflt: f64) -> f64 {
    match o {
        Obj::Num(n) if n.is_finite() => *n,
        _ => dflt,
    }
}

/// The dictionary of an object: a dictionary, or a stream's dictionary (read.ts's `f instanceof Stream ? f.dict : f`).
fn dict_of(o: &Obj) -> Option<&Dict> {
    match o {
        Obj::Dict(d) => Some(d.as_ref()),
        Obj::Stream(s) => Some(&s.dict),
        _ => None,
    }
}

/// `num(r.get(dict.get(key)), dflt)`: the number an entry reads as, through references.
pub fn entry_num(r: &mut Reader, d: &Dict, key: &str, dflt: f64) -> Result<f64, String> {
    let v = r.get_opt(d.get(key))?;
    Ok(num(&v, dflt))
}

/// read.ts's numbersOf: the numbers of an array (through references, each read with num's default 0); None when the
/// entry isn't an array.
pub fn numbers_of(r: &mut Reader, o: Option<&Obj>) -> Result<Option<Vec<f64>>, String> {
    match r.get_opt(o)? {
        Obj::Arr(a) => {
            let mut out = Vec::with_capacity(a.len());
            for x in a.iter() {
                let v = r.get(x)?;
                out.push(num(&v, 0.0));
            }
            Ok(Some(out))
        }
        _ => Ok(None),
    }
}

/// read.ts's bitsAt: `bits` bits at bit position `at` of `b`, first bit most significant; None past the end. Bit positions
/// follow JavaScript's `>>` and `&`, so a fraction is cut and a position past 2^31 bits wraps (and reads 0 where the
/// byte index is then negative, as undefined does).
pub fn bits_at(b: &[u8], at: f64, bits: u32) -> Option<f64> {
    if at + bits as f64 > (b.len() as f64) * 8.0 {
        return None;
    }
    let mut v = 0.0;
    for i in 0..bits {
        let p = at + i as f64;
        let q = js::to_int32(p);
        let idx = q >> 3;
        let bit = if idx >= 0 && (idx as usize) < b.len() {
            ((b[idx as usize] as i32) >> (7 - (q & 7))) & 1
        } else {
            0
        };
        v = v * 2.0 + bit as f64;
    }
    Some(v)
}

/// A PostScript calculator token: a number, an operator name, or a procedure in braces.
#[derive(Clone, Debug)]
pub enum Ps {
    Num(f64),
    Name(String),
    Proc(Rc<Vec<Ps>>),
}

/// read.ts's psProgram: the program of a type 4 function, parsed from its first 64 KiB; None when it doesn't parse.
pub fn ps_program(data: &[u8]) -> Option<Rc<Vec<Ps>>> {
    let text = &data[..data.len().min(1 << 16)];
    let mut stack: Vec<Vec<Ps>> = vec![Vec::new()];
    let mut ok = true;
    let mut i = 0;
    while i < text.len() {
        let c = text[i];
        if is_js_space(c) {
            i += 1;
        } else if c == b'{' {
            stack.push(Vec::new());
            i += 1;
        } else if c == b'}' {
            let body = stack.pop();
            match body {
                Some(body) if !stack.is_empty() => {
                    if let Some(top) = stack.last_mut() {
                        top.push(Ps::Proc(Rc::new(body)));
                    }
                }
                _ => {
                    ok = false;
                    break;
                }
            }
            i += 1;
        } else {
            let start = i;
            while i < text.len() && !is_js_space(text[i]) && text[i] != b'{' && text[i] != b'}' {
                i += 1;
            }
            let tok = &text[start..i];
            let s = js::latin1(tok);
            let n = js::to_number(&s);
            let numeric = n.is_finite() && {
                let t = s.strip_prefix(['-', '+']).unwrap_or(&s);
                matches!(t.chars().next(), Some(ch) if ch.is_ascii_digit() || ch == '.')
            };
            let item = if numeric { Ps::Num(n) } else { Ps::Name(s) };
            if let Some(top) = stack.last_mut() {
                top.push(item);
            }
        }
    }
    if ok && stack.len() == 1 && stack[0].len() == 1 {
        if let Ps::Proc(p) = &stack[0][0] {
            return Some(p.clone());
        }
    }
    None
}

/// JavaScript's \s over one byte of Latin-1 text: tab, line feeds, vertical tab, form feed, carriage return, space, and
/// the no-break space (0xA0).
fn is_js_space(c: u8) -> bool {
    matches!(c, 9..=13 | 32 | 160)
}

/// A value on the calculator's stack. `Undef` is what `stack[i]` gives past the end (a fraction or an out-of-range
/// index), which no operator reads as a number.
#[derive(Clone)]
enum V {
    N(f64),
    B(bool),
    P(Rc<Vec<Ps>>),
    Undef,
}

impl V {
    fn num(&self) -> Option<f64> {
        match self {
            V::N(n) => Some(*n),
            V::B(b) => Some(if *b { 1.0 } else { 0.0 }),
            _ => None,
        }
    }
}

struct Machine {
    st: Vec<V>,
    steps: u32,
    cap: usize,
}

impl Machine {
    /// read.ts's pop, where an undefined entry counts as nothing (every operator refuses it).
    fn pop(&mut self) -> Option<V> {
        match self.st.pop() {
            Some(V::Undef) | None => None,
            Some(v) => Some(v),
        }
    }

    fn pop_num(&mut self) -> Option<f64> {
        self.pop().and_then(|v| v.num())
    }

    /// Two numbers, the top one read first (`bin`).
    fn bin(&mut self, f: impl Fn(f64, f64) -> V) -> bool {
        let b = self.pop_num();
        let a = self.pop_num();
        match (a, b) {
            (Some(a), Some(b)) => {
                self.st.push(f(a, b));
                true
            }
            _ => false,
        }
    }

    fn un(&mut self, f: impl Fn(f64) -> f64) -> bool {
        match self.pop_num() {
            Some(a) => {
                self.st.push(V::N(f(a)));
                true
            }
            None => false,
        }
    }

    fn run(&mut self, body: &[Ps], depth: u32) -> bool {
        if depth > 1000 {
            return false;
        }
        for t in body {
            self.steps += 1;
            if self.steps > 100_000 {
                return false;
            }
            let ok = match t {
                Ps::Num(n) => {
                    self.st.push(V::N(*n));
                    true
                }
                Ps::Proc(p) => {
                    self.st.push(V::P(p.clone()));
                    true
                }
                Ps::Name(name) => self.op(name, depth),
            };
            if !ok || self.st.len() > self.cap {
                return false;
            }
        }
        true
    }

    fn op(&mut self, name: &str, depth: u32) -> bool {
        let pi = std::f64::consts::PI;
        match name {
            "add" => self.bin(|a, b| V::N(a + b)),
            "sub" => self.bin(|a, b| V::N(a - b)),
            "mul" => self.bin(|a, b| V::N(a * b)),
            "div" => self.bin(|a, b| V::N(if b == 0.0 { 0.0 } else { a / b })),
            "idiv" => self.bin(|a, b| V::N(if b == 0.0 { 0.0 } else { js::trunc(a / b) })),
            "mod" => self.bin(|a, b| V::N(if b == 0.0 { 0.0 } else { js::rem(a, b) })),
            "neg" => self.un(|a| -a),
            "abs" => self.un(|a| a.abs()),
            "ceiling" => self.un(|a| a.ceil()),
            "floor" => self.un(|a| a.floor()),
            "round" => self.un(|a| (a + 0.5).floor()),
            "truncate" => self.un(js::trunc),
            "sqrt" => self.un(|a| js::max(0.0, a).sqrt()),
            "sin" => self.un(|a| js::sin((a * pi) / 180.0)),
            "cos" => self.un(|a| js::cos((a * pi) / 180.0)),
            "atan" => self.bin(|a, b| {
                let deg = (js::atan2(a, b) * 180.0) / pi;
                V::N(if deg < 0.0 { deg + 360.0 } else { deg })
            }),
            "exp" => self.bin(|a, b| V::N(js::pow(a, b))),
            "ln" => self.un(js::log),
            "log" => self.un(js::log10),
            "cvi" => self.un(js::trunc),
            "cvr" => true,
            "eq" => self.bin(|a, b| V::B(a == b)),
            "ne" => self.bin(|a, b| V::B(a != b)),
            "gt" => self.bin(|a, b| V::B(a > b)),
            "ge" => self.bin(|a, b| V::B(a >= b)),
            "lt" => self.bin(|a, b| V::B(a < b)),
            "le" => self.bin(|a, b| V::B(a <= b)),
            "and" => self.bin(|a, b| V::N((js::to_int32(a) & js::to_int32(b)) as f64)),
            "or" => self.bin(|a, b| V::N((js::to_int32(a) | js::to_int32(b)) as f64)),
            "xor" => self.bin(|a, b| V::N((js::to_int32(a) ^ js::to_int32(b)) as f64)),
            "not" => match self.pop() {
                Some(V::B(b)) => {
                    self.st.push(V::B(!b));
                    true
                }
                Some(v) => match v.num() {
                    Some(a) => {
                        self.st.push(V::N((!js::to_int32(a)) as f64));
                        true
                    }
                    None => false,
                },
                None => false,
            },
            "bitshift" => self.bin(|a, b| {
                let v = if b >= 0.0 {
                    js::to_int32(a).wrapping_shl(js::to_uint32(b) & 31)
                } else {
                    js::to_int32(a) >> (js::to_uint32(-b) & 31)
                };
                V::N(v as f64)
            }),
            "true" => {
                self.st.push(V::B(true));
                true
            }
            "false" => {
                self.st.push(V::B(false));
                true
            }
            "pop" => self.pop().is_some(),
            "exch" => {
                let b = self.pop();
                let a = self.pop();
                match (a, b) {
                    (Some(a), Some(b)) => {
                        self.st.push(b);
                        self.st.push(a);
                        true
                    }
                    _ => false,
                }
            }
            "dup" => match self.st.last().cloned() {
                None | Some(V::Undef) => false,
                Some(a) => {
                    self.st.push(a);
                    true
                }
            },
            "copy" => {
                let n = self.pop_num();
                let len = self.st.len() as f64;
                match n {
                    Some(n) if !(n < 0.0) && !(n > len) => {
                        // slice(len - n): the start is cut toward zero, NaN as 0
                        let (s, e) = js::slice_range(self.st.len(), len - n, len);
                        let items: Vec<V> = self.st[s..e].to_vec();
                        self.st.extend(items);
                        true
                    }
                    _ => false,
                }
            }
            "index" => {
                let n = self.pop_num();
                let len = self.st.len();
                match n {
                    Some(n) if !(n < 0.0) && !(n >= len as f64) => {
                        let v = match js::index_of(len as f64 - 1.0 - n, len) {
                            Some(i) => self.st[i].clone(),
                            None => V::Undef,
                        };
                        self.st.push(v);
                        true
                    }
                    _ => false,
                }
            }
            "roll" => {
                let j = self.pop_num();
                let n = self.pop_num();
                let len = self.st.len() as f64;
                match (n, j) {
                    (Some(n), Some(j)) if !(n < 0.0) && !(n > len) => {
                        if n > 0.0 {
                            // splice(len - n, n), then rotate the pieces about k
                            let (s, _) = js::slice_range(self.st.len(), len - n, len);
                            let dc = (js::trunc(n) as usize).min(self.st.len() - s);
                            let top: Vec<V> = self.st.drain(s..s + dc).collect();
                            let k = js::rem(js::rem(j, n) + n, n);
                            let a = js::slice(&top, n - k, f64::INFINITY);
                            let b = js::slice(&top, 0.0, n - k);
                            self.st.extend(a);
                            self.st.extend(b);
                        }
                        true
                    }
                    _ => false,
                }
            }
            "if" => {
                let proc = self.pop();
                let c = self.pop();
                let body = match proc {
                    Some(V::P(p)) => p,
                    _ => return false,
                };
                let truthy = match c {
                    Some(V::B(b)) => b,
                    Some(V::N(n)) => n != 0.0,
                    _ => return false,
                };
                !(truthy && !self.run(&body, depth + 1))
            }
            "ifelse" => {
                let f = self.pop();
                let p = self.pop();
                let c = self.pop();
                let (p, f) = match (p, f) {
                    (Some(V::P(p)), Some(V::P(f))) => (p, f),
                    _ => return false,
                };
                let truthy = match c {
                    Some(V::B(b)) => b,
                    Some(V::N(n)) => n != 0.0,
                    _ => return false,
                };
                self.run(if truthy { &p } else { &f }, depth + 1)
            }
            _ => false,
        }
    }
}

/// read.ts's runPs: runs `prog` on `inputs` and returns the `outs` values on top of the stack, or None when it fails.
pub fn run_ps(prog: &[Ps], inputs: &[f64], outs: usize) -> Option<Vec<f64>> {
    let mut m = Machine {
        st: inputs.iter().map(|&x| V::N(x)).collect(),
        steps: 0,
        cap: inputs.len().max(100),
    };
    if !m.run(prog, 0) || m.st.len() < outs {
        return None;
    }
    let from = m.st.len() - outs;
    let mut result = Vec::with_capacity(outs);
    for v in &m.st[from..] {
        result.push(v.num()?);
    }
    Some(result)
}

/// The decoded streams a function reads, by stream identity (kept with the stream, so its address stays unique), and the
/// PostScript programs parsed from them.
#[derive(Default)]
pub struct Eval {
    streams: HashMap<usize, (Rc<Stream>, Rc<Vec<u8>>)>,
    progs: HashMap<usize, (Rc<Stream>, Option<Rc<Vec<Ps>>>)>,
}

impl Eval {
    /// read.ts's decodeFunctionStreams: decodes the streams a function reads, through arrays and stitching functions.
    pub fn decode_streams(&mut self, r: &mut Reader, o: &Obj, depth: u32) -> Result<(), String> {
        if depth > 8 {
            return Ok(());
        }
        let f = r.get(o)?;
        if let Obj::Arr(a) = &f {
            for g in a.iter() {
                self.decode_streams(r, g, depth + 1)?;
            }
            return Ok(());
        }
        let ty = match dict_of(&f) {
            Some(d) => entry_num(r, d, "FunctionType", -1.0)?,
            None => return Ok(()),
        };
        if ty == 3.0 {
            let fns = match dict_of(&f) {
                Some(d) => r.get_opt(d.get("Functions"))?,
                None => Obj::Null,
            };
            if let Obj::Arr(a) = fns {
                for g in a.iter() {
                    self.decode_streams(r, g, depth + 1)?;
                }
            }
            return Ok(());
        }
        if let Obj::Stream(s) = &f {
            if ty == 0.0 || ty == 4.0 {
                match r.decode(s) {
                    Ok(bytes) => {
                        self.streams.insert(stream_id(s), (s.clone(), bytes));
                    }
                    // a stream that won't decode leaves its function with no value; a hand-off is not that
                    Err(e) if is_hand(&e) => return Err(e),
                    Err(_) => {}
                }
            }
        }
        Ok(())
    }

    /// The parsed program of a type 4 function's stream (cached per stream).
    fn program(&mut self, s: &Rc<Stream>) -> Option<Rc<Vec<Ps>>> {
        let id = stream_id(s);
        if let Some((_, p)) = self.progs.get(&id) {
            return p.clone();
        }
        let prog = self.streams.get(&id).and_then(|(_, bytes)| ps_program(bytes));
        self.progs.insert(id, (s.clone(), prog.clone()));
        prog
    }

    /// read.ts's evalFunctionSync: a function's value at `x`, its streams decoded already. None for any other type, a
    /// damaged function, or one whose stream is missing.
    pub fn eval_sync(&mut self, r: &mut Reader, o: &Obj, x: &[f64], depth: u32) -> Result<Option<Vec<f64>>, String> {
        if depth > 8 {
            return Ok(None);
        }
        let f = r.get(o)?;
        let dict = match dict_of(&f) {
            Some(d) => d.clone(),
            None => return Ok(None),
        };
        let ty = entry_num(r, &dict, "FunctionType", -1.0)?;
        let domain = numbers_of(r, dict.get("Domain"))?.unwrap_or_else(|| vec![0.0, 1.0]);
        let range = numbers_of(r, dict.get("Range"))?;
        let clamp_out = |ys: Vec<f64>| -> Vec<f64> {
            match &range {
                None => ys,
                Some(rg) => ys
                    .into_iter()
                    .enumerate()
                    .map(|(i, y)| {
                        let lo = rg.get(2 * i).copied().unwrap_or(f64::NEG_INFINITY);
                        let hi = rg.get(2 * i + 1).copied().unwrap_or(f64::INFINITY);
                        js::max(lo, js::min(hi, y))
                    })
                    .collect(),
            }
        };
        if domain.len() < 2 || domain.len() % 2 != 0 || x.is_empty() {
            return Ok(None);
        }
        let inputs = domain.len() / 2;
        let t0 = js::max(domain[0], js::min(domain[1], x[0]));
        if ty == 2.0 {
            let c0 = numbers_of(r, dict.get("C0"))?.unwrap_or_else(|| vec![0.0]);
            let c1 = numbers_of(r, dict.get("C1"))?.unwrap_or_else(|| vec![1.0]);
            let p = js::pow(t0, entry_num(r, &dict, "N", 1.0)?);
            let out: Vec<f64> = c0
                .iter()
                .enumerate()
                .map(|(i, &v)| v + p * (c1.get(i).copied().unwrap_or(1.0) - v))
                .collect();
            return Ok(Some(clamp_out(out)));
        }
        if ty == 3.0 {
            let fns = r.get_opt(dict.get("Functions"))?;
            let bounds = numbers_of(r, dict.get("Bounds"))?.unwrap_or_default();
            let encode = numbers_of(r, dict.get("Encode"))?.unwrap_or_default();
            let fns = match fns {
                Obj::Arr(a) if !a.is_empty() => a,
                _ => return Ok(None),
            };
            let mut i = 0;
            while i < bounds.len() && t0 >= bounds[i] {
                i += 1;
            }
            let lo = if i == 0 { domain[0] } else { bounds[i - 1] };
            let hi = if i >= bounds.len() { domain[1] } else { bounds[i] };
            let e0 = encode.get(2 * i).copied().unwrap_or(0.0);
            let e1 = encode.get(2 * i + 1).copied().unwrap_or(1.0);
            let t = if hi == lo { e0 } else { e0 + ((t0 - lo) * (e1 - e0)) / (hi - lo) };
            let g = fns[i.min(fns.len() - 1)].clone();
            return self.eval_sync(r, &g, &[t], depth + 1);
        }
        if ty == 4.0 {
            if let (Obj::Stream(s), Some(rg)) = (&f, &range) {
                if rg.len() % 2 == 0 && x.len() >= inputs {
                    let prog = self.program(s);
                    let ins: Vec<f64> = (0..inputs)
                        .map(|k| js::max(domain[2 * k], js::min(domain[2 * k + 1], x[k])))
                        .collect();
                    let outv = prog.and_then(|p| run_ps(&p, &ins, rg.len() / 2));
                    return Ok(outv.map(clamp_out));
                }
            }
            return Ok(None);
        }
        if ty == 0.0 && inputs >= 1 {
            return self.sampled(r, &dict, &f, x, &domain, inputs, range.as_deref(), &clamp_out);
        }
        Ok(None)
    }

    /// A type 0 (sampled) function: the samples at the corners of the cell around the input, interpolated.
    #[allow(clippy::too_many_arguments)]
    fn sampled(
        &mut self,
        r: &mut Reader,
        dict: &Dict,
        f: &Obj,
        x: &[f64],
        domain: &[f64],
        inputs: usize,
        range: Option<&[f64]>,
        clamp_out: &dyn Fn(Vec<f64>) -> Vec<f64>,
    ) -> Result<Option<Vec<f64>>, String> {
        let size = numbers_of(r, dict.get("Size"))?.unwrap_or_default();
        let bps = entry_num(r, dict, "BitsPerSample", 0.0)?;
        let outs = match range {
            Some(rg) => rg.len() as f64 / 2.0,
            None => 0.0,
        };
        let stream = match f {
            Obj::Stream(s) => s.clone(),
            _ => return Ok(None),
        };
        let range = match range {
            Some(rg) if rg.len() % 2 == 0 => rg,
            _ => return Ok(None),
        };
        if size.len() < inputs || outs < 1.0 || ![1.0, 2.0, 4.0, 8.0, 12.0, 16.0, 24.0, 32.0].contains(&bps) {
            return Ok(None);
        }
        if size[..inputs].iter().any(|&n| !(n.fract() == 0.0 && n >= 1.0)) {
            return Ok(None);
        }
        // the dimensions with more than one sample; a cell has 2 corners in each, so their number is capped
        let live: Vec<usize> = (0..inputs).filter(|&k| size[k] > 1.0).collect();
        if live.len() > 8 {
            return Ok(None);
        }
        let decode = numbers_of(r, dict.get("Decode"))?.unwrap_or_else(|| range.to_vec());
        let encode = match numbers_of(r, dict.get("Encode"))? {
            Some(e) => e,
            None => size.iter().flat_map(|&n| [0.0, n - 1.0]).collect(),
        };
        let id = stream_id(&stream);
        let data = match self.streams.get(&id) {
            Some((_, bytes)) => bytes.clone(),
            None => return Ok(None),
        };
        // each sample's place in the data: the first input varies fastest
        let mut strides: Vec<f64> = Vec::with_capacity(inputs);
        let mut stride = 1.0;
        for k in 0..inputs {
            strides.push(stride);
            stride *= size[k];
        }
        // each input's position in the sample grid, and the samples of the cell's corners
        let mut lo = vec![0.0f64; inputs];
        let mut frac = vec![0.0f64; inputs];
        for k in 0..inputs {
            if size[k] == 1.0 {
                continue;
            }
            let xk = match x.get(k) {
                Some(&v) => v,
                None => return Ok(None),
            };
            let d0 = domain[2 * k];
            let d1 = domain[2 * k + 1];
            let x0 = js::max(d0, js::min(d1, xk));
            let e_lo = encode.get(2 * k).copied().unwrap_or(0.0);
            let e_hi = encode.get(2 * k + 1).copied().unwrap_or(size[k] - 1.0);
            let scaled = if d1 == d0 { 0.0 } else { (x0 - d0) / (d1 - d0) };
            let e = scaled * (e_hi - e_lo) + e_lo;
            let p = js::max(0.0, js::min(size[k] - 1.0, e));
            lo[k] = js::min(size[k] - 2.0, p.floor());
            frac[k] = p - p.floor();
        }
        let outs = outs as usize;
        let mut out = vec![0.0f64; outs];
        let corners = 1usize << live.len();
        for c in 0..corners {
            let mut weight = 1.0;
            let mut index = 0.0;
            for (j, &k) in live.iter().enumerate() {
                let up = (c >> j) & 1;
                weight *= if up == 1 { frac[k] } else { 1.0 - frac[k] };
                index += (lo[k] + up as f64) * strides[k];
            }
            if weight == 0.0 {
                continue;
            }
            for (j, o) in out.iter_mut().enumerate() {
                let raw = match bits_at(&data, (index * outs as f64 + j as f64) * bps, bps as u32) {
                    Some(v) => v,
                    None => return Ok(None),
                };
                let d = decode.get(2 * j).copied().unwrap_or(0.0);
                let e = decode.get(2 * j + 1).copied().unwrap_or(1.0);
                *o += weight * (d + (raw * (e - d)) / (2f64.powi(bps as i32) - 1.0));
            }
        }
        Ok(Some(clamp_out(out)))
    }
}

/// read.ts's evalFunction: a function's value at `x`, decoding its streams first.
pub fn eval_function(r: &mut Reader, o: &Obj, x: &[f64]) -> Result<Option<Vec<f64>>, String> {
    let mut ev = Eval::default();
    ev.decode_streams(r, o, 0)?;
    ev.eval_sync(r, o, x, 0)
}

/// read.ts's functionOutputs: a shading's outputs at `x`. A single function gives every output; an array gives one each.
pub fn function_outputs(r: &mut Reader, fo: &Obj, x: &[f64]) -> Result<Option<Vec<f64>>, String> {
    let v = r.get(fo)?;
    let parts = match v {
        Obj::Arr(a) => a,
        _ => return eval_function(r, fo, x),
    };
    let mut out = Vec::with_capacity(parts.len());
    for f in parts.iter() {
        match eval_function(r, f, x)? {
            Some(y) if !y.is_empty() => out.push(y[0]),
            _ => return Ok(None),
        }
    }
    Ok(Some(out))
}

/// read.ts's prepareFunctionOutputs: a function's outputs with its streams decoded now, evaluated later.
pub struct Prepared {
    root: Obj,
    parts: Option<Vec<Obj>>,
    ev: Eval,
}

/// Prepares `fo`; None when the function is missing.
pub fn prepare_function_outputs(r: &mut Reader, fo: &Obj) -> Result<Option<Prepared>, String> {
    let v = r.get(fo)?;
    if let Obj::Null = v {
        return Ok(None);
    }
    let mut ev = Eval::default();
    let parts = match &v {
        Obj::Arr(a) => {
            for f in a.iter() {
                ev.decode_streams(r, f, 0)?;
            }
            Some(a.to_vec())
        }
        _ => {
            ev.decode_streams(r, fo, 0)?;
            None
        }
    };
    Ok(Some(Prepared { root: fo.clone(), parts, ev }))
}

impl Prepared {
    /// The outputs at `x`, as the closure read.ts's prepareFunctionOutputs returns gives them.
    pub fn eval(&mut self, r: &mut Reader, x: &[f64]) -> Result<Option<Vec<f64>>, String> {
        match &self.parts {
            Some(parts) => {
                let mut out = Vec::with_capacity(parts.len());
                for f in parts.iter() {
                    match self.ev.eval_sync(r, f, x, 0)? {
                        Some(y) if !y.is_empty() => out.push(y[0]),
                        _ => return Ok(None),
                    }
                }
                Ok(Some(out))
            }
            None => self.ev.eval_sync(r, &self.root, x, 0),
        }
    }
}
