// The screen preview of an EPS file (EPSF 3.0 %%BeginPreview), drawn from the page's own content
// operators. A layout program that shows the file before it runs the PostScript shows this bitmap,
// so it is the page as Rodeo draws it, greyed: paths are filled and stroked as the content says,
// colours are mixed onto white for their opacity, and text is greeked (each run is a bar of its
// size, as many programs show text in a small preview). Clipping and pictures are approximated: a
// clip is ignored, and a picture is a light grey box. The bitmap is 8 bits a pixel, one grey sample
// a pixel, rows top down.

import type { DrawnPage } from "@rodeo.build/pdf/write";
import { onWhite, stateAlpha, tokens, type Token } from "@rodeo.build/pdf/pageOps";

/** A preview bitmap: its size in pixels and one grey sample (0 black, 255 white) a pixel. */
export interface Preview {
  readonly width: number;
  readonly height: number;
  readonly grey: Uint8Array;
}

/** The longer side of a preview, in pixels. */
export const PREVIEW_SIDE = 200;

type Matrix = readonly [number, number, number, number, number, number];
type Pt = readonly [number, number];

/** a x b: apply b first, then a (PDF's cm order). */
function mul(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

function apply(m: Matrix, x: number, y: number): Pt {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** The page's content drawn as a grey preview no larger than PREVIEW_SIDE on its longer side. */
export function pagePreview(page: DrawnPage): Preview {
  const pw = Math.max(1, page.width);
  const ph = Math.max(1, page.height);
  const scale = PREVIEW_SIDE / Math.max(pw, ph);
  const width = Math.max(1, Math.round(pw * scale));
  const height = Math.max(1, Math.round(ph * scale));
  const grey = new Uint8Array(width * height).fill(255);
  // PDF space (points, y up) to pixels (y down)
  const toPx: Matrix = [scale, 0, 0, -scale, 0, ph * scale];

  let ctm: Matrix = toPx;
  const stack: { ctm: Matrix; fill: number[]; stroke: number[]; fillAlpha: number; strokeAlpha: number; lineWidth: number; size: number; hscale: number; tm: Matrix | null }[] = [];
  let fill = [0, 0, 0];
  let stroke = [0, 0, 0];
  let fillAlpha = 1;
  let strokeAlpha = 1;
  let lineWidth = 1;
  let size = 12;
  let hscale = 100;
  let tm: Matrix | null = null;
  let tx = 0;
  let subpaths: Pt[][] = [];
  let cur: Pt[] | null = null;
  const args: Token[] = [];
  const nums = (): number[] => args.filter((t): t is Extract<Token, { kind: "num" }> => t.kind === "num").map((t) => t.v);
  const shade = (rgb: number[], alpha: number): number => {
    const [r, g, b] = onWhite(rgb.length === 3 ? rgb : [0, 0, 0], alpha);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };

  const flatten = (p0: Pt, p1: Pt, p2: Pt, p3: Pt): Pt[] => {
    const out: Pt[] = [];
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      const u = 1 - t;
      out.push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
      ]);
    }
    return out;
  };

  /** Pixels covered by the polygons: nonzero winding, or even-odd when `evenOdd`. */
  const fillPolys = (polys: Pt[][], evenOdd: boolean, grey8: number): void => {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const poly of polys) for (const [, y] of poly) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!Number.isFinite(minY)) return;
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(height - 1, Math.ceil(maxY));
    for (let py = y0; py <= y1; py++) {
      const cy = py + 0.5;
      const xs: [number, number][] = [];
      for (const poly of polys) {
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const b = poly[(i + 1) % poly.length];
          if ((a[1] <= cy && b[1] > cy) || (b[1] <= cy && a[1] > cy)) {
            const x = a[0] + ((cy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
            xs.push([x, b[1] > a[1] ? 1 : -1]);
          }
        }
      }
      xs.sort((p, q) => p[0] - q[0]);
      let wind = 0;
      for (let k = 0; k < xs.length - 1; k++) {
        wind += xs[k][1];
        const inside = evenOdd ? k % 2 === 0 : wind !== 0;
        if (!inside) continue;
        const from = Math.max(0, Math.ceil(xs[k][0] - 0.5));
        const to = Math.min(width - 1, Math.floor(xs[k + 1][0] - 0.5));
        for (let px = from; px <= to; px++) grey[py * width + px] = grey8;
      }
    }
  };

  const transform = (polys: Pt[][]): Pt[][] => polys.map((poly) => poly.map(([x, y]) => apply(ctm, x, y)));

  /** The stroke as a thin quad per segment, at least a pixel wide. */
  const strokePolys = (paths: Pt[][]): Pt[][] => {
    const half = Math.max(0.5, (lineWidth * Math.abs(ctm[0])) / 2);
    const quads: Pt[][] = [];
    for (const poly of paths) {
      for (let i = 0; i + 1 < poly.length; i++) {
        const [ax, ay] = poly[i];
        const [bx, by] = poly[i + 1];
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len === 0) continue;
        const nx = (-dy / len) * half;
        const ny = (dx / len) * half;
        quads.push([
          [ax + nx, ay + ny],
          [bx + nx, by + ny],
          [bx - nx, by - ny],
          [ax - nx, ay - ny],
        ]);
      }
    }
    return quads;
  };

  // the shade is 0 to 1 (a content stream's colour operands), the bitmap 0 to 255
  const greyOf = (rgb: number[], alpha: number): number => Math.round(shade(rgb, alpha) * 255);

  const paintFill = (evenOdd: boolean): void => {
    fillPolys(transform(subpaths), evenOdd, greyOf(fill, fillAlpha));
  };
  const paintStroke = (): void => {
    fillPolys(strokePolys(transform(subpaths)), false, greyOf(stroke, strokeAlpha));
  };

  for (const t of tokens(page.content)) {
    if (t.kind !== "op") {
      args.push(t);
      continue;
    }
    const a = nums();
    switch (t.v) {
      case "q":
        stack.push({ ctm, fill: [...fill], stroke: [...stroke], fillAlpha, strokeAlpha, lineWidth, size, hscale, tm });
        break;
      case "Q": {
        const s = stack.pop();
        if (s) {
          ctm = s.ctm;
          fill = s.fill;
          stroke = s.stroke;
          fillAlpha = s.fillAlpha;
          strokeAlpha = s.strokeAlpha;
          lineWidth = s.lineWidth;
          size = s.size;
          hscale = s.hscale;
          tm = s.tm;
        }
        break;
      }
      case "cm":
        if (a.length === 6) ctm = mul([a[0], a[1], a[2], a[3], a[4], a[5]], ctm);
        break;
      case "w":
        lineWidth = a[0] ?? 1;
        break;
      case "rg":
        fill = a.slice(0, 3);
        break;
      case "RG":
        stroke = a.slice(0, 3);
        break;
      case "gs": {
        const name = args.find((x) => x.kind === "name");
        const al = stateAlpha(name && name.kind === "name" ? page.states.get(name.v) : undefined);
        fillAlpha = al.fill;
        strokeAlpha = al.stroke;
        break;
      }
      case "m":
        if (a.length >= 2) {
          cur = [[a[0], a[1]]];
          subpaths.push(cur);
        }
        break;
      case "l":
        if (cur && a.length >= 2) cur.push([a[0], a[1]]);
        break;
      case "c":
        if (cur && a.length >= 6) {
          const p0 = cur[cur.length - 1] ?? [0, 0];
          cur.push(...flatten(p0, [a[0], a[1]], [a[2], a[3]], [a[4], a[5]]));
        }
        break;
      case "h":
        if (cur && cur.length > 0) cur.push(cur[0]);
        break;
      case "re":
        if (a.length >= 4) {
          const [x, y, w, h] = a;
          cur = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
          subpaths.push(cur);
        }
        break;
      case "n":
        subpaths = [];
        cur = null;
        break;
      case "S":
        paintStroke();
        subpaths = [];
        cur = null;
        break;
      case "f":
      case "F":
        paintFill(false);
        subpaths = [];
        cur = null;
        break;
      case "f*":
        paintFill(true);
        subpaths = [];
        cur = null;
        break;
      case "B":
        paintFill(false);
        paintStroke();
        subpaths = [];
        cur = null;
        break;
      case "B*":
        paintFill(true);
        paintStroke();
        subpaths = [];
        cur = null;
        break;
      case "W":
      case "W*":
        // clipping is not drawn; the path is painted by the operator that follows
        break;
      case "BT":
        tm = null;
        tx = 0;
        break;
      case "Tf":
        size = a[0] ?? size;
        break;
      case "Tz":
        hscale = a[0] ?? 100;
        break;
      case "Tm":
        if (a.length === 6) tm = [a[0], a[1], a[2], a[3], a[4], a[5]];
        tx = 0;
        break;
      case "Tj": {
        // greeked: a bar a little under the text's size, as wide as its characters (about half an em each)
        const s = args.find((x) => x.kind === "str");
        if (!s || s.kind !== "str") break;
        const chars = Math.max(0, s.raw.length - 2);
        const m: Matrix = mul(tm ?? [1, 0, 0, 1, 0, 0], ctm);
        const w = chars * size * 0.5 * (hscale / 100);
        const h = size * 0.6;
        const [x0, y0] = apply(m, tx, 0);
        const box: Pt[][] = [
          [
            [x0, y0],
            [x0 + w * Math.hypot(m[0], m[1]), y0],
            [x0 + w * Math.hypot(m[0], m[1]), y0 - h * Math.hypot(m[2], m[3])],
            [x0, y0 - h * Math.hypot(m[2], m[3])],
          ],
        ];
        fillPolys(box, false, greyOf(fill, fillAlpha));
        tx += w;
        break;
      }
      case "Do": {
        // a picture is a light grey box over its unit square
        const box: Pt[][] = [
          [
            apply(ctm, 0, 0),
            apply(ctm, 1, 0),
            apply(ctm, 1, 1),
            apply(ctm, 0, 1),
          ],
        ];
        fillPolys(box, false, 220);
        break;
      }
      default:
        break;
    }
    args.length = 0;
  }
  return { width, height, grey };
}

/** Hex digits on each preview line: 64 samples, so each line (its "% " and digits) stays under the 255 characters DSC allows. */
const HEX_PER_LINE = 128;

/**
 * The preview as EPSI text: `%%BeginPreview: width height 8 lines`, then the samples as hex in lines
 * of "% " and 128 digits (the rows run on from one line to the next, as Adobe's EPSI does, so a line
 * never passes the 255 characters DSC allows), then `%%EndPreview`. `lines` counts those hex lines.
 */
export function epsiPreview(p: Preview): string[] {
  let hex = "";
  for (let i = 0; i < p.grey.length; i++) hex += p.grey[i].toString(16).padStart(2, "0");
  const lines: string[] = [];
  for (let at = 0; at < hex.length; at += HEX_PER_LINE) lines.push(`% ${hex.slice(at, at + HEX_PER_LINE)}`);
  return [`%%BeginPreview: ${p.width} ${p.height} 8 ${lines.length}`, ...lines, "%%EndPreview"];
}
