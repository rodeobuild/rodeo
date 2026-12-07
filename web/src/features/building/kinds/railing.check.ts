// Checks the Railing kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/railing.check.ts
// Builds the kind over paths and tests the solids (heights, closed parts, corners, gaps between the
// balusters measured from the built geometry), the Style presets through follow(), the cap on parts,
// and problem(). Infill spacing is tested directly through infillFit.

import { contextOf, renderBuilding } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { boundsOf, volume, type Built, type Face } from "../kit.ts";
import { infillFit, railing } from "./railing.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const kind: BuildingKind = railing;
const ctx = contextOf(50, "Millimeters");
type Given = Record<string, string | number | boolean>;
const path = (pts: { x: number; y: number }[]): string => JSON.stringify(pts);
const L_PATH = path([{ x: 0, y: 0 }, { x: 3600, y: 0 }, { x: 3600, y: 2400 }]);
const build = (given: Given): Built => renderBuilding(kind, given, ctx);
const part = (built: Built, role: string): Face[] => built.solids.find((p) => p.role === role)?.faces ?? [];
/** a face list split into the pieces a prism of four corners makes (six faces each) */
const pieces = (faces: Face[], per = 6): Face[][] => {
  const out: Face[][] = [];
  for (let i = 0; i < faces.length; i += per) out.push(faces.slice(i, i + per));
  return out;
};
const boxOf = (faces: Face[]) => boundsOf(faces)!;
const allSound = (built: Built): boolean => built.solids.every((p) => volume(p.faces) > 0);

// the spacing function itself
{
  const f = infillFit(1110, 32, 99);
  check(f.count === 8 && f.gap <= 99 && near(8 * 32 + 9 * f.gap, 1110), `infillFit: 8 balusters of 32 across 1110 leave even gaps of ${f.gap.toFixed(1)}`);
  const g = infillFit(1000, 12, 99);
  check(g.count === 9 && g.gap <= 99, "infillFit: 9 bars of 12 across 1000 leave gaps of at most 99");
  check(infillFit(50, 32, 99).count === 0 && infillFit(50, 32, 99).gap === 50, "infillFit: a clear run under the gap needs no pieces");
  let ok = true;
  for (let clear = 100; clear <= 6000; clear += 37)
    for (const size of [5, 12, 32, 90])
      for (const gap of [10, 50, 99, 200]) {
        const r = infillFit(clear, size, gap);
        const filled = r.count === 0 || near(r.count * size + (r.count + 1) * r.gap, clear, 1e-9);
        const capped = r.count === Math.floor(clear / size);
        if (!filled || r.gap < -1e-9 || (r.gap > gap + 1e-9 && !capped)) ok = false;
      }
  check(ok, "infillFit: for every run, piece and gap tried, the pieces fill the run with even gaps no more than the gap (unless the run cannot hold them)");
}

