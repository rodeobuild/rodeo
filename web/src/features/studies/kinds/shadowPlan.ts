// Shadow Plan: the shadows the drawing's 3D model casts on the ground, in plan. Either the shadow
// at each of several times of a day, laid over one another (the classic shadow study), or how many
// hours of sun each part of the ground gets between two times. It reads the model's faces (walls,
// extrudes, solids, meshes: anything the 3D view shows) and lays the shadows where they fall, so it
// sits on the plan wherever it is placed. With no model to read (the gallery's picture) it shows a
// few blocks instead. Shadows fall on a level plane; ground that rises and falls is not followed.

import type { Pt } from "@rodeo.build/vwx";
import { sunSky } from "@rodeo.build/astro/astro";
import { bounds, circle, fill, line, pen, polygon, polyline, pt, text, type Item } from "../draw.ts";
import { registerStudy } from "../engine.ts";
import { parseTime, placeFields, placeOf, type BuildContext, type StudyKind, type Values } from "../kind.ts";
import { clock, dateLabel, deg, finish, instant, legend, northMark, placeLabel, zoneLabel, type LegendRow } from "../kit.ts";
import { fillTriangle, gridOver, traceRegions, withoutHoles, type Grid } from "@rodeo.build/astro/grid";

/** How many times an hour the sun is sampled when hours of sun are counted. */
const PER_HOUR = 6;
import { ground, mix, ramp } from "../style.ts";

const RAD = Math.PI / 180;
/** The sun lower than this is left out: its shadows run off any drawing. */
const LOWEST_SUN = 4;

/** The way to the sun in the drawing (x east and y north when north is up the page, z up), for an altitude, a bearing and the drawing's north. */
export function sunVector(altitude: number, azimuth: number, north: number): { x: number; y: number; z: number } {
  const e = Math.sin(azimuth * RAD) * Math.cos(altitude * RAD);
  const n = Math.cos(azimuth * RAD) * Math.cos(altitude * RAD);
  const t = north * RAD;
  return { x: e * Math.cos(t) - n * Math.sin(t), y: e * Math.sin(t) + n * Math.cos(t), z: Math.sin(altitude * RAD) };
}

/** Where the shadow of a point falls on the level plane at height `level`, for the way to the sun `s`. */
export function shadowOf(x: number, y: number, z: number, s: { x: number; y: number; z: number }, level: number): Pt {
  const up = Math.max(0, z - level);
  return { x: x - (up * s.x) / s.z, y: y - (up * s.y) / s.z };
}

type Solid = { readonly triangles: ArrayLike<number> };

/** A box's twelve triangles. */
function boxTriangles(x0: number, y0: number, x1: number, y1: number, top: number): number[] {
  const q = (a: number[], b: number[], c: number[], d: number[]): number[] => [...a, ...b, ...c, ...a, ...c, ...d];
  const [A, B, C, D] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const lo = (p: number[]): number[] => [p[0], p[1], 0];
  const hi = (p: number[]): number[] => [p[0], p[1], top];
  return [...q(hi(A), hi(B), hi(C), hi(D)), ...q(lo(A), lo(B), hi(B), hi(A)), ...q(lo(B), lo(C), hi(C), hi(B)), ...q(lo(C), lo(D), hi(D), hi(C)), ...q(lo(D), lo(A), hi(A), hi(D))];
}

/** A few blocks to cast shadows when there is no model: a slab, a tower and a low wing, `u` mm to the metre. */
function standIn(u: number): Solid[] {
  const b = (x0: number, y0: number, x1: number, y1: number, top: number): Solid => ({ triangles: boxTriangles(x0 * u, y0 * u, x1 * u, y1 * u, top * u) });
  return [b(-14, -6, 2, 4, 9), b(6, -2, 13, 5, 24), b(-14, 4, -6, 14, 6), b(4, -14, 16, -8, 5)];
}

