// Writes one SVG per figure (guides on, landmarks marked with their names) into the folder named by
// FIGURE_OUT, for a review sheet: `FIGURE_OUT=<dir> npx tsx src/app/raster/figure/sheet.check.ts`
// from web/. Skipped when FIGURE_OUT is not set.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SOLE, figureGeometry, type FigureGeometry } from "@rodeo.build/raster/figure/geometry";
import { figureMapping, landmarkPixels, toPixels } from "./render.ts";
import type { FigureBody, FigurePose, FigureView } from "@rodeo.build/raster/figure/types";

const dir = process.env.FIGURE_OUT;
if (!dir) {
  console.log("FIGURE_OUT is not set: no sheet written");
  process.exit(0);
}
mkdirSync(dir, { recursive: true });

const W = 600;
const H = 1400;
const HEIGHT_PCT = 92;

const combos: [FigureView, FigurePose, FigureBody][] = [];
for (const view of ["front", "back"] as const)
  for (const pose of ["standing", "walking"] as const) for (const body of ["woman", "man"] as const) combos.push([view, pose, body]);
for (const body of ["woman", "man"] as const) combos.push(["side", "standing", body]);

function svgFor(geo: FigureGeometry, lm: Record<string, { x: number; y: number }>, title: string): string {
  const m = figureMapping(W, H, HEIGHT_PCT);
  const line = Math.max(2, (SOLE * m.scale) / 500);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  out.push(`<text x="10" y="24" font-family="Helvetica" font-size="18" fill="#888">${title}</text>`);
  for (const p of geo.paths) {
    if (p.points.length < 2) continue;
    const pts = p.points.map((q) => toPixels(m, q));
    const d = pts.map((q, i) => `${i ? "L" : "M"}${q.x.toFixed(2)} ${q.y.toFixed(2)}`).join(" ") + (p.closed ? " Z" : "");
    const guide = p.kind === "guide";
    out.push(
      `<path d="${d}" fill="none" stroke="${guide ? "#555" : "#111"}" stroke-opacity="${guide ? 0.45 : 1}" stroke-width="${guide ? Math.max(1, line * 0.6) : line}" stroke-linecap="round" stroke-linejoin="round"${guide ? ` stroke-dasharray="${line * 4} ${line * 3}"` : ""}/>`,
    );
  }
  for (const [name, p] of Object.entries(landmarkPixels(lm, m))) {
    out.push(`<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="3" fill="#e00"/>`);
    out.push(`<text x="${(p.x + 5).toFixed(2)}" y="${(p.y - 3).toFixed(2)}" font-family="Helvetica" font-size="9" fill="#e00">${name}</text>`);
  }
  out.push("</svg>");
  return out.join("\n");
}

for (const [view, pose, body] of combos) {
  const geo = figureGeometry(view, pose, body, true);
  const name = `${view}-${pose}-${body}`;
  writeFileSync(join(dir, `${name}.svg`), svgFor(geo, geo.landmarks, name));
  console.log(`wrote ${name}.svg`);
}
