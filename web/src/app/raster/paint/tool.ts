// The Paint tool: Photoshop's painting tools on the selected picture's pixels. Its modes are in
// modes.ts; this file turns the pointer into calls on a mode (mode.ts), shows the change while it is
// made (live.ts) and saves it as one undo step on release. The Eyedropper lives here too, since it
// only picks a colour. Each mode's settings are remembered in this browser.

import type { BBox, ObjectInfo, Pt } from "@rodeo.build/vwx";
import { setSelection } from "../../commands.ts";
import { toast } from "../../toast.ts";
import { store } from "../../state.ts";
import { BaseTool, ALT_KEY, type Painter, type PointerInfo, type ToolModes, type ToolSetting, type ToolSettingValue } from "../../tools.ts";
import { background, foreground, setBackground, setForeground } from "../colors.ts";
import { blendPixel } from "@rodeo.build/raster/blend";
import { endLive, showLive } from "../live.ts";
import { layerPropsOf } from "../layerProps.ts";
import { commitRaster, imageBox, layerImages, readRaster, targetImage, toPixel } from "../pixels.ts";
import { maskFor } from "@rodeo.build/raster/selection";
import { quickMaskColour, quickMaskPicture, quickMaskRaster, quickMaskStrokeEnd, quickMaskTouched } from "../quickMask.ts";
import { cloneRaster, newRaster, type Raster, type Rgb } from "@rodeo.build/raster/types";
import { PAINT_MODES } from "./modes.ts";
import type { OptValue, PaintMode, StrokeCtx } from "./mode.ts";
import { historyOf, rememberHistory } from "./history.ts";
import { constrain45, dabAll, spacingPx, walkLine } from "./stroke.ts";

/** A mode as the tool lists it: the painting modes, and the Eyedropper. */
interface ToolMode {
  readonly id: string;
  readonly label: string;
  readonly key?: string;
  readonly kind?: PaintMode["kind"];
  readonly settings: readonly ToolSetting[];
}

/** The Eyedropper: it picks a colour and makes no stroke. */
const PICKER: ToolMode = {
  id: "eyedropper",
  label: "Eyedropper Tool",
  key: "I",
  settings: [
    {
      kind: "choice",
      id: "sample",
      label: "Sample Size",
      value: "point",
      options: [
        { id: "point", label: "Point Sample" },
        { id: "avg3", label: "3 by 3 Average" },
        { id: "avg5", label: "5 by 5 Average" },
      ],
    },
    {
      kind: "choice",
      id: "layers",
      label: "Sample",
      value: "current",
      options: [
        { id: "current", label: "Current Layer" },
        { id: "all", label: "All Layers" },
      ],
    },
  ],
};

const MODES: readonly ToolMode[] = [...PAINT_MODES, PICKER];

/** Words the hint shows for a mode that needs them (its gesture is otherwise the mode's kind). */
const HINTS: Record<string, string> = {
  clone: `${ALT_KEY}-click sets the source`,
  heal: `${ALT_KEY}-click sets the source`,
};

/** One thing that happened to a gesture: the pointer moved, or the button came up. */
type GestureEvent = { readonly kind: "move" | "up"; readonly p: PointerInfo };

/** A picture's box and size in pixels, as a gesture needs them to map the drawing onto it. */
interface Geo {
  readonly box: BBox;
  readonly w: number;
  readonly h: number;
}

/** One press-to-release gesture on one picture. */
interface Stroke {
  readonly id: string;
  readonly obj: ObjectInfo;
  readonly mode: PaintMode;
  readonly press: PointerInfo;
  /** the events that came before the picture was read, replayed in order */
  readonly queue: GestureEvent[];
  ctx?: StrokeCtx;
  geo?: Geo;
  dead: boolean;
  /** the pixel the gesture started at (a Shift line starts elsewhere) */
  from: Pt;
  /** the pixel last dabbed to (stroke) */
  last: Pt;
  /** pixels from `last` to the next dab */
  ahead: number;
  /** the spacing between dabs, in pixels */
  step: number;
  /** where a drag ends, in pixels */
  end: Pt;
  /** the animation frame that will draw the live change, or null */
  frame: number | null;
  /** Quick Mask is on: the stroke paints the mask (quickMask.ts), not the picture */
  qm: boolean;
}

