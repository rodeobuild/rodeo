// Checks the studies' animations (animate.ts) under Node. Run from web/:
//   npx tsx src/features/studies/animate.check.ts
// Every kind's sweeps make frames its settings take, from the first value to the last; every frame
// draws sound items inside one box; a bounce goes there and back; dates step by whole days; a
// Shadow Plan's own sweep moves one shadow through the day and a lunar month carries the moon once
// round. Nothing is drawn on screen.

import { addDays, drawFramesNow, planFrames, planProblem, sweepNumber, sweepsOf, sweepValue } from "./animate.ts";
import { moonPhase } from "@rodeo.build/astro/astro";
import { bounds, sound } from "@rodeo.build/site/draw";
import { studyKind, studyKinds } from "./engine.ts";
import "./kinds/index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

check(sweepNumber("time", "13:30") === 13.5 && sweepValue("time", 13.5) === "13:30" && sweepValue("time", 24) === "24:00" && sweepNumber("time", "soon") === null, "a time steps in hours and reads back as a clock time");
check(sweepValue("date", sweepNumber("date", "2026-12-30")! + 3) === "2027-01-02" && addDays("2024-02-27", 3) === "2024-03-01" && sweepNumber("date", "tomorrow") === null, "a date steps in days, over a year's end and a leap day");
check(sweepNumber("number", "0.25") === 0.25 && sweepNumber("number", "") === null && sweepValue("number", 1 / 3) === 0.333, "a number steps as it is");

let sweeps = 0;
let drawn = 0;
for (const kind of studyKinds()) {
  const list = sweepsOf(kind, {});
  sweeps += list.length;
  const bad: string[] = [];
  for (const sweep of list) {
    // a few frames of each: the first, the last and those between
    const plan = planFrames(sweep, sweep.from, sweep.to, Math.min(5, sweep.frames), sweep.bounce);
    const problem = planProblem(kind, plan);
    if (problem) {
      bad.push(`${sweep.label}: ${problem}`);
      continue;
    }
    const frames = drawFramesNow(kind, {}, plan);
    if (!frames) {
      bad.push(`${sweep.label}: no frames`);
      continue;
    }
    drawn += frames.items.length;
    frames.items.forEach((items, i) => {
      const why = sound(items);
      const b = bounds(items);
      if (why) bad.push(`${sweep.label} frame ${i}: ${why}`);
      else if (!b || b.x0 < frames.box.x0 - 1e-6 || b.y0 < frames.box.y0 - 1e-6 || b.x1 > frames.box.x1 + 1e-6 || b.y1 > frames.box.y1 + 1e-6) bad.push(`${sweep.label} frame ${i}: outside the box`);
    });
  }
  check(bad.length === 0, `${kind.label}: ${list.length} ways to animate it (${list.map((s) => s.label).slice(0, 4).join(", ")}${list.length > 4 ? ", …" : ""})${bad.length ? `: ${bad.slice(0, 3).join("; ")}` : ""}`);
}
check(sweeps > 60 && drawn > 250, `${sweeps} sweeps over ${studyKinds().length} kinds, ${drawn} frames drawn, each sound and inside its animation's box`);

// the sun through a day: sunrise to sunset on the study's date, the clock moving, the rest left alone
{
  const kind = studyKind("Rodeo Sun Path")!;
  const sweep = sweepsOf(kind, {}).find((s) => s.key === "field:Time")!;
  check(sweep.from === "03:30" && sweep.to === "20:30", `the Sun Path's clock runs from sunrise to sunset in London on 21 June by default: ${sweep.from} to ${sweep.to}`);
  const plan = planFrames(sweep, "06:00", "18:00", 25);
  check(plan.frames.length === 25 && plan.frames[0].Time === "06:00" && plan.frames[12].Time === "12:00" && plan.frames[24].Time === "18:00" && Object.keys(plan.frames[0]).length === 1, "25 frames from 06:00 to 18:00 step half an hour and change the time alone");
  const date = sweepsOf(kind, {}).find((s) => s.key === "field:Date")!;
  const year = planFrames(date, date.from, date.to, date.frames);
  check(year.frames.length === 53 && year.frames[0].Date === "2026-06-21" && year.frames[52].Date === "2027-06-20" && year.frames[1].Date === "2026-06-28", `its date runs a year, a week a frame: ${year.frames[0].Date}, ${year.frames[1].Date} … ${year.frames[52].Date}`);
  check(plan.captions[12] === "12:00" && year.captions[0] === "21 June 2026" && year.captions.length === 53, `frames are labelled with their step: "${plan.captions[12]}", "${year.captions[0]}"`);
  const few = planFrames(date, "2026-06-21", "2026-06-24", 30);
  check(few.frames.length === 4, "a date never steps by less than a day: 4 days make 4 frames however many are asked for");
  let refused = false;
  try {
    planFrames(sweep, "dawn", "18:00", 10);
  } catch {
    refused = true;
  }
  check(refused && planFrames(sweep, "06:00", "18:00", 9999).frames.length === 240 && planFrames(sweep, "06:00", "18:00", 0).frames.length === 2, "an end that isn't a time is refused, and the frames are kept between 2 and 240");
  // never animated: the figure's size and the clock's offset
  check(!sweepsOf(kind, {}).some((s) => ["field:Size", "field:TextSize", "field:UtcOffset", "field:Longitude"].includes(s.key)) && sweepsOf(kind, {}).some((s) => s.key === "field:Latitude"), "its size and its clock's offset are not offered; its latitude is");
}

