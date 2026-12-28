// View › Match Photo…: pick a photo, drag two lines along X edges and two along Y edges and a dot onto
// the drawing's origin, give one length, and the 3D view's camera stands where the photographer stood,
// with the photo behind the model (view3d.ts matchPhoto) and kept as a Renderworks camera. The maths is
// photoMatch.ts. After SketchCraft's Match Photo (MIT License, Copyright (c) 2026 Jason Sutter).

import "./matchPhoto.css";
import { formatLength, parseLength, unitLabel } from "@rodeo.build/vwx/units";
import { attempt } from "./commands.ts";
import { h } from "./dom.ts";
import { appContext } from "./ext.ts";
import { headOf, pictureKindOf, undecodablePicture } from "./fileKinds.ts";
import { showDialog } from "./menubar.ts";
import { distanceFor, eye, roll, solve, target, type Face, type Line, type Pair, type PhotoCamera, type Px, type Vec, type Wrong } from "./photoMatch.ts";
import { setViz, store } from "./state.ts";
import { errorMessage, toast } from "./toast.ts";

/** HEIC is read where the browser can read it; elsewhere the message says to save it as JPEG */
const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
/** the photo is matched and shown at no more than this many pixels on its longer side */
const MOST_PX = 2560;
/** how near a handle's middle a press takes hold of it, screen px: with a mouse, and with a finger */
const REACH_PX = 10;
const FINGER_PX = 22;
/** the magnifier: its width, and how many screen px a photo px is shown at least */
const LOUPE_PX = 128;
const LOUPE_ZOOM = 4;
const SVG = "http://www.w3.org/2000/svg";

const WRONG: Readonly<Record<Wrong, string>> = {
  parallel: "Lines of one colour must not be parallel in the photo.",
  perspective: "These lines don't make a perspective.",
};

interface Matched {
  readonly camera: PhotoCamera;
  readonly distance: number;
}

/** Asks for a photo, then matches the 3D view to it. */
export function matchPhotoCommand(): void {
  const input = h("input", { attrs: { type: "file", accept: ACCEPT, "aria-label": "Photo" }, hidden: true });
  document.body.append(input);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (file) void matchFile(file);
  });
  input.addEventListener("cancel", () => input.remove());
  input.click();
}

/** The photo as it is matched: turned as its orientation says, no larger than MOST_PX. */
async function readPhoto(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const k = Math.min(1, MOST_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = h("canvas", { attrs: { width: String(Math.max(1, Math.round(bitmap.width * k))), height: String(Math.max(1, Math.round(bitmap.height * k))) } });
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("the picture could not be drawn");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close();
  }
}

async function matchFile(file: File): Promise<void> {
  const doc = store.session?.doc;
  const ctx = appContext();
  if (!doc || !ctx) return;
  let photo: HTMLCanvasElement;
  try {
    photo = await readPhoto(file);
  } catch (err) {
    toast(undecodablePicture(pictureKindOf(await headOf(file))) ?? `Could not read ${file.name}: ${errorMessage(err)}`);
    return;
  }
  const units = doc.info.units;
  const picker = photoPicker(photo, units);
  const found = await showDialog<Matched>({
    title: "Match Photo",
    okLabel: "Match",
    cls: "match-photo",
    body: picker.body,
    check: picker.check,
  });
  picker.close();
  if (!found || store.session?.doc !== doc) return;
  const view = await ctx.show3d();
  if (!view || store.session?.doc !== doc) return;
  // the photo is behind the model in the drawn modes, seen through a perspective lens that may roll and tilt
  if (["realistic", "pathtraced", "ai"].includes(ctx.renderMode())) ctx.setRenderMode("shaded");
  setViz({ projection: "perspective", twoPoint: false });
  const { camera, distance } = found;
  const from = eye(camera, distance);
  const to = target(camera, distance);
  view.matchPhoto([...from], [...to], { image: photo, width: photo.width, height: photo.height, fov: camera.fov, roll: roll(camera) }, () => store.session?.doc === doc);
  keepCamera(file.name, from, to, camera.fov, photo.width / photo.height);
}

