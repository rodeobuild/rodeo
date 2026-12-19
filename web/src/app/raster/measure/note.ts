// Photoshop's Note Tool (key I, Eyedropper group). A click on the picture places a note, a small
// sticky-note icon, selects it and opens the Notes panel with its text box focused. A click on an
// existing note selects it; dragging a note moves it; Delete or Backspace (with the text box not
// focused) deletes the selected one. The notes are drawn over the picture whatever tool is chosen,
// and are saved with the drawing (noteData.ts) but never printed or exported.

import { appContext, registerOverlay } from "../../ext.ts";
import { showDialog } from "../../menubar.ts";
import { store } from "../../state.ts";
import { toast } from "../../toast.ts";
import { ACCENT } from "../../renderer.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolEnv, type ToolSetting, type ToolSettingValue } from "../../tools.ts";
import { toPixel, toWorld } from "../pixels.ts";
import { canvasGrid, clearAllNotes, clearDrag, dragPosition, authorName, deleteNote, moveNote, noteOptions, notesList, placeNote, selectedNote, selectNote, setDrag } from "./noteData.ts";
import { cssPerPixel, indexOfNote, insidePicture, noteAt, NOTE_ICON_PX, type Note } from "@rodeo.build/raster/measure/noteMath";

/** The Notes panel's palette id, which the options bar's show-or-hide action toggles. */
const PANEL = "psNotes";

/** CSS pixels a press may travel before it is a drag and not a click. */
const DRAG_PX = 3;

/** A press on the picture: on a note (its id and where its corner was), or on empty picture (id null). */
interface Press {
  readonly id: string | null;
  readonly corner: { readonly x: number; readonly y: number };
  readonly start: { readonly x: number; readonly y: number };
  moved: boolean;
}

export class NoteTool extends BaseTool {
  readonly id = "pxnote";
  readonly cursor = "crosshair";
  private press: Press | null = null;

  constructor(env: ToolEnv) {
    super(env);
  }

  hint(): string {
    return "Click to place a note.";
  }

  down(p: PointerInfo): void {
    if (p.button !== 0) return;
    const g = canvasGrid();
    if (!g) {
      if (!store.session) return;
      toast("Notes go on a picture: this drawing has none to put them on.");
      return;
    }
    const at = toPixel(g.box, g.w, g.h, p.raw);
    const list = notesList();
    const perPixel = this.perPixel(g.box, g.w);
    const hit = noteAt(list, at, perPixel);
    if (hit >= 0) {
      const n: Note = list[hit];
      selectNote(n.id);
      this.press = { id: n.id, corner: { x: n.x, y: n.y }, start: at, moved: false };
      return;
    }
    this.press = { id: null, corner: at, start: at, moved: false };
  }

  move(p: PointerInfo): void {
    const press = this.press;
    if (!press || press.id === null) return;
    const g = canvasGrid();
    if (!g) return;
    const at = toPixel(g.box, g.w, g.h, p.raw);
    const dx = at.x - press.start.x;
    const dy = at.y - press.start.y;
    if (!press.moved && Math.hypot(dx, dy) * this.perPixel(g.box, g.w) < DRAG_PX) return;
    press.moved = true;
    setDrag(press.id, press.corner.x + dx, press.corner.y + dy);
  }

  up(p: PointerInfo): void {
    const press = this.press;
    this.press = null;
    clearDrag();
    if (!press) return;
    const g = canvasGrid();
    if (!g) return;
    if (press.id !== null) {
      // a click on a note only selects it; a drag moves it
      if (!press.moved) return;
      const at = toPixel(g.box, g.w, g.h, p.raw);
      moveNote(press.id, { x: press.corner.x + (at.x - press.start.x), y: press.corner.y + (at.y - press.start.y) });
      return;
    }
    // a click on empty picture places a note, if the click is on the picture
    if (!insidePicture(press.start, g.w, g.h)) return;
    appContext()?.palettes.show(PANEL);
    placeNote(press.start);
  }