// the starting railing over the brief's path
{
  const built = build({ Path: L_PATH });
  check(built.data?.Length === ctx.len(6000), `Length is 6000 along the path (${built.data?.Length})`);
  check(built.data?.PostCount === "6", `6 posts: 4 on the first run and 3 on the second, the corner shared (${built.data?.PostCount})`);
  check(part(built, "Post").length === 6 * 6 && allSound(built), "every post is a closed solid; the six posts are six prisms");
  check(built.data?.InfillCount === "40", `40 balusters: 8 in each of 5 bays (${built.data?.InfillCount})`);
  check(part(built, "Baluster").length === 40 * 6, "each baluster is a closed square bar of six faces");
  check(allSound(built), "every part of the starting railing is closed, faces out");

  // every part within Bottom and Bottom + Height, pickets may go 50 above (none here)
  const inside = built.solids.every((p) => {
    const bb = boxOf(p.faces);
    return bb.min[2] >= -1e-6 && bb.max[2] <= 1100 + 1e-6;
  });
  check(inside, "every solid stands between Bottom and Bottom + Height (1100)");

  // balusters sit between the rails: bottom rail top (100 + 45) and top rail bottom (1100 - 45)
  const bal = pieces(part(built, "Baluster")).map(boxOf);
  check(bal.every((bb) => near(bb.min[2], 145) && near(bb.max[2], 1055)), "every baluster runs from the bottom rail's top to the top rail's underside");

  // the clear gaps along the first run, measured from the geometry: posts and balusters as intervals
  const posts = pieces(part(built, "Post")).map(boxOf);
  const run1 = [
    ...posts.filter((bb) => Math.abs((bb.min[1] + bb.max[1]) / 2) < 1 && (bb.min[0] + bb.max[0]) / 2 >= -1 && (bb.min[0] + bb.max[0]) / 2 <= 3601),
    ...bal.filter((bb) => Math.abs((bb.min[1] + bb.max[1]) / 2) < 1 && (bb.min[0] + bb.max[0]) / 2 > 0 && (bb.min[0] + bb.max[0]) / 2 < 3600),
  ].map((bb) => [bb.min[0], bb.max[0]] as const).sort((p, q) => p[0] - q[0]);
  let reach = -Infinity;
  let worstGap = 0;
  let overlap = false;
  for (const [lo, hi] of run1) {
    if (reach > -Infinity) {
      const gap = lo - reach;
      if (gap < -1e-6) overlap = true;
      worstGap = Math.max(worstGap, gap);
    }
    reach = Math.max(reach, hi);
  }
  check(run1.length === 4 + 3 * 8 && worstGap <= 99 + 1e-6 && !overlap, `on the first run, the widest clear gap is ${worstGap.toFixed(1)} (at most 99) and nothing overlaps a post`);

  // rails meet at the corner: the top rail runs from post face to post face on both runs
  const rail = boxOf(part(built, "Top Rail"));
  check(near(rail.min[0], 45) && near(rail.max[0], 3630) && near(rail.min[1], -30) && near(rail.max[1], 2355), "the top rail runs post face to post face: 45 to 3630 across x, -30 to 2355 across y");
  check(near(rail.min[2], 1055) && near(rail.max[2], 1100), "the top rail stands on the posts, its top at Height");
  const posts3 = part(built, "Post");
  check(near(boxOf(posts3).max[2], 1055), "the posts stop at Height less the rail's depth under a top rail");

  check(built.plan.some((p) => p.shape.kind === "text") === false, "no Mark: no text in plan");
}

// Bottom lifts everything
{
  const built = build({ Path: L_PATH, Bottom: 3000 });
  const bb = boxOf(built.solids.flatMap((p) => p.faces));
  check(near(bb.min[2], 3000) && near(bb.max[2], 4100), `Bottom 3000 lifts the railing by 3000 (${bb.min[2]} to ${bb.max[2]})`);
}

// Style presets through follow(): each writes its settings, Custom leaves them
{
  check(Object.keys(kind.follow!(valuesOf(kind, {}), [])).length === 0, "a change to other settings writes no preset");
  const preset = kind.follow!(valuesOf(kind, { Style: "Glass Balustrade" }), ["Style"]);
  check(preset.Infill === "Glass Panels" && preset.InfillMat === "Glass", "Glass Balustrade writes its infill");
  check(Object.keys(kind.follow!(valuesOf(kind, { Style: "Custom" }), ["Style"])).length === 0, "Custom writes nothing");
  const built = build({ Path: L_PATH, ...preset });
  check(built.data?.InfillCount === "5", `Glass Balustrade gives one panel per bay: 5 (${built.data?.InfillCount})`);
  const panels = pieces(part(built, "Glass Panel")).map(boxOf);
  check(panels.length === 5 && panels.every((bb) => near(bb.min[2], 50) && near(bb.max[2], 1030)), "each glass panel stands from the bottom rail's top to 20 under the top rail");
  check(allSound(built), "the glass railing is sound");
  const glassCount = pieces(part(built, "Glass Panel")).length;
  check(glassCount === 5 && part(built, "Baluster").length === 0, "a glass railing has no balusters");
}

// Closed
{
  const built = build({ Path: L_PATH, Closed: true });
  check(built.data?.Length === ctx.len(6000 + Math.hypot(3600, 2400)), `closed, the last corner runs back to the first (${built.data?.Length})`);
  check(built.data?.PostCount === "9", `closed: 3 + 2 + 4 posts (${built.data?.PostCount})`);
  check(allSound(built), "the closed railing is sound");
}
{
  const square = path([{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }, { x: 0, y: 3000 }]);
  const built = build({ Path: square, Closed: true });
  check(built.data?.PostCount === "12", "a closed square: four runs of three bays, 12 posts");
  check(allSound(built), "a closed square railing is sound");
  const rail = boxOf(part(built, "Top Rail"));
  check(near(rail.min[0], -30) && near(rail.max[0], 3030) && near(rail.min[1], -30) && near(rail.max[1], 3030), "a closed square's top rail goes all the way round, corners covered");
}

