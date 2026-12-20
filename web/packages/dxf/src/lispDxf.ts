// The colour and angle maths of the CAD plug-in LISP runtime's DXF view (features/cadplugins/lisp/dxf.ts): AutoCAD's
// index colours (ACI) and their "#rrggbb" forms, the nearest index colour to a colour, arc and ellipse angles.
// Pure: no DOM, no editor. Each routed function runs in dxf.wasm (rust/src/lisp_dxf.rs, ops 170 to 175) once a
// program hands the module over, and in its ...Ts body until then or if the module traps; the values are the same
// to the bit. A bad colour gives null here; the LISP file throws AutoLISP's message for it.
//
// The index table is the public colour chart's values as written in the LISP file (not read's HSV table, which
// differs from it at 32 indices), so it lives here as its own table.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type Rgb = readonly [number, number, number];

const TAU = 2 * Math.PI;

/** AutoCAD's index colours 10 to 249 in ten-entry blocks, one block per hue (as the LISP file has them). */
const HUE_ROWS: readonly string[] = [
  "255 0 0 255 127 127 204 0 0 204 102 102 153 0 0 153 76 76 127 0 0 127 63 63 76 0 0 76 38 38",
  "255 63 0 255 159 127 204 51 0 204 127 102 153 38 0 153 95 76 127 31 0 127 79 63 76 23 0 76 47 38",
  "255 127 0 255 191 127 204 102 0 204 153 102 153 76 0 153 114 76 127 63 0 127 95 63 76 38 0 76 57 38",
  "255 191 0 255 223 127 204 153 0 204 169 102 153 115 0 153 128 76 127 95 0 127 111 63 76 56 0 76 66 38",
  "255 255 0 255 255 127 204 204 0 204 204 102 153 153 0 153 153 76 127 127 0 127 127 63 76 76 0 76 76 38",
  "191 255 0 223 255 127 153 204 0 169 204 102 115 153 0 128 153 76 95 127 0 111 127 63 56 76 0 66 76 38",
  "127 255 0 191 255 127 102 204 0 153 204 102 76 153 0 114 153 76 63 127 0 95 127 63 38 76 0 57 76 38",
  "63 255 0 159 255 127 51 204 0 127 204 102 38 153 0 95 153 76 31 127 0 79 127 63 23 76 0 47 76 38",
  "0 255 0 127 255 127 0 204 0 102 204 102 0 153 0 76 153 76 0 127 0 63 127 63 0 76 0 38 76 38",
  "0 255 63 127 255 159 0 204 51 102 204 127 0 153 38 76 153 95 0 127 31 63 127 79 0 76 23 38 76 47",
  "0 255 127 127 255 191 0 204 102 102 204 153 0 153 76 76 153 114 0 127 63 63 127 95 0 76 38 38 76 57",
  "0 255 191 127 255 223 0 204 153 102 204 169 0 153 115 76 153 128 0 127 95 63 127 111 0 76 56 38 76 66",
  "0 255 255 127 255 255 0 204 204 102 204 204 0 153 153 76 153 153 0 127 127 63 127 127 0 76 76 38 76 76",
  "0 191 255 127 223 255 0 153 204 102 169 204 0 115 153 76 128 153 0 95 127 63 111 127 0 56 76 38 66 76",
  "0 127 255 127 191 255 0 102 204 102 153 204 0 76 153 76 114 153 0 63 127 63 95 127 0 38 76 38 57 76",
  "0 63 255 127 159 255 0 51 204 102 127 204 0 38 153 76 95 153 0 31 127 63 79 127 0 23 76 38 47 76",
  "0 0 255 127 127 255 0 0 204 102 102 204 0 0 153 76 76 153 0 0 127 63 63 127 0 0 76 38 38 76",
  "63 0 255 159 127 255 51 0 204 127 102 204 38 0 153 95 76 153 31 0 127 79 63 127 23 0 76 47 38 76",
  "127 0 255 191 127 255 102 0 204 153 102 204 76 0 153 114 76 153 63 0 127 95 63 127 38 0 76 57 38 76",
  "191 0 255 223 127 255 153 0 204 169 102 204 115 0 153 128 76 153 95 0 127 111 63 127 56 0 76 66 38 76",
  "255 0 255 255 127 255 204 0 204 204 102 204 153 0 153 153 76 153 127 0 127 127 63 127 76 0 76 76 38 76",
  "255 0 191 255 127 223 204 0 153 204 102 169 153 0 115 153 76 128 127 0 95 127 63 111 76 0 56 76 38 66",
  "255 0 127 255 127 191 204 0 102 204 102 153 153 0 76 153 76 114 127 0 63 127 63 95 76 0 38 76 38 57",
  "255 0 63 255 127 159 204 0 51 204 102 127 153 0 38 153 76 95 127 0 31 127 63 79 76 0 23 76 38 47",
];

