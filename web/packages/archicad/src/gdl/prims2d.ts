// The 2D commands of GDL: the lines, arcs, rectangles, polygons, texts and 2D attributes a part's 2D
// script draws with, and PROJECT2, which draws the plan of the part's own 3D. Points go through
// rt.plan.at, so the coordinate stack (ADD2, ROT2, MUL2…) applies to everything here, and what is
// drawn goes to rt.plan.out.

import type { Expr } from "./ast.ts";
import { contours, type PolyPoint } from "./polygon.ts";
import { apply, arcSegments, fitCount, registerCommands, rotationZ, textBlockSizes, type Body, type Plan2, type PlanItem, type Runtime, type Vec2, type Vec3 } from "./runtime.ts";

// ---- the 3D source for PROJECT2 ------------------------------------------------------------------

/**
 * The part's 3D bodies for PROJECT2, in the part's own coordinates with the 3D script's coordinate
 * stack already applied. The host sets one per plan with setProjectSource, since the plan is the
 * object the 2D script and the commands share; the 3D script is run by the host, not here.
 */
const projectSources = new WeakMap<Plan2, () => Body[]>();

export function setProjectSource(plan: Plan2, bodies: () => Body[]): void {
  projectSources.set(plan, bodies);
}

// ---- text styles -----------------------------------------------------------------------------------

/** DEFINE STYLE name, font, size, anchor: the styles a part defines, by name, for TEXT2 to look up. */
const styles = new WeakMap<Plan2, Map<string, { font: string; size: number; anchor: number }>>();

/** The font, size (mm) and anchor (1–9) a style name was defined with (null when the part never defined it). */
export function textStyle(plan: Plan2, name: string): { font: string; size: number; anchor: number } | null {
  return styles.get(plan)?.get(name.toUpperCase()) ?? null;
}

function defineStyle(rt: Runtime, args: readonly Expr[]): void {
  if (args.length < 3) return rt.warn("DEFINE STYLE needs a name, a font and a size");
  const name = rt.string(args[0]).toUpperCase();
  let m = styles.get(rt.plan);
  if (!m) {
    m = new Map();
    styles.set(rt.plan, m);
  }
  const anchor = args.length > 3 ? Math.round(rt.number(args[3])) : 1;
  m.set(name, { font: rt.string(args[1]), size: rt.number(args[2]), anchor: anchor >= 1 && anchor <= 9 ? anchor : 1 });
}

// ---- text blocks -----------------------------------------------------------------------------------

/** A paragraph's text with the pen it starts in. */
interface Paragraph {
  readonly text: string;
  readonly pen: number;
  readonly style: string;
}

/** The paragraphs and text blocks a part defines, by name, and the paragraph being written. */
interface TextBlocks {
  readonly paragraphs: Map<string, Paragraph>;
  readonly blocks: Map<string, { readonly lines: readonly Paragraph[]; readonly angle: number; readonly anchor: number }>;
  open: { name: string; text: string; pen: number; style: string; started: boolean } | null;
}
const textBlocks = new WeakMap<Plan2, TextBlocks>();
function blocksOf(rt: Runtime): TextBlocks {
  let b = textBlocks.get(rt.plan);
  if (!b) textBlocks.set(rt.plan, (b = { paragraphs: new Map(), blocks: new Map(), open: null }));
  return b;
}
/** GDL writes a line break in a string as \n. */
const breaks = (text: string): string => text.replace(/\\n|\n/g, "\r");

/** PARAGRAPH name, alignment, indents, spacing…: opens a paragraph in the part's pen and style. */
function paragraph(rt: Runtime, args: readonly Expr[]): void {
  if (!args.length) return rt.warn("PARAGRAPH needs a name");
  blocksOf(rt).open = { name: rt.string(args[0]).toUpperCase(), text: "", pen: rt.state.pen, style: rt.state.style, started: false };
}
/** A paragraph's PEN or STYLE: the pen and style of the text after it (the paragraph keeps the first). */
function paragraphSetting(kind: "pen" | "style") {
  return (rt: Runtime, args: readonly Expr[]): void => {
    const open = blocksOf(rt).open;
    if (!open || !args.length || open.started) return;
    if (kind === "pen") open.pen = rt.number(args[0]);
    else open.style = rt.string(args[0]);
  };
}
function paragraphText(rt: Runtime, args: readonly Expr[]): void {
  const open = blocksOf(rt).open;
  if (!open) return;
  for (const e of args) open.text += breaks(rt.string(e));
  open.started = true;
}
function endParagraph(rt: Runtime): void {
  const b = blocksOf(rt);
  if (b.open) b.paragraphs.set(b.open.name, { text: b.open.text, pen: b.open.pen, style: b.open.style });
  b.open = null;
}
/**
 * TEXTBLOCK name, width, anchor, angle, width factor, spacing factor, fixed height, then its paragraphs:
 * each a paragraph's name, or text of its own. The block's lines are laid out at the angle (degrees).
 */