// a path with a 45 degree bend
{
  const bend = path([{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 5000, y: 2000 }]);
  const built = build({ Path: bend });
  check(built.data?.PostCount === "7" && allSound(built), `a 45 degree bend builds sound with 7 posts (${built.data?.PostCount})`);
  check(built.data?.Length === ctx.len(3000 + Math.hypot(2000, 2000)), "a 45 degree bend's length is its runs added up");
}

// every style, every infill, round posts and rails, under and over the height
{
  let ok = true;
  const details: string[] = [];
  for (const style of ["Timber Balustrade", "Glass Balustrade", "Steel Bars", "Cable Rail", "Picket Fence"]) {
    const preset = kind.follow!(valuesOf(kind, { Style: style }), ["Style"]);
    for (const infill of ["Balusters", "Glass Panels", "Horizontal Bars", "Cables", "Pickets", "None"]) {
      for (const shapes of [{ PostShape: "Square", RailShape: "Rectangular" }, { PostShape: "Round", RailShape: "Round" }]) {
        for (const top of [true, false]) {
          const given: Given = { Path: L_PATH, ...preset, Infill: infill, ...shapes, TopRail: top, Bottom: 200 };
          try {
            const built = build(given);
            const bb = boxOf(built.solids.flatMap((p) => p.faces));
            const limit = 200 + (preset.Height as number) + (infill === "Pickets" ? 50 : 0);
            if (!allSound(built) || bb.min[2] < 200 - 1e-6 || bb.max[2] > limit + 1e-6) {
              ok = false;
              details.push(`${style} / ${infill} / ${shapes.RailShape} top ${top}: sound ${allSound(built)}, z ${bb.min[2]} to ${bb.max[2]}`);
            }
          } catch (err) {
            ok = false;
            details.push(`${style} / ${infill}: ${(err as Error).message}`);
          }
        }
      }
    }
  }
  for (const line of details) console.log(`     ${line}`);
  check(ok, "every style, every infill, round and square posts and rails, with and without a top rail, builds sound within its height");
}

// the picket fence: boards 50 above the top rail, fixed on the outside of the rails
{
  const preset = kind.follow!(valuesOf(kind, { Style: "Picket Fence" }), ["Style"]);
  const built = build({ Path: L_PATH, ...preset });
  const pk = pieces(part(built, "Picket")).map(boxOf);
  check(pk.length > 0 && pk.every((bb) => near(bb.max[2], 1100) && near(bb.min[2], 100)), "pickets stand from the bottom rail's bottom to 50 above the top rail (1100)");
  const outside = pk.filter((bb) => (bb.min[1] + bb.max[1]) / 2 < -20 && (bb.min[0] + bb.max[0]) / 2 < 3600);
  check(outside.length > 0 && outside.every((bb) => near(bb.max[1], -30) && near(bb.min[1], -50)), "pickets on the first run sit 20 thick on the outside of the rails");
  check(built.data?.Length === ctx.len(6000), "the picket fence's length");
  check(allSound(built), "the picket fence is sound");
}

// too many parts: the gaps widen, the count stays near the cap
{
  const built = build({ Path: path([{ x: 0, y: 0 }, { x: 30000, y: 0 }]), InfillGap: 5 });
  const total = Number(built.data?.InfillCount) + Number(built.data?.PostCount);
  check(total <= 600, `a long railing with a tight infill gap stays under 600 parts (${total})`);
  check(allSound(built), "the widened railing is still sound");
}

// problem()
{
  const ok = (given: Given) => kind.problem!(valuesOf(kind, given));
  check(ok({ Path: L_PATH }) === null, "the starting railing is good");
  check(ok({ Path: L_PATH, Height: 200 }) !== null, "problem() refuses a Height under 300");
  check(ok({ Path: L_PATH, PostSpacing: 200 }) !== null, "problem() refuses a PostSpacing under 300");
  check(ok({ Path: path([{ x: 0, y: 0 }]) }) !== null, "problem() refuses a path of fewer than 2 corners");
  check(ok({ Path: path([{ x: 0, y: 0 }, { x: 900, y: 0 }]), Closed: true }) !== null, "problem() refuses a closed path of fewer than 3 corners");
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
