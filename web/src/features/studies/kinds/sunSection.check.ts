// Checks the Sun Section under Node. Run from web/:
//   npx tsx src/features/studies/kinds/sunSection.check.ts
// The profile angle and the beam through the window are checked against worked numbers: where the
// upper and lower rays land, how far the sun reaches, when an overhang blocks it, and how much of the
// window it shades. The sun's dates for the year and place, the beams' places in the room, the labels'
// boxes, and that every look, palette and hard setting draws sound items.

import { sunSky, utc } from "@rodeo.build/astro/astro";
import { bounds, pt, sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { instant } from "@rodeo.build/site/kit";
import { LOOKS, PALETTES } from "@rodeo.build/site/style";
import { beamOf, blockedStop, layoutOf, paperOf, profileAngle, sectionOf, seasonDays, shadeOf, sunSection, WALL, type Section } from "./sunSection.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const ITEM_LIMIT = 200;

// the profile angle: the sun's angle in the section, null when no sun is in front of the wall
{
  const cases: [number, number, number, number | null][] = [
    [40, 180, 180, 40],
    [40, 240, 180, 59.21],
    [40, 120, 180, 59.21],
    [40, 270, 180, null],
    [40, 0, 180, null],
    [-5, 180, 180, null],
  ];
  const got = cases.map(([alt, az, facing]) => profileAngle(alt, az, facing));
  const ok = cases.every(([, , , want], i) => (want === null ? got[i] === null : got[i] !== null && near(got[i] as number, want, 0.01)));
  check(ok, `the profile angle: ${cases.map((c, i) => `(${c[0]}, ${c[1]}, ${c[2]}) → ${got[i] === null ? "none" : (got[i] as number).toFixed(2)}`).join("; ")}`);
}

// the beam through the window, in metres, at a profile angle
const room = (sill: number, head: number, overhang: number, depth = 6, height = 2.7): Section => ({ depth, height, sill, head, overhang });
{
  const a = beamOf(room(0, 2, 0), 45);
  check(a !== null && near(a.penetration, 1.7, 1e-9) && a.floor !== null && near(a.floor[0], 0.3, 1e-9) && near(a.floor[1], 2, 1e-9), `sill 0, head 2, no overhang, 45°: the floor is lit from ${a?.floor?.[0].toFixed(2)} m to ${a?.floor?.[1].toFixed(2)} m, reaching ${a?.penetration.toFixed(2)} m (1.70)`);
  const b = beamOf(room(1, 2, 0), 45);
  check(b !== null && b.floor !== null && near(b.floor[0], 1.3, 1e-9) && near(b.floor[1], 2, 1e-9) && near(b.penetration, 1.7, 1e-9), `sill 1, head 2, no overhang, 45°: the floor is lit from ${b?.floor?.[0].toFixed(2)} m to ${b?.floor?.[1].toFixed(2)} m (1.30 to 2.00), reaching ${b?.penetration.toFixed(2)} m (1.70)`);
  const c = beamOf(room(1, 2, 1), 45);
  check(c === null, `sill 1, head 2, overhang 1, 45°: ${c === null ? "no direct sun gets in" : "sun gets in"} (the ray is at 0.7 m at the wall, under the 1 m sill)`);
  const d = beamOf(room(0.9, 2.1, 0, 6, 2.7), 15);
  check(d !== null && d.wall !== null && near(d.wall[1], 2.1 - 6.3 * Math.tan((15 * Math.PI) / 180), 1e-6) && near(d.penetration, 6, 1e-9) && d.floor !== null && near(d.floor[0], 0.3 + 0.9 / Math.tan((15 * Math.PI) / 180), 1e-9), `sill 0.9, head 2.1, 15° in a 6 m room: the back wall is lit to ${d?.wall?.[1].toFixed(3)} m (0.412), the sun reaches the full 6 m, the floor is lit from ${d?.floor?.[0].toFixed(3)} m (3.659)`);
  const share = (ov: number, p: number): number => shadeOf(room(0.9, 2.1, ov), p);
  check(near(share(0.6, 45), 0.5, 1e-9) && near(share(0.6, 70), 1, 1e-9) && share(0, 45) === 0, `the overhang shades ${share(0.6, 45).toFixed(3)} of the window at 45° (0.5), ${share(0.6, 70).toFixed(3)} at 70° (1), and ${share(0, 45)} with none (0)`);
}

// a blocked ray: the sill's grazing ray followed back outside until the building stops it
{
  const june = sectionOf({ depth: 6, height: 2.7, sill: 0.9, head: 2.1, overhang: 0.6 });
  const p61 = 61.9;
  const stop = blockedStop(june, p61);
  check(beamOf(june, p61) === null && stop !== null && stop.y >= 2.1 - 1e-9 && stop.x >= -0.6 - 1e-9 && stop.x <= 1e-9, `June at 61.9° with a 0.6 m overhang is blocked: the ray stops on the overhang at (${stop?.x.toFixed(3)}, ${stop?.y.toFixed(3)}) m (x between -0.6 and 0, y at or above 2.1)`);
  const open = sectionOf({ depth: 6, height: 2.7, sill: 0, head: 2, overhang: 0 });
  check(beamOf(open, 45) !== null && blockedStop(open, 45) === null, "with no overhang and a sun that gets in, the ray is not blocked");
  const edge = sectionOf({ depth: 6, height: 2.7, sill: 1, head: 2, overhang: 1 });
  const e = blockedStop(edge, 45);
  check(e !== null && near(e.x, -0.7, 1e-9) && near(e.y, 2, 1e-9), `sill 1, head 2, overhang 1, 45°: blocked, the ray stops on the overhang's underside at (${e?.x.toFixed(3)}, ${e?.y.toFixed(3)}) (-0.700, 2.000)`);
}

// the sun's dates and angles in London and Sydney
{
  const lon = seasonDays(2026, 51.5, 0);
  const at = (d: { year: number; month: number; day: number }, facing: number, lat: number, long: number, zone: number, hour: number): number | null => {
    const s = sunSky(instant(d, hour, zone), lat, long);
    return profileAngle(s.altitude, s.azimuth, facing);
  };
  const sumP = at(lon.summer, 180, 51.5, -0.13, 0, 12);
  const eqP = at(lon.equinox, 180, 51.5, -0.13, 0, 12);
  const winP = at(lon.winter, 180, 51.5, -0.13, 0, 12);
  check(lon.summer.month === 6 && lon.winter.month === 12 && sumP !== null && near(sumP, 61.9, 0.6) && eqP !== null && near(eqP, 38.5, 0.6) && winP !== null && near(winP, 15.1, 0.6), `London facing 180 at 12:00: ${lon.summer.day} June ${sumP?.toFixed(1)}° (61.9), equinox ${lon.equinox.day} March ${eqP?.toFixed(1)}° (38.5), ${lon.winter.day} December ${winP?.toFixed(1)}° (15.1)`);
  const north = at({ year: 2026, month: 12, day: 21 }, 0, 51.5, -0.13, 0, 12);
  check(north === null, `London facing north (0) at 12:00 on 21 December: ${north === null ? "no sun" : north.toFixed(1)}`);
  const syd = seasonDays(2026, -33.87, 10);
  const sydJune = at({ year: 2026, month: 6, day: 21 }, 0, -33.87, 151.21, 10, 12);
  check(syd.summer.month === 12 && syd.winter.month === 6 && sydJune !== null && near(sydJune, 32.5, 1.5), `Sydney: the summer colour falls on ${syd.summer.day} December; facing north at 12:00 on 21 June the profile angle is ${sydJune?.toFixed(1)}° (about 32.5)`);
}

// every beam lies inside the room, for depths, overhangs and latitudes, through a year of days
{
  let beams = 0;
  let outside = 0;
  let worst = 0;
  for (const lat of [51.5, -33.9, 0, 69.6]) {
    for (const depth of [2, 6, 40]) {
      for (const ov of [0, 0.6, 6]) {
        const sec = sectionOf({ depth, height: 2.7, sill: 0.9, head: 2.1, overhang: ov });
        const layout = layoutOf(sec.depth, sec.overhang, 170);
        const lo = paperOf(layout, pt(WALL, 0));
        const hi = paperOf(layout, pt(WALL + sec.depth, sec.height));
        for (let day = 0; day < 365; day += 3) {
          for (const hour of [9, 12, 15]) {
            const ms = utc(2026, 1, 1, 0) + day * 86_400_000;
            const sky = sunSky(ms + (hour - 0) * 3_600_000, lat, 0);
            const p = profileAngle(sky.altitude, sky.azimuth, 90);
            const beam = p === null ? null : beamOf(sec, p);
            if (!beam) continue;
            beams++;
            for (const q of beam.polygon) {
              const s = paperOf(layout, q);
              const d = Math.max(lo.x - s.x, s.x - hi.x, lo.y - s.y, s.y - hi.y, 0);
              worst = Math.max(worst, d);
              if (d > 0.01) outside++;
            }
          }
        }
      }
    }
  }
  check(beams > 500 && outside === 0, `${beams} beams through the year at 4 latitudes, 3 depths and 3 overhangs: ${outside} points outside the room (worst ${worst.toFixed(4)} mm, allowed 0.01)`);
}

// the text boxes do not overlap in the scientific look
const boxOf = (it: Item): { x0: number; y0: number; x1: number; y1: number } => bounds([it]) ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
for (const size of [170, 80]) {
  for (const [facing, time] of [[180, "12:00"], [250, "16:00"]] as const) {
    const items = renderStudy(sunSection, { Look: "scientific", Size: size, Facing: facing, Time: time });
    const texts = items.filter((i): i is Extract<Item, { kind: "text" }> => i.kind === "text");
    let clash = "";
    for (let i = 0; i < texts.length && !clash; i++) {
      for (let j = i + 1; j < texts.length && !clash; j++) {
        const a = boxOf(texts[i]);
        const b = boxOf(texts[j]);
        if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) clash = `"${texts[i].text}" and "${texts[j].text}"`;
      }
    }
    check(clash === "", `scientific at Size ${size}, facing ${facing} at ${time}: ${texts.length} text items, ${clash === "" ? "none overlap" : `overlap: ${clash}`}`);
  }
}

