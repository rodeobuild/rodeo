// Photoshop's Count Tool (key I, Eyedropper group): a click adds a count mark, a dot with its number
// beside it in the current count group's colour; the numbers run 1, 2, 3 … per group. A mark is dragged
// to move it; Option-click removes it and the rest renumber. The groups and marks are saved with the
// drawing (countData.ts) and drawn over whatever tool is chosen, as Photoshop shows them.

import type { Pt } from "@rodeo.build/vwx";
import { registerOverlay } from "../../ext.ts";
import { attempt } from "../../commands.ts";
import { store } from "../../state.ts";
import { toast } from "../../toast.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolSetting, type ToolSettingValue } from "../../tools.ts";
import { canvasObject, coveringImages } from "./samplerData.ts";
import { countSizes, countsOn, loadCountSizes, saveCountSizes, writeCounts } from "./countData.ts";
import { addMark, clearGroup, colorForGroup, countOf, moveMark, nameForGroup, numberOf, removeMark, type CountGroup, type CountMark } from "@rodeo.build/raster/measure/countMath";

/** A mark being dragged: its index and where it is now (drawing points). */
interface Drag {
  readonly index: number;
  at: Pt;
  moved: boolean;
}

/** The mark being dragged, or null. Shared with the overlay, which draws it where it is now. */
let drag: Drag | null = null;

/** The count group the tool adds marks to, by its index. */
let activeGroup = 0;

// The Mode bar shows the active group's total, so it redraws whenever the drawing changes while this tool is up:
// an edit, an undo or a redo (a change made through the bar itself emits "modes" too).
store.on(["session"], () => {
  if (store.tool === "pxcount") store.emit("modes");
});

/** A mark's marker radius in CSS px for a Marker Size. */
function radiusOf(size: number): number {
  return 2 + size;
}

/** Whether drawing point `p` is on the canvas picture (a mark is kept on it). */
function onCanvas(p: Pt): boolean {
  const canvas = canvasObject();
  if (!canvas) return false;
  return coveringImages(p).some((o) => o.id === canvas.id);
}

/** Draws the marks of the groups that are shown: a dot in the group's colour with its number beside it. */
function drawCounts(g: Painter): void {
  const { groups, marks } = countsOn(canvasObject());
  if (!marks.length) return;
  const { ctx } = g;
  ctx.save();
  ctx.font = `bold ${countSizes.label}px Helvetica, Arial, sans-serif`;
  ctx.textBaseline = "middle";
  marks.forEach((m, i) => {
    const group = groups[m.group];
    if (!group || !group.shown) return;
    const at = drag && drag.index === i ? drag.at : m;
    const s = g.toScreen(at);
    const r = radiusOf(countSizes.marker);
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fillStyle = group.color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
    ctx.stroke();
    const label = String(numberOf(marks, i));
    const lx = s.x + r + 2;
    const ly = s.y - r;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
    ctx.strokeText(label, lx, ly);
    ctx.fillStyle = group.color;
    ctx.fillText(label, lx, ly);
  });
  ctx.restore();
}

registerOverlay(drawCounts);

/** Photoshop's Count Tool. */
export class CountTool extends BaseTool {
  readonly id = "pxcount";
  readonly cursor = "crosshair";

  constructor(env: ConstructorParameters<typeof BaseTool>[0]) {
    super(env);
    loadCountSizes();
  }

  hint(): string {
    return "Count Tool · Click to add a count · Drag a mark to move it · Option-click to delete it";
  }

