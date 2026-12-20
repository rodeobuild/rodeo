//! ../../src/gif.ts in Rust, step for step: gifenc 1.0.3's quantize (pairwise merge on the rgb565 bins, no alpha),
//! applyPalette (each pixel's 565 key's first nearest colour, ties to the later entry), the LZW coder and the GIF89a
//! container of its auto mode, so the bytes are gifenc's to the bit.
//!
//! Operations (op 1600 + these): 0 gifFrame(rgba) gives { index, palette } with the palette flat as 3 bytes a colour;
//! 1 gifFile(frames, repeat) gives the file's bytes, each frame { index, width, height, palette (flat, or undefined),
//! delay, dispose, transparent, transparentIndex }. Input the module cannot give the same bytes for goes back as
//! NO_WASM (to_typescript), so the TypeScript does it and throws its own error; nothing here panics on such input.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};

const BINCOUNT: usize = 65536;
const HSIZE: usize = 5003;
const BITS: i64 = 12;
const CLEAR_CODE: i64 = 256;
const EOF_CODE: i64 = 257;
const G_INIT_BITS: i64 = 9;
const HSHIFT: i64 = 4;

#[derive(Clone, Copy, Default)]
struct Bin {
    rc: f64,
    gc: f64,
    bc: f64,
    cnt: f64,
    nn: usize,
    fw: usize,
    bk: usize,
    tm: usize,
    mtm: usize,
    err: f64,
}

