//! u3dBits.ts step for step: the bit cursor (U3dBits) and the arithmetic decoder with its histograms (U3dDecoder).
//! JavaScript's numbers are kept as f64 wherever the TypeScript does arithmetic on them, and its bitwise operators go
//! through js::to_int32 and js::to_uint32, so the values are the TypeScript's to the bit, out-of-range ones included.

use rodeo_format::js;
use std::collections::BTreeMap;

/// Context numbers: 0 is the 8-bit static context, below STATIC_FULL the dynamic ones, from STATIC_FULL + R the static range R.
pub const CONTEXT8: u64 = 0;
pub const STATIC_FULL: u64 = 0x0400;
pub const MAX_RANGE: u64 = STATIC_FULL + 0x3fff;
/// the dynamic context of a mesh's shading IDs (U3dContextKind::cShading in ralovich/u3d)
pub const C_SHADING: u64 = 10;

const ELEPHANT: f64 = 0x1fff as f64;
const MAX_SYMBOL: u64 = 0xffff;
const HALF: f64 = 0x8000 as f64;
const NOT_HALF: f64 = 0x7fff as f64;
const QUARTER: f64 = 0x4000 as f64;
const NOT_THREE_QUARTER: f64 = 0x3fff as f64;
const READ_COUNT: [u32; 16] = [4, 3, 2, 2, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];
const FAST_NOT_MASK: [f64; 5] = [0xffff as f64, 0x7fff as f64, 0x3fff as f64, 0x1fff as f64, 0x0fff as f64];
const SWAP8: [u32; 16] = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];

/// JavaScript's `a | b` on two numbers, as an int32 number.
#[inline]
fn bit_or(a: f64, b: f64) -> f64 {
    (js::to_int32(a) | js::to_int32(b)) as f64
}

/// JavaScript's `a & b`.
#[inline]
fn bit_and(a: f64, b: f64) -> f64 {
    (js::to_int32(a) & js::to_int32(b)) as f64
}

/// JavaScript's `a << n` (the count taken mod 32).
#[inline]
fn shl(a: f64, n: f64) -> f64 {
    js::to_int32(a).wrapping_shl((js::to_int32(n) & 31) as u32) as f64
}

/// A cursor over a block's bytes, in bits (U3dBits). `pos` is a JavaScript number, so it is kept as f64.
pub struct Bits<'a> {
    pub data: &'a [u8],
    pub pos: f64,
}