  toolOptions(): readonly ToolSetting[] {
    const { groups, marks } = countsOn(canvasObject());
    const group = this.groupIndex(groups);
    const cur = groups[group];
    return [
      { kind: "action", id: "total", label: `Count: ${countOf(marks, group)}`, sense: "Bitmap" },
      {
        kind: "choice",
        id: "group",
        label: "Count Group",
        value: String(group),
        options: groups.map((g, i) => ({ id: String(i), label: g.name })),
        sense: "Bitmap",
      },
      { kind: "action", id: "newGroup", label: "New Count Group", sense: "Bitmap" },
      { kind: "toggle", id: "shown", label: "Show", value: cur.shown, sense: "Bitmap" },
      { kind: "action", id: "clear", label: "Clear", sense: "Bitmap" },
      { kind: "color", id: "color", label: "Color", value: cur.color, sense: "Bitmap" },
      { kind: "number", id: "marker", label: "Marker Size", value: countSizes.marker, min: 1, max: 10, sense: "Bitmap" },
      { kind: "number", id: "label", label: "Label Size", value: countSizes.label, min: 8, max: 72, sense: "Bitmap" },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    const canvas = canvasObject();
    const { groups, marks } = countsOn(canvas);
    const group = this.groupIndex(groups);
    if (id === "marker" && typeof value === "number") {
      countSizes.marker = Math.min(10, Math.max(1, Math.round(value)));
      saveCountSizes();
    } else if (id === "label" && typeof value === "number") {
      countSizes.label = Math.min(72, Math.max(8, Math.round(value)));
      saveCountSizes();
    } else if (id === "group" && typeof value === "string" && Number.isInteger(Number(value))) {
      activeGroup = Math.min(groups.length - 1, Math.max(0, Number(value)));
    } else if (!canvas) {
      toast("Open a picture to count on.", "info");
    } else if (id === "newGroup") {
      const index = groups.length;
      activeGroup = index;
      this.save("New Count Group", [...groups, { name: nameForGroup(index), color: colorForGroup(index), shown: true }], marks);
    } else if (id === "shown" && typeof value === "boolean") {
      this.save(value ? "Show Count Group" : "Hide Count Group", groups.map((g, i) => (i === group ? { ...g, shown: value } : g)), marks);
    } else if (id === "clear") {
      if (countOf(marks, group)) this.save("Clear Count", groups, clearGroup(marks, group));
    } else if (id === "color" && typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) {
      this.save("Count Group Color", groups.map((g, i) => (i === group ? { ...g, color: value } : g)), marks);
    }
    // the bar shows the active group's total and colour, so it redraws with each change
    store.emit("modes");
    this.env.requestDraw();
  }

  down(p: PointerInfo): void {
    const canvas = canvasObject();
    if (!canvas) {
      toast("Open a picture to count on.", "info");
      return;
    }
    const { groups, marks } = countsOn(canvas);
    const i = this.markAt(p.screen, marks, groups);
    if (i >= 0) {
      if (p.alt) {
        this.save("Delete Count", groups, removeMark(marks, i));
        return;
      }
      drag = { index: i, at: marks[i], moved: false };
      this.env.requestDraw();
      return;
    }
    if (p.alt) return;
    if (!onCanvas(p.raw)) {
      toast("A count goes on the picture.", "info");
      return;
    }
    this.save("Count", groups, addMark(marks, this.groupIndex(groups), p.raw));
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
    if (d.moved && onCanvas(p.raw)) {
      const { groups, marks } = countsOn(canvasObject());
      this.save("Move Count", groups, moveMark(marks, d.index, p.raw));
    }
    this.env.requestDraw();
  }

  cancel(): void {
    drag = null;
    this.env.requestDraw();
  }

  /** The active group's index, kept inside the groups the drawing has. */
  private groupIndex(groups: readonly CountGroup[]): number {
    return Math.min(groups.length - 1, Math.max(0, activeGroup));
  }

  /** The index of the shown mark under screen point `screen`, or -1. */
  private markAt(screen: Pt, marks: readonly CountMark[], groups: readonly CountGroup[]): number {
    for (let i = marks.length - 1; i >= 0; i--) {
      const m = marks[i];
      if (!groups[m.group]?.shown) continue;
      const s = this.env.view.toScreen(m);
      if (Math.hypot(s.x - screen.x, s.y - screen.y) <= radiusOf(countSizes.marker) + 3) return i;
    }
    return -1;
  }

  /** Writes the groups and marks to the canvas picture as one named undo step. */
  private save(label: string, groups: readonly CountGroup[], marks: readonly CountMark[]): void {
    const canvas = canvasObject();
    if (!canvas) return;
    attempt(label, (s) => writeCounts(s, canvas.id, groups, marks));
    // the Mode bar shows the group's total and colour, so it redraws with each change
    store.emit("modes");
    this.env.requestDraw();
  }
}
