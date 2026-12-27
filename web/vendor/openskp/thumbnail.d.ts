import { BinaryInput } from './binary-input';
import { ParseOptions } from './observability';
/**
 * The preview image SketchUp saves inside the file itself.
 *
 * Every model saved by SketchUp carries a rendered thumbnail, so a catalogue
 * or asset browser can show what a `.skp` contains without parsing its
 * geometry, spinning up a renderer, or generating a preview offline.
 */
export interface SkpThumbnail {
    /** The image file's raw bytes, exactly as stored in the `.skp`. */
    data: Uint8Array;
    /** Sniffed from the bytes rather than the entry name. */
    mimeType: 'image/png' | 'image/jpeg';
    width: number;
    height: number;
    /**
     * Which stored image this came from.
     *
     * `model` is the model on a clean background - the one to show in a
     * catalogue. `preview` is the same view WITH SketchUp's red/green/blue
     * axis lines drawn in, which reads as clutter on a product card. `model`
     * is preferred and `preview` is only a fallback for a file that somehow
     * lacks it.
     */
    source: 'model' | 'preview';
}
/**
 * Extract the preview image SketchUp stored in a `.skp`.
 *
 * Cheap by design: this reads the container's own metadata entries and
 * never touches geometry, so listing a directory of models costs nothing
 * like {@link parseSkp} or {@link buildScene}.
 *
 * Returns `null` rather than throwing when the file simply has no usable
 * thumbnail, which includes two real cases:
 *
 * - **Legacy (pre-2021 MFC) files.** Those carry embedded PNGs too, but the
 *   container has no entry names, so a thumbnail cannot be told apart from
 *   a material's texture image without guessing. Returning `null` is
 *   honest; handing back a texture and calling it a preview would not be.
 * - **Modern files with no thumbnail entry**, e.g. one written by a tool
 *   other than SketchUp.
 *
 * A malformed container still throws {@link SkpParseError}, matching the
 * rest of the library.
 *
 * @param buffer - The raw file contents as an ArrayBuffer or Uint8Array (including Node.js Buffer)
 * @param options - Optional progress/log callbacks
 */
export declare function extractThumbnail(buffer: BinaryInput, options?: ParseOptions): SkpThumbnail | null;
