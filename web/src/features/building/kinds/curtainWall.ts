// Curtain Wall: a glazed screen along a line. A stick system of mullions and transoms with glass
// between them (doors, solid panels and open bays can be set in any bay), a frameless glass screen on
// channels, sliding doors or bifold doors on tracks, or a shopfront with a stall riser and a door. The
// origin is the wall's start at the floor; it runs along +x, centred on the x axis in thickness.

import type { RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, length, material, text, type BuildingKind, type BuildContext, type Gesture, type Values } from "../kind.ts";
import { box, planArc, planLine, planPoly, planText, pt, rectRing, turned, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";
import { materialOf } from "../materials.ts";

const STICK = "Stick (Mullions and Transoms)";
const FRAMELESS = "Frameless Glass";
const SLIDING = "Sliding Doors";
const BIFOLD = "Bifold Doors";
const SHOPFRONT = "Shopfront";
const SYSTEMS = [STICK, FRAMELESS, SLIDING, BIFOLD, SHOPFRONT];

const LEAF_FRAME = 60; // a door or sliding leaf's frame on its face
const LEAF_DEPTH = 40; // a leaf's frame through the wall
const LEAF_OFFSET = 50; // sliding leaves run either side of the centre line
const LEAF_GAP = 4; // between bifold leaves
const BIFOLD_MAX = 700; // the widest bifold leaf
const DOOR_OPEN = 30; // degrees a hinged door stands open
const HANDLE_LOW = 900; // a handle's height on a leaf, from its foot
const HANDLE_HIGH = 1050;
const SOLID_DEPTH = 60; // an insulated panel through the wall
const TRACK_HEAD = 30; // the head and sill tracks of sliding and bifold doors
const TRACK_SILL = 20;
const TRACK_DEPTH = 150; // through the wall
const CHANNEL_JOINT = 5; // half a 10 mm joint between frameless panels
const CHANNEL_PLATE = 10;
const CHANNEL_HIGH = 100;
const CHANNEL_DEPTH = 30;

type PanelKind = "Glass" | "Solid" | "Door" | "Open";
interface PanelRow {
  readonly bay: number | "*";
  readonly row: number;
  readonly kind: "Solid" | "Door" | "Open";
}

const stickish = (v: Values): boolean => v.text("System") === STICK || v.text("System") === SHOPFRONT;

/** The bays a wall of `length` divides into, no wider than `widest`, evenly. */
function bayCount(length: number, widest: number): number {
  return Math.max(1, Math.ceil(length / Math.max(100, widest) - 1e-9));
}

/** The transoms' heights from the foot, sorted, or null when one of them isn't a number. */
function transomsOf(src: string): number[] | null {
  const out: number[] = [];
  for (const piece of src.split(",")) {
    const s = piece.trim();
    if (!s) continue;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    out.push(n);
  }
  return out.sort((a, b) => a - b);
}

/** The panel rows "bay, row = kind" separated by ";" (bay "*" is every bay), and the first row that isn't one. */
export function parsePanels(src: string): { rows: PanelRow[]; bad: string | null } {
  const rows: PanelRow[] = [];
  for (const piece of src.split(";")) {
    const s = piece.trim();
    if (!s) continue;
    const m = /^(\*|\d+)\s*,\s*(\d+)\s*=\s*(Solid|Door|Open)$/i.exec(s);
    if (!m) return { rows, bad: s };
    const word = m[3].toLowerCase();
    const kind = word === "solid" ? "Solid" : word === "door" ? "Door" : "Open";
    rows.push({ bay: m[1] === "*" ? "*" : Number(m[1]), row: Number(m[2]), kind });
  }
  return { rows, bad: null };
}

/** The settings each system writes when it is chosen. */
const PRESETS: Readonly<Record<string, Readonly<Record<string, RecordValue>>>> = {
  [STICK]: { BayWidth: 1000, Transoms: "2100", MullionWidth: 50, MullionDepth: 150, TransomWidth: 50, Frame: true, GlassThk: 24, Panels: "" },
  [FRAMELESS]: { BayWidth: 1200, Transoms: "", Frame: false, GlassThk: 12, Panels: "" },
  [SLIDING]: { BayWidth: 1000, Transoms: "", Frame: false, GlassThk: 24, Panels: "" },
  [BIFOLD]: { BayWidth: 1000, Transoms: "", Frame: false, GlassThk: 24, Panels: "" },
  [SHOPFRONT]: { BayWidth: 1000, Transoms: "300, 2100", MullionWidth: 50, MullionDepth: 150, TransomWidth: 50, Frame: true, GlassThk: 24, Panels: "*, 1 = Solid; 2, 1 = Door; 2, 2 = Open" },
};

/**
 * A leaf (a door, a sliding or bifold leaf): its frame and glass between x0..x1 and zb..zt, centred on
 * the line y = yc, with a bar handle on its free end when `handle` is set.
 */
function leafFaces(x0: number, x1: number, zb: number, zt: number, yc: number, gt: number, handle: boolean): { frame: Face[]; glass: Face[]; handle: Face[] } {
  const f = LEAF_FRAME;
  const h = LEAF_DEPTH / 2;
  const frame = [
    ...box(x0, yc - h, zb, x0 + f, yc + h, zt),
    ...box(x1 - f, yc - h, zb, x1, yc + h, zt),
    ...box(x0 + f, yc - h, zb, x1 - f, yc + h, zb + f),
    ...box(x0 + f, yc - h, zt - f, x1 - f, yc + h, zt),
  ];
  const glass = box(x0 + f + 1, yc - gt / 2, zb + f + 1, x1 - f - 1, yc + gt / 2, zt - f - 1);
  const grip = handle && zt - zb > HANDLE_HIGH + 150 ? box(x1 - 45, yc - 45, zb + HANDLE_LOW, x1 - 25, yc - h, zb + HANDLE_HIGH) : [];
  return { frame, glass, handle: grip };
}

export const curtainWall: BuildingKind = {
  name: "Rodeo Curtain Wall",
  label: "Curtain Wall",
  blurb: "A glazed screen of mullions, transoms and glass, frameless, sliding or bifold doors, or a shopfront",
  place: "linear",
  fields: [
    length("Length", "Length", 4000, { group: "Size" }),
    length("Height", "Height", 2700, { group: "Size" }),
    length("Bottom", "Bottom", 0, { min: -100000, group: "Size" }),
    choice("System", "System", STICK, SYSTEMS, { group: "System" }),
    length("BayWidth", "Bay Width", 1000, { min: 100, group: "Bays" }),
    info("Bays", "Bays", { group: "Bays" }),
    text("Transoms", "Transoms", "2100", { group: "Frame", when: stickish }),
    length("MullionWidth", "Mullion Width", 50, { group: "Frame", when: stickish }),
    length("MullionDepth", "Mullion Depth", 150, { group: "Frame", when: stickish }),
    length("TransomWidth", "Transom Width", 50, { group: "Frame", when: stickish }),
    bool("Frame", "Perimeter Frame", true, { group: "Frame", when: stickish }),
    length("GlassThk", "Glass Thickness", 24, { min: 1, group: "Glass" }),
    text("Panels", "Panels", "", { group: "Panels", when: stickish }),
    material("FrameMat", "Frame Material", "Aluminium Black", { group: "Materials" }),
    material("PanelMat", "Panel Material", "Aluminium", { group: "Materials" }),
    text("Mark", "Mark"),
    info("GlassArea", "Glass Area", { group: "Totals" }),
    info("FrameLength", "Frame Length", { group: "Totals" }),
  ],
  from(g: Gesture): Record<string, RecordValue> {
    // a dragged line sets the wall's length when it is more than 300 mm
    if (g.kind !== "linear" || g.length <= 300) return {};
    return { Length: Math.round(g.length) };
  },
  follow(v, changed): Record<string, RecordValue> {
    // choosing a system writes its settings
    if (!changed.includes("System")) return {};
    return { ...(PRESETS[v.text("System")] ?? {}) };
  },
  problem(v) {
    const L = v.num("Length");
    const H = v.num("Height");
    if (L < 300) return "A curtain wall is at least 300 mm long.";
    if (H < 300) return "A curtain wall is at least 300 mm high.";
    if (!stickish(v)) return null;
    const ts = transomsOf(v.text("Transoms"));
    if (ts === null) return 'Transoms are heights in millimetres separated by commas, such as "2100".';
    if (ts.some((t) => t <= 0 || t >= H)) return "A transom sits between the foot and the head of the wall.";
    const levels = [0, ...ts, H];
    if (levels.some((z, i) => i > 0 && z - levels[i - 1] < 100)) return "Transoms are at least 100 mm apart and clear of the foot and head.";
    const n = bayCount(L, v.num("BayWidth"));
    if (L / n <= v.num("MullionWidth") + 20) return "The mullions leave no room for glass in a bay.";
    const { rows, bad } = parsePanels(v.text("Panels"));
    if (bad !== null) return `The panel "${bad}" is not "bay, row = Solid, Door or Open", such as "2, 1 = Door".`;
    for (const r of rows) {
      if (r.bay !== "*" && (r.bay < 1 || r.bay > n)) return `There is no bay ${r.bay}: the wall has ${n}.`;
      if (r.row < 1 || r.row > ts.length + 1) return `There is no row ${r.row}: the wall has ${ts.length + 1}.`;
    }
    return null;
  },
  build(v, ctx: BuildContext): Built {
    const sys = v.text("System");
    const stick = sys === STICK || sys === SHOPFRONT;
    const L = v.num("Length");
    const H = v.num("Height");
    const B = v.num("Bottom");
    const gt = v.num("GlassThk");
    const frameMat = v.text("FrameMat");
    const panelMat = v.text("PanelMat");
    const frameTint = materialOf(frameMat).color;
    const panelTint = materialOf(panelMat).color;
    const n = bayCount(L, v.num("BayWidth"));
    const w = L / n;
    const grid = (i: number): number => i * w;

    const plan: PlanItem[] = [];
    const mullions: Face[] = [];
    const transoms: Face[] = [];
    const heads: Face[] = [];
    const sills: Face[] = [];
    const doors: Face[] = [];
    const handles: Face[] = [];
    const tracks: Face[] = [];
    const leaves: Face[] = [];
    const channels: Face[] = [];
    const glass: Face[] = [];
    const panels: Face[] = [];
    let glassArea = 0;
    let frameLength = 0;

    // the plan's two faces of the frame, and how far they are from the centre line
    const depth = sys === FRAMELESS ? CHANNEL_DEPTH / 2 : sys === SLIDING || sys === BIFOLD ? TRACK_DEPTH / 2 : v.num("MullionDepth") / 2;
    plan.push(planLine(pt(0, -depth), pt(L, -depth), { weight: 0.25 }), planLine(pt(0, depth), pt(L, depth), { weight: 0.25 }));

    if (stick) {
      const frame = v.bool("Frame");
      const MW = v.num("MullionWidth");
      const D = v.num("MullionDepth");
      const TW = v.num("TransomWidth");
      // the transoms are heights above the foot; tz are the same heights above the layer
      const ts = (transomsOf(v.text("Transoms")) ?? []).filter((t) => t > 0 && t < H);
      const tz = ts.map((t) => B + t);
      const m = ts.length + 1;
      const sillH = frame ? MW : 0;
      const { rows } = parsePanels(v.text("Panels"));
      const kindAt = (k: number, r: number): PanelKind => {
        let kind: PanelKind = "Glass";
        for (const p of rows) if ((p.bay === "*" || p.bay === k) && p.row === r) kind = p.kind;
        return kind;
      };
      const rowBottom = (r: number): number => (r === 1 ? B + sillH : tz[r - 2] + TW / 2);
      const rowTop = (r: number): number => (r === m ? B + H - sillH : tz[r - 1] - TW / 2);

      // a door runs up through the open panes above it: the transoms it passes are cut
      const cut = new Set<string>();
      const doorTop = new Map<string, number>();
      for (let k = 1; k <= n; k++)
        for (let r = 1; r <= m; r++) {
          if (kindAt(k, r) !== "Door") continue;
          let top = r;
          while (top < m && kindAt(k, top + 1) === "Open") top++;
          doorTop.set(`${k}:${r}`, top);
          for (let j = r; j < top; j++) cut.add(`${k}:${j}`);
        }

      // the uprights, full height, at every grid line (the end ones too)
      for (let i = 0; i <= n; i++) {
        mullions.push(...box(grid(i) - MW / 2, -D / 2, B, grid(i) + MW / 2, D / 2, B + H));
        plan.push(planPoly(rectRing(grid(i) - MW / 2, -D / 2, grid(i) + MW / 2, D / 2), true, { weight: 0.25, fill: frameTint, opacity: 0.25 }));
      }
      frameLength += (n + 1) * H;

      for (let k = 1; k <= n; k++) {
        const x0 = grid(k - 1) + MW / 2;
        const x1 = grid(k) - MW / 2;
        if (frame) {
          heads.push(...box(x0, -D / 2, B + H - MW, x1, D / 2, B + H));
          frameLength += x1 - x0;
          // no sill under a door
          if (kindAt(k, 1) !== "Door") {
            sills.push(...box(x0, -D / 2, B, x1, D / 2, B + MW));
            frameLength += x1 - x0;
          }
        }
        tz.forEach((t, idx) => {
          if (cut.has(`${k}:${idx + 1}`)) return;
          transoms.push(...box(x0, -D / 2, t - TW / 2, x1, D / 2, t + TW / 2));
          frameLength += x1 - x0;
        });

        for (let r = 1; r <= m; r++) {
          const kind = kindAt(k, r);
          if (kind === "Open") continue;
          if (kind === "Door") {
            const top = doorTop.get(`${k}:${r}`) ?? r;
            const zb = r === 1 ? B : rowBottom(r);
            const zt = rowTop(top);
            // the leaf hangs from the hinge at the mullion, 10 mm in so it swings clear
            const px = x0 + 10;
            const leaf = leafFaces(px, x1, zb, zt, 0, gt, true);
            const pivot = pt(px, 0);
            doors.push(...turned(leaf.frame, -DOOR_OPEN, pivot));
            handles.push(...turned(leaf.handle, -DOOR_OPEN, pivot));
            glass.push(...turned(leaf.glass, -DOOR_OPEN, pivot));
            glassArea += (x1 - 61 - (px + 61)) * (zt - 61 - (zb + 61));
            const swing = x1 - px;
            const a = (-DOOR_OPEN * Math.PI) / 180;
            plan.push(planLine(pivot, pt(px + swing * Math.cos(a), swing * Math.sin(a)), { weight: 0.18 }));
            plan.push(planArc(pivot, swing, -90, 90, { weight: 0.13 }));
          } else if (kind === "Solid") {
            panels.push(...box(x0 + 1, -SOLID_DEPTH / 2, rowBottom(r) + 1, x1 - 1, SOLID_DEPTH / 2, rowTop(r) - 1));
            plan.push(planPoly(rectRing(x0, -SOLID_DEPTH / 2, x1, SOLID_DEPTH / 2), true, { weight: 0.18, fill: panelTint, opacity: 0.25 }));
          } else {
            const zlo = rowBottom(r) + 1;
            const zhi = rowTop(r) - 1;
            glass.push(...box(x0 + 1, -gt / 2, zlo, x1 - 1, gt / 2, zhi));
            glassArea += (x1 - x0 - 2) * (zhi - zlo);
            plan.push(planLine(pt(x0 + 1, 0), pt(x1 - 1, 0), { weight: 0.13 }));
          }
        }
      }
    } else if (sys === FRAMELESS) {
      // a U channel along the foot and the head, its slot taking the glass
      const hb = B + H;
      channels.push(
        ...box(0, -CHANNEL_DEPTH / 2, B, L, CHANNEL_DEPTH / 2, B + CHANNEL_PLATE),
        ...box(0, -CHANNEL_DEPTH / 2, B + CHANNEL_PLATE, L, -CHANNEL_DEPTH / 2 + 5, B + CHANNEL_HIGH),
        ...box(0, CHANNEL_DEPTH / 2 - 5, B + CHANNEL_PLATE, L, CHANNEL_DEPTH / 2, B + CHANNEL_HIGH),
        ...box(0, -CHANNEL_DEPTH / 2, hb - CHANNEL_PLATE, L, CHANNEL_DEPTH / 2, hb),
        ...box(0, -CHANNEL_DEPTH / 2, hb - CHANNEL_HIGH, L, -CHANNEL_DEPTH / 2 + 5, hb - CHANNEL_PLATE),
        ...box(0, CHANNEL_DEPTH / 2 - 5, hb - CHANNEL_HIGH, L, CHANNEL_DEPTH / 2, hb - CHANNEL_PLATE),
      );
      frameLength += 2 * L;
      // one panel to each bay, a joint of 10 mm between them
      for (let k = 1; k <= n; k++) {
        const x0 = grid(k - 1) + (k > 1 ? CHANNEL_JOINT : 0);
        const x1 = grid(k) - (k < n ? CHANNEL_JOINT : 0);
        glass.push(...box(x0, -gt / 2, B + CHANNEL_PLATE + 1, x1, gt / 2, hb - CHANNEL_PLATE - 1));
        glassArea += (x1 - x0) * (H - 2 * CHANNEL_PLATE - 2);
        plan.push(planLine(pt(x0, 0), pt(x1, 0), { weight: 0.13 }));
      }
    } else {
      // sliding or bifold leaves on a head track and a sill track
      const z0 = B + TRACK_SILL;
      const z1 = B + H - TRACK_HEAD;
      tracks.push(...box(0, -TRACK_DEPTH / 2, B + H - TRACK_HEAD, L, TRACK_DEPTH / 2, B + H), ...box(0, -TRACK_DEPTH / 2, B, L, TRACK_DEPTH / 2, B + TRACK_SILL));
      frameLength += 2 * L;
      const place = (x0: number, x1: number, yc: number, handle: boolean): void => {
        const leaf = leafFaces(x0, x1, z0, z1, yc, gt, handle);
        leaves.push(...leaf.frame);
        glass.push(...leaf.glass);
        handles.push(...leaf.handle);
        glassArea += (x1 - x0 - 2 * LEAF_FRAME - 2) * (z1 - z0 - 2 * LEAF_FRAME - 2);
        plan.push(planLine(pt(x0, yc), pt(x1, yc), { weight: 0.13 }));
      };
      for (let k = 1; k <= n; k++) {
        const xa = grid(k - 1);
        if (sys === SLIDING) {
          // alternate leaves run either side of the centre line so they pass
          place(xa, grid(k), k % 2 === 1 ? LEAF_OFFSET : -LEAF_OFFSET, false);
        } else {
          const nl = Math.max(1, Math.ceil(w / BIFOLD_MAX - 1e-9));
          const lw = (w - LEAF_GAP * (nl - 1)) / nl;
          for (let i = 0; i < nl; i++) {
            const x0 = xa + i * (lw + LEAF_GAP);
            place(x0, x0 + lw, 0, true);
          }
        }
      }
    }

    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(pt(L / 2, depth + 3 * ctx.scale), mark, 2.5 * ctx.scale));

    const solids: SolidPart[] = [];
    const part = (role: string, material: string, faces: Face[]): void => {
      if (faces.length) solids.push({ role, material, faces });
    };
    part("Mullion", frameMat, mullions);
    part("Transom", frameMat, transoms);
    part("Head", frameMat, heads);
    part("Sill", frameMat, sills);
    part("Door Frame", frameMat, doors);
    part("Handle", frameMat, handles);
    part("Track", frameMat, tracks);
    part("Leaf Frame", frameMat, leaves);
    part("Channel", frameMat, channels);
    part("Glass", "Glass", glass);
    part("Panel", panelMat, panels);

    const bayText = `${n} at ${ctx.len(w)}`;
    return { plan, solids, data: { Bays: bayText, GlassArea: ctx.area(glassArea), FrameLength: ctx.len(frameLength) } };
  },
};

registerBuilding(curtainWall);
