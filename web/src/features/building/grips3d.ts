// Handles on the selected object in the 3D view, for the Select tool: a straight wall's two ends and
// its top; the corners of a building object drawn from an outline (a slab, a roof, a railing, a
// curved wall's three points), its height where it has one, and a handle that moves it; and a move
// handle for any other object. A handle is dragged where it is: an end or a corner across the floor
// it stands on, a top straight up and down. The change is made on release, as one undo step; while
// dragging, a line from where the handle was shows where it goes and by how much. Shift holds an end
// to its wall's line; a dragged end or corner snaps to other walls' ends.

import { attempt, setSelection } from "../../app/commands.ts";
import { exploded, onExplode } from "../../app/explode.ts";
import { appContext, on3d } from "../../app/ext.ts";
import { store } from "../../app/state.ts";
import { formatLength } from "@rodeo.build/vwx/units";
import type { View3D, ViewDrawer } from "../../app/view3d.ts";
import { wallSources } from "../../app/wallSources.ts";
import type { EditSession, Pt, Vec3 } from "@rodeo.build/vwx";
import { frameOf, setCorners } from "./driver.ts";
import { buildingOf, editBuilding, pathOf } from "./engine.ts";

const WALL = 68;
/** how near the pointer must be to a handle to take it, CSS px */
const REACH = 9;
/** a dragged end or corner snaps to a wall's end this near on screen, CSS px */
const SNAP = 10;
const ACCENT = "#2f7cf6";

interface Grip {
  /** where it is in the model, mm (the layer's elevation in its z) */
  readonly at: Vec3;
  /** dragged across the level plane it lies on, or straight up and down */
  readonly way: "level" | "upright";
  readonly shape: "square" | "round" | "up";
  /** the direction Shift holds a level drag to, if any */
  readonly along?: Pt;
  /** what the drag is called in Undo */
  readonly label: string;
  /** makes the change: a level drag's new point, or an upright drag's new height (z in the model) */
  apply(s: EditSession, to: Pt | number): string | void;
}

/** The handles of the one selected object, as the drawing stands now. */
function gripsOf(v: View3D): Grip[] {
  const s = store.session;
  if (!s || store.selection.size !== 1) return [];
  const id = [...store.selection][0];
  const o = s.doc.object(id);
  if (!o || o.parentId !== null) return [];
  const layer = s.doc.layers().find((l) => l.id === o.layerId);
  if (!layer || layer.kind !== "design") return [];
  const lift = layer.elevation ?? 0;
  const out: Grip[] = [];
  const wall = o.type === WALL ? s.doc.wall(id) : null;
  if (wall) {
    const dir = { x: wall.end.x - wall.start.x, y: wall.end.y - wall.start.y };
    const z = wall.bottom + lift;
    out.push(
      { at: [wall.start.x, wall.start.y, z], way: "level", shape: "square", along: dir, label: "Move Wall End", apply: (session, to) => session.setWallLine(id, to as Pt, wall.end) },
      { at: [wall.end.x, wall.end.y, z], way: "level", shape: "square", along: dir, label: "Move Wall End", apply: (session, to) => session.setWallLine(id, wall.start, to as Pt) },
      {
        at: [(wall.start.x + wall.end.x) / 2, (wall.start.y + wall.end.y) / 2, wall.top + lift],
        way: "upright",
        shape: "up",
        label: "Wall Height",
        apply(session, to) {
          const top = Math.max(wall.bottom + 100, (to as number) - lift);
          session.setWallHeights(id, wall.bottom, top);
          return wallSources().reduce((now, src) => src.reheighted(session, now), id);
        },
      },
    );
    return out;
  }
  const found = buildingOf(s, id);
  const box = v.boundsOf(new Set([id]));
  if (found) {
    const frame = frameOf(o);
    const path = pathOf(s, id);
    if (path && found.kind.pathField) {
      const kind = found.kind;
      path.points.forEach((p, i) => {
        const w = frame.toWorld(p);
        out.push({
          at: [w.x, w.y, box ? box.min[2] : lift],
          way: "level",
          shape: "square",
          label: `Reshape ${kind.label}`,
          apply: (session, to) => setCorners(session, id, kind, path.points.map((q, k) => (k === i ? frame.toLocal(to as Pt) : q))),
        });
      });
    }
    const height = found.kind.fields.find((f) => f.name === "Height" && f.type === "length");
    if (height && box) {
      const was = Number(found.values.Height) || 0;
      out.push({
        at: [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, box.max[2]],
        way: "upright",
        shape: "up",
        label: `${found.kind.label} Height`,
        apply: (session, to) => editBuilding(session, id, { Height: Math.max(height.min ?? 0, 50, was + (to as number) - box.max[2]) }),
      });
    }
  }
  // anything can be moved across the floor it stands on, by a handle at its insertion point or under its middle
  const origin: Pt | null = o.insertion ?? (box ? { x: (box.min[0] + box.max[0]) / 2, y: (box.min[1] + box.max[1]) / 2 } : null);
  if (origin && box && !(found?.kind.pathField && !o.insertion)) {
    const from = origin;
    // a path object's first corner is its insertion point: its move handle sits under its middle instead
    const at: Pt = found?.kind.pathField ? { x: (box.min[0] + box.max[0]) / 2, y: (box.min[1] + box.max[1]) / 2 } : from;
    out.push({
      at: [at.x, at.y, box.min[2]],
      way: "level",
      shape: "round",
      label: "Move",
      apply: (session, to) => session.moveObjects([id], (to as Pt).x - at.x, (to as Pt).y - at.y),
    });
  }
  return out;
}

