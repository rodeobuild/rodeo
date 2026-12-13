// Reads a dropped file with the converter's worker (convert/page/worker.ts), in this browser only, to
// see that Rodeo opens it and to draw its picture (a still of the model, or the plan). Nothing is sent
// anywhere by reading. A read that fails says why, in the words the converter uses.

import { formatById, formatOfName } from "../convert/formats.ts";
import { svgToPng } from "../export/png.ts";
import type { FromWorker, ToWorker } from "../convert/page/worker.ts";

/** The picture's size in pixels (drawn at twice the size it is shown). */
const PICTURE_W = 960;
const PICTURE_H = 640;
/** A file this large may run the browser out of memory: the page says so before it reads it. */
const TOO_BIG = 2 * 1024 ** 3;

export interface Read {
  /** a PNG of the file: its model from a fixed view, or its plan; null when it has neither */
  readonly picture: Blob | null;
  /** the format's name, as the converter lists it (Vectorworks, DWG...), or null */
  readonly format: string | null;
}

/** Reads `file` in a worker and draws its picture. Rejects with the reason when Rodeo can't read it. */
export async function readFile(file: File): Promise<Read> {
  if (file.size > TOO_BIG) throw new Error("This file is too big for a browser to read. It can still be sent, from the Rodeo command line.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const worker = new Worker(new URL("../convert/page/worker.ts", import.meta.url), { type: "module" });
  try {
    const reply = await new Promise<Extract<FromWorker, { type: "read" }>>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type === "progress") return;
        if (e.data.type === "error") reject(new Error(e.data.message));
        else if (e.data.type === "read") resolve(e.data);
      };
      worker.onerror = () => reject(new Error("the converter stopped on this file, most likely for want of memory"));
      const message: ToWorker = { type: "read", id: 1, name: file.name, bytes, options: {} };
      worker.postMessage(message, [bytes.buffer]);
    });
    const id = formatOfName(file.name);
    return { picture: await pictureOf(reply), format: id === null ? null : (formatById(id)?.name ?? id) };
  } finally {
    worker.terminate();
  }
}

/** The picture: a still of the model when there is one (WebGL), else the plan drawn small; null when neither. */
async function pictureOf(reply: Extract<FromWorker, { type: "read" }>): Promise<Blob | null> {
  if (reply.mesh) {
    try {
      const { thumb3d } = await import("../convert/page/thumb.ts");
      return await thumb3d(reply.mesh, PICTURE_W, PICTURE_H);
    } catch {
      // no WebGL, or a model that won't draw: the plan below stands in for it
    }
  }
  if (!reply.svg) return null;
  try {
    return await svgToPng(reply.svg, PICTURE_W, PICTURE_H);
  } catch {
    return null;
  }
}
