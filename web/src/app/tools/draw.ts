// Two-point drawing tools: line, rectangle, rounded rectangle, circle. Each takes either
// press-drag-release or click-click. Shift constrains the second point (lines to
// 15-degree steps, rectangles to squares). Tab opens the data bar for exact
// values: the first point takes X and Y (or the centre), the second takes L and
// A, dX and dY, or R, with the second point's X and Y (and a line's ΔX and ΔY)
// as the data bar's other fields. Enter places the point the typed values define.

import { roundedRectPoints, type BBox, type Pt } from "@rodeo.build/vwx";
import { addAndSelect, inPlan } from "../commands.ts";
import {
  dataBar,
  FIELD_ANGLE,
  FIELD_DX,
  FIELD_DY,
  FIELD_LENGTH,
  FIELD_RADIUS,
  FIELD_X,
  FIELD_Y,
  type BarField,
  type BarStage,
  type BarValues,
  typedPoint,
} from "../databar.ts";
import { ANGLE_STEP_DEG, dist, normalizeRect, polar, polarOf, snapAngle } from "@rodeo.build/geom/geom";
import { tangentThree, tangentTwoRadius, type TangentObject, type TangentSolution } from "@rodeo.build/geom/circleTangent";
import { ownLayout } from "../ownLayout.ts";
import { store, type ToolId } from "../state.ts";
import { toolPrefs } from "../toolPrefs.ts";
import { BaseTool, modeKeys, strokeScreen, withPreview, type Painter, type PointerInfo, type ToolModes } from "../tools.ts";
import { ACCENT } from "../renderer.ts";
import { pickObject } from "../hittest.ts";
import { isDerivedId } from "../scene.ts";
import { toast } from "../toast.ts";

/** pointer travel (CSS px) that counts as a drag rather than a click */
const CLICK_PX = 4;
const MIN_WORLD = 1e-9;
/** a rounded rectangle's corner radius as a share of its shorter side, until its preferences change it */
const CORNER_SHARE = 0.25;
/** a rounded rectangle's fixed corner radius in mm, until its preferences change it */
const CORNER_RADIUS = 300;

const LINE_START: BarStage = { key: "line-start", caption: "Start", fields: [FIELD_X, FIELD_Y] };
const LINE_END: BarStage = { key: "line-end", caption: "Segment", fields: [FIELD_LENGTH, FIELD_ANGLE, FIELD_DX, FIELD_DY, FIELD_X, FIELD_Y], secondary: ["dx", "dy"] };
const RECT_START: BarStage = { key: "rect-start", caption: "Corner", fields: [FIELD_X, FIELD_Y] };
const RECT_END: BarStage = { key: "rect-end", caption: "Opposite", fields: [FIELD_DX, FIELD_DY, FIELD_X, FIELD_Y] };
/** the same sides as Rodeo's own layout names them, a rectangle's and a solid's base's */
const RECT_SIDES: BarStage = { ...RECT_END, key: "rect-sides", fields: [{ ...FIELD_DX, label: "Width" }, { ...FIELD_DY, label: "Height" }, FIELD_X, FIELD_Y] };
const BASE_SIDES: BarStage = { ...RECT_END, key: "base-sides", fields: [{ ...FIELD_DX, label: "Width" }, { ...FIELD_DY, label: "Depth" }, FIELD_X, FIELD_Y] };
/** how high a solid drawn from its base rises */
const FIELD_RISE: BarField = { key: "rise", label: "Height", digits: 2, kind: "length" };
const CIRCLE_START: BarStage = { key: "circle-start", caption: "Centre", fields: [FIELD_X, FIELD_Y] };
const CIRCLE_END: BarStage = { key: "circle-end", caption: "Radius", fields: [FIELD_RADIUS, FIELD_X, FIELD_Y] };

/** the hint of a solid whose base is being drawn out from its centre */
export const BASE_RADIUS = "Click or release to set the radius, or type it and the height · Tab next";

