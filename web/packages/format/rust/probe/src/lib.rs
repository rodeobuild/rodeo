//! rodeo-format's helpers as WebAssembly operations, for format/src/wasm.check.ts to compare with JavaScript's own.
//! Not shipped: only the check loads it.

use rodeo_format::{earcut::earcut, geometry::triangulate, js, polyclip, text, tree, Value};

mod old_num;

/// a MultiPolygon as Value lists: polygons of rings, each ring a flat list of x, y
fn multi_poly(v: &Value) -> polyclip::MultiPoly {
    v.as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|poly| poly.as_arr().unwrap_or(&[]).iter().map(|ring| nums(ring).chunks_exact(2).map(|p| [p[0], p[1]]).collect()).collect())
        .collect()
}

fn multi_value(m: &polyclip::MultiPoly) -> Value {
    Value::Arr(m.iter().map(|poly| Value::Arr(poly.iter().map(|ring| Value::Nums(ring.iter().flatten().copied().collect())).collect())).collect())
}

/// Recursion `n` calls deep, each holding a frame, so a large `n` overflows the stack (wasm.check.ts's overflow check).
#[inline(never)]
fn deep(n: u64) -> u64 {
    let frame = std::hint::black_box([n; 8]);
    if n == 0 {
        return 0;
    }
    let below = deep(std::hint::black_box(n - 1));
    std::hint::black_box(&frame);
    below + 1
}

fn strs(v: &Value) -> Vec<String> {
    v.as_arr().unwrap_or(&[]).iter().map(|s| s.as_str().unwrap_or("").to_string()).collect()
}

fn nums(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(n) => n.clone(),
        Value::Arr(a) => a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    }
}

fn str_list(v: Vec<String>) -> Value {
    Value::Arr(v.into_iter().map(Value::Str).collect())
}

