// Drawing commands: LINE, PLINE, CIRCLE, ARC, POINT, RECTANG, POLYGON, ELLIPSE, DONUT, TEXT, MTEXT,
// 3DPOLY, 3DFACE, SOLID. Each draws through cx.emit (the current layer and colour), in drawing units in,
// millimetres out (cx.toMm, cx.len).

import { sysvar, type V3 } from "../../host.ts";
import { LispError } from "../../types.ts";
import {
  Cx,
  add,
  angleRad,
  circumcentre,
  defCommand,
  degOf,
  dist2,
  keywordOf,
  mul,
  numberOf,
  pointOf,
  radOf,
  textOf,
  turn2,
  type Answer,
  type Want,
} from "./engine.ts";

// ---- LINE -------------------------------------------------------------------------------------

defCommand("LINE", [], async function* (cx) {
  const first = pointOf(yield { prompt: "Specify first point:", points: true });
  if (first === null) return;
  const pts: V3[] = [first];
  const ids: string[] = [];
  for (;;) {
    const a = yield { prompt: pts.length > 1 ? "Specify next point or [Close/Undo]:" : "Specify next point or [Undo]:", points: true, keywords: [["Close", "C"], ["Undo", "U"]] };
    if (a.kind === "enter") return;
    const kw = keywordOf(a);
    if (kw === "Undo") {
      if (pts.length > 1) {
        const id = ids.pop();
        if (id !== undefined) cx.doc.erase([id]);
        pts.pop();
      }
      continue;
    }
    if (kw === "Close") {
      if (pts.length >= 3) {
        const last = pts[pts.length - 1] ?? first;
        ids.push(cx.emit({ kind: "line", a: cx.toMm(last), b: cx.toMm(first) }));
      }
      return;
    }
    const p = pointOf(a);
    if (p === null) throw new LispError("LINE: a point is needed");
    const from = pts[pts.length - 1] ?? first;
    ids.push(cx.emit({ kind: "line", a: cx.toMm(from), b: cx.toMm(p) }));
    pts.push(p);
  }
});

// ---- PLINE ------------------------------------------------------------------------------------

const PLINE_KW: readonly (readonly [string, string])[] = [
  ["Arc", "A"],
  ["Close", "C"],
  ["Halfwidth", "H"],
  ["Length", "L"],
  ["Undo", "U"],
  ["Width", "W"],
];

defCommand("PLINE", [], async function* (cx) {
  const first = pointOf(yield { prompt: "Specify start point:", points: true });
  if (first === null) return;
  const pts: V3[] = [first];
  let closed = false;
  for (;;) {
    const a = yield { prompt: "Specify next point or [Arc/Close/Halfwidth/Length/Undo/Width]:", points: true, keywords: PLINE_KW };
    if (a.kind === "enter") break;
    const kw = keywordOf(a);
    if (kw === "Close") {
      closed = true;
      break;
    }
    if (kw === "Undo") {
      if (pts.length > 1) pts.pop();
      continue;
    }
    if (kw === "Width") {
      // start and end width: accepted and ignored
      yield { prompt: "Specify starting width <0.0000>:", numbers: true };
      yield { prompt: "Specify ending width <0.0000>:", numbers: true };
      continue;
    }
    if (kw !== null) throw new LispError(`PLINE: ${kw} isn't supported yet`);
    const p = pointOf(a);
    if (p === null) throw new LispError("PLINE: a point is needed");
    pts.push(p);
  }
  if (pts.length >= 2) cx.emit({ kind: "polyline", points: pts.map((p) => cx.toMm(p)), closed });
});

// ---- CIRCLE -----------------------------------------------------------------------------------

