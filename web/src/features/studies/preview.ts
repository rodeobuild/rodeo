// Paints a study's items (draw.ts) on a canvas, fitted to it: the gallery's thumbnails and the
// editor's live picture. It draws what write.ts would put in the drawing, so the preview is honest.
// Solids are drawn as their plan outlines (their top faces, in their colour).

import type { Pt } from "@rodeo.build/vwx";
import { bounds, type Box, type Item, type Pen } from "@rodeo.build/site/draw";

/** A smooth curve through `points` (a Catmull-Rom spline as beziers), closed or open. */
function smoothPath(g: CanvasRenderingContext2D, points: readonly Pt[], closed: boolean): void {
  const n = points.length;
  const at = (i: number): Pt => (closed ? points[((i % n) + n) % n] : points[Math.max(0, Math.min(n - 1, i))]);
  g.moveTo(points[0].x, points[0].y);
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    g.bezierCurveTo(p1.x + (p2.x - p0.x) / 6, p1.y + (p2.y - p0.y) / 6, p2.x - (p3.x - p1.x) / 6, p2.y - (p3.y - p1.y) / 6, p2.x, p2.y);
  }
  if (closed) g.closePath();
}

function stroke(g: CanvasRenderingContext2D, p: Pen, minWidth: number): void {
  g.strokeStyle = p.color;
  g.globalAlpha = p.opacity ?? 1;
  g.lineWidth = Math.max(minWidth, p.width);
  g.setLineDash(p.dash ? [...p.dash] : []);
  g.stroke();
  g.globalAlpha = 1;
}

/**
 * Paints `items` on `canvas`, fitted inside it with `pad` CSS pixels to spare, over `background`
 * when one is given: fitted to what they draw, or to `box` when one is given. Lines never go thinner
 * than a device pixel, so a small thumbnail still reads.
 */
export function paintItems(canvas: HTMLCanvasElement, items: readonly Item[], opts: { readonly pad?: number; readonly background?: string | null; readonly box?: Box | null } = {}): void {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || canvas.width / dpr;
  const cssH = canvas.clientHeight || canvas.height / dpr;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const g = canvas.getContext("2d");
  if (!g) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, canvas.width, canvas.height);
  if (opts.background) {
    g.fillStyle = opts.background;
    g.fillRect(0, 0, canvas.width, canvas.height);
  }
  // an animation's frames are all fitted to one box, so the picture holds still as its parts move
  const b = opts.box ?? bounds(items);
  if (!b) return;
  const pad = (opts.pad ?? 10) * dpr;
  const w = Math.max(1e-6, b.x1 - b.x0);
  const h = Math.max(1e-6, b.y1 - b.y0);
  const k = Math.min((canvas.width - 2 * pad) / w, (canvas.height - 2 * pad) / h);
  // paper mm, y up, to device pixels, centred
  g.setTransform(k, 0, 0, -k, (canvas.width - w * k) / 2 - b.x0 * k, (canvas.height + h * k) / 2 + b.y0 * k);
  const hairline = 1 / k;
  g.lineJoin = "round";
  g.lineCap = "butt";
  for (const it of items) {
    g.beginPath();
    switch (it.kind) {
      case "line":
        g.moveTo(it.a.x, it.a.y);
        g.lineTo(it.b.x, it.b.y);
        stroke(g, it.pen, hairline);
        break;
      case "strokes":
        for (const [a, b2] of it.segments) {
          g.moveTo(a.x, a.y);
          g.lineTo(b2.x, b2.y);
        }
        stroke(g, { ...it.pen, dash: undefined }, hairline);
        break;
      case "path":
        if (it.smooth && it.points.length > 2) smoothPath(g, it.points, it.closed);
        else {
          it.points.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
          if (it.closed) g.closePath();
        }
        if (it.fill) {
          g.fillStyle = it.fill.color;
          g.globalAlpha = it.fill.opacity ?? 1;
          g.fill();
          g.globalAlpha = 1;
        }
        if (it.pen) stroke(g, it.pen, hairline);
        break;
      case "circle":
        g.ellipse(it.center.x, it.center.y, it.radius, it.radiusY ?? it.radius, 0, 0, 2 * Math.PI);
        if (it.fill) {
          g.fillStyle = it.fill.color;
          g.globalAlpha = it.fill.opacity ?? 1;
          g.fill();
          g.globalAlpha = 1;
        }
        if (it.pen) stroke(g, it.pen, hairline);
        break;
      case "arc": {
        const a0 = (it.start * Math.PI) / 180;
        const a1 = ((it.start + it.sweep) * Math.PI) / 180;
        g.arc(it.center.x, it.center.y, it.radius, a0, a1, it.sweep < 0);
        stroke(g, it.pen, hairline);
        break;
      }
      case "text": {
        g.save();
        g.translate(it.at.x, it.at.y);
        g.rotate(((it.angle ?? 0) * Math.PI) / 180);
        g.scale(1, -1);
        g.font = `${it.bold ? "600 " : ""}${it.size}px Inter, system-ui, sans-serif`;
        g.fillStyle = it.color;
        g.textAlign = it.align === "centre" ? "center" : (it.align ?? "left");
        g.textBaseline = it.valign === "top" ? "top" : it.valign === "middle" ? "middle" : "alphabetic";
        const lines = it.text.split("\n");
        lines.forEach((l, i) => {
          const dy = it.valign === "top" ? i * it.size * 1.3 : it.valign === "middle" ? (i - (lines.length - 1) / 2) * it.size * 1.3 : (i - (lines.length - 1)) * it.size * 1.3;
          g.fillText(l, 0, dy);
        });
        g.restore();
        break;
      }
      case "solid": {
        // in plan: the faces that look up, in the solid's colour
        g.fillStyle = it.color;
        for (const f of it.faces) {
          const [a, b2, c] = f;
          const nz = (b2[0] - a[0]) * (c[1] - a[1]) - (b2[1] - a[1]) * (c[0] - a[0]);
          if (nz <= 0) continue;
          g.beginPath();
          f.forEach((v, i) => (i ? g.lineTo(v[0], v[1]) : g.moveTo(v[0], v[1])));
          g.closePath();
          g.fill();
        }
        break;
      }
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}
