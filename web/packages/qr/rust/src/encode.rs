//! qrCode.ts's qrModules, step for step: the byte mode at level M, the smallest version that holds the text, the
//! Reed–Solomon blocks, the zigzag, and the mask with the lowest penalty. Every number is an i64 (the TypeScript's
//! integers are exact below 2^53, and these are far below that).

const ECC_PER_BLOCK: [i64; 41] = [
    -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
    28, 28, 28, 28,
];
const BLOCKS: [i64; 41] = [
    -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47,
    49,
];
/** level M in the format information */
const LEVEL_M: i64 = 0;
const MAX_VERSION: i64 = 40;
const N1: i64 = 3;
const N2: i64 = 3;
const N3: i64 = 40;
const N4: i64 = 10;

/** Modules of version `v` that aren't function patterns or format and version information. */
fn raw_modules(v: i64) -> i64 {
    let mut n = (16 * v + 128) * v + 64;
    if v >= 2 {
        let align = v / 7 + 2;
        n -= (25 * align - 10) * align - 55;
        if v >= 7 {
            n -= 36;
        }
    }
    n
}

fn data_codewords(v: i64) -> i64 {
    raw_modules(v) / 8 - ECC_PER_BLOCK[v as usize] * BLOCKS[v as usize]
}

/** the length field's bits for byte mode */
fn count_bits(v: i64) -> i64 {
    if v < 10 {
        8
    } else {
        16
    }
}

/** x·y in GF(2^8) over x^8 + x^4 + x^3 + x^2 + 1. */
fn gf_mul(x: i64, y: i64) -> i64 {
    let mut z: i64 = 0;
    for i in (0..8).rev() {
        z = (z << 1) ^ ((z >> 7) * 0x11d);
        z ^= ((y >> i) & 1) * x;
    }
    z & 0xff
}

/** The Reed–Solomon generator of `degree`, its leading 1 left out. */
fn rs_divisor(degree: usize) -> Vec<i64> {
    let mut out = vec![0i64; degree];
    out[degree - 1] = 1;
    let mut root: i64 = 1;
    for _ in 0..degree {
        for j in 0..degree {
            out[j] = gf_mul(out[j], root);
            if j + 1 < degree {
                out[j] ^= out[j + 1];
            }
        }
        root = gf_mul(root, 2);
    }
    out
}

fn rs_remainder(data: &[i64], divisor: &[i64]) -> Vec<i64> {
    let mut out = vec![0i64; divisor.len()];
    for &b in data {
        // out.shift(), then out.push(0)
        let factor = b ^ out[0];
        out.rotate_left(1);
        let last = out.len() - 1;
        out[last] = 0;
        for (i, &d) in divisor.iter().enumerate() {
            out[i] ^= gf_mul(d, factor);
        }
    }
    out
}

/** The data codewords split into blocks, each with its error correction, interleaved. */
fn with_ecc(data: &[i64], v: i64) -> Vec<i64> {
    let blocks = BLOCKS[v as usize];
    let ecc = ECC_PER_BLOCK[v as usize];
    let raw = raw_modules(v) / 8;
    let short = blocks - raw % blocks;
    let short_len = raw / blocks;
    let divisor = rs_divisor(ecc as usize);
    let mut all: Vec<Vec<i64>> = Vec::with_capacity(blocks as usize);
    let mut k: usize = 0;
    for i in 0..blocks {
        // data.slice(k, k + shortLen - ecc + (i < short ? 0 : 1)): clamped to the data's end
        let want = short_len - ecc + if i < short { 0 } else { 1 };
        let end = (k as i64 + want).min(data.len() as i64).max(k as i64) as usize;
        let mut dat: Vec<i64> = data[k..end].to_vec();
        k += dat.len();
        let check = rs_remainder(&dat, &divisor);
        // a short block gets a placeholder where the long ones have one more data codeword
        if i < short {
            dat.push(0);
        }
        dat.extend_from_slice(&check);
        all.push(dat);
    }
    let mut out: Vec<i64> = Vec::new();
    let len0 = all[0].len();
    for i in 0..len0 {
        for (j, b) in all.iter().enumerate() {
            if (i as i64) != short_len - ecc || (j as i64) >= short {
                out.push(b[i]);
            }
        }
    }
    out
}

