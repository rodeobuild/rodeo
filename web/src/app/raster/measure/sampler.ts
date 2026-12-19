// Photoshop's Color Sampler Tool (key I, Eyedropper group): a click on the picture places a colour
// sampler, a crosshair in a circle numbered 1, 2, 3 …, up to 10. A sampler is dragged to move it;
// Option-click (or dragging it off the picture) deletes it. The samplers are saved with the drawing
// (samplerData.ts) and drawn over whatever tool is chosen, as Photoshop shows them.

import type { Pt } from "@rodeo.build/vwx";
import { registerOverlay } from "../../ext.ts";
import { attempt } from "../../commands.ts";
import { toast } from "../../toast.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolSetting, type ToolSettingValue } from "../../tools.ts";
import { canvasObject, coveringImages, loadSampleOptions, sampleOptions, samplersOn, saveSampleOptions, writeSamplers } from "./samplerData.ts";
import { SAMPLE_SIZES } from "@rodeo.build/raster/measure/samplerMath";

/** Photoshop's limit on colour samplers in one picture. */
export const MAX_SAMPLERS = 10;

/** How close (CSS px) a press must be to a sampler's marker to take it. */
const HIT_PX = 9;

/** A sampler being dragged: its number (index) and where its marker is now (drawing points). */
interface Drag {
  readonly index: number;
  at: Pt;
  moved: boolean;
}

/** The sampler being dragged, or null. Shared with the overlay, which draws it where it is now. */
let drag: Drag | null = null;

/** The saved samplers' drawing points on the canvas picture (none when there is no picture). */
function current(): Pt[] {
  return samplersOn(canvasObject());
}

/** The sampler whose marker sits under screen point `screen`, or -1. */
function markerAt(screen: Pt, toScreen: (p: Pt) => Pt): number {
  const list = current();
  for (let i = 0; i < list.length; i++) {
    const s = toScreen(list[i]);
    if (Math.hypot(s.x - screen.x, s.y - screen.y) <= HIT_PX) return i;
  }
  return -1;
}

/** Whether drawing point `p` is on the canvas picture (a sampler dropped off it is deleted). */
function onCanvas(p: Pt): boolean {
  const canvas = canvasObject();
  if (!canvas) return false;
  return coveringImages(p).some((o) => o.id === canvas.id);
}