abstract class TwoPointTool extends BaseTool {
  protected start: Pt | null = null;
  private pressScreen: Pt | null = null;
  private dragging = false;
  /** last pointer event; the preview and the data bar follow it */
  private pointer: PointerInfo | null = null;
  private readonly barHandlers = {
    commit: (values: BarValues) => this.onBarCommit(values),
    edit: () => this.env.requestDraw(),
  };

  protected abstract readonly firstStage: BarStage;
  protected abstract readonly secondStage: BarStage;
  /** how high the solid drawn from this base rises, typed after the base's own values in Rodeo's own layout; null for a flat shape */
  protected rise: number | null = null;
  /** a height typed for the shape being drawn, kept once it is made */
  private typedRise: number | null = null;
  private risingStage: BarStage | null = null;

  down(p: PointerInfo): void {
    this.pointer = p;
    dataBar.show();
    this.apply(this.placement(p), false, p.screen);
  }

  move(p: PointerInfo): void {
    this.pointer = p;
    dataBar.show();
    this.syncBar();
  }

  up(p: PointerInfo): void {
    this.pointer = p;
    const wasDragging = this.dragging;
    this.dragging = false;
    if (!wasDragging || this.start === null || this.pressScreen === null) return;
    // a plain click keeps the start point and waits for the second click
    if (dist(p.screen, this.pressScreen) < CLICK_PX) return;
    this.apply(this.placement(p), false);
  }

  lastCorner(): Pt | null {
    return this.start;
  }

  takeBack(): boolean {
    if (this.start === null) return false;
    this.reset();
    this.syncBar();
    return true;
  }

  cancel(): void {
    this.reset();
    dataBar.reset();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === "Tab") return this.focusBar(e.shiftKey);
    if (e.key === "Escape" && this.start !== null) {
      this.reset();
      this.syncBar();
      return true;
    }
    return false;
  }

  overlay(g: Painter): void {
    const p = this.pointer;
    if (!p) return;
    dataBar.position(g.toScreen(this.cursorPoint(p)), g);
    if (this.start) this.preview(g, this.start, this.placement(p));
  }

  protected reset(): void {
    this.start = null;
    this.pressScreen = null;
    this.dragging = false;
    this.typedRise = null;
  }

  protected endPoint(p: PointerInfo, _from: Pt): Pt {
    return p.pos;
  }

  /** The second stage, with the solid's height after its base's values. */
  private endStage(): BarStage {
    const stage = this.secondStage;
    if (this.rise === null || !ownLayout()) return stage;
    if (this.risingStage?.key !== `${stage.key}-rise`) {
      const place = (f: BarField): boolean => f === FIELD_X || f === FIELD_Y;
      this.risingStage = { ...stage, key: `${stage.key}-rise`, fields: [...stage.fields.filter((f) => !place(f)), FIELD_RISE, ...stage.fields.filter(place)] };
    }
    return this.risingStage;
  }

  /** The bar's values for a cursor point, a solid's height with them. */
  private liveValues(cursor: Pt): BarValues {
    const values = this.valuesAt(cursor, this.start);
    return this.start && this.rise !== null ? { ...values, rise: this.rise } : values;
  }

  /** The point typed values define; a height among them is kept for the shape. */
  private typedPlace(values: BarValues, cursor: Pt): Pt {
    this.typedRise = values.rise > 0 ? values.rise : null;
    return this.pointFromValues(values, this.start, cursor);
  }

  /** Bar values for a cursor point; `start` is null while the first point is being placed. */
  protected abstract valuesAt(cursor: Pt, start: Pt | null): BarValues;
  /** The point that bar values define, given the cursor point (for directions). */
  protected abstract pointFromValues(values: BarValues, start: Pt | null, cursor: Pt): Pt;
  protected abstract commit(a: Pt, b: Pt): void;
  protected abstract preview(g: Painter, a: Pt, b: Pt): void;

  /** Places a point. The first starts the shape; the second completes it. */
  private apply(at: Pt, keyboard: boolean, press: Pt | null = null): void {
    if (this.start === null) {
      this.start = at;
      this.pressScreen = press;
      this.dragging = press !== null;
      this.syncBar();
      if (keyboard) dataBar.keepFocus();
      return;
    }
    const a = this.start;
    if (this.typedRise !== null) this.rise = this.typedRise;
    this.reset();
    dataBar.release();
    this.commit(a, at);
    this.syncBar();
  }

  private onBarCommit(values: BarValues): void {
    const p = this.pointer;
    if (!p) return;
    this.apply(this.typedPlace(values, this.cursorPoint(p)), true);
  }

  /** The point a click or Enter places: the typed values while the bar holds any, else the cursor. */
  private placement(p: PointerInfo): Pt {
    const cursor = this.cursorPoint(p);
    this.typedRise = null;
    if (!dataBar.hasLocks()) return cursor;
    const values = dataBar.resolve(this.liveValues(cursor));
    return values ? this.typedPlace(values, cursor) : cursor;
  }

  /** The cursor point: snapped, and constrained once the first point is set. */
  private cursorPoint(p: PointerInfo): Pt {
    return this.start ? this.endPoint(p, this.start) : p.pos;
  }

  private syncBar(): void {
    dataBar.setStage(this.start ? this.endStage() : this.firstStage, this.barHandlers);
    const p = this.pointer;
    if (!p) return;
    const cursor = this.cursorPoint(p);
    dataBar.update(this.liveValues(cursor));
    // placed here as well as in overlay, so a freshly shown bar never flashes at its default spot
    dataBar.position(this.env.view.toScreen(cursor), this.env.view);
  }

  private focusBar(backwards: boolean): boolean {
    if (!this.pointer) return false;
    dataBar.show();
    this.syncBar();
    return dataBar.focusField(backwards);
  }
}