fn sqr(x: f64) -> f64 {
    x * x
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// gifenc's find_nn: the bin after `idx` in the chain that merges with it at the least error.
fn find_nn(bins: &mut [Bin], idx: usize) {
    let mut nn = 0usize;
    let mut err = 1e100f64;
    let (n1, wr, wg, wb) = (bins[idx].cnt, bins[idx].rc, bins[idx].gc, bins[idx].bc);
    let mut i = bins[idx].fw;
    while i != 0 {
        let bin = bins[i];
        let n2 = bin.cnt;
        let nerr2 = (n1 * n2) / (n1 + n2);
        if !(nerr2 >= err) {
            let mut nerr = 0.0f64;
            nerr += nerr2 * sqr(bin.rc - wr);
            if !(nerr >= err) {
                nerr += nerr2 * sqr(bin.gc - wg);
                if !(nerr >= err) {
                    nerr += nerr2 * sqr(bin.bc - wb);
                    if !(nerr >= err) {
                        err = nerr;
                        nn = i;
                    }
                }
            }
        }
        i = bin.fw;
    }
    bins[idx].err = err;
    bins[idx].nn = nn;
}

/// gifenc's quantize with format rgb565, no alpha, for `max_colors` colours: the palette in gifenc's order.
fn quantize(px: &[u8], max_colors: usize) -> Result<Vec<[u8; 3]>, String> {
    // the histogram: one slot per rgb565 key, the sums in pixel order
    let mut slot_of = vec![u32::MAX; BINCOUNT];
    let mut slots: Vec<Bin> = Vec::new();
    for p in px.chunks_exact(4) {
        let (r, g, b) = (p[0] as usize, p[1] as usize, p[2] as usize);
        let key = ((r << 8) & 0xf800) | ((g << 2) & 0x03e0) | (b >> 3);
        if slot_of[key] == u32::MAX {
            slot_of[key] = slots.len() as u32;
            slots.push(Bin::default());
        }
        let bin = &mut slots[slot_of[key] as usize];
        bin.rc += r as f64;
        bin.gc += g as f64;
        bin.bc += b as f64;
        bin.cnt += 1.0;
    }
    // the non-empty bins at one end, in key order, as means
    let mut bins: Vec<Bin> = Vec::with_capacity(slots.len());
    for key in 0..BINCOUNT {
        let s = slot_of[key];
        if s != u32::MAX {
            let mut bin = slots[s as usize];
            let d = 1.0 / bin.cnt;
            bin.rc *= d;
            bin.gc *= d;
            bin.bc *= d;
            bins.push(bin);
        }
    }
    let maxbins = bins.len();
    if maxbins == 0 {
        // gifenc throws a TypeError here: the TypeScript does, so hand over
        return Err(to_typescript("no pixels"));
    }
    let bincount_minus_one = BINCOUNT - 1;
    let mut heap = vec![0usize; BINCOUNT + 1];

    let mut use_sqrt = true;
    if ((max_colors * max_colors) as f64) / (maxbins as f64) < 0.022 {
        use_sqrt = false;
    }

    let mut i = 0usize;
    while i < maxbins - 1 {
        bins[i].fw = i + 1;
        bins[i + 1].bk = i;
        if use_sqrt {
            bins[i].cnt = bins[i].cnt.sqrt();
        }
        i += 1;
    }
    if use_sqrt {
        bins[i].cnt = bins[i].cnt.sqrt();
    }

    // the heap of nearest neighbours, least error at the top
    for i in 0..maxbins {
        find_nn(&mut bins, i);
        let err = bins[i].err;
        heap[0] += 1;
        let mut l = heap[0];
        while l > 1 {
            let l2 = l >> 1;
            let h = heap[l2];
            if bins[h].err <= err {
                break;
            }
            heap[l] = h;
            l = l2;
        }
        heap[l] = i;
    }

    // merge the bins that raise the error least, until max_colors are left
    let extbins = if maxbins > max_colors { maxbins - max_colors } else { 0 };
    i = 0;
    while i < extbins {
        let mut tb: usize;
        loop {
            let mut b1 = heap[1];
            tb = b1;
            if bins[tb].tm >= bins[tb].mtm && bins[bins[tb].nn].mtm <= bins[tb].tm {
                break;
            }
            if bins[tb].mtm == bincount_minus_one {
                // b1 = heap[1] = heap[heap[0]--]
                let top = heap[0];
                heap[0] -= 1;
                b1 = heap[top];
                heap[1] = b1;
            } else {
                find_nn(&mut bins, b1);
                bins[tb].tm = i;
            }
            let err = bins[b1].err;
            let mut l = 1usize;
            loop {
                let mut l2 = l + l;
                if l2 > heap[0] {
                    break;
                }
                if l2 < heap[0] && bins[heap[l2]].err > bins[heap[l2 + 1]].err {
                    l2 += 1;
                }
                let h = heap[l2];
                if err <= bins[h].err {
                    break;
                }
                heap[l] = h;
                l = l2;
            }
            heap[l] = b1;
        }
        let nb = bins[tb].nn;
        let n1 = bins[tb].cnt;
        let n2 = bins[nb].cnt;
        let d = 1.0 / (n1 + n2);
        bins[tb].rc = d * (n1 * bins[tb].rc + n2 * bins[nb].rc);
        bins[tb].gc = d * (n1 * bins[tb].gc + n2 * bins[nb].gc);
        bins[tb].bc = d * (n1 * bins[tb].bc + n2 * bins[nb].bc);
        bins[tb].cnt += bins[nb].cnt;
        i += 1;
        bins[tb].mtm = i;

        // unchain the merged bin
        let (nbk, nfw) = (bins[nb].bk, bins[nb].fw);
        bins[nbk].fw = nfw;
        bins[nfw].bk = nbk;
        bins[nb].mtm = bincount_minus_one;
    }

    // the palette: the bins in chain order, equal colours once
    let mut palette: Vec<[u8; 3]> = Vec::new();
    let mut i = 0usize;
    loop {
        let bin = bins[i];
        let r = clamp(js::round(bin.rc), 0.0, 255.0) as u8;
        let g = clamp(js::round(bin.gc), 0.0, 255.0) as u8;
        let b = clamp(js::round(bin.bc), 0.0, 255.0) as u8;
        let color = [r, g, b];
        if !palette.contains(&color) {
            palette.push(color);
        }
        i = bin.fw;
        if i == 0 {
            break;
        }
    }
    Ok(palette)
}

/// gifenc's applyPalette for rgb565: each pixel's index by its key's first nearest colour (the later entry on a tie).
fn apply_palette(px: &[u8], palette: &[[u8; 3]]) -> Vec<u8> {
    let mut index = vec![0u8; px.len() / 4];
    let mut cache = vec![-1i32; BINCOUNT];
    for (p, q) in px.chunks_exact(4).zip(index.iter_mut()) {
        let (r, g, b) = (p[0] as usize, p[1] as usize, p[2] as usize);
        let key = ((r << 8) & 0xf800) | ((g << 2) & 0x03e0) | (b >> 3);
        if cache[key] < 0 {
            let mut k = 0usize;
            let mut mindist = 1e100f64;
            for (i, c) in palette.iter().enumerate() {
                // the sum is exact in doubles, and `<=` is gifenc's `curdist > mindist` turned round
                let dr = c[0] as f64 - r as f64;
                let dg = c[1] as f64 - g as f64;
                let db = c[2] as f64 - b as f64;
                let curdist = dr * dr + dg * dg + db * db;
                if curdist <= mindist {
                    mindist = curdist;
                    k = i;
                }
            }
            cache[key] = k as i32;
        }
        *q = cache[key] as u8;
    }
    index
}

/// gifenc's LZW state: the code table, the bit packer and the 254-byte packets it writes to `out`.
struct Lzw<'a> {
    out: &'a mut Vec<u8>,
    accum: [u8; 256],
    a_count: usize,
    cur_accum: i64,
    cur_bits: i64,
    n_bits: i64,
    maxcode: i64,
    clear_flg: bool,
    free_ent: i64,
    htab: Vec<i64>,
    codetab: Vec<i64>,
}

