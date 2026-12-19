//! qrCode.ts's moduleRects, step for step: each row's runs of dark modules, a run carried down while the rows under it
//! have the same run; a rectangle leaves the open list when the run below it differs, in the order the open list holds
//! them (the TypeScript's Map, in insertion order).

/// `cells` holds the rows one after another (1 for dark, 0 for light), `lens` each row's length.
/// The answer is x, y, w, h for each rectangle, in the TypeScript's order.
pub fn module_rects(cells: &[u8], lens: &[f64]) -> Vec<f64> {
    // an open rectangle: its first column, the column after its last, its top row, its height
    let mut open: Vec<[i64; 4]> = Vec::new();
    let mut out: Vec<f64> = Vec::new();
    let mut offset: usize = 0;
    for (y, &len_f) in lens.iter().enumerate() {
        let len = len_f as usize;
        let row = &cells[offset..offset + len];
        offset += len;
        let mut matched = vec![false; open.len()];
        let mut next: Vec<[i64; 4]> = Vec::new();
        let mut x: usize = 0;
        while x < len {
            if row[x] == 0 {
                x += 1;
                continue;
            }
            let mut end = x;
            while end < len && row[end] != 0 {
                end += 1;
            }
            let (xs, xe) = (x as i64, end as i64);
            match open.iter().position(|r| r[0] == xs && r[1] == xe) {
                Some(k) => {
                    matched[k] = true;
                    let mut r = open[k];
                    r[3] += 1;
                    next.push(r);
                }
                None => next.push([xs, xe, y as i64, 1]),
            }
            x = end;
        }
        for (k, r) in open.iter().enumerate() {
            if !matched[k] {
                push_rect(&mut out, r);
            }
        }
        open = next;
    }
    for r in &open {
        push_rect(&mut out, r);
    }
    out
}

fn push_rect(out: &mut Vec<f64>, r: &[i64; 4]) {
    out.push(r[0] as f64);
    out.push(r[2] as f64);
    out.push((r[1] - r[0]) as f64);
    out.push(r[3] as f64);
}
