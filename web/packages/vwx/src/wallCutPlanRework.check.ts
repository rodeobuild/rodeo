// Checks vwx.wasm's op 1450 (rust/src/wall_rework.rs, the rework of a wall's plan parts: its holes closed, then cut) against
// wallCutPlan.ts's reworkPlanTs, to the bit: seeded made-up walls (a polygon for the whole wall, per component polygons,
// top and bottom lines, jambs, diagonals, duplicated lines, a few duplicated ids), holes of every kind (zero-width, at the
// wall's ends, past the wall, overlapping, on grid steps, off grid), closes with trims of 60, 0 and 19, and cuts. Then the
// time of both sides for a wall of 50 openings, cut and then closed. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/wallCutPlanRework.check.ts </dev/null
// (REWORK_ROUNDS, default 2,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { reworkPlan, reworkPlanTs, type ReworkHole, type ReworkPart } from "./wallCutPlan.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.REWORK_ROUNDS ?? 2000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, changed: 0, handedOver: 0, errors: 0 };

const rnd = rng(0x5eed1450);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

/** the TypeScript's answer and the module's must agree, parts in order, points to the bit */
function compare(parts: ReworkPart[], closes: ReworkHole[], cuts: ReworkHole[], label: string): void {
  counts.compared++;
  let want: ReworkPart[] | undefined;
  let wantErr: string | undefined;
  try {
    want = reworkPlanTs(parts, closes, cuts, 60);
    if (want.length !== parts.length || want.some((q, i) => q.id !== parts[i]?.id)) counts.changed++;
  } catch (e) {
    wantErr = (e as Error).message;
  }
  let got: unknown;
  try {
    got = wasm.strict(1450, [parts, closes, cuts, 60]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    got = { err: (e as Error).message };
  }
  if (wantErr !== undefined) {
    counts.errors++;
    if (typeof got === "object" && got !== null && "err" in got && (got as { err: string }).err === wantErr) return;
    failures++;
    if (shown.length < 40) shown.push(`${label}: TypeScript threw ${wantErr}, module gave ${JSON.stringify(got)?.slice(0, 80)}`);
    return;
  }
  const d = differ(got, want);
  if (d) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: ${d}`);
  }
  // the routed function, as the editor calls it
  const routed = reworkPlan(parts, closes, cuts, 60);
  const dr = differ(routed, want);
  if (dr) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: routed ${dr}`);
  }
}

