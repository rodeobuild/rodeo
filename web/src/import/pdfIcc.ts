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

type Curve = (x: number) => number;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** sRGB's transfer function: linear light (0 to 1) to the encoded value. */
const srgbEncode = (l: number): number => (l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055);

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