export class LineTool extends TwoPointTool {
  readonly id = "line";
  readonly cursor = "crosshair";
  protected readonly firstStage = LINE_START;
  protected readonly secondStage = LINE_END;

  hint(): string {
    return this.start
      ? `${ownLayout() ? "Click or release at the end point, or type its length · Tab angle" : "Click or release at the end point · Tab length, angle"} · Shift ${ANGLE_STEP_DEG}°`
      : "Click or drag to draw a line · Tab X, Y";
  }

  snapFrom(): Pt | null {
    return this.start;
  }

  protected endPoint(p: PointerInfo, from: Pt): Pt {
    return p.shift ? snapAngle(from, p.pos, ANGLE_STEP_DEG) : p.pos;
  }

  protected valuesAt(cursor: Pt, start: Pt | null): BarValues {
    if (!start) return { x: cursor.x, y: cursor.y };
    const { length, angle } = polarOf(start, cursor);
    return { length, angle, dx: cursor.x - start.x, dy: cursor.y - start.y, x: cursor.x, y: cursor.y };
  }

  protected pointFromValues(values: BarValues, start: Pt | null): Pt {
    if (!start) return { x: values.x, y: values.y };
    return typedPoint(values, start) ?? polar(start, values.length, values.angle);
  }

  protected commit(a: Pt, b: Pt): void {
    if (dist(a, b) > MIN_WORLD) addAndSelect({ kind: "line", a, b });
  }

  protected preview(g: Painter, a: Pt, b: Pt): void {
    withPreview(g, () => strokeScreen(g, [a, b], false));
  }
}

export class RectTool extends TwoPointTool {
  readonly id: ToolId = "rect";
  readonly cursor = "crosshair";
  protected readonly firstStage = RECT_START;
  protected get secondStage(): BarStage {
    return !ownLayout() ? RECT_END : this.rise === null ? RECT_SIDES : BASE_SIDES;
  }

  hint(): string {
    return this.start
      ? ownLayout()
        ? "Click or release at the opposite corner, or type its sides · Tab next side · Shift square"
        : "Click or release at the opposite corner · Tab ΔX, ΔY · Shift square"
      : "Click or drag to draw a rectangle · Tab X, Y";
  }