/** The faces that stand above the ground plane, their plan box and their greatest height above it. */
function measure(solids: readonly Solid[], level: number, least: number): { box: { x0: number; y0: number; x1: number; y1: number } | null; top: number; peak: [number, number, number] | null } {
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  let top = 0;
  let peak: [number, number, number] | null = null;
  for (const s of solids) {
    const t = s.triangles;
    for (let i = 0; i + 8 < t.length; i += 9) {
      if (Math.max(t[i + 2], t[i + 5], t[i + 8]) <= level + least) continue;
      for (let k = 0; k < 9; k += 3) {
        const [x, y, z] = [t[i + k], t[i + k + 1], t[i + k + 2]];
        if (!Number.isFinite(x + y + z)) continue;
        if (!box) box = { x0: x, y0: y, x1: x, y1: y };
        else {
          box.x0 = Math.min(box.x0, x);
          box.y0 = Math.min(box.y0, y);
          box.x1 = Math.max(box.x1, x);
          box.y1 = Math.max(box.y1, y);
        }
        if (z - level > top) {
          top = z - level;
          peak = [x, y, z];
        }
      }
    }
  }
  return { box, top, peak };
}

/** The cells a shadow covers for one sun (or the plan the faces stand on, with no sun), as a mask over `g`. */
export function castMask(g: Grid, solids: readonly Solid[], sun: { x: number; y: number; z: number } | null, level: number, least: number): Uint8Array {
  const mask = new Uint8Array(g.w * g.h);
  for (const s of solids) {
    const t = s.triangles;
    for (let i = 0; i + 8 < t.length; i += 9) {
      if (Math.max(t[i + 2], t[i + 5], t[i + 8]) <= level + least) continue;
      const a = sun ? shadowOf(t[i], t[i + 1], t[i + 2], sun, level) : { x: t[i], y: t[i + 1] };
      const b = sun ? shadowOf(t[i + 3], t[i + 4], t[i + 5], sun, level) : { x: t[i + 3], y: t[i + 4] };
      const c = sun ? shadowOf(t[i + 6], t[i + 7], t[i + 8], sun, level) : { x: t[i + 6], y: t[i + 7] };
      if (Number.isFinite(a.x + a.y + b.x + b.y + c.x + c.y)) fillTriangle(g, mask, a.x, a.y, b.x, b.y, c.x, c.y);
    }
  }
  return mask;
}

