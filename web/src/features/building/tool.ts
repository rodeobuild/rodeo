// The tool that places building objects (Stair, Column, Ramp, Railing, Slab, Roof and the rest): one
// class, a tool per kind. A kind placed at a point takes a click, or a press dragged to turn it; one
// placed along its length a drag from its start to its end (or two clicks); one drawn from corners a
// rectangle dragged or corners clicked one by one, ending with a double-click, Enter, or a click back
// on the first corner. What would be placed follows the pointer, drawn from the tool's settings, which
// Preferences edits and Create Similar Object copies from an object.

import { snapAngle } from "../../app/geom.ts";
import { ACCENT } from "../../app/renderer.ts";
import { store, type ToolId } from "../../app/state.ts";
import { toast } from "../../app/toast.ts";
import { toolPrefs, type PrefField } from "../../app/toolPrefs.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolEnv, type ToolModes } from "../../app/tools.ts";
import type { ObjectInfo, Pt, RecordValue } from "@rodeo.build/vwx";
import { placeNew, setToolValues, toolValues } from "./driver.ts";
import { buildingKind, buildingOf, contextOf, gestureValues, renderBuilding } from "./engine.ts";
import { choicesOf, type BuildingKind, type Gesture } from "./kind.ts";
import type { PlanItem } from "./kit.ts";

/** pointer travel (CSS px) that counts as a drag rather than a click */
const DRAG_PX = 4;
/** a click this near the first corner (CSS px) closes an outline */
const CLOSE_PX = 8;
const ANGLE_STEP_DEG = 15;
const CROSS_PX = 6;

/** The kind the general tool ("building") places next, set by the menu or the gallery. */
let chosen: string | null = null;
export function chooseBuilding(name: string): void {
  chosen = name;
}

type Mode = "rectangle" | "polygon";

export class BuildingTool extends BaseTool {
  readonly cursor = "crosshair";
  /** where the press went down */
  private start: { pos: Pt; screen: Pt; clicks: number } | null = null;
  /** a linear kind's start, or a rectangle's first corner, once clicked (rather than dragged from) */
  private first: Pt | null = null;
  /** the corners clicked so far */
  private path: Pt[] | null = null;
  private pointer: PointerInfo | null = null;
  private mode: Mode = "rectangle";
  /** the preview last built: what it was built for, and its plan */
  private ghost: { key: string; plan: readonly PlanItem[] } | null = null;

  constructor(
    env: ToolEnv,
    readonly id: ToolId,
    private readonly fixed: string | null,
  ) {
    super(env);
    document.getElementById("canvas")?.addEventListener("pointerleave", () => {
      this.pointer = null;
      this.env.requestDraw();
    });
  }

  private kind(): BuildingKind | null {
    return buildingKind(this.fixed ?? chosen ?? "") ?? null;
  }

  private outline(kind: BuildingKind): boolean {
    return kind.place === "path" && kind.closed !== false;
  }

  modes(): ToolModes | readonly ToolModes[] {
    const kind = this.kind();
    if (!kind || !this.outline(kind)) return [];
    return { label: kind.label, options: [{ id: "rectangle", label: "Rectangle", key: "1" }, { id: "polygon", label: "Polygon", key: "2" }], active: this.mode };
  }

  setMode(id: string): void {
    if (id !== "rectangle" && id !== "polygon") return;
    this.mode = id;
    this.cancel();
    this.env.requestDraw();
  }

  async preferences(): Promise<void> {
    const kind = this.kind();
    if (!kind) return;
    const v = await editSettings(kind, `${kind.label} Preferences`, toolValues(kind));
    if (v) {
      setToolValues(kind, v);
      this.ghost = null;
    }
  }

  takeFrom(obj: ObjectInfo): boolean {
    const s = store.session;
    const found = s ? buildingOf(s, obj.id) : null;
    const kind = this.kind();
    if (!found || (this.fixed && found.kind !== kind)) return false;
    if (!this.fixed) chosen = found.kind.name;
    setToolValues(found.kind, found.values);
    return true;
  }

  snapFrom(): Pt | null {
    return this.path?.at(-1) ?? this.first ?? this.start?.pos ?? null;
  }

