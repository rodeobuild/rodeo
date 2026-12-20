// Check-only: main's pure command maths, frozen (sideOf, distToSegment and trimLine of modify.ts, sweepCcw and arcWithRadius
// of draw.ts, at 8a81afc33 before the port, with the editor's helpers copied in: angleRad, degOf, turn2, dist2 from
// engine.ts). lispCommandsWasm.check.ts holds the geom package's bodies and module to it. Not imported by the editor or
// the package.
type V3 = readonly [number, number, number];
const dist2 = (a: readonly number[], b: readonly number[]): number => Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
const angleRad = (a: readonly number[], b: readonly number[]): number => Math.atan2((b[1] ?? 0) - (a[1] ?? 0), (b[0] ?? 0) - (a[0] ?? 0));
const degOf = (r: number): number => (r * 180) / Math.PI;
const turn2 = (r: number): number => ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

export function mainSideOf(a: readonly number[], b: readonly number[], p: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const cross = dx * ((p[1] ?? 0) - (a[1] ?? 0)) - dy * ((p[0] ?? 0) - (a[0] ?? 0));
  return cross >= 0 ? 1 : -1;
}

export function mainDistToSegment(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (((p[0] ?? 0) - (a[0] ?? 0)) * dx + ((p[1] ?? 0) - (a[1] ?? 0)) * dy) / l2));
  return Math.hypot((a[0] ?? 0) + t * dx - (p[0] ?? 0), (a[1] ?? 0) + t * dy - (p[1] ?? 0));
}

export function mainSweepCcw(c: V3, s: V3, e: V3): { start: number; sweep: number } {
  const a1 = angleRad(c, s);
  return { start: degOf(a1), sweep: degOf(turn2(angleRad(c, e) - a1)) };
}

export function mainArcWithRadius(s: V3, e: V3, r: number): { c: V3; start: number; sweep: number } | null {
  const h = dist2(s, e) / 2;
  if (h <= 0 || h > r + 1e-9) return null;
  const d = Math.sqrt(Math.max(0, r * r - h * h));
  const len = dist2(s, e);
  const nx = -(e[1] - s[1]) / len;
  const ny = (e[0] - s[0]) / len;
  const c: V3 = [(s[0] + e[0]) / 2 + nx * d, (s[1] + e[1]) / 2 + ny * d, s[2]];
  return { c, ...mainSweepCcw(c, s, e) };
}

export function mainTrimLine(l: { a: V3; b: V3 }, t: V3, pick: V3): { a: V3; b: V3 } {
  const d = [l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]];
  const len2 = d[0] * d[0] + d[1] * d[1];
  const param = (p: V3): number => ((p[0] - l.a[0]) * d[0] + (p[1] - l.a[1]) * d[1]) / len2;
  return param(pick) > param(t) ? { a: t, b: l.b } : { a: l.a, b: t };
}
