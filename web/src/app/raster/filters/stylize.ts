// Filter › Stylize: Diffuse…, Emboss…, Find Edges, Oil Paint…, Solarize, Tiles…, Trace Contour… and
// Wind…. Each is a look rather than a measured effect: Oil Paint is a Kuwahara filter with a
// lighting pass, Wind draws streaks from the edges, and the others are a few neighbour lookups.

import { background, foreground } from "../colors.ts";
import type { CommandSpec } from "../run.ts";
import type { Raster, Rgb } from "@rodeo.build/raster/types";
import { clamp255, clampInt, hash01, num, pick, flag, lumaAt } from "@rodeo.build/raster/filters/convolve";
import { check, choice, slider } from "./params.ts";

/** Diffuse…: each pixel takes the colour of a random neighbour (Darken/Lighten Only take the darker/brighter of four). */
export const diffuseSpec: CommandSpec = {
  title: "Diffuse",
  params: [choice("mode", "Mode", "Normal", ["Normal", "Darken Only", "Lighten Only", "Anisotropic"])],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const mode = pick(v, "mode");
    const at = (x: number, y: number, k: number): number => {
      const dx = Math.round((hash01(x, y, 10 + 2 * k) * 2 - 1) * 3);
      let dy = Math.round((hash01(x, y, 11 + 2 * k) * 2 - 1) * 3);
      if (mode === "anisotropic") dy = Math.round(dy / 3);
      return (clampInt(y + dy, 0, h - 1) * w + clampInt(x + dx, 0, w - 1)) * 4;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        let from = at(x, y, 0);
        if (mode === "darken-only" || mode === "lighten-only") {
          let best = lumaAt(s, from);
          for (let k = 1; k < 4; k++) {
            const q = at(x, y, k);
            const l = lumaAt(s, q);
            if (mode === "darken-only" ? l < best : l > best) {
              best = l;
              from = q;
            }
          }
        }
        d[p] = s[from];
        d[p + 1] = s[from + 1];
        d[p + 2] = s[from + 2];
        d[p + 3] = s[from + 3];
      }
    }
  },
};

/** Emboss…: a grey relief of the picture's brightness, lit from `angle`. */
export const embossSpec: CommandSpec = {
  title: "Emboss",
  params: [slider("angle", "Angle", -180, 180, 135, "°"), slider("height", "Height", 1, 100, 3, "px"), slider("amount", "Amount", 1, 500, 100, "%")],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const rad = (num(v, "angle") * Math.PI) / 180;
    const ox = Math.round(Math.cos(rad) * num(v, "height"));
    const oy = Math.round(Math.sin(rad) * num(v, "height"));
    const k = num(v, "amount") / 100;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const q = (clampInt(y + oy, 0, h - 1) * w + clampInt(x + ox, 0, w - 1)) * 4;
        const val = clamp255(128 + (lumaAt(s, p) - lumaAt(s, q)) * k);
        d[p] = val;
        d[p + 1] = val;
        d[p + 2] = val;
        d[p + 3] = s[p + 3];
      }
    }
  },
};

/** Find Edges: the Sobel edges of each colour, dark on white (a flat picture is white). */
export function findEdges(src: Raster, dst: Raster): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const xl = clampInt(x - 1, 0, w - 1);
      const xr = clampInt(x + 1, 0, w - 1);
      const yu = clampInt(y - 1, 0, h - 1);
      const yd = clampInt(y + 1, 0, h - 1);
      for (let c = 0; c < 3; c++) {
        const gx = s[(yu * w + xr) * 4 + c] + 2 * s[(y * w + xr) * 4 + c] + s[(yd * w + xr) * 4 + c] - s[(yu * w + xl) * 4 + c] - 2 * s[(y * w + xl) * 4 + c] - s[(yd * w + xl) * 4 + c];
        const gy = s[(yd * w + xl) * 4 + c] + 2 * s[(yd * w + x) * 4 + c] + s[(yd * w + xr) * 4 + c] - s[(yu * w + xl) * 4 + c] - 2 * s[(yu * w + x) * 4 + c] - s[(yu * w + xr) * 4 + c];
        d[p + c] = 255 - Math.min(255, Math.hypot(gx, gy) * 0.5);
      }
      d[p + 3] = s[p + 3];
    }
  }
}

