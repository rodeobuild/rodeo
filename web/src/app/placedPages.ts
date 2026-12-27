// The pictures of PDF pages placed in a Vectorworks drawing (vwx's placedPdf.ts): for the canvas (scene.ts), sharp at the zoom
// they are looked at, and for exports (held.ts's withHeldImages). They are drawn in a worker (pdfPage.worker.ts), or in the
// one an export already runs in.

import { setPageDrawer } from "@rodeo.build/vwx/held";
import type { PlacedPage } from "@rodeo.build/vwx/placedPdf";
import type { BBox, Pt } from "@rodeo.build/vwx/types";
import type { PagePart, ReadPage } from "./pdfPageDraw.ts";
import type { PageAnswer, PageRequest } from "./pdfPage.worker.ts";

/** the most pixels a whole page's picture has on the canvas, and in an export; and the most on a side (a browser's canvas) */
const MOST_SHOWN = 12e6;
const MOST_EXPORTED = 32e6;
const MOST_SIDE = 16_384;
/** exports: dots an inch at the page's size on paper, and the least for its longer side (a viewport may enlarge it) */
const EXPORT_DPI = 300;
const LEAST_EXPORTED = 2000;
/** the worker, and the pages it has read, are let go after this long with nothing asked of it (ms) */
const IDLE = 30_000;

const inWorker = typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === "function";
const canDraw = typeof OffscreenCanvas === "function";

let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let lastId = 0;
/** the pages the worker has, by the number it knows each by */
let keys = new Map<PlacedPage, number>();
const waiting = new Map<number, (a: PageAnswer | null) => void>();

function stop(): void {
  worker?.terminate();
  worker = null;
  keys = new Map();
  for (const done of waiting.values()) done(null);
  waiting.clear();
}