  protected endPoint(p: PointerInfo, from: Pt): Pt {
    if (!p.shift) return p.pos;
    // square on screen, in a rotated plan too
    const { view } = this.env;
    const a = view.toPlan(from);
    const q = view.toPlan(p.pos);
    const dx = q.x - a.x;
    const dy = q.y - a.y;
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    return view.fromPlan({ x: a.x + (dx < 0 ? -s : s), y: a.y + (dy < 0 ? -s : s) });
  }

  protected valuesAt(cursor: Pt, start: Pt | null): BarValues {
    if (!start) return { x: cursor.x, y: cursor.y };
    // Rodeo's own layout reads the sides as sizes; which way they go is the pointer's
    const side = (d: number): number => (ownLayout() ? Math.abs(d) : d);
    return { dx: side(cursor.x - start.x), dy: side(cursor.y - start.y), x: cursor.x, y: cursor.y };
  }

  protected pointFromValues(values: BarValues, start: Pt | null, cursor: Pt): Pt {
    if (!start) return { x: values.x, y: values.y };
    // a side goes the way the pointer has it, unless it was typed with a sign
    const towards = (key: "dx" | "dy", way: number): number => (ownLayout() && !dataBar.signed(key) && way < 0 ? -values[key] : values[key]);
    const v = { ...values, dx: towards("dx", cursor.x - start.x), dy: towards("dy", cursor.y - start.y) };
    return typedPoint(v, start) ?? { x: start.x + v.dx, y: start.y + v.dy };
  }

  protected commit(a: Pt, b: Pt): void {
    const { view } = this.env;
    const box = boxOf(view.toPlan(a), view.toPlan(b));
    if (box) addAndSelect({ kind: "rect", ...box }, undefined, inPlan(view));
  }

  protected preview(g: Painter, a: Pt, b: Pt): void {
    const A = g.toScreen(a);
    const B = g.toScreen(b);
    withPreview(g, () => g.ctx.strokeRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y)));
  }
}

/** The box two corners span, or null when it has no area. */
export function boxOf(a: Pt, b: Pt): BBox | null {
  const box = normalizeRect(a, b);
  return box.x1 - box.x0 > MIN_WORLD && box.y1 - box.y0 > MIN_WORLD ? box : null;
}

function roundedOutline(box: BBox, rx: number, ry: number): Pt[] {
  const frame = { o: { x: box.x0, y: box.y0 }, u: { x: 1, y: 0 }, w: box.x1 - box.x0, h: box.y1 - box.y0 };
  return roundedRectPoints(frame, rx, ry);
}

type CornerMode = "proportional" | "fixed";

/**
 * A rectangle with rounded corners. Proportional corners round by a share of the
 * shorter side (a quarter at first); fixed ones by a set radius across and up,
 * kept to half the side. The mode bar switches them (keys 1, 2); Preferences sets
 * the share and the radii.
 */
export class RoundRectTool extends RectTool {
  override readonly id: ToolId = "roundrect";
  private corners: CornerMode = "proportional";
  private share = CORNER_SHARE;
  private rx = CORNER_RADIUS;
  private ry = CORNER_RADIUS;

  hint(): string {
    const corners =
      this.corners === "proportional"
        ? `${Math.round(this.share * 100)}% corners`
        : "Fixed corners";
    return this.start
      ? `Click or release at the opposite corner · ${corners} · Shift square`
      : "Click or drag to draw a rounded rectangle · Tab X, Y · 1–2 corners";
  }

  modes(): ToolModes {
    return {
      label: "Corners",
      options: [
        { id: "proportional", label: "Proportional", key: "1" },
        { id: "fixed", label: "Fixed", key: "2" },
      ],
      active: this.corners,
    };
  }

  setMode(id: string): void {
    if (id === "proportional" || id === "fixed") this.corners = id;
  }