/** Oil Paint…: a Kuwahara smoothing (each pixel takes the calmest of four quadrants round it), with a light from `angle`. */
export const oilPaintSpec: CommandSpec = {
  title: "Oil Paint",
  params: [
    slider("stylization", "Stylization", 0.1, 10, 5, "", 0.1),
    slider("cleanliness", "Cleanliness", 0, 10, 5, "", 0.1),
    slider("scale", "Scale", 0.1, 10, 1, "", 0.1),
    slider("bristle", "Bristle Detail", 0, 10, 5, "", 0.1),
    check("lighting", "Lighting", true),
    slider("angle", "Angle", -180, 180, -60, "°"),
    slider("shine", "Shine", 0, 10, 1, "", 0.1),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const r = Math.min(25, Math.max(1, Math.round(num(v, "stylization") * num(v, "scale") * 1.2)));
    const W = w + 1;
    // integral images: sums of red, green, blue, luma and luma squared, so each quadrant's mean and spread are O(1)
    const plane = W * (h + 1);
    const I = new Float64Array(5 * plane);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const l = lumaAt(s, p);
        const vals = [s[p], s[p + 1], s[p + 2], l, l * l];
        for (let c = 0; c < 5; c++) {
          const o = c * plane;
          I[o + (y + 1) * W + (x + 1)] = vals[c] + I[o + y * W + (x + 1)] + I[o + (y + 1) * W + x] - I[o + y * W + x];
        }
      }
    }
    const rect = (c: number, x0: number, y0: number, x1: number, y1: number): number => {
      const o = c * plane;
      return I[o + (y1 + 1) * W + (x1 + 1)] - I[o + y0 * W + (x1 + 1)] - I[o + (y1 + 1) * W + x0] + I[o + y0 * W + x0];
    };
    const kr = new Float32Array(w * h * 3);
    const quad: [number, number, number, number][] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const xl = clampInt(x - r, 0, w - 1);
        const xr = clampInt(x + r, 0, w - 1);
        const yu = clampInt(y - r, 0, h - 1);
        const yd = clampInt(y + r, 0, h - 1);
        quad.length = 0;
        quad.push([xl, yu, x, y], [x, yu, xr, y], [xl, y, x, yd], [x, y, xr, yd]);
        let bestVar = Infinity;
        let bestI = 0;
        for (let q = 0; q < 4; q++) {
          const [x0, y0, x1, y1] = quad[q];
          const n = (x1 - x0 + 1) * (y1 - y0 + 1);
          const ml = rect(3, x0, y0, x1, y1) / n;
          const vr = rect(4, x0, y0, x1, y1) / n - ml * ml;
          if (vr < bestVar) {
            bestVar = vr;
            bestI = q;
          }
        }
        const [x0, y0, x1, y1] = quad[bestI];
        const n = (x1 - x0 + 1) * (y1 - y0 + 1);
        const o = (y * w + x) * 3;
        kr[o] = rect(0, x0, y0, x1, y1) / n;
        kr[o + 1] = rect(1, x0, y0, x1, y1) / n;
        kr[o + 2] = rect(2, x0, y0, x1, y1) / n;
      }
    }
    const shine = num(v, "shine");
    const lit = flag(v, "lighting");
    const rad = (num(v, "angle") * Math.PI) / 180;
    const elev = Math.PI / 4;
    const lx = Math.cos(rad) * Math.cos(elev);
    const ly = Math.sin(rad) * Math.cos(elev);
    const lz = Math.sin(elev);
    const lumK = (x: number, y: number): number => {
      const q = (clampInt(y, 0, h - 1) * w + clampInt(x, 0, w - 1)) * 3;
      return 0.299 * kr[q] + 0.587 * kr[q + 1] + 0.114 * kr[q + 2];
    };
    const clean = num(v, "cleanliness") / 10;
    const bristle = num(v, "bristle");
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 3;
        const p = (y * w + x) * 4;
        let R = kr[o];
        let G = kr[o + 1];
        let B = kr[o + 2];
        if (clean > 0) {
          let br = 0;
          let bg = 0;
          let bb = 0;
          for (let j = -1; j <= 1; j++) {
            for (let i = -1; i <= 1; i++) {
              const q = (clampInt(y + j, 0, h - 1) * w + clampInt(x + i, 0, w - 1)) * 3;
              br += kr[q];
              bg += kr[q + 1];
              bb += kr[q + 2];
            }
          }
          const f = clean * 0.5;
          R = R + (br / 9 - R) * f;
          G = G + (bg / 9 - G) * f;
          B = B + (bb / 9 - B) * f;
        }
        let shade = 1;
        if (lit && shine > 0) {
          const gx = lumK(x + 1, y) - lumK(x - 1, y);
          const gy = lumK(x, y + 1) - lumK(x, y - 1);
          const nl = Math.hypot(gx * 0.5, gy * 0.5, 1);
          const dot = (-gx * 0.5 * lx - gy * 0.5 * ly + lz) / nl;
          shade = 1 + (shine / 10) * 0.6 * (dot / lz - 1);
        }
        const grain = (hash01(x, y, 97) - 0.5) * bristle * 1.5;
        d[p] = clamp255(R * shade + grain);
        d[p + 1] = clamp255(G * shade + grain);
        d[p + 2] = clamp255(B * shade + grain);
        d[p + 3] = s[p + 3];
      }
    }
  },
};

