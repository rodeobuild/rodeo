// Node check for the figure geometry and its pixel mapping: `npx tsx src/app/raster/figure/figure.check.ts`
// from web/. Prints "ok …" or "FAIL …" per check and exits 1 when one fails.

import { SOLE, figureGeometry, type FigureGeometry } from "@rodeo.build/raster/figure/geometry";
import { figureMapping, landmarkPixels } from "./render.ts";
import type { FigureBody, FigurePose, FigureView } from "@rodeo.build/raster/figure/types";

let failed = 0;
const fail = (msg: string): void => {
  failed++;
  console.log(`FAIL ${msg}`);
};
const pass = (msg: string): void => console.log(`ok ${msg}`);

const NAMES = [
  "head_top", "chin", "neck_base", "shoulder_left", "shoulder_right", "bust_left", "bust_right", "waist_left", "waist_right",
  "hip_left", "hip_right", "crotch", "knee_left", "knee_right", "ankle_left", "ankle_right", "elbow_left", "elbow_right",
  "wrist_left", "wrist_right", "center_waist",
];
const SIDE_NAMES = ["bust_front", "bust_back", "waist_front", "waist_back", "hip_front", "hip_back"];

/** Widths of an adult in head units, whole: shoulders (tip to tip), waist, hips. */
const WIDTHS: Record<FigureBody, { sh: number; waist: number; hip: number }> = {
  woman: { sh: 1.55, waist: 1.0, hip: 1.6 },
  man: { sh: 1.9, waist: 1.2, hip: 1.45 },
};

type L = FigureGeometry["landmarks"];

function close(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}