// every look, palette, hand-drawn and hard setting: sound items, under the item limit, text as each look says
const hard: Record<string, string | number | boolean>[] = [
  {},
  { Latitude: -33.87, Longitude: 151.21, UtcOffset: 10, Facing: 0 },
  { Latitude: 69.6, Longitude: 18.9, Facing: 0 },
  { Latitude: 89.9 },
  { Latitude: -89.9 },
  { Size: 20 },
  { Size: 2000, RoomDepth: 40, Overhang: 6 },
  { RoomDepth: 2, RoomHeight: 2, Sill: 6, Head: 0.3, Overhang: 6 },
  { Head: 11.5, RoomHeight: 12, Sill: 0, Overhang: 0 },
  { Days: "date", Date: "2028-02-29", Time: "24:00" },
  { Facing: 360, Time: "0:00", Overhang: 0.05 },
];
let drawn = 0;
let problem = "";
let most = 0;
for (const look of LOOKS) {
  for (const pal of PALETTES) {
    for (const hand of [false, true]) {
      for (const [n, given] of hard.entries()) {
        const items = renderStudy(sunSection, { ...given, Look: look.value, Palette: pal.key, HandDrawn: hand });
        drawn++;
        most = Math.max(most, items.length);
        const s = sound(items);
        const texts = items.filter((i) => i.kind === "text").length;
        const textOk = look.value === "abstract" ? texts === 0 : look.value === "scientific" ? texts > 0 : true;
        if (!problem && (s !== null || items.length > ITEM_LIMIT || !textOk)) problem = `${look.value}, ${pal.key}, hand ${hand}, setting ${n}: ${s ?? `${items.length} items, ${texts} text`}`;
      }
    }
  }
}
check(problem === "", `${drawn} drawings (3 looks, ${PALETTES.length} palettes, hand-drawn or not, ${hard.length} hard settings) are sound, and at most ${most} items${problem ? `; first problem: ${problem}` : ""}`);

// the same settings give the same items each time
{
  const a = JSON.stringify(renderStudy(sunSection, { Look: "scientific", Days: "seasons" }));
  const b = JSON.stringify(renderStudy(sunSection, { Look: "scientific", Days: "seasons" }));
  check(a === b, `the same settings draw the same items twice (${a.length} characters of items)`);
}

// the day's sun at one clock time on the solstices and equinox, for a window facing south: three rays, three beams
{
  const items = renderStudy(sunSection, { Look: "scientific", Days: "seasons" });
  const polys = items.filter((i) => i.kind === "path" && i.fill !== undefined && i.closed).length;
  check(polys >= 3, `the default London drawing has ${polys} filled shapes (walls, overhang, and the beams of the days that get sun)`);
}

// the section's shape
{
  const sec: Section = sectionOf({ depth: 6, height: 2.7, sill: 9, head: 0.1, overhang: 0.6 });
  check(near(sec.sill, 2.5, 1e-9) && near(sec.head, 2.7, 1e-9), `a sill above the ceiling is brought under it: sill ${sec.sill} m, head ${sec.head} m (2.5 and 2.7)`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
