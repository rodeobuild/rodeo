// Check-only: main's picture.ts (the plan and solids SVG), frozen from web/src/features/building/picture.ts at
// 8a81afc33, with the editor's material lookup replaced by the check's table (`mats`). The check compares
// building.wasm and pictureSvgTs with it. Never imported by the app.
// Pictures of what a builder made, as SVG text, for looking at a building object without the editor:
// its plan as the drawing would show it, and its solids seen from a corner, the front or the side.
// The solids are painted back to front, faces turned away left out, so a face wound the wrong way
// shows as a hole. Pure.

import type { Face, PlanItem } from "./kit.ts";

// Check-only stand-ins for the editor's materials.ts: the check fills `mats` with each part's colour and opacity.
type Built = { solids: { material: string; faces: Face[] }[] };
export const mats = new Map<string, { color: string; opacity?: number }>();
function materialOf(label: string): { color: string; opacity?: number } {
  return mats.get(label) ?? { color: "#b9b9b4" };
}

const esc = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = (v: number): string => String(Math.round(v * 100) / 100);

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const grow = (b: Box, x: number, y: number): void => {
  b.x0 = Math.min(b.x0, x);
  b.y0 = Math.min(b.y0, y);
  b.x1 = Math.max(b.x1, x);
  b.y1 = Math.max(b.y1, y);
};
const empty = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

function frame(body: string, b: Box, width: number, title: string): string {
  if (!Number.isFinite(b.x0)) return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="80"><text x="10" y="40" font-family="sans-serif">${esc(title)}: nothing drawn</text></svg>`;
  const pad = Math.max(b.x1 - b.x0, b.y1 - b.y0, 1) * 0.06;
  const [w, h] = [b.x1 - b.x0 + 2 * pad, b.y1 - b.y0 + 2 * pad];
  const height = Math.max(60, Math.round((width * h) / w));
  const label = Math.max(w, h) * 0.022;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${n(b.x0 - pad)} ${n(b.y0 - pad)} ${n(w)} ${n(h)}">`,
    `<rect x="${n(b.x0 - pad)}" y="${n(b.y0 - pad)}" width="${n(w)}" height="${n(h)}" fill="#ffffff"/>`,
    body,
    `<text x="${n(b.x0 - pad * 0.8)}" y="${n(b.y0 - pad * 0.3)}" font-family="sans-serif" font-size="${n(label)}" fill="#888">${esc(title)}</text>`,
    "</svg>",
  ].join("\n");
}

/** The plan drawing as SVG, y up as the drawing has it. */
export function planSvg(plan: readonly PlanItem[], title = "Plan", width = 900): string {
  const b = empty();
  const out: string[] = [];
  // a hairline that still shows whatever the size: a share of the drawing's extent, found after a first pass
  const items: ((hair: number) => string)[] = [];
  for (const p of plan) {
    const stroke = p.pen === null ? "none" : (p.pen ?? "#000000");
    const fill = p.fill ? p.fill : "none";
    const opacity = p.fill ? ` fill-opacity="${p.opacity ?? 1}"` : "";
    const sw = (hair: number): string => n(hair * ((p.weight ?? 0.18) / 0.18));
    const s = p.shape;
    if (s.kind === "line") {
      grow(b, s.a.x, -s.a.y);
      grow(b, s.b.x, -s.b.y);
      items.push((hair) => `<line x1="${n(s.a.x)}" y1="${n(-s.a.y)}" x2="${n(s.b.x)}" y2="${n(-s.b.y)}" stroke="${stroke}" stroke-width="${sw(hair)}"/>`);
    } else if (s.kind === "polygon") {
      for (const q of s.points) grow(b, q.x, -q.y);
      const d = s.points.map((q, i) => `${i ? "L" : "M"}${n(q.x)} ${n(-q.y)}`).join(" ") + (s.closed ? " Z" : "");
      items.push((hair) => `<path d="${d}" stroke="${stroke}" stroke-width="${sw(hair)}" fill="${s.closed ? fill : "none"}"${opacity}/>`);
    } else if (s.kind === "polyline") {
      for (const q of s.points) grow(b, q.x, -q.y);
      const hidden = new Set(s.hidden ?? []);
      const d = s.points.map((q, i) => `${i && !hidden.has(i - 1) ? "L" : "M"}${n(q.x)} ${n(-q.y)}`).join(" ");
      items.push((hair) => `<path d="${d}" stroke="${stroke}" stroke-width="${sw(hair)}" fill="none"/>`);
    } else if (s.kind === "arc") {
      const r = s.radius;
      grow(b, s.center.x - r, -s.center.y - r);
      grow(b, s.center.x + r, -s.center.y + r);
      if (Math.abs(s.sweepAngle) >= 360) {
        items.push((hair) => `<circle cx="${n(s.center.x)}" cy="${n(-s.center.y)}" r="${n(r)}" stroke="${stroke}" stroke-width="${sw(hair)}" fill="${fill}"${opacity}/>`);
      } else {
        const at = (deg: number): string => `${n(s.center.x + r * Math.cos((deg * Math.PI) / 180))} ${n(-s.center.y - r * Math.sin((deg * Math.PI) / 180))}`;
        const d = `M${at(s.startAngle)} A${n(r)} ${n(r)} 0 ${Math.abs(s.sweepAngle) > 180 ? 1 : 0} ${s.sweepAngle > 0 ? 0 : 1} ${at(s.startAngle + s.sweepAngle)}`;
        items.push((hair) => `<path d="${d}" stroke="${stroke}" stroke-width="${sw(hair)}" fill="none"/>`);
      }
    } else if (s.kind === "text") {
      const w = s.text.length * s.height * 0.6;
      grow(b, s.at.x - w / 2, -s.at.y - s.height);
      grow(b, s.at.x + w / 2, -s.at.y + s.height);
      const anchor = s.hAlign === 1 ? "start" : s.hAlign === 3 ? "end" : "middle";
      const turn = s.angle ? ` transform="rotate(${n(-s.angle)} ${n(s.at.x)} ${n(-s.at.y)})"` : "";
      items.push(() => `<text x="${n(s.at.x)}" y="${n(-s.at.y + s.height * 0.35)}" font-family="sans-serif" font-size="${n(s.height)}" text-anchor="${anchor}" fill="${p.pen ?? "#000000"}"${turn}>${esc(s.text)}</text>`);
    }
  }
  const hair = Number.isFinite(b.x0) ? Math.max(b.x1 - b.x0, b.y1 - b.y0, 1) / 600 : 1;
  for (const item of items) out.push(item(hair));
  return frame(out.join("\n"), b, width, title);
}

