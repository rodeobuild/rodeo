// Public entry point of the format library.
// openVwx() parses bytes and returns an EditSession (session.doc is the read view). `vwx` is the package's FormatLib:
// it reads a .vwx, .sta or MiniCAD .mcd into an EditSession and writes one back, for an older year when asked.

import type { FormatLib } from "@rodeo.build/format";
import { type ByteSource, readContainerStream, type StreamOptions } from "./container.ts";
import { Session } from "./edit.ts";
import { vwxSpec } from "./info.ts";
import { looksLikeMcd, mcdSession } from "./mcd.ts";
import { Model } from "./model.ts";
import type { EditSession } from "./types.ts";
import { exportForAnyYear } from "./oldYearExport.ts";

export { vwxSpec, VWX_EXPORT_YEARS } from "./info.ts";

export type * from "./types.ts";
export {
  blobSource,
  type ByteSource,
  bytesSource,
  type Deflate,
  deflateChunks,
  type Inflate,
  type StreamOptions,
  type VwxSink,
  type WriteOptions,
  type Written,
} from "./container.ts";
export { FileStream, HeldEntry, heldTables, withHeldImages } from "./held.ts";
export { savedYear } from "./legacy.ts";
export { clipboardHolds, expandClipboard } from "./edit.ts";
export { OVERALL, TEXTURE_BY_CLASS, TEXTURE_NONE } from "./texmap.ts";
export { radiusVertices } from "./radiusPolyline.ts";
export { type CircleArc, arcBounds, type FilletArc, filletArcs, imageBytes, polylineArcs, polylineOutline, roundedRectPoints, TEXT_ASCENT, TEXT_LINE_HEIGHT, TEXT_STYLE_BY_CLASS, textCorners, type TextFrame, textTop } from "./geometry.ts";
export { BY_CLASS_KEYS, drawsPen, drawsPenTs, fillPatternBits, fillPatternBitsTs, PATTERN_BITS, PEN_PLAN, PEN_ROW, PEN_SHAPE, penFlags, penFlagsTs, shownFillColor, solidFillPatch, writePenRow } from "./attrs.ts";
export { withContainers } from "./model.ts";
export { placedPlanLines, planLinesBox } from "./planLines.ts";
export { isNarrowFont } from "./fonts.ts";
export { PLAN_VIEW } from "./layerView.ts";
export { paler, plainWallSize, plainWallTemplate, type PlainWallLayer } from "./wallLayers.ts";
export { markerBatch, markerPaths, markerPathsAt, type MarkerBatch, type MarkerPath } from "./markers.ts";
export { shadowOffset } from "./shadow.ts";
export { companionUnits, defaultSheetPage, LENGTH_UNITS } from "./settings.ts";
export { openingChanges } from "./openings.ts";
export { fieldKind, MAX_FIELD_NAME, newFieldsProblem } from "./params.ts";
export { setTurnSteps } from "./model3d.ts";
export { marionetteNetworks, marionetteNodeAt, marionetteNodes, marionetteWires, type MarionetteControl, type MarionetteNetwork, type MarionetteNode, type MarionettePortRef, type MarionetteWire } from "./marionette.ts";
export { documentScripts, type DocumentScript } from "./docScripts.ts";
export { wasm } from "./wasm.ts";

export function openVwx(bytes: Uint8Array, fileName = "untitled.vwx"): EditSession {
  return new Session(new Model(bytes, fileName));
}

/** openVwx for a drawing read a slice at a time (readContainerStream), however large its file. */
export async function openVwxStream(src: ByteSource, fileName = "untitled.vwx", options?: StreamOptions): Promise<EditSession> {
  return new Session(new Model(await readContainerStream(src, options), fileName));
}

/** Vectorworks: a drawing read into an EditSession, and an EditSession written back as .vwx. */
export const vwx: FormatLib<EditSession, EditSession> = {
  ...vwxSpec,
  read: (bytes, options) => (looksLikeMcd(bytes) ? mcdSession(bytes, options?.name ?? "drawing.mcd").session : openVwx(bytes, options?.name ?? "untitled.vwx")),
  /** the drawing in its own year, or in `options.version` (one of VWX_EXPORT_YEARS) when that is older */
  write: (session, options) => {
    if (options?.version === undefined) return session.doc.toVectorworksBytes();
    const year = Number(options.version);
    return exportForAnyYear(session.doc.toVectorworksBytes(null, year), year).bytes;
  },
};
