// An Archicad project (.pln, a .pla archive or a .tpl template) dropped on the window or chosen
// with File > Open: it opens as a new drawing of its model, made in a worker
// (archicadImport.worker.ts) that reads the file by ranges, so the page stays live however big the
// project is and the file is never held whole (in the desktop app too: there the page answers the
// worker's reads, rangePort.ts). The summary says what came in, what was approximated and what was left out.

import type { ArchicadCamera } from "@rodeo.build/archicad/building";
import type { ArchicadDrawing, ArchicadReply, ArchicadRequest } from "./archicadImport.ts";
import type { SavedViews } from "./panels/views.ts";
import { rangeSource } from "./rangePort.ts";
import { preparedModules } from "./formatWasm.ts";
import { readerError } from "./readerFailure.ts";
import { readByShell } from "./shellFiles.ts";

/** True for a file named as an Archicad project, archive or template. */
export function isArchicadName(name: string): boolean {
  return /\.(pln|pla|tpl)$/i.test(name);
}

/** The drawing of the Archicad project `file`, named `name`, made in a worker; `progress` hears each step, and `signal` stops it. */
export function archicadModelDrawing(file: Blob, name: string, progress?: (step: string) => void, signal?: AbortSignal): Promise<ArchicadDrawing> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./archicadImport.worker.ts", import.meta.url), { type: "module" });
    const { source, transfer, close } = rangeSource(file, readByShell(file));
    const end = (): void => {
      worker.terminate();
      close();
    };
    signal?.addEventListener("abort", () => {
      end();
      reject(new Error("stopped"));
    });
    worker.onmessage = (e: MessageEvent<ArchicadReply>) => {
      const m = e.data;
      if (m.type === "progress") return progress?.(m.step);
      end();
      if (m.type === "done") resolve(m.drawing);
      else reject(readerError("Archicad", m.message, m.details));
    };
    worker.onerror = (e) => {
      end();
      reject(readerError("Archicad", e.message));
    };
    worker.postMessage({ source, name, modules: preparedModules(["archicad"]) } satisfies ArchicadRequest, transfer);
  });
}

/** What an Archicad import brought in, what it approximated and what it left out, in a few sentences. */
export function archicadSummary(d: ArchicadDrawing): string {
  const w = d.written;
  const n = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString()} ${count === 1 ? one : many}`;
  const brought = [
    n(w.layers.length, "story", "stories"),
    // only what came in, as the Revit summary (revitFile.ts)
    ...(w.walls ? [n(w.walls, "wall")] : []),
    ...(w.slabs ? [n(w.slabs, "slab")] : []),
    ...(w.openings ? [n(w.openings, "door or window", "doors and windows")] : []),
    ...(w.objects ? [n(w.objects, "other element")] : []),
    ...(w.drawing ? [n(w.drawing, "2D object")] : []),
  ];
  const left = Object.entries(d.skipped).map(([kind, count]) => `${kind} (${count.toLocaleString()})`);
  const failed = Object.entries(w.failed).map(([kind, count]) => `${kind} (${count.toLocaleString()})`);
  return [
    `Opened ${d.name} from Archicad: ${list(brought)}.`,
    ...d.notes.map((note) => `${note.charAt(0).toUpperCase()}${note.slice(1)}.`),
    left.length ? `Left out: ${list(left)}.` : "",
    failed.length ? `Couldn't make some: ${list(failed)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * The project's cameras as the open drawing's saved views, each opening in 3D through its camera: a
 * perspective as wide across as its view cone (a 3:2 view), named as the project names it ("Panorama-1",
 * "Panorama-1 (2)"… where names repeat; a name the drawing has already is left). How many were added.
 */
export function addArchicadCameras(cameras: readonly ArchicadCamera[], views: SavedViews | null): number {
  if (!views || !cameras.length) return 0;
  const taken = new Set(views.names());
  let added = 0;
  for (const cam of cameras) {
    let name = cam.name;
    for (let n = 2; taken.has(name); n++) name = `${cam.name} (${n})`;
    taken.add(name);
    const aspect = 1.5;
    const across = (Math.min(170, Math.max(1, cam.viewCone)) * Math.PI) / 180;
    const fov = (2 * Math.atan(Math.tan(across / 2) / aspect) * 180) / Math.PI;
    const reach = Math.hypot(cam.target[0] - cam.eye[0], cam.target[1] - cam.eye[1], cam.target[2] - cam.eye[2]) || 1000;
    views.addCamera(name, { position: [...cam.eye], target: [...cam.target], fov, half: reach * Math.tan((fov * Math.PI) / 360), projection: "perspective", aspect });
    added++;
  }
  return added;
}

function list(items: readonly string[]): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
