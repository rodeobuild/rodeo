// Check-only: main's groundSection.ts geometry (the water table's line and mark, the tree, the building and its foundation,
// the scale bar and the depth ticks as build() drew them), frozen here so groundSectionWasm.check.ts can compare the routed
// geometry with the code as it was before the module. Nothing in the editor imports this.

import type { Pt } from "@rodeo.build/vwx";
import { pt } from "../draw.ts";
import { surfaceAt } from "../groundSection.ts";
import type { SectionInput } from "./groundSection.ts";

export interface SectionMain {
  water: Pt[];
  waterMark: { triangle: Pt[]; label: Pt };
  tree: { trunk: number[]; crown: { centre: Pt; radius: number }; roots: [Pt, Pt][] } | null;
  building: { outline: number[]; toe: Pt; blocks: { tag: number; r: number[] }[] } | null;
  bar: { yb: number; tick: number; line: [Pt, Pt]; ticks: [Pt, Pt][] };
  depth: { axis: [Pt, Pt]; ticks: { metres: number; seg: [Pt, Pt]; label: Pt }[] };
}

export function sectionMain(s: SectionInput): SectionMain {
  const g = s.geo;
  const k = s.k;
  const Wm = g.width;
  const waterAtMain = (x: number): number => g.relief / 2 + 0.3 * (surfaceAt(g, x) - g.relief / 2) - s.waterTable;
  const showWater = s.waterTable > 0 && s.waterTable < s.total;
  const xs = Array.from({ length: 60 }, (_, i) => (Wm * i) / 59);
  const water = showWater ? xs.map((x) => pt(x * k, waterAtMain(x) * k)) : [];
  const tx = Wm / 3;
  const cx = tx * k;
  const yw = waterAtMain(tx) * k;
  const r = Math.max(1.2, s.text * 0.7);
  const waterMark = { triangle: [pt(cx - r, yw), pt(cx + r, yw), pt(cx, yw - r * 1.4)], label: pt(cx, yw + r + s.small * 0.4) };
  const xc = Wm / 2;
  const gl = surfaceAt(g, xc);
  const bw = Math.min(9, 0.3 * Wm);
  const bx0 = xc - bw / 2;
  const bx1 = xc + bw / 2;
  const tx2 = 0.2 * Wm;
  const hasBuilding = s.building !== "none";
  let tree: SectionMain["tree"] = null;
  if (s.tree && Wm >= 8 && Wm <= 150 && (!hasBuilding || tx2 + 2.7 < bx0)) {
    const gt = surfaceAt(g, tx2);
    tree = {
      trunk: [(tx2 - 0.175) * k, gt * k, (tx2 + 0.175) * k, (gt + 3) * k],
      crown: { centre: pt(tx2 * k, (gt + 3 + 2.2) * k), radius: 2.2 * k },
      roots: [-1, -0.5, 0.5, 1].map((dx): [Pt, Pt] => [pt(tx2 * k, gt * k), pt((tx2 + dx) * k, (gt - 1.2) * k)]),
    };
  }
  let building: SectionMain["building"] = null;
  if (hasBuilding) {
    const fd = s.foundDepth;
    const blocks: { tag: number; r: number[] }[] = [];
    if (s.building === "pad") {
      for (const x of [bx0, bx1]) blocks.push({ tag: 1, r: [(x - 0.6) * k, (gl - fd) * k, (x + 0.6) * k, gl * k] });
    } else if (s.building === "basement") {
      blocks.push({ tag: 1, r: [bx0 * k, (gl - fd) * k, bx1 * k, gl * k] });
      blocks.push({ tag: 2, r: [(bx0 + 0.4) * k, (gl - fd + 0.4) * k, (bx1 - 0.4) * k, (gl - 0.4) * k] });
    } else if (s.building === "piles") {
      blocks.push({ tag: 1, r: [bx0 * k, (gl - 0.6) * k, bx1 * k, gl * k] });
      for (let i = 0; i < 4; i++) {
        const xp = bx0 + (bw * (i + 0.5)) / 4;
        blocks.push({ tag: 1, r: [(xp - 0.3) * k, (gl - fd) * k, (xp + 0.3) * k, (gl - 0.6) * k] });
      }
    }
    const xT = s.building === "piles" ? bx0 + (bw * 7) / 8 : bx1;
    building = { outline: [bx0 * k, gl * k, bx1 * k, (gl + 7) * k], toe: pt(xT * k, (gl - s.foundDepth) * k), blocks };
  }
  const yb = s.base - s.text * 2.2;
  const tk = s.text * 0.5;
  const bar = {
    yb,
    tick: tk,
    line: [pt(0, yb), pt(s.barLength * k, yb)] as [Pt, Pt],
    ticks: [0, s.barLength / 2, s.barLength].map((d): [Pt, Pt] => [pt(d * k, yb), pt(d * k, yb - tk)]),
  };
  const axisX = -s.text * 1.2;
  const tick = s.text * 0.5;
  const deep = (s.s0 - s.base) / k;
  const ticks: SectionMain["depth"]["ticks"] = [];
  for (let j = 0; j * s.depthStep <= deep + 1e-9; j++) {
    const d = j * s.depthStep;
    const y = s.s0 - d * k;
    ticks.push({ metres: d, seg: [pt(axisX, y), pt(axisX - tick, y)], label: pt(axisX - tick - s.small * 0.6, y) });
  }
  return { water, waterMark, tree, building, bar, depth: { axis: [pt(axisX, s.s0), pt(axisX, s.base)], ticks } };
}
