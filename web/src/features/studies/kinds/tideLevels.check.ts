// Checks the Tide Levels study under Node. Run from web/:
//   npx tsx src/features/studies/kinds/tideLevels.check.ts
// The five levels stay in order on paper, the beach's geometry follows its slope, the vertical
// exaggeration is a whole factor, the design level is MHWS plus the surge and the rise, the level
// names never overlap, and every shore builds sound items in every look and palette with its ground
// inside the section's box.

import { renderStudy, studyKinds } from "../engine.ts";
import { bounds, sound, type Box, type Item } from "@rodeo.build/site/draw";
import { PALETTES, type Look } from "@rodeo.build/site/style";
import { valuesOf } from "@rodeo.build/site/kind";
import { tideLevelsKind, crossing, designLevel, levelsOf, levelsOnPaper, shoreOf } from "./tideLevels.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const kindOf = studyKinds().find((k) => k.name === tideLevelsKind.name) ?? tideLevelsKind;
const valuesFor = (given: Record<string, string | number | boolean>) => valuesOf(kindOf, given);
const draw = (given: Record<string, string | number | boolean>, look: Look = "scientific", palette = "ink"): Item[] =>
  renderStudy(kindOf, { Look: look, Palette: palette, ...given });

const overlap = (a: Box, b: Box): boolean => !(a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0);

// the five levels in order on paper
{
  const pairs: [number, number][] = [[4.8, 2.2], [0.3, 0.1], [12, 6], [2, 2]];
  for (const [spring, neap] of pairs) {
    const shore = shoreOf(valuesFor({ SpringRange: spring, NeapRange: neap }), 180);
    const y = Object.fromEntries(levelsOnPaper(shore).map((l) => [l.key, l.y]));
    const strict = y.MHWS > y.MHWN && y.MHWN > y.MSL && y.MSL > y.MLWN && y.MLWN > y.MLWS;
    const loose = y.MHWS >= y.MHWN && y.MHWN >= y.MSL && y.MSL >= y.MLWN && y.MLWN >= y.MLWS;
    const label = `spring ${spring}, neap ${neap}`;
    if (spring === neap) check(loose && y.MHWS === y.MHWN, `${label}: the levels run MHWS = MHWN > MSL > MLWN = MLWS on paper (neaps equal springs, so the pairs coincide)`);
    else check(strict, `${label}: MHWS ${y.MHWS.toFixed(2)} > MHWN ${y.MHWN.toFixed(2)} > MSL ${y.MSL.toFixed(2)} > MLWN ${y.MLWN.toFixed(2)} > MLWS ${y.MLWS.toFixed(2)} mm`);
  }
}

// the beach: the horizontal distance between MHWS and MLWS is the range times the slope, and the exaggeration scales height alone
{
  const v = valuesFor({ SpringRange: 4.8, NeapRange: 2.2, Slope: 12, Shore: "beach" });
  const shore = shoreOf(v, 180);
  const lv = levelsOf(v);
  const xH = crossing(shore.profile, lv.mhws);
  const xL = crossing(shore.profile, lv.mlws);
  const paper = (xL - xH) * shore.across;
  check(Math.abs(paper - 4.8 * 12 * shore.across) < 1e-9, `beach 1 in 12, springs 4.8 m: MHWS to MLWS covers ${(xL - xH).toFixed(2)} m (57.6 m) = ${paper.toFixed(2)} mm on paper`);
  const vertical = (lv.mhws - lv.mlws) * shore.up;
  const k = shore.exaggeration;
  check(Math.abs(vertical - k * 4.8 * shore.across) < 1e-9 && k === 5, `vertical exaggerated ×${k} (the beach is flatter than 1 in 4 otherwise): ${vertical.toFixed(2)} mm for the 4.8 m range`);
  const flat = shoreOf(valuesFor({ SpringRange: 4.8, NeapRange: 2.2, Shore: "wall" }), 180);
  check(flat.exaggeration === 1 && Math.abs(flat.up - flat.across) < 1e-12, "a sea wall is drawn to one scale both ways (no exaggeration)");
}

