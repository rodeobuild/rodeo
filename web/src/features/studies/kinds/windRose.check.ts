// Checks the wind rose (windRose.ts) under Node. Run from web/:
//   npx tsx src/features/studies/kinds/windRose.check.ts
// The parser reads the shares and strong parts; the rose turns with north; its longest petal reaches
// the share on the nice scale; the prevailing wind is where the examples say; and every look,
// palette and example draws a sound picture with no two texts on each other.

import { bounds, sound, type Box, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { LOOKS, PALETTES, mix, palette } from "@rodeo.build/site/style";
import { EXAMPLES, niceMax, parseStrong, parseWinds, percentsOf, prevailingIndex, windRose } from "./windRose.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const DEFAULT = "6 5 6 5 6 5 6 7 9 11 13 10 8 6 5 5";
const FULL16 = ["north", "north-north-east", "north-east", "east-north-east", "east", "east-south-east", "south-east", "south-south-east", "south", "south-south-west", "south-west", "west-south-west", "west", "west-north-west", "north-west", "north-north-west"];

// the parser
{
  const a = parseWinds(DEFAULT);
  const sum = a.reduce((x, y) => x + y, 0);
  const pct = percentsOf(a, new Array(16).fill(0)).share;
  check(a.length === 16 && Math.abs(pct.reduce((x, y) => x + y, 0) - 100) < 1e-9 && prevailingIndex(a) === 10, `"${DEFAULT}" gives ${a.length} shares (sum ${sum}) as percentages summing to ${pct.reduce((x, y) => x + y, 0).toFixed(6)}, largest at index ${prevailingIndex(a)} (SW)`);
  const eight = parseWinds("10,20,30,40,10,20,30,40");
  check(eight.length === 8 && eight[3] === 40, `"10,20,30,40,10,20,30,40" gives ${eight.length} shares`);
  const fallback = parseWinds("1 2 3");
  check(fallback.length === 16 && fallback.join(" ") === DEFAULT.replace(/\s+/g, " "), `"1 2 3" falls back to the temperate table (${fallback.length} shares)`);
  const strong = parseStrong("1 2 3", 16);
  check(strong.length === 16 && strong.every((s) => s === 0), `a Strong of the wrong count is no strong wind (${strong.length} zeros)`);
  const clamped = percentsOf([10, 10, 10, 10, 10, 10, 10, 10], [50, 0, 0, 0, 0, 0, 0, 0]);
  check(Math.abs(clamped.strong[0] - clamped.share[0]) < 1e-9 && clamped.strong.slice(1).every((s) => s === 0), `a strong part above its share is clamped to the share (${clamped.strong[0].toFixed(2)} of ${clamped.share[0].toFixed(2)})`);
}

// the nice scale
{
  check(niceMax(13) === 15 && niceMax(24) === 25 && niceMax(7) === 10, `the nice maximum: 13% gives ${niceMax(13)}, 24% gives ${niceMax(24)}, 7% gives ${niceMax(7)}`);
}

// the picture's geometry, read from its items
const R = 55;
function petalsOf(items: readonly Item[], color: string): { mean: number; max: number }[] {
  const out: { mean: number; max: number }[] = [];
  for (const it of items) {
    if (it.kind !== "path" || !it.fill || it.fill.color !== color) continue;
    const pts = it.points.filter((p) => Math.hypot(p.x, p.y) > 1e-9);
    const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    // bearing clockwise from up, 0 to 360
    const mean = (((Math.atan2(mx, my) * 180) / Math.PI) + 360) % 360;
    out.push({ mean, max: Math.max(...pts.map((p) => Math.hypot(p.x, p.y))) });
  }
  return out;
}
{
  const accent = palette("ink").accent;
  const items0 = renderStudy(windRose, { Look: "abstract", Example: "temperate" }, { scale: 1, north: 0 });
  const p0 = petalsOf(items0, accent);
  const near = (a: number, b: number): boolean => Math.abs(((a - b + 540) % 360) - 180) < 2;
  check(p0.length === 16 && near(p0[0].mean, 0) && near(p0[4].mean, 90) && near(p0[8].mean, 180) && near(p0[12].mean, 270), `with north 0 the petals face N ${p0[0].mean.toFixed(1)}, E ${p0[4].mean.toFixed(1)}, S ${p0[8].mean.toFixed(1)}, W ${p0[12].mean.toFixed(1)} degrees`);
  const items30 = renderStudy(windRose, { Look: "abstract", Example: "temperate" }, { scale: 1, north: 30 });
  const p30 = petalsOf(items30, accent);
  check(near(p30[0].mean, 330) && near(p30[4].mean, 60), `with north 30 the N petal turns counter-clockwise to ${p30[0].mean.toFixed(1)} degrees (330 expected), E to ${p30[4].mean.toFixed(1)} (60)`);

  // the longest petal reaches the share on the scale, and no petal goes past the outer ring
  const shares = percentsOf(EXAMPLES[0].shares, EXAMPLES[0].strong).share;
  const expected = (R * Math.max(...shares)) / niceMax(Math.max(...shares));
  const maxR = Math.max(...items0.flatMap((it) => (it.kind === "path" && it.fill && (it.fill.color === accent || it.fill.color === mix(accent, palette("ink").ink, 0.45)) ? it.points.map((p) => Math.hypot(p.x, p.y)) : [0])));
  check(Math.abs(maxR - expected) < 0.01 && maxR <= R + 1e-9, `the longest petal reaches ${maxR.toFixed(2)} mm (R x ${Math.max(...shares).toFixed(2)}% / ${niceMax(Math.max(...shares))}% = ${expected.toFixed(2)}) and no petal goes past R=${R}`);
}

// the examples' facts
{
  const tp = EXAMPLES.find((e) => e.key === "temperate")!;
  const t = prevailingIndex(percentsOf(tp.shares, tp.strong).share);
  check(FULL16[t] === "south-west", `temperate's prevailing wind is from the ${FULL16[t]}`);
  const tr = EXAMPLES.find((e) => e.key === "trade")!;
  const ti = prevailingIndex(tr.shares);
  check(FULL16[ti] === "east" || FULL16[ti] === "east-north-east", `trade winds blow from the ${FULL16[ti]}`);
  const va = EXAMPLES.find((e) => e.key === "valley")!;
  const vs = [...va.shares].sort((a, b) => a - b);
  const median = (vs[7] + vs[8]) / 2;
  const peaks = va.shares.filter((s) => s >= 3 * median).length;
  check(peaks === 2, `valley: ${peaks} petals at least 3 times the median petal (median ${median}, largest ${Math.max(...va.shares)})`);
  const mon = EXAMPLES.find((e) => e.key === "monsoon")!;
  const mp = [...mon.shares].map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s).slice(0, 2).map((x) => x.i).sort((a, b) => a - b);
  check(mp.join(",") === "2,10", `monsoon's two peaks are ${FULL16[mp[0]]} and ${FULL16[mp[1]]}`);
}

