// The Animate window: a study played as an animation and exported. It picks what runs (animate.ts's
// sweeps: the clock through a day, a date through a year or a month, any number, or a kind's own),
// from where to where and in how many frames, plays it in a loop as the settings change, and
// exports it as an animated GIF, a video, or its frames as PNG or SVG files in a zip. Every frame is
// drawn by the study's own builder and fitted to one box, so the picture holds still while its
// parts move. The GIF and video encoders are the Sun Study export's.

import { h } from "../../app/dom.ts";
import { downloadBlob } from "../../app/fileio.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import type { RecordValue } from "@rodeo.build/vwx";
import { zipFiles } from "@rodeo.build/codecs";
import { canRecordVideo, encodeGif, recordVideo } from "../sunstudy/record.ts";
import { openPanel, type OpenPanel } from "../theatre/ui.ts";
import { drawFrames, MAX_FRAMES, planFrames, planProblem, sweepsOf, type FramePlan, type Frames } from "./animate.ts";
import type { StudyEnv } from "./engine.ts";
import { valuesOf, type StudyKind, type Sweep } from "@rodeo.build/site/kind";
import { paintItems } from "./preview.ts";
import { ground, palette } from "@rodeo.build/site/style";
import { svgOf } from "@rodeo.build/site/svg";
import "./studies.css";

type Format = "gif" | "video" | "png" | "svg";

const FORMATS: readonly { readonly value: Format; readonly label: string }[] = [
  { value: "gif", label: "Animated GIF" },
  { value: "video", label: "Video (MP4 or WebM)" },
  { value: "png", label: "PNG frames (.zip)" },
  { value: "svg", label: "SVG frames (.zip)" },
];

/** What the window was last set to, kept while the page is open: how fast, how wide and as what. */
const kept: { fps: number; width: number; format: Format; labelled: boolean } = { fps: 12, width: 960, format: "gif", labelled: true };
/** How much of a frame's height, under the figure, a frame's label takes. */
const LABEL_STRIP = 0.09;

const even = (n: number): number => Math.max(2, Math.round(n) - (Math.round(n) % 2));
const slug = (text: string): string => text.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-|-$/g, "");
const nextTask = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 0));

function row(label: string, control: HTMLElement): HTMLElement {
  return h("label", { cls: "st-row" }, h("span", { cls: "st-row-name", text: label }), control);
}

let panel: OpenPanel | null = null;

/** Whether a study of `kind` with these settings has anything to animate. */
export function canAnimate(kind: StudyKind, values: Readonly<Record<string, RecordValue>>): boolean {
  return sweepsOf(kind, values).length > 0;
}

/**
 * Opens the Animate window on a study of `kind` with settings `values`, drawn in `env` (its layer's
 * scale and north, and the model for a study that reads it).
 */