impl Lzw<'_> {
    fn flush_packet(&mut self) {
        self.out.push(self.a_count as u8);
        self.out.extend_from_slice(&self.accum[..self.a_count]);
        self.a_count = 0;
    }

    fn output(&mut self, code: i64) {
        self.cur_accum &= (1i64 << self.cur_bits) - 1;
        if self.cur_bits > 0 {
            self.cur_accum |= code << self.cur_bits;
        } else {
            self.cur_accum = code;
        }
        self.cur_bits += self.n_bits;
        while self.cur_bits >= 8 {
            self.accum[self.a_count] = (self.cur_accum & 0xff) as u8;
            self.a_count += 1;
            if self.a_count >= 254 {
                self.flush_packet();
            }
            self.cur_accum >>= 8;
            self.cur_bits -= 8;
        }
        if self.free_ent > self.maxcode || self.clear_flg {
            if self.clear_flg {
                self.n_bits = G_INIT_BITS;
                self.maxcode = (1 << self.n_bits) - 1;
                self.clear_flg = false;
            } else {
                self.n_bits += 1;
                self.maxcode = if self.n_bits == BITS { 1 << self.n_bits } else { (1 << self.n_bits) - 1 };
            }
        }
        if code == EOF_CODE {
            while self.cur_bits > 0 {
                self.accum[self.a_count] = (self.cur_accum & 0xff) as u8;
                self.a_count += 1;
                if self.a_count >= 254 {
                    self.flush_packet();
                }
                self.cur_accum >>= 8;
                self.cur_bits -= 8;
            }
            if self.a_count > 0 {
                self.flush_packet();
            }
        }
    }
}