/** Index 1 to 255; index 7 is black here (white is taken for it on the way in). */
const ACI: Rgb[] = (() => {
  const t: Rgb[] = [];
  t[1] = [255, 0, 0];
  t[2] = [255, 255, 0];
  t[3] = [0, 255, 0];
  t[4] = [0, 255, 255];
  t[5] = [0, 0, 255];
  t[6] = [255, 0, 255];
  t[7] = [0, 0, 0];
  t[8] = [65, 65, 65];
  t[9] = [128, 128, 128];
  HUE_ROWS.forEach((row, k) => {
    const n = row.split(" ").map(Number);
    for (let j = 0; j < 10; j++) t[10 + 10 * k + j] = [n[3 * j] ?? 0, n[3 * j + 1] ?? 0, n[3 * j + 2] ?? 0];
  });
  [51, 80, 105, 130, 190, 255].forEach((g, j) => (t[250 + j] = [g, g, g]));
  return t;
})();

const hex = (c: Rgb): string => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

/** Parses "#rrggbb" or "#rgb" (any case); null for any other text. */
export function parseCssTs(css: string): Rgb | null {
  const m6 = /^#([0-9a-f]{6})$/i.exec(css);
  if (m6) {
    const n = parseInt(m6[1] ?? "0", 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(css);
  if (m3) return [1, 2, 3].map((i) => parseInt((m3[i] ?? "0") + (m3[i] ?? "0"), 16)) as unknown as Rgb;
  return null;
}

/** The colour of an AutoCAD index colour (1 to 255), as "#rrggbb"; null for an index that is not one. */
export function cssOfTs(aci: number): string | null {
  if (!Number.isInteger(aci) || aci < 1 || aci > 255) return null;
  return hex(ACI[aci] as Rgb);
}

/** The index colour nearest to a "#rrggbb" colour (lower case). #ffffff is 7. Null when the text is no colour. */
export function aciOfTs(css: string): number | null {
  const c = parseCssTs(css.toLowerCase());
  if (c === null) return null;
  if (c[0] === 255 && c[1] === 255 && c[2] === 255) return 7;
  let best = 1;
  let bestD = Infinity;
  for (let i = 1; i <= 255; i++) {
    const t = ACI[i] as Rgb;
    const d = (t[0] - c[0]) ** 2 + (t[1] - c[1]) ** 2 + (t[2] - c[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** The index colour exactly equal to a colour, or null when it is none of them (or the text is no colour). */
export function exactAciTs(css: string): number | null {
  const parsed = parseCssTs(css.toLowerCase());
  if (parsed === null) return null;
  const want = hex(parsed);
  if (want === "#ffffff") return 7;
  for (let i = 1; i <= 255; i++) if (hex(ACI[i] as Rgb) === want) return i;
  return null;
}

const radOf = (deg: number): number => (deg * Math.PI) / 180;
const normRad = (r: number): number => ((r % TAU) + TAU) % TAU;

/** The arc's start and end, counter-clockwise from the start (radians). */
export function arcAnglesTs(startDeg: number, sweepDeg: number): { readonly start: number; readonly end: number } {
  const s = radOf(startDeg);
  const sw = radOf(sweepDeg);
  const from = sw < 0 ? s + sw : s;
  const to = sw < 0 ? s : s + sw;
  return { start: normRad(from), end: normRad(to) };
}

/** An ellipse's AutoCAD form: the major axis is the longer radius, and the parameters start from it (a quarter turn back when the y radius is the major one). */
export function ellipseAxesTs(rx: number, ry: number, startDeg: number, sweepDeg: number): {
  readonly major: readonly [number, number];
  readonly ratio: number;
  readonly start: number;
  readonly end: number;
} {
  const full = Math.abs(sweepDeg) >= 360 - 1e-9;
  const wide = rx >= ry;
  const major = wide ? ([rx, 0] as const) : ([0, ry] as const);
  const ratio = wide ? (rx === 0 ? 1 : ry / rx) : ry === 0 ? 1 : rx / ry;
  if (full) return { major, ratio, start: 0, end: TAU };
  const a = radOf(startDeg) + (wide ? 0 : -Math.PI / 2);
  const span = radOf(sweepDeg);
  const from = span < 0 ? a + span : a;
  const to = span < 0 ? a : a + span;
  return { major, ratio, start: normRad(from), end: normRad(to) };
}

// ---- routed functions (dxf.wasm, ops 170 to 175) -------------------------------------------------

/** Parses "#rrggbb" or "#rgb" (any case) (op 170); null for any other text. */
export function parseCss(css: string): Rgb | null {
  const out = wasm.call(170, [css]);
  if (out === NO_WASM) return parseCssTs(css);
  const f = out as Float64Array;
  return f.length === 0 ? null : [f[0] ?? 0, f[1] ?? 0, f[2] ?? 0];
}

/** The colour of an index colour (op 171); null for an index that is not 1 to 255. */
export function cssOf(aci: number): string | null {
  const out = wasm.call(171, [Float64Array.of(aci)]);
  if (out === NO_WASM) return cssOfTs(aci);
  return out === undefined ? null : (out as string);
}

/** The index colour nearest to a colour, lower case (op 172); null when the text is no colour. */
export function aciOf(css: string): number | null {
  const lower = css.toLowerCase();
  const out = wasm.call(172, [lower]);
  if (out === NO_WASM) return aciOfTs(lower);
  return out === undefined ? null : (out as number);
}

/** The index colour exactly equal to a colour (op 173); null when none is, or the text is no colour. */
export function exactAci(css: string): number | null {
  const lower = css.toLowerCase();
  const out = wasm.call(173, [lower]);
  if (out === NO_WASM) return exactAciTs(lower);
  return out === undefined ? null : (out as number);
}

/** The arc's start and end in radians (op 174). */
export function arcAngles(startDeg: number, sweepDeg: number): { readonly start: number; readonly end: number } {
  const out = wasm.call(174, [Float64Array.of(startDeg, sweepDeg)]);
  if (out === NO_WASM) return arcAnglesTs(startDeg, sweepDeg);
  const f = out as Float64Array;
  return { start: f[0] ?? 0, end: f[1] ?? 0 };
}

/** An ellipse's AutoCAD form (op 175): the major axis as [x, y], the ratio, and the start and end parameters. */
export function ellipseAxes(rx: number, ry: number, startDeg: number, sweepDeg: number): {
  readonly major: readonly [number, number];
  readonly ratio: number;
  readonly start: number;
  readonly end: number;
} {
  const out = wasm.call(175, [Float64Array.of(rx, ry, startDeg, sweepDeg)]);
  if (out === NO_WASM) return ellipseAxesTs(rx, ry, startDeg, sweepDeg);
  const f = out as Float64Array;
  return { major: [f[0] ?? 0, f[1] ?? 0], ratio: f[2] ?? 0, start: f[3] ?? 0, end: f[4] ?? 0 };
}
