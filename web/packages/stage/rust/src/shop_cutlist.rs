//! shop/cutlist.ts's cutStock, nestSheets and costOf, step for step (the same float operations in the same order as the
//! TypeScript bodies, which still run without stage.wasm as cutStockTs, nestSheetsTs and costOfTs): module 52, ops
//! 5201 to 5203, and cutListOf (5204), the whole cut list in one call (cutStock, then nestSheets, then the cost).
//! The materials are strings, so they come in as a list and the sort compares them in UTF-16 order, as `<` does. A
//! piece is its material's index, its length and its count. Pieces and rectangles come back as their indexes in
//! the input, which the TypeScript turns back into the objects it was given.
//!
//! Input (cutStock, 5201 and cutListOf's `cut`): {materials, pieces: [material index, length, qty] per piece,
//! stocks: the stick lengths, kerfMm}. A piece whose qty is not finite is left out (the TypeScript does the same).
//! Output: {sticks: per stick [material index, stockMm, offcutMm, cut count, the cuts' piece indexes], tooLong: the
//! piece indexes, byLength: [material index, stockMm, count] per line, wastePct}.
//! Input (nestSheets, 5202 and cutListOf's `nest`): {rects: [width, height] per rectangle, sheetW, sheetH, kerfMm}.
//! Output: {sheets: per sheet its count, then [rectangle index, x, y, width, height, turned (1 or 0)] per piece,
//! tooBig: the rectangle indexes, wastePct}.
//! costOf (5203) takes [count, unit] per line and gives the sum. cutListOf (5204) takes the cut and nest inputs
//! together with rects null for no nest, and costs as [count, unit] per line; it gives {cut, nest (or null), cost}.

use rodeo_format::js;
use rodeo_format::Value;
use std::cmp::Ordering;

/// One piece as the input gives it: the index of its material, its length, and its count.
#[derive(Clone, Copy)]
struct Piece {
    mat: usize,
    len: f64,
    qty: f64,
}

/// A stick being filled: its stock length, what is used of it, and the pieces cut from it.
struct Open {
    stock: f64,
    used: f64,
    cuts: Vec<usize>,
}

/// A stick bought: its material, stock length, offcut and cuts.
struct Stick {
    mat: usize,
    stock: f64,
    offcut: f64,
    cuts: Vec<usize>,
}

/// cutStock's answer before it becomes a Value.
struct CutOut {
    sticks: Vec<Stick>,
    too_long: Vec<usize>,
    by_length: Vec<(usize, f64, usize)>,
    waste: f64,
}

/// A rectangle placed on its sheet: its index, where it sits, its size as placed and whether it is turned.
#[derive(Clone, Copy)]
struct Placed {
    idx: usize,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    turned: bool,
}

/// nestSheets' answer before it becomes a Value.
struct NestOut {
    sheets: Vec<Vec<Placed>>,
    too_big: Vec<usize>,
    waste: f64,
}

