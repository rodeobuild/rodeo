// The REQUESTs a part makes of the project's attributes, answered from the file's own (attributes.ts):
// a complex profile's components, box and outline, which profiled stair stringers, beams, rails and
// posts draw their section from (with none they draw nothing), and a building material's surface.
//
//   Profile_components (profile; out count, types): the profile's parts, each typed 0 (core). The
//     reader doesn't know which parts are finishes, so every part shows whatever the structure display.
//   Profile_default_boundingbox (profile; out xmin, ymin, xmax, ymax): the box of every part, metres.
//   Profile_default_geometry (profile; out array): each part's point count n1…nm, then for each part
//     its points as x, y, edge visible, vertical edge visible, status, the parts in order. A part's
//     contours (its outline, then its holes) follow each other, each closed: its last point repeats its
//     first with status -1, every other point status 0. Arcs are divided into points every 10 degrees
//     (GDL's default resolution of 36), so no arc status is given.
//   Profile_component_info (profile, part, field; out value): gs_profile_bmat (the part's building
//     material), gs_profile_surface (its building material's surface) and gs_profile_comp_surfaces
//     (an array with that surface for every point). The fill and pens are known too (gs_profile_fill, gs_profile_fillpen,
//     gs_profile_bkgpen); the outline pen isn't read, so gs_profile_outlinepen isn't answered.
//   Building_Material_info (material, field; out value): gs_bmat_surface, the material's surface.
//
// Each returns how many values it gave, as REQUEST does; a profile or material the file doesn't have,
// or a field not listed, isn't answered (the interpreter counts it as a request it couldn't answer).

import type { ArchicadAttributes, ArchicadContour, ArchicadProfile } from "../attributes.ts";
import type { RequestHost } from "./functions.ts";
import { num, str, type GdlArray, type Value } from "./runtime.ts";

const ARC_STEP = Math.PI / 18;

const list = (data: Value[]): GdlArray => ({ kind: "array", rows: data.length, cols: 0, data, dynamic: true });

/** A contour's points with its arcs divided, closed as it is stored (the last repeats the first). */
export function contourPoints(c: ArchicadContour): { x: number; y: number }[] {
  const angles = new Map(c.arcs.map((a) => [a.from, a.angle]));
  const out: { x: number; y: number }[] = [];
  c.points.forEach((p, i) => {
    out.push({ x: p.x, y: p.y });
    const q = c.points[i + 1];
    const angle = angles.get(i);
    // an arc turns at most once: one past a full turn (or not a number) is drawn as its chord, since a file's junk
    // angle would otherwise divide into a count that never ends
    if (!q || angle === undefined || !(Math.abs(angle) >= 1e-9 && Math.abs(angle) <= 2 * Math.PI)) return;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    if (Math.hypot(dx, dy) < 1e-12) return;
    // the centre lies off the chord's middle, to the left for a counter-clockwise arc under a half turn
    const k = 0.5 / Math.tan(angle / 2);
    const cx = (p.x + q.x) / 2 - dy * k;
    const cy = (p.y + q.y) / 2 + dx * k;
    const r = Math.hypot(p.x - cx, p.y - cy);
    const a0 = Math.atan2(p.y - cy, p.x - cx);
    const n = Math.max(1, Math.ceil(Math.abs(angle) / ARC_STEP));
    for (let j = 1; j < n; j++) out.push({ x: cx + r * Math.cos(a0 + (angle * j) / n), y: cy + r * Math.sin(a0 + (angle * j) / n) });
  });
  return out;
}

/** A profile part's points as Profile_default_geometry lists them: x, y, 1, 1, status for each. */
function partRows(contours: readonly ArchicadContour[]): number[] {
  const rows: number[] = [];
  for (const c of contours) {
    const pts = contourPoints(c);
    pts.forEach((p, i) => rows.push(p.x, p.y, 1, 1, i === pts.length - 1 ? -1 : 0));
  }
  return rows;
}

/** Answers the attribute REQUESTs above from the file's attributes; null for any other. */
export function attributeRequests(at: ArchicadAttributes): RequestHost {
  const profiles = new Map<number, ArchicadProfile>(at.profiles.map((p) => [p.index, p]));
  const surfaceOf = new Map(at.buildingMaterials.map((b) => [b.index, b.surface]));
  const rowsOf = new Map<ArchicadProfile, number[][]>();
  const rows = (p: ArchicadProfile): number[][] => rowsOf.get(p) ?? rowsOf.set(p, p.parts.map((part) => partRows(part.contours))).get(p)!;
  const profile = (arg: Value): ArchicadProfile | undefined => profiles.get(Math.round(num(arg)));

  return (name, arg, outs, input) => {
    switch (name.toUpperCase()) {
      case "PROFILE_COMPONENTS": {
        const p = profile(arg);
        if (!p) return null;
        outs([p.parts.length, list(p.parts.map(() => 0))]);
        return 2;
      }
      case "PROFILE_DEFAULT_BOUNDINGBOX": {
        const p = profile(arg);
        if (!p) return null;
        const xs: number[] = [];
        const ys: number[] = [];
        for (const r of rows(p))
          for (let i = 0; i < r.length; i += 5) {
            xs.push(r[i]);
            ys.push(r[i + 1]);
          }
        if (!xs.length) return null;
        const lo = (v: number[]): number => v.reduce((a, b) => Math.min(a, b), Infinity);
        const hi = (v: number[]): number => v.reduce((a, b) => Math.max(a, b), -Infinity);
        outs([lo(xs), lo(ys), hi(xs), hi(ys)]);
        return 4;
      }
      case "PROFILE_DEFAULT_GEOMETRY": {
        const p = profile(arg);
        if (!p) return null;
        const r = rows(p);
        outs([list([...r.map((x) => x.length / 5), ...r.flat()])]);
        return 1;
      }
      case "PROFILE_COMPONENT_INFO": {
        const p = profile(arg);
        const k = Math.round(num(input(0)));
        const part = p?.parts[k - 1];
        if (!p || !part) return null;
        const field = str(input(1)).trim().toLowerCase();
        const value = ((): Value | null => {
          switch (field) {
            case "gs_profile_bmat":
              return part.buildingMaterial;
            case "gs_profile_surface":
              return surfaceOf.get(part.buildingMaterial) ?? 0;
            case "gs_profile_comp_surfaces": {
              const surface = surfaceOf.get(part.buildingMaterial) ?? 0;
              return list(Array.from({ length: rows(p)[k - 1].length / 5 }, () => surface));
            }
            case "gs_profile_fill":
              return part.fill;
            case "gs_profile_fillpen":
              return part.fillPen;
            case "gs_profile_bkgpen":
              return part.fillBackgroundPen;
            default:
              return null;
          }
        })();
        if (value === null) return null;
        outs([undefined, undefined, value]);
        return 1;
      }
      case "BUILDING_MATERIAL_INFO": {
        const surface = surfaceOf.get(Math.round(num(arg)));
        if (surface === undefined || str(input(0)).trim().toLowerCase() !== "gs_bmat_surface") return null;
        outs([undefined, surface]);
        return 1;
      }
      default:
        return null;
    }
  };
}
