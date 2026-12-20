// Roof: a hip, gable or custom roof over the outline its walls stand on (the walls' outer faces). The
// roof is worked out by the straight skeleton in app/roofShapes.ts, so changing a setting draws it
// again rather than leaving a dead group. Every edge of the outline is an eave, or a gable when the
// Form or Gables say so. Fascia and gutter run along the eaves, outside the roof. Edges are numbered
// as the Path's corners are: edge n runs from corner n to the next corner.

import type { Pt, RecordValue } from "@rodeo.build/vwx";
import { buildRoof, eaveHeightFor, eaveTopFor, roofProblem, type EaveProfile, type Roof, type RoofSpec } from "@rodeo.build/building/roofShapes";
import { buildDormers, parseDormers, siteOf, type DormerBuild, type DormerRoof, type DormerSite } from "../dormers.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, hidden, info, length, material, number, text, type BuildingKind, type Values } from "../kind.ts";
import { centroid, dist, lerp, offsetRing, planDashes, planLine, planPoly, planText, prism, ringArea, unit, type Face, type PlanItem, type SolidPart } from "../kit.ts";
import { materialOf } from "../materials.ts";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";

const EAVE: Readonly<Record<string, EaveProfile>> = { Square: "square", Vertical: "vertical", Horizontal: "horizontal", Double: "double" };

// the fascia and gutter, in mm (the gutter's width is its outward reach past the fascia)
const FASCIA_THICK = 20;
const FASCIA_DEPTH = 175;
const GUTTER_WIDTH = 110;
const GUTTER_DEPTH = 60;
const GUTTER_WALL = 4;
/** the gutter's top sits this far under the roof's edge */
const GUTTER_DROP = 10;

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
const cross = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;

/** The Path's corners as drawn, the ones that are numbers. */
function pathOf(v: Values): Pt[] {
  const raw = v.json<unknown>("Path", []);
  if (!Array.isArray(raw)) return [];
  const out: Pt[] = [];
  for (const p of raw as Array<Partial<Pt> | null>) if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) out.push({ x: p.x as number, y: p.y as number });
  return out;
}

/**
 * The outline the roof is worked out on, counter-clockwise, and for each Path edge the ring's edge
 * it belongs to. Repeated corners and corners running straight on are dropped the way roofOutline
 * drops them, so an edge that runs on keeps the number of its first part.
 */
function outlineOf(raw: readonly Pt[]): { ring: Pt[]; ringEdge: number[] } {
  const n = raw.length;
  const none = { ring: [] as Pt[], ringEdge: raw.map(() => -1) };
  if (n < 3) return none;
  const kept: number[] = [];
  for (let i = 0; i < n; i++) if (!kept.length || dist(raw[kept[kept.length - 1]], raw[i]) > 1e-6) kept.push(i);
  while (kept.length > 1 && dist(raw[kept[kept.length - 1]], raw[kept[0]]) <= 1e-6) kept.pop();
  const m0 = kept.length;
  const corners = kept.filter((k, j) => {
    const u = sub(raw[k], raw[kept[(j + m0 - 1) % m0]]);
    const w = sub(raw[kept[(j + 1) % m0]], raw[k]);
    const lu = Math.hypot(u.x, u.y);
    const lw = Math.hypot(w.x, w.y);
    return !(lu > 0 && lw > 0 && Math.abs(cross(u, w)) / (lu * lw) <= 1e-6 && dot(u, w) > 0);
  });
  const m = corners.length;
  if (m < 3) return none;
  const pts = corners.map((k) => raw[k]);
  const reversed = ringArea(pts) < 0;
  const ring = reversed ? [...pts].reverse() : pts;
  const ringEdge = raw.map((_, i) => {
    // the corner whose edge runs past this Path edge's start
    const j = corners.findIndex((a, jj) => {
      const b = corners[(jj + 1) % m];
      return ((i - a + n) % n) < ((b - a + n) % n);
    });
    // reversing a ring turns edge j into edge m-2-j, both counted from the ring's first corner
    return reversed ? (((m - 2 - j) % m) + m) % m : j;
  });
  return { ring, ringEdge };
}

