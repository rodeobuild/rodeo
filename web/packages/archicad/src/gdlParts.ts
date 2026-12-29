// What a library part's scripts drew (../gdl/host.ts runPart), made into the building model's terms:
// its 3D bodies as faces in millimetres where the part stands, one body per material so each keeps its
// surface's colour, and its plan symbol as shapes on its story's plan. The part's own frame is given
// as an origin (mm, z absolute) and its x and y axes in plan; x is reversed for a mirrored part, so
// a mirrored frame turns arcs the other way and its faces' winding over, which is undone here.

import type { Attributes, NewShape, Pt } from "@rodeo.build/vwx/types";
import type { Body, BodyLine, Rgb } from "@rodeo.build/vwx/building";
import { flatFaces } from "@rodeo.build/format";
import type { PartRun } from "./gdl/host.ts";
import type { DefinedMaterial, Wire } from "./gdl/runtime.ts";
import { keyhole } from "./bodies.ts";

const M = 1000;

// A part's 3D bodies that reach more than a kilometre from the part's own place are dropped. A part whose parameter
// list reads out of step (some Archicad 21 lists) runs its scripts on wrong values and can draw a body of 1e220 mm; it
// is then drawn as its plan symbol and nothing else, instead of stretching the model to the stars. Measured from the
// part's frame, not the origin, so a project drawn far from its origin keeps its parts.
export const SANE_MM = 1e6;

/** Where a part stands: its origin in mm (z absolute) and its x and y axes in plan, each of length 1. */
export interface PartFrame {
  readonly o: readonly [number, number, number];
  readonly x: readonly [number, number];
  readonly y: readonly [number, number];
}

/** How a surface (Archicad's material attribute) looks: its colour, for glass its opacity (0..100), and the model's material it is. */
export type SurfaceLook = (material: number) => { color?: Rgb; opacity?: number; material?: number };

/** Whether a frame mirrors: its x and y axes turn clockwise. */
const mirrors = (f: PartFrame): boolean => f.x[0] * f.y[1] - f.x[1] * f.y[0] < 0;

/** A point of the part's frame (metres) in the project (mm). */
export function at3(f: PartFrame, x: number, y: number, z: number): [number, number, number] {
  return [f.o[0] + (x * f.x[0] + y * f.y[0]) * M, f.o[1] + (x * f.x[1] + y * f.y[1]) * M, f.o[2] + z * M];
}

function at2(f: PartFrame, x: number, y: number): Pt {
  return { x: f.o[0] + (x * f.x[0] + y * f.y[0]) * M, y: f.o[1] + (x * f.x[1] + y * f.y[1]) * M };
}

/** How a material the part's own scripts defined looks. A painted one shows its colour, or grey when its colour is left to its picture (which isn't brought in); one whose picture is cut out by its alpha (a picture tree, a person) is a see-through card, until its picture is laid on it (partPictures.ts). */
function ownLook(m: DefinedMaterial): { color: Rgb; opacity?: number } {
  const dark = m.rgb.every((c) => c < 0.02);
  const [r, g, b] = m.textured && dark ? [0.6, 0.6, 0.6] : m.rgb;
  const color = { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
  let opacity = Math.round(100 * (1 - m.transparency));
  if (m.cutOut) opacity = Math.min(opacity, 35);
  return opacity < 100 ? { color, opacity } : { color };
}

/** Square millimetres under which a face has no area to draw. */
const MIN_AREA = 1e-6;

/** A face's area, its corners as a flat x y z list: the fan of triangles from its first corner, so far coordinates add no rounding. */
function faceArea(flat: readonly number[]): number {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 3; i + 5 < flat.length; i += 3) {
    const ax = flat[i] - flat[0];
    const ay = flat[i + 1] - flat[1];
    const az = flat[i + 2] - flat[2];
    const bx = flat[i + 3] - flat[0];
    const by = flat[i + 4] - flat[1];
    const bz = flat[i + 5] - flat[2];
    nx += ay * bz - az * by;
    ny += az * bx - ax * bz;
    nz += ax * by - ay * bx;
  }
  return Math.hypot(nx, ny, nz) / 2;
}

/** The part's bodies in the project, one per material it uses, faces as flat x y z lists; faces of no area are left out. */
export function partBodies(run: Pick<PartRun, "bodies"> & { materials?: PartRun["materials"] }, f: PartFrame, look: SurfaceLook): Body[] {
  const flip = mirrors(f);
  const byMaterial = new Map<number, number[][]>();
  for (const b of run.bodies)
    for (const face of b.faces) {
      if (face.pts.length < 3) continue;
      const pts = flip ? [...face.pts].reverse() : face.pts;
      const flat: number[] = [];
      let ok = true;
      for (const [x, y, z] of pts) {
        const p = at3(f, x, y, z);
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) ok = false;
        flat.push(p[0], p[1], p[2]);
      }
      // a face of no area (a script that drew its body at one point, for want of a size) isn't drawn
      if (!ok || !(faceArea(flat) > MIN_AREA)) continue;
      (byMaterial.get(face.material) ?? byMaterial.set(face.material, []).get(face.material)!).push(flat);
    }
  return [...byMaterial].map(([material, faces]) => {
    const own = run.materials?.get(material);
    const l = own ? ownLook(own) : look(material);
    const m = "material" in l ? l.material : undefined;
    return { ...flatFaces(faces), ...(l.color ? { color: l.color } : {}), ...(l.opacity !== undefined && l.opacity < 100 ? { opacity: l.opacity } : {}), ...(m !== undefined ? { material: m } : {}), ...(own?.picture ? { picture: { ...own.picture, width: own.picture.width * M, height: own.picture.height * M, cutOut: own.cutOut } } : {}) };
  });
}