/** The clock times from `from` to `to` every `step` hours, both ends in. */
export function timesBetween(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  const end = Math.max(from, to);
  for (let h = Math.min(from, to); h <= end + 1e-9; h += Math.max(0.05, step)) out.push(Math.round(h * 1000) / 1000);
  return out;
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const place = placeOf(v);
  const date = v.date("Date");
  const mode = v.pick("Mode");
  const real = ctx.model !== undefined;
  // a metre in paper mm: the layer's scale with a model, else whatever fits the stand-in blocks to the size
  const metre = real ? 1000 / ctx.scale : ctx.size / 62;
  const solids: readonly Solid[] = real ? ctx.model!.solids() : standIn(metre);
  const level = v.num("GroundLevel") * metre;
  const least = 0.05 * metre;
  const items: Item[] = [];
  const m = measure(solids, level, least);

  const sunAt = (hour: number) => {
    const sky = sunSky(instant(date, hour, place.zone), place.latitude, place.longitude);
    return { hour, sky, way: sunVector(sky.altitude, sky.azimuth, ctx.north) };
  };
  // an animation's frame shows one time's shadow alone (the Only setting), laid out as the whole span's would be
  const only = mode === "shadows" ? parseTime(v.str("Only")) : null;
  const suns = only !== null ? [sunAt(only)] : timesBetween(v.time("From"), v.time("To"), mode === "hours" ? 1 / PER_HOUR : v.num("Step")).map(sunAt);
  const up = suns.filter((s) => s.sky.altitude >= LOWEST_SUN);
  /** the sun through the whole span, a quarter hour at a time: how far a frame's shadows could ever reach */
  const through = only !== null ? timesBetween(v.time("From"), v.time("To"), 0.25).map(sunAt).filter((s) => s.sky.altitude >= LOWEST_SUN) : up;
  const notes: string[] = [];
  if (!m.box || !up.length) {
    // nothing to cast a shadow, or no sun: say so where the figure would be
    const why = !m.box ? "Nothing in the 3D model stands above the ground here." : "The sun is not up between these times.";
    items.push(polygon([pt(0, 0), pt(ctx.size, 0), pt(ctx.size, ctx.size * 0.4), pt(0, ctx.size * 0.4)], { pen: pen(st.pal.faint, 0.2, { dash: [2, 1.5] }) }));
    if (st.labels) items.push(text(pt(ctx.size / 2, ctx.size * 0.2), why, st.text, st.pal.soft, { align: "centre", valign: "middle" }));
    return finish(items, ctx, { title: mode === "hours" ? "Hours of Sun" : "Shadow Plan", subtitle: `${placeLabel(place)} · ${dateLabel(date)}` });
  }

  // how far the shadows are followed: the longest of them, but no more than a few times the site's own size
  const lowest = Math.min(...(through.length ? through : up).map((s) => s.sky.altitude));
  const span = Math.max(m.box.x1 - m.box.x0, m.box.y1 - m.box.y0, 10 * metre);
  const reach = Math.min(m.top / Math.tan(lowest * RAD), span * (mode === "hours" ? 2.5 : 4)) + 2 * metre;
  const ext = { x0: m.box.x0 - reach, y0: m.box.y0 - reach, x1: m.box.x1 + reach, y1: m.box.y1 + reach };
  const g = gridOver(ext.x0, ext.y0, ext.x1, ext.y1, mode === "hours" ? 640 : 1600);
  const plan = castMask(g, solids, null, level, least);
  const outline = (regionRing: { x: number; y: number }[]): Pt[] => regionRing.map((p) => pt(p.x, p.y));
  const rows: LegendRow[] = [];

  if (mode === "hours") {
    // each time the sun is sampled, each open cell in the sun gains a sample
    const lit = new Uint16Array(g.w * g.h);
    for (const s of up) {
      const shade = castMask(g, solids, s.way, level, least);
      for (let i = 0; i < lit.length; i++) if (!shade[i]) lit[i]++;
    }
    // the map is cut to where shadows take an hour or more of the sun, with a margin: the ground beyond is in the sun nearly all day
    let [i0, j0, i1, j1] = [g.w, g.h, -1, -1];
    for (let j = 0; j < g.h; j++) {
      for (let i = 0; i < g.w; i++) {
        if (lit[j * g.w + i] > up.length - PER_HOUR && !plan[j * g.w + i]) continue;
        i0 = Math.min(i0, i);
        j0 = Math.min(j0, j);
        i1 = Math.max(i1, i);
        j1 = Math.max(j1, j);
      }
    }
    const pad = Math.round(Math.max(i1 - i0, j1 - j0) * 0.06) + 2;
    [i0, j0, i1, j1] = [Math.max(0, i0 - pad), Math.max(0, j0 - pad), Math.min(g.w - 1, i1 + pad), Math.min(g.h - 1, j1 + pad)];
    const cut: Grid = { w: i1 - i0 + 1, h: j1 - j0 + 1, x0: g.x0 + i0 * g.cell, y0: g.y0 + j0 * g.cell, cell: g.cell };
    // each cell's count evened out with its neighbours', which softens the fan the separate samples leave
    const hours = new Float32Array(cut.w * cut.h);
    const built = new Uint8Array(cut.w * cut.h);
    for (let j = 0; j < cut.h; j++) {
      for (let i = 0; i < cut.w; i++) {
        let sum = 0;
        let n = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const [x, y] = [i0 + i + di, j0 + j + dj];
            if (x < 0 || y < 0 || x >= g.w || y >= g.h) continue;
            sum += lit[y * g.w + x];
            n++;
          }
        }
        hours[j * cut.w + i] = sum / n / PER_HOUR;
        built[j * cut.w + i] = plan[(j0 + j) * g.w + i0 + i];
      }
    }
    const most = up.length / PER_HOUR;
    const steps = [0, 1, 2, 3, 4, 6, 8].filter((h) => h === 0 || h < most);
    steps.forEach((least2, k) => {
      // opaque, and laid one over the other from the least sun up: light is sunny, dark is shaded
      const color = mix(ground(st.pal), ramp(st.pal, 1 - k / Math.max(1, steps.length - 1)), 0.5 + 0.5 * st.fills);
      for (const r of traceRegions(cut, hours, (c) => c >= least2 - 1e-6, 1.3, 8).slice(0, 400)) items.push(polygon(outline(withoutHoles(r)), { fill: fill(color) }));
      const next = steps[k + 1];
      rows.push({ label: next === undefined ? `${least2} h or more` : least2 === 0 ? `under ${next} h` : `${least2} to ${next} h`, fill: { color } });
    });
    // the buildings cut out of the map, in the page's colour
    for (const r of traceRegions(cut, built, (c) => c > 0, 1.3, 6)) items.push(polygon(outline(withoutHoles(r)), { fill: fill(ground(st.pal)), pen: st.line }));
    let open = 0;
    let two = 0;
    for (let i = 0; i < hours.length; i++) {
      if (built[i]) continue;
      open++;
      if (hours[i] >= 2) two++;
    }
    notes.push(`${dateLabel(date)}, ${clock(suns[0].hour)} to ${clock(suns[suns.length - 1].hour, true)} (${zoneLabel(place.zone)}): hours of direct sun on the ground, sampled every ${60 / PER_HOUR} minutes.`);
    notes.push(`${Math.round((100 * two) / Math.max(1, open))}% of the open ground shown gets 2 hours of sun or more.`);
  } else {
    const shades: Item[] = [];
    up.forEach((s, k) => {
      // morning cool to afternoon warm: by its place among the times shown, or along the span for a frame's one time
      const spanHours = Math.abs(v.time("To") - v.time("From"));
      const along = only !== null && spanHours > 0 ? Math.min(1, Math.max(0, (only - Math.min(v.time("From"), v.time("To"))) / spanHours)) : up.length > 1 ? k / (up.length - 1) : 0.5;
      const color = mix(st.pal.cool, st.pal.warm, along);
      const shade = castMask(g, solids, s.way, level, least);
      // the shadow on open ground: not where the buildings themselves stand
      for (let i = 0; i < shade.length; i++) if (plan[i]) shade[i] = 0;
      const opacity = Math.min(0.9, (st.look === "abstract" ? 0.5 : 0.3) + 0.5 / up.length);
      for (const r of traceRegions(g, shade, (c) => c > 0, 1.4, 6).slice(0, 400)) shades.push(polygon(outline(withoutHoles(r)), { fill: fill(color, opacity), pen: st.look === "scientific" ? pen(color, 0.13) : undefined }));
      rows.push({ label: st.numbers ? `${clock(s.hour)} · sun ${deg(s.sky.altitude)} up, bearing ${deg(s.sky.azimuth)}` : clock(s.hour), fill: { color, opacity: Math.min(1, opacity + 0.25) } });
    });
    items.push(...shades);
    if (v.bool("Outlines") || !real) for (const r of traceRegions(g, plan, (c) => c > 0, 1.4, 6)) items.push(polygon(outline(withoutHoles(r)), { fill: fill(ground(st.pal)), pen: st.line }));
    // where the highest point's shadow falls at each time: the path its tip walks through the day
    const tipOf = (way: { x: number; y: number; z: number }): Pt => {
      const p = shadowOf(m.peak![0], m.peak![1], m.peak![2], way, level);
      return pt(Math.min(ext.x1, Math.max(ext.x0, p.x)), Math.min(ext.y1, Math.max(ext.y0, p.y)));
    };
    if (m.peak && st.grid && through.length > 1) {
      items.push(polyline(through.map((s) => tipOf(s.way)), pen(st.pal.ink, 0.15 * st.weight, { dash: [1, 0.8] })));
      up.forEach((s, k) => {
        const p = tipOf(s.way);
        items.push(circle(p, 0.55, { fill: fill(st.pal.ink) }));
        if (st.labels && (st.numbers || k === 0 || k === up.length - 1)) items.push(text(pt(p.x, p.y + st.small * 0.7), clock(s.hour), st.small, st.pal.ink, { align: "centre" }));
      });
    }
    notes.push(`${dateLabel(date)}, clock times in ${zoneLabel(place.zone)}. Shadows fall on a level plane ${v.num("GroundLevel").toFixed(2)} m above the layer.`);
    if (suns.length > up.length) notes.push(`Left out, the sun under ${LOWEST_SUN}° up: ${suns.filter((s) => s.sky.altitude < LOWEST_SUN).map((s) => clock(s.hour)).join(", ")}.`);
  }
  if (!real) notes.push("No 3D model here: sample blocks stand in for it.");
  // the legend, north and a scale bar about what was drawn; a frame's are set about everything the span's shadows
  // could cover (the shadows of the site's box at its full height), so they hold still from frame to frame
  let reachBox: { x0: number; y0: number; x1: number; y1: number } | null = null;
  if (only !== null && through.length) {
    reachBox = { ...m.box };
    for (const s of through) {
      for (const [x, y] of [[m.box.x0, m.box.y0], [m.box.x1, m.box.y0], [m.box.x1, m.box.y1], [m.box.x0, m.box.y1]]) {
        const p = shadowOf(x, y, level + m.top, s.way, level);
        reachBox.x0 = Math.max(ext.x0, Math.min(reachBox.x0, p.x));
        reachBox.y0 = Math.max(ext.y0, Math.min(reachBox.y0, p.y));
        reachBox.x1 = Math.min(ext.x1, Math.max(reachBox.x1, p.x));
        reachBox.y1 = Math.min(ext.y1, Math.max(reachBox.y1, p.y));
      }
    }
  }
  const box = reachBox ?? bounds(items) ?? ext;
  if (st.look !== "abstract") items.push(...legend(st, pt(box.x1 + st.text * 2, box.y1 - st.text * 0.5), rows));
  if (st.grid) {
    items.push(...northMark(pt(box.x1 + st.text * 4, box.y0 + st.text * 3), st.text * 3.2, ctx.north, st));
    const want = (box.x1 - box.x0) / 4 / metre;
    const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
    const y = box.y0 - st.text * 1.6;
    items.push(line(pt(box.x0, y), pt(box.x0 + nice * metre, y), st.line), line(pt(box.x0, y - 0.8), pt(box.x0, y + 0.8), st.line), line(pt(box.x0 + nice * metre, y - 0.8), pt(box.x0 + nice * metre, y + 0.8), st.line));
    if (st.labels) items.push(text(pt(box.x0 + nice * metre + st.small * 0.6, y), `${nice} m`, st.small, st.pal.soft, { valign: "middle" }));
  }
  return finish(items, ctx, { title: mode === "hours" ? "Hours of Sun" : "Shadow Plan", subtitle: `${placeLabel(place)} · ${dateLabel(date)}`, notes });
}

