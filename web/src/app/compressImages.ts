// Tools > Compress Images…, as Vectorworks has it: bitmap images saved again with JPEG compression so
// the file gets smaller, either the selected ones (with those in selected groups) or every one on the
// drawing's layers. Each image keeps its record, place, size, class and attributes; only its picture
// becomes a JPEG, which can lose fine detail. A JPEG already stays as it is, and so does a picture
// that wouldn't get smaller. A picture with clear parts can't be a JPEG (it has none), so it is saved
// as a smaller PNG instead: scaled down to the detail its drawn size can show, or failing that with
// its colours cut to a palette of 256. A picture with an alpha channel that is fully opaque tries both ways and keeps the smaller. Image resources (image fills and textures) aren't compressed.
// One undo step.

import { imageBytes, type ObjectInfo, type Shape } from "@rodeo.build/vwx";
import { attempt } from "./commands.ts";
import { pngPalette, smallest } from "./pngQuantise.ts";
import { store } from "./state.ts";
import { errorMessage, toast } from "./toast.ts";
import { toolPrefs } from "./toolPrefs.ts";

/** JPEG quality, near the normal quality Vectorworks' image records name */
const QUALITY = 0.8;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** An image object, its shape (imageBytes reads its picture) and the picture's kind and size as stored. */
interface Found {
  readonly o: ObjectInfo;
  readonly shape: Shape;
  readonly mime: string;
  readonly length: number;
}

/** A picture compressed, or why it stays. */
type Outcome =
  | { readonly bytes: Uint8Array; readonly width: number; readonly height: number; readonly mime: "image/jpeg" | "image/png"; readonly how?: "scaled" | "palette" }
  | "jpeg"
  | "larger";

/** The most detail a clear picture keeps when it is scaled down to its drawn size, in dots an inch on paper */
const PNG_DPI = 150;

export async function compressImagesDialog(): Promise<void> {
  if (!store.session) return;
  const selected = imagesOf(false);
  const v = await toolPrefs(
    "Compress Images",
    [
      {
        kind: "choice",
        key: "apply",
        label: "Apply JPEG Compression to",
        value: selected.length ? "selected" : "all",
        options: [
          { value: "selected", label: "Selected Bitmaps" },
          { value: "all", label: "All Bitmaps" },
        ],
      },
    ],
    "Bitmap images are saved again as JPEGs to make the file smaller; fine detail can be lost. Images with clear parts are saved as smaller PNGs (scaled down, or with fewer colours). Images that are JPEGs already or wouldn't get smaller stay as they are. Image resources (image fills and textures) aren't compressed.",
  );
  if (!v) return;
  const all = v.choice("apply") === "all";
  const found = all ? imagesOf(true) : selected;
  if (!found.length) {
    toast(all ? "The drawing has no bitmap images to compress." : "Select the bitmap images to compress, or apply it to all of them.", "info");
    return;
  }
  const done: { readonly f: Found; readonly to: Exclude<Outcome, string> }[] = [];
  const kept = { jpeg: 0, larger: 0 };
  try {
    for (const f of found) {
      const r = await compressed(f, paperWidth(f));
      if (typeof r === "string") kept[r]++;
      else done.push({ f, to: r });
    }
  } catch (err) {
    toast(`Compress Images failed: ${errorMessage(err)}`);
    return;
  }
  const changed = done.length
    ? attempt("Compress Images", (s) =>
        s.batch(() => {
          for (const { f, to } of done) {
            const b = f.o.shape?.bbox;
            if (!b) continue;
            s.setGeometry(f.o.id, { kind: "image", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, bytes: to.bytes, mime: to.mime, width: to.width, height: to.height });
          }
        }),
      )
    : null;
  if (done.length && !changed) return;
  const before = done.reduce((n, d) => n + d.f.length, 0);
  const after = done.reduce((n, d) => n + d.to.bytes.length, 0);
  const why = [
    kept.jpeg ? `${kept.jpeg} a JPEG already` : "",
    kept.larger ? `${kept.larger} no smaller as a JPEG or PNG` : "",
  ].filter(Boolean);
  const pngs = done.filter((d) => d.to.mime === "image/png");
  const scaled = pngs.filter((d) => d.to.how === "scaled").length;
  const how = pngs.length
    ? ` ${count(pngs.length)} with clear parts ${pngs.length === 1 ? "was" : "were"} saved as ${pngs.length === 1 ? "a smaller PNG" : "smaller PNGs"}${
        scaled === pngs.length ? " scaled down to the size drawn" : scaled ? ` (${scaled} scaled down to the size drawn, the rest with 256 colours)` : " with 256 colours"
      }, as a JPEG has no clear parts.`
    : "";
  const left = why.length ? ` Left as ${found.length - done.length === 1 ? "it was" : "they were"}: ${why.join(", ")}.` : "";
  toast(
    done.length
      ? `Compressed ${count(done.length)}: ${size(before)} down to ${size(after)}.${how}${left}`
      : `No image was compressed.${left}`,
    "info",
  );
}

const count = (n: number): string => `${n} ${n === 1 ? "image" : "images"}`;