/// JavaScript's `<` on strings: by UTF-16 code units.
fn js_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// cutStock: the pieces packed into the sticks the lengths make, by material (cutlist.ts's cutStock).
fn cut_stock(materials: &[String], pieces: &[Piece], stock_lengths: &[f64], kerf: f64) -> CutOut {
    let mut stocks: Vec<f64> = Vec::new();
    for &n in stock_lengths {
        let r = js::round(n);
        if r > 0.0 && !stocks.contains(&r) {
            stocks.push(r);
        }
    }
    js::sort_by(&mut stocks, |a, b| a - b);
    let longest = stocks.last().copied().unwrap_or(0.0);
    let mut sticks: Vec<Stick> = Vec::new();
    let mut too_long: Vec<usize> = Vec::new();
    for mat in 0..materials.len() {
        // every piece of this material, qty times over, in piece order; longest first (stable)
        let mut list: Vec<(usize, f64)> = Vec::new();
        for (pi, p) in pieces.iter().enumerate() {
            if p.mat != mat || !(p.len > 0.0) || !p.qty.is_finite() {
                continue;
            }
            let mut i = 0.0;
            while i < p.qty {
                list.push((pi, p.len));
                i += 1.0;
            }
        }
        js::sort_by(&mut list, |a, b| b.1 - a.1);
        let mut open: Vec<Open> = Vec::new();
        for (pi, len) in list {
            if len > longest {
                too_long.push(pi);
                continue;
            }
            let mut home: Option<usize> = None;
            for (k, s) in open.iter().enumerate() {
                let add = if s.cuts.is_empty() { 0.0 } else { kerf };
                if s.used + add + len <= s.stock {
                    home = Some(k);
                    break;
                }
            }
            if let Some(k) = home {
                let add = if open[k].cuts.is_empty() { 0.0 } else { kerf };
                open[k].used += add + len;
                open[k].cuts.push(pi);
                continue;
            }
            let stock = stocks.iter().copied().find(|&s| s >= len).unwrap_or(longest);
            open.push(Open {
                stock,
                used: len,
                cuts: vec![pi],
            });
        }
        for s in open {
            let offcut = s.stock - s.used;
            sticks.push(Stick {
                mat,
                stock: s.stock,
                offcut,
                cuts: s.cuts,
            });
        }
    }
    let mut total_stock = 0.0;
    let mut total_offcut = 0.0;
    for s in &sticks {
        total_stock += s.stock;
    }
    for s in &sticks {
        total_offcut += s.offcut;
    }
    // one line per material and stock length, in the order first met; sorted by material, then length
    let mut counts: Vec<(usize, f64, usize)> = Vec::new();
    for s in &sticks {
        match counts.iter_mut().find(|c| c.0 == s.mat && c.1 == s.stock) {
            Some(c) => c.2 += 1,
            None => counts.push((s.mat, s.stock, 1)),
        }
    }
    js::sort_by(&mut counts, |a, b| {
        let (ma, mb) = (&materials[a.0], &materials[b.0]);
        match js_cmp(ma, mb) {
            Ordering::Less => -1.0,
            Ordering::Greater => 1.0,
            Ordering::Equal => a.1 - b.1,
        }
    });
    let waste = if total_stock > 0.0 { (total_offcut / total_stock) * 100.0 } else { 0.0 };
    CutOut {
        sticks,
        too_long,
        by_length: counts,
        waste,
    }
}