/** Solarize: each colour above half brightness is inverted. */
export function solarize(src: Raster, dst: Raster): void {
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    for (let c = 0; c < 3; c++) d[i + c] = s[i + c] > 127 ? 255 - s[i + c] : s[i + c];
    d[i + 3] = s[i + 3];
  }
}

/** Tiles…: the picture cut into tiles, each shifted a little at random; the gaps get the fill. */
export const tilesSpec: CommandSpec = {
  title: "Tiles",
  params: [
    slider("tiles", "Number Of Tiles", 1, 99, 10),
    slider("offset", "Maximum Offset", 1, 99, 10, "%"),
    choice("fill", "Fill Empty Area With", "Background Color", ["Background Color", "Foreground Color", "Inverse Image", "Unaltered Image"]),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const n = Math.round(num(v, "tiles"));
    const tw = w / n;
    const th = h / n;
    const maxOff = num(v, "offset") / 100;
    const fill = pick(v, "fill");
    const bg: Rgb = background();
    const fg: Rgb = foreground();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const tx = Math.floor(x / tw);
        const ty = Math.floor(y / th);
        const ox = Math.round((hash01(tx, ty, 61) * 2 - 1) * maxOff * tw);
        const oy = Math.round((hash01(tx, ty, 62) * 2 - 1) * maxOff * th);
        const sx = x - ox;
        const sy = y - oy;
        const p = (y * w + x) * 4;
        if (sx >= 0 && sy >= 0 && sx < w && sy < h) {
          const q = (sy * w + sx) * 4;
          d[p] = s[q];
          d[p + 1] = s[q + 1];
          d[p + 2] = s[q + 2];
          d[p + 3] = s[q + 3];
          continue;
        }
        if (fill === "foreground-color") {
          d[p] = fg.r;
          d[p + 1] = fg.g;
          d[p + 2] = fg.b;
        } else if (fill === "background-color") {
          d[p] = bg.r;
          d[p + 1] = bg.g;
          d[p + 2] = bg.b;
        } else if (fill === "inverse-image") {
          d[p] = 255 - s[p];
          d[p + 1] = 255 - s[p + 1];
          d[p + 2] = 255 - s[p + 2];
        } else {
          d[p] = s[p];
          d[p + 1] = s[p + 1];
          d[p + 2] = s[p + 2];
        }
        d[p + 3] = 255;
      }
    }
  },
};

/** Trace Contour…: black lines where the brightness crosses Level, within the Edge Lower and Upper range. */
export const traceContourSpec: CommandSpec = {
  title: "Trace Contour",
  params: [slider("level", "Level", 0, 255, 128), slider("lower", "Edge Lower", 0, 255, 0), slider("upper", "Edge Upper", 0, 255, 255)],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const level = num(v, "level");
    const lo = num(v, "lower");
    const hi = num(v, "upper");
    const above = (x: number, y: number): boolean => lumaAt(s, (clampInt(y, 0, h - 1) * w + clampInt(x, 0, w - 1)) * 4) >= level;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const L = lumaAt(s, p);
        const crosses = above(x, y) !== above(x + 1, y) || above(x, y) !== above(x, y + 1);
        const inRange = L >= lo && L <= hi;
        const val = crosses && inRange ? 0 : 255;
        d[p] = val;
        d[p + 1] = val;
        d[p + 2] = val;
        d[p + 3] = s[p + 3];
      }
    }
  },
};

/** Wind…: short streaks run out from each edge, to the left or right, as wind would smear it. */
export const windSpec: CommandSpec = {
  title: "Wind",
  params: [choice("method", "Method", "Wind", ["Wind", "Blast", "Stagger"]), choice("direction", "Direction", "From the Right", ["From the Right", "From the Left"])],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    d.set(s);
    const method = pick(v, "method");
    const reach = method === "blast" ? 16 : method === "stagger" ? 4 : 8;
    const thresh = method === "blast" ? 40 : 24;
    const blend = method === "blast" ? 1 : 0.6;
    const dir = pick(v, "direction") === "from-the-left" ? 1 : -1;
    for (let y = 0; y < h; y++) {
      for (let x = 1; x < w; x++) {
        const p = (y * w + x) * 4;
        const q = (y * w + x - 1) * 4;
        const edge = Math.abs(lumaAt(s, p) - lumaAt(s, q));
        if (edge < thresh) continue;
        if (method === "stagger" && hash01(x, y, 71) < 0.5) continue;
        // the streak starts at the edge and runs in the wind's direction
        for (let k = 1; k <= reach; k++) {
          const xx = x + dir * k;
          if (xx < 0 || xx >= w) break;
          const t = (y * w + xx) * 4;
          const fade = blend * (1 - k / (reach + 1));
          for (let c = 0; c < 3; c++) d[t + c] = s[t + c] + (s[p + c] - s[t + c]) * fade;
        }
      }
    }
  },
};