/** True when drawing point `p` lies inside `box`. */
function inside(box: BBox, p: Pt): boolean {
  return p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1;
}

/** The picture on top among the active layer's whose box holds `p`, or null. */
function topmostAt(p: Pt): ObjectInfo | null {
  return [...layerImages()].reverse().find((o) => inside(imageBox(o), p)) ?? null;
}

/** The key a mode's setting is stored under in localStorage. */
function storageKey(modeId: string): string {
  return `openvwx.paint.${modeId}`;
}

/** A setting's value as its row allows it, or undefined when it does not fit. */
function clean(s: ToolSetting, v: unknown): OptValue | undefined {
  switch (s.kind) {
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? Math.min(s.max, Math.max(s.min, v)) : undefined;
    case "toggle":
      return typeof v === "boolean" ? v : undefined;
    case "choice":
      return typeof v === "string" && s.options.some((o) => o.id === v) ? v : undefined;
    case "color":
      return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined;
    case "action":
      return undefined;
  }
}

/** A setting row with its current value. */
function withValue(s: ToolSetting, v: OptValue | undefined): ToolSetting {
  if (v === undefined || s.kind === "action") return s;
  switch (s.kind) {
    case "number":
      return typeof v === "number" ? { ...s, value: v } : s;
    case "toggle":
      return typeof v === "boolean" ? { ...s, value: v } : s;
    case "choice":
      return typeof v === "string" ? { ...s, value: v } : s;
    case "color":
      return typeof v === "string" ? { ...s, value: v } : s;
  }
}

/** The size a Photoshop bracket key steps to: finer under 10, then 5, 10, 25 and 50 (up or down). */
function sizeStep(size: number, dir: 1 | -1): number {
  const step = (v: number): number => (v < 10 ? 1 : v < 100 ? 5 : v < 200 ? 10 : v < 500 ? 25 : 50);
  return dir > 0 ? size + step(size) : size - step(size - 1);
}