/** Asks the worker for part of a page; null when it can't be drawn. */
function ask(page: PlacedPage, part: PagePart, width: number, height: number, as: PageRequest["as"]): Promise<PageAnswer | null> {
  if (!worker) {
    worker = new Worker(new URL("./pdfPage.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<PageAnswer>) => {
      waiting.get(e.data.id)?.(e.data);
      waiting.delete(e.data.id);
      if (waiting.size === 0) idle = setTimeout(stop, IDLE);
    };
    // one that doesn't start, or runs out of memory: what waits for it goes without
    worker.onerror = stop;
  }
  clearTimeout(idle);
  let key = keys.get(page);
  const known = key !== undefined;
  if (key === undefined) keys.set(page, (key = keys.size));
  const id = ++lastId;
  return new Promise((done) => {
    waiting.set(id, done);
    const q: PageRequest = { id, key: key!, ...(known ? {} : { file: page.file.slice() }), page: page.page, part, width, height, as };
    worker!.postMessage(q, q.file ? [q.file.buffer] : []);
  });
}

/** A size in pixels no larger than `most` in all and MOST_SIDE on a side, in the same proportion. */
function within(width: number, height: number, most: number): { width: number; height: number } {
  const k = Math.min(1, Math.sqrt(most / (width * height)), MOST_SIDE / width, MOST_SIDE / height);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

const partOf = (page: PlacedPage): PagePart => ({ region: page.region, outline: page.outline });

/** Pages read here, in an export's worker, which ends with the export. */
const readHere = new Map<PlacedPage, Promise<ReadPage | null>>();

setPageDrawer(async (page, mmWide, mmHigh) => {
  if (!canDraw || !(mmWide > 0 && mmHigh > 0)) return null;
  const k = Math.max(EXPORT_DPI / 25.4, LEAST_EXPORTED / Math.max(mmWide, mmHigh));
  const { width, height } = within(mmWide * k, mmHigh * k, MOST_EXPORTED);
  if (!inWorker) return (await ask(page, partOf(page), width, height, "png"))?.png ?? null;
  const { drawPage, readPage } = await import("./pdfPageDraw.ts");
  let read = readHere.get(page);
  if (!read) readHere.set(page, (read = readPage(page.file, page.page).catch(() => null)));
  const got = await read;
  if (!got) return null;
  const blob = await drawPage(got, partOf(page), width, height).convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
});

/** A picture of part of a page: the box it fills, in fractions of the page. */
export interface PagePicture {
  readonly bitmap: ImageBitmap;
  readonly region: BBox;
}

interface Shown {
  /** the whole of what shows of the page, as sharp as it has been asked for (up to MOST_SHOWN) */
  whole: ImageBitmap | null;
  /** the width it was last asked at, so each size is asked for once */
  asked: number;
  /** parts on screen, sharp, once the page is looked at closer than `whole` is: the last few, as it may show in several places */
  near: PagePicture[];
  /** its file can't be read or drawn */
  failed: boolean;
  /** the part last asked for, and the timer that asks once the view rests */
  wanted: string;
  timer?: ReturnType<typeof setTimeout>;
}

const MOST_NEAR = 4;

/** The pictures of the pages one scene shows. */
export class PagePictures {
  private readonly pages = new Map<PlacedPage, Shown>();

  constructor(private readonly drawn: () => void) {}

  /**
   * The picture of `page` to draw now, or null while there is none: `width` by `height` pixels is how large what shows of the
   * page is on screen, and `view` the part of it in view (fractions of the page). `onReady` is called when a sharper one is there.
   */
  get(page: PlacedPage, width: number, height: number, view: BBox | null, onReady: () => void): PagePicture | null {
    if (!canDraw || !(width > 0 && height > 0)) return null;
    let s = this.pages.get(page);
    if (!s) this.pages.set(page, (s = { whole: null, asked: 0, near: [], failed: false, wanted: "" }));
    // asked for once: a page that can't be read isn't tried again at each zoom
    if (s.failed && !s.whole) return null;
    // the whole of it is drawn at twice the size each time it is too small, up to what a canvas should hold
    if (width > s.asked) {
      const k = 2 ** Math.ceil(Math.log2(Math.max(1, width / 256))) * (256 / width);
      const size = within(width * k, height * k, MOST_SHOWN);
      if (size.width > s.asked) {
        s.asked = size.width;
        void this.fetch(page, s, partOf(page), size, (bitmap) => {
          s.whole?.close();
          s.whole = bitmap;
        }, onReady);
      }
    }
    if (width > s.asked && view) {
      const near = s.near.find((n) => holds(n, view, width, page.region));
      if (near) return near;
      this.askNear(page, s, width, height, view, onReady);
    }
    return s.whole && { bitmap: s.whole, region: page.region };
  }

  /** Asks for the part in view as sharp as the screen, once the view has rested. */
  private askNear(page: PlacedPage, s: Shown, width: number, height: number, view: BBox, onReady: () => void): void {
    const r = page.region;
    // a little more than what is in view, so a small pan stays sharp
    const mx = (view.x1 - view.x0) * 0.25;
    const my = (view.y1 - view.y0) * 0.25;
    const region = { x0: Math.max(r.x0, view.x0 - mx), y0: Math.max(r.y0, view.y0 - my), x1: Math.min(r.x1, view.x1 + mx), y1: Math.min(r.y1, view.y1 + my) };
    if (!(region.x1 > region.x0 && region.y1 > region.y0)) return;
    const wanted = [region.x0, region.y0, region.x1, region.y1, width].join();
    if (wanted === s.wanted) return;
    s.wanted = wanted;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      const size = within((width * (region.x1 - region.x0)) / (r.x1 - r.x0), (height * (region.y1 - region.y0)) / (r.y1 - r.y0), MOST_SHOWN);
      void this.fetch(page, s, { region, outline: page.outline }, size, (bitmap) => {
        s.near.push({ bitmap, region });
        while (s.near.length > MOST_NEAR) s.near.shift()!.bitmap.close();
      }, onReady);
    }, 150);
  }

  private async fetch(page: PlacedPage, s: Shown, part: PagePart, size: { width: number; height: number }, keep: (b: ImageBitmap) => void, onReady: () => void): Promise<void> {
    const bitmap = (await ask(page, part, size.width, size.height, "bitmap"))?.bitmap;
    // a page that can't be drawn keeps its frame
    if (!bitmap) return void (s.failed = true);
    if (this.pages.get(page) !== s) return bitmap.close();
    keep(bitmap);
    this.drawn();
    onReady();
  }

  clear(): void {
    for (const s of this.pages.values()) {
      clearTimeout(s.timer);
      s.whole?.close();
      for (const n of s.near) n.bitmap.close();
    }
    this.pages.clear();
  }

  /** Whether a page asked for is there to draw, or never will be. */
  settled(page: PlacedPage): boolean {
    const s = this.pages.get(page);
    return !canDraw || (!!s && (s.failed || s.whole !== null));
  }
}

/** Whether a picture of part of a page covers what is in view, as sharp as it is looked at (within a tenth). */
function holds(near: PagePicture, view: BBox, width: number, whole: BBox): boolean {
  const r = near.region;
  const have = (near.bitmap.width / (r.x1 - r.x0)) * (whole.x1 - whole.x0);
  const seen = { x0: Math.max(view.x0, whole.x0), y0: Math.max(view.y0, whole.y0), x1: Math.min(view.x1, whole.x1), y1: Math.min(view.y1, whole.y1) };
  return have >= width * 0.9 && r.x0 <= seen.x0 + 1e-9 && r.y0 <= seen.y0 + 1e-9 && r.x1 >= seen.x1 - 1e-9 && r.y1 >= seen.y1 - 1e-9;
}

/** Where a point of the drawing is on a placed page, in fractions of the page, from its picture's corners; null when they have no area. */
export function onPage(page: PlacedPage, corners: readonly Pt[]): ((p: Pt) => Pt) | null {
  const [o, u, , v] = corners;
  const a = u.x - o.x;
  const b = u.y - o.y;
  const c = v.x - o.x;
  const d = v.y - o.y;
  const det = a * d - b * c;
  if (!(Math.abs(det) > 0)) return null;
  const r = page.region;
  return (p) => {
    const x = p.x - o.x;
    const y = p.y - o.y;
    return { x: r.x0 + ((x * d - y * c) / det) * (r.x1 - r.x0), y: r.y0 + ((y * a - x * b) / det) * (r.y1 - r.y0) };
  };
}
