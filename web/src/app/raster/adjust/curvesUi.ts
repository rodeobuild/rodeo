// The Curves control: a 256 × 256 graph with the channel's histogram behind it. A click adds a point,
// dragging moves one, dragging a point off the graph removes it, and the two end points stay. The
// Input and Output boxes set the chosen point. The line itself is curveLut (tone.ts).

import type { Param } from "../run.ts";
import { h } from "../../dom.ts";
import { clamp, histogramOf } from "@rodeo.build/raster/adjust/color";
import { CURVE_IDENTITY, channelIndex, curveLut, type ChannelId, type CurvePoint, type CurvesState } from "@rodeo.build/raster/adjust/tone";
import { sliderRow } from "./ui.ts";
import type { Raster } from "@rodeo.build/raster/types";
import { capturePointer } from "../../pointerCapture.ts";

const CHANNELS: readonly { readonly id: ChannelId; readonly label: string }[] = [
  { id: "rgb", label: "RGB" },
  { id: "r", label: "Red" },
  { id: "g", label: "Green" },
  { id: "b", label: "Blue" },
];

/** The graph's size in its own pixels. */
const S = 256;

/** The Curves parameter: every channel starts as a straight line. */
export function curvesParam(): Param {
  const value: CurvesState = {
    channel: "rgb",
    points: { rgb: CURVE_IDENTITY.map((p) => ({ ...p })), r: CURVE_IDENTITY.map((p) => ({ ...p })), g: CURVE_IDENTITY.map((p) => ({ ...p })), b: CURVE_IDENTITY.map((p) => ({ ...p })) },
  };
  return {
    kind: "custom",
    id: "curves",
    value,
    mount: (el, v, set, src: Raster) => {
      const st = v as { channel: ChannelId; points: Record<ChannelId, CurvePoint[]> };
      const canvas = h("canvas", { cls: "rs-graph", attrs: { "aria-label": "Curves", width: String(S), height: String(S) } });
      const ctx = canvas.getContext("2d");
      const sel = h("select", { cls: "menu-dialog-input rs-choice", attrs: { "aria-label": "Channel" } });
      for (const c of CHANNELS) sel.append(h("option", { text: c.label, attrs: { value: c.id } }));
      sel.value = st.channel;
      let hist = histogramOf(src, channelIndex(st.channel));
      let selected = 0;

      const pts = (): CurvePoint[] => st.points[st.channel];
      const input = sliderRow({
        label: "Input",
        min: 0,
        max: 255,
        value: 0,
        onInput: (x) => {
          const list = pts();
          const i = selected;
          const interior = i > 0 && i < list.length - 1;
          if (!interior) return;
          const lo = list[i - 1].x + 1;
          const hi = list[i + 1].x - 1;
          list[i] = { x: clamp(Math.round(x), lo, hi), y: list[i].y };
          change();
        },
      });
      const output = sliderRow({
        label: "Output",
        min: 0,
        max: 255,
        value: 0,
        onInput: (y) => {
          const list = pts();
          list[selected] = { x: list[selected].x, y: clamp(Math.round(y), 0, 255) };
          change();
        },
      });
      const syncBoxes = (): void => {
        const p = pts()[selected];
        if (!p) return;
        input.set(p.x);
        output.set(p.y);
      };

      const draw = (): void => {
        if (!ctx) return;
        ctx.clearRect(0, 0, S, S);
        let max = 1;
        for (let x = 0; x < 256; x++) if (hist[x] > max) max = hist[x];
        ctx.fillStyle = "rgba(128, 128, 128, 0.35)";
        for (let x = 0; x < 256; x++) ctx.fillRect(x, S - (hist[x] / max) * S, 1, (hist[x] / max) * S);
        ctx.strokeStyle = "rgba(128, 128, 128, 0.35)";
        ctx.lineWidth = 1;
        for (let k = 1; k < 4; k++) {
          ctx.beginPath();
          ctx.moveTo(k * 64 + 0.5, 0);
          ctx.lineTo(k * 64 + 0.5, S);
          ctx.moveTo(0, k * 64 + 0.5);
          ctx.lineTo(S, k * 64 + 0.5);
          ctx.stroke();
        }
        const lut = curveLut(pts());
        ctx.beginPath();
        for (let x = 0; x < 256; x++) {
          const py = S - 1 - lut[x];
          if (x === 0) ctx.moveTo(x + 0.5, py);
          else ctx.lineTo(x + 0.5, py);
        }
        ctx.strokeStyle = "#444";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        pts().forEach((p, i) => {
          ctx.beginPath();
          ctx.arc(p.x + 0.5, S - 1 - p.y, i === selected ? 5 : 4, 0, Math.PI * 2);
          ctx.fillStyle = i === selected ? "#fff" : "#ccc";
          ctx.fill();
          ctx.strokeStyle = "#333";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        });
      };
      const change = (): void => {
        draw();
        set(st);
      };

      /** The graph's coordinates of a pointer, 0–255 each (y up). */
      const at = (e: PointerEvent): { x: number; y: number; out: boolean } => {
        const rect = canvas.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 255;
        const y = (1 - (e.clientY - rect.top) / rect.height) * 255;
        const out = e.clientX < rect.left - 14 || e.clientX > rect.right + 14 || e.clientY < rect.top - 14 || e.clientY > rect.bottom + 14;
        return { x: clamp(x, 0, 255), y: clamp(y, 0, 255), out };
      };
      const nearest = (x: number, y: number): number => {
        let best = -1;
        let bd = 81;
        pts().forEach((p, i) => {
          const d = (p.x - x) ** 2 + (p.y - y) ** 2;
          if (d < bd) {
            bd = d;
            best = i;
          }
        });
        return best;
      };

      let drag = -1;
      let off = false;
      canvas.addEventListener("pointerdown", (e) => {
        const p = at(e);
        let i = nearest(p.x, p.y);
        if (i < 0) {
          const list = pts();
          const np = { x: Math.round(p.x), y: Math.round(p.y) };
          i = list.findIndex((q) => q.x > np.x);
          if (i < 0) i = list.length;
          list.splice(i, 0, np);
        }
        selected = i;
        drag = i;
        off = false;
        capturePointer(canvas, e.pointerId);
        syncBoxes();
        change();
      });
      canvas.addEventListener("pointermove", (e) => {
        if (drag < 0) return;
        const list = pts();
        const p = at(e);
        off = p.out;
        const i = drag;
        const interior = i > 0 && i < list.length - 1;
        const x = interior ? clamp(Math.round(p.x), list[i - 1].x + 1, list[i + 1].x - 1) : list[i].x;
        list[i] = { x, y: Math.round(p.y) };
        syncBoxes();
        change();
      });
      const end = (): void => {
        const list = pts();
        if (drag > 0 && drag < list.length - 1 && off) {
          list.splice(drag, 1);
          selected = 0;
        }
        drag = -1;
        off = false;
        syncBoxes();
        change();
      };
      canvas.addEventListener("pointerup", end);
      canvas.addEventListener("pointercancel", end);

      sel.addEventListener("change", () => {
        st.channel = sel.value as ChannelId;
        hist = histogramOf(src, channelIndex(st.channel));
        selected = 0;
        syncBoxes();
        change();
      });

      el.append(
        h(
          "div",
          { cls: "rs-graph-wrap" },
          h("div", { cls: "rs-row-end" }, h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Channel" }), sel)),
          canvas,
          h("div", { cls: "rs-nums" }, input.el, output.el),
        ),
      );
      syncBoxes();
      draw();
      return () => {};
    },
  };
}
