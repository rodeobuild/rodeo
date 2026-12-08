// Sweet Home 3D's cut-out shape for a door or window (the doorOrWindow's cutOutShape): an SVG path in the
// model's unit square, y down, that says which part of the opening is a hole in the wall (an arch's top, for
// one). pathOutlines reads its subpaths, absolute or relative, with M, L, H, V, Z and the curves C, S, Q, T and
// A, and turns each curve into short straight segments, so the cut is a polygon close to the shape. A cut-out
// shape that is not such a path (an SVG document, for one) gives undefined.
// prismTriangles makes the closed solid that a polygon cuts through a wall: the polygon in its own plane,
// extruded across the wall from one face of the footprint to the other.

import earcut from "earcut";

export type Pt = [number, number];
type V3 = [number, number, number];

/** The subpaths of a cut-out shape as polygons in its unit square, y down; undefined when the text is not a path. */
export function pathOutlines(d: string): Pt[][] | undefined {
  if (/[<>]/.test(d) || d.trim() === "") return undefined;
  let i = 0;
  const skip = (): void => {
    while (i < d.length && /[\s,]/.test(d[i])) i++;
  };
  const number = (): number | undefined => {
    skip();
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(d.slice(i));
    if (!m) return undefined;
    i += m[0].length;
    return Number(m[0]);
  };
  // an arc's large-arc and sweep flags are single digits, which may run into the next number without a separator
  const flag = (): number | undefined => {
    skip();
    const c = d[i];
    if (c !== "0" && c !== "1") return undefined;
    i++;
    return Number(c);
  };
  const subpaths: Pt[][] = [];
  let cur: Pt[] | undefined;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cmd = "";
  let lastKind = "";
  let lastCtrl: Pt = [0, 0];
  for (;;) {
    skip();
    if (i >= d.length) break;
    if (/[A-Za-z]/.test(d[i])) {
      cmd = d[i];
      i++;
    } else if (!cmd || cmd === "z" || cmd === "Z") return undefined; // numbers with no command before them
    const C = cmd.toUpperCase();
    const rel = cmd !== C;
    if (C === "Z") {
      cx = sx;
      cy = sy;
      cur = undefined;
      cmd = "";
      lastKind = "";
      continue;
    }
    if (!"MLHVCSQTA".includes(C)) return undefined;
    const count = C === "H" || C === "V" ? 1 : C === "M" || C === "L" || C === "T" ? 2 : C === "C" ? 6 : C === "S" || C === "Q" ? 4 : 7;
    const p: number[] = [];
    for (let k = 0; k < count; k++) {
      const v = C === "A" && (k === 3 || k === 4) ? flag() : number();
      if (v === undefined) return undefined;
      p.push(v);
    }
    // a relative command's numbers are offsets from the current point, taken before it moves
    const X = (v: number): number => (rel ? cx + v : v);
    const Y = (v: number): number => (rel ? cy + v : v);
    const push = (x: number, y: number): void => {
      if (!cur) return;
      cur.push([x, y]);
      cx = x;
      cy = y;
    };
    switch (C) {
      case "M": {
        const x = X(p[0]);
        const y = Y(p[1]);
        cur = [[x, y]];
        subpaths.push(cur);
        cx = x;
        cy = y;
        sx = x;
        sy = y;
        cmd = rel ? "l" : "L"; // numbers after a move are line-tos
        break;
      }
      case "L":
        if (!cur) return undefined;
        push(X(p[0]), Y(p[1]));
        break;
      case "H":
        if (!cur) return undefined;
        push(X(p[0]), cy);
        break;
      case "V":
        if (!cur) return undefined;
        push(cx, Y(p[0]));
        break;
      case "C":
      case "S": {
        if (!cur) return undefined;
        const [x0, y0] = [cx, cy];
        const c1: Pt = C === "C" ? [X(p[0]), Y(p[1])] : lastKind === "C" ? [2 * x0 - lastCtrl[0], 2 * y0 - lastCtrl[1]] : [x0, y0];
        const off = C === "C" ? 2 : 0;
        const c2: Pt = [X(p[off]), Y(p[off + 1])];
        const e: Pt = [X(p[off + 2]), Y(p[off + 3])];
        for (let s = 1; s <= 8; s++) {
          const t = s / 8;
          const u = 1 - t;
          push(
            u * u * u * x0 + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * e[0],
            u * u * u * y0 + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * e[1],
          );
        }
        lastKind = "C";
        lastCtrl = c2;
        break;
      }
      case "Q":
      case "T": {
        if (!cur) return undefined;
        const [x0, y0] = [cx, cy];
        const c1: Pt = C === "Q" ? [X(p[0]), Y(p[1])] : lastKind === "Q" ? [2 * x0 - lastCtrl[0], 2 * y0 - lastCtrl[1]] : [x0, y0];
        const off = C === "Q" ? 2 : 0;
        const e: Pt = [X(p[off]), Y(p[off + 1])];
        for (let s = 1; s <= 8; s++) {
          const t = s / 8;
          const u = 1 - t;
          push(u * u * x0 + 2 * u * t * c1[0] + t * t * e[0], u * u * y0 + 2 * u * t * c1[1] + t * t * e[1]);
        }
        lastKind = "Q";
        lastCtrl = c1;
        break;
      }
      case "A": {
        if (!cur) return undefined;
        for (const [x, y] of arcPoints(cx, cy, p[0], p[1], p[2], p[3] === 1, p[4] === 1, X(p[5]), Y(p[6]))) push(x, y);
        break;
      }
    }
    if (C !== "C" && C !== "S" && C !== "Q" && C !== "T") lastKind = "";
  }
  const out = subpaths.filter((s) => s.length >= 3);
  return out.length ? out : undefined;
}

