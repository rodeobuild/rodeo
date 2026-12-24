// Wall tool (Building Shell): click the start, then each corner; every click past the first places
// a straight wall from the corner before, as Vectorworks' Wall tool does, mitred to meet the wall
// before it. Clicking the run's start again closes it, mitring that corner too, and ends it;
// double-click, Enter or Esc ends it anywhere. A click on the end of a wall already drawn starts or
// ends the run there, the two mitred at the corner; one on a wall's side starts or ends it at that
// wall's face (a tee). A run ends at a wall it joins. Shift constrains each wall to 15-degree steps. A new
// wall is a copy of a straight wall the drawing has, square-ended with nothing set in it, stretched
// along the new line: its style, thickness, heights and components are that wall's (Preferences
// chooses which, one per style). It goes on the active layer in the active class, each wall one
// undo step, and the last placed is selected. The data bar shows each wall's length and angle as it is
// drawn and takes typed ones: a number typed after the first corner is the wall's length, Enter places
// it, and the bar is ready for the next.

import { ownLayout } from "../ownLayout.ts";
import type { ObjectInfo, Pt, WallJoin, WallTemplate } from "@rodeo.build/vwx";
import { attempt, setEditGroup } from "../commands.ts";
import { dataBar, FIELD_ANGLE, FIELD_DX, FIELD_DY, FIELD_LENGTH, FIELD_X, FIELD_Y, typedPoint, type BarStage, type BarValues } from "../databar.ts";
import { ANGLE_STEP_DEG, dist, polar, polarOf, snapAngle } from "@rodeo.build/geom/geom";
import { store } from "../state.ts";
import { toolPrefs } from "../toolPrefs.ts";
import { BaseTool, strokeScreen, withPreview, type Painter, type PointerInfo } from "../tools.ts";
import { formatLength } from "@rodeo.build/vwx/units";
import { wallSourceOf, wallSources } from "../wallSources.ts";

/** a click this close (CSS px) to a run's start closes it */
const CLOSE_PX = 6;
/** a typed corner this close (mm) to a wall or the run's start is on it */
const TYPED_MM = 0.5;

const WALL_START: BarStage = { key: "wall-start", caption: "Start", fields: [FIELD_X, FIELD_Y] };
const WALL_END: BarStage = { key: "wall-end", caption: "Wall", fields: [FIELD_LENGTH, FIELD_ANGLE, FIELD_DX, FIELD_DY, FIELD_X, FIELD_Y], secondary: ["dx", "dy"] };

export class WallTool extends BaseTool {
  readonly id = "wall";
  readonly cursor = "crosshair";
  /** the wall a new one copies (WallTemplate.id), once one has been chosen */
  private template: string | null = null;
  /** that wall's style and size, as last seen */
  private chosen: WallTemplate | null = null;
  /** the corners clicked in this run, in document units */
  private points: Pt[] = [];
  /** the walls this run has placed, in order: the next one joins the last, a closing one the first too */
  private walls: string[] = [];
  /** a wall already drawn that the run's start is on, which its first wall joins */
  private startJoin: string | null = null;
  /** last pointer event; the preview and the data bar follow it */
  private pointer: PointerInfo | null = null;
  private readonly barHandlers = {
    commit: (values: BarValues) => this.onBarCommit(values),
    edit: () => this.env.requestDraw(),
  };

  async preferences(): Promise<void> {
    const kinds = this.kinds();
    if (!kinds.length) return;
    const units = store.session?.doc.info.units;
    const source = wallSources()[0];
    const v = await toolPrefs("Wall Preferences", [
      { kind: "choice", key: "style", label: "Style", wide: true, value: this.current()?.id ?? kinds[0].id, options: kinds.map((k) => ({ value: k.id, label: wallLabel(k, units) })) },
      ...(source ? [{ kind: "length" as const, key: "height", label: "Height", value: source.height() }] : []),
    ]);
    if (!v) return;
    const picked = kinds.find((k) => k.id === v.choice("style")) ?? null;
    this.template = picked?.id ?? null;
    this.chosen = picked;
    // a wall type is made at the height asked; a wall copied from the drawing keeps the copied wall's
    if (source) source.setHeight(v.num("height"));
  }

  /** The walls a new one can be: the wall types features offer, then those the drawing has to copy. */
  private kinds(): WallTemplate[] {
    return [...wallSources().flatMap((src) => [...src.templates()]), ...(store.session?.wallTemplates() ?? [])];
  }

  snapFrom(): Pt | null {
    return this.points.at(-1) ?? null;
  }

  lastCorner(): Pt | null {
    return this.points.at(-1) ?? null;
  }

