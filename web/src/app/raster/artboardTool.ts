// Artboard Tool (Photoshop's, in the Move group, key V). A drag draws an artboard: a white board named
// "Artboard 1", "Artboard 2"… at the canvas's resolution. In Rodeo a board is a layer group holding one
// white picture the size of the board, the group named as the board and marked with a "Photoshop
// Artboard" record (its width and height), so the Layers panel lists it as a group and it saves with
// the drawing. Its name is drawn in grey above its top-left corner; dragging the name moves the whole
// board with its layers; with a board selected, a "+" sits beside each side and a click on one adds a
// board of the same size there, 100 px away. The options bar sets the size (Size presets, W and H),
// makes it portrait or landscape and adds one to the right. Each change is one undo step. The
// geometry is in artboardMath.ts; the canvas in sliceStore.ts.

import { attempt } from "../commands.ts";
import { appContext, registerOverlay } from "../ext.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import { BaseTool, type Painter, type PointerInfo, type MoveDelta, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { isImage, pngOf } from "./pixels.ts";
import { beside, boardAt, boardName, boardSize, BOARD_PRESETS, type BoardRect, type BoardSide, dragBoard, nextBoardNumber, oriented, rightOf, sidePixels } from "@rodeo.build/raster/artboardMath";
import { sliceCanvas, pixelOf, worldOf, type SliceCanvas } from "./sliceStore.ts";
import type { BBox, EditSession } from "@rodeo.build/vwx";
import { newRaster } from "@rodeo.build/raster/types";

/** The record format a board's size is kept in, and its fields. */
const FORMAT = "Photoshop Artboard";

/** A board as drawn: its group, its name, its rectangle in canvas pixels and its picture. */
interface Board {
  readonly id: string;
  readonly name: string;
  readonly rect: BoardRect;
  readonly pictureId: string;
}

/** A screen box a click can hit: a board's name, or one of the "+" circles. */
interface Hit {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly board: string;
  readonly side?: BoardSide;
}

/** What the tool and its overlay show: the selected board, and the screen hit boxes drawn last. */
const boardView = {
  selectedId: null as string | null,
  /** the rectangle a drag is making, in canvas pixels, or null */
  draft: null as BoardRect | null,
  /** the board being moved by its name, with how far it has moved (drawing units), or null */
  moving: null as { readonly id: string; readonly dx: number; readonly dy: number } | null,
  labels: [] as Hit[],
  plus: [] as Hit[],
};

/** The size new boards take when no board is selected (the W and H boxes show it then). */
let defaultW = 1920;
let defaultH = 1080;

/** Redraws the canvas and refreshes the options bar (its W, H and Size show the selected board). */
function refresh(): void {
  appContext()?.requestDraw();
  store.emit("modes");
}

/** The Size choice for a width and height: the preset they match, else Custom. */
function choiceFor(w: number, h: number): string {
  const preset = BOARD_PRESETS.find((p) => p.w === w && p.h === h);
  return preset ? preset.id : "custom";
}

/** The boards on the active layer, in the order they were made (the newest last). */
function boardsNow(c: SliceCanvas): Board[] {
  const doc = store.session?.doc;
  const layer = store.activeLayerId;
  if (!doc || !layer) return [];
  const all = doc.objects(layer);
  const out: Board[] = [];
  for (const g of all) {
    if (g.kind !== "group" || g.parentId !== null) continue;
    if (!doc.records(g.id).some((r) => r.name === FORMAT)) continue;
    const picture = all.find((o) => o.parentId === g.id && isImage(o));
    const b = picture?.shape?.bbox;
    if (!picture || !b) continue;
    const top = pixelOf(c, { x: b.x0, y: b.y1 });
    const bottom = pixelOf(c, { x: b.x1, y: b.y0 });
    out.push({ id: g.id, name: g.name ?? "", rect: { x0: top.x, y0: top.y, x1: bottom.x, y1: bottom.y }, pictureId: picture.id });
  }
  return out;
}

/** The drawing box of a board's rectangle in canvas pixels. */
function worldBox(c: SliceCanvas, r: BoardRect): BBox {
  const a = worldOf(c, r.x0, r.y0);
  const z = worldOf(c, r.x1, r.y1);
  return { x0: Math.min(a.x, z.x), x1: Math.max(a.x, z.x), y0: Math.min(a.y, z.y), y1: Math.max(a.y, z.y) };
}