// a Shadow Plan: one shadow at a time, From and To moving together
{
  const kind = studyKind("Rodeo Shadow Plan")!;
  const list = sweepsOf(kind, {});
  const day = list[0];
  const plan = planFrames(day, day.from, day.to, 13);
  check(day.key === "day" && plan.frames.length === 13 && plan.frames.every((f) => typeof f.Only === "string" && f.Mode === "shadows" && f.Outlines === true && !("From" in f)) && plan.frames[0].Only === "09:00" && plan.frames[12].Only === "15:00", "the Shadow Plan's own sweep moves one shadow from 09:00 to 15:00, with what casts it outlined");
  // the title, legend, north and scale bar hold still: every frame's texts and lines other than the shadow's own are where the first frame's are
  const still = (items: readonly unknown[]): string => JSON.stringify((items as { kind: string; text?: string; at?: unknown; a?: unknown; b?: unknown }[]).filter((i) => (i.kind === "text" && !/^\d\d:\d\d/.test(i.text ?? "")) || i.kind === "line").map((i) => [i.kind, i.at ?? i.a, i.b]));
  const framesNow = drawFramesNow(kind, { Look: "clean" }, plan)!;
  check(framesNow.items.every((it) => still(it) === still(framesNow.items[0])) && still(framesNow.items[0]).length > 50, "its title, north mark and scale bar stay where they are from frame to frame");
  const frames = drawFramesNow(kind, {}, plan)!;
  const fills = frames.items.map((items) => items.filter((i) => i.kind === "path" && i.fill).length);
  check(fills.every((n) => n >= 2 && n <= 12) && JSON.stringify(frames.items[0]) !== JSON.stringify(frames.items[12]), `each frame has one time's shadows (${Math.min(...fills)} to ${Math.max(...fills)} filled shapes) and the first differs from the last`);
  check(!sweepsOf(kind, { Mode: "hours" }).some((s) => s.key === "field:Step") && list.some((s) => s.key === "field:Step"), "a setting that is hidden is not offered (Every, in the hours map)");
}

// a block pulled apart and set down again
{
  const kind = studyKind("Rodeo Ground Block")!;
  const apart = sweepsOf(kind, {})[0];
  const plan = planFrames(apart, apart.from, apart.to, 5, apart.bounce);
  check(apart.bounce === true && plan.at.join(" ") === "0 0.25 0.5 0.75 1 0.75 0.5 0.25", `a bounce goes there and back without repeating its ends: ${plan.at.join(" ")}`);
}

// a lunar month carries the moon once round
{
  const kind = studyKind("Rodeo Tide Forces")!;
  const month = sweepsOf(kind, { Date: "2026-01-18", Time: "19:52", UtcOffset: 0 })[0];
  const plan = planFrames(month, month.from, month.to, 60);
  const angles = plan.frames.map((f) => moonPhase(Date.parse(`${f.Date}T${f.Time}:00Z`)).angle);
  const turned = angles.slice(1).reduce((sum, a, i) => sum + ((a - angles[i] + 360) % 360), 0);
  check(month.key === "lunar-month" && plan.frames[0].Date === "2026-01-18" && plan.frames[0].Time === "19:52" && plan.frames[0].View === "date" && Math.abs(turned - 360) < 8, `a lunar month from the new moon of 18 January turns the moon ${turned.toFixed(1)}° in 60 frames (360), ending ${plan.frames[59].Date} ${plan.frames[59].Time}`);
  check(angles.slice(1).every((a, i) => (a - angles[i] + 360) % 360 > 3 && (a - angles[i] + 360) % 360 < 9), "each frame moves it on by 3 to 9 degrees");
  check(plan.captions[0] === "18 January 2026, 19:52" && plan.captions[59] === "17 February 2026, 07:52", `its frames are labelled with their day and time: "${plan.captions[0]}" … "${plan.captions[59]}"`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