/// nestSheets: the rectangles on sheets in shelves (cutlist.ts's nestSheets). `rects` are [width, height].
fn nest_sheets(rects: &[(f64, f64)], sheet_w: f64, sheet_h: f64, kerf: f64) -> NestOut {
    let mut too_big: Vec<usize> = Vec::new();
    let mut todo: Vec<usize> = Vec::new();
    for (i, &(w, h)) in rects.iter().enumerate() {
        let fits = (w <= sheet_w && h <= sheet_h) || (h <= sheet_w && w <= sheet_h);
        if fits {
            todo.push(i);
        } else {
            too_big.push(i);
        }
    }
    js::sort_by(&mut todo, |&a, &b| js::max(rects[b].0, rects[b].1) - js::max(rects[a].0, rects[a].1));
    // a shelf: its bottom y, its height, and how far along it the next piece starts
    #[derive(Clone, Copy)]
    struct Shelf {
        y: f64,
        h: f64,
        x: f64,
    }
    struct Sheet {
        shelves: Vec<Shelf>,
        placed: Vec<Placed>,
    }
    let mut sheets: Vec<Sheet> = Vec::new();
    // puts rectangle `idx` on shelf `si` of sheet `sh` at x, turned or not, and moves the shelf's end on by a kerf
    fn place(sheets: &mut [Sheet], sh: usize, shelf: usize, idx: usize, dims: (f64, f64), turned: bool, x: f64, kerf: f64) {
        let (rw, rh) = dims;
        let w = if turned { rh } else { rw };
        let h = if turned { rw } else { rh };
        let s = &mut sheets[sh];
        let y = s.shelves[shelf].y;
        s.placed.push(Placed { idx, x, y, w, h, turned });
        s.shelves[shelf].x = x + w + kerf;
    }
    for &r in &todo {
        let (rw, rh) = rects[r];
        // [turned, width, height] for the two ways round, unturned first
        let options = [(false, rw, rh), (true, rh, rw)];
        let mut done = false;
        // an existing shelf, first sheet first
        'shelves: for si in 0..sheets.len() {
            for hi in 0..sheets[si].shelves.len() {
                let shelf = sheets[si].shelves[hi];
                let found = options.iter().find(|o| o.2 <= shelf.h && shelf.x + o.1 <= sheet_w);
                if let Some(&(turned, _, _)) = found {
                    place(&mut sheets, si, hi, r, (rw, rh), turned, shelf.x, kerf);
                    done = true;
                    break 'shelves;
                }
            }
        }
        if done {
            continue;
        }
        // a new shelf on a sheet, the shorter turn first
        let mut by_height: Vec<(bool, f64, f64)> = options.to_vec();
        js::sort_by(&mut by_height, |a, b| a.2 - b.2);
        for si in 0..sheets.len() {
            let y = match sheets[si].shelves.last() {
                Some(last) => last.y + last.h + kerf,
                None => 0.0,
            };
            let found = by_height.iter().find(|o| o.1 <= sheet_w && y + o.2 <= sheet_h).copied();
            if let Some((turned, _, oh)) = found {
                sheets[si].shelves.push(Shelf { y, h: oh, x: 0.0 });
                let hi = sheets[si].shelves.len() - 1;
                place(&mut sheets, si, hi, r, (rw, rh), turned, 0.0, kerf);
                done = true;
                break;
            }
        }
        if done {
            continue;
        }
        // a new sheet: the first way round that fits it
        let (turned, _, oh) = by_height
            .iter()
            .find(|o| o.1 <= sheet_w && o.2 <= sheet_h)
            .copied()
            .expect("a rectangle that fits a sheet fits one way round");
        sheets.push(Sheet {
            shelves: vec![Shelf { y: 0.0, h: oh, x: 0.0 }],
            placed: Vec::new(),
        });
        let si = sheets.len() - 1;
        place(&mut sheets, si, 0, r, (rw, rh), turned, 0.0, kerf);
    }
    let sheet_area = sheet_w * sheet_h;
    let mut used = 0.0;
    for &r in &todo {
        used += rects[r].0 * rects[r].1;
    }
    let total = sheets.len() as f64 * sheet_area;
    NestOut {
        sheets: sheets.into_iter().map(|s| s.placed).collect(),
        too_big,
        waste: if total > 0.0 { ((total - used) / total) * 100.0 } else { 0.0 },
    }
}

/// costOf: the lines' count times unit, summed (cutlist.ts's costOf). `lines` is [count, unit] per line.
fn cost_of(lines: &[f64]) -> f64 {
    let mut sum = 0.0;
    for pair in lines.chunks_exact(2) {
        sum += pair[0] * pair[1];
    }
    sum
}

/// The cut input read from a Value: materials, pieces (a flat list of three numbers each), stocks and kerf.
fn cut_input(v: &Value) -> Result<(Vec<String>, Vec<Piece>, Vec<f64>, f64), String> {
    let materials: Vec<String> = match v.get("materials") {
        Value::Arr(a) => a.iter().map(|m| m.as_str().unwrap_or("").to_string()).collect(),
        _ => Vec::new(),
    };
    let flat = v.get("pieces").nums().unwrap_or_default();
    let pieces: Vec<Piece> = flat
        .chunks_exact(3)
        .map(|c| Piece {
            mat: c[0] as usize,
            len: c[1],
            qty: c[2],
        })
        .collect();
    let stocks = v.get("stocks").nums().unwrap_or_default();
    let kerf = v.get("kerfMm").as_f64().unwrap_or(f64::NAN);
    Ok((materials, pieces, stocks, kerf))
}

