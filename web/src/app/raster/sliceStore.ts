// The Slice tools' state: the user slices kept with the drawing, the canvas they are cut from, and
// what the tools and their overlay show (the selected slice, a drag in progress, Hide Auto Slices).
// The user slices are one text record ("Photoshop Slices", field "Slices") on the canvas's picture,
// so they save with the drawing and undo with it; each change writes the whole list in one undo step.
// The canvas is read asynchronously (its picture's pixels), so it is kept here and refreshed when the
// picture changes; the overlay reads it at once.

import type { BBox, EditSession, ObjectInfo } from "@rodeo.build/vwx";
import { appContext, onDrawingClosed } from "../ext.ts";
import { store } from "../state.ts";
import { docCanvas, layerImages, toPixel, toWorld } from "./pixels.ts";
import { type PxRect } from "@rodeo.build/raster/sliceMath";

/** The record format the user slices are kept in, and its one field. */
const FORMAT = "Photoshop Slices";
const FIELD = "Slices";

/** One user slice as it is kept: its name, its web fields and its rectangle in canvas pixels. */
export interface UserSlice {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly target: string;
  readonly alt: string;
  readonly rect: PxRect;
}

/** The canvas the slices are cut from: the bottom picture's box in the drawing and its pixel size. */
export interface SliceCanvas {
  readonly box: BBox;
  readonly w: number;
  readonly h: number;
}

/** What the slice tools and their overlay show, shared by both. */
export const sliceView = {
  /** the tool's mode while it is the active tool ("slice" or "select") */
  mode: "slice" as "slice" | "select",
  /** Hide Auto Slices: the auto slices are not drawn (they still number) */
  hideAuto: false,
  /** the selected user slice's id, or null */
  selectedId: null as string | null,
  /** the rectangle a drag is making (a new slice), or null */
  draft: null as PxRect | null,
  /** the selected slice as a drag is moving or resizing it, shown before the change is committed */
  preview: null as { readonly id: string; readonly rect: PxRect } | null,
};

/** The canvas as last read, with the picture it came from (a new picture means it was read again). */
let canvasCache: { shape: unknown; canvas: SliceCanvas | null } | null = null;
let reading = false;
onDrawingClosed(() => (canvasCache = null));

/** The bottom picture: the one the canvas is made of and the slices are kept on. */
export function canvasPicture(): ObjectInfo | null {
  return layerImages()[0] ?? null;
}

/**
 * The canvas the slices use, or null when the drawing has none. Read in the background when the
 * picture changes; the next draw shows it.
 */
export function sliceCanvas(): SliceCanvas | null {
  const bottom = canvasPicture();
  const shape = bottom?.shape ?? null;
  if (!canvasCache || canvasCache.shape !== shape) {
    void refreshSliceCanvas();
    return canvasCache && canvasCache.shape === shape ? canvasCache.canvas : null;
  }
  return canvasCache.canvas;
}

/** Reads the canvas again and asks for a draw when it is known. */
export async function refreshSliceCanvas(): Promise<void> {
  const bottom = canvasPicture();
  const shape = bottom?.shape ?? null;
  if (reading || (canvasCache && canvasCache.shape === shape)) return;
  reading = true;
  let canvas: SliceCanvas | null = null;
  try {
    const c = await docCanvas();
    if (c) canvas = { box: c.box, w: c.width, h: c.height };
  } finally {
    reading = false;
  }
  canvasCache = { shape, canvas };
  appContext()?.requestDraw();
}

/** Forgets the canvas so the next draw reads it again (after a change of its size). */
export function forgetSliceCanvas(): void {
  canvasCache = null;
}

/** The user slices in the drawing, in the order they were made. */
export function userSlices(): UserSlice[] {
  const bottom = canvasPicture();
  const doc = store.session?.doc;
  if (!bottom || !doc) return [];
  const rec = doc.records(bottom.id).find((r) => r.name === FORMAT);
  const raw = rec?.fields.find((f) => f.name === FIELD)?.value;
  if (typeof raw !== "string" || raw === "") return [];
  return parseSlices(raw);
}

/** The slices a text value holds, skipping any entry that is not a slice. */
export function parseSlices(text: string): UserSlice[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: UserSlice[] = [];
  for (const e of data) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    const r = o.rect as Record<string, unknown> | undefined;
    if (typeof o.id !== "string" || !r) continue;
    const nums = [r.x0, r.y0, r.x1, r.y1];
    if (!nums.every((v) => typeof v === "number" && Number.isFinite(v))) continue;
    out.push({
      id: o.id,
      name: typeof o.name === "string" ? o.name : "",
      url: typeof o.url === "string" ? o.url : "",
      target: typeof o.target === "string" ? o.target : "",
      alt: typeof o.alt === "string" ? o.alt : "",
      rect: { x0: nums[0] as number, y0: nums[1] as number, x1: nums[2] as number, y1: nums[3] as number },
    });
  }
  return out;
}

/** The slices as the record's text. */
export function slicesText(list: readonly UserSlice[]): string {
  return JSON.stringify(list.map((s) => ({ id: s.id, name: s.name, url: s.url, target: s.target, alt: s.alt, rect: s.rect })));
}

/**
 * Writes the user slices as the whole list (one record field), inside an undo step. Call inside
 * attempt(). Does nothing without a canvas picture.
 */
export function writeSlices(s: EditSession, list: readonly UserSlice[]): void {
  const bottom = canvasPicture();
  if (!bottom) return;
  const text = slicesText(list);
  // one undo step: the format (on first use), then the list
  s.batch(() => {
    const format = s.doc.recordFormats().find((f) => f.name === FORMAT)?.format ?? s.createRecordFormat(FORMAT, [{ name: FIELD, kind: "text", value: "" }]);
    const has = s.doc.records(bottom.id).some((r) => r.name === FORMAT);
    if (!has) s.attachRecords([{ id: bottom.id, format, fields: { [FIELD]: text } }]);
    else s.setRecordFields(format, [{ id: bottom.id, fields: { [FIELD]: text } }]);
  });
}

/** A new slice's id: unique in the drawing for practical purposes. */
export function newSliceId(): string {
  return `slice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** A drawing point (document units) as canvas pixels. */
export function pixelOf(c: SliceCanvas, p: { x: number; y: number }): { x: number; y: number } {
  return toPixel(c.box, c.w, c.h, p);
}

/** A canvas pixel position as a drawing point. */
export function worldOf(c: SliceCanvas, x: number, y: number): { x: number; y: number } {
  return toWorld(c.box, c.w, c.h, x, y);
}

/** The file's base name (no extension) for new slices: "logo" for logo.psd. */
export function fileBaseName(): string {
  const name = store.fileName || "Untitled";
  return name.replace(/\.[^./\\]+$/, "") || "Untitled";
}

/** True when some picture of the active layer gives a canvas (the Slice tools' precondition). */
export function hasCanvas(): boolean {
  return canvasPicture() !== null;
}