function checkCombo(view: FigureView, pose: FigurePose, body: FigureBody): void {
  const tag = `${view} ${pose} ${body}`;
  const geo = figureGeometry(view, pose, body, true);
  const lm: L = geo.landmarks;
  const names = view === "side" ? [...NAMES, ...SIDE_NAMES] : NAMES;
  const missing = names.filter((n) => !lm[n] || !Number.isFinite(lm[n].x) || !Number.isFinite(lm[n].y));
  if (missing.length) fail(`${tag}: landmarks missing or not finite: ${missing.join(", ")}`);
  else pass(`${tag}: all ${names.length} landmarks present and finite`);

  // heights against the table, within 0.15 head
  const heights: [string, number, number][] = [
    ["chin", lm.chin.y, 1.0],
    ["neck_base", lm.neck_base.y, 1.25],
    ["shoulders", lm.shoulder_left.y, 1.45],
    ["shoulders", lm.shoulder_right.y, 1.45],
    ["bust", lm.bust_left.y, 2.0],
    ["bust", lm.bust_right.y, 2.0],
    ["waist", lm.waist_left.y, body === "woman" ? 2.75 : 2.9],
    ["waist", lm.waist_right.y, body === "woman" ? 2.75 : 2.9],
    ["hips", lm.hip_left.y, 3.6],
    ["hips", lm.hip_right.y, 3.6],
    ["knees", lm.knee_left.y, 5.45],
    ["knees", lm.knee_right.y, 5.45],
    ["ankles", lm.ankle_left.y, 7.05],
    ["ankles", lm.ankle_right.y, 7.05],
  ];
  const badH = heights.filter(([, y, want]) => !close(y, want, 0.15));
  if (badH.length) fail(`${tag}: heights off the table: ${badH.map(([n, y, w]) => `${n} ${y.toFixed(2)} (want ${w})`).join(", ")}`);
  else pass(`${tag}: heights within 0.15 head of the table`);
  const order = [lm.head_top.y, lm.chin.y, lm.neck_base.y, Math.min(lm.shoulder_left.y, lm.shoulder_right.y), Math.min(lm.bust_left.y, lm.bust_right.y), Math.min(lm.waist_left.y, lm.waist_right.y), Math.max(lm.hip_left.y, lm.hip_right.y), lm.crotch.y, Math.min(lm.knee_left.y, lm.knee_right.y), Math.max(lm.ankle_left.y, lm.ankle_right.y)];
  const bad = order.findIndex((y, i) => i > 0 && !(order[i - 1] < y || (i === 7 && order[i - 1] <= y)));
  if (bad !== -1) fail(`${tag}: vertical order breaks at step ${bad}`);
  else pass(`${tag}: vertical order holds`);

  if (view === "side") {
    const depth = (a: string, b: string): number => lm[b].x - lm[a].x;
    if (!(lm.bust_front.x > lm.bust_back.x)) fail(`${tag}: bust front not ahead of bust back`);
    else pass(`${tag}: bust front ahead of bust back`);
    if (body === "woman" && !(depth("waist_back", "waist_front") < depth("bust_back", "bust_front")))
      fail(`${tag}: waist not narrower front to back than the bust`);
    else if (body === "woman") pass(`${tag}: waist narrower front to back than the bust`);
  } else {
    const W = WIDTHS[body];
    const pairs: [string, number, number][] = [
      ["shoulders", lm.shoulder_right.x - lm.shoulder_left.x, W.sh],
      ["waist", lm.waist_right.x - lm.waist_left.x, W.waist],
      ["hips", lm.hip_right.x - lm.hip_left.x, W.hip],
    ];
    const badW = pairs.filter(([, got, want]) => Math.abs(got - want) > want * 0.12);
    if (badW.length) fail(`${tag}: widths off: ${badW.map(([n, g, w]) => `${n} ${g.toFixed(2)} (want ${w})`).join(", ")}`);
    else pass(`${tag}: shoulder, waist and hip widths within 12%`);

    if (pose === "standing") {
      const mirrored = [
        ["shoulder", lm.shoulder_left, lm.shoulder_right],
        ["bust", lm.bust_left, lm.bust_right],
        ["waist", lm.waist_left, lm.waist_right],
        ["hip", lm.hip_left, lm.hip_right],
        ["knee", lm.knee_left, lm.knee_right],
        ["ankle", lm.ankle_left, lm.ankle_right],
        ["elbow", lm.elbow_left, lm.elbow_right],
        ["wrist", lm.wrist_left, lm.wrist_right],
      ] as const;
      const asym = mirrored.filter(([, a, b]) => !close(a.x + b.x, 0, 0.02) || !close(a.y, b.y, 0.02));
      if (asym.length) fail(`${tag}: not symmetric: ${asym.map((x) => x[0]).join(", ")}`);
      else pass(`${tag}: symmetric within 0.02 head`);
    } else {
      const standAnkle = lm.ankle_left.x;
      if (!close(standAnkle, lm.neck_base.x, 0.2)) fail(`${tag}: standing ankle ${standAnkle.toFixed(2)} not under the neck base`);
      else pass(`${tag}: standing ankle under the neck base`);
      const hipTilt = lm.hip_right.y - lm.hip_left.y;
      const shTilt = lm.shoulder_right.y - lm.shoulder_left.y;
      if (!(hipTilt * shTilt < 0)) fail(`${tag}: hips and shoulders tilt the same way`);
      else pass(`${tag}: hips and shoulders tilt the opposite way`);
    }
  }

  // every path finite; a closed path ends where it starts
  let nonFinite = 0;
  let openClosed = 0;
  for (const p of geo.paths) {
    for (const q of p.points) if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) nonFinite++;
    if (p.closed) {
      const a = p.points[0];
      const b = p.points[p.points.length - 1];
      if (!close(a.x, b.x, 1e-9) || !close(a.y, b.y, 1e-9)) openClosed++;
    }
  }
  if (nonFinite) fail(`${tag}: ${nonFinite} points not finite`);
  else pass(`${tag}: ${geo.paths.length} paths, all finite`);
  if (openClosed) fail(`${tag}: ${openClosed} closed paths don't end where they start`);
  else pass(`${tag}: closed paths close`);
}

for (const body of ["woman", "man"] as const) {
  for (const pose of ["standing", "walking"] as const) {
    checkCombo("front", pose, body);
    checkCombo("back", pose, body);
  }
  checkCombo("side", "standing", body);
}

// the pixel mapping: head top at the top margin, soles at the bottom, for 100 % on 1000 × 2000
{
  const m = figureMapping(1000, 2000, 100);
  const lm = landmarkPixels({ head_top: { x: 0, y: 0 }, sole: { x: 0, y: SOLE } }, m);
  if (!close(lm.head_top.y, 0, 1)) fail(`mapping: head top at y ${lm.head_top.y}, want 0`);
  else if (!close(lm.sole.y, 2000, 1)) fail(`mapping: soles at y ${lm.sole.y}, want 2000`);
  else pass(`mapping: head top at ${lm.head_top.y.toFixed(2)} px, soles at ${lm.sole.y.toFixed(2)} px on 1000 × 2000`);
  const half = figureMapping(1000, 2000, 50);
  const h = landmarkPixels({ head_top: { x: 0, y: 0 } }, half);
  if (!close(h.head_top.y, 500, 1)) fail(`mapping: 50 % figure head top at ${h.head_top.y}, want 500`);
  else pass(`mapping: 50 % figure centred (head top at ${h.head_top.y.toFixed(2)} px)`);
}

console.log(failed ? `${failed} check(s) failed` : "all figure checks passed");
process.exit(failed ? 1 : 0);