defCommand("CIRCLE", [], async function* (cx) {
  const a = yield { prompt: "Specify center point for circle or [3P/2P]:", points: true, keywords: ["3P", "2P"] };
  if (a.kind === "enter") return;
  const kw = keywordOf(a);
  if (kw === "3P" || kw === "2P") {
    const p1 = pointOf(yield { prompt: "Specify first point on circle:", points: true });
    const p2 = pointOf(yield { prompt: "Specify second point on circle:", points: true });
    if (p1 === null || p2 === null) return;
    if (kw === "2P") {
      const c: V3 = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, p1[2]];
      emitCircle(cx, c, dist2(c, p1));
      return;
    }
    const p3 = pointOf(yield { prompt: "Specify third point on circle:", points: true });
    if (p3 === null) return;
    const c = circumcentre(p1, p2, p3);
    if (c === null) throw new LispError("CIRCLE: the three points are in a line");
    emitCircle(cx, c, dist2(c, p1));
    return;
  }
  const centre = pointOf(a);
  if (centre === null) throw new LispError("CIRCLE: a centre point is needed");
  const r = yield { prompt: "Specify radius of circle or [Diameter]:", numbers: true, points: true, keywords: [["Diameter", "D"]] };
  if (r.kind === "enter") return;
  if (keywordOf(r) === "Diameter") {
    const d = yield { prompt: "Specify diameter of circle:", numbers: true, points: true };
    const dn = numberOf(d) ?? (pointOf(d) ? dist2(centre, pointOf(d) as V3) * 2 : null);
    if (dn === null) return;
    emitCircle(cx, centre, dn / 2);
    return;
  }
  const radius = numberOf(r) ?? (pointOf(r) ? dist2(centre, pointOf(r) as V3) : null);
  if (radius === null || radius <= 0) throw new LispError("CIRCLE: the radius must be more than 0");
  emitCircle(cx, centre, radius);
});

function emitCircle(cx: Cx, centre: V3, radius: number): void {
  cx.emit({ kind: "circle", center: cx.toMm(centre), radius: cx.len(radius) });
}

// ---- ARC --------------------------------------------------------------------------------------

/** Start and sweep (degrees) of the counter-clockwise arc from s to e about c. */
function sweepCcw(c: V3, s: V3, e: V3): { start: number; sweep: number } {
  const a1 = angleRad(c, s);
  return { start: degOf(a1), sweep: degOf(turn2(angleRad(c, e) - a1)) };
}

/** The arc through three points: its centre, radius, start and sweep (degrees, counter-clockwise). */
function arcThrough(s: V3, b: V3, e: V3): { c: V3; r: number; start: number; sweep: number } | null {
  const c = circumcentre(s, b, e);
  if (c === null) return null;
  const a1 = angleRad(c, s);
  const a2 = angleRad(c, b);
  const a3 = angleRad(c, e);
  const sw = turn2(a3 - a1);
  if (turn2(a2 - a1) < sw) return { c, r: dist2(c, s), start: degOf(a1), sweep: degOf(sw) };
  return { c, r: dist2(c, s), start: degOf(a3), sweep: degOf(turn2(a1 - a3)) };
}

/** The arc from s to e of radius r whose centre lies to the left of s to e (the minor arc counter-clockwise). */
function arcWithRadius(s: V3, e: V3, r: number): { c: V3; start: number; sweep: number } | null {
  const h = dist2(s, e) / 2;
  if (h <= 0 || h > r + 1e-9) return null;
  const d = Math.sqrt(Math.max(0, r * r - h * h));
  const len = dist2(s, e);
  const nx = -(e[1] - s[1]) / len;
  const ny = (e[0] - s[0]) / len;
  const c: V3 = [(s[0] + e[0]) / 2 + nx * d, (s[1] + e[1]) / 2 + ny * d, s[2]];
  return { c, ...sweepCcw(c, s, e) };
}

