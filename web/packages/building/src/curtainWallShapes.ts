// A curtain wall from plain numbers and labels: the mullions, transoms, heads, sills, doors, glass and panels (stick system), the
// channels of a frameless screen, or the tracks and leaves of sliding or bifold doors, and the plan. The editor's curtain wall
// kind (features/building/kinds/curtainWall.ts) reads its Values, sets the info and the problems. The panel and transom strings
// are read here (the numbers go to the module). building.wasm's op 2601 (rust/src/curtainWall.rs, module 26) builds a whole wall
// in one call; the TypeScript below is what runs when the module is not in use or hands the wall over.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { box, planArc, planLine, planPoly, planText, pt, rectRing, turned, type Face, type PlanItem, type SolidPart } from "./kit.ts";
import { wasm } from "./wasm.ts";

export const CURTAIN_STICK = "Stick (Mullions and Transoms)";
export const CURTAIN_FRAMELESS = "Frameless Glass";
export const CURTAIN_SLIDING = "Sliding Doors";
export const CURTAIN_BIFOLD = "Bifold Doors";
export const CURTAIN_SHOPFRONT = "Shopfront";
export const CURTAIN_SYSTEMS = [CURTAIN_STICK, CURTAIN_FRAMELESS, CURTAIN_SLIDING, CURTAIN_BIFOLD, CURTAIN_SHOPFRONT];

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

/** The most bays and the most leaves a wall may have (both bodies refuse more). */
export const CURTAIN_MAX_BAYS = 10000;
export const CURTAIN_MAX_LEAVES = 10000;
export const CURTAIN_BAYS_REFUSAL = `A curtain wall has at most ${CURTAIN_MAX_BAYS} bays.`;
export const CURTAIN_LEAVES_REFUSAL = `A curtain wall has at most ${CURTAIN_MAX_LEAVES} leaves.`;

/** A panel row: its bay (0 for every bay, else the bay's number), its row, and its kind (0 Glass, 1 Solid, 2 Door, 3 Open). */
export interface CurtainPanel {
  readonly bay: number | "*";
  readonly row: number;
  readonly kind: "Solid" | "Door" | "Open";
}

/** The bays a wall of `length` divides into, no wider than `widest`, evenly. */
export function curtainBays(length: number, widest: number): number {
  return Math.max(1, Math.ceil(length / Math.max(100, widest) - 1e-9));
}