/** The match kept as a Renderworks camera named after the photo, as the Camera tool makes one (one undo step). */
function keepCamera(file: string, from: Vec, to: Vec, fov: number, aspect: number): void {
  const layers = store.session?.doc.layers() ?? [];
  const layer = layers.find((l) => l.id === store.activeLayerId && l.kind === "design") ?? layers.find((l) => l.kind === "design");
  if (!layer) return;
  attempt("Match Photo", (s) =>
    s.batch(() => {
      const stem = file.replace(/\.[^.]*$/, "").trim() || "Photo";
      const taken = new Set(s.doc.cameras().map((c) => c.name));
      let name = stem;
      for (let n = 2; taken.has(name); n++) name = `${stem} ${n}`;
      const id = s.addCamera(layer.id, [...from], [...to], store.activeClassIndex);
      const record = s.doc.records(id).find((r) => r.parametric);
      if (!record) return;
      // a camera's angle spans its picture's width
      const across = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * aspect) * 180) / Math.PI;
      const fields = { Name: name, __PrevName: name, ViewAngle: across, AspectCustom: aspect };
      const has = new Set(record.fields.map((f) => f.name));
      s.setRecordFields(record.format, [{ id, fields: Object.fromEntries(Object.entries(fields).filter(([k]) => has.has(k))) }]);
    }),
  );
}

type Handle = { readonly line: number; readonly end: 0 | 1 } | "origin" | "tag";