defCommand("ARC", [], async function* (cx) {
  const a = yield { prompt: "Specify start point of arc or [Center]:", points: true, keywords: [["Center", "C"]] };
  if (a.kind === "enter") return;

  if (keywordOf(a) === "Center") {
    const c = pointOf(yield { prompt: "Specify center point of arc:", points: true });
    const s = pointOf(yield { prompt: "Specify start point of arc:", points: true });
    if (c === null || s === null) return;
    const end = yield { prompt: "Specify end point of arc or [Angle]:", points: true, numbers: true, keywords: [["Angle", "A"]] };
    if (keywordOf(end) === "Angle") {
      const deg = numberOf(yield { prompt: "Specify included angle:", numbers: true });
      if (deg === null) return;
      emitArc(cx, c, dist2(c, s), degOf(angleRad(c, s)), deg);
      return;
    }
    const e = pointOf(end);
    if (e === null) return;
    const { start, sweep } = sweepCcw(c, s, e);
    emitArc(cx, c, dist2(c, s), start, sweep);
    return;
  }

  const s = pointOf(a);
  if (s === null) throw new LispError("ARC: a start point is needed");
  const second = yield { prompt: "Specify second point of arc or [Center/End]:", points: true, keywords: [["Center", "C"], ["End", "E"]] };
  const kw = keywordOf(second);

  if (kw === "Center") {
    const c = pointOf(yield { prompt: "Specify center point of arc:", points: true });
    const e = pointOf(yield { prompt: "Specify end point of arc or [Angle]:", points: true, numbers: true, keywords: [["Angle", "A"]] });
    if (c === null || e === null) return;
    const { start, sweep } = sweepCcw(c, s, e);
    emitArc(cx, c, dist2(c, s), start, sweep);
    return;
  }

  if (kw === "End") {
    const e = pointOf(yield { prompt: "Specify end point of arc:", points: true });
    if (e === null) return;
    const third = yield { prompt: "Specify center point of arc or [Angle/Direction/Radius]:", points: true, numbers: true, keywords: [["Angle", "A"], ["Direction", "D"], ["Radius", "R"]] };
    const kw3 = keywordOf(third);
    if (kw3 === "Radius") {
      const r = numberOf(yield { prompt: "Specify radius of arc:", numbers: true });
      if (r === null) return;
      const made = arcWithRadius(s, e, r);
      if (made === null) throw new LispError("ARC: the radius is too small for those end points");
      emitArc(cx, made.c, r, made.start, made.sweep);
      return;
    }
    const c = pointOf(third);
    if (c === null) throw new LispError(`ARC: ${kw3 ?? "that option"} isn't supported yet`);
    const { start, sweep } = sweepCcw(c, s, e);
    emitArc(cx, c, dist2(c, s), start, sweep);
    return;
  }

  const b = pointOf(second);
  if (b === null) throw new LispError("ARC: a second point is needed");
  const e = pointOf(yield { prompt: "Specify end point of arc:", points: true });
  if (e === null) return;
  const made = arcThrough(s, b, e);
  if (made === null) throw new LispError("ARC: the three points are in a line");
  emitArc(cx, made.c, made.r, made.start, made.sweep);
});

/** An arc from centre, radius in drawing units, start and sweep in degrees. */
function emitArc(cx: Cx, c: V3, radius: number, start: number, sweep: number): void {
  cx.emit({ kind: "arc", center: cx.toMm(c), radius: cx.len(radius), start, sweep });
}

// ---- POINT ------------------------------------------------------------------------------------

defCommand("POINT", [], async function* (cx) {
  for (;;) {
    const p = pointOf(yield { prompt: "Specify a point:", points: true });
    if (p === null) return;
    cx.emit({ kind: "point", at: cx.toMm(p) });
  }
});

// ---- RECTANG ----------------------------------------------------------------------------------

defCommand("RECTANG", ["RECTANGLE"], async function* (cx) {
  const c1 = pointOf(yield { prompt: "Specify first corner point:", points: true });
  if (c1 === null) return;
  const c2 = pointOf(yield { prompt: "Specify other corner point:", points: true });
  if (c2 === null) return;
  const pts: V3[] = [c1, [c2[0], c1[1], c1[2]], c2, [c1[0], c2[1], c1[2]]];
  cx.emit({ kind: "polyline", points: pts.map((p) => cx.toMm(p)), closed: true });
});