/// The nest input read from a Value: rectangles (a flat list of width and height), the sheet and the kerf.
fn nest_input(v: &Value) -> Option<(Vec<(f64, f64)>, f64, f64, f64)> {
    let flat = v.get("rects").nums()?;
    let rects: Vec<(f64, f64)> = flat.chunks_exact(2).map(|c| (c[0], c[1])).collect();
    let sheet_w = v.get("sheetW").as_f64().unwrap_or(f64::NAN);
    let sheet_h = v.get("sheetH").as_f64().unwrap_or(f64::NAN);
    let kerf = v.get("kerfMm").as_f64().unwrap_or(f64::NAN);
    Some((rects, sheet_w, sheet_h, kerf))
}

/// cutStock's output as a Value: the flat lists TypeScript rebuilds.
fn cut_value(c: &CutOut) -> Value {
    let mut sticks: Vec<f64> = Vec::new();
    for s in &c.sticks {
        sticks.push(s.mat as f64);
        sticks.push(s.stock);
        sticks.push(s.offcut);
        sticks.push(s.cuts.len() as f64);
        sticks.extend(s.cuts.iter().map(|&p| p as f64));
    }
    let too_long: Vec<f64> = c.too_long.iter().map(|&p| p as f64).collect();
    let mut by_length: Vec<f64> = Vec::new();
    for &(mat, stock, count) in &c.by_length {
        by_length.push(mat as f64);
        by_length.push(stock);
        by_length.push(count as f64);
    }
    rodeo_format::Value::obj()
        .set("sticks", sticks)
        .set("tooLong", too_long)
        .set("byLength", by_length)
        .set("wastePct", c.waste)
        .into()
}

/// nestSheets' output as a Value: per sheet its count and six numbers per piece.
fn nest_value(n: &NestOut) -> Value {
    let mut sheets: Vec<f64> = Vec::new();
    for sh in &n.sheets {
        sheets.push(sh.len() as f64);
        for p in sh {
            sheets.push(p.idx as f64);
            sheets.push(p.x);
            sheets.push(p.y);
            sheets.push(p.w);
            sheets.push(p.h);
            sheets.push(if p.turned { 1.0 } else { 0.0 });
        }
    }
    let too_big: Vec<f64> = n.too_big.iter().map(|&i| i as f64).collect();
    rodeo_format::Value::obj()
        .set("sheets", sheets)
        .set("tooBig", too_big)
        .set("wastePct", n.waste)
        .into()
}

/// The module's operations of this file: called by lib.rs for the ops 5201 to 5204.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let arg = input.at(0);
    match own {
        1 => {
            let (materials, pieces, stocks, kerf) = cut_input(arg)?;
            Ok(cut_value(&cut_stock(&materials, &pieces, &stocks, kerf)))
        }
        2 => {
            let (rects, w, h, kerf) = nest_input(arg).ok_or_else(|| "the rectangles are numbers".to_string())?;
            Ok(nest_value(&nest_sheets(&rects, w, h, kerf)))
        }
        3 => {
            let lines = arg.nums().ok_or_else(|| "the cost lines are numbers".to_string())?;
            Ok(Value::Num(cost_of(&lines)))
        }
        4 => {
            let (materials, pieces, stocks, kerf) = cut_input(arg)?;
            let cut = cut_value(&cut_stock(&materials, &pieces, &stocks, kerf));
            let nest = match nest_input(arg) {
                Some((rects, w, h, k)) => nest_value(&nest_sheets(&rects, w, h, k)),
                None => Value::Null,
            };
            let costs = arg.get("costs").nums().unwrap_or_default();
            Ok(Value::obj().set("cut", cut).set("nest", nest).set("cost", cost_of(&costs)).into())
        }
        _ => Err(format!("no operation {own} in shopCutlist")),
    }
}