  override key(e: KeyboardEvent): boolean {
    if (modeKeys() && (e.key === "1" || e.key === "2") && !e.metaKey && !e.ctrlKey && !e.altKey) {
      this.setMode(e.key === "1" ? "proportional" : "fixed");
      return true;
    }
    return super.key(e);
  }

  async preferences(): Promise<void> {
    const v = await toolPrefs("Rounded Rectangle Preferences", [
      { kind: "check", key: "proportional", label: "Proportional corners", value: this.corners === "proportional" },
      { kind: "number", key: "share", label: "Share of the shorter side", value: Math.round(this.share * 100), min: 1, max: 50, unit: "%" },
      { kind: "length", key: "rx", label: "Corner radius across", value: this.rx },
      { kind: "length", key: "ry", label: "Corner radius up", value: this.ry },
    ]);
    if (!v) return;
    this.corners = v.flag("proportional") ? "proportional" : "fixed";
    this.share = v.num("share") / 100;
    this.rx = v.num("rx");
    this.ry = v.num("ry");
  }

  /** The corner radii for `box`: a share of its shorter side, or the fixed radii kept to half of each side. */
  private radii(box: BBox): { readonly rx: number; readonly ry: number } {
    const w = box.x1 - box.x0;
    const h = box.y1 - box.y0;
    if (this.corners === "proportional") {
      const r = this.share * Math.min(w, h);
      return { rx: r, ry: r };
    }
    return { rx: Math.min(this.rx, w / 2), ry: Math.min(this.ry, h / 2) };
  }

  protected commit(a: Pt, b: Pt): void {
    const { view } = this.env;
    const box = boxOf(view.toPlan(a), view.toPlan(b));
    if (!box) return;
    const { rx, ry } = this.radii(box);
    // new objects copy their settings from one in the file; without a rounded rectangle there, its outline
    if (store.session?.canAdd("roundrect")) addAndSelect({ kind: "roundrect", ...box, rx, ry }, undefined, inPlan(view));
    else addAndSelect({ kind: "polygon", points: roundedOutline(box, rx, ry), closed: true }, undefined, inPlan(view));
  }

  protected preview(g: Painter, a: Pt, b: Pt): void {
    const { view } = this.env;
    const box = boxOf(view.toPlan(a), view.toPlan(b));
    if (!box) return;
    const { rx, ry } = this.radii(box);
    withPreview(g, () => strokeScreen(g, roundedOutline(box, rx, ry).map((q) => view.fromPlan(q)), true));
  }
}

type CircleMode = "centre" | "tangent" | "tangent2";
const CIRCLE_MODES: readonly CircleMode[] = ["centre", "tangent", "tangent2"];
const CIRCLE_MODE_NAME: Record<CircleMode, string> = { centre: "Centre, Radius", tangent: "Three Tangents", tangent2: "Two Tangents, Radius" };
/** the radius of the Two Tangents mode, typed in the bar (Tab) like Fillet's */
const CIRCLE_TANGENT_STAGE: BarStage = { key: "circle-tangent", caption: "Circle", fields: [FIELD_RADIUS] };

export class CircleTool extends TwoPointTool {
  readonly id: ToolId = "circle";
  readonly cursor = "crosshair";
  protected readonly firstStage = CIRCLE_START;
  protected readonly secondStage = CIRCLE_END;

  /** Centre and Radius, the circle that touches three picked objects, or the one that touches two with a radius */
  private circleMode: CircleMode = "centre";
  /** the objects picked in the tangent modes, with the point each was picked at */
  private tangents: { obj: TangentObject; at: Pt }[] = [];
  /** the last radius the Two Tangents mode took, mm; a typed value replaces it */
  private tangentRadius = 100;
  /** where the cursor is, in document units, for the radius bar */
  private cursorAt: Pt | null = null;
  private readonly radiusBar = { commit: (values: BarValues) => this.onRadiusCommit(values), edit: () => this.env.requestDraw() };
  /** the object under the pointer while two are picked: the third, if it is picked */
  private hover: { obj: TangentObject; at: Pt } | null = null;