// ---- POLYGON ----------------------------------------------------------------------------------

defCommand("POLYGON", [], async function* (cx) {
  const sides = yield { prompt: "Enter number of sides <4>:", numbers: true };
  const n = Math.round(numberOf(sides) ?? 4);
  if (n < 3) throw new LispError("POLYGON: the number of sides must be at least 3");
  const centre = pointOf(yield { prompt: "Specify center of polygon or [Edge]:", points: true });
  if (centre === null) return;
  const mode = keywordOf(yield { prompt: "Enter an option [Inscribed in circle/Circumscribed about circle] <I>:", keywords: [["Inscribed in circle", "I"], ["Circumscribed about circle", "C"]] });
  const circumscribed = mode === "Circumscribed about circle";
  const r = yield { prompt: "Specify radius of circle:", numbers: true, points: true };
  let radius: number;
  let a0 = Math.PI / 2;
  const n1 = numberOf(r);
  if (n1 !== null) radius = n1;
  else {
    const p = pointOf(r);
    if (p === null) return;
    radius = dist2(centre, p);
    a0 = angleRad(centre, p);
  }
  const vertex = circumscribed ? radius / Math.cos(Math.PI / n) : radius;
  const pts: V3[] = [];
  for (let k = 0; k < n; k++) {
    const t = a0 + (2 * Math.PI * k) / n;
    pts.push([centre[0] + vertex * Math.cos(t), centre[1] + vertex * Math.sin(t), centre[2]]);
  }
  cx.emit({ kind: "polyline", points: pts.map((p) => cx.toMm(p)), closed: true });
});

// ---- ELLIPSE ----------------------------------------------------------------------------------

defCommand("ELLIPSE", [], async function* (cx) {
  const a = yield { prompt: "Specify axis endpoint of ellipse or [Arc/Center]:", points: true, keywords: [["Arc", "A"], ["Center", "C"]] };
  if (a.kind === "enter") return;
  if (keywordOf(a) === "Arc") throw new LispError("ELLIPSE: the arc form isn't supported yet");

  let c: V3;
  let major: V3;
  if (keywordOf(a) === "Center") {
    const centre = pointOf(yield { prompt: "Specify center of ellipse:", points: true });
    const end = pointOf(yield { prompt: "Specify endpoint of axis:", points: true });
    if (centre === null || end === null) return;
    c = centre;
    major = end;
  } else {
    const a1 = pointOf(a);
    const a2 = pointOf(yield { prompt: "Specify other endpoint of axis:", points: true });
    if (a1 === null || a2 === null) return;
    c = [(a1[0] + a2[0]) / 2, (a1[1] + a2[1]) / 2, a1[2]];
    major = a2;
  }

  // Both half-axes are measured in drawing units here; the one from the typed number or the point's distance off the axis.
  const d = yield { prompt: "Specify distance to other axis or [Rotation]:", numbers: true, points: true };
  const rot = degOf(angleRad(c, major));
  const semiMajor = dist2(c, major);
  let semiMinor: number | null = numberOf(d);
  if (semiMinor === null) {
    const p = pointOf(d);
    if (p === null) return;
    const ux = Math.cos(radOf(rot));
    const uy = Math.sin(radOf(rot));
    semiMinor = Math.abs((p[0] - c[0]) * uy - (p[1] - c[1]) * ux);
  }
  if (semiMinor <= 0 || semiMajor <= 0) throw new LispError("ELLIPSE: the axes must be more than 0");
  cx.emit({ kind: "ellipse", center: cx.toMm(c), radius: cx.len(semiMajor), radiusY: cx.len(semiMinor), rotation: rot });
});

// ---- DONUT ------------------------------------------------------------------------------------