/** The alignment patterns' centres along each axis of version `v`. */
fn alignments(v: i64) -> Vec<i64> {
    if v == 1 {
        return Vec::new();
    }
    let n = v / 7 + 2;
    let step = ((v * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
    let mut out: Vec<i64> = vec![6];
    let mut pos = v * 4 + 17 - 7;
    while (out.len() as i64) < n {
        out.insert(1, pos);
        pos -= step;
    }
    out
}

/** mask `m` at (x, y): true where it flips a module */
fn mask_at(m: i64, x: i64, y: i64) -> bool {
    match m {
        0 => (x + y) % 2 == 0,
        1 => y % 2 == 0,
        2 => x % 3 == 0,
        3 => (x + y) % 3 == 0,
        4 => (x / 3 + y / 2) % 2 == 0,
        5 => ((x * y) % 2) + ((x * y) % 3) == 0,
        6 => (((x * y) % 2) + ((x * y) % 3)) % 2 == 0,
        _ => (((x + y) % 2) + ((x * y) % 3)) % 2 == 0,
    }
}

struct Grid {
    n: i64,
    /** row by row, dark[y * n + x] */
    dark: Vec<bool>,
    /** function patterns and format information, which data and masks leave alone */
    fixed: Vec<bool>,
}

impl Grid {
    fn new(n: i64) -> Grid {
        let cells = (n * n) as usize;
        Grid { n, dark: vec![false; cells], fixed: vec![false; cells] }
    }

    fn idx(&self, x: i64, y: i64) -> usize {
        (y * self.n + x) as usize
    }

    fn set(&mut self, x: i64, y: i64, dark: bool) {
        let i = self.idx(x, y);
        self.dark[i] = dark;
        self.fixed[i] = true;
    }

    /** The format information (level M and `mask`) in both its places, and the dark module. */
    fn format(&mut self, mask: i64) {
        let data = (LEVEL_M << 3) | mask;
        let mut rem = data;
        for _ in 0..10 {
            rem = (rem << 1) ^ ((rem >> 9) * 0x537);
        }
        let bits = ((data << 10) | rem) ^ 0x5412;
        let bit = |i: i64| ((bits >> i) & 1) != 0;
        let n = self.n;
        for i in 0..=5 {
            self.set(8, i, bit(i));
        }
        self.set(8, 7, bit(6));
        self.set(8, 8, bit(7));
        self.set(7, 8, bit(8));
        for i in 9..15 {
            self.set(14 - i, 8, bit(i));
        }
        for i in 0..8 {
            self.set(n - 1 - i, 8, bit(i));
        }
        for i in 8..15 {
            self.set(8, n - 15 + i, bit(i));
        }
        self.set(8, n - 8, true);
    }

    fn mask(&mut self, m: i64) {
        for y in 0..self.n {
            for x in 0..self.n {
                let i = self.idx(x, y);
                if !self.fixed[i] && mask_at(m, x, y) {
                    self.dark[i] = !self.dark[i];
                }
            }
        }
    }
}

/** The penalty a masked grid scores: runs, 2×2 blocks, finder-like patterns and the balance of dark and light. */
fn penalty(g: &Grid) -> i64 {
    let n = g.n;
    let at = |x: i64, y: i64| g.dark[(y * n + x) as usize];
    let mut score: i64 = 0;
    // a finder's 1:1:3:1:1 with four light modules on one side, the light margin round the code counting
    let finder = [true, false, true, true, true, false, true];
    // the rows, each followed by its column: lines 2i (row i) and 2i + 1 (column i)
    let mut line: Vec<bool> = vec![false; n as usize];
    for i in 0..n {
        for which in 0..2 {
            for k in 0..n {
                line[k as usize] = if which == 0 { at(k, i) } else { at(i, k) };
            }
            let mut run: i64 = 1;
            for k in 0..n {
                if k + 1 < n && line[(k + 1) as usize] == line[k as usize] {
                    run += 1;
                } else {
                    if run >= 5 {
                        score += N1 + run - 5;
                    }
                    run = 1;
                }
            }
            // light: outside the code or a light module
            let light = |k: i64| k < 0 || k >= n || !line[k as usize];
            for s in 0..=(n - 7) {
                if !(0..7).all(|k| line[(s + k) as usize] == finder[k as usize]) {
                    continue;
                }
                if (1..=4).all(|k| light(s - k)) {
                    score += N3;
                }
                if (1..=4).all(|k| light(s + 6 + k)) {
                    score += N3;
                }
            }
        }
    }
    let mut dark: i64 = 0;
    for y in 0..n {
        for x in 0..n {
            if at(x, y) {
                dark += 1;
            }
            if x + 1 < n && y + 1 < n && at(x, y) == at(x + 1, y) && at(x, y) == at(x, y + 1) && at(x, y) == at(x + 1, y + 1) {
                score += N2;
            }
        }
    }
    let total = n * n;
    let balance = ((dark * 20 - total * 10).abs() as f64 / total as f64).ceil() as i64;
    score += N4 * (balance - 1);
    score
}

/// The QR code holding `bytes` (the text as UTF-8): its modules, row by row, 1 for dark; empty when it is too long for one.
pub fn qr_modules(bytes: &[u8]) -> Vec<u8> {
    let len = bytes.len() as i64;
    let mut v: i64 = 1;
    while 4 + count_bits(v) + len * 8 > data_codewords(v) * 8 {
        v += 1;
        if v > MAX_VERSION {
            return Vec::new();
        }
    }
    // byte mode, the length, the bytes; a terminator, then padding to the capacity
    let mut bits: Vec<u8> = Vec::new();
    fn put(bits: &mut Vec<u8>, value: i64, n: i64) {
        let mut i = n - 1;
        while i >= 0 {
            bits.push(((value >> i) & 1) as u8);
            i -= 1;
        }
    }
    put(&mut bits, 4, 4);
    put(&mut bits, len, count_bits(v));
    for &b in bytes {
        put(&mut bits, b as i64, 8);
    }
    let capacity = data_codewords(v) * 8;
    let room = 4i64.min(capacity - bits.len() as i64);
    put(&mut bits, 0, room);
    let fill = (8 - (bits.len() as i64 % 8)) % 8;
    put(&mut bits, 0, fill);
    let mut pad: i64 = 0xec;
    while (bits.len() as i64) < capacity {
        put(&mut bits, pad, 8);
        pad ^= 0xec ^ 0x11;
    }
    let mut data: Vec<i64> = Vec::new();
    let mut i = 0usize;
    while i < bits.len() {
        let end = (i + 8).min(bits.len());
        let mut x: i64 = 0;
        for &b in &bits[i..end] {
            x = x * 2 + b as i64;
        }
        data.push(x);
        i += 8;
    }
    let codewords = with_ecc(&data, v);

    let n = v * 4 + 17;
    let mut g = Grid::new(n);
    for i in 0..n {
        g.set(6, i, i % 2 == 0);
        g.set(i, 6, i % 2 == 0);
    }
    // the finders with their light separators
    for (cx, cy) in [(3i64, 3i64), (n - 4, 3), (3, n - 4)] {
        for dy in -4..=4i64 {
            for dx in -4..=4i64 {
                let x = cx + dx;
                let y = cy + dy;
                let d = dx.abs().max(dy.abs());
                if x >= 0 && x < n && y >= 0 && y < n {
                    g.set(x, y, d != 2 && d != 4);
                }
            }
        }
    }
    let pos = alignments(v);
    let last = pos.len() as i64 - 1;
    for (i, &ax) in pos.iter().enumerate() {
        for (j, &ay) in pos.iter().enumerate() {
            let (i, j) = (i as i64, j as i64);
            // not over the finders
            if (i == 0 && j == 0) || (i == 0 && j == last) || (i == last && j == 0) {
                continue;
            }
            for dy in -2..=2i64 {
                for dx in -2..=2i64 {
                    g.set(ax + dx, ay + dy, dx.abs().max(dy.abs()) != 1);
                }
            }
        }
    }
    g.format(0);
    if v >= 7 {
        let mut rem = v;
        for _ in 0..12 {
            rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
        }
        let vbits = (v << 12) | rem;
        for i in 0..18i64 {
            let dark = ((vbits >> i) & 1) != 0;
            let a = n - 11 + (i % 3);
            let b = i / 3;
            g.set(a, b, dark);
            g.set(b, a, dark);
        }
    }
    // the codewords zigzag up and down column pairs from the right, skipping the vertical timing column
    let mut k: i64 = 0;
    let total_bits = codewords.len() as i64 * 8;
    let mut right = n - 1;
    while right >= 1 {
        if right == 6 {
            right = 5;
        }
        for vert in 0..n {
            for j in 0..2i64 {
                let x = right - j;
                let up = ((right + 1) & 2) == 0;
                let y = if up { n - 1 - vert } else { vert };
                let at = g.idx(x, y);
                if g.fixed[at] || k >= total_bits {
                    continue;
                }
                g.dark[at] = ((codewords[(k >> 3) as usize] >> (7 - (k & 7))) & 1) != 0;
                k += 1;
            }
        }
        right -= 2;
    }
    let mut best: i64 = 0;
    let mut best_score = i64::MAX;
    for m in 0..8 {
        g.mask(m);
        g.format(m);
        let s = penalty(&g);
        if s < best_score {
            best = m;
            best_score = s;
        }
        g.mask(m);
    }
    g.mask(best);
    g.format(best);
    g.dark.iter().map(|&d| d as u8).collect()
}
