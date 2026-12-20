//! read.ts for the reader: a Photoshop file (PSD, or PSB the large format) read into its size, resolution, colour mode,
//! layers as a tree, and the merged picture, as readPsd returns it. Errors are the TypeScript's messages; a ZIP stream
//! that will not inflate hands the file to the TypeScript, which throws the engine's own message.

use crate::color::{colour_count_of, raw_to_plane, to_rgba, Mode};
use crate::layers::{read_layer_info, Ctx};
use crate::packbits::{inflate, row_bytes_of, unpack_bits, unpredict};
use crate::reader::{long_key, Rd};
use crate::resources::{guides_of, slices_of};
use rodeo_format::{js, Obj, Value};

const MAX_SIDE_PSD: f64 = 30000.0;
const MAX_SIDE_PSB: f64 = 300000.0;

fn mode_of_code(code: u16) -> Option<Mode> {
    Some(match code {
        0 => Mode::Bitmap,
        1 => Mode::Grayscale,
        2 => Mode::Indexed,
        3 => Mode::Rgb,
        4 => Mode::Cmyk,
        7 => Mode::Multichannel,
        8 => Mode::Duotone,
        9 => Mode::Lab,
        _ => return None,
    })
}

/// layersFromBlock: layers in a 16- or 32-bit file's 'Lr16' / 'Lr32' block: a length, then the layer info; when that
/// fails, the block read as the layer info itself. The first failure is the one reported.
fn layers_from_block(payload: &[u8], ctx: &Ctx) -> Result<Vec<Value>, String> {
    let first = (|| -> Result<Vec<Value>, String> {
        let mut r = Rd::new(payload);
        let n = r.len(ctx.big, "layer info length")?;
        let mut sub = r.sub(n, "layer info")?;
        read_layer_info(&mut sub, ctx)
    })();
    match first {
        Ok(v) => Ok(v),
        Err(e1) => match read_layer_info(&mut Rd::new(payload), ctx) {
            Ok(v) => Ok(v),
            Err(_) => Err(e1),
        },
    }
}

/// readComposite: the merged picture (its planes one after another; ZIP packs them as one stream), or None when the file
/// left it out.
fn read_composite(r: &mut Rd, ctx: &Ctx) -> Result<Option<Vec<u8>>, String> {
    if r.left() < 2.0 {
        return Ok(None);
    }
    let comp = r.u16("picture compression")?;
    let rest = r.take(r.left(), "picture")?;
    let (w, h, depth, n) = (ctx.width, ctx.height, ctx.depth, ctx.channels);
    let rb = row_bytes_of(w, depth);
    let total = rb * h;
    let cc = colour_count_of(ctx.mode, n);
    if cc > n {
        return Err(format!("the picture has {n} channels, not enough for {}", ctx.mode.name()));
    }
    let mut planes: Vec<Vec<u8>> = Vec::new();
    match comp {
        0 => {
            if (rest.len() as f64) < (n * total) as f64 {
                return Err("the merged picture is cut short".into());
            }
            for c in 0..n {
                planes.push(raw_to_plane(&rest[c * total..(c + 1) * total], w, h, depth, c >= cc));
            }
        }
        1 => {
            let cw = if ctx.big { 4 } else { 2 };
            let counts_len = n * h * cw;
            if (rest.len() as f64) < counts_len as f64 {
                return Err("the merged picture is cut short (RLE rows)".into());
            }
            let mut p: u64 = counts_len as u64;
            for c in 0..n {
                let mut raw = vec![0u8; total];
                for y in 0..h {
                    let o = (c * h + y) * cw;
                    let mut count: u64 = 0;
                    for b in 0..cw {
                        count = count * 256 + rest[o + b] as u64;
                    }
                    if p + count > rest.len() as u64 {
                        return Err("the merged picture is cut short (RLE)".into());
                    }
                    unpack_bits(rest, p as usize, (p + count) as usize, &mut raw, y * rb, (y + 1) * rb);
                    p += count;
                }
                planes.push(raw_to_plane(&raw, w, h, depth, c >= cc));
            }
        }
        2 | 3 => {
            let data = inflate(rest)?;
            if (data.len() as f64) < (n * total) as f64 {
                return Err("the merged picture is cut short (ZIP)".into());
            }
            for c in 0..n {
                let slice = data[c * total..(c + 1) * total].to_vec();
                let raw = if comp == 3 { unpredict(slice, w, h, rb, depth) } else { slice };
                planes.push(raw_to_plane(&raw, w, h, depth, c >= cc));
            }
        }
        _ => return Err(format!("picture compression {comp} is not known")),
    }
    let alpha = if n > cc { Some(planes[cc].as_slice()) } else { None };
    Ok(Some(to_rgba(ctx.mode, &planes[..cc], alpha, ctx.palette.as_deref(), w, h)))
}