/** A file's size in KB, or MB from a megabyte. */
export function size(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The image objects on the drawing's layers: all of them, or the selected ones and those inside selected groups. */
function imagesOf(all: boolean): Found[] {
  const s = store.session;
  if (!s) return [];
  const objects = s.doc.layers().flatMap((l) => s.doc.objects(l.id));
  const picked = new Set(store.selection);
  if (!all) {
    for (let grew = true; grew; ) {
      grew = false;
      for (const o of objects) {
        if (o.parentId !== null && picked.has(o.parentId) && !picked.has(o.id)) {
          picked.add(o.id);
          grew = true;
        }
      }
    }
  }
  return objects.flatMap((o) => {
    const sh = o.shape;
    const length = sh?.heldImage?.length ?? sh?.image?.length ?? 0;
    if (sh?.kind !== "image" || !length || !sh.imageMime || !(all || picked.has(o.id))) return [];
    return [{ o, shape: sh, mime: sh.imageMime, length }];
  });
}

/** How wide `f` is drawn on paper, mm: its width in the drawing over its layer's scale (0 when that is not known). */
function paperWidth(f: Found): number {
  const b = f.o.shape?.bbox;
  const layer = store.session?.doc.layers().find((l) => l.id === f.o.layerId);
  const scale = layer?.kind === "design" && layer.scale > 0 ? layer.scale : 1;
  return b ? Math.abs(b.x1 - b.x0) / scale : 0;
}

/** `f`'s picture as a JPEG, or a PNG when it has clear parts, or why it stays as it is; `paperMm` is its drawn width on paper. */
async function compressed(f: Found, paperMm: number): Promise<Outcome> {
  if (f.mime === "image/jpeg") return "jpeg";
  // a big drawing's picture is read back from its file (imageBytes)
  const bytes = await imageBytes(f.shape);
  if (!bytes) throw new Error("an image's picture could not be read.");
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: f.mime }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) throw new Error("the browser could not draw the image.");
    g.drawImage(bitmap, 0, 0);
    const mayBe = mayBeClear(bytes);
    if (mayBe && hasClear(g, canvas.width, canvas.height)) return clearPicture(bytes, bitmap, canvas, g, paperMm);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
    if (!blob) throw new Error("the browser could not make a JPEG.");
    const jpeg: Outcome = blob.size < bytes.length ? { bytes: new Uint8Array(await blob.arrayBuffer()), width: bitmap.width, height: bitmap.height, mime: "image/jpeg" } : "larger";
    // an alpha channel that is fully opaque: the PNG route (scaled to the drawn size, or a palette) may beat the JPEG, which never scales down
    if (!mayBe) return jpeg;
    const png = await clearPicture(bytes, bitmap, canvas, g, paperMm);
    return smallest(jpeg, png);
  } finally {
    bitmap.close();
  }
}

/** A smaller PNG of a picture with clear parts: scaled down to PNG_DPI at its drawn size if that is smaller, else with a palette of 256 colours, else "larger". */
async function clearPicture(bytes: Uint8Array, bitmap: ImageBitmap, canvas: HTMLCanvasElement, g: CanvasRenderingContext2D, paperMm: number): Promise<Outcome> {
  let width = bitmap.width;
  let height = bitmap.height;
  let how: "scaled" | "palette" = "palette";
  const wanted = paperMm > 0 ? Math.max(1, Math.round((paperMm / 25.4) * PNG_DPI)) : width;
  if (wanted < width) {
    // drawn at the size the picture is shown, so a smaller copy loses nothing the drawing can show
    width = wanted;
    height = Math.max(1, Math.round((bitmap.height * wanted) / bitmap.width));
    const small = document.createElement("canvas");
    small.width = width;
    small.height = height;
    const sg = small.getContext("2d", { willReadFrequently: true });
    if (!sg) throw new Error("the browser could not draw the image.");
    sg.imageSmoothingQuality = "high";
    sg.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => small.toBlob(resolve, "image/png"));
    if (blob && blob.size < bytes.length) return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height, mime: "image/png", how: "scaled" };
    const png = await pngPalette(sg.getImageData(0, 0, width, height).data, width, height);
    return png.length < bytes.length ? { bytes: png, width, height, mime: "image/png", how: "palette" } : "larger";
  }
  const png = await pngPalette(g.getImageData(0, 0, canvas.width, canvas.height).data, width, height);
  return png.length < bytes.length ? { bytes: png, width, height, mime: "image/png", how } : "larger";
}

/** Whether a PNG can hold clear pixels: an alpha channel (colour types 4 and 6) or a tRNS chunk. Anything else is read pixel by pixel. */
function mayBeClear(b: Uint8Array): boolean {
  if (b.length < 33 || PNG_SIGNATURE.some((v, i) => b[i] !== v)) return true;
  const colourType = b[25];
  if (colourType === 4 || colourType === 6) return true;
  for (let at = 8; at + 8 <= b.length; ) {
    const length = ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
    const type = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]);
    if (type === "tRNS") return true;
    if (type === "IDAT" || type === "IEND") return false;
    at += 12 + length;
  }
  return false;
}

/** Whether any pixel drawn on `g` is less than opaque, read a band of rows at a time. */
function hasClear(g: CanvasRenderingContext2D, width: number, height: number): boolean {
  const band = Math.max(1, Math.floor(4_000_000 / Math.max(1, width)));
  for (let y = 0; y < height; y += band) {
    const px = g.getImageData(0, y, width, Math.min(band, height - y)).data;
    for (let i = 3; i < px.length; i += 4) if (px[i] < 255) return true;
  }
  return false;
}