/// gifenc's lzwEncode for 8-bit indexes: the initial code size, the sub-blocks and their terminator, appended to `out`.
fn lzw_encode(pixels: &[u8], out: &mut Vec<u8>) {
    out.push(8);
    let mut z = Lzw {
        out,
        accum: [0u8; 256],
        a_count: 0,
        cur_accum: 0,
        cur_bits: 0,
        n_bits: G_INIT_BITS,
        maxcode: (1 << G_INIT_BITS) - 1,
        clear_flg: false,
        free_ent: CLEAR_CODE + 2,
        htab: vec![-1i64; HSIZE],
        codetab: vec![0i64; HSIZE],
    };
    let hsize = HSIZE as i64;
    let mut ent = pixels[0] as i64;
    z.output(CLEAR_CODE);
    for &c in &pixels[1..] {
        let c = c as i64;
        let fcode = (c << BITS) + ent;
        let mut i = (c << HSHIFT) ^ ent;
        if z.htab[i as usize] == fcode {
            ent = z.codetab[i as usize];
            continue;
        }
        let disp = if i == 0 { 1 } else { hsize - i };
        let mut found = false;
        while z.htab[i as usize] >= 0 {
            i -= disp;
            if i < 0 {
                i += hsize;
            }
            if z.htab[i as usize] == fcode {
                ent = z.codetab[i as usize];
                found = true;
                break;
            }
        }
        if found {
            continue;
        }
        z.output(ent);
        ent = c;
        if z.free_ent < 1 << BITS {
            z.codetab[i as usize] = z.free_ent;
            z.free_ent += 1;
            z.htab[i as usize] = fcode;
        } else {
            z.htab.fill(-1);
            z.free_ent = CLEAR_CODE + 2;
            z.clear_flg = true;
            z.output(CLEAR_CODE);
        }
    }
    z.output(ent);
    z.output(EOF_CODE);
    z.out.push(0);
}

/// gifenc's colorTableSize: the bits of a colour table of `n` entries, at least 1.
fn color_table_size(n: usize) -> u32 {
    let mut s = 0u32;
    while (1usize << s) < n {
        s += 1;
    }
    s.max(1)
}

fn put_u16(out: &mut Vec<u8>, v: i32) {
    out.push((v & 0xff) as u8);
    out.push(((v >> 8) & 0xff) as u8);
}

/// A colour table: the palette, then zeros up to its size.
fn put_colour_table(out: &mut Vec<u8>, palette: &[u8]) {
    let n = palette.len() / 3;
    let size = 1usize << color_table_size(n);
    for i in 0..size {
        if i < n {
            out.extend_from_slice(&palette[3 * i..3 * i + 3]);
        } else {
            out.extend_from_slice(&[0, 0, 0]);
        }
    }
}

/// One frame of a file: its indexes, size, colour table (flat, 3 bytes an entry, or absent) and graphic control.
pub struct Frame<'a> {
    pub index: &'a [u8],
    pub width: i32,
    pub height: i32,
    pub palette: Option<&'a [u8]>,
    pub delay: f64,
    pub dispose: i32,
    pub transparent: bool,
    pub transparent_index: i32,
}