/** A white picture `w` × `h` pixels, straight RGBA. */
function whitePicture(w: number, h: number) {
  const r = newRaster(w, h);
  r.data.fill(255);
  return r;
}

/** The record format of the boards, made when the drawing has none. */
function formatIn(s: EditSession): number {
  return (
    s.doc.recordFormats().find((f) => f.name === FORMAT)?.format ??
    s.createRecordFormat(FORMAT, [
      { name: "Width", kind: "integer", value: 0 },
      { name: "Height", kind: "integer", value: 0 },
    ])
  );
}

/**
 * Makes a board over `rect` (canvas pixels) as one undo step "New Artboard": a white picture in a
 * group, named `name` (or the next "Artboard n"). Its group's id, or null.
 */
async function createBoard(rect: BoardRect, name?: string): Promise<string | null> {
  const c = sliceCanvas();
  const layer = store.activeLayerId;
  if (!c || !layer || !store.session) return null;
  const { w, h } = boardSize(rect);
  const pw = sidePixels(w);
  const ph = sidePixels(h);
  const bytes = await pngOf(whitePicture(pw, ph));
  const box = worldBox(c, rect);
  const nm = name ?? boardName(nextBoardNumber(boardsNow(c).map((b) => b.name)));
  // one undo step: the picture, its group, the name and the recorded size
  const made = attempt("New Artboard", (s) =>
    s.batch(() => {
      const format = formatIn(s);
      const picture = s.addObject(layer, { kind: "image", x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, bytes, mime: "image/png", width: pw, height: ph }, store.activeClassIndex);
      const group = s.groupObjects([picture]);
      s.setObjectName(group, nm);
      s.attachRecords([{ id: group, format, fields: { Width: pw, Height: ph } }]);
      return group;
    }),
  );
  if (!made) return null;
  boardView.selectedId = made.value;
  refresh();
  return made.value;
}

/** Sets a board's size (its top-left kept) as one undo step; `label` names it ("Resize Artboard"). */
async function resizeBoard(id: string, w: number, h: number, label = "Resize Artboard"): Promise<void> {
  const c = sliceCanvas();
  if (!c) return;
  const board = boardsNow(c).find((b) => b.id === id);
  if (!board) return;
  const pw = sidePixels(w);
  const ph = sidePixels(h);
  const bytes = await pngOf(whitePicture(pw, ph));
  const box = worldBox(c, boardAt(board.rect.x0, board.rect.y0, pw, ph));
  attempt(label, (s) =>
    // one undo step: the picture's new size and its recorded size
    s.batch(() => {
      const format = formatIn(s);
      s.setGeometry(board.pictureId, { kind: "image", x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, bytes, mime: "image/png", width: pw, height: ph });
      s.setRecordFields(format, [{ id, fields: { Width: pw, Height: ph } }]);
    }),
  );
  refresh();
}

/** Moves a board and its layers by a drawing distance as one undo step "Move Artboard". */
function moveBoard(id: string, dx: number, dy: number): void {
  if (dx === 0 && dy === 0) return;
  attempt("Move Artboard", (s) => s.moveObjects([id], dx, dy));
  refresh();
}

/** The selected board, as drawn now, or null. */
function selectedBoard(): Board | null {
  const c = sliceCanvas();
  if (!c || !boardView.selectedId) return null;
  return boardsNow(c).find((b) => b.id === boardView.selectedId) ?? null;
}

/** The size the W and H boxes show: the selected board's, else the default. */
function currentSize(): { w: number; h: number } {
  const b = selectedBoard();
  if (b) return boardSize(b.rect);
  return { w: defaultW, h: defaultH };
}

/** Screen box of a drawing box, shifted by (dx, dy) drawing units. */
function screenBox(p: Painter, box: BBox, dx: number, dy: number): { x: number; y: number; w: number; h: number } {
  const a = p.toScreen({ x: box.x0 + dx, y: box.y1 + dy });
  const z = p.toScreen({ x: box.x1 + dx, y: box.y0 + dy });
  const x = Math.min(a.x, z.x);
  const y = Math.min(a.y, z.y);
  return { x, y, w: Math.abs(z.x - a.x), h: Math.abs(z.y - a.y) };
}