/** a made-up wall plan: per component a polygon (the whole wall, or a ring of points) and lines, in some groups */
function randomPlan(): ReworkPart[] {
  const parts: ReworkPart[] = [];
  const L = range(500, 6000);
  const t = range(50, 300);
  const grid = rnd() < 0.4;
  const q = (v: number): number => (grid ? Math.round(v / 100) * 100 : v);
  const group = (): string => pick(["wall|polygon", "wall|line", "wall|polygon|b", "other"]);
  const comps = int(1, 4);
  const add = (id: string, kind: "polygon" | "line", pts: { x: number; y: number }[]): void => {
    parts.push({ id, kind, group: group(), points: pts, like: id });
  };
  for (let c = 0; c < comps; c++) {
    const x0 = q(range(-200, L / 2));
    const x1 = q(range(L / 2, L + 300));
    const y0 = q(range(-t / 2, 0));
    const y1 = q(range(0, t / 2));
    if (rnd() < 0.3) {
      const k = int(4, 9);
      const pts: { x: number; y: number }[] = [];
      for (let i = 0; i < k; i++) pts.push({ x: q(range(x0, x1)), y: q(range(y0, y1)) });
      add(`poly${c}`, "polygon", pts);
    } else {
      add(`poly${c}`, "polygon", [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
    }
    if (rnd() < 0.8) add(`top${c}`, "line", [{ x: x0, y: y1 }, { x: x1, y: y1 }]);
    if (rnd() < 0.8) add(`bot${c}`, "line", [{ x: x0, y: y0 }, { x: x1, y: y0 }]);
    if (rnd() < 0.5) {
      const jx = q(range(0, L));
      add(`jamb${c}`, "line", [{ x: jx, y: y0 }, { x: jx, y: y1 }]);
    }
    if (rnd() < 0.2) add(`diag${c}`, "line", [{ x: q(range(0, L)), y: q(range(-t, t)) }, { x: q(range(0, L)), y: q(range(-t, t)) }]);
    if (rnd() < 0.1) add(`dup${c}`, "line", [{ x: x0, y: y1 }, { x: x1, y: y1 }]);
  }
  // a few parts sharing an id (the records' ids are unique; this checks the rework reads the same either way)
  if (rnd() < 0.05 && parts.length > 1) parts[int(1, parts.length - 1)]!.id = parts[0]!.id;
  return parts;
}

/** holes of every kind over a wall of length L */
function randomHoles(L: number, n: number): ReworkHole[] {
  const out: ReworkHole[] = [];
  for (let i = 0; i < n; i++) {
    const kind = rnd();
    const a0 = kind < 0.1 ? 0 : kind < 0.2 ? L : kind < 0.3 ? -100 : kind < 0.4 ? range(-200, L) : rnd() < 0.5 ? Math.round(range(-200, L) / 100) * 100 : range(-200, L);
    let a1 = rnd() < 0.1 ? a0 : a0 + pick([100, 900, 2000, range(50, 2500)]);
    if (rnd() < 0.05) a1 = L + 300;
    // some cut component by component, one now and then whole in the plan
    const bands =
      rnd() < 0.3
        ? [-150, -50, 10, 60].slice(0, int(2, 4)).map((y0, k, all) => {
            const inset = pick([0, 0, 40, 19.5, -12]);
            return { y0, y1: all[k + 1] ?? 150, a0: a0 + inset, a1: rnd() < 0.15 ? a0 + inset : a1 - inset };
          })
        : undefined;
    out.push({ a0, a1, ...(bands ? { bands } : {}) });
  }
  return out;
}

for (let round = 0; round < ROUNDS; round++) {
  const parts = randomPlan();
  const L = range(500, 6000);
  const closes = randomHoles(L, int(0, 3));
  const cuts = randomHoles(L, int(0, 4));
  compare(parts, closes, cuts, `wall ${round}`);
  // the same wall closed and cut from its own cuts, the way a move and a resize run
  if (round % 4 === 0) compare(parts, [], cuts, `wall ${round} cut only`);
  if (round % 5 === 0) compare(parts, closes, [], `wall ${round} close only`);
}
compare([], [], [], "no parts");
compare([], [{ a0: 0, a1: 100 }], [{ a0: 0, a1: 100 }], "no parts, holes");

console.log(`wall rework: ${counts.compared} made-up walls, ${counts.changed} with parts changed, ${counts.errors} TypeScript throws, ${counts.handedOver} handed over`);
for (const s of shown) console.log(`  ${s}`);

// the time: a wall of 50 openings, cut from the whole wall and then closed, TypeScript's loop against the module
const holes: ReworkHole[] = Array.from({ length: 50 }, (_, i) => ({ a0: 200 + i * 110, a1: 200 + i * 110 + 60 }));
const L = 6000;
const wall: ReworkPart[] = [
  { id: "poly", kind: "polygon", group: "wall|polygon", points: [{ x: 0, y: -150 }, { x: L, y: -150 }, { x: L, y: 150 }, { x: 0, y: 150 }], like: "poly" },
  { id: "top", kind: "line", group: "wall|line", points: [{ x: 0, y: 150 }, { x: L, y: 150 }], like: "top" },
  { id: "bot", kind: "line", group: "wall|line", points: [{ x: 0, y: -150 }, { x: L, y: -150 }], like: "bot" },
];
const timeOf = (f: () => unknown): number => {
  const a = performance.now();
  f();
  return performance.now() - a;
};
const tsCut = timeOf(() => reworkPlanTs(wall, [], holes));
const tsCutWarm = Math.min(...[0, 1].map(() => timeOf(() => reworkPlanTs(wall, [], holes))));
const cutWall = reworkPlanTs(wall, [], holes);
const tsClose = timeOf(() => reworkPlanTs(cutWall, holes, []));
const modCut = timeOf(() => reworkPlan(wall, [], holes));
const modCutWarm = Math.min(...[0, 1].map(() => timeOf(() => reworkPlan(wall, [], holes))));
const modClose = timeOf(() => reworkPlan(cutWall, holes, []));
console.log(`wall of 50 openings, cut: TypeScript ${tsCut.toFixed(2)} ms first, ${tsCutWarm.toFixed(2)} ms warm; module ${modCut.toFixed(2)} ms first, ${modCutWarm.toFixed(2)} ms warm`);
console.log(`wall of 50 openings, closed: TypeScript ${tsClose.toFixed(2)} ms; module ${modClose.toFixed(2)} ms`);

console.log(failures ? `FAILED: ${failures} differences` : "wall rework check passed");
if (failures) process.exitCode = 1;