pub fn call(op: u32, input: Value) -> Result<Value, String> {
    Ok(match op {
        0 => input,
        1 => {
            let holes: Vec<usize> = nums(input.at(1)).into_iter().map(|h| h as usize).collect();
            let dim = input.at(2).as_f64().unwrap_or(2.0) as usize;
            Value::Nums(earcut(&nums(input.at(0)), &holes, dim).into_iter().map(|i| i as f64).collect())
        }
        2 => Value::Nums(strs(&input).iter().map(|s| js::to_number(s)).collect()),
        3 => str_list(nums(&input).into_iter().map(js::num_to_string).collect()),
        4 => {
            let d = input.at(1).as_f64().unwrap_or(0.0) as u32;
            str_list(nums(input.at(0)).into_iter().map(|x| js::to_fixed(x, d)).collect())
        }
        5 => Value::Str(js::decode_utf8(input.as_bytes().unwrap_or(&[]))),
        6 => {
            let (bytes, be) = (input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_bool().unwrap_or(false));
            Value::Str(if input.at(2).as_bool().unwrap_or(false) { js::decode_utf16_keep_bom(bytes, be) } else { js::decode_utf16(bytes, be) })
        }
        7 => Value::Arr(strs(&input).iter().map(|s| str_list(js::split_ws(s).into_iter().map(String::from).collect())).collect()),
        8 => str_list(strs(&input).iter().map(|s| js::trim(s).to_string()).collect()),
        9 => Value::Nums(strs(&input).iter().map(|s| js::parse_float(s)).collect()),
        10 => {
            let r = input.at(1).as_f64().unwrap_or(0.0) as u32;
            Value::Nums(strs(input.at(0)).iter().map(|s| js::parse_int(s, r)).collect())
        }
        11 => Value::Arr(
            input
                .as_arr()
                .unwrap_or(&[])
                .iter()
                .map(|poly| {
                    let f = nums(poly);
                    let pts: Vec<[f64; 3]> = f.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
                    Value::Nums(triangulate(&pts).into_iter().flatten().map(|i| i as f64).collect())
                })
                .collect(),
        ),
        12 => Value::Nums(input.as_arr().unwrap_or(&[]).iter().map(|v| js::hypot(&nums(v))).collect()),
        13 => Value::Nums(nums(&input).into_iter().map(|x| js::to_int32(x) as f64).collect()),
        14 => str_list(strs(&input).iter().flat_map(|s| js::split_lines(s).into_iter().map(String::from).collect::<Vec<_>>()).collect()),
        15 => str_list(strs(&input).iter().map(|s| text::base_key(s)).collect()),
        16 => Value::Str(text::decode_text(input.as_bytes().unwrap_or(&[]))),
        17 => Value::Nums(input.as_arr().unwrap_or(&[]).iter().flat_map(|p| { let n = nums(p); vec![js::min(n[0], n[1]), js::max(n[0], n[1])] }).collect()),
        // js.rs's maths functions (the engine's own, through the module's imports), by JavaScript's name
        19 => {
            let name = input.at(0).as_str().unwrap_or("");
            let f: fn(f64) -> f64 = match name {
                "sin" => js::sin,
                "cos" => js::cos,
                "tan" => js::tan,
                "asin" => js::asin,
                "acos" => js::acos,
                "atan" => js::atan,
                "sinh" => js::sinh,
                "cosh" => js::cosh,
                "tanh" => js::tanh,
                "asinh" => js::asinh,
                "acosh" => js::acosh,
                "atanh" => js::atanh,
                "exp" => js::exp,
                "expm1" => js::expm1,
                "log" => js::log,
                "log1p" => js::log1p,
                "log2" => js::log2,
                "log10" => js::log10,
                "cbrt" => js::cbrt,
                "sqrt" => f64::sqrt,
                "fround" => |x| x as f32 as f64,
                "round" => js::round,
                _ => return Err(format!("no function {name}")),
            };
            Value::Nums(nums(input.at(1)).into_iter().map(f).collect())
        }
        20 => {
            let name = input.at(0).as_str().unwrap_or("");
            let f: fn(f64, f64) -> f64 = match name {
                "atan2" => js::atan2,
                "pow" => js::pow,
                "hypot" => js::hypot2,
                _ => return Err(format!("no function {name}")),
            };
            let v = nums(input.at(1));
            Value::Nums(v.chunks_exact(2).map(|p| f(p[0], p[1])).collect())
        }
        21 => {
            let v = nums(&input);
            Value::Nums(v.chunks_exact(3).map(|p| js::hypot3(p[0], p[1], p[2])).collect())
        }
        // the same sum of sines through the engine's Math.sin (22) and in Rust's own sin (23), timed by the check
        22 => {
            let n = input.as_f64().unwrap_or(0.0) as usize;
            let mut sum = 0.0;
            for i in 0..n {
                sum += js::sin(i as f64 * 0.001);
            }
            Value::Num(sum)
        }
        23 => {
            let n = input.as_f64().unwrap_or(0.0) as usize;
            let mut sum = 0.0;
            for i in 0..n {
                sum += (i as f64 * 0.001).sin();
            }
            Value::Num(sum)
        }
        // b.subarray(start, end) of each [bytes, start, end]
        24 => Value::Arr(match &input {
            Value::Arr(a) => a.iter().map(|c| Value::Bytes(js::subarray(c.at(0).as_bytes().unwrap_or(&[]), c.at(1).as_f64().unwrap_or(0.0), c.at(2).as_f64().unwrap_or(0.0)).to_vec())).collect(),
            _ => vec![],
        }),
        // decodeLatin1 of each bytes
        25 => Value::Arr(match &input {
            Value::Arr(a) => a.iter().map(|b| Value::Str(rodeo_format::text::decode_latin1(b.as_bytes().unwrap_or(&[])))).collect(),
            _ => vec![],
        }),
        // [arr[i], arr.slice(s, e)] of each [arr, i, s, e]
        26 => Value::Arr(match &input {
            Value::Arr(a) => a
                .iter()
                .map(|c| {
                    let arr = nums(c.at(0));
                    let n = |k: usize| c.at(k).as_f64().unwrap_or(0.0);
                    Value::Arr(vec![js::at(&arr, n(1)).map_or(Value::Undefined, Value::Num), Value::Nums(js::slice(&arr, n(2), n(3)))])
                })
                .collect(),
            _ => vec![],
        }),
        // s.slice(start, end) of each [s, start, end]
        27 => Value::Arr(match &input {
            Value::Arr(a) => a.iter().map(|c| Value::Str(js::slice_str(c.at(0).as_str().unwrap_or(""), c.at(1).as_f64().unwrap_or(0.0), c.at(2).as_f64().unwrap_or(0.0)))).collect(),
            _ => vec![],
        }),
        // a panic, which is a trap in WebAssembly: the check's test of the fallback
        18 => panic!("a trap on purpose"),
        28 => Value::Num(deep(input.as_f64().unwrap_or(0.0) as u64) as f64),
        29 => Value::Arr(match &input {
            Value::Arr(a) => a
                .iter()
                .map(|c| {
                    let list = |v: &Value| v.as_arr().map(|x| x.to_vec()).unwrap_or_default();
                    tree::tree_top(list(c.at(0)), list(c.at(1)), list(c.at(2)))
                })
                .collect(),
            _ => vec![],
        }),
        30 => Value::Arr(match &input {
            Value::Arr(a) => a
                .iter()
                .map(|c| {
                    let n = nums(c);
                    let m: [f64; 16] = std::array::from_fn(|i| n.get(i).copied().unwrap_or(f64::NAN));
                    Value::Nums(tree::placement_of(&m).to_vec())
                })
                .collect(),
            _ => vec![],
        }),
        31 => Value::Nums(match &input {
            Value::Arr(a) => a
                .iter()
                .map(|c| {
                    let n = nums(c);
                    tree::det3(&std::array::from_fn(|i| n.get(i).copied().unwrap_or(f64::NAN)))
                })
                .collect(),
            _ => vec![],
        }),
        // hands its input to the TypeScript, with the input as the reason (wasm.ts gives NO_WASM)
        40 => return Err(rodeo_format::wasm::to_typescript(input.as_str().unwrap_or(""))),
        // js::sort_by. Input [numbers, mode, stream]. Mode 0 sorts the numbers by a - b. Mode 1 sorts the indices
        // 0..n of the numbers, answering each comparator call with the next number of `stream` (0 once it runs out)
        // and recording the pair of indices it was called with: returns [order, pairs as a flat list].
        32 => {
            let numbers = nums(input.at(0));
            let mode = input.at(1).as_f64().unwrap_or(0.0) as u32;
            if mode == 0 {
                let mut v = numbers;
                js::sort_by(&mut v, |a, b| a - b);
                Value::Nums(v)
            } else {
                let stream = nums(input.at(2));
                let mut next = 0usize;
                let mut pairs: Vec<f64> = Vec::new();
                let mut v: Vec<usize> = (0..numbers.len()).collect();
                js::sort_by(&mut v, |a, b| {
                    pairs.push(*a as f64);
                    pairs.push(*b as f64);
                    let r = stream.get(next).copied().unwrap_or(0.0);
                    next += 1;
                    r
                });
                Value::Arr(vec![Value::Nums(v.into_iter().map(|i| i as f64).collect()), Value::Nums(pairs)])
            }
        }
        // polyclip. Input [operation, geometries], each geometry a MultiPolygon (see multi_poly). Returns [true, result]
        // or [false, message]: the message of the error polygon-clipping throws, as a string.
        33 => {
            let name = input.at(0).as_str().unwrap_or("").to_string();
            let geoms: Vec<polyclip::MultiPoly> = input.at(1).as_arr().unwrap_or(&[]).iter().map(multi_poly).collect();
            let Some((first, rest)) = geoms.split_first() else {
                return Ok(Value::Arr(vec![Value::Bool(false), Value::Str("no geometry".to_string())]));
            };
            let res = match name.as_str() {
                "union" => polyclip::union(first, rest),
                "intersection" => polyclip::intersection(first, rest),
                "xor" => polyclip::xor(first, rest),
                "difference" => polyclip::difference(first, rest),
                _ => return Err(format!("no operation {name}")),
            };
            match res {
                Ok(m) => Value::Arr(vec![Value::Bool(true), multi_value(&m)]),
                Err(message) => Value::Arr(vec![Value::Bool(false), Value::Str(message)]),
            }
        }
        // push_num and push_fixed into one String, the numbers' texts joined by "|" (the check compares that)
        41 => {
            let mut s = String::new();
            for (i, x) in nums(&input).into_iter().enumerate() {
                if i > 0 {
                    s.push('|');
                }
                js::push_num(&mut s, x);
            }
            Value::Str(s)
        }
        42 => {
            let d = input.at(1).as_f64().unwrap_or(0.0) as u32;
            let mut s = String::new();
            for (i, x) in nums(input.at(0)).into_iter().enumerate() {
                if i > 0 {
                    s.push('|');
                }
                js::push_fixed(&mut s, x, d);
            }
            Value::Str(s)
        }
        // timing, a loop inside the module (the old functions against the push variants, on the same numbers): the
        // total length of the texts, so nothing crosses back per number
        43 => Value::Num(nums(&input).into_iter().map(|x| old_num::old_num_to_string(x).len() as f64).sum()),
        44 => {
            let mut s = String::with_capacity(32);
            let mut total = 0usize;
            for x in nums(&input) {
                s.clear();
                js::push_num(&mut s, x);
                total += s.len();
            }
            Value::Num(total as f64)
        }
        45 => {
            let d = input.at(1).as_f64().unwrap_or(0.0) as u32;
            Value::Num(nums(input.at(0)).into_iter().map(|x| old_num::old_to_fixed(x, d).len() as f64).sum())
        }
        46 => {
            let d = input.at(1).as_f64().unwrap_or(0.0) as u32;
            let mut s = String::with_capacity(32);
            let mut total = 0usize;
            for x in nums(input.at(0)) {
                s.clear();
                js::push_fixed(&mut s, x, d);
                total += s.len();
            }
            Value::Num(total as f64)
        }
        // timing for floatPrint.check.ts: [numbers, reps], every number pushed into one String (a space after each, as a
        // writer's line), the String cleared for each of reps rounds; the last round's length (0 reps times the crossing)
        48 => {
            // [ns, places, negative]: js::push_decimal of each n (a whole number below 2^53), joined by "|"
            let places = input.at(1).as_f64().unwrap_or(0.0) as usize;
            let negative = input.at(2).as_f64().unwrap_or(0.0) != 0.0;
            let mut s = String::new();
            for (i, &n) in nums(input.at(0)).iter().enumerate() {
                if i > 0 {
                    s.push('|');
                }
                js::push_decimal(&mut s, negative, n as u64, places);
            }
            Value::Str(s)
        }
        47 => {
            let reps = input.at(1).as_f64().unwrap_or(1.0) as usize;
            let xs = nums(input.at(0));
            let mut s = String::with_capacity(xs.len() * 26);
            for _ in 0..reps {
                s.clear();
                for &x in &xs {
                    js::push_num(&mut s, x);
                    s.push(' ');
                }
            }
            Value::Num(s.len() as f64)
        }
        // wasm.rs's hold count (the module's held things): 50 hold(n), 51 release(n), 52 held()
        50 => {
            rodeo_format::wasm::hold(input.as_f64().unwrap_or(0.0) as u32);
            Value::Null
        }
        51 => {
            rodeo_format::wasm::release(input.as_f64().unwrap_or(0.0) as u32);
            Value::Null
        }
        52 => Value::Num(rodeo_format::wasm::held() as f64),
        // grows the module memory to about the input MB and gives it back (memory never shrinks), 53 gives its pages
        53 => {
            let mb = input.as_f64().unwrap_or(0.0) as usize;
            let v = std::hint::black_box(vec![0u8; mb << 20]);
            drop(std::hint::black_box(v));
            Value::Num(memory_pages())
        }
        54 => Value::Num(memory_pages()),
        // traps: the module is spent (wasm.check.ts's renewal checks)
        55 => panic!("a trap on purpose"),
        // the input given back already encoded (wasm.rs's `encoded`, as vwx's op 941 answers): decoded by JavaScript
        // straight from the module's memory
        56 => rodeo_format::wasm::encoded(rodeo_format::value::to_bytes(&input)),
        // the input written again by value.rs's Writer, part by part (stream): the same bytes as to_bytes, which
        // wireBytes.check.ts compares with operation 0's
        57 => {
            let mut w = rodeo_format::value::Writer::with_capacity(16);
            let mut n = 0usize;
            stream(&input, &mut w, &mut n);
            rodeo_format::wasm::encoded(w.finish())
        }
        // tree.ts's unfoldTree, treeFaces and treeLines (tree.rs), given the tree as it is
        58 => tree::unfold_tree(&input),
        59 => Value::Num(tree::tree_faces(&input)),
        60 => tree::tree_lines(&input),
        _ => return Err(format!("no operation {op}")),
    })
}