/** What the options bar last showed for the selection (its id and size): a change, such as an undo, refreshes it. */
let shownKey = "";

/** Draws the boards: a faint outline, the selected one's accent outline, the name above it and the "+" circles. */
function drawBoards(p: Painter): void {
  const c = sliceCanvas();
  boardView.labels = [];
  boardView.plus = [];
  if (!c) return;
  // the options bar shows the selected board's size: an undo or a change of size refreshes it
  const shown = selectedBoard();
  const key = shown ? `${shown.id}:${boardSize(shown.rect).w}x${boardSize(shown.rect).h}` : "none";
  if (key !== shownKey) {
    shownKey = key;
    store.emit("modes");
  }
  const { ctx } = p;
  const selecting = appContext()?.controller.activeId === "pxartboard";
  const moving = boardView.moving;
  ctx.save();
  for (const b of boardsNow(c)) {
    const dx = moving && moving.id === b.id ? moving.dx : 0;
    const dy = moving && moving.id === b.id ? moving.dy : 0;
    const box = worldBox(c, b.rect);
    const r = screenBox(p, box, dx, dy);
    const isSel = selecting && b.id === boardView.selectedId;
    ctx.lineWidth = 1;
    ctx.strokeStyle = isSel ? "#1f7fe8" : "rgba(0, 0, 0, 0.25)";
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
    // the name, in small grey text just above the top-left corner
    ctx.font = "11px -apple-system, system-ui, sans-serif";
    ctx.fillStyle = "#6b7078";
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    const tw = ctx.measureText(b.name).width;
    ctx.fillText(b.name, r.x, r.y - 4);
    boardView.labels.push({ x: r.x - 2, y: r.y - 18, w: tw + 4, h: 16, board: b.id });
    if (isSel && !moving) {
      drawPlus(ctx, r, b.id);
    }
  }
  if (boardView.draft) {
    const d = worldBox(c, boardView.draft);
    const r = screenBox(p, d, 0, 0);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "#1f7fe8";
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/** The four "+" circles beside a selected board's sides, 18 CSS pixels out. */
function drawPlus(ctx: CanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number }, id: string): void {
  const off = 18;
  const spots: [BoardSide, number, number][] = [
    ["left", r.x - off, r.y + r.h / 2],
    ["right", r.x + r.w + off, r.y + r.h / 2],
    ["top", r.x + r.w / 2, r.y - off],
    ["bottom", r.x + r.w / 2, r.y + r.h + off],
  ];
  for (const [side, cx, cy] of spots) {
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#1f7fe8";
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy);
    ctx.lineTo(cx + 4, cy);
    ctx.moveTo(cx, cy - 4);
    ctx.lineTo(cx, cy + 4);
    ctx.stroke();
    boardView.plus.push({ x: cx - 9, y: cy - 9, w: 18, h: 18, board: id, side });
  }
}

/** The Artboard Tool. */
export class ArtboardTool extends BaseTool {
  readonly id = "pxartboard";
  readonly cursor = "crosshair";

  private gesture: { kind: "draw"; start: { x: number; y: number } } | { kind: "move"; id: string; start: { x: number; y: number }; last: { x: number; y: number } } | null = null;

  hint(): string {
    return "Drag to draw an artboard. Drag a name to move a board; click a + beside a board to add one.";
  }

