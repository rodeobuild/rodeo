// Draws placed PDF pages for placedPages.ts (pdfPageDraw.ts), in a worker of its own. A page is read once, from the file the
// first request for it brings, and kept until the worker is stopped.

import { drawPage, type PagePart, type ReadPage, readPage } from "./pdfPageDraw.ts";

export interface PageRequest {
  readonly id: number;
  /** the page, as placedPages.ts numbers them; `file` and `page` come with the first request for it */
  readonly key: number;
  readonly file?: Uint8Array;
  readonly page: number;
  readonly part: PagePart;
  /** the picture's size in pixels */
  readonly width: number;
  readonly height: number;
  readonly as: "bitmap" | "png";
}

/** What was drawn: neither when the page can't be read or drawn. */
export interface PageAnswer {
  readonly id: number;
  readonly bitmap?: ImageBitmap;
  readonly png?: Uint8Array;
}

const pages = new Map<number, Promise<ReadPage | null>>();

self.onmessage = async (e: MessageEvent<PageRequest>) => {
  const q = e.data;
  const answer = (a: Omit<PageAnswer, "id">, move: Transferable[] = []): void => (self as unknown as Worker).postMessage({ id: q.id, ...a }, move);
  try {
    if (q.file) pages.set(q.key, readPage(q.file, q.page).catch(() => null));
    const read = await pages.get(q.key);
    if (!read) return answer({});
    const canvas = drawPage(read, q.part, q.width, q.height);
    if (q.as === "bitmap") {
      const bitmap = canvas.transferToImageBitmap();
      return answer({ bitmap }, [bitmap]);
    }
    const png = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    answer({ png }, [png.buffer]);
  } catch {
    answer({});
  }
};
