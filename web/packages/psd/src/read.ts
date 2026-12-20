// Reads a Photoshop file (PSD, or PSB the large format) into a PsdDoc: its size, resolution, colour
// mode, layers as a tree, and the merged picture. Follows Adobe's "Photoshop File Formats
// Specification". Pure bytes in, plain data out: no DOM here.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import type { PsdDoc, PsdLayer } from "./types.ts";
import { Reader, LONG_KEYS } from "./bytes.ts";
import { inflate, rowBytesOf, unpackBits, unpredict } from "./packbits.ts";
import { colourCountOf, rawToPlane, toRgba, type ColourMode } from "./color.ts";
import { readLayerInfo, type LayerCtx } from "./layers.ts";
import { guidesOf, slicesOf, type PsdGuide, type PsdSlice } from "./resources.ts";

const MODES: Readonly<Record<number, ColourMode>> = {
  0: "bitmap",
  1: "grayscale",
  2: "indexed",
  3: "rgb",
  4: "cmyk",
  7: "multichannel",
  8: "duotone",
  9: "lab",
};

/** Largest side a PSD (version 1) and a PSB (version 2) may have. */
const MAX_SIDE = { psd: 30000, psb: 300000 };

/** Layers stored in a 16- or 32-bit file's 'Lr16' / 'Lr32' block: a length, then the layer info. */
async function layersFromBlock(payload: Uint8Array, ctx: LayerCtx): Promise<PsdLayer[]> {
  let first: unknown = null;
  try {
    const r = new Reader(payload);
    const n = r.len(ctx.big, "layer info length");
    return await readLayerInfo(r.sub(n, "layer info"), ctx);
  } catch (e) {
    first = e;
  }
  try {
    return await readLayerInfo(new Reader(payload), ctx);
  } catch {
    throw first instanceof Error ? first : new Error("the layers could not be read");
  }
}

/** The merged picture: its planes are one after another (ZIP packs them as one stream). */
async function readComposite(
  r: Reader,
  ctx: { readonly mode: ColourMode; readonly depth: number; readonly channels: number; readonly palette: Uint8Array | null; readonly big: boolean; readonly width: number; readonly height: number },
): Promise<Uint8ClampedArray | null> {
  if (r.left() < 2) return null;
  const comp = r.u16("picture compression");
  const rest = r.take(r.left(), "picture");
  const { width: w, height: h, depth, channels: n } = ctx;
  const rb = rowBytesOf(w, depth);
  const total = rb * h;
  const cc = colourCountOf(ctx.mode, n);
  if (cc > n) throw new Error(`the picture has ${n} channels, not enough for ${ctx.mode}`);
  const planes: Uint8Array[] = [];
  if (comp === 0) {
    if (rest.length < n * total) throw new Error("the merged picture is cut short");
    for (let c = 0; c < n; c++) planes.push(rawToPlane(rest.subarray(c * total, (c + 1) * total), w, h, depth, c >= cc));
  } else if (comp === 1) {
    const cw = ctx.big ? 4 : 2;
    const countsLen = n * h * cw;
    if (rest.length < countsLen) throw new Error("the merged picture is cut short (RLE rows)");
    let p = countsLen;
    for (let c = 0; c < n; c++) {
      const raw = new Uint8Array(total);
      for (let y = 0; y < h; y++) {
        const o = (c * h + y) * cw;
        let count = 0;
        for (let b = 0; b < cw; b++) count = count * 256 + rest[o + b];
        if (p + count > rest.length) throw new Error("the merged picture is cut short (RLE)");
        unpackBits(rest, p, p + count, raw, y * rb, (y + 1) * rb);
        p += count;
      }
      planes.push(rawToPlane(raw, w, h, depth, c >= cc));
    }
  } else if (comp === 2 || comp === 3) {
    const data = await inflate(rest);
    if (data.length < n * total) throw new Error("the merged picture is cut short (ZIP)");
    for (let c = 0; c < n; c++) {
      const raw = comp === 3 ? unpredict(data.slice(c * total, (c + 1) * total), w, h, rb, depth) : data.subarray(c * total, (c + 1) * total);
      planes.push(rawToPlane(raw, w, h, depth, c >= cc));
    }
  } else {
    throw new Error(`picture compression ${comp} is not known`);
  }
  return toRgba(ctx.mode, planes.slice(0, cc), n > cc ? planes[cc] : null, ctx.palette, w, h);
}

/**
 * Reads a PSD or PSB file. Throws an Error with a plain reason when it cannot read the file. The module (psd.wasm, read.rs)
 * reads it once a program hands it the module; the TypeScript (readPsdTs) does it until then, or where the module hands the
 * file over. The same document either way: the pixels come out as Uint8ClampedArray views of the module's bytes.
 */
