// The screenshot a bug report can carry: the editor's window as the user sees it, drawn from the
// page itself (modern-screenshot, loaded the first time it is needed), so no permission prompt.
// Whatever `leaveOut` names (the report's own dialog) is left out. The 3D view keeps no picture
// between frames, so it is drawn once more and read straight after, and the copy is given that.
// A picture that comes out one colour (a blank drawing: WebKit once gave an all-black one for the
// 3D view at 2.5x) is not sent: the 3D view alone is taken instead, then the 2D one, and if those
// are blank too there is no picture (null), and the report goes without one.

import { appContext } from "../../app/ext.ts";
import { store } from "../../app/state.ts";
import { oneColour } from "./pictureCheck.ts";

/** the picture's longest side, px */
const MAX_SIDE = 2400;
const QUALITY = 0.82;
/** the longest side a picture is looked at on, px: enough to see whether it is blank */
const LOOK_SIDE = 160;

export async function captureWorkspace(leaveOut: (el: Element) => boolean): Promise<Blob | null> {
  const ctx = appContext();
  const view3d = store.view3d ? ctx?.view3d() : null;
  const gl = view3d?.domElement ?? null;
  const whole = await drawWindow(leaveOut, gl, view3d ?? null);
  if (whole && !(await isOneColour(whole))) return whole;
  console.warn("openvwx: the screenshot came out one colour; the view alone is taken instead");
  // drawn again so the copy, made in this task, has a picture to take
  view3d?.renderNow();
  const view = await viewOnly(gl ?? ctx?.canvas ?? null);
  if (!view || (await isOneColour(view))) return null;
  return view;
}

/** The window drawn from the page, or null when the page could not be drawn. */
async function drawWindow(leaveOut: (el: Element) => boolean, gl: HTMLCanvasElement | null, view3d: { renderNow(): void } | null): Promise<Blob | null> {
  if (gl && view3d) {
    view3d.renderNow();
    // read in the same task as the draw; the copy asks the canvas for its picture later
    const shot = gl.toDataURL("image/png");
    gl.toDataURL = () => shot;
  }
  // a copied menu goes back to its first choice, so each says what it shows for its copy to be set to
  const menus = [...document.querySelectorAll("select")];
  for (const menu of menus) menu.dataset.shows = menu.value;
  try {
    const { domToBlob } = await import("modern-screenshot");
    const scale = Math.min(window.devicePixelRatio || 1, MAX_SIDE / Math.max(window.innerWidth, window.innerHeight));
    return await domToBlob(document.body, {
      type: "image/jpeg",
      quality: QUALITY,
      scale,
      font: false,
      timeout: 5000,
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      filter: (node) => !(node instanceof Element && leaveOut(node)),
      onCloneNode: (copy) => {
        if (copy instanceof Element) showChoices(copy);
      },
    });
  } catch (err) {
    console.warn("openvwx: the window could not be drawn for a screenshot", err);
    return null;
  } finally {
    if (gl) delete (gl as { toDataURL?: unknown }).toDataURL;
    for (const menu of menus) delete menu.dataset.shows;
  }
}

/** Marks the choice each copied menu shows, as an attribute: the picture is made from the copy's markup. */
function showChoices(copy: Element): void {
  for (const menu of copy.querySelectorAll<HTMLSelectElement>("select[data-shows]"))
    for (const option of menu.options) option.toggleAttribute("selected", option.value === menu.dataset.shows);
}

/** True when the picture is one colour; one that cannot be read to tell is taken as a real picture. */
async function isOneColour(blob: Blob): Promise<boolean> {
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, LOOK_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const small = document.createElement("canvas");
    small.width = w;
    small.height = h;
    const g = small.getContext("2d", { willReadFrequently: true });
    if (!g) return false;
    g.drawImage(bmp, 0, 0, w, h);
    const data = g.getImageData(0, 0, w, h).data;
    bmp.close();
    return oneColour(data, w);
  } catch {
    return false;
  }
}

/** The drawing's view on its own, scaled to fit. */
function viewOnly(canvas: HTMLCanvasElement | null): Promise<Blob | null> {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return Promise.resolve(null);
  const k = Math.min(1, MAX_SIDE / Math.max(canvas.width, canvas.height));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(canvas.width * k));
  out.height = Math.max(1, Math.round(canvas.height * k));
  const g = out.getContext("2d");
  if (!g) return Promise.resolve(null);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(canvas, 0, 0, out.width, out.height);
  return new Promise((resolve) => out.toBlob(resolve, "image/jpeg", QUALITY));
}