  /** Before its first wall a run is only the tool's; after that its walls are the drawing's to undo (catchUp). */
  takeBack(): boolean {
    if (this.points.length === 0 || this.walls.length > 0) return false;
    this.reset();
    this.syncBar();
    return true;
  }

  /** Create Similar Object: new walls copy one of this wall's style, thickness and height. */
  takeFrom(obj: ObjectInfo): boolean {
    const w = store.session?.doc.wall(obj.id);
    if (!w) return false;
    const height = (w.top - w.bottom).toFixed(2);
    // one of a feature's wall types: new walls are of that type, as high
    const s = store.session;
    for (const src of wallSources()) {
      const own = s ? src.templateOf(s, obj.id) : null;
      if (!own) continue;
      src.setHeight(w.top - w.bottom);
      const match = src.templates().find((k) => k.id === own) ?? null;
      if (match) {
        this.template = match.id;
        this.chosen = match;
        return true;
      }
    }
    const kind = (store.session?.wallTemplates() ?? []).find(
      (k) => k.id === obj.id || (k.style === w.style && k.thickness.toFixed(2) === w.thickness.toFixed(2) && k.height.toFixed(2) === height),
    );
    if (kind) this.template = kind.id;
    return kind !== undefined;
  }

  hint(): string {
    const k = this.current();
    if (!k) return "This drawing has no straight, square-ended wall to copy";
    const what = wallLabel(k, store.session?.doc.info.units);
    return this.points.length === 0
      ? `Click the wall's start, or a wall's end or side to join it · ${what}`
      : `${ownLayout() ? "Click the next corner, or type its length" : "Click the next corner or a wall to join"} · Enter ends · Shift ${ANGLE_STEP_DEG}°`;
  }

  /** Undo in the middle of a run took its last walls away: the run goes on from where they started. */
  private catchUp(): void {
    const doc = store.session?.doc;
    while (this.walls.length > 0 && !doc?.wall(this.walls.at(-1)!)) {
      this.walls.pop();
      this.points.pop();
    }
  }

  move(p: PointerInfo): void {
    this.pointer = p;
    this.catchUp();
    this.syncBar();
  }

  down(p: PointerInfo): void {
    this.pointer = p;
    this.catchUp();
    this.place(this.placement(p), p.detail >= 2, dataBar.hasLocks());
    this.syncBar();
  }

  /** Places a corner at `at`: the run's start, or its next wall. `ends` ends the run there; a `typed` corner is kept where it was typed. */
  private place(at: Pt, ends: boolean, typed: boolean): void {
    const k = this.current();
    const layerId = store.activeLayerId;
    if (!k || !layerId) return;
    dataBar.unlock();
    // a typed corner is on a wall or the start only when it is really there, not merely near it on the screen
    const near = typed ? TYPED_MM : CLOSE_PX / this.env.view.scale;
    const last = this.points.at(-1);
    const first = this.points[0];
    // back on the run's start, once it has two walls, closes it
    const closes = this.walls.length >= 2 && dist(at, first) <= near;
    if (closes) at = first;
    // a wall already drawn there: its end (a corner) or its side (a tee)
    const join = closes ? null : this.joinAt(layerId, at, near);
    if (join) at = join.at;
    // a double-click's second press lands on the corner the first placed
    if (last && dist(last, at) > this.tolerance()) {
      const joins = { before: this.walls.at(-1) ?? this.startJoin ?? undefined, after: closes ? this.walls[0] : join?.id };
      const r = attempt("Add Wall", (s) =>
        s.batch(() => {
          const id = s.addWall(layerId, last, at, k.id, store.activeClassIndex, joins);
          wallSourceOf(k.id)?.added(s, id, k.id);
          return id;
        }),
      );
      if (!r) return;
      setEditGroup(null, [r.value]);
      this.points.push(at);
      this.walls.push(r.value);
    } else if (!last) {
      this.points.push(at);
      this.startJoin = join?.id ?? null;
    }
    if (closes && this.walls.length >= 3) {
      // a closed run: a feature's walls may turn to face out
      const ids = [...this.walls];
      attempt("Add Wall", (s) => s.batch(() => wallSources().forEach((src) => src.closed?.(s, ids))));
    }
    if (closes || ends || (last && join)) this.reset();
  }

