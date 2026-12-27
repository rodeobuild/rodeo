// A sponsor's logo, in the picture made for the page's theme: most logos come in two, one for dark
// backgrounds and one for light, and the wrong one can be invisible (white on white). With both, both
// are in the page and logo.css shows the theme's, so changing the theme needs no script.

import "./logo.css";

export interface LogoPictures {
  readonly image: string | null;
  readonly imageLight?: string | null;
}

function isWebUrl(text: string | null | undefined): text is string {
  try {
    return /^https?:$/.test(new URL(text ?? "").protocol);
  } catch {
    return false;
  }
}

function picture(src: string, cls: string, alt: string): HTMLImageElement {
  const img = document.createElement("img");
  img.className = cls;
  img.alt = alt;
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.src = src;
  return img;
}

/** The logo as pictures of class `cls`: none, one for both themes, or one for each. `alt` is empty where the name stands beside it. */
export function logoPictures(logo: LogoPictures, cls: string, alt = ""): HTMLImageElement[] {
  const dark = isWebUrl(logo.image) ? logo.image : null;
  const light = isWebUrl(logo.imageLight) ? logo.imageLight : null;
  if (dark && light) return [picture(dark, `${cls} logo-on-dark`, alt), picture(light, `${cls} logo-on-light`, alt)];
  const one = dark ?? light;
  return one ? [picture(one, cls, alt)] : [];
}

/** The logo for a background that is light in every theme (the guest bar's orange). */
export function logoOnLight(logo: LogoPictures, cls: string): HTMLImageElement[] {
  return logoPictures({ image: isWebUrl(logo.imageLight) ? logo.imageLight : logo.image }, cls);
}
