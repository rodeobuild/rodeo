// Checks the 3D print check under Node. Run from web/:
//   npx tsx packages/agent/src/print3d.check.ts
// A plain block has nothing wrong. A box with one 1 mm side has that wall found, at its measured
// thickness, however its faces are wound; a 2 mm one passes at 2 mm. A table's top hangs, its legs'
// feet don't, and turned over nothing hangs. A 45° slope passes and a 60° one doesn't. Two blocks
// that overlap are found and two that touch aren't, nor a pin in a hole that clears it. A hollow is
// a hollow, not a second solid. A solid with a hole in it is said not to have been checked.

import { printCheck, printVerdict, type PrintSolid } from "./print3d.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V = [number, number, number];

const quad = (a: V, b: V, c: V, d: V): number[] => [...a, ...b, ...c, ...a, ...c, ...d];

/** a box, its faces outward */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  return prism([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1);
}

/** a convex outline (counter-clockwise from above) drawn up from z0 to z1 */
function prism(p: [number, number][], z0: number, z1: number): number[] {
  const out: number[] = [];
  for (let i = 1; i + 1 < p.length; i++) {
    out.push(...p[0], z1, ...p[i], z1, ...p[i + 1], z1);
    out.push(...p[0], z0, ...p[i + 1], z0, ...p[i], z0);
  }
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    out.push(...quad([...a, z0], [...b, z0], [...b, z1], [...a, z1]));
  });
  return out;
}

const circle = (r: number, n: number): [number, number][] => Array.from({ length: n }, (_, i) => [r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n)]);

/** a ring's outline drawn up from z0 to z1: a tube, closed */
function tube(outer: number, inner: number, z0: number, z1: number, n = 48): number[] {
  const [o, q] = [circle(outer, n), circle(inner, n)];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    out.push(...quad([...o[i], z0], [...o[j], z0], [...o[j], z1], [...o[i], z1]));
    out.push(...quad([...q[j], z0], [...q[i], z0], [...q[i], z1], [...q[j], z1]));
    out.push(...quad([...o[i], z1], [...o[j], z1], [...q[j], z1], [...q[i], z1]));
    out.push(...quad([...o[j], z0], [...o[i], z0], [...q[i], z0], [...q[j], z0]));
  }
  return out;
}

/** an open-topped box: outside w × d × h, walls `side` thick but the one at x = 0, which is `thin`, and a floor `side` thick */
function tray(w: number, d: number, h: number, side: number, thin: number): number[] {
  const [a, b, c, e] = [thin, side, w - side, d - side];
  const out: number[] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number, z: number): number[] => quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
  out.push(...rect(0, 0, w, d, 0), ...rect(a, b, c, e, side));
  // the rim, cut so its corners meet the walls' corners
  const outer: V[] = [[0, 0, h], [w, 0, h], [w, d, h], [0, d, h]];
  const inner: V[] = [[a, b, h], [c, b, h], [c, e, h], [a, e, h]];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    out.push(...quad(outer[i], outer[j], inner[j], inner[i]));
    out.push(...quad([outer[i][0], outer[i][1], 0], [outer[j][0], outer[j][1], 0], outer[j], outer[i]));
    out.push(...quad([inner[i][0], inner[i][1], side], [inner[j][0], inner[j][1], side], inner[j], inner[i]));
  }
  return out;
}

const solid = (id: string, t: number[]): PrintSolid => ({ id, triangles: Float32Array.from(t) });
const moved = (t: number[], x: number, y: number, z: number): number[] => t.map((v, i) => v + [x, y, z][i % 3]);
/** every other triangle turned inside out */
const muddled = (t: number[]): number[] => {
  const out = [...t];
  for (let i = 0; i < t.length; i += 18) for (let k = 0; k < 3; k++) [out[i + 3 + k], out[i + 6 + k]] = [out[i + 6 + k], out[i + 3 + k]];
  return out;
};
const near = (a: number, b: number, by = 0.01): boolean => Math.abs(a - b) <= by;

