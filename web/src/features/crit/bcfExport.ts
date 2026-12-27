// File > Export > Export BCF…: the drawing's comments as a BCF file (bcf.ts), in the version asked for. A comment on a
// plan carries a picture of its place: the drawing as Export Image File draws it, with the comment's pin and redline.

import { exportSvg as toSvg } from "@rodeo.build/svg/write";
import { withHeldImages } from "@rodeo.build/vwx/held";
import { appContext } from "../../app/ext.ts";
import { askVersion } from "../../app/exportVersion.ts";
import { downloadBlob } from "../../app/fileio.ts";
import { withoutHidden } from "../../app/hiddenObjects.ts";
import { baseOf } from "../../app/saveFormats.ts";
import { store } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { canvasBlob, svgToCanvas, svgViewing } from "../../export/png.ts";
import { critBcf, planSpot } from "./bcf.ts";
import { paintThread } from "./paint.ts";
import { crit } from "./state.ts";

/** a picture's size in px, and how many of them a px of the pin and the redline takes */
const PICTURE = { width: 960, height: 720, marks: 1.5 };
/** past this the drawing's SVG is not drawn again for every comment, and the issues go without pictures */
const MOST_SVG = 20_000_000;

export async function exportBcf(): Promise<void> {
  const session = store.session;
  const ctx = appContext();
  const threads = crit.threads();
  const fileId = crit.fileId;
  if (!session || !ctx || !fileId || threads.length === 0) return;
  const version = await askVersion("bcf", "Export BCF");
  if (version === null) return;
  try {
    const elevation = (id: string): number => ctx.scene.layer(id)?.elevation ?? 0;
    const view = store.view3d ? ctx.view3d() : null;
    const [cam, at] = view ? [view.activeCamera.position, view.orbitTarget] : [null, null];
    const title = baseOf(store.fileName) || "Drawing";
    const file = critBcf({
      title,
      fileId,
      threads,
      elevation,
      from: cam && at ? [cam.x - at.x, cam.y - at.y, cam.z - at.z] : null,
      model: /\.(ifc|ifczip|ifcxml)$/i.test(store.fileName) ? store.fileName : null,
    });
    const spots = threads.map((t) => planSpot(t.root.anchor, t.root.strokes, elevation));
    const layerIds = ctx.scene.drawnLayers(store.activeLayerId).map((l) => l.id);
    if (layerIds.length > 0 && spots.some((s) => s !== null)) {
      const svg = await withHeldImages(session.doc, () => toSvg(withoutHidden(session.doc), layerIds));
      if (svg.length <= MOST_SVG) {
        for (const [i, s] of spots.entries()) {
          const viewpoint = file.topics[i].viewpoints[0];
          if (!s || !viewpoint) continue;
          const mm = s.height / PICTURE.height;
          const [x0, y1] = [s.x - (mm * PICTURE.width) / 2, s.y + s.height / 2];
          const canvas = await svgToCanvas(svgViewing(svg, { x0, y0: y1 - s.height, x1: x0 + mm * PICTURE.width, y1 }), PICTURE.width, PICTURE.height, "#ffffff");
          const c = canvas.getContext("2d");
          c?.setTransform(PICTURE.marks, 0, 0, PICTURE.marks, 0, 0);
          if (c) paintThread(c, { toScreen: (p) => ({ x: (p.x - x0) / mm / PICTURE.marks, y: (y1 - p.y) / mm / PICTURE.marks }) }, threads[i]);
          const png = await canvasBlob(canvas, "image/png");
          viewpoint.snapshot = { name: "snapshot.png", bytes: new Uint8Array(await png.arrayBuffer()) };
        }
      }
    }
    const { bcf } = await import("@rodeo.build/bcf");
    const bytes = await bcf.write!(file, { version });
    downloadBlob(`${title}.bcf`, new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
  } catch (err) {
    toast(`BCF export failed: ${errorMessage(err)}`);
  }
}
