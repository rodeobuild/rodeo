// ICC profiles of an ICCBased colour space, read for the colours they give: an RGB profile (three
// components) through its colourants (rXYZ, gXYZ, bXYZ, which are D50) and its tone curves (rTRC, gTRC,
// bTRC), and a gray profile through its gray tone curve (kTRC). The colours are converted to sRGB:
// linearised by the curves, taken to XYZ, adapted from D50 to D65 (Bradford) and encoded as sRGB. A
// profile named sRGB is taken as it is. Only the matrix/TRC kinds are read, not the A2B and B2A tables,
// so a CMYK or a LUT-based profile is left to the caller. Nothing here throws: a profile that doesn't
// parse gives null.

/** A profile's colour in sRGB: each component 0 to 1 in, three 0 to 1 out. */
export interface IccColor {
  rgb(r: number, g: number, b: number): [number, number, number];
}

export type Curve = (x: number) => number;

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** sRGB's transfer function: linear light (0 to 1) to the encoded value. */
export const srgbEncode = (l: number): number => (l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055);

/** XYZ (D65) to linear sRGB, the sRGB matrix. */
const SRGB_FROM_XYZ = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
];
/** Bradford chromatic adaptation from D50 (the profile connection space) to D65. */
const BRADFORD_D50_TO_D65 = [
  [0.9555766, -0.0230393, 0.0631636],
  [-0.0282895, 1.0099416, 0.0210077],
  [0.0122982, -0.020483, 1.3299098],
];

function mul3(a: readonly (readonly number[])[], b: readonly (readonly number[])[]): number[][] {
  return a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
}

/** A tone curve from a `para` (parametric, types 0 to 4) or `curv` (sampled or a gamma) tag's bytes. */
function curveOf(b: Uint8Array, off: number, len: number): Curve {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const type = String.fromCharCode(...b.subarray(off, off + 4));
  if (type === "curv") {
    const n = v.getUint32(off + 8);
    if (n === 0) return (x) => x;
    if (n === 1) {
      const gamma = v.getUint16(off + 12) / 256;
      return (x) => Math.pow(clamp01(x), gamma);
    }
    const table = Array.from({ length: n }, (_, i) => v.getUint16(off + 12 + 2 * i) / 65535);
    return (x) => {
      const pos = clamp01(x) * (n - 1);
      const i = Math.min(n - 2, Math.floor(pos));
      const f = pos - i;
      return table[i] * (1 - f) + table[i + 1] * f;
    };
  }
  if (type === "para" && len >= 12) {
    const fn = v.getUint16(off + 8);
    const count = [1, 3, 4, 5, 7][fn];
    if (count === undefined) throw new Error("an unknown parametric curve");
    const p = Array.from({ length: 7 }, (_, i) => (i < count ? v.getInt32(off + 12 + 4 * i) / 65536 : 0));
    const [g, a, bb, c, d, e, f] = p;
    const pw = (x: number): number => Math.pow(Math.max(0, x), g);
    switch (fn) {
      case 0:
        return (x) => pw(clamp01(x));
      case 1:
        return (x) => (x >= -bb / a ? pw(a * x + bb) : 0);
      case 2:
        return (x) => (x >= -bb / a ? pw(a * x + bb) + c : c);
      case 3:
        return (x) => (x >= d ? pw(a * x + bb) : c * x);
      default:
        return (x) => (x >= d ? pw(a * x + bb) + e : c * x + f);
    }
  }
  throw new Error("a tone curve of an unknown kind");
}

/** The tags of a profile by their four-letter names: offset and length. */
function tagsOf(b: Uint8Array): Map<string, { off: number; len: number }> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = v.getUint32(128);
  const tags = new Map<string, { off: number; len: number }>();
  for (let i = 0; i < count; i++) {
    const rec = 132 + 12 * i;
    tags.set(String.fromCharCode(...b.subarray(rec, rec + 4)), { off: v.getUint32(rec + 4), len: v.getUint32(rec + 8) });
  }
  return tags;
}

/**
 * The sRGB colour of a profile's colours, or null when the profile is one this doesn't read. An RGB
 * profile takes three components; a gray one takes one, which comes back as the gray of its sRGB value.
 */
