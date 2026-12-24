// The Levels control (a histogram with three draggable markers for input black, midtone gamma and
// input white, and number boxes for every value) and the Threshold control (the same histogram with
// one marker). Their maths is in tone.ts; the dialogs are made in specs.ts.

import type { Param } from "../run.ts";
import { h } from "../../dom.ts";
import { clamp, histogramOf } from "@rodeo.build/raster/adjust/color";
import { autoLevelSet, channelIndex, LEVELS_IDENTITY, type ChannelId, type LevelSet, type LevelsState } from "@rodeo.build/raster/adjust/tone";
import { sliderRow } from "./ui.ts";
import type { Raster } from "@rodeo.build/raster/types";
import { capturePointer } from "../../pointerCapture.ts";

const CHANNELS: readonly { readonly id: ChannelId; readonly label: string }[] = [
  { id: "rgb", label: "RGB" },
  { id: "r", label: "Red" },
  { id: "g", label: "Green" },
  { id: "b", label: "Blue" },
];

/** The histogram's canvas size in its own pixels. */
const W = 256;
const H = 96;

/** Draws a histogram with its markers (x as 0–255 values) on `ctx`. */
function drawHistogram(ctx: CanvasRenderingContext2D, hist: Uint32Array, marks: readonly { readonly at: number; readonly fill: string }[]): void {
  ctx.clearRect(0, 0, W, H);
  let max = 1;
  for (let x = 0; x < 256; x++) if (hist[x] > max) max = hist[x];
  ctx.fillStyle = "rgba(128, 128, 128, 0.55)";
  for (let x = 0; x < 256; x++) {
    const bh = (hist[x] / max) * (H - 14);
    ctx.fillRect(x, H - 12 - bh, 1, bh);
  }
  for (const m of marks) {
    const x = (m.at / 255) * W;
    ctx.beginPath();
    ctx.moveTo(x, H - 12);
    ctx.lineTo(x - 5, H);
    ctx.lineTo(x + 5, H);
    ctx.closePath();
    ctx.fillStyle = m.fill;
    ctx.fill();
    ctx.strokeStyle = "#777";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/** Where a pointer is on a canvas, in the canvas's own pixels. */
function canvasX(canvas: HTMLCanvasElement, e: PointerEvent): number {
  const rect = canvas.getBoundingClientRect();
  return ((e.clientX - rect.left) / rect.width) * W;
}

/** The Levels parameter: its state starts with every channel at identity. */
export function levelsParam(): Param {
  const identity: LevelSet = { ...LEVELS_IDENTITY };
  const value: LevelsState = { channel: "rgb", sets: { rgb: { ...identity }, r: { ...identity }, g: { ...identity }, b: { ...identity } } };
  return {
    kind: "custom",
    id: "levels",
    value,
    mount: (el, v, set, src: Raster) => {
      const st = v as { channel: ChannelId; sets: Record<ChannelId, LevelSet> };
      const canvas = h("canvas", { cls: "rs-hist", attrs: { "aria-label": "Histogram", width: String(W), height: String(H) } });
      const ctx = canvas.getContext("2d");
      let hist = histogramOf(src, channelIndex(st.channel));
      const sel = h("select", { cls: "menu-dialog-input rs-choice", attrs: { "aria-label": "Channel" } });
      for (const c of CHANNELS) sel.append(h("option", { text: c.label, attrs: { value: c.id } }));
      sel.value = st.channel;
      const auto = h("button", { cls: "btn menu-dialog-button", text: "Auto", attrs: { type: "button" } });

      const cur = (): LevelSet => st.sets[st.channel];
      const put = (patch: Partial<LevelSet>): void => {
        st.sets[st.channel] = { ...cur(), ...patch };
      };
      const gammaOf = (inB: number, inW: number, midAt: number): number => {
        const t = clamp((midAt - inB) / Math.max(1, inW - inB), 0.01, 0.99);
        return clamp(Math.log(t) / Math.log(0.5), 0.1, 9.99);
      };
      const midAt = (s: LevelSet): number => s.inBlack + (s.inWhite - s.inBlack) * Math.pow(0.5, s.gamma);

      const inB = sliderRow({ label: "Input Black", min: 0, max: 255, value: cur().inBlack, onInput: (x) => (put({ inBlack: Math.min(x, cur().inWhite - 1) }), change()) });
      const gam = sliderRow({ label: "Gamma", min: 0.1, max: 9.99, step: 0.01, value: cur().gamma, onInput: (x) => (put({ gamma: x }), change()) });
      const inW = sliderRow({ label: "Input White", min: 0, max: 255, value: cur().inWhite, onInput: (x) => (put({ inWhite: Math.max(x, cur().inBlack + 1) }), change()) });
      const outB = sliderRow({ label: "Output Black", min: 0, max: 255, value: cur().outBlack, onInput: (x) => (put({ outBlack: x }), change()) });
      const outW = sliderRow({ label: "Output White", min: 0, max: 255, value: cur().outWhite, onInput: (x) => (put({ outWhite: x }), change()) });

      const draw = (): void => {
        if (!ctx) return;
        const s = cur();
        drawHistogram(ctx, hist, [
          { at: s.inBlack, fill: "#000" },
          { at: midAt(s), fill: "#888" },
          { at: s.inWhite, fill: "#fff" },
        ]);
      };
      const sync = (): void => {
        const s = cur();
        inB.set(s.inBlack);
        gam.set(s.gamma);
        inW.set(s.inWhite);
        outB.set(s.outBlack);
        outW.set(s.outWhite);
      };
      const change = (): void => {
        draw();
        set(st);
      };

      let drag: "black" | "mid" | "white" | null = null;
      const nearest = (x: number): "black" | "mid" | "white" | null => {
        const s = cur();
        const marks: [number, "black" | "mid" | "white"][] = [
          [s.inBlack, "black"],
          [midAt(s), "mid"],
          [s.inWhite, "white"],
        ];
        let best: "black" | "mid" | "white" | null = null;
        let bd = 9;
        for (const [at, which] of marks) {
          const d = Math.abs((at / 255) * W - x);
          if (d < bd) {
            bd = d;
            best = which;
          }
        }
        return best;
      };
      const moveTo = (x: number): void => {
        const v = clamp((x / W) * 255, 0, 255);
        const s = cur();
        if (drag === "black") put({ inBlack: Math.round(Math.min(v, s.inWhite - 1)) });
        else if (drag === "white") put({ inWhite: Math.round(Math.max(v, s.inBlack + 1)) });
        else if (drag === "mid") put({ gamma: gammaOf(s.inBlack, s.inWhite, v) });
        sync();
        change();
      };
      canvas.addEventListener("pointerdown", (e) => {
        drag = nearest(canvasX(canvas, e));
        if (drag) {
          capturePointer(canvas, e.pointerId);
          moveTo(canvasX(canvas, e));
        }
      });
      canvas.addEventListener("pointermove", (e) => {
        if (drag) moveTo(canvasX(canvas, e));
      });
      const end = (): void => {
        drag = null;
      };
      canvas.addEventListener("pointerup", end);
      canvas.addEventListener("pointercancel", end);

      sel.addEventListener("change", () => {
        st.channel = sel.value as ChannelId;
        hist = histogramOf(src, channelIndex(st.channel));
        sync();
        change();
      });
      auto.addEventListener("click", () => {
        if (st.channel === "rgb") {
          for (const k of ["r", "g", "b"] as const) {
            const a = autoLevelSet(histogramOf(src, channelIndex(k)));
            st.sets[k] = { ...st.sets[k], inBlack: a.inBlack, inWhite: a.inWhite };
          }
        } else {
          const a = autoLevelSet(histogramOf(src, channelIndex(st.channel)));
          put({ inBlack: a.inBlack, inWhite: a.inWhite });
        }
        sync();
        change();
      });

      const nums = h("div", { cls: "rs-nums" }, inB.el, gam.el, inW.el, outB.el, outW.el);
      el.append(
        h("div", { cls: "rs-graph-wrap" }, h("div", { cls: "rs-row-end" }, h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Channel" }), sel), auto), canvas, nums),
      );
      draw();
      return () => {};
    },
  };
}

/** The Threshold parameter: a level 1–255 set by a histogram marker, a slider or the number box. */
export function thresholdParam(): Param {
  return {
    kind: "custom",
    id: "level",
    value: 128,
    mount: (el, v, set, src: Raster) => {
      let level = v as number;
      const canvas = h("canvas", { cls: "rs-hist", attrs: { "aria-label": "Histogram", width: String(W), height: String(H) } });
      const ctx = canvas.getContext("2d");
      const hist = histogramOf(src, 3);
      const row = sliderRow({
        label: "Threshold Level",
        min: 1,
        max: 255,
        value: level,
        onInput: (x) => {
          level = x;
          draw();
          set(level);
        },
      });
      const draw = (): void => {
        if (ctx) drawHistogram(ctx, hist, [{ at: level, fill: "#888" }]);
      };
      let drag = false;
      const moveTo = (x: number): void => {
        level = Math.round(clamp((x / W) * 255, 1, 255));
        row.set(level);
        draw();
        set(level);
      };
      canvas.addEventListener("pointerdown", (e) => {
        drag = true;
        capturePointer(canvas, e.pointerId);
        moveTo(canvasX(canvas, e));
      });
      canvas.addEventListener("pointermove", (e) => {
        if (drag) moveTo(canvasX(canvas, e));
      });
      canvas.addEventListener("pointerup", () => (drag = false));
      el.append(h("div", { cls: "rs-graph-wrap" }, canvas, row.el));
      draw();
      return () => {};
    },
  };
}
