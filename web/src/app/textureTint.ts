// A texture's picture as Vectorworks shows it: its image, multiplied by the filter colour when the texture has its
// filter on (ResourceInfo.shaders.color.filtered: a black laminate is a pale wood image under a dark filter).

import type { ResourceInfo } from "@rodeo.build/vwx";

/** The colour a texture's image is multiplied by, or null when it shows as it is. */
export function tintOf(res: Pick<ResourceInfo, "shaders">): string | null {
  const c = res.shaders?.color;
  return c?.filtered && c.rgb && c.rgb.toLowerCase() !== "#ffffff" ? c.rgb.toLowerCase() : null;
}

/**
 * Whether a texture without an image takes its colour from its preview picture: its colour shader is a pattern (Noise,
 * Bricks, …) or none of its shaders read. A preview is a lit, shiny swatch, always paler than the texture, so a Plain
 * colour shows as it is written, and a texture with shaders but none for its colour shows the object's own colour.
 */
export function colourFromPreview(res: Pick<ResourceInfo, "shaders">): boolean {
  const s = res.shaders;
  if (!s || !Object.keys(s).length) return true;
  return !!s.color && !(s.color.kind === "Plain" && s.color.rgb);
}

/** `img` multiplied by `rgb`, its transparency kept. */
export function tinted(img: ImageBitmap, rgb: string): OffscreenCanvas {
  const out = new OffscreenCanvas(img.width, img.height);
  const g = out.getContext("2d");
  if (!g) return out;
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = "multiply";
  g.fillStyle = rgb;
  g.fillRect(0, 0, img.width, img.height);
  g.globalCompositeOperation = "destination-in";
  g.drawImage(img, 0, 0);
  return out;
}

/** A texture's image decoded, its filter colour in it. */
export async function textureBitmap(res: Pick<ResourceInfo, "shaders" | "imageMime"> & { image: Uint8Array }): Promise<ImageBitmap> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(res.image)], { type: res.imageMime ?? "" }));
  const rgb = tintOf(res);
  if (!rgb) return bitmap;
  const out = tinted(bitmap, rgb).transferToImageBitmap();
  bitmap.close();
  return out;
}