  modes(): ToolModes {
    return {
      options: CIRCLE_MODES.map((m, i) => ({ id: m, label: CIRCLE_MODE_NAME[m], key: String(i + 1) })),
      active: this.circleMode,
    };
  }

  setMode(id: string): void {
    if (!CIRCLE_MODES.includes(id as CircleMode) || id === this.circleMode) return;
    this.circleMode = id as CircleMode;
    this.cancel();
    if (this.circleMode === "tangent2") this.syncRadiusBar();
    this.env.requestDraw();
  }

  override key(e: KeyboardEvent): boolean {
    if (modeKeys() && (e.key === "1" || e.key === "2" || e.key === "3") && !e.metaKey && !e.ctrlKey && !e.altKey) {
      this.setMode(CIRCLE_MODES[Number(e.key) - 1] ?? "centre");
      return true;
    }
    if (e.key === "Tab" && this.circleMode !== "centre") {
      if (this.circleMode === "tangent") return false;
      // Tab before the pointer has entered the drawing still opens the bar, in the middle of the view
      this.syncRadiusBar();
      return dataBar.focusField(e.shiftKey);
    }
    if (e.key === "Escape" && this.circleMode !== "centre" && this.tangents.length > 0) {
      this.tangents = [];
      this.hover = null;
      this.env.requestDraw();
      return true;
    }
    return super.key(e);
  }

  override down(p: PointerInfo): void {
    if (this.circleMode === "centre") return super.down(p);
    this.cursorAt = p.pos;
    const hit = this.pickTangent(p, false);
    if (!hit) return;
    this.tangents.push(hit);
    this.hover = null;
    if (this.circleMode === "tangent2") {
      this.syncRadiusBar();
      if (this.tangents.length === 2) {
        const picks = this.tangents;
        this.tangents = [];
        const sol = this.solveRadius(picks);
        if (sol) {
          this.adoptTangentRadius(sol.r);
          addAndSelect({ kind: "arc", center: sol.c, radius: sol.r, startAngle: 0, sweepAngle: 360 });
        } else toast("No circle of that radius touches both.", "info");
      }
      this.env.requestDraw();
      return;
    }
    if (this.tangents.length === 3) {
      const sol = this.solve(this.tangents);
      this.tangents = [];
      if (sol && sol.r > MIN_WORLD) addAndSelect({ kind: "arc", center: sol.c, radius: sol.r, startAngle: 0, sweepAngle: 360 });
      else toast("No circle touches all three.", "info");
    }
    this.env.requestDraw();
  }

  override move(p: PointerInfo): void {
    if (this.circleMode === "centre") return super.move(p);
    this.cursorAt = p.pos;
    if (this.circleMode === "tangent2") this.syncRadiusBar();
    // with all but the last picked, the object under the pointer is the last, and the circle is drawn while it is hovered
    this.hover = this.tangents.length === (this.circleMode === "tangent2" ? 1 : 2) ? this.pickTangent(p, true) : null;
    this.env.requestDraw();
  }

  override overlay(g: Painter): void {
    if (this.circleMode === "centre") return super.overlay(g);
    for (const t of this.tangents) highlightTangent(g, t.obj);
    if (this.circleMode === "tangent2" && this.cursorAt) dataBar.position(g.toScreen(this.cursorAt), g);
    if (!this.hover) return;
    highlightTangent(g, this.hover.obj);
    const picks = [...this.tangents, this.hover];
    const sol = this.circleMode === "tangent2" ? this.solveRadius(picks) : this.solve(picks);
    if (!sol) return;
    withPreview(g, () => {
      const C = g.toScreen(sol.c);
      const R = dist(C, g.toScreen({ x: sol.c.x + sol.r, y: sol.c.y }));
      g.ctx.beginPath();
      g.ctx.arc(C.x, C.y, R, 0, Math.PI * 2);
      g.ctx.stroke();
    });
  }