export function iccColor(b: Uint8Array): IccColor | null {
  try {
    const space = String.fromCharCode(...b.subarray(16, 20));
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const tags = tagsOf(b);
    const tag = (sig: string): { off: number; len: number } => {
      const t = tags.get(sig);
      if (!t) throw new Error(`no ${sig} tag`);
      return t;
    };
    // a profile named sRGB is sRGB: its colours are the ones it is given
    const desc = tags.get("desc");
    if (desc && String.fromCharCode(...b.subarray(desc.off + 12, desc.off + 12 + Math.max(0, v.getUint32(desc.off + 8) - 1))).includes("sRGB")) {
      return space === "RGB " ? { rgb: (r, g, bl) => [r, g, bl] } : null;
    }
    if (space === "GRAY") {
      const k = tag("kTRC");
      const curve = curveOf(b, k.off, k.len);
      return {
        rgb: (r) => {
          const y = srgbEncode(clamp01(curve(r)));
          return [y, y, y];
        },
      };
    }
    if (space !== "RGB ") return null;
    // the colourants are XYZ values (s15Fixed16), one column per primary
    const xyz = (sig: string): number[] => {
      const t = tag(sig);
      return [0, 1, 2].map((i) => v.getInt32(t.off + 8 + 4 * i) / 65536);
    };
    const r = xyz("rXYZ");
    const g = xyz("gXYZ");
    const bl = xyz("bXYZ");
    const curves = ["rTRC", "gTRC", "bTRC"].map((s) => {
      const t = tag(s);
      return curveOf(b, t.off, t.len);
    });
    const toSrgb = mul3(SRGB_FROM_XYZ, BRADFORD_D50_TO_D65);
    const primaries = [
      [r[0], g[0], bl[0]],
      [r[1], g[1], bl[1]],
      [r[2], g[2], bl[2]],
    ];
    const m = mul3(toSrgb, primaries);
    return {
      rgb: (x, y, z) => {
        const lin = [curves[0](x), curves[1](y), curves[2](z)].map(clamp01);
        return [0, 1, 2].map((i) => srgbEncode(clamp01(m[i][0] * lin[0] + m[i][1] * lin[1] + m[i][2] * lin[2]))) as [number, number, number];
      },
    };
  } catch {
    return null;
  }
}

// ---- CMYK profiles, through the A2B0 table to Lab ---------------------------------------------

/** A CMYK profile's colour in sRGB: four components 0 to 1 in, three 0 to 1 out. */
export interface IccCmykColor {
  rgb(c: number, m: number, y: number, k: number): [number, number, number];
}

/** Lab (D50, the profile connection space) to sRGB: the D50 white, Bradford to D65, then sRGB's matrix and curve. */
export function labToSrgb(l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const inv = (t: number): number => (t > 6 / 29 ? t * t * t : (3 * 36) / 841 * (t - 4 / 29));
  const xyz = [0.9642 * inv(fx), inv(fy), 0.8249 * inv(fz)];
  const m = mul3(SRGB_FROM_XYZ, BRADFORD_D50_TO_D65);
  return [0, 1, 2].map((i) => srgbEncode(clamp01(m[i][0] * xyz[0] + m[i][1] * xyz[1] + m[i][2] * xyz[2]))) as [number, number, number];
}

/** Bradford's cone response matrix, and its inverse: XYZ to cone responses and back. */
const BRADFORD = [
  [0.8951, 0.2664, -0.1614],
  [-0.7502, 1.7135, 0.0367],
  [0.0389, -0.0685, 1.0296],
];
const BRADFORD_INVERSE = [
  [0.9869929, -0.1470543, 0.1599627],
  [0.4323053, 0.5183603, 0.0492912],
  [-0.0085287, 0.0400428, 0.9684867],
];
/** D65, the white sRGB is referenced to, as XYZ with Y 1. */
const D65_WHITE = [0.95047, 1, 1.08883];

/**
 * Lab to sRGB through a Lab space's own white point (its WhitePoint, as XYZ with Y 1): the colour's XYZ is taken
 * against that white, adapted to D65 by Bradford, then sRGB's matrix and curve. A white point of D65 leaves the
 * colour as it is; l is 0 to 100, a and b as the space's Range gives them.
 */
export function labToSrgbFrom(white: readonly number[], l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const inv = (t: number): number => (t > 6 / 29 ? t * t * t : (3 * 36) / 841 * (t - 4 / 29));
  const xyz = [white[0] * inv(fx), white[1] * inv(fy), white[2] * inv(fz)];
  // the Bradford matrix that takes this white to D65: cone responses scaled by the ratio of the two whites' responses
  const src = BRADFORD.map((row) => row[0] * white[0] + row[1] * white[1] + row[2] * white[2]);
  const dst = BRADFORD.map((row) => row[0] * D65_WHITE[0] + row[1] * D65_WHITE[1] + row[2] * D65_WHITE[2]);
  const scaled = BRADFORD.map((row, i) => row.map((v) => v * (dst[i] / src[i])));
  const adapt = mul3(BRADFORD_INVERSE, scaled);
  const m = mul3(SRGB_FROM_XYZ, adapt);
  return [0, 1, 2].map((i) => srgbEncode(clamp01(m[i][0] * xyz[0] + m[i][1] * xyz[1] + m[i][2] * xyz[2]))) as [number, number, number];
}

