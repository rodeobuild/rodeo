// Check-only: main's draw.ts and kit.ts maths (main 8a81afc33), frozen here so drawKitWasm.check.ts can compare the
// routed functions with the code as it was before the module. Pure functions only; nothing in the editor imports this.

import type { Pt } from "@rodeo.build/vwx";
import type { Box, Item } from "./draw.ts";

const pt = (x: number, y: number): Pt => ({ x, y });

function polar(c: Pt, r: number, deg: number): Pt {
  const t = (deg * Math.PI) / 180;
  return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) };
}

export function arcPointsMain(center: Pt, radius: number, start: number, sweep: number, step = 4): Pt[] {
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / step) + 1);
  return Array.from({ length: n }, (_, i) => polar(center, radius, start + (sweep * i) / (n - 1)));
}

export function textWidthMain(str: string, size: number): number {
  return str.length * size * 0.56;
}

export function boundsMain(items: readonly Item[]): Box | null {
  let b: Box | null = null;
  const add = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (!b) b = { x0: x, y0: y, x1: x, y1: y };
    else {
      b.x0 = Math.min(b.x0, x);
      b.y0 = Math.min(b.y0, y);
      b.x1 = Math.max(b.x1, x);
      b.y1 = Math.max(b.y1, y);
    }
  };
  for (const it of items) {
    switch (it.kind) {
      case "line":
        add(it.a.x, it.a.y);
        add(it.b.x, it.b.y);
        break;
      case "path":
        for (const p of it.points) add(p.x, p.y);
        break;
      case "strokes":
        for (const [a, c] of it.segments) {
          add(a.x, a.y);
          add(c.x, c.y);
        }
        break;
      case "circle": {
        const ry = it.radiusY ?? it.radius;
        add(it.center.x - it.radius, it.center.y - ry);
        add(it.center.x + it.radius, it.center.y + ry);
        break;
      }
      case "arc":
        for (const p of arcPointsMain(it.center, it.radius, it.start, it.sweep, 10)) add(p.x, p.y);
        break;
      case "text": {
        const lines = it.text.split("\n");
        const w = Math.max(...lines.map((l) => textWidthMain(l, it.size)));
        const hgt = it.size * 1.3 * lines.length;
        const dx = it.align === "centre" ? -w / 2 : it.align === "right" ? -w : 0;
        const dy = it.valign === "top" ? -hgt : it.valign === "middle" ? -hgt / 2 : 0;
        const t = ((it.angle ?? 0) * Math.PI) / 180;
        for (const [x, y] of [[dx, dy], [dx + w, dy], [dx + w, dy + hgt], [dx, dy + hgt]]) add(it.at.x + x * Math.cos(t) - y * Math.sin(t), it.at.y + x * Math.sin(t) + y * Math.cos(t));
        break;
      }
      case "solid":
        for (const f of it.faces) for (const [x, y] of f) add(x, y);
        break;
    }
  }
  return b;
}

export function sectorMain(c: Pt, r0: number, r1: number, start: number, sweep: number): Pt[] {
  return [...arcPointsMain(c, r1, start, sweep, 3), ...arcPointsMain(c, r0, start + sweep, -sweep, 3)];
}

/** moonDisc's limb and terminator, as main builds them inline (24 steps). */
export function moonLimbMain(c: Pt, r: number, k: number, side: number, n: number): Pt[] {
  const limb = Array.from({ length: n + 1 }, (_, i) => {
    const t = -Math.PI / 2 + (Math.PI * i) / n;
    return pt(c.x + side * r * Math.cos(t), c.y + r * Math.sin(t));
  });
  const terminator = Array.from({ length: n - 1 }, (_, i) => {
    const t = Math.PI / 2 - (Math.PI * (i + 1)) / n;
    return pt(c.x + side * k * r * Math.cos(t), c.y + r * Math.sin(t));
  });
  return [...limb, ...terminator];
}

/** sunDisc's twelve rays' ends (inner, outer) as main draws them. */
export function sunRaysMain(c: Pt, r: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < 12; i++) out.push(polar(c, r * 1.3, i * 30), polar(c, r * 1.75, i * 30));
  return out;
}