export const shadowPlan: StudyKind = {
  name: "Rodeo Shadow Plan",
  label: "Shadow Plan",
  family: "sun",
  blurb: "The model's shadows on the ground, or its hours of sun",
  size: 120,
  readsModel: true,
  fields: [
    ...placeFields(),
    { name: "Date", label: "Date", type: "date", value: "2026-03-21", group: "Sun" },
    { name: "From", label: "From", type: "time", value: "09:00", group: "Sun" },
    { name: "To", label: "To", type: "time", value: "15:00", group: "Sun" },
    { name: "Step", label: "Every (h)", type: "number", value: 2, min: 0.25, max: 6, step: 0.25, group: "Sun", when: (v) => v.pick("Mode") === "shadows" },
    {
      name: "Mode",
      label: "Show",
      type: "choice",
      value: "shadows",
      choices: [
        { value: "shadows", label: "The shadow at each time" },
        { value: "hours", label: "Hours of sun on the ground" },
      ],
      group: "Diagram",
    },
    { name: "GroundLevel", label: "Ground level (m above the layer)", type: "number", value: 0, min: -100, max: 1000, step: 0.1, group: "Diagram" },
    { name: "Outlines", label: "Outline what casts the shadows", type: "bool", value: false, group: "Diagram", when: (v) => v.pick("Mode") === "shadows" },
    // set by an animation's frames, never shown: the one time whose shadow the frame draws
    { name: "Only", label: "Only this time", type: "text", value: "", group: "Diagram", when: () => false },
  ],
  // one shadow moving from the first time to the last, in place of all of them laid over one another, with what
  // casts it outlined (a frame has no drawing under it to show the buildings)
  sweeps: (v) => [{ key: "day", label: "The shadow through the day", type: "time", from: v.str("From"), to: v.str("To"), frames: 37, apply: (at) => ({ Only: String(at), Mode: "shadows", Outlines: true }) }],
  build,
};

registerStudy(shadowPlan);