// the design level
{
  const lv = levelsOf(valuesFor({ SpringRange: 4.8, NeapRange: 2.2 }));
  const d = designLevel(lv, 0.8, 0.45);
  check(d !== null && Math.abs(d - (lv.mhws + 0.8 + 0.45)) < 1e-12 && d.toFixed(2) === "6.63", `the design level is MHWS + surge + rise: ${d?.toFixed(2)} m`);
  check(designLevel(lv, 0, 0) === null, "no design level when the surge and the rise are both 0");
  const isDesignName = (items: Item[]): boolean => items.some((it) => it.kind === "text" && it.text.startsWith("Design level"));
  // the design level's line is the palette's accent, and only it
  const accentLine = (items: Item[]): boolean => items.some((it) => it.kind === "line" && it.pen.color === PALETTES[0].accent);
  const on = draw({ SpringRange: 4.8, NeapRange: 2.2, Surge: 0.8, Rise: 0.45 });
  const off = draw({ SpringRange: 4.8, NeapRange: 2.2 });
  check(isDesignName(on) && accentLine(on) && !isDesignName(off) && !accentLine(off), "the design level's line and name appear only when the surge or the rise is above 0");
}

// the level names never overlap, at two sizes and for each pair of ranges
{
  const pairs: [number, number][] = [[4.8, 2.2], [0.3, 0.1], [12, 6], [2, 2]];
  for (const size of [180, 70]) for (const [spring, neap] of pairs) {
    const given = { SpringRange: spring, NeapRange: neap, Size: size, Surge: 0.8, Rise: 0.45 };
    const items = renderStudy(kindOf, { Look: "scientific", Palette: "ink", ...given });
    const shore = shoreOf(valuesFor(given), size);
    const right = shore.width * shore.across;
    const names = items.filter((it): it is Extract<Item, { kind: "text" }> => it.kind === "text" && it.at.x > right && /^(MHWS|MHWN|MSL|MLWN|MLWS|Design|Chart)/.test(it.text));
    const boxes = names.map((t) => ({ name: t.text, box: bounds([t])! }));
    let clash = "";
    for (let i = 0; i < boxes.length && !clash; i++) for (let j = i + 1; j < boxes.length; j++) if (overlap(boxes[i].box, boxes[j].box)) { clash = `${boxes[i].name} / ${boxes[j].name}`; break; }
    check(names.length >= 5 && !clash, `level names do not overlap: ${spring} and ${neap} at Size ${size} (${names.length} names${clash ? `, clash ${clash}` : ""})`);
  }
}

// the shores: sound in every look and palette, and their ground inside the section's box
{
  const cases: Record<string, string | number | boolean>[] = [
    {},
    { Shore: "wall" },
    { Shore: "estuary" },
    { Shore: "wall", Surge: 0.8, Rise: 0.45 },
    { Shore: "estuary", Surge: 6, Rise: 5, Crest: 2 },
    { Shore: "beach", Slope: 2, Crest: 0.3 },
    { Shore: "beach", Slope: 100 },
    { SpringRange: 0.1, NeapRange: 0.05, Shore: "estuary" },
    { SpringRange: 16, NeapRange: 16, Shore: "wall" },
    { Latitude: -33.9, Shore: "beach" },
    { Size: 20 },
    { Size: 2000, Shore: "estuary" },
  ];
  const looks: Look[] = ["scientific", "clean", "abstract"];
  let bad = "";
  let count = 0;
  for (const given of cases) for (const look of looks) for (const pal of PALETTES) {
    const items = renderStudy(kindOf, { Look: look, Palette: pal.key, ...given });
    count++;
    const problem = sound(items);
    if (problem && !bad) bad = `${JSON.stringify(given)} ${look} ${pal.key}: ${problem}`;
    if (look === "abstract" && items.some((it) => it.kind === "text")) bad ||= `abstract has text: ${JSON.stringify(given)}`;
    if (items.length > 1500) bad ||= `too many items: ${items.length}`;
  }
  check(!bad, bad ? `a build failed: ${bad}` : `${count} builds (shores x looks x palettes) are sound; the abstract look has no text`);

  let outside = "";
  for (const shore of ["beach", "wall", "estuary"]) for (const spring of [0.1, 4.8, 16]) {
    const given = { Shore: shore, SpringRange: spring, NeapRange: Math.min(2.2, spring) };
    const sh = shoreOf(valuesFor(given), 180);
    const H = (sh.top - sh.bottom) * sh.up;
    const W = sh.width * sh.across;
    const items = draw(given);
    // the first filled path is the ground: its points must lie in the box
    const ground = items.find((it) => it.kind === "path" && it.fill !== undefined && it.points.length >= 4);
    if (ground && ground.kind === "path") {
      const bad2 = ground.points.some((p) => p.x < -1e-6 || p.x > W + 1e-6 || p.y < -1e-6 || p.y > H + 1e-6);
      if (bad2 && !outside) outside = `${shore} at spring ${spring}`;
    } else outside ||= `${shore} has no ground polygon`;
  }
  check(!outside, outside ? `the ground leaves the section's box: ${outside}` : "the ground polygon of each shore lies inside the section's box, at three spring ranges");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