// text: no two boxes overlap in the scientific look
function boxes(items: readonly Item[]): { box: Box; word: string }[] {
  const out: { box: Box; word: string }[] = [];
  for (const it of items) {
    if (it.kind !== "text") continue;
    const b = bounds([it]);
    if (b) out.push({ box: b, word: it.text });
  }
  return out;
}
const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 - 0.05 && b.x0 < a.x1 - 0.05 && a.y0 < b.y1 - 0.05 && b.y0 < a.y1 - 0.05;
for (const size of [110, 90]) {
  for (const ex of EXAMPLES.map((e) => e.key).concat("own")) {
    const items = renderStudy(windRose, { Look: "scientific", Example: ex, Size: size });
    const bs = boxes(items);
    const pairs: string[] = [];
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) if (overlaps(bs[i].box, bs[j].box)) pairs.push(`"${bs[i].word}" / "${bs[j].word}"`);
    check(pairs.length === 0, `scientific at Size ${size}, ${ex}: ${bs.length} texts, ${pairs.length} overlaps${pairs.length ? ` (${pairs.slice(0, 3).join("; ")})` : ""}`);
  }
}

// every look, palette, hand-drawn, and the hard settings
{
  const hard: Record<string, string | number | boolean>[] = [
    { Size: 20 }, { Size: 2000 }, { Size: 90 }, { Example: "own", Winds: "1 2 3" }, { Example: "own", Winds: "10,20,30,40,10,20,30,40", Strong: "1 2 3 4 5 6 7 8" },
    { Example: "own", Winds: DEFAULT, Strong: "0 0 0 0 0 0 1 1 1 2 4 3 2 1 0 0" }, { Calm: 90 }, { Calm: 0 }, { Rings: false, Arrow: false }, { Example: "calm", Calm: 0 },
  ];
  let most = 0;
  let problems = 0;
  for (const look of LOOKS) {
    for (const pal of PALETTES) {
      for (const hand of [false, true]) {
        for (const ex of EXAMPLES.map((e) => e.key).concat("own")) {
          const items = renderStudy(windRose, { Look: look.value, Palette: pal.key, HandDrawn: hand, Example: ex });
          const bad = sound(items);
          most = Math.max(most, items.length);
          if (bad || items.length >= 120) problems++;
          if (bad) console.log(`     ${bad}`);
          if (look.value === "abstract" && items.some((it) => it.kind === "text")) problems++;
          if (look.value === "scientific" && !items.some((it) => it.kind === "text")) problems++;
        }
      }
    }
  }
  check(problems === 0, `every look, palette (${PALETTES.length}), hand-drawn and example: sound, under 120 items, abstract has no text (most items ${most})`);
  for (const h of hard) {
    const items = renderStudy(windRose, { Look: "scientific", ...h });
    const bad = sound(items);
    check(bad === null && items.length < 120, `settings ${JSON.stringify(h)}: ${bad ?? `sound, ${items.length} items`}`);
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