/** The lines the part drew in 3D (LIN_, ARC, CIRCLE), in the project: each open, in its pen, with no fill. One with a point that is no number, or reaching over a kilometre from the part, is left out. */
export function partLines(run: Pick<PartRun, "wires">, f: PartFrame, pen: (pen: number) => Partial<Attributes>): BodyLine[] {
  return (run.wires ?? []).flatMap((w: Wire): BodyLine[] => {
    const points: number[] = [];
    for (const [x, y, z] of w.pts) points.push(...at3(f, x, y, z));
    return points.every((v, k) => Math.abs(v - f.o[k % 3]) < SANE_MM) ? [{ points, closed: false, attrs: { ...pen(w.pen), fillPattern: 0 } }] : [];
  });
}

/** How the plan looks: a pen's attributes, a fill's (pattern, pen, background pen) attributes, and the text height a style gives on the plan, mm. */
export interface PlanLook {
  pen(pen: number): Partial<Attributes>;
  fill(pattern: number, pen: number, background: number): Partial<Attributes> | null;
  textHeight: number;
}

/** The part's plan symbol in the project: each shape with its attributes. */
export function partPlan(run: PartRun, f: PartFrame, look: PlanLook): { shape: NewShape; attrs: Partial<Attributes> }[] {
  const out: { shape: NewShape; attrs: Partial<Attributes> }[] = [];
  const flip = mirrors(f);
  const turn = (Math.atan2(f.x[1], f.x[0]) * 180) / Math.PI;
  const lineAttrs = (pen: number): Partial<Attributes> => ({ ...look.pen(pen), fillPattern: 0 });
  for (const item of run.plan) {
    if (item.k === "line") {
      const a = at2(f, item.a[0], item.a[1]);
      const b = at2(f, item.b[0], item.b[1]);
      if ([a.x, a.y, b.x, b.y].every(Number.isFinite) && (a.x !== b.x || a.y !== b.y)) out.push({ shape: { kind: "line", a, b }, attrs: lineAttrs(item.pen) });
    } else if (item.k === "arc") {
      const center = at2(f, item.c[0], item.c[1]);
      const sweep = item.to - item.from;
      if (!(item.r > 0) || !Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(sweep)) continue;
      const whole = Math.abs(sweep) >= 360 - 1e-9;
      // in a mirrored frame the arc runs clockwise from the mirror image of its start
      const start = flip ? turn - item.from : turn + item.from;
      out.push({ shape: { kind: "arc", center, radius: item.r * M, startAngle: whole ? 0 : ((start % 360) + 360) % 360, sweepAngle: whole ? 360 : flip ? -sweep : sweep }, attrs: lineAttrs(item.pen) });
    } else if (item.k === "poly") {
      const rings = item.contours.map((c) => c.map(([x, y]) => at2(f, x, y))).filter((r) => r.length >= 2 && r.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
      if (!rings.length) continue;
      const fill = item.fill ? look.fill(item.fill.pattern, item.fill.pen, item.fill.background) : null;
      const closedRings = rings.filter((r) => r.length >= 3);
      const allEdges = item.edges.every((e) => e.every(Boolean));
      if (fill && closedRings.length) {
        // the fill with no line of its own; its drawn edges come after it
        const shape = closedRings.length > 1 ? keyhole(closedRings[0], closedRings.slice(1)) : closedRings[0];
        const outlined = allEdges && closedRings.length === 1;
        out.push({ shape: { kind: "polygon", points: shape, closed: true }, attrs: outlined ? { ...look.pen(item.pen), ...fill } : { ...fill, lineStyle: 0 } });
        if (outlined) continue;
      }
      rings.forEach((ring, k) => {
        const shown = item.edges[k] ?? [];
        if (shown.length && shown.every(Boolean)) {
          out.push({ shape: { kind: "polygon", points: ring, closed: ring.length >= 3 }, attrs: lineAttrs(item.pen) });
          return;
        }
        // the drawn edges as open runs
        let run: Pt[] = [];
        for (let i = 0; i < ring.length; i++) {
          if (shown[i] === false) {
            if (run.length >= 2) out.push({ shape: { kind: "polygon", points: run, closed: false }, attrs: lineAttrs(item.pen) });
            run = [];
            continue;
          }
          if (!run.length) run.push(ring[i]);
          run.push(ring[(i + 1) % ring.length]);
        }
        if (run.length >= 2) out.push({ shape: { kind: "polygon", points: run, closed: false }, attrs: lineAttrs(item.pen) });
      });
    } else if (item.k === "text") {
      if (!item.text.trim()) continue;
      const p = at2(f, item.at[0], item.at[1]);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      // GDL's anchor 1–9 runs top left to bottom right; Rodeo's alignment is 1 left, 2 centre, 3 right
      // and 1 top, 3 centre, 5 bottom. A style's size is mm on paper, the default height 2 mm.
      const anchor = item.anchor ?? 1;
      const height = item.size && item.size > 0 && item.size <= 100 ? (look.textHeight * item.size) / 2 : look.textHeight;
      out.push({ shape: { kind: "text", at: p, text: item.text, height, angle: flip ? turn - item.angle : turn + item.angle, hAlign: ((anchor - 1) % 3) + 1, vAlign: [1, 3, 5][Math.floor((anchor - 1) / 3)] }, attrs: look.pen(item.pen) });
    }
  }
  return out;
}

/** A key for parts that come out alike: the same library part with the same parameters. */
export function partKey(file: string, params: readonly { name: string; value: unknown }[]): string {
  let h = 0;
  const text = JSON.stringify(params.map((p) => [p.name, p.value]));
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${file.replace(/\.gsm$/i, "")} ${(h >>> 0).toString(36)}`;
}