  toolOptions(): readonly ToolSetting[] {
    const size = currentSize();
    return [
      {
        kind: "choice",
        id: "size",
        label: "Size",
        value: choiceFor(size.w, size.h),
        options: BOARD_PRESETS.map((p) => ({ id: p.id, label: p.label })),
      },
      { kind: "number", id: "w", label: "W", value: size.w, min: 1, max: 100000, unit: "px" },
      { kind: "number", id: "h", label: "H", value: size.h, min: 1, max: 100000, unit: "px" },
      { kind: "action", id: "portrait", label: "Make Portrait" },
      { kind: "action", id: "landscape", label: "Make Landscape" },
      { kind: "action", id: "add", label: "Add New Artboard" },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    const b = selectedBoard();
    const size = currentSize();
    if (id === "size" && typeof value === "string") {
      const preset = BOARD_PRESETS.find((p) => p.id === value);
      if (!preset) return;
      if (preset.w && preset.h) {
        if (b) void resizeBoard(b.id, preset.w, preset.h);
        else {
          defaultW = preset.w;
          defaultH = preset.h;
        }
      }
    } else if (id === "w" && typeof value === "number") {
      if (b) void resizeBoard(b.id, value, size.h);
      else defaultW = sidePixels(value);
    } else if (id === "h" && typeof value === "number") {
      if (b) void resizeBoard(b.id, size.w, value);
      else defaultH = sidePixels(value);
    } else if (id === "portrait" || id === "landscape") {
      if (!b) {
        toast("Select an artboard first.", "info");
        return;
      }
      const o = oriented(size.w, size.h, id === "portrait");
      void resizeBoard(b.id, o.w, o.h);
    } else if (id === "add") {
      void this.addBoardRight();
    }
    refresh();
  }

  down(p: PointerInfo): void {
    const c = sliceCanvas();
    if (!c) return;
    // a "+" adds a board beside the selected one, the same size
    const plus = boardView.plus.find((h) => inHit(h, p.screen));
    if (plus && plus.side) {
      const b = selectedBoard();
      if (b) void createBoard(beside(b.rect, plus.side));
      return;
    }
    // a board's name moves it
    const label = boardView.labels.find((h) => inHit(h, p.screen));
    if (label) {
      boardView.selectedId = label.board;
      refresh();
      this.gesture = { kind: "move", id: label.board, start: p.raw, last: p.raw };
      return;
    }
    const px = pixelOf(c, p.raw);
    const boards = boardsNow(c);
    const hit = [...boards].reverse().find((b) => px.x >= b.rect.x0 && px.x <= b.rect.x1 && px.y >= b.rect.y0 && px.y <= b.rect.y1);
    if (hit) {
      boardView.selectedId = hit.id;
      refresh();
      return;
    }
    boardView.selectedId = null;
    refresh();
    this.gesture = { kind: "draw", start: px };
    refresh();
  }

  move(p: PointerInfo): void {
    const g = this.gesture;
    const c = sliceCanvas();
    if (!g || !c) return;
    if (g.kind === "draw") {
      const px = pixelOf(c, p.raw);
      boardView.draft = dragBoard(g.start.x, g.start.y, px.x, px.y);
    } else {
      // the move follows whole canvas pixels
      const step = (c.box.x1 - c.box.x0) / c.w;
      const dx = Math.round((p.raw.x - g.start.x) / step) * step;
      const dy = Math.round((p.raw.y - g.start.y) / step) * step;
      boardView.moving = { id: g.id, dx, dy };
      g.last = { x: dx, y: dy };
    }
    refresh();
  }

  up(_p: PointerInfo): void {
    const g = this.gesture;
    this.gesture = null;
    if (!g) return;
    if (g.kind === "draw") {
      const draft = boardView.draft;
      boardView.draft = null;
      if (draft) void createBoard(draft);
    } else {
      const m = boardView.moving;
      boardView.moving = null;
      if (m) moveBoard(m.id, m.dx, m.dy);
    }
    refresh();
  }

  cancel(): void {
    this.gesture = null;
    boardView.draft = null;
    boardView.moving = null;
    refresh();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === "Escape" && boardView.selectedId) {
      boardView.selectedId = null;
      refresh();
      return true;
    }
    return false;
  }

  moveDelta(): MoveDelta | null {
    const m = boardView.moving;
    return m ? { ids: new Set([m.id]), dx: m.dx, dy: m.dy } : null;
  }

  overlay(p: Painter): void {
    drawBoards(p);
  }

  /** Adds a board the same size as the current size to the right of the last board (at the canvas's corner when there is none). */
  private async addBoardRight(): Promise<void> {
    const c = sliceCanvas();
    if (!c) return;
    const size = currentSize();
    const boards = boardsNow(c);
    const last = boards[boards.length - 1];
    const rect = last ? rightOf(last.rect, size.w, size.h) : boardAt(0, 0, size.w, size.h);
    await createBoard(rect);
  }
}

/** True when a screen point lies in a hit box. */
function inHit(h: Hit, p: { x: number; y: number }): boolean {
  return p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h;
}

registerOverlay((p) => drawBoards(p));