export function openAnimate(kind: StudyKind, values: Readonly<Record<string, RecordValue>>, env: StudyEnv): void {
  const sweeps = sweepsOf(kind, values);
  if (!sweeps.length) {
    toast(`${kind.label} has nothing that changes to animate.`, "info");
    return;
  }
  panel?.close();
  const pal = palette(valuesOf(kind, values).pick("Palette"));
  const background = ground(pal);
  let sweep: Sweep = sweeps[0];
  let plan: FramePlan | null = null;
  let frames: Frames | null = null;
  let playing = true;
  let index = 0;
  let timer = 0;
  /** each drawing of the frames has a number: a later one stops an earlier one still at work */
  let turn = 0;
  let exporting: { cancelled: boolean } | null = null;
  let closed = false;

  const canvas = h("canvas", { cls: "st-preview", attrs: { role: "img", "aria-label": `${kind.label} animation` } });
  const play = h("button", { cls: "btn small st-anim-play", text: "Pause", attrs: { type: "button" } });
  const caption = h("span", { cls: "st-anim-caption", attrs: { translate: "no" } });
  const status = h("span", { cls: "st-anim-status" });
  const bar = h("progress", { cls: "st-anim-progress", hidden: true, attrs: { max: "1", value: "0" } });
  const cancel = h("button", { cls: "btn small", text: "Cancel", hidden: true, attrs: { type: "button" } });

  const what = h("select", { attrs: { "aria-label": "Animate" } }, ...sweeps.map((s) => h("option", { text: s.label, value: s.key })));
  const from = h("input", {});
  const to = h("input", {});
  const count = h("input", { attrs: { type: "number", min: "2", max: String(MAX_FRAMES), step: "1" } });
  const bounce = h("input", { attrs: { type: "checkbox" } });
  const labelled = h("input", { attrs: { type: "checkbox" } });
  labelled.checked = kept.labelled;
  const fps = h("input", { value: String(kept.fps), attrs: { type: "number", min: "1", max: "30", step: "1" } });
  const width = h("input", { value: String(kept.width), attrs: { type: "number", min: "240", max: "1920", step: "20" } });
  const format = h("select", {}, ...FORMATS.map((f) => h("option", { text: f.label, value: f.value })));
  format.value = kept.format;
  const video = [...format.options].find((o) => o.value === "video");
  if (video && !canRecordVideo()) {
    video.disabled = true;
    if (format.value === "video") format.value = "gif";
  }

  /** The box the frames are fitted to: theirs, with a strip under it for the frame's label when frames are labelled. */
  const boxOf = (all: Frames): Frames["box"] => (labelled.checked ? { ...all.box, y0: all.box.y0 - (all.box.y1 - all.box.y0) * LABEL_STRIP } : all.box);
  /** Paints frame `i` on a canvas, with its label in the strip under the figure. */
  const paintFrame = (target: HTMLCanvasElement, all: Frames, captions: readonly string[], i: number, pad: number): void => {
    paintItems(target, all.items[i], { box: boxOf(all), background, pad });
    const g = labelled.checked ? target.getContext("2d") : null;
    if (!g) return;
    const size = Math.max(11, Math.round(Math.min(target.height * LABEL_STRIP * 0.5, target.width / 38)));
    const edge = (pad * target.width) / Math.max(1, target.clientWidth || target.width);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.font = `600 ${size}px Inter, system-ui, sans-serif`;
    g.fillStyle = pal.ink;
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    g.fillText(captions[i], edge, target.height - edge);
  };
  const paint = (): void => {
    if (!frames || !plan) return;
    paintFrame(canvas, frames, plan.captions, index, 12);
    caption.textContent = `${plan.captions[index]} · ${index + 1} of ${frames.items.length}`;
  };
  const stop = (): void => {
    window.clearInterval(timer);
    timer = 0;
  };
  const start = (): void => {
    stop();
    if (!playing || !frames || exporting) return;
    const rate = Math.min(30, Math.max(1, Number(fps.value) || kept.fps));
    timer = window.setInterval(() => {
      if (!frames) return;
      index = (index + 1) % frames.items.length;
      paint();
    }, 1000 / rate);
  };

  /** Fills the From, To, Frames and Back and forth fields with a sweep's own. */
  const takeSweep = (s: Sweep): void => {
    sweep = s;
    const type = s.type === "number" ? "number" : s.type;
    for (const [input, value] of [[from, s.from], [to, s.to]] as const) {
      input.type = type;
      if (type === "number") input.step = "any";
      // a time field cannot show 24:00: the day's last minute stands for it
      input.value = type === "time" && String(value) === "24:00" ? "23:59" : String(value);
    }
    count.value = String(s.frames);
    bounce.checked = s.bounce === true;
  };

  /** Draws the frames again from the fields, a few at a time so the window stays live, and plays them. */
  const prepare = async (): Promise<void> => {
    const mine = ++turn;
    let next: FramePlan;
    try {
      next = planFrames(sweep, from.value, to.value, Number(count.value), bounce.checked);
      const problem = planProblem(kind, next);
      if (problem) throw new Error(problem);
    } catch (err) {
      status.textContent = errorMessage(err);
      return;
    }
    status.textContent = "Drawing the frames…";
    let last = performance.now();
    try {
      const made = await drawFrames(kind, values, next, env, async (done, of) => {
        if (mine !== turn || closed) return false;
        if (performance.now() - last > 40) {
          status.textContent = `Drawing frame ${done} of ${of}…`;
          await nextTask();
          last = performance.now();
        }
        return mine === turn && !closed;
      });
      if (!made || mine !== turn || closed) return;
      plan = next;
      frames = made;
      index = 0;
      status.textContent = `${made.items.length} frames, ${(made.items.length / Math.max(1, Number(fps.value) || kept.fps)).toFixed(1)} seconds`;
      paint();
      start();
    } catch (err) {
      if (mine === turn) status.textContent = errorMessage(err);
    }
  };

  let wait = 0;
  /** A change to a field: the frames are drawn again once typing pauses. */
  const changed = (): void => {
    window.clearTimeout(wait);
    wait = window.setTimeout(() => void prepare(), 250);
  };

  /** The export's canvas: as wide as asked, as tall as the frames' box makes it, both even (video encoders need that). */
  const outCanvas = (): HTMLCanvasElement => {
    const w = even(Math.min(1920, Math.max(240, Number(width.value) || kept.width)));
    const pad = 16;
    const box = boxOf(frames!);
    const out = document.createElement("canvas");
    out.width = w;
    out.height = even(((w - 2 * pad) * (box.y1 - box.y0)) / Math.max(1e-6, box.x1 - box.x0) + 2 * pad);
    return out;
  };

  const working = (on: boolean): void => {
    bar.hidden = !on;
    cancel.hidden = !on;
    for (const el of [what, from, to, count, bounce, labelled, fps, width, format]) el.disabled = on;
  };

  const run = async (): Promise<void> => {
    if (!frames || !plan || exporting) return;
    const job = { cancelled: false };
    exporting = job;
    stop();
    working(true);
    const all = frames;
    const captions = plan.captions;
    const n = all.items.length;
    const seconds = 1 / Math.min(30, Math.max(1, Number(fps.value) || kept.fps));
    const kind2 = format.value as Format;
    const name = `${slug(kind.label)}-${slug(sweep.label) || "animation"}`;
    bar.max = n;
    const update = (done: number): void => {
      bar.value = done;
      status.textContent = `${kind2 === "video" ? "Recording" : "Writing"} frame ${done} of ${n}…`;
    };
    try {
      if (kind2 === "svg") {
        // vector frames: each an SVG of the same size and box
        const box = boxOf(all);
        const mm = box.x1 - box.x0 + 12;
        const scale = (Number(width.value) || kept.width) / mm;
        const strip = (all.box.y1 - all.box.y0) * LABEL_STRIP;
        const esc = (t: string): string => t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        const files: [string, Uint8Array][] = [];
        for (let i = 0; i < n && !job.cancelled; i++) {
          let svg = svgOf(all.items[i], scale, background, 6, box);
          // the frame's label in the strip under the figure, as the picture formats have it
          if (labelled.checked) svg = svg.replace(/<\/svg>\s*$/, `<text x="${box.x0.toFixed(3)}" y="${(-box.y0 - strip * 0.2).toFixed(3)}" font-size="${(strip * 0.5).toFixed(3)}" font-weight="600" fill="${pal.ink}">${esc(captions[i])}</text>\n</svg>`);
          files.push([`${name}-${String(i + 1).padStart(3, "0")}.svg`, new TextEncoder().encode(svg)]);
          update(i + 1);
          if (i % 8 === 7) await nextTask();
        }
        if (!job.cancelled) downloadBlob(`${name}-svg.zip`, new Blob([zipFiles(files) as BlobPart], { type: "application/zip" }));
      } else {
        const out = outCanvas();
        const frameAt = (i: number): void => paintFrame(out, all, captions, i, 16);
        if (kind2 === "gif") {
          const bytes = await encodeGif(out, n, frameAt, seconds, job, update);
          if (bytes && !job.cancelled) downloadBlob(`${name}.gif`, new Blob([bytes as BlobPart], { type: "image/gif" }));
        } else if (kind2 === "video") {
          const blob = await recordVideo(out, n, frameAt, seconds, job, update);
          if (blob && !job.cancelled) downloadBlob(`${name}.${blob.type.includes("mp4") ? "mp4" : "webm"}`, blob);
        } else {
          const files: [string, Uint8Array][] = [];
          for (let i = 0; i < n && !job.cancelled; i++) {
            frameAt(i);
            const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
            if (!blob) throw new Error("the browser could not write a frame");
            files.push([`${name}-${String(i + 1).padStart(3, "0")}.png`, new Uint8Array(await blob.arrayBuffer())]);
            update(i + 1);
          }
          // PNGs are compressed already: stored as they are
          if (!job.cancelled) downloadBlob(`${name}-png.zip`, new Blob([zipFiles(files, true) as BlobPart], { type: "application/zip" }));
        }
      }
      status.textContent = job.cancelled ? "Stopped." : `Exported ${n} frames.`;
    } catch (err) {
      status.textContent = "";
      toast(`Animate ${kind.label}: ${errorMessage(err)}`);
    } finally {
      exporting = null;
      working(false);
      if (!closed) start();
    }
  };

  what.addEventListener("change", () => {
    takeSweep(sweeps.find((s) => s.key === what.value) ?? sweeps[0]);
    void prepare();
  });
  for (const el of [from, to, count]) el.addEventListener("input", changed);
  bounce.addEventListener("change", () => void prepare());
  labelled.addEventListener("change", () => {
    kept.labelled = labelled.checked;
    paint();
  });
  fps.addEventListener("input", () => {
    const n = Number(fps.value);
    if (n >= 1 && n <= 30) kept.fps = Math.round(n);
    if (frames) status.textContent = `${frames.items.length} frames, ${(frames.items.length / kept.fps).toFixed(1)} seconds`;
    start();
  });
  width.addEventListener("change", () => {
    const n = Number(width.value);
    if (n >= 240 && n <= 1920) kept.width = Math.round(n);
    else width.value = String(kept.width);
  });
  format.addEventListener("change", () => (kept.format = format.value as Format));
  play.addEventListener("click", () => {
    playing = !playing;
    play.textContent = playing ? "Pause" : "Play";
    if (playing) start();
    else stop();
  });
  cancel.addEventListener("click", () => {
    if (exporting) exporting.cancelled = true;
  });

  takeSweep(sweep);
  const body = h(
    "div",
    { cls: "st-anim" },
    h("div", { cls: "st-preview-box st-anim-view" }, canvas),
    h("div", { cls: "st-anim-bar" }, play, caption),
    h("div", { cls: "st-form st-anim-form" }, row("Animate", what), row("From", from), row("To", to), row("Frames", count), row("There and back", bounce), row("Label each frame", labelled), row("Frames a second", fps), row("Width (pixels)", width), row("Format", format)),
    h("div", { cls: "st-anim-foot" }, status, bar, cancel),
  );
  panel = openPanel({
    key: "studies-animate",
    title: `Animate ${kind.label}`,
    body,
    width: 520,
    height: 700,
    actions: [{ label: "Export", primary: true, run: () => void run() }],
    onClose: () => {
      closed = true;
      stop();
      window.clearTimeout(wait);
      if (exporting) exporting.cancelled = true;
      panel = null;
    },
  });
  // drawn once the picture's box has a size, and again when the window is resized
  const watch = new ResizeObserver(() => paint());
  watch.observe(canvas);
  void prepare();
}