/**
 * A CMYK profile's colour through its A2B1 table (relative colorimetric, the intent a PDF's default
 * rendering intent names; A2B0 when the profile has no A2B1), a lut8 (`mft1`) or lut16 (`mft2`) with four
 * inputs, three outputs and a Lab connection space: input curves, the multilinear grid (its first input
 * varies slowest), output curves, then Lab to sRGB. Null for a profile with another table or connection
 * space, or one that doesn't parse. Nothing here throws. With the perceptual table (A2B0) a black is 16
 * levels off poppler's (lcms gives poppler's black through A2B1).
 */
export function iccCmykColor(b: Uint8Array): IccCmykColor | null {
  try {
    if (String.fromCharCode(...b.subarray(16, 20)) !== "CMYK" || String.fromCharCode(...b.subarray(20, 24)) !== "Lab ") return null;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const tags = tagsOf(b);
    const tag = tags.get("A2B1") ?? tags.get("A2B0");
    if (!tag) return null;
    const o = tag.off;
    const type = String.fromCharCode(...b.subarray(o, o + 4));
    if (type !== "mft1" && type !== "mft2") return null;
    const inCh = b[o + 8];
    const outCh = b[o + 9];
    const grid = b[o + 10];
    if (inCh !== 4 || outCh !== 3 || !(grid >= 2)) return null;
    // a lut16 has its own table lengths, and 16-bit samples; a lut8 has 256 samples a table
    const wide = type === "mft2";
    const nIn = wide ? v.getUint16(o + 48) : 256;
    const nOut = wide ? v.getUint16(o + 50) : 256;
    const width = wide ? 2 : 1;
    const sample = (p: number): number => (wide ? v.getUint16(p) / 65535 : b[p] / 255);
    const curve = (start: number, n: number): ((x: number) => number) => {
      if (n < 2) throw new Error("a table with one entry");
      return (x) => {
        const pos = clamp01(x) * (n - 1);
        const i = Math.min(n - 2, Math.floor(pos));
        const f = pos - i;
        return sample(start + i * width) * (1 - f) + sample(start + (i + 1) * width) * f;
      };
    };
    const inStart = o + (wide ? 52 : 48);
    const inCurves = [0, 1, 2, 3].map((ch) => curve(inStart + ch * nIn * width, nIn));
    const clutStart = inStart + 4 * nIn * width;
    const points = grid ** 4 * outCh;
    const outStart = clutStart + points * width;
    const outCurves = [0, 1, 2].map((ch) => curve(outStart + ch * nOut * width, nOut));
    if (outStart + 3 * nOut * width > b.length) return null;
    const strides = [grid ** 3 * outCh, grid ** 2 * outCh, grid * outCh, outCh];
    return {
      rgb: (c, m, y, k) => {
        // a NaN component has no place in the table: DataView reads NaN as offset 0 (the profile's first bytes), so it
        // gives NaN here, as the lut8 reads of undefined already do (the module does the same)
        if (Number.isNaN(c) || Number.isNaN(m) || Number.isNaN(y) || Number.isNaN(k)) return [NaN, NaN, NaN];
        const x = [c, m, y, k].map((t, ch) => inCurves[ch](t));
        const pos = x.map((t) => clamp01(t) * (grid - 1));
        const lo = pos.map((p) => Math.min(grid - 2, Math.floor(p)));
        const frac = pos.map((p, i) => p - lo[i]);
        const out = [0, 0, 0];
        for (let corner = 0; corner < 16; corner++) {
          let weight = 1;
          let index = 0;
          for (let d = 0; d < 4; d++) {
            const up = (corner >> d) & 1;
            weight *= up ? frac[d] : 1 - frac[d];
            index += (lo[d] + up) * strides[d];
          }
          if (weight === 0) continue;
          for (let ch = 0; ch < 3; ch++) out[ch] += weight * sample(clutStart + (index + ch) * width);
        }
        // the output curves give the encoded Lab, which is decoded to L*, a* and b*
        const enc = out.map((t, ch) => outCurves[ch](t));
        const lab = wide
          ? [(enc[0] * 65535 * 100) / 65280, enc[1] * 65535 / 256 - 128, enc[2] * 65535 / 256 - 128]
          : [enc[0] * 100, enc[1] * 255 - 128, enc[2] * 255 - 128];
        return labToSrgb(lab[0], lab[1], lab[2]);
      },
    };
  } catch {
    return null;
  }
}