{
  const c = printCheck([solid("block", box(0, 0, 0, 40, 30, 20))]);
  check(!c.thin.length && !c.overhangs.length && !c.clashes.length && !c.open.length, "a plain block has nothing wrong");
  check(printVerdict(c) === "1 solid: nothing found.", `and says so: ${printVerdict(c)}`);
}
for (const [what, turn] of [["", (t: number[]) => t], [", its faces wound both ways", muddled]] as const) {
  const c = printCheck([solid("tray", turn(tray(60, 40, 30, 3, 1)))]);
  const w = c.thin[0];
  check(!!w && near(w.thickness, 1) && Math.min(w.at[0], w.to[0]) < 0.01 && near(Math.max(w.at[0], w.to[0]), 1), `a tray's 1 mm side is found${what} (${w?.thickness.toFixed(3)} at x ${w?.at[0].toFixed(2)})`);
  check(c.thin.length === 1, `once, not once for each patch of it, and its 3 mm ones aren't${what} (${c.thin.length})`);
  check(!c.overhangs.length, `a tray standing on its floor has nothing hanging${what}`);
}
check(!printCheck([solid("tray", tray(60, 40, 30, 2, 2))]).thin.length, "2 mm walls pass at 2 mm");
check(printCheck([solid("tray", tray(60, 40, 30, 2, 2))], { wall: 3 }).thin.length > 0, "and are found at 3 mm");
{
  // two 1 mm fins on a block, one behind the other in one plane, are two walls
  const c = printCheck([solid("fins", [...box(0, 0, 0, 100, 40, 10), ...box(5, 20, 9, 45, 21, 40), ...box(55, 20, 9, 95, 21, 40)])]);
  check(c.thin.length === 2 && c.thin.every((x) => near(x.thickness, 1)), `two thin fins are two walls (${c.thin.length})`);
}
{
  // far from the origin, as a part beside a building may be
  const c = printCheck([solid("tray", moved(tray(60, 40, 30, 3, 1), 250_000, -90_000, 0))]);
  check(c.thin.length > 0 && near(c.thin[0].thickness, 1, 0.05), `the thin side is found 250 m out (${c.thin[0]?.thickness.toFixed(3)})`);
}
{
  const c = printCheck([solid("pin", prism(circle(0.6, 24), 0, 20))]);
  check(c.thin.length === 1 && near(c.thin[0].thickness, 1.2, 0.03), `a 1.2 mm pin is thin all through (${c.thin[0]?.thickness.toFixed(3)})`);
}
{
  // a T: a stem and a plate on it, drawn as one outline and pushed along y
  const t: V[] = [[-5, 0, 0], [5, 0, 0], [5, 0, 30], [20, 0, 30], [20, 0, 36], [-20, 0, 36], [-20, 0, 30], [-5, 0, 30]];
  const cap = (y: number): number[] => {
    const v = t.map((p): V => [p[0], y, p[2]]);
    return [...quad(v[0], v[1], v[2], v[7]), ...quad(v[7], v[2], [5, y, 36], [-5, y, 36]), ...quad(v[2], v[3], v[4], [5, y, 36]), ...quad(v[6], v[7], [-5, y, 36], v[5])];
  };
  const sides = t.flatMap((a, i) => {
    const b = t[(i + 1) % t.length];
    return quad(a, b, [b[0], 25, b[2]], [a[0], 25, a[2]]);
  });
  const T = [...cap(0), ...cap(25), ...sides];
  const c = printCheck([solid("T", T)]);
  check(!c.open.length, "the T is closed");
  check(c.overhangs.length === 2 && c.overhangs.every((o) => near(o.area, 375, 0.5) && near(o.at[2], 30) && near(o.angle, 90, 0.1) && near(o.size[0], 15) && near(o.size[1], 25)), `a T's two arms hang, 15 × 25 each (${c.overhangs.map((o) => `${o.area.toFixed(0)} mm² at z ${o.at[2]}`).join(", ")})`);
  check(!printCheck([solid("T", T)], { up: "-z" }).overhangs.length, "turned over it has nothing hanging");
  check(!printCheck([solid("T", T)], { up: "y" }).overhangs.length, "nor laid on its back");
}
for (const [angle, hangs] of [[40, false], [45, false], [60, true]] as const) {
  // a block leaning out over the bed at `angle` from upright
  const out = 20 * Math.tan((angle * Math.PI) / 180);
  const lean: number[] = box(0, 0, 0, 20, 20, 20).map((v, i, all) => (i % 3 === 0 && all[i + 2] > 0 ? v + out : v));
  check(printCheck([solid("lean", lean)]).overhangs.length > 0 === hangs, `a face leaning out ${angle}° ${hangs ? "hangs" : "passes"}`);
}
{
  const c = printCheck([solid("a", box(0, 0, 0, 20, 20, 20)), solid("b", box(15, 15, 5, 40, 40, 15)), solid("c", box(20, 0, 0, 40, 10, 20))]);
  const k = c.clashes[0];
  check(c.clashes.length === 1 && k.a === "a" && k.b === "b", `two blocks overlapping are found, two touching aren't (${c.clashes.map((x) => x.a + x.b).join(", ")})`);
  check(!!k && near(k.volume, 250, 25) && k.at[0] > 15 && k.at[0] < 20 && k.at[2] > 5 && k.at[2] < 15, `where they overlap, and by how much (${k?.volume.toFixed(0)} mm³)`);
}
{
  const plate = solid("plate", tube(20, 5, 0, 10));
  check(!printCheck([plate, solid("pin", prism(circle(4.8, 48), -5, 15))]).clashes.length, "a pin in a hole that clears it doesn't clash");
  const tight = printCheck([plate, solid("pin", prism(circle(5.3, 48), -5, 15))]).clashes;
  check(tight.length === 1 && near(tight[0].volume, 97, 40), `one 0.3 mm too big does (${tight[0]?.volume.toFixed(0)} mm³)`);
}
{
  // hollow: a box in a box, 1.5 mm walls
  const c = printCheck([solid("hollow", [...box(0, 0, 0, 30, 30, 30), ...box(1.5, 1.5, 1.5, 28.5, 28.5, 28.5)])]);
  check(c.thin.length > 0 && c.thin.every((w) => near(w.thickness, 1.5)), `a hollow box's walls are measured to the hollow (${c.thin[0]?.thickness.toFixed(3)})`);
  check(c.overhangs.length === 1 && near(c.overhangs[0].at[2], 28.5), "and the hollow's ceiling hangs");
  const inside = printCheck([solid("hollow", [...box(0, 0, 0, 30, 30, 30), ...box(5, 5, 5, 25, 25, 25)]), solid("ball", box(10, 10, 10, 20, 20, 20))]);
  check(!inside.clashes.length, "a part loose in the hollow doesn't clash");
}
{
  // one object of two blocks crossing: the face of one inside the other is no wall
  const c = printCheck([solid("cross", [...box(0, 0, 0, 30, 10, 10), ...box(29, 0, 0, 60, 10, 10)])]);
  check(!c.thin.length, `parts of one object overlapping by 1 mm make no thin wall (${c.thin.map((w) => w.thickness.toFixed(2)).join(", ")})`);
}
{
  const c = printCheck([solid("open", box(0, 0, 0, 10, 10, 1).slice(18)), solid("block", box(5, 5, 0, 30, 30, 20))]);
  check(c.open.length === 1 && c.open[0] === "open" && !c.thin.length, "a solid with a hole is said not to have been checked");
}
{
  // a 160,000-triangle tray wall and 200 blocks in a row
  const fine: number[] = [];
  const n = 200;
  for (const z of [0, 1]) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) fine.push(...quad([i, j, z], [i + 1, j, z], [i + 1, j + 1, z], [i, j + 1, z]));
  for (let i = 0; i < n; i++) for (const e of [0, n]) fine.push(...quad([i, e, 0], [i + 1, e, 0], [i + 1, e, 1], [i, e, 1]), ...quad([e, i, 0], [e, i + 1, 0], [e, i + 1, 1], [e, i, 1]));
  const t0 = performance.now();
  const c = printCheck([solid("sheet", fine), ...Array.from({ length: 200 }, (_, i) => solid(`b${i}`, box(i * 9, 500, 0, i * 9 + 10, 520, 20)))]);
  const ms = performance.now() - t0;
  check(c.thin.length > 0 && near(c.thin[0].thickness, 1), "a 1 mm sheet of 160,000 triangles is thin");
  check(c.clashes.length === 199, `200 blocks each 1 mm into the next clash 199 times (${c.clashes.length})`);
  check(ms < 8000, `in ${ms.toFixed(0)} ms`);
}