impl<'a> Bits<'a> {
    pub fn new(data: &'a [u8]) -> Bits<'a> {
        Bits { data, pos: 0.0 }
    }

    pub fn end_bits(&self) -> f64 {
        self.data.len() as f64 * 8.0
    }

    /// One bit at a bit position, 0 past the end (`this.data[at >>> 3] >>> (at & 7) & 1`).
    pub fn bit_at(&self, at: f64) -> u32 {
        let i = (js::to_uint32(at) >> 3) as usize;
        if i < self.data.len() {
            ((self.data[i] as u32) >> ((js::to_int32(at) & 7) as u32)) & 1
        } else {
            0
        }
    }

    /// `n` bits, least significant first, as an unsigned number.
    pub fn bits(&mut self, n: u32) -> Result<f64, String> {
        if self.pos + n as f64 > self.end_bits() {
            return Err("the U3D block ends early".to_string());
        }
        let mut v = 0.0f64;
        for i in 0..n {
            v += self.bit_at(self.pos + i as f64) as f64 * (1u64 << i) as f64;
        }
        self.pos += n as f64;
        Ok(v)
    }

    pub fn u8(&mut self) -> Result<f64, String> {
        self.bits(8)
    }

    pub fn u16(&mut self) -> Result<f64, String> {
        let lo = self.u8()?;
        let hi = self.u8()?;
        Ok(((js::to_int32(lo) as i64) | ((js::to_int32(hi) as i64) << 8)) as f64)
    }

    pub fn u32(&mut self) -> Result<f64, String> {
        let lo = self.u16()?;
        let hi = self.u16()?;
        Ok(lo + hi * 65536.0)
    }

    pub fn i16(&mut self) -> Result<f64, String> {
        let v = self.u16()?;
        Ok(if v >= 32768.0 { v - 65536.0 } else { v })
    }

    pub fn f32(&mut self) -> Result<f64, String> {
        let u = self.u32()?;
        Ok(f32::from_bits(u as u32) as f64)
    }

    pub fn f64(&mut self) -> Result<f64, String> {
        let lo = self.u32()?;
        let hi = self.u32()?;
        Ok(f64::from_bits(((hi as u64) << 32) | lo as u64))
    }

    /// A U3D string: a U16 byte count, then UTF-8 (TextDecoder's: a leading byte order mark dropped, bad bytes U+FFFD).
    pub fn str(&mut self) -> Result<String, String> {
        let n = self.u16()? as usize;
        if self.pos % 8.0 != 0.0 {
            return Err("a U3D string is not byte aligned".to_string());
        }
        let start = (js::to_uint32(self.pos) >> 3) as usize;
        if start + n > self.data.len() {
            return Err("the U3D block ends early".to_string());
        }
        self.pos += n as f64 * 8.0;
        Ok(js::decode_utf8(&self.data[start..start + n]))
    }

    /// Skip to a 32-bit boundary of the data, as the modifier chain's padding does.
    pub fn align4(&mut self) {
        while ((js::to_uint32(self.pos) >> 3) & 3) != 0 {
            self.pos += 8.0;
        }
    }
}

/// a byte's bits in reverse order (the uncompressed U8 is sent this way), as u3dBits.ts's swapBits8, out-of-range
/// indices included (a missing entry is undefined, and undefined is 0 in `|`).
fn swap_bits8(v: f64) -> f64 {
    let hi_index = js::to_uint32(v) >> 4;
    let hi = if (hi_index as usize) < SWAP8.len() && hi_index < 16 { SWAP8[hi_index as usize] } else { 0 };
    let lo = SWAP8[(js::to_int32(v) & 0xf) as usize];
    ((lo << 4) | hi) as f64
}

/// A dynamic histogram: symbol 0 is the escape, counted from 1 (a sorted map, so ordered() is its order).
pub struct Histogram {
    counts: BTreeMap<u64, u64>,
}

impl Histogram {
    fn new() -> Histogram {
        let mut counts = BTreeMap::new();
        counts.insert(0, 1);
        Histogram { counts }
    }

    fn total(&self) -> f64 {
        self.counts.values().sum::<u64>() as f64
    }

    fn add(&mut self, sym: u64) {
        if self.total() >= ELEPHANT {
            for c in self.counts.values_mut() {
                *c >>= 1;
            }
            *self.counts.entry(0).or_insert(0) += 1;
        }
        *self.counts.entry(sym).or_insert(0) += 1;
    }
}

/// The arithmetic decoder and the histograms of one U3D file, with the state of the block being read (U3dDecoder).
pub struct Decoder {
    low: f64,
    high: f64,
    under: f64,
    hists: BTreeMap<u64, Histogram>,
    pub no_compression: bool,
}

fn is_dynamic(ctx: u64) -> bool {
    ctx < STATIC_FULL && ctx != CONTEXT8
}

/// Whether a value in this context is arithmetic coded (the static range above 0x3FFE is written uncompressed).
fn is_compressed(ctx: u64) -> bool {
    ctx < MAX_RANGE && ctx != CONTEXT8
}

impl Default for Decoder {
    fn default() -> Self {
        Self::new()
    }
}

impl Decoder {
    pub fn new() -> Decoder {
        Decoder { low: 0.0, high: 65535.0, under: 0.0, hists: BTreeMap::new(), no_compression: false }
    }

    /// A fresh coding state for a block: the arithmetic state and every histogram.
    pub fn reset(&mut self) {
        self.low = 0.0;
        self.high = 65535.0;
        self.under = 0.0;
        self.hists.clear();
    }

    /// A context's histograms are dropped after the block that used them.
    pub fn release(&mut self, ctx: u64) {
        self.hists.remove(&ctx);
    }

    fn total(&self, ctx: u64) -> f64 {
        if is_dynamic(ctx) {
            return self.hists.get(&ctx).map(|h| h.total()).unwrap_or(1.0);
        }
        if ctx == CONTEXT8 {
            return 256.0;
        }
        (ctx - STATIC_FULL) as f64
    }