  override cancel(): void {
    this.tangents = [];
    this.hover = null;
    super.cancel();
  }

  /** The radius the bar holds for the Two Tangents mode (a typed value while locked): null when the text is not a number. */
  private liveTangentRadius(): number | null {
    return dataBar.resolve({ radius: this.tangentRadius })?.radius ?? null;
  }

  /** Makes r the radius for the next circle and drops any typed lock, so the bar shows it again. */
  private adoptTangentRadius(r: number): void {
    this.tangentRadius = r;
    dataBar.update({ radius: r });
    dataBar.release();
  }

  /** Enter in the bar: a radius typed there is kept. */
  private onRadiusCommit(values: BarValues): void {
    if (!(values.radius > 0)) {
      toast("Enter a radius greater than 0.", "info");
      return;
    }
    this.adoptTangentRadius(values.radius);
    this.env.requestDraw();
  }

  /** The circle of the bar's radius nearest the picks that touches both objects; past the ends of their lines when none does inside them. */
  private solveRadius(picks: readonly { obj: TangentObject; at: Pt }[]): TangentSolution | null {
    const r = this.liveTangentRadius();
    if (r === null || !(r > 0)) return null;
    const ats = picks.map((t) => t.at) as [Pt, Pt];
    const objs = picks.map((t) => t.obj);
    const on = tangentTwoRadius(objs as [TangentObject, TangentObject], r, ats);
    return (on.length ? on : tangentTwoRadius(objs.map(extended) as [TangentObject, TangentObject], r, ats))[0] ?? null;
  }

  /** Shows the radius in the bar at the pointer. */
  private syncRadiusBar(): void {
    dataBar.show();
    dataBar.setStage(CIRCLE_TANGENT_STAGE, this.radiusBar);
    dataBar.update({ radius: this.tangentRadius });
    const v = this.env.view;
    dataBar.position(this.cursorAt ? v.toScreen(this.cursorAt) : { x: v.width / 2, y: v.height / 2 }, v);
  }

  /**
   * The circle nearest the picks that touches the three objects. When none touches them inside the ends of its lines,
   * the lines run on past their ends.
   */
  private solve(picks: readonly { obj: TangentObject; at: Pt }[]): TangentSolution | null {
    const objs = picks.map((t) => t.obj) as [TangentObject, TangentObject, TangentObject];
    const ats = picks.map((t) => t.at) as [Pt, Pt, Pt];
    let sols = tangentThree(objs, ats);
    if (sols.length === 0) {
      sols = tangentThree(objs.map(extended) as [TangentObject, TangentObject, TangentObject], ats);
    }
    return sols[0] ?? null;
  }

  /**
   * The line, arc, circle or straight side under the pointer, as a tangent object; null when none. Sides are a line's,
   * a polyline's segments, and a rectangle's or polygon's sides. Lookups are over every layer the cursor snaps to.
   */
  private pickTangent(p: PointerInfo, silent: boolean): { obj: TangentObject; at: Pt } | null {
    const layers = this.env.scene.snappableLayers(store.activeLayerId).map((l) => l.id);
    if (layers.length === 0) return null;
    const hit = pickObject(this.env.scene, this.env.view, p.screen, layers, (o) => !isDerivedId(o.id));
    const shape = hit ? store.session?.doc.object(hit.id)?.shape : undefined;
    if (!shape) return null;
    const at = p.pos;
    if (shape.kind === "arc" && shape.center && shape.rx !== undefined && (shape.ry === undefined || shape.ry === shape.rx)) {
      const full = (shape.sweepAngle ?? 360) >= 360;
      const rad = Math.PI / 180;
      return {
        obj: { kind: "circle", c: shape.center, r: shape.rx, ...(full ? {} : { start: (shape.startAngle ?? 0) * rad, sweep: (shape.sweepAngle ?? 0) * rad }) },
        at,
      };
    }
    const pts = shape.points;
    const straight = shape.kind === "line" || shape.kind === "polyline" || shape.kind === "polygon" || shape.kind === "rect";
    if (straight && pts.length >= 2) {
      // the side nearest the pointer
      const closed = shape.kind === "polygon" || shape.kind === "rect" || (shape.kind === "polyline" && shape.closed);
      const n = closed ? pts.length : pts.length - 1;
      let best: { a: Pt; b: Pt; d: number } | null = null;
      for (let i = 0; i < n; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        const d = distToSeg(at, a, b);
        if (!best || d < best.d) best = { a, b, d };
      }
      return best ? { obj: { kind: "line", a: best.a, b: best.b }, at } : null;
    }
    if (!silent) toast("Pick a line, arc, circle or polygon.", "info");
    return null;
  }