export async function readPsd(bytes: Uint8Array): Promise<PsdDoc> {
  const out = wasm.call(4, bytes);
  if (out === NO_WASM) return readPsdTs(bytes);
  return docFromWire(out as Record<string, unknown>) as unknown as PsdDoc;
}

/** The module's plain values as a PsdDoc: each byte array (a picture, a layer's pixels, a fill mask) as its clamped view. */
function docFromWire(doc: Record<string, unknown>): Record<string, unknown> {
  const clamp = (x: unknown): unknown => (x instanceof Uint8Array ? new Uint8ClampedArray(x.buffer, x.byteOffset, x.byteLength) : x);
  const layer = (l: Record<string, unknown>): void => {
    l.rgba = clamp(l.rgba);
    if (l.fillMask !== undefined) l.fillMask = clamp(l.fillMask);
    for (const c of l.children as Record<string, unknown>[]) layer(c);
  };
  for (const l of doc.layers as Record<string, unknown>[]) layer(l);
  doc.composite = clamp(doc.composite);
  return doc;
}

/** Reads a PSD or PSB file in TypeScript: the reference reader the module must match to the bit. */
export async function readPsdTs(bytes: Uint8Array): Promise<PsdDoc> {
  const r = new Reader(bytes);
  if (bytes.length < 26 || r.sig("signature") !== "8BPS") throw new Error("not a Photoshop file (no 8BPS header)");
  const version = r.u16("version");
  if (version !== 1 && version !== 2) throw new Error(`Photoshop file version ${version} is not known`);
  const big = version === 2;
  r.skip(6, "header");
  const channels = r.u16("channel count");
  const height = r.u32("height");
  const width = r.u32("width");
  const depth = r.u16("depth");
  const code = r.u16("colour mode");
  const mode = MODES[code];
  if (!mode) throw new Error(`colour mode ${code} is not known`);
  if (channels < 1 || channels > 56) throw new Error(`${channels} channels is not a valid count`);
  const maxSide = big ? MAX_SIDE.psb : MAX_SIDE.psd;
  if (width < 1 || height < 1 || width > maxSide || height > maxSide) {
    throw new Error(`a ${width} × ${height} picture is outside what Photoshop allows`);
  }
  if (depth !== 1 && depth !== 8 && depth !== 16 && depth !== 32) throw new Error(`${depth}-bit pictures can't be read`);

  // colour mode data: the palette of an indexed file
  const cmLen = r.u32("colour mode data length");
  const cm = r.sub(cmLen, "colour mode data");
  const palette = mode === "indexed" && cmLen >= 768 ? cm.take(768, "palette") : null;

  // image resources: the resolution, the guides and the slices are kept
  let ppi = 72;
  let guides: PsdGuide[] = [];
  let slices: PsdSlice[] = [];
  const irLen = r.u32("image resources length");
  const ir = r.sub(irLen, "image resources");
  while (ir.left() >= 12) {
    if (ir.sig("image resource") !== "8BIM") break;
    const id = ir.u16("image resource id");
    ir.pascal(2, "image resource name");
    const size = ir.u32("image resource size");
    const data = ir.take(size, "image resource");
    if (size % 2 === 1 && ir.left() >= 1) ir.skip(1, "padding");
    if (id === 0x0408) guides = guidesOf(data);
    if (id === 0x041a) slices = slicesOf(data).slices;
    if (id === 0x03ed && data.length >= 4) {
      const hRes = ((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0;
      const v = Math.round(hRes / 65536);
      if (v > 0) ppi = v;
    }
  }

  // layer and mask information
  const ctx: LayerCtx = { mode, depth, channels, palette, big, width, height };
  let layers: PsdLayer[] = [];
  const lmLen = r.len(big, "layer and mask length");
  const lm = r.sub(lmLen, "layer and mask information");
  if (lmLen > 0) {
    const infoLen = lm.len(big, "layer info length");
    if (infoLen > 0) layers = await readLayerInfo(lm.sub(infoLen, "layer info"), ctx);
    // the global mask info is optional: some files end the section right after the layers
    if (lm.left() >= 4) {
      const gmLen = lm.u32("global mask length");
      lm.skip(gmLen, "global mask");
    }
    while (lm.left() >= 12) {
      const s = lm.sig("additional information");
      if (s !== "8BIM" && s !== "8B64") break;
      const key = lm.sig("additional information key");
      const n = big && LONG_KEYS.has(key) ? lm.u64("a block length") : lm.u32("a block length");
      if (n > lm.left()) break;
      const data = lm.take(n, "additional information");
      if (layers.length === 0 && (key === "Lr16" || key === "Lr32")) layers = await layersFromBlock(data, ctx);
      const pad = (4 - (n % 4)) % 4;
      if (pad <= lm.left()) lm.skip(pad, "padding");
    }
  }

  const composite = await readComposite(r, { mode, depth, channels, palette, big, width, height });
  return { width, height, ppi, mode, depth, layers, composite, big, guides, slices };
}