  hint(): string {
    const kind = this.kind();
    if (!kind) return "Choose a building object: Building › Building Objects…";
    const what = kind.label.toLowerCase();
    if (kind.place === "point") return this.start ? `Release where the ${what} faces · Shift ${ANGLE_STEP_DEG}°` : `Click to place a ${what}, or drag to turn it`;
    if (kind.place === "linear") return this.start || this.first ? `Click or release at the ${what}'s end · Shift ${ANGLE_STEP_DEG}°` : `Drag from the ${what}'s start to its end, or click both`;
    if (this.outline(kind) && this.mode === "rectangle") return this.start || this.first ? "Click or release at the opposite corner · Esc cancels" : `Drag across the ${what}, or click two corners · 2 for a polygon`;
    if (this.path?.length) return `Click the next corner · Double-click or Enter ends the ${what} · Backspace takes a corner back · Esc cancels`;
    return `Click each corner of the ${what}${this.outline(kind) ? " · 1 for a rectangle" : ""}`;
  }

  move(p: PointerInfo): void {
    this.pointer = p;
  }

  down(p: PointerInfo): void {
    this.pointer = p;
    if (p.button !== 0) return;
    // a release doesn't say which click of a double-click it ends: the press does
    this.start = { pos: p.pos, screen: p.screen, clicks: p.detail };
  }