/** The transoms' heights from the foot, sorted, or null when one of them isn't a number. */
export function transomsOf(src: string): number[] | null {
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
export function parsePanels(src: string): { rows: CurtainPanel[]; bad: string | null } {
  const rows: CurtainPanel[] = [];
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

/** A wall's settings: the system, the sizes and the stick frame, the glass and the panels, and the colours of the frame and panels. */
export interface CurtainInput {
  readonly system: string;
  readonly length: number;
  readonly height: number;
  readonly bottom: number;
  readonly bayWidth: number;
  readonly transoms: string;
  readonly mullionWidth: number;
  readonly mullionDepth: number;
  readonly transomWidth: number;
  readonly frame: boolean;
  readonly glassThk: number;
  readonly panels: string;
  readonly frameMat: string;
  readonly panelMat: string;
  /** the colours the frame and the panels are filled with in plan (#rrggbb) */
  readonly frameColor: string;
  readonly panelColor: string;
  readonly mark: string;
  readonly scale: number;
}

/** A wall's geometry: its parts, its plan, its bay count and bay width, its glass area and its frame length. */
export interface CurtainGeometry {
  readonly parts: SolidPart[];
  readonly plan: PlanItem[];
  readonly bays: number;
  readonly bayWidth: number;
  readonly glassArea: number;
  readonly frameLength: number;
}

/** The plan depth of the wall's two faces from its centre line. */
export function curtainDepth(i: CurtainInput): number {
  return i.system === CURTAIN_FRAMELESS ? CHANNEL_DEPTH / 2 : i.system === CURTAIN_SLIDING || i.system === CURTAIN_BIFOLD ? TRACK_DEPTH / 2 : i.mullionDepth / 2;
}

/** The numeric system code the module reads: 0 stick or shopfront, 1 frameless, 2 sliding, 3 bifold (or any other label). */
function systemCode(system: string): number {
  if (system === CURTAIN_STICK || system === CURTAIN_SHOPFRONT) return 0;
  if (system === CURTAIN_FRAMELESS) return 1;
  if (system === CURTAIN_SLIDING) return 2;
  return 3;
}

/** A leaf's frame and glass (its leafFaces): between x0..x1 and zb..zt, centred on the line y = yc, with a bar handle when `handle`. */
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

/** A wall's parts and plan, built in TypeScript. The module (op 2601) gives the same values to the bit. */
export function curtainWallGeometryTs(i: CurtainInput): CurtainGeometry {
  const sys = i.system;
  const stick = sys === CURTAIN_STICK || sys === CURTAIN_SHOPFRONT;
  const L = i.length;
  const H = i.height;
  const B = i.bottom;
  const gt = i.glassThk;
  const frameTint = i.frameColor;
  const panelTint = i.panelColor;
  const n = curtainBays(L, i.bayWidth);
  if (!(n <= CURTAIN_MAX_BAYS)) throw new Error(CURTAIN_BAYS_REFUSAL);
  const w = L / n;
  const grid = (k: number): number => k * w;
  if (!stick && sys !== CURTAIN_FRAMELESS && sys !== CURTAIN_SLIDING) {
    const nl = Math.max(1, Math.ceil(w / BIFOLD_MAX - 1e-9));
    if (!(n * nl <= CURTAIN_MAX_LEAVES)) throw new Error(CURTAIN_LEAVES_REFUSAL);
  }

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
  const depth = curtainDepth(i);
  plan.push(planLine(pt(0, -depth), pt(L, -depth), { weight: 0.25 }), planLine(pt(0, depth), pt(L, depth), { weight: 0.25 }));

  if (stick) {
    const frame = i.frame;
    const MW = i.mullionWidth;
    const D = i.mullionDepth;
    const TW = i.transomWidth;
    // the transoms are heights above the foot; tz are the same heights above the layer
    const ts = (transomsOf(i.transoms) ?? []).filter((t) => t > 0 && t < H);
    const tz = ts.map((t) => B + t);
    const m = ts.length + 1;
    const sillH = frame ? MW : 0;
    const { rows } = parsePanels(i.panels);
    const kindAt = (k: number, r: number): "Glass" | "Solid" | "Door" | "Open" => {
      let kind: "Glass" | "Solid" | "Door" | "Open" = "Glass";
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
    for (let k = 0; k <= n; k++) {
      mullions.push(...box(grid(k) - MW / 2, -D / 2, B, grid(k) + MW / 2, D / 2, B + H));
      plan.push(planPoly(rectRing(grid(k) - MW / 2, -D / 2, grid(k) + MW / 2, D / 2), true, { weight: 0.25, fill: frameTint, opacity: 0.25 }));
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
  } else if (sys === CURTAIN_FRAMELESS) {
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
      if (sys === CURTAIN_SLIDING) {
        // alternate leaves run either side of the centre line so they pass
        place(xa, grid(k), k % 2 === 1 ? LEAF_OFFSET : -LEAF_OFFSET, false);
      } else {
        const nl = Math.max(1, Math.ceil(w / BIFOLD_MAX - 1e-9));
        const lw = (w - LEAF_GAP * (nl - 1)) / nl;
        for (let j = 0; j < nl; j++) {
          const x0 = xa + j * (lw + LEAF_GAP);
          place(x0, x0 + lw, 0, true);
        }
      }
    }
  }

  const mark = i.mark.trim();
  if (mark) plan.push(planText(pt(L / 2, depth + 3 * i.scale), mark, 2.5 * i.scale));

  const solids: SolidPart[] = [];
  const part = (role: string, material: string, faces: Face[]): void => {
    if (faces.length) solids.push({ role, material, faces });
  };
  part("Mullion", i.frameMat, mullions);
  part("Transom", i.frameMat, transoms);
  part("Head", i.frameMat, heads);
  part("Sill", i.frameMat, sills);
  part("Door Frame", i.frameMat, doors);
  part("Handle", i.frameMat, handles);
  part("Track", i.frameMat, tracks);
  part("Leaf Frame", i.frameMat, leaves);
  part("Channel", i.frameMat, channels);
  part("Glass", "Glass", glass);
  part("Panel", i.panelMat, panels);

  return { parts: solids, plan, bays: n, bayWidth: w, glassArea, frameLength };
}

/** The numbers the module reads: the system code, the sizes, the stick frame, the transoms (sorted, inside the wall), the
 *  panel rows, the depth and the bay width. */
export function curtainNumbers(i: CurtainInput): Float64Array {
  const ts = (transomsOf(i.transoms) ?? []).filter((t) => t > 0 && t < i.height);
  const { rows } = parsePanels(i.panels);
  const kindCode = (kind: "Solid" | "Door" | "Open"): number => (kind === "Solid" ? 1 : kind === "Door" ? 2 : 3);
  const head = [
    systemCode(i.system),
    i.length,
    i.height,
    i.bottom,
    i.glassThk,
    i.frame ? 1 : 0,
    i.mullionWidth,
    i.mullionDepth,
    i.transomWidth,
    curtainDepth(i),
    i.bayWidth,
    i.scale,
    ts.length,
    ...ts,
    rows.length,
  ];
  for (const r of rows) head.push(r.bay === "*" ? -1 : r.bay, r.row, kindCode(r.kind));
  return Float64Array.from(head);
}

/** The module's answer (op 2601), as the wire gives it. */
interface WireCurtain {
  readonly parts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly {
    readonly op: number;
    readonly pts?: ArrayLike<number>;
    readonly closed?: boolean;
    readonly weight?: number;
    readonly fill?: number;
    readonly opacity?: number;
    readonly radius?: number;
    readonly start?: number;
    readonly sweep?: number;
  }[];
  readonly bays: number;
  readonly bayWidth: number;
  readonly glassArea: number;
  readonly frameLength: number;
}

/** A wall's geometry from the module's answer. */
function curtainFromWire(w: WireCurtain, i: CurtainInput): CurtainGeometry {
  const mats = [i.frameMat, "Glass", i.panelMat];
  const coords = Float64Array.from(w.coords);
  const lens = Float64Array.from(w.faceLens);
  const roles = ["Mullion", "Transom", "Head", "Sill", "Door Frame", "Handle", "Track", "Leaf Frame", "Channel", "Glass", "Panel"];
  const parts: SolidPart[] = [];
  let face = 0;
  let at = 0;
  for (let k = 0; k < w.parts.length; k += 3) {
    const faces: Face[] = [];
    for (let j = 0; j < w.parts[k + 2]; j++) {
      const len = lens[face++];
      faces.push(Array.from(coords.subarray(at, at + len)));
      at += len;
    }
    parts.push({ role: roles[w.parts[k]], material: mats[w.parts[k + 1]], faces });
  }
  const plan: PlanItem[] = [];
  for (const o of w.plan) {
    const p: Pt[] = [];
    if (o.pts) for (let k = 0; k < o.pts.length; k += 2) p.push({ x: o.pts[k], y: o.pts[k + 1] });
    if (o.op === 0) {
      const fill = o.fill === undefined || o.fill < 0 ? undefined : o.fill === 0 ? i.frameColor : i.panelColor;
      const ink = fill === undefined ? {} : { fill, opacity: o.opacity! };
      plan.push(planPoly(p, o.closed!, { weight: o.weight!, ...ink }));
    } else if (o.op === 1) {
      plan.push(planLine(p[0], p[1], { weight: o.weight! }));
    } else {
      plan.push(planArc(p[0], o.radius!, o.start!, o.sweep!, { weight: o.weight! }));
    }
  }
  const mark = i.mark.trim();
  if (mark) plan.push(planText(pt(i.length / 2, curtainDepth(i) + 3 * i.scale), mark, 2.5 * i.scale));
  return { parts, plan, bays: w.bays, bayWidth: w.bayWidth, glassArea: w.glassArea, frameLength: w.frameLength };
}

/** A wall's geometry: building.wasm's op 2601 when it is in use, else (or when it hands the wall over) curtainWallGeometryTs. */
export function curtainWallGeometry(i: CurtainInput): CurtainGeometry {
  const out = wasm.call(2601, [curtainNumbers(i)]);
  if (out === NO_WASM) return curtainWallGeometryTs(i);
  return curtainFromWire(out as WireCurtain, i);
}

/** The module's wall, strictly: throws where the module would hand the wall to the TypeScript (for the check). */
export function curtainWallGeometryWasm(i: CurtainInput): CurtainGeometry {
  return curtainFromWire(wasm.strict(2601, [curtainNumbers(i)]) as WireCurtain, i);
}
