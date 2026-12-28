// AutoCAD's JOIN, which spans gaps: lines on one line become one line from the outermost ends,
// and arcs on one circle become one arc covering all of them (a circle when they cover it). A
// line and an arc never join. Degrees for angles, counterclockwise positive, as shapes carry them.
// This is pure TypeScript (no wasm): the callers decide which objects are the pieces.

export type Vec3 = readonly [number, number, number];

export type JoinPiece =
  | { readonly kind: "line"; readonly a: Vec3; readonly b: Vec3 }
  | { readonly kind: "arc"; readonly center: Vec3; readonly radius: number; readonly start: number; readonly sweep: number };

export type Joined =
  | { readonly kind: "line"; readonly a: Vec3; readonly b: Vec3 }
  | { readonly kind: "arc"; readonly center: Vec3; readonly radius: number; readonly start: number; readonly sweep: number };

/**
 * Joins `first` with the `others` of its kind that lie on the same line (or, for arcs, on the same
 * circle, in the same plane). Returns the joined piece and the indices of the `others` it took, or
 * null when none of them is of the first's kind and position.
 */
export function joinGaps(first: JoinPiece, others: readonly JoinPiece[]): { piece: Joined; used: number[] } | null {
  return first.kind === "line" ? joinLines(first, others) : joinArcs(first, others);
}

const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: Vec3, q: Vec3): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const len = (p: Vec3): number => Math.hypot(p[0], p[1], p[2]);
const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;

function joinLines(first: Extract<JoinPiece, { kind: "line" }>, others: readonly JoinPiece[]): { piece: Joined; used: number[] } | null {
  const d = sub(first.b, first.a);
  const n = len(d);
  if (!(n > 0)) return null;
  const u: Vec3 = [d[0] / n, d[1] / n, d[2] / n];
  // a point's place along the line, and how far it is off it
  const place = (p: Vec3): { t: number; off: number } => {
    const v = sub(p, first.a);
    const t = dot(v, u);
    return { t, off: len([v[0] - u[0] * t, v[1] - u[1] * t, v[2] - u[2] * t]) };
  };
  const tol = 1e-6 * Math.max(1, n);
  let lo = 0;
  let hi = n;
  const used: number[] = [];
  others.forEach((o, k) => {
    if (o.kind !== "line" || !(len(sub(o.b, o.a)) > 0)) return;
    const pa = place(o.a);
    const pb = place(o.b);
    if (pa.off > tol || pb.off > tol) return;
    used.push(k);
    lo = Math.min(lo, pa.t, pb.t);
    hi = Math.max(hi, pa.t, pb.t);
  });
  if (used.length === 0) return null;
  const at = (t: number): Vec3 => [first.a[0] + u[0] * t, first.a[1] + u[1] * t, first.a[2] + u[2] * t];
  return { piece: { kind: "line", a: at(lo), b: at(hi) }, used };
}

/** An arc's span as a counterclockwise run: where it starts (radians in [0, 2pi)) and how far it goes. */
function spanOf(a: { start: number; sweep: number }): { lo: number; span: number } {
  const from = a.sweep >= 0 ? a.start : a.start + a.sweep;
  const lo = ((from * DEG) % TAU + TAU) % TAU;
  return { lo, span: Math.min(Math.abs(a.sweep) * DEG, TAU) };
}

function joinArcs(first: Extract<JoinPiece, { kind: "arc" }>, others: readonly JoinPiece[]): { piece: Joined; used: number[] } | null {
  const tol = 1e-6 * Math.max(1, first.radius);
  const same = (o: JoinPiece): o is Extract<JoinPiece, { kind: "arc" }> =>
    o.kind === "arc" &&
    len(sub(o.center, first.center)) <= tol &&
    Math.abs(o.radius - first.radius) <= tol &&
    Math.abs(o.center[2] - first.center[2]) <= tol;
  const used: number[] = [];
  const spans = [spanOf(first)];
  others.forEach((o, k) => {
    if (!same(o)) return;
    used.push(k);
    spans.push(spanOf(o));
  });
  if (used.length === 0) return null;
  const wholeCircle = spans.some((s) => s.span >= TAU - 1e-12);
  // the shortest counterclockwise arc that holds every span: it starts where one of them starts
  let best = { start: 0, span: Infinity };
  if (!wholeCircle) {
    for (const s of spans) {
      let reach = 0;
      for (const o of spans) {
        let rel = (o.lo - s.lo) % TAU;
        if (rel < 0) rel += TAU;
        if (rel > TAU - 1e-9) rel = 0;
        reach = Math.max(reach, rel + o.span);
      }
      if (reach < best.span) best = { start: s.lo, span: reach };
    }
  }
  const whole = wholeCircle || best.span >= TAU - 1e-12;
  return {
    piece: {
      kind: "arc",
      center: first.center,
      radius: first.radius,
      start: whole ? 0 : best.start / DEG,
      sweep: whole ? 360 : best.span / DEG,
    },
    used,
  };
}
