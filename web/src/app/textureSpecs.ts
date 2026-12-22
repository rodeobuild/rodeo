// A model's pictures made ready to be a drawing's textures: each opened, recoloured or masked where its material says,
// its average colour and its two previews. The same on the page and in a worker (textureAside.ts), where the canvas is an
// OffscreenCanvas.

import type { MeshTexture } from "@rodeo.build/format";
import type { ImageTextureSpec } from "@rodeo.build/vwx";
import { alphaMaskPixels, averageOf, colorizePixels } from "@rodeo.build/raster/textureMaths";

/** the squares a texture's previews are drawn in, large then small */
const PREVIEW_SIDES = [256, 64];
/** the quality a picture is encoded again with, as a JPEG */
const JPEG_QUALITY = 0.92;

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A clear canvas and its pen; `read` for one whose pixels are read back. */
function canvasOf(width: number, height: number, read = false): { c: Canvas; g: Pen } {
  let c: Canvas;
  if (typeof document === "undefined") c = new OffscreenCanvas(width, height);
  else {
    c = document.createElement("canvas");
    c.width = width;
    c.height = height;
  }
  const g = c.getContext("2d", read ? { willReadFrequently: true } : undefined) as Pen | null;
  if (!g) throw new Error("the browser gives no canvas");
  return { c, g };
}

/** The canvas as a PNG or JPEG file's bytes. `now` is for a small one on the page: toBlob waits for the page to be idle. */
async function bytesOf(c: Canvas, mime: ImageTextureSpec["mime"], now = false): Promise<Uint8Array> {
  if (now && "toDataURL" in c) {
    const url = c.toDataURL(mime);
    const bin = atob(url.slice(url.indexOf(",") + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  const blob = "convertToBlob" in c ? await c.convertToBlob({ type: mime, quality: JPEG_QUALITY }) : await new Promise<Blob | null>((done) => c.toBlob(done, mime, JPEG_QUALITY));
  if (!blob) throw new Error("the texture couldn't be encoded");
  return new Uint8Array(await blob.arrayBuffer());
}

/** `t` as addImageTexture takes it, its width in millimetres, recoloured where it is colorized; null for one the browser can't open. */
export async function textureSpec(t: MeshTexture, mm: number): Promise<ImageTextureSpec | null> {
  try {
    let bitmap = await createImageBitmap(new Blob([t.image as BlobPart], { type: t.mime }));
    let image = t.image;
    // a texture its alpha cuts out takes a mask of that alpha (none when the image is opaque throughout)
    const mask = t.cutout ? await alphaMask(bitmap, t.cutoff) : undefined;
    // a drawing keeps PNG and JPEG: a WebP, GIF or BMP comes in as a PNG
    const mime = t.mime === "image/jpeg" ? "image/jpeg" : "image/png";
    if (t.mime !== mime) {
      const { c, g } = canvasOf(bitmap.width, bitmap.height);
      g.drawImage(bitmap, 0, 0);
      image = await bytesOf(c, mime);
    }
    if (t.colorize) {
      image = await colorized(bitmap, mime, t.colorize);
      bitmap.close();
      bitmap = await createImageBitmap(new Blob([image as BlobPart], { type: mime }));
    }
    const { width, height } = bitmap;
    // the whole image fitted in each square, as the Resources tiles show a texture
    const previews: Uint8Array[] = [];
    for (const side of PREVIEW_SIDES) {
      const { c, g } = canvasOf(side, side);
      const k = Math.min(side / width, side / height);
      g.drawImage(bitmap, (side - width * k) / 2, (side - height * k) / 2, width * k, height * k);
      previews.push(await bytesOf(c, "image/png", true));
    }
    const color = averageColor(bitmap);
    bitmap.close();
    return { image, mime, width, height, size: t.size * mm, color, previews: { large: previews[0]!, small: previews[1]! }, ...(mask ? { mask } : {}) };
  } catch {
    return null;
  }
}

/**
 * An image's alpha as a texture's mask: a PNG its size, white where the image is solid, black where it is clear and
 * grey between; with a `cutoff` (0 to 1), white where the alpha reaches it and black below, so the mask cuts where the
 * file says. Undefined when no pixel is cut (every one opaque, or at or above the cutoff), or the browser can't encode it.
 */
async function alphaMask(bitmap: ImageBitmap, cutoff?: number): Promise<ImageTextureSpec["mask"] | undefined> {
  const { width, height } = bitmap;
  try {
    const { c, g } = canvasOf(width, height, true);
    g.drawImage(bitmap, 0, 0);
    const px = g.getImageData(0, 0, width, height);
    const mask = alphaMaskPixels(px.data, cutoff);
    if (!mask) return undefined;
    px.data.set(mask);
    g.putImageData(px, 0, 0);
    return { image: await bytesOf(c, "image/png"), mime: "image/png", width, height };
  } catch (err) {
    // no canvas or no PNG of it: the texture goes without its mask; a canvas that can't be read is the texture's failure
    if (err instanceof DOMException) throw err;
    return undefined;
  }
}

/**
 * An image recoloured as SketchUp colorizes a texture, encoded as it was: each pixel's hue, lightness
 * and saturation moved by the difference between the colour's and the image's average ("shift"), or
 * its hue and saturation the colour's and its lightness moved so ("tint").
 */
async function colorized(bitmap: ImageBitmap, mime: ImageTextureSpec["mime"], how: NonNullable<MeshTexture["colorize"]>): Promise<Uint8Array> {
  const { width, height } = bitmap;
  const { c, g } = canvasOf(width, height, true);
  g.drawImage(bitmap, 0, 0);
  const data = g.getImageData(0, 0, width, height);
  data.data.set(colorizePixels(data.data, how, averageColor(bitmap)));
  g.putImageData(data, 0, 0);
  return bytesOf(c, mime);
}

/** An image's average colour, from it drawn 16 pixels across (averageOf), its see-through pixels counting for less. */
function averageColor(bitmap: ImageBitmap): [number, number, number] {
  const { g } = canvasOf(16, 16, true);
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, 16, 16);
  return averageOf(g.getImageData(0, 0, 16, 16).data);
}
