// Checks AutoCAD's JOIN across gaps (joinGaps). Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/geom/src/joinGaps.check.ts
import { joinGaps, type JoinPiece } from "./joinGaps.ts";

let failed = 0;
const ok = (cond: boolean, what: string): void => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) failed++;
};
const L = (a: [number, number, number], b: [number, number, number]): JoinPiece => ({ kind: "line", a, b });
const A = (cx: number, cy: number, r: number, start: number, sweep: number): JoinPiece => ({
  kind: "arc",
  center: [cx, cy, 0],
  radius: r,
  start,
  sweep,
});
const near = (x: number, y: number, tol = 1e-9): boolean => Math.abs(x - y) <= tol;

// lines on one line with a gap: one line from the outermost ends, the gap spanned
{
  const r = joinGaps(L([0, 0, 0], [10, 0, 0]), [L([15, 0, 0], [30, 0, 0])]);
  ok(!!r && r.piece.kind === "line", "collinear lines with a gap: one line");
  if (r && r.piece.kind === "line") {
    ok(near(r.piece.a[0], 0) && near(r.piece.b[0], 30) && near(r.piece.a[1], 0), "  from 0 to 30, the gap spanned");
  }
  ok(!!r && r.used.join() === "0", "  the other line is used");
}
// reversed and diagonal: the same line, drawn the other way round
{
  const r = joinGaps(L([10, 10, 0], [0, 0, 0]), [L([20, 20, 0], [13, 13, 0]), L([-5, -5, 0], [-9, -9, 0])]);
  ok(!!r && r.piece.kind === "line", "diagonal, reversed pieces: one line");
  if (r && r.piece.kind === "line") {
    const lo = Math.min(r.piece.a[0], r.piece.b[0]);
    const hi = Math.max(r.piece.a[0], r.piece.b[0]);
    ok(near(lo, -9) && near(hi, 20), `  spans -9 to 20 along the diagonal (got ${lo} to ${hi})`);
  }
  ok(!!r && r.used.join() === "0,1", "  both others used");
}
// a line off the first one's line is not joined
{
  const r = joinGaps(L([0, 0, 0], [10, 0, 0]), [L([12, 1, 0], [20, 1, 0])]);
  ok(r === null, "a parallel line off the line is not joined");
}
// no others of the kind: nothing
ok(joinGaps(L([0, 0, 0], [10, 0, 0]), [A(0, 0, 5, 0, 90)]) === null, "a line and an arc do not join");
ok(joinGaps(A(0, 0, 5, 0, 90), [L([0, 0, 0], [10, 0, 0])]) === null, "an arc and a line do not join");

// arcs on one circle with a gap: one arc covering both (the gap between them spanned)
{
  const r = joinGaps(A(0, 0, 5, 0, 90), [A(0, 0, 5, 180, 90)]);
  ok(!!r && r.piece.kind === "arc" && near(r.piece.sweep, 270, 1e-9), "two quarter arcs with a gap: a 270 degree arc");
  if (r?.piece.kind === "arc") ok(near(r.piece.start, 0) || near(r.piece.start, 180), `  it starts at one of them (got ${r.piece.start})`);
}
// arcs that wrap past zero
{
  const r = joinGaps(A(0, 0, 3, 300, 50), [A(0, 0, 3, 0, 30)]);
  ok(!!r && r.piece.kind === "arc" && near(r.piece.start, 300, 1e-9) && near(r.piece.sweep, 90, 1e-9),
    `arcs across zero: from 300 for 90 (got ${r?.piece.kind === "arc" ? `${r.piece.start}, ${r.piece.sweep}` : "none"})`);
}
// arcs that cover the circle: a circle
{
  const r = joinGaps(A(0, 0, 4, 0, 180), [A(0, 0, 4, 180, 180)]);
  ok(!!r && r.piece.kind === "arc" && r.piece.sweep === 360 && r.piece.start === 0, "two halves: a circle (sweep 360)");
}
// a clockwise arc (0 to 90 counterclockwise) and one at 200 to 230: the shorter cover is 0 to 230
{
  const r = joinGaps(A(0, 0, 4, 90, -90), [A(0, 0, 4, 200, 30)]);
  ok(!!r && r.piece.kind === "arc" && near(r.piece.start, 0, 1e-9) && near(r.piece.sweep, 230, 1e-9),
    `a clockwise arc and one at 200 to 230: 0 for 230 (got ${r?.piece.kind === "arc" ? `${r.piece.start}, ${r.piece.sweep}` : "none"})`);
}
ok(joinGaps(A(0, 0, 4, 0, 90), [A(0, 0, 5, 90, 90)]) === null, "arcs on different circles do not join");
ok(joinGaps(A(0, 0, 4, 0, 90), [A(1, 0, 4, 90, 90)]) === null, "arcs with other centres do not join");

console.log(failed === 0 ? "all pass" : `${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