/** The dialog's body: the photo with its lines to drag, and the known length. */
function photoPicker(photo: HTMLCanvasElement, units: string | undefined): { body: Node[]; check: () => { value: Matched } | { error: string; focus?: HTMLElement }; close: () => void } {
  const { width: pw, height: ph } = photo;
  const at = (x: number, y: number): [number, number] => [x * pw, y * ph];
  const line = (a: [number, number], b: [number, number]): [number, number, number, number] => [...at(...a), ...at(...b)];
  // as a building seen from near its corner at the origin: X runs to the right, Y to the left
  const lines = [line([0.53, 0.78], [0.85, 0.68]), line([0.53, 0.38], [0.85, 0.35]), line([0.47, 0.78], [0.15, 0.68]), line([0.47, 0.38], [0.15, 0.35])];
  /** the line of known length; until it is moved by its label, it is the first red line */
  let own: [number, number, number, number] | null = null;
  const known = (): [number, number, number, number] => own ?? lines[0];
  let origin = at(0.5, 0.8);

  const imperial = ["in", "ft", "yd", "mi"].includes(unitLabel(units));
  const length = h("input", { cls: "menu-dialog-input", value: formatLength(imperial ? 3048 : 3000, units), attrs: { type: "text", inputmode: "decimal", "aria-label": "Known length" } });
  const face = h(
    "select",
    { cls: "menu-dialog-input", attrs: { "aria-label": "Face" } },
    ...(["front", "side", "floor"] as const).map((f) => h("option", { text: { front: "Front (X)", side: "Side (Y)", floor: "Floor" }[f], attrs: { value: f } })),
  );

  const svg = document.createElementNS(SVG, "svg");
  const loupe = h("canvas", { cls: "match-photo-loupe", attrs: { width: String(LOUPE_PX * 2), height: String(LOUPE_PX * 2), "aria-hidden": "true" }, hidden: true });
  photo.className = "match-photo-picture";
  const stage = h("div", { cls: "match-photo-stage" }, photo);
  stage.style.aspectRatio = `${pw} / ${ph}`;
  stage.append(svg, loupe);

  const make = <K extends keyof SVGElementTagNameMap>(tag: K, cls: string): SVGElementTagNameMap[K] => {
    const el = document.createElementNS(SVG, tag);
    el.setAttribute("class", cls);
    svg.append(el);
    return el;
  };
  const set = (el: Element, attrs: Record<string, number | string>): void => {
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  };
  const drawn = (kind: string, letter: string | null) => ({
    under: make("line", `match-photo-under ${kind}`),
    line: make("line", `match-photo-line ${kind}`),
    ends: [make("circle", `match-photo-end ${kind}`), make("circle", `match-photo-end ${kind}`)],
    letter: letter === null ? null : make("text", `match-photo-letter ${kind}`),
    text: letter ?? "",
  });
  // the purple line lies under the red one it starts on
  const purple = drawn("is-known", null);
  const marks = [drawn("is-x", "X"), drawn("is-x", "X"), drawn("is-y", "Y"), drawn("is-y", "Y")];
  const tag = make("rect", "match-photo-tag");
  const tagText = make("text", "match-photo-tag-text");
  const dot = make("circle", "match-photo-origin");

  /** where the photo lies in the stage: screen px = corner + photo px × scale */
  const place = (): { x: number; y: number; scale: number; w: number; h: number } => {
    const w = stage.clientWidth;
    const hgt = stage.clientHeight;
    const scale = Math.min(w / pw, hgt / ph) || 1;
    return { x: (w - pw * scale) / 2, y: (hgt - ph * scale) / 2, scale, w, h: hgt };
  };
  const onScreen = (p: Px, f = place()): [number, number] => [f.x + p[0] * f.scale, f.y + p[1] * f.scale];
  const tagAt = (f = place()): [number, number] => {
    const l = known();
    return onScreen([(l[0] + l[2]) / 2, (l[1] + l[3]) / 2], f);
  };

  const paint = (): void => {
    const f = place();
    const put = (m: ReturnType<typeof drawn>, l: Line, ends: boolean): void => {
      const a = onScreen([l[0], l[1]], f);
      const b = onScreen([l[2], l[3]], f);
      for (const el of [m.under, m.line]) set(el, { x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
      m.ends.forEach((el, i) => {
        set(el, { cx: (i ? b : a)[0], cy: (i ? b : a)[1], r: 6 });
        el.style.display = ends ? "" : "none";
      });
      if (m.letter) {
        // past the end the axis runs to
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        set(m.letter, { x: b[0] + ((b[0] - a[0]) / long) * 16, y: b[1] + ((b[1] - a[1]) / long) * 16 });
        m.letter.textContent = m.text;
      }
    };
    put(purple, known(), own !== null);
    marks.forEach((m, i) => put(m, lines[i], true));
    const [tx, ty] = tagAt(f);
    tagText.textContent = length.value.trim() || "?";
    set(tagText, { x: tx, y: ty });
    const wide = (tagText.getComputedTextLength() || 24) + 12;
    set(tag, { x: tx - wide / 2, y: ty - 10, width: wide, height: 20, rx: 6 });
    const [ox, oy] = onScreen(origin, f);
    set(dot, { cx: ox, cy: oy, r: 7 });
  };

  const magnify = (p: Px): void => {
    const f = place();
    const ctx = loupe.getContext("2d")!;
    const zoom = Math.max(LOUPE_ZOOM * f.scale, 2);
    const size = loupe.width;
    const span = LOUPE_PX / zoom;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(photo, p[0] - span / 2, p[1] - span / 2, span, span, 0, 0, size, size);
    // a cross, light over dark, open in the middle
    for (const [colour, wide] of [["#000", 4], ["#fff", 2]] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = wide;
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(size / 2 + dx * 8, size / 2 + dy * 8);
        ctx.lineTo(size / 2 + dx * size, size / 2 + dy * size);
      }
      ctx.stroke();
    }
    // above the pointer, or below it near the top, and inside the stage
    const [x, y] = onScreen(p, f);
    const gap = 24;
    const top = y - LOUPE_PX - gap >= 0 ? y - LOUPE_PX - gap : y + gap;
    loupe.style.left = `${Math.min(Math.max(0, x - LOUPE_PX / 2), Math.max(0, f.w - LOUPE_PX))}px`;
    loupe.style.top = `${top}px`;
    loupe.hidden = false;
  };

  const spot = (handle: Exclude<Handle, "tag">): Px => {
    if (handle === "origin") return origin;
    const l = handle.line === 4 ? known() : lines[handle.line];
    return [l[handle.end * 2], l[handle.end * 2 + 1]];
  };
  const under = (x: number, y: number, finger: boolean): Handle | null => {
    const f = place();
    const all: Exclude<Handle, "tag">[] = ["origin"];
    for (const l of own ? [0, 1, 2, 3, 4] : [0, 1, 2, 3]) all.push({ line: l, end: 0 }, { line: l, end: 1 });
    let best: Handle | null = null;
    let near = finger ? FINGER_PX : REACH_PX;
    for (const handle of all) {
      const [hx, hy] = onScreen(spot(handle), f);
      const d = Math.hypot(hx - x, hy - y);
      if (d <= near) [best, near] = [handle, d];
    }
    if (best) return best;
    const [tx, ty] = tagAt(f);
    return Math.abs(x - tx) <= Math.max(Number(tag.getAttribute("width")) / 2, finger ? FINGER_PX : 0) && Math.abs(y - ty) <= (finger ? FINGER_PX : 10) ? "tag" : null;
  };

  /** the drag under way: its handle, and where the pointer and the handle (or line) were when it began */
  let drag: { readonly id: number; readonly handle: Handle; readonly from: Px; readonly was: readonly number[] } | null = null;
  const local = (e: PointerEvent): [number, number] => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  svg.addEventListener("pointerdown", (e) => {
    if (drag || e.button !== 0) return;
    const [x, y] = local(e);
    const handle = under(x, y, e.pointerType === "touch");
    if (!handle) return;
    e.preventDefault();
    svg.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, handle, from: [x, y], was: handle === "tag" ? [...known()] : [...spot(handle)] };
    if (handle !== "tag") magnify(spot(handle));
    // the message was about where the lines were
    stage.dispatchEvent(new Event("change", { bubbles: true }));
  });
  svg.addEventListener("pointermove", (e) => {
    const [x, y] = local(e);
    if (!drag) {
      svg.style.cursor = under(x, y, false) ? "grab" : "";
      return;
    }
    if (e.pointerId !== drag.id) return;
    const { scale } = place();
    // the handle moves as the pointer does, not to under it: a finger doesn't cover what it places
    const dx = (x - drag.from[0]) / scale;
    const dy = (y - drag.from[1]) / scale;
    const clamp = (v: number, most: number): number => Math.min(most, Math.max(0, v));
    const { handle, was } = drag;
    if (handle === "tag") {
      // the whole line, kept inside the photo
      const mx = Math.min(pw - Math.max(was[0], was[2]), Math.max(-Math.min(was[0], was[2]), dx));
      const my = Math.min(ph - Math.max(was[1], was[3]), Math.max(-Math.min(was[1], was[3]), dy));
      if (own || Math.hypot(dx, dy) * scale > 3) own = [was[0] + mx, was[1] + my, was[2] + mx, was[3] + my];
    } else {
      const p: [number, number] = [clamp(was[0] + dx, pw), clamp(was[1] + dy, ph)];
      if (handle === "origin") origin = p;
      else {
        const l = handle.line === 4 ? known() : lines[handle.line];
        l[handle.end * 2] = p[0];
        l[handle.end * 2 + 1] = p[1];
      }
      magnify(p);
    }
    paint();
  });
  const drop = (e: PointerEvent): void => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    loupe.hidden = true;
  };
  svg.addEventListener("pointerup", drop);
  svg.addEventListener("pointercancel", drop);
  length.addEventListener("input", paint);
  const watch = new ResizeObserver(paint);
  watch.observe(stage);

  const check = (): { value: Matched } | { error: string; focus?: HTMLElement } => {
    const mm = parseLength(length.value, units);
    if (mm === null || !(mm > 0)) return { error: "Enter a length over 0.", focus: length };
    const camera = solve(pw, ph, [lines[0], lines[1]] as Pair, [lines[2], lines[3]] as Pair, origin);
    if (typeof camera === "string") return { error: WRONG[camera] };
    const distance = distanceFor(camera, known(), face.value as Face, mm);
    if (distance === null || !Number.isFinite(distance)) return { error: "The known length isn't on that face.", focus: face };
    return { value: { camera, distance } };
  };

  const row = h("label", { cls: "menu-dialog-field match-photo-known" }, h("span", { cls: "menu-dialog-label", text: "Known length" }), length, face);
  return { body: [stage, row], check, close: () => watch.disconnect() };
}