/// gifenc's writeFrame in auto mode, for each frame in turn, then its finish. `repeat` is the loop count (-1 for none).
pub fn gif_file(frames: &[Frame], repeat: i32) -> Result<Vec<u8>, String> {
    let mut out: Vec<u8> = Vec::new();
    let mut has_init = false;
    for f in frames {
        let mut first = false;
        if !has_init {
            out.extend_from_slice(b"GIF89a");
            has_init = true;
            first = true;
        }
        let (width, height) = (f.width, f.height);
        if f.index.is_empty() || !(0..=65535).contains(&width) || !(0..=65535).contains(&height) {
            return Err(to_typescript("frame size"));
        }
        if first {
            let Some(pal) = f.palette else {
                return Err(to_typescript("first frame without a palette"));
            };
            if pal.is_empty() || pal.len() % 3 != 0 || pal.len() / 3 > 256 {
                return Err(to_typescript("palette size"));
            }
            // logical screen descriptor: 8-bit colours, a global colour table
            let cts = color_table_size(pal.len() / 3);
            put_u16(&mut out, width);
            put_u16(&mut out, height);
            out.push((0x80 | (7 << 4) | (cts - 1)) as u8);
            out.push(0);
            out.push(0);
            put_colour_table(&mut out, pal);
            if repeat >= 0 {
                out.extend_from_slice(&[0x21, 0xff, 11]);
                out.extend_from_slice(b"NETSCAPE2.0");
                out.extend_from_slice(&[3, 1]);
                put_u16(&mut out, repeat);
                out.push(0);
            }
        }
        // graphic control extension
        if !(0.0..=255.0).contains(&(f.transparent_index as f64)) {
            return Err(to_typescript("transparent index"));
        }
        let mut transparent = f.transparent;
        let mut transparent_index = f.transparent_index;
        if transparent_index < 0 {
            transparent_index = 0;
            transparent = false;
        }
        let (transp, mut disp) = if !transparent { (0, 0) } else { (1, 2) };
        if f.dispose >= 0 {
            disp = f.dispose & 7;
        }
        disp <<= 2;
        let delay_time = js::to_int32(js::round(f.delay / 10.0));
        out.extend_from_slice(&[0x21, 0xf9, 4, (disp | transp) as u8]);
        put_u16(&mut out, delay_time);
        out.push(transparent_index as u8);
        out.push(0);
        // image descriptor, with a local colour table on every frame after the first that has one
        out.push(0x2c);
        put_u16(&mut out, 0);
        put_u16(&mut out, 0);
        put_u16(&mut out, width);
        put_u16(&mut out, height);
        match f.palette {
            Some(pal) if !first => {
                if pal.is_empty() || pal.len() % 3 != 0 || pal.len() / 3 > 256 {
                    return Err(to_typescript("palette size"));
                }
                out.push((0x80 | (color_table_size(pal.len() / 3) - 1)) as u8);
                put_colour_table(&mut out, pal);
            }
            _ => out.push(0),
        }
        lzw_encode(f.index, &mut out);
    }
    out.push(0x3b);
    Ok(out)
}

fn index_bytes(v: &Value) -> Result<&[u8], String> {
    v.as_bytes().ok_or_else(|| to_typescript("bytes"))
}

fn int_of(v: &Value) -> Result<i32, String> {
    match v.as_f64() {
        Some(x) if x.fract() == 0.0 && x >= -2147483648.0 && x <= 2147483647.0 => Ok(x as i32),
        _ => Err(to_typescript("an integer")),
    }
}

fn gif_frame_op(px: &Value) -> Result<Value, String> {
    let px = index_bytes(px)?;
    if px.is_empty() || px.len() % 4 != 0 {
        return Err(to_typescript("pixels"));
    }
    let palette = quantize(px, 256)?;
    let index = apply_palette(px, &palette);
    let flat: Vec<u8> = palette.iter().flatten().copied().collect();
    Ok(Value::Obj(Obj::new().set("index", Value::Bytes(index)).set("palette", Value::Bytes(flat)).0))
}

fn gif_file_op(frames: &Value, repeat: &Value) -> Result<Value, String> {
    let list = frames.as_arr().ok_or_else(|| to_typescript("frames"))?;
    let repeat = int_of(repeat)?;
    let mut fs: Vec<Frame> = Vec::with_capacity(list.len());
    for f in list {
        let palette = match f.get("palette") {
            Value::Bytes(b) => Some(b.as_slice()),
            _ => None,
        };
        fs.push(Frame {
            index: index_bytes(f.get("index"))?,
            width: int_of(f.get("width"))?,
            height: int_of(f.get("height"))?,
            palette,
            delay: f.get("delay").as_f64().ok_or_else(|| to_typescript("delay"))?,
            dispose: int_of(f.get("dispose"))?,
            transparent: f.get("transparent").as_bool().ok_or_else(|| to_typescript("transparent"))?,
            transparent_index: int_of(f.get("transparentIndex"))?,
        });
    }
    Ok(Value::Bytes(gif_file(&fs, repeat)?))
}

/// The module's operations, for codecs' gif.ts (op 1600 + these, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => gif_frame_op(input.at(0)),
        1 => gif_file_op(input.at(0), input.at(1)),
        _ => Err(format!("no operation {}", 1600 + op)),
    }
}