/** The Path's edge numbers (1 from the first corner) that Gables names, sorted; null when the text isn't a list of them. */
function gableNumbers(typed: string, count: number): number[] | null {
  const out = new Set<number>();
  for (const part of typed.split(/[\s,;]+/)) {
    if (part === "") continue;
    if (!/^\d+$/.test(part)) return null;
    const k = Number(part);
    if (k < 1 || k > count) return null;
    out.add(k);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * The Path's edges (1 from the first corner) with a pitch of their own, from Pitches' rows such as
 * "2: 50, 4: 20", each pitch in degrees from 5 to 75; null when the text isn't such rows.
 */
function pitchRows(typed: string, count: number): Map<number, number> | null {
  const out = new Map<number, number>();
  for (const part of typed.split(/[,;\n]+/)) {
    if (part.trim() === "") continue;
    const m = /^\s*(\d+)\s*[:=]\s*(\d+(?:\.\d+)?)\s*°?\s*$/.exec(part);
    if (!m) return null;
    const k = Number(m[1]);
    const degrees = Number(m[2]);
    if (k < 1 || k > count || degrees < 5 || degrees > 75 || out.has(k)) return null;
    out.set(k, degrees);
  }
  return out;
}

/**
 * The two shortest edges that face each other across the outline (antiparallel, with the other one
 * on the inside of the first and along it), as 1-based Path edge numbers; none when no two face.
 */
function facingEdges(raw: readonly Pt[]): number[] {
  const n = raw.length;
  if (n < 3) return [];
  const edges = raw.map((a, i) => ({ a, b: raw[(i + 1) % n], i, len: dist(a, raw[(i + 1) % n]) }));
  const sign = ringArea(raw) < 0 ? -1 : 1;
  const shortest = edges.filter((e) => e.len > 1e-6).sort((x, y) => x.len - y.len || x.i - y.i);
  for (const e of shortest) {
    const u = unit(e.a, e.b);
    const inward = { x: -u.y * sign, y: u.x * sign };
    const mid = lerp(e.a, e.b, 0.5);
    let best: number | null = null;
    let bestDepth = Infinity;
    for (const f of edges) {
      if (f.i === e.i || f.len <= 1e-6) continue;
      const w = unit(f.a, f.b);
      if (dot(u, w) > -0.99) continue;
      const depth = dot(sub(lerp(f.a, f.b, 0.5), mid), inward);
      if (depth <= 1e-6) continue;
      const along = [dot(sub(f.a, e.a), u), dot(sub(f.b, e.a), u)];
      if (Math.min(e.len, Math.max(...along)) - Math.max(0, Math.min(...along)) <= 1e-6) continue;
      if (depth < bestDepth) {
        bestDepth = depth;
        best = f.i;
      }
    }
    if (best !== null) return [e.i + 1, best + 1].sort((x, y) => x - y);
  }
  return [];
}

/** Everything the roof is made of, from the settings; a string when they can't make one. */
interface Setup {
  readonly raw: Pt[];
  readonly ring: Pt[];
  /** the ring edge each Path edge is part of, -1 for none */
  readonly ringEdge: number[];
  readonly spec: RoofSpec;
}

function setupOf(v: Values): Setup | string {
  const raw = pathOf(v);
  const { ring, ringEdge } = outlineOf(raw);
  if (ring.length < 3 || Math.abs(ringArea(ring)) < 1) return "A roof takes an outline of three corners or more.";
  const edges = gableNumbers(v.text("Gables"), raw.length);
  if (!edges) return `Gables takes edge numbers from 1 to ${raw.length}, such as "1, 3".`;
  const gables = new Set(edges.map((k) => ringEdge[k - 1]).filter((e) => e >= 0));
  const rows = pitchRows(v.text("Pitches"), raw.length);
  if (!rows) return `Pitches takes rows such as "2: 50, 4: 20": edge numbers from 1 to ${raw.length}, pitches from 5 to 75 degrees.`;
  // edges that run on from one another are one side of the roof, so they can't take two pitches
  const slopes = new Map<number, number>();
  for (const [k, degrees] of rows) {
    const e = ringEdge[k - 1];
    if (e < 0) continue;
    if (gables.has(e)) return `Edge ${k} is a gable, so it has no pitch.`;
    const radians = (degrees * Math.PI) / 180;
    if (slopes.has(e) && slopes.get(e) !== radians) return `Edge ${k} runs on from an edge with another pitch: give them the same pitch.`;
    slopes.set(e, radians);
  }
  const spec: RoofSpec = {
    eave: EAVE[v.text("Eave")] ?? "square",
    vertical: v.num("FasciaDepth"),
    thickness: v.num("Thickness"),
    bearingInset: v.num("BearingInset"),
    outline: ring,
    gables,
    pitch: (v.num("Pitch") * Math.PI) / 180,
    ...(slopes.size ? { slopes } : {}),
    bearingHeight: v.num("BearingHeight"),
    overhang: v.num("Overhang"),
    gableWall: v.num("GableWall"),
  };
  return { raw, ring, ringEdge, spec };
}

/** The highest corner of `faces` at a corner of the roof's edge: the top of the eave. */
function eaveTop(faces: readonly Face[], eaves: readonly Pt[]): number {
  let top = -Infinity;
  for (const f of faces)
    for (let i = 0; i + 2 < f.length; i += 3) {
      if (eaves.some((e) => Math.hypot(e.x - f[i], e.y - f[i + 1]) < 1e-3)) top = Math.max(top, f[i + 2]);
    }
  return top;
}

function highest(faces: readonly Face[]): number {
  let top = -Infinity;
  for (const f of faces) for (let i = 2; i < f.length; i += 3) top = Math.max(top, f[i]);
  return top;
}

function sameList(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** The dormers Dormers names on this roof, or the reason they can't stand on it. */
function dormersFor(v: Values, s: Setup, bare: Roof): DormerBuild | string {
  const rows = parseDormers(v.text("Dormers"), s.raw.length);
  if (typeof rows === "string") return rows;
  const sites: DormerSite[] = [];
  for (const row of rows) {
    const site = siteOf(row, s.ringEdge[row.edge - 1], s.raw, s.ring);
    if (typeof site === "string") return site;
    sites.push(site);
  }
  const under: DormerRoof = {
    ring: s.ring,
    eaves: bare.eaves,
    overhang: s.spec.overhang,
    gables: s.spec.gables,
    top0: eaveTopFor(s.spec),
    tanOf: (e) => Math.tan(s.spec.slopes?.get(e) ?? s.spec.pitch),
    solid: bare.solid,
    plumb: s.spec.thickness / Math.cos(s.spec.pitch),
    ridge: highest(bare.solid),
  };
  return buildDormers(rows, sites, under);
}

/** The area of a planar face, in mm2. */
function faceArea(f: Face): number {
  const p = (i: number): number[] => [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
  let n = [0, 0, 0];
  const count = f.length / 3;
  for (let i = 0; i < count; i++) {
    const a = p(i);
    const b = p((i + 1) % count);
    n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])];
  }
  return Math.hypot(n[0], n[1], n[2]) / 2;
}

export const roof: BuildingKind = {
  name: "Rodeo Roof",
  label: "Roof",
  blurb: "A hip, gable or custom roof over its walls, with fascia and gutter",
  place: "path",
  closed: true,
  minPoints: 3,
  pathField: "Path",
  fields: [
    text("Mark", "Mark"),
    choice("Form", "Form", "Hip", ["Hip", "Gable", "Custom"]),
    text("Gables", "Gables", ""),
    number("Pitch", "Pitch", 35, { min: 5, max: 75 }),
    text("Pitches", "Pitches", ""),
    text("Dormers", "Dormers", ""),
    material("DormerWallMat", "Dormer Wall Material", "Render White", { when: (v) => v.text("Dormers").trim() !== "" }),
    length("Overhang", "Overhang", 450),
    length("Thickness", "Thickness", 250),
    length("BearingHeight", "Bearing Height", 2700),
    length("BearingInset", "Bearing Inset", 100),
    choice("Eave", "Eave", "Square", ["Square", "Vertical", "Horizontal", "Double"]),
    length("FasciaDepth", "Fascia Depth", 100, { when: (v) => v.text("Eave") === "Double" }),
    length("GableWall", "Gable Wall Thickness", 0),
    material("GableWallMat", "Gable Wall Material", "Brick Red", { when: (v) => v.num("GableWall") > 0 }),
    material("Covering", "Covering", "Slate"),
    bool("Fascia", "Fascia", true),
    material("FasciaMat", "Fascia Material", "Painted Timber White", { when: (v) => v.bool("Fascia") }),
    bool("Gutter", "Gutter", true),
    material("GutterMat", "Gutter Material", "uPVC White", { when: (v) => v.bool("Gutter") }),
    bool("ShowEdgeNumbers", "Show Edge Numbers", false),
    info("RoofArea", "Roof Area", { group: "Sizes" }),
    info("PlanArea", "Plan Area", { group: "Sizes" }),
    info("RidgeHeight", "Ridge Height", { group: "Sizes" }),
    info("EaveHeight", "Eave Height", { group: "Sizes" }),
    hidden("Path", "[]"),
  ],
  from(g): Record<string, RecordValue> {
    // a dragged rectangle is an outline of four corners
    if (g.kind !== "rect") return {};
    return { Path: JSON.stringify([{ x: 0, y: 0 }, { x: g.width, y: 0 }, { x: g.width, y: g.height }, { x: 0, y: g.height }]) };
  },
  follow(v, changed): Record<string, RecordValue> {
    const raw = pathOf(v);
    // choosing a form writes its gables; typing gables sets the form, Custom unless they match one
    if (changed.includes("Form")) {
      const form = v.text("Form");
      if (form === "Hip") return { Gables: "" };
      if (form === "Gable") return { Gables: facingEdges(raw).join(", ") };
      return {};
    }
    if (changed.includes("Gables")) {
      const typed = gableNumbers(v.text("Gables"), raw.length);
      if (!typed) return {};
      if (!typed.length) return { Form: "Hip" };
      return { Form: sameList(typed, facingEdges(raw)) ? "Gable" : "Custom" };
    }
    // a gable roof whose outline was reshaped keeps its gables on the two facing short edges
    if (changed.includes("Path") && v.text("Form") === "Gable") return { Gables: facingEdges(raw).join(", ") };
    return {};
  },
  problem(v) {
    const s = setupOf(v);
    if (typeof s === "string") return s;
    const why = roofProblem(s.spec);
    if (why) return why;
    const bare = buildRoof(s.spec);
    if (!bare) return "This roof can't be worked out: check its overhang and that the outline doesn't cross.";
    const dormers = dormersFor(v, s, bare);
    return typeof dormers === "string" ? dormers : dormers.problem;
  },
  build(v, ctx) {
    startBuildingWasm();
    const s = setupOf(v);
    const bare = typeof s === "string" ? null : buildRoof({ ...s.spec, gableWall: 0 });
    if (typeof s === "string" || !bare) return { plan: [], solids: [] };
    const eaves = bare.eaves;
    const n = eaves.length;
    const covering = v.text("Covering");

    // the roof, and the walls under its gables (the same faces again, after the roof's own)
    const wallFaces = s.spec.gableWall > 0 ? (buildRoof(s.spec)?.solid ?? []).slice(bare.solid.length) : [];
    // the dormers come first: the roof under them is cut open where their openings are
    const dormers = dormersFor(v, s, bare);
    const roofFaces = typeof dormers === "string" ? bare.solid : (dormers.roofSolid ?? bare.solid);
    const solids: SolidPart[] = [{ role: "Roof", material: covering, faces: roofFaces }];
    if (wallFaces.length) solids.push({ role: "Gable Wall", material: v.text("GableWallMat"), faces: wallFaces });

    // the dormers stand on the roof: their roofs in its covering, their walls and cheeks in the wall
    // material, and the window's frame and glass as a curtain wall's
    const dormerMaterial: Record<string, string> = { "Dormer Roof": covering, "Dormer Wall": v.text("DormerWallMat"), "Dormer Window": "Aluminium Black", "Dormer Glass": "Glass" };
    if (typeof dormers === "string") return { plan: [], solids: [] };
    for (const [role, faces] of Object.entries(dormers.parts)) if (faces.length) solids.push({ role, material: dormerMaterial[role], faces });
    let dormerRoofArea = 0;
    for (const f of dormers.roofTop) dormerRoofArea += faceArea(f);

    // the fascia and gutter hang outside the eave edges, which are the edges that aren't gables
    const top = eaveTop(bare.solid, eaves);
    const eaveEdges = Array.from({ length: n }, (_, k) => k).filter((k) => !s.spec.gables.has(k));
    if (v.bool("Fascia") || v.bool("Gutter")) {
      const outer = (d: number): Pt[] => offsetRing(eaves, d);
      const fascia: Face[] = [];
      const gutter: Face[] = [];
      const fasciaOuter = outer(FASCIA_THICK);
      const backIn = outer(FASCIA_THICK + GUTTER_WALL);
      const frontIn = outer(FASCIA_THICK + GUTTER_WIDTH - GUTTER_WALL);
      const front = outer(FASCIA_THICK + GUTTER_WIDTH);
      const gutterTop = top - GUTTER_DROP;
      const gutterBottom = gutterTop - GUTTER_DEPTH;
      for (const k of eaveEdges) {
        const k1 = (k + 1) % n;
        if (v.bool("Fascia")) fascia.push(...prism([eaves[k], eaves[k1], fasciaOuter[k1], fasciaOuter[k]], top - FASCIA_DEPTH, top));
        if (v.bool("Gutter")) {
          gutter.push(...prism([fasciaOuter[k], fasciaOuter[k1], backIn[k1], backIn[k]], gutterBottom, gutterTop));
          gutter.push(...prism([frontIn[k], frontIn[k1], front[k1], front[k]], gutterBottom, gutterTop));
          gutter.push(...prism([backIn[k], backIn[k1], frontIn[k1], frontIn[k]], gutterBottom, gutterBottom + GUTTER_WALL));
        }
      }
      if (fascia.length) solids.push({ role: "Fascia", material: v.text("FasciaMat"), faces: fascia });
      if (gutter.length) solids.push({ role: "Gutter", material: v.text("GutterMat"), faces: gutter });
    }

    // the plan: the roof's edge, its ridges, hips and valleys, and the wall line dashed under it
    const plan: PlanItem[] = [planPoly(eaves, true, { weight: 0.25, fill: materialOf(covering).color, opacity: 0.1 })];
    for (const [a, b] of bare.lines) plan.push(planLine(a, b, { weight: 0.18 }));
    plan.push(planDashes([...s.ring, s.ring[0]], 3 * ctx.scale, 2 * ctx.scale, { weight: 0.13 }));
    plan.push(...dormers.plan);
    if (v.bool("ShowEdgeNumbers")) {
      s.raw.forEach((p, i) => {
        const q = s.raw[(i + 1) % s.raw.length];
        if (dist(p, q) > 1) plan.push(planText(lerp(p, q, 0.5), String(i + 1), 2.5 * ctx.scale));
      });
    }
    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(centroid(eaves), mark, 2.5 * ctx.scale));

    const planArea = Math.abs(ringArea(eaves));
    const pitch = s.spec.pitch;
    return {
      plan,
      solids,
      data: {
        RoofArea: ctx.area(bare.area + dormerRoofArea - (typeof dormers === "string" ? 0 : dormers.removedArea)),
        PlanArea: ctx.area(planArea),
        RidgeHeight: ctx.len(highest(bare.solid)),
        EaveHeight: ctx.len(eaveHeightFor(s.spec, pitch, s.spec.bearingHeight, s.spec.overhang)),
      },
    };
  },
};

registerBuilding(roof);