/** A number the tool reads from a settings record. */
function numOf(o: Readonly<Record<string, OptValue>>, id: string, fallback: number): number {
  const v = o[id];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

/** A stroke mode's tip diameter in pixels: its own when it has one, else its Size. */
function tipOf(m: { readonly id: string }, o: Readonly<Record<string, OptValue>>): number {
  const pm = PAINT_MODES.find((x) => x.id === m.id);
  return pm?.tipSize?.(o) ?? numOf(o, "size", 1);
}

/** Strokes a path twice, a dark line 1 px outside a light one, so it shows on any picture. */
function twoTone(ctx: CanvasRenderingContext2D, path: (off: number) => void): void {
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
  ctx.beginPath();
  path(1);
  ctx.stroke();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
  ctx.beginPath();
  path(0);
  ctx.stroke();
}

/** Photoshop's painting tools on the target picture. */
export class PaintTool extends BaseTool {
  readonly id = "paint";
  readonly cursor = "crosshair";

  private modeId = "brush";
  private stroke: Stroke | null = null;
  private committing: Promise<boolean> | null = null;
  private pointer: PointerInfo | null = null;
  /** where the last stroke ended, as a drawing point on its picture (a Shift-click starts there) */
  private lastEnd: { readonly id: string; readonly raw: Pt } | null = null;
  private readonly values = new Map<string, Record<string, OptValue>>();
  private readonly memories = new Map<string, Record<string, unknown>>();
  /** each picture's size in pixels, read when the tool meets it */
  private readonly sizes = new Map<string, { readonly w: number; readonly h: number }>();
  private readonly reading = new Set<string>();

  modes(): ToolModes {
    // no keys here: a look picks the modes by its own letters (Photoshop's B, E, G …), and Rodeo's keep theirs
    return { label: "Tool", options: MODES.map((m) => ({ id: m.id, label: m.label })), active: this.modeId };
  }

  setMode(id: string): void {
    if (!MODES.some((m) => m.id === id)) return;
    this.modeId = id;
    this.prefetch();
  }

  toolOptions(): readonly ToolSetting[] {
    const m = this.mode();
    const o = this.optsOf(m);
    return m.settings.map((s) => ({ ...(s.kind === "action" ? s : withValue(s, o[s.id])), sense: "Bitmap" }));
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    this.set(this.mode(), id, value);
  }

  hint(): string {
    const m = this.mode();
    if (m.id === "eyedropper") return `${PICKER.label} · Click to pick the foreground · ${ALT_KEY}-click for the background`;
    const act = m.kind === "drag" ? "Drag to draw" : m.kind === "click" ? "Click" : "Drag to paint";
    return `${m.label} · ${HINTS[m.id] ?? act}${m.settings.some((s) => s.id === "size") ? " · [ ] size" : ""}`;
  }

  down(p: PointerInfo): void {
    this.pointer = p;
    if (this.stroke) return;
    if (this.modeId === "eyedropper") {
      void this.pick(p);
      return;
    }
    const mode = PAINT_MODES.find((m) => m.id === this.modeId);
    if (!mode) return;
    const obj = this.targetFor(p);
    if (!obj) {
      toast("Select an image to paint on.", "info");
      return;
    }
    const s: Stroke = {
      id: obj.id,
      obj,
      mode,
      press: p,
      queue: [],
      dead: false,
      from: { x: 0, y: 0 },
      last: { x: 0, y: 0 },
      ahead: 0,
      step: 1,
      end: { x: 0, y: 0 },
      frame: null,
      qm: false,
    };
    this.stroke = s;
    void this.start(s);
  }

  move(p: PointerInfo): void {
    this.pointer = p;
    const s = this.stroke;
    if (s) this.feed(s, { kind: "move", p });
    else this.prefetch();
    this.env.requestDraw();
  }

  up(p: PointerInfo): void {
    this.pointer = p;
    const s = this.stroke;
    if (s) this.feed(s, { kind: "up", p });
    this.env.requestDraw();
  }

  cancel(): void {
    const s = this.stroke;
    if (!s) return;
    this.stroke = null;
    s.dead = true;
    if (s.frame !== null) cancelAnimationFrame(s.frame);
    if (s.qm && s.ctx) {
      // Quick Mask: the mask goes back to how the stroke found it
      quickMaskStrokeEnd(s.ctx.before);
      this.env.requestDraw();
    } else endLive(s.id, true);
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === "Escape") {
      if (!this.stroke) return false;
      this.cancel();
      return true;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const m = this.mode();
    const has = (id: string): boolean => m.settings.some((s) => s.id === id);
    const o = this.optsOf(m);
    if (e.key === "[" || e.key === "]") {
      if (!has("size")) return false;
      this.set(m, "size", sizeStep(numOf(o, "size", 1), e.key === "]" ? 1 : -1));
      return true;
    }
    if (e.key === "{" || e.key === "}") {
      if (!has("hardness")) return false;
      this.set(m, "hardness", numOf(o, "hardness", 0) + (e.key === "}" ? 25 : -25));
      return true;
    }
    if (/^[0-9]$/.test(e.key)) {
      if (!has("opacity")) return false;
      this.set(m, "opacity", e.key === "0" ? 100 : Number(e.key) * 10);
      return true;
    }
    return false;
  }

  overlay(g: Painter): void {
    const p = this.pointer;
    if (!p) return;
    const { ctx } = g;
    const at = g.toScreen(p.raw);
    ctx.save();
    const s = this.stroke;
    if (s && s.mode.kind === "drag" && s.geo) {
      const from = g.toScreen(s.press.raw);
      twoTone(ctx, (off) => {
        ctx.moveTo(from.x + off, from.y + off);
        ctx.lineTo(at.x + off, at.y + off);
      });
    }
    const m = this.mode();
    const obj = targetImage();
    const size = obj ? this.sizes.get(obj.id) : undefined;
    let diameter = 0;
    if (obj && size && m.kind === "stroke") {
      const box = imageBox(obj);
      const drawingPerPixel = (box.x1 - box.x0) / size.w;
      diameter = tipOf(m, this.optsOf(m)) * drawingPerPixel * g.scale;
    }
    if (diameter < 4) {
      twoTone(ctx, (off) => {
        ctx.moveTo(at.x - 4 + off, at.y + off);
        ctx.lineTo(at.x + 4 + off, at.y + off);
        ctx.moveTo(at.x + off, at.y - 4 + off);
        ctx.lineTo(at.x + off, at.y + 4 + off);
      });
    } else {
      twoTone(ctx, (off) => {
        ctx.moveTo(at.x + diameter / 2 + off, at.y);
        ctx.arc(at.x, at.y, diameter / 2 + off, 0, Math.PI * 2);
      });
    }
    ctx.restore();
  }

  /** The mode the tool is set to (the Eyedropper included). */
  private mode(): ToolMode {
    return MODES.find((m) => m.id === this.modeId) ?? MODES[0];
  }

  /** A mode's settings' current values, from memory or its defaults. */
  private optsOf(m: ToolMode): Record<string, OptValue> {
    let o = this.values.get(m.id);
    if (!o) {
      o = {};
      for (const s of m.settings) if (s.kind !== "action") o[s.id] = s.value;
      let saved: unknown = null;
      try {
        saved = JSON.parse(localStorage.getItem(storageKey(m.id)) ?? "null");
      } catch {
        // no storage: the defaults
      }
      if (saved && typeof saved === "object") {
        for (const s of m.settings) {
          const v = clean(s, (saved as Record<string, unknown>)[s.id]);
          if (v !== undefined) o[s.id] = v;
        }
      }
      this.values.set(m.id, o);
    }
    return o;
  }

  /** Sets one of a mode's settings, remembered for next time. */
  private set(m: ToolMode, id: string, value: ToolSettingValue): boolean {
    const s = m.settings.find((x) => x.id === id);
    if (!s || s.kind === "action") return false;
    const v = clean(s, value);
    if (v === undefined) return false;
    const o = this.optsOf(m);
    o[id] = v;
    try {
      localStorage.setItem(storageKey(m.id), JSON.stringify(o));
    } catch {
      // kept for this session only
    }
    return true;
  }

  /** The memory a mode keeps while the tool lives. */
  private memoryOf(id: string): Record<string, unknown> {
    let m = this.memories.get(id);
    if (!m) {
      m = {};
      this.memories.set(id, m);
    }
    return m;
  }

  /** The picture a press paints on: the target, else the picture under the press (which then becomes the target). */
  private targetFor(p: PointerInfo): ObjectInfo | null {
    const t = targetImage();
    if (t) return t;
    const hit = topmostAt(p.raw);
    if (hit) setSelection([hit.id]);
    return hit;
  }

  /** Reads the target's size once, so the tip outline can be drawn. */
  private prefetch(): void {
    const t = targetImage();
    if (!t || this.sizes.has(t.id) || this.reading.has(t.id)) return;
    this.reading.add(t.id);
    readRaster(t).then(
      (r) => {
        this.sizes.set(t.id, { w: r.width, h: r.height });
        this.reading.delete(t.id);
        this.env.requestDraw();
      },
      () => this.reading.delete(t.id),
    );
  }

  /** Starts a gesture: reads the picture, begins the mode, dabs or clicks at the press, then replays what came meanwhile. */
  private async start(s: Stroke): Promise<void> {
    if (this.committing) await this.committing;
    let raster: Raster;
    try {
      raster = await readRaster(s.obj);
    } catch {
      if (this.stroke === s) this.stroke = null;
      toast("Its picture could not be read.", "error");
      return;
    }
    if (s.dead) return;
    // Quick Mask on: the stroke paints its mask instead of the picture (quickMask.ts)
    const onMask = quickMaskRaster();
    if (onMask) {
      if (quickMaskPicture() !== s.id || onMask.width !== raster.width || onMask.height !== raster.height) {
        toast("Quick Mask is on another picture: turn it off first.", "info");
        this.drop(s);
        return;
      }
      s.qm = true;
      raster = onMask;
    }
    const { width: w, height: h } = raster;
    if (!s.qm) rememberHistory(s.id, raster);
    this.sizes.set(s.id, { w, h });
    const box = imageBox(s.obj);
    const hist = s.qm ? null : historyOf(s.id);
    const opts = { ...this.optsOf(s.mode) };
    const ctx: StrokeCtx = {
      raster,
      before: cloneRaster(raster),
      history: hist && hist.width === w && hist.height === h ? hist : null,
      mask: s.qm ? null : maskFor(box, w, h),
      fg: quickMaskColour(foreground()),
      bg: quickMaskColour(background()),
      opts,
      alt: s.press.alt,
      shift: s.press.shift,
      dirty: null,
      state: {},
      memory: this.memoryOf(s.mode.id),
    };
    s.ctx = ctx;
    s.geo = { box, w, h };
    const at = toPixel(box, w, h, s.press.raw);
    s.from = at;
    s.last = at;
    // Shift-press: the line runs from where the last stroke ended (stroke modes only)
    const shiftFrom = s.mode.kind === "stroke" && s.press.shift && this.lastEnd?.id === s.id ? toPixel(box, w, h, this.lastEnd.raw) : null;
    const begin = shiftFrom ?? at;
    const refused = s.mode.begin?.(ctx, begin.x, begin.y);
    if (typeof refused === "string") {
      if (refused) toast(refused, "info");
      this.drop(s);
      return;
    }
    if (s.mode.kind === "stroke") {
      s.step = spacingPx(tipOf(s.mode, opts), numOf(opts, "spacing", 25));
      const from = shiftFrom ?? at;
      // the press's dab and the move's dabs go to the mode in one call (dabAll)
      const dabs: number[] = [from.x, from.y];
      s.ahead = walkLine(from.x, from.y, at.x, at.y, s.step, s.step, (x, y) => dabs.push(x, y));
      dabAll(s.mode, ctx, dabs);
    } else if (s.mode.kind === "click") {
      s.mode.click?.(ctx, at.x, at.y);
    }
    this.schedule(s);
    for (const ev of s.queue.splice(0)) this.feed(s, ev);
  }

  /** Hands an event to its gesture, or keeps it until the picture is read. */
  private feed(s: Stroke, ev: GestureEvent): void {
    if (s.dead) return;
    if (!s.ctx || !s.geo) {
      s.queue.push(ev);
      return;
    }
    if (ev.kind === "move") this.moved(s, ev.p);
    else this.released(s, ev.p);
  }

  private moved(s: Stroke, p: PointerInfo): void {
    const { ctx, geo } = s;
    if (!ctx || !geo) return;
    const mode = s.mode;
    const q = toPixel(geo.box, geo.w, geo.h, p.raw);
    if (mode.kind === "stroke") {
      const dabs: number[] = [];
      s.ahead = walkLine(s.last.x, s.last.y, q.x, q.y, s.ahead, s.step, (x, y) => dabs.push(x, y));
      dabAll(mode, ctx, dabs);
      s.last = q;
    } else if (mode.kind === "drag") {
      s.end = p.shift ? constrain45(s.from.x, s.from.y, q.x, q.y) : q;
      this.redraw(s, false);
    }
    this.schedule(s);
  }

  /** A drag mode draws again from the picture as it was at the start (the tool keeps it). */
  private redraw(s: Stroke, done: boolean): void {
    const ctx = s.ctx;
    if (!ctx) return;
    ctx.raster.data.set(ctx.before.data);
    s.mode.drag?.(ctx, s.from.x, s.from.y, s.end.x, s.end.y, done);
  }

  private released(s: Stroke, p: PointerInfo): void {
    const { ctx, geo } = s;
    if (!ctx || !geo) return;
    const mode = s.mode;
    if (mode.kind === "drag") {
      const q = toPixel(geo.box, geo.w, geo.h, p.raw);
      s.end = p.shift ? constrain45(s.from.x, s.from.y, q.x, q.y) : q;
      this.redraw(s, true);
    }
    mode.end?.(ctx);
    s.dead = true;
    if (this.stroke === s) this.stroke = null;
    if (s.frame !== null) cancelAnimationFrame(s.frame);
    if (mode.kind === "stroke") this.lastEnd = { id: s.id, raw: p.raw };
    if (s.qm) {
      // Quick Mask: the mask is settled and shown; nothing is saved to the picture
      quickMaskStrokeEnd(null);
      this.env.requestDraw();
      return;
    }
    if (ctx.dirty) {
      showLive(s.id, ctx.raster, ctx.dirty);
      this.committing = commitRaster(s.id, ctx.raster, mode.label).catch(() => false);
    } else {
      endLive(s.id, true);
    }
  }

  /** Ends a gesture that changed nothing (its mode refused it). */
  private drop(s: Stroke): void {
    s.dead = true;
    if (this.stroke === s) this.stroke = null;
    if (s.ctx?.dirty) endLive(s.id, true);
  }

  /** Shows the live change at most once per animation frame. */
  private schedule(s: Stroke): void {
    if (s.frame !== null || !s.ctx?.dirty) return;
    s.frame = requestAnimationFrame(() => {
      s.frame = null;
      const ctx = s.ctx;
      if (s.dead || !ctx?.dirty) return;
      if (s.qm) {
        quickMaskTouched();
        this.env.requestDraw();
        return;
      }
      showLive(s.id, ctx.raster, ctx.dirty);
    });
  }

  /** The Eyedropper: sets the foreground (or, with Alt, the background) to the colour under the pointer. No undo step. */
  private async pick(p: PointerInfo): Promise<void> {
    const o = this.optsOf(PICKER);
    const n = o.sample === "avg5" ? 5 : o.sample === "avg3" ? 3 : 1;
    const ref = targetImage() ?? topmostAt(p.raw);
    if (!ref) return;
    const all = o.layers === "all";
    const refRaster = await readRaster(ref).catch(() => null);
    if (!refRaster) return;
    const unit = (imageBox(ref).x1 - imageBox(ref).x0) / refRaster.width;
    const sources = all ? layerImages() : [ref];
    const cache = new Map<string, Raster>();
    const doc = store.session?.doc;
    const offs = n === 1 ? [0] : n === 3 ? [-1, 0, 1] : [-2, -1, 0, 1, 2];
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let count = 0;
    for (const dy of offs) {
      for (const dx of offs) {
        const q = { x: p.raw.x + dx * unit, y: p.raw.y + dy * unit };
        // the sources composited over each other at q, bottom first
        const acc = newRaster(1, 1);
        for (const obj of sources) {
          const box = imageBox(obj);
          if (!inside(box, q)) continue;
          let r = cache.get(obj.id);
          if (!r) {
            const got = await readRaster(obj).catch(() => null);
            if (!got) continue;
            r = got;
            cache.set(obj.id, r);
          }
          const px = toPixel(box, r.width, r.height, q);
          const x = Math.floor(px.x);
          const y = Math.floor(px.y);
          if (x < 0 || y < 0 || x >= r.width || y >= r.height) continue;
          const i = (y * r.width + x) * 4;
          const props = all && doc ? layerPropsOf(doc, obj, NaN) : null;
          const opacity = props ? props.opacity / 100 : 1;
          blendPixel(acc.data, 0, r.data[i], r.data[i + 1], r.data[i + 2], (r.data[i + 3] / 255) * opacity, props?.blend ?? "normal");
        }
        if (acc.data[3] > 0) {
          sr += acc.data[0];
          sg += acc.data[1];
          sb += acc.data[2];
          count++;
        }
      }
    }
    if (count === 0) return;
    const c: Rgb = { r: Math.round(sr / count), g: Math.round(sg / count), b: Math.round(sb / count) };
    if (p.alt) setBackground(c);
    else setForeground(c);
  }
}