{
  // a group's parts, each on its own
  const part = (id: string, t: number[]): PrintSolid => ({ ...solid(id, t), group: "g" });
  const c = printCheck([part("base", box(0, 0, 0, 60, 40, 20)), part("lid", box(0, 0, 20, 60, 40, 21)), part("pin", box(20, 10, 15, 30, 20, 40))]);
  check(c.solids === 3 && c.thin.length === 1 && c.thin[0].id === "lid", `a 1 mm lid lying on its base is thin (${c.thin.map((t) => t.id)})`);
  check(c.clashes.length === 2 && c.clashes.every((k) => k.a === "pin" || k.b === "pin"), `and a pin through both runs into both (${c.clashes.length})`);
}
{
  // one block brought in as a piece for each of its colours: open on their own, closed together
  const block = box(0, 0, 0, 60, 40, 20);
  const far = moved(tray(60, 40, 30, 3, 1), 200, 0, 0);
  const cut = (id: string, t: number[], a: number, b: number): PrintSolid => ({ id, triangles: new Float32Array(t.slice(a, b)), group: "g" });
  const one = printCheck([cut("red", block, 0, 36), cut("blue", block, 36, block.length)]);
  check(one.solids === 1 && !one.open.length && !one.thin.length, `a block in two colours is one solid (${one.solids}, ${one.open.length} open)`);
  const two = printCheck([cut("red", block, 0, 36), cut("blue", block, 36, block.length), cut("a", far, 0, 90), cut("b", far, 90, far.length)]);
  check(two.solids === 2 && !two.open.length && two.thin.length === 1 && near(two.thin[0].thickness, 1), `two such solids are two, and the thin one is found (${two.solids}, ${two.thin.length} thin)`);
  const holed = printCheck([cut("red", block, 0, 36), cut("blue", block, 36, block.length), cut("bad", far, 0, 90)]);
  check(holed.solids === 2 && holed.open.join() === "bad", `one with a hole is still said to have one, and only it (${holed.open.join()})`);
  const loose = printCheck([{ ...cut("red", block, 0, 36), group: undefined }, { ...cut("blue", block, 36, block.length), group: undefined }]);
  check(loose.open.length === 2, "objects that aren't in one group aren't joined");
}

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