/// Key lists operation 57 writes with Writer::obj_static when an object has one of them.
const STATIC_LISTS: [&[&str]; 6] = [&["x", "y"], &["a"], &["type", "layer"], &[], &["x", "y", "z"], &["kind", "points", "closed"]];

/// The value written by the Writer's calls for its parts: every third object and array (by the count of parts met so
/// far) whole by `value`, the rest part by part; arrays alternately by count and opened then closed; an object with
/// one of STATIC_LISTS's key lists by obj_static.
fn stream(v: &Value, w: &mut rodeo_format::value::Writer, n: &mut usize) {
    *n += 1;
    match v {
        Value::Undefined => w.undefined(),
        Value::Null => w.null(),
        Value::Bool(b) => w.bool(*b),
        Value::Num(x) => w.num(*x),
        Value::Str(s) => w.str(s),
        Value::Str16(u) => w.str16(u),
        Value::Bytes(b) => w.bytes(b),
        Value::Nums(x) => w.nums(x),
        Value::F32s(x) => w.f32s(x),
        Value::F64s(x) => w.f64s(x),
        Value::U16s(x) => w.u16s(x),
        Value::U32s(x) => w.u32s(x),
        Value::I32s(x) => w.i32s(x),
        // a copy whose keys are its own text, dropped once written: a later copy may take the same addresses for other
        // keys, which the Writer must not take for these (Enc's address cache is emptied after each value)
        Value::Arr(_) | Value::Obj(_) | Value::Map(_) if *n % 3 == 0 => w.value(&owned_copy(v)),
        Value::Arr(a) => {
            if *n % 2 == 0 {
                w.arr(a.len());
                for x in a {
                    stream(x, w, n);
                }
            } else {
                let open = w.arr_open();
                for x in a {
                    stream(x, w, n);
                }
                w.arr_close(open, a.len());
            }
        }
        Value::Map(kv) => {
            w.map(kv.len());
            for (k, x) in kv {
                stream(k, w, n);
                stream(x, w, n);
            }
        }
        Value::Obj(kv) => {
            let keys: Vec<&str> = kv.iter().map(|(k, _)| k.as_str()).collect();
            match STATIC_LISTS.iter().find(|l| **l == keys.as_slice()) {
                Some(l) => w.obj_static(l),
                None => w.obj(&keys),
            }
            for (_, x) in kv {
                stream(x, w, n);
            }
        }
    }
}

/// The value with every key a String of its own (Key::Owned), freshly allocated.
fn owned_copy(v: &Value) -> Value {
    match v {
        Value::Arr(a) => Value::Arr(a.iter().map(owned_copy).collect()),
        Value::Obj(kv) => Value::Obj(kv.iter().map(|(k, x)| (rodeo_format::value::Key::Owned(k.as_str().to_string()), owned_copy(x))).collect()),
        Value::Map(kv) => Value::Map(kv.iter().map(|(k, x)| (owned_copy(k), owned_copy(x))).collect()),
        other => other.clone(),
    }
}

/// The module's memory in 64 KB pages (0 off WebAssembly).
fn memory_pages() -> f64 {
    #[cfg(target_arch = "wasm32")]
    {
        core::arch::wasm32::memory_size(0) as f64
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        0.0
    }
}

rodeo_format::exports!(call);