    fn symbol_for(&self, ctx: u64, f: f64, total: f64) -> f64 {
        if is_dynamic(ctx) {
            let h = match self.hists.get(&ctx) {
                Some(h) => h,
                None => return 0.0,
            };
            if f > 0.0 && total >= f {
                let mut value = 0u64;
                let mut cum = 0.0f64;
                for (&sym, &freq) in &h.counts {
                    if cum <= f {
                        value = sym;
                    } else {
                        break;
                    }
                    cum += freq as f64;
                }
                return value as f64;
            }
            return 0.0;
        }
        f + 1.0
    }

    /// The cumulative frequency below a symbol and its frequency, for a dynamic context (0 and 0 when it has none).
    fn row_of(&self, ctx: u64, value: f64) -> (f64, f64) {
        let h = match self.hists.get(&ctx) {
            Some(h) => h,
            None => return (0.0, 0.0),
        };
        let mut cum = 0.0f64;
        for (&sym, &freq) in &h.counts {
            if sym as f64 == value {
                return (cum, freq as f64);
            }
            cum += freq as f64;
        }
        (0.0, 0.0)
    }

    /// The arithmetic symbol at a position: 0 is the escape, anything else is the symbol (value + 1 in a static context).
    pub fn read_symbol(&mut self, b: &mut Bits, ctx: u64) -> Result<f64, String> {
        let pos = b.pos;
        // a symbol that starts past the block's last bit is the data running out (see u3dBits.ts)
        if pos > b.end_bits() {
            return Err("the U3D block ends early".to_string());
        }
        // the 16-bit code: its top bit is the bit at the position, the rest the 15 bits after the pending underflow bits
        let mut rest = 0.0f64;
        let at = pos + 1.0 + self.under;
        for i in 0..15 {
            rest = rest * 2.0 + b.bit_at(at + i as f64) as f64;
        }
        let code = bit_or(shl(b.bit_at(pos) as f64, 15.0), rest);
        if is_dynamic(ctx) && !self.hists.contains_key(&ctx) {
            self.hists.insert(ctx, Histogram::new());
        }

        let total = self.total(ctx);
        if total < 1.0 {
            return Err("the U3D histogram is empty".to_string());
        }
        if self.low > self.high {
            return Err("the U3D arithmetic range is inverted".to_string());
        }
        let range = self.high + 1.0 - self.low;
        if range <= 0.0 {
            return Err("the U3D arithmetic range is empty".to_string());
        }
        if self.low > code {
            return Err("the U3D arithmetic state is out of step".to_string());
        }

        let code_cum = ((total * (1.0 + code - self.low) - 1.0) / range).floor();
        let value = self.symbol_for(ctx, code_cum, total);

        let (value_cum, value_freq) = if is_dynamic(ctx) { self.row_of(ctx, value) } else { (value - 1.0, 1.0) };

        let mut low = self.low;
        let mut high = js::to_uint32(low - 1.0 + ((range * (value_cum + value_freq)) / total).floor()) as f64;
        low += ((range * value_cum) / total).floor();

        if is_dynamic(ctx) && value < MAX_SYMBOL as f64 {
            self.add_symbol(ctx, value as u64);
        }

        let mut bit_count = READ_COUNT[((js::to_uint32(low) >> 12) ^ (js::to_uint32(high) >> 12)) as usize & 0xf] as f64;
        low = bit_and(low, FAST_NOT_MASK[bit_count as usize]);
        high = bit_and(high, FAST_NOT_MASK[bit_count as usize]);
        high = bit_or(shl(high, bit_count), ((1i64 << bit_count as u32) - 1) as f64);
        low = shl(low, bit_count);

        let mut masked_low = bit_and(HALF, low);
        let mut masked_high = bit_and(HALF, high);
        while bit_or(masked_low, masked_high) == 0.0 || (masked_low == HALF && masked_high == HALF) {
            low = bit_and(NOT_HALF, low) * 2.0;
            high = bit_and(NOT_HALF, high) * 2.0 + 1.0;
            masked_low = bit_and(HALF, low);
            masked_high = bit_and(HALF, high);
            bit_count += 1.0;
        }
        let saved_low = masked_low;
        let saved_high = masked_high;
        if bit_count > 0.0 {
            bit_count += self.under;
            self.under = 0.0;
        }

        masked_low = bit_and(QUARTER, low);
        masked_high = bit_and(QUARTER, high);
        let mut underflow = 0.0f64;
        while masked_low == QUARTER && masked_high == 0.0 {
            low = bit_and(low, NOT_THREE_QUARTER);
            high = bit_and(high, NOT_THREE_QUARTER);
            low *= 2.0;
            high = high * 2.0 + 1.0;
            masked_low = bit_and(QUARTER, low);
            masked_high = bit_and(QUARTER, high);
            underflow += 1.0;
        }

        self.under += underflow;
        low = bit_or(low, saved_low);
        high = bit_or(high, saved_high);
        self.low = js::to_uint32(low) as f64;
        self.high = js::to_uint32(high) as f64;
        b.pos = pos + (js::to_int32(bit_count) & 0xff) as f64;
        Ok(value)
    }