  cancel(): void {
    this.press = null;
    clearDrag();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key !== "Delete" && e.key !== "Backspace") return false;
    const id = selectedNote();
    if (!id || indexOfNote(notesList(), id) < 0) return false;
    deleteNote(id);
    return true;
  }

  toolOptions(): readonly ToolSetting[] {
    return [
      { kind: "action", id: "author", label: `Author: ${authorName() || "none"}` },
      { kind: "color", id: "color", label: "Color", value: noteOptions.color },
      { kind: "action", id: "clear", label: "Clear All" },
      { kind: "action", id: "panel", label: "Show or Hide Notes Panel" },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "color" && typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)) {
      noteOptions.color = value.toLowerCase();
      store.emit("modes");
      return;
    }
    if (id === "author") void this.askAuthor();
    if (id === "clear") void this.askClear();
    if (id === "panel") appContext()?.palettes.toggle(PANEL);
  }

  /** The Author option: a dialog with a text box, as Photoshop's Author field in the options bar. */
  private async askAuthor(): Promise<void> {
    const input = document.createElement("input");
    input.type = "text";
    input.value = authorName();
    const result = await showDialog<string>({
      title: "Author",
      okLabel: "OK",
      body: [labelled("Author", input)],
      check: () => ({ value: input.value.trim() }),
    });
    if (result === null) return;
    noteOptions.author = result;
    store.emit("modes");
  }

  /** Clear All: asks, then deletes every note as one undo step. */
  private async askClear(): Promise<void> {
    if (notesList().length === 0) return;
    const sure = await showDialog<boolean>({
      title: "Clear All Notes",
      okLabel: "Clear All",
      body: [document.createTextNode("Delete every note on this drawing?")],
      check: () => ({ value: true }),
    });
    if (sure) clearAllNotes();
  }

  /** CSS pixels per canvas pixel at the view's zoom, for a hit test or a drag. */
  private perPixel(box: { x0: number; x1: number }, w: number): number {
    return cssPerPixel(this.env.view.scale, box.x1 - box.x0, w);
  }
}

/** A labelled control for a dialog. */
function labelled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = document.createElement("label");
  label.className = "menu-dialog-field";
  const span = document.createElement("span");
  span.className = "menu-dialog-label";
  span.textContent = text;
  label.append(span, control);
  return label;
}

/** The icon's corner fold, in CSS pixels. */
const FOLD = 5;

/** Draws one note's icon with its top-left corner at screen point (x, y). */
function drawIcon(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, selected: boolean): void {
  const S = NOTE_ICON_PX;
  ctx.save();
  if (selected) {
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 3, y - 3, S + 6, S + 6);
  }
  // the sheet, with its bottom-right corner turned
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + S, y);
  ctx.lineTo(x + S, y + S - FOLD);
  ctx.lineTo(x + S - FOLD, y + S);
  ctx.lineTo(x, y + S);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "#3a3a3a";
  ctx.lineWidth = 1;
  ctx.stroke();
  // the turned corner
  ctx.beginPath();
  ctx.moveTo(x + S - FOLD, y + S);
  ctx.lineTo(x + S - FOLD, y + S - FOLD);
  ctx.lineTo(x + S, y + S - FOLD);
  ctx.closePath();
  ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Draws every note over the picture, at its drag position while it is dragged. */
function drawNotes(p: Painter): void {
  const g = canvasGrid();
  if (!g) return;
  const list = notesList();
  if (list.length === 0) return;
  const selected = selectedNote();
  for (const n of list) {
    const at = dragPosition(n.id) ?? { x: n.x, y: n.y };
    const screen = p.toScreen(toWorld(g.box, g.w, g.h, at.x, at.y));
    drawIcon(p.ctx, screen.x, screen.y, n.color, n.id === selected);
  }
}

registerOverlay(drawNotes);