function textBlock(rt: Runtime, args: readonly Expr[]): void {
  if (args.length < 8) return rt.warn("TEXTBLOCK needs a name, its layout and a paragraph");
  const b = blocksOf(rt);
  const lines = args.slice(7).map((e): Paragraph => {
    const v = rt.string(e);
    return b.paragraphs.get(v.toUpperCase()) ?? { text: breaks(v), pen: rt.state.pen, style: rt.state.style };
  });
  const name = rt.string(args[0]).toUpperCase();
  const anchor = Math.round(rt.number(args[2]));
  b.blocks.set(name, { lines, angle: rt.number(args[3]), anchor: anchor >= 1 && anchor <= 9 ? anchor : 1 });
  // its size for TEXTBLOCK_INFO: a line of the first paragraph's style size each (2 mm for a style the part
  // never defined), each character 0.6 of that wide, as STW measures, times the width factor
  const size = textStyle(rt.plan, lines[0]?.style ?? "")?.size ?? 2;
  const rows = lines.flatMap((l) => l.text.split("\r"));
  const longest = rows.reduce((n, r) => Math.max(n, r.length), 0);
  let sizes = textBlockSizes.get(rt.plan);
  if (!sizes) textBlockSizes.set(rt.plan, (sizes = new Map()));
  sizes.set(name, { width: longest * 0.6 * size * (rt.number(args[4]) || 1), height: rows.length * size });
}
/** RICHTEXT2 x, y, block: the text block's paragraphs, a line each; a block it never defined writes nothing. */
function richText2(rt: Runtime, args: readonly Expr[]): void {
  if (args.length < 3) return rt.warn("RICHTEXT2 needs a place and a text block");
  const block = blocksOf(rt).blocks.get(rt.string(args[2]).toUpperCase());
  if (!block) return rt.warn("RICHTEXT2 of a text block never defined");
  const text = block.lines.map((l) => l.text).join("\r");
  if (!text.trim()) return;
  const at = rt.plan.at(numArg(rt, args, 0, 0), numArg(rt, args, 1, 0));
  const style = block.lines[0]?.style ?? rt.state.style;
  const size = textStyle(rt.plan, style)?.size;
  rt.plan.out.push({ k: "text", at, text, angle: rt.plan.turn().angle + block.angle, style, pen: block.lines[0]?.pen ?? rt.state.pen, anchor: block.anchor, ...(size ? { size } : {}) });
}

// ---- helpers ---------------------------------------------------------------------------------------

const numArg = (rt: Runtime, args: readonly Expr[], i: number, dflt: number): number => (i < args.length ? rt.number(args[i]) : dflt);