/**
 * The points an SVG elliptical arc runs through from (x1, y1) to (x2, y2), the end included, as the SVG
 * specification's endpoint-to-centre form gives them (rotation phi in degrees), in steps of 2.5 degrees (a half ellipse's chords come within 0.03 per cent of its area).
 */
function arcPoints(x1: number, y1: number, rx0: number, ry0: number, phiDeg: number, large: boolean, sweep: boolean, x2: number, y2: number): Pt[] {
  if (x1 === x2 && y1 === y2) return [];
  let rx = Math.abs(rx0);
  let ry = Math.abs(ry0);
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const phi = (phiDeg * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosP * dx + sinP * dy;
  const y1p = -sinP * dx + cosP * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * y1p) / ry;
  const cyp = (-co * ry * x1p) / rx;
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const th1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dth = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dth > 0) dth -= 2 * Math.PI;
  if (sweep && dth < 0) dth += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil(Math.abs(dth) / (Math.PI / 72)));
  const out: Pt[] = [];
  for (let k = 1; k <= steps; k++) {
    const t = th1 + (dth * k) / steps;
    out.push([cx + rx * Math.cos(t) * cosP - ry * Math.sin(t) * sinP, cy + rx * Math.cos(t) * sinP + ry * Math.sin(t) * cosP]);
  }
  return out;
}

/**
 * The closed solid through a polygon (a, z pairs in its own plane), from b = -half to b = +half across it. `at(a, b, z)`
 * gives the 3D point of a corner, so the caller places the polygon. Triangles come as nine numbers each.
 */
export function prismTriangles(poly: readonly Pt[], half: number, at: (a: number, b: number, z: number) => V3): number[][] {
  const ring = poly.slice();
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
  const out: number[][] = [];
  const caps = earcut(ring.flat());
  for (let t = 0; t + 2 < caps.length; t += 3) {
    const [p, q, r] = [ring[caps[t]], ring[caps[t + 1]], ring[caps[t + 2]]];
    for (const b of [-half, half]) out.push([...at(p[0], b, p[1]), ...at(q[0], b, q[1]), ...at(r[0], b, r[1])]);
  }
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k];
    const q = ring[(k + 1) % ring.length];
    const a = at(p[0], -half, p[1]);
    const b = at(q[0], -half, q[1]);
    const c = at(q[0], half, q[1]);
    const e = at(p[0], half, p[1]);
    out.push([...a, ...b, ...c], [...a, ...c, ...e]);
  }
  return out;
}
