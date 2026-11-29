// A study's items (draw.ts) as an SVG picture: an animation's frames as vector files
// (animateWindow.ts), and what the checks write out so a study can be looked at without the editor
// (studies.shots.ts). It draws what preview.ts paints.

import { bounds, type Box, type Fill, type Item, type Pen } from "./draw.ts";

const esc = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const n = (v: number): string => (Math.round(v * 1000) / 1000).toString();

function strokeOf(p: Pen | undefined): string {
  if (!p) return ' stroke="none"';
  return ` stroke="${p.color}" stroke-width="${n(p.width)}"${p.opacity !== undefined && p.opacity < 1 ? ` stroke-opacity="${n(p.opacity)}"` : ""}${p.dash ? ` stroke-dasharray="${p.dash.map(n).join(" ")}"` : ""} stroke-linejoin="round"`;
}

function fillOf(f: Fill | undefined): string {
  if (!f) return ' fill="none"';
  return ` fill="${f.color}"${f.opacity !== undefined && f.opacity < 1 ? ` fill-opacity="${n(f.opacity)}"` : ""}`;
}

/** A smooth curve through points as SVG path data (the spline preview.ts draws). */
function smoothData(points: readonly { x: number; y: number }[], closed: boolean): string {
  const m = points.length;
  const at = (i: number): { x: number; y: number } => (closed ? points[((i % m) + m) % m] : points[Math.max(0, Math.min(m - 1, i))]);
  let d = `M${n(points[0].x)} ${n(-points[0].y)}`;
  const last = closed ? m : m - 1;
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    d += `C${n(p1.x + (p2.x - p0.x) / 6)} ${n(-(p1.y + (p2.y - p0.y) / 6))} ${n(p2.x - (p3.x - p1.x) / 6)} ${n(-(p2.y - (p3.y - p1.y) / 6))} ${n(p2.x)} ${n(-p2.y)}`;
  }
  return closed ? `${d}Z` : d;
}

/** `items` as an SVG document `pixelsPerMm` pixels to the paper millimetre, on `background`, framed on what they draw or on `box`. */
export function svgOf(items: readonly Item[], pixelsPerMm = 6, background = "#ffffff", pad = 6, box?: Box | null): string {
  const b = box ?? bounds(items) ?? { x0: 0, y0: 0, x1: 10, y1: 10 };
  const w = b.x1 - b.x0 + 2 * pad;
  const h = b.y1 - b.y0 + 2 * pad;
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${n(w * pixelsPerMm)}" height="${n(h * pixelsPerMm)}" viewBox="${n(b.x0 - pad)} ${n(-b.y1 - pad)} ${n(w)} ${n(h)}" font-family="Inter, Helvetica, Arial, sans-serif">`, `<rect x="${n(b.x0 - pad)}" y="${n(-b.y1 - pad)}" width="${n(w)}" height="${n(h)}" fill="${background}"/>`];
  for (const it of items) {
    switch (it.kind) {
      case "line":
        out.push(`<line x1="${n(it.a.x)}" y1="${n(-it.a.y)}" x2="${n(it.b.x)}" y2="${n(-it.b.y)}"${strokeOf(it.pen)}/>`);
        break;
      case "strokes":
        out.push(`<path d="${it.segments.map(([a, c]) => `M${n(a.x)} ${n(-a.y)}L${n(c.x)} ${n(-c.y)}`).join("")}" fill="none"${strokeOf({ ...it.pen, dash: undefined })}/>`);
        break;
      case "path": {
        const d = it.smooth && it.points.length > 2 ? smoothData(it.points, it.closed) : `M${it.points.map((p) => `${n(p.x)} ${n(-p.y)}`).join("L")}${it.closed ? "Z" : ""}`;
        out.push(`<path d="${d}"${fillOf(it.fill)}${strokeOf(it.pen)}/>`);
        break;
      }
      case "circle":
        out.push(`<ellipse cx="${n(it.center.x)}" cy="${n(-it.center.y)}" rx="${n(it.radius)}" ry="${n(it.radiusY ?? it.radius)}"${fillOf(it.fill)}${strokeOf(it.pen)}/>`);
        break;
      case "arc": {
        const a0 = (it.start * Math.PI) / 180;
        const a1 = ((it.start + it.sweep) * Math.PI) / 180;
        const x0 = it.center.x + it.radius * Math.cos(a0);
        const y0 = it.center.y + it.radius * Math.sin(a0);
        const x1 = it.center.x + it.radius * Math.cos(a1);
        const y1 = it.center.y + it.radius * Math.sin(a1);
        if (Math.abs(it.sweep) >= 360) out.push(`<circle cx="${n(it.center.x)}" cy="${n(-it.center.y)}" r="${n(it.radius)}" fill="none"${strokeOf(it.pen)}/>`);
        else out.push(`<path d="M${n(x0)} ${n(-y0)}A${n(it.radius)} ${n(it.radius)} 0 ${Math.abs(it.sweep) > 180 ? 1 : 0} ${it.sweep > 0 ? 0 : 1} ${n(x1)} ${n(-y1)}" fill="none"${strokeOf(it.pen)}/>`);
        break;
      }
      case "text": {
        const anchor = it.align === "centre" ? "middle" : it.align === "right" ? "end" : "start";
        const lines = it.text.split("\n");
        lines.forEach((l, i) => {
          const dy = it.valign === "top" ? it.size * 0.8 + i * it.size * 1.3 : it.valign === "middle" ? it.size * 0.35 + (i - (lines.length - 1) / 2) * it.size * 1.3 : (i - (lines.length - 1)) * it.size * 1.3;
          out.push(`<text transform="translate(${n(it.at.x)} ${n(-it.at.y)}) rotate(${n(-(it.angle ?? 0))})" y="${n(dy)}" font-size="${n(it.size)}" text-anchor="${anchor}" fill="${it.color}"${it.bold ? ' font-weight="600"' : ""}>${esc(l)}</text>`);
        });
        break;
      }
      case "solid":
        for (const f of it.faces) {
          const [a, b2, c] = f;
          if ((b2[0] - a[0]) * (c[1] - a[1]) - (b2[1] - a[1]) * (c[0] - a[0]) <= 0) continue;
          out.push(`<path d="M${f.map((v) => `${n(v[0])} ${n(-v[1])}`).join("L")}Z" fill="${it.color}"/>`);
        }
        break;
    }
  }
  out.push("</svg>");
  return out.join("\n");
}