    fn add_symbol(&mut self, ctx: u64, symbol: u64) {
        self.hists.entry(ctx).or_insert_with(Histogram::new).add(symbol);
    }

    /// An uncompressed U8, as the spec's escape writes it: its bits reversed, sent as a symbol of the 8-bit context.
    fn read_u8_escape(&mut self, b: &mut Bits) -> Result<f64, String> {
        if self.no_compression {
            return b.u8();
        }
        let v = self.read_symbol(b, CONTEXT8)? - 1.0;
        Ok(swap_bits8(v))
    }

    fn read_u16_escape(&mut self, b: &mut Bits) -> Result<f64, String> {
        let lo = self.read_u8_escape(b)?;
        let hi = self.read_u8_escape(b)?;
        Ok(((js::to_int32(lo) as i64) | ((js::to_int32(hi) as i64) << 8)) as f64)
    }

    fn read_u32_escape(&mut self, b: &mut Bits) -> Result<f64, String> {
        let lo = self.read_u16_escape(b)?;
        let hi = self.read_u16_escape(b)?;
        Ok(lo + hi * 65536.0)
    }

    /// A compressed U8 in a context, the escape case read as an uncompressed U8. Values are whole numbers from 0 up.
    pub fn read_compressed_u8(&mut self, b: &mut Bits, ctx: u64) -> Result<u64, String> {
        if !self.no_compression && is_compressed(ctx) {
            let sym = self.read_symbol(b, ctx)?;
            if sym != 0.0 {
                return Ok((sym - 1.0) as u64);
            }
            let v = self.read_u8_escape(b)? as u64;
            if is_dynamic(ctx) && v + 1 < MAX_SYMBOL {
                self.add_symbol(ctx, v + 1);
            }
            return Ok(v);
        }
        Ok(b.u8()? as u64)
    }

    /// A compressed U16 in a context, the escape case read as an uncompressed U16.
    pub fn read_compressed_u16(&mut self, b: &mut Bits, ctx: u64) -> Result<u64, String> {
        if !self.no_compression && is_compressed(ctx) {
            let sym = self.read_symbol(b, ctx)?;
            if sym != 0.0 {
                return Ok((sym - 1.0) as u64);
            }
            let v = self.read_u16_escape(b)? as u64;
            if is_dynamic(ctx) && v + 1 < MAX_SYMBOL {
                self.add_symbol(ctx, v + 1);
            }
            return Ok(v);
        }
        Ok(b.u16()? as u64)
    }

    /// A compressed U32 in a context, the escape case read as an uncompressed U32.
    pub fn read_compressed_u32(&mut self, b: &mut Bits, ctx: u64) -> Result<u64, String> {
        if !self.no_compression && is_compressed(ctx) {
            let sym = self.read_symbol(b, ctx)?;
            if sym != 0.0 {
                return Ok((sym - 1.0) as u64);
            }
            let v = self.read_u32_escape(b)? as u64;
            if is_dynamic(ctx) && v + 1 < MAX_SYMBOL {
                self.add_symbol(ctx, v + 1);
            }
            return Ok(v);
        }
        Ok(b.u32()? as u64)
    }
}