export type ViewName = "corner" | "back" | "front" | "side" | "top";
const VIEWS: Readonly<Record<ViewName, { az: number; el: number; label: string }>> = {
  corner: { az: -60, el: 28, label: "From the front right, above" },
  back: { az: 125, el: 28, label: "From the back left, above" },
  front: { az: -90, el: 0, label: "Front (looking along +y)" },
  side: { az: 0, el: 0, label: "Right side (looking along -x)" },
  top: { az: -90, el: 89.9, label: "Top" },
};

function shade(hex: string, k: number): string {
  const v = parseInt(hex.slice(1, 7), 16);
  const c = (x: number): number => Math.max(0, Math.min(255, Math.round(x * k)));
  return `rgb(${c((v >> 16) & 255)},${c((v >> 8) & 255)},${c(v & 255)})`;
}

/** The solids seen from `view`, as SVG. */
export function solidsSvg(built: Pick<Built, "solids">, view: ViewName = "corner", width = 900): string {
  const { az, el, label } = VIEWS[view];
  const [a, e] = [(az * Math.PI) / 180, (el * Math.PI) / 180];
  // toward the eye, to its right, and up the picture
  const d = [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
  const r = [-Math.sin(a), Math.cos(a), 0];
  const u = [-Math.sin(e) * Math.cos(a), -Math.sin(e) * Math.sin(a), Math.cos(e)];
  const light = [0.35, -0.5, 0.8];
  const dot = (p: readonly number[], q: readonly number[]): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const drawn: { depth: number; svg: string }[] = [];
  const b = empty();
  for (const part of built.solids) {
    const m = materialOf(part.material);
    const clear = (m.opacity ?? 1) < 1;
    for (const f of part.faces as readonly Face[]) {
      const corners: number[][] = [];
      for (let i = 0; i + 2 < f.length; i += 3) corners.push([f[i], f[i + 1], f[i + 2]]);
      if (corners.length < 3) continue;
      // Newell's normal: sound for any flat polygon
      const normal = [0, 0, 0];
      corners.forEach((p, i) => {
        const q = corners[(i + 1) % corners.length];
        normal[0] += (p[1] - q[1]) * (p[2] + q[2]);
        normal[1] += (p[2] - q[2]) * (p[0] + q[0]);
        normal[2] += (p[0] - q[0]) * (p[1] + q[1]);
      });
      const len = Math.hypot(normal[0], normal[1], normal[2]);
      if (len < 1e-9) continue;
      const unit = normal.map((v) => v / len);
      if (!clear && dot(unit, d) <= 1e-6) continue;
      const pts = corners.map((p) => [dot(p, r), -dot(p, u)]);
      for (const [x, y] of pts) grow(b, x, y);
      const k = 0.55 + 0.45 * Math.max(0, dot(unit, light) / Math.hypot(...light));
      drawn.push({
        depth: corners.reduce((sum, p) => sum + dot(p, d), 0) / corners.length,
        svg: `<path d="${pts.map(([x, y], i) => `${i ? "L" : "M"}${n(x)} ${n(y)}`).join(" ")} Z" fill="${shade(m.color, k)}" fill-opacity="${m.opacity ?? 1}" stroke="#2b2b2b" stroke-width="HAIR" stroke-linejoin="round"/>`,
      });
    }
  }
  drawn.sort((p, q) => p.depth - q.depth);
  const hair = Number.isFinite(b.x0) ? Math.max(b.x1 - b.x0, b.y1 - b.y0, 1) / 900 : 1;
  return frame(drawn.map((x) => x.svg.replace("HAIR", n(hair))).join("\n"), b, width, label);
}