/** Triangle faces (mm) of a disc, or of a ring between two circles, flat x y z lists. */
function ringFaces(centre: V3, inner: number, outer: number, segments = 48): number[][] {
  const faces: number[][] = [];
  const pt = (r: number, i: number): number[] => {
    const t = (2 * Math.PI * i) / segments;
    return [centre[0] + r * Math.cos(t), centre[1] + r * Math.sin(t), centre[2]];
  };
  for (let i = 0; i < segments; i++) {
    const o0 = pt(outer, i);
    const o1 = pt(outer, i + 1);
    if (inner <= 0) {
      faces.push([...centre, ...o0, ...o1]);
    } else {
      const i0 = pt(inner, i);
      const i1 = pt(inner, i + 1);
      faces.push([...o0, ...o1, ...i1], [...o0, ...i1, ...i0]);
    }
  }
  return faces;
}

defCommand("DONUT", [], async function* (cx) {
  const din = numberOf(yield { prompt: "Specify inside diameter of donut <0.5000>:", numbers: true }) ?? 0.5;
  const dout = numberOf(yield { prompt: "Specify outside diameter of donut <1.0000>:", numbers: true }) ?? 1;
  for (;;) {
    const c = pointOf(yield { prompt: "Specify center of donut or <exit>:", points: true });
    if (c === null) return;
    // A filled ring is drawn as triangles: a plain polyline cannot hold a hole.
    cx.emit({ kind: "mesh", faces: ringFaces(cx.toMm(c), cx.len(din) / 2, cx.len(dout) / 2) });
  }
});

// ---- TEXT -------------------------------------------------------------------------------------

/** AutoCAD's justification codes: [horizontal, vertical] in Rodeo's text terms (1 left, 2 centre, 3 right; 1 top, 3 middle, 4 baseline, 5 bottom). */
const JUSTIFY: Readonly<Record<string, readonly [number, number]>> = {
  Left: [1, 4],
  Center: [2, 4],
  Right: [3, 4],
  Middle: [2, 3],
  TopLeft: [1, 1],
  TopCenter: [2, 1],
  TopRight: [3, 1],
  MiddleLeft: [1, 3],
  MiddleCenter: [2, 3],
  MiddleRight: [3, 3],
  BottomLeft: [1, 5],
  BottomCenter: [2, 5],
  BottomRight: [3, 5],
};

const JUSTIFY_KW: readonly (readonly [string, string])[] = [
  ["Left", "L"],
  ["Center", "C"],
  ["Right", "R"],
  ["Middle", "M"],
  ["TopLeft", "TL"],
  ["TopCenter", "TC"],
  ["TopRight", "TR"],
  ["MiddleLeft", "ML"],
  ["MiddleCenter", "MC"],
  ["MiddleRight", "MR"],
  ["BottomLeft", "BL"],
  ["BottomCenter", "BC"],
  ["BottomRight", "BR"],
];

defCommand("TEXT", [], async function* (cx) {
  let just: readonly [number, number] = JUSTIFY.Left ?? [1, 4];
  const first: Answer = yield { prompt: "Specify start point of text or [Justify/Style]:", points: true, keywords: [["Justify", "J"], ["Style", "S"]] };
  if (first.kind === "enter") return;
  let at: V3 | null = pointOf(first);
  if (keywordOf(first) === "Style") throw new LispError("TEXT: Style isn't supported yet");
  if (keywordOf(first) === "Justify") {
    const j = keywordOf(yield { prompt: "Enter an option [Left/Center/Right/Middle/TopLeft/...]:", keywords: JUSTIFY_KW });
    if (j === null) throw new LispError("TEXT: that justification isn't supported yet");
    just = JUSTIFY[j] ?? just;
    at = pointOf(yield { prompt: "Specify text point:", points: true });
  }
  if (at === null) return;
  const height = numberOf(yield { prompt: "Specify height <...>:", numbers: true }) ?? Number(sysvar(cx.it, "TEXTSIZE", 0.2));
  const r = yield { prompt: "Specify rotation angle of text <0>:", numbers: true, points: true };
  const rot = numberOf(r) ?? (pointOf(r) ? degOf(angleRad(at, pointOf(r) as V3)) : 0);
  let pos: V3 = at;
  for (;;) {
    const s = textOf(yield { prompt: "Enter text:", text: true });
    if (s === null || s === "") return;
    cx.emit({ kind: "text", at: cx.toMm(pos), text: s, height: cx.len(height), angle: rot, hAlign: just[0], vAlign: just[1] });
    // the next line goes below this one
    pos = add(pos, mul([Math.sin(radOf(rot)), -Math.cos(radOf(rot)), 0], height * 1.5));
  }
});