  cancel(): void {
    this.reset();
    this.pointer = null;
    dataBar.reset();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === "Tab") {
      if (!this.pointer || !ownLayout()) return false;
      this.syncBar();
      return dataBar.focusField(e.shiftKey);
    }
    if (this.points.length === 0 || (e.key !== "Enter" && e.key !== "Escape")) return false;
    this.reset();
    this.syncBar();
    this.env.requestDraw();
    return true;
  }

  /** Enter in the data bar: the typed corner, the bar ready for the next; with nothing typed it ends the run, as on the drawing. */
  private onBarCommit(values: BarValues): void {
    if (!this.pointer) return;
    this.catchUp();
    if (!dataBar.hasLocks() && this.points.length > 0) {
      dataBar.release();
      this.reset();
      this.syncBar();
      this.env.requestDraw();
      return;
    }
    this.place(this.pointFrom(values), false, true);
    this.syncBar();
    if (this.points.length > 0) dataBar.keepFocus();
    else dataBar.release();
    this.env.requestDraw();
  }

  /** The corner a click or Enter places: the typed values while the bar holds any, else the cursor. */
  private placement(p: PointerInfo): Pt {
    const cursor = this.cursorPoint(p);
    const values = dataBar.hasLocks() ? dataBar.resolve(this.valuesAt(cursor)) : null;
    return values ? this.pointFrom(values) : cursor;
  }

  private valuesAt(cursor: Pt): BarValues {
    const last = this.points.at(-1);
    if (!last) return { x: cursor.x, y: cursor.y };
    const { length, angle } = polarOf(last, cursor);
    return { length, angle, dx: cursor.x - last.x, dy: cursor.y - last.y, x: cursor.x, y: cursor.y };
  }

  private pointFrom(values: BarValues): Pt {
    const last = this.points.at(-1);
    if (!last) return { x: values.x, y: values.y };
    return typedPoint(values, last) ?? polar(last, values.length, values.angle);
  }

  private syncBar(): void {
    const p = this.pointer;
    // the Work Like layouts' wall tools have no bar
    if (!p || !this.current() || !ownLayout()) return;
    dataBar.show();
    dataBar.setStage(this.points.length === 0 ? WALL_START : WALL_END, this.barHandlers);
    const cursor = this.cursorPoint(p);
    dataBar.update(this.valuesAt(cursor));
    dataBar.position(this.env.view.toScreen(cursor), this.env.view);
  }

  overlay(g: Painter): void {
    this.catchUp();
    if (this.pointer) dataBar.position(g.toScreen(this.cursorPoint(this.pointer)), g);
    const last = this.points.at(-1);
    const k = this.current();
    if (!last || !k || !this.pointer) return;
    const at = this.placement(this.pointer);
    const length = dist(last, at);
    if (!(length > 0)) return;
    // the wall's outline as the copy will lie: its faces either side of the line it runs along
    const n = { x: -(at.y - last.y) / length, y: (at.x - last.x) / length };
    const side = (p: Pt, f: number): Pt => ({ x: p.x + n.x * f, y: p.y + n.y * f });
    const [right, left] = k.faces;
    withPreview(g, () => {
      strokeScreen(g, [side(last, right), side(at, right), side(at, left), side(last, left)], true);
      strokeScreen(g, [last, at], false);
    });
  }

  /** The wall a new one copies: the one chosen, or one of its style and size since the id can change as walls join; else the first. */
  private current(): WallTemplate | null {
    const kinds = this.kinds();
    const was = this.chosen;
    const kind =
      kinds.find((k) => k.id === this.template) ??
      // a wall type made at another height since, or a copied wall whose id changed as walls joined
      kinds.find((k) => was && wallSourceOf(k.id) !== undefined && wallSourceOf(was.id) !== undefined && k.style === was.style) ??
      kinds.find((k) => was && k.style === was.style && Math.abs(k.thickness - was.thickness) < 0.01 && Math.abs(k.height - was.height) < 0.01) ??
      kinds[0] ??
      null;
    this.chosen = kind;
    return kind;
  }

  private cursorPoint(p: PointerInfo): Pt {
    const last = this.points.at(-1);
    return last && p.shift ? snapAngle(last, p.pos, ANGLE_STEP_DEG) : p.pos;
  }

  private tolerance(): number {
    return 2 / this.env.view.scale;
  }

  /** The wall already drawn, within `near` of `at`, that a corner there joins: not one of this run's, which join by its corners. */
  private joinAt(layerId: string, at: Pt, near: number): WallJoin | null {
    const join = store.session?.wallJoinAt(layerId, at, near) ?? null;
    return join && !this.walls.includes(join.id) ? join : null;
  }

  private reset(): void {
    this.points = [];
    this.walls = [];
    this.startJoin = null;
  }
}

/** A wall kind as Preferences and the hint name it: its style, thickness and height. */
export function wallLabel(k: WallTemplate, units: string | undefined): string {
  return `${k.style ?? "Unstyled"} · ${formatLength(k.thickness, units)} thick · ${formatLength(k.height, units)} high`;
}