/** An attribute argument: a number, or a name the host turns into an index (FILL GS_FILL_TYPE). */
function attribute(rt: Runtime, e: Expr, kind: "pen" | "fill" | "lineType"): number {
  const v = rt.value(e);
  if (typeof v === "string" && v.trim() !== "" && Number.isNaN(Number(v))) return rt.attributeIndex(kind, v);
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

// ---- lines, arcs, rectangles, texts ---------------------------------------------------------------

function line2(rt: Runtime, args: readonly Expr[]): void {
  const n = rt.numbers(args);
  if (n.length < 4) return rt.warn("LINE2 needs four numbers");
  rt.plan.out.push({ k: "line", a: rt.plan.at(n[0], n[1]), b: rt.plan.at(n[2], n[3]), pen: rt.state.pen, lineType: rt.state.lineType });
}

/** The fill a shape drawn with the current FILL gets: none for fill 0 (GDL's empty fill). */
function currentFill(rt: Runtime): { pattern: number; pen: number; background: number } | null {
  return rt.state.fill !== 0 ? { pattern: rt.state.fill, pen: rt.state.pen, background: 0 } : null;
}

function rect2(rt: Runtime, args: readonly Expr[]): void {
  const n = rt.numbers(args);
  if (n.length < 4) return rt.warn("RECT2 needs four numbers");
  const [x1, y1, x2, y2] = n;
  const ring: Vec2[] = [rt.plan.at(x1, y1), rt.plan.at(x2, y1), rt.plan.at(x2, y2), rt.plan.at(x1, y2)];
  rt.plan.out.push({ k: "poly", contours: [ring], edges: [[true, true, true, true]], pen: rt.state.pen, lineType: rt.state.lineType, fill: currentFill(rt) });
}

/**
 * An arc from angle `a0` anticlockwise over `sweep` degrees (a full circle when `full`), divided the
 * way RESOL, TOLER or RADIUS say, and drawn as a polygon of its points. The points are made in the
 * part's coordinates and then mapped, so a mirrored or turned arc stays a true arc.
 */
function arcRing(rt: Runtime, cx: number, cy: number, r: number, a0: number, sweep: number): Vec2[] {
  const n = fitCount(rt.room(), arcSegments(rt.state, r, sweep));
  rt.spend(n);
  const ring: Vec2[] = [];
  for (let k = 0; k <= n; k++) {
    const a = ((a0 + (sweep * k) / n) * Math.PI) / 180;
    ring.push(rt.plan.at(cx + r * Math.cos(a), cy + r * Math.sin(a)));
  }
  return ring;
}

function arc2(rt: Runtime, args: readonly Expr[]): void {
  const n = rt.numbers(args);
  if (n.length < 5) return rt.warn("ARC2 needs five numbers");
  const [cx, cy, r, alpha, beta] = n;
  if (!(r > 0)) return;
  // The arc runs anticlockwise from alpha to beta; beta below alpha goes round through 360.
  let sweep = (((beta - alpha) % 360) + 360) % 360;
  if (sweep === 0 && !near(alpha, beta)) sweep = 360;
  if (sweep === 0) return;
  const ring = arcRing(rt, cx, cy, r, alpha, sweep);
  rt.plan.out.push({ k: "poly", contours: [ring], edges: [ring.map((_, i) => i < ring.length - 1)], pen: rt.state.pen, lineType: rt.state.lineType, fill: null });
}

function circle2(rt: Runtime, args: readonly Expr[]): void {
  const n = rt.numbers(args);
  if (n.length < 3) return rt.warn("CIRCLE2 needs three numbers");
  const [cx, cy, r] = n;
  if (!(r > 0)) return;
  const ring = arcRing(rt, cx, cy, r, 0, 360);
  ring.pop(); // the last point is the first again: a closed ring has no repeated point
  rt.plan.out.push({ k: "poly", contours: [ring], edges: [ring.map(() => true)], pen: rt.state.pen, lineType: rt.state.lineType, fill: currentFill(rt) });
}

function text2(rt: Runtime, args: readonly Expr[]): void {
  if (args.length < 2) return rt.warn("TEXT2 needs a place");
  const x = numArg(rt, args, 0, 0);
  const y = numArg(rt, args, 1, 0);
  const text = args.length > 2 ? rt.string(args[2]) : "";
  const style = textStyle(rt.plan, rt.state.style);
  rt.plan.out.push({ k: "text", at: rt.plan.at(x, y), text, angle: rt.plan.turn().angle, style: rt.state.style, pen: rt.state.pen, ...(style ? { anchor: style.anchor, size: style.size } : {}) });
}

// ---- polygons --------------------------------------------------------------------------------------

/**
 * How a polygon command lays out its arguments: `header` values before the points (the count, the
 * method and whatever the version adds), then `stride` values a point (x, y and, for the status
 * forms, a status; a plain POLY2 has x and y only). The pens sit at the given positions in the
 * header; POLY2_A draws its arrowhead in one pen (`penAt`).
 */
interface PolyLayout {
  readonly name: string;
  readonly header: number;
  readonly stride: 2 | 3 | 5;
  readonly penAt?: number;
  readonly fillPenAt?: number;
  readonly bgPenAt?: number;
}

/**
 * POLY2_ family: frame_fill (method) is the sum of 1 (draw the contour), 2 (fill) and 4 (close an
 * open polygon). A status of each point says how its edge is drawn (polygon.ts reads the codes:
 * arcs, relative and polar points, a -1 that closes a hole); an edge is drawn when its status has
 * bit 1 set. The outline is the first contour, every later one a hole.
 */
function polygon(rt: Runtime, args: readonly Expr[], lay: PolyLayout): void {
  const n = rt.numbers(args);
  const count = n[0] ?? 0;
  const method = Math.round(n[1] ?? 1);
  const rows = Math.floor((n.length - lay.header) / lay.stride);
  const used = count > 0 ? Math.min(Math.round(count), rows) : rows;
  if (used < 1) return;
  const points: PolyPoint[] = [];
  for (let k = 0; k < used; k++) {
    const i = lay.header + k * lay.stride;
    points.push({ x: n[i], y: n[i + 1], status: lay.stride === 3 ? Math.round(n[i + 2]) : 1 });
  }
  const cs = contours(points, rt.state, (what) => rt.warn(`${lay.name}: status not drawn as such (${what})`), (n) => rt.spend(n), () => rt.room());
  if (!cs.length) return;
  const drawn = (method & 1) !== 0;
  const closed = (method & 4) !== 0;
  const edges = cs.map((c, ci) => c.pts.map((_, i) => drawn && (c.edgeStatus[i] & 1) !== 0 && (ci > 0 || closed || i < c.pts.length - 1)));
  const fill =
    (method & 2) !== 0 && rt.state.fill !== 0
      ? {
          pattern: rt.state.fill,
          pen: lay.fillPenAt !== undefined ? Math.round(n[lay.fillPenAt]) : rt.state.pen,
          background: lay.bgPenAt !== undefined ? Math.round(n[lay.bgPenAt]) : 0,
        }
      : null;
  if (!drawn && !fill) return;
  const item: PlanItem = {
    k: "poly",
    contours: cs.map((c) => c.pts.map((p) => rt.plan.at(p[0], p[1]))),
    edges,
    pen: lay.penAt !== undefined ? Math.round(n[lay.penAt]) : rt.state.pen,
    lineType: rt.state.lineType,
    fill,
  };
  rt.plan.out.push(item);
}

/** SPLINE2 and SPLINE2A: the points joined by straight segments, since a curve is not fitted here. */
function spline(rt: Runtime, args: readonly Expr[], stride: 3 | 5): void {
  const n = rt.numbers(args);
  const count = n[0] ?? 0;
  const rows = Math.floor((n.length - 2) / stride);
  const used = count > 0 ? Math.min(Math.round(count), rows) : rows;
  if (used < 2) return;
  const pts: Vec2[] = [];
  for (let k = 0; k < used; k++) pts.push(rt.plan.at(n[2 + k * stride], n[3 + k * stride]));
  rt.plan.out.push({ k: "poly", contours: [pts], edges: [pts.map((_, i) => i < pts.length - 1)], pen: rt.state.pen, lineType: rt.state.lineType, fill: null });
}

// ---- PROJECT2: the plan of the 3D -------------------------------------------------------------------

/**
 * The view a PROJECT2 code names: the screen position of a point of the 3D (after the azimuth turn)
 * and the direction toward the viewer. Only the top, bottom and front views are read for now; the
 * other codes (side, axonometric, cut-plane views) are warned about.
 */
interface View {
  readonly screen: (p: readonly number[]) => Vec2;
  readonly toward: Vec3;
}

function viewOf(code: number): View | null {
  switch (code) {
    case 3:
      return { screen: (p) => [p[0], p[1]], toward: [0, 0, 1] };
    case -3:
      // Seen from below with y up, x runs the other way.
      return { screen: (p) => [-p[0], p[1]], toward: [0, 0, -1] };
    case 4:
      // The front: looking along +y, with x to the right and z up.
      return { screen: (p) => [p[0], p[2]], toward: [0, -1, 0] };
    default:
      return null;
  }
}

/** Newell's normal of a planar face, unit length; zero for a degenerate face. */
function normalOf(pts: readonly Vec3[]): Vec3 {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = Math.hypot(x, y, z);
  return l > 0 ? [x / l, y / l, z / l] : [0, 0, 0];
}

const key = (p: readonly number[]): string => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)},${Math.round(p[2] * 1e6)}`;

/**
 * The loops a horizontal plane at height h cuts out of the faces. Each face gives the points where
 * its edges cross the plane; they pair up along the line the plane cuts through the face, and the
 * pairs are the cut segments, which chain into loops over shared points.
 */
function sliceAt(faces: readonly Vec3[][], h: number): Vec3[][] {
  const segs: [Vec3, Vec3][] = [];
  for (const pts of faces) {
    const nrm = normalOf(pts);
    const crossings: Vec3[] = [];
    for (let j = 0; j < pts.length; j++) {
      const a = pts[j], b = pts[(j + 1) % pts.length];
      if (a[2] - h >= 0 === b[2] - h >= 0) continue;
      const t = (h - a[2]) / (b[2] - a[2]);
      crossings.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, h]);
    }
    if (crossings.length < 2 || crossings.length % 2) continue;
    // The plane's line across the face runs along nrm × z; sorting the crossings along it pairs them.
    const d = [nrm[1], -nrm[0]];
    crossings.sort((p, q) => p[0] * d[0] + p[1] * d[1] - (q[0] * d[0] + q[1] * d[1]));
    for (let k = 0; k < crossings.length; k += 2) segs.push([crossings[k], crossings[k + 1]]);
  }
  const at = new Map<string, number[]>();
  segs.forEach(([a, b], i) => {
    for (const p of [a, b]) {
      const k = key(p);
      const list = at.get(k);
      if (list) list.push(i);
      else at.set(k, [i]);
    }
  });
  const used = new Array<boolean>(segs.length).fill(false);
  const loops: Vec3[][] = [];
  for (let s = 0; s < segs.length; s++) {
    if (used[s]) continue;
    used[s] = true;
    const loop: Vec3[] = [segs[s][0], segs[s][1]];
    for (;;) {
      const cur = loop[loop.length - 1];
      const next = (at.get(key(cur)) ?? []).find((i) => !used[i]);
      if (next === undefined) break;
      used[next] = true;
      const [a, b] = segs[next];
      loop.push(key(a) === key(cur) ? b : a);
      if (key(loop[loop.length - 1]) === key(loop[0])) break;
    }
    if (key(loop[loop.length - 1]) === key(loop[0])) loop.pop();
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

const COS_ONE_DEGREE = Math.cos((1 * Math.PI) / 180);

/**
 * PROJECT2 projection_code, angle, method [, parts]: draws the plan of the part's 3D. The bodies are
 * turned by the angle and projected onto the view. Their edges are drawn where the faces on either
 * side differ in facing the viewer (an outline, where one face faces the viewer and the other
 * does not, or where it is a face's own boundary) or where two faces facing the viewer meet at more
 * than a degree. Filled view polygons come from the faces that face the viewer. The parts bits (1
 * cut polygons, 2 cut edges, 4 view polygons, 8 view edges) follow PROJECT2{3}; without parts the
 * view edges are drawn, and the view polygons when the method is shading (3) or 4. Cuts are at
 * GLOB_CSTORY_ELEV when the globals give one, else 1.1 m above the part's base.
 */
function project2(rt: Runtime, args: readonly Expr[], withParts: boolean): void {
  const code = Math.round(numArg(rt, args, 0, 3));
  const angle = numArg(rt, args, 1, 0);
  const method = Math.round(numArg(rt, args, 2, 2));
  const view = viewOf(code);
  if (!view) return rt.warn(`PROJECT2 projection ${code} not drawn`);
  const source = projectSources.get(rt.plan);
  if (!source) return rt.warn("PROJECT2 has no 3D to project");
  const parts = withParts ? Math.round(numArg(rt, args, 3, 15)) : 8 | (method === 3 || method === 4 ? 4 : 0);

  const turn = rotationZ(angle);
  const faces: Vec3[][] = [];
  for (const b of source()) for (const f of b.faces) if (f.pts.length >= 3) faces.push(f.pts.map((p) => apply(turn, p)));
  const sign = faces.map((pts) => {
    const n = normalOf(pts);
    const s = n[0] * view.toward[0] + n[1] * view.toward[1] + n[2] * view.toward[2];
    return s > 1e-9 ? 1 : s < -1e-9 ? -1 : 0;
  });
  const normal = faces.map(normalOf);
  const toPlan = (p: readonly number[]): Vec2 => {
    const s = view.screen(p);
    return rt.plan.at(s[0], s[1]);
  };

  // View edges: the faces on each side of an edge decide it.
  if (parts & 8) {
    const byEdge = new Map<string, { a: Vec3; b: Vec3; faces: number[] }>();
    faces.forEach((pts, fi) =>
      pts.forEach((a, j) => {
        const b = pts[(j + 1) % pts.length];
        const ka = key(a), kb = key(b);
        if (ka === kb) return;
        const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        const e = byEdge.get(k);
        if (e) e.faces.push(fi);
        else byEdge.set(k, { a, b, faces: [fi] });
      }),
    );
    for (const e of byEdge.values()) {
      const s = e.faces.map((f) => sign[f]);
      let draw: boolean;
      if (e.faces.length === 1) draw = true;
      else if (s.some((v) => v > 0) && s.some((v) => v <= 0)) draw = true;
      else if (e.faces.length === 2 && s[0] > 0 && s[1] > 0) {
        const d = normal[e.faces[0]][0] * normal[e.faces[1]][0] + normal[e.faces[0]][1] * normal[e.faces[1]][1] + normal[e.faces[0]][2] * normal[e.faces[1]][2];
        draw = d < COS_ONE_DEGREE;
      } else draw = false;
      if (draw) rt.plan.out.push({ k: "line", a: toPlan(e.a), b: toPlan(e.b), pen: rt.state.pen, lineType: rt.state.lineType });
    }
  }

  // View polygons: the faces that face the viewer, filled with the current fill.
  if ((parts & 4) && rt.state.fill !== 0) {
    faces.forEach((pts, fi) => {
      if (sign[fi] <= 0) return;
      rt.plan.out.push({ k: "poly", contours: [pts.map(toPlan)], edges: [pts.map(() => false)], pen: rt.state.pen, lineType: rt.state.lineType, fill: currentFill(rt) });
    });
  }

  // Cut polygons: the loops of a horizontal cut through the bodies.
  if (parts & 3) {
    const g = rt.value({ k: "ref", ref: { name: "GLOB_CSTORY_ELEV", path: [] } });
    const h = typeof g === "number" && g !== 0 ? g : 1.1;
    for (const loop of sliceAt(faces, h)) {
      const ring = loop.map(toPlan);
      rt.plan.out.push({
        k: "poly",
        contours: [ring],
        edges: [ring.map(() => (parts & 2) !== 0)],
        pen: rt.state.pen,
        lineType: rt.state.lineType,
        fill: (parts & 1) !== 0 ? currentFill(rt) : null,
      });
    }
  }
}

// ---- attributes and definitions --------------------------------------------------------------------

registerCommands({
  LINE2: line2,
  // WALLLINE2 and WALLARC2 are the lines and arcs of a wall's outline, drawn as the plain ones are.
  WALLLINE2: line2,
  RECT2: rect2,
  ARC2: arc2,
  WALLARC2: arc2,
  CIRCLE2: circle2,
  TEXT2: text2,
  // RICHTEXT2 writes a text block's paragraphs, a line each, from its place; the block's width and
  // alignment aren't laid out.
  RICHTEXT2: richText2,

  POLY2: (rt, args) => polygon(rt, args, { name: "POLY2", header: 2, stride: 2 }),
  POLY2_: (rt, args) => polygon(rt, args, { name: "POLY2_", header: 2, stride: 3 }),
  // POLY2_A: the arrowhead's third argument is its pen.
  POLY2_A: (rt, args) => polygon(rt, args, { name: "POLY2_A", header: 3, stride: 3, penAt: 2 }),
  // POLY2_B: the fill pen and the background pen follow the method.
  POLY2_B: (rt, args) => polygon(rt, args, { name: "POLY2_B", header: 4, stride: 3, fillPenAt: 2, bgPenAt: 3 }),
  "POLY2_B{2}": (rt, args) => polygon(rt, args, { name: "POLY2_B{2}", header: 4, stride: 3, fillPenAt: 2, bgPenAt: 3 }),
  "POLY2_B{3}": (rt, args) => polygon(rt, args, { name: "POLY2_B{3}", header: 10, stride: 3, fillPenAt: 2, bgPenAt: 3 }),
  // POLY2_B{5} and {6} carry the fill's pens after the count, the method and two flags, then the fill's orientation.
  "POLY2_B{5}": (rt, args) => polygon(rt, args, { name: "POLY2_B{5}", header: 13, stride: 3, fillPenAt: 4, bgPenAt: 5 }),
  "POLY2_B{6}": (rt, args) => polygon(rt, args, { name: "POLY2_B{6}", header: 12, stride: 3, fillPenAt: 4, bgPenAt: 5 }),
  WALLBLOCK2: (rt, args) => polygon(rt, args, { name: "WALLBLOCK2", header: 4, stride: 3, fillPenAt: 2, bgPenAt: 3 }),
  "WALLBLOCK2{2}": (rt, args) => polygon(rt, args, { name: "WALLBLOCK2{2}", header: 4, stride: 3, fillPenAt: 2, bgPenAt: 3 }),
  SPLINE2: (rt, args) => spline(rt, args, 3),
  SPLINE2A: (rt, args) => spline(rt, args, 5),

  // A wall's hole is a cut through the wall, which the plan has no geometry for.
  WALLHOLE2: () => {},
  // A fragment is another 2D symbol placed here, and the placed symbol is not read yet.
  FRAGMENT2: () => {},
  // DRAWINDEX sets the order drawing goes in, and LINE_PROPERTY a line property the plan does not keep.
  DRAWINDEX: () => {},
  LINE_PROPERTY: () => {},
  // Hotspots and hotlines are for the program to act on, not for the plan.
  HOTSPOT2: () => {},
  HOTLINE2: () => {},
  HOTARC2: () => {},
  // Paragraphs and text blocks draw nothing themselves: RICHTEXT2 writes them.
  TEXTBLOCK: textBlock,
  PARAGRAPH: paragraph,
  "PARAGRAPH PEN": paragraphSetting("pen"),
  "PARAGRAPH STYLE": paragraphSetting("style"),
  "PARAGRAPH MATERIAL": () => {},
  "PARAGRAPH TEXT": paragraphText,
  ENDPARAGRAPH: endParagraph,
  // A picture is an image placed in the symbol; it has no geometry here.
  PICTURE2: () => {},
  "PICTURE2{2}": () => {},

  LINE_TYPE: (rt, args) => {
    if (args.length) rt.state.lineType = attribute(rt, args[0], "lineType");
  },
  "SET LINE_TYPE": (rt, args) => {
    if (args.length) rt.state.lineType = attribute(rt, args[0], "lineType");
  },
  FILL: (rt, args) => {
    if (args.length) rt.state.fill = attribute(rt, args[0], "fill");
  },
  "SET FILL": (rt, args) => {
    if (args.length) rt.state.fill = attribute(rt, args[0], "fill");
  },
  STYLE: (rt, args) => {
    if (args.length) rt.state.style = rt.string(args[0]).toUpperCase();
  },
  "SET STYLE": (rt, args) => {
    if (args.length) rt.state.style = rt.string(args[0]).toUpperCase();
  },
  // DEFINE STYLE name, font, size, …: the size and font TEXT2 uses for the style.
  "DEFINE STYLE": (rt, args) => defineStyle(rt, args),
  "DEFINE STYLE{2}": (rt, args) => defineStyle(rt, args),

  PROJECT2: (rt, args) => project2(rt, args, false),
  "PROJECT2{2}": (rt, args) => project2(rt, args, false),
  "PROJECT2{3}": (rt, args) => project2(rt, args, true),
  // PROJECT2{4} takes the {3} arguments as far as they are read; its extra cut-plane arguments are not yet.
  "PROJECT2{4}": (rt, args) => project2(rt, args, true),
  // DRAWING3 is the older name of the same projection: its arguments are PROJECT2's.
  DRAWING3: (rt, args) => project2(rt, args, false),
});