// ---- MTEXT ------------------------------------------------------------------------------------

defCommand("MTEXT", [], async function* (cx) {
  const corner = pointOf(yield { prompt: "Specify first corner:", points: true });
  if (corner === null) return;
  const opposite = yield { prompt: "Specify opposite corner or [Height/Justify/Rotation/Width/Columns]:", points: true };
  if (opposite.kind === "enter" || keywordOf(opposite) !== null) throw new LispError("MTEXT: that option isn't supported yet");
  const lines: string[] = [];
  for (;;) {
    const s = textOf(yield { prompt: "Enter text:", text: true });
    if (s === null || s === "") break;
    lines.push(s);
  }
  if (lines.length === 0) return;
  cx.emit({ kind: "text", at: cx.toMm(corner), text: lines.join("\n"), height: cx.len(Number(sysvar(cx.it, "TEXTSIZE", 0.2))), angle: 0, hAlign: 1, vAlign: 1 });
});

// ---- 3DPOLY -----------------------------------------------------------------------------------

defCommand("3DPOLY", [], async function* (cx) {
  const pts: V3[] = [];
  for (;;) {
    const want: Want = { prompt: pts.length ? "Specify next point:" : "Specify start point:", points: true };
    const p = pointOf(yield want);
    if (p === null) break;
    pts.push(p);
  }
  if (pts.length >= 2) cx.emit({ kind: "polyline", points: pts.map((p) => cx.toMm(p)), closed: false });
});

// ---- 3DFACE and SOLID -------------------------------------------------------------------------

/**
 * The faces of 3DFACE and SOLID. The first face takes four points (Enter after the third makes a
 * triangle); each further face takes its third and fourth points, its first two being the previous
 * face's third and fourth. SOLID's corners run first, second, fourth, third.
 */
async function* faceChain(cx: Cx, solid: boolean): AsyncGenerator<Want, void, Answer> {
  const p1a = pointOf(yield { prompt: "Specify first point:", points: true });
  if (p1a === null) return;
  const p2a = pointOf(yield { prompt: "Specify second point:", points: true });
  if (p2a === null) return;
  let p1: V3 = p1a;
  let p2: V3 = p2a;
  for (;;) {
    const p3 = pointOf(yield { prompt: "Specify third point:", points: true });
    if (p3 === null) return;
    const p4 = pointOf(yield { prompt: "Specify fourth point or <create triangular face>:", points: true });
    const corners: V3[] = p4 === null ? [p1, p2, p3] : [p1, p2, p3, p4];
    if (solid) {
      const order = corners.length === 4 ? [corners[0], corners[1], corners[3], corners[2]] : corners;
      const tris: number[][] = [];
      if (order.length === 4) {
        const [q0, q1, q2, q3] = order as [V3, V3, V3, V3];
        tris.push(flat(cx, [q0, q1, q2]), flat(cx, [q0, q2, q3]));
      } else tris.push(flat(cx, order));
      cx.emit({ kind: "mesh", faces: tris });
    } else cx.emit({ kind: "polyline", points: corners.map((p) => cx.toMm(p)), closed: true });
    if (p4 === null) {
      p1 = p3;
      p2 = p3;
    } else {
      p1 = p3;
      p2 = p4;
    }
  }
}

function flat(cx: Cx, pts: readonly V3[]): number[] {
  return pts.flatMap((p) => [...cx.toMm(p)]);
}

defCommand("3DFACE", [], (cx) => faceChain(cx, false));
defCommand("SOLID", [], (cx) => faceChain(cx, true));