/** The ends of the layer's straight walls, for a dragged end or corner to snap to. */
function snapPoints(s: EditSession, layerId: string, but: string): Pt[] {
  const out: Pt[] = [];
  for (const o of s.doc.objects(layerId)) {
    if (o.parentId !== null || o.id === but || o.type !== WALL) continue;
    const w = s.doc.wall(o.id);
    if (w) out.push(w.start, w.end);
  }
  return out;
}

class Grips {
  private view: View3D | null = null;
  private mine = false;
  private grips: Grip[] = [];
  private hover = -1;
  private drag: { grip: Grip; to: Pt | number } | null = null;
  readonly drawer: ViewDrawer = {
    down: (e) => this.down(e),
    move: (e) => this.move(e),
    up: (e) => this.up(e),
    leave: () => this.leave(),
    paint: (ctx) => this.paint(ctx),
    hit: (e) => this.nearest(e) >= 0,
  };

  private wanted(): boolean {
    // the handles stand where the drawing has the object, not where an exploded view shows it
    return exploded() === 0 && store.tool === "select" && store.view3d && !!store.session && store.selection.size === 1 && store.editGroupId === null && !document.body.classList.contains("read-only");
  }

  sync(): void {
    const v = appContext()?.view3d() ?? null;
    if (!v) return;
    if (this.wanted()) {
      this.view = v;
      this.grips = gripsOf(v);
      if (this.grips.length) {
        v.setDrawer(this.drawer);
        this.mine = true;
        v.repaintDrawer();
        return;
      }
    }
    if (this.mine) v.setDrawer(null);
    this.mine = false;
    this.drag = null;
    this.hover = -1;
  }

