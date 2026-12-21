// Freehand tool: press, drag and release to draw a hand-drawn stroke. The pointer
// path is kept as it is dragged (unsnapped), then simplified with Ramer-Douglas-Peucker
// into an open polyline. A stroke whose end comes back to its start closes into a
// polygon. Esc while dragging cancels the stroke. The modes set the smoothing, as
// Vectorworks' Freehand smoothing does: None keeps the simplified corners; Low,
// Medium and High simplify further and draw the vertices as bezier control
// points, so the stroke comes out as a smooth curve.

import { polylineOutline, type Pt, type VertexKind } from "@rodeo.build/vwx";
import { addAndSelect } from "../commands.ts";
import { simplifyPath, SIMPLIFY_PX, strokeShape, type Smoothing } from "@rodeo.build/geom/freehand";
import { ACCENT } from "../renderer.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import { BaseTool, modeForKey, strokeScreen, type Painter, type PointerInfo, type ToolModes } from "../tools.ts";

const SMOOTHING: readonly { readonly id: Smoothing; readonly label: string }[] = [
  { id: "none", label: "No Smoothing" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];
const NO_LAYER = "Make a layer active to draw freehand.";

export { simplifyPath, strokeShape };

export class FreehandTool extends BaseTool {
  readonly id = "freehand";
  readonly cursor = "crosshair";
  /** raw world points of the stroke being drawn; empty between strokes */
  private path: Pt[] = [];
  private smoothing: Smoothing = "none";

  modes(): ToolModes {
    return {
      label: "Smoothing",
      options: SMOOTHING.map((m, i) => ({ ...m, key: String(i + 1) })),
      active: this.smoothing,
    };
  }

  setMode(id: string): void {
    const m = SMOOTHING.find((s) => s.id === id);
    if (m) this.smoothing = m.id;
  }

  hint(): string {
    return this.path.length > 0
      ? "Release to finish the stroke"
      : "Drag to draw a stroke · 1–4 smoothing";
  }

  down(p: PointerInfo): void {
    if (!store.activeLayerId) {
      toast(NO_LAYER, "info");
      return;
    }
    this.path = [p.raw];
  }

  move(p: PointerInfo): void {
    if (this.path.length > 0) this.path.push(p.raw);
  }

  up(p: PointerInfo): void {
    if (this.path.length === 0) return;
    const raw = [...this.path, p.raw];
    this.path = [];
    const shape = strokeShape(raw, this.env.view.scale, this.smoothing);
    if (shape) addAndSelect(shape);
  }

  cancel(): void {
    this.path = [];
  }

  key(e: KeyboardEvent): boolean {
    const mode = this.path.length === 0 ? modeForKey(e, this.modes()) : null;
    if (mode) {
      this.setMode(mode);
      return true;
    }
    if (e.key !== "Escape" || this.path.length === 0) return false;
    this.cancel();
    return true;
  }

  overlay(g: Painter): void {
    if (this.path.length < 2) return;
    const { ctx } = g;
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    const pts = simplifyPath(this.path, SIMPLIFY_PX[this.smoothing] / g.scale);
    const curve = this.smoothing === "none" ? pts : polylineOutline(pts, pts.map((): VertexKind => "bezier"), false);
    strokeScreen(g, curve, false);
    ctx.restore();
  }
}