/// readPsd: the file as the TypeScript's PsdDoc value (the same keys in the same order).
pub fn read_psd(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() < 26 {
        return Err("not a Photoshop file (no 8BPS header)".into());
    }
    let mut r = Rd::new(bytes);
    if r.sig("signature")? != "8BPS" {
        return Err("not a Photoshop file (no 8BPS header)".into());
    }
    let version = r.u16("version")?;
    if version != 1 && version != 2 {
        return Err(format!("Photoshop file version {version} is not known"));
    }
    let big = version == 2;
    r.skip(6.0, "header")?;
    let channels = r.u16("channel count")? as usize;
    let height = r.u32("height")? as usize;
    let width = r.u32("width")? as usize;
    let depth = r.u16("depth")? as usize;
    let code = r.u16("colour mode")?;
    let mode = match mode_of_code(code) {
        Some(m) => m,
        None => return Err(format!("colour mode {code} is not known")),
    };
    if channels < 1 || channels > 56 {
        return Err(format!("{channels} channels is not a valid count"));
    }
    let max_side = if big { MAX_SIDE_PSB } else { MAX_SIDE_PSD };
    if width < 1 || height < 1 || width as f64 > max_side || height as f64 > max_side {
        return Err(format!("a {width} × {height} picture is outside what Photoshop allows"));
    }
    if depth != 1 && depth != 8 && depth != 16 && depth != 32 {
        return Err(format!("{depth}-bit pictures can't be read"));
    }

    // colour mode data: the palette of an indexed file
    let cm_len = r.u32("colour mode data length")? as f64;
    let mut cm = r.sub(cm_len, "colour mode data")?;
    let palette = if mode == Mode::Indexed && cm_len >= 768.0 { Some(cm.take(768.0, "palette")?.to_vec()) } else { None };

    // image resources: the resolution, the guides and the slices are kept
    let mut ppi = 72.0f64;
    let mut guides = Value::Arr(Vec::new());
    let mut slices = Value::Arr(Vec::new());
    let ir_len = r.u32("image resources length")? as f64;
    let mut ir = r.sub(ir_len, "image resources")?;
    while ir.left() >= 12.0 {
        if ir.sig("image resource")? != "8BIM" {
            break;
        }
        let id = ir.u16("image resource id")?;
        ir.pascal(2, "image resource name")?;
        let size = ir.u32("image resource size")?;
        let data = ir.take(size as f64, "image resource")?;
        if size % 2 == 1 && ir.left() >= 1.0 {
            ir.skip(1.0, "padding")?;
        }
        if id == 0x0408 {
            guides = guides_of(data);
        }
        if id == 0x041a {
            slices = slices_of(data);
        }
        if id == 0x03ed && data.len() >= 4 {
            let h_res = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
            let v = js::round(h_res as f64 / 65536.0);
            if v > 0.0 {
                ppi = v;
            }
        }
    }

    // layer and mask information
    let ctx = Ctx { mode, depth, channels, palette: palette.clone(), big, width, height };
    let mut layers: Vec<Value> = Vec::new();
    let lm_len = r.len(big, "layer and mask length")?;
    let mut lm = r.sub(lm_len, "layer and mask information")?;
    if lm_len > 0.0 {
        let info_len = lm.len(big, "layer info length")?;
        if info_len > 0.0 {
            layers = read_layer_info(&mut lm.sub(info_len, "layer info")?, &ctx)?;
        }
        // the global mask info is optional: some files end the section right after the layers
        if lm.left() >= 4.0 {
            let gm_len = lm.u32("global mask length")?;
            lm.skip(gm_len as f64, "global mask")?;
        }
        while lm.left() >= 12.0 {
            let s = lm.sig("additional information")?;
            if s != "8BIM" && s != "8B64" {
                break;
            }
            let key = lm.sig("additional information key")?;
            let n = if big && long_key(&key) { lm.u64("a block length")? } else { lm.u32("a block length")? as f64 };
            if n > lm.left() {
                break;
            }
            let data = lm.take(n, "additional information")?;
            if layers.is_empty() && (key == "Lr16" || key == "Lr32") {
                layers = layers_from_block(data, &ctx)?;
            }
            let pad = (4.0 - (n % 4.0)) % 4.0;
            if pad <= lm.left() {
                lm.skip(pad, "padding")?;
            }
        }
    }

    let composite = read_composite(&mut r, &ctx)?;
    Ok(Obj::new()
        .set("width", width as f64)
        .set("height", height as f64)
        .set("ppi", ppi)
        .set("mode", mode.name())
        .set("depth", depth as f64)
        .set("layers", Value::Arr(layers))
        .set("composite", composite.map(Value::Bytes).unwrap_or(Value::Null))
        .set("big", big)
        .set("guides", guides)
        .set("slices", slices)
        .into())
}