  up(p: PointerInfo): void {
    this.pointer = p;
    const start = this.start;
    this.start = null;
    const kind = this.kind();
    if (!start) return;
    if (!kind) {
      toast("Choose a building object first: Building › Building Objects…", "info");
      return;
    }
    const dragged = Math.hypot(p.screen.x - start.screen.x, p.screen.y - start.screen.y) >= DRAG_PX;
    if (kind.place === "point") {
      this.place(kind, start.pos, dragged ? this.angle(start.pos, this.end(start.pos, p)) : 0, { kind: "point" });
      return;
    }
    if (kind.place === "linear" || kind.place === "rect" || (this.outline(kind) && this.mode === "rectangle")) {
      // a drag gives both ends at once; a click gives one and waits for the other
      const from = dragged ? start.pos : this.first;
      if (!from) {
        this.first = start.pos;
        return;
      }
      this.first = null;
      const to = kind.place === "linear" ? this.end(from, p) : p.pos;
      if (Math.hypot(to.x - from.x, to.y - from.y) * this.env.view.scale < DRAG_PX) return;
      if (kind.place === "linear") this.place(kind, from, this.angle(from, to), { kind: "linear", length: Math.hypot(to.x - from.x, to.y - from.y) });
      else if (kind.place === "rect") this.place(kind, from, 0, { kind: "rect", width: to.x - from.x, height: to.y - from.y });
      else this.placeCorners(kind, [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }]);
      return;
    }
    // corners one by one
    const at = this.path?.length ? this.end(this.path[this.path.length - 1], p) : p.pos;
    const path = (this.path ??= []);
    const firstCorner = path[0];
    if (this.outline(kind) && path.length >= 3 && firstCorner && this.near(firstCorner, p.screen)) {
      this.finish(kind);
      return;
    }
    const last = path.at(-1);
    if (!last || Math.hypot(at.x - last.x, at.y - last.y) * this.env.view.scale > DRAG_PX) path.push(at);
    if (start.clicks >= 2 || (kind.maxPoints !== undefined && path.length >= kind.maxPoints)) this.finish(kind);
  }

  key(e: KeyboardEvent): boolean {
    const kind = this.kind();
    if (!kind) return false;
    if (e.key === "Escape" && (this.path || this.first || this.start)) {
      this.cancel();
      this.env.requestDraw();
      return true;
    }
    if (this.path && e.key === "Enter") {
      this.finish(kind);
      return true;
    }
    if (this.path && e.key === "Backspace") {
      this.path.pop();
      if (!this.path.length) this.path = null;
      this.env.requestDraw();
      return true;
    }
    if (!e.metaKey && !e.ctrlKey && !e.altKey && this.outline(kind) && (e.key === "1" || e.key === "2")) {
      this.setMode(e.key === "1" ? "rectangle" : "polygon");
      return true;
    }
    return false;
  }

  cancel(): void {
    this.start = null;
    this.first = null;
    this.path = null;
  }

  overlay(g: Painter): void {
    const kind = this.kind();
    const p = this.pointer;
    if (!kind || !p) return;
    const from = this.start?.pos ?? this.first;
    const dragging = !!this.start && Math.hypot(p.screen.x - this.start.screen.x, p.screen.y - this.start.screen.y) >= DRAG_PX;
    let at = from ?? p.pos;
    let angle = 0;
    let gesture: Gesture = { kind: "point" };
    let corners: Pt[] | null = null;
    if (kind.place === "point") {
      if (from && dragging) angle = this.angle(from, this.end(from, p));
    } else if (kind.place === "linear") {
      if (from && (dragging || this.first)) {
        const to = this.end(from, p);
        angle = this.angle(from, to);
        gesture = { kind: "linear", length: Math.hypot(to.x - from.x, to.y - from.y) };
      }
    } else if (kind.place === "rect") {
      if (from && (dragging || this.first)) gesture = { kind: "rect", width: p.pos.x - from.x, height: p.pos.y - from.y };
    } else if (this.outline(kind) && this.mode === "rectangle") {
      if (from && (dragging || this.first)) corners = [from, { x: p.pos.x, y: from.y }, p.pos, { x: from.x, y: p.pos.y }];
    } else if (this.path?.length) {
      at = this.path[0];
      corners = [...this.path, this.end(this.path[this.path.length - 1], p)];
    }
    if (corners) {
      at = corners[0];
      gesture = { kind: "path", points: corners.map((c) => ({ x: c.x - at.x, y: c.y - at.y })), closed: this.outline(kind) };
    }
    const least = kind.minPoints ?? (kind.closed === false ? 2 : 3);
    const drawable = kind.place !== "path" || (corners !== null && corners.length >= least);
    const { ctx } = g;
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    if (drawable) this.paintGhost(g, kind, at, angle, gesture);
    if (corners && !drawable) {
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      corners.forEach((c, i) => {
        const q = g.toScreen(c);
        if (i) ctx.lineTo(q.x, q.y);
        else ctx.moveTo(q.x, q.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const o = g.toScreen(at);
    ctx.beginPath();
    ctx.moveTo(o.x - CROSS_PX, o.y);
    ctx.lineTo(o.x + CROSS_PX, o.y);
    ctx.moveTo(o.x, o.y - CROSS_PX);
    ctx.lineTo(o.x, o.y + CROSS_PX);
    ctx.stroke();
    ctx.restore();
  }

  /** Paints what the kind would draw in plan with the tool's settings and this gesture, in the accent colour. */
  private paintGhost(g: Painter, kind: BuildingKind, at: Pt, angle: number, gesture: Gesture): void {
    const values = toolValues(kind);
    const key = JSON.stringify([kind.name, values, gesture]);
    if (this.ghost?.key !== key) {
      let plan: readonly PlanItem[] = [];
      try {
        const layer = store.session?.doc.layers().find((l) => l.id === store.activeLayerId);
        plan = renderBuilding(kind, gestureValues(kind, gesture, values), contextOf(layer?.scale || 1, store.session?.doc.info.units)).plan;
      } catch {
        // settings or a gesture that can't be drawn yet: only the cross shows
      }
      this.ghost = { key, plan };
    }
    const r = (angle * Math.PI) / 180;
    const [c, s] = [Math.cos(r), Math.sin(r)];
    const world = (q: Pt): Pt => g.toScreen({ x: at.x + q.x * c - q.y * s, y: at.y + q.x * s + q.y * c });
    const { ctx } = g;
    for (const item of this.ghost.plan) {
      const shape = item.shape;
      ctx.beginPath();
      if (shape.kind === "line") {
        const [a, b] = [world(shape.a), world(shape.b)];
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      } else if (shape.kind === "polygon") {
        shape.points.forEach((q, i) => {
          const w = world(q);
          if (i) ctx.lineTo(w.x, w.y);
          else ctx.moveTo(w.x, w.y);
        });
        if (shape.closed) ctx.closePath();
      } else if (shape.kind === "polyline") {
        const hidden = new Set(shape.hidden ?? []);
        shape.points.forEach((q, i) => {
          const w = world(q);
          if (i && !hidden.has(i - 1)) ctx.lineTo(w.x, w.y);
          else ctx.moveTo(w.x, w.y);
        });
      } else if (shape.kind === "arc") {
        const steps = Math.max(8, Math.ceil(Math.abs(shape.sweepAngle) / 6));
        for (let i = 0; i <= steps; i++) {
          const a = ((shape.startAngle + (shape.sweepAngle * i) / steps) * Math.PI) / 180;
          const w = world({ x: shape.center.x + shape.radius * Math.cos(a), y: shape.center.y + shape.radius * Math.sin(a) });
          if (i) ctx.lineTo(w.x, w.y);
          else ctx.moveTo(w.x, w.y);
        }
      } else continue;
      ctx.stroke();
    }
  }

  private finish(kind: BuildingKind): void {
    const path = this.path ?? [];
    this.path = null;
    const least = kind.minPoints ?? (kind.closed === false ? 2 : 3);
    if (path.length < least) {
      toast(`A ${kind.label.toLowerCase()} takes ${least} corners or more.`, "info");
      this.env.requestDraw();
      return;
    }
    this.placeCorners(kind, path);
  }

  private placeCorners(kind: BuildingKind, corners: readonly Pt[]): void {
    const at = corners[0];
    this.place(kind, at, 0, { kind: "path", points: corners.map((c) => ({ x: c.x - at.x, y: c.y - at.y })), closed: this.outline(kind) });
  }

  private place(kind: BuildingKind, at: Pt, angle: number, gesture: Gesture): void {
    const layerId = store.activeLayerId;
    if (!layerId) {
      toast("Make a design layer active first.", "info");
      return;
    }
    if (store.session?.doc.layers().find((l) => l.id === layerId)?.kind !== "design") {
      toast(`A ${kind.label.toLowerCase()} goes on a design layer: make one active first.`, "info");
      return;
    }
    placeNew(kind, layerId, at, angle, gesture);
    this.env.requestDraw();
  }

  private end(from: Pt, p: PointerInfo): Pt {
    return p.shift ? snapAngle(from, p.pos, ANGLE_STEP_DEG) : p.pos;
  }

  private angle(from: Pt, to: Pt): number {
    return (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  }

  private near(corner: Pt, screen: Pt): boolean {
    const c = this.env.view.toScreen(corner);
    return Math.hypot(c.x - screen.x, c.y - screen.y) <= CLOSE_PX;
  }
}

/**
 * A dialog of a kind's settings (those Object Info lists and the user types), starting from `given`
 * over the kind's own; the settings as edited, or null when it was cancelled.
 */
export async function editSettings(kind: BuildingKind, title: string, given: Readonly<Record<string, RecordValue>>): Promise<Record<string, RecordValue> | null> {
  const fields: PrefField[] = [];
  let group: string | undefined;
  const shown = kind.fields.filter((f) => f.type !== "hidden" && f.type !== "info");
  for (const f of shown) {
    if (f.group !== group) {
      group = f.group;
      if (group) fields.push({ kind: "heading", key: "", label: group });
    }
    const value = given[f.name] !== undefined && typeof given[f.name] === typeof f.value ? given[f.name] : f.value;
    if (f.type === "length") fields.push({ kind: "length", key: f.name, label: f.label, value: value as number, zero: true, signed: (f.min ?? 0) < 0 });
    else if (f.type === "number" || f.type === "integer") fields.push({ kind: "number", key: f.name, label: f.label, value: value as number, min: f.min ?? -1e9, max: f.max ?? 1e9, integer: f.type === "integer" });
    else if (f.type === "bool") fields.push({ kind: "check", key: f.name, label: f.label, value: value as boolean });
    else if (f.type === "text") fields.push({ kind: "text", key: f.name, label: f.label, value: String(value) });
    else fields.push({ kind: "choice", key: f.name, label: f.label, value: String(value), wide: true, options: [...(choicesOf(f) ?? [])] });
  }
  const v = await toolPrefs(title, fields, kind.blurb);
  if (!v) return null;
  const out: Record<string, RecordValue> = {};
  for (const f of shown) {
    if (f.type === "length" || f.type === "number" || f.type === "integer") out[f.name] = v.num(f.name);
    else if (f.type === "bool") out[f.name] = v.flag(f.name);
    else out[f.name] = v.choice(f.name);
  }
  return out;
}
