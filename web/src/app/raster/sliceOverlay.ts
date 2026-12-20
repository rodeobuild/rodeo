// The slices drawn over the picture, whatever tool is chosen (as Photoshop shows them while slices
// exist): each user slice with a thin blue outline and a blue badge in its top-left corner numbered
// "01", "02"…; the auto slices the rest of the canvas is cut into with thin grey outlines and grey
// badges, numbered in reading order with the user slices. The selected user slice (Slice Select
// Tool) has a gold outline and eight handles. Hide Auto Slices leaves the auto slices out of the
// picture only. The geometry is in sliceMath.ts, the state in sliceStore.ts.

import { appContext, registerOverlay } from "../ext.ts";
import type { Painter } from "../tools.ts";
import { autoSlices, handlePoints, numberLabel, numberSlices, type NumberedSlice, type PxRect } from "@rodeo.build/raster/sliceMath";
import { sliceCanvas, sliceView, userSlices, worldOf, type SliceCanvas } from "./sliceStore.ts";

/** A user slice's outline and badge. */
const USER_BLUE = "#1f7fe8";
/** an auto slice's outline and badge */
const AUTO_GREY = "#8a8f98";
/** the selected slice's outline and handles */
const SELECT_GOLD = "#f2b10b";
/** the badge's text size, in CSS pixels */
const BADGE_FONT = "600 10px -apple-system, system-ui, sans-serif";
const BADGE_H = 13;

/** The slices as drawn now: the user slices (with the one a drag is moving shown where it is going) and the numbered list. */
export function slicesNow(c: SliceCanvas): { users: { id: string; rect: PxRect }[]; numbered: NumberedSlice[] } {
  const users = userSlices().map((u) => ({ id: u.id, rect: sliceRectNow(u.id, u.rect) }));
  const autos = autoSlices(c.w, c.h, users.map((u) => u.rect));
  return { users, numbered: numberSlices(users, autos) };
}

/** A user slice's rectangle as it is now: the preview of a move or resize in progress, else what is kept. */
function sliceRectNow(id: string, kept: PxRect): PxRect {
  const pv = sliceView.preview;
  return pv && pv.id === id ? pv.rect : kept;
}

/** A pixel rectangle's corners on the screen (CSS pixels), with its top-left, bottom-right and size. */
function screenRect(p: Painter, c: SliceCanvas, r: PxRect): { x: number; y: number; w: number; h: number } {
  const a = p.toScreen(worldOf(c, r.x0, r.y0));
  const b = p.toScreen(worldOf(c, r.x1, r.y1));
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** Draws one slice's number in a badge at the top-left corner of its screen box. */
function badge(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string): void {
  ctx.font = BADGE_FONT;
  const tw = ctx.measureText(text).width;
  const w = Math.ceil(tw) + 8;
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, BADGE_H);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 4, y + BADGE_H / 2 + 0.5);
}

/** The overlay: draws the slices over the drawing. */
function drawSlices(p: Painter): void {
  const c = sliceCanvas();
  if (!c) return;
  // with no user slice there is nothing to show (no auto slices either), but a drag in progress
  if (userSlices().length === 0 && !sliceView.draft) return;
  const { ctx } = p;
  const { numbered } = slicesNow(c);
  const selected = sliceView.selectedId;
  const selecting = sliceView.mode === "select" && appContext()?.controller.activeId === "pxslice";
  ctx.save();
  ctx.lineWidth = 1;
  ctx.textAlign = "left";
  // auto slices first, under the user ones
  if (!sliceView.hideAuto) {
    for (const s of numbered) {
      if (s.kind !== "auto") continue;
      const r = screenRect(p, c, s.rect);
      ctx.strokeStyle = AUTO_GREY;
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
      badge(ctx, r.x, r.y, numberLabel(s.number), AUTO_GREY);
    }
  }
  for (const s of numbered) {
    if (s.kind !== "user" || !s.id) continue;
    const r = screenRect(p, c, s.rect);
    const isSel = selecting && s.id === selected;
    ctx.strokeStyle = isSel ? SELECT_GOLD : USER_BLUE;
    ctx.lineWidth = isSel ? 2 : 1;
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
    ctx.lineWidth = 1;
    badge(ctx, r.x, r.y, numberLabel(s.number), USER_BLUE);
    if (isSel) drawHandles(p, c, s.rect);
  }
  // a new slice being drawn
  const draft = sliceView.draft;
  if (draft) {
    const r = screenRect(p, c, draft);
    ctx.strokeStyle = USER_BLUE;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/** The eight handles of the selected slice: small white squares with a gold edge. */
function drawHandles(p: Painter, c: SliceCanvas, r: PxRect): void {
  const { ctx } = p;
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = SELECT_GOLD;
  for (const h of handlePoints(r)) {
    const s = p.toScreen(worldOf(c, h.x, h.y));
    ctx.fillRect(s.x - 3.5, s.y - 3.5, 7, 7);
    ctx.strokeRect(s.x - 3.5, s.y - 3.5, 7, 7);
  }
}

registerOverlay((p) => drawSlices(p));