  hint(): string {
    if (this.circleMode === "tangent") {
      const n = this.tangents.length;
      return n === 0 ? "Click the first line, arc or circle · 1–3 mode" : n === 1 ? "Click the second" : "Click the third";
    }
    if (this.circleMode === "tangent2") {
      return this.tangents.length === 0 ? "Click the first line, arc or circle · Tab radius · 1–3 mode" : "Click the second · Tab radius";
    }
    return this.start
      ? ownLayout()
        ? "Click or release to set the radius, or type it"
        : "Click or release to set the radius · Tab radius"
      : "Click or drag from the centre · Tab X, Y";
  }

  protected valuesAt(cursor: Pt, start: Pt | null): BarValues {
    if (!start) return { x: cursor.x, y: cursor.y };
    return { radius: dist(start, cursor), x: cursor.x, y: cursor.y };
  }

  /** The radius is typed; its direction is the cursor's, so the circle still follows the mouse (a point typed on it decides both). */
  protected pointFromValues(values: BarValues, start: Pt | null, cursor: Pt): Pt {
    if (!start) return { x: values.x, y: values.y };
    const at = typedPoint(values, start);
    if (at) return at;
    const len = dist(start, cursor);
    const ux = len > MIN_WORLD ? (cursor.x - start.x) / len : 1;
    const uy = len > MIN_WORLD ? (cursor.y - start.y) / len : 0;
    return { x: start.x + ux * values.radius, y: start.y + uy * values.radius };
  }

  protected commit(center: Pt, edge: Pt): void {
    const radius = dist(center, edge);
    if (radius <= MIN_WORLD) return;
    addAndSelect({ kind: "arc", center, radius, startAngle: 0, sweepAngle: 360 });
  }

  protected preview(g: Painter, center: Pt, edge: Pt): void {
    const C = g.toScreen(center);
    const R = dist(C, g.toScreen(edge));
    withPreview(g, () => {
      g.ctx.beginPath();
      g.ctx.arc(C.x, C.y, R, 0, Math.PI * 2);
      g.ctx.stroke();
    });
  }
}

/** Distance from p to the segment ab. */
function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** A picked line run on past its ends; anything else as it is. */
function extended(o: TangentObject): TangentObject {
  return o.kind === "line" ? { ...o, extend: true } : o;
}

/** Draws a picked tangent object solid in the accent colour, so the picks stay visible while the circle is chosen. */
function highlightTangent(g: Painter, obj: TangentObject): void {
  const { ctx } = g;
  ctx.save();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  if (obj.kind === "line") strokeScreen(g, [obj.a, obj.b], false);
  else {
    // sampled in document units, so the arc reads the same whichever way the view is turned
    const steps = 64;
    const a0 = obj.start ?? 0;
    const sweep = obj.sweep ?? Math.PI * 2;
    const pts: Pt[] = [];
    for (let k = 0; k <= steps; k++) {
      const a = a0 + (sweep * k) / steps;
      pts.push({ x: obj.c.x + obj.r * Math.cos(a), y: obj.c.y + obj.r * Math.sin(a) });
    }
    strokeScreen(g, pts, false);
  }
  ctx.restore();
}
