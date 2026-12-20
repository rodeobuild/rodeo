//! plan.ts's Grid: a uniform grid over segments, for finding what lies near a place, step for step (the same cells, the
//! same clamping, the same order of items out of a query: cells in column then row order, each cell's items in the order
//! they were put, each item once).

use rodeo_format::js;
use std::collections::HashMap;

type Pt = (f64, f64);

pub struct Grid {
    pub x0: f64,
    pub y0: f64,
    pub size: f64,
    cells: HashMap<i64, Vec<usize>>,
    seen: Vec<u32>,
    mark: u32,
}

impl Grid {
    /// A grid from its origin and cell size, sized for n items (at least 16 slots, as the TypeScript's).
    pub fn new(x0: f64, y0: f64, size: f64, n: usize) -> Grid {
        Grid { x0, y0, size, cells: HashMap::new(), seen: vec![0; js::max(16.0, n as f64) as usize], mark: 0 }
    }

    fn ci(&self, x: f64) -> i64 {
        js::max(-30000.0, js::min(30000.0, ((x - self.x0) / self.size).floor())) as i64
    }

    fn cj(&self, y: f64) -> i64 {
        js::max(-30000.0, js::min(30000.0, ((y - self.y0) / self.size).floor())) as i64
    }

    fn key(i: i64, j: i64) -> i64 {
        (i + 32768) * 65536 + (j + 32768)
    }

    fn put(&mut self, i: i64, j: i64, k: usize) {
        let list = self.cells.entry(Grid::key(i, j)).or_default();
        if list.last() != Some(&k) {
            list.push(k);
        }
    }

    /// Item k along segment ab, widened by pad on every side (plan.ts's segment).
    pub fn segment(&mut self, k: usize, a: Pt, b: Pt, pad: f64) {
        if k >= self.seen.len() {
            self.seen.resize(js::max((k + 1) as f64, (self.seen.len() * 2) as f64) as usize, 0);
        }
        let lx = js::min(a.0, b.0);
        let hx = js::max(a.0, b.0);
        for i in self.ci(lx - pad)..=self.ci(hx + pad) {
            // the part of the segment over this column of cells
            let cx0 = js::max(self.x0 + i as f64 * self.size, lx - pad);
            let cx1 = js::min(self.x0 + (i + 1) as f64 * self.size, hx + pad);
            let (ya, yb) = if hx - lx < 1e-9 {
                (a.1, b.1)
            } else {
                let t0 = js::max(0.0, js::min(1.0, (cx0 - a.0) / (b.0 - a.0)));
                let t1 = js::max(0.0, js::min(1.0, (cx1 - a.0) / (b.0 - a.0)));
                (a.1 + (b.1 - a.1) * t0, a.1 + (b.1 - a.1) * t1)
            };
            for j in self.cj(js::min(ya, yb) - pad)..=self.cj(js::max(ya, yb) + pad) {
                self.put(i, j, k);
            }
        }
    }

    /// The items in the cells touching the box (each once, in order).
    pub fn near(&mut self, x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<usize> {
        self.mark += 1;
        if self.mark > 2_000_000_000 {
            self.mark = 1;
            self.seen.iter_mut().for_each(|s| *s = 0);
        }
        let mut out = Vec::new();
        for i in self.ci(x0)..=self.ci(x1) {
            for j in self.cj(y0)..=self.cj(y1) {
                let Some(list) = self.cells.get(&Grid::key(i, j)) else { continue };
                for &k in list {
                    if self.seen[k] == self.mark {
                        continue;
                    }
                    self.seen[k] = self.mark;
                    out.push(k);
                }
            }
        }
        out
    }

    pub fn around(&mut self, p: Pt, r: f64) -> Vec<usize> {
        self.near(p.0 - r, p.1 - r, p.0 + r, p.1 + r)
    }

    pub fn along(&mut self, a: Pt, b: Pt, r: f64) -> Vec<usize> {
        self.near(js::min(a.0, b.0) - r, js::min(a.1, b.1) - r, js::max(a.0, b.0) + r, js::max(a.1, b.1) + r)
    }
}