/** Draws the samplers over the drawing: a crosshair in a circle, numbered beside it. */
function drawSamplers(g: Painter): void {
  const list = current();
  if (!list.length) return;
  const { ctx } = g;
  ctx.save();
  ctx.font = "bold 11px Helvetica, Arial, sans-serif";
  ctx.textBaseline = "middle";
  list.forEach((world, i) => {
    const at = drag && drag.index === i ? drag.at : world;
    const s = g.toScreen(at);
    const ring = 6;
    const arm = 10;
    // a dark line with a light one beside it, so the marker shows on any picture
    for (const [color, off] of [
      ["rgba(255, 255, 255, 0.95)", 0],
      ["rgba(0, 0, 0, 0.9)", 1],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = off === 0 ? 2.2 : 1;
      ctx.beginPath();
      ctx.arc(s.x + off * 0.5, s.y + off * 0.5, ring, 0, Math.PI * 2);
      ctx.moveTo(s.x - arm, s.y);
      ctx.lineTo(s.x - ring, s.y);
      ctx.moveTo(s.x + ring, s.y);
      ctx.lineTo(s.x + arm, s.y);
      ctx.moveTo(s.x, s.y - arm);
      ctx.lineTo(s.x, s.y - ring);
      ctx.moveTo(s.x, s.y + ring);
      ctx.lineTo(s.x, s.y + arm);
      ctx.stroke();
    }
    const label = String(i + 1);
    const lx = s.x + 9;
    const ly = s.y - 9;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
    ctx.strokeText(label, lx, ly);
    ctx.fillStyle = "rgba(0, 0, 0, 0.95)";
    ctx.fillText(label, lx, ly);
  });
  ctx.restore();
}

registerOverlay(drawSamplers);

/** Photoshop's Color Sampler Tool. */
export class ColorSamplerTool extends BaseTool {
  readonly id = "pxsample";
  readonly cursor = "crosshair";

  constructor(env: ConstructorParameters<typeof BaseTool>[0]) {
    super(env);
    loadSampleOptions();
  }

  hint(): string {
    return "Color Sampler Tool · Click to place a sampler · Drag a sampler to move it · Option-click to delete it";
  }

  toolOptions(): readonly ToolSetting[] {
    return [
      {
        kind: "choice",
        id: "size",
        label: "Sample Size",
        value: sampleOptions.size,
        options: SAMPLE_SIZES.map((s) => ({ id: s.id, label: s.label })),
        sense: "Bitmap",
      },
      {
        kind: "choice",
        id: "layers",
        label: "Sample",
        value: sampleOptions.layers,
        options: [
          { id: "current", label: "Current Layer" },
          { id: "all", label: "All Layers" },
        ],
        sense: "Bitmap",
      },
      { kind: "action", id: "clear", label: "Clear All", sense: "Bitmap" },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "size" && typeof value === "string" && SAMPLE_SIZES.some((s) => s.id === value)) {
      sampleOptions.size = value;
      saveSampleOptions();
    } else if (id === "layers" && (value === "current" || value === "all")) {
      sampleOptions.layers = value;
      saveSampleOptions();
    } else if (id === "clear") {
      this.clearAll();
    }
    this.env.requestDraw();
  }

  down(p: PointerInfo): void {
    const canvas = canvasObject();
    if (!canvas) {
      toast("Open a picture to place a color sampler on.", "info");
      return;
    }
    const i = markerAt(p.screen, (q) => this.env.view.toScreen(q));
    if (i >= 0) {
      if (p.alt) {
        this.remove(i);
        return;
      }
      drag = { index: i, at: current()[i], moved: false };
      this.env.requestDraw();
      return;
    }
    if (p.alt) return;
    this.place(p.raw);
  }

  move(p: PointerInfo): void {
    if (!drag) return;
    drag.at = p.raw;
    drag.moved = true;
    this.env.requestDraw();
  }

  up(p: PointerInfo): void {
    const d = drag;
    drag = null;
    if (!d) return;
    if (!onCanvas(p.raw)) {
      this.remove(d.index);
      return;
    }
    if (d.moved) this.moveTo(d.index, p.raw);
    this.env.requestDraw();
  }

  cancel(): void {
    drag = null;
    this.env.requestDraw();
  }

  /** Places a sampler at drawing point `at`, one undo step; refused past the limit. */
  private place(at: Pt): void {
    if (!onCanvas(at)) {
      toast("A color sampler goes on the picture.", "info");
      return;
    }
    const list = current();
    if (list.length >= MAX_SAMPLERS) {
      toast(`A picture can have up to ${MAX_SAMPLERS} color samplers. Delete one to place another.`, "info");
      return;
    }
    this.save([...list, at], "Color Sampler");
  }

  /** Deletes sampler `index`, one undo step. */
  private remove(index: number): void {
    const list = current();
    if (index < 0 || index >= list.length) return;
    this.save(list.filter((_, i) => i !== index), "Delete Color Sampler");
  }

  /** Moves sampler `index` to `at`, one undo step. */
  private moveTo(index: number, at: Pt): void {
    const list = current().map((p, i) => (i === index ? at : p));
    this.save(list, "Move Color Sampler");
  }

  /** Clears every sampler, one undo step. */
  private clearAll(): void {
    if (!current().length) return;
    this.save([], "Clear All Samplers");
  }

  /** Writes the list to the canvas picture as one named undo step. */
  private save(list: readonly Pt[], label: string): void {
    const canvas = canvasObject();
    if (!canvas) return;
    attempt(label, (s) => writeSamplers(s, canvas.id, list));
    this.env.requestDraw();
  }
}