  private local(e: PointerEvent): { x: number; y: number } {
    const r = this.view!.domElement.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private nearest(e: PointerEvent): number {
    const v = this.view;
    if (!v) return -1;
    // the drawing may have changed since the last paint
    this.grips = gripsOf(v);
    const project = v.projector();
    const at = this.local(e);
    let best = -1;
    let least = REACH;
    this.grips.forEach((g, i) => {
      const c = project(g.at[0], g.at[1], g.at[2]);
      if (c.depth <= 0) return;
      const d = Math.hypot(c.x - at.x, c.y - at.y);
      if (d <= least) {
        least = d;
        best = i;
      }
    });
    return best;
  }

  private down(e: PointerEvent): void {
    const i = this.nearest(e);
    if (i < 0) return;
    const grip = this.grips[i];
    this.drag = { grip, to: grip.way === "level" ? { x: grip.at[0], y: grip.at[1] } : grip.at[2] };
    this.view?.repaintDrawer();
  }

  private move(e: PointerEvent): void {
    const v = this.view;
    if (!v) return;
    const d = this.drag;
    if (!d) {
      const i = this.nearest(e);
      if (i !== this.hover) {
        this.hover = i;
        v.domElement.style.cursor = i >= 0 ? (this.grips[i].way === "upright" ? "ns-resize" : "move") : "";
        v.repaintDrawer();
      }
      return;
    }
    const g = d.grip;
    if (g.way === "upright") {
      const t = v.alongLine(e, g.at, [0, 0, 1]);
      if (t !== null) d.to = g.at[2] + snapStep(t);
    } else {
      const p = v.pointAtHeight(e, g.at[2]);
      if (!p) return;
      let to: Pt = { x: p[0], y: p[1] };
      if (e.shiftKey && g.along) {
        // along the wall's own line
        const len = Math.hypot(g.along.x, g.along.y) || 1;
        const u = { x: g.along.x / len, y: g.along.y / len };
        const t = (to.x - g.at[0]) * u.x + (to.y - g.at[1]) * u.y;
        to = { x: g.at[0] + u.x * snapStep(t), y: g.at[1] + u.y * snapStep(t) };
      } else {
        to = this.snapped(to, g, e) ?? { x: g.at[0] + snapStep(to.x - g.at[0]), y: g.at[1] + snapStep(to.y - g.at[1]) };
      }
      d.to = to;
    }
    v.repaintDrawer();
  }

  /** A wall's end near the pointer on screen, for an end or a corner being dragged. */
  private snapped(to: Pt, g: Grip, e: PointerEvent): Pt | null {
    const v = this.view;
    const s = store.session;
    if (!v || !s || g.shape !== "square") return null;
    const id = [...store.selection][0];
    const layerId = s.doc.object(id)?.layerId;
    if (!layerId) return null;
    const project = v.projector();
    const at = this.local(e);
    let best: Pt | null = null;
    let least = SNAP;
    for (const p of snapPoints(s, layerId, id)) {
      const c = project(p.x, p.y, g.at[2]);
      if (c.depth <= 0) continue;
      const d = Math.hypot(c.x - at.x, c.y - at.y);
      if (d <= least) {
        least = d;
        best = p;
      }
    }
    void to;
    return best;
  }

  private up(_e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const g = d.grip;
    const moved = typeof d.to === "number" ? Math.abs(d.to - g.at[2]) > 0.5 : Math.hypot(d.to.x - g.at[0], d.to.y - g.at[1]) > 0.5;
    if (moved) {
      const was = [...store.selection][0];
      const made = attempt(g.label, (s) => s.batch(() => g.apply(s, d.to)));
      // a wall made again at its new height comes back as another object
      if (made && typeof made.value === "string" && made.value !== was) setSelection([made.value]);
    }
    queueMicrotask(() => this.sync());
  }

  private leave(): void {
    if (this.drag) return;
    this.hover = -1;
    if (this.view) this.view.domElement.style.cursor = "";
    this.view?.repaintDrawer();
  }

  private paint(ctx: CanvasRenderingContext2D): void {
    const v = this.view;
    if (!v || !this.mine) return;
    if (!this.drag) this.grips = gripsOf(v);
    const project = v.projector();
    ctx.save();
    ctx.lineWidth = 1.5;
    const d = this.drag;
    if (d) {
      const g = d.grip;
      const to: Vec3 = typeof d.to === "number" ? [g.at[0], g.at[1], d.to] : [d.to.x, d.to.y, g.at[2]];
      const [a, b] = [project(g.at[0], g.at[1], g.at[2]), project(to[0], to[1], to[2])];
      if (a.depth > 0 && b.depth > 0) {
        ctx.strokeStyle = ACCENT;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        const by = typeof d.to === "number" ? d.to - g.at[2] : Math.hypot(d.to.x - g.at[0], d.to.y - g.at[1]);
        const text = `${typeof d.to === "number" && by >= 0 ? "+" : ""}${formatLength(by, store.session?.doc.info.units)}`;
        ctx.font = '12px "Inter Variable", system-ui, sans-serif';
        const w = ctx.measureText(text).width + 10;
        ctx.fillStyle = "rgba(20, 22, 26, 0.88)";
        ctx.beginPath();
        ctx.roundRect(b.x + 12, b.y - 22, w, 20, 5);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.fillText(text, b.x + 17, b.y - 8);
        this.mark(ctx, b.x, b.y, g.shape, true);
      }
    }
    this.grips.forEach((g, i) => {
      const c = project(g.at[0], g.at[1], g.at[2]);
      if (c.depth <= 0) return;
      this.mark(ctx, c.x, c.y, g.shape, i === this.hover && !d);
    });
    ctx.restore();
  }

  private mark(ctx: CanvasRenderingContext2D, x: number, y: number, shape: Grip["shape"], on: boolean): void {
    const r = on ? 6 : 5;
    ctx.fillStyle = on ? ACCENT : "#ffffff";
    ctx.strokeStyle = on ? "#ffffff" : ACCENT;
    ctx.beginPath();
    if (shape === "round") ctx.arc(x, y, r, 0, Math.PI * 2);
    else if (shape === "up") {
      ctx.moveTo(x, y - r - 1);
      ctx.lineTo(x + r, y + r - 1);
      ctx.lineTo(x - r, y + r - 1);
      ctx.closePath();
    } else ctx.rect(x - r, y - r, 2 * r, 2 * r);
    ctx.fill();
    ctx.stroke();
  }
}

/** A dragged distance rounded to a whole 5 mm, as lengths in a building are set out. */
function snapStep(mm: number): number {
  return Math.round(mm / 5) * 5;
}

const grips = new Grips();
const sync = (): void => grips.sync();
// draw3d.ts and the texture tool set the view's drawer on some of these same events; this looks again after they have
store.on(["tool", "session", "layer", "view3d", "selection"], () => {
  sync();
  queueMicrotask(sync);
});
on3d(() => sync());
onExplode(sync);
